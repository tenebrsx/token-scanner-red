import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyLongLab3043Store,
  evaluate3043Signals,
  evaluateR17CliffGuard,
  evaluateR18SuiteOn15m,
  processLongLab3043Tick
} from '../src/backtest/shadowLongLab3043.js';

const M1 = 60_000;
const HOUR = 3_600_000;

const fakeMonModel = {
  schema: 'wallet_a_monitor_v2',
  threshold: 0.55,
  features: ['curR_atr'],
  mu: [0],
  sd: [1],
  b0: 0,
  w: [-5]
};

function makeCandles(n, { base = 100, step = 0, range = 2 } = {}) {
  const arr = [];
  let px = base;
  for (let i = 0; i < n; i++) {
    px += step;
    arr.push({ time: i * 900_000, open: px, high: px + range / 2, low: px - range / 2, close: px + 0.1, volume: 1000, quoteVolume: 100_000 });
  }
  return arr;
}

test('3043 rules: C1, C2, S1 match v4_3 prereg thresholds & block high/vetoed states', () => {
  const tokC1 = {
    symbol: 'C1USDT', exchange: 'BINANCE', price: 100, longScore: 72, shortScore: 40,
    state: { code: 'HOLD_TRAIL' }, quadrant: { code: 'REAL_MOMENTUM' }, vetoes: [],
    metrics: { fundingRatePct: 0.02, spotCvdSlope: 12, perpCvdSlope: 6, oiChangePct: 0.5, vwap: 98, structure: { bosBullish: false, trend: 'UPTREND' }, volRegime: { isSqueeze: false } }
  };
  assert.deepEqual(evaluate3043Signals(tokC1), { c1: true, c2: false, s1: false, missingForC: false });

  // Blocked high state (SQUEEZE_TRAP) kills C1 & C2
  assert.equal(evaluate3043Signals({ ...tokC1, state: { code: 'SQUEEZE_TRAP' } }).c1, false);

  // C2 pre-BOS (longScore=68, aboveVwap, UPTREND, perpCVD>=5, OI>=1%)
  const tokC2 = {
    ...tokC1, longScore: 68, quadrant: { code: 'CHOP' },
    metrics: { ...tokC1.metrics, oiChangePct: 1.5, oiDivergenceBearish: false }
  };
  assert.equal(evaluate3043Signals(tokC2).c1, false);
  assert.equal(evaluate3043Signals(tokC2).c2, true);

  // S1 short (shortScore>=72, belowVwap, airPocket, spotCVD<=-6)
  const tokS1 = {
    symbol: 'S1USDT', exchange: 'BINANCE', price: 95, longScore: 30, shortScore: 73,
    state: { code: 'CHOP_NO_TRADE' }, vetoes: [],
    metrics: { fundingRatePct: 0.01, spotCvdSlope: -8, vwap: 100, volumeProfile: { inAirPocket: true }, structure: { bosBearish: false } }
  };
  assert.equal(evaluate3043Signals(tokS1).s1, true);
  assert.equal(evaluate3043Signals({ ...tokS1, vetoes: [{ code: 'VETO_SQUEEZE_TRAP' }] }).s1, false);

  // Missing fundingRate fails closed
  assert.equal(evaluate3043Signals({ ...tokC1, metrics: { ...tokC1.metrics, fundingRatePct: null } }).missingForC, true);
});

test('R17 cliff guard uses tightened [ft - 1m, ft + 1m) window & defers until ft + 1m', () => {
  const ft = Date.UTC(2026, 11, 30, 8, 0, 0);
  // ft - 3m NOT deferred (per 329c OOS tightening!)
  assert.equal(evaluateR17CliffGuard(ft - 3 * M1, { prevFundingRate: -0.001, nextFundingTimeMs: ft }).deferred, false);
  // ft - 30s DEFERRED to ft + 1m
  const d = evaluateR17CliffGuard(ft - 30_000, { prevFundingRate: -0.001, nextFundingTimeMs: ft });
  assert.equal(d.deferred, true);
  assert.equal(d.clearAtMs, ft + M1);
  // Mild rate (-2bp > -5bp threshold) NOT deferred
  assert.equal(evaluateR17CliffGuard(ft - 30_000, { prevFundingRate: -0.0002, nextFundingTimeMs: ft }).deferred, false);
  // ft + 1m cleared
  assert.equal(evaluateR17CliffGuard(ft + M1, { prevFundingRate: -0.001, nextFundingTimeMs: ft }).deferred, false);
});

