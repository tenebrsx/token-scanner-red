/**
 * test_long_lab_r4.mjs — Offline regression suite for Strong Long Trigger Lab R4.
 * Covers book1m column verification, strict t-1m availability (no lookahead), depth impact bounds,
 * passive-limit queue block + lower/upper bounds + equal-opp unfilled=0, Huber-Ridge outlier
 * robustness & train-only feature selection/scaling, ms-jitter funding dedupe, contiguous 1m SL-first,
 * 1x portfolio accounting (<1e-9) & synced 15m adverse-low kill, and 26/26 protected SHA-256 hashes.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  M1, M15, HOUR,
  isValidBookTuple, estimateBandImpactBps, simPassiveLimitBound,
  fitHuberRidgeFold, predictLinearFold, regressionDiagnostics,
  mergeFundingVaults, verifyAndSumFundingLong,
  simulateLongContiguous1m, simulateLongPortfolio1x,
  bonferroniZ, R4_TRIAL_COUNTS,
} from './lib_long_lab_r4.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const R4 = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r4');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS ${passed}: ${name}`); }

test('book1m tuple validation enforces exact prev closed-minute timestamp (no same-minute lookahead)', () => {
  const t = Date.UTC(2026, 11, 1, 0, 1, 0);
  const bPrev = [t - M1, 3_000_000, 2_500_000, 15_000_000, 14_000_000, 70_000_000, 65_000_000, 0.0909, 0.0345, 0.05, 0.037];
  assert.equal(isValidBookTuple(bPrev, t - M1), true);
  assert.equal(isValidBookTuple(bPrev, t), false); // rejects wrong/future timestamp!
  assert.equal(isValidBookTuple([t - M1, 0, 0, 10, 10, 10, 10, 0, 0, 0, 0], t - M1), false);
});

test('estimateBandImpactBps returns explicit ±0.2% upper/lower bounds and blocks missing book', () => {
  const t = Date.UTC(2026, 11, 1, 0, 0, 0);
  const b = [t, 1000, 500, 5000, 5000, 10000, 10000, 0.33, 0, 0, 0];
  const buy = estimateBandImpactBps(50, b, 'BUY');
  assert.equal(buy.ok, true);
  assert.equal(buy.lowerBps, 0);
  assert.ok(Math.abs(buy.upperBps - 2.0) < 1e-6); // 50 / 500 * 20 = 2 bps
  const huge = estimateBandImpactBps(99999, b, 'BUY');
  assert.equal(huge.upperBps, 20); // capped at band width 20 bps
  assert.equal(estimateBandImpactBps(50, null, 'BUY').reason, 'BLOCKED_NO_BOOK');
});

test('Passive limit bounds mark queue blocked, distinguish trade-through vs touch, count unfilled=0', () => {
  const t0 = Date.UTC(2026, 11, 1, 0, 0, 0);
  const fl = [[t0, 0.0001], [t0 + 8 * HOUR, 0.0001]];
  // Bar touches 99.90 (10bps dip) exactly, does NOT trade through 99.85005!
  const bars = new Map([
    [t0, [100, 101, 99.90, 100.5]],
    [t0 + M1, [100.5, 101, 100.2, 100.8]],
    [t0 + 2 * M1, [100.8, 102, 100.7, 101.5]],
  ]);
  const lo = simPassiveLimitBound(t0, (ts) => bars.get(ts), fl, { boundMode: 'LOWER_TRADE_THROUGH', waitMin: 2, maxHoldMin: 1 });
  assert.equal(lo.status, 'UNFILLED_EQUAL_OPP_ZERO');
  assert.equal(lo.blockTag, 'PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA');
  assert.equal(lo.netPct, 0);
  const hi = simPassiveLimitBound(t0, (ts) => bars.get(ts), fl, { boundMode: 'UPPER_TOUCH_DIAG', waitMin: 2, maxHoldMin: 1 });
  assert.equal(hi.status, 'FILLED_BOUND_DIAG');
  assert.equal(hi.blockTag, 'PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA');
  assert.ok(hi.netPct > 0);
});

test('Huber-Ridge regression stays robust to outliers, selects train-only features, outputs monotonic diagnostics', () => {
  const names = ['trueSig', 'noiseA', 'noiseB', 'costDrag'];
  const train = [];
  for (let i = 0; i < 200; i++) {
    const s = ((i % 20) - 10) * 0.2;
    const c = (i % 5) * 0.3;
    let y = 1.5 * s - 1.0 * c;
    if (i === 5) y = 200; // massive outlier — Huber should cap gradient!
    if (i === 17) y = -200;
    train.push({ x: [s, (i % 7) - 3, (i % 11) - 5, c], y });
  }
  const m = fitHuberRidgeFold(train, names, { topK: 2, lambda: 5.0, delta: 4.0, lr: 0.05, iters: 300 });
  assert.deepEqual([...m.selNames].sort(), ['costDrag', 'trueSig']);
  const pHi = predictLinearFold(m, [2, 999, -999, 0]);
  const pLo = predictLinearFold(m, [-2, -999, 999, 1.2]);
  assert.ok(pHi > pLo);
  const diag = regressionDiagnostics([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [-2, -1, 0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(diag.spearman, 1);
  assert.ok(bonferroniZ(R4_TRIAL_COUNTS.cumulativeLong) > 3.88 && bonferroniZ(R4_TRIAL_COUNTS.cumulativeGlobal) > 3.93);
});

test('Minute-bucket funding merge dedupes ms jitter and preserves exact LONG sign', () => {
  const t0 = Date.UTC(2026, 10, 1, 0, 0, 0);
  const m = mergeFundingVaults([[[t0, -0.001]], [{ time: t0 + 12, rate: -0.001 }, { time: t0 + 8 * HOUR + 4, rate: 0.0004 }], [[t0 + 8 * HOUR, 0.0004]]]);
  assert.equal(m.conflicts, 0);
  assert.equal(m.list.length, 2);
  const f = verifyAndSumFundingLong(m.list, t0 - 1000, t0 + 8 * HOUR + 1000);
  assert.equal(f.verified, true);
  assert.ok(Math.abs(f.fundPct - 0.06) < 1e-9);
});

test('Contiguous 1m SL-first & 1x portfolio accounting exact (<1e-9) with synced 15m adverse-low kill', () => {
  const t0 = Date.UTC(2026, 10, 1, 0, 0, 0);
  const fl = [[t0, 0.0001], [t0 + 8 * HOUR, 0.0001]];
  const bars = new Map([[t0, [100, 120, 90, 110]], [t0 + M1, [110, 110, 110, 110]]]);
  const tr = simulateLongContiguous1m(t0, (ts) => bars.get(ts), fl, { maxHoldMin: 2, slFrac: 0.08, tpFrac: 0.16, rtFeePct: 0.40, slOvershootFrac: 0.02 });
  assert.equal(tr.exitReason, 'SL');
  const killTrs = Array.from({ length: 10 }, (_, i) => ({
    sym: `K${i}`, status: 'EXECUTED', qv24: 50e6, entryTs: t0, exitTs: t0 + HOUR, entryPx: 100, exitPx: 101,
    priceNoSlipPct: 1, slSlipPct: 0, priceRetPct: 1, feePct: -0.4, fundingPct: 0, netPct: 0.6, dirNetPct: 0.6,
    mtmMarks: [t0 + M15, 68, 99, 0],
  }));
  const p = simulateLongPortfolio1x(killTrs, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  assert.equal(p.killed, true);
  assert.ok(p.accountingErrUsd < 1e-9);
});

test('Protected baseline SHA-256 hashes (26/26) match unchanged', () => {
  const snap = JSON.parse(fs.readFileSync(path.join(R4, 'protected_hashes_before.json'), 'utf8'));
  const keys = Object.keys(snap.hashes);
  assert.equal(keys.length, 26);
  for (const rel of keys) {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
    assert.equal(actual, snap.hashes[rel], `HASH MISMATCH: ${rel}`);
  }
});

console.log(`\nALL ${passed}/${passed} LONG TRIGGER LAB R4 REGRESSION TESTS PASSED.`);
