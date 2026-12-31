import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEmptyBeastStore, processBeastTick, refreshShadowBeast, isCleanBeastCryptoPerp } from '../src/backtest/shadowBeast.js';
import { classifyMarketWeather } from '../src/engine/contextEngine.js';

function makeCand(symbol = 'ALTUSDT', qv24h = 20e6) {
  return {
    symbol,
    ctx: { ready: true, failedHi96: true, ch7d: -8, ch14d: -15, qv24h, close1h: 100, dOi24Pct: 3, dRet24Pct: -2, frBps: 1.5 },
    overcrowding: { score: 58, regime: 'BALANCED' },
    quality: { tier: 'PARTIAL', score: 65 }
  };
}

test('isCleanBeastCryptoPerp excludes BTCUSDT and TradFi tickers', () => {
  assert.equal(isCleanBeastCryptoPerp('BTCUSDT'), false);
  assert.equal(isCleanBeastCryptoPerp('XAUUSDT'), false);
  assert.equal(isCleanBeastCryptoPerp('TSLAUSDT'), false);
  assert.equal(isCleanBeastCryptoPerp('SOLUSDT'), true);
});

test('shadowBeast pauses #38 in bull weather, allows #38 and #39 in confirmed bear weather, and settles funding & SL', () => {
  const t0 = Date.UTC(2026, 6, 1, 0, 0, 0);
  const store = createEmptyBeastStore(new Date(t0).toISOString());
  const bullW = classifyMarketWeather({ btcPrice: 90000, btcSma50d: 80000, btc24hPct: 2, altBear30dPct: 35, stablesChg30dPct: 3.5, dvolChg5: 0 });
  const c = makeCand('AAAUSDT');
  processBeastTick(store, [c], { weather: bullW, priceBySym: new Map([['AAAUSDT', 100]]), core31Equity: 1000, nowMs: t0 });
  assert.equal(store.books.FHI96_BEAR_WEATHER.openTrades.length, 0);
  assert.equal(store.books.FHI96_MACRO_LIQ.openTrades.length, 0);
  assert.ok(store.books.FHI96_BEAR_WEATHER.skippedByWeather >= 1);

  const bearW = classifyMarketWeather({ btcPrice: 60000, btcSma50d: 70000, btc24hPct: 1.2, altBear30dPct: 68, stablesChg30dPct: -0.5, dvolChg5: -1.0 });
  const fMap = new Map([['AAAUSDT', { rate: 0.001, nextFundingTimeMs: t0 + 8 * 3_600_000 }]]);
  processBeastTick(store, [c], { weather: bearW, priceBySym: new Map([['AAAUSDT', 100]]), fundingBySym: fMap, core31Equity: 1100, nowMs: t0 + 60_000 });
  assert.equal(store.books.FHI96_BEAR_WEATHER.openTrades.length, 1);
  assert.equal(store.books.FHI96_MACRO_LIQ.openTrades.length, 1);
  assert.equal(store.books.BEAST_UNIFIED.openTrades.length, 1);
  assert.equal(store.books.B_SIMPLE_3_96H.openTrades.length, 1);

  // Advance past funding rollover and hit TP (-20% -> 80)
  const fMap2 = new Map([['AAAUSDT', { rate: 0.001, nextFundingTimeMs: t0 + 16 * 3_600_000 }]]);
  processBeastTick(store, [], { weather: bearW, priceBySym: new Map([['AAAUSDT', 79]]), fundingBySym: fMap2, core31Equity: 1100, nowMs: t0 + 9 * 3_600_000 });
  assert.equal(store.books.FHI96_BEAR_WEATHER.closedTrades.length, 1);
  const tr = store.books.FHI96_BEAR_WEATHER.closedTrades[0];
  assert.equal(tr.exitReason, 'TP');
  assert.ok(tr.fundingPnlUsd > 0);
  assert.ok(tr.netPnlUsd > 0);
});

