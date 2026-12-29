/**
 * PHASE 48B — FAIR `ADAPT v3` vs `TWAP30` (Real `loadHighFidelitySymbol` `1m` `bookDepth` Archive)
 *
 * Tests `ADAPT_v3 ([30,30,60]m)` vs `ADAPT_v3_R1 ([30,30]m)` vs `ADAPT_v3_CAP60 ([20,20,20]m)`
 * vs `TWAP30 (0m delay)` and `TWAP30 (+1m delay)` — ZERO fake reject tax on TWAP30!
 * Also verifies whether cutting `[30,30,60]m` -> `[30,30]m` (simpler, 60m max wait) helps or hurts.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadHighFidelitySymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/highFidelityArchive.js';
import { estimateBookImpactBps } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/antiCheatEngine.js';

const BASE = '/Users/tenebrisx/token_scanner_cache';
const P1D_DIR = `${BASE}/frontier_data/all697_perp_1d`;
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * q)))]; };
function hashU(a, b, c) {
  let x = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 1442695041)) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
function twapOnly(fr, i0, sd, sz, slices, stepMin, delayMin = 0, pf = 0.35) {
  const refPx = fr[i0].o; if (!(refPx > 0)) return 5;
  const part = sz / slices; let cost = 0, cp = 0;
  for (let s = 0; s < slices; s++) {
    const k = Math.min(fr.length - 2, i0 + delayMin + s * stepMin);
    const imp = estimateBookImpactBps(part, sd, fr[Math.max(0, k - 1)]);
    cost += part * (((sd === 'BUY' ? (fr[k].o - refPx) / refPx : (refPx - fr[k].o) / refPx) * 10_000) + cp + imp.totalBps + 5.0);
    cp += pf * imp.impactBps;
  }
  return cost / sz;
}
function simAdapt(fr, i0, sd, sz, childWins, { offBps = 5, thrBps = 2, qFrac = 0.04, oppMult = 0.5, pf = 0.35, rejectProb = 0, qResetEveryMin = 0, symSeed = 1 } = {}) {
  const refPx = fr[i0].o; if (!(refPx > 0)) return 5;
  const fp0 = fr[Math.max(0, i0 - 1)];
  const b02 = Math.max(1000, sd === 'BUY' ? (fp0.bid02Usd || 10_000) : (fp0.ask02Usd || 10_000));
  const imp0 = estimateBookImpactBps(sz, sd, fp0);
  const ratio = sz / b02;
  const wide = sz >= 5000 && imp0.halfSpreadBps >= 8 && ratio <= 1.50;
  const patient = ratio <= 0.05 || wide;
  const nSl = patient ? 1 : Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
  const part = sz / nSl;
  let cost = 0, cp = 0;
  for (let s = 0; s < nSl; s++) {
    let cur = Math.min(fr.length - 190, i0 + s * 5), rem = part;
    for (let wi = 0; wi < childWins.length && rem > 1; wi++) {
      if (rejectProb > 0 && hashU(symSeed, i0 + s * 31, wi + 7) < rejectProb) {
        const imp = estimateBookImpactBps(rem, sd, fr[Math.max(0, cur - 1)]);
        cost += rem * (((sd === 'BUY' ? (fr[cur].o - refPx) / refPx : (refPx - fr[cur].o) / refPx) * 10_000) + cp + imp.totalBps + 5.0);
        cp += pf * imp.impactBps; rem = 0; break;
      }
      const bp = fr[cur].o; if (!(bp > 0)) break;
      const fp = fr[Math.max(0, cur - 1)];
      const lim = sd === 'BUY' ? bp * (1 - offBps / 10_000) : bp * (1 + offBps / 10_000);
      const thr = sd === 'BUY' ? lim * (1 - thrBps / 10_000) : lim * (1 + thrBps / 10_000);
      const qInit = qFrac * Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
      let qA = qInit;
      const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
      const en = Math.min(fr.length - 35, cur + childWins[wi]);
      for (let k = cur; k < en && rem > 1; k++) {
        if (qResetEveryMin > 0 && k > cur && (k - cur) % qResetEveryMin === 0) qA = Math.max(qA, qInit);
        const f = fr[k]; if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
        let av = (sd === 'BUY' ? Math.max(0, (f.qv || 0) - (f.tbq || 0)) : ((f.tbq || 0) > 0 ? f.tbq : (f.qv || 0) * 0.4)) * oppMult;
        if (qA > 0) { const b = Math.min(qA, av); qA -= b; av -= b; }
        if (av > 0) { const t = Math.min(rem, av); cost += t * (ld + cp + 2.0); rem -= t; }
      }
      cur = en;
    }
    if (rem > 1) {
      if (patient) cost += rem * twapOnly(fr, cur, sd, rem, 6, 5, 0, pf) + rem * (((sd === 'BUY' ? (fr[cur].o - refPx) / refPx : (refPx - fr[cur].o) / refPx) * 10_000));
      else {
        const imp = estimateBookImpactBps(rem, sd, fr[Math.max(0, cur - 1)]);
        cost += rem * (((sd === 'BUY' ? (fr[cur].o - refPx) / refPx : (refPx - fr[cur].o) / refPx) * 10_000) + cp + imp.totalBps + 5.0);
        cp += pf * imp.impactBps;
      }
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
  const startTs = Date.UTC(2026, 6, 15);
  const scenarios = [
    ['BASE (off+5, thr2, q.04)', {}],
    ['APOCALYPSE (thr10+q.12+rst15+rej25%x)', { thrBps: 10, qFrac: 0.12, oppMult: 0.25, qResetEveryMin: 15, rejectProb: 0.25 }],
    ['HALF_APOC (thr5+q.08+rst30+rej10%x)',   { thrBps: 5,  qFrac: 0.08, oppMult: 0.35, qResetEveryMin: 30, rejectProb: 0.10 }]
  ];
  const pols = ['TWAP30_0m', 'TWAP30_1m', 'ADAPT_R1_60m', 'ADAPT_CAP60', 'ADAPT_v3_120m'];
  const acc = scenarios.map(() => pols.map(() => []));
  for (let si = 0; si < syms.length; si++) {
    const raw = await loadHighFidelitySymbol(syms[si], '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 125; i < raw.length - 200; i++) {
      const f = raw[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || (d.getUTCHours() !== 0 && d.getUTCHours() !== 12)) continue;
      for (const sz of [1_000, 10_000, 50_000, 100_000]) {
        for (const sd of ['BUY', 'SELL']) {
          for (let ci = 0; ci < scenarios.length; ci++) {
            const opt = { ...scenarios[ci][1], symSeed: si + 1 };
            acc[ci][0].push(twapOnly(raw, i, sd, sz, 6, 5, 0));
            acc[ci][1].push(twapOnly(raw, i, sd, sz, 6, 5, 1));
            acc[ci][2].push(simAdapt(raw, i, sd, sz, [30, 30], opt));
            acc[ci][3].push(simAdapt(raw, i, sd, sz, [20, 20, 20], opt));
            acc[ci][4].push(simAdapt(raw, i, sd, sz, [30, 30, 60], opt));
          }
        }
      }
    }
  }
  console.log('=== PHASE 48B: FAIR APOCALYPSE + SIMPLICITY CHECK ([30,30] vs [20,20,20] vs [30,30,60]) ===');
  for (let ci = 0; ci < scenarios.length; ci++) {
    console.log(`\n${scenarios[ci][0]}:`);
    for (let pi = 0; pi < pols.length; pi++) {
      const a = acc[ci][pi];
      console.log(`  ${pols[pi].padEnd(15)} | mean=${mean(a).toFixed(2).padStart(6)} | P95=${pct(a, 0.95).toFixed(0).padStart(3)} | P99=${pct(a, 0.99).toFixed(0).padStart(4)}`);
    }
  }
  console.log('=== PHASE 48B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
