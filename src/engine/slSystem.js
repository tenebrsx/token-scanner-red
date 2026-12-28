/**
 * Pure, direction-agnostic Dynamic Stop-Loss System for Duds (`slSystem.js`)
 *
 * Complements `tpSystem.js` by cutting failed setups ("duds") early before they
 * bleed into a full hard Stop-Loss — WITHOUT choking healthy winning staircases:
 *
 *   1. VWAP_RECLAIM_SL   — Price reclaims & holds wrong side of session VWAP since entry
 *   2. TIME_DECAY_SL     — Trade never reaches `decayMaxMfePct` after `decayWindowMin` and is red
 *   3. ADV_SPIKE_SL      — Immediate adverse squeeze inside first `spikeWindowMin` minutes
 *   4. STEP_TRAIL_SL     — Ratchets SL tighter (half-risk / BE) after real MFE milestones
 *   5. FLAT_LOSS_SL      — Price stalls sideways while underwater (`<= flatLossMaxPnlPct`)
 *   6. maxSlPct          — Optional hard % cap on initial Stop-Loss distance
 *
 * Also exports `simulateTpSlTrade` to compose `tpSystem.js` + `slSystem.js` identically
 * in 1m backtests, live shadow wallets, and future live execution.
 */

import { createTpState, evaluateTpBar } from './tpSystem.js';

export const SL_SYSTEM_DEFAULTS = {
  // Optional hard cap on initial SL distance (null = use strategy's raw slPrice)
  maxSlPct: null,

  // Rule 1: Trade-VWAP Reclaim Stop
  vwapEnabled: false,
  vwapMinElapsedMin: 30,       // wait before checking so entry spread/retest settles
  vwapBufferPct: 0.3,          // price must cross beyond VWAP by >= buffer%
  vwapConfirmBars: 10,         // consecutive closes on wrong side of VWAP
  vwapMaxPnlPct: 0.0,          // only cut if current PnL <= this (0.0 = never cut green trades)

  // Rule 2: Time-Decay / Dead-Trade Stop
  decayEnabled: false,
  decayWindowMin: 180,         // check once elapsed >= 180m
  decayMaxMfePct: 2.0,         // trade never even reached +2.0% favorable
  decayMaxPnlPct: -1.0,        // and is currently <= -1.0% underwater
  decayPartialFrac: 0,         // 0 = close 100%, 0.5 = de-risk 50% once and keep half alive

  // Rule 3: Early Adverse-Spike Cut (immediate squeeze protection)
  spikeEnabled: false,
  spikeWindowMin: 45,          // only active inside first 45m
  spikeLossPct: 5.0,           // cut if unrealized loss hits <= -5.0%
  spikeConfirmBars: 1,         // consecutive closes (1 = immediate)

  // Rule 3b: Volume-Confirmed Adverse Push
  volPushEnabled: false,
  volPushMinElapsedMin: 15,    // wait for entry noise to settle
  volPushMaxElapsedMin: 120,   // stop checking after 2h
  volPushLossPct: 4.0,         // cut if unrealized loss <= -4.0%
  volPushMult: 2.0,            // while trailing 5m avg vol >= 2.0x pre-entry avg vol

  // Rule 4: Step / Milestone Trailing SL (never tighten prematurely!)
  stepTrailEnabled: false,
  stepTrailLevels: [],         // [{ mfePct: 5, slPnlPct: -2 }, { mfePct: 7, slPnlPct: 0 }]

  // Rule 5: Sideways-in-Loss Stop (mirror of FLAT_TP)
  flatLossEnabled: false,
  flatLossWindowMin: 120,      // sideways inside band for >= 120m
  flatLossBandPct: 2.0,        // (high - low) / mid * 100 <= 2.0%
  flatLossMinElapsedMin: 60,   // wait before checking
  flatLossMaxPnlPct: -1.5      // only cut if underwater <= -1.5%
};

export const SL_PRESETS = {
  CLASSIC_ONLY: {
    vwapEnabled: false,
    decayEnabled: false,
    spikeEnabled: false,
    stepTrailEnabled: false,
    flatLossEnabled: false,
    maxSlPct: null
  }
};

function round(v, d = 3) {
  return Number.isFinite(v) ? Number(v.toFixed(d)) : 0;
}

