/**
 * sl1_02_eval_hypotheses.mjs — Short Lab R1 Causal Evaluation
 *
 * Evaluates locked PREREG_SHORT_LAB_R1 hypotheses on:
 *   1) Dataset B (PRIMARY OUTCOMES): token_scanner_30d_1m_coins (329 coins, Nov 26–Dec 26 2026)
 *      contiguous 1m perp + spot taker-buy OHLC, real settlement funding (mega_7y/funding),
 *      real BTCUSDT 15m (loaded separately!), real oi1h (133 overlapping coins). Zero top-18 censoring.
 *      LABELED: DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH.
 *   2) Dataset A (REAL-INPUT TIMING & LEAD/LAG): live_tape pre-08:28 AST (< 1798547280000),
 *      11,080 real multi-venue scan cycles w/ real OB, spot/perp CVD, OI, funding, retail.
 *      LABELED: DIAGNOSTIC_ONLY_DEV_TAPE_NOT_FRESH (censoring from top-18 dropout explicitly reported).
 *
 * Exports pure simulation, matching, cutoff, and stats primitives for offline unit testing.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import {
  computeAnchoredVWAP,
  computeVolatilityRegime,
  computeVolumeProfile,
  analyzeStructure,
} from '../../../src/engine/indicators.js';
import { computeCandleCVDProxy } from '../../../src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '../../../src/backtest/shadowWalletResMom.js';

export const CUTOFF_MS = 1798547280000; // 2026-12-29T12:28:00.000Z = 08:28 AST
export const M1 = 60_000;
export const M15 = 15 * M1;
export const HOUR = 60 * M1;
export const DAY = 24 * HOUR;

const SPLIT_TRAIN_END = Date.UTC(2026, 11, 11);
const SPLIT_DEV_START = Date.UTC(2026, 11, 13);
const SPLIT_DEV_END = Date.UTC(2026, 11, 19);
const SPLIT_HOLD_START = Date.UTC(2026, 11, 21);

export function classifySplitB(ts) {
  if (ts < SPLIT_TRAIN_END) return 'TRAIN';
  if (ts >= SPLIT_DEV_START && ts < SPLIT_DEV_END) return 'DEV';
  if (ts >= SPLIT_HOLD_START && ts < CUTOFF_MS) return 'HOLDOUT_INT';
  return 'PURGE';
}

export function closedPriorHourTs(barOpenTs) {
  return Math.floor(barOpenTs / HOUR) * HOUR - HOUR;
}

export function assertPreCutoff(ts, label = 'record') {
  if (!(Number.isFinite(ts) && ts < CUTOFF_MS)) {
    throw new Error(`CUTOFF_VIOLATION in ${label}: ts=${ts} >= ${CUTOFF_MS}`);
  }
}

export function parseFunding(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const r of raw) {
    if (Array.isArray(r)) {
      const ts = +r[0], rate = +r[1];
      if (Number.isFinite(ts) && Number.isFinite(rate)) out.push({ ts, rate });
    } else if (r && Number.isFinite(+r.fundingTime) && Number.isFinite(+r.fundingRate)) {
      out.push({ ts: +r.fundingTime, rate: +r.fundingRate });
    }
  }
  out.sort((a, b) => a.ts - b.ts);
  return out;
}

export function lastFundingAsOf(fl, asOfTs) {
  let lo = 0, hi = fl.length - 1, idx = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (fl[m].ts <= asOfTs) { idx = m; lo = m + 1; }
    else hi = m - 1;
  }
  if (idx < 0) return { found: false, rate: null, prevRate: null, ts: null };
  return {
    found: true,
    rate: fl[idx].rate,
    prevRate: idx > 0 ? fl[idx - 1].rate : fl[idx].rate,
    ts: fl[idx].ts,
  };
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r2 = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : null);
const r3 = (v) => (Number.isFinite(v) ? Number(v.toFixed(3)) : null);
const pct = (a, b) => (b > 0 ? Number(((a / b) * 100).toFixed(2)) : null);
const mean = (a) => { const f = a.filter(Number.isFinite); return f.length ? f.reduce((x, y) => x + y, 0) / f.length : null; };
const median = (a) => {
  const f = a.filter(Number.isFinite).sort((x, y) => x - y);
  if (!f.length) return null;
  const m = f.length >> 1;
  return f.length % 2 ? f[m] : (f[m - 1] + f[m]) / 2;
};

/**
 * Pure causal contiguous-1m SHORT trade simulator.
 * - Entry at exact next full 1m open (entryTs = barCloseTs). Missing bar => NO_FILL.
 * - Strict contiguity check: any missing 1m bar before exit => CENSORED_GAP.
 * - SL always checked BEFORE TP on same 1m bar; gap-open fills adversely at max(open, sl).
 * - Fixed-quantity settlement funding: SHORT RECEIVES positive FR, PAYS negative FR.
 * - Returns hourly mark-to-market return series (using bar highs for worst intrabar DD check!).
 */
