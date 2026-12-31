/**
 * test_r15_engine_and_capacity.mjs — Verify R15 Cycle 2 Fixes & Print Liquidity Capacity Frontier!
 * Strictly synthetic (<64MB heap, <80MB RSS, ZERO network/archive/pilot reads).
 */
import assert from 'node:assert/strict';
import { M1, M15, HOUR } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { simulatePortfolioR14 } from '../long_trigger_lab_r14_roadmap_cycles/engine_r14_multicoin.mjs';
import { createPathwayATrappedShortV4R15, simulatePortfolioR15, capacityFrontierR15 } from './engine_r15_limit.mjs';

const G0 = Date.UTC(2027, 2, 1, 0, 0, 0);
const mkB15 = (t, o, h, l, c, qv, tbq) => ({ venue: 'BINANCE_USDM', isClosed: true, cnt: 15, barOpenTsMs: t - M15, barCloseTsMs: t, receiptWallMs: t + 1000, o, h, l, c, qv, tbq });

console.log('=== R15 CYCLE 2: ENGINE FIXES + CAPACITY FRONTIER ===');

// Test 1: Pathway A V4 actually wires R14A_NW8 (nwLag=8, h=4.44) + clears history on gap!
{
  const pA = createPathwayATrappedShortV4R15({ sym: 'WIRING' });
  assert.equal(pA.detectorConfig.nwLag, 8);
  assert.equal(pA.detectorConfig.thresholdH, 4.44);
  const stepOk = (t) => pA.step({
    decisionCloseTsMs: t, b: mkB15(t, 100, 100.1, 99.9, 100, 1000, 500),
    p1Obs: { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - HOUR, receiptWallMs: t - HOUR + 1000 },
    oiNow: { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1010, eventTsMs: t - 5 * M1, receiptWallMs: t - 5 * M1 + 1000 },
    oiPrev15: { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: t - 20 * M1, receiptWallMs: t - 20 * M1 + 1000 },
    premObs: { venue: 'BINANCE_USDM', val: 0, eventTsMs: t, receiptWallMs: t + 1000 },
  });
  stepOk(G0); stepOk(G0 + M15);
  assert.equal(pA.getHistoryLen(), 2);
  stepOk(G0 + 4 * M15);
  assert.equal(pA.getHistoryLen(), 1);
  console.log('[PASS] Test 1 (Pathway A V4): nwLag=8 h=4.44 wired, gap resets qvHist/premHist');
}

// Test 2: Destroy R14's empty-mtmMarks flatten lie!
{
  const trigger = {
    sym: 'TRIG', status: 'EXECUTED', entryTs: G0, exitTs: G0 + 4 * HOUR, side: 1, qty: 10, entryPx: 100,
    slotNotionalUsd: 500, grossPriceUsd: -200, totalFeeUsd: 2, actualEntryFeeUsd: 1,
    fundingConservativeUsd: 0, fundingOptimisticUsd: 0, signalScore: 2,
    mtmMarks: [{ ts: G0 + HOUR, advPx: 84, clsPx: 84, accruedFundConsUsd: 0, accruedFundOptUsd: 0, actualEntryFeeUsd: 1, estAdvExitFeeUsd: 0.84, estClsExitFeeUsd: 0.84 }],
  };
  const unmarked = {
    sym: 'NOMARK', status: 'EXECUTED', entryTs: G0, exitTs: G0 + 4 * HOUR, side: 1, qty: 2, entryPx: 100,
    slotNotionalUsd: 200, grossPriceUsd: -120, totalFeeUsd: 0.8, actualEntryFeeUsd: 0.4,
    fundingConservativeUsd: 0, fundingOptimisticUsd: 0, signalScore: 1, mtmMarks: [], // NO mark!
  };
  const r14 = simulatePortfolioR14([trigger, unmarked], { startEquityUsd: 1000, killDDPct: 15, killPolicy: 'FLATTEN_IMMEDIATE_AT_KILL_MARK' });
  const r15 = simulatePortfolioR15([trigger, unmarked], { startEquityUsd: 1000, killDDPct: 15, killPolicy: 'FLATTEN_IMMEDIATE_AT_KILL_MARK', unknownReserveLossFrac: 1.0 });
  assert.equal(r14.flattenedCount, 2, 'Reproduced R14 lie: silently flattened unmarked NOMARK at entryPx ($0 loss, only -$0.80 fee)!');
  assert.equal(r15.flattenedCount, 1, 'R15 flattened only marked TRIG!');
  assert.equal(r15.unknownFlattenLocks, 1, 'R15 converted unmarked NOMARK into fail-closed UNKNOWN_FLATTEN_LOCK!');
  assert.equal(r15.activeUnknownLocksAtEnd, 1);
  assert.ok(r15.accountingErrConsUsd < 1e-9);
  console.log(`[PASS] Test 2 (Empty-mark flatten lie): R14 flat=2 (fabricated $0 NOMARK loss!) | R15 flat=1 unknownLock=1 err=${r15.accountingErrConsUsd.toExponential(1)}`);
}

