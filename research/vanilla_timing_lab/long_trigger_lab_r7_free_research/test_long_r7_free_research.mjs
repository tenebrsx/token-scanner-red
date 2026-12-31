/**
 * test_long_r7_free_research.mjs — Adversarial Break, First-Principles Verification & Self-Critique Suite
 * SYNTHETIC FIXTURES ONLY (NOT RESEARCH RESULTS / NOT MARKET PROOF!).
 * Run: /usr/bin/time -l nice -n 15 node --max-old-space-size=64 research/vanilla_timing_lab/long_trigger_lab_r7_free_research/test_long_r7_free_research.mjs
 */
import assert from 'node:assert/strict';
import * as R6B from '../long_trigger_lab_r6b_autopsy/engine_r6b.mjs';
import {
  M1, M15, HOUR, CUTOFF_MS,
  evaluateFactorialDualR7, simulatePortfolioR7,
  verifyPartialFirstBarTicks,
  createKyleSprtSignalR7, createMicroHazardTriggerR7,
  WALD_SPRT_DEFAULTS, R7_TRIAL_LEDGER,
} from './research_r7.mjs';

const G0 = Math.ceil((CUTOFF_MS + 4 * HOUR) / M15) * M15;
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`PASS [${passed}] ${name}`); };

// Deterministic LCG
const makeRng = (seed) => {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
};

// ---- 1. ADVERSARIAL BREAK OF R6B FACTORIAL: Simpson's / Selection-Bias Fake Interaction Mirage! ----
test('BREAK R6B FACTORIAL: zero-edge selection bias makes R6B report FAKE +5.0% interaction; R7 exposes it!', () => {
  // True effect = 0 everywhere! Bad regime episodes = -5% on ALL 4 cells; Good regime = +5% on ALL 4 cells.
  // Adversarially drop (null/skip) Y11 ONLY on the bad regime!
  const epsR6b = [];
  const epsR7 = [];
  for (let i = 0; i < 40; i++) {
    const bad = i < 20;
    const r = bad ? -5.0 : +5.0;
    epsR6b.push({
      c00: { dirNetPct: r, netPct: r, execTs: G0 + i * HOUR, predScore: 0.5, yOpp: bad ? 0 : 1 },
      c10: { dirNetPct: r, netPct: r, execTs: G0 + i * HOUR, predScore: 0.5, yOpp: bad ? 0 : 1 },
      c01: { dirNetPct: r, netPct: r, execTs: G0 + i * HOUR, predScore: 0.5, yOpp: bad ? 0 : 1 },
      c11: bad ? null : { dirNetPct: r, netPct: r, execTs: G0 + i * HOUR, predScore: 0.5, yOpp: 1 },
    });
    epsR7.push({
      c00: { status: 'FILLED', dirNetPct: r, execTs: G0 + i * HOUR, predScore: 0.5, yOpp: bad ? 0 : 1 },
      c10: { status: 'FILLED', dirNetPct: r, execTs: G0 + i * HOUR, predScore: 0.5, yOpp: bad ? 0 : 1 },
      c01: { status: 'FILLED', dirNetPct: r, execTs: G0 + i * HOUR, predScore: 0.5, yOpp: bad ? 0 : 1 },
      c11: bad ? { status: 'CENSORED_MISSING' } : { status: 'FILLED', dirNetPct: r, execTs: G0 + i * HOUR, predScore: 0.5, yOpp: 1 },
    });
  }
  const badOut = R6B.evaluateFactorial2x2R6b(epsR6b);
  assert.equal(badOut.decomposition.interaction_dirPct, 5.0, 'R6B mirage confirmed: FAKE +5.0% interaction from subset shift!');
  assert.equal(badOut.decomposition.signalEffect_Y10_minus_Y00.meanDelta, 0);

  const goodOut = evaluateFactorialDualR7(epsR7, { minBoundPct: -17, maxBoundPct: 30 });
  assert.equal(goodOut.complete4CellN, 20);
  assert.equal(goodOut.attritionPct, 50);
  assert.equal(goodOut.selectionRiskFlag, 'HIGH_ATTRITION_RELY_ON_ITT_MANSKI');
  assert.equal(goodOut.complete4CellWH.interaction_WH, 0, 'R7 complete-4-cell exposes TRUE 0 interaction!');
  assert.equal(goodOut.complete4CellWH.algebraicIdentityErr, 0);
  assert.ok(goodOut.ittManskiContrasts.interaction_WH.lo < 0 && goodOut.ittManskiContrasts.interaction_WH.hi > 0, 'Manski bounds straddle 0!');
  assert.equal(goodOut.trialLedger.conservativeGlobalForCi, 650);
});

