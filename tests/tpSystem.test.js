import test from 'node:test';
import assert from 'node:assert/strict';
import { createTpState, evaluateTpBar, getTpStatus, simulateTpTrade } from '../src/engine/tpSystem.js';

const MIN = 60_000;

function bar(tMin, open, high, low, close) {
  return { ts: tMin * MIN, open, high, low, close };
}

test('FLAT_TP triggers on sideways profitable range after flatWindowMin', () => {
  let state = createTpState({
    side: 'SHORT',
    entryPrice: 100,
    slPrice: 110,
    tp1Price: 92,
    tp2Price: 82,
    entryTs: 0,
    options: {
      flatEnabled: true,
      flatWindowMin: 10,
      flatBandPct: 2.0,
      flatMinElapsedMin: 5,
      flatMinProfitPct: 1.0,
      maxHoldMin: 120
    }
  });

  // Drift down to 97 (+3% profit) and move sideways between 96.5 and 97.5 (range ~1.03%)
  let events = [];
  for (let m = 0; m <= 9; m++) {
    const res = evaluateTpBar(state, bar(m, 97, 97.5, 96.5, 97));
    state = res.state;
    events.push(...res.events);
  }
  // At minute 9, span is 9m < 10m -> should NOT fire yet
  assert.equal(events.length, 0);
  assert.equal(state.closed, false);

  // At minute 10, span is 10m >= 10m, range ~1.03% <= 2.0%, profit +3% >= 1% -> FLAT_TP!
  const res10 = evaluateTpBar(state, bar(10, 97, 97.4, 96.6, 97));
  assert.equal(res10.closed, true);
  assert.equal(res10.events.length, 1);
  assert.equal(res10.events[0].reason, 'FLAT_TP');
  assert.equal(res10.events[0].closeFrac, 1.0);
});

test('FLAT_TP respects flatMinProfitPct guard when sideways at a loss', () => {
  let state = createTpState({
    side: 'SHORT',
    entryPrice: 100,
    slPrice: 110,
    tp1Price: 92,
    tp2Price: 82,
    entryTs: 0,
    options: {
      flatEnabled: true,
      flatWindowMin: 5,
      flatBandPct: 1.5,
      flatMinElapsedMin: 0,
      flatMinProfitPct: 1.0
    }
  });

  for (let m = 0; m <= 10; m++) {
    const res = evaluateTpBar(state, bar(m, 101, 101.2, 100.8, 101));
    state = res.state;
  }
  assert.equal(state.closed, false);
});

test('NEAR_TP_BOUNCE arms near TP1 and closes when price bounces X%', () => {
  let state = createTpState({
    side: 'SHORT',
    entryPrice: 100,
    slPrice: 110,
    tp1Price: 92, // 8% TP1
    tp2Price: 82,
    entryTs: 0,
    options: {
      nearTpEnabled: true,
      nearTp1Frac: 0.80, // arms at 6.4% gain -> price <= 93.6
      bouncePct: 2.0,
      nearTpAction: 'CLOSE_ALL'
    }
  });

  // Drops to 93.0 (+7.0% gain, arms nearTp1) and closes at 93.5 (bounce ~0.54% < 2%)
  let res = evaluateTpBar(state, bar(1, 99, 99.5, 93.0, 93.5));
  state = res.state;
  assert.equal(res.closed, false);
  assert.equal(getTpStatus(state).nearTpArmed, true);

  // Next bar bounces to close at 95.0 ((95 - 93) / 93 = 2.15% >= 2.0%) -> NEAR_TP_BOUNCE!
  res = evaluateTpBar(state, bar(2, 93.5, 95.2, 93.4, 95.0));
  assert.equal(res.closed, true);
  assert.equal(res.events[0].reason, 'NEAR_TP_BOUNCE');
  assert.equal(res.events[0].meta.target, 'TP1');
});

test('NEAR_TP_BOUNCE TRIGGER_TP1 locks half and moves SL to breakeven', () => {
  let state = createTpState({
    side: 'LONG',
    entryPrice: 100,
    slPrice: 92,
    tp1Price: 108, // 8% TP1
    tp2Price: 118,
    entryTs: 0,
    options: {
      nearTpEnabled: true,
      nearTp1Frac: 0.80, // arms at >= 106.4
      bouncePct: 2.0,
      nearTpAction: 'TRIGGER_TP1'
    }
  });

  // Surges to 107.0 (arms), pulls back to 104.5 ((107-104.5)/107 = 2.34% >= 2%)
  const res = evaluateTpBar(state, bar(1, 100, 107.0, 100, 104.5));
  assert.equal(res.closed, false);
  assert.equal(res.events.length, 1);
  assert.equal(res.events[0].reason, 'NEAR_TP_BOUNCE');
  assert.equal(res.events[0].closeFrac, 0.5);
  assert.equal(res.state.tp1Done, true);
  assert.equal(res.state.slPrice, 100);
  assert.equal(res.state.remaining, 0.5);
});

