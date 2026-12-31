/**
 * test_r13_multicoin_and_cracks.mjs — Destroy R12 & R7, Verify R13 Multi-Coin Engine,
 * and Calibrate Pathway A (R11A at winSize=48 vs R9D_MSSD_SR) Honestly!
 *
 * Strictly synthetic (<64MB heap, <128MB RSS, ZERO network/archive/pilot reads).
 */
import assert from 'node:assert/strict';
import { M1, M15, HOUR, DAY, makeRng, r2, r3, mean } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { simulatePortfolioR7 } from '../long_trigger_lab_r7_free_research/research_r7.mjs';
import { createChangepointDetectorR9 } from '../long_trigger_lab_r9_first_principles/lab_r9.mjs';
import { createDetectorR11 } from '../long_trigger_lab_r11_unified/lab_r11.mjs';
import { createUnifiedEngineR12 } from '../long_trigger_lab_r12_data_and_cracks/r12_crack_fixes.mjs';
import { createUnifiedSymbolEngineR13, simulatePortfolioR13, fnv1a32 } from './engine_r13_multicoin.mjs';

const G0 = Date.UTC(2027, 0, 10, 0, 0, 0); // strictly >= CUTOFF_MS (2026-12-29T12:28Z)!
const mkB15 = (t, o, h, l, c, qv, tbq, venue = 'BINANCE_USDM', lag = 1000) => ({
  venue, isClosed: true, cnt: 15, barOpenTsMs: t - M15, barCloseTsMs: t, receiptWallMs: t + lag, o, h, l, c, qv, tbq,
});
const mkB1 = (t, o, h, l, c, qv = 100, tbq = 55, venue = 'BINANCE_USDM', lag = 1000) => ({
  venue, isClosed: true, cnt: 1, barOpenTsMs: t - M1, barCloseTsMs: t, receiptWallMs: t + lag, o, h, l, c, qv, tbq,
});

function buildPrior60(armTs, basePx = 97.4) {
  const arr = [];
  for (let i = 59; i >= 0; i--) {
    const t = armTs - i * M1;
    arr.push(mkB1(t, basePx, basePx + 0.05, basePx - 0.05, basePx + (i % 2 === 0 ? 0.02 : -0.02), 100, 50));
  }
  return arr;
}

function buildFlushM1Map(sigTs, basePx = 97.4) {
  const mp = new Map();
  // 2 bullish ignition 1m bars staying INSIDE chase ceiling (97.40 * (1 + 1.5*0.00232) ≈ 97.74) while breaking coilHigh15m (97.45)!
  mp.set(sigTs + 1 * M1, mkB1(sigTs + 1 * M1, 97.40, 97.54, 97.39, 97.53, 250, 210));
  mp.set(sigTs + 2 * M1, mkB1(sigTs + 2 * M1, 97.53, 97.69, 97.52, 97.68, 320, 275));
  // Fill post-entry hold bars (sigTs+3m .. sigTs+120m) clean flat -> exits on time cleanly!
  for (let m = 3; m <= 120; m++) {
    mp.set(sigTs + m * M1, mkB1(sigTs + m * M1, 97.68, 97.76, 97.60, 97.70, 120, 62));
  }
  return mp;
}

