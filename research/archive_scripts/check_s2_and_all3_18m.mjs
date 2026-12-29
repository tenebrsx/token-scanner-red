/**
 * Diagnostic: Is COMBO ALL-3 (+TP+SL) worth keeping?
 *   1. Monthly breakdown (18 months: 2025-07 -> 2026-12) for S2 Long vs S Long vs Short ORIG/SNIPER
 *   2. Does adding Krutons filters (volRegime>=68, volScore>=70, mom<70) or BTC filter FIX S2 in blind Q3+Q4'26?
 *   3. How did Wallet S (15m>=+8%, fund<0%, uWick<=20%) hold up in blind Q3+Q4'26?
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';
import { simulateTpSlTrade } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/slSystem.js';

const HOUR_MS = 3_600_000;
const BAR5_MS = 300_000;
const BAR15_MS = 900_000;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

const TP_WIN = {
  flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 2.0,
  nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpConfirmBars: 1, nearTpScope: 'POST_TP1'
};
const SL_ORIG_WIN = { decayEnabled: true, decayWindowMin: 180, decayMaxMfePct: 3.0, decayMaxPnlPct: -2.0, decayPartialFrac: 0.5 };
const SL_SNIPER_WIN = { spikeEnabled: true, spikeWindowMin: 30, spikeLossPct: 5.0, decayEnabled: true, decayWindowMin: 240, decayMaxMfePct: 2.0, decayMaxPnlPct: -1.0, decayPartialFrac: 0.5 };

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
function quoteVol24hMap(k15) {
  const map = new Map();
  let win = 0;
  for (let i = 0; i < k15.length; i++) {
    const q = k15[i][7] || (k15[i][5] || 0) * k15[i][4];
    win += q;
    if (i >= 96) win -= (k15[i - 96][7] || (k15[i - 96][5] || 0) * k15[i - 96][4]);
    if (i >= 95) map.set(k15[i][0], win);
  }
  return map;
}
function build5mBarsFrom1m(perp1m) {
  const out = [];
  let curB = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, cnt = 0, lastIdx = -1;
  for (let i = 0; i < perp1m.length; i++) {
    const b = perp1m[i], bb = Math.floor(b[0] / BAR5_MS) * BAR5_MS;
    if (bb !== curB) {
      if (curB >= 0 && cnt === 5) out.push({ time: curB, open: o, high: h, low: l, close: c, volume: v, endIdx: lastIdx });
      curB = bb; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; cnt = 1; lastIdx = i;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0; cnt++; lastIdx = i;
    }
  }
  if (curB >= 0 && cnt === 5) out.push({ time: curB, open: o, high: h, low: l, close: c, volume: v, endIdx: lastIdx });
  return out;
}
function applyCooldown(events, cdHours) {
  const out = [], lastBySym = new Map();
  for (const e of [...events].sort((a, b) => a.entryTs - b.entryTs)) {
    if (e.entryTs >= (lastBySym.get(e.sym) || 0)) {
      out.push(e);
      lastBySym.set(e.sym, e.entryTs + cdHours * HOUR_MS);
    }
  }
  return out;
}
function pfOf(arr, key = 'net') {
  if (!arr.length) return 0;
  const gw = arr.filter((x) => x[key] > 0).reduce((s, x) => s + x[key], 0);
  const gl = Math.abs(arr.filter((x) => x[key] <= 0).reduce((s, x) => s + x[key], 0));
  return gl > 0 ? gw / gl : (gw > 0 ? 99 : 0);
}
function simPort(trades, key = 'net', startEq = 1000) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = startEq, peak = startEq, dd = 0;
  const open = [];
  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnl; if (eq > peak) peak = eq;
        const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
        open.splice(i, 1);
      }
    }
    if (open.length >= 4 || eq < 100) continue;
    const slFrac = Math.max(0.02, Math.abs(t.slDistPct) / 100);
    const margin = Math.min(eq * 0.25, (eq * 0.05) / (slFrac * 3));
    open.push({ exitTs: t.exitTs, pnl: margin * 3 * (t[key] / 100) });
  }
  for (const o of open) {
    eq += o.pnl; if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
  }
  return { endEq: eq, roi: ((eq - startEq) / startEq) * 100, dd };
}

const VAULTS = [
  { group: '12M', label: 'H2_2025', dir: '/tmp/token_scanner_2025_h2', rosterFile: 'roster_h2_2025.json', mode: 'month', subList: ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], isGzip: true },
  { group: '12M', label: 'H1_2026', dir: '/tmp/token_scanner_2026_h1', rosterFile: 'roster_h1.json', mode: 'month', subList: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], isGzip: true },
  { group: 'OOS', label: 'Q3_2026', dir: '/tmp/token_scanner_90d_oos', rosterFile: 'roster_oos.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], isGzip: false },
  { group: 'OOS', label: 'Q4_2026', dir: '/tmp/token_scanner_90d', rosterFile: 'roster_90d.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], isGzip: false }
];

function btcRet24Map(k15) {
  const m = new Map();
  for (let i = 96; i < k15.length; i++) m.set(k15[i][0], ((k15[i][4] - k15[i - 96][4]) / k15[i - 96][4]) * 100);
  return m;
}

async function main() {
  const t0 = Date.now();
  const s2All = [], s15All = [], shAll = [];

  for (const v of VAULTS) {
    const roster = JSON.parse(await fs.readFile(path.join(v.dir, v.rosterFile), 'utf8'));
    let btcMap = new Map();
    try { btcMap = btcRet24Map(JSON.parse(await fs.readFile(path.join(v.dir, 'klines15m', 'BTCUSDT.json'), 'utf8'))); } catch {}

    const symsSet = new Set();
    for (const k of v.subList) {
      const list = v.mode === 'month' ? roster.monthSymbols[k] : roster.chunkSymbols[k.ck];
      for (const s of list || []) symsSet.add(s);
    }
    const staticCtx = new Map();
    for (const sym of symsSet) {
      if (sym === 'BTCUSDT') continue;
      try {
        const k15 = JSON.parse(await fs.readFile(path.join(v.dir, 'klines15m', `${sym}.json`), 'utf8'));
        const fund = JSON.parse(await fs.readFile(path.join(v.dir, 'funding', `${sym}.json`), 'utf8'));
        const fMap = new Map(); for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
        const hBars = build1hBars(k15);
        const hIdx = new Map(); for (let i = 0; i < hBars.length; i++) hIdx.set(hBars[i].time, i);
        staticCtx.set(sym, { k15, fund, fMap, hBars, hIdx, qvMap: quoteVol24hMap(k15) });
      } catch {}
    }

    const vS2 = [], vS15 = [], vSh = [];
    const totalSpan = (roster.endTs || 0) - (roster.startTs || 0);
    for (let idx = 0; idx < v.subList.length; idx++) {
      const item = v.subList[idx];
      let cStart, cEnd, syms, chunkPathDir;
      if (v.mode === 'month') {
        const [yr, mo] = item.split('-').map(Number);
        cStart = Date.UTC(yr, mo - 1, 1); cEnd = Date.UTC(yr, mo, 1) - 60_000;
        syms = roster.monthSymbols[item] || [];
        chunkPathDir = path.join(v.dir, 'chunks_1m', item);
      } else {
        cStart = roster.startTs + idx * (totalSpan / 3);
        cEnd = roster.startTs + (idx + 1) * (totalSpan / 3);
        syms = roster.chunkSymbols[item.ck] || [];
        chunkPathDir = path.join(v.dir, item.chunkDir, item.sub);
      }

      for (const sym of syms) {
        const sc = staticCtx.get(sym); if (!sc) continue;
        let perp1m;
        try {
          if (v.isGzip) perp1m = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(chunkPathDir, `${sym}.json.gz`))).toString('utf8'));
          else perp1m = JSON.parse(await fs.readFile(path.join(chunkPathDir, `${sym}.json`), 'utf8'));
        } catch { continue; }
        if (!perp1m.length) continue;
        const p1Idx = new Map(); for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

        // 1) S2 Longs (5m>=+5% -> 10m>+5%, fund<0, uWick<=20%)
        const bars5 = build5mBarsFrom1m(perp1m);
        for (let i = 0; i < bars5.length - 1; i++) {
          const b1 = bars5[i];
          if (b1.time < cStart || b1.time > cEnd) continue;
          const r15ts = Math.floor(b1.time / BAR15_MS) * BAR15_MS - BAR15_MS;
          if (!roster.rosterByTime[r15ts]?.includes(sym) || (sc.qvMap.get(r15ts) || 0) < 10_000_000) continue;
          const ret5 = ((b1.close - b1.open) / b1.open) * 100;
          if (ret5 < 5.0) continue;
          const b2 = bars5[i + 1];
          if (b2.time !== b1.time + BAR5_MS) continue;
          const totalRet = ((b2.close - b1.open) / b1.open) * 100;
          if (totalRet <= 5.0) continue;
          const hi = Math.max(b1.high, b2.high), lo = Math.min(b1.low, b2.low);
          const uWick = ((hi - Math.max(b1.open, b2.close)) / Math.max(1e-12, hi - lo)) * 100;
          if (uWick > 20.0) continue;
          const fundRate = getLatestFunding(sc.fund, b2.time);
          if (!(fundRate < 0)) continue;
          const entryIdx = b2.endIdx + 1;
          if (entryIdx + 60 >= perp1m.length) continue;
          const hiH = sc.hIdx.get(Math.floor(b2.time / HOUR_MS) * HOUR_MS - HOUR_MS);
          const kr = (hiH !== undefined && hiH >= 25) ? computeKrutonsMetrics(sc.hBars.slice(Math.max(0, hiH - 210), hiH + 1), { isHourly: true, fundingRate: fundRate }) : { ready: false };
          const ref = perp1m[entryIdx][1];
          const r = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'LONG', slPrice: ref * 0.95, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { maxHoldMin: 480 }, slOptions: {} });
          const s = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'LONG', slPrice: ref * 0.95, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { maxHoldMin: 480 }, slOptions: {} });
          vS2.push({
            group: v.group, sym, entryTs: perp1m[entryIdx][0], exitTs: r.exitTs, slDistPct: 5.0,
            net: r.net, sNet: s.net, ret5, totalRet, uWick, fundPct: fundRate * 100,
            btc24: btcMap.get(r15ts) ?? 0,
            krReady: kr.ready, volRegime: kr.volRegime ?? 0, volScore: kr.volScore ?? 0, mom: kr.momScore ?? 100
          });
        }

        // 2) Wallet S Longs (closed 15m >= +8%, fund<0%, uWick<=20%, $10M+ vol)
        const { k15 } = sc;
        for (let i = 100; i < k15.length - 60; i++) {
          const b = k15[i], ts = b[0];
          if (ts < cStart || ts > cEnd || !roster.rosterByTime[ts]?.includes(sym)) continue;
          if ((sc.qvMap.get(ts) || 0) < 10_000_000) continue;
          const ret15 = ((b[4] - b[1]) / b[1]) * 100;
          if (ret15 < 8.0) continue;
          const uWick = ((b[2] - Math.max(b[1], b[4])) / Math.max(1e-12, b[2] - b[3])) * 100;
          if (uWick > 20.0) continue;
          const fundRate = getLatestFunding(sc.fund, ts);
          if (!(fundRate < 0)) continue;
          const entryIdx = p1Idx.get(ts + BAR15_MS);
          if (entryIdx === undefined || entryIdx + 60 >= perp1m.length) continue;
          const hiH = sc.hIdx.get(Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS);
          const kr = (hiH !== undefined && hiH >= 25) ? computeKrutonsMetrics(sc.hBars.slice(Math.max(0, hiH - 210), hiH + 1), { isHourly: true, fundingRate: fundRate }) : { ready: false };
          const ref = perp1m[entryIdx][1];
          const r = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'LONG', slPrice: ref * 0.95, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { maxHoldMin: 480 }, slOptions: {} });
          const s = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'LONG', slPrice: ref * 0.95, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { maxHoldMin: 480 }, slOptions: {} });
          vS15.push({
            group: v.group, sym, entryTs: perp1m[entryIdx][0], exitTs: r.exitTs, slDistPct: 5.0,
            net: r.net, sNet: s.net, ret15, uWick, fundPct: fundRate * 100,
            btc24: btcMap.get(ts) ?? 0,
            krReady: kr.ready, volRegime: kr.volRegime ?? 0, volScore: kr.volScore ?? 0, mom: kr.momScore ?? 100
          });
        }

        // 3) Combined Shorts (ORIG +TP+SL for monthly comparison)
        for (let i = 100; i < k15.length - 60; i++) {
          const b = k15[i], ts = b[0];
          if (ts < cStart || ts > cEnd || !roster.rosterByTime[ts]?.includes(sym)) continue;
          const chg24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
          if (chg24 < 15) continue;
          let peak24 = -Infinity;
          for (let j = i - 95; j <= i; j++) if (k15[j][2] > peak24) peak24 = k15[j][2];
          if (((peak24 - b[4]) / peak24) * 100 < 5 || ((peak24 - k15[i - 1][4]) / peak24) * 100 >= 5) continue;
          const idx0 = p1Idx.get(ts + BAR15_MS);
          if (idx0 === undefined || idx0 + 80 >= perp1m.length) continue;
          const p15 = perp1m[idx0 + 14]?.[4];
          if (!p15 || ((peak24 - p15) / peak24) * 100 < 5) continue;
          const fundRate = getLatestFunding(sc.fund, ts);
          const fp = fundRate * 100;
          if (!(fp < 0 && fp > -0.05)) continue;
          const hiH = sc.hIdx.get(Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS);
          if (hiH === undefined || hiH < 25) continue;
          const kr = computeKrutonsMetrics(sc.hBars.slice(Math.max(0, hiH - 210), hiH + 1), { isHourly: true, fundingRate: fundRate });
          if (!kr.ready || kr.overboughtMR < 70 || kr.volScore < 70) continue;
          const entryIdx = idx0 + 15;
          const sl005 = peak24 * 1.005;
          const r = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...TP_WIN, maxHoldMin: 720 }, slOptions: SL_ORIG_WIN });
          vSh.push({ group: v.group, sym, entryTs: perp1m[entryIdx][0], exitTs: r.exitTs, slDistPct: ((sl005 - perp1m[entryIdx][1]) / perp1m[entryIdx][1]) * 100, net: r.net });
        }
      }
    }
    s2All.push(...applyCooldown(vS2, 12));
    s15All.push(...applyCooldown(vS15, 12));
    shAll.push(...applyCooldown(vSh, 12));
  }

  // 1) Monthly table (18 months)
  console.log('=== 1. MONTHLY RAW SUM % (2025-07 -> 2026-12) ===');
  const months = [...new Set([...s2All, ...s15All, ...shAll].map((x) => new Date(x.entryTs).toISOString().slice(0, 7)))].sort();
  let s2Pos = 0, s15Pos = 0, shPos = 0;
  for (const m of months) {
    const a = s2All.filter((x) => new Date(x.entryTs).toISOString().slice(0, 7) === m);
    const b = s15All.filter((x) => new Date(x.entryTs).toISOString().slice(0, 7) === m);
    const c = shAll.filter((x) => new Date(x.entryTs).toISOString().slice(0, 7) === m);
    const sum = (arr) => arr.reduce((s, x) => s + x.net, 0);
    const sa = sum(a), sb = sum(b), sc = sum(c);
    if (sa > 0) s2Pos++; if (sb > 0) s15Pos++; if (sc > 0) shPos++;
    console.log(`  ${m} | S2_L: ${String(a.length).padStart(2)}tr ${sa>=0?'+':''}${sa.toFixed(1).padStart(6)}% | S15_L: ${String(b.length).padStart(2)}tr ${sb>=0?'+':''}${sb.toFixed(1).padStart(6)}% | ORIG_S: ${String(c.length).padStart(2)}tr ${sc>=0?'+':''}${sc.toFixed(1).padStart(6)}%`);
  }
  console.log(`  Positive months -> S2_L: ${s2Pos}/${months.length} | S15_L: ${s15Pos}/${months.length} | ORIG_S: ${shPos}/${months.length}`);

  // 2) Krutons & regime filters on S2_L and S15_L (12M vs 6M BLIND OOS)
  const testFilter = (name, arr, pred) => {
    const f = arr.filter(pred);
    const m12 = f.filter((x) => x.group === '12M');
    const oos = f.filter((x) => x.group === 'OOS');
    const p12 = simPort(m12), pO = simPort(oos);
    console.log(
      `  ${name.padEnd(28)} | 12M: n=${String(m12.length).padStart(3)} PF:${pfOf(m12).toFixed(2)} ${p12.roi>=0?'+':''}${p12.roi.toFixed(0).padStart(4)}% | OOS: n=${String(oos.length).padStart(3)} PF:${pfOf(oos).toFixed(2)} S:${pfOf(oos,'sNet').toFixed(2)} ${pO.roi>=0?'+':''}${pO.roi.toFixed(0).padStart(4)}% DD:${pO.dd.toFixed(0)}%`
    );
  };

  console.log('\n=== 2. CAN FILTERS FIX LONG S2 (5m->10m) IN BLIND Q3+Q4 2026? ===');
  testFilter('S2 RAW',                   s2All, () => true);
  testFilter('S2 + volRegime >= 68',     s2All, (x) => x.krReady && x.volRegime >= 68);
  testFilter('S2 + volScore >= 70',      s2All, (x) => x.krReady && x.volScore >= 70);
  testFilter('S2 + mom < 70 (fresh)',    s2All, (x) => x.krReady && x.mom < 70);
  testFilter('S2 + vr>=68 + vol>=70',    s2All, (x) => x.krReady && x.volRegime >= 68 && x.volScore >= 70);
  testFilter('S2 + vr>=68 + mom<70',     s2All, (x) => x.krReady && x.volRegime >= 68 && x.mom < 70);
  testFilter('S2 + uWick <= 12%',        s2All, (x) => x.uWick <= 12);
  testFilter('S2 + totalRet >= +7%',     s2All, (x) => x.totalRet >= 7);
  testFilter('S2 + fund < -0.02%',       s2All, (x) => x.fundPct < -0.02);
  testFilter('S2 + BTC 24h >= 0%',       s2All, (x) => x.btc24 >= 0);

  console.log('\n=== 3. DID WALLET S (15m>=+8%, fund<0%, uWick<=20%) SURVIVE BLIND OOS? ===');
  testFilter('S15 RAW',                  s15All, () => true);
  testFilter('S15 + volRegime >= 68',    s15All, (x) => x.krReady && x.volRegime >= 68);
  testFilter('S15 + volScore >= 70',     s15All, (x) => x.krReady && x.volScore >= 70);
  testFilter('S15 + mom < 70 (fresh)',   s15All, (x) => x.krReady && x.mom < 70);
  testFilter('S15 + vr>=68 + mom<70',    s15All, (x) => x.krReady && x.volRegime >= 68 && x.mom < 70);
  testFilter('S15 + uWick <= 12%',       s15All, (x) => x.uWick <= 12);
  testFilter('S15 + ret15 >= +10%',      s15All, (x) => x.ret15 >= 10);
  testFilter('S15 + fund < -0.02%',      s15All, (x) => x.fundPct < -0.02);
  testFilter('S15 + BTC 24h >= 0%',      s15All, (x) => x.btc24 >= 0);
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
