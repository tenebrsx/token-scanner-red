/**
 * PHASE 58B — EXECUTIONER AUDIT OF `NON-CAP 8H` `GBDT noBigLoss` & `MoE GBDT noBigLoss`
 * Tries to KILL the Phase 58 survivor before trusting a single basis point:
 *   1. Exact feature split importance (did it just learn `slDistPct` / `low-vol`?)
 *   2. 10-seed variance check (is AUC 0.567 / +172% real or lucky RNG feature subsampling?)
 *   3. Per-half delta vs BASE (did it improve H2_25, H1_26, AND H2_26 individually?)
 *   4. TORTURE cost test (0.25% RT + 45 bp stop-slip!)
 *   5. `PURE RULE` comparison (e.g. skip tight-SL / skip big-24h-pump / skip negative funding)
 *   6. Threshold plateau sweep (skip bottom 20%, 35%, 50%, 65%, 80% — flat plateau or lucky spike?)
 *   7. True `H2_26`-only strictly FORWARD check (train H2_25+H1_26 -> blind H2_26, zero future data!)
 */
import fs from 'node:fs/promises';

const DATA_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json';
const { events } = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const PURGE_MS = 72 * 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

function aucScore(preds, labels) {
  const pos = [], neg = [];
  for (let i = 0; i < preds.length; i++) (labels[i] > 0 ? pos : neg).push(preds[i]);
  if (!pos.length || !neg.length) return 0.5;
  const pairs = preds.map((p, i) => ({ p, y: labels[i] > 0 ? 1 : 0 })).sort((a, b) => a.p - b.p);
  let rs = 0;
  for (let i = 0; i < pairs.length; ) {
    let j = i; while (j < pairs.length && pairs[j].p === pairs[i].p) j++;
    const ar = 0.5 * (i + j + 1);
    for (let k = i; k < j; k++) if (pairs[k].y === 1) rs += ar;
    i = j;
  }
  return (rs - (pos.length * (pos.length + 1)) / 2) / (pos.length * neg.length);
}

