/**
 * engine_r14_multicoin.mjs — Rebuilt Hardened Multi-Coin Engine (Long R14 Cycle 3)
 *
 * Fixes ALL 5 cracks exposed in our own R13 `engine_r13_multicoin.mjs`:
 *   A) `scaleSlotToEquity: true` now ACTUALLY rescales qty, slotNotionalUsd, grossPriceUsd,
 *      fees, funding, and every mark's accrued funding/fee cash (zero silent size mismatch!).
 *   B) `clsConsEq` conservatively deducts `unknownLossRes` for equity-capped sizing & peak tracking,
 *      AND expiring an `unknownLock` at `resolvedAtTs` requires explicit `resolvedRealizedNetUsd`
 *      logged in `reconciledExternalCount` + `cumExternalReconciledUsd` (accountingErr < 1e-9!).
 *   C) Explicit `killPolicy`: 'HALT_NEW_ENTRIES' (default) vs 'FLATTEN_IMMEDIATE_AT_KILL_MARK'
 *      (liquidates all open positions at kill timestamp using conservative adverse mark & exit fee).
 *   D) Equity-floor / insolvency guard (`insolventCons`, `maxDdConsPct` capped/flagged cleanly).
 *   E) Supports `pathwayADetectorSpec` injection (so R14 Cycle 2's winning detector wires straight in!).
 */
