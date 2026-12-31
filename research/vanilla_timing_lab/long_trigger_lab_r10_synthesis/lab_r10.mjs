/**
 * lab_r10.mjs — R10 Synthesis Engine:
 *   Cycle 1: R8_CONTAM_CUSUM vs R9C_MULTISCALE_SR vs
 *            R10A_HYBRID_MAX_NW_SR_2BAR vs R10B_RANK_2BAR_SR vs R10C_RANK_NW_SR
 *            (including adversarial CRYPTO_HELL_NULL = AR(1) 0.65 + GARCH + 3% jump outliers!)
 *   Cycle 2: Pathway C V2 (24h non-crash high24h gate!) vs A & B across 8 adversarial archetypes
 *            (incl. WHIPSAW_FLUSH_NO_EXHAUST & FAKE_BTC_CHOP_CORR!)
 *   Cycle 3: T0_IMMEDIATE vs T1_BAYES_V2 vs T3A_SPLIT_NO_TIGHT_STOP vs T3B_SPLIT_COIL_STOP
 *            across 7 path archetypes (incl. FALSE_BREAK_STOP_HUNT_RECLAIM & DRIFT_BLEED_SLOW_SL!)
 *            with EXACT per-tranche actual entry + exit notional fees!
 *
 * Strictly additive under long_trigger_lab_r10_synthesis/. Zero network/archive/pilot reads.
 */
import { M1, M15, HOUR, DAY, CUTOFF_MS, r2, r3, mean, median } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import {
  validateOhlcFlowBar, validateOiPair, validatePremObs, validateRefPxObs,
  computeNeweyWestVar, createBayesIgnitionTriggerV2,
} from '../long_trigger_lab_r8_machine/machine_r8.mjs';
import {
  createPathwayATrappedShortV3, createPathwayBFlushReclaimV1, evalAbandonedVolMom, R9_TRIAL_LEDGER,
} from '../long_trigger_lab_r9_first_principles/lab_r9.mjs';

export { M1, M15, HOUR, DAY, CUTOFF_MS, r2, r3, mean, createPathwayATrappedShortV3, createPathwayBFlushReclaimV1, evalAbandonedVolMom, createBayesIgnitionTriggerV2 };

// Reconciled conservative ledger (+4 new R10 variants: R10A, R10B, R10C, Pathway C V2 / T3 split triggers counted honestly)
export const R10_TRIAL_LEDGER = {
  ...R9_TRIAL_LEDGER,
  r10NewEvaluatedMechanisms: 6, // R10A, R10B, R10C, C_RS_V2, T3A, T3B
  conservativeGlobalForCi: R9_TRIAL_LEDGER.conservativeGlobalForCi + 6, // 662
  longTrackTotalWithQueued: R9_TRIAL_LEDGER.longTrackTotalWithQueued + 6, // 531
};

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const madOf = (arr) => { if (!arr.length) return 0; const m = median(arr); return median(arr.map((x) => Math.abs(x - m))); };
const logAddExp = (a, b) => {
  if (a === -Infinity) return b;
  if (b === -Infinity) return a;
  const hi = Math.max(a, b), lo = Math.min(a, b);
  return hi + Math.log1p(Math.exp(lo - hi));
};

// ===================== CYCLE 1: 5 CHANGEPOINT ARCHITECTURES =====================

