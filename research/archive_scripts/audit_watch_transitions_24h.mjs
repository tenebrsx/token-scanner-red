/**
 * 24-Hour Lifecycle Audit After Entering `WATCH` (40-59)
 * Measures across 12 months (H2 2025 + H1 2026):
 *   1. Median time to first -2% / -5% / -8% drop vs +2% / +5% / +8% pump (and head-to-head race)
 *   2. Exact state transitions out of WATCH within 24h: back to CALM, SQUEEZE_VETO, NEAR_SHORT, TRIGGER_READY
 *   3. First transition distribution (what happens NEXT after WATCH?)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeMeanReversionScore } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/meanReversion.js';

const HOUR_MS = 3_600_000;
const COOLDOWN_MS = 12 * HOUR_MS;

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
function med(a) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function fmtMins(mins) {
  if (mins === null) return 'n/a';
  if (mins < 60) return `${Math.round(mins)}m`;
  return `${(mins / 60).toFixed(2)}h (${Math.round(mins)}m)`;
}

async function scan(vaultDir, rosterFile, metricsDir, months) {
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

    const evalAt = (idx) => {
      const curB = k15[idx], curTs = curB[0], p = curB[4];
      const chg24 = ((p - k15[idx - 95][4]) / k15[idx - 95][4]) * 100;
      const candles = cObjs.slice(idx - 59, idx + 1);
      const p1h = Math.floor(curTs / HOUR_MS) * HOUR_MS - HOUR_MS;
      const oi = metrics.oi1h?.[p1h] || 0;
      const oi1 = metrics.oi1h?.[p1h - HOUR_MS] || oi;
      const oi4 = metrics.oi1h?.[p1h - 4 * HOUR_MS] || oi;
      const oiChg = oi > 0 && oi1 > 0 ? ((oi - oi1) / oi1) * 100 : 0;
      const oiDiv = oi > 0 && oi4 > 0 && p > k15[idx - 16][2] && oi < oi4 * 0.98;
      const ret = metrics.retail1h?.[p1h] ?? 50;
      const wh = metrics.whale1h?.[p1h] ?? 1.0;
      const fr = getLatestFunding(fund, curTs);
      const pCvd = candleCvdProxy(candles, 12);
      const sCvd = Number((pCvd * 0.72).toFixed(1));
      const ev = evaluateToken({
        symbol: sym, exchange: 'VAULT', price: p, change24hPct: chg24, quoteVolume24h: 50_000_000,
        candles, fundingRate: fr, oiUsd: oi, oiChangePct: oiChg, oiDivergenceBearish: oiDiv,
        topTraderLongShortRatio: wh, retailLongRatioPct: ret,
        spotCvdSlope: sCvd, perpCvdSlope: pCvd, hasOnChainData: false,
        btcRelativeStrengthPct: chg24 - (roster.btcChange24hByTime[curTs] ?? 0),
        pumpAgeLegs: chg24 > 60 ? 3 : chg24 > 25 ? 2 : 1
      });
      ev.metrics.retailLongRatioPct = ret;
      ev.metrics.topTraderLongShortRatio = wh;
      return computeMeanReversionScore(ev);
    };

    for (let i = 96; i < k15.length - 97; i += 2) {
      const ts = k15[i][0];
      if (ts < nextOkTs) continue;
      const top18 = roster.rosterByTime[ts];
      if (!top18 || !top18.includes(sym)) continue;

      const mr0 = evalAt(i);
      if (mr0.stage !== 'WATCH') continue;
      nextOkTs = ts + COOLDOWN_MS;

      const entry = k15[i][4];
      const tDn = { 2: null, 5: null, 8: null };
      const tUp = { 2: null, 5: null, 8: null };
      const race = { 2: 'NONE', 5: 'NONE', 8: 'NONE' };
      let lowVal = 0, lowMins = 0, highVal = 0, highMins = 0;

      // Transition tracking (check every 15m bar for 24h)
      let tCalm = null, tVeto = null, tNear = null, tReady = null;
      let firstTrans = 'STAYED_WATCH';
      let everNonWatch = false;

      for (let j = i + 1; j <= i + 96; j++) {
        const mins = (j - i) * 15;
        const b = k15[j];
        const dnPct = ((b[3] - entry) / entry) * 100;
        const upPct = ((b[2] - entry) / entry) * 100;
        if (dnPct < lowVal) { lowVal = dnPct; lowMins = mins; }
        if (upPct > highVal) { highVal = upPct; highMins = mins; }

        for (const lv of [2, 5, 8]) {
          if (tDn[lv] === null && dnPct <= -lv) tDn[lv] = mins;
          if (tUp[lv] === null && upPct >= lv) tUp[lv] = mins;
          if (race[lv] === 'NONE') {
            if (upPct >= lv && dnPct <= -lv) race[lv] = 'TIE';
            else if (dnPct <= -lv) race[lv] = 'DN';
            else if (upPct >= lv) race[lv] = 'UP';
          }
        }

        // Evaluate stage transition (every bar for accuracy!)
        const mrJ = evalAt(j);
        if (mrJ.stage !== 'WATCH') {
          if (!everNonWatch) { firstTrans = mrJ.stage; everNonWatch = true; }
          if (tCalm === null && mrJ.stage === 'CALM') tCalm = mins;
          if (tVeto === null && mrJ.stage === 'SQUEEZE_VETO') tVeto = mins;
          if (tNear === null && mrJ.stage === 'NEAR_SHORT') tNear = mins;
          if (tReady === null && mrJ.stage === 'TRIGGER_READY') tReady = mins;
        }
      }

      events.push({
        tDn, tUp, race, lowVal, lowMins, highVal, highMins,
        tCalm, tVeto, tNear, tReady, firstTrans
      });
    }
  }
  return events;
}

async function main() {
  const t0 = Date.now();
  const h2 = await scan('/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await scan('/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  const all = [...h2, ...h1];
  const n = all.length;
  const pct = (c) => `${((c / n) * 100).toFixed(1)}%`;

  console.log(`\n=== 24-HOUR LIFECYCLE AFTER HITTING "WATCH" (40-59) — ${n} events (${((Date.now()-t0)/1000).toFixed(1)}s) ===\n`);

  console.log('--- 1. FIRST-TOUCH TIMING: DROP vs PUMP (within 24h) ---');
  for (const lv of [2, 5, 8]) {
    const dn = all.filter((e) => e.tDn[lv] !== null).map((e) => e.tDn[lv]);
    const up = all.filter((e) => e.tUp[lv] !== null).map((e) => e.tUp[lv]);
    const rDn = all.filter((e) => e.race[lv] === 'DN').length;
    const rUp = all.filter((e) => e.race[lv] === 'UP').length;
    const rTie = all.filter((e) => e.race[lv] === 'TIE').length;
    console.log(`  ±${lv}% move:`);
    console.log(`    DROP -${lv}% : hit ${dn.length}/${n} (${pct(dn.length)}) | median time: ${fmtMins(med(dn))}`);
    console.log(`    PUMP +${lv}% : hit ${up.length}/${n} (${pct(up.length)}) | median time: ${fmtMins(med(up))}`);
    console.log(`    Hit first  : DROP ${rDn} (${((rDn/(rDn+rUp||1))*100).toFixed(1)}%) vs PUMP ${rUp} (${((rUp/(rDn+rUp||1))*100).toFixed(1)}%) | same-bar ties: ${rTie}`);
  }
  console.log(`\n  24h Trough (lowest low) : med ${avgOrMed(all.map(e=>e.lowVal)).toFixed(2)}% | med time to low : ${fmtMins(med(all.map(e=>e.lowMins)))}`);
  console.log(`  24h Peak (highest high) : med +${avgOrMed(all.map(e=>e.highVal)).toFixed(2)}% | med time to high: ${fmtMins(med(all.map(e=>e.highMins)))}`);

  console.log('\n--- 2. TRANSITIONS OUT OF "WATCH" WITHIN 24h ---');
  for (const [lbl, k] of [['Back down -> CALM', 'tCalm'], ['Hit -> SQUEEZE_VETO', 'tVeto'], ['Escalated -> NEAR_SHORT', 'tNear'], ['Escalated -> TRIGGER_READY', 'tReady']]) {
    const arr = all.filter((e) => e[k] !== null).map((e) => e[k]);
    console.log(`  ${lbl.padEnd(28)}: ${String(arr.length).padStart(4)} / ${n} (${pct(arr.length).padStart(5)}) | median time: ${fmtMins(med(arr))}`);
  }

  console.log('\n--- 3. WHAT WAS THE VERY FIRST TRANSITION AFTER "WATCH"? ---');
  const firstCounts = {};
  for (const e of all) firstCounts[e.firstTrans] = (firstCounts[e.firstTrans] || 0) + 1;
  for (const [k, v] of Object.entries(firstCounts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${k.padEnd(18)}: ${String(v).padStart(4)} / ${n} (${pct(v).padStart(5)})`);
  }
}
function avgOrMed(a) { return med(a) ?? 0; }

main().catch((e) => { console.error(e); process.exit(1); });
