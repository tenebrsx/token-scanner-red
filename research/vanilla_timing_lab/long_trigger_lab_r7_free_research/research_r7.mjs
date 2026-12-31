/**
 * research_r7.mjs — Free-Research Original Quantitative Primitives (Long R7)
 *
 * Strictly additive under long_trigger_lab_r7_free_research/.
 * ZERO network calls, ZERO file writes, ZERO archive/market/pilot reads.
 *
 * Contains:
 *   1) evaluateFactorialDualR7 — Dual-Estimand Walsh-Hadamard 2x2 Factorial + Manski ITT Bounds
 *      (fixes R6B's separate-subset Simpson's / selection-bias interaction mirage!).
 *   2) simulatePortfolioR7 — fixes R6B's inter-15m realized-dip MTM masking bug AND
 *      hidden drawdown leverage creep (`capToCurrentEquity`), plus partial-first-bar tick-gap check!
 *   3) createKyleSprtSignalR7 — Original signal math: scale-invariant MAD-normalized executed
 *      Kyle lambda asymmetry (spoof-immune!) + joint flow-OI sign consistency + exact Wald SPRT
 *      log-likelihood ratio (alpha=0.01, beta=0.20, A=ln(80)=4.382) with CUSUM barrier at 0.
 *   4) createMicroHazardTriggerR7 — Original entry timing math: causal 1m ask-release hazard
 *      trigger with anti-chase ceiling, coil-failure invalidation, and 120m timeout.
 */
import {
  M1, M15, HOUR, DAY, CUTOFF_MS,
  r2, r3, r4, pct, mean, std, median,
  calibrationStats,
} from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import {
  resolveExecutableEntryR6b,
  verifyExactFixedQtyFundingR6b,
  R6B_TRIAL_LEDGER,
} from '../long_trigger_lab_r6b_autopsy/engine_r6b.mjs';

export { M1, M15, HOUR, DAY, CUTOFF_MS, resolveExecutableEntryR6b, verifyExactFixedQtyFundingR6b };

// Reconciled conservative ledger adding R7's 2 new distinct mechanisms (S_ABSORP_KYLE_SPRT_V1 + T_MICRO_HAZARD_TRIGGER_V1)
export const R7_TRIAL_LEDGER = {
  ...R6B_TRIAL_LEDGER,
  r7NewDistinctMechanisms: 2,
  conservativeGlobalForCi: R6B_TRIAL_LEDGER.conservativeGlobalForCi + 2, // 650
  longTrackTotalWithQueued: R6B_TRIAL_LEDGER.longTrackTotalWithQueued + 2, // 519
};

export const WALD_SPRT_DEFAULTS = {
  alpha: 0.01,
  beta: 0.20,
  mu1: 0.50,
  sigma0: 0.50,
  thresholdA: Math.log((1 - 0.20) / 0.01), // ln(80) ≈ 4.3820266
};

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const madOf = (arr) => {
  if (!arr.length) return 0;
  const m = median(arr);
  return median(arr.map((x) => Math.abs(x - m)));
};

/**
 * 1) Dual-Estimand 2x2 Factorial Evaluator (fixes R6B subset-mismatch Simpson's mirage!):
 *   Each episode e in `episodes` has cells c00, c10, c01, c11, each with:
 *     { status: 'FILLED' | 'SKIPPED_NO_FIRE' | 'CENSORED_MISSING', dirNetPct?, netPct?, execTs?, predScore?, yOpp? }
 *
 *   (A) ITT (Intent-to-Treat) over FULL common denominator N_all:
 *       - FILLED => realized return
 *       - SKIPPED_NO_FIRE => 0% (capital stayed in cash!)
 *       - CENSORED_MISSING => Manski bounds [minBoundPct, maxBoundPct] (NEVER silently dropped!)
 *   (B) Complete-4-cell paired Walsh-Hadamard contrasts on S_4 = { e : all 4 cells FILLED }:
 *       - Guarantees EXACT identity: deltaJoint === deltaSignal + deltaTiming + deltaInteraction!
 *       - Reports paired SE, paired t-stat, wins, AND attritionPct = (1 - |S_4|/N_all)*100!
 *   (C) Independent prediction metrics (AUC, Brier, precision/recall/lift) across ALL scored episodes.
 */
