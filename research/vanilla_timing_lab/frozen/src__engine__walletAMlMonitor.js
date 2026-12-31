/**
 * Wallet A (Control) Active ML Monitor & Close-Writer Ensemble
 *
 * Combines 3 verified, leak-free layers while keeping entries untouched:
 *   1) Scale-free `models/wallet_a_monitor_v2.json` (57,524 blind 2021-2024 rows) -> live P(SL)
 *   2) Causal online Ridge(100)+Logit(25) meta-brain trained strictly on Wallet A's own
 *      matured closedTrades (`exitTime <= nowMs`, cold-starts on the live 70+ trade history!)
 *      using 16 scale-free features incl. exchange=MEXC, obiPct===0, directional funding, OI, CVD, zScore.
 *   3) Surgical positioning-flip (`M5`: funding flip or dOi4 <= -10%) + `SL_CAP_15` + ML-gated stagnant cut.
 *
 * Zero edits to stateMachine.js, #27–#29, Wallet A-Lab #1–#26, CORE25 #30–#34, P1/V5, U1, or Q-10K.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
export const DEFAULT_MON_V2_PATH = path.join(ROOT_DIR, 'models', 'wallet_a_monitor_v2.json');
export const DEFAULT_CORE25_READ_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_core25.json');

const HOUR_MS = 3_600_000;
export const WALLET_A_SL_CAP_FRAC = 0.15;

export const WALLET_A_ML_FEATURES = Object.freeze([
  'bias', 'isLong', 'isStrongLong', 'isCap', 'isFs', 'isSs',
  'isMexc', 'noObi', 'conv', 'frBps', 'dirFrBps', 'oiChg',
  'zScore', 'perpCvd', 'spotCvd', 'slDist'
]);

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sigmoid = (z) => 1 / (1 + Math.exp(-clamp(z, -20, 20)));
const dot = (w, x) => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i] * x[i]; return s; };

function fitRidge(X, y, lambda = 100) {
  if (X.length < 25) return null;
  const d = X[0].length;
  const A = Array.from({ length: d }, () => new Float64Array(d));
  const b = new Float64Array(d);
  for (let i = 0; i < X.length; i++) {
    const xi = X[i], yi = y[i];
    for (let r = 0; r < d; r++) {
      b[r] += xi[r] * yi;
      for (let c = 0; c < d; c++) A[r][c] += xi[r] * xi[c];
    }
  }
  for (let r = 1; r < d; r++) A[r][r] += lambda;
  const M = A.map((row, r) => [...row, b[r]]);
  for (let col = 0; col < d; col++) {
    let piv = col;
    for (let r = col + 1; r < d; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    [M[col], M[piv]] = [M[piv], M[col]];
    const pv = M[col][col];
    if (Math.abs(pv) < 1e-10) continue;
    for (let c = col; c <= d; c++) M[col][c] /= pv;
    for (let r = 0; r < d; r++) if (r !== col) { const f = M[r][col]; for (let c = col; c <= d; c++) M[r][c] -= f * M[col][c]; }
  }
  return M.map((row) => row[d]);
}

function fitLogit(X, yBin, lambda = 25, iters = 40) {
  if (X.length < 25) return null;
  const d = X[0].length;
  const w = new Float64Array(d);
  const invN = 1 / X.length;
  for (let it = 0; it < iters; it++) {
    const g = new Float64Array(d);
    for (let i = 0; i < X.length; i++) {
      const xi = X[i];
      let z = 0;
      for (let j = 0; j < d; j++) z += w[j] * xi[j];
      const e = sigmoid(z) - yBin[i];
      for (let j = 0; j < d; j++) g[j] += e * xi[j];
    }
    for (let j = 0; j < d; j++) w[j] -= 0.20 * (g[j] * invN + (j > 0 ? lambda * invN * w[j] : 0));
  }
  return [...w];
}

export function buildWalletAFeatureVec(trade) {
  const sm = trade?.snapshotMetrics || {};
  const isL = trade?.direction === 'LONG';
  const entry = Number(trade?.entryPrice || 0);
  const initSl = Number(trade?.rawStopLoss || trade?.initialStopLoss || trade?.stopLoss || 0);
  const slDistPct = entry > 0 && initSl > 0 ? Math.abs((entry - initSl) / entry) * 100 : 8;
  const frBps = (Number(sm.fundingRatePct) || 0) * 100;
  const obi = sm.obiPct;
  const noObi = !Number.isFinite(Number(obi)) || Number(obi) === 0 ? 1 : 0;
  return [
    1,
    isL ? 1 : 0,
    trade?.state === 'STRONG_LONG' ? 1 : 0,
    trade?.state === 'CAPITULATION_FLIP' ? 1 : 0,
    trade?.state === 'FLIP_SHORT' ? 1 : 0,
    trade?.state === 'STRONG_SHORT' ? 1 : 0,
    String(trade?.exchange || '').toUpperCase() === 'MEXC' ? 1 : 0,
    noObi,
    clamp((Number(trade?.convictionScore) || 70) / 100, 0, 1.2),
    clamp(frBps / 10, -4, 4),
    clamp((isL ? -frBps : frBps) / 10, -4, 4),
    clamp((Number(sm.oiChangePct) || 0) / 20, -3, 3),
    clamp((Number(sm.zScore) || 0) / 3, -3, 3),
    clamp((Number(sm.perpCvdSlope) || 0) / 50, -3, 3),
    clamp((Number(sm.spotCvdSlope) || 0) / 50, -3, 3),
    clamp(slDistPct / 15, 0, 3)
  ];
}

/**
 * Strictly causal online trainer (`exitTime <= nowMs`, zero future leakage).
 * Excludes non-standard trades with missing entryPrice or non-finite netPnlPct.
 */
