/**
 * v10-C Live Execution & Structural Vulnerability Guardrails (Part 28)
 *
 * Standalone, zero-dependency ESM module designed to sit alongside frozen
 * `red/v10UnifiedEngine.js` (NEVER modifies frozen engine) for Shadow Slot #61
 * and future staged live promotion.
 *
 * Anchor Profile: `F4-B + L1-WAVE3`
 *   - MI-1 Poker-8 Kelly overlay + 1.25x base slot, N100/G150, <= 3 concurrent longs per 2h wave.
 *
 * Enforces all 6 audited structural vulnerability protections + Blind Spot #2:
 *   1. Exchange ADL & Dynamic Tiered MMR: <= 0.5% 24h-vol notional cap + `adlQuantile >= 4` alerts.
 *   2. Survivorship & Delisting Jump Risk: Hard-block delisting notices, `< $15M` 24h vol, or `> 150 bps` mark-vs-last divergence.
 *   3. Mark-Price vs. Last-Price Stop Divergence: `MARK_PRICE` `STOP_MARKET` `reduceOnly` orders + stop divergence telemetry.
 *   4. API 429/503 Storm Resilience: Deterministic idempotent `newClientOrderId`, post-fill stop attachment retry, 15s reconciliation watchdog.
 *   5. Low-Cap Capacity Ceiling: Notional capped at `min(kelly_slot, 0.25 * top5_depth_usd, 0.005 * vol24h_usd)`.
 *   6. Poker-8 Ridge Weight Drift: Rolling 60-trade paired Kelly-vs-flat check; auto-revert to `1.0x` flat (`V10C-0`) if `t < -1.5`.
 *   7. Blind Spot #2 (`L1-WAVE3`): Causal 2h rolling window cap of `<= 3` concurrent longs across all 4 long legs.
 */

import crypto from 'node:crypto';

export const HOUR_MS = 3_600_000;

export const LONG_LEGS = Object.freeze([
  'FLUSH_L',
  'INV8H_REVERSAL',
  'SL48_LIM',
  'FLIPS_INV8H'
]);

export const SHORT_LEGS = Object.freeze([
  'SQ_BLEED',
  'EUPHORIA_S4'
]);

export const GUARDRAIL_DEFAULTS = Object.freeze({
  slotId: 'S61',
  anchorProfile: 'F4-B+L1-WAVE3',
  f4bBaseSlotMult: 1.25,
  maxSlots: 10,
  minOrderNotionalUsd: 10,

  // Blind Spot #2: L1-WAVE3
  waveLongWindowMs: 2 * HOUR_MS,
  waveMaxLongsPer2h: 3,

  // Vulnerability #1: Exchange ADL & Dynamic Tiered MMR
  maxVol24hNotionalFrac: 0.005,   // <= 0.5% of 24h futures volume
  adlAlertQuantile: 4,            // Binance adlQuantile 1..5; >= 4 alerts

  // Vulnerability #2: Survivorship & Delisting Jump Risk
  minVol24hUsd: 15_000_000,       // Hard-block < $15M 24h futures volume
  maxMarkLastDivergenceBps: 150,  // Hard-block > 150 bps mark-vs-last divergence

  // Vulnerability #3: Mark-Price vs. Last-Price Stop Divergence
  stopOrderType: 'STOP_MARKET',
  stopWorkingType: 'MARK_PRICE',
  stopReduceOnly: true,

  // Vulnerability #4: API 429/503 Storms
  reconcileIntervalMs: 15_000,    // 15s reconciliation watchdog
  stopAttachMaxRetries: 5,
  stopAttachBaseDelayMs: 250,

  // Vulnerability #5: Low-Cap Capacity Ceiling
  maxTop5DepthFrac: 0.25,         // <= 25% of visible top-5 L2 book depth

  // Vulnerability #6: Poker-8 Ridge Weight Drift
  driftWindowTrades: 60,
  driftAutoRevertSeThreshold: 1.5, // Auto-revert to 1.0x flat if Kelly lags flat by > 1.5 SE
  driftRecoverySeThreshold: 0.0    // Restore Kelly once paired t-stat recovers >= 0.0
});

