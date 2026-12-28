import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchMexcUniverse, resetMexcCaches } from '../src/exchanges/mexc.js';

test('MEXC optimizer applies contractSize, bounds klines, and caches detail/funding/spot misses', async () => {
  resetMexcCaches();
  const calls = [];
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url) => {
    const s = String(url);
    calls.push(s);
    const json = (data, status = 200) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => data
    });

    if (s.endsWith('/ticker')) {
      return json({
        data: [
          { symbol: 'BTC_USDT', riseFallRate: 0.01 },
          {
            symbol: 'FOO_USDT',
            lastPrice: 2,
            riseFallRate: 0.15,
            amount24: 12_000_000,
            fundingRate: -0.0002,
            holdVol: 1000,
            indexPrice: 2.01
          }
        ]
      });
    }
    if (s.endsWith('/detail')) {
      return json({
        data: [
          { symbol: 'FOO_USDT', contractSize: 10, state: 0 }
        ]
      });
    }
    if (s.includes('/kline/FOO_USDT')) {
      assert.ok(s.includes('start=') && s.includes('end='), `expected bounded kline URL, got ${s}`);
      const t = Math.floor(Date.now() / 1000) - 900;
      return json({ data: { time: [t], open: [1.9], high: [2.05], low: [1.85], close: [2.0], vol: [50] } });
    }
    if (s.includes('/depth/FOO_USDT')) {
      return json({ data: { bids: [[1.99, 3]], asks: [[2.01, 4]] } });
    }
    if (s.includes('/deals/FOO_USDT')) {
      return json({ data: [{ p: 2, v: 5, T: 1 }] });
    }
    if (s.includes('/funding_rate/FOO_USDT')) {
      return json({ data: { nextSettleTime: Date.now() + 3_600_000 } });
    }
    if (s.includes('api.mexc.com/api/v3/')) {
      return json({ msg: 'Invalid symbol' }, 400);
    }
    return json({}, 404);
  };

  try {
    const run1 = await fetchMexcUniverse(5);
    assert.equal(run1.length, 1);
    const foo = run1[0];
    // OI USD = holdVol (1000) * contractSize (10) * price (2) = 20,000
    assert.equal(foo.oiUsd, 20_000);
    // Depth qty scaled by contractSize (10)
    assert.equal(foo.orderBook.bids[0][1], 30);
    assert.equal(foo.orderBook.asks[0][1], 40);
    assert.equal(foo.candles[0].volume, 500);
    assert.equal(foo.hasSpotData, false);
    assert.equal(foo.hasOrderBook, true);
    assert.equal(foo.hasOiData, true);

    const firstDetailCount = calls.filter((u) => u.endsWith('/detail')).length;
    const firstFundingCount = calls.filter((u) => u.includes('/funding_rate/')).length;
    const firstSpotCount = calls.filter((u) => u.includes('api.mexc.com/api/v3/')).length;
    assert.equal(firstDetailCount, 1);
    assert.equal(firstFundingCount, 1);
    assert.equal(firstSpotCount, 2);

    // Second scan should hit ALL three caches: 0 extra /detail, 0 extra /funding_rate, 0 extra Spot 400s
    calls.length = 0;
    const run2 = await fetchMexcUniverse(5);
    assert.equal(run2.length, 1);
    assert.equal(calls.filter((u) => u.endsWith('/detail')).length, 0);
    assert.equal(calls.filter((u) => u.includes('/funding_rate/')).length, 0);
    assert.equal(calls.filter((u) => u.includes('api.mexc.com/api/v3/')).length, 0);
  } finally {
    globalThis.fetch = origFetch;
    resetMexcCaches();
  }
});
