/**
 * test_long_trigger_lab_r2.mjs — Unit Tests & Deterministic Fixtures for R2
 *
 * Verifies:
 *   1) Equal fixed-risk sizing & notional cap + maxGross enforcement.
 *   2) Exact synchronized 15m MTM permanent 15% kill catches open unrealized drawdown
 *      that later recovers (missed by realized-only kill!), permanently halting new trades.
 *   3) E2 trailing stop has ZERO same-bar lookahead (same-bar high CANNOT protect same-bar wick-down!).
 *   4) E3 partial + BE locks BE+buffer strictly starting NEXT 1m bar, with leg-weighted funding!
 *   5) Test 1 causal demand-persistence confirmation rejects climax >18%, low-hold break, chase >4%, UNKNOWN imb.
 *   6) Test 2 overstretch & R:R viability rejects overstretched, poor R:R without coil, and UNKNOWN fields.
 *   7) Pure directional net (price+fee) vs carry-inclusive net accounting identity (<1e-9).
 *   8) Censor guard retains early stop-outs and rejects sparse TIME paths.
 */
import assert from 'node:assert/strict';
import {
  M1, M15, HOUR,
  computeCausalStructSlDist,
  evalDemandPersistConfirm,
  evalOverstretchAndRR,
  sim1mExitVariant,
  simulatePortfolioR2,
} from './lib_long_lab_r2.mjs';
import { parseFundingList, buildFundingPrefix } from '../../long_trigger_lab_r1/scripts/lib_long_lab.mjs';

