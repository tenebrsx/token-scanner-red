import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyLimitShadow,
  enqueueLimitShadowOrder,
  tickLimitShadowOrders,
  tickLimitShadowOrdersWithTrades,
  summarizeLimitShadow
} from '../src/engine/limitExecutionSim.js';

test('LIMIT 30m shadow ledger records strict 2bp maker fills and charges real adverse drift on fallbacks', () => {
  const ledger = emptyLimitShadow();
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);

  // Order 1: BUY at 100.00 (touch <= 99.98), takerRef 100.02, takerImpact 6bp
  enqueueLimitShadowOrder(ledger, {
    id: 'ord-buy',
    symbol: 'SOLUSDT',
    source: 'okx',
    side: 'BUY',
    notionalUsd: 1000,
    execInfo: { ok: true, limitPostOnlyPrice: 100.0, mid: 100.02, impactTargetBps: 6 },
    nowMs: t0
  });
  // Order 2: SELL at 50.00 (touch >= 50.01), takerRef 49.99, takerImpact 8bp
  enqueueLimitShadowOrder(ledger, {
    id: 'ord-sell',
    symbol: 'XYZUSDT',
    source: 'gate',
    side: 'SELL',
    notionalUsd: 1000,
    execInfo: { ok: true, limitPostOnlyPrice: 50.0, mid: 49.99, impactTargetBps: 8 },
    nowMs: t0
  });

  // At +5m: SOL touches 99.99 (NOT yet 2bp through!) -> stays pending; XYZ drops to 49.50 -> stays pending
  const step1 = tickLimitShadowOrders(ledger, {
    SOLUSDT: { okx: { price: 99.99 } },
    XYZUSDT: { gate: { price: 49.50 } }
  }, {}, { nowMs: t0 + 5 * 60_000 });
  assert.deepEqual(step1, { filled: 0, expired: 0, repegged: 0, stillPending: 2 });

  // At +10m: SOL touches 99.97 (strict 2bp touch-through!) -> MAKER_FILL, saves 5+6-2 = 9bp ($0.90)
  const step2 = tickLimitShadowOrders(ledger, {
    SOLUSDT: { okx: { price: 99.97 } },
    XYZUSDT: { gate: { price: 49.50 } }
  }, {}, { nowMs: t0 + 10 * 60_000 });
  assert.deepEqual(step2, { filled: 1, expired: 0, repegged: 0, stillPending: 1 });

  // At +31m: XYZ expires at 49.49 -> adverse drift = (1 - 49.49/49.99)*10000 = +100.02bp => saved -100.02bp (-$10.00)
  const step3 = tickLimitShadowOrders(ledger, {
    XYZUSDT: { gate: { price: 49.49 } }
  }, {}, { nowMs: t0 + 31 * 60_000 });
  assert.deepEqual(step3, { filled: 0, expired: 1, repegged: 0, stillPending: 0 });

  const sum = summarizeLimitShadow(ledger);
  assert.equal(sum.makerFills, 1);
  assert.equal(sum.marketFallbacks, 1);
  assert.equal(sum.makerFillRatePct, 50);
  assert.ok(sum.avgAdverseDriftBps > 99 && sum.avgAdverseDriftBps < 101);
  assert.ok(sum.totalSavedUsd < -9.0 && sum.totalSavedUsd > -9.2);
});

