/**
 * lib_short_lab_r6.mjs — Pure, strictly causal SHORT-side primitives for Strong Short Lab R6.
 * Reuses pure math/ML/stat helpers from frozen Long R3/R4 libs (read-only imports).
 *
 * ZERO side effects, ZERO network calls, ZERO writes.
 */
export {
  CUTOFF_MS, M1, M15, HOUR, DAY,
  r2, r3, r4, pct, mean, std, median, ymOf,
  isExcludedLongSym, makeRng,
  mergeFundingVaults, lastFundingBpsAsOf, computeRollingBeta,
  liqTierR3, btcRegR3,
  normCdf, bonferroniZ, removeTop5PctMean,
  fitHuberRidgeFold, predictLinearFold, regressionDiagnostics,
  fitTrainZScaler, zClip,
  fitL2LogRegFold, predictL2LogRegFold, calibrationStats,
  episodeAndLeadStats,
} from '../long_trigger_lab_r4/lib_long_lab_r4.mjs';

import {
  CUTOFF_MS, M1, M15, HOUR,
  r2, r3, r4, pct, mean, std, median, makeRng,
  normCdf, bonferroniZ,
} from '../long_trigger_lab_r4/lib_long_lab_r4.mjs';

export const R6_TRIAL_COUNTS = {
  sharedRound3Prior: 247,
  shortR1ToR5New: 104,
  shortTrackPrior: 351,
  shortR5bParityNew: 0,
  longR1ToR4New: 259,
  longTrackPrior: 506,
  globalPriorNoDoubleCount: 610,
  r6NewH1: 8,
  r6NewH2: 6,
  r6NewH3: 14,
  r6NewTotal: 28,
  cumulativeShort: 379,
  cumulativeGlobal: 638,
};

/** Causal 15m ATR% volatility tier for exact (gi, liqTier, volTier, btcReg) matching. */
export function volTierR6(atr15mPct) {
  if (atr15mPct == null || !Number.isFinite(atr15mPct)) return 'U';
  if (atr15mPct < 0.8) return 'L';
  if (atr15mPct < 1.8) return 'M';
  return 'H';
}

/**
 * Strict validation of a single hires_s3 book1m tuple:
 *   [minuteOpen, b02, a02, b1, a1, b5, a5, obi02, obi1, obi2, obi5]
 * Checks minute alignment, cutoff, positive band totals, finite OBI, and OBI consistency (<= 0.002).
 * Note: hires_s3 stores NO receipt timestamp; callers must enforce minuteOpen <= execTs - M1.
 */
export function isValidBookTupleStrict(r, expectedTs = null, maxAllowTsExclusive = null) {
  if (!Array.isArray(r) || r.length < 11) return false;
  const ts = +r[0];
  if (!(ts > 0 && ts < CUTOFF_MS && ts % M1 === 0)) return false;
  if (expectedTs != null && ts !== expectedTs) return false;
  if (maxAllowTsExclusive != null && !(ts < maxAllowTsExclusive)) return false;
  const b02 = +r[1], a02 = +r[2], b1 = +r[3], a1 = +r[4];
  const obi02 = +r[7], obi1 = +r[8];
  if (!(Number.isFinite(b02) && Number.isFinite(a02) && b02 >= 0 && a02 >= 0 && b02 + a02 > 0)) return false;
  if (!(Number.isFinite(b1) && Number.isFinite(a1) && b1 >= 0 && a1 >= 0 && b1 + a1 > 0)) return false;
  if (!(Number.isFinite(obi02) && Number.isFinite(obi1))) return false;
  const calc02 = (b02 - a02) / (b02 + a02);
  const calc1 = (b1 - a1) / (b1 + a1);
  if (Math.abs(calc02 - obi02) > 0.002 || Math.abs(calc1 - obi1) > 0.002) return false;
  return true;
}

/** Binary search first index with list[i][0] > ts. */
function upperBoundTs(list, ts) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid][0] <= ts) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/**
 * Strictly verify continuous funding coverage across (execTs, exitTs] and return exact SHORT funding pct.
 * Binance USD-M sign convention:
 *   rate > 0 => Longs pay Shorts => SHORT RECEIVES +rate
 *   rate < 0 => Shorts pay Longs => SHORT PAYS -|rate|
 *   fundPct = +sum(rate) * 100
 * Any missing array, late start, entry gap, internal gap > maxGapMs, or truncated tail => verified: false.
 */
