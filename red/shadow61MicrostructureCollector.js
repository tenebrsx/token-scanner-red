/**
 * Shadow Slot #61 Blind Spot #1 Microstructure & Queue-Fill Telemetry Collector
 *
 * Strictly READ-ONLY (`LIVE_TRADING: false` hard-locked). Never places orders,
 * never touches ports 3040/3045, and never modifies frozen `red/v10UnifiedEngine.js`.
 *
 * Architecture (Minimal Overhead):
 *   1. Always-on global streams (2 lightweight feeds only):
 *        - `!forceOrder@arr` -> rolling 60s / 5m liquidation notional ring buffer per symbol + market-wide.
 *        - `BTCUSDT@bookTicker` + `BTCUSDT@markPrice@1s` -> live BTC regime & basis state.
 *   2. Event-triggered per-signal capture (`onCandidateSignal`):
 *        - Runs all 6 structural vulnerability guardrails + `L1-WAVE3` via `V10ExecutionGuardrails`.
 *        - Fires 1 REST burst (`depth?limit=20`, `premiumIndex`, spot `bookTicker`, `ticker/24hr`).
 *        - Tracks temporary `SYM@bookTicker` + `SYM@aggTrade` ticks during limit TTL to measure
 *          exact `queue_ahead_usd`, `vol_at_px_usd`, `vol_through_px_usd`, `strict_queue_filled`,
 *          `fill_latency_sec`, and `1m` / `5m` post-fill adverse selection markout.
 *   3. Appends one compact NDJSON record per finalized event to:
 *        `red/logs/shadow61_microstructure_YYYY-MM.ndjson`
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  V10ExecutionGuardrails,
  evaluateStopDivergence,
  evaluateAdlRisk,
  PositionReconciliationWatchdog
} from './v10ExecutionGuardrails.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_LOG_DIR = path.join(__dirname, 'logs');

/**
 * Lightweight rolling ring buffer for `!forceOrder@arr` liquidation events.
 */
export class LiquidationRingBuffer {
  constructor(maxWindowMs = 300_000) {
    this.maxWindowMs = maxWindowMs;
    this.events = []; // [{ ts, symbol, side, usd }]
  }

  ingestForceOrder(payload, nowTs = Date.now()) {
    const o = payload?.o || payload;
    if (!o) return;
    const symbol = String(o.s || o.symbol || '').toUpperCase();
    const px = Number(o.ap || o.p || o.price || 0);
    const qty = Number(o.q || o.l || o.qty || 0);
    const usd = Number.isFinite(Number(o.usd)) ? Number(o.usd) : px * qty;
    const ts = Number(o.T || payload?.E || nowTs);
    const side = String(o.S || o.side || '').toUpperCase(); // SELL = long liq, BUY = short liq
    if (!symbol || !(usd > 0)) return;
    this.events.push({ ts, symbol, side, usd });
    this._prune(Math.max(ts, nowTs));
  }

  _prune(nowTs) {
    const cutoff = nowTs - this.maxWindowMs;
    let firstValid = 0;
    while (firstValid < this.events.length && this.events[firstValid].ts < cutoff) {
      firstValid += 1;
    }
    if (firstValid > 0) {
      this.events = this.events.slice(firstValid);
    }
  }

  getSnapshot(symbol, nowTs = Date.now()) {
    this._prune(nowTs);
    const sym = String(symbol || '').toUpperCase();
    const cut60 = nowTs - 60_000;
    const cut5m = nowTs - 300_000;
    let symLiq60s = 0;
    let symLiq5m = 0;
    let symLongLiq5m = 0;
    let symShortLiq5m = 0;
    let mktLiq5m = 0;
    let symCount5m = 0;

    for (const e of this.events) {
      if (e.ts < cut5m) continue;
      mktLiq5m += e.usd;
      if (e.symbol === sym) {
        symLiq5m += e.usd;
        symCount5m += 1;
        if (e.side === 'SELL') symLongLiq5m += e.usd;
        else if (e.side === 'BUY') symShortLiq5m += e.usd;
        if (e.ts >= cut60) symLiq60s += e.usd;
      }
    }

    return {
      sym_liq_usd_60s: Number(symLiq60s.toFixed(2)),
      sym_liq_usd_5m: Number(symLiq5m.toFixed(2)),
      sym_long_liq_usd_5m: Number(symLongLiq5m.toFixed(2)),
      sym_short_liq_usd_5m: Number(symShortLiq5m.toFixed(2)),
      sym_liq_count_5m: symCount5m,
      mkt_liq_usd_5m: Number(mktLiq5m.toFixed(2))
    };
  }
}