test('R18 15m proxy detects H1 vol compression, H3 neg-fund ignition, H4 SFP-low cleanly', () => {
  // H1: 288 bars (first 240 range=10, last 48 range=2 -> atr12/atr72 <= 0.65), final bar breaks hi24 with 2x qv
  const cH1 = makeCandles(288, { base: 100, step: 0, range: 10 });
  for (let i = 240; i < 288; i++) cH1[i] = { time: i * 900_000, open: 100, high: 101, low: 99, close: 100.5, volume: 2000, quoteVolume: 200_000 };
  cH1[287] = { time: 287 * 900_000, open: 100.5, high: 108, low: 100.2, close: 107.5, volume: 5000, quoteVolume: 500_000 };
  const h1Hits = evaluateR18SuiteOn15m(
    { price: 107.5, quoteVolume24h: 20e6, metrics: { btcRelativeStrengthPct: 3.5, fundingRatePct: 0.01 } },
    { candles: cH1 }
  );
  assert.ok(h1Hits.includes('H1_VOL_COMP_RS_BREAK'));

  // H3: negative funding <= -3bp, quiet 2h, OI+3%, 2.5x avg vol breakout
  const cH3 = makeCandles(70, { base: 100, step: 0, range: 1 });
  cH3[69] = { time: 69 * 900_000, open: 100, high: 102.5, low: 99.8, close: 102.2, volume: 4000, quoteVolume: 400_000 };
  const h3Hits = evaluateR18SuiteOn15m(
    { price: 102.2, quoteVolume24h: 20e6, metrics: { fundingRatePct: -0.05, oiChangePct: 3.0, spotCvdSlope: 5 } },
    { candles: cH3 }
  );
  assert.ok(h3Hits.includes('H3_NEG_FUND_QUIET_IGNITION'));

  // H4: sweep below 6h low, snap back above low*1.001, clv>=0.70, vol >= 2.5x avg
  const cH4 = makeCandles(100, { base: 100, step: 0, range: 2 });
  cH4[99] = { time: 99 * 900_000, open: 99.5, high: 101.2, low: 97.5, close: 101.0, volume: 5000, quoteVolume: 500_000 };
  const h4Hits = evaluateR18SuiteOn15m(
    { price: 101.0, quoteVolume24h: 20e6, metrics: { fundingRatePct: 0.01 } },
    { candles: cH4 }
  );
  assert.ok(h4Hits.includes('H4_SFP_LOW_SWEEP'));
});

