/**
 * 18-MONTH (H2'25 + H1'26 + blind Q3'26 + blind Q4'26) Optimizer for:
 *   WIDE-H: 24h>=+12%, -5% drop held 15m, OB>=60, vol>=60, -0.05%<fund<0%, PeakSL, TP1-8/-18, 6h CD
 *
 * Tests 6 concrete levers with FULL compounded portfolio simulation ($1k, 3x, max 4, 5% risk cap):
 *   1. Funding sub-band (-0.04..0%, -0.035..0%, -0.03..0%, -0.05..-0.005%)
 *   2. TP / Hold geometry (-8/-18 12h, -8/-22 16h, -10/-22 16h, -6/-18 12h, -8/-18 24h, BE@-5% MFE)
 *   3. Peak SL buffer (1.005 vs 1.015 vs 1.025)
 *   4. Krutons volRegime (sweet-spot ATR) & momScore
 *   5. Confirm time (5m vs 10m vs 15m)
 *   6. 4h vs 6h vs 12h cooldown + combined winners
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

function simShort(perp1m, startIdx, fMap, fr, slPrice, tp1Pct, tp2Pct, maxHold = 720, beAtPct = 0) {
  const b0 = perp1m[startIdx]; if (!b0) return null;
  const entry = b0[1] * (1 - fr.entrySlip / 100);
  let sl = slPrice;
  const tp1 = entry * (1 - tp1Pct / 100);
  const tp2 = entry * (1 - tp2Pct / 100);
  let tp1Done = false, exitP = null, fundPct = 0;
  let exitTs = perp1m[Math.min(perp1m.length - 1, startIdx + maxHold)][0];
  const end = Math.min(perp1m.length - 1, startIdx + maxHold);
  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const f = fMap.get(b[0]); if (f) fundPct += f * 100 * (tp1Done ? 0.5 : 1);
    if (exitP === null) {
      if (b[2] >= sl) { exitP = Math.max(sl, b[1]) * (1 + fr.stopSlip / 100); exitTs = b[0]; }
      else if (b[3] <= tp2) { exitP = tp2; exitTs = b[0]; }
      else if (!tp1Done && b[3] <= tp1) { tp1Done = true; sl = entry; }
      else if (beAtPct > 0 && !tp1Done && b[3] <= entry * (1 - beAtPct / 100)) { sl = Math.min(sl, entry * 0.998); }
    }
  }
  if (exitP === null) exitP = perp1m[end][4] * (1 + fr.entrySlip / 100);
  const gross = tp1Done ? ((entry - tp1) / entry) * 50 + ((entry - exitP) / entry) * 50 : ((entry - exitP) / entry) * 100;
  return { net: gross + fundPct - fr.feeRt, exitTs };
}

function simPortfolio(trades, k) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = 1000, peak = 1000, dd = 0;
  const open = [];
  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnl;
        if (eq > peak) peak = eq;
        const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
        open.splice(i, 1);
      }
    }
    if (open.length >= 4 || eq < 100) continue;
    const slFrac = Math.max(0.02, Math.abs(t.slDistPct) / 100);
    const margin = Math.min(eq * 0.25, (eq * 0.05) / (slFrac * 3));
    open.push({ exitTs: t[k].exitTs, pnl: margin * 3 * (t[k].net / 100) });
  }
  for (const o of open) {
    eq += o.pnl; if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
  }
  return { roi: ((eq - 1000) / 1000) * 100, dd };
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

    const cands = new Map();
    for (const sym of syms) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15 } = sc;
      let cd = 0;
      for (let i = 100; i < k15.length - 60; i++) {
        const b = k15[i], ts = b[0];
        if (ts < cStart || ts > cEnd || ts < cd || !roster.rosterByTime[ts]?.includes(sym)) continue;
        const chg24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        if (chg24 < 12) continue;
        let peak24 = -Infinity;
        for (let j = i - 95; j <= i; j++) if (k15[j][2] > peak24) peak24 = k15[j][2];
        const dd = ((peak24 - b[4]) / peak24) * 100;
        const pdd = ((peak24 - k15[i - 1][4]) / peak24) * 100;
        if (dd >= 5 && pdd < 5) {
          cd = ts + 4 * HOUR_MS;
          if (!cands.has(sym)) cands.set(sym, []);
          cands.get(sym).push({ ts, closeTs: ts + BAR15_MS, peak24, chg24, ret15: ((b[4] - b[1]) / b[1]) * 100 });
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

      let last6h = 0, last12h = 0;
      for (const c of list) {
        const idx0 = p1Idx.get(c.closeTs);
        if (idx0 === undefined || idx0 + 80 >= perp1m.length) continue;
        const p5 = perp1m[idx0 + 4]?.[4];
        const p10 = perp1m[idx0 + 9]?.[4];
        const p15 = perp1m[idx0 + 14]?.[4];
        if (!p15) continue;

        const fundRate = getLatestFunding(sc.fund, c.ts);
        const fundPct = fundRate * 100;
        if (!(fundPct < 0 && fundPct > -0.05)) continue; // keep golden funding band!

        const hi = sc.hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
        if (hi === undefined || hi < 25) continue;
        const kr = computeKrutonsMetrics(sc.hBars.slice(Math.max(0, hi - 210), hi + 1), { isHourly: true, fundingRate: fundRate });
        if (!kr.ready || kr.overboughtMR < 60 || kr.volScore < 60) continue;

        const is6h = c.ts >= last6h;
        const is12h = c.ts >= last12h;
        if (is6h) last6h = c.ts + 6 * HOUR_MS;
        if (is12h) last12h = c.ts + 12 * HOUR_MS;

        const entryRef = perp1m[idx0 + 15][1];
        const sl005 = c.peak24 * 1.005;
        const sl015 = c.peak24 * 1.015;
        const sl025 = c.peak24 * 1.025;
        const slDistPct = ((sl005 - entryRef) / entryRef) * 100;

        events.push({
          vault: label, entryTs: perp1m[idx0 + 15][0],
          is6h, is12h, chg24: c.chg24, ret15: c.ret15, fundPct, slDistPct,
          held5: ((c.peak24 - p5) / c.peak24) * 100 >= 5,
          held10: ((c.peak24 - p10) / c.peak24) * 100 >= 5,
          held15: ((c.peak24 - p15) / c.peak24) * 100 >= 5,
          ob: kr.overboughtMR, volScore: kr.volScore, volRegime: kr.volRegime, mom: kr.momScore,
          // Exit grid
          rBase:   simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL,   sl005, 8, 18, 720),
          sBase:   simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl005, 8, 18, 720),
          r822_16: simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL,   sl005, 8, 22, 960),
          s822_16: simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl005, 8, 22, 960),
          r1022:   simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL,   sl005, 10, 22, 960),
          s1022:   simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl005, 10, 22, 960),
          r618:    simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL,   sl005, 6, 18, 720),
          s618:    simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl005, 6, 18, 720),
          r24h:    simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL,   sl005, 8, 18, 1440),
          s24h:    simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl005, 8, 18, 1440),
          r24h22:  simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL,   sl005, 8, 22, 1440),
          s24h22:  simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl005, 8, 22, 1440),
          rBe5:    simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL,   sl005, 8, 18, 720, 5),
          sBe5:    simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl005, 8, 18, 720, 5),
          rSl015:  simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL,   sl015, 8, 18, 720),
          sSl015:  simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl015, 8, 18, 720),
          rSl025:  simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL,   sl025, 8, 18, 720),
          sSl025:  simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl025, 8, 18, 720),
          r5m:     simShort(perp1m, idx0 + 5,  sc.fMap, FR_REAL,   sl005, 8, 18, 720),
          s5m:     simShort(perp1m, idx0 + 5,  sc.fMap, FR_STRESS, sl005, 8, 18, 720),
          r10m:    simShort(perp1m, idx0 + 10, sc.fMap, FR_REAL,   sl005, 8, 18, 720),
          s10m:    simShort(perp1m, idx0 + 10, sc.fMap, FR_STRESS, sl005, 8, 18, 720)
        });
      }
    }
  }
  console.log(`  [${label}] core-pool=${events.length}`);
  return events;
}

function pfOf(arr, k) {
  if (!arr.length) return 0;
  const gw = arr.filter((x) => x[k].net > 0).reduce((s, x) => s + x[k].net, 0);
  const gl = Math.abs(arr.filter((x) => x[k].net <= 0).reduce((s, x) => s + x[k].net, 0));
  return gl > 0 ? gw / gl : (gw > 0 ? 99 : 0);
}

function show(lbl, sets, pred, rk = 'rBase', sk = 'sBase') {
  const all = sets.flatMap((s) => s.filter(pred));
  if (!all.length) return console.log(`  ${lbl.padEnd(32)} | n=   0`);
  const wr = (all.filter((x) => x[rk].net > 0).length / all.length) * 100;
  const pfs = sets.map((s) => pfOf(s.filter(pred), rk).toFixed(2));
  const pR = simPortfolio(all, rk), pS = simPortfolio(all, sk);
  const sumPct = all.reduce((s, x) => s + x[rk].net, 0);
  console.log(
    `  ${lbl.padEnd(32)} | n=${String(all.length).padStart(3)} | WR:${wr.toFixed(1)}% | PF:${pfOf(all,rk).toFixed(2)} S:${pfOf(all,sk).toFixed(2)} Sum:${sumPct>=0?'+':''}${sumPct.toFixed(0)}% | Port:${pR.roi>=0?'+':''}${pR.roi.toFixed(0)}% (S:${pS.roi>=0?'+':''}${pS.roi.toFixed(0)}%) DD:${pR.dd.toFixed(1)}% | [${pfs.join(' ')}]`
  );
}

async function main() {
  const t0 = Date.now();
  const h2 = await loadVault({ label: 'H2_2025', dir: '/tmp/token_scanner_2025_h2', rosterFile: 'roster_h2_2025.json', mode: 'month', subList: ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], isGzip: true });
  const h1 = await loadVault({ label: 'H1_2026', dir: '/tmp/token_scanner_2026_h1', rosterFile: 'roster_h1.json', mode: 'month', subList: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], isGzip: true });
  const q3 = await loadVault({ label: 'Q3_2026', dir: '/tmp/token_scanner_90d_oos', rosterFile: 'roster_oos.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], isGzip: false });
  const q4 = await loadVault({ label: 'Q4_2026', dir: '/tmp/token_scanner_90d', rosterFile: 'roster_90d.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], isGzip: false });

  const sets = [h2, h1, q3, q4];
  const base = (e) => e.is6h && e.held15;
  console.log(`\n=== 18-MONTH WIDE-H OPTIMIZER (${((Date.now() - t0) / 1000).toFixed(1)}s) | Periods: [H2'25 H1'26 Q3'26 Q4'26] ===\n`);

  console.log('--- 1. TP / HOLD / SL BUFFER GEOMETRY ---');
  show('WIDE-H BASE (-8/-18, 12h, 0.5%)', sets, base, 'rBase', 'sBase');
  show('TP1-8 / TP2-22 (16h hold)',         sets, base, 'r822_16', 's822_16');
  show('TP1-10 / TP2-22 (16h hold)',        sets, base, 'r1022', 's1022');
  show('TP1-6 / TP2-18 (12h hold)',         sets, base, 'r618', 's618');
  show('TP1-8 / TP2-18 (24h hold)',         sets, base, 'r24h', 's24h');
  show('TP1-8 / TP2-22 (24h hold)',         sets, base, 'r24h22', 's24h22');
  show('BE @ -5% MFE (-8/-18, 12h)',        sets, base, 'rBe5', 'sBe5');
  show('SL buffer +1.5% above peak',        sets, base, 'rSl015', 'sSl015');
  show('SL buffer +2.5% above peak',        sets, base, 'rSl025', 'sSl025');

  console.log('\n--- 2. FUNDING SUB-BAND INSIDE (-0.05%, 0%) ---');
  show('fund (-0.050 .. 0%)  [BASE]',       sets, base);
  show('fund (-0.040 .. 0%)',               sets, (e) => base(e) && e.fundPct > -0.04);
  show('fund (-0.035 .. 0%)',               sets, (e) => base(e) && e.fundPct > -0.035);
  show('fund (-0.030 .. 0%)',               sets, (e) => base(e) && e.fundPct > -0.03);
  show('fund (-0.050 .. -0.005%)',          sets, (e) => base(e) && e.fundPct < -0.005);

  console.log('\n--- 3. CONFIRM TIME & COOLDOWN ---');
  show('5m confirm  (6h CD)',               sets, (e) => e.is6h && e.held5, 'r5m', 's5m');
  show('10m confirm (6h CD)',               sets, (e) => e.is6h && e.held10, 'r10m', 's10m');
  show('15m confirm (4h CD)',               sets, (e) => e.held15);
  show('15m confirm (6h CD) [BASE]',        sets, base);
  show('15m confirm (12h CD)',              sets, (e) => e.is12h && e.held15);

  console.log('\n--- 4. KRUTONS QUALITY FILTERS (volRegime / momScore / red bar) ---');
  show('volRegime >= 68 (sweet spot)',      sets, (e) => base(e) && e.volRegime >= 68);
  show('volRegime < 68 (chaos/dead)',       sets, (e) => base(e) && e.volRegime < 68);
  show('volRegime >= 55',                   sets, (e) => base(e) && e.volRegime >= 55);
  show('momScore >= 85',                    sets, (e) => base(e) && e.mom >= 85);
  show('momScore < 85',                     sets, (e) => base(e) && e.mom < 85);
  show('OB >= 70 (tighter)',                sets, (e) => base(e) && e.ob >= 70);
  show('volScore >= 70 (tighter)',          sets, (e) => base(e) && e.volScore >= 70);
  show('Red 15m trigger bar',               sets, (e) => base(e) && e.ret15 < 0);

  console.log('\n--- 5. COMBINED TOP CANDIDATES ---');
  show('4h CD + (-8/-22 24h)',              sets, (e) => e.held15, 'r24h22', 's24h22');
  show('6h CD + (-8/-22 24h) + f>-0.04',    sets, (e) => base(e) && e.fundPct > -0.04, 'r24h22', 's24h22');
  show('6h CD + (-8/-22 16h) + v>=70',      sets, (e) => base(e) && e.volScore >= 70, 'r822_16', 's822_16');
  show('6h CD + (-8/-22 24h) + OB>=70',     sets, (e) => base(e) && e.ob >= 70, 'r24h22', 's24h22');
  show('6h CD + (-10/-22 16h) + f>-0.04',   sets, (e) => base(e) && e.fundPct > -0.04, 'r1022', 's1022');
  show('6h CD + (-8/-18 24h) + vr>=55',     sets, (e) => base(e) && e.volRegime >= 55, 'r24h', 's24h');
}

main().catch((e) => { console.error(e); process.exit(1); });
