/**
 * Long Surge, 2-Minute Watch & 24h Dormancy Volume Wake-Up Analyzer (PURE)
 *
 * Zero extra API calls: derives everything from existing 15m klines plus an
 * in-memory rolling price history populated by each live scan cycle (~20s).
 *
 * Detects:
 *   1. STRONG_LONG_SURGE : SQUEEZE_SURGE_15M qualified (>= +8% closed 15m, $10M+ vol, score >= 70)
 *   2. SURGE_15M_RAW     : >= +8% 15m move (closed or active) below SqueezeScore/vol gate
 *   3. WATCH_2M          : >= +5% move over the last ~2 minutes (live rolling delta)
 *   4. VOLUME_WAKEUP     : Quiet/dead prior 24h range + sudden volume surge (>= 3.5x median) on green push
 */

export const LONG_WATCH_DEFAULTS = {
  surge15mPct: 8.0,
  watch2mPct: 5.0,
  dormantRange24hPct: 12.0,
  quietRange24hPct: 20.0,
  volWakeRatio: 3.5,
  target2mMs: 120_000,
  min2mWindowMs: 55_000,
  max2mWindowMs: 210_000,
  historyRetentionMs: 5 * 60_000,
  maxSamplesPerSymbol: 30,
  priorWindowBars: 96 // 96 x 15m = 24 hours
};

function round(v, d = 2) {
  return Number.isFinite(v) ? Number(v.toFixed(d)) : 0;
}

function median(vals) {
  if (!vals.length) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Records the latest live price for a symbol and computes its rolling ~2-minute return.
 * Returns `{ hasWindow: false }` honestly until at least ~55s of history exist.
 */
export function recordAndCompute2mDelta(historyMap, key, price, nowMs = Date.now(), options = {}) {
  const cfg = { ...LONG_WATCH_DEFAULTS, ...options };
  if (!(price > 0) || !historyMap) {
    return { hasWindow: false, ret2mPct: null, windowSec: 0, samples: 0 };
  }

  let samples = historyMap.get(key);
  if (!samples) {
    samples = [];
    historyMap.set(key, samples);
  }

  // Avoid duplicate timestamps within 5s (e.g., cached force=0 reads)
  const last = samples.at(-1);
  if (!last || nowMs - last.ts >= 5_000) {
    samples.push({ ts: nowMs, price });
  } else {
    last.price = price;
  }

  // Prune old samples
  const cutoff = nowMs - cfg.historyRetentionMs;
  while (samples.length && samples[0].ts < cutoff) samples.shift();
  if (samples.length > cfg.maxSamplesPerSymbol) {
    samples.splice(0, samples.length - cfg.maxSamplesPerSymbol);
  }

  // Find sample closest to 2 minutes ago within [min2mWindowMs, max2mWindowMs]
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < samples.length - 1; i++) {
    const age = nowMs - samples[i].ts;
    if (age >= cfg.min2mWindowMs && age <= cfg.max2mWindowMs && samples[i].price > 0) {
      const dist = Math.abs(age - cfg.target2mMs);
      if (dist < bestDist) {
        bestDist = dist;
        best = samples[i];
      }
    }
  }

  if (!best) {
    return { hasWindow: false, ret2mPct: null, windowSec: 0, samples: samples.length };
  }

  const ret2mPct = ((price - best.price) / best.price) * 100;
  return {
    hasWindow: true,
    ret2mPct: round(ret2mPct, 2),
    windowSec: Math.round((nowMs - best.ts) / 1000),
    samples: samples.length
  };
}

/**
 * Analyzes prior 24h (up to 96 x 15m bars) for dormancy + sudden volume wake-up.
 * Checks both the latest closed bar and active forming bar without lookahead leakage.
 */
export function computeDormancyAndVolumeSurge(candles, options = {}) {
  const cfg = { ...LONG_WATCH_DEFAULTS, ...options };
  if (!Array.isArray(candles) || candles.length < 12) {
    return {
      windowBars: 0,
      windowHours: 0,
      priorRangePct: 0,
      priorMedVol: 0,
      closedVolRatio: 0,
      activeVolRatio: 0,
      volSurgeRatio: 0,
      ret15ClosedPct: 0,
      ret15ActivePct: 0,
      bestRet15Pct: 0,
      isDormant24h: false,
      isQuiet24h: false,
      volumeWakeup: false
    };
  }

  const activeBar = candles.at(-1);
  const closedBar = candles.at(-2);
  const endIdx = Math.max(0, candles.length - 2);
  const startIdx = Math.max(0, endIdx - cfg.priorWindowBars);
  const prior = candles.slice(startIdx, endIdx);

  let minLow = Infinity;
  let maxHigh = -Infinity;
  const vols = [];
  for (const c of prior) {
    if (c.low > 0 && c.low < minLow) minLow = c.low;
    if (c.high > maxHigh) maxHigh = c.high;
    if (c.volume >= 0) vols.push(c.volume);
  }

  const priorRangePct = minLow < Infinity && minLow > 0 ? ((maxHigh - minLow) / minLow) * 100 : 0;
  const priorMedVol = median(vols);

  const ret15ClosedPct = closedBar && closedBar.open > 0 ? ((closedBar.close - closedBar.open) / closedBar.open) * 100 : 0;
  const ret15ActivePct = activeBar && activeBar.open > 0 ? ((activeBar.close - activeBar.open) / activeBar.open) * 100 : 0;
  const bestRet15Pct = Math.max(ret15ClosedPct, ret15ActivePct);

  const closedVolRatio = priorMedVol > 0 && closedBar ? closedBar.volume / priorMedVol : 0;
  const activeVolRatio = priorMedVol > 0 && activeBar ? activeBar.volume / priorMedVol : 0;
  const volSurgeRatio = Math.max(closedVolRatio, activeVolRatio);

  const windowBars = prior.length;
  const windowHours = round(windowBars * 0.25, 1);
  const enoughWindow = windowBars >= 48; // at least 12h of prior bars
  const isDormant24h = enoughWindow && priorRangePct <= cfg.dormantRange24hPct;
  const isQuiet24h = enoughWindow && priorRangePct <= cfg.quietRange24hPct;
  const volumeWakeup = isQuiet24h && volSurgeRatio >= cfg.volWakeRatio && bestRet15Pct >= 1.5;

  return {
    windowBars,
    windowHours,
    priorRangePct: round(priorRangePct, 1),
    priorMedVol: round(priorMedVol, 2),
    closedVolRatio: round(closedVolRatio, 1),
    activeVolRatio: round(activeVolRatio, 1),
    volSurgeRatio: round(volSurgeRatio, 1),
    ret15ClosedPct: round(ret15ClosedPct, 2),
    ret15ActivePct: round(ret15ActivePct, 2),
    bestRet15Pct: round(bestRet15Pct, 2),
    isDormant24h,
    isQuiet24h,
    volumeWakeup
  };
}

