/**
 * machine_r8.mjs — Hardened Chronology, Newey-West Huber-CUSUM Kyle-λ Signal (V2),
 * 2-State Bayesian Log-Odds 1m Ignition Filter (V2), Vol-Adjusted Cost Hurdle,
 * and Exposure-Adjusted Dual-Estimand + Breakdown-Frontier Evaluator (Long R8).
 *
 * Strictly additive under long_trigger_lab_r8_machine/.
 * ZERO network calls, ZERO file writes, ZERO archive/market/pilot reads.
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
import {
  simulatePortfolioR7,
  verifyPartialFirstBarTicks,
  R7_TRIAL_LEDGER,
} from '../long_trigger_lab_r7_free_research/research_r7.mjs';

export { M1, M15, HOUR, DAY, CUTOFF_MS, resolveExecutableEntryR6b, verifyExactFixedQtyFundingR6b, simulatePortfolioR7, verifyPartialFirstBarTicks };

// Reconciled conservative global trial ledger adding R8's 2 upgraded distinct mechanisms
export const R8_TRIAL_LEDGER = {
  ...R7_TRIAL_LEDGER,
  r8NewMechanisms: 2, // S_NW_CUSUM_KYLE_V2 + T_BAYES_IGNITION_V2
  conservativeGlobalForCi: R7_TRIAL_LEDGER.conservativeGlobalForCi + 2, // 652
  longTrackTotalWithQueued: R7_TRIAL_LEDGER.longTrackTotalWithQueued + 2, // 521
};

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const madOf = (arr) => { if (!arr.length) return 0; const m = median(arr); return median(arr.map((x) => Math.abs(x - m))); };
const checkRx = (evTs, rxTs, maxLatMs, skewMs = 2_000) => (
  Number.isFinite(evTs) && Number.isFinite(rxTs) &&
  evTs <= rxTs + skewMs &&
  rxTs - evTs <= maxLatMs
);

// ===================== 1. STRICT CHRONOLOGY & INTEGRITY VALIDATORS =====================

export function validateOhlcFlowBar(b, { venue, expectedCloseTs, durationMs, expectedCnt = null, maxLatMs = 15_000, skewMs = 2_000 }) {
  if (!b || typeof b !== 'object') return { ok: false, reason: 'BAR_MISSING' };
  if (b.venue !== venue) return { ok: false, reason: 'BAR_VENUE_MISMATCH' };
  if (b.isClosed !== true) return { ok: false, reason: 'BAR_UNCLOSED' };
  if (b.barCloseTsMs !== expectedCloseTs || b.barOpenTsMs !== expectedCloseTs - durationMs) {
    return { ok: false, reason: 'BAR_TS_MISALIGNED' };
  }
  if (expectedCnt != null && b.cnt !== expectedCnt) return { ok: false, reason: 'BAR_INCOMPLETE_COUNT' };
  if (!checkRx(b.barCloseTsMs, b.receiptWallMs, maxLatMs, skewMs)) return { ok: false, reason: 'BAR_STALE_OR_FUTURE_RX' };
  const { o, h, l, c, qv, tbq } = b;
  if (![o, h, l, c, qv, tbq].every(Number.isFinite)) return { ok: false, reason: 'BAR_NONFINITE' };
  if (!(o > 0 && h > 0 && l > 0 && c > 0 && qv > 0)) return { ok: false, reason: 'BAR_NONPOSITIVE' };
  if (h < l || h + 1e-12 < Math.max(o, c) || l - 1e-12 > Math.min(o, c)) {
    return { ok: false, reason: 'BAR_OHLC_INCONSISTENT' };
  }
  if (tbq < 0 || tbq > qv * (1 + 1e-6)) return { ok: false, reason: 'BAR_FLOW_INCONSISTENT' };
  return { ok: true, reason: null };
}

export function validateOiPair(oiNow, oiPrev15, { venue, decisionCloseTs, maxOiLatMs = 120_000, maxAgeMs = 10 * M1, skewMs = 2_000 }) {
  if (!oiNow || !oiPrev15) return { ok: false, reason: 'OI_MISSING' };
  if (oiNow.venue !== venue || oiPrev15.venue !== venue) return { ok: false, reason: 'OI_VENUE_MISMATCH' };
  if (oiNow.oiUnit !== 'BASE_TOKEN' || oiPrev15.oiUnit !== 'BASE_TOKEN') return { ok: false, reason: 'OI_UNIT_MISMATCH' };
  if (!(Number.isFinite(oiNow.oiBase) && oiNow.oiBase > 0 && Number.isFinite(oiPrev15.oiBase) && oiPrev15.oiBase > 0)) {
    return { ok: false, reason: 'OI_INVALID_VALUE' };
  }
  if (!Number.isFinite(oiNow.eventTsMs) || !Number.isFinite(oiPrev15.eventTsMs)) return { ok: false, reason: 'OI_MISSING_EVENT_TS' };
  if (oiNow.eventTsMs > decisionCloseTs || oiPrev15.eventTsMs > decisionCloseTs) return { ok: false, reason: 'OI_FUTURE_LEAK' };
  if (decisionCloseTs - oiNow.eventTsMs > maxAgeMs) return { ok: false, reason: 'OI_STALE_AGE' };
  if (oiNow.eventTsMs - oiPrev15.eventTsMs !== M15) return { ok: false, reason: 'OI_SPACING_MISMATCH' };
  if (!checkRx(oiNow.eventTsMs, oiNow.receiptWallMs, maxOiLatMs, skewMs) ||
      !checkRx(oiPrev15.eventTsMs, oiPrev15.receiptWallMs, maxOiLatMs, skewMs)) {
    return { ok: false, reason: 'OI_STALE_OR_FUTURE_RX' };
  }
  return { ok: true, reason: null };
}

export function validatePremObs(premObs, { venue, decisionCloseTs, maxAgeMs = 2 * M1, maxLatMs = 15_000, skewMs = 2_000 }) {
  if (!premObs || typeof premObs !== 'object') return { ok: false, reason: 'PREM_UNTIMESTAMPED_OR_MISSING' };
  if (premObs.venue !== venue) return { ok: false, reason: 'PREM_VENUE_MISMATCH' };
  if (!Number.isFinite(premObs.val) || Math.abs(premObs.val) > 0.20) return { ok: false, reason: 'PREM_INVALID_VALUE' };
  if (!Number.isFinite(premObs.eventTsMs)) return { ok: false, reason: 'PREM_MISSING_EVENT_TS' };
  if (premObs.eventTsMs > decisionCloseTs) return { ok: false, reason: 'PREM_FUTURE_LEAK' };
  if (decisionCloseTs - premObs.eventTsMs > maxAgeMs) return { ok: false, reason: 'PREM_STALE_AGE' };
  if (!checkRx(premObs.eventTsMs, premObs.receiptWallMs, maxLatMs, skewMs)) return { ok: false, reason: 'PREM_STALE_OR_FUTURE_RX' };
  return { ok: true, reason: null };
}

export function validateRefPxObs(obs, { venue, expectedEventTs, maxLatMs = 15_000, skewMs = 2_000 }) {
  if (!obs || typeof obs !== 'object') return { ok: false, reason: 'REFPX_UNTIMESTAMPED_OR_MISSING' };
  if (obs.venue !== venue) return { ok: false, reason: 'REFPX_VENUE_MISMATCH' };
  if (!(Number.isFinite(obs.px) && obs.px > 0)) return { ok: false, reason: 'REFPX_INVALID' };
  if (obs.eventTsMs !== expectedEventTs) return { ok: false, reason: 'REFPX_TS_MISALIGNED' };
  if (!checkRx(obs.eventTsMs, obs.receiptWallMs, maxLatMs, skewMs)) return { ok: false, reason: 'REFPX_STALE_OR_FUTURE_RX' };
  return { ok: true, reason: null };
}

export function validatePrior1mBaseline(bars60, { venue, armTsMs, reqLen = 60, maxLatMs = 15_000 }) {
  if (!Array.isArray(bars60) || bars60.length !== reqLen) return { ok: false, reason: 'BASELINE_WRONG_LEN' };
  let maxRx = -Infinity;
  for (let i = 0; i < reqLen; i++) {
    const expectedCloseTs = armTsMs - (reqLen - 1 - i) * M1;
    const chk = validateOhlcFlowBar(bars60[i], { venue, expectedCloseTs, durationMs: M1, maxLatMs });
    if (!chk.ok) return { ok: false, reason: `BASELINE_${chk.reason}` };
    if (bars60[i].receiptWallMs > maxRx) maxRx = bars60[i].receiptWallMs;
  }
  return { ok: true, reason: null, maxReceiptWallMs: maxRx };
}

// ===================== 2. DEPENDENCE- & TAIL-CORRECTED PAGE-CUSUM (ARL_0 CALIBRATED!) =====================

/**
 * Causal Newey-West Bartlett long-run variance estimator with:
 *   - textbook lower floor >= max(gamma0, minFloor) optionally (keeps negatively-correlated noise safe)
 *   - Pass-2 finite-sample Bartlett bias correction: n / (n - 2 * L)
 *   - Pass-2 Jensen inverse-chi^2 effective-df guard: nEff / (nEff - 2)
 */
