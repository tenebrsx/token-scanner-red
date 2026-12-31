/**
 * Mean Reversion Readiness Meter v2 (0–100) — Evidence-Calibrated + Hysteresis
 *
 * Rebuilt directly from our 12-month, 46,663-event study (H1 2026 + blind H2 2025):
 *   - Funding exhaustion (0–45) : The ONLY feature that beat baseline across both halves.
 *                                 Bonus when negative funding starts unwinding (vel > 0).
 *   - Stall & extension (0–30)  : Peak extension vs VWAP + stalling off the recent high.
 *   - Flow & structure (0–25)   : Wick absorption, Ghost Pump, Spoof-Flip, neg Spot CVD,
 *                                 VWAP loss, SFP high, CHoCH / BOS bearish.
 *
 * Active-Squeeze Guard: suppresses score to <= 35 (`SQUEEZE_ACTIVE`) when the latest
 * 15m candle is actively ripping upward (+6% or +3.5% strong close on neg funding),
 * where shorting historically loses badly (48.1% win6, PF 0.84).
 *
 * Hysteresis helper (`applyMeanReversionHysteresis`) requires 2 consecutive elevated
 * readings to enter `WATCH`/`NEAR_SHORT` and a 10pt drop below threshold to exit,
 * cutting WATCH -> CALM flicker from ~98% down to ~4.8%/bar.
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function computeMeanReversionScore(evaluated, options = {}) {
  const m = evaluated?.metrics || {};
  const s = m.structure || {};
  const vp = m.volumeProfile || {};
  const stateCode = evaluated?.state?.code || 'CHOP_NO_TRADE';
  const rules = Array.isArray(evaluated?.triggeredRules) ? evaluated.triggeredRules : [];
  const price = evaluated?.price || 0;
  const vwap = m.vwap || 0;
  const change24h = evaluated?.change24hPct || 0;
  const fundingPct = m.fundingRatePct || 0;
  const spotCvd = m.spotCvdSlope || 0;
  const perpCvd = m.perpCvdSlope || 0;

  // Latest completed/active 15m candle impulse (optional passed via options or metrics)
  const ret15 = options.ret15Pct ?? m.lastRet15Pct ?? 0;
  const closePosPct = options.closePosPct ?? m.lastClosePosPct ?? 50;

  const hasGhostPump =
    rules.some((r) => r.includes('Ghost Pump')) ||
    (change24h >= 6 && perpCvd >= 12 && spotCvd <= 3);
  const hasSpoofFlip = rules.some((r) => r.includes('Spoof-Flip'));
  const belowVwap = vwap > 0 && price > 0 && price < vwap;

  const swingHigh = s.recentSwingHigh || 0;
  const zScore = m.zScore ?? 0;
  const candles = Array.isArray(options.candles) ? options.candles : null;
  const curStretchPct = vwap > 0 && price > 0 ? ((price - vwap) / vwap) * 100 : 0;
  const peakAboveVwapPct = vwap > 0 && swingHigh > 0 ? ((swingHigh - vwap) / vwap) * 100 : 0;
  const effPeakStretchPct = Math.max(curStretchPct, peakAboveVwapPct);
  const ddFromHighPct = swingHigh > 0 && price > 0 ? Math.max(0, ((swingHigh - price) / swingHigh) * 100) : 0;

  // Stage 0 Hotfix Gate A: Was price genuinely stretched ABOVE equilibrium recently?
  // Prevents bleeding downtrends like BTWUSDT (-12% 24h, -0.96σ below VWAP) from scoring as mean-reversion shorts.
  let recentPeakAboveVwap = effPeakStretchPct >= 5 || zScore >= 1.2 || change24h >= 10;
  let flagFloorCracked = false;
  if (candles && candles.length >= 16 && vwap > 0) {
    const win = candles.slice(-24); // last 6h
    let maxH = -Infinity, maxIdx = 0, minL = Infinity, minIdx = 0;
    for (let i = 0; i < win.length; i++) {
      if (win[i].high > maxH) { maxH = win[i].high; maxIdx = i; }
      if (win[i].low < minL) { minL = win[i].low; minIdx = i; }
    }
    const peakPct6h = ((maxH - vwap) / vwap) * 100;
    const peakAfterLow = maxIdx >= minIdx;
    recentPeakAboveVwap = (peakPct6h >= 4 && peakAfterLow) || peakPct6h >= 8 || zScore >= 1.5;

    // Check if price printed a lower high and closed below post-peak flag floor
    const postPeak = win.slice(maxIdx + 1, -1);
    if (postPeak.length >= 3) {
      const flagFloor = Math.min(...postPeak.map((c) => c.low));
      const lastClosed = win.at(-1);
      if (lastClosed && lastClosed.close < flagFloor && lastClosed.high < maxH) {
        flagFloorCracked = true;
      }
    }
  }
  const alreadyBelowMean =
    belowVwap &&
    (!recentPeakAboveVwap ||
      (zScore <= -0.5 && curStretchPct <= -2.0) ||
      (change24h <= -5 && curStretchPct <= -1.5));

  // Post-settlement window (0..60m after standard 8h payout = minsRemaining >= 420)
  const minsRem = m.fundingClock?.minsRemaining ?? null;
  const postSettle60 = minsRem !== null && minsRem >= 420 && minsRem <= 480;
  const preSettleHoldTrap =
    fundingPct <= -0.15 && !belowVwap && minsRem !== null && minsRem <= 90;

  // Active-squeeze guard: suppress mean-reversion urgency while ripping UP violently
  // OR holding above VWAP right ahead of an extreme negative funding settlement (BIGTIMEUSDT)
  const squeezeActive =
    stateCode === 'SQUEEZE_TRAP' ||
    preSettleHoldTrap ||
    ret15 >= 6.0 ||
    (fundingPct < -0.02 && ret15 >= 3.5 && closePosPct >= 75);

  // Stage 0 Hotfix Gate B: Structural crack required to go above Watch (45)
  const hasStructuralCrack =
    (belowVwap && recentPeakAboveVwap) ||
    Boolean(s.chochBearish) ||
    Boolean(s.bosBearish) ||
    Boolean(s.sfpHigh) ||
    flagFloorCracked;

  // 1. Funding-exhaustion regime (0–45) — only counts when genuinely stretched above equilibrium
  let fundingPts = 0;
  if (!alreadyBelowMean && !preSettleHoldTrap && recentPeakAboveVwap) {
    if (fundingPct <= -0.35) fundingPts = 45;
    else if (fundingPct <= -0.15) fundingPts = 35;
    else if (fundingPct <= -0.05) fundingPts = 25;
    else if (fundingPct < -0.01) fundingPts = 15;
  }

  // 2. Stall & peak extension (0–30) — rewards proven 5–18% deep stall only after real upward stretch
  let stallPts = 0;
  if (!alreadyBelowMean) {
    if (effPeakStretchPct >= 10 || change24h >= 20) stallPts += 15;
    else if (effPeakStretchPct >= 6 || change24h >= 12) stallPts += 10;
    if (recentPeakAboveVwap) {
      if (ddFromHighPct >= 5 && ddFromHighPct <= 18) stallPts += 15;
      else if (ddFromHighPct >= 2 && ddFromHighPct <= 22) stallPts += 10;
      else if (ddFromHighPct >= 1) stallPts += 5;
    }
  }
  stallPts = clamp(stallPts, 0, 30);

  // 3. Flow & structural confirmation (0–25)
  let flowPts = 0;
  if (!alreadyBelowMean) {
    if (s.upperWickAbsorption || hasGhostPump || hasSpoofFlip || spotCvd < -5) flowPts += 10;
    if (hasStructuralCrack || vp.inAirPocket) flowPts += 15;
    if (postSettle60 && fundingPct <= -0.05) flowPts += 5;
    if (stateCode === 'STRONG_SHORT' || stateCode === 'FLIP_SHORT') flowPts = Math.max(flowPts, 20);
  }
  flowPts = clamp(flowPts, 0, 25);

  const rawScore = clamp(Math.round(fundingPts + stallPts + flowPts), 0, 100);
  let score = rawScore;
  let capReason = null;
  if (alreadyBelowMean) {
    score = Math.min(score, 20);
    capReason = 'ALREADY_BELOW_MEAN';
  } else if (squeezeActive) {
    score = Math.min(score, 35);
    capReason = preSettleHoldTrap ? 'PRE_SETTLE_HOLD' : 'SQUEEZE_ACTIVE';
  } else if (!hasStructuralCrack && score > 45) {
    score = 45;
    capReason = 'NO_STRUCTURAL_CRACK';
  }

  let stage = 'CALM';
  let label = 'Calm';
  let color = 'slate';
  let guidance = 'Neutral funding and no exhaustion edge. Sit on hands for shorts.';

  if (alreadyBelowMean) {
    stage = 'CALM';
    label = 'Calm';
    color = 'slate';
    guidance = 'Already below VWAP with no recent upward stretch — mean reversion does not apply here.';
  } else if (squeezeActive) {
    stage = 'SQUEEZE_ACTIVE';
    label = preSettleHoldTrap ? 'Flag / squeeze' : 'Squeeze active';
    color = 'amber';
    guidance = preSettleHoldTrap
      ? `Holding above VWAP with ${fundingPct}% funding (${minsRem}m to settle) — squeeze risk, not a short trigger.`
      : 'Active upward squeeze — shorting here loses historically (PF 0.84). Wait for stall.';
  } else if (score >= 75) {
    stage = 'TRIGGER_READY';
    label = 'Cracking';
    color = 'rose';
    guidance = fundingPct <= -0.35
      ? 'Structural crack + extreme neg funding (~68% lower @ 12h; watch funding carry).'
      : 'Structural crack + funding exhaustion + stall aligned (~62% lower @ 12h).';
  } else if (score >= 60) {
    stage = 'NEAR_SHORT';
    label = 'Near short';
    color = 'orange';
    guidance = 'Structural crack forming with negative funding (~59% lower @ 12h). Stalk entry & invalidation.';
  } else if (score >= 40) {
    stage = 'WATCH';
    label = 'Watch';
    color = 'amber';
    guidance = capReason === 'NO_STRUCTURAL_CRACK'
      ? 'Capped at Watch (45) — holding above VWAP with no structural breakdown yet.'
      : 'Building extension or mild stall. Monitor funding & structure before acting.';
  }

  const components = [
    {
      key: 'funding',
      label: 'Funding exh.',
      value: fundingPts,
      max: 45,
      hint: `${fundingPct >= 0 ? '+' : ''}${fundingPct}%${fundingPct <= -0.35 ? ' · extreme neg (68%)' : fundingPct <= -0.05 ? ' · crowded short' : ''}${postSettle60 ? ' · post-settle' : ''}`
    },
    {
      key: 'stall',
      label: 'Stall / peak',
      value: stallPts,
      max: 30,
      hint: `Peak ${effPeakStretchPct >= 0 ? '+' : ''}${effPeakStretchPct.toFixed(1)}% vs VWAP · -${ddFromHighPct.toFixed(1)}% off high`
    },
    {
      key: 'flow',
      label: 'Flow / struct',
      value: flowPts,
      max: 25,
      hint: `${s.chochBearish ? 'CHoCH · ' : s.sfpHigh ? 'SFP · ' : ''}${belowVwap ? 'below VWAP' : 'above VWAP'}${hasGhostPump ? ' · ghost' : s.upperWickAbsorption ? ' · wick abs' : ''}`
    }
  ];

  const missing = [];
  if (!squeezeActive && score < 75) {
    if (fundingPts < 25) missing.push('negative funding (<= -0.05%)');
    if (stallPts < 15) missing.push('peak stretch + 2% stall off high');
    if (flowPts < 15) missing.push('VWAP loss / CHoCH / SFP');
  }

  return {
    version: 2.2,
    score,
    rawScore,
    stage,
    label,
    color,
    squeezeVeto: squeezeActive,
    capReason,
    hasStructuralCrack,
    alreadyBelowMean,
    guidance,
    missing,
    components
  };
}

/**
 * Applies 2-bar entry confirmation + 10pt hysteresis band so the meter stops flickering
 * between WATCH and CALM on single-bar noise.
 */
