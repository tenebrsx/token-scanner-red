/**
 * Computes exact median (and p25-p75 IQR + mean) Krutons indicator measurements
 * for Winners vs Losers vs Non-Liq Losers vs Liquidations on the exact full-year 2026
 * pure Krutons Mean Reversion Short backtest (`overboughtMR >= 80` -> `< 25`, NO TP/SL,
 * $100/trade, $10,000 start, 3x and 5x isolated, + scanner active-movers roster 3x).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';

const HOUR_MS = 3_600_000;
const START_EQUITY = 10_000;
const MARGIN_PER_TRADE = 100;
const FEE_RT_PCT = 0.10;
const SLIP_PCT = 0.05;
const MAINT_PCT = 0.5;

const YEAR_2026_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];

function build1hBars(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, qv = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, quoteVol: qv });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; qv = b[6] || 0;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0; qv += b[6] || 0;
    }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, quoteVol: qv });
  return out;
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

function sumFundingBetween(arr, startTs, endTs) {
  let sum = 0;
  let lo = 0, hi = arr.length - 1, first = arr.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time >= startTs) { first = mid; hi = mid - 1; }
    else lo = mid + 1;
  }
  for (let i = first; i < arr.length && arr[i].time <= endTs; i++) {
    sum += arr[i].rate;
  }
  return sum;
}

async function loadStitchedUniverse(vaultDirs) {
  const symK15 = new Map();
  const symFund = new Map();
  const symRosterTs = new Map();

  for (const dir of vaultDirs) {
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

    const files = await fs.readdir(dir);
    const rf = files.find((x) => x.startsWith('roster') && x.endsWith('.json'));
    if (rf) {
      try {
        const r = JSON.parse(await fs.readFile(path.join(dir, rf), 'utf8'));
        for (const [tsStr, list] of Object.entries(r.rosterByTime || {})) {
          const hh = Math.floor(Number(tsStr) / HOUR_MS) * HOUR_MS;
          if (!symRosterTs.has(hh)) symRosterTs.set(hh, new Set());
          const s = symRosterTs.get(hh);
          for (const sy of list) s.add(sy);
        }
      } catch {}
    }
  }

  const out = [];
  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const hBars = build1hBars(k15);
    if (hBars.length < 60) continue;
    const fund = symFund.has(sym)
      ? [...symFund.get(sym).values()].sort((a, b) => a.time - b.time)
      : [];
    out.push({ sym, hBars, fund });
  }
  return { symbols: out, rosterByHour: symRosterTs };
}

function precomputeKrutons(universe) {
  for (const symObj of universe.symbols) {
    const hBars = symObj.hBars;
    const len = hBars.length;
    const obArr = new Float64Array(len);
    const osArr = new Float64Array(len);
    const volArr = new Float64Array(len);
    const volRatioArr = new Float64Array(len);
    const volRegArr = new Float64Array(len);
    const atrArr = new Float64Array(len);
    const momArr = new Float64Array(len);
    const slopeArr = new Float64Array(len);
    const rsiArr = new Float64Array(len);
    const zArr = new Float64Array(len);
    const regLblArr = new Array(len);
    const readyArr = new Uint8Array(len);

    for (let i = 26; i < len; i++) {
      const start = Math.max(0, i - 210);
      const kr = computeKrutonsMetrics(hBars.slice(start, i + 1), { isHourly: true });
      if (!kr.ready) continue;
      readyArr[i] = 1;
      obArr[i] = kr.overboughtMR;
      osArr[i] = kr.oversoldMR;
      volArr[i] = kr.volScore;
      volRatioArr[i] = kr.volRatio;
      volRegArr[i] = kr.volRegime;
      atrArr[i] = kr.atrPct;
      momArr[i] = kr.momScore;
      slopeArr[i] = kr.trendSlopePct;
      rsiArr[i] = kr.rsi1h;
      zArr[i] = kr.zScore1h;
      regLblArr[i] = kr.regimeLabel;
    }

    symObj.kr = { obArr, osArr, volArr, volRatioArr, volRegArr, atrArr, momArr, slopeArr, rsiArr, zArr, regLblArr, readyArr };
  }
}

function generateTrades(universe, { startMs, endMs, entryThr = 80, exitThr = 25, leverage = 3, useLiq = true, rosterOnly = false }) {
  const trades = [];
  const liqMovePct = (100 / leverage) - MAINT_PCT;
  const notional = MARGIN_PER_TRADE * leverage;

  for (const { sym, hBars, fund, kr } of universe.symbols) {
    const len = hBars.length;
    const { obArr, osArr, volArr, volRatioArr, volRegArr, atrArr, momArr, slopeArr, rsiArr, zArr, regLblArr, readyArr } = kr;

    let inPos = false;
    let pos = null;

    for (let i = 27; i < len - 1; i++) {
      const b = hBars[i];
      const nextB = hBars[i + 1];

      if (inPos) {
        const advHighPct = ((b.high - pos.entryPrice) / pos.entryPrice) * 100;
        const favLowPct = ((pos.entryPrice - b.low) / pos.entryPrice) * 100;
        if (advHighPct > pos.maePct) pos.maePct = advHighPct;
        if (favLowPct > pos.mfePct) pos.mfePct = favLowPct;

        if (useLiq && advHighPct >= liqMovePct) {
          const fundFrac = sumFundingBetween(fund, pos.entryTs, b.time + HOUR_MS);
          trades.push({
            sym, exitReason: 'LIQ', pnlUsd: -MARGIN_PER_TRADE,
            holdH: (b.time - pos.entryTs) / HOUR_MS,
            ...pos.metrics,
            exitOb: obArr[i], exitRsi: rsiArr[i], exitZ: zArr[i],
            exitVol: volArr[i], exitMom: momArr[i], exitVolReg: volRegArr[i], exitAtr: atrArr[i],
            maePct: pos.maePct, mfePct: pos.mfePct,
            entryTs: pos.entryTs, exitTs: b.time
          });
          inPos = false; pos = null;
          continue;
        }

        if (readyArr[i] && obArr[i] < exitThr) {
          const exitPrice = nextB.open * (1 + SLIP_PCT / 100);
          const grossPricePct = ((pos.entryPrice - exitPrice) / pos.entryPrice) * 100;
          const priceUsd = notional * (grossPricePct / 100);
          const fundUsd = notional * sumFundingBetween(fund, pos.entryTs, nextB.time);
          const feeUsd = notional * (FEE_RT_PCT / 100);
          const pnlUsd = priceUsd + fundUsd - feeUsd;
          trades.push({
            sym, exitReason: `MR<${exitThr}`, pnlUsd,
            holdH: (nextB.time - pos.entryTs) / HOUR_MS,
            ...pos.metrics,
            exitOb: obArr[i], exitRsi: rsiArr[i], exitZ: zArr[i],
            exitVol: volArr[i], exitMom: momArr[i], exitVolReg: volRegArr[i], exitAtr: atrArr[i],
            maePct: pos.maePct, mfePct: pos.mfePct,
            entryTs: pos.entryTs, exitTs: nextB.time
          });
          inPos = false; pos = null;
        }
        continue;
      }

      if (b.time < startMs || b.time >= endMs) continue;
      if (!readyArr[i] || !readyArr[i - 1]) continue;
      if (rosterOnly && !universe.rosterByHour.get(b.time)?.has(sym)) continue;
      if (obArr[i] >= entryThr && obArr[i - 1] < entryThr) {
        const entryPrice = nextB.open * (1 - SLIP_PCT / 100);
        const ref24 = i >= 24 ? hBars[i - 24].close : hBars[0].close;
        const entryChg24 = ref24 > 0 ? ((b.close - ref24) / ref24) * 100 : 0;
        const entryFundPct = getLatestFunding(fund, b.time) * 100;
        inPos = true;
        pos = {
          entryTs: nextB.time,
          entryPrice,
          maePct: 0,
          mfePct: 0,
          metrics: {
            entryOb: obArr[i],
            entryOs: osArr[i],
            entryZ: zArr[i],
            entryRsi: rsiArr[i],
            entryVol: volArr[i],
            entryVolRatio: volRatioArr[i],
            entryVolReg: volRegArr[i],
            entryAtr: atrArr[i],
            entryMom: momArr[i],
            entrySlope: slopeArr[i],
            entryFundPct,
            entryChg24,
            entryRegime: regLblArr[i] || 'unknown'
          }
        };
      }
    }

    if (inPos && pos) {
      const lastB = hBars.at(-1);
      const exitPrice = lastB.close * (1 + SLIP_PCT / 100);
      const grossPricePct = ((pos.entryPrice - exitPrice) / pos.entryPrice) * 100;
      const priceUsd = notional * (grossPricePct / 100);
      const fundUsd = notional * sumFundingBetween(fund, pos.entryTs, lastB.time);
      const feeUsd = notional * (FEE_RT_PCT / 100);
      const pnlUsd = priceUsd + fundUsd - feeUsd;
      trades.push({
        sym, exitReason: 'OPEN_EOP', pnlUsd,
        holdH: (lastB.time - pos.entryTs) / HOUR_MS,
        ...pos.metrics,
        exitOb: obArr[len - 1], exitRsi: rsiArr[len - 1], exitZ: zArr[len - 1],
        exitVol: volArr[len - 1], exitMom: momArr[len - 1], exitVolReg: volRegArr[len - 1], exitAtr: atrArr[len - 1],
        maePct: pos.maePct, mfePct: pos.mfePct,
        entryTs: pos.entryTs, exitTs: lastB.time
      });
    }
  }
  return trades;
}

function simulatePortfolio(trades) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = START_EQUITY;
  const open = [], taken = [];
  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnlUsd;
        open.splice(i, 1);
      }
    }
    const avail = eq - open.length * MARGIN_PER_TRADE;
    if (avail < MARGIN_PER_TRADE) continue;
    open.push(t);
    taken.push(t);
  }
  for (const o of open) eq += o.pnlUsd;
  return { endEq: eq, taken };
}

function quantile(sorted, q) {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function stats(arr, key) {
  const vals = arr.map((t) => t[key]).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!vals.length) return { med: NaN, p25: NaN, p75: NaN, mean: NaN };
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
  return { med: quantile(vals, 0.5), p25: quantile(vals, 0.25), p75: quantile(vals, 0.75), mean };
}

const FIELDS = [
  ['entryOb',       'overboughtMR (entry)', 1],
  ['entryOs',       'oversoldMR (entry)',   1],
  ['entryZ',        'zScore1h (entry)',     2],
  ['entryRsi',      'rsi1h (entry)',        1],
  ['entryVol',      'volScore (entry)',     1],
  ['entryVolRatio', 'volRatio x (entry)',   2],
  ['entryVolReg',   'volRegime (entry)',    1],
  ['entryAtr',      'atrPct % (entry)',     2],
  ['entryMom',      'momScore (entry)',     1],
  ['entrySlope',    'trendSlope % (entry)', 2],
  ['entryFundPct',  'funding % (entry)',    4],
  ['entryChg24',    'chg24h % (entry)',     2],
  ['holdH',         'holdH (hours)',        1],
  ['maePct',        'MAE % (adverse high)', 2],
  ['mfePct',        'MFE % (fav low)',      2],
  ['exitOb',        'overboughtMR (exit)',  1],
  ['exitZ',         'zScore1h (exit)',      2],
  ['exitRsi',       'rsi1h (exit)',         1],
  ['exitVol',       'volScore (exit)',      1],
  ['exitVolReg',    'volRegime (exit)',     1],
  ['exitAtr',       'atrPct % (exit)',      2],
  ['exitMom',       'momScore (exit)',      1],
  ['pnlUsd',        'pnlUsd ($)',           2],
];

function fmt(v, d) {
  return Number.isFinite(v) ? v.toFixed(d) : 'n/a';
}

function printMedianTable(label, taken, endEq) {
  const wins = taken.filter((t) => t.pnlUsd > 0);
  const allL = taken.filter((t) => t.pnlUsd <= 0);
  const nonLiqL = allL.filter((t) => t.exitReason !== 'LIQ');
  const liqs = allL.filter((t) => t.exitReason === 'LIQ');

  console.log(`\n========================================================================================================`);
  console.log(`${label}`);
  console.log(`EndEq: $${endEq.toFixed(2)} | Total: ${taken.length} | Winners: ${wins.length} | All Losers: ${allL.length} (Non-Liq: ${nonLiqL.length}, Liq: ${liqs.length})`);
  console.log(`========================================================================================================`);
  console.log(
    `${'Metric'.padEnd(23)} | ${'WIN med (IQR)'.padEnd(21)} | ${'LOSE med (IQR)'.padEnd(21)} | ${'NonLiqL med'.padEnd(11)} | ${'LIQ med'.padEnd(11)} | ${'Δ(W-L)'.padStart(8)}`
  );
  console.log('-'.repeat(108));
  for (const [key, name, d] of FIELDS) {
    const sw = stats(wins, key);
    const sl = stats(allL, key);
    const sn = stats(nonLiqL, key);
    const sq = stats(liqs, key);
    const wStr = `${fmt(sw.med, d)} (${fmt(sw.p25, d)}..${fmt(sw.p75, d)})`;
    const lStr = `${fmt(sl.med, d)} (${fmt(sl.p25, d)}..${fmt(sl.p75, d)})`;
    const diff = Number.isFinite(sw.med) && Number.isFinite(sl.med) ? (sw.med - sl.med) : NaN;
    const dStr = Number.isFinite(diff) ? `${diff >= 0 ? '+' : ''}${diff.toFixed(d)}` : 'n/a';
    console.log(
      `${name.padEnd(23)} | ${wStr.padEnd(21)} | ${lStr.padEnd(21)} | ${fmt(sn.med, d).padStart(11)} | ${fmt(sq.med, d).padStart(11)} | ${dStr.padStart(8)}`
    );
  }

  // Also regime label breakdown
  console.log('\n  Regime Label Share at Entry:');
  const regs = [...new Set(taken.map((t) => t.entryRegime))].sort();
  for (const rg of regs) {
    const pw = wins.length ? (wins.filter((t) => t.entryRegime === rg).length / wins.length) * 100 : 0;
    const pl = allL.length ? (allL.filter((t) => t.entryRegime === rg).length / allL.length) * 100 : 0;
    const pq = liqs.length ? (liqs.filter((t) => t.entryRegime === rg).length / liqs.length) * 100 : 0;
    console.log(`    ${rg.padEnd(18)} | W:${pw.toFixed(1).padStart(5)}% | L:${pl.toFixed(1).padStart(5)}% | LIQ:${pq.toFixed(1).padStart(5)}%`);
  }

  // Means check for skewed variables
  console.log('\n  Means (Winners vs All Losers vs Liq) for reference:');
  for (const [key, name, d] of [['entryOb', 'overboughtMR', 1], ['entryVol', 'volScore', 1], ['entryVolRatio', 'volRatio', 2], ['entryVolReg', 'volRegime', 1], ['entryAtr', 'atrPct%', 2], ['entryMom', 'momScore', 1], ['entrySlope', 'trendSlope%', 2], ['entryFundPct', 'funding%', 4], ['entryChg24', 'chg24h%', 2], ['holdH', 'holdH', 1]]) {
    console.log(`    ${name.padEnd(14)} | W:${fmt(stats(wins, key).mean, d).padStart(8)} | L:${fmt(stats(allL, key).mean, d).padStart(8)} | LIQ:${fmt(stats(liqs, key).mean, d).padStart(8)}`);
  }
}

async function main() {
  const t0 = Date.now();
  const u26 = await loadStitchedUniverse(YEAR_2026_VAULTS);
  precomputeKrutons(u26);
  const start26 = Date.UTC(2026, 0, 1);
  const end26 = Date.UTC(2026, 11, 26, 18, 0, 0);
  console.log(`Loaded ${u26.symbols.length} symbols & precomputed Krutons metrics in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  const r3 = simulatePortfolio(generateTrades(u26, { startMs: start26, endMs: end26, leverage: 3, useLiq: true }));
  printMedianTable('FULL YEAR 2026 — 3× ISOLATED (Full Universe, MR>=80 -> <25, NO TP/SL)', r3.taken, r3.endEq);

  const r5 = simulatePortfolio(generateTrades(u26, { startMs: start26, endMs: end26, leverage: 5, useLiq: true }));
  printMedianTable('FULL YEAR 2026 — 5× ISOLATED (Full Universe, MR>=80 -> <25, NO TP/SL)', r5.taken, r5.endEq);

  const r3ros = simulatePortfolio(generateTrades(u26, { startMs: start26, endMs: end26, leverage: 3, useLiq: true, rosterOnly: true }));
  printMedianTable('FULL YEAR 2026 — 3× ISOLATED (Scanner Active-Movers Roster Only)', r3ros.taken, r3ros.endEq);

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