export function computeNeweyWestVar(arr, maxLag = 10, minFloor = 1e-4) {
  const n = arr.length;
  if (n < 12) return { gamma0: minFloor, sigmaLr2: minFloor, inflationFactor: 1.0, adjFactor: 1.0 };
  const m = mean(arr);
  let g0 = 0;
  for (let i = 0; i < n; i++) g0 += (arr[i] - m) ** 2;
  g0 /= n;
  let lr = g0;
  const L = Math.min(maxLag, Math.floor(n / 4));
  for (let k = 1; k <= L; k++) {
    let gk = 0;
    for (let i = k; i < n; i++) gk += (arr[i] - m) * (arr[i - k] - m);
    gk /= n;
    const w = 1 - k / (L + 1);
    lr += 2 * w * gk;
  }
  const rawLr = Math.max(lr, 0.25 * g0, minFloor);
  const inflationFactor = g0 > 1e-12 ? rawLr / g0 : 1.0;
  // Pass-2: finite-sample Bartlett correction + Jensen inverse-chi^2 adjustment for random denominator E[1/sigma^2] > 1/sigma^2
  const bartlettBiasAdj = n / Math.max(n - 2 * L, n * 0.5);
  const nEff = Math.max(6, n / Math.max(1, inflationFactor));
  const jensenAdj = nEff / Math.max(nEff - 2, 4);
  const adjFactor = bartlettBiasAdj * jensenAdj;
  const sigmaLr2 = Math.max(rawLr * adjFactor, minFloor);
  return { gamma0: g0, rawSigmaLr2: rawLr, sigmaLr2, inflationFactor, adjFactor };
}