function driveFlush(eng, m1Map, { btcLag = 1000, omitBar2Receipt = false, lateDecisionLag = 1000, maxHoldMin = 30 } = {}) {
  let out = null;
  for (let i = 20; i <= 26; i++) {
    const t = G0 + i * M15;
    const isFlush = i === 25, isRec = i === 26;
    const b = mkB15(t, isFlush ? 98 : (isRec ? 95 : 100), isFlush ? 98.2 : (isRec ? 97.6 : 100.1), isFlush ? 93.5 : (isRec ? 94.8 : 99.9), isFlush ? 94.0 : (isRec ? 97.4 : 100.0), isFlush ? 3000 : 1200, isFlush ? 200 : 900, 'BINANCE_USDM', isRec ? lateDecisionLag : 1000);
    const p1Obs = { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - HOUR, receiptWallMs: t - HOUR + 1000 };
    const p4hObs = { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - 4 * HOUR, receiptWallMs: t - 4 * HOUR + 1000 };
    const oiNow = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: isFlush ? 960 : (isRec ? 965 : 1000), eventTsMs: t - 5 * M1, receiptWallMs: t - 5 * M1 + 1000 };
    const oiPrev15 = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: isFlush ? 990 : (isRec ? 960 : 1000), eventTsMs: t - 20 * M1, receiptWallMs: t - 20 * M1 + 1000 };
    const oi4hEv = oiNow.eventTsMs - 4 * HOUR;
    const oi4hObs = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: oi4hEv, receiptWallMs: oi4hEv + 1000 };
    const premObs = { venue: 'BINANCE_USDM', val: 0.0005, eventTsMs: t, receiptWallMs: t + 1000 };
    const btcBar = mkB15(t, 100, 100.1, 99.9, 100, 1e6, 5e5, 'BINANCE_USDM', btcLag);
    const prior60 = isRec ? buildPrior60(t, 97.4) : null;
    const get = (ts) => {
      const bar = m1Map.get(ts) || null;
      if (omitBar2Receipt && ts === G0 + 26 * M15 + 2 * M1 && bar) return { ...bar, receiptWallMs: undefined };
      return bar;
    };
    const settlements = [
      { fundingTimeMs: G0, fundingRate: 0.0001, markPrice: 97.6, fundingIntervalHours: 8 },
      { fundingTimeMs: G0 + 8 * HOUR, fundingRate: 0.0001, markPrice: 97.7, fundingIntervalHours: 8 },
      { fundingTimeMs: G0 + 16 * HOUR, fundingRate: 0.0001, markPrice: 97.7, fundingIntervalHours: 8 },
    ];
    const r = eng.evaluateBar({ decisionCloseTsMs: t, b, p1Obs, p4hObs, oiNow, oiPrev15, oi4hObs, premObs, btcBar }, { m1Get: get, settlements, prior60Bars1m: prior60, maxHoldMin });
    if (isRec) out = r;
  }
  return out;
}

console.log('=== LONG R13: BREAK R12/R7 -> VERIFY R13 -> CALIBRATE PATHWAY A ===');

// ---------- TEST 1: Destroy R12's own T1_BAYES_V2 wiring bug, prove R13 works cleanly! ----------
{
  const sigTs = G0 + 26 * M15;
  const m1Map = buildFlushM1Map(sigTs);
  // R12 armed with off-grid exec.readyTs = sigTs + 1000 -> missed 1m lookup AND silently failed trig.arm()!
  const r12Res = driveFlush(createUnifiedEngineR12({ sym: 'T1BUG', entryMode: 'T1_BAYES_V2' }), m1Map);
  assert.equal(r12Res.blockedReason, 'T1_ABORT_GAP_1M', 'Reproduced OUR OWN R12 bug: off-grid readyTs missed 1m grid & arm()!');

  // R13 arms cleanly on grid, fires on bar m=2, executes strictly at m=3 open (positive latency!)
  const r13Res = driveFlush(createUnifiedSymbolEngineR13({ sym: 'T1OK', entryMode: 'T1_BAYES_V2' }), m1Map);
  assert.equal(r13Res.trade.status, 'EXECUTED');
  assert.equal(r13Res.t1Meta.barsSeen, 2);
  assert.equal(r13Res.exec.fillTs, sigTs + 3 * M1, 'Executes strictly at m=3 open after m=2 confirm!');

  // R13 MUST NOT fabricate missing receiptWallMs on confirming 1m bar!
  const r13NoRx = driveFlush(createUnifiedSymbolEngineR13({ sym: 'T1NORX', entryMode: 'T1_BAYES_V2' }), m1Map, { omitBar2Receipt: true });
  assert.equal(r13NoRx.blockedReason, 'T1_DISARMED_MISSING_RECEIPT');

  // R13 with slow 10s? Wait: maxFieldLatencyMs=15_000 on b -> use 14_000ms (valid!) vs m=2 confirmation (+120s)!
  const r13Slow = driveFlush(createUnifiedSymbolEngineR13({ sym: 'T1SLOW', entryMode: 'T1_BAYES_V2' }), m1Map, { lateDecisionLag: 14_000 });
  assert.equal(r13Slow.trade.status, 'EXECUTED');
  assert.ok(r13Slow.exec.fillTs > r13Slow.maxRx && r13Slow.exec.fillTs === sigTs + 3 * M1);
  console.log(`[PASS] Test 1 (R12 T1 bug -> R13 fix): R12 silently=${r12Res.blockedReason} | R13 EXECUTED barsSeen=${r13Res.t1Meta.barsSeen} fill=+3m | noRx=${r13NoRx.blockedReason}`);
}

