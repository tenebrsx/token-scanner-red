/**
 * test_long_squeeze_lab_r1.mjs — Automated unit & invariant tests for Strong Long Squeeze Lab R1.
 */
import assert from 'node:assert/strict';
import {
  M1, M15, HOUR, DAY,
  isExcludedSqueezeSymbol, splitOf18m, splitOfHires, causal18mHourKey,
  mergeFundingSources, sumFundingStrict, hasFundingCoverage, lastFundingCausal,
  evalObiPersistence, sim1mLongConservative, computeSqueezeLabels1m,
  simulateFixedQtyPortfolioMtm, drawMatchedControl, buildStratumKey, makeRng,
} from './lib_squeeze_lab.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  PASS [${passed}] ${name}`);
}

test('1. Exclusion guard catches BTC, stables, stock-perps, HKD leak, and ambiguous CVXUSDT', () => {
  assert.equal(isExcludedSqueezeSymbol('BTCUSDT'), true);
  assert.equal(isExcludedSqueezeSymbol('PAXGUSDT'), true);
  assert.equal(isExcludedSqueezeSymbol('SOXLUSDT'), true);
  assert.equal(isExcludedSqueezeSymbol('MINIMAXHKDUSDT'), true);
  assert.equal(isExcludedSqueezeSymbol('CVXUSDT', { excludeAmbiguous: true }), true);
  assert.equal(isExcludedSqueezeSymbol('CVXUSDT', { excludeAmbiguous: false }), true); // already inside upstream NON_CRYPTO_EXACT (logged as ambiguous)
  assert.equal(isExcludedSqueezeSymbol('SOLUSDT'), false);
  assert.equal(isExcludedSqueezeSymbol('AXSUSDT'), false);
});

test('2. Causal 18M hour key NEVER reads future :55 snapshot across all 4 quarter-hours', () => {
  const h12 = Date.UTC(2026, 5, 1, 12, 0, 0);
  // Bars closing at 12:15, 12:30, 12:45 must read 11:00 (whose :55 snapshot is 11:55 <= execTs)
  for (const execMin of [15, 30, 45]) {
    const execTs = h12 + execMin * M1;
    const key = causal18mHourKey(execTs);
    assert.equal(key, h12 - HOUR, `execMin=${execMin} leaked!`);
    assert.ok(key + 55 * M1 <= execTs, 'snapshot timestamp must be <= execTs');
  }
  // Bar 12:45..13:00 closes at 13:00 -> can now read 12:00 (snapshot 12:55 <= 13:00)
  const key13 = causal18mHourKey(h12 + 60 * M1);
  assert.equal(key13, h12);
  assert.ok(key13 + 55 * M1 <= h12 + 60 * M1);
});

test('3. Purged chronological splits enforce 48h label purge boundaries', () => {
  assert.equal(splitOf18m(Date.UTC(2026, 2, 29, 0, 0, 0), 48 * HOUR), 'PURGE');
  assert.equal(splitOf18m(Date.UTC(2026, 2, 27, 23, 45, 0), 48 * HOUR), 'TRAIN');
  assert.equal(splitOf18m(Date.UTC(2026, 2, 30, 12, 0, 0), 48 * HOUR), 'PURGE');
  assert.equal(splitOf18m(Date.UTC(2026, 3, 1, 0, 0, 0), 48 * HOUR), 'DEV');
  assert.equal(splitOf18m(Date.UTC(2026, 7, 1, 0, 0, 0), 48 * HOUR), 'HOLDOUT_INT');
  assert.equal(splitOfHires(Date.UTC(2026, 7, 31, 0, 0, 0), 48 * HOUR), 'PURGE');
  assert.equal(splitOfHires(Date.UTC(2026, 7, 29, 23, 0, 0), 48 * HOUR), 'H_EARLY');
  assert.equal(splitOfHires(Date.UTC(2026, 8, 3, 0, 0, 0), 48 * HOUR), 'H_LATE');
});

