import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  A_LAB_BOOKS,
  computeOiChg4hPct,
  computePhysicsSizeMult,
  computeWaldSprt,
  computeBettingEProcess,
  oiStoreKey,
  parseBinanceBreadthTickers,
  parseOkxBreadthTickers,
  parseGateBreadthTickers,
  parseBinanceOiHist,
  parseOkxOiHist,
  extractWalletAMlFeatures,
  scoreWalletAMl,
  scoreCapSlHazard,
  scoreMonitorV2,
  computeConvictionTilt,
  computeArmorSizeMult,
  loadWalletALabStore,
  saveWalletALabStore,
  processScanIntoWalletALab,
  buildWalletALabScorecard
} from '../src/backtest/shadowWalletALab.js';

const MODEL_PATH = path.resolve('models/wallet_a_ml_shadow.json');

function makeToken({
  symbol = 'SOLUSDT',
  code = 'FLIP_SHORT',
  direction = 'SHORT',
  price = 100,
  atr = 3,
  fundPct = -0.05, // -5 bp!
  oiChangePct = -4,
  change24hPct = 18,
  quoteVolume24h = 20_000_000,
  nextFundingTimeMs = 1_798_500_000_000
} = {}) {
  const sl = direction === 'SHORT' ? price + atr * 2 : price - atr * 2;
  const tp1 = direction === 'SHORT' ? price - atr * 1.5 : price + atr * 1.5;
  const tp2 = direction === 'SHORT' ? price - atr * 3.2 : price + atr * 3.2;
  return {
    symbol,
    exchange: 'OKX',
    price,
    change24hPct,
    quoteVolume24h,
    convictionScore: 72,
    state: { code },
    tradePlan: { direction, stopLoss: sl, tp1, tp2 },
    metrics: {
      fundingRatePct: fundPct,
      oiChangePct,
      btcRelativeStrengthPct: change24hPct - 1,
      volRegime: { atr },
      fundingClock: { nextFundingTimeMs }
    }
  };
}

test('Wallet A-Lab isolates 26 books, enforces TradFi exclusion, routes A_REBORN/A_MON_1/SS_INV_WATCH accurately', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alab-'));
  const storePath = path.join(dir, 'a_lab.json');
  const store = await loadWalletALabStore(storePath);
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  // TradFi stock perps must be blocked; BTCUSDT allowed!
  const d1 = processScanIntoWalletALab(store, [
    makeToken({ symbol: 'GPROUSDT', code: 'FLIP_SHORT', fundPct: -0.05 }),
    makeToken({ symbol: 'GPROSTOCKUSDT', code: 'FLIP_SHORT', fundPct: -0.05 }),
    makeToken({ symbol: 'SOLUSDT', code: 'FLIP_SHORT', fundPct: -0.05, price: 100, atr: 3 }),
    makeToken({ symbol: 'DOGEUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -8, price: 0.20, atr: 0.01 }),
    makeToken({ symbol: 'AVAXUSDT', code: 'STRONG_SHORT', direction: 'SHORT', price: 25, atr: 1 })
  ], { nowMs: t0 });

  assert.equal(d1.skippedTradFi, 2);
  // A_REBORN: SOLUSDT (FS fund<0 TAKER), DOGEUSDT (CAP oi<0 pending LIM 10m FB)
  assert.equal(store.books.A_REBORN.openTrades.length, 1);
  assert.equal(store.books.A_REBORN.openTrades[0].symbol, 'SOLUSDT');
  assert.equal(store.books.A_REBORN.openTrades[0].stopLoss, 118); // 100 + 6*3
  assert.equal(store.books.A_REBORN.openTrades[0].tp1, 0);
  assert.equal(store.books.A_REBORN.pendingLimits.length, 1);
  assert.equal(store.books.A_REBORN.pendingLimits[0].symbol, 'DOGEUSDT');

  // A_MON_1: SOLUSDT (FS -5bp in [-10,0), 8h TP1/TP2), DOGEUSDT pending LIM 10m
  assert.equal(store.books.A_MON_1.openTrades[0].symbol, 'SOLUSDT');
  assert.ok(store.books.A_MON_1.openTrades[0].tp1 > 0);
  assert.equal(store.books.A_MON_1.pendingLimits.length, 1);

  // SS_INV_WATCH: AVAXUSDT inverted -> LONG!
  assert.equal(store.books.SS_INV_WATCH.openTrades.length, 1);
  assert.equal(store.books.SS_INV_WATCH.openTrades[0].symbol, 'AVAXUSDT');
  assert.equal(store.books.SS_INV_WATCH.openTrades[0].direction, 'LONG');
  assert.equal(store.books.SS_INV_WATCH.openTrades[0].stopLoss, 19); // 25 - 6*1

  // Reject out-of-band funding in A_MON_1 (-15bp squeeze & +2bp positive)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'XRPUSDT', code: 'FLIP_SHORT', fundPct: -0.15 }),
    makeToken({ symbol: 'ADAUSDT', code: 'FLIP_SHORT', fundPct: 0.02 })
  ], { nowMs: t0 + 60_000 });
  assert.equal(store.books.A_REBORN.openTrades.some((t) => t.symbol === 'XRPUSDT'), true);
  assert.equal(store.books.A_MON_1.openTrades.some((t) => t.symbol === 'XRPUSDT'), false);
  assert.equal(store.books.A_MON_1.openTrades.some((t) => t.symbol === 'ADAUSDT'), false);
  assert.equal(store.books.A_REBORN.openTrades.some((t) => t.symbol === 'ADAUSDT'), false);
});

test('Wallet A-Lab handles LIM 10m FB strict trade-through maker vs timeout taker, funding rollover, and real ML artifact scoring', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alab2-'));
  const store = await loadWalletALabStore(path.join(dir, 'a_lab2.json'));
  const model = JSON.parse(await fs.readFile(MODEL_PATH, 'utf8'));
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  // Verify real ML model artifact loads & handles NaN imputation cleanly
  assert.equal(model.schema, 'wallet_a_ml_shadow_v1');
  assert.equal(model.features.includes('utcSin'), false);
  const fObj = extractWalletAMlFeatures(makeToken({ symbol: 'BTCUSDT', code: 'FLIP_SHORT', fundPct: -0.04 }), null);
  const sc = scoreWalletAMl(model, 'FLIP_SHORT', fObj);
  assert.equal(sc.available, true);
  assert.equal(Number.isFinite(sc.score), true);
  assert.equal(typeof sc.pass65, 'boolean');

  // Enqueue two CAP pending limits (maker fill vs 10m timeout fallback taker)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'MAKERUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -5, price: 10, atr: 0.5, nextFundingTimeMs: t0 + 3600_000 }),
    makeToken({ symbol: 'FBCUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -5, price: 10, atr: 0.5 })
  ], { model, nowMs: t0 });

  // After 2m: MAKERUSDT trades strictly below 10 (9.95) -> maker fill at 10; FBCUSDT stays 10.10 -> stays pending
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'MAKERUSDT', code: 'NEUTRAL', price: 9.95, fundPct: 0.01, nextFundingTimeMs: t0 + 3600_000 }),
    makeToken({ symbol: 'FBCUSDT', code: 'NEUTRAL', price: 10.10 })
  ], { model, nowMs: t0 + 2 * 60_000 });
  const mTr = store.books.A_REBORN.openTrades.find((t) => t.symbol === 'MAKERUSDT');
  assert.ok(mTr);
  assert.equal(mTr.fillMode, 'lim10_maker');
  assert.equal(mTr.entryPrice, 10);
  assert.equal(mTr.entryFeePct, 0.02);
  assert.equal(store.books.A_REBORN.pendingLimits.some((p) => p.symbol === 'FBCUSDT'), true);

  // After 11m: FBCUSDT expires -> fallback taker at 10.20 (+200bp honest adverse drift!)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'MAKERUSDT', code: 'NEUTRAL', price: 10.50, fundPct: 0.05, nextFundingTimeMs: t0 + 3600_000 }),
    makeToken({ symbol: 'FBCUSDT', code: 'NEUTRAL', price: 10.20 })
  ], { model, nowMs: t0 + 11 * 60_000 });
  const fbTr = store.books.A_REBORN.openTrades.find((t) => t.symbol === 'FBCUSDT');
  assert.ok(fbTr);
  assert.equal(fbTr.fillMode, 'lim10_fb_taker');
  assert.equal(fbTr.entryPrice, 10.20);
  assert.equal(fbTr.entryDriftBps, 200);
  assert.equal(fbTr.entryFeePct, 0.05);

  // After 61m (past funding clock t0+60m): funding rollover fires ONCE using PRE-rollover locked rate (+0.05% from t0+11m -> -$0.05),
  // NOT the new upcoming period's post-rollover rate (+0.12%)!
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'MAKERUSDT', code: 'NEUTRAL', price: 10.50, fundPct: 0.12, nextFundingTimeMs: t0 + 9 * 3600_000 })
  ], { model, nowMs: t0 + 61 * 60_000 });
  assert.equal(mTr.fundingEvents, 1);
  assert.equal(mTr.fundingPnlUsd, -0.05);
  assert.equal(mTr.lastFundingRatePct, 0.12);

  // Verify scorecard shape across all 26 books + P15 conditional fallback drift (200bp, NOT 100bp diluted by maker!)
  const card = buildWalletALabScorecard(store);
  assert.deepEqual(Object.keys(card.books), [...A_LAB_BOOKS]);
  assert.equal(A_LAB_BOOKS.length, 26);
  assert.ok(card.books.A_REBORN.equity > 1000);
  assert.equal(card.books.A_REBORN.capMakerCount, 1);
  assert.equal(card.books.A_REBORN.capFallbackCount, 1);
  assert.equal(card.books.A_REBORN.capMakerFillRatePct, 50);
  assert.equal(card.books.A_REBORN.capAvgDriftBps, 100);
  assert.equal(card.books.A_REBORN.capFallbackAvgDriftBps, 200);
});