export function simulateShortContiguous1m({
  entryTs,
  m1Map,
  fundingList = [],
  exitSpec,
  feeRtPct = 0.40,
  slOvershootPct = 2.0,
}) {
  assertPreCutoff(entryTs, 'sim_entryTs');
  const entryBar = m1Map.get(entryTs);
  if (!entryBar || !(entryBar[0] > 0)) {
    return { status: 'NO_FILL_MISSING_ENTRY_BAR', entryTs };
  }
  const entryFillPx = entryBar[0];
  const qty = 1 / entryFillPx; // unit notional = $1

  let slPx = null, tp1Px = null, tp2Px = null;
  if (exitSpec.kind === 'WALLET_A_CAP15') {
    const atr = exitSpec.atr > 0 ? exitSpec.atr : entryFillPx * 0.015;
    const rawStruct = (exitSpec.recentSwingHigh > 0 ? exitSpec.recentSwingHigh : entryFillPx + atr * 1.6) * 1.002;
    const maxSlPx = Math.min(entryFillPx + atr * 2.8, entryFillPx * (1 + exitSpec.slCapFrac));
    const minSlPx = entryFillPx + atr * 1.1;
    slPx = Math.max(minSlPx, Math.min(rawStruct, maxSlPx));
    tp1Px = entryFillPx - atr * 1.5;
    tp2Px = entryFillPx - atr * 3.2;
  } else {
    slPx = entryFillPx * (1 + exitSpec.slFrac);
    tp2Px = exitSpec.tpFrac ? entryFillPx * (1 - exitSpec.tpFrac) : null;
  }

  let tp1Filled = false;
  let tp1FillPx = null;
  let tp1FillTs = null;
  let tp1LegRet = 0;
  let activeSl = slPx;
  let exitTs = null, exitPx = null, exitReason = null;
  let maxFavPct = 0, maxAdvPct = 0;
  const maxHoldMin = exitSpec.maxHoldMin;

  // Hourly MTM worst-adverse & close marks relative to unit notional (before final fee/funding)
  const mtmMarks = [];

  for (let m = 0; m < maxHoldMin; m++) {
    const ts = entryTs + m * M1;
    const b = m1Map.get(ts);
    if (!b || !(b[0] > 0 && b[1] > 0 && b[2] > 0 && b[3] > 0)) {
      return { status: 'CENSORED_GAP', entryTs, gapAtTs: ts, barsSeen: m };
    }
    const [o, h, l, c] = b;
    // Update MFE/MAE on remaining position (note: conservative if open > sl)
    const favR = ((entryFillPx - l) / entryFillPx) * 100;
    const advR = ((entryFillPx - h) / entryFillPx) * 100;
    if (favR > maxFavPct) maxFavPct = favR;
    if (-advR > maxAdvPct) maxAdvPct = -advR;

    // 1. SL FIRST (with adverse gap-open + overshoot slippage)
    if (o >= activeSl || h >= activeSl) {
      const baseFill = o >= activeSl ? o : activeSl;
      const slipMult = tp1Filled ? (1 + slOvershootPct / 200) : (1 + slOvershootPct / 100);
      exitPx = baseFill * slipMult;
      exitTs = ts + M1;
      exitReason = tp1Filled ? 'BE_STOP' : 'HARD_SL';
      break;
    }
    // 2. TP2 (full remaining leg)
    if (tp2Px !== null && l <= tp2Px) {
      exitPx = o <= tp2Px ? o : tp2Px;
      exitTs = ts + M1;
      exitReason = 'TP2_HIT';
      break;
    }
    // 3. TP1 (50% scale-out, move SL to entry BE for subsequent bars!)
    if (tp1Px !== null && !tp1Filled && l <= tp1Px) {
      tp1FillPx = o <= tp1Px ? o : tp1Px;
      tp1FillTs = ts + M1;
      tp1LegRet = ((entryFillPx - tp1FillPx) / entryFillPx) * 100;
      tp1Filled = true;
      activeSl = entryFillPx;
    }
    // Sample MTM at each hour boundary (+ final bar close)
    if (m % 60 === 59 || m === maxHoldMin - 1) {
      const remFrac = tp1Filled ? 0.5 : 1.0;
      const realized = tp1Filled ? 0.5 * tp1LegRet : 0;
      const closeRet = realized + remFrac * (((entryFillPx - c) / entryFillPx) * 100);
      const worstRet = realized + remFrac * (((entryFillPx - h) / entryFillPx) * 100);
      mtmMarks.push({ ts: ts + M1, closeRetPct: closeRet, worstRetPct: worstRet });
    }
    if (m === maxHoldMin - 1) {
      exitPx = c;
      exitTs = ts + M1;
      exitReason = 'TIME_EXIT';
    }
  }

  const priceRetPct = tp1Filled
    ? 0.5 * tp1LegRet + 0.5 * (((entryFillPx - exitPx) / entryFillPx) * 100)
    : ((entryFillPx - exitPx) / entryFillPx) * 100;

  // Exact settlement-time funding on fixed quantity (SHORT receives +rate, pays -rate)
  // Average remaining quantity is 0.5 after TP1, 1.0 before TP1
  let fundingPct = 0;
  let settleCount = 0;
  let fundingVerified = true;
  let lastSeenFTs = entryTs;
  if (!fundingList.length) {
    fundingVerified = false;
  } else {
    for (const f of fundingList) {
      if (f.ts <= entryTs) { lastSeenFTs = Math.max(lastSeenFTs, f.ts); continue; }
      if (f.ts > exitTs) break;
      const markBar = m1Map.get(Math.floor(f.ts / M1) * M1);
      if (!markBar) { fundingVerified = false; continue; }
      const remQty = tp1FillTs !== null && f.ts >= tp1FillTs ? 0.5 * qty : qty;
      const markPx = markBar[0];
      fundingPct += f.rate * markPx * remQty * 100;
      settleCount++;
      lastSeenFTs = f.ts;
    }
    // Note: if hold > 10h and zero settlements observed, mark unverified
    if (exitTs - entryTs > 10 * HOUR && settleCount === 0) fundingVerified = false;
  }

  const netPct = priceRetPct + fundingPct - feeRtPct;
  return {
    status: 'EXECUTED',
    entryTs,
    exitTs,
    entryFillPx,
    exitPx,
    exitReason,
    tp1Filled,
    priceRetPct,
    fundingPct,
    feePct: feeRtPct,
    netPct,
    fundingVerified,
    settleCount,
    maxFavPct,
    maxAdvPct,
    mtmMarks,
  };
}

/**
 * Mark-to-market portfolio replay with:
 *   - Fixed slot fraction (5% of current equity at entry, capped 1x gross, max 20 concurrent)
 *   - Max 1 open position per symbol (no averaging down)
 *   - Intraday MTM drawdown including open unrealized P&L (worst hourly bar mark!)
 *   - Permanent unreset 15% drawdown kill switch
 */
export function simulateShortMtmPortfolio(trades, {
  startEquity = 1000,
  slotFrac = 0.05,
  maxConc = 20,
  killDDPct = 15.0,
} = {}) {
  const sorted = [...trades].filter((t) => t.status === 'EXECUTED').sort((a, b) => a.entryTs - b.entryTs || String(a.sym).localeCompare(String(b.sym)));
  if (!sorted.length) {
    return {
      executed: 0, finalEq: startEquity, peakEq: startEquity, ddMtmPct: 0,
      kill15: false, killAtTs: null, dollarPF: null, pctPF: null, winPct: null,
      avgNetPct: null, sumDollarWin: 0, sumDollarLoss: 0,
    };
  }
  const eventTsSet = new Set();
  for (const t of sorted) {
    eventTsSet.add(t.entryTs);
    eventTsSet.add(t.exitTs);
    for (const mk of t.mtmMarks || []) eventTsSet.add(mk.ts);
  }
  const timeline = [...eventTsSet].sort((a, b) => a - b);
  const byEntry = new Map();
  for (const t of sorted) {
    if (!byEntry.has(t.entryTs)) byEntry.set(t.entryTs, []);
    byEntry.get(t.entryTs).push(t);
  }

  let cash = startEquity;
  let peakEq = startEquity;
  let maxDDPct = 0;
  let kill15 = false;
  let killAtTs = null;
  let sumDollarWin = 0, sumDollarLoss = 0;
  let sumPctWin = 0, sumPctLoss = 0;
  const open = [];
  const openSyms = new Set();
  const taken = [];

  for (const ts of timeline) {
    // 1. Close trades exiting at <= ts
    for (let i = open.length - 1; i >= 0; i--) {
      const p = open[i];
      if (p.trade.exitTs <= ts) {
        const pnl = p.notional * (p.trade.netPct / 100);
        cash += pnl;
        if (pnl > 0) sumDollarWin += pnl; else sumDollarLoss += Math.abs(pnl);
        if (p.trade.netPct > 0) sumPctWin += p.trade.netPct; else sumPctLoss += Math.abs(p.trade.netPct);
        openSyms.delete(p.trade.sym);
        open.splice(i, 1);
      }
    }

    // 2. Open eligible trades at ts (blocked permanently if kill15 triggered!)
    if (!kill15 && byEntry.has(ts)) {
      for (const tr of byEntry.get(ts)) {
        if (open.length >= maxConc) continue;
        if (openSyms.has(tr.sym)) continue;
        const notional = cash * slotFrac;
        const curGross = open.reduce((s, p) => s + p.notional, 0);
        if (curGross + notional > cash * 1.0001) continue;
        open.push({ trade: tr, notional, lastMarkPct: 0 });
        openSyms.add(tr.sym);
        taken.push({ trade: tr, notional, pnl: notional * (tr.netPct / 100) });
      }
    }

    // 3. MTM equity (close + worst bar-high mark for intraday DD!)
    let unrlClose = 0, unrlWorst = 0;
    for (const p of open) {
      let mk = null;
      for (const m of p.trade.mtmMarks || []) {
        if (m.ts === ts) { mk = m; break; }
      }
      if (mk) {
        p.lastMarkPct = mk.closeRetPct;
        unrlClose += p.notional * (mk.closeRetPct / 100);
        unrlWorst += p.notional * (mk.worstRetPct / 100);
      } else {
        unrlClose += p.notional * (p.lastMarkPct / 100);
        unrlWorst += p.notional * (p.lastMarkPct / 100);
      }
    }
    const eqClose = cash + unrlClose;
    const eqWorst = cash + unrlWorst;
    if (eqClose > peakEq) peakEq = eqClose;
    const ddWorst = peakEq > 0 ? ((peakEq - eqWorst) / peakEq) * 100 : 0;
    if (ddWorst > maxDDPct) maxDDPct = ddWorst;
    if (!kill15 && ddWorst >= killDDPct) {
      kill15 = true;
      killAtTs = ts;
    }
  }

  // Finalize any still-open (all closed since timeline includes max exitTs)
  const nets = taken.map((x) => x.trade.netPct);
  const wins = nets.filter((v) => v > 0).length;
  return {
    executed: taken.length,
    finalEq: r2(cash),
    peakEq: r2(peakEq),
    ddMtmPct: r2(maxDDPct),
    kill15,
    killAtIso: killAtTs ? new Date(killAtTs).toISOString() : null,
    dollarPF: sumDollarLoss > 0 ? r2(sumDollarWin / sumDollarLoss) : (sumDollarWin > 0 ? 99 : null),
    pctPF: sumPctLoss > 0 ? r2(sumPctWin / sumPctLoss) : (sumPctWin > 0 ? 99 : null),
    winPct: pct(wins, taken.length),
    avgNetPct: r3(mean(nets)),
    sumDollarWin: r2(sumDollarWin),
    sumDollarLoss: r2(sumDollarLoss),
    taken,
  };
}

