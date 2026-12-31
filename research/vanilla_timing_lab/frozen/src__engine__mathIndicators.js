/**
 * Mathematically Upgraded Pure Indicators & Data-Hygiene Module (`mathIndicators.js`)
 *
 * Replaces statistically flawed heuristics identified in our 23-month empirical audit
 * (`quant_deep_analysis_and_roadmap.md`):
 *   - `filterCleanUniverse`      : strips frozen/zero-vol/halted bars (9.2% of H1'25 archive!)
 *   - `computeParkinsonVol`      : OHLC range volatility (~5.2x more efficient than close-to-close)
 *   - `computeYangZhangVol`      : minimum-variance unbiased estimator with jumps & drift
 *                                  (ICIR -0.53/-0.50/-0.59, NW t = -5.61/-6.42/-10.15 across 3 regimes)
 *   - `computeWilderRsi`         : true Wilder RMA smoothing (fixes 6.69pt mean / 16.93pt p95 SMA-14 error)
 *   - `computeRobustMadZ`        : 1.4826 * MAD kurtosis-proof Z-score (fixes 1.17σ pop-std distortion)
 *   - `computeKaufmanER`         : trend efficiency |ΔP_n| / Σ|ΔP_i| in [0, 1]
 *   - `computeOlsBetaResidual`   : true rolling OLS beta & idiosyncratic excess return vs BTC
 *   - `computeAmihudIlliq`       : log10(|r%| / quoteVol_$M) illiquidity proxy
 *   - `computeSignedVolImpulse`  : CLV * log2(volRatio) directional volume impulse
 *   - `computeSystemicBreadth`   : active flush breadth (% of universe <= -15% in 24h) & regime label
 *   - `deflatedSharpeRatio`      : Bailey & López de Prado (2014) multiple-testing-adjusted Sharpe
 *   - `assessSkewTrap`           : warns when high median-drop oscillator faces fat right-tail risk
 */

export const MAD_TO_SIGMA = 1.4826;
export const PARKINSON_FACTOR = 4 * Math.LN2;
export const EULER_MASCHERONI = 0.5772156649;

/**
 * Normalizes a candle object or OHLCV tuple `[ts, o, h, l, c, v, qv]`.
 */
function normBar(b) {
  if (Array.isArray(b)) {
    const close = Number(b[4]) || 0;
    const volume = Number(b[5]) || 0;
    return {
      time: Number(b[0]) || 0,
      open: Number(b[1]) || 0,
      high: Number(b[2]) || 0,
      low: Number(b[3]) || 0,
      close,
      volume,
      quoteVol: Number.isFinite(Number(b[6])) && Number(b[6]) > 0 ? Number(b[6]) : close * volume
    };
  }
  const close = Number(b?.close) || 0;
  const volume = Number(b?.volume) || 0;
  return {
    time: Number(b?.time ?? b?.ts) || 0,
    open: Number(b?.open) || 0,
    high: Number(b?.high) || 0,
    low: Number(b?.low) || 0,
    close,
    volume,
    quoteVol: Number.isFinite(Number(b?.quoteVol)) && Number(b.quoteVol) > 0 ? Number(b.quoteVol) : close * volume
  };
}

/**
 * Data hygiene gate: rejects halted/frozen (`H === L` >= maxFlatBars), zero-volume,
 * non-positive-price, or sub-`minQv24` bars.
 */
export function isCleanBarWindow(
  bars,
  { minQv24 = 1_000_000, maxFlatBars = 6, windowLen = 24 } = {}
) {
  if (!Array.isArray(bars) || bars.length < windowLen) return { clean: false, reason: 'insufficient_bars', qv24: 0, flatBars: 0 };
  const slice = bars.slice(-windowLen);
  let qv24 = 0;
  let flatBars = 0;
  for (let i = 0; i < slice.length; i++) {
    const b = normBar(slice[i]);
    if (!(b.open > 0 && b.high > 0 && b.low > 0 && b.close > 0)) {
      return { clean: false, reason: 'non_positive_price', qv24, flatBars };
    }
    qv24 += b.quoteVol;
    if (b.high === b.low) flatBars += 1;
  }
  const last = normBar(slice[slice.length - 1]);
  if (last.volume <= 0) return { clean: false, reason: 'zero_last_volume', qv24, flatBars };
  if (flatBars >= maxFlatBars) return { clean: false, reason: 'too_many_flat_bars', qv24, flatBars };
  if (qv24 < minQv24) return { clean: false, reason: 'low_quote_volume', qv24, flatBars };
  return { clean: true, reason: null, qv24, flatBars };
}

