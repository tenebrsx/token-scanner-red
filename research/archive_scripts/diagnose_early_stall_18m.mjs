/**
 * 18-MONTH Diagnostic: Inside a short 5m / 10m / 15m sideways-in-profit window,
 * what ACTUALLY separates Eventual DUDS (SL / net < +2%) from Eventual WINNERS (net >= +5%)?
 *
 * Step 1: Extract every first 5m/10m/15m stall-in-profit (+1%..+4.5%, band <= 1.2% / 1.5%)
 *         across ORIG (n=271) and SNIPER (n=102) on H2'25 + H1'26 + Q3'26 + Q4'26.
 * Step 2: Compare observable microstructure features at the stall bar:
 *         - volRatio (stall avg vol / entry-15m avg vol)
 *         - boxPos (0 = hugging low/TP side, 1 = hugging high/SL side)
 *         - driftPct (close vs window open, signed so + = moving toward SL)
 *         - advWickPct (lower wick avg for shorts = buyers absorbing!)
 *         - favWickPct (upper wick avg for shorts = sellers capping!)
 *         - greenFrac (% of bars closing against short = up bars)
 *         - givebackPct (MFE - current PnL)
 *         - aboveVwap (close > session VWAP since entry)
 *         - elapsedMin
 *         - distFromPeakPct (how far below entry bar open / high)
 * Step 3: Backtest the cleanest formulas side-by-side measuring:
 *         Winners Saved vs Winners Cut, Duds Cut, PF, IS/OOS, Port, DD!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';
import { simulateTpTrade } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/tpSystem.js';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

function avg(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }
function med(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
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

function computeMicroFeatures(perp1m, startIdx, j, winMin, entryPrice) {
  const wStart = j - winMin;
  let hi = -Infinity, lo = Infinity, volSum = 0, advWickSum = 0, favWickSum = 0, greenCnt = 0;
  for (let k = wStart; k <= j; k++) {
    const b = perp1m[k];
    if (b[2] > hi) hi = b[2];
    if (b[3] < lo) lo = b[3];
    volSum += b[5] || 0;
    const rng = Math.max(1e-12, b[2] - b[3]);
    // For SHORT: lower wick = buyers defending support (adverse); upper wick = sellers capping (favorable)
    advWickSum += (Math.min(b[1], b[4]) - b[3]) / rng;
    favWickSum += (b[2] - Math.max(b[1], b[4])) / rng;
    if (b[4] > b[1]) greenCnt++;
  }
  const n = winMin + 1;
  const close = perp1m[j][4];
  const openW = perp1m[wStart][1];
  const mid = (hi + lo) / 2;
  const bandPct = mid > 0 ? ((hi - lo) / mid) * 100 : 0;
  // Volume baseline: first 15m of trade (or prior 15 bars before stall)
  const baseStart = Math.max(0, wStart - 15);
  let baseVol = 0, baseN = 0;
  for (let k = baseStart; k < wStart; k++) { baseVol += perp1m[k][5] || 0; baseN++; }
  const volRatio = baseN > 0 && baseVol > 0 ? (volSum / n) / (baseVol / baseN) : 1;

  // Session VWAP since entry
  let pv = 0, vv = 0, mfePrice = entryPrice;
  for (let k = startIdx; k <= j; k++) {
    const b = perp1m[k];
    const tp = (b[2] + b[3] + b[4]) / 3;
    pv += tp * (b[5] || 0);
    vv += b[5] || 0;
    if (b[3] < mfePrice) mfePrice = b[3];
  }
  const tradeVwap = vv > 0 ? pv / vv : entryPrice;
  const mfePct = ((entryPrice - mfePrice) / entryPrice) * 100;
  const curPnlPct = ((entryPrice - close) / entryPrice) * 100;
  const boxPos = hi > lo ? (close - lo) / (hi - lo) : 0.5;
  const driftPct = openW > 0 ? ((close - openW) / openW) * 100 : 0; // + = drifting UP (against short)
  const givebackPct = mfePct - curPnlPct;

  return {
    elapsedMin: j - startIdx,
    bandPct,
    volRatio,
    advWick: (advWickSum / n) * 100,
    favWick: (favWickSum / n) * 100,
    wickRatio: favWickSum > 0 ? advWickSum / favWickSum : 2,
    greenFrac: (greenCnt / n) * 100,
    boxPos,
    driftPct,
    curPnlPct,
    mfePct,
    givebackPct,
    aboveVwap: close > tradeVwap,
    vwapDistPct: ((close - tradeVwap) / tradeVwap) * 100,
    exitPrice: close
  };
}

function scanTradesWithFeatures(perp1m, startIdx, fMap, slPrice, tp1Pct, tp2Pct, maxHoldMin, entryTs) {
  const baseR = simulateTpTrade({
    bars1m: perp1m, startIdx, side: 'SHORT', slPrice, tp1Pct, tp2Pct,
    fundingMap: fMap, friction: FR_REAL, options: { maxHoldMin }
  });
  const baseS = simulateTpTrade({
    bars1m: perp1m, startIdx, side: 'SHORT', slPrice, tp1Pct, tp2Pct,
    fundingMap: fMap, friction: FR_STRESS, options: { maxHoldMin }
  });
  const entryPrice = perp1m[startIdx][1] * (1 - FR_REAL.entrySlip / 100);
  const sl = slPrice;
  const tp1 = entryPrice * (1 - tp1Pct / 100);
  const end = Math.min(perp1m.length - 1, startIdx + maxHoldMin);

  // Record ALL candidate stall snapshots (winMin in [5,10,15], band <= 1.2% / 1.5%, pnl in [0.5, 4.5], before TP1/SL)
  const snaps = { 5: [], 10: [], 15: [] };
  for (let j = startIdx + 5; j <= end; j++) {
    const b = perp1m[j];
    if (b[2] >= sl || b[3] <= tp1) break; // stop once TP1 or SL hit
    const pnl = ((entryPrice - b[4]) / entryPrice) * 100;
    if (pnl < 0.8 || pnl > 4.5) continue;
    for (const w of [5, 10, 15]) {
      if (j - startIdx < w) continue;
      let hi = -Infinity, lo = Infinity;
      for (let k = j - w; k <= j; k++) {
        if (perp1m[k][2] > hi) hi = perp1m[k][2];
        if (perp1m[k][3] < lo) lo = perp1m[k][3];
      }
      const mid = (hi + lo) / 2;
      const band = mid > 0 ? ((hi - lo) / mid) * 100 : 99;
      if (band <= 1.5) {
        snaps[w].push({ j, ...computeMicroFeatures(perp1m, startIdx, j, w, entryPrice) });
      }
    }
  }

  return {
    entryTs, entryPrice, baseR, baseS, snaps,
    isBigWin: baseR.net >= 5.0,
    isDud: baseR.net < 2.0
  };
}

function evalRuleOnTrades(trades, winMin, ruleFn, label) {
  let eq = 1000, peak = 1000, dd = 0;
  let cutWins = 0, totalWins = 0, cutDuds = 0, totalDuds = 0, triggered = 0;
  const netsR = [], netsS = [], byVault = {};

  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  const open = [];

  for (const t of sorted) {
    if (t.isBigWin) totalWins++;
    if (t.isDud) totalDuds++;

    let netR = t.baseR.net, netS = t.baseS.net, exitTs = t.baseR.exitTs;
    const hit = ruleFn ? t.snaps[winMin].find(ruleFn) : null;
    if (hit) {
      triggered++;
      if (t.isBigWin) cutWins++;
      if (t.isDud) cutDuds++;
      const grossR = ((t.entryPrice - hit.exitPrice * (1 + FR_REAL.entrySlip / 100)) / t.entryPrice) * 100;
      const grossS = ((t.entryPrice - hit.exitPrice * (1 + FR_STRESS.entrySlip / 100)) / t.entryPrice) * 100;
      netR = grossR - FR_REAL.feeRt;
      netS = grossS - FR_STRESS.feeRt;
      exitTs = t.entryTs + hit.elapsedMin * 60_000;
    }

    netsR.push(netR); netsS.push(netS);
    if (!byVault[t.vault]) byVault[t.vault] = [];
    byVault[t.vault].push(netR);

    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnl; if (eq > peak) peak = eq;
        const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
        open.splice(i, 1);
      }
    }
    if (open.length < 4 && eq >= 100) {
      const slFrac = Math.max(0.02, Math.abs(t.slDistPct) / 100);
      const margin = Math.min(eq * 0.25, (eq * 0.05) / (slFrac * 3));
      open.push({ exitTs, pnl: margin * 3 * (netR / 100) });
    }
  }
  for (const o of open) {
    eq += o.pnl; if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
  }

  const pfOf = (arr) => {
    const gw = arr.filter((v) => v > 0).reduce((s, v) => s + v, 0);
    const gl = Math.abs(arr.filter((v) => v <= 0).reduce((s, v) => s + v, 0));
    return gl > 0 ? gw / gl : 0;
  };
  const wr = (netsR.filter((v) => v > 0).length / netsR.length) * 100;
  const oos = pfOf([...(byVault.Q3_2026 || []), ...(byVault.Q4_2026 || [])]);
  const is = pfOf([...(byVault.H2_2025 || []), ...(byVault.H1_2026 || [])]);
  const roi = ((eq - 1000) / 1000) * 100;
  const winKeep = totalWins ? (((totalWins - cutWins) / totalWins) * 100).toFixed(0) : '100';
  const dudCut = totalDuds ? ((cutDuds / totalDuds) * 100).toFixed(0) : '0';
  console.log(
    `  ${label.padEnd(32)} | trig:${String(triggered).padStart(3)} | WinKeep:${winKeep.padStart(3)}% DudCut:${dudCut.padStart(2)}% | WR:${wr.toFixed(1)}% | PF:${pfOf(netsR).toFixed(2)} S:${pfOf(netsS).toFixed(2)} | IS:${is.toFixed(2)} OOS:${oos.toFixed(2)} | Port:${roi>=0?'+':''}${roi.toFixed(0)}% DD:${dd.toFixed(1)}%`
  );
}

const VAULTS = [
  { label: 'H2_2025', dir: '/tmp/token_scanner_2025_h2', rosterFile: 'roster_h2_2025.json', mode: 'month', subList: ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], isGzip: true },
  { label: 'H1_2026', dir: '/tmp/token_scanner_2026_h1', rosterFile: 'roster_h1.json', mode: 'month', subList: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], isGzip: true },
  { label: 'Q3_2026', dir: '/tmp/token_scanner_90d_oos', rosterFile: 'roster_oos.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], isGzip: false },
  { label: 'Q4_2026', dir: '/tmp/token_scanner_90d', rosterFile: 'roster_90d.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], isGzip: false }
];

async function collectAll(tp1, tp2, maxHoldMin, pred) {
  const all = [];
  for (const v of VAULTS) {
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
        staticCtx.set(sym, { k15, fund, fMap, hBars, hIdx });
      } catch {}
    }

    const vEvents = [];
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
          if (v.isGzip) perp1m = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(chunkPathDir, `${sym}.json.gz`))).toString('utf8'));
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
          if (!kr.ready || !pred({ chg24: c.chg24, ob: kr.overboughtMR, vol: kr.volScore, mom: kr.momScore })) continue;
          const entryRef = perp1m[idx0 + 15][1];
          const sl005 = c.peak24 * 1.005;
          const t = scanTradesWithFeatures(perp1m, idx0 + 15, sc.fMap, sl005, tp1, tp2, maxHoldMin, perp1m[idx0 + 15][0]);
          vEvents.push({ vault: v.label, sym, slDistPct: ((sl005 - entryRef) / entryRef) * 100, ...t });
        }
      }
    }
    all.push(...applyCooldown(vEvents, 12));
  }
  return all;
}

function reportFeatures(title, trades, winMin) {
  const winFirst = [], dudFirst = [];
  for (const t of trades) {
    const f = t.snaps[winMin][0];
    if (!f) continue;
    if (t.isBigWin) winFirst.push(f);
    else if (t.isDud) dudFirst.push(f);
  }
  console.log(`\n--- ${title}: FIRST ${winMin}m STALL (Winners net>=+5%: n=${winFirst.length} vs Duds net<+2%: n=${dudFirst.length}) ---`);
  const keys = ['elapsedMin', 'bandPct', 'volRatio', 'advWick', 'favWick', 'greenFrac', 'boxPos', 'driftPct', 'curPnlPct', 'givebackPct', 'vwapDistPct'];
  for (const k of keys) {
    const wm = med(winFirst.map((x) => x[k]));
    const dm = med(dudFirst.map((x) => x[k]));
    const diff = dm - wm;
    console.log(`  ${k.padEnd(13)} | WIN med: ${wm.toFixed(2).padStart(6)} | DUD med: ${dm.toFixed(2).padStart(6)} | delta(D-W): ${diff >= 0 ? '+' : ''}${diff.toFixed(2)}`);
  }
  const wVwap = winFirst.length ? (winFirst.filter((x) => x.aboveVwap).length / winFirst.length) * 100 : 0;
  const dVwap = dudFirst.length ? (dudFirst.filter((x) => x.aboveVwap).length / dudFirst.length) * 100 : 0;
  console.log(`  ${'aboveVwap %'.padEnd(13)} | WIN:     ${wVwap.toFixed(1).padStart(5)}% | DUD:     ${dVwap.toFixed(1).padStart(5)}% | delta(D-W): ${(dVwap - wVwap) >= 0 ? '+' : ''}${(dVwap - wVwap).toFixed(1)}%`);
}

function runSuite(title, trades) {
  const nW = trades.filter((t) => t.isBigWin).length;
  const nD = trades.filter((t) => t.isDud).length;
  console.log(`\n=== ${title} (n=${trades.length} | BigWin>=+5%: ${nW} | Dud<+2%: ${nD}) ===`);
  reportFeatures(title, trades, 15);
  console.log(`\n--- Early 5m/10m/15m Stall Formulas on ${title} ---`);
  evalRuleOnTrades(trades, 15, null, 'BASE (no early stall)');
  evalRuleOnTrades(trades, 5,  (f) => f.bandPct <= 1.2 && f.curPnlPct >= 1.5, 'RAW 5m flat <=1.2% pnl>=1.5%');
  evalRuleOnTrades(trades, 10, (f) => f.bandPct <= 1.2 && f.curPnlPct >= 1.5, 'RAW 10m flat <=1.2% pnl>=1.5%');
  evalRuleOnTrades(trades, 15, (f) => f.bandPct <= 1.5 && f.curPnlPct >= 1.5, 'RAW 15m flat <=1.5% pnl>=1.5%');

  // Smart microstructure filters on 15m stall
  evalRuleOnTrades(trades, 15, (f) => f.bandPct <= 1.5 && f.curPnlPct >= 1.5 && f.aboveVwap, '15m flat + aboveVwap');
  evalRuleOnTrades(trades, 15, (f) => f.bandPct <= 1.5 && f.curPnlPct >= 1.5 && f.boxPos >= 0.70, '15m flat + boxPos>=0.70');
  evalRuleOnTrades(trades, 15, (f) => f.bandPct <= 1.5 && f.curPnlPct >= 1.5 && f.givebackPct >= 2.0, '15m flat + giveback>=2%');
  evalRuleOnTrades(trades, 15, (f) => f.bandPct <= 1.5 && f.curPnlPct >= 1.5 && f.givebackPct >= 3.0, '15m flat + giveback>=3%');
  evalRuleOnTrades(trades, 15, (f) => f.bandPct <= 1.5 && f.curPnlPct >= 1.5 && f.volRatio < 0.50, '15m flat + volRatio<0.50');
  evalRuleOnTrades(trades, 15, (f) => f.bandPct <= 1.5 && f.curPnlPct >= 1.5 && f.volRatio < 0.40 && f.aboveVwap, '15m flat + vol<0.4 + aboveVwap');
  evalRuleOnTrades(trades, 15, (f) => f.bandPct <= 1.5 && f.curPnlPct >= 1.5 && f.advWick >= 35 && f.boxPos >= 0.6, '15m flat + lowerWick>=35 + top');
  evalRuleOnTrades(trades, 15, (f) => f.bandPct <= 1.5 && f.curPnlPct >= 1.5 && f.driftPct >= 0.4 && f.aboveVwap, '15m flat + drift>=0.4 + VWAP');
  evalRuleOnTrades(trades, 15, (f) => f.bandPct <= 1.5 && f.curPnlPct >= 1.5 && f.elapsedMin >= 90 && f.aboveVwap, '15m flat + elap>=90m + VWAP');
  evalRuleOnTrades(trades, 15, (f) => f.bandPct <= 1.5 && f.curPnlPct >= 1.5 && f.elapsedMin >= 120 && f.givebackPct >= 2.0, '15m flat + elap>=120m + gb>=2%');
  evalRuleOnTrades(trades, 10, (f) => f.bandPct <= 1.2 && f.curPnlPct >= 1.5 && f.aboveVwap && f.givebackPct >= 2.0, '10m flat + VWAP + gb>=2%');
}

async function main() {
  const orig = await collectAll(8, 18, 720, (x) => x.chg24 >= 15 && x.ob >= 70 && x.vol >= 70);
  const snip = await collectAll(8, 22, 1440, (x) => x.ob >= 60 && x.vol >= 70 && x.mom < 90);
  runSuite('ORIG (-8/-18, 12h)', orig);
  runSuite('SNIPER (-8/-22, 24h)', snip);
}

main().catch((e) => { console.error(e); process.exit(1); });
