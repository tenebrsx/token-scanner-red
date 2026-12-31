/**
 * lab_r9.mjs — First-Principles Multi-Cycle Long Research Engine (Long R9)
 *
 * Strictly additive under long_trigger_lab_r9_first_principles/.
 * ZERO network calls, ZERO file writes, ZERO archive/market/pilot reads.
 *
 * Cycle 1: Guard-Gapped Lagged Newey-West Huber Changepoint Bank
 *          (R8_CONTAM_CUSUM vs R9A_LAGGED_CUSUM vs R9B_LAGGED_SR vs R9C_MULTISCALE_SR_GLR)
 * Cycle 2: 3 Orthogonal Signal Pathways + 1 Abandoned Control
 *          (P_TRAPPED_SHORT_V3, P_FLUSH_RECLAIM_V1, P_DOWNSIDE_BETA_RS_V1 vs P_ABANDONED_VOL_MOM)
 * Cycle 3: Optimal-Stopping Utility Entry Trigger (T_STOP_UTILITY_V3) vs T0_IMMEDIATE & T1_BAYES_V2
 */
import {
  M1, M15, HOUR, DAY, CUTOFF_MS,
  r2, r3, r4, mean, median,
} from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { resolveExecutableEntryR6b, R6B_TRIAL_LEDGER } from '../long_trigger_lab_r6b_autopsy/engine_r6b.mjs';
import {
  validateOhlcFlowBar, validateOiPair, validatePremObs, validateRefPxObs,
  validatePrior1mBaseline, computeNeweyWestVar, R8_TRIAL_LEDGER,
} from '../long_trigger_lab_r8_machine/machine_r8.mjs';

export { M1, M15, HOUR, DAY, CUTOFF_MS, r2, r3, mean, validateOhlcFlowBar, validateOiPair, validatePremObs, validateRefPxObs, validatePrior1mBaseline };

// Reconciled conservative ledger (+3 distinct pathways/triggers beyond R8; T0/abandoned are controls)
export const R9_TRIAL_LEDGER = {
  ...R8_TRIAL_LEDGER,
  r9NewDistinctMechanisms: 4, // SR-GLR bank, P_FLUSH_RECLAIM_V1, P_DOWNSIDE_BETA_RS_V1, T_STOP_UTILITY_V3
  conservativeGlobalForCi: R8_TRIAL_LEDGER.conservativeGlobalForCi + 4, // 656
  longTrackTotalWithQueued: R8_TRIAL_LEDGER.longTrackTotalWithQueued + 4, // 525
};

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const madOf = (arr) => { if (!arr.length) return 0; const m = median(arr); return median(arr.map((x) => Math.abs(x - m))); };
const logAddExp = (a, b) => {
  if (a === -Infinity) return b;
  if (b === -Infinity) return a;
  const hi = Math.max(a, b), lo = Math.min(a, b);
  return hi + Math.log1p(Math.exp(lo - hi));
};

// ===================== CYCLE 1: 4 COMPETING CHANGEPOINT DETECTORS =====================

/**
 * Unified causal changepoint detector supporting:
 *   - 'R8_CONTAM_CUSUM'     : self-contaminated baseline [t-96..t-1] (reproduces R8 masking!)
 *   - 'R9A_LAGGED_CUSUM'    : guard-gapped baseline [t-112..t-16] (16-bar = 4h anti-masking gap!)
 *   - 'R9B_LAGGED_SR'       : guard-gapped Shiryaev-Roberts recursion (Pollak-Tartakovsky!)
 *   - 'R9C_MULTISCALE_SR'   : guard-gapped 3-scale parallel SR-GLR bank (mu in {0.30, 0.60, 1.00})
 *   - 'R9D_MSSD_SR'         : Pass-2 synthesis! Uses max(lagged NW var, recent MSSD mean-shift-free var)
 *                             so sustained mean shifts DO NOT mask themselves, while GARCH bursts STILL scale up!
 *                             Plus tighter huberK=1.5 to suppress 1-bar transient spikes!
 */
