/**
 * test_long_r8_machine.mjs — Destroy R7 -> Build & Torture R8 -> Pass-2 Self-Destruction Probe
 * SYNTHETIC FIXTURES ONLY (NO ARCHIVE/MARKET/PILOT DATA — NOT MARKET PROOF!).
 * Run: /usr/bin/time -l nice -n 15 node --max-old-space-size=64 research/vanilla_timing_lab/long_trigger_lab_r8_machine/test_long_r8_machine.mjs
 */
import assert from 'node:assert/strict';
import * as R7 from '../long_trigger_lab_r7_free_research/research_r7.mjs';
import {
  M1, M15, HOUR, CUTOFF_MS,
  validateOhlcFlowBar, validateOiPair, validatePremObs, validatePrior1mBaseline,
  computeNeweyWestVar, siegmundCusumThreshold, createStandaloneNwHuberCusum,
  createNwCusumKyleSignalV2, createBayesIgnitionTriggerV2, evaluateMachineR8,
} from './machine_r8.mjs';

const G0 = Math.ceil((CUTOFF_MS + 4 * HOUR) / M15) * M15;
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`PASS [${passed}] ${name}`); };

const makeRng = (seed) => {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
};
const randNorm = (rng) => {
  const u1 = Math.max(1e-12, rng()), u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
};

const mk1m = (closeTs, o = 100, h = 100.12, l = 99.88, c = 100.04, qv = 1000, tbq = 520, venue = 'BINANCE_USDM', lag = 1000) => ({
  venue, isClosed: true, barOpenTsMs: closeTs - M1, barCloseTsMs: closeTs, receiptWallMs: closeTs + lag,
  o, h, l, c, qv, tbq,
});
const mk60 = (armTs, venue = 'BINANCE_USDM') => Array.from({ length: 60 }, (_, i) => {
  const ct = armTs - (59 - i) * M1;
  return mk1m(ct, 100, 100.12, 99.88, i % 2 === 0 ? 100.05 : 99.95, 1000, i % 2 === 0 ? 550 : 450, venue);
});
const mkR8Input = (t, o, c, qv, tbq, oiNowB, oiPrevB, prem, { scale = 1, lag = 1000, h = null, l = null, oiEventOff = -5 * M1, oiSpan = M15, premTsOff = 0 } = {}) => ({
  decisionCloseTsMs: t,
  b: {
    venue: 'BINANCE_USDM', isClosed: true, cnt: 15, barOpenTsMs: t - M15, barCloseTsMs: t, receiptWallMs: t + lag,
    o, h: h ?? Math.max(o, c) * 1.001, l: l ?? Math.min(o, c) * 0.999, c, qv: qv * scale, tbq: tbq * scale,
  },
  p1Obs: { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - HOUR, receiptWallMs: t - HOUR + lag },
  oiNow: { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: oiNowB * scale, eventTsMs: t + oiEventOff, receiptWallMs: t + oiEventOff + lag },
  oiPrev15: { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: oiPrevB * scale, eventTsMs: t + oiEventOff - oiSpan, receiptWallMs: t + oiEventOff - oiSpan + lag },
  premObs: { venue: 'BINANCE_USDM', val: prem, eventTsMs: t + premTsOff, receiptWallMs: t + premTsOff + lag },
});

