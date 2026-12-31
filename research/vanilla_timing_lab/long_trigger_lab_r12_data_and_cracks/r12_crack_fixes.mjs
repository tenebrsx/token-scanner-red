/**
 * r12_crack_fixes.mjs — Minimal Pure Reference Fixes for R9–R11 & Data Cracks (Long R12)
 *
 * Pure additive helpers inside long_trigger_lab_r12_data_and_cracks/.
 * ZERO edits to R9, R10, R11, production, wallets, or collectors.
 *
 * Fixes verified by test_r12_data_and_cracks.mjs:
 *   1) Pathway A detector wiring: uses R11A_MAD_GARCH_2SCALE_CUSUM_2BAR (instead of R9D_MSSD_SR!)
 *      + clears qvHist/premHist on hardReset so stale multi-day history cannot leak across gaps.
 *   2) Pathway B oi4hObs receipt validation: requires finite eventTsMs <= receiptWallMs + 2000,
 *      receiptWallMs <= decisionCloseTsMs + maxFieldLatencyMs, and fresh causal receipt
 *      (receiptWallMs - eventTsMs <= maxOiLatencyMs) on oi4hObs as well as oiNow/oiPrev15.
 *   3) Unified pipeline_r11 fixes:
 *        - pathway-scoped maxRx (includes oi4hObs.receiptWallMs for B; excludes unused btcBar for A/B!)
 *        - fail-closed CENSORED lock (`UNKNOWN_OPEN_LOCK`) preventing duplicate orders while outcome is unknown
 *        - explicit optional T1_BAYES_V2 execution mode (`entryMode: 'T1_BAYES_V2'`) instead of silent T0_IMMEDIATE
 *        - multi-symbol ready state map (`activePositionsBySym`)
 *   4) R11A anti-ramp volatility estimator option: `volMode: 'DIFF_MAD'` uses MAD(Δu)/√2
 *      so a steady linear ramp does not self-inflate the denominator as much as raw MAD_16.
 *   5) Data ingestion hygiene helpers:
 *        - normalizeMultivenueSeries(): rejects empty (<1 row) files, sorts ASC deterministically,
 *          and warns on non-midnight UTC anchor (fixes 86/86 DESC OKX files & 2 empty bspot files).
 *        - parseFredCsvCausal(): turns '.' and blank rows into null (never 0) and enforces
 *          configurable publication lag (`pubLagDays >= 1` business day) before as-of lookup.
 *        - assessAssetClassEligibility(): flags unknown/missing exchange-native metadata as
 *          BLOCKED_NEEDS_METADATA instead of silently trusting static regexes.
 */
import { M1, M15, HOUR, DAY, CUTOFF_MS, r2, r3, median } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import {
  validateOhlcFlowBar, validateOiPair, validatePremObs, validateRefPxObs,
  computeNeweyWestVar, createBayesIgnitionTriggerV2,
} from '../long_trigger_lab_r8_machine/machine_r8.mjs';
import {
  resolveExecutableEntryR6b, simulateExactPositionR6b,
} from '../long_trigger_lab_r6b_autopsy/engine_r6b.mjs';
import { createDetectorR11, createPathwayCDownsideBetaRsV3 } from '../long_trigger_lab_r11_unified/lab_r11.mjs';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const madOf = (arr) => {
  if (!arr.length) return 0;
  const m = median(arr);
  return median(arr.map((x) => Math.abs(x - m)));
};
const diffMadSigma = (arr) => {
  if (arr.length < 2) return 0;
  const d = [];
  for (let i = 1; i < arr.length; i++) d.push(arr[i] - arr[i - 1]);
  return (madOf(d) * 1.4826) / Math.SQRT2;
};

