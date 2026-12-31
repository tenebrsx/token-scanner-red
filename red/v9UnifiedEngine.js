/**
 * Trade Reviewer v9 Unified Shadow Execution Engine (Frozen C3M2 Champion Architecture)
 *
 * Strictly offline / PAPER_SANDBOX by default (`LIVE_TRADING: false`).
 * Combines our three adversarial-validated orthogonal legs in a single 10-slot equity pool
 * with Edge-Weighted Sizing, the M2 Poker-8 Bet-Sizing Overlay (`[0.80x, 1.20x]`), a hard
 * 150% gross portfolio exposure cap, and Causal Stagnation Exits:
 *   - Leg 1 (`FLUSH_L`):        BTC Flush (`btc4h < -3%` OR `btc24 < -6%`), `qv24 >= $5M`,
 *                               ML >= q75 (`0.42929`), Market Buy, BTC severity sizing
 *                               (`0.85x` mild vs `1.40x` deep `btc4h < -5% | btc24 < -8%`)
 *                               scaled by Poker-8 overlay `[0.80x, 1.20x]`,
 *                               SL -12% / TP +25%, 24h (< +3.0%) stagnation exit, 48h max hold,
 *                               8h cooldown, Pace2 LONG.
 *   - Leg 2 (`SQ_BLEED`):       `SQUEEZE_TRAP + chg24 < 0 + !isBlockedSL + btcVsEma30 < 0`,
 *                               `qv24 >= $10M`, natural-zero 45m green bounce (`close[k] > close[k-3]`),
 *                               Market Sell, `1.50x` base sizing scaled by Poker-8 overlay `[0.80x, 1.20x]`,
 *                               SL +8% / TP -16%, 12h (< +3.0%) stagnation exit, 24h max hold,
 *                               4h cooldown, Pace2 SHORT.
 *   - Leg 3 (`INV8H_REVERSAL`): `STRONG_SHORT -> LONG`, `qv24 >= $5M`, resting `-0.50*ATR` Buy-Limit
 *                               (capped 8% pullback, 4h / 16-bar TTL, active starting bar t+1),
 *                               rawSl & tp2D recalculated from `fillPrice`, `1.50x` sizing (untouched),
 *                               8h max hold, 4h cooldown.
 *   - `CALM_L` is PERMANENTLY DISABLED.
 *
 * Built-in Risk & Friction Safeguards:
 *   - Hard 150% gross portfolio exposure cap (open + pending notional <= 1.50 * currentEquity).
 *   - Rolling 25-trade RT friction circuit breaker (`> 85 bps` halts new entries).
 *   - Hard 25.0% peak-to-trough equity drawdown kill-switch (calibrated to 99th-pct block bootstrap).
 *   - Strict `ridge.mu[i]` imputation & exact `z_causal === 0.0 -> 1.00x` neutral fallback on missing metadata.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_POKER8_ARTIFACT_PATH = path.join(__dirname, 'poker8ModelArtifact.json');
export const POKER8_FEATURES = Object.freeze([
  'btcVsEma30', 'btcVsEma7', 'btc24', 'distEma7d',
  'whaleLS', 'retailLong', 'oiChg1h', 'frBps'
]);

export const M15_MS = 15 * 60_000;
export const HOUR_MS = 3_600_000;

export const V9_DEFAULT_CONFIG = Object.freeze({
  LIVE_TRADING: false,
  engineLabel: 'v9-UNIFIED-C3M2',
  startingEquityUsd: 1000,
  maxSlots: 10,
  maxGrossExposureMult: 1.50,
  pokerOverlayHalfWidth: 0.20,
  pace2MaxPer4h: 2,
  pace2WindowMs: 4 * HOUR_MS,
  tieBreakSeed: 123,

  // Leg 1: FLUSH_L (C3 Edge-Weighted BTC Flush Severity Tiering + 24h Stagnation)
  minFlushVolUsd: 5_000_000,
  defaultQ75Threshold: 0.42929,
  btcFlush4hThreshold: -0.03,
  btcFlush24hThreshold: -0.06,
  btcDeepFlush4hThreshold: -0.05,
  btcDeepFlush24hThreshold: -0.08,
  flushMildMult: 0.85,
  flushDeepMult: 1.40,
  flushSlPct: 0.12,
  flushTpPct: 0.25,
  flushStagnationBars: 96, // 24h
  flushMaxHoldBars: 192,   // 48h
  flushCooldownMs: 8 * HOUR_MS,

  // Leg 2: SQ_BLEED (H2b Bounce-Fade Gate + 12h Stagnation)
  minSqBleedVolUsd: 10_000_000,
  sqBleedMult: 1.50,
  sqBleedSlPct: 0.08,
  sqBleedTpPct: 0.16,
  sqBleedStagnationBars: 48, // 12h
  sqBleedMaxHoldBars: 96,    // 24h
  sqBleedCooldownMs: 4 * HOUR_MS,
  stagnationMinUnrealizedPct: 3.0,

  // Leg 3: INV8H_REVERSAL (STRONG_SHORT -> LONG, C3 1.50x Edge-Weighted)
  minInv8hVolUsd: 5_000_000,
  inv8hMult: 1.50,
  inv8hAtrLimitMult: 0.50,
  inv8hMaxPullbackPct: 0.08,
  inv8hLimitTtlBars: 16, // 4h
  inv8hMaxHoldBars: 32,  // 8h
  inv8hCooldownMs: 4 * HOUR_MS,
  inv8hStopSlipPct: 0.02,

  // Fees & Slippage
  takerFeeBpsPerSide: 20,
  makerFeeBpsPerSide: 5,
  standardStopSlipPct: 0.004, // 40 bps

  // Risk & Friction Circuit Breakers
  frictionRollingTrades: 25,
  maxRollingRtFrictionBps: 85,
  maxDrawdownKillSwitchPct: 25.0,
  cancelPendingOnKillSwitch: true,
  breakevenCeilingsBps: Object.freeze({
    FLUSH_L: 242,
    SQ_BLEED: 183,
    INV8H_REVERSAL: 427
  })
});

/** Deterministic Mulberry32 PRNG for reproducible within-bar RND-Tie ordering. */
export function createSeededRng(seed = 123) {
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
 * Pure-JS causal Ridge + StumpGBDT scorer with strict `ridge.mu[i]` imputation.
 * Any missing, null, undefined, empty, or non-finite feature is imputed strictly to `ridge.mu[i]`
 * so its standardized Ridge z-score is exactly 0.0 and no hardcoded fallback corrupts GBDT splits.
 */
export function scoreV9MlLong(featureMap, model, fallbackQ75 = V9_DEFAULT_CONFIG.defaultQ75Threshold) {
  if (!model || !model.ridge || !model.gbdt || !Array.isArray(model.features)) {
    throw new Error('Invalid v9 ML model artifact: missing features, ridge, or gbdt');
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
      x[i] = Number.isFinite(Number(mu[i])) ? Number(mu[i]) : 0;
      imputedFeatures.push(feats[i]);
    }
  }

  let pR = Number(intercept || 0);
  for (let i = 0; i < feats.length; i++) {
    const denom = (Number.isFinite(Number(sd[i])) && Number(sd[i]) !== 0) ? Number(sd[i]) : 1;
    pR += Number(weights[i]) * ((x[i] - Number(mu[i])) / denom);
  }

  const { base, lr, trees = [], pred_mu: gMu, pred_sd: gSd } = model.gbdt;
  let pG = Number(base || 0);
  for (let t = 0; t < trees.length; t++) {
    const st = trees[t];
    pG += Number(lr) * (x[st.f] <= st.thr ? st.vl : st.vr);
  }

  const zR = (pR - Number(rMu)) / (Number(rSd) || 1);
  const zG = (pG - Number(gMu)) / (Number(gSd) || 1);
  const wR = model.ensemble_weights?.ridge ?? 0.45;
  const wG = model.ensemble_weights?.gbdt ?? 0.55;
  const mlScore = wR * zR + wG * zG;
  const q75 = Number.isFinite(Number(model.thresholds?.top25_q75))
    ? Number(model.thresholds.top25_q75)
    : fallbackQ75;

  return {
    mlScore,
    q75Threshold: q75,
    isTop25: mlScore >= q75,
    imputedFeatures
  };
}

