/**
 * run_and_test_r10.mjs — R10 Synthesis Multi-Cycle Showdown
 * SYNTHETIC / NUMERICAL EXPERIMENTS ONLY — NOT REAL MARKET PROOF!
 * Run: /usr/bin/time -l nice -n 15 node --max-old-space-size=64 research/vanilla_timing_lab/long_trigger_lab_r10_synthesis/run_and_test_r10.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  M1, M15, HOUR, CUTOFF_MS, r2, mean,
  createDetectorR10,
  createPathwayATrappedShortV3, createPathwayBFlushReclaimV1, createPathwayCDownsideBetaRsV2,
  evalAbandonedVolMom, createBayesIgnitionTriggerV2,
  exactTrancheNetUsd, simulateSplitScoutConfirm, R10_TRIAL_LEDGER,
} from './lab_r10.mjs';

const G0 = Math.ceil((CUTOFF_MS + 4 * HOUR) / M15) * M15;
const makeRng = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const randNorm = (rng) => Math.sqrt(-2 * Math.log(Math.max(1e-12, rng()))) * Math.cos(2 * Math.PI * rng());

// ===================== CYCLE 1: 5 ARCHITECTURES INCL. CRYPTO_HELL_NULL =====================
const ARCHS = ['R8_CONTAM_CUSUM', 'R9C_MULTISCALE_SR', 'R10A_HYBRID_MAX_NW_SR_2BAR', 'R10B_RANK_2BAR_SR', 'R10C_RANK_NW_SR'];
const TARGET_ARL0 = 800;

function evalNull(arch, h, seed, world, nStreams = 24, len = 360) {
  const rng = makeRng(seed);
  let fires = 0, readyBars = 0;
  for (let s = 0; s < nStreams; s++) {
    const det = createDetectorR10({ arch, thresholdH: h });
    let x = 0, gVar = 0.25;
    for (let t = 0; t < len; t++) {
      let u = 0;
      if (world === 'IID_GAUSS') u = 0.50 * randNorm(rng);
      else if (world === 'AR1_075') { x = 0.75 * x + Math.sqrt(1 - 0.75 * 0.75) * randNorm(rng); u = 0.50 * x; }
      else if (world === 'STUDENT_T3') { const z = randNorm(rng); const c = randNorm(rng) ** 2 + randNorm(rng) ** 2 + randNorm(rng) ** 2; u = 0.50 * (z / Math.sqrt(Math.max(c, 0.05) / 3)) * 0.58; }
      else if (world === 'GARCH') { const z = randNorm(rng); u = Math.sqrt(gVar) * z; gVar = Math.max(0.05, Math.min(2.5, 0.02 + 0.18 * u * u + 0.78 * gVar)); }
      else if (world === 'CRYPTO_HELL') {
        // Composite: AR(1) 0.65 + GARCH vol clustering + 3% symmetric jump shocks!
        const z = randNorm(rng);
        gVar = Math.max(0.05, Math.min(2.0, 0.02 + 0.16 * (x * x) + 0.78 * gVar));
        const jump = rng() < 0.03 ? (rng() < 0.5 ? 2.5 : -2.5) : 0;
        x = 0.65 * x + Math.sqrt(1 - 0.65 * 0.65) * Math.sqrt(gVar) * z;
        u = x + jump;
      }
      const r = det.step(u);
      if (r.ready) { readyBars++; if (r.fired) fires++; }
    }
  }
  return { fires, readyBars, arl0: fires > 0 ? Math.round(readyBars / fires) : readyBars };
}

function calibrateH(arch) {
  let lo = 0.2, hi = 18.0;
  for (let it = 0; it < 10; it++) {
    const mid = (lo + hi) / 2;
    const { arl0 } = evalNull(arch, mid, 1001, 'IID_GAUSS', 24, 360);
    if (arl0 < TARGET_ARL0) lo = mid; else hi = mid;
  }
  return Number(((lo + hi) / 2).toFixed(3));
}

function evalSig(arch, h, seed, scenario, nStreams = 50) {
  const rng = makeRng(seed);
  let hits = 0; const delays = [];
  const winLen = scenario === 'SLOW_0_3' ? 80 : (scenario === 'SPIKE_1BAR' ? 20 : 40);
  for (let s = 0; s < nStreams; s++) {
    const det = createDetectorR10({ arch, thresholdH: h });
    for (let t = 0; t < 120; t++) det.step(0.50 * randNorm(rng));
    for (let d = 1; d <= winLen; d++) {
      let shift = 0;
      if (scenario === 'FAST_1_0') shift = 1.0;
      else if (scenario === 'MED_0_6') shift = 0.6;
      else if (scenario === 'SLOW_0_3') shift = 0.3;
      else if (scenario === 'DEC8_0_8') shift = d <= 8 ? 0.8 : 0;
      else if (scenario === 'SPIKE_1BAR') shift = d === 1 ? 1.2 : 0;
      if (det.step(shift + 0.50 * randNorm(rng)).fired) { hits++; delays.push(d); break; }
    }
  }
  return { recallPct: r2((hits / nStreams) * 100), meanDelay: delays.length ? r2(mean(delays)) : null };
}

console.log('=== CYCLE 1: 5 ARCHITECTURES INCL. CRYPTO_HELL_NULL (cal seed=1001, OOS seed=2002) ===');
const c1 = {};
for (const arch of ARCHS) {
  const h = calibrateH(arch);
  const nulls = {};
  for (const w of ['IID_GAUSS', 'AR1_075', 'STUDENT_T3', 'GARCH', 'CRYPTO_HELL']) nulls[w] = evalNull(arch, h, 2002, w, 24, 360);
  const sigs = {};
  for (const sc of ['FAST_1_0', 'MED_0_6', 'SLOW_0_3', 'DEC8_0_8', 'SPIKE_1BAR']) sigs[sc] = evalSig(arch, h, 2002, sc, 50);
  c1[arch] = { h, nulls, sigs };
  console.log(`${arch.padEnd(27)} h=${h.toFixed(2)} | ARL0: IID=${nulls.IID_GAUSS.arl0} AR1=${nulls.AR1_075.arl0} t3=${nulls.STUDENT_T3.arl0} GCH=${nulls.GARCH.arl0} HELL=${nulls.CRYPTO_HELL.arl0} | FAST=${sigs.FAST_1_0.recallPct}%/${sigs.FAST_1_0.meanDelay} MED=${sigs.MED_0_6.recallPct}%/${sigs.MED_0_6.meanDelay} SLOW=${sigs.SLOW_0_3.recallPct}%/${sigs.SLOW_0_3.meanDelay} DEC8=${sigs.DEC8_0_8.recallPct}% 1BAR=${sigs.SPIKE_1BAR.recallPct}%`);
}

// ===================== CYCLE 2: 8 ADVERSARIAL PATHWAY ARCHETYPES =====================
console.log('\n=== CYCLE 2: 3 ORTHOGONAL PATHWAYS (C V2 w/ 24h HIGH GATE) ACROSS 8 ARCHETYPES ===');
const mkB15 = (t, o, h, l, c, qv, tbq) => ({
  venue: 'BINANCE_USDM', isClosed: true, cnt: 15, barOpenTsMs: t - M15, barCloseTsMs: t, receiptWallMs: t + 1000, o, h, l, c, qv, tbq,
});
function runC2(name) {
  const pA = createPathwayATrappedShortV3({ sym: name, thresholdH: 4.5 });
  const pB = createPathwayBFlushReclaimV1({ sym: name });
  const pC = createPathwayCDownsideBetaRsV2({ sym: name });
  let fA = 0, fB = 0, fC = 0, fMom = 0;
  for (let i = 0; i < 60; i++) {
    const t = G0 + i * M15;
    let o = 100, c = 100, h = 100.2, l = 99.8, qv = 1000, tbq = 500, oiN = 1000, oiP = 1000, oi4h = 1000, p1 = 100, p4h = 100, prem = 0.0001;
    let btcO = 100, btcC = i % 2 === 0 ? 100.4 : 99.6;
    if (i < 16) {
      const up = i % 2 === 0; c = up ? 100.5 : 99.5; h = Math.max(o, c) + 0.1; l = Math.min(o, c) - 0.1; tbq = up ? 700 : 300;
    } else if (name === 'FLAT_OI_RANGE_BOUNCE') { c = 100.05; tbq = 220; qv = 1300; }
    else if (name === 'TRAPPED_SHORT_COIL') { c = 99.98; tbq = 220; qv = 1300; oiN = 1015; oiP = 1000; prem = 0.0005; }
    else if (name === 'LIQUIDATION_FLUSH_RECLAIM') {
      if (i === 25) { o = 98; l = 93.5; h = 98.2; c = 94.0; p4h = 100; oiN = 960; oiP = 990; oi4h = 1000; tbq = 200; qv = 3000; }
      else if (i >= 26 && i <= 29) { o = 94.0; l = 93.8; h = 97.5; c = 97.2; p4h = 100; oiN = 962; oiP = 960; oi4h = 1000; tbq = 800; qv = 1200; }
      else if (i > 29) { o = 97.2; c = 97.5; h = 97.8; l = 97.0; p4h = 97; oiN = 965; oiP = 964; oi4h = 960; }
    } else if (name === 'DEAD_CAT_OI_BUILD') {
      if (i === 25) { o = 98; l = 93.5; h = 98.2; c = 94.0; p4h = 100; oiN = 1040; oiP = 1000; oi4h = 1000; tbq = 200; qv = 3000; }
      else if (i >= 26 && i <= 29) { o = 94.0; l = 93.8; h = 97.5; c = 97.2; p4h = 100; oiN = 1045; oiP = 1040; oi4h = 1000; tbq = 800; qv = 1200; }
      else if (i > 29) { o = 97.2; l = 96.2; h = 97.4; c = 96.5; p4h = 97; oiN = 1050; oiP = 1048; oi4h = 1040; tbq = 400; qv = 1100; } // stays crashed below hi24!
    } else if (name === 'WHIPSAW_FLUSH_NO_EXHAUST') {
      if (i === 25) { o = 98; l = 93.5; h = 98.2; c = 94.0; p4h = 100; oiN = 965; oiP = 990; oi4h = 1000; tbq = 200; qv = 3000; }
      else if (i === 26) { o = 97.0; l = 93.6; h = 97.1; c = 94.0; p4h = 100; oiN = 960; oiP = 965; oi4h = 1000; tbq = 150; qv = 2500; } // heavy sellers STILL slamming!
      else if (i > 26) { o = 94; l = 89; h = 94.2; c = 90; p4h = 97; oiN = 950; oiP = 960; oi4h = 965; tbq = 200; qv = 2000; }
    } else if (name === 'BTC_RS_LEADER') {
      const btcUp = i % 2 === 0; c = btcUp ? 100.6 : 99.96; h = Math.max(o, c) + 0.05; l = Math.min(o, c) - 0.05;
    } else if (name === 'HIGH_BETA_PUMP') {
      const btcUp = i % 2 === 0; c = btcUp ? 100.8 : 99.2; h = Math.max(o, c) + 0.1; l = Math.min(o, c) - 0.1;
      if (i === 30) { p4h = 95; qv = 3000; c = 101; h = 101.2; l = 99.9; }
    } else if (name === 'FAKE_BTC_CHOP_CORR') {
      btcC = i % 2 === 0 ? 100.05 : 99.95; // BTC dead flat (<= 0.05% < 0.15% side obs threshold!)
      c = 100.3; h = 100.4; l = 99.9;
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
  console.log(`${name.padEnd(27)} | A=${fA}  B=${fB}  C2=${fC}  | MOM=${fMom}`);
  return { fA, fB, fC, fMom };
}
const c2 = {};
for (const nm of ['FLAT_OI_RANGE_BOUNCE', 'TRAPPED_SHORT_COIL', 'LIQUIDATION_FLUSH_RECLAIM', 'DEAD_CAT_OI_BUILD', 'WHIPSAW_FLUSH_NO_EXHAUST', 'BTC_RS_LEADER', 'HIGH_BETA_PUMP', 'FAKE_BTC_CHOP_CORR']) c2[nm] = runC2(nm);
assert.equal(c2.DEAD_CAT_OI_BUILD.fC, 0, 'Pathway C V2 must block DEAD_CAT_OI_BUILD!');
assert.equal(c2.LIQUIDATION_FLUSH_RECLAIM.fC, 0, 'Pathway C V2 stays disjoint from flush reclaim!');
assert.equal(c2.WHIPSAW_FLUSH_NO_EXHAUST.fB, 0, 'Pathway B must reject flush without seller exhaustion!');
assert.equal(c2.FAKE_BTC_CHOP_CORR.fC, 0, 'Pathway C V2 must reject flat-BTC fake correlation!');

// ===================== CYCLE 3: T0 vs T1 vs T3A vs T3B ACROSS 7 ARCHETYPES =====================
console.log('\n=== CYCLE 3: T0 vs T1_BAYES_V2 vs T3A_SPLIT_NOSTOP vs T3B_SPLIT_COILSTOP (exact per-tranche fees!) ===');
const mk1m = (ct, o, h, l, c, qv = 1000, tbq = 520) => ({
  venue: 'BINANCE_USDM', isClosed: true, barOpenTsMs: ct - M1, barCloseTsMs: ct, receiptWallMs: ct + 1000, o, h, l, c, qv, tbq,
});
const base60 = Array.from({ length: 60 }, (_, i) => mk1m(G0 - (59 - i) * M1, 100, 100.12, 99.88, i % 2 === 0 ? 100.05 : 99.95, 1000, i % 2 === 0 ? 550 : 450));

function buildPath7(kind) {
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
      if (m === 1) arr.push(mk1m(ct, 100, 103.5, 100, 103.4, 9000, 8000));
      else arr.push(mk1m(ct, 103.4 + (m - 2) * 0.15, 103.6 + (m - 2) * 0.15, 103.3 + (m - 2) * 0.15, 103.55 + (m - 2) * 0.15, 2500, 1900));
    } else if (kind === 'CHOP_WHIPSAW_FAIL') {
      if (m <= 4) arr.push(mk1m(ct, 100, 100.18, 99.85, 100.0, 1200, 600));
      else arr.push(mk1m(ct, 100 - (m - 4) * 0.25, 100 - (m - 5) * 0.25, 99.7 - (m - 4) * 0.25, 99.75 - (m - 4) * 0.25, 2000, 500));
    } else if (kind === 'ICEBERG_FAKEOUT') {
      if (m <= 3) arr.push(mk1m(ct, 100, 100.65, 99.96, 100.08, 4000, 3100));
      else arr.push(mk1m(ct, 100.08 - (m - 4) * 0.15, 100.15 - (m - 4) * 0.15, 99.85 - (m - 4) * 0.15, 99.93 - (m - 4) * 0.15, 1800, 600));
    } else if (kind === 'FALSE_BREAK_STOP_HUNT_RECLAIM') {
      // Dips -1.2% on m=1..2 (breaks coil stop ~99.2!), then rockets +8% to 108!
      if (m === 1) arr.push(mk1m(ct, 100, 100.05, 98.8, 99.0, 3000, 600));
      else if (m === 2) arr.push(mk1m(ct, 99.0, 99.6, 98.9, 99.5, 2500, 1800));
      else { const k = m - 2; const p0 = 99.5 + (k - 1) * 0.30, p1 = 99.5 + k * 0.30; arr.push(mk1m(ct, p0, p1 + 0.05, p0 - 0.02, p1, 3500, 2700)); }
    } else if (kind === 'DRIFT_BLEED_SLOW_SL') {
      const p0 = 100 - (m - 1) * 0.22, p1 = 100 - m * 0.22;
      arr.push(mk1m(ct, p0, p0 + 0.03, p1 - 0.03, p1, 1300, 480));
    }
  }
  return arr;
}

const ARCHS_C3 = ['CLEAN_LIFT', 'SHALLOW_SHAKEOUT_THEN_LIFT', 'VERTICAL_GAPOUT', 'CHOP_WHIPSAW_FAIL', 'ICEBERG_FAKEOUT', 'FALSE_BREAK_STOP_HUNT_RECLAIM', 'DRIFT_BLEED_SLOW_SL'];
const c3 = {}; const tot = { T0: 0, T1: 0, T3A: 0, T3B: 0 };
for (const kind of ARCHS_C3) {
  const pb = buildPath7(kind);
  const exitPx = pb[pb.length - 1].c;
  const t0 = r2((exactTrancheNetUsd(50, 100, exitPx) / 50) * 100);
  const trig = createBayesIgnitionTriggerV2(); trig.arm({ armTsMs: G0, armPx: 100, prior60Bars1m: base60 });
  let t1 = 0, t1Tag = 'NO_FILL';
  for (let i = 0; i < pb.length; i++) {
    const r = trig.step(pb[i]);
    if (r.action === 'TRIGGER_FIRE_BAYES_IGNITION') {
      const ePx = i + 1 < pb.length ? pb[i + 1].o : exitPx;
      t1 = r2((exactTrancheNetUsd(50, ePx, exitPx) / 50) * 100); t1Tag = `m=${i + 1}`; break;
    }
    if (!trig.isArmed()) { t1Tag = r.action; break; }
  }
  const t3a = simulateSplitScoutConfirm({ armTsMs: G0, armPx: 100, prior60Bars1m: base60, pathBars: pb, exitPx, useCoilStop: false });
  const t3b = simulateSplitScoutConfirm({ armTsMs: G0, armPx: 100, prior60Bars1m: base60, pathBars: pb, exitPx, useCoilStop: true });
  tot.T0 += t0; tot.T1 += t1; tot.T3A += t3a.netPct; tot.T3B += t3b.netPct;
  c3[kind] = { T0: t0, T1: { net: t1, tag: t1Tag }, T3A: t3a, T3B: t3b };
  console.log(`${kind.padEnd(29)} | T0=${t0.toFixed(2)}% | T1=${t1.toFixed(2)}% (${t1Tag}) | T3A=${t3a.netPct.toFixed(2)}% | T3B=${t3b.netPct.toFixed(2)}% (${t3b.scoutExitReason})`);
}
const n7 = ARCHS_C3.length;
console.log(`MEAN ITT (7 ARCHETYPES)       | T0=${r2(tot.T0 / n7)}% | T1=${r2(tot.T1 / n7)}% | T3A=${r2(tot.T3A / n7)}% | T3B=${r2(tot.T3B / n7)}%`);

fs.writeFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), 'r10_experiment_results.json'), JSON.stringify({
  generatedAtUtc: new Date().toISOString(),
  note: 'SYNTHETIC / NUMERICAL EXPERIMENTS ONLY — NOT REAL MARKET PROOF.',
  trialLedger: R10_TRIAL_LEDGER,
  cycle1: c1,
  cycle2: c2,
  cycle3: { perArchetype: c3, meanItt7: { T0: r2(tot.T0 / n7), T1: r2(tot.T1 / n7), T3A: r2(tot.T3A / n7), T3B: r2(tot.T3B / n7) } },
}, null, 2) + '\n');
console.log('\nALL R10 CYCLE 1-3 SYNTHETIC ASSERTIONS PASSED (SAVED r10_experiment_results.json).');
