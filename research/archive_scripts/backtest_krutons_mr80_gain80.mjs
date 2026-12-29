/**
 * Backtest: Krutons `overboughtMR >= 80` SHORT on parabolic pumps (`>= +80%` in 24h-48h,
 * plus threshold curve +40%/+60%/+80%/+100% for overfitting/sample-size honesty!).
 *
 * Uses EXACT Krutons `overboughtMR` (`src/engine/krutonsMetrics.js`)
 * and EXACT production Smart TP/SL engines (`src/engine/tpSystem.js` + `src/engine/slSystem.js`).
 *
 * Universe: 18 months (`2025-07-01 -> 2026-12-26`) stitched across all 4 permanent vaults
 *           (15m bars + exact 8h funding). $10,000 start, $100 fixed margin/trade, 3x isolated
 *           (+ 5x check), REAL friction (0.10% RT fee, 0.05% entry slip, 0.20% stop slip,
 *           isolated margin liq @ 0.5% maint margin).
 *
 * Also compares direct `MR >= 80` entry vs 2-stage `MR >= 80 ARM -> -5% peak drop (15m hold)`.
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

function buildFundingMap(fundArr) {
  const m = new Map();
  for (const x of fundArr) {
    m.set(Math.round(x.time / BAR15_MS) * BAR15_MS, x.rate);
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
    if (hBars.length < 100) continue;
    const fund = symFund.has(sym)
      ? [...symFund.get(sym).values()].sort((a, b) => a.time - b.time)
      : [];
    const fundMap = buildFundingMap(fund);

    const len = hBars.length;
    const obArr = new Float64Array(len);
    const atrArr = new Float64Array(len);
    const readyArr = new Uint8Array(len);
    const g24Arr = new Float64Array(len);
    const g48Arr = new Float64Array(len);
    const g72Arr = new Float64Array(len);

    for (let i = 26; i < len; i++) {
      const start = Math.max(0, i - 210);
      const kr = computeKrutonsMetrics(hBars.slice(start, i + 1), { isHourly: true });
      if (!kr.ready) continue;
      readyArr[i] = 1;
      obArr[i] = kr.overboughtMR;
      atrArr[i] = kr.atrPct;
      if (i >= 24 && hBars[i - 24].close > 0) g24Arr[i] = ((hBars[i].close - hBars[i - 24].close) / hBars[i - 24].close) * 100;
      if (i >= 48 && hBars[i - 48].close > 0) g48Arr[i] = ((hBars[i].close - hBars[i - 48].close) / hBars[i - 48].close) * 100;
      if (i >= 72 && hBars[i - 72].close > 0) g72Arr[i] = ((hBars[i].close - hBars[i - 72].close) / hBars[i - 72].close) * 100;
    }

    symbols.push({ sym, k15, hBars, fundMap, obArr, atrArr, readyArr, g24Arr, g48Arr, g72Arr });
  }
  return symbols;
}

const PROFILES = [
  {
    id: 'SMART_TIGHT',
    label: 'Smart Tight (SL +8% | TP -5/-12 | 18h)',
    slPct: 8, tp1Pct: 5, tp2Pct: 12,
    tpOptions: {
      maxHoldMin: 18 * 60, tp1Scale: 0.5, moveSlToBeOnTp1: true,
      flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 2.0,
      nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpScope: 'POST_TP1'
    },
    slOptions: {
      spikeEnabled: true, spikeWindowMin: 30, spikeLossPct: 5.0, spikeConfirmBars: 1,
      decayEnabled: true, decayWindowMin: 240, decayMaxMfePct: 2.0, decayMaxPnlPct: -1.0, decayPartialFrac: 0.5
    }
  },
  {
    id: 'SMART_WK',
    label: 'Smart Wallet K (SL +12% | TP -8/-22 | 24h)',
    slPct: 12, tp1Pct: 8, tp2Pct: 22,
    tpOptions: {
      maxHoldMin: 24 * 60, tp1Scale: 0.5, moveSlToBeOnTp1: true,
      flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 2.0,
      nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpConfirmBars: 1, nearTpScope: 'POST_TP1'
    },
    slOptions: {
      spikeEnabled: true, spikeWindowMin: 30, spikeLossPct: 5.0, spikeConfirmBars: 1,
      decayEnabled: true, decayWindowMin: 240, decayMaxMfePct: 2.0, decayMaxPnlPct: -1.0, decayPartialFrac: 0.5
    }
  },
  {
    id: 'SMART_WIDE',
    label: 'Smart Wide (SL +15% | TP -10/-25 | 24h)',
    slPct: 15, tp1Pct: 10, tp2Pct: 25,
    tpOptions: {
      maxHoldMin: 24 * 60, tp1Scale: 0.5, moveSlToBeOnTp1: true,
      flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 2.0,
      nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpScope: 'POST_TP1'
    },
    slOptions: {
      decayEnabled: true, decayWindowMin: 240, decayMaxMfePct: 2.0, decayMaxPnlPct: -1.0, decayPartialFrac: 0.5
    }
  },
  {
    id: 'CLASSIC',
    label: 'Classic Control (SL +12% | TP -8/-20 | 24h)',
    slPct: 12, tp1Pct: 8, tp2Pct: 20,
    tpOptions: { maxHoldMin: 24 * 60, tp1Scale: 0.5, moveSlToBeOnTp1: true, flatEnabled: false, nearTpEnabled: false },
    slOptions: {}
  }
];

function pctGainShort(entry, price) {
  return entry > 0 && price > 0 ? ((entry - price) / entry) * 100 : 0;
}

function simulateTrade15m(symObj, startIdx15, profile, leverage, atrPct, customSlPrice = null) {
  const { k15, fundMap } = symObj;
  const b0 = k15[startIdx15];
  if (!b0) return null;

  const entryPrice = b0[1] * (1 - ENTRY_SLIP_PCT / 100);
  const slPrice = customSlPrice && customSlPrice > entryPrice ? customSlPrice : entryPrice * (1 + profile.slPct / 100);
  const tp1Price = profile.tp1Pct ? entryPrice * (1 - profile.tp1Pct / 100) : null;
  const tp2Price = profile.tp2Pct ? entryPrice * (1 - profile.tp2Pct / 100) : null;
  const liqPrice = entryPrice * (1 + ((100 / leverage) - MAINT_PCT) / 100);
  const notional = MARGIN_PER_TRADE * leverage;

  let tpState = createTpState({ side: 'SHORT', entryPrice, slPrice, tp1Price, tp2Price, entryTs: b0[0], atrPct, options: profile.tpOptions });
  let slState = createSlState({ side: 'SHORT', entryPrice, slPrice, entryTs: b0[0], options: profile.slOptions });

  const maxBars = Math.ceil((profile.tpOptions.maxHoldMin || 1440) / 15) + 1;
  const end = Math.min(k15.length - 1, startIdx15 + maxBars);

  let grossPct = 0, fundPct = 0, liq = false, exitReason = 'TIME_STOP', exitTs = b0[0];
  for (let j = startIdx15; j <= end; j++) {
    const b = k15[j];
    const bar = { ts: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 1 };
    const f = fundMap.get(b[0]);
    if (f && tpState.remaining > 0) fundPct += f * 100 * tpState.remaining;

    if (bar.high >= liqPrice && tpState.remaining > 0) {
      return {
        entryTs: b0[0], exitTs: b[0], holdH: (b[0] - b0[0]) / HOUR_MS,
        pnlUsd: -MARGIN_PER_TRADE, priceUsd: -MARGIN_PER_TRADE, fundUsd: 0,
        feeUsd: notional * (FEE_RT_PCT / 2 / 100), exitReason: 'LIQ', liq: true
      };
    }

    const tpRes = evaluateTpBar(tpState, bar);
    tpState = tpRes.state;
    for (const ev of tpRes.events) {
      let fillPrice = ev.price;
      if (ev.reason === 'SL' || ev.reason === 'BE_STOP') fillPrice = ev.price * (1 + STOP_SLIP_PCT / 100);
      else if (ev.reason === 'TIME_STOP' || ev.reason === 'FLAT_TP' || ev.reason === 'NEAR_TP_BOUNCE') fillPrice = ev.price * (1 + ENTRY_SLIP_PCT / 100);
      grossPct += pctGainShort(entryPrice, fillPrice) * ev.closeFrac;
      exitReason = ev.reason;
      exitTs = ev.ts;
    }
    if (tpRes.closed) break;

    const slRes = evaluateSlBar(slState, bar, { tp1Done: tpState.tp1Done, currentSlPrice: tpState.slPrice });
    slState = slRes.state;
    if (slRes.exitEvent) {
      const fillPrice = slRes.exitEvent.price * (1 + STOP_SLIP_PCT / 100);
      const frac = Math.min(tpState.remaining, slRes.exitEvent.closeFrac ?? 1.0);
      grossPct += pctGainShort(entryPrice, fillPrice) * frac;
      exitReason = slRes.exitEvent.reason;
      exitTs = slRes.exitEvent.ts;
      const nextRem = Math.max(0, tpState.remaining - frac);
      tpState = { ...tpState, remaining: nextRem, closed: nextRem <= 1e-9 };
      if (tpState.closed) break;
    }
    if (slRes.slPrice < tpState.slPrice) tpState = { ...tpState, slPrice: slRes.slPrice };
  }

  if (!tpState.closed) {
    const last = k15[end];
    grossPct += pctGainShort(entryPrice, last[4] * (1 + ENTRY_SLIP_PCT / 100)) * tpState.remaining;
    exitReason = 'TIME_STOP';
    exitTs = last[0];
  }

  const priceUsd = notional * (grossPct / 100);
  const fundUsd = notional * (fundPct / 100);
  const feeUsd = notional * (FEE_RT_PCT / 100);
  return { entryTs: b0[0], exitTs, holdH: (exitTs - b0[0]) / HOUR_MS, pnlUsd: priceUsd + fundUsd - feeUsd, priceUsd, fundUsd, feeUsd, exitReason, liq };
}

function gainMatch(symObj, i, mode, minGain) {
  if (mode === '24H') return symObj.g24Arr[i] >= minGain;
  if (mode === '48H') return symObj.g48Arr[i] >= minGain;
  if (mode === '72H') return symObj.g72Arr[i] >= minGain;
  if (mode === '24_OR_48') return symObj.g24Arr[i] >= minGain || symObj.g48Arr[i] >= minGain;
  if (mode === '24_AND_48') return symObj.g24Arr[i] >= minGain && symObj.g48Arr[i] >= minGain;
  return false;
}

function generateTrades(symbols, { mode, minGain, profile, leverage = 3, breakdownPct = 0 }) {
  const trades = [];
  for (const symObj of symbols) {
    const { sym, k15, hBars, obArr, atrArr, readyArr } = symObj;
    let lockedUntilTs = -1;

    for (let i = 49; i < hBars.length - 1; i++) {
      const b = hBars[i];
      if (b.time < START_18M || b.time >= END_18M) continue;
      if (!readyArr[i] || !readyArr[i - 1]) continue;
      const startIdx15 = b.endIdx15 + 1;
      if (startIdx15 >= k15.length) continue;
      if (k15[startIdx15][0] < lockedUntilTs) continue;

      if (!(obArr[i] >= 80 && obArr[i - 1] < 80)) continue;
      if (!gainMatch(symObj, i, mode, minGain)) continue;

      let entryIdx15 = startIdx15;
      let customSlPrice = null;

      if (breakdownPct > 0) {
        // 2-stage ARM (when MR>=80 + pump filter fires) -> wait up to 24h for -breakdownPct drop off rolling peak, held 15m
        let peak = b.high;
        let armedAt = -1;
        let found = false;
        const maxWait = Math.min(k15.length - 2, startIdx15 + 96); // 24h of 15m bars
        for (let k = startIdx15; k < maxWait; k++) {
          const bk = k15[k];
          if (bk[2] > peak) { peak = bk[2]; armedAt = -1; } // new high resets confirm
          const dropPct = ((peak - bk[4]) / peak) * 100;
          if (dropPct >= breakdownPct) {
            if (armedAt < 0) { armedAt = k; }
            else if (k >= armedAt + 1) { // held for 1 closed 15m bar (15m confirm)
              entryIdx15 = k + 1;
              customSlPrice = peak * 1.005;
              found = true;
              break;
            }
          } else {
            armedAt = -1;
          }
        }
        if (!found || entryIdx15 >= k15.length) {
          lockedUntilTs = k15[maxWait][0];
          continue;
        }
      }

      const tr = simulateTrade15m(symObj, entryIdx15, profile, leverage, atrArr[i], customSlPrice);
      if (!tr) continue;
      tr.sym = sym;
      tr.entryGain24 = symObj.g24Arr[i];
      tr.entryGain48 = symObj.g48Arr[i];
      tr.entryOb = obArr[i];
      trades.push(tr);
      lockedUntilTs = tr.exitTs;
    }
  }
  return trades;
}

function summarize(trades) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = START_EQUITY, peak = START_EQUITY, maxDdPct = 0;
  const open = [], taken = [];
  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnlUsd;
        if (eq > peak) peak = eq;
        if (peak > 0 && ((peak - eq) / peak) * 100 > maxDdPct) maxDdPct = ((peak - eq) / peak) * 100;
        open.splice(i, 1);
      }
    }
    if (eq - open.length * MARGIN_PER_TRADE < MARGIN_PER_TRADE) continue;
    open.push(t); taken.push(t);
  }
  for (const o of open) {
    eq += o.pnlUsd;
    if (eq > peak) peak = eq;
    if (peak > 0 && ((peak - eq) / peak) * 100 > maxDdPct) maxDdPct = ((peak - eq) / peak) * 100;
  }

  const wins = taken.filter((t) => t.pnlUsd > 0);
  const losses = taken.filter((t) => t.pnlUsd <= 0);
  const gw = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const gl = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));
  const liqs = taken.filter((t) => t.liq).length;
  const fundUsd = taken.reduce((s, t) => s + t.fundUsd, 0);
  const feeUsd = taken.reduce((s, t) => s + t.feeUsd, 0);
  const p = (s, e) => taken.filter((t) => t.entryTs >= s && t.entryTs < e).reduce((acc, t) => acc + t.pnlUsd, 0);

  return {
    n: taken.length, wr: taken.length ? (wins.length / taken.length) * 100 : 0,
    pf: gl > 0 ? gw / gl : (gw > 0 ? 99 : 0),
    net: eq - START_EQUITY, dd: maxDdPct, liqs,
    avgW: wins.length ? gw / wins.length : 0,
    avgL: losses.length ? -gl / losses.length : 0,
    fundUsd, feeUsd,
    h2_25: p(START_18M, START_2026),
    h1_26: p(START_2026, START_Q3_26),
    q3_26: p(START_Q3_26, START_Q4_26),
    q4_26: p(START_Q4_26, END_18M),
    taken
  };
}

function fU(v) { return `${v >= 0 ? '+$' : '-$'}${Math.abs(v).toFixed(0)}`; }

function printRow(label, r) {
  const awl = `+$${r.avgW.toFixed(0)}/-$${Math.abs(r.avgL).toFixed(0)}`;
  console.log(
    `${label.padEnd(28)} | ${String(r.n).padStart(4)} | ${r.wr.toFixed(1).padStart(5)} | ${r.pf.toFixed(2).padStart(5)} | ${fU(r.net).padStart(7)} | ${r.dd.toFixed(1).padStart(5)} | ${String(r.liqs).padStart(3)} | ${awl.padStart(12)} | ${fU(r.h2_25).padStart(6)} ${fU(r.h1_26).padStart(6)} ${fU(r.q3_26).padStart(6)} ${fU(r.q4_26).padStart(6)}`
  );
}

const HEADER = `${'Setup'.padEnd(28)} | ${'n'.padStart(4)} | ${'WR%'.padStart(5)} | ${'PF'.padStart(5)} | ${'18M Net'.padStart(7)} | ${'DD%'.padStart(5)} | ${'Liq'.padStart(3)} | ${'AvgW/AvgL'.padStart(12)} | ${"H2'25".padStart(6)} ${"H1'26".padStart(6)} ${"Q3'26".padStart(6)} ${"Q4'26".padStart(6)}`;

async function main() {
  const t0 = Date.now();
  const symbols = await loadUniverse();
  console.log(`Loaded ${symbols.length} symbols in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  // 1) EXACT USER IDEA: >= +80% in 24h / 48h / 24h-OR-48h / 24h-AND-48h / 72h across all 4 TP/SL profiles (3x)
  for (const prof of PROFILES) {
    console.log(`\n=== ${prof.label} [3× Isolated · $100/trade · $10k start · 18 Months] ===`);
    console.log(HEADER);
    console.log('-'.repeat(HEADER.length));
    for (const [mode, lbl] of [['24H', '24h >= +80%'], ['48H', '48h >= +80%'], ['24_OR_48', '24h OR 48h >= +80%'], ['24_AND_48', '24h AND 48h >= +80%'], ['72H', '72h >= +80%']]) {
      const r = summarize(generateTrades(symbols, { mode, minGain: 80, profile: prof, leverage: 3 }));
      printRow(lbl, r);
    }
  }

  // 2) THRESHOLD CURVE CHECK on 24h OR 48h (+40% / +60% / +80% / +100% / +120%) — is +80% a real cliff or noise?
  console.log(`\n\n=== THRESHOLD CURVE (24h OR 48h · Smart Wide SL+15/-10/-25 vs Smart Tight SL+8/-5/-12 · 3×) ===`);
  console.log(HEADER);
  console.log('-'.repeat(HEADER.length));
  const wide = PROFILES.find((p) => p.id === 'SMART_WIDE');
  const tight = PROFILES.find((p) => p.id === 'SMART_TIGHT');
  const wk = PROFILES.find((p) => p.id === 'SMART_WK');
  for (const g of [40, 60, 80, 100, 120]) {
    printRow(`Tight | 24|48h >= +${g}%`, summarize(generateTrades(symbols, { mode: '24_OR_48', minGain: g, profile: tight, leverage: 3 })));
  }
  console.log('-'.repeat(HEADER.length));
  for (const g of [40, 60, 80, 100, 120]) {
    printRow(`WK    | 24|48h >= +${g}%`, summarize(generateTrades(symbols, { mode: '24_OR_48', minGain: g, profile: wk, leverage: 3 })));
  }
  console.log('-'.repeat(HEADER.length));
  for (const g of [40, 60, 80, 100, 120]) {
    printRow(`Wide  | 24|48h >= +${g}%`, summarize(generateTrades(symbols, { mode: '24_OR_48', minGain: g, profile: wide, leverage: 3 })));
  }

  // 3) DIRECT ENTRY vs 2-STAGE BREAKDOWN CONFIRM (MR>=80 ARM -> -5% peak drop, 15m hold, peak SL)
  console.log(`\n\n=== DIRECT MR>=80 vs 2-STAGE BREAKDOWN (ARM on MR>=80 -> -5% drop off peak, 15m hold) [3× · 18M] ===`);
  console.log(HEADER);
  console.log('-'.repeat(HEADER.length));
  for (const [mode, g] of [['24_OR_48', 80], ['24_OR_48', 60], ['24_OR_48', 40]]) {
    printRow(`Direct  WK  +${g}%`, summarize(generateTrades(symbols, { mode, minGain: g, profile: wk, leverage: 3, breakdownPct: 0 })));
    printRow(`Arm-5%  WK  +${g}%`, summarize(generateTrades(symbols, { mode, minGain: g, profile: wk, leverage: 3, breakdownPct: 5 })));
    printRow(`Arm-5% Wide +${g}%`, summarize(generateTrades(symbols, { mode, minGain: g, profile: wide, leverage: 3, breakdownPct: 5 })));
  }

  // 4) 5x check + exit/funding/top-trades breakdown on 24h OR 48h >= +80% (Smart Tight & Smart Wide)
  const r80w3 = summarize(generateTrades(symbols, { mode: '24_OR_48', minGain: 80, profile: wide, leverage: 3 }));
  const r80w5 = summarize(generateTrades(symbols, { mode: '24_OR_48', minGain: 80, profile: wide, leverage: 5 }));
  const r80t3 = summarize(generateTrades(symbols, { mode: '24_OR_48', minGain: 80, profile: tight, leverage: 3 }));
  const r80t5 = summarize(generateTrades(symbols, { mode: '24_OR_48', minGain: 80, profile: tight, leverage: 5 }));

  console.log(`\n\n=== 5× LEVERAGE CHECK & DRAG BREAKDOWN (24h OR 48h >= +80%) ===`);
  console.log(`  Smart Tight 3×: n=${r80t3.n} PF:${r80t3.pf.toFixed(2)} Net:${fU(r80t3.net)} DD:${r80t3.dd.toFixed(1)}% Liq:${r80t3.liqs} | Fund:${fU(r80t3.fundUsd)} Fee:-$${r80t3.feeUsd.toFixed(0)}`);
  console.log(`  Smart Tight 5×: n=${r80t5.n} PF:${r80t5.pf.toFixed(2)} Net:${fU(r80t5.net)} DD:${r80t5.dd.toFixed(1)}% Liq:${r80t5.liqs} | Fund:${fU(r80t5.fundUsd)} Fee:-$${r80t5.feeUsd.toFixed(0)}`);
  console.log(`  Smart Wide  3×: n=${r80w3.n} PF:${r80w3.pf.toFixed(2)} Net:${fU(r80w3.net)} DD:${r80w3.dd.toFixed(1)}% Liq:${r80w3.liqs} | Fund:${fU(r80w3.fundUsd)} Fee:-$${r80w3.feeUsd.toFixed(0)}`);
  console.log(`  Smart Wide  5×: n=${r80w5.n} PF:${r80w5.pf.toFixed(2)} Net:${fU(r80w5.net)} DD:${r80w5.dd.toFixed(1)}% Liq:${r80w5.liqs} | Fund:${fU(r80w5.fundUsd)} Fee:-$${r80w5.feeUsd.toFixed(0)}`);

  const exMap = {};
  for (const t of r80w3.taken) exMap[t.exitReason] = (exMap[t.exitReason] || 0) + 1;
  console.log(`  Smart Wide 3× exits: ${Object.entries(exMap).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' ')}`);

  // Sample trades (top 5 winners & worst 5 losers on Smart Wide 3x)
  const byPnl = [...r80w3.taken].sort((a, b) => b.pnlUsd - a.pnlUsd);
  console.log('\n  Top 5 Winners (Smart Wide 3×, 24h|48h >= +80%):');
  for (const t of byPnl.slice(0, 5)) {
    console.log(`    ${t.sym.padEnd(14)} ${new Date(t.entryTs).toISOString().slice(0, 10)} | OB:${t.entryOb.toFixed(0)} g24:+${t.entryGain24.toFixed(0)}% g48:+${t.entryGain48.toFixed(0)}% | Fund:${fU(t.fundUsd)} | Net:${fU(t.pnlUsd)} (${t.exitReason})`);
  }
  console.log('  Top 5 Losers (Smart Wide 3×, 24h|48h >= +80%):');
  for (const t of byPnl.slice(-5).reverse()) {
    console.log(`    ${t.sym.padEnd(14)} ${new Date(t.entryTs).toISOString().slice(0, 10)} | OB:${t.entryOb.toFixed(0)} g24:+${t.entryGain24.toFixed(0)}% g48:+${t.entryGain48.toFixed(0)}% | Fund:${fU(t.fundUsd)} | Net:${fU(t.pnlUsd)} (${t.exitReason})`);
  }

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
