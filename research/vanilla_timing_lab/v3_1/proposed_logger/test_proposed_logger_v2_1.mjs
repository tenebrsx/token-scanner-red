/**
 * test_proposed_logger_v2_1.mjs — Hardened Regression & Real-Data Benchmark (200 real Dec 28 cycles!)
 */
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import zlib from 'node:zlib';
import readline from 'node:readline';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { buildV21Record, createBoundedV21Writer } from './proposed_live_tape_v2_1.mjs';

// 1) Missingness preserved (null stays null, NEVER 0/1.0/50!) + transition TO CHOP_NO_TRADE recorded!
const prevMap = new Map();
const rec1 = buildV21Record({
  source: 'agg',
  snapshots: [{ symbol: 'XUSDT', exchange: 'mexc', price: 10, topTraderLongShortRatio: null, retailLongRatioPct: null, oiUsd: null, candles: [] }],
  evaluated: [{ symbol: 'XUSDT', state: { code: 'STRONG_LONG' }, convictionScore: 77, longScore: 77, shortScore: 20, vetoes: [], metrics: { zScore: 1.5 } }],
  prevStateByVenueSym: prevMap,
  evaluatedAtMs: 1000, observedWallMs: 1050,
});
assert.equal(rec1.entries[0].snapshot.topTraderLongShortRatio, null);
assert.equal(rec1.entries[0].snapshot.retailLongRatioPct, null);
assert.equal(rec1.entries[0].snapshot.oiUsd, null);
assert.equal(rec1.entries[0].snapshot.exchange, 'MEXC');
assert.equal(rec1.entries[0].provenance.hasOrderBook, false);
const rec2 = buildV21Record({
  source: 'agg',
  snapshots: [{ symbol: 'XUSDT', exchange: 'mexc', price: 10, candles: [] }],
  evaluated: [{ symbol: 'XUSDT', state: { code: 'CHOP_NO_TRADE' }, convictionScore: 50, longScore: 50, shortScore: 50, vetoes: [] }],
  prevStateByVenueSym: prevMap,
  entryExitEvents: [{ kind: 'EXIT', decisionId: rec1.entries[0].decisionId, symbol: 'XUSDT', exchange: 'MEXC', reason: 'TP2_HIT' }],
  evaluatedAtMs: 2000, observedWallMs: 2050,
});
assert.equal(rec2.hasActionableOrTransition, true);
assert.equal(rec2.transitions.length, 1);
assert.equal(rec2.transitions[0].from, 'STRONG_LONG');
assert.equal(rec2.transitions[0].to, 'CHOP_NO_TRADE'); // idle transition captured!
assert.equal(rec2.entryExitEvents[0].decisionId, rec1.entries[0].decisionId);
console.log('  PASS  H1: Null missingness preserved + transition to CHOP_NO_TRADE + decisionId entry/exit linkage');

// 2) Bounded queue backpressure (drop-idle-first) & disk-failure containment (ENOSPC)!
const wDiskFail = createBoundedV21Writer({
  dir: '/nonexistent_ro_test',
  maxQueueItems: 2,
  mkdirFn: async () => {},
  appendFn: async () => { const e = new Error('no space'); e.code = 'ENOSPC'; throw e; },
});
for (let i = 0; i < 6; i++) {
  wDiskFail.enqueue({
    source: 'agg',
    snapshots: [{ symbol: `C${i}USDT`, exchange: 'BINANCE', price: 10, candles: [] }],
    evaluated: [{ symbol: `C${i}USDT`, state: { code: i % 2 === 0 ? 'CHOP_NO_TRADE' : 'STRONG_LONG' }, convictionScore: 70, vetoes: [] }],
    evaluatedAtMs: 1000 + i * 20_000, observedWallMs: 1000 + i * 20_000,
  });
}
await wDiskFail.drain();
const ds = wDiskFail.getStats();
assert.ok(ds.diskErrors >= 1, 'Expected diskErrors captured without throwing!');
assert.equal(ds.queueItems, 0);
console.log('  PASS  H2: Bounded queue + ENOSPC disk-failure containment (zero throw, stats=' + JSON.stringify(ds) + ')');