/**
 * Compute absolute mark-vs-last divergence in basis points.
 */
export function computeMarkLastDivergenceBps(markPrice, lastPrice) {
  const m = Number(markPrice);
  const l = Number(lastPrice);
  if (!Number.isFinite(m) || !Number.isFinite(l) || m <= 0 || l <= 0) {
    return NaN;
  }
  return (Math.abs(l - m) / m) * 10_000;
}

/**
 * Vulnerability #4: Deterministic, Binance-compliant idempotent `newClientOrderId` (<= 36 chars).
 * Re-submitting the same logical order after a 429/503 timeout produces the exact same ID,
 * preventing duplicate fills on exchange retry.
 */
export function generateIdempotentClientOrderId({
  slotId = GUARDRAIL_DEFAULTS.slotId,
  action = 'ENT',
  leg = 'LEG',
  symbol = 'UNK',
  signalTs = 0
}) {
  const legCode = String(leg).replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'LEG';
  const symCode = String(symbol).replace(/USDT$/i, '').replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() || 'SYM';
  const actCode = String(action).replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'ORD';
  const slotCode = String(slotId).replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'S61';
  const rawKey = `${slotCode}|${actCode}|${leg}|${symbol}|${Math.floor(Number(signalTs) || 0)}`;
  const hash = crypto.createHash('sha256').update(rawKey).digest('hex').slice(0, 12);
  const id = `${slotCode}_${actCode}_${legCode}_${symCode}_${hash}`;
  return id.slice(0, 36);
}

/**
 * Vulnerability #3: Build an exchange-side `STOP_MARKET` `reduceOnly` payload anchored to `MARK_PRICE`.
 */
export function buildProtectiveStopOrder({
  slotId = GUARDRAIL_DEFAULTS.slotId,
  leg,
  symbol,
  positionSide,
  stopPrice,
  quantity,
  signalTs
}) {
  const isLong = String(positionSide).toUpperCase() === 'LONG';
  const exitSide = isLong ? 'SELL' : 'BUY';
  const stopPx = Number(stopPrice);
  const qty = Number(quantity);
  if (!Number.isFinite(stopPx) || stopPx <= 0) {
    throw new Error(`Invalid stopPrice for ${symbol}: ${stopPrice}`);
  }
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error(`Invalid quantity for ${symbol}: ${quantity}`);
  }
  return {
    symbol: String(symbol).toUpperCase(),
    side: exitSide,
    type: GUARDRAIL_DEFAULTS.stopOrderType,
    workingType: GUARDRAIL_DEFAULTS.stopWorkingType,
    reduceOnly: GUARDRAIL_DEFAULTS.stopReduceOnly,
    stopPrice: stopPx,
    quantity: qty,
    priceProtect: true,
    newClientOrderId: generateIdempotentClientOrderId({
      slotId,
      action: 'STP',
      leg,
      symbol,
      signalTs
    })
  };
}

/**
 * Vulnerability #3: Measure Mark-Price vs. Last-Price stop divergence on every stop check/trigger.
 */
export function evaluateStopDivergence({ side, stopPrice, markPrice, lastPrice }) {
  const isLong = String(side).toUpperCase() === 'LONG';
  const sp = Number(stopPrice);
  const mp = Number(markPrice);
  const lp = Number(lastPrice);
  const markVsLastBps = computeMarkLastDivergenceBps(mp, lp);
  const triggeredOnMark = Number.isFinite(mp) && Number.isFinite(sp)
    ? (isLong ? mp <= sp : mp >= sp)
    : false;
  const triggeredOnLast = Number.isFinite(lp) && Number.isFinite(sp)
    ? (isLong ? lp <= sp : lp >= sp)
    : false;
  return {
    side: isLong ? 'LONG' : 'SHORT',
    stopPrice: sp,
    markPrice: mp,
    lastPrice: lp,
    markVsLastBps: Number.isFinite(markVsLastBps) ? Number(markVsLastBps.toFixed(2)) : null,
    triggeredOnMark,
    triggeredOnLast,
    phantomLastStop: triggeredOnLast && !triggeredOnMark,
    missedLastStopOnMarkGap: triggeredOnMark && !triggeredOnLast
  };
}

