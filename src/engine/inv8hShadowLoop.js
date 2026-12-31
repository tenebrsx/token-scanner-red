/**
 * Isolated #59 INV8H_REVERSAL_SHADOW Live 15m/1m Shadow Engine (PAPER_SANDBOX, LIVE_TRADING: false)
 *
 * Implements the Phase 218 `INV_8H_LIM_0.5ATR` reversal strategy:
 *   - Signal: `evaluateToken(...).state.code === 'STRONG_SHORT'` -> INVERTED to `LONG`
 *   - Universe: USDT perps (non-excluded), `qv24 >= $5M`, `|chg24| >= 8%`, `>= 200` closed 15m bars
 *   - Entry: Resting Buy-Limit at `signalClose * (1 - min(0.08, 0.5 * atrFrac))`, 4h TTL (16 closed 15m bars)
 *   - Exits (recalculated from fillPrice, NO TP1 breakeven ratchet):
 *       * Hard SL: raw swing SL distance from `ev.tradePlan` (uncapped; checked strictly before TP)
 *       * Hard TP: `tp2` distance from `ev.tradePlan`
 *       * Max Hold: 8 hours (32 closed 15m bars)
 *   - Sizing: 10% of equity per trade (`maxSlots: 10`), 4h per-symbol cooldown
 *   - Infrastructure: Reuses hardened Binance/Bybit/OKX/Vision closed-bar failover, live L2 VWAP depth
 *     walk (`fetchLiveOrderBookFill`), atomic persistence (`data/inv8h_state.json`), and JSONL audit log
 *     (`inv8h_execution_audit.jsonl`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateToken } from './stateMachine.js';
import { computeCandleCVDProxy } from './microstructure.js';
import { isExcludedResMomSymbol } from '../backtest/shadowWalletResMom.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from '../backtest/safeJsonStore.js';
import {
  fetchLiveOrderBookFill,
  parseClosedKlines,
  parseBybitClosedKlines,
  parseOkxClosedKlines,
  extractHttpStatus,
  parseBybitOpenInterest,
  parseBybitAccountRatio,
  parseBybitFundingHistory,
  computeBtcClosedContext
} from './v6bLiveLoop.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

const M1_MS = 60_000;
const M15_MS = 900_000;
const HOUR_MS = 3_600_000;
const FAPI = 'https://fapi.binance.com';
const BYBIT_API = 'https://api.bybit.com';
const OKX_API = 'https://www.okx.com';
const VISION_API = 'https://data-api.binance.vision';

const FEED_VENUES = ['binance_fapi', 'bybit', 'okx', 'binance_vision'];
const VENUE_THROTTLE_COOLDOWN_MS = 5 * 60_000;

async function defaultFetchJson(url, timeoutMs = 8000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} for ${url}`);
    err.httpStatus = res.status;
    throw err;
  }
  return res.json();
}

function toOkxSwapInstId(symbol) {
  if (!symbol || !symbol.endsWith('USDT')) return null;
  const base = symbol.slice(0, -4);
  return base ? `${base}-USDT-SWAP` : null;
}

function fromOkxSwapInstId(instId) {
  if (!instId || !instId.endsWith('-USDT-SWAP')) return null;
  return `${instId.slice(0, -10)}USDT`;
}

/**
 * Pure closed-bar candidate builder for `INV_8H_LIM_0.5ATR` (`STRONG_SHORT -> LONG`).
 */
export function buildInv8hClosedBarCandidate({
  symbol,
  closedBars15m,
  btcCtx,
  fundingRate = 0,
  prevFundingRate = 0,
  oiUsd = 0,
  oiChg1h = 0,
  oiDivergenceBearish = false,
  whaleLS = 1.5,
  retailLong = 55,
  symbolCooldowns = {},
  warmupMinBars = 200
}) {
  if (!Array.isArray(closedBars15m) || closedBars15m.length < warmupMinBars) return null;
  if (!btcCtx) return null;

  const n = closedBars15m.length;
  const last = closedBars15m[n - 1];
  const ts = last.openTime;
  const cl = last.close;
  const p24 = closedBars15m[Math.max(0, n - 97)]?.close || 0;
  if (!(cl > 0 && p24 > 0)) return null;

  const chg24 = ((cl - p24) / p24) * 100;
  let qv24 = 0;
  for (let i = Math.max(0, n - 96); i < n; i++) {
    qv24 += closedBars15m[i].quoteVolume || (closedBars15m[i].volume * closedBars15m[i].close);
  }
  if (qv24 < 5e6 || Math.abs(chg24) < 8) return null;

  const cooldownUntil = Number(symbolCooldowns[symbol] || 0);
  if (ts < cooldownUntil) return null;

  const slc = closedBars15m.slice(-290);
  const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
  const fr = Number.isFinite(Number(fundingRate)) ? Number(fundingRate) : 0;
  const prevFr = Number.isFinite(Number(prevFundingRate)) ? Number(prevFundingRate) : fr;
  const oiChg = Number.isFinite(Number(oiChg1h)) ? Number(oiChg1h) : 0;
  const wh = Number.isFinite(Number(whaleLS)) && Number(whaleLS) > 0 ? Number(whaleLS) : 1.5;
  const rt = Number.isFinite(Number(retailLong)) && Number(retailLong) > 0 && Number(retailLong) < 100 ? Number(retailLong) : 55;

  const ev = evaluateToken({
    symbol,
    exchange: 'BINANCE',
    price: cl,
    change24hPct: chg24,
    quoteVolume24h: qv24,
    candles: slc,
    fundingRate: fr,
    fundingVelocity: fr - prevFr,
    oiUsd: Number.isFinite(Number(oiUsd)) ? Number(oiUsd) : 0,
    oiChangePct: oiChg,
    oiDivergenceBearish: Boolean(oiDivergenceBearish),
    topTraderLongShortRatio: wh,
    retailLongRatioPct: rt,
    spotCvdSlope: cvd,
    perpCvdSlope: cvd,
    hasOnChainData: false,
    liqFlushDetected: chg24 <= -14 && oiChg <= -8,
    btcRelativeStrengthPct: chg24 - btcCtx.btc24Pct,
    evaluatedAtMs: ts + M15_MS
  });

  if (ev.state?.code !== 'STRONG_SHORT') return null;

  const vr = ev.metrics?.volRegime || {};
  const atrFrac = vr.atr > 0 && cl > 0 ? vr.atr / cl : 0.015;
  const pullbackFrac = Math.min(0.08, 0.5 * atrFrac);
  const limitPrice = Number((cl * (1 - pullbackFrac)).toPrecision(6));

  const tp = ev.tradePlan || {};
  const rawSl = tp.stopLoss > 0 && cl > 0
    ? Math.max(0.015, Math.abs(tp.stopLoss - cl) / cl)
    : 0.08;
  const tp2D = tp.tp2 > 0 && cl > 0
    ? Math.max(0.02, Math.abs(tp.tp2 - cl) / cl)
    : 0.16;

  return {
    symbol,
    sourceState: 'STRONG_SHORT',
    invertedSide: 'LONG',
    signalTs: ts + M15_MS,
    signalClose: cl,
    qv24Usd: qv24,
    chg24Pct: Number(chg24.toFixed(2)),
    shortScore: ev.shortScore,
    longScore: ev.longScore,
    atrFrac: Number(atrFrac.toFixed(5)),
    pullbackFrac: Number(pullbackFrac.toFixed(5)),
    limitPrice,
    rawSl: Number(rawSl.toFixed(5)),
    tp2D: Number(tp2D.toFixed(5)),
    cooldownUntilTs: ts + 4 * HOUR_MS
  };
}

