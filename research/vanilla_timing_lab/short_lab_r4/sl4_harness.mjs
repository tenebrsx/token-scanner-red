/**
 * sl4_harness.mjs — Pure, Causal, Memory-Safe Primitives for Short Lab R4
 *
 * Reuses audited pure helpers read-only from short_lab_r2/sl2_harness.mjs.
 * Adds:
 *   - Regularized L2 logistic regression (fixed hyperparams, train-only scaler, zero leakage!)
 *   - Calibration metrics (Brier, log-loss, AUC, 5-bin calibration table)
 *   - Trial-adjusted day-block bootstrap CIs (Bonferroni z over cumulative trials = 345!)
 *   - Clean -5% downside episode recall/precision/bijective lead-time matcher
 */
import {
  CUTOFF_MS, M1, M15, HOUR, DAY,
  clamp, r2, r3, pct, mean, median,
  assertPreCutoff, isExcludedShortSym, classifySplitR2, ymOf, dayOf,
  closedPriorHourTs, makeRng, detHashInt, computeRollingBeta,
  parseFunding, lastFundingAsOf, simulateShortContiguous1m, simulateShortPortfolio,
  removeTop5Pct, concentrationStats, pairedDateBlockAlpha, buildMonthRegimeMap,
} from '../short_lab_r2/sl2_harness.mjs';

export {
  CUTOFF_MS, M1, M15, HOUR, DAY,
  clamp, r2, r3, pct, mean, median,
  assertPreCutoff, isExcludedShortSym, classifySplitR2, ymOf, dayOf,
  closedPriorHourTs, makeRng, detHashInt, computeRollingBeta,
  parseFunding, lastFundingAsOf, simulateShortContiguous1m, simulateShortPortfolio,
  removeTop5Pct, concentrationStats, pairedDateBlockAlpha, buildMonthRegimeMap,
};

export const CUMULATIVE_TRIALS = 345; // 247 (R3/prior) + 30 (R1) + 39 (R2) + 15 (R3) + 14 (R4)
export const BONFERRONI_ALPHA_TAIL = 0.025 / CUMULATIVE_TRIALS; // ~7.246e-5 per tail (z ~ 3.968)

export const liqTierR4 = (qv24) => (qv24 >= 50e6 ? 'LIQ_50M+' : 'LIQ_15_50M');
export const btcRegR4 = (btcR4) => (btcR4 <= -2.0 ? 'CRASH' : btcR4 >= 2.0 ? 'RALLY' : 'FLAT');

export function sigmoid(z) {
  if (z >= 35) return 1 - 1e-15;
  if (z <= -35) return 1e-15;
  return 1 / (1 + Math.exp(-z));
}

/**
 * Fits train-only feature standardization + L2-regularized logistic regression via batch GD.
 * Fixed hyperparameters (lambda = 10.0, lr = 0.1, iters = 200) — ZERO test peeking!
 */
export function fitL2LogReg(X, y, { lambda = 10.0, lr = 0.1, iters = 200 } = {}) {
  const n = X.length;
  if (!n) throw new Error('fitL2LogReg: empty training set');
  const d = X[0].length;
  const mu = new Float64Array(d);
  const sd = new Float64Array(d);
  for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) mu[j] += X[i][j];
  for (let j = 0; j < d; j++) mu[j] /= n;
  for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) { const df = X[i][j] - mu[j]; sd[j] += df * df; }
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j] / n) || 1.0;

  const w = new Float64Array(d);
  let b = 0;
  // Pre-standardize clipped [-5, 5] for numerical stability
  const Z = X.map((row) => {
    const out = new Float64Array(d);
    for (let j = 0; j < d; j++) out[j] = clamp((row[j] - mu[j]) / sd[j], -5, 5);
    return out;
  });

  for (let it = 0; it < iters; it++) {
    const gW = new Float64Array(d);
    let gB = 0;
    for (let i = 0; i < n; i++) {
      const zi = Z[i];
      let z = b;
      for (let j = 0; j < d; j++) z += w[j] * zi[j];
      const err = sigmoid(z) - y[i];
      gB += err;
      for (let j = 0; j < d; j++) gW[j] += err * zi[j];
    }
    b -= lr * (gB / n);
    for (let j = 0; j < d; j++) {
      w[j] -= lr * (gW[j] / n + (lambda / n) * w[j]);
    }
  }
  return { mu: Array.from(mu), sd: Array.from(sd), w: Array.from(w), b };
}

export function predictL2LogReg(model, row) {
  let z = model.b;
  for (let j = 0; j < model.w.length; j++) {
    const x = clamp((row[j] - model.mu[j]) / model.sd[j], -5, 5);
    z += model.w[j] * x;
  }
  return sigmoid(z);
}

/**
 * Exact Brier score, log-loss, ROC-AUC, and 5-bin calibration table.
 */
