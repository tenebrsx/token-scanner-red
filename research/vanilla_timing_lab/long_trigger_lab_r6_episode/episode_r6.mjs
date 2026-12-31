/**
 * episode_r6.mjs — Pure Offline Financing-Exact Simulator, R4 Parity-Fix Prep,
 * Causal Episode-State Machine (H3 First-Entry vs Continuation vs Reset),
 * and Distinct Continuous-Accumulator Hypothesis (M_ACCUM_TRANSITION_V1).
 *
 * STATUS: QUEUED_FRESH_EVIDENCE_ONLY_INACTIVE
 * - ZERO network calls, ZERO file writes, ZERO cache/pilot reads, ZERO replay launched.
 * - Imports pure constants/helpers only from R3 (no edits to R3/R4/R5!).
 */
import {
  M1, M15, HOUR, DAY, CUTOFF_MS,
  r2, r3, r4, pct, mean,
  simulateLongPortfolio1x, dayBlockCiAndAdj, removeTop5PctMean,
} from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

export { M1, M15, HOUR, DAY, CUTOFF_MS };

export const M5 = 5 * M1;
export const SETTLE_AMBIG_MS = 15_000; // Binance funding settlement jitter ±15s
export const EPISODE_MIN_COOLDOWN_MS = 12 * HOUR;
export const RESET_CONSECUTIVE_BARS = 4; // 1h of valid closed inactive bars required for reset
export const R6_CUMULATIVE_TRIALS = { long: 513, global: 617 };

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const VALID_FUND_INTERVALS_H = new Set([1, 2, 4, 8]);

/** Next permissible executable timestamp strictly >= max(decisionCloseTsMs, maxFieldReceiptWallMs).
 *  If an observed live executable ask quote arrives after receipt and before next minute open,
 *  caller may pass observedAskQuote { px, quoteTsMs, receiptWallMs } with quoteTsMs >= max(decision, receipt). */
export function resolveExecutableEntry(decisionCloseTsMs, maxFieldReceiptWallMs, observedAskQuote = null) {
  const readyTs = Math.max(decisionCloseTsMs, maxFieldReceiptWallMs);
  const nextMinOpenTs = Math.ceil(readyTs / M1) * M1;
  if (
    observedAskQuote &&
    Number.isFinite(observedAskQuote.px) && observedAskQuote.px > 0 &&
    Number.isFinite(observedAskQuote.quoteTsMs) && Number.isFinite(observedAskQuote.receiptWallMs) &&
    observedAskQuote.quoteTsMs >= readyTs &&
    observedAskQuote.receiptWallMs >= observedAskQuote.quoteTsMs &&
    observedAskQuote.quoteTsMs < nextMinOpenTs
  ) {
    return { mode: 'OBSERVED_ASK_AFTER_RECEIPT', execTs: observedAskQuote.quoteTsMs, entryPx: observedAskQuote.px, readyTs };
  }
  return { mode: 'NEXT_1M_OPEN_AFTER_RECEIPT', execTs: nextMinOpenTs, entryPx: null, readyTs };
}

/** Actionable lead vs Vanilla strictly on actual receipt-ready executable timestamps (positive = earlier than Vanilla). */
export function computeActionableLeadMin(candidateExecTs, vanillaExecTs) {
  if (!Number.isFinite(candidateExecTs) || !Number.isFinite(vanillaExecTs)) return null;
  return r2((vanillaExecTs - candidateExecTs) / M1);
}

/**
 * Exact fixed-quantity funding verifier supporting:
 *   - Dynamic 1h / 2h / 4h / 8h settlement intervals on entry, internal, switch, and exit boundaries.
 *   - Exact fixed-quantity cash flow: cashUsd = -qty * settlementMarkPx * fundingRate (NO entry-notional proxy!).
 *   - Rate-only settlements lacking exact settlementMarkPx -> BLOCKED_MISSING_SETTLEMENT_MARK (NO substitution!).
 *   - ±15s settlement boundary ambiguity & intra-bar stop settlement ambiguity: returns BOTH include & exclude
 *     bounds and conservative (worse/lower) primary value!
 */
