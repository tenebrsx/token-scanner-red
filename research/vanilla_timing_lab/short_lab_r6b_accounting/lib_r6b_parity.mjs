/**
 * lib_r6b_parity.mjs — Pure Accounting-Corrected Parity & Funding-Clock Review Primitives.
 * Additive only under research/vanilla_timing_lab/short_lab_r6b_accounting/.
 * ZERO I/O, ZERO network calls, ZERO writes, ZERO edits to frozen R6 or Dot's module.
 *
 * Corrections relative to frozen short_lab_r6/lib_short_lab_r6.mjs:
 *   1. Fixed-quantity linear perp funding cashflow:
 *        fundingCashUsd_k = sideSign * qty * mark_k * rate_k   (SHORT=+1, LONG=-1)
 *      Explicitly tags source mode:
 *        - EXACT_SETTLEMENT_MARK  (requires timestamped exchange mark stored WITH rate row)
 *        - MARK_1M_OPEN_DIAG_PROXY (diagnostic approximation ONLY from hires_s3.mark1m open!)
 *        - ENTRY_NOTIONAL_LEGACY  (frozen R6 parity comparison column ONLY)
 *   2. Explicit entry & exit fee bases:
 *        entryFeeUsd = qty * entryPx * entryFeeRate
 *        exitFeeUsd  = qty * exitPx  * exitFeeRate
 *   3. Conflict-blocking minute-bucket funding merge (never silently keeps first-seen on >1e-8 conflict!).
 *   4. Stop-vs-funding boundary ordering:
 *        - Intrabar SL/TP during [mts, mts+M1) exited strictly BEFORE mts+M1 settlement => exclude mts+M1!
 *        - Gap open SL_GAP/TP_GAP or TIME landing EXACTLY on a settlement timestamp => tagged
 *          BOUNDARY_TIE_AMBIGUOUS (computes both EXCLUDE_TIE and INCLUDE_TIE bounds).
 *   5. Causal cadence-aware gap detection (1h / 2h / 4h / 8h): flags CADENCE_GAP_SUSPECT when
 *      dt > 1.25 * trailingCadenceMs (unless clean transition to exact 4h/8h UTC boundary).
 */
export const CUTOFF_MS = Date.UTC(2026, 11, 29, 12, 28, 0); // 2026-12-29T12:28:00Z exclusive (08:28 AST)
export const M1 = 60_000;
export const M15 = 15 * M1;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

const finite = Number.isFinite;

/**
 * Exact linear perp fixed-quantity funding cashflow for a single settlement.
 * Returns null if any input missing/invalid (NEVER substitutes 0).
 */
export function linearFundingCashUsd({ side, qty, rate, settlementMark }) {
  if ((side !== 'SHORT' && side !== 'LONG') || !finite(qty) || qty <= 0 || !finite(rate) || !finite(settlementMark) || settlementMark <= 0) {
    return null;
  }
  const sideSign = side === 'SHORT' ? 1 : -1;
  return sideSign * qty * settlementMark * rate;
}

/** Explicit entry and exit fee USD on executed notional (NEVER entry-notional RT approximation). */
export function explicitFeeUsd({ qty, entryPx, exitPx, entryFeeRate, exitFeeRate }) {
  if (![qty, entryPx, exitPx, entryFeeRate, exitFeeRate].every(finite)) return null;
  if (qty <= 0 || entryPx <= 0 || exitPx <= 0 || entryFeeRate < 0 || exitFeeRate < 0) return null;
  const entryFeeUsd = qty * entryPx * entryFeeRate;
  const exitFeeUsd = qty * exitPx * exitFeeRate;
  return { entryFeeUsd, exitFeeUsd, totalFeeUsd: entryFeeUsd + exitFeeUsd };
}

/**
 * Fail-closed minute-bucket funding merge.
 * Preserves optional settlementMark if present on source row ({time, rate, markPrice}).
 * Unlike frozen R3/R6 (which kept first-seen on conflict), any bucket with rate delta > 1e-8
 * is marked conflicted and EXCLUDED so callers block affected trades cleanly!
 */
