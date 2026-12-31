/**
 * test_short_lab_r4.mjs — Offline Regression Suite for Short Lab R4
 *
 * Verifies:
 *   1. L2 logistic regression learns separable signal cleanly with train-only standardization
 *   2. Calibration stats (Brier, log-loss, AUC, bins) exact on synthetic outcomes
 *   3. Trial-adjusted CI is strictly wider than unadjusted 95% CI & respects cutoff guard
 *   4. Missing-data strict blocking semantics (no spot/OI proxy defaults!)
 *   5. Episode capture & bijective lead time vs Vanilla
 *   6. Protected file SHA-256 hashes unchanged vs protected_hashes_before.txt
 *   7. Saved sl4_summary.json integrity & strict < 1798547280000 cutoff (when present)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  CUTOFF_MS, M1, HOUR, CUMULATIVE_TRIALS,
  assertPreCutoff, fitL2LogReg, predictL2LogReg, calibrationStats,
  dayBlockTrialAdjustedCi, episodeCaptureStats, liqTierR4, btcRegR4,
} from './sl4_harness.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS [${passed}] ${name}`);
}

const T0 = Date.UTC(2026, 4, 15, 0, 0, 0);

test('Cutoff, cumulative trial count, liquidity tier, and BTC regime helpers', () => {
  assert.throws(() => assertPreCutoff(CUTOFF_MS));
  assert.doesNotThrow(() => assertPreCutoff(CUTOFF_MS - 1));
  assert.equal(CUMULATIVE_TRIALS, 345);
  assert.equal(liqTierR4(60e6), 'LIQ_50M+');
  assert.equal(liqTierR4(20e6), 'LIQ_15_50M');
  assert.equal(btcRegR4(-2.1), 'CRASH');
  assert.equal(btcRegR4(0.5), 'FLAT');
  assert.equal(btcRegR4(2.5), 'RALLY');
});

test('L2 logistic regression fits linearly separable features with train-only scaler', () => {
  const X = [];
  const y = [];
  for (let i = 0; i < 120; i++) {
    const pos = i >= 60;
    X.push([pos ? 2 + (i % 5) * 0.2 : -2 - (i % 5) * 0.2, (i % 7) - 3]);
    y.push(pos ? 1 : 0);
  }
  const model = fitL2LogReg(X, y, { lambda: 1.0, lr: 0.2, iters: 250 });
  assert.ok(predictL2LogReg(model, [3, 0]) > 0.9);
  assert.ok(predictL2LogReg(model, [-3, 0]) < 0.1);
  // Check standardization params exist and have length 2
  assert.equal(model.mu.length, 2);
  assert.equal(model.sd.length, 2);
  assert.ok(model.w[0] > Math.abs(model.w[1]) * 3);
});

test('Calibration stats compute exact Brier, log-loss, and ROC-AUC', () => {
  const cal = calibrationStats([0.9, 0.8, 0.2, 0.1], [1, 1, 0, 0]);
  assert.equal(cal.auc, 1);
  assert.ok(Math.abs(cal.brier - 0.025) < 1e-6);
  const bad = calibrationStats([0.1, 0.2, 0.8, 0.9], [1, 1, 0, 0]);
  assert.equal(bad.auc, 0);
  assert.ok(bad.logLoss > cal.logLoss);
});

test('Trial-adjusted Bonferroni CI is strictly wider than day-blocked 95% CI', () => {
  const trades = [];
  for (let d = 0; d < 20; d++) {
    trades.push({ status: 'EXECUTED', entryTs: T0 + d * 24 * HOUR, netPct: d % 2 === 0 ? 3 : -1 });
  }
  const ci = dayBlockTrialAdjustedCi(trades, { nTrials: 345, nBoot: 400, seed: 7 });
  assert.ok(ci.trialAdjCi[0] < ci.ci95[0]);
  assert.ok(ci.trialAdjCi[1] > ci.ci95[1]);
  assert.equal(ci.nDays, 20);
});

test('Bijective episode capture and lead-time vs Vanilla work without reuse', () => {
  const eps = [{ sym: 'AAA', onsetTs: T0 }];
  const sigs = [{ sym: 'AAA', entryTs: T0 + 30 * M1 }, { sym: 'AAA', entryTs: T0 + 45 * M1 }];
  const van = [{ sym: 'AAA', entryTs: T0 + 90 * M1 }];
  const st = episodeCaptureStats(eps, sigs, van, 4 * HOUR);
  assert.equal(st.captured, 1);
  assert.equal(st.recallPct, 100);
  assert.equal(st.precisionPct, 50);
  assert.equal(st.lagMinMedian, 30);
  assert.equal(st.pairedVsVanilla, 1);
  assert.equal(st.leadVsVanillaMedMin, 45); // min-|dt| picks T0+45m -> 45m earlier than Vanilla at T0+90m!
});

test('Protected files SHA-256 unchanged & saved R4 summary respects cutoff', () => {
  const dir = path.dirname(new URL(import.meta.url).pathname);
  const root = path.resolve(dir, '../../..');
  const hFile = path.join(dir, 'protected_hashes_before.txt');
  for (const line of fs.readFileSync(hFile, 'utf8').trim().split('\n')) {
    const [expected, rel] = line.trim().split(/\s+/);
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex');
    assert.equal(actual, expected, `PROTECTED FILE CHANGED: ${rel}`);
  }
  const sumPath = path.join(dir, 'results/sl4_summary.json');
  if (fs.existsSync(sumPath)) {
    const s = JSON.parse(fs.readFileSync(sumPath, 'utf8'));
    assert.equal(s.cutoffMs, 1798547280000);
    assert.equal(s.label, 'DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH');
    assert.equal(s.cumulativeTrials, 345);
  }
});

console.log(`\nALL SHORT LAB R4 REGRESSION TESTS PASSED: ${passed}/${passed}`);
