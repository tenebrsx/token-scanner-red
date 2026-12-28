/**
 * AUTONOMOUS SMART TAKE-PROFIT & SMART STOP-LOSS ENGINE FOR STRONG_SHORT (1m Real-Time Execution)
 *
 * Mirror-image short counterpart of smartLongExitEngine.js with intelligent SL protection:
 *   SMART SL:
 *     - Structure + ATR-calibrated initial hard SL (avoids tight-wick stops on volatile coins & bloated stops on calm coins)
 *     - Layer S1: Early Squeeze Cut (cuts underwater shorts early when price breaks EMA9 on violent 5m taker-buy surge)
 *     - Layer S2: Dead-Short Stall Cut (bails early if short fails to move favorable and buyers take control)
 *     - Layer S3: Progressive BE + TP1/TP2 profit-lock stops
 *   SMART TP:
 *     - Layer T1: Staged Partial Banking (TP1 + TP2 + uncapped runner)
 *     - Layer T2: 3-Tier Adaptive Peak-Giveback Trail (gives winners room, tightens on crash dumps)
 *     - Layer T3: 1m Capitulation Hammer-Bounce Climax TP (heavy lower wick + climax vol + positive 1m taker buy)
 *     - Layer T4: 5m Taker Flow Reversal + Giveback Harvest (reclaims EMA9 + aggressive 5m buying)
 *
 * Pure, deterministic, zero external dependencies.
 */

export const DEFAULT_SMART_SHORT_CFG = {
  // Smart SL bounds (ATR/Structure calibrated)
  slAtrMult: 2.2,
  slMinPct: 4.5,
  slMaxPct: 11.0,

  // Early Squeeze Cut (Smart SL Layer S1)
  enableSqueezeCut: true,
  squeezeMinLossPct: 2.5,      // must be at least -2.5% underwater
  squeezeTaker5mMin: 26,       // violent 5m net taker buying
  squeezeVolMult: 1.8,         // expanding 1m volume

  // Dead-Short Stall Cut (Smart SL Layer S2)
  enableStallCut: true,
  stallMins: 90,
  stallMaxMfePct: 2.0,
  stallCurPnlMaxPct: -1.5,     // underwater by >= 1.5%
  stallTaker15mMin: 14,

  // Staged partial profit banking (Smart TP Layer T1)
  beTriggerPct: 4.0,
  beLockPct: 0.25,             // covers round-trip fees
  tp1Pct: 7.5,
  tp1ScaleFrac: 0.35,
  tp1LockSlPct: 3.0,
  tp2Pct: 14.0,
  tp2ScaleFrac: 0.25,
  tp2LockSlPct: 8.5,

  // 3-Tier Adaptive Peak-Giveback Trail (Smart TP Layer T2)
  trailStartPct: 5.5,
  trailGivebackLow: 0.38,
  trailGivebackHigh: 0.25,
  trailTightMfePct: 22.0,
  trailGivebackTight: 0.18,
  trailMinFloorPct: 2.2,
  trailMinFloorHighPct: 2.8,

  // 1m Capitulation Hammer Climax TP (Smart TP Layer T3)
  enableClimaxTp: true,
  climaxMinGainPct: 4.5,
  climaxLowerWickPct: 45,
  climaxVolMult: 2.5,
  climaxTakerMin: 12,

  // 5m Flow Reversal + Giveback Harvest (Smart TP Layer T4)
  enableFlowTp: true,
  flowMinMfePct: 5.0,
  flowMinCurGainPct: 2.0,
  flowGivebackFrac: 0.35,
  flowTaker5mMin: 22,

  // Max hold safety cap
  maxHoldMin: 1440
};

export function computeSmartShortSl(entryPrice, recentSwingHigh, atrPct, cfg = DEFAULT_SMART_SHORT_CFG) {
  const atrSlPct = (atrPct || 2.0) * cfg.slAtrMult;
  let structSlPct = atrSlPct;
  if (recentSwingHigh && recentSwingHigh > entryPrice) {
    structSlPct = ((recentSwingHigh * 1.003 - entryPrice) / entryPrice) * 100;
  }
  // Blend structure and ATR, clamped to safe bounds
  const blended = Math.max(atrSlPct, Math.min(structSlPct, atrSlPct * 1.35));
  const clampedPct = Math.max(cfg.slMinPct, Math.min(cfg.slMaxPct, blended));
  return Number((entryPrice * (1 + clampedPct / 100)).toPrecision(6));
}

