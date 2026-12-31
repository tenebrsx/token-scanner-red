/**
 * m15BreadthGate.js — Shared Fail-Closed Native M15 Breadth & Auto-Universe Completeness Gate (R30)
 *
 * Single source of truth consumed by BOTH:
 *   - `src/engine/r29PassiveTelemetry.js` (passive recording-only telemetry)
 *   - `src/backtest/shadowWalletAM15Lab.js` (isolated Wallet A M15 flush-veto challenger)
 *
 * Frozen native definition (matching `src/engine/mathIndicators.js` `computeSystemicBreadth`):
 *   - `flushDropPct = -15`, `minQv24 = 1_000_000`, `maxFlatBars = 6`
 *   - Short-entry veto (`STRONG_SHORT`, `FLIP_SHORT`) fires ONLY when `flushBreadthPct >= 30`
 *     AND the `auto` multi-exchange universe is COMPLETE, FRESH, NON-FALLBACK, and PROVENANCE-VALID.
 *
 * Honest provenance disclosures:
 *   - `aggregator.js:101` skips `BTCUSDT` in `mergeUniverseMaps`.
 *   - `hyperliquid.js:84` hardcodes `flatBars: 0`, and `gate/bitget/okx/mexc` set
 *     `flatBars = (high24 === low24) ? 24 : 0` (24h range equality, NOT 1h candle flatBars).
 *     `flatBarsProvenance` explicitly records this; never claim true candle flatBars!
 *   - Invalid, stale, fallback, partial-source, or unknown provenance ALWAYS yields
 *     `valid: false, vetoActive: false` (NO VETO) with an explicit `reason`.
 */

export const EXPECTED_AUTO_PERP_VENUES = ['gate', 'mexc', 'bitget', 'okx', 'hyperliquid'];
export const FROZEN_FLUSH_DROP_PCT = -15;
export const FROZEN_MIN_QV24 = 1_000_000;
export const FROZEN_MAX_FLAT_BARS = 6;
export const FROZEN_VETO_THRESHOLD_PCT = 30;
export const MIN_ACTIVE_UNIVERSE = 20;
export const DEFAULT_MAX_PROVIDER_AGE_MS = 180_000;
export const MAX_FUTURE_SKEW_MS = 60_000;
export const VETO_ENTRY_STATES = new Set(['STRONG_SHORT', 'FLIP_SHORT']);
export const FLAT_BARS_PROVENANCE = 'TICKER_24H_H_EQ_L_PROXY_HL_ZERO';

const numOrNull = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);

export function computeStrictBreadth(universeRows, {
  usedFallbackSnapshots = false,
  flushDropPct = FROZEN_FLUSH_DROP_PCT,
  minQv24 = FROZEN_MIN_QV24,
  maxFlatBars = FROZEN_MAX_FLAT_BARS,
  minActiveUniverse = MIN_ACTIVE_UNIVERSE,
} = {}) {
  if (usedFallbackSnapshots || !Array.isArray(universeRows) || !universeRows.length) {
    return {
      valid: false,
      flushDropPct,
      minQv24,
      maxFlatBars: Number.isFinite(maxFlatBars) ? maxFlatBars : null,
      activeCount: 0,
      flushCount: 0,
      greenCount: 0,
      excludedUnknown: 0,
      excludedLowQv: 0,
      excludedFlat: 0,
      flushBreadthPct: null,
      altGreen24hPct: null,
      flatBarsProvenance: FLAT_BARS_PROVENANCE,
      reason: usedFallbackSnapshots ? 'NO_FULL_UNIVERSE_FALLBACK_BLOCKED' : 'EMPTY_UNIVERSE',
    };
  }

  let activeCount = 0;
  let flushCount = 0;
  let greenCount = 0;
  let excludedUnknown = 0;
  let excludedLowQv = 0;
  let excludedFlat = 0;

  for (const r of universeRows) {
    const ret = numOrNull(r?.ret24Pct);
    const qv = numOrNull(r?.quoteVolume24h ?? r?.quoteVol24h);
    const flat = numOrNull(r?.flatBars);
    if (ret === null || qv === null || flat === null) {
      excludedUnknown++;
      continue;
    }
    if (qv < minQv24) {
      excludedLowQv++;
      continue;
    }
    if (flat >= maxFlatBars) {
      excludedFlat++;
      continue;
    }
    activeCount++;
    if (ret <= flushDropPct) flushCount++;
    if (ret > 0) greenCount++;
  }

  if (activeCount < minActiveUniverse) {
    return {
      valid: false,
      flushDropPct,
      minQv24,
      maxFlatBars: Number.isFinite(maxFlatBars) ? maxFlatBars : null,
      activeCount,
      flushCount,
      greenCount,
      excludedUnknown,
      excludedLowQv,
      excludedFlat,
      flushBreadthPct: null,
      altGreen24hPct: null,
      flatBarsProvenance: FLAT_BARS_PROVENANCE,
      reason: 'INSUFFICIENT_ACTIVE_UNIVERSE',
    };
  }

  return {
    valid: true,
    flushDropPct,
    minQv24,
    maxFlatBars: Number.isFinite(maxFlatBars) ? maxFlatBars : null,
    activeCount,
    flushCount,
    greenCount,
    excludedUnknown,
    excludedLowQv,
    excludedFlat,
    flushBreadthPct: Number(((flushCount / activeCount) * 100).toFixed(2)),
    altGreen24hPct: Number(((greenCount / activeCount) * 100).toFixed(2)),
    flatBarsProvenance: FLAT_BARS_PROVENANCE,
    reason: null,
  };
}

/**
 * Evaluates whether the current scan's `auto` universe breadth is verified complete,
 * fresh, non-fallback, and provenance-valid for the frozen M15 >= 30% short-entry veto.
 * Always fails open on veto (`vetoActive: false`) if any check fails.
 */
