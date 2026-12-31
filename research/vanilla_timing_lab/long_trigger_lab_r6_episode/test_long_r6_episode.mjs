/**
 * test_long_r6_episode.mjs — SYNTHETIC ASYMMETRIC FIXTURE TESTS ONLY (NOT RESEARCH RESULTS)
 * Run: /usr/bin/time -l nice -n 15 node --max-old-space-size=64 research/vanilla_timing_lab/long_trigger_lab_r6_episode/test_long_r6_episode.mjs
 */
import assert from 'node:assert/strict';
import {
  M1, M15, HOUR, CUTOFF_MS,
  resolveExecutableEntry, computeActionableLeadMin,
  verifyExactFixedQtyFundingLong, computeActualFillFees,
  simulateExactLongR6, selectCandidatesCausalBeforeCensor,
  createEpisodeStateMachine, evalFrozenH3Precursor,
  createAccumTransitionDetector, summarizeR6Arm,
} from './episode_r6.mjs';

const T0 = CUTOFF_MS + 2 * HOUR;
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`PASS [${passed}] ${name}`); };

test('Episode SM: first entry -> continuation telemetry (no trade) -> missing breaks reset -> reset -> 2nd episode', () => {
  const sm = createEpisodeStateMachine({ armId: 'H3_FIRST_ENTRY_EPISODE', minCooldownMs: 12 * HOUR, resetBarsRequired: 4 });
  const e1 = sm.step({ decisionCloseTsMs: T0, maxFieldReceiptWallMs: T0 + 1000, dataValid: true, precursorActive: true });
  assert.equal(e1.action, 'ENTER_FIRST_EPISODE');
  assert.equal(e1.episodeId, 1);
  assert.equal(e1.execTs, T0 + M1);

  // Repeated qualifying bars = continuation telemetry ONLY, never a new trade
  const c1 = sm.step({ decisionCloseTsMs: T0 + M15, dataValid: true, precursorActive: true });
  assert.equal(c1.action, 'CONTINUATION_TELEMETRY_ONLY');
  assert.equal(c1.tradeAllowed, false);
  assert.equal(c1.episodeId, 1);

  // Cooldown done (12h later) BUT precursor still active => STILL continuation, NO fake reset!
  const cLate = sm.step({ decisionCloseTsMs: T0 + 13 * HOUR, dataValid: true, precursorActive: true });
  assert.equal(cLate.action, 'CONTINUATION_TELEMETRY_ONLY');
  assert.equal(cLate.episodeId, 1);

  // 3 inactive bars then 1 MISSING bar => streak resets to 0!
  for (let i = 1; i <= 3; i++) {
    const r = sm.step({ decisionCloseTsMs: T0 + 13 * HOUR + i * M15, dataValid: true, precursorActive: false });
    assert.equal(r.action, 'AWAITING_RESET');
  }
  const m = sm.step({ decisionCloseTsMs: T0 + 14 * HOUR, dataValid: false, precursorActive: false });
  assert.equal(m.action, 'BLOCKED_MISSING_DATA');
  assert.equal(sm.getState().inactiveStreak, 0);

  // 4 consecutive VALID inactive bars + cooldownDone => EPISODE_RESET_TO_IDLE
  for (let i = 1; i <= 3; i++) {
    assert.equal(sm.step({ decisionCloseTsMs: T0 + 14 * HOUR + i * M15, dataValid: true, precursorActive: false }).action, 'AWAITING_RESET');
  }
  assert.equal(sm.step({ decisionCloseTsMs: T0 + 15 * HOUR, dataValid: true, precursorActive: false }).action, 'EPISODE_RESET_TO_IDLE');

  // New independent episode fires cleanly
  const e2 = sm.step({ decisionCloseTsMs: T0 + 15 * HOUR + M15, dataValid: true, precursorActive: true });
  assert.equal(e2.action, 'ENTER_FIRST_EPISODE');
  assert.equal(e2.episodeId, 2);
});

