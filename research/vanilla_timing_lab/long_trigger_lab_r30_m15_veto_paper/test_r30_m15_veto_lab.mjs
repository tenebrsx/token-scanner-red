/**
 * test_r30_m15_veto_lab.mjs — Isolated Offline Verification Suite for R30 M15 Flush-Veto Pair
 *
 * Proves:
 *   1) `m15BreadthGate.js`: 5/5 fresh ok venues + -15%/$1M/flat<6 >= 30% -> valid+vetoActive;
 *      <30% -> valid+noVeto; partial (4/5), fallback, non-auto, stale, future-skew, degraded,
 *      unknown provenance, unknown rows / <20 active -> ALL fail open (`valid: false, vetoActive: false`).
 *   2) Exact native Wallet A parity between `M15_WA_CTRL` and `M15_WA_VETO30` below 30% breadth.
 *   3) Verified >=30% ONLY vetoes NEW `STRONG_SHORT` and `FLIP_SHORT` entries (`vetoedEntries`,
 *      `vetoedCtrlMatched` exact!), while `STRONG_LONG` and `CAPITULATION_FLIP` open identically in BOTH.
 *   4) Already-open `STRONG_SHORT` trades remain graded and closed IDENTICALLY on the challenger even
 *      when breadth flips >=30% (zero masking bug!).
 *   5) Invalid/partial/stale breadth at >=30% flush does NOT veto and logs exact reason & counts.
 *   6) Atomic persistence + `.bak` recovery + read-only uninitialized scorecard (zero side effects).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  EXPECTED_AUTO_PERP_VENUES,
  FLAT_BARS_PROVENANCE,
  assessAutoBreadthForVeto,
} from '../../../src/engine/m15BreadthGate.js';
import {
  M15_LAB_IDS,
  createEmptyM15LabStore,
  processScanIntoM15LabStore,
  buildM15LabScorecard,
  recordShadowWalletAM15Scan,
  getWalletAM15LabScorecard,
} from '../../../src/backtest/shadowWalletAM15Lab.js';

const T0 = Date.UTC(2026, 11, 30, 3, 0, 0);
const mkProviders = (ts = T0, overrides = {}) =>
  EXPECTED_AUTO_PERP_VENUES.map((id) => ({
    id,
    status: 'ok',
    lastOkAt: new Date(ts).toISOString(),
    ...(overrides[id] || {}),
  }));

const mkUniverse = (flushCount, total = 20, extra = []) => [
  ...Array.from({ length: total }, (_, i) => ({
    symbol: `COIN${i}USDT`,
    price: 10,
    ret24Pct: i < flushCount ? -18 : 2,
    quoteVolume24h: 3_000_000,
    flatBars: 0,
    source: 'gate',
  })),
  ...extra,
];

const mkFeed = ({
  source = 'auto',
  isFallback = false,
  activeVenues = [...EXPECTED_AUTO_PERP_VENUES, 'binance-spot'],
  providers = mkProviders(T0),
  universeRows = mkUniverse(6, 20),
} = {}) => ({ source, isFallback, activeVenues, providers, universeRows });

const mkToken = (symbol, code, direction, price = 100) => ({
  symbol,
  exchange: 'gate',
  price,
  convictionScore: 82,
  state: { code },
  tradePlan: direction === 'SHORT'
    ? { direction: 'SHORT', stopLoss: price * 1.08, tp1: price * 0.94, tp2: price * 0.88 }
    : { direction: 'LONG', stopLoss: price * 0.92, tp1: price * 1.06, tp2: price * 1.12 },
  metrics: { fundingRatePct: -0.01, fundingVelocityPct: 0, oiChangePct: 1, spotCvdSlope: 1, perpCvdSlope: 1, zScore: 0.5 },
  quadrant: { code: 'Q1' },
});

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'r30-m15-test-'));

try {
  // 1) m15BreadthGate matrix
  const gOk30 = assessAutoBreadthForVeto({ feed: mkFeed({ universeRows: mkUniverse(6, 20) }), nowMs: T0 });
  assert.equal(gOk30.valid, true);
  assert.equal(gOk30.vetoActive, true);
  assert.equal(gOk30.flushBreadthPct, 30);
  assert.equal(gOk30.flatBarsProvenance, FLAT_BARS_PROVENANCE);

  const gOk25 = assessAutoBreadthForVeto({ feed: mkFeed({ universeRows: mkUniverse(5, 20) }), nowMs: T0 });
  assert.equal(gOk25.valid, true);
  assert.equal(gOk25.vetoActive, false);
  assert.equal(gOk25.flushBreadthPct, 25);

  const gPartial = assessAutoBreadthForVeto({
    feed: mkFeed({ activeVenues: ['gate', 'mexc', 'bitget', 'okx'] }), // missing hyperliquid
    nowMs: T0,
  });
  assert.equal(gPartial.valid, false);
  assert.equal(gPartial.vetoActive, false);
  assert.equal(gPartial.isPartialSource, true);
  assert.deepEqual(gPartial.missingVenues, ['hyperliquid']);

  const gFb = assessAutoBreadthForVeto({ feed: mkFeed({ isFallback: true }), nowMs: T0 });
  assert.equal(gFb.valid, false);
  assert.equal(gFb.reason, 'FALLBACK_SOURCE');

  const gNonAuto = assessAutoBreadthForVeto({ feed: mkFeed({ source: 'gate' }), nowMs: T0 });
  assert.equal(gNonAuto.valid, false);
  assert.equal(gNonAuto.reason, 'NON_AUTO_SOURCE');

  const gStale = assessAutoBreadthForVeto({ feed: mkFeed({ providers: mkProviders(T0 - 200_000) }), nowMs: T0 });
  assert.equal(gStale.valid, false);
  assert.equal(gStale.vetoActive, false);
  assert.match(gStale.reason, /^STALE_PROVIDER_/);

  const gSkew = assessAutoBreadthForVeto({ feed: mkFeed({ providers: mkProviders(T0 + 120_000) }), nowMs: T0 });
  assert.equal(gSkew.valid, false);
  assert.match(gSkew.reason, /^STALE_PROVIDER_/);

  const gDeg = assessAutoBreadthForVeto({ feed: mkFeed({ providers: mkProviders(T0, { okx: { status: 'degraded' } }) }), nowMs: T0 });
  assert.equal(gDeg.valid, false);
  assert.match(gDeg.reason, /^DEGRADED_PROVIDER_/);

  const gUnkProv = assessAutoBreadthForVeto({ feed: mkFeed({ providers: [] }), nowMs: T0 });
  assert.equal(gUnkProv.valid, false);
  assert.match(gUnkProv.reason, /^UNKNOWN_PROVENANCE_/);

  const gUnkRows = assessAutoBreadthForVeto({
    feed: mkFeed({
      universeRows: mkUniverse(10, 19, [
        { symbol: 'UNK1', price: 1, ret24Pct: -20, quoteVolume24h: null, flatBars: 0 },
        { symbol: 'UNK2', price: 1, ret24Pct: -20, quoteVolume24h: 3e6, flatBars: null },
      ]),
    }),
    nowMs: T0,
  });
  assert.equal(gUnkRows.valid, false);
  assert.equal(gUnkRows.flushBreadthPct, null);
  assert.equal(gUnkRows.excludedUnknown, 2);

  // 2) Full paired Wallet A behavior: parity below 30%, selective veto >=30%, open-position grading parity, invalid no-veto
  const store = createEmptyM15LabStore(T0);

  // Step A: verified 20% breadth -> identical open trades (incl. open SHORT 'OPENSHORTUSDT'!)
  const rA = processScanIntoM15LabStore(store, {
    feed: mkFeed({ universeRows: mkUniverse(4, 20), providers: mkProviders(T0) }),
    results: [mkToken('OPENSHORTUSDT', 'STRONG_SHORT', 'SHORT', 100)],
    nowMs: T0,
  });
  assert.equal(rA.gate.vetoActive, false);
  assert.equal(store.ctrl.openTrades.length, 1);
  assert.equal(store.veto.openTrades.length, 1);

  // Step B: verified 35% breadth ->
  //   - OPENSHORTUSDT hits TP2 (88) -> MUST STILL CLOSE IDENTICALLY IN CHALLENGER!
  //   - NEWSSUSDT (STRONG_SHORT) & NEWFSUSDT (FLIP_SHORT) -> opened in CTRL, VETOED in VETO30!
  //   - NEWLONGUSDT (STRONG_LONG) & NEWCAPUSDT (CAPITULATION_FLIP) -> opened identically in BOTH!
  const T1 = T0 + 60_000;
  const rB = processScanIntoM15LabStore(store, {
    feed: mkFeed({ universeRows: mkUniverse(7, 20), providers: mkProviders(T1) }),
    results: [
      mkToken('OPENSHORTUSDT', 'STRONG_SHORT', 'SHORT', 87), // TP2=88 hit -> closes both!
      mkToken('NEWSSUSDT', 'STRONG_SHORT', 'SHORT', 50),
      mkToken('NEWFSUSDT', 'FLIP_SHORT', 'SHORT', 50),
      mkToken('NEWLONGUSDT', 'STRONG_LONG', 'LONG', 50),
      mkToken('NEWCAPUSDT', 'CAPITULATION_FLIP', 'LONG', 50),
    ],
    nowMs: T1,
  });
  assert.equal(rB.gate.vetoActive, true);
  assert.equal(store.ctrl.closedTrades.length, 1);
  assert.equal(store.veto.closedTrades.length, 1);
  assert.equal(store.veto.closedTrades[0].netPnlPct, store.ctrl.closedTrades[0].netPnlPct, 'Open SHORT grading MUST stay identical under active veto!');
  assert.equal(store.veto.closedTrades[0].exitReason, 'TP2_HIT');

  assert.deepEqual(
    store.ctrl.openTrades.map((t) => t.symbol).sort(),
    ['NEWCAPUSDT', 'NEWFSUSDT', 'NEWLONGUSDT', 'NEWSSUSDT', 'OPENSHORTUSDT'].sort(),
  );
  assert.deepEqual(
    store.veto.openTrades.map((t) => t.symbol).sort(),
    ['NEWCAPUSDT', 'NEWLONGUSDT'].sort(),
  );
  // All 3 (OPENSHORTUSDT same-scan re-entry + NEWSSUSDT + NEWFSUSDT) opened in CTRL and vetoed in VETO30!
  assert.equal(store.stats.vetoedEntries, 3);
  assert.equal(store.stats.vetoedCtrlMatched, 3);
  assert.equal(store.stats.vetoedSignalTicks, 3);

  // Step C: repeated signal tick on already-vetoed NEWSSUSDT within 1h increments ticks only, not unique entries
  const T2 = T1 + 60_000;
  processScanIntoM15LabStore(store, {
    feed: mkFeed({ universeRows: mkUniverse(7, 20), providers: mkProviders(T2) }),
    results: [mkToken('NEWSSUSDT', 'STRONG_SHORT', 'SHORT', 50)],
    nowMs: T2,
  });
  assert.equal(store.stats.vetoedEntries, 3);
  assert.equal(store.stats.vetoedSignalTicks, 4);

  // Step D: partial 4/5 universe with 50% flush -> MUST NOT VETO, logs invalid reason & candidate count!
  const T3 = T2 + 60_000;
  processScanIntoM15LabStore(store, {
    feed: mkFeed({ activeVenues: ['gate', 'mexc', 'bitget', 'okx'], universeRows: mkUniverse(10, 20), providers: mkProviders(T3) }),
    results: [mkToken('INVSHORTUSDT', 'STRONG_SHORT', 'SHORT', 40)],
    nowMs: T3,
  });
  assert.ok(store.ctrl.openTrades.some((t) => t.symbol === 'INVSHORTUSDT'));
  assert.ok(store.veto.openTrades.some((t) => t.symbol === 'INVSHORTUSDT'), 'Partial universe MUST NOT veto short entry!');
  assert.equal(store.stats.noVetoInvalidBreadthScans, 1);
  assert.equal(store.stats.noVetoInvalidShortCandidates, 1);
  assert.equal(store.stats.noVetoInvalidReasons.PARTIAL_SOURCE_MISSING_HYPERLIQUID, 1);
  assert.equal(store.invalidBreadthEvents.length, 1);

  const sc = buildM15LabScorecard(store);
  assert.equal(sc.config.slABStatus, 'BLOCKED_MISSING_EXACT_1M_SPOT_PERP_TAKER_AND_BTC_FEEDS');
  assert.equal(sc.books[M15_LAB_IDS.CTRL].openNotionalUsd, 1800);
  assert.equal(sc.books[M15_LAB_IDS.VETO].openNotionalUsd, 900);
  assert.equal(sc.comparison.exposureDiffPct, -90);

  // 3) Persistence, .bak backup, and zero-side-effect uninitialized scorecard
  const storePath = path.join(tmpDir, 'm15_lab.json');
  const uninit = await getWalletAM15LabScorecard(storePath);
  assert.equal(uninit.initialized, false);
  await assert.rejects(() => fs.stat(storePath), 'Reading uninitialized scorecard must NOT create file!');

  await recordShadowWalletAM15Scan({
    feed: mkFeed({ universeRows: mkUniverse(8, 20), providers: mkProviders(T0) }),
    results: [mkToken('PERSISTUSDT', 'STRONG_SHORT', 'SHORT', 20)],
    nowMs: T0,
    storePath,
    monModelLoader: async () => null,
    breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
    telemetryFetcher: async () => new Map(),
  });
  await recordShadowWalletAM15Scan({
    feed: mkFeed({ universeRows: mkUniverse(8, 20), providers: mkProviders(T1) }),
    results: [mkToken('PERSISTUSDT', 'STRONG_SHORT', 'SHORT', 21)],
    nowMs: T1,
    storePath,
    monModelLoader: async () => null,
    breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
    telemetryFetcher: async () => new Map(),
  });
  const bakStat = await fs.stat(`${storePath}.bak`);
  assert.ok(bakStat.size > 0, 'Atomic writer must maintain .bak backup');
  const reloaded = await getWalletAM15LabScorecard(storePath, {
    fetchImpl: async () => ({ ok: false }),
    monModelLoader: async () => null,
    breadthLoader: async () => ({ flPct: NaN, brPct: NaN }),
    telemetryFetcher: async () => new Map(),
  });
  assert.equal(reloaded.initialized, true);
  assert.equal(reloaded.books[M15_LAB_IDS.CTRL].openCount, 1);
  assert.equal(reloaded.books[M15_LAB_IDS.VETO].openCount, 0);
  assert.equal(reloaded.comparison.vetoedEntries, 1);
  assert.equal(reloaded.comparison.vetoedCtrlMatched, 1);

  console.log('ALL R30 M15 FLUSH-VETO PAPER LAB TESTS PASSED!');
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}