/**
 * Vulnerability #2: Pre-trade survivorship, delisting, liquidity, and mark-vs-last hygiene gate.
 */
export function evaluatePreTradeHygiene(marketSnap, cfg = GUARDRAIL_DEFAULTS) {
  const reasons = [];
  const status = String(marketSnap?.contractStatus || 'TRADING').toUpperCase();
  const hasDelisting = Boolean(marketSnap?.isDelisting)
    || Boolean(marketSnap?.delistingNotice)
    || (status !== 'TRADING')
    || (Number.isFinite(Number(marketSnap?.deliveryDate))
      && Number(marketSnap.deliveryDate) > 0
      && Number(marketSnap.deliveryDate) < Date.now() + 30 * 24 * HOUR_MS);

  if (hasDelisting) {
    reasons.push(`DELISTING_OR_NON_TRADING_STATUS(${status})`);
  }

  const vol24hUsd = Number(marketSnap?.vol24hUsd);
  if (!Number.isFinite(vol24hUsd) || vol24hUsd < cfg.minVol24hUsd) {
    reasons.push(`LOW_24H_VOLUME(${Number.isFinite(vol24hUsd) ? Math.round(vol24hUsd) : 'NaN'} < ${cfg.minVol24hUsd})`);
  }

  const divBps = computeMarkLastDivergenceBps(marketSnap?.markPrice, marketSnap?.lastPrice);
  if (!Number.isFinite(divBps)) {
    reasons.push('MISSING_MARK_OR_LAST_PRICE');
  } else if (divBps > cfg.maxMarkLastDivergenceBps) {
    reasons.push(`MARK_LAST_DIVERGENCE(${divBps.toFixed(1)}bps > ${cfg.maxMarkLastDivergenceBps}bps)`);
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    vol24hUsd: Number.isFinite(vol24hUsd) ? vol24hUsd : null,
    markVsLastBps: Number.isFinite(divBps) ? Number(divBps.toFixed(2)) : null
  };
}

/**
 * Vulnerabilities #1 & #5: Capacity- & volume-aware notional cap.
 * Caps per-symbol notional at `min(kellySlotUsd, 0.25 * top5DepthUsd, 0.005 * vol24hUsd)`.
 */
export function computeCappedNotionalUsd({
  kellySlotUsd,
  top5DepthUsd,
  vol24hUsd,
  cfg = GUARDRAIL_DEFAULTS
}) {
  const kelly = Math.max(0, Number(kellySlotUsd) || 0);
  const depthCap = Number.isFinite(Number(top5DepthUsd)) && Number(top5DepthUsd) > 0
    ? Number(top5DepthUsd) * cfg.maxTop5DepthFrac
    : Infinity;
  const volCap = Number.isFinite(Number(vol24hUsd)) && Number(vol24hUsd) > 0
    ? Number(vol24hUsd) * cfg.maxVol24hNotionalFrac
    : Infinity;

  let effectiveNotionalUsd = kelly;
  let bindingCap = 'KELLY_SLOT';

  if (depthCap < effectiveNotionalUsd) {
    effectiveNotionalUsd = depthCap;
    bindingCap = 'L2_TOP5_DEPTH_25PCT';
  }
  if (volCap < effectiveNotionalUsd) {
    effectiveNotionalUsd = volCap;
    bindingCap = 'VOL24H_050PCT';
  }

  const blockedBelowMin = effectiveNotionalUsd < cfg.minOrderNotionalUsd;
  return {
    kellySlotUsd: Number(kelly.toFixed(2)),
    depthCapUsd: Number.isFinite(depthCap) ? Number(depthCap.toFixed(2)) : null,
    volCapUsd: Number.isFinite(volCap) ? Number(volCap.toFixed(2)) : null,
    effectiveNotionalUsd: blockedBelowMin ? 0 : Number(effectiveNotionalUsd.toFixed(2)),
    bindingCap: blockedBelowMin ? 'BELOW_MIN_NOTIONAL' : bindingCap,
    wasTrimmed: effectiveNotionalUsd < kelly - 1e-6,
    blockedBelowMin
  };
}