export function verifyExactFixedQtyFundingLong(settlements, {
  execTs,
  exitTs,
  qty,
  entryPx,
  exitBarOpenTs = null,
  isIntrabarStop = false,
  ambiguityMs = SETTLE_AMBIG_MS,
} = {}) {
  if (!settlements || !settlements.length) {
    return { verified: false, reason: 'BLOCKED_UNVERIFIED_FUNDING_EMPTY' };
  }
  if (!(qty > 0 && entryPx > 0 && Number.isFinite(execTs) && Number.isFinite(exitTs) && exitTs >= execTs)) {
    return { verified: false, reason: 'BLOCKED_INVALID_POSITION_PARAMS' };
  }
  const sorted = [...settlements].sort((a, b) => a.fundingTimeMs - b.fundingTimeMs);
  for (const s of sorted) {
    if (!VALID_FUND_INTERVALS_H.has(s.fundingIntervalHours)) {
      return { verified: false, reason: 'BLOCKED_UNKNOWN_INTERVAL' };
    }
  }

  // Locate surrounding settlements strictly factoring ±15s ambiguity
  let prevIdx = -1;
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].fundingTimeMs < execTs - ambiguityMs) prevIdx = i;
    else break;
  }
  const firstCandIdx = prevIdx + 1;
  const maxStepMs = (ivA, ivB) => {
    const h = Math.max(ivA, ivB);
    return Math.max(h * HOUR + 5 * M1, h * HOUR * 1.05);
  };

  // Strict ENTRY boundary check using active interval (NEVER hardcoded 10h on 1h coins!)
  if (prevIdx < 0) {
    const nIv = sorted[0]?.fundingIntervalHours;
    if (sorted[0].fundingTimeMs - execTs > maxStepMs(nIv, nIv)) {
      return { verified: false, reason: 'FUNDING_GAP_BEFORE_FIRST_SETTLE' };
    }
  } else {
    const pIv = sorted[prevIdx].fundingIntervalHours;
    const nIv = firstCandIdx < sorted.length ? sorted[firstCandIdx].fundingIntervalHours : pIv;
    const lim = maxStepMs(pIv, nIv);
    if (execTs - sorted[prevIdx].fundingTimeMs > lim) {
      return { verified: false, reason: 'FUNDING_GAP_AT_ENTRY' };
    }
  }

  let definiteCashUsd = 0;
  let ambigIncludeExtraUsd = 0; // worst-case & best-case sums computed across ALL ambiguous settlements!
  let ambigMinUsd = 0;
  let ambigMaxUsd = 0;
  let ambiguousCount = 0;
  let ambiguousStopCount = 0;
  let ambiguousBoundaryCount = 0;
  let definiteCount = 0;
  let entryNotionalApproxUsd = 0; // diagnostic ONLY to quantify error vs old R3/R4/R5 formula
  let lastT = prevIdx >= 0 ? sorted[prevIdx].fundingTimeMs : null;
  let lastIv = prevIdx >= 0 ? sorted[prevIdx].fundingIntervalHours : sorted[firstCandIdx]?.fundingIntervalHours;
  let i = firstCandIdx;

  const stopAmbigLo = isIntrabarStop && exitBarOpenTs != null ? exitBarOpenTs - ambiguityMs : null;
  const stopAmbigHi = isIntrabarStop ? exitTs + ambiguityMs : null;

  while (i < sorted.length && sorted[i].fundingTimeMs <= exitTs + ambiguityMs) {
    const s = sorted[i];
    if (lastT != null && s.fundingTimeMs - lastT > maxStepMs(lastIv, s.fundingIntervalHours)) {
      return { verified: false, reason: 'FUNDING_INTERNAL_GAP' };
    }
    // Check mark price availability (rate-only cache MUST block — NO substitution!)
    const t = s.fundingTimeMs;
    const beforeExitHard = t <= exitTs + ambiguityMs;
    if (beforeExitHard) {
      const inEntryAmbig = Math.abs(t - execTs) <= ambiguityMs;
      const inExitAmbig = Math.abs(t - exitTs) <= ambiguityMs;
      const inStopAmbig = stopAmbigLo != null && t >= stopAmbigLo && t <= stopAmbigHi;
      const isAmbig = inEntryAmbig || inExitAmbig || inStopAmbig;
      const isDefinite = !isAmbig && t > execTs + ambiguityMs && t < exitTs - ambiguityMs;

      if (isDefinite || isAmbig) {
        if (!Number.isFinite(s.markPrice) || !(s.markPrice > 0)) {
          return { verified: false, reason: 'BLOCKED_MISSING_SETTLEMENT_MARK' };
        }
        const cash = -qty * s.markPrice * s.fundingRate; // LONG pays +rate at ACTUAL settlement mark
        const approx = -qty * entryPx * s.fundingRate;   // old entry-notional proxy (diagnostic only)
        if (isDefinite) {
          definiteCashUsd += cash;
          definiteCount++;
          entryNotionalApproxUsd += approx;
        } else {
          ambiguousCount++;
          if (inStopAmbig) ambiguousStopCount++;
          if (inEntryAmbig || inExitAmbig) ambiguousBoundaryCount++;
          ambigIncludeExtraUsd += cash;
          ambigMinUsd += Math.min(0, cash);
          ambigMaxUsd += Math.max(0, cash);
          entryNotionalApproxUsd += approx;
        }
      }
    }
    lastT = t;
    lastIv = s.fundingIntervalHours;
    i++;
  }

  // Strict EXIT boundary check using active interval (NEVER hardcoded 10h on 1h coins!)
  const afterIv = i < sorted.length ? sorted[i].fundingIntervalHours : lastIv;
  const exitLim = maxStepMs(lastIv, afterIv);
  if (lastT != null && exitTs - lastT > exitLim) {
    if (!(i < sorted.length && sorted[i].fundingTimeMs - lastT <= exitLim)) {
      return { verified: false, reason: 'FUNDING_GAP_AT_EXIT' };
    }
  }
  const entryNotionalUsd = qty * entryPx;
  const fundIncludeUsd = definiteCashUsd + ambigIncludeExtraUsd;
  const fundExcludeUsd = definiteCashUsd;
  const conservativeUsd = definiteCashUsd + ambigMinUsd; // worst-case adverse cash across every ambiguous event
  const optimisticUsd = definiteCashUsd + ambigMaxUsd;

  return {
    verified: true,
    reason: null,
    definiteCount,
    ambiguousCount,
    ambiguousStopCount,
    ambiguousBoundaryCount,
    fundIncludeUsd,
    fundExcludeUsd,
    conservativeUsd,
    optimisticUsd,
    fundPctConservative: (conservativeUsd / entryNotionalUsd) * 100,
    fundPctInclude: (fundIncludeUsd / entryNotionalUsd) * 100,
    fundPctExclude: (fundExcludeUsd / entryNotionalUsd) * 100,
    entryNotionalApproxUsdDiag: entryNotionalApproxUsd,
    fundingBasisDiffVsApproxUsd: conservativeUsd - entryNotionalApproxUsd,
  };
}