/**
 * Compute L2 order-book metrics (`spread_bps`, `l2_imbalance_top5/20`, `top5_depth_usd`,
 * and visible `queue_ahead_usd` at or better than `limitPx`).
 */
export function computeL2Metrics(depthPayload, side, limitPx) {
  const bids = Array.isArray(depthPayload?.bids) ? depthPayload.bids : [];
  const asks = Array.isArray(depthPayload?.asks) ? depthPayload.asks : [];
  if (!bids.length || !asks.length) {
    return {
      bestBid: null,
      bestAsk: null,
      midPx: null,
      spread_bps: null,
      l2_imbalance_top5: null,
      l2_imbalance_top20: null,
      top5_depth_usd: 0,
      queue_ahead_usd: 0
    };
  }

  const bestBid = Number(bids[0][0]);
  const bestAsk = Number(asks[0][0]);
  const midPx = (bestBid + bestAsk) / 2;
  const spreadBps = midPx > 0 ? ((bestAsk - bestBid) / midPx) * 10_000 : null;

  const sumUsd = (levels, n) => {
    let total = 0;
    const lim = Math.min(n, levels.length);
    for (let i = 0; i < lim; i += 1) {
      total += Number(levels[i][0]) * Number(levels[i][1]);
    }
    return total;
  };

  const bid5 = sumUsd(bids, 5);
  const ask5 = sumUsd(asks, 5);
  const bid20 = sumUsd(bids, 20);
  const ask20 = sumUsd(asks, 20);

  const imb5 = (bid5 + ask5) > 0 ? (bid5 - ask5) / (bid5 + ask5) : 0;
  const imb20 = (bid20 + ask20) > 0 ? (bid20 - ask20) / (bid20 + ask20) : 0;

  // Visible resting queue at limitPx on our side of the book (LONG = bids, SHORT = asks)
  const isLong = String(side).toUpperCase() === 'LONG';
  const bookSide = isLong ? bids : asks;
  const lpx = Number(limitPx);
  let queueAheadUsd = 0;
  if (Number.isFinite(lpx) && lpx > 0) {
    for (const [pStr, qStr] of bookSide) {
      const p = Number(pStr);
      const q = Number(qStr);
      // Resting orders at strictly better price or exact same price sit ahead of us in FIFO queue
      if (isLong ? p >= lpx * (1 - 1e-9) : p <= lpx * (1 + 1e-9)) {
        queueAheadUsd += p * q;
      }
    }
  }

  return {
    bestBid,
    bestAsk,
    midPx,
    spread_bps: spreadBps !== null ? Number(spreadBps.toFixed(2)) : null,
    l2_imbalance_top5: Number(imb5.toFixed(4)),
    l2_imbalance_top20: Number(imb20.toFixed(4)),
    top5_depth_usd: Number((isLong ? bid5 : ask5).toFixed(2)),
    queue_ahead_usd: Number(queueAheadUsd.toFixed(2))
  };
}

/**
 * Format UTC month filename: `shadow61_microstructure_YYYY-MM.ndjson`.
 */
export function getMonthlyNdjsonPath(logDir, ts = Date.now()) {
  const d = new Date(ts);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return path.join(logDir, `shadow61_microstructure_${yyyy}-${mm}.ndjson`);
}

export class Shadow61MicrostructureCollector {
  constructor(options = {}) {
    if (options.LIVE_TRADING === true) {
      throw new Error('HARD SAFETY LOCK: Shadow61MicrostructureCollector is strictly read-only (LIVE_TRADING must be false).');
    }
    this.LIVE_TRADING = false;
    this.slotId = options.slotId || 'S61';
    this.logDir = options.logDir || DEFAULT_LOG_DIR;

    // Configurable exchange endpoints (supplied by host server or env vars when wiring Shadow #61)
    this.fapiRestBase = options.fapiRestBase || process.env.SHADOW61_FAPI_REST_BASE || '';
    this.spotRestBase = options.spotRestBase || process.env.SHADOW61_SPOT_REST_BASE || '';
    this.fapiWsBase = options.fapiWsBase || process.env.SHADOW61_FAPI_WS_BASE || '';

    this.fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis);
    this.WebSocketImpl = options.WebSocketImpl || globalThis.WebSocket;
    this.guardrails = options.guardrails || new V10ExecutionGuardrails(options.guardrailConfig || {});
    this.liqBuffer = new LiquidationRingBuffer(options.liqWindowMs ?? 300_000);

