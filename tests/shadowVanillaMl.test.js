import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyVanillaMlStore,
  processVanillaMlTick
} from '../src/backtest/shadowVanillaMl.js';

const HOUR_MS = 3_600_000;

const fakeMonModel = {
  schema: 'wallet_a_monitor_v2',
  threshold: 0.55,
  features: ['curR_atr'],
  mu: [0],
  sd: [1],
  b0: 0,
  w: [-5] // deeply negative curR triggers high P(SL) >= 0.55
};

test('Vanilla ML mirrors entries read-only, caps SL at 15% in #36/#37, and tracks SL-before-TP 1m wicks', () => {
  const store = createEmptyVanillaMlStore();
  const t0 = Date.UTC(2026, 11, 29, 0, 0, 0);
  const vt = {
    id: 'MAGMAUSDT-1',
    symbol: 'MAGMAUSDT',
    exchange: 'MEXC',
    state: 'STRONG_SHORT',
    direction: 'SHORT',
    convictionScore: 82,
    entryTime: new Date(t0).toISOString(),
    entryPrice: 100,
    lastPrice: 100,
    initialStopLoss: 135, // uncapped 35% SL!
    stopLoss: 135,
    tp1: 90,
    tp2: 80,
    tp1Filled: false,
    snapshotMetrics: { fundingRatePct: 0.01, oiChangePct: -2, zScore: -0.5, obiPct: 20 }
  };

  processVanillaMlTick(store, [vt], { nowMs: t0, priceBySym: new Map([['MAGMAUSDT', 100]]) });
  assert.equal(store.books.VANILLA_MIRROR_BLIND.openTrades[0].slDistPct, 35);
  assert.equal(store.books.VANILLA_ML_MONITOR.openTrades[0].slDistPct, 15);
  assert.equal(store.books.VANILLA_ML_MONITOR.openTrades[0].slCapped, true);
  assert.equal(store.books.VANILLA_ML_24H_SURG.openTrades[0].useTp1Be, false);

  // Wick hits BOTH 115 capped SL and 80 TP2 on same 1m bar -> #36/#37 check SL first (SL_CAP_15); #35 uncapped 35% SL hits TP2!
  const bars = new Map([['MAGMAUSDT', [[t0, 100, 118, 78, 105]]]]);
  processVanillaMlTick(store, [vt], { nowMs: t0 + 60_000, bars1mBySym: bars });
  assert.equal(store.books.VANILLA_ML_MONITOR.closedTrades.length, 1);
  assert.equal(store.books.VANILLA_ML_MONITOR.closedTrades[0].exitReason, 'SL_CAP_15');
  assert.equal(store.books.VANILLA_ML_MONITOR.slCapExits, 1);
  assert.equal(store.books.VANILLA_MIRROR_BLIND.closedTrades[0].exitReason, 'TP2_HIT');
});

test('Vanilla ML MonV2 early cut reconciles exact counterfactual savedVsBlindPct when #35 closes', () => {
  const store = createEmptyVanillaMlStore();
  const t0 = Date.UTC(2026, 11, 29, 0, 0, 0);
  const vt = {
    id: 'SOLUSDT-1',
    symbol: 'SOLUSDT',
    exchange: 'BINANCE',
    state: 'STRONG_LONG',
    direction: 'LONG',
    convictionScore: 80,
    entryTime: new Date(t0).toISOString(),
    entryPrice: 100,
    lastPrice: 100,
    initialStopLoss: 88,
    stopLoss: 88,
    tp1: 110,
    tp2: 120,
    tp1Filled: false,
    snapshotMetrics: { fundingRatePct: -0.02, oiChangePct: 12, zScore: 0.4, obiPct: 35 }
  };

  processVanillaMlTick(store, [vt], { nowMs: t0, priceBySym: new Map([['SOLUSDT', 100]]), monModel: fakeMonModel });
  // 2h later trade dips to 95 (-5%) -> fakeMonModel P(SL) >= 0.55 cuts #36/#37 immediately!
  processVanillaMlTick(store, [vt], { nowMs: t0 + 2 * HOUR_MS, priceBySym: new Map([['SOLUSDT', 95]]), monModel: fakeMonModel });
  assert.equal(store.books.VANILLA_MIRROR_BLIND.openTrades.length, 1);
  assert.equal(store.books.VANILLA_ML_MONITOR.closedTrades[0].exitReason, 'MON_V2_CUT');
  assert.equal(store.books.VANILLA_ML_MONITOR.monV2Exits, 1);
  assert.equal(store.books.VANILLA_ML_MONITOR.closedTrades[0].savedVsBlindPct, null);

  // At 3h, price crashes through 88 SL -> #35 closes worse (~-14%), so savedVsBlindPct > 0!
  processVanillaMlTick(store, [vt], { nowMs: t0 + 3 * HOUR_MS, priceBySym: new Map([['SOLUSDT', 87]]), monModel: fakeMonModel });
  assert.equal(store.books.VANILLA_MIRROR_BLIND.closedTrades.length, 1);
  assert.ok(store.books.VANILLA_ML_MONITOR.closedTrades[0].savedVsBlindPct > 5);
  assert.equal(store.books.VANILLA_ML_MONITOR.savedCount, 1);
  assert.equal(store.books.VANILLA_ML_MONITOR.cutWinnerCount, 0);
});

