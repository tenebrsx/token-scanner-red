/**
 * Trade Reviewer v6-B Production Execution & State Manager (PAPER / SANDBOX Mode by Default)
 *
 * Strictly enforces every validated v6-B guardrail with zero lookahead leakage:
 *   1. Closed-Bar Pipeline: All features, causal ML Top25% quantile thresholds, SQ_BLEED shorts,
 *      and `is_btc_flush` (BTC_4h < -3.0% OR BTC_24h < -6.0%) evaluated strictly on closed 15m bars.
 *   2. Slot & Pace2 State Manager:
 *      - Hard cap of 10 total slots (openPositions + active pendingStops <= 10).
 *      - Pace2 throttle: max 2 new entries/orders initiated per rolling 4h (16-bar) window per side.
 *      - Within-bar tie-breaking: `is_btc_flush === true` first, then seeded RND-Tie (never raw ML score).
 *   3. Bucket Execution & Sizing (relative to configurable `baseSlotNotionalUsd`):
 *      - FLUSH_L:  Immediate Market Buy at 1.0x baseSlotNotionalUsd (SL -12% / TP +25%, 48h max hold)
 *      - CALM_L:   Buy-Stop at signalClose * 1.0075 (+0.75%) at 0.5x baseSlotNotionalUsd, strict 4-bar TTL
 *                  auto-cancel; symmetric SL/TP recalculated from actual fillPrice; fill-bar low checked for SL
 *      - SQ_BLEED: Immediate Market Sell at 1.5x baseSlotNotionalUsd (SL +8% / TP -16%, 24h max hold)
 *   4. Production Reliability Safeguards:
 *      - Atomic state persistence & crash recovery (`data/v6b_state.json`, tmp + fsync + rename)
 *      - Idempotent bar-close guard (`lastProcessedCloseTime`)
 *      - Realistic live order-book shadow fills & 1m intrabar CALM_L buy-stop trigger monitoring
 *      - Monthly causal model hot-reload without resetting open positions + structured 15m health heartbeat
 *      - Live slippage telemetry (`v6b_execution_audit.jsonl`) & safety circuit breaker (> 85 bps RT or slot divergence)
 */

import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from '../config.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from '../backtest/safeJsonStore.js';

/** Deterministic seeded PRNG (Mulberry32) for reproducible RND-Tie within-bar ordering */
function createSeededRng(seed = 123) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Return a { featureName: ridge.mu[i] } map from the active v6-B model artifact.
 */
export function getV6bFeatureMeans(model) {
  const out = {};
  if (!model || !Array.isArray(model.features) || !Array.isArray(model.ridge?.mu)) return out;
  for (let i = 0; i < model.features.length; i++) {
    const muVal = Number(model.ridge.mu[i]);
    out[model.features[i]] = Number.isFinite(muVal) ? muVal : 0;
  }
  return out;
}

/**
 * Pure-JS causal scorer for the exported Ridge + StumpGBDT ensemble (`v6bModelArtifact.json`).
 * Strictly imputes missing/null/NaN features to `ridge.mu[i]` so standardized z-score === 0.0
 * and GBDT stumps are never falsely tripped by hardcoded fallbacks (e.g., whaleLS=1.0).
 */
export function scoreV6bMlLong(featureMap, model) {
  if (!model || !model.ridge || !model.gbdt || !Array.isArray(model.features)) {
    throw new Error('Invalid v6-B model artifact');
  }
  const feats = model.features;
  const { mu, sd, intercept, weights, pred_mu: rMu, pred_sd: rSd } = model.ridge;
  const x = new Float64Array(feats.length);
  const imputedFeatures = [];
  for (let i = 0; i < feats.length; i++) {
    const raw = featureMap ? featureMap[feats[i]] : undefined;
    const v = (raw === null || raw === undefined || raw === '') ? NaN : Number(raw);
    if (Number.isFinite(v)) {
      x[i] = v;
    } else {
      x[i] = Number.isFinite(mu[i]) ? mu[i] : 0;
      imputedFeatures.push(feats[i]);
    }
  }

  // Ridge prediction
  let pR = intercept;
  for (let i = 0; i < feats.length; i++) {
    pR += weights[i] * ((x[i] - mu[i]) / sd[i]);
  }

  // StumpGBDT prediction
  const { base, lr, trees, pred_mu: gMu, pred_sd: gSd } = model.gbdt;
  let pG = base;
  for (let t = 0; t < trees.length; t++) {
    const st = trees[t];
    pG += lr * (x[st.f] <= st.thr ? st.vl : st.vr);
  }

  const zR = (pR - rMu) / rSd;
  const zG = (pG - gMu) / gSd;
  const wR = model.ensemble_weights?.ridge ?? 0.45;
  const wG = model.ensemble_weights?.gbdt ?? 0.55;
  const ensScore = wR * zR + wG * zG;
  const q75 = model.thresholds.top25_q75;
  const q90 = model.thresholds.top10_q90;

  return {
    mlScore: ensScore,
    isTop25: ensScore >= q75,
    isTop10: ensScore >= q90,
    q75Threshold: q75,
    imputedFeatures
  };
}

export function loadV6bModelArtifactWithMeta(artifactPath, modelKey = 'latest_live') {
  const stat = fs.statSync(artifactPath);
  const raw = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
  const model = raw?.models?.[modelKey];
  if (!model || !model.ridge || !model.gbdt || !Array.isArray(model.features)) {
    throw new Error(`v6-B model key "${modelKey}" invalid or not found in ${artifactPath}`);
  }
  return {
    model,
    meta: {
      artifactPath,
      modelKey,
      version: raw.version || 'v6-B',
      exportedAt: raw.exported_at || null,
      trainMaxYm: model.train_max_ym || null,
      trainSamples: model.train_samples || null,
      q75Threshold: model.thresholds?.top25_q75 ?? null,
      mtimeMs: stat.mtimeMs
    }
  };
}

export function loadV6bModelArtifact(artifactPath, modelKey = 'latest_live') {
  return loadV6bModelArtifactWithMeta(artifactPath, modelKey).model;
}

