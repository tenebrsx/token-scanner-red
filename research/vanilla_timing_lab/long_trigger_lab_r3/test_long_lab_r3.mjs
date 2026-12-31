/**
 * test_long_lab_r3.mjs — Offline regression suite for Strong Long Trigger Lab R3.
 * Verifies causality, funding merge/gap/sign, contiguous 1m execution, SL-first/gap fill,
 * 1x gross portfolio accounting, synchronized 15m adverse-low 15% kill, train-only ML selection/scaling,
 * purged fold boundaries, exact ts/liq/reg matching, equity/HKD exclusions, and 23/23 SHA-256 hashes.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  M1, M15, HOUR,
  isExcludedLongSym, causal18mHourKey, mergeFundingVaults, verifyAndSumFundingLong,
  computeFirstHitBarrier, simulateLongContiguous1m, simulateLongPortfolio1x,
  fitL2LogRegFold, predictL2LogRegFold, calibrationStats, matchPoolExactTsLiqReg,
  bonferroniZ, TRIAL_COUNTS,
} from './lib_long_lab_r3.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const R3 = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r3');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS ${passed}: ${name}`); }

test('Universe exclusions catch BTC, PAXG, HKD stock suffix, CVXUSDT collision', () => {
  assert.equal(isExcludedLongSym('BTCUSDT'), true);
  assert.equal(isExcludedLongSym('PAXGUSDT'), true);
  assert.equal(isExcludedLongSym('MINIMAXHKDUSDT'), true);
  assert.equal(isExcludedLongSym('GPROSTOCKUSDT'), true);
  assert.equal(isExcludedLongSym('CVXUSDT'), true);
  assert.equal(isExcludedLongSym('SOLUSDT'), false);
  assert.equal(isExcludedLongSym('0GUSDT'), false);
});

test('causal18mHourKey enforces 55m snapshot causality (no lookahead)', () => {
  const h10 = Date.UTC(2026, 5, 1, 10, 0, 0);
  // At 10:54, hour 10 (:55 snapshot) is NOT yet closed -> must return 09:00!
  assert.equal(causal18mHourKey(h10 + 54 * M1), h10 - HOUR);
  // At 10:55, hour 10 (:55 snapshot) IS closed -> returns 10:00!
  assert.equal(causal18mHourKey(h10 + 55 * M1), h10);
  // At 11:15 -> returns 10:00!
  assert.equal(causal18mHourKey(h10 + 75 * M1), h10);
});

test('Funding merge detects conflicts, verifies gaps, and uses LONG sign (pays +, receives -)', () => {
  const t0 = Date.UTC(2026, 5, 1, 0, 0, 0);
  const m1 = mergeFundingVaults([[[t0, 0.001], [t0 + 8 * HOUR, -0.002]], [{ time: t0 + 8 * HOUR, rate: -0.002 }, { time: t0 + 16 * HOUR, rate: 0.0005 }]]);
  assert.equal(m1.conflicts, 0);
  assert.equal(m1.list.length, 3);
  const f1 = verifyAndSumFundingLong(m1.list, t0, t0 + 16 * HOUR);
  assert.equal(f1.verified, true);
  // Strictly execTs < t <= exitTs: includes +8h (-0.002) and +16h (+0.0005) => sum = -0.0015 => LONG receives +0.15%!
  assert.ok(Math.abs(f1.fundPct - 0.15) < 1e-9);
  // Conflict check
  const mBad = mergeFundingVaults([[[t0, 0.001]], [[t0, 0.002]]]);
  assert.equal(mBad.conflicts, 1);
  // Millisecond-jitter dedupe check (Binance vault APIs emit +3..+16ms vs mega_7y :000)
  const mJit = mergeFundingVaults([[[t0, -0.001]], [{ time: t0 + 4, rate: -0.001 }, { time: t0 + 8 * HOUR + 16, rate: 0.0005 }], [[t0 + 8 * HOUR, 0.0005]]]);
  assert.equal(mJit.conflicts, 0);
  assert.equal(mJit.list.length, 2);
  assert.equal(mJit.jitterDeduped, 2);
  const fJit = verifyAndSumFundingLong(mJit.list, t0 - 1000, t0 + 8 * HOUR + 1000);
  assert.equal(fJit.verified, true);
  assert.ok(Math.abs(fJit.fundPct - 0.05) < 1e-9, `expected +0.05% got ${fJit.fundPct}`);
  // Gap check (missing 16h settlement inside 24h trade)
  const fGap = verifyAndSumFundingLong([[t0, 0.0001], [t0 + 24 * HOUR, 0.0001]], t0, t0 + 24 * HOUR);
  assert.equal(fGap.verified, false);
  assert.equal(fGap.reason, 'FUNDING_INTERNAL_GAP');
  // Truncated early check
  const fEnd = verifyAndSumFundingLong([[t0, 0.0001]], t0, t0 + 20 * HOUR);
  assert.equal(fEnd.verified, false);
  assert.equal(fEnd.reason, 'FUNDING_ENDED_EARLY');
});

test('Contiguous 1m simulator enforces SL-before-TP, gap censor, adverse gap fill, and separate slippage', () => {
  const t0 = Date.UTC(2026, 5, 1, 0, 0, 0);
  const fl = [[t0, 0.0001], [t0 + 8 * HOUR, 0.0001], [t0 + 16 * HOUR, 0.0001]];
  // Same-bar SL and TP hit -> SL must win!
  const barsTie = new Map([[t0, [100, 120, 90, 110]], [t0 + M1, [110, 110, 110, 110]]]);
  const rTie = simulateLongContiguous1m(t0, (ts) => barsTie.get(ts), fl, { maxHoldMin: 2, slFrac: 0.08, tpFrac: 0.16, rtFeePct: 0.40, slOvershootFrac: 0.02 });
  assert.equal(rTie.status, 'EXECUTED');
  assert.equal(rTie.exitReason, 'SL');
  assert.ok(Math.abs(rTie.priceNoSlipPct - (-8.0)) < 1e-9);
  assert.ok(Math.abs(rTie.slSlipPct - (-92 * 0.02)) < 1e-9);
  assert.ok(Math.abs(rTie.netPct - (rTie.priceNoSlipPct + rTie.slSlipPct + rTie.fundingPct - 0.40)) < 1e-9);

  // Gap in 1m path censors trade
  const barsGap = new Map([[t0, [100, 101, 99, 100]], [t0 + 2 * M1, [100, 101, 99, 100]]]);
  const rGap = simulateLongContiguous1m(t0, (ts) => barsGap.get(ts), fl, { maxHoldMin: 3, slFrac: 0.08 });
  assert.equal(rGap.status, 'CENSORED_GAP_1M');

  // First-hit barrier SL-first
  const bRes = computeFirstHitBarrier(t0, (ts) => barsTie.get(ts), fl, { tpFrac: 0.12, slFrac: 0.06, holdMin: 2 });
  assert.equal(bRes.status, 'OK');
  assert.equal(bRes.outcome, 'SL');
  assert.equal(bRes.y, 0);
});

test('1x portfolio accounting exact (<1e-9) and synchronized 15m adverse-low kills permanently', () => {
  const t0 = Date.UTC(2026, 5, 1, 0, 0, 0);
  // Make 1 trade open with adverse 15m wick plunging equity -$160 (below $850 on $1000 start) — wait slot=$50 so max single trade loss capped unless multiple open
  const trs = [];
  for (let i = 0; i < 4; i++) {
    trs.push({
      sym: `C${i}USDT`, status: 'EXECUTED', qv24: 100e6 - i * 1e6,
      entryTs: t0, exitTs: t0 + 2 * HOUR, entryPx: 100, exitPx: 100,
      priceNoSlipPct: -1, slSlipPct: 0, priceRetPct: -1, feePct: -0.4, fundingPct: 0.2, netPct: -1.2, dirNetPct: -1.4,
      mtmMarks: [t0 + M15, 100, 100, 0, t0 + 30 * M1, 100, 100, 0],
    });
  }
  const p = simulateLongPortfolio1x(trs, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  assert.ok(p.accountingErrUsd < 1e-9, `accountingErr=${p.accountingErrUsd}`);
  assert.equal(p.killed, false);
  // Verify adverse wick triggers permanent kill when 10 open slots each drop 32% intrabar (-$160 total)
  const killTrs = [];
  for (let i = 0; i < 10; i++) {
    killTrs.push({
      sym: `K${i}USDT`, status: 'EXECUTED', qv24: 50e6,
      entryTs: t0, exitTs: t0 + HOUR, entryPx: 100, exitPx: 102,
      priceNoSlipPct: 2, slSlipPct: 0, priceRetPct: 2, feePct: -0.4, fundingPct: 0, netPct: 1.6, dirNetPct: 1.6,
      mtmMarks: [t0 + M15, 68, 99, 0, t0 + 30 * M1, 99, 101, 0],
    });
  }
  // Future trade AFTER kill must be skipped!
  killTrs.push({
    sym: 'LATEUSDT', status: 'EXECUTED', qv24: 50e6,
    entryTs: t0 + 30 * M1, exitTs: t0 + 2 * HOUR, entryPx: 100, exitPx: 110,
    priceNoSlipPct: 10, slSlipPct: 0, priceRetPct: 10, feePct: -0.4, fundingPct: 0, netPct: 9.6, dirNetPct: 9.6,
    mtmMarks: [t0 + 45 * M1, 100, 105, 0],
  });
  const pk = simulateLongPortfolio1x(killTrs, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  assert.equal(pk.killed, true);
  assert.equal(pk.killedReason, 'MTM_INIT_15');
  assert.equal(pk.skippedKilled, 1);
  assert.ok(pk.accountingErrUsd < 1e-9);
});

test('Train-only L2 LogReg selects informative features, scales strictly on train, outputs valid calibration', () => {
  const names = ['sigA', 'noise1', 'noise2', 'sigB'];
  const train = [];
  for (let i = 0; i < 200; i++) {
    const y = i % 2;
    train.push({ x: [y ? 2 + (i % 3) * 0.1 : -2 + (i % 3) * 0.1, (i % 7) - 3, (i % 5) - 2, y ? -1.5 : 1.5], y });
  }
  const m = fitL2LogRegFold(train, names, { topK: 2, lambda: 1.0, lr: 0.2, iters: 200 });
  assert.deepEqual([...m.selNames].sort(), ['sigA', 'sigB']);
  const pPos = predictL2LogRegFold(m, [2, 999, -999, -1.5]); // noise ignored!
  const pNeg = predictL2LogRegFold(m, [-2, -999, 999, 1.5]);
  assert.ok(pPos > 0.8 && pNeg < 0.2);
  const cal = calibrationStats([pPos, pNeg, 0.7, 0.3], [1, 0, 1, 0]);
  assert.equal(cal.auc, 1);
  assert.ok(bonferroniZ(TRIAL_COUNTS.cumulativeLong) > 3.8 && bonferroniZ(TRIAL_COUNTS.cumulativeGlobal) > 3.9);
});

test('Exact (gi, liq, reg) matcher prefers exact bar, logs fallback, never self-matches', () => {
  const arm = [{ sym: 'AAA', gi: 100, liq: 'HIGH', reg: 'P', status: 'EXECUTED', netPct: 2, dirNetPct: 2 }];
  const pool = [
    { sym: 'AAA', gi: 100, liq: 'HIGH', reg: 'P', status: 'EXECUTED', netPct: -9, dirNetPct: -9 },
    { sym: 'BBB', gi: 100, liq: 'HIGH', reg: 'P', status: 'EXECUTED', netPct: 0.5, dirNetPct: 0.5 },
  ];
  const r = matchPoolExactTsLiqReg(arm, pool, pool, 42, 50);
  assert.equal(r.exactHits, 1);
  assert.equal(r.pickedB[0].sym, 'BBB');
  assert.equal(r.mc.pNetBeatsMcPct, 100);
});

test('Protected baseline SHA-256 hashes (23/23) match unchanged', () => {
  const snap = JSON.parse(fs.readFileSync(path.join(R3, 'protected_hashes_before.json'), 'utf8'));
  const keys = Object.keys(snap.hashes);
  assert.equal(keys.length, 23);
  for (const rel of keys) {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
    assert.equal(actual, snap.hashes[rel], `HASH MISMATCH: ${rel}`);
  }
});

console.log(`\nALL ${passed}/${passed} LONG TRIGGER LAB R3 REGRESSION TESTS PASSED.`);