/** Validates historical reference OI observation (oi4hObs) with strict receipt & causality checks. */
export function validateOiRefObsR12(obs, { venue, expectedEventTs, decisionCloseTs, maxOiLatMs = 120_000 } = {}) {
  if (!obs || typeof obs !== 'object') return { ok: false, reason: 'OI4H_MISSING' };
  if (obs.venue !== venue) return { ok: false, reason: 'OI4H_VENUE_MISMATCH' };
  if (obs.oiUnit !== 'BASE_TOKEN') return { ok: false, reason: 'OI4H_BAD_UNIT' };
  if (!Number.isFinite(obs.oiBase) || obs.oiBase <= 0) return { ok: false, reason: 'OI4H_BAD_VAL' };
  if (!Number.isFinite(obs.eventTsMs) || obs.eventTsMs !== expectedEventTs) return { ok: false, reason: 'OI4H_BAD_EVENT_TS' };
  if (!Number.isFinite(obs.receiptWallMs)) return { ok: false, reason: 'OI4H_NO_RECEIPT' };
  // Causal receipt: cannot receive before event (allowing 2s clock skew), must arrive before decision cutoff,
  // and must not have arrived stale (> maxOiLatMs after eventTsMs).
  if (obs.receiptWallMs < obs.eventTsMs - 2_000) return { ok: false, reason: 'OI4H_RECEIPT_BEFORE_EVENT' };
  if (obs.receiptWallMs > decisionCloseTs + maxOiLatMs) return { ok: false, reason: 'OI4H_RECEIVED_AFTER_DECISION' };
  if (obs.receiptWallMs - obs.eventTsMs > maxOiLatMs) return { ok: false, reason: 'OI4H_STALE_RECEIPT' };
  return { ok: true, reason: 'OK' };
}

/** Fix #1: Pathway A wired to R11A_MAD_GARCH_2SCALE_CUSUM_2BAR (NOT R9D_MSSD_SR!) + full gap reset. */
export function createPathwayATrappedShortV3R12({
  venue = 'BINANCE_USDM', sym, ewmAlpha = 0.25, thresholdH = 4.5,
  maxFieldLatencyMs = 15_000, maxOiLatencyMs = 120_000,
} = {}) {
  const qvHist = [], premHist = [];
  const push = (a, v) => { a.push(v); if (a.length > 96) a.shift(); };
  let prevCloseTs = null, ewmLamPos = null, ewmLamNeg = null, lamPosAge = 0, lamNegAge = 0;
  const det = createDetectorR11({
    arch: 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR', thresholdH, winSize: 48, guardGap: 6, warmup: 10, nwLag: 4,
  });

  const hardReset = () => {
    qvHist.length = 0;
    premHist.length = 0;
    ewmLamPos = null; ewmLamNeg = null; lamPosAge = 0; lamNegAge = 0;
    det.reset();
  };

  return {
    detectorArch: 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR',
    getHistoryLen: () => qvHist.length,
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
      const oiPos = Math.tanh(Math.max(0, oiLogChg) / 0.004);
      const basisAtten = 0.5 + 0.5 * Math.tanh((premObs.val - premMed) / Math.max(premMad * 1.4826, 0.0003));
      const u = zAbs > 0 ? zAbs * oiPos * basisAtten : zAbs;
      const d = det.step(u);
      return { pathway: 'A', fired: d.fired, action: d.fired ? 'FIRE_TRAPPED_SHORT_V3_R12' : 'MONITOR', u: r3(u), oiPos: r3(oiPos), stat: d.stat, sym };
    },
  };
}

