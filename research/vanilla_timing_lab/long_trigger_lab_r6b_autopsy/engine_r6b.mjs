/**
 * engine_r6b.mjs — Rebuilt Exact Financing, Strict Causal Entry, Hardened Streaming
 * Accumulator, Decoupled Episode/Position Controller & 2x2 Factorial Evaluator (Long R6B).
 *
 * Preserves frozen R6 untouched. ZERO network calls, ZERO file writes, ZERO market/pilot reads.
 * Every repair addresses an explicitly verified defect from the R6 autopsy.
 */
import {
  M1, M15, HOUR, DAY, CUTOFF_MS,
  r2, r3, r4, pct, mean, std,
  isExcludedLongSym,
  dayBlockCiAndAdj, removeTop5PctMean, calibrationStats,
} from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

export { M1, M15, HOUR, DAY, CUTOFF_MS };
export const M5 = 5 * M1;
export const SETTLE_AMBIG_MS = 15_000;
export const VALID_FUND_INTERVALS_H = new Set([1, 2, 4, 8]);
export const MAX_ABS_FUNDING_RATE = 0.10; // 10% single-settlement domain sanity bound

// Reconciled trial ledger (short_lab_r6 confirmed global = 638; never invent lower count!)
export const R6B_TRIAL_LEDGER = {
  sharedRound3Prior: 247,
  longLabsR1ToR4New: 259,
  shortLabsR1ToR5New: 104,
  shortLabR6New: 28,
  confirmedPriorGlobalBeforeR6b: 638,
  queuedLongR5R6Reserved: 6, // 5 R5 forward arms + 1 R6 M_ACCUM_TRANSITION_V1 (not yet executed)
  r6bFactorialCells: 4,      // 2x2 factorial evaluation protocol (queued, not yet executed)
  conservativeGlobalForCi: 648,
  longTrackTotalWithQueued: 517,
};

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const relDiff = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(a), Math.abs(b));

/**
 * Fix 1: Strict post-receipt executable entry resolver.
 * - Requires strictly POSITIVE execution latency (`execTs > readyTs`, NEVER `Math.ceil` same-boundary!).
 * - Observed ask quote requires venue match, availBase >= orderQty, freshness, AND receiptWallMs >= quoteTsMs.
 * - NEVER returns quoteTsMs in the past when receiptWallMs arrives later!
 * - Flags off-grid quote fills explicitly (`requiresTickFirstBar: true`) so contiguous 1m sim never silently approximates them.
 */
export function resolveExecutableEntryR6b(decisionCloseTsMs, maxFieldReceiptWallMs, opts = {}) {
  const {
    venue = 'BINANCE_USDM',
    orderQty = 0,
    observedAskQuote = null,
    maxQuoteAgeMs = 5_000,
    minExecLatencyMs = 1,
  } = opts;
  if (!Number.isFinite(decisionCloseTsMs) || !Number.isFinite(maxFieldReceiptWallMs) || !(minExecLatencyMs > 0)) {
    throw new Error('INVALID_EXEC_PARAMS');
  }
  const readyTs = Math.max(decisionCloseTsMs, maxFieldReceiptWallMs);
  const nextFull1mOpenTs = (Math.floor(readyTs / M1) + 1) * M1; // STRICTLY > readyTs!
  const quoteRejections = [];

  if (observedAskQuote) {
    const q = observedAskQuote;
    if (q.venue !== venue) quoteRejections.push('QUOTE_VENUE_MISMATCH');
    if (!(Number.isFinite(q.px) && q.px > 0)) quoteRejections.push('QUOTE_INVALID_PRICE');
    if (!(Number.isFinite(q.availBase) && q.availBase >= orderQty && orderQty > 0)) quoteRejections.push('QUOTE_INSUFFICIENT_SIZE');
    if (!(Number.isFinite(q.quoteTsMs) && Number.isFinite(q.receiptWallMs))) quoteRejections.push('QUOTE_MISSING_TS');
    else {
      if (q.receiptWallMs < q.quoteTsMs) quoteRejections.push('QUOTE_FUTURE_CLOCK_SKEW');
      if (readyTs - q.quoteTsMs > maxQuoteAgeMs) quoteRejections.push('QUOTE_STALE');
    }
    if (!quoteRejections.length) {
      const fillTs = Math.max(readyTs, q.receiptWallMs) + minExecLatencyMs;
      if (fillTs < nextFull1mOpenTs) {
        return {
          mode: 'LIVE_QUOTE_PARTIAL_FIRST_BAR',
          fillTs, execTs: fillTs, readyTs,
          entryPx: q.px, nextFull1mOpenTs,
          requiresTickFirstBar: true, quoteRejections,
        };
      }
      quoteRejections.push('QUOTE_ARRIVED_AT_OR_PAST_NEXT_OPEN');
    }
  }
  return {
    mode: 'NEXT_FULL_1M_OPEN_STRICT',
    fillTs: nextFull1mOpenTs, execTs: nextFull1mOpenTs, readyTs,
    entryPx: null, nextFull1mOpenTs,
    requiresTickFirstBar: false, quoteRejections,
  };
}

