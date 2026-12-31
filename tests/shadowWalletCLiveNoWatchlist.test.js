import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  loadWalletCStore,
  saveWalletCStore,
  processScanIntoWalletC,
  buildWalletCScorecard,
  buildLiveWalletCScorecard,
  recordShadowWalletCScan,
  getWalletCScorecard,
  recordShadowWalletCCoreScan,
  getWalletCCoreScorecard
} from '../src/backtest/shadowWalletC.js';
import {
  recordShadowWalletC1mScan,
  getWalletC1mScorecard
} from '../src/backtest/shadowWalletC1m.js';

function baseStore(overrides = {}) {
  return {
    startedAt: '2026-12-26T23:04:27.839Z',
    openTrades: [],
    closedTrades: [],
    watchlist: {},
    watchlistCooldowns: {},
    watchlistFiresCount: 43,
    fundArmed: {},
    fundCooldowns: {},
    fundUnwindFiresCount: 24,
    posPreCooldowns: {},
    posPreFiresCount: 3,
    lastFundingMeta: {},
    thesisExitsCount: 0,
    profitLocksCount: 0,
    breadthSkipsCount: 0,
    floorGuardSkipsCount: 0,
    shortSlCapsCount: 0,
    lastBreadthGreenPct: 50,
    ...overrides
  };
}

function makeArmedCandidate(symbol, armedAtMs, peakPrice = 1.0, peakOi = 10_000_000) {
  return {
    symbol,
    exchange: 'binance',
    trigger: 'NEAR_EXHAUSTION',
    armedAtMs,
    peakPrice,
    peakTsMs: armedAtMs,
    peakOi,
    lastPrice: peakPrice,
    lastVwap: peakPrice * 0.9,
    lastZScore: 2.4,
    lastSpotCvd: -5,
    lastOiChangePct: 0.5,
    lastState: 'NEAR_EXHAUSTION',
    pullbackPct: 0,
    minsSincePeak: 0,
    estSl: Number((peakPrice * 1.015).toPrecision(6)),
    gates: { vetoClear: false, hold15m: false, pullback: false, cvd: false, oiFade: false },
    readyCount: 0,
    lastUpdatedAt: new Date(armedAtMs).toISOString()
  };
}

function makeFiveGateFireToken(symbol, price = 0.97, vwap = 0.90) {
  return {
    symbol,
    exchange: 'binance',
    price,
    change24hPct: 18,
    convictionScore: 80,
    state: { code: 'NEUTRAL' },
    vetoes: [],
    metrics: {
      vwap,
      zScore: 1.5,
      spotCvdSlope: -25,
      oiUsd: 9_000_000,
      oiChangePct: -2.0,
      oiDivergenceBearish: true,
      volRegime: { atr: 0.02 }
    }
  };
}

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'walletc-wl-off-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function withMockFetch(mockImpl, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = mockImpl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = orig;
  }
}