/** Load frozen Poker-8 positioning model artifact from disk. */
export function loadPoker8ArtifactSync(filePath = DEFAULT_POKER8_ARTIFACT_PATH) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!parsed || !parsed.legs || !Array.isArray(parsed.features)) {
    throw new Error(`Invalid Poker-8 artifact at ${filePath}`);
  }
  return parsed;
}

/**
 * Pure-JS causal Poker-8 bet-sizing overlay (`M2`) for `FLUSH_L` and `SQ_BLEED`.
 * Uses ONLY the 8 positioning/regime features with strict `ridge.mu[i]` imputation.
 * When metadata is absent (all 8 features missing/non-finite) or no model is loaded,
 * returns exact `zCausal = 0.0 -> pokerMult = 1.00` neutral multiplier.
 */
export function scorePoker8Overlay(featureMap, leg, pokerModel, halfWidth = V9_DEFAULT_CONFIG.pokerOverlayHalfWidth) {
  const legModel = pokerModel?.legs?.[leg];
  const feats = Array.isArray(pokerModel?.features) ? pokerModel.features : POKER8_FEATURES;
  if (!legModel || !legModel.ridge || !legModel.gbdt) {
    return { zCausal: 0.0, pokerMult: 1.0, imputedFeatures: [], fallbackNeutral: true };
  }

  const { mu, sd, intercept, weights, pred_mu: rMu, pred_sd: rSd } = legModel.ridge;
  const x = new Float64Array(feats.length);
  const imputedFeatures = [];
  let finiteCount = 0;

  for (let i = 0; i < feats.length; i++) {
    const raw = featureMap ? featureMap[feats[i]] : undefined;
    const v = (raw === null || raw === undefined || raw === '') ? NaN : Number(raw);
    if (Number.isFinite(v)) {
      x[i] = v;
      finiteCount += 1;
    } else {
      x[i] = Number.isFinite(Number(mu[i])) ? Number(mu[i]) : 0;
      imputedFeatures.push(feats[i]);
    }
  }

  // Missing metadata -> exact z_causal === 0.0 -> 1.00x neutral multiplier
  if (finiteCount === 0) {
    return { zCausal: 0.0, pokerMult: 1.0, imputedFeatures, fallbackNeutral: true };
  }

  let pR = Number(intercept || 0);
  for (let i = 0; i < feats.length; i++) {
    const denom = (Number.isFinite(Number(sd[i])) && Number(sd[i]) !== 0) ? Number(sd[i]) : 1;
    pR += Number(weights[i]) * ((x[i] - Number(mu[i])) / denom);
  }

  const { base, lr, trees = [], pred_mu: gMu, pred_sd: gSd } = legModel.gbdt;
  let pG = Number(base || 0);
  for (let t = 0; t < trees.length; t++) {
    const st = trees[t];
    pG += Number(lr) * (x[st.f] <= st.thr ? st.vl : st.vr);
  }

  const zR = (pR - Number(rMu)) / (Number(rSd) || 1);
  const zG = (pG - Number(gMu)) / (Number(gSd) || 1);
  const wR = legModel.ensemble_weights?.ridge ?? 0.45;
  const wG = legModel.ensemble_weights?.gbdt ?? 0.55;
  const ens = wR * zR + wG * zG;

  const recMed = Number(legModel.recenter?.median ?? 0);
  const recSd = Number(legModel.recenter?.sd || 1);
  const zCausal = (ens - recMed) / recSd;
  const hw = Number.isFinite(Number(halfWidth)) ? Number(halfWidth) : 0.20;
  const pokerMult = 1.0 + hw * Math.tanh(zCausal);

  return {
    zCausal,
    pokerMult,
    imputedFeatures,
    fallbackNeutral: false
  };
}