/**
 * Fix 2 & 3 & 4: Exact fixed-quantity funding verifier supporting:
 * - Both LONG (side=+1) and SHORT (side=-1) for honest sign-flip stress testing.
 * - Domain checks on rate (finite, |rate|<=10%), mark (finite, >0), interval (1/2/4/8h).
 * - Minute-bucket duplicate dedupe & conflict quarantine (BLOCKED_FUNDING_DUPLICATE_CONFLICT).
 * - Active interval enforcement using `prevIv` (cannot hide missing 1h settlements during 1h->8h switch!),
 *   plus explicit `intervalSwitches` counter.
 * - ±15s boundary AND intrabar SL/TP settlement ambiguity stressing BOTH include & exclude.
 * - Returns `accruedCashAsOf(ts, mode)` for EXACT adverse MTM tracking!
 */
export function verifyExactFixedQtyFundingR6b(settlements, {
  execTs,
  exitTs,
  qty,
  entryPx,
  side = 1,
  exitBarOpenTs = null,
  isIntrabarStop = false,
  isIntrabarTp = false,
  ambiguityMs = SETTLE_AMBIG_MS,
} = {}) {
  if (!Array.isArray(settlements) || !settlements.length) {
    return { verified: false, reason: 'BLOCKED_UNVERIFIED_FUNDING_EMPTY' };
  }
  if (!(qty > 0 && entryPx > 0 && (side === 1 || side === -1) && Number.isFinite(execTs) && Number.isFinite(exitTs) && exitTs >= execTs)) {
    return { verified: false, reason: 'BLOCKED_INVALID_POSITION_PARAMS' };
  }

  // Validate domain + minute-bucket dedupe/conflict check
  const byBucket = new Map();
  let exactDupesDeduped = 0;
  for (const s of settlements) {
    if (!s || !Number.isFinite(s.fundingTimeMs)) return { verified: false, reason: 'BLOCKED_INVALID_FUNDING_TS' };
    if (!VALID_FUND_INTERVALS_H.has(s.fundingIntervalHours)) return { verified: false, reason: 'BLOCKED_UNKNOWN_INTERVAL' };
    if (!Number.isFinite(s.fundingRate) || Math.abs(s.fundingRate) > MAX_ABS_FUNDING_RATE) {
      return { verified: false, reason: 'BLOCKED_INVALID_FUNDING_RATE' };
    }
    if (s.markPrice !== null && s.markPrice !== undefined && (!Number.isFinite(s.markPrice) || !(s.markPrice > 0))) {
      return { verified: false, reason: 'BLOCKED_INVALID_MARK_PRICE' };
    }
    const bk = Math.round(s.fundingTimeMs / M1) * M1;
    if (byBucket.has(bk)) {
      const p = byBucket.get(bk);
      const conflict = Math.abs(p.fundingRate - s.fundingRate) > 1e-8 ||
        p.fundingIntervalHours !== s.fundingIntervalHours ||
        ((p.markPrice != null && s.markPrice != null) && relDiff(p.markPrice, s.markPrice) > 1e-10);
      if (conflict) return { verified: false, reason: 'BLOCKED_FUNDING_DUPLICATE_CONFLICT' };
      exactDupesDeduped++;
    } else {
      byBucket.set(bk, { ...s });
    }
  }
  const sorted = [...byBucket.values()].sort((a, b) => a.fundingTimeMs - b.fundingTimeMs);
  const stepLimMs = (ivH) => Math.max(ivH * HOUR + 5 * M1, ivH * HOUR * 1.05);

  let prevIdx = -1;
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].fundingTimeMs < execTs - ambiguityMs) prevIdx = i;
    else break;
  }
  const firstCandIdx = prevIdx + 1;
  if (prevIdx < 0) {
    if (sorted[0].fundingTimeMs - execTs > stepLimMs(sorted[0].fundingIntervalHours)) {
      return { verified: false, reason: 'FUNDING_GAP_BEFORE_FIRST_SETTLE' };
    }
  } else {
    const pIv = sorted[prevIdx].fundingIntervalHours;
    if (execTs - sorted[prevIdx].fundingTimeMs > stepLimMs(pIv)) {
      return { verified: false, reason: 'FUNDING_GAP_AT_ENTRY' };
    }
  }

  let definiteCashUsd = 0, ambigIncludeUsd = 0, ambigMinUsd = 0, ambigMaxUsd = 0;
  let definiteCount = 0, ambiguousCount = 0, ambiguousStopCount = 0, ambiguousTpCount = 0, ambiguousBoundaryCount = 0;
  let intervalSwitches = 0;
  let lastT = prevIdx >= 0 ? sorted[prevIdx].fundingTimeMs : null;
  let lastIv = prevIdx >= 0 ? sorted[prevIdx].fundingIntervalHours : sorted[firstCandIdx]?.fundingIntervalHours;
  const eventCashSeries = []; // [{ ts, cashUsd, conservativeDeltaUsd }]
  const isIntrabarExit = isIntrabarStop || isIntrabarTp;
  const barAmbigLo = isIntrabarExit && exitBarOpenTs != null ? exitBarOpenTs - ambiguityMs : null;
  const barAmbigHi = isIntrabarExit ? exitTs + ambiguityMs : null;

  let i = firstCandIdx;
  while (i < sorted.length && sorted[i].fundingTimeMs <= exitTs + ambiguityMs) {
    const s = sorted[i];
    if (lastT != null) {
      // Strictly use ACTIVE interval `lastIv` — prevents hiding missing 1h settlements on a 1h->8h switch!
      if (s.fundingTimeMs - lastT > stepLimMs(lastIv)) {
        return { verified: false, reason: 'FUNDING_INTERNAL_GAP' };
      }
      if (s.fundingIntervalHours !== lastIv) intervalSwitches++;
    }
    const t = s.fundingTimeMs;
    const inEntryAmbig = Math.abs(t - execTs) <= ambiguityMs;
    const inExitAmbig = Math.abs(t - exitTs) <= ambiguityMs;
    const inStopAmbig = isIntrabarStop && barAmbigLo != null && t >= barAmbigLo && t <= barAmbigHi;
    const inTpAmbig = isIntrabarTp && barAmbigLo != null && t >= barAmbigLo && t <= barAmbigHi;
    const isAmbig = inEntryAmbig || inExitAmbig || inStopAmbig || inTpAmbig;
    const isDefinite = !isAmbig && t > execTs + ambiguityMs && t < exitTs - ambiguityMs;

    if (isDefinite || isAmbig) {
      if (!Number.isFinite(s.markPrice) || !(s.markPrice > 0)) {
        return { verified: false, reason: 'BLOCKED_MISSING_SETTLEMENT_MARK' };
      }
      const cash = -side * qty * s.markPrice * s.fundingRate;
      if (isDefinite) {
        definiteCashUsd += cash;
        definiteCount++;
        eventCashSeries.push({ ts: t, cashUsd: cash, conservativeDeltaUsd: cash, isAmbig: false });
      } else {
        ambiguousCount++;
        if (inStopAmbig) ambiguousStopCount++;
        if (inTpAmbig) ambiguousTpCount++;
        if (inEntryAmbig || inExitAmbig) ambiguousBoundaryCount++;
        ambigIncludeUsd += cash;
        const cDelta = Math.min(0, cash);
        ambigMinUsd += cDelta;
        ambigMaxUsd += Math.max(0, cash);
        eventCashSeries.push({ ts: t, cashUsd: cash, conservativeDeltaUsd: cDelta, isAmbig: true });
      }
    }
    lastT = t;
    lastIv = s.fundingIntervalHours;
    i++;
  }

  if (lastT != null && exitTs - lastT > stepLimMs(lastIv)) {
    if (!(i < sorted.length && sorted[i].fundingTimeMs - lastT <= stepLimMs(lastIv))) {
      return { verified: false, reason: 'FUNDING_GAP_AT_EXIT' };
    }
  }

  const conservativeUsd = definiteCashUsd + ambigMinUsd;
  const accruedConservativeAsOf = (ts) => {
    let sum = 0;
    for (const ev of eventCashSeries) if (ev.ts <= ts) sum += ev.conservativeDeltaUsd;
    return sum;
  };
  return {
    verified: true, reason: null,
    exactDupesDeduped, intervalSwitches,
    definiteCount, ambiguousCount, ambiguousStopCount, ambiguousTpCount, ambiguousBoundaryCount,
    fundIncludeUsd: definiteCashUsd + ambigIncludeUsd,
    fundExcludeUsd: definiteCashUsd,
    conservativeUsd,
    optimisticUsd: definiteCashUsd + ambigMaxUsd,
    eventCashSeries,
    accruedConservativeAsOf,
  };
}