    this.btcState = {
      bestBid: null,
      bestAsk: null,
      midPx: null,
      markPrice: null,
      fundingBps: null,
      updatedTs: 0
    };

    // Active temporary TTL queue-fill trackers keyed by clientOrderId
    this.activeTrackers = new Map();
    this.globalWs = null;
    this._running = false;
    this._reconnectAttempts = 0;
    this._reconnectTimer = null;

    this.reconciler = options.fetchExchangeState
      ? new PositionReconciliationWatchdog({
          reconcileIntervalMs: options.reconcileIntervalMs,
          getLocalPositions: options.getLocalPositions,
          fetchExchangeState: options.fetchExchangeState,
          onDiscrepancy: (rec) => this.appendNdjson({ record_type: 'RECONCILE_DISCREPANCY', ...rec }, rec.ts)
        })
      : null;

    this.stats = {
      signalsReceived: 0,
      signalsBlockedByGuardrails: 0,
      trackersCompleted: 0,
      strictQueueFills: 0,
      strictQueueMisses: 0,
      adlAlertsLogged: 0,
      stopDivergenceLogged: 0,
      ndjsonLinesWritten: 0
    };
  }

  /**
   * Append a single JSON line to the month-partitioned NDJSON log.
   */
  appendNdjson(record, ts = Date.now()) {
    const filePath = getMonthlyNdjsonPath(this.logDir, ts);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const line = JSON.stringify({
      ts,
      ts_iso: new Date(ts).toISOString(),
      slot_id: this.slotId,
      live_trading: false,
      ...record
    });
    fs.appendFileSync(filePath, `${line}\n`, 'utf8');
    this.stats.ndjsonLinesWritten += 1;
    return filePath;
  }

  /**
   * Start the 2 always-on lightweight global WebSocket streams (`!forceOrder@arr`,
   * `BTCUSDT@bookTicker`, `BTCUSDT@markPrice@1s`) + optional 15s reconciliation watchdog.
   */
  startGlobalStreams() {
    if (this._running) return;
    this._running = true;
    this._connectGlobalWs();
    if (this.reconciler) this.reconciler.start();
  }

  stop() {
    this._running = false;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this.globalWs) {
      try { this.globalWs.close(); } catch {}
      this.globalWs = null;
    }
    if (this.reconciler) this.reconciler.stop();
  }

  _connectGlobalWs() {
    if (!this._running || !this.WebSocketImpl || !this.fapiWsBase) return;
    const streams = ['!forceOrder@arr', 'btcusdt@bookTicker', 'btcusdt@markPrice@1s'].join('/');
    const base = this.fapiWsBase.replace(/\/+$/, '');
    const wsUrl = `${base}?streams=${streams}`;
    const ws = new this.WebSocketImpl(wsUrl);
    this.globalWs = ws;

    const onOpen = () => {
      this._reconnectAttempts = 0;
    };
    const onMessage = (evt) => {
      try {
        const raw = typeof evt === 'string' ? evt : (evt?.data ?? evt);
        const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
        this.handleGlobalStreamMessage(msg);
      } catch {}
    };
    const onClose = () => {
      if (!this._running) return;
      this._reconnectAttempts += 1;
      const delay = Math.min(30_000, 1000 * (2 ** Math.min(5, this._reconnectAttempts - 1)));
      this._reconnectTimer = setTimeout(() => this._connectGlobalWs(), delay);
      if (typeof this._reconnectTimer.unref === 'function') this._reconnectTimer.unref();
    };

    if (typeof ws.addEventListener === 'function') {
      ws.addEventListener('open', onOpen);
      ws.addEventListener('message', onMessage);
      ws.addEventListener('close', onClose);
      ws.addEventListener('error', () => {});
    } else if (typeof ws.on === 'function') {
      ws.on('open', onOpen);
      ws.on('message', onMessage);
      ws.on('close', onClose);
      ws.on('error', () => {});
    }
  }

  /**
   * Direct message handler (callable by live WS or offline mock event replay).
   */
  handleGlobalStreamMessage(msg, nowTs = Date.now()) {
    const stream = String(msg?.stream || '');
    const data = msg?.data || msg;
    if (!data) return;

    if (stream === '!forceOrder@arr' || data.e === 'forceOrder') {
      this.liqBuffer.ingestForceOrder(data, nowTs);
    } else if (stream === 'btcusdt@bookTicker' || (data.s === 'BTCUSDT' && data.b && data.a)) {
      const b = Number(data.b);
      const a = Number(data.a);
      if (Number.isFinite(b) && Number.isFinite(a)) {
        this.btcState.bestBid = b;
        this.btcState.bestAsk = a;
        this.btcState.midPx = (b + a) / 2;
        this.btcState.updatedTs = nowTs;
      }
    } else if (stream === 'btcusdt@markPrice@1s' || (data.s === 'BTCUSDT' && data.e === 'markPriceUpdate')) {
      const mp = Number(data.p);
      const fr = Number(data.r);
      if (Number.isFinite(mp)) this.btcState.markPrice = mp;
      if (Number.isFinite(fr)) this.btcState.fundingBps = Number((fr * 10_000).toFixed(4));
      this.btcState.updatedTs = nowTs;
    }
  }

  async _fetchJson(endpointPath, base) {
    if (!this.fetchImpl) throw new Error('No fetchImpl available for REST burst');
    const cleanBase = String(base || '').replace(/\/+$/, '');
    const target = `${cleanBase}${endpointPath}`;
    const res = await this.fetchImpl(target);
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status} for ${endpointPath}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  /**
   * Event-triggered REST burst strictly when a v10-C leg fires a candidate trigger.
   */
  async fetchMicrostructureBurst(symbol) {
    const sym = String(symbol).toUpperCase();
    const [depth, prem, spotTick, tick24] = await Promise.all([
      this._fetchJson(`/fapi/v1/depth?symbol=${sym}&limit=20`, this.fapiRestBase),
      this._fetchJson(`/fapi/v1/premiumIndex?symbol=${sym}`, this.fapiRestBase),
      this._fetchJson(`/api/v3/ticker/bookTicker?symbol=${sym}`, this.spotRestBase).catch(() => null),
      this._fetchJson(`/fapi/v1/ticker/24hr?symbol=${sym}`, this.fapiRestBase)
    ]);
    return { depth, prem, spotTick, tick24 };
  }

  /**
   * Primary entry point when v10-C fires a candidate signal on Shadow Slot #61.
   * Executes the REST burst, evaluates all 6 guardrails + L1-WAVE3, and starts
   * a temporary queue-fill tracker (or logs a blocked record immediately).
   */
  async onCandidateSignal(signal) {
    this.stats.signalsReceived += 1;
    const ts = Number(signal.signalTs || Date.now());
    const sym = String(signal.symbol).toUpperCase();
    const side = String(signal.side).toUpperCase();
    const leg = String(signal.leg);
    const limitPx = Number(signal.limitPx);

    const burst = signal.prefetchedBurst || await this.fetchMicrostructureBurst(sym);
    const l2 = computeL2Metrics(burst.depth, side, limitPx);
    const liq = this.liqBuffer.getSnapshot(sym, ts);

    const markPrice = Number(burst.prem?.markPrice ?? signal.markPrice);
    const lastPrice = Number(burst.tick24?.lastPrice ?? l2.midPx ?? signal.lastPrice);
    const vol24hUsd = Number(burst.tick24?.quoteVolume ?? signal.vol24hUsd);
    const fundingNextBps = Number.isFinite(Number(burst.prem?.lastFundingRate))
      ? Number((Number(burst.prem.lastFundingRate) * 10_000).toFixed(4))
      : null;
    const nextFundingTime = Number(burst.prem?.nextFundingTime || 0);
    const minsToFunding = nextFundingTime > ts ? Number(((nextFundingTime - ts) / 60_000).toFixed(2)) : null;

    let perpSpotBasisBps = null;
    if (burst.spotTick && l2.midPx > 0) {
      const spotMid = (Number(burst.spotTick.bidPrice) + Number(burst.spotTick.askPrice)) / 2;
      if (Number.isFinite(spotMid) && spotMid > 0) {
        perpSpotBasisBps = Number((((l2.midPx - spotMid) / spotMid) * 10_000).toFixed(2));
      }
    }

    const marketSnap = {
      vol24hUsd,
      markPrice,
      lastPrice,
      contractStatus: signal.contractStatus ?? burst.tick24?.contractStatus ?? 'TRADING',
      isDelisting: Boolean(signal.isDelisting),
      delistingNotice: Boolean(signal.delistingNotice),
      deliveryDate: signal.deliveryDate ?? null
    };

    const guardEval = this.guardrails.evaluatePreTrade({
      symbol: sym,
      side,
      leg,
      signalTs: ts,
      equityUsd: Number(signal.equityUsd ?? 1000),
      rawKellyMult: Number(signal.rawKellyMult ?? 1.0),
      marketSnap,
      top5DepthUsd: l2.top5_depth_usd,
      adlQuantile: signal.adlQuantile ?? null
    });

    const baseSnapshot = {
      record_type: guardEval.allowed ? 'SIGNAL_QUEUE_TELEMETRY' : 'SIGNAL_GUARDRAIL_BLOCKED',
      client_order_id: guardEval.clientOrderId,
      symbol: sym,
      side,
      leg,
      limit_px: limitPx,
      ttl_ms: Number(signal.ttlMs ?? 180_000),
      // Pre-entry L2, basis & funding
      spread_bps: l2.spread_bps,
      l2_imbalance_top5: l2.l2_imbalance_top5,
      l2_imbalance_top20: l2.l2_imbalance_top20,
      top5_depth_usd: l2.top5_depth_usd,
      perp_spot_basis_bps: perpSpotBasisBps,
      funding_next_bps: fundingNextBps,
      mins_to_funding: minsToFunding,
      mark_price: Number.isFinite(markPrice) ? markPrice : null,
      last_price: Number.isFinite(lastPrice) ? lastPrice : null,
      mark_vs_last_bps: guardEval.hygiene.markVsLastBps,
      vol24h_usd: Number.isFinite(vol24hUsd) ? Number(vol24hUsd.toFixed(2)) : null,
      // Forced-flow velocity from !forceOrder@arr
      ...liq,
      btc_mid_px: this.btcState.midPx,
      btc_mark_px: this.btcState.markPrice,
      // Guardrails & dual shadow sizing
      guardrails_allowed: guardEval.allowed,
      block_reasons: guardEval.blockReasons,
      kelly_drift: guardEval.kellyDrift,
      dual_shadow_sizing: guardEval.sizing,
      adl_check: guardEval.adl,
      // Queue-fill state (filled during TTL)
      queue_ahead_usd: l2.queue_ahead_usd,
      vol_at_px_usd: 0,
      vol_through_px_usd: 0,
      strict_queue_filled: false,
      fill_ts: null,
      fill_latency_sec: null,
      adverse_selection_1m_bps: null,
      adverse_selection_5m_bps: null
    };

    if (guardEval.adl?.alert) {
      this.stats.adlAlertsLogged += 1;
      this.appendNdjson({ record_type: 'ADL_ALERT', ...guardEval.adl }, ts);
    }

    if (!guardEval.allowed) {
      this.stats.signalsBlockedByGuardrails += 1;
      this.appendNdjson(baseSnapshot, ts);
      return { tracked: false, blocked: true, snapshot: baseSnapshot };
    }

    // Register in L1-WAVE3 causal 2h window
    this.guardrails.waveGuard.recordEntry({ side, leg, symbol: sym, ts });

    const tracker = {
      id: guardEval.clientOrderId,
      symbol: sym,
      side,
      limitPx,
      startTs: ts,
      expiryTs: ts + baseSnapshot.ttl_ms,
      filled: false,
      fillTs: null,
      markout1mCaptured: false,
      markout5mCaptured: false,
      finalized: false,
      snapshot: baseSnapshot
    };

    this.activeTrackers.set(tracker.id, tracker);
    return { tracked: true, blocked: false, trackerId: tracker.id, snapshot: baseSnapshot };
  }

  /**
   * Feed temporary `SYM@aggTrade` or `SYM@bookTicker` ticks during TTL + 5m markout window.
   */
  onSymbolMarketTick({ symbol, price, qty = 0, ts = Date.now() }) {
    const sym = String(symbol).toUpperCase();
    const px = Number(price);
    const q = Number(qty);
    if (!Number.isFinite(px) || px <= 0) return [];

    const finalizedRecords = [];
    for (const tracker of this.activeTrackers.values()) {
      if (tracker.symbol !== sym || tracker.finalized) continue;
      const isLong = tracker.side === 'LONG';
      const s = tracker.snapshot;

      if (!tracker.filled) {
        if (ts > tracker.expiryTs) {
          tracker.finalized = true;
          this.stats.trackersCompleted += 1;
          this.stats.strictQueueMisses += 1;
          this.appendNdjson(s, ts);
          this.activeTrackers.delete(tracker.id);
          finalizedRecords.push(s);
          continue;
        }

        if (q > 0) {
          const tradeUsd = px * q;
          const isThrough = isLong ? px < tracker.limitPx * (1 - 1e-9) : px > tracker.limitPx * (1 + 1e-9);
          const isAtPx = Math.abs(px - tracker.limitPx) / tracker.limitPx <= 1e-6;
          if (isThrough) {
            s.vol_through_px_usd = Number((s.vol_through_px_usd + tradeUsd).toFixed(2));
          } else if (isAtPx) {
            s.vol_at_px_usd = Number((s.vol_at_px_usd + tradeUsd).toFixed(2));
          }
          if (s.vol_through_px_usd > 0 || (s.queue_ahead_usd > 0 && s.vol_at_px_usd >= s.queue_ahead_usd) || (s.queue_ahead_usd === 0 && s.vol_at_px_usd > 0)) {
            tracker.filled = true;
            tracker.fillTs = ts;
            s.strict_queue_filled = true;
            s.fill_ts = ts;
            s.fill_latency_sec = Number(((ts - tracker.startTs) / 1000).toFixed(2));
          }
        }
      } else {
        // Post-fill adverse selection markout (+bps = favorable, -bps = adverse selection)
        const signedMarkoutBps = isLong
          ? ((px - tracker.limitPx) / tracker.limitPx) * 10_000
          : ((tracker.limitPx - px) / tracker.limitPx) * 10_000;

        if (!tracker.markout1mCaptured && ts >= tracker.fillTs + 60_000) {
          s.adverse_selection_1m_bps = Number(signedMarkoutBps.toFixed(2));
          tracker.markout1mCaptured = true;
        }
        if (!tracker.markout5mCaptured && ts >= tracker.fillTs + 300_000) {
          s.adverse_selection_5m_bps = Number(signedMarkoutBps.toFixed(2));
          tracker.markout5mCaptured = true;
          tracker.finalized = true;
          this.stats.trackersCompleted += 1;
          this.stats.strictQueueFills += 1;
          this.appendNdjson(s, ts);
          this.activeTrackers.delete(tracker.id);
          finalizedRecords.push(s);
        }
      }
    }
    return finalizedRecords;
  }

  /**
   * Flush any trackers whose TTL or post-fill 5m markout window has expired.
   */
  flushExpiredTrackers(nowTs = Date.now()) {
    const flushed = [];
    for (const tracker of [...this.activeTrackers.values()]) {
      const doneWaitingFill = !tracker.filled && nowTs >= tracker.expiryTs;
      const doneMarkout = tracker.filled && nowTs >= tracker.fillTs + 300_000;
      if (doneWaitingFill || doneMarkout) {
        tracker.finalized = true;
        this.stats.trackersCompleted += 1;
        if (tracker.filled) this.stats.strictQueueFills += 1;
        else this.stats.strictQueueMisses += 1;
        this.appendNdjson(tracker.snapshot, nowTs);
        this.activeTrackers.delete(tracker.id);
        flushed.push(tracker.snapshot);
      }
    }
    return flushed;
  }

  /**
   * Vulnerability #3: Log Mark-Price vs. Last-Price stop divergence telemetry on any stop check/trigger.
   */
  logStopCheck({ symbol, leg, side, stopPrice, markPrice, lastPrice, ts = Date.now() }) {
    const div = evaluateStopDivergence({ side, stopPrice, markPrice, lastPrice });
    if (div.triggeredOnMark || div.triggeredOnLast || div.phantomLastStop) {
      this.stats.stopDivergenceLogged += 1;
      this.appendNdjson({
        record_type: 'STOP_MARK_VS_LAST_CHECK',
        symbol: String(symbol).toUpperCase(),
        leg,
        ...div
      }, ts);
    }
    return div;
  }

  /**
   * Vulnerability #1: Log ADL quantile alert (`>= 4`) for an active Shadow/Live position.
   */
  logAdlQuantile({ symbol, side, leg, adlQuantile, unrealizedPnlPct = null, ts = Date.now() }) {
    const res = evaluateAdlRisk({ symbol, side, leg, adlQuantile, unrealizedPnlPct }, this.guardrails.cfg);
    if (res.alert) {
      this.stats.adlAlertsLogged += 1;
      this.appendNdjson({ record_type: 'ADL_ALERT', ...res }, ts);
    }
    return res;
  }
}