/**
 * Remove top 5% best trades (transparent definition: ceil(n * 0.05) highest netPct trades).
 */
export function removeTop5PctStats(trades) {
  const exec = trades.filter((t) => t.status === 'EXECUTED');
  if (!exec.length) return { dropped: 0, remaining: 0, avgNetPct: null, pctPF: null };
  const sorted = [...exec].sort((a, b) => b.netPct - a.netPct);
  const k = Math.max(1, Math.ceil(sorted.length * 0.05));
  const rem = sorted.slice(k);
  const w = rem.filter((x) => x.netPct > 0).reduce((s, x) => s + x.netPct, 0);
  const l = Math.abs(rem.filter((x) => x.netPct <= 0).reduce((s, x) => s + x.netPct, 0));
  return {
    dropped: k,
    remaining: rem.length,
    avgNetPct: r3(mean(rem.map((x) => x.netPct))),
    pctPF: l > 0 ? r2(w / l) : (w > 0 ? 99 : null),
  };
}

/**
 * Bijective 1-to-1 matching of same (key) episodes within maxWindowMs.
 * Neither control nor challenger episode may ever be reused.
 * leadMin = (ctrl.ts - chal.ts) / 60_000 (positive => challenger FIRED EARLIER).
 */
export function matchUniqueOneToOne(ctrlList, chalList, maxWindowMs = 4 * HOUR) {
  const pairs = [];
  const ctrlByKey = new Map();
  ctrlList.forEach((c, ci) => {
    const k = c.key || c.sym;
    if (!ctrlByKey.has(k)) ctrlByKey.set(k, []);
    ctrlByKey.get(k).push({ c, ci });
  });
  chalList.forEach((h, hi) => {
    const k = h.key || h.sym;
    const list = ctrlByKey.get(k);
    if (!list) return;
    for (const { c, ci } of list) {
      const adt = Math.abs(c.ts - h.ts);
      if (adt <= maxWindowMs) pairs.push({ ci, hi, adt, leadMin: (c.ts - h.ts) / M1, priceAdvPct: c.price > 0 ? ((h.price - c.price) / c.price) * 100 : null });
    }
  });
  pairs.sort((a, b) => a.adt - b.adt || a.ci - b.ci || a.hi - b.hi);
  const usedC = new Set(), usedH = new Set(), matched = [];
  for (const p of pairs) {
    if (usedC.has(p.ci) || usedH.has(p.hi)) continue;
    usedC.add(p.ci); usedH.add(p.hi);
    matched.push(p);
  }
  return {
    pairedCount: matched.length,
    ctrlOnly: ctrlList.length - matched.length,
    chalOnly: chalList.length - matched.length,
    medianLeadMin: r2(median(matched.map((x) => x.leadMin))),
    medianPriceAdvPct: r3(median(matched.map((x) => x.priceAdvPct))), // positive => challenger shorted HIGHER price!
  };
}

function matchEpisodesMeasureOnly(episodes, signals, maxLagMs = 4 * HOUR) {
  const usedSig = new Set();
  const lags = [], gone = [];
  let cap = 0;
  for (const ep of episodes) {
    let best = -1, bestDt = Infinity;
    for (let i = 0; i < signals.length; i++) {
      if (usedSig.has(i)) continue;
      const s = signals[i];
      if ((s.key || s.sym) !== (ep.key || ep.sym)) continue;
      const dt = s.ts - ep.onsetTs;
      if (dt >= 0 && dt <= maxLagMs && dt < bestDt) { bestDt = dt; best = i; }
    }
    if (best >= 0) {
      usedSig.add(best); cap++;
      lags.push(bestDt / M1);
      gone.push(((ep.onsetPx - signals[best].price) / ep.onsetPx) * 100);
    }
  }
  return {
    totalEpisodes: episodes.length,
    captured: cap,
    recallPct: pct(cap, episodes.length),
    lagMinMedian: r2(median(lags)),
    moveGonePctMedian: r2(median(gone)),
    uniqueSignals: signals.length,
    precisionPct: pct(cap, signals.length),
  };
}

function build15mFrom1m(perp1m, spot1m) {
  const pMap = new Map();
  const sMap = new Map();
  if (Array.isArray(spot1m)) {
    for (const r of spot1m) {
      const ts = +r[0]; if (!(ts > 0 && +r[4] > 0 && ts < CUTOFF_MS)) continue;
      sMap.set(ts, [+r[5] || 0, +r[6] || 0]); // [vol, takerBuyVol]
    }
  }
  const m1Map = new Map();
  const buckets = new Map();
  for (const r of perp1m || []) {
    const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, tb = +r[6] || 0;
    if (!(ts > 0 && o > 0 && c > 0 && ts < CUTOFF_MS)) continue;
    m1Map.set(ts, [o, h, l, c]);
    const bTs = Math.floor(ts / M15) * M15;
    let b = buckets.get(bTs);
    if (!b) {
      b = { ts: bTs, o, h, l, c, v: 0, qv: 0, tb: 0, sv: 0, stb: 0, cnt: 0, scnt: 0, firstTs: ts, lastTs: ts };
      buckets.set(bTs, b);
    }
    if (ts < b.firstTs) { b.o = o; b.firstTs = ts; }
    if (ts > b.lastTs) { b.c = c; b.lastTs = ts; }
    if (h > b.h) b.h = h;
    if (l < b.l) b.l = l;
    b.v += v;
    b.qv += v * c;
    b.tb += tb;
    b.cnt++;
    const sp = sMap.get(ts);
    if (sp) { b.sv += sp[0]; b.stb += sp[1]; b.scnt++; }
  }
  const bars15 = [...buckets.values()].sort((a, b) => a.ts - b.ts);
  return { m1Map, bars15 };
}

