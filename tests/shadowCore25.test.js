import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyCore25Store,
  evaluateCore25Signals,
  processCore25Tick,
  applyCore25Wicks1m,
  isCleanCryptoPerp
} from '../src/backtest/shadowCore25.js';

const HOUR_MS = 3_600_000;

test('CORE25 blocks TradFi tickers (incl. GPROSTOCKUSDT/MUUUSDT/SNXXUSDT) and keeps real alts', () => {
  assert.equal(isCleanCryptoPerp('SOLUSDT'), true);
  assert.equal(isCleanCryptoPerp('GPROSTOCKUSDT'), false);
  assert.equal(isCleanCryptoPerp('ZHIPUSTOCKUSDT'), false);
  assert.equal(isCleanCryptoPerp('MUUUSDT'), false);
  assert.equal(isCleanCryptoPerp('SNXXUSDT'), false);
  assert.equal(isCleanCryptoPerp('USDCUSDT'), false);
  assert.equal(isCleanCryptoPerp('BTCUSDT'), false);
});

test('CORE25 V3c enforces dRet24<0, S3_WF (no hammer, chg4<=-4, btc4<=-1, 0.65x slot), and PD greenBr>=25%', () => {
  const baseUni = {
    symbol: 'RIVERUSDT', price: 10, open1h: 9.8, high1h: 10.2, low1h: 9.7, close1h: 10,
    chg24hPct: 12, chg4hPct: 2, qv24Usd: 30e6, frBps: -8, dOi24Pct: 15, dOi6Pct: 8,
    rt0Pct: 35, dRet24Pct: -4, dRet6Pct: -1, wh0: 0.95, flPct: 5, greenBrPct: 50, btc4hPct: 0.5, atrPct: 4
  };
  assert.ok(evaluateCore25Signals(baseUni).some((s) => s.signal === 'UNI_dR0' && s.useDeadCut12 === true));
  assert.equal(evaluateCore25Signals({ ...baseUni, dRet24Pct: 1.5 }).some((s) => s.signal === 'UNI_dR0'), false);

  // S3_WF: NO hammer needed (open==low!), requires chg4<=-4, btc4<=-1, fl>=35, green 1h
  const baseS3 = {
    symbol: 'SKYAIUSDT', price: 1, open1h: 0.95, high1h: 1.01, low1h: 0.95, close1h: 1.0,
    chg24hPct: -24, chg4hPct: -6, qv24Usd: 12e6, frBps: 0, dOi24Pct: NaN, dOi6Pct: NaN,
    rt0Pct: 0, dRet24Pct: NaN, dRet6Pct: 0, wh0: 1, flPct: 38, greenBrPct: 15, btc4hPct: -1.8, atrPct: 5
  };
  assert.ok(evaluateCore25Signals(baseS3).some((s) => s.signal === 'S3_WF'));
  assert.equal(evaluateCore25Signals({ ...baseS3, flPct: 28 }).some((s) => s.signal === 'S3_WF'), false);
  assert.equal(evaluateCore25Signals({ ...baseS3, chg4hPct: -2 }).some((s) => s.signal === 'S3_WF'), false);
  assert.equal(evaluateCore25Signals({ ...baseS3, btc4hPct: -0.4 }).some((s) => s.signal === 'S3_WF'), false);

  const storeS3 = createEmptyCore25Store();
  processCore25Tick(storeS3, [baseS3], { nowMs: Date.UTC(2026, 11, 29), priceBySym: new Map([['SKYAIUSDT', 1]]), fundingBySym: new Map(), vixLevel: 18 });
  assert.equal(storeS3.books.CORE25_8_2X.openTrades.length, 1);
  assert.ok(Math.abs(storeS3.books.CORE25_8_2X.openTrades[0].marginUsd - 52) < 0.01); // 1000 * 0.08 * 0.65 = $52

  // VIX >= 22 half-scales S3_WF ($26 margin) and deterministic qv24-desc wins tie-breaks over alphabetical order!
  const storeVix = createEmptyCore25Store();
  const s3LowLiq = { ...baseS3, symbol: 'AAAAUSDT', qv24Usd: 12e6 };
  const s3HiLiq = { ...baseS3, symbol: 'ZZZZUSDT', qv24Usd: 250e6 };
  processCore25Tick(storeVix, [s3LowLiq, s3HiLiq], { nowMs: Date.UTC(2026, 11, 29), priceBySym: new Map([['AAAAUSDT', 1], ['ZZZZUSDT', 1]]), fundingBySym: new Map(), vixLevel: 26 });
  assert.equal(storeVix.books.CORE25_8_2X.openTrades[0].symbol, 'ZZZZUSDT');
  assert.ok(Math.abs(storeVix.books.CORE25_8_2X.openTrades[0].marginUsd - 26) < 0.01); // 1000 * 0.08 * 0.65 * 0.5 = $26

  const basePd = {
    symbol: 'LABUSDT', price: 2, open1h: 2.1, high1h: 2.12, low1h: 1.98, close1h: 2,
    chg24hPct: -8, chg4hPct: -2, qv24Usd: 25e6, frBps: 3, dOi24Pct: 12, dOi6Pct: 5,
    rt0Pct: 68, dRet24Pct: -3, dRet6Pct: -1, wh0: 1.1, flPct: 5, greenBrPct: 40, btc4hPct: 0.2, atrPct: 3
  };
  assert.ok(evaluateCore25Signals(basePd).some((s) => s.signal === 'PD_dR0'));
  assert.equal(evaluateCore25Signals({ ...basePd, dRet24Pct: 2 }).some((s) => s.signal === 'PD_dR0'), false);
  assert.equal(evaluateCore25Signals({ ...basePd, greenBrPct: 15 }).some((s) => s.signal === 'PD_dR0'), false);
});

