/**
 * PHASE 44C — INSPECT EXACT `PHASE 44` `ML_RIDGE` FEATURE DRIVERS (`H1->H2 +2.10 bp, P95 -27.4 bp`)!
 * Also checks whether `P10_TW` vs `SL_P5` driven by `logSzB02`, `halfSpr`, or `sqrtImp` beats static `+5 bp`
 * in **BOTH** `H1` and `H2`!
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
function simParent(fr, i0, sd, sz, offBps) {
  const refPx = fr[i0].o; let rem = sz, cost = 0, cur = i0;
  for (const w of [30, 30, 60]) {
    if (rem <= 1) break; const bp = fr[cur].o; if (!(bp > 0)) break;
    const fp = fr[Math.max(0, cur - 1)];
    const lim = sd === 'BUY' ? bp * (1 - offBps / 10_000) : bp * (1 + offBps / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    let qA = 0.04 * Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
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
function simSliced(fr, i0, sd, sz, offBps, b02) {
  const refPx = fr[i0].o; const nSl = Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
  const part = sz / nSl; let cost = 0, cp = 0;
  for (let s = 0; s < nSl; s++) {
    const st = Math.min(fr.length - 30, i0 + s * 5), bp = fr[st].o; if (!(bp > 0)) continue;
    const fp = fr[Math.max(0, st - 1)];
    const lim = sd === 'BUY' ? bp * (1 - offBps / 10_000) : bp * (1 + offBps / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    let qA = 0.04 * Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
    const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    let rem = part; const en = Math.min(fr.length - 2, st + 25);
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
function fitRidge(X, y, lam = 400) {
  const D = X[0].length;
  const XtX = Array.from({ length: D + 1 }, (_, r) => Array.from({ length: D + 1 }, (_, c) => (r === c && r < D ? lam : 0)));
  const Xty = new Float64Array(D + 1);
  for (let i = 0; i < X.length; i++) {
    const yc = Math.max(-200, Math.min(200, y[i])), xi = X[i];
    for (let r = 0; r < D; r++) { Xty[r] += xi[r] * yc; for (let c = 0; c < D; c++) XtX[r][c] += xi[r] * xi[c]; XtX[r][D] += xi[r]; XtX[D][r] += xi[r]; }
    Xty[D] += yc; XtX[D][D] += 1;
  }
  return solveLinear(XtX, Array.from(Xty));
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
  const FEAT = ['logSzB02','halfSpr','sqrtImp','obi02','obi5','tkr1m','rv30','isBuy'];
  const startTs = Date.UTC(2026, 6, 15), h1End = Date.UTC(2026, 9, 4), h2Start = Date.UTC(2026, 9, 5);
  const eps = [];
  for (const sym of syms) {
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 35; i < fr.length - 175; i++) {
      const f = fr[i]; if (f.ts < startTs || (f.ts >= h1End && f.ts < h2Start)) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 4 !== 0) continue;
      const fp = fr[Math.max(0, i - 1)];
      const rets = []; for (let k = i - 30; k < i; k++) if (fr[k - 1].c > 0 && fr[k].c > 0) rets.push(Math.log(fr[k].c / fr[k - 1].c) * 10_000);
      const rv30 = rets.length >= 10 ? std(rets) : 12;
      for (const sz of [1_000, 10_000, 50_000, 100_000]) {
        for (const sd of ['BUY', 'SELL']) {
          const dS = sd === 'BUY' ? 1 : -1;
          const b02 = Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
          const imp = estimateBookImpactBps(sz, sd, fp);
          const x = [Math.log10(sz / b02), imp.halfSpreadBps, Math.sqrt(imp.impactBps), dS * (fp.obi02 || 0), dS * (fp.obi5 || 0), dS * (fp.takerImb1m || 0), rv30, dS];
          const p5 = simParent(fr, i, sd, sz, 5), p10 = simParent(fr, i, sd, sz, 10);
          const s5 = simSliced(fr, i, sd, sz, 5, b02), s10 = simSliced(fr, i, sd, sz, 10, b02);
          eps.push({ h1: f.ts < h1End, sz, ratio: sz / b02, halfSpr: imp.halfSpreadBps, imp: imp.impactBps, rv30, x, p5, p10, s5, s10, ad: sz / b02 <= 0.05 ? p5 : s5 });
        }
      }
    }
  }
  const h1 = eps.filter((e) => e.h1), h2 = eps.filter((e) => !e.h1);
  // Inspect weights of (P10 - ADAPT) and (SL5 - P5) on H1 and H2
  for (const [nm, arr] of [['H1', h1], ['H2', h2]]) {
    const D = FEAT.length;
    const mu = Array.from({ length: D }, (_, j) => mean(arr.map((r) => r.x[j])));
    const sd = Array.from({ length: D }, (_, j) => Math.max(1e-5, std(arr.map((r) => r.x[j]))));
    const norm = (x) => x.map((v, j) => Math.max(-4, Math.min(4, (v - mu[j]) / sd[j])));
    const X = arr.map((r) => norm(r.x));
    const bS5P5 = fitRidge(X, arr.map((r) => r.s5 - r.p5), 400);
    const bS10S5 = fitRidge(X, arr.map((r) => r.s10 - r.s5), 400);
    console.log(`\n[${nm}] SL5-P5 (<0 => SL5 wins) weights:`, FEAT.map((f, j) => `${f}:${bS5P5[j].toFixed(2)}`).join(' '), `int:${bS5P5[D].toFixed(2)}`);
    console.log(`[${nm}] SL10-SL5 (<0 => +10 wins) weights:`, FEAT.map((f, j) => `${f}:${bS10S5[j].toFixed(2)}`).join(' '), `int:${bS10S5[D].toFixed(2)}`);
  }
  // Test pure ratio threshold sweep (is ADAPT_CHILD_FRAC=0.05 optimal or 0.02 / 0.03 / 0.01?)
  console.log('\n[RATIO THRESHOLD SWEEP] ADAPT(sz/b02 <= T ? P5 : SL5):');
  for (const T of [0, 0.01, 0.02, 0.03, 0.05, 0.08, 0.12, 0.25, 0.50, 999]) {
    const fn = (r) => r.ratio <= T ? r.p5 : r.s5;
    console.log(`  T=${String(T).padEnd(3)} | ALL=${mean(eps.map(fn)).toFixed(2)} | H1=${mean(h1.map(fn)).toFixed(2)} | H2=${mean(h2.map(fn)).toFixed(2)}`);
  }
  // Test simple 1-feature spread/impact rule: P5 vs SL5 when impact >= X?
  console.log('\n[IMPACT RULE] (imp >= X ? SL5 : P5):');
  for (const X of [0, 2, 5, 10, 20, 40]) {
    const fn = (r) => r.imp >= X ? r.s5 : r.p5;
    console.log(`  imp>=${String(X).padEnd(2)} | ALL=${mean(eps.map(fn)).toFixed(2)} | H1=${mean(h1.map(fn)).toFixed(2)} | H2=${mean(h2.map(fn)).toFixed(2)}`);
  }
  // Test ALWAYS SL_P5 + wide spread override (+10bp when halfSpr >= S)?
  console.log('\n[ALL SL5 + WIDE-SPREAD +10bp] (halfSpr >= S ? SL10 : SL5):');
  for (const S of [2, 5, 10, 20, 999]) {
    const fn = (r) => r.halfSpr >= S ? r.s10 : r.s5;
    console.log(`  spr>=${String(S).padEnd(3)} | ALL=${mean(eps.map(fn)).toFixed(2)} | H1=${mean(h1.map(fn)).toFixed(2)} | H2=${mean(h2.map(fn)).toFixed(2)}`);
  }
  console.log('=== PHASE 44C DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
