/**
 * PHASE 55 — STRICT PURGED WALK-FORWARD `1m` ML BACKTEST (`hires_s3`, 19 coins × 225d = 6.15M real 1m bars!)
 * Real Binance `1m` klines (with REAL taker-buy CVD!) + `1m` mark/index/premium + `5m` OI/whale/retail/taker L/S + `30s` bookDepth!
 *
 * Tests 4 real ML models strictly OOS (H1->H2, H2->H1 reverse fold, 72h purge gap, train-median imputation):
 *   M1: L2 Logistic Regression (P(ret > 0))
 *   M2: Ridge Regression (E[ret])
 *   M3: Huber IRLS (delta=5%)
 *   M4: Gradient-Boosted Stumps (GBDT-lite, 25 rounds, non-linear!)
 *
 * Across 4h, 24h, and 72h horizons with honest RT fees (14bp taker / 4bp maker),
 * single-feature AUC ablation, AND direct test of ML vs simple `oiChg4h < 0` on capitulation flushes!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const BASE = path.join(os.homedir(), 'token_scanner_cache', 'hires_s3');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const med = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); if (!s.length) return 0; const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

function aucScore(y, p) {
  const pairs = y.map((yi, i) => [p[i], yi]).sort((a, b) => a[0] - b[0]);
  let pos = 0, neg = 0, rankSum = 0;
  for (let i = 0; i < pairs.length; i++) { if (pairs[i][1] > 0) { pos++; rankSum += i + 1; } else neg++; }
  return pos > 0 && neg > 0 ? (rankSum - pos * (pos + 1) / 2) / (pos * neg) : 0.5;
}
function corr(a, b) {
  const ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

// Linear algebra helper: solve (A)x = b via Gaussian elimination with partial pivoting
function solveLinear(A, b) {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-12) continue;
    [M[col], M[piv]] = [M[piv], M[col]];
    const d = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= f * M[col][j];
    }
  }
  return M.map((r) => r[n]);
}

function fitPreproc(rows, d) {
  const meds = Array(d).fill(0), mu = Array(d).fill(0), sd = Array(d).fill(1);
  for (let j = 0; j < d; j++) meds[j] = med(rows.map((r) => r.x[j]));
  const imp = rows.map((r) => r.x.map((v, j) => (Number.isFinite(v) ? v : meds[j])));
  for (let j = 0; j < d; j++) {
    const col = imp.map((x) => x[j]);
    mu[j] = mean(col); sd[j] = Math.max(1e-6, std(col));
  }
  const transform = (x) => x.map((v, j) => Math.max(-5, Math.min(5, ((Number.isFinite(v) ? v : meds[j]) - mu[j]) / sd[j])));
  return { meds, mu, sd, transform };
}

function fitRidge(X, y, lambda = 100) {
  const n = X.length, d = X[0].length;
  const A = Array.from({ length: d + 1 }, () => Array(d + 1).fill(0));
  const b = Array(d + 1).fill(0);
  for (let i = 0; i < n; i++) {
    const xi = X[i], yi = y[i];
    A[0][0] += 1; b[0] += yi;
    for (let j = 0; j < d; j++) {
      A[0][j + 1] += xi[j]; A[j + 1][0] += xi[j]; b[j + 1] += xi[j] * yi;
      for (let k = j; k < d; k++) A[j + 1][k + 1] += xi[j] * xi[k];
    }
  }
  for (let j = 0; j < d; j++) { for (let k = 0; k < j; k++) A[j + 1][k + 1] = A[k + 1][j + 1]; A[j + 1][j + 1] += lambda; }
  const w = solveLinear(A, b);
  return { w, predict: (x) => w[0] + x.reduce((s, v, j) => s + w[j + 1] * v, 0) };
}

function fitHuber(X, y, delta = 0.05, lambda = 150, iters = 6) {
  const n = X.length, d = X[0].length;
  let w = fitRidge(X, y, lambda).w;
  for (let it = 0; it < iters; it++) {
    const A = Array.from({ length: d + 1 }, () => Array(d + 1).fill(0));
    const b = Array(d + 1).fill(0);
    for (let i = 0; i < n; i++) {
      const xi = X[i];
      const pred = w[0] + xi.reduce((s, v, j) => s + w[j + 1] * v, 0);
      const r = y[i] - pred;
      const wt = Math.abs(r) <= delta ? 1 : delta / Math.abs(r);
      A[0][0] += wt; b[0] += wt * y[i];
      for (let j = 0; j < d; j++) {
        A[0][j + 1] += wt * xi[j]; A[j + 1][0] += wt * xi[j]; b[j + 1] += wt * xi[j] * y[i];
        for (let k = j; k < d; k++) A[j + 1][k + 1] += wt * xi[j] * xi[k];
      }
    }
    for (let j = 0; j < d; j++) { for (let k = 0; k < j; k++) A[j + 1][k + 1] = A[k + 1][j + 1]; A[j + 1][j + 1] += lambda; }
    w = solveLinear(A, b);
  }
  return { w, predict: (x) => w[0] + x.reduce((s, v, j) => s + w[j + 1] * v, 0) };
}

function fitLogistic(X, yBin, lambda = 50, steps = 80, lr = 0.08) {
  const n = X.length, d = X[0].length;
  const w = Array(d + 1).fill(0);
  for (let st = 0; st < steps; st++) {
    const g = Array(d + 1).fill(0);
    for (let i = 0; i < n; i++) {
      const xi = X[i];
      const z = w[0] + xi.reduce((s, v, j) => s + w[j + 1] * v, 0);
      const err = sigmoid(z) - yBin[i];
      g[0] += err;
      for (let j = 0; j < d; j++) g[j + 1] += err * xi[j];
    }
    w[0] -= lr * (g[0] / n);
    for (let j = 0; j < d; j++) w[j + 1] -= lr * (g[j + 1] / n + (lambda / n) * w[j + 1]);
  }
  return { w, predict: (x) => sigmoid(w[0] + x.reduce((s, v, j) => s + w[j + 1] * v, 0)) };
}

function fitBoostedStumps(X, y, rounds = 25, lr = 0.12) {
  const n = X.length, d = X[0].length;
  const base = mean(y);
  const res = y.map((v) => v - base);
  const trees = [];
  const cuts = [-1.5, -0.75, -0.25, 0, 0.25, 0.75, 1.5];
  for (let r = 0; r < rounds; r++) {
    let best = { loss: Infinity, j: 0, thr: 0, lv: 0, rv: 0 };
    for (let j = 0; j < d; j++) {
      for (const thr of cuts) {
        let ls = 0, lc = 0, rs = 0, rc = 0;
        for (let i = 0; i < n; i++) {
          if (X[i][j] <= thr) { ls += res[i]; lc++; } else { rs += res[i]; rc++; }
        }
        if (lc < 100 || rc < 100) continue;
        const lv = ls / (lc + 50), rv = rs / (rc + 50);
        // Fast SSE gain proxy: -(lc*lv^2 + rc*rv^2)
        const negGain = -(lc * lv * lv + rc * rv * rv);
        if (negGain < best.loss) best = { loss: negGain, j, thr, lv, rv };
      }
    }
    trees.push(best);
    for (let i = 0; i < n; i++) res[i] -= lr * (X[i][best.j] <= best.thr ? best.lv : best.rv);
  }
  return {
    trees,
    predict: (x) => {
      let p = base;
      for (const t of trees) p += lr * (x[t.j] <= t.thr ? t.lv : t.rv);
      return p;
    }
  };
}

// ---------- Load all 19 full-225d coins from hires_s3 & build causal 4h rows ----------
const FEAT_NAMES = [
  'ret1h', 'ret4h', 'ret24h', 'ret72h',
  'rv1h', 'rv24h',
  'cvd1h', 'cvd4h', 'cvd24h',
  'oiChg1h', 'oiChg4h', 'oiChg24h',
  'logTopAcctLS', 'logTopPosLS', 'logGlobalLS', 'logTakerLS',
  'obi02', 'obi1', 'obi5', 'logDepth1',
  'basisBps', 'premBps'
];

const t0 = Date.now();
const allDirs = (await fs.readdir(BASE)).filter((x) => !x.startsWith('_')).sort();
const fullCoins = [];
for (const c of allDirs) {
  const fsList = (await fs.readdir(path.join(BASE, c))).filter((x) => x.endsWith('.json')).sort();
  if (fsList.length >= 220) fullCoins.push({ sym: c, files: fsList });
}
console.log(`Found ${fullCoins.length} full-225d coins in hires_s3 (${(fullCoins.length * 225 * 1440 / 1e6).toFixed(2)}M real 1m bars!)`);

const STEP_MIN = 240; // sample every 4h (00, 04, 08, 12, 16, 20Z)
const rows = [];
for (const fc of fullCoins) {
  // Compact typed arrays across 225 days * 1440 min (~324k bars/coin -> super fast!)
  const N = fc.files.length * 1440;
  const close = new Float64Array(N);
  const qv = new Float64Array(N);
  const tbq = new Float64Array(N);
  const basis = new Float32Array(N);
  const prem = new Float32Array(N);
  const d1 = new Float32Array(N);
  const o02 = new Float32Array(N);
  const o1 = new Float32Array(N);
  const o5 = new Float32Array(N);
  const oi = new Float64Array(N / 5);
  const tAcct = new Float32Array(N / 5);
  const tPos = new Float32Array(N / 5);
  const gLS = new Float32Array(N / 5);
  const takLS = new Float32Array(N / 5);
  const dayStrs = fc.files.map((f) => f.replace('.json', ''));
  let ts0 = 0;

  for (let di = 0; di < fc.files.length; di++) {
    const raw = JSON.parse(await fs.readFile(path.join(BASE, fc.sym, fc.files[di]), 'utf8'));
    const off = di * 1440;
    const kl = raw.klines1m || [], mk = raw.mark1m || [], ix = raw.index1m || [], pr = raw.premium1m || [], bk = raw.book1m || [], m5 = raw.metrics5m || [];
    if (di === 0 && kl[0]) ts0 = Number(kl[0][0]);
    for (let j = 0; j < Math.min(1440, kl.length); j++) {
      close[off + j] = Number(kl[j][4] || 0);
      qv[off + j] = Number(kl[j][6] || 0);
      tbq[off + j] = Number(kl[j][9] || 0);
      const mp = mk[j]?.[4] || 0, ip = ix[j]?.[4] || 0;
      basis[off + j] = mp > 0 && ip > 0 ? ((mp - ip) / ip) * 10_000 : NaN;
      prem[off + j] = pr[j]?.[4] != null ? Number(pr[j][4]) * 10_000 : NaN;
      if (bk[j]) {
        d1[off + j] = Number(bk[j][3] || 0) + Number(bk[j][4] || 0);
        o02[off + j] = Number(bk[j][7] ?? NaN);
        o1[off + j] = Number(bk[j][8] ?? NaN);
        o5[off + j] = Number(bk[j][10] ?? NaN);
      } else { o02[off + j] = NaN; o1[off + j] = NaN; o5[off + j] = NaN; }
    }
    const mOff = di * 288;
    for (let j = 0; j < Math.min(288, m5.length); j++) {
      const m = m5[j];
      if (!m) continue;
      oi[mOff + j] = Number(m.oiBase || 0);
      tAcct[mOff + j] = Number(m.topAcctLS || NaN);
      tPos[mOff + j] = Number(m.topPosLS || NaN);
      gLS[mOff + j] = Number(m.globalAcctLS || NaN);
      takLS[mOff + j] = Number(m.takerLS || NaN);
    }
  }

  // Prefix sums for O(1) CVD over any window
  const qvP = new Float64Array(N + 1);
  const tbqP = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) { qvP[i + 1] = qvP[i] + qv[i]; tbqP[i + 1] = tbqP[i] + tbq[i]; }
  const cvdWin = (i, w) => { const dq = qvP[i + 1] - qvP[i + 1 - w]; return dq > 0 ? (2 * (tbqP[i + 1] - tbqP[i + 1 - w]) - dq) / dq : NaN; };
  const rvWin = (i, w) => {
    const rs = [];
    const step = w > 120 ? 15 : 1;
    for (let j = i - w + step; j <= i; j += step) if (close[j] > 0 && close[j - step] > 0) rs.push(Math.log(close[j] / close[j - step]));
    return rs.length >= 4 ? std(rs) * Math.sqrt(w / step) * 100 : NaN;
  };
  const safeLog = (v) => (v > 0 ? Math.log(v) : NaN);

  for (let i = 4320; i < N - 4321; i += STEP_MIN) {
    const c0 = close[i];
    if (!(c0 > 0 && close[i - 60] > 0 && close[i - 240] > 0 && close[i - 1440] > 0 && close[i - 4320] > 0)) continue;
    const c4 = close[i + 240], c24 = close[i + 1440], c72 = close[i + 4320];
    if (!(c4 > 0 && c24 > 0 && c72 > 0)) continue;
    const mi = Math.floor(i / 5);
    const oiNow = oi[mi], oi1 = oi[mi - 12], oi4 = oi[mi - 48], oi24 = oi[mi - 288];
    const x = [
      (c0 / close[i - 60] - 1) * 100,
      (c0 / close[i - 240] - 1) * 100,
      (c0 / close[i - 1440] - 1) * 100,
      (c0 / close[i - 4320] - 1) * 100,
      rvWin(i, 60),
      rvWin(i, 1440),
      cvdWin(i, 60),
      cvdWin(i, 240),
      cvdWin(i, 1440),
      oiNow > 0 && oi1 > 0 ? (oiNow / oi1 - 1) * 100 : NaN,
      oiNow > 0 && oi4 > 0 ? (oiNow / oi4 - 1) * 100 : NaN,
      oiNow > 0 && oi24 > 0 ? (oiNow / oi24 - 1) * 100 : NaN,
      safeLog(tAcct[mi]),
      safeLog(tPos[mi]),
      safeLog(gLS[mi]),
      safeLog(takLS[mi]),
      o02[i], o1[i], o5[i],
      d1[i] > 0 ? Math.log1p(d1[i]) : NaN,
      basis[i], prem[i]
    ];
    const ts = ts0 + i * 60_000;
    // Also record max-adverse move for 24h long flush check (strictly causal label only!)
    const dayStr = new Date(ts).toISOString().slice(0, 10);
    // Enter at NEXT minute close `i+1` (1m execution delay — zero same-minute lookahead!)
    const e1 = close[i + 1] > 0 ? close[i + 1] : c0;
    rows.push({
      sym: fc.sym, ts, day: dayStr, x,
      y4: Math.max(-0.5, Math.min(0.8, c4 / e1 - 1)),
      y24: Math.max(-0.6, Math.min(1.0, c24 / e1 - 1)),
      y72: Math.max(-0.7, Math.min(1.5, c72 / e1 - 1))
    });
  }
}
console.log(`Extracted ${rows.length} non-overlapping 4h samples from ${fullCoins.length} coins in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// Evaluate cross-sectional L/S quintile (top 20% vs bot 20% per timestamp) net of fees!
function evalCsPortfolio(testRows, preds, yKey, feeRtBps = 14) {
  const byTs = new Map();
  for (let i = 0; i < testRows.length; i++) {
    const t = testRows[i].ts;
    if (!byTs.has(t)) byTs.set(t, []);
    byTs.get(t).push({ p: preds[i], y: testRows[i][yKey], sym: testRows[i].sym });
  }
  const periods = [];
  for (const [, arr] of [...byTs.entries()].sort((a, b) => a[0] - b[0])) {
    if (arr.length < 10) continue;
    arr.sort((a, b) => b.p - a.p);
    const k = Math.max(2, Math.floor(arr.length * 0.2));
    const longRet = mean(arr.slice(0, k).map((x) => x.y));
    const shortRet = mean(arr.slice(-k).map((x) => -x.y));
    // Note: if horizon > 4h, scale down to daily overlapping avg -> simple per-episode return minus RT fee!
    const gross = 0.5 * longRet + 0.5 * shortRet;
    const net = gross - feeRtBps / 10_000;
    periods.push(net);
  }
  const scale = yKey === 'y4' ? 365 * 6 : yKey === 'y24' ? 365 : 365 / 3;
  // Use non-overlapping step count for honest Sharpe on 24h / 72h!
  const stepN = yKey === 'y4' ? 1 : yKey === 'y24' ? 6 : 18;
  const nonOv = periods.filter((_, idx) => idx % stepN === 0);
  const eq = nonOv.reduce((e, r) => e * Math.max(0.1, 1 + r), 1000);
  const sr = std(nonOv) > 0 ? (mean(nonOv) / std(nonOv)) * Math.sqrt(scale) : 0;
  return { eq, retPct: (eq / 1000 - 1) * 100, avgBps: mean(nonOv) * 10_000, sr, n: nonOv.length, ic: corr(preds, testRows.map((r) => r[yKey])), auc: aucScore(testRows.map((r) => (r[yKey] > 0 ? 1 : 0)), preds) };
}

const SPLIT_MS = Date.UTC(2026, 8, 15); // 2026-09-15
const PURGE_MS = 72 * 3_600_000;

for (const yKey of ['y4', 'y24', 'y72']) {
  const hrs = yKey.slice(1);
  console.log(`\n=== HORIZON ${hrs}h (${yKey}) — STRICT 72h PURGED WALK-FORWARD (14bp taker RT, 1m delay!) ===`);
  const folds = [
    ['H1->H2', rows.filter((r) => r.ts <= SPLIT_MS), rows.filter((r) => r.ts >= SPLIT_MS + PURGE_MS)],
    ['H2->H1', rows.filter((r) => r.ts >= SPLIT_MS + PURGE_MS), rows.filter((r) => r.ts <= SPLIT_MS)]
  ];
  for (const [fName, tr, te] of folds) {
    const pp = fitPreproc(tr, FEAT_NAMES.length);
    const Xtr = tr.map((r) => pp.transform(r.x));
    const Xte = te.map((r) => pp.transform(r.x));
    const yTr = tr.map((r) => r[yKey]);
    const yBin = yTr.map((v) => (v > 0 ? 1 : 0));

    const mLog = fitLogistic(Xtr, yBin, 100, 80, 0.08);
    const mRid = fitRidge(Xtr, yTr, 300);
    const mHub = fitHuber(Xtr, yTr, 0.05, 300, 6);
    const mGb = fitBoostedStumps(Xtr, yTr, 25, 0.12);

    console.log(`  [${fName} tr=${tr.length} te=${te.length}]`);
    for (const [mNm, model] of [['Logistic L2', mLog], ['Ridge', mRid], ['Huber 5%', mHub], ['GBDT-Stumps', mGb]]) {
      const preds = Xte.map((x) => model.predict(x));
      const e14 = evalCsPortfolio(te, preds, yKey, 14);
      const e4 = evalCsPortfolio(te, preds, yKey, 4);
      console.log(`    ${mNm.padEnd(12)} | AUC=${e14.auc.toFixed(3)} IC=${(e14.ic >= 0 ? '+' : '') + e14.ic.toFixed(3)} | 14bp: $${e14.eq.toFixed(0).padStart(4)} (${(e14.retPct >= 0 ? '+' : '') + e14.retPct.toFixed(1).padStart(5)}%, SR=${e14.sr.toFixed(2).padStart(5)}, ${e14.avgBps.toFixed(1)}bp/ep) | 4bp maker: ${(e4.retPct >= 0 ? '+' : '') + e4.retPct.toFixed(1)}% (SR=${e4.sr.toFixed(2)})`);
    }
    // Single-feature ablation on H1->H2 only so we see what actually carries ANY signal!
    if (fName === 'H1->H2') {
      const yTe = te.map((r) => r[yKey]);
      const yTeB = yTe.map((v) => (v > 0 ? 1 : 0));
      const fStats = FEAT_NAMES.map((fn, j) => {
        const vals = Xte.map((x) => x[j]);
        return { fn, ic: corr(vals, yTe), auc: aucScore(yTeB, vals) };
      }).sort((a, b) => Math.abs(b.ic) - Math.abs(a.ic));
      console.log('    Top 6 single features (H2 blind OOS |IC|):', fStats.slice(0, 6).map((s) => `${s.fn}:${s.ic >= 0 ? '+' : ''}${s.ic.toFixed(3)}(AUC ${s.auc.toFixed(3)})`).join(' | '));
    }
  }
}

// Bonus: On FLUSH events (ret24h < -10%), test ML vs simple physics rule (oiChg4h < 0) strictly OOS!
console.log('\n=== CAPITULATION FLUSHES (ret24h < -10%) ON 1m HIRES_S3: ML vs SIMPLE `oiChg4h < 0` (24h & 72h, 14bp RT!) ===');
const flTr = rows.filter((r) => r.ts <= SPLIT_MS && r.x[2] < -10);
const flTe = rows.filter((r) => r.ts >= SPLIT_MS + PURGE_MS && r.x[2] < -10);
if (flTr.length >= 30 && flTe.length >= 30) {
  const pp = fitPreproc(flTr, FEAT_NAMES.length);
  const Xtr = flTr.map((r) => pp.transform(r.x)), Xte = flTe.map((r) => pp.transform(r.x));
  for (const yKey of ['y24', 'y72']) {
    const yTr = flTr.map((r) => r[yKey]);
    const mHub = fitHuber(Xtr, yTr, 0.08, 100, 6);
    const pr = Xte.map((x) => mHub.predict(x));
    const avg = (a) => a.length ? (mean(a) * 100 - 0.14) : 0;
    const allR = flTe.map((r) => r[yKey]);
    const oiNeg = flTe.filter((r) => Number.isFinite(r.x[10]) && r.x[10] < 0).map((r) => r[yKey]);
    const oiPos = flTe.filter((r) => Number.isFinite(r.x[10]) && r.x[10] >= 0).map((r) => r[yKey]);
    const mlTop = flTe.filter((_, i) => pr[i] > 0).map((r) => r[yKey]);
    const mlBot = flTe.filter((_, i) => pr[i] <= 0).map((r) => r[yKey]);
    console.log(`  ${yKey} (tr=${flTr.length}, te=${flTe.length}): ALL=${avg(allR).toFixed(2)}% | oi4<0=${avg(oiNeg).toFixed(2)}%(n=${oiNeg.length}) vs oi4>=0=${avg(oiPos).toFixed(2)}%(n=${oiPos.length}) | ML>0=${avg(mlTop).toFixed(2)}%(n=${mlTop.length}) vs ML<=0=${avg(mlBot).toFixed(2)}%(n=${mlBot.length})`);
  }
}
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