/**
 * Exact fixed-quantity entry + actual exit fee computation (NO fixed entry-notional RT proxy!).
 */
export function computeActualFillFees(qty, entryPx, exitPx, entryFeeFrac = 0.002, exitFeeFrac = 0.002) {
  const entryNotionalUsd = qty * entryPx;
  const exitNotionalUsd = qty * exitPx;
  const entryFeeUsd = entryNotionalUsd * entryFeeFrac;
  const exitFeeUsd = exitNotionalUsd * exitFeeFrac;
  const totalFeeUsd = entryFeeUsd + exitFeeUsd;
  const oldFixedEntryRtFeeUsd = entryNotionalUsd * (entryFeeFrac + exitFeeFrac);
  return {
    entryFeeUsd,
    exitFeeUsd,
    totalFeeUsd,
    feePctOfEntry: -(totalFeeUsd / entryNotionalUsd) * 100,
    oldFixedEntryRtFeeUsd,
    feeDiffVsOldProxyUsd: totalFeeUsd - oldFixedEntryRtFeeUsd,
  };
}

/**
 * Exact fixed-quantity contiguous 1m LONG simulator using verified settlement mark funding,
 * actual exit-notional fees, dynamic 1/2/4/8h interval gaps, and ±15s / intrabar-stop stress bounds.
 */