test('REPEG 30+30m re-pegs once at timeout and honestly charges drift vs original takerRefPrice', () => {
  const ledger = emptyLimitShadow();
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);
  enqueueLimitShadowOrder(ledger, {
    id: 'ord-repeg',
    symbol: 'ETHUSDT',
    source: 'okx',
    side: 'BUY',
    notionalUsd: 1000,
    execInfo: { ok: true, limitPostOnlyPrice: 100.0, mid: 100.0, impactTargetBps: 10 },
    repegMax: 1,
    nowMs: t0
  });
  // At +31m: price drifted up +20bp to 100.20 -> re-peg instead of market fallback
  const r1 = tickLimitShadowOrders(ledger, { ETHUSDT: { okx: { price: 100.20 } } }, {}, { nowMs: t0 + 31 * 60_000 });
  assert.deepEqual(r1, { filled: 0, expired: 0, repegged: 1, stillPending: 1 });
  assert.equal(ledger.pending[0].repegCount, 1);
  assert.equal(ledger.pending[0].limitPrice, 100.20);
  assert.equal(ledger.pending[0].takerRefPrice, 100.0);

  // At +35m: price dips through re-pegged touch -> MAKER_FILL, saved = (5+10) - (2+20) = -7bp!
  const r2 = tickLimitShadowOrders(ledger, { ETHUSDT: { okx: { price: 100.17 } } }, {}, { nowMs: t0 + 35 * 60_000 });
  assert.deepEqual(r2, { filled: 1, expired: 0, repegged: 0, stillPending: 0 });
  assert.equal(ledger.history[0].status, 'MAKER_FILL');
  assert.equal(ledger.history[0].adverseDriftBps, 20);
  assert.equal(ledger.history[0].savedBps, -7);
});

test('passiveOffsetBps clamps >= 0, credits honest passive fill bonus, and captures L2/vol/funding features', () => {
  const ledger = emptyLimitShadow();
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);
  // Negative offset MUST clamp to 0 (no fake crossing-limit maker fill!)
  const clamped = enqueueLimitShadowOrder(ledger, {
    id: 'ord-neg', symbol: 'AAAUSDT', source: 'gate', side: 'BUY', notionalUsd: 500,
    execInfo: { ok: true, limitPostOnlyPrice: 100.0, mid: 100.0, impactTargetBps: 4, bidDepth1PctUsd: 6000, askDepth1PctUsd: 4000 },
    passiveOffsetBps: -5, rv20Pct: 6.2, fundingRateBps: -12.5, nowMs: t0
  });
  assert.equal(clamped.passiveOffsetBps, 0);
  assert.equal(clamped.limitPrice, 100.0);
  assert.equal(clamped.obi1, 0.2);
  assert.equal(clamped.depth1PctUsd, 10000);
  assert.equal(clamped.rv20Pct, 6.2);
  assert.equal(clamped.fundingRateBps, -12.5);

  // +5bp passive BUY sits at 99.95, fills <= 99.93001 => saves (5+4) - (2 - 5) = +12bp
  enqueueLimitShadowOrder(ledger, {
    id: 'ord-pass', symbol: 'BBBUSDT', source: 'okx', side: 'BUY', notionalUsd: 1000,
    execInfo: { ok: true, limitPostOnlyPrice: 100.0, mid: 100.0, impactTargetBps: 4 },
    passiveOffsetBps: 5, repegMax: 1, nowMs: t0
  });
  const step = tickLimitShadowOrders(ledger, { BBBUSDT: { okx: { price: 99.92 } } }, {}, { nowMs: t0 + 60_000 });
  assert.equal(step.filled, 1);
  const closed = ledger.history[0];
  assert.equal(closed.limitPrice, 99.95);
  assert.ok(Math.abs(closed.savedBps - 12) < 0.05, `Expected ~+12bp saved, got ${closed.savedBps}`);
});

