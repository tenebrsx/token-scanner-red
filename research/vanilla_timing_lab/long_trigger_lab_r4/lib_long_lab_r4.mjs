/**
 * lib_long_lab_r4.mjs — Pure, strictly causal execution-aware primitives for Long Trigger Lab R4.
 * Reuses verified R3 primitives (minute-bucket jitter-deduped funding, contiguous 1m sim,
 * 1x gross portfolio with synchronized 15m adverse-low 15% kill, Bonferroni CIs, L2 LogReg).
 *
 * ZERO side effects, ZERO network calls, ZERO writes.
 */
export {
  CUTOFF_MS, M1, M15, HOUR, DAY,
  r2, r3, r4, pct, mean, std, median, ymOf,
  isExcludedLongSym, makeRng,
  mergeFundingVaults, lastFundingBpsAsOf, verifyAndSumFundingLong,
  computeRollingBeta, liqTierR3, btcRegR3,
  computeFirstHitBarrier, simulateLongContiguous1m, simulateLongPortfolio1x,
  normCdf, bonferroniZ, dayBlockCiAndAdj, removeTop5PctMean,
  fitL2LogRegFold, predictL2LogRegFold, calibrationStats,
  episodeAndLeadStats, matchPoolExactTsLiqReg,
} from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

import {
  CUTOFF_MS, M1, M15,
  r2, r3, r4, mean, std,
  verifyAndSumFundingLong,
} from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

export const R4_TRIAL_COUNTS = {
  round3Prior: 247,
  longR1: 81,
  squeezeR1: 90,
  longR2: 38,
  longR3: 26,
  shortR1ToR5: 104,
  longR4New: 24,
  cumulativeLong: 506,
  cumulativeGlobal: 610,
};

/**
 * Verify strictly closed prev-minute book1m snapshot.
 * Tuple: [mTs, b02, a02, b1, a1, b5, a5, obi02, obi1, obi2, obi5]
 * At entry open execTs, ONLY snapshot with mTs === execTs - M1 (closed strictly before execTs) is allowed!
 */
export function isValidBookTuple(r, expectedTs = null) {
  if (!Array.isArray(r) || r.length < 11) return false;
  const ts = +r[0];
  if (!(ts > 0 && ts < CUTOFF_MS)) return false;
  if (expectedTs != null && ts !== expectedTs) return false;
  const b02 = +r[1], a02 = +r[2], b1 = +r[3], a1 = +r[4], obi02 = +r[7], obi1 = +r[8];
  if (!(b02 + a02 > 0 && b1 + a1 > 0)) return false;
  return Number.isFinite(obi02) && Number.isFinite(obi1);
}

/**
 * Estimate cumulative ±0.2% band market-order impact bounds (NOT resting quote/queue!).
 * Returns { ok, lowerBps: 0, upperBps, sideDepth02Usd, spreadBandProxyBps: null }.
 */
export function estimateBandImpactBps(orderNotionalUsd, bookRowPrevMin, side = 'BUY') {
  if (!isValidBookTuple(bookRowPrevMin)) return { ok: false, reason: 'BLOCKED_NO_BOOK', lowerBps: null, upperBps: null, sideDepth02Usd: null };
  const sideDepth = side === 'BUY' ? +bookRowPrevMin[2] : +bookRowPrevMin[1]; // ask02 for BUY, bid02 for SELL
  if (!(sideDepth > 0)) return { ok: false, reason: 'BLOCKED_EMPTY_BAND02', lowerBps: null, upperBps: null, sideDepth02Usd: 0 };
  const frac = Math.min(1, Math.max(0, orderNotionalUsd / sideDepth));
  return { ok: true, reason: null, lowerBps: 0, upperBps: r3(20 * frac), sideDepth02Usd: Math.round(sideDepth) };
}