test('recordShadowWalletCScan blocks arming all 3 triggers and keeps pre-existing 5/5-ready candidates inert', async () => {
  await withTempDir(async (dir) => {
    const storePath = path.join(dir, 'wallet_c.json');
    const armedAtMs = Date.now() - 30 * 60_000;
    const preExisting = {
      PLAYUSDT: makeArmedCandidate('PLAYUSDT', armedAtMs, 1.0, 10_000_000),
      FRAXUSDT: makeArmedCandidate('FRAXUSDT', armedAtMs, 2.0, 8_000_000),
      ZECUSDT: makeArmedCandidate('ZECUSDT', armedAtMs, 50.0, 12_000_000),
      PUMPUSDT: makeArmedCandidate('PUMPUSDT', armedAtMs, 0.5, 6_000_000),
      BANANAUSDT: makeArmedCandidate('BANANAUSDT', armedAtMs, 10.0, 4_000_000),
      YBUSDT: makeArmedCandidate('YBUSDT', armedAtMs, 1.5, 5_000_000)
    };
    await saveWalletCStore(baseStore({ watchlist: preExisting }), storePath);

    const tokens = [
      // Pre-existing PLAYUSDT now satisfies ALL 5 firing gates simultaneously
      makeFiveGateFireToken('PLAYUSDT', 0.97, 0.90),
      // New coins matching every single Watchlist arm trigger
      {
        symbol: 'NEWSQZUSDT',
        exchange: 'binance',
        price: 1.0,
        change24hPct: 12,
        convictionScore: 70,
        state: { code: 'SQUEEZE_TRAP' },
        metrics: { zScore: 1.8, oiUsd: 5_000_000, volRegime: { atr: 0.03 } }
      },
      {
        symbol: 'NEWEXHUSDT',
        exchange: 'binance',
        price: 1.0,
        change24hPct: 15,
        convictionScore: 72,
        state: { code: 'NEAR_EXHAUSTION' },
        metrics: { zScore: 2.1, oiUsd: 5_000_000, volRegime: { atr: 0.03 } }
      },
      {
        symbol: 'NEWPARAUSDT',
        exchange: 'binance',
        price: 1.0,
        change24hPct: 28,
        convictionScore: 68,
        state: { code: 'NEUTRAL' },
        metrics: { zScore: 2.6, oiUsd: 5_000_000, volRegime: { atr: 0.03 } }
      }
    ];

    const res = await recordShadowWalletCScan('binance', tokens, { storePath });
    assert.equal(res.skipped, false);
    assert.equal(res.opened, 0);
    assert.equal(res.watchlistChanged, 0);

    const after = await loadWalletCStore(storePath);
    assert.equal(after.openTrades.length, 0, 'Pre-existing ready candidate must not fire');
    assert.equal(after.watchlistFiresCount, 43, 'Historical fire counter must remain unchanged');
    assert.deepEqual(after.watchlist, preExisting, 'Pre-existing watchlist rows must remain untouched and inert');
    assert.equal(after.watchlist.NEWSQZUSDT, undefined);
    assert.equal(after.watchlist.NEWEXHUSDT, undefined);
    assert.equal(after.watchlist.NEWPARAUSDT, undefined);

    // sim source still skipped cleanly
    const simRes = await recordShadowWalletCScan('sim', tokens, { storePath });
    assert.deepEqual(simRes, { skipped: true });
  });
});