test('Wallet A-Lab PRO books compound 5% equity, enforce Cd24h cooldown, fill TP100_MAKER only on LONG CAP, and cap 1.5x liquidation', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alab-pro-'));
  const store = await loadWalletALabStore(path.join(dir, 'a_lab_pro.json'));
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  // Open SHORT FS and LONG CAP (pending limit)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'FSUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 3 }),
    makeToken({ symbol: 'CAPUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -6, price: 10, atr: 0.4 })
  ], { nowMs: t0 });

  // A_REBORN_PRO: $50 margin (5% of $1,000), 1.0x notional ($50); SHORT FS must have tpFullPx=0!
  const proFs = store.books.A_REBORN_PRO.openTrades.find((t) => t.symbol === 'FSUSDT');
  assert.equal(proFs.marginUsd, 50);
  assert.equal(proFs.notionalUsd, 50);
  assert.equal(proFs.tpFullPx, 0);

  // A_REBORN_PRO_1_5X: $50 margin, 1.5x notional ($75)
  const pro15Fs = store.books.A_REBORN_PRO_1_5X.openTrades.find((t) => t.symbol === 'FSUSDT');
  assert.equal(pro15Fs.marginUsd, 50);
  assert.equal(pro15Fs.notionalUsd, 75);

  // Strict trade-through fill on CAPUSDT at t0+2m (9.90 < 10) -> fill at 10, tpFullPx = 20 (+100%)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'CAPUSDT', code: 'NEUTRAL', price: 9.90 })
  ], { nowMs: t0 + 2 * 60_000 });
  const proCap = store.books.A_REBORN_PRO.openTrades.find((t) => t.symbol === 'CAPUSDT');
  assert.equal(proCap.fillMode, 'lim10_maker');
  assert.equal(proCap.tpFullPx, 20);
  assert.equal(proCap.marginUsd, 50);
  assert.equal(store.books.A_REBORN.openTrades.find((t) => t.symbol === 'CAPUSDT').tpFullPx, 0);

  // Hit +100% maker TP on CAPUSDT at t0+10m (20.1 >= 20) -> 100% gross - 0.04% maker/maker fee = +$49.98 on $50
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'CAPUSDT', code: 'NEUTRAL', price: 20.10 })
  ], { nowMs: t0 + 10 * 60_000 });
  const closedCap = store.books.A_REBORN_PRO.closedTrades.find((t) => t.symbol === 'CAPUSDT');
  assert.equal(closedCap.exitReason, 'TP100_MAKER');
  assert.equal(closedCap.pnlUsd, 49.98);
  assert.equal(store.books.A_REBORN_PRO.equity, 1049.98);

  // Cd24h blocks immediate re-entry on CAPUSDT in PRO (but NOT in A_REBORN!), AND compounds next trade margin to 5% of $1,049.98 = $52.50
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'CAPUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -6, price: 20, atr: 0.5 }),
    makeToken({ symbol: 'NEWUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.04, price: 50, atr: 1 })
  ], { nowMs: t0 + 2 * 3600_000 });
  assert.equal(store.books.A_REBORN_PRO.pendingLimits.some((p) => p.symbol === 'CAPUSDT'), false);
  const compFs = store.books.A_REBORN_PRO.openTrades.find((t) => t.symbol === 'NEWUSDT');
  assert.equal(compFs.marginUsd, 52.50);

  // After 25h (past Cd24h from t0+10m): CAPUSDT is eligible again!
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'CAPUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -6, price: 20, atr: 0.5 })
  ], { nowMs: t0 + 25 * 3600_000 });
  assert.equal(store.books.A_REBORN_PRO.pendingLimits.some((p) => p.symbol === 'CAPUSDT'), true);

  // Extreme gap spike (>66.7% adverse) on 1.5x SHORT FSUSDT caps loss at -$50 (LIQUIDATED), never exceeding margin!
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'FSUSDT', code: 'NEUTRAL', price: 200 })
  ], { nowMs: t0 + 26 * 3600_000 });
  const liqFs = store.books.A_REBORN_PRO_1_5X.closedTrades.find((t) => t.symbol === 'FSUSDT');
  assert.equal(liqFs.exitReason, 'LIQUIDATED');
  assert.equal(liqFs.pnlUsd, -50);
  assert.equal(store.books.A_REBORN_PRO_1_5X.liquidations, 1);

  const card = buildWalletALabScorecard(store);
  assert.equal(card.books.A_REBORN_PRO.maxOpen, 20);
  assert.equal(card.books.A_REBORN_PRO.compPct, 5);
  assert.equal(card.books.A_REBORN_PRO.cdHrs, 24);
  assert.equal(card.books.A_REBORN_PRO.tpLongCapPct, 100);
  assert.equal(card.books.A_REBORN_PRO_1_5X.leverage, 1.5);
  assert.equal(card.books.A_REBORN_PRO_1_5X.liquidations, 1);
});

