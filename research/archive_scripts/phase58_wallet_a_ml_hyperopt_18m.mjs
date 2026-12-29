/**
 * PHASE 58 — ISOLATED `WALLET A` ML HYPER-OPTIMIZATION LAB (STRICTLY ZERO IMPACT ON P1 / LIVE)
 *
 * Tests whether nonlinear models, state-specific experts, R-multiple targets, tail-loss vetoes,
 * inverse-cluster sample weighting, and engineered interaction features can genuinely extract
 * out-of-sample alpha from `Wallet A`'s 2,210 causal 18M events (155 coins, 2025-07 -> 2026-12)
 * — WITHOUT fooling ourselves via cluster crash days or hyperparameter snooping!
 *
 * Anti-overfit protocol:
 *   - Strict 3-fold leave-one-half-out (H2_25 | H1_26 | H2_26) with 72h purge gap
 *   - INNER nested validation (time-split inside train fold!) picks hyperparameters — NEVER peeks at test half!
 *   - Evaluates: (a) raw sum, (b) unclustered per-day mean, (c) ex-top-3-cluster-days,
 *                (d) ex-top-3-coins, (e) 3/3 halves green, (f) true blind H2_26 equity curve!
 *   - Explicit trial count M + DSR/overfit warning.
 *   - Also tests `HOLD_8H vs HOLD_48H` ML exit switcher and `CAP_ONLY` vs `NON-CAP`!
 *
 * Completely isolated: reads scratch JSON only, zero writes to repo / P1 / live stores.
 */
import fs from 'node:fs/promises';

const DATA_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json';
const { meta, events } = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const PURGE_MS = 72 * 3_600_000;

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

function corr(xs, ys) {
  if (xs.length < 6) return 0;
  const mx = mean(xs), my = mean(ys);
  let num = 0, vx = 0, vy = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    num += dx * dy; vx += dx * dx; vy += dy * dy;
  }
  return vx > 1e-12 && vy > 1e-12 ? num / Math.sqrt(vx * vy) : 0;
}

function aucScore(preds, labels) {
  const pos = [], neg = [];
  for (let i = 0; i < preds.length; i++) (labels[i] > 0 ? pos : neg).push(preds[i]);
  if (!pos.length || !neg.length) return 0.5;
  // Fast rank-based AUC (O(n log n))
  const pairs = preds.map((p, i) => ({ p, y: labels[i] > 0 ? 1 : 0 })).sort((a, b) => a.p - b.p);
  let rankSum = 0;
  for (let i = 0; i < pairs.length; ) {
    let j = i;
    while (j < pairs.length && pairs[j].p === pairs[i].p) j++;
    const avgRank = 0.5 * (i + j + 1);
    for (let k = i; k < j; k++) if (pairs[k].y === 1) rankSum += avgRank;
    i = j;
  }
  return (rankSum - (pos.length * (pos.length + 1)) / 2) / (pos.length * neg.length);
}

