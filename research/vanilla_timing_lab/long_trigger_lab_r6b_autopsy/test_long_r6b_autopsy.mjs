/**
 * test_long_r6b_autopsy.mjs — Hand-Computed AUTOPSY -> BREAK -> REBUILD -> TORTURE Tests
 * SYNTHETIC FIXTURES ONLY (NOT RESEARCH RESULTS). Zero archive/market/pilot/network reads.
 * Run: /usr/bin/time -l nice -n 15 node --max-old-space-size=64 research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/test_long_r6b_autopsy.mjs
 */
import assert from 'node:assert/strict';
import * as R6 from '../long_trigger_lab_r6_episode/episode_r6.mjs';
import {
  M1, M15, HOUR, CUTOFF_MS,
  resolveExecutableEntryR6b, verifyExactFixedQtyFundingR6b,
  simulateExactPositionR6b, simulatePortfolioR6b,
  createHardenedAccumAndEpisodeController, evaluateFactorial2x2R6b,
} from './engine_r6b.mjs';

const T0 = CUTOFF_MS + 4 * HOUR;
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`PASS [${passed}] ${name}`); };

const mkBkWin = (closeTs, cnt = 15, obi = 0.25, venue = 'BINANCE_USDM', lagMs = 1000) =>
  Array.from({ length: cnt }, (_, idx) => {
    const mc = closeTs - (14 - idx) * M1;
    return { venue, minCloseTsMs: mc, receiptWallMs: mc + lagMs, bookSynced: true, band02Complete: true, band1Complete: true, obi02: obi, obi1: obi };
  });

// ---- 1. BREAK PROOF: confirm exact frozen R6 weaknesses directly without modifying R6! ----
test('AUTOPSY/BREAK: reproduce 3 confirmed bugs inside frozen episode_r6.mjs', () => {
  // (a) R6 Math.ceil(ready/M1)*M1 returns SAME boundary (zero execution latency!)
  const r6Eq = R6.resolveExecutableEntry(T0, T0);
  assert.equal(r6Eq.execTs, T0, 'Confirmed R6 bug: equal-boundary fill allowed');
  // (b) R6 markGrid pushes 0 for accrued funding!
  const m1 = new Map();
  for (let m = 0; m < 30; m++) m1.set(T0 + m * M1, { o: 100, h: 101, l: 99, c: 100 });
  const r6Sim = R6.simulateExactLongR6(T0, (t) => m1.get(t), [
    { fundingTimeMs: T0 - 4 * HOUR, fundingRate: 0.005, markPrice: 100, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 15 * M1, fundingRate: 0.005, markPrice: 100, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 8 * HOUR, fundingRate: 0.005, markPrice: 100, fundingIntervalHours: 8 },
  ], { activationCutoffMs: CUTOFF_MS, maxHoldMin: 30, slotNotionalUsd: 50 });
  assert.equal(r6Sim.mtmMarks[3], 0, 'Confirmed R6 bug: markGrid pushed funding=0');
  // (c) R6 accumulator retains stale evScore across missing-book gap!
  const r6Acc = R6.createAccumTransitionDetector();
  const bk15 = mkBkWin(T0).map((x) => ({ ...x, ask1Usd: 10000, bid1Usd: 13000 }));
  r6Acc.step({ decisionCloseTsMs: T0, b: { cnt: 15, o: 100, c: 100.1, v: 1000, tbv: 400 }, qv24: 10e6, p1: 100, oiNow: { oiBase: 1010 }, oiPrev15: { oiBase: 1000 }, bookWindow15: bk15 });
  const beforeGap = r6Acc.getScore();
  assert.ok(beforeGap > 0);
  r6Acc.step({ decisionCloseTsMs: T0 + M15, b: { cnt: 15, o: 100, c: 100.1, v: 1000, tbv: 400 }, qv24: 10e6, p1: 100, oiNow: { oiBase: 1010 }, oiPrev15: { oiBase: 1000 }, bookWindow15: bk15.slice(0, 5) });
  assert.equal(r6Acc.getScore(), beforeGap, 'Confirmed R6 bug: stale evScore carried across missing-book gap');
});