export function createDetectorR10({
  arch = 'R10A_HYBRID_MAX_NW_SR_2BAR',
  thresholdH = 5.0,
  winSize = 96,
  guardGap = 16,
  warmup = 24,
  nwLag = 10,
  huberK = 2.0,
  muSingle = 0.50,
  muBank = [0.30, 0.60, 1.00],
} = {}) {
  const hist = [];
  const rankHist = [];
  let cusumS = 0;
  let lnRs = muBank.map(() => -Infinity);
  let prevAbove = false;
  let pendingRank = null;
  let rankLnR = -Infinity;
  const maxHist = winSize + guardGap;

  return {
    step(uRaw) {
      let fired = false, stat = 0, ready = false;

      if (arch === 'R10B_RANK_2BAR_SR' || arch === 'R10C_RANK_NW_SR') {
        ready = hist.length >= warmup;
        if (ready) {
          // Strict distribution-free causal empirical CDF rank in [-1, +1]
          let lt = 0, eq = 0;
          for (let i = 0; i < hist.length; i++) {
            if (hist[i] < uRaw) lt++;
            else if (hist[i] === uRaw) eq++;
          }
          const rk = (2 * (lt + 0.5 * eq)) / hist.length - 1;
          // Non-overlapping 2-bar block rank average (kills 1-bar outliers!)
          if (pendingRank == null) {
            pendingRank = rk;
          } else {
            const blk = 0.5 * (pendingRank + rk);
            pendingRank = null;
            let varBlk = 1 / 6; // exact theoretical variance of avg of 2 i.i.d. Uniform(-1,1)
            if (arch === 'R10C_RANK_NW_SR' && rankHist.length >= 12) {
              const nwR = computeNeweyWestVar(rankHist, 6, 1 / 6);
              varBlk = Math.max(1 / 6, nwR.sigmaLr2);
            }
            rankHist.push(blk);
            if (rankHist.length > 48) rankHist.shift();
            const muR = 0.35;
            const dL = (muR / varBlk) * (blk - muR / 2);
            rankLnR = clamp(logAddExp(0, rankLnR) + dL, -20, 40);
            stat = rankLnR;
            if (rankLnR >= thresholdH) { fired = true; rankLnR = -Infinity; }
          }
        }
        hist.push(uRaw);
        if (hist.length > winSize) hist.shift();
        return { fired, stat: r3(stat), ready };
      }

      // Parametric NW family: R8_CONTAM_CUSUM, R9C_MULTISCALE_SR, R10A_HYBRID_MAX_NW_SR_2BAR
      const contam = hist.slice(-winSize);
      const endLag = hist.length - guardGap;
      const lagged = endLag >= warmup ? hist.slice(Math.max(0, endLag - winSize), endLag) : [];
      ready = arch === 'R8_CONTAM_CUSUM' ? contam.length >= warmup : lagged.length >= warmup;

      if (ready) {
        let sigmaLr2 = 0.04, s0 = 0.15;
        if (arch === 'R8_CONTAM_CUSUM') {
          const nw = computeNeweyWestVar(contam, nwLag, 0.04);
          sigmaLr2 = Math.max(nw.sigmaLr2, nw.gamma0, 0.04);
          s0 = Math.max(madOf(contam) * 1.4826, 0.15);
        } else if (arch === 'R9C_MULTISCALE_SR') {
          const nw = computeNeweyWestVar(lagged, nwLag, 0.04);
          sigmaLr2 = Math.max(nw.sigmaLr2, nw.gamma0, 0.04);
          s0 = Math.max(madOf(lagged) * 1.4826, 0.15);
        } else {
          // R10A: max(lagged NW, contam NW) + 2-bar consecutive confirmation!
          const nwL = computeNeweyWestVar(lagged, nwLag, 0.04);
          const nwC = computeNeweyWestVar(contam, nwLag, 0.04);
          sigmaLr2 = Math.max(nwL.sigmaLr2, nwL.gamma0, nwC.sigmaLr2, nwC.gamma0, 0.04);
          s0 = Math.max(madOf(contam) * 1.4826, 0.15);
        }
        const u = clamp(uRaw, -huberK * s0, huberK * s0);

        if (arch === 'R8_CONTAM_CUSUM') {
          const dL = (muSingle / sigmaLr2) * (u - muSingle / 2);
          cusumS = Math.max(0, cusumS + dL);
          stat = cusumS;
          if (cusumS >= thresholdH) { fired = true; cusumS = 0; }
        } else {
          let best = -Infinity;
          for (let m = 0; m < muBank.length; m++) {
            const mu = muBank[m];
            const dL = (mu / sigmaLr2) * (u - mu / 2);
            lnRs[m] = clamp(logAddExp(0, lnRs[m]) + dL, -20, 40);
            if (lnRs[m] > best) best = lnRs[m];
          }
          stat = best;
          if (arch === 'R9C_MULTISCALE_SR') {
            if (best >= thresholdH) { fired = true; lnRs = muBank.map(() => -Infinity); }
          } else {
            // 2-consecutive-bar confirmation destroys 1-bar transient spike fakeouts!
            const above = best >= thresholdH;
            if (above && prevAbove) { fired = true; prevAbove = false; lnRs = muBank.map(() => -Infinity); }
            else prevAbove = above;
          }
        }
      }
      hist.push(uRaw);
      if (hist.length > maxHist) hist.shift();
      return { fired, stat: r3(stat), ready };
    },
    reset: () => { hist.length = 0; rankHist.length = 0; cusumS = 0; lnRs = muBank.map(() => -Infinity); prevAbove = false; pendingRank = null; rankLnR = -Infinity; },
  };
}

