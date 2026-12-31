/**
 * forward_evaluator.mjs — Pure Offline Forward-Evidence Evaluator for Long Trigger Lab R5
 *
 * STATUS: INACTIVE_BLOCKED_NO_APPROVED_COLLECTOR
 * - ZERO network calls, ZERO file writes, ZERO live tape reads, ZERO edits to prior labs.
 * - Accepts ONLY admissible future observations strictly >= activationCutoffMs
 *   (default >= 2026-12-29T12:28:00Z exclusive).
 * - Fails closed on: pre-cutoff, future clock skew, late arrival, partial band coverage,
 *   unsynced/stale book, incomplete bar/OI/funding settlement, missing/mismatched units,
 *   exact duplicates, conflicting duplicates, equity/excluded symbols.
 * - Reproduces frozen R4 H3 E1 (M3_BOOK_ABSORP_PERSIST + C3_NO_BOOK_PRICE_OI_ONLY) and
 *   frozen R3 M2B E1 (M2B_PRICE_OI_ABSORP_BREAK) equations verbatim.
 * - Hard-blocks passive limit queue claims (PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA).
 */
import {
  M1, M15, HOUR, DAY, CUTOFF_MS,
  r2, r3, r4, pct, mean,
  isExcludedLongSym,
  simulateLongPortfolio1x, dayBlockCiAndAdj, removeTop5PctMean,
} from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

export { M1, M15, HOUR, DAY, CUTOFF_MS };

export const SCHEMA_ID = 'long_r5_forward_tape_v1';
export const M5 = 5 * M1;
export const DEDUP_MS = 12 * HOUR;
export const E1_CFG = { maxHoldMin: 2880, slFrac: 0.15, tpFrac: null };
export const R5_CUMULATIVE_TRIALS = { long: 511, global: 615 };
export const PASSIVE_BLOCK_TAG = 'PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA';

export const DEFAULT_MAX_LATENCY_MS = {
  KLINE_1M: 15_000,
  BOOK_BAND_1M: 15_000,
  MARK_1M: 15_000,
  INDEX_1M: 15_000,
  PREM_1M: 15_000,
  OI_5M: 120_000,
  FUNDING_SETTLE: 600_000,
};

const REQUIRED_UNITS = {
  KLINE_1M: { price: 'USDT', baseVol: 'BASE_TOKEN', quoteVol: 'USDT', takerBuyBase: 'BASE_TOKEN', takerBuyQuote: 'USDT' },
  BOOK_BAND_1M: { price: 'USDT', depthUsd: 'USDT', obi: 'UNITLESS_RATIO_-1_TO_1', coveredBps: 'BPS_FROM_MID' },
  OI_5M: { oiBase: 'BASE_TOKEN', oiQuoteUsd: 'USDT' },
  MARK_1M: { price: 'USDT' },
  INDEX_1M: { price: 'USDT' },
  PREM_1M: { rate: 'FRACTION_RATE' },
  FUNDING_SETTLE: { fundingRate: 'FRACTION_PER_INTERVAL', markPrice: 'USDT', fundingIntervalHours: 'HOURS' },
};

const relDiff = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(a), Math.abs(b));

/** Next actual executable full 1m open strictly >= max(decisionCloseTsMs, maxFieldReceiptWallMs). */
export function computeAdmissibleExecTs(decisionCloseTsMs, maxFieldReceiptWallMs) {
  if (!Number.isFinite(decisionCloseTsMs) || !Number.isFinite(maxFieldReceiptWallMs)) {
    throw new Error('INVALID_TS_FOR_EXEC');
  }
  return Math.ceil(Math.max(decisionCloseTsMs, maxFieldReceiptWallMs) / M1) * M1;
}

function checkUnits(rec, expected) {
  if (!rec.units || typeof rec.units !== 'object') return 'REJECT_MISSING_UNITS';
  for (const [k, v] of Object.entries(expected)) {
    if (rec.units[k] !== v) return `REJECT_UNIT_MISMATCH_${k}`;
  }
  return null;
}

/**
 * Pure per-record admission validator & dedupe/conflict guard.
 * Returns { admitted: boolean, reason: string|null, dedupeKey: string|null }.
 */
