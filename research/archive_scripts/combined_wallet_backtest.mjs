/**
 * HYPOTHETICAL COMBINED WALLET BACKTEST — Best Long + Best Short + Best TP + Best SL
 *
 * Tests on REAL 1m data (shared $1,000 starting equity, 3x leverage, max 4 concurrent, 5% risk cap):
 *   1) Full 12-Month Backtest: H2 2025 + H1 2026 (2025-07-01 -> 2026-06-30)
 *   2) Full 6-Month Blind OOS: Q3 2026 + Q4 2026 (2026-06-29 -> 2026-12-26)
 *   3) 7-Day Blind Test: Final 7 days of Q4 2026 (2026-12-19 -> 2026-12-26)
 *
 * Also checks the last 14d/30d blind window in case 7d has very few trades!
 * Uses exact production `src/engine/tpSystem.js` + `src/engine/slSystem.js`.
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
const SL_ORIG_WIN = {
  decayEnabled: true, decayWindowMin: 180, decayMaxMfePct: 3.0, decayMaxPnlPct: -2.0, decayPartialFrac: 0.5
};
const SL_SNIPER_WIN = {
  spikeEnabled: true, spikeWindowMin: 30, spikeLossPct: 5.0, spikeConfirmBars: 1,
  decayEnabled: true, decayWindowMin: 240, decayMaxMfePct: 2.0, decayMaxPnlPct: -1.0, decayPartialFrac: 0.5
};
const SL_LONG_WIN = {
  decayEnabled: true, decayWindowMin: 180, decayMaxMfePct: 2.0, decayMaxPnlPct: -1.0, decayPartialFrac: 0.5
};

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
function applyCooldown(events, cdHours) {
  const out = [];
  const lastBySym = new Map();
  for (const e of [...events].sort((a, b) => a.entryTs - b.entryTs)) {
    if (e.entryTs >= (lastBySym.get(e.sym) || 0)) {
      out.push(e);
      lastBySym.set(e.sym, e.entryTs + cdHours * HOUR_MS);
    }
  }
  return out;
}
function quoteVol24hMap(k15) {
  const map = new Map();
  let win = 0;
  for (let i = 0; i < k15.length; i++) {
    const q = k15[i][7] || (k15[i][5] || 0) * k15[i][4];
    win += q;
    if (i >= 96) {
      const old = k15[i - 96][7] || (k15[i - 96][5] || 0) * k15[i - 96][4];
      win -= old;
    }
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

function simWallet(trades, key, startEq = 1000) {
  // Deduplicate same symbol+entryTs if combining ORIG + SNIPER
  const seen = new Set();
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs || (a.prio || 0) - (b.prio || 0));
  let eq = startEq, peak = startEq, dd = 0, taken = 0, wins = 0;
  let gw = 0, gl = 0, pnlLong = 0, pnlShort = 0, nLong = 0, nShort = 0;
  const open = [];
  const log = [];

  for (const t of sorted) {
    const dk = `${t.sym}|${t.side}|${Math.floor(t.entryTs / (2 * HOUR_MS))}`;
    if (seen.has(dk)) continue;
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnl;
        if (eq > peak) peak = eq;
        const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
        open.splice(i, 1);
      }
    }
    if (open.length >= 4 || eq < 100) continue;
    seen.add(dk);
    const slFrac = Math.max(0.02, Math.abs(t.slDistPct) / 100);
    const margin = Math.min(eq * 0.25, (eq * 0.05) / (slFrac * 3));
    const netPct = t[key].net;
    const pnl = margin * 3 * (netPct / 100);
    taken++;
    if (netPct > 0) { wins++; gw += netPct; } else { gl += Math.abs(netPct); }
    if (t.side === 'LONG') { pnlLong += pnl; nLong++; } else { pnlShort += pnl; nShort++; }
    open.push({ exitTs: t[key].exitTs, pnl });
    log.push({ sym: t.sym, side: t.side, strat: t.strat, ts: t.entryTs, netPct, pnl, reason: t[key].exitReason });
  }
  for (const o of open) {
    eq += o.pnl;
    if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
  }
  return {
    startEq, endEq: eq, netUsd: eq - startEq,
    roi: ((eq - startEq) / startEq) * 100,
    dd, taken, wr: taken ? (wins / taken) * 100 : 0,
    pf: gl > 0 ? gw / gl : (gw > 0 ? 99 : 0),
    nLong, pnlLong, nShort, pnlShort, log
  };
}

function fmtRow(lbl, wR, wS) {
  const sUsd = (v) => `${v >= 0 ? '+$' : '-$'}${Math.abs(v).toFixed(0)}`;
  console.log(
    `  ${lbl.padEnd(28)} | n=${String(wR.taken).padStart(3)} (L:${String(wR.nLong).padStart(3)}/S:${String(wR.nShort).padStart(3)}) | WR:${wR.wr.toFixed(1)}% PF:${wR.pf.toFixed(2)} | Start:$1000 -> End:$${wR.endEq.toFixed(0).padStart(5)} (${sUsd(wR.netUsd).padStart(7)}, ${wR.roi>=0?'+':''}${wR.roi.toFixed(1)}%) | Stress:${sUsd(wS.netUsd).padStart(7)} (${wS.roi>=0?'+':''}${wS.roi.toFixed(1)}%) | DD:${wR.dd.toFixed(1)}%`
  );
}

const VAULTS = [
  { group: '12M', label: 'H2_2025', dir: '/tmp/token_scanner_2025_h2', rosterFile: 'roster_h2_2025.json', mode: 'month', subList: ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], isGzip: true },
  { group: '12M', label: 'H1_2026', dir: '/tmp/token_scanner_2026_h1', rosterFile: 'roster_h1.json', mode: 'month', subList: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], isGzip: true },
  { group: 'OOS', label: 'Q3_2026', dir: '/tmp/token_scanner_90d_oos', rosterFile: 'roster_oos.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], isGzip: false },
  { group: 'OOS', label: 'Q4_2026', dir: '/tmp/token_scanner_90d', rosterFile: 'roster_90d.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], isGzip: false }
];

async function extractVault(v) {
  const roster = JSON.parse(await fs.readFile(path.join(v.dir, v.rosterFile), 'utf8'));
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
      const qvMap = quoteVol24hMap(k15);
      staticCtx.set(sym, { k15, fund, fMap, hBars, hIdx, qvMap });
    } catch {}
  }

  const orig = [], sniper = [], longS2 = [];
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

    // Collect short candidates on 15m
    const shortCands = new Map();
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
          if (!shortCands.has(sym)) shortCands.set(sym, []);
          shortCands.get(sym).push({ ts, closeTs: ts + BAR15_MS, peak24, chg24 });
        }
      }
    }

    // Iterate every symbol's 1m file once for BOTH shorts & S2 longs
    for (const sym of syms) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      let perp1m;
      try {
        if (v.isGzip) perp1m = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(chunkPathDir, `${sym}.json.gz`))).toString('utf8'));
        else perp1m = JSON.parse(await fs.readFile(path.join(chunkPathDir, `${sym}.json`), 'utf8'));
      } catch { continue; }
      if (!perp1m.length) continue;

      // 1) SHORTS (ORIG & SNIPER)
      const scList = shortCands.get(sym);
      if (scList) {
        const p1Idx = new Map(); for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);
        for (const c of scList) {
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
          if (!kr.ready) continue;

          const entryIdx = idx0 + 15;
          const entryRef = perp1m[entryIdx][1];
          const sl005 = c.peak24 * 1.005;
          const slDistPct = ((sl005 - entryRef) / entryRef) * 100;

          if (c.chg24 >= 15 && kr.overboughtMR >= 70 && kr.volScore >= 70) {
            orig.push({
              group: v.group, sym, side: 'SHORT', strat: 'ORIG', prio: 1,
              entryTs: perp1m[entryIdx][0], slDistPct,
              baseR: simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { maxHoldMin: 720 }, slOptions: {} }),
              baseS: simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { maxHoldMin: 720 }, slOptions: {} }),
              optR:  simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...TP_WIN, maxHoldMin: 720 }, slOptions: SL_ORIG_WIN }),
              optS:  simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { ...TP_WIN, maxHoldMin: 720 }, slOptions: SL_ORIG_WIN })
            });
          }
          if (kr.overboughtMR >= 60 && kr.volScore >= 70 && kr.momScore < 90) {
            sniper.push({
              group: v.group, sym, side: 'SHORT', strat: 'SNIPER', prio: 2,
              entryTs: perp1m[entryIdx][0], slDistPct,
              baseR: simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { maxHoldMin: 1440 }, slOptions: {} }),
              baseS: simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { maxHoldMin: 1440 }, slOptions: {} }),
              optR:  simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...TP_WIN, maxHoldMin: 1440 }, slOptions: SL_SNIPER_WIN }),
              optS:  simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { ...TP_WIN, maxHoldMin: 1440 }, slOptions: SL_SNIPER_WIN })
            });
          }
        }
      }

      // 2) LONG S2 (5m >= +5% -> 10m > +5% & fund < 0% & uWick <= 20%, $10M+ 24h qvol)
      const bars5 = build5mBarsFrom1m(perp1m);
      for (let i = 0; i < bars5.length - 1; i++) {
        const b1 = bars5[i];
        if (b1.time < cStart || b1.time > cEnd) continue;
        const r15ts = Math.floor(b1.time / BAR15_MS) * BAR15_MS - BAR15_MS;
        if (!roster.rosterByTime[r15ts]?.includes(sym)) continue;
        const qv24 = sc.qvMap.get(r15ts) || 0;
        if (qv24 < 10_000_000) continue;

        const ret5 = ((b1.close - b1.open) / b1.open) * 100;
        if (ret5 < 5.0) continue;

        const b2 = bars5[i + 1];
        if (b2.time !== b1.time + BAR5_MS) continue;
        const totalRet = ((b2.close - b1.open) / b1.open) * 100;
        if (totalRet <= 5.0) continue;

        const hi = Math.max(b1.high, b2.high);
        const lo = Math.min(b1.low, b2.low);
        const rng = Math.max(1e-12, hi - lo);
        const uWick = ((hi - Math.max(b1.open, b2.close)) / rng) * 100;
        if (uWick > 20.0) continue;

        const fundRate = getLatestFunding(sc.fund, b2.time);
        if (!(fundRate < 0)) continue;

        const entryIdx = b2.endIdx + 1;
        if (entryIdx + 60 >= perp1m.length) continue;
        const entryRef = perp1m[entryIdx][1];
        const slPrice = entryRef * 0.95; // -5% SL

        longS2.push({
          group: v.group, sym, side: 'LONG', strat: 'S2_5M10M', prio: 0,
          entryTs: perp1m[entryIdx][0], slDistPct: 5.0,
          baseR: simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'LONG', slPrice, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { maxHoldMin: 480 }, slOptions: {} }),
          baseS: simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'LONG', slPrice, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { maxHoldMin: 480 }, slOptions: {} }),
          optR:  simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'LONG', slPrice, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...TP_WIN, maxHoldMin: 480 }, slOptions: SL_LONG_WIN }),
          optS:  simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'LONG', slPrice, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { ...TP_WIN, maxHoldMin: 480 }, slOptions: SL_LONG_WIN })
        });
      }
    }
  }
  console.log(`  [${v.label}] ORIG=${applyCooldown(orig, 12).length} SNIPER=${applyCooldown(sniper, 12).length} S2_LONG=${applyCooldown(longS2, 12).length}`);
  return {
    orig: applyCooldown(orig, 12),
    sniper: applyCooldown(sniper, 12),
    longS2: applyCooldown(longS2, 12),
    endTs: roster.endTs
  };
}

function printSection(title, orig, sniper, longS2) {
  console.log(`\n=== ${title} (Start Equity: $1,000 | 3x lev | max 4 open | 5% risk cap) ===`);
  fmtRow('LONG S2 (base)',             simWallet(longS2, 'baseR'),  simWallet(longS2, 'baseS'));
  fmtRow('LONG S2 (+TP+SL)',            simWallet(longS2, 'optR'),   simWallet(longS2, 'optS'));
  fmtRow('SHORT ORIG (base)',           simWallet(orig, 'baseR'),    simWallet(orig, 'baseS'));
  fmtRow('SHORT ORIG (+TP+SL)',         simWallet(orig, 'optR'),     simWallet(orig, 'optS'));
  fmtRow('SHORT SNIPER (base)',         simWallet(sniper, 'baseR'),  simWallet(sniper, 'baseS'));
  fmtRow('SHORT SNIPER (+TP+SL)',       simWallet(sniper, 'optR'),   simWallet(sniper, 'optS'));
  console.log('  ------------------------------------------------------------------------------------------------------------------------');
  const cOS_base = simWallet([...orig, ...longS2], 'baseR');
  const cOS_opt  = simWallet([...orig, ...longS2], 'optR');
  const cSS_base = simWallet([...sniper, ...longS2], 'baseR');
  const cSS_opt  = simWallet([...sniper, ...longS2], 'optR');
  const cAll_base= simWallet([...orig, ...sniper, ...longS2], 'baseR');
  const cAll_opt = simWallet([...orig, ...sniper, ...longS2], 'optR');
  fmtRow('COMBO ORIG + S2 (base)',      cOS_base,  simWallet([...orig, ...longS2], 'baseS'));
  fmtRow('COMBO ORIG + S2 (+TP+SL)',    cOS_opt,   simWallet([...orig, ...longS2], 'optS'));
  fmtRow('COMBO SNIPER + S2 (base)',    cSS_base,  simWallet([...sniper, ...longS2], 'baseS'));
  fmtRow('COMBO SNIPER + S2 (+TP+SL)',  cSS_opt,   simWallet([...sniper, ...longS2], 'optS'));
  fmtRow('COMBO ALL-3 (base)',          cAll_base, simWallet([...orig, ...sniper, ...longS2], 'baseS'));
  fmtRow('COMBO ALL-3 (+TP+SL)',        cAll_opt,  simWallet([...orig, ...sniper, ...longS2], 'optS'));
  console.log(`  [Breakdown ALL-3 +TP+SL] Long PnL: $${cAll_opt.pnlLong.toFixed(0)} (${cAll_opt.nLong} tr) | Short PnL: $${cAll_opt.pnlShort.toFixed(0)} (${cAll_opt.nShort} tr)`);
}

async function main() {
  const t0 = Date.now();
  const res = [];
  for (const v of VAULTS) res.push(await extractVault(v));

  const m12 = res.slice(0, 2);
  const oos = res.slice(2, 4);
  const oosEnd = oos[1].endTs || Date.UTC(2026, 11, 26);
  const d7Start = oosEnd - 7 * 86_400_000;
  const d30Start = oosEnd - 30 * 86_400_000;

  const orig12 = m12.flatMap((x) => x.orig), snip12 = m12.flatMap((x) => x.sniper), long12 = m12.flatMap((x) => x.longS2);
  const origOos = oos.flatMap((x) => x.orig), snipOos = oos.flatMap((x) => x.sniper), longOos = oos.flatMap((x) => x.longS2);

  const orig7 = origOos.filter((t) => t.entryTs >= d7Start);
  const snip7 = snipOos.filter((t) => t.entryTs >= d7Start);
  const long7 = longOos.filter((t) => t.entryTs >= d7Start);

  const orig30 = origOos.filter((t) => t.entryTs >= d30Start);
  const snip30 = snipOos.filter((t) => t.entryTs >= d30Start);
  const long30 = longOos.filter((t) => t.entryTs >= d30Start);

  printSection('12-MONTH BACKTEST (H2 2025 + H1 2026)', orig12, snip12, long12);
  printSection('6-MONTH BLIND OOS (Q3 + Q4 2026)', origOos, snipOos, longOos);
  printSection('30-DAY BLIND TEST (Final 30d of Q4 2026)', orig30, snip30, long30);
  printSection(`7-DAY BLIND TEST (${new Date(d7Start).toISOString().slice(0,10)} -> ${new Date(oosEnd).toISOString().slice(0,10)})`, orig7, snip7, long7);

  const w7 = simWallet([...orig7, ...snip7, ...long7], 'optR');
  console.log('\n  [7-Day Blind Trade Log — ALL-3 +TP+SL]');
  if (!w7.log.length) console.log('    (0 trades triggered in the final 7 days)');
  for (const t of w7.log) {
    console.log(`    ${new Date(t.ts).toISOString().slice(0,16)}Z | ${t.sym.padEnd(14)} | ${t.strat.padEnd(8)} ${t.side.padEnd(5)} | ${t.netPct>=0?'+':''}${t.netPct.toFixed(2)}% | ${t.pnl>=0?'+$':'-$'}${Math.abs(t.pnl).toFixed(2)} | ${t.reason}`);
  }
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
