/**
 * 18-MONTH (H2 2025 + H1 2026 + blind Q3 2026 + blind Q4 2026) Window-Widening Sweep
 * for: Top-Gainer Drop -> 15m Confirm -> OB-MR Short (TP1-5%/-12% AND TP1-8%/-18%)
 *
 * Goal: Find which gate relaxations safely OPEN MORE TRADES (2x-4x volume) while staying
 * profitable across ALL 4 periods (H2'25, H1'26, blind Q3'26, blind Q4'26) + STRESS > 1.0!
 * Also checks capping Peak SL at 8% / 10% (noticed INIT -13.9% / FRAX -14.5% blowouts!).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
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

function simShort(perp1m, startIdx, fMap, fr, slPrice, tp1Pct, tp2Pct, maxHold = 720) {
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
  return gross + fundPct - fr.feeRt;
}

async function loadVault({ label, dir, rosterFile, mode, subList, isGzip }) {
  const roster = JSON.parse(await fs.readFile(path.join(dir, rosterFile), 'utf8'));
  const symsSet = new Set();
  for (const k of subList) {
    const list = mode === 'month' ? roster.monthSymbols[k] : roster.chunkSymbols[k.ck];
    for (const s of list || []) symsSet.add(s);
  }
  const staticCtx = new Map();
  for (const sym of symsSet) {
    if (sym === 'BTCUSDT') continue;
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', `${sym}.json`), 'utf8'));
      const fund = JSON.parse(await fs.readFile(path.join(dir, 'funding', `${sym}.json`), 'utf8'));
      const fMap = new Map(); for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
      const hBars = build1hBars(k15);
      const hIdx = new Map(); for (let i = 0; i < hBars.length; i++) hIdx.set(hBars[i].time, i);
      staticCtx.set(sym, { k15, fund, fMap, hBars, hIdx });
    } catch {}
  }

  const events = [];
  const totalSpan = (roster.endTs || 0) - (roster.startTs || 0);
  for (let idx = 0; idx < subList.length; idx++) {
    const item = subList[idx];
    let cStart, cEnd, syms, chunkPathDir;
    if (mode === 'month') {
      const [yr, mo] = item.split('-').map(Number);
      cStart = Date.UTC(yr, mo - 1, 1); cEnd = Date.UTC(yr, mo, 1) - 60_000;
      syms = roster.monthSymbols[item] || [];
      chunkPathDir = path.join(dir, 'chunks_1m', item);
    } else {
      cStart = roster.startTs + idx * (totalSpan / 3);
      cEnd = roster.startTs + (idx + 1) * (totalSpan / 3);
      syms = roster.chunkSymbols[item.ck] || [];
      chunkPathDir = path.join(dir, item.chunkDir, item.sub);
    }

    // Collect relaxed pool: 24h >= +10%, first drop >= 3.5% (covers -3.5% and -5% with 6h CD!)
    const cands = new Map();
    for (const sym of syms) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15 } = sc;
      const cd = { 4: 0, 5: 0 };
      for (let i = 100; i < k15.length - 60; i++) {
        const b = k15[i], ts = b[0];
        if (ts < cStart || ts > cEnd || !roster.rosterByTime[ts]?.includes(sym)) continue;
        const chg24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        if (chg24 < 10) continue;
        let peak24 = -Infinity;
        for (let j = i - 95; j <= i; j++) if (k15[j][2] > peak24) peak24 = k15[j][2];
        const dd = ((peak24 - b[4]) / peak24) * 100;
        const pdd = ((peak24 - k15[i - 1][4]) / peak24) * 100;
        for (const d of [4, 5]) {
          if (dd >= d && pdd < d && ts >= cd[d]) {
            cd[d] = ts + 6 * HOUR_MS; // 6h CD (tracks ts so we can enforce 12h too!)
            if (!cands.has(sym)) cands.set(sym, []);
            cands.get(sym).push({ ts, closeTs: ts + BAR15_MS, dropThr: d, peak24, chg24 });
          }
        }
      }
    }

    for (const [sym, list] of cands.entries()) {
      const sc = staticCtx.get(sym);
      let perp1m;
      try {
        if (isGzip) perp1m = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(chunkPathDir, `${sym}.json.gz`))).toString('utf8'));
        else perp1m = JSON.parse(await fs.readFile(path.join(chunkPathDir, `${sym}.json`), 'utf8'));
      } catch { continue; }
      const p1Idx = new Map(); for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

      let last12hTs = { 4: 0, 5: 0 };
      for (const c of list) {
        const idx0 = p1Idx.get(c.closeTs);
        if (idx0 === undefined || idx0 + 80 >= perp1m.length) continue;
        const p15 = perp1m[idx0 + 14]?.[4];
        if (!p15 || ((c.peak24 - p15) / c.peak24) * 100 < c.dropThr) continue;

        const hi = sc.hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
        if (hi === undefined || hi < 25) continue;
        const hSlice = sc.hBars.slice(Math.max(0, hi - 210), hi + 1);
        const fundRate = getLatestFunding(sc.fund, c.ts);
        const fundPct = fundRate * 100;
        const kr = computeKrutonsMetrics(hSlice, { isHourly: true, fundingRate: fundRate });
        if (!kr.ready) continue;

        const entryRef = perp1m[idx0 + 15][1];
        const peakSl = c.peak24 * 1.005;
        const cap8Sl = Math.min(peakSl, entryRef * 1.08);
        const cap10Sl = Math.min(peakSl, entryRef * 1.10);

        const is12hOk = c.ts >= last12hTs[c.dropThr];
        if (is12hOk) last12hTs[c.dropThr] = c.ts + 12 * HOUR_MS;

        const r5 = simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, peakSl, 5, 12);
        const s5 = simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, peakSl, 5, 12);
        const r5C8 = simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, cap8Sl, 5, 12);
        const s5C8 = simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, cap8Sl, 5, 12);
        const r5C10 = simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, cap10Sl, 5, 12);
        const s5C10 = simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, cap10Sl, 5, 12);
        const r8 = simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, peakSl, 8, 18);
        const s8 = simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, peakSl, 8, 18);
        if (r5 === null) continue;

        events.push({
          vault: label, dropThr: c.dropThr, is12hOk, chg24: c.chg24, fundPct,
          ob: kr.overboughtMR, volScore: kr.volScore, volRegime: kr.volRegime,
          r5, s5, r5C8, s5C8, r5C10, s5C10, r8, s8
        });
      }
    }
  }
  console.log(`  [${label}] loaded ${events.length} relaxed events`);
  return events;
}

function pfOf(arr, k) {
  if (!arr.length) return 0;
  const gw = arr.filter((x) => x[k] > 0).reduce((s, x) => s + x[k], 0);
  const gl = Math.abs(arr.filter((x) => x[k] <= 0).reduce((s, x) => s + x[k], 0));
  return gl > 0 ? gw / gl : (gw > 0 ? 99 : 0);
}

function show(lbl, sets, pred, rk = 'r5', sk = 's5') {
  const all = sets.flatMap((s) => s.filter(pred));
  const wr = all.length ? (all.filter((x) => x[rk] > 0).length / all.length) * 100 : 0;
  const pfs = sets.map((s) => pfOf(s.filter(pred), rk).toFixed(2));
  const allPf = pfOf(all, rk), allSPf = pfOf(all, sk);
  const av = avg(all.map((x) => x[rk]));
  console.log(
    `  ${lbl.padEnd(36)} | n=${String(all.length).padStart(4)} | WR:${wr.toFixed(1)}% | PF:${allPf.toFixed(2)} S:${allSPf.toFixed(2)} (${av>=0?'+':''}${av.toFixed(2)}%) | [H2'25:${pfs[0]} H1'26:${pfs[1]} Q3'26:${pfs[2]} Q4'26:${pfs[3]}]`
  );
}

async function main() {
  const t0 = Date.now();
  console.log('Running 18-MONTH window-widening sweep (H2\'25 + H1\'26 + blind Q3\'26 + blind Q4\'26)...');
  const h2 = await loadVault({ label: 'H2_2025', dir: '/tmp/token_scanner_2025_h2', rosterFile: 'roster_h2_2025.json', mode: 'month', subList: ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], isGzip: true });
  const h1 = await loadVault({ label: 'H1_2026', dir: '/tmp/token_scanner_2026_h1', rosterFile: 'roster_h1.json', mode: 'month', subList: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], isGzip: true });
  const q3 = await loadVault({ label: 'Q3_2026', dir: '/tmp/token_scanner_90d_oos', rosterFile: 'roster_oos.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], isGzip: false });
  const q4 = await loadVault({ label: 'Q4_2026', dir: '/tmp/token_scanner_90d', rosterFile: 'roster_90d.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], isGzip: false });

  const sets = [h2, h1, q3, q4];
  console.log(`\n=== 18-MONTH WINDOW-WIDENING SWEEP (${((Date.now() - t0) / 1000).toFixed(1)}s) ===\n`);

  console.log('--- 1. ORIGINAL OPT + SL CAP FIX (TP1-5/-12 unless noted) ---');
  const orig = (e) => e.dropThr === 5 && e.is12hOk && e.chg24 >= 15 && e.ob >= 70 && e.volScore >= 70 && e.fundPct < 0 && e.fundPct > -0.05;
  show('ORIG PeakSL (TP1-5/-12)',          sets, orig, 'r5', 's5');
  show('ORIG SL cap 10% (TP1-5/-12)',      sets, orig, 'r5C10', 's5C10');
  show('ORIG SL cap  8% (TP1-5/-12)',      sets, orig, 'r5C8', 's5C8');
  show('ORIG PeakSL (TP1-8/-18 ref)',      sets, orig, 'r8', 's8');

  console.log('\n--- 2. WIDENING ONE GATE AT A TIME (PeakSL, TP1-5/-12) ---');
  show('24h >= +12% (was +15%)',           sets, (e) => e.dropThr === 5 && e.is12hOk && e.chg24 >= 12 && e.ob >= 70 && e.volScore >= 70 && e.fundPct < 0 && e.fundPct > -0.05);
  show('24h >= +10% (was +15%)',           sets, (e) => e.dropThr === 5 && e.is12hOk && e.chg24 >= 10 && e.ob >= 70 && e.volScore >= 70 && e.fundPct < 0 && e.fundPct > -0.05);
  show('OB >= 60 (was 70)',                sets, (e) => e.dropThr === 5 && e.is12hOk && e.chg24 >= 15 && e.ob >= 60 && e.volScore >= 70 && e.fundPct < 0 && e.fundPct > -0.05);
  show('OB >= 50 (was 70)',                sets, (e) => e.dropThr === 5 && e.is12hOk && e.chg24 >= 15 && e.ob >= 50 && e.volScore >= 70 && e.fundPct < 0 && e.fundPct > -0.05);
  show('volScore >= 55 (1.4x, was 70)',    sets, (e) => e.dropThr === 5 && e.is12hOk && e.chg24 >= 15 && e.ob >= 70 && e.volScore >= 55 && e.fundPct < 0 && e.fundPct > -0.05);
  show('volScore >= 0 (dropped!)',         sets, (e) => e.dropThr === 5 && e.is12hOk && e.chg24 >= 15 && e.ob >= 70 && e.fundPct < 0 && e.fundPct > -0.05);
  show('fund (-0.05 .. +0.01%)',           sets, (e) => e.dropThr === 5 && e.is12hOk && e.chg24 >= 15 && e.ob >= 70 && e.volScore >= 70 && e.fundPct <= 0.01 && e.fundPct > -0.05);
  show('fund (-0.05 .. +0.02%)',           sets, (e) => e.dropThr === 5 && e.is12hOk && e.chg24 >= 15 && e.ob >= 70 && e.volScore >= 70 && e.fundPct <= 0.02 && e.fundPct > -0.05);
  show('fund (-0.08 .. +0.01%)',           sets, (e) => e.dropThr === 5 && e.is12hOk && e.chg24 >= 15 && e.ob >= 70 && e.volScore >= 70 && e.fundPct <= 0.01 && e.fundPct > -0.08);
  show('Drop -4% (was -5%)',               sets, (e) => e.dropThr === 4 && e.is12hOk && e.chg24 >= 15 && e.ob >= 70 && e.volScore >= 70 && e.fundPct < 0 && e.fundPct > -0.05);
  show('6h Cooldown (was 12h)',            sets, (e) => e.dropThr === 5 && e.chg24 >= 15 && e.ob >= 70 && e.volScore >= 70 && e.fundPct < 0 && e.fundPct > -0.05);

  console.log('\n--- 3. BEST WIDE COMBOS (2x–4x MORE TRADES) ---');
  show('WIDE-A: +10% + OB>=60 + v>=55',    sets, (e) => e.dropThr === 5 && e.chg24 >= 10 && e.ob >= 60 && e.volScore >= 55 && e.fundPct < 0 && e.fundPct > -0.05);
  show('WIDE-B: +10% + OB>=60 + f<=+0.01', sets, (e) => e.dropThr === 5 && e.chg24 >= 10 && e.ob >= 60 && e.volScore >= 60 && e.fundPct <= 0.01 && e.fundPct > -0.05);
  show('WIDE-C: +12% + OB>=65 + v>=60 -4%',sets, (e) => e.dropThr === 4 && e.chg24 >= 12 && e.ob >= 65 && e.volScore >= 60 && e.fundPct < 0 && e.fundPct > -0.05);
  show('WIDE-D: +10% + OB>=60 + v>=60 SL8',sets, (e) => e.dropThr === 5 && e.chg24 >= 10 && e.ob >= 60 && e.volScore >= 60 && e.fundPct < 0 && e.fundPct > -0.05, 'r5C8', 's5C8');
  show('WIDE-E: +10% + OB>=60 + v>=60 8/18',sets,(e) => e.dropThr === 5 && e.chg24 >= 10 && e.ob >= 60 && e.volScore >= 60 && e.fundPct < 0 && e.fundPct > -0.05, 'r8', 's8');
  show('WIDE-F: +10% + OB>=70 + v>=60 f<=01',sets,(e)=> e.dropThr === 5 && e.chg24 >= 10 && e.ob >= 70 && e.volScore >= 60 && e.fundPct <= 0.01 && e.fundPct > -0.05);
  show('WIDE-G: +10% + OB>=70 + v>=60 f<=01[8/18]',sets,(e)=> e.dropThr === 5 && e.chg24 >= 10 && e.ob >= 70 && e.volScore >= 60 && e.fundPct <= 0.01 && e.fundPct > -0.05, 'r8', 's8');
  show('WIDE-H: +12% + OB>=60 + v>=60 f<0[8/18]',sets,(e)=> e.dropThr === 5 && e.chg24 >= 12 && e.ob >= 60 && e.volScore >= 60 && e.fundPct < 0 && e.fundPct > -0.05, 'r8', 's8');
}

main().catch((e) => { console.error(e); process.exit(1); });