export function verifyAndSumFundingShort(list, execTs, exitTs, maxGapMs = 10 * HOUR) {
  if (!list || !list.length) return { verified: false, reason: 'NO_FUNDING_ARRAY', fundPct: 0, nSettle: 0, maxInnerDtH: null };
  const firstIdx = upperBoundTs(list, execTs);
  const prevIdx = firstIdx - 1;
  const prevTs = prevIdx >= 0 ? list[prevIdx][0] : -Infinity;
  const nextTs = firstIdx < list.length ? list[firstIdx][0] : Infinity;
  if (prevIdx < 0 && nextTs - execTs > maxGapMs) {
    return { verified: false, reason: 'FUNDING_STARTED_LATE', fundPct: 0, nSettle: 0, maxInnerDtH: null };
  }
  if (prevIdx >= 0 && execTs - prevTs > maxGapMs && nextTs - execTs > maxGapMs) {
    return { verified: false, reason: 'FUNDING_GAP_AT_ENTRY', fundPct: 0, nSettle: 0, maxInnerDtH: null };
  }
  let sumRate = 0;
  let lastT = prevIdx >= 0 ? prevTs : execTs;
  let i = firstIdx;
  let nSettle = 0;
  let maxDt = 0;
  while (i < list.length && list[i][0] <= exitTs) {
    const t = list[i][0];
    const dt = t - lastT;
    if (dt > maxGapMs) return { verified: false, reason: 'FUNDING_INTERNAL_GAP', fundPct: 0, nSettle: 0, maxInnerDtH: r2(dt / HOUR) };
    if (prevIdx >= 0 || nSettle > 0) if (dt > maxDt) maxDt = dt;
    sumRate += list[i][1];
    lastT = t;
    nSettle++;
    i++;
  }
  if (exitTs - lastT > maxGapMs) {
    const afterTs = i < list.length ? list[i][0] : Infinity;
    if (!(afterTs - lastT <= maxGapMs)) {
      return { verified: false, reason: 'FUNDING_ENDED_EARLY', fundPct: 0, nSettle: 0, maxInnerDtH: null };
    }
  }
  return { verified: true, reason: null, fundPct: sumRate * 100, nSettle, maxInnerDtH: r2(maxDt / HOUR) };
}

/**
 * First-hit SHORT barrier label on contiguous 1m OHLC (upside SL checked STRICTLY before downside TP).
 * Default: -12% downside TP strictly before +6% upside SL within 24h (1440m).
 */
export function computeFirstHitShortBarrier(execTs, m1Get, fundingList, { tpFrac = 0.12, slFrac = 0.06, holdMin = 1440 } = {}) {
  const eBar = m1Get(execTs);
  if (!eBar || !(eBar[0] > 0)) return { status: 'CENSORED_NO_ENTRY_1M' };
  const entryPx = eBar[0];
  const stopPx = entryPx * (1 + slFrac);
  const tpPx = entryPx * (1 - tpFrac);
  let outcome = 'TIME', exitTs = execTs + holdMin * M1, hitMin = holdMin;
  for (let m = 0; m < holdMin; m++) {
    const mts = execTs + m * M1;
    if (mts >= CUTOFF_MS) return { status: 'CENSORED_CUTOFF' };
    const b = m1Get(mts);
    if (!b || !(b[0] > 0 && b[3] > 0)) return { status: 'CENSORED_GAP_1M' };
    const [o, h, l] = b;
    if (o >= stopPx || h >= stopPx) { outcome = 'SL'; exitTs = o >= stopPx ? mts : mts + M1; hitMin = o >= stopPx ? m : m + 1; break; }
    if (o <= tpPx || l <= tpPx) { outcome = 'TP'; exitTs = o <= tpPx ? mts : mts + M1; hitMin = o <= tpPx ? m : m + 1; break; }
  }
  const fchk = verifyAndSumFundingShort(fundingList, execTs, exitTs);
  if (!fchk.verified) return { status: 'BLOCKED_UNVERIFIED_FUNDING', blockReason: fchk.reason };
  return { status: 'OK', y: outcome === 'TP' ? 1 : 0, outcome, hitMin, exitTs };
}

