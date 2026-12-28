/**
 * AUTONOMOUS SMART TAKE-PROFIT & EXIT ENGINE FOR STRONG_LONG (1m Real-Time Execution)
 *
 * Replaces dumb static TP1/TP2/8h-TIME_EXIT with a multi-layer autonomous exit brain:
 *   Layer 1 — Staged Partial Banking (35% @ +8%, 25% @ +14%, uncapped 40% runner)
 *   Layer 2 — Adaptive Peak-Giveback Trail (tightens as MFE expands, never chokes early)
 *   Layer 3 — 1m Climax Blow-Off Detector (heavy upper wick + climax vol + negative taker)
 *   Layer 4 — 5m Taker Flow Reversal + Structure Break (harvests before full round-trip)
 *   Layer 5 — Optional Dead-Pump Stall Cut (cuts failed pumps before full HARD_SL)
 *
 * Pure, deterministic, zero external dependencies — usable in both 1m backtests and live WebSocket loops.
 */

export const DEFAULT_SMART_EXIT_CFG = {
  // Staged partial takes
  beTriggerPct: 4.0,
  beLockPct: 0.20,          // covers round-trip fees
  tp1Pct: 8.0,
  tp1ScaleFrac: 0.35,       // bank 35% of initial size at +8%
  tp1LockSlPct: 3.5,        // move stop to +3.5%
  tp2Pct: 14.0,
  tp2ScaleFrac: 0.25,       // bank another 25% of initial size at +14% (40% runner remains)
  tp2LockSlPct: 8.5,

  // Adaptive peak-giveback trail (activates once MFE >= trailStartPct)
  trailStartPct: 5.5,
  trailGivebackLow: 0.38,   // allow 38% giveback of MFE between trailStartPct and tp2Pct
  trailGivebackHigh: 0.24,  // tighten to 24% giveback above tp2Pct
  trailMinFloorPct: 2.2,    // minimum giveback% below peak (lower tier)
  trailMinFloorHighPct: 0,  // optional minimum giveback% below peak (upper tier)
  trailTightMfePct: 999,    // optional 3rd tightening threshold for parabolic moon-bags
  trailGivebackTight: 0.20, // optional 3rd tier giveback fraction

  // Climax blow-off detector (1m bar)
  enableClimaxTp: true,
  climaxMinGainPct: 4.5,
  climaxUpperWickPct: 45,
  climaxVolMult: 2.5,
  climaxTakerMax: -12,

  // Flow reversal + giveback harvest
  enableFlowTp: true,
  flowMinMfePct: 5.0,
  flowMinCurGainPct: 2.0,
  flowGivebackFrac: 0.35,   // price gave back >=35% of peak gain
  flowTaker5mMax: -22,      // aggressive 5m net selling

  // Dead-pump stall cut
  enableStallCut: false,
  stallMins: 60,
  stallMaxMfePct: 2.0,
  stallCurPnlMaxPct: -1.2,
  stallTaker15mMax: -15,

  // Max hold safety cap (12h for uncapped runners)
  maxHoldMin: 720
};

/**
 * Initializes smart exit state on a newly opened LONG trade.
 */
export function initSmartLongState(entryPrice, initialSl) {
  return {
    entry: entryPrice,
    sl: initialSl,
    remFrac: 1.0,           // remaining position fraction (1.0 -> 0.65 -> 0.40 -> 0)
    realizedGrossPct: 0,    // weighted gross PnL% already banked from partial TPs
    peakPrice: entryPrice,
    mfePct: 0,
    tp1Done: false,
    tp2Done: false,
    beLocked: false,
    trailActive: false,
    ema9: entryPrice,
    mins: 0,
    partialLogs: []
  };
}

/**
 * Evaluates one closed 1-minute bar for an open LONG position.
 *
 * @param {object} tr       - Trade state created by initSmartLongState()
 * @param {object} bar      - { open, high, low, close, volume, takerBuyVol }
 * @param {object} flow     - { taker1mPct, taker5mPct, taker15mPct, avgVol10m }
 * @param {object} friction - { entrySlip, stopSlip }
 * @param {number} liqPrice - Isolated liquidation price
 * @param {object} cfg      - Overrides for DEFAULT_SMART_EXIT_CFG
 * @returns {{ closed: boolean, exitPrice?: number, exitReason?: string, grossPnlPct?: number }}
 */