function pctGain(side, entry, price) {
  if (!(entry > 0) || !(price > 0)) return 0;
  return side === 'LONG'
    ? ((price - entry) / entry) * 100
    : ((entry - price) / entry) * 100;
}

function slPriceForPnlPct(side, entry, pnlPct) {
  return side === 'LONG'
    ? entry * (1 + pnlPct / 100)
    : entry * (1 - pnlPct / 100);
}

export function applyMaxSlCap(side, entryPrice, rawSlPrice, maxSlPct) {
  if (!(maxSlPct > 0) || !(entryPrice > 0)) return rawSlPrice;
  const capPrice = side === 'LONG'
    ? entryPrice * (1 - maxSlPct / 100)
    : entryPrice * (1 + maxSlPct / 100);
  if (!Number.isFinite(rawSlPrice) || rawSlPrice <= 0) return capPrice;
  return side === 'LONG' ? Math.max(rawSlPrice, capPrice) : Math.min(rawSlPrice, capPrice);
}

function computeFlatStats(windowBars, nowTs, windowMin) {
  const cutoff = nowTs - windowMin * 60_000;
  const relevant = [];
  for (let i = 0; i < windowBars.length; i++) {
    if (windowBars[i].ts >= cutoff) relevant.push(windowBars[i]);
  }
  if (relevant.length < 2 || relevant[0].ts > cutoff) {
    return { ready: false, rangePct: 0 };
  }
  let hi = -Infinity, lo = Infinity;
  for (let i = 0; i < relevant.length; i++) {
    if (relevant[i].high > hi) hi = relevant[i].high;
    if (relevant[i].low < lo) lo = relevant[i].low;
  }
  const mid = (hi + lo) / 2;
  return { ready: true, rangePct: mid > 0 ? round(((hi - lo) / mid) * 100, 3) : 0 };
}

/**
 * Initialize immutable state for the SL dud-cutter.
 */
export function createSlState({
  side = 'SHORT',
  entryPrice,
  slPrice,
  entryTs = 0,
  baseAvgVol = 0,
  options = {}
}) {
  const normSide = String(side).toUpperCase() === 'LONG' ? 'LONG' : 'SHORT';
  const cfg = { ...SL_SYSTEM_DEFAULTS, ...options };
  const initialSl = applyMaxSlCap(normSide, entryPrice, slPrice, cfg.maxSlPct);
  const sortedSteps = Array.isArray(cfg.stepTrailLevels)
    ? [...cfg.stepTrailLevels].sort((a, b) => a.mfePct - b.mfePct)
    : [];

  return {
    side: normSide,
    entryPrice,
    slPrice: initialSl,
    entryTs,
    baseAvgVol: Number.isFinite(baseAvgVol) && baseAvgVol > 0 ? baseAvgVol : 0,
    cfg: { ...cfg, stepTrailLevels: sortedSteps },
    bestPrice: entryPrice,
    bestMfePct: 0,
    pv: 0,
    vv: 0,
    tradeVwap: entryPrice,
    vwapStreak: 0,
    spikeStreak: 0,
    decayPartialDone: false,
    stepTrailLevelIdx: -1,
    lastTs: entryTs,
    lastPrice: entryPrice,
    recentVols: [],
    windowBars: []
  };
}

/**
 * Step the SL dud-cutter forward by one candle/tick `{ ts, open, high, low, close, volume }`.
 * Returns `{ state, slPrice, exitEvent }`:
 *   - `slPrice`: possibly tightened stop-loss price (never widens!)
 *   - `exitEvent`: null OR `{ reason, price, ts, meta }`
 */
