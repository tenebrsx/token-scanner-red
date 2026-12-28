/**
 * Pure, direction-agnostic Dynamic Take-Profit System (`tpSystem.js`)
 *
 * Adds two adaptive exit rules on top of standard SL / TP1 (+BE) / TP2 / MaxHold:
 *   1. FLAT_TP (Sideways Stall Exit)
 *      If price stays sideways inside a tight high-low band (`<= flatBandPct`)
 *      for at least `flatWindowMin` minutes (optionally requiring profit >= `flatMinProfitPct`
 *      and elapsed time >= `flatMinElapsedMin`), trigger TP and close the remaining position.
 *
 *   2. NEAR_TP_BOUNCE (Failed-Target Protection)
 *      If price approaches TP1 or TP2 (reaches >= `nearTpFrac` of the distance from entry
 *      to the active target, OR within `nearTpAbsPct` of the target) and then bounces back
 *      `>= bouncePct` off the best favorable price, trigger TP to lock in the move.
 *
 * Pure & deterministic: identical logic in 1m backtests, live shadow wallets, and UI previews.
 */

export const TP_SYSTEM_DEFAULTS = {
  // Standard legs
  tp1Scale: 0.50,
  moveSlToBeOnTp1: true,
  maxHoldMin: 720,

  // Rule 1: Flat / Sideways Stall TP
  flatEnabled: false,
  flatWindowMin: 120,          // must stay sideways for >= 120m
  flatBandPct: 2.0,            // (maxHigh - minLow) / midPrice * 100 <= 2.0% (used when flatAtrMult is null)
  flatAtrMult: null,           // optional: dynamic band = atrPct * flatAtrMult
  flatMinBandPct: 1.0,         // floor for ATR-normalized band
  flatMaxBandPct: 5.0,         // ceiling for ATR-normalized band
  flatMinElapsedMin: 60,       // wait at least 60m after entry before checking
  flatMinProfitPct: 1.0,       // only exit as TP if unrealized gain >= +1.0% (-Infinity to allow flat/red)
  flatRequireNoNewBestMin: 0,  // optional: also require no new MFE high/low for >= X minutes
  flatFastProfitPct: null,     // optional: profit-scaled patience threshold (e.g. 5.0%)
  flatFastWindowMin: null,     // optional: shorter flat window once profit >= flatFastProfitPct
  flatScope: 'BOTH',           // 'BOTH' | 'PRE_TP1' | 'POST_TP1'

  // Rule 2: Near-TP Bounce Exit
  nearTpEnabled: false,
  nearTp1Frac: 0.80,           // arm once >= 80% of the way to TP1 (e.g. +6.4% on an 8% TP1)
  nearTp2Frac: 0.80,           // arm once >= 80% of the way to TP2 (e.g. +14.4% on an 18% TP2)
  nearTpAbsPct: null,          // optional: override/OR within X% of target (e.g. 1.5%)
  bouncePct: 2.0,              // trigger exit if price bounces >= 2.0% off best favorable price
  nearTpConfirmBars: 1,        // consecutive bars staying >= bouncePct off best price (1 = immediate)
  nearTpScope: 'BOTH',         // 'BOTH' | 'PRE_TP1' | 'POST_TP1'
  nearTpAction: 'CLOSE_ALL'    // 'CLOSE_ALL' | 'TRIGGER_TP1' (for PRE_TP1 only, else close remainder)
};

/**
 * Empirically tested presets (18m 1m backtest across H2'25 + H1'26 + blind Q3/Q4'26):
 *   - BALANCED_STALL_RUNNER: Best risk/reward upgrade. Exits 3h tight sideways stall (<=2.0%)
 *     AND protects near-TP2 runners after TP1 is already banked (80% of TP2, 3% bounce).
 *   - CONSERVATIVE_LOCK: Higher win-rate / lower drawdown mode (triggers TP1 early if within
 *     85% of TP1 and bounces 2%; costs some runner upside).
 *   - STRICT_CLASSIC: Disables both adaptive rules (pure SL / TP1+BE / TP2 / MaxHold).
 */