test('repegWindowsMs [30m, 30m, 60m] steps across 3 windows with +5bp offset and tracks SOR/quote metadata', () => {
  const ledger = emptyLimitShadow();
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);
  const ord = enqueueLimitShadowOrder(ledger, {
    id: 'ord-p5', symbol: 'ZECUSDT', source: 'bitget', side: 'SELL', notionalUsd: 1000,
    execInfo: { ok: true, limitPostOnlyPrice: 100.0, mid: 100.0, impactTargetBps: 8, liquidityGrade: 'OK' },
    repegWindowsMs: [30 * 60_000, 30 * 60_000, 60 * 60_000],
    passiveOffsetBps: 5,
    sorExMexcVenue: 'bitget',
    sorSaved10kBps: 4.2,
    quoteAgeMs: 180,
    venueMidSpreadPct: 0.45,
    change24hPct: -3.2,
    nowMs: t0
  });
  assert.equal(ord.repegMax, 2);
  assert.equal(ord.limitPrice, 100.05);
  assert.equal(ord.sorExMexcVenue, 'bitget');
  assert.equal(ord.sorSaved10kBps, 4.2);
  assert.equal(ord.quoteAgeMs, 180);
  assert.equal(ord.venueMidSpreadPct, 0.45);
  assert.equal(ord.change24hPct, -3.2);
  assert.equal(ord.liqGrade, 'OK');

  // +31m -> repeg #1 (next window 30m -> expires +61m)
  const s1 = tickLimitShadowOrders(ledger, { ZECUSDT: { bitget: { price: 99.80 } } }, {}, { nowMs: t0 + 31 * 60_000 });
  assert.deepEqual(s1, { filled: 0, expired: 0, repegged: 1, stillPending: 1 });
  assert.equal(ledger.pending[0].expiresAtMs, t0 + 61 * 60_000);

  // +61m -> repeg #2 (next window 60m -> expires +121m)
  const s2 = tickLimitShadowOrders(ledger, { ZECUSDT: { bitget: { price: 99.60 } } }, {}, { nowMs: t0 + 61 * 60_000 });
  assert.deepEqual(s2, { filled: 0, expired: 0, repegged: 1, stillPending: 1 });
  assert.equal(ledger.pending[0].expiresAtMs, t0 + 121 * 60_000);

  // +90m -> still pending (inside 60m third window!)
  const s2b = tickLimitShadowOrders(ledger, { ZECUSDT: { bitget: { price: 99.50 } } }, {}, { nowMs: t0 + 90 * 60_000 });
  assert.deepEqual(s2b, { filled: 0, expired: 0, repegged: 0, stillPending: 1 });

  // +121m -> market fallback charges honest drift vs original 100.00 ref = +50bp
  const s3 = tickLimitShadowOrders(ledger, { ZECUSDT: { bitget: { price: 99.50 } } }, {}, { nowMs: t0 + 121 * 60_000 });
  assert.deepEqual(s3, { filled: 0, expired: 1, repegged: 0, stillPending: 0 });
  assert.equal(ledger.history[0].adverseDriftBps, 50);
  assert.equal(ledger.history[0].savedBps, -50);
  assert.equal(ledger.history[0].touchCount, 0);
});

test('tickLimitShadowOrdersWithTrades enforces queue-ahead burn, dedup, and PARTIAL_MAKER_FALLBACK accounting', () => {
  const ledger = emptyLimitShadow();
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);
  // BUY $1,000 with band02=$10,000, queueAheadFrac=0.04 => qAheadInit=$400
  const ord = enqueueLimitShadowOrder(ledger, {
    id: 'ord-q', symbol: 'SOLUSDT', source: 'okx', side: 'BUY', notionalUsd: 1000,
    execInfo: { ok: true, limitPostOnlyPrice: 100.0, mid: 100.0, impactTargetBps: 10, bidDepth02Usd: 10_000 },
    queueAheadFrac: 0.04, nowMs: t0
  });
  assert.equal(ord.queueAheadInitUsd, 400);

  // Pre-placement trade ignored + $300 sell burns part of queue (0 filled!) + duplicate id ignored
  const s1 = tickLimitShadowOrdersWithTrades(ledger, {
    'okx:SOLUSDT': [
      { id: 'pre', tsMs: t0 - 1000, price: 99.9, quoteUsd: 5000, side: 'SELL' },
      { id: 't1', tsMs: t0 + 1000, price: 100.0, quoteUsd: 300, side: 'SELL' },
      { id: 't1', tsMs: t0 + 1000, price: 100.0, quoteUsd: 300, side: 'SELL' }
    ]
  }, {}, {}, { nowMs: t0 + 5_000 });
  assert.deepEqual(s1, { filled: 0, partialExpired: 0, expired: 0, repegged: 0, stillPending: 1 });
  assert.equal(ledger.pending[0].queueAheadRemainingUsd, 100);
  assert.equal(ledger.pending[0].filledMakerUsd, 0);

  // $700 sell burns last $100 of queue and fills $600 of our $1,000 order ($400 remaining!)
  tickLimitShadowOrdersWithTrades(ledger, {
    'okx:SOLUSDT': [{ id: 't2', tsMs: t0 + 10_000, price: 99.99, quoteUsd: 700, side: 'SELL' }]
  }, {}, {}, { nowMs: t0 + 15_000 });
  assert.equal(ledger.pending[0].queueAheadRemainingUsd, 0);
  assert.equal(ledger.pending[0].filledMakerUsd, 600);
  assert.equal(ledger.pending[0].remUsd, 400);

  // Expiry at +31m with price at 100.20 (+20bp adverse drift) => PARTIAL_MAKER_FALLBACK
  const s3 = tickLimitShadowOrdersWithTrades(ledger, {}, { SOLUSDT: { okx: { price: 100.20 } } }, {}, { nowMs: t0 + 31 * 60_000 });
  assert.deepEqual(s3, { filled: 0, partialExpired: 1, expired: 0, repegged: 0, stillPending: 0 });
  const closed = ledger.history[0];
  assert.equal(closed.status, 'PARTIAL_MAKER_FALLBACK');
  assert.equal(closed.filledMakerUsd, 600);
  assert.equal(closed.remUsd, 400);
  // Maker 0.6 * (5+10-2=13bp) = 7.8bp; rem 0.4 * ((10 - 10*sqrt(0.4)) - 20 = -16.32bp) = -6.53bp => net ~+1.27bp
  assert.ok(closed.savedBps > 0.5 && closed.savedBps < 2.0, `Expected blended savedBps ~1.27, got ${closed.savedBps}`);
  const sum = summarizeLimitShadow(ledger);
  assert.equal(sum.partialFallbacks, 1);
  assert.equal(sum.volumeWeightedMakerPct, 60);
});