export function evaluateFactorialDualR7(episodes, { minBoundPct = -17.0, maxBoundPct = 30.0 } = {}) {
  const N = episodes.length;
  const KEYS = ['c00', 'c10', 'c01', 'c11'];
  const ittVal = (cell, mode) => {
    if (!cell || cell.status === 'CENSORED_MISSING') return mode === 'lo' ? minBoundPct : maxBoundPct;
    if (cell.status === 'SKIPPED_NO_FIRE') return 0;
    return Number.isFinite(cell.dirNetPct) ? cell.dirNetPct : (mode === 'lo' ? minBoundPct : maxBoundPct);
  };

  // (A) ITT + Manski bounds on full denominator N
  const itt = {};
  for (const k of KEYS) {
    let filled = 0, skipped = 0, censored = 0, sumLo = 0, sumHi = 0, sumFilled = 0;
    for (const e of episodes) {
      const c = e[k];
      if (!c || c.status === 'CENSORED_MISSING') censored++;
      else if (c.status === 'SKIPPED_NO_FIRE') skipped++;
      else { filled++; sumFilled += c.dirNetPct; }
      sumLo += ittVal(c, 'lo');
      sumHi += ittVal(c, 'hi');
    }
    itt[k] = {
      N, filled, skipped, censored,
      condFilledMeanPct: filled ? r3(sumFilled / filled) : null,
      ittMeanLoPct: N ? r3(sumLo / N) : null,
      ittMeanHiPct: N ? r3(sumHi / N) : null,
      ittExactMeanPct: (N && censored === 0) ? r3(sumLo / N) : null,
    };
  }
  // Exact Manski contrast bounds for any contrast vector w = [w00, w10, w01, w11]
  const ittContrast = (w) => {
    if (!N) return { n: 0, lo: null, hi: null, exact: null };
    let lo = 0, hi = 0, anyCens = false;
    for (const e of episodes) {
      for (let j = 0; j < 4; j++) {
        const c = e[KEYS[j]];
        if (!c || c.status === 'CENSORED_MISSING') anyCens = true;
        if (w[j] >= 0) { lo += w[j] * ittVal(c, 'lo'); hi += w[j] * ittVal(c, 'hi'); }
        else { lo += w[j] * ittVal(c, 'hi'); hi += w[j] * ittVal(c, 'lo'); }
      }
    }
    return { n: N, lo: r3(lo / N), hi: r3(hi / N), exact: anyCens ? null : r3(lo / N) };
  };

  // (B) Complete-4-cell paired Walsh-Hadamard contrasts on S_4
  const S4 = episodes.filter((e) => KEYS.every((k) => e[k]?.status === 'FILLED' && Number.isFinite(e[k].dirNetPct)));
  const whContrast = (w) => {
    const vals = S4.map((e) => w[0] * e.c00.dirNetPct + w[1] * e.c10.dirNetPct + w[2] * e.c01.dirNetPct + w[3] * e.c11.dirNetPct);
    const n = vals.length;
    if (!n) return { n: 0, mean: null, se: null, tStat: null, wins: 0 };
    const m = mean(vals);
    const se = n >= 2 ? std(vals) / Math.sqrt(n) : null;
    return { n, mean: m, meanR3: r3(m), se: se != null ? r3(se) : null, tStat: se > 0 ? r2(m / se) : null, wins: vals.filter((v) => v > 0).length };
  };
  const dSig = whContrast([-1, 1, 0, 0]);       // Y10 - Y00
  const dTim = whContrast([-1, 0, 1, 0]);       // Y01 - Y00
  const dInt = whContrast([1, -1, -1, 1]);      // (Y11 - Y10) - (Y01 - Y00)
  const dJnt = whContrast([-1, 0, 0, 1]);       // Y11 - Y00
  const algebraicErr = S4.length ? Math.abs(dJnt.mean - (dSig.mean + dTim.mean + dInt.mean)) : 0;

  // (C) Independent event-prediction quality across ALL scored episodes (decoupled from P&L!)
  const predOf = (k) => {
    const ps = [], ys = [];
    for (const e of episodes) {
      const c = e[k];
      if (c && Number.isFinite(c.predScore) && (c.yOpp === 0 || c.yOpp === 1)) { ps.push(c.predScore); ys.push(c.yOpp); }
    }
    if (!ps.length) return null;
    const cal = calibrationStats(ps, ys);
    return { n: ps.length, baseRate: cal.baseRate, auc: cal.auc, brier: cal.brier };
  };

  const leadPairs = S4.filter((e) => Number.isFinite(e.c00.execTs) && Number.isFinite(e.c01.execTs))
    .map((e) => (e.c00.execTs - e.c01.execTs) / M1);

  return {
    totalEpisodesN: N,
    complete4CellN: S4.length,
    attritionPct: N ? pct(N - S4.length, N) : null,
    selectionRiskFlag: N && S4.length / N < 0.80 ? 'HIGH_ATTRITION_RELY_ON_ITT_MANSKI' : null,
    itt,
    ittManskiContrasts: {
      signal_Y10_minus_Y00: ittContrast([-1, 1, 0, 0]),
      timing_Y01_minus_Y00: ittContrast([-1, 0, 1, 0]),
      interaction_WH: ittContrast([1, -1, -1, 1]),
      joint_Y11_minus_Y00: ittContrast([-1, 0, 0, 1]),
    },
    complete4CellWH: {
      signal_Y10_minus_Y00: dSig.meanR3,
      timing_Y01_minus_Y00: dTim.meanR3,
      interaction_WH: dInt.meanR3,
      joint_Y11_minus_Y00: dJnt.meanR3,
      signalStats: { n: dSig.n, se: dSig.se, tStat: dSig.tStat, wins: dSig.wins },
      timingStats: { n: dTim.n, se: dTim.se, tStat: dTim.tStat, wins: dTim.wins },
      interactionStats: { n: dInt.n, se: dInt.se, tStat: dInt.tStat, wins: dInt.wins },
      algebraicIdentityErr: algebraicErr,
      leadMin_Y01_vs_Y00: leadPairs.length ? r2(mean(leadPairs)) : null,
    },
    independentPrediction: { origSignal: predOf('c00'), newSignal: predOf('c10') },
    trialLedger: R7_TRIAL_LEDGER,
  };
}

