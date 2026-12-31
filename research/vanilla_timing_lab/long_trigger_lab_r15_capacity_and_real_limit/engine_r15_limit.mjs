/**
 * engine_r15_limit.mjs — R15 Cycle 2 Engine + Almgren-Chriss Square-Root Capacity Model
 *
 * Closes ALL remaining R14 engine & wiring gaps:
 *   1) Wires R14 Cycle 2's winning detector `R14A_NW8` (nwLag=8, h=4.44) directly into Pathway A
 *      (`createPathwayATrappedShortV4R15`) + clears qvHist/premHist on gap!
 *   2) Fixes R14's `flattenOpenAtKill` empty-`mtmMarks` lie: NEVER silently flattens an unmarked
 *      open position at `entryPx` ($0 loss)! Converts it into a capital-reserving fail-closed
 *      `UNKNOWN_FLATTEN_LOCK` reserving `unknownReserveLossFrac * slotNotionalUsd`!
 *   3) Fixes R14's late kill-timestamp stamping when an expiring `unknownLock`'s `resolvedRealizedNetUsd`
 *      breaches the 15% kill threshold between events (stamps `killedConsAt = lk.resolvedAtTs`!).
 *   4) Adds `capacityFrontierR15()` — square-root market-impact + fee drag model exposing the exact
 *      deployable AUM ceiling and max realistic monthly dollar profit per ADV tier.
 */
import { M1, M15, HOUR, CUTOFF_MS, r2, r3, median } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { validateOhlcFlowBar, validateOiPair, validatePremObs, validateRefPxObs } from '../long_trigger_lab_r8_machine/machine_r8.mjs';
import { createDetectorR11 } from '../long_trigger_lab_r11_unified/lab_r11.mjs';
import { fnv1a32 } from '../long_trigger_lab_r13_multicoin_and_real_flow/engine_r13_multicoin.mjs';

const madOf = (arr) => { if (!arr.length) return 0; const m = median(arr); return median(arr.map((x) => Math.abs(x - m))); };

/** Pathway A V4: wired to R14A_NW8 (nwLag=8, thresholdH=4.44) + full gap history reset! */
export function createPathwayATrappedShortV4R15({
  venue = 'BINANCE_USDM', sym, ewmAlpha = 0.25, thresholdH = 4.44, nwLag = 8,
  maxFieldLatencyMs = 15_000, maxOiLatencyMs = 120_000,
} = {}) {
  const qvHist = [], premHist = [];
  const push = (a, v) => { a.push(v); if (a.length > 96) a.shift(); };
  let prevCloseTs = null, ewmLamPos = null, ewmLamNeg = null, lamPosAge = 0, lamNegAge = 0;
  const det = createDetectorR11({
    arch: 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR', thresholdH, winSize: 48, guardGap: 6, warmup: 10, nwLag,
  });
  const hardReset = () => {
    qvHist.length = 0; premHist.length = 0;
    ewmLamPos = null; ewmLamNeg = null; lamPosAge = 0; lamNegAge = 0;
    det.reset();
  };
  return {
    detectorConfig: { arch: 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR', winSize: 48, guardGap: 6, warmup: 10, nwLag, thresholdH },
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
      const oiPos = Math.tanh(Math.max(0, Math.log(oiNow.oiBase / oiPrev15.oiBase)) / 0.004);
      const basisAtten = 0.5 + 0.5 * Math.tanh((premObs.val - premMed) / Math.max(premMad * 1.4826, 0.0003));
      const u = zAbs > 0 ? zAbs * oiPos * basisAtten : zAbs;
      const d = det.step(u);
      return { pathway: 'A', fired: d.fired, action: d.fired ? 'FIRE_TRAPPED_SHORT_V4_R15' : 'MONITOR', u: r3(u), oiPos: r3(oiPos), stat: d.stat, sym };
    },
  };
}