/**
 * Exact contiguous 1m SHORT simulator.
 * - Gap-up adverse open o >= stopPx => SL_GAP at o * (1 + slOvershootFrac)
 * - Intrabar h >= stopPx checked STRICTLY before TP => SL at stopPx * (1 + slOvershootFrac)
 * - TP gap-down o <= tpPx => TP_GAP at tpPx (conservative limit fill, no gap bonus)
 * - Intrabar l <= tpPx => TP at tpPx
 * - Exact SHORT MTM marks packed [endTs, winHigh, close, cumFundPct] (adverse price is HIGH!)
 */
export function simulateShortContiguous1m(execTs, m1Get, fundingList, opts = {}) {
  const {
    maxHoldMin = 2880,
    slFrac = 0.15,
    tpFrac = null,
    rtFeePct = 0.40,
    slOvershootFrac = 0.02,
    buildMarks = true,
    mark1mGet = null, // optional read-only diagnostic check for mark-price stop divergence
  } = opts;
  const eBar = m1Get(execTs);
  if (!eBar || !(eBar[0] > 0)) return { status: 'CENSORED_NO_ENTRY_1M' };
  const entryPx = eBar[0];
  const stopPx = entryPx * (1 + slFrac);
  const tpPx = tpFrac != null ? entryPx * (1 - tpFrac) : null;

  let exitReason = 'TIME';
  let rawExitPx = entryPx;
  let slRefPx = null;
  let exitTs = execTs + maxHoldMin * M1;
  let holdMin = maxHoldMin;
  let minLow = entryPx;
  let maxHigh = entryPx;
  let markHitAtExit = null;

  const markGrid = buildMarks ? [] : null;
  let winHigh = -Infinity;
  let fPtr = upperBoundTs(fundingList, execTs);
  let cumFundRate = 0;

  for (let m = 0; m < maxHoldMin; m++) {
    const mts = execTs + m * M1;
    if (mts >= CUTOFF_MS) return { status: 'CENSORED_CUTOFF' };
    const b = m1Get(mts);
    if (!b || !(b[0] > 0 && b[3] > 0)) return { status: 'CENSORED_GAP_1M' };
    const [o, h, l, c] = b;

    if (o >= stopPx) {
      slRefPx = o;
      rawExitPx = o * (1 + slOvershootFrac);
      exitReason = 'SL_GAP';
      exitTs = mts;
      holdMin = m;
      if (o > maxHigh) maxHigh = o;
      if (mark1mGet) { const mb = mark1mGet(mts); markHitAtExit = mb ? mb[0] >= stopPx : null; }
      break;
    }
    if (h >= stopPx) {
      slRefPx = stopPx;
      rawExitPx = stopPx * (1 + slOvershootFrac);
      exitReason = 'SL';
      exitTs = mts + M1;
      holdMin = m + 1;
      if (h > maxHigh) maxHigh = h;
      if (l < minLow) minLow = l;
      if (h > winHigh) winHigh = h;
      if (mark1mGet) { const mb = mark1mGet(mts); markHitAtExit = mb ? mb[1] >= stopPx : null; }
      break;
    }
    if (tpPx != null && o <= tpPx) {
      rawExitPx = tpPx;
      exitReason = 'TP_GAP';
      exitTs = mts;
      holdMin = m;
      if (o < minLow) minLow = o;
      break;
    }
    if (tpPx != null && l <= tpPx) {
      rawExitPx = tpPx;
      exitReason = 'TP';
      exitTs = mts + M1;
      holdMin = m + 1;
      if (l < minLow) minLow = l;
      if (h > maxHigh) maxHigh = h;
      break;
    }
    if (l < minLow) minLow = l;
    if (h > maxHigh) maxHigh = h;
    if (h > winHigh) winHigh = h;
    const endTs = mts + M1;
    while (fPtr < fundingList.length && fundingList[fPtr][0] <= endTs) {
      cumFundRate += fundingList[fPtr][1];
      fPtr++;
    }
    if (buildMarks && (endTs % M15 === 0 || m === maxHoldMin - 1)) {
      markGrid.push(endTs, winHigh, c, cumFundRate * 100);
      winHigh = -Infinity;
    }
    if (m === maxHoldMin - 1) {
      rawExitPx = c;
      exitReason = 'TIME';
      exitTs = endTs;
      holdMin = maxHoldMin;
    }
  }

  const fchk = verifyAndSumFundingShort(fundingList, execTs, exitTs);
  if (!fchk.verified) return { status: 'BLOCKED_UNVERIFIED_FUNDING', blockReason: fchk.reason };

  const priceRetPct = ((entryPx - rawExitPx) / entryPx) * 100;
  const slSlipPct = slRefPx != null ? ((slRefPx - rawExitPx) / entryPx) * 100 : 0; // negative = loss
  const priceNoSlipPct = priceRetPct - slSlipPct;
  const fundingPct = fchk.fundPct;
  const dirNetPct = priceRetPct - rtFeePct;
  const netPct = dirNetPct + fundingPct;
  const mfePct = Math.max(0, ((entryPx - minLow) / entryPx) * 100);
  const maePct = -Math.max(0, ((maxHigh - entryPx) / entryPx) * 100);

  return {
    status: 'EXECUTED',
    entryTs: execTs,
    exitTs,
    holdMin,
    exitReason,
    entryPx,
    exitPx: rawExitPx,
    priceNoSlipPct,
    slSlipPct,
    priceRetPct,
    feePct: -rtFeePct,
    fundingPct,
    dirNetPct,
    netPct,
    mfePct,
    maePct,
    nSettle: fchk.nSettle,
    maxInnerDtH: fchk.maxInnerDtH,
    markHitAtExit,
    mtmMarks: markGrid,
  };
}

