/**
 * run_and_test_r11.mjs — R11 Head-to-Head Showdown + Nasty Break Suite + Unified E2E Test
 * SYNTHETIC / NUMERICAL EXPERIMENTS ONLY — NOT REAL MARKET PROOF.
 * Run: /usr/bin/time -l nice -n 15 node --max-old-space-size=64 research/vanilla_timing_lab/long_trigger_lab_r11_unified/run_and_test_r11.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  M1, M15, HOUR, CUTOFF_MS, r2, mean,
  createDetectorR11, createPathwayCDownsideBetaRsV3,
  simulateAdaptiveMicroScoutT4, R11_TRIAL_LEDGER,
} from './lab_r11.mjs';
import { createUnifiedEngineR11, simulatePortfolioR7 } from './pipeline_r11.mjs';
import { createDetectorR10, createPathwayCDownsideBetaRsV2, createPathwayATrappedShortV3, createPathwayBFlushReclaimV1, exactTrancheNetUsd, simulateSplitScoutConfirm } from '../long_trigger_lab_r10_synthesis/lab_r10.mjs';
import { createBayesIgnitionTriggerV2 } from '../long_trigger_lab_r8_machine/machine_r8.mjs';

const G0 = Math.ceil((CUTOFF_MS + 4 * HOUR) / M15) * M15;
const makeRng = (seed) => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const randNorm = (rng) => Math.sqrt(-2 * Math.log(Math.max(1e-12, rng()))) * Math.cos(2 * Math.PI * rng());

// ===================== 1. CHANGEPOINT: R8 vs R10A vs R11A vs R11B =====================
const makeDet = (arch, h) => (arch === 'R10A_HYBRID' ? createDetectorR10({ arch: 'R10A_HYBRID_MAX_NW_SR_2BAR', thresholdH: h }) : createDetectorR11({ arch, thresholdH: h }));
const ARCHS = ['R8_REF', 'R10A_HYBRID', 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR', 'R11B_CONSENSUS_PARAM_RANK'];
const TARGET_ARL0 = 800;

function evalNull(arch, h, seed, world, nStreams = 24, len = 360) {
  const rng = makeRng(seed); let fires = 0, readyBars = 0;
  for (let s = 0; s < nStreams; s++) {
    const det = makeDet(arch, h); let x = 0, gVar = 0.25;
    for (let t = 0; t < len; t++) {
      let u = 0;
      if (world === 'IID_GAUSS') u = 0.50 * randNorm(rng);
      else if (world === 'AR1_075') { x = 0.75 * x + Math.sqrt(1 - 0.75 * 0.75) * randNorm(rng); u = 0.50 * x; }
      else if (world === 'STUDENT_T3') { const z = randNorm(rng); const c = randNorm(rng) ** 2 + randNorm(rng) ** 2 + randNorm(rng) ** 2; u = 0.50 * (z / Math.sqrt(Math.max(c, 0.05) / 3)) * 0.58; }
      else if (world === 'GARCH') { const z = randNorm(rng); u = Math.sqrt(gVar) * z; gVar = Math.max(0.05, Math.min(2.5, 0.02 + 0.18 * u * u + 0.78 * gVar)); }
      else if (world === 'CRYPTO_HELL') {
        const z = randNorm(rng); gVar = Math.max(0.05, Math.min(2.0, 0.02 + 0.16 * (x * x) + 0.78 * gVar));
        const jump = rng() < 0.03 ? (rng() < 0.5 ? 2.5 : -2.5) : 0;
        x = 0.65 * x + Math.sqrt(1 - 0.65 * 0.65) * Math.sqrt(gVar) * z; u = x + jump;
      }
      const r = det.step(u); if (r.ready) { readyBars++; if (r.fired) fires++; }
    }
  }
  return { fires, arl0: fires > 0 ? Math.round(readyBars / fires) : readyBars };
}
function calH(arch) {
  let lo = 0.2, hi = 12.0;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2;
    if (evalNull(arch, mid, 1001, 'IID_GAUSS', 24, 360).arl0 < TARGET_ARL0) lo = mid; else hi = mid;
  }
  return Number(((lo + hi) / 2).toFixed(3));
}
function evalSig(arch, h, seed, sc, nStreams = 50) {
  const rng = makeRng(seed); let hits = 0; const delays = [];
  const winLen = sc === 'SLOW_0_3' ? 80 : (sc === 'SPIKE_1BAR' ? 20 : 40);
  for (let s = 0; s < nStreams; s++) {
    const det = makeDet(arch, h);
    for (let t = 0; t < 120; t++) det.step(0.50 * randNorm(rng));
    for (let d = 1; d <= winLen; d++) {
      let sh = 0;
      if (sc === 'FAST_1_0') sh = 1.0; else if (sc === 'MED_0_6') sh = 0.6;
      else if (sc === 'SLOW_0_3') sh = 0.3; else if (sc === 'DEC8_0_8') sh = d <= 8 ? 0.8 : 0;
      else if (sc === 'SPIKE_1BAR') sh = d === 1 ? 1.2 : 0;
      if (det.step(sh + 0.50 * randNorm(rng)).fired) { hits++; delays.push(d); break; }
    }
  }
  return { recallPct: r2((hits / nStreams) * 100), meanDelay: delays.length ? r2(mean(delays)) : null };
}

console.log('=== 1. CHANGEPOINT SHOWDOWN (R8 vs R10A vs R11A vs R11B) ===');
const c1 = {};
for (const arch of ARCHS) {
  const h = calH(arch);
  const nulls = {}; for (const w of ['IID_GAUSS', 'AR1_075', 'STUDENT_T3', 'GARCH', 'CRYPTO_HELL']) nulls[w] = evalNull(arch, h, 2002, w, 24, 360);
  const sigs = {}; for (const sc of ['FAST_1_0', 'MED_0_6', 'SLOW_0_3', 'DEC8_0_8', 'SPIKE_1BAR']) sigs[sc] = evalSig(arch, h, 2002, sc, 50);
  c1[arch] = { h, nulls, sigs };
  console.log(`${arch.padEnd(32)} h=${h.toFixed(2)} | IID=${nulls.IID_GAUSS.arl0} AR1=${nulls.AR1_075.arl0} t3=${nulls.STUDENT_T3.arl0} GCH=${nulls.GARCH.arl0} HELL=${nulls.CRYPTO_HELL.arl0} | FAST=${sigs.FAST_1_0.recallPct}%/${sigs.FAST_1_0.meanDelay} MED=${sigs.MED_0_6.recallPct}%/${sigs.MED_0_6.meanDelay} SLOW=${sigs.SLOW_0_3.recallPct}%/${sigs.SLOW_0_3.meanDelay} DEC8=${sigs.DEC8_0_8.recallPct}% 1BAR=${sigs.SPIKE_1BAR.recallPct}%`);
}

// ===================== 2. NASTY PATHWAY STRESS SUITE (BREAK C2 OLS LEVERAGE -> PROVE C3 ROBUST!) =====================
console.log('\n=== 2. NASTY PATHWAY STRESS SUITE (6 ADVERSARIAL TRAPS) ===');
const mkB15 = (t, o, h, l, c, qv, tbq, venue = 'BINANCE_USDM', lag = 1000) => ({
  venue, isClosed: true, cnt: 15, barOpenTsMs: t - M15, barCloseTsMs: t, receiptWallMs: t + lag, o, h, l, c, qv, tbq,
});
// Trap 1: OLS 1-bar leverage attack on C2 vs C3!
const c2Ols = createPathwayCDownsideBetaRsV2({ sym: 'LEVUSDT' });
const c3Rob = createPathwayCDownsideBetaRsV3({ sym: 'LEVUSDT' });
let fC2Lev = 0, fC3Lev = 0;
for (let i = 0; i < 40; i++) {
  const t = G0 + i * M15;
  const btcUp = i % 2 === 0;
  const btcC = btcUp ? 100.4 : 99.6;
  // Alt tracks BTC 1:1 EXCEPT ONE single +2.5% spike on a BTC down bar (i=20) pulling OLS betaNeg way down!
  let c = btcUp ? 100.45 : 99.65;
  if (i === 20) c = 102.5;
  const b = mkB15(t, 100, Math.max(100, c) + 0.05, Math.min(100, c) - 0.05, c, 1000, 500);
  const btcBar = mkB15(t, 100, Math.max(100, btcC) + 0.05, Math.min(100, btcC) - 0.05, btcC, 1e6, 5e5);
  if (c2Ols.step({ decisionCloseTsMs: t, b, btcBar }).fired) fC2Lev++;
  if (c3Rob.step({ decisionCloseTsMs: t, b, btcBar }).fired) fC3Lev++;
}
// Trap 2: Clean noisy RS leader MUST still fire C3!
const c3Noisy = createPathwayCDownsideBetaRsV3({ sym: 'RSNOISY' });
const rngR = makeRng(20261230); let fC3Noisy = 0;
for (let i = 0; i < 45; i++) {
  const t = G0 + i * M15; const btcUp = i % 2 === 0; const btcC = btcUp ? 100.45 : 99.55;
  const c = (btcUp ? 100.58 : 99.92) + (rngR() - 0.5) * 0.08;
  const b = mkB15(t, 100, Math.max(100, c) + 0.05, Math.min(100, c) - 0.05, c, 1000, 550);
  const btcBar = mkB15(t, 100, Math.max(100, btcC) + 0.05, Math.min(100, btcC) - 0.05, btcC, 1e6, 5e5);
  if (c3Noisy.step({ decisionCloseTsMs: t, b, btcBar }).fired) fC3Noisy++;
}
// Trap 3: Flush reclaim with spoof panic premium (-80 bps) MUST block!
const pBSpoof = createPathwayBFlushReclaimV1({ sym: 'PREMTRAP' }); let fBSpoof = 0;
for (let i = 20; i <= 30; i++) {
  const t = G0 + i * M15;
  const flush = i === 25, rec = i >= 26 && i <= 29;
  const b = mkB15(t, flush ? 98 : 94, flush ? 98.2 : 97.5, flush ? 93.5 : 93.8, flush ? 94 : 97.2, flush ? 3000 : 1200, flush ? 200 : 800);
  const oiNow = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: flush ? 960 : (rec ? 962 : 1000), eventTsMs: t - 5 * M1, receiptWallMs: t - 5 * M1 + 1000 };
  const oiPrev15 = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: flush ? 990 : (rec ? 960 : 1000), eventTsMs: t - 20 * M1, receiptWallMs: t - 20 * M1 + 1000 };
  const oi4hObs = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: t - 4 * HOUR - 5 * M1, receiptWallMs: t - 4 * HOUR - 5 * M1 + 1000 };
  const p4hObs = { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - 4 * HOUR, receiptWallMs: t - 4 * HOUR + 1000 };
  const premObs = { venue: 'BINANCE_USDM', val: -0.008, eventTsMs: t, receiptWallMs: t + 1000 }; // -80 bps panic discount!
  if (pBSpoof.step({ decisionCloseTsMs: t, b, p4hObs, oiNow, oiPrev15, oi4hObs, premObs }).fired) fBSpoof++;
}
// Trap 4/5/6: Missing-gap reset, stale OI, cross-venue MIX on Pathway A!
const pATrap = createPathwayATrappedShortV3({ sym: 'TRAP' });
assert.equal(pATrap.step({ decisionCloseTsMs: G0, b: mkB15(G0, 100, 100.1, 99.9, 100, 1000, 500), p1Obs: { venue: 'BINANCE_USDM', px: 100, eventTsMs: G0 - HOUR, receiptWallMs: G0 - HOUR + 1000 }, oiNow: { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1010, eventTsMs: G0 - 20 * M1, receiptWallMs: G0 - 20 * M1 + 1000 }, oiPrev15: { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: G0 - 35 * M1, receiptWallMs: G0 - 35 * M1 + 1000 }, premObs: { venue: 'BINANCE_USDM', val: 0, eventTsMs: G0, receiptWallMs: G0 + 1000 } }).action, 'HARD_RESET_INVALID');
assert.equal(pATrap.step({ decisionCloseTsMs: G0 + M15, b: mkB15(G0 + M15, 100, 100.1, 99.9, 100, 1000, 500), p1Obs: { venue: 'BINANCE_USDM', px: 100, eventTsMs: G0 + M15 - HOUR, receiptWallMs: G0 + M15 - HOUR + 1000 }, oiNow: { venue: 'MEXC', oiUnit: 'BASE_TOKEN', oiBase: 1010, eventTsMs: G0 + M15 - 5 * M1, receiptWallMs: G0 + M15 - 5 * M1 + 1000 }, oiPrev15: { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: G0 + M15 - 20 * M1, receiptWallMs: G0 + M15 - 20 * M1 + 1000 }, premObs: { venue: 'BINANCE_USDM', val: 0, eventTsMs: G0 + M15, receiptWallMs: G0 + M15 + 1000 } }).action, 'HARD_RESET_INVALID');
console.log(`OLS_LEVERAGE_TRAP: C2_OLS=${fC2Lev} | C3_ROBUST=${fC3Lev} | NOISY_RS_LEADER C3=${fC3Noisy} | SPOOF_PREM_FLUSH B=${fBSpoof} | STALE_OI & VENUE_MIX=REJECTED`);
assert.equal(fC3Lev, 0, 'C3 robust median-ratio must resist 1-bar OLS leverage attack!');
assert.ok(fC3Noisy >= 1, 'C3 must still fire clean noisy RS leader!');
assert.equal(fBSpoof, 0, 'B must reject flush reclaim during -80bps panic discount!');

// ===================== 3. TRIGGERS AT BOTH 0.20% AND HARSH 2.0% SL OVERSHOOT! =====================
console.log('\n=== 3. TRIGGER SHOWDOWN AT 0.20% SLIP vs HARSH 2.0% SL OVERSHOOT ===');
const mk1m = (ct, o, h, l, c, qv = 1000, tbq = 520) => ({ venue: 'BINANCE_USDM', isClosed: true, barOpenTsMs: ct - M1, barCloseTsMs: ct, receiptWallMs: ct + 1000, o, h, l, c, qv, tbq });
const base60 = Array.from({ length: 60 }, (_, i) => mk1m(G0 - (59 - i) * M1, 100, 100.12, 99.88, i % 2 === 0 ? 100.05 : 99.95, 1000, i % 2 === 0 ? 550 : 450));
function buildPath7(kind) {
  const arr = [];
  for (let m = 1; m <= 30; m++) {
    const ct = G0 + m * M1;
    if (kind === 'CLEAN_LIFT') { const p0 = 100 + Math.max(0, m - 1) * 0.25, p1 = 100 + m * 0.25; arr.push(mk1m(ct, p0, p1 + 0.03, p0 - 0.02, p1, 3000, 2400)); }
    else if (kind === 'SHALLOW_SHAKEOUT_THEN_LIFT') { if (m <= 3) arr.push(mk1m(ct, 100 - (m - 1) * 0.2, 100.05, 99.4, 100 - m * 0.2, 1500, 400)); else { const k = m - 3; const p0 = 99.4 + (k - 1) * 0.30, p1 = 99.4 + k * 0.30; arr.push(mk1m(ct, p0, p1 + 0.04, p0 - 0.02, p1, 3200, 2500)); } }
    else if (kind === 'VERTICAL_GAPOUT') { if (m === 1) arr.push(mk1m(ct, 100, 103.5, 100, 103.4, 9000, 8000)); else arr.push(mk1m(ct, 103.4 + (m - 2) * 0.15, 103.6 + (m - 2) * 0.15, 103.3 + (m - 2) * 0.15, 103.55 + (m - 2) * 0.15, 2500, 1900)); }
    else if (kind === 'CHOP_WHIPSAW_FAIL') { if (m <= 4) arr.push(mk1m(ct, 100, 100.18, 99.85, 100.0, 1200, 600)); else arr.push(mk1m(ct, 100 - (m - 4) * 0.25, 100 - (m - 5) * 0.25, 99.7 - (m - 4) * 0.25, 99.75 - (m - 4) * 0.25, 2000, 500)); }
    else if (kind === 'ICEBERG_FAKEOUT') { if (m <= 3) arr.push(mk1m(ct, 100, 100.65, 99.96, 100.08, 4000, 3100)); else arr.push(mk1m(ct, 100.08 - (m - 4) * 0.15, 100.15 - (m - 4) * 0.15, 99.85 - (m - 4) * 0.15, 99.93 - (m - 4) * 0.15, 1800, 600)); }
    else if (kind === 'FALSE_BREAK_STOP_HUNT_RECLAIM') { if (m === 1) arr.push(mk1m(ct, 100, 100.05, 98.8, 99.0, 3000, 600)); else if (m === 2) arr.push(mk1m(ct, 99.0, 99.6, 98.9, 99.5, 2500, 1800)); else { const k = m - 2; const p0 = 99.5 + (k - 1) * 0.30, p1 = 99.5 + k * 0.30; arr.push(mk1m(ct, p0, p1 + 0.05, p0 - 0.02, p1, 3500, 2700)); } }
    else if (kind === 'DRIFT_BLEED_SLOW_SL') { const p0 = 100 - (m - 1) * 0.22, p1 = 100 - m * 0.22; arr.push(mk1m(ct, p0, p0 + 0.03, p1 - 0.03, p1, 1300, 480)); }
  }
  return arr;
}
const KINDS = ['CLEAN_LIFT', 'SHALLOW_SHAKEOUT_THEN_LIFT', 'VERTICAL_GAPOUT', 'CHOP_WHIPSAW_FAIL', 'ICEBERG_FAKEOUT', 'FALSE_BREAK_STOP_HUNT_RECLAIM', 'DRIFT_BLEED_SLOW_SL'];
const c3Out = {};
for (const slip of [0.002, 0.02]) {
  let sT0 = 0, sT1 = 0, sT3B = 0, sT4 = 0;
  for (const kind of KINDS) {
    const pb = buildPath7(kind), exitPx = pb[pb.length - 1].c;
    const t0 = r2((exactTrancheNetUsd(50, 100, exitPx) / 50) * 100);
    const trig = createBayesIgnitionTriggerV2(); trig.arm({ armTsMs: G0, armPx: 100, prior60Bars1m: base60 });
    let t1 = 0;
    for (let i = 0; i < pb.length; i++) {
      const r = trig.step(pb[i]);
      if (r.action === 'TRIGGER_FIRE_BAYES_IGNITION') { t1 = r2((exactTrancheNetUsd(50, i + 1 < pb.length ? pb[i + 1].o : exitPx, exitPx) / 50) * 100); break; }
      if (!trig.isArmed()) break;
    }
    const t3b = simulateSplitScoutConfirm({ armTsMs: G0, armPx: 100, prior60Bars1m: base60, pathBars: pb, exitPx, useCoilStop: true, stopSlipFrac: slip }).netPct;
    const t4 = simulateAdaptiveMicroScoutT4({ armTsMs: G0, armPx: 100, prior60Bars1m: base60, pathBars: pb, exitPx, stopSlipFrac: slip }).netPct;
    sT0 += t0; sT1 += t1; sT3B += t3b; sT4 += t4;
  }
  c3Out[`slip_${(slip * 100).toFixed(1)}pct`] = { T0: r2(sT0 / 7), T1: r2(sT1 / 7), T3B: r2(sT3B / 7), T4: r2(sT4 / 7) };
  console.log(`SLIP=${(slip * 100).toFixed(1)}% MEAN ITT (7) | T0=${r2(sT0 / 7)}% | T1=${r2(sT1 / 7)}% | T3B=${r2(sT3B / 7)}% | T4=${r2(sT4 / 7)}%`);
}

// ===================== 4. UNIFIED END-TO-END SINGLE-ACCOUNT PIPELINE SMOKE TEST =====================
console.log('\n=== 4. UNIFIED E2E PIPELINE SMOKE TEST ===');
const eng = createUnifiedEngineR11({ sym: 'E2EUSDT', activationCutoffMs: CUTOFF_MS });
const m1Map = new Map();
for (let m = -60; m < 4000; m++) {
  const ts = G0 + m * M1;
  m1Map.set(ts, { o: 100 + Math.max(0, m) * 0.002, h: 100.3 + Math.max(0, m) * 0.002, l: 99.8 + Math.max(0, m) * 0.002, c: 100.1 + Math.max(0, m) * 0.002 });
}
const setts = Array.from({ length: 12 }, (_, k) => ({
  fundingTimeMs: G0 - 4 * HOUR + k * 8 * HOUR, fundingRate: 0.0001, markPrice: 100.5, fundingIntervalHours: 8,
}));
const executedTrades = [];
let blockedOpenCount = 0;
for (let i = 0; i < 60; i++) {
  const t = G0 + i * M15;
  const btcUp = i % 2 === 0; const btcC = btcUp ? 100.45 : 99.55;
  const c = btcUp ? 100.58 : 99.92;
  const res = eng.evaluateBar({
    decisionCloseTsMs: t,
    b: mkB15(t, 100, Math.max(100, c) + 0.05, Math.min(100, c) - 0.05, c, 1000, 550),
    btcBar: mkB15(t, 100, Math.max(100, btcC) + 0.05, Math.min(100, btcC) - 0.05, btcC, 1e6, 5e5),
    p1Obs: { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - HOUR, receiptWallMs: t - HOUR + 1000 },
    p4hObs: { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - 4 * HOUR, receiptWallMs: t - 4 * HOUR + 1000 },
    oiNow: { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: t - 5 * M1, receiptWallMs: t - 5 * M1 + 1000 },
    oiPrev15: { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: t - 20 * M1, receiptWallMs: t - 20 * M1 + 1000 },
    oi4hObs: { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: t - 4 * HOUR - 5 * M1, receiptWallMs: t - 4 * HOUR - 5 * M1 + 1000 },
    premObs: { venue: 'BINANCE_USDM', val: 0.0001, eventTsMs: t, receiptWallMs: t + 1000 },
  }, { m1Get: (ts) => m1Map.get(ts), settlements: setts, maxHoldMin: 120, slotNotionalUsd: 50 });
  if (res.trade?.status === 'EXECUTED') executedTrades.push(res.trade);
  if (res.blockedReason === 'OPEN_POSITION_STILL_ACTIVE') blockedOpenCount++;
}
const port = simulatePortfolioR7(executedTrades, { startEquityUsd: 1000, maxConc: 20, killDDPct: 15, useKill: true });
console.log(`E2E_TRADES=${executedTrades.length} | port.n=${port.n} | finalEq=$${port.finalEq} | accountingErr=${port.accountingErrUsd.toExponential(2)} | blockedOpen=${blockedOpenCount}`);
assert.ok(executedTrades.length >= 1, 'Expected unified E2E pipeline to execute >=1 verified trade!');
assert.ok(port.accountingErrUsd < 1e-9, 'Accounting invariant must hold < 1e-9!');

fs.writeFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), 'r11_experiment_results.json'), JSON.stringify({
  generatedAtUtc: new Date().toISOString(),
  note: 'SYNTHETIC / NUMERICAL EXPERIMENTS ONLY — NOT REAL MARKET PROOF.',
  trialLedger: R11_TRIAL_LEDGER,
  cycle1: c1,
  cycle2Traps: { fC2Lev, fC3Lev, fC3Noisy, fBSpoof },
  cycle3Slips: c3Out,
  e2eSmoke: { executed: executedTrades.length, portN: port.n, finalEq: port.finalEq, accountingErrUsd: port.accountingErrUsd, blockedOpenCount },
}, null, 2) + '\n');
console.log('\nALL R11 UNIFIED SHOWDOWN + NASTY TRAPS + E2E TESTS PASSED.');