/**
 * Passive limit-entry theoretical bounds ONLY — EXPLICITLY BLOCKED FOR LIVE/QUEUE CLAIMS!
 * Never treats candle-touch as guaranteed fill without queue/trades data.
 *   - lowerBound (pessimistic): fills iff next 1..waitMin strictly trades THROUGH by >= 5 bps (l <= limit * 0.9995)
 *   - upperBound (optimistic):  fills iff next 1..waitMin touches (l <= limit)
 * Maker fee: 0.02% entry; 0.02% exit if TP limit, 0.20% exit if SL/TIME taker (+ 2% SL overshoot).
 * Unfilled = { status: 'UNFILLED_EQUAL_OPP_ZERO', netPct: 0, dirNetPct: 0 }.
 */
export function simPassiveLimitBound(execTs, m1Get, fundingList, opts = {}) {
  const {
    boundMode = 'LOWER_TRADE_THROUGH', // or 'UPPER_TOUCH_DIAG'
    dipFrac = 0.001, // 10 bps below execTs open
    throughFrac = 0.0005, // 5 bps extra trade-through for pessimistic bound
    waitMin = 15,
    maxHoldMin = 1440,
    slFrac = 0.08,
    tpFrac = 0.16,
    makerSideFeePct = 0.02,
    takerSideFeePct = 0.20,
    slOvershootFrac = 0.02,
  } = opts;
  const e0 = m1Get(execTs);
  if (!e0 || !(e0[0] > 0)) return { status: 'CENSORED_NO_ENTRY_1M', netPct: null, dirNetPct: null };
  const limitPx = e0[0] * (1 - dipFrac);
  const triggerPx = boundMode === 'LOWER_TRADE_THROUGH' ? limitPx * (1 - throughFrac) : limitPx;
  let fillTs = null;
  for (let w = 0; w < waitMin; w++) {
    const wts = execTs + w * M1;
    if (wts >= CUTOFF_MS) return { status: 'CENSORED_CUTOFF', netPct: null, dirNetPct: null };
    const wb = m1Get(wts);
    if (!wb || !(wb[0] > 0 && wb[3] > 0)) return { status: 'CENSORED_GAP_1M', netPct: null, dirNetPct: null };
    if (wb[2] <= triggerPx) { fillTs = wts + M1; break; } // fill assumed available after bar completes
  }
  if (fillTs == null) {
    return { status: 'UNFILLED_EQUAL_OPP_ZERO', blockTag: 'PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA', netPct: 0, dirNetPct: 0, filled: false };
  }
  const stopPx = limitPx * (1 - slFrac);
  const tpPx = tpFrac != null ? limitPx * (1 + tpFrac) : null;
  let exitReason = 'TIME', exitPx = limitPx, slRefPx = null, exitTs = fillTs + maxHoldMin * M1;
  for (let m = 0; m < maxHoldMin; m++) {
    const mts = fillTs + m * M1;
    if (mts >= CUTOFF_MS) return { status: 'CENSORED_CUTOFF', netPct: null, dirNetPct: null };
    const b = m1Get(mts);
    if (!b || !(b[0] > 0 && b[3] > 0)) return { status: 'CENSORED_GAP_1M', netPct: null, dirNetPct: null };
    const [o, h, l, c] = b;
    if (o <= stopPx) { slRefPx = o; exitPx = o * (1 - slOvershootFrac); exitReason = 'SL_GAP'; exitTs = mts; break; }
    if (l <= stopPx) { slRefPx = stopPx; exitPx = stopPx * (1 - slOvershootFrac); exitReason = 'SL'; exitTs = mts + M1; break; }
    if (tpPx != null && h >= tpPx) { exitPx = tpPx; exitReason = o >= tpPx ? 'TP_GAP' : 'TP'; exitTs = o >= tpPx ? mts : mts + M1; break; }
    if (m === maxHoldMin - 1) { exitPx = c; exitReason = 'TIME'; exitTs = mts + M1; }
  }
  const fchk = verifyAndSumFundingLong(fundingList, fillTs, exitTs);
  if (!fchk.verified) return { status: 'BLOCKED_UNVERIFIED_FUNDING', netPct: null, dirNetPct: null };
  const isTp = exitReason === 'TP' || exitReason === 'TP_GAP';
  const rtFeePct = makerSideFeePct + (isTp ? makerSideFeePct : takerSideFeePct);
  const priceRetPct = ((exitPx - limitPx) / limitPx) * 100;
  const slSlipPct = slRefPx != null ? ((exitPx - slRefPx) / limitPx) * 100 : 0;
  const dirNetPct = priceRetPct - rtFeePct;
  return {
    status: 'FILLED_BOUND_DIAG',
    blockTag: 'PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA',
    filled: true,
    fillTs,
    exitTs,
    exitReason,
    entryPx: limitPx,
    exitPx,
    priceNoSlipPct: priceRetPct - slSlipPct,
    slSlipPct,
    feePct: -rtFeePct,
    fundingPct: fchk.fundPct,
    dirNetPct,
    netPct: dirNetPct + fchk.fundPct,
  };
}