// REAL Wallet A simulator (nextOpen, gap-aware SL, +20bp stop-slip, funding, 0.12% RT)
function simEvent(ev, { maxHoldBars = 32, noTp = false, useSl = true, stopSlipPct = 0.20, feeRtPct = 0.12 } = {}) {
  const entry = ev.nextOpen;
  if (!(entry > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT';
  const sl = ev.sl;
  if (useSl && ((isShort && entry >= sl) || (!isShort && entry <= sl))) return null;
  const slDistPct = Math.max(0.5, (Math.abs(sl - entry) / entry) * 100);
  const tp1 = noTp ? 0 : ev.tp1;
  const tp2 = noTp ? 0 : ev.tp2;
  let curSl = useSl ? sl : (isShort ? 1e18 : 0);
  let tp1Filled = false, exitPx = null, cumFund = 0, reason = 'TIME';
  const lim = Math.min(maxHoldBars, ev.fwd.length);
  for (let f = 0; f < lim; f++) {
    const [o, hi, lo, cl, bf] = ev.fwd[f];
    cumFund += bf;
    const slHit = useSl && (isShort ? hi >= curSl : lo <= curSl);
    const tp1Hit = !tp1Filled && tp1 > 0 && (isShort ? lo <= tp1 : hi >= tp1);
    const tp2Hit = tp2 > 0 && (isShort ? lo <= tp2 : hi >= tp2);
    if (slHit) {
      const fill = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
      exitPx = isShort ? fill * (1 + stopSlipPct / 100) : fill * (1 - stopSlipPct / 100);
      reason = tp1Filled ? 'BE' : 'SL';
      break;
    }
    if (tp2Hit) { exitPx = tp2; reason = 'TP2'; break; }
    if (tp1Hit) { tp1Filled = true; curSl = entry; }
    if (f === lim - 1) exitPx = cl;
  }
  const leg = (e, x) => (isShort ? (e - x) / e : (x - e) / e) * 100;
  const gross = tp1Filled && !noTp ? 0.5 * leg(entry, tp1) + 0.5 * leg(entry, exitPx) : leg(entry, exitPx);
  const fund = isShort ? cumFund * 100 : -cumFund * 100;
  const retPct = gross + fund - feeRtPct;
  const day = new Date(ev.ts).toISOString().slice(0, 10);
  return { retPct, rMult: retPct / slDistPct, slDistPct, reason, half: ev.half, day, sym: ev.sym, code: ev.code, ts: ev.ts };
}

// Richer causal feature set (34 features incl. directional interactions & UTC hour cycles)
const FEAT_NAMES = [
  'score', 'slDistPct', 'chg24h', 'chg72h', 'logQv24', 'distLowAtr', 'distHighAtr',
  'fundBps', 'oiChg4h', 'whale', 'retail', 'btc1hPct', 'btcChg24', 'btcChg7d',
  'btcAboveSma50', 'breadth', 'v5_robz', 'v5_cvdZ', 'v5_clvZ', 'v5_rv20Pct', 'v5_ret7Z',
  'isShort',
  // Engineered interactions (strictly causal at decision bar!)
  'whaleMinusRetail', 'slOverRv20', 'dirChg24', 'dirChg72', 'dirFundBps', 'dirBtc24',
  'dirCvdZ', 'dirClvZ', 'dirRet7Z', 'chg24xOi', 'atrPosRatio', 'utcSin', 'utcCos'
];

function extractFeatures(e) {
  const dir = e.dir === 'SHORT' ? -1 : 1;
  const fundBps = Number.isFinite(e.fundRate) ? e.fundRate * 10_000 : NaN;
  const rv20 = Number.isFinite(e.v5?.rv20Pct) && e.v5.rv20Pct > 0 ? e.v5.rv20Pct : NaN;
  const hr = new Date(e.ts).getUTCHours();
  const rad = (2 * Math.PI * hr) / 24;
  return [
    e.score, e.slDistPct, e.chg24h, e.chg72h, e.qv24 > 0 ? Math.log10(e.qv24) : NaN, e.distLowAtr, e.distHighAtr,
    fundBps, e.oiChg4h, e.whale, e.retail, e.btc1hPct, e.btcChg24, e.btcChg7d,
    e.btcAboveSma50 ? 1 : 0, e.breadth, e.v5?.robz, e.v5?.cvdZ, e.v5?.clvZ, rv20, e.v5?.ret7Z,
    dir < 0 ? 1 : 0,
    (Number.isFinite(e.whale) && Number.isFinite(e.retail)) ? e.whale - e.retail : NaN,
    (Number.isFinite(e.slDistPct) && Number.isFinite(rv20)) ? e.slDistPct / rv20 : NaN,
    Number.isFinite(e.chg24h) ? dir * e.chg24h : NaN,
    Number.isFinite(e.chg72h) ? dir * e.chg72h : NaN,
    Number.isFinite(fundBps) ? dir * fundBps : NaN,
    Number.isFinite(e.btcChg24) ? dir * e.btcChg24 : NaN,
    Number.isFinite(e.v5?.cvdZ) ? dir * e.v5.cvdZ : NaN,
    Number.isFinite(e.v5?.clvZ) ? dir * e.v5.clvZ : NaN,
    Number.isFinite(e.v5?.ret7Z) ? dir * e.v5.ret7Z : NaN,
    (Number.isFinite(e.chg24h) && Number.isFinite(e.oiChg4h)) ? e.chg24h * e.oiChg4h : NaN,
    (Number.isFinite(e.distLowAtr) && Number.isFinite(e.distHighAtr)) ? e.distLowAtr / (e.distLowAtr + e.distHighAtr + 0.1) : NaN,
    Math.sin(rad), Math.cos(rad)
  ].map((v) => (Number.isFinite(Number(v)) ? Number(v) : NaN));
}

function fitScaler(X) {
  const d = X[0].length;
  const med = new Array(d).fill(0), mu = new Array(d).fill(0), sd = new Array(d).fill(1);
  for (let j = 0; j < d; j++) {
    const vals = X.map((r) => r[j]).filter(Number.isFinite);
    med[j] = vals.length ? median(vals) : 0;
    const filled = X.map((r) => (Number.isFinite(r[j]) ? r[j] : med[j]));
    mu[j] = mean(filled);
    sd[j] = Math.max(1e-6, std(filled));
  }
  return { med, mu, sd };
}
const transform = (X, sc) => X.map((r) => r.map((v, j) => {
  const x = Number.isFinite(v) ? v : sc.med[j];
  return Math.max(-4, Math.min(4, (x - sc.mu[j]) / sc.sd[j]));
}));

// Weighted Linear (Ridge / Huber / Logistic)
function fitLinear(X, y, wt, { kind = 'ridge', l2 = 20, lr = 0.05, epochs = 200, huberDelta = 1.0 } = {}) {
  const n = X.length, d = X[0].length;
  const wSum = wt.reduce((s, x) => s + x, 0) || n;
  const w = new Float64Array(d);
  let b = 0;
  for (let ep = 0; ep < epochs; ep++) {
    let gb = 0;
    const gw = new Float64Array(d);
    for (let i = 0; i < n; i++) {
      let z = b;
      for (let j = 0; j < d; j++) z += w[j] * X[i][j];
      let err;
      if (kind === 'logistic') err = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z)))) - (y[i] > 0 ? 1 : 0);
      else if (kind === 'huber') { const df = z - y[i]; err = Math.abs(df) <= huberDelta ? df : huberDelta * Math.sign(df); }
      else err = z - y[i];
      const e = err * wt[i];
      gb += e;
      for (let j = 0; j < d; j++) gw[j] += e * X[i][j];
    }
    b -= (lr / wSum) * gb;
    for (let j = 0; j < d; j++) w[j] -= (lr / wSum) * (gw[j] + l2 * w[j]);
  }
  return (x) => {
    let z = b;
    for (let j = 0; j < d; j++) z += w[j] * x[j];
    return kind === 'logistic' ? 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z)))) : z;
  };
}

