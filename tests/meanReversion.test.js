import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMeanReversionHysteresis,
  computeMeanReversionScore
} from '../src/engine/meanReversion.js';

function makeEval(overrides = {}) {
  return {
    price: 1.0,
    change24hPct: 2,
    state: { code: 'CHOP_NO_TRADE' },
    quadrant: { code: 'NEUTRAL_CHOP' },
    vetoes: [],
    triggeredRules: [],
    metrics: {
      vwap: 1.0,
      zScore: 0.2,
      fundingRatePct: 0.005,
      fundingVelocityPct: 0,
      spotCvdSlope: 5,
      perpCvdSlope: 4,
      volumeProfile: { inAirPocket: false },
      structure: {
        recentSwingHigh: 1.01,
        upperWickAbsorption: false,
        sfpHigh: false,
        chochBearish: false,
        bosBearish: false
      },
      ...(overrides.metrics || {})
    },
    ...overrides
  };
}

test('Mean Reversion v2 scores funding exhaustion, active squeeze guard, and stages accurately', () => {
  // 1. Calm (positive funding, no stall)
  const calm = computeMeanReversionScore(makeEval());
  assert.equal(calm.stage, 'CALM');
  assert.equal(calm.components.length, 3);
  assert.ok(calm.score < 40);

  // 2. Near Short (negative funding + peak stretch + 3% stall + real structural crack)
  const near = computeMeanReversionScore(
    makeEval({
      price: 1.06,
      change24hPct: 24,
      metrics: {
        vwap: 0.96,
        zScore: 1.8,
        fundingRatePct: -0.08, // 25 pts
        fundingClock: { minsRemaining: 240 },
        spotCvdSlope: -2,
        perpCvdSlope: 2,
        volumeProfile: { inAirPocket: false },
        structure: { recentSwingHigh: 1.095, upperWickAbsorption: false, sfpHigh: true, chochBearish: false, bosBearish: false }
      }
    })
  );
  assert.equal(near.stage, 'NEAR_SHORT');
  assert.ok(near.score >= 60 && near.score < 75, `expected 60..74, got ${near.score}`);

  // 3. Cracking (extreme <= -0.35% funding + stall + below VWAP + CHoCH after upward stretch)
  const ready = computeMeanReversionScore(
    makeEval({
      price: 0.94,
      change24hPct: 28,
      state: { code: 'FLIP_SHORT' },
      metrics: {
        vwap: 0.98,
        fundingRatePct: -0.38, // extreme neg -> 45 pts
        fundingClock: { minsRemaining: 440 },
        spotCvdSlope: -10,
        perpCvdSlope: -4,
        volumeProfile: { inAirPocket: true },
        structure: { recentSwingHigh: 1.12, upperWickAbsorption: true, sfpHigh: true, chochBearish: true, bosBearish: false }
      }
    })
  );
  assert.equal(ready.stage, 'TRIGGER_READY');
  assert.equal(ready.label, 'Cracking');
  assert.ok(ready.score >= 75, `expected >=75, got ${ready.score}`);
  assert.ok(ready.guidance.includes('68%'));

  // 4. BIGTIMEUSDT regression: bull flag ABOVE VWAP + -0.51% funding 52m BEFORE settle -> NEVER Trigger ready / Near short
  const bigtimePreSettle = computeMeanReversionScore(
    makeEval({
      price: 0.005533,
      change24hPct: 35.21,
      metrics: {
        vwap: 0.0053503,
        zScore: 0.29,
        fundingRatePct: -0.5107,
        fundingClock: { minsRemaining: 52 },
        spotCvdSlope: -27.7,
        perpCvdSlope: -8.5,
        volumeProfile: { inAirPocket: false },
        structure: { recentSwingHigh: 0.00585, upperWickAbsorption: false, sfpHigh: false, chochBearish: false, bosBearish: false }
      }
    })
  );
  assert.equal(bigtimePreSettle.stage, 'SQUEEZE_ACTIVE');
  assert.ok(bigtimePreSettle.score <= 35, `BIGTIME pre-settle flag must cap <=35, got ${bigtimePreSettle.score}`);

  // Even outside 90m pre-settle window, no structural crack above VWAP caps at Watch (45)
  const bigtimeNoCrack = computeMeanReversionScore(
    makeEval({
      price: 0.005533,
      change24hPct: 35.21,
      metrics: {
        vwap: 0.0053503,
        zScore: 0.29,
        fundingRatePct: -0.5107,
        fundingClock: { minsRemaining: 240 },
        spotCvdSlope: -27.7,
        perpCvdSlope: -8.5,
        volumeProfile: { inAirPocket: false },
        structure: { recentSwingHigh: 0.00585, upperWickAbsorption: false, sfpHigh: false, chochBearish: false, bosBearish: false }
      }
    })
  );
  assert.equal(bigtimeNoCrack.stage, 'WATCH');
  assert.ok(bigtimeNoCrack.score <= 45, `No structural crack must cap <=45, got ${bigtimeNoCrack.score}`);

  // 5. BTWUSDT regression: already bled -12.43%, -0.96σ BELOW VWAP -> MUST be Calm (<=20)
  const btwBleeder = computeMeanReversionScore(
    makeEval({
      price: 0.6894,
      change24hPct: -12.43,
      metrics: {
        vwap: 0.72879,
        zScore: -0.96,
        fundingRatePct: -0.0819,
        fundingClock: { minsRemaining: 54 },
        spotCvdSlope: -7.7,
        perpCvdSlope: 9,
        volumeProfile: { inAirPocket: false },
        structure: { recentSwingHigh: 0.80, upperWickAbsorption: false, sfpHigh: false, chochBearish: false, bosBearish: false }
      }
    })
  );
  assert.equal(btwBleeder.stage, 'CALM');
  assert.ok(btwBleeder.score <= 20, `BTW bleeder must cap <=20, got ${btwBleeder.score}`);

  // 6. Active Squeeze Guard suppresses score when ripping +6% in latest 15m candle
  const sqz = computeMeanReversionScore(
    makeEval({
      price: 1.12,
      change24hPct: 30,
      metrics: {
        vwap: 0.98,
        fundingRatePct: -0.25,
        fundingVelocityPct: 0.02,
        spotCvdSlope: 15,
        perpCvdSlope: 20,
        volumeProfile: { inAirPocket: false },
        structure: { recentSwingHigh: 1.15, upperWickAbsorption: false, sfpHigh: false, chochBearish: false, bosBearish: false }
      }
    }),
    { ret15Pct: 7.5, closePosPct: 90 }
  );
  assert.equal(sqz.stage, 'SQUEEZE_ACTIVE');
  assert.equal(sqz.squeezeVeto, true);
  assert.ok(sqz.score <= 35);
});