// ---- 1. DESTROY R7 INPUT CHRONOLOGY & INTEGRITY -> PROVE R8 REJECTS ALL 5 EXPLOITS ----
test('DESTROY R7: reproduce 5 chronology/integrity exploits in R7 & confirm R8 rejects ALL 5', () => {
  // (a) Future OI (t + 10m) silently accepted by R7!
  const r7Sig = R7.createKyleSprtSignalR7({ sym: 'LEAKUSDT' });
  const r7FutOi = r7Sig.step({
    decisionCloseTsMs: G0,
    b: { cnt: 15, o: 100, c: 100.1, qv: 1000, tbq: 500, receiptWallMs: G0 + 1000 },
    p1: 100, // bare untimestamped p1!
    oiNow: { venue: 'BINANCE_USDM', oiBase: 1050, eventTsMs: G0 + 10 * M1, receiptWallMs: G0 + 10 * M1 + 1000 }, // FUTURE!
    oiPrev15: { venue: 'BINANCE_USDM', oiBase: 1000, eventTsMs: G0 - 5 * M1, receiptWallMs: G0 - 5 * M1 + 1000 },
    premClose: 0.0002, // bare untimestamped premClose!
  });
  assert.equal(r7FutOi.action, 'WARMUP', 'Confirmed R7 exploit: future OI + bare premClose + bare p1 accepted!');

  // R8 MUST reject future OI, OI spacing mismatch, bare/future prem, bare p1!
  assert.equal(validateOiPair(
    { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1050, eventTsMs: G0 + 10 * M1, receiptWallMs: G0 + 10 * M1 + 500 },
    { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: G0 - 5 * M1, receiptWallMs: G0 - 5 * M1 + 500 },
    { venue: 'BINANCE_USDM', decisionCloseTs: G0 },
  ).reason, 'OI_FUTURE_LEAK');
  assert.equal(validateOiPair(
    { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1050, eventTsMs: G0 - 5 * M1, receiptWallMs: G0 - 5 * M1 + 500 },
    { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: G0 - 50 * M1, receiptWallMs: G0 - 50 * M1 + 500 },
    { venue: 'BINANCE_USDM', decisionCloseTs: G0 },
  ).reason, 'OI_SPACING_MISMATCH');
  assert.equal(validatePremObs(0.0002, { venue: 'BINANCE_USDM', decisionCloseTs: G0 }).reason, 'PREM_UNTIMESTAMPED_OR_MISSING');
  assert.equal(validatePremObs({ venue: 'BINANCE_USDM', val: 0.0002, eventTsMs: G0 + M1, receiptWallMs: G0 + M1 + 500 }, { venue: 'BINANCE_USDM', decisionCloseTs: G0 }).reason, 'PREM_FUTURE_LEAK');

  // (b) Untimestamped prior60Bars1m accepted by R7 arm(), AND skipped 15m gap + h<l OHLC accepted by R7 step()!
  const r7Trig = R7.createMicroHazardTriggerR7();
  const bare60 = Array.from({ length: 60 }, () => ({ o: 100, h: 100.1, l: 99.9, c: 100, qv: 1000, tbq: 500 }));
  assert.equal(r7Trig.arm({ armTsMs: G0, armPx: 100, prior60Bars1m: bare60 }).armed, true, 'Confirmed R7 exploit: untimestamped baseline accepted!');
  const r7Gap = r7Trig.step({ venue: 'BINANCE_USDM', barCloseTsMs: G0 + 15 * M1, receiptWallMs: G0 + 15 * M1 + 500, o: 100, h: 99, l: 101, c: 100, qv: 1000, tbq: 1500 });
  assert.equal(r7Gap.action, 'WAIT_IN_COIL', 'Confirmed R7 exploit: skipped 15m gap + h<l + tbq>qv accepted!');

  // R8 MUST reject untimestamped baseline, skipped gap, h<l, tbq>qv!
  assert.equal(validatePrior1mBaseline(bare60, { venue: 'BINANCE_USDM', armTsMs: G0 }).ok, false);
  assert.equal(validateOhlcFlowBar(mk1m(G0 + M1, 100, 99, 101, 100, 1000, 500), { venue: 'BINANCE_USDM', expectedCloseTs: G0 + M1, durationMs: M1 }).reason, 'BAR_OHLC_INCONSISTENT');
  assert.equal(validateOhlcFlowBar(mk1m(G0 + M1, 100, 101, 99, 100, 1000, 1500), { venue: 'BINANCE_USDM', expectedCloseTs: G0 + M1, durationMs: M1 }).reason, 'BAR_FLOW_INCONSISTENT');
});

