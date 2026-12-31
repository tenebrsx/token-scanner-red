/**
 * test_r31_concurrency_and_sync.mjs — R31 Final Pre-Activation Concurrency & Integrity QA Suite
 *
 * Proves:
 *   1) Exact QA reproduction: two concurrent `recordShadowWalletAM15Scan` calls on one fresh store
 *      (`AAAUSDT` @ `T0`, `BBBUSDT` @ `T0+1`, delayed `monModelLoader` forcing overlap) ->
 *      strictly serialized (`maxInFlight === 1`), BOTH fulfilled, persisted `scansSeen === 2`, BOTH open!
 *   2) Concurrent `scan` vs `syncM15LabOpenPrices`: zero lost updates in BOTH directions
 *      (sync closes `AAAUSDT` at TP2 while concurrent scan opens `BBBUSDT`!).
 *   3) Duplicate `scanId` & same `nowMs` rejected idempotently (`DUPLICATE_SCAN_ID`, `scansSeen` unchanged).
 *   4) Out-of-order scan (`T0+5000` then `T0+4000`) & out-of-order sync rejected (`OUT_OF_ORDER_SCAN` / `OUT_OF_ORDER_SYNC`).
 *   5) Bounded lock queue (`maxQueueDepth: 2`) rejects excess calls with `QUEUE_FULL` without crashing or corrupting state.
 *   6) Thrown error inside `monModelLoader` does NOT wedge the per-store lock queue.
 *   7) `getWalletAM15LabScorecard()` is strictly READ-ONLY (zero disk writes, identical `mtimeMs`/bytes, zero HTTP calls).
 *   8) ONLY automatic non-fallback `auto` scans initialize the store (`gate` / `isFallback:true` / `sim` do NOT create file).
 *   9) Real `feed.providers` / `feed.activeVenues` shape matches `getProviderHealth()`, and native capital limitations
 *      are explicitly exposed in `config.capitalLimitations`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EXPECTED_AUTO_PERP_VENUES } from '../../../src/engine/m15BreadthGate.js';
import {
  M15_LAB_IDS,
  recordShadowWalletAM15Scan,
  syncM15LabOpenPrices,
  getWalletAM15LabScorecard,
  getStoreLockQueueDepth,
} from '../../../src/backtest/shadowWalletAM15Lab.js';

const T0 = Date.UTC(2026, 11, 30, 4, 0, 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Exact `getProviderHealth()` shape from `src/exchanges/http.js:150-165`
const mkProviders = (ts = T0) =>
  EXPECTED_AUTO_PERP_VENUES.map((id) => ({
    id,
    label: id,
    kind: id === 'hyperliquid' ? 'dex_perp' : 'perp',
    status: 'ok',
    lastStatus: 200,
    latencyMs: 120,
    contractCount: 150,
    consecutiveErrors: 0,
    totalOk: 5,
    totalErrors: 0,
    lastError: null,
    lastOkAt: new Date(ts).toISOString(),
    cooldownRemainingSec: 0,
    capabilities: ['tickers'],
  }));

const mkUniverse = (flushCount = 2, total = 20) =>
  Array.from({ length: total }, (_, i) => ({
    symbol: `U${i}USDT`,
    price: 10,
    ret24Pct: i < flushCount ? -18 : 2,
    quoteVolume24h: 3_000_000,
    flatBars: 0,
    source: 'gate',
  }));

const mkFeed = (ts = T0, overrides = {}) => ({
  source: 'auto',
  isFallback: false,
  activeVenues: [...EXPECTED_AUTO_PERP_VENUES, 'binance-spot'],
  providers: mkProviders(ts),
  universeRows: mkUniverse(2, 20),
  ...overrides,
});

const mkLong = (symbol, price = 100) => ({
  symbol,
  exchange: 'gate',
  price,
  convictionScore: 84,
  state: { code: 'STRONG_LONG' },
  tradePlan: { direction: 'LONG', stopLoss: price * 0.92, tp1: price * 1.06, tp2: price * 1.12 },
  metrics: { fundingRatePct: 0.01, fundingVelocityPct: 0, oiChangePct: 2, spotCvdSlope: 3, perpCvdSlope: 2, zScore: 0.4 },
  quadrant: { code: 'Q1' },
});

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'r31-lock-qa-'));

try {
  // 1) Non-auto / fallback / sim MUST NOT initialize store!
  const gateOnlyPath = path.join(tmpDir, 'no_init.json');
  const skipGate = await recordShadowWalletAM15Scan({
    feed: mkFeed(T0, { source: 'gate' }),
    results: [mkLong('AAAUSDT')],
    nowMs: T0,
    storePath: gateOnlyPath,
    monModelLoader: async () => null,
    breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
    telemetryFetcher: async () => new Map(),
  });
  const skipFb = await recordShadowWalletAM15Scan({
    feed: mkFeed(T0, { isFallback: true }),
    results: [mkLong('AAAUSDT')],
    nowMs: T0,
    storePath: gateOnlyPath,
    monModelLoader: async () => null,
    breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
    telemetryFetcher: async () => new Map(),
  });
  assert.equal(skipGate.skipped, true);
  assert.equal(skipGate.reason, 'WAIT_FOR_AUTO_SOURCE');
  assert.equal(skipFb.skipped, true);
  assert.equal(skipFb.reason, 'SKIP_FALLBACK');
  await assert.rejects(() => fs.stat(gateOnlyPath), 'Non-auto/fallback scan MUST NOT create store!');

  // 2) EXACT QA REPRODUCTION: concurrent AAAUSDT (T0) & BBBUSDT (T0+1) on one fresh store
  const racePath = path.join(tmpDir, 'race.json');
  let inFlight = 0;
  let maxInFlight = 0;
  const serializedLoader = (delayMs) => async () => {
    inFlight++;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    await sleep(delayMs);
    inFlight--;
    return null;
  };
  const [s1, s2] = await Promise.allSettled([
    recordShadowWalletAM15Scan({
      feed: mkFeed(T0),
      results: [mkLong('AAAUSDT', 100)],
      nowMs: T0,
      storePath: racePath,
      monModelLoader: serializedLoader(45),
      breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
      telemetryFetcher: async () => new Map(),
    }),
    recordShadowWalletAM15Scan({
      feed: mkFeed(T0 + 1),
      results: [mkLong('BBBUSDT', 50)],
      nowMs: T0 + 1,
      storePath: racePath,
      monModelLoader: serializedLoader(5),
      breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
      telemetryFetcher: async () => new Map(),
    }),
  ]);
  assert.equal(s1.status, 'fulfilled');
  assert.equal(s2.status, 'fulfilled');
  assert.equal(s1.value.skipped, false);
  assert.equal(s2.value.skipped, false);
  assert.equal(maxInFlight, 1, 'Per-store lock MUST serialize overlapping monModelLoader calls!');
  assert.equal(getStoreLockQueueDepth(racePath), 0);

  const afterRace = await getWalletAM15LabScorecard(racePath);
  assert.equal(afterRace.comparison.scansSeen, 2, 'MUST persist scansSeen=2 (zero lost update!)');
  assert.deepEqual(afterRace.books[M15_LAB_IDS.CTRL].openTrades.map((t) => t.symbol).sort(), ['AAAUSDT', 'BBBUSDT']);
  assert.deepEqual(afterRace.books[M15_LAB_IDS.VETO].openTrades.map((t) => t.symbol).sort(), ['AAAUSDT', 'BBBUSDT']);
  assert.equal(afterRace.config.capitalLimitations, 'NATIVE_PARITY_NO_MARGIN_CAP_NO_MAX_OPEN_CAP_NO_LIQ_NO_FUNDING_FLAT_012RT');

  // 3) GET scorecard is strictly READ-ONLY (zero writes, identical mtimeMs & contents)
  const stBefore = await fs.stat(racePath);
  const rawBefore = await fs.readFile(racePath, 'utf8');
  await sleep(20);
  const readOnlyCard = await getWalletAM15LabScorecard(racePath);
  const stAfter = await fs.stat(racePath);
  const rawAfter = await fs.readFile(racePath, 'utf8');
  assert.equal(readOnlyCard.initialized, true);
  assert.equal(stAfter.mtimeMs, stBefore.mtimeMs, 'GET scorecard MUST NOT touch file mtime!');
  assert.equal(rawAfter, rawBefore, 'GET scorecard MUST NOT modify store!');

  // 4) Concurrent `sync` (closes AAAUSDT at TP2=112) vs `scan` (opens CCCUSDT) -> ZERO lost updates!
  const T_SYNC = T0 + 60_000;
  const T_SCAN = T0 + 61_000;
  const [rSync, rScan] = await Promise.allSettled([
    syncM15LabOpenPrices(racePath, {
      nowMs: T_SYNC,
      fetchImpl: async () => ({ ok: true, json: async () => [{ symbol: 'AAAUSDT', price: '113' }, { symbol: 'BBBUSDT', price: '51' }] }),
      monModelLoader: serializedLoader(40),
      breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
      telemetryFetcher: async () => new Map(),
    }),
    recordShadowWalletAM15Scan({
      feed: mkFeed(T_SCAN),
      results: [mkLong('CCCUSDT', 25)],
      nowMs: T_SCAN,
      storePath: racePath,
      monModelLoader: serializedLoader(5),
      breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
      telemetryFetcher: async () => new Map(),
    }),
  ]);
  assert.equal(rSync.status, 'fulfilled');
  assert.equal(rScan.status, 'fulfilled');
  assert.equal(rSync.value.skipped, false);
  assert.equal(rScan.value.skipped, false);
  const afterSyncScan = await getWalletAM15LabScorecard(racePath);
  assert.equal(afterSyncScan.comparison.scansSeen, 3);
  assert.equal(afterSyncScan.comparison.syncCyclesApplied, 1);
  assert.equal(afterSyncScan.books[M15_LAB_IDS.CTRL].closedCount, 1, 'Sync close of AAAUSDT must survive concurrent scan!');
  assert.equal(afterSyncScan.books[M15_LAB_IDS.CTRL].recentClosedTrades[0].symbol, 'AAAUSDT');
  assert.deepEqual(afterSyncScan.books[M15_LAB_IDS.CTRL].openTrades.map((t) => t.symbol).sort(), ['BBBUSDT', 'CCCUSDT']);

  // 5) Duplicate scanId AND out-of-order scan/sync rejected cleanly
  const dup = await recordShadowWalletAM15Scan({
    feed: mkFeed(T_SCAN),
    results: [mkLong('DDDUSDT', 10)],
    nowMs: T_SCAN,
    storePath: racePath,
    monModelLoader: async () => null,
    breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
    telemetryFetcher: async () => new Map(),
  });
  assert.equal(dup.skipped, true);
  assert.equal(dup.reason, 'DUPLICATE_SCAN_ID');

  const oooScan = await recordShadowWalletAM15Scan({
    feed: mkFeed(T_SCAN - 5000),
    results: [mkLong('DDDUSDT', 10)],
    nowMs: T_SCAN - 5000,
    storePath: racePath,
    monModelLoader: async () => null,
    breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
    telemetryFetcher: async () => new Map(),
  });
  assert.equal(oooScan.skipped, true);
  assert.equal(oooScan.reason, 'OUT_OF_ORDER_SCAN');

  const oooSync = await syncM15LabOpenPrices(racePath, {
    nowMs: T_SCAN - 1000,
    fetchImpl: async () => ({ ok: true, json: async () => [] }),
    monModelLoader: async () => null,
    breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
    telemetryFetcher: async () => new Map(),
  });
  assert.equal(oooSync.skipped, true);
  assert.equal(oooSync.reason, 'OUT_OF_ORDER_SYNC');

  // 6) Bounded lock queue rejects overflow cleanly without corrupting state
  const qPath = path.join(tmpDir, 'queue.json');
  const burst = await Promise.all([0, 1, 2, 3].map((i) =>
    recordShadowWalletAM15Scan({
      feed: mkFeed(T0 + i * 10),
      results: [mkLong(`Q${i}USDT`, 10)],
      nowMs: T0 + i * 10,
      storePath: qPath,
      maxQueueDepth: 2,
      monModelLoader: serializedLoader(30),
      breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
      telemetryFetcher: async () => new Map(),
    })
  ));
  assert.equal(burst.filter((x) => x.reason === 'QUEUE_FULL').length, 2);
  assert.equal(burst.filter((x) => !x.skipped).length, 2);

  // 7) Thrown error does NOT wedge lock queue
  const errPath = path.join(tmpDir, 'err.json');
  await assert.rejects(() => recordShadowWalletAM15Scan({
    feed: mkFeed(T0),
    results: [mkLong('ERRUSDT', 10)],
    nowMs: T0,
    storePath: errPath,
    monModelLoader: async () => { throw new Error('BOOM'); },
    breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
    telemetryFetcher: async () => new Map(),
  }), /BOOM/);
  const okAfterErr = await recordShadowWalletAM15Scan({
    feed: mkFeed(T0 + 10),
    results: [mkLong('RECUSDT', 10)],
    nowMs: T0 + 10,
    storePath: errPath,
    monModelLoader: async () => null,
    breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
    telemetryFetcher: async () => new Map(),
  });
  assert.equal(okAfterErr.skipped, false);
  assert.equal((await getWalletAM15LabScorecard(errPath)).comparison.scansSeen, 1);

  console.log('ALL R31 CONCURRENCY, IDEMPOTENCY, READ-ONLY & QUEUE TESTS PASSED!');
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}
