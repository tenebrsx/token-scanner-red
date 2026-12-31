/**
 * engine_r13_multicoin.mjs — Hardened Multi-Coin Single-Account Engine (Long R13)
 *
 * Fixes every remaining crack found across R7, R8, R9, R11, and our own R12:
 *   1) Fixes R12 T1_BAYES_V2 wiring bug: arms on grid-aligned decisionCloseTsMs (checks trig.arm().ok!),
 *      steps strictly contiguous 1m bars, NEVER fabricates missing receiptWallMs, stops immediately
 *      on DISARMED/INVALIDATED/EXPIRED, and enforces fillTs > max(pathwayMaxRx, barRx, confirmTs).
 *   2) Multi-pathway deduplication (A + B + C3 firing on same coin/bar -> 1 order, union pathways, scoped maxRx).
 *   3) Hardened simulatePortfolioR13 fixing ALL 5 R7 portfolio cracks:
 *      - Advances curMarkTs forward cleanly when `open` empties (zero stale pre-entry evalMtmAt / spin)
 *      - Deterministic non-alphabetical tie-break: (signalScore DESC, fnv1a32(sym|ts) ASC)
 *      - Batches simultaneous exits at exact `exitTs` (order-invariant close evaluation)
 *      - Capital-reserving fail-closed UNKNOWN_OPEN_LOCK for CENSORED/unverified positions:
 *        occupies maxConc slot, reserves notional against grossCap (no hidden >1.0x leverage!),
 *        and reserves configurable worst-case loss (default 100% isolated slot) in conservative MTM kill!
 *      - Dual-bound ±15s settlement ambiguity tracking (conservative vs optimistic equity & kill!)
 *        plus separate `maxEntryGrossUsd` and `maxMarkedGrossUsd` reporting!
 */