/**
 * Self-contained execution engine for #59 INV8H_REVERSAL_SHADOW (`INV_8H_LIM_0.5ATR`).
 */
export class Inv8hExecutionEngine {
  constructor(options = {}) {
    this.LIVE_TRADING = false; // Hard PAPER_SANDBOX lock
    this.mode = 'PAPER_SANDBOX';
    this.engineLabel = options.engineLabel || 'inv8h';
    this.startingEquityUsd = options.startingEquityUsd ?? 1000;
    this.slotFraction = options.slotFraction ?? 0.10;
    this.maxSlots = options.maxSlots ?? 10;
    this.limitTtlBars = options.limitTtlBars ?? 16; // 4 hours in 15m bars
    this.limitTtlMs = this.limitTtlBars * M15_MS;
    this.maxHoldMs = (options.maxHoldHours ?? 8) * HOUR_MS;
    this.entryMakerFeeBps = options.entryMakerFeeBps ?? 5.0; // 0.05% maker limit entry
    this.exitTakerFeeBps = options.exitTakerFeeBps ?? 20.0; // 0.20% taker exit -> 25 bps RT baseline
    this.circuitBreakerBps = options.circuitBreakerBps ?? 250; // warn threshold; breakeven ceiling is 427 bps
    this.circuitBreakerWindow = options.circuitBreakerWindow ?? 25;
    this.stateFilePath = options.stateFilePath || path.join(ROOT_DIR, 'data', 'inv8h_state.json');
    this.auditLogPath = options.auditLogPath || path.join(ROOT_DIR, 'inv8h_execution_audit.jsonl');

    this.openPositions = [];
    this.pendingLimits = [];
    this.closedTrades = [];
    this.recentFrictionBps = [];
    this.symbolCooldowns = {};
    this.lastProcessedCloseTime = 0;
    this.circuitBreakerTripped = false;
    this.circuitBreakerReason = null;
    this.peakEquityUsd = this.startingEquityUsd;
    this.maxDrawdownPct = 0;

    this.stats = {
      signalsSeen: 0,
      limitsPlaced: 0,
      limitsFilled: 0,
      limitsExpired: 0,
      exitsByReason: { SL: 0, TP2: 0, MAX_HOLD: 0 },
      realizedPnlUsd: 0
    };
  }

  getCurrentEquityUsd() {
    return Number((this.startingEquityUsd + Number(this.stats.realizedPnlUsd || 0)).toFixed(2));
  }

  getTotalOccupiedSlots() {
    return this.openPositions.length + this.pendingLimits.length;
  }

  hasActiveSymbol(symbol) {
    return this.openPositions.some((p) => p.symbol === symbol)
      || this.pendingLimits.some((o) => o.symbol === symbol);
  }

  shouldProcessBarClose(barCloseTs) {
    return Number(barCloseTs) > Number(this.lastProcessedCloseTime || 0);
  }

  markBarCloseProcessed(barCloseTs) {
    if (Number(barCloseTs) > Number(this.lastProcessedCloseTime || 0)) {
      this.lastProcessedCloseTime = Number(barCloseTs);
    }
  }

  getRollingFrictionBps() {
    if (!this.recentFrictionBps.length) return 0;
    const sum = this.recentFrictionBps.reduce((s, x) => s + Number(x || 0), 0);
    return sum / this.recentFrictionBps.length;
  }

  _recordFriction(bps, ts) {
    if (!Number.isFinite(bps)) return;
    this.recentFrictionBps.push(Number(bps.toFixed(2)));
    if (this.recentFrictionBps.length > this.circuitBreakerWindow) {
      this.recentFrictionBps = this.recentFrictionBps.slice(-this.circuitBreakerWindow);
    }
    if (this.recentFrictionBps.length >= 5) {
      const avg = this.getRollingFrictionBps();
      if (avg >= this.circuitBreakerBps && !this.circuitBreakerTripped) {
        this.tripCircuitBreaker(
          `ROLLING_FRICTION_${avg.toFixed(1)}bps_EXCEEDS_${this.circuitBreakerBps}bps`,
          ts
        );
      }
    }
  }

  tripCircuitBreaker(reason, ts = Date.now()) {
    this.circuitBreakerTripped = true;
    this.circuitBreakerReason = reason;
    this.logAudit({ event: 'CIRCUIT_BREAKER_TRIPPED', ts, reason });
  }

  logAudit(entry) {
    if (!this.auditLogPath) return;
    try {
      const line = JSON.stringify({
        ts_iso: new Date(entry.ts || Date.now()).toISOString(),
        engine: this.engineLabel,
        mode: this.mode,
        LIVE_TRADING: this.LIVE_TRADING,
        ...entry
      }) + '\n';
      fs.appendFileSync(this.auditLogPath, line, 'utf8');
    } catch {}
  }

  /**
   * Place resting `-0.5 * ATR` pullback Buy-Limit orders for newly detected `STRONG_SHORT -> LONG` candidates.
   */
  placePullbackLimits(barCloseTs, candidates = []) {
    if (this.circuitBreakerTripped) return [];
    const placed = [];
    for (const c of candidates) {
      this.stats.signalsSeen += 1;
      if (this.getTotalOccupiedSlots() >= this.maxSlots) break;
      if (this.hasActiveSymbol(c.symbol)) continue;

      const eq = this.getCurrentEquityUsd();
      const notionalUsd = Number((Math.max(100, eq) * this.slotFraction).toFixed(2));
      const ord = {
        id: `INV8H_${c.symbol}_${barCloseTs}`,
        symbol: c.symbol,
        side: 'LONG',
        bucket: 'INV_8H_LIM_0.5ATR',
        sourceState: c.sourceState || 'STRONG_SHORT',
        signalClose: c.signalClose,
        limitPrice: c.limitPrice,
        atrFrac: c.atrFrac,
        pullbackFrac: c.pullbackFrac,
        rawSl: c.rawSl,
        tp2D: c.tp2D,
        notionalUsd,
        placedTs: barCloseTs,
        expiresTs: barCloseTs + this.limitTtlMs,
        barsElapsed: 0
      };
      this.pendingLimits.push(ord);
      this.stats.limitsPlaced += 1;
      if (c.cooldownUntilTs) {
        this.symbolCooldowns[c.symbol] = c.cooldownUntilTs;
      }
      this.logAudit({
        event: 'LIMIT_PLACED',
        ts: barCloseTs,
        symbol: ord.symbol,
        side: ord.side,
        signalClose: ord.signalClose,
        limitPrice: ord.limitPrice,
        pullbackPct: Number((ord.pullbackFrac * 100).toFixed(3)),
        notionalUsd: ord.notionalUsd,
        expiresIso: new Date(ord.expiresTs).toISOString()
      });
      placed.push(ord);
    }
    return placed;
  }