export class V6bExecutionEngine {
  constructor(options = {}) {
    const defaults = CONFIG.v6bEngine || {};
    this.LIVE_TRADING = options.LIVE_TRADING ?? defaults.LIVE_TRADING ?? false;
    if (this.LIVE_TRADING === true && !options.liveAdapter) {
      throw new Error('SAFETY LOCK: LIVE_TRADING=true requires an explicitly verified liveAdapter. Keep LIVE_TRADING=false for PAPER/SANDBOX.');
    }
    this.mode = this.LIVE_TRADING ? 'LIVE' : 'PAPER_SANDBOX';
    this.disableCalmL = Boolean(options.disableCalmL ?? false);
    this.minSqBleedVolUsd = Number(options.minSqBleedVolUsd ?? defaults.minSqBleedVolUsd ?? 5_000_000);
    this.engineLabel = options.engineLabel || 'v6-B';
    this.maxSlots = options.maxSlots ?? defaults.maxSlots ?? 10;
    this.pace2MaxPer4h = options.pace2MaxPer4h ?? defaults.pace2MaxPer4h ?? 2;
    this.pace2WindowMs = options.pace2WindowMs ?? defaults.pace2WindowMs ?? (4 * 3_600_000);
    this.baseSlotNotionalUsd = options.baseSlotNotionalUsd ?? defaults.baseSlotNotionalUsd ?? 100;
    this.sizing = {
      FLUSH_L: options.sizing?.FLUSH_L ?? defaults.sizing?.FLUSH_L ?? 1.0,
      CALM_L: options.sizing?.CALM_L ?? defaults.sizing?.CALM_L ?? 0.5,
      SQ_BLEED: options.sizing?.SQ_BLEED ?? defaults.sizing?.SQ_BLEED ?? 1.5
    };
    this.btcFlush4hThreshold = options.btcFlush4hThreshold ?? defaults.btcFlush4hThreshold ?? -0.03;
    this.btcFlush24hThreshold = options.btcFlush24hThreshold ?? defaults.btcFlush24hThreshold ?? -0.06;
    this.calmBuyStopPct = options.calmBuyStopPct ?? defaults.calmBuyStopPct ?? 0.0075;
    this.calmBuyStopTtlBars = options.calmBuyStopTtlBars ?? defaults.calmBuyStopTtlBars ?? 4;
    this.longSlPct = options.longSlPct ?? defaults.longSlPct ?? 0.12;
    this.longTpPct = options.longTpPct ?? defaults.longTpPct ?? 0.25;
    this.shortSlPct = options.shortSlPct ?? defaults.shortSlPct ?? 0.08;
    this.shortTpPct = options.shortTpPct ?? defaults.shortTpPct ?? 0.16;
    this.maxHoldBarsLong = options.maxHoldBarsLong ?? defaults.maxHoldBarsLong ?? 192;
    this.maxHoldBarsShort = options.maxHoldBarsShort ?? defaults.maxHoldBarsShort ?? 96;
    this.defaultTakerFeeBpsPerSide = options.defaultTakerFeeBpsPerSide ?? defaults.defaultTakerFeeBpsPerSide ?? 20;
    this.circuitBreakerRollingTrades = options.circuitBreakerRollingTrades ?? defaults.circuitBreakerRollingTrades ?? 25;
    this.circuitBreakerMaxRtFrictionBps = options.circuitBreakerMaxRtFrictionBps ?? defaults.circuitBreakerMaxRtFrictionBps ?? 85;
    this.model = options.model || null;
    this.modelMeta = options.modelMeta || null;
    this.tieBreakSeed = options.tieBreakSeed ?? defaults.tieBreakSeed ?? 123;
    this.rng = createSeededRng(this.tieBreakSeed);
    this.auditLogPath = options.auditLogPath || path.join(process.cwd(), 'v6b_execution_audit.jsonl');
    this.stateFilePath = options.stateFilePath || path.join(process.cwd(), 'data', 'v6b_state.json');
    this.startingEquityUsd = options.startingEquityUsd ?? 1000;

    // Internal exchange-parity state
    this.openPositions = [];       // Active filled positions
    this.pendingStops = [];        // Resting CALM_L +0.75% buy-stop orders (max 4-bar TTL)
    this.closedTrades = [];        // Recent closed trades (last 200) for diagnostics & A-Lab UI
    this.recentLongInits = [];     // Timestamps of filled LONG entries in last 4h
    this.recentShortInits = [];    // Timestamps of filled SHORT entries in last 4h
    this.closedFrictionsBps = [];  // Rolling completed trade round-trip friction (fee + slippage)
    this.bucketFrictionsBps = { FLUSH_L: [], CALM_L: [], SQ_BLEED: [] };
    this.peakEquityUsd = this.startingEquityUsd;
    this.maxDrawdownPct = 0;
    this.symbolCooldowns = {};     // { "SYMBOL:LONG": nextAllowedTs, "SYMBOL:SQ_BLEED": nextAllowedTs }
    this.lastProcessedCloseTime = 0; // Idempotency guard for closed 15m bars
    this.circuitBreakerTripped = false;
    this.circuitBreakerReason = null;

    // Telemetry counters
    this.stats = {
      signalsEvaluated: 0,
      signalsQualified: 0,
      pendingStopsPlaced: 0,
      pendingStopsFilled: 0,
      pendingStopsExpired: 0,
      fillsByBucket: { FLUSH_L: 0, CALM_L: 0, SQ_BLEED: 0 },
      exitsByReason: { SL: 0, TP: 0, MAX_HOLD: 0 },
      pace2Blocks: 0,
      slotCapBlocks: 0,
      circuitBreakerBlocks: 0,
      duplicateBarSkips: 0,
      modelHotReloads: 0,
      maxConcurrentSlotsObserved: 0,
      maxRolling4hLongInitsObserved: 0,
      maxRolling4hShortInitsObserved: 0,
      realizedPnlUsd: 0,
      sizingSamples: { FLUSH_L: [], CALM_L: [], SQ_BLEED: [] }
    };

    if (options.resetAuditLog && fs.existsSync(this.auditLogPath)) {
      fs.unlinkSync(this.auditLogPath);
    }
  }

  _logAudit(event) {
    const rec = {
      ts_iso: new Date(event.ts || Date.now()).toISOString(),
      mode: this.mode,
      live_trading: this.LIVE_TRADING,
      ...event
    };
    fs.mkdirSync(path.dirname(this.auditLogPath), { recursive: true });
    fs.appendFileSync(this.auditLogPath, `${JSON.stringify(rec)}\n`);
  }

  logAudit(event) {
    this._logAudit(event);
  }

  getTotalOccupiedSlots() {
    return this.openPositions.length + this.pendingStops.length;
  }

  computeIsBtcFlush(btc4hRetDecimal, btc24hRetDecimal) {
    return (btc4hRetDecimal < this.btcFlush4hThreshold) || (btc24hRetDecimal < this.btcFlush24hThreshold);
  }

