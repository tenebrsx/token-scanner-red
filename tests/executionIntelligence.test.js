import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeExecutionBook,
  detectCrossVenueDislocation,
  computeRollingHealth
} from '../src/engine/executionIntelligence.js';

test('analyzeExecutionBook walks L2 levels accurately, prices strict post-only quotes, and grades liquidity', () => {
  // Deep BTC-like book: mid 100, spread 2bp (99.99 / 100.01), $600k within ±1%
  const bids = [[99.99, 2000], [99.85, 2000], [99.2, 3000]];
  const asks = [[100.01, 2000], [100.15, 2000], [100.8, 3000]];
  const deep = analyzeExecutionBook(bids, asks, { side: 'BUY', notionalUsd: 100_000 });
  assert.equal(deep.ok, true);
  assert.equal(deep.spreadBps, 2);
  assert.equal(deep.limitPostOnlyPrice, 99.99);
  assert.equal(deep.liquidityGrade, 'DEEP');
  assert.ok(deep.impact100kBps >= 0.5 && deep.impact100kBps < 5);
  assert.ok(deep.maxSafeOrder20bpUsd >= 400_000, `Expected deep safe order >=$400k, got ${deep.maxSafeOrder20bpUsd}`);
  assert.ok(deep.estLimitSavingsBps > 3);

  // Thin alt book: mid 1, spread 30bp, $30k within ±1%, exhausted at $100k
  const thinBids = [[0.9985, 10_000], [0.992, 20_000]];
  const thinAsks = [[1.0015, 10_000], [1.008, 20_000]];
  const thin = analyzeExecutionBook(thinBids, thinAsks, { side: 'SELL', notionalUsd: 100_000 });
  assert.equal(thin.liquidityGrade, 'THIN_LIMIT_ONLY');
  assert.equal(thin.limitPostOnlyPrice, 1.0015);
  assert.equal(thin.exhaustedTarget, true);
  assert.ok(thin.maxSafeOrder20bpUsd < 15_000, `Expected thin safe order <$15k, got ${thin.maxSafeOrder20bpUsd}`);
  assert.ok(thin.impact100kBps > 35);
});

test('detectCrossVenueDislocation catches ANTUSDT-style ticker collisions cleanly', () => {
  const ok = detectCrossVenueDislocation({ gate: 157.0, okx: 157.2, spot: 156.8 });
  assert.equal(ok.severity, 'OK');
  assert.equal(ok.outliers.length, 0);

  const collision = detectCrossVenueDislocation({ gate: 157.08, okx: 157.20, spot: 7.41 });
  assert.equal(collision.severity, 'CRITICAL');
  assert.equal(collision.outliers.length, 1);
  assert.equal(collision.outliers[0].venue, 'spot');
  assert.equal(collision.outliers[0].level, 'CRITICAL');
});

test('computeRollingHealth stays honest during warmup and flags drawdown or weak drift', () => {
  const warm = computeRollingHealth([0.5, -0.2, 0.4]);
  assert.equal(warm.status, 'WARMING_UP');
  assert.equal(warm.realizedSr, null);

  const healthy = computeRollingHealth(Array.from({ length: 40 }, (_, i) => (i % 3 === 0 ? -0.3 : 0.6)));
  assert.equal(healthy.status, 'HEALTHY');
  assert.ok(healthy.realizedSr > 1.5);

  const drift = computeRollingHealth(Array.from({ length: 35 }, (_, i) => (i % 2 === 0 ? 0.5 : -0.55)));
  assert.equal(drift.status, 'WATCH_DRIFT');

  const dd = computeRollingHealth([5, ...Array(20).fill(-2)]);
  assert.equal(dd.status, 'ALERT_DRAWDOWN');
  assert.ok(dd.currentDdPct >= 28);
});

test('analyzeExecutionBook rejects crossed or locked order books cleanly', () => {
  const crossed = analyzeExecutionBook([[0.57074, 1000]], [[0.57036, 1000]], { side: 'BUY', notionalUsd: 500 });
  assert.equal(crossed.ok, false);
  assert.equal(crossed.liquidityGrade, 'CROSSED_BOOK');
  assert.equal(crossed.limitPostOnlyPrice, 0);

  const locked = analyzeExecutionBook([[100, 100]], [[100, 100]], { side: 'SELL', notionalUsd: 500 });
  assert.equal(locked.ok, false);
  assert.equal(locked.liquidityGrade, 'CROSSED_BOOK');
});
