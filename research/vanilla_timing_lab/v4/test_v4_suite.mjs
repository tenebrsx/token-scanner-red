/**
 * test_v4_suite.mjs — Deterministic Offline Verification Suite for v4 Observer & Comparator (V1–V11)
 * Zero network calls, zero live writes, zero server startup. Cleans temp dir in finally.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createObserverEngine, readGzipJsonlSafe, runObserverOnce } from './observer_v4.mjs';
import { compareExecutionVenues, replayStrictContiguous1m } from './exec_comparator_v4.mjs';

const PREREG = JSON.parse(await fs.readFile(new URL('./PREREG_LOCK_v4.json', import.meta.url), 'utf8'));
const T0 = PREREG.prospectiveStartMs + 60_000;
const M1 = 60_000;
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'v4_suite_'));

function stubEval(snap) {
  // Deterministic minimal eval matching stateMachine.js return shape for exact unit tests
  const px = snap.price;
  const st = snap._st || { trend: 'UPTREND', bosBullish: true, bosBearish: false, chochBearish: false };
  const vol = snap._vol || { atr: px * 0.02, isSqueeze: false };
  const vwap = snap._vwap ?? (px * 0.99);
  const vp = snap._vp || { inAirPocket: false };
  return {
    metrics: { vwap, structure: st, volRegime: vol, volumeProfile: vp },
    quadrant: { code: snap._quad || 'REAL_MOMENTUM' },
    tradePlan: snap._plan || { direction: snap._dir || 'LONG', stopLoss: px * 0.95, tp1: px * 1.05, tp2: px * 1.10 },
  };
}

function mkEntry(sym, venue, price, ts, leOverrides = {}, snapOverrides = {}, provOverrides = {}) {
  const cid = `auto:${ts}`;
  return {
    decisionId: `d_${venue}_${sym}_${ts}`,
    snapshot: {
      symbol: sym, exchange: venue, price,
      change24hPct: 10, quoteVolume24h: 20e6,
      fundingRate: -0.0001, oiUsd: 10e6, oiChangePct: 4, oiDivergenceBearish: false,
      spotCvdSlope: 15, perpCvdSlope: 10,
      orderBook: { bids: [[price * 0.999, 10]], asks: [[price * 1.001, 10]] },
      candles: [],
      ...snapOverrides,
    },
    provenance: {
      evaluatedAtMs: ts, observedWallMs: ts, lastCandleOpenTs: ts - 120_000,
      lastCandleClosed: false, obLevelsStored: 20, hasOrderBook: true, hasOiData: true, hasSpotData: true,
      ...provOverrides,
    },
    obSummary: { obiPct: 10 },
    liveEval: {
      decisionId: `d_${venue}_${sym}_${ts}`,
      stateCode: 'HOLD_TRAIL', convictionScore: 73, longScore: 73, shortScore: 20,
      vetoes: [], quadrant: 'REAL_MOMENTUM', vwapZ: 1.2,
      tradePlan: { direction: 'LONG', stopLoss: price * 0.95, tp1: price * 1.05, tp2: price * 1.10 },
      strongLong: { trend5L: { enter: false, score: 0 }, v3Combo: { enter: false, score: 0 } },
      squeezeSurge15m: { enter: false, score: 0, tier75: false, fundNegUw20: false },
      meanReversionV3: { stage: 'IDLE', reason: 'NONE' },
      ...leOverrides,
    },
  };
}
const mkCycle = (ts, entries, source = 'auto') => ({
  v: '2.2', cycleId: `${source}:${ts}`, evaluatedAtMs: ts, observedWallMs: ts,
  iso: new Date(ts).toISOString(), source, count: entries.length,
  hasActionableOrTransition: true, transitions: [], entryExitEvents: [],
  telemetryMeta: { status: 'NONE_OPEN', openCount: 0 }, openPosTelemetry: [], entries,
});

try {
  // V1: Multi-member gzip streaming + truncated trailing member tolerance
  const gzFp = path.join(tmp, '2026-12-29.v2_2.jsonl.gz');
  const c1 = mkCycle(T0, [mkEntry('BTCUSDT', 'BINANCE', 100, T0)]);
  const c2 = mkCycle(T0 + 20_000, [mkEntry('BTCUSDT', 'BINANCE', 101, T0 + 20_000)]);
  const goodBuf = Buffer.concat([zlib.gzipSync(`${JSON.stringify(c1)}\n`), zlib.gzipSync(`${JSON.stringify(c2)}\n`)]);
  const badTail = zlib.gzipSync(`${JSON.stringify(c2)}\n`).subarray(0, 20); // truncated mid-stream!
  await fs.writeFile(gzFp, Buffer.concat([goodBuf, badTail]));
  const gRes = await readGzipJsonlSafe(gzFp);
  assert.equal(gRes.records.length, 2, 'Both complete multi-member records must survive truncated tail');
  assert.equal(gRes.truncatedTail, true);
  console.log('  PASS  V1: Multi-member .jsonl.gz streaming tolerates truncated trailing member');

  // V2: Idempotency & crash/restart resume (0 duplicate events, identical summary)
  const tape2 = path.join(tmp, 't2_tape'); await fs.mkdir(tape2);
  const stFull = path.join(tmp, 't2_full'), stRes = path.join(tmp, 't2_resume');
  const cycs = [
    mkCycle(T0, [mkEntry('AAAUSDT', 'BINANCE', 100, T0, { stateCode: 'HOLD_TRAIL', longScore: 73 })]),
    mkCycle(T0 + 20_000, [mkEntry('AAAUSDT', 'BINANCE', 101, T0 + 20_000, { stateCode: 'STRONG_LONG', longScore: 78 })]),
    mkCycle(T0 + 40_000, [mkEntry('AAAUSDT', 'BINANCE', 112, T0 + 40_000, { stateCode: 'HOLD_TRAIL', longScore: 60 })]),
  ];
  const f2 = path.join(tape2, '2026-12-29.v2_2.jsonl.gz');
  await fs.writeFile(f2, Buffer.concat(cycs.slice(0, 2).map((c) => zlib.gzipSync(`${JSON.stringify(c)}\n`))));
  await runObserverOnce({ tapeDir: tape2, stateDir: stRes });
  // Append cycle 3 AND re-run (must NOT duplicate cycles 1-2!)
  await fs.appendFile(f2, zlib.gzipSync(`${JSON.stringify(cycs[2])}\n`));
  await runObserverOnce({ tapeDir: tape2, stateDir: stRes });
  const rDup = await runObserverOnce({ tapeDir: tape2, stateDir: stRes }); // pure replay
  assert.equal(rDup.appendedEvents, 0, 'Replay with no new data must append 0 duplicate events');
  await runObserverOnce({ tapeDir: tape2, stateDir: stFull });
  const evRes = (await fs.readFile(path.join(stRes, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  const evFull = (await fs.readFile(path.join(stFull, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(new Set(evRes.map((e) => e.eventId)).size, evRes.length, 'Zero duplicate eventIds');
  assert.equal(evRes.length, evFull.length);
  const sRes = JSON.parse(await fs.readFile(path.join(stRes, 'summary.json'), 'utf8'));
  const sFull = JSON.parse(await fs.readFile(path.join(stFull, 'summary.json'), 'utf8'));
  assert.deepEqual(sRes.longComparison, sFull.longComparison);
  console.log('  PASS  V2: Idempotent restart & resume (0 duplicates, identical summary vs single-pass)');

  // V3: No look-ahead / prefix invariance
  const eA = createObserverEngine({ prereg: PREREG, evalTokenFn: stubEval });
  const eB = createObserverEngine({ prereg: PREREG, evalTokenFn: stubEval });
  eA.ingestCycle(cycs[0]); eA.ingestCycle(cycs[1]);
  const evA = eA.flushNewEvents();
  eB.ingestCycle(cycs[0]); eB.ingestCycle(cycs[1]);
  const evBPrefix = eB.flushNewEvents();
  // Perturb future drastically in eB!
  eB.ingestCycle(mkCycle(T0 + 40_000, [mkEntry('AAAUSDT', 'BINANCE', 1, T0 + 40_000, { stateCode: 'SQUEEZE_TRAP' })]));
  assert.deepEqual(evBPrefix, evA);
  assert.deepEqual(eA.state.sigEpisodes, { ...eB.state.sigEpisodes, ...eA.state.sigEpisodes });
  assert.equal(eB.state.sigEpisodes.C1_SL_SCORE72_EARLY[0].sigPx, eA.state.sigEpisodes.C1_SL_SCORE72_EARLY[0].sigPx);
  console.log('  PASS  V3: Strict no-look-ahead prefix invariance');

  // V4: One-to-one bijective episode matching (1 control + 2 C1 triggers; cross-venue never matches!)
  const e4 = createObserverEngine({ prereg: PREREG, evalTokenFn: stubEval });
  e4.ingestCycle(mkCycle(T0, [mkEntry('BIJUSDT', 'BINANCE', 100, T0, { stateCode: 'HOLD_TRAIL', longScore: 73 })]));
  e4.ingestCycle(mkCycle(T0 + 20 * M1, [mkEntry('BIJUSDT', 'BINANCE', 102, T0 + 20 * M1, { stateCode: 'HOLD_TRAIL', longScore: 74 })]));
  e4.ingestCycle(mkCycle(T0 + 25 * M1, [mkEntry('BIJUSDT', 'BINANCE', 103, T0 + 25 * M1, { stateCode: 'STRONG_LONG', longScore: 79 })]));
  e4.ingestCycle(mkCycle(T0 + 25 * M1 + 10_000, [mkEntry('BIJUSDT', 'GATE', 103, T0 + 25 * M1 + 10_000, { stateCode: 'STRONG_LONG', longScore: 80 }, { spotCvdSlope: 0 })]));
  const p4 = e4.getSummary().longComparison.pairwiseVsCtrl.C1_SL_SCORE72_EARLY;
  assert.equal(p4.both, 1, '1 control episode may match AT MOST 1 challenger episode!');
  assert.equal(p4.chalOnly, 1, 'Second C1 episode must remain unmatched (no control reuse!)');
  assert.equal(p4.ctrlOnly, 1, 'GATE control episode must NOT cross-match BINANCE C1!');
  console.log('  PASS  V4: Strict 1-to-1 bijective matching (no control reuse, no cross-venue match)');

  // V5: Missing bars / >15m gap permanent censor (never resumes even if coin reappears!)
  const e5 = createObserverEngine({ prereg: PREREG, evalTokenFn: stubEval });
  e5.ingestCycle(mkCycle(T0, [mkEntry('GAPUSDT', 'BINANCE', 100, T0, { stateCode: 'STRONG_LONG', longScore: 78 })]));
  e5.ingestCycle(mkCycle(T0 + 20_000, [mkEntry('GAPUSDT', 'BINANCE', 100, T0 + 20_000, { stateCode: 'HOLD_TRAIL', longScore: 50 })]));
  // Gap of 16m (> 15m)!
  e5.ingestCycle(mkCycle(T0 + 20_000 + 16 * M1, [mkEntry('OTHERUSDT', 'BINANCE', 10, T0 + 20_000 + 16 * M1, { stateCode: 'CHOP_NO_TRADE', longScore: 10 })]));
  // Coin reappears later hitting TP2=110 — MUST NOT resume or credit TP2!
  e5.ingestCycle(mkCycle(T0 + 20_000 + 17 * M1, [mkEntry('GAPUSDT', 'BINANCE', 115, T0 + 20_000 + 17 * M1, { stateCode: 'HOLD_TRAIL', longScore: 50 })]));
  const tr5 = e5.state.execTrades.CTRL_LIVE_VANILLA_SL;
  assert.equal(tr5.length, 1);
  assert.equal(tr5[0].reason, 'CENSORED_GAP_GT15M');
  assert.equal(tr5[0].censored, true);
  assert.equal(tr5[0].missingFollowup, true);
  console.log('  PASS  V5: >15m gap permanently censors position (never resumes on reappearance)');

  // V6: Stale quote & fill timeout (never fills on same snapshot!)
  const e6 = createObserverEngine({ prereg: PREREG, evalTokenFn: stubEval });
  e6.ingestCycle(mkCycle(T0, [mkEntry('STLUSDT', 'BINANCE', 100, T0, { stateCode: 'STRONG_LONG', longScore: 78 })]));
  // Next obs arrives stale (candle open 25m old > 20m limit)
  e6.ingestCycle(mkCycle(T0 + 20_000, [mkEntry('STLUSDT', 'BINANCE', 101, T0 + 20_000, { stateCode: 'HOLD_TRAIL' }, {}, { lastCandleOpenTs: T0 - 25 * M1 })]));
  // Another signal times out (+75s > 60s)
  e6.ingestCycle(mkCycle(T0 + 100_000, [mkEntry('TMOUSDT', 'BINANCE', 100, T0 + 100_000, { stateCode: 'STRONG_LONG', longScore: 78 })]));
  e6.ingestCycle(mkCycle(T0 + 175_000, [mkEntry('TMOUSDT', 'BINANCE', 101, T0 + 175_000, { stateCode: 'HOLD_TRAIL' })]));
  // Stale snapshot AT signal time
  e6.ingestCycle(mkCycle(T0 + 200_000, [mkEntry('SIGSTLUSDT', 'BINANCE', 100, T0 + 200_000, { stateCode: 'STRONG_LONG', longScore: 78 }, {}, { lastCandleOpenTs: T0 - 25 * M1 })]));
  assert.equal(e6.state.counters.noFillStale.CTRL_LIVE_VANILLA_SL, 1);
  assert.equal(e6.state.counters.noFillTimeout.CTRL_LIVE_VANILLA_SL, 1);
  assert.equal(e6.state.counters.staleSignalSkipped.CTRL_LIVE_VANILLA_SL, 1);
  assert.equal(e6.state.execTrades.CTRL_LIVE_VANILLA_SL.length, 0);
  assert.equal(Object.keys(e6.state.openBySym.CTRL_LIVE_VANILLA_SL).length, 0);
  console.log('  PASS  V6: Stale quote, >60s timeout, and stale signal rejected (0 same-snapshot fills)');

  // V7: Same-bar stop-first + adverse gap-through fill (LONG & SHORT)
  const longTrade = { id: 'L1', symbol: 'XUSDT', exchange: 'BINANCE', direction: 'LONG', entryTime: T0, exitTime: T0 + 2 * M1, entryPrice: 100, initialStopLoss: 95, tp1: 105, tp2: 110 };
  const longGapBar = [[T0, 92, 115, 90, 112]]; // opens at 92 (< sl=95) AND hits tp2=110!
  const lOut = replayStrictContiguous1m(longGapBar.concat([[T0 + M1, 112, 113, 111, 112]]), longTrade);
  assert.equal(lOut.reason, 'HARD_SL'); assert.equal(lOut.fillPx, 92, 'Gap-through LONG must fill at open=92, NOT sl=95!');
  const shortTrade = { id: 'S1', symbol: 'XUSDT', exchange: 'BINANCE', direction: 'SHORT', entryTime: T0, exitTime: T0 + 2 * M1, entryPrice: 100, initialStopLoss: 105, tp1: 95, tp2: 90 };
  const shortGapBar = [[T0, 108, 110, 88, 90]]; // opens at 108 (> sl=105) AND hits tp2=90!
  const sOut = replayStrictContiguous1m(shortGapBar.concat([[T0 + M1, 90, 91, 89, 90]]), shortTrade);
  assert.equal(sOut.reason, 'HARD_SL'); assert.equal(sOut.fillPx, 108, 'Gap-through SHORT must fill at open=108, NOT sl=105!');
  console.log('  PASS  V7: Same-bar stop-first + adverse gap-through fills verified (LONG 92, SHORT 108)');

  // V8: Missing same-venue follow-up NEVER proxies GATE to BINANCE!
  const e8 = createObserverEngine({ prereg: PREREG, evalTokenFn: stubEval });
  e8.ingestCycle(mkCycle(T0, [mkEntry('PROXYUSDT', 'GATE', 100, T0, { stateCode: 'HOLD_TRAIL', longScore: 73 })]));
  e8.ingestCycle(mkCycle(T0 + 20_000, [mkEntry('PROXYUSDT', 'GATE', 100, T0 + 20_000, { stateCode: 'HOLD_TRAIL', longScore: 50 })]));
  // Inject BINANCE same-symbol telemetry hitting SL=95 — MUST NOT affect GATE position!
  e8.ingestSyncEvent({
    v: '2.2', type: 'OPEN_POS_TELEMETRY', cycleId: 'auto:sync', finishedWallMs: T0 + 120_000,
    openPosTelemetry: [{ tradeVenue: 'BINANCE', telemetryVenue: 'BINANCE', symbol: 'PROXYUSDT', status: 'OK_SAME_VENUE', bars1m: [{ bar1mOpenTs: T0 + 60_000, bar1mCloseTs: T0 + 120_000, open: 90, high: 91, low: 89, close: 90 }] }],
  });
  e8.ingestCycle(mkCycle(T0 + 20_000 + 16 * M1, [mkEntry('OTHERUSDT', 'BINANCE', 10, T0 + 20_000 + 16 * M1, { stateCode: 'CHOP_NO_TRADE', longScore: 10 })]));
  const c8 = e8.state.execTrades.C1_SL_SCORE72_EARLY;
  assert.equal(c8.length, 1); assert.equal(c8[0].reason, 'CENSORED_GAP_GT15M'); assert.equal(c8[0].missingFollowup, true);
  console.log('  PASS  V8: Candidate-only GATE position NEVER proxied to BINANCE telemetry');

  // V9: Execution comparator classifications (CLEAN, AMBIGUOUS, CENSORED_GAP, MISSING_VENUE, UNIT_MISMATCH)
  const baseT = { id: 'T9', symbol: 'ZUSDT', exchange: 'MEXC', state: 'STRONG_LONG', direction: 'LONG', entryTime: T0 + 10_000, exitTime: T0 + 3 * M1 + 10_000, entryPrice: 100, initialStopLoss: 95, tp1: 105, tp2: 110 };
  const tradeCopy = JSON.stringify(baseT);
  const fullSv = [[T0 + M1, 100, 101, 99, 100], [T0 + 2 * M1, 100, 101, 99, 100]];
  const fullBn = [[T0 + M1, 100, 101, 94, 96], [T0 + 2 * M1, 96, 97, 95, 96]];
  const cClean = compareExecutionVenues(baseT, fullSv, fullBn);
  assert.equal(cClean.classification, 'CLEAN_COMPARABLE'); assert.equal(cClean.reasonDiff, true);
  const cGap = compareExecutionVenues(baseT, [fullSv[0]], fullBn); // missing minute T0+2m!
  assert.equal(cGap.classification, 'CENSORED_GAP');
  const cMiss = compareExecutionVenues({ ...baseT, exchange: 'GATE' }, null, fullBn);
  assert.equal(cMiss.classification, 'MISSING_ENTRY_VENUE_DATA');
  const cUnit = compareExecutionVenues(baseT, fullSv.map(([t, o, h, l, c]) => [t, o * 10, h * 10, l * 10, c * 10]), fullBn);
  assert.equal(cUnit.classification, 'UNIT_MISMATCH');
  const cAmb = compareExecutionVenues(baseT, [...fullSv, [T0 + 3 * M1, 100, 112, 99, 111]], fullBn); // exit boundary bar hits tp2!
  assert.equal(cAmb.classification, 'AMBIGUOUS_BOUNDARY_BAR');
  assert.equal(JSON.stringify(baseT), tradeCopy, 'Input trade must NEVER be mutated/rewritten');
  console.log('  PASS  V9: Execution comparator handles CLEAN/GAP/MISSING/UNIT/AMBIGUOUS with 0 mutation');

  // V10: Separate STRONG_SHORT diagnostic isolation
  const e10 = createObserverEngine({ prereg: PREREG, evalTokenFn: (s) => stubEval({ ...s, _dir: 'SHORT', _vwap: 110, _st: { trend: 'DOWNTREND', bosBullish: false, bosBearish: true, chochBearish: false }, _plan: { direction: 'SHORT', stopLoss: 105, tp1: 95, tp2: 90 } }) });
  e10.ingestCycle(mkCycle(T0, [mkEntry('SHRTUSDT', 'BINANCE', 100, T0, { stateCode: 'STRONG_SHORT', shortScore: 78, longScore: 10 }, { spotCvdSlope: -10 })]));
  const sum10 = e10.getSummary();
  assert.equal(sum10.longComparison.arms.CTRL_LIVE_VANILLA_SL.signalEpisodes, 0);
  assert.equal(sum10.shortsDiagnostic.arms.CTRL_LIVE_VANILLA_SS.signalEpisodes, 1);
  assert.equal(sum10.shortsDiagnostic.arms.S1_SS_SCORE72_EARLY.signalEpisodes, 1);
  console.log('  PASS  V10: STRONG_SHORT diagnostic strictly isolated from LONG comparison');

  // V11: Real v2.2 schema null fail-closed + INSUFFICIENT_SAMPLE gate
  const e11 = createObserverEngine({ prereg: PREREG, evalTokenFn: stubEval });
  e11.ingestCycle(mkCycle(T0, [mkEntry('NULUSDT', 'BINANCE', 100, T0, { stateCode: 'HOLD_TRAIL', longScore: 75 }, { spotCvdSlope: null, fundingRate: null })]));
  assert.equal(e11.state.sigEpisodes.C1_SL_SCORE72_EARLY.length, 0, 'null spotCvdSlope/fundingRate MUST fail closed, never pass <= 0.00025!');
  assert.ok(e11.state.counters.missingInputsFailClosed.C1_SL_SCORE72_EARLY === 1);
  assert.ok(e11.getSummary().longComparison.arms.CTRL_LIVE_VANILLA_SL.verdict.startsWith('INSUFFICIENT_SAMPLE'));
  console.log('  PASS  V11: v2.2 preserved nulls fail closed + INSUFFICIENT_SAMPLE (<100) verdict enforced');
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}

console.log('\nALL 11/11 v4 OBSERVER & COMPARATOR TESTS PASSED! (TEMP SANDBOX REMOVED)');