import { M1, M15, HOUR, CUTOFF_MS, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { createBayesIgnitionTriggerV2 } from '../long_trigger_lab_r8_machine/machine_r8.mjs';
import { resolveExecutableEntryR6b, simulateExactPositionR6b } from '../long_trigger_lab_r6b_autopsy/engine_r6b.mjs';
import { createPathwayCDownsideBetaRsV3 } from '../long_trigger_lab_r11_unified/lab_r11.mjs';
import {
  createPathwayATrappedShortV3R12,
  createPathwayBFlushReclaimV1R12,
} from '../long_trigger_lab_r12_data_and_cracks/r12_crack_fixes.mjs';

/** Deterministic 32-bit FNV-1a hash for non-alphabetical tie-breaks. */
export function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Single-symbol hardened decision & execution wrapper (used by multi-coin coordinator).
 * Unlike R12, T1_BAYES_V2 is grid-aligned, checks arm() status, never fabricates receipts,
 * and stops immediately when disarmed/invalidated/expired.
 */
export function createUnifiedSymbolEngineR13({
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

      // Pathway-scoped receipt timestamp (only fields consumed by winning pathways!)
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
        // Grid-aligned armTsMs === decisionCloseTsMs (NOT off-grid exec.readyTs!)
        const trig = createBayesIgnitionTriggerV2({ venue, maxWaitMin: t1MaxWaitMin });
        const armRes = trig.arm({ armTsMs: inp.decisionCloseTsMs, armPx: inp.b.c, prior60Bars1m });
        if (!armRes.armed) {
          return { fired: true, sym, pathways: winners, maxRx, blockedReason: `T1_ARM_REJECTED_${armRes.reason}`, trade: null };
        }
        let confirmed = null;
        for (let m = 1; m <= t1MaxWaitMin; m++) {
          const expectedCloseTs = inp.decisionCloseTsMs + m * M1;
          const bar = m1Get(expectedCloseTs);
          if (!bar) { confirmed = { status: 'DISARMED_GAP_1M' }; break; }
          if (!Number.isFinite(bar.receiptWallMs)) { confirmed = { status: 'DISARMED_MISSING_RECEIPT' }; break; }
          const res = trig.step(bar);
          if (res.action === 'TRIGGER_FIRE_BAYES_IGNITION') {
            confirmed = {
              status: 'FIRE',
              confirmTs: expectedCloseTs,
              readyRx: Math.max(maxRx, armRes.maxArmRx, bar.receiptWallMs),
              barsSeen: res.barsSeen,
              logOdds: res.logOdds,
            };
            break;
          }
          if (res.action.startsWith('DISARMED') || res.action.startsWith('INVALIDATED') || res.action.startsWith('EXPIRED')) {
            confirmed = { status: res.action };
            break;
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

/**
 * Hardened single-account multi-coin portfolio simulator.
 * Handles both EXECUTED trades and fail-closed CENSORED/unverified records!
 *
 * Each candidate in `events`:
 *   - EXECUTED: { sym, status: 'EXECUTED', entryTs, exitTs, side, qty, entryPx, slotNotionalUsd,
 *                 grossPriceUsd, totalFeeUsd, actualEntryFeeUsd,
 *                 fundingConservativeUsd, fundingOptimisticUsd, mtmMarks: [...], signalScore }
 *   - CENSORED: { sym, status: 'CENSORED_*' | 'BLOCKED_UNVERIFIED*', entryTs, slotNotionalUsd,
 *                 signalScore, resolvedAtTs? (optional explicit reconciliation time) }
 */
export function simulatePortfolioR13(events, {
  startEquityUsd = 1000,
  slotFrac = 0.05,
  maxConc = 20,
  killDDPct = 15,
  useKill = true,
  capToCurrentEquity = true,
  unknownReserveLossFrac = 1.0, // fail-closed: reserve 100% of isolated slot notional on unresolved censor!
  scaleSlotToEquity = false,
} = {}) {
  const relevant = (events || []).filter((e) =>
    e && (e.status === 'EXECUTED' || e.status?.startsWith('CENSORED') || e.status?.startsWith('BLOCKED_UNVERIFIED')),
  );
  // Deterministic non-alphabetical entry ordering: entryTs ASC, signalScore DESC, fnv1a32(sym|entryTs) ASC
  relevant.sort((a, b) => {
    if (a.entryTs !== b.entryTs) return a.entryTs - b.entryTs;
    const sa = Number.isFinite(a.signalScore) ? a.signalScore : 0;
    const sb = Number.isFinite(b.signalScore) ? b.signalScore : 0;
    if (sb !== sa) return sb - sa;
    return fnv1a32(`${a.sym}|${a.entryTs}`) - fnv1a32(`${b.sym}|${b.entryTs}`);
  });

  let realizedCons = startEquityUsd;
  let realizedOpt = startEquityUsd;
  let peakClsCons = startEquityUsd;
  let peakClsOpt = startEquityUsd;
  let maxDdConsPct = 0, maxDdOptPct = 0;
  let maxEntryGrossUsd = 0, maxMarkedGrossUsd = 0;
  let killedCons = false, killedConsAt = null, killedConsReason = null;
  let killedOpt = false, killedOptAt = null, killedOptReason = null;
  let cumGross = 0, cumFees = 0, cumFundCons = 0, cumFundOpt = 0;
  let skippedOpenPos = 0, skippedUnknownLock = 0, skippedConc = 0, skippedGross = 0, skippedKilled = 0;
  let staleEvalCount = 0;

  const open = [];         // { tr, mIdx }
  const unknownLocks = []; // { sym, entryTs, resolvedAtTs, slotNotionalUsd, reservedLossUsd }
  const taken = [];
  const lockedEvents = [];

  const expireUnknownLocks = (ts) => {
    for (let i = unknownLocks.length - 1; i >= 0; i--) {
      if (Number.isFinite(unknownLocks[i].resolvedAtTs) && unknownLocks[i].resolvedAtTs <= ts) {
        unknownLocks.splice(i, 1);
      }
    }
  };

  const evalMtmAt = (ts) => {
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

    // Fail-closed: subtract reserved unknown loss from conservative adverse equity ONLY (optimistic ignores unresolved!)
    const advConsEq = realizedCons + advConsFloat - unknownLossRes;
    const clsConsEq = realizedCons + clsConsFloat;
    const advOptEq = realizedOpt + advOptFloat;
    const clsOptEq = realizedOpt + clsOptFloat;

    if (clsConsEq > peakClsCons) peakClsCons = clsConsEq;
    if (clsOptEq > peakClsOpt) peakClsOpt = clsOptEq;
    const ddCons = peakClsCons > 0 ? ((peakClsCons - advConsEq) / peakClsCons) * 100 : 0;
    const ddOpt = peakClsOpt > 0 ? ((peakClsOpt - advOptEq) / peakClsOpt) * 100 : 0;
    if (ddCons > maxDdConsPct) maxDdConsPct = ddCons;
    if (ddOpt > maxDdOptPct) maxDdOptPct = ddOpt;

    if (useKill) {
      if (!killedCons) {
        if (advConsEq <= startEquityUsd * (1 - killDDPct / 100)) { killedCons = true; killedConsAt = ts; killedConsReason = unknownLossRes > 0 ? 'MTM_INIT_15_WITH_UNKNOWN_RESERVE' : 'MTM_INIT_15'; }
        else if (ddCons >= killDDPct) { killedCons = true; killedConsAt = ts; killedConsReason = unknownLossRes > 0 ? 'MTM_PEAK_15_WITH_UNKNOWN_RESERVE' : 'MTM_PEAK_15'; }
      }
      if (!killedOpt) {
        if (advOptEq <= startEquityUsd * (1 - killDDPct / 100)) { killedOpt = true; killedOptAt = ts; killedOptReason = 'MTM_INIT_15'; }
        else if (ddOpt >= killDDPct) { killedOpt = true; killedOptAt = ts; killedOptReason = 'MTM_PEAK_15'; }
      }
    }
    return { advConsEq, clsConsEq, advOptEq, clsOptEq, entryGross, markedGross };
  };

  // Batch ALL exits sharing the exact same exitTs before evaluating kill (order-invariant!).
  const closeThrough = (limitTs) => {
    while (open.length) {
      open.sort((a, b) => (a.tr.exitTs - b.tr.exitTs) || (fnv1a32(`${a.tr.sym}|${a.tr.exitTs}`) - fnv1a32(`${b.tr.sym}|${b.tr.exitTs}`)));
      const batchTs = open[0].tr.exitTs;
      if (batchTs > limitTs) break;
      while (open.length && open[0].tr.exitTs === batchTs) {
        const { tr } = open.shift();
        const fCons = Number.isFinite(tr.fundingConservativeUsd) ? tr.fundingConservativeUsd : (tr.fundingUsd || 0);
        const fOpt = Number.isFinite(tr.fundingOptimisticUsd) ? tr.fundingOptimisticUsd : fCons;
        const netCons = tr.grossPriceUsd - tr.totalFeeUsd + fCons;
        const netOpt = tr.grossPriceUsd - tr.totalFeeUsd + fOpt;
        realizedCons += netCons;
        realizedOpt += netOpt;
        cumGross += tr.grossPriceUsd;
        cumFees += tr.totalFeeUsd;
        cumFundCons += fCons;
        cumFundOpt += fOpt;
      }
      evalMtmAt(batchTs);
    }
  };

  let curMarkTs = null;
  for (const ev of relevant) {
    // Advance mark clock cleanly when open & unknownLocks are empty (NO stale 30-day spin!)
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
    if (!open.length && !unknownLocks.length) {
      curMarkTs = (Math.floor(ev.entryTs / M15) + 1) * M15;
    }
    const mtmNow = evalMtmAt(ev.entryTs);
    if (killedCons) { skippedKilled++; continue; }
    if (unknownLocks.some((lk) => lk.sym === ev.sym)) { skippedUnknownLock++; continue; }
    if (open.some((p) => p.tr.sym === ev.sym)) { skippedOpenPos++; continue; }
    if (open.length + unknownLocks.length >= maxConc) { skippedConc++; continue; }

    const desiredNotional = scaleSlotToEquity ? Math.max(0, mtmNow.clsConsEq * slotFrac) : ev.slotNotionalUsd;
    const grossCap = capToCurrentEquity ? Math.min(startEquityUsd, mtmNow.clsConsEq) : startEquityUsd;
    if (mtmNow.entryGross + desiredNotional > grossCap + 1e-6) { skippedGross++; continue; }

    if (ev.status === 'EXECUTED') {
      open.push({ tr: ev, mIdx: 0 });
      taken.push(ev);
      // Track immediate post-entry gross immediately (even before next M15 tick!)
      const postEntryGross = mtmNow.entryGross + ev.slotNotionalUsd;
      if (postEntryGross > maxEntryGrossUsd) maxEntryGrossUsd = postEntryGross;
    } else {
      // Fail-closed: lock coin, occupy slot, reserve notional AND worst-case loss!
      const lk = {
        sym: ev.sym,
        entryTs: ev.entryTs,
        resolvedAtTs: Number.isFinite(ev.resolvedAtTs) ? ev.resolvedAtTs : Infinity,
        slotNotionalUsd: desiredNotional,
        reservedLossUsd: desiredNotional * unknownReserveLossFrac,
      };
      unknownLocks.push(lk);
      lockedEvents.push(lk);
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

  const reconCons = startEquityUsd + cumGross - cumFees + cumFundCons;
  const reconOpt = startEquityUsd + cumGross - cumFees + cumFundOpt;
  return {
    nExecuted: taken.length,
    nUnknownLocked: lockedEvents.length,
    activeUnknownLocksAtEnd: unknownLocks.length,
    finalEqCons: r2(realizedCons),
    finalEqOpt: r2(realizedOpt),
    ambigGapUsd: r2(realizedOpt - realizedCons),
    dirEq: r2(startEquityUsd + cumGross - cumFees),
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
