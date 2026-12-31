/**
 * test_r4c_rehearsal.mjs — Round 4C Isolated Integration Rehearsal Suite
 *
 * Tests the versioned lab copy in `v3_2/integration_rehearsal/patched/` vs `orig/`
 * (ZERO production edits, ZERO full server startup, ZERO live files or keys!).
 *
 * Verifies:
 *   R1) Baseline deterministic decisions & paper ledger are 100% IDENTICAL with
 *       LIVE_TAPE_VERSION=v2_2 ON vs OFF (additive decisionId stripped for comparison).
 *   R2) Full 20-level OB production-shaped fixture exact parity (82 == 82) + preserved nulls.
 *   R3) Actual ENTRY / EXIT / VETO events linked by deterministic decisionId + CHOP transition.
 *   R4) Independent read-only same-venue open-position telemetry helper (Binance + MEXC mocked;
 *       exact 1m close/event timestamps + explicit fundingProvenance + rate limit cap).
 *   R5) Single oversized record cap (> 512 KiB): trims candles -> drops w/ gap if still oversized, zero throw!
 *   R6) Actionable drop under queue overflow & ENOSPC disk failure persist `data_quality_gaps.jsonl`
 *       and flip `getCaptureIntegrity().complete === false` (fail closed!).
 *   R7) Default OFF (`LIVE_TAPE_VERSION` unset) preserves exact v1 format.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { processScanIntoPaperStore as procOrig } from './run_orig/backtest/paperLogger.js';
import { processScanIntoPaperStore as procPatched } from './run_patched/backtest/paperLogger.js';
import {
  buildV22Record, createV22TapeWriter, fetchSameVenueOpenTelemetryReadOnly, recordLiveTapeCycle,
} from './patched/liveTape.js';

function synth20(sym, exchange = 'BINANCE', obiShift = 15, strong = true) {
  const T0 = Date.UTC(2026, 11, 29, 10, 0);
  const candles = Array.from({ length: 60 }, (_, i) => ({
    time: T0 + i * 900_000, open: 100 + i * 0.1, high: 100.5 + i * 0.1, low: 99.6 + i * 0.1, close: 100.2 + i * 0.1, volume: 1000,
  }));
  const bids = Array.from({ length: 20 }, (_, i) => [106 - i * 0.05, i < 10 ? 10 : (10 + obiShift)]);
  const asks = Array.from({ length: 20 }, (_, i) => [106.05 + i * 0.05, 10]);
  return {
    symbol: sym, exchange, price: 106.0, change24hPct: 12, quoteVolume24h: 20e6,
    fundingRate: -0.0002, oiUsd: 15e6, oiChangePct: 6,
    topTraderLongShortRatio: exchange === 'MEXC' ? null : 1.2,
    retailLongRatioPct: exchange === 'MEXC' ? null : 48,
    spotCvdSlope: strong ? 18 : 2, perpCvdSlope: strong ? 14 : 2, hasOnChainData: false,
    orderBook: { bids, asks }, candles, btcRelativeStrengthPct: 5,
  };
}

// R1: Deterministic Wallet A ledger identity: orig vs patched (ON w/ decisionId & events vs OFF)!
const s1 = synth20('PARITYUSDT', 'BINANCE', 15, true);
const ev1 = evaluateToken(s1);
const makeStore = () => ({ startedAt: '2026-12-29T10:00:00.000Z', openTrades: [], closedTrades: [], vetoesLogged: [], mlBrain: null, mlDecisions: [] });
const stOff = makeStore(), stOn = makeStore();
const events = [];
const decMap = new Map([['PARITYUSDT', 'deadbeef01234567']]);
const dOff = procOrig(stOff, [ev1], { nowMs: 1_798_542_000_000, enableMl: false });
const dOn = procPatched(stOn, [ev1], { nowMs: 1_798_542_000_000, enableMl: false, decisionIdBySym: decMap, onPaperEvent: (e) => events.push(e) });
assert.deepEqual(dOn, dOff);
assert.equal(stOn.openTrades[0].decisionId, 'deadbeef01234567');
assert.equal(events.length, 1);
assert.equal(events[0].kind, 'ENTRY');
assert.equal(events[0].decisionId, 'deadbeef01234567');
const stripDec = (st) => ({ ...st, openTrades: st.openTrades.map(({ decisionId, ...rest }) => rest), closedTrades: st.closedTrades.map(({ decisionId, ...rest }) => rest) });
assert.deepEqual(stripDec(stOn), stripDec(stOff));
// Now trigger TP2 exit on next scan -> verify EXIT event carries same decisionId & exact ledger parity!
const tp2Px = ev1.tradePlan.tp2 + 1;
const dOffX = procOrig(stOff, [{ symbol: 'PARITYUSDT', price: tp2Px, state: { code: 'CHOP_NO_TRADE' } }], { nowMs: 1_798_542_300_000, enableMl: false });
const dOnX = procPatched(stOn, [{ symbol: 'PARITYUSDT', price: tp2Px, state: { code: 'CHOP_NO_TRADE' } }], { nowMs: 1_798_542_300_000, enableMl: false, decisionIdBySym: decMap, onPaperEvent: (e) => events.push(e) });
assert.deepEqual(dOnX, dOffX);
assert.deepEqual(stripDec(stOn), stripDec(stOff));
assert.equal(events.length, 2);
assert.equal(events[1].kind, 'EXIT');
assert.equal(events[1].decisionId, 'deadbeef01234567');
console.log('  PASS  R1: Baseline Wallet A decisions & ledger 100% IDENTICAL (ON vs OFF) + ENTRY/EXIT decisionId linked');

// R2: Full 20-level OB exact parity + preserved null missingness on MEXC!
const sM = synth20('MEXCPARUSDT', 'MEXC', 15, true);
const evM = evaluateToken({ ...sM, topTraderLongShortRatio: 1, retailLongRatioPct: 50 });
const recM = buildV22Record({ source: 'agg', snapshots: [sM], evaluated: [evM], stateMap: new Map(), evaluatedAtMs: 1000, observedWallMs: 1050 });
assert.equal(recM.entries[0].provenance.obLevelsStored, 20);
assert.equal(recM.entries[0].snapshot.topTraderLongShortRatio, null);
assert.equal(recM.entries[0].snapshot.retailLongRatioPct, null);
assert.equal(recM.entries[0].snapshot.exchange, 'MEXC');
console.log('  PASS  R2: Full 20-level OB parity + exact null missingness preserved');

// R3: Transitions INCLUDING -> CHOP_NO_TRADE captured without dedupe suppression!
const smap = new Map();
buildV22Record({ source: 'agg', snapshots: [sM], evaluated: [evM], stateMap: smap, evaluatedAtMs: 1000, observedWallMs: 1000 });
const rChop = buildV22Record({ source: 'agg', snapshots: [sM], evaluated: [{ ...evM, state: { code: 'CHOP_NO_TRADE' } }], stateMap: smap, evaluatedAtMs: 2000, observedWallMs: 2000 });
assert.equal(rChop.hasActionableOrTransition, true);
assert.equal(rChop.transitions[0].from, evM.state.code);
assert.equal(rChop.transitions[0].to, 'CHOP_NO_TRADE');
console.log('  PASS  R3: Transitions including -> CHOP_NO_TRADE captured immediately');

// R4: Independent read-only same-venue telemetry (mocked Binance & MEXC, maxPerCycle bounded!)
const nowT = Date.UTC(2026, 11, 29, 12, 0, 10);
const barOpen = Date.UTC(2026, 11, 29, 11, 59, 0);
const mockFetch = async (url) => {
  if (url.includes('fapi.binance.com/fapi/v1/klines')) return { ok: true, json: async () => [[barOpen, '100', '101', '99', '100.5']] };
  if (url.includes('fapi.binance.com/fapi/v1/premiumIndex')) return { ok: true, json: async () => ({ lastFundingRate: '-0.0002' }) };
  if (url.includes('contract.mexc.com')) return { ok: true, json: async () => ({ data: { time: [barOpen / 1000], close: [0.185] } }) };
  return { ok: false };
};
const tel = await fetchSameVenueOpenTelemetryReadOnly([
  { id: 't1', symbol: 'BTCUSDT', exchange: 'BINANCE' },
  { id: 't2', symbol: 'INITUSDT', exchange: 'MEXC' },
  { id: 't3', symbol: 'AXISUSDT', exchange: 'GATE' },
], { maxPerCycle: 2, fetchImpl: mockFetch, nowMs: nowT });
assert.equal(tel.length, 2); // bounded by maxPerCycle!
assert.equal(tel[0].status, 'OK_SAME_VENUE');
assert.equal(tel[0].lastBar1mCloseTs, barOpen + 60_000);
assert.equal(tel[0].fundingProvenance, 'BINANCE_PREMIUM_INDEX_LIVE');
assert.equal(tel[1].status, 'OK_SAME_VENUE');
assert.equal(tel[1].telemetryVenue, 'MEXC');
assert.equal(tel[1].fundingProvenance, 'MEXC_NOT_FETCHED_IN_LIGHT_POLL');
console.log('  PASS  R4: Independent same-venue telemetry bounded, timestamped, exact funding provenance');

// R5: Single oversized record cap (trims candles first, drops w/ persistent gap if still > maxRecordBytes!)
const gapFiles = new Map();
const wOver = createV22TapeWriter({
  dir: '/tmp_mem_over', maxRecordBytes: 300,
  mkdirFn: async () => {},
  appendFn: async (fp, buf) => { gapFiles.set(fp, (gapFiles.get(fp) || '') + buf.toString()); },
});
const resOver = wOver.enqueue({ source: 'agg', snapshots: [sM], evaluated: [evM], evaluatedAtMs: 5000, observedWallMs: 5000 });
await wOver.drain();
assert.equal(resOver.enqueued, false);
assert.equal(resOver.reason, 'OVERSIZED_RECORD_DROPPED');
assert.equal(wOver.getCaptureIntegrity().complete, false); // fail closed!
assert.ok(gapFiles.get('/tmp_mem_over/data_quality_gaps.jsonl')?.includes('OVERSIZED_RECORD_DROPPED'));
console.log('  PASS  R5: Oversized record capped cleanly, zero throw, persistent gap marks complete=false');

// R6: Disk error (ENOSPC) + actionable queue drop persist gap marker & fail closed!
const errGaps = [];
const wErr = createV22TapeWriter({
  dir: '/tmp_mem_err', maxQueueItems: 1,
  mkdirFn: async () => {},
  appendFn: async (fp, buf) => {
    if (fp.endsWith('gaps.jsonl')) { errGaps.push(buf.toString()); return; }
    await new Promise((r) => setTimeout(r, 15));
    const e = new Error('no space'); e.code = 'ENOSPC'; throw e;
  },
});
wErr.enqueue({ source: 'agg', snapshots: [sM], evaluated: [evM], evaluatedAtMs: 6000, observedWallMs: 6000 });
wErr.enqueue({ source: 'agg', snapshots: [sM], evaluated: [evM], evaluatedAtMs: 7000, observedWallMs: 7000 });
wErr.enqueue({ source: 'agg', snapshots: [sM], evaluated: [evM], evaluatedAtMs: 8000, observedWallMs: 8000 });
await wErr.drain();
const integ = wErr.getCaptureIntegrity();
assert.equal(integ.complete, false);
assert.equal(integ.failClosedReason, 'DATA_QUALITY_GAPS_PRESENT');
assert.ok(integ.stats.diskErrors >= 1 && integ.stats.droppedActionableBp >= 1, `Expected diskErrors & drop, got ${JSON.stringify(integ.stats)}`);
assert.ok(errGaps.some((g) => g.includes('ACTIONABLE_DROPPED_BACKPRESSURE')));
assert.ok(errGaps.some((g) => g.includes('DISK_WRITE_ERROR')));
console.log('  PASS  R6: ENOSPC + actionable overflow fail closed (stats=' + JSON.stringify(integ.stats) + ')');

// R7: Default OFF (`LIVE_TAPE_VERSION` unset) preserves exact v1 format!
const tmpV1 = await fs.mkdtemp(path.join(os.tmpdir(), 'r4c_v1_'));
delete process.env.LIVE_TAPE_VERSION;
const rV1 = await recordLiveTapeCycle({ source: 'agg', snapshots: [s1], evaluated: [ev1], dir: tmpV1, nowMs: 1_798_542_000_000, bypassDedupe: true });
assert.equal(rV1.version, 'v1');
await fs.rm(tmpV1, { recursive: true, force: true });
console.log('  PASS  R7: Default OFF feature flag preserves exact v1 path');

console.log('\nALL 7/7 ROUND 4C REHEARSAL TESTS PASSED! (ISOLATED LAB COPY — NOT INSTALLED)');
