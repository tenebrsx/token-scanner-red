import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMeanReversionV3 } from '../src/engine/meanReversionV3.js';

function bar(t, o, h, l, c, v = 1000) {
  return { time: t, open: o, high: h, low: l, close: c, volume: v };
}

// Golden Fixture 1: BIGTIMEUSDT — 2 days flat at 0.0040, +45% impulse to 0.0058,
// tight high-base bull flag holding above VWAP (0.00535) with higher lows & -0.51% funding pre-settle
function makeBigtimeFlagCandles() {
  const out = [];
  const t0 = 1_700_000_000_000;
  // 200 flat bars around 0.0040
  for (let i = 0; i < 200; i++) {
    const p = 0.0040 + Math.sin(i / 8) * 0.00004;
    out.push(bar(t0 + i * 900_000, p, p * 1.005, p * 0.995, p, 800));
  }
  // 10 impulse bars ripping 0.0040 -> 0.00585
  for (let i = 0; i < 10; i++) {
    const o = 0.0040 + (i / 10) * 0.0017;
    const c = 0.0040 + ((i + 1) / 10) * 0.0017;
    const h = i === 9 ? 0.00585 : c * 1.01;
    out.push(bar(t0 + (200 + i) * 900_000, o, h, o * 0.995, c, 8000));
  }
  // 8 tight high-base bull flag bars holding 0.00545..0.00560 with higher lows
  const lows = [0.00540, 0.00541, 0.00543, 0.00545, 0.00546, 0.00548, 0.00549, 0.00550];
  for (let i = 0; i < lows.length; i++) {
    const l = lows[i];
    out.push(bar(t0 + (210 + i) * 900_000, l + 0.00004, l + 0.00010, l, l + 0.00006, 2500));
  }
  return out;
}

// Golden Fixture 2: BTWUSDT — 2-day straight downtrend from 1.05 -> 0.689, below VWAP (-0.96σ)
function makeBtwBleederCandles() {
  const out = [];
  const t0 = 1_700_000_000_000;
  for (let i = 0; i < 220; i++) {
    const o = 1.05 - (i / 220) * 0.36;
    const c = Math.max(0.68, o - 0.0016);
    out.push(bar(t0 + i * 900_000, o, o * 1.006, c * 0.994, c, 2000));
  }
  return out;
}

// Golden Fixture 3: True blow-off top that stretches >+3σ above macro VWAP, forms a 4-bar base,
// then breaks cleanly BELOW its post-peak flag floor on a red negative-delta bar with flat OI
function makeBlowOffCrackCandles({ reclaim = false } = {}) {
  const out = [];
  const t0 = 1_700_000_000_000;
  for (let i = 0; i < 200; i++) {
    const p = 1.0 + Math.sin(i / 10) * 0.01;
    out.push(bar(t0 + i * 900_000, p, p * 1.005, p * 0.995, p, 1000));
  }
  // Sharp pump 1.0 -> 1.42
  for (let i = 0; i < 8; i++) {
    const o = 1.0 + (i / 8) * 0.38;
    const c = 1.0 + ((i + 1) / 8) * 0.38;
    const h = i === 7 ? 1.44 : c * 1.01;
    out.push(bar(t0 + (200 + i) * 900_000, o, h, o * 0.995, c, 5000));
  }
  // 4 post-peak bars hovering 1.32..1.38 (flag floor = 1.31)
  out.push(bar(t0 + 208 * 900_000, 1.38, 1.40, 1.33, 1.35, 3000));
  out.push(bar(t0 + 209 * 900_000, 1.35, 1.37, 1.32, 1.34, 2500));
  out.push(bar(t0 + 210 * 900_000, 1.34, 1.36, 1.31, 1.33, 2500));
  out.push(bar(t0 + 211 * 900_000, 1.33, 1.35, 1.315, 1.32, 2200));

  if (!reclaim) {
    // Breakdown bar: closes at 1.24 (below flag floor 1.31, lower high 1.33 < 1.44)
    out.push(bar(t0 + 212 * 900_000, 1.32, 1.33, 1.23, 1.24, 4500));
  } else {
    // Reclaims above peak high (1.46 > 1.44) -> invalidated, no longer Cracking!
    out.push(bar(t0 + 212 * 900_000, 1.32, 1.47, 1.31, 1.46, 6500));
  }
  return out;
}