function simEvent(ev, { stopSlipPct = 0.20, feeRtPct = 0.12 } = {}) {
  const entry = ev.nextOpen;
  if (!(entry > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT';
  if ((isShort && entry >= ev.sl) || (!isShort && entry <= ev.sl)) return null;
  let curSl = ev.sl, tp1Filled = false, exitPx = null, cumFund = 0;
  const lim = Math.min(32, ev.fwd.length);
  for (let f = 0; f < lim; f++) {
    const [o, hi, lo, cl, bf] = ev.fwd[f];
    cumFund += bf;
    if (isShort ? hi >= curSl : lo <= curSl) {
      const fill = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
      exitPx = isShort ? fill * (1 + stopSlipPct / 100) : fill * (1 - stopSlipPct / 100);
      break;
    }
    if (ev.tp2 > 0 && (isShort ? lo <= ev.tp2 : hi >= ev.tp2)) { exitPx = ev.tp2; break; }
    if (!tp1Filled && ev.tp1 > 0 && (isShort ? lo <= ev.tp1 : hi >= ev.tp1)) { tp1Filled = true; curSl = entry; }
    if (f === lim - 1) exitPx = cl;
  }
  const leg = (e, x) => (isShort ? (e - x) / e : (x - e) / e) * 100;
  const gross = tp1Filled ? 0.5 * leg(entry, ev.tp1) + 0.5 * leg(entry, exitPx) : leg(entry, exitPx);
  const retPct = gross + (isShort ? cumFund * 100 : -cumFund * 100) - feeRtPct;
  const slDistPct = Math.max(0.5, (Math.abs(ev.sl - entry) / entry) * 100);
  return { retPct, rMult: retPct / slDistPct, slDistPct, half: ev.half, day: new Date(ev.ts).toISOString().slice(0, 10), sym: ev.sym, code: ev.code, ts: ev.ts };
}

const FEAT_NAMES = [
  'score', 'slDistPct', 'chg24h', 'chg72h', 'logQv24', 'distLowAtr', 'distHighAtr',
  'fundBps', 'oiChg4h', 'whale', 'retail', 'btc1hPct', 'btcChg24', 'btcChg7d',
  'btcAboveSma50', 'breadth', 'v5_robz', 'v5_cvdZ', 'v5_clvZ', 'v5_rv20Pct', 'v5_ret7Z',
  'isShort', 'whaleMinusRetail', 'slOverRv20', 'dirChg24', 'dirChg72', 'dirFundBps', 'dirBtc24',
  'dirCvdZ', 'dirClvZ', 'dirRet7Z', 'chg24xOi', 'atrPosRatio', 'utcSin', 'utcCos'
];

function extractFeatures(e) {
  const dir = e.dir === 'SHORT' ? -1 : 1;
  const fundBps = Number.isFinite(e.fundRate) ? e.fundRate * 10_000 : NaN;
  const rv20 = Number.isFinite(e.v5?.rv20Pct) && e.v5.rv20Pct > 0 ? e.v5.rv20Pct : NaN;
  const rad = (2 * Math.PI * new Date(e.ts).getUTCHours()) / 24;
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
  const d = X[0].length, med = [], mu = [], sd = [];
  for (let j = 0; j < d; j++) {
    const vals = X.map((r) => r[j]).filter(Number.isFinite);
    med[j] = vals.length ? median(vals) : 0;
    const f = X.map((r) => (Number.isFinite(r[j]) ? r[j] : med[j]));
    mu[j] = mean(f); sd[j] = Math.max(1e-6, std(f));
  }
  return { med, mu, sd };
}
const transform = (X, sc) => X.map((r) => r.map((v, j) => Math.max(-4, Math.min(4, ((Number.isFinite(v) ? v : sc.med[j]) - sc.mu[j]) / sc.sd[j]))));

function fitGbdt(X, y, wt, { nTrees = 30, lr = 0.04, minLeaf = 40, l2 = 25, seed = 42 } = {}) {
  const n = X.length, d = X[0].length;
  let rng = seed >>> 0;
  const rand = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
  const thrs = Array.from({ length: d }, (_, j) => {
    const vs = X.map((r) => r[j]).sort((a, b) => a - b);
    const out = [];
    for (let q = 1; q <= 9; q++) { const v = vs[Math.floor((q / 10) * (vs.length - 1))]; if (!out.length || v > out.at(-1)) out.push(v); }
    return out;
  });
  const wSum = wt.reduce((s, x) => s + x, 0) || n;
  const base = y.reduce((s, yi, i) => s + yi * wt[i], 0) / wSum;
  const pred = new Float64Array(n).fill(base);
  const trees = [];
  const featGain = new Float64Array(d);
  for (let t = 0; t < nTrees; t++) {
    const grad = new Float64Array(n);
    for (let i = 0; i < n; i++) grad[i] = (y[i] - pred[i]) * wt[i];
    let bestGain = 1e-9, bestJ = -1, bestThr = 0, bestL = 0, bestR = 0;
    for (let j = 0; j < d; j++) {
      if (rand() > 0.65) continue;
      for (const thr of thrs[j]) {
        let gL = 0, wL = 0, cL = 0, gR = 0, wR = 0, cR = 0;
        for (let i = 0; i < n; i++) {
          if (X[i][j] <= thr) { gL += grad[i]; wL += wt[i]; cL++; } else { gR += grad[i]; wR += wt[i]; cR++; }
        }
        if (cL < minLeaf || cR < minLeaf) continue;
        const gain = (gL * gL) / (wL + l2) + (gR * gR) / (wR + l2);
        if (gain > bestGain) { bestGain = gain; bestJ = j; bestThr = thr; bestL = gL / (wL + l2); bestR = gR / (wR + l2); }
      }
    }
    if (bestJ < 0) break;
    featGain[bestJ] += bestGain;
    trees.push({ j: bestJ, thr: bestThr, vL: bestL * lr, vR: bestR * lr });
    for (let i = 0; i < n; i++) pred[i] += (X[i][bestJ] <= bestThr ? bestL : bestR) * lr;
  }
  return { fn: (x) => { let z = base; for (const tr of trees) z += x[tr.j] <= tr.thr ? tr.vL : tr.vR; return z; }, featGain };
}

function dayWeights(rows) {
  const cnt = new Map();
  for (const r of rows) cnt.set(r.out.day, (cnt.get(r.out.day) || 0) + 1);
  return rows.map((r) => 1 / Math.sqrt(cnt.get(r.out.day) || 1));
}

function buildRows(costOpts) {
  return events
    .filter((e) => e.code !== 'CAPITULATION_FLIP')
    .map((e) => { const out = simEvent(e, costOpts); return out ? { out, x: extractFeatures(e) } : null; })
    .filter(Boolean);
}

function evalFold(rows, seed, { moe = false, target = 'noBigLoss', dropSlFeat = false } = {}) {
  const dropIdx = FEAT_NAMES.indexOf('slDistPct');
  const dropIdx2 = FEAT_NAMES.indexOf('slOverRv20');
  const maskX = (x) => (dropSlFeat ? x.filter((_, j) => j !== dropIdx && j !== dropIdx2) : x);
  const featGainSum = new Float64Array(FEAT_NAMES.length);
  const oos = [];
  const aucs = [];

  for (const testH of HALVES) {
    const te = rows.filter((r) => r.out.half === testH);
    const minT = Math.min(...te.map((r) => r.out.ts)), maxT = Math.max(...te.map((r) => r.out.ts));
    const tr = rows.filter((r) => r.out.half !== testH && (r.out.ts < minT - PURGE_MS || r.out.ts > maxT + PURGE_MS));
    const preds = new Array(te.length).fill(0);
    const fitOne = (trS, teS, idxs, sdAdd) => {
      const sc = fitScaler(trS.map((r) => maskX(r.x)));
      const Xtr = transform(trS.map((r) => maskX(r.x)), sc);
      const ytr = trS.map((r) => (target === 'noBigLoss' ? (r.out.retPct <= -2 ? 0 : 1) : Math.max(-3, Math.min(3, r.out.rMult))));
      const wt = dayWeights(trS);
      const { fn, featGain } = fitGbdt(Xtr, ytr, wt, { nTrees: moe ? 25 : 40, lr: 0.04, minLeaf: moe ? 35 : 50, l2: 25, seed: seed + sdAdd });
      if (!dropSlFeat) for (let j = 0; j < featGain.length; j++) featGainSum[j] += featGain[j];
      const Xte = transform(teS.map((r) => maskX(r.x)), sc);
      idxs.forEach((origI, k) => { preds[origI] = fn(Xte[k]); });
    };
    if (moe) {
      let k = 0;
      for (const st of ['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG']) {
        const trS = tr.filter((r) => r.out.code === st);
        const idxs = te.map((r, i) => (r.out.code === st ? i : -1)).filter((i) => i >= 0);
        if (trS.length >= 30 && idxs.length) fitOne(trS, idxs.map((i) => te[i]), idxs, k++ * 101);
      }
    } else {
      fitOne(tr, te, te.map((_, i) => i), 0);
    }
    aucs.push(aucScore(preds, te.map((r) => r.out.retPct)));
    const med = median(preds);
    const ranked = [...preds].sort((a, b) => a - b);
    for (let i = 0; i < te.length; i++) {
      const pctRank = ranked.indexOf(preds[i]) / Math.max(1, ranked.length - 1);
      oos.push({ ...te[i].out, pred: preds[i], take50: preds[i] >= med, pctRank });
    }
  }
  return { oos, aucs, featGainSum };
}

function statsRow(label, arr) {
  const rets = arr.map((r) => r.retPct);
  const byH = HALVES.map((h) => arr.filter((r) => r.half === h).reduce((s, r) => s + r.retPct, 0));
  const byCoin = new Map(); for (const r of arr) byCoin.set(r.sym, (byCoin.get(r.sym) || 0) + r.retPct);
  const top3 = [...byCoin.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const sum = rets.reduce((s, x) => s + x, 0);
  console.log(`${label.padEnd(32)} | n=${String(arr.length).padStart(4)} | avg ${(mean(rets)>=0?'+':'')+mean(rets).toFixed(2)}% | sum ${(sum>=0?'+':'')+sum.toFixed(0).padStart(5)}% | [${byH.map((v)=>v.toFixed(0)).join(' / ')}] | ex3C ${(sum-top3).toFixed(0)}%`);
}

const rowsReal = buildRows({ stopSlipPct: 0.20, feeRtPct: 0.12 });
const rowsTort = buildRows({ stopSlipPct: 0.45, feeRtPct: 0.25 });

console.log('=== PHASE 58B: 10-SEED STABILITY CHECK (`NON-CAP 8H`, REAL) ===');
statsRow('BASE (no filter)', rowsReal.map((r) => r.out));
for (const cfg of [
  { name: 'GBDT noBigLoss', moe: false, target: 'noBigLoss' },
  { name: 'MoE GBDT noBigLoss', moe: true, target: 'noBigLoss' },
  { name: 'GBDT noBigLoss (NO slDist!)', moe: false, target: 'noBigLoss', dropSlFeat: true },
  { name: 'GBDT rMult (NO slDist!)', moe: false, target: 'rMult', dropSlFeat: true }
]) {
  const sums = [], avgs = [], aucs = [], beatAll3 = [];
  let gSum = new Float64Array(FEAT_NAMES.length);
  for (let s = 1; s <= 10; s++) {
    const res = evalFold(rowsReal, s * 17, cfg);
    if (!cfg.dropSlFeat) for (let j = 0; j < gSum.length; j++) gSum[j] += res.featGainSum[j];
    const t = res.oos.filter((r) => r.take50);
    sums.push(t.reduce((a, r) => a + r.retPct, 0));
    avgs.push(mean(t.map((r) => r.retPct)));
    aucs.push(mean(res.aucs));
    const bH = HALVES.map((h) => rowsReal.filter((r) => r.out.half === h).reduce((a, r) => a + r.out.retPct, 0));
    const tH = HALVES.map((h) => t.filter((r) => r.half === h).reduce((a, r) => a + r.retPct, 0));
    beatAll3.push(tH[0] > bH[0] && tH[1] > bH[1] && tH[2] > bH[2] ? 1 : 0);
  }
  console.log(`${cfg.name.padEnd(28)} | avg ${mean(avgs)>=0?'+':''}${mean(avgs).toFixed(2)}% (std ${std(avgs).toFixed(2)}) | sum ${mean(sums).toFixed(0)}% [min ${Math.min(...sums).toFixed(0)} / max ${Math.max(...sums).toFixed(0)}] | AUC ${mean(aucs).toFixed(3)} | beats 3/3 halves: ${beatAll3.reduce((a,b)=>a+b,0)}/10`);
  if (cfg.name === 'MoE GBDT noBigLoss') {
    const topF = [...gSum].map((v, j) => ({ n: FEAT_NAMES[j], v })).sort((a, b) => b.v - a.v).slice(0, 8);
    console.log('   Top split features:', topF.map((f) => `${f.n}:${f.v.toFixed(1)}`).join(', '));
  }
}

console.log('\n=== THRESHOLD PLATEAU & TORTURE COST CHECK (MoE GBDT noBigLoss, seed=170) ===');
const resR = evalFold(rowsReal, 170, { moe: true, target: 'noBigLoss' });
for (const keepPct of [1.0, 0.80, 0.65, 0.50, 0.35, 0.20]) {
  statsRow(`REAL keep top ${(keepPct*100).toFixed(0)}%`, resR.oos.filter((r) => r.pctRank >= 1 - keepPct));
}
const resT = evalFold(rowsTort, 170, { moe: true, target: 'noBigLoss' });
statsRow('TORTURE BASE (0.25%+45bp)', resT.oos);
statsRow('TORTURE keep top 50%', resT.oos.filter((r) => r.pctRank >= 0.5));
statsRow('TORTURE keep top 35%', resT.oos.filter((r) => r.pctRank >= 0.65));

console.log('\n=== PURE 1-RULE BASELINE (DID ML BEAT SIMPLE CHG24H?) ===');
for (const thr of [0, 5, 10, 15]) {
  statsRow(`NON-CAP chg24h <= +${thr}%`, rowsReal.filter((r) => r.x[2] <= thr).map((r) => r.out));
}
for (const sl of [3, 4, 5, 6]) {
  statsRow(`NON-CAP slDistPct >= ${sl}%`, rowsReal.filter((r) => r.out.slDistPct >= sl).map((r) => r.out));
}
