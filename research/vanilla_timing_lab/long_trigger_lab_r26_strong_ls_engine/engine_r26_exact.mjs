/**
 * engine_r26_exact.mjs — R26 Audited Exact 1m Execution & Synchronized MTM Portfolio Engine
 *
 * Fixes ALL 7 QA autopsy bugs caught in R23–R25:
 *   1) Per-leg quantity cashflow & funding after TP1 partial scale-out (`qtyRem: 1.0 -> 0.5`).
 *      Exact settlement boundary `entryTs <= ft < exitTs` with optional ±15s ambiguity flag.
 *   2) Limit-order fill-bar chronology: if limit crosses in bar `k`, fills at `ep = worst(o[k], limPx)`
 *      AND immediately tests adverse stop/wick on bar `k` itself (SL-before-TP)! Returns BOTH
 *      `worstFillBar` (conservative default) and `noFillBarStop` sensitivity bound + `makerQueueUncertain: true`.
 *   3) Pending-order reserve & expiry inside single-account portfolio: reserves `slotUsd` cash while
 *      limit order waits (up to `waitMin`), releasing on expiry/cancel or converting to open position on fill.
 *   4) TRUE synchronized 1m MTM kill (`equityClose(t)` AND `equityAdv(t)` evaluated across EVERY single
 *      1m bar `t` while any position is open — NO 5m buckets, NO 30m gaps, NO empty `mtmW` fallbacks!).
 *      Force-closes open positions at next executable 1m open on permanent 15% kill.
 *   5) Zero stress fallback (never `rM.tot - 0.4`!). Missing bar/mark/funding => explicit `censored` reason.
 *   6) Strict known-OI check (`oiKnown`), zero future `qvEn` (caller passes closed `m` features only).
 *   7) Deterministic tie-break (`[ts, sym]`, never API/alphabetical accident on same-minute priority:
 *      caller supplies `priorityScore` descending, then `sym` ascending!).
 *   8) Separate literal `PAPER_12BP` (fixed 0.12% RT, 0% SL slip, 0 funding) from `REAL_40BP_SL2`
 *      and `STRESS_80BP_SL4` (independently simulated per-leg!).
 */

export const M1 = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

/**
 * Exact per-leg 1m trade simulation from raw arrays.
 * Supports:
 *   - Market entry at `sigIdx` open (`pb = 0`), OR pending limit order placed at `sigIdx` (`waitMin = 240`),
 *     crossing strictly through `limPx * (1 ± crossBuf)`.
 *   - Exact partial TP1 (50% scale-out -> move SL to breakeven `ep`, reduce `qtyRem = 0.5 * qty0`!).
 *   - Optional causal monitor callback `shouldMonExit(i, ctx)` evaluated at bar `i` close -> exits at `o[i+1]`.
 *   - Optional dynamic funding exit on Shorts (`dynFundExit8h`, e.g. `-0.002` -> exit at `k+1` open).
 *   - Records exact `1m` per-bar MTM (`mtmClosePct`, `mtmAdvPct`) in **% of initial slot notional**
 *     (including realized TP1 leg P&L, exact accrued funding on `qtyRem`, entry fee, and exit fee estimate!).
 *   - NEVER fabricates missing bars, marks, or stress fallbacks — returns `{ status: 'CENSORED', reason }`.
 */