/**
 * 2) Repaired Portfolio Simulator R7:
 *    - Evaluates permanent 15% MTM kill IMMEDIATELY after every closePos too (fixes R6B's inter-15m realized-dip masking!).
 *    - Optionally enforces `capToCurrentEquity` so drawdowns never silently raise effective leverage above 1.0x!
 *    - Verifies exact accounting invariant `|realizedEq - (start + grossPrice - fees + funding)| < 1e-9`.
 */
export function simulatePortfolioR7(trades, {
  startEquityUsd = 1000,
  maxConc = 20,
  killDDPct = 15.0,
  useKill = true,
  capToCurrentEquity = true,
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
    return { advEq, clsEq };
  };

  // FIX: check kill IMMEDIATELY at exact closePos timestamp before later TPs can mask a realized breach!
  const closePosAt = (p) => {
    const tr = p.tr;
    realizedEq += tr.netUsd;
    cumGrossPriceUsd += tr.grossPriceUsd;
    cumActualFeesUsd += tr.totalFeeUsd;
    cumActualFundUsd += tr.fundingConservativeUsd;
    evalMtmAt(tr.exitTs);
  };

  const closeThrough = (limitTs) => {
    open.sort((a, b) => a.tr.exitTs - b.tr.exitTs);
    while (open.length && open[0].tr.exitTs <= limitTs) closePosAt(open.shift());
  };

  let curMarkTs = exec.length ? (Math.floor(exec[0].entryTs / M15) + 1) * M15 : 0;
  for (const tr of exec) {
    while (open.length && curMarkTs <= tr.entryTs) {
      closeThrough(curMarkTs);
      if (open.length) evalMtmAt(curMarkTs);
      curMarkTs += M15;
    }
    closeThrough(tr.entryTs);
    const mtmNow = open.length ? evalMtmAt(tr.entryTs) : { clsEq: realizedEq };
    if (killed) { skippedKilled++; continue; }
    if (open.some((p) => p.tr.sym === tr.sym)) { skippedOpenPos++; continue; }
    if (open.length >= maxConc) { skippedConc++; continue; }
    const grossOpen = open.reduce((s, p) => s + p.tr.slotNotionalUsd, 0);
    const grossCap = capToCurrentEquity ? Math.min(startEquityUsd, mtmNow.clsEq) : startEquityUsd;
    if (grossOpen + tr.slotNotionalUsd > grossCap + 1e-6) { skippedGross++; continue; }
    open.push({ tr, mIdx: 0 });
    taken.push(tr);
  }
  while (open.length) {
    open.sort((a, b) => a.tr.exitTs - b.tr.exitTs);
    const nextExit = open[0].tr.exitTs;
    while (curMarkTs < nextExit) { closeThrough(curMarkTs); if (open.length) evalMtmAt(curMarkTs); curMarkTs += M15; }
    closeThrough(nextExit);
    if (open.length) evalMtmAt(nextExit);
  }

  const recon = startEquityUsd + cumGrossPriceUsd - cumActualFeesUsd + cumActualFundUsd;
  return {
    n: taken.length,
    finalEq: r2(realizedEq),
    dirEq: r2(startEquityUsd + cumGrossPriceUsd - cumActualFeesUsd),
    maxMtmDdPct: r2(maxMtmDdPct),
    killed, killedReason, killedAtTs,
    skippedOpenPos, skippedConc, skippedGross, skippedKilled,
    accountingErrUsd: Math.abs(realizedEq - recon),
    taken,
  };
}