export function admitForwardRecord(rec, opts = {}, seenMap = new Map()) {
  const {
    activationCutoffMs = CUTOFF_MS,
    allowBtcReference = true,
    maxLatencyMs = DEFAULT_MAX_LATENCY_MS,
    clockSkewMs = 2000,
    maxBookStaleMs = 60_000,
  } = opts;

  if (!rec || typeof rec !== 'object') return { admitted: false, reason: 'REJECT_MALFORMED', dedupeKey: null };
  if (rec.schemaId !== SCHEMA_ID) return { admitted: false, reason: 'REJECT_SCHEMA_ID', dedupeKey: null };
  if (rec.venue !== 'BINANCE_USDM') return { admitted: false, reason: 'REJECT_VENUE', dedupeKey: null };
  const sym = rec.canonicalSymbol;
  if (!sym || !rec.nativeSymbol) return { admitted: false, reason: 'REJECT_MISSING_SYMBOL', dedupeKey: null };
  if (rec.isEquityLinked === true) return { admitted: false, reason: 'REJECT_EQUITY_LINKED', dedupeKey: null };
  if (!(sym === 'BTCUSDT' && allowBtcReference) && isExcludedLongSym(sym)) {
    return { admitted: false, reason: 'REJECT_EXCLUDED_SYMBOL', dedupeKey: null };
  }

  const rt = rec.recordType;
  if (!REQUIRED_UNITS[rt]) return { admitted: false, reason: 'REJECT_UNKNOWN_RECORD_TYPE', dedupeKey: null };
  const unitErr = checkUnits(rec, REQUIRED_UNITS[rt]);
  if (unitErr) return { admitted: false, reason: unitErr, dedupeKey: null };

  const evTs = Number(rec.eventTsMs);
  const rxTs = Number(rec.receiptWallMs);
  if (!Number.isFinite(evTs) || !Number.isFinite(rxTs)) {
    return { admitted: false, reason: 'REJECT_MISSING_TIMESTAMPS', dedupeKey: null };
  }
  if (evTs < activationCutoffMs) return { admitted: false, reason: 'REJECT_PRE_CUTOFF', dedupeKey: null };
  if (evTs > rxTs + clockSkewMs) return { admitted: false, reason: 'REJECT_FUTURE_EVENT_CLOCK_SKEW', dedupeKey: null };
  const maxLat = maxLatencyMs[rt] ?? 15_000;
  if (rxTs - evTs > maxLat) return { admitted: false, reason: 'REJECT_LATE_ARRIVAL', dedupeKey: null };

  // Record-specific completeness / units / freshness checks
  let bucketTs = Math.round(evTs / M1) * M1;
  let fingerprint = null;
  if (rt === 'KLINE_1M') {
    const { barOpenTsMs: bo, barCloseTsMs: bc, o, h, l, c, baseVol, quoteVol, tradeCount, takerBuyBase, takerBuyQuote, isClosed } = rec;
    if (isClosed !== true || bc !== bo + M1 || bc > rxTs || evTs !== bc) {
      return { admitted: false, reason: 'REJECT_INCOMPLETE_BAR', dedupeKey: null };
    }
    if (![o, h, l, c, baseVol, quoteVol, tradeCount, takerBuyBase, takerBuyQuote].every(Number.isFinite) ||
        !(o > 0 && h >= l && l > 0 && c > 0 && baseVol >= 0 && quoteVol >= 0 && takerBuyBase >= 0 && takerBuyBase <= baseVol + 1e-9 && takerBuyQuote >= 0 && takerBuyQuote <= quoteVol + 1e-6)) {
      return { admitted: false, reason: 'REJECT_INVALID_BAR_VALUES', dedupeKey: null };
    }
    bucketTs = bo;
    fingerprint = { kind: 'price', vals: [o, h, l, c, baseVol, quoteVol, takerBuyBase] };
  } else if (rt === 'BOOK_BAND_1M') {
    const {
      minOpenTsMs: mo, minCloseTsMs: mc, snapshotEventTsMs: st, refMidPx,
      bid02Usd, ask02Usd, bid1Usd, ask1Usd, obi02, obi1,
      maxBidCoveredBps, maxAskCoveredBps, band02Complete, band1Complete, bookSynced,
    } = rec;
    if (mc !== mo + M1 || mc > rxTs || evTs !== mc) {
      return { admitted: false, reason: 'REJECT_INCOMPLETE_BOOK_MINUTE', dedupeKey: null };
    }
    if (bookSynced !== true) return { admitted: false, reason: 'REJECT_UNSYNCED_BOOK', dedupeKey: null };
    if (band02Complete !== true || band1Complete !== true || !(maxBidCoveredBps >= 100 && maxAskCoveredBps >= 100)) {
      return { admitted: false, reason: 'REJECT_PARTIAL_BAND_COVERAGE', dedupeKey: null };
    }
    if (!Number.isFinite(st) || st > mc || mc - st > maxBookStaleMs) {
      return { admitted: false, reason: 'REJECT_STALE_BOOK', dedupeKey: null };
    }
    if (![refMidPx, bid02Usd, ask02Usd, bid1Usd, ask1Usd, obi02, obi1].every(Number.isFinite) ||
        !(refMidPx > 0 && bid02Usd + ask02Usd > 0 && bid1Usd + ask1Usd > 0 && Math.abs(obi02) <= 1.0001 && Math.abs(obi1) <= 1.0001)) {
      return { admitted: false, reason: 'REJECT_INVALID_BOOK_VALUES', dedupeKey: null };
    }
    bucketTs = mo;
    fingerprint = { kind: 'price', vals: [bid02Usd, ask02Usd, bid1Usd, ask1Usd, obi02, obi1] };
  } else if (rt === 'OI_5M') {
    const { bucketOpenTsMs: bo, bucketCloseTsMs: bc, oiBase, oiQuoteUsd, oiUnit } = rec;
    if (oiUnit !== 'BASE_TOKEN_AND_USDT') return { admitted: false, reason: 'REJECT_UNIT_MISMATCH_OI', dedupeKey: null };
    if (bc !== bo + M5 || bc > rxTs || evTs !== bc) return { admitted: false, reason: 'REJECT_INCOMPLETE_OI_BUCKET', dedupeKey: null };
    if (!Number.isFinite(oiBase) || !Number.isFinite(oiQuoteUsd) || !(oiBase > 0 && oiQuoteUsd > 0)) {
      return { admitted: false, reason: 'REJECT_INVALID_OI_VALUES', dedupeKey: null };
    }
    bucketTs = bc;
    fingerprint = { kind: 'price', vals: [oiBase, oiQuoteUsd] };
  } else if (rt === 'FUNDING_SETTLE') {
    const { fundingTimeMs: ft, fundingRate: fr, markPrice: mp, fundingIntervalHours: iv, isSettled } = rec;
    if (isSettled !== true || !Number.isFinite(ft) || ft > rxTs || evTs !== ft) {
      return { admitted: false, reason: 'REJECT_INCOMPLETE_SETTLEMENT', dedupeKey: null };
    }
    if (!Number.isFinite(fr) || !Number.isFinite(mp) || !(mp > 0) || !Number.isFinite(iv) || !(iv > 0)) {
      return { admitted: false, reason: 'REJECT_INVALID_FUNDING_VALUES', dedupeKey: null };
    }
    bucketTs = Math.round(ft / M1) * M1;
    fingerprint = { kind: 'rate', vals: [fr, mp, iv] };
  } else {
    // MARK_1M / INDEX_1M / PREM_1M
    if (rec.isClosed !== true || rec.barCloseTsMs !== rec.barOpenTsMs + M1 || rec.barCloseTsMs > rxTs || evTs !== rec.barCloseTsMs) {
      return { admitted: false, reason: 'REJECT_INCOMPLETE_BAR', dedupeKey: null };
    }
    if (![rec.o, rec.h, rec.l, rec.c].every(Number.isFinite)) {
      return { admitted: false, reason: 'REJECT_INVALID_REF_BAR', dedupeKey: null };
    }
    bucketTs = rec.barOpenTsMs;
    fingerprint = { kind: rt === 'PREM_1M' ? 'rate' : 'price', vals: [rec.c] };
  }

  const dedupeKey = `${rt}|${rec.venue}|${rec.nativeSymbol}|${bucketTs}`;
  if (seenMap.has(dedupeKey)) {
    const prev = seenMap.get(dedupeKey);
    const conflict = fingerprint.vals.some((v, i) => {
      const pv = prev.vals[i];
      return fingerprint.kind === 'rate' ? Math.abs(v - pv) > 1e-8 : relDiff(v, pv) > 1e-10;
    });
    return {
      admitted: false,
      reason: conflict ? 'REJECT_DUPLICATE_CONFLICT' : 'REJECT_DUPLICATE_EXACT',
      dedupeKey,
    };
  }
  seenMap.set(dedupeKey, fingerprint);
  return { admitted: true, reason: null, dedupeKey };
}