test('CORE25 V3 DEADCUT 12h cuts stagnant UNI loser once at 12h (curR < -5 && mfe < 2) and ignores winners', () => {
  const store = createEmptyCore25Store();
  const t0 = Date.UTC(2026, 11, 29, 0, 0, 0);
  const uniSnap = {
    symbol: 'SOLUSDT', price: 100, open1h: 98, high1h: 101, low1h: 97, close1h: 100,
    chg24hPct: 10, chg4hPct: 2, qv24Usd: 50e6, frBps: -10, dOi24Pct: 14, dOi6Pct: 9,
    rt0Pct: 34, dRet24Pct: -5, dRet6Pct: -2, wh0: 0.9, flPct: 3, greenBrPct: 50, btc4hPct: 0.5, atrPct: 4
  };
  processCore25Tick(store, [uniSnap], { nowMs: t0, priceBySym: new Map([['SOLUSDT', 100]]), fundingBySym: new Map() });
  processCore25Tick(store, [], { nowMs: t0 + 12 * HOUR_MS, priceBySym: new Map([['SOLUSDT', 93]]), fundingBySym: new Map() });
  assert.equal(store.books.CORE25_8_2X.openTrades.length, 0);
  assert.equal(store.books.CORE25_8_2X.closedTrades[0].exitReason, 'DEAD_CUT_12H');

  // If MFE reached +2.5% first, DEADCUT 12h marks checked=true and does NOT cut at 12h!
  const store2 = createEmptyCore25Store();
  processCore25Tick(store2, [uniSnap], { nowMs: t0, priceBySym: new Map([['SOLUSDT', 100]]), fundingBySym: new Map() });
  processCore25Tick(store2, [], { nowMs: t0 + 2 * HOUR_MS, priceBySym: new Map([['SOLUSDT', 102.5]]), fundingBySym: new Map() });
  processCore25Tick(store2, [], { nowMs: t0 + 12 * HOUR_MS, priceBySym: new Map([['SOLUSDT', 93]]), fundingBySym: new Map() });
  assert.equal(store2.books.CORE25_8_2X.openTrades.length, 1);
  assert.equal(store2.books.CORE25_8_2X.openTrades[0].deadCutChecked, true);
});