  /**
   * Idempotency guard for closed 15m candle events.
   * Returns false if this 15m close timestamp has already been processed.
   */
  shouldProcessBarClose(barCloseTs) {
    if (!Number.isFinite(barCloseTs) || barCloseTs <= 0) return false;
    if (barCloseTs <= this.lastProcessedCloseTime) {
      this.stats.duplicateBarSkips = (this.stats.duplicateBarSkips || 0) + 1;
      return false;
    }
    return true;
  }

  markBarCloseProcessed(barCloseTs) {
    if (Number.isFinite(barCloseTs) && barCloseTs > this.lastProcessedCloseTime) {
      this.lastProcessedCloseTime = barCloseTs;
    }
  }

  /**
   * Serialize full execution state for atomic persistence (`data/v6b_state.json`).
   */
  serializeState() {
    return {
      schemaVersion: 'v6b-state-1',
      savedAt: new Date().toISOString(),
      mode: this.mode,
      LIVE_TRADING: this.LIVE_TRADING,
      baseSlotNotionalUsd: this.baseSlotNotionalUsd,
      lastProcessedCloseTime: this.lastProcessedCloseTime,
      openPositions: this.openPositions.map((p) => ({ ...p })),
      pendingStops: this.pendingStops.map((o) => ({
        ...o,
        remainingTtlBars: Math.max(0, this.calmBuyStopTtlBars - (o.barsElapsed || 0))
      })),
      closedTrades: this.closedTrades.slice(-200),
      recentLongInits: [...this.recentLongInits],
      recentShortInits: [...this.recentShortInits],
      closedFrictionsBps: this.closedFrictionsBps.slice(-Math.max(100, this.circuitBreakerRollingTrades * 4)),
      bucketFrictionsBps: {
        FLUSH_L: (this.bucketFrictionsBps?.FLUSH_L || []).slice(-50),
        CALM_L: (this.bucketFrictionsBps?.CALM_L || []).slice(-50),
        SQ_BLEED: (this.bucketFrictionsBps?.SQ_BLEED || []).slice(-50)
      },
      peakEquityUsd: this.peakEquityUsd,
      maxDrawdownPct: this.maxDrawdownPct,
      symbolCooldowns: { ...this.symbolCooldowns },
      circuitBreakerTripped: this.circuitBreakerTripped,
      circuitBreakerReason: this.circuitBreakerReason,
      modelMeta: this.modelMeta ? { ...this.modelMeta } : null,
      stats: {
        ...this.stats,
        fillsByBucket: { ...this.stats.fillsByBucket },
        exitsByReason: { ...this.stats.exitsByReason },
        sizingSamples: {
          FLUSH_L: (this.stats.sizingSamples?.FLUSH_L || []).slice(-100),
          CALM_L: (this.stats.sizingSamples?.CALM_L || []).slice(-100),
          SQ_BLEED: (this.stats.sizingSamples?.SQ_BLEED || []).slice(-100)
        }
      }
    };
  }

  /**
   * Restore persisted execution state on startup (crash recovery).
   */
  restoreState(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return false;
    this.lastProcessedCloseTime = Number(snapshot.lastProcessedCloseTime || 0);
    this.openPositions = Array.isArray(snapshot.openPositions)
      ? snapshot.openPositions.map((p) => ({ ...p }))
      : [];
    this.pendingStops = Array.isArray(snapshot.pendingStops)
      ? snapshot.pendingStops.map((o) => ({
          ...o,
          barsElapsed: Number.isFinite(o.barsElapsed)
            ? o.barsElapsed
            : Math.max(0, this.calmBuyStopTtlBars - Number(o.remainingTtlBars || this.calmBuyStopTtlBars))
        }))
      : [];
    this.closedTrades = Array.isArray(snapshot.closedTrades) ? snapshot.closedTrades.map((t) => ({ ...t })) : [];
    this.recentLongInits = Array.isArray(snapshot.recentLongInits) ? [...snapshot.recentLongInits] : [];
    this.recentShortInits = Array.isArray(snapshot.recentShortInits) ? [...snapshot.recentShortInits] : [];
    this.closedFrictionsBps = Array.isArray(snapshot.closedFrictionsBps) ? [...snapshot.closedFrictionsBps] : [];
    this.bucketFrictionsBps = {
      FLUSH_L: [...(snapshot.bucketFrictionsBps?.FLUSH_L || [])],
      CALM_L: [...(snapshot.bucketFrictionsBps?.CALM_L || [])],
      SQ_BLEED: [...(snapshot.bucketFrictionsBps?.SQ_BLEED || [])]
    };
    this.peakEquityUsd = Number(snapshot.peakEquityUsd || this.startingEquityUsd);
    this.maxDrawdownPct = Number(snapshot.maxDrawdownPct || 0);
    this.symbolCooldowns = snapshot.symbolCooldowns && typeof snapshot.symbolCooldowns === 'object'
      ? { ...snapshot.symbolCooldowns }
      : {};
    this.circuitBreakerTripped = Boolean(snapshot.circuitBreakerTripped);
    this.circuitBreakerReason = snapshot.circuitBreakerReason || null;
    if (snapshot.stats && typeof snapshot.stats === 'object') {
      this.stats = {
        ...this.stats,
        ...snapshot.stats,
        fillsByBucket: { ...this.stats.fillsByBucket, ...(snapshot.stats.fillsByBucket || {}) },
        exitsByReason: { ...this.stats.exitsByReason, ...(snapshot.stats.exitsByReason || {}) },
        sizingSamples: {
          FLUSH_L: [...(snapshot.stats.sizingSamples?.FLUSH_L || [])],
          CALM_L: [...(snapshot.stats.sizingSamples?.CALM_L || [])],
          SQ_BLEED: [...(snapshot.stats.sizingSamples?.SQ_BLEED || [])]
        }
      };
    }
    return true;
  }

  async saveStateAtomic(statePath = this.stateFilePath) {
    const payload = this.serializeState();
    await writeJsonStoreAtomic(statePath, payload);
    return payload;
  }

  async loadStateSafe(statePath = this.stateFilePath) {
    const snap = await readJsonStoreSafe(statePath);
    if (!snap) return false;
    return this.restoreState(snap);
  }