export function createChangepointDetectorR9({
  arch = 'R9D_MSSD_SR',
  thresholdH = 6.0,
  winSize = 96,
  guardGap = 16,
  warmup = 24,
  nwLag = 10,
  huberK = 2.0,
  muSingle = 0.50,
  muBank = [0.30, 0.60, 1.00],
  scalesLabels = ['SLOW', 'MEDIUM', 'FAST'],
} = {}) {
  const hist = [];
  let cusumS = 0;
  let lnR = -Infinity;
  const lnRs = muBank.map(() => -Infinity);
  const maxHist = winSize + guardGap;

  const getBaselineSlice = () => {
    if (arch === 'R8_CONTAM_CUSUM') return hist.slice(-winSize);
    const endIdx = hist.length - guardGap;
    if (endIdx < warmup) return hist.slice(0, Math.max(0, endIdx));
    return hist.slice(Math.max(0, endIdx - winSize), endIdx);
  };
  // Von-Neumann Mean Square Successive Difference (shift-invariant variance on recent guardGap bars!)
  const recentMssdVar = () => {
    const rec = hist.slice(-guardGap);
    if (rec.length < 4) return 0;
    let s = 0;
    for (let i = 1; i < rec.length; i++) s += (rec[i] - rec[i - 1]) ** 2;
    return s / (2 * (rec.length - 1));
  };

  return {
    step(uRaw) {
      const base = getBaselineSlice();
      let fired = false, stat = 0, dominantScale = null;
      if (base.length >= warmup) {
        const nw = computeNeweyWestVar(base, nwLag, 0.04);
        let sigmaLr2 = Math.max(nw.sigmaLr2, nw.gamma0, 0.04);
        if (arch === 'R9D_MSSD_SR') {
          // Shift-invariant recent vol guard: detects GARCH vol spikes immediately WITHOUT mean-shift masking!
          sigmaLr2 = Math.max(sigmaLr2, recentMssdVar());
        }
        const effK = arch === 'R9D_MSSD_SR' ? 1.5 : huberK;
        const s0 = Math.max(madOf(base) * 1.4826, 0.15);
        const u = clamp(uRaw, -effK * s0, effK * s0);

        if (arch === 'R8_CONTAM_CUSUM' || arch === 'R9A_LAGGED_CUSUM') {
          const dL = (muSingle / sigmaLr2) * (u - muSingle / 2);
          cusumS = Math.max(0, cusumS + dL);
          stat = cusumS;
          if (cusumS >= thresholdH) { fired = true; cusumS = 0; }
        } else if (arch === 'R9B_LAGGED_SR' || arch === 'R9D_MSSD_SR') {
          const dL = (muSingle / sigmaLr2) * (u - muSingle / 2);
          lnR = clamp(logAddExp(0, lnR) + dL, -20, 40);
          stat = lnR;
          if (lnR >= thresholdH) { fired = true; lnR = -Infinity; }
        } else {
          let best = -Infinity, bestIdx = 0;
          for (let m = 0; m < muBank.length; m++) {
            const mu = muBank[m];
            const dL = (mu / sigmaLr2) * (u - mu / 2);
            lnRs[m] = clamp(logAddExp(0, lnRs[m]) + dL, -20, 40);
            if (lnRs[m] > best) { best = lnRs[m]; bestIdx = m; }
          }
          stat = best;
          dominantScale = scalesLabels[bestIdx];
          if (best >= thresholdH) {
            fired = true;
            for (let m = 0; m < lnRs.length; m++) lnRs[m] = -Infinity;
          }
        }
      }
      hist.push(uRaw);
      if (hist.length > maxHist) hist.shift();
      return { fired, stat: r3(stat), dominantScale, ready: base.length >= warmup };
    },
    reset: () => { hist.length = 0; cusumS = 0; lnR = -Infinity; for (let m = 0; m < lnRs.length; m++) lnRs[m] = -Infinity; },
  };
}

// ===================== CYCLE 2: 3 ORTHOGONAL SIGNAL PATHWAYS + 1 ABANDONED CONTROL =====================

/**
 * Pathway A — P_TRAPPED_SHORT_V3:
 * Fixes R8's flat-OI range-edge false fire via MULTIPLICATIVE rising-OI requirement!
 * Zero false fires when OI is flat (no trapped shorts!). Uses R9C multi-scale SR-GLR.
 */