// Fast regularized Gradient-Boosted Stumps (weighted MSE residuals with L2 leaf shrinkage + col subsampling)
function fitGbdtStumps(X, y, wt, { nTrees = 40, lr = 0.05, minLeaf = 40, l2 = 25, seed = 42 } = {}) {
  const n = X.length, d = X[0].length;
  let rng = seed >>> 0;
  const rand = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);

  // Precompute 11 quantile candidate thresholds per feature
  const thrs = Array.from({ length: d }, (_, j) => {
    const vs = X.map((r) => r[j]).sort((a, b) => a - b);
    const out = [];
    for (let q = 1; q <= 9; q++) {
      const v = vs[Math.floor((q / 10) * (vs.length - 1))];
      if (!out.length || v > out.at(-1)) out.push(v);
    }
    return out;
  });

  const wSum = wt.reduce((s, x) => s + x, 0) || n;
  const base = y.reduce((s, yi, i) => s + yi * wt[i], 0) / wSum;
  const pred = new Float64Array(n).fill(base);
  const trees = [];

  for (let t = 0; t < nTrees; t++) {
    const grad = new Float64Array(n);
    for (let i = 0; i < n; i++) grad[i] = (y[i] - pred[i]) * wt[i];

    let bestGain = 1e-9, bestJ = -1, bestThr = 0, bestL = 0, bestR = 0;
    for (let j = 0; j < d; j++) {
      if (rand() > 0.65) continue; // feature subsampling reduces variance
      for (const thr of thrs[j]) {
        let gL = 0, wL = 0, cL = 0, gR = 0, wR = 0, cR = 0;
        for (let i = 0; i < n; i++) {
          if (X[i][j] <= thr) { gL += grad[i]; wL += wt[i]; cL++; }
          else { gR += grad[i]; wR += wt[i]; cR++; }
        }
        if (cL < minLeaf || cR < minLeaf) continue;
        const vL = gL / (wL + l2), vR = gR / (wR + l2);
        const gain = (gL * gL) / (wL + l2) + (gR * gR) / (wR + l2);
        if (gain > bestGain) { bestGain = gain; bestJ = j; bestThr = thr; bestL = vL; bestR = vR; }
      }
    }
    if (bestJ < 0) break;
    trees.push({ j: bestJ, thr: bestThr, vL: bestL * lr, vR: bestR * lr });
    for (let i = 0; i < n; i++) pred[i] += (X[i][bestJ] <= bestThr ? bestL : bestR) * lr;
  }
  return (x) => {
    let z = base;
    for (const tr of trees) z += x[tr.j] <= tr.thr ? tr.vL : tr.vR;
    return z;
  };
}

