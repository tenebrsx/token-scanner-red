import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMultiVenueRoute } from '../src/engine/smartOrderRouter.js';

function makeBook(mid, spreadBps, depthPerLvlUsd) {
  const half = mid * (spreadBps / 20_000);
  const bids = [], asks = [];
  for (let i = 0; i < 10; i++) {
    const bp = mid - half - i * mid * 0.001;
    const ap = mid + half + i * mid * 0.001;
    bids.push([bp, depthPerLvlUsd / bp]);
    asks.push([ap, depthPerLvlUsd / ap]);
  }
  return { bids, asks };
}

test('evaluateMultiVenueRoute picks tighter/deeper venue, splits $100k, and excludes dislocated perp outlier', () => {
  const books = {
    gate: makeBook(100, 12, 10_000),   // pinned: wide spread, medium depth
    okx: makeBook(100, 2, 40_000),     // best: tight spread, deep book
    bitget: makeBook(100, 4, 25_000),  // solid 2nd venue for splitting
    mexc: makeBook(140, 2, 100_000)    // +40% dislocated fake outlier -> must be excluded!
  };
  const r = evaluateMultiVenueRoute(books, { symbol: 'SOLUSDT', side: 'BUY', pinnedSource: 'gate', notionalUsd: 10_000 });
  assert.equal(r.ok, true);
  assert.equal(r.bestVenue, 'okx');
  assert.equal(r.switchedVenue, true);
  assert.deepEqual(r.dislocatedVenues, ['mexc']);
  assert.ok(r.savedSpreadBps > 8, `Expected savedSpreadBps > 8, got ${r.savedSpreadBps}`);
  assert.ok(r.splitImp100kBps <= r.pinnedImp100kBps, `Expected split <= pinned (${r.splitImp100kBps} vs ${r.pinnedImp100kBps})`);
  assert.ok(r.totalSafe20Usd > r.pinnedSafe20Usd * 2);

  const ex = evaluateMultiVenueRoute(books, { symbol: 'SOLUSDT', side: 'BUY', pinnedSource: 'gate', notionalUsd: 10_000, excludeVenues: ['okx', 'mexc'] });
  assert.equal(ex.ok, true);
  assert.equal(ex.bestVenue, 'bitget');
  assert.equal(ex.venuesChecked, 2);
});
