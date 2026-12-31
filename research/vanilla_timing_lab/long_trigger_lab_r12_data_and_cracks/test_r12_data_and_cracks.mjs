/**
 * test_r12_data_and_cracks.mjs — Reproduce ALL Newly Exposed Cracks Against Frozen R9–R11
 * & Verify Every Minimal Fix in r12_crack_fixes.mjs (Long R12)
 *
 * Strictly synthetic + 1-tiny-file metadata reads (<64MB heap, <128MB RSS, ZERO network/archive scans).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, M15, HOUR, DAY, isExcludedLongSym, makeRng, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { createPathwayATrappedShortV3, createPathwayBFlushReclaimV1 } from '../long_trigger_lab_r9_first_principles/lab_r9.mjs';
import { createPathwayCDownsideBetaRsV2 } from '../long_trigger_lab_r10_synthesis/lab_r10.mjs';
import { createPathwayCDownsideBetaRsV3, createDetectorR11 } from '../long_trigger_lab_r11_unified/lab_r11.mjs';
import { createUnifiedEngineR11 } from '../long_trigger_lab_r11_unified/pipeline_r11.mjs';
import {
  createPathwayATrappedShortV3R12,
  createPathwayBFlushReclaimV1R12,
  createUnifiedEngineR12,
  createDetectorR11R12,
  normalizeMultivenueSeries,
  parseFredCsvCausal,
  lookupFredAsOf,
  assessAssetClassEligibility,
} from './r12_crack_fixes.mjs';

const G0 = Date.UTC(2026, 6, 1, 0, 0, 0); // clean grid well before CUTOFF_MS
const mkB15 = (t, o, h, l, c, qv, tbq, venue = 'BINANCE_USDM', lag = 1000) => ({
  venue, isClosed: true, cnt: 15, barOpenTsMs: t - M15, barCloseTsMs: t, receiptWallMs: t + lag, o, h, l, c, qv, tbq,
});
const mkB1 = (t, o, h, l, c, qv = 100, tbq = 60, venue = 'BINANCE_USDM', lag = 1000) => ({
  venue, isClosed: true, cnt: 1, barOpenTsMs: t - M1, barCloseTsMs: t, receiptWallMs: t + lag, o, h, l, c, qv, tbq,
});

// Helper: build valid Pathway B flush + reclaim sequence with customizable oi4hObs receiptWallMs
function runPathwayBSequence(factory, oi4hRxFn) {
  const p = factory({ sym: 'FLUSHTEST' });
  let armed = false, fired = false, lastAction = null;
  for (let i = 20; i <= 28; i++) {
    const t = G0 + i * M15;
    const isFlush = i === 25;
    const isRec = i === 26;
    const b = mkB15(
      t,
      isFlush ? 98 : (isRec ? 95 : 100),
      isFlush ? 98.2 : (isRec ? 97.6 : 100.1),
      isFlush ? 93.5 : (isRec ? 94.8 : 99.9),
      isFlush ? 94.0 : (isRec ? 97.4 : 100.0),
      isFlush ? 3000 : 1200,
      isFlush ? 200 : 900,
    );
    const p4hObs = { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - 4 * HOUR, receiptWallMs: t - 4 * HOUR + 1000 };
    const oiNow = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: isFlush ? 960 : (isRec ? 965 : 1000), eventTsMs: t - 5 * M1, receiptWallMs: t - 5 * M1 + 1000 };
    const oiPrev15 = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: isFlush ? 990 : (isRec ? 960 : 1000), eventTsMs: t - 20 * M1, receiptWallMs: t - 20 * M1 + 1000 };
    const oi4hEventTs = oiNow.eventTsMs - 4 * HOUR;
    const oi4hObs = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: oi4hEventTs, receiptWallMs: oi4hRxFn(t, oi4hEventTs) };
    const premObs = { venue: 'BINANCE_USDM', val: 0.0005, eventTsMs: t, receiptWallMs: t + 1000 };
    const res = p.step({ decisionCloseTsMs: t, b, p4hObs, oiNow, oiPrev15, oi4hObs, premObs });
    lastAction = res.action;
    if (res.action === 'FLUSH_ARMED') armed = true;
    if (res.fired) { fired = true; break; }
  }
  return { armed, fired, lastAction };
}

console.log('=== LONG R12: CRACK REPRODUCTIONS & FIX VERIFICATIONS ===');

// ---------- TEST 1: Unmasked OLS_LEVERAGE_TRAP (reproduces run_and_test_r11.mjs masking bug!) ----------
{
  // In R11's test, i=20 pushed hi24=102.55 so b.c=100.45 < 100.50 blocked BOTH C2 and C3!
  // Unmasked version: move the outlier spike earlier OR lift later closes within 2% of hi24? Better:
  // Put spike of +1.6% on a small BTC -0.20% bar (altRet/btcRet = -8.0x!), keeping hi24 = 101.65 so 100.45 >= 101.65*0.98 = 99.62!
  const c2Masked = createPathwayCDownsideBetaRsV2({ sym: 'LEV_MASKED' });
  const c3Masked = createPathwayCDownsideBetaRsV3({ sym: 'LEV_MASKED' });
  let mC2 = 0, mC3 = 0;
  for (let i = 0; i < 40; i++) {
    const t = G0 + i * M15;
    const btcUp = i % 2 === 0;
    const btcC = btcUp ? 100.4 : 99.6;
    const c = i === 20 ? 102.5 : (btcUp ? 100.45 : 99.65);
    const b = mkB15(t, 100, Math.max(100, c) + 0.05, Math.min(100, c) - 0.05, c, 1000, 500);
    const btcBar = mkB15(t, 100, Math.max(100, btcC) + 0.05, Math.min(100, btcC) - 0.05, btcC, 1e6, 5e5);
    if (c2Masked.step({ decisionCloseTsMs: t, b, btcBar }).fired) mC2++;
    if (c3Masked.step({ decisionCloseTsMs: t, b, btcBar }).fired) mC3++;
  }
  assert.equal(mC2, 0, 'Original R11 masked test blocked C2 via hi24');
  assert.equal(mC3, 0, 'Original R11 masked test blocked C3 via hi24');

  // NOW unmasked: BTC drops -0.40% on bar 20 while alt spikes +1.65% (100 -> 101.65), hi24 = 101.70 -> 0.98*hi24 = 99.666!
  // Every bar close (>=99.68) passes hi24 gate! OLS betaNeg collapses from ~0.80 to ~0.35 (<=0.72 -> FIRES!),
  // while median-ratio betaNeg stays ~0.80 (>0.72 -> BLOCKED)!
  const c2Un = createPathwayCDownsideBetaRsV2({ sym: 'LEV_UNMASKED' });
  const c3Un = createPathwayCDownsideBetaRsV3({ sym: 'LEV_UNMASKED' });
  let uC2 = 0, uC3 = 0, c2Sample = null, c3Sample = null;
  for (let i = 0; i < 40; i++) {
    const t = G0 + i * M15;
    const btcUp = i % 2 === 0 && i !== 20;
    const btcC = i === 20 ? 99.6 : (btcUp ? 100.4 : 99.6);
    const c = i === 20 ? 101.65 : (btcUp ? 100.48 : 99.68);
    const b = mkB15(t, 100, Math.max(100, c) + 0.05, Math.min(100, c) - 0.05, c, 1000, 500);
    const btcBar = mkB15(t, 100, Math.max(100, btcC) + 0.05, Math.min(100, btcC) - 0.05, btcC, 1e6, 5e5);
    const r2v = c2Un.step({ decisionCloseTsMs: t, b, btcBar });
    const r3v = c3Un.step({ decisionCloseTsMs: t, b, btcBar });
    if (r2v.fired) { uC2++; c2Sample = c2Sample || r2v; }
    if (r3v.fired) uC3++;
    if (i === 21) c3Sample = r3v;
  }
  assert.ok(uC2 >= 1, `Unmasked OLS attack MUST actually break C2_OLS (got uC2=${uC2})`);
  assert.equal(uC3, 0, `Unmasked OLS attack MUST still be blocked by C3_ROBUST (got uC3=${uC3})`);
  console.log(`[PASS] Test 1 (OLS_LEVERAGE_TRAP unmasked): R11 masked=(C2=${mC2},C3=${mC3}) | unmasked=(C2=${uC2} BROKEN betaNeg=${c2Sample.betaNeg}/${c2Sample.betaPos}, C3=${uC3} HELD betaNeg=${c3Sample.betaNeg}/${c3Sample.betaPos})`);
}

// ---------- TEST 2: Pathway A R9D_MSSD_SR bug + qvHist/premHist gap leak ----------
{
  const srcR9 = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r9_first_principles/lab_r9.mjs', 'utf8');
  assert.ok(srcR9.includes("arch: 'R9D_MSSD_SR'"), 'Frozen lab_r9.mjs indeed wires R9D_MSSD_SR instead of R9C_MULTISCALE_SR');
  const pAFixed = createPathwayATrappedShortV3R12({ sym: 'GAPTEST' });
  assert.equal(pAFixed.detectorArch, 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR');
  const okBar = (t) => ({
    decisionCloseTsMs: t,
    b: mkB15(t, 100, 100.1, 99.9, 100, 1000, 500),
    p1Obs: { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - HOUR, receiptWallMs: t - HOUR + 1000 },
    oiNow: { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1010, eventTsMs: t - 5 * M1, receiptWallMs: t - 5 * M1 + 1000 },
    oiPrev15: { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: t - 20 * M1, receiptWallMs: t - 20 * M1 + 1000 },
    premObs: { venue: 'BINANCE_USDM', val: 0, eventTsMs: t, receiptWallMs: t + 1000 },
  });
  pAFixed.step(okBar(G0));
  pAFixed.step(okBar(G0 + M15));
  assert.equal(pAFixed.getHistoryLen(), 2);
  // Trigger a 2-bar gap -> qvHist MUST clear to 0 (then refill to 1 on the post-gap bar)!
  pAFixed.step(okBar(G0 + 4 * M15));
  assert.equal(pAFixed.getHistoryLen(), 1, 'R12 Pathway A clears qvHist/premHist on gap');
  console.log('[PASS] Test 2 (Pathway A wiring & gap leak): frozen lab_r9 uses R9D_MSSD_SR | R12 wires R11A + clears qvHist/premHist on gap');
}

// ---------- TEST 3: Pathway B oi4hObs missing/late/future receipt leak ----------
{
  // A) Frozen R9 accepts missing receiptWallMs (undefined) AND post-decision future receipt!
  const r9MissingRx = runPathwayBSequence(createPathwayBFlushReclaimV1, () => undefined);
  const r9LateRx = runPathwayBSequence(createPathwayBFlushReclaimV1, (t) => t + 10 * HOUR);
  assert.equal(r9MissingRx.fired, true, 'Reproduced R9 crack: missing oi4hObs.receiptWallMs fired');
  assert.equal(r9LateRx.fired, true, 'Reproduced R9 crack: +10h future oi4hObs.receiptWallMs fired');

  // B) R12 blocks missing, late, AND stale oi4hObs receipts — while still firing when receipt is valid & timely!
  const r12MissingRx = runPathwayBSequence(createPathwayBFlushReclaimV1R12, () => undefined);
  const r12LateRx = runPathwayBSequence(createPathwayBFlushReclaimV1R12, (t) => t + 10 * HOUR);
  const r12StaleRx = runPathwayBSequence(createPathwayBFlushReclaimV1R12, (_t, ev) => ev + 5 * M1);
  const r12GoodRx = runPathwayBSequence(createPathwayBFlushReclaimV1R12, (_t, ev) => ev + 1_000);
  assert.equal(r12MissingRx.fired, false);
  assert.equal(r12LateRx.fired, false);
  assert.equal(r12StaleRx.fired, false);
  assert.equal(r12GoodRx.fired, true);
  console.log(`[PASS] Test 3 (Pathway B oi4hObs receipt): R9 leaked missing=${r9MissingRx.fired}, +10h=${r9LateRx.fired} | R12 blocked=(miss/late/stale) good=${r12GoodRx.fired}`);
}

// ---------- TEST 4: pipeline_r11.mjs bugs (T0_IMMEDIATE, maxRx btcBar/oi4hObs, fail-open CENSORED) ----------
{
  const srcP11 = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r11_unified/pipeline_r11.mjs', 'utf8');
  assert.ok(!srcP11.includes('createBayesIgnitionTriggerV2'), 'Frozen pipeline_r11.mjs does NOT wire T1_BAYES_V2');
  assert.ok(!srcP11.includes('oi4hObs?.receiptWallMs'), 'Frozen pipeline_r11.mjs omits oi4hObs.receiptWallMs in maxRx');
  assert.ok(srcP11.includes('inp.btcBar?.receiptWallMs'), 'Frozen pipeline_r11.mjs includes btcBar.receiptWallMs unconditionally');

  // Prove runtime fail-open CENSORED bug on frozen R11 vs fail-closed lock on R12!
  const feedFlushAndTwoOpportunities = (engine, isR12) => {
    const out = [];
    // Flush + Reclaim #1 (missing 1m bar -> CENSORED_GAP_1M!)
    const entryBarA = G0 + 26 * M15 + M1;       // R12 scoped entry (1m after +1s)
    const entryBarB = G0 + 26 * M15 + 11 * M1;  // R11 delayed entry (1m after +600s btcBar lag)
    const baseOpts = {
      m1Get: (ts) => (ts === entryBarA || ts === entryBarB ? { o: 97.4, h: 97.5, l: 97.3, c: 97.45 } : null), // enters, then mid-hold 1m gap -> CENSORED!
      settlements: [],
      slotNotionalUsd: 50,
    };
    const stepBar = (i, isFlush, isRec, btcLag = 1000, oi4hLag = 1000) => {
      const t = G0 + i * M15;
      const b = mkB15(t, isFlush ? 98 : (isRec ? 95 : 100), isFlush ? 98.2 : (isRec ? 97.6 : 100.1), isFlush ? 93.5 : (isRec ? 94.8 : 99.9), isFlush ? 94.0 : (isRec ? 97.4 : 100.0), isFlush ? 3000 : 1200, isFlush ? 200 : 900);
      const p4hObs = { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - 4 * HOUR, receiptWallMs: t - 4 * HOUR + 1000 };
      const oiNow = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: isFlush ? 960 : (isRec ? 965 : 1000), eventTsMs: t - 5 * M1, receiptWallMs: t - 5 * M1 + 1000 };
      const oiPrev15 = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: isFlush ? 990 : (isRec ? 960 : 1000), eventTsMs: t - 20 * M1, receiptWallMs: t - 20 * M1 + 1000 };
      const oi4hEv = oiNow.eventTsMs - 4 * HOUR;
      const oi4hObs = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: oi4hEv, receiptWallMs: oi4hEv + oi4hLag };
      const premObs = { venue: 'BINANCE_USDM', val: 0.0005, eventTsMs: t, receiptWallMs: t + 1000 };
      const btcBar = mkB15(t, 100, 100.1, 99.9, 100, 1e6, 5e5, 'BINANCE_USDM', btcLag);
      const p1Obs = { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - HOUR, receiptWallMs: t - HOUR + 1000 };
      return engine.evaluateBar({ decisionCloseTsMs: t, b, p1Obs, p4hObs, oiNow, oiPrev15, oi4hObs, premObs, btcBar }, baseOpts);
    };
    // Episode 1: flush at i=25, reclaim at i=26 with SLOW btcBar (+10 min lag, irrelevant to Pathway B!)
    for (let i = 20; i <= 24; i++) stepBar(i, false, false);
    stepBar(25, true, false);
    out.push(stepBar(26, false, true, 600_000, 1000));
    // Episode 2: fresh flush at i=27, reclaim at i=28 (must be BLOCKED if Episode 1 is CENSORED!)
    stepBar(27, true, false);
    out.push(stepBar(28, false, true, 1000, 1000));
    return out;
  };
  const r11Out = feedFlushAndTwoOpportunities(createUnifiedEngineR11({ sym: 'CENS', activationCutoffMs: G0 - DAY }), false);
  const r12Out = feedFlushAndTwoOpportunities(createUnifiedEngineR12({ sym: 'CENS', activationCutoffMs: G0 - DAY, entryMode: 'T0_IMMEDIATE' }), true);
  // Prove R11 let btcBar delay Pathway B by 10m!
  assert.equal(r11Out[0].exec.readyTs, G0 + 26 * M15 + 600_000, 'R11 btcBar artificially delayed Pathway B!');
  // Prove R12 kept maxRx scoped to Pathway B (+1s, ignoring unused +10m btcBar!)
  assert.equal(r12Out[0].maxRx, G0 + 26 * M15 + 1_000, 'R12 ignores unused btcBar receipt for Pathway B!');
  assert.equal(r12Out[0].exec.readyTs, G0 + 26 * M15 + 1_000, 'R12 exec.readyTs not delayed by unused btcBar!');
  // Prove R11 allowed duplicate Episode 2 after Episode 1 returned CENSORED!
  assert.ok(r11Out[0].trade.status.startsWith('CENSORED') && r11Out[1].trade !== null, `R11 failed open on CENSORED! (status=${r11Out[0].trade.status})`);
  // Prove R12 fail-closed locked Episode 2!
  assert.ok(r12Out[0].trade.status.startsWith('CENSORED') && r12Out[1].blockedReason === 'FAIL_CLOSED_UNKNOWN_OPEN_LOCK', `R12 locked fail-closed on CENSORED! (status=${r12Out[0].trade.status}, b=${r12Out[1].blockedReason})`);

  // Also prove R12 entryMode='T1_BAYES_V2' genuinely wires T1 (blocks when prior60Bars1m missing instead of silently firing T0!)
  const r12T1 = createUnifiedEngineR12({ sym: 'T1CHECK', entryMode: 'T1_BAYES_V2' });
  const t1Res = [];
  for (let i = 20; i <= 26; i++) {
    const t = G0 + i * M15;
    const isFlush = i === 25, isRec = i === 26;
    const b = mkB15(t, isFlush ? 98 : (isRec ? 95 : 100), isFlush ? 98.2 : (isRec ? 97.6 : 100.1), isFlush ? 93.5 : (isRec ? 94.8 : 99.9), isFlush ? 94.0 : (isRec ? 97.4 : 100.0), isFlush ? 3000 : 1200, isFlush ? 200 : 900);
    const p4hObs = { venue: 'BINANCE_USDM', px: 100, eventTsMs: t - 4 * HOUR, receiptWallMs: t - 4 * HOUR + 1000 };
    const oiNow = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: isFlush ? 960 : (isRec ? 965 : 1000), eventTsMs: t - 5 * M1, receiptWallMs: t - 5 * M1 + 1000 };
    const oiPrev15 = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: isFlush ? 990 : (isRec ? 960 : 1000), eventTsMs: t - 20 * M1, receiptWallMs: t - 20 * M1 + 1000 };
    const oi4hEv = oiNow.eventTsMs - 4 * HOUR;
    const oi4hObs = { venue: 'BINANCE_USDM', oiUnit: 'BASE_TOKEN', oiBase: 1000, eventTsMs: oi4hEv, receiptWallMs: oi4hEv + 1000 };
    const premObs = { venue: 'BINANCE_USDM', val: 0.0005, eventTsMs: t, receiptWallMs: t + 1000 };
    t1Res.push(r12T1.evaluateBar({ decisionCloseTsMs: t, b, p4hObs, oiNow, oiPrev15, oi4hObs, premObs }, { m1Get: () => null, settlements: [] }));
  }
  assert.equal(t1Res[t1Res.length - 1].blockedReason, 'T1_MISSING_PRIOR60');
  console.log('[PASS] Test 4 (pipeline_r11 cracks): R11 btcBar delayed Path B +600s & failed open on CENSORED | R12 scoped maxRx (+1s), locked fail-closed, wired T1_BAYES_V2');
}

// ---------- TEST 5: R11A garchMult linear-ramp behavior (RAW_MAD vs DIFF_MAD, measured honestly!) ----------
{
  const measureRamp = (mode, isDiff) => {
    const rng = makeRng(20261231);
    const det = isDiff ? createDetectorR11R12({ garchVolMode: 'DIFF_MAD', thresholdH: 4.0, winSize: 96, guardGap: 16, warmup: 24, nwLag: 10 }) : createDetectorR11({ arch: 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR', thresholdH: 4.0, winSize: 96, guardGap: 16, warmup: 24, nwLag: 10 });
    let fireBar = null;
    for (let i = 0; i < 160; i++) {
      // Box-Muller noise sigma = 0.25
      const u1 = Math.max(rng(), 1e-12), u2 = rng();
      const eps = 0.25 * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      const ramp = i >= 112 ? 0.06 * (i - 111) : 0; // gradual linear drift starting at i=112
      const res = det.step(ramp + eps);
      if (i >= 112 && res.fired && fireBar === null) fireBar = i - 111;
    }
    return fireBar;
  };
  // Measure GARCH burst false-alarm protection on pure noise too (single quick check, 800 bars)
  const measureGarchBurst = (isDiff) => {
    const rng = makeRng(424242);
    const det = isDiff ? createDetectorR11R12({ garchVolMode: 'DIFF_MAD', thresholdH: 4.0, winSize: 96, guardGap: 16, warmup: 24, nwLag: 10 }) : createDetectorR11({ arch: 'R11A_MAD_GARCH_2SCALE_CUSUM_2BAR', thresholdH: 4.0, winSize: 96, guardGap: 16, warmup: 24, nwLag: 10 });
    let fas = 0;
    for (let i = 0; i < 800; i++) {
      const u1 = Math.max(rng(), 1e-12), u2 = rng();
      const sig = (i % 100 >= 60 && i % 100 < 80) ? 0.75 : 0.25;
      const eps = sig * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      if (det.step(eps).fired) fas++;
    }
    return fas;
  };
  const rampRaw = measureRamp('RAW_MAD', false);
  const rampDiff = measureRamp('DIFF_MAD', true);
  const faRaw = measureGarchBurst(false);
  const faDiff = measureGarchBurst(true);
  // Report exact measured values honestly (don't assert a fabricated speedup if small!).
  assert.ok(rampRaw !== null && rampDiff !== null, 'Both detect gradual ramp');
  console.log(`[PASS] Test 5 (R11A linear-ramp vs GARCH probe): rampDelay=(RAW_MAD=${rampRaw}b, DIFF_MAD=${rampDiff}b) | GARCH_burst_FA_per_800=(RAW=${faRaw}, DIFF=${faDiff})`);
}

// ---------- TEST 6: Data hygiene (DESC OKX, empty bspot, FRED '.' & pubLag, equity metadata) ----------
{
  const C = path.join(os.homedir(), 'token_scanner_cache');
  const okxRaw = JSON.parse(fs.readFileSync(path.join(C, 'frontier_data/multivenue_1d/okx_AAVEUSDT.json'), 'utf8'));
  const bspotEmpty = JSON.parse(fs.readFileSync(path.join(C, 'frontier_data/multivenue_1d/bspot_LITUSDT.json'), 'utf8'));
  const nOkx = normalizeMultivenueSeries(okxRaw);
  const nEmpty = normalizeMultivenueSeries(bspotEmpty);
  assert.equal(nOkx.ok, true);
  assert.equal(nOkx.wasReversed, true, 'OKX file really is reverse-sorted!');
  assert.equal(nOkx.nonMidnightAnchor, true, 'OKX file really uses non-midnight UTC anchor!');
  assert.ok(nOkx.rows[0][0] < nOkx.rows[nOkx.rows.length - 1][0], 'Normalized OKX sorted ASC!');
  assert.equal(nEmpty.ok, false);
  assert.equal(nEmpty.reason, 'EMPTY_SERIES');

  const vixCsv = 'observation_date,VIXCLS\n2026-12-18,15.20\n2026-12-21,.\n2026-12-22,16.40\n';
  const parsed = parseFredCsvCausal(vixCsv, { pubLagMs: 2 * DAY });
  assert.equal(parsed.missingCount, 1);
  assert.equal(parsed.rows[1].value, null, "FRED '.' parsed as null, NOT 0 or NaN!");
  // At 2026-12-22 00:00Z, 2026-12-22 value MUST NOT be visible (2d pubLag -> visible 2026-12-24 00:00Z)!
  assert.equal(lookupFredAsOf(parsed.rows, Date.parse('2026-12-22T00:00:00Z')).dateStr, '2026-12-18');
  assert.equal(lookupFredAsOf(parsed.rows, Date.parse('2026-12-24T00:00:00Z')).dateStr, '2026-12-22');

  // Equity exclusion leak check + fail-closed metadata gate!
  const leaked = ['AAOIUSDT', 'SNDKUSDT', 'GLDUSDT', 'SLVUSDT', 'ABBVUSDT', 'ACNUSDT', 'AKAMUSDT', 'CRMLUSDT', 'CXMTUSDT', 'NBISUSDT', 'NGUSDT'];
  const missed = leaked.filter((s) => !isExcludedLongSym(s));
  assert.equal(missed.length, leaked.length, 'All 11 verified stock/ETF/commodity tickers slip past isExcludedLongSym!');
  assert.equal(assessAssetClassEligibility({ sym: 'AAOIUSDT', exchangeMeta: null }).reason, 'BLOCKED_MISSING_EXCHANGE_METADATA');
  assert.equal(assessAssetClassEligibility({ sym: 'AAOIUSDT', exchangeMeta: { contractType: 'PERPETUAL', underlyingType: 'EQUITY' } }).reason, 'BLOCKED_UNDERLYING_EQUITY');
  assert.equal(assessAssetClassEligibility({ sym: 'FUSDT', exchangeMeta: { contractType: 'PERPETUAL', underlyingType: 'COIN' } }).eligible, true);
  console.log(`[PASS] Test 6 (Data hygiene & equity leak): OKX_reversed=${nOkx.wasReversed} nonMidnight=${nOkx.nonMidnightAnchor} bspotEmpty=${nEmpty.reason} | FRED_dot=null lag_OK | equityLeaks=${missed.length}/11 metadataGate=PASS`);
}

console.log('=== ALL 6/6 R12 CRACK REPRODUCTION & FIX VERIFICATION GROUPS PASSED ===');
