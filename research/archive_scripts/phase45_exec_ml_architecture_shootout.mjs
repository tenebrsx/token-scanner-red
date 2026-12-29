/**
 * PHASE 45 — EXECUTION ML ARCHITECTURE SHOOTOUT (`156,480` Real `1m` `bookDepth` Orders!)
 *
 * Strictly causal (`<= i-1`), ZERO `TAKER`, `q=0.04`, `0.5x` opp vol, walk-slip-only `perm=0.35x`.
 * Evaluates EVERY architecture on **3 independent blind gates**:
 *   1. Forward `H1 → H2` (`Jul 15→Oct 4` train, `Oct 5→Dec 25` blind test)
 *   2. Reverse `H2 → H1`
 *   3. `5-Fold` Leave-4-Coins-Out (`LOCO`) unseen-coin CV across all `20` alts!
 * Reports: `mean`, `Δ vs ADAPT_v1`, `Δ vs ADAPT_v2`, seeded day-block `bootP5`, `P95`, and `CVaR95`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * q)))]; };
const cvar = (arr, q = 0.95) => { const s = [...arr].sort((a, b) => a - b); const k = Math.min(s.length - 1, Math.floor(s.length * q)); return mean(s.slice(k)); };
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

function twapCost(fr, refPx, cur, rem, sd, pf = 0.35, slices = 6, stepMin = 5) {
  const part = rem / slices; let cost = 0, perm = 0;
  for (let s = 0; s < slices; s++) {
    const k = Math.min(fr.length - 2, cur + s * stepMin);
    const imp = estimateBookImpactBps(part, sd, fr[Math.max(0, k - 1)]);
    cost += part * ((sd === 'BUY' ? (fr[k].o - refPx) / refPx : (refPx - fr[k].o) / refPx) * 10_000 + perm + imp.totalBps + 5.0);
    perm += pf * imp.impactBps;
  }
  return cost;
}

function simParent(fr, i0, sd, sz, offBps = 5, wins = [30, 30, 60], qFrac = 0.04) {
  const refPx = fr[i0].o; let rem = sz, cost = 0, cur = i0;
  for (const w of wins) {
    if (rem <= 1) break; const bp = fr[cur].o; if (!(bp > 0)) break;
    const fp = fr[Math.max(0, cur - 1)];
    const lim = sd === 'BUY' ? bp * (1 - offBps / 10_000) : bp * (1 + offBps / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    let qA = qFrac * Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
    const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    const end = Math.min(fr.length - 35, cur + w);
    for (let k = cur; k < end && rem > 1; k++) {
      const f = fr[k]; if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      let av = (sd === 'BUY' ? Math.max(0, (f.qv || 0) - (f.tbq || 0)) : ((f.tbq || 0) > 0 ? f.tbq : (f.qv || 0) * 0.4)) * 0.5;
      if (qA > 0) { const b = Math.min(qA, av); qA -= b; av -= b; }
      if (av > 0) { const t = Math.min(rem, av); cost += t * (ld + 2.0); rem -= t; }
    }
    cur = end;
  }
  if (rem > 1) cost += twapCost(fr, refPx, cur, rem, sd);
  return cost / sz;
}

function simSlicedN(fr, i0, sd, sz, nSl, stepMin = 5, waitMin = 25, offBps = 5, qFrac = 0.04) {
  const refPx = fr[i0].o;
  const part = sz / nSl; let cost = 0, cp = 0;
  for (let s = 0; s < nSl; s++) {
    const st = Math.min(fr.length - 50, i0 + s * stepMin), bp = fr[st].o; if (!(bp > 0)) continue;
    const fp = fr[Math.max(0, st - 1)];
    const lim = sd === 'BUY' ? bp * (1 - offBps / 10_000) : bp * (1 + offBps / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    let qA = qFrac * Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
    const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    let rem = part; const en = Math.min(fr.length - 2, st + waitMin);
    for (let k = st; k < en && rem > 1; k++) {
      const f = fr[k]; if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      let av = (sd === 'BUY' ? Math.max(0, (f.qv || 0) - (f.tbq || 0)) : ((f.tbq || 0) > 0 ? f.tbq : (f.qv || 0) * 0.4)) * 0.5;
      if (qA > 0) { const b = Math.min(qA, av); qA -= b; av -= b; }
      if (av > 0) { const t = Math.min(rem, av); cost += t * (ld + cp + 2.0); rem -= t; }
    }
    if (rem > 1) {
      const imp = estimateBookImpactBps(rem, sd, fr[Math.max(0, en - 1)]);
      cost += rem * (((sd === 'BUY' ? (fr[en].o - refPx) / refPx : (refPx - fr[en].o) / refPx) * 10_000) + cp + imp.totalBps + 5.0);
      cp += 0.35 * imp.impactBps;
    }
  }
  return cost / sz;
}

function solveLinear(A, b) {
  const n = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let piv = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    [M[i], M[piv]] = [M[piv], M[i]];
    const div = M[i][i] || 1e-9; for (let c = i; c <= n; c++) M[i][c] /= div;
    for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i]; for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; }
  }
  return M.map((row) => row[n]);
}

function fitWeightedRidge(X, y, w, lam = 400) {
  const D = X[0].length;
  const XtX = Array.from({ length: D + 1 }, (_, r) => Array.from({ length: D + 1 }, (_, c) => (r === c && r < D ? lam : 0)));
  const Xty = new Float64Array(D + 1);
  for (let i = 0; i < X.length; i++) {
    const wi = w ? w[i] : 1, yi = y[i], xi = X[i];
    for (let r = 0; r < D; r++) {
      Xty[r] += wi * xi[r] * yi;
      for (let c = 0; c < D; c++) XtX[r][c] += wi * xi[r] * xi[c];
      XtX[r][D] += wi * xi[r]; XtX[D][r] += wi * xi[r];
    }
    Xty[D] += wi * yi; XtX[D][D] += wi;
  }
  return solveLinear(XtX, Array.from(Xty));
}

// Iteratively Reweighted Least Squares (IRLS) Huber Ridge — immune to MAGMA-style runaway tails!
function fitHuberRidge(X, y, lam = 400, delta = 15, iters = 6) {
  const D = X[0].length;
  let beta = fitWeightedRidge(X, y.map((v) => Math.max(-100, Math.min(100, v))), null, lam);
  for (let it = 0; it < iters; it++) {
    const w = new Float64Array(X.length);
    for (let i = 0; i < X.length; i++) {
      let pr = beta[D]; for (let j = 0; j < D; j++) pr += beta[j] * X[i][j];
      const ar = Math.abs(y[i] - pr);
      w[i] = ar <= delta ? 1 : delta / ar;
    }
    beta = fitWeightedRidge(X, y, w, lam);
  }
  return beta;
}

// Cost-sensitive L2 Logistic optimizing P(y < 0) weighted by min(50, |y|)
function fitCostWeightedLogit(X, diffArr, lam = 80, iters = 120) {
  const D = X[0].length;
  const w = new Float64Array(D); let b = 0;
  const wt = diffArr.map((d) => Math.min(50, Math.abs(d)));
  const wSum = wt.reduce((s, v) => s + v, 0) || 1;
  const tgt = diffArr.map((d) => (d < 0 ? 1 : 0)); // 1 => first action (SL5) better!
  for (let ep = 0; ep < iters; ep++) {
    const gw = new Float64Array(D); let gb = 0;
    for (let i = 0; i < X.length; i++) {
      let z = b; for (let j = 0; j < D; j++) z += w[j] * X[i][j];
      const g = wt[i] * (sigmoid(z) - tgt[i]);
      gb += g; for (let j = 0; j < D; j++) gw[j] += g * X[i][j];
    }
    const lr = 0.25 / (1 + ep * 0.008);
    b -= lr * (gb / wSum);
    for (let j = 0; j < D; j++) w[j] -= lr * ((gw[j] + lam * w[j]) / wSum);
  }
  return [...w, b];
}

// Pinball Q90 gradient descent for CVaR/tail-risk execution utility
function fitQuantile(X, y, q = 0.90, lam = 20, iters = 140) {
  const D = X[0].length;
  const w = new Float64Array(D);
  let b = pct(y, q);
  for (let ep = 0; ep < iters; ep++) {
    const gw = new Float64Array(D); let gb = 0;
    for (let i = 0; i < X.length; i++) {
      let pr = b; for (let j = 0; j < D; j++) pr += w[j] * X[i][j];
      const g = (y[i] - pr) >= 0 ? -q : (1 - q);
      gb += g; for (let j = 0; j < D; j++) gw[j] += g * X[i][j];
    }
    const lr = 1.2 / (1 + ep * 0.02);
    b -= lr * (gb / X.length);
    for (let j = 0; j < D; j++) w[j] -= lr * ((gw[j] + lam * w[j]) / X.length);
  }
  return [...w, b];
}

// Interpretable depth-2 regression tree on exact residual (SL5 - P5)
function fitDepth2Tree(tr, featIdxList) {
  const bestSplit = (rows) => {
    let best = { gain: 0, j: -1, thr: 0, lVal: mean(rows.map((r) => r.d5)), rVal: 0 };
    const totSum = rows.reduce((s, r) => s + r.d5, 0);
    const baseScore = (totSum * totSum) / Math.max(1, rows.length);
    for (const j of featIdxList) {
      const vals = rows.map((r) => r.x14[j]);
      for (const q of [0.15, 0.30, 0.50, 0.70, 0.85]) {
        const thr = pct(vals, q);
        let lN = 0, lS = 0, rN = 0, rS = 0;
        for (const r of rows) {
          if (r.x14[j] <= thr) { lN++; lS += r.d5; } else { rN++; rS += r.d5; }
        }
        if (lN < 500 || rN < 500) continue;
        const sc = (lS * lS) / lN + (rS * rS) / rN;
        if (sc - baseScore > best.gain) best = { gain: sc - baseScore, j, thr, lVal: lS / lN, rVal: rS / rN };
      }
    }
    return best;
  };
  const root = bestSplit(tr);
  if (root.j < 0) return () => root.lVal;
  const L = tr.filter((r) => r.x14[root.j] <= root.thr);
  const R = tr.filter((r) => r.x14[root.j] > root.thr);
  const lb = bestSplit(L), rb = bestSplit(R);
  return (r) => {
    if (r.x14[root.j] <= root.thr) return lb.j < 0 ? root.lVal : (r.x14[lb.j] <= lb.thr ? lb.lVal : lb.rVal);
    return rb.j < 0 ? root.rVal : (r.x14[rb.j] <= rb.thr ? rb.lVal : rb.rVal);
  };
}

function makeNormalizer(tr, idxs) {
  const mu = idxs.map((j) => mean(tr.map((r) => r.x14[j])));
  const sd = idxs.map((j) => Math.max(1e-5, std(tr.map((r) => r.x14[j]))));
  return (r) => idxs.map((j, k) => Math.max(-4, Math.min(4, (r.x14[j] - mu[k]) / sd[k])));
}
const dot = (beta, xn) => { let s = beta[xn.length]; for (let j = 0; j < xn.length; j++) s += beta[j] * xn[j]; return s; };

function bootP5(rows, diffs) {
  const byDay = {};
  for (let i = 0; i < rows.length; i++) { const o = byDay[rows[i].day] || (byDay[rows[i].day] = { s: 0, c: 0 }); o.s += diffs[i]; o.c++; }
  const ds = Object.values(byDay); let seed = 42;
  const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const outs = [];
  for (let t = 0; t < 1000; t++) {
    let s = 0, c = 0; for (let k = 0; k < ds.length; k++) { const d = ds[Math.floor(rnd() * ds.length)]; s += d.s; c += d.c; }
    outs.push(c > 0 ? s / c : 0);
  }
  return pct(outs, 0.05);
}

const F8 = [0, 1, 2, 3, 4, 5, 7, 13];
const F14 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

function runPolicyFactory(name, tr, te) {
  if (name === 'ADAPT_v1') return te.map((r) => r.ad1);
  if (name === 'ADAPT_v2') return te.map((r) => r.ad2);
  if (name === 'P5_ONLY') return te.map((r) => r.acts.P5);
  if (name === 'SL5_W25_ONLY') return te.map((r) => r.acts.SL5_W25);
  if (name === 'SL5_W45_ONLY') return te.map((r) => r.acts.SL5_W45);
  if (name === 'SL2_10m_ONLY') return te.map((r) => r.acts.SL2_W35);
  if (name === 'PAIR_RIDGE_8F') {
    const nm = makeNormalizer(tr, F8);
    const b = fitWeightedRidge(tr.map(nm), tr.map((r) => Math.max(-200, Math.min(200, r.d5))), null, 400);
    return te.map((r) => (dot(b, nm(r)) < 0 ? r.acts.SL5_W25 : r.acts.P5));
  }
  if (name === 'PAIR_HUBER_8F') {
    const nm = makeNormalizer(tr, F8);
    const b = fitHuberRidge(tr.map(nm), tr.map((r) => r.d5), 400, 15);
    return te.map((r) => (dot(b, nm(r)) < 0 ? r.acts.SL5_W25 : r.acts.P5));
  }
  if (name === 'INTERACT_HUBER') {
    const nm = makeNormalizer(tr, F14);
    const b = fitHuberRidge(tr.map(nm), tr.map((r) => r.d5), 600, 15);
    return te.map((r) => (dot(b, nm(r)) < 0 ? r.acts.SL5_W25 : r.acts.P5));
  }
  if (name === 'LOGIT_SIGN_8F') {
    const nm = makeNormalizer(tr, F8);
    const b = fitCostWeightedLogit(tr.map(nm), tr.map((r) => r.d5), 80);
    return te.map((r) => (sigmoid(dot(b, nm(r))) >= 0.5 ? r.acts.SL5_W25 : r.acts.P5));
  }
  if (name === 'DEPTH_TREE_2') {
    const fn = fitDepth2Tree(tr, [0, 1, 2, 7, 10, 11]);
    return te.map((r) => (fn(r) < 0 ? r.acts.SL5_W25 : r.acts.P5));
  }
  if (name === 'CVAR_Q90_HUBER') {
    const nm = makeNormalizer(tr, F8);
    const xTr = tr.map(nm);
    const bE = fitHuberRidge(xTr, tr.map((r) => r.d5), 400, 15);
    const bQ = fitQuantile(xTr, tr.map((r) => r.d5), 0.90, 20);
    // Combined risk-aware utility: expected diff + 0.15 * Q90 diff
    return te.map((r) => { const xn = nm(r); return (dot(bE, xn) + 0.15 * dot(bQ, xn)) < 0 ? r.acts.SL5_W25 : r.acts.P5; });
  }
  if (name === 'MULTI_5ACT_HUBER') {
    const keys = ['P5', 'P10', 'SL2_W35', 'SL5_W25', 'SL5_W45'];
    const nm = makeNormalizer(tr, F14);
    const xTr = tr.map(nm);
    const models = keys.map((k) => fitHuberRidge(xTr, tr.map((r) => r.acts[k] - r.ad1), 600, 15));
    return te.map((r) => {
      const xn = nm(r); let best = 0, bv = 1e9;
      for (let a = 0; a < keys.length; a++) { const v = dot(models[a], xn); if (v < bv) { bv = v; best = a; } }
      return r.acts[keys[best]];
    });
  }
  if (name === 'CHILD_COUNT_HUBER') {
    const keys = ['P5', 'SL2_W35', 'SL4_W25', 'SL8_W25', 'SL12_W25'];
    const nm = makeNormalizer(tr, F14);
    const xTr = tr.map(nm);
    const models = keys.map((k) => fitHuberRidge(xTr, tr.map((r) => r.acts[k] - r.ad1), 600, 15));
    return te.map((r) => {
      const xn = nm(r); let best = 0, bv = 1e9;
      for (let a = 0; a < keys.length; a++) { const v = dot(models[a], xn); if (v < bv) { bv = v; best = a; } }
      return r.acts[keys[best]];
    });
  }
  return te.map((r) => r.ad2);
}

async function main() {
  const juneAdv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let qSum = 0, n = 0; for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5e6) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  const syms = [...juneAdv.slice(0, 10).map((x) => x[1]), ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])];
  const startTs = Date.UTC(2026, 6, 15), h1End = Date.UTC(2026, 9, 4), h2Start = Date.UTC(2026, 9, 5);
  const eps = [];
  for (const sym of syms) {
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 35; i < fr.length - 175; i++) {
      const f = fr[i]; if (f.ts < startTs || (f.ts >= h1End && f.ts < h2Start)) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 4 !== 0) continue;
      const fp = fr[Math.max(0, i - 1)], fp5 = fr[Math.max(0, i - 6)], day = d.toISOString().slice(0, 10);
      const rets = []; for (let k = i - 30; k < i; k++) if (fr[k - 1].c > 0 && fr[k].c > 0) rets.push(Math.log(fr[k].c / fr[k - 1].c) * 10_000);
      const rv30 = rets.length >= 10 ? std(rets) : 12;
      const ret15m = fr[i - 15].c > 0 ? ((fp.c / fr[i - 15].c) - 1) * 10_000 : 0;
      for (const sz of [1_000, 10_000, 50_000, 100_000]) {
        for (const sd of ['BUY', 'SELL']) {
          const dS = sd === 'BUY' ? 1 : -1;
          const b02 = Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
          const b1 = Math.max(b02, sd === 'BUY' ? (fp.bid1Usd || b02) : (fp.ask1Usd || b02));
          const bPrev = Math.max(1000, sd === 'BUY' ? (fp5.bid02Usd || b02) : (fp5.ask02Usd || b02));
          const pull5m = Math.max(-1, Math.min(2, (b02 - bPrev) / bPrev));
          const imp = estimateBookImpactBps(sz, sd, fp);
          const ratio = sz / b02;
          const logR = Math.log10(ratio);
          const hs = imp.halfSpreadBps;
          const dynN = Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
          const acts = {
            P5: simParent(fr, i, sd, sz, 5),
            P10: simParent(fr, i, sd, sz, 10),
            SL2_W35: simSlicedN(fr, i, sd, sz, 2, 10, 35, 5),
            SL4_W25: simSlicedN(fr, i, sd, sz, 4, 5, 25, 5),
            SL8_W25: simSlicedN(fr, i, sd, sz, 8, 5, 25, 5),
            SL12_W25: simSlicedN(fr, i, sd, sz, 12, 5, 25, 5),
            SL5_W25: simSlicedN(fr, i, sd, sz, dynN, 5, 25, 5),
            SL5_W45: simSlicedN(fr, i, sd, sz, dynN, 5, 45, 5)
          };
          if (Object.values(acts).some((v) => !Number.isFinite(v))) continue;
          const ad1 = ratio <= 0.05 ? acts.P5 : acts.SL5_W25;
          const ad2 = (ratio <= 0.05 || (hs >= 8 && ratio <= 1.50)) ? acts.P5 : acts.SL5_W25;
          // x14: [0]logR [1]hs [2]sqrtImp [3]obi02 [4]obi5 [5]tkr1m [6]pull5m [7]rv30 [8]dS*ret15m
          //      [9]log(b1/b02) [10]logR*hs [11]logR*rv30 [12]hs/sqrt(rv30+1) [13]isBuy
          const x14 = [
            logR, hs, Math.sqrt(imp.impactBps), dS * (fp.obi02 || 0), dS * (fp.obi5 || 0),
            dS * (fp.takerImb1m || 0), pull5m, rv30, dS * ret15m, Math.log(b1 / b02),
            logR * hs, logR * rv30, hs / Math.sqrt(rv30 + 1), dS
          ];
          eps.push({ sym, h1: f.ts < h1End, day, sz, ratio, hs, rv30, x14, acts, ad1, ad2, d5: acts.SL5_W25 - acts.P5 });
        }
      }
    }
  }
  const h1 = eps.filter((e) => e.h1), h2 = eps.filter((e) => !e.h1);
  console.log(`=== PHASE 45 EXECUTION ML SHOOTOUT | N=${eps.length} (H1=${h1.length}, H2=${h2.length}, 20 coins) ===`);
  const POLICIES = [
    'ADAPT_v1', 'ADAPT_v2', 'P5_ONLY', 'SL2_10m_ONLY', 'SL5_W25_ONLY', 'SL5_W45_ONLY',
    'PAIR_RIDGE_8F', 'PAIR_HUBER_8F', 'INTERACT_HUBER', 'LOGIT_SIGN_8F',
    'DEPTH_TREE_2', 'CVAR_Q90_HUBER', 'MULTI_5ACT_HUBER', 'CHILD_COUNT_HUBER'
  ];

  // Build 5-fold Leave-4-Coins-Out splits
  const folds = Array.from({ length: 5 }, (_, k) => new Set(syms.filter((_, i) => i % 5 === k)));
  console.log('\nMODEL              | H1->H2(d v1/v2, P5)      | H2->H1(d v1/v2, P5)      | LOCO-20c(d v1/v2, P5)    | P95/CVaR95');
  console.log('-'.repeat(118));
  for (const name of POLICIES) {
    const c12 = runPolicyFactory(name, h1, h2);
    const c21 = runPolicyFactory(name, h2, h1);
    const locoCosts = new Float64Array(eps.length);
    for (const fSet of folds) {
      const tr = eps.filter((e) => !fSet.has(e.sym));
      const teIdx = []; for (let i = 0; i < eps.length; i++) if (fSet.has(eps[i].sym)) teIdx.push(i);
      const te = teIdx.map((i) => eps[i]);
      const out = runPolicyFactory(name, tr, te);
      teIdx.forEach((origI, j) => { locoCosts[origI] = out[j]; });
    }
    const fmt = (rows, costs) => {
      const dv1 = rows.map((r, i) => r.ad1 - costs[i]);
      const dv2 = rows.map((r, i) => r.ad2 - costs[i]);
      const p5 = bootP5(rows, dv1);
      return `${mean(dv1)>=0?'+':''}${mean(dv1).toFixed(2)}/${mean(dv2)>=0?'+':''}${mean(dv2).toFixed(2)} (${p5>=0?'+':''}${p5.toFixed(2)})`.padEnd(24);
    };
    const lArr = Array.from(locoCosts);
    console.log(`${name.padEnd(18)} | ${fmt(h2, c12)} | ${fmt(h1, c21)} | ${fmt(eps, lArr)} | ${pct(lArr,0.95).toFixed(1)}/${cvar(lArr,0.95).toFixed(1)}`);
  }
  console.log('=== PHASE 45 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