function summarizeArmExec(armId, rawTrades, epDn5, ctrlSigs) {
  const exec = rawTrades.filter((t) => t.status === 'EXECUTED');
  const noFill = rawTrades.filter((t) => t.status === 'NO_FILL_MISSING_ENTRY_BAR').length;
  const cen = rawTrades.filter((t) => t.status === 'CENSORED_GAP').length;
  const nets = exec.map((t) => t.netPct);
  const wPct = exec.filter((x) => x.netPct > 0).reduce((s, x) => s + x.netPct, 0);
  const lPct = Math.abs(exec.filter((x) => x.netPct <= 0).reduce((s, x) => s + x.netPct, 0));
  const mtm = simulateShortMtmPortfolio(exec);

  // Ex-top-10 coins re-sim
  const pnlBySym = new Map();
  for (const t of mtm.taken || []) pnlBySym.set(t.trade.sym, (pnlBySym.get(t.trade.sym) || 0) + t.pnl);
  const top10 = new Set([...pnlBySym.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s]) => s));
  const mtmEx10 = simulateShortMtmPortfolio(exec.filter((t) => !top10.has(t.sym)));

  const bySplit = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const sub = exec.filter((t) => t.split === sp);
    const sw = sub.filter((x) => x.netPct > 0).reduce((s, x) => s + x.netPct, 0);
    const sl = Math.abs(sub.filter((x) => x.netPct <= 0).reduce((s, x) => s + x.netPct, 0));
    bySplit[sp] = {
      n: sub.length,
      wrPct: pct(sub.filter((x) => x.netPct > 0).length, sub.length),
      avgNetPct: r3(mean(sub.map((x) => x.netPct))),
      pctPF: sl > 0 ? r2(sw / sl) : (sw > 0 ? 99 : null),
    };
  }
  const byReason = {};
  for (const t of exec) byReason[t.exitReason] = (byReason[t.exitReason] || 0) + 1;
  const sigs = rawTrades.map((t) => ({ key: t.sym, sym: t.sym, ts: t.entryTs, price: t.sigClosePx }));
  const unverifiedFund = exec.filter((t) => !t.fundingVerified).length;
  return {
    armId,
    emitted: rawTrades.length,
    executed: exec.length,
    noFill,
    censoredGap: cen,
    censorPct: pct(cen, rawTrades.length),
    unverifiedFunding: unverifiedFund,
    wrPct: pct(exec.filter((x) => x.netPct > 0).length, exec.length),
    avgPriceRetPct: r3(mean(exec.map((t) => t.priceRetPct))),
    avgFundingPct: r3(mean(exec.map((t) => t.fundingPct))),
    avgNetPct: r3(mean(nets)),
    medianNetPct: r3(median(nets)),
    pctPF: lPct > 0 ? r2(wPct / lPct) : (wPct > 0 ? 99 : null),
    top5Removed: removeTop5PctStats(exec),
    mtm: {
      finalEq: mtm.finalEq,
      ddMtmPct: mtm.ddMtmPct,
      kill15: mtm.kill15,
      killAtIso: mtm.killAtIso,
      dollarPF: mtm.dollarPF,
      ex10FinalEq: mtmEx10.finalEq,
      ex10DD: mtmEx10.ddMtmPct,
    },
    bySplit,
    byReason,
    epDn5: matchEpisodesMeasureOnly(epDn5, sigs),
    vsCtrl1to1: ctrlSigs ? matchUniqueOneToOne(ctrlSigs, sigs) : null,
  };
}

// Continuous score shared identically by Dataset B and Dataset A (no dead topTrader=1!)
export function computeH4Score({ belowVwapDistPct, perpImb, spotImb, hasSpot, bosBear, inAirPocket, oiChg4, frBps, btc24, chg24, atrPct, isSfpOrWick }) {
  const vwapZ = belowVwapDistPct > 0 ? clamp(belowVwapDistPct / 3, 0, 2.0) : -1.0;
  const sellFlow = hasSpot && spotImb !== null ? 0.55 * (-spotImb) + 0.45 * (-perpImb) : -perpImb;
  const flowZ = clamp(sellFlow / 25, -1.5, 2.0);
  const structZ = (bosBear ? 1.0 : 0) + (inAirPocket ? 0.6 : 0) + (isSfpOrWick ? 0.5 : 0);
  const oiZ = oiChg4 !== null ? clamp(-oiChg4 / 6, -0.8, 1.2) : 0; // rewards OI unwind, penalizes OI build!
  const frZ = frBps !== null ? (frBps >= 0.5 ? clamp(frBps / 4, 0, 1.0) : frBps < -2 ? -2.0 : frBps * 0.3) : 0;
  const btcZ = btc24 !== null ? clamp(-btc24 / 3, -1.0, 1.2) : 0;
  const pumpPen = chg24 >= 15 ? 2.5 : chg24 >= 10 ? 1.2 : 0;
  const atrPen = atrPct > 6 ? clamp((atrPct - 6) * 0.4, 0, 2.0) : 0;
  return vwapZ + flowZ + structZ + oiZ + frZ + btcZ - pumpPen - atrPen;
}