/**
 * Train-only robust Huber-Ridge regression (ZERO test-set peeking!).
 * Standardizes strictly on train mean/std (clipped [-4,4]), selects topK features by |Pearson corr(z, y)|,
 * fits L2-regularized Huber loss via deterministic full-batch GD, and computes train-frozen 90th-pct cut.
 */
export function fitHuberRidgeFold(trainRows, featNames, { topK = 6, lambda = 25.0, delta = 4.0, lr = 0.05, iters = 300 } = {}) {
  const n = trainRows.length;
  const d = featNames.length;
  const means = new Array(d).fill(0), stds = new Array(d).fill(1);
  for (let j = 0; j < d; j++) {
    let s = 0; for (let i = 0; i < n; i++) s += trainRows[i].x[j];
    means[j] = s / n;
    let v = 0; for (let i = 0; i < n; i++) v += (trainRows[i].x[j] - means[j]) ** 2;
    stds[j] = Math.sqrt(v / Math.max(1, n - 1));
  }
  const ys = trainRows.map((r) => r.y);
  const ySorted = [...ys].sort((a, b) => a - b);
  const yMed = ySorted[ySorted.length >> 1];
  const yMean = mean(ys);
  // Outlier-robust target clipping strictly inside train feature selection (consistent with Huber delta!)
  const ySel = ys.map((y) => Math.max(yMed - 2 * delta, Math.min(yMed + 2 * delta, y)));
  const ySelMean = mean(ySel);
  const yVar = ySel.reduce((s, y) => s + (y - ySelMean) ** 2, 0);
  const corrs = [];
  for (let j = 0; j < d; j++) {
    if (!(stds[j] > 1e-10) || !(yVar > 1e-10)) { corrs.push({ j, ac: 0, c: 0 }); continue; }
    let num = 0, xVar = 0;
    for (let i = 0; i < n; i++) {
      const zx = Math.max(-4, Math.min(4, (trainRows[i].x[j] - means[j]) / stds[j]));
      num += zx * (ySel[i] - ySelMean);
      xVar += zx * zx;
    }
    const c = xVar > 1e-10 ? num / Math.sqrt(xVar * yVar) : 0;
    corrs.push({ j, ac: Math.abs(c), c });
  }
  const selected = corrs.sort((a, b) => (b.ac - a.ac) || (a.j - b.j)).slice(0, Math.min(topK, d));
  const selIdx = selected.map((s) => s.j);
  const selNames = selIdx.map((j) => featNames[j]);
  const selMeans = selIdx.map((j) => means[j]);
  const selStds = selIdx.map((j) => (stds[j] > 1e-10 ? stds[j] : 1));

  const m = selIdx.length;
  const X = trainRows.map((r) => selIdx.map((j, k) => Math.max(-4, Math.min(4, (r.x[j] - selMeans[k]) / selStds[k]))));
  const w = new Array(m).fill(0);
  let b = yMean;
  for (let it = 0; it < iters; it++) {
    const gw = new Array(m).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      let pred = b;
      const xi = X[i];
      for (let k = 0; k < m; k++) pred += w[k] * xi[k];
      const err = pred - ys[i];
      const grad = Math.abs(err) <= delta ? err : delta * Math.sign(err);
      gb += grad;
      for (let k = 0; k < m; k++) gw[k] += grad * xi[k];
    }
    b -= lr * (gb / n);
    for (let k = 0; k < m; k++) w[k] -= lr * ((gw[k] + lambda * w[k]) / n);
  }
  const model = { selIdx, selNames, selMeans, selStds, w, b, trainCorrs: Object.fromEntries(selected.map((s) => [featNames[s.j], r4(s.c)])) };
  const trPreds = trainRows.map((r) => predictLinearFold(model, r.x)).sort((a, c) => a - c);
  model.trainTop10Cut = trPreds[Math.floor((trPreds.length - 1) * 0.90)];
  return model;
}