  _fillPendingLimit(ord, fillTs, ob = null) {
    const fillPrice = ord.limitPrice; // Resting maker buy-limit fills at limit price
    const slPrice = Number((fillPrice * (1 - ord.rawSl)).toPrecision(6));
    const tpPrice = Number((fillPrice * (1 + ord.tp2D)).toPrecision(6));
    const pos = {
      id: ord.id,
      symbol: ord.symbol,
      side: 'LONG',
      bucket: 'INV_8H_LIM_0.5ATR',
      sourceState: ord.sourceState,
      signalClose: ord.signalClose,
      limitPrice: ord.limitPrice,
      fillPrice,
      slPrice,
      tpPrice,
      rawSl: ord.rawSl,
      tp2D: ord.tp2D,
      notionalUsd: ord.notionalUsd,
      entryTs: fillTs,
      maxHoldExitTs: fillTs + this.maxHoldMs,
      entryObSource: ob?.source || null,
      entrySpreadBps: ob?.spreadBps != null ? Number(ob.spreadBps.toFixed(2)) : null,
      entryDepthSlipBps: ob?.depthSlippageBps != null ? Number(ob.depthSlippageBps.toFixed(2)) : 0
    };
    this.openPositions.push(pos);
    this.stats.limitsFilled += 1;
    this.logAudit({
      event: 'LIMIT_FILLED',
      ts: fillTs,
      symbol: pos.symbol,
      side: pos.side,
      fillPrice: pos.fillPrice,
      slPrice: pos.slPrice,
      tpPrice: pos.tpPrice,
      notionalUsd: pos.notionalUsd,
      entryObSource: pos.entryObSource,
      entrySpreadBps: pos.entrySpreadBps,
      entryDepthSlipBps: pos.entryDepthSlipBps
    });
    return pos;
  }

  _closePosition(pos, exitTs, rawExitPrice, reason, ob = null) {
    // Use live L2 VWAP sell fill for market/stop exits when available, else apply conservative SL overshoot / raw price
    let exitPrice = rawExitPrice;
    let exitSlipBps = 0;
    if (reason === 'SL') {
      if (ob?.fillPrice > 0 && ob.fillPrice < rawExitPrice) {
        exitPrice = ob.fillPrice;
        exitSlipBps = ((rawExitPrice - exitPrice) / rawExitPrice) * 10_000;
      } else {
        // Conservative 2% SL overshoot parity with Phase 218 backtest when live L2 is unavailable
        exitSlipBps = ob?.depthSlippageBps != null ? Number(ob.depthSlippageBps) + (Number(ob.spreadBps || 0) / 2) : 20.0;
        exitPrice = rawExitPrice * (1 - exitSlipBps / 10_000);
      }
    } else if (reason === 'MAX_HOLD') {
      if (ob?.fillPrice > 0) {
        exitPrice = ob.fillPrice;
        exitSlipBps = Math.max(0, ((rawExitPrice - exitPrice) / rawExitPrice) * 10_000);
      } else {
        exitSlipBps = 5.0;
        exitPrice = rawExitPrice * (1 - exitSlipBps / 10_000);
      }
    }

    const grossPct = ((exitPrice - pos.fillPrice) / pos.fillPrice) * 100;
    const feeRtBps = this.entryMakerFeeBps + this.exitTakerFeeBps;
    const rtFrictionBps = Number((feeRtBps + Math.max(0, exitSlipBps)).toFixed(2));
    const netPct = Math.max(-100, grossPct - (feeRtBps / 100));
    const pnlUsd = Number((pos.notionalUsd * (netPct / 100)).toFixed(2));

    this.stats.realizedPnlUsd = Number((Number(this.stats.realizedPnlUsd || 0) + pnlUsd).toFixed(2));
    this.stats.exitsByReason[reason] = (this.stats.exitsByReason[reason] || 0) + 1;

    const eq = this.getCurrentEquityUsd();
    if (eq > this.peakEquityUsd) this.peakEquityUsd = eq;
    if (this.peakEquityUsd > 0) {
      const dd = ((this.peakEquityUsd - eq) / this.peakEquityUsd) * 100;
      if (dd > this.maxDrawdownPct) this.maxDrawdownPct = Number(dd.toFixed(2));
    }

    this._recordFriction(rtFrictionBps, exitTs);

    const closed = {
      id: pos.id,
      symbol: pos.symbol,
      side: pos.side,
      bucket: pos.bucket,
      entryPrice: pos.fillPrice,
      exitPrice: Number(exitPrice.toPrecision(6)),
      reason,
      notionalUsd: pos.notionalUsd,
      grossPct: Number(grossPct.toFixed(3)),
      netPct: Number(netPct.toFixed(3)),
      pnlUsd,
      rtFrictionBps,
      exitObSource: ob?.source || null,
      entryTs: pos.entryTs,
      exitTs,
      openedAt: new Date(pos.entryTs).toISOString(),
      closedAt: new Date(exitTs).toISOString()
    };
    this.closedTrades.push(closed);
    if (this.closedTrades.length > 500) {
      this.closedTrades = this.closedTrades.slice(-500);
    }

    this.logAudit({
      event: 'POSITION_CLOSED',
      ts: exitTs,
      symbol: closed.symbol,
      reason,
      entryPrice: closed.entryPrice,
      exitPrice: closed.exitPrice,
      netPct: closed.netPct,
      pnlUsd: closed.pnlUsd,
      rtFrictionBps: closed.rtFrictionBps,
      equityUsd: eq
    });
    return closed;
  }

  /**
   * Process closed 15m bars for open positions (SL -> TP2 -> MAX_HOLD) and resting pullback limits.
   */
  onClosedBarMarketUpdate(barCloseTs, barsBySymbol, orderBookFills = new Map()) {
    const stillOpen = [];
    for (const pos of this.openPositions) {
      const bar = barsBySymbol.get(pos.symbol);
      if (!bar) {
        if (barCloseTs >= pos.maxHoldExitTs) {
          this._closePosition(pos, barCloseTs, pos.fillPrice, 'MAX_HOLD', orderBookFills.get(`EXIT:${pos.symbol}`) || null);
        } else {
          stillOpen.push(pos);
        }
        continue;
      }
      const exitOb = orderBookFills.get(`EXIT:${pos.symbol}`) || null;
      // Strict SL before TP order
      if (bar.low <= pos.slPrice) {
        this._closePosition(pos, barCloseTs, pos.slPrice, 'SL', exitOb);
      } else if (bar.high >= pos.tpPrice) {
        this._closePosition(pos, barCloseTs, pos.tpPrice, 'TP2', exitOb);
      } else if (barCloseTs >= pos.maxHoldExitTs) {
        this._closePosition(pos, barCloseTs, bar.close, 'MAX_HOLD', exitOb);
      } else {
        stillOpen.push(pos);
      }
    }
    this.openPositions = stillOpen;

    const stillPending = [];
    for (const ord of this.pendingLimits) {
      const bar = barsBySymbol.get(ord.symbol);
      ord.barsElapsed = Number(ord.barsElapsed || 0) + 1;
      if (bar && bar.low <= ord.limitPrice) {
        this._fillPendingLimit(ord, barCloseTs, orderBookFills.get(`ENTRY:${ord.symbol}`) || null);
      } else if (ord.barsElapsed >= this.limitTtlBars || barCloseTs >= ord.expiresTs) {
        this.stats.limitsExpired += 1;
        this.logAudit({
          event: 'LIMIT_EXPIRED',
          ts: barCloseTs,
          symbol: ord.symbol,
          limitPrice: ord.limitPrice,
          barsElapsed: ord.barsElapsed
        });
      } else {
        stillPending.push(ord);
      }
    }
    this.pendingLimits = stillPending;
  }

