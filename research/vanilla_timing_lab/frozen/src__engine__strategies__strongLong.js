/**
 * Shared PURE Strategy Module — STRIA Strong Long Suite
 *
 * Single source of truth imported by BOTH:
 *   - Live engine (`src/engine/scanner.js` & future shadow wallets)
 *   - Backtests & live-tape replays (`src/backtest/*.js`)
 *
 * Accepts a normalized snapshot (same shape emitted by `src/exchanges/binance.js`
 * and `src/engine/liveTape.js`) and returns a deterministic decision object with
 * explicit data-availability flags so callers never confuse proxied vs real feeds.
 */
function computeRollingVwap(candles, lookback = 48) {
  let pv = 0;
  let v = 0;
  const start = Math.max(0, candles.length - lookback);
  for (let i = start; i < candles.length; i++) {
    const c = candles[i];
    const tp = (c.high + c.low + c.close) / 3;
    pv += tp * c.volume;
    v += c.volume;
  }
  return v > 0 ? pv / v : (candles.at(-1)?.close || 0);
}

function computeEmaLast(values, period) {
  if (!values.length) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) ema = values[i] * k + ema * (1 - k);
  return ema;
}

function computeAtr14(candles) {
  if (!candles || candles.length < 15) return candles?.at(-1)?.close * 0.015 || 0;
  let sum = 0;
  for (let i = candles.length - 14; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1].close;
    sum += Math.max(c.high - c.low, Math.abs(c.high - p), Math.abs(c.low - p));
  }
  return sum / 14;
}

function fmt(n) {
  return Number.isFinite(n) && n > 0 ? Number(n.toPrecision(6)) : null;
}

/**
 * Extracts normalized features shared by Strong Long evaluators.
 * Zero I/O, zero mutation, strictly causal (uses only provided bars <= now).
 */
