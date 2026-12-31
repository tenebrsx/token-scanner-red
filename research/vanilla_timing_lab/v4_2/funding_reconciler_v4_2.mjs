/**
 * funding_reconciler_v4_2.mjs — Interval-Specific Causal Funding Reconciler (v4_2)
 *
 * Fixes v4_1 blocker:
 *   - Replaces global `Boolean(coverageComplete)` with exact merged interval ranges
 *     `coverageRanges: Array<[startMs, endMs]>`! A hold (entryTs, exitTs] is covered
 *     ONLY if the union of observed ranges covers [entryTs, exitTs] continuously.
 *   - Filters settlements strictly by `availableAtMs <= asOfMs` (no future leak!).
 *   - Deduplicates by settlement minute, prefers explicit markPrice, scales remaining
 *     qty by 0.5 post-TP1, keeps MEXC missing mark strictly UNVERIFIED_MISSING_MARK.
 */

const HOUR = 3_600_000;
const M1 = 60_000;
const r4 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(4));

export function mergeCoverageRanges(ranges = []) {
  const valid = ranges
    .map((r) => [Number(r?.[0]), Number(r?.[1])])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b >= a)
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = [];
  for (const [a, b] of valid) {
    if (!out.length || a > out.at(-1)[1] + M1) out.push([a, b]);
    else if (b > out.at(-1)[1]) out.at(-1)[1] = b;
  }
  return out;
}

export function isIntervalCovered(coverageRanges, startMs, endMs) {
  const merged = mergeCoverageRanges(coverageRanges);
  return merged.some(([a, b]) => a <= startMs && b >= endMs);
}

export function expectedSettlementTimes(entryTs, exitTs, intervalHours = 8) {
  const step = intervalHours * HOUR;
  const first = Math.floor(entryTs / step) * step + step; // strictly > entryTs
  const out = [];
  for (let t = first; t <= exitTs; t += step) out.push(t);
  return out;
}

export function reconcileFundingEventsV42({
  venue = 'UNKNOWN',
  entryTs,
  exitTs,
  asOfMs = Infinity,
  tp1FillTs = null,
  entryQty,
  dir,
  settlements = [],
  markBars1m = [],
  coverageRanges = [],
  intervalHours = 8,
  intervalVerified = false,
} = {}) {
  const v = String(venue).toUpperCase();
  const scheduleLabel = intervalVerified ? `VERIFIED_${intervalHours}H` : `ASSUMED_${intervalHours}H_UTC`;
  const expected = expectedSettlementTimes(entryTs, exitTs, intervalHours);
  // Only consider coverage ranges & settlements AVAILABLE by asOfMs (causal!)
  const causalRanges = coverageRanges.filter((r) => (r.availableAtMs ?? -Infinity) <= asOfMs).map((r) => (Array.isArray(r) ? r : [r.startMs, r.endMs]));
  const covered = isIntervalCovered(causalRanges, entryTs, exitTs);

  if (expected.length === 0 && covered) {
    return {
      status: 'VERIFIED_ZERO_SETTLEMENTS_IN_HOLD',
      verified: true,
      covered: true,
      scheduleLabel,
      expectedCount: 0,
      verifiedCount: 0,
      missingCount: 0,
      missingMarks: 0,
      verifiedCashUsd: 0,
      events: [],
      missingTimestamps: [],
    };
  }
  if (!covered) {
    return {
      status: 'UNVERIFIED_INTERVAL_NOT_COVERED',
      verified: false,
      covered: false,
      scheduleLabel,
      expectedCount: expected.length,
      verifiedCount: 0,
      missingCount: expected.length,
      missingMarks: 0,
      verifiedCashUsd: null,
      events: [],
      missingTimestamps: expected,
    };
  }

  const settleByMin = new Map();
  for (const s of settlements || []) {
    if ((s?.availableAtMs ?? -Infinity) > asOfMs) continue;
    const ts = Number(s?.fundingTime ?? s?.settleTime ?? s?.ts);
    const rate = Number(s?.fundingRate ?? s?.rate);
    if (!Number.isFinite(ts) || !Number.isFinite(rate)) continue;
    const minKey = Math.round(ts / M1) * M1;
    const mp = s?.markPrice != null && Number.isFinite(Number(s.markPrice)) && Number(s.markPrice) > 0 ? Number(s.markPrice) : null;
    const prev = settleByMin.get(minKey);
    if (!prev || (prev.markPrice === null && mp !== null)) {
      settleByMin.set(minKey, { fundingTime: minKey, fundingRate: rate, markPrice: mp, source: s?.source || `${v}_FUNDING_EVENT` });
    }
  }

  const markByOpen = new Map();
  for (const b of markBars1m || []) {
    if ((b?.availableAtMs ?? -Infinity) > asOfMs) continue;
    const ot = Number(b?.bar1mOpenTs ?? (Array.isArray(b) ? b[0] : NaN));
    const o = Number(b?.open ?? (Array.isArray(b) ? b[1] : NaN));
    if (Number.isFinite(ot) && Number.isFinite(o) && o > 0) markByOpen.set(ot, o);
  }

  const allTargets = new Set(expected);
  for (const k of settleByMin.keys()) if (k > entryTs && k <= exitTs) allTargets.add(k);
  const sortedTargets = [...allTargets].sort((a, b) => a - b);

  let verifiedCashUsd = 0, verifiedCount = 0, missingMarks = 0;
  const missingTimestamps = [];
  const events = [];
  for (const ts of sortedTargets) {
    const s = settleByMin.get(ts);
    if (!s) { missingTimestamps.push(ts); continue; }
    const markPx = s.markPrice ?? markByOpen.get(ts) ?? null;
    const markSource = s.markPrice !== null ? 'EVENT_MARK_PRICE' : (markByOpen.has(ts) ? 'MARK_1M_OPEN' : null);
    if (markPx === null || !(markPx > 0)) {
      missingMarks++;
      missingTimestamps.push(ts);
      continue;
    }
    const activeQty = tp1FillTs !== null && ts >= tp1FillTs ? entryQty * 0.5 : entryQty;
    const cashUsd = -dir * activeQty * markPx * s.fundingRate;
    verifiedCashUsd += cashUsd;
    verifiedCount++;
    events.push({ fundingTime: ts, fundingRate: s.fundingRate, markPrice: markPx, markSource, activeQty, cashUsd: r4(cashUsd) });
  }

  const ok = missingTimestamps.length === 0;
  const status = ok
    ? 'VERIFIED_COMPLETE'
    : (missingMarks > 0 && missingMarks === missingTimestamps.length ? 'UNVERIFIED_MISSING_MARK' : 'UNVERIFIED_MISSING_SETTLEMENT');
  return {
    status,
    verified: ok,
    covered: true,
    scheduleLabel,
    expectedCount: sortedTargets.length,
    verifiedCount,
    missingCount: missingTimestamps.length,
    missingMarks,
    verifiedCashUsd: ok ? r4(verifiedCashUsd) : null,
    partialObservedCashUsd: !ok && verifiedCount > 0 ? r4(verifiedCashUsd) : null,
    events,
    missingTimestamps,
  };
}
