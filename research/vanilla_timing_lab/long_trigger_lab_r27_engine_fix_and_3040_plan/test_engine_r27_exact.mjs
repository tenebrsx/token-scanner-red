/**
 * test_engine_r27_exact.mjs — Offline Verification Suite for R27:
 *   1) Dot's exact `off=0` bug reproduction (`[-20, 0]` MUST kill at `t=entryTs`!)
 *   2) Same-minute Phase ordering (bar-open admission precedes bar-t close/adv MTM)
 *   3) Kill force-liquidation uses `killNextOpenPct` (NOT hindsight same-bar close!) + conservative bound fallback
 *   4) Tie-break determinism & `priority_hash` vs `priority_sym` independence
 *   5) Partial TP1 halved funding (`0.5 * qty0`), fill-bar SL on limits, settlement boundary `< exitTs`,
 *      missing-data `CENSORED`, pending cash reserve & notional-scaled exit fee
 *   6) Isolated offline `3040` shadow-group fixtures (fail-closed missing spot/OI, immutable control!)
 */
import assert from 'node:assert/strict';
import { M1, HOUR, simTradeExact1m, runExact1mPortfolio, evaluateR27ShadowGroupSignal } from './engine_r27_exact.mjs';

const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);
const near = (a, b, tol = 1e-4, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, want ${b}`);
const makeFlat = (n, px = 100) => ({ o: new Float64Array(n).fill(px), h: new Float64Array(n).fill(px), l: new Float64Array(n).fill(px), c: new Float64Array(n).fill(px), bv: new Float64Array(n).fill(1000) });

// 1) DOT'S EXACT REPRO: market event at t=orderPlacedTs=entryTs, exit t+2m, slotPct=1, mtmAdvPct=[-20,0] -> MUST KILL at t (off=0)!
{
  const ev = { status: 'FILLED', sym: 'REPRO', state: 'SL', dir: 'LONG', side: 1, orderPlacedTs: T0, pendingEndTs: T0, entryTs: T0, exitTs: T0 + 2 * M1, netPct: 0, mtmClosePct: new Float32Array([0, 0]), mtmAdvPct: new Float32Array([-20, 0]) };
  const pf = runExact1mPortfolio([ev], { startEq: 1000, slotPct: 1, maxConc: 1, killDdPct: 15, useAdvWickKill: true, killGapPenaltyPct: 0.20 });
  assert.equal(pf.killed, true, 'MUST catch off=0 entry-minute -20% wick!');
  assert.equal(pf.killMode, 'ADV_WICK');
  assert.equal(pf.killTs, new Date(T0).toISOString());
  assert.equal(pf.maxDdAdvPct, 20);
  assert.equal(pf.killFillBasis, 'KILL_CONSERVATIVE_BOUND');
  near(pf.finalEq, 998, 1e-2, 'Conservative kill applies 20bp penalty (NOT free hindsight close 1000!)');
}

// 2) KILL_NEXT_OPEN: force liquidation uses exact next-bar open exit (including exit fee & gap!)
{
  const b = makeFlat(30, 100);
  b.l[0] = 80; b.c[0] = 98; b.o[1] = 95; b.c[1] = 95; // wick -20% on bar 0, next open gaps down to 95!
  const ev = simTradeExact1m(b, [], null, T0, 30, { sym: 'GAP', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { maxHoldMin: 10, slFrac: 0.30, feeRt: 0.004, includeFunding: false });
  const pf = runExact1mPortfolio([ev], { startEq: 1000, slotPct: 1, maxConc: 1, killDdPct: 15, useAdvWickKill: true });
  assert.equal(pf.killed, true);
  assert.equal(pf.killFillBasis, 'KILL_NEXT_OPEN');
  // Entry fee = $2.00; next open = 95 (-$50 gross); exit fee = $1.90 => net = -53.90 => eq = 946.10!
  near(pf.finalEq, 946.10, 1e-2, 'KILL_NEXT_OPEN must exit at bar-1 open (95) minus fees!');
}

// 3) Same-minute phases: maturing trade at t releases cash for new trade placed at t (BEFORE bar-t MTM)
{
  const b = makeFlat(30, 100);
  const e1 = simTradeExact1m(b, [], null, T0, 30, { sym: 'OLD', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { maxHoldMin: 5, feeRt: 0, includeFunding: false });
  const e2 = simTradeExact1m(b, [], null, T0, 30, { sym: 'NEW', state: 'SL', dir: 'LONG', side: 1, sigIdx: 5 }, { maxHoldMin: 5, feeRt: 0, includeFunding: false });
  const pf = runExact1mPortfolio([e1, e2], { startEq: 1000, slotPct: 1, maxConc: 1 });
  assert.equal(pf.accepted, 2, 'Phase 1 close at t+5m must free cash for Phase 4 admission at t+5m');
}

// 4) Tie-break audit: priority_hash differs deterministically from priority_sym (no hidden alphabetical bias)
{
  const b = makeFlat(30, 100);
  const evs = ['AAA', 'BBB', 'CCC', 'DDD'].map((s) => ({ ...simTradeExact1m(b, [], null, T0, 30, { sym: s, state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { maxHoldMin: 5, includeFunding: false }), priority: 0 }));
  const pSym = runExact1mPortfolio(evs, { startEq: 1000, slotPct: 1, maxConc: 1, tieMode: 'priority_sym' });
  const pHash = runExact1mPortfolio(evs, { startEq: 1000, slotPct: 1, maxConc: 1, tieMode: 'priority_hash', tieSeed: 777 });
  const pHash2 = runExact1mPortfolio(evs, { startEq: 1000, slotPct: 1, maxConc: 1, tieMode: 'priority_hash', tieSeed: 777 });
  assert.equal(pSym.closed[0].sym, 'AAA');
  assert.equal(pHash.closed[0].sym, pHash2.closed[0].sym, 'Hash tie-break must be deterministic');
  assert.notEqual(pHash.closed[0].sym, 'AAA', 'Hash tie-break breaks alphabetical ordering');
}

// 5) Partial TP1 halves qtyRem funding, fill-bar SL on limits, < exitTs boundary, CENSORED gap, pending reserve, scaled exit fee
{
  const b = makeFlat(120, 100); b.h[2] = 111; b.c[2] = 105; for (let i = 3; i < 120; i++) { b.o[i] = b.h[i] = b.l[i] = b.c[i] = 105; }
  const r1 = simTradeExact1m(b, [[T0 - HOUR, 0], [T0 + 10 * M1, 0.01], [T0 + 120 * M1, 0]], null, T0, 120, { sym: 'T1', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { maxHoldMin: 30, slFrac: 0.1, tp1Frac: 0.1, useTp1Be: true, feeRt: 0, slOver: 0 });
  near(r1.fundPct, -0.525, 1e-4, 'TP1 halved funding');
  const b2 = makeFlat(60, 100); b2.l[3] = 80; b2.c[3] = 95;
  const r2 = simTradeExact1m(b2, [], null, T0, 60, { sym: 'T2', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { pb: 0.01, waitMin: 10, maxHoldMin: 20, slFrac: 0.1, feeRt: 0, slOver: 0.02, includeFunding: false });
  assert.equal(r2.reason, 'FILL_BAR_SL');
  const b3 = makeFlat(60, 100);
  const r3 = simTradeExact1m(b3, [[T0, 0.005], [T0 + 10 * M1, 0.02]], null, T0, 60, { sym: 'T3', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { maxHoldMin: 10, feeRt: 0 });
  near(r3.fundPct, -0.5, 1e-4, 'Strict < exitTs boundary');
  assert.equal(r3.ambigSettlement, true);
  assert.equal(simTradeExact1m(makeFlat(20, 100), [], null, T0, 20, { sym: 'T4', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { maxHoldMin: 10, includeFunding: true }).status, 'CENSORED');
  const p1 = simTradeExact1m(makeFlat(60, 100), [], null, T0, 60, { sym: 'P1', state: 'SL', dir: 'LONG', side: 1, sigIdx: 0 }, { pb: 0.05, waitMin: 20, maxHoldMin: 10, includeFunding: false });
  const p2 = simTradeExact1m(makeFlat(60, 100), [], null, T0, 60, { sym: 'P2', state: 'SL', dir: 'LONG', side: 1, sigIdx: 1 }, { pb: 0.05, waitMin: 20, maxHoldMin: 10, includeFunding: false });
  const pfP = runExact1mPortfolio([p1, p2], { startEq: 1000, slotPct: 1, maxConc: 2 });
  assert.equal(pfP.accepted, 1); assert.equal(pfP.skippedCash, 1);
}

// 6) Isolated offline 3040 shadow-group fixtures (fail-closed missing real data!)
{
  const ctrl = evaluateR27ShadowGroupSignal('WA_CTRL_IMMUTABLE', {}, { flushBreadthPct: 40 }, { state: { code: 'STRONG_SHORT' } });
  assert.equal(ctrl.admit, true, 'Immutable control stays untouched even during flush');
  const veto = evaluateR27ShadowGroupSignal('WA_CH_NO_FLUSH_SHORT', {}, { flushBreadthPct: 40 }, { state: { code: 'STRONG_SHORT' } });
  assert.equal(veto.admit, false); assert.equal(veto.state, 'VETO_FLUSH_SHORT');
  const slAMiss = evaluateR27ShadowGroupSignal('WA_CH_SL_A_EXPERIMENTAL', { hasSpotData: false }, { flushBreadthPct: 10 }, null);
  assert.equal(slAMiss.admit, false); assert.equal(slAMiss.provenanceOk, false); assert.ok(slAMiss.missing.includes('realSpot1m'));
  const slAHit = evaluateR27ShadowGroupSignal('WA_CH_SL_A_EXPERIMENTAL', { hasSpotData: true, dataSources: { spotCvdSource: 'binance-spot' }, hasOiData: true, oiChangePct4h: 2.5, spotCvd15m: 20, perpCvd15m: 8, spotQuoteVol15m: 50000, perpSpotBasisPct: -0.05, fundingNorm8hBps: 0.2, change24hPct: 4.0, close: 1.05, prior2hHigh: 1.04 }, {}, null);
  assert.equal(slAHit.admit, true); assert.equal(slAHit.state, 'SL_A_EXPERIMENTAL');
  const slBMiss = evaluateR27ShadowGroupSignal('WA_CH_SL_B_EXPERIMENTAL', { hasSpotData: true, hasOiData: true, oiChangePct1h: 0.5 }, {}, null);
  assert.equal(slBMiss.admit, false); assert.ok(slBMiss.missing.includes('btc1mRet1h4h'));
}

console.log('ALL 6/6 R27 ENGINE & 3040-SHADOW-FIXTURE TEST GROUPS PASSED (incl. off=0 repro!)');