export function simulateExactLongR6(execTs, m1Get, settlements, opts = {}) {
  const {
    activationCutoffMs = CUTOFF_MS,
    maxEvalTsMs = Infinity,
    slotNotionalUsd = 50,
    overrideEntryPx = null,
    maxHoldMin = 2880,
    slFrac = 0.15,
    tpFrac = null,
    entryFeeFrac = 0.002, // 20 bps
    exitFeeFrac = 0.002,  // 20 bps
    slOvershootFrac = 0.02,
    buildMarks = true,
  } = opts;
  if (!(execTs >= activationCutoffMs)) return { status: 'REJECT_PRE_CUTOFF' };
  const eBar = m1Get(execTs);
  const entryPx = overrideEntryPx != null ? overrideEntryPx : eBar?.o;
  if (!(entryPx > 0)) return { status: 'CENSORED_NO_ENTRY_1M' };
  const qty = slotNotionalUsd / entryPx;
  const stopPx = entryPx * (1 - slFrac);
  const tpPx = tpFrac != null ? entryPx * (1 + tpFrac) : null;

  let exitReason = 'TIME', rawExitPx = entryPx, slRefPx = null, exitTs = execTs + maxHoldMin * M1;
  let exitBarOpenTs = null, isIntrabarStop = false, holdMin = maxHoldMin;
  const markGrid = buildMarks ? [] : null;
  let winLow = Infinity;

  for (let m = 0; m < maxHoldMin; m++) {
    const mts = execTs + m * M1;
    if (mts >= maxEvalTsMs) return { status: 'CENSORED_WINDOW_END' };
    const b = m1Get(mts);
    if (!b || !(b.o > 0 && b.c > 0)) return { status: 'CENSORED_GAP_1M' };
    if (b.o <= stopPx) {
      slRefPx = b.o; rawExitPx = b.o * (1 - slOvershootFrac); exitReason = 'SL_GAP';
      exitTs = mts; exitBarOpenTs = mts; isIntrabarStop = false; holdMin = m; break;
    }
    if (b.l <= stopPx) {
      slRefPx = stopPx; rawExitPx = stopPx * (1 - slOvershootFrac); exitReason = 'SL';
      exitTs = mts + M1; exitBarOpenTs = mts; isIntrabarStop = true; holdMin = m + 1; break;
    }
    if (tpPx != null && b.o >= tpPx) {
      rawExitPx = tpPx; exitReason = 'TP_GAP'; exitTs = mts; holdMin = m; break;
    }
    if (tpPx != null && b.h >= tpPx) {
      rawExitPx = tpPx; exitReason = 'TP'; exitTs = mts + M1; holdMin = m + 1; break;
    }
    if (b.l < winLow) winLow = b.l;
    const endTs = mts + M1;
    if (buildMarks && (endTs % M15 === 0 || m === maxHoldMin - 1)) {
      markGrid.push(endTs, winLow, b.c, 0);
      winLow = Infinity;
    }
    if (m === maxHoldMin - 1) { rawExitPx = b.c; exitReason = 'TIME'; exitTs = endTs; holdMin = maxHoldMin; }
  }

  const fchk = verifyExactFixedQtyFundingLong(settlements, {
    execTs, exitTs, qty, entryPx, exitBarOpenTs, isIntrabarStop,
  });
  if (!fchk.verified) return { status: fchk.reason };

  const fees = computeActualFillFees(qty, entryPx, rawExitPx, entryFeeFrac, exitFeeFrac);
  const priceGrossUsd = qty * (rawExitPx - entryPx);
  const slSlipUsd = slRefPx != null ? qty * (rawExitPx - slRefPx) : 0;
  const priceNoSlipUsd = priceGrossUsd - slSlipUsd;
  const dirNetUsd = priceGrossUsd - fees.totalFeeUsd;
  const netConservativeUsd = dirNetUsd + fchk.conservativeUsd;
  const netIncludeUsd = dirNetUsd + fchk.fundIncludeUsd;
  const netExcludeUsd = dirNetUsd + fchk.fundExcludeUsd;

  return {
    status: 'EXECUTED',
    entryTs: execTs, exitTs, holdMin, exitReason, entryPx, exitPx: rawExitPx, qty, slotNotionalUsd,
    priceNoSlipPct: (priceNoSlipUsd / slotNotionalUsd) * 100,
    slSlipPct: (slSlipUsd / slotNotionalUsd) * 100,
    feePct: fees.feePctOfEntry,
    feeDetails: fees,
    fundingPct: fchk.fundPctConservative,
    fundingDetails: fchk,
    dirNetPct: (dirNetUsd / slotNotionalUsd) * 100,
    netPct: (netConservativeUsd / slotNotionalUsd) * 100,
    netIncludePct: (netIncludeUsd / slotNotionalUsd) * 100,
    netExcludePct: (netExcludeUsd / slotNotionalUsd) * 100,
    ambiguousStopOrBoundary: fchk.ambiguousCount > 0,
    mtmMarks: markGrid,
  };
}

