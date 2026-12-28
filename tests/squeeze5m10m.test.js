import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateSqueeze5m10mStep } from '../src/engine/strategies/squeeze5m10m.js';
import {
  recordShadowWalletSqueeze2Scan,
  getWalletSqueeze2Scorecard
} from '../src/backtest/shadowWalletSqueeze2.js';

const t0 = 1_700_000_000_000;
const b = (i, o, h, l, c, v = 1000) => ({ time: t0 + i * 300_000, open: o, high: h, low: l, close: c, volume: v });

test('evaluateSqueeze5m10mStep arms on 5m>=+5%, ignores <=+2% fade, confirms >+5% + fund<0 + uWick<=20%', () => {
  // 1. Below +5% -> NONE
  const r0 = evaluateSqueeze5m10mStep({
    bars5m: [b(0, 1.0, 1.045, 0.998, 1.04)],
    quoteVolume24h: 25_000_000,
    fundingRate: -0.0004,
    nowMs: t0 + 301_000
  });
  assert.equal(r0.action, 'NONE');

  // 2. +5.5% 5m candle -> ARM
  const rArm = evaluateSqueeze5m10mStep({
    bars5m: [b(0, 1.0, 1.06, 0.999, 1.055)],
    quoteVolume24h: 25_000_000,
    fundingRate: -0.0004,
    nowMs: t0 + 301_000
  });
  assert.equal(rArm.action, 'ARM');
  assert.equal(rArm.arm.armRet5mPct, 5.5);

  // 3. Fades to +1.8% on next 5m bar -> IGNORE_FADE
  const rFade = evaluateSqueeze5m10mStep({
    bars5m: [b(0, 1.0, 1.06, 0.999, 1.055), b(1, 1.055, 1.058, 1.015, 1.018)],
    quoteVolume24h: 25_000_000,
    fundingRate: -0.0004,
    currentArm: rArm.arm,
    nowMs: t0 + 601_000
  });
  assert.equal(rFade.action, 'IGNORE_FADE');
  assert.equal(rFade.arm, null);

  // 4. Positive funding blocks confirmation at 10m (stays tracking)
  const rPosFund = evaluateSqueeze5m10mStep({
    bars5m: [b(0, 1.0, 1.06, 0.999, 1.055), b(1, 1.055, 1.072, 1.052, 1.068)],
    quoteVolume24h: 25_000_000,
    fundingRate: 0.0001,
    currentArm: rArm.arm,
    nowMs: t0 + 601_000
  });
  assert.equal(rPosFund.action, 'UPDATE');
  assert.equal(rPosFund.arm.gates.fundOk, false);

  // 5. Negative funding + clean upper wick <= 20% + total > +5% -> CONFIRM_LONG
  const rLong = evaluateSqueeze5m10mStep({
    bars5m: [b(0, 1.0, 1.06, 0.999, 1.055), b(1, 1.055, 1.075, 1.052, 1.070)],
    quoteVolume24h: 25_000_000,
    fundingRate: -0.0005,
    currentArm: rArm.arm,
    nowMs: t0 + 601_000
  });
  assert.equal(rLong.action, 'CONFIRM_LONG');
  assert.equal(rLong.signal.windowMin, 10);
  assert.ok(rLong.signal.upperWickPct <= 20);
  assert.ok(rLong.signal.stopLoss < rLong.signal.entry);
  assert.ok(rLong.signal.tp1 > rLong.signal.entry);
});

test('Shadow Wallet S2 arms, opens on 10m confirm, scales TP1->BE, and closes TP2', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wallet-s2-'));
  const storePath = path.join(tmpDir, 's2.json');

  const baseSnap = (price) => ({
    symbol: 'SQZUSDT',
    exchange: 'BINANCE',
    price,
    quoteVolume24h: 25_000_000,
    fundingRate: -0.0005,
    nextFundingTimeMs: t0 + 3_600_000,
    candles: [{ open: 1.0, high: 1.07, low: 0.999, close: price, volume: 1000 }]
  });

  // Step 1: Arm on 5m +5.5%
  await recordShadowWalletSqueeze2Scan('binance', [baseSnap(1.055)], {
    storePath,
    nowMs: t0 + 301_000,
    bars5mBySym: new Map([['SQZUSDT', [b(0, 1.0, 1.06, 0.999, 1.055)]]])
  });
  let card = await getWalletSqueeze2Scorecard(storePath);
  assert.equal(card.watchlistEntries.length, 1);
  assert.equal(card.openCount, 0);

  // Step 2: Confirm at 10m (+7% total, neg fund, tight wick) -> OPENS LONG
  await recordShadowWalletSqueeze2Scan('binance', [baseSnap(1.070)], {
    storePath,
    nowMs: t0 + 601_000,
    bars5mBySym: new Map([['SQZUSDT', [b(0, 1.0, 1.06, 0.999, 1.055), b(1, 1.055, 1.075, 1.052, 1.070)]]])
  });
  card = await getWalletSqueeze2Scorecard(storePath);
  assert.equal(card.watchlistEntries.length, 0);
  assert.equal(card.openCount, 1);

  const tp1 = card.openTrades[0].tp1;
  const tp2 = card.openTrades[0].tp2;

  // Step 3: Hit TP1 -> moves SL to BE
  await recordShadowWalletSqueeze2Scan('binance', [baseSnap(tp1 * 1.002)], {
    storePath,
    nowMs: t0 + 1_200_000,
    bars5mBySym: new Map()
  });
  card = await getWalletSqueeze2Scorecard(storePath);
  assert.equal(card.openTrades[0].tp1Filled, true);
  assert.equal(card.openTrades[0].stopLoss, card.openTrades[0].entryPrice);

  // Step 4: Hit TP2 -> closes green
  await recordShadowWalletSqueeze2Scan('binance', [baseSnap(tp2 * 1.002)], {
    storePath,
    nowMs: t0 + 2_000_000,
    bars5mBySym: new Map()
  });
  card = await getWalletSqueeze2Scorecard(storePath);
  assert.equal(card.openCount, 0);
  assert.equal(card.totalTrades, 1);
  assert.ok(card.equity > 1000);

  await fs.rm(tmpDir, { recursive: true, force: true });
});
