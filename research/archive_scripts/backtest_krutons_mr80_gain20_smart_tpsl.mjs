/**
 * Backtest: Krutons `overboughtMR >= 80` SHORT + `+20%` Gain Filter across lookbacks
 *           (No Filter | 24h | 48h | 72h | 7d/168h) with REAL production Smart TP/SL rules
 *           (`src/engine/tpSystem.js` + `src/engine/slSystem.js`).
 *
 * Strictly uses Krutons `overboughtMR` (`src/engine/krutonsMetrics.js`) — NOT token-scanner's
 * `meanReversion.js`.
 *
 * Universe: Stitched 18 months (`2025-07-01 -> 2026-12-26`) of 15m bars + exact 8h funding
 *           from the 4 permanent vaults (`2025_h2`, `2026_h1`, `90d_oos` Q3'26, `90d` Q4'26).
 *
 * Account:  $10,000 start equity, $100 fixed margin/trade, 3x isolated (+ 5x check),
 *           REAL friction (0.10% RT fee, 0.05% entry slip, 0.20% stop slip, exact 8h funding,
 *           isolated margin liq check @ 0.5% maint margin: +32.83% @ 3x, +19.50% @ 5x).
 *
 * Strictly NO lookahead: decision made on closed 1h bar `i`; fill at next 15m bar open;
 *   1-open-position-per-symbol; SL checked conservatively before TP inside every bar.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';
import { createTpState, evaluateTpBar } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/tpSystem.js';
import { createSlState, evaluateSlBar } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/slSystem.js';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const START_EQUITY = 10_000;
const MARGIN_PER_TRADE = 100;
const FEE_RT_PCT = 0.10;
const ENTRY_SLIP_PCT = 0.05;
const STOP_SLIP_PCT = 0.20;
const MAINT_PCT = 0.5;

const ALL_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];

const START_18M = Date.UTC(2025, 6, 1);
const START_2026 = Date.UTC(2026, 0, 1);
const START_Q3_26 = Date.UTC(2026, 6, 1);
const START_Q4_26 = Date.UTC(2026, 9, 1);
const END_18M = Date.UTC(2026, 11, 26, 18, 0, 0);

function build1hBarsWithIdx(k15) {
  const hBars = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, endIdx15 = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i];
    const hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) hBars.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, endIdx15 });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; endIdx15 = i;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0; endIdx15 = i;
    }
  }
  if (curH >= 0) hBars.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, endIdx15 });
  return hBars;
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

function buildFundingMap(fundArr) {
  const m = new Map();
  for (const x of fundArr) {
    // Align to 15m bar timestamp (funding settles on exact 00:00/08:00/16:00 UTC)
    const aligned = Math.round(x.time / BAR15_MS) * BAR15_MS;
    m.set(aligned, x.rate);
  }
  return m;
}

async function loadUniverse() {
  const symK15 = new Map();
  const symFund = new Map();

  for (const dir of ALL_VAULTS) {
    let kFiles = [];
    try { kFiles = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of kFiles) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', '');
      if (sym === 'BTCUSDT') continue;
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8'));
        if (!symK15.has(sym)) symK15.set(sym, new Map());
        const m = symK15.get(sym);
        for (const b of arr) m.set(b[0], b);
      } catch {}
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'));
        if (!symFund.has(sym)) symFund.set(sym, new Map());
        const m = symFund.get(sym);
        for (const x of arr) m.set(Math.round(x.time / 60_000) * 60_000, { time: x.time, rate: x.rate });
      } catch {}
    }
  }

  const symbols = [];
  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const hBars = build1hBarsWithIdx(k15);
    if (hBars.length < 200) continue;
    const fund = symFund.has(sym)
      ? [...symFund.get(sym).values()].sort((a, b) => a.time - b.time)
      : [];
    const fundMap = buildFundingMap(fund);

    // Precompute Krutons 1h metrics once per symbol
    const len = hBars.length;
    const obArr = new Float64Array(len);
    const atrArr = new Float64Array(len);
    const volArr = new Float64Array(len);
    const momArr = new Float64Array(len);
    const readyArr = new Uint8Array(len);

    // Map k15 index -> latest closed 1h index (for optional MR_EXIT)
    const closed1hAt15 = new Int32Array(k15.length).fill(-1);
    for (let i = 26; i < len; i++) {
      const start = Math.max(0, i - 210);
      const kr = computeKrutonsMetrics(hBars.slice(start, i + 1), { isHourly: true });
      if (!kr.ready) continue;
      readyArr[i] = 1;
      obArr[i] = kr.overboughtMR;
      atrArr[i] = kr.atrPct;
      volArr[i] = kr.volScore;
      momArr[i] = kr.momScore;
      closed1hAt15[hBars[i].endIdx15] = i;
    }

    symbols.push({ sym, k15, hBars, fund, fundMap, obArr, atrArr, volArr, momArr, readyArr, closed1hAt15 });
  }
  return symbols;
}

const LOOKBACKS = [
  { id: 'NO_FILTER', label: 'No gain filter', hours: 0 },
  { id: '24H_20',    label: '24h >= +20%',    hours: 24 },
  { id: '48H_20',    label: '48h >= +20%',    hours: 48 },
  { id: '72H_20',    label: '72h >= +20%',    hours: 72 },
  { id: '7D_20',     label: '7d (168h) >= +20%', hours: 168 },
];

// Production Smart TP/SL profiles (exact repo `tpSystem.js` + `slSystem.js` options)
const PROFILES = [
  {
    id: 'CLASSIC_12_8_20',
    label: 'Classic (SL +12% | TP1 -8% / TP2 -20% | 24h)',
    slPct: 12,
    tp1Pct: 8,
    tp2Pct: 20,
    mrExitThr: null,
    tpOptions: { maxHoldMin: 24 * 60, tp1Scale: 0.5, moveSlToBeOnTp1: true, flatEnabled: false, nearTpEnabled: false },
    slOptions: {}
  },
  {
    id: 'SMART_WK_12_8_22',
    label: 'Smart TP/SL (Wallet K: FLAT240 + NRP2 + SPK30 + DEC240P50)',
    slPct: 12,
    tp1Pct: 8,
    tp2Pct: 22,
    mrExitThr: null,
    tpOptions: {
      maxHoldMin: 24 * 60,
      tp1Scale: 0.5,
      moveSlToBeOnTp1: true,
      flatEnabled: true,
      flatWindowMin: 240,
      flatBandPct: 2.0,
      flatMinElapsedMin: 120,
      flatMinProfitPct: 2.0,
      nearTpEnabled: true,
      nearTp2Frac: 0.80,
      bouncePct: 3.0,
      nearTpConfirmBars: 1,
      nearTpScope: 'POST_TP1'
    },
    slOptions: {
      spikeEnabled: true,
      spikeWindowMin: 30,
      spikeLossPct: 5.0,
      spikeConfirmBars: 1,
      decayEnabled: true,
      decayWindowMin: 240,
      decayMaxMfePct: 2.0,
      decayMaxPnlPct: -1.0,
      decayPartialFrac: 0.5
    }
  },
  {
    id: 'SMART_BAL_10_6_16',
    label: 'Smart Balanced (SL +10% | TP -6/-16 | BAL_STALL + DEC240P50)',
    slPct: 10,
    tp1Pct: 6,
    tp2Pct: 16,
    mrExitThr: null,
    tpOptions: {
      maxHoldMin: 24 * 60,
      tp1Scale: 0.5,
      moveSlToBeOnTp1: true,
      flatEnabled: true,
      flatWindowMin: 180,
      flatBandPct: 2.0,
      flatMinElapsedMin: 120,
      flatMinProfitPct: -Infinity,
      nearTpEnabled: true,
      nearTp2Frac: 0.80,
      bouncePct: 3.0,
      nearTpScope: 'POST_TP1',
      nearTpAction: 'CLOSE_ALL'
    },
    slOptions: {
      decayEnabled: true,
      decayWindowMin: 240,
      decayMaxMfePct: 2.0,
      decayMaxPnlPct: -1.0,
      decayPartialFrac: 0.5
    }
  },
  {
    id: 'SMART_TIGHT_8_5_12',
    label: 'Smart Tight (SL +8% | TP -5/-12 | 18h + FLAT240 + NRP2 + SPK30 + DEC240P50)',
    slPct: 8,
    tp1Pct: 5,
    tp2Pct: 12,
    mrExitThr: null,
    tpOptions: {
      maxHoldMin: 18 * 60,
      tp1Scale: 0.5,
      moveSlToBeOnTp1: true,
      flatEnabled: true,
      flatWindowMin: 240,
      flatBandPct: 2.0,
      flatMinElapsedMin: 120,
      flatMinProfitPct: 2.0,
      nearTpEnabled: true,
      nearTp2Frac: 0.80,
      bouncePct: 3.0,
      nearTpScope: 'POST_TP1'
    },
    slOptions: {
      spikeEnabled: true,
      spikeWindowMin: 30,
      spikeLossPct: 5.0,
      spikeConfirmBars: 1,
      decayEnabled: true,
      decayWindowMin: 240,
      decayMaxMfePct: 2.0,
      decayMaxPnlPct: -1.0,
      decayPartialFrac: 0.5
    }
  },
  {
    id: 'SMART_MR25_SL10_12H',
    label: 'MR<25 Exit + Smart SL (SL +10% | maxHold 12h | DEC240P50)',
    slPct: 10,
    tp1Pct: null,
    tp2Pct: null,
    mrExitThr: 25,
    tpOptions: {
      maxHoldMin: 12 * 60,
      tp1Scale: 0.5,
      moveSlToBeOnTp1: false,
      flatEnabled: false,
      nearTpEnabled: false
    },
    slOptions: {
      decayEnabled: true,
      decayWindowMin: 240,
      decayMaxMfePct: 2.0,
      decayMaxPnlPct: -1.0,
      decayPartialFrac: 0.5
    }
  }
];

function pctGainShort(entry, price) {
  return entry > 0 && price > 0 ? ((entry - price) / entry) * 100 : 0;
}

function simulateTrade15m(symObj, startIdx15, profile, leverage, atrPct) {
  const { k15, fundMap, obArr, readyArr, closed1hAt15 } = symObj;
  const b0 = k15[startIdx15];
  if (!b0) return null;

  const entryPrice = b0[1] * (1 - ENTRY_SLIP_PCT / 100);
  const slPrice = entryPrice * (1 + profile.slPct / 100);
  const tp1Price = profile.tp1Pct ? entryPrice * (1 - profile.tp1Pct / 100) : null;
  const tp2Price = profile.tp2Pct ? entryPrice * (1 - profile.tp2Pct / 100) : null;
  const liqPrice = entryPrice * (1 + ((100 / leverage) - MAINT_PCT) / 100);
  const notional = MARGIN_PER_TRADE * leverage;

  let tpState = createTpState({
    side: 'SHORT',
    entryPrice,
    slPrice,
    tp1Price,
    tp2Price,
    entryTs: b0[0],
    atrPct,
    options: profile.tpOptions
  });
  let slState = createSlState({
    side: 'SHORT',
    entryPrice,
    slPrice,
    entryTs: b0[0],
    options: profile.slOptions
  });

  const maxBars = Math.ceil((profile.tpOptions.maxHoldMin || 1440) / 15) + 1;
  const end = Math.min(k15.length - 1, startIdx15 + maxBars);

  let grossPct = 0;
  let fundPct = 0;
  let liq = false;
  let exitReason = 'TIME_STOP';
  let exitTs = b0[0];
  let exitReasons = [];

  for (let j = startIdx15; j <= end; j++) {
    const b = k15[j];
    const bar = { ts: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 1 };

    // Apply exact 8h funding on remaining open fraction
    const f = fundMap.get(b[0]);
    if (f && tpState.remaining > 0) {
      fundPct += f * 100 * tpState.remaining; // SHORT receives positive funding
    }

    // Liquidation check (only relevant when leverage liq is tighter than SL, e.g. 5x or gap)
    if (bar.high >= liqPrice && tpState.remaining > 0) {
      liq = true;
      exitReason = 'LIQ';
      exitReasons.push('LIQ');
      exitTs = b[0];
      return {
        entryTs: b0[0],
        exitTs,
        holdH: (exitTs - b0[0]) / HOUR_MS,
        pnlUsd: -MARGIN_PER_TRADE, // isolated margin cap
        priceUsd: -MARGIN_PER_TRADE,
        fundUsd: 0,
        feeUsd: notional * (FEE_RT_PCT / 2 / 100),
        exitReason: 'LIQ',
        exitReasons,
        liq: true
      };
    }

    // 1) Step production tpSystem
    const tpRes = evaluateTpBar(tpState, bar);
    tpState = tpRes.state;
    for (const ev of tpRes.events) {
      let fillPrice = ev.price;
      if (ev.reason === 'SL' || ev.reason === 'BE_STOP') {
        fillPrice = ev.price * (1 + STOP_SLIP_PCT / 100);
      } else if (ev.reason === 'TIME_STOP' || ev.reason === 'FLAT_TP' || ev.reason === 'NEAR_TP_BOUNCE') {
        fillPrice = ev.price * (1 + ENTRY_SLIP_PCT / 100);
      }
      grossPct += pctGainShort(entryPrice, fillPrice) * ev.closeFrac;
      exitReason = ev.reason;
      exitReasons.push(ev.reason);
      exitTs = ev.ts;
    }
    if (tpRes.closed) break;

    // 2) Step production slSystem (dud-cutters)
    const slRes = evaluateSlBar(slState, bar, { tp1Done: tpState.tp1Done, currentSlPrice: tpState.slPrice });
    slState = slRes.state;
    if (slRes.exitEvent) {
      const fillPrice = slRes.exitEvent.price * (1 + STOP_SLIP_PCT / 100);
      const frac = Math.min(tpState.remaining, slRes.exitEvent.closeFrac ?? 1.0);
      grossPct += pctGainShort(entryPrice, fillPrice) * frac;
      exitReason = slRes.exitEvent.reason;
      exitReasons.push(slRes.exitEvent.reason);
      exitTs = slRes.exitEvent.ts;
      const nextRem = Math.max(0, tpState.remaining - frac);
      tpState = { ...tpState, remaining: nextRem, closed: nextRem <= 1e-9 };
      if (tpState.closed) break;
    }
    if (slRes.slPrice < tpState.slPrice) {
      tpState = { ...tpState, slPrice: slRes.slPrice };
    }

    // 3) Optional Krutons MR < threshold exit (checked on closed 1h bar)
    if (profile.mrExitThr !== null && j > startIdx15) {
      const hIdx = closed1hAt15[j];
      if (hIdx >= 0 && readyArr[hIdx] && obArr[hIdx] < profile.mrExitThr) {
        const nextOpen = j + 1 < k15.length ? k15[j + 1][1] : b[4];
        const fillPrice = nextOpen * (1 + ENTRY_SLIP_PCT / 100);
        grossPct += pctGainShort(entryPrice, fillPrice) * tpState.remaining;
        exitReason = `MR<${profile.mrExitThr}`;
        exitReasons.push(exitReason);
        exitTs = j + 1 < k15.length ? k15[j + 1][0] : b[0];
        tpState = { ...tpState, remaining: 0, closed: true };
        break;
      }
    }
  }

  if (!tpState.closed) {
    const last = k15[end];
    const fillPrice = last[4] * (1 + ENTRY_SLIP_PCT / 100);
    grossPct += pctGainShort(entryPrice, fillPrice) * tpState.remaining;
    exitReason = 'TIME_STOP';
    exitReasons.push('TIME_STOP');
    exitTs = last[0];
  }

  const priceUsd = notional * (grossPct / 100);
  const fundUsd = notional * (fundPct / 100);
  const feeUsd = notional * (FEE_RT_PCT / 100);
  const pnlUsd = priceUsd + fundUsd - feeUsd;
  return {
    entryTs: b0[0],
    exitTs,
    holdH: (exitTs - b0[0]) / HOUR_MS,
    pnlUsd,
    priceUsd,
    fundUsd,
    feeUsd,
    exitReason,
    exitReasons,
    liq
  };
}

function generateTrades(symbols, { startMs, endMs, lookbackHours, minGainPct = 20, profile, leverage = 3 }) {
  const trades = [];
  for (const symObj of symbols) {
    const { sym, k15, hBars, obArr, atrArr, readyArr } = symObj;
    let lockedUntilTs = -1;

    for (let i = Math.max(27, lookbackHours); i < hBars.length - 1; i++) {
      const b = hBars[i];
      if (b.time < startMs || b.time >= endMs) continue;
      if (!readyArr[i] || !readyArr[i - 1]) continue;

      const startIdx15 = b.endIdx15 + 1;
      if (startIdx15 >= k15.length) continue;
      if (k15[startIdx15][0] < lockedUntilTs) continue;

      // Exact Krutons overboughtMR >= 80 crossover
      if (!(obArr[i] >= 80 && obArr[i - 1] < 80)) continue;

      // Lookback gain filter (still up >= +20% over exact lookback window)
      if (lookbackHours > 0) {
        const refIdx = i - lookbackHours;
        if (refIdx < 0) continue;
        const refClose = hBars[refIdx].close;
        if (!(refClose > 0)) continue;
        const gainPct = ((b.close - refClose) / refClose) * 100;
        if (gainPct < minGainPct) continue;
      }

      const tr = simulateTrade15m(symObj, startIdx15, profile, leverage, atrArr[i]);
      if (!tr) continue;
      tr.sym = sym;
      trades.push(tr);
      lockedUntilTs = tr.exitTs;
    }
  }
  return trades;
}

function simulatePortfolio(trades, startEq = START_EQUITY) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = startEq, peak = startEq, maxDdPct = 0, skipped = 0, peakOpen = 0;
  const open = [], taken = [];

  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnlUsd;
        if (eq > peak) peak = eq;
        if (peak > 0) {
          const dd = ((peak - eq) / peak) * 100;
          if (dd > maxDdPct) maxDdPct = dd;
        }
        open.splice(i, 1);
      }
    }
    if (eq - open.length * MARGIN_PER_TRADE < MARGIN_PER_TRADE) {
      skipped++;
      continue;
    }
    open.push(t);
    taken.push(t);
    if (open.length > peakOpen) peakOpen = open.length;
  }
  for (const o of open) {
    eq += o.pnlUsd;
    if (eq > peak) peak = eq;
    if (peak > 0) {
      const dd = ((peak - eq) / peak) * 100;
      if (dd > maxDdPct) maxDdPct = dd;
    }
  }

  const wins = taken.filter((t) => t.pnlUsd > 0);
  const losses = taken.filter((t) => t.pnlUsd <= 0);
  const gw = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const gl = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));
  const liqs = taken.filter((t) => t.liq).length;
  const fundUsd = taken.reduce((s, t) => s + t.fundUsd, 0);
  const feeUsd = taken.reduce((s, t) => s + t.feeUsd, 0);

  return {
    n: taken.length,
    wins: wins.length,
    wr: taken.length ? (wins.length / taken.length) * 100 : 0,
    pf: gl > 0 ? gw / gl : (gw > 0 ? 99 : 0),
    netUsd: eq - startEq,
    endEq: eq,
    roiPct: ((eq - startEq) / startEq) * 100,
    maxDdPct,
    liqs,
    avgWin: wins.length ? gw / wins.length : 0,
    avgLoss: losses.length ? -gl / losses.length : 0,
    fundUsd,
    feeUsd,
    skipped,
    peakOpen,
    taken
  };
}

function fmtUsd(v) { return `${v >= 0 ? '+$' : '-$'}${Math.abs(v).toFixed(0)}`; }

function periodNet(trades, sMs, eMs) {
  const sub = trades.filter((t) => t.entryTs >= sMs && t.entryTs < eMs);
  const net = sub.reduce((s, t) => s + t.pnlUsd, 0);
  const gw = sub.filter((t) => t.pnlUsd > 0).reduce((s, t) => s + t.pnlUsd, 0);
  const gl = Math.abs(sub.filter((t) => t.pnlUsd <= 0).reduce((s, t) => s + t.pnlUsd, 0));
  return { n: sub.length, net, pf: gl > 0 ? gw / gl : (gw > 0 ? 99 : 0) };
}

async function main() {
  const t0 = Date.now();
  console.log('Loading 18-month stitched 15m + exact 8h funding universe...');
  const symbols = await loadUniverse();
  console.log(`Loaded ${symbols.length} symbols (>=200h history) & precomputed Krutons metrics in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  // 1) Primary Matrix: 5 Lookbacks × 5 Smart TP/SL Profiles (Full Year 2026 · 3x Isolated, $100/trade, $10k start)
  for (const prof of PROFILES) {
    console.log(`\n=================================================================================================================`);
    console.log(`PROFILE: ${prof.label}  [3× Isolated · $100/trade · $10k start · Full Year 2026 + H2'25 OOS]`);
    console.log(`=================================================================================================================`);
    console.log(
      `${'Lookback'.padEnd(19)} | ${'n'.padStart(4)} | ${'WR%'.padStart(5)} | ${'PF'.padStart(5)} | ${'2026 Net'.padStart(9)} | ${'DD%'.padStart(5)} | ${'Liq'.padStart(3)} | ${'AvgW/AvgL'.padStart(13)} | ${"H2'25 OOS".padStart(14)} | ${'18M PF'.padStart(6)}`
    );
    console.log('-'.repeat(113));

    for (const lb of LOOKBACKS) {
      const tr26 = generateTrades(symbols, { startMs: START_2026, endMs: END_18M, lookbackHours: lb.hours, profile: prof, leverage: 3 });
      const r26 = simulatePortfolio(tr26);

      const tr18 = generateTrades(symbols, { startMs: START_18M, endMs: END_18M, lookbackHours: lb.hours, profile: prof, leverage: 3 });
      const r18 = simulatePortfolio(tr18);
      const h2 = periodNet(r18.taken, START_18M, START_2026);

      const awl = `+$${r26.avgWin.toFixed(0)}/-$${Math.abs(r26.avgLoss).toFixed(0)}`;
      const h2Str = `${fmtUsd(h2.net)} (${h2.pf.toFixed(2)})`;
      console.log(
        `${lb.label.padEnd(19)} | ${String(r26.n).padStart(4)} | ${r26.wr.toFixed(1).padStart(5)} | ${r26.pf.toFixed(2).padStart(5)} | ${fmtUsd(r26.netUsd).padStart(9)} | ${r26.maxDdPct.toFixed(1).padStart(5)} | ${String(r26.liqs).padStart(3)} | ${awl.padStart(13)} | ${h2Str.padStart(14)} | ${r18.pf.toFixed(2).padStart(6)}`
      );
    }
  }

  // 2) Detailed breakdown on SMART_WK_12_8_22 across lookbacks (18M period split + exit reasons + funding/fees + 5x!)
  const wkProf = PROFILES.find((p) => p.id === 'SMART_WK_12_8_22');
  console.log(`\n\n=================================================================================================================`);
  console.log(`DETAILED 18-MONTH SPLIT & 5× CHECK — Smart TP/SL (Wallet K: FLAT240 + NRP2 + SPK30 + DEC240P50)`);
  console.log(`=================================================================================================================`);
  for (const lb of LOOKBACKS) {
    const r3 = simulatePortfolio(generateTrades(symbols, { startMs: START_18M, endMs: END_18M, lookbackHours: lb.hours, profile: wkProf, leverage: 3 }));
    const r5 = simulatePortfolio(generateTrades(symbols, { startMs: START_18M, endMs: END_18M, lookbackHours: lb.hours, profile: wkProf, leverage: 5 }));
    const p25h2 = periodNet(r3.taken, START_18M, START_2026);
    const p26h1 = periodNet(r3.taken, START_2026, START_Q3_26);
    const p26q3 = periodNet(r3.taken, START_Q3_26, START_Q4_26);
    const p26q4 = periodNet(r3.taken, START_Q4_26, END_18M);

    const exMap = {};
    for (const t of r3.taken) exMap[t.exitReason] = (exMap[t.exitReason] || 0) + 1;
    const exStr = Object.entries(exMap).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' ');

    console.log(`\n[${lb.label}]`);
    console.log(`  3× 18M: n=${r3.n} | WR:${r3.wr.toFixed(1)}% PF:${r3.pf.toFixed(2)} | Net:${fmtUsd(r3.netUsd)} (End $${r3.endEq.toFixed(0)}) | DD:${r3.maxDdPct.toFixed(1)}% | Liq:${r3.liqs} | Fund:${fmtUsd(r3.fundUsd)} Fee:-$${r3.feeUsd.toFixed(0)}`);
    console.log(`    Periods (3×): H2'25 ${fmtUsd(p25h2.net)} (n=${p25h2.n}, PF ${p25h2.pf.toFixed(2)}) | H1'26 ${fmtUsd(p26h1.net)} (n=${p26h1.n}, PF ${p26h1.pf.toFixed(2)}) | Q3'26 ${fmtUsd(p26q3.net)} (n=${p26q3.n}, PF ${p26q3.pf.toFixed(2)}) | Q4'26 ${fmtUsd(p26q4.net)} (n=${p26q4.n}, PF ${p26q4.pf.toFixed(2)})`);
    console.log(`    Exits   (3×): ${exStr}`);
    console.log(`  5× 18M: n=${r5.n} | WR:${r5.wr.toFixed(1)}% PF:${r5.pf.toFixed(2)} | Net:${fmtUsd(r5.netUsd)} (End $${r5.endEq.toFixed(0)}) | DD:${r5.maxDdPct.toFixed(1)}% | Liq:${r5.liqs}`);
  }

  // 3) Detailed 18M split on SMART_TIGHT_8_5_12 (best quick-snapback TP/SL)
  const tgProf = PROFILES.find((p) => p.id === 'SMART_TIGHT_8_5_12');
  console.log(`\n\n=================================================================================================================`);
  console.log(`DETAILED 18-MONTH SPLIT & 5× CHECK — Smart Tight (SL +8% | TP -5/-12 | 18h + FLAT240 + NRP2 + SPK30 + DEC240P50)`);
  console.log(`=================================================================================================================`);
  for (const lb of LOOKBACKS) {
    const r3 = simulatePortfolio(generateTrades(symbols, { startMs: START_18M, endMs: END_18M, lookbackHours: lb.hours, profile: tgProf, leverage: 3 }));
    const r5 = simulatePortfolio(generateTrades(symbols, { startMs: START_18M, endMs: END_18M, lookbackHours: lb.hours, profile: tgProf, leverage: 5 }));
    const p25h2 = periodNet(r3.taken, START_18M, START_2026);
    const p26h1 = periodNet(r3.taken, START_2026, START_Q3_26);
    const p26q3 = periodNet(r3.taken, START_Q3_26, START_Q4_26);
    const p26q4 = periodNet(r3.taken, START_Q4_26, END_18M);
    console.log(`[${lb.label}] 3×: n=${r3.n} WR:${r3.wr.toFixed(1)}% PF:${r3.pf.toFixed(2)} Net:${fmtUsd(r3.netUsd)} DD:${r3.maxDdPct.toFixed(1)}% Liq:${r3.liqs} | H2'25:${fmtUsd(p25h2.net)} H1'26:${fmtUsd(p26h1.net)} Q3'26:${fmtUsd(p26q3.net)} Q4'26:${fmtUsd(p26q4.net)} || 5×: PF:${r5.pf.toFixed(2)} Net:${fmtUsd(r5.netUsd)} DD:${r5.maxDdPct.toFixed(1)}%`);
  }

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