test('Full-engine copy #42-#48 applies SL_CAP_15, MonV2 cut, dual 0.12%/0.40% accounting, R17 cliff deferral, and FNG>=40 gate', () => {
  const ft = Date.UTC(2026, 11, 30, 8, 0, 0);
  const store = createEmptyLongLab3043Store(ft - 30_000);

  // Token 1: C1 early 72 signal right inside R17 cliff window (fr=-8bp, ft-30s)
  const tokC1 = {
    symbol: 'CLIFFUSDT', exchange: 'BINANCE', price: 100, convictionScore: 73, longScore: 73, shortScore: 40,
    state: { code: 'HOLD_TRAIL' }, quadrant: { code: 'REAL_MOMENTUM' }, vetoes: [],
    metrics: { fundingRatePct: -0.08, fundingClock: { nextFundingTimeMs: ft }, spotCvdSlope: 14, perpCvdSlope: 8, oiChangePct: 2, vwap: 98, structure: { bosBullish: true, trend: 'UPTREND', lastHigherLow: 60 }, volRegime: { isSqueeze: false, atr: 15 } },
    tradePlan: { direction: 'LONG', stopLoss: 65, tp1: 112, tp2: 125 } // uncapped 35% SL -> capped to 15%!
  };
  // Token 2: H3 R18 setup while FNG=13 (<40)
  const cH3 = makeCandles(70, { base: 100, step: 0, range: 1 });
  cH3[69] = { time: 69 * 900_000, open: 100, high: 102.5, low: 99.8, close: 102.2, volume: 4000, quoteVolume: 400_000 };
  const tokH3 = {
    symbol: 'H3USDT', exchange: 'BINANCE', price: 102.2, quoteVolume24h: 20e6, convictionScore: 60, longScore: 60, shortScore: 40,
    state: { code: 'CHOP_NO_TRADE' }, vetoes: [],
    metrics: { fundingRatePct: -0.05, fundingClock: { nextFundingTimeMs: ft + 8 * HOUR }, oiChangePct: 3.0, spotCvdSlope: 5, structure: { lastHigherLow: 95 }, volRegime: { atr: 2 } },
    tradePlan: { direction: 'WAIT' }
  };

  processLongLab3043Tick(store, [tokC1, tokH3], {
    snapshotsBySym: new Map([['H3USDT', { candles: cH3 }]]),
    nowMs: ft - 30_000,
    monModel: fakeMonModel,
    fngNow: 13,
    fngSource: 'test'
  });

  // #43 enters immediately (no cliff guard) with SL capped at 15% (85, not 65!)
  assert.equal(store.books.L43_3043_C1_EARLY72_ML.openTrades.length, 1);
  assert.equal(store.books.L43_3043_C1_EARLY72_ML.openTrades[0].slCapped, true);
  assert.equal(store.books.L43_3043_C1_EARLY72_ML.openTrades[0].stopLoss, 85);

  // #46 defers CLIFFUSDT until ft + 1m!
  assert.equal(store.books.L46_3043_COMBO_R17_CLIFF.openTrades.length, 0);
  assert.equal(store.books.L46_3043_COMBO_R17_CLIFF.pendingCliffEntries.length, 1);
  assert.equal(store.books.L46_3043_COMBO_R17_CLIFF.cliffDeferrals, 1);

  // #47 takes H3USDT unconditionally; #48 skips H3USDT because FNG=13 < 40!
  assert.equal(store.books.L47_R18_SUITE_R17_ML.openTrades.length, 1);
  assert.equal(store.books.L47_R18_SUITE_R17_ML.openTrades[0].state, 'H3_NEG_FUND_QUIET_IGNITION');
  assert.equal(store.books.L48_R18_FNG40_R17_ML.openTrades.length, 0);
  assert.equal(store.books.L48_R18_FNG40_R17_ML.skippedByFng, 1);

  // Advance to ft + 1m -> #46 fills deferred CLIFFUSDT cleanly!
  processLongLab3043Tick(store, [{ ...tokC1, price: 99 }], {
    nowMs: ft + M1,
    monModel: fakeMonModel,
    fngNow: 13
  });
  assert.equal(store.books.L46_3043_COMBO_R17_CLIFF.openTrades.length, 1);
  assert.equal(store.books.L46_3043_COMBO_R17_CLIFF.openTrades[0].cliffDeferred, true);
  assert.equal(store.books.L46_3043_COMBO_R17_CLIFF.openTrades[0].entryPrice, 99);
  assert.equal(store.books.L46_3043_COMBO_R17_CLIFF.cliffFilled, 1);

  // Advance 2h with CLIFFUSDT red (-5%) -> MonV2 active ML close-writer cuts #43 and logs dual 0.12%/0.40% P&L!
  processLongLab3043Tick(store, [{ ...tokC1, price: 95 }], {
    nowMs: ft + 2 * HOUR,
    monModel: fakeMonModel,
    fngNow: 13
  });
  const cl = store.books.L43_3043_C1_EARLY72_ML.closedTrades;
  assert.equal(cl.length, 1);
  assert.equal(cl[0].exitReason, 'ML_MON_V2_CUT');
  assert.ok(cl[0].honestNetPct < cl[0].netPnlPct, '0.40% honest fee must always be strictly worse than 0.12% parity');
  assert.equal(store.books.L43_3043_C1_EARLY72_ML.mlExits, 1);
});