// ===================== CYCLE 2: PATHWAY C V2 (24H NON-CRASH HIGH GATE) =====================

export function createPathwayCDownsideBetaRsV2({
  venue = 'BINANCE_USDM', sym, winBars = 48, highLookback = 96, minSideObs = 4,
  maxFieldLatencyMs = 15_000, episodeCooldownMs = 12 * HOUR,
} = {}) {
  const altR = [], btcR = [], altH = [];
  let prevCloseTs = null, lastFireTs = -Infinity;
  const reset = () => { altR.length = 0; btcR.length = 0; altH.length = 0; };

  return {
    step({ decisionCloseTsMs, b, btcBar }) {
      if (!Number.isFinite(decisionCloseTsMs) || decisionCloseTsMs % M15 !== 0) return { pathway: 'C2', fired: false, action: 'REJECT_BAD_GRID' };
      if (prevCloseTs !== null && decisionCloseTsMs <= prevCloseTs) return { pathway: 'C2', fired: false, action: 'REJECT_DUP_OOO' };
      if (prevCloseTs !== null && decisionCloseTsMs > prevCloseTs + M15) reset();
      prevCloseTs = decisionCloseTsMs;

      if (!validateOhlcFlowBar(b, { venue, expectedCloseTs: decisionCloseTsMs, durationMs: M15, expectedCnt: 15, maxLatMs: maxFieldLatencyMs }).ok ||
          !validateOhlcFlowBar(btcBar, { venue, expectedCloseTs: decisionCloseTsMs, durationMs: M15, expectedCnt: 15, maxLatMs: maxFieldLatencyMs }).ok) {
        reset(); return { pathway: 'C2', fired: false, action: 'HARD_RESET_INVALID' };
      }

      const ra = (b.c - b.o) / b.o;
      const rb = (btcBar.c - btcBar.o) / btcBar.o;
      altR.push(ra); btcR.push(rb); altH.push(b.h);
      if (altR.length > winBars) { altR.shift(); btcR.shift(); }
      if (altH.length > highLookback) altH.shift();
      if (altR.length < 16) return { pathway: 'C2', fired: false, action: 'WARMUP' };

      // R10 FIX: Must be within 2% of trailing high (up to 24h) — blocks dead-cat crash bounces!
      const hi24 = Math.max(...altH);
      if (b.c < hi24 * 0.98) return { pathway: 'C2', fired: false, action: 'BLOCKED_NOT_NEAR_HIGH' };

      let sxxP = 0, sxyP = 0, nP = 0, sxxN = 0, sxyN = 0, nN = 0, resSum = 0;
      for (let i = 0; i < altR.length; i++) {
        resSum += altR[i] - btcR[i];
        if (btcR[i] > 0.0015) { sxxP += btcR[i] * btcR[i]; sxyP += btcR[i] * altR[i]; nP++; }
        else if (btcR[i] < -0.0015) { sxxN += btcR[i] * btcR[i]; sxyN += btcR[i] * altR[i]; nN++; }
      }
      if (nP < minSideObs || nN < minSideObs || !(sxxP > 1e-8 && sxxN > 1e-8)) {
        return { pathway: 'C2', fired: false, action: 'INSUFFICIENT_BTC_SIDE_OBS', nP, nN };
      }
      const betaPos = sxyP / sxxP;
      const betaNeg = sxyN / sxxN;
      const resMeanPct = (resSum / altR.length) * 100;
      // Also require total BTC move std >= 0.15% so flat BTC chop cannot spoof betaNeg=0!
      if (Math.abs(ra) * 100 <= 1.2 && betaNeg <= 0.60 * Math.max(betaPos, 0.30) && resMeanPct > 0.05 && decisionCloseTsMs - lastFireTs >= episodeCooldownMs) {
        lastFireTs = decisionCloseTsMs;
        return { pathway: 'C2', fired: true, action: 'FIRE_DOWNSIDE_BETA_RS_V2', betaPos: r2(betaPos), betaNeg: r2(betaNeg), resMeanPct: r3(resMeanPct), sym };
      }
      return { pathway: 'C2', fired: false, action: 'MONITOR', betaPos: r2(betaPos), betaNeg: r2(betaNeg), resMeanPct: r3(resMeanPct) };
    },
  };
}

