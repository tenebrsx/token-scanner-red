/**
 * test_short_lab_r2.mjs — Offline Unit & Regression Tests for Short Lab R2
 *
 * Verifies every mathematical, causal, risk, and anti-leak invariant before & after 18M run.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CUTOFF_MS, M1, HOUR,
  assertPreCutoff, isExcludedShortSym, classifySplitR2, closedPriorHourTs,
  computeRollingBeta, isActivePumpVetoed, computeRwScore,
  lastFundingAsOf, simulateShortContiguous1m, simulateShortPortfolio,
  removeTop5Pct, concentrationStats, pairedDateBlockAlpha, buildMonthRegimeMap,
} from './sl2_harness.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS [${passed}] ${name}`);
}

const T0 = Date.UTC(2026, 4, 15, 0, 0, 0); // inside DEV
const makeM1 = (bars, start = T0) => {
  const m = new Map();
  bars.forEach((b, i) => { if (b) m.set(start + i * M1, b); });
  return m;
};

test('Cutoff, split purge boundaries, and equity/stable exclusions', () => {
  assert.doesNotThrow(() => assertPreCutoff(CUTOFF_MS - 1));
  assert.throws(() => assertPreCutoff(CUTOFF_MS));
  assert.equal(classifySplitR2(Date.UTC(2026, 1, 28, 23, 59)), 'TRAIN');
  assert.equal(classifySplitR2(Date.UTC(2026, 2, 1, 12, 0)), 'PURGE');
  assert.equal(classifySplitR2(Date.UTC(2026, 2, 3, 0, 0)), 'DEV');
  assert.equal(classifySplitR2(Date.UTC(2026, 6, 1, 12, 0)), 'PURGE');
  assert.equal(classifySplitR2(Date.UTC(2026, 6, 3, 0, 0)), 'HOLDOUT_INT');
  assert.equal(isExcludedShortSym('BTCUSDT'), true);
  assert.equal(isExcludedShortSym('NVDAUSDT'), true);
  assert.equal(isExcludedShortSym('NVDUSDT'), true);
  assert.equal(isExcludedShortSym('ZHIPUSTOCKUSDT'), true);
  assert.equal(isExcludedShortSym('MUUUSDT'), true);
  assert.equal(isExcludedShortSym('SOLUSDT'), false);
  assert.equal(isExcludedShortSym('DOGEUSDT'), false);
});

test('Causal rolling OLS beta returns exact slope, clamps [0,3], and returns null when underpowered', () => {
  const btc = Array.from({ length: 80 }, (_, i) => Math.sin(i * 0.3) * 0.02);
  const coin15 = btc.map((x) => 1.5 * x);
  const b = computeRollingBeta(coin15, btc, 79, 72, 48);
  assert.ok(Math.abs(b - 1.5) < 1e-9, `Expected 1.5 got ${b}`);
  const coin5 = btc.map((x) => 5.0 * x);
  assert.equal(computeRollingBeta(coin5, btc, 79, 72, 48), 3.0);
  const coinNeg = btc.map((x) => -1.0 * x);
  assert.equal(computeRollingBeta(coinNeg, btc, 79, 72, 48), 0.0);
  // Fewer than minPairs => null (NO silent default beta!)
  assert.equal(computeRollingBeta(coin15, btc, 30, 72, 48), null);
  // Zero BTC variance => null
  assert.equal(computeRollingBeta(coin15, new Array(80).fill(0), 79, 72, 48), null);
});

test('Active pump veto blocks active pumps until causal rollover bar confirms', () => {
  assert.equal(isActivePumpVetoed({ ret4h: 4.5, chg24: 10, close: 104, open: 101, prior4Low: 100, perpImb15m: -15 }), true);
  assert.equal(isActivePumpVetoed({ ret4h: 1.0, chg24: 18, close: 105, open: 104, prior4Low: 100, perpImb15m: -5 }), true);
  // Actual rollover: breaks below prior4Low, red bar, takerImb <= -10% => allowed!
  assert.equal(isActivePumpVetoed({ ret4h: 1.0, chg24: 18, close: 99, open: 102, prior4Low: 100, perpImb15m: -12 }), false);
  // Non-pump => never vetoed
  assert.equal(isActivePumpVetoed({ ret4h: -1.0, chg24: 2, close: 99, open: 98, prior4Low: 95, perpImb15m: 5 }), false);
});

test('Continuous rwScore separates residual weakness and breadth ablation cleanly', () => {
  const args = { pctRankResBtc: 0.05, pctRankResMkt: 0.05, perpImb15m: -20, belowVwap: true, failedReclaim: true, brokeLo8: true, fr: 0.0001, oiChg4: -2, greenBr24: 20 };
  const sWith = computeRwScore({ ...args, includeBreadth: true });
  const sNo = computeRwScore({ ...args, includeBreadth: false });
  assert.ok(sWith > sNo + 0.9, `Breadth boost should add +1.0 at greenBr24=20 (got ${sWith} vs ${sNo})`);
  const sNegFr = computeRwScore({ ...args, fr: -0.001, includeBreadth: false });
  assert.ok(sNo > sNegFr + 1.8, 'Deep negative funding should sharply penalize score');
});

test('Contiguous 1m simulator enforces entry fill, gaps, SL-first, adverse gap-open, and funding', () => {
  assert.equal(simulateShortContiguous1m({ entryTs: T0, m1Map: makeM1([null]), exitSpec: { maxHoldMin: 2, slFrac: 0.06, tpFrac: 0.09 } }).status, 'NO_FILL_MISSING_ENTRY_BAR');
  assert.equal(simulateShortContiguous1m({ entryTs: T0, m1Map: makeM1([[100, 100, 100, 100], null]), exitSpec: { maxHoldMin: 2, slFrac: 0.06, tpFrac: 0.09 } }).status, 'CENSORED_GAP');
  // Same-bar SL & TP => SL first!
  const rb = simulateShortContiguous1m({ entryTs: T0, m1Map: makeM1([[100, 107, 90, 95]]), exitSpec: { maxHoldMin: 2, slFrac: 0.06, tpFrac: 0.09 }, feeRtPct: 0.40, slOvershootPct: 2.0 });
  assert.equal(rb.exitReason, 'HARD_SL');
  assert.ok(Math.abs(rb.exitPx - 106 * 1.02) < 1e-9);
  // Gap-open above SL => adverse fill at open * 1.02
  const rg = simulateShortContiguous1m({ entryTs: T0, m1Map: makeM1([[100, 101, 99, 100], [115, 116, 104, 108]]), exitSpec: { maxHoldMin: 2, slFrac: 0.06, tpFrac: 0.09 }, feeRtPct: 0.40, slOvershootPct: 2.0 });
  assert.ok(Math.abs(rg.exitPx - 115 * 1.02) < 1e-9);
  // Positive funding received, negative paid; missing >9h settlement flagged unverified
  const mf = makeM1(Array.from({ length: 600 }, () => [100, 100.5, 99.5, 100]));
  const rf = simulateShortContiguous1m({ entryTs: T0, m1Map: mf, fundingList: [{ ts: T0 + HOUR, rate: 0.005 }], exitSpec: { maxHoldMin: 600, slFrac: 0.06, tpFrac: 0.09 }, feeRtPct: 0.40 });
  assert.equal(rf.fundingVerified, true);
  assert.ok(Math.abs(rf.fundingPct - 0.5) < 1e-9);
  const ru = simulateShortContiguous1m({ entryTs: T0, m1Map: mf, fundingList: [{ ts: T0 - 20 * HOUR, rate: 0.001 }], exitSpec: { maxHoldMin: 600, slFrac: 0.06, tpFrac: 0.09 } });
  assert.equal(ru.fundingVerified, false);
  // Causal lookups
  assert.equal(closedPriorHourTs(Date.UTC(2026, 4, 15, 10, 45)), Date.UTC(2026, 4, 15, 9, 0));
  assert.equal(lastFundingAsOf([{ ts: T0, rate: 0.001 }, { ts: T0 + HOUR, rate: 0.009 }], T0 + 10 * M1).rate, 0.001);
});

test('Portfolio separates standalone vs executed, enforces no averaging & permanent 15% MTM kill', () => {
  const trades = [
    { status: 'EXECUTED', sym: 'A', entryTs: T0, exitTs: T0 + 2 * HOUR, netPct: 5, mtmMarks: [[T0 + HOUR, -10, -34], [T0 + 2 * HOUR, 5, 5]] },
    { status: 'EXECUTED', sym: 'A', entryTs: T0 + 30 * M1, exitTs: T0 + 3 * HOUR, netPct: 5, mtmMarks: [[T0 + 3 * HOUR, 5, 5]] }, // same sym while open => skippedSym
    { status: 'EXECUTED', sym: 'B', entryTs: T0 + 3 * HOUR, exitTs: T0 + 4 * HOUR, netPct: 50, mtmMarks: [[T0 + 4 * HOUR, 50, 50]] }, // after kill => skippedKill
  ];
  const p = simulateShortPortfolio(trades, { startEquity: 1000, slotFrac: 0.5, maxConc: 2, killDDPct: 15 });
  assert.equal(p.standaloneExecuted, 3);
  assert.equal(p.portfolioExecuted, 1);
  assert.equal(p.skippedSym, 1);
  assert.equal(p.skippedKill, 1);
  assert.equal(p.kill15, true);

  // Verify packMarks:true produces identical portfolio equity, DD, and kill15 to packMarks:false
  const mp = makeM1(Array.from({ length: 480 }, (_, i) => i === 200 ? [100, 105.5, 99, 104] : [100, 101, 99, 100]));
  const rUn = simulateShortContiguous1m({ entryTs: T0, m1Map: mp, exitSpec: { maxHoldMin: 480, slFrac: 0.06, tpFrac: 0.09 }, packMarks: false });
  const rPk = simulateShortContiguous1m({ entryTs: T0, m1Map: mp, exitSpec: { maxHoldMin: 480, slFrac: 0.06, tpFrac: 0.09 }, packMarks: true });
  assert.ok(rPk.mtmMarks instanceof Float32Array);
  const pUn = simulateShortPortfolio([{ sym: 'X', ...rUn }], { startEquity: 1000, slotFrac: 0.5, maxConc: 2, killDDPct: 15 });
  const pPk = simulateShortPortfolio([{ sym: 'X', ...rPk }], { startEquity: 1000, slotFrac: 0.5, maxConc: 2, killDDPct: 15 });
  assert.equal(pPk.finalEq, pUn.finalEq);
  assert.equal(pPk.ddMtmPct, pUn.ddMtmPct);
  assert.equal(pPk.kill15, pUn.kill15);
});

test('Top-5%, concentration, paired date-block bootstrap alpha, and monthly BTC regime classification', () => {
  const a = Array.from({ length: 20 }, (_, i) => ({ status: 'EXECUTED', sym: `S${i % 4}`, entryTs: T0 + (i % 5) * 24 * HOUR, netPct: i === 19 ? 20 : 1 }));
  const c = Array.from({ length: 20 }, (_, i) => ({ status: 'EXECUTED', sym: `C${i % 4}`, entryTs: T0 + (i % 5) * 24 * HOUR, netPct: -1 }));
  assert.equal(removeTop5Pct(a).dropped, 1);
  assert.equal(removeTop5Pct(a).avgNetPct, 1);
  assert.equal(concentrationStats(a).nCoins, 4);
  const al = pairedDateBlockAlpha(a, c, { nBoot: 200, seed: 42 });
  assert.ok(al.alphaPct > 2.9 && al.ci95[0] > 0 && al.pAlphaGt0Pct === 100);

  const mr = buildMonthRegimeMap([
    [Date.UTC(2026, 0, 1), 0, 0, 0, 100], [Date.UTC(2026, 0, 31), 0, 0, 0, 90],
    [Date.UTC(2026, 1, 1), 0, 0, 0, 100], [Date.UTC(2026, 1, 28), 0, 0, 0, 102],
    [Date.UTC(2026, 2, 1), 0, 0, 0, 100], [Date.UTC(2026, 2, 31), 0, 0, 0, 112],
  ]);
  assert.equal(mr['2026-01'].regime, 'BEAR');
  assert.equal(mr['2026-02'].regime, 'RANGE');
  assert.equal(mr['2026-03'].regime, 'BULL');
});

test('Saved sl2_18m_eval.json integrity & cutoff check (when present)', () => {
  const fp = path.join(path.dirname(new URL(import.meta.url).pathname), 'results/sl2_18m_eval.json');
  if (fs.existsSync(fp)) {
    const d = JSON.parse(fs.readFileSync(fp, 'utf8'));
    assert.equal(d.cutoffMs, 1798547280000);
    assert.equal(d.archiveLabel, 'DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH');
  }
});

console.log(`\nALL SHORT LAB R2 REGRESSION TESTS PASSED: ${passed}/${passed}`);