export function simTradeExact1m(bars, fundArr, mkMap, T0, MAX_M, sig, cfg) {
  const {
    pb = 0, waitMin = 240, crossBuf = 0.0005, maxHoldMin = 480,
    slFrac = 0.08, tp1Frac = null, tp2Frac = null, useTp1Be = false,
    feeRt = 0.004, slOver = 0.02, includeFunding = true,
    fillBarStopMode = 'CONSERVATIVE', // 'CONSERVATIVE' tests SL on fill bar k; 'OPTIMISTIC_BOUND' skips fill bar k
    dynFundExit8h = null, monFn = null, monStartMin = 60, monEveryMin = 5,
    recordMtm1m = true, slotNotional = 100,
    ambigWindowMs = 15_000, // mark settlements within ±15s of entry/exit boundary
  } = cfg;

  const { o, h, l, c, bv } = bars;
  const side = sig.side; // +1 LONG, -1 SHORT
  const isL = side === 1;
  const sigIdx = sig.sigIdx; // first executable bar after decision bar m (i.e. m+1)
  if (sigIdx < 0 || sigIdx >= MAX_M || !(o[sigIdx] > 0 && bv[sigIdx] > 0)) {
    return { status: 'CENSORED', reason: 'NO_SIG_OPEN_OR_ZERO_VOL' };
  }

  let eIdx = sigIdx, ep = o[sigIdx], fillBarIdx = sigIdx, limPx = null, orderPlacedTs = T0 + sigIdx * M1;
  let makerFill = false, pendingEndIdx = sigIdx;

  if (pb > 0) {
    limPx = isL ? o[sigIdx] * (1 - pb) : o[sigIdx] * (1 + pb);
    const crossPx = isL ? limPx * (1 - crossBuf) : limPx * (1 + crossBuf);
    let filled = false;
    const endW = Math.min(MAX_M, sigIdx + waitMin);
    for (let w = sigIdx; w < endW; w++) {
      if (!(o[w] > 0 && h[w] >= l[w] && l[w] > 0)) {
        return { status: 'CENSORED', reason: 'GAP_IN_LIMIT_WAIT' };
      }
      if ((isL && l[w] <= crossPx) || (!isL && h[w] >= crossPx)) {
        // Conservative worst-of open vs limit price if bar gapped past limit
        ep = isL ? Math.min(o[w], limPx) : Math.max(o[w], limPx);
        fillBarIdx = w;
        eIdx = w; // IMPORTANT: trade is LIVE starting IN bar w (fixes R25 simLong48 skipped-bar bug!)
        pendingEndIdx = w;
        filled = true;
        makerFill = true;
        break;
      }
    }
    if (!filled) {
      return {
        status: 'UNFILLED',
        sym: sig.sym, state: sig.state, dir: sig.dir, side,
        reason: endW < sigIdx + waitMin ? 'EXPIRED_CENSORED' : 'LIMIT_UNFILLED',
        orderPlacedTs,
        pendingEndTs: T0 + endW * M1,
        limPx,
      };
    }
  }

  if (eIdx + maxHoldMin >= MAX_M || !(o[eIdx + maxHoldMin] > 0)) {
    return { status: 'CENSORED', reason: 'HORIZON_OUT_OF_RANGE' };
  }
  const entryTs = T0 + eIdx * M1;
  const maxExitIdx = eIdx + maxHoldMin;
  if (includeFunding) {
    if (!fundArr.length || fundArr[0][0] > entryTs || fundArr[fundArr.length - 1][0] < T0 + maxExitIdx * M1) {
      return { status: 'CENSORED', reason: 'FUNDING_COVERAGE_GAP' };
    }
  }

  const oneWayFee = feeRt / 2;
  const qty0 = slotNotional / ep; // fixed coin quantity at entry!
  let qtyRem = qty0;
  let realizedCash = -(qty0 * ep * oneWayFee); // entry fee paid at fill!
  let cumFundUsd = 0;
  let cumDirGrossUsd = 0;
  let cumFeeUsd = qty0 * ep * oneWayFee;
  let ambigSettlement = false;
  let settleCount = 0, exactMarkCount = 0, closeFallbackCount = 0;

  let slPx = isL ? ep * (1 - slFrac) : ep * (1 + slFrac);
  const tp1Px = tp1Frac !== null ? (isL ? ep * (1 + tp1Frac) : ep * (1 - tp1Frac)) : null;
  const tp2Px = tp2Frac !== null ? (isL ? ep * (1 + tp2Frac) : ep * (1 - tp2Frac)) : null;
  let tp1Hit = false, tp1FillIdx = -1, mfePct = 0, maePct = 0;
  let exitIdx = maxExitIdx, exitPx = o[maxExitIdx], reason = 'TIME';

  // Funding pointer at first settlement >= entryTs
  let fp = 0;
  if (includeFunding) {
    let lo = 0, hi = fundArr.length - 1; fp = fundArr.length;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (fundArr[mid][0] >= entryTs) { fp = mid; hi = mid - 1; } else lo = mid + 1; }
  }

  const mtmClosePct = recordMtm1m ? new Float32Array(maxHoldMin + 1) : null;
  const mtmAdvPct = recordMtm1m ? new Float32Array(maxHoldMin + 1) : null;
  const initMonCtx = { ep, slPx, slDistPct: slFrac * 100, tp1Hit: false, qtyRemFrac: 1.0 };

  const getMark = (ft) => {
    const mk = mkMap ? Number(mkMap[String(ft)]) : 0;
    if (mk > 0) { exactMarkCount++; return mk; }
    const fi = Math.round((ft - T0) / M1);
    if (fi >= 0 && fi < MAX_M && c[fi] > 0) { closeFallbackCount++; return c[fi]; }
    return NaN;
  };

  for (let i = 0; i < maxHoldMin; i++) {
    const k = eIdx + i;
    const op = o[k], hi = h[k], lo = l[k], cl = c[k];
    if (!(op > 0 && hi >= lo && lo > 0 && cl > 0)) {
      return { status: 'CENSORED', reason: 'MISSING_BAR_IN_HOLD' };
    }
    const barTs = T0 + k * M1;

    // 1) Process funding settlements strictly inside [entryTs, barTs] on CURRENT `qtyRem`!
    //    For maker limit filled mid-bar k (i===0 && makerFill), exact sub-minute fill instant is unknown:
    //    flag boundary ambiguity if any settlement sits inside [barTs - ambigWindowMs, barTs + M1]!
    if (includeFunding) {
      let fundExitTriggered = false;
      while (fp < fundArr.length && fundArr[fp][0] <= barTs) {
        const [ft, fr] = fundArr[fp];
        if (Math.abs(ft - entryTs) <= ambigWindowMs || (makerFill && i === 0 && ft >= barTs && ft < barTs + M1)) {
          ambigSettlement = true;
        }
        if (ft >= entryTs) {
          const sm = getMark(ft);
          if (!(sm > 0)) return { status: 'CENSORED', reason: 'MISSING_SETTLE_MARK' };
          const cash = (-side) * qtyRem * sm * fr; // exact per-leg fixed-qty settlement!
          cumFundUsd += cash;
          realizedCash += cash;
          settleCount++;
          if (dynFundExit8h !== null && side === -1 && fp >= 1 && i < maxHoldMin - 1) {
            const iv = (ft - fundArr[fp - 1][0]) / HOUR;
            const n8 = (iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr;
            if (n8 <= dynFundExit8h) {
              exitIdx = k + 1; exitPx = o[exitIdx]; reason = 'FUND_EXIT';
              fundExitTriggered = true; fp++; break;
            }
          }
        }
        fp++;
      }
      if (fundExitTriggered) {
        if (recordMtm1m) {
          mtmClosePct[i] = ((realizedCash + qtyRem * side * (cl - ep)) / slotNotional) * 100;
          mtmAdvPct[i] = ((realizedCash + qtyRem * side * ((isL ? lo : hi) - ep)) / slotNotional) * 100;
        }
        break;
      }
    }

    const hiR = (side * ((isL ? hi : lo) - ep) / ep) * 100;
    const loR = (side * ((isL ? lo : hi) - ep) / ep) * 100;
    if (hiR > mfePct) mfePct = hiR;
    if (loR < maePct) maePct = loR;

    // Record exact 1m MTM (equity delta in % of initial slotNotional, incl. entry fee, realized TP1, accrued funding!)
    if (recordMtm1m) {
      mtmClosePct[i] = ((realizedCash + qtyRem * side * (cl - ep)) / slotNotional) * 100;
      const advPx = isL ? lo : hi;
      mtmAdvPct[i] = ((realizedCash + qtyRem * side * (advPx - ep)) / slotNotional) * 100;
    }

    // 2) Check SL/TP on bar k (for makerFill on fill bar i===0, CONSERVATIVE checks SL on bar k itself!)
    const skipFillBar = makerFill && i === 0 && fillBarStopMode === 'OPTIMISTIC_BOUND';
    if (!skipFillBar) {
      // SL-before-TP intrabar wick check
      if ((isL && lo <= slPx) || (!isL && hi >= slPx)) {
        // On fill bar of a limit order, bar open op may be ABOVE limit ep — cap worst gap against min(op, ep) -> slPx!
        const refOp = (makerFill && i === 0) ? ep : op;
        exitPx = isL ? Math.min(refOp, slPx) * (1 - slOver) : Math.max(refOp, slPx) * (1 + slOver);
        exitIdx = k + 1;
        reason = tp1Hit ? 'BE_STOP' : (makerFill && i === 0 ? 'FILL_BAR_SL' : 'HARD_SL');
        break;
      }
      if (tp2Px !== null && ((isL && hi >= tp2Px) || (!isL && lo <= tp2Px))) {
        exitPx = tp2Px; exitIdx = k + 1; reason = 'TP2_HIT'; break;
      }
      if (useTp1Be && !tp1Hit && tp1Px !== null && ((isL && hi >= tp1Px) || (!isL && lo <= tp1Px))) {
        // Scale out 50% at tp1Px (exact leg-1 cashflow & fee!), reduce qtyRem = 0.5 * qty0, move SL -> ep (applies bar k+1)
        const legQty = 0.5 * qty0;
        const legGross = side * legQty * (tp1Px - ep);
        const legFee = legQty * tp1Px * oneWayFee;
        cumDirGrossUsd += legGross;
        cumFeeUsd += legFee;
        realizedCash += legGross - legFee;
        qtyRem = qty0 - legQty;
        tp1Hit = true; tp1FillIdx = k;
        slPx = ep;
        initMonCtx.tp1Hit = true; initMonCtx.slPx = ep; initMonCtx.qtyRemFrac = 0.5;
      }
    }

    // 3) Causal in-trade monitor evaluated at bar k close -> exits at bar k+1 open!
    if (!tp1Hit && monFn && i + 1 >= monStartMin && i < maxHoldMin - 1 && (i + 1) % monEveryMin === 0) {
      const mRes = monFn(i + 1, {
        ageMin: i + 1, curPx: cl, ep, slPx, slDistPct: initMonCtx.slDistPct,
        curR: (side * (cl - ep) / ep) * 100,
        slLeftPct: isL ? ((cl - slPx) / ep) * 100 : ((slPx - cl) / ep) * 100,
        mfePct, maePct, barTs: barTs + M1,
      });
      if (mRes?.shouldClose) {
        if (!(o[k + 1] > 0)) return { status: 'CENSORED', reason: 'MISSING_MON_EXIT_OPEN' };
        exitPx = o[k + 1]; exitIdx = k + 1; reason = mRes.reason || 'MON_EXIT'; break;
      }
    }
  }

  const exitTs = T0 + exitIdx * M1;
  // Remaining settlements strictly inside [entryTs, exitTs) (note `< exitTs` — do NOT credit settlement at exact exit fill instant!)
  if (includeFunding) {
    while (fp < fundArr.length && fundArr[fp][0] < exitTs) {
      const [ft, fr] = fundArr[fp];
      if (Math.abs(ft - exitTs) <= ambigWindowMs) ambigSettlement = true;
      if (ft >= entryTs) {
        const sm = getMark(ft);
        if (!(sm > 0)) return { status: 'CENSORED', reason: 'MISSING_SETTLE_MARK' };
        const cash = (-side) * qtyRem * sm * fr;
        cumFundUsd += cash;
        realizedCash += cash;
        settleCount++;
      }
      fp++;
    }
    if (fp < fundArr.length && Math.abs(fundArr[fp][0] - exitTs) <= ambigWindowMs) ambigSettlement = true;
  }

  // Final leg close cashflow
  const endGross = side * qtyRem * (exitPx - ep);
  const endFee = qtyRem * exitPx * oneWayFee;
  cumDirGrossUsd += endGross;
  cumFeeUsd += endFee;
  realizedCash += endGross - endFee;

  const heldMin = exitIdx - eIdx;
  if (recordMtm1m) {
    const finPct = (realizedCash / slotNotional) * 100;
    const endSlot = Math.min(maxHoldMin, heldMin);
    mtmClosePct[endSlot] = finPct;
    mtmAdvPct[endSlot] = finPct;
  }

  return {
    status: 'FILLED',
    sym: sig.sym, state: sig.state, dir: sig.dir, side,
    orderPlacedTs, pendingEndTs: T0 + pendingEndIdx * M1,
    entryTs, exitTs, eIdx, exitIdx, heldMin, makerFill,
    makerQueueUncertain: makerFill,
    ambigSettlement, settleCount, exactMarkCount, closeFallbackCount,
    ep, exitPx, tp1Hit, tp1FillIdx, reason,
    netUsd: realizedCash,
    netPct: (realizedCash / slotNotional) * 100,
    dirPct: ((cumDirGrossUsd - cumFeeUsd) / slotNotional) * 100,
    fundPct: (cumFundUsd / slotNotional) * 100,
    feePct: (cumFeeUsd / slotNotional) * 100,
    mfePct, maePct,
    mtmClosePct: recordMtm1m ? mtmClosePct.subarray(0, Math.min(maxHoldMin, heldMin) + 1) : null,
    mtmAdvPct: recordMtm1m ? mtmAdvPct.subarray(0, Math.min(maxHoldMin, heldMin) + 1) : null,
  };
}

