import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { markP1Live, stepP1Daily, computeP1Rankings } from '../src/backtest/shadowWalletPerpCvd.js';
import { stepU1State } from '../src/backtest/shadowWalletU1.js';
import { emptyLimitShadow, enqueueLimitShadowOrder, tickLimitShadowOrders } from '../src/engine/limitExecutionSim.js';
import { harvestMlDataset } from '../src/engine/mlDatasetLogger.js';
import { runDailyAudit } from '../src/engine/dailyAudit.js';
import { buildPreTradeReconciliation } from '../src/engine/preTradeReconcile.js';

test('CHAOS: P1 survives NaN/Infinity/zero quotes, duplicate funding clocks, +1000% flash squeeze, and -99.9% collapse', () => {
  const sl = {
    id: 'P1_CLV_7T_V2', equity: 10_000, startBalance: 10_000, realizedPriceUsd: 0, realizedFundingUsd: 0,
    longFundingUsd: 0, shortFundingUsd: 0, totalFeesUsd: 0, rebalanceCount: 0, shortSlCount: 0, longSlCount: 0,
    chopExitCount: 0, lastCloseDayMs: 0, lastBtcVolScale: 1, closedLog: [], dailyLog: [],
    tranches: [{
      id: 0, active: true, openedDayMs: Date.UTC(2026, 11, 20),
      legs: [
        { symbol: 'SQUEEZEUSDT', side: 'SHORT', source: 'gate', entryPrice: 10, livePrice: 10, stopPrice: 20, notionalUsd: 500, nextFundingTime: 1000, lastFundRate: 0.01, fundEarnedUsd: 0, stopped: false },
        { symbol: 'LUNAUSDT', side: 'LONG', source: 'okx', entryPrice: 80, livePrice: 80, stopPrice: 0, notionalUsd: 500, nextFundingTime: 1000, lastFundRate: -0.02, fundEarnedUsd: 0, stopped: false },
        { symbol: 'NANUSDT', side: 'LONG', source: 'gate', entryPrice: 1, livePrice: 1, stopPrice: 0, notionalUsd: 500, nextFundingTime: 1000, lastFundRate: NaN, fundEarnedUsd: 0, stopped: false }
      ]
    }]
  };

  // Duplicate funding timestamp + corrupted quotes (NaN, 0, -5, Infinity) must NOT poison equity!
  markP1Live(sl, {
    SQUEEZEUSDT: { price: 110, fundingRate: 0.01, nextFundingTime: 1000 }, // +1000% flash squeeze -> SL caps loss at -notionalUsd!
    LUNAUSDT: { price: 0.08, fundingRate: -0.02, nextFundingTime: 2000 },
    NANUSDT: { price: NaN, fundingRate: Infinity, nextFundingTime: 2000 }
  }, { nowMs: Date.UTC(2026, 11, 21) });
  assert.ok(Number.isFinite(sl.equity) && sl.equity > 0, `Equity poisoned: ${sl.equity}`);
  assert.equal(sl.shortSlCount, 1);
  assert.ok(sl.realizedPriceUsd >= -501, `Short loss exceeded -notionalUsd cap: ${sl.realizedPriceUsd}`);
  assert.equal(sl.tranches[0].legs[2].livePrice, 1, 'NaN quote must be ignored');

  // Calling funding rollover again with same timestamp 2000 must NOT double-count!
  const eqBefore = sl.equity;
  markP1Live(sl, { LUNAUSDT: { price: 0.08, fundingRate: -0.02, nextFundingTime: 2000 } }, { nowMs: Date.UTC(2026, 11, 21) + 60_000 });
  assert.equal(sl.equity, eqBefore);
});