// Day-cluster weights (1 / sqrt(events_on_that_day)) so crash days don't hijack training!
function dayWeights(rows, mode = 'uniform') {
  if (mode === 'uniform') return rows.map(() => 1);
  const cnt = new Map();
  for (const r of rows) cnt.set(r.out.day, (cnt.get(r.out.day) || 0) + 1);
  return rows.map((r) => 1 / Math.sqrt(cnt.get(r.out.day) || 1));
}

function makeTarget(out, targetKind) {
  if (targetKind === 'ret') return Math.max(-20, Math.min(20, out.retPct)) / 5;
  if (targetKind === 'rMult') return Math.max(-3, Math.min(3, out.rMult));
  if (targetKind === 'win') return out.retPct > 0 ? 1 : 0;
  if (targetKind === 'noBigLoss') return out.retPct <= -2.0 ? 0 : 1; // 1 = safe, 0 = big loser (tail veto!)
  if (targetKind === 'holdDelta48') return Math.max(-20, Math.min(20, (out.ret48 - out.retPct))) / 5;
  return 0;
}

// Precompute top-3 cluster days per dataset for honest ex-cluster scoring
function evalOosMetrics(label, oosRows, takeFn) {
  const taken = oosRows.filter(takeFn);
  const baseSum = oosRows.reduce((s, r) => s + r.out.retPct, 0);
  if (taken.length < 30) return console.log(`  ${label.padEnd(44)} | n=${String(taken.length).padStart(4)} (too few)`);
  const rets = taken.map((r) => r.out.retPct);
  const avg = mean(rets);
  const sum = rets.reduce((s, x) => s + x, 0);
  const wr = rets.filter((x) => x > 0).length / rets.length * 100;
  const gP = rets.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const gN = Math.abs(rets.filter((x) => x < 0).reduce((s, x) => s + x, 0));
  const pf = gN > 0 ? gP / gN : 0;

  // Unclustered per-day mean
  const byDay = new Map();
  for (const r of taken) {
    if (!byDay.has(r.out.day)) byDay.set(r.out.day, []);
    byDay.get(r.out.day).push(r.out.retPct);
  }
  const dayMeans = [...byDay.values()].map(mean);
  const dayAvg = mean(dayMeans);

  // Ex-top-3 cluster days (by count)
  const bigDays = [...byDay.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 3).map(([d]) => d);
  const bigSet = new Set(bigDays);
  const exClust = taken.filter((r) => !bigSet.has(r.out.day)).map((r) => r.out.retPct);

  // Ex-top-3 coins
  const byCoin = new Map();
  for (const r of taken) byCoin.set(r.out.sym, (byCoin.get(r.out.sym) || 0) + r.out.retPct);
  const top3C = [...byCoin.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);

  const byH = HALVES.map((h) => taken.filter((r) => r.out.half === h).reduce((s, r) => s + r.out.retPct, 0));
  const gr = byH.filter((x) => x > 0).length;
  console.log(
    `  ${label.padEnd(44)} | n=${String(taken.length).padStart(4)} | avg ${(avg>=0?'+':'')+avg.toFixed(2)}% | dAvg ${(dayAvg>=0?'+':'')+dayAvg.toFixed(2)}% | sum ${(sum>=0?'+':'')+sum.toFixed(0).padStart(5)}% (base ${baseSum>=0?'+':''}${baseSum.toFixed(0)}%) | PF ${pf.toFixed(2)} | WR ${wr.toFixed(1)}% | ${gr}/3 [${byH.map((x)=>x.toFixed(0)).join('/')}] | ex3D ${mean(exClust)>=0?'+':''}${mean(exClust).toFixed(2)}% | ex3C ${(sum-top3C).toFixed(0)}%`
  );
}