// ---- 2. DESTROY NAIVE WALD FALSE-ALARM CLAIM VS NW-HUBER PAGE-CUSUM ----
test('DESTROY NAIVE WALD: expose AR(1) & Student-t(3) false-alarm explosion vs NW-Huber ARL_0 calibration', () => {
  const rng = makeRng(202612298);
  const runWorld = (world, nStreams = 60, len = 400) => {
    let naiveFires = 0, nwFires = 0;
    const inflations = [];
    for (let s = 0; s < nStreams; s++) {
      const nw = createStandaloneNwHuberCusum({ targetArl0: 2000, mu1: 0.50, huberK: 2.0, winSize: 96, warmup: 24, nwLag: 10, mode: 'NW_HUBER' });
      const wd = createStandaloneNwHuberCusum({ mode: 'NAIVE_WALD_REF', mu1: 0.50, naiveThresholdA: Math.log(80), naiveSigma0: 0.50 });
      let x = 0;
      for (let t = 0; t < len; t++) {
        let u = 0;
        if (world === 'IID_GAUSS') u = 0.50 * randNorm(rng);
        else if (world === 'AR1_075') { const e = randNorm(rng); x = 0.75 * x + Math.sqrt(1 - 0.75 * 0.75) * e; u = 0.50 * x; }
        else if (world === 'STUDENT_T3') { const z = randNorm(rng); const c = randNorm(rng) ** 2 + randNorm(rng) ** 2 + randNorm(rng) ** 2; u = 0.50 * (z / Math.sqrt(Math.max(c, 0.05) / 3)) * 0.58; } // unit-var t(3)
        if (wd.step(u).fired) naiveFires++;
        const rNw = nw.step(u);
        if (rNw.fired) nwFires++;
        if (t === 200) inflations.push(rNw.inflation);
      }
    }
    const totBars = nStreams * len;
    const avgInf = inflations.reduce((a, b) => a + b, 0) / inflations.length;
    console.log(`  [CUSUM ${world}] naiveWald=${naiveFires} fires (ARL0≈${naiveFires ? Math.round(totBars / naiveFires) : '>24k'}) | nwHuber=${nwFires} fires (ARL0≈${nwFires ? Math.round(totBars / nwFires) : '>24k'}) | avgNW_infl=${avgInf.toFixed(2)}x`);
    return { naiveFires, nwFires, avgInf };
  };
  const wIid = runWorld('IID_GAUSS');
  const wAr = runWorld('AR1_075');
  const wT3 = runWorld('STUDENT_T3');
  // Naive Wald claimed alpha=0.01 yet fires MASSIVELY under infinite resettable CUSUM + AR(1)!
  assert.ok(wIid.naiveFires >= 50, `Expected naive Wald resettable CUSUM to fire heavily on i.i.d., got ${wIid.naiveFires}`);
  assert.ok(wAr.naiveFires > wIid.naiveFires * 2, `Expected AR(1) 0.75 to explode naive Wald fires!`);
  assert.ok(wAr.avgInf > 2.5, `Expected NW estimator to detect AR(1) variance inflation > 2.5x, got ${wAr.avgInf}`);
  assert.ok(wAr.nwFires < wAr.naiveFires * 0.25, `NW-Huber must slash AR(1) false alarms by >4x!`);
  assert.ok(wT3.nwFires < wT3.naiveFires * 0.25, `NW-Huber must slash Student-t(3) false alarms by >4x!`);
  // Power check (NOT dead/always-zero!): after 30 neutral bars, inject +0.60 shift + 0.5*N(0,1) noise -> measure mean detection delay!
  let detSum = 0, detHits = 0;
  for (let s = 0; s < 40; s++) {
    const nw = createStandaloneNwHuberCusum({ targetArl0: 2000, mu1: 0.50, huberK: 2.0, winSize: 96, warmup: 24, nwLag: 10, mode: 'NW_HUBER' });
    for (let t = 0; t < 30; t++) nw.step(0.50 * randNorm(rng));
    for (let d = 1; d <= 60; d++) {
      if (nw.step(0.60 + 0.50 * randNorm(rng)).fired) { detSum += d; detHits++; break; }
    }
  }
  console.log(`  [POWER CHECK +0.60 shift] nwHuber detected ${detHits}/40 within 60 bars (mean delay=${detHits ? (detSum / detHits).toFixed(1) : 'NA'} bars)`);
  assert.ok(detHits >= 20, `NW-Huber power too low: ${detHits}/40`);
});