export function extractStrongLongFeatures(snapshot, ctx = {}) {
  const {
    price = 0,
    change24hPct = 0,
    quoteVolume24h = 0,
    candles = [],
    fundingRate = 0,
    oiUsd = 0,
    oiChangePct = 0,
    oiChange1hPct = null,
    oiChange24hPct = null,
    spotCvdSlope = 0,
    perpCvdSlope = 0,
    retailLongRatioPct = 50,
    btcRelativeStrengthPct = 0,
    orderBook = null,
    hasSpotData = null,
    hasOrderBook = null,
    hasOiData = null
  } = snapshot || {};

  const dataFlags = {
    hasSpotData: hasSpotData !== null ? Boolean(hasSpotData) : spotCvdSlope !== perpCvdSlope,
    hasOrderBook: hasOrderBook !== null
      ? Boolean(hasOrderBook)
      : Boolean(orderBook?.bids?.length && orderBook?.asks?.length),
    hasOiData: hasOiData !== null ? Boolean(hasOiData) : oiUsd > 0
  };

  if (!price || !Array.isArray(candles) || candles.length < 22) {
    return { valid: false, reason: 'INSUFFICIENT_CANDLES', dataFlags };
  }

  const closes = candles.map((c) => c.close);
  const ema20 = computeEmaLast(closes, 20);
  const ema50 = computeEmaLast(closes, Math.min(50, closes.length));
  const atr = computeAtr14(candles);
  const atrPct = price > 0 ? (atr / price) * 100 : 0;
  const atrDen = Math.max(atr, price * 0.005);

  const vwap = computeRollingVwap(candles, 48) || price;
  const distEmaAtr = Math.abs(price - ema20) / atrDen;
  const distVwapAtr = vwap > 0 ? (price - vwap) / atrDen : 0;

  // Use last completed candle when live partial bar is present (ctx.lastClosed=true uses at(-1))
  const prevC = ctx.useLastBar ? candles.at(-1) : candles.at(-2);
  const prevC2 = ctx.useLastBar ? candles.at(-2) : candles.at(-3);
  if (!prevC || !prevC2) {
    return { valid: false, reason: 'INSUFFICIENT_CANDLES', dataFlags };
  }

  const prevRange = Math.max(1e-9, prevC.high - prevC.low);
  const lowerWickPct = ((Math.min(prevC.open, prevC.close) - prevC.low) / prevRange) * 100;
  const bodyPct = (Math.abs(prevC.close - prevC.open) / prevRange) * 100;
  const isHigherLow15m = prevC.low > prevC2.low && price > prevC.close;

  // Prior 16-bar swing high (excluding current/latest bar)
  const swingEnd = ctx.useLastBar ? candles.length : candles.length - 1;
  const swingStart = Math.max(0, swingEnd - 16);
  let priorHigh16 = 0;
  for (let i = swingStart; i < swingEnd; i++) {
    if (candles[i].high > priorHigh16) priorHigh16 = candles[i].high;
  }

  // 4h return from 15m candles (16 bars ago)
  const c4hIdx = Math.max(0, candles.length - 17);
  const close4h = candles[c4hIdx].close;
  const change4hPct = close4h > 0 ? ((price - close4h) / close4h) * 100 : 0;

  const btc1hPct = ctx.btcChange1hPct ?? 0;
  const btc4hPct = ctx.btcChange4hPct ?? 0;
  const btc24hPct = ctx.btcChange24hPct ?? (change24hPct - btcRelativeStrengthPct);
  const rs24h = Number.isFinite(btcRelativeStrengthPct) ? btcRelativeStrengthPct : (change24hPct - btc24hPct);
  const rs4h = ctx.rs4hPct !== undefined ? ctx.rs4hPct : (change4hPct - btc4hPct);

  // OI deltas: prefer explicit 1h/24h values when provided (vault/enhanced live), else live oiChangePct
  const effOi1h = oiChange1hPct !== null ? oiChange1hPct : oiChangePct;
  const effOi24h = oiChange24hPct !== null ? oiChange24hPct : oiChangePct;

  return {
    valid: true,
    dataFlags,
    price,
    change24hPct,
    change4hPct,
    quoteVolume24h,
    fundingRate,
    oiChange1h: effOi1h,
    oiChange24h: effOi24h,
    retailPct: retailLongRatioPct,
    spotCvdSlope,
    perpCvdSlope,
    ema20,
    ema50,
    atr,
    atrPct,
    vwap,
    distEmaAtr,
    distVwapAtr,
    prevC,
    prevC2,
    lowerWickPct,
    bodyPct,
    isHigherLow15m,
    priorHigh16,
    rs24h,
    rs4h,
    btc1hPct,
    btc4hPct,
    btc24hPct,
    btcAboveEma7d: ctx.btcAboveEma7d ?? true,
    btcAboveEma14d: ctx.btcAboveEma14d ?? true,
    bullCvdDiv: Boolean(ctx.bullCvdDiv),
    taker1mPct: ctx.taker1mPct ?? null,
    taker15mPct: ctx.taker15mPct ?? null
  };
}

/**
 * 5-Layer Trend Long (`5L_TREND_60`, default minScore = 60).
 * Matches `labStrongLong5Layer2026.js` rules cleanly with zero duplication.
 */
