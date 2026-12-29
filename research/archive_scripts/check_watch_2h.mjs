/**
 * 2-Hour Forward Check After Hitting `Watch` (40-59) vs Calm (0-39) vs Near Short (60-79)
 * Uses exact live `evaluateToken()` + peak-anchored `computeMeanReversionScore()`.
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
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function avg(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }

async function scan(vaultDir, rosterFile, metricsDir, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const out = { CALM: [], WATCH: [], NEAR_SHORT: [] };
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
    if (k15.length < 120) continue;

    const cObjs = k15.map((b) => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }));
    const last = { CALM: 0, WATCH: 0, NEAR_SHORT: 0 };

    for (let i = 96; i < k15.length - 9; i += 2) {
      const b = k15[i], ts = b[0];
      const top18 = roster.rosterByTime[ts];
      if (!top18 || !top18.includes(sym)) continue;

      const evalSnap = (idx) => {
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
        return ev;
      };

      const ev = evalSnap(i);
      const mr = computeMeanReversionScore(ev);
      if (mr.squeezeVeto) continue;
      const key = mr.rawScore >= 60 ? 'NEAR_SHORT' : mr.rawScore >= 40 ? 'WATCH' : 'CALM';
      if (ts < last[key]) continue;
      last[key] = ts + COOLDOWN_MS;

      const entry = b[4];
      const ret2h = ((k15[i + 8][4] - entry) / entry) * 100;
      let min2h = 0, max2h = 0, firedShort = false;
      for (let j = i + 1; j <= i + 8; j++) {
        const dn = ((k15[j][3] - entry) / entry) * 100;
        const up = ((k15[j][2] - entry) / entry) * 100;
        if (dn < min2h) min2h = dn;
        if (up > max2h) max2h = up;
        if (!firedShort && key === 'WATCH') {
          const evF = evalSnap(j);
          if (evF.state.code === 'FLIP_SHORT' || evF.state.code === 'STRONG_SHORT') firedShort = true;
        }
      }
      out[key].push({ ret2h, min2h, max2h, firedShort });
    }
  }
  return out;
}

function show(label, arr) {
  const n = arr.length;
  const pct = (fn) => n ? ((arr.filter(fn).length / n) * 100).toFixed(1) : '0.0';
  const cnt = (fn) => arr.filter(fn).length;
  console.log(`\n${label} (n=${n})`);
  console.log(`  Price lower exactly 2h later : ${cnt(x => x.ret2h < 0)} / ${n} (${pct(x => x.ret2h < 0)}%)`);
  console.log(`  Avg / Med 2h return          : ${avg(arr.map(x=>x.ret2h))>=0?'+':''}${avg(arr.map(x=>x.ret2h)).toFixed(2)}% / ${med(arr.map(x=>x.ret2h))>=0?'+':''}${med(arr.map(x=>x.ret2h)).toFixed(2)}%`);
  console.log(`  Dropped >= -2% within 2h     : ${cnt(x => x.min2h <= -2)} / ${n} (${pct(x => x.min2h <= -2)}%)`);
  console.log(`  Dropped >= -5% within 2h     : ${cnt(x => x.min2h <= -5)} / ${n} (${pct(x => x.min2h <= -5)}%)`);
  console.log(`  Ripped  >= +2% within 2h     : ${cnt(x => x.max2h >= 2)} / ${n} (${pct(x => x.max2h >= 2)}%)`);
  console.log(`  Ripped  >= +5% within 2h     : ${cnt(x => x.max2h >= 5)} / ${n} (${pct(x => x.max2h >= 5)}%)`);
  if (label.startsWith('WATCH')) {
    console.log(`  Fired FLIP/STRONG_SHORT <=2h : ${cnt(x => x.firedShort)} / ${n} (${pct(x => x.firedShort)}%)`);
  }
}

async function main() {
  const t0 = Date.now();
  const h2 = await scan('/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await scan('/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  console.log(`=== EXACT 2-HOUR CHECK (12 Months, completed in ${((Date.now()-t0)/1000).toFixed(1)}s) ===`);
  show('WATCH (40-59) — ALL 12 MO', [...h2.WATCH, ...h1.WATCH]);
  show('WATCH (40-59) — H2 2025', h2.WATCH);
  show('WATCH (40-59) — H1 2026', h1.WATCH);
  show('CALM (0-39) baseline — 12 MO', [...h2.CALM, ...h1.CALM]);
  show('NEAR SHORT (60-79) — 12 MO', [...h2.NEAR_SHORT, ...h1.NEAR_SHORT]);
}

main().catch((e) => { console.error(e); process.exit(1); });