test('CHAOS: U1 survives NaN/0 sleeve feeds without losing <=1.0x invariant or poisoning equity', () => {
  const bk = {
    id: 'U1_SUPER_X2G', startedAt: '2026-12-28T00:00:00Z', startBalance: 10_000, equity: 10_000,
    peakEquity: 10_000, maxDrawdownPct: 0, totalSwitchFeesUsd: 0, lastScale: 1,
    lastWeights: { c3: 0, t1: 0, p1: 1, cash: 0, gross: 1 },
    lastSleeveEq: { c3: 10_000, t1: 10_000, p1: 10_000, p1A: 10_000, p1B: 10_000 },
    lastT1ExposureFrac: 0, lastUpdateAt: null, dailyLog: []
  };
  stepU1State(bk, { c3Equity: NaN, c3Active: true, t1Equity: -50, t1ExposureFrac: 2.5, p1SubEquityA: 0, p1SubEquityB: Infinity, p1Ready: true, ddBrake: { thrPct: 12, scale: 0.6 }, nowMs: Date.UTC(2026, 11, 28) });
  assert.ok(Number.isFinite(bk.equity) && bk.equity > 0);
  assert.ok(bk.lastWeights.gross <= 1.0001);
  assert.ok(bk.lastWeights.t1 <= 0.2001);
  assert.ok(bk.lastWeights.c3 <= 0.2001);
});

test('CHAOS: mlDatasetLogger ignores corrupt/truncated JSONL lines and backward clock skew', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chaos-ml-'));
  try {
    await fs.writeFile(path.join(dir, 'executions.jsonl'), '{"id":"OK1","labelMakerFill":1,"savedBps":5}\n{CORRUPT_TRUNCATED\n\n');
    const t0 = Date.UTC(2026, 11, 28, 1, 0, 0);
    const snap = await harvestMlDataset({
      outDir: dir,
      nowMs: t0 + 10_000,
      p1Store: {
        limitShadow: {
          history: [
            { id: 'BACKWARD', symbol: 'BTCUSDT', side: 'BUY', placedAtMs: t0, filledAtMs: t0 - 1, status: 'MAKER_FILL' },
            { id: 'GOOD', symbol: 'ETHUSDT', side: 'BUY', notionalUsd: 500, limitPrice: 3000, takerRefPrice: 3001, takerImpactBps: 1, placedAtMs: t0, filledAtMs: t0 + 5000, status: 'MAKER_FILL', savedBps: 4 }
          ]
        },
        sleeves: {}
      }
    });
    assert.equal(snap.execRows, 2); // OK1 + GOOD
    assert.equal(snap.skippedLookahead, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('CHAOS: limitExecutionSim ignores zero/NaN quotes and keeps REPEG safe; Audit/Reconcile catch poison', async () => {
  const ledger = emptyLimitShadow();
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);
  assert.equal(enqueueLimitShadowOrder(ledger, { id: 'bad', symbol: 'X', execInfo: { ok: true, limitPostOnlyPrice: NaN, mid: 10 }, nowMs: t0 }), null);
  enqueueLimitShadowOrder(ledger, { id: 'ok', symbol: 'SOLUSDT', source: 'gate', side: 'BUY', notionalUsd: 1000, execInfo: { ok: true, limitPostOnlyPrice: 100, mid: 100, impactTargetBps: 5 }, repegMax: 1, nowMs: t0 });
  const r = tickLimitShadowOrders(ledger, { SOLUSDT: { gate: { price: NaN } } }, {}, { nowMs: t0 + 35 * 60_000 });
  // On NaN price, must NOT re-peg to NaN — falls back cleanly at takerRefPrice with 0 NaN!
  assert.equal(r.expired, 1);
  assert.ok(Number.isFinite(ledger.history[0].fillPrice) && ledger.history[0].fillPrice === 100);

  const aud = await runDailyAudit({ p1: null, u1: null, mlSnap: {}, tapeFiles: [], persist: false });
  assert.equal(aud.verdict, 'WARN');
  const rec = buildPreTradeReconciliation({ p1: null, u1: null, livePositions: {}, accountEquityUsd: 10_000 });
  assert.equal(rec.status, 'BLOCKED');
});