test('Late receipt & observed ask quote enforce strictly post-receipt execution + actionable lead', () => {
  // Receipt arrives 65s late -> pushes execTs 2 full minutes past decisionClose (never earlier open!)
  const late = resolveExecutableEntry(T0, T0 + 65_000);
  assert.equal(late.mode, 'NEXT_1M_OPEN_AFTER_RECEIPT');
  assert.equal(late.execTs, T0 + 2 * M1);

  // Early ask quote BEFORE receipt is REJECTED; quote AFTER receipt & before next 1m open is accepted
  const badQuote = resolveExecutableEntry(T0, T0 + 10_000, { px: 100.5, quoteTsMs: T0 + 5_000, receiptWallMs: T0 + 6_000 });
  assert.equal(badQuote.mode, 'NEXT_1M_OPEN_AFTER_RECEIPT');
  const okQuote = resolveExecutableEntry(T0, T0 + 10_000, { px: 100.5, quoteTsMs: T0 + 12_000, receiptWallMs: T0 + 12_200 });
  assert.equal(okQuote.mode, 'OBSERVED_ASK_AFTER_RECEIPT');
  assert.equal(okQuote.execTs, T0 + 12_000);

  // Actionable lead vs Vanilla strictly via receipt-adjusted execTs
  assert.equal(computeActionableLeadMin(T0 + 2 * M1, T0 + 47 * M1), 45);
});

test('Missing book blocks frozen H3 precursor AND M_ACCUM_TRANSITION_V1 accumulates over multiple bars (never 1 bar)', () => {
  const mkBk15 = (cnt, obi = 0.25) => Array.from({ length: cnt }, (_, i) => ({
    bookSynced: true, band02Complete: true, band1Complete: true,
    obi02: obi, obi1: obi, bid1Usd: 10000 + i * 300, ask1Usd: 10000, receiptWallMs: T0 + 1000,
  }));
  const bar = { cnt: 15, o: 100, c: 100.1, v: 1000, tbv: 400, maxReceiptWallMs: T0 + 1000 };
  const h3Miss = evalFrozenH3Precursor({ b: bar, qv24: 10e6, p1: 100, oiNow: { oiBase: 1010 }, oiPrev15: { oiBase: 1000 }, bookWindow15: mkBk15(13) });
  assert.equal(h3Miss.dataValid, false);
  assert.equal(h3Miss.reason, 'BLOCKED_NO_BOOK');

  // Continuous accumulator cannot fire in 1 bar (max single delta = +1.00 < 1.50), fires after multi-bar persistent build with rising demand
  const acc = createAccumTransitionDetector();
  const r1 = acc.step({ decisionCloseTsMs: T0, b: { cnt: 15, o: 100, c: 100.1, v: 1000, tbv: 300 }, qv24: 10e6, p1: 100, oiNow: { oiBase: 1010 }, oiPrev15: { oiBase: 1000 }, bookWindow15: mkBk15(15) });
  assert.equal(r1.action, 'NO_SIGNAL_IDLE');
  assert.ok(acc.getScore() <= 1.01);

  const r2 = acc.step({ decisionCloseTsMs: T0 + M15, b: { cnt: 15, o: 100, c: 100.2, v: 1000, tbv: 500 }, qv24: 10e6, p1: 100, oiNow: { oiBase: 1020 }, oiPrev15: { oiBase: 1010 }, bookWindow15: mkBk15(15) });
  assert.equal(r2.action, 'NO_SIGNAL_IDLE'); // 0.75*0.65 + 1.0 = 1.4875 < 1.50!
  const r3 = acc.step({ decisionCloseTsMs: T0 + 2 * M15, b: { cnt: 15, o: 100, c: 100.3, v: 1000, tbv: 550 }, qv24: 10e6, p1: 100, oiNow: { oiBase: 1030 }, oiPrev15: { oiBase: 1020 }, bookWindow15: mkBk15(15) });
  assert.equal(r3.action, 'ENTER_FIRST_EPISODE'); // multi-bar persistence + demandShift > 0!
  // Missing book blocks honestly
  assert.equal(acc.step({ decisionCloseTsMs: T0 + 3 * M15, b: bar, qv24: 10e6, p1: 100, oiNow: { oiBase: 1030 }, oiPrev15: { oiBase: 1020 }, bookWindow15: mkBk15(10) }).action, 'BLOCKED_MISSING_DATA');
});