/**
 * Fixed-slot OR fixed-stop-risk 1x gross SHORT portfolio simulator.
 * - Permanent 15% synchronized 15m adverse-HIGH MTM kill (vs $850 initial and trailing close-MTM peak).
 * - Deterministic tie-break: entryTs ASC, qv24 DESC, sym ASC (never API/ticker order).
 */
export function simulateShortPortfolio1x(trades, opts = {}) {
  const {
    startEquity = 1000,
    slotMode = 'FIXED_SLOT', // or 'FIXED_RISK'
    slotFrac = 0.05,
    targetRiskUsd = 5.0,
    slFrac = 0.15,
    maxNotionalUsd = 100.0,
    maxConc = 20,
    killDDPct = 15.0,
    useKill = true,
  } = opts;

  const slotNotional = slotMode === 'FIXED_RISK'
    ? Math.min(maxNotionalUsd, targetRiskUsd / Math.max(0.01, slFrac))
    : startEquity * slotFrac;

  const exec = trades.filter((t) => t && t.status === 'EXECUTED')
    .sort((a, b) => (a.entryTs - b.entryTs) || ((b.qv24 || 0) - (a.qv24 || 0)) || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0));

  let realizedEq = startEquity;
  let peakCloseMtm = startEquity;
  let maxMtmDdPct = 0;
  let maxRealDdPct = 0;
  let peakReal = startEquity;
  let killed = false;
  let killedAtTs = null;
  let killedReason = null;

  let cumPriceNoSlipUsd = 0, cumSlSlipUsd = 0, cumFundUsd = 0, cumFeeUsd = 0;
  let skippedConc = 0, skippedSym = 0, skippedGross = 0, skippedKilled = 0;
  const taken = [];
  const open = []; // { tr, notional, qty, mIdx }
  const dayPnl = new Map();

  const closePos = (p) => {
    const tr = p.tr;
    const pnsUsd = (p.notional * tr.priceNoSlipPct) / 100;
    const slsUsd = (p.notional * tr.slSlipPct) / 100;
    const fndUsd = (p.notional * tr.fundingPct) / 100;
    const feeUsd = (p.notional * tr.feePct) / 100; // negative
    const totUsd = pnsUsd + slsUsd + fndUsd + feeUsd;
    realizedEq += totUsd;
    cumPriceNoSlipUsd += pnsUsd;
    cumSlSlipUsd += slsUsd;
    cumFundUsd += fndUsd;
    cumFeeUsd += feeUsd;
    if (realizedEq > peakReal) peakReal = realizedEq;
    const rdd = peakReal > 0 ? ((peakReal - realizedEq) / peakReal) * 100 : 0;
    if (rdd > maxRealDdPct) maxRealDdPct = rdd;
    const dayKey = new Date(tr.exitTs).toISOString().slice(0, 10);
    dayPnl.set(dayKey, (dayPnl.get(dayKey) || 0) + totUsd);
  };

  const evalMtmAt = (ts) => {
    // SHORT adverse price is HIGH! Float = qty * (entryPx - curHigh) + accruedFunding - entryFee
    let advFloat = 0, clsFloat = 0;
    for (const p of open) {
      const mk = p.tr.mtmMarks;
      let curHigh = p.tr.entryPx, curCls = p.tr.entryPx, curFundPct = 0;
      if (mk && mk.length >= 4) {
        while (p.mIdx + 4 < mk.length && mk[p.mIdx + 4] <= ts) p.mIdx += 4;
        if (mk[p.mIdx] <= ts) {
          curHigh = mk[p.mIdx + 1];
          curCls = mk[p.mIdx + 2];
          curFundPct = mk[p.mIdx + 3];
        }
      }
      const entryFeeUsd = (p.notional * (-p.tr.feePct * 0.5)) / 100;
      advFloat += p.qty * (p.tr.entryPx - curHigh) + (p.notional * curFundPct) / 100 - entryFeeUsd;
      clsFloat += p.qty * (p.tr.entryPx - curCls) + (p.notional * curFundPct) / 100 - entryFeeUsd;
    }
    const advEq = realizedEq + advFloat;
    const clsEq = realizedEq + clsFloat;
    if (clsEq > peakCloseMtm) peakCloseMtm = clsEq;
    const ddPeak = peakCloseMtm > 0 ? ((peakCloseMtm - advEq) / peakCloseMtm) * 100 : 0;
    if (ddPeak > maxMtmDdPct) maxMtmDdPct = ddPeak;
    if (useKill && !killed) {
      const initFloor = startEquity * (1 - killDDPct / 100);
      if (advEq <= initFloor) { killed = true; killedAtTs = ts; killedReason = 'MTM_INIT_15'; }
      else if (ddPeak >= killDDPct) { killed = true; killedAtTs = ts; killedReason = 'MTM_PEAK_15'; }
    }
  };

  let curMarkTs = exec.length ? Math.ceil(exec[0].entryTs / M15) * M15 : 0;
  for (let i = 0; i < exec.length; i++) {
    const tr = exec[i];
    while (open.length && curMarkTs <= tr.entryTs) {
      open.sort((a, b) => (a.tr.exitTs - b.tr.exitTs) || (a.tr.sym < b.tr.sym ? -1 : 1));
      while (open.length && open[0].tr.exitTs <= curMarkTs) closePos(open.shift());
      if (open.length) evalMtmAt(curMarkTs);
      curMarkTs += M15;
    }
    open.sort((a, b) => (a.tr.exitTs - b.tr.exitTs) || (a.tr.sym < b.tr.sym ? -1 : 1));
    while (open.length && open[0].tr.exitTs <= tr.entryTs) closePos(open.shift());
    if (curMarkTs < tr.entryTs) curMarkTs = Math.ceil(tr.entryTs / M15) * M15;

    if (open.length) evalMtmAt(tr.entryTs);
    if (killed) { skippedKilled++; continue; }
    if (open.some((p) => p.tr.sym === tr.sym)) { skippedSym++; continue; }
    if (open.length >= maxConc) { skippedConc++; continue; }
    const grossOpen = open.reduce((s, p) => s + p.notional, 0);
    if (grossOpen + slotNotional > startEquity + 1e-6) { skippedGross++; continue; }

    open.push({ tr, notional: slotNotional, qty: slotNotional / tr.entryPx, mIdx: 0 });
    taken.push({ trade: tr, notional: slotNotional, pnlUsd: (slotNotional * tr.netPct) / 100 });
  }
  while (open.length) {
    open.sort((a, b) => (a.tr.exitTs - b.tr.exitTs) || (a.tr.sym < b.tr.sym ? -1 : 1));
    const nextExit = open[0].tr.exitTs;
    while (curMarkTs < nextExit) {
      evalMtmAt(curMarkTs);
      curMarkTs += M15;
    }
    while (open.length && open[0].tr.exitTs <= nextExit) closePos(open.shift());
    if (open.length) evalMtmAt(nextExit);
  }

  let grossWin = 0, grossLoss = 0, wins = 0;
  for (const t of taken) {
    if (t.pnlUsd > 0) { grossWin += t.pnlUsd; wins++; }
    else grossLoss += Math.abs(t.pnlUsd);
  }
  const recon = startEquity + cumPriceNoSlipUsd + cumSlSlipUsd + cumFundUsd + cumFeeUsd;
  const accountingErrUsd = Math.abs(realizedEq - recon);
  const dirEq = startEquity + cumPriceNoSlipUsd + cumSlSlipUsd + cumFeeUsd;

  return {
    slotMode,
    slotNotionalUsd: r2(slotNotional),
    n: taken.length,
    uniqueCoins: new Set(taken.map((t) => t.trade.sym)).size,
    wrPct: pct(wins, taken.length),
    pf: grossLoss > 0 ? r2(grossWin / grossLoss) : (grossWin > 0 ? 99 : null),
    finalEq: r2(realizedEq),
    dirEq: r2(dirEq),
    cumPriceNoSlipUsd: r2(cumPriceNoSlipUsd),
    cumSlSlipUsd: r2(cumSlSlipUsd),
    cumFundUsd: r2(cumFundUsd),
    cumFeeUsd: r2(cumFeeUsd),
    maxRealDdPct: r2(maxRealDdPct),
    maxMtmDdPct: r2(maxMtmDdPct),
    killed,
    killedReason,
    killedAtIso: killedAtTs != null ? new Date(killedAtTs).toISOString() : null,
    skippedConc,
    skippedSym,
    skippedGross,
    skippedKilled,
    accountingErrUsd,
    taken,
    dayPnl,
  };
}