// ---- 2. BREAK R6B PORTFOLIO: Inter-15m realized-dip MTM masking & drawdown leverage creep + partial tick gap ----
test('BREAK R6B PORTFOLIO: R6B misses intra-15m realized breach (<$850) & >1.0x creep; R7 catches both + tick gaps!', () => {
  // 5 coins enter at G0+1m ($200 each = $1000) and hit -$32 each (-$160 => eq=$840 < $850!) at G0+5m!
  // Wait: at G0+5m eq=$840, THEN a separate 1-slot trade could close +$20 at G0+12m?
  // Better: 4 coins stop at G0+5m (-$40 each => -$160 => eq=$840!), while 1 coin wins +$25 at G0+12m (eq=$865 by G0+15m!).
  const mkTr = (sym, entryTs, exitTs, notional, netUsd) => ({
    sym, status: 'EXECUTED', side: 1, entryTs, exitTs, entryPx: 100, qty: notional / 100,
    slotNotionalUsd: notional, actualEntryFeeUsd: 0.4, totalFeeUsd: 0.8,
    grossPriceUsd: netUsd + 0.8, fundingConservativeUsd: 0, netUsd,
    mtmMarks: [{ ts: G0 + 15 * M1, advPx: 100, clsPx: 100, accruedFundUsd: 0, actualEntryFeeUsd: 0.4, estAdvExitFeeUsd: 0.4, estClsExitFeeUsd: 0.4 }],
  });
  const trades = [
    mkTr('L1', G0 + M1, G0 + 5 * M1, 200, -40),
    mkTr('L2', G0 + M1, G0 + 5 * M1, 200, -40),
    mkTr('L3', G0 + M1, G0 + 5 * M1, 200, -40),
    mkTr('L4', G0 + M1, G0 + 5 * M1, 200, -40),
    mkTr('W1', G0 + M1, G0 + 12 * M1, 200, +25), // masks realized dip to $865 before G0+15m tick!
    mkTr('AFTER', G0 + 16 * M1, G0 + 30 * M1, 200, +10),
  ];
  const r6bPort = R6B.simulatePortfolioR6b(trades, { startEquityUsd: 1000, maxConc: 20, killDDPct: 15, useKill: true });
  const r7Port = simulatePortfolioR7(trades, { startEquityUsd: 1000, maxConc: 20, killDDPct: 15, useKill: true });
  assert.equal(r6bPort.killed, false, 'Confirmed R6B bug: missed intra-15m realized breach to $840!');
  assert.equal(r7Port.killed, true, 'R7 catches exact $840 breach immediately on closePos!');
  assert.equal(r7Port.killedReason, 'MTM_INIT_15');
  assert.equal(r7Port.skippedKilled, 1);
  assert.ok(r7Port.accountingErrUsd < 1e-9);

  // Leverage creep check: after realized eq drops to $900, 10x $100 slots = $1000 (>1.0x current eq $900!)
  const creepTrades = [
    mkTr('D1', G0 + M1, G0 + 2 * M1, 100, -100), // eq now $900!
    ...Array.from({ length: 10 }, (_, i) => mkTr(`N${i}`, G0 + 10 * M1, G0 + 60 * M1, 100, 0)),
  ];
  const noCap = simulatePortfolioR7(creepTrades, { startEquityUsd: 1000, maxConc: 20, useKill: false, capToCurrentEquity: false });
  const capped = simulatePortfolioR7(creepTrades, { startEquityUsd: 1000, maxConc: 20, useKill: false, capToCurrentEquity: true });
  assert.equal(noCap.n, 11);
  // 1 closed (D1, eq=$900) + 8 open ($800 gross, clsEq = $900 - 8*$0.80 fee = $893.60 < $900!), so 9th & 10th blocked!
  assert.equal(capped.n, 9, 'capToCurrentEquity blocked 9th & 10th $100 slots (fee-adjusted clsEq=$893.60 < $900)!');
  assert.equal(capped.skippedGross, 2);

  // Partial-first-bar tick-gap check
  assert.equal(verifyPartialFirstBarTicks([{ ts: G0 + 1000, px: 100 }, { ts: G0 + 25_000, px: 100 }], G0, G0 + M1, 5000).ok, false);
  assert.equal(verifyPartialFirstBarTicks([{ ts: G0 + 1000, px: 100 }, { ts: G0 + 4000, px: 100.1 }], G0, G0 + 7000, 5000).ok, true);
});

