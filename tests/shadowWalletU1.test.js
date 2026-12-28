import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import {
  U1_BOOKS,
  computeU1Weights,
  loadU1Store,
  saveU1Store,
  stepU1State,
  getWalletU1Scorecard
} from '../src/backtest/shadowWalletU1.js';

async function tmpStore(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'u1-test-'));
  return path.join(dir, `${name}.json`);
}

test('computeU1Weights enforces <= 1.0x gross cap across 20/20 SUPER-D/G and 30/25 legacy caps', () => {
  const idle = computeU1Weights({ c3Active: false, t1ExposureFrac: 0, p1Ready: true });
  assert.deepEqual(idle, { c3: 0, t1: 0, p1: 1, cash: 0, gross: 1 });

  // Default 20/20 caps (SUPER-D / SUPER-G)
  const t1Capped = computeU1Weights({ c3Active: false, t1ExposureFrac: 0.80, p1Ready: true });
  assert.equal(t1Capped.t1, 0.20);
  assert.equal(t1Capped.p1, 0.80);

  const cascade20 = computeU1Weights({ c3Active: true, t1ExposureFrac: 0.35, p1Ready: true });
  assert.equal(cascade20.c3, 0.20);
  assert.equal(cascade20.t1, 0.20);
  assert.equal(cascade20.p1, 0.60);
  assert.equal(cascade20.gross, 1.0);

  // Explicit 30/25 caps (U1_BAL_LEGACY)
  const cascadeLeg = computeU1Weights({ c3Active: true, t1ExposureFrac: 0.35, p1Ready: true, c3ReserveMax: 0.30, t1CapMax: 0.25 });
  assert.equal(cascadeLeg.c3, 0.30);
  assert.equal(cascadeLeg.t1, 0.25);
  assert.equal(cascadeLeg.p1, 0.45);
  assert.equal(cascadeLeg.gross, 1.0);
});