test('FIFO re-peg advances windowPlacedAtMs to block Window-1 lookback leak', () => {
  const ledger = emptyLimitShadow();
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);
  enqueueLimitShadowOrder(ledger, {
    id: 'ord-lookback', symbol: 'SOLUSDT', source: 'okx', side: 'BUY', notionalUsd: 500,
    execInfo: { ok: true, limitPostOnlyPrice: 99.0, mid: 100.0, impactTargetBps: 5 },
    repegMax: 1, queueAheadFrac: 0, nowMs: t0
  });

  // Window 1: print at t0+10m at $100.00 is above our $99.00 limit -> ignored
  const oldTrade = { id: 'old-10m', tsMs: t0 + 10 * 60_000, price: 100.0, quoteUsd: 1000, side: 'SELL' };
  const s1 = tickLimitShadowOrdersWithTrades(ledger, { 'okx:SOLUSDT': [oldTrade] }, {}, {}, { nowMs: t0 + 15 * 60_000 });
  assert.equal(s1.filled, 0);
  assert.equal(ledger.pending[0].filledMakerUsd, 0);

  // Re-peg at t0+31m to $100.05 (touch <= 100.02999)
  const s2 = tickLimitShadowOrdersWithTrades(ledger, {}, { SOLUSDT: { okx: { price: 100.05 } } }, {}, { nowMs: t0 + 31 * 60_000 });
  assert.equal(s2.repegged, 1);
  assert.equal(ledger.pending[0].limitPrice, 100.05);
  assert.equal(ledger.pending[0].windowPlacedAtMs, t0 + 31 * 60_000);

  // Re-feeding the Window-1 print at $100.00 (<= re-pegged touch!) MUST NOT fill
  const s3 = tickLimitShadowOrdersWithTrades(ledger, { 'okx:SOLUSDT': [oldTrade] }, {}, {}, { nowMs: t0 + 32 * 60_000 });
  assert.equal(s3.filled, 0);
  assert.equal(ledger.pending[0].filledMakerUsd, 0);

  // A genuinely new print inside Window 2 at t0+32m fills normally
  const s4 = tickLimitShadowOrdersWithTrades(ledger, {
    'okx:SOLUSDT': [{ id: 'new-32m', tsMs: t0 + 32 * 60_000, price: 100.0, quoteUsd: 600, side: 'SELL' }]
  }, {}, {}, { nowMs: t0 + 33 * 60_000 });
  assert.equal(s4.filled, 1);
  assert.equal(ledger.history[0].status, 'MAKER_FILL');
});

