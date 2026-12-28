/**
 * Layers 1, 2, 3, 5, 6: Derivatives Positioning, Order Flow (Spot vs Perp CVD),
 * Order Book Imbalance / Slippage Asymmetry, Liquidation Magnets, Funding Clock,
 * and the 4-Quadrant Price x OI x CVD Matrix.
 */

/**
 * Computes Order Book Imbalance (OBI) and Slippage Asymmetry from depth levels.
 * bids / asks: array of [price, qty]
 */
export function analyzeOrderBook(bids = [], asks = [], midPrice = 0) {
  if (!bids.length || !asks.length) {
    return {
      obiPct: 0,
      bidNotional2Pct: 0,
      askNotional2Pct: 0,
      thinnerSide: 'BALANCED',
      whaleWallSide: 'NONE',
      whaleWallMultiplier: 1
    };
  }
  const ref = midPrice || (Number(bids[0][0]) + Number(asks[0][0])) / 2;
  const band = ref * 0.02; // within +/- 2% of mid

  let bidNotional = 0;
  let askNotional = 0;
  let maxBid = 0;
  let maxAsk = 0;
  let bidCount = 0;
  let askCount = 0;

  for (const [pRaw, qRaw] of bids) {
    const p = Number(pRaw);
    const q = Number(qRaw);
    if (ref - p <= band) {
      const not = p * q;
      bidNotional += not;
      if (not > maxBid) maxBid = not;
      bidCount++;
    }
  }
  for (const [pRaw, qRaw] of asks) {
    const p = Number(pRaw);
    const q = Number(qRaw);
    if (p - ref <= band) {
      const not = p * q;
      askNotional += not;
      if (not > maxAsk) maxAsk = not;
      askCount++;
    }
  }

  const total = bidNotional + askNotional;
  const obiPct = total > 0 ? ((bidNotional - askNotional) / total) * 100 : 0;

  let thinnerSide = 'BALANCED';
  if (askNotional < bidNotional * 0.72) thinnerSide = 'ASK_THIN_UP';
  else if (bidNotional < askNotional * 0.72) thinnerSide = 'BID_THIN_DOWN';

  const avgBid = bidCount > 0 ? bidNotional / bidCount : 1;
  const avgAsk = askCount > 0 ? askNotional / askCount : 1;
  const bidMult = maxBid / Math.max(avgBid, 1);
  const askMult = maxAsk / Math.max(avgAsk, 1);

  let whaleWallSide = 'NONE';
  let whaleWallMultiplier = 1;
  if (bidMult > 4.5 && bidMult > askMult) {
    whaleWallSide = 'BID_WALL';
    whaleWallMultiplier = Number(bidMult.toFixed(1));
  } else if (askMult > 4.5 && askMult >= bidMult) {
    whaleWallSide = 'ASK_WALL';
    whaleWallMultiplier = Number(askMult.toFixed(1));
  }

  return {
    obiPct: Number(obiPct.toFixed(1)),
    bidNotional2Pct: Math.round(bidNotional),
    askNotional2Pct: Math.round(askNotional),
    thinnerSide,
    whaleWallSide,
    whaleWallMultiplier
  };
}

/**
 * Estimates CVD (Cumulative Volume Delta) from recent trades or candle buy/sell pressure.
 * Returns normalized slope (-100 to +100) so Spot vs Perp can be directly compared.
 */
export function computeTradeCVD(trades = []) {
  if (!trades.length) return { netDelta: 0, buyRatioPct: 50, normalizedSlope: 0 };
  let buyVol = 0;
  let sellVol = 0;
  for (const t of trades) {
    const notional = Number(t.price) * Number(t.qty);
    if (t.isBuyerMaker === false || t.side === 'BUY') buyVol += notional;
    else sellVol += notional;
  }
  const total = buyVol + sellVol;
  const buyRatioPct = total > 0 ? (buyVol / total) * 100 : 50;
  const normalizedSlope = total > 0 ? ((buyVol - sellVol) / total) * 100 : 0;
  return {
    netDelta: Math.round(buyVol - sellVol),
    buyRatioPct: Number(buyRatioPct.toFixed(1)),
    normalizedSlope: Number(normalizedSlope.toFixed(1))
  };
}

/**
 * Fallback CVD proxy from candles when raw spot/perp trade tape is unavailable:
 * Uses close position within high-low range weighted by volume.
 */
export function computeCandleCVDProxy(candles = [], lookback = 12) {
  if (!candles.length) return { normalizedSlope: 0, buyRatioPct: 50 };
  const slice = candles.slice(-lookback);
  let buyVol = 0;
  let sellVol = 0;
  for (const c of slice) {
    const range = Math.max(c.high - c.low, 1e-9);
    const buyShare = Math.min(1, Math.max(0, (c.close - c.low) / range));
    buyVol += c.volume * buyShare;
    sellVol += c.volume * (1 - buyShare);
  }
  const total = buyVol + sellVol;
  const buyRatioPct = total > 0 ? (buyVol / total) * 100 : 50;
  const normalizedSlope = total > 0 ? ((buyVol - sellVol) / total) * 100 : 0;
  return {
    buyRatioPct: Number(buyRatioPct.toFixed(1)),
    normalizedSlope: Number(normalizedSlope.toFixed(1))
  };
}

