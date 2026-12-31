/**
 * In-memory rolling history tracker for live exchange scans.
 * Enables real cross-scan metrics even on exchanges that don't expose historical endpoints:
 * - True Open Interest delta (%) and OI bearish divergence
 * - True Funding Velocity (change in funding rate per scan)
 * - True Spoof-Flip Detection (resting whale wall vanishes & flips sides as price nears)
 */

const MAX_POINTS = 24;
const historyBySymbol = new Map();

/**
 * Records a live snapshot and returns derived rolling signals.
 * @param {string} key - e.g. "MEXC:SKYAIUSDT"
 * @param {object} point - { time, price, oiUsd, fundingRate, whaleWallSide, whaleWallMultiplier, obiPct }
 */
export function recordAndComputeRolling(key, point) {
  let arr = historyBySymbol.get(key);
  if (!arr) {
    arr = [];
    historyBySymbol.set(key, arr);
  }

  const prev = arr.length ? arr[arr.length - 1] : null;
  const baseline = arr.length >= 3 ? arr[Math.max(0, arr.length - 6)] : prev;

  // 1. Real OI delta (%)
  let oiChangePct = null;
  if (baseline && baseline.oiUsd > 0 && point.oiUsd > 0) {
    oiChangePct = Number((((point.oiUsd - baseline.oiUsd) / baseline.oiUsd) * 100).toFixed(2));
  }

  // 2. Real OI divergence: price pushed higher vs baseline while OI fell
  let oiDivergenceBearish = null;
  if (baseline && baseline.oiUsd > 0 && point.oiUsd > 0) {
    const priceHigher = point.price > baseline.price * 1.005;
    const oiLower = point.oiUsd < baseline.oiUsd * 0.98;
    oiDivergenceBearish = priceHigher && oiLower;
  }

  // 3. Real Funding Velocity (change vs baseline funding)
  let fundingVelocity = 0;
  if (baseline && Number.isFinite(baseline.fundingRate) && Number.isFinite(point.fundingRate)) {
    fundingVelocity = Number((point.fundingRate - baseline.fundingRate).toFixed(6));
  }

  // 4. Spoof-Flip Detection:
  // Previous scan showed a big resting BID_WALL (>= 4.5x), price moved down toward/past it,
  // and now the wall disappeared and flipped to ASK_WALL or sharply negative OBI.
  let spoofFlipDetected = false;
  if (prev) {
    const hadBidWall = prev.whaleWallSide === 'BID_WALL' && prev.whaleWallMultiplier >= 4.5;
    const flippedToAsk =
      point.whaleWallSide === 'ASK_WALL' || (point.obiPct <= -18 && prev.obiPct >= 10);
    const priceTestedDown = point.price <= prev.price * 1.002;
    if (hadBidWall && flippedToAsk && priceTestedDown) {
      spoofFlipDetected = true;
    }
  }

  arr.push({
    time: point.time || Date.now(),
    price: point.price,
    oiUsd: point.oiUsd,
    fundingRate: point.fundingRate,
    whaleWallSide: point.whaleWallSide,
    whaleWallMultiplier: point.whaleWallMultiplier,
    obiPct: point.obiPct
  });
  if (arr.length > MAX_POINTS) arr.shift();

  return {
    samples: arr.length,
    oiChangePct,
    oiDivergenceBearish,
    fundingVelocity,
    spoofFlipDetected
  };
}

export function clearRollingHistory() {
  historyBySymbol.clear();
}
