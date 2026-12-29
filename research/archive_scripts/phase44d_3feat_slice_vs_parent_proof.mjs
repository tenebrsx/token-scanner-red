/**
 * PHASE 44D — BIDIRECTIONAL BLIND PROOF OF THE 3-FEATURE `SLICE (SL5)` vs `PARENT (P5)` LAW!
 *
 * Strictly zero `TAKER`, zero `+10bp` overfit, zero `KNIFE_DODGE`.
 * Compares:
 *   - `ADAPT_T05` (`sz/b02 <= 0.05 ? P5 : SL5`) — current live rule (minus KD)
 *   - `DIFF_3F` (`logSzB02, halfSpr, rv30` -> `P5` vs `SL5`, 4 params total!)
 *   - `DIFF_2F` (`logSzB02, halfSpr` -> `P5` vs `SL5`, 3 params total!)
 *   - `SIMPLE_RULE` (`sz/b02 <= 0.05 || (halfSpr >= S && sz/b02 <= R) ? P5 : SL5`)
 * Evaluates BOTH `H1→H2` AND `H2→H1` blind + `P95` + `1,000`-trial day-block bootstrap `P5`!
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
function simParent(fr, i0, sd, sz, offBps = 5) {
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
function simSliced(fr, i0, sd, sz, b02, offBps = 5) {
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
function bootP5(te, diffs) {
  const byDay = {};
  for (let i = 0; i < te.length; i++) { const o = byDay[te[i].day] || (byDay[te[i].day] = { s: 0, c: 0 }); o.s += diffs[i]; o.c++; }
  const ds = Object.values(byDay); let seed = 42; const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const outs = [];
  for (let t = 0; t < 1000; t++) { let s = 0, c = 0; for (let k = 0; k < ds.length; k++) { const d = ds[Math.floor(rnd() * ds.length)]; s += d.s; c += d.c; } outs.push(s / c); }
  return pct(outs, 0.05);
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
      const fp = fr[Math.max(0, i - 1)], day = d.toISOString().slice(0, 10);
      const rets = []; for (let k = i - 30; k < i; k++) if (fr[k - 1].c > 0 && fr[k].c > 0) rets.push(Math.log(fr[k].c / fr[k - 1].c) * 10_000);
      const rv30 = rets.length >= 10 ? std(rets) : 12;
      for (const sz of [1_000, 10_000, 50_000, 100_000]) {
        for (const sd of ['BUY', 'SELL']) {
          const b02 = Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
          const imp = estimateBookImpactBps(sz, sd, fp);
          eps.push({
            h1: f.ts < h1End, day, sz, ratio: sz / b02, halfSpr: imp.halfSpreadBps, rv30,
            x3: [Math.log10(sz / b02), imp.halfSpreadBps, rv30],
            p5: simParent(fr, i, sd, sz, 5), s5: simSliced(fr, i, sd, sz, b02, 5),
            ad: sz / b02 <= 0.05 ? simParent(fr, i, sd, sz, 5) : simSliced(fr, i, sd, sz, b02, 5)
          });
        }
      }
    }
  }
  const h1 = eps.filter((e) => e.h1), h2 = eps.filter((e) => !e.h1);

  const testModel = (label, tr, te, dims) => {
    const mu = dims.map((j) => mean(tr.map((r) => r.x3[j])));
    const sd = dims.map((j) => Math.max(1e-5, std(tr.map((r) => r.x3[j]))));
    const norm = (x) => dims.map((j, k) => Math.max(-4, Math.min(4, (x[j] - mu[k]) / sd[k])));
    const beta = fitRidge(tr.map((r) => norm(r.x3)), tr.map((r) => r.s5 - r.p5), 500);
    const chosen = te.map((r) => { const xn = norm(r.x3); let v = beta[dims.length]; for (let k = 0; k < dims.length; k++) v += beta[k] * xn[k]; return v < 0 ? r.s5 : r.p5; });
    const diffs = te.map((r, i) => r.ad - chosen[i]);
    const p5 = bootP5(te, diffs);
    const perSz = [1_000, 10_000, 50_000, 100_000].map((sz) => {
      const idxs = []; for (let i = 0; i < te.length; i++) if (te[i].sz === sz) idxs.push(i);
      return `$${sz/1000}k:${mean(idxs.map((i)=>chosen[i])).toFixed(2)}vs${mean(idxs.map((i)=>te[i].ad)).toFixed(2)}`;
    }).join(' | ');
    console.log(`[${label}] ML=${mean(chosen).toFixed(2)} vs AD=${mean(te.map(r=>r.ad)).toFixed(2)} (d=${mean(diffs)>=0?'+':''}${mean(diffs).toFixed(2)}, P5=${p5>=0?'+':''}${p5.toFixed(2)}) | P95:${pct(chosen,0.95).toFixed(1)} vs ${pct(te.map(r=>r.ad),0.95).toFixed(1)} | w=${beta.map(b=>b.toFixed(2)).join(',')}`);
    console.log(`   ${perSz}`);
  };
  console.log('=== PHASE 44D: 2-FEAT & 3-FEAT SLICE vs PATIENT PARENT PROOF ===');
  testModel('2F H1->H2', h1, h2, [0, 1]);
  testModel('2F H2->H1', h2, h1, [0, 1]);
  testModel('3F H1->H2', h1, h2, [0, 1, 2]);
  testModel('3F H2->H1', h2, h1, [0, 1, 2]);

  console.log('\n[SIMPLE 0-ML RULE] (ratio <= 0.05 || (halfSpr >= S && ratio <= R) ? P5 : SL5):');
  for (const S of [3, 5, 8, 12]) {
    for (const R of [0.15, 0.30, 0.60, 1.50]) {
      const fn = (r) => (r.ratio <= 0.05 || (r.halfSpr >= S && r.ratio <= R)) ? r.p5 : r.s5;
      const d1 = mean(h1.map((r) => r.ad - fn(r))), d2 = mean(h2.map((r) => r.ad - fn(r)));
      const p5All = bootP5(eps, eps.map((r) => r.ad - fn(r)));
      console.log(`  S>=${String(S).padEnd(2)} R<=${R.toFixed(2)} | ALL=${mean(eps.map(fn)).toFixed(2)} (AD 24.07, P95 ${pct(eps.map(fn),0.95).toFixed(1)} vs 178.8) | dH1=${d1>=0?'+':''}${d1.toFixed(2)} dH2=${d2>=0?'+':''}${d2.toFixed(2)} | bootP5=${p5All>=0?'+':''}${p5All.toFixed(2)}`);
    }
  }
  console.log('=== PHASE 44D DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
