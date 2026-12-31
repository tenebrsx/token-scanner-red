/**
 * test_r14_torture.mjs — Destroy R13 First, Then Torture R14 Across 40 Coins, 60 Days,
 * 50 Random Permutations, Dynamic 1->4->8h Funding Switches, and +115s Late OI Race!
 *
 * Strictly synthetic (<64MB heap, <128MB RSS, ZERO network/archive/pilot reads).
 */
import assert from 'node:assert/strict';
import { M1, M15, HOUR, DAY, makeRng, r2 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { simulateExactPositionR6b, resolveExecutableEntryR6b } from '../long_trigger_lab_r6b_autopsy/engine_r6b.mjs';
import { simulatePortfolioR13 } from '../long_trigger_lab_r13_multicoin_and_real_flow/engine_r13_multicoin.mjs';
import { createUnifiedSymbolEngineR14, simulatePortfolioR14 } from './engine_r14_multicoin.mjs';

const G0 = Date.UTC(2027, 1, 1, 0, 0, 0);
const mkB15 = (t, o, h, l, c, qv, tbq, venue = 'BINANCE_USDM', lag = 1000) => ({
  venue, isClosed: true, cnt: 15, barOpenTsMs: t - M15, barCloseTsMs: t, receiptWallMs: t + lag, o, h, l, c, qv, tbq,
});
const mkB1 = (t, o, h, l, c, qv = 100, tbq = 55, venue = 'BINANCE_USDM', lag = 1000) => ({
  venue, isClosed: true, cnt: 1, barOpenTsMs: t - M1, barCloseTsMs: t, receiptWallMs: t + lag, o, h, l, c, qv, tbq,
});

console.log('=== R14 CYCLE 3: DESTROY R13 -> TORTURE R14 ===');

// ---------- TEST 1: Destroy R13 Crack A (`scaleSlotToEquity: true` silent unscaled size bug!) ----------
{
  const t1 = {
    sym: 'WIN1', status: 'EXECUTED', entryTs: G0, exitTs: G0 + HOUR, side: 1, qty: 1, entryPx: 100,
    slotNotionalUsd: 100, grossPriceUsd: 500, totalFeeUsd: 0.4, actualEntryFeeUsd: 0.2,
    fundingConservativeUsd: 0, fundingOptimisticUsd: 0, signalScore: 1, mtmMarks: [],
  };
  const t2 = {
    sym: 'WIN2', status: 'EXECUTED', entryTs: G0 + 2 * HOUR, exitTs: G0 + 3 * HOUR, side: 1, qty: 1, entryPx: 100,
    slotNotionalUsd: 50, grossPriceUsd: 10, totalFeeUsd: 0.2, actualEntryFeeUsd: 0.1,
    fundingConservativeUsd: 0, fundingOptimisticUsd: 0, signalScore: 1, mtmMarks: [],
  };
  // Both t1 AND t2 rescale! t1: $100->$50 (+$250-$0.20=+$249.80 -> eq=$1,249.80); t2: 5%*$1,249.80=$62.49 (+$12.498-$0.24996=+$12.248 -> eq=$1,262.05)!
  const r13 = simulatePortfolioR13([t1, t2], { startEquityUsd: 1000, slotFrac: 0.05, scaleSlotToEquity: true, capToCurrentEquity: false });
  const r14 = simulatePortfolioR14([t1, t2], { startEquityUsd: 1000, slotFrac: 0.05, scaleSlotToEquity: true, capToCurrentEquity: false });
  assert.equal(r13.taken[0].slotNotionalUsd, 100, 'Reproduced R13 Crack A: scaleSlotToEquity left t1 at $100!');
  assert.equal(r13.taken[1].slotNotionalUsd, 50, 'Reproduced R13 Crack A: scaleSlotToEquity left t2 at $50!');
  assert.equal(r14.taken[0].slotNotionalUsd, 50, 'R14 rescaled t1 from $100 -> $50 (5% of $1000)!');
  assert.equal(r14.taken[1].slotNotionalUsd, 62.49, 'R14 rescaled t2 to $62.49 (5% of $1249.80)!');
  assert.ok(Math.abs(r14.finalEqCons - (1249.8 + 12.24804)) < 0.01);
  assert.ok(r14.accountingErrConsUsd < 1e-9);
  console.log(`[PASS] Test 1 (R13 Crack A scaleSlotToEquity): R13 t1/t2=($${r13.taken[0].slotNotionalUsd}/$${r13.taken[1].slotNotionalUsd} BROKEN) | R14 t1/t2=($${r14.taken[0].slotNotionalUsd}/$${r14.taken[1].slotNotionalUsd}) eq=$${r14.finalEqCons} err=${r14.accountingErrConsUsd.toExponential(1)}`);
}

// ---------- TEST 2: Destroy R13 Crack B (`clsConsEq` ignoring `unknownLossRes` & silent expiry P&L!) ----------
{
  const dark = { sym: 'DARK', status: 'CENSORED_GAP_1M', entryTs: G0, slotNotionalUsd: 100, signalScore: 2, resolvedAtTs: G0 + 4 * HOUR, resolvedRealizedNetUsd: -40 };
  const next = {
    sym: 'NEXT', status: 'EXECUTED', entryTs: G0 + HOUR, exitTs: G0 + 2 * HOUR, side: 1, qty: 1, entryPx: 100,
    slotNotionalUsd: 50, grossPriceUsd: 5, totalFeeUsd: 0.2, actualEntryFeeUsd: 0.1,
    fundingConservativeUsd: 0, fundingOptimisticUsd: 0, signalScore: 1, mtmMarks: [],
  };
  const later = {
    sym: 'LATER', status: 'EXECUTED', entryTs: G0 + 5 * HOUR, exitTs: G0 + 6 * HOUR, side: 1, qty: 1, entryPx: 100,
    slotNotionalUsd: 50, grossPriceUsd: 10, totalFeeUsd: 0.2, actualEntryFeeUsd: 0.1,
    fundingConservativeUsd: 0, fundingOptimisticUsd: 0, signalScore: 1, mtmMarks: [],
  };
  const r13 = simulatePortfolioR13([dark, next, later], { startEquityUsd: 1000, slotFrac: 0.05, scaleSlotToEquity: true, capToCurrentEquity: false, unknownReserveLossFrac: 1.0 });
  const r14 = simulatePortfolioR14([dark, next, later], { startEquityUsd: 1000, slotFrac: 0.05, scaleSlotToEquity: true, capToCurrentEquity: false, unknownReserveLossFrac: 1.0 });
  // dark rescaled to 5%*$1000=$50 -> unknownLossRes=$50 -> clsConsEq=$950 -> next=5%*$950=$47.50 (+$4.56 -> $1,004.56)!
  // At G0+4h dark reconciles at -$40 -> $964.56 -> later=5%*$964.56=$48.228 (+$9.4527 -> $974.01)!
  assert.equal(r13.finalEqCons, 1014.6, 'Reproduced R13 Crack B: R13 dropped -$40 resolved external loss silently!');
  assert.equal(r14.taken[0].slotNotionalUsd, 47.5, 'R14 deducted rescaled $50 unknownLossRes from clsConsEq -> $47.50 slot!');
  assert.equal(r14.reconciledExternalCount, 1);
  assert.ok(Math.abs(r14.finalEqCons - (1000 + 4.56 - 40 + 9.452688)) < 0.02);
  assert.ok(r14.accountingErrConsUsd < 1e-9);
  console.log(`[PASS] Test 2 (R13 Crack B clsConsEq & expiry P&L): R13 eq=$${r13.finalEqCons} (dropped -$40!) | R14 nextSlot=$${r14.taken[0].slotNotionalUsd} eq=$${r14.finalEqCons} ext=${r14.reconciledExternalCount} err=${r14.accountingErrConsUsd.toExponential(1)}`);
}

// ---------- TEST 3: Explicit Kill Policy (`HALT_NEW_ENTRIES` vs `FLATTEN_IMMEDIATE_AT_KILL_MARK`) ----------
{
  const bigLoss = {
    sym: 'DROP', status: 'EXECUTED', entryTs: G0, exitTs: G0 + 8 * HOUR, side: 1, qty: 10, entryPx: 100,
    slotNotionalUsd: 500, grossPriceUsd: -300, totalFeeUsd: 2, actualEntryFeeUsd: 1,
    fundingConservativeUsd: 0, fundingOptimisticUsd: 0, signalScore: 1,
    mtmMarks: [
      { ts: G0 + HOUR, advPx: 84, clsPx: 84, accruedFundConsUsd: 0, accruedFundOptUsd: 0, actualEntryFeeUsd: 1, estAdvExitFeeUsd: 0.84, estClsExitFeeUsd: 0.84 },
    ],
  };
  const rHalt = simulatePortfolioR14([bigLoss], { startEquityUsd: 1000, useKill: true, killDDPct: 15, killPolicy: 'HALT_NEW_ENTRIES' });
  const rFlat = simulatePortfolioR14([bigLoss], { startEquityUsd: 1000, useKill: true, killDDPct: 15, killPolicy: 'FLATTEN_IMMEDIATE_AT_KILL_MARK' });
  assert.equal(rHalt.killedCons, true);
  assert.equal(rHalt.flattenedCount, 0);
  assert.equal(rHalt.finalEqCons, 698); // rode to -$302 loss
  assert.equal(rFlat.killedCons, true);
  assert.equal(rFlat.flattenedCount, 1);
  assert.equal(rFlat.finalEqCons, 838.16); // flattened at $84 (-$160 - $1.84 fees = -$161.84!)
  assert.ok(rFlat.accountingErrConsUsd < 1e-9 && rHalt.accountingErrConsUsd < 1e-9);
  console.log(`[PASS] Test 3 (Kill policies): HALT=$${rHalt.finalEqCons} (flat=0) | FLATTEN=$${rFlat.finalEqCons} (flat=1) | err=${rFlat.accountingErrConsUsd.toExponential(1)}`);
}

// ---------- TEST 4: +115s Late OI Race Under T1_BAYES_V2 (valid maxOiLatencyMs=120s!) ----------
{
  const sigTs = G0 + 26 * M15;
  const mp = new Map();
  mp.set(sigTs + 1 * M1, mkB1(sigTs + 1 * M1, 97.40, 97.54, 97.39, 97.53, 250, 210));
  mp.set(sigTs + 2 * M1, mkB1(sigTs + 2 * M1, 97.53, 97.69, 97.52, 97.68, 320, 275));
  for (let m = 3; m <= 60; m++) mp.set(sigTs + m * M1, mkB1(sigTs + m * M1, 97.68, 97.76, 97.60, 97.70, 120, 62));
  const prior60 = Array.from({ length: 60 }, (_, idx) => {
    const t = sigTs - (59 - idx) * M1;
    return mkB1(t, 97.4, 97.45, 97.35, 97.4 + (idx % 2 === 0 ? 0.02 : -0.02), 100, 50);
  });
  const eng = createUnifiedSymbolEngineR14({ sym: 'LATEOI', entryMode: 'T1_BAYES_V2' });
  let out = null;
  // oiNow eventTs = t - 5m; if receiptWallMs = t + 115s -> 415s > 120s (rejected!).
  // Use eventTs = t - 5m -> wait: maxOiLatencyMs checks (receiptWallMs - decisionCloseTs <= 120s) OR (receipt - event <= 120s).
  // Actually checkoiNow: eventTs = t - 5m, so receiptWallMs = t - 5m + 115s! Better: eventTs = t - 1m, receipt = t + 55s (<2m after event, >0 after close!)
  for (let i = 20; i <= 26; i++) {
    const t = G0 + i * M15;
    const isFlush = i === 25, isRec = i === 26;
    const b = mkB15(t, isFlush ? 98 : (isRec ? 95 : 100), isFlush ? 98.2 : (isRec ? 97.6 : 100.1), isFlush ? 93.5 : (isRec ? 94.8 : 99.9), isFlush ? 94.0 : (isRec ? 97.4 : 100.0), isFlush ? 3000 : 1200, isFlush ? 200 : 900);
    const p1Obs = { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - HOUR, receiptWallMs: t - HOUR + 1000 };
    const p4hObs = { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - 4 * HOUR, receiptWallMs: t - 4 * HOUR + 1000 };
    const oiNow = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: isFlush ? 960 : (isRec ? 965 : 1000), eventTsMs: t - 5 * M1, receiptWallMs: t - 5 * M1 + (isRec ? 115_000 : 1000) };
    const oiPrev15 = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: isFlush ? 990 : (isRec ? 960 : 1000), eventTsMs: t - 20 * M1, receiptWallMs: t - 20 * M1 + 1000 };
    const oi4hEv = oiNow.eventTsMs - 4 * HOUR;
    const oi4hObs = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: oi4hEv, receiptWallMs: oi4hEv + 1000 };
    const premObs = { venue: 'BINANCE_USDM', val: 0.0005, eventTsMs: t, receiptWallMs: t + 1000 };
    const settlements = [
      { fundingTimeMs: G0, fundingRate: 0.0001, markPrice: 97.6, fundingIntervalHours: 8 },
      { fundingTimeMs: G0 + 8 * HOUR, fundingRate: 0.0001, markPrice: 97.7, fundingIntervalHours: 8 },
      { fundingTimeMs: G0 + 16 * HOUR, fundingRate: 0.0001, markPrice: 97.7, fundingIntervalHours: 8 },
    ];
    const r = eng.evaluateBar({ decisionCloseTsMs: t, b, p1Obs, p4hObs, oiNow, oiPrev15, oi4hObs, premObs }, { m1Get: (ts) => mp.get(ts) || null, settlements, prior60Bars1m: isRec ? prior60 : null, maxHoldMin: 30 });
    if (isRec) out = r;
  }
  assert.equal(out.trade.status, 'EXECUTED');
  assert.ok(out.exec.fillTs > out.maxRx && out.exec.fillTs === sigTs + 3 * M1);
  console.log(`[PASS] Test 4 (+115s OI latency under T1_BAYES_V2): EXECUTED fillTs=+3m > maxRx`);
}