test('Wallet A-Lab executioner guards: anti-zombie stale exit, ghost limit cancel, MTM DD, $5M qv floor, liquid-first sort, and 4h OI ring-buffer', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alab-exec-'));
  const store = await loadWalletALabStore(path.join(dir, 'a_lab_exec.json'));
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);

  // 1. Seed 4h OI bucket cleanly (oiUsd dropped from 10M -> 8M = -20% over 4h!)
  const tSeed = t0;
  processScanIntoWalletALab(store, [{
    ...makeToken({ symbol: 'OICOINUSDT', code: 'NEUTRAL', quoteVolume24h: 20_000_000 }),
    metrics: { fundingRatePct: 0, oiUsd: 10_000_000, oiChangePct: 5, volRegime: { atr: 1 } }
  }], { nowMs: tSeed });

  // Reject illiquid (<$5M) and missing ATR coins!
  const dFilt = processScanIntoWalletALab(store, [
    makeToken({ symbol: 'THINUSDT', code: 'FLIP_SHORT', fundPct: -0.05, quoteVolume24h: 1_000_000 }),
    makeToken({ symbol: 'NOATRUSDT', code: 'FLIP_SHORT', fundPct: -0.05, quoteVolume24h: 20_000_000, atr: 0 })
  ], { nowMs: tSeed + 4 * 3600_000 });
  assert.equal(dFilt.skippedIlliquid, 1);
  assert.equal(store.books.A_REBORN_PRO.openTrades.length, 0);

  // 2. Verify true 4h OI overrides short rolling +5% (venue-scoped!) -> admits OICOINUSDT CAP with oiSource='oi4h'
  const t4 = tSeed + 4 * 3600_000;
  const oiChk = computeOiChg4hPct(store, 'OICOINUSDT', 8_000_000, t4, 'OKX');
  assert.equal(oiChk.source, 'oi4h');
  assert.equal(oiChk.value, -20);
  // Cross-venue check: querying same symbol on BINANCE must NOT collide with OKX OI!
  assert.equal(computeOiChg4hPct(store, 'OICOINUSDT', 8_000_000, t4, 'BINANCE').source, 'missing');
  processScanIntoWalletALab(store, [{
    ...makeToken({ symbol: 'OICOINUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', price: 100, atr: 3, quoteVolume24h: 20_000_000 }),
    metrics: { fundingRatePct: 0, oiUsd: 8_000_000, oiChangePct: 5, volRegime: { atr: 3 }, fundingClock: { nextSettlementIso: new Date(t4 + 3600_000).toISOString() } }
  }], { nowMs: t4 });
  assert.equal(store.books.A_REBORN_PRO.pendingLimits[0].oiSource, 'oi4h');

  // Also test ghost-limit cancel: expire GHOSTUSDT without any price feed -> cancelled (NO fake fill!)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'GHOSTUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -4, price: 50, atr: 2, quoteVolume24h: 15_000_000 }),
    makeToken({ symbol: 'OICOINUSDT', code: 'NEUTRAL', price: 99.5, quoteVolume24h: 20_000_000 }) // trades through 100 -> maker fill
  ], { nowMs: t4 + 60_000 });
  const dExp = processScanIntoWalletALab(store, [
    makeToken({ symbol: 'OICOINUSDT', code: 'NEUTRAL', price: 85, quoteVolume24h: 20_000_000 }) // -15% adverse MTM DD check!
  ], { nowMs: t4 + 12 * 60_000 });
  assert.equal(dExp.cancelledMissing, 11); // 11 lim10 (10m) CAP books expired at 12m; APEX_V3 & MON_V2_* use 15m pass25!
  assert.equal(store.books.A_REBORN_PRO.pendingCancelledMissing, 1);
  assert.equal(store.books.A_REBORN_PRO.openTrades.some((t) => t.symbol === 'GHOSTUSDT'), false);

  // 3. Verify live MTM maxDrawdownPct captures -15% unrealized dip on $50 = -$7.50 / $1,000 = 0.75% EVEN BEFORE CLOSE!
  assert.equal(store.books.A_REBORN_PRO.maxDrawdownPct, 0.75);
  assert.equal(store.books.A_REBORN_PRO.realizedMaxDrawdownPct, 0);

  // 4. Anti-zombie stale exit: OICOINUSDT disappears past 48h + 15m grace -> closes TIME_EXIT_STALE!
  processScanIntoWalletALab(store, [], { nowMs: t4 + 49 * 3600_000 });
  const stClose = store.books.A_REBORN_PRO.closedTrades.find((t) => t.symbol === 'OICOINUSDT');
  assert.ok(stClose);
  assert.equal(stClose.exitReason, 'TIME_EXIT_STALE');
  assert.equal(store.books.A_REBORN_PRO.staleExits, 1);

  // 5. Liquid-first ordering + strict equity cap: A_REBORN equity is ~$985 after OICOINUSDT -15% stale exit -> affords 9 × $100 slots,
  //    dropping lowest-volume LIQ0USDT/LIQ1USDT and keeping highest-volume LIQ10USDT!
  const many = Array.from({ length: 11 }, (_, i) => makeToken({
    symbol: `LIQ${i}USDT`, code: 'FLIP_SHORT', fundPct: -0.05, price: 100, atr: 3, quoteVolume24h: (i + 10) * 1_000_000
  }));
  processScanIntoWalletALab(store, many, { nowMs: t4 + 50 * 3600_000 });
  assert.equal(store.books.A_REBORN.openTrades.length, 9);
  assert.equal(store.books.A_REBORN.openTrades.some((t) => t.symbol === 'LIQ0USDT'), false);
  assert.equal(store.books.A_REBORN.openTrades.some((t) => t.symbol === 'LIQ1USDT'), false);
  assert.equal(store.books.A_REBORN.openTrades.some((t) => t.symbol === 'LIQ10USDT'), true);

  const card = buildWalletALabScorecard(store);
  assert.equal(card.books.A_REBORN_PRO.capMakerFillRatePct, 100);
  assert.equal(card.books.A_REBORN_PRO.staleExits, 1);
  assert.equal(card.books.A_REBORN_PRO.pendingCancelledMissing, 1);

  // 6. Pure 1H OI backfill parsers (Binance ascending + OKX descending index-3 USD OI)
  const bn = parseBinanceOiHist([
    { timestamp: 1798470000000, sumOpenInterestValue: '5771126263.66' },
    { timestamp: 1798466400000, sumOpenInterestValue: '5755155762.34' },
    { timestamp: 0, sumOpenInterestValue: '0' }
  ]);
  assert.equal(bn.length, 2);
  assert.ok(bn[0][0] < bn[1][0]);
  assert.equal(bn[0][1], 5755155762);
  const okx = parseOkxOiHist({
    code: '0',
    data: [
      ['1798484400000', '3428328', '34283', '1664038712.39'],
      ['1798480800000', '3426157', '34261', '1659219665.48']
    ]
  });
  assert.equal(okx.length, 2);
  assert.ok(okx[0][0] < okx[1][0]);
  assert.equal(okx[0][1], 1659219665);

  // 7. Verify A_REBORN_PRO_10S (10% comp, SL6/cap35%) vs A_REBORN_10S_SL8 (10% comp, SL8/cap50%)
  const store10 = await loadWalletALabStore(path.join(dir, 'a_lab_10s.json'));
  processScanIntoWalletALab(store10, [
    makeToken({ symbol: 'WIDETOKUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 6, quoteVolume24h: 25_000_000 })
  ], { nowMs: t0 });
  const tPro10 = store10.books.A_REBORN_PRO_10S.openTrades[0];
  const tSl8 = store10.books.A_REBORN_10S_SL8.openTrades[0];
  assert.equal(tPro10.marginUsd, 100); // 10% of $1,000
  assert.equal(tPro10.stopLoss, 135);  // min(35%, 6*6=36%) -> 135
  assert.equal(tSl8.marginUsd, 100);
  assert.equal(tSl8.stopLoss, 148);    // min(50%, 8*6=48%) -> 148!
  const card10 = buildWalletALabScorecard(store10);
  assert.equal(card10.books.A_REBORN_10S_SL8.slAtr, 8);
  assert.equal(card10.books.A_REBORN_10S_SL8.slCapPct, 50);

  // 8. Verify A_REBORN_PHYS_10S physics sizing (FS atrPct + CAP breadth, capped <= 1.0x)
  assert.equal(computePhysicsSizeMult('FLIP_SHORT', 1.5, 50), 0.5);
  assert.equal(computePhysicsSizeMult('FLIP_SHORT', 2.5, 50), 1.0);
  assert.equal(computePhysicsSizeMult('FLIP_SHORT', 4.0, 50), 1.5);
  assert.equal(computePhysicsSizeMult('CAPITULATION_FLIP', 3.0, 20), 1.5);
  assert.equal(computePhysicsSizeMult('CAPITULATION_FLIP', 3.0, 40), 1.0);
  assert.equal(computePhysicsSizeMult('CAPITULATION_FLIP', 3.0, 60), 0.5);
  const storePh = await loadWalletALabStore(path.join(dir, 'a_lab_phys.json'));
  processScanIntoWalletALab(storePh, [
    makeToken({ symbol: 'LOATRUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 1.5 }),
    makeToken({ symbol: 'HIATRUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 4.5 }),
    makeToken({ symbol: 'CRSHCAPUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -6, price: 50, atr: 2 })
  ], { nowMs: t0, breadthPct: 18 });
  assert.equal(storePh.books.A_REBORN_PHYS_10S.openTrades.find((t) => t.symbol === 'LOATRUSDT').marginUsd, 50);
  assert.equal(storePh.books.A_REBORN_PHYS_10S.openTrades.find((t) => t.symbol === 'HIATRUSDT').marginUsd, 150);
  assert.equal(storePh.books.A_REBORN_PHYS_10S.pendingLimits.find((p) => p.symbol === 'CRSHCAPUSDT').marginUsd, 150);
});

test('Wallet A-Lab SAFE_7Y/SAFE_CAP5 enforce br>=55 skip, max 3 CAP/day, DD-Brake hysteresis, breadth persistence, and P17 Wald SPRT', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alab-safe-'));
  const storePath = path.join(dir, 'a_lab_safe.json');
  const store = await loadWalletALabStore(storePath);
  const t0 = Date.UTC(2026, 11, 28, 10, 0, 0);

  // 1. Breadth >= 55% blocks CAP in SAFE_7Y and SAFE_CAP5 (while PRO_10S still accepts it!)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'RUGCAPUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -5, price: 10, atr: 0.4 })
  ], { nowMs: t0, breadthPct: 62 });
  assert.equal(store.books.A_REBORN_PRO_10S.pendingLimits.length, 1);
  assert.equal(store.books.A_REBORN_SAFE_7Y.pendingLimits.length, 0);
  assert.equal(store.books.A_REBORN_SAFE_CAP5.pendingLimits.length, 0);
  assert.equal(store.books.A_REBORN_SAFE_7Y.capSkippedBr, 1);
  assert.equal(store.lastBreadthPct, 62);

  // Verify lastBreadthPct round-trips through JSON persistence
  await saveWalletALabStore(store, storePath);
  const reloaded = await loadWalletALabStore(storePath);
  assert.equal(reloaded.lastBreadthPct, 62);

  // 2. Breadth < 55%: SAFE_7Y caps at 3 CAP/UTC day (10% = $100 each), SAFE_CAP5 admits all 4 at 0.5x ($50 each)
  const caps = ['C1', 'C2', 'C3', 'C4'].map((s, i) => makeToken({
    symbol: `${s}USDT`, code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -6, price: 10, atr: 0.4, quoteVolume24h: (40 - i) * 1_000_000
  }));
  processScanIntoWalletALab(reloaded, caps, { nowMs: t0 + 60_000, breadthPct: 22 });
  assert.equal(reloaded.books.A_REBORN_SAFE_7Y.pendingLimits.length, 3);
  assert.equal(reloaded.books.A_REBORN_SAFE_7Y.pendingLimits[0].marginUsd, 100);
  assert.equal(reloaded.books.A_REBORN_SAFE_7Y.capSkippedDay, 1);
  assert.equal(reloaded.books.A_REBORN_SAFE_CAP5.pendingLimits.length, 4);
  assert.equal(reloaded.books.A_REBORN_SAFE_CAP5.pendingLimits[0].marginUsd, 50);

  // 3. Same-day UTC dailyEquity dedup: 2 scans on same day -> 1 entry; next UTC day -> 2 entries
  assert.equal(reloaded.books.A_REBORN_SAFE_7Y.dailyEquity.length, 1);
  processScanIntoWalletALab(reloaded, [], { nowMs: t0 + 24 * 3600_000, breadthPct: 40 });
  assert.equal(reloaded.books.A_REBORN_SAFE_7Y.dailyEquity.length, 2);

  // 4. DD-Brake hysteresis (15% trip -> 0.5x sizing; stays on at 10% DD; clears at <=7.5% DD)
  const brkStore = await loadWalletALabStore(path.join(dir, 'brk.json'));
  processScanIntoWalletALab(brkStore, [
    makeToken({ symbol: 'DUMPUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 5 }),
    makeToken({ symbol: 'DUMP2USDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 5 }),
    makeToken({ symbol: 'DUMP3USDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 5 }),
    makeToken({ symbol: 'DUMP4USDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 5 })
  ], { nowMs: t0, breadthPct: 40 });
  // Trigger SL8/50 (~40% loss on 4 × $100 = -$160 -> equity ~$840, DD ~16% >= 15%!)
  processScanIntoWalletALab(brkStore, [
    makeToken({ symbol: 'DUMPUSDT', code: 'NEUTRAL', price: 141 }),
    makeToken({ symbol: 'DUMP2USDT', code: 'NEUTRAL', price: 141 }),
    makeToken({ symbol: 'DUMP3USDT', code: 'NEUTRAL', price: 141 }),
    makeToken({ symbol: 'DUMP4USDT', code: 'NEUTRAL', price: 141 })
  ], { nowMs: t0 + 3600_000, breadthPct: 40 });
  assert.equal(brkStore.books.A_REBORN_SAFE_7Y.braking, true);
  processScanIntoWalletALab(brkStore, [
    makeToken({ symbol: 'NEXTUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 3 })
  ], { nowMs: t0 + 2 * 3600_000, breadthPct: 40 });
  const nextTr = brkStore.books.A_REBORN_SAFE_7Y.openTrades.find((t) => t.symbol === 'NEXTUSDT');
  const expectedHalf = Number((brkStore.books.A_REBORN_SAFE_7Y.equity * 0.10 * 0.5).toFixed(2));
  assert.equal(nextTr.marginUsd, expectedHalf);

  // 5. P17 Wald SPRT bounds & statuses
  assert.equal(computeWaldSprt([{ d: '2026-01-01', eq: 1000 }, { d: '2026-01-02', eq: 1010 }]).status, 'WARMING_UP');
  const makeCurve = (stepFn, days = 400) => Array.from({ length: days }, (_, i) => ({
    d: new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
    eq: stepFn(i)
  }));
  const winCurve = makeCurve((i) => 1000 * Math.exp(0.004 * i + 0.005 * Math.sin(i * 1.7)));
  const loseCurve = makeCurve((i) => 1000 * Math.exp(-0.003 * i + 0.006 * Math.sin(i * 1.7)));
  const flatCurve = makeCurve((i) => 1000 * (1 + 0.01 * Math.sin(i * 1.5)), 40);
  const wRes = computeWaldSprt(winCurve);
  const lRes = computeWaldSprt(loseCurve);
  const fRes = computeWaldSprt(flatCurve);
  assert.equal(wRes.status, 'PROMOTE');
  assert.ok(wRes.llr >= 2.89);
  assert.equal(lRes.status, 'KILL');
  assert.ok(lRes.llr <= -2.25);
  assert.equal(fRes.status, 'CONTINUE');

  // 6. Executioner hardening tests (Phase 76-77):
  //    a) Flat-day 1-cent glitch stays WARMING_UP; WSR betting E-process promotes winner & refuses flat
  const glitchCurve = makeCurve((i) => (i >= 15 ? 1000.01 : 1000), 25);
  assert.equal(computeWaldSprt(glitchCurve).status, 'WARMING_UP');
  assert.equal(computeBettingEProcess(winCurve).status, 'PROMOTE');
  assert.equal(computeBettingEProcess(flatCurve).status, 'CONTINUE');
  assert.equal(computeBettingEProcess(loseCurve).status, 'CONTINUE');

  //    b) Legacy bare-symbol OI keys & TradFi symbols dropped cleanly
  const rawLegacy = JSON.parse(await fs.readFile(storePath, 'utf8'));
  rawLegacy.oiHistoryBySym = { VVVUSDT: [[t0, 1e6]], 'OKX:SOLUSDT': [[t0, 5e6]] };
  await fs.writeFile(storePath, JSON.stringify(rawLegacy));
  const cleaned = await loadWalletALabStore(storePath);
  assert.equal(cleaned.oiHistoryBySym.VVVUSDT, undefined);
  assert.ok(cleaned.oiHistoryBySym['OKX:SOLUSDT']);

  //    c) Fail-closed requireOi4h blocks fake 5-min rolling_short CAP entries & skips TradFi in OI tracker
  const fcStore = await loadWalletALabStore(path.join(dir, 'fc.json'));
  const dFc = processScanIntoWalletALab(fcStore, [
    makeToken({ symbol: 'GPROSTOCKUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -8 }),
    { ...makeToken({ symbol: 'NEWCAPUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -8 }), metrics: { fundingRatePct: 0, oiUsd: 10e6, oiChangePct: -8, volRegime: { atr: 3 } } }
  ], { nowMs: t0, breadthPct: 25, requireOi4h: true });
  assert.equal(fcStore.oiHistoryBySym[oiStoreKey('OKX', 'GPROSTOCKUSDT')], undefined);
  assert.equal(fcStore.books.A_REBORN_SAFE_20S_C5.pendingLimits.length, 0);
  assert.equal(dFc.capWaitingOi4h, 1);

  //    d) SAFE_20S_C5 sizes 5% FS / 2.5% CAP ($50 / $25 on $1k)
  const b20 = await loadWalletALabStore(path.join(dir, 'b20.json'));
  processScanIntoWalletALab(b20, [
    makeToken({ symbol: 'FS20USDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 3 }),
    makeToken({ symbol: 'CAP20USDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -6, price: 10, atr: 0.4 })
  ], { nowMs: t0, breadthPct: 25 });
  assert.equal(b20.books.A_REBORN_SAFE_20S_C5.openTrades.find((t) => t.symbol === 'FS20USDT').marginUsd, 50);
  assert.equal(b20.books.A_REBORN_SAFE_20S_C5.pendingLimits.find((p) => p.symbol === 'CAP20USDT').marginUsd, 25);

  //    e) All-market breadth + flushRate parsers exclude TradFi & <$5M junk cleanly
  const bnRows = Array.from({ length: 35 }, (_, i) => ({
    symbol: `COIN${i}USDT`, quoteVolume: '10000000', priceChangePercent: i < 10 ? '5.0' : (i >= 14 ? '-9.5' : '-2.0')
  }));
  bnRows.push({ symbol: 'GPROSTOCKUSDT', quoteVolume: '50000000', priceChangePercent: '20.0' });
  bnRows.push({ symbol: 'TINYUSDT', quoteVolume: '100000', priceChangePercent: '99.0' });
  const bnBr = parseBinanceBreadthTickers(bnRows);
  assert.equal(bnBr.source, 'binance_all');
  assert.equal(bnBr.universeSize, 35);
  assert.equal(bnBr.breadthPct, 28.6);
  assert.equal(bnBr.flushRatePct, 60); // 21/35 <= -8%
  const okxBr = parseOkxBreadthTickers({ data: Array.from({ length: 32 }, (_, i) => ({ instId: `T${i}-USDT-SWAP`, last: i < 16 ? '11' : '9', open24h: '10', volCcy24h: '1000000' })) });
  assert.equal(okxBr.source, 'okx_all');
  assert.equal(okxBr.breadthPct, 50);
  assert.equal(okxBr.flushRatePct, 50); // 16/32 at -10% <= -8%
  const gateBr = parseGateBreadthTickers(Array.from({ length: 32 }, (_, i) => ({ contract: `G${i}_USDT`, volume_24h_quote: '8000000', change_percentage: i < 8 ? '2' : '-2' })));
  assert.equal(gateBr.source, 'gate_all');
  assert.equal(gateBr.breadthPct, 25);
  assert.equal(gateBr.flushRatePct, 0);

  //    e2) P18 SAFE_20S_F50 gates CAP on flushRate >= 50% (fails closed when flushRate=null or 25%; admits at 60%)
  const f50Store = await loadWalletALabStore(path.join(dir, 'f50.json'));
  const capTok = [makeToken({ symbol: 'FLUSHCAPUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -6, price: 10, atr: 0.4 })];
  processScanIntoWalletALab(f50Store, capTok, { nowMs: t0, breadthPct: 20, flushRatePct: null });
  assert.equal(f50Store.books.A_REBORN_SAFE_20S_F50.pendingLimits.length, 0);
  assert.equal(f50Store.books.A_REBORN_SAFE_20S_F50.capSkippedFlush, 1);
  processScanIntoWalletALab(f50Store, capTok, { nowMs: t0 + 60_000, breadthPct: 20, flushRatePct: 25 });
  assert.equal(f50Store.books.A_REBORN_SAFE_20S_F50.pendingLimits.length, 0);
  assert.equal(f50Store.books.A_REBORN_SAFE_20S_F50.capSkippedFlush, 2);
  processScanIntoWalletALab(f50Store, capTok, { nowMs: t0 + 120_000, breadthPct: 20, flushRatePct: 60 });
  assert.equal(f50Store.books.A_REBORN_SAFE_20S_F50.pendingLimits.length, 1);
  assert.equal(f50Store.books.A_REBORN_SAFE_20S_F50.pendingLimits[0].marginUsd, 25);
  assert.equal(f50Store.lastFlushRatePct, 60);

  //    e3) P25 A_REBORN_APEX_20S_F50D20 blocks CAP > -20% (-14%) and ranks deeper drop (-32%) before higher-qv (-21%)
  const d20Store = await loadWalletALabStore(path.join(dir, 'd20.json'));
  processScanIntoWalletALab(d20Store, [
    makeToken({ symbol: 'SHALLOWUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -6, change24hPct: -14, quoteVolume24h: 90_000_000, price: 10, atr: 0.4 }),
    makeToken({ symbol: 'MIDDROPUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -6, change24hPct: -21, quoteVolume24h: 80_000_000, price: 10, atr: 0.4 }),
    makeToken({ symbol: 'DEEPDROPUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -6, change24hPct: -32, quoteVolume24h: 10_000_000, price: 10, atr: 0.4 })
  ], { nowMs: t0, breadthPct: 18, flushRatePct: 62 });
  assert.equal(d20Store.books.A_REBORN_SAFE_20S_F50.pendingLimits.length, 3);
  assert.equal(d20Store.books.A_REBORN_APEX_20S_F50D20.pendingLimits.length, 2);
  assert.equal(d20Store.books.A_REBORN_APEX_20S_F50D20.capSkippedDrop, 1);
  assert.equal(d20Store.books.A_REBORN_APEX_20S_F50D20.pendingLimits[0].symbol, 'DEEPDROPUSDT');
  assert.equal(d20Store.books.A_REBORN_APEX_20S_F50D20.pendingLimits[1].symbol, 'MIDDROPUSDT');

  //    f) 85% isolated maintenance-margin liquidation on 1.5x SHORT (-58% move = -87% margin)
  const liqStore = await loadWalletALabStore(path.join(dir, 'liq.json'));
  processScanIntoWalletALab(liqStore, [
    makeToken({ symbol: 'SQZUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 10 })
  ], { nowMs: t0 });
  processScanIntoWalletALab(liqStore, [
    makeToken({ symbol: 'SQZUSDT', code: 'NEUTRAL', price: 158 })
  ], { nowMs: t0 + 3600_000 });
  assert.equal(liqStore.books.A_REBORN_PRO_1_5X.closedTrades[0].exitReason, 'LIQUIDATED');
  assert.equal(liqStore.books.A_REBORN_PRO_1_5X.closedTrades[0].pnlUsd, -50);
});

test('Wallet A-Lab APEX_V2 (5/5 + fCut5), CRMLUSDT local exclusion, and isolated LOGIT_PHYS CAP ML SL-hazard exit', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alab-v2-'));
  const exitModelPath = path.resolve('models/wallet_a_exit_logit.json');
  const exitModel = JSON.parse(await fs.readFile(exitModelPath, 'utf8'));
  const store = await loadWalletALabStore(path.join(dir, 'v2.json'));
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);

  // 1. Real isolated exit model schema + deterministic scorer sanity (fail-closed on NaN)
  assert.equal(exitModel.schema, 'wallet_a_exit_logit_v1');
  assert.equal(scoreCapSlHazard(exitModel, { curR: NaN }).available, false);
  const dangerSc = scoreCapSlHazard(exitModel, {
    curR: -12, mfe: 0.5, giveback: 12.5, mom4h: -10, slLeftPct: 2, atrPct: 1.0, flushNow: 0, brNow: 80, fracTime: 4 / 48
  });
  const safeSc = scoreCapSlHazard(exitModel, {
    curR: 12, mfe: 13, giveback: 1, mom4h: 8, slLeftPct: 35, atrPct: 4.0, flushNow: 90, brNow: 10, fracTime: 36 / 48
  });
  assert.equal(dangerSc.available, true);
  assert.equal(dangerSc.shouldExit, true);
  assert.ok(dangerSc.prob > 0.70);
  assert.equal(safeSc.shouldExit, false);
  assert.ok(safeSc.prob < 0.10);

  // 2. CRMLUSDT excluded locally inside A-Lab; APEX_V2 sizes BOTH FS and CAP at 5% ($50 on $1k), vs F50D20 CAP at 2.5% ($25)
  const d0 = processScanIntoWalletALab(store, [
    makeToken({ symbol: 'CRMLUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 10, atr: 0.3 }),
    makeToken({ symbol: 'FSXUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 3, nextFundingTimeMs: t0 + 3600_000 }),
    makeToken({ symbol: 'CAPXUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -8, change24hPct: -25, price: 100, atr: 1.5 })
  ], { nowMs: t0, breadthPct: 15, flushRatePct: 60, exitModel });
  assert.equal(d0.skippedTradFi, 1);
  assert.equal(store.books.A_REBORN_APEX_20S_F50D20.pendingLimits[0].marginUsd, 25);
  assert.equal(store.books.A_REBORN_APEX_V2.pendingLimits[0].marginUsd, 50);
  assert.equal(store.books.A_REBORN_APEX_V2.openTrades[0].marginUsd, 50);
  assert.equal(store.books.A_REBORN_APEX_ML_EXIT.pendingLimits[0].marginUsd, 50);

  // 3. FS cumulative funding-bleed cut (-5%): two rollovers at -2.5%/-2.6% trigger FUND_BLEED_CUT in APEX_V2 (NOT in F50D20!)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'FSXUSDT', code: 'NEUTRAL', price: 100, fundPct: -2.5, nextFundingTimeMs: t0 + 3600_000 }),
    makeToken({ symbol: 'CAPXUSDT', code: 'NEUTRAL', price: 99.5 }) // trades through 100 -> maker fill
  ], { nowMs: t0 + 5 * 60_000, breadthPct: 15, flushRatePct: 60, exitModel });
  // Rollover #1 at +61m (-2.5%)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'FSXUSDT', code: 'NEUTRAL', price: 100, fundPct: -2.5, nextFundingTimeMs: t0 + 9 * 3600_000 }),
    makeToken({ symbol: 'CAPXUSDT', code: 'NEUTRAL', price: 92 })
  ], { nowMs: t0 + 61 * 60_000, breadthPct: 15, flushRatePct: 60, exitModel });
  // Rollover #2 at +9h01m (-2.5% more -> cumulative -5.0% -> FUND_BLEED_CUT!)
  // Wait: at +4h checkpoint, test FAIL-CLOSED first (flushRatePct=null must NOT trigger ML_SL_EXIT!)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'CAPXUSDT', code: 'NEUTRAL', price: 90.5 })
  ], { nowMs: t0 + 4 * 3600_000 + 10 * 60_000, breadthPct: 80, flushRatePct: null, exitModel });
  assert.equal(store.books.A_REBORN_SAFE20_ML_EXIT.mlExits, 0);
  // At +8h checkpoint with flushRatePct=0, br=85, slLeftPct≈2.5%, atrPct=1.5%, mom4h=-9.5% -> ML_SL_EXIT fires in ML books ONLY!
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'FSXUSDT', code: 'NEUTRAL', price: 100, fundPct: -0.01, nextFundingTimeMs: t0 + 17 * 3600_000 }),
    makeToken({ symbol: 'CAPXUSDT', code: 'NEUTRAL', price: 90.5 })
  ], { nowMs: t0 + 9 * 3600_000 + 60_000, breadthPct: 85, flushRatePct: 0, exitModel });

  const fsV2 = store.books.A_REBORN_APEX_V2.closedTrades.find((t) => t.symbol === 'FSXUSDT');
  assert.ok(fsV2);
  assert.equal(fsV2.exitReason, 'FUND_BLEED_CUT');
  assert.equal(store.books.A_REBORN_APEX_V2.fundBleedExits, 1);
  assert.equal(store.books.A_REBORN_APEX_20S_F50D20.closedTrades.some((t) => t.symbol === 'FSXUSDT'), false);

  const mlCap = store.books.A_REBORN_APEX_ML_EXIT.closedTrades.find((t) => t.symbol === 'CAPXUSDT');
  assert.ok(mlCap);
  assert.equal(mlCap.exitReason, 'ML_SL_EXIT');
  assert.equal(store.books.A_REBORN_APEX_ML_EXIT.mlExits, 1);
  assert.equal(store.books.A_REBORN_SAFE20_ML_EXIT.mlExits, 1);
  assert.equal(store.books.A_REBORN_APEX_V2.closedTrades.some((t) => t.symbol === 'CAPXUSDT'), false);

  const card = buildWalletALabScorecard(store);
  assert.equal(card.lastExitModelSchema, 'wallet_a_exit_logit_v1');
  assert.equal(card.books.A_REBORN_APEX_V2.fundBleedCutPct, 5);
  assert.equal(card.books.A_REBORN_APEX_ML_EXIT.mlExitCapLogit, true);
  assert.equal(card.books.A_REBORN_APEX_ML_EXIT.mlExits, 1);
});

test('Wallet A-Lab A_REBORN_APEX_V3 enforces skipFsFlushPct>=50, SS_INV_48H fund>=+1bp, PASS -0.25×ATR 15m maker fill, and local PROXY CVD', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alab-v3-'));
  const store = await loadWalletALabStore(path.join(dir, 'v3.json'));
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  // 1. skipFsFlushPct=50 blocks FLIP_SHORT during systemic panic (fl=60%), while APEX_V2 still takes it!
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'FSCRASHUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 4 })
  ], { nowMs: t0, breadthPct: 18, flushRatePct: 60 });
  assert.equal(store.books.A_REBORN_APEX_V2.openTrades.length, 1);
  assert.equal(store.books.A_REBORN_APEX_V3.openTrades.length, 0);
  assert.equal(store.books.A_REBORN_APEX_V3.pendingLimits.length, 0);
  assert.equal(store.books.A_REBORN_APEX_V3.fsSkippedFlush, 1);

  // 2. Calm market (fl=15%): FS enters via PASS +0.25×ATR 15m FB (limitPrice = 100 + 0.25*4 = 101!);
  //    SS_INV_48H admits fund>=+1bp (0.02% = +2bp -> LONG 48h!) and rejects fund<+1bp (0.005% = +0.5bp)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'FSCALMUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 4 }),
    makeToken({ symbol: 'SSOKUSDT', code: 'STRONG_SHORT', direction: 'SHORT', fundPct: 0.02, price: 50, atr: 2 }),
    makeToken({ symbol: 'SSLOWUSDT', code: 'STRONG_SHORT', direction: 'SHORT', fundPct: 0.005, price: 50, atr: 2 })
  ], { nowMs: t0 + 60_000, breadthPct: 45, flushRatePct: 15 });
  const pendFs = store.books.A_REBORN_APEX_V3.pendingLimits.find((p) => p.symbol === 'FSCALMUSDT');
  assert.ok(pendFs);
  assert.equal(pendFs.fillPrefix, 'pass25');
  assert.equal(pendFs.limitPrice, 101);
  assert.equal(pendFs.marginUsd, 50);
  const ssOk = store.books.A_REBORN_APEX_V3.openTrades.find((t) => t.symbol === 'SSOKUSDT');
  assert.ok(ssOk);
  assert.equal(ssOk.direction, 'LONG');
  assert.equal(ssOk.maxHoldMs, 48 * 3_600_000);
  assert.equal(ssOk.marginUsd, 50);
  assert.equal(store.books.A_REBORN_APEX_V3.openTrades.some((t) => t.symbol === 'SSLOWUSDT'), false);

  // Strict trade-through above 101 (101.2 > 101) -> pass25_maker at 101 (2bp fee!)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'FSCALMUSDT', code: 'NEUTRAL', price: 101.2 })
  ], { nowMs: t0 + 3 * 60_000, breadthPct: 45, flushRatePct: 15 });
  const fillFs = store.books.A_REBORN_APEX_V3.openTrades.find((t) => t.symbol === 'FSCALMUSDT');
  assert.ok(fillFs);
  assert.equal(fillFs.fillMode, 'pass25_maker');
  assert.equal(fillFs.entryPrice, 101);
  assert.equal(fillFs.entryFeePct, 0.02);

  // 3. Verify scorecard exposes V3 flags cleanly
  const card = buildWalletALabScorecard(store);
  assert.equal(card.books.A_REBORN_APEX_V3.useProxyCvd, true);
  assert.equal(card.books.A_REBORN_APEX_V3.skipFsFlushPct, 50);
  assert.equal(card.books.A_REBORN_APEX_V3.ssInvLong48, true);
  assert.equal(card.books.A_REBORN_APEX_V3.pass25Atr, true);
  assert.equal(card.books.A_REBORN_APEX_V3.capMakerCount, 1);
});

test('Wallet A-Lab MON_V2_10S/20S enforce scale-free scoreMonitorV2, Conviction Tilt, live 1m ping / 1h exit gate, fail-closed null flush, and RED72 (FS+CAP only)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alab-mv2-'));
  const monV2Model = JSON.parse(await fs.readFile(path.resolve('models/wallet_a_monitor_v2.json'), 'utf8'));
  const store = await loadWalletALabStore(path.join(dir, 'mv2.json'));
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);

  // 1. Model schema + threshold + fail-closed scoring
  assert.equal(monV2Model.schema, 'wallet_a_monitor_v2');
  assert.equal(monV2Model.threshold, 0.55);
  assert.equal(scoreMonitorV2(monV2Model, { slDistPct: 0 }).available, false);
  assert.equal(scoreMonitorV2(monV2Model, { fracTime: 0.1, slLeftPct: NaN, curR: -10, mfe: 0, flNow: 0, brNow: 80, slDistPct: 20 }).available, false);

  const hiRisk = scoreMonitorV2(monV2Model, { fracTime: 2 / 48, slLeftPct: 1, curR: -25, mfe: 0, flNow: 0, brNow: 80, slDistPct: 26 });
  const loRisk = scoreMonitorV2(monV2Model, { fracTime: 36 / 48, slLeftPct: 25, curR: 15, mfe: 18, flNow: 70, brNow: 15, slDistPct: 26 });
  assert.equal(hiRisk.available, true);
  assert.equal(hiRisk.shouldExit, true);
  assert.ok(hiRisk.prob >= 0.55);
  assert.equal(loRisk.shouldExit, false);
  assert.ok(loRisk.prob < 0.25);

  // 2. Conviction Tilt multipliers (zero trade-count limit!)
  assert.equal(computeConvictionTilt('FLIP_SHORT', 3.5, 50, 10, 20), 1.4);
  assert.equal(computeConvictionTilt('FLIP_SHORT', 1.2, 50, 10, 20), 0.65);
  assert.equal(computeConvictionTilt('FLIP_SHORT', 2.0, 50, 10, 20), 1.0);
  assert.equal(computeConvictionTilt('CAPITULATION_FLIP', 2.5, 20, 60, -25), 1.45);
  assert.equal(computeConvictionTilt('CAPITULATION_FLIP', 2.5, 65, 10, -10), 0.6);
  assert.equal(computeConvictionTilt('STRONG_SHORT', 4.0, 15, 70, -30), 1.0);

  // 3. Admit ALL 3 states with Conviction Tilt (FS high-ATR 1.4x, CAP flush+deep 1.45x, SS_INV 1.0x)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'FSTILTUSDT', code: 'FLIP_SHORT', direction: 'SHORT', fundPct: -0.05, price: 100, atr: 4 }),
    makeToken({ symbol: 'CAPTILTUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -8, change24hPct: -25, price: 100, atr: 3 }),
    makeToken({ symbol: 'SSREDUSDT', code: 'STRONG_SHORT', direction: 'SHORT', fundPct: 0.02, price: 100, atr: 3 })
  ], { nowMs: t0, breadthPct: 18, flushRatePct: 60, monV2Model });
  // Wait: PASS25 places pending limits for FS (101) and CAP (99.25); SS_INV opens immediately at 100 ($100 on 10s, $50 on 20s)
  assert.equal(store.books.A_REBORN_MON_V2_10S.pendingLimits.find((p) => p.symbol === 'FSTILTUSDT').marginUsd, 140);
  assert.equal(store.books.A_REBORN_MON_V2_10S.pendingLimits.find((p) => p.symbol === 'CAPTILTUSDT').marginUsd, 145);
  assert.equal(store.books.A_REBORN_MON_V2_10S.openTrades.find((t) => t.symbol === 'SSREDUSDT').marginUsd, 100);
  assert.equal(store.books.A_REBORN_MON_V2_20S.pendingLimits.find((p) => p.symbol === 'FSTILTUSDT').marginUsd, 70);
  assert.equal(store.books.A_REBORN_MON_V2_20S.pendingLimits.find((p) => p.symbol === 'CAPTILTUSDT').marginUsd, 72.5);
  assert.equal(store.books.A_REBORN_MON_V2_20S.openTrades.find((t) => t.symbol === 'SSREDUSDT').marginUsd, 50);

  // Fill both FS and CAP via strict trade-through at +2m
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'FSTILTUSDT', code: 'NEUTRAL', price: 101.2 }),
    makeToken({ symbol: 'CAPTILTUSDT', code: 'NEUTRAL', price: 99.0 }),
    makeToken({ symbol: 'SSREDUSDT', code: 'NEUTRAL', price: 99.0 })
  ], { nowMs: t0 + 2 * 60_000, breadthPct: 18, flushRatePct: 60, monV2Model });

  // 4. Live 1m ping updates telemetry WITHOUT closing before 1h checkpoint; fail-closed on flushRatePct=null!
  const capPreNull = store.books.A_REBORN_MON_V2_10S.openTrades.find((t) => t.symbol === 'CAPTILTUSDT');
  const prevPingAt = capPreNull.lastMonV2PingAt;
  const prevProb = capPreNull.lastMonV2Prob;
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'CAPTILTUSDT', code: 'NEUTRAL', price: 77.0 }) // deep near SL (sl=75.25)
  ], { nowMs: t0 + 30 * 60_000, breadthPct: 80, flushRatePct: null, monV2Model });
  assert.equal(capPreNull.lastMonV2PingAt, prevPingAt); // fail-closed: null flush must NOT overwrite telemetry!
  assert.equal(capPreNull.lastMonV2Prob, prevProb);
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'CAPTILTUSDT', code: 'NEUTRAL', price: 77.0 })
  ], { nowMs: t0 + 31 * 60_000, breadthPct: 80, flushRatePct: 0, monV2Model });
  assert.ok(capPreNull.lastMonV2Prob >= 0.55);
  assert.notEqual(capPreNull.lastMonV2PingAt, prevPingAt);
  assert.equal(store.books.A_REBORN_MON_V2_10S.monV2Exits, 0); // NOT closed at 31m (<1h)!

  // 5. At +63m (past 1h checkpoint since fill), MON_V2_SL_EXIT fires cleanly!
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'CAPTILTUSDT', code: 'NEUTRAL', price: 77.0 })
  ], { nowMs: t0 + 63 * 60_000, breadthPct: 80, flushRatePct: 0, monV2Model });
  const capExit = store.books.A_REBORN_MON_V2_10S.closedTrades.find((t) => t.symbol === 'CAPTILTUSDT');
  assert.ok(capExit);
  assert.equal(capExit.exitReason, 'MON_V2_SL_EXIT');
  assert.equal(store.books.A_REBORN_MON_V2_10S.monV2Exits, 1);
  assert.equal(store.books.A_REBORN_MON_V2_20S.monV2Exits, 1);

  // 6. RED72 at 48h+5m: red FS extends to 72h; red SS_INV (STRONG_SHORT) MUST close TIME_EXIT at 48h!
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'FSTILTUSDT', code: 'NEUTRAL', price: 103 }), // SHORT from 101 -> red (-1.98%)
    makeToken({ symbol: 'SSREDUSDT', code: 'NEUTRAL', price: 98 })    // LONG from 100 -> red (-2.0%)
  ], { nowMs: t0 + 48 * 3_600_000 + 5 * 60_000, breadthPct: 45, flushRatePct: 10, monV2Model });
  const fsOpen = store.books.A_REBORN_MON_V2_10S.openTrades.find((t) => t.symbol === 'FSTILTUSDT');
  assert.ok(fsOpen);
  assert.equal(fsOpen.red72Extended, true);
  assert.equal(fsOpen.maxHoldMs, 72 * 3_600_000);
  assert.equal(store.books.A_REBORN_MON_V2_10S.red72Extensions, 1);
  const ssClosed = store.books.A_REBORN_MON_V2_10S.closedTrades.find((t) => t.symbol === 'SSREDUSDT');
  assert.ok(ssClosed);
  assert.equal(ssClosed.exitReason, 'TIME_EXIT');

  // At 72h+5m, extended FS closes cleanly via TIME_EXIT
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'FSTILTUSDT', code: 'NEUTRAL', price: 99 })
  ], { nowMs: t0 + 72 * 3_600_000 + 5 * 60_000, breadthPct: 45, flushRatePct: 10, monV2Model });
  const fsClosed = store.books.A_REBORN_MON_V2_10S.closedTrades.find((t) => t.symbol === 'FSTILTUSDT');
  assert.ok(fsClosed);
  assert.equal(fsClosed.exitReason, 'TIME_EXIT');

  const card = buildWalletALabScorecard(store);
  assert.equal(card.lastMonV2Schema, 'wallet_a_monitor_v2');
  assert.equal(card.books.A_REBORN_MON_V2_10S.convictionTilt, true);
  assert.equal(card.books.A_REBORN_MON_V2_10S.useMonV2, true);
  assert.equal(card.books.A_REBORN_MON_V2_10S.red72Extend, true);
  assert.equal(card.books.A_REBORN_MON_V2_10S.monV2Exits, 1);
  assert.equal(card.books.A_REBORN_MON_V2_10S.red72Extensions, 1);
});