test('Exact fixed-quantity funding vs entry-notional proxy, actual exit fee, and rate-only mark block', () => {
  // Fixed qty = $50 / $100 = 0.5 token. At settlement markPx = $150 (+50%), rate = +0.01 (1%):
  // Exact LONG cash = -0.5 * 150 * 0.01 = -$0.75 (-1.50% of entry!) vs old proxy -0.5 * 100 * 0.01 = -$0.50 (-1.00%!)
  const f = verifyExactFixedQtyFundingLong([
    { fundingTimeMs: T0 - 4 * HOUR, fundingRate: 0.001, markPrice: 100, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 4 * HOUR, fundingRate: 0.01, markPrice: 150, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 12 * HOUR, fundingRate: 0.001, markPrice: 150, fundingIntervalHours: 8 },
  ], { execTs: T0, exitTs: T0 + 8 * HOUR, qty: 0.5, entryPx: 100 });
  assert.equal(f.verified, true);
  assert.ok(Math.abs(f.fundIncludeUsd - (-0.75)) < 1e-9);
  assert.ok(Math.abs(f.fundingBasisDiffVsApproxUsd - (-0.25)) < 1e-9); // 50% larger funding paid than old proxy!

  // Rate-only cache lacking exact markPrice MUST block (NO substitution!)
  const noMark = verifyExactFixedQtyFundingLong([
    { fundingTimeMs: T0 - 4 * HOUR, fundingRate: 0.001, markPrice: 100, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 4 * HOUR, fundingRate: 0.001, markPrice: null, fundingIntervalHours: 8 },
  ], { execTs: T0, exitTs: T0 + 6 * HOUR, qty: 0.5, entryPx: 100 });
  assert.equal(noMark.verified, false);
  assert.equal(noMark.reason, 'BLOCKED_MISSING_SETTLEMENT_MARK');

  // Actual exit fee check (20 bps/side): +50% winner pays $0.25 vs old fixed $0.20 (+25% higher total fee!)
  const winFee = computeActualFillFees(0.5, 100, 150, 0.002, 0.002);
  assert.ok(Math.abs(winFee.totalFeeUsd - 0.25) < 1e-9);
  assert.ok(Math.abs(winFee.feeDiffVsOldProxyUsd - 0.05) < 1e-9);
  // -15% SL pays $0.185 vs old fixed $0.20 (-7.5% lower exit fee)
  const slFee = computeActualFillFees(0.5, 100, 85, 0.002, 0.002);
  assert.ok(Math.abs(slFee.totalFeeUsd - 0.185) < 1e-9);
});

test('Dynamic 1h/2h/4h/8h interval gap check catches missing 1h settlements on entry, internal, and exit', () => {
  // Missing 2h gap on a 1h funding coin MUST fail (old 10h ceiling missed this!)
  const gap1h = verifyExactFixedQtyFundingLong([
    { fundingTimeMs: T0 - 2 * HOUR, fundingRate: 0.0001, markPrice: 100, fundingIntervalHours: 1 },
    { fundingTimeMs: T0 + HOUR, fundingRate: 0.0001, markPrice: 100, fundingIntervalHours: 1 },
  ], { execTs: T0, exitTs: T0 + 2 * HOUR, qty: 0.5, entryPx: 100 });
  assert.equal(gap1h.verified, false);
  assert.equal(gap1h.reason, 'FUNDING_GAP_AT_ENTRY');

  const gapExit1h = verifyExactFixedQtyFundingLong([
    { fundingTimeMs: T0 - 30 * M1, fundingRate: 0.0001, markPrice: 100, fundingIntervalHours: 1 },
    { fundingTimeMs: T0 + 30 * M1, fundingRate: 0.0001, markPrice: 100, fundingIntervalHours: 1 },
  ], { execTs: T0, exitTs: T0 + 3 * HOUR, qty: 0.5, entryPx: 100 });
  assert.equal(gapExit1h.verified, false);
  assert.equal(gapExit1h.reason, 'FUNDING_GAP_AT_EXIT');
});