/**
 * Vulnerability #1: Evaluate live ADL quantile (`1..5`) for an open position.
 */
export function evaluateAdlRisk({ symbol, side, leg, adlQuantile, unrealizedPnlPct = null }, cfg = GUARDRAIL_DEFAULTS) {
  const q = Number(adlQuantile);
  const isAlert = Number.isFinite(q) && q >= cfg.adlAlertQuantile;
  return {
    alert: isAlert,
    severity: q >= 5 ? 'CRITICAL' : (isAlert ? 'HIGH' : 'NORMAL'),
    symbol: String(symbol || '').toUpperCase(),
    side: String(side || '').toUpperCase(),
    leg: leg || null,
    adlQuantile: Number.isFinite(q) ? q : null,
    unrealizedPnlPct,
    recommendedAction: q >= 5 ? 'TRIM_50PCT_OR_HEDGE' : (isAlert ? 'MONITOR_CLOSELY_PREPARE_TRIM' : 'NONE')
  };
}

/**
 * Blind Spot #2 (`L1-WAVE3`): Causal 2h rolling window cap on concurrent LONG entries
 * across all 4 long legs combined (`<= 3` per 2h).
 */
export class WaveLongClusteringGuard {
  constructor(options = {}) {
    this.windowMs = options.waveLongWindowMs ?? GUARDRAIL_DEFAULTS.waveLongWindowMs;
    this.maxLongs = options.waveMaxLongsPer2h ?? GUARDRAIL_DEFAULTS.waveMaxLongsPer2h;
    this.recentLongs = []; // [{ ts, symbol, leg }]
  }

  _prune(nowTs) {
    const cutoff = nowTs - this.windowMs;
    this.recentLongs = this.recentLongs.filter((r) => r.ts > cutoff);
  }

  canEnter({ side, leg, nowTs }) {
    const isLong = String(side).toUpperCase() === 'LONG' || LONG_LEGS.includes(leg);
    if (!isLong) {
      return { allowed: true, activeWaveLongs: this.recentLongs.length, reason: null };
    }
    this._prune(nowTs);
    if (this.recentLongs.length >= this.maxLongs) {
      return {
        allowed: false,
        activeWaveLongs: this.recentLongs.length,
        reason: `L1_WAVE3_CAP(${this.recentLongs.length}/${this.maxLongs} longs in ${Math.round(this.windowMs / HOUR_MS)}h)`
      };
    }
    return { allowed: true, activeWaveLongs: this.recentLongs.length, reason: null };
  }

  recordEntry({ side, leg, symbol, ts }) {
    const isLong = String(side).toUpperCase() === 'LONG' || LONG_LEGS.includes(leg);
    if (!isLong) return;
    this._prune(ts);
    this.recentLongs.push({ ts, symbol, leg });
  }
}

/**
 * Vulnerability #6: Rolling 60-trade Poker-8 Ridge Weight Drift Auto-Revert Monitor.
 * Tracks paired `(kellyWeightedRet - flatWeightedRet)` across closed trades.
 * If Kelly-weighted PnL lags flat-weighted PnL by `> 1.5` standard errors (`tStat < -1.5`),
 * auto-reverts sizing multiplier to `1.0x` flat (`V10C-0`).
 */
export class KellyDriftMonitor {
  constructor(options = {}) {
    this.windowSize = options.driftWindowTrades ?? GUARDRAIL_DEFAULTS.driftWindowTrades;
    this.revertThresholdSe = options.driftAutoRevertSeThreshold ?? GUARDRAIL_DEFAULTS.driftAutoRevertSeThreshold;
    this.recoveryThresholdSe = options.driftRecoverySeThreshold ?? GUARDRAIL_DEFAULTS.driftRecoverySeThreshold;
    this.history = []; // [{ ts, symbol, leg, flatRetPct, kellyMult, kellyRetPct, diffPct }]
    this.revertedToFlat = false;
    this.lastEvent = null;
  }