test('existing open WATCHLIST_SHORT trades stay open without forced close and exit normally via SL, TP2, THESIS_DEAD, TIME_EXIT, and price-only sync', async () => {
  const openWlTrade = (overrides = {}) => ({
    id: 'C-WL-PUMPFUNUSDT-1798495083865',
    symbol: 'PUMPFUNUSDT',
    exchange: 'binance',
    state: 'WATCHLIST_SHORT',
    watchlistTrigger: 'NEAR_EXHAUSTION',
    currentScannerState: 'NEUTRAL',
    direction: 'SHORT',
    convictionScore: 75,
    entryTime: new Date(Date.now() - 60 * 60_000).toISOString(),
    entryPrice: 0.003465,
    lastPrice: 0.003481,
    stopLoss: 0.00356889,
    initialStopLoss: 0.00356889,
    tp1: 0.00332749,
    tp2: 0.00324081,
    atr: 0.00005,
    tp1Filled: false,
    trailed: false,
    invalidStreak: 0,
    exhaustStreak: 0,
    marginUsd: 98.89,
    leverage: 3,
    notionalUsd: 296.67,
    ...overrides
  });

  await withTempDir(async (dir) => {
    // 1. Mid-range scan keeps open WATCHLIST_SHORT open (no forced closure)
    const pMid = path.join(dir, 'mid.json');
    await saveWalletCStore(baseStore({ openTrades: [openWlTrade()] }), pMid);
    await recordShadowWalletCScan('binance', [
      { symbol: 'PUMPFUNUSDT', exchange: 'binance', price: 0.00345, state: { code: 'NEUTRAL' }, metrics: { spotCvdSlope: 0 } }
    ], { storePath: pMid });
    const midAfter = await loadWalletCStore(pMid);
    assert.equal(midAfter.openTrades.length, 1);
    assert.equal(midAfter.openTrades[0].state, 'WATCHLIST_SHORT');
    assert.equal(midAfter.closedTrades.length, 0);

    // 2. Normal HARD_SL exit works via recordShadowWalletCScan
    const pSl = path.join(dir, 'sl.json');
    await saveWalletCStore(baseStore({ openTrades: [openWlTrade()] }), pSl);
    const slDelta = await recordShadowWalletCScan('binance', [
      { symbol: 'PUMPFUNUSDT', exchange: 'binance', price: 0.0036, state: { code: 'NEUTRAL' }, metrics: { spotCvdSlope: 0 } }
    ], { storePath: pSl });
    assert.equal(slDelta.closed, 1);
    const slAfter = await loadWalletCStore(pSl);
    assert.equal(slAfter.openTrades.length, 0);
    assert.equal(slAfter.closedTrades[0].exitReason, 'HARD_SL');
    assert.equal(slAfter.closedTrades[0].state, 'WATCHLIST_SHORT');

    // 3. Normal TP2_HIT exit works via recordShadowWalletCScan
    const pTp2 = path.join(dir, 'tp2.json');
    await saveWalletCStore(baseStore({ openTrades: [openWlTrade()] }), pTp2);
    await recordShadowWalletCScan('binance', [
      { symbol: 'PUMPFUNUSDT', exchange: 'binance', price: 0.0032, state: { code: 'NEUTRAL' }, metrics: { spotCvdSlope: 0 } }
    ], { storePath: pTp2 });
    const tp2After = await loadWalletCStore(pTp2);
    assert.equal(tp2After.openTrades.length, 0);
    assert.equal(tp2After.closedTrades[0].exitReason, 'TP2_HIT');

    // 4. Normal 2-scan THESIS_DEAD exit (WATCHLIST_SHORT-specific) still works
    const pTd = path.join(dir, 'td.json');
    await saveWalletCStore(baseStore({ openTrades: [openWlTrade()] }), pTd);
    const oppTok = { symbol: 'PUMPFUNUSDT', exchange: 'binance', price: 0.00349, state: { code: 'STRONG_LONG' }, metrics: { spotCvdSlope: 15 } };
    await recordShadowWalletCScan('binance', [oppTok], { storePath: pTd });
    assert.equal((await loadWalletCStore(pTd)).openTrades.length, 1, 'First opposing scan only increments streak');
    await recordShadowWalletCScan('binance', [oppTok], { storePath: pTd });
    const tdAfter = await loadWalletCStore(pTd);
    assert.equal(tdAfter.openTrades.length, 0);
    assert.equal(tdAfter.closedTrades[0].exitReason, 'THESIS_DEAD');

    // 5. Normal 8h TIME_EXIT works
    const pTime = path.join(dir, 'time.json');
    await saveWalletCStore(baseStore({
      openTrades: [openWlTrade({ entryTime: new Date(Date.now() - 9 * 60 * 60_000).toISOString() })]
    }), pTime);
    await recordShadowWalletCScan('binance', [
      { symbol: 'PUMPFUNUSDT', exchange: 'binance', price: 0.00345, state: { code: 'NEUTRAL' }, metrics: { spotCvdSlope: 0 } }
    ], { storePath: pTime });
    const timeAfter = await loadWalletCStore(pTime);
    assert.equal(timeAfter.openTrades.length, 0);
    assert.equal(timeAfter.closedTrades[0].exitReason, 'TIME_EXIT');

    // 6. getWalletCScorecard price-only sync (mocked fetch, zero network) exits on SL and stays truthful
    const pSync = path.join(dir, 'sync.json');
    await saveWalletCStore(baseStore({
      openTrades: [openWlTrade()],
      watchlist: { PLAYUSDT: makeArmedCandidate('PLAYUSDT', Date.now() - 10_000) }
    }), pSync);
    await withMockFetch(async () => ({
      ok: true,
      async json() { return [{ symbol: 'PUMPFUNUSDT', price: '0.0036' }]; }
    }), async () => {
      const card = await getWalletCScorecard(pSync);
      assert.equal(card.openCount, 0);
      assert.equal(card.closedCount, 1);
      assert.equal(card.recentClosedTrades[0].exitReason, 'HARD_SL');
      assert.equal(card.watchlistShortEnabled, false);
      assert.equal(card.watchlistCount, 0);
      assert.equal(card.inactiveWatchlistCount, 1);
    });
  });
});