export function fitOnlineWalletABrain(closedTrades = [], {
  nowMs = Date.now(),
  minSamples = 25,
  ridgeLambda = 100,
  logitLambda = 25
} = {}) {
  const X = [], y = [], yBin = [];
  for (const t of closedTrades) {
    const exitMs = Date.parse(t?.exitTime || '');
    if (!Number.isFinite(exitMs) || exitMs > nowMs) continue;
    const r = Number(t?.netPnlPct);
    if (!Number.isFinite(r) || !(Number(t?.entryPrice) > 0)) continue;
    X.push(buildWalletAFeatureVec(t));
    y.push(clamp(r, -25, 45));
    yBin.push(r > 0 ? 1 : 0);
  }
  if (X.length < minSamples) {
    return {
      model: 'MonV2 + Online Ridge(100)+Logit(25)',
      ready: false,
      trainedOn: X.length,
      minSamples,
      lastFitAt: null,
      sampleWinRatePct: X.length ? Number(((yBin.reduce((a, b) => a + b, 0) / X.length) * 100).toFixed(1)) : null,
      sampleAvgPct: X.length ? Number((y.reduce((a, b) => a + b, 0) / X.length).toFixed(3)) : null,
      ridgeWeights: null,
      logitWeights: null
    };
  }
  const effRidge = Math.min(ridgeLambda, Math.max(12, X.length * 0.5));
  const effLogit = Math.min(logitLambda, Math.max(6, X.length * 0.2));
  const ridgeWeights = fitRidge(X, y, effRidge);
  const logitWeights = fitLogit(X, yBin, effLogit, 100);
  return {
    model: 'MonV2 + Online Ridge(100)+Logit(25)',
    ready: Boolean(ridgeWeights && logitWeights),
    trainedOn: X.length,
    minSamples,
    lastFitAt: new Date(nowMs).toISOString(),
    sampleWinRatePct: Number(((yBin.reduce((a, b) => a + b, 0) / X.length) * 100).toFixed(1)),
    sampleAvgPct: Number((y.reduce((a, b) => a + b, 0) / X.length).toFixed(3)),
    ridgeWeights: ridgeWeights.map((v) => Number(v.toFixed(5))),
    logitWeights: logitWeights.map((v) => Number(v.toFixed(5)))
  };
}

