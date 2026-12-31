/**
 * run_and_test_r9.mjs — Multi-Cycle First-Principles R9 Showdown & Torture Suite
 * SYNTHETIC / NUMERICAL EXPERIMENTS ONLY (ZERO ARCHIVE/MARKET/PILOT DATA — NOT MARKET PROOF!).
 * Run: /usr/bin/time -l nice -n 15 node --max-old-space-size=64 research/vanilla_timing_lab/long_trigger_lab_r9_first_principles/run_and_test_r9.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  M1, M15, HOUR, CUTOFF_MS, r2, r3, mean,
  createChangepointDetectorR9,
  createPathwayATrappedShortV3, createPathwayBFlushReclaimV1, createPathwayCDownsideBetaRsV1,
  evalAbandonedVolMom, createStopUtilityTriggerV3, R9_TRIAL_LEDGER,
} from './lab_r9.mjs';
import { createBayesIgnitionTriggerV2 } from '../long_trigger_lab_r8_machine/machine_r8.mjs';

const G0 = Math.ceil((CUTOFF_MS + 4 * HOUR) / M15) * M15;
const makeRng = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const randNorm = (rng) => Math.sqrt(-2 * Math.log(Math.max(1e-12, rng()))) * Math.cos(2 * Math.PI * rng());

// ===================== CYCLE 1: MATCHED-ARL0 CHANGEPOINT ABLATION =====================
const ARCHS = ['R8_CONTAM_CUSUM', 'R9A_LAGGED_CUSUM', 'R9B_LAGGED_SR', 'R9C_MULTISCALE_SR', 'R9D_MSSD_SR'];
const TARGET_ARL0 = 800; // target 1 false alarm per 800 bars (~8.3 days/coin) on IID_GAUSS null (seed 1001)

function evalNullFires(arch, h, seed, world, nStreams = 30, len = 400) {
  const rng = makeRng(seed);
  let fires = 0, readyBars = 0;
  for (let s = 0; s < nStreams; s++) {
    const det = createChangepointDetectorR9({ arch, thresholdH: h });
    let x = 0, gVar = 0.25;
    for (let t = 0; t < len; t++) {
      let u = 0;
      if (world === 'IID_GAUSS') u = 0.50 * randNorm(rng);
      else if (world === 'AR1_075') { x = 0.75 * x + Math.sqrt(1 - 0.75 * 0.75) * randNorm(rng); u = 0.50 * x; }
      else if (world === 'STUDENT_T3') { const z = randNorm(rng); const c = randNorm(rng) ** 2 + randNorm(rng) ** 2 + randNorm(rng) ** 2; u = 0.50 * (z / Math.sqrt(Math.max(c, 0.05) / 3)) * 0.58; }
      else if (world === 'GARCH_VOL_BURST') { const z = randNorm(rng); u = Math.sqrt(gVar) * z; gVar = Math.max(0.05, Math.min(2.5, 0.02 + 0.18 * u * u + 0.78 * gVar)); }
      const r = det.step(u);
      if (r.ready) { readyBars++; if (r.fired) fires++; }
    }
  }
  return { fires, readyBars, arl0: fires > 0 ? Math.round(readyBars / fires) : readyBars };
}

function calibrateH(arch) {
  let lo = 1.0, hi = 18.0;
  for (let it = 0; it < 10; it++) {
    const mid = (lo + hi) / 2;
    const { arl0 } = evalNullFires(arch, mid, 1001, 'IID_GAUSS', 24, 360);
    if (arl0 < TARGET_ARL0) lo = mid; else hi = mid;
  }
  return Number(((lo + hi) / 2).toFixed(3));
}

function evalSignal(arch, h, seed, scenario, nStreams = 60) {
  const rng = makeRng(seed);
  let hits = 0; const delays = [];
  const winLen = scenario === 'SLOW_GRIND_0_3' ? 80 : (scenario === 'TRANSIENT_1BAR_SPIKE_1_2' ? 20 : 40);
  for (let s = 0; s < nStreams; s++) {
    const det = createChangepointDetectorR9({ arch, thresholdH: h });
    for (let t = 0; t < 120; t++) det.step(0.50 * randNorm(rng)); // pure null pre-baseline
    for (let d = 1; d <= winLen; d++) {
      let shift = 0;
      if (scenario === 'FAST_SQUEEZE_1_0') shift = 1.0;
      else if (scenario === 'MEDIUM_BUILD_0_6') shift = 0.6;
      else if (scenario === 'SLOW_GRIND_0_3') shift = 0.3;
      else if (scenario === 'TRANSIENT_1BAR_SPIKE_1_2') shift = d === 1 ? 1.2 : 0;
      else if (scenario === 'DECAYING_8BAR_0_8') shift = d <= 8 ? 0.8 : 0;
      if (det.step(shift + 0.50 * randNorm(rng)).fired) { hits++; delays.push(d); break; }
    }
  }
  return { recallPct: r2((hits / nStreams) * 100), medDelay: delays.length ? [...delays].sort((a, b) => a - b)[delays.length >> 1] : null, meanDelay: delays.length ? r2(mean(delays)) : null };
}

console.log('=== CYCLE 1: MATCHED-ARL0 CHANGEPOINT ABLATION (null cal seed=1001, OOS eval seed=2002) ===');
const c1Results = {};
for (const arch of ARCHS) {
  const h = calibrateH(arch);
  const nulls = {};
  for (const w of ['IID_GAUSS', 'AR1_075', 'STUDENT_T3', 'GARCH_VOL_BURST']) nulls[w] = evalNullFires(arch, h, 2002, w, 30, 400);
  const sigs = {};
  for (const sc of ['FAST_SQUEEZE_1_0', 'MEDIUM_BUILD_0_6', 'SLOW_GRIND_0_3', 'TRANSIENT_1BAR_SPIKE_1_2', 'DECAYING_8BAR_0_8']) sigs[sc] = evalSignal(arch, h, 2002, sc, 60);
  c1Results[arch] = { h, nulls, sigs };
  console.log(`${arch.padEnd(20)} h=${h.toFixed(2)} | Null ARL0: IID=${nulls.IID_GAUSS.arl0} AR1=${nulls.AR1_075.arl0} t3=${nulls.STUDENT_T3.arl0} GARCH=${nulls.GARCH_VOL_BURST.arl0} | Sig rec/delay: FAST=${sigs.FAST_SQUEEZE_1_0.recallPct}%/${sigs.FAST_SQUEEZE_1_0.meanDelay} MED=${sigs.MEDIUM_BUILD_0_6.recallPct}%/${sigs.MEDIUM_BUILD_0_6.meanDelay} SLOW=${sigs.SLOW_GRIND_0_3.recallPct}%/${sigs.SLOW_GRIND_0_3.meanDelay} DEC8=${sigs.DECAYING_8BAR_0_8.recallPct}% FA_1BAR=${sigs.TRANSIENT_1BAR_SPIKE_1_2.recallPct}%`);
}

// ===================== CYCLE 2: 3 ORTHOGONAL PATHWAYS + ABANDONED VOL-MOM CONTROL =====================
console.log('\n=== CYCLE 2: 3 ORTHOGONAL PATHWAYS vs ARCHETYPES ===');
const mkB15 = (t, o, h, l, c, qv, tbq, lag = 1000) => ({
  venue: 'BINANCE_USDM', isClosed: true, cnt: 15, barOpenTsMs: t - M15, barCloseTsMs: t, receiptWallMs: t + lag, o, h, l, c, qv, tbq,
});
function runArchetype(name) {
  const pA = createPathwayATrappedShortV3({ sym: name, thresholdH: 4.5 });
  const pB = createPathwayBFlushReclaimV1({ sym: name });
  const pC = createPathwayCDownsideBetaRsV1({ sym: name });
  let fA = 0, fB = 0, fC = 0, fMom = 0;
  for (let i = 0; i < 60; i++) {
    const t = G0 + i * M15;
    let o = 100, c = 100, h = 100.2, l = 99.8, qv = 1000, tbq = 500, oiN = 1000, oiP = 1000, oi4h = 1000, p1 = 100, p4h = 100, prem = 0.0001;
    let btcO = 100, btcC = i % 2 === 0 ? 100.4 : 99.6; // alternating ±0.4% BTC bars
    if (i < 16) {
      // Warmup alternating balanced bars
      const up = i % 2 === 0;
      c = up ? 100.5 : 99.5; h = Math.max(o, c) + 0.1; l = Math.min(o, c) - 0.1; tbq = up ? 700 : 300;
    } else if (name === 'FLAT_OI_RANGE_BOUNCE') {
      c = 100.05; tbq = 220; qv = 1300; oiN = 1000; oiP = 1000; // flat OI!
    } else if (name === 'TRAPPED_SHORT_COIL') {
      c = 99.98; tbq = 220; qv = 1300; oiN = 1015; oiP = 1000; prem = 0.0005;
    } else if (name === 'LIQUIDATION_FLUSH_RECLAIM') {
      if (i === 25) { o = 98; l = 93.5; h = 98.2; c = 94.0; p4h = 100; oiN = 960; oiP = 990; oi4h = 1000; tbq = 200; qv = 3000; } // -6% drop, -4% OI flush!
      else if (i >= 26 && i <= 29) { o = 94.0; l = 93.8; h = 97.5; c = 97.2; p4h = 100; oiN = 962; oiP = 960; oi4h = 1000; tbq = 800; qv = 1200; } // reclaim > flushMid=96.75!
      else if (i > 29) { o = 97.2; c = 97.5; h = 97.8; l = 97.0; p4h = 97; oiN = 965; oiP = 964; oi4h = 960; }
    } else if (name === 'DEAD_CAT_OI_BUILD') {
      if (i === 25) { o = 98; l = 93.5; h = 98.2; c = 94.0; p4h = 100; oiN = 1040; oiP = 1000; oi4h = 1000; tbq = 200; qv = 3000; } // -6% drop, +4% OI (shorts winning!)
      else if (i >= 26 && i <= 29) { o = 94.0; l = 93.8; h = 97.5; c = 97.2; p4h = 100; oiN = 1045; oiP = 1040; oi4h = 1000; tbq = 800; qv = 1200; }
    } else if (name === 'BTC_RS_LEADER') {
      // Alt barely dips when BTC drops (-0.04% vs -0.4% => betaNeg=0.10!), rises strongly when BTC rises (+0.60% vs +0.4% => betaPos=1.50!)
      const btcUp = i % 2 === 0;
      c = btcUp ? 100.6 : 99.96; h = Math.max(o, c) + 0.05; l = Math.min(o, c) - 0.05;
    } else if (name === 'HIGH_BETA_PUMP') {
      const btcUp = i % 2 === 0;
      c = btcUp ? 100.8 : 99.2; h = Math.max(o, c) + 0.1; l = Math.min(o, c) - 0.1; // symmetric beta=2.0!
      if (i === 30) { p4h = 95; qv = 3000; c = 101; h = 101.2; l = 99.9; } // late chase!
    }
    const b = mkB15(t, o, Math.max(h, o, c), Math.min(l, o, c), c, qv, tbq);
    const btcBar = mkB15(t, btcO, Math.max(btcO, btcC) + 0.05, Math.min(btcO, btcC) - 0.05, btcC, 1e6, 5e5);
    const oiNow = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: oiN, eventTsMs: t - 5 * M1, receiptWallMs: t - 5 * M1 + 1000 };
    const oiPrev15 = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: oiP, eventTsMs: t - 20 * M1, receiptWallMs: t - 20 * M1 + 1000 };
    const oi4hObs = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: oi4h, eventTsMs: t - 4 * HOUR - 5 * M1, receiptWallMs: t - 4 * HOUR - 5 * M1 + 1000 };
    const p1Obs = { venue: 'BINANCE_USDM', px: p1, eventTsMs: t - HOUR, receiptWallMs: t - HOUR + 1000 };
    const p4hObs = { venue: 'BINANCE_USDM', px: p4h, eventTsMs: t - 4 * HOUR, receiptWallMs: t - 4 * HOUR + 1000 };
    const premObs = { venue: 'BINANCE_USDM', val: prem, eventTsMs: t, receiptWallMs: t + 1000 };
    if (pA.step({ decisionCloseTsMs: t, b, p1Obs, oiNow, oiPrev15, premObs }).fired) fA++;
    if (pB.step({ decisionCloseTsMs: t, b, p4hObs, oiNow, oiPrev15, oi4hObs, premObs }).fired) fB++;
    if (pC.step({ decisionCloseTsMs: t, b, btcBar }).fired) fC++;
    if (evalAbandonedVolMom(b, p4h, 100.6, 1000)) fMom++;
  }
  console.log(`${name.padEnd(27)} | A_TRAPPED=${fA}  B_FLUSH=${fB}  C_RS=${fC}  | ABANDONED_MOM=${fMom}`);
  return { fA, fB, fC, fMom };
}

const c2 = {};
for (const nm of ['FLAT_OI_RANGE_BOUNCE', 'TRAPPED_SHORT_COIL', 'LIQUIDATION_FLUSH_RECLAIM', 'DEAD_CAT_OI_BUILD', 'BTC_RS_LEADER', 'HIGH_BETA_PUMP']) {
  c2[nm] = runArchetype(nm);
}
assert.equal(c2.FLAT_OI_RANGE_BOUNCE.fA, 0, 'R9 Pathway A MUST have 0 false fires on flat-OI range bounce (fixes R8 crack!)');
assert.ok(c2.TRAPPED_SHORT_COIL.fA >= 1, 'Pathway A must fire on trapped-short coil');
assert.ok(c2.LIQUIDATION_FLUSH_RECLAIM.fB >= 1, 'Pathway B must fire on liquidation flush reclaim');
assert.equal(c2.DEAD_CAT_OI_BUILD.fB, 0, 'Pathway B must reject dead-cat bounce where shorts add OI!');
assert.ok(c2.BTC_RS_LEADER.fC >= 1, 'Pathway C must fire on downside-beta RS leader');
assert.equal(c2.HIGH_BETA_PUMP.fC, 0, 'Pathway C must reject symmetric high-beta pump!');

// ===================== CYCLE 3: OPTIMAL-STOPPING TRIGGER vs T0 & T1 =====================
console.log('\n=== CYCLE 3: T0_IMMEDIATE vs T1_BAYES_V2 vs T2_STOP_UTILITY_V3 (ITT net after 0.40% RT fee) ===');
const mk1m = (ct, o, h, l, c, qv = 1000, tbq = 520) => ({
  venue: 'BINANCE_USDM', isClosed: true, barOpenTsMs: ct - M1, barCloseTsMs: ct, receiptWallMs: ct + 1000, o, h, l, c, qv, tbq,
});
const base60 = Array.from({ length: 60 }, (_, i) => mk1m(G0 - (59 - i) * M1, 100, 100.12, 99.88, i % 2 === 0 ? 100.05 : 99.95, 1000, i % 2 === 0 ? 550 : 450));

function buildPath(kind) {
  const arr = [];
  for (let m = 1; m <= 30; m++) {
    const ct = G0 + m * M1;
    if (kind === 'CLEAN_LIFT') {
      const p0 = 100 + Math.max(0, m - 1) * 0.25, p1 = 100 + m * 0.25;
      arr.push(mk1m(ct, p0, p1 + 0.03, p0 - 0.02, p1, 3000, 2400));
    } else if (kind === 'SHALLOW_SHAKEOUT_THEN_LIFT') {
      if (m <= 3) arr.push(mk1m(ct, 100 - (m - 1) * 0.2, 100.05, 99.4, 100 - m * 0.2, 1500, 400));
      else { const k = m - 3; const p0 = 99.4 + (k - 1) * 0.30, p1 = 99.4 + k * 0.30; arr.push(mk1m(ct, p0, p1 + 0.04, p0 - 0.02, p1, 3200, 2500)); }
    } else if (kind === 'VERTICAL_GAPOUT') {
      if (m === 1) arr.push(mk1m(ct, 100, 103.5, 100, 103.4, 9000, 8000)); // +3.4% instant gapout!
      else arr.push(mk1m(ct, 103.4 + (m - 2) * 0.15, 103.6 + (m - 2) * 0.15, 103.3 + (m - 2) * 0.15, 103.55 + (m - 2) * 0.15, 2500, 1900));
    } else if (kind === 'CHOP_WHIPSAW_FAIL') {
      if (m <= 4) arr.push(mk1m(ct, 100, 100.18, 99.85, 100.0, 1200, 600));
      else arr.push(mk1m(ct, 100 - (m - 4) * 0.25, 100 - (m - 5) * 0.25, 99.7 - (m - 4) * 0.25, 99.75 - (m - 4) * 0.25, 2000, 500));
    } else if (kind === 'ICEBERG_FAKEOUT') {
      if (m <= 3) arr.push(mk1m(ct, 100, 100.65, 99.96, 100.08, 4000, 3100)); // rejected upper wicks!
      else arr.push(mk1m(ct, 100.08 - (m - 4) * 0.15, 100.15 - (m - 4) * 0.15, 99.85 - (m - 4) * 0.15, 99.93 - (m - 4) * 0.15, 1800, 600));
    }
  }
  return arr;
}

const END_EXIT_IDX = 29;
const c3Table = {};
const trigTotals = { T0: 0, T1: 0, T2: 0 };
const trigFills = { T0: 0, T1: 0, T2: 0 };
for (const kind of ['CLEAN_LIFT', 'SHALLOW_SHAKEOUT_THEN_LIFT', 'VERTICAL_GAPOUT', 'CHOP_WHIPSAW_FAIL', 'ICEBERG_FAKEOUT']) {
  const pathBars = buildPath(kind);
  const exitPx = pathBars[END_EXIT_IDX].c;
  const t0Net = r2(((exitPx - 100) / 100) * 100 - 0.40);
  trigTotals.T0 += t0Net; trigFills.T0++;

  const runTrig = (trig) => {
    trig.arm({ armTsMs: G0, armPx: 100, prior60Bars1m: base60 });
    for (let i = 0; i < pathBars.length; i++) {
      const r = trig.step(pathBars[i]);
      if (r.action.startsWith('TRIGGER_FIRE')) {
        const entryPx = i + 1 < pathBars.length ? pathBars[i + 1].o : exitPx;
        const net = r2(((exitPx - entryPx) / entryPx) * 100 - 0.40);
        return { filled: true, min: i + 1, net };
      }
      if (!trig.isArmed()) return { filled: false, min: null, net: 0, reason: r.action };
    }
    return { filled: false, min: null, net: 0, reason: 'TIMEOUT' };
  };
  const r1 = runTrig(createBayesIgnitionTriggerV2());
  const r2u = runTrig(createStopUtilityTriggerV3());
  trigTotals.T1 += r1.net; if (r1.filled) trigFills.T1++;
  trigTotals.T2 += r2u.net; if (r2u.filled) trigFills.T2++;
  c3Table[kind] = { T0: t0Net, T1: r1, T2: r2u };
  console.log(`${kind.padEnd(27)} | T0=${t0Net.toFixed(2)}% (m=0) | T1=${r1.net.toFixed(2)}% (${r1.filled ? 'm=' + r1.min : r1.reason}) | T2=${r2u.net.toFixed(2)}% (${r2u.filled ? 'm=' + r2u.min : r2u.reason})`);
}
console.log(`MEAN ITT ACROSS 5 ARCHETYPES  | T0=${r2(trigTotals.T0 / 5)}% (${trigFills.T0}/5) | T1=${r2(trigTotals.T1 / 5)}% (${trigFills.T1}/5) | T2=${r2(trigTotals.T2 / 5)}% (${trigFills.T2}/5)`);

fs.writeFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), 'r9_experiment_results.json'), JSON.stringify({
  generatedAtUtc: new Date().toISOString(),
  note: 'SYNTHETIC / NUMERICAL EXPERIMENTS ONLY — NOT REAL MARKET PROOF.',
  trialLedger: R9_TRIAL_LEDGER,
  cycle1: c1Results,
  cycle2: c2,
  cycle3: { perArchetype: c3Table, meanItt: { T0: r2(trigTotals.T0 / 5), T1: r2(trigTotals.T1 / 5), T2: r2(trigTotals.T2 / 5) }, fills: trigFills },
}, null, 2) + '\n');
console.log('\nALL R9 CYCLE 1-3 SYNTHETIC ASSERTIONS PASSED (SAVED r9_experiment_results.json).');
