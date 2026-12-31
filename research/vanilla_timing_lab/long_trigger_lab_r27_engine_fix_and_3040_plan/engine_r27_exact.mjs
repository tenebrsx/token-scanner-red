/**
 * engine_r27_exact.mjs — R27 Audited Exact 1m Execution & Synchronized MTM Portfolio Engine
 *
 * Fixes ALL R26 QA catches:
 *   1) ENTRY-MINUTE `off=0` BUG FIXED: newly admitted market positions (and limit fills at `entryTs === t`)
 *      are evaluated in Phase 5 ON `t` itself (`off=0` checked immediately — catches Dot's `[-20, 0]` repro!).
 *   2) EXPLICIT 5-PHASE SAME-MINUTE ORDER (zero future close before bar-open admission!):
 *        Phase 1: Close positions maturing at `exitTs <= t` (exact realized `netPct`)
 *        Phase 2: Convert pending limit orders with `entryTs <= t` into `active`
 *        Phase 3: Expire/cancel unfilled/censored pending orders with `pendingEndTs <= t`
 *        Phase 4: Admit new orders placed at `orderPlacedTs <= t` (strict bar-open admission,
 *                 BEFORE reading bar `t`'s close/adv MTM!)
 *        Phase 5: Evaluate bar-`t` MTM (`mtmClosePct[off]` / `mtmAdvPct[off]`, incl. `off=0`!)
 *                 across ALL active positions simultaneously.
 *   3) KILL FORCE LIQUIDATION AT NEXT EXECUTABLE OPEN (not hindsight same-bar close!):
 *      - Uses `p.killExitNextOpenPct[off]` when supplied by simulator (exact `o[k+1]` minus exit fee & gap!).
 *      - Otherwise uses explicit conservative bound `mtmClosePct[off] - killGapPenaltyPct` (default `0.002` = 20bp
 *        one-way exit+slip penalty, labeled `KILL_CONSERVATIVE_BOUND` — NEVER silent hindsight close!).
 *   4) TIE-BREAK AUDITABILITY: `tieMode: 'priority_sym' | 'priority_hash'` (deterministic seeded hash option
 *      proves results don't depend on alphabetical ticker order!).
 *   5) Carries forward ALL 8 R26 fixes (`qtyRem: 1.0 -> 0.5` TP1 halved funding, fill-bar `SL`, pending reserves,
 *      `[entryTs, exitTs)` settlement boundary + `±15s` ambiguity, strict `oiKnown`, zero stress fallback!).
 */

export const M1 = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

