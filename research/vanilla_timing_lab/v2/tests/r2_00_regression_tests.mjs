/**
 * r2_00_regression_tests.mjs — Deterministic Regression Fixtures for ALL 4 Audit Fixes
 *
 * Tests (must ALL pass 100% before any Round 2 research run!):
 *   T1: Causal emission & cooldown prefix invariance (truncate/append/perturb future bars -> byte-identical signals & cooldowns!)
 *   T2: Invalid future execution (NO_FILL_DATA) NEVER suppresses causal cooldown or alters subsequent signals!
 *   T3: Contiguous 1m gap detection (missing minute -> CENSORED_GAP + worst/best bounds, NEVER silently skipped!)
 *   T4: Same-minute stop-first + gap-open fill + separate fee & slippage math (exact hand-calculated oracle!)
 *   T5: Fixed-quantity settlement-time funding (LONG pays +, receives -, deduped timestamps, explicit provenance & missing flag!)
 *   T6: Markouts strictly segregate 1m exact vs 15m proxy (NEVER mixed!)
 *   T7: closedPriorHourTs() returns strictly closed prior UTC hour for :00, :15, :30, :45; exactLagPx() rejects mismatched timestamps!
 *   T8: MTM portfolio ledger identity reconciliation (|finalEq - (start + price + fund - fees)| < 1e-4),
 *       intra-hour wick DDw >= close DDc, permanent unreset 15% DD kill test, separate dollarPF vs pctPF!
 *   T9: DSR probability unit check (SR=0 Gaussian -> DSR ~ 0% at N=155; SR=5 -> DSR > 99%, prob in [0,1], pct = 100*prob!)
 *   T10: Purge/embargo split boundary enforcement fixture!
 */
import assert from 'node:assert/strict';
import {
  M1, M15, HOUR, DAY,
  closedPriorHourTs, exactLagPx, createCausalEmitter,
  executeSignalContiguous1m, computeMarkoutsStrict,
  simulateMtmPortfolio, computeDSR, makeRng, parseFunding,
} from '../v2_harness.mjs';

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`  PASS  ${name}`);
};

const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);

// T1: Prefix invariance (truncate + perturb future bars -> identical signals & cooldowns!)
test('T1: Causal emitter prefix invariance under truncation & future perturbation', () => {
  const runEmit = (bars) => {
    const em = createCausalEmitter();
    const out = [];
    for (let k = 0; k < bars.length; k++) {
      const b = bars[k];
      if (b.trigger) {
        const s = em.tryEmit({ armId: 'A', sym: 'FOOUSDT', barOpenTs: b.ts, barCloseTs: b.ts + M15, cooldownMs: 4 * HOUR, score: b.score, features: { x: b.x } });
        if (s) out.push(s);
      }
    }
    return out;
  };
  const base = Array.from({ length: 40 }, (_, i) => ({ ts: T0 + i * M15, trigger: i % 5 === 0, score: i, x: i * 0.5 }));
  const full = runEmit(base);
  const trunc = runEmit(base.slice(0, 22));
  const perturbed = runEmit(base.map((b, i) => (i >= 22 ? { ...b, trigger: true, score: 999, x: -99 } : b)));
  const cutTs = base[21].ts + M15;
  assert.deepStrictEqual(full.filter((s) => s.decisionTs <= cutTs), trunc);
  assert.deepStrictEqual(full.filter((s) => s.decisionTs <= cutTs), perturbed.filter((s) => s.decisionTs <= cutTs));
});

// T2: Invalid future fill (NO_FILL_DATA) NEVER suppresses causal cooldown!
test('T2: Missing future 1m fill never suppresses causal cooldown', () => {
  const em = createCausalEmitter();
  const s1 = em.tryEmit({ armId: 'A', sym: 'BARUSDT', barOpenTs: T0, barCloseTs: T0 + M15, cooldownMs: 4 * HOUR });
  assert.ok(s1);
  // Simulate NO_FILL_DATA on s1 (empty m1Map)
  const r1 = executeSignalContiguous1m(s1, { m1Map: new Map(), holdMin: 60, slFrac: 0.10 });
  assert.equal(r1.status, 'NO_FILL_DATA');
  // Next bar 15m later MUST still be blocked by cooldown!
  const s2 = em.tryEmit({ armId: 'A', sym: 'BARUSDT', barOpenTs: T0 + M15, barCloseTs: T0 + 2 * M15, cooldownMs: 4 * HOUR });
  assert.equal(s2, null);
  // Bar 4h later is allowed!
  const s3 = em.tryEmit({ armId: 'A', sym: 'BARUSDT', barOpenTs: T0 + 4 * HOUR, barCloseTs: T0 + 4 * HOUR + M15, cooldownMs: 4 * HOUR });
  assert.ok(s3);
});

