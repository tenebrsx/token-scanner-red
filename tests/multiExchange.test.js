import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resetProviderHealth,
  recordProviderOk,
  recordProviderError,
  isProviderCoolingDown,
  getProviderHealth,
  normalizeBaseSymbol,
  toUsdtPair,
  medianNumber
} from '../src/exchanges/http.js';
import { mergeUniverseMaps, buildCrossVenueConsensus } from '../src/exchanges/aggregator.js';
import { toGateContract } from '../src/exchanges/gate.js';
import { toOkxInstId } from '../src/exchanges/okx.js';
import { evaluateToken } from '../src/engine/stateMachine.js';

test('http circuit breaker trips immediately on 451 geo-block and recovers on reset', () => {
  resetProviderHealth();
  assert.equal(isProviderCoolingDown('binance'), false);
  recordProviderError('binance', new Error('HTTP 451 restricted'), { status: 451, latencyMs: 180 });
  assert.equal(isProviderCoolingDown('binance'), true);

  const binance = getProviderHealth().find((p) => p.id === 'binance');
  assert.equal(binance.status, 'blocked');
  assert.equal(binance.lastStatus, 451);
  assert.ok(binance.cooldownRemainingSec > 1000);

  recordProviderOk('gate', { status: 200, latencyMs: 410, contractCount: 1029 });
  const gate = getProviderHealth().find((p) => p.id === 'gate');
  assert.equal(gate.status, 'ok');
  assert.equal(gate.contractCount, 1029);
  assert.equal(gate.latencyMs, 410);
  resetProviderHealth();
});

test('http circuit breaker trips after 3 consecutive transient errors', () => {
  resetProviderHealth();
  recordProviderError('okx', new Error('timeout'), { status: null });
  recordProviderError('okx', new Error('500'), { status: 500 });
  assert.equal(isProviderCoolingDown('okx'), false);
  recordProviderError('okx', new Error('502'), { status: 502 });
  assert.equal(isProviderCoolingDown('okx'), true);
  resetProviderHealth();
});

test('symbol normalizers map identically across Gate, OKX, Bitget, HL, and Spot', () => {
  assert.equal(normalizeBaseSymbol('BTC_USDT'), 'BTC');
  assert.equal(normalizeBaseSymbol('BTC-USDT-SWAP'), 'BTC');
  assert.equal(normalizeBaseSymbol('solusdt'), 'SOL');
  assert.equal(toUsdtPair('pippin-usdt-swap'), 'PIPPINUSDT');
  assert.equal(toGateContract('SIRENUSDT'), 'SIREN_USDT');
  assert.equal(toOkxInstId('BTW_USDT'), 'BTW-USDT-SWAP');
  assert.equal(medianNumber([10, 2, 30]), 10);
  assert.equal(medianNumber([10, 20]), 15);
});

test('mergeUniverseMaps deduplicates by highest volume and totals cross-venue OI/volume', () => {
  const venueMaps = {
    gate: new Map([
      ['SOLUSDT', { symbol: 'SOLUSDT', price: 100.0, change24hPct: 5, quoteVolume24h: 20_000_000, oiUsd: 5_000_000, fundingRate: 0.0001 }],
      ['SIRENUSDT', { symbol: 'SIRENUSDT', price: 0.01, change24hPct: 12, quoteVolume24h: 3_000_000, oiUsd: 500_000, fundingRate: 0.0002 }]
    ]),
    mexc: new Map([
      ['SOLUSDT', { symbol: 'SOLUSDT', price: 100.2, change24hPct: 5.1, quoteVolume24h: 50_000_000, oiUsd: 8_000_000, fundingRate: 0.00012 }]
    ]),
    okx: new Map([
      ['SOLUSDT', { symbol: 'SOLUSDT', price: 100.1, change24hPct: 5.05, quoteVolume24h: 35_000_000, oiUsd: 0, fundingRate: 0 }]
    ]),
    bitget: new Map(),
    hyperliquid: new Map([
      ['SOLUSDT', { symbol: 'SOLUSDT', price: 100.15, change24hPct: 5.02, quoteVolume24h: 15_000_000, oiUsd: 4_000_000, fundingRate: 0.00016, premiumPct: -0.02 }]
    ])
  };
  const { bySymbol, universeRows } = mergeUniverseMaps(venueMaps);
  assert.equal(universeRows.length, 2);
  const sol = universeRows.find((r) => r.symbol === 'SOLUSDT');
  assert.equal(sol.source, 'mexc');
  assert.equal(sol.venueCount, 4);
  assert.equal(sol.totalQuoteVolume24h, 120_000_000);
  assert.equal(sol.totalOiUsd, 17_000_000);

  const spotMap = new Map([['SOLUSDT', { price: 100.05 }]]);
  const consensus = buildCrossVenueConsensus('SOLUSDT', bySymbol.get('SOLUSDT').venues, spotMap);
  assert.equal(consensus.priceVenues.length, 5); // 4 perps + binance-spot
  assert.equal(consensus.totalCrossVenueOiUsd, 17_000_000);
  assert.equal(consensus.dexSource, 'hyperliquid');
  assert.ok(consensus.crossVenueSpreadBps > 15 && consensus.crossVenueSpreadBps < 25);
  assert.equal(consensus.fundingMedian, 0.00012);
});

test('evaluateToken preserves additive dataSources provenance without breaking scoring', () => {
  const ds = { primary: 'gate', venueCount: 4, totalCrossVenueOiUsd: 17_000_000, dataPointsCount: 10, dataPointsMax: 11 };
  const baseCandles = Array.from({ length: 40 }, (_, i) => ({
    time: 1_700_000_000_000 + i * 900_000,
    open: 100,
    high: 101,
    low: 99,
    close: 100 + (i % 2 === 0 ? 0.5 : -0.2),
    volume: 1000
  }));
  const res = evaluateToken({
    symbol: 'SOLUSDT',
    exchange: 'GATE',
    price: 100.5,
    change24hPct: 4.2,
    quoteVolume24h: 20_000_000,
    candles: baseCandles,
    hasOnChainData: false,
    dataSources: ds
  });
  assert.deepEqual(res.dataSources, ds);
  assert.equal(typeof res.convictionScore, 'number');
});
