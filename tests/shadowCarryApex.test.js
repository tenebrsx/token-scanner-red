import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyCarryApexStore,
  stepCarryBookTick,
  stepWalletAFix40Sleeve,
  buildCarryApexScorecard,
} from '../src/backtest/shadowCarryApex.js';
import { APEX_CARRY_PRESETS } from '../src/engine/carryAlphaEngine.js';

function makeRanked(n = 20) {
  return Array.from({ length: n }, (_, i) => ({
    sym: `T${i}USDT`,
    qv7: 80e6 + i * 10e6,
    rv20: 0.07,
    r7: 0,
    f8p1: -0.001 + (i / (n - 1)) * 0.002,
    f24Roll: -0.003 + (i / (n - 1)) * 0.006,
    cvd3: 0.1 - (i / (n - 1)) * 0.2,
    cvd14: 0.1 - (i / (n - 1)) * 0.2,
    score: 2 - (i / (n - 1)) * 4,
    entryPrice: 100,
  }));
}

test('shadowCarryApex rebalances cleanly on 8h UTC epoch and deduplicates funding payouts', () => {
  const store = createEmptyCarryApexStore(Date.UTC(2026, 11, 28, 16, 0));
  const b = store.books.M10_APEX_STBL_QV65;
  const ranked = makeRanked(20);
  const priceMap = new Map(ranked.map((r) => [r.sym, 100]));
  const epochMs = Date.UTC(2026, 11, 29, 0, 0);

  stepCarryBookTick(b, {
    nowMs: epochMs,
    priceMap,
    rebalanceBundle: {
      epochMs,
      ranked,
      grossScale: 0.75, // contracting stables regime
      spreadScale: 1.0,
      stablesScale: 0.75,
      stablesChg30d: -0.02,
      stablesSource: 'defillama',
    },
  });
  assert.equal(b.rebalances, 1);
  assert.equal(b.lastStablesScale, 0.75);
  assert.ok(b.feesUsd > 0);
  const openLegs = b.slots.flat().filter((p) => !p.closed);
  assert.ok(openLegs.length >= 6);

  // Settle a single funding timestamp TWICE -> must only count once!
  const target = openLegs.find((p) => p.side === -1);
  const fTs = epochMs + 3600_000;
  const fundingBySym = new Map([[target.sym, [{ ts: fTs, rate: 0.002 }]]]);
  stepCarryBookTick(b, { nowMs: fTs + 1000, priceMap, fundingBySym });
  const fp1 = b.fundingPnlUsd;
  const fe1 = b.fundingEvents;
  stepCarryBookTick(b, { nowMs: fTs + 60_000, priceMap, fundingBySym });
  assert.equal(b.fundingPnlUsd, fp1, 'duplicate funding timestamp must not double-credit');
  assert.equal(b.fundingEvents, fe1);
});

test('shadowCarryApex triggers partial SHORT TP (50@10/50@15) and SL before TP', () => {
  const store = createEmptyCarryApexStore(Date.UTC(2026, 11, 29, 0, 0));
  const b = store.books.M10_APEX_STBL_QV65;
  const ranked = makeRanked(20);
  const priceMap = new Map(ranked.map((r) => [r.sym, 100]));
  const epochMs = Date.UTC(2026, 11, 29, 0, 0);
  stepCarryBookTick(b, {
    nowMs: epochMs,
    priceMap,
    rebalanceBundle: { epochMs, ranked, grossScale: 1.0, spreadScale: 1.0, stablesScale: 1.0, stablesChg30d: 0.02, stablesSource: 'defillama' },
  });
  const shortLeg = b.slots.flat().find((p) => p.side === -1);
  // Drop -11% -> hits ONLY first rung (50%@10%), leaves 50% open!
  priceMap.set(shortLeg.sym, 89);
  stepCarryBookTick(b, { nowMs: epochMs + 60_000, priceMap });
  assert.equal(b.tpHits, 1);
  assert.equal(shortLeg.closed, false);
  // Drop -16% -> hits second rung (50%@15%), closes leg!
  priceMap.set(shortLeg.sym, 84);
  stepCarryBookTick(b, { nowMs: epochMs + 120_000, priceMap });
  assert.equal(b.tpHits, 2);
  const after = b.slots.flat().find((p) => p.sym === shortLeg.sym && p.side === -1);
  assert.equal(after.closed, true);
  assert.equal(APEX_CARRY_PRESETS.M10_APEX_STBL_QV65.shortTpLadder.length, 2);
});