export function assessAutoBreadthForVeto({
  feed,
  nowMs = Date.now(),
  expectedVenues = EXPECTED_AUTO_PERP_VENUES,
  maxProviderAgeMs = DEFAULT_MAX_PROVIDER_AGE_MS,
  thresholdPct = FROZEN_VETO_THRESHOLD_PCT,
  flushDropPct = FROZEN_FLUSH_DROP_PCT,
  minQv24 = FROZEN_MIN_QV24,
  maxFlatBars = FROZEN_MAX_FLAT_BARS,
  minActiveUniverse = MIN_ACTIVE_UNIVERSE,
} = {}) {
  const base = {
    valid: false,
    vetoActive: false,
    thresholdPct,
    flushDropPct,
    minQv24,
    maxFlatBars,
    maxProviderAgeMs,
    source: feed?.source ?? null,
    isFallback: feed?.isFallback ?? null,
    expectedVenues: [...expectedVenues],
    activePerpVenues: [],
    missingVenues: [...expectedVenues],
    degradedVenues: [],
    staleVenues: [],
    unknownVenues: [],
    providerAgesMs: {},
    spotPresent: false,
    isPartialSource: true,
    flatBarsProvenance: FLAT_BARS_PROVENANCE,
    activeCount: 0,
    flushCount: 0,
    excludedUnknown: 0,
    excludedLowQv: 0,
    excludedFlat: 0,
    flushBreadthPct: null,
    altGreen24hPct: null,
    evaluatedAtMs: nowMs,
    reason: 'NO_FEED',
  };

  if (!feed || typeof feed !== 'object') return base;
  if (feed.isFallback === true) return { ...base, reason: 'FALLBACK_SOURCE' };
  if (feed.source !== 'auto') return { ...base, reason: 'NON_AUTO_SOURCE' };

  const activeSet = new Set(Array.isArray(feed.activeVenues) ? feed.activeVenues.map((v) => String(v).toLowerCase()) : []);
  const activePerpVenues = expectedVenues.filter((v) => activeSet.has(v));
  const missingVenues = expectedVenues.filter((v) => !activeSet.has(v));
  const spotPresent = activeSet.has('binance-spot');
  const isPartialSource = missingVenues.length > 0;

  const provList = Array.isArray(feed.providers) ? feed.providers : null;
  const provById = new Map();
  if (provList) {
    for (const p of provList) {
      if (p?.id) provById.set(String(p.id).toLowerCase(), p);
    }
  }

  const degradedVenues = [];
  const staleVenues = [];
  const unknownVenues = [];
  const providerAgesMs = {};

  if (!provList || provList.length === 0) {
    unknownVenues.push(...expectedVenues);
  } else {
    for (const v of expectedVenues) {
      const p = provById.get(v);
      if (!p) {
        unknownVenues.push(v);
        continue;
      }
      if (p.status !== 'ok') {
        degradedVenues.push(`${v}:${p.status || 'unknown'}`);
      }
      const okMs = typeof p.lastOkAt === 'string' ? Date.parse(p.lastOkAt) : NaN;
      if (!Number.isFinite(okMs)) {
        staleVenues.push(`${v}:no_lastOkAt`);
      } else {
        const ageMs = nowMs - okMs;
        providerAgesMs[v] = Math.round(ageMs);
        if (ageMs < -MAX_FUTURE_SKEW_MS) {
          staleVenues.push(`${v}:future_clock_skew`);
        } else if (ageMs > maxProviderAgeMs) {
          staleVenues.push(`${v}:age_${Math.round(ageMs / 1000)}s`);
        }
      }
    }
  }

  const breadth = computeStrictBreadth(feed.universeRows, {
    usedFallbackSnapshots: false,
    flushDropPct,
    minQv24,
    maxFlatBars,
    minActiveUniverse,
  });

  const common = {
    ...base,
    activePerpVenues,
    missingVenues,
    degradedVenues,
    staleVenues,
    unknownVenues,
    providerAgesMs,
    spotPresent,
    isPartialSource,
    activeCount: breadth.activeCount,
    flushCount: breadth.flushCount,
    excludedUnknown: breadth.excludedUnknown,
    excludedLowQv: breadth.excludedLowQv,
    excludedFlat: breadth.excludedFlat,
    flushBreadthPct: breadth.flushBreadthPct,
    altGreen24hPct: breadth.altGreen24hPct,
  };

  if (!Array.isArray(feed.universeRows) || !feed.universeRows.length) {
    return { ...common, reason: 'EMPTY_UNIVERSE' };
  }
  if (missingVenues.length > 0) {
    return { ...common, reason: `PARTIAL_SOURCE_MISSING_${missingVenues.join('_').toUpperCase()}` };
  }
  if (unknownVenues.length > 0) {
    return { ...common, reason: `UNKNOWN_PROVENANCE_${unknownVenues.join('_').toUpperCase()}` };
  }
  if (degradedVenues.length > 0) {
    return { ...common, reason: `DEGRADED_PROVIDER_${degradedVenues.join(',').toUpperCase()}` };
  }
  if (staleVenues.length > 0) {
    return { ...common, reason: `STALE_PROVIDER_${staleVenues.join(',').toUpperCase()}` };
  }
  if (!breadth.valid || breadth.flushBreadthPct === null) {
    return { ...common, reason: breadth.reason || 'INVALID_BREADTH' };
  }

  const vetoActive = breadth.flushBreadthPct >= thresholdPct;
  return {
    ...common,
    valid: true,
    vetoActive,
    reason: vetoActive ? `VERIFIED_M15_GE_${thresholdPct}` : `VERIFIED_M15_LT_${thresholdPct}`,
  };
}