  recordClosedTrade({ ts = Date.now(), symbol, leg, flatRetPct, kellyMult }) {
    const flat = Number(flatRetPct);
    const mult = Number(kellyMult);
    if (!Number.isFinite(flat) || !Number.isFinite(mult)) return this.getStatus();
    const kellyRetPct = flat * mult;
    const diffPct = kellyRetPct - flat;
    this.history.push({ ts, symbol, leg, flatRetPct: flat, kellyMult: mult, kellyRetPct, diffPct });
    if (this.history.length > this.windowSize) {
      this.history = this.history.slice(-this.windowSize);
    }

    const status = this.getStatus();
    if (status.ready) {
      if (!this.revertedToFlat && status.tStat < -this.revertThresholdSe) {
        this.revertedToFlat = true;
        this.lastEvent = {
          event: 'KELLY_DRIFT_AUTO_REVERT',
          ts,
          tStat: status.tStat,
          meanDiffPct: status.meanDiffPct,
          sePct: status.sePct,
          windowTrades: status.n
        };
      } else if (this.revertedToFlat && status.tStat >= this.recoveryThresholdSe) {
        this.revertedToFlat = false;
        this.lastEvent = {
          event: 'KELLY_DRIFT_RECOVERED',
          ts,
          tStat: status.tStat,
          meanDiffPct: status.meanDiffPct,
          sePct: status.sePct,
          windowTrades: status.n
        };
      }
    }
    return this.getStatus();
  }

  getStatus() {
    const n = this.history.length;
    if (n < 2) {
      return {
        n,
        ready: false,
        revertedToFlat: this.revertedToFlat,
        meanDiffPct: 0,
        sePct: 0,
        tStat: 0,
        lastEvent: this.lastEvent
      };
    }
    const diffs = this.history.map((h) => h.diffPct);
    const mean = diffs.reduce((s, x) => s + x, 0) / n;
    const variance = diffs.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1);
    const std = Math.sqrt(Math.max(0, variance));
    const se = std / Math.sqrt(n);
    const tStat = se > 1e-12 ? (mean / se) : (mean < 0 ? -Infinity : (mean > 0 ? Infinity : 0));
    return {
      n,
      ready: n >= this.windowSize,
      revertedToFlat: this.revertedToFlat,
      meanDiffPct: Number(mean.toFixed(4)),
      sePct: Number(se.toFixed(4)),
      tStat: Number.isFinite(tStat) ? Number(tStat.toFixed(3)) : tStat,
      lastEvent: this.lastEvent
    };
  }

  getEffectiveKellyMult(rawKellyMult) {
    if (this.revertedToFlat) return 1.0;
    const m = Number(rawKellyMult);
    return Number.isFinite(m) && m > 0 ? m : 1.0;
  }
}

/**
 * Vulnerability #4: Immediate post-fill `STOP_MARKET` attachment with 429/503 retry & backoff,
 * preserving the exact idempotent `newClientOrderId` across retries.
 */
export async function attachProtectiveStopWithRetry({
  stopOrderPayload,
  submitOrderFn,
  maxRetries = GUARDRAIL_DEFAULTS.stopAttachMaxRetries,
  baseDelayMs = GUARDRAIL_DEFAULTS.stopAttachBaseDelayMs,
  sleepFn = (ms) => new Promise((r) => setTimeout(r, ms))
}) {
  let attempt = 0;
  let lastError = null;
  while (attempt <= maxRetries) {
    attempt += 1;
    try {
      const res = await submitOrderFn(stopOrderPayload);
      return {
        attached: true,
        attempts: attempt,
        clientOrderId: stopOrderPayload.newClientOrderId,
        response: res
      };
    } catch (err) {
      lastError = err;
      const status = Number(err?.status ?? err?.statusCode ?? err?.code);
      const retryable = status === 429 || status === 503 || status === 502 || status === 504 || Boolean(err?.retryable);
      if (!retryable || attempt > maxRetries) {
        return {
          attached: false,
          attempts: attempt,
          clientOrderId: stopOrderPayload.newClientOrderId,
          error: err?.message || String(err),
          status: Number.isFinite(status) ? status : null
        };
      }
      const delayMs = baseDelayMs * (2 ** (attempt - 1));
      await sleepFn(delayMs);
    }
  }
  return {
    attached: false,
    attempts: attempt,
    clientOrderId: stopOrderPayload.newClientOrderId,
    error: lastError?.message || 'STOP_ATTACH_FAILED'
  };
}

