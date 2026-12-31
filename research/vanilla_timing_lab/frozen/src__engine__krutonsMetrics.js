/**
 * Krutons-Derived Hourly Quality & Regime Metrics (PURE, Standalone Port)
 *
 * Adapted into token-scanner (external project untouched) from our 365-day 1m validation
 * across H1 2026 (train) + blind H2 2025:
 *   - volRegime (1.9% hourly ATR sweet-spot tent, smoothed at 0.7% & 3.5%):
 *       On Wallet S2 longs: >=68 hit PF 1.97 (1.77/2.21, S-PF 1.83) vs <68 PF 1.23 (H2 0.87).
 *   - volScore (0.9x anti-reset carry + log2 curve, + directional Spot/Perp tag):
 *       On Wallet S2 longs: >=70 hit PF 1.76 (1.96/1.62) vs <70 PF 1.15 (H2 0.69).
 *       On -5% top-gainer shorts: >=70 hit PF 0.88 vs <70 PF 0.65.
 *   - momentumTrend (ema50/ema200, vwap24, slope10):
 *       FRESH squeeze insight on S2 longs: momScore <70 hit PF 1.92 (1.64/2.14)
 *       vs already-extended >=70 PF 1.22 (H2 0.69)!
 *   - overboughtMR (flipped Branch 1 for shorts; kept separate from oversoldMR for longs):
 *       Combined with fund <0% & volScore >=70 on -5%@15m drops:
 *       61.8% WR | PF 1.11 (H1 1.09 / H2 1.12) | S-PF 1.04.
 */

const HOUR_MS = 3_600_000;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function avg(arr) {
  return arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 0;
}

function round(v, d = 1) {
  return Number.isFinite(v) ? Number(v.toFixed(d)) : 0;
}

function emaSeries(values, period) {
  const k = 2 / (period + 1);
  const out = new Array(values.length);
  let prev = values[0] || 0;
  for (let i = 0; i < values.length; i++) {
    prev = i === 0 ? values[i] : values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/**
 * Aggregates 15m candle objects into hourly bars (oldest -> newest).
 */
export function aggregateTo1h(candles15m) {
  if (!Array.isArray(candles15m) || !candles15m.length) return [];
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0;
  for (let i = 0; i < candles15m.length; i++) {
    const b = candles15m[i];
    const hh = Math.floor((b.time || 0) / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v });
      curH = hh; o = b.open; h = b.high; l = b.low; c = b.close; v = b.volume || 0;
    } else {
      if (b.high > h) h = b.high;
      if (b.low < l) l = b.low;
      c = b.close;
      v += b.volume || 0;
    }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v });
  return out;
}

/**
 * Smooth Volume Surge score (exact Krutons 0.9x anti-reset carry + log2 curve).
 */
export function scoreVolumeSurgeRatio(ratio) {
  if (!Number.isFinite(ratio) || ratio <= 0) return 5;
  if (ratio >= 1) return round(clamp(38 + Math.log2(ratio) * 38, 35, 100), 1);
  return round(clamp(ratio * 38, 5, 38), 1);
}

/**
 * Smooth Volatility Regime sweet-spot tent curve (no step jumps at 0.7% / 3.5%!).
 * Peaks at 96.0 at 1.9% hourly ATR.
 */
export function scoreVolatilityRegime(atrPct) {
  if (!Number.isFinite(atrPct) || atrPct <= 0) return 10;
  if (atrPct < 0.7) {
    // Smoothly ramps 10 -> 76.8 as atrPct approaches 0.7%
    return round(clamp(10 + (atrPct / 0.7) * 66.8, 10, 76.8), 1);
  }
  if (atrPct <= 3.5) {
    // Tent peak 96.0 at 1.9%, edges: 76.8 at 0.7%, 70.4 at 3.5%
    return round(clamp(96 - Math.abs(atrPct - 1.9) * 16, 70.4, 96), 1);
  }
  // Smoothly tapers 70.4 -> 20 above 3.5%
  return round(clamp(70.4 - (atrPct - 3.5) * 10, 20, 70.4), 1);
}

/**
 * Computes Krutons hourly quality & regime metrics from 15m (or 1h) candles.
 */
