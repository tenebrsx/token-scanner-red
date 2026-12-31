import assert from 'node:assert/strict';
import test from 'node:test';
import { SLSS_BOOKS, createEmptySlSsStore, evaluateSlSsBookStep } from '../src/backtest/shadowSlSsExecLab.js';

const HOUR = 3_600_000;
const makeSig = (sym, code, price, { exchange = 'BINANCE', frPct = 0.01, slPct = 0.05 } = {}) => ({
  symbol: sym,
  exchange,
  price,
  state: { code },
  metrics: { fundingRatePct: frPct, zScore: code === 'STRONG_SHORT' ? -1.5 : 1.5, fundingClock: 'c1' },
  tradePlan: code === 'STRONG_LONG'
    ? { stopLoss: price * (1 - slPct), tp1: price * 1.04, tp2: price * 1.09 }
    : { stopLoss: price * (1 + slPct), tp1: price * 0.96, tp2: price * 0.91 },
});

test('#53 STRONG_LONG pullback limit arms, fills on exact -1.5% touch, uses SL12/TP25 NO-BE', () => {
  const s = createEmptySlSsStore(1_000_000);
  const b53 = s.books.SL_LIM15_SL12TP25_48H;
  const t0 = 1_790_000_000_000;
  evaluateSlSsBookStep(b53, SLSS_BOOKS[1], [makeSig('AAAUSDT', 'STRONG_LONG', 100)], t0);
  assert.equal(b53.openTrades.length, 0);
  assert.equal(b53.pendingLimits.length, 1);
  assert.ok(Math.abs(b53.pendingLimits[0].limitPrice - 98.5) < 1e-6);

  // Price touches 98.5 -> fills at 98.5 with SL12 / TP25!
  evaluateSlSsBookStep(b53, SLSS_BOOKS[1], [makeSig('AAAUSDT', 'STRONG_LONG', 98.4)], t0 + HOUR);
  assert.equal(b53.openTrades.length, 1);
  assert.equal(b53.filledLimits, 1);
  assert.equal(b53.openTrades[0].entryPrice, 98.5);
  assert.ok(Math.abs(b53.openTrades[0].stopLoss - 98.5 * 0.88) < 1e-5);
  assert.ok(Math.abs(b53.openTrades[0].tp2 - 98.5 * 1.25) < 1e-5);
  assert.equal(b53.openTrades[0].useTp1Be, false);
});

test('#54 blocks fr <= -2bp while #53 allows it', () => {
  const s = createEmptySlSsStore(1_000_000);
  const t0 = 1_790_000_000_000;
  const sig = makeSig('NEGFUSDT', 'STRONG_LONG', 100, { frPct: -0.05 }); // -5bp
  evaluateSlSsBookStep(s.books.SL_LIM15_SL12TP25_48H, SLSS_BOOKS[1], [sig], t0);
  evaluateSlSsBookStep(s.books.SL_LIM15_FR_48H, SLSS_BOOKS[2], [sig], t0);
  assert.equal(s.books.SL_LIM15_SL12TP25_48H.pendingLimits.length, 1);
  assert.equal(s.books.SL_LIM15_FR_48H.pendingLimits.length, 0);
  assert.equal(s.books.SL_LIM15_FR_48H.skipReasons.FR_LE_NEG2, 1);
});

test('#55 inverts STRONG_SHORT to LONG with -1.0% limit and #56 skips MEXC', () => {
  const s = createEmptySlSsStore(1_000_000);
  const t0 = 1_790_000_000_000;
  const ssMexc = makeSig('MMMUSDT', 'STRONG_SHORT', 100, { exchange: 'MEXC' });
  const ssGate = makeSig('GGGUSDT', 'STRONG_SHORT', 100, { exchange: 'GATE' });
  evaluateSlSsBookStep(s.books.SS_INV_LONG_8H_LIM10, SLSS_BOOKS[3], [ssMexc, ssGate], t0);
  evaluateSlSsBookStep(s.books.SLSS_COMBO_EX_MEXC, SLSS_BOOKS[4], [ssMexc, ssGate], t0);

  assert.equal(s.books.SS_INV_LONG_8H_LIM10.pendingLimits.length, 2);
  assert.equal(s.books.SS_INV_LONG_8H_LIM10.pendingLimits[0].isLong, true);
  assert.ok(Math.abs(s.books.SS_INV_LONG_8H_LIM10.pendingLimits[0].limitPrice - 99) < 1e-6);
  assert.equal(s.books.SLSS_COMBO_EX_MEXC.pendingLimits.length, 1);
  assert.equal(s.books.SLSS_COMBO_EX_MEXC.pendingLimits[0].symbol, 'GGGUSDT');
  assert.equal(s.books.SLSS_COMBO_EX_MEXC.skipReasons.SKIP_MEXC, 1);
});

test('TIME_EXIT enforces 24h post-close cooldown and updates honestEquity040', () => {
  const s = createEmptySlSsStore(1_000_000);
  const b52 = s.books.SLSS_CTRL_BLIND;
  const t0 = 1_790_000_000_000;
  evaluateSlSsBookStep(b52, SLSS_BOOKS[0], [makeSig('CCCUSDT', 'STRONG_LONG', 100)], t0);
  assert.equal(b52.openTrades.length, 1);
  evaluateSlSsBookStep(b52, SLSS_BOOKS[0], [makeSig('CCCUSDT', 'STRONG_LONG', 100)], t0 + 8 * HOUR);
  assert.equal(b52.openTrades.length, 0);
  assert.equal(b52.closedTrades.length, 1);
  assert.equal(b52.closedTrades[0].exitReason, 'TIME_EXIT');
  assert.ok(b52.equity < 1000 && b52.honestEquity040 < 1000); // exact RT fee charged, zero phantom PnL!
});