test('STRONG_SHORT, STRONG_LONG, FLIP_SHORT, CAPITULATION_FLIP, FUNDING_UNWIND, and POS_FUND_PRE history remain intact', async () => {
  await withTempDir(async (dir) => {
    const storePath = path.join(dir, 'entries.json');
    const histClosed = [
      { id: 'H-WL-1', symbol: 'OLDWLUSDT', state: 'WATCHLIST_SHORT', direction: 'SHORT', entryPrice: 1, exitPrice: 0.95, exitReason: 'TP2_HIT', netPnlPct: 4.88, pnlUsd: 14.64, marginUsd: 100, leverage: 3, notionalUsd: 300 },
      { id: 'H-PF-1', symbol: 'OLDPFUSDT', state: 'POS_FUND_PRE', direction: 'SHORT', entryPrice: 2, exitPrice: 1.98, exitReason: 'TIME_EXIT', netPnlPct: 0.88, pnlUsd: 2.64, marginUsd: 100, leverage: 3, notionalUsd: 300 }
    ];
    await saveWalletCStore(baseStore({
      closedTrades: histClosed,
      lastFundingMeta: {
        NEGFUNDUSDT: {
          nextSettlementIso: '2026-12-29T16:00:00.000Z',
          minsRemaining: 2,
          fundingRatePct: -0.08,
          seenAtMs: Date.now() - 60_000
        }
      }
    }), storePath);

    const tokens = [
      {
        symbol: 'SSUSDT', exchange: 'binance', price: 10, change24hPct: -4, convictionScore: 85,
        state: { code: 'STRONG_SHORT' },
        metrics: { zScore: -1.5, spotCvdSlope: -20, volRegime: { atr: 0.3 } },
        tradePlan: { direction: 'SHORT', stopLoss: 10.5, tp1: 9.5, tp2: 9.0 }
      },
      {
        symbol: 'SLUSDT', exchange: 'binance', price: 10, change24hPct: 5, convictionScore: 82,
        state: { code: 'STRONG_LONG' },
        metrics: { zScore: 1.5, spotCvdSlope: 30, oiChangePct: 12, fundingRatePct: 0.005, volRegime: { atr: 0.3 } },
        tradePlan: { direction: 'LONG', stopLoss: 9.6, tp1: 10.5, tp2: 11.0 }
      },
      {
        symbol: 'FLIPUSDT', exchange: 'binance', price: 10, change24hPct: 2, convictionScore: 80,
        state: { code: 'FLIP_SHORT' },
        metrics: { zScore: 1.2, spotCvdSlope: -18, volRegime: { atr: 0.3 }, structure: { recentSwingLow: 9.0 } },
        tradePlan: { direction: 'SHORT', stopLoss: 10.5, tp1: 9.4, tp2: 8.8 }
      },
      {
        symbol: 'CAPUSDT', exchange: 'binance', price: 10, change24hPct: -12, convictionScore: 84,
        state: { code: 'CAPITULATION_FLIP' },
        metrics: { zScore: -2.0, spotCvdSlope: 25, volRegime: { atr: 0.3 } },
        tradePlan: { direction: 'LONG', stopLoss: 9.5, tp1: 10.6, tp2: 11.2 }
      },
      {
        symbol: 'NEGFUNDUSDT', exchange: 'binance', price: 5.0, change24hPct: 1, convictionScore: 70,
        state: { code: 'NEUTRAL' },
        metrics: { vwap: 4.9, fundingRatePct: -0.02, fundingClock: { nextSettlementIso: '2026-12-30T00:00:00.000Z', minsRemaining: 478 }, volRegime: { atr: 0.15 } }
      }
    ];

    const snapMetaBySymbol = new Map([['FLIPUSDT', { low48: 9.0 }]]);
    await recordShadowWalletCScan('binance', tokens, { snapMetaBySymbol, storePath });

    // Backdate fundArmed entry by 5m and confirm FUNDING_UNWIND fires normally
    const mid = await loadWalletCStore(storePath);
    assert.ok(mid.fundArmed.NEGFUNDUSDT, 'FUNDING_UNWIND must still arm on crossed negative funding');
    mid.fundArmed.NEGFUNDUSDT.armedAtMs = Date.now() - 5 * 60_000;
    await saveWalletCStore(mid, storePath);

    await recordShadowWalletCScan('binance', [
      {
        symbol: 'NEGFUNDUSDT', exchange: 'binance', price: 4.95, change24hPct: 0, convictionScore: 75,
        state: { code: 'NEUTRAL' }, vetoes: [],
        metrics: { vwap: 4.9, spotCvdSlope: -18, fundingRatePct: -0.02, fundingClock: { nextSettlementIso: '2026-12-30T00:00:00.000Z', minsRemaining: 473 }, volRegime: { atr: 0.15 } }
      }
    ], { storePath });

    const finalStore = await loadWalletCStore(storePath);
    const statesOpened = new Set(finalStore.openTrades.map((t) => t.state));
    assert.deepEqual(
      statesOpened,
      new Set(['STRONG_SHORT', 'STRONG_LONG', 'FLIP_SHORT', 'CAPITULATION_FLIP', 'FUNDING_UNWIND'])
    );
    assert.equal(finalStore.fundUnwindFiresCount, 25);

    const card = buildLiveWalletCScorecard(finalStore);
    assert.deepEqual(card.excludeStates, ['WATCHLIST_SHORT']);
    assert.equal(card.watchlistShortEnabled, false);
    assert.equal(card.posPreFiresCount, 3);
    assert.equal(card.watchlistFiresCount, 43);
    assert.equal(card.byState.WATCHLIST_SHORT.trades, 1);
    assert.equal(card.byState.POS_FUND_PRE.trades, 1);
    assert.equal(card.closedCount, 2);
    assert.match(card.name, /Watchlist Short Disabled/i);
    assert.match(card.rulesSummary, /Watchlist Short Disabled/i);
    assert.match(card.rulesSummary, /FUNDING_UNWIND/);
    assert.match(card.rulesSummary, /POS_FUND_PRE/);
  });
});

