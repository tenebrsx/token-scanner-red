import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scoreVolumeSurgeRatio,
  scoreVolatilityRegime,
  computeKrutonsMetrics
} from '../src/engine/krutonsMetrics.js';

function makeHourly(count, { base = 100, stepPct = 0.0, rangePct = 2.0, vol = 1000, lastVol = null, prevVol = null } = {}) {
  const out = [];
  const t0 = 1_700_000_000_000;
  let p = base;
  for (let i = 0; i < count; i++) {
    const o = p;
    const c = o * (1 + stepPct / 100);
    const h = Math.max(o, c) * (1 + rangePct / 200);
    const l = Math.min(o, c) * (1 - rangePct / 200);
    let v = vol;
    if (i === count - 1 && lastVol !== null) v = lastVol;
    if (i === count - 2 && prevVol !== null) v = prevVol;
    out.push({ time: t0 + i * 3_600_000, open: o, high: h, low: l, close: c, volume: v });
    p = c;
  }
  return out;
}

test('scoreVolumeSurgeRatio matches Krutons log2 curve and bounds', () => {
  assert.equal(scoreVolumeSurgeRatio(0.1), 5);
  assert.equal(scoreVolumeSurgeRatio(0.5), 19);
  assert.equal(scoreVolumeSurgeRatio(1.0), 38);
  assert.equal(scoreVolumeSurgeRatio(2.0), 76);
  assert.equal(scoreVolumeSurgeRatio(3.5), 100);
});

test('scoreVolatilityRegime peaks at 1.9% ATR and is continuous at 0.7% and 3.5%', () => {
  assert.equal(scoreVolatilityRegime(1.9), 96);
  assert.ok(Math.abs(scoreVolatilityRegime(0.699) - scoreVolatilityRegime(0.7)) < 0.2);
  assert.ok(Math.abs(scoreVolatilityRegime(3.5) - scoreVolatilityRegime(3.501)) < 0.2);
  assert.equal(scoreVolatilityRegime(12), 20);
});

test('computeKrutonsMetrics computes 0.9x carry, separates OB-MR vs OS-MR, and flags shortObReady', () => {
  // Strong rally + high volume + negative funding -> high overboughtMR, low oversoldMR, shortObReady true!
  const upBars = makeHourly(40, { base: 1.0, stepPct: 1.2, rangePct: 1.8, vol: 1000, prevVol: 2600, lastVol: 300 });
  const m = computeKrutonsMetrics(upBars, {
    isHourly: true,
    fundingRate: -0.0004,
    quoteVolume24h: 30_000_000,
    spotCvdSlope: 18,
    perpCvdSlope: 12
  });
  assert.equal(m.ready, true);
  assert.equal(m.hasFullEma200, false);
  // Anti-reset carry: max(300, 2600 * 0.9 = 2340) / avgVol20 (~1080) ~= 2.17x -> score > 76!
  assert.ok(m.volRatio >= 2.0, `Expected carry volRatio >= 2.0, got ${m.volRatio}`);
  assert.ok(m.volScore >= 70);
  assert.equal(m.volDirection, 'BUY_LED');
  assert.ok(m.overboughtMR >= 70, `Expected high OB-MR, got ${m.overboughtMR}`);
  assert.equal(m.oversoldMR, 0);
  assert.equal(m.flags.shortObReady, true);
  assert.equal(m.flags.sweetSpotAtr, true);

  // Oversold capitulation dump -> high oversoldMR, zero overboughtMR
  const dnBars = makeHourly(40, { base: 1.0, stepPct: -1.0, rangePct: 1.8, vol: 1000 });
  const lastDn = dnBars.at(-1);
  lastDn.close = lastDn.open * 0.92;
  lastDn.low = lastDn.close * 0.99;
  const md = computeKrutonsMetrics(dnBars, {
    isHourly: true,
    fundingRate: 0.0001,
    spotCvdSlope: -15,
    perpCvdSlope: -10
  });
  assert.ok(md.oversoldMR >= 70);
  assert.equal(md.overboughtMR, 0);
  assert.equal(md.volDirection, 'SELL_LED');
  assert.equal(md.flags.shortObReady, false);
});
