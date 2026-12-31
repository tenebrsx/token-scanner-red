import { CONFIG, STATES } from '../config.js';
import {
  computeAnchoredVWAP,
  computeVolatilityRegime,
  computeRSI,
  computeVolumeProfile,
  analyzeStructure
} from './indicators.js';
import {
  analyzeOrderBook,
  computeFundingClock,
  estimateLiquidationMagnets,
  classifyQuadrant
} from './microstructure.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Evaluates a single token snapshot across all 7 layers and returns:
 * - Active State (one of the 9 states)
 * - 0-100 Weighted Conviction Score (25/25/25/15/10)
 * - Hard Veto Alerts (e.g., Squeeze Trap Auto-Block)
 * - Plain-English Triggered Rules (IF X + Y -> Z)
 * - Actionable Trade Plan (Invalidation SL, VWAP/POC targets, R:R)
 */
export function evaluateToken(snapshot) {
  const {
    symbol,
    exchange,
    price,
    change24hPct = 0,
    quoteVolume24h = 0,
    candles = [],
    fundingRate = 0,          // decimal per interval, e.g. -0.0025 = -0.25%
    fundingVelocity = 0,      // change in funding over last interval
    nextFundingTimeMs = 0,
    oiUsd = 0,
    oiChangePct = 0,          // % change in OI over recent window
    oiDivergenceBearish = false,
    perpSpotBasisPct = 0,     // (perp - spot) / spot * 100
    topTraderLongShortRatio = 1.0,
    retailLongRatioPct = 50,
    spotCvdSlope = 0,         // -100 to +100
    perpCvdSlope = 0,         // -100 to +100
    orderBook = { bids: [], asks: [] },
    spoofFlipDetected = false,
    liqFlushDetected = false,
    hasOnChainData = true,    // set false by live feeds until Layer 5 on-chain API is wired
    dataSources = null,       // cross-exchange provenance & consensus metadata (additive)
    cexNetInflowScore = 0,    // -100 (heavy outflows/accumulation) to +100 (heavy CEX deposits/dump risk)
    mmWalletDepositAlert = false,
    btcRelativeStrengthPct = 0, // Coin % move minus BTC % move over recent window
    sectorLaggardAlert = false,
    pumpAgeLegs = 1,          // 1 = fresh, 2 = mature, 3+ = blow-off decay
    activePosition = null,    // optional: { side: 'LONG'|'SHORT', invalidationPrice }
    evaluatedAtMs = Date.now()
  } = snapshot;

  // --- Compute Layer 4 (Price, VWAP, Z-Score, Volatility, Volume Profile, Structure) ---
  const vwapData = computeAnchoredVWAP(candles);
  const volRegime = computeVolatilityRegime(candles);
  const rsi14 = computeRSI(candles);
  const volumeProfile = computeVolumeProfile(candles);
  const structure = analyzeStructure(candles);

  // Recent 4-bar price change
  const priceChangeRecentPct =
    candles.length >= 5
      ? Number((((candles.at(-1).close - candles.at(-5).close) / candles.at(-5).close) * 100).toFixed(2))
      : Number((change24hPct * 0.25).toFixed(2));

  // --- Compute Layer 2 & 3 (Order Book, Funding Clock, Liquidations, Quadrant) ---
  const book = analyzeOrderBook(orderBook.bids, orderBook.asks, price);
  const fundingClock = computeFundingClock(nextFundingTimeMs, evaluatedAtMs);
  const liqMagnets = estimateLiquidationMagnets(
    price,
    structure.recentSwingHigh || price * 1.03,
    structure.recentSwingLow || price * 0.97,
    fundingRate,
    oiChangePct
  );
  const quadrant = classifyQuadrant({
    priceChangeRecentPct,
    oiChangePct,
    spotCvdSlope,
    perpCvdSlope,
    liqFlushDetected
  });

  // --- Alpha-Niche Flags ---
  const isGhostPump = priceChangeRecentPct > 3 && perpCvdSlope >= 12 && spotCvdSlope <= 3;
  const isDeepNegFunding = fundingRate <= CONFIG.thresholds.hardVetoNegFunding;
  const isExtremePosFunding = fundingRate >= CONFIG.thresholds.extremePosFunding;
  const isOverextended = vwapData.zScore >= CONFIG.thresholds.overextendedZScore || change24hPct >= 35;
  const isFundingClockTrap = fundingClock.inSnipeWindow && fundingRate <= -0.003;
  const belowVwap = vwapData.vwap > 0 && price < vwapData.vwap;
  const aboveVwap = vwapData.vwap > 0 && price >= vwapData.vwap;

  // --- Hard Veto Gates (Safety Overrides) ---
  const vetoes = [];
  if (isDeepNegFunding && (oiChangePct > 4 || spotCvdSlope > 5)) {
    vetoes.push({
      code: 'VETO_SQUEEZE_TRAP',
      blocks: 'SHORT',
      reason: `Funding is deeply negative (${(fundingRate * 100).toFixed(3)}%) while OI/Spot buyers stay active — shorting here walks directly into a market-maker short squeeze.`
    });
  }
  if (isFundingClockTrap) {
    vetoes.push({
      code: 'VETO_FUNDING_CLOCK',
      blocks: 'SHORT',
      reason: `${fundingClock.minsRemaining}m until negative funding settlement — traders often pump price into the payout minute before dumping right after.`
    });
  }

  // --- Build Triggered Rules (Human-Readable IF -> THEN Log) ---
  const triggeredRules = [];
  if (isGhostPump) {
    triggeredRules.push('Ghost Pump (Spot–Perp Divergence): Perp CVD is surging while Spot CVD is flat/negative — leveraged air.');
  }
  if (oiDivergenceBearish) {
    triggeredRules.push('OI Divergence (Hollow Top): Price pushed higher while Open Interest made a lower high — fewer fresh buyers.');
  }
  if (structure.upperWickAbsorption) {
    triggeredRules.push('Absorption Detected: Heavy volume with long upper wicks — hidden whale limit sells soaking up retail buys.');
  }
  if (structure.sfpHigh) {
    triggeredRules.push('Liquidity Sweep (SFP High): Price poked above the prior high to trigger stops, then snapped back inside.');
  }
  if (structure.chochBearish) {
    triggeredRules.push('Change of Character (CHoCH): First structural crack — broke below the last higher low.');
  }
  if (volumeProfile.inAirPocket && belowVwap) {
    triggeredRules.push('Air Pocket Breakdown (LVN): Trading below VWAP in a low-volume void where price drops rapidly.');
  }
  if (mmWalletDepositAlert || cexNetInflowScore >= 45) {
    triggeredRules.push('Exit Liquidity Flow: Elevated CEX token deposits (real supply moving onto exchanges to sell).');
  }
  if (cexNetInflowScore <= -40) {
    triggeredRules.push('Stealth Accumulation: Net CEX outflows (coins leaving exchanges into cold wallets).');
  }
  if (spoofFlipDetected) {
    triggeredRules.push('Spoof-Flip Exhaustion: Resting bid wall vanished on test and flipped to overhead ask pressure.');
  }
  if (sectorLaggardAlert) {
    triggeredRules.push('Laggard Canary: Low-cap sector copycat spiking late in the cycle — macro narrative exhaustion tell.');
  }
  if (btcRelativeStrengthPct >= 4) {
    triggeredRules.push(`Relative Strength (+${btcRelativeStrengthPct.toFixed(1)}% vs BTC): Strong hands defending while BTC lags.`);
  }
  if (volRegime.isSqueeze) {
    triggeredRules.push(`Volatility Squeeze (BB Width ${volRegime.bbWidthPct}%): Coiled range ready for expansion.`);
  }

  // --- Score Each of the 5 Weighted Buckets (0..100 raw, then weighted to 25/25/25/15/10) ---
  // We compute directional edge intensity (0..100) for both LONG and SHORT theses
  let derivBull = 40, derivBear = 40;
  if (oiChangePct > 3 && !isExtremePosFunding && fundingRate <= 0.0002) derivBull += 30;
  else if (oiChangePct >= 1 && !isExtremePosFunding && fundingRate <= 0.00025) derivBull += 15;
  if (isDeepNegFunding && oiChangePct > 4) derivBull += 25; // squeeze fuel
  if (perpSpotBasisPct < -0.05 && spotCvdSlope > 5) derivBull += 15;

  if (isExtremePosFunding) derivBear += 25;
  if (oiDivergenceBearish || quadrant.code === 'SHORT_COVERING') derivBear += 25;
  if (perpSpotBasisPct > 0.15) derivBear += 15;
  if (retailLongRatioPct >= 65 && topTraderLongShortRatio < 0.95) derivBear += 20;
  if (isDeepNegFunding) derivBear -= 35; // penalized heavily by squeeze risk

  let flowBull = 40, flowBear = 40;
  if (spotCvdSlope >= 10 && perpCvdSlope >= 5) flowBull += 35;
  else if (spotCvdSlope >= 5 && perpCvdSlope >= 3) flowBull += 20;
  if (spotCvdSlope >= 12 && spotCvdSlope > perpCvdSlope) flowBull += 15;
  if (book.obiPct >= 15) flowBull += 10;

  if (isGhostPump) flowBear += 25;
  if (spotCvdSlope <= -8) flowBear += 30;
  if (structure.upperWickAbsorption) flowBear += 20;
  if (spoofFlipDetected) flowBear += 15;
  if (book.obiPct <= -15) flowBear += 10;

  let structBull = 40, structBear = 40;
  if (volRegime.isSqueeze && structure.bosBullish) structBull += 35;
  if (aboveVwap && structure.trend === 'UPTREND') structBull += 20;
  if (structure.sfpLow || liqFlushDetected) structBull += 25;

  if (isOverextended) structBear += 20;
  if (structure.sfpHigh) structBear += 25;
  if (structure.chochBearish) structBear += 25;
  if (belowVwap && volumeProfile.inAirPocket) structBear += 20;
  if (liqMagnets.dominantMagnet === 'LONG_LIQS_BELOW') structBear += 10;

  let onChainBull = 50, onChainBear = 50;
  if (cexNetInflowScore <= -30) { onChainBull += 35; onChainBear -= 20; }
  if (cexNetInflowScore >= 35) { onChainBear += 30; onChainBull -= 20; }
  if (mmWalletDepositAlert) { onChainBear += 20; onChainBull -= 15; }

  let ctxBull = 50, ctxBear = 50;
  if (btcRelativeStrengthPct >= 3) ctxBull += 30;
  if (pumpAgeLegs >= 3) { ctxBear += 25; ctxBull -= 15; }
  if (sectorLaggardAlert) ctxBear += 20;
  if (fundingClock.inSnipeWindow && fundingRate < -0.002) ctxBull += 15;

  const w = hasOnChainData
    ? CONFIG.weights
    : {
        derivatives: 30,
        orderFlow: 30,
        liquidityStructure: 30,
        onChainFlows: 0,
        context: 10
      };
  const longScore = Math.round(
    (clamp(derivBull, 0, 100) * w.derivatives +
      clamp(flowBull, 0, 100) * w.orderFlow +
      clamp(structBull, 0, 100) * w.liquidityStructure +
      clamp(onChainBull, 0, 100) * w.onChainFlows +
      clamp(ctxBull, 0, 100) * w.context) / 100
  );
  const shortScore = Math.round(
    (clamp(derivBear, 0, 100) * w.derivatives +
      clamp(flowBear, 0, 100) * w.orderFlow +
      clamp(structBear, 0, 100) * w.liquidityStructure +
      clamp(onChainBear, 0, 100) * w.onChainFlows +
      clamp(ctxBear, 0, 100) * w.context) / 100
  );

  // --- 9-State Deterministic Decision Tree ---
  let stateObj = STATES.CHOP_NO_TRADE;
  let convictionScore = Math.max(longScore, shortScore);

  const shortVetoed = vetoes.some((v) => v.blocks === 'SHORT');

  // 1. FORCE EXIT check (if user passed an active position that is invalidated)
  if (
    activePosition &&
    ((activePosition.side === 'SHORT' &&
      (price > activePosition.invalidationPrice || (isDeepNegFunding && spotCvdSlope > 10))) ||
      (activePosition.side === 'LONG' &&
        (price < activePosition.invalidationPrice || (spotCvdSlope < -15 && mmWalletDepositAlert))))
  ) {
    stateObj = STATES.FORCE_EXIT;
    convictionScore = 92;
  }
  // 2. SQUEEZE TRAP (Hard Veto beats bearish oscillators)
  else if (
    shortVetoed &&
    (change24hPct >= 20 || vwapData.zScore >= 1.5 || liqMagnets.dominantMagnet === 'SHORT_LIQS_ABOVE')
  ) {
    stateObj = STATES.SQUEEZE_TRAP;
    convictionScore = clamp(Math.round(70 + Math.abs(fundingRate) * 4000), 72, 96);
  }
  // 3. CAPITULATION -> FLIP LONG
  else if (
    (liqFlushDetected || (priceChangeRecentPct <= -6 && oiChangePct <= -10)) &&
    (vwapData.zScore <= -1.4 || structure.sfpLow || perpSpotBasisPct <= -0.25) &&
    spotCvdSlope >= 6
  ) {
    stateObj = STATES.CAPITULATION_FLIP;
    convictionScore = clamp(Math.max(longScore, 74), 68, 95);
  }
  // 4. STRONG SHORT (Breakdown into air pocket + real spot selling + no squeeze veto)
  else if (
    !shortVetoed &&
    belowVwap &&
    (volumeProfile.inAirPocket || structure.bosBearish) &&
    spotCvdSlope <= -6 &&
    shortScore >= CONFIG.thresholds.highConvictionScore
  ) {
    stateObj = STATES.STRONG_SHORT;
    convictionScore = shortScore;
  }
  // 5. FLIP -> SHORT (Strict high-conviction reversal: requires real overextension + CHoCH + confirmed selling)
  else if (
    !shortVetoed &&
    (change24hPct >= 15 || vwapData.zScore >= 1.5 || structure.sfpHigh) &&
    structure.chochBearish &&
    spotCvdSlope <= -6 &&
    (belowVwap || isGhostPump || oiDivergenceBearish || structure.upperWickAbsorption) &&
    shortScore >= 65
  ) {
    stateObj = STATES.FLIP_SHORT;
    convictionScore = Math.max(shortScore, 65);
  }
  // 6. NEAR EXHAUSTION / DISTRIBUTION (Stretched + divergence/absorption, no CHoCH flip yet)
  else if (
    isOverextended &&
    (oiDivergenceBearish ||
      isGhostPump ||
      structure.upperWickAbsorption ||
      quadrant.code === 'SHORT_COVERING' ||
      spoofFlipDetected ||
      (isExtremePosFunding && cexNetInflowScore >= 30))
  ) {
    stateObj = STATES.NEAR_EXHAUSTION;
    convictionScore = clamp(Math.max(shortScore, 62), 60, 88);
  }
  // 7. STRONG LONG (Squeeze breakout or spot-led impulse with skeptical shorts)
  else if (
    spotCvdSlope >= 10 &&
    (structure.bosBullish || volRegime.isSqueeze || quadrant.code === 'REAL_MOMENTUM') &&
    fundingRate <= 0.00025 &&
    longScore >= CONFIG.thresholds.highConvictionScore
  ) {
    stateObj = STATES.STRONG_LONG;
    convictionScore = longScore;
  }
  // 8. HOLD / TRAIL (Healthy uptrend above VWAP, spot defended)
  else if (
    aboveVwap &&
    structure.trend === 'UPTREND' &&
    spotCvdSlope >= 2 &&
    !oiDivergenceBearish &&
    !structure.chochBearish &&
    longScore >= CONFIG.thresholds.minActionableScore
  ) {
    stateObj = STATES.HOLD_TRAIL;
    convictionScore = longScore;
  }
  // 9. CHOP / NO TRADE
  else {
    stateObj = STATES.CHOP_NO_TRADE;
    convictionScore = Math.min(49, Math.max(longScore, shortScore));
  }

  // --- Conviction Tier ---
  let confidenceTier = 'NO_EDGE';
  if (convictionScore >= CONFIG.thresholds.highConvictionScore) confidenceTier = 'HIGH_CONVICTION';
  else if (convictionScore >= CONFIG.thresholds.minActionableScore) confidenceTier = 'STANDARD';

  // --- Concrete Trade Plan (Set-and-Forget Hard SL & Targets) ---
  const tradePlan = buildTradePlan(stateObj.code, price, vwapData, volumeProfile, structure, volRegime);

  const isBearishState = ['FLIP_SHORT', 'STRONG_SHORT', 'NEAR_EXHAUSTION'].includes(stateObj.code);
  const layerScores = {
    derivatives: clamp(isBearishState ? derivBear : derivBull, 0, 100),
    orderFlow: clamp(isBearishState ? flowBear : flowBull, 0, 100),
    liquidityStructure: clamp(isBearishState ? structBear : structBull, 0, 100),
    onChainFlows: clamp(isBearishState ? onChainBear : onChainBull, 0, 100),
    context: clamp(isBearishState ? ctxBear : ctxBull, 0, 100)
  };

  return {
    symbol,
    exchange,
    timestamp: new Date().toISOString(),
    price,
    change24hPct: Number(change24hPct.toFixed(2)),
    quoteVolume24h: Math.round(quoteVolume24h),
    state: stateObj,
    convictionScore,
    confidenceTier,
    longScore,
    shortScore,
    layerScores,
    effectiveWeights: w,
    hasOnChainData,
    dataSources,
    quadrant,
    vetoes,
    triggeredRules,
    tradePlan,
    metrics: {
      fundingRatePct: Number((fundingRate * 100).toFixed(4)),
      fundingVelocityPct: Number((fundingVelocity * 100).toFixed(4)),
      fundingClock,
      oiUsd: Math.round(oiUsd),
      oiChangePct: Number(oiChangePct.toFixed(2)),
      oiDivergenceBearish,
      perpSpotBasisPct: Number(perpSpotBasisPct.toFixed(3)),
      spotCvdSlope: Number(spotCvdSlope.toFixed(1)),
      perpCvdSlope: Number(perpCvdSlope.toFixed(1)),
      vwap: Number(vwapData.vwap.toPrecision(6)),
      zScore: vwapData.zScore,
      stretchPct: vwapData.stretchPct,
      rsi14,
      volRegime,
      volumeProfile,
      structure,
      orderBook: book,
      liqMagnets,
      cexNetInflowScore,
      btcRelativeStrengthPct: Number(btcRelativeStrengthPct.toFixed(2)),
      pumpAgeLegs
    }
  };
}