export function evaluateSlBar(prevState, bar, { tp1Done = false, currentSlPrice = null } = {}) {
  const s = prevState;
  const cfg = s.cfg;
  const isLong = s.side === 'LONG';
  const ts = bar.ts;
  const high = bar.high ?? bar.close;
  const low = bar.low ?? bar.close;
  const close = bar.close;
  const vol = bar.volume ?? 1;

  // Never loosen SL; respect external tightening (e.g. BE move on TP1)
  let slPrice = s.slPrice;
  if (Number.isFinite(currentSlPrice) && currentSlPrice > 0) {
    slPrice = isLong ? Math.max(slPrice, currentSlPrice) : Math.min(slPrice, currentSlPrice);
  }

  // Update running trade VWAP since entry
  const tp = (high + low + close) / 3;
  const pv = s.pv + tp * vol;
  const vv = s.vv + vol;
  const tradeVwap = vv > 0 ? pv / vv : s.entryPrice;

  // Update best favorable excursion
  const favPrice = isLong ? high : low;
  const bestPrice = isLong ? Math.max(s.bestPrice, favPrice) : Math.min(s.bestPrice, favPrice);
  const bestMfePct = Math.max(s.bestMfePct, pctGain(s.side, s.entryPrice, bestPrice));
  const curPnlPct = pctGain(s.side, s.entryPrice, close);
  const elapsedMin = (ts - s.entryTs) / 60_000;

  // Maintain rolling 5m vols for VOL_PUSH_SL
  const recentVols = cfg.volPushEnabled
    ? [...s.recentVols.slice(-4), vol]
    : [];

  // Maintain rolling window for FLAT_LOSS_SL
  const keepAfter = ts - (cfg.flatLossWindowMin * 60_000 + 60_000);
  const windowBars = cfg.flatLossEnabled
    ? [...s.windowBars.filter((b) => b.ts >= keepAfter), { ts, high, low, close }]
    : [];

  // Rule 4: Step / Milestone Trailing SL (tightens SL price for next bar — never cuts green winners directly!)
  let stepTrailLevelIdx = s.stepTrailLevelIdx;
  if (cfg.stepTrailEnabled && !tp1Done && cfg.stepTrailLevels.length) {
    for (let i = stepTrailLevelIdx + 1; i < cfg.stepTrailLevels.length; i++) {
      const lv = cfg.stepTrailLevels[i];
      if (bestMfePct >= lv.mfePct) {
        const candidate = slPriceForPnlPct(s.side, s.entryPrice, lv.slPnlPct);
        slPrice = isLong ? Math.max(slPrice, candidate) : Math.min(slPrice, candidate);
        stepTrailLevelIdx = i;
      }
    }
  }

  let exitEvent = null;
  let vwapStreak = s.vwapStreak;
  let spikeStreak = s.spikeStreak;
  let decayPartialDone = s.decayPartialDone;

  // Don't run dud-cutters after TP1 is already banked (runner is protected by BE stop + TP system)
  if (!tp1Done) {
    // Rule 3: Early Adverse-Spike Cut
    if (cfg.spikeEnabled && elapsedMin <= cfg.spikeWindowMin) {
      if (curPnlPct <= -Math.abs(cfg.spikeLossPct)) spikeStreak += 1;
      else spikeStreak = 0;
      if (spikeStreak >= Math.max(1, cfg.spikeConfirmBars || 1)) {
        exitEvent = {
          reason: 'ADV_SPIKE_SL',
          price: close,
          ts,
          closeFrac: 1.0,
          meta: { pnlPct: round(curPnlPct, 2), elapsedMin: round(elapsedMin, 1), streak: spikeStreak }
        };
      }
    } else {
      spikeStreak = 0;
    }

    // Rule 3b: Volume-Confirmed Adverse Push
    if (
      !exitEvent &&
      cfg.volPushEnabled &&
      s.baseAvgVol > 0 &&
      elapsedMin >= cfg.volPushMinElapsedMin &&
      elapsedMin <= cfg.volPushMaxElapsedMin &&
      curPnlPct <= -Math.abs(cfg.volPushLossPct)
    ) {
      const avg5 = recentVols.reduce((a, v) => a + v, 0) / recentVols.length;
      if (avg5 >= s.baseAvgVol * cfg.volPushMult) {
        exitEvent = {
          reason: 'VOL_PUSH_SL',
          price: close,
          ts,
          closeFrac: 1.0,
          meta: { pnlPct: round(curPnlPct, 2), volMult: round(avg5 / s.baseAvgVol, 2), elapsedMin: round(elapsedMin, 1) }
        };
      }
    }

    // Rule 1: Trade-VWAP Reclaim Stop
    if (!exitEvent && cfg.vwapEnabled && elapsedMin >= cfg.vwapMinElapsedMin) {
      const wrongSide = isLong
        ? close < tradeVwap * (1 - cfg.vwapBufferPct / 100)
        : close > tradeVwap * (1 + cfg.vwapBufferPct / 100);
      if (wrongSide && curPnlPct <= cfg.vwapMaxPnlPct) vwapStreak += 1;
      else vwapStreak = 0;
      if (vwapStreak >= Math.max(1, cfg.vwapConfirmBars || 1)) {
        exitEvent = {
          reason: 'VWAP_RECLAIM_SL',
          price: close,
          ts,
          closeFrac: 1.0,
          meta: { pnlPct: round(curPnlPct, 2), tradeVwap: round(tradeVwap, 6), streak: vwapStreak }
        };
      }
    } else if (!cfg.vwapEnabled) {
      vwapStreak = 0;
    }

    // Rule 2: Time-Decay / Dead-Red Stop (supports optional 50% partial de-risk!)
    if (
      !exitEvent &&
      cfg.decayEnabled &&
      elapsedMin >= cfg.decayWindowMin &&
      bestMfePct < cfg.decayMaxMfePct &&
      curPnlPct <= cfg.decayMaxPnlPct
    ) {
      if (cfg.decayPartialFrac > 0 && cfg.decayPartialFrac < 1) {
        if (!decayPartialDone) {
          decayPartialDone = true;
          exitEvent = {
            reason: 'TIME_DECAY_PARTIAL',
            price: close,
            ts,
            closeFrac: cfg.decayPartialFrac,
            meta: { pnlPct: round(curPnlPct, 2), bestMfePct: round(bestMfePct, 2), elapsedMin: round(elapsedMin, 1) }
          };
        }
      } else {
        exitEvent = {
          reason: 'TIME_DECAY_SL',
          price: close,
          ts,
          closeFrac: 1.0,
          meta: { pnlPct: round(curPnlPct, 2), bestMfePct: round(bestMfePct, 2), elapsedMin: round(elapsedMin, 1) }
        };
      }
    }

    // Rule 5: Sideways-in-Loss Stop
    if (!exitEvent && cfg.flatLossEnabled && elapsedMin >= cfg.flatLossMinElapsedMin && curPnlPct <= cfg.flatLossMaxPnlPct) {
      const fs = computeFlatStats(windowBars, ts, cfg.flatLossWindowMin);
      if (fs.ready && fs.rangePct <= cfg.flatLossBandPct) {
        exitEvent = {
          reason: 'FLAT_LOSS_SL',
          price: close,
          ts,
          closeFrac: 1.0,
          meta: { pnlPct: round(curPnlPct, 2), rangePct: fs.rangePct, windowMin: cfg.flatLossWindowMin }
        };
      }
    }
  }

  return {
    state: {
      ...s,
      slPrice,
      bestPrice,
      bestMfePct: round(bestMfePct, 3),
      pv,
      vv,
      tradeVwap,
      vwapStreak,
      spikeStreak,
      decayPartialDone,
      stepTrailLevelIdx,
      lastTs: ts,
      lastPrice: close,
      recentVols,
      windowBars
    },
    slPrice,
    exitEvent
  };
}

