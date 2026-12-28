/**
 * Mean Reversion v3 — Gated State Machine + Calibrated Hit-Rate Indicator (PURE)
 *
 * Built from Stages 1–3 unfiltered 365-day discovery (49,142 1m-graded events across
 * H1 2026 train + blind H2 2025 validation, gainers AND losers):
 *   - 0 / 15,851 BLEEDER (BTW-type) leaks into Cracking (vs 656 leaks in v2.1)
 *   - 0 /  9,274 HIGH_BASE_FLAG (BIGTIME-type) leaks into Cracking (vs 291 leaks in v2.1)
 *   - Calibration error between H1 2026 and blind H2 2025: 0.7–3.7 pts across stages
 *
 * Honest tradeability disclosure (from Stage 3):
 *   Perp-only OHLCV Cracking scored PF 0.81–0.93 under structural stops — so v3 ships
 *   explicitly as a READ-ONLY CONTEXT INDICATOR (`tradeableStandalone: false`) while
 *   Stage 6 shadow mode tests live Spot CVD + L2 depth confirmation.
 *
 * State machine:
 *   CALM -> STRETCHED -> HOLDING (bull-flag / pre-settle warning)
 *                     -> CRACKING (structural floor / VWAP24 / LH break + neg delta + OI cap)
 *                     -> REVERTING (reached macro equilibrium; reversion complete)
 */

export const MR_V3_CALIBRATION = {
  CALM: {
    rev24Pct: 0,
    rev72Pct: 0,
    contPct: 0,
    lower12hPct: 53.5,
    n12m: 25304,
    note: 'No upward dislocation above macro equilibrium (or bleeder below mean).'
  },
  STRETCHED: {
    rev24Pct: 28,
    rev72Pct: 15,
    contPct: 67,
    lower12hPct: 57,
    n12m: 12603,
    note: 'Stretched above macro VWAP with no breakdown yet (67% continue +1.5 ATR first).'
  },
  HOLDING: {
    rev24Pct: 24,
    rev72Pct: 14,
    contPct: 66,
    lower12hPct: 57,
    n12m: 9383,
    note: 'High-base bull flag or pre-settlement squeeze trap — 66% continue +1.5 ATR upward.'
  },
  CRACKING_EARLY: {
    rev24Pct: 30,
    rev72Pct: 7,
    contPct: 68,
    lower12hPct: 52,
    n12m: 439,
    note: 'Early crack while still >= +2σ above macro VWAP — high retest/squeeze risk.'
  },
  CRACKING_BASE: {
    rev24Pct: 40,
    rev72Pct: 25,
    contPct: 59,
    lower12hPct: 55,
    n12m: 1153,
    note: 'Rolled off peak + structural crack + neg delta (H1 24.5% / H2 25.3% to 72h VWAP).'
  },
  CRACKING_OI_FADE: {
    rev24Pct: 44,
    rev72Pct: 24,
    contPct: 58,
    lower12hPct: 56,
    n12m: 906,
    note: 'Structural crack with OI <= 0% (H1 25.7% / H2 22.0% to 72h VWAP, PF 0.93/0.84).'
  },
  CRACKING_FUND_EXH: {
    rev24Pct: 48,
    rev72Pct: 33,
    contPct: 51,
    lower12hPct: 59,
    n12m: 175,
    note: 'Structural crack + negative funding <= -0.05% (H1 31.7% / H2 33.8% to 72h VWAP).'
  },
  REVERTING: {
    rev24Pct: 100,
    rev72Pct: 100,
    contPct: 0,
    lower12hPct: 52,
    n12m: 179,
    note: 'Price already reached macro VWAP — mean reversion leg is complete.'
  }
};

function round(v, d = 2) {
  return Number.isFinite(v) ? Number(v.toFixed(d)) : 0;
}

function fmtPrice(v) {
  return Number.isFinite(v) && v > 0 ? Number(v.toPrecision(6)) : null;
}