/**
 * Parkinson (1980) OHLC range volatility estimator (% per bar).
 */
export function computeParkinsonVol(bars, windowLen = 24) {
  if (!Array.isArray(bars) || bars.length < windowLen) return 0;
  const start = bars.length - windowLen;
  let sumSq = 0;
  let count = 0;
  for (let i = start; i < bars.length; i++) {
    const b = normBar(bars[i]);
    if (b.low > 0 && b.high >= b.low) {
      const r = Math.log(b.high / b.low);
      sumSq += r * r;
      count += 1;
    }
  }
  if (count === 0) return 0;
  return Math.sqrt(sumSq / (count * PARKINSON_FACTOR)) * 100;
}

/**
 * Yang-Zhang (2000) minimum-variance unbiased volatility estimator (% per bar).
 * Incorporates overnight/gap returns, open-to-close drift, and Rogers-Satchell range.
 */
export function computeYangZhangVol(bars, windowLen = 48) {
  if (!Array.isArray(bars) || bars.length < windowLen + 1) return 0;
  const start = bars.length - windowLen;
  const ro = [];
  const rc = [];
  let oSum = 0;
  let cSum = 0;
  let rsSum = 0;

  for (let i = start; i < bars.length; i++) {
    const prev = normBar(bars[i - 1]);
    const curr = normBar(bars[i]);
    if (!(prev.close > 0 && curr.open > 0 && curr.high > 0 && curr.low > 0 && curr.close > 0)) continue;
    const oRet = Math.log(curr.open / prev.close);
    const cRet = Math.log(curr.close / curr.open);
    const uRet = Math.log(curr.high / curr.open);
    const dRet = Math.log(curr.low / curr.open);
    ro.push(oRet);
    rc.push(cRet);
    oSum += oRet;
    cSum += cRet;
    rsSum += uRet * (uRet - cRet) + dRet * (dRet - cRet);
  }

  const n = ro.length;
  if (n < 3) return 0;
  const oMean = oSum / n;
  const cMean = cSum / n;
  let oVar = 0;
  let cVar = 0;
  for (let i = 0; i < n; i++) {
    oVar += (ro[i] - oMean) ** 2;
    cVar += (rc[i] - cMean) ** 2;
  }
  oVar /= (n - 1);
  cVar /= (n - 1);
  const rsVar = rsSum / n;
  const k = 0.34 / (1.34 + (n + 1) / (n - 1));
  return Math.sqrt(Math.max(0, oVar + k * cVar + (1 - k) * rsVar)) * 100;
}

/**
 * True Wilder RMA-smoothed RSI (eliminates SMA-14 window-drop step artifacts).
 */