async function evalDatasetB() {
  const t0 = Date.now();
  const CACHE = path.join(os.homedir(), 'token_scanner_cache');
  const d30 = path.join(CACHE, 'token_scanner_30d_1m_coins');
  const fDir = path.join(CACHE, 'mega_7y/funding');
  const m90Dir = path.join(CACHE, 'token_scanner_90d/metrics90d');

  // Load BTCUSDT separately (never pass through isExcludedResMomSymbol!)
  const btcRaw = JSON.parse(fs.readFileSync(path.join(CACHE, 'token_scanner_90d/klines15m/BTCUSDT.json'), 'utf8'));
  const btcPx15 = new Map(btcRaw.map((r) => [+r[0], +r[4]]));

  const files = fs.readdirSync(d30).filter((f) => f.endsWith('.json')).sort();
  const syms = files.map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const rnd = makeRng(2026122911);

  const EXIT_KEYS = ['EXIT_WALLET_A_CAP15', 'EXIT_SHORT_8H_FIXED', 'EXIT_R3_48H_SL15'];
  const ARMS = [
    'CTRL_VANILLA_SS', 'CTRL_VANILLA_SS_NOPUMP',
    'BASE_SIMPLE_RED_BREAK', 'BASE_RAND_ELIG_S',
    'H1_WEAK_FAIL_TAKER', 'H2_LH_SWEEP_RECLAIM_FAIL', 'H3_OI_UNWIND_VS_CROWDING',
  ];
  // results[arm][exitKey] = list of simulated base trades
  const baseTrades = {};
  const stressTrades = {};
  for (const a of ARMS) { baseTrades[a] = {}; stressTrades[a] = {}; for (const ek of EXIT_KEYS) { baseTrades[a][ek] = []; stressTrades[a][ek] = []; } }
  const h4Pool = []; // candidate pool across TRAIN/DEV/HOLDOUT_INT; threshold frozen on TRAIN!
  const epDn5 = [];
  let totalEligCoinHours = 0;
  let coinsProcessed = 0, oiCoveredCoins = 0, spotCoveredBars = 0, totalBars15 = 0;

  for (const sym of syms) {
    const j = JSON.parse(fs.readFileSync(path.join(d30, `${sym}.json`), 'utf8'));
    if (!Array.isArray(j.perp1m) || j.perp1m.length < 5000) continue;
    const { m1Map, bars15 } = build15mFrom1m(j.perp1m, j.spot1m);
    if (bars15.length < 200) continue;
    coinsProcessed++;

    const fPath = path.join(fDir, `${sym}.json`);
    const fl = fs.existsSync(fPath) ? parseFunding(JSON.parse(fs.readFileSync(fPath, 'utf8'))) : [];

    let oiMap = null;
    const mPath = path.join(m90Dir, `${sym}.json`);
    if (fs.existsSync(mPath)) {
      const mj = JSON.parse(fs.readFileSync(mPath, 'utf8'));
      if (mj?.oi1h && Object.keys(mj.oi1h).length >= 50) { oiMap = mj.oi1h; oiCoveredCoins++; }
    }

    // Prefix qv24 + ATR14 + EMA16
    const n = bars15.length;
    const qvP = new Float64Array(n + 1), trArr = new Float64Array(n), atrArr = new Float64Array(n), ema16 = new Float64Array(n);
    let trSum = 0;
    for (let i = 0; i < n; i++) {
      qvP[i + 1] = qvP[i] + bars15[i].qv;
      const tr = i === 0 ? bars15[i].h - bars15[i].l : Math.max(bars15[i].h - bars15[i].l, Math.abs(bars15[i].h - bars15[i - 1].c), Math.abs(bars15[i].l - bars15[i - 1].c));
      trArr[i] = tr; trSum += tr; if (i >= 14) trSum -= trArr[i - 14]; atrArr[i] = i >= 13 ? trSum / 14 : tr;
      ema16[i] = i === 0 ? bars15[i].c : (2 / 17) * bars15[i].c + (15 / 17) * ema16[i - 1];
    }

    // Measurement-only clean -5% downside episodes (4h forward contiguous, < +3% prior upside, 6h CD)
    let lastEp = -Infinity;
    for (let i = 96; i < n - 16; i++) {
      const ts = bars15[i].ts;
      const qv24 = qvP[i + 1] - qvP[i + 1 - 96];
      if (qv24 < 5e6) continue;
      if (bars15[i + 16].ts - ts !== 16 * M15) continue;
      const p0 = bars15[i].c;
      let maxUp = 0, minDn = 0, hit = false;
      for (let j2 = i + 1; j2 <= i + 16; j2++) {
        const up = ((bars15[j2].h - p0) / p0) * 100;
        const dn = ((bars15[j2].l - p0) / p0) * 100;
        if (up > maxUp) maxUp = up;
        if (dn < minDn) minDn = dn;
        if (dn <= -5.0 && maxUp < 3.0) { hit = true; break; }
      }
      if (hit && ts - lastEp >= 6 * HOUR) {
        lastEp = ts;
        epDn5.push({ key: sym, sym, onsetTs: ts + M15, onsetPx: p0, maxDrop4h: r2(minDn) });
      }
    }

    const lastEmit = new Map();
    let watchH2Until = -1, watchH2Peak = 0;

    function recordArm(armId, k, barCloseTs, cdMs, sigClosePx, atr, recentSwingHigh, split, meta) {
      const prev = lastEmit.get(armId) ?? -Infinity;
      if (barCloseTs - prev < cdMs) return;
      lastEmit.set(armId, barCloseTs);

      const exitSpecs = {
        EXIT_WALLET_A_CAP15: { kind: 'WALLET_A_CAP15', maxHoldMin: 480, atr, recentSwingHigh, slCapFrac: 0.15 },
        EXIT_SHORT_8H_FIXED: { kind: 'FIXED', maxHoldMin: 480, slFrac: 0.06, tpFrac: 0.09 },
        EXIT_R3_48H_SL15: { kind: 'FIXED', maxHoldMin: 2880, slFrac: 0.15, tpFrac: null },
      };
      for (const ek of EXIT_KEYS) {
        const base = simulateShortContiguous1m({ entryTs: barCloseTs, m1Map, fundingList: fl, exitSpec: exitSpecs[ek], feeRtPct: 0.40, slOvershootPct: 2.0 });
        baseTrades[armId][ek].push({ sym, split, sigClosePx, ...meta, ...base });
        const str = simulateShortContiguous1m({ entryTs: barCloseTs, m1Map, fundingList: fl, exitSpec: exitSpecs[ek], feeRtPct: 0.80, slOvershootPct: 4.0 });
        stressTrades[armId][ek].push({ sym, split, sigClosePx, ...meta, ...str });
      }
    }

    // 15m causal scan loop
    for (let k = 96; k < n - 32; k++) {
      const b = bars15[k];
      if (b.cnt < 15) continue; // skip incomplete 15m bar
      const ts = b.ts;
      const barCloseTs = ts + M15;
      if (barCloseTs >= CUTOFF_MS) break;
      totalBars15++;
      const split = classifySplitB(barCloseTs);
      if (split === 'PURGE') continue;
      if (bars15[k - 96].ts !== ts - 96 * M15) continue;
      const qv24 = qvP[k + 1] - qvP[k + 1 - 96];
      if (qv24 < 5e6) continue;
      if (k % 4 === 0) totalEligCoinHours++;

      const cl = b.c, op = b.o;
      const chg24 = ((cl - bars15[k - 96].c) / bars15[k - 96].c) * 100;
      const atr = atrArr[k] > 0 ? atrArr[k] : cl * 0.015;
      const atrPct = (atr / cl) * 100;
      const clv = (b.h - b.l) > 1e-12 ? (cl - b.l) / (b.h - b.l) : 0.5;
      const perpImb = b.v > 0 ? ((2 * b.tb - b.v) / b.v) * 100 : null;
      const hasSpot = b.scnt >= 10 && b.sv > 0;
      if (hasSpot) spotCoveredBars++;
      const spotImb = hasSpot ? ((2 * b.stb - b.sv) / b.sv) * 100 : null;

      // Prior 4-bar perp taker imbalance for acceleration shift
      let pTb4 = 0, pV4 = 0, pCnt4 = 0;
      for (let j2 = k - 4; j2 < k; j2++) {
        if (bars15[j2].v > 0) { pTb4 += bars15[j2].tb; pV4 += bars15[j2].v; pCnt4++; }
      }
      const perpShift4 = perpImb !== null && pCnt4 >= 3 && pV4 > 0 ? perpImb - ((2 * pTb4 - pV4) / pV4) * 100 : null;

      // Prior window highs/lows (strictly < k, zero look-ahead!)
      let lo8 = Infinity, lo16 = Infinity, lo4 = Infinity, hi24 = -Infinity, avgV14 = 0;
      for (let j2 = k - 24; j2 < k; j2++) if (bars15[j2].h > hi24) hi24 = bars15[j2].h;
      for (let j2 = k - 16; j2 < k; j2++) if (bars15[j2].l < lo16) lo16 = bars15[j2].l;
      for (let j2 = k - 8; j2 < k; j2++) if (bars15[j2].l < lo8) lo8 = bars15[j2].l;
      for (let j2 = k - 4; j2 < k; j2++) if (bars15[j2].l < lo4) lo4 = bars15[j2].l;
      for (let j2 = k - 14; j2 < k; j2++) avgV14 += bars15[j2].v;
      avgV14 /= 14;

      const fInfo = lastFundingAsOf(fl, ts);
      const fr = fInfo.found ? fInfo.rate : null;
      const frBps = fr !== null ? fr * 10000 : null;
      const bNow = btcPx15.get(ts), b24 = btcPx15.get(ts - DAY);
      const btc24 = bNow > 0 && b24 > 0 ? ((bNow - b24) / b24) * 100 : null;

      let oiChg4 = null;
      if (oiMap) {
        const mTs = closedPriorHourTs(ts);
        const oi0 = +oiMap[mTs], oi4 = +oiMap[mTs - 4 * HOUR];
        if (Number.isFinite(oi0) && oi0 > 0 && Number.isFinite(oi4) && oi4 > 0) {
          oiChg4 = ((oi0 - oi4) / oi4) * 100;
        }
      }

      // Compute 48-bar VWAP + swing high cleanly
      const slice48 = bars15.slice(Math.max(0, k - 59), k + 1).map((x) => ({ time: x.ts, open: x.o, high: x.h, low: x.l, close: x.c, volume: x.v }));
      const vwapD = computeAnchoredVWAP(slice48);
      const belowVwap = vwapD.vwap > 0 && cl < vwapD.vwap;
      const belowVwapDistPct = vwapD.vwap > 0 ? ((vwapD.vwap - cl) / vwapD.vwap) * 100 : 0;
      const swingHigh = hi24;
      const meta = { chg24: r2(chg24), frBps: r2(frBps), oiChg4: r2(oiChg4), hasSpot, atrPct: r2(atrPct) };

      // 1) Seeded random eligible control (~0.12% per eligible 15m bar -> ~1000-2000 trades)
      if (rnd() < 0.0012) recordArm('BASE_RAND_ELIG_S', k, barCloseTs, 6 * HOUR, cl, atr, swingHigh, split, meta);

      // 2) Simple naive downside breakdown baseline
      if (fr !== null && fr >= 0 && chg24 < 10 && cl < lo16 && cl < op) {
        recordArm('BASE_SIMPLE_RED_BREAK', k, barCloseTs, 6 * HOUR, cl, atr, swingHigh, split, meta);
      }

      // 3) H1: Non-pump weakness + real perp (+spot if present) taker-sell acceleration
      if (
        chg24 < 10 && belowVwap && cl < lo8 && atrPct <= 6.0 &&
        fr !== null && fr >= -0.0002 &&
        perpImb !== null && perpImb <= -12 &&
        perpShift4 !== null && perpShift4 <= -8 &&
        (!hasSpot || (spotImb !== null && spotImb <= -5))
      ) {
        recordArm('H1_WEAK_FAIL_TAKER', k, barCloseTs, 6 * HOUR, cl, atr, swingHigh, split, meta);
      }

      // 4) H2: 2-stage lower-high / failed reclaim + SFP or upper-wick rejection (non-pump!)
      const rangeBar = Math.max(b.h - b.l, 1e-12);
      const upperWickFrac = (b.h - Math.max(op, cl)) / rangeBar;
      const isRej = (b.h > hi24 && cl < hi24) || (upperWickFrac >= 0.45 && b.v >= avgV14 * 1.2);
      if (isRej && chg24 < 12 && fr !== null && fr >= -0.0002) {
        watchH2Until = k + 12;
        watchH2Peak = b.h;
      }
      if (
        k <= watchH2Until && b.h < watchH2Peak &&
        cl < lo4 && cl < ema16[k] && clv <= 0.35 &&
        perpImb !== null && perpImb <= -10 && fr !== null && fr >= -0.0002 && atrPct <= 6.0
      ) {
        watchH2Until = -1;
        recordArm('H2_LH_SWEEP_RECLAIM_FAIL', k, barCloseTs, 6 * HOUR, cl, atr, watchH2Peak, split, meta);
      }

      // 5) H3: OI UNWIND (NOT build!) + crowded positive FR on verified 133 OI-covered coins
      if (
        oiChg4 !== null && oiChg4 <= -1.0 &&
        fr !== null && fr >= 0.00005 &&
        chg24 < 10 && belowVwap && cl < lo8 &&
        perpImb !== null && perpImb <= -8 && atrPct <= 6.0
      ) {
        recordArm('H3_OI_UNWIND_VS_CROWDING', k, barCloseTs, 6 * HOUR, cl, atr, swingHigh, split, meta);
      }

      // 6) H4: Continuous regime/liquidity score (pool for TRAIN-frozen threshold!)
      if (perpImb !== null && belowVwap && k % 2 === 0) {
        const vp = computeVolumeProfile(slice48);
        const bosBear = cl < lo16;
        const h4Sc = computeH4Score({
          belowVwapDistPct,
          perpImb,
          spotImb,
          hasSpot,
          bosBear,
          inAirPocket: !!vp.inAirPocket,
          oiChg4,
          frBps,
          btc24,
          chg24,
          atrPct,
          isSfpOrWick: isRej,
        });
        if (h4Sc >= 1.8) {
          h4Pool.push({ sym, barCloseTs, cl, atr, swingHigh, split, score: h4Sc, meta });
        }
      }

      // 7) CTRL_VANILLA_SS (exact evaluateToken with real perp/spot CVD where available)
      if (Math.abs(chg24) >= 8 && belowVwap && perpImb !== null && (fr ?? 0) > -0.002) {
        const effSpotCvd = hasSpot ? spotImb : computeCandleCVDProxy(slice48, 12).normalizedSlope;
        if (effSpotCvd <= -6) {
          const ev = evaluateToken({
            symbol: sym,
            exchange: 'BINANCE',
            price: cl,
            change24hPct: chg24,
            quoteVolume24h: qv24,
            candles: slice48,
            fundingRate: fr ?? 0,
            fundingVelocity: fInfo.found && fInfo.prevRate !== null ? fr - fInfo.prevRate : 0,
            oiUsd: 0,
            oiChangePct: oiChg4 ?? 0,
            oiDivergenceBearish: false,
            perpSpotBasisPct: 0,
            topTraderLongShortRatio: 1.0,
            retailLongRatioPct: 50,
            spotCvdSlope: effSpotCvd,
            perpCvdSlope: perpImb,
            hasOnChainData: false,
            btcRelativeStrengthPct: btc24 !== null ? chg24 - btc24 : 0,
            evaluatedAtMs: barCloseTs,
          });
          if (ev.state.code === 'STRONG_SHORT') {
            recordArm('CTRL_VANILLA_SS', k, barCloseTs, 6 * HOUR, cl, atr, swingHigh, split, meta);
            if (chg24 < 15) {
              recordArm('CTRL_VANILLA_SS_NOPUMP', k, barCloseTs, 6 * HOUR, cl, atr, swingHigh, split, meta);
            }
          }
        }
      }
    }

    // Store lightweight pointer for H4 execution on TRAIN-frozen cutoff (per-coin re-pass avoids holding 329 m1Maps!)
    // Actually save candidate indices in a separate coin list -> fast second pass only for coins w/ h4Pool!
    if (h4Pool.length && h4Pool[h4Pool.length - 1].sym === sym) {
      // Execute H4 pool candidates immediately above floor 2.2 (TRAIN quantile selected post-hoc strictly from TRAIN!)
      const myH4 = [];
      while (h4Pool.length && h4Pool[h4Pool.length - 1].sym === sym) myH4.push(h4Pool.pop());
      myH4.reverse();
      // Keep top-scoring entries per 6h cooldown window >= 2.2 for clean TRAIN-threshold freeze
      for (const th of [2.5, 3.0, 3.5]) {
        let lastTs = -Infinity;
        for (const c of myH4) {
          if (c.score < th || c.barCloseTs - lastTs < 6 * HOUR) continue;
          lastTs = c.barCloseTs;
          const ekMap = {
            EXIT_WALLET_A_CAP15: { kind: 'WALLET_A_CAP15', maxHoldMin: 480, atr: c.atr, recentSwingHigh: c.swingHigh, slCapFrac: 0.15 },
            EXIT_SHORT_8H_FIXED: { kind: 'FIXED', maxHoldMin: 480, slFrac: 0.06, tpFrac: 0.09 },
            EXIT_R3_48H_SL15: { kind: 'FIXED', maxHoldMin: 2880, slFrac: 0.15, tpFrac: null },
          };
          const armKey = `H4_CONT_GE_${th.toFixed(1)}`;
          if (!baseTrades[armKey]) {
            baseTrades[armKey] = {}; stressTrades[armKey] = {};
            for (const ek of EXIT_KEYS) { baseTrades[armKey][ek] = []; stressTrades[armKey][ek] = []; }
          }
          for (const ek of EXIT_KEYS) {
            baseTrades[armKey][ek].push({ sym: c.sym, split: c.split, sigClosePx: c.cl, score: r2(c.score), ...c.meta, ...simulateShortContiguous1m({ entryTs: c.barCloseTs, m1Map, fundingList: fl, exitSpec: ekMap[ek], feeRtPct: 0.40, slOvershootPct: 2.0 }) });
            stressTrades[armKey][ek].push({ sym: c.sym, split: c.split, sigClosePx: c.cl, score: r2(c.score), ...c.meta, ...simulateShortContiguous1m({ entryTs: c.barCloseTs, m1Map, fundingList: fl, exitSpec: ekMap[ek], feeRtPct: 0.80, slOvershootPct: 4.0 }) });
          }
        }
      }
    }
  }

  // Freeze ONE H4 arm strictly using TRAIN performance (NO DEV/HOLDOUT peek!)
  const h4Keys = ['H4_CONT_GE_2.5', 'H4_CONT_GE_3.0', 'H4_CONT_GE_3.5'].filter((k) => baseTrades[k]);
  let bestH4TrainKey = h4Keys[0] || null, bestH4TrainAvg = -Infinity;
  for (const k of h4Keys) {
    const tr = baseTrades[k].EXIT_SHORT_8H_FIXED.filter((x) => x.split === 'TRAIN' && x.status === 'EXECUTED');
    const avg = tr.length >= 20 ? mean(tr.map((x) => x.netPct)) : -999;
    if (avg > bestH4TrainAvg) { bestH4TrainAvg = avg; bestH4TrainKey = k; }
  }

  const allArms = [...ARMS, ...h4Keys];
  const ctrlSigs = baseTrades.CTRL_VANILLA_SS.EXIT_SHORT_8H_FIXED.map((t) => ({ key: t.sym, sym: t.sym, ts: t.entryTs, price: t.sigClosePx }));
  const summaryByExit = {};
  for (const ek of EXIT_KEYS) {
    summaryByExit[ek] = {
      base: allArms.map((a) => summarizeArmExec(a, baseTrades[a][ek], epDn5, ctrlSigs)),
      stress2x: allArms.map((a) => {
        const s = summarizeArmExec(a, stressTrades[a][ek], epDn5, ctrlSigs);
        return { armId: a, executed: s.executed, wrPct: s.wrPct, avgNetPct: s.avgNetPct, pctPF: s.pctPF, finalEq: s.mtm.finalEq, ddMtmPct: s.mtm.ddMtmPct, kill15: s.mtm.kill15, holdoutAvg: s.bySplit.HOLDOUT_INT.avgNetPct };
      }),
    };
  }

  return {
    label: 'DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH',
    elapsedSec: r2((Date.now() - t0) / 1000),
    coinsProcessed,
    oiCoveredCoins,
    totalBars15,
    spotCoveredBarsPct: pct(spotCoveredBars, totalBars15),
    totalEligCoinHours,
    cleanDn5Episodes: epDn5.length,
    dn5BaseRatePer100CoinHours: totalEligCoinHours > 0 ? r2((epDn5.length / totalEligCoinHours) * 100) : null,
    h4TrainFrozenKey: bestH4TrainKey,
    h4TrainFrozenAvgPct: r3(bestH4TrainAvg),
    summaryByExit,
  };
}

