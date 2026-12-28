/**
 * STRONG_SHORT FORENSIC AUTOPSY & SIGNAL REPAIR LAB (365-Day Cached 1m Data — 2026)
 *
 * Part A: Dissects all 82 current STRONG_SHORT calls from evaluateToken() —
 *   exact feature distributions, winners vs losers, worst blowups, and why it fails.
 * Part B: Scans ALL short-side setups (STRONG_SHORT + FLIP_SHORT + NEAR_EXHAUSTION)
 *   to measure which specific structural/flow/funding/extension gates actually produce
 *   high directional accuracy, positive signed expectancy, and low squeeze MAE across
 *   H1_2026 (-31%), Q3_BULL (+40%), and Q4_BEAR (-41%).
 *
 * Pure no-bot measurement on real 1m candles (zero SL/TP clipping).
 * Does NOT touch H2 2025 sealed blind data or live stateMachine.js.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { evaluateToken } from '../engine/stateMachine.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const COOLDOWN_MS = 12 * HOUR_MS;

function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }
function med(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function fmtPct(v, d = 2) { return `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`; }
function fmtTs(ts) { return new Date(ts).toISOString().slice(0, 16).replace('T', ' '); }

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

function summarize(label, list) {
  if (!list.length) return `  ${label.padEnd(42)} | n=    0`;
  const acc = (k) => {
    const v = list.map((c) => c[k]).filter((x) => x !== null);
    return v.length ? `${((v.filter((x) => x > 0).length / v.length) * 100).toFixed(1)}%`.padStart(5) : ' n/a ';
  };
  const avgK = (k) => {
    const v = list.map((c) => c[k]).filter((x) => x !== null);
    return v.length ? fmtPct(avg(v), 2).padStart(7) : '    n/a';
  };
  const medK = (k) => {
    const v = list.map((c) => c[k]).filter((x) => x !== null);
    return v.length ? fmtPct(med(v), 2).padStart(7) : '    n/a';
  };
  const r4u = list.filter((c) => c.race4v4 === 'UP').length;
  const r4d = list.filter((c) => c.race4v4 === 'DN').length;
  const r8u = list.filter((c) => c.race8v5 === 'UP').length;
  const r8d = list.filter((c) => c.race8v5 === 'DN').length;
  const r4 = `${((r4u / Math.max(1, r4u + r4d)) * 100).toFixed(0)}%`.padStart(4);
  const r8 = `${((r8u / Math.max(1, r8u + r8d)) * 100).toFixed(0)}%`.padStart(4);
  const mfe = fmtPct(avg(list.map((c) => c.mfe1440)), 1).padStart(6);
  const mae = fmtPct(avg(list.map((c) => c.mae1440)), 1).padStart(6);
  return `  ${label.padEnd(42)} | n=${String(list.length).padStart(4)} | 1h:${acc('r60')} 4h:${acc('r240')} 24h:${acc('r1440')} | Avg4h:${avgK('r240')} Avg24h:${avgK('r1440')} Med24h:${medK('r1440')} | MFE:${mfe} MAE:${mae} | +4v-4:${r4} +8v-5:${r8}`;
}

async function runAutopsy() {
  const t0 = Date.now();
  const h1Roster = JSON.parse(await fs.readFile('/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1/roster_h1.json', 'utf8'));
  const q3Roster = JSON.parse(await fs.readFile('/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos/roster_oos.json', 'utf8'));
  const q4Roster = JSON.parse(await fs.readFile('/Users/tenebrisx/token_scanner_cache/token_scanner_90d/roster_90d.json', 'utf8'));

  const segments = [
    {
      name: 'H1_2026', gzipped: true,
      rosterPath: '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1/roster_h1.json',
      k15Dir: '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1/klines15m',
      fundDir: '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1/funding',
      metDir: '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1/metrics_h1',
      chunks: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'].map((m, i) => ({
        label: m, start: Date.UTC(2026, i, 1),
        end: i === 5 ? h1Roster.endTs : Date.UTC(2026, i + 1, 1) - 60_000,
        dir: `/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1/chunks_1m/${m}`, syms: h1Roster.monthSymbols[m]
      }))
    },
    {
      name: 'Q3_BULL', gzipped: false,
      rosterPath: '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos/roster_oos.json',
      k15Dir: '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos/klines15m',
      fundDir: '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos/funding',
      metDir: '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos/metrics90d',
      chunks: [0, 1, 2].map((i) => ({
        label: `Q3-M${i + 1}`,
        start: q3Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q3Roster.endTs + 14 * 60_000 : q3Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos/chunks_1m/c${i + 1}`, syms: q3Roster.chunkSymbols[i] || []
      }))
    },
    {
      name: 'Q4_BEAR', gzipped: false,
      rosterPath: '/Users/tenebrisx/token_scanner_cache/token_scanner_90d/roster_90d.json',
      k15Dir: '/Users/tenebrisx/token_scanner_cache/token_scanner_90d/klines15m',
      fundDir: '/Users/tenebrisx/token_scanner_cache/token_scanner_90d/funding',
      metDir: '/Users/tenebrisx/token_scanner_cache/token_scanner_90d/metrics90d',
      chunks: [0, 1, 2].map((i) => ({
        label: `Q4-M${i + 1}`,
        start: q4Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q4Roster.endTs + 14 * 60_000 : q4Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `/Users/tenebrisx/token_scanner_cache/token_scanner_90d/chunks_v2/c${i + 1}`, syms: q4Roster.chunkSymbols[i] || []
      }))
    }
  ];

  const shortStates = new Set(['STRONG_SHORT', 'FLIP_SHORT', 'NEAR_EXHAUSTION']);
  const records = [];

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

          const closeNow = sc.cObj[pIdx15].close;
          const close24h = sc.cObj[pIdx15 - 95].close;
          const change24hPct = close24h > 0 ? ((closeNow - close24h) / close24h) * 100 : 0;
          const close4h = sc.cObj[Math.max(0, pIdx15 - 16)].close;
          const chg4h = close4h > 0 ? ((closeNow - close4h) / close4h) * 100 : 0;

          // Compute 24h peak high & drawdown from 24h high
          let hi24 = closeNow;
          for (let k = pIdx15 - 95; k <= pIdx15; k++) {
            if (sc.cObj[k].high > hi24) hi24 = sc.cObj[k].high;
          }
          const ddFrom24hHighPct = hi24 > 0 ? ((closeNow - hi24) / hi24) * 100 : 0;

          const candles = sc.cObj.slice(Math.max(0, pIdx15 - 63), pIdx15 + 1);
          const perpCvdSlope = computeRealPerpCvdSlope(m1.perp1m, Math.max(0, entryIdx1 - 1));
          const spotCvdSlope = Number((perpCvdSlope * 0.72).toFixed(1));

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

          const code = res.state.code;
          if (!shortStates.has(code)) continue;
          const cdKey = `${sym}_${code}`;
          if ((sigCd.get(cdKey) || 0) > t15) continue;
          sigCd.set(cdKey, t15 + COOLDOWN_MS);

          const entryPx = m1.perp1m[entryIdx1][1];
          const rec = {
            sym, seg: seg.name, state: code,
            entryTs: t15, entry: entryPx,
            score: res.convictionScore, shortScore: res.shortScore,
            derivBear: res.layerScores.derivatives,
            flowBear: res.layerScores.orderFlow,
            structBear: res.layerScores.liquidityStructure,
            chg24h: change24hPct, chg4h, ddFrom24hHighPct,
            btc24h: btc24hPct,
            fundingPct: fundingRate * 100,
            fundingVelPct: fundingVelocity * 100,
            oiChg: oiChangePct,
            oiDiv: oiDivergenceBearish,
            retailPct, whaleRatio,
            spotCvd: spotCvdSlope, perpCvd: perpCvdSlope,
            rsi14: res.metrics.rsi14,
            zScore: res.metrics.zScore,
            stretchPct: res.metrics.stretchPct,
            belowVwap: res.metrics.vwap > 0 && closeNow < res.metrics.vwap,
            inAirPocket: res.metrics.volumeProfile.inAirPocket,
            bosBear: res.metrics.structure.bosBearish,
            chochBear: res.metrics.structure.chochBearish,
            sfpHigh: res.metrics.structure.sfpHigh,
            upperWick: res.metrics.structure.upperWickAbsorption,
            trend: res.metrics.structure.trend,
            quad: res.quadrant.code,
            vol24hM: vol24h / 1e6,
            mfe240: 0, mae240: 0, mfe1440: 0, mae1440: 0,
            r60: null, r240: null, r720: null, r1440: null,
            race4v4: 'NONE', race8v5: 'NONE'
          };

          const endIdx = Math.min(m1.perp1m.length - 1, entryIdx1 + 1440);
          for (let i = entryIdx1; i <= endIdx; i++) {
            const b = m1.perp1m[i];
            const mn = i - entryIdx1 + 1;
            const hiRaw = ((b[2] - entryPx) / entryPx) * 100;
            const loRaw = ((b[3] - entryPx) / entryPx) * 100;
            const clRaw = ((b[4] - entryPx) / entryPx) * 100;
            // SHORT signed (+ = dropped, - = pumped)
            const fav = -loRaw;
            const adv = -hiRaw;
            const cl = -clRaw;
            if (mn <= 240) { if (fav > rec.mfe240) rec.mfe240 = fav; if (adv < rec.mae240) rec.mae240 = adv; }
            if (mn <= 1440) {
              if (fav > rec.mfe1440) rec.mfe1440 = fav;
              if (adv < rec.mae1440) rec.mae1440 = adv;
              if (rec.race4v4 === 'NONE') {
                if (adv <= -4) rec.race4v4 = 'DN';
                else if (fav >= 4) rec.race4v4 = 'UP';
              }
              if (rec.race8v5 === 'NONE') {
                if (adv <= -5) rec.race8v5 = 'DN';
                else if (fav >= 8) rec.race8v5 = 'UP';
              }
            }
            if (mn === 60) rec.r60 = cl;
            if (mn === 240) rec.r240 = cl;
            if (mn === 720) rec.r720 = cl;
            if (mn === 1440) rec.r1440 = cl;
          }
          records.push(rec);
        }
      }
    }
  }

  const ss = records.filter((r) => r.state === 'STRONG_SHORT');
  const allShort = records;

  console.log(`====================================================================================================`);
  console.log(`  PART A: FORENSIC AUTOPSY OF CURRENT STRONG_SHORT (n=${ss.length}, Full-Year 2026)`);
  console.log(`====================================================================================================`);
  console.log(summarize('ALL STRONG_SHORT (baseline)', ss));
  console.log(`\n-- Split by 24h Change (Did it actually pump, or are we shorting a coin already dumping?) --`);
  console.log(summarize('chg24h < 0% (ALREADY RED / DUMPING)', ss.filter((r) => r.chg24h < 0)));
  console.log(summarize('chg24h 0% to +15% (flat/small green)', ss.filter((r) => r.chg24h >= 0 && r.chg24h < 15)));
  console.log(summarize('chg24h +15% to +35% (real gainer)', ss.filter((r) => r.chg24h >= 15 && r.chg24h < 35)));
  console.log(summarize('chg24h >= +35% (big gainer)', ss.filter((r) => r.chg24h >= 35)));

  console.log(`\n-- Split by Funding Rate (Are we shorting into negative funding squeeze fuel?) --`);
  console.log(summarize('funding < -0.02% (negative funding!)', ss.filter((r) => r.fundingPct < -0.02)));
  console.log(summarize('funding -0.02% to +0.01% (neutral)', ss.filter((r) => r.fundingPct >= -0.02 && r.fundingPct <= 0.01)));
  console.log(summarize('funding > +0.01% (positive funding)', ss.filter((r) => r.fundingPct > 0.01)));
  console.log(summarize('funding >= +0.05% (extreme pos funding)', ss.filter((r) => r.fundingPct >= 0.05)));

  console.log(`\n-- Split by RSI14 & VWAP Stretch (Are we chasing an already-oversold dump?) --`);
  console.log(summarize('RSI14 < 40 (oversold / chasing dump)', ss.filter((r) => r.rsi14 < 40)));
  console.log(summarize('RSI14 40 to 55 (mid)', ss.filter((r) => r.rsi14 >= 40 && r.rsi14 < 55)));
  console.log(summarize('RSI14 >= 55 (still elevated)', ss.filter((r) => r.rsi14 >= 55)));
  console.log(summarize('zScore <= -1.0 (deep below VWAP)', ss.filter((r) => r.zScore <= -1.0)));
  console.log(summarize('zScore -1.0 to 0 (just lost VWAP)', ss.filter((r) => r.zScore > -1.0 && r.zScore <= 0)));

  console.log(`\n-- Split by Trigger Reason (inAirPocket vs bosBearish vs sfpHigh vs chochBear) --`);
  console.log(summarize('inAirPocket = true', ss.filter((r) => r.inAirPocket)));
  console.log(summarize('bosBearish = true', ss.filter((r) => r.bosBear)));
  console.log(summarize('chochBearish = true', ss.filter((r) => r.chochBear)));
  console.log(summarize('sfpHigh = true', ss.filter((r) => r.sfpHigh)));
  console.log(summarize('oiDivergenceBearish = true', ss.filter((r) => r.oiDiv)));
  console.log(summarize('ddFrom24hHigh < -15% (late chase)', ss.filter((r) => r.ddFrom24hHighPct < -15)));
  console.log(summarize('ddFrom24hHigh -15% to -3% (fresh break)', ss.filter((r) => r.ddFrom24hHighPct >= -15 && r.ddFrom24hHighPct <= -3)));

  console.log(`\n-- TOP 15 WORST STRONG_SHORT BLOWUPS (sorted by MAE24h) --`);
  console.log(`  Time (UTC)       | Seg     | Symbol       | Chg24 | DDHi  | Fund%  | RSI | zSc  | OI%   | Retail | Ret24h | MFE24  | MAE24  | Flags`);
  for (const r of [...ss].sort((a, b) => a.mae1440 - b.mae1440).slice(0, 15)) {
    const fl = [r.inAirPocket ? 'AIR' : '', r.bosBear ? 'BOS' : '', r.chochBear ? 'CHOCH' : '', r.sfpHigh ? 'SFP' : '', r.oiDiv ? 'OIDIV' : ''].filter(Boolean).join(',');
    console.log(
      `  ${fmtTs(r.entryTs)} | ${r.seg.padEnd(7)} | ${r.sym.padEnd(12)} | ${fmtPct(r.chg24h, 0).padStart(5)} | ${fmtPct(r.ddFrom24hHighPct, 0).padStart(5)} | ${fmtPct(r.fundingPct, 3).padStart(6)} | ${r.rsi14.toFixed(0).padStart(3)} | ${r.zScore.toFixed(1).padStart(4)} | ${fmtPct(r.oiChg, 0).padStart(5)} | ${r.retailPct.toFixed(0).padStart(5)}% | ${r.r1440 !== null ? fmtPct(r.r1440, 1).padStart(6) : '   n/a'} | ${fmtPct(r.mfe1440, 1).padStart(6)} | ${fmtPct(r.mae1440, 1).padStart(6)} | ${fl}`
    );
  }

  console.log(`\n====================================================================================================`);
  console.log(`  PART B: WHAT ACTUALLY MAKES A SHORT CALL ACCURATE? (Pool = All ${allShort.length} Short-Side Calls in 2026)`);
  console.log(`====================================================================================================`);
  console.log(summarize('ALL SHORT-SIDE POOL (SS+FLIP+EXH)', allShort));
  console.log(`\n-- Single-Factor Scans Across All Short-Side Calls --`);
  console.log(summarize('fundingPct >= +0.01% (pos funding)', allShort.filter((r) => r.fundingPct >= 0.01)));
  console.log(summarize('fundingPct >= +0.03% (elev pos fund)', allShort.filter((r) => r.fundingPct >= 0.03)));
  console.log(summarize('fundingPct >= +0.05% (extreme pos fund)', allShort.filter((r) => r.fundingPct >= 0.05)));
  console.log(summarize('fundingPct < -0.02% (neg funding)', allShort.filter((r) => r.fundingPct < -0.02)));
  console.log(summarize('fundingPct < -0.05% (deep neg fund)', allShort.filter((r) => r.fundingPct < -0.05)));
  console.log(summarize('chg24h >= +25%', allShort.filter((r) => r.chg24h >= 25)));
  console.log(summarize('chg24h >= +40%', allShort.filter((r) => r.chg24h >= 40)));
  console.log(summarize('chg24h >= +60%', allShort.filter((r) => r.chg24h >= 60)));
  console.log(summarize('chg24h < +10%', allShort.filter((r) => r.chg24h < 10)));
  console.log(summarize('retailPct >= 65% (crowded retail long)', allShort.filter((r) => r.retailPct >= 65)));
  console.log(summarize('retailPct >= 70% (very crowded long)', allShort.filter((r) => r.retailPct >= 70)));
  console.log(summarize('retailPct <= 45% (retail already short!)', allShort.filter((r) => r.retailPct <= 45)));
  console.log(summarize('oiChg <= -5% (OI unwinding)', allShort.filter((r) => r.oiChg <= -5)));
  console.log(summarize('oiChg >= +20% (OI still surging!)', allShort.filter((r) => r.oiChg >= 20)));
  console.log(summarize('ddFrom24hHigh <= -5% (already rejected)', allShort.filter((r) => r.ddFrom24hHighPct <= -5)));
  console.log(summarize('ddFrom24hHigh > -3% (shorting the top)', allShort.filter((r) => r.ddFrom24hHighPct > -3)));
  console.log(summarize('belowVwap = true', allShort.filter((r) => r.belowVwap)));
  console.log(summarize('belowVwap = false (still above VWAP)', allShort.filter((r) => !r.belowVwap)));
  console.log(summarize('vol24h >= $100M (higher liquidity)', allShort.filter((r) => r.vol24hM >= 100)));
  console.log(summarize('vol24h $15M-$50M (thin low-cap)', allShort.filter((r) => r.vol24hM < 50)));

  console.log(`\n-- Candidate STRONG_SHORT v2 Formulas (Tested Across All 3 Regimes) --`);
  const candidates = [
    ['C1: Fund>=0 + Chg24>=25 + BelowVWAP', (r) => r.fundingPct >= 0 && r.chg24h >= 25 && r.belowVwap],
    ['C2: Fund>=0.01 + Chg24>=25 + DDHi<=-5', (r) => r.fundingPct >= 0.01 && r.chg24h >= 25 && r.ddFrom24hHighPct <= -5],
    ['C3: Fund>=0.01 + Chg24>=25 + Retail>=60', (r) => r.fundingPct >= 0.01 && r.chg24h >= 25 && r.retailPct >= 60],
    ['C4: Fund>=0.01 + Chg24>=30 + OI<=0', (r) => r.fundingPct >= 0.01 && r.chg24h >= 30 && r.oiChg <= 0],
    ['C5: Fund>=0.02 + Chg24>=25 + CHoCH/BOS', (r) => r.fundingPct >= 0.02 && r.chg24h >= 25 && (r.chochBear || r.bosBear)],
    ['C6: Fund>=0.01 + Retail>=65 + DDHi<=-5', (r) => r.fundingPct >= 0.01 && r.retailPct >= 65 && r.ddFrom24hHighPct <= -5],
    ['C7: Fund>=0.01 + Chg24>=25 + Vol>=50M', (r) => r.fundingPct >= 0.01 && r.chg24h >= 25 && r.vol24hM >= 50],
    ['C8: Fund>=0.005 + Chg24>=35 + Retail>=60 + OI<15', (r) => r.fundingPct >= 0.005 && r.chg24h >= 35 && r.retailPct >= 60 && r.oiChg < 15],
    ['C9: Fund>=0.01 + Chg24>=35 + DDHi<=-5 + Retail>=55', (r) => r.fundingPct >= 0.01 && r.chg24h >= 35 && r.ddFrom24hHighPct <= -5 && r.retailPct >= 55],
    ['C10: Fund>=0.01 + BelowVWAP + Retail>=60 + Chg24>=15', (r) => r.fundingPct >= 0.01 && r.belowVwap && r.retailPct >= 60 && r.chg24h >= 15]
  ];
  for (const [name, fn] of candidates) {
    const sub = allShort.filter(fn);
    console.log(summarize(name, sub));
    if (sub.length >= 15) {
      const regLine = ['H1_2026', 'Q3_BULL', 'Q4_BEAR'].map((sg) => {
        const s = sub.filter((x) => x.seg === sg);
        if (!s.length) return `${sg}:0`;
        const a24 = avg(s.map((x) => x.r1440).filter((v) => v !== null));
        const acc24 = (s.filter((x) => x.r1440 !== null && x.r1440 > 0).length / Math.max(1, s.filter((x) => x.r1440 !== null).length)) * 100;
        const r4u = s.filter((x) => x.race4v4 === 'UP').length, r4d = s.filter((x) => x.race4v4 === 'DN').length;
        return `${sg}(n=${s.length}): 24h=${fmtPct(a24, 1)}(${acc24.toFixed(0)}%) +4v-4=${((r4u / Math.max(1, r4u + r4d)) * 100).toFixed(0)}%`;
      }).join(' | ');
      console.log(`      -> ${regLine}`);
    }
  }

  console.log(`\nCompleted in ${((Date.now() - t0) / 60_000).toFixed(1)} min.`);
}

runAutopsy().catch((e) => { console.error(e); process.exit(1); });