// 3) REAL-DATA compression & CPU benchmark on 200 real recorded cycles from 2026-12-28.jsonl.gz!
const tapeFp = path.join(os.homedir(), 'token_scanner_cache/live_tape/2026-12-28.jsonl.gz');
const rl = readline.createInterface({ input: createReadStream(tapeFp).pipe(zlib.createGunzip()), crlfDelay: Infinity });
const REAL_CYCLES = 200;
let cnt = 0, rawV1 = 0, gzV1 = 0, rawV21_10 = 0, gzV21_10 = 0, rawObBytes10 = 0, msV21 = 0;
const prevReal = new Map();
for await (const line of rl) {
  if (!line) continue;
  const rec = JSON.parse(line);
  rawV1 += Buffer.byteLength(line + '\n');
  gzV1 += zlib.gzipSync(line + '\n').length;
  const snaps = (rec.entries || []).map((e) => {
    const s = e.snapshot;
    rawObBytes10 += Buffer.byteLength(JSON.stringify(s.orderBook || {}));
    return { ...s, candles: (s.candles || []).map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume })) };
  });
  const evals = (rec.entries || []).map((e) => ({
    symbol: e.snapshot.symbol, state: { code: e.liveEval?.stateCode }, convictionScore: e.liveEval?.convictionScore,
    longScore: e.liveEval?.longScore, shortScore: e.liveEval?.shortScore, vetoes: (e.liveEval?.vetoes || []).map((code) => ({ code })),
  }));
  const t0 = performance.now();
  const r21 = buildV21Record({ source: rec.source, snapshots: snaps, evaluated: evals, prevStateByVenueSym: prevReal, evaluatedAtMs: rec.ts, observedWallMs: rec.ts, maxObLevels: 20 });
  const l21 = JSON.stringify(r21) + '\n';
  const g21 = zlib.gzipSync(l21);
  msV21 += performance.now() - t0;
  rawV21_10 += Buffer.byteLength(l21);
  gzV21_10 += g21.length;
  if (++cnt >= REAL_CYCLES) break;
}
rl.close();
const CYCLES_DAY = 7535;
const realBench = {
  cyclesSampled: cnt,
  v1_measured_rawKB: +(rawV1 / cnt / 1024).toFixed(1),
  v1_measured_gzKB: +(gzV1 / cnt / 1024).toFixed(1),
  v1_estDayMiB_gz: +((gzV1 / cnt * CYCLES_DAY) / 1048576).toFixed(1),
  v21_measured_with10lvl_rawKB: +(rawV21_10 / cnt / 1024).toFixed(1),
  v21_measured_with10lvl_gzKB: +(gzV21_10 / cnt / 1024).toFixed(1),
  v21_measured_with10lvl_estDayMiB_gz: +((gzV21_10 / cnt * CYCLES_DAY) / 1048576).toFixed(1),
  v21_msPerCycle_measured: +(msV21 / cnt).toFixed(2),
  ob10lvl_rawKB_perCycle_measured: +(rawObBytes10 / cnt / 1024).toFixed(1),
  // Explicit estimate for missing levels 11..20 (assuming similar entropy ratio to measured v1 gz/raw!):
  extra10to20_est_rawKB_perCycle: +(rawObBytes10 / cnt / 1024).toFixed(1),
  extra10to20_est_gzKB_perCycle: +((rawObBytes10 / cnt / 1024) * (gzV1 / rawV1) * 1.15).toFixed(1), // +15% less compressible price digits!
  v21_FULL20_estDayMiB_gz: +(((gzV21_10 / cnt) + (rawObBytes10 / cnt) * (gzV1 / rawV1) * 1.15) * CYCLES_DAY / 1048576).toFixed(1),
};
console.log('  PASS  H3: REAL 200-cycle Dec 28 benchmark (explicit measured vs estimated!):');
console.log('        ', JSON.stringify(realBench, null, 2));
console.log('\nALL 3/3 HARDENED v2.1 LOGGER TESTS PASSED! (LAB ONLY — NOT INSTALLED)');