test('Vanilla ML M5 flip cuts underwater trade after 4h when funding flips against position', () => {
  const store = createEmptyVanillaMlStore();
  const t0 = Date.UTC(2026, 11, 29, 0, 0, 0);
  const vt = {
    id: 'DOGEUSDT-1',
    symbol: 'DOGEUSDT',
    exchange: 'BINANCE',
    state: 'CAPITULATION_FLIP',
    direction: 'LONG',
    convictionScore: 76,
    entryTime: new Date(t0).toISOString(),
    entryPrice: 100,
    lastPrice: 100,
    initialStopLoss: 80,
    stopLoss: 80,
    tp1: 112,
    tp2: 125,
    tp1Filled: false
  };
  processVanillaMlTick(store, [vt], { nowMs: t0, priceBySym: new Map([['DOGEUSDT', 100]]) });
  // 5h later down -6% with funding flipped positive (+3bp) -> M5_FLIP_CUT fires on #36/#37, NOT #35!
  processVanillaMlTick(store, [vt], {
    nowMs: t0 + 5 * HOUR_MS,
    priceBySym: new Map([['DOGEUSDT', 94]]),
    fundingBySym: new Map([['DOGEUSDT', { rate: 0.0003, nextFundingTimeMs: t0 + 8 * HOUR_MS }]])
  });
  assert.equal(store.books.VANILLA_MIRROR_BLIND.openTrades.length, 1);
  assert.equal(store.books.VANILLA_ML_MONITOR.closedTrades[0].exitReason, 'M5_FLIP_CUT');
  assert.equal(store.books.VANILLA_ML_24H_SURG.closedTrades[0].exitReason, 'M5_FLIP_CUT');
  assert.equal(store.books.VANILLA_ML_MONITOR.m5Exits, 1);
});

test('Vanilla ML #37 holds past 8h without TP1->BE while #35/#36 exit at 8h', () => {
  const store = createEmptyVanillaMlStore();
  const t0 = Date.UTC(2026, 11, 29, 0, 0, 0);
  const vt = {
    id: 'ADAUSDT-1',
    symbol: 'ADAUSDT',
    exchange: 'BINANCE',
    state: 'CAPITULATION_FLIP',
    direction: 'LONG',
    convictionScore: 75,
    entryTime: new Date(t0).toISOString(),
    entryPrice: 100,
    lastPrice: 100,
    initialStopLoss: 88,
    stopLoss: 88,
    tp1: 108,
    tp2: 125,
    tp1Filled: false
  };
  processVanillaMlTick(store, [vt], { nowMs: t0, priceBySym: new Map([['ADAUSDT', 100]]) });
  processVanillaMlTick(store, [vt], { nowMs: t0 + 2 * HOUR_MS, priceBySym: new Map([['ADAUSDT', 109]]) });
  assert.equal(store.books.VANILLA_MIRROR_BLIND.openTrades[0].tp1Filled, true);
  assert.equal(store.books.VANILLA_MIRROR_BLIND.openTrades[0].stopLoss, 100);
  assert.equal(store.books.VANILLA_ML_24H_SURG.openTrades[0].tp1Filled, false);
  assert.equal(store.books.VANILLA_ML_24H_SURG.openTrades[0].stopLoss, 88);

  processVanillaMlTick(store, [vt], { nowMs: t0 + 8 * HOUR_MS, priceBySym: new Map([['ADAUSDT', 103]]) });
  assert.equal(store.books.VANILLA_MIRROR_BLIND.closedTrades.length, 1);
  assert.equal(store.books.VANILLA_ML_MONITOR.closedTrades.length, 1);
  assert.equal(store.books.VANILLA_ML_24H_SURG.openTrades.length, 1); // holds up to 24h!
});
