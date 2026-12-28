/**
 * V11 STRONG_SHORT — FULL-YEAR 2026 PORTFOLIO PnL BACKTEST (1m Causal Simulation)
 *
 * Tests V11-volume STRONG_SHORT signals (raw V11 vs refined V11.2 indicator metric)
 * across 5 exit strategies on real 1m candles across full-year 2026:
 *   H1_2026 (-31% BTC) | Q3_BULL (+40% BTC) | Q4_BEAR (-41% BTC)
 *
 * Portfolio Model (100% causal, real 1m execution):
 *   - Start equity: $1,000
 *   - Margin per trade: 10% of equity at 3x leverage (30% notional per slot), max 5 concurrent slots
 *   - REAL cost: 0.20% round-trip (fee+slip) | STRESS cost: 0.40% round-trip
 *   - Tracks: Final Equity, Total Return %, Trades, Win%, PF, Max DD %, Liqs, H1/Q3/Q4 PnL, Pure Indicator Acc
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

function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }
function med(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function fmtPct(v, d = 1) { return `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`; }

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

// Original V11 score
function computeScoreV11(f) {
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

// Refined V11.2 score (fixes the 4 leaks found in dissection while preserving high call volume)
function computeScoreV11_2(f) {
  let s = 42;
  // 1. Prior pump room
  if (f.chg24h >= 40) s += 15;
  else if (f.chg24h >= 25) s += 11;
  else if (f.chg24h >= 15) s += 6;
  else if (f.chg24h < 0) s -= 22;

  // 2. Funding: reward neutral/mild-neg distribution, heavily penalize pos-funding hype
  if (f.fundingPct >= -0.15 && f.fundingPct <= 0.005) s += 13;
  else if (f.fundingPct > 0.005 && f.fundingPct <= 0.015) s += 4;
  else if (f.fundingPct >= 0.03) s -= 22;
  if (f.fundingPct <= -0.20) s -= 30;

  // 3. OI dynamics (reward divergence & unwind, punish surging leverage)
  if (f.oiDiv) s += 14;
  if (f.oiChg <= -5) s += 10;
  else if (f.oiChg <= -1) s += 4;
  if (f.oiChg >= 15) s -= 20;
  else if (f.oiChg >= 8) s -= 8;

  // 4. Crowded retail long fuel
  if (f.retailPct >= 68) s += 12;
  else if (f.retailPct >= 60) s += 6;
  else if (f.retailPct <= 45) s -= 8;

  // 5. Structure & rejection (FIX: reward <-10% off 24h high, penalize -3..-10% dip-buy trap)
  if (f.ddFrom24hHigh <= -10) s += 10;
  else if (f.ddFrom24hHigh <= -3 && f.ddFrom24hHigh > -10) s -= 6;
  if (f.hrsSinceHigh >= 6) s += 6;
  else if (f.hrsSinceHigh >= 2) s += 2;
  if (f.upperWick) s += 8;
  if (f.sfpHigh) s += 5;
  if (f.belowVwap && f.zScore > -1.0) s += 6;

  // 6. Order flow & anti-chase (FIX: penalize 1h panic chase chg1h <= -2% & BOS/oversold)
  if (f.spotCvd <= -15) s += 8;
  else if (f.spotCvd <= -6) s += 4;
  if (f.chg1h <= -2.0) s -= 16;
  else if (f.chg1h <= -1.0) s -= 6;
  if (f.rsi14 < 45) s -= 20;
  else if (f.rsi14 >= 55) s += 5;
  if (f.zScore <= -1.0) s -= 20;
  if (f.bosBear) s -= 15;
  if (f.chochBear) s -= 10;

  return Math.max(0, Math.min(100, Math.round(s)));
}

// Simulate a single SHORT trade on 1m bars under 5 exit strategies
function simExits1m(perp1m, entryIdx1, atrPct) {
  const entryPx = perp1m[entryIdx1][1];
  const endIdx = Math.min(perp1m.length - 1, entryIdx1 + 1440);

  const strategies = {
    STATIC_6_4:     { done: false, pnl: 0, exitTs: 0, reason: 'TIME', liq: false },
    STATIC_12_6:    { done: false, pnl: 0, exitTs: 0, reason: 'TIME', liq: false },
    WIDE_15_10:     { done: false, pnl: 0, exitTs: 0, reason: 'TIME', liq: false },
    BE_TRAIL_8SL:   { done: false, pnl: 0, exitTs: 0, reason: 'TIME', liq: false, sl: -8.0, mfe: 0, trailOn: false },
    SCALE_TRAIL_10: { done: false, pnl: 0, exitTs: 0, reason: 'TIME', liq: false, sl: -10.0, mfe: 0, scaled: false, realized: 0, rem: 1.0 }
  };

  let lastCl = 0, lastTs = perp1m[entryIdx1][0];
  let r240 = null, r1440 = null, mfe24 = 0, mae24 = 0;

  for (let i = entryIdx1; i <= endIdx; i++) {
    const b = perp1m[i];
    const mn = i - entryIdx1 + 1;
    const ts = b[0];
    const hiRaw = ((b[2] - entryPx) / entryPx) * 100;
    const loRaw = ((b[3] - entryPx) / entryPx) * 100;
    const clRaw = ((b[4] - entryPx) / entryPx) * 100;
    const fav = -loRaw; // drop = profit for short
    const adv = -hiRaw; // pump = loss for short
    const cl = -clRaw;
    lastCl = cl;
    lastTs = ts;

    if (fav > mfe24) mfe24 = fav;
    if (adv < mae24) mae24 = adv;
    if (mn === 240) r240 = cl;
    if (mn === 1440) r1440 = cl;

    // 1. STATIC_6_4
    const s1 = strategies.STATIC_6_4;
    if (!s1.done) {
      if (adv <= -4) { s1.done = true; s1.pnl = -4; s1.exitTs = ts; s1.reason = 'SL'; }
      else if (fav >= 6) { s1.done = true; s1.pnl = 6; s1.exitTs = ts; s1.reason = 'TP'; }
    }

    // 2. STATIC_12_6
    const s2 = strategies.STATIC_12_6;
    if (!s2.done) {
      if (adv <= -6) { s2.done = true; s2.pnl = -6; s2.exitTs = ts; s2.reason = 'SL'; }
      else if (fav >= 12) { s2.done = true; s2.pnl = 12; s2.exitTs = ts; s2.reason = 'TP'; }
    }

    // 3. WIDE_15_10
    const s3 = strategies.WIDE_15_10;
    if (!s3.done) {
      if (adv <= -10) { s3.done = true; s3.pnl = -10; s3.exitTs = ts; s3.reason = 'SL'; }
      else if (fav >= 15) { s3.done = true; s3.pnl = 15; s3.exitTs = ts; s3.reason = 'TP'; }
    }

    // 4. BE_TRAIL_8SL: SL -8%, BE at +4%, trail 3.5% behind MFE once MFE >= +6%
    const s4 = strategies.BE_TRAIL_8SL;
    if (!s4.done) {
      // Check stop first (conservative intrabar ordering)
      if (adv <= s4.sl) {
        s4.done = true; s4.pnl = s4.sl; s4.exitTs = ts; s4.reason = s4.trailOn ? 'TRAIL' : (s4.sl >= 0 ? 'BE' : 'SL');
      } else {
        if (fav > s4.mfe) s4.mfe = fav;
        if (s4.mfe >= 4 && s4.sl < 0.2) s4.sl = 0.2; // move to BE+fees
        if (s4.mfe >= 6) {
          s4.trailOn = true;
          const tr = s4.mfe - 3.5;
          if (tr > s4.sl) s4.sl = tr;
        }
      }
    }

    // 5. SCALE_TRAIL_10: SL -10%, scale 50% at +6% & move SL to BE, trail rest 4.0% behind MFE once MFE >= +8%
    const s5 = strategies.SCALE_TRAIL_10;
    if (!s5.done) {
      if (adv <= s5.sl) {
        s5.done = true;
        s5.pnl = s5.realized + s5.rem * s5.sl;
        s5.exitTs = ts;
        s5.reason = s5.scaled ? 'TRAIL' : 'SL';
      } else {
        if (fav > s5.mfe) s5.mfe = fav;
        if (!s5.scaled && fav >= 6) {
          s5.scaled = true;
          s5.realized += 0.5 * 6;
          s5.rem = 0.5;
          s5.sl = 0.2;
        }
        if (s5.mfe >= 8) {
          const tr = s5.mfe - 4.0;
          if (tr > s5.sl) s5.sl = tr;
        }
      }
    }
  }

  for (const [k, st] of Object.entries(strategies)) {
    if (!st.done) {
      st.done = true;
      st.exitTs = lastTs;
      st.pnl = k === 'SCALE_TRAIL_10' ? (st.realized + st.rem * lastCl) : lastCl;
      if (st.pnl <= -33) st.liq = true;
    }
  }

  return { r240, r1440, mfe24, mae24, strategies };
}

function runPortfolio(signals, stratKey, rtCostPct) {
  // Sort chronologically by entryTs, enforce max 5 concurrent open slots & no duplicate symbol open
  const sorted = [...signals].sort((a, b) => a.entryTs - b.entryTs);
  let equity = 1000;
  let peakEq = 1000;
  let maxDd = 0;
  let open = []; // { sym, exitTs, pnlDollar, seg }
  const closed = [];
  const segPnl = { H1_2026: 0, Q3_BULL: 0, Q4_BEAR: 0 };
  let liqs = 0;

  const flushUpTo = (ts) => {
    const still = [];
    const closing = [];
    for (const p of open) {
      if (p.exitTs <= ts) closing.push(p);
      else still.push(p);
    }
    closing.sort((a, b) => a.exitTs - b.exitTs);
    for (const p of closing) {
      equity += p.pnlDollar;
      segPnl[p.seg] = (segPnl[p.seg] || 0) + p.pnlDollar;
      closed.push(p);
      if (equity > peakEq) peakEq = equity;
      const dd = ((peakEq - equity) / peakEq) * 100;
      if (dd > maxDd) maxDd = dd;
    }
    open = still;
  };

  for (const sig of sorted) {
    flushUpTo(sig.entryTs);
    if (equity <= 50) break;
    if (open.length >= 5) continue;
    if (open.some((p) => p.sym === sig.sym)) continue;

    const st = sig.strategies[stratKey];
    const netPct = st.pnl - rtCostPct;
    const notional = equity * 0.10 * 3; // 10% margin * 3x leverage = 30% notional
    const pnlDollar = notional * (netPct / 100);
    if (st.liq || netPct <= -33) liqs++;

    open.push({ sym: sig.sym, seg: sig.seg, exitTs: st.exitTs, netPct, pnlDollar });
  }
  flushUpTo(Infinity);

  const wins = closed.filter((t) => t.pnlDollar > 0);
  const losses = closed.filter((t) => t.pnlDollar <= 0);
  const gp = wins.reduce((a, b) => a + b.pnlDollar, 0);
  const gl = Math.abs(losses.reduce((a, b) => a + b.pnlDollar, 0));
  return {
    equity,
    retPct: ((equity - 1000) / 1000) * 100,
    trades: closed.length,
    wr: closed.length ? (wins.length / closed.length) * 100 : 0,
    pf: gl > 0 ? gp / gl : (gp > 0 ? 9.99 : 0),
    avgPct: avg(closed.map((t) => t.netPct)),
    maxDd,
    liqs,
    segPnl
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

  const TIERS = {
    V11_RAW:        { list: [], cd: new Map(), test: (f) => f.scoreV11 >= 78 && f.zScore > -1.0 && f.rsi14 >= 45 },
    V11_2_HIGHVOL:  { list: [], cd: new Map(), test: (f) => f.scoreV11_2 >= 72 && f.zScore > -1.0 && f.rsi14 >= 45 && f.fundingPct < 0.03 && f.oiChg < 15 && f.chg1h > -2.0 },
    V11_2_REFINED:  { list: [], cd: new Map(), test: (f) => f.scoreV11_2 >= 78 && f.zScore > -1.0 && f.rsi14 >= 45 && f.fundingPct < 0.03 && f.oiChg < 15 && f.chg1h > -2.0 },
    V11_2_SELECT:   { list: [], cd: new Map(), test: (f) => f.scoreV11_2 >= 84 && f.zScore > -1.0 && f.rsi14 >= 45 && f.fundingPct < 0.03 && f.oiChg < 15 && f.chg1h > -2.0 }
  };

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

          const close4h = sc.cObj[Math.max(0, pIdx15 - 16)].close;
          const close1h = sc.cObj[Math.max(0, pIdx15 - 4)].close;
          const chg1h = close1h > 0 ? ((closeNow - close1h) / close1h) * 100 : 0;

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

          if (res.vetoes.some((v) => v.blocks === 'SHORT')) continue;

          const feat = {
            chg24h: change24hPct, chg1h, ddFrom24hHigh, hrsSinceHigh,
            fundingPct: fundingRate * 100,
            oiChg: oiChangePct, oiDiv: oiDivergenceBearish,
            retailPct, spotCvd: spotCvdSlope,
            rsi14: res.metrics.rsi14, zScore: res.metrics.zScore,
            atrPct: res.metrics.volRegime.atrPct,
            belowVwap: res.metrics.vwap > 0 && closeNow < res.metrics.vwap,
            inAirPocket: res.metrics.volumeProfile.inAirPocket,
            bosBear: res.metrics.structure.bosBearish,
            chochBear: res.metrics.structure.chochBearish,
            sfpHigh: res.metrics.structure.sfpHigh,
            upperWick: res.metrics.structure.upperWickAbsorption
          };
          feat.scoreV11 = computeScoreV11(feat);
          feat.scoreV11_2 = computeScoreV11_2(feat);

          let sim = null;
          for (const [tk, tier] of Object.entries(TIERS)) {
            if (!tier.test(feat)) continue;
            if ((tier.cd.get(sym) || 0) > t15) continue;
            tier.cd.set(sym, t15 + COOLDOWN_MS);
            if (!sim) sim = simExits1m(m1.perp1m, entryIdx1, feat.atrPct);
            tier.list.push({ seg: seg.name, sym, entryTs: t15, ...sim });
          }
        }
      }
    }
  }

  const STRATS = ['STATIC_6_4', 'STATIC_12_6', 'WIDE_15_10', 'BE_TRAIL_8SL', 'SCALE_TRAIL_10'];

  console.log(`===================================================================================================================================`);
  console.log(`  FULL-YEAR 2026 PnL BACKTEST — V11 vs V11.2 STRONG_SHORT ($1,000 Start | 3x Lev | 10% Margin/Slot | Max 5 Slots | 1m Causal)`);
  console.log(`===================================================================================================================================`);

  for (const [tk, tier] of Object.entries(TIERS)) {
    const arr = tier.list;
    const v4 = arr.map((c) => c.r240).filter((x) => x !== null);
    const v24 = arr.map((c) => c.r1440).filter((x) => x !== null);
    const acc4 = (v4.filter((x) => x > 0).length / Math.max(1, v4.length)) * 100;
    const acc24 = (v24.filter((x) => x > 0).length / Math.max(1, v24.length)) * 100;

    console.log(`\n>>> ${tk} | Raw Signals: ${arr.length} | Pure Acc: 4h ${acc4.toFixed(1)}% / 24h ${acc24.toFixed(1)}% | Avg24h ${fmtPct(avg(v24), 2)} | Med24h ${fmtPct(med(v24), 2)} | MFE ${fmtPct(avg(arr.map((c) => c.mfe24)), 1)} / MAE ${fmtPct(avg(arr.map((c) => c.mae24)), 1)}`);
    console.log(`  Exit Strategy  | Cost   | Trades |  WR%  |  PF  | Final Eq  | Total PnL | MaxDD | Liqs | H1_2026   | Q3_BULL   | Q4_BEAR`);
    for (const sk of STRATS) {
      for (const [cLabel, cCost] of [['REAL  ', 0.20], ['STRESS', 0.40]]) {
        const r = runPortfolio(arr, sk, cCost);
        console.log(
          `  ${sk.padEnd(14)} | ${cLabel} | ${String(r.trades).padStart(6)} | ${r.wr.toFixed(1).padStart(5)}% | ${r.pf.toFixed(2).padStart(4)} | $${r.equity.toFixed(0).padStart(8)} | ${fmtPct(r.retPct, 1).padStart(9)} | ${r.maxDd.toFixed(1).padStart(4)}% | ${String(r.liqs).padStart(4)} | ${(r.segPnl.H1_2026 >= 0 ? '+$' : '-$') + Math.abs(r.segPnl.H1_2026).toFixed(0).padStart(6)} | ${(r.segPnl.Q3_BULL >= 0 ? '+$' : '-$') + Math.abs(r.segPnl.Q3_BULL).toFixed(0).padStart(6)} | ${(r.segPnl.Q4_BEAR >= 0 ? '+$' : '-$') + Math.abs(r.segPnl.Q4_BEAR).toFixed(0).padStart(6)}`
        );
      }
    }
  }

  console.log(`\nCompleted in ${((Date.now() - t0) / 60_000).toFixed(1)} min.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