/**
 * Parity-Fix Prep Helper for run_long_lab_r4.mjs lines 539-545 (NO BACKTEST RUN!):
 * Locks cooldown & records ALL causally eligible candidates strictly BEFORE inspecting any future label/outcome.
 * Per-horizon censoring is attached afterwards so E2 (24h) is NEVER dropped by E1 (48h) censoring!
 */
export function selectCandidatesCausalBeforeCensor(bars, {
  isCausallyEligible,
  dedupMs = EPISODE_MIN_COOLDOWN_MS,
  evalOutcomeByHorizon = null, // optional callback only AFTER cooldown lock!
} = {}) {
  let cdTs = -Infinity;
  const candidates = [];
  for (let k = 0; k < bars.length; k++) {
    const b = bars[k];
    if (b.execTs - cdTs < dedupMs) continue;
    if (!isCausallyEligible(b, k)) continue;
    // LOCK COOLDOWN & PRESERVE CANDIDATE FIRST — ZERO FUTURE PEEKING!
    cdTs = b.execTs;
    const rec = { k, execTs: b.execTs, sym: b.sym, horizonOutcomes: null };
    if (evalOutcomeByHorizon) rec.horizonOutcomes = evalOutcomeByHorizon(b, k);
    candidates.push(rec);
  }
  return candidates;
}

/**
 * Causal Episode-State Machine (strictly observable from past closed bars, zero outcome peeking!):
 *   IDLE -> ACTIVE_FIRST (tradeable) -> ACTIVE_CONT (telemetry only, no separate trade) -> IDLE (only after observed reset!)
 * Missing-data bars NEVER advance the reset streak (fail-closed!).
 */