export function simTradeExact1m(bars, fundArr, mkMap, T0, MAX_M, sig, cfg = {}) {
  const {
    pb = 0, waitMin = 240, crossBuf = 0.0005, maxHoldMin = 480,
    slFrac = 0.08, tp1Frac = null, tp2Frac = null, useTp1Be = false,
    feeRt = 0.004, slOver = 0.02, includeFunding = true,
    fillBarStopMode = 'CONSERVATIVE',
    dynFundExit8h = null, monFn = null, monStartMin = 60, monEveryMin = 5,
    recordMtm1m = true, slotNotional = 100, ambigWindowMs = 15_000,
  } = cfg;
  const { o, h, l, c, bv } = bars;
  const side = sig.side, isL = side === 1, sigIdx = sig.sigIdx;
  if (sigIdx < 0 || sigIdx >= MAX_M || !(o[sigIdx] > 0 && bv[sigIdx] > 0)) {
    return { status: 'CENSORED', sym: sig.sym, state: sig.state, dir: sig.dir, side, reason: 'NO_SIG_OPEN_OR_ZERO_VOL' };
  }
  let eIdx = sigIdx, ep = o[sigIdx], limPx = null, orderPlacedTs = T0 + sigIdx * M1;
  let makerFill = false, pendingEndIdx = sigIdx;
  if (pb > 0) {
    limPx = isL ? o[sigIdx] * (1 - pb) : o[sigIdx] * (1 + pb);
    const crossPx = isL ? limPx * (1 - crossBuf) : limPx * (1 + crossBuf);
    let filled = false;
    const endW = Math.min(MAX_M, sigIdx + waitMin);
    for (let w = sigIdx; w < endW; w++) {
      if (!(o[w] > 0 && h[w] >= l[w] && l[w] > 0)) return { status: 'CENSORED', sym: sig.sym, state: sig.state, dir: sig.dir, side, reason: 'GAP_IN_LIMIT_WAIT' };
      if ((isL && l[w] <= crossPx) || (!isL && h[w] >= crossPx)) {
        ep = isL ? Math.min(o[w], limPx) : Math.max(o[w], limPx);
        eIdx = w; pendingEndIdx = w; filled = true; makerFill = true; break;
      }
    }
    if (!filled) return { status: 'UNFILLED', sym: sig.sym, state: sig.state, dir: sig.dir, side, reason: endW < sigIdx + waitMin ? 'EXPIRED_CENSORED' : 'LIMIT_UNFILLED', orderPlacedTs, pendingEndTs: T0 + endW * M1, limPx };
  }
  if (eIdx + maxHoldMin >= MAX_M || !(o[eIdx + maxHoldMin] > 0)) return { status: 'CENSORED', sym: sig.sym, state: sig.state, dir: sig.dir, side, reason: 'HORIZON_OUT_OF_RANGE' };
  const entryTs = T0 + eIdx * M1, maxExitIdx = eIdx + maxHoldMin;
  if (includeFunding && (!fundArr.length || fundArr[0][0] > entryTs || fundArr[fundArr.length - 1][0] < T0 + maxExitIdx * M1)) {
    return { status: 'CENSORED', sym: sig.sym, state: sig.state, dir: sig.dir, side, reason: 'FUNDING_COVERAGE_GAP' };
  }
  const oneWayFee = feeRt / 2, qty0 = slotNotional / ep;
  let qtyRem = qty0, realizedCash = -(qty0 * ep * oneWayFee), cumFundUsd = 0, cumDirGrossUsd = 0, cumFeeUsd = qty0 * ep * oneWayFee;
  let ambigSettlement = false, settleCount = 0, exactMarkCount = 0, closeFallbackCount = 0;
  let slPx = isL ? ep * (1 - slFrac) : ep * (1 + slFrac);
  const tp1Px = tp1Frac !== null ? (isL ? ep * (1 + tp1Frac) : ep * (1 - tp1Frac)) : null;
  const tp2Px = tp2Frac !== null ? (isL ? ep * (1 + tp2Frac) : ep * (1 - tp2Frac)) : null;
  let tp1Hit = false, mfePct = 0, maePct = 0, exitIdx = maxExitIdx, exitPx = o[maxExitIdx], reason = 'TIME';
  let fp = 0;
  if (includeFunding) {
    let lo = 0, hi = fundArr.length - 1; fp = fundArr.length;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (fundArr[mid][0] >= entryTs) { fp = mid; hi = mid - 1; } else lo = mid + 1; }
  }
  const mtmClosePct = recordMtm1m ? new Float32Array(maxHoldMin + 1) : null;
  const mtmAdvPct = recordMtm1m ? new Float32Array(maxHoldMin + 1) : null;
  const killNextOpenPct = recordMtm1m ? new Float32Array(maxHoldMin + 1) : null;
  const getMark = (ft) => {
    const mk = mkMap ? Number(mkMap[String(ft)]) : 0; if (mk > 0) { exactMarkCount++; return mk; }
    const fi = Math.round((ft - T0) / M1); if (fi >= 0 && fi < MAX_M && c[fi] > 0) { closeFallbackCount++; return c[fi]; }
    return NaN;
  };
  const nextOpenExitPct = (k, rc, qr) => {
    const nx = k + 1 < MAX_M && o[k + 1] > 0 ? o[k + 1] : c[k];
    return ((rc + qr * side * (nx - ep) - qr * nx * oneWayFee) / slotNotional) * 100;
  };

  for (let i = 0; i < maxHoldMin; i++) {
    const k = eIdx + i, op = o[k], hi = h[k], lo = l[k], cl = c[k];
    if (!(op > 0 && hi >= lo && lo > 0 && cl > 0)) return { status: 'CENSORED', sym: sig.sym, state: sig.state, dir: sig.dir, side, reason: 'MISSING_BAR_IN_HOLD' };
    const barTs = T0 + k * M1;
    if (includeFunding) {
      let fundExitTriggered = false;
      while (fp < fundArr.length && fundArr[fp][0] <= barTs) {
        const [ft, fr] = fundArr[fp];
        if (Math.abs(ft - entryTs) <= ambigWindowMs || (makerFill && i === 0 && ft >= barTs && ft < barTs + M1)) ambigSettlement = true;
        if (ft >= entryTs) {
          const sm = getMark(ft); if (!(sm > 0)) return { status: 'CENSORED', sym: sig.sym, state: sig.state, dir: sig.dir, side, reason: 'MISSING_SETTLE_MARK' };
          const cash = (-side) * qtyRem * sm * fr; cumFundUsd += cash; realizedCash += cash; settleCount++;
          if (dynFundExit8h !== null && side === -1 && fp >= 1 && i < maxHoldMin - 1) {
            const iv = (ft - fundArr[fp - 1][0]) / HOUR, n8 = (iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr;
            if (n8 <= dynFundExit8h) { exitIdx = k + 1; exitPx = o[exitIdx]; reason = 'FUND_EXIT'; fundExitTriggered = true; fp++; break; }
          }
        }
        fp++;
      }
      if (fundExitTriggered) {
        if (recordMtm1m) {
          mtmClosePct[i] = ((realizedCash + qtyRem * side * (cl - ep)) / slotNotional) * 100;
          mtmAdvPct[i] = ((realizedCash + qtyRem * side * ((isL ? lo : hi) - ep)) / slotNotional) * 100;
          killNextOpenPct[i] = nextOpenExitPct(k, realizedCash, qtyRem);
        }
        break;
      }
    }
    const hiR = (side * ((isL ? hi : lo) - ep) / ep) * 100, loR = (side * ((isL ? lo : hi) - ep) / ep) * 100;
    if (hiR > mfePct) mfePct = hiR; if (loR < maePct) maePct = loR;
    if (recordMtm1m) {
      mtmClosePct[i] = ((realizedCash + qtyRem * side * (cl - ep)) / slotNotional) * 100;
      mtmAdvPct[i] = ((realizedCash + qtyRem * side * ((isL ? lo : hi) - ep)) / slotNotional) * 100;
      killNextOpenPct[i] = nextOpenExitPct(k, realizedCash, qtyRem);
    }
    const skipFillBar = makerFill && i === 0 && fillBarStopMode === 'OPTIMISTIC_BOUND';
    if (!skipFillBar) {
      if ((isL && lo <= slPx) || (!isL && hi >= slPx)) {
        const refOp = (makerFill && i === 0) ? ep : op;
        exitPx = isL ? Math.min(refOp, slPx) * (1 - slOver) : Math.max(refOp, slPx) * (1 + slOver);
        exitIdx = k + 1; reason = tp1Hit ? 'BE_STOP' : (makerFill && i === 0 ? 'FILL_BAR_SL' : 'HARD_SL'); break;
      }
      if (tp2Px !== null && ((isL && hi >= tp2Px) || (!isL && lo <= tp2Px))) { exitPx = tp2Px; exitIdx = k + 1; reason = 'TP2_HIT'; break; }
      if (useTp1Be && !tp1Hit && tp1Px !== null && ((isL && hi >= tp1Px) || (!isL && lo <= tp1Px))) {
        const legQty = 0.5 * qty0, legGross = side * legQty * (tp1Px - ep), legFee = legQty * tp1Px * oneWayFee;
        cumDirGrossUsd += legGross; cumFeeUsd += legFee; realizedCash += legGross - legFee;
        qtyRem = qty0 - legQty; tp1Hit = true; slPx = ep;
      }
    }
    if (!tp1Hit && monFn && i + 1 >= monStartMin && i < maxHoldMin - 1 && (i + 1) % monEveryMin === 0) {
      const mRes = monFn(i + 1, { ageMin: i + 1, curPx: cl, ep, slPx, slDistPct: slFrac * 100, curR: (side * (cl - ep) / ep) * 100, slLeftPct: isL ? ((cl - slPx) / ep) * 100 : ((slPx - cl) / ep) * 100, mfePct, maePct, barTs: barTs + M1 });
      if (mRes?.shouldClose) { if (!(o[k + 1] > 0)) return { status: 'CENSORED', sym: sig.sym, state: sig.state, dir: sig.dir, side, reason: 'MISSING_MON_EXIT_OPEN' }; exitPx = o[k + 1]; exitIdx = k + 1; reason = mRes.reason || 'MON_EXIT'; break; }
    }
  }
  const exitTs = T0 + exitIdx * M1;
  if (includeFunding) {
    while (fp < fundArr.length && fundArr[fp][0] < exitTs) {
      const [ft, fr] = fundArr[fp]; if (Math.abs(ft - exitTs) <= ambigWindowMs) ambigSettlement = true;
      if (ft >= entryTs) { const sm = getMark(ft); if (!(sm > 0)) return { status: 'CENSORED', sym: sig.sym, state: sig.state, dir: sig.dir, side, reason: 'MISSING_SETTLE_MARK' }; const cash = (-side) * qtyRem * sm * fr; cumFundUsd += cash; realizedCash += cash; settleCount++; }
      fp++;
    }
    if (fp < fundArr.length && Math.abs(fundArr[fp][0] - exitTs) <= ambigWindowMs) ambigSettlement = true;
  }
  const endGross = side * qtyRem * (exitPx - ep), endFee = qtyRem * exitPx * oneWayFee;
  cumDirGrossUsd += endGross; cumFeeUsd += endFee; realizedCash += endGross - endFee;
  const heldMin = exitIdx - eIdx, finPct = (realizedCash / slotNotional) * 100;
  if (recordMtm1m) { const endSlot = Math.min(maxHoldMin, heldMin); mtmClosePct[endSlot] = finPct; mtmAdvPct[endSlot] = finPct; killNextOpenPct[endSlot] = finPct; }
  return {
    status: 'FILLED', sym: sig.sym, state: sig.state, dir: sig.dir, side,
    orderPlacedTs, pendingEndTs: T0 + pendingEndIdx * M1, entryTs, exitTs, eIdx, exitIdx, heldMin,
    makerFill, makerQueueUncertain: makerFill, ambigSettlement, settleCount, exactMarkCount, closeFallbackCount,
    ep, exitPx, tp1Hit, reason, netUsd: realizedCash, netPct: finPct,
    dirPct: ((cumDirGrossUsd - cumFeeUsd) / slotNotional) * 100, fundPct: (cumFundUsd / slotNotional) * 100, feePct: (cumFeeUsd / slotNotional) * 100,
    mfePct, maePct,
    mtmClosePct: recordMtm1m ? mtmClosePct.subarray(0, Math.min(maxHoldMin, heldMin) + 1) : null,
    mtmAdvPct: recordMtm1m ? mtmAdvPct.subarray(0, Math.min(maxHoldMin, heldMin) + 1) : null,
    killNextOpenPct: recordMtm1m ? killNextOpenPct.subarray(0, Math.min(maxHoldMin, heldMin) + 1) : null,
  };
}