/**
 * Pure H1 evaluator (exact directional mirror of frozen Long R4 H3).
 * Strictly reads closed minutes [execTs - 15m .. execTs - 1m] and oiAsOf <= execTs - 5m.
 */
export function evaluateH1MirrorAskAbsorp(execTs, { ret15m, ret1h, takerImb15m, oiNow, oiPrev15, bookWindow15 }) {
  const flatCoil = Number.isFinite(ret15m) && Number.isFinite(ret1h) && Math.abs(ret15m) <= 1.0 && Math.abs(ret1h) <= 2.5;
  const aggBuy = takerImb15m != null && Number.isFinite(takerImb15m) && takerImb15m >= 5.0;
  const rawFire = flatCoil && aggBuy;
  if (!rawFire) return { rawFire: false, noBookFire: false, bookBlocked: false, fire: false };
  const oiOk = oiNow != null && oiPrev15 != null && oiNow > 0 && oiPrev15 > 0 && oiNow >= oiPrev15;
  if (!oiOk) return { rawFire: true, noBookFire: false, bookBlocked: false, fire: false };
  // Strict closed-minute check: every row must satisfy ts < execTs && ts >= execTs - 15m
  let validCnt = 0, persistCnt = 0;
  const ratios = [];
  const sorted = (bookWindow15 || []).filter((r) => isValidBookTupleStrict(r, null, execTs) && +r[0] >= execTs - M15)
    .sort((a, b) => +a[0] - +b[0]);
  for (const r of sorted) {
    validCnt++;
    if (+r[7] <= -0.10 && +r[8] <= -0.10) persistCnt++;
    if (+r[3] > 0) ratios.push(+r[4] / +r[3]); // ask1 / bid1
  }
  if (validCnt < 14 || ratios.length < 6) {
    return { rawFire: true, noBookFire: true, bookBlocked: true, fire: false, validCnt, persistCnt };
  }
  const first3 = mean(ratios.slice(0, 3));
  const last3 = mean(ratios.slice(-3));
  const fire = persistCnt >= 12 && last3 > first3;
  return { rawFire: true, noBookFire: true, bookBlocked: false, fire, validCnt, persistCnt, first3: r4(first3), last3: r4(last3) };
}

