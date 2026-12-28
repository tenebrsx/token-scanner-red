/**
 * V11 STRONG_SHORT — FULL-YEAR 2026 PnL BACKTEST WITH SMART TP & SMART SL (1m Causal)
 *
 * Tests V11_RAW, V11_2_REFINED, V11_2_SELECT, and V11_SCORE95 with 3 Smart Short Exit profiles:
 *   - SMART_BALANCED : Structure+ATR SL (4.5-11%), Squeeze Cut, Stall Cut, TP1 7.5%/TP2 14%, 3-tier trail, Climax+Flow TP
 *   - SMART_BREATH   : Wider breathing room (no Stall Cut, wider trail, TP1 8%/no TP2, uncapped runner, Squeeze Cut @ -3.5%)
 *   - SMART_TIGHT_SL : Faster squeeze protection (SL 4-8%, Squeeze Cut @ -2.0%, Stall Cut @ 60m, BE @ +3.5%, TP1 6.5%)
 *
 * Portfolio: $1,000 Start | 3x Lev | 10% Margin/Slot (30% notional) | Max 5 concurrent slots | REAL & STRESS
 * Does NOT touch H2 2025 sealed blind data or live src/engine/stateMachine.js.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { evaluateToken } from '../engine/stateMachine.js';
import {
  DEFAULT_SMART_SHORT_CFG,
  computeSmartShortSl,
  initSmartShortState,
  stepSmartShortExit
} from './smartShortExitEngine.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const COOLDOWN_MS = 12 * HOUR_MS;

function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }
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

function computeScoreV11_2(f) {
  let s = 42;
  if (f.chg24h >= 40) s += 15;
  else if (f.chg24h >= 25) s += 11;
  else if (f.chg24h >= 15) s += 6;
  else if (f.chg24h < 0) s -= 22;

  if (f.fundingPct >= -0.15 && f.fundingPct <= 0.005) s += 13;
  else if (f.fundingPct > 0.005 && f.fundingPct <= 0.015) s += 4;
  else if (f.fundingPct >= 0.03) s -= 22;
  if (f.fundingPct <= -0.20) s -= 30;

  if (f.oiDiv) s += 14;
  if (f.oiChg <= -5) s += 10;
  else if (f.oiChg <= -1) s += 4;
  if (f.oiChg >= 15) s -= 20;
  else if (f.oiChg >= 8) s -= 8;

  if (f.retailPct >= 68) s += 12;
  else if (f.retailPct >= 60) s += 6;
  else if (f.retailPct <= 45) s -= 8;

  if (f.ddFrom24hHigh <= -10) s += 10;
  else if (f.ddFrom24hHigh <= -3 && f.ddFrom24hHigh > -10) s -= 6;
  if (f.hrsSinceHigh >= 6) s += 6;
  else if (f.hrsSinceHigh >= 2) s += 2;
  if (f.upperWick) s += 8;
  if (f.sfpHigh) s += 5;
  if (f.belowVwap && f.zScore > -1.0) s += 6;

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

const PROFILES = {
  SMART_BALANCED: { ...DEFAULT_SMART_SHORT_CFG },
  SMART_BREATH: {
    ...DEFAULT_SMART_SHORT_CFG,
    slAtrMult: 2.6, slMinPct: 5.5, slMaxPct: 12.0,
    enableSqueezeCut: true, squeezeMinLossPct: 3.5, squeezeTaker5mMin: 30, squeezeVolMult: 2.0,
    enableStallCut: false,
    beTriggerPct: 5.0, beLockPct: 0.25,
    tp1Pct: 8.5, tp1ScaleFrac: 0.35, tp1LockSlPct: 3.0,
    tp2ScaleFrac: 0, // uncapped 65% runner!
    trailStartPct: 6.5, trailGivebackLow: 0.42, trailGivebackHigh: 0.28, trailTightMfePct: 22.0, trailGivebackTight: 0.20,
    trailMinFloorPct: 2.8, trailMinFloorHighPct: 3.2,
    enableFlowTp: true, flowMinMfePct: 6.5, flowMinCurGainPct: 2.5, flowGivebackFrac: 0.40, flowTaker5mMin: 26
  },
  SMART_TIGHT_SL: {
    ...DEFAULT_SMART_SHORT_CFG,
    slAtrMult: 1.8, slMinPct: 4.0, slMaxPct: 8.0,
    enableSqueezeCut: true, squeezeMinLossPct: 2.0, squeezeTaker5mMin: 22, squeezeVolMult: 1.6,
    enableStallCut: true, stallMins: 60, stallMaxMfePct: 1.8, stallCurPnlMaxPct: -1.2, stallTaker15mMin: 12,
    beTriggerPct: 3.5, beLockPct: 0.25,
    tp1Pct: 6.5, tp1ScaleFrac: 0.40, tp1LockSlPct: 2.5,
    tp2Pct: 12.0, tp2ScaleFrac: 0.25, tp2LockSlPct: 7.0,
    trailStartPct: 5.0, trailGivebackLow: 0.35, trailGivebackHigh: 0.22, trailMinFloorPct: 1.8
  }
};

function runSmartSim1m(perp1m, entryIdx1, recentSwingHigh, atrPct, friction) {
  const entryPx = perp1m[entryIdx1][1] * (1 - friction.entrySlip / 100); // short sell suffers downward entry slip
  const liqPrice = entryPx * (1 + 0.31); // ~3x isolated short liq
  const endIdx = Math.min(perp1m.length - 1, entryIdx1 + 1440);

  // Pre-compute rolling 1m/5m/15m taker% and 10m avg vol for this 1440-bar window
  const out = {};
  const states = {};
  for (const [pk, cfg] of Object.entries(PROFILES)) {
    const sl = computeSmartShortSl(entryPx, recentSwingHigh, atrPct, cfg);
    states[pk] = { tr: initSmartShortState(entryPx, sl), cfg, done: false };
  }

  let volSum10 = 0;
  let net5 = 0, tot5 = 0;
  let net15 = 0, tot15 = 0;
  const ringVol10 = [];
  const ring5 = [];
  const ring15 = [];

  // Warm up rings with up to 15 prior bars
  const warmStart = Math.max(0, entryIdx1 - 15);
  for (let i = warmStart; i < entryIdx1; i++) {
    const b = perp1m[i];
    const v = b[5] || 0;
    const buy = b[6] !== undefined ? b[6] : v * 0.5;
    const net = buy - Math.max(0, v - buy);
    if (i >= entryIdx1 - 10) { ringVol10.push(v); volSum10 += v; }
    if (i >= entryIdx1 - 5) { ring5.push([net, v]); net5 += net; tot5 += v; }
    ring15.push([net, v]); net15 += net; tot15 += v;
  }

  let activeCount = Object.keys(PROFILES).length;

  for (let i = entryIdx1; i <= endIdx && activeCount > 0; i++) {
    const b = perp1m[i];
    const v = b[5] || 0;
    const buy = b[6] !== undefined ? b[6] : v * 0.5;
    const net = buy - Math.max(0, v - buy);

    ringVol10.push(v); volSum10 += v;
    if (ringVol10.length > 10) volSum10 -= ringVol10.shift();
    ring5.push([net, v]); net5 += net; tot5 += v;
    if (ring5.length > 5) { const old = ring5.shift(); net5 -= old[0]; tot5 -= old[1]; }
    ring15.push([net, v]); net15 += net; tot15 += v;
    if (ring15.length > 15) { const old = ring15.shift(); net15 -= old[0]; tot15 -= old[1]; }

    const bar = { open: b[1], high: b[2], low: b[3], close: b[4], volume: v, takerBuyVol: buy };
    const flow = {
      taker1mPct: v > 0 ? (net / v) * 100 : 0,
      taker5mPct: tot5 > 0 ? (net5 / tot5) * 100 : 0,
      taker15mPct: tot15 > 0 ? (net15 / tot15) * 100 : 0,
      avgVol10m: ringVol10.length ? volSum10 / ringVol10.length : v
    };

    for (const [pk, st] of Object.entries(states)) {
      if (st.done) continue;
      const res = stepSmartShortExit(st.tr, bar, flow, friction, liqPrice, st.cfg);
      if (res.closed) {
        st.done = true;
        activeCount--;
        const isLiq = res.exitReason === 'LIQUIDATED';
        out[pk] = {
          grossPct: isLiq ? -33.3 : res.grossPnlPct,
          reason: res.exitReason,
          exitTs: b[0],
          liq: isLiq
        };
      }
    }
  }

  // Force-close any still-open at chunk end
  const lastB = perp1m[endIdx];
  for (const [pk, st] of Object.entries(states)) {
    if (!st.done) {
      const remGross = ((entryPx - lastB[4]) / entryPx) * 100 * st.tr.remFrac;
      out[pk] = { grossPct: st.tr.realizedGrossPct + remGross, reason: 'TIME_EXIT', exitTs: lastB[0], liq: false };
    }
  }
  return out;
}

function runPortfolio(signals, profKey, feeRtPct) {
  const sorted = [...signals].sort((a, b) => a.entryTs - b.entryTs);
  let equity = 1000, peakEq = 1000, maxDd = 0;
  let open = [];
  const closed = [];
  const segPnl = { H1_2026: 0, Q3_BULL: 0, Q4_BEAR: 0 };
  const reasons = {};
  let liqs = 0;

  const flushUpTo = (ts) => {
    const still = [], closing = [];
    for (const p of open) (p.exitTs <= ts ? closing : still).push(p);
    closing.sort((a, b) => a.exitTs - b.exitTs);
    for (const p of closing) {
      equity += p.pnlDollar;
      segPnl[p.seg] = (segPnl[p.seg] || 0) + p.pnlDollar;
      reasons[p.reason] = (reasons[p.reason] || 0) + 1;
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

    const r = sig.out[profKey];
    const netPct = r.grossPct - feeRtPct;
    const notional = equity * 0.10 * 3;
    const pnlDollar = r.liq ? -(equity * 0.10) : notional * (netPct / 100);
    if (r.liq) liqs++;
    open.push({ sym: sig.sym, seg: sig.seg, exitTs: r.exitTs, reason: r.reason, netPct, pnlDollar });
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
    avgW: wins.length ? avg(wins.map((t) => t.netPct)) : 0,
    avgL: losses.length ? avg(losses.map((t) => t.netPct)) : 0,
    maxDd, liqs, segPnl, reasons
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
    V11_RAW:       { real: [], stress: [], cd: new Map(), test: (f) => f.scoreV11 >= 78 && f.zScore > -1.0 && f.rsi14 >= 45 },
    V11_2_REFINED: { real: [], stress: [], cd: new Map(), test: (f) => f.scoreV11_2 >= 78 && f.zScore > -1.0 && f.rsi14 >= 45 && f.fundingPct < 0.03 && f.oiChg < 15 && f.chg1h > -2.0 },
    V11_2_SELECT:  { real: [], stress: [], cd: new Map(), test: (f) => f.scoreV11_2 >= 84 && f.zScore > -1.0 && f.rsi14 >= 45 && f.fundingPct < 0.03 && f.oiChg < 15 && f.chg1h > -2.0 },
    V11_SCORE95:   { real: [], stress: [], cd: new Map(), test: (f) => f.scoreV11 >= 95 && f.zScore > -1.0 && f.rsi14 >= 45 }
  };

  const FRIC_REAL = { entrySlip: 0.05, stopSlip: 0.12 };
  const FRIC_STRESS = { entrySlip: 0.12, stopSlip: 0.25 };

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
          // Fast skip if all 4 tiers are on cooldown for this symbol
          if (Object.values(TIERS).every((t) => (t.cd.get(sym) || 0) > t15)) continue;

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

          let simReal = null, simStress = null;
          for (const tier of Object.values(TIERS)) {
            if (!tier.test(feat)) continue;
            if ((tier.cd.get(sym) || 0) > t15) continue;
            tier.cd.set(sym, t15 + COOLDOWN_MS);
            if (!simReal) {
              const swHi = res.metrics.structure.recentSwingHigh;
              simReal = runSmartSim1m(m1.perp1m, entryIdx1, swHi, feat.atrPct, FRIC_REAL);
              simStress = runSmartSim1m(m1.perp1m, entryIdx1, swHi, feat.atrPct, FRIC_STRESS);
            }
            tier.real.push({ seg: seg.name, sym, entryTs: t15, out: simReal });
            tier.stress.push({ seg: seg.name, sym, entryTs: t15, out: simStress });
          }
        }
      }
    }
  }

  console.log(`====================================================================================================================================`);
  console.log(`  V11 STRONG_SHORT — FULL-YEAR 2026 PnL WITH SMART TP + SMART SL ($1,000 Start | 3x Lev | 10% Margin/Slot | Max 5 Slots)`);
  console.log(`====================================================================================================================================`);

  for (const [tk, tier] of Object.entries(TIERS)) {
    console.log(`\n>>> ${tk} (Raw Signals: ${tier.real.length})`);
    console.log(`  Smart Profile  | Cost   | Trades |  WR%  |  PF  | AvgW / AvgL   | Final Eq  | Total PnL | MaxDD | Liqs | H1_2026  | Q3_BULL  | Q4_BEAR`);
    for (const pk of Object.keys(PROFILES)) {
      for (const [cLabel, arr, fee] of [['REAL  ', tier.real, 0.10], ['STRESS', tier.stress, 0.14]]) {
        const r = runPortfolio(arr, pk, fee);
        const wl = `${fmtPct(r.avgW, 1)}/${fmtPct(r.avgL, 1)}`.padStart(13);
        const fSeg = (v) => `${v >= 0 ? '+$' : '-$'}${Math.abs(v).toFixed(0).padStart(5)}`;
        console.log(
          `  ${pk.padEnd(14)} | ${cLabel} | ${String(r.trades).padStart(6)} | ${r.wr.toFixed(1).padStart(5)}% | ${r.pf.toFixed(2).padStart(4)} | ${wl} | $${r.equity.toFixed(0).padStart(8)} | ${fmtPct(r.retPct, 1).padStart(9)} | ${r.maxDd.toFixed(1).padStart(4)}% | ${String(r.liqs).padStart(4)} | ${fSeg(r.segPnl.H1_2026)} | ${fSeg(r.segPnl.Q3_BULL)} | ${fSeg(r.segPnl.Q4_BEAR)}`
        );
        if (cLabel.trim() === 'REAL') {
          const rStr = Object.entries(r.reasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' ');
          console.log(`      Exits(REAL): ${rStr}`);
        }
      }
    }
  }

  console.log(`\nCompleted in ${((Date.now() - t0) / 60_000).toFixed(1)} min.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