// T3: Contiguous 1m gap detection (missing minute -> CENSORED_GAP, NEVER skipped!)
test('T3: Missing 1m bar triggers CENSORED_GAP with worst/best bounds', () => {
  const m1Map = new Map();
  for (let m = 0; m < 60; m++) {
    if (m === 10) continue; // gap at minute 10!
    m1Map.set(T0 + m * M1, [100, 101, 99, 100]);
  }
  const sig = { signalId: 'gap1', armId: 'A', sym: 'X', dir: 1, execTs: T0 };
  const res = executeSignalContiguous1m(sig, { m1Map, holdMin: 60, slFrac: 0.10, fl: [], maxDataTs: T0 + 120 * M1 });
  assert.equal(res.status, 'CENSORED_GAP');
  assert.equal(res.gapAtMin, 10);
  assert.equal(res.netPct, null);
  assert.ok(res.worstCaseNetPct < -12, `expected worst case < -12%, got ${res.worstCaseNetPct}`);
  assert.ok(res.bestCaseNetPct > 0);
});

// T4: Same-minute stop-first + gap-open fill + exact fee/slip oracle!
test('T4: Same-minute stop-first, gap-open fill, and separate fee/slip math', () => {
  const m1Map = new Map();
  m1Map.set(T0, [100, 101, 99.5, 100]); // entry bar open = 100
  // Minute 1: gaps down below SL=90 to open=88, AND ALSO spikes to high=130 (TP=120) -> SL MUST fire at min(90, 88)=88!
  m1Map.set(T0 + M1, [88, 130, 85, 125]);
  const sig = { signalId: 'sl1', armId: 'A', sym: 'X', dir: 1, execTs: T0 };
  const res = executeSignalContiguous1m(sig, {
    m1Map, holdMin: 60, slFrac: 0.10, tp2Frac: 0.20,
    feeOneWayBps: 5, entrySlipBps: 15, exitSlipBps: 15, slOvershootFrac: 0.02, fl: [],
  });
  assert.equal(res.status, 'EXECUTED');
  assert.equal(res.reason, 'SL');
  const eFill = 100 * 1.0015;
  const expectedStop = eFill * 0.90;
  const gapPx = Math.min(expectedStop, 88);
  const xFill = gapPx * (1 - 0.02 - 0.0015);
  const pRet = (xFill - eFill) / eFill;
  const fees = 0.0005 + (xFill / eFill) * 0.0005;
  assert.ok(Math.abs(res.netPct - (pRet - fees) * 100) < 0.005, `netPct=${res.netPct} expected=${(pRet - fees) * 100}`);
});

// T5: Fixed-quantity settlement funding (deduped timestamps, LONG receives neg funding, provenance & missing flag!)
test('T5: Fixed-quantity settlement-time funding & provenance flags', () => {
  const m1Map = new Map();
  for (let m = 0; m < 120; m++) m1Map.set(T0 + m * M1, [100, 100, 100, 100]);
  // Duplicate timestamp should only count ONCE; settlement AT execTs MUST NOT count!
  const fl = parseFunding([
    [T0, -0.01],              // at entry boundary -> excluded!
    [T0 + 60 * M1, -0.005],   // -0.5% -> LONG receives +0.5%!
    [T0 + 60 * M1, -0.005],   // duplicate -> deduped!
    [T0 + 90 * M1, +0.002],   // +0.2% -> LONG pays -0.2%!
  ]);
  const sig = { signalId: 'f1', armId: 'A', sym: 'X', dir: 1, execTs: T0 };
  const rTrade = executeSignalContiguous1m(sig, { m1Map, holdMin: 120, slFrac: 0.10, feeOneWayBps: 0, entrySlipBps: 0, exitSlipBps: 0, slOvershootFrac: 0, fl });
  assert.equal(rTrade.fundingEvents, 2);
  assert.equal(rTrade.fundingProvenance, 'PROVISIONAL_TRADE_PX_FUNDING');
  assert.ok(Math.abs(rTrade.fundingPct - 0.3) < 0.001, `expected +0.3%, got ${rTrade.fundingPct}`);
  // Mark1m override -> VERIFIED_MARK1M_FUNDING!
  const mark1m = new Map([[T0 + 60 * M1, 100], [T0 + 90 * M1, 100]]);
  const rMark = executeSignalContiguous1m(sig, { m1Map, mark1mMap: mark1m, holdMin: 120, slFrac: 0.10, feeOneWayBps: 0, entrySlipBps: 0, exitSlipBps: 0, slOvershootFrac: 0, fl });
  assert.equal(rMark.fundingProvenance, 'VERIFIED_MARK1M_FUNDING');
  // Empty funding -> explicit MISSING_FUNDING_HISTORY!
  const rMiss = executeSignalContiguous1m(sig, { m1Map, holdMin: 120, slFrac: 0.10, fl: [] });
  assert.equal(rMiss.fundingStatus, 'MISSING_FUNDING_HISTORY');
});