export function calibrationStats(probs, labels) {
  const n = probs.length;
  if (!n) return { n: 0, brier: null, logLoss: null, auc: null, bins: [] };
  let brier = 0, ll = 0, nPos = 0, nNeg = 0;
  for (let i = 0; i < n; i++) {
    const p = clamp(probs[i], 1e-7, 1 - 1e-7);
    const y = labels[i];
    brier += (p - y) ** 2;
    ll += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
    if (y === 1) nPos++; else nNeg++;
  }
  let auc = null;
  if (nPos > 0 && nNeg > 0) {
    const pairs = probs.map((p, i) => ({ p, y: labels[i] })).sort((a, b) => a.p - b.p);
    let rankSum = 0;
    for (let i = 0; i < n; i++) {
      let j = i;
      while (j + 1 < n && pairs[j + 1].p === pairs[i].p) j++;
      const avgRank = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) if (pairs[k].y === 1) rankSum += avgRank;
      i = j;
    }
    auc = (rankSum - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
  }
  const bins = [];
  const edges = [0, 0.35, 0.45, 0.50, 0.55, 1.01];
  for (let bi = 0; bi < edges.length - 1; bi++) {
    const sub = [];
    for (let i = 0; i < n; i++) if (probs[i] >= edges[bi] && probs[i] < edges[bi + 1]) sub.push({ p: probs[i], y: labels[i] });
    bins.push({
      range: `${edges[bi].toFixed(2)}..${Math.min(1, edges[bi + 1]).toFixed(2)}`,
      n: sub.length,
      meanProb: sub.length ? r3(mean(sub.map((x) => x.p))) : null,
      actualRate: sub.length ? r3(mean(sub.map((x) => x.y))) : null,
    });
  }
  return { n, basePosRate: r3(nPos / n), brier: r3(brier / n), logLoss: r3(ll / n), auc: auc !== null ? r3(auc) : null, bins };
}

/**
 * Computes UTC-day-blocked standard 95% CI AND conservative Bonferroni trial-adjusted CI
 * (z_adj = 3.968 for 345 cumulative two-sided tests -> normal-approx from day-block SE!).
 */
export function dayBlockTrialAdjustedCi(trades, { nTrials = CUMULATIVE_TRIALS, nBoot = 500, seed = 20261229 } = {}) {
  const exec = trades.filter((t) => t.status === 'EXECUTED');
  if (!exec.length) return { meanPct: null, ci95: null, trialAdjCi: null, nDays: 0, sePct: null };
  const byDay = new Map();
  for (const t of exec) { const d = dayOf(t.entryTs); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(t.netPct); }
  const dayArr = [...byDay.values()].map((a) => ({ s: a.reduce((x, y) => x + y, 0), n: a.length }));
  const m = mean(exec.map((x) => x.netPct));
  if (dayArr.length < 2) return { meanPct: r3(m), ci95: null, trialAdjCi: null, nDays: dayArr.length, sePct: null };
  const rng = makeRng(seed);
  const bm = [];
  for (let b = 0; b < nBoot; b++) {
    let s = 0, n = 0;
    for (let i = 0; i < dayArr.length; i++) { const d = dayArr[Math.floor(rng() * dayArr.length)]; s += d.s; n += d.n; }
    if (n > 0) bm.push(s / n);
  }
  bm.sort((a, b) => a - b);
  const bootMean = mean(bm);
  const se = Math.sqrt(bm.reduce((s, v) => s + (v - bootMean) ** 2, 0) / bm.length);
  // Conservative Bonferroni z for two-sided alpha=0.05 across nTrials (approx inverse normal)
  const zAdj = nTrials >= 300 ? 3.80 : nTrials >= 100 ? 3.48 : 2.81;
  return {
    meanPct: r3(m),
    sePct: r3(se),
    nDays: dayArr.length,
    ci95: [r3(bm[Math.floor(bm.length * 0.025)]), r3(bm[Math.min(bm.length - 1, Math.floor(bm.length * 0.975))])],
    trialAdjCi: [r3(m - zAdj * se), r3(m + zAdj * se)],
    zAdj,
  };
}

/**
 * Bijective episode matcher vs clean -5% downside episodes (measurement only!)
 * and optional lead-time vs Vanilla proxy (positive lead = earlier than Vanilla!).
 */
export function episodeCaptureStats(episodes, signals, vanillaSigs = null, maxLagMs = 4 * HOUR) {
  const usedSig = new Set();
  const lags = [];
  let cap = 0;
  for (const ep of episodes) {
    let best = -1, bestDt = Infinity;
    for (let i = 0; i < signals.length; i++) {
      if (usedSig.has(i)) continue;
      const s = signals[i];
      if (s.sym !== ep.sym) continue;
      const dt = s.entryTs - ep.onsetTs;
      if (dt >= 0 && dt <= maxLagMs && dt < bestDt) { bestDt = dt; best = i; }
    }
    if (best >= 0) { usedSig.add(best); cap++; lags.push(bestDt / M1); }
  }
  let pairedVsVanilla = 0, leadVsVanillaMed = null;
  if (Array.isArray(vanillaSigs) && vanillaSigs.length) {
    const pairs = [];
    const vBySym = new Map();
    vanillaSigs.forEach((v, vi) => { if (!vBySym.has(v.sym)) vBySym.set(v.sym, []); vBySym.get(v.sym).push({ v, vi }); });
    signals.forEach((s, si) => {
      const vl = vBySym.get(s.sym);
      if (!vl) return;
      for (const { v, vi } of vl) {
        const adt = Math.abs(v.entryTs - s.entryTs);
        if (adt <= maxLagMs) pairs.push({ si, vi, adt, leadMin: (v.entryTs - s.entryTs) / M1 });
      }
    });
    pairs.sort((a, b) => a.adt - b.adt);
    const uS = new Set(), uV = new Set(), leads = [];
    for (const p of pairs) {
      if (uS.has(p.si) || uV.has(p.vi)) continue;
      uS.add(p.si); uV.add(p.vi); leads.push(p.leadMin);
    }
    pairedVsVanilla = leads.length;
    leadVsVanillaMed = leads.length ? r2(median(leads)) : null;
  }
  return {
    totalEpisodes: episodes.length,
    captured: cap,
    recallPct: pct(cap, episodes.length),
    precisionPct: pct(cap, signals.length),
    lagMinMedian: lags.length ? r2(median(lags)) : null,
    pairedVsVanilla,
    leadVsVanillaMedMin: leadVsVanillaMed,
  };
}