/**
 * Computes minutes until next funding settlement (standard 00:00, 08:00, 16:00 UTC or custom timestamp)
 */
export function computeFundingClock(nextFundingTimeMs, nowMs = Date.now()) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  let target = nextFundingTimeMs;
  if (!target || target <= now) {
    const d = new Date(now);
    const nextHour = (Math.floor(d.getUTCHours() / 8) + 1) * 8;
    target = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), nextHour, 0, 0);
  }
  const minsRemaining = Math.max(0, Math.round((target - now) / 60000));
  return {
    minsRemaining,
    inSnipeWindow: minsRemaining <= 30,
    nextSettlementIso: new Date(target).toISOString()
  };
}

/**
 * Estimates nearest short & long liquidation magnets based on typical 10x / 20x / 25x leverage bands
 * around Anchored VWAP and recent swing highs/lows.
 */
export function estimateLiquidationMagnets(price, swingHigh, swingLow, fundingRate, oiChangePct) {
  const shortLiqCluster = Number((Math.max(swingHigh, price) * 1.045).toPrecision(6)); // ~20x shorts above high
  const longLiqCluster = Number((Math.min(swingLow, price * 0.96) * 0.955).toPrecision(6)); // ~20x longs below swing

  let dominantMagnet = 'BALANCED';
  if (fundingRate <= -0.0015 && oiChangePct > 5) {
    dominantMagnet = 'SHORT_LIQS_ABOVE';
  } else if (fundingRate >= 0.0004 && oiChangePct > 3) {
    dominantMagnet = 'LONG_LIQS_BELOW';
  } else if (price > swingHigh * 0.97 && fundingRate < 0) {
    dominantMagnet = 'SHORT_LIQS_ABOVE';
  } else if (price < swingLow * 1.03) {
    dominantMagnet = 'LONG_LIQS_BELOW';
  }

  return {
    shortLiqCluster,
    longLiqCluster,
    distToShortLiqPct: Number((((shortLiqCluster - price) / price) * 100).toFixed(2)),
    distToLongLiqPct: Number((((price - longLiqCluster) / price) * 100).toFixed(2)),
    dominantMagnet
  };
}

/**
 * 4-Quadrant Price x OI x CVD Matrix Classifier
 */
export function classifyQuadrant({ priceChangeRecentPct, oiChangePct, spotCvdSlope, perpCvdSlope, liqFlushDetected }) {
  const priceUp = priceChangeRecentPct >= 1.2;
  const priceDown = priceChangeRecentPct <= -1.2;
  const oiUp = oiChangePct >= 2.0;
  const oiDown = oiChangePct <= -2.0;

  if (priceUp && oiUp && spotCvdSlope >= 8 && perpCvdSlope >= 5) {
    return {
      code: 'REAL_MOMENTUM',
      label: 'Price ↑ + OI ↑ + Spot & Perp CVD ↑',
      meaning: 'Real cash buying backed by leveraged momentum joining the move.',
      bias: 'LONG'
    };
  }
  if (priceUp && oiUp && spotCvdSlope < 4 && perpCvdSlope >= 10) {
    return {
      code: 'HOLLOW_PERP_PUMP',
      label: 'Price ↑ + OI ↑ + Perp CVD ↑ (Spot Flat/Down)',
      meaning: 'Ghost Pump: pure leveraged chase with no real spot backing—fragile.',
      bias: 'STALK_SHORT'
    };
  }
  if (priceUp && oiDown) {
    return {
      code: 'SHORT_COVERING',
      label: 'Price ↑ + OI ↓',
      meaning: 'Rally driven by shorts closing or getting stopped out, not fresh bulls.',
      bias: 'NEAR_EXHAUSTION'
    };
  }
  if (priceDown && oiUp) {
    return {
      code: 'AGGRESSIVE_SHORTS',
      label: 'Price ↓ + OI ↑',
      meaning: 'Fresh short sellers leaning into the breakdown (watch funding for squeeze fuel).',
      bias: 'SHORT'
    };
  }
  if (priceDown && (oiDown || liqFlushDetected)) {
    return {
      code: 'LONG_FLUSH',
      label: 'Price ↓ + OI ↓ (Liquidation Flush)',
      meaning: 'Forced long unwind / capitulation—selling pressure may be nearly spent.',
      bias: 'BOUNCE_SOON'
    };
  }
  return {
    code: 'NEUTRAL_CHOP',
    label: 'Range / Mixed Positioning',
    meaning: 'No decisive directional imbalance between OI, Spot CVD, and Perp CVD.',
    bias: 'NEUTRAL'
  };
}