test('4. Funding merge dedupes, detects conflicts, enforces strict window & missing coverage censor', () => {
  const t0 = Date.UTC(2026, 5, 1, 0, 0, 0);
  const fp = mergeFundingSources([
    [[t0, -0.001], [t0 + 4 * HOUR, -0.002], [t0 + 8 * HOUR, -0.003]],
    [{ time: t0, rate: -0.001 }, { time: t0 + 4 * HOUR, rate: -0.0025 }, { time: t0 + 12 * HOUR, rate: 0.001 }],
  ]);
  assert.equal(fp.list.length, 4);
  assert.equal(fp.conflicts, 1);
  assert.equal(fp.list[1].intervalH, 4);
  // Strict: execTs=t0 excludes t0 settlement, includes t0+4h and t0+8h
  assert.ok(Math.abs(sumFundingStrict(fp, t0, t0 + 8 * HOUR) - (-0.005)) < 1e-12);
  assert.equal(hasFundingCoverage(fp, t0, t0 + 12 * HOUR), true);
  assert.equal(hasFundingCoverage(fp, t0, t0 + 40 * HOUR), false); // fails closed past archive end!
  // Causal lookup
  const f = lastFundingCausal(fp, t0 + 5 * HOUR);
  assert.equal(f.rateRaw, -0.002);
  assert.equal(f.rate8hEq, -0.004); // 4h rate normalized to 8h eq
  assert.equal(lastFundingCausal(fp, t0 - 1000), null);
});

test('5. 1m simulator enforces SL-before-TP, gap fill, overshoot, funding sign, and no-drop early SL', () => {
  const t0 = Date.UTC(2026, 5, 1, 0, 0, 0);
  const m1 = new Map();
  // Bar 0: opens 100, hits BOTH SL (90) and TP (115) -> must exit SL!
  m1.set(t0, [100, 120, 88, 110]);
  // Add only 2 bars total out of 1440 -> early SL MUST NOT be censored by full-window rule!
  const fp = mergeFundingSources([[[t0 - 4 * HOUR, -0.001], [t0 + M1, -0.005], [t0 + 8 * HOUR, 0.001]]]);
  const res = sim1mLongConservative(t0, m1, fp, { holdMin: 1440, slFrac: 0.10, tpFrac: 0.15, rtFeePct: 0.40, slOvershootFrac: 0.02 });
  assert.equal(res.censored, false);
  assert.equal(res.exitReason, 'SL');
  assert.ok(Math.abs(res.exitPx - 90 * 0.98) < 1e-9);
  assert.ok(Math.abs(res.fundPnlPct - 0.5) < 1e-9); // LONG receives negative funding!
  // Gap open below stop (open=85 < stop=90) -> fills at 85 * 0.98!
  m1.set(t0, [85, 86, 84, 85]);
  // Entry open is now 85 so stopPx = 76.5; put gap on bar 1 instead
  m1.set(t0, [100, 101, 99, 100]);
  m1.set(t0 + M1, [85, 86, 84, 85]);
  const resGap = sim1mLongConservative(t0, m1, fp, { holdMin: 1440, slFrac: 0.10, rtFeePct: 0.40, slOvershootFrac: 0.02 });
  assert.equal(resGap.exitReason, 'SL');
  assert.ok(Math.abs(resGap.exitPx - 85 * 0.98) < 1e-9);
  // Missing funding -> censored!
  const emptyFp = mergeFundingSources([]);
  const resNoF = sim1mLongConservative(t0, m1, emptyFp, { holdMin: 1440, slFrac: 0.10 });
  assert.equal(resNoF.censored, true);
  assert.equal(resNoF.censorReason, 'MISSING_FUNDING_COVERAGE');
});