/**
 * Invert Siegmund's resettable CUSUM ARL_0 approximation:
 *   ARL_0(h, delta) ≈ (exp(h) - h - 1) / delta,  where delta = mu1^2 / (2 * sigmaLr^2)
 *   Pass-2 adds Siegmund (1985) overshoot correction: h_adj = h + 0.583 * (mu1 / sigmaLr)!
 */
export function siegmundCusumThreshold(targetArl0 = 2000, mu1 = 0.50, sigmaLr = 0.50, includeOvershoot = true) {
  const delta = (mu1 * mu1) / Math.max(2 * sigmaLr * sigmaLr, 1e-6);
  const rhs = Math.max(1e-3, targetArl0 * delta);
  let lo = 0.1, hi = 40;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const val = Math.exp(mid) - mid - 1;
    if (val < rhs) lo = mid; else hi = mid;
  }
  const hBase = (lo + hi) / 2;
  return includeOvershoot ? hBase + 0.583 * (mu1 / Math.max(sigmaLr, 1e-4)) : hBase;
}

/**
 * Standalone Huber-Winsorized Newey-West-Normalized Page-CUSUM (Pass-2 hardened!).
 * Estimates unclipped NW variance FIRST, then applies adaptive Huber clip at ±2.0*sigma0
 * so clipping NEVER artificially shrinks the variance denominator on heavy-tailed t(3)!
 */
export function createStandaloneNwHuberCusum({
  targetArl0 = 2000,
  mu1 = 0.50,
  huberK = 2.0,
  winSize = 96,
  warmup = 24,
  nwLag = 10,
  mode = 'NW_HUBER', // or 'NAIVE_WALD_REF' (for break comparisons!)
  naiveThresholdA = Math.log(80),
  naiveSigma0 = 0.50,
} = {}) {
  const hist = [];
  let S = 0;
  return {
    step(uRaw) {
      const ready = hist.length >= warmup;
      let dL = 0, h = naiveThresholdA, sigmaLr2 = naiveSigma0 * naiveSigma0, inflation = 1.0;
      if (mode === 'NAIVE_WALD_REF') {
        dL = (mu1 / (naiveSigma0 * naiveSigma0)) * (uRaw - mu1 / 2);
        S = Math.max(0, S + dL);
      } else if (ready) {
        // Compute NW long-run variance on UNCLIPPED history first (no clip-shrinkage bias!)
        const nw = computeNeweyWestVar(hist, nwLag, 0.04);
        sigmaLr2 = Math.max(nw.sigmaLr2, nw.gamma0);
        inflation = nw.inflationFactor;
        // Adaptive Huber influence bound tied to robust scale 1.4826*MAD (immune to t(3) spikes!)
        const s0 = Math.max(madOf(hist) * 1.4826, 0.15);
        const u = clamp(uRaw, -huberK * s0, huberK * s0);
        h = siegmundCusumThreshold(targetArl0, mu1, Math.sqrt(sigmaLr2), true);
        dL = (mu1 / sigmaLr2) * (u - mu1 / 2);
        S = Math.max(0, S + dL);
      }
      hist.push(uRaw);
      if (hist.length > winSize) hist.shift();
      const fired = (mode === 'NAIVE_WALD_REF' || ready) && S >= h;
      if (fired) S = 0;
      return { fired, S: r3(S), h: r3(h), dL: r3(dL), inflation: r2(inflation), sigmaLr: r3(Math.sqrt(sigmaLr2)) };
    },
    reset: () => { S = 0; hist.length = 0; },
    getS: () => r3(S),
  };
}