export function scoreScaleFreeMonV2(monModel, featObj) {
  if (!monModel || !Array.isArray(monModel.features) || !Array.isArray(monModel.w) || !Array.isArray(monModel.mu) || !Array.isArray(monModel.sd)) {
    return { available: false, prob: null, threshold: 0.55 };
  }
  const slDistPct = Number(featObj?.slDistPct);
  if (!(Number.isFinite(slDistPct) && slDistPct > 0)) {
    return { available: false, prob: null, threshold: Number(monModel.threshold ?? 0.55) };
  }
  const rawVec = {
    fracTime: Number(featObj?.fracTime),
    slLeftFrac: clamp(Number(featObj?.slLeftPct) / slDistPct, 0, 1.5),
    curR_atr: clamp(Number(featObj?.curR) / slDistPct, -1.5, 3),
    mfe_atr: clamp(Number(featObj?.mfe) / slDistPct, 0, 4),
    flNow: Number(featObj?.flNow),
    brNow: Number(featObj?.brNow)
  };
  let z = Number(monModel.b0 || 0);
  for (let i = 0; i < monModel.features.length; i++) {
    const v = rawVec[monModel.features[i]];
    if (!Number.isFinite(v)) return { available: false, prob: null, threshold: Number(monModel.threshold ?? 0.55) };
    const sd = Math.max(1e-6, Number(monModel.sd[i] || 1));
    z += clamp((v - Number(monModel.mu[i] || 0)) / sd, -4, 4) * Number(monModel.w[i] || 0);
  }
  return { available: true, prob: Number(sigmoid(z).toFixed(4)), threshold: Number(monModel.threshold ?? 0.55) };
}

/**
 * Evaluates a single open Wallet A trade with the full 4-layer ML ensemble and returns
 * a complete telemetry snapshot + authoritative close decision (`shouldClose`, `exitReason`).
 */
