/**
 * PHASE 35D — PASSIVE-ONLY (`NO TAKER!`) FORWARD `H1->H2` + REVERSE `H2->H1` CHECK (`117,360` ORDERS!)
 *
 * Isolates why `ML_RIDGE` beat `ADAPT` by `+3.47 bp` at `$10k` and `+2.81 bp` at `$50k` in `H2`
 * even though its `TAKER` picks lost! Removes `TAKER` entirely and checks:
 *   - Does passive-only `ML_RIDGE` (`{TWAP30, P0_TW, P5_TW, P12_TW, SL_P5, SL_P12}`) beat `ADAPT`
 *     in **BOTH** `FORWARD (H1→H2)` AND `REVERSE (H2→H1)`?!
 *   - Compare exact `ADAPT` crossover (`r=0.05` vs `r=0.10..1.00` vs `P5->TW` vs `P12->TW` vs `SL_P5` vs `SL_P12`)!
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
    cost += part * ((sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000 + perm + imp.totalBps + 5.0);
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
  const part = sz / slices; let cost = 0, cumPerm = 0;
  for (let s = 0; s < slices; s++) {
    const start = Math.min(fr.length - 30, i0 + s * 5);
    const basePx = fr[start].o; if (!(basePx > 0)) continue;
    const lim = sd === 'BUY' ? basePx * (1 - offBps / 10_000) : basePx * (1 + offBps / 10_000);
    const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
    const bk = fr[Math.max(0, start - 1)];
    let qAhead = qFrac * Math.max(1000, sd === 'BUY' ? (bk.bid02Usd || 10_000) : (bk.ask02Usd || 10_000));
    const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
    let rem = part; const end = Math.min(fr.length - 2, start + 25);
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
      cost += rem * ((sd === 'BUY' ? (px - refPx) / refPx : (refPx - px) / refPx) * 10_000 + cumPerm + imp.totalBps + 5.0);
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

function fitRidge(X, y, lam = 200) {
  const D = X[0].length;
  const XtX = Array.from({ length: D + 1 }, (_, r) => Array.from({ length: D + 1 }, (_, c) => (r === c && r < D ? lam : 0)));
  const Xty = new Float64Array(D + 1);
  for (let i = 0; i < X.length; i++) {
    const yc = Math.max(-200, Math.min(200, y[i])), xi = X[i];
    for (let r = 0; r < D; r++) {
      Xty[r] += xi[r] * yc;
      for (let c = 0; c < D; c++) XtX[r][c] += xi[r] * xi[c];
      XtX[r][D] += xi[r]; XtX[D][r] += xi[r];
    }
    Xty[D] += yc; XtX[D][D] += 1;
  }
  return solveLinear(XtX, Array.from(Xty));
}

async function runDiffRidge(label, tr, te, D) {
  const mu = Array.from({ length: D }, (_, j) => mean(tr.map((r) => r.x[j])));
  const sd = Array.from({ length: D }, (_, j) => Math.max(1e-5, std(tr.map((r) => r.x[j]))));
  const norm = (x) => x.map((v, j) => Math.max(-4, Math.min(4, (v - mu[j]) / sd[j])));
  const xTr = tr.map((r) => norm(r.x)), xTe = te.map((r) => norm(r.x));
  // Train DIFFERENCE directly vs ADAPT: y = cost[a] - adaptCost (cancels massive market-drift noise!!)
  const actNames = ['P5_TW', 'P12_TW', 'SL_P5', 'SL_P12'];
  const models = actNames.map((_, a) => fitRidge(xTr, tr.map((r) => r.costs[a] - r.adaptCost), 300));
  const pred = (beta, xn) => { let s = beta[D]; for (let j = 0; j < D; j++) s += beta[j] * xn[j]; return s; };
  const picked = xTe.map((xn) => { let ba = 0, bv = 1e9; for (let a = 0; a < 4; a++) { const v = pred(models[a], xn); if (v < bv) { bv = v; ba = a; } } return ba; });
  const ad = mean(te.map((r) => r.adaptCost));
  const ml = mean(te.map((r, i) => r.costs[picked[i]]));
  const perSz = [1_000, 10_000, 50_000].map((sz) => {
    const idxs = []; for (let i = 0; i < te.length; i++) if (te[i].sz === sz) idxs.push(i);
    return `$${sz/1000}k:${mean(idxs.map((i)=>te[i].costs[picked[i]])).toFixed(2)}vs${mean(idxs.map((i)=>te[i].adaptCost)).toFixed(2)}`;
  }).join(' | ');
  const cnt = {}; for (const a of picked) cnt[actNames[a]] = (cnt[actNames[a]] || 0) + 1;
  console.log(`[${label}] DIFF_RIDGE=${ml.toFixed(2)}bp vs ADAPT=${ad.toFixed(2)}bp (d=${(ad-ml>=0?'+':'')}${(ad-ml).toFixed(2)}bp) | ${perSz} | ${Object.entries(cnt).map(([k,v])=>`${k}:${(v/te.length*100).toFixed(0)}%`).join(' ')}`);
}

async function main() {
  const syms = await pickCausalUniverse();
  const startTs = Date.UTC(2026, 6, 15), h1EndTs = Date.UTC(2026, 9, 4), h2StartTs = Date.UTC(2026, 9, 5);
  const eps = [];
  for (const sym of syms) {
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 35; i < fr.length - 175; i++) {
      const f = fr[i]; if (f.ts < startTs || (f.ts >= h1EndTs && f.ts < h2StartTs)) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 4 !== 0) continue;
      const fp = fr[Math.max(0, i - 1)];
      const rets = []; for (let k = i - 30; k < i; k++) if (fr[k - 1].c > 0 && fr[k].c > 0) rets.push(Math.log(fr[k].c / fr[k - 1].c) * 10_000);
      const rv30 = rets.length >= 10 ? std(rets) : 12;
      for (const sz of [1_000, 10_000, 50_000]) {
        for (const sd of ['BUY', 'SELL']) {
          const dS = sd === 'BUY' ? 1 : -1;
          const b02 = Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
          const imp = estimateBookImpactBps(sz, sd, fp);
          const x = [Math.log10(sz / b02), imp.halfSpreadBps, Math.sqrt(imp.impactBps), dS * (fp.obi02 || 0), dS * (fp.obi5 || 0), dS * (fp.takerImb1m || 0), rv30];
          const p5 = simParent(fr, i, sd, sz, 5), p12 = simParent(fr, i, sd, sz, 12);
          const sl5 = simSliced(fr, i, sd, sz, 5, b02), sl12 = simSliced(fr, i, sd, sz, 12, b02);
          if ([p5, p12, sl5, sl12].some((c) => !Number.isFinite(c))) continue;
          const ratio = sz / b02;
          eps.push({ ts: f.ts, sz, ratio, x, costs: [p5, p12, sl5, sl12], adaptCost: ratio <= 0.05 ? p5 : sl5 });
        }
      }
    }
  }
  const h1 = eps.filter((e) => e.ts < h1EndTs), h2 = eps.filter((e) => e.ts >= h2StartTs);
  console.log(`=== PHASE 35D PASSIVE-ONLY CHECK (NO TAKER!) | H1=${h1.length} H2=${h2.length} ===`);
  await runDiffRidge('H1 -> H2 BLIND', h1, h2, 7);
  await runDiffRidge('H2 -> H1 BLIND', h2, h1, 7);

  console.log('\n[ACTION MATRIX] ALL / H1 / H2 by clip size:');
  for (const [nm, ai] of [['P5_TW',0], ['P12_TW',1], ['SL_P5',2], ['SL_P12',3]]) {
    const row = [1_000, 10_000, 50_000].map((sz) => {
      const a = mean(eps.filter(r=>r.sz===sz).map(r=>r.costs[ai])).toFixed(2);
      const b = mean(h1.filter(r=>r.sz===sz).map(r=>r.costs[ai])).toFixed(2);
      const c = mean(h2.filter(r=>r.sz===sz).map(r=>r.costs[ai])).toFixed(2);
      return `$${sz/1000}k:${a}(${b}/${c})`;
    }).join(' | ');
    console.log(`  ${nm.padEnd(7)} | ${row}`);
  }
  console.log('\n[BY RATIO sz/b02 BUCKET] P5 vs SL_P5 (ALL / H1 / H2):');
  for (const [lo, hi] of [[0,0.02],[0.02,0.05],[0.05,0.15],[0.15,0.40],[0.40,1.0],[1.0,999]]) {
    const sub = eps.filter(r=>r.ratio>=lo && r.ratio<hi);
    const s1 = h1.filter(r=>r.ratio>=lo && r.ratio<hi), s2 = h2.filter(r=>r.ratio>=lo && r.ratio<hi);
    if (!sub.length) continue;
    const dAll = mean(sub.map(r=>r.costs[0]-r.costs[2])), d1 = mean(s1.map(r=>r.costs[0]-r.costs[2])), d2 = mean(s2.map(r=>r.costs[0]-r.costs[2]));
    console.log(`  [${lo.toFixed(2)},${hi===999?'inf':hi.toFixed(2)}) n=${String(sub.length).padStart(5)} | P5:${mean(sub.map(r=>r.costs[0])).toFixed(1)} SL5:${mean(sub.map(r=>r.costs[2])).toFixed(1)} | P5-SL5=${dAll>=0?'+':''}${dAll.toFixed(2)} (H1:${d1>=0?'+':''}${d1.toFixed(2)} H2:${d2>=0?'+':''}${d2.toFixed(2)}) [+ => SL5 wins!]`);
  }
  console.log('=== PHASE 35D DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