/**
 * Exact fixed-quantity position simulator (LONG or SHORT) with:
 * - Off-grid partial first bar guard (requires explicit observed ticks else BLOCKED_PARTIAL_FIRST_BAR_UNOBSERVED).
 * - Intrabar SL AND intrabar TP settlement ambiguity passed into funding verifier.
 * - Actual entry & exit fees on real fill notionals.
 * - Exact MTM marks carrying REAL accrued fixed-qty funding cash + actual entry fee + est. exit fee at mark!
 */
export function simulateExactPositionR6b(execInfo, m1Get, settlements, opts = {}) {
  const {
    activationCutoffMs = CUTOFF_MS,
    maxEvalTsMs = Infinity,
    slotNotionalUsd = 50,
    side = 1, // +1 LONG, -1 SHORT
    maxHoldMin = 2880,
    slFrac = 0.15,
    tpFrac = null,
    entryFeeFrac = 0.002,
    exitFeeFrac = 0.002,
    slOvershootFrac = 0.02,
    partialFirstBarTicks = null,
    buildMarks = true,
  } = opts;

  const execTs = execInfo.fillTs ?? execInfo.execTs;
  if (!(execTs >= activationCutoffMs)) return { status: 'REJECT_PRE_CUTOFF' };
  if (execInfo.requiresTickFirstBar && !Array.isArray(partialFirstBarTicks)) {
    return { status: 'BLOCKED_PARTIAL_FIRST_BAR_UNOBSERVED' };
  }
  const firstFullTs = execInfo.requiresTickFirstBar ? execInfo.nextFull1mOpenTs : execTs;
  const eBar = execInfo.entryPx != null ? null : m1Get(firstFullTs);
  const entryPx = execInfo.entryPx != null ? execInfo.entryPx : eBar?.o;
  if (!(entryPx > 0)) return { status: 'CENSORED_NO_ENTRY_1M' };

  const qty = slotNotionalUsd / entryPx;
  const stopPx = side === 1 ? entryPx * (1 - slFrac) : entryPx * (1 + slFrac);
  const tpPx = tpFrac == null ? null : (side === 1 ? entryPx * (1 + tpFrac) : entryPx * (1 - tpFrac));

  let exitReason = 'TIME', rawExitPx = entryPx, slRefPx = null, exitTs = firstFullTs + maxHoldMin * M1;
  let exitBarOpenTs = null, isIntrabarStop = false, isIntrabarTp = false, holdMin = maxHoldMin;

  // Check explicit observed partial-first-bar ticks strictly AFTER execTs and < firstFullTs
  if (execInfo.requiresTickFirstBar) {
    const ticks = [...partialFirstBarTicks].filter((tk) => tk.ts >= execTs && tk.ts < firstFullTs).sort((a, b) => a.ts - b.ts);
    if (!ticks.length) return { status: 'BLOCKED_PARTIAL_FIRST_BAR_EMPTY_TICKS' };
    for (const tk of ticks) {
      const hitSl = side === 1 ? tk.px <= stopPx : tk.px >= stopPx;
      const hitTp = tpPx != null && (side === 1 ? tk.px >= tpPx : tk.px <= tpPx);
      if (hitSl) {
        slRefPx = tk.px; rawExitPx = side === 1 ? tk.px * (1 - slOvershootFrac) : tk.px * (1 + slOvershootFrac);
        exitReason = 'SL_PARTIAL_TICK'; exitTs = tk.ts; exitBarOpenTs = Math.floor(tk.ts / M1) * M1; isIntrabarStop = true; holdMin = 0; break;
      }
      if (hitTp) {
        rawExitPx = tpPx; exitReason = 'TP_PARTIAL_TICK'; exitTs = tk.ts; exitBarOpenTs = Math.floor(tk.ts / M1) * M1; isIntrabarTp = true; holdMin = 0; break;
      }
    }
  }

  const rawMarks = [];
  if (exitReason === 'TIME') {
    let winAdv = side === 1 ? Infinity : -Infinity;
    for (let m = 0; m < maxHoldMin; m++) {
      const mts = firstFullTs + m * M1;
      if (mts >= maxEvalTsMs) return { status: 'CENSORED_WINDOW_END' };
      const b = m1Get(mts);
      if (!b || !(b.o > 0 && b.c > 0)) return { status: 'CENSORED_GAP_1M' };
      const gapSl = side === 1 ? b.o <= stopPx : b.o >= stopPx;
      const barSl = side === 1 ? b.l <= stopPx : b.h >= stopPx;
      const gapTp = tpPx != null && (side === 1 ? b.o >= tpPx : b.o <= tpPx);
      const barTp = tpPx != null && (side === 1 ? b.h >= tpPx : b.l <= tpPx);
      if (gapSl) {
        slRefPx = b.o; rawExitPx = side === 1 ? b.o * (1 - slOvershootFrac) : b.o * (1 + slOvershootFrac);
        exitReason = 'SL_GAP'; exitTs = mts; exitBarOpenTs = mts; isIntrabarStop = false; holdMin = m; break;
      }
      if (barSl) {
        slRefPx = stopPx; rawExitPx = side === 1 ? stopPx * (1 - slOvershootFrac) : stopPx * (1 + slOvershootFrac);
        exitReason = 'SL'; exitTs = mts + M1; exitBarOpenTs = mts; isIntrabarStop = true; holdMin = m + 1; break;
      }
      if (gapTp) {
        rawExitPx = tpPx; exitReason = 'TP_GAP'; exitTs = mts; exitBarOpenTs = mts; isIntrabarTp = false; holdMin = m; break;
      }
      if (barTp) {
        rawExitPx = tpPx; exitReason = 'TP'; exitTs = mts + M1; exitBarOpenTs = mts; isIntrabarTp = true; holdMin = m + 1; break;
      }
      winAdv = side === 1 ? Math.min(winAdv, b.l) : Math.max(winAdv, b.h);
      const endTs = mts + M1;
      if (buildMarks && (endTs % M15 === 0 || m === maxHoldMin - 1)) {
        rawMarks.push({ ts: endTs, advPx: winAdv, clsPx: b.c });
        winAdv = side === 1 ? Infinity : -Infinity;
      }
      if (m === maxHoldMin - 1) { rawExitPx = b.c; exitReason = 'TIME'; exitTs = endTs; holdMin = maxHoldMin; }
    }
  }

  const fchk = verifyExactFixedQtyFundingR6b(settlements, {
    execTs, exitTs, qty, entryPx, side, exitBarOpenTs, isIntrabarStop, isIntrabarTp,
  });
  if (!fchk.verified) return { status: fchk.reason };

  const actualEntryFeeUsd = qty * entryPx * entryFeeFrac;
  const actualExitFeeUsd = qty * rawExitPx * exitFeeFrac;
  const totalFeeUsd = actualEntryFeeUsd + actualExitFeeUsd;
  const grossPriceUsd = side * qty * (rawExitPx - entryPx);
  const slSlipUsd = slRefPx != null ? side * qty * (rawExitPx - slRefPx) : 0;
  const dirNetUsd = grossPriceUsd - totalFeeUsd;
  const netConservativeUsd = dirNetUsd + fchk.conservativeUsd;

  // Attach REAL accrued fixed-qty funding + actual entry fee + est. mark exit fee to EVERY MTM mark!
  const mtmMarks = buildMarks ? rawMarks.map((m) => ({
    ts: m.ts,
    advPx: m.advPx,
    clsPx: m.clsPx,
    accruedFundUsd: fchk.accruedConservativeAsOf(m.ts),
    actualEntryFeeUsd,
    estAdvExitFeeUsd: qty * m.advPx * exitFeeFrac,
    estClsExitFeeUsd: qty * m.clsPx * exitFeeFrac,
  })) : [];

  return {
    status: 'EXECUTED',
    side, entryTs: execTs, exitTs, holdMin, exitReason, entryPx, exitPx: rawExitPx, qty, slotNotionalUsd,
    actualEntryFeeUsd, actualExitFeeUsd, totalFeeUsd,
    grossPriceUsd, slSlipUsd,
    fundingConservativeUsd: fchk.conservativeUsd,
    fundingIncludeUsd: fchk.fundIncludeUsd,
    fundingExcludeUsd: fchk.fundExcludeUsd,
    dirNetUsd,
    netUsd: netConservativeUsd,
    dirNetPct: (dirNetUsd / slotNotionalUsd) * 100,
    netPct: (netConservativeUsd / slotNotionalUsd) * 100,
    ambiguousCount: fchk.ambiguousCount,
    intervalSwitches: fchk.intervalSwitches,
    exactDupesDeduped: fchk.exactDupesDeduped,
    mtmMarks,
  };
}