test('Wallet A-Lab HYB_V4_10S/20S route SOFT_CLOSE_SL (<0.30) to FS/CAP and MON_V2_SL_EXIT (>=0.55) to SS_INV', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alab-hyb-'));
  const monV2Model = JSON.parse(await fs.readFile(path.resolve('models/wallet_a_monitor_v2.json'), 'utf8'));
  const store = await loadWalletALabStore(path.join(dir, 'hyb.json'));
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);

  // Admit CAP (entry 99.25 via pass25, sl = 99.25 - 24 = 75.25) and SS_INV (entry 100, sl = 76)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'HYBCAPUSDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -8, change24hPct: -25, price: 100, atr: 3 }),
    makeToken({ symbol: 'HYBSSUSDT', code: 'STRONG_SHORT', direction: 'SHORT', fundPct: 0.02, price: 100, atr: 3 })
  ], { nowMs: t0, breadthPct: 18, flushRatePct: 60, monV2Model });
  // Fill CAP at +2m (99.0 < 99.25)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'HYBCAPUSDT', code: 'NEUTRAL', price: 99.0 }),
    makeToken({ symbol: 'HYBSSUSDT', code: 'NEUTRAL', price: 99.0 })
  ], { nowMs: t0 + 2 * 60_000, breadthPct: 18, flushRatePct: 60, monV2Model });

  // At +63m (1h checkpoint), push both to ~20% remaining SL distance (CAP 80.0 -> slLeft=4.75/24=0.198 < 0.30; SS_INV 80.0 -> MonV2 >= 0.55)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'HYBCAPUSDT', code: 'NEUTRAL', price: 80.0 }),
    makeToken({ symbol: 'HYBSSUSDT', code: 'NEUTRAL', price: 80.0 })
  ], { nowMs: t0 + 63 * 60_000, breadthPct: 80, flushRatePct: 0, monV2Model });

  const hCap = store.books.A_REBORN_HYB_V4_10S.closedTrades.find((t) => t.symbol === 'HYBCAPUSDT');
  const hSs = store.books.A_REBORN_HYB_V4_10S.closedTrades.find((t) => t.symbol === 'HYBSSUSDT');
  assert.ok(hCap);
  assert.equal(hCap.exitReason, 'SOFT_CLOSE_SL');
  assert.ok(hSs);
  assert.equal(hSs.exitReason, 'MON_V2_SL_EXIT');
  assert.equal(store.books.A_REBORN_HYB_V4_10S.softSlExits, 1);
  assert.equal(store.books.A_REBORN_HYB_V4_10S.monV2Exits, 1);
  assert.equal(store.books.A_REBORN_HYB_V4_20S.softSlExits, 1);
  assert.equal(store.books.A_REBORN_HYB_V4_20S.monV2Exits, 1);

  const card = buildWalletALabScorecard(store);
  assert.equal(card.books.A_REBORN_HYB_V4_10S.hybridMonV2, true);
  assert.equal(card.books.A_REBORN_HYB_V4_10S.softSlFrac, 0.30);
  assert.equal(card.books.A_REBORN_HYB_V4_10S.softSlExits, 1);
});

