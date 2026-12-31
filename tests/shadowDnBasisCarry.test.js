import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DN_BOOKS,
  computeL2Vwap,
  createEmptyDnStore,
  evaluateDnBookStep,
} from '../src/backtest/shadowDnBasisCarry.js';

const HOUR = 3_600_000;

test('computeL2Vwap calculates exact multi-level VWAP and slippage bps', () => {
  const res = computeL2Vwap([[100, 3], [101, 10]], 500);
  // $300 @ 100 (qty 3) + $200 @ 101 (qty 1.980198...) -> vwap = 500 / 4.980198 = 100.3976...
  assert.ok(res.fullFill);
  assert.equal(res.top, 100);
  assert.ok(Math.abs(res.vwap - 500 / (3 + 200 / 101)) < 1e-6);
  assert.ok(res.slipBps > 39 && res.slipBps < 40.5);
});

test('100 -> 120 -> 100 equal-coin qty round trip produces zero phantom basis P&L', () => {
  const store = createEmptyDnStore(1_000_000);
  const def = DN_BOOKS[0];
  const book = store.books[def.id];
  const mkt = (px, r8h = -0.0080, basis0 = -0.02, spSpr = 10) => new Map([['TESTUSDT', {
    sym: 'TESTUSDT', isMargin: true, ivH: 4, r8h, nextFundingTime: 0,
    perpMark: px, perpBid: px * (1 + basis0), perpAsk: px * (1 + basis0), perpMid: px * (1 + basis0),
    spotBid: px, spotAsk: px, spotMid: px, basis0, perpSpreadBps: 0, spotSpreadBps: spSpr, perpQv24: 20_000_000,
  }]]);

  const t0 = 1_790_000_000_000;
  evaluateDnBookStep(book, def, mkt(100), t0);
  assert.equal(book.openPositions.length, 1);
  // Spike both legs to 120 (perp stays -2% basis)
  evaluateDnBookStep(book, def, mkt(120), t0 + HOUR);
  assert.equal(book.openPositions.length, 1);
  // Return to 100 and trigger TIME exit at 96h
  evaluateDnBookStep(book, def, mkt(100), t0 + 96 * HOUR);
  assert.equal(book.openPositions.length, 0);
  assert.equal(book.closedTrades.length, 1);
  const tr = book.closedTrades[0];
  assert.equal(tr.basisPnlUsd, 0);
  assert.ok(tr.feeRtUsd > 0 && tr.bor100Usd > 0);
  assert.ok(tr.netB100Usd < 0); // strictly costs only, zero phantom profit!
});

test('funding settlement dedupes minute buckets and ignores pre-entry events; SP20 filters wide spreads', () => {
  const store = createEmptyDnStore(1_000_000);
  const b49 = store.books.DN_N50_B1_CAP50_96;
  const b51 = store.books.DN_N50_B1_SP20_CAP50;
  const t0 = 1_790_000_000_000;
  const mk = (spSpr) => new Map([['WIDEUSDT', {
    sym: 'WIDEUSDT', isMargin: true, ivH: 4, r8h: -0.0080, nextFundingTime: 0,
    perpMark: 1, perpBid: 0.98, perpAsk: 0.98, perpMid: 0.98,
    spotBid: 1, spotAsk: 1, spotMid: 1, basis0: -0.02, perpSpreadBps: 0, spotSpreadBps: spSpr, perpQv24: 20_000_000,
  }]]);

  evaluateDnBookStep(b49, DN_BOOKS[0], mk(45), t0);
  evaluateDnBookStep(b51, DN_BOOKS[2], mk(45), t0);
  assert.equal(b49.openPositions.length, 1);
  assert.equal(b51.openPositions.length, 0); // blocked by live spotSpread > 20bp!
  assert.equal(b51.skipReasons.SPREAD_GT_20BP, 1);

  const fMap = new Map([['WIDEUSDT', [
    { fundingTime: t0 - 1000, fundingRate: -0.01, markPrice: 0.98, ivH: 4 },       // pre-entry: ignored!
    { fundingTime: t0 + 4 * HOUR, fundingRate: -0.005, markPrice: 0.98, ivH: 4 }, // valid: credited ONCE
    { fundingTime: t0 + 4 * HOUR + 500, fundingRate: -0.005, markPrice: 0.98, ivH: 4 }, // duplicate same minute!
    { fundingTime: t0 + 8 * HOUR, fundingRate: -0.0002, markPrice: 0.98, ivH: 4 }, // r8h=-4bp > -10bp -> FUND_FLIP!
  ]]]);
  evaluateDnBookStep(b49, DN_BOOKS[0], mk(45), t0 + 8 * HOUR + 60_000, { fundingBySym: fMap });
  assert.equal(b49.openPositions.length, 0);
  assert.equal(b49.closedTrades.length, 1);
  assert.equal(b49.closedTrades[0].reason, 'FUND_FLIP');
  assert.equal(b49.closedTrades[0].fundingCount, 2);
});