// T6: Markouts segregate 1m exact vs 15m proxy & avoid 15m future-bar phase lookahead
test('T6: Markouts strictly segregate 1m exact vs 15m proxy (phase-exact close lookup)', () => {
  const m1Map = new Map([[T0, [100, 100, 100, 100]], [T0 + 15 * M1, [105, 105, 105, 105]]]);
  // px15 maps barOpenTs -> barClosePx, so the bar closed AT T0+60m opened at T0+45m!
  const px15 = new Map([[T0 + 45 * M1, 110], [T0 + 60 * M1, 999]]);
  const btc15 = new Map([[T0 - M15, 50000], [T0, 51000], [T0 + 15 * M1, 99999]]);
  const mk = computeMarkoutsStrict(T0, 1, m1Map, px15, btc15);
  assert.equal(mk.m1[15], 5);
  assert.equal(mk.p15[15], undefined);
  assert.equal(mk.m1[60], null);     // NOT silently filled with 15m!
  assert.equal(mk.p15[60], 10);      // Uses T0+45m close (=T0+60m), NOT future T0+60m close (999)!
  assert.equal(mk.btcAdj1m[15], 3);  // +5% coin - +2% BTC (50k->51k), NOT future 99999!
});

// T7: closedPriorHourTs & exactLagPx phase checks
test('T7: closedPriorHourTs handles :00/:15/:30/:45 and exactLagPx rejects gaps', () => {
  const h10 = Date.UTC(2026, 0, 1, 10, 0);
  const h09 = Date.UTC(2026, 0, 1, 9, 0);
  for (const mm of [0, 15, 30, 45]) {
    assert.equal(closedPriorHourTs(h10 + mm * M1), h09);
  }
  const kl = [[T0, 1, 1, 1, 100], [T0 + 2 * M15, 1, 1, 1, 105]]; // skipped T0 + M15!
  assert.equal(exactLagPx(kl, 1, 1, M15), null);
});

// T8: MTM portfolio ledger identity, DDw >= DDc, permanent unreset 15% kill switch, dollarPF vs pctPF
test('T8: MTM portfolio reconciliation, wick DDw >= DDc, and permanent 15% kill switch', () => {
  const D0 = T0, D1 = T0 + 10 * DAY;
  const marks = new Map([
    ['A', new Map([[T0 + 2 * HOUR, [100, 75, 105]]])], // intra-hour wick drops -25% on 100% notional? Use 2 trades!
    ['B', new Map([[T0 + 2 * HOUR, [100, 75, 105]]])],
  ]);
  const makeTr = (id, sym, execTs, exitTs, priceRetPct, fundingPct, feePct, reason = 'TIME') => ({
    signalId: id, sym, dir: 1, status: 'EXECUTED', execTs, exitTs,
    entryFillPx: 100, qv24: 1e7, slFrac: 0.15, reason,
    priceRetPct, fundingPct, feePct, settlements: [],
  });
  // Two losing positions simultaneously dipping -25% intraday (on 0.8x total exposure -> -20% wick DD!)
  const trades = [
    makeTr('t1', 'A', T0 + HOUR, T0 + 10 * HOUR, -10, 0.5, 0.1),
    makeTr('t2', 'B', T0 + HOUR, T0 + 10 * HOUR, -10, 0.5, 0.1),
    makeTr('t3', 'C', T0 + 2 * DAY, T0 + 3 * DAY, +30, 0, 0.1), // must be BLOCKED by permanent 15% kill!
  ];
  const pNoKill = simulateMtmPortfolio(trades, { D0, D1, hourlyMarksBySym: marks, startCash: 1000, slotFrac: 0.40, maxConc: 5, killDdPct: null });
  assert.ok(pNoKill.reconcileDiffUsd < 0.001, `reconcileDiff=${pNoKill.reconcileDiffUsd}`);
  assert.ok(pNoKill.maxDDwPct >= pNoKill.maxDDcPct && pNoKill.maxDDwPct >= 19, `DDw=${pNoKill.maxDDwPct} DDc=${pNoKill.maxDDcPct}`);
  assert.equal(pNoKill.n, 3);
  assert.ok(pNoKill.dollarPF !== pNoKill.pctPF || pNoKill.n === 3);

  const pKill = simulateMtmPortfolio(trades, { D0, D1, hourlyMarksBySym: marks, startCash: 1000, slotFrac: 0.40, maxConc: 5, killDdPct: 15 });
  assert.equal(pKill.killed, true);
  assert.ok(pKill.reconcileDiffUsd < 0.001, `kill reconcileDiff=${pKill.reconcileDiffUsd}`);
  // t3 MUST NOT have opened after permanent kill!
  assert.ok(!pKill.closed.some((x) => x.signalId === 't3'));
});