/** Atomic JSON write (tmp + rename) with zero external dependencies. */
function writeJsonAtomicSync(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export class V9UnifiedEngine {
  constructor(options = {}) {
    this.cfg = { ...V9_DEFAULT_CONFIG, ...options };
    this.LIVE_TRADING = Boolean(this.cfg.LIVE_TRADING);
    if (this.LIVE_TRADING === true && !options.liveAdapter) {
      throw new Error('SAFETY LOCK: LIVE_TRADING=true requires an explicitly verified liveAdapter. Keep LIVE_TRADING=false for PAPER_SANDBOX.');
    }
    this.mode = this.LIVE_TRADING ? 'LIVE' : 'PAPER_SANDBOX';
    this.model = options.model || null;
    this.pokerModel = options.pokerModel !== undefined
      ? options.pokerModel
      : loadPoker8ArtifactSync(options.pokerModelPath || DEFAULT_POKER8_ARTIFACT_PATH);
    this.rng = createSeededRng(this.cfg.tieBreakSeed);

    const defaultRedDir = path.resolve(process.cwd(), 'red');
    this.stateFilePath = options.stateFilePath || path.join(defaultRedDir, 'data', 'v9_unified_state.json');
    this.auditLogPath = options.auditLogPath || path.join(defaultRedDir, 'v9_unified_audit.jsonl');
    this.enableAuditLog = options.enableAuditLog ?? true;

    // Unified 10-slot capital pool state
    this.startingEquityUsd = Number(this.cfg.startingEquityUsd);
    this.peakEquityUsd = this.startingEquityUsd;
    this.maxDrawdownPct = 0;
    this.openPositions = [];
    this.pendingLimits = []; // Resting INV8H_REVERSAL -0.50*ATR Buy-Limit orders
    this.closedTrades = [];
    this.recentLongInits = [];
    this.recentShortInits = [];
    this.symbolCooldowns = {}; // key: `${symbol}:${leg}` -> nextAllowedTs
    this.closedFrictionsBps = [];
    this.bucketFrictionsBps = { FLUSH_L: [], SQ_BLEED: [], INV8H_REVERSAL: [] };
    this.lastProcessedCloseTime = 0;

    // Circuit breakers
    this.circuitBreakerTripped = false;
    this.circuitBreakerReason = null;
    this.killSwitchTripped = false;
    this.killSwitchReason = null;

    this.stats = {
      signalsEvaluated: 0,
      calmLRejected: 0,
      sqBounceRejected: 0,
      sqVolRejected: 0,
      flushVolRejected: 0,
      inv8hVolRejected: 0,
      cooldownBlocks: 0,
      pace2Blocks: 0,
      slotCapBlocks: 0,
      grossCapTrims: 0,
      grossCapBlocks: 0,
      pokerOverlayApplied: 0,
      pokerOverlayNeutralFallbacks: 0,
      symbolOverlapBlocks: 0,
      circuitBreakerBlocks: 0,
      killSwitchBlocks: 0,
      duplicateBarSkips: 0,
      pendingLimitsPlaced: 0,
      pendingLimitsFilled: 0,
      pendingLimitsExpired: 0,
      pendingLimitsCancelled: 0,
      fillsByBucket: { FLUSH_L: 0, SQ_BLEED: 0, INV8H_REVERSAL: 0 },
      exitsByReason: { SL: 0, SL_FILL_BAR: 0, TP: 0, STAGNATION: 0, MAX_HOLD: 0 },
      realizedPnlUsd: 0,
      maxConcurrentSlotsObserved: 0,
      maxGrossExposurePctObserved: 0
    };

    if (options.resetAuditLog && this.enableAuditLog && fs.existsSync(this.auditLogPath)) {
      fs.unlinkSync(this.auditLogPath);
    }
  }

  _logAudit(event) {
    if (!this.enableAuditLog) return;
    const rec = {
      ts_iso: new Date(event.ts || Date.now()).toISOString(),
      engine: this.cfg.engineLabel,
      mode: this.mode,
      live_trading: this.LIVE_TRADING,
      ...event
    };
    fs.mkdirSync(path.dirname(this.auditLogPath), { recursive: true });
    fs.appendFileSync(this.auditLogPath, `${JSON.stringify(rec)}\n`);
  }

  getCurrentEquityUsd() {
    return this.startingEquityUsd + this.stats.realizedPnlUsd;
  }

  getBaseSlotNotionalUsd() {
    return Math.max(0, this.getCurrentEquityUsd() / this.cfg.maxSlots);
  }

  getTotalOccupiedSlots() {
    return this.openPositions.length + this.pendingLimits.length;
  }

  getTotalGrossNotionalUsd() {
    let gross = 0;
    for (const p of this.openPositions) gross += Number(p.notionalUsd || 0);
    for (const o of this.pendingLimits) gross += Number(o.notionalUsd || 0);
    return gross;
  }

  isBtcFlush(btc4hDecimal, btc24Decimal) {
    return (Number(btc4hDecimal) < this.cfg.btcFlush4hThreshold)
      || (Number(btc24Decimal) < this.cfg.btcFlush24hThreshold);
  }

  isDeepBtcFlush(btc4hDecimal, btc24Decimal) {
    return (Number(btc4hDecimal) < this.cfg.btcDeepFlush4hThreshold)
      || (Number(btc24Decimal) < this.cfg.btcDeepFlush24hThreshold);
  }

  getFlushSizingMult(btc4hDecimal, btc24Decimal) {
    return this.isDeepBtcFlush(btc4hDecimal, btc24Decimal)
      ? this.cfg.flushDeepMult
      : this.cfg.flushMildMult;
  }

  getRollingFrictionBps() {
    if (!this.closedFrictionsBps.length) return 0;
    const tail = this.closedFrictionsBps.slice(-this.cfg.frictionRollingTrades);
    return tail.reduce((s, x) => s + x, 0) / tail.length;
  }

  shouldProcessBarClose(barCloseTs) {
    if (!Number.isFinite(barCloseTs) || barCloseTs <= 0) return false;
    if (barCloseTs <= this.lastProcessedCloseTime) {
      this.stats.duplicateBarSkips += 1;
      return false;
    }
    return true;
  }

  markBarCloseProcessed(barCloseTs) {
    if (Number.isFinite(barCloseTs) && barCloseTs > this.lastProcessedCloseTime) {
      this.lastProcessedCloseTime = barCloseTs;
    }
  }

  _updateEquityAndDrawdown(ts, unrealizedPnlUsd = 0) {
    const eq = this.getCurrentEquityUsd() + unrealizedPnlUsd;
    if (eq > this.peakEquityUsd) this.peakEquityUsd = eq;
    const ddPct = this.peakEquityUsd > 0 ? ((this.peakEquityUsd - eq) / this.peakEquityUsd) * 100 : 0;
    if (ddPct > this.maxDrawdownPct) this.maxDrawdownPct = Number(ddPct.toFixed(2));
    if (!this.killSwitchTripped && ddPct >= this.cfg.maxDrawdownKillSwitchPct) {
      this.tripKillSwitch(
        `PORTFOLIO_DD_KILL_SWITCH (${ddPct.toFixed(2)}% >= ${this.cfg.maxDrawdownKillSwitchPct.toFixed(1)}%)`,
        ts
      );
    }
    return { equityUsd: eq, drawdownPct: ddPct };
  }

  tripKillSwitch(reason, ts = Date.now()) {
    if (this.killSwitchTripped) return;
    this.killSwitchTripped = true;
    this.killSwitchReason = reason;
    this.circuitBreakerTripped = true;
    this.circuitBreakerReason = reason;
    let cancelled = 0;
    if (this.cfg.cancelPendingOnKillSwitch && this.pendingLimits.length > 0) {
      cancelled = this.pendingLimits.length;
      this.stats.pendingLimitsCancelled += cancelled;
      this.pendingLimits = [];
    }
    this._logAudit({
      event: 'KILL_SWITCH_TRIPPED',
      ts,
      reason,
      equity_usd: Number(this.getCurrentEquityUsd().toFixed(2)),
      peak_equity_usd: Number(this.peakEquityUsd.toFixed(2)),
      max_drawdown_pct: this.maxDrawdownPct,
      pending_limits_cancelled: cancelled
    });
  }

  tripFrictionCircuitBreaker(reason, ts = Date.now()) {
    if (this.circuitBreakerTripped) return;
    this.circuitBreakerTripped = true;
    this.circuitBreakerReason = reason;
    this._logAudit({
      event: 'FRICTION_CIRCUIT_BREAKER',
      ts,
      reason,
      rolling_rt_friction_bps: Number(this.getRollingFrictionBps().toFixed(2))
    });
  }

  _checkFrictionCircuitBreaker(ts) {
    if (this.closedFrictionsBps.length < this.cfg.frictionRollingTrades) return;
    const avgBps = this.getRollingFrictionBps();
    if (avgBps > this.cfg.maxRollingRtFrictionBps) {
      this.tripFrictionCircuitBreaker(
        `ROLLING_${this.cfg.frictionRollingTrades}_FRICTION_EXCEEDED (${avgBps.toFixed(1)} bps > ${this.cfg.maxRollingRtFrictionBps} bps)`,
        ts
      );
    }
  }

  _recordClosedTrade({ ts, symbol, side, bucket, exitReason, entryPrice, exitPrice, notionalUsd, netRetPct, pnlUsd, rtFrictionBps }) {
    this.stats.realizedPnlUsd += pnlUsd;
    this.closedFrictionsBps.push(rtFrictionBps);
    if (this.bucketFrictionsBps[bucket]) {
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
    if (this.closedTrades.length > 250) {
      this.closedTrades = this.closedTrades.slice(-250);
    }
    this._updateEquityAndDrawdown(ts, 0);
    this._checkFrictionCircuitBreaker(ts);
  }

  /**
   * Step 1 on every closed 15m bar `t`:
   *   1A. Evaluate openPositions exits (SL strictly before TP, then maxHoldBars).
   *   1B. Evaluate resting INV8H_REVERSAL -0.50*ATR Buy-Limit orders placed on bar <= t-1
   *       (never fills on signal bar; checks fill-bar low for SL strictly after fill; 16-bar TTL).
   */
  onClosedBarMarketUpdate(barCloseTs, barsBySymbol) {
    // 1A. Open positions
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

      if (isL ? bar.low <= pos.stopPrice : bar.high >= pos.stopPrice) {
        exitReason = 'SL';
        expectedExitPx = pos.stopPrice;
        const stopBase = isL ? Math.min(pos.stopPrice, bar.open) : Math.max(pos.stopPrice, bar.open);
        const stopSlip = pos.bucket === 'INV8H_REVERSAL' ? this.cfg.inv8hStopSlipPct : this.cfg.standardStopSlipPct;
        actualExitPx = stopBase * (isL ? (1 - stopSlip) : (1 + stopSlip));
        exitSlipBps = (Math.abs(actualExitPx - expectedExitPx) / expectedExitPx) * 10_000;
      } else if (pos.tpPrice > 0 && (isL ? bar.high >= pos.tpPrice : bar.low <= pos.tpPrice)) {
        exitReason = 'TP';
        expectedExitPx = pos.tpPrice;
        actualExitPx = pos.tpPrice;
      } else if (pos.barsHeld >= pos.maxHoldBars) {
        exitReason = 'MAX_HOLD';
        expectedExitPx = bar.close;
        actualExitPx = bar.close;
      } else {
        const stagBars = pos.bucket === 'FLUSH_L'
          ? this.cfg.flushStagnationBars
          : (pos.bucket === 'SQ_BLEED' ? this.cfg.sqBleedStagnationBars : 0);
        if (stagBars > 0 && pos.barsHeld >= stagBars) {
          const unrPct = ((isL ? (bar.close - pos.fillPrice) : (pos.fillPrice - bar.close)) / pos.fillPrice) * 100;
          if (unrPct < this.cfg.stagnationMinUnrealizedPct) {
            exitReason = 'STAGNATION';
            expectedExitPx = bar.close;
            actualExitPx = bar.close;
          }
        }
      }

      if (exitReason) {
        const exitFeeBps = this.cfg.takerFeeBpsPerSide;
        const grossRetPct = ((isL ? (actualExitPx - pos.fillPrice) : (pos.fillPrice - actualExitPx)) / pos.fillPrice) * 100;
        const netRetPct = Math.max(-100, grossRetPct - (pos.entryFeeBps + exitFeeBps) / 100);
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
          fill_price: Number(pos.fillPrice.toFixed(6)),
          exit_price: Number(actualExitPx.toFixed(6)),
          net_ret_pct: Number(netRetPct.toFixed(3)),
          pnl_usd: Number(pnlUsd.toFixed(2)),
          rt_friction_bps: Number(rtFrictionBps.toFixed(2))
        });
      } else {
        remainingOpen.push(pos);
      }
    }
    this.openPositions = remainingOpen;

    // 1B. Resting INV8H_REVERSAL -0.50*ATR Buy-Limit orders (active strictly starting bar t+1)
    const remainingPending = [];
    for (const ord of this.pendingLimits) {
      if (barCloseTs <= ord.placedTs) {
        remainingPending.push(ord);
        continue;
      }
      const bar = barsBySymbol.get(ord.symbol);
      ord.barsElapsed += 1;

      if (bar && bar.low <= ord.limitPrice) {
        const fillPrice = Math.min(bar.open, ord.limitPrice);
        const entryFeeBps = this.cfg.makerFeeBpsPerSide;
        const entrySlipBps = 0; // Limit buy fills at or better than limitPrice
        // Recalculate rawSl and tp2D strictly from actual fillPrice
        const slPrice = fillPrice * (1 - ord.rawSl);
        const tpPrice = ord.tp2D > 0 ? fillPrice * (1 + ord.tp2D) : 0;

        this.stats.pendingLimitsFilled += 1;
        this.stats.fillsByBucket.INV8H_REVERSAL += 1;

        this._logAudit({
          event: 'FILL',
          ts: barCloseTs,
          symbol: ord.symbol,
          side: 'LONG',
          bucket: 'INV8H_REVERSAL',
          order_type: 'LIMIT_BUY_050ATR',
          limit_price: Number(ord.limitPrice.toFixed(6)),
          actual_fill_price: Number(fillPrice.toFixed(6)),
          sl_price: Number(slPrice.toFixed(6)),
          tp_price: Number(tpPrice.toFixed(6)),
          notional_usd: Number(ord.notionalUsd.toFixed(2)),
          sizing_mult: ord.sizingMult
        });

        // Conservative: check fill-bar low for SL strictly after fill (never allow TP on fill bar)
        if (bar.low <= slPrice) {
          const actualExitPx = slPrice * (1 - this.cfg.inv8hStopSlipPct);
          const exitSlipBps = (Math.abs(actualExitPx - slPrice) / slPrice) * 10_000;
          const exitFeeBps = this.cfg.takerFeeBpsPerSide;
          const grossRetPct = ((actualExitPx - fillPrice) / fillPrice) * 100;
          const netRetPct = Math.max(-100, grossRetPct - (entryFeeBps + exitFeeBps) / 100);
          const pnlUsd = ord.notionalUsd * (netRetPct / 100);
          const rtFrictionBps = entryFeeBps + exitFeeBps + entrySlipBps + exitSlipBps;

          this.stats.exitsByReason.SL_FILL_BAR += 1;
          this._recordClosedTrade({
            ts: barCloseTs,
            symbol: ord.symbol,
            side: 'LONG',
            bucket: 'INV8H_REVERSAL',
            exitReason: 'SL_FILL_BAR',
            entryPrice: fillPrice,
            exitPrice: actualExitPx,
            notionalUsd: ord.notionalUsd,
            netRetPct,
            pnlUsd,
            rtFrictionBps
          });
        } else {
          this.openPositions.push({
            symbol: ord.symbol,
            side: 'LONG',
            bucket: 'INV8H_REVERSAL',
            entryTs: barCloseTs,
            fillPrice,
            stopPrice: slPrice,
            tpPrice,
            notionalUsd: ord.notionalUsd,
            sizingMult: ord.sizingMult,
            entryFeeBps,
            entrySlipBps,
            barsHeld: 0,
            maxHoldBars: this.cfg.inv8hMaxHoldBars
          });
        }
      } else if (ord.barsElapsed >= this.cfg.inv8hLimitTtlBars) {
        this.stats.pendingLimitsExpired += 1;
        this._logAudit({
          event: 'LIMIT_TTL_EXPIRED',
          ts: barCloseTs,
          symbol: ord.symbol,
          bucket: 'INV8H_REVERSAL',
          limit_price: Number(ord.limitPrice.toFixed(6)),
          ttl_bars: ord.barsElapsed
        });
      } else {
        remainingPending.push(ord);
      }
    }
    this.pendingLimits = remainingPending;

    // Mark-to-market drawdown check on open positions
    let unrealizedPnlUsd = 0;
    for (const pos of this.openPositions) {
      const bar = barsBySymbol.get(pos.symbol);
      if (!bar) continue;
      const isL = pos.side === 'LONG';
      const uRet = (isL ? (bar.close - pos.fillPrice) : (pos.fillPrice - bar.close)) / pos.fillPrice;
      unrealizedPnlUsd += pos.notionalUsd * uRet;
    }
    this._updateEquityAndDrawdown(barCloseTs, unrealizedPnlUsd);
  }

  /**
   * Step 2 on every closed 15m bar `t`:
   *   Evaluate candidate signals across all three orthogonal legs:
   *     - `leg: 'FLUSH_L'` (or `side: 'LONG'`)
   *     - `leg: 'SQ_BLEED'` (or `side: 'SQ_BLEED'`)
   *     - `leg: 'INV8H_REVERSAL'` (or `code: 'STRONG_SHORT'`)
   */
  processClosedBarSignals(barCloseTs, btcState, candidates = [], options = {}) {
    const isFlush = this.isBtcFlush(btcState.btc4hRetDecimal, btcState.btc24hRetDecimal);
    const flushMult = this.getFlushSizingMult(btcState.btc4hRetDecimal, btcState.btc24hRetDecimal);
    const orderBookFills = options.orderBookFills || null;
    const qualified = [];

    for (const c of candidates) {
      this.stats.signalsEvaluated += 1;
      const leg = c.leg || (c.code === 'STRONG_SHORT' ? 'INV8H_REVERSAL' : (c.side === 'SQ_BLEED' ? 'SQ_BLEED' : 'FLUSH_L'));
      const qv24Usd = Number.isFinite(Number(c.qv24Usd))
        ? Number(c.qv24Usd)
        : (Number.isFinite(Number(c.features?.qv24Log)) ? Math.pow(10, Number(c.features.qv24Log)) : 0);

      if (leg === 'FLUSH_L') {
        if (!isFlush) {
          this.stats.calmLRejected += 1; // CALM_L permanently disabled
          continue;
        }
        if (qv24Usd < this.cfg.minFlushVolUsd) {
          this.stats.flushVolRejected += 1;
          continue;
        }
        const sc = this.model
          ? scoreV9MlLong(c.features, this.model, this.cfg.defaultQ75Threshold)
          : {
              mlScore: Number(c.mlScore),
              q75Threshold: this.cfg.defaultQ75Threshold,
              isTop25: Number(c.mlScore) >= this.cfg.defaultQ75Threshold,
              imputedFeatures: []
            };
        if (!sc.isTop25) continue;
        const pokerSrc = c.pokerFeatures !== undefined ? c.pokerFeatures : c.features;
        const pk = scorePoker8Overlay(pokerSrc, 'FLUSH_L', this.pokerModel, this.cfg.pokerOverlayHalfWidth);
        if (pk.fallbackNeutral) this.stats.pokerOverlayNeutralFallbacks += 1;
        else this.stats.pokerOverlayApplied += 1;
        qualified.push({
          ...c,
          leg: 'FLUSH_L',
          prio: 0,
          baseSizingMult: flushMult,
          pokerMult: pk.pokerMult,
          pokerZ: pk.zCausal,
          pokerImputed: pk.imputedFeatures,
          sizingMult: flushMult * pk.pokerMult,
          mlScore: sc.mlScore,
          imputedFeatures: sc.imputedFeatures,
          rndTie: this.rng()
        });
      } else if (leg === 'SQ_BLEED') {
        // Structural SQ_BLEED gates: SQUEEZE_TRAP + chg24 < 0 + !isBlockedSL + btcVsEma30 < 0
        const isSqTrap = (c.state === 'SQUEEZE_TRAP') || Boolean(c.isSqueezeTrap);
        const chg24 = Number.isFinite(Number(c.chg24)) ? Number(c.chg24) : Number(c.features?.chg24);
        const btcVsEma30 = Number.isFinite(Number(c.btcVsEma30)) ? Number(c.btcVsEma30) : Number(c.features?.btcVsEma30);
        if (!isSqTrap || !(chg24 < 0) || Boolean(c.isBlockedSL) || !(btcVsEma30 < 0)) continue;

        if (qv24Usd < this.cfg.minSqBleedVolUsd) {
          this.stats.sqVolRejected += 1;
          continue;
        }
        // H2b Natural-Zero 45m Green Bounce Gate: strictly require close[k] > close[k-3]
        const hasBounce = Number.isFinite(Number(c.prev3Close))
          ? (Number(c.signalClose) > Number(c.prev3Close))
          : (Number.isFinite(Number(c.prev3RetPct)) ? Number(c.prev3RetPct) > 0 : false);
        if (!hasBounce) {
          this.stats.sqBounceRejected += 1;
          continue;
        }
        const pokerSrc = c.pokerFeatures !== undefined ? c.pokerFeatures : c.features;
        const pk = scorePoker8Overlay(pokerSrc, 'SQ_BLEED', this.pokerModel, this.cfg.pokerOverlayHalfWidth);
        if (pk.fallbackNeutral) this.stats.pokerOverlayNeutralFallbacks += 1;
        else this.stats.pokerOverlayApplied += 1;
        qualified.push({
          ...c,
          leg: 'SQ_BLEED',
          prio: 1,
          baseSizingMult: this.cfg.sqBleedMult,
          pokerMult: pk.pokerMult,
          pokerZ: pk.zCausal,
          pokerImputed: pk.imputedFeatures,
          sizingMult: this.cfg.sqBleedMult * pk.pokerMult,
          rndTie: this.rng()
        });
      } else if (leg === 'INV8H_REVERSAL') {
        if (qv24Usd < this.cfg.minInv8hVolUsd) {
          this.stats.inv8hVolRejected += 1;
          continue;
        }
        if (!(Number(c.atrFrac) > 0) || !(Number(c.rawSl) > 0)) continue;
        qualified.push({
          ...c,
          leg: 'INV8H_REVERSAL',
          prio: 0,
          sizingMult: this.cfg.inv8hMult,
          rndTie: this.rng()
        });
      }
    }

    // Priority: FLUSH_L & INV8H_REVERSAL (prio 0) ahead of SQ_BLEED (prio 1), then deterministic seeded RND-Tie
    qualified.sort((a, b) => (a.prio !== b.prio ? a.prio - b.prio : a.rndTie - b.rndTie));

    const executed = [];
    for (const sig of qualified) {
      if (this.killSwitchTripped) {
        this.stats.killSwitchBlocks += 1;
        continue;
      }
      if (this.circuitBreakerTripped) {
        this.stats.circuitBreakerBlocks += 1;
        continue;
      }
      if (this.getTotalOccupiedSlots() >= this.cfg.maxSlots) {
        this.stats.slotCapBlocks += 1;
        continue;
      }
      if (this.openPositions.some((p) => p.symbol === sig.symbol) || this.pendingLimits.some((p) => p.symbol === sig.symbol)) {
        this.stats.symbolOverlapBlocks += 1;
        continue;
      }

      // Per-symbol, per-leg cooldown
      const cdKey = `${sig.symbol}:${sig.leg}`;
      if ((this.symbolCooldowns[cdKey] || 0) > barCloseTs) {
        this.stats.cooldownBlocks += 1;
        continue;
      }

      // Pace2 rolling 4h throttle (applies to FLUSH_L LONGs and SQ_BLEED SHORTs)
      const cutoffTs = barCloseTs - this.cfg.pace2WindowMs;
      if (sig.leg === 'FLUSH_L') {
        this.recentLongInits = this.recentLongInits.filter((t) => t > cutoffTs);
        if (this.recentLongInits.length >= this.cfg.pace2MaxPer4h) {
          this.stats.pace2Blocks += 1;
          continue;
        }
      } else if (sig.leg === 'SQ_BLEED') {
        this.recentShortInits = this.recentShortInits.filter((t) => t > cutoffTs);
        if (this.recentShortInits.length >= this.cfg.pace2MaxPer4h) {
          this.stats.pace2Blocks += 1;
          continue;
        }
      }

      const baseSlot = this.getBaseSlotNotionalUsd();
      let notionalUsd = baseSlot * sig.sizingMult;
      const eq = this.getCurrentEquityUsd();
      const maxGrossUsd = eq * this.cfg.maxGrossExposureMult;
      const currentGrossUsd = this.getTotalGrossNotionalUsd();
      const headroomUsd = Math.max(0, maxGrossUsd - currentGrossUsd);
      if (headroomUsd <= 10) {
        this.stats.grossCapBlocks += 1;
        continue;
      }
      if (notionalUsd > headroomUsd) {
        notionalUsd = headroomUsd;
        this.stats.grossCapTrims += 1;
      }
      if (notionalUsd <= 10) continue;

      if (sig.leg === 'INV8H_REVERSAL') {
        const pb = Math.min(this.cfg.inv8hMaxPullbackPct, Number(sig.atrFrac) * this.cfg.inv8hAtrLimitMult);
        const refPx = Number(sig.signalClose);
        const limitPrice = refPx * (1 - pb);
        this.pendingLimits.push({
          symbol: sig.symbol,
          placedTs: barCloseTs,
          limitPrice,
          rawSl: Number(sig.rawSl),
          tp2D: Number(sig.tp2D || 0),
          notionalUsd,
          sizingMult: sig.sizingMult,
          barsElapsed: 0
        });
        this.symbolCooldowns[cdKey] = barCloseTs + this.cfg.inv8hCooldownMs;
        this.stats.pendingLimitsPlaced += 1;
        executed.push({ symbol: sig.symbol, leg: 'INV8H_REVERSAL', action: 'PENDING_LIMIT', limitPrice, notionalUsd, sizingMult: sig.sizingMult });
        this._logAudit({
          event: 'PENDING_LIMIT',
          ts: barCloseTs,
          symbol: sig.symbol,
          bucket: 'INV8H_REVERSAL',
          limit_price: Number(limitPrice.toFixed(6)),
          pullback_pct: Number((pb * 100).toFixed(3)),
          notional_usd: Number(notionalUsd.toFixed(2)),
          sizing_mult: sig.sizingMult,
          ttl_bars: this.cfg.inv8hLimitTtlBars
        });
      } else {
        const isL = sig.leg === 'FLUSH_L';
        const expectedPrice = Number(sig.signalClose);
        const ob = orderBookFills instanceof Map ? orderBookFills.get(sig.symbol) : orderBookFills?.[sig.symbol];
        const fillPrice = (ob?.fillPrice && ob.fillPrice > 0)
          ? ob.fillPrice
          : (sig.liveOrderBookFillPrice ?? sig.nextBarOpen ?? expectedPrice);
        const signedSlipBps = isL
          ? ((fillPrice - expectedPrice) / expectedPrice) * 10_000
          : ((expectedPrice - fillPrice) / expectedPrice) * 10_000;
        const entrySlipBps = Math.abs(signedSlipBps);
        const entryFeeBps = this.cfg.takerFeeBpsPerSide;
        const slPrice = isL ? fillPrice * (1 - this.cfg.flushSlPct) : fillPrice * (1 + this.cfg.sqBleedSlPct);
        const tpPrice = isL ? fillPrice * (1 + this.cfg.flushTpPct) : fillPrice * (1 - this.cfg.sqBleedTpPct);

        this.openPositions.push({
          symbol: sig.symbol,
          side: isL ? 'LONG' : 'SHORT',
          bucket: sig.leg,
          entryTs: barCloseTs,
          fillPrice,
          stopPrice: slPrice,
          tpPrice,
          notionalUsd,
          sizingMult: sig.sizingMult,
          entryFeeBps,
          entrySlipBps,
          barsHeld: 0,
          maxHoldBars: isL ? this.cfg.flushMaxHoldBars : this.cfg.sqBleedMaxHoldBars
        });

        this.symbolCooldowns[cdKey] = barCloseTs + (isL ? this.cfg.flushCooldownMs : this.cfg.sqBleedCooldownMs);
        this.stats.fillsByBucket[sig.leg] += 1;
        if (isL) this.recentLongInits.push(barCloseTs);
        else this.recentShortInits.push(barCloseTs);

        executed.push({
          symbol: sig.symbol,
          leg: sig.leg,
          action: 'FILL',
          fillPrice,
          notionalUsd,
          sizingMult: sig.sizingMult,
          baseSizingMult: sig.baseSizingMult,
          pokerMult: sig.pokerMult ?? 1.0,
          pokerZ: sig.pokerZ ?? 0.0
        });
        this._logAudit({
          event: 'FILL',
          ts: barCloseTs,
          symbol: sig.symbol,
          side: isL ? 'LONG' : 'SHORT',
          bucket: sig.leg,
          order_type: 'MARKET',
          expected_price: Number(expectedPrice.toFixed(6)),
          actual_fill_price: Number(fillPrice.toFixed(6)),
          slippage_bps: Number(entrySlipBps.toFixed(2)),
          fee_bps: entryFeeBps,
          notional_usd: Number(notionalUsd.toFixed(2)),
          sizing_mult: Number(sig.sizingMult.toFixed(4)),
          poker_mult: Number((sig.pokerMult ?? 1.0).toFixed(4)),
          poker_z: Number((sig.pokerZ ?? 0.0).toFixed(4)),
          sl_price: Number(slPrice.toFixed(6)),
          tp_price: Number(tpPrice.toFixed(6))
        });
      }

      const occ = this.getTotalOccupiedSlots();
      if (occ > this.stats.maxConcurrentSlotsObserved) this.stats.maxConcurrentSlotsObserved = occ;
      const curEq = this.getCurrentEquityUsd();
      if (curEq > 0) {
        const grossPct = Number(((this.getTotalGrossNotionalUsd() / curEq) * 100).toFixed(2));
        if (grossPct > this.stats.maxGrossExposurePctObserved) {
          this.stats.maxGrossExposurePctObserved = grossPct;
        }
      }
    }

    return executed;
  }

  serializeState() {
    return {
      schemaVersion: 'v9-unified-c3m2-1',
      savedAt: new Date().toISOString(),
      engineLabel: this.cfg.engineLabel,
      mode: this.mode,
      LIVE_TRADING: this.LIVE_TRADING,
      startingEquityUsd: this.startingEquityUsd,
      currentEquityUsd: Number(this.getCurrentEquityUsd().toFixed(2)),
      peakEquityUsd: Number(this.peakEquityUsd.toFixed(2)),
      maxDrawdownPct: this.maxDrawdownPct,
      lastProcessedCloseTime: this.lastProcessedCloseTime,
      openPositions: this.openPositions.map((p) => ({ ...p })),
      pendingLimits: this.pendingLimits.map((o) => ({ ...o })),
      closedTrades: this.closedTrades.slice(-250),
      recentLongInits: [...this.recentLongInits],
      recentShortInits: [...this.recentShortInits],
      symbolCooldowns: { ...this.symbolCooldowns },
      closedFrictionsBps: this.closedFrictionsBps.slice(-100),
      bucketFrictionsBps: {
        FLUSH_L: this.bucketFrictionsBps.FLUSH_L.slice(-50),
        SQ_BLEED: this.bucketFrictionsBps.SQ_BLEED.slice(-50),
        INV8H_REVERSAL: this.bucketFrictionsBps.INV8H_REVERSAL.slice(-50)
      },
      circuitBreakerTripped: this.circuitBreakerTripped,
      circuitBreakerReason: this.circuitBreakerReason,
      killSwitchTripped: this.killSwitchTripped,
      killSwitchReason: this.killSwitchReason,
      stats: {
        ...this.stats,
        fillsByBucket: { ...this.stats.fillsByBucket },
        exitsByReason: { ...this.stats.exitsByReason }
      }
    };
  }

  restoreState(snap) {
    if (!snap || typeof snap !== 'object') return false;
    this.peakEquityUsd = Number(snap.peakEquityUsd || this.startingEquityUsd);
    this.maxDrawdownPct = Number(snap.maxDrawdownPct || 0);
    this.lastProcessedCloseTime = Number(snap.lastProcessedCloseTime || 0);
    this.openPositions = Array.isArray(snap.openPositions) ? snap.openPositions.map((p) => ({ ...p })) : [];
    this.pendingLimits = Array.isArray(snap.pendingLimits) ? snap.pendingLimits.map((o) => ({ ...o })) : [];
    this.closedTrades = Array.isArray(snap.closedTrades) ? snap.closedTrades.map((t) => ({ ...t })) : [];
    this.recentLongInits = Array.isArray(snap.recentLongInits) ? [...snap.recentLongInits] : [];
    this.recentShortInits = Array.isArray(snap.recentShortInits) ? [...snap.recentShortInits] : [];
    this.symbolCooldowns = snap.symbolCooldowns ? { ...snap.symbolCooldowns } : {};
    this.closedFrictionsBps = Array.isArray(snap.closedFrictionsBps) ? [...snap.closedFrictionsBps] : [];
    this.bucketFrictionsBps = {
      FLUSH_L: [...(snap.bucketFrictionsBps?.FLUSH_L || [])],
      SQ_BLEED: [...(snap.bucketFrictionsBps?.SQ_BLEED || [])],
      INV8H_REVERSAL: [...(snap.bucketFrictionsBps?.INV8H_REVERSAL || [])]
    };
    this.circuitBreakerTripped = Boolean(snap.circuitBreakerTripped);
    this.circuitBreakerReason = snap.circuitBreakerReason || null;
    this.killSwitchTripped = Boolean(snap.killSwitchTripped);
    this.killSwitchReason = snap.killSwitchReason || null;
    if (snap.stats) {
      this.stats = {
        ...this.stats,
        ...snap.stats,
        fillsByBucket: { ...this.stats.fillsByBucket, ...(snap.stats.fillsByBucket || {}) },
        exitsByReason: { ...this.stats.exitsByReason, ...(snap.stats.exitsByReason || {}) }
      };
    }
    return true;
  }

  saveStateAtomic(filePath = this.stateFilePath) {
    const payload = this.serializeState();
    writeJsonAtomicSync(filePath, payload);
    return payload;
  }

  loadStateSafe(filePath = this.stateFilePath) {
    if (!fs.existsSync(filePath)) return false;
    const snap = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return this.restoreState(snap);
  }
}
