import test from 'node:test';
import assert from 'node:assert/strict';
import { processScanIntoWalletC } from '../src/backtest/shadowWalletC.js';

function emptyCStore() {
  return {
    startedAt: new Date().toISOString(),
    openTrades: [],
    closedTrades: [],
    watchlist: {},
    watchlistCooldowns: {},
    fundArmed: {},
    fundCooldowns: {},
    posPreCooldowns: {},
    lastFundingMeta: {}
  };
}

test('processScanIntoWalletC excludeStates blocks WATCHLIST_SHORT arming/firing without affecting default Wallet C or valid STRONG_SHORT', () => {
  const nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);
  const tokens = [
    {
      symbol: 'PUMPUSDT',
      exchange: 'okx',
      price: 1.0,
      change24hPct: 30,
      convictionScore: 80,
      state: { code: 'SQUEEZE_TRAP' },
      metrics: { zScore: 2.5, oiUsd: 5_000_000, volRegime: { atr: 0.03 } }
    },
    {
      symbol: 'WEAKUSDT',
      exchange: 'okx',
      price: 10.0,
      change24hPct: -4,
      convictionScore: 85,
      state: { code: 'STRONG_SHORT' },
      metrics: { zScore: -1.5, spotCvdSlope: -20, volRegime: { atr: 0.3 } },
      tradePlan: { direction: 'SHORT', stopLoss: 10.5, tp1: 9.5, tp2: 9.0 }
    }
  ];

  // Default Wallet C arms PUMPUSDT watchlist + opens WEAKUSDT STRONG_SHORT
  const defStore = emptyCStore();
  processScanIntoWalletC(defStore, tokens, { nowMs });
  assert.ok(defStore.watchlist.PUMPUSDT, 'Default Wallet C must continue arming WATCHLIST_SHORT');
  assert.equal(defStore.openTrades.length, 1);
  assert.equal(defStore.openTrades[0].symbol, 'WEAKUSDT');

  // Wallet C-Core skips WATCHLIST_SHORT arming completely while still opening WEAKUSDT STRONG_SHORT
  const coreStore = emptyCStore();
  processScanIntoWalletC(coreStore, tokens, { nowMs, excludeStates: ['WATCHLIST_SHORT', 'POS_FUND_PRE'] });
  assert.equal(Object.keys(coreStore.watchlist).length, 0, 'C-Core must not arm WATCHLIST_SHORT');
  assert.equal(coreStore.openTrades.length, 1);
  assert.equal(coreStore.openTrades[0].state, 'STRONG_SHORT');

  // Also ensure excluded main state is ignored if passed in excludeStates
  const skipSsStore = emptyCStore();
  processScanIntoWalletC(skipSsStore, tokens, { nowMs, excludeStates: ['WATCHLIST_SHORT', 'STRONG_SHORT'] });
  assert.equal(skipSsStore.openTrades.length, 0);
});