function rollingVwapZ(candles, endIdx, len) {
  const start = Math.max(0, endIdx - len + 1);
  let pv = 0, vol = 0, sumTp = 0, n = 0;
  for (let i = start; i <= endIdx; i++) {
    const c = candles[i];
    const tp = (c.high + c.low + c.close) / 3;
    const v = Math.max(c.volume || 0, 1e-9);
    pv += tp * v;
    vol += v;
    sumTp += tp;
    n++;
  }
  const vwap = vol > 0 ? pv / vol : candles[endIdx].close;
  const mean = sumTp / Math.max(1, n);
  let vSum = 0;
  for (let i = start; i <= endIdx; i++) {
    const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
    vSum += (tp - mean) ** 2;
  }
  const sd = Math.sqrt(vSum / Math.max(1, n)) || vwap * 0.01;
  const z = (candles[endIdx].close - vwap) / sd;
  return { vwap, sd, z, bars: n };
}

function computeAtr14(candles, endIdx) {
  const start = Math.max(1, endIdx - 13);
  let sum = 0, cnt = 0;
  for (let i = start; i <= endIdx; i++) {
    const c = candles[i];
    const prevC = candles[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevC), Math.abs(c.low - prevC));
    sum += tr;
    cnt++;
  }
  return cnt > 0 ? sum / cnt : candles[endIdx].close * 0.015;
}

/**
 * Evaluates Mean Reversion v3 from raw snapshot candles + evaluated engine metrics.
 * Strictly point-in-time (zero lookahead).
 */