/**
 * Combines `SQUEEZE_SURGE_15M` (+8% / 15m), rolling `+5% / 2m` watch, and
 * 24h dormancy + volume wake-up into one UI-ready object.
 */
export function evaluateLongWatch({ snapshot, squeezeSurge15m = null, twoMin = null, options = {} }) {
  const cfg = { ...LONG_WATCH_DEFAULTS, ...options };
  const candles = snapshot?.candles || [];
  const d = computeDormancyAndVolumeSurge(candles, cfg);
  const tm = twoMin || { hasWindow: false, ret2mPct: null, windowSec: 0, samples: 0 };

  const squeezeEnter = Boolean(squeezeSurge15m?.enter);
  const squeezeTier75 = Boolean(squeezeSurge15m?.tier75);
  const squeezeScore = squeezeSurge15m?.score || 0;
  const ret15RawSurge = d.bestRet15Pct >= cfg.surge15mPct;
  const watch2mHit = tm.hasWindow && tm.ret2mPct >= cfg.watch2mPct;

  let stage = 'QUIET';
  let label = 'Quiet';
  let color = 'slate';
  let priority = 0;
  let headline = 'No active 15m surge, 2m spike, or quiet-range volume wake-up.';

  if (squeezeEnter) {
    stage = 'STRONG_LONG_SURGE';
    label = squeezeTier75 ? 'Surge 75+' : 'Strong long';
    color = 'emerald';
    priority = 4;
    headline = `Confirmed +${squeezeSurge15m.ret15Pct.toFixed(1)}% closed 15m surge (SqueezeScore ${squeezeScore}/100).`;
  } else if (ret15RawSurge) {
    stage = 'SURGE_15M_RAW';
    label = '15m surge';
    color = 'sky';
    priority = 3;
    const gateNote = squeezeSurge15m?.vetoes?.includes('LOW_VOLUME_24H')
      ? 'below $10M 24h vol floor'
      : `SqueezeScore ${squeezeScore}/70`;
    headline = `+${d.bestRet15Pct.toFixed(1)}% 15m push detected (${gateNote}).`;
  } else if (watch2mHit) {
    stage = 'WATCH_2M';
    label = 'Watch 2m';
    color = 'amber';
    priority = 2;
    headline = `Fast +${tm.ret2mPct.toFixed(1)}% spike in ~${tm.windowSec}s — watch 15m close for confirmation.`;
  } else if (d.volumeWakeup) {
    stage = 'VOLUME_WAKEUP';
    label = 'Vol wake';
    color = 'sky';
    priority = 1;
    headline = `${d.isDormant24h ? 'Dead' : 'Quiet'} ${d.windowHours}h range (${d.priorRangePct}%) just woke up on ${d.volSurgeRatio}× volume.`;
  }

  return {
    stage,
    label,
    color,
    priority,
    isActive: priority > 0,
    headline,
    ret15ClosedPct: d.ret15ClosedPct,
    ret15ActivePct: d.ret15ActivePct,
    ret15BestPct: d.bestRet15Pct,
    has2mWindow: tm.hasWindow,
    ret2mPct: tm.ret2mPct,
    ret2mWindowSec: tm.windowSec,
    windowHours: d.windowHours,
    priorRangePct: d.priorRangePct,
    volSurgeRatio: d.volSurgeRatio,
    closedVolRatio: d.closedVolRatio,
    activeVolRatio: d.activeVolRatio,
    isDormant24h: d.isDormant24h,
    isQuiet24h: d.isQuiet24h,
    volumeWakeup: d.volumeWakeup,
    watch2mHit,
    ret15RawSurge,
    squeezeEnter,
    squeezeTier75,
    squeezeScore,
    squeezeRet15Pct: squeezeSurge15m?.ret15Pct ?? 0,
    squeezeReasons: squeezeSurge15m?.reasons || [],
    squeezeVetoes: squeezeSurge15m?.vetoes || [],
    tradePlan: squeezeEnter
      ? {
          entry: squeezeSurge15m.entry,
          stopLoss: squeezeSurge15m.stopLoss,
          tp1: squeezeSurge15m.tp1,
          tp2: squeezeSurge15m.tp2
        }
      : null
  };
}
