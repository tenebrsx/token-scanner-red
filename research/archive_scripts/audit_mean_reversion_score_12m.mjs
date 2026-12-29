/**
 * 12-Month Historical Audit of the Live `computeMeanReversionScore()`
 *
 * Imports the exact live `evaluateToken()` and `computeMeanReversionScore()`
 * across H2 2025 + H1 2026 (Top-18 rotating roster, 12h per-coin cooldown per bucket).
 * Checks:
 *   1. Monotonicity across Calm (0-39), Watch (40-59), Near short (60-79), Trigger ready (80-100)
 *   2. Exact short trade PnL (SL+8% / TP-8%/-18%, 24h max hold, REAL friction)
 *   3. Whether `SQUEEZE_VETO` actually protected shorts from getting blown up
 *   4. H2 2025 vs H1 2026 consistency split
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeMeanReversionScore } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/meanReversion.js';

const HOUR_MS = 3_600_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const FR = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };

function avg(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }
function med(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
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

function measureShortAndForward(k15, idx, fArr) {
  const p = k15[idx][4];
  const entry = (k15[idx + 1]?.[1] || p) * (1 - FR.entrySlip / 100);
  const end = Math.min(k15.length - 1, idx + 96); // 24h
  const retAt = (bars) => ((k15[Math.min(k15.length - 1, idx + bars)][4] - p) / p) * 100;

  let sl = entry * 1.08;
  const tp1 = entry * 0.92;
  const tp2 = entry * 0.82;
  let tp1Done = false, exitP = null;
  let race5 = 'NONE', race8 = 'NONE';
  let maxUp24 = 0, maxDrop24 = 0;

  for (let j = idx + 1; j <= end; j++) {
    const b = k15[j];
    const upPct = ((b[2] - p) / p) * 100;
    const dnPct = ((b[3] - p) / p) * 100;
    if (upPct > maxUp24) maxUp24 = upPct;
    if (dnPct < maxDrop24) maxDrop24 = dnPct;
    if (race5 === 'NONE') {
      if (upPct >= 5) race5 = 'UP';
      else if (dnPct <= -5) race5 = 'DN';
    }
    if (race8 === 'NONE') {
      if (upPct >= 8) race8 = 'UP';
      else if (dnPct <= -8) race8 = 'DN';
    }
    if (exitP === null) {
      if (b[2] >= sl) { exitP = Math.max(sl, b[1]) * (1 + FR.stopSlip / 100); }
      else if (b[3] <= tp2) { exitP = tp2; }
      else if (!tp1Done && b[3] <= tp1) { tp1Done = true; sl = entry; }
    }
  }
  if (exitP === null) exitP = k15[end][4] * (1 + FR.entrySlip / 100);
  const gross = tp1Done
    ? ((entry - tp1) / entry) * 100 * 0.5 + ((entry - exitP) / entry) * 100 * 0.5
    : ((entry - exitP) / entry) * 100;
  const fPct = getLatestFunding(fArr, k15[idx][0]) * 100 * 1.5;
  const shortNet = gross + fPct - FR.feeRt;
  return { r4h: retAt(16), r8h: retAt(32), r24h: retAt(96), maxUp24, maxDrop24, race5, race8, shortNet };
}

async function scanVault(name, vaultDir, rosterFile, metricsDir, months) {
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
    const lastByBucket = new Map();

    // Step by 4 bars (1h) for speed + clean non-overlapping sampling of Calm/Watch/Near/Trigger
    for (let i = 96; i < k15.length - 98; i += 2) {
      const b = k15[i], ts = b[0];
      const top18 = roster.rosterByTime[ts];
      if (!top18 || !top18.includes(sym)) continue;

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
      ev.metrics.retailLongRatioPct = retailPct;
      ev.metrics.topTraderLongShortRatio = whale;

      const mr = computeMeanReversionScore(ev);
      let bucket = mr.squeezeVeto ? 'VETO'
        : mr.rawScore >= 80 ? '80-100'
        : mr.rawScore >= 60 ? '60-79'
        : mr.rawScore >= 40 ? '40-59'
        : '0-39';

      if (ts < (lastByBucket.get(bucket) || 0)) continue;
      lastByBucket.set(bucket, ts + COOLDOWN_MS);

      events.push({
        vault: name, sym, bucket, score: mr.score, rawScore: mr.rawScore,
        squeezeVeto: mr.squeezeVeto, stateCode: ev.state.code,
        ...measureShortAndForward(k15, i, fund)
      });
    }
  }
  return events;
}

function row(label, evts) {
  if (!evts.length) return console.log(`  ${label.padEnd(32)} | n=    0`);
  const lower24 = (evts.filter((e) => e.r24h < 0).length / evts.length) * 100;
  const r5d = evts.filter((e) => e.race5 !== 'NONE');
  const r5w = r5d.length ? (r5d.filter((e) => e.race5 === 'DN').length / r5d.length) * 100 : 0;
  const r8d = evts.filter((e) => e.race8 !== 'NONE');
  const r8w = r8d.length ? (r8d.filter((e) => e.race8 === 'DN').length / r8d.length) * 100 : 0;
  const w = evts.filter((e) => e.shortNet > 0);
  const l = evts.filter((e) => e.shortNet <= 0);
  const gw = w.reduce((s, e) => s + e.shortNet, 0);
  const gl = Math.abs(l.reduce((s, e) => s + e.shortNet, 0));
  const pf = gl > 0 ? gw / gl : 99;
  const avgS = avg(evts.map((e) => e.shortNet));
  const rip10 = (evts.filter((e) => e.maxUp24 >= 10).length / evts.length) * 100;
  console.log(
    `  ${label.padEnd(32)} | n=${String(evts.length).padStart(5)} | <0% 24h:${lower24.toFixed(1).padStart(5)}% | med24:${med(evts.map(e=>e.r24h))>=0?'+':''}${med(evts.map(e=>e.r24h)).toFixed(2)}% | -5v+5:${r5w.toFixed(1)}% | -8v+8:${r8w.toFixed(1)}% | rip>=10:${rip10.toFixed(1)}% | shortPF:${pf.toFixed(2)} (${avgS>=0?'+':''}${avgS.toFixed(2)}%)`
  );
}

async function main() {
  const t0 = Date.now();
  const h2 = await scanVault('H2_2025', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await scanVault('H1_2026', '/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  const all = [...h2, ...h1];

  console.log(`\n=== MEAN REVERSION SCORE — 12-MONTH HISTORICAL AUDIT (${((Date.now()-t0)/1000).toFixed(1)}s) ===`);
  console.log('Total sampled events (12h CD per coin per bucket):', all.length, `(H2 2025: ${h2.length} | H1 2026: ${h1.length})\n`);

  console.log('--- ALL 12 MONTHS BY SCORE BUCKET ---');
  row('0-39  Calm', all.filter((e) => e.bucket === '0-39'));
  row('40-59 Watch', all.filter((e) => e.bucket === '40-59'));
  row('60-79 Near short', all.filter((e) => e.bucket === '60-79'));
  row('80-100 Trigger ready', all.filter((e) => e.bucket === '80-100'));
  row('SQUEEZE_VETO (capped <=55)', all.filter((e) => e.bucket === 'VETO'));
  row('  └ VETO w/ rawScore >= 60', all.filter((e) => e.bucket === 'VETO' && e.rawScore >= 60));

  console.log('\n--- FINER THRESHOLDS (non-vetoed) ---');
  row('Score >= 50', all.filter((e) => !e.squeezeVeto && e.rawScore >= 50));
  row('Score >= 60', all.filter((e) => !e.squeezeVeto && e.rawScore >= 60));
  row('Score >= 65', all.filter((e) => !e.squeezeVeto && e.rawScore >= 65));
  row('Score >= 70', all.filter((e) => !e.squeezeVeto && e.rawScore >= 70));
  row('Score >= 75', all.filter((e) => !e.squeezeVeto && e.rawScore >= 75));
  row('Score >= 80', all.filter((e) => !e.squeezeVeto && e.rawScore >= 80));

  console.log('\n--- H2 2025 vs H1 2026 SPLIT ---');
  row('H2 2025 · 0-39 Calm', h2.filter((e) => e.bucket === '0-39'));
  row('H2 2025 · 40-59 Watch', h2.filter((e) => e.bucket === '40-59'));
  row('H2 2025 · 60-79 Near short', h2.filter((e) => e.bucket === '60-79'));
  row('H2 2025 · 80-100 Trigger', h2.filter((e) => e.bucket === '80-100'));
  row('H2 2025 · VETO (raw>=60)', h2.filter((e) => e.bucket === 'VETO' && e.rawScore >= 60));
  row('H1 2026 · 0-39 Calm', h1.filter((e) => e.bucket === '0-39'));
  row('H1 2026 · 40-59 Watch', h1.filter((e) => e.bucket === '40-59'));
  row('H1 2026 · 60-79 Near short', h1.filter((e) => e.bucket === '60-79'));
  row('H1 2026 · 80-100 Trigger', h1.filter((e) => e.bucket === '80-100'));
  row('H1 2026 · VETO (raw>=60)', h1.filter((e) => e.bucket === 'VETO' && e.rawScore >= 60));
}

main().catch((e) => { console.error(e); process.exit(1); });