// ===================== 3. HARDENED SIGNAL MACHINE: S_NW_CUSUM_KYLE_V2 =====================

export function createNwCusumKyleSignalV2({
  venue = 'BINANCE_USDM',
  sym,
  ewmAlpha = 0.25,
  histMax = 96,
  warmupMin = 12,
  targetArl0 = 2000,
  mu1 = 0.50,
  huberClip = 1.0,
  nwLag = 10,
  rtCostFrac = 0.0055,     // 0.40% RT fee + ~0.15% expected SL/impact hurdle
  maxCostHurdleZ = 0.35,   // pure feasibility hurdle: cost cannot exceed 0.35x 48h sigma!
  resetBarsRequired = 4,
  minCooldownMs = 12 * HOUR,
  maxFieldLatencyMs = 15_000,
  maxOiLatencyMs = 120_000,
} = {}) {
  const qvHist = [], premHist = [], uHist = [], ret15Hist = [];
  const push = (a, v) => { a.push(v); if (a.length > histMax) a.shift(); };
  let prevCloseTsMs = null;
  let ewmLamPos = null, ewmLamNeg = null, lamPosAge = 0, lamNegAge = 0;
  let cusumS = 0;
  let sigState = 'IDLE', episodeId = 0, activeFirstTs = null, inactiveStreak = 0;

  const hardReset = () => { cusumS = 0; inactiveStreak = 0; ewmLamPos = null; ewmLamNeg = null; lamPosAge = 0; lamNegAge = 0; uHist.length = 0; };

  return {
    step(inp, { isPositionOpenFn = () => false, orderQty = 0, observedAskQuote = null } = {}) {
      const { decisionCloseTsMs, b, p1Obs, oiNow, oiPrev15, premObs } = inp;
      if (!Number.isFinite(decisionCloseTsMs) || decisionCloseTsMs % M15 !== 0) return { action: 'REJECT_BAD_BAR_GRID' };
      if (prevCloseTsMs !== null && decisionCloseTsMs <= prevCloseTsMs) return { action: 'REJECT_DUPLICATE_OR_OUT_OF_ORDER' };
      if (prevCloseTsMs !== null && decisionCloseTsMs > prevCloseTsMs + M15) hardReset();
      prevCloseTsMs = decisionCloseTsMs;

      const bChk = validateOhlcFlowBar(b, { venue, expectedCloseTs: decisionCloseTsMs, durationMs: M15, expectedCnt: 15, maxLatMs: maxFieldLatencyMs });
      if (!bChk.ok) { hardReset(); return { action: 'HARD_RESET_INVALID_INPUT', reason: bChk.reason }; }
      const p1Chk = validateRefPxObs(p1Obs, { venue, expectedEventTs: decisionCloseTsMs - HOUR, maxLatMs: maxFieldLatencyMs });
      if (!p1Chk.ok) { hardReset(); return { action: 'HARD_RESET_INVALID_INPUT', reason: p1Chk.reason }; }
      const oiChk = validateOiPair(oiNow, oiPrev15, { venue, decisionCloseTs: decisionCloseTsMs, maxOiLatMs: maxOiLatencyMs });
      if (!oiChk.ok) { hardReset(); return { action: 'HARD_RESET_INVALID_INPUT', reason: oiChk.reason }; }
      const prChk = validatePremObs(premObs, { venue, decisionCloseTs: decisionCloseTsMs, maxLatMs: maxFieldLatencyMs });
      if (!prChk.ok) { hardReset(); return { action: 'HARD_RESET_INVALID_INPUT', reason: prChk.reason }; }

      // Strictly causal baseline snapshots BEFORE updating histories
      const medQv = qvHist.length >= warmupMin ? median(qvHist) : b.qv;
      const premMed = premHist.length >= warmupMin ? median(premHist) : premObs.val;
      const premMad = premHist.length >= warmupMin ? madOf(premHist) : 0.0005;
      const sigma15 = ret15Hist.length >= warmupMin ? Math.max(madOf(ret15Hist) * 1.4826, 0.0005) : null;
      const rLog = Math.log(b.c / b.o);
      push(qvHist, b.qv);
      push(premHist, premObs.val);
      push(ret15Hist, rLog);

      const q = (2 * b.tbq - b.qv) / b.qv;
      const imp = Math.sign(q) * Math.abs(q) * Math.sqrt(b.qv / Math.max(medQv, 1e-12));
      if (imp > 0.05) { const inst = Math.max(0, rLog) / imp; ewmLamPos = ewmLamPos == null ? inst : (1 - ewmAlpha) * ewmLamPos + ewmAlpha * inst; lamPosAge = 0; }
      else if (ewmLamPos != null) lamPosAge++;
      if (imp < -0.05) { const inst = Math.max(0, -rLog) / (-imp); ewmLamNeg = ewmLamNeg == null ? inst : (1 - ewmAlpha) * ewmLamNeg + ewmAlpha * inst; lamNegAge = 0; }
      else if (ewmLamNeg != null) lamNegAge++;

      if (qvHist.length < warmupMin || sigma15 == null || ewmLamPos == null || ewmLamNeg == null) {
        return { action: 'WARMUP', cusumS: 0 };
      }
      if (lamPosAge > 16 || lamNegAge > 16) {
        cusumS = 0;
        return { action: 'STALE_LAMBDA_BASELINE_RESET', cusumS: 0 };
      }
      const ret1h = Math.abs((b.c - p1Obs.px) / p1Obs.px) * 100;
      const ret15m = Math.abs((b.c - b.o) / b.o) * 100;
      if (ret1h > 2.5 || ret15m > 1.2) {
        cusumS = 0;
        if (sigState !== 'IDLE') {
          inactiveStreak++;
          if (inactiveStreak >= resetBarsRequired && decisionCloseTsMs - activeFirstTs >= minCooldownMs) {
            sigState = 'IDLE'; activeFirstTs = null; inactiveStreak = 0;
            return { action: 'SIGNAL_EPISODE_RESET_TO_IDLE', reason: 'OUT_OF_COIL', cusumS: 0 };
          }
        }
        return { action: 'OUT_OF_COIL_RESET', cusumS: 0 };
      }

      // Compute innovation BEFORE updating uHist (strictly causal LRV!)
      const asym = Math.log(Math.max(ewmLamPos, 1e-6) / Math.max(ewmLamNeg, 1e-6));
      const sellShare = 1 - b.tbq / b.qv;
      const sellMag = sellShare > 0.5 ? Math.tanh((sellShare - 0.5) / 0.12) : 0;
      const zAbs = Math.tanh(asym / 0.8) * sellMag;
      const oiPos = Math.tanh(Math.max(0, Math.log(oiNow.oiBase / oiPrev15.oiBase)) / 0.005);
      const zFuel = zAbs > 0 ? oiPos : (zAbs < 0 ? -oiPos : 0);
      const zBasis = Math.tanh((premObs.val - premMed) / Math.max(premMad * 1.4826, 0.0002));
      const u = clamp(0.55 * zAbs + 0.30 * zFuel + 0.15 * zBasis, -huberClip, huberClip);

      // Newey-West long-run variance calibrated Siegmund CUSUM!
      // Use conservative floor sigmaLr2 >= 0.25 (equivalent to sigma0 = 0.50 minimum baseline when uHist is quiet/flat)
      const nw = computeNeweyWestVar(uHist, nwLag, 0.25);
      const sigmaLr2 = Math.max(nw.sigmaLr2, 0.25);
      push(uHist, u);
      const h = siegmundCusumThreshold(targetArl0, mu1, Math.sqrt(sigmaLr2));
      const dL = (mu1 / sigmaLr2) * (u - mu1 / 2);
      cusumS = clamp(cusumS + dL, 0, 2 * h);

      // Vol-Adjusted Cost Hurdle (48h = 192 15m bars => sigma48h = sqrt(192) * sigma15)
      const sigma48h = Math.sqrt(192) * sigma15;
      const costHurdleZ = rtCostFrac / Math.max(sigma48h, 1e-4);
      const clearsCostHurdle = costHurdleZ <= maxCostHurdleZ;

      if (sigState === 'IDLE' && cusumS >= h) {
        if (!clearsCostHurdle) {
          return { action: 'SUPPRESSED_BY_COST_HURDLE', costHurdleZ: r3(costHurdleZ), sigma48h: r4(sigma48h), cusumS: r3(cusumS), h: r3(h) };
        }
        episodeId++; sigState = 'ACTIVE_FIRST'; activeFirstTs = decisionCloseTsMs; inactiveStreak = 0;
        const maxRx = Math.max(b.receiptWallMs, p1Obs.receiptWallMs, oiNow.receiptWallMs, oiPrev15.receiptWallMs, premObs.receiptWallMs);
        const exec = resolveExecutableEntryR6b(decisionCloseTsMs, maxRx, { venue, orderQty, observedAskQuote });
        const posOpen = isPositionOpenFn(sym, exec.readyTs);
        return {
          action: posOpen ? 'SIGNAL_EPISODE_FIRED_BUT_BLOCKED_OPEN_POS' : 'ENTER_FIRST_EPISODE',
          tradeAllowed: !posOpen, episodeId, cusumS: r3(cusumS), h: r3(h), u: r3(u), asym: r3(asym),
          sigmaLr: r3(Math.sqrt(sigmaLr2)), costHurdleZ: r3(costHurdleZ), ...exec,
        };
      }
      if (sigState !== 'IDLE') {
        if (cusumS >= h * 0.5) { sigState = 'ACTIVE_CONT'; inactiveStreak = 0; return { action: 'CONTINUATION_TELEMETRY_ONLY', tradeAllowed: false, episodeId, cusumS: r3(cusumS), h: r3(h) }; }
        inactiveStreak++;
        if (inactiveStreak >= resetBarsRequired && decisionCloseTsMs - activeFirstTs >= minCooldownMs) {
          sigState = 'IDLE'; activeFirstTs = null; inactiveStreak = 0;
          return { action: 'SIGNAL_EPISODE_RESET_TO_IDLE', cusumS: r3(cusumS), h: r3(h) };
        }
        return { action: 'AWAITING_RESET', episodeId, cusumS: r3(cusumS), h: r3(h), inactiveStreak };
      }
      return { action: 'NO_SIGNAL_IDLE', cusumS: r3(cusumS), h: r3(h), u: r3(u), dL: r3(dL), costHurdleZ: r3(costHurdleZ) };
    },
    getState: () => ({ cusumS: r3(cusumS), sigState, episodeId, lamPosAge, lamNegAge, prevCloseTsMs }),
  };
}