/**
 * Fix 2b: Self-contained Portfolio Simulator with EXACT accrued funding, actual entry fee,
 * and estimated mark exit fee inside the synchronized 15m permanent 15% adverse-low MTM kill!
 */
export function simulatePortfolioR6b(trades, {
  startEquityUsd = 1000,
  slotFrac = 0.05,
  maxConc = 20,
  killDDPct = 15.0,
  useKill = true,
} = {}) {
  const exec = trades.filter((t) => t && t.status === 'EXECUTED')
    .sort((a, b) => (a.entryTs - b.entryTs) || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0));

  let realizedEq = startEquityUsd;
  let peakCloseMtm = startEquityUsd;
  let maxMtmDdPct = 0;
  let killed = false, killedAtTs = null, killedReason = null;
  let cumGrossPriceUsd = 0, cumActualFeesUsd = 0, cumActualFundUsd = 0;
  let skippedOpenPos = 0, skippedConc = 0, skippedGross = 0, skippedKilled = 0;
  const open = [];
  const taken = [];

  const closePos = (p) => {
    const tr = p.tr;
    realizedEq += tr.netUsd;
    cumGrossPriceUsd += tr.grossPriceUsd;
    cumActualFeesUsd += tr.totalFeeUsd;
    cumActualFundUsd += tr.fundingConservativeUsd;
  };

  const evalMtmAt = (ts) => {
    let advFloat = 0, clsFloat = 0;
    for (const p of open) {
      const tr = p.tr;
      const mk = tr.mtmMarks || [];
      while (p.mIdx + 1 < mk.length && mk[p.mIdx + 1].ts <= ts) p.mIdx++;
      const cur = mk.length && mk[p.mIdx].ts <= ts ? mk[p.mIdx] : null;
      const advPx = cur ? cur.advPx : tr.entryPx;
      const clsPx = cur ? cur.clsPx : tr.entryPx;
      const accFund = cur ? cur.accruedFundUsd : 0;
      const entryFee = cur ? cur.actualEntryFeeUsd : tr.actualEntryFeeUsd;
      const advExitFee = cur ? cur.estAdvExitFeeUsd : tr.actualEntryFeeUsd;
      const clsExitFee = cur ? cur.estClsExitFeeUsd : tr.actualEntryFeeUsd;
      advFloat += tr.side * tr.qty * (advPx - tr.entryPx) + accFund - entryFee - advExitFee;
      clsFloat += tr.side * tr.qty * (clsPx - tr.entryPx) + accFund - entryFee - clsExitFee;
    }
    const advEq = realizedEq + advFloat;
    const clsEq = realizedEq + clsFloat;
    if (clsEq > peakCloseMtm) peakCloseMtm = clsEq;
    const ddPeak = peakCloseMtm > 0 ? ((peakCloseMtm - advEq) / peakCloseMtm) * 100 : 0;
    if (ddPeak > maxMtmDdPct) maxMtmDdPct = ddPeak;
    if (useKill && !killed) {
      if (advEq <= startEquityUsd * (1 - killDDPct / 100)) { killed = true; killedAtTs = ts; killedReason = 'MTM_INIT_15'; }
      else if (ddPeak >= killDDPct) { killed = true; killedAtTs = ts; killedReason = 'MTM_PEAK_15'; }
    }
  };

  let curMarkTs = exec.length ? (Math.floor(exec[0].entryTs / M15) + 1) * M15 : 0;
  for (const tr of exec) {
    while (open.length && curMarkTs <= tr.entryTs) {
      open.sort((a, b) => a.tr.exitTs - b.tr.exitTs);
      while (open.length && open[0].tr.exitTs <= curMarkTs) closePos(open.shift());
      if (open.length) evalMtmAt(curMarkTs);
      curMarkTs += M15;
    }
    open.sort((a, b) => a.tr.exitTs - b.tr.exitTs);
    while (open.length && open[0].tr.exitTs <= tr.entryTs) closePos(open.shift());
    if (open.length) evalMtmAt(tr.entryTs);
    if (killed) { skippedKilled++; continue; }
    if (open.some((p) => p.tr.sym === tr.sym)) { skippedOpenPos++; continue; }
    if (open.length >= maxConc) { skippedConc++; continue; }
    const grossOpen = open.reduce((s, p) => s + p.tr.slotNotionalUsd, 0);
    if (grossOpen + tr.slotNotionalUsd > startEquityUsd * 1.0 + 1e-6) { skippedGross++; continue; }
    open.push({ tr, mIdx: 0 });
    taken.push(tr);
  }
  while (open.length) {
    open.sort((a, b) => a.tr.exitTs - b.tr.exitTs);
    const nextExit = open[0].tr.exitTs;
    while (curMarkTs < nextExit) { evalMtmAt(curMarkTs); curMarkTs += M15; }
    while (open.length && open[0].tr.exitTs <= nextExit) closePos(open.shift());
    if (open.length) evalMtmAt(nextExit);
  }

  const recon = startEquityUsd + cumGrossPriceUsd - cumActualFeesUsd + cumActualFundUsd;
  return {
    n: taken.length,
    uniqueCoins: new Set(taken.map((t) => t.sym)).size,
    finalEq: r2(realizedEq),
    dirEq: r2(startEquityUsd + cumGrossPriceUsd - cumActualFeesUsd),
    cumGrossPriceUsd: r2(cumGrossPriceUsd),
    cumActualFeesUsd: r2(cumActualFeesUsd),
    cumActualFundUsd: r2(cumActualFundUsd),
    maxMtmDdPct: r2(maxMtmDdPct),
    killed, killedReason, killedAtTs,
    skippedOpenPos, skippedConc, skippedGross, skippedKilled,
    accountingErrUsd: Math.abs(realizedEq - recon),
    taken,
  };
}