export function mergeFundingFailClosed(arrays) {
  const mp = new Map(); // minuteTs -> { ts, rate, markPrice, conflicted }
  let conflicts = 0, jitterDeduped = 0, rowsWithExactMark = 0;
  const rawSeen = new Set();
  for (const arr of arrays) {
    if (!Array.isArray(arr)) continue;
    for (const e of arr) {
      const rawT = Array.isArray(e) ? Number(e[0]) : Number(e?.time);
      const r = Array.isArray(e) ? Number(e[1]) : Number(e?.rate);
      const mkRaw = Array.isArray(e) ? (e.length >= 3 ? Number(e[2]) : NaN) : Number(e?.markPrice);
      const hasMark = finite(mkRaw) && mkRaw > 0;
      if (!(rawT > 0) || !finite(r) || rawT >= CUTOFF_MS) continue;
      const t = Math.round(rawT / M1) * M1;
      const prev = mp.get(t);
      if (prev) {
        if (!rawSeen.has(rawT)) jitterDeduped++;
        if (Math.abs(prev.rate - r) > 1e-8) {
          if (!prev.conflicted) conflicts++;
          prev.conflicted = true;
        }
        if (!prev.markPrice && hasMark) { prev.markPrice = mkRaw; rowsWithExactMark++; }
      } else {
        if (hasMark) rowsWithExactMark++;
        mp.set(t, { ts: t, rate: r, markPrice: hasMark ? mkRaw : null, conflicted: false });
      }
      rawSeen.add(rawT);
    }
  }
  const list = [...mp.values()].sort((a, b) => a.ts - b.ts);
  return { list, conflicts, jitterDeduped, rowsWithExactMark };
}

function upperBoundTs(list, ts) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].ts <= ts) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/**
 * Strictly causal trailing cadence estimate (median of up to 3 prior inter-settlement gaps <= 10h).
 * Defaults to null when fewer than 1 prior interval exists.
 */
export function inferCausalCadenceMs(list, idx) {
  const dts = [];
  for (let j = idx; j >= 1 && dts.length < 3; j--) {
    const dt = list[j].ts - list[j - 1].ts;
    if (dt > 0 && dt <= 10 * HOUR) dts.push(dt);
  }
  if (!dts.length) return null;
  dts.sort((a, b) => a - b);
  return dts[dts.length >> 1];
}

/**
 * Cadence-aware & boundary-explicit linear perp funding verifier/calculator.
 *
 * Boundary modes:
 *   - 'EXCLUDE_TIE' (strict conservative default for intrabar SL/TP before boundary):
 *       includes settlements with entryTs < ts < exitTs (and for TIME exit at exact close, caller sets includeExitBoundary=true).
 *   - 'INCLUDE_TIE' (legacy R6 parity comparison):
 *       includes settlements with entryTs < ts <= exitTs.
 *
 * Mark source modes:
 *   - 'EXACT_SETTLEMENT_MARK': requires row.markPrice stored directly with the rate row (BLOCKS if absent!).
 *   - 'MARK_1M_OPEN_DIAG_PROXY': uses mark1mOpenGet(row.ts) ONLY as a labeled diagnostic proxy (BLOCKS if absent!).
 *   - 'ENTRY_NOTIONAL_LEGACY': frozen R6 entry-notional sum(rate) parity comparison ONLY.
 */
