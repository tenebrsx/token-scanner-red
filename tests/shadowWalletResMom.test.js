import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import {
  computeResMomRanking,
  loadResMomStore,
  saveResMomStore,
  stepResMomDaily,
  markResMomLive,
  getWalletResMomScorecard
} from '../src/backtest/shadowWalletResMom.js';

async function tmpStore(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'resmom-test-'));
  return path.join(dir, `${name}.json`);
}

function makeSeries(count, basePrice, driftPerDay) {
  const arr = [basePrice];
  for (let i = 1; i < count; i++) arr.push(arr[i - 1] * (1 + driftPerDay));
  return arr;
}

test('computeResMomRanking ranks beta-adjusted residual momentum correctly and excludes BTC/stables', () => {
  const series = {
    BTCUSDT: { closes: makeSeries(35, 100, 0.005), qv24: 1e9, qv7Avg: 1e9 }
  };
  for (let i = 1; i <= 20; i++) {
    // Coins 1..10 drift down, coins 11..20 drift strongly up
    const drift = (i - 10.5) * 0.003;
    series[`COIN${i}USDT`] = { closes: makeSeries(35, 10, drift), qv24: 50e6, qv7Avg: 50e6 };
  }
  series.USDCUSDT = { closes: makeSeries(35, 1, 0), qv24: 500e6, qv7Avg: 500e6 };
  series.SKHYNIXSTOCKUSDT = { closes: makeSeries(35, 50, 0.01), qv24: 200e6, qv7Avg: 200e6 };
  series.XAUUSDT = { closes: makeSeries(35, 2500, 0.001), qv24: 900e6, qv7Avg: 900e6 };
  series.USOILUSDT = { closes: makeSeries(35, 70, 0.001), qv24: 300e6, qv7Avg: 300e6 };
  series.SILVERUSDT = { closes: makeSeries(35, 30, 0.001), qv24: 300e6, qv7Avg: 300e6 };
  series.ANTHROPICUSDT = { closes: makeSeries(35, 100, 0.02), qv24: 300e6, qv7Avg: 300e6 };
  series.SOXSUSDT = { closes: makeSeries(35, 20, -0.02), qv24: 300e6, qv7Avg: 300e6 };
  series.KORUUSDT = { closes: makeSeries(35, 15, -0.01), qv24: 300e6, qv7Avg: 300e6 };

  const rank = computeResMomRanking(series);
  assert.equal(rank.ready, true);
  assert.equal(rank.poolSize, 20); // USDC, BTC, stocks, ETFs & commodities excluded
  assert.equal(rank.longs.length, 4); // 20% of 20
  assert.equal(rank.shorts.length, 4);
  assert.equal(rank.longs[rank.longs.length - 1].symbol, 'COIN20USDT');
  assert.equal(rank.shorts[0].symbol, 'COIN1USDT');
});

test('stepResMomDaily rotates 1/7 tranche, charges 7bps turnover, and markResMomLive settles funding once + triggers SL+60%', async () => {
  const sp = await tmpStore('resmom-step');
  const store = await loadResMomStore(sp);
  const series = { BTCUSDT: { closes: makeSeries(35, 100, 0.001), qv24: 1e9, qv7Avg: 1e9 } };
  const closePx = {};
  for (let i = 1; i <= 15; i++) {
    const c = makeSeries(35, 10, (i - 8) * 0.004);
    series[`C${i}USDT`] = { closes: c, qv24: 40e6, qv7Avg: 40e6 };
    closePx[`C${i}USDT`] = c[c.length - 1];
  }
  const rank = computeResMomRanking(series);
  const day0 = Date.UTC(2026, 11, 20);
  const res = stepResMomDaily(store, rank, { dayMs: day0, closePricesBySym: closePx, nowMs: day0 + 3600_000 });
  assert.equal(res.rotated, true);
  assert.equal(store.tranchesActive ?? store.tranches.filter((t) => t.active).length, 1);
  // Turnover inside tranche = 1.0x ($10k/7 * 1.0 * 7bps = $1.00 exact!)
  assert.ok(Math.abs(store.totalFeesUsd - 1.0) < 0.01, `Expected ~$1.00 fee, got ${store.totalFeesUsd}`);

  // Funding rollover: LONG coin earns positive funding when rate is negative (-0.01 = -1%)!
  const t = store.tranches[res.trancheId];
  const longLeg = t.legs.find((l) => l.side === 'LONG');
  const shortLeg = t.legs.find((l) => l.side === 'SHORT');
  longLeg.lastFundRate = -0.01;
  longLeg.nextFundingTime = day0 + 3600_000;
  const rows1 = {
    [longLeg.symbol]: { price: longLeg.entryPrice, fundingRate: -0.01, nextFundingTime: day0 + 7200_000 },
    [shortLeg.symbol]: { price: shortLeg.entryPrice * 1.65, fundingRate: 0, nextFundingTime: day0 + 7200_000 }
  };
  markResMomLive(store, rows1, { nowMs: day0 + 3700_000 });
  // Long leg earned +1% of its notional; calling again with SAME nextFundingTime must NOT double-count!
  const fAfter1 = store.realizedFundingUsd;
  assert.ok(fAfter1 > 0 && Math.abs(fAfter1 - longLeg.notionalUsd * 0.01) < 0.01);
  markResMomLive(store, rows1, { nowMs: day0 + 3800_000 });
  assert.equal(store.realizedFundingUsd, fAfter1);

  // Short leg hit >= +60% -> stopped out at live price (1.65x)!
  assert.equal(shortLeg.stopped, true);
  assert.equal(store.shortSlCount, 1);
  assert.equal(store.closedLog[0].exitReason, 'SL+60%');

  await saveResMomStore(store, sp);
  const sc = await getWalletResMomScorecard(sp);
  assert.equal(sc.tranchesActive, 1);
  assert.equal(sc.shortSlCount, 1);
  assert.ok(sc.longFundingUsd > 0);
});