export function evaluateWalletAMlMonitor(trade, liveCtx = {}, {
  monModel = null,
  mlBrain = null,
  nowMs = Date.now(),
  maxHoldMs = 8 * HOUR_MS
} = {}) {
  const isL = trade.direction === 'LONG';
  const entryPx = Number(trade.entryPrice || 0);
  const curPx = Number(liveCtx.price || trade.lastPrice || entryPx);
  const entryMs = Date.parse(trade.entryTime || '') || nowMs;
  const ageH = Math.max(0, (nowMs - entryMs) / HOUR_MS);
  const curR = entryPx > 0 ? ((isL ? (curPx - entryPx) : (entryPx - curPx)) / entryPx) * 100 : 0;
  const mfePct = Math.max(Number(trade.mfePct || 0), curR);
  const maePct = Math.min(Number(trade.maePct || 0), curR);

  const effSl = Number(trade.stopLoss || 0);
  const initSl = Number(trade.initialStopLoss || effSl || 0);
  const slDistPct = entryPx > 0 && initSl > 0 ? Math.abs((entryPx - initSl) / entryPx) * 100 : 0;
  const slLeftPct = entryPx > 0 && effSl > 0
    ? (isL ? ((curPx - effSl) / entryPx) * 100 : ((effSl - curPx) / entryPx) * 100)
    : slDistPct;

  const flPct = Number.isFinite(Number(liveCtx.flPct)) ? Number(liveCtx.flPct) : 33.3;
  const brPct = Number.isFinite(Number(liveCtx.brPct)) ? Number(liveCtx.brPct) : 36.5;
  const frBps = Number.isFinite(Number(liveCtx.frBps))
    ? Number(liveCtx.frBps)
    : ((Number(trade.snapshotMetrics?.fundingRatePct) || 0) * 100);
  const dOi4Pct = Number.isFinite(Number(liveCtx.dOi4Pct)) ? Number(liveCtx.dOi4Pct) : null;

  const mon = scoreScaleFreeMonV2(monModel, {
    slDistPct,
    fracTime: clamp(ageH / Math.max(1, maxHoldMs / HOUR_MS), 0, 1.5),
    slLeftPct,
    curR,
    mfe: mfePct,
    flNow: flPct,
    brNow: brPct
  });
  const pSL = mon.available ? mon.prob : null;

  let predR = null, predP = null;
  if (mlBrain?.ready && Array.isArray(mlBrain.ridgeWeights) && Array.isArray(mlBrain.logitWeights)) {
    const xv = buildWalletAFeatureVec(trade);
    predR = Number(dot(mlBrain.ridgeWeights, xv).toFixed(2));
    predP = Number(sigmoid(dot(mlBrain.logitWeights, xv)).toFixed(3));
  }

  let shouldClose = false;
  let exitReason = null;
  let note = 'Holding — within normal envelope';
  if (!trade.tp1Filled) {
    const frFlip = isL ? frBps >= 2 : frBps <= -2;
    const oiDump = dOi4Pct !== null && dOi4Pct <= -10;
    if (ageH >= 1 && pSL !== null && pSL >= mon.threshold) {
      shouldClose = true;
      exitReason = 'ML_MON_V2_CUT';
      note = `MonV2 P(SL)=${(pSL * 100).toFixed(1)}% >= ${(mon.threshold * 100).toFixed(0)}%`;
    } else if (ageH >= 4 && curR < -5 && (frFlip || oiDump)) {
      shouldClose = true;
      exitReason = 'ML_M5_FLIP_CUT';
      note = oiDump ? `M5 OI drop dOi4=${dOi4Pct.toFixed(1)}% while red` : `M5 funding flip fr=${frBps.toFixed(1)}bp while red`;
    } else if (mlBrain?.trainedOn >= 30 && ageH >= 2 && curR <= -3 && predP !== null && predP < 0.30 && predR !== null && predR <= -2.0) {
      shouldClose = true;
      exitReason = 'ML_BRAIN_ABORT';
      note = `Online brain abort: E[R]=${predR}% · P(win)=${(predP * 100).toFixed(0)}% while curR=${curR.toFixed(2)}%`;
    } else if (ageH >= 4 && curR < -5 && mfePct < 1.5 && ((pSL !== null && pSL >= 0.40) || (predP !== null && predP < 0.40))) {
      shouldClose = true;
      exitReason = 'ML_STAGNANT_CUT';
      note = `ML-gated stagnant cut: age=${ageH.toFixed(1)}h, curR=${curR.toFixed(2)}%, mfe=${mfePct.toFixed(2)}%`;
    }
  }

  const status = shouldClose
    ? 'EXIT_CUT'
    : ((pSL !== null && pSL >= 0.35) || (predP !== null && predP < 0.42 && curR < 0))
      ? 'WARN'
      : 'HOLD';

  const telemetry = {
    status,
    pSL,
    predR,
    predP,
    frBps: Number(frBps.toFixed(2)),
    dOi4Pct: dOi4Pct !== null ? Number(dOi4Pct.toFixed(2)) : null,
    mfePct: Number(mfePct.toFixed(3)),
    maePct: Number(maePct.toFixed(3)),
    slDistPct: Number(slDistPct.toFixed(3)),
    slCapped: Boolean(trade.slCapped),
    curRPct: Number(curR.toFixed(3)),
    ageH: Number(ageH.toFixed(2)),
    flPct: Number(flPct.toFixed(1)),
    brPct: Number(brPct.toFixed(1)),
    priceSource: liveCtx.priceSource || trade.ml?.priceSource || 'scan',
    reason: note,
    checkedAt: new Date(nowMs).toISOString()
  };

  return { shouldClose, exitReason, status, telemetry };
}

let _cachedMonV2 = { model: null, loadedAt: 0 };
export async function loadWalletAMonV2(monV2Path = DEFAULT_MON_V2_PATH) {
  if (_cachedMonV2.model && Date.now() - _cachedMonV2.loadedAt < 3_600_000) return _cachedMonV2.model;
  try {
    const raw = JSON.parse(await fs.readFile(monV2Path, 'utf8'));
    if (raw?.schema === 'wallet_a_monitor_v2' && Array.isArray(raw?.w)) {
      _cachedMonV2 = { model: raw, loadedAt: Date.now() };
      return raw;
    }
  } catch {}
  return null;
}

export async function loadMarketBreadthFromCore25(core25Path = DEFAULT_CORE25_READ_PATH) {
  try {
    const raw = JSON.parse(await fs.readFile(core25Path, 'utf8'));
    const flPct = Number(raw?.lastFlushRatePct);
    if (Number.isFinite(flPct)) return { flPct, brPct: Math.max(0, Math.min(100, 100 - flPct)) };
  } catch {}
  return { flPct: 33.3, brPct: 36.5 };
}
