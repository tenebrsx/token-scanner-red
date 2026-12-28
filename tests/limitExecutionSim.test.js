import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyLimitShadow,
  enqueueLimitShadowOrder,
  tickLimitShadowOrders,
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
