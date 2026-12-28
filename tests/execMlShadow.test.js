import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isExecMlArtifactEligible,
  scoreExecutionOrderShadow,
  evaluateExecMlDrift
} from '../src/engine/execMlShadow.js';

function fakeArtifact(overrides = {}) {
  const names = ['logNotional', 'spreadBps', 'takerImpactBps', 'isBuy', 'sinHr', 'cosHr', 'obi1', 'logDepth1Usd', 'rv20Pct', 'fundingRateBps'];
  const zeros = Object.fromEntries(names.map((n) => [n, 0]));
  return {
    promoted: true, auc: 0.72, ece: 0.04, bootP5DeltaBps: 0.45, exMexcDeltaBps: 0.25,
    intercept: 1.0, q90Intercept: 35,
    logisticWeights: { ...zeros, takerImpactBps: -0.5 },
    ridgeEvWeights: { ...zeros, takerImpactBps: 1.2 },
    q90DriftWeights: { ...zeros, rv20Pct: 15 },
    featureMeans: { ...zeros },
    featureStds: Object.fromEntries(names.map((n) => [n, 1])),
    ...overrides
  };
}

test('execMlShadow rejects unpromoted artifacts and scores eligible artifacts strictly shadow-only', () => {
  assert.equal(isExecMlArtifactEligible(fakeArtifact({ promoted: false })), false);
  assert.equal(isExecMlArtifactEligible(fakeArtifact({ bootP5DeltaBps: -0.1 })), false);
  assert.equal(isExecMlArtifactEligible(fakeArtifact({ ece: 0.12 })), false);
  assert.equal(isExecMlArtifactEligible(fakeArtifact({ exMexcDeltaBps: -0.05 })), false);
  assert.equal(isExecMlArtifactEligible(fakeArtifact({ q90Calibrated: false })), false);

  const ord = { notionalUsd: 1000, takerRefPrice: 100, limitPrice: 99.98, takerImpactBps: 4, side: 'BUY', placedAtMs: Date.UTC(2026, 11, 28, 12, 0, 0), obi1: 0.2, depth1PctUsd: 10000, rv20Pct: 2, fundingRateBps: 1 };
  assert.equal(scoreExecutionOrderShadow(ord, fakeArtifact({ promoted: false })).status, 'NO_MODEL_BASELINE_ONLY');

  const sc = scoreExecutionOrderShadow(ord, fakeArtifact());
  assert.equal(sc.status, 'SCORED_SHADOW');
  assert.ok(sc.mlPredFillProb > 0.2 && sc.mlPredFillProb < 0.9);
  assert.equal(sc.mlPredSavedBps, 4.8);
  assert.equal(sc.mlRecAction, 'ADAPT_V3_BASELINE');

  // Extreme vol Q90 trigger
  const hiVol = scoreExecutionOrderShadow({ ...ord, rv20Pct: 10 }, fakeArtifact());
  assert.equal(hiVol.mlRecAction, 'SHADOW_WIDE_PATIENT');
});

test('evaluateExecMlDrift stays WARMING_UP under minRows and flags >10pt calibration gap', () => {
  const few = Array.from({ length: 10 }, () => ({ mlPredFillProb: 0.9, labelMakerFill: 0 }));
  assert.equal(evaluateExecMlDrift(few).status, 'WARMING_UP');

  const drift = Array.from({ length: 40 }, () => ({ mlPredFillProb: 0.9, labelMakerFill: 0.0 >= 0.5 ? 1 : 0 }));
  assert.equal(evaluateExecMlDrift(drift).status, 'ML_EXEC_DRIFT');

  const good = Array.from({ length: 40 }, (_, i) => ({ mlPredFillProb: 0.75, labelMakerFill: i < 30 ? 1 : 0 }));
  assert.equal(evaluateExecMlDrift(good).status, 'CALIBRATED');
});

test('execMlShadow uses featureImputeMedians and ignores poisoned re-pegged spreadBps', () => {
  const names = ['logNotional', 'spreadBps', 'takerImpactBps', 'isBuy', 'sinHr', 'cosHr', 'obi1', 'logDepth1Usd', 'rv20Pct', 'fundingRateBps'];
  const art = fakeArtifact({
    ridgeEvWeights: { ...Object.fromEntries(names.map((n) => [n, 0])), logDepth1Usd: 2.0, spreadBps: 1.0 },
    featureImputeMedians: { ...Object.fromEntries(names.map((n) => [n, 0])), logDepth1Usd: 4.5, spreadBps: 5.0 }
  });
  // Missing depth1PctUsd + legacy re-pegged crossed limitPrice -> MUST impute (4.5, 5.0), NOT (0, 329)!
  const ord = {
    notionalUsd: 1000, side: 'SELL', repegCount: 1, limitPrice: 0.04777, takerRefPrice: 0.04857,
    spreadBps: 329.42, placedAtMs: Date.UTC(2026, 11, 28, 12, 0, 0)
  };
  const sc = scoreExecutionOrderShadow(ord, art);
  // 2.0 * 4.0 (clipped!) + 1.0 * 4.0 (clipped from 5.0!) = 12.0
  assert.equal(sc.mlPredSavedBps, 12.0);
});