test('SPOT_CAP50 and BASIS_SL15 trigger emergency exits honestly', () => {
  const store = createEmptyDnStore(1_000_000);
  const b1 = store.books.DN_N50_B1_CAP50_96;
  const b2 = store.books.DN_N100_B1_CAP50_168;
  const t0 = 1_790_000_000_000;
  const entry = new Map([['SQZUSDT', {
    sym: 'SQZUSDT', isMargin: true, ivH: 4, r8h: -0.0150, nextFundingTime: 0,
    perpMark: 0.98, perpBid: 0.98, perpAsk: 0.98, perpMid: 0.98,
    spotBid: 1, spotAsk: 1, spotMid: 1, basis0: -0.02, perpSpreadBps: 0, spotSpreadBps: 5, perpQv24: 20_000_000,
  }]]);
  evaluateDnBookStep(b1, DN_BOOKS[0], entry, t0);
  evaluateDnBookStep(b2, DN_BOOKS[1], entry, t0);

  // b1 hits spot +55% (perp follows +52% -> basis fine, but SPOT_CAP50 MUST fire!)
  const capHit = new Map([['SQZUSDT', {
    sym: 'SQZUSDT', isMargin: true, ivH: 4, r8h: -0.0150, nextFundingTime: 0,
    perpMark: 1.50, perpBid: 1.50, perpAsk: 1.50, perpMid: 1.50,
    spotBid: 1.55, spotAsk: 1.55, spotMid: 1.55, basis0: -0.03, perpSpreadBps: 0, spotSpreadBps: 5, perpQv24: 20_000_000,
  }]]);
  evaluateDnBookStep(b1, DN_BOOKS[0], capHit, t0 + HOUR);
  assert.equal(b1.closedTrades[0].reason, 'SPOT_CAP50');

  // b2 hits -18% basis blowout while spot only +36% -> BASIS_SL15 MUST fire!
  const bslHit = new Map([['SQZUSDT', {
    sym: 'SQZUSDT', isMargin: true, ivH: 4, r8h: -0.0150, nextFundingTime: 0,
    perpMark: 0.98, perpBid: 0.98, perpAsk: 0.98, perpMid: 0.98,
    spotBid: 1.36, spotAsk: 1.36, spotMid: 1.36, basis0: -0.28, perpSpreadBps: 0, spotSpreadBps: 5, perpQv24: 20_000_000,
  }]]);
  evaluateDnBookStep(b2, DN_BOOKS[1], bslHit, t0 + HOUR);
  assert.equal(b2.closedTrades[0].reason, 'BASIS_SL15');
  assert.ok(b2.closedTrades[0].netB100Usd < 0);
  assert.ok(b2.equityB365 <= b2.equityB200 && b2.equityB200 <= b2.equity);
});