test('simulateTpTrade handles TP1 + TP2 baseline cleanly', () => {
  const bars = [
    [0, 100, 101, 91, 92, 10],   // hits TP1 (-8%) on short
    [MIN, 92, 93, 81, 82, 10]    // hits TP2 (-18%) on short
  ];
  const out = simulateTpTrade({
    bars1m: bars,
    startIdx: 0,
    side: 'SHORT',
    slPrice: 110,
    tp1Pct: 8,
    tp2Pct: 18,
    friction: { feeRt: 0.10, entrySlip: 0, stopSlip: 0 }
  });
  assert.equal(out.exitReason, 'TP2');
  assert.ok(Math.abs(out.net - (0.5 * 8 + 0.5 * 18 - 0.10)) < 1e-6);
});

test('FLAT_TP respects flatRequireNoNewBestMin and flatAtrMult', () => {
  let state = createTpState({
    side: 'SHORT',
    entryPrice: 100,
    slPrice: 110,
    tp1Price: 92,
    tp2Price: 82,
    entryTs: 0,
    atrPct: 1.5,
    options: {
      flatEnabled: true,
      flatWindowMin: 5,
      flatAtrMult: 1.0, // band = 1.5%
      flatMinElapsedMin: 0,
      flatMinProfitPct: 1.0,
      flatRequireNoNewBestMin: 4
    }
  });
  // Bars 0..4 make a tiny new low at m=3 -> sinceNewBest at m=5 is 2m < 4m -> must NOT exit
  const seq = [
    bar(0, 97, 97.4, 96.6, 97),
    bar(1, 97, 97.4, 96.6, 97),
    bar(2, 97, 97.4, 96.6, 97),
    bar(3, 97, 97.4, 96.5, 97), // new best low at m=3
    bar(4, 97, 97.4, 96.6, 97),
    bar(5, 97, 97.4, 96.6, 97),
    bar(6, 97, 97.4, 96.6, 97)
  ];
  for (let i = 0; i <= 6; i++) {
    const res = evaluateTpBar(state, seq[i]);
    state = res.state;
    assert.equal(res.closed, false, `should stay open at m=${i}`);
  }
  // At m=7, sinceNewBest = 4m >= 4m and range ~0.93% <= 1.5% -> FLAT_TP!
  const res7 = evaluateTpBar(state, bar(7, 97, 97.4, 96.6, 97));
  assert.equal(res7.closed, true);
  assert.equal(res7.events[0].reason, 'FLAT_TP');
});

test('NEAR_TP_BOUNCE respects nearTpConfirmBars to filter 1m spikes', () => {
  let state = createTpState({
    side: 'SHORT',
    entryPrice: 100,
    slPrice: 110,
    tp1Price: 92,
    tp2Price: 82,
    entryTs: 0,
    options: {
      nearTpEnabled: true,
      nearTp1Frac: 0.80,
      bouncePct: 2.0,
      nearTpConfirmBars: 3
    }
  });
  // Arms at 93.0, bounces 1 bar to 95.0 (streak 1/3), dips back to 94.0 (reset), then 3 bars >= 95.0
  let r = evaluateTpBar(state, bar(1, 99, 99, 93.0, 95.0)); state = r.state; assert.equal(r.closed, false);
  r = evaluateTpBar(state, bar(2, 95, 95, 93.8, 94.0)); state = r.state; assert.equal(r.closed, false);
  r = evaluateTpBar(state, bar(3, 94, 95.2, 94, 95.0)); state = r.state; assert.equal(r.closed, false);
  r = evaluateTpBar(state, bar(4, 95, 95.2, 94.8, 95.1)); state = r.state; assert.equal(r.closed, false);
  r = evaluateTpBar(state, bar(5, 95.1, 95.3, 94.9, 95.0));
  assert.equal(r.closed, true);
  assert.equal(r.events[0].reason, 'NEAR_TP_BOUNCE');
  assert.equal(r.events[0].meta.confirmBars, 3);
});

test('Profit-scaled patience switches to shorter window once pnl >= flatFastProfitPct', () => {
  let state = createTpState({
    side: 'SHORT',
    entryPrice: 100,
    slPrice: 110,
    tp1Price: 90,
    tp2Price: 80,
    entryTs: 0,
    options: {
      flatEnabled: true,
      flatWindowMin: 20,
      flatFastProfitPct: 5.0,
      flatFastWindowMin: 5,
      flatBandPct: 2.0,
      flatMinElapsedMin: 0,
      flatMinProfitPct: 1.0
    }
  });
  for (let m = 0; m <= 4; m++) {
    const res = evaluateTpBar(state, bar(m, 94, 94.4, 93.6, 94)); // +6% profit >= 5%
    state = res.state;
    assert.equal(res.closed, false);
  }
  const res5 = evaluateTpBar(state, bar(5, 94, 94.4, 93.6, 94));
  assert.equal(res5.closed, true);
  assert.equal(res5.events[0].reason, 'FLAT_TP');
  assert.equal(res5.events[0].meta.windowMin, 5);
});
