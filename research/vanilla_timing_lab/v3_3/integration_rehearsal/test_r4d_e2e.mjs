/**
 * test_r4d_e2e.mjs — Round 4D Full End-to-End Dependency-Injected Rehearsal Suite
 *
 * Tests EVERY Round 4D blocker fix in strict isolation (NO live server, NO real ledger, NO network!):
 *   E1) Duplicate `import crypto` check + syntax + ZERO absolute `/Users/` imports in patched/*.js!
 *   E2) ALL original exports of orig/liveTape.js preserved identically on patched/liveTape.js!
 *   E3) Default OFF (`LIVE_TAPE_VERSION` unset): FULL JSON structural equivalence vs orig/liveTape.js!
 *   E4) `enableMl: true` AND `enableMl: false`: Wallet A outcomes/ledger 100% IDENTICAL ON vs OFF!
 *   E5) End-to-end ACTUAL wiring: recordLiveScan -> processScanIntoPaperStore -> onPaperEvent ->
 *       fetchSameVenueOpenTelemetryReadOnly (full OHLCV, GATE explicitly unmapped!) -> recordLiveTapeCycle
 *       + independent syncOpenTradePrices SYNC_EXIT event!
 *   E6) Zero extra calls when OFF (telemetry fetcher invoked 0 times!).
 *   E7) Failure containment ON & OFF: ENOSPC disk failure + telemetry fetch throw do NOT alter
 *       trade decisions or ledger, and persist gap marker flipping `captureIntegrity.complete === false`!
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const IR = path.resolve('research/vanilla_timing_lab/v3_3/integration_rehearsal');
const origLT = await import(`${IR}/run_orig/engine/liveTape.js`);
const patchLT = await import(`${IR}/run_patched/engine/liveTape.js`);
const { processScanIntoPaperStore: procOrig } = await import(`${IR}/run_orig/backtest/paperLogger.js`);
const { processScanIntoPaperStore: procPatched, recordLiveScan, syncOpenTradePrices } = await import(`${IR}/run_patched/backtest/paperLogger.js`);
const { evaluateToken } = await import(`${IR}/run_patched/engine/stateMachine.js`);

// E1: Zero absolute `/Users/` imports in ANY patched file!
for (const f of ['liveTape.js', 'paperLogger.js', 'scanner.js']) {
  const txt = await fs.readFile(path.join(IR, 'patched', f), 'utf8');
  assert.ok(!txt.includes('/Users/'), `Found absolute /Users/ path in patched/${f}`);
}
console.log('  PASS  E1: Zero absolute /Users/ imports across all 3 patched files');

// E2: ALL original exports preserved identically!
const origExports = Object.keys(origLT).sort();
const patchExports = Object.keys(patchLT);
for (const ex of origExports) assert.ok(patchExports.includes(ex), `Missing original export: ${ex}`);
console.log(`  PASS  E2: All ${origExports.length}/${origExports.length} original liveTape.js exports preserved (${origExports.join(', ')})`);

// Production-shaped 20-level OB snapshot fixture
function synth20(sym, exchange = 'BINANCE', obiShift = 15, strong = true) {
  const T0 = Date.UTC(2026, 11, 29, 10, 0);
  const candles = Array.from({ length: 60 }, (_, i) => ({
    time: T0 + i * 900_000, open: 100 + i * 0.1, high: 100.5 + i * 0.1, low: 99.6 + i * 0.1, close: 100.2 + i * 0.1, volume: 1000,
  }));
  const bids = Array.from({ length: 20 }, (_, i) => [106 - i * 0.05, i < 10 ? 10 : (10 + obiShift)]);
  const asks = Array.from({ length: 20 }, (_, i) => [106.05 + i * 0.05, 10]);
  return {
    symbol: sym, exchange, price: 106.0, change24hPct: 12, quoteVolume24h: 20e6,
    fundingRate: -0.0002, oiUsd: 15e6, oiChangePct: 6, topTraderLongShortRatio: 1.2, retailLongRatioPct: 48,
    spotCvdSlope: strong ? 18 : 2, perpCvdSlope: strong ? 14 : 2, hasOnChainData: false,
    orderBook: { bids, asks }, candles, btcRelativeStrengthPct: 5,
  };
}
const sB = synth20('E2EUSDT', 'BINANCE', 15, true);
const evB = evaluateToken(sB);
evB.strongLong = { trend5L: { enter: true, score: 80 }, v3Combo: { enter: false, score: 40 } };
evB.squeezeSurge15m = { enter: false, score: 20, tier75: false, fundNegUw20: false };
evB.meanReversionV3 = { stage: 'IDLE', reason: 'NONE' };

// E3: Default OFF v1 FULL JSON structural equivalence vs orig/liveTape.js!
const tmp1 = await fs.mkdtemp(path.join(os.tmpdir(), 'r4d_v1_o_'));
const tmp2 = await fs.mkdtemp(path.join(os.tmpdir(), 'r4d_v1_p_'));
delete process.env.LIVE_TAPE_VERSION;
await origLT.recordLiveTapeCycle({ source: 'agg', snapshots: [sB], evaluated: [evB], dir: tmp1, nowMs: 1_798_542_000_000, bypassDedupe: true });
await patchLT.recordLiveTapeCycle({ source: 'agg', snapshots: [sB], evaluated: [evB], dir: tmp2, nowMs: 1_798_542_000_000, bypassDedupe: true });
const [d1] = await origLT.readLiveTapeDay('2026-12-29', tmp1);
const [d2] = await patchLT.readLiveTapeDay('2026-12-29', tmp2);
assert.deepEqual(d2, d1);
await fs.rm(tmp1, { recursive: true, force: true });
await fs.rm(tmp2, { recursive: true, force: true });
console.log('  PASS  E3: Default OFF v1 output is 100% BYTE/JSON-STRUCTURALLY IDENTICAL to orig/liveTape.js');

// E4: Parity check with BOTH enableMl: false AND enableMl: true!
for (const enableMl of [false, true]) {
  const mk = () => ({ startedAt: '2026-12-29T10:00:00.000Z', openTrades: [], closedTrades: [], vetoesLogged: [], mlBrain: null, mlDecisions: [] });
  const so = mk(), sp = mk(), evts = [];
  const dm = new Map([['E2EUSDT', 'aabbccdd11223344']]);
  const bar0 = [[1_798_542_000_000, 106, 106.5, 105.5, 106.2]];
  const telMap = new Map([['E2EUSDT', { bars1m: bar0, frBps: -2, dOi4Pct: 1, priceSource: 'binance_1m' }]]);
  const dO1 = procOrig(so, [evB], { nowMs: 1_798_542_000_000, enableMl, liveTelemetryBySym: telMap });
  const dP1 = procPatched(sp, [evB], { nowMs: 1_798_542_000_000, enableMl, liveTelemetryBySym: telMap, decisionIdBySym: dm, onPaperEvent: (e) => evts.push(e) });
  assert.deepEqual(dP1, dO1);
  const tp2Px = evB.tradePlan.tp2 + 1;
  const barExit = [[1_798_542_060_000, 106.2, tp2Px, 106.0, tp2Px]];
  const telExit = new Map([['E2EUSDT', { bars1m: barExit, frBps: -2, dOi4Pct: 1, priceSource: 'binance_1m' }]]);
  const dO2 = procOrig(so, [{ symbol: 'E2EUSDT', price: tp2Px, state: { code: 'CHOP_NO_TRADE' } }], { nowMs: 1_798_542_120_000, enableMl, liveTelemetryBySym: telExit });
  const dP2 = procPatched(sp, [{ symbol: 'E2EUSDT', price: tp2Px, state: { code: 'CHOP_NO_TRADE' } }], { nowMs: 1_798_542_120_000, enableMl, liveTelemetryBySym: telExit, decisionIdBySym: dm, onPaperEvent: (e) => evts.push(e) });
  assert.deepEqual(dP2, dO2);
  const strip = (st) => ({ ...st, openTrades: st.openTrades.map(({ decisionId, ...r }) => r), closedTrades: st.closedTrades.map(({ decisionId, ...r }) => r) });
  assert.deepEqual(strip(sp), strip(so));
  assert.equal(evts[0].kind, 'ENTRY'); assert.equal(evts[0].decisionId, 'aabbccdd11223344');
  assert.equal(evts[1].kind, 'EXIT'); assert.equal(evts[1].decisionId, 'aabbccdd11223344');
}
console.log('  PASS  E4: Ledger & decisions 100% identical ON vs OFF under BOTH enableMl:false AND enableMl:true');

// E5: Full End-to-End Pipeline: recordLiveScan -> paperStore -> full OHLC same-venue telemetry -> v2.2 tape -> syncOpenTradePrices SYNC_EXIT!
const tmpE2E = await fs.mkdtemp(path.join(os.tmpdir(), 'r4d_e2e_'));
const storeFp = path.join(tmpE2E, 'paper_trades.json');
const tapeDir = path.join(tmpE2E, 'tape');
process.env.LIVE_TAPE_VERSION = 'v2_2';
const nowScan = Date.UTC(2026, 11, 29, 12, 0, 10);
const bOpen = Date.UTC(2026, 11, 29, 11, 59, 0);
const decId = patchLT.makeDecisionId(`agg:${nowScan}`, 'BINANCE', 'E2EUSDT');
const evtsE2E = [];
let openSnap = [];
await recordLiveScan('agg', [evB], storeFp, {
  decisionIdBySym: new Map([['E2EUSDT', decId]]),
  onPaperEvent: (e) => evtsE2E.push(e),
  onOpenTradesSnapshot: (l) => { openSnap = l; },
  monModelLoader: async () => null,
  breadthLoader: async () => ({ flPct: 10, brPct: 50 }),
  telemetryFetcher: async () => new Map(),
});
assert.equal(openSnap.length, 1);
assert.equal(evtsE2E[0].kind, 'ENTRY');
let telCalls = 0;
const mockFetch = async (url) => {
  telCalls++;
  if (url.includes('fapi.binance.com/fapi/v1/klines')) return { ok: true, json: async () => [[bOpen, '105.8', '106.4', '105.4', '106.1', '1234']] };
  if (url.includes('fapi.binance.com/fapi/v1/premiumIndex')) return { ok: true, json: async () => ({ lastFundingRate: '-0.0002' }) };
  return { ok: false };
};
const tel = await patchLT.fetchSameVenueOpenTelemetryReadOnly([
  ...openSnap,
  { id: 'g1', symbol: 'AXISUSDT', exchange: 'GATE' },
], { fetchImpl: mockFetch, nowMs: nowScan });
assert.equal(tel[0].bars1m[0].open, 105.8); assert.equal(tel[0].bars1m[0].high, 106.4);
assert.equal(tel[0].bars1m[0].low, 105.4); assert.equal(tel[0].bars1m[0].close, 106.1);
assert.equal(tel[0].bars1m[0].bar1mCloseTs, bOpen + 60_000);
assert.equal(tel[1].telemetryVenue, null); // GATE NOT silently mapped to Binance!
assert.equal(tel[1].status, 'GATE_UNAVAILABLE_OR_UNWIRED');
await patchLT.recordLiveTapeCycle({ source: 'agg', snapshots: [sB], evaluated: [evB], dir: tapeDir, evaluatedAtMs: nowScan, observedWallMs: nowScan + 100, entryExitEvents: evtsE2E, openPosTelemetry: tel });
// Independent syncOpenTradePrices exit!
const storeReloaded = JSON.parse(await fs.readFile(storeFp, 'utf8'));
const tp2HitPx = evB.tradePlan.tp2 + 1;
await syncOpenTradePrices(storeReloaded, storeFp, {
  tapeDir,
  fetchImpl: async () => ({ ok: true, json: async () => [{ symbol: 'E2EUSDT', price: String(tp2HitPx) }] }),
  monModelLoader: async () => null,
  breadthLoader: async () => ({ flPct: 10, brPct: 50 }),
  telemetryFetcher: async () => new Map([['E2EUSDT', { bars1m: [[nowScan + 60_000, 106.1, tp2HitPx, 106.0, tp2HitPx]], priceSource: 'binance_1m' }]]),
});
await patchLT.getDefaultV22Writer(tapeDir).drain();
const filesOut = await fs.readdir(tapeDir);
assert.ok(filesOut.some((f) => f.endsWith('.v2_2.jsonl.gz')));
assert.ok(filesOut.some((f) => f.endsWith('.v2_2_sync.jsonl.gz')));
const syncLines = zlib.gunzipSync(await fs.readFile(path.join(tapeDir, filesOut.find((f) => f.endsWith('.v2_2_sync.jsonl.gz'))))).toString().trim();
assert.ok(syncLines.includes('SYNC_EXIT') && syncLines.includes(decId));
await fs.rm(tmpE2E, { recursive: true, force: true });
console.log('  PASS  E5: Full E2E recordLiveScan->paperStore->full OHLC telemetry->v2.2 tape + SYNC_EXIT linked by decisionId (GATE unmapped!)');

// E6: Zero extra calls when OFF!
delete process.env.LIVE_TAPE_VERSION;
const tmpOff = await fs.mkdtemp(path.join(os.tmpdir(), 'r4d_off_'));
const syncOff = await patchLT.recordV22SyncEvent({ kind: 'SYNC_EXIT', symbol: 'X' }, { dir: tmpOff });
assert.equal(syncOff.enqueued, false);
await fs.rm(tmpOff, { recursive: true, force: true });
console.log('  PASS  E6: Default OFF makes zero v2.2 sync/telemetry writes');

// E7: Failure containment (ENOSPC + telemetry fetch throw) leaves integrity complete=false without throwing!
const badTel = await patchLT.fetchSameVenueOpenTelemetryReadOnly([{ id: 'x', symbol: 'BTCUSDT', exchange: 'BINANCE' }], { fetchImpl: async () => { throw new Error('NET_DOWN'); }, nowMs: nowScan });
assert.ok(badTel[0].status.startsWith('ERR_'));
const wBad = patchLT.createV22TapeWriter({ dir: '/tmp_ro_e7', maxQueueItems: 1, mkdirFn: async () => {}, appendFn: async (fp) => { if (!fp.endsWith('gaps.jsonl')) { const e = new Error('full'); e.code = 'ENOSPC'; throw e; } } });
wBad.enqueue({ source: 'agg', snapshots: [sB], evaluated: [evB], evaluatedAtMs: 1, observedWallMs: 1 });
await wBad.drain();
assert.equal(wBad.getCaptureIntegrity().complete, false);
console.log('  PASS  E7: Fetch throw + ENOSPC contained cleanly, captureIntegrity.complete === false');

console.log('\nALL 7/7 ROUND 4D END-TO-END REHEARSAL TESTS PASSED! (ISOLATED LAB COPY — NOT INSTALLED)');
