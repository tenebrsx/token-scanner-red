/**
 * Exact Short-Entry Backtest on `NEAR_EXHAUSTION` (12 Months: H2 2025 + H1 2026)
 * Tests shorting IMMEDIATELY on `NEAR_EXHAUSTION` across multiple SL/TP combos
 * and sub-filters, plus compares against waiting for `FLIP_SHORT` / `STRONG_SHORT`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';

const HOUR_MS = 3_600_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const FR = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };

function getLatestFunding(arr, ts) {
  let latest = null;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i].time <= ts) latest = arr[i];
    else break;
  }
  return latest ? latest.rate : 0;
}
function candleCvdProxy(candles, lookback = 12) {
  const sl = candles.slice(-lookback);
  let buy = 0, sell = 0;
  for (const c of sl) {
    const r = Math.max(c.high - c.low, 1e-9);
    const share = Math.min(1, Math.max(0, (c.close - c.low) / r));
    buy += c.volume * share;
    sell += c.volume * (1 - share);
  }
  const tot = buy + sell;
  return tot > 0 ? Number((((buy - sell) / tot) * 100).toFixed(1)) : 0;
}

function simShort(k15, idx, fArr, slPct, tp1Pct, tp2Pct, maxBars = 96) {
  const entryRaw = k15[idx + 1]?.[1] || k15[idx][4];
  const entry = entryRaw * (1 - FR.entrySlip / 100); // short sells lower
  let sl = entry * (1 + slPct / 100);
  const tp1 = entry * (1 - tp1Pct / 100);
  const tp2 = entry * (1 - tp2Pct / 100);
  let tp1Done = false;
  let exitP = null, reason = 'TIME_EXIT';
  const end = Math.min(k15.length - 1, idx + 1 + maxBars);

  for (let j = idx + 1; j <= end; j++) {
    const b = k15[j];
    // Conservative: check SL before TP
    if (b[2] >= sl) {
      exitP = Math.max(sl, b[1]) * (1 + FR.stopSlip / 100);
      reason = tp1Done ? 'BE_STOP' : 'HARD_SL';
      break;
    }
    if (b[3] <= tp2) {
      exitP = tp2;
      reason = 'TP2_HIT';
      break;
    }
    if (!tp1Done && b[3] <= tp1) {
      tp1Done = true;
      sl = entry;
    }
  }
  if (exitP === null) exitP = k15[end][4] * (1 + FR.entrySlip / 100);
  const gross = tp1Done
    ? ((entry - tp1) / entry) * 100 * 0.5 + ((entry - exitP) / entry) * 100 * 0.5
    : ((entry - exitP) / entry) * 100;
  // Rough short funding over holding period (use latest funding * intervals ~bars/32)
  const frate = getLatestFunding(fArr, k15[idx][0]) * 100;
  const net = gross + frate * (maxBars / 32) * 0.5 - FR.feeRt;
  return { net, reason };
}

async function collect(vaultDir, rosterFile, metricsDir, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const events = [];
  const allSyms = new Set();
  for (const m of months) for (const s of roster.monthSymbols[m] || []) allSyms.add(s);

  for (const sym of allSyms) {
    if (sym === 'BTCUSDT') continue;
    let k15, fund, metrics;
    try {
      k15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m', `${sym}.json`), 'utf8'));
      fund = JSON.parse(await fs.readFile(path.join(vaultDir, 'funding', `${sym}.json`), 'utf8'));
      metrics = JSON.parse(await fs.readFile(path.join(vaultDir, metricsDir, `${sym}.json`), 'utf8'));
    } catch { continue; }
    if (k15.length < 200) continue;

    const cObjs = k15.map((b) => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }));
    const lastByState = { NEAR_EXHAUSTION: 0, FLIP_SHORT: 0, STRONG_SHORT: 0 };

    for (let i = 96; i < k15.length - 98; i++) {
      const b = k15[i], ts = b[0];
      const top18 = roster.rosterByTime[ts];
      if (!top18 || !top18.includes(sym)) continue;
      if (ts < lastByState.NEAR_EXHAUSTION && ts < lastByState.FLIP_SHORT && ts < lastByState.STRONG_SHORT) continue;

      const price = b[4];
      const change24hPct = ((price - k15[i - 95][4]) / k15[i - 95][4]) * 100;
      const candles = cObjs.slice(i - 59, i + 1);
      const prev1h = Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS;
      const oiUsd = metrics.oi1h?.[prev1h] || 0;
      const oi1hAgo = metrics.oi1h?.[prev1h - HOUR_MS] || oiUsd;
      const oi4hAgo = metrics.oi1h?.[prev1h - 4 * HOUR_MS] || oiUsd;
      const oiChangePct = oiUsd > 0 && oi1hAgo > 0 ? ((oiUsd - oi1hAgo) / oi1hAgo) * 100 : 0;
      const oiDivergenceBearish = oiUsd > 0 && oi4hAgo > 0 && price > k15[i - 16][2] && oiUsd < oi4hAgo * 0.98;
      const retailPct = metrics.retail1h?.[prev1h] ?? 50;
      const whale = metrics.whale1h?.[prev1h] ?? 1.0;
      const fundingRate = getLatestFunding(fund, ts);
      const perpCvd = candleCvdProxy(candles, 12);
      const spotCvd = Number((perpCvd * 0.72).toFixed(1));
      const btc24 = roster.btcChange24hByTime[ts] ?? 0;

      const ev = evaluateToken({
        symbol: sym, exchange: 'VAULT', price, change24hPct, quoteVolume24h: 50_000_000,
        candles, fundingRate, oiUsd, oiChangePct, oiDivergenceBearish,
        topTraderLongShortRatio: whale, retailLongRatioPct: retailPct,
        spotCvdSlope: spotCvd, perpCvdSlope: perpCvd, hasOnChainData: false,
        btcRelativeStrengthPct: change24hPct - btc24,
        pumpAgeLegs: change24hPct > 60 ? 3 : change24hPct > 25 ? 2 : 1
      });

      const code = ev.state.code;
      if ((code === 'NEAR_EXHAUSTION' || code === 'FLIP_SHORT' || code === 'STRONG_SHORT') && ts >= lastByState[code]) {
        lastByState[code] = ts + COOLDOWN_MS;
        events.push({
          code, sym, ts, score: ev.convictionScore, change24hPct,
          fundingPct: fundingRate * 100, retailPct,
          oiDiv: oiDivergenceBearish,
          shortCover: ev.quadrant.code === 'SHORT_COVERING',
          wickAbs: ev.metrics.structure.upperWickAbsorption,
          t5_8: simShort(k15, i, fund, 5, 8, 18, 96),
          t8_8: simShort(k15, i, fund, 8, 8, 18, 96),
          t10_8: simShort(k15, i, fund, 10, 8, 20, 96),
          t12_10: simShort(k15, i, fund, 12, 10, 22, 96)
        });
      }
    }
  }
  return events;
}

function row(label, evts, key) {
  if (!evts.length) return console.log(`  ${label.padEnd(40)} | n=   0`);
  const trades = evts.map((e) => e[key]);
  const w = trades.filter((t) => t.net > 0);
  const l = trades.filter((t) => t.net <= 0);
  const gw = w.reduce((s, t) => s + t.net, 0);
  const gl = Math.abs(l.reduce((s, t) => s + t.net, 0));
  const avg = trades.reduce((s, t) => s + t.net, 0) / trades.length;
  const sum = trades.reduce((s, t) => s + t.net, 0);
  const pf = gl > 0 ? gw / gl : 99;
  console.log(`  ${label.padEnd(40)} | n=${String(trades.length).padStart(4)} | WR ${(w.length / trades.length * 100).toFixed(1).padStart(5)}% | avg ${avg >= 0 ? '+' : ''}${avg.toFixed(2)}% | PF ${pf.toFixed(2)} | sum ${sum >= 0 ? '+' : ''}${sum.toFixed(0)}%`);
}

async function main() {
  const t0 = Date.now();
  const h2 = await collect('/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await collect('/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  const all = [...h2, ...h1];
  const ne = all.filter((e) => e.code === 'NEAR_EXHAUSTION');
  const fsEv = all.filter((e) => e.code === 'FLIP_SHORT');
  const ssEv = all.filter((e) => e.code === 'STRONG_SHORT');

  console.log(`\n=== SHORT-ENTRY BACKTEST: NEAR_EXHAUSTION vs FLIP_SHORT vs STRONG_SHORT (12 Months, ${((Date.now()-t0)/1000).toFixed(1)}s) ===\n`);
  console.log('--- SHORT IMMEDIATELY ON NEAR_EXHAUSTION (24h max hold, REAL friction) ---');
  row('SL+5% / TP-8%/-18%', ne, 't5_8');
  row('SL+8% / TP-8%/-18%', ne, 't8_8');
  row('SL+10% / TP-8%/-20%', ne, 't10_8');
  row('SL+12% / TP-10%/-22%', ne, 't12_10');

  console.log('\n--- NEAR_EXHAUSTION SUB-FILTERS (SL+8% / TP-8%/-18%) ---');
  row('Score >= 75', ne.filter(e => e.score >= 75), 't8_8');
  row('24h >= +35% pump', ne.filter(e => e.change24hPct >= 35), 't8_8');
  row('SHORT_COVERING quadrant', ne.filter(e => e.shortCover), 't8_8');
  row('OI divergence (hollow top)', ne.filter(e => e.oiDiv), 't8_8');
  row('OI div + pos funding (>0%)', ne.filter(e => e.oiDiv && e.fundingPct > 0), 't8_8');
  row('Retail longs crowded (>=65%)', ne.filter(e => e.retailPct >= 65), 't8_8');
  row('Funding < 0% (squeeze risk)', ne.filter(e => e.fundingPct < 0), 't8_8');

  console.log('\n--- COMPARE: WAITING FOR STRUCTURAL CONFIRMATION (SL+8% / TP-8%/-18%) ---');
  row('FLIP_SHORT (confirmed SFP/CHoCH)', fsEv, 't8_8');
  row('STRONG_SHORT (LVN breakdown)', ssEv, 't8_8');
  row('NEAR_EXHAUSTION (blind, no confirm)', ne, 't8_8');

  console.log('\n--- H2 2025 vs H1 2026 SPLIT (SL+8% / TP-8%/-18%) ---');
  row('H2 2025 · NEAR_EXHAUSTION', h2.filter(e => e.code === 'NEAR_EXHAUSTION'), 't8_8');
  row('H1 2026 · NEAR_EXHAUSTION', h1.filter(e => e.code === 'NEAR_EXHAUSTION'), 't8_8');
  row('H2 2025 · NEAR_EXH + 24h>=35%', h2.filter(e => e.code === 'NEAR_EXHAUSTION' && e.change24hPct >= 35), 't8_8');
  row('H1 2026 · NEAR_EXH + 24h>=35%', h1.filter(e => e.code === 'NEAR_EXHAUSTION' && e.change24hPct >= 35), 't8_8');
  row('H2 2025 · FLIP_SHORT', h2.filter(e => e.code === 'FLIP_SHORT'), 't8_8');
  row('H1 2026 · FLIP_SHORT', h1.filter(e => e.code === 'FLIP_SHORT'), 't8_8');
}

main().catch((e) => { console.error(e); process.exit(1); });