test('stepU1State handles exact 50/50 ENS returns, causal C3 close, switching fees, and legacy migration', async () => {
  const sp = await tmpStore('u1-mig');
  // Seed legacy single-book v1 JSON to prove zero-loss migration
  await fs.writeFile(sp, JSON.stringify({
    name: 'Legacy U1',
    startedAt: '2026-12-27T00:00:00Z',
    startBalance: 10_000,
    equity: 9999.7,
    peakEquity: 10_005,
    maxDrawdownPct: 0.05,
    totalSwitchFeesUsd: 0,
    lastWeights: { c3: 0, t1: 0, p1: 1, cash: 0, gross: 1 },
    lastSleeveEq: { c3: 10_000, t1: 10_000, p1: 9999.7 },
    lastT1ExposureFrac: 0,
    dailyLog: [{ day: '2026-12-27', equity: 9999.7, roiPct: 0, deltaPct: -0.003, weights: { c3: 0, t1: 0, p1: 1, cash: 0 }, swFeeUsd: 0 }]
  }));

  const store = await loadU1Store(sp);
  assert.deepEqual(Object.keys(store.books), U1_BOOKS);
  assert.equal(store.books.U1_BAL_LEGACY.equity, 9999.7);
  assert.equal(store.books.U1_SUPER_D.equity, 10_000);
  assert.equal(store.books.U1_SUPER_G.equity, 10_000);

  const sd = store.books.U1_SUPER_D;
  const t0 = Date.UTC(2026, 11, 27, 12, 0, 0);
  stepU1State(sd, { c3Equity: 10_000, c3Active: false, t1Equity: 10_000, t1ExposureFrac: 0, p1SubEquityA: 10_000, p1SubEquityB: 10_000, p1Ready: true, nowMs: t0 });
  assert.equal(sd.equity, 10_000);

  // Day 2: sub-sleeve A +4%, sub-sleeve B +0% => exact 50/50 ENS = +2% ($10,200); C3 triggers (0.20 reserve -> dP1=0.20 * 7bp = $1.40 fee)
  const t1 = t0 + 86_400_000;
  stepU1State(sd, { c3Equity: 10_000, c3Active: true, t1Equity: 10_000, t1ExposureFrac: 0, p1SubEquityA: 10_400, p1SubEquityB: 10_000, p1Ready: true, nowMs: t1 });
  assert.ok(Math.abs(sd.totalSwitchFeesUsd - 1.4) < 0.05, `Expected ~$1.40 switch fee, got ${sd.totalSwitchFeesUsd}`);
  assert.ok(Math.abs(sd.equity - (10_200 - 1.4)) < 0.1, `Expected ~$10,198.60, got ${sd.equity}`);
  assert.equal(sd.lastWeights.c3, 0.20);
  assert.equal(sd.lastWeights.p1, 0.80);

  // Day 2 intraday update with zero weight change must preserve Day 2's $1.40 swFeeUsd in dailyLog[0]!
  stepU1State(sd, { c3Equity: 10_000, c3Active: true, t1Equity: 10_000, t1ExposureFrac: 0, p1SubEquityA: 10_400, p1SubEquityB: 10_000, p1Ready: true, nowMs: t1 + 60_000 });
  assert.ok(Math.abs(sd.dailyLog[0].swFeeUsd - 1.4) < 0.02, `Expected preserved daily swFeeUsd ~1.40, got ${sd.dailyLog[0].swFeeUsd}`);

  // Day 3: C3 closes +10% on C3 book -> scaled by wPrev.c3/0.50 = 0.40 => +4%!
  const t2 = t1 + 86_400_000;
  const eqBefore = sd.equity;
  stepU1State(sd, { c3Equity: 11_000, c3Active: false, t1Equity: 10_000, t1ExposureFrac: 0, p1SubEquityA: 10_400, p1SubEquityB: 10_000, p1Ready: true, nowMs: t2 });
  const expectedFee = eqBefore * 0.20 * (7 / 10_000);
  const expectedEq = eqBefore * (1 + 0.40 * 0.10) - expectedFee;
  assert.ok(Math.abs(sd.equity - expectedEq) < 0.2, `Expected ~${expectedEq.toFixed(2)}, got ${sd.equity}`);
  assert.equal(sd.lastWeights.c3, 0);
  assert.equal(sd.lastWeights.p1, 1);

  await saveU1Store(store, sp);
  const sc = await getWalletU1Scorecard(sp);
  assert.equal(sc.primaryBook, 'U1_SUPER_X');
  assert.equal(Object.keys(sc.books).length, 6);
  assert.equal(sc.books.U1_SUPER_X.cascadeBook, 'C1');
  assert.equal(sc.books.U1_SUPER_X2.p1Sleeves[0], 'P1_CLV_7T_V2');
  assert.deepEqual(sc.books.U1_SUPER_X2G.ddBrake, { thrPct: 12, scale: 0.6 });
  assert.equal(sc.books.U1_BAL_LEGACY.equity, 9999.7);
  assert.ok(sc.books.U1_SUPER_D.equity > 10_550);

  // Verify DD-Brake scales exposure down after >=12% DD and charges 7bp switch fee
  const bk = sc.books.U1_SUPER_X2G;
  const sim = { ...bk, lastWeights: { c3: 0, t1: 0, p1: 1, cash: 0, gross: 1 }, lastSleeveEq: { c3: 10_000, t1: 10_000, p1: 10_000, p1A: 10_000, p1B: 10_000 }, lastScale: 1, peakEquity: 10_000, equity: 10_000, dailyLog: [] };
  stepU1State(sim, { c3Equity: 10_000, c3Active: false, t1Equity: 10_000, t1ExposureFrac: 0, p1SubEquityA: 8_500, p1SubEquityB: 8_500, p1Ready: true, ddBrake: { thrPct: 12, scale: 0.6 }, nowMs: t2 + 86_400_000 });
  assert.equal(sim.lastScale, 0.6);
  assert.ok(sim.equity < 8_500, `Expected switch fee deducted from $8,500, got ${sim.equity}`);
});