/** Strict forward funding verifier (supports dynamic 1h/4h/8h intervals; NO CUTOFF upper bound!). */
export function verifyForwardFundingLong(settlements, execTs, exitTs, defaultMaxGapMs = 10 * HOUR) {
  if (!settlements || !settlements.length) return { verified: false, reason: 'BLOCKED_UNVERIFIED_FUNDING_EMPTY', fundPct: 0, nSettle: 0 };
  const sorted = [...settlements].sort((a, b) => a.fundingTimeMs - b.fundingTimeMs);
  let prevIdx = -1;
  for (let i = 0; i < sorted.length; i++) if (sorted[i].fundingTimeMs <= execTs) prevIdx = i; else break;
  const firstIdx = prevIdx + 1;
  const prevTs = prevIdx >= 0 ? sorted[prevIdx].fundingTimeMs : -Infinity;
  const nextTs = firstIdx < sorted.length ? sorted[firstIdx].fundingTimeMs : Infinity;
  if (prevIdx < 0 && nextTs - execTs > defaultMaxGapMs) return { verified: false, reason: 'FUNDING_STARTED_LATE', fundPct: 0, nSettle: 0 };
  if (prevIdx >= 0 && execTs - prevTs > defaultMaxGapMs && nextTs - execTs > defaultMaxGapMs) {
    return { verified: false, reason: 'FUNDING_GAP_AT_ENTRY', fundPct: 0, nSettle: 0 };
  }
  let sumRate = 0, lastT = prevIdx >= 0 ? prevTs : execTs, nSettle = 0, i = firstIdx;
  while (i < sorted.length && sorted[i].fundingTimeMs <= exitTs) {
    const s = sorted[i];
    const gapLimit = Math.max(s.fundingIntervalHours * HOUR + 15 * M1, s.fundingIntervalHours * HOUR * 1.05);
    if (s.fundingTimeMs - lastT > Math.max(gapLimit, prevIdx < 0 && nSettle === 0 ? defaultMaxGapMs : 0)) {
      return { verified: false, reason: 'FUNDING_INTERNAL_GAP', fundPct: 0, nSettle: 0 };
    }
    sumRate += s.fundingRate;
    lastT = s.fundingTimeMs;
    nSettle++;
    i++;
  }
  if (exitTs - lastT > defaultMaxGapMs) {
    const afterTs = i < sorted.length ? sorted[i].fundingTimeMs : Infinity;
    if (!(afterTs - lastT <= defaultMaxGapMs)) return { verified: false, reason: 'FUNDING_ENDED_EARLY', fundPct: 0, nSettle: 0 };
  }
  return { verified: true, reason: null, fundPct: -sumRate * 100, nSettle };
}