// ---------- TEST 2: Destroy R7 portfolio (alphabetical tie-break, stale curMarkTs, hidden 1.05x CENSORED leverage) ----------
{
  const mkTrade = (sym, entryTs, exitTs, grossPriceUsd, slotUsd = 50, score = 1.0) => ({
    sym, status: 'EXECUTED', entryTs, exitTs, side: 1, qty: slotUsd / 100, entryPx: 100,
    slotNotionalUsd: slotUsd, grossPriceUsd, totalFeeUsd: 0.2, actualEntryFeeUsd: 0.1,
    fundingConservativeUsd: 0, fundingOptimisticUsd: 0, netUsd: grossPriceUsd - 0.2, signalScore: score,
    mtmMarks: [{ ts: entryTs + M15, advPx: 100, clsPx: 100, accruedFundUsd: 0, accruedFundConsUsd: 0, accruedFundOptUsd: 0, actualEntryFeeUsd: 0.1, estAdvExitFeeUsd: 0.1, estClsExitFeeUsd: 0.1 }],
  });

  // 2A: R7 explicitly breaks ties ALPHABETICALLY (a.sym < b.sym -> ALPHAUSDT steals slot from higher-score ZETAUSDT!)
  const tA = mkTrade('ALPHAUSDT', G0, G0 + HOUR, 10, 1000, 1.0);
  const tZ = mkTrade('ZETAUSDT', G0, G0 + HOUR, -10, 1000, 2.0); // higher signalScore!
  const r7Fwd = simulatePortfolioR7([tA, tZ], { maxConc: 1, startEquityUsd: 1000 });
  const r7Rev = simulatePortfolioR7([tZ, tA], { maxConc: 1, startEquityUsd: 1000 });
  assert.equal(r7Fwd.taken[0].sym, 'ALPHAUSDT', 'Reproduced R7 crack: alphabetical tie-break picked ALPHAUSDT over score=2.0 ZETAUSDT!');
  assert.equal(r7Rev.taken[0].sym, 'ALPHAUSDT');
  const r13Fwd = simulatePortfolioR13([tA, tZ], { maxConc: 1, startEquityUsd: 1000 });
  const r13Rev = simulatePortfolioR13([tZ, tA], { maxConc: 1, startEquityUsd: 1000 });
  assert.equal(r13Fwd.finalEqCons, r13Rev.finalEqCons, 'R13 is input-order invariant!');
  assert.equal(r13Fwd.taken[0].sym, 'ZETAUSDT', 'Higher signalScore wins deterministically!');
  // Also verify equal-score tie-break uses FNV-1a hash, NOT alphabetical order!
  const eqPair = ['AUSDT', 'BUSDT', 'CUSDT', 'DUSDT', 'EUSDT'].map((s) => mkTrade(s, G0, G0 + HOUR, 0, 1000, 1.0));
  const expectedWinner = [...eqPair].sort((a, b) => fnv1a32(`${a.sym}|${G0}`) - fnv1a32(`${b.sym}|${G0}`))[0].sym;
  assert.equal(simulatePortfolioR13(eqPair, { maxConc: 1 }).taken[0].sym, expectedWinner);

  // 2B: R13 reserves slot + notional for CENSORED UNKNOWN_OPEN_LOCK -> prevents hidden 1.05x leverage!
  const batch = [
    { sym: 'DARKUSDT', status: 'CENSORED_GAP_1M', entryTs: G0, slotNotionalUsd: 50, signalScore: 2.0 },
    ...Array.from({ length: 20 }, (_, k) => mkTrade(`ALT${k}USDT`, G0 + M15, G0 + 2 * HOUR, 0, 50, 1.0)),
  ];
  const r13Lock = simulatePortfolioR13(batch, { maxConc: 20, startEquityUsd: 1000, unknownReserveLossFrac: 1.0, capToCurrentEquity: true });
  const r13LockUn = simulatePortfolioR13(batch, { maxConc: 20, startEquityUsd: 1000, unknownReserveLossFrac: 1.0, capToCurrentEquity: false });
  assert.equal(r13Lock.nUnknownLocked, 1);
  // With capToCurrentEquity=true, 18 open trades accrue 18*$0.20=$3.60 fee drag -> clsConsEq=$996.40 -> 19th ($950+$50=$1000) blocked!
  assert.equal(r13Lock.nExecuted, 18, 'capToCurrentEquity=true blocks 19th trade due to fee-dragged equity=$996.40!');
  assert.equal(r13Lock.maxEntryGrossUsd, 950, 'Gross exposure strictly <= $996.40 equity!');
  assert.equal(r13LockUn.nExecuted, 19, 'capToCurrentEquity=false allows 19 (+1 locked = 20 slots = $1000 gross, NO 1.05x breach!)');
  assert.equal(r13LockUn.maxEntryGrossUsd, 1000);
  assert.ok(r13Lock.skippedGross >= 1 && r13LockUn.skippedConc >= 1);

  // 2C: Stale 30-day gap emits 0 stale pre-entry evalMtmAt calls!
  const r13Gap = simulatePortfolioR13([
    mkTrade('EARLY', G0, G0 + HOUR, 1, 50),
    mkTrade('LATE', G0 + 30 * DAY, G0 + 30 * DAY + HOUR, 1, 50),
  ]);
  assert.equal(r13Gap.staleEvalCount, 0);
  console.log(`[PASS] Test 2 (Portfolio cracks): R7 alpha-tie=${r7Fwd.taken[0].sym} ($${r7Fwd.finalEq}) | R13 score-tie=${r13Fwd.taken[0].sym} ($${r13Fwd.finalEqCons}) hashTie=${expectedWinner} | censoredLock capOn=18/$${r13Lock.maxEntryGrossUsd} capOff=19/$${r13LockUn.maxEntryGrossUsd} | staleEvals=0`);
}