export function predictLinearFold(model, x) {
  let pred = model.b;
  for (let k = 0; k < model.selIdx.length; k++) {
    const j = model.selIdx[k];
    const zx = Math.max(-4, Math.min(4, (x[j] - model.selMeans[k]) / model.selStds[k]));
    pred += model.w[k] * zx;
  }
  return pred;
}

/** Spearman rank correlation & 5-quantile monotonicity diagnostic for continuous expectancy scores. */
export function regressionDiagnostics(preds, ys) {
  const n = preds.length;
  if (n < 5) return { n, mae: null, rmse: null, pearson: null, spearman: null, quantiles: [] };
  let ae = 0, se = 0;
  for (let i = 0; i < n; i++) { const e = preds[i] - ys[i]; ae += Math.abs(e); se += e * e; }
  const mp = mean(preds), my = mean(ys);
  let num = 0, dp = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = preds[i] - mp, c = ys[i] - my; num += a * c; dp += a * a; dy += c * c; }
  const pearson = dp > 0 && dy > 0 ? r4(num / Math.sqrt(dp * dy)) : 0;

  // Spearman ranks
  const rankArr = (arr) => {
    const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const rk = new Float64Array(arr.length);
    for (let i = 0; i < idx.length; ) {
      let j = i;
      while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
      const ar = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) rk[idx[k][1]] = ar;
      i = j + 1;
    }
    return rk;
  };
  const rp = rankArr(preds), ry = rankArr(ys);
  const mrp = (n + 1) / 2;
  let sn = 0, sp = 0, sy = 0;
  for (let i = 0; i < n; i++) { const a = rp[i] - mrp, c = ry[i] - mrp; sn += a * c; sp += a * a; sy += c * c; }
  const spearman = sp > 0 && sy > 0 ? r4(sn / Math.sqrt(sp * sy)) : 0;

  const ord = preds.map((p, i) => [p, ys[i]]).sort((a, b) => a[0] - b[0]);
  const quantiles = [];
  for (let q = 0; q < 5; q++) {
    const s = Math.floor((q * n) / 5), e = Math.floor(((q + 1) * n) / 5);
    const sub = ord.slice(s, e);
    quantiles.push({ q: q + 1, n: sub.length, meanPred: r3(mean(sub.map((z) => z[0]))), meanActual: r3(mean(sub.map((z) => z[1]))) });
  }
  return { n, mae: r3(ae / n), rmse: r3(Math.sqrt(se / n)), pearson, spearman, quantiles };
}

/** Train-only z-scaler helper for zero-fit simple cost-adjusted score. */
export function fitTrainZScaler(trainRows, featIdx) {
  const means = {}, stds = {};
  for (const j of featIdx) {
    const vals = trainRows.map((r) => r.x[j]);
    means[j] = mean(vals);
    const sd = std(vals);
    stds[j] = sd > 1e-10 ? sd : 1;
  }
  return { means, stds };
}
export function zClip(val, m, s) {
  return Math.max(-4, Math.min(4, (val - m) / s));
}