// ---- 3. ADVERSARIAL TORTURE OF OUR OWN S_ABSORP_KYLE_SPRT_V1 (incl. honest AR(1) self-critique!) ----
function feedBar(sig, t, o, c, qv, tbq, oiNow, oiPrev, prem, scale = 1, lag = 1000) {
  return sig.step({
    decisionCloseTsMs: t,
    b: { cnt: 15, o, c, qv: qv * scale, tbq: tbq * scale, receiptWallMs: t + lag },
    p1: 100,
    oiNow: { venue: 'BINANCE_USDM', oiBase: oiNow * scale, eventTsMs: t - 5 * M1, receiptWallMs: t - 5 * M1 + lag },
    oiPrev15: { venue: 'BINANCE_USDM', oiBase: oiPrev * scale, eventTsMs: t - 20 * M1, receiptWallMs: t - 20 * M1 + lag },
    premClose: prem,
  });
}

test('KYLE-SPRT: blocks spoof-wall & falling-knife, fires true absorption, 100x scale invariant, hard-resets gaps', () => {
  // Warmup helper: 14 alternating buy/sell balanced bars so medQv, ewmLamPos, ewmLamNeg initialize cleanly
  const warmup = (sig, scale = 1) => {
    for (let i = 0; i < 14; i++) {
      const t = G0 + i * M15;
      const buy = i % 2 === 0;
      feedBar(sig, t, 100, buy ? 100.5 : 99.5, 1000, buy ? 700 : 300, 1000, 1000, 0.0001, scale);
    }
  };

  // (a) Spoof-wall pulled when hit: heavy sell flow slices price straight DOWN (-1.0%/bar!) -> lamNeg spikes UP -> SPRT stays 0!
  const spoofSig = createKyleSprtSignalR7({ sym: 'SPOOFUSDT' });
  warmup(spoofSig);
  let spoofFires = 0;
  for (let i = 14; i < 34; i++) {
    const r = feedBar(spoofSig, G0 + i * M15, 100, 99.0, 1200, 200, 1005, 1000, -0.0005);
    if (r.action === 'ENTER_FIRST_EPISODE') spoofFires++;
  }
  assert.equal(spoofFires, 0);
  assert.equal(spoofSig.getState().sprtL, 0);

  // (b) Falling knife (aggressive shorts piling OI + dumping price): MUST stay pinned at 0!
  const knifeSig = createKyleSprtSignalR7({ sym: 'KNIFEUSDT' });
  warmup(knifeSig);
  let knifeFires = 0;
  for (let i = 14; i < 34; i++) {
    const r = feedBar(knifeSig, G0 + i * M15, 100, 98.9, 1500, 150, 1030, 1000, -0.002);
    if (r.action === 'ENTER_FIRST_EPISODE') knifeFires++;
  }
  assert.equal(knifeFires, 0);
  assert.equal(knifeSig.getState().sprtL, 0);

  // (c) True stealth trapped-short absorption (heavy sell flow hits stubborn bid, price barely moves, rising OI, healthy basis)
  // AND (d) 100x scale invariance check!
  const s1x = createKyleSprtSignalR7({ sym: 'THINUSDT' });
  const s100x = createKyleSprtSignalR7({ sym: 'DEEPUSDT' });
  warmup(s1x, 1); warmup(s100x, 100);
  let fire1x = null, fire100x = null;
  for (let i = 14; i < 34; i++) {
    const t = G0 + i * M15;
    const r1 = feedBar(s1x, t, 100, 99.98, 1300, 250, 1010, 1000, 0.0005, 1);
    const r100 = feedBar(s100x, t, 100, 99.98, 1300, 250, 1010, 1000, 0.0005, 100);
    if (r1.action === 'ENTER_FIRST_EPISODE' && !fire1x) fire1x = { i, sprtL: r1.sprtL };
    if (r100.action === 'ENTER_FIRST_EPISODE' && !fire100x) fire100x = { i, sprtL: r100.sprtL };
  }
  assert.ok(fire1x && fire1x.i >= 18, `Expected multi-bar SPRT fire (>=4 bars post-warmup), got ${JSON.stringify(fire1x)}`);
  assert.deepEqual(fire1x, fire100x, '100x volume difference MUST yield identical dimensionless SPRT fire!');
  assert.ok(WALD_SPRT_DEFAULTS.thresholdA > 4.38 && WALD_SPRT_DEFAULTS.thresholdA < 4.39);

  // (e) Missing bar / stale receipt / gap hard-resets SPRT = 0 (zero stale carryover!)
  assert.equal(feedBar(s1x, G0 + 34 * M15, 100, 99.98, 1300, 250, 1010, 1000, NaN).action, 'MISSING_OR_STALE_HARD_RESET');
  assert.equal(s1x.getState().sprtL, 0);
});