// ---- 3. S_NW_CUSUM_KYLE_V2 MACHINE TORTURE + PASS-2 RANGE-EDGE SPOOF PROBE ----
test('S_NW_CUSUM_KYLE_V2: cost hurdle, spoof-wall, falling knife, true absorption & Pass-2 range-reversion probe', () => {
  const warm = (sig, basePx = 100, amp = 0.5, scale = 1) => {
    for (let i = 0; i < 14; i++) {
      const buy = i % 2 === 0;
      sig.step(mkR8Input(G0 + i * M15, basePx, buy ? basePx + amp : basePx - amp, 1000, buy ? 700 : 300, 1000, 1000, 0.0001, { scale }));
    }
  };
  // Low-vol dead coin: amp=0.03% -> sigma48h~0.42%, costHurdleZ = 0.55%/0.42% = 1.31 > 0.35 => SUPPRESSED_BY_COST_HURDLE!
  const dead = createNwCusumKyleSignalV2({ sym: 'DEADUSDT', maxCostHurdleZ: 0.35, targetArl0: 500 });
  warm(dead, 100, 0.03);
  let sawCostBlock = false;
  for (let i = 14; i < 45; i++) {
    const r = dead.step(mkR8Input(G0 + i * M15, 100, 99.995, 1300, 220, 1015, 1000, 0.0005));
    if (r.action === 'SUPPRESSED_BY_COST_HURDLE') sawCostBlock = true;
  }
  assert.equal(sawCostBlock, true, 'Expected low-vol dead coin to be blocked by Vol-Adjusted Cost Hurdle!');

  // Normal-vol spoof & falling knife => 0 fires; true trapped-short absorption => fires!
  const knife = createNwCusumKyleSignalV2({ sym: 'KNIFEUSDT', targetArl0: 500 });
  warm(knife, 100, 0.8);
  let knifeF = 0;
  for (let i = 14; i < 36; i++) if (knife.step(mkR8Input(G0 + i * M15, 100, 99.0, 1500, 150, 1030, 1000, -0.001)).action === 'ENTER_FIRST_EPISODE') knifeF++;
  assert.equal(knifeF, 0);

  const real = createNwCusumKyleSignalV2({ sym: 'ABSORPUSDT', targetArl0: 500 });
  warm(real, 100, 0.8);
  let firedAt = null;
  for (let i = 14; i < 36; i++) {
    const r = real.step(mkR8Input(G0 + i * M15, 100, 99.98, 1300, 220, 1015, 1000, 0.0005));
    if (r.action === 'ENTER_FIRST_EPISODE' && firedAt == null) firedAt = i;
  }
  assert.ok(firedAt != null && firedAt >= 17, `Expected sustained trapped-short absorption fire, got ${firedAt}`);

  // Pass-2 Honest Self-Destruction Probe: pure mean-reverting range bounce (heavy sells end GREEN with flat OI!)
  const rngBounce = createNwCusumKyleSignalV2({ sym: 'RANGEUSDT', targetArl0: 500 });
  warm(rngBounce, 100, 0.8);
  let rangeFires = 0;
  for (let i = 14; i < 40; i++) {
    const r = rngBounce.step(mkR8Input(G0 + i * M15, 100, 100.05, 1300, 250, 1000, 1000, 0.0001));
    if (r.action === 'ENTER_FIRST_EPISODE') rangeFires++;
  }
  console.log(`  [PASS-2 PROBE] Synthetic flat-OI range-edge sell-bounce false fires=${rangeFires} (disclosed honestly!)`);
});