function rescaleTrade(tr, desiredNotional) {
  const base = tr.slotNotionalUsd;
  if (!(base > 0) || Math.abs(desiredNotional - base) <= 1e-12) return tr;
  const k = desiredNotional / base;
  const fCons = Number.isFinite(tr.fundingConservativeUsd) ? tr.fundingConservativeUsd : (tr.fundingUsd || 0);
  const fOpt = Number.isFinite(tr.fundingOptimisticUsd) ? tr.fundingOptimisticUsd : fCons;
  return {
    ...tr, slotNotionalUsd: desiredNotional, qty: tr.qty * k, grossPriceUsd: tr.grossPriceUsd * k,
    totalFeeUsd: tr.totalFeeUsd * k, actualEntryFeeUsd: tr.actualEntryFeeUsd * k,
    fundingConservativeUsd: fCons * k, fundingOptimisticUsd: fOpt * k,
    mtmMarks: (tr.mtmMarks || []).map((m) => ({
      ...m,
      accruedFundConsUsd: (m.accruedFundConsUsd ?? m.accruedFundUsd ?? 0) * k,
      accruedFundOptUsd: (m.accruedFundOptUsd ?? m.accruedFundUsd ?? 0) * k,
      actualEntryFeeUsd: m.actualEntryFeeUsd * k,
      estAdvExitFeeUsd: m.estAdvExitFeeUsd * k,
      estClsExitFeeUsd: m.estClsExitFeeUsd * k,
    })),
  };
}