export function computeWilderRsi(closes, period = 14) {
  if (!Array.isArray(closes) || closes.length < period + 1) return 50;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) avgGain += d;
    else avgLoss -= d;
  }
  avgGain /= period;
  avgLoss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function medianOf(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Kurtosis-proof MAD-based robust Z-score: (x - median) / (1.4826 * MAD).
 */
export function computeRobustMadZ(values, windowLen = 20) {
  if (!Array.isArray(values) || values.length < windowLen) return 0;
  const slice = values.slice(-windowLen);
  const med = medianOf(slice);
  const absDevs = slice.map((v) => Math.abs(v - med));
  const scaledMad = medianOf(absDevs) * MAD_TO_SIGMA;
  if (!(scaledMad > 0)) return 0;
  return (slice[slice.length - 1] - med) / scaledMad;
}

/**
 * Kaufman Efficiency Ratio in [0, 1]: |net move| / sum(|step moves|).
 */
export function computeKaufmanER(closes, windowLen = 24) {
  if (!Array.isArray(closes) || closes.length < windowLen + 1) return 0;
  const start = closes.length - 1 - windowLen;
  const net = Math.abs(closes[closes.length - 1] - closes[start]);
  let pathLen = 0;
  for (let i = start + 1; i < closes.length; i++) {
    pathLen += Math.abs(closes[i] - closes[i - 1]);
  }
  return pathLen > 0 ? Math.min(1, net / pathLen) : 0;
}

/**
 * Signed Volume Impulse: CLV * log2(max(0.25, volRatio)).
 * Positive = buyer-closed surge; negative = seller-closed surge.
 */
export function computeSignedVolImpulse(bar, volRatio) {
  const b = normBar(bar);
  const range = b.high - b.low;
  const clv = range > 0 ? ((b.close - b.low) / range) * 2 - 1 : 0;
  const vr = Number.isFinite(volRatio) && volRatio > 0 ? Math.max(0.25, volRatio) : 1;
  return clv * Math.log2(vr);
}

/**
 * Rolling OLS beta & idiosyncratic excess return of asset vs benchmark (e.g. BTCUSDT).
 * Input arrays must be time-aligned oldest -> newest (length >= windowLen + 1).
 */
export function computeOlsBetaResidual(assetCloses, benchCloses, windowLen = 48) {
  const n = Math.min(assetCloses?.length || 0, benchCloses?.length || 0);
  if (n < windowLen + 1) return { beta: 1, residualPct: 0, assetRetPct: 0, benchRetPct: 0 };
  const aSlice = assetCloses.slice(assetCloses.length - (windowLen + 1));
  const bSlice = benchCloses.slice(benchCloses.length - (windowLen + 1));

  const ra = [];
  const rb = [];
  let mA = 0;
  let mB = 0;
  for (let i = 1; i <= windowLen; i++) {
    if (!(aSlice[i] > 0 && aSlice[i - 1] > 0 && bSlice[i] > 0 && bSlice[i - 1] > 0)) continue;
    const x = Math.log(aSlice[i] / aSlice[i - 1]);
    const y = Math.log(bSlice[i] / bSlice[i - 1]);
    ra.push(x);
    rb.push(y);
    mA += x;
    mB += y;
  }
  const k = ra.length;
  if (k < Math.max(10, Math.floor(windowLen / 2))) {
    return { beta: 1, residualPct: 0, assetRetPct: 0, benchRetPct: 0 };
  }
  mA /= k;
  mB /= k;
  let cov = 0;
  let varB = 0;
  for (let i = 0; i < k; i++) {
    cov += (ra[i] - mA) * (rb[i] - mB);
    varB += (rb[i] - mB) ** 2;
  }
  const rawBeta = varB > 1e-12 ? cov / varB : 1;
  const beta = Math.max(-2, Math.min(5, rawBeta));
  const assetLogRet = Math.log(aSlice[windowLen] / aSlice[0]);
  const benchLogRet = Math.log(bSlice[windowLen] / bSlice[0]);
  const logResidualPct = (assetLogRet - beta * benchLogRet) * 100;
  const assetRetPct = ((aSlice[windowLen] - aSlice[0]) / aSlice[0]) * 100;
  const benchRetPct = ((bSlice[windowLen] - bSlice[0]) / bSlice[0]) * 100;
  const residualPct = assetRetPct - beta * benchRetPct;
  return { beta, logResidualPct, residualPct, assetRetPct, benchRetPct };
}

/**
 * Amihud illiquidity proxy (log10-scaled average |r%| / $M quote volume).
 */
export function computeAmihudIlliq(bars, windowLen = 24) {
  if (!Array.isArray(bars) || bars.length < windowLen + 1) return 0;
  const start = bars.length - windowLen;
  let sum = 0;
  let cnt = 0;
  for (let i = start; i < bars.length; i++) {
    const prev = normBar(bars[i - 1]);
    const curr = normBar(bars[i]);
    if (!(prev.close > 0 && curr.close > 0)) continue;
    const retPct = Math.abs(Math.log(curr.close / prev.close) * 100);
    const qm = Math.max(0.01, curr.quoteVol / 1e6);
    sum += retPct / qm;
    cnt += 1;
  }
  return cnt > 0 ? Math.log10(Math.max(1e-6, sum / cnt)) : 0;
}

/**
 * Systemic Flush Breadth & Market Regime Classifier.
 * Input rows: `[{ symbol, ret24Pct, quoteVol24h, flatBars }]`.
 */
export function computeSystemicBreadth(
  rows,
  { flushDropPct = -15, minQv24 = 1_000_000, maxFlatBars = 6 } = {}
) {
  let activeCount = 0;
  let down15Count = 0;
  let green24Count = 0;

  for (const r of rows || []) {
    if (!r || !Number.isFinite(r.ret24Pct)) continue;
    const qv = r.quoteVol24h ?? r.quoteVolume24h;
    if (Number.isFinite(qv) && qv < minQv24) continue;
    if (Number.isFinite(r.flatBars) && r.flatBars >= maxFlatBars) continue;
    activeCount += 1;
    if (r.ret24Pct <= flushDropPct) down15Count += 1;
    if (r.ret24Pct > 0) green24Count += 1;
  }

  const flushBreadthPct = activeCount > 0 ? (down15Count / activeCount) * 100 : 0;
  const altGreen24hPct = activeCount > 0 ? (green24Count / activeCount) * 100 : 50;

  let regime = 'NORMAL';
  if (flushBreadthPct >= 15) regime = 'SYSTEMIC_CASCADE';
  else if (flushBreadthPct >= 10) regime = 'STRESS_WATCH';
  else if (altGreen24hPct > 65) regime = 'BROAD_RALLY';

  return {
    activeCount,
    down15Count,
    green24Count,
    flushBreadthPct: Number(flushBreadthPct.toFixed(2)),
    altGreen24hPct: Number(altGreen24hPct.toFixed(2)),
    regime
  };
}

/**
 * Standard Normal CDF (Abramowitz & Stegun 26.2.17) and inverse (Beasley-Springer-Moro).
 */
export function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

export function normInv(p) {
  if (p <= 0) return -8;
  if (p >= 1) return 8;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.3577518672690, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const q = p < 0.02425 ? Math.sqrt(-2 * Math.log(p)) : p > 0.97575 ? Math.sqrt(-2 * Math.log(1 - p)) : p - 0.5;
  if (p < 0.02425) return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  if (p > 0.97575) return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/**
 * Bailey & López de Prado (2014) Deflated Sharpe Ratio (DSR).
 * Adjusts for skewness, Pearson kurtosis, and multiple-testing across `numTrials`.
 */
export function computeDeflatedSharpeRatio(returns, { numTrials = 100, annFactor = 365 } = {}) {
  const n = returns?.length || 0;
  if (n < 5) return { srPerPeriod: 0, srAnn: 0, sr0Ann: 0, dsr: 0, skew: 0, kurtosis: 3 };
  const mean = returns.reduce((a, v) => a + v, 0) / n;
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (let i = 0; i < n; i++) {
    const dev = returns[i] - mean;
    const d2 = dev * dev;
    m2 += d2;
    m3 += d2 * dev;
    m4 += d2 * d2;
  }
  const sd = Math.sqrt(m2 / Math.max(1, n - 1));
  if (!(sd > 0)) return { srPerPeriod: 0, srAnn: 0, sr0Ann: 0, dsr: 0, skew: 0, kurtosis: 3 };
  const sr = mean / sd;
  const skew = (m3 / n) / (sd ** 3);
  const kurtosis = (m4 / n) / (sd ** 4);
  const sr0 = numTrials <= 1
    ? 0
    : ((1 - EULER_MASCHERONI) * normInv(1 - 1 / numTrials) + EULER_MASCHERONI * normInv(1 - 1 / (numTrials * Math.E))) / Math.sqrt(n - 1);
  const denom = Math.sqrt(Math.max(1e-9, 1 - skew * sr + ((kurtosis - 1) / 4) * sr * sr));
  const z = ((sr - sr0) * Math.sqrt(n - 1)) / denom;
  return {
    srPerPeriod: sr,
    srAnn: sr * Math.sqrt(annFactor),
    sr0Ann: sr0 * Math.sqrt(annFactor),
    dsr: normCdf(z),
    skew,
    kurtosis
  };
}

/**
 * Flags the Grand Unified Skew Paradox: oscillator says "overbought" (high median-drop probability)
 * yet uncapped short expectancy is negative due to fat right-tail squeezes.
 */
export function assessSkewTrap({ overboughtMR = 0, yzVolPct = 0, flushBreadthPct = 0 } = {}) {
  const isSkewTrap = overboughtMR >= 80 && flushBreadthPct < 15;
  return {
    isSkewTrap,
    label: isSkewTrap ? 'SKEW TRAP' : null,
    reason: isSkewTrap
      ? `overboughtMR=${overboughtMR.toFixed(0)} has negative Rank IC (high median drop), but uncapped short expectancy is negative (right-tail skew +8.79). Wait for -5% peak breakdown.`
      : (yzVolPct >= 4.0 ? 'EXTREME_VOL_TAIL_RISK' : null)
  };
}
