import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fitOnlineWalletABrain,
  evaluateWalletAMlMonitor
} from '../src/engine/walletAMlMonitor.js';
import { processScanIntoPaperStore } from '../src/backtest/paperLogger.js';

const HOUR_MS = 3_600_000;

test('fitOnlineWalletABrain trains strictly causally and flags MEXC/no-OBI losing patterns', () => {
  const t0 = Date.UTC(2026, 11, 20, 0, 0, 0);
  const closed = [];
  for (let i = 0; i < 40; i++) {
    const isBad = i % 2 === 0;
    closed.push({
      id: `T-${i}`,
      symbol: `SYM${i}USDT`,
      exchange: isBad ? 'MEXC' : 'BINANCE',
      state: isBad ? 'STRONG_SHORT' : 'STRONG_LONG',
      direction: isBad ? 'SHORT' : 'LONG',
      convictionScore: 78,
      entryTime: new Date(t0 + i * HOUR_MS).toISOString(),
      exitTime: new Date(t0 + (i + 2) * HOUR_MS).toISOString(),
      entryPrice: 100,
      initialStopLoss: isBad ? 112 : 92,
      netPnlPct: isBad ? -8.5 : 9.2,
      snapshotMetrics: { fundingRatePct: isBad ? 0.02 : -0.05, oiChangePct: isBad ? -3 : 12, zScore: isBad ? -0.6 : 0.4, obiPct: isBad ? 0 : 30 }
    });
  }
  const brain = fitOnlineWalletABrain(closed, { nowMs: t0 + 100 * HOUR_MS });
  assert.equal(brain.ready, true);
  assert.equal(brain.trainedOn, 40);

  // Future trade must be excluded from causal training
  const brainEarly = fitOnlineWalletABrain(closed, { nowMs: t0 + 10 * HOUR_MS });
  assert.equal(brainEarly.ready, false);
  assert.ok(brainEarly.trainedOn < 25);

  const badRes = evaluateWalletAMlMonitor({
    exchange: 'MEXC', state: 'STRONG_SHORT', direction: 'SHORT', convictionScore: 78,
    entryTime: new Date(t0 + 100 * HOUR_MS).toISOString(), entryPrice: 100, lastPrice: 96,
    initialStopLoss: 112, stopLoss: 112, tp1Filled: false, mfePct: 0, maePct: -4,
    snapshotMetrics: { fundingRatePct: 0.02, oiChangePct: -3, zScore: -0.6, obiPct: 0 }
  }, { price: 104 }, { mlBrain: brain, nowMs: t0 + 103 * HOUR_MS });
  assert.equal(badRes.shouldClose, true);
  assert.equal(badRes.exitReason, 'ML_BRAIN_ABORT');
});

test('paperLogger with enableMl caps SL at 15%, executes ML_MON_V2_CUT & ML_M5_FLIP_CUT, and logs mlDecisions', () => {
  const t0 = Date.UTC(2026, 11, 29, 0, 0, 0);
  const store = { startedAt: new Date(t0).toISOString(), openTrades: [], closedTrades: [], vetoesLogged: [], mlBrain: null, mlDecisions: [] };
  const fakeMon = { schema: 'wallet_a_monitor_v2', threshold: 0.55, features: ['curR_atr'], mu: [0], sd: [1], b0: 0, w: [-5] };

  processScanIntoPaperStore(store, [{
    symbol: 'MAGMAUSDT', exchange: 'MEXC', price: 100, state: { code: 'STRONG_SHORT' }, convictionScore: 82,
    tradePlan: { direction: 'SHORT', stopLoss: 135, tp1: 90, tp2: 80 },
    metrics: { fundingRatePct: 0.01, oiChangePct: -2, zScore: -0.5, obiPct: 20 }
  }], { nowMs: t0, enableMl: true, monModel: fakeMon });
  assert.equal(store.openTrades[0].slCapped, true);
  assert.equal(store.openTrades[0].stopLoss, 115);

  // 2h later at -5% adverse move -> MonV2 cuts cleanly and records mlDecisions!
  const r2 = processScanIntoPaperStore(store, [{ symbol: 'MAGMAUSDT', price: 105 }], { nowMs: t0 + 2 * HOUR_MS, enableMl: true, monModel: fakeMon });
  assert.equal(r2.mlExits, 1);
  assert.equal(store.openTrades.length, 0);
  assert.equal(store.closedTrades[0].exitReason, 'ML_MON_V2_CUT');
  assert.equal(store.mlDecisions.length, 1);

  // M5 funding-flip cut after 4h underwater
  processScanIntoPaperStore(store, [{
    symbol: 'HUSDT', exchange: 'BINANCE', price: 100, state: { code: 'STRONG_LONG' }, convictionScore: 80,
    tradePlan: { direction: 'LONG', stopLoss: 86, tp1: 108, tp2: 118 },
    metrics: { fundingRatePct: -0.04, oiChangePct: 10, zScore: 0.2, obiPct: 30 }
  }], { nowMs: t0 + 3 * HOUR_MS, enableMl: true });
  const r3 = processScanIntoPaperStore(store, [{ symbol: 'HUSDT', price: 94 }], {
    nowMs: t0 + 8 * HOUR_MS, enableMl: true,
    liveTelemetryBySym: new Map([['HUSDT', { frBps: 3.5, dOi4Pct: -2 }]])
  });
  assert.equal(r3.mlExits, 1);
  assert.equal(store.closedTrades.at(-1).exitReason, 'ML_M5_FLIP_CUT');
});
