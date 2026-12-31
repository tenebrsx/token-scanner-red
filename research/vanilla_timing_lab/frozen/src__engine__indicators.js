/**
 * Layer 4: Price Structure, Volatility, Volume Profile & Statistical Stretch
 * All candle objects expect: { time, open, high, low, close, volume }
 */

export function sma(values, period) {
  if (!values.length) return 0;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

export function stdDev(values, period) {
  if (values.length < 2) return 0;
  const slice = values.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
  const variance = slice.reduce((sum, v) => sum + (v - mean) ** 2, 0) / slice.length;
  return Math.sqrt(variance);
}

/**
 * Anchored VWAP from the lowest point in the lookback window (pump origin)
 * plus standard deviation Z-Score measuring statistical stretch from fair value.
 */
export function computeAnchoredVWAP(candles, lookback = 48) {
  if (!candles || candles.length < 5) {
    return { vwap: 0, zScore: 0, anchorIndex: 0, upper2Sigma: 0, lower2Sigma: 0, stretchPct: 0 };
  }
  const slice = candles.slice(-lookback);
  let minIdx = 0, maxIdx = 0;
  let minLow = Infinity, maxHigh = -Infinity;
  for (let i = 0; i < slice.length; i++) {
    if (slice[i].low < minLow) { minLow = slice[i].low; minIdx = i; }
    if (slice[i].high > maxHigh) { maxHigh = slice[i].high; maxIdx = i; }
  }
  const lastClose = slice.at(-1).close;
  const midpoint = (minLow + maxHigh) / 2;
  // Anchor from pump origin (low) in uptrends, or dump origin (high) in downtrends
  let anchorIdx = lastClose >= midpoint ? minIdx : maxIdx;
  if (slice.length - anchorIdx < 6) {
    anchorIdx = Math.max(0, slice.length - 12);
  }

  let cumPV = 0;
  let cumV = 0;
  const typicals = [];
  for (let i = anchorIdx; i < slice.length; i++) {
    const c = slice[i];
    const tp = (c.high + c.low + c.close) / 3;
    typicals.push(tp);
    const vol = Math.max(c.volume, 1e-9);
    cumPV += tp * vol;
    cumV += vol;
  }

  const vwap = cumV > 0 ? cumPV / cumV : lastClose;
  const sd = stdDev(typicals, typicals.length) || vwap * 0.01;
  const zScore = (lastClose - vwap) / sd;
  const stretchPct = ((lastClose - vwap) / vwap) * 100;

  return {
    vwap,
    zScore: Number(zScore.toFixed(2)),
    anchorIndex: anchorIdx,
    originPrice: minLow,
    upper2Sigma: vwap + 2 * sd,
    lower2Sigma: vwap - 2 * sd,
    stretchPct: Number(stretchPct.toFixed(2))
  };
}

/**
 * Volatility Regime: ATR % and Bollinger Band Width (detects coiled squeezes vs blown-out expansion)
 */
export function computeVolatilityRegime(candles, period = 20) {
  if (!candles || candles.length < period + 2) {
    return { atr: 0, atrPct: 0, bbWidthPct: 0, regime: 'NORMAL', isSqueeze: false };
  }
  const closes = candles.map((c) => c.close);
  const mid = sma(closes, period);
  const sd = stdDev(closes, period);
  const bbWidthPct = mid > 0 ? (4 * sd) / mid : 0;

  let trSum = 0;
  const atrPeriod = Math.min(14, candles.length - 1);
  for (let i = candles.length - atrPeriod; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
    trSum += tr;
  }
  const atr = trSum / atrPeriod;
  const lastClose = candles.at(-1).close;
  const atrPct = lastClose > 0 ? (atr / lastClose) * 100 : 0;

  let regime = 'NORMAL';
  if (bbWidthPct < 0.045) regime = 'COMPRESSION_SQUEEZE';
  else if (bbWidthPct > 0.22) regime = 'BLOWN_OUT_EXPANSION';

  return {
    atr,
    atrPct: Number(atrPct.toFixed(2)),
    bbWidthPct: Number((bbWidthPct * 100).toFixed(2)),
    regime,
    isSqueeze: bbWidthPct < 0.045
  };
}

/**
 * RSI(14) for momentum & rollover checks (never used alone—only as supporting confluence)
 */
export function computeRSI(candles, period = 14) {
  if (!candles || candles.length < period + 2) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return 100;
  const rs = (gains / period) / (losses / period);
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

/**
 * Volume Profile Approximation (POC = Point of Control, VAH/VAL = 70% Value Area, LVN = Air Pocket)
 */
export function computeVolumeProfile(candles, bins = 24) {
  if (!candles || candles.length < 10) {
    return { poc: 0, vah: 0, val: 0, inAirPocket: false };
  }
  const slice = candles.slice(-60);
  let minP = Infinity;
  let maxP = -Infinity;
  for (const c of slice) {
    if (c.low < minP) minP = c.low;
    if (c.high > maxP) maxP = c.high;
  }
  const range = Math.max(maxP - minP, 1e-9);
  const step = range / bins;
  const profile = new Array(bins).fill(0);

  for (const c of slice) {
    const tp = (c.high + c.low + c.close) / 3;
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((tp - minP) / step)));
    profile[idx] += c.volume;
  }

  let pocIdx = 0;
  let totalVol = 0;
  for (let i = 0; i < bins; i++) {
    totalVol += profile[i];
    if (profile[i] > profile[pocIdx]) pocIdx = i;
  }

  // Expand from POC until 70% of volume is covered
  let vaVol = profile[pocIdx];
  let lowIdx = pocIdx;
  let highIdx = pocIdx;
  while (vaVol < totalVol * 0.7 && (lowIdx > 0 || highIdx < bins - 1)) {
    const downVol = lowIdx > 0 ? profile[lowIdx - 1] : -1;
    const upVol = highIdx < bins - 1 ? profile[highIdx + 1] : -1;
    if (upVol >= downVol && highIdx < bins - 1) {
      highIdx++;
      vaVol += profile[highIdx];
    } else if (lowIdx > 0) {
      lowIdx--;
      vaVol += profile[lowIdx];
    } else {
      break;
    }
  }

  const priceAt = (i) => minP + (i + 0.5) * step;
  const lastClose = slice.at(-1).close;
  const curIdx = Math.min(bins - 1, Math.max(0, Math.floor((lastClose - minP) / step)));
  const avgBinVol = totalVol / bins;
  const inAirPocket = profile[curIdx] < avgBinVol * 0.45;

  return {
    poc: Number(priceAt(pocIdx).toPrecision(6)),
    vah: Number(priceAt(highIdx).toPrecision(6)),
    val: Number(priceAt(lowIdx).toPrecision(6)),
    inAirPocket
  };
}

