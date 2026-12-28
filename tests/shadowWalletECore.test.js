import test from 'node:test';
import assert from 'node:assert/strict';
import { processScanIntoWalletE } from '../src/backtest/shadowWalletE.js';

function emptyStore() {
  return {
    startedAt: '2026-12-28T00:00:00.000Z',
    openTrades: [],
    closedTrades: [],
    fundArmed: {},
    fundCooldowns: {},
    posPreCooldowns: {},
    lossCooldowns: {},
    lastFundingMeta: {},
    waterfallSkipsCount: 0
  };
}

function makeTok(symbol, code, direction, change24hPct, price = 10) {
  return {
    symbol,
    exchange: 'GATE',
    price,
    change24hPct,
    state: { code },
    convictionScore: 78,
    metrics: { volRegime: { atr: price * 0.02 }, spotCvdSlope: 0, structure: {} },
    tradePlan: {
      direction,
      stopLoss: direction === 'SHORT' ? price * 1.05 : price * 0.95,
      tp1: direction === 'SHORT' ? price * 0.94 : price * 1.06,
      tp2: direction === 'SHORT' ? price * 0.88 : price * 1.12
    }
  };
}

test('Wallet E-Core vetoes FLIP_SHORT and waterfall shorts (24h < -15%) while keeping frozen Wallet E defaults intact', () => {
  const nowMs = Date.UTC(2026, 11, 28, 6, 0, 0);
  const tokens = [
    makeTok('FLIPUSDT', 'FLIP_SHORT', 'SHORT', -5),
    makeTok('WFUSDT', 'STRONG_SHORT', 'SHORT', -18.5),
    makeTok('OKSHORTUSDT', 'STRONG_SHORT', 'SHORT', -7.0),
    makeTok('CAPLONGUSDT', 'CAPITULATION_FLIP', 'LONG', -22.0)
  ];

  // Frozen Wallet E (default options): opens FLIP_SHORT, waterfall SHORT, normal SHORT, and CAPITULATION_FLIP
  const frozen = emptyStore();
  processScanIntoWalletE(frozen, tokens, { nowMs, btc1hPct: 0 });
  assert.deepEqual(
    frozen.openTrades.map((t) => t.symbol).sort(),
    ['CAPLONGUSDT', 'FLIPUSDT', 'OKSHORTUSDT', 'WFUSDT']
  );

  // Isolated E-Core challenger: vetoes FLIP_SHORT and r24 < -15% SHORT; keeps normal SHORT & LONG
  const core = emptyStore();
  processScanIntoWalletE(core, tokens, {
    nowMs,
    btc1hPct: 0,
    excludeStates: ['FLIP_SHORT', 'POS_FUND_PRE'],
    shortChange24hFloorPct: -15
  });
  assert.deepEqual(
    core.openTrades.map((t) => t.symbol).sort(),
    ['CAPLONGUSDT', 'OKSHORTUSDT']
  );
  assert.equal(core.waterfallSkipsCount, 1);
});