/**
 * Forward contiguous 1m LONG simulator (NO historical upper cutoff; enforces >= activationCutoffMs).
 * Fixed quantity, gap-open SL first, intrabar SL strictly before TP, separate price/slip/fee/funding legs.
 */
export function simulateForwardLongContiguous1m(execTs, m1Get, settlements, opts = {}) {
  const {
    activationCutoffMs = CUTOFF_MS,
    maxEvalTsMs = Infinity,
    maxHoldMin = E1_CFG.maxHoldMin,
    slFrac = E1_CFG.slFrac,
    tpFrac = E1_CFG.tpFrac,
    rtFeePct = 0.40,
    slOvershootFrac = 0.02,
    buildMarks = true,
  } = opts;
  if (!(execTs >= activationCutoffMs)) return { status: 'REJECT_PRE_CUTOFF' };
  const eBar = m1Get(execTs);
  if (!eBar || !(eBar.o > 0 && eBar.c > 0)) return { status: 'CENSORED_NO_ENTRY_1M' };
  const entryPx = eBar.o;
  const stopPx = entryPx * (1 - slFrac);
  const tpPx = tpFrac != null ? entryPx * (1 + tpFrac) : null;

  let exitReason = 'TIME', rawExitPx = entryPx, slRefPx = null, exitTs = execTs + maxHoldMin * M1, holdMin = maxHoldMin;
  const markGrid = buildMarks ? [] : null;
  let winLow = Infinity, cumFundRate = 0, fPtr = 0;
  const sortedF = [...(settlements || [])].sort((a, b) => a.fundingTimeMs - b.fundingTimeMs);
  while (fPtr < sortedF.length && sortedF[fPtr].fundingTimeMs <= execTs) fPtr++;

  for (let m = 0; m < maxHoldMin; m++) {
    const mts = execTs + m * M1;
    if (mts >= maxEvalTsMs) return { status: 'CENSORED_WINDOW_END' };
    const b = m1Get(mts);
    if (!b || !(b.o > 0 && b.c > 0)) return { status: 'CENSORED_GAP_1M' };
    if (b.o <= stopPx) {
      slRefPx = b.o; rawExitPx = b.o * (1 - slOvershootFrac); exitReason = 'SL_GAP'; exitTs = mts; holdMin = m; break;
    }
    if (b.l <= stopPx) {
      slRefPx = stopPx; rawExitPx = stopPx * (1 - slOvershootFrac); exitReason = 'SL'; exitTs = mts + M1; holdMin = m + 1; break;
    }
    if (tpPx != null && b.o >= tpPx) {
      rawExitPx = tpPx; exitReason = 'TP_GAP'; exitTs = mts; holdMin = m; break;
    }
    if (tpPx != null && b.h >= tpPx) {
      rawExitPx = tpPx; exitReason = 'TP'; exitTs = mts + M1; holdMin = m + 1; break;
    }
    if (b.l < winLow) winLow = b.l;
    const endTs = mts + M1;
    while (fPtr < sortedF.length && sortedF[fPtr].fundingTimeMs <= endTs) { cumFundRate += sortedF[fPtr].fundingRate; fPtr++; }
    if (buildMarks && (endTs % M15 === 0 || m === maxHoldMin - 1)) {
      markGrid.push(endTs, winLow, b.c, -cumFundRate * 100);
      winLow = Infinity;
    }
    if (m === maxHoldMin - 1) { rawExitPx = b.c; exitReason = 'TIME'; exitTs = endTs; holdMin = maxHoldMin; }
  }
  const fchk = verifyForwardFundingLong(sortedF, execTs, exitTs);
  if (!fchk.verified) return { status: 'BLOCKED_UNVERIFIED_FUNDING', blockReason: fchk.reason };
  const priceRetPct = ((rawExitPx - entryPx) / entryPx) * 100;
  const slSlipPct = slRefPx != null ? ((rawExitPx - slRefPx) / entryPx) * 100 : 0;
  const priceNoSlipPct = priceRetPct - slSlipPct;
  const dirNetPct = priceRetPct - rtFeePct;
  return {
    status: 'EXECUTED',
    entryTs: execTs, exitTs, holdMin, exitReason, entryPx, exitPx: rawExitPx,
    priceNoSlipPct, slSlipPct, priceRetPct, feePct: -rtFeePct,
    fundingPct: fchk.fundPct, dirNetPct, netPct: dirNetPct + fchk.fundPct,
    nSettle: fchk.nSettle, mtmMarks: markGrid,
  };
}