export function createEpisodeStateMachine({
  armId,
  minCooldownMs = EPISODE_MIN_COOLDOWN_MS,
  resetBarsRequired = RESET_CONSECUTIVE_BARS,
} = {}) {
  let state = 'IDLE';
  let episodeId = 0;
  let activeFirstTs = null;
  let activeFirstCloseTs = null;
  let inactiveStreak = 0;
  let continuationCount = 0;
  const events = [];

  return {
    step({ decisionCloseTsMs, maxFieldReceiptWallMs = decisionCloseTsMs, dataValid, precursorActive, telemetry = null, observedAskQuote = null }) {
      if (!dataValid) {
        // Missing data NEVER counts as observed reset!
        inactiveStreak = 0;
        const ev = { armId, decisionCloseTsMs, action: 'BLOCKED_MISSING_DATA', state, episodeId: state === 'IDLE' ? null : episodeId };
        events.push(ev);
        return ev;
      }
      if (state === 'IDLE') {
        if (precursorActive) {
          episodeId++;
          state = 'ACTIVE_FIRST';
          activeFirstTs = decisionCloseTsMs;
          activeFirstCloseTs = decisionCloseTsMs;
          inactiveStreak = 0;
          continuationCount = 0;
          const execInfo = resolveExecutableEntry(decisionCloseTsMs, maxFieldReceiptWallMs, observedAskQuote);
          const ev = { armId, decisionCloseTsMs, action: 'ENTER_FIRST_EPISODE', state, episodeId, ...execInfo, telemetry };
          events.push(ev);
          return ev;
        }
        return { armId, decisionCloseTsMs, action: 'NO_SIGNAL_IDLE', state, episodeId: null };
      }
      // Currently ACTIVE (first fired already)
      if (precursorActive) {
        state = 'ACTIVE_CONT';
        inactiveStreak = 0;
        continuationCount++;
        const ev = {
          armId, decisionCloseTsMs, action: 'CONTINUATION_TELEMETRY_ONLY',
          state, episodeId, continuationCount, tradeAllowed: false,
          msSinceFirst: decisionCloseTsMs - activeFirstCloseTs, telemetry,
        };
        events.push(ev);
        return ev;
      }
      // Precursor strictly inactive on a valid closed bar
      inactiveStreak++;
      const cooldownDone = decisionCloseTsMs - activeFirstTs >= minCooldownMs;
      if (inactiveStreak >= resetBarsRequired && cooldownDone) {
        const closedEpisodeId = episodeId;
        state = 'IDLE';
        activeFirstTs = null;
        const ev = { armId, decisionCloseTsMs, action: 'EPISODE_RESET_TO_IDLE', state, closedEpisodeId, inactiveStreak };
        inactiveStreak = 0;
        events.push(ev);
        return ev;
      }
      return { armId, decisionCloseTsMs, action: 'AWAITING_RESET', state, episodeId, inactiveStreak, cooldownDone };
    },
    getState: () => ({ state, episodeId, activeFirstTs, inactiveStreak, continuationCount, eventCount: events.length }),
    getEvents: () => events,
  };
}

/**
 * Frozen R4 H3 E1 precursor check (identical logic to R4, zero retuning) fed into the episode state machine.
 */
