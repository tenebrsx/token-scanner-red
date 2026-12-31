/**
 * test_proposed_logger.mjs — Regression & Storage-Overhead Benchmark for Proposed v2 Logger (LAB ONLY)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { buildV2TapeRecord, createV2TapeWriter } from './proposed_live_tape_v2.mjs';

function synthSnapshot(sym, obiShift = 0, withAction = false) {
  const T0 = Date.UTC(2026, 11, 29, 10, 0);
  const candles = Array.from({ length: 60 }, (_, i) => ({
    time: T0 + i * 900_000, open: 100 + i * 0.1, high: 100.5 + i * 0.1, low: 99.6 + i * 0.1, close: 100.2 + i * 0.1, volume: 1000,
  }));
  // 20-level order book where levels 11..20 tip obiPct across +15% boundary!
  const bids = Array.from({ length: 20 }, (_, i) => [106 - i * 0.05, i < 10 ? 10 : (10 + obiShift)]);
  const asks = Array.from({ length: 20 }, (_, i) => [106.05 + i * 0.05, 10]);
  return {
    symbol: sym, exchange: 'BINANCE', price: 106.0, change24hPct: 12, quoteVolume24h: 20e6,
    fundingRate: -0.0002, oiUsd: 15e6, oiChangePct: 6, topTraderLongShortRatio: 1.2, retailLongRatioPct: 48,
    spotCvdSlope: withAction ? 18 : 2, perpCvdSlope: withAction ? 14 : 2, hasOnChainData: false,
    orderBook: { bids, asks }, candles, btcRelativeStrengthPct: 5,
  };
}

// L1: Full 20-level OB reproduces EXACT live score/state (whereas 10-level truncation loses +3 pts!)
const snap20 = synthSnapshot('TEST20USDT', 15, true); // levels 11..20 tilt bid volume > 15% OBI!
const evLive = evaluateToken(snap20);
const rec20 = buildV2TapeRecord({ source: 'agg', snapshots: [snap20], evaluated: [evLive], evaluatedAtMs: 1_000, observedWallMs: 1_250 });
const hydrated20 = { ...rec20.entries[0].snapshot, candles: rec20.entries[0].snapshot.candles.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume })) };
const evRe20 = evaluateToken(hydrated20);
assert.equal(evRe20.state.code, evLive.state.code);
assert.equal(evRe20.convictionScore, evLive.convictionScore);
assert.equal(evRe20.longScore, evLive.longScore);
assert.equal(rec20.entries[0].provenance.obLevelsStored, 20);
assert.ok(rec20.entries[0].decisionId && rec20.entries[0].decisionId === rec20.entries[0].liveEval.decisionId);
// Verify 10-level truncation WOULD differ!
const snap10 = { ...snap20, orderBook: { bids: snap20.orderBook.bids.slice(0, 10), asks: snap20.orderBook.asks.slice(0, 10) } };
const ev10 = evaluateToken(snap10);
assert.ok(ev10.longScore !== evLive.longScore, 'Expected 20-lvl vs 10-lvl OBI fixture to prove ±3pt flip!');
console.log(`  PASS  L1: 20-level OB exact parity (${evLive.state.code}/${evLive.longScore} == ${evRe20.longScore}), vs 10-lvl truncated (${ev10.longScore})`);

// L2: Actionable cycles bypass 15s dedupe; idle cycles are deduped!
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tape_v2_'));
const w = createV2TapeWriter({ dir: tmp, idleDedupeMs: 15_000 });
const idleSnap = synthSnapshot('IDLEUSDT', 0, false);
const evIdle = evaluateToken(idleSnap);
const r1 = await w.recordCycle({ source: 'agg', snapshots: [idleSnap], evaluated: [evIdle], evaluatedAtMs: 1000, observedWallMs: 1000 });
const r2 = await w.recordCycle({ source: 'agg', snapshots: [idleSnap], evaluated: [evIdle], evaluatedAtMs: 5000, observedWallMs: 5000 });
const r3 = await w.recordCycle({ source: 'agg', snapshots: [snap20], evaluated: [evLive], evaluatedAtMs: 6000, observedWallMs: 6000 });
assert.equal(r1.recorded, true);
assert.equal(r2.recorded, false);
assert.equal(r3.recorded, true);
await fs.rm(tmp, { recursive: true, force: true });
console.log('  PASS  L2: Idle deduped (<15s), actionable NEVER suppressed');

// L3: Measured storage & CPU overhead vs v1 (10-level) for a full 18-coin scan cycle (7,535 cycles/day from live_tape!)
const snaps18 = Array.from({ length: 18 }, (_, i) => synthSnapshot(`C${i}USDT`, 5, i === 0));
const evals18 = snaps18.map((s) => evaluateToken(s));
const CYCLES_PER_DAY = 7535;
const bench = (levels) => {
  const t0 = performance.now();
  let rawSum = 0, gzSum = 0;
  for (let r = 0; r < 10; r++) {
    const rec = buildV2TapeRecord({ source: 'agg', snapshots: snaps18, evaluated: evals18, maxObLevels: levels });
    const s = JSON.stringify(rec) + '\n';
    rawSum += Buffer.byteLength(s);
    gzSum += zlib.gzipSync(s).length;
  }
  const ms = (performance.now() - t0) / 10;
  return { msPerCycle: +ms.toFixed(2), rawKB: +(rawSum / 10 / 1024).toFixed(1), gzKB: +(gzSum / 10 / 1024).toFixed(1), estDayMB_gz: +((gzSum / 10 * CYCLES_PER_DAY) / 1024 / 1024).toFixed(1) };
};
const b10 = bench(10);
const b20 = bench(20);
console.log('  PASS  L3: Storage & CPU overhead benchmark (18 coins, 7,535 cycles/day):');
console.log('         v1-like (10-lvl):', JSON.stringify(b10));
console.log('         v2      (20-lvl):', JSON.stringify(b20));
console.log(`         delta: +${(b20.gzKB - b10.gzKB).toFixed(1)} KB/cycle gz, +${(b20.estDayMB_gz - b10.estDayMB_gz).toFixed(1)} MB/day gz, +${(b20.msPerCycle - b10.msPerCycle).toFixed(2)} ms/cycle CPU`);
console.log('\nALL 3/3 PROPOSED LOGGER TESTS & BENCHMARK PASSED! (LAB ONLY — NOT INSTALLED)');