export function evaluateStrongLong5LTrend(snapshot, ctx = {}) {
  const minScore = ctx.minScore ?? 60;
  const f = extractStrongLongFeatures(snapshot, ctx);
  const base = {
    id: '5L_TREND_60',
    setup: 'TREND',
    direction: 'LONG',
    enter: false,
    score: 0,
    entry: fmt(snapshot?.price || 0),
    stopLoss: null,
    tp1: null,
    tp2: null,
    rr2: 0,
    vetoes: [],
    reasons: [],
    dataFlags: f.dataFlags
  };

  if (!f.valid) {
    base.vetoes.push(f.reason);
    return base;
  }

  // Hard vetoes
  if (f.btc24hPct <= -3.0 || f.btc4hPct <= -2.0 || f.btc1hPct <= -1.0) base.vetoes.push('BTC_RISK_OFF');
  if (ctx.requireBtcEma7d && !f.btcAboveEma7d) base.vetoes.push('BTC_BELOW_EMA7D');
  if (ctx.requireBtcEma14d && !f.btcAboveEma14d) base.vetoes.push('BTC_BELOW_EMA14D');
  if (ctx.requireBtc4hMin !== undefined && f.btc4hPct < ctx.requireBtc4hMin) base.vetoes.push('BTC_WEAK_4H');
  if (f.quoteVolume24h < 25_000_000) base.vetoes.push('LOW_VOLUME_24H');
  if (f.atrPct < 1.8) base.vetoes.push('LOW_ATR');
  if (f.fundingRate > 0.0002) base.vetoes.push('HIGH_CARRY_DRAG');
  if (f.change24hPct > 60) base.vetoes.push('PARABOLIC_EXHAUSTION');
  if (f.change4hPct <= -1.0 && f.oiChange1h >= 1.5 && f.fundingRate > 0.00005) base.vetoes.push('TRAPPED_LONGS');
  if (base.vetoes.length) return base;

  // Core structure gate
  const structOk =
    f.ema20 > f.ema50 &&
    f.price > f.ema50 &&
    f.rs24h >= 2.0 &&
    f.rs4h >= 0.5 &&
    f.change24hPct >= 3 &&
    f.change24hPct <= 22 &&
    f.isHigherLow15m;

  if (!structOk) return base;

  let score = 0;
  // 30% Location & Relative Strength
  if (f.distEmaAtr <= 1.2 && f.distVwapAtr >= -0.5 && f.distVwapAtr <= 1.8) {
    score += 18;
    base.reasons.push('Near EMA20/VWAP pullback zone');
  }
  if (f.rs24h >= 5.0 && f.rs4h >= 1.0) {
    score += 12;
    base.reasons.push(`Strong RS (+${f.rs24h.toFixed(1)}% 24h / +${f.rs4h.toFixed(1)}% 4h)`);
  } else {
    score += 6;
    base.reasons.push(`Positive RS (+${f.rs24h.toFixed(1)}% 24h)`);
  }

  // 30% Positioning (OI & funding)
  if (f.oiChange24h <= 35 && f.oiChange1h >= 0 && f.oiChange1h <= 6) {
    score += 18;
    base.reasons.push('Healthy OI build (non-overheated)');
  } else if (f.oiChange24h <= 45 && f.oiChange1h >= 0) {
    score += 8;
  }
  if (f.fundingRate <= 0) {
    score += 12;
    base.reasons.push(`Neutral/neg funding (${(f.fundingRate * 100).toFixed(4)}%)`);
  } else if (f.fundingRate <= 0.0001) {
    score += 7;
  }

  // 25% Absorption & flow (live uses real spot/perp CVD slopes if taker1m/15m aren't passed)
  if (f.lowerWickPct >= 15 && f.bodyPct <= 60) {
    score += 12;
    base.reasons.push(`Demand wick (${f.lowerWickPct.toFixed(0)}% lower wick)`);
  }
  const flow15Ok = f.taker15mPct !== null ? f.taker15mPct >= 5 : f.spotCvdSlope >= 8;
  const flow1Ok = f.taker1mPct !== null ? f.taker1mPct >= 10 : f.perpCvdSlope >= 10;
  if (flow15Ok && flow1Ok) {
    score += 8;
    base.reasons.push('Positive buy-side flow');
  }
  if (f.bullCvdDiv || (f.taker1mPct !== null ? f.taker1mPct >= 20 : f.spotCvdSlope >= 20)) {
    score += 5;
    base.reasons.push(f.bullCvdDiv ? 'Bullish CVD divergence' : 'Strong CVD impulse');
  }

  // 15% Structure & R:R
  const sl = fmt(Math.min(f.prevC.low - f.atr * 0.5, f.price - f.atr * 1.9));
  const tp1 = fmt(f.price + f.atr * 1.8);
  const tp2 = fmt(Math.max(f.priorHigh16, f.price + f.atr * 4.2));
  const slDist = Math.max(1e-9, f.price - sl);
  const rr2 = Number(((tp2 - f.price) / slDist).toFixed(2));

  if (f.price >= f.vwap) score += 5;
  if (rr2 >= 2.5) score += 10;
  else if (rr2 >= 2.0) score += 5;

  base.score = score;
  base.stopLoss = sl;
  base.tp1 = tp1;
  base.tp2 = tp2;
  base.rr2 = rr2;
  base.enter = Boolean(score >= minScore && sl < f.price && tp1 > f.price && tp2 > tp1);
  return base;
}