export function evalFrozenH3Precursor({ b, qv24, p1, oiNow, oiPrev15, bookWindow15 }) {
  if (!b || b.cnt !== 15 || !(qv24 >= 5e6) || !(p1 > 0 && b.v > 0)) return { dataValid: false, active: false, reason: 'INELIGIBLE_OR_INCOMPLETE_BAR' };
  const ret1h = ((b.c - p1) / p1) * 100;
  const ret15m = ((b.c - b.o) / b.o) * 100;
  const takerImb15m = ((2 * b.tbv - b.v) / b.v) * 100;
  if (!(Math.abs(ret15m) <= 1.0 && Math.abs(ret1h) <= 2.5 && takerImb15m <= -5)) {
    // Still causally observable (valid closed bar where coil/flow precursor is strictly OFF!)
    return { dataValid: true, active: false, reason: 'PRECURSOR_OFF', takerImb15m };
  }
  if (!oiNow || !oiPrev15 || !(oiNow.oiBase > 0 && oiPrev15.oiBase > 0)) {
    return { dataValid: false, active: false, reason: 'BLOCKED_NO_OI' };
  }
  if (!(oiNow.oiBase >= oiPrev15.oiBase)) {
    return { dataValid: true, active: false, reason: 'OI_SHRINKING' };
  }
  let validCnt = 0, persistCnt = 0;
  const ratios = [];
  let maxReceipt = Math.max(b.maxReceiptWallMs || 0, oiNow.receiptWallMs || 0, oiPrev15.receiptWallMs || 0);
  for (const bk of bookWindow15 || []) {
    if (!bk || bk.bookSynced !== true || bk.band02Complete !== true || bk.band1Complete !== true) continue;
    validCnt++;
    if (bk.receiptWallMs > maxReceipt) maxReceipt = bk.receiptWallMs;
    if (bk.obi02 >= 0.10 && bk.obi1 >= 0.10) persistCnt++;
    if (bk.ask1Usd > 0) ratios.push(bk.bid1Usd / bk.ask1Usd);
  }
  if (validCnt < 14 || ratios.length < 6) {
    return { dataValid: false, active: false, reason: 'BLOCKED_NO_BOOK', validBookMins: validCnt };
  }
  const first3 = mean(ratios.slice(0, 3)), last3 = mean(ratios.slice(-3));
  return {
    dataValid: true,
    active: persistCnt >= 12 && last3 > first3,
    maxReceiptWallMs: maxReceipt,
    validBookMins: validCnt, persistCnt, first3Ratio: r4(first3), last3Ratio: r4(last3), takerImb15m: r2(takerImb15m),
  };
}

/**
 * Distinct Earlier Transition Hypothesis (frozen before fresh data):
 * M_ACCUM_TRANSITION_V1 — bounded continuous leaky-integrator of persistent bid cushion
 * + rising taker demand inflection (demandShift > 0) + base-unit OI build inside a pre-discovery coil.
 */
export function createAccumTransitionDetector({
  decay = 0.75,
  wBid = 0.40,
  wDemand = 0.35,
  wOi = 0.25,
  fireThreshold = 1.50,
  resetThreshold = 0.50,
} = {}) {
  let evScore = 0;
  let prevTakerImb = null;
  const epSm = createEpisodeStateMachine({ armId: 'M_ACCUM_TRANSITION_V1' });

  return {
    step({ decisionCloseTsMs, b, qv24, p1, oiNow, oiPrev15, bookWindow15, observedAskQuote = null }) {
      if (!b || b.cnt !== 15 || !(qv24 >= 5e6) || !(p1 > 0 && b.v > 0)) {
        prevTakerImb = null;
        return epSm.step({ decisionCloseTsMs, dataValid: false, precursorActive: false });
      }
      const takerImb = ((2 * b.tbv - b.v) / b.v) * 100;
      const ret1h = ((b.c - p1) / p1) * 100;
      const ret15m = ((b.c - b.o) / b.o) * 100;
      const inCoil = Math.abs(ret15m) <= 1.2 && Math.abs(ret1h) <= 2.5;
      if (!inCoil) {
        evScore = 0;
        prevTakerImb = takerImb;
        return epSm.step({ decisionCloseTsMs, dataValid: true, precursorActive: false, telemetry: { evScore: 0, outOfCoil: true } });
      }
      if (!oiNow || !oiPrev15 || !(oiNow.oiBase > 0 && oiPrev15.oiBase > 0)) {
        return epSm.step({ decisionCloseTsMs, dataValid: false, precursorActive: false });
      }
      let validCnt = 0, cushionCnt = 0;
      let maxReceipt = Math.max(b.maxReceiptWallMs || 0, oiNow.receiptWallMs || 0, oiPrev15.receiptWallMs || 0);
      for (const bk of bookWindow15 || []) {
        if (!bk || bk.bookSynced !== true || bk.band02Complete !== true || bk.band1Complete !== true) continue;
        validCnt++;
        if (bk.receiptWallMs > maxReceipt) maxReceipt = bk.receiptWallMs;
        if (bk.obi02 >= 0.05 && bk.obi1 >= 0.05) cushionCnt++;
      }
      if (validCnt < 14) {
        return epSm.step({ decisionCloseTsMs, dataValid: false, precursorActive: false });
      }
      const bidPersist = clamp((cushionCnt / validCnt - 0.50) / 0.50, -1, 1);
      const demandShiftRaw = prevTakerImb == null ? 0 : takerImb - prevTakerImb;
      const demandShift = clamp(demandShiftRaw / 20, -1, 1);
      const oiBuildPct = ((oiNow.oiBase - oiPrev15.oiBase) / oiPrev15.oiBase) * 100;
      const oiBuild = clamp(oiBuildPct / 1.0, -1, 1);
      prevTakerImb = takerImb;

      evScore = clamp(decay * evScore + wBid * bidPersist + wDemand * demandShift + wOi * oiBuild, 0, 3.0);
      const curState = epSm.getState().state;
      // Hysteresis: fire only at >= 1.50 with positive demandShift; stay active until evScore < 0.50!
      const precursorActive = curState === 'IDLE'
        ? (evScore >= fireThreshold && demandShift > 0)
        : (evScore >= resetThreshold);

      return epSm.step({
        decisionCloseTsMs, maxFieldReceiptWallMs: maxReceipt,
        dataValid: true, precursorActive, observedAskQuote,
        telemetry: { evScore: r3(evScore), bidPersist: r3(bidPersist), demandShift: r3(demandShift), oiBuild: r3(oiBuild) },
      });
    },
    getScore: () => r3(evScore),
    getEpisodeState: () => epSm.getState(),
  };
}