/**
 * Pure H2 evaluator — Aggregate Supply-Recovery Proxy + BTC-Relative Stall + Adverse Momentum Reversal.
 * Does NOT require negative OBI; measures aggregate ±1% ask-band contraction & recovery vs own early baseline.
 * Strictly reads closed W1 = [execTs-60m..execTs-16m] and W2 = [execTs-15m..execTs-1m].
 * NOT individual order replenishment or manipulation attribution.
 */
export function evaluateH2AggAskRecoveryRev(execTs, {
  takerImbW1, retW1Alt, retW1Btc, ret15m, btcRet15m, clv15m, h15, l15, takerImb15m,
  oiNow, oiPrev60, bookW1, bookW2,
}) {
  const flowOk = (
    takerImbW1 != null && Number.isFinite(takerImbW1) && takerImbW1 >= 5.0 &&
    retW1Alt != null && retW1Btc != null && (retW1Alt - retW1Btc) <= 0.50 &&
    ret15m != null && btcRet15m != null && ret15m < 0 && (ret15m - btcRet15m) < 0 &&
    h15 > l15 && clv15m != null && clv15m <= 0.35 &&
    takerImb15m != null && takerImb15m <= 0.0 &&
    oiNow != null && oiPrev60 != null && oiNow > 0 && oiPrev60 > 0 && oiNow >= 0.99 * oiPrev60
  );
  if (!flowOk) return { noBookFire: false, bookBlocked: false, fire: false };

  const w1Start = execTs - 60 * M1;
  const w1Mid = execTs - 45 * M1;
  const w1End = execTs - 15 * M1;
  const vW1 = (bookW1 || []).filter((r) => isValidBookTupleStrict(r, null, w1End) && +r[0] >= w1Start);
  const vW2 = (bookW2 || []).filter((r) => isValidBookTupleStrict(r, null, execTs) && +r[0] >= w1End);
  const vEarly = vW1.filter((r) => +r[0] < w1Mid);
  if (vW1.length < 40 || vW2.length < 14 || vEarly.length < 12) {
    return { noBookFire: true, bookBlocked: true, fire: false, validW1: vW1.length, validW2: vW2.length };
  }
  const a1Early = median(vEarly.map((r) => +r[4]));
  if (!(a1Early > 0)) return { noBookFire: true, bookBlocked: true, fire: false };
  let a1Min = Infinity;
  for (const r of vW1) if (+r[4] < a1Min) a1Min = +r[4];
  const a1Rec = median(vW2.map((r) => +r[4]));
  const depleted = a1Min <= 0.85 * a1Early;
  const recovered = a1Rec >= 1.00 * a1Early && a1Min > 0 && a1Rec >= 1.20 * a1Min;
  return {
    noBookFire: true,
    bookBlocked: false,
    fire: depleted && recovered,
    depletionRatio: r3(a1Min / a1Early),
    recoveryVsEarly: r3(a1Rec / a1Early),
    recoveryVsMin: a1Min > 0 ? r3(a1Rec / a1Min) : null,
  };
}