test('applyMeanReversionHysteresis requires 2 bars to enter and 10pt drop to exit', () => {
  const map = new Map();
  // First 45 -> stays CALM (streak=1)
  const r1 = applyMeanReversionHysteresis('BTCUSDT', { score: 45, stage: 'WATCH', label: 'Watch', color: 'amber', squeezeVeto: false }, map);
  assert.equal(r1.stage, 'CALM');
  // Second 45 -> enters WATCH (streak=2)
  const r2 = applyMeanReversionHysteresis('BTCUSDT', { score: 45, stage: 'WATCH', label: 'Watch', color: 'amber', squeezeVeto: false }, map);
  assert.equal(r2.stage, 'WATCH');
  // Slight dip to 34 (still >= 30) -> stays WATCH via hysteresis!
  const r3 = applyMeanReversionHysteresis('BTCUSDT', { score: 34, stage: 'CALM', label: 'Calm', color: 'slate', squeezeVeto: false }, map);
  assert.equal(r3.stage, 'WATCH');
  assert.equal(r3.persisted, true);
  // Drop below 30 -> exits cleanly to CALM
  const r4 = applyMeanReversionHysteresis('BTCUSDT', { score: 25, stage: 'CALM', label: 'Calm', color: 'slate', squeezeVeto: false }, map);
  assert.equal(r4.stage, 'CALM');
});
