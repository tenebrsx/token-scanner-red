/**
 * STRONG_SHORT v2 ABLATION LAB (Full-Year 2026 Cached 1m Data)
 *
 * Tests 12 candidate STRONG_SHORT v2 rule definitions against V0 (current stateMachine.js)
 * across H1_2026 (-31%), Q3_BULL (+40%), and Q4_BEAR (-41%).
 *
 * Measures BOTH:
 *   1. Pure Indicator Accuracy (no bot, no SL/TP): 1h/4h/24h Acc, Avg4h, Avg24h, Med24h, MFE24, MAE24, +4v-4, +8v-5
 *   2. Simple Mechanical Bot Check (real 1m fills, 0.20% round-trip fee+slip):
 *      - BotA: TP +6% / SL -4% / 24h timeout
 *      - BotB: TP +12% / SL -6% / 24h timeout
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
const RT_COST_PCT = 0.20; // 0.10% fees + 0.10% slip round-trip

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
  // Rebuilt 0..100 bearish conviction score informed by 2026 forensic autopsy
  let s = 40;
  // Prior pump / mean-reversion room
  if (f.chg24h >= 35) s += 16;
  else if (f.chg24h >= 20) s += 11;
  else if (f.chg24h >= 12) s += 6;
  else if (f.chg24h < 0) s -= 20;

  // Funding: reward neutral-to-mildly-negative distribution, penalize active high-pos hype & deep-neg squeeze
  if (f.fundingPct >= -0.15 && f.fundingPct <= 0.005) s += 12;
  else if (f.fundingPct > 0.005 && f.fundingPct <= 0.02) s += 4;
  else if (f.fundingPct >= 0.05) s -= 18;
  else if (f.fundingPct >= 0.03) s -= 10;
  if (f.fundingPct <= -0.20) s -= 30;

  // OI dynamics
  if (f.oiDiv) s += 12;
  if (f.oiChg <= -3) s += 6;
  if (f.oiChg >= 20) s -= 18;
  else if (f.oiChg >= 12) s -= 8;

  // Retail positioning
  if (f.retailPct >= 70) s += 12;
  else if (f.retailPct >= 62) s += 7;
  else if (f.retailPct <= 45) s -= 6;

  // Order flow & structure
  if (f.spotCvd <= -12) s += 10;
  else if (f.spotCvd <= -6) s += 6;
  if (f.inAirPocket) s += 6;
  if (f.upperWick) s += 6;
  if (f.sfpHigh) s += 5;
  if (f.ddFrom24hHigh <= -3 && f.ddFrom24hHigh >= -18) s += 5;

  // Anti-bottom-chase penalties
  if (f.rsi14 < 40) s -= 20;
  else if (f.rsi14 < 48) s -= 8;
  else if (f.rsi14 >= 55) s += 6;

  if (f.zScore <= -1.0) s -= 20;
  else if (f.zScore > -1.0 && f.zScore <= 0.2) s += 6;

  if (f.bosBear) s -= 14;

  return Math.max(0, Math.min(100, Math.round(s)));
}

const VARIANTS = [
  {
    id: 'V0_CURRENT',
    desc: 'Current stateMachine.js STRONG_SHORT (baseline)',
    test: (f) => f.curState === 'STRONG_SHORT'
  },
  {
    id: 'V1_FIX_BOTTOM',
    desc: 'Current STRONG_SHORT + no bottom-chase (z>-1, RSI>=45, !BOS)',
    test: (f) => f.curState === 'STRONG_SHORT' && f.zScore > -1.0 && f.rsi14 >= 45 && !f.bosBear
  },
  {
    id: 'V2_FRESH_BREAK',
    desc: 'BelowVWAP + z>-1 + RSI>=50 + Chg24>=15 + CVD<=-6 + Fund<=0.02 + OI<15 + struct',
    test: (f) => !f.shortVetoed && f.belowVwap && f.zScore > -1.0 && f.rsi14 >= 50 && f.chg24h >= 15 && f.spotCvd <= -6 && f.fundingPct <= 0.02 && f.oiChg < 15 && (f.inAirPocket || f.oiDiv || f.chochBear || f.upperWick)
  },
  {
    id: 'V3_ROLLOVER_HI',
    desc: 'z>=-0.8 + RSI>=55 + Chg24>=15 + CVD<=-6 + Fund<=0.02 + OI<15 + (oiDiv|air|wick|sfp)',
    test: (f) => !f.shortVetoed && f.zScore >= -0.8 && f.rsi14 >= 55 && f.chg24h >= 15 && f.spotCvd <= -6 && f.fundingPct <= 0.02 && f.oiChg < 15 && (f.oiDiv || f.inAirPocket || f.upperWick || f.sfpHigh)
  },
  {
    id: 'V4_BIGPUMP_REJ',
    desc: 'Chg24>=25 + DDHi<=-4 + z>-1 + RSI>=45 + CVD<=-6 + Fund<=0.02 + OI<15',
    test: (f) => !f.shortVetoed && f.chg24h >= 25 && f.ddFrom24hHigh <= -4 && f.zScore > -1.0 && f.rsi14 >= 45 && f.spotCvd <= -6 && f.fundingPct <= 0.02 && f.oiChg < 15
  },
  {
    id: 'V5_RETAIL_TRAP',
    desc: 'Chg24>=15 + z>-1 + RSI>=48 + CVD<=-6 + Fund<=0.02 + OI<15 + Retail>=62',
    test: (f) => !f.shortVetoed && f.chg24h >= 15 && f.zScore > -1.0 && f.rsi14 >= 48 && f.spotCvd <= -6 && f.fundingPct <= 0.02 && f.oiChg < 15 && f.retailPct >= 62
  },
  {
    id: 'V6_OIDIV_CLEAN',
    desc: 'Chg24>=12 + z>-1 + RSI>=50 + CVD<=-6 + Fund<=0.02 + oiDiv=true + !BOS',
    test: (f) => !f.shortVetoed && f.chg24h >= 12 && f.zScore > -1.0 && f.rsi14 >= 50 && f.spotCvd <= -6 && f.fundingPct <= 0.02 && f.oiDiv && !f.bosBear
  },
  {
    id: 'V7_NEGFUND_DIST',
    desc: 'Chg24>=15 + z>-1 + RSI>=48 + CVD<=-6 + Fund[-0.15..0.00] + OI<10',
    test: (f) => !f.shortVetoed && f.chg24h >= 15 && f.zScore > -1.0 && f.rsi14 >= 48 && f.spotCvd <= -6 && f.fundingPct >= -0.15 && f.fundingPct <= 0.00 && f.oiChg < 10
  },
  {
    id: 'V8_STRICT_CONF',
    desc: 'Chg24>=20 + DDHi<=-3 + z>-0.8 + RSI>=50 + CVD<=-8 + Fund<=0.015 + OI<10 + conf',
    test: (f) => !f.shortVetoed && f.chg24h >= 20 && f.ddFrom24hHigh <= -3 && f.zScore > -0.8 && f.rsi14 >= 50 && f.spotCvd <= -8 && f.fundingPct <= 0.015 && f.oiChg < 10 && (f.oiDiv || f.retailPct >= 62 || f.upperWick)
  },
  {
    id: 'V9_VWAP_STRICT',
    desc: 'BelowVWAP + z>-0.8 + RSI>=48 + Chg24>=15 + CVD<=-6 + Fund<=0.015 + OI<10 + conf',
    test: (f) => !f.shortVetoed && f.belowVwap && f.zScore > -0.8 && f.rsi14 >= 48 && f.chg24h >= 15 && f.spotCvd <= -6 && f.fundingPct <= 0.015 && f.oiChg < 10 && (f.oiDiv || f.retailPct >= 60 || f.inAirPocket)
  },
  {
    id: 'V10_SCOREV2_72',
    desc: 'Rebuilt shortScoreV2 >= 72 + Chg24>=15 + z>-1 + RSI>=45 + CVD<=-6',
    test: (f) => !f.shortVetoed && f.scoreV2 >= 72 && f.chg24h >= 15 && f.zScore > -1.0 && f.rsi14 >= 45 && f.spotCvd <= -6
  },
  {
    id: 'V11_SCOREV2_78',
    desc: 'Rebuilt shortScoreV2 >= 78 + Chg24>=15 + z>-1 + RSI>=45 + CVD<=-6',
    test: (f) => !f.shortVetoed && f.scoreV2 >= 78 && f.chg24h >= 15 && f.zScore > -1.0 && f.rsi14 >= 45 && f.spotCvd <= -6
  }
];

function evalForward1m(perp1m, entryIdx1) {
  const entryPx = perp1m[entryIdx1][1];
  const endIdx = Math.min(perp1m.length - 1, entryIdx1 + 1440);
  let mfe240 = 0, mae240 = 0, mfe1440 = 0, mae1440 = 0;
  let r60 = null, r240 = null, r720 = null, r1440 = null;
  let race4v4 = 'NONE', race8v5 = 'NONE';
  // Mechanical bot A (+6% TP / -4% SL) & Bot B (+12% TP / -6% SL)
  let botA = null, botB = null;
  let lastCl = 0;

  for (let i = entryIdx1; i <= endIdx; i++) {
    const b = perp1m[i];
    const mn = i - entryIdx1 + 1;
    const hiRaw = ((b[2] - entryPx) / entryPx) * 100;
    const loRaw = ((b[3] - entryPx) / entryPx) * 100;
    const clRaw = ((b[4] - entryPx) / entryPx) * 100;
    const fav = -loRaw; // drop = favorable for SHORT
    const adv = -hiRaw; // pump = adverse for SHORT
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

    if (mn === 60) r60 = cl;
    if (mn === 240) r240 = cl;
    if (mn === 720) r720 = cl;
    if (mn === 1440) r1440 = cl;
  }
  if (botA === null) botA = lastCl - RT_COST_PCT;
  if (botB === null) botB = lastCl - RT_COST_PCT;

  return { mfe240, mae240, mfe1440, mae1440, r60, r240, r720, r1440, race4v4, race8v5, botA, botB };
}

function botStats(vals) {
  if (!vals.length) return { wr: 0, pf: 0, avg: 0 };
  const wins = vals.filter((x) => x > 0);
  const losses = vals.filter((x) => x <= 0);
  const gp = wins.reduce((a, b) => a + b, 0);
  const gl = Math.abs(losses.reduce((a, b) => a + b, 0));
  return {
    wr: (wins.length / vals.length) * 100,
    pf: gl > 0 ? gp / gl : (gp > 0 ? 9.99 : 0),
    avg: avg(vals)
  };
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

  const results = Object.fromEntries(VARIANTS.map((v) => [v.id, []]));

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

    const sigCd = new Map(); // `${vId}_${sym}` -> expiryTs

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

          // Quick pre-check: all variants require spotCvd <= -6 (i.e. perpCvd <= -8.3)
          const perpCvdSlope = computeRealPerpCvdSlope(m1.perp1m, Math.max(0, entryIdx1 - 1));
          const spotCvdSlope = Number((perpCvdSlope * 0.72).toFixed(1));
          if (spotCvdSlope > -6) continue;

          const closeNow = sc.cObj[pIdx15].close;
          const close24h = sc.cObj[pIdx15 - 95].close;
          const change24hPct = close24h > 0 ? ((closeNow - close24h) / close24h) * 100 : 0;
          const close4h = sc.cObj[Math.max(0, pIdx15 - 16)].close;

          let hi24 = closeNow;
          for (let k = pIdx15 - 95; k <= pIdx15; k++) {
            if (sc.cObj[k].high > hi24) hi24 = sc.cObj[k].high;
          }
          const ddFrom24hHigh = hi24 > 0 ? ((closeNow - hi24) / hi24) * 100 : 0;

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

          const feat = {
            curState: res.state.code,
            shortVetoed: res.vetoes.some((v) => v.blocks === 'SHORT'),
            chg24h: change24hPct,
            ddFrom24hHigh,
            fundingPct: fundingRate * 100,
            oiChg: oiChangePct,
            oiDiv: oiDivergenceBearish,
            retailPct,
            spotCvd: spotCvdSlope,
            rsi14: res.metrics.rsi14,
            zScore: res.metrics.zScore,
            belowVwap: res.metrics.vwap > 0 && closeNow < res.metrics.vwap,
            inAirPocket: res.metrics.volumeProfile.inAirPocket,
            bosBear: res.metrics.structure.bosBearish,
            chochBear: res.metrics.structure.chochBearish,
            sfpHigh: res.metrics.structure.sfpHigh,
            upperWick: res.metrics.structure.upperWickAbsorption
          };
          feat.scoreV2 = computeShortScoreV2(feat);

          let fwd = null;
          for (const v of VARIANTS) {
            if (!v.test(feat)) continue;
            const cdKey = `${v.id}_${sym}`;
            if ((sigCd.get(cdKey) || 0) > t15) continue;
            sigCd.set(cdKey, t15 + COOLDOWN_MS);
            if (!fwd) fwd = evalForward1m(m1.perp1m, entryIdx1);
            results[v.id].push({ seg: seg.name, sym, ...fwd });
          }
        }
      }
    }
    console.log(`  [Done ${seg.name}]`);
  }

  console.log(`\n========================================================================================================================================`);
  console.log(`  STRONG_SHORT v2 ABLATION LAB — FULL 365-DAY 2026 (Pure Indicator Accuracy + Simple Mechanical Bot Check)`);
  console.log(`========================================================================================================================================`);
  console.log(`  Variant         | Calls | 1hAcc | 4hAcc | 24hAcc | Avg4h  | Avg24h | Med24h | MFE24  | MAE24  | +4v-4 | +8v-5 | BotA(6/4) WR/PF/Avg | BotB(12/6) WR/PF/Avg`);
  for (const v of VARIANTS) {
    const arr = results[v.id];
    if (!arr.length) {
      console.log(`  ${v.id.padEnd(15)} |     0`);
      continue;
    }
    const acc = (k) => {
      const vals = arr.map((c) => c[k]).filter((x) => x !== null);
      return `${((vals.filter((x) => x > 0).length / Math.max(1, vals.length)) * 100).toFixed(1)}%`.padStart(5);
    };
    const avgK = (k) => fmtPct(avg(arr.map((c) => c[k]).filter((x) => x !== null)), 2).padStart(6);
    const medK = (k) => fmtPct(med(arr.map((c) => c[k]).filter((x) => x !== null)), 2).padStart(6);
    const r4u = arr.filter((c) => c.race4v4 === 'UP').length, r4d = arr.filter((c) => c.race4v4 === 'DN').length;
    const r8u = arr.filter((c) => c.race8v5 === 'UP').length, r8d = arr.filter((c) => c.race8v5 === 'DN').length;
    const r4 = `${((r4u / Math.max(1, r4u + r4d)) * 100).toFixed(0)}%`.padStart(4);
    const r8 = `${((r8u / Math.max(1, r8u + r8d)) * 100).toFixed(0)}%`.padStart(4);
    const bA = botStats(arr.map((c) => c.botA));
    const bB = botStats(arr.map((c) => c.botB));
    const bAStr = `${bA.wr.toFixed(0)}%/${bA.pf.toFixed(2)}/${fmtPct(bA.avg, 2)}`.padStart(19);
    const bBStr = `${bB.wr.toFixed(0)}%/${bB.pf.toFixed(2)}/${fmtPct(bB.avg, 2)}`.padStart(19);
    console.log(
      `  ${v.id.padEnd(15)} | ${String(arr.length).padStart(5)} | ${acc('r60')} | ${acc('r240')} |  ${acc('r1440')} | ${avgK('r240')} | ${avgK('r1440')} | ${medK('r1440')} | ${fmtPct(avg(arr.map((c) => c.mfe1440)), 1).padStart(6)} | ${fmtPct(avg(arr.map((c) => c.mae1440)), 1).padStart(6)} |  ${r4} |  ${r8} | ${bAStr} | ${bBStr}`
    );
  }

  console.log(`\n--- REGIME CONSISTENCY CHECK (H1_2026 / Q3_BULL / Q4_BEAR: 24h Acc, Avg24h, BotA PF, BotB PF) ---`);
  for (const v of VARIANTS) {
    const arr = results[v.id];
    if (arr.length < 15) continue;
    const parts = ['H1_2026', 'Q3_BULL', 'Q4_BEAR'].map((sg) => {
      const sub = arr.filter((c) => c.seg === sg);
      if (!sub.length) return `${sg}:0`;
      const v24 = sub.map((c) => c.r1440).filter((x) => x !== null);
      const a24 = avg(v24);
      const w24 = (v24.filter((x) => x > 0).length / Math.max(1, v24.length)) * 100;
      const pfA = botStats(sub.map((c) => c.botA)).pf;
      const pfB = botStats(sub.map((c) => c.botB)).pf;
      return `${sg}(n=${sub.length}): ${w24.toFixed(0)}%/${fmtPct(a24, 1)} PF(A:${pfA.toFixed(2)},B:${pfB.toFixed(2)})`;
    });
    console.log(`  ${v.id.padEnd(15)} | ${parts.join(' | ')}`);
  }

  console.log(`\nCompleted in ${((Date.now() - t0) / 60_000).toFixed(1)} min.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