/** UTC day-blocked CI95 + Bonferroni multi-trial adjusted CI for Short (379) and Global (638). */
export function dayBlockCiAndAdjShort(execTrades, valFn = (t) => t.dirNetPct, nShort = R6_TRIAL_COUNTS.cumulativeShort, nGlobal = R6_TRIAL_COUNTS.cumulativeGlobal) {
  const buckets = new Map();
  let sum = 0, cnt = 0;
  for (const t of execTrades) {
    const v = valFn(t);
    if (!Number.isFinite(v)) continue;
    sum += v; cnt++;
    const dk = new Date(t.entryTs).toISOString().slice(0, 10);
    const a = buckets.get(dk);
    if (a) a.push(v); else buckets.set(dk, [v]);
  }
  const cMeans = [...buckets.values()].map((a) => mean(a));
  if (cMeans.length < 2) {
    return { n: cnt, nDays: cMeans.length, tradeMean: cnt ? r3(sum / cnt) : null, dayMean: cnt ? r3(mean(cMeans)) : null, se: null, tStat: null, pTwo: null, ci95: [null, null], adjCiShort: [null, null], adjCiGlobal: [null, null], zShort: bonferroniZ(nShort), zGlobal: bonferroniZ(nGlobal) };
  }
  const m = mean(cMeans);
  const se = std(cMeans) / Math.sqrt(cMeans.length);
  const zS = bonferroniZ(nShort);
  const zG = bonferroniZ(nGlobal);
  return {
    n: cnt,
    nDays: cMeans.length,
    tradeMean: r3(sum / cnt),
    dayMean: r3(m),
    se: r3(se),
    tStat: se > 0 ? r2(m / se) : 0,
    pTwo: se > 0 ? r4(2 * (1 - normCdf(Math.abs(m / se)))) : 1,
    ci95: [r3(m - 1.96 * se), r3(m + 1.96 * se)],
    adjCiShort: [r3(m - zS * se), r3(m + zS * se)],
    adjCiGlobal: [r3(m - zG * se), r3(m + zG * se)],
    zShort: zS,
    zGlobal: zG,
  };
}

