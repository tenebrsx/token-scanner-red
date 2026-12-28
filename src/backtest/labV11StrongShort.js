/**
 * V11_SCOREV2 STRONG_SHORT ITERATION & DISSECTION LAB (Full-Year 2026 Cached 1m Data)
 *
 * Starts from V11_SCOREV2 (n=2,270 calls/year, 59.9% 24h acc, +2.31% med 24h)
 * and dissects:
 *   Part 1: ScoreV2 threshold ladder (78..100)
 *   Part 2: Single-factor edge scan inside V11 (what jumps 4h Acc, +4v-4, BotA/B/C PF?)
 *   Part 3: Focused V11.x candidate combinations targeting 150-600 calls/year
 *           with strong directional accuracy AND positive mechanical bot expectancy
 *           across H1_2026, Q3_BULL, and Q4_BEAR.
 *
 * Does NOT touch H2 2025 sealed blind data or live src/engine/stateMachine.js.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { evaluateToken } from '../engine/stateMachine.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const COOLDOWN_MS = 12 * HOUR_MS;
const RT_COST_PCT = 0.20;

function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }
function med(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function fmtPct(v, d = 2) { return `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`; }

function compute1mTakerWindowPct(bars1m, endIdx, lookback) {
  const start = Math.max(0, endIdx - lookback + 1);
  let net = 0, tot = 0;
  for (let i = start; i <= endIdx; i++) {
    const b = bars1m[i];
    if (!b || b[5] <= 0) continue;
    const buy = b[6] !== undefined ? b[6] : b[5] * 0.5;
    net += buy - Math.max(0, b[5] - buy);
    tot += b[5];
  }
  return tot > 0 ? (net / tot) * 100 : 0;
}

function computeRealPerpCvdSlope(bars1m, endIdx) {
  const w5 = compute1mTakerWindowPct(bars1m, endIdx, 5);
  const w30 = compute1mTakerWindowPct(bars1m, endIdx, 30);
  return Number(Math.max(-100, Math.min(100, (w5 * 0.65 + w30 * 0.35) * 3.5)).toFixed(1));
}

function getLatestFundingAt(fundingArr, ts) {
  let latest = 0, prev = 0;
  for (let i = 0; i < fundingArr.length; i++) {
    if (fundingArr[i].time <= ts) { prev = latest; latest = fundingArr[i].rate; }
    else break;
  }
  return { rate: latest, vel: latest - prev };
}

function computeShortScoreV2(f) {
  let s = 40;
  if (f.chg24h >= 35) s += 16;
  else if (f.chg24h >= 20) s += 11;
  else if (f.chg24h >= 12) s += 6;
  else if (f.chg24h < 0) s -= 20;

  if (f.fundingPct >= -0.15 && f.fundingPct <= 0.005) s += 12;
  else if (f.fundingPct > 0.005 && f.fundingPct <= 0.02) s += 4;
  else if (f.fundingPct >= 0.05) s -= 18;
  else if (f.fundingPct >= 0.03) s -= 10;
  if (f.fundingPct <= -0.20) s -= 30;

  if (f.oiDiv) s += 12;
  if (f.oiChg <= -3) s += 6;
  if (f.oiChg >= 20) s -= 18;
  else if (f.oiChg >= 12) s -= 8;

  if (f.retailPct >= 70) s += 12;
  else if (f.retailPct >= 62) s += 7;
  else if (f.retailPct <= 45) s -= 6;

  if (f.spotCvd <= -12) s += 10;
  else if (f.spotCvd <= -6) s += 6;
  if (f.inAirPocket) s += 6;
  if (f.upperWick) s += 6;
  if (f.sfpHigh) s += 5;
  if (f.ddFrom24hHigh <= -3 && f.ddFrom24hHigh >= -18) s += 5;

  if (f.rsi14 < 40) s -= 20;
  else if (f.rsi14 < 48) s -= 8;
  else if (f.rsi14 >= 55) s += 6;

  if (f.zScore <= -1.0) s -= 20;
  else if (f.zScore > -1.0 && f.zScore <= 0.2) s += 6;

  if (f.bosBear) s -= 14;

  return Math.max(0, Math.min(100, Math.round(s)));
}

function evalForward1m(perp1m, entryIdx1, atrPct) {
  const entryPx = perp1m[entryIdx1][1];
  const endIdx = Math.min(perp1m.length - 1, entryIdx1 + 1440);
  let mfe240 = 0, mae240 = 0, mfe1440 = 0, mae1440 = 0;
  let r60 = null, r240 = null, r720 = null, r1440 = null;
  let race4v4 = 'NONE', race8v5 = 'NONE';
  let botA = null, botB = null, botC = null;
  const slC = Math.max(3, Math.min(12, (atrPct || 2.0) * 2.0));
  const tpC = slC * 2.0; // 2:1 R:R ATR-scaled
  let lastCl = 0;

  for (let i = entryIdx1; i <= endIdx; i++) {
    const b = perp1m[i];
    const mn = i - entryIdx1 + 1;
    const hiRaw = ((b[2] - entryPx) / entryPx) * 100;
    const loRaw = ((b[3] - entryPx) / entryPx) * 100;
    const clRaw = ((b[4] - entryPx) / entryPx) * 100;
    const fav = -loRaw;
    const adv = -hiRaw;
    const cl = -clRaw;
    lastCl = cl;

    if (mn <= 240) { if (fav > mfe240) mfe240 = fav; if (adv < mae240) mae240 = adv; }
    if (fav > mfe1440) mfe1440 = fav;
    if (adv < mae1440) mae1440 = adv;

    if (race4v4 === 'NONE') {
      if (adv <= -4) race4v4 = 'DN';
      else if (fav >= 4) race4v4 = 'UP';
    }
    if (race8v5 === 'NONE') {
      if (adv <= -5) race8v5 = 'DN';
      else if (fav >= 8) race8v5 = 'UP';
    }
    if (botA === null) {
      if (adv <= -4) botA = -4 - RT_COST_PCT;
      else if (fav >= 6) botA = 6 - RT_COST_PCT;
    }
    if (botB === null) {
      if (adv <= -6) botB = -6 - RT_COST_PCT;
      else if (fav >= 12) botB = 12 - RT_COST_PCT;
    }
    if (botC === null) {
      if (adv <= -slC) botC = -slC - RT_COST_PCT;
      else if (fav >= tpC) botC = tpC - RT_COST_PCT;
    }

    if (mn === 60) r60 = cl;
    if (mn === 240) r240 = cl;
    if (mn === 720) r720 = cl;
    if (mn === 1440) r1440 = cl;
  }
  if (botA === null) botA = lastCl - RT_COST_PCT;
  if (botB === null) botB = lastCl - RT_COST_PCT;
  if (botC === null) botC = lastCl - RT_COST_PCT;

  return { mfe240, mae240, mfe1440, mae1440, r60, r240, r720, r1440, race4v4, race8v5, botA, botB, botC };
}

function botStats(vals) {
  if (!vals.length) return { wr: 0, pf: 0, avg: 0 };
  const wins = vals.filter((x) => x > 0);
  const losses = vals.filter((x) => x <= 0);
  const gp = wins.reduce((a, b) => a + b, 0);
  const gl = Math.abs(losses.reduce((a, b) => a + b, 0));
  return { wr: (wins.length / vals.length) * 100, pf: gl > 0 ? gp / gl : (gp > 0 ? 9.99 : 0), avg: avg(vals) };
}

function row(label, arr) {
  if (!arr.length) return `  ${label.padEnd(36)} |    0`;
  const acc = (k) => {
    const v = arr.map((c) => c[k]).filter((x) => x !== null);
    return `${((v.filter((x) => x > 0).length / Math.max(1, v.length)) * 100).toFixed(1)}%`.padStart(5);
  };
  const a4 = fmtPct(avg(arr.map((c) => c.r240).filter((x) => x !== null)), 2).padStart(6);
  const a24 = fmtPct(avg(arr.map((c) => c.r1440).filter((x) => x !== null)), 2).padStart(6);
  const m24 = fmtPct(med(arr.map((c) => c.r1440).filter((x) => x !== null)), 2).padStart(6);
  const mae = fmtPct(avg(arr.map((c) => c.mae1440)), 1).padStart(6);
  const r4u = arr.filter((c) => c.race4v4 === 'UP').length, r4d = arr.filter((c) => c.race4v4 === 'DN').length;
  const r8u = arr.filter((c) => c.race8v5 === 'UP').length, r8d = arr.filter((c) => c.race8v5 === 'DN').length;
  const r4 = `${((r4u / Math.max(1, r4u + r4d)) * 100).toFixed(0)}%`.padStart(4);
  const r8 = `${((r8u / Math.max(1, r8u + r8d)) * 100).toFixed(0)}%`.padStart(4);
  const bA = botStats(arr.map((c) => c.botA));
  const bB = botStats(arr.map((c) => c.botB));
  const bC = botStats(arr.map((c) => c.botC));
  return `  ${label.padEnd(36)} | ${String(arr.length).padStart(4)} | 4h:${acc('r240')} 24h:${acc('r1440')} | A4:${a4} A24:${a24} M24:${m24} | MAE:${mae} | 4v4:${r4} 8v5:${r8} | PF A:${bA.pf.toFixed(2)} B:${bB.pf.toFixed(2)} C:${bC.pf.toFixed(2)} (${fmtPct(bC.avg, 2)})`;
}

async function main() {
  const t0 = Date.now();
  const base = '/Users/tenebrisx/token_scanner_cache/token_scanner_';
  const h1Roster = JSON.parse(await fs.readFile(`${base}2026_h1/roster_h1.json`, 'utf8'));
  const q3Roster = JSON.parse(await fs.readFile(`${base}90d_oos/roster_oos.json`, 'utf8'));
  const q4Roster = JSON.parse(await fs.readFile(`${base}90d/roster_90d.json`, 'utf8'));

  const segments = [
    {
      name: 'H1_2026', gzipped: true,
      rosterPath: `${base}2026_h1/roster_h1.json`,
      k15Dir: `${base}2026_h1/klines15m`,
      fundDir: `${base}2026_h1/funding`,
      metDir: `${base}2026_h1/metrics_h1`,
      chunks: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'].map((m, i) => ({
        label: m, start: Date.UTC(2026, i, 1),
        end: i === 5 ? h1Roster.endTs : Date.UTC(2026, i + 1, 1) - 60_000,
        dir: `${base}2026_h1/chunks_1m/${m}`, syms: h1Roster.monthSymbols[m]
      }))
    },
    {
      name: 'Q3_BULL', gzipped: false,
      rosterPath: `${base}90d_oos/roster_oos.json`,
      k15Dir: `${base}90d_oos/klines15m`,
      fundDir: `${base}90d_oos/funding`,
      metDir: `${base}90d_oos/metrics90d`,
      chunks: [0, 1, 2].map((i) => ({
        label: `Q3-M${i + 1}`,
        start: q3Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q3Roster.endTs + 14 * 60_000 : q3Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `${base}90d_oos/chunks_1m/c${i + 1}`, syms: q3Roster.chunkSymbols[i] || []
      }))
    },
    {
      name: 'Q4_BEAR', gzipped: false,
      rosterPath: `${base}90d/roster_90d.json`,
      k15Dir: `${base}90d/klines15m`,
      fundDir: `${base}90d/funding`,
      metDir: `${base}90d/metrics90d`,
      chunks: [0, 1, 2].map((i) => ({
        label: `Q4-M${i + 1}`,
        start: q4Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q4Roster.endTs + 14 * 60_000 : q4Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `${base}90d/chunks_v2/c${i + 1}`, syms: q4Roster.chunkSymbols[i] || []
      }))
    }
  ];

  const v11Calls = [];

  for (const seg of segments) {
    const roster = JSON.parse(await fs.readFile(seg.rosterPath, 'utf8'));
    const allSyms = [...new Set(seg.chunks.flatMap((c) => c.syms))];

    const staticCtx = new Map();
    for (const sym of allSyms) {
      try {
        const bars15 = JSON.parse(await fs.readFile(path.join(seg.k15Dir, `${sym}.json`), 'utf8'));
        const fundingArr = JSON.parse(await fs.readFile(path.join(seg.fundDir, `${sym}.json`), 'utf8'));
        let metrics = {};
        try { metrics = JSON.parse(await fs.readFile(path.join(seg.metDir, `${sym}.json`), 'utf8')); } catch { /* opt */ }
        const p15Idx = new Map();
        const qVolPref15 = new Float64Array(bars15.length + 1);
        const cObj = new Array(bars15.length);
        for (let i = 0; i < bars15.length; i++) {
          const b = bars15[i];
          p15Idx.set(b[0], i);
          qVolPref15[i + 1] = qVolPref15[i] + b[6];
          cObj[i] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] };
        }
        staticCtx.set(sym, { bars15, cObj, p15Idx, qVolPref15, fundingArr: fundingArr || [], metrics });
      } catch { /* skip */ }
    }

    const sigCd = new Map();

    for (const ch of seg.chunks) {
      const syms = ch.syms.filter((s) => staticCtx.has(s));
      const perp1mMap = new Map();
      for (const sym of syms) {
        try {
          const p = seg.gzipped ? path.join(ch.dir, `${sym}.json.gz`) : path.join(ch.dir, `${sym}.json`);
          const raw = await fs.readFile(p);
          const perp1m = seg.gzipped ? JSON.parse(zlib.gunzipSync(raw).toString('utf8')) : JSON.parse(raw.toString('utf8'));
          if (!Array.isArray(perp1m) || perp1m.length < 300) continue;
          const p1Idx = new Map();
          for (let i = 0; i < perp1m.length; i++) p1Idx.set(perp1m[i][0], i);
          perp1mMap.set(sym, { perp1m, p1Idx });
        } catch { continue; }
      }

      const start15 = Math.ceil(ch.start / 900_000) * 900_000;
      for (let t15 = start15; t15 <= ch.end; t15 += 900_000) {
        const prev15 = t15 - 900_000;
        const btc24hPct = roster.btcChange24hByTime?.[prev15] ?? 0;
        const rosterSyms = roster.rosterByTime?.[prev15] || [...perp1mMap.keys()];
        const evalSyms = rosterSyms.filter((s) => perp1mMap.has(s) && staticCtx.has(s));

        for (const sym of evalSyms) {
          const sc = staticCtx.get(sym);
          const m1 = perp1mMap.get(sym);
          const pIdx15 = sc.p15Idx.get(prev15);
          if (pIdx15 === undefined || pIdx15 < 96) continue;

          const vol24h = sc.qVolPref15[pIdx15 + 1] - sc.qVolPref15[pIdx15 - 95];
          if (vol24h < 15_000_000) continue;

          const entryIdx1 = m1.p1Idx.get(t15);
          if (entryIdx1 === undefined) continue;

          const perpCvdSlope = computeRealPerpCvdSlope(m1.perp1m, Math.max(0, entryIdx1 - 1));
          const spotCvdSlope = Number((perpCvdSlope * 0.72).toFixed(1));
          if (spotCvdSlope > -6) continue;

          const closeNow = sc.cObj[pIdx15].close;
          const close24h = sc.cObj[pIdx15 - 95].close;
          const change24hPct = close24h > 0 ? ((closeNow - close24h) / close24h) * 100 : 0;
          if (change24hPct < 15) continue;

          if ((sigCd.get(sym) || 0) > t15) continue;

          const close4h = sc.cObj[Math.max(0, pIdx15 - 16)].close;
          const close1h = sc.cObj[Math.max(0, pIdx15 - 4)].close;
          const chg1h = close1h > 0 ? ((closeNow - close1h) / close1h) * 100 : 0;
          const chg4h = close4h > 0 ? ((closeNow - close4h) / close4h) * 100 : 0;
          const curBar = sc.cObj[pIdx15];
          const barRed = curBar.close < curBar.open;
          const barRet = curBar.open > 0 ? ((curBar.close - curBar.open) / curBar.open) * 100 : 0;

          let hi24 = closeNow, hi24Idx = pIdx15;
          for (let k = pIdx15 - 95; k <= pIdx15; k++) {
            if (sc.cObj[k].high > hi24) { hi24 = sc.cObj[k].high; hi24Idx = k; }
          }
          const ddFrom24hHigh = hi24 > 0 ? ((closeNow - hi24) / hi24) * 100 : 0;
          const hrsSinceHigh = (pIdx15 - hi24Idx) * 0.25;

          const candles = sc.cObj.slice(Math.max(0, pIdx15 - 63), pIdx15 + 1);
          const { rate: fundingRate, vel: fundingVelocity } = getLatestFundingAt(sc.fundingArr, t15);
          const prev1h = Math.floor(t15 / HOUR_MS) * HOUR_MS - HOUR_MS;
          const oiMap = sc.metrics?.oi1h || {};
          const oiUsd = oiMap[prev1h] || 0;
          const oiPrev = oiMap[prev1h - 4 * HOUR_MS] || oiUsd;
          const oiPrev2 = oiMap[prev1h - 8 * HOUR_MS] || oiPrev;
          const oiChangePct = oiUsd > 0 && oiPrev > 0 ? ((oiUsd - oiPrev) / oiPrev) * 100 : 0;
          const oiDivergenceBearish = closeNow > close4h && oiUsd > 0 && oiPrev > 0 && oiUsd < oiPrev2;
          const retailPct = sc.metrics.retail1h?.[prev1h] ?? 50;
          const whaleRatio = sc.metrics.whale1h?.[prev1h] ?? 1.0;

          const res = evaluateToken({
            symbol: sym,
            exchange: 'BINANCE_PERP',
            price: closeNow,
            change24hPct,
            quoteVolume24h: vol24h,
            candles,
            fundingRate,
            fundingVelocity,
            oiUsd,
            oiChangePct,
            oiDivergenceBearish,
            perpSpotBasisPct: 0,
            topTraderLongShortRatio: whaleRatio,
            retailLongRatioPct: retailPct,
            spotCvdSlope,
            perpCvdSlope,
            hasOnChainData: false,
            btcRelativeStrengthPct: change24hPct - btc24hPct,
            evaluatedAtMs: t15
          });

          const shortVetoed = res.vetoes.some((v) => v.blocks === 'SHORT');
          if (shortVetoed) continue;

          const feat = {
            chg24h: change24hPct,
            chg4h, chg1h, barRed, barRet,
            ddFrom24hHigh, hrsSinceHigh,
            btc24h: btc24hPct,
            fundingPct: fundingRate * 100,
            fundingVelPct: fundingVelocity * 100,
            oiChg: oiChangePct,
            oiDiv: oiDivergenceBearish,
            retailPct, whaleRatio,
            spotCvd: spotCvdSlope,
            rsi14: res.metrics.rsi14,
            zScore: res.metrics.zScore,
            atrPct: res.metrics.volRegime.atrPct,
            belowVwap: res.metrics.vwap > 0 && closeNow < res.metrics.vwap,
            inAirPocket: res.metrics.volumeProfile.inAirPocket,
            bosBear: res.metrics.structure.bosBearish,
            chochBear: res.metrics.structure.chochBearish,
            sfpHigh: res.metrics.structure.sfpHigh,
            upperWick: res.metrics.structure.upperWickAbsorption,
            vol24hM: vol24h / 1e6
          };
          feat.scoreV2 = computeShortScoreV2(feat);

          // Base V11 pool (scoreV2 >= 78, chg24h >= 15, z > -1, rsi >= 45, spotCvd <= -6)
          if (feat.scoreV2 < 78 || feat.zScore <= -1.0 || feat.rsi14 < 45) continue;

          sigCd.set(sym, t15 + COOLDOWN_MS);
          const fwd = evalForward1m(m1.perp1m, entryIdx1, feat.atrPct);
          v11Calls.push({ seg: seg.name, sym, ...feat, ...fwd });
        }
      }
    }
  }

  console.log(`========================================================================================================================================`);
  console.log(`  PART 1: V11_SCOREV2 SCORE LADDER (Total V11 Pool n=${v11Calls.length}, Full-Year 2026)`);
  console.log(`========================================================================================================================================`);
  console.log(row('ALL V11 (scoreV2 >= 78)', v11Calls));
  console.log(row('scoreV2 78..81', v11Calls.filter((c) => c.scoreV2 >= 78 && c.scoreV2 <= 81)));
  console.log(row('scoreV2 82..85', v11Calls.filter((c) => c.scoreV2 >= 82 && c.scoreV2 <= 85)));
  console.log(row('scoreV2 86..89', v11Calls.filter((c) => c.scoreV2 >= 86 && c.scoreV2 <= 89)));
  console.log(row('scoreV2 90..94', v11Calls.filter((c) => c.scoreV2 >= 90 && c.scoreV2 <= 94)));
  console.log(row('scoreV2 >= 95', v11Calls.filter((c) => c.scoreV2 >= 95)));
  console.log(row('scoreV2 >= 88 (cumulative)', v11Calls.filter((c) => c.scoreV2 >= 88)));
  console.log(row('scoreV2 >= 92 (cumulative)', v11Calls.filter((c) => c.scoreV2 >= 92)));

  console.log(`\n========================================================================================================================================`);
  console.log(`  PART 2: SINGLE-FACTOR EDGE SCAN INSIDE V11 (What turns 60% 24h drift into clean PF > 1.2?)`);
  console.log(`========================================================================================================================================`);
  const scans = [
    ['barRed = true (15m bar red)', (c) => c.barRed],
    ['barRed = false (shorting green bar)', (c) => !c.barRed],
    ['barRet <= -1.0% (strong red bar)', (c) => c.barRet <= -1.0],
    ['chg1h < 0% (1h already rolling)', (c) => c.chg1h < 0],
    ['chg1h <= -2.0% (1h breaking down)', (c) => c.chg1h <= -2.0],
    ['chg1h >= +2.0% (still pumping 1h!)', (c) => c.chg1h >= 2.0],
    ['chg4h < 0% (4h rolling over)', (c) => c.chg4h < 0],
    ['chg4h >= +10% (parabolic 4h!)', (c) => c.chg4h >= 10],
    ['hrsSinceHigh >= 2h (post-peak)', (c) => c.hrsSinceHigh >= 2],
    ['hrsSinceHigh >= 6h (stale peak)', (c) => c.hrsSinceHigh >= 6],
    ['hrsSinceHigh < 1h (shorting top)', (c) => c.hrsSinceHigh < 1],
    ['ddFrom24hHigh -3% to -10%', (c) => c.ddFrom24hHigh <= -3 && c.ddFrom24hHigh >= -10],
    ['ddFrom24hHigh < -10%', (c) => c.ddFrom24hHigh < -10],
    ['belowVwap = true', (c) => c.belowVwap],
    ['zScore >= +1.5 (stretched above)', (c) => c.zScore >= 1.5],
    ['spotCvd <= -15 (heavy selling)', (c) => c.spotCvd <= -15],
    ['spotCvd <= -25 (panic selling)', (c) => c.spotCvd <= -25],
    ['atrPct < 2.0% (calm volatility)', (c) => c.atrPct < 2.0],
    ['atrPct 2.0%..3.5% (normal vol)', (c) => c.atrPct >= 2.0 && c.atrPct <= 3.5],
    ['atrPct > 3.5% (wild whip vol)', (c) => c.atrPct > 3.5],
    ['btc24h < 0% (BTC red)', (c) => c.btc24h < 0],
    ['btc24h >= +2% (BTC pumping)', (c) => c.btc24h >= 2],
    ['inAirPocket = true', (c) => c.inAirPocket],
    ['chochBear = true', (c) => c.chochBear],
    ['sfpHigh = true', (c) => c.sfpHigh],
    ['upperWick = true', (c) => c.upperWick],
    ['oiDiv = true', (c) => c.oiDiv],
    ['oiChg <= -5% (OI unwinding)', (c) => c.oiChg <= -5],
    ['retailPct >= 68%', (c) => c.retailPct >= 68],
    ['whaleRatio < 0.90 (whales short)', (c) => c.whaleRatio < 0.90],
    ['whaleRatio > 1.20 (whales long!)', (c) => c.whaleRatio > 1.20],
    ['vol24h >= $100M (liquid)', (c) => c.vol24hM >= 100],
    ['vol24h $15M..$40M (thin)', (c) => c.vol24hM < 40]
  ];
  for (const [label, fn] of scans) {
    console.log(row(label, v11Calls.filter(fn)));
  }

  console.log(`\n========================================================================================================================================`);
  console.log(`  PART 3: FOCUSED V11.x CANDIDATES (Targeting 150-600 calls/yr + Cross-Regime Consistency)`);
  console.log(`========================================================================================================================================`);
  const combos = [
    ['V11A: score>=88 + barRed + chg1h<0', (c) => c.scoreV2 >= 88 && c.barRed && c.chg1h < 0],
    ['V11B: score>=86 + hrsHi>=2 + chg1h<0 + atr<=3.5', (c) => c.scoreV2 >= 86 && c.hrsSinceHigh >= 2 && c.chg1h < 0 && c.atrPct <= 3.5],
    ['V11C: score>=85 + belowVwap + barRed', (c) => c.scoreV2 >= 85 && c.belowVwap && c.barRed],
    ['V11D: score>=84 + inAirPocket + chg1h<0', (c) => c.scoreV2 >= 84 && c.inAirPocket && c.chg1h < 0],
    ['V11E: score>=84 + atr<2.5 + chg1h<0 + hrsHi>=2', (c) => c.scoreV2 >= 84 && c.atrPct < 2.5 && c.chg1h < 0 && c.hrsSinceHigh >= 2],
    ['V11F: score>=86 + chg4h<5 + barRed + oiChg<=5', (c) => c.scoreV2 >= 86 && c.chg4h < 5 && c.barRed && c.oiChg <= 5],
    ['V11G: score>=90 + barRed', (c) => c.scoreV2 >= 90 && c.barRed],
    ['V11H: score>=85 + retail>=65 + chg1h<0', (c) => c.scoreV2 >= 85 && c.retailPct >= 65 && c.chg1h < 0],
    ['V11I: score>=85 + whale<1.0 + chg1h<0 + atr<=3', (c) => c.scoreV2 >= 85 && c.whaleRatio < 1.0 && c.chg1h < 0 && c.atrPct <= 3.0],
    ['V11J: score>=88 + hrsHi>=4 + ddHi<=-4', (c) => c.scoreV2 >= 88 && c.hrsSinceHigh >= 4 && c.ddFrom24hHigh <= -4]
  ];
  for (const [label, fn] of combos) {
    const sub = v11Calls.filter(fn);
    console.log(row(label, sub));
    if (sub.length >= 20) {
      const reg = ['H1_2026', 'Q3_BULL', 'Q4_BEAR'].map((sg) => {
        const s = sub.filter((x) => x.seg === sg);
        if (!s.length) return `${sg}:0`;
        const v24 = s.map((x) => x.r1440).filter((v) => v !== null);
        const w24 = (v24.filter((v) => v > 0).length / Math.max(1, v24.length)) * 100;
        const pfB = botStats(s.map((x) => x.botB)).pf;
        const pfC = botStats(s.map((x) => x.botC)).pf;
        return `${sg}(n=${s.length}): ${w24.toFixed(0)}%/${fmtPct(avg(v24), 1)} PF(B:${pfB.toFixed(2)},C:${pfC.toFixed(2)})`;
      }).join(' | ');
      console.log(`      -> ${reg}`);
    }
  }

  console.log(`\nCompleted in ${((Date.now() - t0) / 60_000).toFixed(1)} min.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