  /**
   * Monthly causal model hot-reload without resetting open positions, pending stops,
   * Pace2 timestamps, friction buffer, or cumulative PnL.
   */
  hotReloadModelIfChanged(artifactPath, modelKey = 'latest_live', { force = false, ts = Date.now() } = {}) {
    if (!artifactPath || !fs.existsSync(artifactPath)) return { reloaded: false, reason: 'ARTIFACT_NOT_FOUND' };
    const stat = fs.statSync(artifactPath);
    const sameFileAndMtime = !force
      && this.model
      && this.modelMeta?.artifactPath === artifactPath
      && this.modelMeta?.modelKey === modelKey
      && this.modelMeta?.mtimeMs === stat.mtimeMs;
    if (sameFileAndMtime) return { reloaded: false, reason: 'UNCHANGED' };

    const loaded = loadV6bModelArtifactWithMeta(artifactPath, modelKey);
    const prevMeta = this.modelMeta;
    this.model = loaded.model;
    this.modelMeta = loaded.meta;
    if (prevMeta) {
      this.stats.modelHotReloads = (this.stats.modelHotReloads || 0) + 1;
      this._logAudit({
        event: 'MODEL_HOT_RELOAD',
        ts,
        bucket: 'SYSTEM',
        model_key: loaded.meta.modelKey,
        prev_train_max_ym: prevMeta.trainMaxYm,
        new_train_max_ym: loaded.meta.trainMaxYm,
        prev_q75: prevMeta.q75Threshold,
        new_q75: loaded.meta.q75Threshold,
        open_slots_preserved: this.openPositions.length,
        pending_slots_preserved: this.pendingStops.length
      });
    }
    return { reloaded: true, meta: loaded.meta };
  }

  /**
   * Rolling average round-trip friction (bps) over the last N closed trades.
   */
  getRollingFrictionBps() {
    if (!this.closedFrictionsBps.length) return 0;
    const tail = this.closedFrictionsBps.slice(-this.circuitBreakerRollingTrades);
    return tail.reduce((s, x) => s + x, 0) / tail.length;
  }

  getBucketRollingFrictionBps(bucket) {
    const arr = this.bucketFrictionsBps?.[bucket];
    if (!Array.isArray(arr) || !arr.length) return null;
    const tail = arr.slice(-this.circuitBreakerRollingTrades);
    return Number((tail.reduce((s, x) => s + x, 0) / tail.length).toFixed(2));
  }

  _recordClosedTrade({ ts, symbol, side, bucket, exitReason, entryPrice, exitPrice, notionalUsd, netRetPct, pnlUsd, rtFrictionBps }) {
    this.stats.realizedPnlUsd += pnlUsd;
    this.closedFrictionsBps.push(rtFrictionBps);
    if (bucket && this.bucketFrictionsBps[bucket]) {
      this.bucketFrictionsBps[bucket].push(rtFrictionBps);
      if (this.bucketFrictionsBps[bucket].length > 50) {
        this.bucketFrictionsBps[bucket] = this.bucketFrictionsBps[bucket].slice(-50);
      }
    }
    this.closedTrades.push({
      symbol,
      side,
      bucket,
      exitReason,
      entryPrice: Number(entryPrice.toFixed(6)),
      exitPrice: Number(exitPrice.toFixed(6)),
      notionalUsd: Number(notionalUsd.toFixed(2)),
      pnlPct: Number(netRetPct.toFixed(3)),
      pnlUsd: Number(pnlUsd.toFixed(2)),
      rtFrictionBps: Number(rtFrictionBps.toFixed(2)),
      closedAt: new Date(ts || Date.now()).toISOString()
    });
    if (this.closedTrades.length > 200) {
      this.closedTrades = this.closedTrades.slice(-200);
    }
    const eq = this.startingEquityUsd + this.stats.realizedPnlUsd;
    if (eq > this.peakEquityUsd) this.peakEquityUsd = eq;
    const ddPct = this.peakEquityUsd > 0 ? ((this.peakEquityUsd - eq) / this.peakEquityUsd) * 100 : 0;
    if (ddPct > this.maxDrawdownPct) this.maxDrawdownPct = Number(ddPct.toFixed(2));
    this._checkFrictionCircuitBreaker(ts);
  }

  /**
   * Structured health heartbeat after every 15m close.
   */
  getHeartbeat(barCloseTs, btcState = {}) {
    const isBtcFlush = Number.isFinite(btcState.btc4hRetDecimal) && Number.isFinite(btcState.btc24hRetDecimal)
      ? this.computeIsBtcFlush(btcState.btc4hRetDecimal, btcState.btc24hRetDecimal)
      : false;
    const rollingFrictionBps = Number(this.getRollingFrictionBps().toFixed(2));
    return {
      ts_iso: new Date(barCloseTs || Date.now()).toISOString(),
      mode: this.mode,
      live_trading: this.LIVE_TRADING,
      active_slots: this.getTotalOccupiedSlots(),
      max_slots: this.maxSlots,
      open_positions: this.openPositions.length,
      pending_stops: this.pendingStops.length,
      is_btc_flush: isBtcFlush,
      btc_4h_pct: Number.isFinite(btcState.btc4hRetDecimal) ? Number((btcState.btc4hRetDecimal * 100).toFixed(2)) : null,
      btc_24h_pct: Number.isFinite(btcState.btc24hRetDecimal) ? Number((btcState.btc24hRetDecimal * 100).toFixed(2)) : null,
      rolling_rt_friction_bps: rollingFrictionBps,
      rolling_friction_samples: Math.min(this.closedFrictionsBps.length, this.circuitBreakerRollingTrades),
      circuit_breaker_tripped: this.circuitBreakerTripped,
      circuit_breaker_reason: this.circuitBreakerReason,
      cumulative_paper_pnl_usd: Number(this.stats.realizedPnlUsd.toFixed(2)),
      model_key: this.modelMeta?.modelKey || 'inline',
      model_train_max_ym: this.modelMeta?.trainMaxYm || null,
      last_processed_close_time: this.lastProcessedCloseTime
    };
  }

  formatHeartbeatLine(hb) {
    const pnlSign = hb.cumulative_paper_pnl_usd >= 0 ? '+' : '';
    const cbStr = hb.circuit_breaker_tripped ? `CB=TRIPPED(${hb.circuit_breaker_reason})` : 'CB=OK';
    return `[${this.engineLabel} HEARTBEAT ${hb.ts_iso}] mode=${hb.mode} slots=${hb.active_slots}/${hb.max_slots} (open=${hb.open_positions}, pending=${hb.pending_stops}) is_btc_flush=${hb.is_btc_flush} (4h=${hb.btc_4h_pct ?? 'n/a'}%, 24h=${hb.btc_24h_pct ?? 'n/a'}%) rt_friction=${hb.rolling_rt_friction_bps}bps(n=${hb.rolling_friction_samples}) ${cbStr} model=${hb.model_key}@${hb.model_train_max_ym || 'n/a'} cum_paper_pnl=${pnlSign}$${hb.cumulative_paper_pnl_usd.toFixed(2)}`;
  }