/**
 * V3 Combo Strong Long (`V3_COMBO_12H`).
 * Matches `labStrongLongCombo2m.js` rules cleanly with zero duplication.
 */
export function evaluateStrongLongV3Combo(snapshot, ctx = {}) {
  const f = extractStrongLongFeatures(snapshot, ctx);
  const base = {
    id: 'V3_COMBO_12H',
    setup: 'V3_COMBO',
    direction: 'LONG',
    enter: false,
    score: 0,
    entry: fmt(snapshot?.price || 0),
    stopLoss: null,
    tp1: null,
    tp2: null,
    rr2: 0,
    vetoes: [],
    reasons: [],
    dataFlags: f.dataFlags
  };

  if (!f.valid) {
    base.vetoes.push(f.reason);
    return base;
  }

  if (f.btc24hPct <= -3.0 || f.btc4hPct <= -2.0 || f.btc1hPct <= -1.0) base.vetoes.push('BTC_RISK_OFF');
  if (ctx.requireBtcEma14d !== false && !f.btcAboveEma14d) base.vetoes.push('BTC_BELOW_EMA14D');
  if (!(f.btcAboveEma7d || f.btc4hPct >= -0.5)) base.vetoes.push('BTC_WEAK_REGIME');
  if (f.quoteVolume24h < 25_000_000) base.vetoes.push('LOW_VOLUME_24H');
  if (f.atrPct < 2.0) base.vetoes.push('LOW_ATR');
  if (f.fundingRate > 0.0002) base.vetoes.push('HIGH_CARRY_DRAG');
  if (f.retailPct >= 65) base.vetoes.push('CROWDED_RETAIL_LONGS');
  if (base.vetoes.length) return base;

  const passed =
    f.change24hPct >= 4 &&
    f.change24hPct <= 20 &&
    f.rs24h >= 3.0 &&
    f.rs4h >= 0.5 &&
    f.ema20 > f.ema50 &&
    f.price > f.ema50 &&
    f.isHigherLow15m &&
    f.distEmaAtr <= 1.2 &&
    f.distVwapAtr >= -0.5 &&
    f.distVwapAtr <= 1.8 &&
    f.spotCvdSlope >= 20 &&
    f.oiChange1h >= 0 &&
    f.oiChange1h <= 6.0 &&
    f.oiChange24h <= 35.0 &&
    f.lowerWickPct >= 15 &&
    f.bodyPct <= 60;

  if (!passed) return base;

  const sl = fmt(Math.min(f.prevC.low - f.atr * 0.6, f.price - f.atr * 2.0));
  const tp1 = fmt(f.price + f.atr * 1.8);
  const tp2 = fmt(f.price + f.atr * 4.0);
  const rr2 = Number(((tp2 - f.price) / Math.max(1e-9, f.price - sl)).toFixed(2));

  base.score = 80;
  base.stopLoss = sl;
  base.tp1 = tp1;
  base.tp2 = tp2;
  base.rr2 = rr2;
  base.reasons.push('RS leader near EMA20/VWAP', 'Non-overheated OI & calm demand wick', 'Spot CVD >= 20');
  base.enter = Boolean(sl < f.price && tp1 > f.price && tp2 > tp1);
  return base;
}

/**
 * Convenience runner returning both shared Strong Long strategies at once.
 */
export function evaluateStrongLongSuite(snapshot, ctx = {}) {
  return {
    trend5L: evaluateStrongLong5LTrend(snapshot, ctx),
    v3Combo: evaluateStrongLongV3Combo(snapshot, ctx)
  };
}