// ===================== 4. 2-STATE BAYESIAN LOG-ODDS 1M IGNITION FILTER: T_BAYES_IGNITION_V2 =====================

export function createBayesIgnitionTriggerV2({
  venue = 'BINANCE_USDM',
  maxWaitMin = 120,
  priorLogOdds = -2.4,
  decay = 0.65,
  fireLogOdds = 2.0,
  maxFieldLatencyMs = 15_000,
} = {}) {
  let armed = null;
  return {
    arm({ armTsMs, armPx, prior60Bars1m }) {
      if (!(Number.isFinite(armTsMs) && armTsMs % M1 === 0 && Number.isFinite(armPx) && armPx > 0)) {
        return { armed: false, reason: 'ARM_INVALID_PARAMS' };
      }
      const chk = validatePrior1mBaseline(prior60Bars1m, { venue, armTsMs, reqLen: 60, maxLatMs: maxFieldLatencyMs });
      if (!chk.ok) return { armed: false, reason: chk.reason };
      const rets = prior60Bars1m.map((m) => Math.log(m.c / m.o));
      const qvs = prior60Bars1m.map((m) => m.qv);
      const sigma1m = Math.max(madOf(rets) * 1.4826, 0.0003);
      const sigmaCoil = sigma1m * Math.sqrt(60);
      const medQv1m = Math.max(median(qvs), 1e-12);
      const coilHigh15m = Math.max(...prior60Bars1m.slice(-15).map((m) => m.h));
      armed = {
        armTsMs, armPx, sigma1m, sigmaCoil, medQv1m, coilHigh15m,
        prevCloseTs: armTsMs, logOdds: priorLogOdds, barsSeen: 0, maxArmRx: chk.maxReceiptWallMs,
      };
      return { armed: true, sigma1m: r4(sigma1m), sigmaCoil: r4(sigmaCoil), maxArmRx: chk.maxReceiptWallMs };
    },
    step(bar1m, { orderQty = 0, observedAskQuote = null } = {}) {
      if (!armed) return { action: 'IDLE_UNARMED' };
      if (!bar1m || !Number.isFinite(bar1m.barCloseTsMs)) { armed = null; return { action: 'DISARMED_INVALID_1M' }; }
      const bc = bar1m.barCloseTsMs;
      if (bc <= armed.prevCloseTs) return { action: 'REJECT_DUPLICATE_OR_OUT_OF_ORDER' };
      // STRICT CONTIGUOUS 1M CLOCK: ANY skipped minute disarms immediately!
      if (bc !== armed.prevCloseTs + M1) { const expectedCloseTs = armed.prevCloseTs + M1; armed = null; return { action: 'DISARMED_SKIPPED_1M_GAP', expectedCloseTs, gotCloseTs: bc }; }
      if (bc - armed.armTsMs > maxWaitMin * M1) { armed = null; return { action: 'EXPIRED_NO_RELEASE' }; }
      const chk = validateOhlcFlowBar(bar1m, { venue, expectedCloseTs: bc, durationMs: M1, maxLatMs: maxFieldLatencyMs });
      if (!chk.ok) { armed = null; return { action: 'DISARMED_BAD_1M', reason: chk.reason }; }

      armed.prevCloseTs = bc;
      armed.barsSeen++;
      if (bar1m.l < armed.armPx * (1 - 2.0 * armed.sigmaCoil)) { armed = null; return { action: 'INVALIDATED_ABSORP_FAILED' }; }
      if (bar1m.c > armed.armPx * (1 + 1.5 * armed.sigmaCoil)) { armed = null; return { action: 'INVALIDATED_CHASE_CEILING' }; }

      const r1m = Math.log(bar1m.c / bar1m.o);
      const zBreak = clamp((r1m / armed.sigma1m) * Math.sqrt(Math.min(bar1m.qv / armed.medQv1m, 9) / 2), -2.5, 2.5);
      const zFlow = clamp(((2 * bar1m.tbq - bar1m.qv) / bar1m.qv) / 0.25, -2.0, 2.0);
      const clv = (bar1m.c - bar1m.l) / Math.max(bar1m.h - bar1m.l, 1e-12);
      const zClv = 2 * clv - 1; // [-1, +1]; upper-wick ask-iceberg rejection => strongly negative!
      const zProx = Math.tanh((bar1m.c - armed.coilHigh15m) / Math.max(armed.armPx * armed.sigma1m * 2, 1e-12));
      const llr = 0.50 * zBreak + 0.40 * zFlow + 0.60 * zClv + 0.30 * zProx;
      armed.logOdds = clamp(decay * armed.logOdds + llr, -5.0, 5.0);
      const postProb = 1 / (1 + Math.exp(-armed.logOdds));

      // Immune to 1-tick upper-wick fakeouts: requires multi-bar conviction (logOdds >= 2.0), close above coilHigh15m, AND zClv >= 0!
      if (armed.barsSeen >= 2 && armed.logOdds >= fireLogOdds && bar1m.c > armed.coilHigh15m && zClv >= 0) {
        const readyRx = Math.max(armed.maxArmRx, bar1m.receiptWallMs);
        const exec = resolveExecutableEntryR6b(bc, readyRx, { venue, orderQty, observedAskQuote });
        const leadSavedVsNext15mMin = r2(((Math.floor(armed.armTsMs / M15) + 1) * M15 - exec.execTs) / M1);
        const out = { action: 'TRIGGER_FIRE_BAYES_IGNITION', barsSeen: armed.barsSeen, logOdds: r3(armed.logOdds), postProb: r3(postProb), clv: r3(clv), leadSavedVsNext15mMin, ...exec };
        armed = null;
        return out;
      }
      return { action: 'WAIT_IN_COIL', barsSeen: armed.barsSeen, logOdds: r3(armed.logOdds), postProb: r3(postProb), clv: r3(clv) };
    },
    isArmed: () => armed !== null,
  };
}