/**
 * Fix 5 & 6: Hardened Streaming Continuous-Accumulator + Decoupled Signal Episode vs Authoritative Position State!
 * - Rejects duplicate / out-of-order timestamps (zero state mutation).
 * - Non-contiguous 15m gaps HARD-RESET `evScore = 0`, `prevTakerImb = null`, `inactiveStreak = 0`.
 * - Missing / stale / wrong-venue per-field receipts HARD-RESET `evScore = 0`, `prevTakerImb = null`, `inactiveStreak = 0`!
 * - Bounded ring buffer (`maxRing = 64`), zero unbounded memory growth.
 * - Separates SignalEpisodeState from AuthoritativePositionState (`isPositionOpen(sym, readyTs)`):
 *   a 12h signal reset CANNOT open a duplicate trade while a 48h position is still open!
 */
export function createHardenedAccumAndEpisodeController({
  venue = 'BINANCE_USDM',
  sym,
  decay = 0.75,
  wBid = 0.40,
  wDemand = 0.35,
  wOi = 0.25,
  fireThreshold = 1.50,
  resetThreshold = 0.50,
  minCooldownMs = 12 * HOUR,
  resetBarsRequired = 4,
  maxFieldLatencyMs = 15_000,
  maxOiLatencyMs = 120_000,
  clockSkewMs = 2_000,
  maxRing = 64,
} = {}) {
  let prevCloseTsMs = null;
  let evScore = 0;
  let prevTakerImb = null;
  let sigState = 'IDLE'; // IDLE | ACTIVE_FIRST | ACTIVE_CONT
  let episodeId = 0;
  let activeFirstTs = null;
  let inactiveStreak = 0;
  const ring = [];
  const pushRing = (e) => { ring.push(e); if (ring.length > maxRing) ring.shift(); return e; };

  const hardResetFeatures = () => { evScore = 0; prevTakerImb = null; inactiveStreak = 0; };
  const checkFieldReceipt = (evTs, rxTs, maxLat) => (
    Number.isFinite(evTs) && Number.isFinite(rxTs) &&
    evTs <= rxTs + clockSkewMs && rxTs - evTs <= maxLat
  );

  return {
    step(inp, { isPositionOpenFn = () => false, orderQty = 0, observedAskQuote = null } = {}) {
      const { decisionCloseTsMs, b, qv24, p1, oiNow, oiPrev15, bookWindow15, barVenue = venue } = inp;
      if (!Number.isFinite(decisionCloseTsMs) || decisionCloseTsMs % M15 !== 0) {
        return pushRing({ action: 'REJECT_BAD_BAR_GRID', decisionCloseTsMs });
      }
      if (prevCloseTsMs !== null && decisionCloseTsMs <= prevCloseTsMs) {
        return pushRing({ action: 'REJECT_DUPLICATE_OR_OUT_OF_ORDER', decisionCloseTsMs, prevCloseTsMs });
      }
      let gapReset = false;
      if (prevCloseTsMs !== null && decisionCloseTsMs > prevCloseTsMs + M15) {
        hardResetFeatures();
        gapReset = true;
      }
      prevCloseTsMs = decisionCloseTsMs;

      // Venue & per-field receipt freshness checks
      if (barVenue !== venue || !b || b.cnt !== 15 || !(qv24 >= 5e6) || !(p1 > 0 && b.v > 0) ||
          !checkFieldReceipt(decisionCloseTsMs, b.receiptWallMs, maxFieldLatencyMs)) {
        hardResetFeatures();
        return pushRing({ action: gapReset ? 'GAP_AND_MISSING_HARD_RESET' : 'MISSING_OR_STALE_HARD_RESET', reason: 'BAR_INVALID_OR_STALE', decisionCloseTsMs });
      }
      if (!oiNow || !oiPrev15 || oiNow.venue !== venue || oiPrev15.venue !== venue ||
          !(oiNow.oiBase > 0 && oiPrev15.oiBase > 0) ||
          !checkFieldReceipt(oiNow.eventTsMs, oiNow.receiptWallMs, maxOiLatencyMs) ||
          !checkFieldReceipt(oiPrev15.eventTsMs, oiPrev15.receiptWallMs, maxOiLatencyMs)) {
        hardResetFeatures();
        return pushRing({ action: gapReset ? 'GAP_AND_MISSING_HARD_RESET' : 'MISSING_OR_STALE_HARD_RESET', reason: 'OI_INVALID_OR_STALE', decisionCloseTsMs });
      }
      const seenBk = new Set();
      let validCnt = 0, cushionCnt = 0;
      let maxReceipt = Math.max(b.receiptWallMs, oiNow.receiptWallMs, oiPrev15.receiptWallMs);
      for (const bk of bookWindow15 || []) {
        if (!bk || bk.venue !== venue || bk.bookSynced !== true || bk.band02Complete !== true || bk.band1Complete !== true) continue;
        if (!Number.isFinite(bk.minCloseTsMs) || bk.minCloseTsMs >= decisionCloseTsMs + 1 || bk.minCloseTsMs < decisionCloseTsMs - 14 * M1) continue;
        if (seenBk.has(bk.minCloseTsMs)) continue;
        if (!checkFieldReceipt(bk.minCloseTsMs, bk.receiptWallMs, maxFieldLatencyMs)) continue;
        seenBk.add(bk.minCloseTsMs);
        validCnt++;
        if (bk.receiptWallMs > maxReceipt) maxReceipt = bk.receiptWallMs;
        if (bk.obi02 >= 0.05 && bk.obi1 >= 0.05) cushionCnt++;
      }
      if (validCnt < 14) {
        hardResetFeatures();
        return pushRing({ action: gapReset ? 'GAP_AND_MISSING_HARD_RESET' : 'MISSING_OR_STALE_HARD_RESET', reason: 'BOOK_INCOMPLETE_OR_STALE', validCnt, decisionCloseTsMs });
      }

      const takerImb = ((2 * b.tbv - b.v) / b.v) * 100;
      const ret1h = ((b.c - p1) / p1) * 100;
      const ret15m = ((b.c - b.o) / b.o) * 100;
      const inCoil = Math.abs(ret15m) <= 1.2 && Math.abs(ret1h) <= 2.5;
      if (!inCoil) {
        evScore = 0; prevTakerImb = takerImb;
      } else {
        const bidPersist = clamp((cushionCnt / validCnt - 0.50) / 0.50, -1, 1);
        const demandShift = prevTakerImb == null ? 0 : clamp((takerImb - prevTakerImb) / 20, -1, 1);
        const oiBuild = clamp((((oiNow.oiBase - oiPrev15.oiBase) / oiPrev15.oiBase) * 100) / 1.0, -1, 1);
        prevTakerImb = takerImb;
        evScore = clamp(decay * evScore + wBid * bidPersist + wDemand * demandShift + wOi * oiBuild, 0, 3.0);
        const activeNow = sigState === 'IDLE' ? (evScore >= fireThreshold && demandShift > 0) : (evScore >= resetThreshold);

        if (sigState === 'IDLE' && activeNow) {
          episodeId++;
          sigState = 'ACTIVE_FIRST';
          activeFirstTs = decisionCloseTsMs;
          inactiveStreak = 0;
          const exec = resolveExecutableEntryR6b(decisionCloseTsMs, maxReceipt, { venue, orderQty, observedAskQuote });
          const posOpen = isPositionOpenFn(sym, exec.readyTs);
          return pushRing({
            action: posOpen ? 'SIGNAL_EPISODE_FIRED_BUT_BLOCKED_OPEN_POS' : 'ENTER_FIRST_EPISODE',
            tradeAllowed: !posOpen,
            episodeId, sigState, gapReset, evScore: r3(evScore), ...exec,
          });
        }
        if (sigState !== 'IDLE' && activeNow) {
          sigState = 'ACTIVE_CONT'; inactiveStreak = 0;
          return pushRing({ action: 'CONTINUATION_TELEMETRY_ONLY', tradeAllowed: false, episodeId, sigState, evScore: r3(evScore) });
        }
      }
      // Valid closed inactive bar
      if (sigState !== 'IDLE') {
        inactiveStreak++;
        const cdDone = decisionCloseTsMs - activeFirstTs >= minCooldownMs;
        if (inactiveStreak >= resetBarsRequired && cdDone) {
          const closedEp = episodeId;
          sigState = 'IDLE'; activeFirstTs = null; inactiveStreak = 0;
          return pushRing({ action: 'SIGNAL_EPISODE_RESET_TO_IDLE', closedEp, sigState, posStillOpen: isPositionOpenFn(sym, decisionCloseTsMs), evScore: r3(evScore) });
        }
        return pushRing({ action: 'AWAITING_RESET', episodeId, sigState, inactiveStreak, cdDone, evScore: r3(evScore) });
      }
      return pushRing({ action: gapReset ? 'NO_SIGNAL_AFTER_GAP_RESET' : 'NO_SIGNAL_IDLE', sigState, evScore: r3(evScore) });
    },
    getState: () => ({ prevCloseTsMs, evScore: r3(evScore), prevTakerImb, sigState, episodeId, inactiveStreak, ringSize: ring.length }),
  };
}