test('Intra-bar stop vs nominal settlement & ±15s ambiguity stresses BOTH include & exclude conservatively', () => {
  const execTs = T0;
  const setTs = T0 + 60 * M1; // exact bar close of minute m=59 where intrabar SL triggers!
  const m1Map = new Map();
  for (let m = 0; m < 65; m++) {
    m1Map.set(execTs + m * M1, { o: 100, h: 101, l: m === 59 ? 84 : 99, c: 100 });
  }
  // Positive funding rate (+0.5%): paying it is WORSE -> conservative bound MUST include -$0.25*0.85ish!
  const sim = simulateExactLongR6(execTs, (t) => m1Map.get(t), [
    { fundingTimeMs: T0 - 7 * HOUR, fundingRate: 0.0001, markPrice: 100, fundingIntervalHours: 8 },
    { fundingTimeMs: setTs, fundingRate: 0.005, markPrice: 85, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 9 * HOUR, fundingRate: 0.0001, markPrice: 85, fundingIntervalHours: 8 },
  ], { activationCutoffMs: CUTOFF_MS, slotNotionalUsd: 50, maxHoldMin: 120, slFrac: 0.15, entryFeeFrac: 0.002, exitFeeFrac: 0.002, slOvershootFrac: 0.02 });
  assert.equal(sim.status, 'EXECUTED');
  assert.equal(sim.exitReason, 'SL');
  assert.equal(sim.ambiguousStopOrBoundary, true);
  assert.ok(sim.fundingDetails.ambiguousStopCount === 1);
  assert.ok(sim.netIncludePct < sim.netExcludePct); // paying funding lowers net
  assert.equal(sim.netPct, sim.netIncludePct); // conservative picks worse bound!
  // Confirm actual exit fee on SL (exitPx = 85 * 0.98 = 83.3) < old fixed 0.40%
  assert.ok(Math.abs(sim.feePct) < 0.40);
});

test('Negative price path triggers permanent 15% synced MTM kill + targets stay UNPROVEN', () => {
  const mkLoss = (sym, offH) => {
    const et = T0 + offH * HOUR;
    return {
      sym, entryTs: et, exitTs: et + 2 * HOUR, entryPx: 100, status: 'EXECUTED',
      priceNoSlipPct: -15, slSlipPct: -1.7, feePct: -0.367, fundingPct: -0.1,
      dirNetPct: -17.067, netPct: -17.167, qv24: 1e7,
      mtmMarks: [et + M15, 84, 84, 0, et + 30 * M1, 83, 83, 0],
    };
  };
  // 20 simultaneous coins losing ~17% each => -$171.67 => 17.2% DD > 15% kill!
  const trades = Array.from({ length: 22 }, (_, i) => mkLoss(`C${i}USDT`, i < 20 ? 0 : 10));
  const rep = summarizeR6Arm('SYNTH_NEG_PATH', trades, trades);
  assert.equal(rep.primaryKill15.killed, true);
  assert.ok(rep.primaryKill15.finalEq < 900);
  assert.equal(rep.target30d_2x, 'UNPROVEN');
  assert.equal(rep.target18mCompounded_2x, 'UNPROVEN');
});

test('R4 H1 line-544/545 parity fix locks cooldown BEFORE future censoring and preserves E2 independently of E1', () => {
  const bars = [
    { sym: 'A', execTs: T0, eligible: true, e2Ok: true, e1Ok: false },     // E1 censored 48h later!
    { sym: 'A', execTs: T0 + M15, eligible: true, e2Ok: true, e1Ok: true }, // MUST be blocked by 12h cooldown!
    { sym: 'A', execTs: T0 + 12 * HOUR, eligible: true, e2Ok: true, e1Ok: true },
  ];
  const fixed = selectCandidatesCausalBeforeCensor(bars, {
    isCausallyEligible: (b) => b.eligible,
    dedupMs: 12 * HOUR,
    evalOutcomeByHorizon: (b) => ({ E2: b.e2Ok ? 'OK' : 'CENSORED', E1: b.e1Ok ? 'OK' : 'CENSORED' }),
  });
  assert.equal(fixed.length, 2);
  assert.equal(fixed[0].execTs, T0);
  assert.equal(fixed[0].horizonOutcomes.E2, 'OK');
  assert.equal(fixed[0].horizonOutcomes.E1, 'CENSORED'); // E2 preserved despite E1 censoring!
  assert.equal(fixed[1].execTs, T0 + 12 * HOUR); // T0+15m did NOT bypass cooldown!
});

console.log(`\nALL ${passed}/${passed} R6 SYNTHETIC ASYMMETRIC FIXTURE TESTS PASSED (NO LIVE/CACHE DATA USED).`);