test('default processScanIntoWalletC, buildWalletCScorecard, C-1m, and C-Core remain unmodified', async () => {
  await withTempDir(async (dir) => {
    const t0 = Date.UTC(2026, 11, 29, 12, 0, 0);
    const t1 = t0 + 20 * 60_000;

    // 1. Default processScanIntoWalletC STILL arms and fires WATCHLIST_SHORT
    const defStore = baseStore();
    processScanIntoWalletC(defStore, [
      {
        symbol: 'PLAYUSDT', exchange: 'binance', price: 1.0, change24hPct: 25, convictionScore: 80,
        state: { code: 'NEAR_EXHAUSTION' },
        metrics: { zScore: 2.3, oiUsd: 10_000_000, volRegime: { atr: 0.02 } }
      }
    ], { nowMs: t0 });
    assert.ok(defStore.watchlist.PLAYUSDT, 'Default harness must still arm WATCHLIST_SHORT');
    const defCardPre = buildWalletCScorecard(defStore);
    assert.equal(defCardPre.watchlistCount, 1);
    assert.equal(defCardPre.watchlistEntries.length, 1);
    assert.equal(defCardPre.watchlistShortEnabled, undefined);
    assert.equal(defCardPre.excludeStates, undefined);

    processScanIntoWalletC(defStore, [makeFiveGateFireToken('PLAYUSDT', 0.97, 0.90)], { nowMs: t1 });
    assert.equal(defStore.openTrades.length, 1);
    assert.equal(defStore.openTrades[0].state, 'WATCHLIST_SHORT');

    // 2. Live scorecard hides inert watchlist from active fields without deleting it
    const liveStore = baseStore({
      watchlist: { PLAYUSDT: makeArmedCandidate('PLAYUSDT', t0) }
    });
    const liveCard = buildLiveWalletCScorecard(liveStore);
    assert.equal(liveCard.watchlistCount, 0);
    assert.deepEqual(liveCard.watchlistEntries, []);
    assert.equal(liveCard.inactiveWatchlistCount, 1);
    assert.equal(liveCard.inactiveWatchlistEntries[0].symbol, 'PLAYUSDT');
    assert.ok(liveStore.watchlist.PLAYUSDT, 'buildLiveWalletCScorecard must not mutate store');

    // 3. C-Core remains unchanged (still vetoes WATCHLIST_SHORT + POS_FUND_PRE and keeps original metadata)
    const corePath = path.join(dir, 'c_core.json');
    await saveWalletCStore(baseStore({ watchlistFiresCount: 0, posPreFiresCount: 0, fundUnwindFiresCount: 0 }), corePath);
    await recordShadowWalletCCoreScan('binance', [
      {
        symbol: 'PUMPUSDT', exchange: 'binance', price: 1.0, change24hPct: 30, convictionScore: 80,
        state: { code: 'SQUEEZE_TRAP' },
        metrics: { zScore: 2.5, oiUsd: 5_000_000, volRegime: { atr: 0.03 } }
      }
    ], { storePath: corePath });
    const coreCard = await getWalletCCoreScorecard(corePath);
    assert.equal(coreCard.name, 'Wallet C-Core (Challenger · ex-WATCHLIST_SHORT / ex-POS_FUND_PRE)');
    assert.equal(coreCard.watchlistShortEnabled, undefined);
    assert.equal(coreCard.rulesSummary.includes('Watchlist Short Disabled'), false);
    assert.equal(coreCard.watchlistCount, 0);

    // 4. C-1m remains unchanged (still arms WATCHLIST_SHORT and keeps original metadata)
    const c1mPath = path.join(dir, 'c1m.json');
    await saveWalletCStore(baseStore({ watchlistFiresCount: 0, posPreFiresCount: 0, fundUnwindFiresCount: 0 }), c1mPath);
    const closedBarTime = Date.now() - 120_000;
    const mockKlines = [
      [closedBarTime, '1.0', '1.01', '0.99', '1.0', '100', '0', '0', '0', '40', '0'],
      [closedBarTime + 60_000, '1.0', '1.01', '0.99', '1.0', '100', '0', '0', '0', '40', '0'],
      [Date.now(), '1.0', '1.01', '0.99', '1.0', '50', '0', '0', '0', '25', '0']
    ];
    await withMockFetch(async () => ({
      ok: true,
      async json() { return mockKlines; }
    }), async () => {
      await recordShadowWalletC1mScan('binance', [
        {
          symbol: 'PUMPUSDT', exchange: 'binance', price: 1.0, change24hPct: 30, convictionScore: 80,
          state: { code: 'SQUEEZE_TRAP' },
          metrics: { zScore: 2.5, oiUsd: 5_000_000, volRegime: { atr: 0.03 } }
        }
      ], { storePath: c1mPath });
      const c1mCard = await getWalletC1mScorecard(c1mPath);
      assert.equal(c1mCard.name, 'Wallet C-1m (Closed 1m Candle · Champion)');
      assert.equal(c1mCard.watchlistShortEnabled, undefined);
      assert.equal(c1mCard.watchlistCount, 1);
      assert.equal(c1mCard.watchlistEntries[0].symbol, 'PUMPUSDT');
    });
  });
});
