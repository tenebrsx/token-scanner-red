import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  evaluateStrongLong5LTrend,
  evaluateStrongLongSuite,
  evaluateStrongLongV3Combo
} from '../src/engine/strategies/strongLong.js';
import {
  hydrateTapeSnapshot,
  listLiveTapeDays,
  readLiveTapeDay,
  recordLiveTapeCycle
} from '../src/engine/liveTape.js';
import { evaluateToken } from '../src/engine/stateMachine.js';
import { verifyLiveTapeParity } from '../src/backtest/replayLiveTape.js';

function makeBullPullbackCandles(count = 60, startPrice = 100) {
  const now = Date.now();
  const candles = [];
  let p = startPrice;
  for (let i = 0; i < count; i++) {
    const t = now - (count - i) * 15 * 60_000;
    const isPrev2 = i === count - 3;
    const isPrev = i === count - 2;
    const isLast = i === count - 1;
    let open = p;
    let close = p * 1.0012;
    let high = close * 1.012;
    let low = open * 0.988;

    if (isPrev2) {
      open = p;
      low = p * 0.97;
      close = p * 0.996;
      high = p * 1.008;
    } else if (isPrev) {
      // Higher low + long lower demand wick + small body near EMA20/VWAP
      open = p * 0.998;
      close = p * 1.003;
      low = p * 0.975; // higher low than isPrev2
      high = p * 1.011;
    } else if (isLast) {
      open = p * 1.003;
      close = p * 1.009;
      low = p * 0.998;
      high = p * 1.015;
    }

    candles.push({
      time: t,
      open: Number(open.toPrecision(6)),
      high: Number(high.toPrecision(6)),
      low: Number(low.toPrecision(6)),
      close: Number(close.toPrecision(6)),
      volume: 500_000
    });
    p = close;
  }
  return candles;
}

test('Shared Strong Long evaluators produce deterministic signals, vetoes, and dataFlags', () => {
  const candles = makeBullPullbackCandles(60, 100);
  const price = candles.at(-1).close;
  const snap = {
    symbol: 'TESTUSDT',
    exchange: 'BINANCE',
    price,
    change24hPct: 11.5,
    quoteVolume24h: 85_000_000,
    candles,
    fundingRate: -0.0001,
    oiUsd: 40_000_000,
    oiChangePct: 2.5,
    spotCvdSlope: 24,
    perpCvdSlope: 18,
    retailLongRatioPct: 48,
    btcRelativeStrengthPct: 7.5,
    orderBook: { bids: [[price * 0.999, 1000]], asks: [[price * 1.001, 800]] }
  };

  const trend = evaluateStrongLong5LTrend(snap, { btcChange1hPct: 0.2, btcChange4hPct: 0.8, btcChange24hPct: 4.0 });
  assert.equal(trend.enter, true);
  assert.ok(trend.score >= 60);
  assert.ok(trend.stopLoss < price && trend.tp1 > price && trend.tp2 > trend.tp1);
  assert.equal(trend.dataFlags.hasSpotData, true);
  assert.equal(trend.dataFlags.hasOrderBook, true);
  assert.equal(trend.dataFlags.hasOiData, true);

  const v3 = evaluateStrongLongV3Combo(snap, { btcChange1hPct: 0.2, btcChange4hPct: 0.8, btcChange24hPct: 4.0, btcAboveEma14d: true });
  assert.equal(v3.enter, true);
  assert.ok(v3.stopLoss < price && v3.tp2 > v3.tp1);

  // Hard veto check: BTC risk-off blocks entry
  const vetoed = evaluateStrongLong5LTrend(snap, { btcChange4hPct: -3.0 });
  assert.equal(vetoed.enter, false);
  assert.ok(vetoed.vetoes.includes('BTC_RISK_OFF'));
});

test('Live tape records multi-member jsonl.gz and replays with 100% parity', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'live-tape-test-'));
  try {
    const candles = makeBullPullbackCandles(60, 50);
    const price = candles.at(-1).close;
    const snap = {
      symbol: 'PARITYUSDT',
      exchange: 'BINANCE',
      price,
      change24hPct: 9.2,
      quoteVolume24h: 65_000_000,
      candles,
      fundingRate: 0.0,
      oiUsd: 25_000_000,
      oiChangePct: 1.8,
      spotCvdSlope: 22,
      perpCvdSlope: 16,
      retailLongRatioPct: 51,
      btcRelativeStrengthPct: 6.1,
      orderBook: { bids: [[price * 0.998, 2000]], asks: [[price * 1.002, 1800]] }
    };

    const ev = { ...evaluateToken(snap), strongLong: evaluateStrongLongSuite(snap) };
    const t1 = Date.UTC(2026, 11, 27, 1, 0, 0);
    const t2 = Date.UTC(2026, 11, 27, 1, 1, 0);

    const r1 = await recordLiveTapeCycle({ source: 'binance', snapshots: [snap], evaluated: [ev], dir: tmpDir, nowMs: t1, bypassDedupe: true });
    const r2 = await recordLiveTapeCycle({ source: 'binance', snapshots: [snap], evaluated: [ev], dir: tmpDir, nowMs: t2, bypassDedupe: true });
    assert.equal(r1.recorded, true);
    assert.equal(r2.recorded, true);

    const days = await listLiveTapeDays(tmpDir);
    assert.equal(days.length, 1);
    assert.equal(days[0].date, '2026-12-27');

    const cycles = await readLiveTapeDay('2026-12-27', tmpDir);
    assert.equal(cycles.length, 2);

    const hydrated = hydrateTapeSnapshot(cycles[0].entries[0].snapshot);
    assert.equal(hydrated.candles.length, 60);

    const parity = await verifyLiveTapeParity({ date: '2026-12-27', dir: tmpDir });
    assert.equal(parity.cycles, 2);
    assert.equal(parity.totalTokens, 2);
    assert.equal(parity.stateParityPct, 100);
    assert.equal(parity.scoreParityPct, 100);
    assert.equal(parity.trend5LParityPct, 100);
    assert.equal(parity.v3ComboParityPct, 100);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