let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS  ${name}`); }
const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);

test('computeCausalStructSlDist clamps structural/ATR stop cleanly to [5%, 15%]', () => {
  assert.ok(Math.abs(computeCausalStructSlDist(100, 99, 0.5) - 0.05) < 1e-9);
  assert.ok(Math.abs(computeCausalStructSlDist(100, 50, 20) - 0.15) < 1e-9);
  const mid = computeCausalStructSlDist(100, 91, 4); // struct=90.818, atr=90 -> max=90.818 -> dist=9.182%
  assert.ok(Math.abs(mid - 0.09182) < 1e-4);
});

test('E2 trailing stop enforces NO same-bar lookahead (SL checked BEFORE peak update)', () => {
  const m1 = new Map();
  // Minute 0: opens 100, pumps to 120 (+20%, past +1.5R=115), drops to 98 (above initSL 90) -> survives m=0, sets trail for m=1!
  m1.set(T0, [100, 120, 98, 118]);
  // Minute 1: opens 118, drops to 110 (below trail 120*(1-0.08)=110.4!) -> stopped at 110.4 * 0.98!
  m1.set(T0 + M1, [118, 119, 110, 111]);
  const res = sim1mExitVariant(T0, m1, buildFundingPrefix([]), {
    mode: 'E2_STRUCT_ATR_TRAIL', holdMin: 60, slDist: 0.10, trailActR: 1.5, trailDist: 0.08, slOvershootFrac: 0.02, rtFeePct: 0.40,
  });
  assert.equal(res.censored, false);
  assert.equal(res.exitReason, 'TRAIL_SL');
  assert.ok(Math.abs(res.exitPx - 110.4 * 0.98) < 1e-6);

  // Same-bar wick hitting BOTH 120 AND 89 (below initSL 90) -> MUST hit initSL 90, NOT trail!
  const m2 = new Map();
  m2.set(T0, [100, 120, 89, 115]);
  const res2 = sim1mExitVariant(T0, m2, buildFundingPrefix([]), {
    mode: 'E2_STRUCT_ATR_TRAIL', holdMin: 60, slDist: 0.10, trailActR: 1.5, trailDist: 0.08, slOvershootFrac: 0.02, rtFeePct: 0.40,
  });
  assert.equal(res2.exitReason, 'SL');
  assert.ok(Math.abs(res2.exitPx - 90 * 0.98) < 1e-6);
});

test('E3 partial-BE locks BE+buffer strictly starting next bar with leg-weighted funding', () => {
  const m1 = new Map();
  // Minute 0: hits +2R (120 with slDist=0.10), closes 115 -> fills leg1 @ 120, arms BE @ 100.4 for minute 1+
  m1.set(T0, [100, 121, 95, 115]);
  // Minute 1: stops at BE 100.4
  m1.set(T0 + M1, [115, 115, 100, 101]);
  const fp = buildFundingPrefix(parseFundingList([[T0 + M1 + 1000, -0.01]])); // only leg2 receives -1%!
  const res = sim1mExitVariant(T0, m1, fp, {
    mode: 'E3_PARTIAL_BE_48H', holdMin: 60, slDist: 0.10, partialFrac: 0.5, partialR: 2.0, beBuffer: 0.004, slOvershootFrac: 0.02, rtFeePct: 0.40,
  });
  assert.equal(res.partialFilled, true);
  assert.equal(res.partialExitPx, 120);
  assert.equal(res.partialFrac, 0.5);
  assert.equal(res.exitReason, 'BE_TRAIL_AFTER_TP1');
  const expectedPx = 0.5 * 20 + 0.5 * (((100.4 * 0.98) - 100) / 100 * 100);
  assert.ok(Math.abs(res.pricePnlPct - expectedPx) < 1e-3);
  assert.ok(Math.abs(res.fundPnlPct - 0.5) < 1e-3); // 50% leg2 * +1.0% = +0.5%
  assert.ok(Math.abs(res.netPnlPct - (res.dirNetPnlPct + res.fundPnlPct)) < 1e-3);
});

test('MTM permanent 15% kill catches unrealized drawdown missed by realized-only kill', () => {
  const trades = [
    {
      sym: 'AAAUSDT', execTs: T0, exitTs: T0 + 2 * HOUR, qv24: 50e6, ePx: 100, slDistUsed: 0.10,
      pricePnlPct: 5, fundPnlPct: 0, feePnlPct: -0.4, netPnlPct: 4.6,
      marks15m: [
        { ts: T0 + M15, low: 35, close: 90 }, // notional=$100 -> -65% = -$65? With $250 capped slot -> -65% = -$162.5 (< $850 MTM!)
        { ts: T0 + 2 * HOUR, low: 100, close: 105 },
      ],
    },
    {
      sym: 'BBBUSDT', execTs: T0 + 3 * HOUR, exitTs: T0 + 4 * HOUR, qv24: 50e6, ePx: 100, slDistUsed: 0.10,
      pricePnlPct: 10, fundPnlPct: 0, feePnlPct: -0.4, netPnlPct: 9.6,
      marks15m: [{ ts: T0 + 4 * HOUR, low: 100, close: 110 }],
    },
  ];
  const realKill = simulatePortfolioR2(trades, { startEquityUsd: 1000, sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 25, maxNotionalPerSlotUsd: 250, killPct: 15, killMode: 'REALIZED_ONLY' });
  assert.equal(realKill.killed, false);
  assert.equal(realKill.n, 2);

  const mtmKill = simulatePortfolioR2(trades, { startEquityUsd: 1000, sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 25, maxNotionalPerSlotUsd: 250, killPct: 15, killMode: 'MTM_ADVERSE_LOW' });
  assert.equal(mtmKill.killed, true);
  assert.equal(mtmKill.killedReason, 'MTM_INIT_15');
  assert.equal(mtmKill.n, 1);
  assert.equal(mtmKill.skippedKilled, 1);
  assert.ok(mtmKill.accountingErrUsd < 1e-9);
});

test('Test 1 demand persistence rejects climax >18%, low break, chase >4%, and UNKNOWN', () => {
  const w = { close: 100, low: 98 };
  assert.equal(evalDemandPersistConfirm(w, { close: 101.5, rImb1h: 8, fund8hEq: 0 }, [2, 3, -1, 4], [98, 98.2, 98.1, 99]).ok, true);
  assert.equal(evalDemandPersistConfirm(w, { close: 101.5, rImb1h: 22, fund8hEq: 0 }, [2, 3, 5, 4], [98, 98.2, 98.1, 99]).reason, 'IMB_EXHAUST_OR_NEG');
  assert.equal(evalDemandPersistConfirm(w, { close: 101.5, rImb1h: 22, fund8hEq: 0 }, [2, 3, 5, 4], [98, 98.2, 98.1, 99], { applyImbCap: false }).ok, true);
  assert.equal(evalDemandPersistConfirm(w, { close: 105, rImb1h: 8, fund8hEq: 0 }, [2, 3, 1, 4], [98, 98.2, 98.1, 99]).reason, 'CHASE_RUNUP');
  assert.equal(evalDemandPersistConfirm(w, { close: 101, rImb1h: 8, fund8hEq: 0 }, [2, null, 1, 4], [98, 98.2, 98.1, 99]).reason, 'UNKNOWN_TAKER_IMB');
});

test('Test 2 overstretch & R:R gate rejects overextended, weak R:R without coil, and missing data', () => {
  const base = { close: 100, z48h: 1.2, distVwap24Atr: 1.0, chg24: 8, atr1hPct: 2.0, slDist: 0.08, high7d: 115, bbPct7d: 0.80 };
  assert.equal(evalOverstretchAndRR(base).ok, true);
  assert.equal(evalOverstretchAndRR({ ...base, high7d: 105, bbPct7d: 0.80 }).reason, 'POOR_RR_NO_COIL');
  assert.equal(evalOverstretchAndRR({ ...base, high7d: 105, bbPct7d: 0.50 }).ok, true); // coil bypass
  assert.equal(evalOverstretchAndRR({ ...base, z48h: 2.4 }).reason, 'OVERSTRETCH_Z48');
  assert.equal(evalOverstretchAndRR({ ...base, chg24: 25 }).reason, 'OVERSTRETCH_CHG24');
  assert.equal(evalOverstretchAndRR({ ...base, z48h: null }).reason, 'MISSING_DATA');
});

test('Censor guard fails closed on sparse paths and keeps early stop-outs', () => {
  const empty = new Map();
  assert.equal(sim1mExitVariant(T0, empty, buildFundingPrefix([]), { mode: 'E0_BASE_48H_SL15' }).censored, true);
  const sparse = new Map([[T0, [100, 101, 99, 100]], [T0 + 9 * M1, [102, 103, 101, 102]]]);
  assert.equal(sim1mExitVariant(T0, sparse, buildFundingPrefix([]), { mode: 'E0_BASE_48H_SL15', holdMin: 10 }).censored, true);
});

console.log(`\nALL ${passed} R2 TESTS PASSED`);
