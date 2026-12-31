/**
 * test_short_lab_r5.mjs — Lightweight Offline Unit & Guard Tests for Short Lab R5
 * Runs in <= 128 MB RAM with zero heavy replay and zero network calls.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DAY,
  HOUR,
  CUTOFF_MS,
  CUMULATIVE_TRIALS_R5,
  laggedMeanStd,
  normalizeOkxFlowCausal,
  normalizeUtcFlowCausal,
  parseFunding,
  simulateShortBars,
  simulatePortfolioR5,
  exBest5Pct,
  exTop10CoinsEq,
} from './sl5_harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');
let passed = 0;

function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS [${passed}] ${name}`);
}

test('1. laggedMeanStd strictly excludes current bar (future/self spike invariant)', () => {
  const arr = [1, 2, 3, 4, 5, 9999];
  const s1 = laggedMeanStd(arr, 5, 5, 4);
  assert.ok(s1 !== null);
  assert.equal(s1.n, 5);
  assert.ok(Math.abs(s1.mu - 3.0) < 1e-12);
  assert.ok(Math.abs(s1.sd - Math.SQRT2) < 1e-12);
  arr[5] = -9999;
  const s2 = laggedMeanStd(arr, 5, 5, 4);
  assert.deepEqual(s2, s1);
  // Fewer than minValid returns null
  assert.equal(laggedMeanStd([1, NaN, NaN, 2, 3], 4, 4, 4), null);
  // Zero variance returns null
  assert.equal(laggedMeanStd([2, 2, 2, 2, 2], 4, 4, 4), null);
});

test('2. normalizeOkxFlowCausal sorts reverse-chronological rows & maps UTC+8 / 08:00Z anomaly causally', () => {
  const tDec26_16Z = Date.parse('2026-12-26T16:00:00.000Z');
  const tDec25_16Z = Date.parse('2026-12-25T16:00:00.000Z');
  const tMar04_08Z = Date.parse('2026-03-04T08:00:00.000Z');
  // Reverse-chronological newest-first input like actual OKX files!
  const raw = [
    [tDec26_16Z, 70, 30], // closes Dec 27 16:00Z -> avail Dec 28 00:00Z, imb = (30-70)/100 = -0.4
    [tDec25_16Z, 25, 75], // closes Dec 26 16:00Z -> avail Dec 27 00:00Z, imb = +0.5
    [tMar04_08Z, 40, 60], // odd 08:00Z: closes Mar 05 08:00Z -> avail Mar 06 00:00Z, imb = +0.2
    [CUTOFF_MS, 50, 50],  // post-cutoff excluded!
  ];
  const m = normalizeOkxFlowCausal(raw);
  const keys = [...m.keys()];
  assert.ok(keys[0] < keys[1] && keys[1] < keys[2], 'must be sorted ascending');
  assert.equal(m.get(Date.parse('2026-03-06T00:00:00.000Z')), 0.2);
  assert.equal(m.get(Date.parse('2026-12-27T00:00:00.000Z')), 0.5);
  assert.equal(m.get(Date.parse('2026-12-28T00:00:00.000Z')), -0.4);
  // Zero leakage: Dec 26 16:00Z row must NOT appear on Dec 27 00:00Z or Dec 26 00:00Z
  assert.equal(m.has(Date.parse('2026-12-26T00:00:00.000Z')), false);
  assert.equal(m.has(Date.parse('2026-03-05T00:00:00.000Z')), false);
  assert.equal(m.size, 3);
});

test('3. normalizeUtcFlowCausal maps GATE & BSPOT dimensionless imbalance to next UTC day', () => {
  const d0 = Date.parse('2026-06-01T00:00:00.000Z');
  const g = normalizeUtcFlowCausal([[d0, 80, 20]], 'GATE'); // (long=20 - short=80)/100 = -0.6
  assert.equal(g.get(d0 + DAY), -0.6);
  assert.equal(g.has(d0), false);
  const b = normalizeUtcFlowCausal([[d0, 1000, 650]], 'BSPOT'); // (2*650 - 1000)/1000 = +0.3
  assert.equal(b.get(d0 + DAY), 0.3);
  assert.equal(b.has(d0), false);
});

test('4. simulateShortBars: missing entry, interior gap censor, SL-first, gap-open, funding sign & 2x stress', () => {
  const t0 = Date.parse('2026-05-01T00:00:00.000Z');
  // Missing entry
  assert.equal(simulateShortBars({ entryTs: t0, barAt: () => undefined, stepMs: DAY, holdBars: 5 }).status, 'NO_FILL_MISSING_ENTRY');
  // Interior gap censor (bar 2 missing)
  const gapMap = new Map([[t0, [100, 102, 99, 100]], [t0 + DAY, [100, 101, 98, 99]], [t0 + 3 * DAY, [99, 100, 95, 96]]]);
  const gRes = simulateShortBars({ entryTs: t0, barAt: (t) => gapMap.get(t), stepMs: DAY, holdBars: 5 });
  assert.equal(gRes.status, 'CENSORED_GAP');
  assert.equal(gRes.gapAtTs, t0 + 2 * DAY);

  // Exact reconciliation: TIME_EXIT with +0.001 funding (SHORT receives!) and -0.0005 funding (SHORT pays!)
  const okMap = new Map([
    [t0, [100, 104, 98, 99]],
    [t0 + DAY, [99, 100, 94, 95]],
  ]);
  const fList = parseFunding([[t0, 0.09], [t0 + 8 * HOUR, 0.001], [t0 + 16 * HOUR, -0.0005]]); // t0 excluded (<= entryTs)
  const ok = simulateShortBars({ entryTs: t0, barAt: (t) => okMap.get(t), stepMs: DAY, holdBars: 2, slFrac: 0.15, fundingList: fList, feeRtPct: 0.40, slOvershootPct: 2.0 });
  assert.equal(ok.status, 'EXECUTED');
  assert.equal(ok.exitReason, 'TIME_EXIT');
  assert.ok(Math.abs(ok.priceOnlyPct - 5.0) < 1e-9);
  assert.ok(Math.abs(ok.fundingPct - 0.05) < 1e-9); // (0.001 - 0.0005) * (100/100) * 100 = +0.05%
  assert.ok(Math.abs(ok.netPct - (5.0 + 0.05 - 0.40)) < 1e-9);
  assert.equal(ok.settleCount, 2);
  assert.equal(ok.fundingVerified, true);

  // Adverse gap-open above SL + overshoot + 2x stress
  const slMap = new Map([[t0, [100, 105, 99, 102]], [t0 + DAY, [120, 125, 118, 122]]]);
  const slBase = simulateShortBars({ entryTs: t0, barAt: (t) => slMap.get(t), stepMs: DAY, holdBars: 3, slFrac: 0.15, fundingList: [], feeRtPct: 0.40, slOvershootPct: 2.0 });
  const sl2x = simulateShortBars({ entryTs: t0, barAt: (t) => slMap.get(t), stepMs: DAY, holdBars: 3, slFrac: 0.15, fundingList: [], feeRtPct: 0.80, slOvershootPct: 4.0 });
  assert.equal(slBase.exitReason, 'HARD_SL');
  assert.ok(Math.abs(slBase.priceOnlyPct - (-22.4)) < 1e-9); // fillBase=120 * 1.02 = 122.4 -> -22.4%
  assert.ok(Math.abs(sl2x.priceOnlyPct - (-24.8)) < 1e-9);   // fillBase=120 * 1.04 = 124.8 -> -24.8%
  assert.ok(sl2x.netPct < slBase.netPct);
});

test('5. simulatePortfolioR5 permanent unreset 15% MTM kill, exBest5Pct, exTop10CoinsEq', () => {
  const t0 = Date.parse('2026-05-01T00:00:00.000Z');
  const makeTrade = (sym, entryTs, netPct, worstMark) => ({
    status: 'EXECUTED', sym, entryTs, exitTs: entryTs + HOUR,
    netPct, markStepMs: HOUR, mtmMarks: new Float32Array([netPct, worstMark]),
  });
  // 20 concurrent positions each -16% worst mark -> >15% MTM kill triggered permanently; later +50% win skipped!
  const trades = [];
  for (let i = 0; i < 20; i++) trades.push(makeTrade(`C${i}`, t0, -16, -16));
  trades.push(makeTrade('LATER_WIN', t0 + 2 * HOUR, 50, 0));
  const p = simulatePortfolioR5(trades, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15.0 });
  assert.equal(p.kill15, true);
  assert.equal(p.executed, 20, 'LATER_WIN must NOT execute after permanent kill');
  assert.ok(p.finalEq < 850);

  // exBest5Pct drops ceil(0.05 * n)
  const many = Array.from({ length: 20 }, (_, i) => makeTrade(`M${i}`, t0 + i * 2 * HOUR, i === 19 ? 100 : -1, -1));
  const e5 = exBest5Pct(many);
  assert.equal(e5.dropped, 1);
  assert.equal(e5.remaining, 19);
  assert.equal(e5.avgNetPct, -1);

  // exTop10CoinsEq removes top 10 winning coins by realized PnL
  const mixed = [
    ...Array.from({ length: 10 }, (_, i) => makeTrade(`W${i}`, t0 + i * 2 * HOUR, 20, -1)),
    makeTrade('L1', t0 + 30 * HOUR, -10, -10),
  ];
  const ex10 = exTop10CoinsEq(mixed, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15.0 });
  assert.equal(ex10, 995); // Only L1 remains: 1000 - 50*0.10 = 995
});

test('6. sl5_run_queued.mjs guard refuses execution WITHOUT --headroom-verified', () => {
  assert.equal(CUMULATIVE_TRIALS_R5, 351);
  const runner = path.join(HERE, 'sl5_run_queued.mjs');
  const res = spawnSync(process.execPath, ['--max-old-space-size=128', runner], { encoding: 'utf8' });
  assert.equal(res.status, 2, `Expected exit code 2, got ${res.status}: ${res.stderr}`);
  assert.match(res.stderr, /REFUSED: Missing required --headroom-verified/);
});

test('7. Protected SHA-256 hashes (9/9) are 100% unchanged', () => {
  const manifest = fs.readFileSync(path.join(HERE, 'protected_hashes_before.txt'), 'utf8').trim().split('\n');
  assert.equal(manifest.length, 9);
  for (const line of manifest) {
    const [expected, relPath] = line.trim().split(/\s+/);
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO_ROOT, relPath))).digest('hex');
    assert.equal(actual, expected, `HASH_MISMATCH: ${relPath}`);
  }
});

console.log(`\nALL ${passed}/${passed} SHORT_LAB_R5 TESTS PASSED.`);