test('A20_FIX40_PLUS_M10_STBL_QV65 enforces HARD_BUF <= 1.0000x, capSoftOff, and TP40', () => {
  const store = createEmptyCarryApexStore(Date.UTC(2026, 11, 29, 0, 0));
  const b28 = store.books.A20_FIX40_PLUS_M10_STBL_QV65;
  const nowMs = Date.UTC(2026, 11, 29, 0, 5);
  const tokens = Array.from({ length: 15 }, (_, i) => ({
    symbol: `ALT${i}USDT`,
    price: 100,
    quoteVolume24h: 20e6,
    change24hPct: -22,
    metrics: { fundingRatePct: -0.02, atrPct: 2.5 }, // slDist=10% -> mult=0.35*1.45=0.5075 -> ~$254 margin (fits 2 CAPs inside $1k buf!)
    state: { code: i < 4 ? 'CAPITULATION_FLIP' : 'FLIP_SHORT' },
  }));
  const priceMap = new Map(tokens.map((t) => [t.symbol, 100]));
  const split = stepWalletAFix40Sleeve(b28, tokens, { nowMs, priceMap, flushRatePct: 55, breadthPct: 20 });
  assert.ok(split.carryWeight + b28.waOpenTrades.reduce((s, o) => s + o.marginUsd, 0) / b28.equity <= 1.0001);
  assert.equal(b28.leakCount, 0);
  assert.ok(b28.maxGrossExposure <= 1.0001);
  // maxCap24h = 2 must cap CAPITULATION_FLIP opens at 2 even though 4 were eligible and buffer had room
  const caps = b28.waOpenTrades.filter((o) => o.state === 'CAPITULATION_FLIP');
  assert.equal(caps.length, 2);

  // Move CAP trade +42% -> must close with TP40
  priceMap.set(caps[0].symbol, 142);
  stepWalletAFix40Sleeve(b28, [], { nowMs: nowMs + 60_000, priceMap });
  assert.ok(b28.waClosedTrades.some((c) => c.symbol === caps[0].symbol && c.exitReason === 'TP40'));
  const sc = buildCarryApexScorecard(store);
  assert.equal(Object.keys(sc.books).length, 3);
  assert.ok(sc.books.A20_FIX40_PLUS_UNION_A_Q08);

  // Verify #29 uses q=0.08/bufQ=0.18 with zero exposure leak
  const b29 = store.books.A20_FIX40_PLUS_UNION_A_Q08;
  const ranked = makeRanked(50);
  const pm2 = new Map(ranked.map((r) => [r.sym, 100]));
  const ep = Date.UTC(2026, 11, 29, 8, 0);
  stepCarryBookTick(b29, {
    nowMs: ep,
    priceMap: pm2,
    preset: APEX_CARRY_PRESETS.M10_UNION_A_Q08,
    rebalanceBundle: { epochMs: ep, ranked, grossScale: 0.75, spreadScale: 1.0, stablesScale: 0.75, stablesChg30d: -0.01, stablesSource: 'local_cache' },
  });
  // floor(50 * 0.08) = 4 longs + 4 shorts = 8 legs (vs q=0.10 -> 5+5=10 legs)
  assert.equal(b29.slots.flat().filter((p) => !p.closed).length, 8);
  assert.equal(b29.leakCount, 0);
});