export function verifyAndCalcFundingLinear(list, {
  side = 'SHORT',
  qty,
  entryPx,
  entryTs,
  exitTs,
  includeExitBoundary = false,
  markMode = 'EXACT_SETTLEMENT_MARK',
  mark1mOpenGet = null,
  maxGapMs = 10 * HOUR,
}) {
  if (!list || !list.length) return { verified: false, reason: 'NO_FUNDING_ARRAY', cashUsd: null };
  if (!(qty > 0 && entryPx > 0 && entryTs > 0 && exitTs >= entryTs)) {
    return { verified: false, reason: 'INVALID_POSITION_ARGS', cashUsd: null };
  }
  const firstIdx = upperBoundTs(list, entryTs);
  const prevIdx = firstIdx - 1;
  const prevTs = prevIdx >= 0 ? list[prevIdx].ts : -Infinity;
  const nextTs = firstIdx < list.length ? list[firstIdx].ts : Infinity;

  if (prevIdx < 0 && nextTs - entryTs > maxGapMs) {
    return { verified: false, reason: 'FUNDING_STARTED_LATE', cashUsd: null };
  }
  if (prevIdx >= 0 && entryTs - prevTs > maxGapMs && nextTs - entryTs > maxGapMs) {
    return { verified: false, reason: 'FUNDING_GAP_AT_ENTRY', cashUsd: null };
  }

  let entryBoundaryTie = false;
  if (prevIdx >= 0 && list[prevIdx].ts === entryTs) entryBoundaryTie = true;

  let cashUsd = 0;
  let legacyUsd = 0;
  let nSettle = 0;
  let tieAtExitRow = null;
  let cadenceSuspect = 0;
  let maxDtH = 0;
  let lastT = prevIdx >= 0 ? prevTs : entryTs;
  const sideSign = side === 'SHORT' ? 1 : -1;
  const entryNotional = qty * entryPx;

  let i = firstIdx;
  while (i < list.length && list[i].ts <= exitTs) {
    const row = list[i];
    const dt = row.ts - lastT;
    if (dt > maxGapMs) return { verified: false, reason: 'FUNDING_INTERNAL_GAP', cashUsd: null };
    if (row.conflicted) return { verified: false, reason: 'FUNDING_CONFLICT_AT_SETTLEMENT', cashUsd: null };

    // Causal cadence-gap check (catches missed 1h/2h/4h settlements that stay <= 10h!)
    const cad = i >= 1 ? inferCausalCadenceMs(list, i - 1) : null;
    if (cad != null && dt > cad * 1.25) {
      // Allow clean shift to standard Binance 4h/8h UTC schedule boundaries (00,04,08,12,16,20Z) ONLY if logged
      const isStdShift = (cad <= 4 * HOUR && (dt === 2 * HOUR || dt === 4 * HOUR || dt === 8 * HOUR) && (row.ts % (dt) === 0));
      if (!isStdShift) return { verified: false, reason: 'FUNDING_CADENCE_GAP', cashUsd: null, expectedCadenceH: cad / HOUR, observedDtH: dt / HOUR };
      cadenceSuspect++;
    }
    if (prevIdx >= 0 || nSettle > 0) maxDtH = Math.max(maxDtH, dt / HOUR);

    const isExitTie = row.ts === exitTs;
    if (isExitTie) tieAtExitRow = row;
    if (!isExitTie || includeExitBoundary) {
      let mk = null;
      if (markMode === 'EXACT_SETTLEMENT_MARK') mk = row.markPrice;
      else if (markMode === 'MARK_1M_OPEN_DIAG_PROXY') {
        const m = mark1mOpenGet ? mark1mOpenGet(row.ts) : null;
        mk = finite(m) && m > 0 ? m : null;
      } else if (markMode === 'ENTRY_NOTIONAL_LEGACY') mk = entryPx;
      else return { verified: false, reason: 'UNKNOWN_MARK_MODE', cashUsd: null };

      if (!(mk > 0)) {
        return {
          verified: false,
          reason: markMode === 'EXACT_SETTLEMENT_MARK' ? 'MISSING_EXACT_SETTLEMENT_MARK' : 'MISSING_MARK_1M_OPEN_PROXY',
          cashUsd: null,
        };
      }
      const c = linearFundingCashUsd({ side, qty, rate: row.rate, settlementMark: mk });
      if (c == null) return { verified: false, reason: 'BAD_FUNDING_ROW', cashUsd: null };
      cashUsd += c;
      legacyUsd += sideSign * entryNotional * row.rate;
      nSettle++;
    }
    lastT = row.ts;
    i++;
  }

  if (exitTs - lastT > maxGapMs) {
    const afterTs = i < list.length ? list[i].ts : Infinity;
    if (!(afterTs - lastT <= maxGapMs)) {
      return { verified: false, reason: 'FUNDING_ENDED_EARLY', cashUsd: null };
    }
  }
  return {
    verified: true,
    reason: null,
    markMode,
    isExact: markMode === 'EXACT_SETTLEMENT_MARK',
    cashUsd,
    legacyUsd,
    diffVsLegacyUsd: cashUsd - legacyUsd,
    nSettle,
    entryBoundaryTie,
    exitBoundaryTie: tieAtExitRow != null,
    cadenceShiftEvents: cadenceSuspect,
    maxInnerDtH: Number(maxDtH.toFixed(2)),
  };
}

