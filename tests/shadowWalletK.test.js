import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  classifyShortObSignal,
  detectPeakDropTrigger,
  recordShadowWalletKScan,
  getWalletKScorecard
} from '../src/backtest/shadowWalletK.js';

function makeCandles({ startClose = 100, peakHigh = 120, prevClose = 116, lastClose = 113, startTs = 1_700_000_000_000 }) {
  const arr = [];
  for (let i = 0; i < 98; i++) {
    let close = startClose;
    let high = startClose * 1.01;
    let low = startClose * 0.99;
    if (i === 95) { close = 117; high = peakHigh; low = 115; }
    else if (i === 96) { close = prevClose; high = 118; low = 115; } // dd from 120 = 3.33% < 5%
    else if (i === 97) { close = lastClose; high = 116; low = 112; } // dd from 120 = 5.83% >= 5%
    arr.push({ time: startTs + i * 900_000, open: close, high, low, close, volume: 1000 });
  }
  return arr;
}

test('classifyShortObSignal enforces SNIPER v2 MAXP (+10%, OB>=60, vol>=80, mom<95) and funding bounds', () => {
  assert.equal(
    classifyShortObSignal({ chg24Pct: 16, fundingRate: 0.0001, krutons: { ready: true, overboughtMR: 80, volScore: 85, momScore: 80 } }),
    null
  );
  assert.equal(
    classifyShortObSignal({ chg24Pct: 16, fundingRate: -0.0006, krutons: { ready: true, overboughtMR: 80, volScore: 85, momScore: 80 } }),
    null
  );
  // volScore 75 < 80 rejected
  assert.equal(
    classifyShortObSignal({ chg24Pct: 14, fundingRate: -0.0002, krutons: { ready: true, overboughtMR: 75, volScore: 75, momScore: 85 } }),
    null
  );
  // momScore 96 >= 95 rejected
  assert.equal(
    classifyShortObSignal({ chg24Pct: 14, fundingRate: -0.0002, krutons: { ready: true, overboughtMR: 75, volScore: 85, momScore: 96 } }),
    null
  );
  const prec = classifyShortObSignal({ chg24Pct: 13, fundingRate: -0.0002, krutons: { ready: true, overboughtMR: 65, volScore: 82, momScore: 92 } });
  assert.equal(prec.matchTag, 'SNIPER_V2_PREC');
  assert.equal(prec.tp2Pct, 22);

  const maxp = classifyShortObSignal({ chg24Pct: 10.5, fundingRate: -0.0002, krutons: { ready: true, overboughtMR: 62, volScore: 85, momScore: 90 } });
  assert.equal(maxp.matchTag, 'SNIPER_V2_MAXP');
  assert.equal(maxp.tp2Pct, 22);
});

test('Shadow Wallet K arms on -5% peak drop, confirms SNIPER v2, and closes TP2 cleanly', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'walletk-'));
  const storePath = path.join(tmpDir, 'paper_trades_wallet_k.json');
  const t0 = 1_700_000_000_000;
  const candles = makeCandles({ startTs: t0 });
  const barCloseMs = candles.at(-1).time + 900_000;

  assert.ok(detectPeakDropTrigger(candles, { useLastBar: true }));

  const baseSnap = {
    symbol: 'TESTUSDT',
    exchange: 'BINANCE',
    price: 113,
    quoteVolume24h: 20_000_000,
    fundingRate: -0.0002,
    nextFundingTimeMs: barCloseMs + 3_600_000,
    candles
  };
  const evalObj = { symbol: 'TESTUSDT', krutons: { ready: true, overboughtMR: 78, volScore: 85, momScore: 88, atrPct: 2.0 } };

  // 1) Arm at barCloseMs
  await recordShadowWalletKScan('binance', [baseSnap], [evalObj], { storePath, nowMs: barCloseMs, useLastBar: true });
  let card = await getWalletKScorecard(storePath);
  assert.equal(card.armedCount, 1);
  assert.equal(card.openCount, 0);

  // 2) Confirm after 15m hold -> opens SNIPER_V2_PREC trade sized at 10% risk / 33% cap
  await recordShadowWalletKScan('binance', [baseSnap], [evalObj], { storePath, nowMs: barCloseMs + 16 * 60_000, useLastBar: true });
  card = await getWalletKScorecard(storePath);
  assert.equal(card.openCount, 1);
  assert.equal(card.bothCount, 1);
  assert.equal(card.openTrades[0].matchTag, 'SNIPER_V2_PREC');
  assert.equal(card.openTrades[0].direction, 'SHORT');
  assert.ok(card.openTrades[0].marginUsd <= 330.01);

  // 3) Hit TP1 (-8%) then TP2 (-22%)
  const entry = card.openTrades[0].entryPrice;
  await recordShadowWalletKScan('binance', [{ ...baseSnap, price: entry * 0.91 }], [evalObj], { storePath, nowMs: barCloseMs + 40 * 60_000, useLastBar: true });
  card = await getWalletKScorecard(storePath);
  assert.equal(card.openCount, 1);
  assert.equal(card.openTrades[0].tp1Filled, true);

  await recordShadowWalletKScan('binance', [{ ...baseSnap, price: entry * 0.77 }], [evalObj], { storePath, nowMs: barCloseMs + 60 * 60_000, useLastBar: true });
  card = await getWalletKScorecard(storePath);
  assert.equal(card.openCount, 0);
  assert.equal(card.totalTrades, 1);
  assert.equal(card.recentClosed[0].exitReason, 'TP2');
  assert.ok(card.equity > 1000);

  await fs.rm(tmpDir, { recursive: true, force: true });
});
