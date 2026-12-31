/**
 * Trade Reviewer v10-C Unified Shadow Execution Engine (Promoted 6-Leg Architecture — V10B+BOTH-RAW)
 *
 * Strictly offline / PAPER_SANDBOX by default (`LIVE_TRADING: false`).
 * Combines our six adversarial-validated orthogonal legs + strict 1m Post-Only entry & exit execution
 * in a single 10-slot equity pool with Edge-Weighted Sizing, the M2 Poker-8 Bet-Sizing Overlay
 * (`[0.80x, 1.20x]` on `FLUSH_L` & `SQ_BLEED`), a hard 150% two-sided gross exposure cap, a hard 100%
 * single-direction net exposure cap (`N100`), 1-minute Post-Only Maker Take-Profit (`TP-Q5`), 1-minute
 * `>= 5 bps` queue-clearance resting limits (`S4-1M-Q5`, `SL48_LIM`, `FLIPS_INV8H`), and Causal
 * Stagnation Exits (on `FLUSH_L`, `SQ_BLEED`, `EUPHORIA_S4` only — zero stagnation cut on `SL48_LIM` / `FLIPS_INV8H`):
 *   - Leg 1 (`FLUSH_L`):        BTC Flush (`btc4h < -3%` OR `btc24 < -6%`), `qv24 >= $5M`,
 *                               ML >= q75 (`0.42929`), EX1-STRICT-5B 3m Post-Only Buy @ `sig_close`
 *                               (5 bps trade-through -> t+4m Market Taker fallback),
 *                               BTC severity sizing (`0.85x` mild vs `1.40x` deep `btc4h < -5% | btc24 < -8%`)
 *                               scaled by Poker-8 overlay `[0.80x, 1.20x]`,
 *                               SL -12% / Maker-TP +25% (`TP-Q5`: >= 5 bps 1m clearance),
 *                               24h (< +3.0%) stagnation exit, 48h max hold, 8h cooldown, Pace2 LONG.
 *   - Leg 2 (`SQ_BLEED`):       `SQUEEZE_TRAP + chg24 < 0 + !isBlockedSL + btcVsEma30 < 0`,
 *                               `qv24 >= $10M`, natural-zero 45m green bounce (`close[k] > close[k-3]`),
 *                               EX1-STRICT-5B 3m Post-Only Sell @ `sig_close`
 *                               (5 bps trade-through -> t+4m Market Taker fallback),
 *                               `1.50x` base sizing scaled by Poker-8 overlay `[0.80x, 1.20x]`,
 *                               SL +8% / Maker-TP -16% (`TP-Q5`: >= 5 bps 1m clearance),
 *                               12h (< +3.0%) stagnation exit, 24h max hold, 4h cooldown, Pace2 SHORT.
 *   - Leg 3 (`INV8H_REVERSAL`): `STRONG_SHORT -> LONG`, `qv24 >= $5M`, resting `-0.50*ATR` Buy-Limit
 *                               (capped 8% pullback, 4h / 16-bar TTL, active starting bar t+1),
 *                               rawSl & tp2D recalculated from `fillPrice`, `1.50x` sizing (untouched),
 *                               8h max hold, 4h cooldown.
 *   - Leg 4 (`EUPHORIA_S4`):    `EXTREME_FR_BLEED_S` Short (excl. `BTCUSDT`), `qv24 >= $10M`,
 *                               HARD FLOOR `frBps >= +15.0`, `ret24h >= +15.0%`, 45m momentum stall
 *                               (`close[k] < close[k-3]`), `S4-1M-Q5` passive Maker Sell-Limit
 *                               `close[k] + 0.25*ATR14` (`4h` / `240 x 1m` bars TTL, strict `>= 5 bps` 1m
 *                               trade-through `high >= limitPrice * 1.0005`, active minute `t+1`,
 *                               minute-by-minute SL ordering), `1.00x` sizing (untouched),
 *                               SL +10% / Maker-TP -20% (`TP-Q5`: >= 5 bps 1m clearance),
 *                               24h (< +3.0%) stagnation exit, 48h max hold, 24h cooldown, Pace2 S4.
 *   - Leg 5 (`SL48_LIM`):       `STRONG_LONG` (`SL_V0_48H_LIM_0.5ATR`), `qv24 >= $5M`,
 *                               resting `-0.50*ATR` Buy-Limit (capped 8% pullback, `4h` / `240 x 1m` TTL,
 *                               active minute `t+1`, strict `>= 5 bps` 1m trade-through
 *                               `low <= limitPrice * 0.9995`, minute-by-minute SL ordering),
 *                               `1.00x` base slot sizing (untouched),
 *                               SL -12% (2% stop overshoot) / Maker-TP +25% (`TP-Q5`: >= 5 bps 1m clearance),
 *                               full 48h max hold (NO stagnation cut), 6h cooldown, Pace2 SL48.
 *   - Leg 6 (`FLIPS_INV8H`):    `FLIP_SHORT -> LONG` (`FLIPS_INVERTED_8H_LIM`), `qv24 >= $5M`,
 *                               resting `-0.50*ATR` Buy-Limit (capped 8% pullback, `4h` / `240 x 1m` TTL,
 *                               active minute `t+1`, strict `>= 5 bps` 1m trade-through
 *                               `low <= limitPrice * 0.9995`, minute-by-minute SL ordering),
 *                               `1.00x` base slot sizing (untouched),
 *                               SL -10% (2% stop overshoot) / Maker-TP +20% (`TP-Q5`: >= 5 bps 1m clearance),
 *                               full 8h max hold (NO stagnation cut), 6h cooldown, Pace2 FLIPS.
 *   - `CALM_L` is PERMANENTLY DISABLED.
 *
 * Built-in Risk & Friction Safeguards:
 *   - Hard 150% two-sided gross portfolio exposure cap (`open + pendingLimits + pendingEx1 <= 1.50 * eq`).
 *   - Hard 100% single-direction net exposure cap (`N100`: `netLong <= 1.00 * eq` & `netShort <= 1.00 * eq`).
 *   - Rolling 25-trade RT friction circuit breaker (`> 85 bps` halts new entries).
 *   - Hard 25.0% peak-to-trough equity drawdown kill-switch.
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

export const M1_MS = 60_000;
export const M15_MS = 15 * 60_000;
export const HOUR_MS = 3_600_000;

export const V10_DEFAULT_CONFIG = Object.freeze({
  LIVE_TRADING: false,
  engineLabel: 'v10-C-UNIFIED',
  startingEquityUsd: 1000,
  maxSlots: 10,
  maxGrossExposureMult: 1.50,
  maxNetSideExposureMult: 1.00,   // N100: max 100% net-long & 100% net-short single-direction exposure
  minOrderNotionalUsd: 10,
  pokerOverlayHalfWidth: 0.20,
  pace2MaxPer4h: 2,
  pace2WindowMs: 4 * HOUR_MS,
  tieBreakSeed: 123,

  // EX1-STRICT-5B: 3m Post-Only Maker Entry Execution (FLUSH_L & SQ_BLEED)
  ex1Enabled: true,
  ex1WaitMins: 3,                 // Wait 3 closed 1m bars (m=1, 2, 3) before Market Taker fallback at m=4 open
  ex1QueueClearanceBps: 5.0,      // Strict 5 bps trade-through required in simulation for maker fill

  // TP-Q5: 1-Minute Post-Only Maker Take-Profit (FLUSH_L, SQ_BLEED, EUPHORIA_S4, SL48_LIM, FLIPS_INV8H)
  makerTpEnabled: true,
  makerTpQueueClearanceBps: 5.0,  // Strict 5 bps trade-through beyond tpPrice required on 1m bars
  makerTpBuckets: Object.freeze(['FLUSH_L', 'SQ_BLEED', 'EUPHORIA_S4', 'SL48_LIM', 'FLIPS_INV8H']),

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

  // Leg 4: EUPHORIA_S4 (`EXTREME_FR_BLEED_S` Short, 1.00x, S4-1M-Q5)
  minS4VolUsd: 10_000_000,
  s4MinFundingBps: 15.0,          // HARD FLOOR: never loosen below +15.0 bps
  s4MinRet24hPct: 15.0,           // >= +15.0% 24h pump
  s4AtrLimitMult: 0.25,           // Passive Sell-Limit: close[k] + 0.25 * ATR14
  s4QueueClearanceBps: 5.0,       // S4-1M-Q5: strict >= 5 bps trade-through on 1m bars
  s4LimitTtlMins: 240,            // 4h TTL (240 closed 1m bars)
  s4LimitTtlBars: 16,             // 4h TTL fallback (16 closed 15m bars if 1m feed absent)
  s4Mult: 1.00,
  s4SlPct: 0.10,                  // +10% SL
  s4TpPct: 0.20,                  // -20% TP
  s4StagnationBars: 96,           // 24h (< +3.0%) stagnation exit
  s4MaxHoldBars: 192,             // 48h max hold
  s4CooldownMs: 24 * HOUR_MS,     // 24h per-symbol cooldown

  // Leg 5: SL48_LIM (`STRONG_LONG` -> `SL_V0_48H_LIM_0.5ATR`, 1.00x, 1M-Q5, Full 48h Hold, NO Stagnation Cut)
  minSl48VolUsd: 5_000_000,
  sl48Mult: 1.00,
  sl48AtrLimitMult: 0.50,         // Passive Buy-Limit: close[k] * (1 - min(0.08, 0.50 * atrFrac))
  sl48MaxPullbackPct: 0.08,
  sl48QueueClearanceBps: 5.0,     // 1M-Q5: strict >= 5 bps trade-through (`low <= limitPrice * 0.9995`)
  sl48LimitTtlMins: 240,          // 4h TTL (240 closed 1m bars, active minute t+1)
  sl48LimitTtlBars: 16,           // 4h TTL fallback (16 closed 15m bars if 1m feed absent)
  sl48SlPct: 0.12,                // -12% SL
  sl48TpPct: 0.25,                // +25% Maker-TP (TP-Q5)
  sl48MaxHoldBars: 192,           // Full 48h max hold (no stagnation cut)
  sl48CooldownMs: 6 * HOUR_MS,    // 6h per-symbol cooldown
  sl48StopSlipPct: 0.02,          // Conservative 2% stop overshoot

  // Leg 6: FLIPS_INV8H (`FLIP_SHORT` -> LONG `FLIPS_INVERTED_8H_LIM`, 1.00x, 1M-Q5, Full 8h Hold, NO Stagnation Cut)
  minFlipsVolUsd: 5_000_000,
  flipsMult: 1.00,
  flipsAtrLimitMult: 0.50,        // Passive Buy-Limit: close[k] * (1 - min(0.08, 0.50 * atrFrac))
  flipsMaxPullbackPct: 0.08,
  flipsQueueClearanceBps: 5.0,    // 1M-Q5: strict >= 5 bps trade-through (`low <= limitPrice * 0.9995`)
  flipsLimitTtlMins: 240,         // 4h TTL (240 closed 1m bars, active minute t+1)
  flipsLimitTtlBars: 16,          // 4h TTL fallback (16 closed 15m bars if 1m feed absent)
  flipsSlPct: 0.10,               // -10% SL
  flipsTpPct: 0.20,               // +20% Maker-TP (TP-Q5)
  flipsMaxHoldBars: 32,           // Full 8h max hold (no stagnation cut)
  flipsCooldownMs: 6 * HOUR_MS,   // 6h per-symbol cooldown
  flipsStopSlipPct: 0.02,         // Conservative 2% stop overshoot

  // Fees & Slippage
  takerFeeBpsPerSide: 20,
  makerFeeBpsPerSide: 5,
  standardStopSlipPct: 0.004,     // 40 bps

  // Risk & Friction Circuit Breakers
  frictionRollingTrades: 25,
  maxRollingRtFrictionBps: 85,
  maxDrawdownKillSwitchPct: 25.0,
  cancelPendingOnKillSwitch: true,
  breakevenCeilingsBps: Object.freeze({
    FLUSH_L: 242,
    SQ_BLEED: 183,
    INV8H_REVERSAL: 427,
    EUPHORIA_S4: 254,
    SL48_LIM: 443,
    FLIPS_INV8H: 178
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
export function scoreV10MlLong(featureMap, model, fallbackQ75 = V10_DEFAULT_CONFIG.defaultQ75Threshold) {
  if (!model || !model.ridge || !model.gbdt || !Array.isArray(model.features)) {
    throw new Error('Invalid v10 ML model artifact: missing features, ridge, or gbdt');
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
export function scorePoker8Overlay(featureMap, leg, pokerModel, halfWidth = V10_DEFAULT_CONFIG.pokerOverlayHalfWidth) {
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

export class V10UnifiedEngine {
  constructor(options = {}) {
    this.cfg = { ...V10_DEFAULT_CONFIG, ...options };
    this.LIVE_TRADING = Boolean(this.cfg.LIVE_TRADING);
    if (this.LIVE_TRADING === true && !options.liveAdapter) {
      throw new Error('SAFETY LOCK: LIVE_TRADING=true requires an explicitly verified liveAdapter. Keep LIVE_TRADING=false for PAPER_SANDBOX.');
    }
    if (Number(this.cfg.s4MinFundingBps) < 15.0) {
      throw new Error(`SAFETY LOCK: s4MinFundingBps (${this.cfg.s4MinFundingBps}) violates the hard +15.0 bps floor.`);
    }
    this.mode = this.LIVE_TRADING ? 'LIVE' : 'PAPER_SANDBOX';
    this.model = options.model || null;
    this.pokerModel = options.pokerModel !== undefined
      ? options.pokerModel
      : loadPoker8ArtifactSync(options.pokerModelPath || DEFAULT_POKER8_ARTIFACT_PATH);
    this.rng = createSeededRng(this.cfg.tieBreakSeed);

    const defaultRedDir = path.resolve(process.cwd(), 'red');
    this.stateFilePath = options.stateFilePath || path.join(defaultRedDir, 'data', 'v10_unified_state.json');
    this.auditLogPath = options.auditLogPath || path.join(defaultRedDir, 'v10_unified_audit.jsonl');
    this.enableAuditLog = options.enableAuditLog ?? true;

    // Unified 10-slot capital pool state
    this.startingEquityUsd = Number(this.cfg.startingEquityUsd);
    this.peakEquityUsd = this.startingEquityUsd;
    this.maxDrawdownPct = 0;
    this.openPositions = [];
    this.pendingLimits = [];    // Resting passive limits: INV8H_REVERSAL, EUPHORIA_S4 (S4-1M-Q5), SL48_LIM (1M-Q5), FLIPS_INV8H (1M-Q5)
    this.pendingEx1Orders = []; // Active EX1-STRICT-5B 3m Post-Only orders (FLUSH_L & SQ_BLEED)
    this.closedTrades = [];
    this.recentLongInits = [];
    this.recentShortInits = [];
    this.recentS4Inits = [];
    this.recentSl48Inits = [];
    this.recentFlipsInits = [];
    this.symbolCooldowns = {};  // key: `${symbol}:${leg}` -> nextAllowedTs
    this.closedFrictionsBps = [];
    this.bucketFrictionsBps = {
      FLUSH_L: [],
      SQ_BLEED: [],
      INV8H_REVERSAL: [],
      EUPHORIA_S4: [],
      SL48_LIM: [],
      FLIPS_INV8H: []
    };
    this.lastProcessedCloseTime = 0;
    this.lastProcessed1mCloseTime = 0;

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
      s4BtcRejected: 0,
      s4VolRejected: 0,
      s4FundingRejected: 0,
      s4Ret24Rejected: 0,
      s4StallRejected: 0,
      sl48VolRejected: 0,
      flipsVolRejected: 0,
      cooldownBlocks: 0,
      pace2Blocks: 0,
      slotCapBlocks: 0,
      grossCapTrims: 0,
      grossCapBlocks: 0,
      netSideCapTrims: 0,
      netSideCapBlocks: 0,
      pokerOverlayApplied: 0,
      pokerOverlayNeutralFallbacks: 0,
      symbolOverlapBlocks: 0,
      circuitBreakerBlocks: 0,
      killSwitchBlocks: 0,
      duplicateBarSkips: 0,
      ex1OrdersPlaced: 0,
      ex1MakerFills: 0,
      ex1TakerFallbacks: 0,
      ex1OrdersCancelled: 0,
      pendingLimitsPlaced: 0,
      pendingLimitsFilled: 0,
      pendingLimitsExpired: 0,
      pendingLimitsCancelled: 0,
      s4Maker1mFills: 0,
      sl48Maker1mFills: 0,
      flipsMaker1mFills: 0,
      makerTpFills: 0,
      makerTpMissedTouches: 0,
      fillsByBucket: {
        FLUSH_L: 0,
        SQ_BLEED: 0,
        INV8H_REVERSAL: 0,
        EUPHORIA_S4: 0,
        SL48_LIM: 0,
        FLIPS_INV8H: 0
      },
      exitsByReason: { SL: 0, SL_FILL_BAR: 0, TP: 0, TP_MAKER: 0, STAGNATION: 0, MAX_HOLD: 0 },
      realizedPnlUsd: 0,
      maxConcurrentSlotsObserved: 0,
      maxGrossExposurePctObserved: 0,
      maxNetLongExposurePctObserved: 0,
      maxNetShortExposurePctObserved: 0
    };

    if (options.resetAuditLog && this.enableAuditLog && fs.existsSync(this.auditLogPath)) {
      fs.unlinkSync(this.auditLogPath);
    }
  }

  _getStopSlipPct(bucket) {
    if (bucket === 'INV8H_REVERSAL') return this.cfg.inv8hStopSlipPct;
    if (bucket === 'SL48_LIM') return this.cfg.sl48StopSlipPct;
    if (bucket === 'FLIPS_INV8H') return this.cfg.flipsStopSlipPct;
    return this.cfg.standardStopSlipPct;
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
    return this.openPositions.length + this.pendingLimits.length + this.pendingEx1Orders.length;
  }

  getNetDirectionalNotionalUsd() {
    let longNotionalUsd = 0;
    let shortNotionalUsd = 0;
    const add = (side, notional) => {
      const n = Number(notional || 0);
      if (side === 'LONG') longNotionalUsd += n;
      else shortNotionalUsd += n;
    };
    for (const p of this.openPositions) add(p.side, p.notionalUsd);
    for (const o of this.pendingLimits) add(o.side, o.notionalUsd);
    for (const e of this.pendingEx1Orders) add(e.side, e.notionalUsd);
    return {
      longNotionalUsd,
      shortNotionalUsd,
      grossNotionalUsd: longNotionalUsd + shortNotionalUsd,
      netLongUsd: Math.max(0, longNotionalUsd - shortNotionalUsd),
      netShortUsd: Math.max(0, shortNotionalUsd - longNotionalUsd)
    };
  }

  getTotalGrossNotionalUsd() {
    return this.getNetDirectionalNotionalUsd().grossNotionalUsd;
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
    let cancelledLimits = 0;
    let cancelledEx1 = 0;
    if (this.cfg.cancelPendingOnKillSwitch) {
      if (this.pendingLimits.length > 0) {
        cancelledLimits = this.pendingLimits.length;
        this.stats.pendingLimitsCancelled += cancelledLimits;
        this.pendingLimits = [];
      }
      if (this.pendingEx1Orders.length > 0) {
        cancelledEx1 = this.pendingEx1Orders.length;
        this.stats.ex1OrdersCancelled += cancelledEx1;
        this.pendingEx1Orders = [];
      }
    }
    this._logAudit({
      event: 'KILL_SWITCH_TRIPPED',
      ts,
      reason,
      equity_usd: Number(this.getCurrentEquityUsd().toFixed(2)),
      peak_equity_usd: Number(this.peakEquityUsd.toFixed(2)),
      max_drawdown_pct: this.maxDrawdownPct,
      pending_limits_cancelled: cancelledLimits,
      pending_ex1_cancelled: cancelledEx1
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

  _closeOpenPosition(pos, ts, exitReason, actualExitPx, exitFeeBps, exitSlipBps) {
    const isL = pos.side === 'LONG';
    const grossRetPct = ((isL ? (actualExitPx - pos.fillPrice) : (pos.fillPrice - actualExitPx)) / pos.fillPrice) * 100;
    const netRetPct = Math.max(-100, grossRetPct - (pos.entryFeeBps + exitFeeBps) / 100);
    const pnlUsd = pos.notionalUsd * (netRetPct / 100);
    const rtFrictionBps = pos.entryFeeBps + exitFeeBps + pos.entrySlipBps + exitSlipBps;

    this.stats.exitsByReason[exitReason] = (this.stats.exitsByReason[exitReason] || 0) + 1;
    if (exitReason === 'TP_MAKER') this.stats.makerTpFills += 1;

    this._recordClosedTrade({
      ts,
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
      ts,
      symbol: pos.symbol,
      side: pos.side,
      bucket: pos.bucket,
      exit_reason: exitReason,
      exit_fee_bps: exitFeeBps,
      bars_held: pos.barsHeld,
      fill_price: Number(pos.fillPrice.toFixed(6)),
      exit_price: Number(actualExitPx.toFixed(6)),
      net_ret_pct: Number(netRetPct.toFixed(3)),
      pnl_usd: Number(pnlUsd.toFixed(2)),
      rt_friction_bps: Number(rtFrictionBps.toFixed(2))
    });
    return { action: exitReason, symbol: pos.symbol, bucket: pos.bucket, exitPrice: actualExitPx, exitFeeBps, netRetPct };
  }

  _finalizeEx1Fill(ord, ts, fillPrice, isMaker, fillBar = null) {
    const isL = ord.side === 'LONG';
    const expectedPrice = ord.limitPrice;
    const entryFeeBps = isMaker ? this.cfg.makerFeeBpsPerSide : this.cfg.takerFeeBpsPerSide;
    const signedSlipBps = isMaker
      ? 0
      : (isL
        ? ((fillPrice - expectedPrice) / expectedPrice) * 10_000
        : ((expectedPrice - fillPrice) / expectedPrice) * 10_000);
    const entrySlipBps = Math.abs(signedSlipBps);
    const slPrice = isL ? fillPrice * (1 - ord.slPct) : fillPrice * (1 + ord.slPct);
    const tpPrice = isL ? fillPrice * (1 + ord.tpPct) : fillPrice * (1 - ord.tpPct);

    if (isMaker) this.stats.ex1MakerFills += 1;
    else this.stats.ex1TakerFallbacks += 1;
    this.stats.fillsByBucket[ord.bucket] += 1;

    this._logAudit({
      event: 'FILL',
      ts,
      symbol: ord.symbol,
      side: ord.side,
      bucket: ord.bucket,
      order_type: isMaker ? 'EX1_POST_ONLY_MAKER' : 'EX1_TAKER_FALLBACK',
      expected_price: Number(expectedPrice.toFixed(6)),
      actual_fill_price: Number(fillPrice.toFixed(6)),
      slippage_bps: Number(entrySlipBps.toFixed(2)),
      fee_bps: entryFeeBps,
      notional_usd: Number(ord.notionalUsd.toFixed(2)),
      sizing_mult: Number(ord.sizingMult.toFixed(4)),
      poker_mult: Number((ord.pokerMult ?? 1.0).toFixed(4)),
      poker_z: Number((ord.pokerZ ?? 0.0).toFixed(4)),
      sl_price: Number(slPrice.toFixed(6)),
      tp_price: Number(tpPrice.toFixed(6))
    });

    // Conservative fill-bar SL check (never allow TP on fill bar)
    const hitFillBarSl = fillBar && (isL ? fillBar.low <= slPrice : fillBar.high >= slPrice);
    if (hitFillBarSl) {
      const actualExitPx = slPrice * (isL ? (1 - this.cfg.standardStopSlipPct) : (1 + this.cfg.standardStopSlipPct));
      const exitSlipBps = (Math.abs(actualExitPx - slPrice) / slPrice) * 10_000;
      const exitFeeBps = this.cfg.takerFeeBpsPerSide;
      const grossRetPct = ((isL ? (actualExitPx - fillPrice) : (fillPrice - actualExitPx)) / fillPrice) * 100;
      const netRetPct = Math.max(-100, grossRetPct - (entryFeeBps + exitFeeBps) / 100);
      const pnlUsd = ord.notionalUsd * (netRetPct / 100);
      const rtFrictionBps = entryFeeBps + exitFeeBps + entrySlipBps + exitSlipBps;

      this.stats.exitsByReason.SL_FILL_BAR += 1;
      this._recordClosedTrade({
        ts,
        symbol: ord.symbol,
        side: ord.side,
        bucket: ord.bucket,
        exitReason: 'SL_FILL_BAR',
        entryPrice: fillPrice,
        exitPrice: actualExitPx,
        notionalUsd: ord.notionalUsd,
        netRetPct,
        pnlUsd,
        rtFrictionBps
      });
      return { action: 'SL_FILL_BAR', symbol: ord.symbol, bucket: ord.bucket, fillPrice, isMaker };
    }

    this.openPositions.push({
      symbol: ord.symbol,
      side: ord.side,
      bucket: ord.bucket,
      entryTs: ts,
      fillPrice,
      stopPrice: slPrice,
      tpPrice,
      notionalUsd: ord.notionalUsd,
      sizingMult: ord.sizingMult,
      entryFeeBps,
      entrySlipBps,
      barsHeld: 0,
      maxHoldBars: ord.maxHoldBars,
      saw1mFeedSinceLast15m: false,
      missedTpTouchOn1m: false
    });
    return { action: isMaker ? 'EX1_MAKER_FILL' : 'EX1_TAKER_FALLBACK', symbol: ord.symbol, bucket: ord.bucket, fillPrice, isMaker };
  }

  _finalizeS4LimitFill(ord, ts, fillPrice, fillBar, is1mFill) {
    const entryFeeBps = this.cfg.makerFeeBpsPerSide;
    const entrySlipBps = 0;
    const slPrice = fillPrice * (1 + this.cfg.s4SlPct);
    const tpPrice = fillPrice * (1 - this.cfg.s4TpPct);

    this.stats.pendingLimitsFilled += 1;
    if (is1mFill) this.stats.s4Maker1mFills += 1;
    this.stats.fillsByBucket.EUPHORIA_S4 += 1;

    this._logAudit({
      event: 'FILL',
      ts,
      symbol: ord.symbol,
      side: 'SHORT',
      bucket: 'EUPHORIA_S4',
      order_type: is1mFill ? 'S4_1M_Q5_LIMIT_SELL' : 'LIMIT_SELL_025ATR',
      limit_price: Number(ord.limitPrice.toFixed(6)),
      actual_fill_price: Number(fillPrice.toFixed(6)),
      sl_price: Number(slPrice.toFixed(6)),
      tp_price: Number(tpPrice.toFixed(6)),
      notional_usd: Number(ord.notionalUsd.toFixed(2)),
      sizing_mult: ord.sizingMult
    });

    // Conservative minute-by-minute / fill-bar SL ordering (never allow TP on fill bar)
    if (fillBar && fillBar.high >= slPrice) {
      const actualExitPx = slPrice * (1 + this.cfg.standardStopSlipPct);
      const exitSlipBps = (Math.abs(actualExitPx - slPrice) / slPrice) * 10_000;
      const exitFeeBps = this.cfg.takerFeeBpsPerSide;
      const grossRetPct = ((fillPrice - actualExitPx) / fillPrice) * 100;
      const netRetPct = Math.max(-100, grossRetPct - (entryFeeBps + exitFeeBps) / 100);
      const pnlUsd = ord.notionalUsd * (netRetPct / 100);
      const rtFrictionBps = entryFeeBps + exitFeeBps + entrySlipBps + exitSlipBps;

      this.stats.exitsByReason.SL_FILL_BAR += 1;
      this._recordClosedTrade({
        ts,
        symbol: ord.symbol,
        side: 'SHORT',
        bucket: 'EUPHORIA_S4',
        exitReason: 'SL_FILL_BAR',
        entryPrice: fillPrice,
        exitPrice: actualExitPx,
        notionalUsd: ord.notionalUsd,
        netRetPct,
        pnlUsd,
        rtFrictionBps
      });
      return { action: 'SL_FILL_BAR', symbol: ord.symbol, bucket: 'EUPHORIA_S4', fillPrice };
    }

    this.openPositions.push({
      symbol: ord.symbol,
      side: 'SHORT',
      bucket: 'EUPHORIA_S4',
      entryTs: ts,
      fillPrice,
      stopPrice: slPrice,
      tpPrice,
      notionalUsd: ord.notionalUsd,
      sizingMult: ord.sizingMult,
      entryFeeBps,
      entrySlipBps,
      barsHeld: 0,
      maxHoldBars: this.cfg.s4MaxHoldBars,
      saw1mFeedSinceLast15m: is1mFill,
      missedTpTouchOn1m: false
    });
    return { action: is1mFill ? 'S4_1M_Q5_FILL' : 'S4_15M_FILL', symbol: ord.symbol, bucket: 'EUPHORIA_S4', fillPrice };
  }

  _finalizeLongQ5LimitFill(ord, ts, fillPrice, fillBar, is1mFill) {
    const isSl48 = ord.bucket === 'SL48_LIM';
    const entryFeeBps = this.cfg.makerFeeBpsPerSide;
    const entrySlipBps = 0;
    const slPct = isSl48 ? this.cfg.sl48SlPct : this.cfg.flipsSlPct;
    const tpPct = isSl48 ? this.cfg.sl48TpPct : this.cfg.flipsTpPct;
    const stopSlip = this._getStopSlipPct(ord.bucket);
    const maxHoldBars = isSl48 ? this.cfg.sl48MaxHoldBars : this.cfg.flipsMaxHoldBars;
    const slPrice = fillPrice * (1 - slPct);
    const tpPrice = fillPrice * (1 + tpPct);

    this.stats.pendingLimitsFilled += 1;
    if (is1mFill) {
      if (isSl48) this.stats.sl48Maker1mFills += 1;
      else this.stats.flipsMaker1mFills += 1;
    }
    this.stats.fillsByBucket[ord.bucket] += 1;

    this._logAudit({
      event: 'FILL',
      ts,
      symbol: ord.symbol,
      side: 'LONG',
      bucket: ord.bucket,
      order_type: is1mFill ? `${ord.bucket}_1M_Q5_LIMIT_BUY` : `${ord.bucket}_15M_Q5_LIMIT_BUY`,
      limit_price: Number(ord.limitPrice.toFixed(6)),
      actual_fill_price: Number(fillPrice.toFixed(6)),
      sl_price: Number(slPrice.toFixed(6)),
      tp_price: Number(tpPrice.toFixed(6)),
      notional_usd: Number(ord.notionalUsd.toFixed(2)),
      sizing_mult: ord.sizingMult
    });

    // Conservative minute-by-minute / fill-bar SL ordering (never allow TP on fill bar)
    if (fillBar && fillBar.low <= slPrice) {
      const actualExitPx = slPrice * (1 - stopSlip);
      const exitSlipBps = (Math.abs(actualExitPx - slPrice) / slPrice) * 10_000;
      const exitFeeBps = this.cfg.takerFeeBpsPerSide;
      const grossRetPct = ((actualExitPx - fillPrice) / fillPrice) * 100;
      const netRetPct = Math.max(-100, grossRetPct - (entryFeeBps + exitFeeBps) / 100);
      const pnlUsd = ord.notionalUsd * (netRetPct / 100);
      const rtFrictionBps = entryFeeBps + exitFeeBps + entrySlipBps + exitSlipBps;

      this.stats.exitsByReason.SL_FILL_BAR += 1;
      this._recordClosedTrade({
        ts,
        symbol: ord.symbol,
        side: 'LONG',
        bucket: ord.bucket,
        exitReason: 'SL_FILL_BAR',
        entryPrice: fillPrice,
        exitPrice: actualExitPx,
        notionalUsd: ord.notionalUsd,
        netRetPct,
        pnlUsd,
        rtFrictionBps
      });
      return { action: 'SL_FILL_BAR', symbol: ord.symbol, bucket: ord.bucket, fillPrice };
    }

    this.openPositions.push({
      symbol: ord.symbol,
      side: 'LONG',
      bucket: ord.bucket,
      entryTs: ts,
      fillPrice,
      stopPrice: slPrice,
      tpPrice,
      notionalUsd: ord.notionalUsd,
      sizingMult: ord.sizingMult,
      entryFeeBps,
      entrySlipBps,
      barsHeld: 0,
      maxHoldBars,
      saw1mFeedSinceLast15m: is1mFill,
      missedTpTouchOn1m: false
    });
    const fillAction = isSl48
      ? (is1mFill ? 'SL48_1M_Q5_FILL' : 'SL48_15M_FILL')
      : (is1mFill ? 'FLIPS_1M_Q5_FILL' : 'FLIPS_15M_FILL');
    return { action: fillAction, symbol: ord.symbol, bucket: ord.bucket, fillPrice };
  }

  /**
   * 1-Minute WebSocket Bar Update for `v10-C`:
   *   1M-A. Open Positions (`TP-Q5` Post-Only Maker Take-Profit + minute-by-minute SL ordering):
   *         - Checks SL strictly before TP on every 1m bar after `pos.entryTs`.
   *         - On `FLUSH_L`, `SQ_BLEED`, `EUPHORIA_S4`, `SL48_LIM`, `FLIPS_INV8H`: requires strict `>= 5 bps`
   *           trade-through beyond `tpPrice` (`high >= tpPrice * 1.0005` LONG; `low <= tpPrice * 0.9995` SHORT)
   *           for `TP_MAKER` (`5 bps` exit fee).
   *         - If `tpPrice` is touched within `0–4 bps` without clearing `5 bps`, logs `TP_Q5_MISSED_TOUCH`
   *           and keeps position open (modeling true missed-TP bounceback risk).
   *   1M-B. `EX1-STRICT-5B` Post-Only Entry Orders (`FLUSH_L` & `SQ_BLEED`, 3m wait -> m=4 Taker fallback).
   *   1M-C. `1M-Q5` Resting Limits:
   *         - `EUPHORIA_S4` Sell-Limit (`high >= limitPrice * 1.0005`, 240m TTL)
   *         - `SL48_LIM` Buy-Limit (`low <= limitPrice * 0.9995`, 240m TTL)
   *         - `FLIPS_INV8H` Buy-Limit (`low <= limitPrice * 0.9995`, 240m TTL)
   */
  onClosed1mBarUpdate(bar1mCloseTs, bars1mBySymbol) {
    if (!Number.isFinite(bar1mCloseTs) || bar1mCloseTs <= 0) return [];
    if (bar1mCloseTs > this.lastProcessed1mCloseTime) {
      this.lastProcessed1mCloseTime = bar1mCloseTs;
    }
    const events = [];
    const getBar = (sym) => (bars1mBySymbol instanceof Map ? bars1mBySymbol.get(sym) : bars1mBySymbol?.[sym]);

    // 1M-A. Open Positions: minute-by-minute SL & TP-Q5 Maker Take-Profit
    const tpThruFrac = this.cfg.makerTpQueueClearanceBps / 10_000;
    const remainingOpen = [];
    for (const pos of this.openPositions) {
      if (bar1mCloseTs <= pos.entryTs) {
        remainingOpen.push(pos);
        continue;
      }
      const bar1m = getBar(pos.symbol);
      if (!bar1m) {
        remainingOpen.push(pos);
        continue;
      }
      pos.saw1mFeedSinceLast15m = true;
      const isL = pos.side === 'LONG';

      // Conservative: SL checked strictly before TP on every 1m bar
      if (isL ? bar1m.low <= pos.stopPrice : bar1m.high >= pos.stopPrice) {
        const stopBase = isL ? Math.min(pos.stopPrice, bar1m.open) : Math.max(pos.stopPrice, bar1m.open);
        const stopSlip = this._getStopSlipPct(pos.bucket);
        const actualExitPx = stopBase * (isL ? (1 - stopSlip) : (1 + stopSlip));
        const exitSlipBps = (Math.abs(actualExitPx - pos.stopPrice) / pos.stopPrice) * 10_000;
        events.push(this._closeOpenPosition(pos, bar1mCloseTs, 'SL', actualExitPx, this.cfg.takerFeeBpsPerSide, exitSlipBps));
        continue;
      }

      const useMakerTp = this.cfg.makerTpEnabled
        && pos.tpPrice > 0
        && this.cfg.makerTpBuckets.includes(pos.bucket);

      if (useMakerTp) {
        const reqTp = isL ? pos.tpPrice * (1 + tpThruFrac) : pos.tpPrice * (1 - tpThruFrac);
        const clearedTp = isL ? (bar1m.high >= reqTp) : (bar1m.low <= reqTp);
        const touchedTp = isL ? (bar1m.high >= pos.tpPrice) : (bar1m.low <= pos.tpPrice);
        if (clearedTp) {
          events.push(this._closeOpenPosition(pos, bar1mCloseTs, 'TP_MAKER', pos.tpPrice, this.cfg.makerFeeBpsPerSide, 0));
          continue;
        }
        if (touchedTp) {
          pos.missedTpTouchOn1m = true;
          this.stats.makerTpMissedTouches += 1;
          this._logAudit({
            event: 'TP_Q5_MISSED_TOUCH',
            ts: bar1mCloseTs,
            symbol: pos.symbol,
            bucket: pos.bucket,
            tp_price: Number(pos.tpPrice.toFixed(6)),
            req_tp_price: Number(reqTp.toFixed(6)),
            bar_extreme: Number((isL ? bar1m.high : bar1m.low).toFixed(6))
          });
        }
      }
      remainingOpen.push(pos);
    }
    this.openPositions = remainingOpen;

    // 1M-B. EX1-STRICT-5B Post-Only Entry Orders
    const ex1ThruFrac = this.cfg.ex1QueueClearanceBps / 10_000;
    const remainingEx1 = [];
    for (const ord of this.pendingEx1Orders) {
      if (bar1mCloseTs <= ord.placedTs) {
        remainingEx1.push(ord);
        continue;
      }
      const bar1m = getBar(ord.symbol);
      if (!bar1m) {
        remainingEx1.push(ord);
        continue;
      }

      if (ord.state === 'TAKER_FALLBACK_PENDING') {
        const fbPx = Number(bar1m.open) > 0 ? Number(bar1m.open) : Number(bar1m.close);
        events.push(this._finalizeEx1Fill(ord, bar1mCloseTs, fbPx, false, bar1m));
        continue;
      }

      ord.minsElapsed += 1;
      const isL = ord.side === 'LONG';
      const cleared = isL
        ? (bar1m.low <= ord.limitPrice * (1 - ex1ThruFrac))
        : (bar1m.high >= ord.limitPrice * (1 + ex1ThruFrac));

      if (cleared) {
        events.push(this._finalizeEx1Fill(ord, bar1mCloseTs, ord.limitPrice, true, bar1m));
      } else if (ord.minsElapsed >= this.cfg.ex1WaitMins) {
        ord.state = 'TAKER_FALLBACK_PENDING';
        this._logAudit({
          event: 'EX1_TTL_TO_TAKER_FALLBACK',
          ts: bar1mCloseTs,
          symbol: ord.symbol,
          bucket: ord.bucket,
          limit_price: Number(ord.limitPrice.toFixed(6)),
          mins_elapsed: ord.minsElapsed
        });
        remainingEx1.push(ord);
      } else {
        remainingEx1.push(ord);
      }
    }
    this.pendingEx1Orders = remainingEx1;

    // 1M-C. 1M-Q5 Resting Limits (`EUPHORIA_S4`, `SL48_LIM`, `FLIPS_INV8H` — strict >= 5 bps 1m trade-through, 240m TTL)
    const s4ThruFrac = this.cfg.s4QueueClearanceBps / 10_000;
    const sl48ThruFrac = this.cfg.sl48QueueClearanceBps / 10_000;
    const flipsThruFrac = this.cfg.flipsQueueClearanceBps / 10_000;
    const remainingPending = [];
    for (const ord of this.pendingLimits) {
      const is1mQ5Bucket = (ord.bucket === 'EUPHORIA_S4' || ord.bucket === 'SL48_LIM' || ord.bucket === 'FLIPS_INV8H');
      if (!is1mQ5Bucket || bar1mCloseTs <= ord.placedTs) {
        remainingPending.push(ord);
        continue;
      }
      const bar1m = getBar(ord.symbol);
      if (!bar1m) {
        remainingPending.push(ord);
        continue;
      }
      ord.saw1mFeed = true;
      ord.minsElapsed = (ord.minsElapsed || 0) + 1;

      if (ord.bucket === 'EUPHORIA_S4') {
        const reqFillPx = ord.limitPrice * (1 + s4ThruFrac);
        if (bar1m.high >= reqFillPx) {
          const fillPrice = Math.max(bar1m.open, ord.limitPrice);
          events.push(this._finalizeS4LimitFill(ord, bar1mCloseTs, fillPrice, bar1m, true));
        } else if (ord.minsElapsed >= this.cfg.s4LimitTtlMins) {
          this.stats.pendingLimitsExpired += 1;
          this._logAudit({
            event: 'LIMIT_TTL_EXPIRED',
            ts: bar1mCloseTs,
            symbol: ord.symbol,
            bucket: 'EUPHORIA_S4',
            limit_price: Number(ord.limitPrice.toFixed(6)),
            ttl_mins: ord.minsElapsed
          });
        } else {
          remainingPending.push(ord);
        }
      } else {
        const isSl48 = ord.bucket === 'SL48_LIM';
        const thruFrac = isSl48 ? sl48ThruFrac : flipsThruFrac;
        const ttlMins = isSl48 ? this.cfg.sl48LimitTtlMins : this.cfg.flipsLimitTtlMins;
        const reqFillPx = ord.limitPrice * (1 - thruFrac);
        if (bar1m.low <= reqFillPx) {
          const fillPrice = Math.min(bar1m.open, ord.limitPrice);
          events.push(this._finalizeLongQ5LimitFill(ord, bar1mCloseTs, fillPrice, bar1m, true));
        } else if (ord.minsElapsed >= ttlMins) {
          this.stats.pendingLimitsExpired += 1;
          this._logAudit({
            event: 'LIMIT_TTL_EXPIRED',
            ts: bar1mCloseTs,
            symbol: ord.symbol,
            bucket: ord.bucket,
            limit_price: Number(ord.limitPrice.toFixed(6)),
            ttl_mins: ord.minsElapsed
          });
        } else {
          remainingPending.push(ord);
        }
      }
    }
    this.pendingLimits = remainingPending;

    return events;
  }

  /**
   * Step 1 on every closed 15m bar `t`:
   *   1A. Flush any stale `pendingEx1Orders` (if 1m feed was absent) cleanly as conservative Taker fallback.
   *   1B. Evaluate openPositions exits (SL strictly before TP, then maxHoldBars, then stagnation).
   *       Note: if `TP-Q5` is enabled and 1m bars were fed without clearing 5 bps (`saw1mFeedSinceLast15m`),
   *       15m touch does NOT falsely credit TP (preserving true missed-TP bounceback behavior).
   *       Note: `SL48_LIM` and `FLIPS_INV8H` intentionally have NO stagnation exit (full 48h / 8h holds).
   *   1C. Evaluate resting 15m passive limits (`INV8H_REVERSAL` Buy-Limit & 15m fallback for `EUPHORIA_S4`,
   *       `SL48_LIM`, and `FLIPS_INV8H` only when 1m feed was absent).
   */
  onClosedBarMarketUpdate(barCloseTs, barsBySymbol) {
    // 1A. Graceful fallback for any EX1 orders that never received 1m bars before the next 15m bar close
    if (this.pendingEx1Orders.length > 0) {
      const stillPendingEx1 = [];
      for (const ord of this.pendingEx1Orders) {
        if (barCloseTs <= ord.placedTs) {
          stillPendingEx1.push(ord);
          continue;
        }
        const bar = barsBySymbol.get(ord.symbol);
        const fbPx = bar ? (Number(bar.open) > 0 ? Number(bar.open) : Number(bar.close)) : ord.limitPrice;
        this._finalizeEx1Fill(ord, barCloseTs, fbPx, false, bar || null);
      }
      this.pendingEx1Orders = stillPendingEx1;
    }

    // 1B. Open positions
    const remainingOpen = [];
    for (const pos of this.openPositions) {
      const bar = barsBySymbol.get(pos.symbol);
      if (!bar) {
        remainingOpen.push(pos);
        continue;
      }
      pos.barsHeld += 1;
      const isL = pos.side === 'LONG';
      const used1mForTp = Boolean(
        this.cfg.makerTpEnabled
        && this.cfg.makerTpBuckets.includes(pos.bucket)
        && pos.saw1mFeedSinceLast15m
      );
      pos.saw1mFeedSinceLast15m = false;

      let exitReason = null;
      let actualExitPx = bar.close;
      let exitSlipBps = 0;

      if (isL ? bar.low <= pos.stopPrice : bar.high >= pos.stopPrice) {
        exitReason = 'SL';
        const stopBase = isL ? Math.min(pos.stopPrice, bar.open) : Math.max(pos.stopPrice, bar.open);
        const stopSlip = this._getStopSlipPct(pos.bucket);
        actualExitPx = stopBase * (isL ? (1 - stopSlip) : (1 + stopSlip));
        exitSlipBps = (Math.abs(actualExitPx - pos.stopPrice) / pos.stopPrice) * 10_000;
      } else if (!used1mForTp && pos.tpPrice > 0 && (isL ? bar.high >= pos.tpPrice : bar.low <= pos.tpPrice)) {
        // Fallback Taker TP when 1m feed was absent (or for INV8H_REVERSAL)
        exitReason = 'TP';
        actualExitPx = pos.tpPrice;
      } else if (pos.barsHeld >= pos.maxHoldBars) {
        exitReason = 'MAX_HOLD';
        actualExitPx = bar.close;
      } else {
        // Stagnation exit applies ONLY to FLUSH_L (24h), SQ_BLEED (12h), EUPHORIA_S4 (24h).
        // SL48_LIM (48h) and FLIPS_INV8H (8h) run full hold with NO stagnation cut.
        const stagBars = pos.bucket === 'FLUSH_L'
          ? this.cfg.flushStagnationBars
          : (pos.bucket === 'SQ_BLEED'
            ? this.cfg.sqBleedStagnationBars
            : (pos.bucket === 'EUPHORIA_S4' ? this.cfg.s4StagnationBars : 0));
        if (stagBars > 0 && pos.barsHeld >= stagBars) {
          const unrPct = ((isL ? (bar.close - pos.fillPrice) : (pos.fillPrice - bar.close)) / pos.fillPrice) * 100;
          if (unrPct < this.cfg.stagnationMinUnrealizedPct) {
            exitReason = 'STAGNATION';
            actualExitPx = bar.close;
          }
        }
      }

      if (exitReason) {
        this._closeOpenPosition(pos, barCloseTs, exitReason, actualExitPx, this.cfg.takerFeeBpsPerSide, exitSlipBps);
      } else {
        remainingOpen.push(pos);
      }
    }
    this.openPositions = remainingOpen;

    // 1C. Resting 15m passive limits: INV8H_REVERSAL & 15m fallbacks for EUPHORIA_S4 / SL48_LIM / FLIPS_INV8H
    const s4ThruFrac = this.cfg.s4QueueClearanceBps / 10_000;
    const sl48ThruFrac = this.cfg.sl48QueueClearanceBps / 10_000;
    const flipsThruFrac = this.cfg.flipsQueueClearanceBps / 10_000;
    const remainingPending = [];
    for (const ord of this.pendingLimits) {
      if (barCloseTs <= ord.placedTs) {
        remainingPending.push(ord);
        continue;
      }
      // If a 1M-Q5 limit is already being driven by 1m bars, don't double-evaluate on 15m
      if ((ord.bucket === 'EUPHORIA_S4' || ord.bucket === 'SL48_LIM' || ord.bucket === 'FLIPS_INV8H') && ord.saw1mFeed) {
        remainingPending.push(ord);
        continue;
      }
      const bar = barsBySymbol.get(ord.symbol);
      ord.barsElapsed += 1;

      const isS4 = ord.bucket === 'EUPHORIA_S4';
      const isSl48 = ord.bucket === 'SL48_LIM';
      const isFlips = ord.bucket === 'FLIPS_INV8H';
      let isFilled = false;
      if (bar) {
        if (isS4) isFilled = bar.high >= ord.limitPrice * (1 + s4ThruFrac);
        else if (isSl48) isFilled = bar.low <= ord.limitPrice * (1 - sl48ThruFrac);
        else if (isFlips) isFilled = bar.low <= ord.limitPrice * (1 - flipsThruFrac);
        else isFilled = bar.low <= ord.limitPrice; // INV8H_REVERSAL
      }

      if (isFilled) {
        if (isS4) {
          const fillPrice = Math.max(bar.open, ord.limitPrice);
          this._finalizeS4LimitFill(ord, barCloseTs, fillPrice, bar, false);
        } else if (isSl48 || isFlips) {
          const fillPrice = Math.min(bar.open, ord.limitPrice);
          this._finalizeLongQ5LimitFill(ord, barCloseTs, fillPrice, bar, false);
        } else {
          const fillPrice = Math.min(bar.open, ord.limitPrice);
          const entryFeeBps = this.cfg.makerFeeBpsPerSide;
          const entrySlipBps = 0;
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
              maxHoldBars: this.cfg.inv8hMaxHoldBars,
              saw1mFeedSinceLast15m: false,
              missedTpTouchOn1m: false
            });
          }
        }
      } else if (ord.barsElapsed >= ord.ttlBars) {
        this.stats.pendingLimitsExpired += 1;
        this._logAudit({
          event: 'LIMIT_TTL_EXPIRED',
          ts: barCloseTs,
          symbol: ord.symbol,
          bucket: ord.bucket,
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
   *   Evaluate candidate signals across all six orthogonal legs, applying:
   *     - Hard `150%` two-sided gross cap (`maxGrossExposureMult`)
   *     - Hard `100%` single-direction net cap (`N100`: `maxNetSideExposureMult`)
   */
  processClosedBarSignals(barCloseTs, btcState, candidates = [], options = {}) {
    const isFlush = this.isBtcFlush(btcState.btc4hRetDecimal, btcState.btc24hRetDecimal);
    const flushMult = this.getFlushSizingMult(btcState.btc4hRetDecimal, btcState.btc24hRetDecimal);
    const orderBookFills = options.orderBookFills || null;
    const qualified = [];

    for (const c of candidates) {
      this.stats.signalsEvaluated += 1;
      let leg = c.leg;
      if (!leg) {
        if (c.code === 'EXTREME_FR_BLEED_S') leg = 'EUPHORIA_S4';
        else if (c.code === 'STRONG_SHORT') leg = 'INV8H_REVERSAL';
        else if (c.code === 'STRONG_LONG') leg = 'SL48_LIM';
        else if (c.code === 'FLIP_SHORT') leg = 'FLIPS_INV8H';
        else if (c.side === 'SQ_BLEED') leg = 'SQ_BLEED';
        else leg = 'FLUSH_L';
      }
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
          ? scoreV10MlLong(c.features, this.model, this.cfg.defaultQ75Threshold)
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
          dir: 'LONG',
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
        const isSqTrap = (c.state === 'SQUEEZE_TRAP') || Boolean(c.isSqueezeTrap);
        const chg24 = Number.isFinite(Number(c.chg24)) ? Number(c.chg24) : Number(c.features?.chg24);
        const btcVsEma30 = Number.isFinite(Number(c.btcVsEma30)) ? Number(c.btcVsEma30) : Number(c.features?.btcVsEma30);
        if (!isSqTrap || !(chg24 < 0) || Boolean(c.isBlockedSL) || !(btcVsEma30 < 0)) continue;

        if (qv24Usd < this.cfg.minSqBleedVolUsd) {
          this.stats.sqVolRejected += 1;
          continue;
        }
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
          dir: 'SHORT',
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
          dir: 'LONG',
          prio: 0,
          sizingMult: this.cfg.inv8hMult,
          rndTie: this.rng()
        });
      } else if (leg === 'EUPHORIA_S4') {
        if (String(c.symbol || '').toUpperCase() === 'BTCUSDT') {
          this.stats.s4BtcRejected += 1;
          continue;
        }
        if (qv24Usd < this.cfg.minS4VolUsd) {
          this.stats.s4VolRejected += 1;
          continue;
        }
        const frBps = Number(c.frBps);
        if (!Number.isFinite(frBps) || frBps < this.cfg.s4MinFundingBps) {
          this.stats.s4FundingRejected += 1;
          continue;
        }
        const ret24hPct = Number(c.ret24hPct);
        if (!Number.isFinite(ret24hPct) || ret24hPct < this.cfg.s4MinRet24hPct) {
          this.stats.s4Ret24Rejected += 1;
          continue;
        }
        const hasStall = Number.isFinite(Number(c.prev3Close))
          ? (Number(c.signalClose) < Number(c.prev3Close))
          : (Number.isFinite(Number(c.prev3RetPct)) ? Number(c.prev3RetPct) < 0 : false);
        if (!hasStall) {
          this.stats.s4StallRejected += 1;
          continue;
        }
        const atr14 = Number.isFinite(Number(c.atr14))
          ? Number(c.atr14)
          : (Number.isFinite(Number(c.atrFrac)) ? Number(c.signalClose) * Number(c.atrFrac) : 0);
        if (!(atr14 > 0)) continue;
        qualified.push({
          ...c,
          leg: 'EUPHORIA_S4',
          dir: 'SHORT',
          prio: 1,
          atr14,
          sizingMult: this.cfg.s4Mult,
          rndTie: this.rng()
        });
      } else if (leg === 'SL48_LIM') {
        if (qv24Usd < this.cfg.minSl48VolUsd) {
          this.stats.sl48VolRejected += 1;
          continue;
        }
        const refPx = Number(c.signalClose);
        const atrFrac = Number.isFinite(Number(c.atrFrac))
          ? Number(c.atrFrac)
          : (Number.isFinite(Number(c.atr14)) && refPx > 0 ? Number(c.atr14) / refPx : 0);
        if (!(refPx > 0) || !(atrFrac > 0)) continue;
        qualified.push({
          ...c,
          leg: 'SL48_LIM',
          dir: 'LONG',
          prio: 1,
          atrFrac,
          sizingMult: this.cfg.sl48Mult,
          rndTie: this.rng()
        });
      } else if (leg === 'FLIPS_INV8H') {
        if (qv24Usd < this.cfg.minFlipsVolUsd) {
          this.stats.flipsVolRejected += 1;
          continue;
        }
        const refPx = Number(c.signalClose);
        const atrFrac = Number.isFinite(Number(c.atrFrac))
          ? Number(c.atrFrac)
          : (Number.isFinite(Number(c.atr14)) && refPx > 0 ? Number(c.atr14) / refPx : 0);
        if (!(refPx > 0) || !(atrFrac > 0)) continue;
        qualified.push({
          ...c,
          leg: 'FLIPS_INV8H',
          dir: 'LONG',
          prio: 1,
          atrFrac,
          sizingMult: this.cfg.flipsMult,
          rndTie: this.rng()
        });
      }
    }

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
      if (
        this.openPositions.some((p) => p.symbol === sig.symbol)
        || this.pendingLimits.some((p) => p.symbol === sig.symbol)
        || this.pendingEx1Orders.some((p) => p.symbol === sig.symbol)
      ) {
        this.stats.symbolOverlapBlocks += 1;
        continue;
      }

      const cdKey = `${sig.symbol}:${sig.leg}`;
      if ((this.symbolCooldowns[cdKey] || 0) > barCloseTs) {
        this.stats.cooldownBlocks += 1;
        continue;
      }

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
      } else if (sig.leg === 'EUPHORIA_S4') {
        this.recentS4Inits = this.recentS4Inits.filter((t) => t > cutoffTs);
        if (this.recentS4Inits.length >= this.cfg.pace2MaxPer4h) {
          this.stats.pace2Blocks += 1;
          continue;
        }
      } else if (sig.leg === 'SL48_LIM') {
        this.recentSl48Inits = this.recentSl48Inits.filter((t) => t > cutoffTs);
        if (this.recentSl48Inits.length >= this.cfg.pace2MaxPer4h) {
          this.stats.pace2Blocks += 1;
          continue;
        }
      } else if (sig.leg === 'FLIPS_INV8H') {
        this.recentFlipsInits = this.recentFlipsInits.filter((t) => t > cutoffTs);
        if (this.recentFlipsInits.length >= this.cfg.pace2MaxPer4h) {
          this.stats.pace2Blocks += 1;
          continue;
        }
      }

      const baseSlot = this.getBaseSlotNotionalUsd();
      let notionalUsd = baseSlot * sig.sizingMult;
      const eq = this.getCurrentEquityUsd();
      const exp = this.getNetDirectionalNotionalUsd();

      // 1. Hard 150% Two-Sided Gross Portfolio Exposure Cap
      const grossHeadroomUsd = Math.max(0, eq * this.cfg.maxGrossExposureMult - exp.grossNotionalUsd);
      if (grossHeadroomUsd <= this.cfg.minOrderNotionalUsd) {
        this.stats.grossCapBlocks += 1;
        continue;
      }
      if (notionalUsd > grossHeadroomUsd) {
        notionalUsd = grossHeadroomUsd;
        this.stats.grossCapTrims += 1;
      }

      // 2. Hard 100% Single-Direction Net Exposure Cap (N100)
      if (this.cfg.maxNetSideExposureMult < this.cfg.maxGrossExposureMult) {
        const curNetSameUsd = sig.dir === 'LONG'
          ? (exp.longNotionalUsd - exp.shortNotionalUsd)
          : (exp.shortNotionalUsd - exp.longNotionalUsd);
        const netHeadroomUsd = Math.max(0, eq * this.cfg.maxNetSideExposureMult - curNetSameUsd);
        if (netHeadroomUsd <= this.cfg.minOrderNotionalUsd) {
          this.stats.netSideCapBlocks += 1;
          this._logAudit({
            event: 'N100_NET_CAP_BLOCK',
            ts: barCloseTs,
            symbol: sig.symbol,
            bucket: sig.leg,
            dir: sig.dir,
            cur_net_same_usd: Number(curNetSameUsd.toFixed(2)),
            max_net_usd: Number((eq * this.cfg.maxNetSideExposureMult).toFixed(2))
          });
          continue;
        }
        if (notionalUsd > netHeadroomUsd) {
          const preTrim = notionalUsd;
          notionalUsd = netHeadroomUsd;
          this.stats.netSideCapTrims += 1;
          this._logAudit({
            event: 'N100_NET_CAP_TRIM',
            ts: barCloseTs,
            symbol: sig.symbol,
            bucket: sig.leg,
            dir: sig.dir,
            orig_notional_usd: Number(preTrim.toFixed(2)),
            final_notional_usd: Number(notionalUsd.toFixed(2))
          });
        }
      }

      if (notionalUsd <= this.cfg.minOrderNotionalUsd) continue;

      if (sig.leg === 'INV8H_REVERSAL') {
        const pb = Math.min(this.cfg.inv8hMaxPullbackPct, Number(sig.atrFrac) * this.cfg.inv8hAtrLimitMult);
        const refPx = Number(sig.signalClose);
        const limitPrice = refPx * (1 - pb);
        this.pendingLimits.push({
          symbol: sig.symbol,
          bucket: 'INV8H_REVERSAL',
          side: 'LONG',
          placedTs: barCloseTs,
          limitPrice,
          rawSl: Number(sig.rawSl),
          tp2D: Number(sig.tp2D || 0),
          notionalUsd,
          sizingMult: sig.sizingMult,
          barsElapsed: 0,
          ttlBars: this.cfg.inv8hLimitTtlBars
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
      } else if (sig.leg === 'EUPHORIA_S4') {
        const refPx = Number(sig.signalClose);
        const limitPrice = refPx + this.cfg.s4AtrLimitMult * sig.atr14;
        this.pendingLimits.push({
          symbol: sig.symbol,
          bucket: 'EUPHORIA_S4',
          side: 'SHORT',
          placedTs: barCloseTs,
          limitPrice,
          notionalUsd,
          sizingMult: sig.sizingMult,
          barsElapsed: 0,
          minsElapsed: 0,
          saw1mFeed: false,
          ttlBars: this.cfg.s4LimitTtlBars
        });
        this.symbolCooldowns[cdKey] = barCloseTs + this.cfg.s4CooldownMs;
        this.recentS4Inits.push(barCloseTs);
        this.stats.pendingLimitsPlaced += 1;
        executed.push({ symbol: sig.symbol, leg: 'EUPHORIA_S4', action: 'PENDING_LIMIT', limitPrice, notionalUsd, sizingMult: sig.sizingMult });
        this._logAudit({
          event: 'PENDING_LIMIT',
          ts: barCloseTs,
          symbol: sig.symbol,
          bucket: 'EUPHORIA_S4',
          limit_price: Number(limitPrice.toFixed(6)),
          queue_clearance_bps: this.cfg.s4QueueClearanceBps,
          fr_bps: Number(sig.frBps),
          ret24h_pct: Number(sig.ret24hPct),
          notional_usd: Number(notionalUsd.toFixed(2)),
          sizing_mult: sig.sizingMult,
          ttl_mins: this.cfg.s4LimitTtlMins
        });
      } else if (sig.leg === 'SL48_LIM' || sig.leg === 'FLIPS_INV8H') {
        const isSl48 = sig.leg === 'SL48_LIM';
        const maxPb = isSl48 ? this.cfg.sl48MaxPullbackPct : this.cfg.flipsMaxPullbackPct;
        const atrMult = isSl48 ? this.cfg.sl48AtrLimitMult : this.cfg.flipsAtrLimitMult;
        const qBps = isSl48 ? this.cfg.sl48QueueClearanceBps : this.cfg.flipsQueueClearanceBps;
        const ttlMins = isSl48 ? this.cfg.sl48LimitTtlMins : this.cfg.flipsLimitTtlMins;
        const ttlBars = isSl48 ? this.cfg.sl48LimitTtlBars : this.cfg.flipsLimitTtlBars;
        const cdMs = isSl48 ? this.cfg.sl48CooldownMs : this.cfg.flipsCooldownMs;

        const pb = Math.min(maxPb, Number(sig.atrFrac) * atrMult);
        const refPx = Number(sig.signalClose);
        const limitPrice = refPx * (1 - pb);
        this.pendingLimits.push({
          symbol: sig.symbol,
          bucket: sig.leg,
          side: 'LONG',
          placedTs: barCloseTs,
          limitPrice,
          notionalUsd,
          sizingMult: sig.sizingMult,
          barsElapsed: 0,
          minsElapsed: 0,
          saw1mFeed: false,
          ttlBars
        });
        this.symbolCooldowns[cdKey] = barCloseTs + cdMs;
        if (isSl48) this.recentSl48Inits.push(barCloseTs);
        else this.recentFlipsInits.push(barCloseTs);
        this.stats.pendingLimitsPlaced += 1;
        executed.push({ symbol: sig.symbol, leg: sig.leg, action: 'PENDING_LIMIT', limitPrice, notionalUsd, sizingMult: sig.sizingMult });
        this._logAudit({
          event: 'PENDING_LIMIT',
          ts: barCloseTs,
          symbol: sig.symbol,
          bucket: sig.leg,
          limit_price: Number(limitPrice.toFixed(6)),
          pullback_pct: Number((pb * 100).toFixed(3)),
          queue_clearance_bps: qBps,
          notional_usd: Number(notionalUsd.toFixed(2)),
          sizing_mult: sig.sizingMult,
          ttl_mins: ttlMins
        });
      } else {
        const isL = sig.leg === 'FLUSH_L';
        const expectedPrice = Number(sig.signalClose);
        const slPct = isL ? this.cfg.flushSlPct : this.cfg.sqBleedSlPct;
        const tpPct = isL ? this.cfg.flushTpPct : this.cfg.sqBleedTpPct;
        const maxHoldBars = isL ? this.cfg.flushMaxHoldBars : this.cfg.sqBleedMaxHoldBars;

        this.symbolCooldowns[cdKey] = barCloseTs + (isL ? this.cfg.flushCooldownMs : this.cfg.sqBleedCooldownMs);
        if (isL) this.recentLongInits.push(barCloseTs);
        else this.recentShortInits.push(barCloseTs);

        if (this.cfg.ex1Enabled) {
          this.pendingEx1Orders.push({
            symbol: sig.symbol,
            side: isL ? 'LONG' : 'SHORT',
            bucket: sig.leg,
            placedTs: barCloseTs,
            limitPrice: expectedPrice,
            slPct,
            tpPct,
            maxHoldBars,
            notionalUsd,
            sizingMult: sig.sizingMult,
            baseSizingMult: sig.baseSizingMult,
            pokerMult: sig.pokerMult ?? 1.0,
            pokerZ: sig.pokerZ ?? 0.0,
            minsElapsed: 0,
            state: 'POST_ONLY_WAITING'
          });
          this.stats.ex1OrdersPlaced += 1;
          executed.push({
            symbol: sig.symbol,
            leg: sig.leg,
            action: 'EX1_POST_ONLY_PLACED',
            limitPrice: expectedPrice,
            notionalUsd,
            sizingMult: sig.sizingMult,
            baseSizingMult: sig.baseSizingMult,
            pokerMult: sig.pokerMult ?? 1.0,
            pokerZ: sig.pokerZ ?? 0.0
          });
          this._logAudit({
            event: 'EX1_POST_ONLY_PLACED',
            ts: barCloseTs,
            symbol: sig.symbol,
            side: isL ? 'LONG' : 'SHORT',
            bucket: sig.leg,
            limit_price: Number(expectedPrice.toFixed(6)),
            queue_clearance_bps: this.cfg.ex1QueueClearanceBps,
            wait_mins: this.cfg.ex1WaitMins,
            notional_usd: Number(notionalUsd.toFixed(2)),
            sizing_mult: Number(sig.sizingMult.toFixed(4)),
            poker_mult: Number((sig.pokerMult ?? 1.0).toFixed(4)),
            poker_z: Number((sig.pokerZ ?? 0.0).toFixed(4))
          });
        } else {
          const ob = orderBookFills instanceof Map ? orderBookFills.get(sig.symbol) : orderBookFills?.[sig.symbol];
          const fillPrice = (ob?.fillPrice && ob.fillPrice > 0)
            ? ob.fillPrice
            : (sig.liveOrderBookFillPrice ?? sig.nextBarOpen ?? expectedPrice);
          const ordStub = {
            symbol: sig.symbol,
            side: isL ? 'LONG' : 'SHORT',
            bucket: sig.leg,
            limitPrice: expectedPrice,
            slPct,
            tpPct,
            maxHoldBars,
            notionalUsd,
            sizingMult: sig.sizingMult,
            pokerMult: sig.pokerMult ?? 1.0,
            pokerZ: sig.pokerZ ?? 0.0
          };
          this._finalizeEx1Fill(ordStub, barCloseTs, fillPrice, false, null);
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
        }
      }

      const occ = this.getTotalOccupiedSlots();
      if (occ > this.stats.maxConcurrentSlotsObserved) this.stats.maxConcurrentSlotsObserved = occ;
      const curEq = this.getCurrentEquityUsd();
      if (curEq > 0) {
        const afterExp = this.getNetDirectionalNotionalUsd();
        const grossPct = Number(((afterExp.grossNotionalUsd / curEq) * 100).toFixed(2));
        const netLPct = Number(((afterExp.netLongUsd / curEq) * 100).toFixed(2));
        const netSPct = Number(((afterExp.netShortUsd / curEq) * 100).toFixed(2));
        if (grossPct > this.stats.maxGrossExposurePctObserved) this.stats.maxGrossExposurePctObserved = grossPct;
        if (netLPct > this.stats.maxNetLongExposurePctObserved) this.stats.maxNetLongExposurePctObserved = netLPct;
        if (netSPct > this.stats.maxNetShortExposurePctObserved) this.stats.maxNetShortExposurePctObserved = netSPct;
      }
    }

    return executed;
  }

  serializeState() {
    return {
      schemaVersion: 'v10-c-unified-1',
      savedAt: new Date().toISOString(),
      engineLabel: this.cfg.engineLabel,
      mode: this.mode,
      LIVE_TRADING: this.LIVE_TRADING,
      startingEquityUsd: this.startingEquityUsd,
      currentEquityUsd: Number(this.getCurrentEquityUsd().toFixed(2)),
      peakEquityUsd: Number(this.peakEquityUsd.toFixed(2)),
      maxDrawdownPct: this.maxDrawdownPct,
      lastProcessedCloseTime: this.lastProcessedCloseTime,
      lastProcessed1mCloseTime: this.lastProcessed1mCloseTime,
      openPositions: this.openPositions.map((p) => ({ ...p })),
      pendingLimits: this.pendingLimits.map((o) => ({ ...o })),
      pendingEx1Orders: this.pendingEx1Orders.map((e) => ({ ...e })),
      closedTrades: this.closedTrades.slice(-250),
      recentLongInits: [...this.recentLongInits],
      recentShortInits: [...this.recentShortInits],
      recentS4Inits: [...this.recentS4Inits],
      recentSl48Inits: [...this.recentSl48Inits],
      recentFlipsInits: [...this.recentFlipsInits],
      symbolCooldowns: { ...this.symbolCooldowns },
      closedFrictionsBps: this.closedFrictionsBps.slice(-100),
      bucketFrictionsBps: {
        FLUSH_L: this.bucketFrictionsBps.FLUSH_L.slice(-50),
        SQ_BLEED: this.bucketFrictionsBps.SQ_BLEED.slice(-50),
        INV8H_REVERSAL: this.bucketFrictionsBps.INV8H_REVERSAL.slice(-50),
        EUPHORIA_S4: this.bucketFrictionsBps.EUPHORIA_S4.slice(-50),
        SL48_LIM: this.bucketFrictionsBps.SL48_LIM.slice(-50),
        FLIPS_INV8H: this.bucketFrictionsBps.FLIPS_INV8H.slice(-50)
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
    this.lastProcessed1mCloseTime = Number(snap.lastProcessed1mCloseTime || 0);
    this.openPositions = Array.isArray(snap.openPositions) ? snap.openPositions.map((p) => ({ ...p })) : [];
    this.pendingLimits = Array.isArray(snap.pendingLimits) ? snap.pendingLimits.map((o) => ({ ...o })) : [];
    this.pendingEx1Orders = Array.isArray(snap.pendingEx1Orders) ? snap.pendingEx1Orders.map((e) => ({ ...e })) : [];
    this.closedTrades = Array.isArray(snap.closedTrades) ? snap.closedTrades.map((t) => ({ ...t })) : [];
    this.recentLongInits = Array.isArray(snap.recentLongInits) ? [...snap.recentLongInits] : [];
    this.recentShortInits = Array.isArray(snap.recentShortInits) ? [...snap.recentShortInits] : [];
    this.recentS4Inits = Array.isArray(snap.recentS4Inits) ? [...snap.recentS4Inits] : [];
    this.recentSl48Inits = Array.isArray(snap.recentSl48Inits) ? [...snap.recentSl48Inits] : [];
    this.recentFlipsInits = Array.isArray(snap.recentFlipsInits) ? [...snap.recentFlipsInits] : [];
    this.symbolCooldowns = snap.symbolCooldowns ? { ...snap.symbolCooldowns } : {};
    this.closedFrictionsBps = Array.isArray(snap.closedFrictionsBps) ? [...snap.closedFrictionsBps] : [];
    this.bucketFrictionsBps = {
      FLUSH_L: [...(snap.bucketFrictionsBps?.FLUSH_L || [])],
      SQ_BLEED: [...(snap.bucketFrictionsBps?.SQ_BLEED || [])],
      INV8H_REVERSAL: [...(snap.bucketFrictionsBps?.INV8H_REVERSAL || [])],
      EUPHORIA_S4: [...(snap.bucketFrictionsBps?.EUPHORIA_S4 || [])],
      SL48_LIM: [...(snap.bucketFrictionsBps?.SL48_LIM || [])],
      FLIPS_INV8H: [...(snap.bucketFrictionsBps?.FLIPS_INV8H || [])]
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
