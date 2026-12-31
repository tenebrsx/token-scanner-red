/**
 * engine_r17_exact_1m.mjs — Hardened 1-Minute Microstructure Engine (Long R17)
 *
 * Extends engine_r15_limit.mjs with:
 *   1) `applySettlementCliffDeferralR17()` — strictly causal 1-minute execution timing gate
 *      derived from R16's verified ex-funding cliff (9/10 coins negative on hires_s3;
 *      independently cross-checked on 329 coins in R17!).
 *      - Uses ONLY known-prior `prevFundingRate` (NEVER peeks at upcoming rate!).
 *      - If `prevFundingRate <= deferThresholdRate` (-5 bps default) and planned `fillTs`
 *        falls inside `[ft - 5m, ft + 1m)`, defers execution strictly to `ft + 1m` open!
 *      - Preserves strict positive-latency (`fillTs > readyTs`) & flags missing schedule/rate.
 *   2) `assessBookAllBandTiltR17()` — optional telemetry score for R16's stable mild-tilt
 *      observation (`T1M_F`: ±0.2%/±1%/±5% alignment + whales > retail + b02 >= $25k).
 *      Explicitly telemetry-only (NOT a hard veto or standalone trigger!).
 */
import { M1 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { resolveExecutableEntryR6b } from '../long_trigger_lab_r6b_autopsy/engine_r6b.mjs';
import {
  createPathwayATrappedShortV4R15,
  simulatePortfolioR15,
  capacityFrontierR15,
} from '../long_trigger_lab_r15_capacity_and_real_limit/engine_r15_limit.mjs';

export { createPathwayATrappedShortV4R15, simulatePortfolioR15, capacityFrontierR15 };

export function applySettlementCliffDeferralR17(
  decisionCloseTsMs,
  maxRx,
  {
    venue = 'BINANCE_USDM',
    orderQty = 0,
    observedAskQuote = null,
    prevFundingRate = null,
    nextSettlementTsMs = null,
    upcomingSettlementsTsMs = null,
    deferThresholdRate = -0.0005, // -5 bps known-prior rate
    blackoutPreMs = M1,           // TIGHTENED by 329c OOS: [ft - 1m, ft + 1m) latency-hazard zone only!
    postSettleClearMs = M1,       // enter at ft + 1m open (after the 60s cliff!)
    maxPreSettleDeferMs = 10 * M1, // sanity bound: never defer > 10m
  } = {},
) {
  const base = resolveExecutableEntryR6b(decisionCloseTsMs, maxRx, { venue, orderQty, observedAskQuote });
  const cands = Array.isArray(upcomingSettlementsTsMs)
    ? upcomingSettlementsTsMs.filter((t) => Number.isFinite(t)).sort((a, b) => a - b)
    : (Number.isFinite(nextSettlementTsMs) ? [nextSettlementTsMs] : []);

  if (!Number.isFinite(prevFundingRate) || !cands.length) {
    return { ...base, cliffStatus: 'UNKNOWN_FUNDING_STATE', deferred: false, deferredByMs: 0 };
  }
  if (prevFundingRate > deferThresholdRate) {
    return { ...base, cliffStatus: 'RATE_ABOVE_THRESHOLD_NO_DEFER', deferred: false, deferredByMs: 0 };
  }
  // Pick earliest known settlement whose clearance window ends strictly after base.fillTs
  const ft = cands.find((t) => t + postSettleClearMs > base.fillTs);
  if (ft === undefined) {
    return { ...base, cliffStatus: 'NO_ACTIVE_SETTLEMENT_AHEAD', deferred: false, deferredByMs: 0 };
  }
  const winStart = ft - blackoutPreMs;
  const winEnd = ft + postSettleClearMs;
  if (base.fillTs >= winStart && base.fillTs < winEnd) {
    const newFillTs = winEnd;
    const deferMs = newFillTs - base.fillTs;
    if (deferMs > maxPreSettleDeferMs) {
      return { ...base, cliffStatus: 'SKIP_DEFER_EXCEEDS_MAX', deferred: false, deferredByMs: 0 };
    }
    return {
      ...base,
      originalFillTs: base.fillTs,
      fillTs: newFillTs,
      execTs: newFillTs,
      nextFull1mOpenTs: newFillTs,
      settlementTsMs: ft,
      cliffStatus: 'DEFERRED_PAST_EX_FUNDING_CLIFF',
      deferred: true,
      deferredByMs: deferMs,
      deferredByMin: deferMs / M1,
    };
  }
  return { ...base, cliffStatus: 'OUTSIDE_BLACKOUT_WINDOW', deferred: false, deferredByMs: 0 };
}

/** Optional telemetry tag (NOT standalone profit trigger): checks R16's cross-era-stable mild tilt. */
export function assessBookAllBandTiltR17({ b02Usd, obi02, obi1, obi5, topPosLS, globalAcctLS, meanQ1m5m }) {
  const valid = Number.isFinite(b02Usd) && Number.isFinite(obi02) && Number.isFinite(obi1) &&
    Number.isFinite(obi5) && Number.isFinite(topPosLS) && topPosLS > 0 &&
    Number.isFinite(globalAcctLS) && globalAcctLS > 0 && Number.isFinite(meanQ1m5m);
  if (!valid) return { ok: false, aligned: false, tag: 'TELEMETRY_MISSING' };
  const lsRatio = topPosLS / globalAcctLS;
  const aligned = b02Usd >= 25_000 && obi02 >= 0.20 && obi1 >= 0.15 && obi5 >= 0.10 && lsRatio >= 1.05 && meanQ1m5m >= 0.15;
  return { ok: true, aligned, lsRatio: Number(lsRatio.toFixed(3)), tag: aligned ? 'ALL_BAND_WHALE_ALIGNED' : 'NEUTRAL' };
}