// ---- 2. REBUILD: strict post-receipt entry, venue/size/freshness, positive latency, partial-bar block ----
test('REBUILD: resolveExecutableEntryR6b enforces >readyTs, venue, size, freshness & receipt >= quoteTs', () => {
  // Equal boundary readyTs === T0 MUST push to T0 + 1m!
  const eq = resolveExecutableEntryR6b(T0, T0);
  assert.equal(eq.execTs, T0 + M1);
  assert.equal(eq.requiresTickFirstBar, false);

  // Wrong venue, small size, stale quote, future quote rejected cleanly
  assert.ok(resolveExecutableEntryR6b(T0, T0 + 1000, { venue: 'BINANCE_USDM', orderQty: 1, observedAskQuote: { venue: 'MEXC', px: 100, availBase: 5, quoteTsMs: T0 + 500, receiptWallMs: T0 + 900 } }).quoteRejections.includes('QUOTE_VENUE_MISMATCH'));
  assert.ok(resolveExecutableEntryR6b(T0, T0 + 1000, { venue: 'BINANCE_USDM', orderQty: 5, observedAskQuote: { venue: 'BINANCE_USDM', px: 100, availBase: 2, quoteTsMs: T0 + 500, receiptWallMs: T0 + 900 } }).quoteRejections.includes('QUOTE_INSUFFICIENT_SIZE'));
  assert.ok(resolveExecutableEntryR6b(T0, T0 + 10_000, { venue: 'BINANCE_USDM', orderQty: 1, observedAskQuote: { venue: 'BINANCE_USDM', px: 100, availBase: 5, quoteTsMs: T0, receiptWallMs: T0 + 1000 } }).quoteRejections.includes('QUOTE_STALE'));
  assert.ok(resolveExecutableEntryR6b(T0, T0 + 1000, { venue: 'BINANCE_USDM', orderQty: 1, observedAskQuote: { venue: 'BINANCE_USDM', px: 100, availBase: 5, quoteTsMs: T0 + 2000, receiptWallMs: T0 + 1000 } }).quoteRejections.includes('QUOTE_FUTURE_CLOCK_SKEW'));

  // Valid quote with later local receipt fills STRICTLY after receipt (NOT quoteTsMs!) and flags partial first bar
  const liveQ = resolveExecutableEntryR6b(T0, T0 + 500, { venue: 'BINANCE_USDM', orderQty: 1, observedAskQuote: { venue: 'BINANCE_USDM', px: 100.2, availBase: 2, quoteTsMs: T0 + 100, receiptWallMs: T0 + 1200 }, minExecLatencyMs: 5 });
  assert.equal(liveQ.mode, 'LIVE_QUOTE_PARTIAL_FIRST_BAR');
  assert.equal(liveQ.fillTs, T0 + 1205); // NEVER T0 + 100!
  assert.equal(liveQ.requiresTickFirstBar, true);
  // Contiguous 1m simulator MUST refuse off-grid fill without explicit partial-first-bar ticks!
  const blk = simulateExactPositionR6b(liveQ, () => ({ o: 100, h: 101, l: 99, c: 100 }), [], { activationCutoffMs: CUTOFF_MS });
  assert.equal(blk.status, 'BLOCKED_PARTIAL_FIRST_BAR_UNOBSERVED');
});

