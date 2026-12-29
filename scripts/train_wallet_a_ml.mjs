#!/usr/bin/env node
/**
 * Offline Trainer for Isolated `Wallet A-ML` Shadow Artifact (`models/wallet_a_ml_shadow.json`)
 *
 * Strictly isolated from `P1`/`U1`/`ml_dataset`/`train_exec_ml.mjs`/`train_meta_labeler.mjs`!
 * Trains the Phase 58-59 verified `MoE GBDT noBigLoss` (`noUTC`, 10-seed ensemble per state,
 * 18 live-scanner causal features, 1/sqrt(dayCount) de-clustered weights, `ret <= -2% -> 0`).
 *
 * Default training cutoff: `< 2026-11-23T00:00Z` (72h purge gap before 30d 1m blind window).
 * Never touches live stores or P1 models.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_DATA = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json';
const DEFAULT_OUT = path.join(ROOT_DIR, 'models', 'wallet_a_ml_shadow.json');
const PURGE_CUTOFF_MS = Date.UTC(2026, 10, 23);

const argVal = (flag, fb) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fb;
};

export const WALLET_A_ML_FEATURES = Object.freeze([
  'score', 'slDistPct', 'chg24h', 'chg72h', 'logQv24', 'distLowAtr', 'distHighAtr',
  'fundBps', 'oiChg4h', 'btc1hPct', 'btcChg24', 'isShort', 'dirChg24', 'dirChg72',
  'dirFundBps', 'dirBtc24', 'chg24xOi', 'atrPosRatio'
]);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
};

function sim15m(ev) {
  const e = ev.nextOpen;
  if (!(e > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT';
  if ((isShort && e >= ev.sl) || (!isShort && e <= ev.sl)) return null;
  let sl = ev.sl, t1 = false, xp = null, cf = 0;
  const lim = Math.min(32, ev.fwd.length);
  for (let f = 0; f < lim; f++) {
    const [o, hi, lo, cl, bf] = ev.fwd[f];
    cf += bf;
    if (isShort ? hi >= sl : lo <= sl) {
      const fill = isShort ? Math.max(sl, o) : Math.min(sl, o);
      xp = isShort ? fill * 1.002 : fill * 0.998;
      break;
    }
    if (ev.tp2 > 0 && (isShort ? lo <= ev.tp2 : hi >= ev.tp2)) { xp = ev.tp2; break; }
    if (!t1 && ev.tp1 > 0 && (isShort ? lo <= ev.tp1 : hi >= ev.tp1)) { t1 = true; sl = e; }
    if (f === lim - 1) xp = cl;
  }
  const leg = (a, b) => (isShort ? (a - b) / a : (b - a) / a) * 100;
  const g = t1 ? 0.5 * leg(e, ev.tp1) + 0.5 * leg(e, xp) : leg(e, xp);
  return g + (isShort ? cf * 100 : -cf * 100) - 0.12;
}

function mkFeatObj(e) {
  const s = e.dir === 'SHORT' ? -1 : 1;
  const fb = Number.isFinite(e.fundRate) ? e.fundRate * 10_000 : NaN;
  return {
    score: e.score,
    slDistPct: e.slDistPct,
    chg24h: e.chg24h,
    chg72h: e.chg72h,
    logQv24: e.qv24 > 0 ? Math.log10(e.qv24) : NaN,
    distLowAtr: e.distLowAtr,
    distHighAtr: e.distHighAtr,
    fundBps: fb,
    oiChg4h: e.oiChg4h,
    btc1hPct: e.btc1hPct,
    btcChg24: e.btcChg24,
    isShort: s < 0 ? 1 : 0,
    dirChg24: Number.isFinite(e.chg24h) ? s * e.chg24h : NaN,
    dirChg72: Number.isFinite(e.chg72h) ? s * e.chg72h : NaN,
    dirFundBps: Number.isFinite(fb) ? s * fb : NaN,
    dirBtc24: Number.isFinite(e.btcChg24) ? s * e.btcChg24 : NaN,
    chg24xOi: (Number.isFinite(e.chg24h) && Number.isFinite(e.oiChg4h)) ? e.chg24h * e.oiChg4h : NaN,
    atrPosRatio: (Number.isFinite(e.distLowAtr) && Number.isFinite(e.distHighAtr)) ? e.distLowAtr / (e.distLowAtr + e.distHighAtr + 0.1) : NaN
  };
}

function fitGbdtStumps(X, y, wt, { nTrees = 25, lr = 0.04, minLeaf = 35, l2 = 25, seed = 42 } = {}) {
  const n = X.length, d = X[0].length;
  let rng = seed >>> 0;
  const rand = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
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
    let bg = 1e-9, bj = -1, bt = 0, bl = 0, br = 0;
    for (let j = 0; j < d; j++) {
      if (rand() > 0.65) continue;
      for (const thr of thrs[j]) {
        let gL = 0, wL = 0, cL = 0, gR = 0, wR = 0, cR = 0;
        for (let i = 0; i < n; i++) {
          if (X[i][j] <= thr) { gL += grad[i]; wL += wt[i]; cL++; }
          else { gR += grad[i]; wR += wt[i]; cR++; }
        }
        if (cL < minLeaf || cR < minLeaf) continue;
        const gain = (gL * gL) / (wL + l2) + (gR * gR) / (wR + l2);
        if (gain > bg) { bg = gain; bj = j; bt = thr; bl = gL / (wL + l2); br = gR / (wR + l2); }
      }
    }
    if (bj < 0) break;
    trees.push([bj, Number(bt.toFixed(6)), Number((bl * lr).toFixed(6)), Number((br * lr).toFixed(6))]);
    for (let i = 0; i < n; i++) pred[i] += (X[i][bj] <= bt ? bl : br) * lr;
  }
  return { base: Number(base.toFixed(6)), trees };
}

function evalModel(model, x) {
  let z = model.base;
  for (const [j, thr, vL, vR] of model.trees) z += x[j] <= thr ? vL : vR;
  return z;
}

async function main() {
  const dataPath = argVal('--data', DEFAULT_DATA);
  const outPath = argVal('--out', DEFAULT_OUT);
  let parsed;
  try {
    parsed = JSON.parse(await fs.readFile(dataPath, 'utf8'));
  } catch (err) {
    console.error(`[train_wallet_a_ml] Cannot read dataset ${dataPath}: ${err.message}`);
    process.exit(1);
  }
  const events = Array.isArray(parsed?.events) ? parsed.events : [];
  const trainRows = [];
  const syms = new Set();
  for (const e of events) {
    if (e.code === 'CAPITULATION_FLIP' || e.ts >= PURGE_CUTOFF_MS) continue;
    const r = sim15m(e);
    if (r == null) continue;
    syms.add(e.sym);
    trainRows.push({
      code: e.code,
      day: new Date(e.ts).toISOString().slice(0, 10),
      retPct: r,
      f: mkFeatObj(e)
    });
  }

  const states = {};
  for (const st of ['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG']) {
    const sub = trainRows.filter((r) => r.code === st);
    if (sub.length < 30) continue;
    const med = WALLET_A_ML_FEATURES.map((k) => {
      const vs = sub.map((r) => r.f[k]).filter(Number.isFinite);
      return vs.length ? Number(median(vs).toFixed(6)) : 0;
    });
    const X = sub.map((r) => WALLET_A_ML_FEATURES.map((k, j) => (Number.isFinite(r.f[k]) ? r.f[k] : med[j])));
    const y = sub.map((r) => (r.retPct <= -2 ? 0 : 1));
    const cnt = new Map();
    for (const r of sub) cnt.set(r.day, (cnt.get(r.day) || 0) + 1);
    const wt = sub.map((r) => 1 / Math.sqrt(cnt.get(r.day) || 1));
    const models = Array.from({ length: 10 }, (_, s) => fitGbdtStumps(X, y, wt, { seed: (s + 1) * 37 + st.length * 11 }));
    const trScores = X.map((xi) => mean(models.map((m) => evalModel(m, xi)))).sort((a, b) => a - b);
    states[st] = {
      trainCount: sub.length,
      medians: med,
      p50: Number(trScores[Math.floor(trScores.length * 0.50)].toFixed(6)),
      p65: Number(trScores[Math.floor(trScores.length * 0.65)].toFixed(6)),
      models
    };
  }

  const artifact = {
    schema: 'wallet_a_ml_shadow_v1',
    kind: 'MoE_GBDT_noBigLoss_noUTC',
    trainedAt: new Date().toISOString(),
    trainCutoffUtc: new Date(PURGE_CUTOFF_MS).toISOString(),
    purgeGapHours: 72,
    trainCoins: syms.size,
    trainRowsTotal: trainRows.length,
    target: 'retPct <= -2.0 ? 0 : 1 (de-clustered 1/sqrt(dayCount))',
    features: [...WALLET_A_ML_FEATURES],
    isolatedFrom: ['P1', 'U1', 'ml_dataset', 'execMlShadow', 'Wallet A'],
    states
  };

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(artifact, null, 2));
  console.log(`[train_wallet_a_ml] Saved ${outPath} | rows=${trainRows.length}, coins=${syms.size}, states=${Object.keys(states).join(',')}`);
}

main();