/** Fix #2: Pathway B with strict oi4hObs receipt validation (no late/missing/future receipt leak). */
export function createPathwayBFlushReclaimV1R12({
  venue = 'BINANCE_USDM', sym, maxWaitBars = 16, maxFieldLatencyMs = 15_000, maxOiLatencyMs = 120_000,
} = {}) {
  let prevCloseTs = null;
  let flush = null;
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
          !validateOiRefObsR12(oi4hObs, { venue, expectedEventTs: oiNow.eventTsMs - 4 * HOUR, decisionCloseTs: decisionCloseTsMs, maxOiLatMs: maxOiLatencyMs }).ok) {
        flush = null; return { pathway: 'B', fired: false, action: 'HARD_RESET_INVALID' };
      }

      const ret4hPct = ((b.c - p4hObs.px) / p4hObs.px) * 100;
      const oiChg4hPct = ((oiNow.oiBase - oi4hObs.oiBase) / oi4hObs.oiBase) * 100;
      const oiChg15mPct = ((oiNow.oiBase - oiPrev15.oiBase) / oiPrev15.oiBase) * 100;
      const q = (2 * b.tbq - b.qv) / b.qv;
      const barSellLam = q < -0.05 ? Math.max(0, -Math.log(b.c / b.o)) / (-q) : 0;

      if (!flush) {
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
 * Fix #3: Hardened unified evaluator fixing ALL 4 pipeline_r11.mjs bugs:
 *   - Pathway A runs R11A_MAD_GARCH_2SCALE_CUSUM_2BAR (not R9D)
 *   - Pathway B validates oi4hObs receipts
 *   - Pathway-scoped maxRx (only fields consumed by the winning pathway(s)!)
 *   - Fail-closed lock on CENSORED / BLOCKED_UNVERIFIED_FUNDING (`UNKNOWN_OPEN_LOCK`)
 *   - Optional real `T1_BAYES_V2` entry wiring (using strictly causal prior60Bars1m + post-receipt 1m bars)
 */
export function createUnifiedEngineR12({
  venue = 'BINANCE_USDM', sym, activationCutoffMs = CUTOFF_MS, entryMode = 'T1_BAYES_V2',
} = {}) {
  const pA = createPathwayATrappedShortV3R12({ venue, sym, thresholdH: 4.5 });
  const pB = createPathwayBFlushReclaimV1R12({ venue, sym });
  const pC = createPathwayCDownsideBetaRsV3({ venue, sym });
  const activeLocks = new Map(); // sym -> { exitTs, lockType: 'EXECUTED' | 'UNKNOWN_OPEN_LOCK' }

  const isLocked = (s, asOfTs) => {
    const cur = activeLocks.get(s);
    if (!cur) return { locked: false };
    if (cur.lockType === 'EXECUTED' && cur.exitTs <= asOfTs) {
      activeLocks.delete(s);
      return { locked: false };
    }
    return { locked: true, lockType: cur.lockType };
  };

  return {
    releaseUnknownLock(s) {
      if (activeLocks.get(s)?.lockType === 'UNKNOWN_OPEN_LOCK') activeLocks.delete(s);
    },
    evaluateBar(inp, {
      m1Get, settlements, prior60Bars1m = null,
      slotNotionalUsd = 50, maxHoldMin = 2880, slFrac = 0.15, entryFeeFrac = 0.002, exitFeeFrac = 0.002, slOvershootFrac = 0.02,
      t1MaxWaitMin = 30,
    } = {}) {
      const rA = pA.step(inp);
      const rB = pB.step(inp);
      const rC = inp.btcBar ? pC.step({ decisionCloseTsMs: inp.decisionCloseTsMs, b: inp.b, btcBar: inp.btcBar }) : { fired: false, action: 'NO_BTC_REF' };
      const winners = [];
      if (rA.fired) winners.push('A_TRAPPED_SHORT_V3_R12');
      if (rB.fired) winners.push('B_FLUSH_RECLAIM_V1');
      if (rC.fired) winners.push('C3_ROBUST_RS_V3');
      if (!winners.length) return { fired: false, pathways: [], trade: null };

      // Pathway-scoped receipt timestamp: NEVER include unused btcBar for A/B, ALWAYS include oi4hObs for B!
      const rxList = [inp.b?.receiptWallMs || 0];
      if (rA.fired) {
        rxList.push(inp.p1Obs?.receiptWallMs || 0, inp.oiNow?.receiptWallMs || 0, inp.oiPrev15?.receiptWallMs || 0, inp.premObs?.receiptWallMs || 0);
      }
      if (rB.fired) {
        rxList.push(inp.p4hObs?.receiptWallMs || 0, inp.oiNow?.receiptWallMs || 0, inp.oiPrev15?.receiptWallMs || 0, inp.oi4hObs?.receiptWallMs || 0, inp.premObs?.receiptWallMs || 0);
      }
      if (rC.fired) {
        rxList.push(inp.btcBar?.receiptWallMs || 0);
      }
      const maxRx = Math.max(...rxList);

      let exec = resolveExecutableEntryR6b(inp.decisionCloseTsMs, maxRx, { venue });
      const lock = isLocked(sym, exec.readyTs);
      if (lock.locked) {
        return { fired: true, pathways: winners, maxRx, blockedReason: lock.lockType === 'UNKNOWN_OPEN_LOCK' ? 'FAIL_CLOSED_UNKNOWN_OPEN_LOCK' : 'OPEN_POSITION_STILL_ACTIVE', trade: null };
      }

      if (entryMode === 'T1_BAYES_V2') {
        if (!Array.isArray(prior60Bars1m) || prior60Bars1m.length < 60) {
          return { fired: true, pathways: winners, maxRx, blockedReason: 'T1_MISSING_PRIOR60', trade: null };
        }
        const trig = createBayesIgnitionTriggerV2();
        trig.arm({ armTsMs: exec.readyTs, armPx: inp.b.c, prior60Bars1m });
        let confirmed = null;
        for (let m = 0; m < t1MaxWaitMin; m++) {
          const ts = exec.readyTs + m * M1;
          const bar = m1Get(ts);
          if (!bar) { confirmed = { status: 'ABORT_GAP_1M' }; break; }
          const res = trig.step(bar);
          if (res.action === 'TRIGGER_FIRE_BAYES_IGNITION') {
            confirmed = { status: 'FIRE', confirmTs: ts, confirmRx: bar.receiptWallMs || ts + 1000 };
            break;
          }
          if (res.action?.startsWith('ABORT')) { confirmed = { status: res.action }; break; }
        }
        if (!confirmed || confirmed.status !== 'FIRE') {
          return { fired: true, pathways: winners, maxRx, entryMode, blockedReason: `T1_${confirmed?.status || 'EXPIRED'}`, trade: null };
        }
        exec = resolveExecutableEntryR6b(confirmed.confirmTs, Math.max(maxRx, confirmed.confirmRx), { venue });
      }

      const sim = simulateExactPositionR6b(exec, m1Get, settlements, {
        activationCutoffMs, slotNotionalUsd, side: 1, maxHoldMin, slFrac, entryFeeFrac, exitFeeFrac, slOvershootFrac, buildMarks: true,
      });
      if (sim.status === 'EXECUTED') {
        activeLocks.set(sym, { exitTs: sim.exitTs, lockType: 'EXECUTED' });
      } else if (sim.status?.startsWith('CENSORED') || sim.status?.startsWith('BLOCKED_UNVERIFIED')) {
        // Fail-closed: position status unknown until explicit reconciliation clears the lock!
        activeLocks.set(sym, { exitTs: Infinity, lockType: 'UNKNOWN_OPEN_LOCK' });
      }
      return { fired: true, pathways: winners, maxRx, entryMode, exec, trade: { sym, pathways: winners, ...sim } };
    },
  };
}

/** Fix #4: R11A detector with selectable garchVolMode ('RAW_MAD' vs 'DIFF_MAD') to quantify linear-ramp masking. */
export function createDetectorR11R12({
  garchVolMode = 'DIFF_MAD', thresholdH = 4.0, winSize = 96, guardGap = 16, warmup = 24, nwLag = 10, huberK = 2.0, muBank = [0.35, 0.85],
} = {}) {
  const hist = [];
  let cStates = muBank.map(() => 0);
  let prevAbove = false;
  const maxHist = winSize + guardGap;
  return {
    step(uRaw) {
      const contam = hist.slice(-winSize);
      const endLag = hist.length - guardGap;
      const lagged = endLag >= warmup ? hist.slice(Math.max(0, endLag - winSize), endLag) : [];
      const ready = contam.length >= warmup && lagged.length >= warmup;
      let fired = false, stat = 0, garchMult = 1;
      if (ready) {
        const nwC = computeNeweyWestVar(contam, nwLag, 0.04);
        const nwL = computeNeweyWestVar(lagged, nwLag, 0.04);
        const s0 = Math.max(madOf(contam) * 1.4826, 0.15);
        const u = clamp(uRaw, -huberK * s0, huberK * s0);
        if (garchVolMode === 'DIFF_MAD') {
          const sig16 = diffMadSigma(contam.slice(-16));
          const sig96 = Math.max(diffMadSigma(lagged), 0.10);
          garchMult = clamp(sig16 / sig96, 1.0, 3.0);
        } else {
          const mad16 = madOf(contam.slice(-16));
          const mad96 = Math.max(madOf(lagged), 0.10);
          garchMult = clamp(mad16 / mad96, 1.0, 3.0);
        }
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
      }
      hist.push(uRaw);
      if (hist.length > maxHist) hist.shift();
      return { fired, stat: r3(stat), garchMult: r2(garchMult), ready };
    },
  };
}

/** Fix #5a: Safe multivenue daily normalizer (handles DESC OKX, empty bspot files, non-midnight anchor warning). */
export function normalizeMultivenueSeries(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return { ok: false, reason: 'EMPTY_SERIES', rows: [], wasReversed: false, nonMidnightAnchor: false };
  let wasReversed = false;
  if (rows.length >= 2 && rows[0][0] > rows[rows.length - 1][0]) wasReversed = true;
  const sorted = [...rows].sort((a, b) => a[0] - b[0]);
  const deduped = [];
  for (const r of sorted) {
    if (!deduped.length || deduped[deduped.length - 1][0] !== r[0]) deduped.push(r);
  }
  const nonMidnightAnchor = deduped.some((r) => r[0] % DAY !== 0);
  return { ok: true, reason: 'OK', rows: deduped, wasReversed, nonMidnightAnchor };
}

/** Fix #5b: Causal FRED CSV parser converting '.'/blank to null + enforcing publication lag >= pubLagMs. */
export function parseFredCsvCausal(csvText, { pubLagMs = 2 * DAY } = {}) {
  const lines = String(csvText || '').trim().split(/\r?\n/).slice(1);
  const out = [];
  let missingCount = 0;
  for (const ln of lines) {
    const [dateStr, rawVal] = ln.split(',');
    const obsDayUtc = Date.parse(`${dateStr}T00:00:00Z`);
    if (!Number.isFinite(obsDayUtc)) continue;
    if (rawVal === undefined || rawVal === '' || rawVal === '.' || !Number.isFinite(Number(rawVal))) {
      missingCount++;
      out.push({ dateStr, obsDayUtc, availableAtMs: null, value: null });
    } else {
      out.push({ dateStr, obsDayUtc, availableAtMs: obsDayUtc + pubLagMs, value: Number(rawVal) });
    }
  }
  return { rows: out, missingCount };
}

export function lookupFredAsOf(parsedRows, asOfTsMs) {
  let best = null;
  for (const r of parsedRows) {
    if (r.value === null || r.availableAtMs === null) continue;
    if (r.availableAtMs <= asOfTsMs) best = r;
  }
  return best;
}

/** Fix #5c: Fail-closed asset-class check requiring exchange-native metadata (never static regex alone!). */
export function assessAssetClassEligibility({ sym, exchangeMeta = null }) {
  if (!sym) return { eligible: false, reason: 'MISSING_SYMBOL' };
  if (!exchangeMeta || typeof exchangeMeta.underlyingType !== 'string' || typeof exchangeMeta.contractType !== 'string') {
    return { eligible: false, reason: 'BLOCKED_MISSING_EXCHANGE_METADATA' };
  }
  const u = exchangeMeta.underlyingType.toUpperCase();
  const c = exchangeMeta.contractType.toUpperCase();
  if (c !== 'PERPETUAL') return { eligible: false, reason: `BLOCKED_CONTRACT_${c}` };
  if (u !== 'COIN') return { eligible: false, reason: `BLOCKED_UNDERLYING_${u}` };
  return { eligible: true, reason: 'OK_CRYPTO_PERPETUAL' };
}