export function stepSmartLongExit(tr, bar, flow, friction, liqPrice, cfg = DEFAULT_SMART_EXIT_CFG) {
  tr.mins++;
  const k9 = 2 / (9 + 1);
  tr.ema9 = tr.mins === 1 ? bar.close : bar.close * k9 + tr.ema9 * (1 - k9);

  const applySlip = (px, slipPct) => px * (1 - slipPct / 100);

  // 1. Update peak & MFE
  if (bar.high > tr.peakPrice) {
    tr.peakPrice = bar.high;
    tr.mfePct = ((tr.peakPrice - tr.entry) / tr.entry) * 100;
  }

  // 2. Check liquidation / stop-loss FIRST (conservative intra-bar ordering)
  if (!tr.tp1Done && bar.low <= liqPrice) {
    return { closed: true, exitPrice: liqPrice, exitReason: 'LIQUIDATED', grossPnlPct: null };
  }

  if (bar.low <= tr.sl) {
    const rawStop = Math.min(tr.sl, bar.open);
    const fill = Number(applySlip(rawStop, friction.stopSlip).toPrecision(6));
    if (!tr.tp1Done && fill <= liqPrice) {
      return { closed: true, exitPrice: liqPrice, exitReason: 'LIQUIDATED', grossPnlPct: null };
    }
    const remGross = ((fill - tr.entry) / tr.entry) * 100 * tr.remFrac;
    const reason = tr.trailActive
      ? 'SMART_TRAIL_STOP'
      : tr.tp2Done
        ? 'TP2_LOCK_STOP'
        : tr.tp1Done
          ? 'TP1_LOCK_STOP'
          : tr.beLocked
            ? 'BE_STOP'
            : 'HARD_SL';
    return {
      closed: true,
      exitPrice: fill,
      exitReason: reason,
      grossPnlPct: tr.realizedGrossPct + remGross
    };
  }

  // 3. Staged Partial Profit Banking (limit fills at TP1 / TP2 levels)
  if (!tr.tp1Done) {
    const tp1Px = tr.entry * (1 + cfg.tp1Pct / 100);
    if (bar.high >= tp1Px) {
      const bank = Math.min(tr.remFrac, cfg.tp1ScaleFrac);
      tr.realizedGrossPct += cfg.tp1Pct * bank;
      tr.remFrac = Number((tr.remFrac - bank).toFixed(4));
      tr.tp1Done = true;
      tr.beLocked = true;
      const lockSl = Number((tr.entry * (1 + cfg.tp1LockSlPct / 100)).toPrecision(6));
      if (lockSl > tr.sl) tr.sl = lockSl;
      tr.partialLogs.push(`TP1@${cfg.tp1Pct}%`);
    }
  }

  if (tr.tp1Done && !tr.tp2Done && cfg.tp2ScaleFrac > 0) {
    const tp2Px = tr.entry * (1 + cfg.tp2Pct / 100);
    if (bar.high >= tp2Px) {
      const bank = Math.min(tr.remFrac, cfg.tp2ScaleFrac);
      tr.realizedGrossPct += cfg.tp2Pct * bank;
      tr.remFrac = Number((tr.remFrac - bank).toFixed(4));
      tr.tp2Done = true;
      const lockSl = Number((tr.entry * (1 + cfg.tp2LockSlPct / 100)).toPrecision(6));
      if (lockSl > tr.sl) tr.sl = lockSl;
      tr.partialLogs.push(`TP2@${cfg.tp2Pct}%`);
    }
  }

  // 4. Early Breakeven Protection
  if (!tr.beLocked && tr.mfePct >= cfg.beTriggerPct) {
    const beSl = Number((tr.entry * (1 + cfg.beLockPct / 100)).toPrecision(6));
    if (beSl > tr.sl) {
      tr.sl = beSl;
      tr.beLocked = true;
    }
  }

  // 5. Adaptive Peak-Giveback Trailing Stop
  if (tr.mfePct >= cfg.trailStartPct) {
    let giveFrac = cfg.trailGivebackLow;
    let floorPct = cfg.trailMinFloorPct;
    if (cfg.trailTightMfePct && tr.mfePct >= cfg.trailTightMfePct) {
      giveFrac = cfg.trailGivebackTight;
      floorPct = cfg.trailMinFloorHighPct > 0 ? cfg.trailMinFloorHighPct : cfg.trailMinFloorPct;
    } else if (tr.mfePct >= cfg.tp2Pct) {
      giveFrac = cfg.trailGivebackHigh;
      floorPct = cfg.trailMinFloorHighPct > 0 ? cfg.trailMinFloorHighPct : cfg.trailMinFloorPct;
    }
    const giveDistPct = Math.max(floorPct, tr.mfePct * giveFrac);
    const trailSl = Number((tr.peakPrice * (1 - giveDistPct / 100)).toPrecision(6));
    if (trailSl > tr.sl && trailSl < bar.close) {
      tr.sl = trailSl;
      tr.trailActive = true;
    }
  }

  const curGainPct = ((bar.close - tr.entry) / tr.entry) * 100;

  // 6. Smart Autonomous Exit A: 1m Climax Blow-Off Top Detector
  if (cfg.enableClimaxTp && curGainPct >= cfg.climaxMinGainPct) {
    const range = Math.max(1e-9, bar.high - bar.low);
    const upperWickPct = ((bar.high - Math.max(bar.open, bar.close)) / range) * 100;
    const volMult = flow.avgVol10m > 0 ? bar.volume / flow.avgVol10m : 1.0;
    if (
      upperWickPct >= cfg.climaxUpperWickPct &&
      volMult >= cfg.climaxVolMult &&
      flow.taker1mPct <= cfg.climaxTakerMax
    ) {
      const fill = Number(applySlip(bar.close, friction.entrySlip).toPrecision(6));
      const remGross = ((fill - tr.entry) / tr.entry) * 100 * tr.remFrac;
      return {
        closed: true,
        exitPrice: fill,
        exitReason: 'CLIMAX_TP',
        grossPnlPct: tr.realizedGrossPct + remGross
      };
    }
  }

  // 7. Smart Autonomous Exit B: Taker Order-Flow Reversal + Giveback Harvest
  if (
    cfg.enableFlowTp &&
    tr.mfePct >= cfg.flowMinMfePct &&
    curGainPct >= cfg.flowMinCurGainPct &&
    bar.close < tr.ema9 &&
    flow.taker5mPct <= cfg.flowTaker5mMax
  ) {
    const giveback = (tr.mfePct - curGainPct) / Math.max(0.01, tr.mfePct);
    if (giveback >= cfg.flowGivebackFrac) {
      const fill = Number(applySlip(bar.close, friction.entrySlip).toPrecision(6));
      const remGross = ((fill - tr.entry) / tr.entry) * 100 * tr.remFrac;
      return {
        closed: true,
        exitPrice: fill,
        exitReason: 'FLOW_REVERSAL_TP',
        grossPnlPct: tr.realizedGrossPct + remGross
      };
    }
  }

  // 8. Smart Autonomous Exit C: Dead-Pump Stall Cut
  if (
    cfg.enableStallCut &&
    !tr.tp1Done &&
    tr.mins >= cfg.stallMins &&
    tr.mfePct < cfg.stallMaxMfePct &&
    curGainPct <= cfg.stallCurPnlMaxPct &&
    flow.taker15mPct <= cfg.stallTaker15mMax
  ) {
    const fill = Number(applySlip(bar.close, friction.stopSlip).toPrecision(6));
    const remGross = ((fill - tr.entry) / tr.entry) * 100 * tr.remFrac;
    return {
      closed: true,
      exitPrice: fill,
      exitReason: 'STALL_CUT',
      grossPnlPct: tr.realizedGrossPct + remGross
    };
  }

  // 9. Max hold time exit
  if (tr.mins >= cfg.maxHoldMin) {
    const fill = Number(applySlip(bar.close, friction.entrySlip).toPrecision(6));
    const remGross = ((fill - tr.entry) / tr.entry) * 100 * tr.remFrac;
    return {
      closed: true,
      exitPrice: fill,
      exitReason: 'TIME_EXIT',
      grossPnlPct: tr.realizedGrossPct + remGross
    };
  }

  return { closed: false };
}