// ---- 3b. HONEST SELF-CRITIQUE: Measure empirical false-alarm rate under AR(1) autocorrelated noise! ----
test('SELF-CRITIQUE: quantify AR(1) autocorrelated noise false-alarm behavior vs Wald i.i.d. alpha=0.01', () => {
  const rng = makeRng(202612297);
  let firesIid = 0, firesAr1 = 0;
  const N_TRIALS = 200;
  const runNoiseStream = (rho) => {
    const sig = createKyleSprtSignalR7({ sym: 'NOISEUSDT' });
    let state = 0;
    for (let i = 0; i < 60; i++) {
      const eps = (rng() + rng() + rng() - 1.5) * 2; // approx Gaussian mean 0
      state = rho * state + Math.sqrt(1 - rho * rho) * eps;
      const tbqFrac = Math.max(0.15, Math.min(0.85, 0.5 + 0.12 * state));
      const ret = state * 0.002 + (rng() - 0.5) * 0.004;
      const oiDelta = (rng() - 0.5) * 4;
      const r = feedBar(sig, G0 + i * M15, 100, 100 * (1 + ret), 1000, 1000 * tbqFrac, 1000 + oiDelta, 1000, (rng() - 0.5) * 0.0004);
      if (r.action === 'ENTER_FIRST_EPISODE') return 1;
    }
    return 0;
  };
  for (let k = 0; k < N_TRIALS; k++) { firesIid += runNoiseStream(0); firesAr1 += runNoiseStream(0.75); }
  const faIid = (firesIid / N_TRIALS) * 100;
  const faAr1 = (firesAr1 / N_TRIALS) * 100;
  console.log(`  [SELF-CRITIQUE] Synthetic 60-bar noise false-alarm: i.i.d.=${faIid.toFixed(1)}% | AR1(0.75)=${faAr1.toFixed(1)}% (Wald nominal i.i.d. alpha=1.0%)`);
  // Under neutral zero-edge noise, drift penalty -mu1/2 keeps FA strictly low (<= 5%!)
  assert.ok(faIid <= 5.0 && faAr1 <= 10.0, `False alarms unexpectedly high: iid=${faIid}% ar1=${faAr1}%`);
});

