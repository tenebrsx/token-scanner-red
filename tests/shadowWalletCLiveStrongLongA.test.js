import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  loadWalletCStore,
  saveWalletCStore,
  processScanIntoWalletC,
  recordShadowWalletCScan,
  buildLiveWalletCScorecard
} from '../src/backtest/shadowWalletC.js';

function emptyStore() {
  return {
    startedAt: '2026-12-30T00:00:00.000Z',
    openTrades: [],
    closedTrades: [],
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
    lastBreadthGreenPct: 50
  };
}

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'walletc-sl-a-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('live Wallet C accepts every STRONG_LONG like Wallet A (no Spot/Z/OI/Funding filter) and skips 1.8x ATR cap', async () => {
  await withTempDir(async (dir) => {
    const storePath = path.join(dir, 'wallet_c.json');
    await saveWalletCStore(emptyStore(), storePath);

    // Would be REJECTED by old Wallet C filter (spotCvd=95 >= 90, zScore=0.4 < 1.0, oiChangePct=2 < 10, fundingRatePct=0.025 > 0.01)
    // and raw SL is 8% away while 1.8x ATR is only 1.8% away!
    const res = await recordShadowWalletCScan('binance', [
      {
        symbol: 'WALLETASLUSDT',
        exchange: 'MEXC',
        price: 100,
        change24hPct: 12,
        convictionScore: 77,
        state: { code: 'STRONG_LONG' },
        metrics: { spotCvdSlope: 95, zScore: 0.4, oiChangePct: 2, fundingRatePct: 0.025, volRegime: { atr: 1.0 } },
        tradePlan: { direction: 'LONG', stopLoss: 92, tp1: 104, tp2: 108 }
      },
      // Oversized 25% raw SL -> capped at Wallet A's 15% cap (85.0)
      {
        symbol: 'CAP15SLUSDT',
        exchange: 'GATE',
        price: 100,
        change24hPct: 20,
        convictionScore: 80,
        state: { code: 'STRONG_LONG' },
        metrics: { spotCvdSlope: 12, zScore: 0.2, oiChangePct: 1, fundingRatePct: 0.02, volRegime: { atr: 1.0 } },
        tradePlan: { direction: 'LONG', stopLoss: 75, tp1: 110, tp2: 120 }
      }
    ], { storePath });

    assert.equal(res.opened, 2);
    const store = await loadWalletCStore(storePath);
    const t1 = store.openTrades.find((t) => t.symbol === 'WALLETASLUSDT');
    const t2 = store.openTrades.find((t) => t.symbol === 'CAP15SLUSDT');

    assert.equal(t1.strongLongMode, 'WALLET_A');
    assert.equal(t1.stopLoss, 92, 'Must keep raw SL 92 instead of clamping to 1.8x ATR (98.2)');
    assert.equal(t1.slCapped, false);
    assert.equal(t1.rawStopLoss, 92);

    assert.equal(t2.strongLongMode, 'WALLET_A');
    assert.equal(t2.stopLoss, 85, 'Must cap oversized SL at Wallet A 15% limit');
    assert.equal(t2.slCapped, true);
    assert.equal(t2.rawStopLoss, 75);

    const card = buildLiveWalletCScorecard(store);
    assert.equal(card.walletAStrongLongMode, true);
    assert.equal(card.watchlistShortEnabled, false);
    assert.match(card.name, /Wallet A STRONG_LONG/);
  });
});

test('Wallet-A-mode STRONG_LONG skips Profit Lock, NEAR_EXHAUSTION trail, and FORCE_EXIT, exiting via TP1->BE / TP2 / SL_CAP_15', () => {
  const store = emptyStore();
  const t0 = Date.UTC(2026, 11, 30, 0, 0, 0);

  processScanIntoWalletC(store, [
    {
      symbol: 'RUNUSDT',
      exchange: 'MEXC',
      price: 100,
      change24hPct: 10,
      convictionScore: 78,
      state: { code: 'STRONG_LONG' },
      metrics: { spotCvdSlope: 15, zScore: 0.5, oiChangePct: 1, fundingRatePct: 0.02, volRegime: { atr: 2.0 } },
      tradePlan: { direction: 'LONG', stopLoss: 94, tp1: 103, tp2: 110 }
    },
    {
      symbol: 'BIGSLUSDT',
      exchange: 'MEXC',
      price: 100,
      change24hPct: 15,
      convictionScore: 79,
      state: { code: 'STRONG_LONG' },
      metrics: { spotCvdSlope: 15, zScore: 0.5, oiChangePct: 1, fundingRatePct: 0.02, volRegime: { atr: 2.0 } },
      tradePlan: { direction: 'LONG', stopLoss: 70, tp1: 110, tp2: 120 }
    }
  ], { nowMs: t0, walletAStrongLongMode: true });

  assert.equal(store.openTrades.length, 2);

  // Move RUNUSDT to +2.5x ATR (105): TP1 fills (BE=100), Profit Lock MUST NOT activate!
  processScanIntoWalletC(store, [
    { symbol: 'RUNUSDT', exchange: 'MEXC', price: 105, state: { code: 'FORCE_EXIT' }, metrics: { spotCvdSlope: -20 } },
    { symbol: 'BIGSLUSDT', exchange: 'MEXC', price: 100, state: { code: 'NEUTRAL' }, metrics: { spotCvdSlope: 0 } }
  ], { nowMs: t0 + 60_000, walletAStrongLongMode: true });

  const run = store.openTrades.find((t) => t.symbol === 'RUNUSDT');
  assert.ok(run, 'FORCE_EXIT must not close Wallet-A STRONG_LONG');
  assert.equal(run.tp1Filled, true);
  assert.equal(run.lockActive, false, 'Profit Lock must stay disabled on Wallet-A STRONG_LONG');
  assert.equal(run.stopLoss, 100, 'SL moves to breakeven (entryPrice) on TP1');

  // Two NEAR_EXHAUSTION scans must not trail stop above breakeven
  for (let i = 2; i <= 3; i++) {
    processScanIntoWalletC(store, [
      { symbol: 'RUNUSDT', exchange: 'MEXC', price: 105, state: { code: 'NEAR_EXHAUSTION' }, metrics: { spotCvdSlope: -10, structure: { lastHigherLow: 103 } } }
    ], { nowMs: t0 + i * 60_000, walletAStrongLongMode: true });
  }
  assert.equal(store.openTrades.find((t) => t.symbol === 'RUNUSDT').stopLoss, 100);
  assert.equal(store.openTrades.find((t) => t.symbol === 'RUNUSDT').trailed, false);

  // Pull back to 100 -> BE_STOP; BIGSLUSDT hits 85 -> SL_CAP_15
  processScanIntoWalletC(store, [
    { symbol: 'RUNUSDT', exchange: 'MEXC', price: 100, state: { code: 'NEUTRAL' }, metrics: {} },
    { symbol: 'BIGSLUSDT', exchange: 'MEXC', price: 85, state: { code: 'NEUTRAL' }, metrics: {} }
  ], { nowMs: t0 + 4 * 60_000, walletAStrongLongMode: true });

  assert.equal(store.openTrades.length, 0);
  assert.equal(store.closedTrades.find((t) => t.symbol === 'RUNUSDT').exitReason, 'BE_STOP');
  assert.equal(store.closedTrades.find((t) => t.symbol === 'BIGSLUSDT').exitReason, 'SL_CAP_15');
});