/**
 * Check partial-first-bar tick continuity (fixes R6B's hidden mid-bar tick gap flaw!).
 */
export function verifyPartialFirstBarTicks(ticks, fillTs, nextFull1mOpenTs, maxTickGapMs = 5_000) {
  if (!Array.isArray(ticks) || !ticks.length) return { ok: false, reason: 'EMPTY_PARTIAL_TICKS' };
  const s = [...ticks].filter((t) => t.ts >= fillTs && t.ts < nextFull1mOpenTs).sort((a, b) => a.ts - b.ts);
  if (!s.length) return { ok: false, reason: 'NO_TICKS_IN_PARTIAL_WINDOW' };
  if (s[0].ts - fillTs > maxTickGapMs) return { ok: false, reason: 'GAP_AFTER_FILL_TS' };
  for (let i = 1; i < s.length; i++) {
    if (s[i].ts - s[i - 1].ts > maxTickGapMs) return { ok: false, reason: 'INTERNAL_PARTIAL_TICK_GAP' };
  }
  if (nextFull1mOpenTs - s.at(-1).ts > maxTickGapMs) return { ok: false, reason: 'GAP_BEFORE_NEXT_OPEN' };
  return { ok: true, ticks: s };
}

/**
 * 3) Original Signal Math: S_ABSORP_KYLE_SPRT_V1
 *    - Scale-invariant causal MAD/median normalizer (works identically across 100x volume differences!).
 *    - Spoof-immune executed-trade Kyle lambda asymmetry (ewmLamPos / ewmLamNeg on sqrt-impact).
 *      Static fake bid wall pulled when hit => ewmLamNeg spikes UP => asym < 0 => SPRT pinned at 0!
 *    - Joint flow-OI sign consistency (separates trapped-short absorption from falling-knife shorting!).
 *    - Exact Wald SPRT log-likelihood ratio (alpha=0.01, beta=0.20, A=ln(80)=4.382) with CUSUM barrier at 0.
 */
