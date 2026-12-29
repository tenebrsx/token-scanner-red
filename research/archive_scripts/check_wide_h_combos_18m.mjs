/**
 * Clean plateau + combined-winner verification for WIDE-H (18 months).
 * Uses realistic post-signal cooldowns, exact per-variant SL distances,
 * and prints separate IS (H2'25+H1'26) vs blind OOS (Q3'26+Q4'26) PF + per-period PFs.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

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
  let exitTs = perp1m[end][0];
  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const f = fMap.get(b[0]); if (f) fundPct += f * 100 * (tp1Done ? 0.5 : 1);
    if (exitP === null) {
      if (b[2] >= sl) { exitP = Math.max(sl, b[1]) * (1 + fr.stopSlip / 100); exitTs = b[0]; }
      else if (b[3] <= tp2) { exitP = tp2; exitTs = b[0]; }
      else if (!tp1Done && b[3] <= tp1) { tp1Done = true; sl = entry; }
    }
  }
  if (exitP === null) exitP = perp1m[end][4] * (1 + fr.entrySlip / 100);
  const gross = tp1Done ? ((entry - tp1) / entry) * 50 + ((entry - exitP) / entry) * 50 : ((entry - exitP) / entry) * 100;
  return { net: gross + fundPct - fr.feeRt, exitTs };
}

function applyCooldown(events, cdHours) {
  const out = [];
  const lastBySym = new Map();
  const sorted = [...events].sort((a, b) => a.entryTs - b.entryTs);
  for (const e of sorted) {
    const last = lastBySym.get(e.sym) || 0;
    if (e.entryTs >= last) {
      out.push(e);
      lastBySym.set(e.sym, e.entryTs + cdHours * HOUR_MS);
    }
  }
  return out;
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
      for (let i = 100; i < k15.length - 60; i++) {
        const b = k15[i], ts = b[0];
        if (ts < cStart || ts > cEnd || !roster.rosterByTime[ts]?.includes(sym)) continue;
        const chg24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        if (chg24 < 12) continue;
        let peak24 = -Infinity;
        for (let j = i - 95; j <= i; j++) if (k15[j][2] > peak24) peak24 = k15[j][2];
        const dd = ((peak24 - b[4]) / peak24) * 100;
        const pdd = ((peak24 - k15[i - 1][4]) / peak24) * 100;
        if (dd >= 5 && pdd < 5) {
          if (!cands.has(sym)) cands.set(sym, []);
          cands.get(sym).push({ ts, closeTs: ts + BAR15_MS, peak24, chg24 });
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

      for (const c of list) {
        const idx0 = p1Idx.get(c.closeTs);
        if (idx0 === undefined || idx0 + 80 >= perp1m.length) continue;
        const p15 = perp1m[idx0 + 14]?.[4];
        if (!p15 || ((c.peak24 - p15) / c.peak24) * 100 < 5) continue;

        const fundRate = getLatestFunding(sc.fund, c.ts);
        const fundPct = fundRate * 100;
        if (!(fundPct < 0 && fundPct > -0.05)) continue;

        const hi = sc.hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
        if (hi === undefined || hi < 25) continue;
        const kr = computeKrutonsMetrics(sc.hBars.slice(Math.max(0, hi - 210), hi + 1), { isHourly: true, fundingRate: fundRate });
        if (!kr.ready || kr.overboughtMR < 60 || kr.volScore < 60) continue;

        const entryRef = perp1m[idx0 + 15][1];
        const sl005 = c.peak24 * 1.005;
        events.push({
          vault: label, sym, entryTs: perp1m[idx0 + 15][0],
          chg24: c.chg24, fundPct,
          slDistPct: ((sl005 - entryRef) / entryRef) * 100,
          ob: kr.overboughtMR, volScore: kr.volScore, volRegime: kr.volRegime, mom: kr.momScore,
          r818_12: simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, sl005, 8, 18, 720),
          s818_12: simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl005, 8, 18, 720),
          r822_24: simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, sl005, 8, 22, 1440),
          s822_24: simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl005, 8, 22, 1440),
          r824_24: simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, sl005, 8, 24, 1440),
          s824_24: simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl005, 8, 24, 1440),
          r822_36: simShort(perp1m, idx0 + 15, sc.fMap, FR_REAL, sl005, 8, 22, 2160),
          s822_36: simShort(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl005, 8, 22, 2160),
        });
      }
    }
  }
  return events;
}

function pfOf(arr, k) {
  if (!arr.length) return 0;
  const gw = arr.filter((x) => x[k].net > 0).reduce((s, x) => s + x[k].net, 0);
  const gl = Math.abs(arr.filter((x) => x[k].net <= 0).reduce((s, x) => s + x[k].net, 0));
  return gl > 0 ? gw / gl : (gw > 0 ? 99 : 0);
}

function show(lbl, sets, pred, cdHours, rk, sk) {
  const perSet = sets.map((s) => applyCooldown(s.filter(pred), cdHours));
  const all = perSet.flat();
  if (!all.length) return console.log(`  ${lbl.padEnd(36)} | n=   0`);
  const wr = (all.filter((x) => x[rk].net > 0).length / all.length) * 100;
  const pfs = perSet.map((s) => pfOf(s, rk).toFixed(2));
  const isPf = pfOf([...perSet[0], ...perSet[1]], rk);
  const oosPf = pfOf([...perSet[2], ...perSet[3]], rk);
  const pR = simPortfolio(all, rk), pS = simPortfolio(all, sk);
  const sumPct = all.reduce((s, x) => s + x[rk].net, 0);
  console.log(
    `  ${lbl.padEnd(36)} | n=${String(all.length).padStart(3)} | WR:${wr.toFixed(1)}% | PF:${pfOf(all,rk).toFixed(2)} S:${pfOf(all,sk).toFixed(2)} | IS:${isPf.toFixed(2)} OOS:${oosPf.toFixed(2)} | Sum:${sumPct>=0?'+':''}${sumPct.toFixed(0)}% Port:${pR.roi>=0?'+':''}${pR.roi.toFixed(0)}%(S:${pS.roi>=0?'+':''}${pS.roi.toFixed(0)}%) DD:${pR.dd.toFixed(1)}% | [${pfs.join(' ')}]`
  );
}

async function main() {
  const t0 = Date.now();
  const h2 = await loadVault({ label: 'H2_2025', dir: '/tmp/token_scanner_2025_h2', rosterFile: 'roster_h2_2025.json', mode: 'month', subList: ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], isGzip: true });
  const h1 = await loadVault({ label: 'H1_2026', dir: '/tmp/token_scanner_2026_h1', rosterFile: 'roster_h1.json', mode: 'month', subList: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], isGzip: true });
  const q3 = await loadVault({ label: 'Q3_2026', dir: '/tmp/token_scanner_90d_oos', rosterFile: 'roster_oos.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], isGzip: false });
  const q4 = await loadVault({ label: 'Q4_2026', dir: '/tmp/token_scanner_90d', rosterFile: 'roster_90d.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], isGzip: false });

  const sets = [h2, h1, q3, q4];
  console.log(`=== PLATEAU & COMBO CHECK (${((Date.now() - t0) / 1000).toFixed(1)}s) | [H2'25 H1'26 Q3'26 Q4'26] ===\n`);

  console.log('--- A. REFERENCE BASELINES (post-signal cooldown) ---');
  show('ORIG (+15,OB70,v70,12h,-8/-18 12h)', sets, (e) => e.chg24 >= 15 && e.ob >= 70 && e.volScore >= 70, 12, 'r818_12', 's818_12');
  show('ORIG (+15,OB70,v70,12h,-8/-22 24h)', sets, (e) => e.chg24 >= 15 && e.ob >= 70 && e.volScore >= 70, 12, 'r822_24', 's822_24');
  show('WIDE-H (+12,OB60,v60,6h,-8/-18 12h)', sets, () => true, 6, 'r818_12', 's818_12');
  show('WIDE-H (-8/-22 24h)',                sets, () => true, 6, 'r822_24', 's822_24');
  show('WIDE-H (-8/-24 24h)',                sets, () => true, 6, 'r824_24', 's824_24');
  show('WIDE-H (-8/-22 36h)',                sets, () => true, 6, 'r822_36', 's822_36');

  console.log('\n--- B. PLATEAU CHECK (is it smooth or an overfit cliff?) ---');
  for (const v of [60, 65, 70, 75, 80]) {
    show(`volScore >= ${v} (6h, -8/-22 24h)`, sets, (e) => e.volScore >= v, 6, 'r822_24', 's822_24');
  }
  console.log('');
  for (const m of [75, 80, 85, 90, 95, 101]) {
    show(`momScore < ${m} (6h, -8/-22 24h)`, sets, (e) => e.mom < m, 6, 'r822_24', 's822_24');
  }
  console.log('');
  for (const f of [0, -0.002, -0.005, -0.01]) {
    show(`fund < ${f.toFixed(3)}% (6h, -8/-22 24h)`, sets, (e) => e.fundPct < f, 6, 'r822_24', 's822_24');
  }

  console.log('\n--- C. CLEAN COMBINATIONS (ALL 4 PERIODS > 1.0?) ---');
  show('v>=70 + 12h + -8/-22 24h',            sets, (e) => e.volScore >= 70, 12, 'r822_24', 's822_24');
  show('v>=70 + f<-0.005 + 6h + -8/-22 24h',  sets, (e) => e.volScore >= 70 && e.fundPct < -0.005, 6, 'r822_24', 's822_24');
  show('v>=70 + f<-0.005 + 12h + -8/-22 24h', sets, (e) => e.volScore >= 70 && e.fundPct < -0.005, 12, 'r822_24', 's822_24');
  show('v>=70 + f<-0.005 + 12h + -8/-18 12h', sets, (e) => e.volScore >= 70 && e.fundPct < -0.005, 12, 'r818_12', 's818_12');
  show('v>=70 + vr>=55 + 12h + -8/-22 24h',   sets, (e) => e.volScore >= 70 && e.volRegime >= 55, 12, 'r822_24', 's822_24');
  show('v>=70 + mom<90 + 12h + -8/-22 24h',   sets, (e) => e.volScore >= 70 && e.mom < 90, 12, 'r822_24', 's822_24');
  show('v>=70 + mom<85 + 12h + -8/-22 24h',   sets, (e) => e.volScore >= 70 && e.mom < 85, 12, 'r822_24', 's822_24');
  show('f<-0.005 + vr>=55 + 12h + -8/-22 24h',sets, (e) => e.fundPct < -0.005 && e.volRegime >= 55, 12, 'r822_24', 's822_24');
  show('v>=70 + f<-0.005 + vr>=55 + -8/-22',  sets, (e) => e.volScore >= 70 && e.fundPct < -0.005 && e.volRegime >= 55, 12, 'r822_24', 's822_24');
  show('v>=70 + OB>=70 + 12h + -8/-22 24h',   sets, (e) => e.volScore >= 70 && e.ob >= 70, 12, 'r822_24', 's822_24');
  show('v>=70 + OB>=70 + f<-0.005 + 12h',     sets, (e) => e.volScore >= 70 && e.ob >= 70 && e.fundPct < -0.005, 12, 'r822_24', 's822_24');
}

main().catch((e) => { console.error(e); process.exit(1); });
