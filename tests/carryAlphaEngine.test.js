import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APEX_CARRY_PRESETS,
  computeCarryAlphaScores,
  selectCarryTranche,
  evaluateCarryBar,
  computeHardBufSplit,
} from '../src/engine/carryAlphaEngine.js';

function makeUniv(n = 20) {
  return Array.from({ length: n }, (_, i) => ({
    sym: `C${i}USDT`,
    qv7: 60e6 + i * 10e6,
    rv20: 0.06,
    r7: 0.0,
    f8p1: -0.001 + (i / (n - 1)) * 0.002,
    f24Roll: -0.003 + (i / (n - 1)) * 0.006,
    cvd3: 0.05 - (i / (n - 1)) * 0.10,
    cvd14: 0.05 - (i / (n - 1)) * 0.10,
  }));
}

test('computeCarryAlphaScores filters below minQv and scales spread causally', () => {
  const univ = makeUniv(15);
  univ.push({ sym: 'ILLIQUSDT', qv7: 30e6, rv20: 0.05, r7: 0, f8p1: -0.01, f24Roll: -0.03, cvd3: 0.5, cvd14: 0.5 });
  const res = computeCarryAlphaScores(univ, APEX_CARRY_PRESETS.M10_DUAL_RV18_LR7, { stablesChg30d: -0.02 });
  assert.equal(res.ranked.length, 15);
  assert.ok(!res.ranked.some((x) => x.sym === 'ILLIQUSDT'));
  // Lowest funding + positive CVD should rank highest (LONG); highest funding + negative CVD lowest (SHORT).
  assert.equal(res.ranked[0].sym, 'C0USDT');
  assert.equal(res.ranked[res.ranked.length - 1].sym, 'C14USDT');
  assert.ok(res.spreadScale >= 0.5 && res.spreadScale <= 1.0);
  assert.equal(res.stablesScale, 1.0);

  const stbl = computeCarryAlphaScores(univ, APEX_CARRY_PRESETS.M10_DUAL_LADDER_STBL, { stablesChg30d: -0.02 });
  assert.equal(stbl.stablesScale, 0.75);
});

test('selectCarryTranche enforces maxRv20, longR7Floor, cooldowns, and unit slot budget', () => {
  const univ = makeUniv(20);
  univ[0].rv20 = 0.25; // should be vetoed (> 18%)
  univ[1].r7 = -0.45;  // should be vetoed on LONG (< -35%)
  univ[19].rv20 = 0.22; // should be vetoed on SHORT (> 18%)
  const { ranked } = computeCarryAlphaScores(univ, APEX_CARRY_PRESETS.M10_DUAL_RV18_LR7);
  const cd = new Map([['S:C18USDT', 5000]]);
  const pos = selectCarryTranche({ ranked, cooldownUntil: cd, nowMs: 1000, grossScale: 1.0 });
  const longs = pos.filter((p) => p.side === 1);
  const shorts = pos.filter((p) => p.side === -1);
  assert.ok(!longs.some((p) => p.sym === 'C0USDT'));
  assert.ok(!longs.some((p) => p.sym === 'C1USDT'));
  assert.ok(!shorts.some((p) => p.sym === 'C19USDT'));
  assert.ok(!shorts.some((p) => p.sym === 'C18USDT'));
  const totW = pos.reduce((s, p) => s + p.w, 0);
  assert.ok(Math.abs(totW - 1 / 6) < 1e-9, `expected 1/6, got ${totW}`);
});

test('evaluateCarryBar checks SHORT SL before TP inside same bar and enforces cooldown', () => {
  const pos = {
    sym: 'SQUEEZEUSDT', side: -1, w: 0.10, w0: 0.10, entryPrice: 100, curPrice: 100,
    slPx: 140, tpRungs: [{ tpPct: 0.12, tpPx: 88, w: 0.10, hit: false, pend: false }],
    closed: false, pendingKill: false,
  };
  const { position, pnl, events } = evaluateCarryBar(pos, { o: 100, h: 145, l: 80, c: 90, ts: 1000 }, {
    tpMode: 'wick', takerFee: 0.0007, slSlippage: 0.0015,
  });
  assert.equal(position.closed, true);
  assert.equal(events[0].type, 'SHORT_SL');
  assert.ok(events[0].cooldownUntil === 1000 + 48 * 3_600_000);
  assert.ok(pnl < -0.04, `SL should produce negative pnl, got ${pnl}`);
});