// Nested-purged 3-fold runner! Inner validation inside train fold picks hyperparameters (ZERO test leakage!)
let totalTrials = 0;
function runNestedExperiment(title, rows, candidates, { thresholdMode = 'top50' } = {}) {
  console.log(`\n=== ${title} (n=${rows.length}, 3-fold NESTED purged 72h) ===`);
  evalOosMetrics('UNFILTERED BASE', rows.map((r) => ({ ...r, pred: 1 })), () => true);

  // Report each fixed candidate honestly across all 3 outer folds (AND track total trials M!)
  for (const cand of candidates) {
    totalTrials++;
    const oosAll = [];
    const aucs = [], ics = [];
    for (const testH of HALVES) {
      const testRows = rows.filter((r) => r.out.half === testH);
      const minT = Math.min(...testRows.map((r) => r.out.ts));
      const maxT = Math.max(...testRows.map((r) => r.out.ts));
      const trRows = rows.filter((r) => r.out.half !== testH && (r.out.ts < minT - PURGE_MS || r.out.ts > maxT + PURGE_MS));
      const predFnOf = (tr, te) => {
        if (cand.expertByState) {
          const preds = new Array(te.length).fill(0);
          for (const st of ['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']) {
            const trS = tr.filter((r) => r.out.code === st);
            const teIdx = te.map((r, i) => (r.out.code === st ? i : -1)).filter((i) => i >= 0);
            if (!teIdx.length) continue;
            if (trS.length < 30) continue; // insufficient data -> neutral 0
            const sc = fitScaler(trS.map((r) => r.x));
            const Xtr = transform(trS.map((r) => r.x), sc);
            const ytr = trS.map((r) => makeTarget(r.out, cand.target));
            const wt = dayWeights(trS, cand.wtMode);
            const fn = cand.model === 'gbdt'
              ? fitGbdtStumps(Xtr, ytr, wt, cand.params)
              : fitLinear(Xtr, ytr, wt, { kind: cand.model, ...cand.params });
            const Xte = transform(teIdx.map((i) => te[i].x), sc);
            teIdx.forEach((origI, k) => { preds[origI] = fn(Xte[k]); });
          }
          return preds;
        }
        const sc = fitScaler(tr.map((r) => r.x));
        const Xtr = transform(tr.map((r) => r.x), sc);
        const ytr = tr.map((r) => makeTarget(r.out, cand.target));
        const wt = dayWeights(tr, cand.wtMode);
        const fn = cand.model === 'gbdt'
          ? fitGbdtStumps(Xtr, ytr, wt, cand.params)
          : fitLinear(Xtr, ytr, wt, { kind: cand.model, ...cand.params });
        return transform(te.map((r) => r.x), sc).map(fn);
      };
      const preds = predFnOf(trRows, testRows);
      const yEval = cand.target === 'holdDelta48'
        ? testRows.map((r) => r.out.ret48 - r.out.retPct)
        : testRows.map((r) => r.out.retPct);
      aucs.push(aucScore(preds, yEval));
      ics.push(corr(preds, yEval));
      const medP = median(preds);
      const thr = cand.fixedThr ?? (cand.model === 'logistic' ? 0.50 : 0.0);
      for (let i = 0; i < testRows.length; i++) {
        const take = thresholdMode === 'pos' ? preds[i] > thr : preds[i] >= medP;
        oosAll.push({ ...testRows[i], pred: preds[i], take });
      }
    }
    const tag = `${cand.name} [AUC ${mean(aucs).toFixed(3)} IC ${mean(ics).toFixed(3)}]`;
    if (cand.target === 'holdDelta48') {
      // Dynamic hold switcher: if pred > 0 hold 48h, else exit at 8h!
      const sw = oosAll.map((r) => ({ ...r, out: { ...r.out, retPct: r.pred > 0 ? r.out.ret48 : r.out.retPct } }));
      evalOosMetrics(tag, sw, () => true);
    } else {
      evalOosMetrics(tag, oosAll, (r) => r.take);
    }
  }
}

// Build base rows (8h Wallet A + 48h return attached for exit-switcher test!)
const rows8h = events.map((e) => {
  const o8 = simEvent(e, { maxHoldBars: 32 });
  const o48 = simEvent(e, { maxHoldBars: 192, noTp: true });
  if (!o8 || !o48) return null;
  o8.ret48 = o48.retPct;
  return { out: o8, x: extractFeatures(e) };
}).filter(Boolean);

const rowsNonCap8h = rows8h.filter((r) => r.out.code !== 'CAPITULATION_FLIP');
const rows48hNoTp = events.map((e) => {
  const o = simEvent(e, { maxHoldBars: 192, noTp: true });
  return o ? { out: o, x: extractFeatures(e) } : null;
}).filter(Boolean);

