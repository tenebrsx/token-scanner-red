import test from 'node:test';
import assert from 'node:assert/strict';
import { createSlState, evaluateSlBar, simulateTpSlTrade } from '../src/engine/slSystem.js';

const MIN = 60_000;
function bar(m, open, high, low, close, volume = 100) {
  return { ts: m * MIN, open, high, low, close, volume };
}

test('VWAP_RECLAIM_SL exits after consecutive closes above trade VWAP while red', () => {
  let state = createSlState({
    side: 'SHORT',
    entryPrice: 100,
    slPrice: 112,
    entryTs: 0,
    options: {
      vwapEnabled: true,
      vwapMinElapsedMin: 2,
      vwapBufferPct: 0.2,
      vwapConfirmBars: 3,
      vwapMaxPnlPct: 0
    }
  });
  // Initial heavy volume around 100 anchors VWAP near 100
  let res = evaluateSlBar(state, bar(0, 100, 100.5, 99.5, 100, 1000));
  state = res.state; assert.equal(res.exitEvent, null);
  res = evaluateSlBar(state, bar(1, 100, 100.5, 99.5, 100, 1000));
  state = res.state; assert.equal(res.exitEvent, null);
  // 3 bars closing at 101.5 (above VWAP + 0.2%, red -1.5%)
  res = evaluateSlBar(state, bar(2, 100.5, 101.6, 100.5, 101.5, 50));
  state = res.state; assert.equal(res.exitEvent, null);
  res = evaluateSlBar(state, bar(3, 101.5, 101.6, 101.2, 101.5, 50));
  state = res.state; assert.equal(res.exitEvent, null);
  res = evaluateSlBar(state, bar(4, 101.5, 101.7, 101.3, 101.5, 50));
  assert.ok(res.exitEvent);
  assert.equal(res.exitEvent.reason, 'VWAP_RECLAIM_SL');
});

test('TIME_DECAY_SL cuts stagnant red duds that never hit MFE threshold', () => {
  let state = createSlState({
    side: 'SHORT',
    entryPrice: 100,
    slPrice: 112,
    entryTs: 0,
    options: { decayEnabled: true, decayWindowMin: 10, decayMaxMfePct: 2.0, decayMaxPnlPct: -1.0 }
  });
  for (let m = 0; m < 10; m++) {
    const res = evaluateSlBar(state, bar(m, 101.5, 102, 99, 101.5));
    state = res.state;
    assert.equal(res.exitEvent, null);
  }
  const res10 = evaluateSlBar(state, bar(10, 101.5, 102, 99, 101.5));
  assert.ok(res10.exitEvent);
  assert.equal(res10.exitEvent.reason, 'TIME_DECAY_SL');
});

test('STEP_TRAIL_SL ratchets SL tighter on MFE milestones and never loosens', () => {
  let state = createSlState({
    side: 'SHORT',
    entryPrice: 100,
    slPrice: 112,
    entryTs: 0,
    options: {
      stepTrailEnabled: true,
      stepTrailLevels: [{ mfePct: 5, slPnlPct: -3 }, { mfePct: 7, slPnlPct: 0 }]
    }
  });
  // Hits 94.5 (+5.5% MFE) -> SL ratchets from 112 to 103 (-3% loss cap)
  let res = evaluateSlBar(state, bar(1, 100, 100, 94.5, 95));
  state = res.state;
  assert.ok(Math.abs(res.slPrice - 103) < 1e-6);
  // Hits 92.5 (+7.5% MFE) -> SL ratchets to 100 (BE)
  res = evaluateSlBar(state, bar(2, 95, 95, 92.5, 93));
  assert.ok(Math.abs(res.slPrice - 100) < 1e-6);
});

test('FLAT_LOSS_SL exits underwater sideways chop after window', () => {
  let state = createSlState({
    side: 'SHORT',
    entryPrice: 100,
    slPrice: 112,
    entryTs: 0,
    options: {
      flatLossEnabled: true,
      flatLossWindowMin: 5,
      flatLossBandPct: 1.5,
      flatLossMinElapsedMin: 5,
      flatLossMaxPnlPct: -1.5
    }
  });
  for (let m = 0; m < 5; m++) {
    const r = evaluateSlBar(state, bar(m, 103, 103.3, 102.7, 103));
    state = r.state;
    assert.equal(r.exitEvent, null);
  }
  const r5 = evaluateSlBar(state, bar(5, 103, 103.3, 102.7, 103));
  assert.ok(r5.exitEvent);
  assert.equal(r5.exitEvent.reason, 'FLAT_LOSS_SL');
});

test('simulateTpSlTrade composes TP + SL step-trail cleanly', () => {
  const bars = [
    [0, 100, 100.5, 94.5, 95, 100],      // +5.5% MFE -> step trail tightens SL to 103
    [MIN, 95, 103.5, 95, 103.2, 100]     // bounces to 103.5 -> stopped at 103 instead of 112!
  ];
  const out = simulateTpSlTrade({
    bars1m: bars,
    startIdx: 0,
    side: 'SHORT',
    slPrice: 112,
    tp1Pct: 8,
    tp2Pct: 18,
    friction: { feeRt: 0.10, entrySlip: 0, stopSlip: 0 },
    slOptions: { stepTrailEnabled: true, stepTrailLevels: [{ mfePct: 5, slPnlPct: -3 }] }
  });
  assert.equal(out.exitReason, 'SL');
  assert.ok(Math.abs(out.net - (-3.10)) < 1e-6);
});

test('TIME_DECAY_PARTIAL closes 50% once and exits remainder at TP1', () => {
  const bars = [];
  bars.push([0, 100, 100.5, 99.5, 102, 100]); // entry=100, closes at 102 (-2% red)
  for (let m = 1; m < 10; m++) bars.push([m * MIN, 102, 102.5, 99.5, 102, 100]); // max MFE +0.5% < 2%, red -2%
  bars.push([10 * MIN, 102, 102.2, 99.5, 102, 100]); // triggers 50% partial decay at m=10
  bars.push([11 * MIN, 102, 102, 91, 92, 100]);       // hits TP1 (-8%) closing remaining 50%
  const out = simulateTpSlTrade({
    bars1m: bars,
    startIdx: 0,
    side: 'SHORT',
    slPrice: 112,
    tp1Pct: 8,
    tp2Pct: 18,
    friction: { feeRt: 0.10, entrySlip: 0, stopSlip: 0 },
    slOptions: { decayEnabled: true, decayWindowMin: 10, decayMaxMfePct: 2.0, decayMaxPnlPct: -1.0, decayPartialFrac: 0.5 }
  });
  assert.equal(out.fills[0].reason, 'TIME_DECAY_PARTIAL');
  assert.equal(out.fills[0].closeFrac, 0.5);
  assert.equal(out.exitReason, 'TP1');
  assert.equal(out.fills[1].closeFrac, 0.5);
});

test('VOL_PUSH_SL cuts early on high-volume adverse push', () => {
  let state = createSlState({
    side: 'SHORT',
    entryPrice: 100,
    slPrice: 112,
    entryTs: 0,
    baseAvgVol: 100,
    options: { volPushEnabled: true, volPushMinElapsedMin: 2, volPushMaxElapsedMin: 60, volPushLossPct: 4.0, volPushMult: 2.0 }
  });
  let r = evaluateSlBar(state, bar(1, 100, 105, 100, 105, 250)); state = r.state; assert.equal(r.exitEvent, null);
  r = evaluateSlBar(state, bar(2, 105, 105, 104, 104.5, 250));
  assert.ok(r.exitEvent);
  assert.equal(r.exitEvent.reason, 'VOL_PUSH_SL');
});