/**
 * Exact frozen R4 H3 E1 evaluator on closed 15m bar index k (strictly matching run_long_lab_r4.mjs).
 * Requires complete 15m bar (cnt===15), qv24 >= $5M, OI_5M base at barClose-5m & barClose-20m,
 * and >=14/15 complete closed BOOK_BAND_1M minutes in [barClose-15m .. barClose-1m].
 */
export function evalFrozenR4H3AtBar({ bars15, k, qv24, oiMap, bookMap }) {
  const b = bars15[k];
  if (!b || b.cnt !== 15 || !(qv24 >= 5e6)) return { m3Fire: false, c3Fire: false, blocked: 'INELIGIBLE_BAR_OR_QV' };
  const decisionCloseTsMs = b.ts + M15;
  const p24 = bars15.find((x) => x.ts === b.ts - DAY)?.c;
  const p4 = bars15.find((x) => x.ts === b.ts - 4 * HOUR)?.c;
  const p1 = bars15.find((x) => x.ts === b.ts - HOUR)?.c;
  if (!(p24 > 0 && p4 > 0 && p1 > 0 && b.v > 0)) return { m3Fire: false, c3Fire: false, blocked: 'MISSING_LAG_BAR' };

  const ret1h = ((b.c - p1) / p1) * 100;
  const ret15m = ((b.c - b.o) / b.o) * 100;
  const takerImb15m = ((2 * b.tbv - b.v) / b.v) * 100;
  if (!(Math.abs(ret15m) <= 1.0 && Math.abs(ret1h) <= 2.5 && takerImb15m <= -5)) {
    return { m3Fire: false, c3Fire: false, blocked: null };
  }
  const oiNow = oiMap.get(decisionCloseTsMs - M5);
  const oiPrev15 = oiMap.get(decisionCloseTsMs - M15 - M5);
  if (!oiNow || !oiPrev15 || !(oiNow.oiBase > 0 && oiPrev15.oiBase > 0)) {
    return { m3Fire: false, c3Fire: false, blocked: 'BLOCKED_NO_OI' };
  }
  if (!(oiNow.oiBase >= oiPrev15.oiBase)) return { m3Fire: false, c3Fire: false, blocked: null };

  let maxReceipt = Math.max(b.maxReceiptWallMs || 0, oiNow.receiptWallMs || 0, oiPrev15.receiptWallMs || 0);
  // C3_NO_BOOK_PRICE_OI_ONLY fired!
  const c3Fire = true;

  // Exact 15 closed book1m minutes [decisionCloseTsMs - 15m .. decisionCloseTsMs - 1m]
  let validCnt = 0, persistCnt = 0;
  const ratios = [];
  for (let m = 15; m >= 1; m--) {
    const bk = bookMap.get(decisionCloseTsMs - m * M1);
    if (!bk || bk.bookSynced !== true || bk.band02Complete !== true || bk.band1Complete !== true) continue;
    validCnt++;
    if (bk.receiptWallMs > maxReceipt) maxReceipt = bk.receiptWallMs;
    if (bk.obi02 >= 0.10 && bk.obi1 >= 0.10) persistCnt++;
    if (bk.ask1Usd > 0) ratios.push(bk.bid1Usd / bk.ask1Usd);
  }
  if (validCnt < 14 || ratios.length < 6) {
    return { m3Fire: false, c3Fire, blocked: 'BLOCKED_NO_BOOK', decisionCloseTsMs, maxReceiptWallMs: maxReceipt, validBookMins: validCnt };
  }
  const first3 = mean(ratios.slice(0, 3));
  const last3 = mean(ratios.slice(-3));
  const m3Fire = persistCnt >= 12 && last3 > first3;
  return {
    m3Fire, c3Fire, blocked: null,
    decisionCloseTsMs, maxReceiptWallMs: maxReceipt,
    validBookMins: validCnt, persistCnt, first3Ratio: r4(first3), last3Ratio: r4(last3),
    execTs: computeAdmissibleExecTs(decisionCloseTsMs, maxReceipt),
  };
}