  /**
   * Exchange-parity reconciliation check. Trips circuit breaker immediately if internal open
   * positions diverge from external/exchange open positions.
   */
  reconcileWithExchange(externalOpenSymbols = [], ts = Date.now()) {
    const internalSet = new Set(this.openPositions.map((p) => p.symbol));
    const externalSet = new Set(externalOpenSymbols);
    const missingOnExchange = [...internalSet].filter((s) => !externalSet.has(s));
    const unexpectedOnExchange = [...externalSet].filter((s) => !internalSet.has(s));
    if (missingOnExchange.length > 0 || unexpectedOnExchange.length > 0) {
      this.tripCircuitBreaker(
        `SLOT_STATE_DIVERGENCE (missingOnExchange=${missingOnExchange.join(',') || 'none'}, unexpectedOnExchange=${unexpectedOnExchange.join(',') || 'none'})`,
        ts
      );
      return false;
    }
    return true;
  }

  tripCircuitBreaker(reason, ts = Date.now()) {
    if (!this.circuitBreakerTripped) {
      this.circuitBreakerTripped = true;
      this.circuitBreakerReason = reason;
      this._logAudit({
        event: 'CIRCUIT_BREAKER',
        ts,
        bucket: 'SYSTEM',
        reason,
        open_slots: this.openPositions.length,
        pending_slots: this.pendingStops.length
      });
    }
  }

  resetCircuitBreaker() {
    this.circuitBreakerTripped = false;
    this.circuitBreakerReason = null;
  }

  _checkFrictionCircuitBreaker(ts) {
    if (this.closedFrictionsBps.length < this.circuitBreakerRollingTrades) return;
    const avgRtBps = this.getRollingFrictionBps();
    if (avgRtBps > this.circuitBreakerMaxRtFrictionBps) {
      this.tripCircuitBreaker(
        `ROLLING_${this.circuitBreakerRollingTrades}_FRICTION_EXCEEDED (${avgRtBps.toFixed(1)} bps > ${this.circuitBreakerMaxRtFrictionBps} bps)`,
        ts
      );
    }
  }

  /**
   * Fast 1m intrabar monitor for live CALM_L (+0.75% buy-stop) triggers during the 4-bar TTL.
   * Logs exact 1m trigger timestamp and live order-book ask slippage to `v6b_execution_audit.jsonl`.
   * Does NOT increment 15m TTL bar count or 15m barsHeld (those advance strictly on closed 15m bars).
   */
  onIntrabar1mUpdate(nowMs, bars1mBySymbol, orderBookFills = new Map()) {
    let triggeredCount = 0;
    const remainingPending = [];

    for (const ord of this.pendingStops) {
      const bars = bars1mBySymbol.get(ord.symbol);
      if (!Array.isArray(bars) || !bars.length) {
        remainingPending.push(ord);
        continue;
      }

      // Only inspect 1m bars strictly after order placement timestamp
      const postBars = bars.filter((b) => Number(b.openTime ?? b.time ?? 0) >= ord.placedTs);
      const hitBar = postBars.find((b) => Number(b.high) >= ord.stopPrice);

      if (!hitBar) {
        remainingPending.push(ord);
        continue;
      }

      const triggerTs = Number(hitBar.closeTime || (Number(hitBar.openTime ?? hitBar.time ?? nowMs) + 60_000));
      const ob = orderBookFills instanceof Map ? orderBookFills.get(ord.symbol) : orderBookFills?.[ord.symbol];
      const baseTriggerFill = Math.max(Number(hitBar.open), ord.stopPrice);
      const fillPrice = ob?.fillPrice && ob.fillPrice > 0
        ? Math.max(baseTriggerFill, ob.fillPrice)
        : baseTriggerFill;
      const entrySlipBps = ((fillPrice - ord.stopPrice) / ord.stopPrice) * 10_000;
      const entryFeeBps = this.defaultTakerFeeBpsPerSide;
      const slPrice = fillPrice * (1 - this.longSlPct);
      const tpPrice = fillPrice * (1 + this.longTpPct);

      this.stats.pendingStopsFilled += 1;
      this.stats.fillsByBucket.CALM_L += 1;
      this.stats.sizingSamples.CALM_L.push(ord.notionalUsd / this.baseSlotNotionalUsd);
      this.recentLongInits.push(triggerTs);
      triggeredCount += 1;

      this._logAudit({
        event: 'FILL',
        ts: triggerTs,
        trigger_ts_iso: new Date(triggerTs).toISOString(),
        trigger_source: 'LIVE_1M_TICK',
        symbol: ord.symbol,
        side: 'LONG',
        bucket: 'CALM_L',
        order_type: 'BUY_STOP_075',
        expected_price: Number(ord.stopPrice.toFixed(6)),
        actual_fill_price: Number(fillPrice.toFixed(6)),
        slippage_bps: Number(entrySlipBps.toFixed(2)),
        fee_bps: entryFeeBps,
        order_book_source: ob?.source || '1M_OHLC',
        order_book_spread_bps: ob?.spreadBps != null ? Number(ob.spreadBps.toFixed(2)) : null,
        notional_usd: Number(ord.notionalUsd.toFixed(2)),
        sizing_mult: ord.sizingMult,
        sl_price: Number(slPrice.toFixed(6)),
        tp_price: Number(tpPrice.toFixed(6))
      });

      // Conservative: check trigger 1m bar low for immediate SL
      if (Number(hitBar.low) <= slPrice) {
        const actualExitPx = slPrice * 0.996;
        const exitSlipBps = (Math.abs(actualExitPx - slPrice) / slPrice) * 10_000;
        const exitFeeBps = this.defaultTakerFeeBpsPerSide;
        const grossRetPct = ((actualExitPx - fillPrice) / fillPrice) * 100;
        const netRetPct = Math.max(-100, grossRetPct - (entryFeeBps + exitFeeBps) / 100);
        const pnlUsd = ord.notionalUsd * (netRetPct / 100);
        const rtFrictionBps = entryFeeBps + exitFeeBps + entrySlipBps + exitSlipBps;

        this.stats.exitsByReason.SL += 1;
        this._recordClosedTrade({
          ts: triggerTs,
          symbol: ord.symbol,
          side: 'LONG',
          bucket: 'CALM_L',
          exitReason: 'SL_FILL_BAR_1M',
          entryPrice: fillPrice,
          exitPrice: actualExitPx,
          notionalUsd: ord.notionalUsd,
          netRetPct,
          pnlUsd,
          rtFrictionBps
        });

        this._logAudit({
          event: 'EXIT',
          ts: triggerTs,
          symbol: ord.symbol,
          side: 'LONG',
          bucket: 'CALM_L',
          exit_reason: 'SL_FILL_BAR_1M',
          bars_held: 0,
          expected_price: Number(slPrice.toFixed(6)),
          actual_fill_price: Number(actualExitPx.toFixed(6)),
          slippage_bps: Number(exitSlipBps.toFixed(2)),
          fee_bps: exitFeeBps,
          rt_friction_bps: Number(rtFrictionBps.toFixed(2)),
          notional_usd: Number(ord.notionalUsd.toFixed(2)),
          sizing_mult: ord.sizingMult,
          net_ret_pct: Number(netRetPct.toFixed(3)),
          pnl_usd: Number(pnlUsd.toFixed(2))
        });
      } else {
        this.openPositions.push({
          symbol: ord.symbol,
          side: 'LONG',
          bucket: 'CALM_L',
          entryTs: triggerTs,
          fillPrice,
          stopPrice: slPrice,
          tpPrice,
          notionalUsd: ord.notionalUsd,
          sizingMult: ord.sizingMult,
          entryFeeBps,
          entrySlipBps,
          barsHeld: 0,
          maxHoldBars: this.maxHoldBarsLong
        });
      }
    }

    this.pendingStops = remainingPending;
    return triggeredCount;
  }