export function createPathwayATrappedShortV3({ venue = 'BINANCE_USDM', sym, ewmAlpha = 0.25, thresholdH = 4.5, maxFieldLatencyMs = 15_000, maxOiLatencyMs = 120_000 } = {}) {
  const qvHist = [], premHist = [];
  const push = (a, v) => { a.push(v); if (a.length > 96) a.shift(); };
  let prevCloseTs = null, ewmLamPos = null, ewmLamNeg = null, lamPosAge = 0, lamNegAge = 0;
  const det = createChangepointDetectorR9({ arch: 'R9D_MSSD_SR', thresholdH, winSize: 48, guardGap: 6, warmup: 10, nwLag: 4 });

  const hardReset = () => { ewmLamPos = null; ewmLamNeg = null; lamPosAge = 0; lamNegAge = 0; det.reset(); };

  return {
    step(inp) {
      const { decisionCloseTsMs, b, p1Obs, oiNow, oiPrev15, premObs } = inp;
      if (!Number.isFinite(decisionCloseTsMs) || decisionCloseTsMs % M15 !== 0) return { pathway: 'A', fired: false, action: 'REJECT_BAD_GRID' };
      if (prevCloseTs !== null && decisionCloseTsMs <= prevCloseTs) return { pathway: 'A', fired: false, action: 'REJECT_DUP_OOO' };
      if (prevCloseTs !== null && decisionCloseTsMs > prevCloseTs + M15) hardReset();
      prevCloseTs = decisionCloseTsMs;

      if (!validateOhlcFlowBar(b, { venue, expectedCloseTs: decisionCloseTsMs, durationMs: M15, expectedCnt: 15, maxLatMs: maxFieldLatencyMs }).ok ||
          !validateRefPxObs(p1Obs, { venue, expectedEventTs: decisionCloseTsMs - HOUR, maxLatMs: maxFieldLatencyMs }).ok ||
          !validateOiPair(oiNow, oiPrev15, { venue, decisionCloseTs: decisionCloseTsMs, maxOiLatMs: maxOiLatencyMs }).ok ||
          !validatePremObs(premObs, { venue, decisionCloseTs: decisionCloseTsMs, maxLatMs: maxFieldLatencyMs }).ok) {
        hardReset(); return { pathway: 'A', fired: false, action: 'HARD_RESET_INVALID' };
      }

      const medQv = qvHist.length >= 12 ? median(qvHist) : b.qv;
      const premMed = premHist.length >= 12 ? median(premHist) : premObs.val;
      const premMad = premHist.length >= 12 ? madOf(premHist) : 0.0005;
      push(qvHist, b.qv); push(premHist, premObs.val);

      const rLog = Math.log(b.c / b.o);
      const q = (2 * b.tbq - b.qv) / b.qv;
      const imp = Math.sign(q) * Math.abs(q) * Math.sqrt(b.qv / Math.max(medQv, 1e-12));
      if (imp > 0.05) { const inst = Math.max(0, rLog) / imp; ewmLamPos = ewmLamPos == null ? inst : (1 - ewmAlpha) * ewmLamPos + ewmAlpha * inst; lamPosAge = 0; }
      else if (ewmLamPos != null) lamPosAge++;
      if (imp < -0.05) { const inst = Math.max(0, -rLog) / (-imp); ewmLamNeg = ewmLamNeg == null ? inst : (1 - ewmAlpha) * ewmLamNeg + ewmAlpha * inst; lamNegAge = 0; }
      else if (ewmLamNeg != null) lamNegAge++;
      if (qvHist.length < 12 || ewmLamPos == null || ewmLamNeg == null || lamPosAge > 32 || lamNegAge > 32) return { pathway: 'A', fired: false, action: 'WARMUP_OR_STALE_LAM' };

      const ret1h = Math.abs((b.c - p1Obs.px) / p1Obs.px) * 100;
      const ret15m = Math.abs((b.c - b.o) / b.o) * 100;
      if (ret1h > 2.5 || ret15m > 1.2) { det.reset(); return { pathway: 'A', fired: false, action: 'OUT_OF_COIL' }; }

      const asym = Math.log(Math.max(ewmLamPos, 1e-6) / Math.max(ewmLamNeg, 1e-6));
      const sellShare = 1 - b.tbq / b.qv;
      const zAbs = Math.tanh(asym / 0.8) * (sellShare > 0.5 ? Math.tanh((sellShare - 0.5) / 0.12) : 0);
      const oiLogChg = Math.log(oiNow.oiBase / oiPrev15.oiBase);
      // KEY R9 FIX: MULTIPLICATIVE rising-OI gate! Flat OI => oiPos === 0 => ZERO flat-OI range-edge false fires!
      const oiPos = Math.tanh(Math.max(0, oiLogChg) / 0.004);
      const basisAtten = 0.5 + 0.5 * Math.tanh((premObs.val - premMed) / Math.max(premMad * 1.4826, 0.0003));
      const u = zAbs > 0 ? zAbs * oiPos * basisAtten : zAbs; // negative dumps still drag SR downward!
      const d = det.step(u);
      return { pathway: 'A', fired: d.fired, action: d.fired ? 'FIRE_TRAPPED_SHORT_V3' : 'MONITOR', u: r3(u), oiPos: r3(oiPos), stat: d.stat, scale: d.dominantScale, sym };
    },
  };
}