export function applyMeanReversionHysteresis(key, mr, stateMap) {
  if (!stateMap || !mr) return mr;
  const prev = stateMap.get(key) || { stage: 'CALM', streak: 0 };

  const streak = mr.score >= 40 && !mr.squeezeVeto ? prev.streak + 1 : 0;
  let stage = prev.stage;

  if (mr.squeezeVeto) {
    stage = 'SQUEEZE_ACTIVE';
  } else if (stage === 'TRIGGER_READY') {
    if (mr.score < 65) stage = mr.score >= 50 ? 'NEAR_SHORT' : mr.score >= 30 ? 'WATCH' : 'CALM';
  } else if (stage === 'NEAR_SHORT') {
    if (mr.score >= 75) stage = 'TRIGGER_READY';
    else if (mr.score < 50) stage = mr.score >= 30 ? 'WATCH' : 'CALM';
  } else if (stage === 'WATCH') {
    if (mr.score >= 60) stage = 'NEAR_SHORT';
    else if (mr.score < 30) stage = 'CALM';
  } else {
    if (mr.score >= 60 && streak >= 2) stage = 'NEAR_SHORT';
    else if (streak >= 2) stage = 'WATCH';
    else stage = 'CALM';
  }

  stateMap.set(key, { stage, streak });

  const meta = {
    CALM: { label: 'Calm', color: 'slate' },
    WATCH: { label: 'Watch', color: 'amber' },
    NEAR_SHORT: { label: 'Near short', color: 'orange' },
    TRIGGER_READY: { label: 'Cracking', color: 'rose' },
    SQUEEZE_ACTIVE: { label: mr.capReason === 'PRE_SETTLE_HOLD' ? 'Flag / squeeze' : 'Squeeze active', color: 'amber' }
  }[stage];

  return {
    ...mr,
    stage,
    label: meta.label,
    color: meta.color,
    persisted: stage !== mr.stage,
    streak
  };
}