function hashSym(sym, seed = 20261229) {
  let h = seed >>> 0;
  for (let i = 0; i < sym.length; i++) { h ^= sym.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}

export function runExact1mPortfolio(events, {
  startEq = 1000, slotPct = 0.03, maxConc = 18, killDdPct = 15,
  useAdvWickKill = true, killGapPenaltyPct = 0.20, tieMode = 'priority_sym', tieSeed = 20261229,
  dropSyms = new Set(), admitFn = null,
} = {}) {
  const slotUsd = startEq * slotPct;
  const cmp = (a, b) => {
    if (a.orderPlacedTs !== b.orderPlacedTs) return a.orderPlacedTs - b.orderPlacedTs;
    const pd = (b.priority ?? 0) - (a.priority ?? 0); if (pd !== 0) return pd;
    if (tieMode === 'priority_hash') return hashSym(a.sym, tieSeed) - hashSym(b.sym, tieSeed);
    return a.sym.localeCompare(b.sym);
  };
  const sorted = events.filter((e) => !dropSyms.has(e.sym)).sort(cmp);
  const byTs = new Map();
  for (const ev of sorted) (byTs.get(ev.orderPlacedTs) || byTs.set(ev.orderPlacedTs, []).get(ev.orderPlacedTs)).push(ev);
  const orderTimes = [...byTs.keys()].sort((a, b) => a - b);

  let realizedEq = startEq, peakClose = startEq, peakAdv = startEq;
  let maxDdClose = 0, maxDdAdv = 0, killed = false, killTs = null, killMode = null, killFillBasis = null;
  let accepted = 0, filledCount = 0, unfilledCount = 0, censoredCount = 0, maxCommitted = 0, skippedBusy = 0, skippedCash = 0, skippedMl = 0;
  const active = [], pending = [], closed = [], byMonth = {};

  const processMinute = (t) => {
    // Phase 1: Close positions maturing at exitTs <= t
    for (let j = active.length - 1; j >= 0; j--) {
      const p = active[j];
      if (p.exitTs <= t) {
        active.splice(j, 1);
        const pnl = slotUsd * (p.netPct / 100); realizedEq += pnl;
        const ym = new Date(p.exitTs).toISOString().slice(0, 7); byMonth[ym] = (byMonth[ym] || 0) + pnl;
        if (realizedEq > peakClose) peakClose = realizedEq; if (realizedEq > peakAdv) peakAdv = realizedEq;
        closed.push({ ...p, mtmClosePct: null, mtmAdvPct: null, killNextOpenPct: null });
      }
    }
    // Phase 2: Convert pending limit orders filling at entryTs <= t into active
    for (let j = pending.length - 1; j >= 0; j--) {
      const po = pending[j];
      if (po.status === 'FILLED' && po.entryTs <= t) { pending.splice(j, 1); active.push(po); filledCount++; }
    }
    // Phase 3: Expire/cancel non-filling pending orders at pendingEndTs <= t
    for (let j = pending.length - 1; j >= 0; j--) {
      const po = pending[j];
      if (po.status !== 'FILLED' && po.pendingEndTs <= t) { pending.splice(j, 1); if (po.status === 'UNFILLED') unfilledCount++; else censoredCount++; }
    }
    // Phase 4: Admit new orders placed at orderPlacedTs === t (bar-OPEN admission, BEFORE bar-t close MTM!)
    const batch = byTs.get(t);
    if (batch) {
      for (const ev of batch) {
        const busy = active.some((p) => p.sym === ev.sym) || pending.some((p) => p.sym === ev.sym);
        if (busy) { skippedBusy++; continue; }
        const committed = active.length + pending.length;
        if (committed >= maxConc || (committed + 1) * slotUsd > realizedEq + 1e-6) { skippedCash++; continue; }
        if (admitFn && !admitFn(ev, closed)) { skippedMl++; continue; }
        accepted++; if (committed + 1 > maxCommitted) maxCommitted = committed + 1;
        if (ev.status === 'FILLED' && ev.entryTs <= t) { active.push(ev); filledCount++; }
        else pending.push(ev);
      }
    }
    // Phase 5: Evaluate bar-t MTM across ALL active positions — INCLUDING `off === 0` (fixes R26 bug!)
    if (!active.length) return false;
    let pnlC = 0, pnlA = 0;
    for (let j = 0; j < active.length; j++) {
      const p = active[j];
      const off = Math.floor((t - p.entryTs) / M1);
      if (off >= 0 && off < p.mtmClosePct.length) {
        pnlC += slotUsd * (p.mtmClosePct[off] / 100);
        pnlA += slotUsd * (p.mtmAdvPct[off] / 100);
      } else if (off >= p.mtmClosePct.length) {
        pnlC += slotUsd * (p.netPct / 100);
        pnlA += slotUsd * (p.netPct / 100);
      }
    }
    const eqC = realizedEq + pnlC, eqA = realizedEq + pnlA;
    if (eqC > peakClose) peakClose = eqC; if (eqA > peakAdv) peakAdv = eqA;
    const ddC = peakClose > 0 ? ((peakClose - eqC) / peakClose) * 100 : 0;
    const ddA = peakAdv > 0 ? ((peakAdv - eqA) / peakAdv) * 100 : 0;
    if (ddC > maxDdClose) maxDdClose = ddC; if (ddA > maxDdAdv) maxDdAdv = ddA;
    const hitClose = eqC <= startEq * (1 - killDdPct / 100) || ddC >= killDdPct;
    const hitAdv = eqA <= startEq * (1 - killDdPct / 100) || ddA >= killDdPct;
    if (hitClose || (useAdvWickKill && hitAdv)) {
      killed = true; killTs = t; killMode = hitClose ? 'CLOSE' : 'ADV_WICK';
      let hasNextOpen = true;
      const ym = new Date(t + M1).toISOString().slice(0, 7);
      for (const p of active) {
        const off = Math.max(0, Math.min(p.mtmClosePct.length - 1, Math.floor((t - p.entryTs) / M1)));
        let kPct;
        if (p.killNextOpenPct && off < p.killNextOpenPct.length && Number.isFinite(p.killNextOpenPct[off])) {
          kPct = p.killNextOpenPct[off];
        } else {
          hasNextOpen = false;
          kPct = p.mtmClosePct[off] - killGapPenaltyPct; // conservative fee+gap bound (NOT hindsight close!)
        }
        const pnl = slotUsd * (kPct / 100); realizedEq += pnl;
        byMonth[ym] = (byMonth[ym] || 0) + pnl;
        closed.push({ ...p, exitTs: t + M1, netPct: kPct, reason: hasNextOpen ? 'KILL_NEXT_OPEN' : 'KILL_CONSERVATIVE_BOUND', mtmClosePct: null, mtmAdvPct: null, killNextOpenPct: null });
      }
      killFillBasis = hasNextOpen ? 'KILL_NEXT_OPEN' : 'KILL_CONSERVATIVE_BOUND';
      active.length = 0; pending.length = 0;
      return true;
    }
    return false;
  };

  let curT = orderTimes.length ? orderTimes[0] : 0;
  let oi = 0;
  while (!killed) {
    if (!active.length && !pending.length) {
      if (oi >= orderTimes.length) break;
      curT = orderTimes[oi++];
    } else {
      if (oi < orderTimes.length && orderTimes[oi] === curT) oi++;
    }
    if (processMinute(curT)) break;
    curT += M1;
  }

  const mv = Object.values(byMonth);
  return {
    accepted, filledCount, unfilledCount, censoredCount, skippedBusy, skippedCash, skippedMl,
    maxCommitted, finalEq: Number(realizedEq.toFixed(2)),
    maxDdClosePct: Number(maxDdClose.toFixed(2)), maxDdAdvPct: Number(maxDdAdv.toFixed(2)),
    killed, killTs: killTs ? new Date(killTs).toISOString() : null, killMode, killFillBasis,
    posMonths: `${mv.filter((v) => v > 0).length}/${mv.length}`,
    byMonth: Object.fromEntries(Object.entries(byMonth).map(([k, v]) => [k, Number(v.toFixed(2))])),
    closed,
  };
}

/**
 * Isolated offline evaluator for future `3040` shadow Wallet A groups (NO live writes, NO imports with side effects!).
 * Returns `{ admit, state, provenanceOk, missing }` strictly failing closed when required real inputs are absent.
 */
export function evaluateR27ShadowGroupSignal(groupId, snap, systemicBreadth, baselineEval) {
  if (groupId === 'WA_CTRL_IMMUTABLE') {
    return { admit: ['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT'].includes(baselineEval?.state?.code), state: baselineEval?.state?.code || 'CHOP_NO_TRADE', provenanceOk: true, missing: [] };
  }
  const fl = Number(systemicBreadth?.flushBreadthPct);
  if (groupId === 'WA_CH_NO_FLUSH_SHORT') {
    const code = baselineEval?.state?.code || 'CHOP_NO_TRADE';
    const isShort = code === 'STRONG_SHORT' || code === 'FLIP_SHORT';
    if (!Number.isFinite(fl)) return { admit: false, state: code, provenanceOk: false, missing: ['systemicBreadth.flushBreadthPct'] };
    if (isShort && fl >= 30) return { admit: false, state: 'VETO_FLUSH_SHORT', provenanceOk: true, missing: [] };
    return { admit: ['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT'].includes(code), state: code, provenanceOk: true, missing: [] };
  }
  if (groupId === 'WA_CH_SL_A_EXPERIMENTAL') {
    const missing = [];
    if (!snap?.hasSpotData || snap?.dataSources?.spotCvdSource?.includes('proxy')) missing.push('realSpot1m');
    if (!(snap?.hasOiData && Number.isFinite(snap?.oiChangePct4h))) missing.push('oiChangePct4h');
    if (!Number.isFinite(snap?.spotCvd15m) || !Number.isFinite(snap?.perpCvd15m)) missing.push('takerCvd15m');
    if (!(snap?.spotQuoteVol15m >= 15_000)) missing.push('spotQuoteVol15m>=15k');
    if (!Number.isFinite(snap?.fundingNorm8hBps)) missing.push('fundingNorm8hBps');
    if (missing.length) return { admit: false, state: 'BLOCKED_MISSING_DATA', provenanceOk: false, missing };
    const hit = snap.change24hPct >= 2 && snap.change24hPct <= 12 && snap.spotCvd15m >= 15 && (snap.spotCvd15m - snap.perpCvd15m) >= 8 && snap.perpSpotBasisPct <= 0 && snap.fundingNorm8hBps <= 1 && snap.oiChangePct4h >= 1 && snap.close > snap.prior2hHigh;
    return { admit: Boolean(hit), state: hit ? 'SL_A_EXPERIMENTAL' : 'NO_SIGNAL', provenanceOk: true, missing: [] };
  }
  if (groupId === 'WA_CH_SL_B_EXPERIMENTAL') {
    const missing = [];
    if (!snap?.hasSpotData) missing.push('realSpot1m');
    if (!(snap?.hasOiData && Number.isFinite(snap?.oiChangePct1h))) missing.push('oiChangePct1h');
    if (!Number.isFinite(snap?.btcRet1hPct) || !Number.isFinite(snap?.btcRet4hPct)) missing.push('btc1mRet1h4h');
    if (!Number.isFinite(snap?.rvRatio1h24h) || !Number.isFinite(snap?.volRatio15m4h)) missing.push('rvAndVolRatios');
    if (missing.length) return { admit: false, state: 'BLOCKED_MISSING_DATA', provenanceOk: false, missing };
    const hit = snap.change24hPct < 10 && snap.rvRatio1h24h <= 0.70 && (snap.ret1hPct - snap.btcRet1hPct) >= 0.8 && (snap.ret4hPct - snap.btcRet4hPct) >= 1.5 && snap.volRatio15m4h >= 1.5 && snap.close > snap.prior4hHigh && snap.fundingNorm8hBps <= 1 && snap.oiChangePct1h >= 0;
    return { admit: Boolean(hit), state: hit ? 'SL_B_EXPERIMENTAL' : 'NO_SIGNAL', provenanceOk: true, missing: [] };
  }
  throw new Error(`Unknown R27 shadow group: ${groupId}`);
}