  /**
   * Fast 1m tick monitor for resting `-0.5 * ATR` Buy-Limit orders and open position SL/TP2 checks.
   */
  onIntrabar1mUpdate(nowMs, bars1mBySymbol, orderBookFills = new Map()) {
    let changed = 0;

    // 1. Check pending buy limits on 1m bars
    const stillPending = [];
    for (const ord of this.pendingLimits) {
      const bars1m = bars1mBySymbol.get(ord.symbol) || [];
      const hitBar = bars1m.find((b) => b.openTime >= ord.placedTs && b.low <= ord.limitPrice);
      if (hitBar) {
        this._fillPendingLimit(ord, hitBar.closeTime || nowMs, orderBookFills.get(`ENTRY:${ord.symbol}`) || null);
        changed += 1;
      } else if (nowMs >= ord.expiresTs) {
        this.stats.limitsExpired += 1;
        this.logAudit({
          event: 'LIMIT_EXPIRED',
          ts: nowMs,
          symbol: ord.symbol,
          limitPrice: ord.limitPrice,
          barsElapsed: ord.barsElapsed
        });
        changed += 1;
      } else {
        stillPending.push(ord);
      }
    }
    this.pendingLimits = stillPending;

    // 2. Check open positions on 1m bars (SL strictly before TP2)
    const stillOpen = [];
    for (const pos of this.openPositions) {
      const bars1m = bars1mBySymbol.get(pos.symbol) || [];
      let closedNow = false;
      for (const b of bars1m) {
        if ((b.closeTime || b.openTime) <= pos.entryTs) continue;
        const exitOb = orderBookFills.get(`EXIT:${pos.symbol}`) || null;
        if (b.low <= pos.slPrice) {
          this._closePosition(pos, b.closeTime || nowMs, pos.slPrice, 'SL', exitOb);
          closedNow = true;
          changed += 1;
          break;
        }
        if (b.high >= pos.tpPrice) {
          this._closePosition(pos, b.closeTime || nowMs, pos.tpPrice, 'TP2', exitOb);
          closedNow = true;
          changed += 1;
          break;
        }
        if ((b.closeTime || nowMs) >= pos.maxHoldExitTs) {
          this._closePosition(pos, b.closeTime || nowMs, b.close, 'MAX_HOLD', exitOb);
          closedNow = true;
          changed += 1;
          break;
        }
      }
      if (!closedNow) stillOpen.push(pos);
    }
    this.openPositions = stillOpen;

    return changed;
  }

  serializeState() {
    return {
      version: 1,
      engineLabel: this.engineLabel,
      mode: this.mode,
      LIVE_TRADING: this.LIVE_TRADING,
      savedAt: new Date().toISOString(),
      lastProcessedCloseTime: this.lastProcessedCloseTime,
      startingEquityUsd: this.startingEquityUsd,
      peakEquityUsd: this.peakEquityUsd,
      maxDrawdownPct: this.maxDrawdownPct,
      circuitBreakerTripped: this.circuitBreakerTripped,
      circuitBreakerReason: this.circuitBreakerReason,
      openPositions: this.openPositions,
      pendingLimits: this.pendingLimits,
      closedTrades: this.closedTrades,
      recentFrictionBps: this.recentFrictionBps,
      symbolCooldowns: this.symbolCooldowns,
      stats: this.stats
    };
  }

  async saveStateAtomic(filePath = this.stateFilePath) {
    if (!filePath) return;
    await writeJsonStoreAtomic(filePath, this.serializeState());
  }

  async loadStateSafe(filePath = this.stateFilePath) {
    if (!filePath) return false;
    const data = await readJsonStoreSafe(filePath);
    if (!data || typeof data !== 'object') return false;
    this.lastProcessedCloseTime = Number(data.lastProcessedCloseTime || 0);
    this.startingEquityUsd = Number(data.startingEquityUsd || this.startingEquityUsd);
    this.peakEquityUsd = Number(data.peakEquityUsd || this.startingEquityUsd);
    this.maxDrawdownPct = Number(data.maxDrawdownPct || 0);
    this.circuitBreakerTripped = Boolean(data.circuitBreakerTripped);
    this.circuitBreakerReason = data.circuitBreakerReason || null;
    this.openPositions = Array.isArray(data.openPositions) ? data.openPositions : [];
    this.pendingLimits = Array.isArray(data.pendingLimits) ? data.pendingLimits : [];
    this.closedTrades = Array.isArray(data.closedTrades) ? data.closedTrades : [];
    this.recentFrictionBps = Array.isArray(data.recentFrictionBps) ? data.recentFrictionBps : [];
    this.symbolCooldowns = data.symbolCooldowns && typeof data.symbolCooldowns === 'object' ? data.symbolCooldowns : {};
    if (data.stats && typeof data.stats === 'object') {
      this.stats = {
        ...this.stats,
        ...data.stats,
        exitsByReason: { ...this.stats.exitsByReason, ...(data.stats.exitsByReason || {}) }
      };
    }
    return true;
  }
}

/**
 * Live 15m/1m Shadow Loop Controller for #59 INV8H_REVERSAL_SHADOW.
 */
export class Inv8hLiveLoopController {
  constructor(options = {}) {
    this.rootDir = options.rootDir || ROOT_DIR;
    this.engineTag = options.engineTag || 'inv8h';
    this.alabBookId = options.alabBookId || 'INV8H_REVERSAL_SHADOW';
    this.alabBookLabel = options.alabBookLabel || '#59 INV8H_REVERSAL_SHADOW (INV_8H_LIM_0.5ATR)';
    this.alabBookRules = options.alabBookRules || 'STRONG_SHORT -> LONG · -0.5x ATR Pullback Limit (4h TTL) · Raw SL / TP2 (No BE) · 8h Max Hold · 10% Slot (10s) · PAPER_SANDBOX';
    this.stateFilePath = options.stateFilePath || path.join(this.rootDir, 'data', 'inv8h_state.json');
    this.auditLogPath = options.auditLogPath || path.join(this.rootDir, 'inv8h_execution_audit.jsonl');
    this.warmupMinBars = options.warmupMinBars ?? 200;
    this.warmupFetchBars = Math.max(this.warmupMinBars + 10, options.warmupFetchBars ?? 290);
    this.maxTrackedSymbols = options.maxTrackedSymbols ?? 45;
    this.fetchJson = options.fetchJson || defaultFetchJson;
    this.logger = options.logger || console;

    this.engine = new Inv8hExecutionEngine({
      stateFilePath: this.stateFilePath,
      auditLogPath: this.auditLogPath,
      ...options.engineOptions
    });

    this.warmedUp = false;
    this.warmedSymbols = new Set();
    this.closedBarsCache = new Map();
    this.lastHeartbeat = null;
    this.lastError = null;
    this.runningCycle = false;
    this._timers = [];
    this.startedAt = new Date().toISOString();
    this.activeFeedVenue = 'binance_fapi';
    this.venueCooldownUntil = {};
    this.feedStats = {
      binance_fapi: { http418: 0, http429: 0, otherErrors: 0, successes: 0 },
      bybit: { http418: 0, http429: 0, otherErrors: 0, successes: 0 },
      okx: { http418: 0, http429: 0, otherErrors: 0, successes: 0 },
      binance_vision: { http418: 0, http429: 0, otherErrors: 0, successes: 0 }
    };
    this.recentFailovers = [];
  }

  _getOrderedVenues(nowMs = Date.now()) {
    const ready = [];
    const cooling = [];
    for (const v of FEED_VENUES) {
      if (Number(this.venueCooldownUntil[v] || 0) > nowMs) cooling.push(v);
      else ready.push(v);
    }
    return [...ready, ...cooling];
  }

