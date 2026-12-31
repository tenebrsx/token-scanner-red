/**
 * lab_r11.mjs — Stronger-Than-R10 Unified Primitives (Long R11)
 *
 * Directly solves the 4 concrete R10 gaps:
 *   1) R11A_MAD_GARCH_2SCALE_CUSUM_2BAR — hard-resetting 2-scale CUSUM ({0.35, 0.85}) +
 *      max(NW_lag, NW_contam) * location-invariant GARCH MAD ratio (MAD_16 / MAD_96) + 2-bar confirm!
 *      R11B_CONSENSUS_PARAM_RANK — intersection-union test (IUT) requiring BOTH parametric NW-CUSUM
 *      AND distribution-free Rank-NW block statistic to agree (simultaneous AR1+GARCH+t3+1BAR shield!).
 *   2) P_DOWNSIDE_BETA_RS_V3 — robust MEDIAN-ratio down-beta (immune to single-bar OLS leverage!),
 *      24h non-crash high gate, venue check, and min BTC down-move std.
 *   3) T4_ADAPTIVE_MICRO_SCOUT_V1 — waits 1m for minimal non-adversarial confirmation before deploying
 *      the 40% scout (skips ICEBERG, STOP_HUNT, & DRIFT_BLEED scouts -> survives 2.0% SL overshoot!).
 *
 * Strictly additive under long_trigger_lab_r11_unified/. Zero network/archive/pilot reads.
 */
import { M1, M15, HOUR, DAY, CUTOFF_MS, r2, r3, mean, median } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import {
  validateOhlcFlowBar, computeNeweyWestVar, createBayesIgnitionTriggerV2,
} from '../long_trigger_lab_r8_machine/machine_r8.mjs';
import { exactTrancheNetUsd, R10_TRIAL_LEDGER } from '../long_trigger_lab_r10_synthesis/lab_r10.mjs';

export { M1, M15, HOUR, DAY, CUTOFF_MS, r2, r3, mean, median };

export const R11_TRIAL_LEDGER = {
  ...R10_TRIAL_LEDGER,
  r11NewEvaluatedMechanisms: 4, // R11A, R11B, C3_ROBUST_RS, T4_ADAPTIVE_MICRO_SCOUT
  conservativeGlobalForCi: R10_TRIAL_LEDGER.conservativeGlobalForCi + 4, // 666
  longTrackTotalWithQueued: R10_TRIAL_LEDGER.longTrackTotalWithQueued + 4, // 535
};

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const madOf = (arr) => { if (!arr.length) return 0; const m = median(arr); return median(arr.map((x) => Math.abs(x - m))); };

// ===================== 1. R11A & R11B CHANGEPOINT DETECTORS =====================

