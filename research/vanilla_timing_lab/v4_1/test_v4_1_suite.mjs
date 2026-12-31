/**
 * test_v4_1_suite.mjs — Deterministic Offline Verification Suite for v4_1 (F1–F12)
 * Zero live network, zero live writes, zero production edits. Cleans temp dir in finally.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeDepthVwapFill, createObserverV41, runObserverV41Once } from './observer_v4_1.mjs';
import { reconcileFundingEvents } from './funding_reconciler_v4_1.mjs';
import { createFollowupCollector, deduplicateWatchTickets } from './followup_collector_v4_1.mjs';

const PREREG = JSON.parse(await fs.readFile(new URL('./PREREG_LOCK_v4_1.json', import.meta.url), 'utf8'));
const M1 = 60_000, HOUR = 3_600_000;
const T0 = PREREG.prospectiveStartMs + 2 * M1;
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'v4_1_suite_'));

function stubEval(snap) {
  const px = snap.price;
  return {
    metrics: {
      vwap: snap._vwap ?? px * 0.99,
      structure: snap._st || { trend: 'UPTREND', bosBullish: true, bosBearish: false, chochBearish: false },
      volRegime: snap._vol || { atr: px * 0.02, isSqueeze: false },
      volumeProfile: snap._vp || { inAirPocket: false },
    },
    quadrant: { code: snap._quad || 'REAL_MOMENTUM' },
    tradePlan: snap._plan || { direction: snap._dir || 'LONG', stopLoss: px * 0.95, tp1: px * 1.05, tp2: px * 1.10 },
  };
}

const mkBook = (px, qtyPerLvl = 5, spread = 0.2) => ({
  bids: Array.from({ length: 20 }, (_, i) => [px - spread / 2 - i * 0.1, qtyPerLvl]),
  asks: Array.from({ length: 20 }, (_, i) => [px + spread / 2 + i * 0.1, qtyPerLvl]),
});

const mkEntry = (sym, venue, price, ts, le = {}, sn = {}, pr = {}) => ({
  decisionId: `d_${venue}_${sym}_${ts}`,
  snapshot: {
    symbol: sym, exchange: venue, price, quoteVolume24h: 25e6, fundingRate: -0.0001,
    oiUsd: 15e6, oiChangePct: 4, oiDivergenceBearish: false, spotCvdSlope: 15, perpCvdSlope: 10,
    btcRelativeStrengthPct: 6, orderBook: mkBook(price, 5, 0.2), candles: [], ...sn,
  },
  provenance: { evaluatedAtMs: ts, observedWallMs: ts, lastCandleOpenTs: ts - 60_000, lastCandleClosed: false, obLevelsStored: 20, hasOrderBook: true, ...pr },
  obSummary: { obiPct: 10 },
  liveEval: {
    decisionId: `d_${venue}_${sym}_${ts}`, stateCode: 'HOLD_TRAIL', longScore: 73, shortScore: 20,
    vetoes: [], quadrant: 'REAL_MOMENTUM', ...le,
  },
});

const mkCycle = (ts, entries, source = 'auto') => ({
  v: '2.2', cycleId: `${source}:${ts}`, evaluatedAtMs: ts, observedWallMs: ts,
  iso: new Date(ts).toISOString(), source, count: entries.length,
  hasActionableOrTransition: true, transitions: [], entryExitEvents: [],
  telemetryMeta: { status: 'NONE_OPEN', openCount: 0 }, openPosTelemetry: [], entries,
});
const mkBar = (openTs, o, h, l, c) => ({ bar1mOpenTs: openTs, bar1mCloseTs: openTs + M1, open: o, high: h, low: l, close: c, volume: 100 });
const mkHdr = (m = {}) => ({ get: (k) => m[String(k).toLowerCase()] ?? null });

try {
  // F1: Depth VWAP fill walks book accurately & fails closed on empty/crossed/insufficient depth
  const f1Long = computeDepthVwapFill({ bids: [[99.9, 10]], asks: [[100.0, 2], [101.0, 5]] }, 1, 402);
  assert.equal(f1Long.ok, true); assert.equal(f1Long.method, 'BID_ASK_DEPTH_VWAP');
  assert.ok(f1Long.fillPx > 100.0 && f1Long.fillPx < 101.0); // 200 @ 100 + 202 @ 101 = 4 qty
  assert.equal(computeDepthVwapFill({ bids: [], asks: [] }, 1, 100).reason, 'EMPTY_ORDERBOOK');
  assert.equal(computeDepthVwapFill({ bids: [[101, 5]], asks: [[100, 5]] }, 1, 100).reason, 'CROSSED_ORDERBOOK');
  assert.equal(computeDepthVwapFill({ bids: [[99, 1]], asks: [[100, 1]] }, 1, 500).reason, 'INSUFFICIENT_DEPTH');
  console.log('  PASS  F1: BID_ASK_DEPTH_VWAP walks real L2 book; fails closed on empty/crossed/insufficient depth');

  // F2: Fallback NEXT_FULL_1M_OPEN_SLIP (+5bps) + ZERO pre-entry intrabar wick
  const e2 = createObserverV41({ prereg: PREREG, evalTokenFn: stubEval });
  const sigTs = T0 + 15_000; // mid-minute!
  const firstFull = Math.ceil(sigTs / M1) * M1; // T0 + 60_000
  e2.ingestCycle(mkCycle(sigTs, [mkEntry('FBUSDT', 'BINANCE', 100, sigTs, { stateCode: 'STRONG_LONG', longScore: 78 })]));
  // Inject partial signal-minute bar WITH nasty wick to 50 (MUST BE IGNORED!) + full entry bar open=100 + next bar
  e2.ingestSyncEvent({
    v: '2.2', type: 'OPEN_POS_TELEMETRY', cycleId: 's2', finishedWallMs: firstFull + 2 * M1,
    openPosTelemetry: [{
      tradeVenue: 'BINANCE', telemetryVenue: 'BINANCE', symbol: 'FBUSDT', status: 'OK_SAME_VENUE',
      bars1m: [
        mkBar(T0, 100, 101, 50, 100), // pre-entry partial minute wick!
        mkBar(firstFull, 100, 101, 60, 100.5), // fill bar open=100 (+5bps -> 100.05), its own wick 60 MUST NOT hit SL!
        mkBar(firstFull + M1, 100.5, 112, 100, 111), // first post-entry bar hits TP2=110.055
      ],
    }],
  });
  // Empty book at next snapshot forces Priority 2 fallback
  e2.ingestCycle(mkCycle(firstFull + 2 * M1, [mkEntry('FBUSDT', 'BINANCE', 100, firstFull + 2 * M1, { stateCode: 'HOLD_TRAIL', longScore: 40 }, { orderBook: { bids: [], asks: [] } })]));
  const tr2 = e2.state.execTrades.CTRL_LIVE_VANILLA_SL;
  assert.equal(tr2.length, 1);
  assert.equal(tr2[0].entryMethod, 'NEXT_FULL_1M_OPEN_SLIP');
  assert.equal(tr2[0].entryFillPx, 100.05, 'Must apply +5bps adverse slippage to next full 1m open');
  assert.equal(tr2[0].reason, 'TP2_HIT_BAR', 'Pre-entry & fill-bar wicks must NOT trigger SL');
  assert.equal(tr2[0].verifiedPath, true);
  console.log('  PASS  F2: NEXT_FULL_1M_OPEN_SLIP (+5bps) fallback with zero pre-entry intrabar wick leakage');

  // F3: Missing 1m bar permanently censors as CENSORED_GAP_MISSING_1M (sparse quotes never verified!)
  const e3 = createObserverV41({ prereg: PREREG, evalTokenFn: stubEval });
  e3.ingestCycle(mkCycle(T0, [mkEntry('GAPUSDT', 'BINANCE', 100, T0, { stateCode: 'STRONG_LONG', longScore: 78 })]));
  e3.ingestCycle(mkCycle(T0 + 15_000, [mkEntry('GAPUSDT', 'BINANCE', 100, T0 + 15_000, { stateCode: 'HOLD_TRAIL', longScore: 40 })]));
  // Bar T0+60s present, T0+120s MISSING, T0+180s hits TP2!
  e3.ingestSyncEvent({
    v: '2.2', type: 'OPEN_POS_TELEMETRY', cycleId: 's3', finishedWallMs: T0 + 5 * M1,
    openPosTelemetry: [{ tradeVenue: 'BINANCE', telemetryVenue: 'BINANCE', symbol: 'GAPUSDT', status: 'OK_SAME_VENUE', bars1m: [mkBar(T0 + M1, 100, 101, 99.5, 100.5), mkBar(T0 + 3 * M1, 105, 115, 104, 114)] }],
  });
  e3.ingestCycle(mkCycle(T0 + 5 * M1, [mkEntry('GAPUSDT', 'BINANCE', 114, T0 + 5 * M1, { stateCode: 'HOLD_TRAIL', longScore: 40 })]));
  const tr3 = e3.state.execTrades.CTRL_LIVE_VANILLA_SL;
  assert.equal(tr3.length, 1); assert.equal(tr3[0].reason, 'CENSORED_GAP_MISSING_1M');
  assert.equal(tr3[0].verifiedPath, false); assert.equal(tr3[0].mfePct, null); assert.equal(tr3[0].maePct, null);
  console.log('  PASS  F3: Missing 1m bar permanently censors (CENSORED_GAP_MISSING_1M, sparse quote not claimed verified)');

  // F4: Same-bar stop-first + adverse gap-through + exact post-entry MFE/MAE
  const e4 = createObserverV41({ prereg: PREREG, evalTokenFn: stubEval });
  e4.ingestCycle(mkCycle(T0, [mkEntry('SLUSDT', 'BINANCE', 100, T0, { stateCode: 'STRONG_LONG', longScore: 78 })]));
  e4.ingestCycle(mkCycle(T0 + 10_000, [mkEntry('SLUSDT', 'BINANCE', 100, T0 + 10_000, { stateCode: 'HOLD_TRAIL', longScore: 40 })]));
  e4.ingestSyncEvent({
    v: '2.2', type: 'OPEN_POS_TELEMETRY', cycleId: 's4', finishedWallMs: T0 + 3 * M1,
    openPosTelemetry: [{ tradeVenue: 'BINANCE', telemetryVenue: 'BINANCE', symbol: 'SLUSDT', status: 'OK_SAME_VENUE', bars1m: [mkBar(T0 + M1, 92, 115, 90, 112)] }], // gap-through SL & touches TP2
  });
  e4.ingestCycle(mkCycle(T0 + 3 * M1, [mkEntry('SLUSDT', 'BINANCE', 112, T0 + 3 * M1, { stateCode: 'HOLD_TRAIL', longScore: 40 })]));
  const tr4 = e4.state.execTrades.CTRL_LIVE_VANILLA_SL[0];
  assert.equal(tr4.reason, 'HARD_SL_BAR'); assert.equal(tr4.exitPx, 92);
  assert.ok(tr4.mfePct > 10 && tr4.maePct < -9);
  console.log('  PASS  F4: Same-bar stop-first + gap-through (92) + exact post-entry MFE/MAE');

  // F5: Verified funding reconciliation (mark price, TP1 50% qty scaling, dedupe, missing mark unverified!)
  const sTs = Date.UTC(2026, 11, 29, 16, 0, 0);
  const fOk = reconcileFundingEvents({
    venue: 'BINANCE', entryTs: sTs - HOUR, exitTs: sTs + HOUR, tp1FillTs: sTs - 60_000,
    entryQty: 2, dir: 1, coverageComplete: true, intervalVerified: true,
    settlements: [{ fundingTime: sTs, fundingRate: 0.001, markPrice: null }, { fundingTime: sTs, fundingRate: 0.001, markPrice: 100 }], // duplicate, prefer markPrice!
    markBars1m: [],
  });
  assert.equal(fOk.verified, true); assert.equal(fOk.verifiedCount, 1);
  assert.equal(fOk.verifiedCashUsd, -0.1); // post-TP1 activeQty=1 * 100 * 0.001 = -0.10 USD!
  const fMiss = reconcileFundingEvents({
    venue: 'MEXC', entryTs: sTs - HOUR, exitTs: sTs + HOUR, entryQty: 2, dir: 1, coverageComplete: true,
    settlements: [{ fundingTime: sTs, fundingRate: 0.001, markPrice: null }], markBars1m: [],
  });
  assert.equal(fMiss.verified, false); assert.equal(fMiss.verifiedCashUsd, null);
  assert.equal(fMiss.status, 'UNVERIFIED_MISSING_SETTLEMENT');
  const fZero = reconcileFundingEvents({
    venue: 'BINANCE', entryTs: sTs + M1, exitTs: sTs + HOUR, entryQty: 1, dir: 1, coverageComplete: true, settlements: [],
  });
  assert.equal(fZero.status, 'VERIFIED_ZERO_SETTLEMENTS_IN_HOLD'); assert.equal(fZero.verifiedCashUsd, 0);
  console.log('  PASS  F5: Funding reconciliation (dedupe, mark px, TP1 50% qty, missing=UNVERIFIED, zero-in-hold)');

  // F6: Crash-safe idempotency BETWEEN appendFile(events.jsonl) and rename(checkpoint.tmp, checkpoint.json)
  const f6Tape = path.join(tmp, 'f6_tape'), f6State = path.join(tmp, 'f6_state'), f6Clean = path.join(tmp, 'f6_clean');
  await fs.mkdir(f6Tape);
  const c6 = [
    mkCycle(T0, [mkEntry('CRSHUSDT', 'BINANCE', 100, T0, { stateCode: 'STRONG_LONG', longScore: 78 })]),
    mkCycle(T0 + 20_000, [mkEntry('CRSHUSDT', 'BINANCE', 100, T0 + 20_000, { stateCode: 'HOLD_TRAIL', longScore: 40 })]),
    mkCycle(T0 + 40_000, [mkEntry('CRSHUSDT', 'BINANCE', 101, T0 + 40_000, { stateCode: 'HOLD_TRAIL', longScore: 40 })]),
  ];
  const f6Gz = path.join(f6Tape, '2026-12-29.v2_2.jsonl.gz');
  await fs.writeFile(f6Gz, zlib.gzipSync(`${JSON.stringify(c6[0])}\n`));
  await runObserverV41Once({ tapeDir: f6Tape, stateDir: f6State });
  const staleCkpt = await fs.readFile(path.join(f6State, 'checkpoint.json'), 'utf8');
  // Run cycle 2 (appends events.jsonl & advances checkpoint), then simulate crash right BEFORE checkpoint rename!
  await fs.appendFile(f6Gz, zlib.gzipSync(`${JSON.stringify(c6[1])}\n`));
  await runObserverV41Once({ tapeDir: f6Tape, stateDir: f6State });
  await fs.writeFile(path.join(f6State, 'checkpoint.json'), staleCkpt); // rollback checkpoint ONLY (events.jsonl already appended!)
  await fs.appendFile(path.join(f6State, 'events.jsonl'), '{"eventId":"half_written_corrupt'); // no trailing \n!
  await fs.appendFile(f6Gz, zlib.gzipSync(`${JSON.stringify(c6[2])}\n`));
  const recRun = await runObserverV41Once({ tapeDir: f6Tape, stateDir: f6State });
  assert.ok(recRun.recoveredIds >= 1, 'Must recover already-appended eventIds from events.jsonl');
  const lines6 = (await fs.readFile(path.join(f6State, 'events.jsonl'), 'utf8')).trim().split('\n');
  const valid6 = lines6.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  assert.equal(new Set(valid6.map((e) => e.eventId)).size, valid6.length, 'ZERO duplicate eventIds after crash between append and checkpoint!');
  await runObserverV41Once({ tapeDir: f6Tape, stateDir: f6Clean });
  assert.equal(recRun.summary.longComparison.arms.CTRL_LIVE_VANILLA_SL.coverage.signalEpisodes, JSON.parse(await fs.readFile(path.join(f6Clean, 'summary.json'), 'utf8')).longComparison.arms.CTRL_LIVE_VANILLA_SL.coverage.signalEpisodes);
  console.log('  PASS  F6: Crash between appendFile & checkpoint rename recovered cleanly (0 duplicates, corrupt tail safe)');

  // F7: Actual MTM drawdown + permanent unreset 15% risk kill switch (unrealized worst-intrabar DD >= 15%!)
  const preregKill = { ...PREREG, riskAndCostAssumptions: { ...PREREG.riskAndCostAssumptions, riskPerTradeUsd: 200, killDdPct: 15.0 } };
  const e7 = createObserverV41({ prereg: preregKill, evalTokenFn: (s) => stubEval({ ...s, _plan: { direction: 'LONG', stopLoss: 55, tp1: 120, tp2: 140 } }) });
  e7.ingestCycle(mkCycle(T0, [mkEntry('DDUSDT', 'BINANCE', 100, T0, { stateCode: 'STRONG_LONG', longScore: 78 })]));
  e7.ingestCycle(mkCycle(T0 + 10_000, [mkEntry('DDUSDT', 'BINANCE', 100, T0 + 10_000, { stateCode: 'HOLD_TRAIL', longScore: 40 })]));
  // Bar dips to 60 (> sl=55, stays OPEN!) on ~$444 notional => ~-$178 unrealized = ~17.8% MTM worst DD >= 15% kill!
  e7.ingestSyncEvent({
    v: '2.2', type: 'OPEN_POS_TELEMETRY', cycleId: 's7', finishedWallMs: T0 + 3 * M1,
    openPosTelemetry: [{ tradeVenue: 'BINANCE', telemetryVenue: 'BINANCE', symbol: 'DDUSDT', status: 'OK_SAME_VENUE', bars1m: [mkBar(T0 + M1, 100, 101, 60, 105)] }],
  });
  e7.ingestCycle(mkCycle(T0 + 3 * M1, [mkEntry('NEWUSDT', 'BINANCE', 100, T0 + 3 * M1, { stateCode: 'STRONG_LONG', longScore: 78 })]));
  const p7 = e7.state.portfolio.CTRL_LIVE_VANILLA_SL;
  assert.equal(p7.riskKillTriggered, true);
  assert.ok(p7.maxDdWorstPct >= 15.0);
  assert.equal(e7.state.counters.blockedRiskKill.CTRL_LIVE_VANILLA_SL, 1, 'Permanent 15% kill must block new entries!');
  console.log('  PASS  F7: MTM worst-intrabar DD triggers permanent unreset 15% risk kill & blocks new entries');

  // F8: Equal portfolio constraints (1x gross cap / maxConcurrentPositions)
  const preregCap = { ...PREREG, riskAndCostAssumptions: { ...PREREG.riskAndCostAssumptions, maxConcurrentPositions: 1 } };
  const e8 = createObserverV41({ prereg: preregCap, evalTokenFn: stubEval });
  e8.ingestCycle(mkCycle(T0, [mkEntry('A1USDT', 'BINANCE', 100, T0, { stateCode: 'STRONG_LONG', longScore: 78 }), mkEntry('A2USDT', 'BINANCE', 100, T0, { stateCode: 'STRONG_LONG', longScore: 78 })]));
  e8.ingestCycle(mkCycle(T0 + 10_000, [mkEntry('A1USDT', 'BINANCE', 100, T0 + 10_000, { stateCode: 'HOLD_TRAIL', longScore: 40 }), mkEntry('A2USDT', 'BINANCE', 100, T0 + 10_000, { stateCode: 'HOLD_TRAIL', longScore: 40 })]));
  assert.equal(Object.keys(e8.state.openBySym.CTRL_LIVE_VANILLA_SL).length, 1);
  assert.equal(e8.state.counters.blockedPortfolioCap.CTRL_LIVE_VANILLA_SL, 1);
  console.log('  PASS  F8: Equal portfolio slot/gross cap enforced per arm');

  // F9: Follow-up collector — dedupe across arms, reuse existing snapshot first, Gate/OKX zero proxy, rate cap, refuse live net
  const dedup = deduplicateWatchTickets([
    { arm: 'CTRL_LIVE_VANILLA_SL', venue: 'BINANCE', symbol: 'BTCUSDT', entryTs: T0 },
    { arm: 'C1_SL_SCORE72_EARLY', venue: 'BINANCE', symbol: 'BTCUSDT', entryTs: T0 - 60_000, needFunding: true },
    { arm: 'C2_HOLD_PRE_BOS_68', venue: 'GATE', symbol: 'AXISUSDT', entryTs: T0 },
  ]);
  assert.equal(dedup.length, 2); assert.deepEqual(dedup[0].arms, ['CTRL_LIVE_VANILLA_SL', 'C1_SL_SCORE72_EARLY']);
  const colNoNet = createFollowupCollector({});
  let threw = false; try { colNoNet.dispatch(dedup, { nowMs: T0 + 2 * M1 }); await colNoNet.waitIdle(); } catch { threw = true; }
  assert.equal(colNoNet.getState().stats.completed, 0); // failed closed!
  const calls9 = [];
  const col9 = createFollowupCollector({
    binanceMaxPerCycle: 1,
    fetchImpl: async (url) => {
      calls9.push(String(url));
      return { ok: true, status: 200, headers: mkHdr({ 'x-mbx-used-weight-1m': '100' }), json: async () => [[T0, '10', '11', '9', '10.5', '100'], [T0 + M1, '10.5', '11', '10', '10.8', '100']] };
    },
  });
  col9.dispatch([
    { arm: 'CTRL', venue: 'BINANCE', symbol: 'HAVEUSDT', entryTs: T0 },
    { arm: 'C1', venue: 'BINANCE', symbol: 'NEED1USDT', entryTs: T0 },
    { arm: 'C2', venue: 'BINANCE', symbol: 'CAP2USDT', entryTs: T0 },
    { arm: 'C2', venue: 'GATE', symbol: 'AXISUSDT', entryTs: T0 },
    { arm: 'S1', venue: 'OKX', symbol: 'SOLUSDT', entryTs: T0 },
  ], { nowMs: T0 + 2 * M1, existingBarsByVenueSym: { 'BINANCE::HAVEUSDT': [mkBar(T0, 10, 11, 9, 10.5), mkBar(T0 + M1, 10.5, 11, 10, 10.8)] } });
  const r9 = await col9.waitIdle();
  assert.equal(calls9.length, 1, 'Existing snapshot reused, Gate/OKX skipped, CAP2 truncated => ONLY 1 HTTP call!');
  assert.equal(r9.find((x) => x.symbol === 'HAVEUSDT').status, 'REUSED_EXISTING_SNAPSHOT');
  assert.equal(r9.find((x) => x.symbol === 'CAP2USDT').status, 'CAP_TRUNCATED');
  assert.equal(r9.find((x) => x.symbol === 'AXISUSDT').status, 'GATE_UNAVAILABLE_FROM_HOST');
  assert.equal(r9.find((x) => x.symbol === 'SOLUSDT').status, 'OKX_UNAVAILABLE_FROM_HOST');
  console.log('  PASS  F9: Follow-up collector dedupes, reuses snapshots, enforces cap, zero Gate/OKX proxy, refuses default net');

  // F10: Follow-up collector non-coop timeout holds lock until settle + cooperative abort stops later tickets
  let rel10, conc10 = 0, maxConc10 = 0;
  const col10 = createFollowupCollector({
    hardDeadlineMs: 50,
    fetchImpl: async () => { conc10++; maxConc10 = Math.max(maxConc10, conc10); await new Promise((r) => { rel10 = r; }); conc10--; return { ok: true, status: 200, headers: mkHdr(), json: async () => [] }; },
  });
  col10.dispatch([{ arm: 'C1', venue: 'BINANCE', symbol: 'H1USDT', entryTs: T0 }], { nowMs: T0 + 2 * M1 });
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(col10.getState().inFlight, true); assert.equal(col10.getState().activeTimedOut, true);
  assert.equal(col10.dispatch([{ arm: 'C1', venue: 'BINANCE', symbol: 'H2USDT', entryTs: T0 }], { nowMs: T0 + 2 * M1 }).status, 'SKIPPED_IN_FLIGHT');
  assert.equal(maxConc10, 1);
  rel10(); await col10.waitIdle();
  assert.equal(col10.getState().inFlight, false);
  // Cooperative abort stops ticket 2
  const abUrls = [];
  const colAb = createFollowupCollector({
    hardDeadlineMs: 40,
    fetchImpl: async (url) => { abUrls.push(String(url)); await new Promise((r) => setTimeout(r, 70)); return { ok: true, status: 200, headers: mkHdr(), json: async () => [] }; },
  });
  colAb.dispatch([{ arm: 'C1', venue: 'BINANCE', symbol: 'AB1USDT', entryTs: T0 }, { arm: 'C1', venue: 'BINANCE', symbol: 'AB2USDT', entryTs: T0 }], { nowMs: T0 + 2 * M1 });
  const rAb = await colAb.waitIdle();
  assert.equal(abUrls.length, 1); assert.equal(rAb[1].status, 'ABORTED_BATCH_DEADLINE');
  console.log('  PASS  F10: Follow-up collector holds lock on non-coop timeout & aborts subsequent tickets');

  // F11: End-to-end observer ingestion of FOLLOWUP_BATCH (.followup.jsonl.gz) + verified funding + matched cohort + regimes!
  const f11Tape = path.join(tmp, 'f11_tape'), f11Fu = path.join(tmp, 'f11_fu'), f11St = path.join(tmp, 'f11_st');
  await fs.mkdir(f11Tape); await fs.mkdir(f11Fu);
  const f11Candles = Array.from({ length: 60 }, (_, i) => {
    const base = i < 45 ? 100 : 100 + (i - 45) * 0.6;
    return [T0 - (60 - i) * 900_000, base, base + 0.8, base - 0.3, base + 0.6, i < 45 ? 1000 : 3000];
  });
  const f11Px = f11Candles.at(-1)[4]; // 109.0
  const f11Book = mkBook(f11Px, 5, 0.2);
  const f11C = [
    mkCycle(T0, [mkEntry('MCHUSDT', 'BINANCE', f11Px, T0, { stateCode: 'HOLD_TRAIL', longScore: 73 }, { candles: f11Candles, orderBook: f11Book })]),
    mkCycle(T0 + 10_000, [mkEntry('MCHUSDT', 'BINANCE', f11Px, T0 + 10_000, { stateCode: 'STRONG_LONG', longScore: 78 }, { candles: f11Candles, orderBook: f11Book })]),
    mkCycle(T0 + 20_000, [mkEntry('MCHUSDT', 'BINANCE', f11Px, T0 + 20_000, { stateCode: 'HOLD_TRAIL', longScore: 40 }, { candles: f11Candles, orderBook: f11Book })]),
    mkCycle(T0 + 4 * M1, [mkEntry('OTHERUSDT', 'BINANCE', 10, T0 + 4 * M1, { stateCode: 'CHOP_NO_TRADE', longScore: 10 })]),
  ];
  await fs.writeFile(path.join(f11Tape, '2026-12-29.v2_2.jsonl.gz'), Buffer.concat(f11C.map((c) => zlib.gzipSync(`${JSON.stringify(c)}\n`))));
  const fuBatch = { v: '4.1', type: 'FOLLOWUP_BATCH', observedWallMs: T0 + 3 * M1, results: [{ venue: 'BINANCE', telemetryVenue: 'BINANCE', symbol: 'MCHUSDT', status: 'OK_SAME_VENUE', bars1m: [mkBar(T0 + M1, f11Px, f11Px + 6, f11Px - 0.5, f11Px + 5), mkBar(T0 + 2 * M1, f11Px + 5, f11Px + 15, f11Px + 4, f11Px + 14)], settlements: [], markBars1m: [], fundingCoverageComplete: true }] };
  await fs.writeFile(path.join(f11Fu, '2026-12-29.followup.jsonl.gz'), zlib.gzipSync(`${JSON.stringify(fuBatch)}\n`));
  const res11 = await runObserverV41Once({ tapeDir: f11Tape, followupDir: f11Fu, stateDir: f11St });
  const lc11 = res11.summary.longComparison;
  assert.equal(lc11.arms.C1_SL_SCORE72_EARLY.coverage.verifiedFundingClosed, 1);
  assert.equal(lc11.arms.CTRL_LIVE_VANILLA_SL.coverage.verifiedFundingClosed, 1);
  assert.equal(lc11.matchedVsCtrl.C1_SL_SCORE72_EARLY.bothVerifiedClosed, 1);
  assert.equal(lc11.matchedVsCtrl.C1_SL_SCORE72_EARLY.bothVerifiedFundingClosed, 1);
  assert.equal(lc11.arms.C1_SL_SCORE72_EARLY.regimes.byVenue.BINANCE, 1);
  assert.equal(lc11.arms.C1_SL_SCORE72_EARLY.regimes.byLiqTier['10M_TO_50M'], 1);
  assert.ok(lc11.arms.C1_SL_SCORE72_EARLY.verdict.startsWith('INSUFFICIENT_SAMPLE (1/100)'));
  console.log('  PASS  F11: End-to-end FOLLOWUP_BATCH ingestion -> verified path, funding, matched cohort, regimes, <100 gate');

  // F12: Non-destructive 5 GiB warning + future start gate skips prior v4 smoke cycles + shorts isolated
  const warns12 = [];
  const col12 = createFollowupCollector({ outDir: path.join(tmp, 'f12_fu'), statfsFn: async () => ({ bavail: 2048, bsize: 1024 * 1024 }), warnFn: (m) => warns12.push(m), fetchImpl: async () => ({ ok: true, status: 200, headers: mkHdr(), json: async () => [] }) });
  col12.dispatch([{ arm: 'C1', venue: 'BINANCE', symbol: 'DWUSDT', entryTs: T0 }], { nowMs: T0 + 2 * M1 });
  await col12.waitIdle();
  assert.equal(col12.getState().diskLowSpaceWarning, true); assert.equal(warns12.length, 1);
  const e12 = createObserverV41({ prereg: PREREG, evalTokenFn: stubEval });
  e12.ingestCycle(mkCycle(PREREG.prospectiveStartMs - 60_000, [mkEntry('PREUSDT', 'BINANCE', 100, PREREG.prospectiveStartMs - 60_000, { stateCode: 'STRONG_LONG', longScore: 80 })]));
  assert.equal(e12.state.cyclesBeforeStartSkipped, 1);
  assert.equal(e12.state.sigEpisodes.CTRL_LIVE_VANILLA_SL.length, 0);
  assert.equal(e12.getSummary().shortsDiagnostic.arms.CTRL_LIVE_VANILLA_SS.coverage.signalEpisodes, 0);
  console.log('  PASS  F12: <5 GiB warning (0 deletion), future start gate skips prior v4 smoke data, shorts isolated');
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}

console.log('\nALL 12/12 v4_1 HARDENED MEASUREMENT TESTS PASSED! (TEMP SANDBOX REMOVED)');