/**
 * Companion signal-timing evaluation on Dataset A (REAL live_tape inputs pre-08:28 AST!).
 * Reports exact recall, lead/lag vs real live STRONG_SHORT (1-to-1 bijective),
 * false squeeze overlap (+5%), and 1h/4h markouts with explicit top-18 censoring rate.
 */
async function evalDatasetA() {
  const t0 = Date.now();
  const TAPE_DIR = path.join(os.homedir(), 'token_scanner_cache/live_tape');
  const tapeFiles = ['2026-12-27.jsonl.gz', '2026-12-28.jsonl.gz', '2026-12-29.jsonl.gz']
    .map((f) => path.join(TAPE_DIR, f))
    .filter((fp) => fs.existsSync(fp));

  const timelineByKey = new Map();
  const lastSampleTs = new Map();
  const lastEmit = new Map(); // armId|key -> ts
  const sigsByArm = {
    CTRL_VANILLA_SS: [],
    CTRL_VANILLA_SS_NOPUMP: [],
    BASE_SIMPLE_RED_BREAK: [],
    H1_WEAK_FAIL_TAKER: [],
    H2_LH_SWEEP_RECLAIM_FAIL: [],
    H3_OI_UNWIND_VS_CROWDING: [],
    H4_CONT_GE_3_0: [],
  };
  const h2Watch = new Map();
  const tryEmit = (armId, key, ts, price, meta = {}) => {
    const mk = `${armId}|${key}`;
    if (ts - (lastEmit.get(mk) ?? -Infinity) < 2 * HOUR) return;
    lastEmit.set(mk, ts);
    sigsByArm[armId].push({ key, ts, price, ...meta });
  };

  for (const fp of tapeFiles) {
    const rl = readline.createInterface({ input: fs.createReadStream(fp).pipe(zlib.createGunzip()), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.trim()) continue;
      let rec; try { rec = JSON.parse(line); } catch { continue; }
      if (!Number.isFinite(rec.ts) || rec.ts >= CUTOFF_MS) continue;
      for (const e of rec.entries || []) {
        const s = e?.snapshot, le = e?.liveEval;
        if (!s || !s.symbol || !s.exchange || !(s.price > 0) || !Array.isArray(s.candles) || s.candles.length < 30) continue;
        const key = `${s.exchange}|${s.symbol}`;
        if (rec.ts - (lastSampleTs.get(key) || 0) >= 55_000) {
          lastSampleTs.set(key, rec.ts);
          let arr = timelineByKey.get(key); if (!arr) { arr = []; timelineByKey.set(key, arr); }
          arr.push([rec.ts, s.price]);
        }

        const lCode = le?.stateCode;
        if (lCode === 'STRONG_SHORT') {
          tryEmit('CTRL_VANILLA_SS', key, rec.ts, s.price, { venue: s.exchange, chg24: r2(s.change24hPct) });
          if ((s.change24hPct || 0) < 15) {
            tryEmit('CTRL_VANILLA_SS_NOPUMP', key, rec.ts, s.price, { venue: s.exchange, chg24: r2(s.change24hPct) });
          }
        }

        // Only evaluate candle-derived challengers once per ~60s per key for fast parity
        const cLen = s.candles.length;
        const lastC = s.candles[cLen - 1];
        const o = +lastC[1], h = +lastC[2], l = +lastC[3], cl = +lastC[4], v = +lastC[5] || 0;
        const prevSlice = s.candles.slice(Math.max(0, cLen - 25), cLen - 1);
        let lo16 = Infinity, lo8 = Infinity, lo4 = Infinity, hi24 = -Infinity, avgV = 0;
        for (let i = 0; i < prevSlice.length; i++) {
          const pc = prevSlice[i];
          if (+pc[2] > hi24) hi24 = +pc[2];
          if (i >= prevSlice.length - 16 && +pc[3] < lo16) lo16 = +pc[3];
          if (i >= prevSlice.length - 8 && +pc[3] < lo8) lo8 = +pc[3];
          if (i >= prevSlice.length - 4 && +pc[3] < lo4) lo4 = +pc[3];
          if (i >= prevSlice.length - 14) avgV += +pc[5] || 0;
        }
        avgV /= Math.min(14, prevSlice.length || 1);

        const cObjs = s.candles.map((x) => ({ time: +x[0], open: +x[1], high: +x[2], low: +x[3], close: +x[4], volume: +x[5] || 0 }));
        const vwapD = computeAnchoredVWAP(cObjs);
        const volD = computeVolatilityRegime(cObjs);
        const belowVwap = vwapD.vwap > 0 && s.price < vwapD.vwap;
        const belowVwapDistPct = vwapD.vwap > 0 ? ((vwapD.vwap - s.price) / vwapD.vwap) * 100 : 0;
        const fr = s.fundingRate ?? 0, frBps = fr * 10000;
        const chg24 = s.change24hPct ?? 0;
        const perpCvd = s.perpCvdSlope ?? 0;
        const spotCvd = s.spotCvdSlope ?? 0;
        const hasSpot = !!s.hasSpotData;
        const oiChg = s.hasOiData ? (s.oiChangePct ?? null) : null;
        const atrPct = volD.atrPct || 1.5;

        if (fr >= 0 && chg24 < 10 && s.price < lo16 && cl < o) {
          tryEmit('BASE_SIMPLE_RED_BREAK', key, rec.ts, s.price, { venue: s.exchange });
        }
        if (chg24 < 10 && belowVwap && s.price < lo8 && atrPct <= 6.0 && fr >= -0.0002 && perpCvd <= -12 && (!hasSpot || spotCvd <= -5)) {
          tryEmit('H1_WEAK_FAIL_TAKER', key, rec.ts, s.price, { venue: s.exchange });
        }
        const rng = Math.max(h - l, 1e-12);
        const uw = (h - Math.max(o, cl)) / rng;
        const isRej = (h > hi24 && cl < hi24) || (uw >= 0.45 && v >= avgV * 1.2);
        if (isRej && chg24 < 12 && fr >= -0.0002) h2Watch.set(key, { exp: rec.ts + 3 * HOUR, peak: h });
        const w2 = h2Watch.get(key);
        if (w2 && rec.ts <= w2.exp && h < w2.peak && s.price < lo4 && perpCvd <= -10 && fr >= -0.0002 && atrPct <= 6.0) {
          h2Watch.delete(key);
          tryEmit('H2_LH_SWEEP_RECLAIM_FAIL', key, rec.ts, s.price, { venue: s.exchange });
        }
        if (oiChg !== null && oiChg <= -1.0 && fr >= 0.00005 && chg24 < 10 && belowVwap && s.price < lo8 && perpCvd <= -8 && atrPct <= 6.0) {
          tryEmit('H3_OI_UNWIND_VS_CROWDING', key, rec.ts, s.price, { venue: s.exchange });
        }
        if (belowVwap) {
          const vp = computeVolumeProfile(cObjs);
          const sc = computeH4Score({
            belowVwapDistPct,
            perpImb: perpCvd,
            spotImb: spotCvd,
            hasSpot,
            bosBear: s.price < lo16,
            inAirPocket: !!vp.inAirPocket,
            oiChg4: oiChg,
            frBps,
            btc24: chg24 - (s.btcRelativeStrengthPct ?? chg24),
            chg24,
            atrPct,
            isSfpOrWick: isRej,
          });
          if (sc >= 3.0) tryEmit('H4_CONT_GE_3_0', key, rec.ts, s.price, { venue: s.exchange, score: r2(sc) });
        }
      }
    }
  }

  // Objective clean -5% and +5% squeeze episodes (same definition as sl1_01!)
  const cleanDn5 = [], cleanUp5 = [];
  for (const [key, arr] of timelineByKey.entries()) {
    let lastDn = -Infinity, lastUp = -Infinity;
    for (let i = 0; i < arr.length; i++) {
      const [t0i, p0] = arr[i];
      let prevTs = t0i, ok = false, minD = 0, maxU = 0, hitDn = false, hitUp = false;
      for (let j = i + 1; j < arr.length; j++) {
        const [tj, pj] = arr[j];
        if (tj - prevTs > 15 * M1) break;
        prevTs = tj;
        const ret = ((pj - p0) / p0) * 100;
        if (ret < minD) minD = ret;
        if (ret > maxU) maxU = ret;
        if (!hitDn && ret <= -5.0 && maxU < 3.0) hitDn = true;
        if (!hitUp && ret >= 5.0 && minD > -3.0) hitUp = true;
        if (tj >= t0i + 4 * HOUR) { ok = true; break; }
      }
      if (!ok) continue;
      if (hitDn && t0i - lastDn >= 6 * HOUR) { lastDn = t0i; cleanDn5.push({ key, onsetTs: t0i, onsetPx: p0 }); }
      if (hitUp && t0i - lastUp >= 6 * HOUR) { lastUp = t0i; cleanUp5.push({ key, onsetTs: t0i, onsetPx: p0 }); }
    }
  }

  function markout(key, ts, px, horizonMs) {
    const arr = timelineByKey.get(key); if (!arr) return null;
    let lo = 0, hi = arr.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m][0] < ts) lo = m + 1; else hi = m; }
    let prevTs = ts;
    for (let i = lo; i < arr.length; i++) {
      const [t, p] = arr[i];
      if (t - prevTs > 15 * M1) return null;
      prevTs = t;
      if (t >= ts + horizonMs) return ((px - p) / px) * 100;
    }
    return null;
  }

  const rows = [];
  for (const [armId, sigs] of Object.entries(sigsByArm)) {
    const m1 = sigs.map((s) => markout(s.key, s.ts, s.price, HOUR)).filter(Number.isFinite);
    const m4 = sigs.map((s) => markout(s.key, s.ts, s.price, 4 * HOUR)).filter(Number.isFinite);
    const sq = matchEpisodesMeasureOnly(cleanUp5, sigs);
    rows.push({
      armId,
      uniqueSignals: sigs.length,
      dn5: matchEpisodesMeasureOnly(cleanDn5, sigs),
      squeezeUp5Overlap: sq.captured,
      squeezeUp5PctOfSigs: pct(sq.captured, sigs.length),
      vsLiveCtrl1to1: matchUniqueOneToOne(sigsByArm.CTRL_VANILLA_SS, sigs),
      obs1h: m1.length, avg1hPct: r3(mean(m1)),
      obs4h: m4.length, cen4hPct: pct(sigs.length - m4.length, sigs.length),
      avg4hPct: r3(mean(m4)),
      wr4hPct: pct(m4.filter((v) => v > 0).length, m4.length),
    });
  }
  return {
    label: 'DIAGNOSTIC_ONLY_DEV_TAPE_NOT_FRESH',
    elapsedSec: r2((Date.now() - t0) / 1000),
    cleanDn5Episodes: cleanDn5.length,
    cleanUp5Episodes: cleanUp5.length,
    rows,
  };
}

