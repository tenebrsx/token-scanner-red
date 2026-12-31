/**
 * test_engine_r26_exact.mjs — Hand-computed adversarial unit tests for `engine_r26_exact.mjs`!
 * Proves every R26 QA fix works mathematically BEFORE running any market replay.
 */
import assert from 'node:assert/strict';
import { M1, HOUR, simTradeExact1m, runExact1mPortfolio } from './engine_r26_exact.mjs';

const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);
const near = (a, b, tol = 1e-4, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, want ${b} (±${tol})`);

function makeFlatBars(n, px = 100) {
  return {
    o: new Float64Array(n).fill(px),
    h: new Float64Array(n).fill(px),
    l: new Float64Array(n).fill(px),
    c: new Float64Array(n).fill(px),
    bv: new Float64Array(n).fill(1000),
  };
}

// TEST 1: Partial TP1 halves qtyRem -> subsequent funding accrues on 0.5 * qty0, NOT 1.0 * qty0!
{
  const b = makeFlatBars(120, 100);
  // Bar 2 hits TP1 (+10% -> 110); funding settlement at bar 10 (T0 + 10*M1) rate = +1% (0.01) on mark=100
  b.h[2] = 111; b.c[2] = 105;
  for (let i = 3; i < 120; i++) { b.o[i] = 105; b.h[i] = 105; b.l[i] = 105; b.c[i] = 105; }
  const fund = [[T0 - HOUR, 0], [T0 + 10 * M1, 0.01], [T0 + 120 * M1, 0]];
  const res = simTradeExact1m(b, fund, null, T0, 120, { sym: 'T1', state: 'STRONG_LONG', dir: 'LONG', side: 1, sigIdx: 0 }, {
    maxHoldMin: 30, slFrac: 0.10, tp1Frac: 0.10, useTp1Be: true, feeRt: 0.0, slOver: 0.0, slotNotional: 100,
  });
  assert.equal(res.status, 'FILLED');
  assert.equal(res.tp1Hit, true);
  // Leg1: 0.5 * (110 - 100) = +$5.00; Leg2: 0.5 * (105 - 100) = +$2.50; Funding on 0.5 qty0 (mark=105): -$0.525!
  near(res.fundPct, -0.525, 1e-4, 'TP1 halved funding on mark=105 must be -0.525%, NOT -1.05%');
  near(res.netPct, 6.975, 1e-4, 'TP1 + halved funding net must be +6.975%');
}

// TEST 2: Limit order filled on bar k immediately hits SL on bar k (fixes R25 simLong48 skipped-bar bug!)
{
  const b = makeFlatBars(60, 100);
  // Limit -1% = 99.00, cross <= 98.9505. Bar 3 crashes 100 -> 80! SL 10% = 89.10 -> MUST stop out ON bar 3!
  b.o[3] = 100; b.h[3] = 100; b.l[3] = 80; b.c[3] = 95;
  const resCons = simTradeExact1m(b, [], null, T0, 60, { sym: 'T2', state: 'STRONG_LONG', dir: 'LONG', side: 1, sigIdx: 0 }, {
    pb: 0.01, waitMin: 10, crossBuf: 0.0005, maxHoldMin: 20, slFrac: 0.10, feeRt: 0.0, slOver: 0.02, includeFunding: false, fillBarStopMode: 'CONSERVATIVE',
  });
  assert.equal(resCons.status, 'FILLED');
  assert.equal(resCons.reason, 'FILL_BAR_SL', 'Conservative fill-bar mode MUST catch SL on bar 3');
  near(resCons.exitPx, 89.10 * 0.98, 1e-4, 'SL overshoot applied on fill-bar SL');
  assert.equal(resCons.makerQueueUncertain, true);

  const resOpt = simTradeExact1m(b, [], null, T0, 60, { sym: 'T2', state: 'STRONG_LONG', dir: 'LONG', side: 1, sigIdx: 0 }, {
    pb: 0.01, waitMin: 10, crossBuf: 0.0005, maxHoldMin: 20, slFrac: 0.10, feeRt: 0.0, slOver: 0.02, includeFunding: false, fillBarStopMode: 'OPTIMISTIC_BOUND',
  });
  assert.equal(resOpt.reason, 'TIME', 'Optimistic bound shows why skipping fill bar hides loss');
  assert.ok(resOpt.netPct > resCons.netPct + 10, 'Fill-bar SL exposes >10% hidden loss');
}

// TEST 3: Exact settlement boundary (< exitTs) excludes settlement at exact exit open instant & flags ±15s ambiguity
{
  const b = makeFlatBars(60, 100);
  const fund = [[T0, 0.005], [T0 + 10 * M1, 0.02]]; // entry at T0, exit at T0+10m -> MUST pay T0 (0.5%), MUST NOT pay T0+10m (2%)!
  const res = simTradeExact1m(b, fund, null, T0, 60, { sym: 'T3', state: 'STRONG_LONG', dir: 'LONG', side: 1, sigIdx: 0 }, {
    maxHoldMin: 10, slFrac: 0.10, feeRt: 0.0, includeFunding: true,
  });
  near(res.fundPct, -0.5, 1e-4, 'Must pay entry settlement (0.5%) and exclude exit-instant settlement (2%)');
  assert.equal(res.ambigSettlement, true, 'Must flag ±15s boundary ambiguity');
}

// TEST 4: Missing mark/funding/bar returns CENSORED — zero silent fallback or fake stress!
{
  const b = makeFlatBars(60, 100);
  const resNoFund = simTradeExact1m(b, [], null, T0, 60, { sym: 'T4', state: 'STRONG_LONG', dir: 'LONG', side: 1, sigIdx: 0 }, {
    maxHoldMin: 10, includeFunding: true,
  });
  assert.equal(resNoFund.status, 'CENSORED');
  assert.equal(resNoFund.reason, 'FUNDING_COVERAGE_GAP');

  b.c[5] = NaN;
  const resGap = simTradeExact1m(b, [], null, T0, 60, { sym: 'T4b', state: 'STRONG_LONG', dir: 'LONG', side: 1, sigIdx: 0 }, {
    maxHoldMin: 10, includeFunding: false,
  });
  assert.equal(resGap.status, 'CENSORED');
  assert.equal(resGap.reason, 'MISSING_BAR_IN_HOLD');
}

// TEST 5: Synchronized 1m ADV-wick MTM kill fires EXACTLY on minute 7 (not 30m later!) across 2 simultaneous positions
{
  const b1 = makeFlatBars(60, 100), b2 = makeFlatBars(60, 100);
  // Both drop -16% wick at minute 7, then recover to 100! With 50% slot each, combined ADV DD = -16% -> KILL at min 7!
  b1.l[7] = 84; b2.l[7] = 84;
  const e1 = simTradeExact1m(b1, [], null, T0, 60, { sym: 'A', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { maxHoldMin: 30, slFrac: 0.25, feeRt: 0, includeFunding: false });
  const e2 = simTradeExact1m(b2, [], null, T0, 60, { sym: 'B', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { maxHoldMin: 30, slFrac: 0.25, feeRt: 0, includeFunding: false });
  const pf = runExact1mPortfolio([e1, e2], { startEq: 1000, slotPct: 0.50, maxConc: 2, killDdPct: 15, useAdvWickKill: true });
  assert.equal(pf.killed, true, 'Synchronized 1m ADV wick MUST trigger permanent 15% kill');
  assert.equal(pf.killMode, 'ADV_WICK');
  assert.equal(pf.killTs, new Date(T0 + 7 * M1).toISOString(), 'Kill timestamp must be exact bar 7 of synchronized wick');
  near(pf.maxDdAdvPct, 16, 1e-2, 'Max ADV DD must be 16%');
}

// TEST 6: Pending limit order reserves cash/slot until expiry (blocks 3rd order even before fill!)
{
  const b = makeFlatBars(60, 100);
  const p1 = simTradeExact1m(b, [], null, T0, 60, { sym: 'P1', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { pb: 0.05, waitMin: 20, maxHoldMin: 10, includeFunding: false });
  const p2 = simTradeExact1m(b, [], null, T0, 60, { sym: 'P2', state: 'SL', dir: 'LONG', side: 1, sigIdx: 1 }, { pb: 0.05, waitMin: 20, maxHoldMin: 10, includeFunding: false });
  const p3 = simTradeExact1m(b, [], null, T0, 60, { sym: 'P3', state: 'SL', dir: 'LONG', side: 1, sigIdx: 2 }, { pb: 0.05, waitMin: 20, maxHoldMin: 10, includeFunding: false });
  assert.equal(p1.status, 'UNFILLED');
  const pf = runExact1mPortfolio([p1, p2, p3], { startEq: 1000, slotPct: 0.50, maxConc: 2 });
  assert.equal(pf.accepted, 2, 'Pending limit orders MUST reserve slots/cash');
  assert.equal(pf.skippedCash, 1, '3rd order MUST be skipped while 2 pending orders hold 100% cash reserve');
}

// TEST 7: Exact per-leg exit fee when price doubles (fee scales with exit notional, NOT entry!)
{
  const b = makeFlatBars(60, 100);
  b.o[10] = 200; b.h[10] = 200; b.l[10] = 200; b.c[10] = 200;
  const res = simTradeExact1m(b, [], null, T0, 60, { sym: 'T7', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, {
    maxHoldMin: 10, slFrac: 0.50, feeRt: 0.004, includeFunding: false, slotNotional: 100,
  });
  // Entry fee = 0.20, Exit fee = 0.20 * (200/100) = 0.40 => total fee = 0.60%! Gross = +100% => net = +99.40%
  near(res.feePct, 0.60, 1e-4, 'Exact exit fee scales with exit notional');
  near(res.netPct, 99.40, 1e-4, 'Exact net after scaled exit fee');
}

// TEST 8: Deterministic tie-break (priority desc, then symbol asc — never shuffled!)
{
  const b = makeFlatBars(60, 100);
  const a = { ...simTradeExact1m(b, [], null, T0, 60, { sym: 'ZZZ', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { maxHoldMin: 10, includeFunding: false }), priority: 10 };
  const c = { ...simTradeExact1m(b, [], null, T0, 60, { sym: 'AAA', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { maxHoldMin: 10, includeFunding: false }), priority: 20 };
  const pf = runExact1mPortfolio([a, c], { startEq: 1000, slotPct: 1.0, maxConc: 1 });
  assert.equal(pf.closed[0].sym, 'AAA', 'Higher priority must win same-minute admission');
}

console.log('ALL 8/8 R26 EXACT 1M ENGINE UNIT TESTS PASSED!');