export function createKyleSprtSignalR7({
  venue = 'BINANCE_USDM',
  sym,
  ewmAlpha = 0.25,
  histMax = 96,
  warmupMin = 12,
  mu1 = WALD_SPRT_DEFAULTS.mu1,
  sigma0 = WALD_SPRT_DEFAULTS.sigma0,
  thresholdA = WALD_SPRT_DEFAULTS.thresholdA,
  resetBarsRequired = 4,
  minCooldownMs = 12 * HOUR,
  maxFieldLatencyMs = 15_000,
  maxOiLatencyMs = 120_000,
  clockSkewMs = 2_000,
} = {}) {
  const qvHist = [];
  const premHist = [];
  const pushWin = (arr, v) => { arr.push(v); if (arr.length > histMax) arr.shift(); };
  let prevCloseTsMs = null;
  let ewmLamPos = null, ewmLamNeg = null;
  let lamPosAge = 0, lamNegAge = 0;
  let sprtL = 0;
  let sigState = 'IDLE';
  let episodeId = 0, activeFirstTs = null, inactiveStreak = 0;

  const hardReset = () => { sprtL = 0; inactiveStreak = 0; ewmLamPos = null; ewmLamNeg = null; lamPosAge = 0; lamNegAge = 0; };
  const checkRx = (evTs, rxTs, maxLat) => (
    Number.isFinite(evTs) && Number.isFinite(rxTs) && evTs <= rxTs + clockSkewMs && rxTs - evTs <= maxLat
  );

  return {
    step(inp, { isPositionOpenFn = () => false, orderQty = 0, observedAskQuote = null } = {}) {
      const { decisionCloseTsMs, barVenue = venue, b, p1, oiNow, oiPrev15, premClose } = inp;
      if (!Number.isFinite(decisionCloseTsMs) || decisionCloseTsMs % M15 !== 0) return { action: 'REJECT_BAD_BAR_GRID' };
      if (prevCloseTsMs !== null && decisionCloseTsMs <= prevCloseTsMs) return { action: 'REJECT_DUPLICATE_OR_OUT_OF_ORDER' };
      if (prevCloseTsMs !== null && decisionCloseTsMs > prevCloseTsMs + M15) { hardReset(); }
      prevCloseTsMs = decisionCloseTsMs;

      if (barVenue !== venue || !b || b.cnt !== 15 || !(b.o > 0 && b.c > 0 && b.qv > 0) ||
          !Number.isFinite(b.tbq) || b.tbq < 0 || b.tbq > b.qv * (1 + 1e-6) || !(p1 > 0) ||
          !checkRx(decisionCloseTsMs, b.receiptWallMs, maxFieldLatencyMs)) {
        hardReset(); return { action: 'MISSING_OR_STALE_HARD_RESET', reason: 'BAR_INVALID_OR_STALE' };
      }
      if (!oiNow || !oiPrev15 || oiNow.venue !== venue || oiPrev15.venue !== venue ||
          !(oiNow.oiBase > 0 && oiPrev15.oiBase > 0) ||
          !checkRx(oiNow.eventTsMs, oiNow.receiptWallMs, maxOiLatencyMs) ||
          !checkRx(oiPrev15.eventTsMs, oiPrev15.receiptWallMs, maxOiLatencyMs)) {
        hardReset(); return { action: 'MISSING_OR_STALE_HARD_RESET', reason: 'OI_INVALID_OR_STALE' };
      }
      if (!Number.isFinite(premClose)) {
        hardReset(); return { action: 'MISSING_OR_STALE_HARD_RESET', reason: 'PREM_MISSING' };
      }

      // Update causal own-coin histories strictly BEFORE computing normalized impact
      const medQv = qvHist.length >= warmupMin ? median(qvHist) : b.qv;
      const premMed = premHist.length >= warmupMin ? median(premHist) : premClose;
      const premMad = premHist.length >= warmupMin ? madOf(premHist) : 0.0005;
      pushWin(qvHist, b.qv);
      pushWin(premHist, premClose);

      // Coil guard: out-of-coil resets SPRT (cannot chase already broken-out pumps!)
      const ret1h = Math.abs((b.c - p1) / p1) * 100;
      const ret15m = Math.abs((b.c - b.o) / b.o) * 100;
      const rLog = Math.log(b.c / b.o);
      const q = (2 * b.tbq - b.qv) / b.qv; // [-1, +1]
      const imp = Math.sign(q) * Math.abs(q) * Math.sqrt(b.qv / Math.max(medQv, 1e-12));

      // Update EWMA Kyle price-impact slopes separately on executed buy & sell pressure bars + staleness counters
      if (imp > 0.05) {
        const inst = Math.max(0, rLog) / imp;
        ewmLamPos = ewmLamPos == null ? inst : (1 - ewmAlpha) * ewmLamPos + ewmAlpha * inst;
        lamPosAge = 0;
      } else if (ewmLamPos != null) { lamPosAge++; }
      if (imp < -0.05) {
        const inst = Math.max(0, -rLog) / (-imp);
        ewmLamNeg = ewmLamNeg == null ? inst : (1 - ewmAlpha) * ewmLamNeg + ewmAlpha * inst;
        lamNegAge = 0;
      } else if (ewmLamNeg != null) { lamNegAge++; }

      if (qvHist.length < warmupMin || ewmLamPos == null || ewmLamNeg == null || lamPosAge > 16 || lamNegAge > 16) {
        if (lamPosAge > 16 || lamNegAge > 16) sprtL = 0;
        return { action: (lamPosAge > 16 || lamNegAge > 16) ? 'STALE_LAMBDA_BASELINE_RESET' : 'WARMUP', sprtL: 0 };
      }
      if (ret1h > 2.5 || ret15m > 1.2) {
        sprtL = 0;
        if (sigState !== 'IDLE') {
          inactiveStreak++;
          if (inactiveStreak >= resetBarsRequired && decisionCloseTsMs - activeFirstTs >= minCooldownMs) {
            sigState = 'IDLE'; activeFirstTs = null; inactiveStreak = 0;
            return { action: 'SIGNAL_EPISODE_RESET_TO_IDLE', sprtL: 0, reason: 'OUT_OF_COIL' };
          }
        }
        return { action: 'OUT_OF_COIL_RESET', sprtL: 0 };
      }

      const asym = Math.log(Math.max(ewmLamPos, 1e-6) / Math.max(ewmLamNeg, 1e-6));
      const sellShare = 1 - b.tbq / b.qv;
      const sellMag = sellShare > 0.5 ? Math.tanh((sellShare - 0.5) / 0.12) : 0;
      const zAbs = Math.tanh(asym / 0.8) * sellMag;
      const oiLogChg = Math.log(oiNow.oiBase / oiPrev15.oiBase);
      // Second-autopsy fix: prevent double-negative bug (oiLogChg < 0 && zAbs < 0 MUST NOT become positive fuel!)
      const oiPos = Math.tanh(Math.max(0, oiLogChg) / 0.005);
      const zFuel = zAbs > 0 ? oiPos : (zAbs < 0 ? -oiPos : 0);
      const zBasis = Math.tanh((premClose - premMed) / Math.max(premMad * 1.4826, 0.0002));
      const u = 0.55 * zAbs + 0.30 * zFuel + 0.15 * zBasis;

      // Exact Wald SPRT LLR increment with drift penalty -mu1/2!
      const dLambda = (mu1 / (sigma0 * sigma0)) * (u - mu1 / 2);
      sprtL = clamp(sprtL + dLambda, 0, 2 * thresholdA);

      if (sigState === 'IDLE' && sprtL >= thresholdA) {
        episodeId++; sigState = 'ACTIVE_FIRST'; activeFirstTs = decisionCloseTsMs; inactiveStreak = 0;
        const maxRx = Math.max(b.receiptWallMs, oiNow.receiptWallMs, oiPrev15.receiptWallMs);
        const exec = resolveExecutableEntryR6b(decisionCloseTsMs, maxRx, { venue, orderQty, observedAskQuote });
        const posOpen = isPositionOpenFn(sym, exec.readyTs);
        return {
          action: posOpen ? 'SIGNAL_EPISODE_FIRED_BUT_BLOCKED_OPEN_POS' : 'ENTER_FIRST_EPISODE',
          tradeAllowed: !posOpen, episodeId, sprtL: r3(sprtL), u: r3(u), asym: r3(asym), ...exec,
        };
      }
      if (sigState !== 'IDLE') {
        if (sprtL >= thresholdA * 0.5) {
          sigState = 'ACTIVE_CONT'; inactiveStreak = 0;
          return { action: 'CONTINUATION_TELEMETRY_ONLY', tradeAllowed: false, episodeId, sprtL: r3(sprtL) };
        }
        inactiveStreak++;
        if (inactiveStreak >= resetBarsRequired && decisionCloseTsMs - activeFirstTs >= minCooldownMs) {
          sigState = 'IDLE'; activeFirstTs = null; inactiveStreak = 0;
          return { action: 'SIGNAL_EPISODE_RESET_TO_IDLE', sprtL: r3(sprtL) };
        }
        return { action: 'AWAITING_RESET', episodeId, sprtL: r3(sprtL), inactiveStreak };
      }
      return { action: 'NO_SIGNAL_IDLE', sprtL: r3(sprtL), u: r3(u), asym: r3(asym), dLambda: r3(dLambda) };
    },
    getState: () => ({ sprtL: r3(sprtL), sigState, episodeId, ewmLamPos, ewmLamNeg }),
  };
}