/**
 * Vulnerability #4: 15-second Position Reconciliation Watchdog.
 * Compares local engine open positions against exchange open positions and open protective stops.
 */
export class PositionReconciliationWatchdog {
  constructor(options = {}) {
    this.intervalMs = options.reconcileIntervalMs ?? GUARDRAIL_DEFAULTS.reconcileIntervalMs;
    this.getLocalPositions = options.getLocalPositions;
    this.fetchExchangeState = options.fetchExchangeState; // async () => ({ positions: [...], openOrders: [...] })
    this.onDiscrepancy = options.onDiscrepancy || (() => {});
    this.sizeTolerancePct = options.sizeTolerancePct ?? 0.5;
    this._timer = null;
    this.stats = {
      runs: 0,
      cleanRuns: 0,
      discrepancyRuns: 0,
      errors: 0
    };
  }

  async runOnce(nowTs = Date.now()) {
    this.stats.runs += 1;
    try {
      const localList = (this.getLocalPositions ? this.getLocalPositions() : []) || [];
      const exState = (await this.fetchExchangeState()) || { positions: [], openOrders: [] };
      const exPositions = (exState.positions || []).filter((p) => Math.abs(Number(p.positionAmt || p.qty || 0)) > 0);
      const openOrders = exState.openOrders || [];

      const localBySym = new Map();
      for (const p of localList) localBySym.set(String(p.symbol).toUpperCase(), p);
      const exBySym = new Map();
      for (const p of exPositions) exBySym.set(String(p.symbol).toUpperCase(), p);

      const discrepancies = [];

      // 1. Exchange position missing in local engine (orphan)
      for (const [sym, exPos] of exBySym.entries()) {
        if (!localBySym.has(sym)) {
          discrepancies.push({
            type: 'ORPHAN_EXCHANGE_POSITION',
            severity: 'CRITICAL',
            symbol: sym,
            exchangeQty: Math.abs(Number(exPos.positionAmt ?? exPos.qty ?? 0)),
            ts: nowTs
          });
        }
      }

      // 2. Local position missing on exchange (phantom), size mismatch, or missing protective STOP_MARKET
      for (const [sym, locPos] of localBySym.entries()) {
        const exPos = exBySym.get(sym);
        if (!exPos) {
          discrepancies.push({
            type: 'PHANTOM_LOCAL_POSITION',
            severity: 'HIGH',
            symbol: sym,
            localQty: Math.abs(Number(locPos.qty ?? locPos.quantity ?? 0)),
            ts: nowTs
          });
          continue;
        }
        const locQty = Math.abs(Number(locPos.qty ?? locPos.quantity ?? 0));
        const exQty = Math.abs(Number(exPos.positionAmt ?? exPos.qty ?? 0));
        if (locQty > 0 && exQty > 0) {
          const diffPct = (Math.abs(locQty - exQty) / Math.max(locQty, exQty)) * 100;
          if (diffPct > this.sizeTolerancePct) {
            discrepancies.push({
              type: 'SIZE_MISMATCH',
              severity: 'HIGH',
              symbol: sym,
              localQty: locQty,
              exchangeQty: exQty,
              diffPct: Number(diffPct.toFixed(2)),
              ts: nowTs
            });
          }
        }
        const hasStop = openOrders.some((o) =>
          String(o.symbol).toUpperCase() === sym
          && String(o.type).toUpperCase() === 'STOP_MARKET'
          && Boolean(o.reduceOnly)
          && String(o.workingType || 'MARK_PRICE').toUpperCase() === 'MARK_PRICE'
        );
        if (!hasStop) {
          discrepancies.push({
            type: 'MISSING_PROTECTIVE_STOP',
            severity: 'CRITICAL',
            symbol: sym,
            expectedStopPrice: locPos.stopPrice ?? null,
            ts: nowTs
          });
        }
      }

      if (discrepancies.length > 0) {
        this.stats.discrepancyRuns += 1;
        this.onDiscrepancy({ ts: nowTs, discrepancies });
      } else {
        this.stats.cleanRuns += 1;
      }

      return { ok: discrepancies.length === 0, ts: nowTs, discrepancies };
    } catch (err) {
      this.stats.errors += 1;
      const rec = {
        ts: nowTs,
        discrepancies: [{
          type: 'RECONCILE_FETCH_ERROR',
          severity: 'HIGH',
          error: err?.message || String(err),
          ts: nowTs
        }]
      };
      this.onDiscrepancy(rec);
      return { ok: false, ts: nowTs, discrepancies: rec.discrepancies };
    }
  }