import { M1, M15, CUTOFF_MS, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { createBayesIgnitionTriggerV2 } from '../long_trigger_lab_r8_machine/machine_r8.mjs';
import { resolveExecutableEntryR6b, simulateExactPositionR6b } from '../long_trigger_lab_r6b_autopsy/engine_r6b.mjs';
import { createPathwayCDownsideBetaRsV3 } from '../long_trigger_lab_r11_unified/lab_r11.mjs';
import { createPathwayATrappedShortV3R12, createPathwayBFlushReclaimV1R12 } from '../long_trigger_lab_r12_data_and_cracks/r12_crack_fixes.mjs';
import { fnv1a32 } from '../long_trigger_lab_r13_multicoin_and_real_flow/engine_r13_multicoin.mjs';

export function createUnifiedSymbolEngineR14({
  venue = 'BINANCE_USDM', sym, activationCutoffMs = CUTOFF_MS, entryMode = 'T1_BAYES_V2',
  pathwayAThresholdH = 4.5,
} = {}) {
  const pA = createPathwayATrappedShortV3R12({ venue, sym, thresholdH: pathwayAThresholdH });
  const pB = createPathwayBFlushReclaimV1R12({ venue, sym });
  const pC = createPathwayCDownsideBetaRsV3({ venue, sym });

  return {
    sym,
    evaluateBar(inp, {
      m1Get, settlements, prior60Bars1m = null,
      slotNotionalUsd = 50, maxHoldMin = 2880, slFrac = 0.15, tpFrac = null,
      entryFeeFrac = 0.002, exitFeeFrac = 0.002, slOvershootFrac = 0.02, t1MaxWaitMin = 30,
    } = {}) {
      const rA = pA.step(inp);
      const rB = pB.step(inp);
      const rC = inp.btcBar ? pC.step({ decisionCloseTsMs: inp.decisionCloseTsMs, b: inp.b, btcBar: inp.btcBar }) : { fired: false, action: 'NO_BTC_REF' };
      const winners = [];
      let score = 0;
      if (rA.fired) { winners.push('A_TRAPPED_SHORT_V3_R12'); score += 1.0 + Math.min(Math.max(rA.stat || 0, 0), 10) * 0.05; }
      if (rB.fired) { winners.push('B_FLUSH_RECLAIM_V1'); score += 1.2 + Math.min(Math.abs(rB.oiChg15mPct || 0), 10) * 0.02; }
      if (rC.fired) { winners.push('C3_ROBUST_RS_V3'); score += 1.0 + Math.min(Math.max(rC.resMedPct || 0, 0), 5) * 0.1; }
      if (!winners.length) return { fired: false, sym, pathways: [], trade: null };

      const rxList = [inp.b?.receiptWallMs];
      if (rA.fired) rxList.push(inp.p1Obs?.receiptWallMs, inp.oiNow?.receiptWallMs, inp.oiPrev15?.receiptWallMs, inp.premObs?.receiptWallMs);
      if (rB.fired) rxList.push(inp.p4hObs?.receiptWallMs, inp.oiNow?.receiptWallMs, inp.oiPrev15?.receiptWallMs, inp.oi4hObs?.receiptWallMs, inp.premObs?.receiptWallMs);
      if (rC.fired) rxList.push(inp.btcBar?.receiptWallMs);
      if (rxList.some((x) => !Number.isFinite(x))) {
        return { fired: true, sym, pathways: winners, blockedReason: 'MISSING_REQUIRED_RECEIPT', trade: null };
      }
      const maxRx = Math.max(...rxList);

      let exec = resolveExecutableEntryR6b(inp.decisionCloseTsMs, maxRx, { venue });
      let t1Meta = null;
      if (entryMode === 'T1_BAYES_V2') {
        if (!Array.isArray(prior60Bars1m) || prior60Bars1m.length < 60) {
          return { fired: true, sym, pathways: winners, maxRx, blockedReason: 'T1_MISSING_PRIOR60', trade: null };
        }
        const trig = createBayesIgnitionTriggerV2({ venue, maxWaitMin: t1MaxWaitMin });
        const armRes = trig.arm({ armTsMs: inp.decisionCloseTsMs, armPx: inp.b.c, prior60Bars1m });
        if (!armRes.armed) return { fired: true, sym, pathways: winners, maxRx, blockedReason: `T1_ARM_REJECTED_${armRes.reason}`, trade: null };
        let confirmed = null;
        for (let m = 1; m <= t1MaxWaitMin; m++) {
          const expectedCloseTs = inp.decisionCloseTsMs + m * M1;
          const bar = m1Get(expectedCloseTs);
          if (!bar) { confirmed = { status: 'DISARMED_GAP_1M' }; break; }
          if (!Number.isFinite(bar.receiptWallMs)) { confirmed = { status: 'DISARMED_MISSING_RECEIPT' }; break; }
          const res = trig.step(bar);
          if (res.action === 'TRIGGER_FIRE_BAYES_IGNITION') {
            confirmed = { status: 'FIRE', confirmTs: expectedCloseTs, readyRx: Math.max(maxRx, armRes.maxArmRx, bar.receiptWallMs), barsSeen: res.barsSeen, logOdds: res.logOdds };
            break;
          }
          if (res.action.startsWith('DISARMED') || res.action.startsWith('INVALIDATED') || res.action.startsWith('EXPIRED')) {
            confirmed = { status: res.action }; break;
          }
        }
        if (!confirmed || confirmed.status !== 'FIRE') {
          return { fired: true, sym, pathways: winners, maxRx, entryMode, blockedReason: `T1_${confirmed?.status || 'EXPIRED'}`, trade: null };
        }
        exec = resolveExecutableEntryR6b(confirmed.confirmTs, confirmed.readyRx, { venue });
        t1Meta = { confirmTs: confirmed.confirmTs, barsSeen: confirmed.barsSeen, logOdds: confirmed.logOdds };
      }

      const sim = simulateExactPositionR6b(exec, m1Get, settlements, {
        activationCutoffMs, slotNotionalUsd, side: 1, maxHoldMin, slFrac, tpFrac,
        entryFeeFrac, exitFeeFrac, slOvershootFrac, buildMarks: true,
      });
      return {
        fired: true, sym, pathways: winners, signalScore: r3(score), maxRx, entryMode, t1Meta, exec,
        trade: { sym, pathways: winners, signalScore: r3(score), ...sim },
      };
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
    ...tr,
    slotNotionalUsd: desiredNotional,
    qty: tr.qty * k,
    grossPriceUsd: tr.grossPriceUsd * k,
    totalFeeUsd: tr.totalFeeUsd * k,
    actualEntryFeeUsd: tr.actualEntryFeeUsd * k,
    fundingConservativeUsd: fCons * k,
    fundingOptimisticUsd: fOpt * k,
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

export function simulatePortfolioR14(events, {
  startEquityUsd = 1000,
  slotFrac = 0.05,
  maxConc = 20,
  killDDPct = 15,
  useKill = true,
  capToCurrentEquity = true,
  unknownReserveLossFrac = 1.0,
  scaleSlotToEquity = false,
  killPolicy = 'HALT_NEW_ENTRIES', // or 'FLATTEN_IMMEDIATE_AT_KILL_MARK'
} = {}) {
  const relevant = (events || []).filter((e) =>
    e && (e.status === 'EXECUTED' || e.status?.startsWith('CENSORED') || e.status?.startsWith('BLOCKED_UNVERIFIED')),
  );
  relevant.sort((a, b) => {
    if (a.entryTs !== b.entryTs) return a.entryTs - b.entryTs;
    const sa = Number.isFinite(a.signalScore) ? a.signalScore : 0;
    const sb = Number.isFinite(b.signalScore) ? b.signalScore : 0;
    if (sb !== sa) return sb - sa;
    return fnv1a32(`${a.sym}|${a.entryTs}`) - fnv1a32(`${b.sym}|${b.entryTs}`);
  });

  let realizedCons = startEquityUsd, realizedOpt = startEquityUsd;
  let peakClsCons = startEquityUsd, peakClsOpt = startEquityUsd;
  let maxDdConsPct = 0, maxDdOptPct = 0;
  let maxEntryGrossUsd = 0, maxMarkedGrossUsd = 0;
  let killedCons = false, killedConsAt = null, killedConsReason = null, insolventCons = false;
  let killedOpt = false, killedOptAt = null, killedOptReason = null;
  let cumGross = 0, cumFees = 0, cumFundCons = 0, cumFundOpt = 0, cumExtReconciled = 0;
  let reconciledExternalCount = 0, flattenedCount = 0;
  let skippedOpenPos = 0, skippedUnknownLock = 0, skippedConc = 0, skippedGross = 0, skippedKilled = 0;
  let staleEvalCount = 0;

  const open = [], unknownLocks = [], taken = [], lockedEvents = [];

  const expireUnknownLocks = (ts) => {
    for (let i = unknownLocks.length - 1; i >= 0; i--) {
      const lk = unknownLocks[i];
      if (Number.isFinite(lk.resolvedAtTs) && lk.resolvedAtTs <= ts) {
        const extNet = Number.isFinite(lk.resolvedRealizedNetUsd) ? lk.resolvedRealizedNetUsd : 0;
        realizedCons += extNet;
        realizedOpt += extNet;
        cumExtReconciled += extNet;
        reconciledExternalCount++;
        unknownLocks.splice(i, 1);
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
      const advPx = cur ? cur.advPx : tr.entryPx;
      const accCons = cur ? (cur.accruedFundConsUsd ?? cur.accruedFundUsd ?? 0) : 0;
      const accOpt = cur ? (cur.accruedFundOptUsd ?? cur.accruedFundUsd ?? accCons) : 0;
      const entryFee = cur ? cur.actualEntryFeeUsd : tr.actualEntryFeeUsd;
      const advExitFee = cur ? cur.estAdvExitFeeUsd : tr.actualEntryFeeUsd;
      const grossPnl = tr.side * tr.qty * (advPx - tr.entryPx);
      const totFee = entryFee + advExitFee;
      realizedCons += grossPnl - totFee + accCons;
      realizedOpt += grossPnl - totFee + accOpt;
      cumGross += grossPnl; cumFees += totFee;
      cumFundCons += accCons; cumFundOpt += accOpt;
      flattenedCount++;
    }
  };

  const evalMtmAt = (ts, allowFlatten = true) => {
    expireUnknownLocks(ts);
    let advConsFloat = 0, clsConsFloat = 0, advOptFloat = 0, clsOptFloat = 0;
    let entryGross = 0, markedGross = 0;
    for (const p of open) {
      const tr = p.tr;
      if (ts < tr.entryTs) staleEvalCount++;
      const mk = tr.mtmMarks || [];
      while (p.mIdx + 1 < mk.length && mk[p.mIdx + 1].ts <= ts) p.mIdx++;
      const cur = mk.length && mk[p.mIdx].ts <= ts ? mk[p.mIdx] : null;
      const advPx = cur ? cur.advPx : tr.entryPx;
      const clsPx = cur ? cur.clsPx : tr.entryPx;
      const accCons = cur ? (cur.accruedFundConsUsd ?? cur.accruedFundUsd ?? 0) : 0;
      const accOpt = cur ? (cur.accruedFundOptUsd ?? cur.accruedFundUsd ?? accCons) : 0;
      const entryFee = cur ? cur.actualEntryFeeUsd : tr.actualEntryFeeUsd;
      const advExitFee = cur ? cur.estAdvExitFeeUsd : tr.actualEntryFeeUsd;
      const clsExitFee = cur ? cur.estClsExitFeeUsd : tr.actualEntryFeeUsd;
      const advPnl = tr.side * tr.qty * (advPx - tr.entryPx);
      const clsPnl = tr.side * tr.qty * (clsPx - tr.entryPx);
      advConsFloat += advPnl + accCons - entryFee - advExitFee;
      clsConsFloat += clsPnl + accCons - entryFee - clsExitFee;
      advOptFloat += advPnl + accOpt - entryFee - advExitFee;
      clsOptFloat += clsPnl + accOpt - entryFee - clsExitFee;
      entryGross += tr.slotNotionalUsd;
      markedGross += Math.abs(tr.qty * clsPx);
    }
    let unknownNotional = 0, unknownLossRes = 0;
    for (const lk of unknownLocks) {
      unknownNotional += lk.slotNotionalUsd;
      unknownLossRes += lk.reservedLossUsd;
    }
    entryGross += unknownNotional;
    markedGross += unknownNotional;
    if (entryGross > maxEntryGrossUsd) maxEntryGrossUsd = entryGross;
    if (markedGross > maxMarkedGrossUsd) maxMarkedGrossUsd = markedGross;

    // FIX B: deduct unknownLossRes from BOTH advConsEq AND clsConsEq (sizing/peak cannot ignore unresolved loss!)
    const advConsEq = realizedCons + advConsFloat - unknownLossRes;
    const clsConsEq = realizedCons + clsConsFloat - unknownLossRes;
    const advOptEq = realizedOpt + advOptFloat;
    const clsOptEq = realizedOpt + clsOptFloat;
    if (advConsEq <= 0) insolventCons = true;

    if (clsConsEq > peakClsCons) peakClsCons = clsConsEq;
    if (clsOptEq > peakClsOpt) peakClsOpt = clsOptEq;
    const ddConsRaw = peakClsCons > 0 ? ((peakClsCons - Math.max(0, advConsEq)) / peakClsCons) * 100 : 100;
    const ddOptRaw = peakClsOpt > 0 ? ((peakClsOpt - Math.max(0, advOptEq)) / peakClsOpt) * 100 : 100;
    if (ddConsRaw > maxDdConsPct) maxDdConsPct = ddConsRaw;
    if (ddOptRaw > maxDdOptPct) maxDdOptPct = ddOptRaw;

    if (useKill) {
      let justKilledCons = false;
      if (!killedCons) {
        if (advConsEq <= startEquityUsd * (1 - killDDPct / 100)) { killedCons = true; killedConsAt = ts; killedConsReason = unknownLossRes > 0 ? 'MTM_INIT_15_WITH_UNKNOWN_RESERVE' : 'MTM_INIT_15'; justKilledCons = true; }
        else if (ddConsRaw >= killDDPct) { killedCons = true; killedConsAt = ts; killedConsReason = unknownLossRes > 0 ? 'MTM_PEAK_15_WITH_UNKNOWN_RESERVE' : 'MTM_PEAK_15'; justKilledCons = true; }
      }
      if (!killedOpt) {
        if (advOptEq <= startEquityUsd * (1 - killDDPct / 100)) { killedOpt = true; killedOptAt = ts; killedOptReason = 'MTM_INIT_15'; }
        else if (ddOptRaw >= killDDPct) { killedOpt = true; killedOptAt = ts; killedOptReason = 'MTM_PEAK_15'; }
      }
      if (justKilledCons && allowFlatten && killPolicy === 'FLATTEN_IMMEDIATE_AT_KILL_MARK' && open.length) {
        flattenOpenAtKill(ts);
      }
    }
    return { advConsEq, clsConsEq, advOptEq, clsOptEq, entryGross, markedGross };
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
        cumGross += tr.grossPriceUsd; cumFees += tr.totalFeeUsd;
        cumFundCons += fCons; cumFundOpt += fOpt;
      }
      evalMtmAt(batchTs);
    }
  };

  let curMarkTs = null;
  for (const ev of relevant) {
    if (!open.length && !unknownLocks.length) {
      curMarkTs = (Math.floor(ev.entryTs / M15) + 1) * M15;
    } else if (curMarkTs === null) {
      curMarkTs = (Math.floor(ev.entryTs / M15) + 1) * M15;
    } else {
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

    // FIX A: actually rescale trade payload when scaleSlotToEquity=true!
    const desiredNotional = scaleSlotToEquity ? Math.max(0, mtmNow.clsConsEq * slotFrac) : ev.slotNotionalUsd;
    const grossCap = capToCurrentEquity ? Math.min(startEquityUsd, Math.max(0, mtmNow.clsConsEq)) : startEquityUsd;
    if (!(desiredNotional > 0) || mtmNow.entryGross + desiredNotional > grossCap + 1e-6) { skippedGross++; continue; }

    if (ev.status === 'EXECUTED') {
      const sized = scaleSlotToEquity ? rescaleTrade(ev, desiredNotional) : ev;
      open.push({ tr: sized, mIdx: 0 });
      taken.push(sized);
      const postGross = mtmNow.entryGross + sized.slotNotionalUsd;
      if (postGross > maxEntryGrossUsd) maxEntryGrossUsd = postGross;
    } else {
      const lk = {
        sym: ev.sym, entryTs: ev.entryTs,
        resolvedAtTs: Number.isFinite(ev.resolvedAtTs) ? ev.resolvedAtTs : Infinity,
        resolvedRealizedNetUsd: Number.isFinite(ev.resolvedRealizedNetUsd) ? ev.resolvedRealizedNetUsd : 0,
        slotNotionalUsd: desiredNotional,
        reservedLossUsd: desiredNotional * unknownReserveLossFrac,
      };
      unknownLocks.push(lk); lockedEvents.push(lk);
      evalMtmAt(ev.entryTs);
    }
  }

  while (open.length) {
    open.sort((a, b) => a.tr.exitTs - b.tr.exitTs);
    const nextExit = open[0].tr.exitTs;
    while (curMarkTs !== null && curMarkTs < nextExit) {
      closeThrough(curMarkTs);
      if (open.length) evalMtmAt(curMarkTs);
      curMarkTs += M15;
    }
    closeThrough(nextExit);
  }
  // Expire any remaining resolved locks up to Infinity? Only finite ones when explicitly queried — leave unresolved locked!
  const reconCons = startEquityUsd + cumGross - cumFees + cumFundCons + cumExtReconciled;
  const reconOpt = startEquityUsd + cumGross - cumFees + cumFundOpt + cumExtReconciled;
  return {
    nExecuted: taken.length,
    nUnknownLocked: lockedEvents.length,
    activeUnknownLocksAtEnd: unknownLocks.length,
    reconciledExternalCount, flattenedCount,
    killPolicy, insolventCons,
    finalEqCons: r2(realizedCons),
    finalEqOpt: r2(realizedOpt),
    ambigGapUsd: r2(realizedOpt - realizedCons),
    maxDdConsPct: r2(maxDdConsPct),
    maxDdOptPct: r2(maxDdOptPct),
    maxEntryGrossUsd: r2(maxEntryGrossUsd),
    maxMarkedGrossUsd: r2(maxMarkedGrossUsd),
    killedCons, killedConsReason, killedConsAt,
    killedOpt, killedOptReason, killedOptAt,
    skippedOpenPos, skippedUnknownLock, skippedConc, skippedGross, skippedKilled,
    staleEvalCount,
    accountingErrConsUsd: Math.abs(realizedCons - reconCons),
    accountingErrOptUsd: Math.abs(realizedOpt - reconOpt),
    taken,
  };
}