/**
 * Pure 2x2 Factorial & Paired Per-Episode Evaluator:
 *   Y00 = orig signal + orig trigger
 *   Y10 = new signal  + orig trigger  (isolates signal quality!)
 *   Y01 = orig signal + new trigger   (isolates trigger timing!)
 *   Y11 = new signal  + new trigger   (joint + interaction!)
 * Expects matched array `episodes` with per-cell outcomes { dirNetPct, netPct, execTs, predScore, yOpp } (null if skipped).
 */
export function evaluateFactorial2x2R6b(episodes) {
  const cellStats = (key) => {
    const scores = [], ys = [], dirs = [], nets = [];
    for (const ep of episodes) {
      const c = ep[key];
      if (!c) continue;
      if (Number.isFinite(c.predScore) && (c.yOpp === 0 || c.yOpp === 1)) { scores.push(c.predScore); ys.push(c.yOpp); }
      if (Number.isFinite(c.dirNetPct)) dirs.push(c.dirNetPct);
      if (Number.isFinite(c.netPct)) nets.push(c.netPct);
    }
    const cal = scores.length ? calibrationStats(scores, ys) : null;
    return {
      n: dirs.length,
      avgDirNetPct: dirs.length ? r3(mean(dirs)) : null,
      avgNetPct: nets.length ? r3(mean(nets)) : null,
      exBest5DirPct: dirs.length >= 20 ? removeTop5PctMean(dirs.map((v) => ({ v })), (x) => x.v) : null,
      predQuality: cal ? { auc: cal.auc, brier: cal.brier, baseRate: cal.baseRate } : null,
    };
  };
  const Y00 = cellStats('c00'), Y10 = cellStats('c10'), Y01 = cellStats('c01'), Y11 = cellStats('c11');
  const pairedDelta = (kA, kB, fn) => {
    const d = [];
    for (const ep of episodes) {
      if (ep[kA] && ep[kB]) {
        const va = fn(ep[kA]), vb = fn(ep[kB]);
        if (Number.isFinite(va) && Number.isFinite(vb)) d.push(va - vb);
      }
    }
    if (!d.length) return { nPairs: 0, meanDelta: null, wins: 0 };
    return { nPairs: d.length, meanDelta: r3(mean(d)), wins: d.filter((x) => x > 0).length };
  };
  return {
    cells: { Y00, Y10, Y01, Y11 },
    decomposition: {
      signalEffect_Y10_minus_Y00: pairedDelta('c10', 'c00', (c) => c.dirNetPct),
      timingEffect_Y01_minus_Y00: pairedDelta('c01', 'c00', (c) => c.dirNetPct),
      jointEffect_Y11_minus_Y00: pairedDelta('c11', 'c00', (c) => c.dirNetPct),
      leadMin_Y01_vs_Y00: pairedDelta('c00', 'c01', (c) => c.execTs / M1), // positive = Y01 earlier!
      interaction_dirPct: (Y11.avgDirNetPct != null && Y10.avgDirNetPct != null && Y01.avgDirNetPct != null && Y00.avgDirNetPct != null)
        ? r3(Y11.avgDirNetPct - Y10.avgDirNetPct - Y01.avgDirNetPct + Y00.avgDirNetPct) : null,
    },
    trialLedger: R6B_TRIAL_LEDGER,
  };
}