/**
 * Market Structure: Detects Swing Failure Patterns (liquidity sweeps),
 * Change of Character (CHoCH - first structural crack), Break of Structure (BOS),
 * and upper-wick absorption (huge volume + long upper wick = hidden whale limit sells).
 */
export function analyzeStructure(candles) {
  if (!candles || candles.length < 15) {
    return {
      trend: 'RANGE',
      sfpHigh: false,
      sfpLow: false,
      chochBearish: false,
      bosBullish: false,
      bosBearish: false,
      upperWickAbsorption: false,
      recentSwingHigh: 0,
      recentSwingLow: 0,
      lastHigherLow: 0
    };
  }

  const recent = candles.slice(-24);
  const last = recent.at(-1);
  const prev = recent.at(-2);
  const priorWindow = recent.slice(0, -3);

  const priorHigh = Math.max(...priorWindow.map((c) => c.high));
  const priorLow = Math.min(...priorWindow.map((c) => c.low));

  // Swing Failure Pattern (SFP) at high: wicked above priorHigh in last 3 bars, closed back below
  const last3 = recent.slice(-3);
  const sfpHigh = last3.some((c) => c.high > priorHigh && c.close < priorHigh);
  const sfpLow = last3.some((c) => c.low < priorLow && c.close > priorLow);

  // Find last higher low before the most recent peak
  const midWindow = recent.slice(-12, -2);
  const lastHigherLow = Math.min(...midWindow.map((c) => c.low));
  const recentPeak = Math.max(...recent.slice(-12).map((c) => c.high));

  // CHoCH Bearish: broke below last higher low after making a peak
  const chochBearish = last.close < lastHigherLow && recentPeak >= priorHigh * 0.995;
  const bosBullish = last.close > priorHigh && prev.close >= priorHigh * 0.99;
  const bosBearish = last.close < priorLow;

  // Upper-wick absorption: last 3 bars show >= 50% upper wick on above-average volume
  const avgVol = sma(recent.map((c) => c.volume), 14);
  const upperWickAbsorption = last3.some((c) => {
    const totalRange = Math.max(c.high - c.low, 1e-9);
    const upperWick = c.high - Math.max(c.open, c.close);
    return upperWick / totalRange >= 0.48 && c.volume >= avgVol * 1.25;
  });

  // Simple trend classification
  const emaFast = sma(recent.map((c) => c.close), 5);
  const emaSlow = sma(recent.map((c) => c.close), 14);
  let trend = 'RANGE';
  if (emaFast > emaSlow * 1.015) trend = 'UPTREND';
  else if (emaFast < emaSlow * 0.985) trend = 'DOWNTREND';

  return {
    trend,
    sfpHigh,
    sfpLow,
    chochBearish,
    bosBullish,
    bosBearish,
    upperWickAbsorption,
    recentSwingHigh: recentPeak,
    recentSwingLow: priorLow,
    lastHigherLow
  };
}