export function initSmartShortState(entryPrice, initialSl) {
  return {
    entry: entryPrice,
    sl: initialSl,
    remFrac: 1.0,
    realizedGrossPct: 0,
    troughPrice: entryPrice,
    mfePct: 0,
    tp1Done: false,
    tp2Done: false,
    beLocked: false,
    trailActive: false,
    ema9: entryPrice,
    mins: 0
  };
}

/**
 * Evaluates one closed 1m bar for an open SHORT position.
 * Conservative intrabar ordering: liquidation/stop-loss checked BEFORE favorable TP fills.
 */
export function stepSmartShortExit(tr, bar, flow, friction, liqPrice, cfg = DEFAULT_SMART_SHORT_CFG) {
  tr.mins++;
  const k9 = 2 / (9 + 1);
  tr.ema9 = tr.mins === 1 ? bar.close : bar.close * k9 + tr.ema9 * (1 - k9);

  // Buying back a short suffers upward slippage
  const applyBuySlip = (px, slipPct) => px * (1 + slipPct / 100);

  // 1. Check liquidation / stop-loss FIRST (conservative intra-bar ordering)
  if (!tr.tp1Done && bar.high >= liqPrice) {
    return { closed: true, exitPrice: liqPrice, exitReason: 'LIQUIDATED', grossPnlPct: null };
  }

  if (bar.high >= tr.sl) {
    const rawStop = Math.max(tr.sl, bar.open);
    const fill = Number(applyBuySlip(rawStop, friction.stopSlip).toPrecision(6));
    if (!tr.tp1Done && fill >= liqPrice) {
      return { closed: true, exitPrice: liqPrice, exitReason: 'LIQUIDATED', grossPnlPct: null };
    }
    const remGross = ((tr.entry - fill) / tr.entry) * 100 * tr.remFrac;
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

  // 2. Update trough & MFE
  if (bar.low < tr.troughPrice) {
    tr.troughPrice = bar.low;
    tr.mfePct = ((tr.entry - tr.troughPrice) / tr.entry) * 100;
  }

  // 3. Staged Partial Profit Banking (limit fills at TP1 / TP2)
  if (!tr.tp1Done && cfg.tp1ScaleFrac > 0) {
    const tp1Px = tr.entry * (1 - cfg.tp1Pct / 100);
    if (bar.low <= tp1Px) {
      const bank = Math.min(tr.remFrac, cfg.tp1ScaleFrac);
      tr.realizedGrossPct += cfg.tp1Pct * bank;
      tr.remFrac = Number((tr.remFrac - bank).toFixed(4));
      tr.tp1Done = true;
      tr.beLocked = true;
      const lockSl = Number((tr.entry * (1 - cfg.tp1LockSlPct / 100)).toPrecision(6));
      if (lockSl < tr.sl) tr.sl = lockSl;
    }
  }

  if (tr.tp1Done && !tr.tp2Done && cfg.tp2ScaleFrac > 0) {
    const tp2Px = tr.entry * (1 - cfg.tp2Pct / 100);
    if (bar.low <= tp2Px) {
      const bank = Math.min(tr.remFrac, cfg.tp2ScaleFrac);
      tr.realizedGrossPct += cfg.tp2Pct * bank;
      tr.remFrac = Number((tr.remFrac - bank).toFixed(4));
      tr.tp2Done = true;
      const lockSl = Number((tr.entry * (1 - cfg.tp2LockSlPct / 100)).toPrecision(6));
      if (lockSl < tr.sl) tr.sl = lockSl;
    }
  }

  // 4. Early Breakeven Protection
  if (!tr.beLocked && tr.mfePct >= cfg.beTriggerPct) {
    const beSl = Number((tr.entry * (1 - cfg.beLockPct / 100)).toPrecision(6));
    if (beSl < tr.sl) {
      tr.sl = beSl;
      tr.beLocked = true;
    }
  }

  // 5. 3-Tier Adaptive Peak-Giveback Trailing Stop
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
    const trailSl = Number((tr.troughPrice * (1 + giveDistPct / 100)).toPrecision(6));
    if (trailSl < tr.sl && trailSl > bar.close) {
      tr.sl = trailSl;
      tr.trailActive = true;
    }
  }

  const curGainPct = ((tr.entry - bar.close) / tr.entry) * 100;
  const volMult = flow.avgVol10m > 0 ? bar.volume / flow.avgVol10m : 1.0;

  // 6. SMART SL Layer S1: Early Squeeze Cut
  if (
    cfg.enableSqueezeCut &&
    !tr.tp1Done &&
    curGainPct <= -cfg.squeezeMinLossPct &&
    bar.close > tr.ema9 &&
    flow.taker5mPct >= cfg.squeezeTaker5mMin &&
    volMult >= cfg.squeezeVolMult
  ) {
    const fill = Number(applyBuySlip(bar.close, friction.stopSlip).toPrecision(6));
    const remGross = ((tr.entry - fill) / tr.entry) * 100 * tr.remFrac;
    return {
      closed: true,
      exitPrice: fill,
      exitReason: 'SQUEEZE_CUT',
      grossPnlPct: tr.realizedGrossPct + remGross
    };
  }

  // 7. SMART SL Layer S2: Dead-Short Stall Cut
  if (
    cfg.enableStallCut &&
    !tr.tp1Done &&
    tr.mins >= cfg.stallMins &&
    tr.mfePct < cfg.stallMaxMfePct &&
    curGainPct <= cfg.stallCurPnlMaxPct &&
    flow.taker15mPct >= cfg.stallTaker15mMin
  ) {
    const fill = Number(applyBuySlip(bar.close, friction.stopSlip).toPrecision(6));
    const remGross = ((tr.entry - fill) / tr.entry) * 100 * tr.remFrac;
    return {
      closed: true,
      exitPrice: fill,
      exitReason: 'STALL_CUT',
      grossPnlPct: tr.realizedGrossPct + remGross
    };
  }

  // 8. SMART TP Layer T3: 1m Capitulation Hammer-Bounce Climax Detector
  if (cfg.enableClimaxTp && curGainPct >= cfg.climaxMinGainPct) {
    const range = Math.max(1e-9, bar.high - bar.low);
    const lowerWickPct = ((Math.min(bar.open, bar.close) - bar.low) / range) * 100;
    if (
      lowerWickPct >= cfg.climaxLowerWickPct &&
      volMult >= cfg.climaxVolMult &&
      flow.taker1mPct >= cfg.climaxTakerMin
    ) {
      const fill = Number(applyBuySlip(bar.close, friction.entrySlip).toPrecision(6));
      const remGross = ((tr.entry - fill) / tr.entry) * 100 * tr.remFrac;
      return {
        closed: true,
        exitPrice: fill,
        exitReason: 'CLIMAX_TP',
        grossPnlPct: tr.realizedGrossPct + remGross
      };
    }
  }

  // 9. SMART TP Layer T4: 5m Taker Flow Reversal + Giveback Harvest
  if (
    cfg.enableFlowTp &&
    tr.mfePct >= cfg.flowMinMfePct &&
    curGainPct >= cfg.flowMinCurGainPct &&
    bar.close > tr.ema9 &&
    flow.taker5mPct >= cfg.flowTaker5mMin
  ) {
    const giveback = (tr.mfePct - curGainPct) / Math.max(0.01, tr.mfePct);
    if (giveback >= cfg.flowGivebackFrac) {
      const fill = Number(applyBuySlip(bar.close, friction.entrySlip).toPrecision(6));
      const remGross = ((tr.entry - fill) / tr.entry) * 100 * tr.remFrac;
      return {
        closed: true,
        exitPrice: fill,
        exitReason: 'FLOW_REVERSAL_TP',
        grossPnlPct: tr.realizedGrossPct + remGross
      };
    }
  }

  // 10. Max hold time exit
  if (tr.mins >= cfg.maxHoldMin) {
    const fill = Number(applyBuySlip(bar.close, friction.entrySlip).toPrecision(6));
    const remGross = ((tr.entry - fill) / tr.entry) * 100 * tr.remFrac;
    return {
      closed: true,
      exitPrice: fill,
      exitReason: 'TIME_EXIT',
      grossPnlPct: tr.realizedGrossPct + remGross
    };
  }

  return { closed: false };
}