/** Hardened R15 portfolio simulator fixing empty-mark flatten lie & exact resolvedAtTs kill stamping! */
export function simulatePortfolioR15(events, {
  startEquityUsd = 1000, slotFrac = 0.05, maxConc = 20, killDDPct = 15, useKill = true,
  capToCurrentEquity = true, unknownReserveLossFrac = 1.0, scaleSlotToEquity = false,
  killPolicy = 'HALT_NEW_ENTRIES',
} = {}) {
  const relevant = (events || []).filter((e) =>
    e && (e.status === 'EXECUTED' || e.status?.startsWith('CENSORED') || e.status?.startsWith('BLOCKED_UNVERIFIED')),
  ).sort((a, b) => {
    if (a.entryTs !== b.entryTs) return a.entryTs - b.entryTs;
    const sa = Number.isFinite(a.signalScore) ? a.signalScore : 0;
    const sb = Number.isFinite(b.signalScore) ? b.signalScore : 0;
    if (sb !== sa) return sb - sa;
    return fnv1a32(`${a.sym}|${a.entryTs}`) - fnv1a32(`${b.sym}|${b.entryTs}`);
  });

  let realizedCons = startEquityUsd, realizedOpt = startEquityUsd;
  let peakClsCons = startEquityUsd, peakClsOpt = startEquityUsd;
  let maxDdConsPct = 0, maxDdOptPct = 0, maxEntryGrossUsd = 0;
  let killedCons = false, killedConsAt = null, killedConsReason = null, insolventCons = false;
  let killedOpt = false, killedOptAt = null, killedOptReason = null;
  let cumGross = 0, cumFees = 0, cumFundCons = 0, cumFundOpt = 0, cumExtReconciled = 0;
  let reconciledExternalCount = 0, flattenedCount = 0, unknownFlattenLocks = 0;
  let skippedOpenPos = 0, skippedUnknownLock = 0, skippedConc = 0, skippedGross = 0, skippedKilled = 0;
  const open = [], unknownLocks = [], taken = [];

  const expireUnknownLocks = (ts) => {
    // Sort expiring locks chronologically so kill stamps at EXACT earliest breaching resolvedAtTs!
    const expiring = unknownLocks.filter((lk) => Number.isFinite(lk.resolvedAtTs) && lk.resolvedAtTs <= ts)
      .sort((a, b) => a.resolvedAtTs - b.resolvedAtTs);
    for (const lk of expiring) {
      const idx = unknownLocks.indexOf(lk);
      if (idx >= 0) unknownLocks.splice(idx, 1);
      const extNet = Number.isFinite(lk.resolvedRealizedNetUsd) ? lk.resolvedRealizedNetUsd : 0;
      realizedCons += extNet; realizedOpt += extNet; cumExtReconciled += extNet;
      reconciledExternalCount++;
      if (useKill && !killedCons && realizedCons <= startEquityUsd * (1 - killDDPct / 100)) {
        killedCons = true; killedConsAt = lk.resolvedAtTs; killedConsReason = 'EXTERNAL_LOCK_RECON_INIT_15';
      }
      if (useKill && !killedOpt && realizedOpt <= startEquityUsd * (1 - killDDPct / 100)) {
        killedOpt = true; killedOptAt = lk.resolvedAtTs; killedOptReason = 'EXTERNAL_LOCK_RECON_INIT_15';
      }
    }
  };

  const flattenOpenAtKill = (ts) => {
    while (open.length) {
      const p = open.shift();
      const tr = p.tr;
      const mk = tr.mtmMarks || [];
      while (p.mIdx + 1 < mk.length && mk[p.mIdx + 1].ts <= ts) p.mIdx++;
      const cur = mk.length && mk[p.mIdx].ts <= ts ? mk[p.mIdx] : null;
      if (!cur || !(cur.advPx > 0)) {
        // FIX: NEVER fabricate $0-loss flatten at entryPx when mark is missing! Fail closed into UNKNOWN_FLATTEN_LOCK!
        unknownLocks.push({
          sym: tr.sym, entryTs: tr.entryTs, resolvedAtTs: Infinity, resolvedRealizedNetUsd: 0,
          slotNotionalUsd: tr.slotNotionalUsd, reservedLossUsd: tr.slotNotionalUsd * unknownReserveLossFrac,
          lockKind: 'UNKNOWN_FLATTEN_LOCK',
        });
        unknownFlattenLocks++;
        continue;
      }
      const accCons = cur.accruedFundConsUsd ?? cur.accruedFundUsd ?? 0;
      const accOpt = cur.accruedFundOptUsd ?? cur.accruedFundUsd ?? accCons;
      const grossPnl = tr.side * tr.qty * (cur.advPx - tr.entryPx);
      const totFee = cur.actualEntryFeeUsd + cur.estAdvExitFeeUsd;
      realizedCons += grossPnl - totFee + accCons;
      realizedOpt += grossPnl - totFee + accOpt;
      cumGross += grossPnl; cumFees += totFee; cumFundCons += accCons; cumFundOpt += accOpt;
      flattenedCount++;
    }
  };

  const evalMtmAt = (ts, allowFlatten = true) => {
    expireUnknownLocks(ts);
    let advConsFloat = 0, clsConsFloat = 0, advOptFloat = 0, clsOptFloat = 0, entryGross = 0;
    for (const p of open) {
      const tr = p.tr, mk = tr.mtmMarks || [];
      while (p.mIdx + 1 < mk.length && mk[p.mIdx + 1].ts <= ts) p.mIdx++;
      const cur = mk.length && mk[p.mIdx].ts <= ts ? mk[p.mIdx] : null;
      const advPx = cur ? cur.advPx : tr.entryPx;
      const clsPx = cur ? cur.clsPx : tr.entryPx;
      const accCons = cur ? (cur.accruedFundConsUsd ?? cur.accruedFundUsd ?? 0) : 0;
      const accOpt = cur ? (cur.accruedFundOptUsd ?? cur.accruedFundUsd ?? accCons) : 0;
      const entryFee = cur ? cur.actualEntryFeeUsd : tr.actualEntryFeeUsd;
      const advExitFee = cur ? cur.estAdvExitFeeUsd : tr.actualEntryFeeUsd;
      const clsExitFee = cur ? cur.estClsExitFeeUsd : tr.actualEntryFeeUsd;
      advConsFloat += tr.side * tr.qty * (advPx - tr.entryPx) + accCons - entryFee - advExitFee;
      clsConsFloat += tr.side * tr.qty * (clsPx - tr.entryPx) + accCons - entryFee - clsExitFee;
      advOptFloat += tr.side * tr.qty * (advPx - tr.entryPx) + accOpt - entryFee - advExitFee;
      clsOptFloat += tr.side * tr.qty * (clsPx - tr.entryPx) + accOpt - entryFee - clsExitFee;
      entryGross += tr.slotNotionalUsd;
    }
    let unknownNotional = 0, unknownLossRes = 0;
    for (const lk of unknownLocks) { unknownNotional += lk.slotNotionalUsd; unknownLossRes += lk.reservedLossUsd; }
    entryGross += unknownNotional;
    if (entryGross > maxEntryGrossUsd) maxEntryGrossUsd = entryGross;

    const advConsEq = realizedCons + advConsFloat - unknownLossRes;
    const clsConsEq = realizedCons + clsConsFloat - unknownLossRes;
    const advOptEq = realizedOpt + advOptFloat;
    const clsOptEq = realizedOpt + clsOptFloat;
    if (advConsEq <= 0) insolventCons = true;
    if (clsConsEq > peakClsCons) peakClsCons = clsConsEq;
    if (clsOptEq > peakClsOpt) peakClsOpt = clsOptEq;
    const ddCons = peakClsCons > 0 ? ((peakClsCons - Math.max(0, advConsEq)) / peakClsCons) * 100 : 100;
    const ddOpt = peakClsOpt > 0 ? ((peakClsOpt - Math.max(0, advOptEq)) / peakClsOpt) * 100 : 100;
    if (ddCons > maxDdConsPct) maxDdConsPct = ddCons;
    if (ddOpt > maxDdOptPct) maxDdOptPct = ddOpt;

    if (useKill) {
      let justKilledCons = false;
      if (!killedCons) {
        if (advConsEq <= startEquityUsd * (1 - killDDPct / 100)) { killedCons = true; killedConsAt = ts; killedConsReason = unknownLossRes > 0 ? 'MTM_INIT_15_WITH_UNKNOWN_RESERVE' : 'MTM_INIT_15'; justKilledCons = true; }
        else if (ddCons >= killDDPct) { killedCons = true; killedConsAt = ts; killedConsReason = unknownLossRes > 0 ? 'MTM_PEAK_15_WITH_UNKNOWN_RESERVE' : 'MTM_PEAK_15'; justKilledCons = true; }
      }
      if (!killedOpt) {
        if (advOptEq <= startEquityUsd * (1 - killDDPct / 100)) { killedOpt = true; killedOptAt = ts; killedOptReason = 'MTM_INIT_15'; }
        else if (ddOpt >= killDDPct) { killedOpt = true; killedOptAt = ts; killedOptReason = 'MTM_PEAK_15'; }
      }
      if (justKilledCons && allowFlatten && killPolicy === 'FLATTEN_IMMEDIATE_AT_KILL_MARK' && open.length) {
        flattenOpenAtKill(ts);
      }
    }
    return { advConsEq, clsConsEq, advOptEq, clsOptEq, entryGross };
  };

  const closeThrough = (limitTs) => {
    while (open.length) {
      open.sort((a, b) => (a.tr.exitTs - b.tr.exitTs) || (fnv1a32(`${a.tr.sym}|${a.tr.exitTs}`) - fnv1a32(`${b.tr.sym}|${b.tr.exitTs}`)));
      const batchTs = open[0].tr.exitTs;
      if (batchTs > limitTs) break;
      while (open.length && open[0].tr.exitTs === batchTs) {
        const { tr } = open.shift();
        const fCons = Number.isFinite(tr.fundingConservativeUsd) ? tr.fundingConservativeUsd : (tr.fundingUsd || 0);
        const fOpt = Number.isFinite(tr.fundingOptimisticUsd) ? tr.fundingOptimisticUsd : fCons;
        realizedCons += tr.grossPriceUsd - tr.totalFeeUsd + fCons;
        realizedOpt += tr.grossPriceUsd - tr.totalFeeUsd + fOpt;
        cumGross += tr.grossPriceUsd; cumFees += tr.totalFeeUsd; cumFundCons += fCons; cumFundOpt += fOpt;
      }
      evalMtmAt(batchTs);
    }
  };

  let curMarkTs = null;
  for (const ev of relevant) {
    if (!open.length && !unknownLocks.length) curMarkTs = (Math.floor(ev.entryTs / M15) + 1) * M15;
    else if (curMarkTs === null) curMarkTs = (Math.floor(ev.entryTs / M15) + 1) * M15;
    else {
      while ((open.length || unknownLocks.length) && curMarkTs <= ev.entryTs) {
        closeThrough(curMarkTs);
        if (open.length || unknownLocks.length) evalMtmAt(curMarkTs);
        curMarkTs += M15;
      }
    }
    closeThrough(ev.entryTs);
    if (!open.length && !unknownLocks.length) curMarkTs = (Math.floor(ev.entryTs / M15) + 1) * M15;
    const mtmNow = evalMtmAt(ev.entryTs);
    if (killedCons) { skippedKilled++; continue; }
    if (unknownLocks.some((lk) => lk.sym === ev.sym)) { skippedUnknownLock++; continue; }
    if (open.some((p) => p.tr.sym === ev.sym)) { skippedOpenPos++; continue; }
    if (open.length + unknownLocks.length >= maxConc) { skippedConc++; continue; }
    const desiredNotional = scaleSlotToEquity ? Math.max(0, mtmNow.clsConsEq * slotFrac) : ev.slotNotionalUsd;
    const grossCap = capToCurrentEquity ? Math.min(startEquityUsd, Math.max(0, mtmNow.clsConsEq)) : startEquityUsd;
    if (!(desiredNotional > 0) || mtmNow.entryGross + desiredNotional > grossCap + 1e-6) { skippedGross++; continue; }
    if (ev.status === 'EXECUTED') {
      const sized = scaleSlotToEquity ? rescaleTrade(ev, desiredNotional) : ev;
      open.push({ tr: sized, mIdx: 0 }); taken.push(sized);
      if (mtmNow.entryGross + sized.slotNotionalUsd > maxEntryGrossUsd) maxEntryGrossUsd = mtmNow.entryGross + sized.slotNotionalUsd;
    } else {
      unknownLocks.push({
        sym: ev.sym, entryTs: ev.entryTs,
        resolvedAtTs: Number.isFinite(ev.resolvedAtTs) ? ev.resolvedAtTs : Infinity,
        resolvedRealizedNetUsd: Number.isFinite(ev.resolvedRealizedNetUsd) ? ev.resolvedRealizedNetUsd : 0,
        slotNotionalUsd: desiredNotional, reservedLossUsd: desiredNotional * unknownReserveLossFrac,
      });
      evalMtmAt(ev.entryTs);
    }
  }
  while (open.length) {
    open.sort((a, b) => a.tr.exitTs - b.tr.exitTs);
    const nextExit = open[0].tr.exitTs;
    while (curMarkTs !== null && curMarkTs < nextExit) { closeThrough(curMarkTs); if (open.length) evalMtmAt(curMarkTs); curMarkTs += M15; }
    closeThrough(nextExit);
  }
  const reconCons = startEquityUsd + cumGross - cumFees + cumFundCons + cumExtReconciled;
  const reconOpt = startEquityUsd + cumGross - cumFees + cumFundOpt + cumExtReconciled;
  return {
    nExecuted: taken.length, activeUnknownLocksAtEnd: unknownLocks.length,
    reconciledExternalCount, flattenedCount, unknownFlattenLocks, insolventCons,
    finalEqCons: r2(realizedCons), finalEqOpt: r2(realizedOpt),
    maxDdConsPct: r2(maxDdConsPct), maxEntryGrossUsd: r2(maxEntryGrossUsd),
    killedCons, killedConsReason, killedConsAt, killedOpt,
    skippedOpenPos, skippedUnknownLock, skippedConc, skippedGross, skippedKilled,
    accountingErrConsUsd: Math.abs(realizedCons - reconCons),
    accountingErrOptUsd: Math.abs(realizedOpt - reconOpt),
  };
}