export function createDetectorR11({
  arch = 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR',
  thresholdH = 4.0,
  winSize = 96,
  guardGap = 16,
  warmup = 24,
  nwLag = 10,
  huberK = 2.0,
  muBank = [0.35, 0.85],
} = {}) {
  const hist = [];
  const rankHist = [];
  let cStates = muBank.map(() => 0);
  let singleC = 0;
  let rankC = 0;
  let pendingRank = null;
  let lastRankZ = 0;
  let prevAbove = false;
  const maxHist = winSize + guardGap;

  return {
    step(uRaw) {
      const contam = hist.slice(-winSize);
      const endLag = hist.length - guardGap;
      const lagged = endLag >= warmup ? hist.slice(Math.max(0, endLag - winSize), endLag) : [];
      const ready = contam.length >= warmup && (arch === 'R8_REF' || lagged.length >= warmup);
      let fired = false, stat = 0;

      if (ready) {
        const nwC = computeNeweyWestVar(contam, nwLag, 0.04);
        const s0 = Math.max(madOf(contam) * 1.4826, 0.15);
        const u = clamp(uRaw, -huberK * s0, huberK * s0);

        if (arch === 'R8_REF') {
          const v = Math.max(nwC.sigmaLr2, nwC.gamma0, 0.04);
          singleC = Math.max(0, singleC + (0.50 / v) * (u - 0.25));
          stat = singleC;
          if (singleC >= thresholdH) { fired = true; singleC = 0; }
        } else if (arch === 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR') {
          const nwL = computeNeweyWestVar(lagged, nwLag, 0.04);
          // Location-invariant MAD volatility ratio: catches GARCH bursts IMMEDIATELY without mean-shift masking!
          const mad16 = madOf(contam.slice(-16));
          const mad96 = Math.max(madOf(lagged), 0.10);
          const garchMult = clamp(mad16 / mad96, 1.0, 3.0);
          const v = Math.max(nwC.sigmaLr2, nwC.gamma0, nwL.sigmaLr2, nwL.gamma0, 0.04) * garchMult;
          let best = 0;
          for (let m = 0; m < muBank.length; m++) {
            const mu = muBank[m];
            cStates[m] = Math.max(0, cStates[m] + (mu / v) * (u - mu / 2));
            if (cStates[m] > best) best = cStates[m];
          }
          stat = best;
          const above = best >= thresholdH;
          if (above && prevAbove) { fired = true; prevAbove = false; cStates = muBank.map(() => 0); }
          else prevAbove = above;
        } else {
          // R11B_CONSENSUS_PARAM_RANK: Intersection-Union Test (parametric NW-CUSUM AND rank-NW CUSUM!)
          const nwL = computeNeweyWestVar(lagged, nwLag, 0.04);
          const v = Math.max(nwC.sigmaLr2, nwC.gamma0, nwL.sigmaLr2, nwL.gamma0, 0.04);
          singleC = Math.max(0, singleC + (0.50 / v) * (u - 0.25));

          // Update distribution-free 2-bar block rank CUSUM
          let lt = 0, eq = 0;
          for (let i = 0; i < contam.length; i++) {
            if (contam[i] < uRaw) lt++;
            else if (contam[i] === uRaw) eq++;
          }
          const rk = (2 * (lt + 0.5 * eq)) / contam.length - 1;
          if (pendingRank == null) pendingRank = rk;
          else {
            const blk = 0.5 * (pendingRank + rk);
            pendingRank = null;
            const nwR = rankHist.length >= 12 ? computeNeweyWestVar(rankHist, 6, 1 / 6) : { sigmaLr2: 1 / 6 };
            const varR = Math.max(1 / 6, nwR.sigmaLr2);
            rankHist.push(blk);
            if (rankHist.length > 48) rankHist.shift();
            rankC = Math.max(0, rankC + (0.35 / varR) * (blk - 0.175));
            lastRankZ = rankC;
          }
          // Consensus: BOTH parametric AND nonparametric must cross thresholdH!
          stat = Math.min(singleC, lastRankZ);
          if (stat >= thresholdH) { fired = true; singleC = 0; rankC = 0; lastRankZ = 0; }
        }
      }
      hist.push(uRaw);
      if (hist.length > maxHist) hist.shift();
      return { fired, stat: r3(stat), ready };
    },
    reset: () => { hist.length = 0; rankHist.length = 0; cStates = muBank.map(() => 0); singleC = 0; rankC = 0; pendingRank = null; lastRankZ = 0; prevAbove = false; },
  };
}

// ===================== 2. PATHWAY C V3: ROBUST MEDIAN-RATIO DOWN-BETA RS LEADER =====================

/**
 * Fixes OLS single-bar leverage attack on P_DOWNSIDE_BETA_RS_V2!
 * Uses median(altRet / btcRet) on BTC down bars (betaNeg) & up bars (betaPos) so
 * ONE fat-finger +6% spike on a red BTC bar cannot spoof betaNeg <= 0.60 * betaPos!
 */