// ---- 4. ADVERSARIAL TORTURE OF T_MICRO_HAZARD_TRIGGER_V1 ----
test('MICRO-HAZARD TIMING: blocks chase-pump & failed-coil, expires dead chop, fires ask-release strictly post-receipt', () => {
  const base60 = Array.from({ length: 60 }, (_, i) => ({
    o: 100, h: 100.12, l: 99.88, c: i % 2 === 0 ? 100.05 : 99.95, qv: 1000, tbq: i % 2 === 0 ? 550 : 450,
  }));
  const armTs = G0;
  const mkM1 = (minAfter, o, h, l, c, qv, tbq, lag = 1000) => ({
    venue: 'BINANCE_USDM', barCloseTsMs: armTs + minAfter * M1, receiptWallMs: armTs + minAfter * M1 + lag,
    o, h, l, c, qv, tbq,
  });

  // (a) Already-pumped chase trap (+5%) -> INVALIDATED_CHASE_CEILING
  const trigChase = createMicroHazardTriggerR7();
  trigChase.arm({ armTsMs: armTs, armPx: 100, prior60Bars1m: base60 });
  assert.equal(trigChase.step(mkM1(1, 100, 105, 100, 105, 5000, 4000)).action, 'INVALIDATED_CHASE_CEILING');

  // (b) Failed coil breakdown (-3%) -> INVALIDATED_ABSORP_FAILED
  const trigFail = createMicroHazardTriggerR7();
  trigFail.arm({ armTsMs: armTs, armPx: 100, prior60Bars1m: base60 });
  assert.equal(trigFail.step(mkM1(1, 100, 100, 97, 97.5, 5000, 1000)).action, 'INVALIDATED_ABSORP_FAILED');

  // (c) Dead chop timeout (121 flat mins) -> EXPIRED_NO_RELEASE
  const trigExp = createMicroHazardTriggerR7({ maxWaitMin: 120 });
  trigExp.arm({ armTsMs: armTs, armPx: 100, prior60Bars1m: base60 });
  assert.equal(trigExp.step(mkM1(121, 100, 100.1, 99.9, 100, 1000, 500)).action, 'EXPIRED_NO_RELEASE');

  // (d) True ask-release ignition on minute 4 -> strictly post-receipt (> readyTs) & saves 11m vs next 15m bar!
  const trigOk = createMicroHazardTriggerR7();
  trigOk.arm({ armTsMs: armTs, armPx: 100, prior60Bars1m: base60 });
  assert.equal(trigOk.step(mkM1(1, 100, 100.08, 99.95, 100.02, 1000, 520)).action, 'WAIT_IN_COIL');
  const fire = trigOk.step(mkM1(4, 100.02, 100.38, 100.00, 100.35, 3000, 2400, 1200));
  assert.equal(fire.action, 'TRIGGER_FIRE_MICRO_RELEASE');
  assert.equal(fire.execTs, armTs + 5 * M1); // receipt at +4m+1.2s -> next strict full 1m open at +5m!
  assert.equal(fire.leadSavedVsNext15mMin, 10);
});

// ---- 6. SECOND AUTOPSY FIXES: liquidation-cascade double-negative & stale lambda baseline reset ----
test('SECOND AUTOPSY: OI-falling liquidation cascade yields zFuel<=0 (no double-neg!) & stale lamPosAge>16 resets', () => {
  const sig = createKyleSprtSignalR7({ sym: 'LIQCASCUSDT' });
  for (let i = 0; i < 14; i++) {
    const buy = i % 2 === 0;
    feedBar(sig, G0 + i * M15, 100, buy ? 100.5 : 99.5, 1000, buy ? 700 : 300, 1000, 1000, 0.0001);
  }
  // Fragile dump WITH falling OI (de-leveraging cascade): MUST NOT flip zFuel positive!
  const casc = feedBar(sig, G0 + 14 * M15, 100, 99.0, 1500, 150, 960, 1000, -0.001);
  assert.ok(casc.u <= 0, `Expected u <= 0 during falling-OI dump cascade, got ${casc.u}`);
  assert.equal(casc.sprtL, 0);

  // 17 consecutive sell-only bars with zero buy bars => lamPosAge > 16 triggers STALE_LAMBDA_BASELINE_RESET!
  let sawStale = false;
  for (let i = 15; i < 36; i++) {
    const r = feedBar(sig, G0 + i * M15, 100, 99.98, 1200, 300, 1005, 1000, 0.0001);
    if (r.action === 'STALE_LAMBDA_BASELINE_RESET') sawStale = true;
  }
  assert.equal(sawStale, true);
  assert.equal(sig.getState().sprtL, 0);
});

console.log(`\nALL ${passed}/${passed} R7 ADVERSARIAL TORTURE & SELF-CRITIQUE TESTS PASSED (SYNTHETIC ONLY — NOT MARKET PROOF).`);