/**
 * Exact frozen R3 M2B E1 state machine evaluator on 15m series (matching run_long_lab_r3.mjs).
 * Evaluates full chronological sequence and returns fired decision records with admissible execTs.
 */
export function evalFrozenR3M2bSeries({ bars15, qv24At, oiMap, startIdx = 96 }) {
  const n = bars15.length;
  const pxMap = new Map();
  const ema16 = new Float64Array(n);
  const tr = new Float64Array(n);
  const bbW = new Float64Array(n).fill(NaN);
  const atrRatio4v24 = new Float64Array(n).fill(NaN);
  let sum20 = 0, sq20 = 0, trS16 = 0, trS96 = 0, qvS20 = 0;
  const fired = [];
  let setupUntil = -1, cdTs = -Infinity;

  const imb15 = (idx) => {
    const x = bars15[idx];
    return x && x.cnt >= 12 && x.v > 0 ? ((2 * x.tbv - x.v) / x.v) * 100 : null;
  };
  const imb4b = (idx) => {
    let v = 0, tb = 0, ok = 0;
    for (let i = Math.max(0, idx - 3); i <= idx; i++) {
      const x = bars15[i];
      if (x && x.cnt >= 12 && x.v > 0) { v += x.v; tb += x.tbv; ok++; }
    }
    return ok >= 3 && v > 0 ? ((2 * tb - v) / v) * 100 : null;
  };
  const pctRank7d = (idx) => {
    const v = bbW[idx]; if (!Number.isFinite(v)) return null;
    const st = Math.max(0, idx - 671);
    let cnt = 0, le = 0;
    for (let i = st; i <= idx; i++) if (Number.isFinite(bbW[i])) { cnt++; if (bbW[i] <= v) le++; }
    return cnt >= 96 ? le / cnt : null;
  };

  for (let k = 0; k < n; k++) {
    const b = bars15[k];
    pxMap.set(b.ts, b.c);
    qvS20 += b.qv; if (k >= 20) qvS20 -= bars15[k - 20].qv;
    ema16[k] = k === 0 ? b.c : b.c * (2 / 17) + ema16[k - 1] * (15 / 17);
    tr[k] = k === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars15[k - 1].c), Math.abs(b.l - bars15[k - 1].c));
    sum20 += b.c; sq20 += b.c * b.c;
    if (k >= 20) { sum20 -= bars15[k - 20].c; sq20 -= bars15[k - 20].c * bars15[k - 20].c; }
    if (k >= 19) { const m = sum20 / 20; bbW[k] = m > 0 ? (2 * Math.sqrt(Math.max(0, sq20 / 20 - m * m))) / m : NaN; }
    trS16 += tr[k]; if (k >= 16) trS16 -= tr[k - 16];
    trS96 += tr[k]; if (k >= 96) trS96 -= tr[k - 96];
    if (k >= 95 && trS96 > 0) atrRatio4v24[k] = (trS16 / 16) / (trS96 / 96);

    if (k < startIdx) continue;
    const qv24 = qv24At(k);
    if (!(qv24 >= 5e6)) continue;
    const decisionCloseTsMs = b.ts + M15;
    const p24 = pxMap.get(b.ts - DAY), p4 = pxMap.get(b.ts - 4 * HOUR);
    if (!(p24 > 0 && p4 > 0)) continue;
    const chg24 = ((b.c - p24) / p24) * 100;
    const ret4h = ((b.c - p4) / p4) * 100;
    let lo24 = Infinity, hi8 = -Infinity;
    for (let i = k - 96; i < k; i++) if (bars15[i].l < lo24) lo24 = bars15[i].l;
    for (let i = k - 8; i < k; i++) if (bars15[i].h > hi8) hi8 = bars15[i].h;
    const rng = Math.max(b.h - b.l, 1e-12), clv = (b.c - b.l) / rng;
    const oiNow = oiMap.get(decisionCloseTsMs - M5);
    const oi4h = oiMap.get(decisionCloseTsMs - 4 * HOUR - M5);
    if (!oiNow || !oi4h || !(oiNow.oiBase > 0 && oi4h.oiBase > 0)) continue;
    const oiBaseChg4h = ((oiNow.oiBase - oi4h.oiBase) / oi4h.oiBase) * 100;
    const bbPct7d = pctRank7d(k);
    const atrRatio = Number.isFinite(atrRatio4v24[k]) ? atrRatio4v24[k] : null;
    const pImb = imb15(k), pImb4 = imb4b(k);
    const volRatio15m = qvS20 > 0 ? b.qv / (qvS20 / 20) : null;
    const isCoil = (bbPct7d != null && bbPct7d <= 0.60) || (atrRatio != null && atrRatio <= 1.05);
    const isSetup = Math.abs(ret4h) <= 2.5 && chg24 >= -10 && chg24 <= 8 &&
      oiBaseChg4h >= 2.0 && oiBaseChg4h <= 15.0 && b.c >= lo24 * 1.005 && isCoil && pImb4 != null && pImb4 >= -12;
    const maxReceipt = Math.max(b.maxReceiptWallMs || 0, oiNow.receiptWallMs || 0, oi4h.receiptWallMs || 0);
    if (isSetup) {
      setupUntil = k + 8;
    } else if (k <= setupUntil && b.c > b.o && b.c > hi8 && clv >= 0.60 && pImb != null && pImb >= 8 && volRatio15m != null && volRatio15m >= 1.3 && decisionCloseTsMs - cdTs >= DEDUP_MS) {
      const execTs = computeAdmissibleExecTs(decisionCloseTsMs, maxReceipt);
      cdTs = decisionCloseTsMs;
      setupUntil = -1;
      fired.push({ k, barTs: b.ts, decisionCloseTsMs, maxReceiptWallMs: maxReceipt, execTs, oiBaseChg4h: r3(oiBaseChg4h), pImb: r2(pImb), volRatio15m: r2(volRatio15m) });
    }
  }
  return fired;
}