test('Wallet A-Lab ARMOR_V5_10S/20S apply ATR_TILT, BR_SOFT, 12h CAP cluster decay, [0.25-1.80x] clamp, and SOFT35 hybrid exit', async () => {
  // Pure sizing formula checks
  assert.equal(computeArmorSizeMult('FLIP_SHORT', 10, 10, 20, 0), 0.35);
  assert.equal(computeArmorSizeMult('FLIP_SHORT', 20, 10, 20, 0), 1.0);
  assert.equal(computeArmorSizeMult('FLIP_SHORT', 30, 10, 20, 0), 1.45);
  assert.equal(computeArmorSizeMult('CAPITULATION_FLIP', 30, 60, -25, 0), 1.80); // 1.45*1.45 clamped to 1.80!
  assert.equal(computeArmorSizeMult('CAPITULATION_FLIP', 10, 20, -10, 6), 0.25); // 0.35*0.40*0.35 clamped to 0.25!
  assert.equal(computeArmorSizeMult('CAPITULATION_FLIP', 20, 60, -15, 2), 0.70);
  assert.equal(computeArmorSizeMult('CAPITULATION_FLIP', 20, 60, -15, 4), 0.50);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alab-arm-'));
  const monV2Model = JSON.parse(await fs.readFile(path.resolve('models/wallet_a_monitor_v2.json'), 'utf8'));
  const store = await loadWalletALabStore(path.join(dir, 'arm.json'));
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);

  // Calm market (fl=10%), 3 CAP coins with slDist=24% (8*3=24% -> 1.0x ATR * 0.40 BR_SOFT = 0.40x for #1/#2, *0.70 = 0.28x for #3!)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'A1USDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -8, price: 100, atr: 3, quoteVolume24h: 30_000_000 }),
    makeToken({ symbol: 'A2USDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -8, price: 100, atr: 3, quoteVolume24h: 25_000_000 }),
    makeToken({ symbol: 'A3USDT', code: 'CAPITULATION_FLIP', direction: 'LONG', oiChangePct: -8, price: 100, atr: 3, quoteVolume24h: 20_000_000 })
  ], { nowMs: t0, breadthPct: 30, flushRatePct: 10, monV2Model });
  assert.equal(store.books.A_REBORN_ARMOR_V5_10S.pendingLimits.find((p) => p.symbol === 'A1USDT').marginUsd, 40);
  assert.equal(store.books.A_REBORN_ARMOR_V5_10S.pendingLimits.find((p) => p.symbol === 'A2USDT').marginUsd, 40);
  assert.equal(store.books.A_REBORN_ARMOR_V5_10S.pendingLimits.find((p) => p.symbol === 'A3USDT').marginUsd, 28);
  assert.equal(store.books.A_REBORN_ARMOR_V5_20S.pendingLimits.find((p) => p.symbol === 'A1USDT').marginUsd, 20);
  assert.equal(store.books.A_REBORN_ARMOR_V5_20S.pendingLimits.find((p) => p.symbol === 'A3USDT').marginUsd, 14);

  const card = buildWalletALabScorecard(store);
  assert.equal(card.books.A_REBORN_ARMOR_V5_10S.armorSizing, true);
  assert.equal(card.books.A_REBORN_ARMOR_V5_10S.softSlFrac, 0.35);
  assert.equal(card.books.A_REBORN_ARMOR_V5_20S.armorSizing, true);
});