/**
 * Almgren-Chriss square-root market-impact capacity frontier!
 * RT total cost(Q) = feeRtFrac + 2 * eta * sigmaExec * sqrt(Q / volExecWindow)
 *   where volExecWindow = advUsd / 96 (15m execution slice) and sigmaExec = dailySigma / sqrt(96).
 * Given a hypothetical gross edge per trade `grossEdgeFrac` and `tradesPerMonth` across `activeSlots` (default 20),
 * returns exact peak monthly USD profit, optimal slot size Q*, optimal total AUM (20*Q*), and break-even AUM!
 */
export function capacityFrontierR15({
  advBucketsUsd = [500_000, 2_000_000, 10_000_000, 50_000_000, 200_000_000],
  dailySigma = 0.08,
  eta = 0.5,              // conservative taker/sweep square-root impact coefficient
  feeRtFrac = 0.004,      // 40 bps RT exchange fees/spread base
  grossEdgeFrac = 0.015,  // hypothetical +1.50% gross edge/trade (pure math ceiling test!)
  tradesPerMonth = 40,    // e.g. 20 slots turning over 2x/week ~ 40 trades/month? (1 slot = 1 trade)
  maxConc = 20,
} = {}) {
  const sigma15m = dailySigma / Math.sqrt(96);
  const netEdgeAt0 = grossEdgeFrac - feeRtFrac;
  const rows = [];
  for (const advUsd of advBucketsUsd) {
    const v15m = advUsd / 96;
    if (netEdgeAt0 <= 0) {
      rows.push({ advUsd, optimalSlotUsd: 0, optimalAumUsd: 0, maxMonthlyProfitUsd: 0, breakEvenAumUsd: 0 });
      continue;
    }
    // Maximize f(Q) = Q * (netEdgeAt0 - c * sqrt(Q)) => f'(Q)=0 => sqrt(Q*) = (2/3) * netEdgeAt0 / c
    const c = (2 * eta * sigma15m) / Math.sqrt(v15m);
    const sqrtQStar = ((2 / 3) * netEdgeAt0) / c;
    const qStar = sqrtQStar * sqrtQStar;
    const qBreakEven = (netEdgeAt0 / c) ** 2;
    const netPerTradeAtStar = (1 / 3) * netEdgeAt0; // exact analytical result!
    const monthlyProfitUsd = (tradesPerMonth * qStar) * netPerTradeAtStar;
    const maxPctOfDailyAdv = (qStar / advUsd) * 100;
    rows.push({
      advUsd,
      v15mUsd: Math.round(v15m),
      optimalSlotUsd: Math.round(qStar),
      optimalAumUsd: Math.round(qStar * maxConc),
      slotPctOfAdv: r2(maxPctOfDailyAdv),
      impactRtAtStarBps: r2(c * sqrtQStar * 10_000),
      netEdgeAtStarPct: r2(netPerTradeAtStar * 100),
      maxMonthlyProfitUsd: Math.round(monthlyProfitUsd),
      breakEvenAumUsd: Math.round(qBreakEven * maxConc),
    });
  }
  return { dailySigma, eta, feeRtFrac, grossEdgeFrac, tradesPerMonth, maxConc, rows };
}