export function computeKrutonsMetrics(
  candles,
  {
    isHourly = false,
    fundingRate = 0,
    quoteVolume24h = 0,
    spotCvdSlope = 0,
    perpCvdSlope = 0
  } = {}
) {
  const hBars = isHourly ? (candles || []) : aggregateTo1h(candles);
  if (hBars.length < 25) {
    return {
      ready: false,
      hoursAvailable: hBars.length,
      hasFullEma200: false,
      volScore: 0,
      volRatio: 0,
      volDirection: 'NEUTRAL',
      volRegime: 0,
      atrPct: 0,
      regimeLabel: 'warming',
      momScore: 0,
      trendSlopePct: 0,
      overboughtMR: 0,
      oversoldMR: 0,
      zScore1h: 0,
      rsi1h: 50,
      flags: {
        sweetSpotAtr: false,
        highVolumeSurge: false,
        freshSqueezeWindow: false,
        s2Supercharged: false,
        shortObReady: false
      }
    };
  }

  const closes = hBars.map((b) => b.close);
  const vols = hBars.map((b) => b.volume || 0);
  const price = closes.at(-1);

  // 20-bar BB z-score (population std dev)
  const s20 = closes.slice(-20);
  const bbMid = avg(s20);
  const sd = Math.sqrt(s20.reduce((s, x) => s + (x - bbMid) ** 2, 0) / 20);
  const zScore1h = sd > 0 ? (price - bbMid) / sd : 0;
  const bbWidthPct = bbMid > 0 ? ((4 * sd) / bbMid) * 100 : 0;

  // 14-bar simple-average RSI
  let gains = 0, losses = 0;
  for (let i = closes.length - 14; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gains += d;
    else losses -= d;
  }
  const avgG = gains / 14;
  const avgL = losses / 14;
  const rsi1h = avgL === 0 ? (avgG === 0 ? 50 : 100) : 100 - 100 / (1 + avgG / avgL);

  // EMAs & 10-bar EMA20 slope
  const e20 = emaSeries(closes, 20);
  const e50 = emaSeries(closes, 50);
  const e200 = emaSeries(closes, 200);
  const hasFullEma200 = hBars.length >= 200;
  const ema20Now = e20.at(-1);
  const ema20Prev = e20.at(-11) ?? ema20Now;
  const ema50 = e50.at(-1);
  const ema200 = e200.at(-1);
  const emaGapPct = ema200 > 0 ? ((ema50 - ema200) / ema200) * 100 : 0;
  const trendSlopePct = ema20Prev > 0 ? ((ema20Now - ema20Prev) / ema20Prev) * 100 : 0;

  // Rolling 24h VWAP
  const vwSlice = hBars.slice(-24);
  let pv = 0, vv = 0;
  for (const b of vwSlice) {
    const tp = (b.high + b.low + b.close) / 3;
    pv += tp * (b.volume || 0);
    vv += b.volume || 0;
  }
  const vwap24h = vv > 0 ? pv / vv : price;

  // 14-bar simple-average ATR %
  let trSum = 0;
  for (let i = hBars.length - 14; i < hBars.length; i++) {
    const b = hBars[i];
    const pc = hBars[i - 1].close;
    trSum += Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
  }
  const atrPct = price > 0 ? (trSum / 14 / price) * 100 : 0;

  // Volume Surge (prior 20 completed bars, excluding current; 0.9x anti-reset carry)
  const prevVols = vols.slice(Math.max(0, vols.length - 21), vols.length - 1);
  const avgVol20 = prevVols.length ? avg(prevVols) : 1;
  const recentVol = vols.at(-1);
  const prevClosedVol = vols.length >= 2 ? vols.at(-2) : recentVol;
  const effectiveVol = Math.max(recentVol, prevClosedVol * 0.9);
  const volRatio = avgVol20 > 0 ? effectiveVol / avgVol20 : 1;

  // Directional label to fix Krutons' volume-surge buy/sell blind spot
  const flowBlend = spotCvdSlope * 0.65 + perpCvdSlope * 0.35;
  const volDirection = flowBlend >= 4 ? 'BUY_LED' : flowBlend <= -4 ? 'SELL_LED' : 'NEUTRAL';

  // Scores (0–100)
  const volScore = scoreVolumeSurgeRatio(volRatio);
  const volRegime = scoreVolatilityRegime(atrPct);

  let momScore = 30;
  if (ema50 > ema200) momScore += 30;
  if (price > ema50) momScore += 15;
  if (price > vwap24h) momScore += 10;
  if (trendSlopePct > 0.5) momScore += clamp(trendSlopePct * 6, 0, 15);
  momScore = round(clamp(momScore, 0, 100), 1);

  // Kept strictly separate: overboughtMR (SHORT) vs oversoldMR (LONG)
  const overboughtMR = round(clamp((zScore1h - 0.5) * 34, 0, 68) + clamp((rsi1h - 52) * 1.6, 0, 32), 1);
  const oversoldMR = round(clamp((-zScore1h - 0.5) * 34, 0, 68) + clamp((48 - rsi1h) * 1.6, 0, 32), 1);

  // Regime label (exact priority rules)
  let regimeLabel = 'ranging';
  if (volRatio < 0.45 && quoteVolume24h > 0 && quoteVolume24h < 2_500_000) regimeLabel = 'low_volume';
  else if (atrPct >= 3.2 || bbWidthPct >= 14) regimeLabel = 'high_volatility';
  else if (ema50 > ema200 && price >= ema50 * 0.99 && (emaGapPct > 0.6 || trendSlopePct > 1.2)) regimeLabel = 'trending_up';
  else if (ema50 < ema200 && price <= ema50 * 1.01 && (emaGapPct < -0.6 || trendSlopePct < -1.2)) regimeLabel = 'trending_down';

  const fundingPct = fundingRate * 100;
  const sweetSpotAtr = atrPct >= 0.7 && atrPct <= 3.5;
  const highVolumeSurge = volScore >= 70;
  const freshSqueezeWindow = momScore < 70;

  return {
    ready: true,
    hoursAvailable: hBars.length,
    hasFullEma200,
    volScore,
    volRatio: round(volRatio, 2),
    volDirection,
    volRegime,
    atrPct: round(atrPct, 2),
    regimeLabel,
    momScore,
    trendSlopePct: round(trendSlopePct, 2),
    overboughtMR,
    oversoldMR,
    zScore1h: round(zScore1h, 2),
    rsi1h: round(rsi1h, 1),
    flags: {
      sweetSpotAtr,
      highVolumeSurge,
      freshSqueezeWindow,
      s2Supercharged: volRegime >= 68 && highVolumeSurge,
      shortObReady: overboughtMR >= 70 && fundingPct < 0 && highVolumeSurge
    }
  };
}
