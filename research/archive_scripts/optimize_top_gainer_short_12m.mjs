/**
 * 365-Day (H1 2026 train | blind H2 2025) 1m Optimizer for:
 *   "when top gainer drops X% off peak -> confirm for 5m/10m/15m/30m;
 *    if OB-MR >= 70 & still >= X% below peak -> SHORT"
 *
 * Tests 5 structural levers (avoiding overfitting via strict H1 vs H2 split):
 *   1. Drop depth: -5%, -7%, -8%, -10% off 24h peak
 *   2. Confirm hold: 5m, 10m, 15m, 30m
 *   3. Top-gainer floor: +15%, +25%, +35%
 *   4. Funding regime + volScore >= 70 + OI <= 0% + volRegime >= 68
 *   5. Stop/TP geometry: Peak SL vs SL+8% vs TP1-5%/TP2-12% vs TP1-8%/TP2-18%
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

function avg(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }
function getLatestFunding(arr, ts) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time <= ts) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans >= 0 ? arr[ans].rate : 0;
}

function build1hBars(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0;
    }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v });
  return out;
}

function simShort(perp1m, startIdx, fMap, fr, slPrice, tp1Pct = 8, tp2Pct = 18, maxHold = 720) {
  const b0 = perp1m[startIdx]; if (!b0) return null;
  const entry = b0[1] * (1 - fr.entrySlip / 100);
  let sl = slPrice;
  const tp1 = entry * (1 - tp1Pct / 100);
  const tp2 = entry * (1 - tp2Pct / 100);
  let tp1Done = false, exitP = null, fundPct = 0;
  const end = Math.min(perp1m.length - 1, startIdx + maxHold);
  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const f = fMap.get(b[0]); if (f) fundPct += f * 100 * (tp1Done ? 0.5 : 1);
    if (exitP === null) {
      if (b[2] >= sl) exitP = Math.max(sl, b[1]) * (1 + fr.stopSlip / 100);
      else if (b[3] <= tp2) exitP = tp2;
      else if (!tp1Done && b[3] <= tp1) { tp1Done = true; sl = entry; }
    }
  }
  if (exitP === null) exitP = perp1m[end][4] * (1 + fr.entrySlip / 100);
  const gross = tp1Done ? ((entry - tp1) / entry) * 50 + ((entry - exitP) / entry) * 50 : ((entry - exitP) / entry) * 100;
  return { net: gross + fundPct - fr.feeRt };
}

function show(lbl, h1, h2, pred, rk = 'rP', sk = 'sP') {
  const a1 = h1.filter(pred), a2 = h2.filter(pred), all = [...a2, ...a1];
  const st = (arr, k) => {
    if (!arr.length) return { n: 0, wr: 0, pf: 0, av: 0 };
    const gw = arr.filter((x) => x[k].net > 0).reduce((s, x) => s + x[k].net, 0);
    const gl = Math.abs(arr.filter((x) => x[k].net <= 0).reduce((s, x) => s + x[k].net, 0));
    return { n: arr.length, wr: (arr.filter((x) => x[k].net > 0).length / arr.length) * 100, pf: gl > 0 ? gw / gl : 99, av: avg(arr.map((x) => x[k].net)) };
  };
  const sa = st(all, rk), s1 = st(a1, rk), s2 = st(a2, rk), ss = st(all, sk);
  if (!sa.n) return console.log(`  ${lbl.padEnd(36)} | n=   0`);
  console.log(`  ${lbl.padEnd(36)} | n=${String(sa.n).padStart(4)} (${String(s1.n).padStart(3)}/${String(s2.n).padStart(3)}) | WR:${sa.wr.toFixed(1)}% | PF:${sa.pf.toFixed(2)} (${s1.pf.toFixed(2)}/${s2.pf.toFixed(2)}) S:${ss.pf.toFixed(2)} (${sa.av>=0?'+':''}${sa.av.toFixed(2)}%)`);
}

async function scan(label, vaultDir, rosterFile, metricsDir, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const allSyms = new Set();
  for (const m of months) for (const s of roster.monthSymbols[m] || []) allSyms.add(s);

  const staticCtx = new Map();
  for (const sym of allSyms) {
    if (sym === 'BTCUSDT') continue;
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m', `${sym}.json`), 'utf8'));
      const fund = JSON.parse(await fs.readFile(path.join(vaultDir, 'funding', `${sym}.json`), 'utf8'));
      const metrics = JSON.parse(await fs.readFile(path.join(vaultDir, metricsDir, `${sym}.json`), 'utf8'));
      const fMap = new Map(); for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
      const hBars = build1hBars(k15);
      const hIdx = new Map(); for (let i = 0; i < hBars.length; i++) hIdx.set(hBars[i].time, i);
      staticCtx.set(sym, { k15, fund, fMap, metrics, hBars, hIdx });
    } catch {}
  }

  const events = [];
  for (const mk of months) {
    const [yr, mo] = mk.split('-').map(Number);
    const mStart = Date.UTC(yr, mo - 1, 1), mEnd = Date.UTC(yr, mo, 1) - 60_000;
    const cands = new Map();

    for (const sym of roster.monthSymbols[mk] || []) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15 } = sc;
      const cdByDrop = { 5: 0, 7: 0, 8: 0, 10: 0 };

      for (let i = 100; i < k15.length - 60; i++) {
        const b = k15[i], ts = b[0];
        if (ts < mStart || ts > mEnd || !roster.rosterByTime[ts]?.includes(sym)) continue;
        const chg24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        if (chg24 < 15) continue;
        let peak24 = -Infinity;
        for (let j = i - 95; j <= i; j++) if (k15[j][2] > peak24) peak24 = k15[j][2];
        const dd = ((peak24 - b[4]) / peak24) * 100;
        const pdd = ((peak24 - k15[i - 1][4]) / peak24) * 100;

        for (const d of [5, 7, 8, 10]) {
          if (dd >= d && pdd < d && ts >= cdByDrop[d]) {
            cdByDrop[d] = ts + COOLDOWN_MS;
            if (!cands.has(sym)) cands.set(sym, []);
            cands.get(sym).push({ ts, closeTs: ts + BAR15_MS, dropThr: d, peak24, chg24 });
          }
        }
      }
    }

    for (const [sym, list] of cands.entries()) {
      const sc = staticCtx.get(sym);
      let perp1m;
      try { perp1m = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(vaultDir, 'chunks_1m', mk, `${sym}.json.gz`))).toString('utf8')); } catch { continue; }
      const p1Idx = new Map(); for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

      for (const c of list) {
        const idx0 = p1Idx.get(c.closeTs);
        if (idx0 === undefined || idx0 + 90 >= perp1m.length) continue;
        const p5 = perp1m[idx0 + 4]?.[4];
        const p10 = perp1m[idx0 + 9]?.[4];
        const p15 = perp1m[idx0 + 14]?.[4];
        const p30 = perp1m[idx0 + 29]?.[4];
        if (!p15 || !p30) continue;

        const dd5 = ((c.peak24 - p5) / c.peak24) * 100;
        const dd10 = ((c.peak24 - p10) / c.peak24) * 100;
        const dd15 = ((c.peak24 - p15) / c.peak24) * 100;
        const dd30 = ((c.peak24 - p30) / c.peak24) * 100;

        const hi = sc.hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
        if (hi === undefined || hi < 25) continue;
        const hSlice = sc.hBars.slice(Math.max(0, hi - 210), hi + 1);
        const fundRate = getLatestFunding(sc.fund, c.ts);
        const fundPct = fundRate * 100;
        const kr = computeKrutonsMetrics(hSlice, { isHourly: true, fundingRate: fundRate });
        if (!kr.ready) continue;

        const p1h = Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS;
        const oi = sc.metrics.oi1h?.[p1h] || 0;
        const oi1 = sc.metrics.oi1h?.[p1h - HOUR_MS] || oi;
        const oiChg1h = oi > 0 && oi1 > 0 ? ((oi - oi1) / oi1) * 100 : 0;

        const rP = simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, c.peak24 * 1.005, 8, 18, 720);
        const sP = simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, c.peak24 * 1.005, 8, 18, 720);
        const rP5 = simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, c.peak24 * 1.005, 5, 12, 720);
        const sP5 = simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, c.peak24 * 1.005, 5, 12, 720);
        const rP24 = simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, c.peak24 * 1.005, 6, 15, 1440);
        const sP24 = simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, c.peak24 * 1.005, 6, 15, 1440);
        const r30 = simShort(perp1m, idx0 + 30, sc.fMap, FR_REAL, c.peak24 * 1.005, 6, 15, 720);
        const s30 = simShort(perp1m, idx0 + 30, sc.fMap, FR_STRESS, c.peak24 * 1.005, 6, 15, 720);
        const r5m = simShort(perp1m, idx0 + 5, sc.fMap, FR_REAL, c.peak24 * 1.005, 6, 15, 720);
        const s5m = simShort(perp1m, idx0 + 5, sc.fMap, FR_STRESS, c.peak24 * 1.005, 6, 15, 720);
        if (!rP || !rP5 || !rP24 || !r30 || !r5m) continue;

        events.push({
          dropThr: c.dropThr, chg24: c.chg24, fundPct, oiChg1h,
          held5: dd5 >= c.dropThr, held10: dd10 >= c.dropThr, held15: dd15 >= c.dropThr, held30: dd30 >= c.dropThr,
          ob: kr.overboughtMR, volScore: kr.volScore, volRegime: kr.volRegime, mom: kr.momScore,
          rP, sP, rP5, sP5, rP24, sP24, r30, s30, r5m, s5m
        });
      }
    }
  }
  console.log(`  [${label}] events=${events.length}`);
  return events;
}

async function main() {
  const t0 = Date.now();
  console.log('Optimizing top-gainer drop -> confirm -> OB-MR SHORT (H1 2026 | blind H2 2025)...');
  const h2 = await scan('H2_2025', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await scan('H1_2026', '/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);

  const core = (e) => e.ob >= 70 && e.fundPct < 0 && e.volScore >= 70;
  console.log(`\n=== 365d SHORT OPTIMIZER (${((Date.now() - t0) / 1000).toFixed(1)}s) ===\n`);

  console.log('--- 1. DROP DEPTH (-5% vs -7% vs -8% vs -10%, with OB>=70 + f<0 + vol>=70, held 15m, Peak SL) ---');
  for (const d of [5, 7, 8, 10]) {
    show(`Drop -${d}% @15m (core)`, h1, h2, (e) => e.dropThr === d && e.held15 && core(e));
  }

  console.log('\n--- 2. CONFIRM TIME (5m vs 15m vs 30m, Drop -5% + core, Peak SL) ---');
  show('5m confirm  (TP1-6 / TP2-15)',  h1, h2, (e) => e.dropThr === 5 && e.held5 && core(e), 'r5m', 's5m');
  show('15m confirm (TP1-8 / TP2-18)',  h1, h2, (e) => e.dropThr === 5 && e.held15 && core(e), 'rP', 'sP');
  show('15m confirm (TP1-5 / TP2-12)',  h1, h2, (e) => e.dropThr === 5 && e.held15 && core(e), 'rP5', 'sP5');
  show('15m confirm (TP1-6/-15, 24h)',  h1, h2, (e) => e.dropThr === 5 && e.held15 && core(e), 'rP24', 'sP24');
  show('30m confirm (TP1-6 / TP2-15)',  h1, h2, (e) => e.dropThr === 5 && e.held30 && core(e), 'r30', 's30');

  console.log('\n--- 3. TOP-GAINER FLOOR (Drop -5% @15m + core, Peak SL) ---');
  for (const g of [15, 25, 35]) {
    show(`24h >= +${g}% (core)`, h1, h2, (e) => e.dropThr === 5 && e.held15 && e.chg24 >= g && core(e));
  }

  console.log('\n--- 4. EXTRA GATES ON DROP -5% @15m (core = OB>=70 + f<0 + vol>=70) ---');
  show('Core + OI <= 0%',               h1, h2, (e) => e.dropThr === 5 && e.held15 && core(e) && e.oiChg1h <= 0);
  show('Core + OI > 0%',                h1, h2, (e) => e.dropThr === 5 && e.held15 && core(e) && e.oiChg1h > 0);
  show('Core + volRegime >= 68',        h1, h2, (e) => e.dropThr === 5 && e.held15 && core(e) && e.volRegime >= 68);
  show('Core + -0.05 < fund < 0%',      h1, h2, (e) => e.dropThr === 5 && e.held15 && core(e) && e.fundPct > -0.05);
  show('Core + fund <= -0.05%',         h1, h2, (e) => e.dropThr === 5 && e.held15 && core(e) && e.fundPct <= -0.05);
  show('Core + OB >= 80',               h1, h2, (e) => e.dropThr === 5 && e.held15 && core(e) && e.ob >= 80);
  show('Core + OB>=75 + TP1-5/12',      h1, h2, (e) => e.dropThr === 5 && e.held15 && core(e) && e.ob >= 75, 'rP5', 'sP5');
  show('Core + OI<=0 + TP1-6/15 24h',   h1, h2, (e) => e.dropThr === 5 && e.held15 && core(e) && e.oiChg1h <= 0, 'rP24', 'sP24');
  show('Core + -0.05<f<0 + TP1-5/12',   h1, h2, (e) => e.dropThr === 5 && e.held15 && core(e) && e.fundPct > -0.05, 'rP5', 'sP5');
  show('Drop -7% + core + OI<=0%',      h1, h2, (e) => e.dropThr === 7 && e.held15 && core(e) && e.oiChg1h <= 0);
  show('Drop -8% + core + OI<=0%',      h1, h2, (e) => e.dropThr === 8 && e.held15 && core(e) && e.oiChg1h <= 0);
  show('Drop -7% + core + TP1-6/15 24h',h1, h2, (e) => e.dropThr === 7 && e.held15 && core(e), 'rP24', 'sP24');
}

main().catch((e) => { console.error(e); process.exit(1); });