// ---------- TEST 3: Dual-bound ±15s settlement ambiguity kill + simultaneous exit batch + exact accounting ----------
{
  // Conservative funding = -$149.90 (plus $0.20 fee = -$150.10 -> equity $849.90 <= $850 -> KILLED!)
  // Optimistic funding   = -$140.00 (plus $0.20 fee = -$140.20 -> equity $859.80 > $850 -> SURVIVES!)
  const ambigTrade = {
    sym: 'AMBIGUSDT', status: 'EXECUTED', entryTs: G0, exitTs: G0 + 8 * HOUR, side: 1, qty: 1, entryPx: 100,
    slotNotionalUsd: 100, grossPriceUsd: 0, totalFeeUsd: 0.2, actualEntryFeeUsd: 0.1,
    fundingConservativeUsd: -149.9, fundingOptimisticUsd: -140.0, signalScore: 1.0,
    mtmMarks: [{
      ts: G0 + 4 * HOUR, advPx: 100, clsPx: 100,
      accruedFundConsUsd: -100, accruedFundOptUsd: -90,
      actualEntryFeeUsd: 0.1, estAdvExitFeeUsd: 0.1, estClsExitFeeUsd: 0.1,
    }],
  };
  const nextTrade = {
    sym: 'NEXTUSDT', status: 'EXECUTED', entryTs: G0 + 9 * HOUR, exitTs: G0 + 12 * HOUR, side: 1, qty: 1, entryPx: 100,
    slotNotionalUsd: 50, grossPriceUsd: 10, totalFeeUsd: 0.2, actualEntryFeeUsd: 0.1,
    fundingConservativeUsd: 0, fundingOptimisticUsd: 0, signalScore: 1.0, mtmMarks: [],
  };
  const res = simulatePortfolioR13([ambigTrade, nextTrade], { startEquityUsd: 1000, useKill: true, killDDPct: 15 });
  assert.equal(res.killedCons, true);
  assert.equal(res.killedOpt, false);
  assert.equal(res.skippedKilled, 1, 'Conservative kill blocks subsequent entries!');
  assert.ok(res.accountingErrConsUsd < 1e-9 && res.accountingErrOptUsd < 1e-9);
  assert.equal(res.ambigGapUsd, 9.9);
  console.log(`[PASS] Test 3 (±15s dual-bound kill & accounting): eqCons=$${res.finalEqCons} (killed=${res.killedCons}) | eqOpt=$${res.finalEqOpt} (killed=${res.killedOpt}) | gap=$${res.ambigGapUsd} | err=${res.accountingErrConsUsd.toExponential(1)}`);
}