test('#41 B_SIMPLE_3_96H trades when BTC>=50d (while #38 pauses) and holds until 96h TIME exit', () => {
  const t0 = Date.UTC(2026, 7, 1, 0, 0, 0);
  const store = createEmptyBeastStore(new Date(t0).toISOString());
  const btcUpW = classifyMarketWeather({ btcPrice: 92000, btcSma50d: 85000, btc24hPct: 1.5, altBear30dPct: 68, stablesChg30dPct: 0.2, dvolChg5: -0.5 });
  const c = makeCand('BBBUSDT');
  processBeastTick(store, [c], { weather: btcUpW, priceBySym: new Map([['BBBUSDT', 100]]), nowMs: t0 });
  assert.equal(store.books.FHI96_BEAR_WEATHER.openTrades.length, 0);
  assert.equal(store.books.B_SIMPLE_3_96H.openTrades.length, 1);

  // At 73h #41 is still open (96h max hold!)
  processBeastTick(store, [], { weather: btcUpW, priceBySym: new Map([['BBBUSDT', 96]]), nowMs: t0 + 73 * 3_600_000 });
  assert.equal(store.books.B_SIMPLE_3_96H.openTrades.length, 1);

  // At 96h #41 closes on TIME
  processBeastTick(store, [], { weather: btcUpW, priceBySym: new Map([['BBBUSDT', 95]]), nowMs: t0 + 96 * 3_600_000 });
  assert.equal(store.books.B_SIMPLE_3_96H.closedTrades.length, 1);
  assert.equal(store.books.B_SIMPLE_3_96H.closedTrades[0].exitReason, 'TIME');
});

test('refreshShadowBeast C-37 prefilter scans all >=$10M coins (even +15% 24h) and fetches OI only after FHI96 triggers', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'beast-c37-'));
  const storePath = path.join(tmpDir, 'beast.json');
  const corePath = path.join(tmpDir, 'core.json');
  const t0 = Date.UTC(2026, 8, 1, 0, 0, 0);
  const makeKl = (failHi) => {
    const arr = [];
    for (let i = 0; i < 345; i++) {
      const px = 140 - i * 0.15;
      arr.push([t0 + i * 3_600_000, px, px + 0.5, px - 0.5, px, 1000, 0, 20000 * px, 10, 510]);
    }
    if (failHi) {
      let hi96 = 0;
      for (let i = arr.length - 98; i < arr.length - 2; i++) if (arr[i][2] > hi96) hi96 = arr[i][2];
      arr[arr.length - 2][1] = hi96 - 1;
      arr[arr.length - 2][2] = hi96 + 3;
      arr[arr.length - 2][3] = hi96 - 3;
      arr[arr.length - 2][4] = hi96 - 2;
    }
    return arr;
  };
  const oiHits = [];
  const fetchMock = async (url) => {
    if (url.includes('/ticker/24hr')) {
      return [
        { symbol: 'BTCUSDT', lastPrice: '60000', quoteVolume: '1e9', priceChangePercent: '1.5' },
        { symbol: 'PUMPUSDT', lastPrice: '90', quoteVolume: '25000000', priceChangePercent: '15.0' }, // previously dropped by chg<=8!
        { symbol: 'NOPEUSDT', lastPrice: '50', quoteVolume: '50000000', priceChangePercent: '-2.0' }
      ];
    }
    if (url.includes('/premiumIndex')) return [];
    if (url.includes('symbol=BTCUSDT&interval=1d')) return Array.from({ length: 60 }, (_, i) => [t0 + i * 86_400_000, 70000, 71000, 69000, 70000]);
    if (url.includes('interval=1d&limit=33')) return Array.from({ length: 33 }, (_, i) => [t0 + i * 86_400_000, 100, 101, 99, i < 10 ? 120 : 100]);
    if (url.includes('symbol=PUMPUSDT&interval=1h')) return makeKl(true);
    if (url.includes('symbol=NOPEUSDT&interval=1h')) return makeKl(false);
    if (url.includes('openInterestHist')) { oiHits.push(url); return Array.from({ length: 28 }, (_, i) => ({ sumOpenInterest: 1000 + i * 10 })); }
    if (url.includes('globalLongShortAccountRatio')) return Array.from({ length: 28 }, (_, i) => ({ longAccount: 0.60 - i * 0.002 }));
    if (url.includes('/fundingRate')) return Array(15).fill({ fundingRate: '0.0001' });
    return null;
  };
  try {
    const snap = await refreshShadowBeast({ storePath, core25Path: corePath, fetchJson: fetchMock, allowLiveMacro: false, nowMs: t0 });
    assert.equal(snap.lastUniverseSize, 2);
    assert.equal(snap.lastCandidatesChecked, 2);
    assert.equal(snap.lastPrefilterPassed, 1);
    assert.equal(oiHits.length, 1);
    assert.match(oiHits[0], /PUMPUSDT/);
    assert.equal(snap.dataQualitySummary.partial, 1);
    assert.ok(snap.books.B_SIMPLE_3_96H);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
