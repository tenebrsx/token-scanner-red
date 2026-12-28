import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeVenueTrades } from '../src/engine/venueTrades.js';

test('normalizeVenueTrades handles contract scaling, aggressor side, and Gate float-seconds timestamps', () => {
  const gate = normalizeVenueTrades('gate', [
    { id: 2, price: '50', size: -10, create_time_ms: 1798443528.047 },
    { id: 1, price: '49.5', size: 0, create_time_ms: 1798443527.0 } // zero dust skipped
  ], { contractMult: 0.1 });
  assert.equal(gate.length, 1);
  assert.equal(gate[0].side, 'SELL');
  assert.equal(gate[0].baseQty, 1);
  assert.equal(gate[0].quoteUsd, 50);
  assert.equal(gate[0].tsMs, 1798443528047);

  const okx = normalizeVenueTrades('okx', {
    data: [{ tradeId: '9', px: '100', sz: '2', side: 'buy', ts: '1798443521700' }]
  }, { contractMult: 0.01 });
  assert.equal(okx[0].quoteUsd, 2);
  assert.equal(okx[0].side, 'BUY');

  const bitget = normalizeVenueTrades('bitget', {
    data: [{ tradeId: '7', price: '20', size: '3.5', side: 'sell', ts: '1798443523361' }]
  });
  assert.equal(bitget[0].quoteUsd, 70);
  assert.equal(bitget[0].side, 'SELL');

  const mexc = normalizeVenueTrades('mexc', {
    data: [{ i: '55', p: 10, v: 5, T: 2, t: 1798443519113 }]
  }, { contractMult: 0.1 });
  assert.equal(mexc[0].quoteUsd, 5);
  assert.equal(mexc[0].side, 'SELL');
});