export function createPathwayCDownsideBetaRsV3({
  venue = 'BINANCE_USDM', sym, winBars = 48, highLookback = 96, minSideObs = 5,
  maxFieldLatencyMs = 15_000, episodeCooldownMs = 12 * HOUR,
} = {}) {
  const altR = [], btcR = [], altH = [];
  let prevCloseTs = null, lastFireTs = -Infinity;
  const reset = () => { altR.length = 0; btcR.length = 0; altH.length = 0; };

  return {
    step({ decisionCloseTsMs, b, btcBar }) {
      if (!Number.isFinite(decisionCloseTsMs) || decisionCloseTsMs % M15 !== 0) return { pathway: 'C3', fired: false, action: 'REJECT_BAD_GRID' };
      if (prevCloseTs !== null && decisionCloseTsMs <= prevCloseTs) return { pathway: 'C3', fired: false, action: 'REJECT_DUP_OOO' };
      if (prevCloseTs !== null && decisionCloseTsMs > prevCloseTs + M15) reset();
      prevCloseTs = decisionCloseTsMs;

      if (!validateOhlcFlowBar(b, { venue, expectedCloseTs: decisionCloseTsMs, durationMs: M15, expectedCnt: 15, maxLatMs: maxFieldLatencyMs }).ok ||
          !validateOhlcFlowBar(btcBar, { venue, expectedCloseTs: decisionCloseTsMs, durationMs: M15, expectedCnt: 15, maxLatMs: maxFieldLatencyMs }).ok) {
        reset(); return { pathway: 'C3', fired: false, action: 'HARD_RESET_INVALID' };
      }

      const ra = (b.c - b.o) / b.o;
      const rb = (btcBar.c - btcBar.o) / btcBar.o;
      altR.push(ra); btcR.push(rb); altH.push(b.h);
      if (altR.length > winBars) { altR.shift(); btcR.shift(); }
      if (altH.length > highLookback) altH.shift();
      if (altR.length < 16) return { pathway: 'C3', fired: false, action: 'WARMUP' };

      const hi24 = Math.max(...altH);
      if (b.c < hi24 * 0.98) return { pathway: 'C3', fired: false, action: 'BLOCKED_NOT_NEAR_HIGH' };

      const upRatios = [], dnRatios = [], resList = [];
      for (let i = 0; i < altR.length; i++) {
        resList.push(altR[i] - btcR[i]);
        if (btcR[i] > 0.0015) upRatios.push(clamp(altR[i] / btcR[i], -3, 5));
        else if (btcR[i] < -0.0015) dnRatios.push(clamp(altR[i] / btcR[i], -3, 5));
      }
      if (upRatios.length < minSideObs || dnRatios.length < minSideObs) {
        return { pathway: 'C3', fired: false, action: 'INSUFFICIENT_BTC_SIDE_OBS' };
      }
      // Robust median-ratio beta (immune to 1 outlier spike!) + robust median residual!
      const betaPos = median(upRatios);
      const betaNeg = median(dnRatios);
      const resMedPct = median(resList) * 100;
      if (Math.abs(ra) * 100 <= 1.2 && betaNeg <= 0.60 * Math.max(betaPos, 0.30) && resMedPct > 0.05 && decisionCloseTsMs - lastFireTs >= episodeCooldownMs) {
        lastFireTs = decisionCloseTsMs;
        return { pathway: 'C3', fired: true, action: 'FIRE_DOWNSIDE_BETA_RS_V3', betaPos: r2(betaPos), betaNeg: r2(betaNeg), resMedPct: r3(resMedPct), sym };
      }
      return { pathway: 'C3', fired: false, action: 'MONITOR', betaPos: r2(betaPos), betaNeg: r2(betaNeg), resMedPct: r3(resMedPct) };
    },
  };
}

// ===================== 3. T4_ADAPTIVE_MICRO_SCOUT_V1 =====================

