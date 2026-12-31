/**
 * test_r17_cliff_gate.mjs — Verify Exact 1-Minute Ex-Funding Cliff Deferral Gate Boundaries
 */
import assert from 'node:assert/strict';
import { M1, HOUR } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { applySettlementCliffDeferralR17, assessBookAllBandTiltR17 } from './engine_r17_exact_1m.mjs';

const FT = Date.UTC(2027, 2, 1, 8, 0, 0);

// 1. prevRate=-12 bps, decision close ft-3m (+1s rx -> base fill ft-2m) -> OUTSIDE tightened 1m hazard zone, NOT deferred!
const r1 = applySettlementCliffDeferralR17(FT - 3 * M1, FT - 3 * M1 + 1000, { prevFundingRate: -0.0012, nextSettlementTsMs: FT });
assert.equal(r1.deferred, false);
assert.equal(r1.cliffStatus, 'OUTSIDE_BLACKOUT_WINDOW');

// 1b. prevRate=-12 bps, decision close ft-2m (+1s rx -> base fill ft-1m) -> INSIDE [ft-1m, ft+1m), deferred to ft+1m (+2m)!
const r1b = applySettlementCliffDeferralR17(FT - 2 * M1, FT - 2 * M1 + 1000, { prevFundingRate: -0.0012, nextSettlementTsMs: FT });
assert.equal(r1b.deferred, true);
assert.equal(r1b.originalFillTs, FT - M1);
assert.equal(r1b.fillTs, FT + M1);
assert.equal(r1b.deferredByMin, 2);
assert.ok(r1b.fillTs > r1b.readyTs);

// 2. prevRate=-12 bps, decision close ft-1m (+1s rx -> base fill ft exact!) -> deferred to ft+1m (+1m)!
const r2 = applySettlementCliffDeferralR17(FT - M1, FT - M1 + 1000, { prevFundingRate: -0.0012, nextSettlementTsMs: FT });
assert.equal(r2.deferred, true);
assert.equal(r2.originalFillTs, FT);
assert.equal(r2.fillTs, FT + M1);
assert.equal(r2.deferredByMin, 1);

// 3. prevRate=-12 bps, decision close ft (+1s rx -> base fill ft+1m exact!) -> ALREADY cleared, NOT deferred!
const r3 = applySettlementCliffDeferralR17(FT, FT + 1000, { prevFundingRate: -0.0012, nextSettlementTsMs: FT });
assert.equal(r3.deferred, false);
assert.equal(r3.fillTs, FT + M1);

// 4. prevRate=-1 bp (neutral) at ft-2m -> NOT deferred!
const r4 = applySettlementCliffDeferralR17(FT - 3 * M1, FT - 3 * M1 + 1000, { prevFundingRate: -0.0001, nextSettlementTsMs: FT });
assert.equal(r4.deferred, false);
assert.equal(r4.cliffStatus, 'RATE_ABOVE_THRESHOLD_NO_DEFER');

// 5. prevRate=-12 bps at ft-10m -> OUTSIDE blackout window, NOT deferred!
const r5 = applySettlementCliffDeferralR17(FT - 11 * M1, FT - 11 * M1 + 1000, { prevFundingRate: -0.0012, nextSettlementTsMs: FT });
assert.equal(r5.deferred, false);
assert.equal(r5.cliffStatus, 'OUTSIDE_BLACKOUT_WINDOW');

// 6. Missing prevFundingRate -> explicit UNKNOWN_FUNDING_STATE (never silently pretends safe!)
const r6 = applySettlementCliffDeferralR17(FT - 3 * M1, FT - 3 * M1 + 1000, { prevFundingRate: null, nextSettlementTsMs: FT });
assert.equal(r6.cliffStatus, 'UNKNOWN_FUNDING_STATE');
assert.equal(r6.deferred, false);

// 7. Dynamic 1h schedule array: passed FT-1h, picks FT cleanly!
const r7 = applySettlementCliffDeferralR17(FT - 2 * M1, FT - 2 * M1 + 1000, { prevFundingRate: -0.0015, upcomingSettlementsTsMs: [FT - HOUR, FT, FT + HOUR] });
assert.equal(r7.deferred, true);
assert.equal(r7.fillTs, FT + M1);

// 8. Telemetry helper check
const tOk = assessBookAllBandTiltR17({ b02Usd: 40_000, obi02: 0.25, obi1: 0.18, obi5: 0.12, topPosLS: 1.5, globalAcctLS: 1.2, meanQ1m5m: 0.20 });
assert.equal(tOk.aligned, true);
const tMiss = assessBookAllBandTiltR17({ b02Usd: NaN, obi02: 0.25, obi1: 0.18, obi5: 0.12, topPosLS: 1.5, globalAcctLS: 1.2, meanQ1m5m: 0.20 });
assert.equal(tMiss.ok, false);

console.log('=== ALL 8/8 R17 SETTLEMENT CLIFF GATE & TELEMETRY TESTS PASSED ===');