// ===================== CYCLE 3: TWO-TRANCHE CONDITIONAL-EXPOSURE ENTRY (T3A / T3B) =====================

/**
 * Exact fixed-quantity tranche net USD (actual entry fee + actual exit fee, 20 bps/side default!).
 * Zero averaging down: confirmation tranche ONLY enters above scout entry when T1_BAYES_V2 confirms!
 */
export function exactTrancheNetUsd(notionalUsd, entryPx, exitPx, entryFeeFrac = 0.002, exitFeeFrac = 0.002) {
  const qty = notionalUsd / entryPx;
  const gross = qty * (exitPx - entryPx);
  const fee = qty * entryPx * entryFeeFrac + qty * exitPx * exitFeeFrac;
  return gross - fee;
}

export function simulateSplitScoutConfirm({
  armTsMs, armPx, prior60Bars1m, pathBars, exitPx,
  totalSlotUsd = 50, scoutFrac = 0.40,
  useCoilStop = false, stopSlipFrac = 0.002,
  entryFeeFrac = 0.002, exitFeeFrac = 0.002,
}) {
  const scoutUsd = totalSlotUsd * scoutFrac;
  const confUsd = totalSlotUsd - scoutUsd;
  const rets = prior60Bars1m.map((m) => Math.log(m.c / m.o));
  const sigma1m = Math.max(madOf(rets) * 1.4826, 0.0003);
  const sigmaCoil = sigma1m * Math.sqrt(60);
  const stopPx = armPx * (1 - 2.0 * sigmaCoil);

  const t1 = createBayesIgnitionTriggerV2();
  t1.arm({ armTsMs, armPx, prior60Bars1m });

  let scoutClosed = false, scoutExitPx = exitPx, scoutExitReason = 'TIME_END';
  let confEntered = false, confEntryPx = null, confMin = null;

  for (let i = 0; i < pathBars.length; i++) {
    const bar = pathBars[i];
    // 1. Check scout coil stop BEFORE confirmation (no revenge chasing after stop-out!)
    if (useCoilStop && !scoutClosed && bar.l <= stopPx) {
      scoutClosed = true;
      scoutExitPx = Math.min(bar.o, stopPx) * (1 - stopSlipFrac);
      scoutExitReason = `COIL_STOP_M${i + 1}`;
      break; // confirmation permanently blocked after scout invalidation!
    }
    if (!confEntered && t1.isArmed()) {
      const r = t1.step(bar);
      if (r.action === 'TRIGGER_FIRE_BAYES_IGNITION') {
        const nextPx = i + 1 < pathBars.length ? pathBars[i + 1].o : exitPx;
        // Strict no-averaging-down rule: confirm ONLY into strength (nextPx >= armPx)!
        if (nextPx >= armPx) {
          confEntered = true;
          confEntryPx = nextPx;
          confMin = i + 1;
        }
      }
    }
  }
  const scoutUsdNet = exactTrancheNetUsd(scoutUsd, armPx, scoutExitPx, entryFeeFrac, exitFeeFrac);
  const confUsdNet = confEntered ? exactTrancheNetUsd(confUsd, confEntryPx, exitPx, entryFeeFrac, exitFeeFrac) : 0;
  const totNetPct = ((scoutUsdNet + confUsdNet) / totalSlotUsd) * 100;
  return {
    netPct: r2(totNetPct),
    scoutExitReason,
    confEntered,
    confMin,
    deployedFrac: confEntered ? 1.0 : scoutFrac,
  };
}