test('evaluateCarryBar handles multi-rung partial TP (nextOpen) without wick magic', () => {
  const pos = {
    sym: 'DUMPUSDT', side: -1, w: 0.10, w0: 0.10, entryPrice: 100, curPrice: 100,
    slPx: 140,
    tpRungs: [
      { tpPct: 0.10, tpPx: 90, w: 0.05, hit: false, pend: false },
      { tpPct: 0.15, tpPx: 85, w: 0.05, hit: false, pend: false },
    ],
    closed: false, pendingKill: false,
  };
  // Bar 1 closes at 89 -> queues rung 1 (NOT filled intrabar!)
  const r1 = evaluateCarryBar(pos, { o: 100, h: 101, l: 84, c: 89, ts: 1000 }, { tpMode: 'nextOpen' });
  assert.equal(r1.position.closed, false);
  assert.equal(r1.position.w, 0.10);
  assert.equal(r1.position.tpRungs[0].pend, true);
  assert.equal(r1.position.tpRungs[1].pend, false);
  // Bar 2 opens at 88 -> fills rung 1 (0.05), keeps 0.05 live, closes at 84 -> queues rung 2
  const r2 = evaluateCarryBar(r1.position, { o: 88, h: 89, l: 83, c: 84, ts: 4600_000 }, { tpMode: 'nextOpen' });
  assert.equal(r2.events[0].type, 'SHORT_TP');
  assert.equal(r2.position.w, 0.05);
  assert.equal(r2.position.tpRungs[1].pend, true);
  // Bar 3 opens at 83 -> fills rung 2 and closes position cleanly
  const r3 = evaluateCarryBar(r2.position, { o: 83, h: 84, l: 82, c: 82, ts: 8200_000 }, { tpMode: 'nextOpen' });
  assert.equal(r3.position.closed, true);
  assert.equal(r3.position.w, 0);
});

test('evaluateCarryBar triggers causal LONG death-spiral kill-switch on next bar open', () => {
  const pos = {
    sym: 'LUNACRASHER', side: 1, w: 0.10, w0: 0.10, entryPrice: 100, curPrice: 100,
    slPx: 0, tpRungs: [], closed: false, pendingKill: false,
  };
  const r1 = evaluateCarryBar(pos, { o: 100, h: 100, l: 70, c: 72, ts: 1000 }, { priorFunding8h: -0.008 });
  assert.equal(r1.position.closed, false);
  assert.equal(r1.position.pendingKill, true);
  const r2 = evaluateCarryBar(r1.position, { o: 71, h: 72, l: 60, c: 62, ts: 4600_000 });
  assert.equal(r2.position.closed, true);
  assert.equal(r2.events[0].type, 'LONG_KILL');
});

test('computeHardBufSplit guarantees gross exposure <= 1.0000x across all states', () => {
  for (const used of [0, 500, 1000, 3500, 4000, 6000, 10000]) {
    const s = computeHardBufSplit({ nav: 10000, openWalletAMargin: used, buf: 0.10, uMax: 0.40 });
    assert.ok(s.grossExposure <= 1.0 + 1e-12, `leak: ${s.grossExposure}`);
    assert.ok(s.carryWeight >= 0 && s.carryWeight <= 0.90 + 1e-12);
    assert.ok(s.walletAAvailUsd >= 0);
  }
});

test('configurable CVD weights and qv65/Occam/STBL presets score strictly as specified', () => {
  const univ = makeUniv(15);
  // Make cvd14 strongly oppose funding on C0 vs C14 to confirm wC14 dominates when elevated.
  univ[0].cvd14 = -0.9;
  univ[0].cvd3 = NaN; // Occam preset ignores cvd3 completely!
  univ[14].cvd14 = 0.9;
  univ[14].cvd3 = NaN;
  const occam = computeCarryAlphaScores(univ, APEX_CARRY_PRESETS.M10_OCCAM_CVD14);
  assert.equal(occam.ranked.length, 15);
  assert.ok(occam.ranked[0].sym !== 'C0USDT', 'high wC14 must override funding when cvd14 is strongly negative');

  // qv65 preset filters out $60M coin (C0) cleanly and carries 50/50 partial TP ladder.
  const q65Univ = makeUniv(15);
  const q65 = computeCarryAlphaScores(q65Univ, APEX_CARRY_PRESETS.M10_APEX_CVD_QV65_PART);
  assert.equal(q65.ranked.length, 14);
  assert.ok(!q65.ranked.some((x) => x.sym === 'C0USDT'));
  assert.equal(APEX_CARRY_PRESETS.M10_APEX_CVD_QV65_PART.shortTpLadder.length, 2);

  const stbl65 = computeCarryAlphaScores(q65Univ, APEX_CARRY_PRESETS.M10_APEX_STBL_QV65, { stablesChg30d: -0.01 });
  assert.equal(stbl65.stablesScale, 0.75);
});
