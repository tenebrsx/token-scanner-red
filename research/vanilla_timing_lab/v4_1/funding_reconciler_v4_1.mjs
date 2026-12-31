/**
 * funding_reconciler_v4_1.mjs — Verified Funding Settlement & Mark-Price Reconciler (v4_1)
 *
 * Strictly separates VERIFIED cash funding from missing/unverified estimates:
 *   - Dedupes settlement events by timestamp (`fundingTime`).
 *   - Reconciles expected settlement timestamps strictly inside (entryTs, exitTs]
 *     (default 8h UTC schedule 00:00/08:00/16:00 explicitly labeled if venue schedule unverified).
 *   - Computes cash flow using fixed remaining coin qty * settlement markPrice * fundingRate.
 *     (If TP1 scaled out 50% BEFORE settlementTs, uses 0.5 * entryQty!)
 *   - NEVER silently substitutes 0 or entryPrice for a missing settlement or mark price!
 */

const HOUR = 3_600_000;
const M1 = 60_000;
const r4 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(4));

/**
 * Generates expected UTC settlement timestamps strictly inside (entryTs, exitTs].
 */
export function expectedSettlementTimes(entryTs, exitTs, intervalHours = 8) {
  const step = intervalHours * HOUR;
  const first = Math.floor(entryTs / step) * step + step; // strictly > entryTs
  const out = [];
  for (let t = first; t <= exitTs; t += step) out.push(t);
  return out;
}

/**
 * Reconciles funding cash flows for one fixed-quantity trade.
 *
 * @param {object} args
 * @param {string} args.venue - 'BINANCE' | 'MEXC' | 'GATE' | 'OKX' | ...
 * @param {number} args.entryTs
 * @param {number} args.exitTs
 * @param {number|null} args.tp1FillTs - Timestamp when 50% TP1 filled (null if never filled)
 * @param {number} args.entryQty - Fixed entry coin quantity
 * @param {number} args.dir - +1 LONG, -1 SHORT
 * @param {Array<{fundingTime:number, fundingRate:number, markPrice?:number|null}>} args.settlements
 * @param {Array<{bar1mOpenTs:number, open:number, close?:number}>} args.markBars1m
 * @param {boolean} args.coverageComplete - True iff paginated exchange history covers [entryTs, exitTs] without truncation
 * @param {number} args.intervalHours - Settlement interval hours (default 8)
 * @param {boolean} args.intervalVerified - True iff venue explicitly confirmed intervalHours
 */
export function reconcileFundingEvents({
  venue = 'UNKNOWN',
  entryTs,
  exitTs,
  tp1FillTs = null,
  entryQty,
  dir,
  settlements = null,
  markBars1m = [],
  coverageComplete = false,
  intervalHours = 8,
  intervalVerified = false,
} = {}) {
  const v = String(venue).toUpperCase();
  const expected = expectedSettlementTimes(entryTs, exitTs, intervalHours);
  const scheduleLabel = intervalVerified ? `VERIFIED_${intervalHours}H` : `ASSUMED_${intervalHours}H_UTC`;

  if (expected.length === 0 && coverageComplete) {
    return {
      status: 'VERIFIED_ZERO_SETTLEMENTS_IN_HOLD',
      verified: true,
      scheduleLabel,
      expectedCount: 0,
      verifiedCount: 0,
      missingCount: 0,
      verifiedCashUsd: 0,
      verifiedCashPctOfEntry: null,
      events: [],
      missingTimestamps: [],
    };
  }
  if (!Array.isArray(settlements) || !coverageComplete) {
    return {
      status: expected.length === 0 ? 'UNVERIFIED_COVERAGE_INCOMPLETE' : 'UNVERIFIED_MISSING_HISTORY',
      verified: false,
      scheduleLabel,
      expectedCount: expected.length,
      verifiedCount: 0,
      missingCount: expected.length,
      verifiedCashUsd: null,
      events: [],
      missingTimestamps: expected,
    };
  }

  // Dedupe settlements by fundingTime (rounded to nearest minute to handle ms drift)
  const settleByMin = new Map();
  for (const s of settlements) {
    const ts = Number(s?.fundingTime ?? s?.settleTime ?? s?.ts);
    const rate = Number(s?.fundingRate ?? s?.rate);
    if (!Number.isFinite(ts) || !Number.isFinite(rate)) continue;
    const minKey = Math.round(ts / M1) * M1;
    // Prefer entry with an explicit markPrice when duplicate occurs
    const prev = settleByMin.get(minKey);
    const mp = s?.markPrice != null && Number.isFinite(Number(s.markPrice)) && Number(s.markPrice) > 0 ? Number(s.markPrice) : null;
    if (!prev || (prev.markPrice === null && mp !== null)) {
      settleByMin.set(minKey, { fundingTime: minKey, fundingRate: rate, markPrice: mp, source: s?.source || `${v}_FUNDING_EVENT` });
    }
  }

  const markByOpen = new Map();
  for (const b of markBars1m || []) {
    const ot = Number(b?.bar1mOpenTs ?? (Array.isArray(b) ? b[0] : NaN));
    const o = Number(b?.open ?? (Array.isArray(b) ? b[1] : NaN));
    if (Number.isFinite(ot) && Number.isFinite(o) && o > 0) markByOpen.set(ot, o);
  }

  // Also capture any unexpected settlement inside (entryTs, exitTs] (e.g. 1h/4h dynamic schedule!)
  const allTargets = new Set(expected);
  for (const k of settleByMin.keys()) {
    if (k > entryTs && k <= exitTs) allTargets.add(k);
  }
  const sortedTargets = [...allTargets].sort((a, b) => a - b);

  let verifiedCashUsd = 0;
  let verifiedCount = 0;
  const missingTimestamps = [];
  const events = [];

  for (const ts of sortedTargets) {
    const s = settleByMin.get(ts);
    if (!s) { missingTimestamps.push(ts); continue; }
    const markPx = s.markPrice ?? markByOpen.get(ts) ?? null;
    const markSource = s.markPrice !== null ? 'EVENT_MARK_PRICE' : (markByOpen.has(ts) ? 'MARK_1M_OPEN' : null);
    if (markPx === null || !(markPx > 0)) { missingTimestamps.push(ts); continue; }
    const activeQty = tp1FillTs !== null && ts >= tp1FillTs ? entryQty * 0.5 : entryQty;
    // LONG (+1) pays when rate > 0 => cash = -rate * notional; SHORT (-1) receives when rate > 0
    const cashUsd = -dir * activeQty * markPx * s.fundingRate;
    verifiedCashUsd += cashUsd;
    verifiedCount++;
    events.push({
      fundingTime: ts,
      fundingRate: s.fundingRate,
      markPrice: markPx,
      markSource,
      activeQty,
      cashUsd: r4(cashUsd),
    });
  }

  const allOk = missingTimestamps.length === 0 && coverageComplete;
  return {
    status: allOk ? 'VERIFIED_COMPLETE' : 'UNVERIFIED_MISSING_SETTLEMENT',
    verified: allOk,
    scheduleLabel,
    expectedCount: sortedTargets.length,
    verifiedCount,
    missingCount: missingTimestamps.length,
    verifiedCashUsd: allOk ? r4(verifiedCashUsd) : null,
    partialObservedCashUsd: !allOk && verifiedCount > 0 ? r4(verifiedCashUsd) : null,
    events,
    missingTimestamps,
  };
}
