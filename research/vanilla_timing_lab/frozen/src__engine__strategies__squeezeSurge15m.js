/**
 * Shared PURE Strategy Module — 15m Squeeze Surge (`SQUEEZE_SURGE_15M`)
 *
 * Single source of truth imported by BOTH:
 *   - Live scanner & Shadow Wallet S (`src/engine/scanner.js`, `src/backtest/shadowWalletSqueeze.js`)
 *   - Offline backtests & live-tape replays
 *
 * Validated across 12 months (H2 2025 + H1 2026, BTC -44%) with zero exit tuning:
 *   - >= +8% closed 15m candle, $10M+ 24h quote volume
 *   - SqueezeScore >= 70: +259.3% REAL (PF 1.42, 10/12 +mo) / +170.5% STRESS (PF 1.30)
 *   - SqueezeScore >= 75: +336.8% REAL (PF 1.69, 9/12 +mo)  / +249.1% STRESS (PF 1.54)
 *   - fund<0% & uWick<=20%: +342.4% REAL (PF 1.49)         / +221.3% STRESS (PF 1.35)
 */

export const SQUEEZE_SURGE_DEFAULTS = {
  minRet15Pct: 8.0,
  minQuoteVol24h: 10_000_000,
  minScore: 70,
  slPct: 5.0,
  tp1Pct: 8.0,
  tp2Pct: 18.0,
  tp1Scale: 0.50,
  maxHoldMs: 8 * 60 * 60 * 1000,
  cooldownMs: 12 * 60 * 60 * 1000
};

function fmt(n) {
  return Number.isFinite(n) && n > 0 ? Number(n.toPrecision(6)) : null;
}

/**
 * Computes the transparent 0–100 SqueezeScore from the 4 consistent squeeze tells
 * plus the >= +10% impulse bonus.
 */
export function computeSqueezeScore({ ret15, upperWickPct, retailPct, fundingPct, whaleRatio }) {
  let score = 0;
  const reasons = [];

  if (upperWickPct <= 20) {
    score += 25;
    reasons.push(`Strong close (${upperWickPct.toFixed(1)}% upper wick)`);
  } else if (upperWickPct <= 28) {
    score += 10;
    reasons.push(`Decent close (${upperWickPct.toFixed(1)}% upper wick)`);
  }

  if (retailPct <= 45) {
    score += 25;
    reasons.push(`Shorts crowded (retail ${retailPct.toFixed(1)}% long)`);
  } else if (retailPct <= 52) {
    score += 12;
    reasons.push(`Skeptical retail (${retailPct.toFixed(1)}% long)`);
  }

  if (fundingPct < 0) {
    score += 25;
    reasons.push(`Negative funding (${fundingPct.toFixed(4)}%)`);
  } else if (fundingPct <= 0.01) {
    score += 12;
    reasons.push(`Flat funding (${fundingPct.toFixed(4)}%)`);
  }

  if (whaleRatio >= 1.2) {
    score += 15;
    reasons.push(`Whales long (${whaleRatio.toFixed(2)} ratio)`);
  }

  if (ret15 >= 10) {
    score += 10;
    reasons.push(`Strong +${ret15.toFixed(1)}% 15m impulse`);
  }

  return { score, reasons };
}

/**
 * Evaluates a normalized live or historical token snapshot for `SQUEEZE_SURGE_15M`.
 *
 * Uses the last **completed** 15m candle (`candles.at(-2)` when `useLastBar` is false,
 * or `candles.at(-1)` when caller passes strictly closed bars via `useLastBar: true`).
 */
export function evaluateSqueezeSurge15m(snapshot, options = {}) {
  const cfg = { ...SQUEEZE_SURGE_DEFAULTS, ...options };
  const {
    price = 0,
    quoteVolume24h = 0,
    candles = [],
    fundingRate = 0,
    oiUsd = 0,
    topTraderLongShortRatio = 1.0,
    retailLongRatioPct = 50,
    spotCvdSlope = 0,
    perpCvdSlope = 0,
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

  const base = {
    id: 'SQUEEZE_SURGE_15M',
    direction: 'LONG',
    enter: false,
    score: 0,
    tier75: false,
    fundNegUw20: false,
    barTime: null,
    ret15Pct: 0,
    upperWickPct: 0,
    fundingPct: Number((fundingRate * 100).toFixed(4)),
    retailPct: retailLongRatioPct,
    whaleRatio: topTraderLongShortRatio,
    entry: fmt(price),
    stopLoss: null,
    tp1: null,
    tp2: null,
    vetoes: [],
    reasons: [],
    dataFlags
  };

  if (!price || !Array.isArray(candles) || candles.length < 2) {
    base.vetoes.push('INSUFFICIENT_CANDLES');
    return base;
  }

  const bar = cfg.useLastBar ? candles.at(-1) : candles.at(-2);
  if (!bar || !(bar.open > 0)) {
    base.vetoes.push('INVALID_BAR');
    return base;
  }

  const ret15 = ((bar.close - bar.open) / bar.open) * 100;
  const range = Math.max(1e-9, bar.high - bar.low);
  const upperWickPct = ((bar.high - Math.max(bar.open, bar.close)) / range) * 100;
  const fundingPct = fundingRate * 100;

  base.barTime = bar.time || null;
  base.ret15Pct = Number(ret15.toFixed(2));
  base.upperWickPct = Number(upperWickPct.toFixed(1));
  base.fundingPct = Number(fundingPct.toFixed(4));

  if (quoteVolume24h < cfg.minQuoteVol24h) base.vetoes.push('LOW_VOLUME_24H');
  if (ret15 < cfg.minRet15Pct) base.vetoes.push('BELOW_SURGE_THRESHOLD');
  if (base.vetoes.length) return base;

  const { score, reasons } = computeSqueezeScore({
    ret15,
    upperWickPct,
    retailPct: retailLongRatioPct,
    fundingPct,
    whaleRatio: topTraderLongShortRatio
  });

  base.score = score;
  base.reasons = reasons;
  base.tier75 = score >= 75;
  base.fundNegUw20 = fundingPct < 0 && upperWickPct <= 20;
  base.stopLoss = fmt(price * (1 - cfg.slPct / 100));
  base.tp1 = fmt(price * (1 + cfg.tp1Pct / 100));
  base.tp2 = fmt(price * (1 + cfg.tp2Pct / 100));
  base.enter = Boolean(score >= cfg.minScore && base.stopLoss < price && base.tp1 > price && base.tp2 > base.tp1);
  return base;
}