  _recordVenueError(venue, httpStatus, err, nowMs = Date.now()) {
    const st = this.feedStats[venue];
    if (st) {
      if (httpStatus === 418) st.http418 += 1;
      else if (httpStatus === 429) st.http429 += 1;
      else st.otherErrors += 1;
    }
    if (httpStatus === 418 || httpStatus === 429) {
      this.venueCooldownUntil[venue] = nowMs + VENUE_THROTTLE_COOLDOWN_MS;
    }
  }

  _recordVenueSuccess(venue) {
    const st = this.feedStats[venue];
    if (st) st.successes += 1;
    this.activeFeedVenue = venue;
  }

  _logFeedFailover({ fromVenue, toVenue, httpStatus, kind, symbol = null, ts = Date.now() }) {
    const rec = {
      ts_iso: new Date(ts).toISOString(),
      from_venue: fromVenue,
      to_venue: toVenue,
      http_status: httpStatus ?? null,
      kind,
      symbol
    };
    this.recentFailovers.push(rec);
    if (this.recentFailovers.length > 50) this.recentFailovers = this.recentFailovers.slice(-50);
    this.logger.warn(
      `[${this.engineTag} FEED_FAILOVER] ${kind}${symbol ? `(${symbol})` : ''}: ${fromVenue} (HTTP ${httpStatus ?? 'ERR'}) -> ${toVenue}`
    );
    this.engine.logAudit({ event: 'FEED_FAILOVER', ts, ...rec });
  }

  async fetchClosedKlinesWithFailover(symbol, interval, limit, nowMs = Date.now(), timeoutMs = 8000) {
    const venues = this._getOrderedVenues(nowMs);
    let failedPrimary = null;
    let lastErr = null;
    const bybitInt = interval === '1m' ? '1' : interval === '1d' ? 'D' : '15';
    const okxBar = interval === '1m' ? '1m' : interval === '1d' ? '1Dutc' : '15m';
    const cappedLimit = Math.min(limit, 300);

    for (const venue of venues) {
      try {
        let closed = [];
        if (venue === 'binance_fapi') {
          const raw = await this.fetchJson(`${FAPI}/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`, timeoutMs);
          closed = parseClosedKlines(raw, nowMs, interval);
        } else if (venue === 'bybit') {
          const raw = await this.fetchJson(`${BYBIT_API}/v5/market/kline?category=linear&symbol=${symbol}&interval=${bybitInt}&limit=${limit}`, timeoutMs);
          closed = parseBybitClosedKlines(raw, nowMs, interval);
        } else if (venue === 'okx') {
          const instId = toOkxSwapInstId(symbol);
          if (!instId) continue;
          const raw = await this.fetchJson(`${OKX_API}/api/v5/market/candles?instId=${instId}&bar=${okxBar}&limit=${cappedLimit}`, timeoutMs);
          closed = parseOkxClosedKlines(raw, nowMs, interval);
        } else if (venue === 'binance_vision') {
          const raw = await this.fetchJson(`${VISION_API}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`, timeoutMs);
          closed = parseClosedKlines(raw, nowMs, interval);
        }
        if (closed.length > 0) {
          this._recordVenueSuccess(venue);
          if (failedPrimary) {
            this._logFeedFailover({
              fromVenue: failedPrimary.venue,
              toVenue: venue,
              httpStatus: failedPrimary.httpStatus,
              kind: `klines_${interval}`,
              symbol,
              ts: nowMs
            });
          }
          return { bars: closed, venue };
        }
      } catch (err) {
        const httpStatus = extractHttpStatus(err);
        this._recordVenueError(venue, httpStatus, err, nowMs);
        if (!failedPrimary) failedPrimary = { venue, httpStatus, error: err.message };
        lastErr = err;
      }
    }
    if (lastErr) throw lastErr;
    return { bars: [], venue: null };
  }

  async fetchTickersWithFailover(nowMs = Date.now(), timeoutMs = 8000) {
    const venues = this._getOrderedVenues(nowMs);
    let failedPrimary = null;
    let lastErr = null;

    for (const venue of venues) {
      try {
        let list = [];
        if (venue === 'binance_fapi') {
          const raw = await this.fetchJson(`${FAPI}/fapi/v1/ticker/24hr`, timeoutMs);
          list = Array.isArray(raw) ? raw : [];
        } else if (venue === 'bybit') {
          const raw = await this.fetchJson(`${BYBIT_API}/v5/market/tickers?category=linear`, timeoutMs);
          const items = Array.isArray(raw?.result?.list) ? raw.result.list : [];
          list = items.map((t) => ({
            symbol: t.symbol,
            quoteVolume: Number(t.turnover24h || 0),
            priceChangePercent: Number(t.price24hPcnt || 0) * 100,
            lastFundingRate: Number(t.fundingRate || 0)
          }));
        } else if (venue === 'okx') {
          const raw = await this.fetchJson(`${OKX_API}/api/v5/market/tickers?instType=SWAP`, timeoutMs);
          const items = Array.isArray(raw?.data) ? raw.data : [];
          list = items
            .map((t) => {
              const sym = fromOkxSwapInstId(t.instId);
              const last = Number(t.last || 0);
              const open24h = Number(t.open24h || 0);
              return sym ? {
                symbol: sym,
                quoteVolume: Number(t.volCcy24h || 0) * (last || 1),
                priceChangePercent: open24h > 0 ? ((last - open24h) / open24h) * 100 : 0
              } : null;
            })
            .filter(Boolean);
        } else if (venue === 'binance_vision') {
          const raw = await this.fetchJson(`${VISION_API}/api/v3/ticker/24hr`, timeoutMs);
          list = Array.isArray(raw) ? raw : [];
        }
        if (list.length > 0) {
          this._recordVenueSuccess(venue);
          if (failedPrimary) {
            this._logFeedFailover({
              fromVenue: failedPrimary.venue,
              toVenue: venue,
              httpStatus: failedPrimary.httpStatus,
              kind: 'tickers_24hr',
              ts: nowMs
            });
          }
          return { tickers: list, venue };
        }
      } catch (err) {
        const httpStatus = extractHttpStatus(err);
        this._recordVenueError(venue, httpStatus, err, nowMs);
        if (!failedPrimary) failedPrimary = { venue, httpStatus, error: err.message };
        lastErr = err;
      }
    }
    if (lastErr) throw lastErr;
    return { tickers: [], venue: null };
  }