export function getSlStatus(state) {
  if (!state) return null;
  return {
    side: state.side,
    slPrice: state.slPrice,
    tradeVwap: round(state.tradeVwap, 6),
    bestMfePct: round(state.bestMfePct, 2),
    currentPnlPct: round(pctGain(state.side, state.entryPrice, state.lastPrice), 2),
    vwapStreak: state.vwapStreak,
    spikeStreak: state.spikeStreak,
    stepTrailLevelIdx: state.stepTrailLevelIdx
  };
}

/**
 * Full 1m trade simulation composing `tpSystem.js` + `slSystem.js` together.
 */
export function simulateTpSlTrade({
  bars1m,
  startIdx = 0,
  side = 'SHORT',
  slPrice,
  tp1Pct,
  tp2Pct,
  atrPct = null,
  fundingMap = null,
  friction = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 },
  tpOptions = {},
  slOptions = {}
}) {
  const b0 = bars1m[startIdx];
  if (!b0) return null;
  const isLong = String(side).toUpperCase() === 'LONG';
  const normSide = isLong ? 'LONG' : 'SHORT';
  const entryPrice = isLong
    ? b0[1] * (1 + friction.entrySlip / 100)
    : b0[1] * (1 - friction.entrySlip / 100);
  const tp1Price = tp1Pct ? entryPrice * (isLong ? 1 + tp1Pct / 100 : 1 - tp1Pct / 100) : null;
  const tp2Price = tp2Pct ? entryPrice * (isLong ? 1 + tp2Pct / 100 : 1 - tp2Pct / 100) : null;
  const cappedSl = applyMaxSlCap(normSide, entryPrice, slPrice, slOptions.maxSlPct ?? null);

  let tpState = createTpState({
    side: normSide,
    entryPrice,
    slPrice: cappedSl,
    tp1Price,
    tp2Price,
    entryTs: b0[0],
    atrPct,
    options: tpOptions
  });
  // Pre-entry 15m avg volume for VOL_PUSH_SL
  let bv = 0, bn = 0;
  for (let k = Math.max(0, startIdx - 15); k < startIdx; k++) {
    bv += bars1m[k][5] || 0; bn++;
  }
  const baseAvgVol = bn > 0 && bv > 0 ? bv / bn : 0;

  let slState = createSlState({
    side: normSide,
    entryPrice,
    slPrice: cappedSl,
    entryTs: b0[0],
    baseAvgVol,
    options: slOptions
  });

  const maxHold = tpOptions.maxHoldMin ?? 720;
  const end = Math.min(bars1m.length - 1, startIdx + maxHold);
  let grossPct = 0;
  let fundPct = 0;
  const fills = [];

  for (let j = startIdx; j <= end; j++) {
    const b = bars1m[j];
    const bar = { ts: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 1 };
    if (fundingMap && tpState.remaining > 0) {
      const f = fundingMap.get(b[0]);
      if (f) fundPct += (isLong ? -f : f) * 100 * tpState.remaining;
    }

    // 1) Evaluate TP + hard SL / BE / TP1 / TP2 / FLAT_TP / NEAR_TP_BOUNCE
    const tpRes = evaluateTpBar(tpState, bar);
    tpState = tpRes.state;
    for (const ev of tpRes.events) {
      let fillPrice = ev.price;
      if (ev.reason === 'SL' || ev.reason === 'BE_STOP') {
        fillPrice = isLong ? ev.price * (1 - friction.stopSlip / 100) : ev.price * (1 + friction.stopSlip / 100);
      } else if (ev.reason === 'TIME_STOP' || ev.reason === 'FLAT_TP' || ev.reason === 'NEAR_TP_BOUNCE') {
        fillPrice = isLong ? ev.price * (1 - friction.entrySlip / 100) : ev.price * (1 + friction.entrySlip / 100);
      }
      grossPct += pctGain(normSide, entryPrice, fillPrice) * ev.closeFrac;
      fills.push({ ...ev, fillPrice });
    }
    if (tpRes.closed) break;

    // 2) Evaluate SL dud-cutters & step-trail tightening (supports full OR partial close!)
    const slRes = evaluateSlBar(slState, bar, { tp1Done: tpState.tp1Done, currentSlPrice: tpState.slPrice });
    slState = slRes.state;
    if (slRes.exitEvent) {
      const fillPrice = isLong
        ? slRes.exitEvent.price * (1 - friction.stopSlip / 100)
        : slRes.exitEvent.price * (1 + friction.stopSlip / 100);
      const frac = Math.min(tpState.remaining, slRes.exitEvent.closeFrac ?? 1.0);
      grossPct += pctGain(normSide, entryPrice, fillPrice) * frac;
      fills.push({ ...slRes.exitEvent, fillPrice, closeFrac: frac });
      const nextRem = Math.max(0, tpState.remaining - frac);
      tpState = { ...tpState, remaining: nextRem, closed: nextRem <= 1e-9 };
      if (tpState.closed) break;
    }
    // Propagate tightened step-trail SL into tpState for next bar
    if (isLong ? slRes.slPrice > tpState.slPrice : slRes.slPrice < tpState.slPrice) {
      tpState = { ...tpState, slPrice: slRes.slPrice };
    }
  }

  if (!tpState.closed) {
    const last = bars1m[end];
    const fillPrice = isLong
      ? last[4] * (1 - friction.entrySlip / 100)
      : last[4] * (1 + friction.entrySlip / 100);
    grossPct += pctGain(normSide, entryPrice, fillPrice) * tpState.remaining;
    fills.push({ reason: 'TIME_STOP', price: last[4], fillPrice, closeFrac: tpState.remaining, ts: last[0] });
  }

  return {
    net: grossPct + fundPct - friction.feeRt,
    grossPct,
    fundPct,
    exitTs: fills.at(-1)?.ts ?? bars1m[end][0],
    exitReason: fills.at(-1)?.reason ?? 'TIME_STOP',
    fills,
    bestMfePct: tpState.bestMfePct
  };
}