function buildTradePlan(stateCode, price, vwapData, vp, structure, volRegime) {
  const atr = volRegime.atr || price * 0.015;
  const fmt = (n) => Number(n.toPrecision(6));

  if (stateCode === 'FLIP_SHORT' || stateCode === 'STRONG_SHORT') {
    // Hard stop above recent swing high (capped at 2.8*ATR so one wide wick can't wreck R:R)
    const structSl = (structure.recentSwingHigh || price + atr * 1.6) * 1.002;
    const maxSl = price + atr * 2.8;
    const minSl = price + atr * 1.1;
    const sl = fmt(Math.max(minSl, Math.min(structSl, maxSl)));
    // ATR-scaled targets: scale out 50% at TP1 (1.5*ATR) & move stop to breakeven, run rest to TP2 (3.2*ATR)
    const tp1 = fmt(price - atr * 1.5);
    const tp2 = fmt(price - atr * 3.2);
    const riskPct = ((sl - price) / price) * 100;
    const rewardPct = ((price - tp2) / price) * 100;
    return {
      direction: 'SHORT',
      entryZone: fmt(price),
      stopLoss: sl,
      tp1,
      tp2,
      riskPct: Number(riskPct.toFixed(2)),
      rrRatio: Number((rewardPct / Math.max(riskPct, 0.2)).toFixed(2)),
      leverageCap: 'Max 3x (hard SL immediately on entry)'
    };
  }

  if (stateCode === 'STRONG_LONG' || stateCode === 'CAPITULATION_FLIP') {
    const structSl = (structure.lastHigherLow || price - atr * 1.6) * 0.998;
    const minSl = price - atr * 2.8;
    const maxSl = price - atr * 1.1;
    const sl = fmt(Math.min(maxSl, Math.max(structSl, minSl)));
    const tp1 = fmt(price + atr * 1.5);
    const tp2 = fmt(price + atr * 3.2);
    const riskPct = ((price - sl) / price) * 100;
    const rewardPct = ((tp2 - price) / price) * 100;
    return {
      direction: 'LONG',
      entryZone: fmt(price),
      stopLoss: sl,
      tp1,
      tp2,
      riskPct: Number(riskPct.toFixed(2)),
      rrRatio: Number((rewardPct / Math.max(riskPct, 0.2)).toFixed(2)),
      leverageCap: 'Max 3x (hard SL immediately on entry)'
    };
  }

  if (stateCode === 'HOLD_TRAIL') {
    return {
      direction: 'HOLD_LONG',
      entryZone: null,
      stopLoss: fmt(structure.lastHigherLow || price - atr * 1.5),
      tp1: fmt(vwapData.upper2Sigma || price * 1.08),
      tp2: null,
      riskPct: null,
      rrRatio: null,
      leverageCap: 'Trail stop under last higher low'
    };
  }

  return {
    direction: 'WAIT',
    entryZone: null,
    stopLoss: null,
    tp1: null,
    tp2: null,
    riskPct: null,
    rrRatio: null,
    leverageCap: 'No new position'
  };
}