  async fetchSymbolMetadata(sym, closedBars15m, premMap = new Map(), nowMs = Date.now()) {
    const prem = premMap.get(sym);
    let fr = prem?.lastFundingRate != null && Number.isFinite(Number(prem.lastFundingRate)) ? Number(prem.lastFundingRate) : 0;
    let pr = fr;
    let oiUsd = 0;
    let oiChg1h = 0;
    let oiDiv = false;
    let whaleLS = 1.5;
    let retailLong = 55;

    const skipBinance = Number(this.venueCooldownUntil.binance_fapi || 0) > nowMs;
    if (!skipBinance) {
      const safeBin = async (url) => {
        try {
          return await this.fetchJson(url, 5000);
        } catch (err) {
          const st = extractHttpStatus(err);
          if (st === 418 || st === 429) this._recordVenueError('binance_fapi', st, err, nowMs);
          return null;
        }
      };
      const [oiRaw, whRaw, rtRaw, frRaw] = await Promise.all([
        safeBin(`${FAPI}/futures/data/openInterestHist?symbol=${sym}&period=1h&limit=6`),
        safeBin(`${FAPI}/futures/data/topLongShortPositionRatio?symbol=${sym}&period=1h&limit=3`),
        safeBin(`${FAPI}/futures/data/globalLongShortAccountRatio?symbol=${sym}&period=1h&limit=3`),
        safeBin(`${FAPI}/fapi/v1/fundingRate?symbol=${sym}&limit=3`)
      ]);
      if (Array.isArray(oiRaw) && oiRaw.length >= 2) {
        const oi0 = Number(oiRaw[oiRaw.length - 2]?.sumOpenInterestValue || 0);
        const oi1 = oiRaw.length >= 3 ? Number(oiRaw[oiRaw.length - 3]?.sumOpenInterestValue || 0) : 0;
        if (oi0 > 0) {
          oiUsd = oi0;
          oiChg1h = oi1 > 0 ? ((oi0 - oi1) / oi1) * 100 : 0;
        }
      }
      if (Array.isArray(whRaw) && whRaw.length >= 2) {
        const v = Number(whRaw[whRaw.length - 2]?.longShortRatio);
        if (Number.isFinite(v) && v > 0) whaleLS = v;
      }
      if (Array.isArray(rtRaw) && rtRaw.length >= 2) {
        const v = Number(rtRaw[rtRaw.length - 2]?.longAccount) * 100;
        if (Number.isFinite(v) && v > 0 && v < 100) retailLong = v;
      }
      if (Array.isArray(frRaw) && frRaw.length >= 2) {
        const fLast = Number(frRaw[frRaw.length - 1]?.fundingRate);
        const fPrev = Number(frRaw[frRaw.length - 2]?.fundingRate);
        if (Number.isFinite(fLast)) fr = fLast;
        if (Number.isFinite(fPrev)) pr = fPrev;
      }
    } else {
      const [bybitOiRaw, bybitRatioRaw, bybitFrRaw] = await Promise.all([
        this.fetchJson(`${BYBIT_API}/v5/market/open-interest?category=linear&symbol=${sym}&intervalTime=1h&limit=6`, 5000).catch(() => null),
        this.fetchJson(`${BYBIT_API}/v5/market/account-ratio?category=linear&symbol=${sym}&period=1h&limit=3`, 5000).catch(() => null),
        this.fetchJson(`${BYBIT_API}/v5/market/funding/history?category=linear&symbol=${sym}&limit=3`, 5000).catch(() => null)
      ]);
      const oiParsed = parseBybitOpenInterest(bybitOiRaw, closedBars15m);
      if (oiParsed) {
        oiUsd = oiParsed.oiUsd || 0;
        oiChg1h = oiParsed.oiChg1h || 0;
        oiDiv = Boolean(oiParsed.oiDivergenceBearish);
      }
      const ratioParsed = parseBybitAccountRatio(bybitRatioRaw);
      if (ratioParsed) {
        whaleLS = ratioParsed.whaleLS;
        retailLong = ratioParsed.retailLong;
      }
      const frParsed = parseBybitFundingHistory(bybitFrRaw);
      if (frParsed) {
        fr = frParsed.fundingRate;
        pr = frParsed.prevFundingRate ?? fr;
      }
    }

    return { fundingRate: fr, prevFundingRate: pr, oiUsd, oiChg1h, oiDivergenceBearish: oiDiv, whaleLS, retailLong };
  }

  async initAndWarmup({ skipNetworkWarmup = false, nowMs = Date.now() } = {}) {
    const restored = await this.engine.loadStateSafe(this.stateFilePath);
    if (restored) {
      this.logger.log(
        `[${this.engineTag} STARTUP] Restored ${path.basename(this.stateFilePath)} (${this.engine.openPositions.length} open, ${this.engine.pendingLimits.length} pending)`
      );
    } else {
      await this.engine.saveStateAtomic(this.stateFilePath);
      this.logger.log(`[${this.engineTag} STARTUP] Initialized fresh PAPER_SANDBOX state -> ${this.stateFilePath}`);
    }
    if (!skipNetworkWarmup) {
      await this.warmupClosedBars(nowMs);
    }
    return {
      restored,
      warmedUp: this.warmedUp,
      warmedSymbolsCount: this.warmedSymbols.size,
      openPositions: this.engine.openPositions.length,
      pendingLimits: this.engine.pendingLimits.length
    };
  }

  async warmupClosedBars(nowMs = Date.now()) {
    try {
      const [btc15Res, tickerRes] = await Promise.all([
        this.fetchClosedKlinesWithFailover('BTCUSDT', '15m', this.warmupFetchBars, nowMs, 8000),
        this.fetchTickersWithFailover(nowMs, 8000)
      ]);
      const btc15 = btc15Res.bars;
      const tickers = tickerRes.tickers;
      if (btc15.length >= this.warmupMinBars) {
        this.closedBarsCache.set('BTCUSDT', btc15);
        this.warmedSymbols.add('BTCUSDT');
      }

      const mustTrack = new Set([
        ...this.engine.openPositions.map((p) => p.symbol),
        ...this.engine.pendingLimits.map((o) => o.symbol)
      ]);
      const movers = (Array.isArray(tickers) ? tickers : [])
        .filter((t) => t.symbol?.endsWith('USDT') && !t.symbol.includes('_') && t.symbol !== 'BTCUSDT' && !isExcludedResMomSymbol(t.symbol))
        .filter((t) => Number(t.quoteVolume || 0) >= 5e6 && Math.abs(Number(t.priceChangePercent || 0)) >= 5)
        .sort((a, b) => Math.abs(Number(b.priceChangePercent || 0)) - Math.abs(Number(a.priceChangePercent || 0)))
        .slice(0, this.maxTrackedSymbols)
        .map((t) => t.symbol);

      const targets = [...new Set([...mustTrack, ...movers])];
      for (let i = 0; i < targets.length; i += 6) {
        const batch = targets.slice(i, i + 6);
        await Promise.all(batch.map(async (sym) => {
          try {
            const res = await this.fetchClosedKlinesWithFailover(sym, '15m', this.warmupFetchBars, nowMs, 6500);
            if (res.bars.length >= this.warmupMinBars) {
              this.closedBarsCache.set(sym, res.bars);
              this.warmedSymbols.add(sym);
            }
          } catch {}
        }));
      }

      this.warmedUp = this.warmedSymbols.has('BTCUSDT');
      if (this.warmedUp) this.lastError = null;
      this.logger.log(
        `[${this.engineTag} WARMUP] Backfilled >=${this.warmupMinBars} closed 15m bars for ${this.warmedSymbols.size} symbols via ${this.activeFeedVenue} (BTCUSDT=${btc15.length} bars, warmedUp=${this.warmedUp})`
      );
    } catch (err) {
      this.lastError = `Warmup error: ${err.message}`;
      this.logger.warn(`[${this.engineTag} WARMUP] ${this.lastError}`);
    }
  }