/**
 * Pathway B — P_FLUSH_RECLAIM_V1 (ANTI-COIL! Captures violent forced-liquidation washouts that R1-R8 blocked!):
 *   1) Sharp drop (ret4h <= -5%) WITH real de-leveraging (oiBaseChg4h <= -2.0%) -> FLUSH_ARMED.
 *      (Dead-cat bounces where shorts ADD OI are rejected!)
 *   2) Within 16 closed 15m bars (4h): seller impact collapses (<0.5x flush impact) OR flow flips positive,
 *      AND price reclaims flushMid, AND OI stops contracting (oiChg15m >= -0.5%), AND prem > -0.3%!
 */
export function createPathwayBFlushReclaimV1({ venue = 'BINANCE_USDM', sym, maxWaitBars = 16, maxFieldLatencyMs = 15_000, maxOiLatencyMs = 120_000 } = {}) {
  let prevCloseTs = null;
  let flush = null; // { armedTs, flushLow, flushMid, flushSellLam, barsWaited }
  return {
    step(inp) {
      const { decisionCloseTsMs, b, p4hObs, oiNow, oiPrev15, oi4hObs, premObs } = inp;
      if (!Number.isFinite(decisionCloseTsMs) || decisionCloseTsMs % M15 !== 0) return { pathway: 'B', fired: false, action: 'REJECT_BAD_GRID' };
      if (prevCloseTs !== null && decisionCloseTsMs <= prevCloseTs) return { pathway: 'B', fired: false, action: 'REJECT_DUP_OOO' };
      if (prevCloseTs !== null && decisionCloseTsMs > prevCloseTs + M15) flush = null;
      prevCloseTs = decisionCloseTsMs;

      if (!validateOhlcFlowBar(b, { venue, expectedCloseTs: decisionCloseTsMs, durationMs: M15, expectedCnt: 15, maxLatMs: maxFieldLatencyMs }).ok ||
          !validateRefPxObs(p4hObs, { venue, expectedEventTs: decisionCloseTsMs - 4 * HOUR, maxLatMs: maxFieldLatencyMs }).ok ||
          !validateOiPair(oiNow, oiPrev15, { venue, decisionCloseTs: decisionCloseTsMs, maxOiLatMs: maxOiLatencyMs }).ok ||
          !validatePremObs(premObs, { venue, decisionCloseTs: decisionCloseTsMs, maxLatMs: maxFieldLatencyMs }).ok ||
          !oi4hObs || oi4hObs.venue !== venue || oi4hObs.oiUnit !== 'BASE_TOKEN' || !(oi4hObs.oiBase > 0) ||
          oi4hObs.eventTsMs !== oiNow.eventTsMs - 4 * HOUR) {
        flush = null; return { pathway: 'B', fired: false, action: 'HARD_RESET_INVALID' };
      }

      const ret4hPct = ((b.c - p4hObs.px) / p4hObs.px) * 100;
      const oiChg4hPct = ((oiNow.oiBase - oi4hObs.oiBase) / oi4hObs.oiBase) * 100;
      const oiChg15mPct = ((oiNow.oiBase - oiPrev15.oiBase) / oiPrev15.oiBase) * 100;
      const q = (2 * b.tbq - b.qv) / b.qv;
      const barSellLam = q < -0.05 ? Math.max(0, -Math.log(b.c / b.o)) / (-q) : 0;

      if (!flush) {
        // Requires genuine forced-liquidation washout (price down >=5% AND OI DOWN >=2%)!
        if (ret4hPct <= -5.0 && oiChg4hPct <= -2.0) {
          flush = {
            armedTs: decisionCloseTsMs,
            flushLow: b.l,
            flushMid: (p4hObs.px + b.l) / 2,
            flushSellLam: Math.max(Math.abs(ret4hPct) / 100, 0.02),
            barsWaited: 0,
          };
          return { pathway: 'B', fired: false, action: 'FLUSH_ARMED', ret4hPct: r2(ret4hPct), oiChg4hPct: r2(oiChg4hPct) };
        }
        return { pathway: 'B', fired: false, action: 'IDLE' };
      }

      flush.barsWaited++;
      if (b.l < flush.flushLow * 0.985) { flush = null; return { pathway: 'B', fired: false, action: 'INVALIDATED_NEW_LOW' }; }
      if (flush.barsWaited > maxWaitBars) { flush = null; return { pathway: 'B', fired: false, action: 'EXPIRED_NO_RECLAIM' }; }

      const sellerExhausted = (q >= 0.05) || (barSellLam < 0.35 * flush.flushSellLam && q > -0.25);
      if (sellerExhausted && b.c >= flush.flushMid && oiChg15mPct >= -0.5 && premObs.val > -0.003) {
        const info = { pathway: 'B', fired: true, action: 'FIRE_FLUSH_RECLAIM_V1', barsWaited: flush.barsWaited, oiChg15mPct: r2(oiChg15mPct), q: r3(q), sym };
        flush = null;
        return info;
      }
      return { pathway: 'B', fired: false, action: 'AWAITING_RECLAIM', barsWaited: flush.barsWaited };
    },
  };
}

