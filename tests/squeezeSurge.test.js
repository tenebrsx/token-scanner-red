import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateSqueezeSurge15m } from '../src/engine/strategies/squeezeSurge15m.js';
import {
  getWalletSqueezeScorecard,
  recordShadowWalletSqueezeScan
} from '../src/backtest/shadowWalletSqueeze.js';

function makeSurgeSnapshot(price = 1.12, overrides = {}) {
  const now = Date.now();
  const prevBar = {
    time: now - 900_000,
    open: 1.0,
    high: 1.13,
    low: 0.995,
    close: 1.11, // +11% gain, upperWick = 0.02 / 0.135 = 14.8% (<= 20%)
    volume: 5_000_000
  };
  const liveBar = { time: now, open: 1.11, high: price * 1.01, low: 1.10, close: price, volume: 800_000 };
  return {
    symbol: 'SQZUSDT',
    exchange: 'BINANCE',
    price,
    quoteVolume24h: 45_000_000,
    candles: [prevBar, liveBar],
    fundingRate: -0.0005, // -0.05% -> +25
    oiUsd: 18_000_000,
    retailLongRatioPct: 41, // <= 45 -> +25
    topTraderLongShortRatio: 1.35, // >= 1.2 -> +15
    spotCvdSlope: 28,
    perpCvdSlope: 19,
    orderBook: { bids: [[price * 0.999, 5000]], asks: [[price * 1.001, 4000]] },
    ...overrides
  };
}

test('evaluateSqueezeSurge15m scores, gates, and flags real feeds accurately', () => {
  const res = evaluateSqueezeSurge15m(makeSurgeSnapshot());
  assert.equal(res.enter, true);
  assert.equal(res.score, 100); // 25 + 25 + 25 + 15 + 10
  assert.equal(res.tier75, true);
  assert.equal(res.fundNegUw20, true);
  assert.equal(res.dataFlags.hasSpotData, true);
  assert.equal(res.dataFlags.hasOrderBook, true);
  assert.equal(res.dataFlags.hasOiData, true);
  assert.ok(res.stopLoss < res.entry && res.tp1 > res.entry && res.tp2 > res.tp1);

  // Below +8% surge rejected
  const flat = makeSurgeSnapshot(1.03, {
    candles: [
      { time: Date.now() - 900_000, open: 1.0, high: 1.03, low: 0.99, close: 1.02, volume: 1_000_000 },
      { time: Date.now(), open: 1.02, high: 1.03, low: 1.01, close: 1.03, volume: 500_000 }
    ]
  });
  const rej = evaluateSqueezeSurge15m(flat);
  assert.equal(rej.enter, false);
  assert.ok(rej.vetoes.includes('BELOW_SURGE_THRESHOLD'));

  // Low volume rejected
  const lowVol = evaluateSqueezeSurge15m(makeSurgeSnapshot(1.12, { quoteVolume24h: 2_000_000 }));
  assert.equal(lowVol.enter, false);
  assert.ok(lowVol.vetoes.includes('LOW_VOLUME_24H'));

  // Weak squeeze score rejected when funding positive + retail long + ugly wick
  const weak = makeSurgeSnapshot(1.12, {
    fundingRate: 0.0005,
    retailLongRatioPct: 72,
    topTraderLongShortRatio: 0.85,
    candles: [
      { time: Date.now() - 900_000, open: 1.0, high: 1.25, low: 1.0, close: 1.09, volume: 5_000_000 },
      { time: Date.now(), open: 1.09, high: 1.12, low: 1.08, close: 1.12, volume: 500_000 }
    ]
  });
  const weakRes = evaluateSqueezeSurge15m(weak);
  assert.equal(weakRes.enter, false);
  assert.ok(weakRes.score < 70);
});

test('Shadow Wallet S opens on surge, scales TP1->BE, closes TP2, and reports subsets', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wallet-squeeze-test-'));
  const storePath = path.join(tmpDir, 'wallet_squeeze.json');
  try {
    const t0 = Date.UTC(2026, 11, 27, 4, 0, 0);
    const snap0 = makeSurgeSnapshot(1.12);
    await recordShadowWalletSqueezeScan('binance', [snap0], { storePath, nowMs: t0 });

    let sc = await getWalletSqueezeScorecard(storePath);
    assert.equal(sc.openCount, 1);
    assert.equal(sc.seenCandidates, 1);
    assert.equal(sc.openTrades[0].tier75, true);
    assert.equal(sc.openTrades[0].fundNegUw20, true);
    const { tp1, tp2, entryPrice } = sc.openTrades[0];

    // Cross TP1 -> moves stop to BE
    await recordShadowWalletSqueezeScan('binance', [makeSurgeSnapshot(tp1 * 1.01)], { storePath, nowMs: t0 + 60_000 });
    sc = await getWalletSqueezeScorecard(storePath);
    assert.equal(sc.openCount, 1);
    assert.equal(sc.openTrades[0].tp1Filled, true);
    assert.equal(sc.openTrades[0].stopLoss, entryPrice);

    // Cross TP2 -> closes as winning trade
    await recordShadowWalletSqueezeScan('binance', [makeSurgeSnapshot(tp2 * 1.01)], { storePath, nowMs: t0 + 120_000 });
    sc = await getWalletSqueezeScorecard(storePath);
    assert.equal(sc.openCount, 0);
    assert.equal(sc.totalTrades, 1);
    assert.equal(sc.wins, 1);
    assert.ok(sc.realizedUsd > 0);
    assert.equal(sc.recentClosed[0].exitReason, 'TP2_HIT');
    assert.equal(sc.subsets.tier75.wins, 1);
    assert.equal(sc.subsets.fundNegUw20.wins, 1);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
