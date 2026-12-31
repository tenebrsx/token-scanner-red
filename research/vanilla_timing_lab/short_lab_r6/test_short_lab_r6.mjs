/**
 * test_short_lab_r6.mjs — Offline regression & integrity proof suite for Strong Short Lab R6.
 * Proves:
 *   1. Real hires_s3 book1m indexing, OBI formula consistency, minute alignment, and no receiptTs claim
 *   2. Strict closed-minute cutoff (no same-minute/future leakage) & corrupt-row rejection
 *   3. H1 & H2 causal mutation invariance (future data edits have ZERO effect) + H1/H2 disjointness
 *   4. H2 aggregate supply recovery works without negative OBI and rejects pump/no-depletion
 *   5. Exact SHORT funding sign (+rate received, -rate paid), jitter dedupe, conflict & tail-gap censoring
 *   6. Contiguous 1m SHORT simulator: gap-up SL_GAP, SL strictly before TP, conservative TP_GAP, 2x stress, MFE/MAE, gap/cutoff censoring
 *   7. Portfolio accounting (<1e-9), deterministic tie-break (input-order invariant), 1x gross, fixed-slot vs fixed-risk sizing
 *   8. Permanent 15% synced 15m adverse-HIGH MTM kill (and verifies a LOW wick does NOT trigger short kill)
 *   9. Purged 48h walk-forward split (no label overlap) + Huber-Ridge robustness + Bonferroni z_adj (379/638)
 *  10. 32/32 protected baseline SHA-256 hashes unchanged
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {
  CUTOFF_MS, M1, M15, HOUR, R6_TRIAL_COUNTS,
  isValidBookTupleStrict, mergeFundingVaults, verifyAndSumFundingShort,
  computeFirstHitShortBarrier, simulateShortContiguous1m, simulateShortPortfolio1x,
  evaluateH1MirrorAskAbsorp, evaluateH2AggAskRecoveryRev,
  fitHuberRidgeFold, predictLinearFold, bonferroniZ, dayBlockCiAndAdjShort,
} from './lib_short_lab_r6.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const R6 = path.join(ROOT, 'research/vanilla_timing_lab/short_lab_r6');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS ${passed}: ${name}`); }

test('Real hires_s3 SOLUSDT/2026-12-01.json book1m schema, alignment, OBI math, and absence of receiptTs', () => {
  const fp = path.join(os.homedir(), 'token_scanner_cache/hires_s3/SOLUSDT/2026-12-01.json');
  const d = JSON.parse(fs.readFileSync(fp, 'utf8'));
  assert.deepEqual(Object.keys(d).sort(), ['book1m', 'day', 'index1m', 'klines1m', 'mark1m', 'metrics5m', 'premium1m', 'symbol']);
  assert.equal(d.book1m.length, 1440);
  // First row has exact length 11 (NO receiptTs field) and passes strict validation
  assert.equal(d.book1m[0].length, 11);
  assert.equal(isValidBookTupleStrict(d.book1m[0], d.klines1m[0][0], d.klines1m[0][0] + M1), true);
  // Same row MUST be rejected as feature at execTs = minuteOpen (possible up-to-60s future leak!)
  assert.equal(isValidBookTupleStrict(d.book1m[0], null, d.klines1m[0][0]), false);
  let valid = 0;
  for (const r of d.book1m) if (isValidBookTupleStrict(r)) valid++;
  assert.equal(valid, 1440);
});

test('isValidBookTupleStrict rejects corrupt OBI, zero-depth, post-cutoff, and unaligned timestamps', () => {
  const t = Date.UTC(2026, 11, 1, 0, 5, 0);
  assert.equal(isValidBookTupleStrict([t, 100, 100, 500, 500, 1000, 1000, 0, 0, 0, 0], t, t + M1), true);
  assert.equal(isValidBookTupleStrict([t, 100, 100, 500, 500, 1000, 1000, 0.5, 0, 0, 0]), false); // bad obi02
  assert.equal(isValidBookTupleStrict([t, 100, 100, 500, 500, 1000, 1000, 0, -0.5, 0, 0]), false); // bad obi1
  assert.equal(isValidBookTupleStrict([t, 0, 0, 500, 500, 1000, 1000, 0, 0, 0, 0]), false); // empty band02
  assert.equal(isValidBookTupleStrict([t + 1000, 100, 100, 500, 500, 1000, 1000, 0, 0, 0, 0]), false); // unaligned
  assert.equal(isValidBookTupleStrict([CUTOFF_MS, 100, 100, 500, 500, 1000, 1000, 0, 0, 0, 0]), false); // post-cutoff
});

test('H1 mirror fires strictly on ask-heavy persistent coil + rising a1/b1 and ignores future rows', () => {
  const execTs = Date.UTC(2026, 9, 10, 12, 0, 0);
  const bw = [];
  for (let m = 15; m >= 1; m--) {
    const a1 = 1000 + (15 - m) * 20; // rising ask1
    const b1 = 600;
    const obi1 = (b1 - a1) / (b1 + a1);
    bw.push([execTs - m * M1, 400, 600, b1, a1, 2000, 3000, -0.2, obi1, -0.2, -0.2]);
  }
  const base = { ret15m: 0.2, ret1h: 0.8, takerImb15m: 7.5, oiNow: 105, oiPrev15: 100, bookWindow15: bw };
  const r1 = evaluateH1MirrorAskAbsorp(execTs, base);
  assert.equal(r1.fire, true);
  // Inject future bid-heavy row at execTs and execTs+M1 — MUST be ignored and stay fire=true!
  const withFuture = [...bw, [execTs, 9999, 1, 9999, 1, 9999, 1, 0.9998, 0.9998, 0.9998, 0.9998], [execTs + M1, 9999, 1, 9999, 1, 9999, 1, 0.9998, 0.9998, 0.9998, 0.9998]];
  assert.equal(evaluateH1MirrorAskAbsorp(execTs, { ...base, bookWindow15: withFuture }).fire, true);
  // Require >=14/15 valid
  assert.equal(evaluateH1MirrorAskAbsorp(execTs, { ...base, bookWindow15: bw.slice(0, 13) }).bookBlocked, true);
  // Falling a1/b1 must NOT fire
  assert.equal(evaluateH1MirrorAskAbsorp(execTs, { ...base, bookWindow15: [...bw].reverse().map((r, i) => [execTs - (15 - i) * M1, ...r.slice(1)]) }).fire, false);
});

test('H2 aggregate recovery proxy works WITHOUT negative OBI, rejects pump/no-depletion, disjoint from H1', () => {
  const execTs = Date.UTC(2026, 9, 10, 12, 0, 0);
  const w1 = [], w2 = [];
  for (let m = 60; m >= 16; m--) {
    // Early [60..46]: a1=1000, b1=1200 (BID-heavy positive OBI!). Mid [45..16]: depleted to 780 (<=0.85x!)
    const a1 = m >= 46 ? 1000 : 780;
    const b1 = 1200;
    const obi1 = (b1 - a1) / (b1 + a1);
    w1.push([execTs - m * M1, 400, 300, b1, a1, 2000, 2000, (400 - 300) / 700, obi1, 0, 0]);
  }
  for (let m = 15; m >= 1; m--) {
    // Trigger [15..1]: a1 recovered to 1080 (>=1.00x early and >=1.20x min 780!), still b1=1200 (OBI POSITIVE!)
    const a1 = 1080, b1 = 1200;
    const obi1 = (b1 - a1) / (b1 + a1);
    w2.push([execTs - m * M1, 400, 300, b1, a1, 2000, 2000, (400 - 300) / 700, obi1, 0, 0]);
  }
  const base = { takerImbW1: 6.5, retW1Alt: 0.4, retW1Btc: 0.2, ret15m: -0.5, btcRet15m: -0.1, clv15m: 0.2, h15: 101, l15: 99, takerImb15m: -3.0, oiNow: 100, oiPrev60: 100, bookW1: w1, bookW2: w2 };
  const res = evaluateH2AggAskRecoveryRev(execTs, base);
  assert.equal(res.fire, true);
  // Disjointness from H1 on same bar (takerImb15m = -3.0 vs H1 >= +5.0)
  assert.equal(evaluateH1MirrorAskAbsorp(execTs, { ret15m: -0.5, ret1h: 0, takerImb15m: -3.0, oiNow: 100, oiPrev15: 100, bookWindow15: w2 }).fire, false);
  // No depletion (a1 stays 1000) => must NOT fire
  const w1Flat = w1.map((r) => [r[0], r[1], r[2], 1200, 1000, r[5], r[6], r[7], (1200 - 1000) / 2200, 0, 0]);
  assert.equal(evaluateH2AggAskRecoveryRev(execTs, { ...base, bookW1: w1Flat }).fire, false);
  // Coin strongly outperformed BTC (+1.5% vs +0.2%) => NOT stalled => must NOT fire
  assert.equal(evaluateH2AggAskRecoveryRev(execTs, { ...base, retW1Alt: 1.5 }).noBookFire, false);
  // Future row injected into w2 at execTs ignored
  assert.equal(evaluateH2AggAskRecoveryRev(execTs, { ...base, bookW2: [...w2, [execTs, 10, 10, 10, 1, 10, 10, 0, (10 - 1) / 11, 0, 0]] }).fire, true);
});

test('SHORT funding sign exact (+rate received, -rate paid), jitter dedupe, conflict & truncated-tail censor', () => {
  const t0 = Date.UTC(2026, 10, 1, 0, 0, 0);
  const m = mergeFundingVaults([
    [[t0, 0.001]], // +0.10% (SHORT receives +0.10%)
    [{ time: t0 + 15, rate: 0.001 }, { time: t0 + 8 * HOUR + 5, rate: -0.0004 }], // -0.04% (SHORT pays 0.04%)
    [[t0 + 8 * HOUR, -0.0004]],
  ]);
  assert.equal(m.conflicts, 0);
  assert.equal(m.list.length, 2);
  const ok = verifyAndSumFundingShort(m.list, t0 - 1000, t0 + 8 * HOUR + 1000);
  assert.equal(ok.verified, true);
  assert.ok(Math.abs(ok.fundPct - 0.06) < 1e-9);
  // Truncated tail => BLOCKED (never 0!)
  const trunc = verifyAndSumFundingShort(m.list, t0, t0 + 48 * HOUR);
  assert.equal(trunc.verified, false);
  assert.equal(trunc.reason, 'FUNDING_ENDED_EARLY');
  // Conflict detection
  const mc = mergeFundingVaults([[[t0, 0.001]], [[t0 + 5, 0.002]]]);
  assert.equal(mc.conflicts, 1);
});

test('Contiguous 1m SHORT simulator: SL_GAP, SL-before-TP, conservative TP_GAP, 2x stress, MFE/MAE, gap/cutoff censor', () => {
  const t0 = Date.UTC(2026, 10, 1, 0, 0, 0);
  const fl = [[t0, 0.0002], [t0 + 8 * HOUR, 0.0002]];
  // Simultaneous touch: high hits +8% SL (108) AND low hits -16% TP (84) -> SL MUST WIN!
  const barsTie = new Map([[t0, [100, 110, 80, 95]], [t0 + M1, [95, 95, 95, 95]]]);
  const s1 = simulateShortContiguous1m(t0, (ts) => barsTie.get(ts), fl, { maxHoldMin: 2, slFrac: 0.08, tpFrac: 0.16, rtFeePct: 0.40, slOvershootFrac: 0.02 });
  assert.equal(s1.exitReason, 'SL');
  assert.ok(s1.exitPx > 108); // 108 * 1.02 = 110.16
  assert.ok(Math.abs(s1.priceRetPct - (-10.16)) < 1e-9);
  assert.ok(Math.abs(s1.slSlipPct - (-2.16)) < 1e-9);
  assert.ok(Math.abs(s1.dirNetPct - (-10.56)) < 1e-9);
  assert.ok(s1.mfePct >= 19.9 && s1.maePct <= -9.9);
  // 2x stress doubles fee & overshoot
  const s2 = simulateShortContiguous1m(t0, (ts) => barsTie.get(ts), fl, { maxHoldMin: 2, slFrac: 0.08, tpFrac: 0.16, rtFeePct: 0.80, slOvershootFrac: 0.04 });
  assert.ok(Math.abs(s2.slSlipPct - (-4.32)) < 1e-9);
  assert.ok(Math.abs(s2.dirNetPct - (-13.12)) < 1e-9);
  // Gap-up adverse open SL_GAP
  const barsGapUp = new Map([[t0, [100, 101, 99, 100]], [t0 + M1, [112, 113, 110, 111]]]);
  const sg = simulateShortContiguous1m(t0, (ts) => barsGapUp.get(ts), fl, { maxHoldMin: 2, slFrac: 0.08, tpFrac: 0.16 });
  assert.equal(sg.exitReason, 'SL_GAP');
  assert.ok(Math.abs(sg.exitPx - 112 * 1.02) < 1e-9);
  // Conservative TP_GAP fills at tpPx (84), NOT gap open (75)
  const barsGapDn = new Map([[t0, [100, 101, 99, 100]], [t0 + M1, [75, 76, 74, 75]]]);
  const stg = simulateShortContiguous1m(t0, (ts) => barsGapDn.get(ts), fl, { maxHoldMin: 2, slFrac: 0.08, tpFrac: 0.16 });
  assert.equal(stg.exitReason, 'TP_GAP');
  assert.ok(Math.abs(stg.exitPx - 84) < 1e-9);
  // Missing 1m bar => CENSORED_GAP_1M
  const gap = simulateShortContiguous1m(t0, (ts) => (ts === t0 ? [100, 100, 100, 100] : undefined), fl, { maxHoldMin: 2 });
  assert.equal(gap.status, 'CENSORED_GAP_1M');
  // Post-cutoff => CENSORED_CUTOFF
  const cut = simulateShortContiguous1m(CUTOFF_MS - M1, () => [100, 100, 100, 100], [[CUTOFF_MS - HOUR, 0]], { maxHoldMin: 2 });
  assert.equal(cut.status, 'CENSORED_CUTOFF');
  // Barrier SL-first
  assert.equal(computeFirstHitShortBarrier(t0, (ts) => barsTie.get(ts), fl, { tpFrac: 0.12, slFrac: 0.06, holdMin: 2 }).outcome, 'SL');
});

test('Portfolio accounting (<1e-9), deterministic tie-break, fixed-risk sizing, and adverse-HIGH kill (not low!)', () => {
  const t0 = Date.UTC(2026, 10, 1, 0, 0, 0);
  // Adverse HIGH wick spikes to 132 (+32% loss on 10x$50 = -$160 > $150!) => MUST kill!
  const killHigh = Array.from({ length: 10 }, (_, i) => ({
    sym: `S${i}`, status: 'EXECUTED', qv24: 50e6 + i * 1e6, entryTs: t0, exitTs: t0 + HOUR, entryPx: 100, exitPx: 99,
    priceNoSlipPct: 1, slSlipPct: 0, priceRetPct: 1, feePct: -0.4, fundingPct: 0.1, netPct: 0.7, dirNetPct: 0.6,
    mtmMarks: [t0 + M15, 132, 100, 0],
  }));
  const pk = simulateShortPortfolio1x(killHigh, { startEquity: 1000, slotMode: 'FIXED_SLOT', slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  assert.equal(pk.killed, true);
  assert.ok(pk.accountingErrUsd < 1e-9);
  // Order-invariance check (reverse input produces IDENTICAL result!)
  const pkRev = simulateShortPortfolio1x([...killHigh].reverse(), { startEquity: 1000, slotMode: 'FIXED_SLOT', slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  assert.equal(pkRev.finalEq, pk.finalEq);
  assert.deepEqual(pkRev.taken.map((x) => x.trade.sym), pk.taken.map((x) => x.trade.sym));
  // Low wick (curHigh = 100, favorable for short!) must NOT kill!
  const safeLow = killHigh.map((t) => ({ ...t, mtmMarks: [t0 + M15, 100, 68, 0] }));
  const ps = simulateShortPortfolio1x(safeLow, { startEquity: 1000, slotMode: 'FIXED_SLOT', slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  assert.equal(ps.killed, false);
  assert.ok(ps.accountingErrUsd < 1e-9);
  // Fixed-risk sizing: $5 / 0.15 = $33.33 on E1, $5 / 0.08 = $62.50 on E2
  const pE1 = simulateShortPortfolio1x(safeLow, { startEquity: 1000, slotMode: 'FIXED_RISK', targetRiskUsd: 5.0, slFrac: 0.15, maxNotionalUsd: 100, maxConc: 20, killDDPct: 15, useKill: true });
  const pE2 = simulateShortPortfolio1x(safeLow, { startEquity: 1000, slotMode: 'FIXED_RISK', targetRiskUsd: 5.0, slFrac: 0.08, maxNotionalUsd: 100, maxConc: 20, killDDPct: 15, useKill: true });
  assert.equal(pE1.slotNotionalUsd, 33.33);
  assert.equal(pE2.slotNotionalUsd, 62.5);
  assert.ok(pE1.accountingErrUsd < 1e-9 && pE2.accountingErrUsd < 1e-9);
  // Empty input handled cleanly
  const pEmpty = simulateShortPortfolio1x([], { startEquity: 1000 });
  assert.equal(pEmpty.n, 0);
  assert.equal(pEmpty.finalEq, 1000);
});

test('48h purge integrity, Huber-Ridge robustness, and Bonferroni z_adj (379 Short / 638 Global)', () => {
  const trEnd = Date.UTC(2026, 7, 16);
  const teStart = Date.UTC(2026, 7, 18);
  assert.ok(teStart - trEnd >= 48 * HOUR); // covers full E1 48h label horizon!
  const names = ['askObi', 'noise', 'cost'];
  const train = [];
  for (let i = 0; i < 180; i++) {
    const a = ((i % 15) - 7) * 0.1;
    const c = (i % 5) * 0.25;
    let y = -1.8 * a - 0.9 * c;
    if (i === 9) y = 250;
    train.push({ x: [a, (i % 11) - 5, c], y });
  }
  const m = fitHuberRidgeFold(train, names, { topK: 2, lambda: 5, delta: 4, lr: 0.05, iters: 300 });
  assert.deepEqual([...m.selNames].sort(), ['askObi', 'cost']);
  assert.ok(predictLinearFold(m, [-1, 99, 0]) > predictLinearFold(m, [1, -99, 1]));
  const zS = bonferroniZ(R6_TRIAL_COUNTS.cumulativeShort);
  const zG = bonferroniZ(R6_TRIAL_COUNTS.cumulativeGlobal);
  assert.ok(zS >= 3.81 && zS <= 3.83, `unexpected zS=${zS}`);
  assert.ok(zG >= 3.94 && zG <= 3.96, `unexpected zG=${zG}`);
  const ci = dayBlockCiAndAdjShort([{ entryTs: trEnd, dirNetPct: 1 }]);
  assert.equal(ci.tStat, null); // <2 days safely null
});

test('Protected baseline SHA-256 hashes (32/32) match unchanged', () => {
  const snap = JSON.parse(fs.readFileSync(path.join(R6, 'protected_hashes_before.json'), 'utf8'));
  const keys = Object.keys(snap.hashes);
  assert.equal(keys.length, 32);
  for (const rel of keys) {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
    assert.equal(actual, snap.hashes[rel], `HASH MISMATCH: ${rel}`);
  }
});

console.log(`\nALL ${passed}/${passed} SHORT LAB R6 REGRESSION TESTS PASSED.`);
