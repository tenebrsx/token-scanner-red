/**
 * test_short_lab_r6b.mjs — Bounded tiny fixture suite (<=64MB heap / <=128MB RSS).
 * Zero heavy scans, zero network calls, zero edits outside short_lab_r6b_accounting/.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {
  M1, HOUR,
  linearFundingCashUsd, explicitFeeUsd, mergeFundingFailClosed,
  verifyAndCalcFundingLinear, simulateShortParity1m, fundingClockDecisionV2,
} from './lib_r6b_parity.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const R6B = path.join(ROOT, 'research/vanilla_timing_lab/short_lab_r6b_accounting');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS ${passed}: ${name}`); }

test('Linear perp fixed-quantity funding cashflow diverges from entry notional both ways', () => {
  // SHORT qty=1, entry=100, rate=-1%
  assert.ok(Math.abs(linearFundingCashUsd({ side: 'SHORT', qty: 1, rate: -0.01, settlementMark: 80 }) - (-0.80)) < 1e-12); // R6 legacy -$1.00 overstated cost by $0.20
  assert.ok(Math.abs(linearFundingCashUsd({ side: 'SHORT', qty: 1, rate: -0.01, settlementMark: 120 }) - (-1.20)) < 1e-12); // R6 legacy -$1.00 understated cost by $0.20
  assert.ok(Math.abs(linearFundingCashUsd({ side: 'SHORT', qty: 1, rate: 0.01, settlementMark: 120 }) - 1.20) < 1e-12);
  assert.ok(Math.abs(linearFundingCashUsd({ side: 'LONG', qty: 1, rate: 0.01, settlementMark: 120 }) - (-1.20)) < 1e-12);
  assert.equal(linearFundingCashUsd({ side: 'SHORT', qty: 1, rate: -0.01, settlementMark: null }), null);
});

test('Explicit entry & exit fee bases differ from entry-notional RT fee on wins and stops', () => {
  const qty = 50 / 100; // 0.5
  const tpFee = explicitFeeUsd({ qty, entryPx: 100, exitPx: 84, entryFeeRate: 0.002, exitFeeRate: 0.002 });
  assert.ok(Math.abs(tpFee.totalFeeUsd - 0.184) < 1e-12); // vs legacy $0.200 (-$0.016)
  const slFee = explicitFeeUsd({ qty, entryPx: 100, exitPx: 117.3, entryFeeRate: 0.002, exitFeeRate: 0.002 });
  assert.ok(Math.abs(slFee.totalFeeUsd - 0.2173) < 1e-12); // vs legacy $0.200 (+$0.0173)
});

test('Fail-closed funding merge dedupes ms jitter, preserves markPrice, blocks conflicts > 1e-8', () => {
  const t0 = Date.UTC(2026, 8, 1, 8, 0, 0);
  const mOk = mergeFundingFailClosed([
    [[t0, 0.0001]],
    [{ time: t0 + 12, rate: 0.0001, markPrice: 2471.5 }],
  ]);
  assert.equal(mOk.conflicts, 0);
  assert.equal(mOk.rowsWithExactMark, 1);
  assert.equal(mOk.list[0].markPrice, 2471.5);
  const mBad = mergeFundingFailClosed([[[t0, 0.0001]], [[t0 + 5, 0.0005]]]);
  assert.equal(mBad.conflicts, 1);
  assert.equal(mBad.list[0].conflicted, true);
  const v = verifyAndCalcFundingLinear(mBad.list, { side: 'SHORT', qty: 1, entryPx: 100, entryTs: t0 - HOUR, exitTs: t0 + HOUR, markMode: 'MARK_1M_OPEN_DIAG_PROXY', mark1mOpenGet: () => 100 });
  assert.equal(v.verified, false);
  assert.equal(v.reason, 'FUNDING_CONFLICT_AT_SETTLEMENT');
});

test('Intrabar SL during 07:59 excludes 08:00 settlement; SL_GAP at 08:00 logs tie & alt bound', () => {
  const tEntry = Date.UTC(2026, 8, 1, 7, 58, 0);
  const tSettle = Date.UTC(2026, 8, 1, 8, 0, 0);
  const fl = [
    { ts: Date.UTC(2026, 8, 1, 0, 0, 0), rate: 0.001, markPrice: null, conflicted: false },
    { ts: tSettle, rate: -0.01, markPrice: null, conflicted: false },
    { ts: Date.UTC(2026, 8, 1, 16, 0, 0), rate: 0.001, markPrice: null, conflicted: false },
  ];
  // Intrabar SL in 07:59:00..07:59:59 => exitTs = 08:00:00, MUST exclude tSettle!
  const barsSl = new Map([
    [tEntry, [100, 101, 99, 100]],
    [tEntry + M1, [100, 120, 99, 118]], // 07:59 hits +15% SL (115) strictly before 08:00!
  ]);
  const rSl = simulateShortParity1m(tEntry, (ts) => barsSl.get(ts), fl, {
    notionalUsd: 50, maxHoldMin: 5, slFrac: 0.15, markMode: 'MARK_1M_OPEN_DIAG_PROXY', mark1mOpenGet: () => 118,
  });
  assert.equal(rSl.status, 'EXECUTED');
  assert.equal(rSl.exitReason, 'SL');
  assert.equal(rSl.nSettle, 0); // fixes frozen R6 <= exitTs charge!
  assert.equal(rSl.exitBoundaryTie, true);
  assert.ok(rSl.altTieFundUsd < 0); // alt sensitivity captures what legacy <= would charge

  // Gap-up SL_GAP right at 08:00:00 open logs tie AND alt bound
  const barsGap = new Map([
    [tEntry, [100, 101, 99, 100]],
    [tEntry + M1, [100, 101, 99, 100]],
    [tSettle, [120, 121, 119, 120]],
  ]);
  const rGap = simulateShortParity1m(tEntry, (ts) => barsGap.get(ts), fl, {
    notionalUsd: 50, maxHoldMin: 5, slFrac: 0.15, markMode: 'MARK_1M_OPEN_DIAG_PROXY', mark1mOpenGet: () => 120,
  });
  assert.equal(rGap.exitReason, 'SL_GAP');
  assert.equal(rGap.exitBoundaryTie, true);
  assert.equal(rGap.nSettle, 0);
  assert.ok(Math.abs(rGap.altTieFundUsd - (-0.60)) < 1e-12); // qty=0.5 * 120 * -0.01 = -$0.60!
});

test('Causal cadence gap detector catches missed 4h / 2h / 1h settlements even when dt <= 10h', () => {
  const base = Date.UTC(2026, 8, 1, 0, 0, 0);
  // 1h cadence missing 2 settlements (dt=3h <= 10h, non-standard!)
  const fl1hGap = [
    { ts: base, rate: 0, markPrice: null, conflicted: false },
    { ts: base + HOUR, rate: 0, markPrice: null, conflicted: false },
    { ts: base + 2 * HOUR, rate: 0, markPrice: null, conflicted: false },
    { ts: base + 5 * HOUR, rate: 0, markPrice: null, conflicted: false }, // 3h jump != standard 2h/4h/8h shift!
  ];
  const g1 = verifyAndCalcFundingLinear(fl1hGap, {
    side: 'SHORT', qty: 1, entryPx: 100, entryTs: base + 2.5 * HOUR, exitTs: base + 5.5 * HOUR,
    markMode: 'MARK_1M_OPEN_DIAG_PROXY', mark1mOpenGet: () => 100,
  });
  assert.equal(g1.verified, false);
  assert.equal(g1.reason, 'FUNDING_CADENCE_GAP');

  // 4h cadence cleanly shifting to 8h at 16:00Z => allowed & logged as cadenceShiftEvents=1
  const flShift = [
    { ts: base, rate: 0, markPrice: null, conflicted: false },
    { ts: base + 4 * HOUR, rate: 0, markPrice: null, conflicted: false },
    { ts: base + 8 * HOUR, rate: 0, markPrice: null, conflicted: false },
    { ts: base + 16 * HOUR, rate: 0, markPrice: null, conflicted: false },
  ];
  const g2 = verifyAndCalcFundingLinear(flShift, {
    side: 'SHORT', qty: 1, entryPx: 100, entryTs: base + 9 * HOUR, exitTs: base + 17 * HOUR,
    markMode: 'MARK_1M_OPEN_DIAG_PROXY', mark1mOpenGet: () => 100,
  });
  assert.equal(g2.verified, true);
  assert.equal(g2.cadenceShiftEvents, 1);
});

test('As-of H3 test candidate pool retains future-censored candidates that legacy pre-filter dropped', () => {
  const cands = [
    { id: 'A', score: 0.9, asOfValid: true, futureStatus: 'BLOCKED_UNVERIFIED_FUNDING' },
    { id: 'B', score: 0.5, asOfValid: true, futureStatus: 'EXECUTED' },
    { id: 'C', score: 0.1, asOfValid: true, futureStatus: 'EXECUTED' },
  ];
  const asOfTop1 = cands.filter((c) => c.asOfValid).sort((a, b) => b.score - a.score).slice(0, 1);
  const legacyTop1 = cands.filter((c) => c.asOfValid && c.futureStatus === 'EXECUTED').sort((a, b) => b.score - a.score).slice(0, 1);
  assert.equal(asOfTop1[0].id, 'A'); // censored outcome logged transparently post-selection!
  assert.equal(legacyTop1[0].id, 'B'); // demonstrates why pre-filtering changes test-time selection set
});

test('Independent Sept 1 ETH/AXS check: EXACT_SETTLEMENT_MARK blocks; MARK_1M_OPEN_DIAG_PROXY matches Dot sample', () => {
  const dot = JSON.parse(fs.readFileSync(path.join(ROOT, 'research/vanilla_timing_lab/dot_funding_clock_lab/ACCOUNTING_SAMPLE.json'), 'utf8'));
  const tStart = Date.UTC(2026, 8, 1, 0, 0, 0), tEnd = Date.UTC(2026, 8, 2, 0, 0, 0);
  for (const sym of ['ETHUSDT', 'AXSUSDT']) {
    const d1 = JSON.parse(fs.readFileSync(path.join(CACHE, 'hires_s3', sym, '2026-09-01.json'), 'utf8'));
    const d2 = JSON.parse(fs.readFileSync(path.join(CACHE, 'hires_s3', sym, '2026-09-02.json'), 'utf8'));
    const fn = JSON.parse(fs.readFileSync(path.join(CACHE, 'mega_7y/funding', `${sym}.json`), 'utf8'));
    const merged = mergeFundingFailClosed([fn]);
    assert.equal(merged.rowsWithExactMark, 0);
    const entry = d1.klines1m.find((r) => r[0] === tStart)[1];
    const qty = 50 / entry;
    const mkMap = new Map([...d1.mark1m, ...d2.mark1m].map((r) => [r[0], r[1]]));
    const blocked = verifyAndCalcFundingLinear(merged.list, { side: 'SHORT', qty, entryPx: entry, entryTs: tStart, exitTs: tEnd, includeExitBoundary: true, markMode: 'EXACT_SETTLEMENT_MARK' });
    assert.equal(blocked.verified, false);
    assert.equal(blocked.reason, 'MISSING_EXACT_SETTLEMENT_MARK');
    const proxy = verifyAndCalcFundingLinear(merged.list, { side: 'SHORT', qty, entryPx: entry, entryTs: tStart, exitTs: tEnd, includeExitBoundary: true, markMode: 'MARK_1M_OPEN_DIAG_PROXY', mark1mOpenGet: (ts) => mkMap.get(ts) ?? null });
    assert.equal(proxy.verified, true);
    const dotCase = dot.cases.find((c) => c.symbol === sym);
    assert.ok(Math.abs(proxy.cashUsd - dotCase.markScaledFundingUsdApprox) < 1e-12);
    assert.ok(Math.abs(proxy.legacyUsd - dotCase.legacyFundingUsd) < 1e-12);
  }
});

test('fundingClockDecisionV2 enforces live provenance, NTP skew, depth, units, past settlement, no-reentry', () => {
  const t = Date.UTC(2026, 11, 30, 7, 50, 0);
  const base = {
    side: 'SHORT', episodeId: 'EP1', alreadyExitedEpisode: false,
    nowMs: t, nextFundingMs: t + 600_000, announcedAtMs: t - 5000, receivedAtMs: t - 2000,
    forecastAtMs: t - 2000, quoteAtMs: t - 1000, ntpOffsetMs: 40,
    markSourceMode: 'EXACT_LIVE_MARK_AND_QUOTES',
    qty: 1, exitAsk: 100, topAskSizeQty: 5, feeRateNow: 0.002, feeRateHold: 0.002,
    estimatedExitAskUpper: 99.8, fundingRateLower: -0.01, settlementMarkUpper: 101, settlementMarkLower: 99,
    immediateSlipUpperUsd: 0.03, expectedHoldSlipUpperUsd: 0.03,
  };
  assert.equal(fundingClockDecisionV2(base).decision, 'EXIT_PRE_SETTLEMENT');
  assert.equal(fundingClockDecisionV2({ ...base, estimatedExitAskUpper: 97 }).decision, 'HOLD');
  assert.equal(fundingClockDecisionV2({ ...base, alreadyExitedEpisode: true }).decision, 'NO_REENTRY');
  assert.equal(fundingClockDecisionV2({ ...base, markSourceMode: 'MARK_1M_OPEN_DIAG_PROXY' }).reason, 'MISSING_EXACT_LIVE_PROVENANCE');
  assert.equal(fundingClockDecisionV2({ ...base, ntpOffsetMs: 300 }).reason, 'CLOCK_SKEW_UNVERIFIED');
  assert.equal(fundingClockDecisionV2({ ...base, topAskSizeQty: 0.5 }).reason, 'INSUFFICIENT_BBO_DEPTH');
  assert.equal(fundingClockDecisionV2({ ...base, fundingRateLower: -0.5 }).reason, 'SUSPECT_RATE_UNITS');
  assert.equal(fundingClockDecisionV2({ ...base, nextFundingMs: t - 1000 }).reason, 'SETTLEMENT_ALREADY_PASSED');
  assert.equal(fundingClockDecisionV2({ ...base, announcedAtMs: t + 100 }).reason, 'FUTURE_INFORMATION');
});

test('Protected baseline SHA-256 hashes (44/44 incl. Dot lab & frozen R6) unchanged', () => {
  const snap = JSON.parse(fs.readFileSync(path.join(R6B, 'protected_hashes_before.json'), 'utf8'));
  const keys = Object.keys(snap.hashes);
  assert.equal(keys.length, 44);
  for (const rel of keys) {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
    assert.equal(actual, snap.hashes[rel], `HASH MISMATCH: ${rel}`);
  }
});

const mu = process.memoryUsage();
console.log(`\nALL ${passed}/${passed} SHORT LAB R6B TESTS PASSED | rss=${Math.round(mu.rss / 1048576)}MB heap=${Math.round(mu.heapUsed / 1048576)}MB`);