  async processClosedBarPayload({ barCloseTs, btcClosed15m, barsBySymbol, candidates = [], orderBookFills = new Map() }) {
    if (!Array.isArray(btcClosed15m) || btcClosed15m.length < this.warmupMinBars) {
      return { skipped: true, reason: `WARMUP_INCOMPLETE (${btcClosed15m?.length || 0} < ${this.warmupMinBars})` };
    }
    if (!this.engine.shouldProcessBarClose(barCloseTs)) {
      return { skipped: true, reason: `DUPLICATE_BAR_CLOSE (${barCloseTs} <= ${this.engine.lastProcessedCloseTime})` };
    }

    this.engine.onClosedBarMarketUpdate(barCloseTs, barsBySymbol, orderBookFills);
    const placed = this.engine.placePullbackLimits(barCloseTs, candidates);
    this.engine.markBarCloseProcessed(barCloseTs);
    await this.engine.saveStateAtomic(this.stateFilePath);

    this.lastHeartbeat = {
      ts: barCloseTs,
      ts_iso: new Date(barCloseTs).toISOString(),
      openPositions: this.engine.openPositions.length,
      pendingLimits: this.engine.pendingLimits.length,
      equityUsd: this.engine.getCurrentEquityUsd(),
      placedCount: placed.length
    };
    return { skipped: false, barCloseTs, placed, heartbeat: this.lastHeartbeat };
  }

  async runLiveClosedBarCycle(nowMs = Date.now()) {
    if (this.runningCycle) return { skipped: true, reason: 'CYCLE_IN_FLIGHT' };
    this.runningCycle = true;
    try {
      const [btc15Res, tickerRes] = await Promise.all([
        this.fetchClosedKlinesWithFailover('BTCUSDT', '15m', this.warmupFetchBars, nowMs, 8000),
        this.fetchTickersWithFailover(nowMs, 8000)
      ]);
      const btc15 = btc15Res.bars;
      const tickers = tickerRes.tickers;
      if (btc15.length < this.warmupMinBars) {
        return { skipped: true, reason: `BTC_WARMUP_INCOMPLETE (${btc15.length} < ${this.warmupMinBars})` };
      }

      const lastClosedBtc = btc15[btc15.length - 1];
      const barCloseTs = lastClosedBtc.openTime + M15_MS;
      this.closedBarsCache.set('BTCUSDT', btc15);
      this.warmedSymbols.add('BTCUSDT');
      this.warmedUp = true;
      this.lastError = null;

      if (barCloseTs <= this.engine.lastProcessedCloseTime) {
        return { skipped: true, reason: `DUPLICATE_BAR_CLOSE (${barCloseTs})` };
      }

      const btcCtx = computeBtcClosedContext(btc15, []);
      const premMap = new Map();
      for (const t of (Array.isArray(tickers) ? tickers : [])) {
        if (t.lastFundingRate != null) premMap.set(t.symbol, { symbol: t.symbol, lastFundingRate: t.lastFundingRate });
      }

      const activeSyms = new Set([
        ...this.engine.openPositions.map((p) => p.symbol),
        ...this.engine.pendingLimits.map((o) => o.symbol)
      ]);
      const candidateSyms = (Array.isArray(tickers) ? tickers : [])
        .filter((t) => t.symbol?.endsWith('USDT') && !t.symbol.includes('_') && t.symbol !== 'BTCUSDT' && !isExcludedResMomSymbol(t.symbol))
        .filter((t) => Number(t.quoteVolume || 0) >= 5e6 && Math.abs(Number(t.priceChangePercent || 0)) >= 8)
        .sort((a, b) => Math.abs(Number(b.priceChangePercent || 0)) - Math.abs(Number(a.priceChangePercent || 0)))
        .slice(0, this.maxTrackedSymbols)
        .map((t) => t.symbol);

      const targets = [...new Set([...activeSyms, ...candidateSyms])];
      const barsBySymbol = new Map();
      const candidates = [];

      for (let i = 0; i < targets.length; i += 6) {
        const batch = targets.slice(i, i + 6);
        await Promise.all(batch.map(async (sym) => {
          try {
            const klRes = await this.fetchClosedKlinesWithFailover(sym, '15m', this.warmupFetchBars, nowMs, 6500);
            const closed = klRes.bars;
            if (!closed.length) return;
            barsBySymbol.set(sym, closed[closed.length - 1]);
            if (closed.length < this.warmupMinBars) return;
            this.closedBarsCache.set(sym, closed);
            this.warmedSymbols.add(sym);

            const meta = await this.fetchSymbolMetadata(sym, closed, premMap, nowMs);
            const cand = buildInv8hClosedBarCandidate({
              symbol: sym,
              closedBars15m: closed,
              btcCtx,
              ...meta,
              symbolCooldowns: this.engine.symbolCooldowns,
              warmupMinBars: this.warmupMinBars
            });
            if (cand) candidates.push(cand);
          } catch {}
        }));
      }

      // Query live L2 order book for any pending limit that hit on this closed bar or open position hitting SL/MAX_HOLD
      const orderBookFills = new Map();
      const obReqs = [];
      for (const ord of this.engine.pendingLimits) {
        const bar = barsBySymbol.get(ord.symbol);
        if (bar && bar.low <= ord.limitPrice) {
          obReqs.push({ key: `ENTRY:${ord.symbol}`, symbol: ord.symbol, side: 'BUY', notionalUsd: ord.notionalUsd });
        }
      }
      for (const pos of this.engine.openPositions) {
        const bar = barsBySymbol.get(pos.symbol);
        if (bar && (bar.low <= pos.slPrice || barCloseTs >= pos.maxHoldExitTs)) {
          obReqs.push({ key: `EXIT:${pos.symbol}`, symbol: pos.symbol, side: 'SELL', notionalUsd: pos.notionalUsd });
        }
      }
      await Promise.all(obReqs.map(async (req) => {
        const ob = await fetchLiveOrderBookFill(req.symbol, req.side, req.notionalUsd, this.fetchJson, {
          venues: this._getOrderedVenues(nowMs),
          onVenueError: (v, st, err) => this._recordVenueError(v, st, err, nowMs),
          onVenueSuccess: (v) => this._recordVenueSuccess(v),
          onFailover: (info) => this._logFeedFailover({ ...info, ts: nowMs })
        });
        if (ob) orderBookFills.set(req.key, ob);
      }));

      return await this.processClosedBarPayload({ barCloseTs, btcClosed15m: btc15, barsBySymbol, candidates, orderBookFills });
    } catch (err) {
      this.lastError = err.message;
      this.logger.warn(`[${this.engineTag} 15m LOOP ERROR] ${err.message}`);
      return { skipped: true, reason: err.message };
    } finally {
      this.runningCycle = false;
    }
  }

  async tickLive1mMonitor(nowMs = Date.now()) {
    if (!this.engine.pendingLimits.length && !this.engine.openPositions.length) return 0;
    const syms = [...new Set([
      ...this.engine.pendingLimits.map((o) => o.symbol),
      ...this.engine.openPositions.map((p) => p.symbol)
    ])];
    const bars1mBySymbol = new Map();
    const orderBookFills = new Map();

    await Promise.all(syms.map(async (sym) => {
      try {
        const res1m = await this.fetchClosedKlinesWithFailover(sym, '1m', 5, nowMs, 4500);
        if (!res1m.bars.length) return;
        bars1mBySymbol.set(sym, res1m.bars);

        const ord = this.engine.pendingLimits.find((o) => o.symbol === sym);
        if (ord && res1m.bars.some((b) => b.openTime >= ord.placedTs && b.low <= ord.limitPrice)) {
          const ob = await fetchLiveOrderBookFill(sym, 'BUY', ord.notionalUsd, this.fetchJson, {
            venues: this._getOrderedVenues(nowMs),
            onVenueError: (v, st, err) => this._recordVenueError(v, st, err, nowMs),
            onVenueSuccess: (v) => this._recordVenueSuccess(v),
            onFailover: (info) => this._logFeedFailover({ ...info, ts: nowMs })
          });
          if (ob) orderBookFills.set(`ENTRY:${sym}`, ob);
        }

        const pos = this.engine.openPositions.find((p) => p.symbol === sym);
        if (pos && res1m.bars.some((b) => b.low <= pos.slPrice || (b.closeTime || nowMs) >= pos.maxHoldExitTs)) {
          const ob = await fetchLiveOrderBookFill(sym, 'SELL', pos.notionalUsd, this.fetchJson, {
            venues: this._getOrderedVenues(nowMs),
            onVenueError: (v, st, err) => this._recordVenueError(v, st, err, nowMs),
            onVenueSuccess: (v) => this._recordVenueSuccess(v),
            onFailover: (info) => this._logFeedFailover({ ...info, ts: nowMs })
          });
          if (ob) orderBookFills.set(`EXIT:${sym}`, ob);
        }
      } catch {}
    }));

    const changed = this.engine.onIntrabar1mUpdate(nowMs, bars1mBySymbol, orderBookFills);
    if (changed > 0) {
      await this.engine.saveStateAtomic(this.stateFilePath);
    }
    return changed;
  }