// ---- 3. REBUILD: Hand-computed MTM kill WITH exact accrued funding + entry fee + est. mark exit fee! ----
test('REBUILD: adverse MTM kill triggers at exact hand-computed equity ($847.26 <= $850) including funding & fees', () => {
  // 20 simultaneous $50 slots (entryPx=100, qty=0.5 each -> total notional=$1,000).
  // At 15m mark: advPx=87 (-13.0% price drop = -$130 total, price-only eq = $870 > $850!).
  // Funding at T0+10m: markPx=95, rate=+0.02 (2%): LONG pays 0.5*95*0.02 = $0.95/slot = -$19.00 total!
  // Actual entry fee (20bps): 50*0.002 = $0.10/slot = -$2.00 total.
  // Est exit fee at advPx=87 (20bps): 0.5*87*0.002 = $0.087/slot = -$1.74 total.
  // Exact adverse MTM eq = 1000 - 130 - 19.00 - 2.00 - 1.74 = $847.26 <= $850 => MUST KILL!
  const execTs = T0;
  const m1 = new Map();
  for (let m = 0; m < 60; m++) {
    m1.set(execTs + m * M1, { o: 100, h: 100, l: m === 14 ? 87 : 99, c: 99 });
  }
  const setts = [
    { fundingTimeMs: T0 - 4 * HOUR, fundingRate: 0, markPrice: 100, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 10 * M1, fundingRate: 0.02, markPrice: 95, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 8 * HOUR, fundingRate: 0, markPrice: 99, fundingIntervalHours: 8 },
  ];
  const trades = Array.from({ length: 20 }, (_, i) => ({
    sym: `C${i}USDT`,
    ...simulateExactPositionR6b({ fillTs: execTs, execTs, entryPx: null, requiresTickFirstBar: false }, (t) => m1.get(t), setts, {
      activationCutoffMs: CUTOFF_MS, slotNotionalUsd: 50, side: 1, maxHoldMin: 60, slFrac: 0.15, entryFeeFrac: 0.002, exitFeeFrac: 0.002,
    }),
  }));
  // Hand-check exact single-trade accrued funding & fees at the 15m mark containing m=14 (advPx=87) & T0+10m funding:
  const mkBefore = trades[0].mtmMarks[0]; // 16:30 mark (BEFORE T0+10m = 16:38 settlement!)
  assert.equal(mkBefore.accruedFundUsd, 0);
  const mk0 = trades[0].mtmMarks.find((x) => x.advPx === 87);
  assert.ok(mk0, 'Expected 15m mark containing advPx=87');
  assert.ok(Math.abs(mk0.accruedFundUsd - (-0.95)) < 1e-9);
  assert.ok(Math.abs(mk0.actualEntryFeeUsd - 0.10) < 1e-9);
  assert.ok(Math.abs(mk0.estAdvExitFeeUsd - 0.087) < 1e-9);
  // Add a 21st trade entering at T0+30m -> MUST be skippedKilled!
  trades.push({ ...trades[0], sym: 'LATEUSDT', entryTs: T0 + 30 * M1, exitTs: T0 + 90 * M1 });
  const port = simulatePortfolioR6b(trades, { startEquityUsd: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  assert.equal(port.killed, true);
  assert.equal(port.killedReason, 'MTM_INIT_15');
  assert.equal(port.skippedKilled, 1);
  assert.ok(Math.abs(port.maxMtmDdPct - 15.27) < 0.05, `Expected ~15.27% DD, got ${port.maxMtmDdPct}%`);
  assert.ok(port.accountingErrUsd < 1e-9);
});

// ---- 4. TORTURE: Sign-flip SHORT funding, dup conflicts, rate domain, 1h->8h gap loophole, intrabar TP ambiguity ----
test('TORTURE: sign-flip SHORT, dup conflicts, rate domain, 1h->8h gap & intrabar TP ±15s ambiguity', () => {
  // Sign-flip SHORT receives +rate: 0.5 qty * $120 * +0.01 = +$0.60 cash!
  const sh = verifyExactFixedQtyFundingR6b([
    { fundingTimeMs: T0 - 4 * HOUR, fundingRate: 0.001, markPrice: 100, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 4 * HOUR, fundingRate: 0.01, markPrice: 120, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 12 * HOUR, fundingRate: 0.001, markPrice: 120, fundingIntervalHours: 8 },
  ], { execTs: T0, exitTs: T0 + 8 * HOUR, qty: 0.5, entryPx: 100, side: -1 });
  assert.equal(sh.verified, true);
  assert.ok(Math.abs(sh.conservativeUsd - 0.60) < 1e-9);

  // Duplicate conflict blocked; exact dup deduped
  assert.equal(verifyExactFixedQtyFundingR6b([
    { fundingTimeMs: T0 + 4 * HOUR, fundingRate: 0.001, markPrice: 100, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 4 * HOUR + 50, fundingRate: 0.002, markPrice: 100, fundingIntervalHours: 8 },
  ], { execTs: T0, exitTs: T0 + 5 * HOUR, qty: 0.5, entryPx: 100 }).reason, 'BLOCKED_FUNDING_DUPLICATE_CONFLICT');
  // Invalid rate domain (>10%)
  assert.equal(verifyExactFixedQtyFundingR6b([
    { fundingTimeMs: T0 + 4 * HOUR, fundingRate: 0.25, markPrice: 100, fundingIntervalHours: 8 },
  ], { execTs: T0, exitTs: T0 + 5 * HOUR, qty: 0.5, entryPx: 100 }).reason, 'BLOCKED_INVALID_FUNDING_RATE');

  // 1h -> 8h transition loophole: missing 7h of 1h settlements MUST fail (uses prev active interval `lastIv=1`, NOT max!)
  assert.equal(verifyExactFixedQtyFundingR6b([
    { fundingTimeMs: T0 - 30 * M1, fundingRate: 0.0001, markPrice: 100, fundingIntervalHours: 1 },
    { fundingTimeMs: T0 + 7.5 * HOUR, fundingRate: 0.0001, markPrice: 100, fundingIntervalHours: 8 },
  ], { execTs: T0, exitTs: T0 + 8 * HOUR, qty: 0.5, entryPx: 100 }).reason, 'FUNDING_INTERNAL_GAP');

  // Intrabar TP settlement ambiguity: LONG paying +0.5% on TP bar stresses BOTH include & exclude and picks conservative!
  const m1Tp = new Map();
  for (let m = 0; m < 10; m++) m1Tp.set(T0 + m * M1, { o: 100, h: m === 4 ? 120 : 101, l: 99, c: 100 });
  const tpSim = simulateExactPositionR6b({ fillTs: T0, execTs: T0, entryPx: null, requiresTickFirstBar: false }, (t) => m1Tp.get(t), [
    { fundingTimeMs: T0 - 4 * HOUR, fundingRate: 0, markPrice: 100, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 4 * M1 + 30_000, fundingRate: 0.005, markPrice: 115, fundingIntervalHours: 8 },
    { fundingTimeMs: T0 + 8 * HOUR, fundingRate: 0, markPrice: 115, fundingIntervalHours: 8 },
  ], { activationCutoffMs: CUTOFF_MS, slotNotionalUsd: 50, side: 1, maxHoldMin: 10, slFrac: 0.15, tpFrac: 0.16 });
  assert.equal(tpSim.exitReason, 'TP');
  assert.equal(tpSim.ambiguousCount, 1);
  assert.ok(tpSim.fundingIncludeUsd < tpSim.fundingExcludeUsd);
  assert.equal(tpSim.fundingConservativeUsd, tpSim.fundingIncludeUsd);
});

// ---- 5. TORTURE: Hardened accumulator (dupe/gap/missing/stale/venue reset) + decoupled 12h signal vs 48h open position ----
test('TORTURE: hardened accumulator resets on gap/missing/stale/venue, rejects dupes & decouples 12h reset from 48h open pos', () => {
  const ctl = createHardenedAccumAndEpisodeController({ sym: 'ALTXUSDT', maxRing: 64 });
  const mkInp = (cTs, tbv = 400, oiNowB = 1010, bkCnt = 15, venue = 'BINANCE_USDM', lag = 1000) => ({
    decisionCloseTsMs: cTs,
    barVenue: venue,
    b: { cnt: 15, o: 100, c: 100.1, v: 1000, tbv, receiptWallMs: cTs + lag },
    qv24: 10e6, p1: 100,
    oiNow: { venue, oiBase: oiNowB, eventTsMs: cTs - 5 * M1, receiptWallMs: cTs - 5 * M1 + lag },
    oiPrev15: { venue, oiBase: 1000, eventTsMs: cTs - 20 * M1, receiptWallMs: cTs - 20 * M1 + lag },
    bookWindow15: mkBkWin(cTs, bkCnt, 0.25, venue, lag),
  });
  // Bar 1 on non-15m grid MUST be rejected; aligned 15m grid builds evScore > 0
  const G0 = Math.ceil(T0 / M15) * M15;
  assert.equal(ctl.step(mkInp(T0, 300)).action, 'REJECT_BAD_BAR_GRID');
  ctl.step(mkInp(G0, 300));
  assert.ok(ctl.getState().evScore > 0);
  // Duplicate timestamp rejected (no state change!)
  assert.equal(ctl.step(mkInp(G0, 500)).action, 'REJECT_DUPLICATE_OR_OUT_OF_ORDER');
  // Out-of-order earlier bar rejected
  assert.equal(ctl.step(mkInp(G0 - M15, 500)).action, 'REJECT_DUPLICATE_OR_OUT_OF_ORDER');
  // Missing book MUST hard-reset evScore = 0 AND prevTakerImb = null (ZERO stale carryover!)
  assert.equal(ctl.step(mkInp(G0 + M15, 400, 1010, 10)).action, 'MISSING_OR_STALE_HARD_RESET');
  assert.equal(ctl.getState().evScore, 0);
  assert.equal(ctl.getState().prevTakerImb, null);
  // Non-contiguous gap reset + stale receipt reset + wrong venue reset
  ctl.step(mkInp(G0 + 2 * M15, 300));
  assert.ok(ctl.getState().evScore > 0);
  assert.equal(ctl.step(mkInp(G0 + 4 * M15, 500)).action, 'NO_SIGNAL_AFTER_GAP_RESET');
  assert.equal(ctl.step(mkInp(G0 + 5 * M15, 500, 1010, 15, 'BINANCE_USDM', 30_000)).action, 'MISSING_OR_STALE_HARD_RESET');
  assert.equal(ctl.step(mkInp(G0 + 6 * M15, 500, 1010, 15, 'MEXC', 1000)).action, 'MISSING_OR_STALE_HARD_RESET');

  // Fire episode 1 cleanly across 3 contiguous bars
  const base = G0 + 10 * M15;
  ctl.step(mkInp(base, 300, 1010));
  ctl.step(mkInp(base + M15, 500, 1010));
  const f1 = ctl.step(mkInp(base + 2 * M15, 550, 1010), { isPositionOpenFn: () => false });
  assert.equal(f1.action, 'ENTER_FIRST_EPISODE');
  assert.equal(f1.tradeAllowed, true);
  // Reset signal state after 12h + 4 valid inactive bars while 48h position IS STILL OPEN!
  for (let i = 1; i <= 52; i++) {
    ctl.step({ ...mkInp(base + (2 + i) * M15, 200, 990), bookWindow15: mkBkWin(base + (2 + i) * M15, 15, -0.5) }, { isPositionOpenFn: () => true });
  }
  assert.equal(ctl.getState().sigState, 'IDLE'); // signal episode DID reset cleanly!
  // Now episode 2 fires while 48h position is STILL open => BLOCKED_OPEN_POS (no duplicate trade!)
  const f2b = base + 56 * M15;
  ctl.step(mkInp(f2b, 300, 1010), { isPositionOpenFn: () => true });
  ctl.step(mkInp(f2b + M15, 500, 1010), { isPositionOpenFn: () => true });
  const f2 = ctl.step(mkInp(f2b + 2 * M15, 550, 1010), { isPositionOpenFn: () => true });
  assert.equal(f2.action, 'SIGNAL_EPISODE_FIRED_BUT_BLOCKED_OPEN_POS');
  assert.equal(f2.tradeAllowed, false);
  assert.equal(f2.episodeId, 2);
});

// ---- 6. 2x2 Factorial decomposition & independent event-prediction metrics ----
test('2x2 Factorial separates signal effect, timing effect, interaction, lead & AUC/Brier', () => {
  const eps = [
    { c00: { dirNetPct: -1.0, netPct: -1.0, execTs: T0 + 60 * M1, predScore: 0.3, yOpp: 0 },
      c10: { dirNetPct: +0.5, netPct: +0.5, execTs: T0 + 60 * M1, predScore: 0.8, yOpp: 1 },
      c01: { dirNetPct: -0.2, netPct: -0.2, execTs: T0 + 15 * M1, predScore: 0.3, yOpp: 0 },
      c11: { dirNetPct: +1.8, netPct: +1.8, execTs: T0 + 15 * M1, predScore: 0.8, yOpp: 1 } },
    { c00: { dirNetPct: -0.6, netPct: -0.6, execTs: T0 + 90 * M1, predScore: 0.4, yOpp: 0 },
      c10: { dirNetPct: +0.2, netPct: +0.2, execTs: T0 + 90 * M1, predScore: 0.7, yOpp: 1 },
      c01: { dirNetPct: +0.1, netPct: +0.1, execTs: T0 + 30 * M1, predScore: 0.4, yOpp: 0 },
      c11: { dirNetPct: +1.0, netPct: +1.0, execTs: T0 + 30 * M1, predScore: 0.7, yOpp: 1 } },
  ];
  const out = evaluateFactorial2x2R6b(eps);
  assert.ok(Math.abs(out.decomposition.signalEffect_Y10_minus_Y00.meanDelta - 1.15) < 1e-9);
  assert.ok(Math.abs(out.decomposition.timingEffect_Y01_minus_Y00.meanDelta - 0.75) < 1e-9);
  assert.ok(Math.abs(out.decomposition.leadMin_Y01_vs_Y00.meanDelta - 52.5) < 1e-9);
  assert.ok(Math.abs(out.decomposition.interaction_dirPct - 0.3) < 1e-9);
  assert.equal(out.trialLedger.confirmedPriorGlobalBeforeR6b, 638);
  assert.equal(out.trialLedger.conservativeGlobalForCi, 648);
});

console.log(`\nALL ${passed}/${passed} R6B AUTOPSY / BREAK / REBUILD / TORTURE TESTS PASSED.`);