  start() {
    if (this._timer) return;
    this._timer = setInterval(() => {
      this.runOnce().catch(() => {});
    }, this.intervalMs);
    if (typeof this._timer.unref === 'function') this._timer.unref();
  }

  stop() {
    if (!this._timer) return;
    clearInterval(this._timer);
    this._timer = null;
  }
}

/**
 * Unified Guardrails Facade for Shadow Slot #61 & Future Live Promotion.
 */
export class V10ExecutionGuardrails {
  constructor(options = {}) {
    this.cfg = { ...GUARDRAIL_DEFAULTS, ...options };
    this.waveGuard = new WaveLongClusteringGuard(this.cfg);
    this.driftMonitor = new KellyDriftMonitor(this.cfg);
  }

  /**
   * Evaluate all pre-trade gates & compute dual shadow sizing (`V10C-0` vs `F4-B + L1-WAVE3`).
   */
  evaluatePreTrade({
    symbol,
    side,
    leg,
    signalTs,
    equityUsd,
    rawKellyMult = 1.0,
    marketSnap,
    top5DepthUsd,
    adlQuantile = null
  }) {
    const wave = this.waveGuard.canEnter({ side, leg, nowTs: signalTs });
    const hygiene = evaluatePreTradeHygiene(marketSnap, this.cfg);
    const adl = adlQuantile !== null && adlQuantile !== undefined
      ? evaluateAdlRisk({ symbol, side, leg, adlQuantile }, this.cfg)
      : null;

    const effectiveKellyMult = this.driftMonitor.getEffectiveKellyMult(rawKellyMult);
    const baseSlotV10C0Usd = (Number(equityUsd) || 0) / this.cfg.maxSlots;
    const f4bRawNotionalUsd = baseSlotV10C0Usd * this.cfg.f4bBaseSlotMult * effectiveKellyMult;

    const capInfo = computeCappedNotionalUsd({
      kellySlotUsd: f4bRawNotionalUsd,
      top5DepthUsd,
      vol24hUsd: marketSnap?.vol24hUsd,
      cfg: this.cfg
    });

    const blockReasons = [];
    if (!wave.allowed) blockReasons.push(wave.reason);
    if (!hygiene.allowed) blockReasons.push(...hygiene.reasons);
    if (capInfo.blockedBelowMin) blockReasons.push('NOTIONAL_BELOW_MIN_AFTER_CAPS');

    const allowed = blockReasons.length === 0;
    const clientOrderId = generateIdempotentClientOrderId({
      slotId: this.cfg.slotId,
      action: 'ENT',
      leg,
      symbol,
      signalTs
    });

    return {
      allowed,
      blockReasons,
      clientOrderId,
      wave,
      hygiene,
      adl,
      kellyDrift: {
        rawKellyMult,
        effectiveKellyMult,
        revertedToFlat: this.driftMonitor.revertedToFlat
      },
      sizing: {
        v10c0FlatNotionalUsd: Number(baseSlotV10C0Usd.toFixed(2)),
        f4bUncappedNotionalUsd: Number(f4bRawNotionalUsd.toFixed(2)),
        f4bEffectiveNotionalUsd: allowed ? capInfo.effectiveNotionalUsd : 0,
        bindingCap: capInfo.bindingCap,
        depthCapUsd: capInfo.depthCapUsd,
        volCapUsd: capInfo.volCapUsd,
        wasTrimmed: capInfo.wasTrimmed
      }
    };
  }
}