/**
 * 4) Original Entry Timing Math: T_MICRO_HAZARD_TRIGGER_V1
 *    Armed by ANY causal signal (orig H3 or Kyle-SPRT) for `maxWaitMin` (default 120m).
 *    Waits on closed 1m bars for first ask-side vacuum release with anti-chase ceiling
 *    and coil-breakdown invalidation. Strictly post-receipt execution!
 */
export function createMicroHazardTriggerR7({
  venue = 'BINANCE_USDM',
  maxWaitMin = 120,
  maxFieldLatencyMs = 15_000,
  clockSkewMs = 2_000,
} = {}) {
  let armed = null;
  return {
    arm({ armTsMs, armPx, prior60Bars1m }) {
      if (!Array.isArray(prior60Bars1m) || prior60Bars1m.length < 30 || !(armPx > 0)) {
        return { armed: false, reason: 'INSUFFICIENT_1M_BASELINE' };
      }
      const rets = prior60Bars1m.map((m) => Math.log(m.c / m.o));
      const qvs = prior60Bars1m.map((m) => m.qv);
      const sellLams = prior60Bars1m
        .map((m) => { const q = (2 * m.tbq - m.qv) / Math.max(m.qv, 1e-12); return q < -0.05 ? Math.max(0, -Math.log(m.c / m.o)) / (-q) : null; })
        .filter((v) => v != null);
      const sigma1m = Math.max(madOf(rets) * 1.4826, 0.0003);
      const sigmaCoil = sigma1m * Math.sqrt(60);
      const medQv1m = Math.max(median(qvs), 1e-12);
      const coilHigh15m = Math.max(...prior60Bars1m.slice(-15).map((m) => m.h));
      const medSellLam1m = sellLams.length ? median(sellLams) : sigma1m;
      armed = { armTsMs, armPx, sigma1m, sigmaCoil, medQv1m, coilHigh15m, medSellLam1m, prevCloseTs: armTsMs };
      return { armed: true, sigma1m: r4(sigma1m), sigmaCoil: r4(sigmaCoil), medQv1m: r2(medQv1m) };
    },
    step(bar1m, { orderQty = 0, observedAskQuote = null } = {}) {
      if (!armed) return { action: 'IDLE_UNARMED' };
      if (!bar1m || bar1m.venue !== venue || !(bar1m.o > 0 && bar1m.c > 0 && bar1m.qv > 0)) {
        armed = null; return { action: 'DISARMED_INVALID_1M' };
      }
      const bc = bar1m.barCloseTsMs;
      if (bc <= armed.prevCloseTs) return { action: 'REJECT_DUPLICATE_OR_OUT_OF_ORDER' };
      if (bc - armed.armTsMs > maxWaitMin * M1) { armed = null; return { action: 'EXPIRED_NO_RELEASE' }; }
      if (!(bar1m.receiptWallMs >= bc - clockSkewMs && bar1m.receiptWallMs - bc <= maxFieldLatencyMs)) {
        armed = null; return { action: 'DISARMED_STALE_1M' };
      }
      armed.prevCloseTs = bc;
      // 1) Coil failure invalidation
      if (bar1m.l < armed.armPx * (1 - 2.0 * armed.sigmaCoil)) {
        armed = null; return { action: 'INVALIDATED_ABSORP_FAILED' };
      }
      // 2) Anti-chase ceiling (never buy an already-pumped spike!)
      if (bar1m.c > armed.armPx * (1 + 1.5 * armed.sigmaCoil)) {
        armed = null; return { action: 'INVALIDATED_CHASE_CEILING' };
      }
      // 3) Upward ask-vacuum ignition release
      const r1m = Math.log(bar1m.c / bar1m.o);
      const q1m = (2 * bar1m.tbq - bar1m.qv) / bar1m.qv;
      const clv = (bar1m.c - bar1m.l) / Math.max(bar1m.h - bar1m.l, 1e-12);
      const upImpEff = q1m > 0.05 ? r1m / q1m : 0;
      if (r1m > 1.5 * armed.sigma1m && q1m >= 0.20 && bar1m.qv >= 2.0 * armed.medQv1m &&
          clv >= 0.70 && bar1m.c > armed.coilHigh15m && upImpEff >= armed.medSellLam1m) {
        const exec = resolveExecutableEntryR6b(bc, bar1m.receiptWallMs, { venue, orderQty, observedAskQuote });
        const leadSavedVs15mMs = (Math.ceil(armed.armTsMs / M15) * M15 + M15) - exec.execTs;
        armed = null;
        return { action: 'TRIGGER_FIRE_MICRO_RELEASE', r1m: r4(r1m), q1m: r3(q1m), clv: r3(clv), leadSavedVsNext15mMin: r2(leadSavedVs15mMs / M1), ...exec };
      }
      return { action: 'WAIT_IN_COIL' };
    },
    isArmed: () => armed !== null,
  };
}
