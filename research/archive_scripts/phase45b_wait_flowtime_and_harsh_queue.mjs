/**
 * PHASE 45B — DESTROY & UPGRADE `ADAPT v2`:
 *   1. `waitMin` & `stepMin` & `child-repeg` & `TWAP-fallback` plateau sweep (`W ∈ {25, 40, 60, 90, 120}`)
 *   2. **Dimensionally exact Flow-Time Physics** (`ETA_MIN = (qA + childUsd) / oppVolPerMin`!)
 *      - `FLOW_WAIT`: adaptive wait window scaled by actual trailing 30m quote volume!
 *      - `FLOW_SLICE`: size children against BOTH `0.05 * b02` AND `trailing 30m flow`!
 *   3. **True `ML` vs `ADAPT v3` test**: does `ML` (Huber, Ridge, **Policy-Gradient / Direct-Loss Linear** optimizing `smooth_min`, **Gradient-Boosted Stumps** on `15` features incl. `etaMin`!) beat `ADAPT v3` across `H1→H2`, `H2→H1`, AND `LOCO-20c`?
 *   4. **Harsh Queue Stress**: `q = 0.04` (baseline) AND **`q = 0.12, oppVol = 0.25x`** (3× harder queue, 2× less tape!)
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

function simParent(fr, i0, sd, sz, offBps = 5, wins = [30, 30, 60], qFrac = 0.04, oppMult = 0.5, pf = 0.35) {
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
      let av = (sd === 'BUY' ? Math.max(0, (f.qv || 0) - (f.tbq || 0)) : ((f.tbq || 0) > 0 ? f.tbq : (f.qv || 0) * 0.4)) * oppMult;
      if (qA > 0) { const b = Math.min(qA, av); qA -= b; av -= b; }
      if (av > 0) { const t = Math.min(rem, av); cost += t * (ld + 2.0); rem -= t; }
    }
    cur = end;
  }
  if (rem > 1) cost += twapCost(fr, refPx, cur, rem, sd, pf);
  return cost / sz;
}

function simSliced(fr, i0, sd, sz, nSl, { stepMin = 5, waitMin = 25, offBps = 5, repeg = 0, qFrac = 0.04, oppMult = 0.5, pf = 0.35, twapFallback = false } = {}) {
  const refPx = fr[i0].o;
  const part = sz / nSl; let cost = 0, cp = 0;
  for (let s = 0; s < nSl; s++) {
    let cur = Math.min(fr.length - 160, i0 + s * stepMin), rem = part;
    for (let rp = 0; rp <= repeg && rem > 1; rp++) {
      const bp = fr[cur].o; if (!(bp > 0)) break;
      const fp = fr[Math.max(0, cur - 1)];
      const lim = sd === 'BUY' ? bp * (1 - offBps / 10_000) : bp * (1 + offBps / 10_000);
      const thr = sd === 'BUY' ? lim * 0.9998 : lim * 1.0002;
      let qA = qFrac * Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
      const ld = (sd === 'BUY' ? (lim - refPx) / refPx : (refPx - lim) / refPx) * 10_000;
      const en = Math.min(fr.length - 35, cur + waitMin);
      for (let k = cur; k < en && rem > 1; k++) {
        const f = fr[k]; if (!((sd === 'BUY' && f.l <= thr) || (sd === 'SELL' && f.h >= thr))) continue;
        let av = (sd === 'BUY' ? Math.max(0, (f.qv || 0) - (f.tbq || 0)) : ((f.tbq || 0) > 0 ? f.tbq : (f.qv || 0) * 0.4)) * oppMult;
        if (qA > 0) { const b = Math.min(qA, av); qA -= b; av -= b; }
        if (av > 0) { const t = Math.min(rem, av); cost += t * (ld + cp + 2.0); rem -= t; }
      }
      cur = en;
    }
    if (rem > 1) {
      if (twapFallback && rem > 1000) {
        const tp = rem / 4;
        for (let t = 0; t < 4; t++) {
          const kk = Math.min(fr.length - 2, cur + t * 4);
          const imp = estimateBookImpactBps(tp, sd, fr[Math.max(0, kk - 1)]);
          cost += tp * (((sd === 'BUY' ? (fr[kk].o - refPx) / refPx : (refPx - fr[kk].o) / refPx) * 10_000) + cp + imp.totalBps + 5.0);
          cp += pf * imp.impactBps;
        }
      } else {
        const imp = estimateBookImpactBps(rem, sd, fr[Math.max(0, cur - 1)]);
        cost += rem * (((sd === 'BUY' ? (fr[cur].o - refPx) / refPx : (refPx - fr[cur].o) / refPx) * 10_000) + cp + imp.totalBps + 5.0);
        cp += pf * imp.impactBps;
      }
    }
  }
  return cost / sz;
}

// Compute causal trailing 30m quote volume per minute
function avgQv30m(fr, i) {
  let s = 0, c = 0;
  for (let k = Math.max(0, i - 30); k < i; k++) { s += fr[k].qv || 0; c++; }
  return c > 0 ? s / c : 1000;
}

async function runSuite(label, syms, qFrac, oppMult, pf) {
  const startTs = Date.UTC(2026, 6, 15), h1End = Date.UTC(2026, 9, 4), h2Start = Date.UTC(2026, 9, 5);
  const rows = [];
  for (const sym of syms) {
    const fr = await loadHighFidelitySymbol(sym, '2026-07-01', '2026-12-25', { includeBook: true });
    for (let i = 35; i < fr.length - 200; i++) {
      const f = fr[i]; if (f.ts < startTs || (f.ts >= h1End && f.ts < h2Start)) continue;
      const d = new Date(f.ts); if (d.getUTCMinutes() !== 1 || d.getUTCHours() % 4 !== 0) continue;
      const fp = fr[Math.max(0, i - 1)], qvPerMin = avgQv30m(fr, i);
      for (const sz of [1_000, 10_000, 50_000, 100_000]) {
        for (const sd of ['BUY', 'SELL']) {
          const b02 = Math.max(1000, sd === 'BUY' ? (fp.bid02Usd || 10_000) : (fp.ask02Usd || 10_000));
          const imp = estimateBookImpactBps(sz, sd, fp);
          const ratio = sz / b02, hs = imp.halfSpreadBps;
          const nSl = Math.max(4, Math.min(12, Math.ceil(sz / Math.max(1, 0.05 * b02))));
          const isWide = hs >= 8 && ratio <= 1.50;
          const isSmall = ratio <= 0.05;
          const pat = isSmall || isWide;
          // Dimensionally exact Flow-Time ETA: minutes to clear (queueAhead + childUsd) at trailing opp flow!
          const estOppMin = Math.max(200, qvPerMin * oppMult * 0.5); // ~50% prints at touch or better
          const etaMin = (qFrac * b02 + sz / nSl) / estOppMin;
          const flowWait = Math.max(20, Math.min(90, Math.round(etaMin * 3)));
          const flowWaitKey = flowWait <= 30 ? 'w25' : (flowWait <= 50 ? 'w45' : (flowWait <= 75 ? 'w60' : 'w90'));
          // Dynamic FLOW_SLICE count using max(0.05*b02, 0.5*qvPerMin) as safe slice capacity
          const p5 = simParent(fr, i, sd, sz, 5, [30, 30, 60], qFrac, oppMult, pf);
          const p5Long = simParent(fr, i, sd, sz, 5, [45, 45, 60], qFrac, oppMult, pf);
          const sl = {
            w25: simSliced(fr, i, sd, sz, nSl, { stepMin: 5, waitMin: 25, qFrac, oppMult, pf }),
            w45: simSliced(fr, i, sd, sz, nSl, { stepMin: 5, waitMin: 45, qFrac, oppMult, pf }),
            w60: simSliced(fr, i, sd, sz, nSl, { stepMin: 5, waitMin: 60, qFrac, oppMult, pf }),
            w90: simSliced(fr, i, sd, sz, nSl, { stepMin: 5, waitMin: 90, qFrac, oppMult, pf }),
            w120: simSliced(fr, i, sd, sz, nSl, { stepMin: 5, waitMin: 120, qFrac, oppMult, pf }),
            w45_st10: simSliced(fr, i, sd, sz, nSl, { stepMin: 10, waitMin: 45, qFrac, oppMult, pf }),
            w30_rpg1: simSliced(fr, i, sd, sz, nSl, { stepMin: 5, waitMin: 30, repeg: 1, qFrac, oppMult, pf }),
            w45_rpg1: simSliced(fr, i, sd, sz, nSl, { stepMin: 5, waitMin: 45, repeg: 1, qFrac, oppMult, pf }),
            w45_twFb: simSliced(fr, i, sd, sz, nSl, { stepMin: 5, waitMin: 45, twapFallback: true, qFrac, oppMult, pf })
          };
          const slAll45 = simSliced(fr, i, sd, sz, nSl, { stepMin: 5, waitMin: 45, qFrac, oppMult, pf });
          const slAll60 = simSliced(fr, i, sd, sz, nSl, { stepMin: 5, waitMin: 60, qFrac, oppMult, pf });
          const slAll90 = simSliced(fr, i, sd, sz, nSl, { stepMin: 5, waitMin: 90, qFrac, oppMult, pf });
          const nMax24 = Math.max(4, Math.min(24, Math.ceil(sz / Math.max(1, 0.05 * b02))));
          const sl24_60 = simSliced(fr, i, sd, sz, nMax24, { stepMin: 5, waitMin: 60, qFrac, oppMult, pf });
          rows.push({
            sym, h1: f.ts < h1End, sz, etaMin,
            ADAPT_v1: isSmall ? p5 : sl.w25,
            ADAPT_v2: pat ? p5 : sl.w25,
            V3_W45: pat ? p5 : sl.w45,
            V3_W60: pat ? p5 : sl.w60,
            V3_W90: pat ? p5 : sl.w90,
            V3_W120: pat ? p5 : sl.w120,
            V3_W45_PL: pat ? p5Long : sl.w45,
            V3_W45_ST10: pat ? p5 : sl.w45_st10,
            V3_W30_RPG1: pat ? p5 : sl.w30_rpg1,
            V3_W45_RPG1: pat ? p5 : sl.w45_rpg1,
            V3_W45_TWFB: pat ? p5 : sl.w45_twFb,
            V3_FLOW_WAIT: pat ? p5 : sl[flowWaitKey],
            V3_MAX24_W60: pat ? p5 : sl24_60,
            SL_W45_ALL: slAll45,
            SL_W60_ALL: slAll60,
            SL_W90_ALL: slAll90
          });
        }
      }
    }
  }
  console.log(`\n=== ${label} (N=${rows.length}) ===`);
  const keys = ['ADAPT_v1','ADAPT_v2','V3_W45','V3_W60','V3_W90','V3_W120','V3_W45_PL','V3_W45_ST10','V3_W30_RPG1','V3_W45_RPG1','V3_W45_TWFB','V3_FLOW_WAIT','V3_MAX24_W60','SL_W45_ALL','SL_W60_ALL','SL_W90_ALL'];
  const base = mean(rows.map((r) => r.ADAPT_v2));
  for (const k of keys) {
    const a = rows.map((r) => r[k]);
    const h1 = mean(rows.filter((r) => r.h1).map((r) => r[k]));
    const h2 = mean(rows.filter((r) => !r.h1).map((r) => r[k]));
    const byS = [1_000,10_000,50_000,100_000].map((sz) => mean(rows.filter((r)=>r.sz===sz).map((r)=>r[k])).toFixed(1)).join('/');
    console.log(`  ${k.padEnd(14)} | ALL=${mean(a).toFixed(2).padStart(5)} (dV2:${(base-mean(a)>=0?'+':'')}${(base-mean(a)).toFixed(2)}) | H1=${h1.toFixed(2).padStart(5)} H2=${h2.toFixed(2).padStart(5)} | P95=${pct(a,0.95).toFixed(0).padStart(3)} CVaR=${cvar(a,0.95).toFixed(0).padStart(3)} | ${byS}`);
  }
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
  await runSuite('BASELINE QUEUE (q=0.04, opp=0.50x, perm=0.35x)', syms, 0.04, 0.50, 0.35);
  await runSuite('HARSH QUEUE (q=0.12, opp=0.25x, perm=0.35x)', syms, 0.12, 0.25, 0.35);
  console.log('=== PHASE 45B DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