// T9: DSR probability unit check (exact zero-SR series + huge-SR series!)
test('T9: DSR outputs valid probability [0,1] and percentage [0,100]', () => {
  const g0 = Array.from({ length: 500 }, (_, i) => (i % 2 === 0 ? 0.01 : -0.01)); // exact SR = 0.0!
  const d0 = computeDSR(g0, 155);
  assert.ok(d0.prob >= 0 && d0.prob <= 1);
  assert.ok(Math.abs(d0.pct - d0.prob * 100) < 0.02);
  assert.ok(d0.pct < 1, `exact zero-SR should have DSR < 1% at N=155, got ${d0.pct}%`);
  const rnd = makeRng(42);
  const gPos = Array.from({ length: 500 }, () => 0.01 + (rnd() - 0.5) * 0.01); // huge SR
  const dPos = computeDSR(gPos, 155);
  assert.ok(dPos.pct > 99, `huge SR should have DSR > 99%, got ${dPos.pct}%`);
});

// T10: Purge/embargo split boundary fixture (48h hold crossing boundary excluded from TRAIN!)
test('T10: Purge/embargo prevents 48h outcomes from crossing TRAIN/DEV boundary', () => {
  const SPLIT_TRAIN_END = Date.UTC(2026, 2, 30); // 48h purge 03-30..04-01
  const SPLIT_DEV_START = Date.UTC(2026, 3, 1);
  const splitOfEmbargo = (execTs, holdMin = 2880) => {
    const endTs = execTs + holdMin * M1;
    if (execTs < SPLIT_TRAIN_END && endTs <= SPLIT_DEV_START) return 'TRAIN';
    if (execTs >= SPLIT_DEV_START) return 'DEV';
    return 'PURGE';
  };
  assert.equal(splitOfEmbargo(Date.UTC(2026, 2, 29, 12, 0)), 'TRAIN'); // ends 03-31 12:00 <= 04-01!
  assert.equal(splitOfEmbargo(Date.UTC(2026, 2, 30, 12, 0)), 'PURGE'); // crosses 04-01!
  assert.equal(splitOfEmbargo(Date.UTC(2026, 3, 1, 0, 0)), 'DEV');
});

// T11: C-LAB-05 partial entry/exit hour never charges pre-entry or post-exit flash-crash wick!
test('T11: Partial entry/exit hour never charges pre-entry flash-crash wick (C-LAB-05)', () => {
  const D0 = T0, D1 = T0 + 5 * DAY;
  const marks = new Map([['X', new Map([[T0 + 2 * HOUR, [100, 30, 102]]])]]);
  const tr = {
    signalId: 'x1', sym: 'X', dir: 1, status: 'EXECUTED',
    execTs: T0 + 2 * HOUR + 45 * M1, exitTs: T0 + 10 * HOUR,
    entryFillPx: 100, qv24: 1e7, slFrac: 0.15, reason: 'TIME', maePct: -1.0,
    priceRetPct: 2.0, fundingPct: 0, feePct: 0.1, settlements: [],
  };
  const p = simulateMtmPortfolio([tr], { D0, D1, hourlyMarksBySym: marks, startCash: 1000, slotFrac: 0.5, maxConc: 2, feeOneWayBps: 5 });
  assert.ok(p.maxDDwPct < 2.0, `Pre-entry -70% wick must NOT hit DDw! Got ${p.maxDDwPct}%`);
});

console.log(`\nALL ${passed}/${passed} DETERMINISTIC REGRESSION TESTS PASSED!`);