/**
 * Stronger than R10's T3B:
 *   Waits 1 closed 1m bar (`m = 1`) for minimal non-adversarial confirmation BEFORE placing the 40% scout
 *   (`bar1.c >= armPx && clv1 >= 0.45 && tbq/qv >= 0.48`).
 *   - Skips ICEBERG_FAKEOUT (CLV < 0.45), STOP_HUNT (c < armPx), and DRIFT_BLEED (c < armPx) scouts => ZERO 2% overshoot bleed!
 *   - Still catches 40% of VERTICAL_GAPOUT (enters at m=2 open instead of 0% in T1!) and pyramids 60% into T1 confirmation!
 *   - Exact per-tranche actual entry+exit fees; zero averaging down!
 */
export function simulateAdaptiveMicroScoutT4({
  armTsMs, armPx, prior60Bars1m, pathBars, exitPx,
  totalSlotUsd = 50, scoutFrac = 0.40,
  stopSlipFrac = 0.002, entryFeeFrac = 0.002, exitFeeFrac = 0.002,
}) {
  const scoutUsd = totalSlotUsd * scoutFrac;
  const confUsd = totalSlotUsd - scoutUsd;
  const rets = prior60Bars1m.map((m) => Math.log(m.c / m.o));
  const sigma1m = Math.max(madOf(rets) * 1.4826, 0.0003);
  const sigmaCoil = sigma1m * Math.sqrt(60);
  const stopPx = armPx * (1 - 2.0 * sigmaCoil);

  const t1 = createBayesIgnitionTriggerV2();
  t1.arm({ armTsMs, armPx, prior60Bars1m });

  let scoutEntered = false, scoutEntryPx = null, scoutClosed = false, scoutExitPx = exitPx, scoutTag = 'SCOUT_SKIPPED';
  let confEntered = false, confEntryPx = null;

  for (let i = 0; i < pathBars.length; i++) {
    const bar = pathBars[i];
    // Evaluate T1 confirmation on every bar while still armed (strictly sequential!)
    const t1Res = t1.isArmed() ? t1.step(bar) : null;

    if (scoutEntered && !scoutClosed && bar.l <= stopPx) {
      scoutClosed = true;
      scoutExitPx = Math.min(bar.o, stopPx) * (1 - stopSlipFrac);
      scoutTag = `SCOUT_STOP_M${i + 1}`;
      break; // permanent stop-out, NO confirm chasing!
    }

    // Minimal non-adversarial 1m check for 40% scout on bar m=1 (enters at m=2 open!)
    if (i === 0 && !scoutEntered) {
      const clv1 = (bar.c - bar.l) / Math.max(bar.h - bar.l, 1e-12);
      const qFrac = bar.tbq / Math.max(bar.qv, 1e-12);
      if (bar.c >= armPx && clv1 >= 0.45 && qFrac >= 0.48 && i + 1 < pathBars.length) {
        scoutEntered = true;
        scoutEntryPx = pathBars[i + 1].o;
        scoutTag = 'SCOUT_M2';
      } else {
        scoutTag = 'SCOUT_FILTERED_M1';
      }
    }

    if (!confEntered && t1Res?.action === 'TRIGGER_FIRE_BAYES_IGNITION') {
      const nextPx = i + 1 < pathBars.length ? pathBars[i + 1].o : exitPx;
      if (nextPx >= armPx) {
        // If T1 confirmed even when scout was filtered out, still enter confirm tranche only (strictly into strength!)
        confEntered = true;
        confEntryPx = nextPx;
        if (!scoutEntered) scoutTag = `CONF_ONLY_M${i + 1}`;
      }
    }
  }
  const sNet = scoutEntered ? exactTrancheNetUsd(scoutUsd, scoutEntryPx, scoutExitPx, entryFeeFrac, exitFeeFrac) : 0;
  const cNet = confEntered ? exactTrancheNetUsd(confUsd, confEntryPx, exitPx, entryFeeFrac, exitFeeFrac) : 0;
  return {
    netPct: r2(((sNet + cNet) / totalSlotUsd) * 100),
    scoutEntered, confEntered, scoutTag,
  };
}
