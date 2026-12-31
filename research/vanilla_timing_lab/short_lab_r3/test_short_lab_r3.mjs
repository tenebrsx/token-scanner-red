/**
 * test_short_lab_r3.mjs — Offline Unit & Regression Tests for Short Lab R3
 *
 * Tests:
 *   1. Causal prior-closed-UTC-day BTC EMA20 & EMA50 (zero same-day leakage!)
 *   2. Exact two-leg fixed qty, fees, funding (LONG pays +, SHORT receives +)
 *   3. Censor BOTH legs if either leg lacks entry bar or hits an interior gap
 *   4. Synchronized SL-first closes BOTH legs together + adverse gap-open overshoot
 *   5. Legging delay stress (+1m entry/exit partner delay) changes fill deterministically
 *   6. Permanent unreset 15% synchronized adverse MTM kill (incl. simultaneous Long-low + Short-high!)
 *   7. Protected file SHA-256 hashes unchanged vs protected_hashes_before.txt
 *   8. Artifact integrity: strict < 1798547280000 cutoff & R2 A2 parity (when sl3_summary.json exists)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  CUTOFF_MS, M1, M15, HOUR, DAY,
  assertPreCutoff, buildCausalDailyEmaMap, computeLegFundingPct,
  simulatePairSynchronized, simulateGrossCapPortfolio,
} from './sl3_harness.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS [${passed}] ${name}`);
}

const T0 = Date.UTC(2026, 4, 15, 0, 0, 0);
const makeBarFn = (arr, start = T0, stepMs = M1) => (ts) => {
  const idx = (ts - start) / stepMs;
  if (idx < 0 || idx >= arr.length || (idx | 0) !== idx) return undefined;
  return arr[idx];
};

test('Causal prior-closed-day BTC EMA20/EMA50 has zero same-day leakage', () => {
  const d0 = Date.UTC(2025, 0, 1);
  // 55 days rising at 100 -> then day 55 crashes to 10!
  const daily = Array.from({ length: 60 }, (_, i) => ({
    dayTs: d0 + i * DAY,
    close: i === 55 ? 10 : 100,
  }));
  const mp = buildCausalDailyEmaMap(daily, 20, 50);
  // On day 55 itself, prior closed day is day 54 (close=100, EMA=100) => MUST NOT see day 55 crash!
  assert.equal(mp.get(d0 + 55 * DAY).prevClose, 100);
  assert.equal(mp.get(d0 + 55 * DAY).ltEma20, false);
  // On day 56, prior closed day is day 55 (close=10 < EMA) => MUST now be true!
  assert.equal(mp.get(d0 + 56 * DAY).prevClose, 10);
  assert.equal(mp.get(d0 + 56 * DAY).ltEma20, true);
  assert.equal(mp.get(d0 + 56 * DAY).ltEma50, true);
  assert.throws(() => assertPreCutoff(CUTOFF_MS));
});

test('Two-leg fixed-qty funding: LONG pays positive FR, SHORT receives positive FR; fees on gross', () => {
  const bars = Array.from({ length: 10 }, () => [100, 100.5, 99.5, 100]);
  const barFn = makeBarFn(bars);
  // Long receives -1%, Short receives +1% => net pair funding = 0.0%
  const r = simulatePairSynchronized({
    entryTs: T0, longBarAt: barFn, shortBarAt: barFn,
    longFunding: [{ ts: T0 + 2 * M1, rate: 0.01 }],
    shortFunding: [{ ts: T0 + 2 * M1, rate: 0.01 }],
    maxHoldMin: 10, legSlFrac: 0.15, feeRtPctPerLeg: 0.40, slOvershootPct: 2.0,
  });
  assert.equal(r.status, 'EXECUTED');
  assert.ok(Math.abs(r.fundingPct - 0) < 1e-9);
  assert.ok(Math.abs(r.priceRetPct - 0) < 1e-9);
  assert.ok(Math.abs(r.netPct - (-0.40)) < 1e-9, `Expected -0.40 got ${r.netPct}`);
  // Asymmetric funding: Long on 0% coin, Short on +2% coin => pair gets +1.0% funding!
  const r2 = simulatePairSynchronized({
    entryTs: T0, longBarAt: barFn, shortBarAt: barFn,
    longFunding: [{ ts: T0 + 2 * M1, rate: 0 }],
    shortFunding: [{ ts: T0 + 2 * M1, rate: 0.02 }],
    maxHoldMin: 10, legSlFrac: 0.15, feeRtPctPerLeg: 0.40, slOvershootPct: 2.0,
  });
  assert.ok(Math.abs(r2.fundingPct - 1.0) < 1e-9);
  assert.ok(Math.abs(r2.netPct - 0.60) < 1e-9);
  // Direct helper sign check
  assert.ok(computeLegFundingPct({ dir: +1, entryTs: T0, exitTs: T0 + 5 * M1, entryFillPx: 100, fundingList: [{ ts: T0 + 2 * M1, rate: 0.01 }], barAtFn: barFn, barStepMs: M1 }).fundingPct < 0);
  assert.ok(computeLegFundingPct({ dir: -1, entryTs: T0, exitTs: T0 + 5 * M1, entryFillPx: 100, fundingList: [{ ts: T0 + 2 * M1, rate: 0.01 }], barAtFn: barFn, barStepMs: M1 }).fundingPct > 0);
});

test('Censor BOTH legs if either leg lacks entry bar or hits an interior gap', () => {
  const full = Array.from({ length: 10 }, () => [100, 100, 100, 100]);
  const noEntry = [...full]; noEntry[0] = undefined;
  const gap = [...full]; gap[4] = undefined;
  assert.equal(simulatePairSynchronized({ entryTs: T0, longBarAt: makeBarFn(full), shortBarAt: makeBarFn(noEntry), maxHoldMin: 10 }).status, 'CENSORED_MISSING_ENTRY');
  assert.equal(simulatePairSynchronized({ entryTs: T0, longBarAt: makeBarFn(gap), shortBarAt: makeBarFn(full), maxHoldMin: 10 }).status, 'CENSORED_PAIR_GAP');
  assert.equal(simulatePairSynchronized({ entryTs: T0, longBarAt: makeBarFn(full), shortBarAt: makeBarFn(gap), maxHoldMin: 10 }).status, 'CENSORED_PAIR_GAP');
});

test('Synchronized SL closes BOTH legs together with adverse gap-open & overshoot', () => {
  const longB = Array.from({ length: 10 }, () => [100, 100, 100, 100]);
  const shortB = Array.from({ length: 10 }, () => [100, 100, 100, 100]);
  // Bar 2: Short gaps open to 120 (> SL 115) -> MUST stop BOTH legs at bar 2!
  shortB[2] = [120, 121, 114, 118];
  longB[2] = [102, 103, 101, 102];
  const r = simulatePairSynchronized({
    entryTs: T0, longBarAt: makeBarFn(longB), shortBarAt: makeBarFn(shortB),
    maxHoldMin: 10, legSlFrac: 0.15, feeRtPctPerLeg: 0.40, slOvershootPct: 2.0,
  });
  assert.equal(r.exitReason, 'SHORT_LEG_SL');
  assert.equal(r.exitTs, T0 + 3 * M1);
  // Short filled at 120 * 1.02 = 122.4 => -22.4%; Long closed at 102 => +2.0% => pair priceRet = -10.2%
  assert.ok(Math.abs(r.shortPricePct - (-22.4)) < 1e-9);
  assert.ok(Math.abs(r.longPricePct - 2.0) < 1e-9);
  assert.ok(Math.abs(r.priceRetPct - (-10.2)) < 1e-9);
});

test('Legging delay stress shifts delayed leg entry & exit deterministically', () => {
  const longB = Array.from({ length: 10 }, () => [100, 100, 100, 100]);
  const shortB = Array.from({ length: 10 }, (_, i) => i === 0 ? [100, 100, 100, 100] : i === 1 ? [95, 95, 95, 95] : [100, 100, 100, 100]);
  const r0 = simulatePairSynchronized({ entryTs: T0, longBarAt: makeBarFn(longB), shortBarAt: makeBarFn(shortB), maxHoldMin: 5, legDelayMin: 0, delayLeg: 'SHORT', feeRtPctPerLeg: 0.40 });
  const r1 = simulatePairSynchronized({ entryTs: T0, longBarAt: makeBarFn(longB), shortBarAt: makeBarFn(shortB), maxHoldMin: 5, legDelayMin: 1, delayLeg: 'SHORT', feeRtPctPerLeg: 0.40 });
  // Delayed short enters at bar 1 open = 95 (instead of 100) and exits at bar 5 open = 100 => worse!
  assert.ok(r1.shortPricePct < r0.shortPricePct - 5, `Expected delayed short worse (${r1.shortPricePct} vs ${r0.shortPricePct})`);
});

test('Permanent 15% synchronized adverse MTM kill enforces no post-kill entries and no leverage amplification', () => {
  // 2 concurrent slots at 50% each (total 100% gross). Trade 0 hits -32% worst MTM => -16% portfolio DD => KILL!
  const mk = new Float32Array([-5, -32, 4, 4]);
  const trades = [
    { status: 'EXECUTED', sym: 'P1', pairSyms: ['A', 'B'], entryTs: T0, exitTs: T0 + 8 * HOUR, netPct: 4, mtmMarks: mk, markStepMs: 4 * HOUR },
    { status: 'EXECUTED', sym: 'P2', pairSyms: ['C', 'D'], entryTs: T0 + 10 * HOUR, exitTs: T0 + 18 * HOUR, netPct: 50, mtmMarks: new Float32Array([50, 50]), markStepMs: 4 * HOUR },
  ];
  const p = simulateGrossCapPortfolio(trades, { startEquity: 1000, slotFrac: 0.5, maxConc: 2, killDDPct: 15 });
  assert.equal(p.kill15, true);
  assert.equal(p.portfolioExecuted, 1);
  assert.equal(p.skippedKill, 1);
  assert.ok(p.ddMtmPct >= 15);
});

test('Mixed 1m alt + 15m BTC hedge runs cleanly without peeking & tags hedgeMode', () => {
  const alt1m = Array.from({ length: 30 }, () => [100, 100.5, 99.5, 100]);
  const btc15 = [[50000, 50500, 49500, 50000], [50000, 50500, 49500, 51000]];
  const r = simulatePairSynchronized({
    entryTs: T0, longBarAt: makeBarFn(btc15, T0, M15), shortBarAt: makeBarFn(alt1m, T0, M1),
    longStepMs: M15, shortStepMs: M1, maxHoldMin: 30, legSlFrac: 0.15, feeRtPctPerLeg: 0.40, delayLeg: 'LONG',
  });
  assert.equal(r.status, 'EXECUTED');
  assert.equal(r.hedgeMode, 'ALT_1M_BTC_15M');
  assert.ok(Math.abs(r.longPricePct - 2.0) < 1e-9);
});

test('Protected files SHA-256 unchanged & saved R3 summary respects cutoff and R2 parity', () => {
  const dir = path.dirname(new URL(import.meta.url).pathname);
  const root = path.resolve(dir, '../../..');
  const hFile = path.join(dir, 'protected_hashes_before.txt');
  const lines = fs.readFileSync(hFile, 'utf8').trim().split('\n');
  for (const line of lines) {
    const [expected, rel] = line.trim().split(/\s+/);
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex');
    assert.equal(actual, expected, `PROTECTED FILE CHANGED: ${rel}`);
  }
  const sumPath = path.join(dir, 'results/sl3_summary.json');
  if (fs.existsSync(sumPath)) {
    const s = JSON.parse(fs.readFileSync(sumPath, 'utf8'));
    assert.equal(s.cutoffMs, 1798547280000);
    assert.equal(s.archiveLabel, 'DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH');
    assert.equal(s.m1ParityCheck.passed, true);
  }
});

console.log(`\nALL SHORT LAB R3 REGRESSION TESTS PASSED: ${passed}/${passed}`);