  /**
   * Step 1 on every closed 15m bar:
   *   - Evaluate exits on openPositions (SL checked strictly before TP, then 48h/24h max hold).
   *   - Evaluate fills and 4-bar TTL auto-cancellations on pendingStops.
   */
  onClosedBarMarketUpdate(barCloseTs, barsBySymbol, orderBookFills = new Map()) {
    // 1A. Manage existing open positions first (exact exitBar slot release)
    const remainingOpen = [];
    for (const pos of this.openPositions) {
      const bar = barsBySymbol.get(pos.symbol);
      if (!bar) {
        remainingOpen.push(pos);
        continue;
      }
      pos.barsHeld += 1;
      const isL = pos.side === 'LONG';
      let exitReason = null;
      let expectedExitPx = bar.close;
      let actualExitPx = bar.close;
      let exitSlipBps = 0;

      // Conservative: SL checked strictly BEFORE TP on the same bar
      if (isL ? bar.low <= pos.stopPrice : bar.high >= pos.stopPrice) {
        exitReason = 'SL';
        expectedExitPx = pos.stopPrice;
        const stopFillBase = isL ? Math.min(pos.stopPrice, bar.open) : Math.max(pos.stopPrice, bar.open);
        // Apply realistic 40 bps stop-slippage in paper sim (or live adapter fill price)
        actualExitPx = stopFillBase * (isL ? 0.996 : 1.004);
        exitSlipBps = (Math.abs(actualExitPx - expectedExitPx) / expectedExitPx) * 10_000;
      } else if (isL ? bar.high >= pos.tpPrice : bar.low <= pos.tpPrice) {
        exitReason = 'TP';
        expectedExitPx = pos.tpPrice;
        actualExitPx = pos.tpPrice;
        exitSlipBps = 0;
      } else if (pos.barsHeld >= pos.maxHoldBars) {
        exitReason = 'MAX_HOLD';
        expectedExitPx = bar.close;
        actualExitPx = bar.close;
        exitSlipBps = 0;
      }

      if (exitReason) {
        const exitFeeBps = this.defaultTakerFeeBpsPerSide;
        const grossRetPct = ((isL ? (actualExitPx - pos.fillPrice) : (pos.fillPrice - actualExitPx)) / pos.fillPrice) * 100;
        const totalFeePct = (pos.entryFeeBps + exitFeeBps) / 100;
        const netRetPct = Math.max(-100, grossRetPct - totalFeePct);
        const pnlUsd = pos.notionalUsd * (netRetPct / 100);
        const rtFrictionBps = pos.entryFeeBps + exitFeeBps + pos.entrySlipBps + exitSlipBps;

        this.stats.exitsByReason[exitReason] = (this.stats.exitsByReason[exitReason] || 0) + 1;
        this._recordClosedTrade({
          ts: barCloseTs,
          symbol: pos.symbol,
          side: pos.side,
          bucket: pos.bucket,
          exitReason,
          entryPrice: pos.fillPrice,
          exitPrice: actualExitPx,
          notionalUsd: pos.notionalUsd,
          netRetPct,
          pnlUsd,
          rtFrictionBps
        });

        this._logAudit({
          event: 'EXIT',
          ts: barCloseTs,
          symbol: pos.symbol,
          side: pos.side,
          bucket: pos.bucket,
          exit_reason: exitReason,
          bars_held: pos.barsHeld,
          expected_price: Number(expectedExitPx.toFixed(6)),
          actual_fill_price: Number(actualExitPx.toFixed(6)),
          slippage_bps: Number(exitSlipBps.toFixed(2)),
          fee_bps: exitFeeBps,
          rt_friction_bps: Number(rtFrictionBps.toFixed(2)),
          notional_usd: Number(pos.notionalUsd.toFixed(2)),
          sizing_mult: pos.sizingMult,
          net_ret_pct: Number(netRetPct.toFixed(3)),
          pnl_usd: Number(pnlUsd.toFixed(2))
        });
      } else {
        remainingOpen.push(pos);
      }
    }
    this.openPositions = remainingOpen;

    // 1B. Evaluate resting CALM_L +0.75% buy-stop orders (trigger OR 4-bar TTL auto-cancel)
    const remainingPending = [];
    for (const ord of this.pendingStops) {
      const bar = barsBySymbol.get(ord.symbol);
      ord.barsElapsed += 1;
      if (bar && bar.high >= ord.stopPrice) {
        const ob = orderBookFills instanceof Map ? orderBookFills.get(ord.symbol) : orderBookFills?.[ord.symbol];
        const baseFill = Math.max(bar.open, ord.stopPrice);
        const fillPrice = ob?.fillPrice && ob.fillPrice > 0 ? Math.max(baseFill, ob.fillPrice) : baseFill;
        const entrySlipBps = ((fillPrice - ord.stopPrice) / ord.stopPrice) * 10_000;
        const entryFeeBps = this.defaultTakerFeeBpsPerSide;
        const slPrice = fillPrice * (1 - this.longSlPct);
        const tpPrice = fillPrice * (1 + this.longTpPct);

        this.stats.pendingStopsFilled += 1;
        this.stats.fillsByBucket.CALM_L += 1;
        this.stats.sizingSamples.CALM_L.push(ord.notionalUsd / this.baseSlotNotionalUsd);
        this.recentLongInits.push(barCloseTs);

        this._logAudit({
          event: 'FILL',
          ts: barCloseTs,
          trigger_ts_iso: new Date(barCloseTs).toISOString(),
          trigger_source: 'CLOSED_15M_BAR',
          symbol: ord.symbol,
          side: 'LONG',
          bucket: 'CALM_L',
          order_type: 'BUY_STOP_075',
          expected_price: Number(ord.stopPrice.toFixed(6)),
          actual_fill_price: Number(fillPrice.toFixed(6)),
          slippage_bps: Number(entrySlipBps.toFixed(2)),
          fee_bps: entryFeeBps,
          order_book_source: ob?.source || '15M_OHLC',
          notional_usd: Number(ord.notionalUsd.toFixed(2)),
          sizing_mult: ord.sizingMult,
          sl_price: Number(slPrice.toFixed(6)),
          tp_price: Number(tpPrice.toFixed(6))
        });

        // Conservative: check fill-bar low for SL immediately after fill (never allow TP on fill bar)
        if (bar.low <= slPrice) {
          const actualExitPx = slPrice * 0.996;
          const exitSlipBps = (Math.abs(actualExitPx - slPrice) / slPrice) * 10_000;
          const exitFeeBps = this.defaultTakerFeeBpsPerSide;
          const grossRetPct = ((actualExitPx - fillPrice) / fillPrice) * 100;
          const netRetPct = Math.max(-100, grossRetPct - (entryFeeBps + exitFeeBps) / 100);
          const pnlUsd = ord.notionalUsd * (netRetPct / 100);
          const rtFrictionBps = entryFeeBps + exitFeeBps + entrySlipBps + exitSlipBps;

          this.stats.exitsByReason.SL += 1;
          this._recordClosedTrade({
            ts: barCloseTs,
            symbol: ord.symbol,
            side: 'LONG',
            bucket: 'CALM_L',
            exitReason: 'SL_FILL_BAR',
            entryPrice: fillPrice,
            exitPrice: actualExitPx,
            notionalUsd: ord.notionalUsd,
            netRetPct,
            pnlUsd,
            rtFrictionBps
          });

          this._logAudit({
            event: 'EXIT',
            ts: barCloseTs,
            symbol: ord.symbol,
            side: 'LONG',
            bucket: 'CALM_L',
            exit_reason: 'SL_FILL_BAR',
            bars_held: 0,
            expected_price: Number(slPrice.toFixed(6)),
            actual_fill_price: Number(actualExitPx.toFixed(6)),
            slippage_bps: Number(exitSlipBps.toFixed(2)),
            fee_bps: exitFeeBps,
            rt_friction_bps: Number(rtFrictionBps.toFixed(2)),
            notional_usd: Number(ord.notionalUsd.toFixed(2)),
            sizing_mult: ord.sizingMult,
            net_ret_pct: Number(netRetPct.toFixed(3)),
            pnl_usd: Number(pnlUsd.toFixed(2))
          });
        } else {
          this.openPositions.push({
            symbol: ord.symbol,
            side: 'LONG',
            bucket: 'CALM_L',
            entryTs: barCloseTs,
            fillPrice,
            stopPrice: slPrice,
            tpPrice,
            notionalUsd: ord.notionalUsd,
            sizingMult: ord.sizingMult,
            entryFeeBps,
            entrySlipBps,
            barsHeld: 0,
            maxHoldBars: this.maxHoldBarsLong
          });
        }
      } else if (ord.barsElapsed >= this.calmBuyStopTtlBars) {
        this.stats.pendingStopsExpired += 1;
        this._logAudit({
          event: 'TTL_EXPIRED',
          ts: barCloseTs,
          symbol: ord.symbol,
          side: 'LONG',
          bucket: 'CALM_L',
          expected_price: Number(ord.stopPrice.toFixed(6)),
          actual_fill_price: null,
          slippage_bps: 0,
          fee_bps: 0,
          notional_usd: Number(ord.notionalUsd.toFixed(2)),
          sizing_mult: ord.sizingMult,
          ttl_bars: ord.barsElapsed
        });
      } else {
        remainingPending.push(ord);
      }
    }
    this.pendingStops = remainingPending;
  }

