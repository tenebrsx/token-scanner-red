/**
 * PHASE 35C — FORENSIC AUDIT OF `ML_RIDGE` (`+0.98 bp`, `100%` WIN ON `29,520` BLIND H2 ORDERS!)
 *
 * Before believing a SINGLE bp, try HARD to destroy `ML_RIDGE`!
 *   1. Inspect what exact features/thresholds made `ML_RIDGE` choose `TAKER` (14%), `P0/P12`, `SL_P5/12`.
 *   2. Check **why** `ML_RIDGE` lost `-3.02 bp` at `$1k` while crushing `$10k` (`+3.33 bp`) & `$50k` (`+2.63 bp`)!
 *   3. Check **funding-hour bias** (`00/08/16Z` vs non-funding `04/12/20Z`!) — huge sanity check!
 *   4. Test **Per-Feature Interaction Ridge (`log(clip/b02)`, `rv30*isPassive`, `walkImp^2`)** AND
 *      **Pure Non-ML Distilled Rule (`TAKER` if `impTotal < T`, else `ADAPT`)**!
 *   5. Test **REVERSE (`H2` train -> `H1` BLIND!)** — if it works BOTH ways (`H1→H2` AND `H2→H1`), it's REAL physics, NOT regime luck!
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

async function pickCausalUniverse() {
  const juneAdv = [];
  for (const f of (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json'))) {
    const s = f.replace('.json', ''); if (STABLES.has(s) || s === 'BTCUSDT') continue;
    const arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    let qSum = 0, n = 0; for (const r of arr) { const dk = new Date(r[0]).toISOString().slice(0, 10); if (dk >= '2026-06-01' && dk <= '2026-06-30') { qSum += r[5]; n++; } }
    if (n >= 20 && qSum / n >= 5e6) juneAdv.push([qSum / n, s]);
  }
  juneAdv.sort((a, b) => b[0] - a[0]);
  return [
    ...juneAdv.slice(0, 10).map((x) => x[1]),
    ...[29,39,49,59,69,79,89,99,119,149].filter((i) => i < juneAdv.length).map((i) => juneAdv[i][1])
  ];
}

function twapCost(fr, refPx, cur, rem, sd, pf = 0.35, slices = 6, stepMin = 5) {
  const part = rem / slices; let cost = 0, perm = 0;
  for (let s = 0; s < slices; s++) {
    const k = Math.min(fr.length - 2, cur + s * stepMin);
    const px = fr[k].o, bk = fr[Math.max(0, k - 1)];
    const imp = estimateBookImpactBps(part, sd, bk);
    const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
    cost += part * (drift + perm + imp.totalBps + 5.0);
    perm += pf * imp.impactBps;
  }
  return cost;
}

function simParent(fr, i0, sd, sz, offBps, qFrac = 0.04, pf = 0.35) {
  const refPx = fr[i0].o; let rem = sz, cost = 0, cur = i0;
  for (const w of [30, 30, 60]) {
    if (rem <= 1) break;
    const basePx = fr[cur].o; if (!(basePx > 0)) break;
    const lim = sd === 'BUY' ? basePx * (1 - offBps / 10_000) : basePx * (1 + offBps / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const bk = fr[Math.max(0, cur - 1)];
    let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
    const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    const end = Math.min(fr.length - 35, cur + w);
    for (let k = cur; k < end && rem > 1; k++) {
      const f = fr[k];
      if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      const qv = f.qv || 0, tbq = f.tbq || 0;
      let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
      if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
      if (avail > 0) { const t = Math.min(rem, avail); cost += t * (ld + 2.0); rem -= t; }
    }
    cur = end;
  }
  if (rem > 1) cost += twapCost(fr, refPx, cur, rem, sd, pf, 6, 5);
  return cost / sz;
}

function simSliced(fr, i0, sd, sz, offBps, b02, qFrac = 0.04, pf = 0.35) {
  const refPx = fr[i0].o;
  const slices = Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
  const part = sz / slices;
  let cost = 0, cumPerm = 0;
  for (let s = 0; s < slices; s++) {
    const start = Math.min(fr.length - 30, i0 + s * 5);
    const basePx = fr[start].o; if (!(basePx > 0)) continue;
    const lim = sd === 'BUY' ? basePx * (1 - offBps / 10_000) : basePx * (1 + offBps / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const bk = fr[Math.max(0, start - 1)];
    let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
    const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    let rem = part;
    const end = Math.min(fr.length - 2, start + 25);
    for (let k = start; k < end && rem > 1; k++) {
      const f = fr[k];
      if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
      const qv = f.qv || 0, tbq = f.tbq || 0;
      let avail = (sd === 'BUY' ? Math.max(0, qv - tbq) : (tbq > 0 ? tbq : qv * 0.4)) * 0.5;
      if (qAhead > 0) { const b = Math.min(qAhead, avail); qAhead -= b; avail -= b; }
      if (avail > 0) { const t = Math.min(rem, avail); cost += t * (ld + cumPerm + 2.0); rem -= t; }
    }
    if (rem > 1) {
      const px = fr[end].o, b2 = fr[Math.max(0, end - 1)];
      const imp = estimateBookImpactBps(rem, sd, b2);
      const drift = (sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000;
      cost += rem * (drift + cumPerm + imp.totalBps + 5.0);
      cumPerm += pf * imp.impactBps;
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

function fitRidge(X, y, lam = 120) {
  const D = X[0].length;
  const XtX = Array.from({ length: D + 1 }, (_, r) => Array.from({ length: D + 1 }, (_, c) => (r === c && r < D ? lam : 0)));
  const Xty = new Float64Array(D + 1);
  for (let i = 0; i < X.length; i++) {
    const yc = Math.max(-250, Math.min(250, y[i]));
    const xi = X[i];
    for (let r = 0; r < D; r++) {
      Xty[r] += xi[r] * yc;
      for (let c = 0; c < D; c++) XtX[r][c] += xi[r] * xi[c];
      XtX[r][D] += xi[r]; XtX[D][r] += xi[r];
    }
    Xty[D] += yc; XtX[D][D] += 1;
  }
  return solveLinear(XtX, Array.from(Xty));
}

async function runFold(label, tr, te, featNames, actNames) {
  const D = featNames.length;
  const mu = Array.from({ length: D }, (_, j) => mean(tr.map((r) => r.x[j])));
  const sd = Array.from({ length: D }, (_, j) => Math.max(1e-5, std(tr.map((r) => r.x[j]))));
  const norm = (x) => x.map((v, j) => Math.max(-4, Math.min(4, (v - mu[j]) / sd[j])));
  const xTr = tr.map((r) => norm(r.x)), xTe = te.map((r) => norm(r.x));
  const models = actNames.map((_, a) => fitRidge(xTr, tr.map((r) => r.costs[a]), 150));
  const pred = (beta, xn) => { let s = beta[D]; for (let j = 0; j < D; j++) s += beta[j] * xn[j]; return s; };

  const picked = xTe.map((xn) => { let ba = 0, bv = 1e9; for (let a = 0; a < actNames.length; a++) { const v = pred(models[a], xn); if (v < bv) { bv = v; ba = a; } } return ba; });
  const takerPicked = picked.map((a, i) => [a, te[i]]).filter(([a]) => a === 0).map(([, r]) => r);
  const adaptAll = mean(te.map((r) => r.adaptCost));
  const mlAll = mean(te.map((r, i) => r.costs[picked[i]]));
  const perSz = [1_000, 10_000, 50_000].map((sz) => {
    const idxs = []; for (let i = 0; i < te.length; i++) if (te[i].sz === sz) idxs.push(i);
    return `$${sz/1000}k:${mean(idxs.map((i)=>te[i].costs[picked[i]])).toFixed(2)}vs${mean(idxs.map((i)=>te[i].adaptCost)).toFixed(2)}`;
  }).join(' | ');
  const perHr = ['FUND(00/08/16)','NONF(04/12/20)'].map((lbl, hi) => {
    const idxs = []; for (let i = 0; i < te.length; i++) if (te[i].isFundHr === (hi === 0)) idxs.push(i);
    return `${lbl}:${mean(idxs.map((i)=>te[i].costs[picked[i]])).toFixed(2)}vs${mean(idxs.map((i)=>te[i].adaptCost)).toFixed(2)}`;
  }).join(' | ');
  const counts = {};
  for (const a of picked) counts[actNames[a]] = (counts[actNames[a]] || 0) + 1;
  console.log(`\n[${label}] ML=${mlAll.toFixed(2)}bp vs ADAPT=${adaptAll.toFixed(2)}bp (delta=${(adaptAll-mlAll>=0?'+':'')}${(adaptAll-mlAll).toFixed(2)}bp)`);
  console.log(`  perSz: ${perSz}`);
  console.log(`  perHr: ${perHr}`);
  console.log(`  mix:   ${Object.entries(counts).map(([k,v])=>`${k}:${(v/te.length*100).toFixed(0)}%`).join(' ')}`);
  if (takerPicked.length) {
    console.log(`  TAKER-chosen profile (n=${takerPicked.length}): avgWalkImp=${mean(takerPicked.map(r=>r.x[3])).toFixed(1)}bp | avgHalfSpr=${mean(takerPicked.map(r=>r.x[2])).toFixed(1)}bp | avgClip/b02=${mean(takerPicked.map(r=>10**r.x[0])).toFixed(3)} | avgRv30=${mean(takerPicked.map(r=>r.x[7])).toFixed(1)} | avgIsBuy=${mean(takerPicked.map(r=>r.x[8])).toFixed(2)}`);
    console.log(`  TAKER-chosen ACTUAL: TAKER=${mean(takerPicked.map(r=>r.costs[0])).toFixed(2)} vs ADAPT=${mean(takerPicked.map(r=>r.adaptCost)).toFixed(2)}`);
  }
  // Check top diff weights (SL_P5 - TAKER) -> what predicts when TAKER beats SL_P5!
  const wDiff = models[0].slice(0, D).map((w, j) => [featNames[j], models[5][j] - w]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  console.log(`  Top features favoring TAKER over SL_P5 (+ => favors TAKER): ${wDiff.slice(0, 6).map(([n,v])=>`${n}:${v>=0?'+':''}${v.toFixed(2)}`).join(', ')}`);
}

async function main() {
  const syms = await pickCausalUniverse();
  const startTs = Date.UTC(2026, 6, 15);
  const h1EndTs = Date.UTC(2026, 9, 4);
  const h2StartTs = Date.UTC(2026, 9, 5);
  const featNames = ['logClipB02','logClipUsd','halfSprBps','walkImpBps','dirObi02','dirObi5','dirTkr1m','rv30Bps','isBuy','walkImpSq'];
  const actNames = ['TAKER','TWAP30','P0_TW','P5_TW','P12_TW','SL_P5','SL_P12'];
  const eps = [];

  for (const sym of syms) {
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 35; i < fr.length - 175; i++) {
      const f = fr[i]; if (f.ts < startTs) continue;
      if (f.ts >= h1EndTs && f.ts < h2StartTs) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 4 !== 0) continue; // BOTH fund (00/08/16) & non-fund (04/12/20)!
      const isFundHr = d.getUTCHours() % 8 === 0;
      const fp = fr[Math.max(0, i - 1)];
      const rets = []; for (let k = i - 30; k < i; k++) if (fr[k - 1].c > 0 && fr[k].c > 0) rets.push(Math.log(fr[k].c / fr[k - 1].c) * 10_000);
      const rv30 = rets.length >= 10 ? std(rets) : 12;

      for (const sz of [1_000, 10_000, 50_000]) {
        for (const sd of ['BUY', 'SELL']) {
          const dS = sd === 'BUY' ? 1 : -1;
          const b02 = Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
          const imp = estimateBookImpactBps(sz, sd, fp);
          const x = [
            Math.log10(sz / b02), Math.log10(sz), imp.halfSpreadBps, imp.impactBps,
            dS * (fp.obi02 || 0), dS * (fp.obi5 || 0), dS * (fp.takerImb1m || 0),
            rv30, sd === 'BUY' ? 1 : -1, Math.min(200, Math.sqrt(imp.impactBps))
          ];
          const p0 = simParent(fr, i, sd, sz, 0);
          const p5 = simParent(fr, i, sd, sz, 5);
          const p12 = simParent(fr, i, sd, sz, 12);
          const sl5 = simSliced(fr, i, sd, sz, 5, b02);
          const sl12 = simSliced(fr, i, sd, sz, 12, b02);
          const tw = twapCost(fr, f.o, i, sz, sd, 0.35, 6, 5) / sz;
          const costs = [imp.totalBps + 5.0, tw, p0, p5, p12, sl5, sl12];
          if (costs.some((c) => !Number.isFinite(c))) continue;
          const adaptCost = sz <= 0.05 * b02 ? p5 : sl5;
          eps.push({ ts: f.ts, sz, isFundHr, x, costs, adaptCost, impTotal: imp.totalBps, rv30 });
        }
      }
    }
  }

  const h1 = eps.filter((e) => e.ts < h1EndTs);
  const h2 = eps.filter((e) => e.ts >= h2StartTs);
  console.log(`Total=${eps.length} | H1=${h1.length} | H2=${h2.length} (incl 04/12/20Z non-funding!)`);

  await runFold('FORWARD: H1 -> H2 BLIND', h1, h2, featNames, actNames);
  await runFold('REVERSE: H2 -> H1 BLIND', h2, h1, featNames, actNames);

  // Also test ultra-simple ZERO-ML rule distilled from ML_RIDGE: if takerTotal <= thr -> TAKER, else ADAPT!
  console.log('\n[DISTILLED ZERO-ML RULE CHECK]: TAKER if imp.totalBps <= thr, else ADAPT');
  for (const thr of [0, 3, 5, 8, 12]) {
    const pick = (r) => (r.impTotal <= thr ? r.costs[0] : r.adaptCost);
    const fmt = (arr) => `${mean(arr.map(pick)).toFixed(2)}(d=${(mean(arr.map(r=>r.adaptCost-pick(r)))>=0?'+':'')}${mean(arr.map(r=>r.adaptCost-pick(r))).toFixed(2)})`;
    const perSz = [1_000, 10_000, 50_000].map((sz) => `$${sz/1000}k:${fmt(eps.filter(r=>r.sz===sz))}`).join(' | ');
    console.log(`  thr<=${String(thr).padStart(2)}bp | ALL:${fmt(eps)} | H1:${fmt(h1)} | H2:${fmt(h2)} | ${perSz}`);
  }
  console.log('=== PHASE 35C DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
