/**
 * PHASE 44E — ANTI-MIRAGE CHECK: IS `halfSpr >= 8 && ratio <= 1.5` REAL OR 1 COIN?
 * Prints per-bucket `(ratio, halfSpr)`, `R ∈ {0.6, 1.0, 1.5, 2.5, 5.0, inf}`, AND per-coin delta!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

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
      const fp = fr[Math.max(0, i - 1)];
      for (const sz of [1_000, 10_000, 50_000, 100_000]) {
        for (const sd of ['BUY', 'SELL']) {
          const b02 = Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
          const imp = estimateBookImpactBps(sz, sd, fp);
          eps.push({ sym, h1: f.ts < h1End, ratio: sz / b02, halfSpr: imp.halfSpreadBps, d: simSliced(fr, i, sd, sz, b02, 5) - simParent(fr, i, sd, sz, 5), p5: simParent(fr, i, sd, sz, 5), s5: simSliced(fr, i, sd, sz, b02, 5) });
        }
      }
    }
  }
  console.log('=== [1] WIDE-SPREAD (halfSpr >= 8) BY RATIO BUCKET (SL5 - P5 > 0 => P5 WINS!) ===');
  for (const [lo, hi] of [[0.05,0.25],[0.25,0.60],[0.60,1.0],[1.0,1.5],[1.5,3.0],[3.0,10.0],[10.0,999]]) {
    const sub = eps.filter((r) => r.halfSpr >= 8 && r.ratio > lo && r.ratio <= hi);
    if (!sub.length) continue;
    const h1 = sub.filter((r) => r.h1), h2 = sub.filter((r) => !r.h1);
    const bySym = new Map(); for (const r of sub) bySym.set(r.sym, (bySym.get(r.sym) || 0) + r.d);
    const topC = [...bySym.entries()].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k,v])=>`${k}:${(v/sub.length).toFixed(2)}`).join(' ');
    console.log(`  (${lo.toFixed(2)},${hi===999?'inf':hi.toFixed(2)}] n=${String(sub.length).padStart(4)} | SL5-P5=${mean(sub.map(r=>r.d)).toFixed(2)} (H1:${mean(h1.map(r=>r.d)).toFixed(2)} H2:${mean(h2.map(r=>r.d)).toFixed(2)}) | posSyms=${[...bySym.values()].filter(v=>v>0).length}/${bySym.size} | top:${topC}`);
  }
  console.log('\n=== [2] PER-COIN DELTA FOR (halfSpr >= 8 && 0.05 < ratio <= 1.50) ===');
  const band = eps.filter((r) => r.halfSpr >= 8 && r.ratio > 0.05 && r.ratio <= 1.50);
  const bc = new Map(); for (const r of band) { const o = bc.get(r.sym) || { s: 0, c: 0 }; o.s += r.d; o.c++; bc.set(r.sym, o); }
  for (const [k, o] of [...bc.entries()].sort((a,b)=>b[1].s-a[1].s)) {
    console.log(`  ${k.padEnd(14)} n=${String(o.c).padStart(4)} | avg(SL5-P5)=${(o.s/o.c>=0?'+':'')}${(o.s/o.c).toFixed(2)} bp | sum=${Math.round(o.s)} bp`);
  }
  console.log('\n=== [3] WIDE-SPREAD (halfSpr >= 8) vs NORMAL (halfSpr < 8) AT R <= 999 ===');
  for (const [nm, fn] of [
    ['halfSpr>=8 ALL', (r) => r.halfSpr >= 8 && r.ratio > 0.05],
    ['halfSpr>=8 ratio 0.05..2.5', (r) => r.halfSpr >= 8 && r.ratio > 0.05 && r.ratio <= 2.5],
    ['halfSpr>=8 ratio >2.5', (r) => r.halfSpr >= 8 && r.ratio > 2.5],
    ['halfSpr<8 ratio 0.05..1.5', (r) => r.halfSpr < 8 && r.ratio > 0.05 && r.ratio <= 1.5],
    ['halfSpr<8 ratio >1.5', (r) => r.halfSpr < 8 && r.ratio > 1.5]
  ]) {
    const sub = eps.filter(fn);
    console.log(`  ${nm.padEnd(28)} n=${String(sub.length).padStart(5)} | SL5-P5=${mean(sub.map(r=>r.d)).toFixed(2)}bp (H1:${mean(sub.filter(r=>r.h1).map(r=>r.d)).toFixed(2)} H2:${mean(sub.filter(r=>!r.h1).map(r=>r.d)).toFixed(2)})`);
  }
  console.log('=== PHASE 44E DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