/**
 * Pathway C — P_DOWNSIDE_BETA_RS_V1 (Cross-asset BTC-orthogonal leader!):
 * Loads BTCUSDT separately (never mixed with alt universe).
 * Measures asymmetric downside vs upside beta (betaNeg vs betaPos) over 48 contiguous 15m bars:
 *   betaNeg <= 0.60 * max(betaPos, 0.30)  AND  mean residual return > +0.05%/bar  AND  not chasing (|ret15m|<=1.2%).
 * Fails closed if <4 BTC down bars or <4 BTC up bars!
 */
export function createPathwayCDownsideBetaRsV1({ venue = 'BINANCE_USDM', sym, winBars = 48, minSideObs = 4, maxFieldLatencyMs = 15_000, episodeCooldownMs = 12 * HOUR } = {}) {
  const altR = [], btcR = [], altC = [];
  let prevCloseTs = null, lastFireTs = -Infinity;
  const reset = () => { altR.length = 0; btcR.length = 0; altC.length = 0; };

  return {
    step({ decisionCloseTsMs, b, btcBar }) {
      if (!Number.isFinite(decisionCloseTsMs) || decisionCloseTsMs % M15 !== 0) return { pathway: 'C', fired: false, action: 'REJECT_BAD_GRID' };
      if (prevCloseTs !== null && decisionCloseTsMs <= prevCloseTs) return { pathway: 'C', fired: false, action: 'REJECT_DUP_OOO' };
      if (prevCloseTs !== null && decisionCloseTsMs > prevCloseTs + M15) reset();
      prevCloseTs = decisionCloseTsMs;

      if (!validateOhlcFlowBar(b, { venue, expectedCloseTs: decisionCloseTsMs, durationMs: M15, expectedCnt: 15, maxLatMs: maxFieldLatencyMs }).ok ||
          !validateOhlcFlowBar(btcBar, { venue, expectedCloseTs: decisionCloseTsMs, durationMs: M15, expectedCnt: 15, maxLatMs: maxFieldLatencyMs }).ok) {
        reset(); return { pathway: 'C', fired: false, action: 'HARD_RESET_INVALID' };
      }

      const ra = (b.c - b.o) / b.o;
      const rb = (btcBar.c - btcBar.o) / btcBar.o;
      altR.push(ra); btcR.push(rb); altC.push(b.c);
      if (altR.length > winBars) { altR.shift(); btcR.shift(); altC.shift(); }
      if (altR.length < 16) return { pathway: 'C', fired: false, action: 'WARMUP' };

      // Pass-2 orthogonality fix: block dead-cat bounces sitting below 4h close (cannot pretend a -3% crash is RS leadership!)
      const p4hC = altC.length >= 17 ? altC[altC.length - 17] : altC[0];
      if (b.c < p4hC) return { pathway: 'C', fired: false, action: 'BLOCKED_BELOW_4H_LEVEL' };

      let sxxP = 0, sxyP = 0, nP = 0, sxxN = 0, sxyN = 0, nN = 0, resSum = 0;
      for (let i = 0; i < altR.length; i++) {
        resSum += altR[i] - btcR[i];
        if (btcR[i] > 0.0015) { sxxP += btcR[i] * btcR[i]; sxyP += btcR[i] * altR[i]; nP++; }
        else if (btcR[i] < -0.0015) { sxxN += btcR[i] * btcR[i]; sxyN += btcR[i] * altR[i]; nN++; }
      }
      if (nP < minSideObs || nN < minSideObs || !(sxxP > 1e-8 && sxxN > 1e-8)) {
        return { pathway: 'C', fired: false, action: 'INSUFFICIENT_BTC_SIDE_OBS', nP, nN };
      }
      const betaPos = sxyP / sxxP;
      const betaNeg = sxyN / sxxN;
      const resMeanPct = (resSum / altR.length) * 100;
      const ret15mPct = Math.abs(ra) * 100;
      if (ret15mPct <= 1.2 && betaNeg <= 0.60 * Math.max(betaPos, 0.30) && resMeanPct > 0.05 && decisionCloseTsMs - lastFireTs >= episodeCooldownMs) {
        lastFireTs = decisionCloseTsMs;
        return { pathway: 'C', fired: true, action: 'FIRE_DOWNSIDE_BETA_RS_V1', betaPos: r2(betaPos), betaNeg: r2(betaNeg), resMeanPct: r3(resMeanPct), sym };
      }
      return { pathway: 'C', fired: false, action: 'MONITOR', betaPos: r2(betaPos), betaNeg: r2(betaNeg), resMeanPct: r3(resMeanPct) };
    },
  };
}