/**
 * Exact contiguous 1m SHORT simulator with:
 *   - Fixed-quantity linear perp funding cashflow (explicit markMode)
 *   - Explicit entry notional fee + exit notional fee (qty * exitPx * exitFeeRate)
 *   - Correct stop-vs-funding boundary semantics:
 *       intrabar SL/TP during [mts, mts+M1) => includeExitBoundary=false (exited strictly before mts+M1!)
 *       SL_GAP/TP_GAP at exact boundary mts => logged exitBoundaryTie=true (both bounds reported)
 *       TIME close at endTs => includeExitBoundary=true (held through full final bar)
 */
export function simulateShortParity1m(execTs, m1Get, fundingList, opts = {}) {
  const {
    notionalUsd = 50.0,
    maxHoldMin = 2880,
    slFrac = 0.15,
    tpFrac = null,
    entryFeeRate = 0.002,
    exitFeeRate = 0.002,
    slOvershootFrac = 0.02,
    markMode = 'MARK_1M_OPEN_DIAG_PROXY',
    mark1mOpenGet = null,
  } = opts;
  const eBar = m1Get(execTs);
  if (!eBar || !(eBar[0] > 0)) return { status: 'CENSORED_NO_ENTRY_1M' };
  const entryPx = eBar[0];
  const qty = notionalUsd / entryPx;
  const stopPx = entryPx * (1 + slFrac);
  const tpPx = tpFrac != null ? entryPx * (1 - tpFrac) : null;

  let exitReason = 'TIME', rawExitPx = entryPx, slRefPx = null;
  let exitTs = execTs + maxHoldMin * M1, holdMin = maxHoldMin;
  let includeExitBoundary = true;

  for (let m = 0; m < maxHoldMin; m++) {
    const mts = execTs + m * M1;
    if (mts >= CUTOFF_MS) return { status: 'CENSORED_CUTOFF' };
    const b = m1Get(mts);
    if (!b || !(b[0] > 0 && b[3] > 0)) return { status: 'CENSORED_GAP_1M' };
    const [o, h, l, c] = b;

    if (o >= stopPx) { slRefPx = o; rawExitPx = o * (1 + slOvershootFrac); exitReason = 'SL_GAP'; exitTs = mts; holdMin = m; includeExitBoundary = false; break; }
    if (h >= stopPx) { slRefPx = stopPx; rawExitPx = stopPx * (1 + slOvershootFrac); exitReason = 'SL'; exitTs = mts + M1; holdMin = m + 1; includeExitBoundary = false; break; }
    if (tpPx != null && o <= tpPx) { rawExitPx = tpPx; exitReason = 'TP_GAP'; exitTs = mts; holdMin = m; includeExitBoundary = false; break; }
    if (tpPx != null && l <= tpPx) { rawExitPx = tpPx; exitReason = 'TP'; exitTs = mts + M1; holdMin = m + 1; includeExitBoundary = false; break; }
    if (m === maxHoldMin - 1) { rawExitPx = c; exitReason = 'TIME'; exitTs = mts + M1; holdMin = maxHoldMin; includeExitBoundary = true; }
  }

  const fchk = verifyAndCalcFundingLinear(fundingList, {
    side: 'SHORT', qty, entryPx, entryTs: execTs, exitTs, includeExitBoundary, markMode, mark1mOpenGet,
  });
  if (!fchk.verified) return { status: 'BLOCKED_UNVERIFIED_FUNDING', blockReason: fchk.reason };

  // Also compute legacy-tie comparison if exit hit a boundary tie (zero silent assumption!)
  let altTieFundUsd = null;
  if (fchk.exitBoundaryTie && !includeExitBoundary) {
    const alt = verifyAndCalcFundingLinear(fundingList, {
      side: 'SHORT', qty, entryPx, entryTs: execTs, exitTs, includeExitBoundary: true, markMode, mark1mOpenGet,
    });
    if (alt.verified) altTieFundUsd = alt.cashUsd;
  }

  const fees = explicitFeeUsd({ qty, entryPx, exitPx: rawExitPx, entryFeeRate, exitFeeRate });
  if (!fees) return { status: 'BLOCKED_INVALID_FEE' };
  const legacyRtFeeUsd = notionalUsd * (entryFeeRate + exitFeeRate);
  const priceRetUsd = qty * (entryPx - rawExitPx);
  const slSlipUsd = slRefPx != null ? qty * (slRefPx - rawExitPx) : 0;
  const priceNoSlipUsd = priceRetUsd - slSlipUsd;
  const dirNetUsd = priceRetUsd - fees.totalFeeUsd;
  const netUsd = dirNetUsd + fchk.cashUsd;

  return {
    status: 'EXECUTED',
    markMode,
    isExactFunding: fchk.isExact,
    entryTs: execTs, exitTs, holdMin, exitReason,
    entryPx, exitPx: rawExitPx, qty, notionalUsd,
    priceNoSlipUsd, slSlipUsd, priceRetUsd,
    entryFeeUsd: -fees.entryFeeUsd,
    exitFeeUsd: -fees.exitFeeUsd,
    totalFeeUsd: -fees.totalFeeUsd,
    legacyRtFeeUsd: -legacyRtFeeUsd,
    feeDiffVsLegacyUsd: -fees.totalFeeUsd - (-legacyRtFeeUsd),
    fundingUsd: fchk.cashUsd,
    legacyFundingUsd: fchk.legacyUsd,
    fundingDiffVsLegacyUsd: fchk.diffVsLegacyUsd,
    exitBoundaryTie: fchk.exitBoundaryTie,
    altTieFundUsd,
    dirNetUsd,
    netUsd,
    netPctOnEntryNotional: (netUsd / notionalUsd) * 100,
    dirNetPctOnEntryNotional: (dirNetUsd / notionalUsd) * 100,
    nSettle: fchk.nSettle,
    cadenceShiftEvents: fchk.cadenceShiftEvents,
  };
}