test('Mean Reversion v3 golden fixture: BIGTIMEUSDT bull flag stays HOLDING, never CRACKING', () => {
  const candles = makeBigtimeFlagCandles();
  const res = evaluateMeanReversionV3(
    { candles, price: candles.at(-1).close, fundingRate: -0.0051, oiChangePct: -2.3, spotCvdSlope: -27.7, perpCvdSlope: -8.5 },
    {
      price: candles.at(-1).close,
      metrics: {
        fundingRatePct: -0.5107,
        fundingClock: { minsRemaining: 52 },
        oiChangePct: -2.31,
        spotCvdSlope: -27.7,
        perpCvdSlope: -8.5,
        structure: { chochBearish: false }
      }
    }
  );
  assert.equal(res.stage, 'HOLDING');
  assert.equal(res.archetype, 'HIGH_BASE_FLAG');
  assert.equal(res.tradeableStandalone, false);
  assert.ok(res.contRiskPct >= 60, `Expected high continuation warning, got ${res.contRiskPct}`);
});

test('Mean Reversion v3 golden fixture: BTWUSDT bleeder stays CALM, never CRACKING', () => {
  const candles = makeBtwBleederCandles();
  const res = evaluateMeanReversionV3(
    { candles, price: candles.at(-1).close, fundingRate: -0.000819, oiChangePct: 0.17, spotCvdSlope: -7.7, perpCvdSlope: 9 },
    {
      price: candles.at(-1).close,
      metrics: {
        fundingRatePct: -0.0819,
        fundingClock: { minsRemaining: 54 },
        oiChangePct: 0.17,
        spotCvdSlope: -7.7,
        perpCvdSlope: 9,
        structure: { chochBearish: true }
      }
    }
  );
  assert.equal(res.stage, 'CALM');
  assert.equal(res.archetype, 'BLEEDER');
  assert.equal(res.gates.notBleeder, false);
});

test('Mean Reversion v3 golden fixture: blow-off flag-floor break reaches CRACKING and reclaim invalidates it', () => {
  const crackCandles = makeBlowOffCrackCandles({ reclaim: false });
  const crack = evaluateMeanReversionV3(
    { candles: crackCandles, price: crackCandles.at(-1).close, fundingRate: -0.0006, oiChangePct: -1.5, spotCvdSlope: -12, perpCvdSlope: -8 },
    {
      price: crackCandles.at(-1).close,
      metrics: {
        fundingRatePct: -0.06,
        fundingClock: { minsRemaining: 300 },
        oiChangePct: -1.5,
        spotCvdSlope: -12,
        perpCvdSlope: -8,
        structure: { chochBearish: false }
      }
    },
    { barDelta: -2000 }
  );
  assert.equal(crack.stage, 'CRACKING');
  assert.equal(crack.reason, 'FLOOR_BREAK');
  assert.ok(crack.invalidationPrice > crackCandles.at(-1).close);
  assert.ok(crack.hitRate24hVwapPct >= 30);

  // Reclaim invalidates CRACKING cleanly
  const reclaimCandles = makeBlowOffCrackCandles({ reclaim: true });
  const inv = evaluateMeanReversionV3(
    { candles: reclaimCandles, price: reclaimCandles.at(-1).close, fundingRate: -0.0006, oiChangePct: 4.0, spotCvdSlope: 18, perpCvdSlope: 22 },
    {
      price: reclaimCandles.at(-1).close,
      metrics: {
        fundingRatePct: -0.06,
        fundingClock: { minsRemaining: 300 },
        oiChangePct: 4.0,
        spotCvdSlope: 18,
        perpCvdSlope: 22,
        structure: { chochBearish: false }
      }
    },
    { barDelta: 4000 }
  );
  assert.notEqual(inv.stage, 'CRACKING');
});