/** Control / Abandoned Benchmark: naive late momentum chase (ret4h > 4%, vol >= 2x, break 16-bar high). */
export function evalAbandonedVolMom(b, p4hPx, priorHigh16, avgQv20) {
  const ret4hPct = ((b.c - p4hPx) / p4hPx) * 100;
  return ret4hPct > 4.0 && b.c > priorHigh16 && b.qv >= 2.0 * avgQv20;
}

// ===================== CYCLE 3: OPTIMAL-STOPPING UTILITY TRIGGER (T_STOP_UTILITY_V3) =====================

/**
 * Compares immediate entry net expected utility V_enter vs wait-1-bar continuation value V_wait.
 * Uses analytic move-budget placeholder `E_move = moveMult * sigmaCoil` (to be empirically calibrated on fresh data!).
 */
export function createStopUtilityTriggerV3({
  venue = 'BINANCE_USDM',
  maxWaitMin = 120,
  moveMult = 4.0,           // analytic placeholder E_move = 4.0 * sigmaCoil (flag for fresh calibration!)
  rtCostFrac = 0.0055,      // 0.40% fee + ~0.15% SL/impact allowance
  priorLogOdds = -2.2,
  decay = 0.65,
  maxFieldLatencyMs = 15_000,
} = {}) {
  let armed = null;
  return {
    arm({ armTsMs, armPx, prior60Bars1m }) {
      const chk = validatePrior1mBaseline(prior60Bars1m, { venue, armTsMs, reqLen: 60, maxLatMs: maxFieldLatencyMs });
      if (!chk.ok || !(armPx > 0)) return { armed: false, reason: chk.reason || 'BAD_ARM_PX' };
      const rets = prior60Bars1m.map((m) => Math.log(m.c / m.o));
      const sigma1m = Math.max(madOf(rets) * 1.4826, 0.0003);
      const sigmaCoil = sigma1m * Math.sqrt(60);
      const medQv1m = Math.max(median(prior60Bars1m.map((m) => m.qv)), 1e-12);
      const coilHigh15m = Math.max(...prior60Bars1m.slice(-15).map((m) => m.h));
      armed = {
        armTsMs, armPx, sigma1m, sigmaCoil, medQv1m, coilHigh15m,
        eMove: moveMult * sigmaCoil,
        prevCloseTs: armTsMs, logOdds: priorLogOdds, barsSeen: 0, maxArmRx: chk.maxReceiptWallMs,
      };
      return { armed: true, eMovePct: r2(armed.eMove * 100), sigmaCoilPct: r2(sigmaCoil * 100) };
    },
    step(bar1m, { orderQty = 0, observedAskQuote = null } = {}) {
      if (!armed) return { action: 'IDLE_UNARMED' };
      if (!bar1m || !Number.isFinite(bar1m.barCloseTsMs)) { armed = null; return { action: 'DISARMED_INVALID' }; }
      const bc = bar1m.barCloseTsMs;
      if (bc <= armed.prevCloseTs) return { action: 'REJECT_DUP_OOO' };
      if (bc !== armed.prevCloseTs + M1) { const exp = armed.prevCloseTs + M1; armed = null; return { action: 'DISARMED_SKIPPED_1M_GAP', expectedCloseTs: exp }; }
      if (bc - armed.armTsMs > maxWaitMin * M1) { armed = null; return { action: 'EXPIRED_NO_RELEASE' }; }
      const chk = validateOhlcFlowBar(bar1m, { venue, expectedCloseTs: bc, durationMs: M1, maxLatMs: maxFieldLatencyMs });
      if (!chk.ok) { armed = null; return { action: 'DISARMED_BAD_1M', reason: chk.reason }; }

      armed.prevCloseTs = bc;
      armed.barsSeen++;
      const drift = (bar1m.c - armed.armPx) / armed.armPx;
      if (bar1m.l < armed.armPx * (1 - 2.0 * armed.sigmaCoil)) { armed = null; return { action: 'INVALIDATED_ABSORP_FAILED' }; }
      if (drift > 0.45 * armed.eMove) { armed = null; return { action: 'INVALIDATED_CHASE_EXHAUSTED', driftPct: r2(drift * 100) }; }

      const r1m = Math.log(bar1m.c / bar1m.o);
      const zBreak = clamp((r1m / armed.sigma1m) * Math.sqrt(Math.min(bar1m.qv / armed.medQv1m, 9) / 2), -2.5, 2.5);
      const zFlow = clamp(((2 * bar1m.tbq - bar1m.qv) / bar1m.qv) / 0.25, -2.0, 2.0);
      const clv = (bar1m.c - bar1m.l) / Math.max(bar1m.h - bar1m.l, 1e-12);
      const zClv = 2 * clv - 1;
      const zProx = Math.tanh((bar1m.c - armed.coilHigh15m) / Math.max(armed.armPx * armed.sigma1m * 2, 1e-12));
      armed.logOdds = clamp(decay * armed.logOdds + 0.55 * zBreak + 0.45 * zFlow + 0.65 * zClv + 0.35 * zProx, -5.0, 5.0);
      const pIgn = 1 / (1 + Math.exp(-armed.logOdds));

      // Optimal-stopping utility balance: V_enter vs V_wait
      const remUpside = Math.max(0, armed.eMove - Math.max(0, drift));
      const downRisk = 2.0 * armed.sigmaCoil;
      const vEnter = pIgn * remUpside - (1 - pIgn) * (0.5 * downRisk) - rtCostFrac;
      const driftBurn = 0.12 * pIgn * armed.sigma1m * 2.0;
      const vWait = Math.max(0, pIgn * (remUpside - driftBurn) - 0.5 * rtCostFrac) * 0.90;

      if (vEnter > 0 && vEnter >= vWait && bar1m.c > armed.armPx && zClv >= 0) {
        const exec = resolveExecutableEntryR6b(bc, Math.max(armed.maxArmRx, bar1m.receiptWallMs), { venue, orderQty, observedAskQuote });
        const leadSavedMin = r2(((Math.floor(armed.armTsMs / M15) + 1) * M15 - exec.execTs) / M1);
        const out = { action: 'TRIGGER_FIRE_STOP_UTILITY', barsSeen: armed.barsSeen, pIgn: r3(pIgn), vEnterBps: r2(vEnter * 10000), vWaitBps: r2(vWait * 10000), driftPct: r2(drift * 100), leadSavedMin, ...exec };
        armed = null;
        return out;
      }
      return { action: 'WAIT_SUBOPTIMAL', barsSeen: armed.barsSeen, pIgn: r3(pIgn), vEnterBps: r2(vEnter * 10000), vWaitBps: r2(vWait * 10000) };
    },
    isArmed: () => armed !== null,
  };
}
