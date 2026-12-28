/**
 * 30-DAY 1m BENCHMARK: WALLETS A -> E (ORIGINAL EXITS vs. IMPROVED SMART TP/SL ENGINE)
 *
 * Window: 2026-11-26 18:00Z -> 2026-12-26 18:00Z (chunks_v2/c3, 161 rotating coins, 1m real OHLCV + taker buy)
 * Runs each of Wallets A, B, C, D, E head-to-head:
 *   - ORIGINAL    : Each wallet's exact original TP1/TP2/SL/Profit-Lock/8h-TIME_EXIT rules
 *   - SMART_TP_SL : Same entries/sizing/leverage, upgraded with our autonomous Smart TP + Smart SL
 *                   (smartShortExitEngine for SHORTs + smartLongExitEngine SMART_V2_BREATH for LONGs)
 *
 * Reports REAL + STRESS friction: Trades, WR%, PF, End Equity, Return%, MaxDD%, Liqs, Exit breakdown.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '../engine/stateMachine.js';
import {
  DEFAULT_SMART_SHORT_CFG,
  computeSmartShortSl,
  initSmartShortState,
  stepSmartShortExit
} from './smartShortExitEngine.js';
import {
  DEFAULT_SMART_EXIT_CFG,
  initSmartLongState,
  stepSmartLongExit
} from './smartLongExitEngine.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const START_BALANCE = 1000;
const MAX_HOLD_1M = 480; // 8h
const LIQ_MMR = 0.005;
const LOSS_COOLDOWN_MS = 60 * 60 * 1000;

const FRICTIONS = {
  REAL:   { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 },
  STRESS: { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 }
};

// Tuned Smart Exit configs (aligned with our best SMART_BALANCED short & SMART_V2_BREATH long)
const SMART_SHORT_CFG = {
  ...DEFAULT_SMART_SHORT_CFG,
  slAtrMult: 2.2, slMinPct: 4.5, slMaxPct: 12.0,
  enableSqueezeCut: true, squeezeMinLossPct: 2.5, squeezeTaker5mMin: 26, squeezeVolMult: 1.8,
  enableStallCut: false, // keep winners breathing like SMART_V2_BREATH
  beTriggerPct: 4.0, beLockPct: 0.25,
  tp1Pct: 7.5, tp1ScaleFrac: 0.40, tp1LockSlPct: 3.0,
  tp2Pct: 14.0, tp2ScaleFrac: 0.25, tp2LockSlPct: 8.5,
  trailStartPct: 5.5, trailGivebackLow: 0.36, trailGivebackHigh: 0.24, trailTightMfePct: 22.0, trailGivebackTight: 0.18,
  trailMinFloorPct: 2.0, trailMinFloorHighPct: 2.6,
  maxHoldMin: MAX_HOLD_1M
};

const SMART_LONG_CFG = {
  ...DEFAULT_SMART_EXIT_CFG,
  beTriggerPct: 4.5, beLockPct: 0.25,
  tp1Pct: 8.0, tp1ScaleFrac: 0.35, tp1LockSlPct: 3.5,
  tp2ScaleFrac: 0, // SMART_V2_BREATH uncapped 65% runner
  trailStartPct: 6.0, trailGivebackLow: 0.40, trailGivebackHigh: 0.26, trailTightMfePct: 24.0, trailGivebackTight: 0.18,
  trailMinFloorPct: 2.4, trailMinFloorHighPct: 3.0,
  enableStallCut: false,
  maxHoldMin: MAX_HOLD_1M
};

const WALLET_DEFS = [
  {
    id: 'WALLET_A',
    label: 'Wallet A (Vanilla 3x)',
    lev: 3, comp: false, flatMargin: 100,
    states: new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']),
    shortSlCapPct: null, longSlAtrCap: null, tp1Scale: 0.50,
    step1Lock: false, step2Lock: false, btcVeto: false, lossCd: false,
    useFundingEngines: false, breadthVetoSs: false, floorGuardFlip: false
  },
  {
    id: 'WALLET_B',
    label: 'Wallet B (Core 3x)',
    lev: 3, comp: false, flatMargin: 100,
    states: new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']),
    shortSlCapPct: null, longSlAtrCap: 1.8, tp1Scale: 0.50,
    step1Lock: false, step2Lock: false, btcVeto: false, lossCd: false,
    useFundingEngines: false, breadthVetoSs: true, floorGuardFlip: true
  },
  {
    id: 'WALLET_C',
    label: 'Wallet C (v1 Champ 3x)',
    lev: 3, comp: true, minM: 60, maxM: 250,
    states: new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP', 'FUNDING_UNWIND', 'POS_FUND_PRE']),
    shortSlCapPct: 8.0, longSlAtrCap: 1.8, tp1Scale: 0.50,
    step1Lock: true, step2Lock: false, btcVeto: false, lossCd: false,
    useFundingEngines: true, breadthVetoSs: true, floorGuardFlip: true
  },
  {
    id: 'WALLET_D',
    label: 'Wallet D (v2 Champ 3x)',
    lev: 3, comp: true, minM: 60, maxM: 250,
    states: new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP', 'FUNDING_UNWIND', 'POS_FUND_PRE']),
    shortSlCapPct: 20.0, longSlAtrCap: 1.8, tp1Scale: 0.50,
    step1Lock: true, step2Lock: true, btcVeto: true, lossCd: true,
    useFundingEngines: true, breadthVetoSs: true, floorGuardFlip: true
  },
  {
    id: 'WALLET_E',
    label: 'Wallet E (5x Q1 Core-5)',
    lev: 5, comp: true, minM: 60, maxM: 250,
    states: new Set(['FLIP_SHORT', 'STRONG_SHORT', 'CAPITULATION_FLIP', 'FUNDING_UNWIND', 'POS_FUND_PRE']),
    shortSlCapPct: 16.5, longSlAtrCap: 1.8, tp1Scale: 0.65,
    step1Lock: true, step2Lock: true, btcVeto: true, lossCd: true,
    useFundingEngines: true, breadthVetoSs: true, floorGuardFlip: true
  }
];

function computeTakerWindowPct(bars, endIdx, lookback) {
  const start = Math.max(0, endIdx - lookback + 1);
  let net = 0, tot = 0;
  for (let i = start; i <= endIdx; i++) {
    const b = bars[i];
    if (!b || b[5] <= 0) continue;
    const buy = b[6] !== undefined ? b[6] : b[5] * 0.5;
    net += buy - Math.max(0, b[5] - buy);
    tot += b[5];
  }
  return tot > 0 ? (net / tot) * 100 : 0;
}

function compute1mCvd(bars, endIdx) {
  const w5 = computeTakerWindowPct(bars, endIdx, 5);
  const w30 = computeTakerWindowPct(bars, endIdx, 30);
  return Number(Math.max(-100, Math.min(100, (w5 * 0.65 + w30 * 0.35) * 3.5)).toFixed(1));
}

function getLatestFundingAt(fundingArr, ts) {
  let latest = null, prev = null, nextTime = 0;
  for (let i = 0; i < fundingArr.length; i++) {
    if (fundingArr[i].time <= ts) { prev = latest; latest = fundingArr[i]; }
    else { nextTime = fundingArr[i].time; break; }
  }
  const rate = latest ? latest.rate : 0;
  const vel = latest && prev ? rate - prev.rate : 0;
  if (!nextTime && latest) nextTime = latest.time + 8 * HOUR_MS;
  return { rate, vel, nextTime };
}

function applyAdverseFill(dir, px, slipPct, isEntry) {
  const m = slipPct / 100;
  const up = (dir === 'LONG' && isEntry) || (dir === 'SHORT' && !isEntry);
  return up ? px * (1 + m) : px * (1 - m);
}

function getLiqPrice(dir, entry, lev) {
  const dist = Math.max(0.01, (1 / lev) - LIQ_MMR);
  return dir === 'SHORT' ? entry * (1 + dist) : entry * (1 - dist);
}

// Simulate ORIGINAL wallet exit on 1m bars
function simOriginalExit(perp1m, entryIdx1, dir, atr, swHi, swLo, wDef, friction) {
  const entry = applyAdverseFill(dir, perp1m[entryIdx1][1], friction.entrySlip, true);
  const liqPrice = getLiqPrice(dir, entry, wDef.lev);

  let slDist = dir === 'SHORT'
    ? Math.max(atr * 1.1, Math.min((swHi || entry + atr * 1.6) * 1.002 - entry, atr * 2.8))
    : Math.max(atr * 1.1, Math.min(entry - (swLo || entry - atr * 1.6) * 0.998, atr * (wDef.longSlAtrCap || 2.8)));
  if (dir === 'SHORT' && wDef.shortSlCapPct) {
    slDist = Math.min(slDist, entry * (wDef.shortSlCapPct / 100));
  }
  if (dir === 'LONG' && wDef.shortSlCapPct && wDef.id === 'WALLET_D') {
    slDist = Math.min(slDist, entry * 0.20);
  }
  if (dir === 'LONG' && wDef.id === 'WALLET_E') {
    slDist = Math.min(slDist, entry * 0.165);
  }

  let sl = dir === 'SHORT' ? entry + slDist : entry - slDist;
  const tp1 = dir === 'SHORT' ? entry - atr * 1.5 : entry + atr * 1.5;
  const tp2 = dir === 'SHORT' ? entry - atr * 3.2 : entry + atr * 3.2;
  const tp2Dist = Math.abs(tp2 - entry);

  let tp1Filled = false, rem = 1.0, realizedGross = 0;
  let mfeDist = 0, lock1 = false, lock2 = false;
  const endIdx = Math.min(perp1m.length - 1, entryIdx1 + MAX_HOLD_1M - 1);

  for (let i = entryIdx1; i <= endIdx; i++) {
    const b = perp1m[i];
    const hi = b[2], lo = b[3], op = b[1];

    // 1. Check Liquidation / SL FIRST (conservative)
    const hitLiq = !tp1Filled && (dir === 'SHORT' ? hi >= liqPrice : lo <= liqPrice);
    if (hitLiq) return { grossPct: -100 / wDef.lev, liq: true, reason: 'LIQ', exitTs: b[0] };

    const hitSl = dir === 'SHORT' ? hi >= sl : lo <= sl;
    if (hitSl) {
      const rawStop = dir === 'SHORT' ? Math.max(sl, op) : Math.min(sl, op);
      const fill = applyAdverseFill(dir, rawStop, friction.stopSlip, false);
      const remGross = (dir === 'SHORT' ? (entry - fill) / entry : (fill - entry) / entry) * 100 * rem;
      const reason = lock2 ? 'STEP2_LOCK' : lock1 ? 'PROFIT_LOCK' : tp1Filled ? 'BE_STOP' : 'HARD_SL';
      return { grossPct: realizedGross + remGross, liq: false, reason, exitTs: b[0] };
    }

    // 2. Track MFE & TP1 / TP2
    const favDist = dir === 'SHORT' ? Math.max(0, entry - lo) : Math.max(0, hi - entry);
    if (favDist > mfeDist) mfeDist = favDist;

    if (!tp1Filled && (dir === 'SHORT' ? lo <= tp1 : hi >= tp1)) {
      const tp1Pct = (Math.abs(tp1 - entry) / entry) * 100;
      realizedGross += tp1Pct * wDef.tp1Scale;
      rem = 1.0 - wDef.tp1Scale;
      tp1Filled = true;
      sl = entry; // move SL to BE
    }

    if (tp1Filled && (dir === 'SHORT' ? lo <= tp2 : hi >= tp2)) {
      const tp2Pct = (Math.abs(tp2 - entry) / entry) * 100;
      return { grossPct: realizedGross + tp2Pct * rem, liq: false, reason: 'TP2_HIT', exitTs: b[0] };
    }

    if (tp1Filled && wDef.step1Lock && !lock1 && mfeDist >= atr * 2.2) {
      const l1 = dir === 'SHORT' ? entry - atr * 1.0 : entry + atr * 1.0;
      if ((dir === 'SHORT' && l1 < sl) || (dir === 'LONG' && l1 > sl)) { sl = l1; lock1 = true; }
    }
    if (tp1Filled && wDef.step2Lock && !lock2 && tp2Dist > 0 && mfeDist >= tp2Dist * 0.75) {
      const l2 = dir === 'SHORT' ? entry - tp2Dist * 0.50 : entry + tp2Dist * 0.50;
      if ((dir === 'SHORT' && l2 < sl) || (dir === 'LONG' && l2 > sl)) { sl = l2; lock2 = true; }
    }
  }

  const lastB = perp1m[endIdx];
  const fill = applyAdverseFill(dir, lastB[4], friction.entrySlip, false);
  const remGross = (dir === 'SHORT' ? (entry - fill) / entry : (fill - entry) / entry) * 100 * rem;
  return { grossPct: realizedGross + remGross, liq: false, reason: 'TIME_EXIT', exitTs: lastB[0] };
}

// Simulate IMPROVED SMART TP + SMART SL exit on 1m bars
function simSmartExit(perp1m, entryIdx1, dir, atr, swHi, swLo, wDef, friction) {
  const entry = applyAdverseFill(dir, perp1m[entryIdx1][1], friction.entrySlip, true);
  const liqPrice = getLiqPrice(dir, entry, wDef.lev);
  const atrPct = entry > 0 ? (atr / entry) * 100 : 2.0;
  const endIdx = Math.min(perp1m.length - 1, entryIdx1 + MAX_HOLD_1M - 1);

  let tr, cfg;
  if (dir === 'SHORT') {
    cfg = {
      ...SMART_SHORT_CFG,
      slMaxPct: wDef.shortSlCapPct ? Math.min(SMART_SHORT_CFG.slMaxPct, wDef.shortSlCapPct) : SMART_SHORT_CFG.slMaxPct,
      tp1ScaleFrac: wDef.tp1Scale // honor Wallet E's 65% TP1 scale or 40%-50%
    };
    const sl = computeSmartShortSl(entry, swHi, atrPct, cfg);
    tr = initSmartShortState(entry, sl);
  } else {
    cfg = { ...SMART_LONG_CFG };
    const maxPct = wDef.id === 'WALLET_E' ? 16.5 : 12.0;
    const atrSlPct = Math.max(4.5, Math.min(maxPct, atrPct * (wDef.longSlAtrCap || 2.0)));
    const sl = Number((entry * (1 - atrSlPct / 100)).toPrecision(6));
    tr = initSmartLongState(entry, sl);
  }

  // Rolling flow rings
  let volSum10 = 0, net5 = 0, tot5 = 0, net15 = 0, tot15 = 0;
  const ringVol10 = [], ring5 = [], ring15 = [];
  for (let i = Math.max(0, entryIdx1 - 15); i < entryIdx1; i++) {
    const b = perp1m[i];
    const v = b[5] || 0;
    const buy = b[6] !== undefined ? b[6] : v * 0.5;
    const net = buy - Math.max(0, v - buy);
    if (i >= entryIdx1 - 10) { ringVol10.push(v); volSum10 += v; }
    if (i >= entryIdx1 - 5) { ring5.push([net, v]); net5 += net; tot5 += v; }
    ring15.push([net, v]); net15 += net; tot15 += v;
  }

  for (let i = entryIdx1; i <= endIdx; i++) {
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

    const res = dir === 'SHORT'
      ? stepSmartShortExit(tr, bar, flow, friction, liqPrice, cfg)
      : stepSmartLongExit(tr, bar, flow, friction, liqPrice, cfg);

    if (res.closed) {
      const isLiq = res.exitReason === 'LIQUIDATED';
      return { grossPct: isLiq ? -100 / wDef.lev : res.grossPnlPct, liq: isLiq, reason: res.exitReason, exitTs: b[0] };
    }
  }

  const lastB = perp1m[endIdx];
  const fill = applyAdverseFill(dir, lastB[4], friction.entrySlip, false);
  const remGross = (dir === 'SHORT' ? (entry - fill) / entry : (fill - entry) / entry) * 100 * tr.remFrac;
  return { grossPct: tr.realizedGrossPct + remGross, liq: false, reason: 'TIME_EXIT', exitTs: lastB[0] };
}

function runWalletPortfolio(events, wDef, useSmart, friction) {
  let equity = START_BALANCE, peakEq = START_BALANCE, maxDd = 0;
  let open = [];
  const lossCd = new Map();
  const closed = [];
  const reasons = {};
  let liqs = 0;

  const flush = (ts) => {
    const still = [], closing = [];
    for (const p of open) (p.exitTs <= ts ? closing : still).push(p);
    closing.sort((a, b) => a.exitTs - b.exitTs);
    for (const p of closing) {
      equity += p.pnlDollar;
      if (wDef.lossCd && p.pnlDollar < 0) lossCd.set(p.sym, p.exitTs + LOSS_COOLDOWN_MS);
      reasons[p.reason] = (reasons[p.reason] || 0) + 1;
      closed.push(p);
      if (equity > peakEq) peakEq = equity;
      const dd = ((peakEq - equity) / peakEq) * 100;
      if (dd > maxDd) maxDd = dd;
    }
    open = still;
  };

  for (const ev of events) {
    flush(ev.ts);
    if (equity <= 50) break;
    if (!wDef.states.has(ev.state)) continue;
    if (wDef.breadthVetoSs && ev.state === 'STRONG_SHORT' && ev.breadthGreenPct > 70) continue;
    if (wDef.floorGuardFlip && ev.state === 'FLIP_SHORT' && ev.nearFloor) continue;
    if (wDef.btcVeto && ev.dir === 'SHORT' && ev.btc1hPct >= 1.0) continue;
    if (wDef.btcVeto && ev.dir === 'LONG' && ev.btc1hPct <= -1.5) continue;
    if (wDef.lossCd && (lossCd.get(ev.sym) || 0) > ev.ts) continue;
    if (open.some((p) => p.sym === ev.sym)) continue;

    const margin = wDef.comp
      ? Math.max(wDef.minM, Math.min(wDef.maxM, equity * 0.10))
      : wDef.flatMargin;
    const usedMargin = open.reduce((s, p) => s + p.margin, 0);
    if (equity - usedMargin < margin) continue;

    const res = useSmart
      ? simSmartExit(ev.perp1m, ev.entryIdx1, ev.dir, ev.atr, ev.swHi, ev.swLo, wDef, friction)
      : simOriginalExit(ev.perp1m, ev.entryIdx1, ev.dir, ev.atr, ev.swHi, ev.swLo, wDef, friction);

    const notional = margin * wDef.lev;
    const netPct = res.grossPct - friction.feeRt;
    const pnlDollar = res.liq ? -margin : notional * (netPct / 100);
    if (res.liq) liqs++;

    open.push({ sym: ev.sym, margin, exitTs: res.exitTs, reason: res.reason, pnlDollar, netPct });
  }
  flush(Infinity);

  const wins = closed.filter((t) => t.pnlDollar > 0);
  const losses = closed.filter((t) => t.pnlDollar <= 0);
  const gp = wins.reduce((a, b) => a + b.pnlDollar, 0);
  const gl = Math.abs(losses.reduce((a, b) => a + b.pnlDollar, 0));
  return {
    trades: closed.length,
    wr: closed.length ? (wins.length / closed.length) * 100 : 0,
    pf: gl > 0 ? gp / gl : (gp > 0 ? 9.99 : 0),
    equity,
    retPct: ((equity - START_BALANCE) / START_BALANCE) * 100,
    maxDd, liqs, reasons
  };
}

async function main() {
  const t0 = Date.now();
  const base = '/Users/tenebrisx/token_scanner_cache/token_scanner_90d';
  const roster = JSON.parse(await fs.readFile(`${base}/roster_90d.json`, 'utf8'));
  const startTs = roster.startTs + 60 * DAY_MS; // c3: 2026-11-26 18:00Z
  const endTs = roster.endTs;                   // 2026-12-26 18:00Z
  const syms = roster.chunkSymbols[2] || [];

  // Load BTC 15m for 1h BTC veto
  const btc15 = JSON.parse(await fs.readFile(`${base}/klines15m/BTCUSDT.json`, 'utf8'));
  const btcIdx = new Map();
  for (let i = 0; i < btc15.length; i++) btcIdx.set(btc15[i][0], i);

  // Load all chunk 3 symbols
  const ctxMap = new Map();
  for (const sym of syms) {
    try {
      const bars15 = JSON.parse(await fs.readFile(`${base}/klines15m/${sym}.json`, 'utf8'));
      const fundingArr = JSON.parse(await fs.readFile(`${base}/funding/${sym}.json`, 'utf8'));
      const perp1m = JSON.parse(await fs.readFile(`${base}/chunks_v2/c3/${sym}.json`, 'utf8'));
      let metrics = {};
      try { metrics = JSON.parse(await fs.readFile(`${base}/metrics90d/${sym}.json`, 'utf8')); } catch { /* opt */ }
      if (!Array.isArray(perp1m) || perp1m.length < 300) continue;

      const p15Idx = new Map();
      const qVolPref15 = new Float64Array(bars15.length + 1);
      const cObj = new Array(bars15.length);
      for (let i = 0; i < bars15.length; i++) {
        const b = bars15[i];
        p15Idx.set(b[0], i);
        qVolPref15[i + 1] = qVolPref15[i] + b[6];
        cObj[i] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] };
      }
      const p1Idx = new Map();
      for (let i = 0; i < perp1m.length; i++) p1Idx.set(perp1m[i][0], i);
      ctxMap.set(sym, { cObj, p15Idx, qVolPref15, fundingArr: fundingArr || [], metrics, perp1m, p1Idx });
    } catch { /* skip */ }
  }

  // Generate chronological signal tape across the 30-day window (every 15m evaluation)
  const events = [];
  const fundCd = new Map();
  const start15 = Math.ceil(startTs / 900_000) * 900_000;

  for (let t15 = start15; t15 <= endTs - 60_000; t15 += 900_000) {
    const prev15 = t15 - 900_000;
    const btc24hPct = roster.btcChange24hByTime?.[prev15] ?? 0;
    const bIdx = btcIdx.get(prev15);
    const btc1hPct = (bIdx !== undefined && bIdx >= 4)
      ? ((btc15[bIdx][4] - btc15[bIdx - 4][4]) / btc15[bIdx - 4][4]) * 100
      : 0;

    const rosterSyms = (roster.rosterByTime?.[prev15] || [...ctxMap.keys()]).filter((s) => ctxMap.has(s));
    let greenCnt = 0, validCnt = 0;
    const preRows = [];

    for (const sym of rosterSyms) {
      const sc = ctxMap.get(sym);
      const pIdx15 = sc.p15Idx.get(prev15);
      const entryIdx1 = sc.p1Idx.get(t15);
      if (pIdx15 === undefined || pIdx15 < 96 || entryIdx1 === undefined) continue;
      const closeNow = sc.cObj[pIdx15].close;
      const close24h = sc.cObj[pIdx15 - 95].close;
      const chg24 = close24h > 0 ? ((closeNow - close24h) / close24h) * 100 : 0;
      validCnt++;
      if (chg24 > 0) greenCnt++;
      preRows.push({ sym, sc, pIdx15, entryIdx1, closeNow, chg24 });
    }
    const breadthGreenPct = validCnt > 0 ? (greenCnt / validCnt) * 100 : 50;

    for (const row of preRows) {
      const { sym, sc, pIdx15, entryIdx1, closeNow, chg24 } = row;
      const vol24h = sc.qVolPref15[pIdx15 + 1] - sc.qVolPref15[pIdx15 - 95];
      if (vol24h < 5_000_000) continue;

      const candles = sc.cObj.slice(Math.max(0, pIdx15 - 63), pIdx15 + 1);
      const perpCvdSlope = compute1mCvd(sc.perp1m, Math.max(0, entryIdx1 - 1));
      const spotCvdSlope = Number((perpCvdSlope * 0.72).toFixed(1));
      const { rate: fundingRate, vel: fundingVelocity, nextTime } = getLatestFundingAt(sc.fundingArr, t15);
      const prev1h = Math.floor(t15 / HOUR_MS) * HOUR_MS - HOUR_MS;
      const oiMap = sc.metrics?.oi1h || {};
      const oiUsd = oiMap[prev1h] || 0;
      const oiPrev = oiMap[prev1h - 4 * HOUR_MS] || oiUsd;
      const oiPrev2 = oiMap[prev1h - 8 * HOUR_MS] || oiPrev;
      const oiChangePct = oiUsd > 0 && oiPrev > 0 ? ((oiUsd - oiPrev) / oiPrev) * 100 : 0;
      const close4h = sc.cObj[Math.max(0, pIdx15 - 16)].close;
      const oiDivergenceBearish = closeNow > close4h && oiUsd > 0 && oiPrev > 0 && oiUsd < oiPrev2;
      const retailPct = sc.metrics.retail1h?.[prev1h] ?? 50;
      const whaleRatio = sc.metrics.whale1h?.[prev1h] ?? 1.0;

      const res = evaluateToken({
        symbol: sym, exchange: 'BINANCE_PERP',
        price: closeNow, change24hPct: chg24, quoteVolume24h: vol24h,
        candles, fundingRate, fundingVelocity, nextFundingTimeMs: nextTime,
        oiUsd, oiChangePct, oiDivergenceBearish, perpSpotBasisPct: 0,
        topTraderLongShortRatio: whaleRatio, retailLongRatioPct: retailPct,
        spotCvdSlope, perpCvdSlope, hasOnChainData: false,
        btcRelativeStrengthPct: chg24 - btc24hPct, evaluatedAtMs: t15
      });

      const atr = res.metrics.volRegime.atr || closeNow * 0.015;
      const swHi = res.metrics.structure.recentSwingHigh;
      const swLo = res.metrics.structure.lastHigherLow || res.metrics.structure.recentSwingLow;
      const low48 = Math.min(...candles.slice(-48).map((c) => c.low));
      const nearFloor = (closeNow - low48) < atr * 1.0;

      const code = res.state.code;
      if (['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP'].includes(code)) {
        const dir = (code === 'FLIP_SHORT' || code === 'STRONG_SHORT') ? 'SHORT' : 'LONG';
        events.push({ ts: t15, sym, state: code, dir, atr, swHi, swLo, nearFloor, breadthGreenPct, btc1hPct, perp1m: sc.perp1m, entryIdx1 });
      }

      // Funding clock engines (POS_FUND_PRE & FUNDING_UNWIND)
      const minsToSettle = nextTime > t15 ? (nextTime - t15) / 60_000 : 999;
      if (fundingRate >= 0.0005 && minsToSettle >= 2 && minsToSettle <= 20 && (fundCd.get(`PRE_${sym}`) || 0) <= t15) {
        fundCd.set(`PRE_${sym}`, t15 + 4 * HOUR_MS);
        events.push({ ts: t15, sym, state: 'POS_FUND_PRE', dir: 'SHORT', atr, swHi, swLo, nearFloor: false, breadthGreenPct, btc1hPct, perp1m: sc.perp1m, entryIdx1 });
      }
      const minsSinceSettle = (t15 % (8 * HOUR_MS)) / 60_000;
      if (fundingRate <= -0.0005 && minsSinceSettle >= 0 && minsSinceSettle <= 15 && (fundCd.get(`UNW_${sym}`) || 0) <= t15) {
        fundCd.set(`UNW_${sym}`, t15 + 4 * HOUR_MS);
        events.push({ ts: t15, sym, state: 'FUNDING_UNWIND', dir: 'SHORT', atr, swHi, swLo, nearFloor: false, breadthGreenPct, btc1hPct, perp1m: sc.perp1m, entryIdx1 });
      }
    }
  }

  console.log(`==========================================================================================================================`);
  console.log(`  30-DAY 1m BENCHMARK (2026-11-26 -> 2026-12-26, 161 coins): WALLETS A -> E — ORIGINAL vs. IMPROVED SMART TP/SL ENGINE`);
  console.log(`  Signal Tape Events: ${events.length}`);
  console.log(`==========================================================================================================================`);
  console.log(`  Wallet                  | Engine      | Cost   | Trades |  WR%  |  PF  | End Equity | Return%  | MaxDD | Liqs`);

  for (const wDef of WALLET_DEFS) {
    console.log(`  ------------------------------------------------------------------------------------------------------------------------`);
    for (const [eName, useSmart] of [['ORIGINAL   ', false], ['SMART_TP_SL', true]]) {
      for (const [fName, fric] of [['REAL  ', FRICTIONS.REAL], ['STRESS', FRICTIONS.STRESS]]) {
        const r = runWalletPortfolio(events, wDef, useSmart, fric);
        console.log(
          `  ${wDef.label.padEnd(23)} | ${eName} | ${fName} | ${String(r.trades).padStart(6)} | ${r.wr.toFixed(1).padStart(5)}% | ${r.pf.toFixed(2).padStart(4)} | $${r.equity.toFixed(2).padStart(9)} | ${(r.retPct >= 0 ? '+' : '') + r.retPct.toFixed(1).padStart(6)}% | ${r.maxDd.toFixed(1).padStart(4)}% | ${String(r.liqs).padStart(4)}`
        );
        if (useSmart && fName.trim() === 'REAL') {
          const rStr = Object.entries(r.reasons).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k}:${v}`).join(' ');
          console.log(`      Smart Exits(REAL): ${rStr}`);
        }
      }
    }
  }

  console.log(`\nCompleted in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
