/**
 * 12-Month Historical Audit of LIVE `NEAR_EXHAUSTION` Indicator
 *
 * Imports the exact live `evaluateToken()` from `src/engine/stateMachine.js`
 * and evaluates every completed 15m bar across H2 2025 + H1 2026 (12h per-coin CD).
 * Measures forward 1h/4h/8h/24h returns, -5%/+5% and -8%/+8% race win rates,
 * max drop vs max further pump (24h), and accuracy by sub-trigger.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';

const HOUR_MS = 3_600_000;
const COOLDOWN_MS = 12 * HOUR_MS;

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

function measureForward(k15, idx, entryPrice) {
  const retAt = (barsAhead) => {
    const j = Math.min(k15.length - 1, idx + barsAhead);
    return ((k15[j][4] - entryPrice) / entryPrice) * 100;
  };
  let maxDrop24 = 0, maxUp24 = 0;
  let race5 = 'NONE', race8 = 'NONE';
  const end = Math.min(k15.length - 1, idx + 96); // 24h = 96 x 15m bars
  for (let j = idx + 1; j <= end; j++) {
    const dropPct = ((k15[j][3] - entryPrice) / entryPrice) * 100; // negative
    const upPct = ((k15[j][2] - entryPrice) / entryPrice) * 100;   // positive
    if (dropPct < maxDrop24) maxDrop24 = dropPct;
    if (upPct > maxUp24) maxUp24 = upPct;
    if (race5 === 'NONE') {
      // Conservative: if both hit same bar, count UP (failed top) first
      if (upPct >= 5) race5 = 'UP_FIRST';
      else if (dropPct <= -5) race5 = 'DOWN_FIRST';
    }
    if (race8 === 'NONE') {
      if (upPct >= 8) race8 = 'UP_FIRST';
      else if (dropPct <= -8) race8 = 'DOWN_FIRST';
    }
  }
  return {
    r1h: retAt(4),
    r4h: retAt(16),
    r8h: retAt(32),
    r24h: retAt(96),
    maxDrop24,
    maxUp24,
    race5,
    race8
  };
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
    let nextOkTs = 0;

    for (let i = 96; i < k15.length - 97; i++) {
      const b = k15[i];
      const ts = b[0];
      if (ts < nextOkTs) continue;
      // Only scan tokens actively in Top-18 roster at this bar (matches live scanner!)
      const top18 = roster.rosterByTime[ts];
      if (!top18 || !top18.includes(sym)) continue;

      const price = b[4];
      const change24hPct = ((price - k15[i - 95][4]) / k15[i - 95][4]) * 100;
      // Fast pre-filter: NEAR_EXHAUSTION requires overextended (chg>=35% or zScore>=2.3)
      if (change24hPct < 5) continue;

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
        symbol: sym,
        exchange: 'VAULT',
        price,
        change24hPct,
        quoteVolume24h: 50_000_000,
        candles,
        fundingRate,
        oiUsd,
        oiChangePct,
        oiDivergenceBearish,
        topTraderLongShortRatio: whale,
        retailLongRatioPct: retailPct,
        spotCvdSlope: spotCvd,
        perpCvdSlope: perpCvd,
        hasOnChainData: false,
        btcRelativeStrengthPct: change24hPct - btc24,
        pumpAgeLegs: change24hPct > 60 ? 3 : change24hPct > 25 ? 2 : 1
      });

      if (ev.state.code === 'NEAR_EXHAUSTION') {
        nextOkTs = ts + COOLDOWN_MS;
        const fwd = measureForward(k15, i, price);
        events.push({
          vault: name,
          sym,
          ts,
          date: new Date(ts).toISOString().slice(0, 10),
          score: ev.convictionScore,
          change24hPct,
          zScore: ev.metrics.zScore,
          fundingPct: fundingRate * 100,
          retailPct,
          oiChangePct,
          oiDiv: oiDivergenceBearish,
          wickAbs: ev.metrics.structure.upperWickAbsorption,
          shortCover: ev.quadrant.code === 'SHORT_COVERING',
          highConv: ev.convictionScore >= 75,
          ...fwd
        });
      }
    }
  }
  return events;
}

function summarize(label, evts) {
  if (!evts.length) { console.log(`  ${label.padEnd(36)} | n=   0`); return; }
  const lower = (k) => (evts.filter((e) => e[k] < 0).length / evts.length) * 100;
  const r5Dec = evts.filter((e) => e.race5 !== 'NONE');
  const r5Win = r5Dec.length ? (r5Dec.filter((e) => e.race5 === 'DOWN_FIRST').length / r5Dec.length) * 100 : 0;
  const r8Dec = evts.filter((e) => e.race8 !== 'NONE');
  const r8Win = r8Dec.length ? (r8Dec.filter((e) => e.race8 === 'DOWN_FIRST').length / r8Dec.length) * 100 : 0;
  const ripped10 = (evts.filter((e) => e.maxUp24 >= 10).length / evts.length) * 100;
  const dropped5 = (evts.filter((e) => e.maxDrop24 <= -5).length / evts.length) * 100;
  console.log(
    `  ${label.padEnd(36)} | n=${String(evts.length).padStart(4)} | <0% 4h:${lower('r4h').toFixed(1)}% 8h:${lower('r8h').toFixed(1)}% 24h:${lower('r24h').toFixed(1)}% | med24h:${med(evts.map(e=>e.r24h))>=0?'+':''}${med(evts.map(e=>e.r24h)).toFixed(2)}% | -5v+5:${r5Win.toFixed(1)}% | -8v+8:${r8Win.toFixed(1)}% | rip>=10%:${ripped10.toFixed(1)}% | drop>=5%:${dropped5.toFixed(1)}%`
  );
}

async function main() {
  const t0 = Date.now();
  const h2 = await scanVault('H2_2025', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await scanVault('H1_2026', '/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  const all = [...h2, ...h1];

  console.log(`\n=== NEAR_EXHAUSTION 12-MONTH AUDIT (12h per-coin cooldown | completed in ${((Date.now()-t0)/1000).toFixed(1)}s) ===`);
  console.log(`Total distinct firings: ${all.length} (H2 2025: ${h2.length} | H1 2026: ${h1.length})\n`);

  console.log('--- OVERALL BY PERIOD ---');
  summarize('ALL 12 MONTHS', all);
  summarize('H2 2025 (6 mo)', h2);
  summarize('H1 2026 (6 mo)', h1);

  console.log('\n--- AVG / MEDIAN FORWARD RETURNS (ALL 12 MONTHS) ---');
  for (const [lbl, k] of [['1h', 'r1h'], ['4h', 'r4h'], ['8h', 'r8h'], ['24h', 'r24h'], ['24h Max Drop', 'maxDrop24'], ['24h Max Up', 'maxUp24']]) {
    console.log(`  ${lbl.padEnd(14)} | avg ${avg(all.map(e=>e[k]))>=0?'+':''}${avg(all.map(e=>e[k])).toFixed(2)}% | med ${med(all.map(e=>e[k]))>=0?'+':''}${med(all.map(e=>e[k])).toFixed(2)}%`);
  }

  console.log('\n--- BREAKDOWN BY SUB-TRIGGER (ALL 12 MONTHS) ---');
  summarize('Upper-wick absorption', all.filter((e) => e.wickAbs));
  summarize('OI divergence (hollow top)', all.filter((e) => e.oiDiv));
  summarize('SHORT_COVERING quadrant', all.filter((e) => e.shortCover));
  summarize('Extreme pump (24h >= +35%)', all.filter((e) => e.change24hPct >= 35));
  summarize('Stretched Z-Score (>= 2.3)', all.filter((e) => e.zScore >= 2.3));
  summarize('High conviction (score >= 75)', all.filter((e) => e.highConv));
  summarize('Retail longs crowded (>= 65%)', all.filter((e) => e.retailPct >= 65));
  summarize('Positive funding (> 0%)', all.filter((e) => e.fundingPct > 0));
  summarize('Negative funding (< 0%)', all.filter((e) => e.fundingPct < 0));
  summarize('Fund<0 + wickAbs (squeeze risk!)', all.filter((e) => e.fundingPct < 0 && e.wickAbs));
}

main().catch((e) => { console.error(e); process.exit(1); });