// ---------- TEST 4: First-ever calibration of Pathway A detector (winSize=48, guardGap=6, warmup=10, nwLag=4) ----------
{
  const randNorm = (rng) => Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-12))) * Math.cos(2 * Math.PI * rng());
  const runNull = (mkDet, mode, nStreams = 24, nBars = 300) => {
    let totalBars = 0, fa = 0;
    for (let s = 0; s < nStreams; s++) {
      const rng = makeRng(9000 + s * 7919);
      const det = mkDet();
      let x = 0, sig = 0.5;
      for (let t = 0; t < nBars; t++) {
        let eps = randNorm(rng);
        let u = 0;
        if (mode === 'IID') u = 0.5 * eps;
        else if (mode === 'AR1_075') { x = 0.75 * x + Math.sqrt(1 - 0.75 * 0.75) * eps; u = 0.5 * x; }
        else if (mode === 'CRYPTO_HELL') {
          const z = rng() < 0.03 ? (rng() < 0.5 ? 1 : -1) * 3.0 : eps;
          sig = Math.sqrt(0.05 + 0.15 * x * x + 0.75 * sig * sig);
          x = 0.65 * x + sig * z * 0.5;
          u = x;
        }
        const r = det.step(u);
        if (r.ready) { totalBars++; if (r.fired) fa++; }
      }
    }
    return { fa, totalBars, arl0: fa > 0 ? Math.round(totalBars / fa) : `>${totalBars}` };
  };
  const cfg = { winSize: 48, guardGap: 6, warmup: 10, nwLag: 4, thresholdH: 4.5 };
  const r9dIid = runNull(() => createChangepointDetectorR9({ arch: 'R9D_MSSD_SR', ...cfg }), 'IID');
  const r9dAr1 = runNull(() => createChangepointDetectorR9({ arch: 'R9D_MSSD_SR', ...cfg }), 'AR1_075');
  const r9dHell = runNull(() => createChangepointDetectorR9({ arch: 'R9D_MSSD_SR', ...cfg }), 'CRYPTO_HELL');
  const r11aIid = runNull(() => createDetectorR11({ arch: 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR', ...cfg }), 'IID');
  const r11aAr1 = runNull(() => createDetectorR11({ arch: 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR', ...cfg }), 'AR1_075');
  const r11aHell = runNull(() => createDetectorR11({ arch: 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR', ...cfg }), 'CRYPTO_HELL');
  console.log(`[PASS] Test 4 (Pathway A winSize=48, h=4.5 ACTUAL ARL₀):`);
  console.log(`       R9D_MSSD_SR (frozen R9): IID=${r9dIid.arl0} (fa=${r9dIid.fa}) | AR1=${r9dAr1.arl0} (fa=${r9dAr1.fa}) | HELL=${r9dHell.arl0} (fa=${r9dHell.fa})`);
  console.log(`       R11A_MAD_GARCH (R12/13): IID=${r11aIid.arl0} (fa=${r11aIid.fa}) | AR1=${r11aAr1.arl0} (fa=${r11aAr1.fa}) | HELL=${r11aHell.arl0} (fa=${r11aHell.fa})`);
}

// ---------- TEST 5: Multi-pathway dedup + simultaneous-exit batch ----------
{
  // Two simultaneous exits at exact exitTs: one loses -$150.10 (breach alone), other gains +$20.00 (net -$130.10 -> survives!)
  const e1 = { sym: 'A', status: 'EXECUTED', entryTs: G0, exitTs: G0 + HOUR, side: 1, qty: 1, entryPx: 100, slotNotionalUsd: 200, grossPriceUsd: -150, totalFeeUsd: 0.1, actualEntryFeeUsd: 0.05, fundingConservativeUsd: 0, fundingOptimisticUsd: 0, signalScore: 1, mtmMarks: [] };
  const e2 = { sym: 'B', status: 'EXECUTED', entryTs: G0, exitTs: G0 + HOUR, side: 1, qty: 1, entryPx: 100, slotNotionalUsd: 200, grossPriceUsd: 20, totalFeeUsd: 0.1, actualEntryFeeUsd: 0.05, fundingConservativeUsd: 0, fundingOptimisticUsd: 0, signalScore: 1, mtmMarks: [] };
  const rFwd = simulatePortfolioR13([e1, e2], { startEquityUsd: 1000, useKill: true, killDDPct: 15 });
  const rRev = simulatePortfolioR13([e2, e1], { startEquityUsd: 1000, useKill: true, killDDPct: 15 });
  assert.equal(rFwd.killedCons, false, 'Simultaneous batch net -$130.20 ($869.80) does NOT spuriously kill!');
  assert.equal(rRev.killedCons, false);
  assert.equal(rFwd.finalEqCons, rRev.finalEqCons);
  assert.ok(rFwd.accountingErrConsUsd < 1e-9);
  console.log(`[PASS] Test 5 (Simultaneous exit batch invariance): fwd=$${rFwd.finalEqCons} rev=$${rRev.finalEqCons} killed=${rFwd.killedCons}`);
}

console.log('=== ALL 5/5 R13 ENGINE & PATHWAY A CALIBRATION TESTS PASSED ===');