test('FIFO re-peg computes exact dollar-weighted VWAP adverseDriftBps across windows', () => {
  const ledger = emptyLimitShadow();
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);
  enqueueLimitShadowOrder(ledger, {
    id: 'ord-vwap-drift', symbol: 'ETHUSDT', source: 'okx', side: 'BUY', notionalUsd: 1000,
    execInfo: { ok: true, limitPostOnlyPrice: 100.0, mid: 100.0, impactTargetBps: 10 },
    repegMax: 1, queueAheadFrac: 0, nowMs: t0
  });

  // Window 1: fill $600 at $100.00 (0 bp drift)
  tickLimitShadowOrdersWithTrades(ledger, {
    'okx:ETHUSDT': [{ id: 'w1', tsMs: t0 + 1000, price: 99.97, quoteUsd: 600, side: 'SELL' }]
  }, {}, {}, { nowMs: t0 + 5_000 });
  assert.equal(ledger.pending[0].filledMakerUsd, 600);
  assert.equal(ledger.pending[0].filledMakerDriftSum, 0);

  // Re-peg remaining $400 at t0+31m to $102.00 (+200 bp drift vs original $100 takerRefPrice)
  const r1 = tickLimitShadowOrdersWithTrades(ledger, {}, { ETHUSDT: { okx: { price: 102.0 } } }, {}, { nowMs: t0 + 31 * 60_000 });
  assert.equal(r1.repegged, 1);

  // Window 2: fill remaining $400 at $102.00 -> VWAP drift = 0.6*0 + 0.4*200 = 80 bp (NOT 200 bp!)
  const r2 = tickLimitShadowOrdersWithTrades(ledger, {
    'okx:ETHUSDT': [{ id: 'w2', tsMs: t0 + 32 * 60_000, price: 101.97, quoteUsd: 400, side: 'SELL' }]
  }, {}, {}, { nowMs: t0 + 33 * 60_000 });
  assert.equal(r2.filled, 1);
  assert.equal(ledger.history[0].adverseDriftBps, 80);
  // savedBps = (5 + 10) - (2 + 80) = -67 bp
  assert.equal(ledger.history[0].savedBps, -67);
});

test('FIFO deduplicates 80+ same-millisecond trade bursts and handles unsorted prints', () => {
  const ledger = emptyLimitShadow();
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);
  enqueueLimitShadowOrder(ledger, {
    id: 'ord-burst', symbol: 'SOLUSDT', source: 'okx', side: 'BUY', notionalUsd: 2000,
    execInfo: { ok: true, limitPostOnlyPrice: 100.0, mid: 100.0, impactTargetBps: 5 },
    queueAheadFrac: 0, nowMs: t0
  });

  const ts = t0 + 1000;
  const burst = Array.from({ length: 80 }, (_, i) => ({
    id: `burst-${i}`, tsMs: ts, price: 99.97, quoteUsd: 10, side: 'SELL'
  }));
  // Include an unsorted earlier trade at ts - 200ms ($50) to verify ascending sort guard too
  const mixed = [...burst, { id: 'early-unsorted', tsMs: ts - 200, price: 99.97, quoteUsd: 50, side: 'SELL' }];
  tickLimitShadowOrdersWithTrades(ledger, { 'okx:SOLUSDT': mixed }, {}, {}, { nowMs: t0 + 2_000 });
  assert.equal(ledger.pending[0].filledMakerUsd, 850);
  assert.equal(ledger.pending[0].lastTsSeenIds.length, 80);

  // Re-feed exact same burst on next poll -> ZERO double-counting!
  tickLimitShadowOrdersWithTrades(ledger, { 'okx:SOLUSDT': mixed }, {}, {}, { nowMs: t0 + 3_000 });
  assert.equal(ledger.pending[0].filledMakerUsd, 850);
  assert.equal(ledger.pending[0].remUsd, 1150);
});