// ---- 4. T_BAYES_IGNITION_V2: iceberg wick rejection, gap disarm, 2-bar real lift ----
test('T_BAYES_IGNITION_V2: rejects 1-tick iceberg wick & skipped 1m gap, fires 2-bar sustained lift post-receipt', () => {
  const b60 = mk60(G0);
  // Iceberg fakeout: big upper wick rejected (h=100.7, c=100.12 => CLV=0.194, zClv=-0.61)
  const ice = createBayesIgnitionTriggerV2();
  assert.equal(ice.arm({ armTsMs: G0, armPx: 100, prior60Bars1m: b60 }).armed, true);
  assert.equal(ice.step(mk1m(G0 + M1, 100, 100.7, 99.98, 100.12, 4000, 3200)).action, 'WAIT_IN_COIL');
  assert.equal(ice.step(mk1m(G0 + 2 * M1, 100.12, 100.75, 100.00, 100.13, 4000, 3200)).action, 'WAIT_IN_COIL');

  // Skipped 1m gap MUST disarm immediately!
  const gapT = createBayesIgnitionTriggerV2();
  gapT.arm({ armTsMs: G0, armPx: 100, prior60Bars1m: b60 });
  assert.equal(gapT.step(mk1m(G0 + 2 * M1)).action, 'DISARMED_SKIPPED_1M_GAP');
  assert.equal(gapT.isArmed(), false);

  // Sustained 2-bar clean lift above coilHigh15m=100.12 (CLV=0.88, q=+0.60, qv=3x)
  const okT = createBayesIgnitionTriggerV2();
  okT.arm({ armTsMs: G0, armPx: 100, prior60Bars1m: b60 });
  assert.equal(okT.step(mk1m(G0 + M1, 100.0, 100.28, 99.98, 100.25, 3000, 2400)).action, 'WAIT_IN_COIL'); // cannot fire in 1 bar!
  const b2 = okT.step(mk1m(G0 + 2 * M1, 100.25, 100.55, 100.22, 100.51, 3000, 2400, 'BINANCE_USDM', 1500));
  const b3 = b2.action === 'TRIGGER_FIRE_BAYES_IGNITION'
    ? b2
    : okT.step(mk1m(G0 + 3 * M1, 100.51, 100.72, 100.48, 100.69, 3000, 2400, 'BINANCE_USDM', 1500));
  assert.equal(b3.action, 'TRIGGER_FIRE_BAYES_IGNITION');
  assert.ok(b3.execTs > b3.readyTs && b3.leadSavedVsNext15mMin >= 11);
});

// ---- 5. "FEWER TRADES" MIRAGE & MANSKI BREAKDOWN FRONTIER ----
test('EVALUATOR R8: exposes "fewer trades = better avg%" mirage + tail sensitivity + breakdown frontier U*', () => {
  const eps = [];
  for (let i = 0; i < 200; i++) {
    eps.push({
      c00: { status: 'FILLED', dirNetPct: 0.50, predScore: 0.5, yOpp: i % 2 },
      // c10 trades only 10% as often (20 trades!) with HIGHER avg (+0.80% vs +0.50%!) -> 6.2x WORSE daily capital growth!
      c10: i < 20 ? { status: 'FILLED', dirNetPct: 0.80, predScore: 0.8, yOpp: 1 }
         : (i < 40 ? { status: 'CENSORED_MISSING' } : { status: 'SKIPPED_NO_SIGNAL' }),
      c01: { status: 'FILLED', dirNetPct: 0.50 },
      c11: i < 20 ? { status: 'FILLED', dirNetPct: 0.80 } : { status: 'SKIPPED_NO_SIGNAL' },
    });
  }
  const rep = evaluateMachineR8(eps, { horizonDays: 182.5, slotFrac: 0.05, avgHoldDays: 2.0 });
  assert.ok(rep.summaryByCell.c10.condFilledMeanPct > rep.summaryByCell.c00.condFilledMeanPct); // avg looks "better"
  assert.ok(rep.summaryByCell.c10.expDailyCapRetBps < rep.summaryByCell.c00.expDailyCapRetBps * 0.25, 'Daily capital return exposes fewer-trades mirage!');
  assert.equal(rep.complete4CellWH.algebraicErr, 0);
  assert.equal(rep.independentPrediction.newSignal.missingLabelOrScore, 180);
  assert.ok(rep.summaryByCell.c10.trimmedSensitivityIttHiByU.U100 > rep.summaryByCell.c10.trimmedSensitivityIttHiByU.U30);
  assert.ok(rep.breakdownFrontier_c10_UStarToBreakEvenPct < 0); // already >0 in sumFilled
});

console.log(`\nALL ${passed}/${passed} R8 DESTROY / REBUILD / PASS-2 PROBE TESTS PASSED (SYNTHETIC ONLY — NOT MARKET PROOF).`);