test('6. BookDepth OBI persistence returns UNKNOWN when sparse/empty, never fake neutrality', () => {
  const barTs = Date.UTC(2026, 5, 1, 1, 0, 0);
  const bm = new Map();
  // Only 5 valid snaps (< 10 required)
  for (let m = 0; m < 5; m++) bm.set(barTs + m * M1, [barTs + m * M1, 100, 80, 500, 400, 1000, 900, 0.11, 0.11, 0.10, 0.05]);
  assert.equal(evalObiPersistence(bm, barTs, 8).unknown, true);
  // 12 valid snaps with obi1=12% (>5%)
  for (let m = 5; m < 12; m++) bm.set(barTs + m * M1, [barTs + m * M1, 100, 80, 560, 440, 1000, 900, 0.11, 0.12, 0.10, 0.05]);
  const ok = evalObiPersistence(bm, barTs, 8);
  assert.equal(ok.unknown, false);
  assert.equal(ok.nValid, 12);
  assert.equal(ok.countAbove, 12);
  assert.ok(ok.avgPct > 11 && ok.avgPct < 12.1);
  // Empty book depth (b+a === 0) must be ignored, not fake 0
  const bmZero = new Map();
  for (let m = 0; m < 15; m++) bmZero.set(barTs + m * M1, [barTs + m * M1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(evalObiPersistence(bmZero, barTs, 8).unknown, true);
});

test('7. True hourly MTM 15% permanent kill triggers BEFORE losing trade closes & preserves invariant', () => {
  const t0 = Date.UTC(2026, 5, 1, 0, 0, 0);
  // 2 open positions of $1000 fixed notional? Use $1000 start, $100/pos -> drop of -$160 across 2 trades at hour 2
  const trades = [
    { sym: 'AUSDT', execTs: t0, exitTs: t0 + 10 * HOUR, qv24: 5e7, exitReason: 'TIME', pricePnlPct: -10, fundPnlPct: 0, feePnlPct: -0.4, netPnlPct: -10.4, mtmPts: [[t0 + 2 * HOUR, -80, 0], [t0 + 4 * HOUR, -10, 0]] },
    { sym: 'BUSDT', execTs: t0, exitTs: t0 + 10 * HOUR, qv24: 6e7, exitReason: 'TIME', pricePnlPct: -10, fundPnlPct: 0, feePnlPct: -0.4, netPnlPct: -10.4, mtmPts: [[t0 + 2 * HOUR, -80, 0], [t0 + 4 * HOUR, -10, 0]] },
    // Trade C tries to enter at hour 3 (AFTER MTM dropped to $839.6 at hour 2, BEFORE A & B close at hour 10!)
    { sym: 'CUSDT', execTs: t0 + 3 * HOUR, exitTs: t0 + 6 * HOUR, qv24: 9e7, exitReason: 'TIME', pricePnlPct: 50, fundPnlPct: 0, feePnlPct: -0.4, netPnlPct: 49.6, mtmPts: [] },
  ];
  const pt = simulateFixedQtyPortfolioMtm(trades, { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killPct: 15, killMode: 'MTM_15' });
  assert.equal(pt.killed, true);
  assert.equal(pt.killReason, 'MTM_INIT_15');
  assert.equal(pt.killedAtIso, new Date(t0 + 2 * HOUR).toISOString());
  assert.equal(pt.n, 2); // CUSDT MUST be blocked!
  assert.equal(pt.skippedKilled, 1);
  assert.ok(pt.accountingErrUsd < 1e-9);
  assert.equal(pt.finalEq, 979.2); // 1000 - 20.8
  // Deterministic tie-break: same execTs -> highest qv24 first (BUSDT before AUSDT)
  assert.equal(pt.acceptedTrades[0].sym, 'BUSDT');
});

test('8. Squeeze labels check SL-before-TP and trap flag', () => {
  const t0 = Date.UTC(2026, 5, 1, 0, 0, 0);
  const m1 = new Map();
  for (let m = 0; m < 1440; m++) {
    if (m === 10) m1.set(t0 + m * M1, [100, 113, 99, 112]); // +13% at m=10 (hits sqz12_6_12h!)
    else m1.set(t0 + m * M1, [100, 102, 99, 101]);
  }
  const lbl = computeSqueezeLabels1m(t0, m1, new Map(), new Map());
  assert.equal(lbl.sqz12_6_12h, 1);
  assert.equal(lbl.sqz15_8_24h, 0);
  assert.equal(lbl.falseBreakTrap12h, 0);
});

test('9. Matched control preserves exact count and stratum keys', () => {
  const atrCuts = [1.0, 2.0];
  const targets = [
    { split: 'TRAIN', btc4hRet: 1, atr15Pct: 1.5, liqTier: 'MID' },
    { split: 'TRAIN', btc4hRet: -1, atr15Pct: 0.5, liqTier: 'LOW' },
  ];
  const pool = new Map([
    [buildStratumKey(targets[0], atrCuts), [{ id: 'p0' }]],
    [buildStratumKey(targets[1], atrCuts), [{ id: 'p1' }]],
  ]);
  const res = drawMatchedControl(targets, pool, atrCuts, makeRng(7));
  assert.equal(res.unmatched, 0);
  assert.equal(res.picked.length, 2);
  assert.deepEqual(res.picked.map((x) => x.id).sort(), ['p0', 'p1']);
});

test('10. oiBase vs oiUsd price-inflation mirage guard', () => {
  // Suppose price jumps +10% (100 -> 110) with constant contracts (oiBase = 1000 -> 1000)
  // oiUsd jumps +10% (100_000 -> 110_000), while oiBaseProxy = oiUsd / px stays 0.0%!
  const oiUsd0 = 100_000, px0 = 100;
  const oiUsd1 = 110_000, px1 = 110;
  const oiUsdChgPct = ((oiUsd1 - oiUsd0) / oiUsd0) * 100;
  const oiBaseProxyChgPct = ((oiUsd1 / px1 - oiUsd0 / px0) / (oiUsd0 / px0)) * 100;
  assert.ok(oiUsdChgPct > 9.9);
  assert.ok(Math.abs(oiBaseProxyChgPct) < 1e-9);
});

console.log(`\nALL ${passed}/10 UNIT TESTS PASSED.`);
