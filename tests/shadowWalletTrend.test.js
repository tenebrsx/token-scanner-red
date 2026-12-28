import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import {
  computeTrendTargetFromCloses,
  loadTrendStore,
  stepTrendStore,
  getWalletTrendScorecard,
  TREND_CONFIG
} from '../src/backtest/shadowWalletTrend.js';

async function tmpStore(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'trend-test-'));
  return path.join(dir, `${name}.json`);
}

test('computeTrendTargetFromCloses matches closed-form SMA(50) + Vol25% target and caps at 1.0', () => {
  // Smooth low-vol uptrend: 60 days from 100 -> 159 (+1/day)
  const upLowVol = Array.from({ length: 60 }, (_, i) => 100 + i);
  const sigLow = computeTrendTargetFromCloses(upLowVol, { smaLen: 50, volWindowDays: 20, targetVolAnn: 0.25 });
  assert.equal(sigLow.ready, true);
  assert.equal(sigLow.signalLong, true);
  // Low annualized vol -> caps cleanly at 1.0 (zero leverage!)
  assert.equal(sigLow.targetWeight, 1.0);

  // Exact analytical check with alternating ±2% daily returns (driftless above SMA)
  const base = Array.from({ length: 40 }, () => 100);
  const alt = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 110 : 114));
  const series = [...base, ...alt];
  const sig = computeTrendTargetFromCloses(series, { smaLen: 50, volWindowDays: 20, targetVolAnn: 0.25 });
  assert.equal(sig.signalLong, true);
  const rs = [];
  for (let i = series.length - 20; i < series.length; i++) rs.push((series[i] - series[i - 1]) / series[i - 1]);
  const mu = rs.reduce((a, v) => a + v, 0) / rs.length;
  const sdAnn = Math.sqrt(rs.reduce((a, v) => a + (v - mu) ** 2, 0) / rs.length) * Math.sqrt(365);
  const expected = Math.min(1.0, 0.25 / sdAnn);
  assert.ok(Math.abs(sig.targetWeight - expected) < 1e-5, `Expected ${expected}, got ${sig.targetWeight}`);

  // Downtrend -> strictly 0.0 (Cash)
  const down = Array.from({ length: 60 }, (_, i) => 200 - i);
  const sigDown = computeTrendTargetFromCloses(down);
  assert.equal(sigDown.signalLong, false);
  assert.equal(sigDown.targetWeight, 0.0);
});

test('stepTrendStore initializes with zero fake PnL, charges 5bps on switches, and compounds next closed day', async () => {
  const sp = await tmpStore('trend-step');
  const store = await loadTrendStore(sp);
  const day0 = Date.UTC(2026, 11, 26);
  const day1 = day0 + 86_400_000;

  // Day 0: BTC in smooth uptrend -> targetWeight=1.0 (10% of $10k = $1,000), others flat/down (0%)
  const btcCloses0 = Array.from({ length: 60 }, (_, i) => 100 + i);
  const flatCloses = Array.from({ length: 60 }, () => 100);
  const data0 = Object.fromEntries(TREND_CONFIG.symbols.map((s) => [
    s,
    {
      closedCloses: s === 'BTCUSDT' ? btcCloses0 : flatCloses,
      latestClosedDayMs: day0,
      livePrice: s === 'BTCUSDT' ? 159 : 100,
      source: 'mexc'
    }
  ]));
  stepTrendStore(store, data0, { nowMs: day0 + 3600_000 });
  // Entry fee on $1,000 BTC allocation at 5bps = $0.50 -> equity = $9,999.50
  assert.equal(store.rebalanceCount, 1);
  assert.equal(store.totalFeesUsd, 0.5);
  assert.equal(store.equity, 9999.5);

  // Day 1: BTC closes +10% higher (159 -> 174.9 -> +$99.995 gross!)
  const btcCloses1 = [...btcCloses0, 174.9];
  const data1 = Object.fromEntries(TREND_CONFIG.symbols.map((s) => [
    s,
    {
      closedCloses: s === 'BTCUSDT' ? btcCloses1 : [...flatCloses, 100],
      latestClosedDayMs: day1,
      livePrice: s === 'BTCUSDT' ? 174.9 : 100,
      source: 'mexc'
    }
  ]));
  stepTrendStore(store, data1, { nowMs: day1 + 3600_000 });
  // Gross ~+$100 on BTC slot (10% * 10% * $9,999.50)
  assert.ok(store.equity > 10_098 && store.equity < 10_101, `Expected ~$10,099.50, got ${store.equity}`);
  assert.equal(store.dailyLog.length, 2);

  // Save & verify scorecard: after the +10% 1-day jump, 20d realized vol jumps -> Vol25% scales BTC down automatically!
  const { saveTrendStore } = await import('../src/backtest/shadowWalletTrend.js');
  await saveTrendStore(store, sp);
  const sc = await getWalletTrendScorecard(sp);
  assert.equal(sc.activeLongs, 1);
  const expSig = computeTrendTargetFromCloses(btcCloses1);
  const expectedExpPct = Number((expSig.targetWeight * 10).toFixed(2));
  assert.equal(sc.exposurePct, expectedExpPct);
  assert.equal(sc.idleCashPct, Number((100 - expectedExpPct).toFixed(2)));
  assert.ok(sc.exposurePct < 10 && sc.exposurePct > 5, `Expected Vol25% scale-down after +10% jump, got ${sc.exposurePct}%`);
});