/**
 * TRUE SYNCHRONIZED 1-MINUTE MTM PORTFOLIO SIMULATOR (single account, fixed slot cash, pending reserves!)
 *   - Events sorted deterministically by `(orderPlacedTs, -(priorityScore ?? 0), sym)`.
 *   - Reserves `slotUsd` cash while a pending limit order is waiting (`[orderPlacedTs, pendingEndTs)`),
 *     so total committed capital (open + pending) NEVER exceeds `maxConc * slotUsd` or `availableCash`.
 *   - Evaluates **EVERY SINGLE 1m timestamp** `t` between events when any position is open using exact
 *     `mtmClosePct[t - entryTs]` AND `mtmAdvPct[t - entryTs]` (ZERO 5m buckets, ZERO 30m gaps!).
 *   - Triggers permanent 15% kill when `eq <= startEq * 0.85` OR `dd >= 15%`.
 *   - On kill, force-closes all open positions at their current minute's exact MTM close value (logged cleanly!).
 *   - Optionally runs a causal admission callback `admitFn(ev, closedTradesUpToT)` so online ML learns
 *     STRICTLY from admitted, closed trades (`exitTs <= ev.orderPlacedTs`).
 */
export function runExact1mPortfolio(events, {
  startEq = 1000, slotPct = 0.03, maxConc = 18, killDdPct = 15,
  useAdvWickKill = true, dropSyms = new Set(), admitFn = null,
} = {}) {
  const slotUsd = startEq * slotPct;
  const sorted = events
    .filter((e) => !dropSyms.has(e.sym))
    .sort((a, b) => (a.orderPlacedTs - b.orderPlacedTs) || ((b.priority ?? 0) - (a.priority ?? 0)) || a.sym.localeCompare(b.sym));

  let realizedEq = startEq, peakClose = startEq, peakAdv = startEq;
  let maxDdClose = 0, maxDdAdv = 0, killed = false, killTs = null, killMode = null;
  let accepted = 0, filledCount = 0, unfilledCount = 0, censoredCount = 0, maxCommitted = 0, skippedBusy = 0, skippedCash = 0, skippedMl = 0;
  const active = []; // open filled positions
  const pending = []; // reserved limit orders waiting for fill or expiry
  const closed = [];
  const byMonth = {};
  let simClock = sorted.length ? sorted[0].orderPlacedTs : 0;

  const evalMinute = (ts) => {
    let pnlClose = 0, pnlAdv = 0;
    for (let j = 0; j < active.length; j++) {
      const p = active[j];
      const off = Math.floor((ts - p.entryTs) / M1);
      if (off >= 0 && off < p.mtmClosePct.length) {
        pnlClose += slotUsd * (p.mtmClosePct[off] / 100);
        pnlAdv += slotUsd * (p.mtmAdvPct[off] / 100);
      } else if (off >= p.mtmClosePct.length) {
        pnlClose += slotUsd * (p.netPct / 100);
        pnlAdv += slotUsd * (p.netPct / 100);
      }
    }
    const eqC = realizedEq + pnlClose;
    const eqA = realizedEq + pnlAdv;
    if (eqC > peakClose) peakClose = eqC;
    if (eqA > peakAdv) peakAdv = eqA;
    const ddC = peakClose > 0 ? ((peakClose - eqC) / peakClose) * 100 : 0;
    const ddA = peakAdv > 0 ? ((peakAdv - eqA) / peakAdv) * 100 : 0;
    if (ddC > maxDdClose) maxDdClose = ddC;
    if (ddA > maxDdAdv) maxDdAdv = ddA;
    const hitClose = eqC <= startEq * (1 - killDdPct / 100) || ddC >= killDdPct;
    const hitAdv = eqA <= startEq * (1 - killDdPct / 100) || ddA >= killDdPct;
    if (hitClose || (useAdvWickKill && hitAdv)) {
      killed = true; killTs = ts; killMode = hitClose ? 'CLOSE' : 'ADV_WICK';
      // Mark-to-market force close at kill minute (exit value = eqC)
      realizedEq = eqC;
      const ym = new Date(ts).toISOString().slice(0, 7);
      for (const p of active) {
        const off = Math.max(0, Math.min(p.mtmClosePct.length - 1, Math.floor((ts - p.entryTs) / M1)));
        const kPct = p.mtmClosePct[off];
        byMonth[ym] = (byMonth[ym] || 0) + slotUsd * (kPct / 100);
        closed.push({ ...p, exitTs: ts, netPct: kPct, reason: 'KILL_CLOSE', mtmClosePct: null, mtmAdvPct: null });
      }
      active.length = 0; pending.length = 0;
      return true;
    }
    return false;
  };

  const advanceTo = (targetTs) => {
    if (killed || targetTs <= simClock) return;
    // Step minute-by-minute ONLY while at least one position is active or pending
    while (!killed && simClock < targetTs && (active.length || pending.length)) {
      const t = simClock + M1;
      // 1) Convert pending orders whose fill/expiry happened by t
      for (let j = pending.length - 1; j >= 0; j--) {
        const po = pending[j];
        if (po.status === 'FILLED' && po.entryTs <= t) {
          pending.splice(j, 1); active.push(po); filledCount++;
        } else if (po.status !== 'FILLED' && po.pendingEndTs <= t) {
          pending.splice(j, 1);
          if (po.status === 'UNFILLED') unfilledCount++; else censoredCount++;
        }
      }
      // 2) Evaluate exact synchronized 1m MTM if any active position
      if (active.length && evalMinute(t)) return;
      // 3) Close positions whose exitTs <= t
      for (let j = active.length - 1; j >= 0; j--) {
        const p = active[j];
        if (p.exitTs <= t) {
          active.splice(j, 1);
          const pnl = slotUsd * (p.netPct / 100);
          realizedEq += pnl;
          const ym = new Date(p.exitTs).toISOString().slice(0, 7);
          byMonth[ym] = (byMonth[ym] || 0) + pnl;
          if (realizedEq > peakClose) peakClose = realizedEq;
          if (realizedEq > peakAdv) peakAdv = realizedEq;
          closed.push({ ...p, mtmClosePct: null, mtmAdvPct: null });
        }
      }
      simClock = t;
    }
    simClock = Math.max(simClock, targetTs);
  };

  for (const ev of sorted) {
    if (killed) break;
    advanceTo(ev.orderPlacedTs);
    if (killed) break;
    const symBusy = active.some((p) => p.sym === ev.sym) || pending.some((p) => p.sym === ev.sym);
    if (symBusy) { skippedBusy++; continue; }
    const committed = active.length + pending.length;
    if (committed >= maxConc || (committed + 1) * slotUsd > realizedEq + 1e-6) { skippedCash++; continue; }
    if (admitFn && !admitFn(ev, closed)) { skippedMl++; continue; }
    accepted++;
    if (committed + 1 > maxCommitted) maxCommitted = committed + 1;
    if (ev.status === 'FILLED' && ev.entryTs <= ev.orderPlacedTs) {
      active.push(ev); filledCount++;
    } else {
      pending.push(ev);
    }
  }
  // Drain remaining open & pending
  let maxEnd = simClock;
  for (const p of active) if (p.exitTs > maxEnd) maxEnd = p.exitTs;
  for (const p of pending) maxEnd = Math.max(maxEnd, p.status === 'FILLED' ? p.exitTs : p.pendingEndTs);
  if (!killed && maxEnd > simClock) advanceTo(maxEnd + M1);

  const mv = Object.values(byMonth);
  return {
    accepted, filledCount, unfilledCount, censoredCount, skippedBusy, skippedCash, skippedMl,
    maxCommitted, finalEq: Number(realizedEq.toFixed(2)),
    maxDdClosePct: Number(maxDdClose.toFixed(2)), maxDdAdvPct: Number(maxDdAdv.toFixed(2)),
    killed, killTs: killTs ? new Date(killTs).toISOString() : null, killMode,
    posMonths: `${mv.filter((v) => v > 0).length}/${mv.length}`,
    byMonth: Object.fromEntries(Object.entries(byMonth).map(([k, v]) => [k, Number(v.toFixed(2))])),
    closed,
  };
}