// ===================== 5. EXPOSURE-ADJUSTED DUAL-ESTIMAND + BREAKDOWN-FRONTIER EVALUATOR =====================

/**
 * Computes exact censored-support breakdown frontier U* at which mean_hi(A) - mean_lo(B) >= 0,
 * plus sweeps explicit upper tails U in [30, 60, 100]% so nobody hides behind a single +30% cap!
 * Also reports exposure-adjusted `expectedDailyCapitalReturnBps` exposing "fewer trades" mirages!
 */
export function evaluateMachineR8(episodes, { horizonDays = 182.5, slotFrac = 0.05, avgHoldDays = 2.0, minBoundPct = -27.0, upperTailGrid = [30, 60, 100] } = {}) {
  const N = episodes.length;
  const KEYS = ['c00', 'c10', 'c01', 'c11'];
  const summaryByCell = {};
  for (const k of KEYS) {
    let filled = 0, skipSig = 0, skipColl = 0, cens = 0, sumFilled = 0;
    for (const e of episodes) {
      const c = e[k];
      if (!c || c.status === 'CENSORED_MISSING') cens++;
      else if (c.status === 'SKIPPED_NO_SIGNAL') skipSig++;
      else if (c.status === 'SKIPPED_COLLISION') skipColl++;
      else { filled++; sumFilled += c.dirNetPct; }
    }
    const avgFilled = filled ? sumFilled / filled : 0;
    const tradesPerDay = horizonDays > 0 ? filled / horizonDays : 0;
    const slotDayUsed = filled * avgHoldDays;
    const utilizationPct = horizonDays > 0 ? (slotDayUsed / (horizonDays * 20)) * 100 : 0;
    // Exact daily portfolio growth bps on fixed $50 slots (exposes "fewer trades = better avg%" mirages!)
    const expDailyCapRetBps = avgFilled * tradesPerDay * slotFrac * 100;
    const ittAtU = (U) => N ? (sumFilled + cens * U) / N : null;
    summaryByCell[k] = {
      N, filled, skipSig, skipColl, cens,
      condFilledMeanPct: filled ? r3(avgFilled) : null,
      tradesPerDay: r3(tradesPerDay),
      utilizationPct: r2(utilizationPct),
      expDailyCapRetBps: r2(expDailyCapRetBps),
      trimmedSensitivityIttLo: N ? r3((sumFilled + cens * minBoundPct) / N) : null,
      trimmedSensitivityIttHiByU: Object.fromEntries(upperTailGrid.map((U) => [`U${U}`, r3(ittAtU(U))])),
    };
  }
  // Complete-4-cell exact Walsh-Hadamard contrasts
  const S4 = episodes.filter((e) => KEYS.every((k) => e[k]?.status === 'FILLED' && Number.isFinite(e[k].dirNetPct)));
  const wh = (w) => {
    const vals = S4.map((e) => w[0] * e.c00.dirNetPct + w[1] * e.c10.dirNetPct + w[2] * e.c01.dirNetPct + w[3] * e.c11.dirNetPct);
    const n = vals.length;
    if (!n) return { n: 0, mean: null, se: null, tStat: null };
    const m = mean(vals);
    const se = n >= 2 ? std(vals) / Math.sqrt(n) : null;
    return { n, mean: m, meanR3: r3(m), se: se != null ? r3(se) : null, tStat: se > 0 ? r2(m / se) : null };
  };
  const dS = wh([-1, 1, 0, 0]), dT = wh([-1, 0, 1, 0]), dI = wh([1, -1, -1, 1]), dJ = wh([-1, 0, 0, 1]);
  const algebraicErr = S4.length ? Math.abs(dJ.mean - (dS.mean + dT.mean + dI.mean)) : 0;

  // Breakdown frontier U* for cell c10 beating 0% under worst-case censored-as-U (and missingness flag!)
  const sumFilled10 = episodes.reduce((s, e) => s + (e.c10?.status === 'FILLED' ? e.c10.dirNetPct : 0), 0);
  const cens10 = summaryByCell.c10.cens;
  const breakdownU10ToZeroPct = cens10 > 0 ? r2(-sumFilled10 / cens10) : null;

  // Independent prediction quality with explicit missing-label count!
  const predStats = (k) => {
    const ps = [], ys = []; let missingLabelOrScore = 0;
    for (const e of episodes) {
      const c = e[k];
      if (c && Number.isFinite(c.predScore) && (c.yOpp === 0 || c.yOpp === 1)) { ps.push(c.predScore); ys.push(c.yOpp); }
      else missingLabelOrScore++;
    }
    const cal = ps.length ? calibrationStats(ps, ys) : null;
    return { scoredN: ps.length, missingLabelOrScore, scoredRatePct: N ? pct(ps.length, N) : null, auc: cal?.auc ?? null, brier: cal?.brier ?? null };
  };

  return {
    totalEpisodesN: N,
    complete4CellN: S4.length,
    attritionPct: N ? pct(N - S4.length, N) : null,
    summaryByCell,
    complete4CellWH: {
      signal: dS.meanR3, timing: dT.meanR3, interaction: dI.meanR3, joint: dJ.meanR3,
      algebraicErr,
    },
    breakdownFrontier_c10_UStarToBreakEvenPct: breakdownU10ToZeroPct,
    independentPrediction: { origSignal: predStats('c00'), newSignal: predStats('c10') },
    trialLedger: R8_TRIAL_LEDGER,
  };
}