  /**
   * Step 2 on every closed 15m bar:
   *   - Evaluate new closed-bar candidates (`FLUSH_L`, `CALM_L`, `SQ_BLEED`)
   *   - Sort within-bar ties strictly by `is_btc_flush === true` first, then seeded `RND-Tie`
   *   - Enforce hard 10-slot cap, Pace2 rolling 4h throttle, and safety circuit breaker
   *   - Optional `options.orderBookFills`: Map<symbol, { fillPrice, bestBid, bestAsk, spreadBps, depthSlippageBps, source }>
   */
  processClosedBarSignals(barCloseTs, btcState, candidates = [], options = {}) {
    const isBtcFlush = this.computeIsBtcFlush(btcState.btc4hRetDecimal, btcState.btc24hRetDecimal);
    const orderBookFills = options.orderBookFills || null;
    const qualified = [];

    for (const c of candidates) {
      this.stats.signalsEvaluated += 1;
      if (c.side === 'LONG') {
        if (!isBtcFlush && this.disableCalmL) continue;
        const sc = scoreV6bMlLong(c.features, this.model);
        if (!sc.isTop25) continue;
        const bucket = isBtcFlush ? 'FLUSH_L' : 'CALM_L';
        qualified.push({
          ...c,
          bucket,
          isBtcFlush,
          mlScore: sc.mlScore,
          rndTie: this.rng()
        });
      } else if (c.side === 'SQ_BLEED') {
        const qv24Usd = Number.isFinite(Number(c.qv24Usd))
          ? Number(c.qv24Usd)
          : (Number.isFinite(Number(c.features?.qv24Log)) ? Math.pow(10, Number(c.features.qv24Log)) : Infinity);
        if (qv24Usd < this.minSqBleedVolUsd) continue;
        qualified.push({
          ...c,
          bucket: 'SQ_BLEED',
          isBtcFlush: false,
          mlScore: null,
          rndTie: this.rng()
        });
      }
    }

    this.stats.signalsQualified += qualified.length;

    // Within-bar tie-breaking: FLUSH_L first, then seeded RND-Tie (NEVER raw ML score!)
    qualified.sort((a, b) => {
      const pA = a.bucket === 'FLUSH_L' ? 0 : 1;
      const pB = b.bucket === 'FLUSH_L' ? 0 : 1;
      if (pA !== pB) return pA - pB;
      return a.rndTie - b.rndTie;
    });

    const executed = [];

    for (const sig of qualified) {
      this._logAudit({
        event: 'SIGNAL',
        ts: barCloseTs,
        symbol: sig.symbol,
        side: sig.side === 'SQ_BLEED' ? 'SHORT' : 'LONG',
        bucket: sig.bucket,
        is_btc_flush: sig.isBtcFlush,
        expected_price: Number(sig.signalClose.toFixed(6)),
        actual_fill_price: null,
        slippage_bps: 0,
        fee_bps: 0
      });

      if (this.circuitBreakerTripped) {
        this.stats.circuitBreakerBlocks += 1;
        continue;
      }

      if (this.getTotalOccupiedSlots() >= this.maxSlots) {
        this.stats.slotCapBlocks += 1;
        continue;
      }

      if (this.openPositions.some((p) => p.symbol === sig.symbol) || this.pendingStops.some((p) => p.symbol === sig.symbol)) {
        continue;
      }

      // Pace2 rolling 4h throttle per side
      const cutoffTs = barCloseTs - this.pace2WindowMs;
      if (sig.side === 'LONG') {
        this.recentLongInits = this.recentLongInits.filter((t) => t > cutoffTs);
        const pendingLongsIn4h = this.pendingStops.filter((p) => p.placedTs > cutoffTs).length;
        if (this.recentLongInits.length + pendingLongsIn4h >= this.pace2MaxPer4h) {
          this.stats.pace2Blocks += 1;
          continue;
        }
      } else {
        this.recentShortInits = this.recentShortInits.filter((t) => t > cutoffTs);
        if (this.recentShortInits.length >= this.pace2MaxPer4h) {
          this.stats.pace2Blocks += 1;
          continue;
        }
      }

      const sizingMult = this.sizing[sig.bucket];
      const notionalUsd = this.baseSlotNotionalUsd * sizingMult;

      if (sig.bucket === 'CALM_L') {
        const stopPrice = sig.signalClose * (1 + this.calmBuyStopPct);
        this.pendingStops.push({
          symbol: sig.symbol,
          placedTs: barCloseTs,
          stopPrice,
          notionalUsd,
          sizingMult,
          barsElapsed: 0
        });
        this.stats.pendingStopsPlaced += 1;
        executed.push({ symbol: sig.symbol, bucket: 'CALM_L', action: 'PENDING_STOP', stopPrice, notionalUsd });
        this._logAudit({
          event: 'PENDING_STOP',
          ts: barCloseTs,
          symbol: sig.symbol,
          side: 'LONG',
          bucket: 'CALM_L',
          expected_price: Number(stopPrice.toFixed(6)),
          actual_fill_price: null,
          slippage_bps: 0,
          fee_bps: 0,
          notional_usd: Number(notionalUsd.toFixed(2)),
          sizing_mult: sizingMult,
          ttl_bars: this.calmBuyStopTtlBars
        });
      } else {
        // Immediate Market execution (FLUSH_L 1.0x LONG or SQ_BLEED 1.5x SHORT)
        const isL = sig.bucket === 'FLUSH_L';
        const expectedPrice = sig.signalClose;
        const ob = orderBookFills instanceof Map ? orderBookFills.get(sig.symbol) : orderBookFills?.[sig.symbol];
        const fillPrice = (ob?.fillPrice && ob.fillPrice > 0)
          ? ob.fillPrice
          : (sig.liveOrderBookFillPrice ?? sig.nextBarOpen ?? sig.signalClose);
        // Directional adverse slippage (positive = worse than expectedPrice)
        const signedSlipBps = isL
          ? ((fillPrice - expectedPrice) / expectedPrice) * 10_000
          : ((expectedPrice - fillPrice) / expectedPrice) * 10_000;
        const entrySlipBps = Math.abs(signedSlipBps);
        const entryFeeBps = this.defaultTakerFeeBpsPerSide;
        const slPrice = isL ? fillPrice * (1 - this.longSlPct) : fillPrice * (1 + this.shortSlPct);
        const tpPrice = isL ? fillPrice * (1 + this.longTpPct) : fillPrice * (1 - this.shortTpPct);

        this.openPositions.push({
          symbol: sig.symbol,
          side: isL ? 'LONG' : 'SHORT',
          bucket: sig.bucket,
          entryTs: barCloseTs,
          fillPrice,
          stopPrice: slPrice,
          tpPrice,
          notionalUsd,
          sizingMult,
          entryFeeBps,
          entrySlipBps,
          barsHeld: 0,
          maxHoldBars: isL ? this.maxHoldBarsLong : this.maxHoldBarsShort
        });

        this.stats.fillsByBucket[sig.bucket] += 1;
        this.stats.sizingSamples[sig.bucket].push(notionalUsd / this.baseSlotNotionalUsd);
        if (isL) this.recentLongInits.push(barCloseTs);
        else this.recentShortInits.push(barCloseTs);
        executed.push({ symbol: sig.symbol, bucket: sig.bucket, action: 'FILL', fillPrice, notionalUsd });

        this._logAudit({
          event: 'FILL',
          ts: barCloseTs,
          symbol: sig.symbol,
          side: isL ? 'LONG' : 'SHORT',
          bucket: sig.bucket,
          order_type: 'MARKET',
          expected_price: Number(expectedPrice.toFixed(6)),
          actual_fill_price: Number(fillPrice.toFixed(6)),
          slippage_bps: Number(entrySlipBps.toFixed(2)),
          signed_slippage_bps: Number(signedSlipBps.toFixed(2)),
          depth_slippage_bps: ob?.depthSlippageBps != null ? Number(ob.depthSlippageBps.toFixed(2)) : null,
          spread_bps: ob?.spreadBps != null ? Number(ob.spreadBps.toFixed(2)) : null,
          order_book_source: ob?.source || (sig.nextBarOpen != null ? 'REPLAY_NEXT_OPEN' : 'SIGNAL_CLOSE'),
          fee_bps: entryFeeBps,
          notional_usd: Number(notionalUsd.toFixed(2)),
          sizing_mult: sizingMult,
          sl_price: Number(slPrice.toFixed(6)),
          tp_price: Number(tpPrice.toFixed(6))
        });
      }

      // Track peak observed invariants
      const occ = this.getTotalOccupiedSlots();
      if (occ > this.stats.maxConcurrentSlotsObserved) this.stats.maxConcurrentSlotsObserved = occ;
      const curL4h = this.recentLongInits.filter((t) => t > barCloseTs - this.pace2WindowMs).length
        + this.pendingStops.filter((p) => p.placedTs > barCloseTs - this.pace2WindowMs).length;
      const curS4h = this.recentShortInits.filter((t) => t > barCloseTs - this.pace2WindowMs).length;
      if (curL4h > this.stats.maxRolling4hLongInitsObserved) this.stats.maxRolling4hLongInitsObserved = curL4h;
      if (curS4h > this.stats.maxRolling4hShortInitsObserved) this.stats.maxRolling4hShortInitsObserved = curS4h;
    }

    return executed;
  }
}