/**
 * Gatekeeper wrapper: refuses to evaluate anything unless explicitly approved for post-collector run.
 * Returns { status: 'INACTIVE_BLOCKED_NO_APPROVED_COLLECTOR' } by default!
 */
export function evaluateForwardDataset(records = [], opts = {}) {
  if (opts.collectorApproved !== true) {
    return {
      status: 'INACTIVE_BLOCKED_NO_APPROVED_COLLECTOR',
      passiveExecutionStatus: PASSIVE_BLOCK_TAG,
      executed: false,
      reason: 'Owner has not yet approved a v2.3 collector. Pure offline evaluator remains inactive.',
    };
  }
  const activationCutoffMs = opts.activationCutoffMs ?? CUTOFF_MS;
  if (!(activationCutoffMs >= CUTOFF_MS)) {
    throw new Error(`INVALID_ACTIVATION_CUTOFF: must be >= ${CUTOFF_MS}`);
  }
  const seen = new Map();
  const rejectionCounts = {};
  const admitted = [];
  for (const r of records) {
    const chk = admitForwardRecord(r, { ...opts, activationCutoffMs }, seen);
    if (chk.admitted) admitted.push(r);
    else rejectionCounts[chk.reason] = (rejectionCounts[chk.reason] || 0) + 1;
  }
  return {
    status: 'ADMISSION_COMPLETE_PURE_OFFLINE',
    passiveExecutionStatus: PASSIVE_BLOCK_TAG,
    executed: true,
    activationCutoffMs,
    totalInput: records.length,
    admittedCount: admitted.length,
    rejectedCount: records.length - admitted.length,
    rejectionCounts,
    admitted,
  };
}