/**
 * Suggested hardened funding-clock decision reference (review copy in R6B — Dot's file untouched!).
 * Adds over Dot's funding_clock.mjs:
 *   - Explicit `side` validation ('SHORT' | 'LONG')
 *   - `remaining < 0` => 'SETTLEMENT_ALREADY_PASSED'
 *   - Sanity bounds on decimal fundingRateLower (<= 0.25) and feeRate (<= 0.05)
 *   - Separate `immediateSlipUpperUsd` vs `expectedHoldSlipUpperUsd` (worst-case asymmetry)
 *   - Optional `topAskSizeQty` depth check (blocks if qty exceeds visible executable BBO size)
 *   - Explicit `reentryBlocked` / `episodeId` and `exactSettlementRequired` provenance flag
 *   - Clock-skew verification (`|ntpOffsetMs| <= 250`)
 */
export function fundingClockDecisionV2({
  side = 'SHORT', episodeId, alreadyExitedEpisode = false,
  nowMs, nextFundingMs, announcedAtMs, receivedAtMs, forecastAtMs, quoteAtMs,
  ntpOffsetMs = null, markSourceMode = 'MISSING',
  qty, exitAsk, topAskSizeQty = null, feeRateNow, feeRateHold,
  estimatedExitAskUpper, fundingRateLower, settlementMarkUpper, settlementMarkLower,
  immediateSlipUpperUsd = 0, expectedHoldSlipUpperUsd = 0,
}) {
  const blocked = (reason) => ({ decision: 'BLOCKED', reason, episodeId: episodeId ?? null });
  if (side !== 'SHORT') return blocked('SIDE_NOT_YET_SUPPORTED_IN_V2_SHORT_SPEC');
  if (alreadyExitedEpisode) return { decision: 'NO_REENTRY', reason: 'SAME_EPISODE_ALREADY_EXITED', episodeId };
  if (markSourceMode !== 'EXACT_LIVE_MARK_AND_QUOTES') return blocked('MISSING_EXACT_LIVE_PROVENANCE');
  if (!finite(ntpOffsetMs) || Math.abs(ntpOffsetMs) > 250) return blocked('CLOCK_SKEW_UNVERIFIED');
  const nums = [nowMs, nextFundingMs, announcedAtMs, receivedAtMs, forecastAtMs, quoteAtMs, qty, exitAsk, feeRateNow, feeRateHold, estimatedExitAskUpper, fundingRateLower, settlementMarkUpper, settlementMarkLower, immediateSlipUpperUsd, expectedHoldSlipUpperUsd];
  if (!nums.every(finite)) return blocked('MISSING_OR_NONFINITE');
  if (announcedAtMs > receivedAtMs || receivedAtMs > nowMs || forecastAtMs > nowMs || quoteAtMs > nowMs || announcedAtMs > nextFundingMs) {
    return blocked('FUTURE_INFORMATION');
  }
  if (nowMs - receivedAtMs > 60_000 || nowMs - quoteAtMs > 60_000 || nowMs - forecastAtMs > 60_000) return blocked('STALE');
  if (qty <= 0 || exitAsk <= 0 || estimatedExitAskUpper <= 0 || settlementMarkLower <= 0 || settlementMarkUpper < settlementMarkLower) {
    return blocked('BAD_UNITS_OR_BOUNDS');
  }
  if (feeRateNow < 0 || feeRateNow > 0.05 || feeRateHold < 0 || feeRateHold > 0.05 || Math.abs(fundingRateLower) > 0.25) {
    return blocked('SUSPECT_RATE_UNITS');
  }
  if (immediateSlipUpperUsd < 0 || expectedHoldSlipUpperUsd < 0) return blocked('NEGATIVE_SLIP');
  if (topAskSizeQty != null && (!finite(topAskSizeQty) || topAskSizeQty < qty)) return blocked('INSUFFICIENT_BBO_DEPTH');
  const remaining = nextFundingMs - nowMs;
  if (remaining <= 0) return blocked('SETTLEMENT_ALREADY_PASSED');
  if (remaining <= 120_000) return blocked('INSUFFICIENT_EXECUTION_MARGIN');
  if (remaining > 900_000) return { decision: 'NOT_DUE', reason: 'OUTSIDE_PRE_SETTLEMENT_WINDOW', episodeId };

  // Worst-case lower bound for SHORT holding across settlement:
  const fundingBoundUsd = linearFundingCashUsd({
    side: 'SHORT', qty, rate: fundingRateLower,
    settlementMark: fundingRateLower < 0 ? settlementMarkUpper : settlementMarkLower,
  });
  const priceContinuationUsd = qty * (exitAsk - estimatedExitAskUpper);
  const closeNowCostUsd = qty * exitAsk * feeRateNow + immediateSlipUpperUsd;
  const holdExitCostUsd = qty * estimatedExitAskUpper * feeRateHold + expectedHoldSlipUpperUsd;
  const improvementLowerBoundUsd = priceContinuationUsd + fundingBoundUsd + closeNowCostUsd - holdExitCostUsd;
  return {
    decision: improvementLowerBoundUsd > 0 ? 'HOLD' : 'EXIT_PRE_SETTLEMENT',
    episodeId,
    improvementLowerBoundUsd,
    priceContinuationUsd,
    fundingBoundUsd,
    closeNowCostUsd,
    holdExitCostUsd,
  };
}