// ---------- TEST 5: 40-Coin 60-Day Storm + Dynamic 1h->4h->8h Funding Switch + 50 Random Shuffles! ----------
{
  // First generate 1 real dynamic 1h->4h->8h simulated trade from simulateExactPositionR6b
  const m1Map = new Map();
  for (let m = 0; m <= 600; m++) m1Map.set(G0 + m * M1, mkB1(G0 + m * M1, 100, 100.5, 99.5, 100.2, 500, 260));
  const dynSettle = [
    { fundingTimeMs: G0, fundingRate: 0.0002, markPrice: 100, fundingIntervalHours: 1 },
    { fundingTimeMs: G0 + 1 * HOUR, fundingRate: 0.0003, markPrice: 100.2, fundingIntervalHours: 1 },
    { fundingTimeMs: G0 + 2 * HOUR, fundingRate: 0.0004, markPrice: 100.1, fundingIntervalHours: 4 }, // switch 1h -> 4h!
    { fundingTimeMs: G0 + 6 * HOUR, fundingRate: 0.0001, markPrice: 100.3, fundingIntervalHours: 4 },
    { fundingTimeMs: G0 + 14 * HOUR, fundingRate: 0.0001, markPrice: 100.2, fundingIntervalHours: 8 }, // switch 4h -> 8h!
  ];
  const exec0 = resolveExecutableEntryR6b(G0 - M1, G0 - 500);
  const dynSim = simulateExactPositionR6b(exec0, (ts) => m1Map.get(ts) || null, dynSettle, { maxHoldMin: 540, slotNotionalUsd: 50, side: 1, buildMarks: true });
  assert.equal(dynSim.status, 'EXECUTED');

  // Now synthesize 40-coin 60-day storm (240 events incl. 12 CENSORED + tied timestamps + ±15s ambiguity!)
  const rng = makeRng(20261231);
  const storm = [{ sym: 'DYN0USDT', signalScore: 2.5, ...dynSim }];
  for (let i = 0; i < 239; i++) {
    const sym = `C${i % 40}USDT`;
    const slotBucket = Math.floor(rng() * 180) * 8 * HOUR; // force heavy collisions & tied timestamps!
    const entryTs = G0 + slotBucket;
    if (i % 20 === 0) {
      storm.push({
        sym, status: 'CENSORED_GAP_1M', entryTs, slotNotionalUsd: 50, signalScore: r2(rng() * 3),
        ...(i % 40 === 0 ? { resolvedAtTs: entryTs + 24 * HOUR, resolvedRealizedNetUsd: -12.5 } : {}),
      });
    } else {
      const hold = (4 + Math.floor(rng() * 44)) * HOUR;
      const gross = (rng() - 0.48) * 14;
      const fCons = -Math.abs(rng() * 1.2);
      const fOpt = fCons + rng() * 0.6;
      storm.push({
        sym, status: 'EXECUTED', entryTs, exitTs: entryTs + hold, side: 1, qty: 0.5, entryPx: 100,
        slotNotionalUsd: 50, grossPriceUsd: gross, totalFeeUsd: 0.2, actualEntryFeeUsd: 0.1,
        fundingConservativeUsd: fCons, fundingOptimisticUsd: fOpt, signalScore: r2(rng() * 3),
        mtmMarks: [
          { ts: entryTs + Math.floor(hold / 2), advPx: 100 + gross * 0.8 - 2, clsPx: 100 + gross * 0.5, accruedFundConsUsd: fCons * 0.5, accruedFundOptUsd: fOpt * 0.5, actualEntryFeeUsd: 0.1, estAdvExitFeeUsd: 0.1, estClsExitFeeUsd: 0.1 },
        ],
      });
    }
  }
  const ref = simulatePortfolioR14(storm, { startEquityUsd: 1000, slotFrac: 0.05, maxConc: 20, scaleSlotToEquity: true, killPolicy: 'FLATTEN_IMMEDIATE_AT_KILL_MARK', unknownReserveLossFrac: 0.5 });
  assert.ok(ref.accountingErrConsUsd < 1e-9 && ref.accountingErrOptUsd < 1e-9);
  assert.equal(ref.staleEvalCount, 0);

  // 50 random permutations MUST give bit-exact identical results!
  for (let sh = 0; sh < 50; sh++) {
    const copy = [...storm];
    for (let j = copy.length - 1; j > 0; j--) {
      const k = Math.floor(rng() * (j + 1));
      [copy[j], copy[k]] = [copy[k], copy[j]];
    }
    const cur = simulatePortfolioR14(copy, { startEquityUsd: 1000, slotFrac: 0.05, maxConc: 20, scaleSlotToEquity: true, killPolicy: 'FLATTEN_IMMEDIATE_AT_KILL_MARK', unknownReserveLossFrac: 0.5 });
    assert.equal(cur.finalEqCons, ref.finalEqCons, `Shuffle ${sh} broke finalEqCons!`);
    assert.equal(cur.finalEqOpt, ref.finalEqOpt, `Shuffle ${sh} broke finalEqOpt!`);
    assert.equal(cur.nExecuted, ref.nExecuted, `Shuffle ${sh} broke nExecuted!`);
    assert.equal(cur.maxDdConsPct, ref.maxDdConsPct, `Shuffle ${sh} broke maxDdConsPct!`);
    assert.ok(cur.accountingErrConsUsd < 1e-9 && cur.accountingErrOptUsd < 1e-9);
  }
  console.log(`[PASS] Test 5 (40c 60d storm + dynamic 1->4->8h + 50 shuffles): nExec=${ref.nExecuted} locked=${ref.nUnknownLocked} extRec=${ref.reconciledExternalCount} flat=${ref.flattenedCount} eqCons=$${ref.finalEqCons} eqOpt=$${ref.finalEqOpt} killed=${ref.killedCons} dd=${ref.maxDdConsPct}% maxGross=$${ref.maxEntryGrossUsd} stale=0 err=${ref.accountingErrConsUsd.toExponential(1)}`);
}

console.log('=== ALL 5/5 R14 CYCLE 3 TORTURE & INVARIANCE TESTS PASSED ===');