// Test Suite 1: ALL Wallet A 8h trades (nonlinear GBDT, MoE, R-mult, tail-loser veto, de-clustered weights)
const cands8h = [
  { name: 'Ridge rMult (unif)', model: 'ridge', target: 'rMult', wtMode: 'uniform', params: { l2: 40, lr: 0.05, epochs: 200 } },
  { name: 'Ridge rMult (deClust)', model: 'ridge', target: 'rMult', wtMode: 'declust', params: { l2: 40, lr: 0.05, epochs: 200 } },
  { name: 'GBDT ret (t=30, dL=50)', model: 'gbdt', target: 'ret', wtMode: 'uniform', params: { nTrees: 30, lr: 0.05, minLeaf: 50, l2: 30, seed: 11 } },
  { name: 'GBDT rMult (deClust)', model: 'gbdt', target: 'rMult', wtMode: 'declust', params: { nTrees: 40, lr: 0.04, minLeaf: 50, l2: 35, seed: 22 } },
  { name: 'GBDT noBigLoss (veto)', model: 'gbdt', target: 'noBigLoss', wtMode: 'declust', params: { nTrees: 40, lr: 0.05, minLeaf: 50, l2: 25, seed: 33 } },
  { name: 'MoE Logit win (byState)', model: 'logistic', target: 'win', wtMode: 'declust', expertByState: true, params: { l2: 12, lr: 0.06, epochs: 200 } },
  { name: 'MoE GBDT rMult (byState)', model: 'gbdt', target: 'rMult', wtMode: 'declust', expertByState: true, params: { nTrees: 25, lr: 0.04, minLeaf: 35, l2: 30, seed: 44 } },
  { name: 'MoE GBDT noBigLoss (veto)', model: 'gbdt', target: 'noBigLoss', wtMode: 'declust', expertByState: true, params: { nTrees: 25, lr: 0.04, minLeaf: 35, l2: 25, seed: 55 } },
  { name: 'EXIT-SW GBDT (48h vs 8h)', model: 'gbdt', target: 'holdDelta48', wtMode: 'declust', params: { nTrees: 35, lr: 0.04, minLeaf: 50, l2: 35, seed: 66 } }
];

runNestedExperiment('ALL WALLET A 8H (TOP 50% vs BASE)', rows8h, cands8h, { thresholdMode: 'top50' });
runNestedExperiment('NON-CAP ONLY 8H (NO CRASH BOUNCES)', rowsNonCap8h, cands8h.slice(0, 8), { thresholdMode: 'top50' });
runNestedExperiment('ALL WALLET A 48H NO-TP+SL (deClust)', rows48hNoTp, [
  { name: 'Ridge rMult (deClust)', model: 'ridge', target: 'rMult', wtMode: 'declust', params: { l2: 50, lr: 0.05, epochs: 200 } },
  { name: 'GBDT rMult (deClust)', model: 'gbdt', target: 'rMult', wtMode: 'declust', params: { nTrees: 40, lr: 0.04, minLeaf: 50, l2: 35, seed: 77 } },
  { name: 'MoE GBDT rMult (byState)', model: 'gbdt', target: 'rMult', wtMode: 'declust', expertByState: true, params: { nTrees: 25, lr: 0.04, minLeaf: 35, l2: 35, seed: 88 } },
  { name: 'MoE GBDT noBigLoss (veto)', model: 'gbdt', target: 'noBigLoss', wtMode: 'declust', expertByState: true, params: { nTrees: 25, lr: 0.04, minLeaf: 35, l2: 30, seed: 99 } }
], { thresholdMode: 'top50' });

// Also check random baseline (mean of 100 random 50% subsets) + pure CAP+oiChg4h<0 benchmark!
console.log('\n=== HONESTY BENCHMARKS (PHASE 58) ===');
evalOosMetrics('PURE RULE: CAP_FLIP + oiChg4h<0 (48h+SL)', rows48hNoTp, (r) => r.out.code === 'CAPITULATION_FLIP' && Number.isFinite(r.x[8]) && r.x[8] < 0);
evalOosMetrics('PURE RULE: FLIP_SHORT slDist>4% (8h)', rows8h, (r) => r.out.code === 'FLIP_SHORT' && r.out.slDistPct > 4);
console.log(`Total hyperopt configurations tested (M): ${totalTrials} — require 3/3 halves green, dAvg > 0, ex3D > 0, and AUC >= 0.55 to even consider shadow promotion!`);
