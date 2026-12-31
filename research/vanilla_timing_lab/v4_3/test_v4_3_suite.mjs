/**
 * test_v4_3_suite.mjs — Final Coordinator Integration & Safety Suite (K1–K9)
 * Strictly offline, zero real network, zero live writes, zero production edits.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { acquireCoordinatorLock, checkDiskAndMainHealth, createCoordinator, verifyPreregHashes } from './coordinator_v4_3.mjs';
import { createFollowupRunnerV43 } from './followup_runner_v4_3.mjs';
import { createObserverV43 } from './observer_v4_3.mjs';

const execFileP = promisify(execFile);
const PREREG_PATH = new URL('./PREREG_LOCK_v4_3.json', import.meta.url).pathname;
const PREREG = JSON.parse(await fs.readFile(PREREG_PATH, 'utf8'));
const M1 = 60_000, T0 = PREREG.prospectiveStartMs + 2 * M1;
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'v4_3_suite_'));

const stubEval = (snap) => {
  const px = snap.price;
  return {
    metrics: { vwap: px * 0.99, structure: { trend: 'UPTREND', bosBullish: true, bosBearish: false, chochBearish: false }, volRegime: { atr: px * 0.02, isSqueeze: false }, volumeProfile: { inAirPocket: false } },
    quadrant: { code: 'REAL_MOMENTUM' },
    tradePlan: { direction: 'LONG', stopLoss: px * 0.95, tp1: px * 1.05, tp2: px * 1.10 },
  };
};
const mkBook = (px, qty = 5, spread = 0.2) => ({
  bids: Array.from({ length: 20 }, (_, i) => [px - spread / 2 - i * 0.1, qty]),
  asks: Array.from({ length: 20 }, (_, i) => [px + spread / 2 + i * 0.1, qty]),
});
const mkEntry = (sym, venue, price, ts, le = {}, sn = {}, pr = {}) => ({
  decisionId: `d_${venue}_${sym}_${ts}`,
  snapshot: { symbol: sym, exchange: venue, price, quoteVolume24h: 25e6, fundingRate: -0.0001, oiUsd: 15e6, oiChangePct: 4, oiDivergenceBearish: false, spotCvdSlope: 15, perpCvdSlope: 10, btcRelativeStrengthPct: 6, orderBook: mkBook(price), candles: [], ...sn },
  provenance: { evaluatedAtMs: ts, observedWallMs: ts, lastCandleOpenTs: ts - 60_000, lastCandleClosed: false, obLevelsStored: 20, hasOrderBook: true, ...pr },
  obSummary: { obiPct: 10 },
  liveEval: { decisionId: `d_${venue}_${sym}_${ts}`, stateCode: 'HOLD_TRAIL', longScore: 73, shortScore: 20, vetoes: [], quadrant: 'REAL_MOMENTUM', ...le },
});
const mkCycle = (ts, entries, src = 'auto') => ({
  v: '2.2', cycleId: `${src}:${ts}`, evaluatedAtMs: ts, observedWallMs: ts, iso: new Date(ts).toISOString(),
  source: src, count: entries.length, hasActionableOrTransition: true, transitions: [], entryExitEvents: [],
  telemetryMeta: { status: 'NONE_OPEN', openCount: 0 }, openPosTelemetry: [], entries,
});
const appGz = (fp, obj) => fs.appendFile(fp, zlib.gzipSync(`${JSON.stringify(obj)}\n`));
const mkHdr = (m = {}) => ({ get: (k) => m[String(k).toLowerCase()] ?? null });

try {
  // K1: Hash gate passes on clean v4_3 lock and fails on tampered copy!
  const vg = await verifyPreregHashes(PREREG_PATH);
  assert.equal(vg.ok, true, `Hash gate failed: ${JSON.stringify(vg.mismatches)}`);
  const badPrereg = path.join(tmp, 'bad_lock.json');
  await fs.writeFile(badPrereg, JSON.stringify({ ...PREREG, codeAndReferenceHashes: { 'research/vanilla_timing_lab/v4_3/observer_v4_3.mjs': 'deadbeef' } }));
  assert.equal((await verifyPreregHashes(badPrereg)).ok, false);
  console.log('  PASS  K1: Startup hash gate verifies 6/6 files & rejects tampered lock');

  // K2: Response-completion availability timestamp (fixes v4_2 line-463 tick-start stamp!)
  const k2Ev = path.join(tmp, 'k2_ev.jsonl'), k2Out = path.join(tmp, 'k2_out'), k2St = path.join(tmp, 'k2_st');
  await fs.writeFile(k2Ev, [
    JSON.stringify({ kind: 'EXEC_FILL', arm: 'CTRL_LIVE_VANILLA_SL', venue: 'BINANCE', sym: 'LATUSDT', sigTs: T0, entryTs: T0 }),
    JSON.stringify({ kind: 'EXEC_CLOSE', arm: 'CTRL_LIVE_VANILLA_SL', venue: 'BINANCE', sym: 'LATUSDT', sigTs: T0, entryTs: T0, exitTs: T0 + 2 * M1, censored: false, fundingVerified: false }),
    JSON.stringify({ kind: 'EXEC_FILL', arm: 'C1_SL_SCORE72_EARLY', venue: 'BINANCE', sym: 'LATUSDT', sigTs: T0 + 1000, entryTs: T0 + 1000 }),
  ].join('\n') + '\n');
  let simClock = T0 + 3 * M1; // tick starts at T0+180s
  const r2 = createFollowupRunnerV43({
    observerEventsFp: k2Ev, outDir: k2Out, stateDir: k2St, clockFn: () => simClock,
    fetchImpl: async (url) => {
      simClock += 1_500; // simulate 1.5s network latency!
      if (String(url).includes('fundingRate')) return { ok: true, status: 200, headers: mkHdr(), json: async () => [{ fundingTime: T0 + M1, fundingRate: '0.0001', markPrice: '100' }] };
      if (String(url).includes('markPriceKlines')) return { ok: true, status: 200, headers: mkHdr(), json: async () => [[T0 + M1, '100', '101', '99', '100']] };
      return { ok: true, status: 200, headers: mkHdr(), json: async () => [[T0, '100', '101', '99', '100', '50']] };
    },
  });
  r2.tickOnce({ nowMs: simClock });
  const o2 = await r2.waitIdle();
  const latRow = o2.results[0];
  assert.ok(latRow.responseReceivedWallMs > latRow.requestStartedWallMs, 'availability timestamp MUST be strictly AFTER response completes!');
  assert.ok(latRow.observedWallMs === latRow.responseReceivedWallMs);
  assert.ok(latRow.bars1m[0].availableAtMs > latRow.requestStartedWallMs);
  const [fStart, fEnd, fAvail] = latRow.fundingCoverageRanges[0];
  assert.equal(fStart, T0); assert.equal(fEnd, T0 + 3 * M1); // exact request horizon sent to Binance (merged open+closed ticket)!
  assert.ok(fAvail > latRow.requestStartedWallMs, 'coverage availableAtMs must be response completion time!');
  console.log('  PASS  K2: Response-completion availability timestamp fixed (strictly > request start; exact coverage horizon)');

  // K3: Late older event MUST NOT silently rewrite earlier decisions (monotone watermark + LATE_EVENT_DETECTED)
  const e3 = createObserverV43({ prereg: PREREG, evalTokenFn: stubEval });
  e3.processCausalEvent({ kind: 'CYCLE', availableAtMs: T0 + 5 * M1, tieKey: 'c:5', payload: mkCycle(T0 + 5 * M1, [mkEntry('LATEUSDT', 'BINANCE', 100, T0 + 5 * M1, { stateCode: 'STRONG_LONG', longScore: 78 })]) });
  const snapBefore = e3.state.lastAvailableAtMs;
  e3.processCausalEvent({ kind: 'TELEMETRY', availableAtMs: T0 + 2 * M1, tieKey: 't:2', payload: { cycleId: 'late', openPosTelemetry: [{ tradeVenue: 'BINANCE', telemetryVenue: 'BINANCE', symbol: 'LATEUSDT', status: 'OK_SAME_VENUE', bars1m: [{ bar1mOpenTs: T0 + M1, bar1mCloseTs: T0 + 2 * M1, open: 100, high: 101, low: 99, close: 100, availableAtMs: T0 + 2 * M1 }] }] } });
  assert.equal(e3.state.lastAvailableAtMs, snapBefore, 'Watermark must stay monotone!');
  assert.equal(e3.state.lateEventsDetected, 1);
  assert.ok(e3.flushNewEvents().some((x) => x.kind === 'LATE_EVENT_DETECTED'));
  console.log('  PASS  K3: Late older event logged as LATE_EVENT_DETECTED without rolling back watermark');

  // K4: Book freshness strictly uses recorded book acquisition provenance (NOT candle age!)
  const e4 = createObserverV43({ prereg: PREREG, evalTokenFn: stubEval });
  e4.processCausalEvent({ kind: 'CYCLE', availableAtMs: T0 + 10_000, payload: mkCycle(T0 + 10_000, [mkEntry('NOBKUSDT', 'BINANCE', 100, T0 + 10_000, { stateCode: 'STRONG_LONG', longScore: 78 })]) });
  // Next snapshot has fresh candle age (lastCandleOpenTs = 60s ago) BUT NO explicit bookObservedWallMs!
  e4.processCausalEvent({ kind: 'CYCLE', availableAtMs: T0 + 25_000, payload: mkCycle(T0 + 25_000, [mkEntry('NOBKUSDT', 'BINANCE', 100, T0 + 25_000, { stateCode: 'HOLD_TRAIL', longScore: 40 })]) });
  // Must NOT claim depth fill; falls back to precommitted NEXT_FULL_1M_OPEN_SLIP!
  assert.equal(e4.state.counters.filledBidAskDepth.CTRL_LIVE_VANILLA_SL, 0, 'Must NOT treat candle age as book freshness!');
  assert.equal(e4.state.counters.depthFallbackReasons.BOOK_PROVENANCE_MISSING, 3, 'All 3 LONG arms must refuse candle age as book freshness!');
  e4.processCausalEvent({ kind: 'TELEMETRY', availableAtMs: T0 + 2 * M1, payload: { cycleId: 't4', openPosTelemetry: [{ tradeVenue: 'BINANCE', telemetryVenue: 'BINANCE', symbol: 'NOBKUSDT', status: 'OK_SAME_VENUE', bars1m: [{ bar1mOpenTs: T0 + M1, bar1mCloseTs: T0 + 2 * M1, open: 100, high: 112, low: 99, close: 111 }] }] } });
  const tr4 = e4.state.execTrades.CTRL_LIVE_VANILLA_SL[0];
  assert.equal(tr4.entryMethod, 'NEXT_FULL_1M_OPEN_SLIP');
  assert.equal(tr4.depthFallbackReason, 'BOOK_PROVENANCE_MISSING');
  assert.equal(tr4.strictFullBarVerified, true);
  assert.equal(e4.getSummary().longComparison.CTRL_LIVE_VANILLA_SL.primaryStrictFullBarCohort.n, 1);
  assert.equal(e4.getSummary().longComparison.CTRL_LIVE_VANILLA_SL.depthMidBarDiagnostics.n, 0);
  console.log('  PASS  K4: Missing book acquisition provenance falls back to NEXT_FULL_1M_OPEN_SLIP (never candle age)');

  // K5: Hard rolling 32 req/60s window & 60s spacing persisted across RESTART!
  const k5Ev = path.join(tmp, 'k5_ev.jsonl'), k5Out = path.join(tmp, 'k5_out'), k5St = path.join(tmp, 'k5_st');
  const lines5 = [];
  for (let i = 0; i < 15; i++) {
    const s = `R${i}USDT`;
    lines5.push(JSON.stringify({ kind: 'EXEC_FILL', arm: 'CTRL_LIVE_VANILLA_SL', venue: 'BINANCE', sym: s, sigTs: T0, entryTs: T0 }));
    lines5.push(JSON.stringify({ kind: 'EXEC_CLOSE', arm: 'CTRL_LIVE_VANILLA_SL', venue: 'BINANCE', sym: s, sigTs: T0, entryTs: T0, exitTs: T0 + 2 * M1, censored: false, fundingVerified: false }));
    lines5.push(JSON.stringify({ kind: 'EXEC_FILL', arm: 'C1_SL_SCORE72_EARLY', venue: 'BINANCE', sym: s, sigTs: T0 + 1000, entryTs: T0 + 1000 }));
  }
  await fs.writeFile(k5Ev, lines5.join('\n') + '\n');
  let clk5 = T0 + 3 * M1, calls5 = 0;
  const r5a = createFollowupRunnerV43({ observerEventsFp: k5Ev, outDir: k5Out, stateDir: k5St, clockFn: () => clk5, fetchImpl: async () => { calls5++; return { ok: true, status: 200, headers: mkHdr(), json: async () => [] }; } });
  r5a.tickOnce({ nowMs: clk5 });
  const o5a = await r5a.waitIdle();
  assert.equal(o5a.totalReqs, 30, '10 x 3 = 30 <= 32 rolling cap');
  // Simulate RESTART only 20s later (bypassing spacing check would STILL hit rolling 32 cap!)
  clk5 += 20_000;
  const r5b = createFollowupRunnerV43({ observerEventsFp: k5Ev, outDir: k5Out, stateDir: k5St, clockFn: () => clk5, fetchImpl: async () => { calls5++; return { ok: true, status: 200, headers: mkHdr(), json: async () => [] }; } });
  r5b.tickOnce({ nowMs: clk5 });
  assert.equal((await r5b.waitIdle()).status, 'SKIPPED_MIN_SPACING', 'Restart 20s later must respect 60s launch spacing!');
  // Even bypassing spacing, rolling 32 cap persists across restart (30 already used => 0 more 3-req tickets allowed)!
  const r5c = createFollowupRunnerV43({ observerEventsFp: k5Ev, outDir: k5Out, stateDir: k5St, clockFn: () => clk5, fetchImpl: async () => { calls5++; return { ok: true, status: 200, headers: mkHdr(), json: async () => [] }; } });
  r5c.tickOnce({ nowMs: clk5, bypassSpacing: true });
  const o5c = await r5c.waitIdle();
  assert.equal(o5c.totalReqs, 0, 'Persisted rolling 32/60s cap must block 3-req ticket when 30/32 already used!');
  assert.equal(calls5, 30);
  console.log('  PASS  K5: Rolling 32 req/60s + 60s launch spacing persisted across restarts');

  // K6: Single coordinator lock + CLI refuses live network without --allow-network-reviewed
  const k6Lock = path.join(tmp, 'k6.pid');
  const rel6 = await acquireCoordinatorLock(k6Lock);
  await assert.rejects(() => acquireCoordinatorLock(k6Lock), { code: 'ALREADY_RUNNING' });
  rel6();
  let code6 = 0;
  try { await execFileP('node', [new URL('./coordinator_v4_3.mjs', import.meta.url).pathname]); } catch (e) { code6 = e.code; }
  assert.equal(code6, 2);
  console.log('  PASS  K6: Single coordinator PID lock & CLI network refusal (exit 2)');

  // K7: Health / low-disk / stale-tape / dashboard-unhealthy / RSS graceful stop (only stops self!)
  const k7Tape = path.join(tmp, 'k7_tape'); await fs.mkdir(k7Tape);
  await appGz(path.join(k7Tape, '2026-12-29.v2_2.jsonl.gz'), mkCycle(T0, []));
  assert.equal((await checkDiskAndMainHealth({ tapeDir: k7Tape, nowMs: T0, startMs: PREREG.prospectiveStartMs, statfsFn: async () => ({ bavail: 4, bsize: 1024 ** 3 }) })).stopReason, 'STOP_LOW_DISK');
  assert.equal((await checkDiskAndMainHealth({ tapeDir: k7Tape, nowMs: T0, startMs: PREREG.prospectiveStartMs, statfsFn: async () => ({ bavail: 12, bsize: 1024 ** 3 }), rssBytes: 600 * 1024 ** 2 })).stopReason, 'STOP_RSS_PRESSURE');
  assert.equal((await checkDiskAndMainHealth({ tapeDir: k7Tape, nowMs: T0, startMs: PREREG.prospectiveStartMs, statfsFn: async () => ({ bavail: 12, bsize: 1024 ** 3 }) })).stopReason, 'STOP_MAIN_RECORDER_STALE');
  assert.equal((await checkDiskAndMainHealth({ tapeDir: k7Tape, nowMs: Date.now(), startMs: Date.now() - 1000, statfsFn: async () => ({ bavail: 12, bsize: 1024 ** 3 }), dashboardHealthFn: async () => ({ ok: false, reason: 'HTTP_500' }) })).stopReason, 'STOP_MAIN_DASHBOARD_UNHEALTHY');
  console.log('  PASS  K7: Low disk (<=5 GiB), RSS pressure, stale recorder, and unhealthy dashboard trigger graceful self-stop');

  // K8: Explicit start-time gate — ZERO network calls before 14:00 AST (18:00Z)!
  const k8Root = path.join(tmp, 'k8_root');
  let k8Calls = 0;
  const c8 = createCoordinator({ tapeDir: k7Tape, rootDir: k8Root, preregPath: PREREG_PATH, clockFn: () => PREREG.prospectiveStartMs - 60_000, statfsFn: async () => ({ bavail: 12, bsize: 1024 ** 3 }), dashboardHealthFn: async () => ({ ok: true }), fetchImpl: async () => { k8Calls++; return { ok: true, status: 200, headers: mkHdr(), json: async () => [] }; } });
  const res8 = await c8.runOneCycle();
  assert.equal(res8.status, 'WAITING_FOR_START');
  assert.equal(k8Calls, 0);
  console.log('  PASS  K8: Explicit 14:00 AST start gate blocks all network calls before start');

  // K9: Full coordinator mock integration (observer -> followup tick -> observer)
  const k9Tape = path.join(tmp, 'k9_tape'), k9Root = path.join(tmp, 'k9_root'); await fs.mkdir(k9Tape);
  await appGz(path.join(k9Tape, '2026-12-29.v2_2.jsonl.gz'), mkCycle(T0 + 10_000, [mkEntry('INTUSDT', 'BINANCE', 100, T0 + 10_000, { stateCode: 'STRONG_LONG', longScore: 78 })]));
  await appGz(path.join(k9Tape, '2026-12-29.v2_2.jsonl.gz'), mkCycle(T0 + 25_000, [mkEntry('INTUSDT', 'BINANCE', 100, T0 + 25_000, { stateCode: 'HOLD_TRAIL', longScore: 40 })]));
  let k9Clk = T0 + 2 * M1;
  const c9 = createCoordinator({
    tapeDir: k9Tape, rootDir: k9Root, preregPath: PREREG_PATH, clockFn: () => k9Clk, evalTokenFn: stubEval, maxTapeStaleMs: 24 * 3_600_000,
    statfsFn: async () => ({ bavail: 12, bsize: 1024 ** 3 }), dashboardHealthFn: async () => ({ ok: true }),
    fetchImpl: async () => { k9Clk += 250; return { ok: true, status: 200, headers: mkHdr(), json: async () => [[T0 + M1, '100', '112', '99', '111', '50']] }; },
  });
  const res9 = await c9.runOneCycle();
  assert.equal(res9.status, 'CYCLE_OK');
  assert.equal(res9.fu.totalReqs, 1);
  // obs2 (post-followup observer pass) immediately ingests the newly fetched closed 1m bar and closes TP2!
  assert.equal(res9.obs2.summary.longComparison.CTRL_LIVE_VANILLA_SL.primaryStrictFullBarCohort.n, 1);
  console.log('  PASS  K9: Full coordinator loop (observer -> followup tick -> observer) closes verified bar end-to-end');
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}

console.log('\nALL 9/9 v4_3 COORDINATOR & LAUNCH-READINESS TESTS PASSED! (TEMP SANDBOX REMOVED)');
