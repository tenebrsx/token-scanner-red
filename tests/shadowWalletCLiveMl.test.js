import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  loadWalletCStore,
  saveWalletCStore,
  recordShadowWalletCScan,
  buildLiveWalletCScorecard
} from '../src/backtest/shadowWalletC.js';

function makeClosedHistory(n = 30) {
  const arr = [];
  const t0 = Date.UTC(2026, 11, 20, 0, 0, 0);
  for (let i = 0; i < n; i++) {
    const win = i % 2 === 0;
    arr.push({
      id: `C-HIST-${i}`,
      symbol: `COIN${i}USDT`,
      exchange: i % 3 === 0 ? 'MEXC' : 'BINANCE',
      state: i % 4 === 0 ? 'STRONG_LONG' : 'CAPITULATION_FLIP',
      direction: 'LONG',
      convictionScore: 78,
      entryTime: new Date(t0 + i * 3600_000).toISOString(),
      exitTime: new Date(t0 + (i + 2) * 3600_000).toISOString(),
      entryPrice: 10,
      initialStopLoss: 9,
      stopLoss: 9,
      netPnlPct: win ? 3.5 : -4.2,
      pnlUsd: win ? 10.5 : -12.6,
      marginUsd: 100,
      leverage: 3,
      notionalUsd: 300,
      exitReason: win ? 'TP2_HIT' : 'HARD_SL',
      snapshotMetrics: {
        fundingRatePct: win ? 0.005 : -0.05,
        oiChangePct: win ? 8 : -5,
        spotCvdSlope: win ? 20 : 5,
        perpCvdSlope: win ? 18 : 10,
        zScore: win ? 1.2 : -0.5,
        obiPct: i % 3 === 0 ? 0 : 12
      }
    });
  }
  return arr;
}

test('live Wallet C fits online ML brain, saves snapshotMetrics, executes M5 flip cut, and logs mlDecisions', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'walletc-ml-'));
  try {
    const storePath = path.join(dir, 'wallet_c.json');
    const entryIso = new Date(Date.now() - 5 * 3600_000).toISOString();
    await saveWalletCStore({
      startedAt: '2026-12-26T00:00:00.000Z',
      openTrades: [{
        id: 'C-TESTML-1',
        symbol: 'TESTMLUSDT',
        exchange: 'MEXC',
        state: 'STRONG_LONG',
        strongLongMode: 'WALLET_A',
        direction: 'LONG',
        convictionScore: 78,
        entryTime: entryIso,
        entryPrice: 100,
        lastPrice: 94,
        stopLoss: 85,
        initialStopLoss: 85,
        rawStopLoss: 80,
        slCapped: true,
        tp1: 105,
        tp2: 112,
        atr: 2,
        tp1Filled: false,
        marginUsd: 100,
        leverage: 3,
        notionalUsd: 300,
        snapshotMetrics: { fundingRatePct: 0.005, oiChangePct: 12, spotCvdSlope: 18, perpCvdSlope: 20, zScore: 1.1, obiPct: 0 }
      }],
      closedTrades: makeClosedHistory(30),
      watchlist: {},
      watchlistCooldowns: {},
      watchlistFiresCount: 0,
      fundArmed: {},
      fundCooldowns: {},
      fundUnwindFiresCount: 0,
      posPreCooldowns: {},
      posPreFiresCount: 0,
      lastFundingMeta: {},
      thesisExitsCount: 0,
      profitLocksCount: 0,
      breadthSkipsCount: 0,
      floorGuardSkipsCount: 0,
      shortSlCapsCount: 0,
      lastBreadthGreenPct: 50,
      mlBrain: null,
      mlDecisions: [],
      mlExitsCount: 0
    }, storePath);

    const res = await recordShadowWalletCScan('binance', [
      {
        symbol: 'TESTMLUSDT', exchange: 'MEXC', price: 93, state: { code: 'STRONG_LONG' },
        metrics: { spotCvdSlope: 5, fundingRatePct: 0.02, oiChangePct: -12, volRegime: { atr: 2 } }
      },
      {
        symbol: 'NEWMLUSDT', exchange: 'BINANCE', price: 50, change24hPct: 10, convictionScore: 79,
        state: { code: 'STRONG_LONG' },
        metrics: { fundingRatePct: 0.004, fundingVelocityPct: 0.001, oiChangePct: 7, spotCvdSlope: 16, perpCvdSlope: 22, zScore: 1.3, orderBook: { obiPct: 15 }, volRegime: { atr: 1.5 } },
        quadrant: { code: 'REAL_MOMENTUM' },
        tradePlan: { direction: 'LONG', stopLoss: 46, tp1: 52, tp2: 55 }
      }
    ], {
      storePath,
      monModelLoader: async () => null,
      breadthLoader: async () => ({ flPct: 20, brPct: 80 }),
      telemetryFetcher: async () => new Map([['TESTMLUSDT', { frBps: 4.5, dOi4Pct: -14.2, priceSource: 'binance_1m' }]])
    });

    assert.equal(res.mlExits, 1);
    assert.equal(res.closed, 1);
    assert.equal(res.opened, 1);

    const after = await loadWalletCStore(storePath);
    assert.equal(after.mlBrain?.ready, true, 'ML brain must cold-start on Wallet C closedTrades (>=25)');
    assert.equal(after.mlExitsCount, 1);
    assert.equal(after.mlDecisions.length, 1);
    assert.equal(after.mlDecisions[0].exitReason, 'ML_M5_FLIP_CUT');
    assert.equal(after.closedTrades.at(-1).exitReason, 'ML_M5_FLIP_CUT');

    const newTrade = after.openTrades.find((t) => t.symbol === 'NEWMLUSDT');
    assert.ok(newTrade?.snapshotMetrics, 'Must persist snapshotMetrics for ML feature vector');
    assert.equal(newTrade.snapshotMetrics.obiPct, 15);
    assert.equal(newTrade.snapshotMetrics.quadrant, 'REAL_MOMENTUM');

    const card = buildLiveWalletCScorecard(after);
    assert.equal(card.mlEnabled, true);
    assert.equal(card.mlBrain.ready, true);
    assert.equal(card.mlDecisions.length, 1);
    assert.equal(card.mlExitsCount, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