test('CORE25 applies strict SL overshoot, post-entry funding rollover, M5 on UNI only, Limit -1% fill at 4h boundary, and MTM DD', () => {
  const store = createEmptyCore25Store();
  const t0 = Date.UTC(2026, 11, 29, 0, 0, 0);
  const uniSnap = {
    symbol: 'SOLUSDT', price: 100, open1h: 98, high1h: 101, low1h: 97, close1h: 100,
    chg24hPct: 10, qv24Usd: 50e6, frBps: -10, dOi24Pct: 14, dOi6Pct: 9,
    rt0Pct: 34, dRet24Pct: -5, dRet6Pct: -2, wh0: 0.9, flPct: 3, atrPct: 4
  };
  const p0 = new Map([['SOLUSDT', 100]]);
  const f0 = new Map([['SOLUSDT', { rate: -0.001, nextFundingTimeMs: t0 + 4 * HOUR_MS }]]);
  processCore25Tick(store, [uniSnap], { nowMs: t0, priceBySym: p0, fundingBySym: f0 });

  assert.equal(store.books.CORE25_8_2X.openTrades.length, 1);
  assert.equal(store.books.UNI_DR0_LIM1.pendingLimits.length, 1);
  assert.equal(store.books.UNI_DR0_LIM1.openTrades.length, 0);
  assert.equal(store.books.CORE25_8_2X.openTrades[0].fundingPnlUsd, 0);

  // Move to -6% @ exact +4h boundary: fills Limit -1% (#33), triggers funding rollover, cuts #30 via M5
  const t2 = t0 + 4 * HOUR_MS;
  const p1 = new Map([['SOLUSDT', 94]]);
  const f1 = new Map([['SOLUSDT', { rate: -0.001, nextFundingTimeMs: t0 + 8 * HOUR_MS }]]);
  processCore25Tick(store, [], { nowMs: t2, priceBySym: p1, fundingBySym: f1, dOi4BySym: new Map([['SOLUSDT', -12]]) });

  assert.equal(store.books.UNI_DR0_LIM1.openTrades.length, 1);
  assert.equal(store.books.UNI_DR0_LIM1.openTrades[0].entryPrice, 99);
  assert.equal(store.books.CORE25_8_2X.openTrades.length, 0);
  assert.equal(store.books.CORE25_8_2X.closedTrades.length, 1);
  assert.equal(store.books.CORE25_8_2X.closedTrades[0].exitReason, 'M5_CUT');
  assert.ok(store.books.CORE25_8_2X.closedTrades[0].fundingPnlUsd > 0);
  assert.ok(store.books.CORE25_8_2X.maxDrawdownPct > 0);

  // Crash #33 to 75 -> HARD_SL with 2% gap overshoot below 75!
  processCore25Tick(store, [], { nowMs: t2 + HOUR_MS, priceBySym: new Map([['SOLUSDT', 75]]), fundingBySym: f1 });
  assert.equal(store.books.UNI_DR0_LIM1.closedTrades.length, 1);
  assert.equal(store.books.UNI_DR0_LIM1.closedTrades[0].exitReason, 'HARD_SL');
  assert.ok(store.books.UNI_DR0_LIM1.closedTrades[0].exitPrice < 75);
});

test('CORE25 1m wick grader checks SL before TP on same bar and fills Limit -1%', () => {
  const store = createEmptyCore25Store();
  const t0 = Date.UTC(2026, 11, 29, 1, 0, 0);
  const uniSnap = {
    symbol: 'ETHUSDT', price: 100, open1h: 98, high1h: 101, low1h: 97, close1h: 100,
    chg24hPct: 12, qv24Usd: 50e6, frBps: -9, dOi24Pct: 15, dOi6Pct: 9,
    rt0Pct: 33, dRet24Pct: -4, dRet6Pct: -1, wh0: 0.9, flPct: 4, atrPct: 4
  };
  processCore25Tick(store, [uniSnap], { nowMs: t0, priceBySym: new Map([['ETHUSDT', 100]]), fundingBySym: new Map() });
  store.books.CORE25_8_2X.openTrades[0].fundingPnlUsd = 1.25;
  const bars = new Map([['ETHUSDT', [[t0, 100, 140, 83, 110]]]]);
  const touched = applyCore25Wicks1m(store, bars, { nowMs: t0 + 60_000 });
  assert.ok(touched >= 2);
  assert.equal(store.books.CORE25_8_2X.closedTrades.length, 1);
  assert.equal(store.books.CORE25_8_2X.closedTrades[0].exitReason, 'HARD_SL_1M');
  assert.equal(store.books.CORE25_8_2X.realizedFundingUsd, 1.25);
  assert.ok(Math.abs((store.books.CORE25_8_2X.realizedPriceUsd + store.books.CORE25_8_2X.realizedFundingUsd) - (store.books.CORE25_8_2X.equity - 1000)) < 0.01);
  assert.ok(store.books.CORE25_8_2X.closedTrades[0].exitPrice < 84);
  assert.equal(store.books.UNI_DR0_LIM1.openTrades.length, 1);
  assert.equal(store.books.UNI_DR0_LIM1.openTrades[0].entryPrice, 99);
  assert.equal(store.books.UNI_DR0_LIM1.openTrades[0].useDeadCut12, true);
  assert.equal(store.books.UNI_DR0_LIM1.openTrades[0].deadCutChecked, false);
});