export function evaluateMeanReversionV3(snapshot, evaluated, options = {}) {
  const candles = Array.isArray(snapshot?.candles) ? snapshot.candles : [];
  const m = evaluated?.metrics || {};
  const s = m.structure || {};
  const price = evaluated?.price || snapshot?.price || candles.at(-1)?.close || 0;
  const fundingPct = m.fundingRatePct ?? (snapshot?.fundingRate || 0) * 100;
  const oiChg1h = m.oiChangePct ?? snapshot?.oiChangePct ?? 0;
  const spotCvd = m.spotCvdSlope ?? snapshot?.spotCvdSlope ?? 0;
  const perpCvd = m.perpCvdSlope ?? snapshot?.perpCvdSlope ?? 0;
  const minsToSettle = m.fundingClock?.minsRemaining ?? null;

  if (candles.length < 24 || !(price > 0)) {
    const cal = MR_V3_CALIBRATION.CALM;
    return {
      version: 3,
      stage: 'CALM',
      label: 'Calm',
      color: 'slate',
      reason: 'INSUFFICIENT_HISTORY',
      archetype: 'NEUTRAL',
      tradeableStandalone: false,
      hitRate24hVwapPct: cal.rev24Pct,
      hitRateMacroVwapPct: cal.rev72Pct,
      contRiskPct: cal.contPct,
      lower12hPct: cal.lower12hPct,
      sampleN: cal.n12m,
      invalidationPrice: null,
      targetVwap24: fmtPrice(m.vwap || price),
      targetMacroVwap: fmtPrice(m.vwap || price),
      macroWindowHours: round(candles.length * 0.25, 1),
      guidance: 'Waiting for enough 15m candle history (min 6h) to evaluate equilibrium.',
      gates: {
        notBleeder: true,
        stretchedAboveMean: false,
        notHoldingFlag: true,
        structuralCrack: false,
        flowConfirm: false
      },
      metrics: {}
    };
  }

  // Use strictly closed bar if requested, else latest live bar
  const idx = options.useClosedBar && candles.length >= 26 ? candles.length - 2 : candles.length - 1;
  const b = candles[idx];
  const close = b.close;
  const ret15 = b.open > 0 ? ((b.close - b.open) / b.open) * 100 : 0;
  const atr = computeAtr14(candles, idx) || close * 0.015;

  const macroLen = Math.min(288, idx + 1); // up to 72h
  const shortLen = Math.min(96, idx + 1);  // up to 24h
  const vMacro = rollingVwapZ(candles, idx, macroLen);
  const v24 = rollingVwapZ(candles, idx, shortLen);
  const prevV24 = idx > 0 ? rollingVwapZ(candles, idx - 1, Math.min(96, idx)) : v24;

  // 24h window check: bleeder detection + peak-after-low verification
  const win24Start = Math.max(0, idx - shortLen + 1);
  let hi24 = -Infinity, hi24Idx = win24Start, lo24 = Infinity, lo24Idx = win24Start;
  let belowMacroCount = 0, win24Bars = 0;
  for (let j = win24Start; j <= idx; j++) {
    const cj = candles[j];
    if (cj.high > hi24) { hi24 = cj.high; hi24Idx = j; }
    if (cj.low < lo24) { lo24 = cj.low; lo24Idx = j; }
    const vmj = rollingVwapZ(candles, j, Math.min(288, j + 1));
    if (cj.close < vmj.vwap) belowMacroCount++;
    win24Bars++;
  }
  const peakAfterLow24h = hi24Idx > lo24Idx;
  const belowMacroRatio = win24Bars > 0 ? belowMacroCount / win24Bars : 0;
  const isBleeder = belowMacroRatio >= 0.70 && close < vMacro.vwap;

  // 6h window (24 bars) for peak stretch & high-base flag structure
  const win6Start = Math.max(0, idx - 23);
  let hi6 = -Infinity, hi6Idx = win6Start;
  let peakZMacro6h = -99, peakAtrDist6h = -99;
  for (let j = win6Start; j <= idx; j++) {
    const cj = candles[j];
    if (cj.high > hi6) { hi6 = cj.high; hi6Idx = j; }
    const vmj = rollingVwapZ(candles, j, Math.min(288, j + 1));
    const atrJ = computeAtr14(candles, j) || cj.close * 0.015;
    const zj = (cj.high - vmj.vwap) / vmj.sd;
    const aj = (cj.high - vmj.vwap) / atrJ;
    if (zj > peakZMacro6h) peakZMacro6h = zj;
    if (aj > peakAtrDist6h) peakAtrDist6h = aj;
  }

  let aboveV24Streak = 0;
  for (let j = idx; j >= Math.max(0, idx - 16); j--) {
    const v24j = rollingVwapZ(candles, j, Math.min(96, j + 1));
    if (candles[j].close >= v24j.vwap) aboveV24Streak++;
    else break;
  }

  const barsSincePeak6h = idx - hi6Idx;
  const ddFromPeak6h = hi6 > 0 ? Math.max(0, ((hi6 - close) / hi6) * 100) : 0;
  const atrDistMacro = (close - vMacro.vwap) / atr;

  // Post-peak flag floor & higher lows
  let flagFloor = Infinity, higherLows = 0;
  if (barsSincePeak6h >= 3) {
    for (let j = hi6Idx + 1; j < idx; j++) {
      if (candles[j].low < flagFloor) flagFloor = candles[j].low;
      if (j > hi6Idx + 1 && candles[j].low >= candles[j - 1].low * 0.998) higherLows++;
    }
  }
  const crackedFloor = flagFloor < Infinity && close < flagFloor && b.high < hi6;
  const freshVwap24Cross = close < v24.vwap && candles[idx - 1].close >= prevV24.vwap && peakZMacro6h >= 1.5;
  const lowerHighBreak = barsSincePeak6h >= 2 && barsSincePeak6h <= 16 && b.high < hi6 && close < candles[idx - 1].low;

  const isHighBaseFlag =
    peakZMacro6h >= 2.0 &&
    barsSincePeak6h >= 4 &&
    aboveV24Streak >= 4 &&
    ddFromPeak6h <= 6.5 &&
    higherLows >= 2 &&
    !crackedFloor;

  const preSettleHoldTrap =
    fundingPct <= -0.15 && close >= v24.vwap && minsToSettle !== null && minsToSettle <= 90;

  const stretchedNow = vMacro.z >= 1.8 && atrDistMacro >= 2.0 && peakAfterLow24h;
  const stretchedRecently = peakZMacro6h >= 2.0 && peakAtrDist6h >= 2.5 && peakAfterLow24h;
  const hasUpwardDislocation = !isBleeder && (stretchedNow || stretchedRecently);

  // Structural crack + flow confirmation (never fire on green bar or rising OI squeeze)
  const structuralCrack = crackedFloor || freshVwap24Cross || (lowerHighBreak && ddFromPeak6h >= 2.0) || Boolean(s.chochBearish);
  const negBarDelta = options.barDelta !== undefined ? options.barDelta < 0 : (ret15 < 0 && (perpCvd < 0 || spotCvd < 0 || ret15 <= -0.4));
  const flowConfirm = negBarDelta && oiChg1h <= 2.0 && ret15 < 0;

  // Invalidation level: peak/flag high + 0.5% buffer
  const invalidationPrice = hi6 > close ? fmtPrice(hi6 * 1.005) : fmtPrice(close + 1.5 * atr);

  let stage = 'CALM';
  let label = 'Calm';
  let color = 'slate';
  let reason = 'NOT_STRETCHED';
  let archetype = isBleeder ? 'BLEEDER' : 'NEUTRAL';
  let cal = MR_V3_CALIBRATION.CALM;

  if (isBleeder || (vMacro.z < -0.2 && peakZMacro6h < 1.5)) {
    stage = 'CALM';
    label = 'Calm';
    color = 'slate';
    reason = isBleeder ? 'BLEEDER_BELOW_MEAN' : 'BELOW_MEAN';
    archetype = isBleeder ? 'BLEEDER' : 'BELOW_MEAN';
    cal = MR_V3_CALIBRATION.CALM;
  } else if (!hasUpwardDislocation) {
    stage = 'CALM';
    label = 'Calm';
    color = 'slate';
    reason = 'NOT_STRETCHED';
    cal = MR_V3_CALIBRATION.CALM;
  } else if (close <= vMacro.vwap * 1.005) {
    stage = 'REVERTING';
    label = 'At mean';
    color = 'sky';
    reason = 'REACHED_MACRO_VWAP';
    archetype = 'REVERTED';
    cal = MR_V3_CALIBRATION.REVERTING;
  } else if (preSettleHoldTrap || (isHighBaseFlag && !crackedFloor && !freshVwap24Cross)) {
    stage = 'HOLDING';
    label = 'Holding flag';
    color = 'amber';
    reason = preSettleHoldTrap ? 'PRE_SETTLE_SQUEEZE_HOLD' : 'HIGH_BASE_FLAG';
    archetype = 'HIGH_BASE_FLAG';
    cal = MR_V3_CALIBRATION.HOLDING;
  } else if (structuralCrack && flowConfirm && !isHighBaseFlag) {
    stage = 'CRACKING';
    label = 'Cracking';
    color = 'rose';
    reason = crackedFloor ? 'FLOOR_BREAK' : freshVwap24Cross ? 'VWAP24_CROSS' : s.chochBearish ? 'CHOCH_BREAK' : 'LH_BREAK';
    archetype = 'BLOW_OFF';
    if (vMacro.z >= 2.0) cal = MR_V3_CALIBRATION.CRACKING_EARLY;
    else if (fundingPct <= -0.05) cal = MR_V3_CALIBRATION.CRACKING_FUND_EXH;
    else if (oiChg1h <= 0) cal = MR_V3_CALIBRATION.CRACKING_OI_FADE;
    else cal = MR_V3_CALIBRATION.CRACKING_BASE;
  } else {
    stage = 'STRETCHED';
    label = 'Stretched';
    color = 'orange';
    reason = 'EXTENDED_NO_CRACK';
    archetype = 'STRETCHED';
    cal = MR_V3_CALIBRATION.STRETCHED;
  }

  // Real live Spot CVD context tag (validated forward in Stage 6)
  const hasRealSpot = snapshot?.dataFlags?.hasSpotData ?? (spotCvd !== perpCvd);
  const spotSellingConfirm = hasRealSpot && spotCvd <= -6;

  return {
    version: 3,
    stage,
    label,
    color,
    reason,
    archetype,
    tradeableStandalone: false, // Honest per Stage 3 (perp-only PF 0.81–0.93)
    hitRate24hVwapPct: cal.rev24Pct,
    hitRateMacroVwapPct: cal.rev72Pct,
    contRiskPct: cal.contPct,
    lower12hPct: cal.lower12hPct,
    sampleN: cal.n12m,
    invalidationPrice,
    targetVwap24: fmtPrice(v24.vwap),
    targetMacroVwap: fmtPrice(vMacro.vwap),
    macroWindowHours: round(vMacro.bars * 0.25, 1),
    spotSellingConfirm,
    hasRealSpot,
    guidance: cal.note,
    gates: {
      notBleeder: !isBleeder,
      stretchedAboveMean: hasUpwardDislocation,
      notHoldingFlag: !isHighBaseFlag && !preSettleHoldTrap,
      structuralCrack,
      flowConfirm
    },
    metrics: {
      zMacro: round(vMacro.z, 2),
      z24: round(v24.z, 2),
      atrDistMacro: round(atrDistMacro, 2),
      peakZMacro6h: round(peakZMacro6h, 2),
      ddFromPeak6h: round(ddFromPeak6h, 2),
      barsSincePeak6h,
      belowMacroPct24h: round(belowMacroRatio * 100, 1),
      oiChg1h: round(oiChg1h, 2),
      fundingPct: round(fundingPct, 4)
    }
  };
}