/**
 * Locked portfolio, collision diagnostic, 2x stress, ex-best-5%, ex-top-10, and promotion gates.
 */
export function evaluateForwardPortfolioAndGates(armId, rawBase, rawStress, mcResult = null) {
  const execB = rawBase.filter((t) => t.status === 'EXECUTED');
  const execS = rawStress.filter((t) => t.status === 'EXECUTED');
  const coins = new Set(execB.map((t) => t.sym)).size;
  const pB = simulateLongPortfolio1x(execB, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  const pS = simulateLongPortfolio1x(execS, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  const pnlByCoin = new Map();
  for (const t of pB.taken) pnlByCoin.set(t.trade.sym, (pnlByCoin.get(t.trade.sym) || 0) + t.pnlUsd);
  const top10 = new Set([...pnlByCoin.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const pEx10 = simulateLongPortfolio1x(execB.filter((t) => !top10.has(t.sym)), { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  const ciDir = dayBlockCiAndAdj(execB, (t) => t.dirNetPct, R5_CUMULATIVE_TRIALS.long, R5_CUMULATIVE_TRIALS.global);
  const ciNet = dayBlockCiAndAdj(execB, (t) => t.netPct, R5_CUMULATIVE_TRIALS.long, R5_CUMULATIVE_TRIALS.global);
  const avgDir = execB.length ? r3(mean(execB.map((t) => t.dirNetPct))) : null;
  const avgNet = execB.length ? r3(mean(execB.map((t) => t.netPct))) : null;
  const avg2xDir = execS.length ? r3(mean(execS.map((t) => t.dirNetPct))) : null;
  const ex5Dir = removeTop5PctMean(execB, (t) => t.dirNetPct);

  const gates = {
    sample150Coins40: execB.length >= 150 && coins >= 40,
    portProfitNoKill: pB.finalEq > 1000 && pB.dirEq > 1000 && !pB.killed,
    posDirAndNet: avgDir != null && avgDir > 0 && avgNet != null && avgNet > 0,
    stress2xPass: pS.finalEq > 1000 && avg2xDir != null && avg2xDir > 0,
    exTop5Pass: ex5Dir != null && ex5Dir > 0,
    exTop10Pass: pEx10.n >= 30 && pEx10.finalEq > 1000,
    adjCiPass: ciDir.adjCiGlobal?.[0] != null && ciDir.adjCiGlobal[0] > 0,
    mcPass: mcResult?.pDirBeatsMcPct != null && mcResult.pDirBeatsMcPct >= 99,
  };
  const allMandatoryPass = Object.values(gates).every(Boolean);
  return {
    armId,
    passiveExecutionStatus: PASSIVE_BLOCK_TAG,
    executedN: execB.length,
    uniqueCoins: coins,
    avgDirNetPct: avgDir,
    avgNetPct: avgNet,
    stress2xAvgDirPct: avg2xDir,
    exBest5PctDirPct: ex5Dir,
    primaryKill15: { n: pB.n, finalEq: pB.finalEq, dirEq: pB.dirEq, killed: pB.killed, maxMtmDdPct: pB.maxMtmDdPct, skippedSym: pB.skippedSym, skippedConc: pB.skippedConc, skippedGross: pB.skippedGross, skippedKilled: pB.skippedKilled, accountingErrUsd: pB.accountingErrUsd },
    stress2xKill15: { n: pS.n, finalEq: pS.finalEq, killed: pS.killed },
    exTop10Kill15: { n: pEx10.n, finalEq: pEx10.finalEq, killed: pEx10.killed },
    ciDir, ciNet,
    collisionSharePct: pct(pB.skippedSym, execB.length),
    hitAmbitious2xTarget: pB.finalEq >= 2000 && !pB.killed,
    gates,
    verdict: allMandatoryPass ? 'CANDIDATE_FOR_OWNER_REVIEW' : 'FAIL_NOT_PROMOTED',
  };
}