async function main() {
  console.log('Running Short Lab R1 — Dataset B (30d contiguous 1m) ...');
  const dsB = await evalDatasetB();
  console.log(`Dataset B done in ${dsB.elapsedSec}s: ${dsB.coinsProcessed} coins (${dsB.oiCoveredCoins} w/ OI), spotBars=${dsB.spotCoveredBarsPct}%, dn5Eps=${dsB.cleanDn5Episodes}, h4Frozen=${dsB.h4TrainFrozenKey}`);
  console.log('Running Short Lab R1 — Dataset A (real live_tape pre-08:28) ...');
  const dsA = await evalDatasetA();
  console.log(`Dataset A done in ${dsA.elapsedSec}s: dn5=${dsA.cleanDn5Episodes}, up5=${dsA.cleanUp5Episodes}`);

  const out = {
    generatedAt: new Date().toISOString(),
    preregId: 'PREREG_SHORT_LAB_R1',
    cutoffMs: CUTOFF_MS,
    datasetB: dsB,
    datasetA: dsA,
  };
  const outPath = path.join(path.dirname(new URL(import.meta.url).pathname), 'results/sl1_02_eval.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));

  for (const ek of ['EXIT_SHORT_8H_FIXED', 'EXIT_WALLET_A_CAP15', 'EXIT_R3_48H_SL15']) {
    console.log(`\n=== DATASET B — ${ek} (BASE 0.40% RT + 2% SL slip + funding) ===`);
    for (const r of dsB.summaryByExit[ek].base) {
      console.log(`${r.armId.padEnd(25)} n=${String(r.executed).padStart(4)} wr=${String(r.wrPct).padStart(5)}% avg=${String(r.avgNetPct).padStart(6)}% fAvg=${String(r.avgFundingPct).padStart(6)}% pPF=${String(r.pctPF).padStart(4)} eq=${String(r.mtm.finalEq).padStart(7)} dd=${String(r.mtm.ddMtmPct).padStart(5)}% k15=${String(r.mtm.kill15).padEnd(5)} top5=${String(r.top5Removed.avgNetPct).padStart(6)}% hold=${String(r.bySplit.HOLDOUT_INT.avgNetPct).padStart(6)}% ex10=${String(r.mtm.ex10FinalEq).padStart(7)} rec=${String(r.epDn5.recallPct).padStart(5)}%`);
    }
  }
  console.log('\n=== DATASET A — REAL LIVE_TAPE PRE-08:28 TIMING ===');
  for (const r of dsA.rows) {
    console.log(`${r.armId.padEnd(25)} n=${String(r.uniqueSignals).padStart(3)} rec=${String(r.dn5.recallPct).padStart(5)}% lagM=${String(r.dn5.lagMinMedian).padStart(5)} gone=${String(r.dn5.moveGonePctMedian).padStart(5)}% prec=${String(r.dn5.precisionPct).padStart(5)}% sq5=${String(r.squeezeUp5PctOfSigs).padStart(5)}% pair=${r.vsLiveCtrl1to1.pairedCount} leadM=${String(r.vsLiveCtrl1to1.medianLeadMin).padStart(6)} cen4h=${r.cen4hPct}% avg4h=${r.avg4hPct}%`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