  async start() {
    await this.initAndWarmup();

    const scheduleNext15mBoundary = () => {
      const now = Date.now();
      const nextBoundary = Math.ceil(now / M15_MS) * M15_MS + 6_000;
      const delayMs = Math.max(2_000, nextBoundary - now);
      const t = setTimeout(async () => {
        await this.runLiveClosedBarCycle().catch(() => {});
        scheduleNext15mBoundary();
      }, delayMs);
      this._timers.push(t);
    };
    scheduleNext15mBoundary();

    const warmupRetryTimer = setInterval(() => {
      if (this.warmedUp) {
        clearInterval(warmupRetryTimer);
        return;
      }
      if (!this.runningCycle) this.warmupClosedBars().catch(() => {});
    }, 60_000);
    this._timers.push(warmupRetryTimer);

    this._timers.push(setInterval(() => {
      this.runLiveClosedBarCycle().catch(() => {});
    }, 60_000));

    this._timers.push(setInterval(() => {
      this.tickLive1mMonitor().catch(() => {});
    }, 60_000));

    return this;
  }

  stop() {
    for (const t of this._timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    this._timers = [];
  }

  getScorecard() {
    return {
      engineTag: this.engineTag,
      strategy: 'INV_8H_LIM_0.5ATR',
      mode: this.engine.mode,
      LIVE_TRADING: this.engine.LIVE_TRADING,
      stateFile: path.basename(this.stateFilePath),
      auditLog: path.basename(this.auditLogPath),
      warmedUp: this.warmedUp,
      warmedSymbolsCount: this.warmedSymbols.size,
      warmupMinBars: this.warmupMinBars,
      activeFeedVenue: this.activeFeedVenue,
      feedStats: this.feedStats,
      recentFailovers: this.recentFailovers.slice(-15),
      lastProcessedCloseTime: this.engine.lastProcessedCloseTime,
      lastProcessedCloseIso: this.engine.lastProcessedCloseTime
        ? new Date(this.engine.lastProcessedCloseTime).toISOString()
        : null,
      activeSlots: this.engine.getTotalOccupiedSlots(),
      maxSlots: this.engine.maxSlots,
      openPositions: this.engine.openPositions,
      pendingLimits: this.engine.pendingLimits.map((o) => ({
        ...o,
        remainingTtlBars: Math.max(0, this.engine.limitTtlBars - (o.barsElapsed || 0))
      })),
      rollingRtFrictionBps: Number(this.engine.getRollingFrictionBps().toFixed(2)),
      circuitBreakerTripped: this.engine.circuitBreakerTripped,
      circuitBreakerReason: this.engine.circuitBreakerReason,
      stats: this.engine.stats,
      lastHeartbeat: this.lastHeartbeat,
      lastError: this.lastError
    };
  }

  getALabPayload() {
    const startBal = Number(this.engine.startingEquityUsd || 1000);
    const st = this.engine.stats || {};
    const realizedPnlUsd = Number(st.realizedPnlUsd ?? 0);
    const closedList = Array.isArray(this.engine.closedTrades) ? this.engine.closedTrades : [];
    let wins = 0;
    let grossWinUsd = 0;
    let grossLossUsd = 0;
    for (const tr of closedList) {
      const p = Number(tr.pnlUsd || 0);
      if (p > 0) {
        wins += 1;
        grossWinUsd += p;
      } else if (p < 0) {
        grossLossUsd += Math.abs(p);
      }
    }
    const winRatePct = closedList.length > 0 ? Number(((wins / closedList.length) * 100).toFixed(1)) : null;
    const profitFactor = grossLossUsd > 0
      ? Number((grossWinUsd / grossLossUsd).toFixed(2))
      : (grossWinUsd > 0 ? 99 : null);
    const equity = Number((startBal + realizedPnlUsd).toFixed(2));
    const roiPct = Number((((equity - startBal) / startBal) * 100).toFixed(2));
    const maxDrawdownPct = Number(this.engine.maxDrawdownPct || 0);
    const rollingRtFrictionBps = Number(this.engine.getRollingFrictionBps().toFixed(2));

    const openTrades = (this.engine.openPositions || []).map((p) => ({
      symbol: p.symbol,
      side: p.side,
      bucket: p.bucket,
      entryPrice: p.fillPrice,
      tpPrice: p.tpPrice,
      slPrice: p.slPrice,
      notionalUsd: p.notionalUsd,
      openedAt: p.entryTs ? new Date(p.entryTs).toISOString() : null
    }));
    const pendingLimits = (this.engine.pendingLimits || []).map((o) => ({
      symbol: o.symbol,
      side: o.side || 'LONG',
      limitPrice: o.limitPrice,
      notionalUsd: o.notionalUsd,
      remainingTtlBars: Math.max(0, this.engine.limitTtlBars - (o.barsElapsed || 0)),
      createdAt: o.placedTs ? new Date(o.placedTs).toISOString() : null
    }));
    const recentClosed = closedList.slice(-20).reverse();

    return {
      startedAt: this.startedAt,
      lastRefreshAt: this.lastHeartbeat?.ts_iso || this.startedAt,
      books: {
        [this.alabBookId]: {
          id: this.alabBookId,
          label: this.alabBookLabel,
          rules: this.alabBookRules,
          equity,
          roiPct,
          maxDrawdownPct,
          openCount: openTrades.length,
          pendingCount: pendingLimits.length,
          closedCount: closedList.length,
          winRatePct,
          profitFactor,
          rollingRtFrictionBps,
          regime: 'INV_8H',
          warmedUp: this.warmedUp,
          warmedSymbolsCount: this.warmedSymbols.size,
          activeFeedVenue: this.activeFeedVenue,
          mode: this.engine.mode,
          LIVE_TRADING: this.engine.LIVE_TRADING,
          circuitBreakerTripped: this.engine.circuitBreakerTripped,
          circuitBreakerReason: this.engine.circuitBreakerReason,
          openTrades,
          pendingLimits,
          recentClosed
        }
      }
    };
  }
}

let _inv8hController = null;

export function getInv8hController() {
  if (!_inv8hController) {
    _inv8hController = new Inv8hLiveLoopController();
  }
  return _inv8hController;
}

export async function startInv8hLiveLoop() {
  const ctrl = getInv8hController();
  return ctrl.start();
}

export function getInv8hScorecard() {
  return getInv8hController().getScorecard();
}

export function getInv8hALabPayload() {
  return getInv8hController().getALabPayload();
}