/**
 * Summarize an episode arm with breadth, collisions, 2x stress, ex-winners, synced 15% kill,
 * Bonferroni CI across R6 cumulative trials, and explicit unproven 30d/18m 2x target status.
 */
export function summarizeR6Arm(armId, rawBase, rawStress) {
  const execB = rawBase.filter((t) => t.status === 'EXECUTED');
  const execS = rawStress.filter((t) => t.status === 'EXECUTED');
  const pB = simulateLongPortfolio1x(execB, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  const pS = simulateLongPortfolio1x(execS, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  const pnlByCoin = new Map();
  for (const t of pB.taken) pnlByCoin.set(t.trade.sym, (pnlByCoin.get(t.trade.sym) || 0) + t.pnlUsd);
  const top10 = new Set([...pnlByCoin.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const pEx10 = simulateLongPortfolio1x(execB.filter((t) => !top10.has(t.sym)), { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  const ciDir = dayBlockCiAndAdj(execB, (t) => t.dirNetPct, R6_CUMULATIVE_TRIALS.long, R6_CUMULATIVE_TRIALS.global);
  return {
    armId,
    executedN: execB.length,
    uniqueCoins: new Set(execB.map((t) => t.sym)).size,
    avgDirNetPct: execB.length ? r3(mean(execB.map((t) => t.dirNetPct))) : null,
    avgNetPct: execB.length ? r3(mean(execB.map((t) => t.netPct))) : null,
    exBest5DirPct: removeTop5PctMean(execB, (t) => t.dirNetPct),
    primaryKill15: { n: pB.n, finalEq: pB.finalEq, dirEq: pB.dirEq, killed: pB.killed, maxMtmDdPct: pB.maxMtmDdPct, skippedSym: pB.skippedSym, skippedConc: pB.skippedConc, accountingErrUsd: pB.accountingErrUsd },
    stress2xKill15: { n: pS.n, finalEq: pS.finalEq, killed: pS.killed },
    exTop10Kill15: { n: pEx10.n, finalEq: pEx10.finalEq, killed: pEx10.killed },
    ciDir,
    target30d_2x: 'UNPROVEN',
    target18mCompounded_2x: 'UNPROVEN',
  };
}