test('Wallet A-Lab ARMOR_V5_20S_TR50/10S_TR50 trigger TRAIL_LOCK_50_20 after MFE>=50% and expose openMarginFrac', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alab-tr50-'));
  const monV2Model = JSON.parse(await fs.readFile(path.resolve('models/wallet_a_monitor_v2.json'), 'utf8'));
  const store = await loadWalletALabStore(path.join(dir, 'tr50.json'));
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);

  // Open SS_INV LONG at 100 (atr=3 -> slDist=24%)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'TRWINUSDT', code: 'STRONG_SHORT', direction: 'SHORT', fundPct: 0.02, price: 100, atr: 3 })
  ], { nowMs: t0, breadthPct: 30, flushRatePct: 20, monV2Model });
  // Push MFE to +55% at +30m (no close yet!)
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'TRWINUSDT', code: 'NEUTRAL', price: 155 })
  ], { nowMs: t0 + 30 * 60_000, breadthPct: 30, flushRatePct: 20, monV2Model });
  assert.equal(store.books.A_REBORN_ARMOR_V5_20S_TR50.trailLockExits, 0);
  // Check openMarginFrac exposed for live V5+OVL30 calculation
  assert.ok(buildWalletALabScorecard(store).books.A_REBORN_ARMOR_V5_20S_TR50.openMarginFrac > 0);
  // Pull back to +18% (<=20% lock) at +65m (past 1h checkpoint) -> TRAIL_LOCK_50_20 fires in TR50 books ONLY!
  processScanIntoWalletALab(store, [
    makeToken({ symbol: 'TRWINUSDT', code: 'NEUTRAL', price: 118 })
  ], { nowMs: t0 + 65 * 60_000, breadthPct: 30, flushRatePct: 20, monV2Model });
  const c20 = store.books.A_REBORN_ARMOR_V5_20S_TR50.closedTrades.find((t) => t.symbol === 'TRWINUSDT');
  const c10 = store.books.A_REBORN_ARMOR_V5_10S_TR50.closedTrades.find((t) => t.symbol === 'TRWINUSDT');
  assert.ok(c20 && c10);
  assert.equal(c20.exitReason, 'TRAIL_LOCK_50_20');
  assert.equal(c10.exitReason, 'TRAIL_LOCK_50_20');
  assert.equal(store.books.A_REBORN_ARMOR_V5_20S_TR50.trailLockExits, 1);
  assert.equal(store.books.A_REBORN_ARMOR_V5_20S.closedTrades.some((t) => t.symbol === 'TRWINUSDT'), false);
});