/**
 * Exact (gi, liq, vol, reg) pool matcher (no silent loosening: explicitly logs exact4%, noVol%, sameHour%, unmatched)
 * + 200-draw MC null on both dirNetPct and netPct.
 */
export function matchPoolExactTsLiqVolReg(armTrades, poolBase, poolStress, seed = 202612601, mcDraws = 200) {
  const by4 = new Map(), by3 = new Map(), byH = new Map();
  const push = (mp, k, ix) => { let a = mp.get(k); if (!a) { a = []; mp.set(k, a); } a.push(ix); };
  poolBase.forEach((t, ix) => {
    push(by4, `${t.gi}|${t.liq}|${t.vol}|${t.reg}`, ix);
    push(by3, `${t.gi}|${t.liq}|${t.reg}`, ix);
    push(byH, `${Math.floor(t.gi / 4)}|${t.liq}|${t.reg}`, ix);
  });
  const rng = makeRng(seed);
  const pickedB = [], pickedS = [], mcBuckets = [];
  let exact4Hits = 0, noVolHits = 0, hourHits = 0, unmatched = 0;
  for (const tr of armTrades) {
    let cs = (by4.get(`${tr.gi}|${tr.liq}|${tr.vol}|${tr.reg}`) || []).filter((ix) => poolBase[ix].sym !== tr.sym);
    if (cs.length) exact4Hits++;
    else {
      cs = (by3.get(`${tr.gi}|${tr.liq}|${tr.reg}`) || []).filter((ix) => poolBase[ix].sym !== tr.sym);
      if (cs.length) noVolHits++;
      else {
        cs = (byH.get(`${Math.floor(tr.gi / 4)}|${tr.liq}|${tr.reg}`) || []).filter((ix) => poolBase[ix].sym !== tr.sym);
        if (cs.length) hourHits++;
        else { unmatched++; continue; }
      }
    }
    const pick = cs[Math.floor(rng() * cs.length)];
    pickedB.push(poolBase[pick]);
    pickedS.push(poolStress[pick]);
    mcBuckets.push(cs);
  }
  const armExec = armTrades.filter((t) => t.status === 'EXECUTED');
  const armDirMean = armExec.length ? mean(armExec.map((t) => t.dirNetPct)) : null;
  const armNetMean = armExec.length ? mean(armExec.map((t) => t.netPct)) : null;
  const mcNet = [], mcDir = [];
  const rngMc = makeRng(seed + 7919);
  if (armExec.length && mcBuckets.length) {
    for (let d = 0; d < mcDraws; d++) {
      let sn = 0, sd = 0, c = 0;
      for (const cs of mcBuckets) {
        const t = poolBase[cs[Math.floor(rngMc() * cs.length)]];
        if (t && t.status === 'EXECUTED') { sn += t.netPct; sd += t.dirNetPct; c++; }
      }
      if (c > 0) { mcNet.push(sn / c); mcDir.push(sd / c); }
    }
  }
  return {
    pickedB, pickedS,
    exact4Hits, noVolHits, hourHits, unmatched,
    exact4Pct: pct(exact4Hits, armTrades.length),
    exact3NoVolPct: pct(exact4Hits + noVolHits, armTrades.length),
    sameHourPct: pct(exact4Hits + noVolHits + hourHits, armTrades.length),
    mc: {
      draws: mcNet.length,
      armNetPct: r3(armNetMean),
      mcNetPct: mcNet.length ? r3(mean(mcNet)) : null,
      pNetBeatsMcPct: mcNet.length && armNetMean != null ? pct(mcNet.filter((m) => armNetMean > m).length, mcNet.length) : null,
      armDirPct: r3(armDirMean),
      mcDirPct: mcDir.length ? r3(mean(mcDir)) : null,
      pDirBeatsMcPct: mcDir.length && armDirMean != null ? pct(mcDir.filter((m) => armDirMean > m).length, mcDir.length) : null,
    },
  };
}