// Test 3: Exact resolvedAtTs kill-timestamp stamping when external lock pushes realizedCons <= $850!
{
  const lk = { sym: 'DARK', status: 'CENSORED_GAP_1M', entryTs: G0, slotNotionalUsd: 200, signalScore: 1, resolvedAtTs: G0 + 3 * HOUR, resolvedRealizedNetUsd: -160 };
  const later = {
    sym: 'AFTER', status: 'EXECUTED', entryTs: G0 + 24 * HOUR, exitTs: G0 + 28 * HOUR, side: 1, qty: 1, entryPx: 100,
    slotNotionalUsd: 50, grossPriceUsd: 10, totalFeeUsd: 0.2, actualEntryFeeUsd: 0.1,
    fundingConservativeUsd: 0, fundingOptimisticUsd: 0, signalScore: 1, mtmMarks: [],
  };
  const r15 = simulatePortfolioR15([lk, later], { startEquityUsd: 1000, killDDPct: 15, unknownReserveLossFrac: 0.5 });
  assert.equal(r15.killedCons, true);
  assert.equal(r15.killedConsAt, G0 + 3 * HOUR, 'Kill stamped at exact resolvedAtTs (+3h), NOT +24h!');
  assert.equal(r15.killedConsReason, 'EXTERNAL_LOCK_RECON_INIT_15');
  assert.equal(r15.skippedKilled, 1);
  assert.ok(r15.accountingErrConsUsd < 1e-9);
  console.log(`[PASS] Test 3 (Exact resolvedAtTs kill stamp): killedAt=+3h reason=${r15.killedConsReason}`);
}

// Test 4: Square-Root Almgren-Chriss Liquidity & Capacity Frontier (hypothetical gross edge=+1.0% vs +1.5% vs +2.0%, 40 trades/mo!)
console.log('\n=== LIQUIDITY & CAPACITY FRONTIER (dailySigma=8%, eta=0.5, feeRT=40bps, 40 trades/mo, maxConc=20) ===');
for (const edge of [0.008, 0.015, 0.025]) {
  const f = capacityFrontierR15({ grossEdgeFrac: edge, dailySigma: 0.08, eta: 0.5, feeRtFrac: 0.004, tradesPerMonth: 40, maxConc: 20 });
  console.log(`--- Hypothetical Gross Edge = ${(edge * 100).toFixed(2)}%/tr (Net@0 = ${((edge - 0.004) * 100).toFixed(2)}%/tr) ---`);
  for (const row of f.rows) {
    console.log(`  ADV=$${(row.advUsd / 1e6).toFixed(1).padStart(5)}M | Q*=$${String(row.optimalSlotUsd).padStart(8)} (${row.slotPctOfAdv}% ADV) | AUM*=$${String(row.optimalAumUsd).padStart(9)} | BE_AUM=$${String(row.breakEvenAumUsd).padStart(10)} | max$/mo=$${row.maxMonthlyProfitUsd}`);
  }
}
console.log('=== ALL 3/3 R15 ENGINE TESTS + CAPACITY FRONTIER COMPLETE ===');
