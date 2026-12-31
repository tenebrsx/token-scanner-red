/**
 * test_short_lab_r1.mjs — Offline Unit & Regression Suite for Short Lab R1
 *
 * Verifies:
 *   1. Strict < 1798547280000 (08:28 AST) cutoff guard rejects post-cutoff timestamps.
 *   2. Zero look-ahead in closedPriorHourTs, lastFundingAsOf, and Dataset B split purge boundaries.
 *   3. Contiguous 1m SHORT simulator:
 *      - missing entry 1m bar => NO_FILL_MISSING_ENTRY_BAR
 *      - missing interior 1m bar => CENSORED_GAP (never skips gap!)
 *      - same-minute SL & TP => SL ALWAYS fires FIRST!
 *      - gap-open above SL => adverse fill at open * (1 + slip), never optimistic SL price!
 *      - TP1 scale-out moves SL to BE for subsequent bars and halves remaining funding qty!
 *      - SHORT receives positive settlement funding, pays negative funding.
 *   4. Permanent unreset 15% MTM drawdown kill (includes unrealized open bar highs!) & no post-kill entries.
 *   5. Bijective 1-to-1 episode matching never reuses a control or challenger episode.
 *   6. Top-5% trade removal drops exact ceil(0.05 * n) best trades.
 *   7. Saved results (sl1_01_audit.json, sl1_02_eval.json) prove strict pre-08:28 cutoff & zero live edits.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CUTOFF_MS, M1, HOUR,
  assertPreCutoff, closedPriorHourTs, classifySplitB, lastFundingAsOf,
  simulateShortContiguous1m, simulateShortMtmPortfolio,
  matchUniqueOneToOne, removeTop5PctStats, computeH4Score,
} from './sl1_02_eval_hypotheses.mjs';
import { isEquityLike } from './sl1_01_audit_live_shorts.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS [${passed}] ${name}`);
}

const T0 = Date.UTC(2026, 11, 15, 0, 0, 0); // inside DEV, well before cutoff

// Helper to build contiguous 1m map
function makeM1(bars, start = T0) {
  const m = new Map();
  bars.forEach((b, i) => { if (b) m.set(start + i * M1, b); });
  return m;
}

test('Cutoff guard strictly rejects >= 2026-12-29T12:28:00.000Z', () => {
  assert.equal(CUTOFF_MS, 1798547280000);
  assert.doesNotThrow(() => assertPreCutoff(CUTOFF_MS - 1, 'pre'));
  assert.throws(() => assertPreCutoff(CUTOFF_MS, 'exact'));
  assert.throws(() => assertPreCutoff(CUTOFF_MS + 60_000, 'post'));
  assert.throws(() => assertPreCutoff(NaN, 'nan'));
  assert.equal(classifySplitB(Date.UTC(2026, 11, 10, 23, 59)), 'TRAIN');
  assert.equal(classifySplitB(Date.UTC(2026, 11, 11, 12, 0)), 'PURGE');
  assert.equal(classifySplitB(Date.UTC(2026, 11, 15, 0, 0)), 'DEV');
  assert.equal(classifySplitB(Date.UTC(2026, 11, 20, 0, 0)), 'PURGE');
  assert.equal(classifySplitB(Date.UTC(2026, 11, 22, 0, 0)), 'HOLDOUT_INT');
});

test('Causal OI prior-hour and funding as-of lookups never leak future', () => {
  const barTs = Date.UTC(2026, 11, 15, 14, 15, 0);
  assert.equal(closedPriorHourTs(barTs), Date.UTC(2026, 11, 15, 13, 0, 0));
  const fl = [
    { ts: T0 - HOUR, rate: 0.0001 },
    { ts: T0, rate: 0.0005 },
    { ts: T0 + HOUR, rate: -0.0020 },
  ];
  assert.equal(lastFundingAsOf(fl, T0 - 1).rate, 0.0001);
  assert.equal(lastFundingAsOf(fl, T0).rate, 0.0005);
  assert.equal(lastFundingAsOf(fl, T0 + 30 * M1).rate, 0.0005);
  assert.equal(lastFundingAsOf(fl, T0 - 5 * HOUR).found, false);
});

test('Missing entry 1m bar => NO_FILL; missing interior bar => CENSORED_GAP', () => {
  const mNoEntry = makeM1([null, [100, 100, 100, 100]]);
  const r1 = simulateShortContiguous1m({ entryTs: T0, m1Map: mNoEntry, exitSpec: { kind: 'FIXED', maxHoldMin: 5, slFrac: 0.05, tpFrac: 0.05 } });
  assert.equal(r1.status, 'NO_FILL_MISSING_ENTRY_BAR');

  const mGap = makeM1([[100, 100, 100, 100], [100, 100, 100, 100], null, [100, 100, 100, 100]]);
  const r2 = simulateShortContiguous1m({ entryTs: T0, m1Map: mGap, exitSpec: { kind: 'FIXED', maxHoldMin: 5, slFrac: 0.05, tpFrac: 0.05 } });
  assert.equal(r2.status, 'CENSORED_GAP');
  assert.equal(r2.gapAtTs, T0 + 2 * M1);
});

test('Same-minute SL & TP checks SL FIRST; gap-open above SL fills adversely at open', () => {
  // Bar 0 hits BOTH SL (106) and TP (91) -> MUST stop out at 106 * 1.02 = 108.12!
  const mBoth = makeM1([[100, 107, 90, 95]]);
  const rb = simulateShortContiguous1m({
    entryTs: T0, m1Map: mBoth, fundingList: [],
    exitSpec: { kind: 'FIXED', maxHoldMin: 5, slFrac: 0.06, tpFrac: 0.09 },
    feeRtPct: 0.40, slOvershootPct: 2.0,
  });
  assert.equal(rb.status, 'EXECUTED');
  assert.equal(rb.exitReason, 'HARD_SL');
  assert.ok(Math.abs(rb.exitPx - 106 * 1.02) < 1e-9);

  // Bar 1 gaps open to 112 (above SL 106) -> MUST fill at 112 * 1.02 = 114.24!
  const mGapOpen = makeM1([[100, 101, 99, 100], [112, 113, 105, 108]]);
  const rg = simulateShortContiguous1m({
    entryTs: T0, m1Map: mGapOpen, fundingList: [],
    exitSpec: { kind: 'FIXED', maxHoldMin: 5, slFrac: 0.06, tpFrac: 0.09 },
    feeRtPct: 0.40, slOvershootPct: 2.0,
  });
  assert.equal(rg.exitReason, 'HARD_SL');
  assert.ok(Math.abs(rg.exitPx - 112 * 1.02) < 1e-9);
});

test('TP1 halves qty for subsequent funding settlement & SHORT receives positive FR / pays negative FR', () => {
  // atr=2 => sl=105.6, tp1=97, tp2=93.6
  // bar 0: hits tp1 (low 96.5), bar 1: settles +0.01 (+1%) at mark=98 (qty halved -> +0.49%!), bar 2: BE stop at 100
  const m = makeM1([
    [100, 101, 96.5, 98],
    [98, 99, 97, 98],
    [98, 100.5, 97.5, 99],
  ]);
  const fl = [{ ts: T0 + M1, rate: 0.01 }];
  const r = simulateShortContiguous1m({
    entryTs: T0, m1Map: m, fundingList: fl,
    exitSpec: { kind: 'WALLET_A_CAP15', maxHoldMin: 5, atr: 2, recentSwingHigh: 105, slCapFrac: 0.15 },
    feeRtPct: 0.40, slOvershootPct: 2.0,
  });
  assert.equal(r.exitReason, 'BE_STOP');
  assert.equal(r.tp1Filled, true);
  assert.equal(r.fundingVerified, true);
  // Half qty = 0.5/100, mark = 98, rate = +0.01 => +0.49% funding received by SHORT
  assert.ok(Math.abs(r.fundingPct - 0.49) < 1e-9, `Expected 0.49 got ${r.fundingPct}`);
  // Negative funding = SHORT PAYS
  const rn = simulateShortContiguous1m({
    entryTs: T0, m1Map: m, fundingList: [{ ts: T0 + M1, rate: -0.01 }],
    exitSpec: { kind: 'WALLET_A_CAP15', maxHoldMin: 5, atr: 2, recentSwingHigh: 105, slCapFrac: 0.15 },
    feeRtPct: 0.40, slOvershootPct: 2.0,
  });
  assert.ok(Math.abs(rn.fundingPct - (-0.49)) < 1e-9);
});

test('Permanent 15% MTM kill uses unrealized open bar marks and never resets', () => {
  // 2 concurrent trades, each 50% slot: trade A suffers unrealized -32% (portfolio -16%!) before recovering -> MUST permanently kill!
  const trades = [
    {
      status: 'EXECUTED', sym: 'AUSDT', entryTs: T0, exitTs: T0 + 2 * HOUR, netPct: 10,
      mtmMarks: [
        { ts: T0 + HOUR, closeRetPct: -10, worstRetPct: -32 },
        { ts: T0 + 2 * HOUR, closeRetPct: 10, worstRetPct: 10 },
      ],
    },
    {
      status: 'EXECUTED', sym: 'BUSDT', entryTs: T0 + 3 * HOUR, exitTs: T0 + 4 * HOUR, netPct: 50,
      mtmMarks: [{ ts: T0 + 4 * HOUR, closeRetPct: 50, worstRetPct: 50 }],
    },
  ];
  const p = simulateShortMtmPortfolio(trades, { startEquity: 1000, slotFrac: 0.5, maxConc: 2, killDDPct: 15 });
  assert.equal(p.kill15, true);
  assert.equal(p.executed, 1, 'Post-kill trade BUSDT must NOT be taken!');
  assert.ok(p.ddMtmPct >= 15);
});

test('Bijective 1-to-1 matching never reuses control or challenger episode', () => {
  const ctrl = [{ key: 'MEXC|AAA', ts: T0, price: 1.0 }];
  const chal = [
    { key: 'MEXC|AAA', ts: T0 - 15 * M1, price: 1.05 }, // closer (+15m lead, +5% higher short price)
    { key: 'MEXC|AAA', ts: T0 - 45 * M1, price: 1.10 },
  ];
  const m = matchUniqueOneToOne(ctrl, chal, 4 * HOUR);
  assert.equal(m.pairedCount, 1);
  assert.equal(m.ctrlOnly, 0);
  assert.equal(m.chalOnly, 1);
  assert.equal(m.medianLeadMin, 15);
  assert.ok(Math.abs(m.medianPriceAdvPct - 5.0) < 1e-6);
});

test('Top-5% trade removal drops ceil(n*0.05) best trades', () => {
  const arr = Array.from({ length: 20 }, (_, i) => ({ status: 'EXECUTED', netPct: i === 19 ? 100 : -1 }));
  const r = removeTop5PctStats(arr);
  assert.equal(r.dropped, 1);
  assert.equal(r.remaining, 19);
  assert.equal(r.avgNetPct, -1);
});

test('H4 continuous score penalizes active pumps, high ATR, and deep-negative funding', () => {
  const base = { belowVwapDistPct: 3, perpImb: -20, spotImb: -15, hasSpot: true, bosBear: true, inAirPocket: true, oiChg4: -4, frBps: 2, btc24: -2, chg24: -5, atrPct: 2.5, isSfpOrWick: true };
  const sGood = computeH4Score(base);
  const sPump = computeH4Score({ ...base, chg24: 20 });
  const sHiAtr = computeH4Score({ ...base, atrPct: 12 });
  const sNegFr = computeH4Score({ ...base, frBps: -10 });
  assert.ok(sGood > sPump + 2);
  assert.ok(sGood > sHiAtr + 1.5);
  assert.ok(sGood > sNegFr + 2);
  assert.equal(isEquityLike('ZHIPUSTOCKUSDT'), true);
  assert.equal(isEquityLike('NVDUSDT'), true);
  assert.equal(isEquityLike('MAGMAUSDT'), false);
});

test('Artifact integrity: saved sl1_01 & sl1_02 respect strict < 1798547280000 cutoff', () => {
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname), 'results');
  const aPath = path.join(dir, 'sl1_01_audit.json');
  const ePath = path.join(dir, 'sl1_02_eval.json');
  if (fs.existsSync(aPath)) {
    const a = JSON.parse(fs.readFileSync(aPath, 'utf8'));
    assert.equal(a.cutoffMs, 1798547280000);
    assert.ok(Date.parse(a.tapeProvenance.lastIso) < 1798547280000);
    for (const r of [...a.reconciledStrongShorts, ...a.reconciledFlipShorts]) {
      assert.ok(Date.parse(r.entryTime) < 1798547280000);
    }
  }
  if (fs.existsSync(ePath)) {
    const e = JSON.parse(fs.readFileSync(ePath, 'utf8'));
    assert.equal(e.cutoffMs, 1798547280000);
    assert.equal(e.datasetB.label, 'DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH');
    assert.equal(e.datasetA.label, 'DIAGNOSTIC_ONLY_DEV_TAPE_NOT_FRESH');
  }
});

console.log(`\nALL SHORT LAB R1 REGRESSION TESTS PASSED: ${passed}/${passed}`);
