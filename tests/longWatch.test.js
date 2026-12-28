import test from 'node:test';
import assert from 'node:assert/strict';
import {
  recordAndCompute2mDelta,
  computeDormancyAndVolumeSurge,
  evaluateLongWatch
} from '../src/engine/longWatch.js';

function makeCandles(count, { base = 100, rangePct = 4, vol = 1000, lastBars = [] } = {}) {
  const out = [];
  const t0 = 1_700_000_000_000;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 5) * (rangePct / 4);
    const close = base * (1 + wave / 100);
    const open = close * 0.998;
    const high = Math.max(open, close) * (1 + rangePct / 400);
    const low = Math.min(open, close) * (1 - rangePct / 400);
    out.push({ time: t0 + i * 900_000, open, high, low, close, volume: vol });
  }
  for (const lb of lastBars) {
    out.push({ time: t0 + out.length * 900_000, ...lb });
  }
  return out;
}

test('recordAndCompute2mDelta stays honest while warming up and catches +5% 2m spikes', () => {
  const map = new Map();
  const t0 = 1_700_000_000_000;
  const r0 = recordAndCompute2mDelta(map, 'binance:SOLUSDT', 100, t0);
  assert.equal(r0.hasWindow, false);
  assert.equal(r0.ret2mPct, null);

  // Only 30s elapsed -> still warming up
  const r1 = recordAndCompute2mDelta(map, 'binance:SOLUSDT', 103, t0 + 30_000);
  assert.equal(r1.hasWindow, false);

  // 120s elapsed -> +5.4% spike
  const r2 = recordAndCompute2mDelta(map, 'binance:SOLUSDT', 105.4, t0 + 120_000);
  assert.equal(r2.hasWindow, true);
  assert.equal(r2.ret2mPct, 5.4);
  assert.equal(r2.windowSec, 120);

  // Pruning old entries beyond 5 minutes (450s - 120s = 330s > 300s)
  const r3 = recordAndCompute2mDelta(map, 'binance:SOLUSDT', 106, t0 + 450_000);
  assert.equal(r3.hasWindow, false);
  assert.equal(r3.samples, 1);
});

test('computeDormancyAndVolumeSurge identifies dead 24h range waking up on volume surge', () => {
  const candles = makeCandles(96, {
    base: 1.0,
    rangePct: 5,
    vol: 1000,
    lastBars: [
      { open: 1.0, high: 1.04, low: 0.999, close: 1.035, volume: 6200 }, // closed bar: +3.5%, 6.2x vol
      { open: 1.035, high: 1.045, low: 1.03, close: 1.042, volume: 2500 } // active bar
    ]
  });
  const d = computeDormancyAndVolumeSurge(candles);
  assert.equal(d.windowHours, 24);
  assert.equal(d.isDormant24h, true);
  assert.equal(d.isQuiet24h, true);
  assert.ok(d.volSurgeRatio >= 6.0);
  assert.equal(d.volumeWakeup, true);
});

test('evaluateLongWatch prioritizes STRONG_LONG_SURGE > SURGE_15M_RAW > WATCH_2M > VOLUME_WAKEUP > QUIET', () => {
  const deadCandles = makeCandles(96, {
    base: 1.0,
    rangePct: 6,
    vol: 1000,
    lastBars: [
      { open: 1.0, high: 1.03, low: 0.999, close: 1.028, volume: 4800 },
      { open: 1.028, high: 1.032, low: 1.025, close: 1.03, volume: 1500 }
    ]
  });

  // 1. VOLUME_WAKEUP
  const w1 = evaluateLongWatch({ snapshot: { candles: deadCandles }, squeezeSurge15m: { enter: false, score: 0 } });
  assert.equal(w1.stage, 'VOLUME_WAKEUP');
  assert.equal(w1.isActive, true);

  // 2. WATCH_2M beats VOLUME_WAKEUP
  const w2 = evaluateLongWatch({
    snapshot: { candles: deadCandles },
    squeezeSurge15m: { enter: false, score: 0 },
    twoMin: { hasWindow: true, ret2mPct: 5.6, windowSec: 118, samples: 6 }
  });
  assert.equal(w2.stage, 'WATCH_2M');

  // 3. SURGE_15M_RAW beats WATCH_2M
  const surgeCandles = makeCandles(96, {
    base: 1.0,
    rangePct: 6,
    vol: 1000,
    lastBars: [
      { open: 1.0, high: 1.09, low: 0.998, close: 1.085, volume: 7000 },
      { open: 1.085, high: 1.092, low: 1.08, close: 1.088, volume: 2000 }
    ]
  });
  const w3 = evaluateLongWatch({
    snapshot: { candles: surgeCandles },
    squeezeSurge15m: { enter: false, score: 52, vetoes: [] },
    twoMin: { hasWindow: true, ret2mPct: 5.6, windowSec: 118, samples: 6 }
  });
  assert.equal(w3.stage, 'SURGE_15M_RAW');

  // 4. STRONG_LONG_SURGE beats everything
  const w4 = evaluateLongWatch({
    snapshot: { candles: surgeCandles },
    squeezeSurge15m: {
      enter: true,
      tier75: true,
      score: 77,
      ret15Pct: 8.5,
      entry: 1.088,
      stopLoss: 1.0336,
      tp1: 1.175,
      tp2: 1.2838,
      reasons: ['Negative funding'],
      vetoes: []
    },
    twoMin: { hasWindow: true, ret2mPct: 5.6, windowSec: 118, samples: 6 }
  });
  assert.equal(w4.stage, 'STRONG_LONG_SURGE');
  assert.equal(w4.label, 'Surge 75+');
  assert.equal(w4.tradePlan.stopLoss, 1.0336);

  // 5. QUIET on flat boring token
  const flatCandles = makeCandles(96, { base: 1.0, rangePct: 5, vol: 1000 });
  const w5 = evaluateLongWatch({ snapshot: { candles: flatCandles }, squeezeSurge15m: { enter: false, score: 0 } });
  assert.equal(w5.stage, 'QUIET');
  assert.equal(w5.isActive, false);
});