export const TP_PRESETS = {
  STRICT_CLASSIC: {
    flatEnabled: false,
    nearTpEnabled: false
  },
  BALANCED_STALL_RUNNER: {
    flatEnabled: true,
    flatWindowMin: 180,
    flatBandPct: 2.0,
    flatMinElapsedMin: 120,
    flatMinProfitPct: -Infinity,
    flatScope: 'BOTH',
    nearTpEnabled: true,
    nearTp1Frac: 0.80,
    nearTp2Frac: 0.80,
    bouncePct: 3.0,
    nearTpScope: 'POST_TP1',
    nearTpAction: 'CLOSE_ALL'
  },
  CONSERVATIVE_LOCK: {
    flatEnabled: true,
    flatWindowMin: 120,
    flatBandPct: 2.0,
    flatMinElapsedMin: 60,
    flatMinProfitPct: 1.0,
    flatScope: 'BOTH',
    nearTpEnabled: true,
    nearTp1Frac: 0.85,
    nearTp2Frac: 0.85,
    bouncePct: 2.0,
    nearTpScope: 'BOTH',
    nearTpAction: 'TRIGGER_TP1'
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

function distToTargetPct(side, entry, target) {
  return Math.max(0, pctGain(side, entry, target));
}

function bounceFromBestPct(side, bestPrice, currentPrice) {
  if (!(bestPrice > 0) || !(currentPrice > 0)) return 0;
  return side === 'LONG'
    ? Math.max(0, ((bestPrice - currentPrice) / bestPrice) * 100)
    : Math.max(0, ((currentPrice - bestPrice) / bestPrice) * 100);
}

function scopeAllows(scope, tp1Done) {
  if (scope === 'PRE_TP1') return !tp1Done;
  if (scope === 'POST_TP1') return tp1Done;
  return true;
}

function isNearTarget(mfePct, targetDistPct, frac, absPct) {
  if (!(targetDistPct > 0)) return false;
  const byFrac = frac !== null && frac !== undefined && mfePct >= targetDistPct * frac;
  const byAbs = absPct !== null && absPct !== undefined && mfePct >= Math.max(0, targetDistPct - absPct);
  return byFrac || byAbs;
}

/**
 * Initialize immutable state for a single position tracked by the TP system.
 */
export function createTpState({
  side = 'SHORT',
  entryPrice,
  slPrice,
  tp1Price = null,
  tp2Price = null,
  entryTs = 0,
  atrPct = null,
  options = {}
}) {
  const normSide = String(side).toUpperCase() === 'LONG' ? 'LONG' : 'SHORT';
  const cfg = { ...TP_SYSTEM_DEFAULTS, ...options };
  return {
    side: normSide,
    entryPrice,
    slPrice,
    tp1Price,
    tp2Price,
    entryTs,
    atrPct: Number.isFinite(atrPct) && atrPct > 0 ? atrPct : null,
    cfg,
    tp1Done: false,
    remaining: 1.0,
    closed: false,
    bestPrice: entryPrice,
    bestMfePct: 0,
    lastNewBestTs: entryTs,
    nearTp1Armed: false,
    nearTp2Armed: false,
    bounceStreak: 0,
    lastPrice: entryPrice,
    lastTs: entryTs,
    lastRangePct: 0,
    lastBouncePct: 0,
    flatWindowStartTs: entryTs,
    // Rolling bar history for flat/sideways detection: [{ ts, high, low, close }]
    windowBars: []
  };
}

function resolveEffectiveBandPct(cfg, atrPct) {
  if (cfg.flatAtrMult !== null && cfg.flatAtrMult !== undefined && cfg.flatAtrMult > 0 && atrPct > 0) {
    const raw = atrPct * cfg.flatAtrMult;
    return Math.min(cfg.flatMaxBandPct, Math.max(cfg.flatMinBandPct, raw));
  }
  return cfg.flatBandPct;
}

/**
 * Compute sideways range stats over the trailing `windowMin` minutes.
 * Accepts windowBars ordered oldest -> newest with `{ ts, high, low, close }`.
 */
function computeFlatStats(windowBars, nowTs, windowMin) {
  const windowMs = windowMin * 60_000;
  const cutoff = nowTs - windowMs;
  const relevant = [];
  for (let i = 0; i < windowBars.length; i++) {
    if (windowBars[i].ts >= cutoff) relevant.push(windowBars[i]);
  }
  if (relevant.length < 2) {
    return { ready: false, spanMin: 0, rangePct: 0, high: 0, low: 0 };
  }
  const first = relevant[0];
  const spanMin = (nowTs - first.ts) / 60_000;
  // Require the full requested window duration
  if (first.ts > cutoff) {
    return { ready: false, spanMin: round(spanMin, 1), rangePct: 0, high: 0, low: 0 };
  }
  let hi = -Infinity;
  let lo = Infinity;
  for (let i = 0; i < relevant.length; i++) {
    const b = relevant[i];
    if (b.high > hi) hi = b.high;
    if (b.low < lo) lo = b.low;
  }
  const mid = (hi + lo) / 2;
  const rangePct = mid > 0 ? ((hi - lo) / mid) * 100 : 0;
  return {
    ready: true,
    spanMin: round(spanMin, 1),
    rangePct: round(rangePct, 3),
    high: hi,
    low: lo
  };
}

/**
 * Step the TP system forward by one candle/tick (`{ ts, open, high, low, close }`).
 *
 * Returns `{ state, events, closed }`:
 *   events: array of `{ reason, price, closeFrac, ts, meta }`
 *     reason: 'SL' | 'TP1' | 'TP2' | 'NEAR_TP_BOUNCE' | 'FLAT_TP' | 'TIME_STOP'
 */
export function evaluateTpBar(prevState, bar) {
  if (prevState.closed || !bar) return { state: prevState, events: [], closed: prevState.closed };

  const s = prevState;
  const cfg = s.cfg;
  const isLong = s.side === 'LONG';
  const ts = bar.ts;
  const open = bar.open ?? bar.close;
  const high = bar.high ?? bar.close;
  const low = bar.low ?? bar.close;
  const close = bar.close;
  const events = [];

  let slPrice = s.slPrice;
  let tp1Done = s.tp1Done;
  let remaining = s.remaining;
  let closed = false;
  let bestPrice = s.bestPrice;
  let bestMfePct = s.bestMfePct;
  let lastNewBestTs = s.lastNewBestTs;
  let nearTp1Armed = s.nearTp1Armed;
  let nearTp2Armed = s.nearTp2Armed;
  let bounceStreak = s.bounceStreak;
  const atrPct = Number.isFinite(bar.atrPct) && bar.atrPct > 0 ? bar.atrPct : s.atrPct;

  // 1) Update rolling sideways window (keep enough for max possible flat window)
  const keepWindowMin = Math.max(cfg.flatWindowMin, cfg.flatFastWindowMin || 0);
  const keepAfter = ts - (keepWindowMin * 60_000 + 60_000);
  const windowBars = s.windowBars.length
    ? s.windowBars.filter((b) => b.ts >= keepAfter)
    : [];
  windowBars.push({ ts, high, low, close });

  // 2) Conservative SL check first (before favorable intrabar updates)
  const slHit = isLong ? low <= slPrice : high >= slPrice;
  if (slHit) {
    const fill = isLong ? Math.min(slPrice, open) : Math.max(slPrice, open);
    events.push({ reason: tp1Done ? 'BE_STOP' : 'SL', price: fill, closeFrac: remaining, ts });
    remaining = 0;
    closed = true;
  }

  // 3) Update best favorable price & MFE before checking TP / near-TP
  if (!closed) {
    const favPrice = isLong ? high : low;
    const isNewBest = isLong ? favPrice > bestPrice : favPrice < bestPrice;
    if (isNewBest) {
      bestPrice = favPrice;
      bestMfePct = Math.max(bestMfePct, pctGain(s.side, s.entryPrice, bestPrice));
      lastNewBestTs = ts;
    }

    // Hard TP2 hit
    if (s.tp2Price && (isLong ? high >= s.tp2Price : low <= s.tp2Price)) {
      events.push({ reason: 'TP2', price: s.tp2Price, closeFrac: remaining, ts });
      remaining = 0;
      closed = true;
    }
    // Hard TP1 partial hit
    else if (!tp1Done && s.tp1Price && (isLong ? high >= s.tp1Price : low <= s.tp1Price)) {
      const slice = Math.min(remaining, cfg.tp1Scale);
      events.push({ reason: 'TP1', price: s.tp1Price, closeFrac: slice, ts });
      remaining = Math.max(0, remaining - slice);
      tp1Done = true;
      bounceStreak = 0; // reset streak when switching from TP1 -> TP2 guard
      if (cfg.moveSlToBeOnTp1) slPrice = s.entryPrice;
      if (remaining <= 1e-9) closed = true;
    }
  }

  // 4) Adaptive Rule B: NEAR_TP_BOUNCE (check on bar close with optional consecutive-bar confirm)
  const lastBouncePct = bounceFromBestPct(s.side, bestPrice, close);
  if (!closed && cfg.nearTpEnabled && scopeAllows(cfg.nearTpScope, tp1Done)) {
    const tp1Dist = s.tp1Price ? distToTargetPct(s.side, s.entryPrice, s.tp1Price) : 0;
    const tp2Dist = s.tp2Price ? distToTargetPct(s.side, s.entryPrice, s.tp2Price) : 0;

    if (!tp1Done && !nearTp1Armed && isNearTarget(bestMfePct, tp1Dist, cfg.nearTp1Frac, cfg.nearTpAbsPct)) {
      nearTp1Armed = true;
    }
    if (tp1Done && !nearTp2Armed && isNearTarget(bestMfePct, tp2Dist, cfg.nearTp2Frac, cfg.nearTpAbsPct)) {
      nearTp2Armed = true;
    }

    const armed = (!tp1Done && nearTp1Armed) || (tp1Done && nearTp2Armed);
    if (armed && lastBouncePct >= cfg.bouncePct) bounceStreak += 1;
    else bounceStreak = 0;

    const confirmNeed = Math.max(1, cfg.nearTpConfirmBars || 1);
    if (armed && bounceStreak >= confirmNeed) {
      const activeTag = tp1Done ? 'TP2' : 'TP1';
      if (!tp1Done && cfg.nearTpAction === 'TRIGGER_TP1') {
        const slice = Math.min(remaining, cfg.tp1Scale);
        events.push({
          reason: 'NEAR_TP_BOUNCE',
          price: close,
          closeFrac: slice,
          ts,
          meta: { target: activeTag, bestMfePct: round(bestMfePct, 2), bouncePct: round(lastBouncePct, 2), confirmBars: bounceStreak }
        });
        remaining = Math.max(0, remaining - slice);
        tp1Done = true;
        bounceStreak = 0;
        if (cfg.moveSlToBeOnTp1) slPrice = s.entryPrice;
        if (remaining <= 1e-9) closed = true;
      } else {
        events.push({
          reason: 'NEAR_TP_BOUNCE',
          price: close,
          closeFrac: remaining,
          ts,
          meta: { target: activeTag, bestMfePct: round(bestMfePct, 2), bouncePct: round(lastBouncePct, 2), confirmBars: bounceStreak }
        });
        remaining = 0;
        closed = true;
      }
    }
  } else {
    bounceStreak = 0;
  }

  // 5) Adaptive Rule A: FLAT_TP (Sideways Stall Exit with optional ATR band, no-new-best & profit scaling)
  const elapsedMin = (ts - s.entryTs) / 60_000;
  const curPnlPct = pctGain(s.side, s.entryPrice, close);
  const useFastWindow =
    cfg.flatFastProfitPct !== null &&
    cfg.flatFastProfitPct !== undefined &&
    cfg.flatFastWindowMin > 0 &&
    curPnlPct >= cfg.flatFastProfitPct;
  const effectiveWindowMin = useFastWindow ? cfg.flatFastWindowMin : cfg.flatWindowMin;
  const effectiveBandPct = resolveEffectiveBandPct(cfg, atrPct);
  const flatStats = computeFlatStats(windowBars, ts, effectiveWindowMin);
  const sinceNewBestMin = (ts - lastNewBestTs) / 60_000;
  const noNewBestOk = !(cfg.flatRequireNoNewBestMin > 0) || sinceNewBestMin >= cfg.flatRequireNoNewBestMin;

  if (
    !closed &&
    cfg.flatEnabled &&
    scopeAllows(cfg.flatScope, tp1Done) &&
    flatStats.ready &&
    elapsedMin >= cfg.flatMinElapsedMin &&
    flatStats.rangePct <= effectiveBandPct &&
    curPnlPct >= cfg.flatMinProfitPct &&
    noNewBestOk
  ) {
    events.push({
      reason: 'FLAT_TP',
      price: close,
      closeFrac: remaining,
      ts,
      meta: {
        windowMin: effectiveWindowMin,
        bandPct: round(effectiveBandPct, 2),
        rangePct: flatStats.rangePct,
        sinceNewBestMin: round(sinceNewBestMin, 1),
        pnlPct: round(curPnlPct, 2)
      }
    });
    remaining = 0;
    closed = true;
  }

  // 6) Max hold time stop
  if (!closed && cfg.maxHoldMin > 0 && elapsedMin >= cfg.maxHoldMin) {
    events.push({ reason: 'TIME_STOP', price: close, closeFrac: remaining, ts });
    remaining = 0;
    closed = true;
  }

  const nextState = {
    ...s,
    slPrice,
    tp1Done,
    remaining,
    closed,
    atrPct,
    bestPrice,
    bestMfePct: round(bestMfePct, 3),
    lastNewBestTs,
    nearTp1Armed,
    nearTp2Armed,
    bounceStreak,
    lastPrice: close,
    lastTs: ts,
    lastRangePct: flatStats.rangePct,
    lastBouncePct: round(lastBouncePct, 3),
    windowBars
  };

  return { state: nextState, events, closed };
}

/**
 * Convenience helper: compute human-readable live status for UI / inspector / logs.
 */
export function getTpStatus(state) {
  if (!state) return null;
  const cfg = state.cfg;
  const curPnlPct = pctGain(state.side, state.entryPrice, state.lastPrice);
  const flatStats = computeFlatStats(state.windowBars, state.lastTs, cfg.flatWindowMin);
  return {
    side: state.side,
    closed: state.closed,
    tp1Done: state.tp1Done,
    remainingPct: round(state.remaining * 100, 1),
    currentPnlPct: round(curPnlPct, 2),
    bestMfePct: round(state.bestMfePct, 2),
    bouncePct: round(state.lastBouncePct, 2),
    nearTpArmed: (!state.tp1Done && state.nearTp1Armed) || (state.tp1Done && state.nearTp2Armed),
    nearTpTarget: state.tp1Done ? 'TP2' : 'TP1',
    flatReady: flatStats.ready,
    flatRangePct: flatStats.rangePct,
    flatBandPct: cfg.flatBandPct,
    flatSpanMin: flatStats.spanMin,
    flatWindowMin: cfg.flatWindowMin,
    flatTriggeredCondition:
      cfg.flatEnabled &&
      flatStats.ready &&
      flatStats.rangePct <= cfg.flatBandPct &&
      curPnlPct >= cfg.flatMinProfitPct
  };
}

/**
 * Simulate a full trade over an array of 1m OHLCV tuples `[ts, open, high, low, close, vol]`
 * using `evaluateTpBar`, accounting for funding & friction.
 */
export function simulateTpTrade({
  bars1m,
  startIdx = 0,
  side = 'SHORT',
  slPrice,
  tp1Pct,
  tp2Pct,
  atrPct = null,
  fundingMap = null,
  friction = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 },
  options = {}
}) {
  const b0 = bars1m[startIdx];
  if (!b0) return null;
  const isLong = String(side).toUpperCase() === 'LONG';
  const entryPrice = isLong
    ? b0[1] * (1 + friction.entrySlip / 100)
    : b0[1] * (1 - friction.entrySlip / 100);
  const tp1Price = tp1Pct ? entryPrice * (isLong ? 1 + tp1Pct / 100 : 1 - tp1Pct / 100) : null;
  const tp2Price = tp2Pct ? entryPrice * (isLong ? 1 + tp2Pct / 100 : 1 - tp2Pct / 100) : null;

  let state = createTpState({
    side: isLong ? 'LONG' : 'SHORT',
    entryPrice,
    slPrice,
    tp1Price,
    tp2Price,
    entryTs: b0[0],
    atrPct,
    options
  });

  const maxHold = options.maxHoldMin ?? TP_SYSTEM_DEFAULTS.maxHoldMin;
  const end = Math.min(bars1m.length - 1, startIdx + maxHold);
  let grossPct = 0;
  let fundPct = 0;
  const fills = [];

  for (let j = startIdx; j <= end; j++) {
    const b = bars1m[j];
    if (fundingMap && state.remaining > 0) {
      const f = fundingMap.get(b[0]);
      if (f) fundPct += (isLong ? -f : f) * 100 * state.remaining;
    }
    const res = evaluateTpBar(state, { ts: b[0], open: b[1], high: b[2], low: b[3], close: b[4] });
    state = res.state;
    for (const ev of res.events) {
      let fillPrice = ev.price;
      if (ev.reason === 'SL' || ev.reason === 'BE_STOP') {
        fillPrice = isLong
          ? ev.price * (1 - friction.stopSlip / 100)
          : ev.price * (1 + friction.stopSlip / 100);
      } else if (ev.reason === 'TIME_STOP' || ev.reason === 'FLAT_TP' || ev.reason === 'NEAR_TP_BOUNCE') {
        fillPrice = isLong
          ? ev.price * (1 - friction.entrySlip / 100)
          : ev.price * (1 + friction.entrySlip / 100);
      }
      grossPct += pctGain(state.side, entryPrice, fillPrice) * ev.closeFrac;
      fills.push({ ...ev, fillPrice });
    }
    if (res.closed) break;
  }

  // Fallback if data ends before maxHold
  if (!state.closed) {
    const last = bars1m[end];
    const fillPrice = isLong
      ? last[4] * (1 - friction.entrySlip / 100)
      : last[4] * (1 + friction.entrySlip / 100);
    grossPct += pctGain(state.side, entryPrice, fillPrice) * state.remaining;
    fills.push({ reason: 'TIME_STOP', price: last[4], fillPrice, closeFrac: state.remaining, ts: last[0] });
  }

  const exitTs = fills.at(-1)?.ts ?? bars1m[end][0];
  const exitReason = fills.at(-1)?.reason ?? 'TIME_STOP';
  return {
    net: grossPct + fundPct - friction.feeRt,
    grossPct,
    fundPct,
    exitTs,
    exitReason,
    fills,
    bestMfePct: state.bestMfePct
  };
}
