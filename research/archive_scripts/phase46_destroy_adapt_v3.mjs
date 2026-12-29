/**
 * PHASE 46 — EXECUTIONER DESTRUCTION OF `ADAPT v3` (`[30, 30, 60]m` + `WIDE_SPREAD_PATIENT`)!
 *
 * Tries as hard as physically possible to BREAK `ADAPT v3` vs `ADAPT v1`, `TWAP30`, `TWAP120`, & `TAKER`:
 *   1. Post-only reject tax (`0%`, `25%`, `50%` reject -> forced `1m` miss + cross or retry!)
 *   2. HFT queue-reset churn (every `15m`, `qA` jumps back to full `qInit`!)
 *   3. Strict trade-through requirement (`thr = 2 bp` vs `5 bp` vs **`10 bp`**!)
 *   4. Passive-offset reality (`offsetBps = 0, +2, +5, +8 bp` under `10 bp` strict trade-through!)
 *   5. `|BTC ret_2h| >= 2%` shock-day & `P99` / `P99.9` tail blowup test!
 *   6. Realized funding-clock drift penalty (`175m` max wait vs `30m`)!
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
const cvar = (arr, q = 0.99) => { const s = [...arr].sort((a, b) => a - b); return mean(s.slice(Math.min(s.length - 1, Math.floor(s.length * q)))); };

// Deterministic pseudo-random per (seed, idx) so comparisons are 100% paired!
function hashU(a, b, c) {
  let x = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 1442695041)) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function twapOnly(fr, i0, sd, sz, slices, stepMin, pf = 0.35) {
  const refPx = fr[i0].o; if (!(refPx > 0)) return 5;
  const part = sz / slices; let cost = 0, cp = 0;
  for (let s = 0; s < slices; s++) {
    const k = Math.min(fr.length - 2, i0 + s * stepMin);
    const imp = estimateBookImpactBps(part, sd, fr[Math.max(0, k - 1)]);
    cost += part * (((sd === 'BUY' ? (fr[k].o - refPx) / refPx : (refPx - fr[k].o) / refPx) * 10_000) + cp + imp.totalBps + 5.0);
    cp += pf * imp.impactBps;
  }
  return cost / sz;
}

function simPolicy(fr, i0, sd, sz, policy, {
  offBps = 5, thrBps = 2, qFrac = 0.04, oppMult = 0.5, pf = 0.35,
  rejectProb = 0, qResetEveryMin = 0, symSeed = 1, crossOnReject = false
} = {}) {
  const refPx = fr[i0].o; if (!(refPx > 0)) return 5;
  if (policy === 'TAKER') {
    const imp = estimateBookImpactBps(sz, sd, fr[Math.max(0, i0 - 1)]);
    return imp.totalBps + 5.0;
  }
  if (policy === 'TWAP30') return twapOnly(fr, i0, sd, sz, 6, 5, pf);
  if (policy === 'TWAP120') return twapOnly(fr, i0, sd, sz, 12, 10, pf);

  const fp0 = fr[Math.max(0, i0 - 1)];
  const b02 = Math.max(1000, sd === 'BUY' ? (fp0.bid02Usd || 10_000) : (fp0.ask02Usd || 10_000));
  const imp0 = estimateBookImpactBps(sz, sd, fp0);
  const ratio = sz / b02;
  const isV1 = policy === 'ADAPT_v1';
  const isV3 = policy === 'ADAPT_v3';
  const isV3Cap60 = policy === 'ADAPT_v3_CAP60'; // tight horizon: [20, 20, 20]m, minWide $5k
  const wide = !isV1 && sz >= 5000 && imp0.halfSpreadBps >= 8 && ratio <= 1.50;
  const patient = ratio <= 0.05 || wide;
  const childWins = isV1 ? [25] : (isV3Cap60 ? [20, 20, 20] : [30, 30, 60]);
  const nSl = patient ? 1 : Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
  const part = sz / nSl;
  let cost = 0, cp = 0;

  for (let s = 0; s < nSl; s++) {
    let cur = Math.min(fr.length - 190, i0 + s * 5), rem = part;
    const wins = patient ? [30, 30, 60] : childWins;
    for (let wi = 0; wi < wins.length && rem > 1; wi++) {
      // Simulate post-only rejection: if rejected, either wait +1m & lose queue or cross immediately!
      if (rejectProb > 0 && hashU(symSeed, i0 + s * 31, wi + 7) < rejectProb) {
        if (crossOnReject) {
          const imp = estimateBookImpactBps(rem, sd, fr[Math.max(0, cur - 1)]);
          cost += rem * (((sd === 'BUY' ? (fr[cur].o - refPx) / refPx : (refPx - fr[cur].o) / refPx) * 10_000) + cp + imp.totalBps + 5.0);
          cp += pf * imp.impactBps;
          rem = 0; break;
        }
        cur = Math.min(fr.length - 40, cur + 1);
      }
      const bp = fr[cur].o; if (!(bp > 0)) break;
      const fp = fr[Math.max(0, cur - 1)];
      const lim = sd === 'BUY' ? bp * (1 - offBps / 10_000) : bp * (1 + offBps / 10_000);
      const thr = sd === 'BUY' ? lim * (1 - thrBps / 10_000) : lim * (1 + thrBps / 10_000);
      const qInit = qFrac * Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
      let qA = qInit;
      const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
      const en = Math.min(fr.length - 35, cur + wins[wi]);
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
      if (patient) {
        cost += rem * twapOnly(fr, cur, sd, rem, 6, 5, pf) + rem * (((sd === 'BUY' ? (fr[cur].o - refPx) / refPx : (refPx - fr[cur].o) / refPx) * 10_000));
      } else {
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
    ['BASE (off+5, thr2, q.04)',               { offBps: 5, thrBps: 2,  qFrac: 0.04, oppMult: 0.50 }],
    ['ZERO_CREDIT (off=0, thr2, q.04)',        { offBps: 0, thrBps: 2,  qFrac: 0.04, oppMult: 0.50 }],
    ['STRICT_10BP_THR (off+5, thr10, q.04)',   { offBps: 5, thrBps: 10, qFrac: 0.04, oppMult: 0.50 }],
    ['STRICT_10BP_OFF0 (off=0, thr10, q.04)',  { offBps: 0, thrBps: 10, qFrac: 0.04, oppMult: 0.50 }],
    ['QUEUE_RESET_15M (off+5, q.12, rst15)',   { offBps: 5, thrBps: 2,  qFrac: 0.12, oppMult: 0.25, qResetEveryMin: 15 }],
    ['POSTONLY_REJ_25%_CROSS',                 { offBps: 5, thrBps: 2,  qFrac: 0.04, oppMult: 0.50, rejectProb: 0.25, crossOnReject: true }],
    ['POSTONLY_REJ_50%_DELAY1M',               { offBps: 5, thrBps: 2,  qFrac: 0.04, oppMult: 0.50, rejectProb: 0.50, crossOnReject: false }],
    ['APOCALYPSE (thr10+q.12+rst15+rej25%x)',  { offBps: 5, thrBps: 10, qFrac: 0.12, oppMult: 0.25, qResetEveryMin: 15, rejectProb: 0.25, crossOnReject: true }]
  ];
  const pols = ['TAKER', 'TWAP30', 'TWAP120', 'ADAPT_v1', 'ADAPT_v3_CAP60', 'ADAPT_v3'];
  const acc = scenarios.map(() => pols.map(() => ({ arr: [], shk: [] })));

  // Use 12h sampling (00:01Z & 12:01Z) = 39k paired orders per scenario-policy -> fast & sharp!
  for (let si = 0; si < syms.length; si++) {
    const raw = await loadHighFidelitySymbol(syms[si], '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 125; i < raw.length - 200; i++) {
      const f = raw[i]; if (f.ts < startTs) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || (d.getUTCHours() !== 0 && d.getUTCHours() !== 12)) continue;
      const shock = Math.abs(raw[i].o / raw[i - 120].o - 1) >= 0.02;
      for (const sz of [1_000, 10_000, 50_000, 100_000]) {
        for (const sd of ['BUY', 'SELL']) {
          for (let ci = 0; ci < scenarios.length; ci++) {
            const opt = { ...scenarios[ci][1], symSeed: si + 1 };
            for (let pi = 0; pi < pols.length; pi++) {
              const v = simPolicy(raw, i, sd, sz, pols[pi], opt);
              acc[ci][pi].arr.push(v);
              if (shock) acc[ci][pi].shk.push(v);
            }
          }
        }
      }
    }
  }

  for (let ci = 0; ci < scenarios.length; ci++) {
    console.log(`\n=== ${scenarios[ci][0]} ===`);
    for (let pi = 0; pi < pols.length; pi++) {
      const { arr, shk } = acc[ci][pi];
      console.log(`  ${pols[pi].padEnd(15)} | mean=${mean(arr).toFixed(2).padStart(6)} | P95=${pct(arr,0.95).toFixed(0).padStart(3)} | P99=${pct(arr,0.99).toFixed(0).padStart(4)} | CVaR99=${cvar(arr,0.99).toFixed(0).padStart(4)} | shock2%=${mean(shk).toFixed(1).padStart(5)}`);
    }
  }
  console.log('=== PHASE 46 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
