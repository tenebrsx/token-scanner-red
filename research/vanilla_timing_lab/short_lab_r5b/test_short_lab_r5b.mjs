/**
 * test_short_lab_r5b.mjs — Offline Regression & Protected-Hash Tests for Short Lab R5B
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { simulateShort1mExact } from './sl5b_run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');
const M1 = 60_000;
const HOUR = 3_600_000;
let passed = 0;

function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS [${passed}] ${name}`);
}

test('1. simulateShort1mExact: missing entry => CENSORED_NO_1M_CACHE, interior gap => CENSORED_GAP', () => {
  const t0 = Date.parse('2026-10-01T00:00:00.000Z');
  assert.equal(simulateShort1mExact({ entryTs: t0, barAt: () => undefined, holdMin: 5 }).status, 'CENSORED_NO_1M_CACHE');
  const m = new Map([[t0, [100, 101, 99, 100]], [t0 + M1, [100, 101, 99, 100]], [t0 + 3 * M1, [100, 101, 99, 100]]]);
  const r = simulateShort1mExact({ entryTs: t0, barAt: (t) => m.get(t), holdMin: 5 });
  assert.equal(r.status, 'CENSORED_GAP');
  assert.equal(r.gapMinuteIdx, 2);
});

test('2. simulateShort1mExact: SL-first + adverse gap-open + 2x stress + funding sign', () => {
  const t0 = Date.parse('2026-10-01T00:00:00.000Z');
  const m = new Map([
    [t0, [100, 102, 95, 99]],
    [t0 + M1, [118, 120, 110, 112]], // gap open 118 >= 115 SL!
  ]);
  const f = [{ ts: t0 + M1, rate: 0.001 }]; // SHORT receives +0.001 * (118/100) * 100 = +0.118%
  const base = simulateShort1mExact({ entryTs: t0, barAt: (t) => m.get(t), holdMin: 5, slFrac: 0.15, fundingList: f, feeRtPct: 0.40, slOvershootPct: 2.0 });
  const s2x = simulateShort1mExact({ entryTs: t0, barAt: (t) => m.get(t), holdMin: 5, slFrac: 0.15, fundingList: f, feeRtPct: 0.80, slOvershootPct: 4.0 });
  assert.equal(base.exitReason, 'HARD_SL');
  assert.ok(Math.abs(base.priceOnlyPct - (-20.36)) < 1e-9); // 118 * 1.02 = 120.36 -> -20.36%
  assert.ok(Math.abs(base.fundingPct - 0.118) < 1e-9);
  assert.ok(Math.abs(base.netPct - (-20.36 + 0.118 - 0.40)) < 1e-9);
  assert.ok(Math.abs(s2x.priceOnlyPct - (-22.72)) < 1e-9);  // 118 * 1.04 = 122.72 -> -22.72%
  assert.equal(base.fundingVerified, true);
});

test('3. simulateShort1mExact: detects PARTIAL_TAIL_MISSING funding (AXSUSDT case)', () => {
  const t0 = Date.parse('2026-11-29T00:00:00.000Z');
  const m = new Map();
  for (let i = 0; i < 60 * 48; i++) m.set(t0 + i * M1, [10, 10.1, 9.9, 10]);
  const f = [{ ts: t0 + 8 * HOUR, rate: 0.0001 }]; // stops far before exitTs = t0 + 48h!
  const r = simulateShort1mExact({ entryTs: t0, barAt: (t) => m.get(t), holdMin: 60 * 48, slFrac: 0.15, fundingList: f });
  assert.equal(r.status, 'EXECUTED');
  assert.equal(r.fundingSpanStatus, 'PARTIAL_TAIL_MISSING');
  assert.equal(r.fundingVerified, false);
});

test('4. simulateShort1mExact: hires_s3 mark1m takes priority when provided', () => {
  const t0 = Date.parse('2026-11-29T00:00:00.000Z');
  const m = new Map([[t0, [100, 101, 99, 100]], [t0 + M1, [100, 101, 99, 98]]]);
  const mk = new Map([[t0 + M1, 105]]); // distinct mark price 105 vs kline open 100
  const f = [{ ts: t0 + M1, rate: 0.002 }];
  const r = simulateShort1mExact({ entryTs: t0, barAt: (t) => m.get(t), markAt: (t) => mk.get(t), holdMin: 2, fundingList: f });
  assert.equal(r.fundingMarkUsed, 'HIRES_MARK_1M');
  assert.ok(Math.abs(r.fundingPct - 0.21) < 1e-9);        // 0.002 * 105 = +0.21%
  assert.ok(Math.abs(r.fundingKlineOpenPct - 0.20) < 1e-9); // 0.002 * 100 = +0.20%
});

test('5. Protected SHA-256 hashes (12/12 incl. frozen R5) are 100% unchanged', () => {
  const manifest = fs.readFileSync(path.join(HERE, 'protected_hashes_before.txt'), 'utf8').trim().split('\n');
  assert.equal(manifest.length, 12);
  for (const line of manifest) {
    const [expected, relPath] = line.trim().split(/\s+/);
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO_ROOT, relPath))).digest('hex');
    assert.equal(actual, expected, `HASH_MISMATCH: ${relPath}`);
  }
});

console.log(`\nALL ${passed}/${passed} SHORT_LAB_R5B TESTS PASSED.`);
