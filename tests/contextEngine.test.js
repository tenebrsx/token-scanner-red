import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyMarketWeather,
  computeMultiDayContext,
  computeOvercrowdingScore,
  computeDataQuality
} from '../src/engine/contextEngine.js';

test('classifyMarketWeather allows FHI96 shorts in confirmed bear weather', () => {
  const res = classifyMarketWeather({
    btcPrice: 60000,
    btcSma50d: 68000,
    btc24hPct: 1.5,
    altBear30dPct: 72,
    stablesChg30dPct: -0.8,
    dvol: 48,
    dvolChg5: -1.2
  });
  assert.equal(res.weather, 'BEAR');
  assert.equal(res.shortAllowed, true);
  assert.equal(res.shortBlockReasons.length, 0);
});

test('classifyMarketWeather pauses shorts on fresh stablecoin flood or DVOL spike', () => {
  const stFlood = classifyMarketWeather({
    btcPrice: 60000, btcSma50d: 68000, btc24hPct: 1.0, altBear30dPct: 70, stablesChg30dPct: 3.4, dvolChg5: 0
  });
  assert.equal(stFlood.shortAllowed, false);
  assert.match(stFlood.shortBlockReasons.join(' '), /Stablecoin/);

  const dvSpike = classifyMarketWeather({
    btcPrice: 60000, btcSma50d: 68000, btc24hPct: 1.0, altBear30dPct: 70, stablesChg30dPct: 0.2, dvolChg5: 4.5
  });
  assert.equal(dvSpike.shortAllowed, false);
  assert.match(dvSpike.shortBlockReasons.join(' '), /DVOL/);
});

test('classifyMarketWeather detects BULL, keeps PANIC display-only (C-38), and exposes simpleShortAllowed (C-39)', () => {
  const bull = classifyMarketWeather({
    btcPrice: 95000, btcSma50d: 85000, btc24hPct: 2.0, altBear30dPct: 30, stablesChg30dPct: 4.1
  });
  assert.equal(bull.weather, 'BULL');
  assert.equal(bull.shortAllowed, false);
  assert.equal(bull.simpleShortAllowed, false);

  // C-38: PANIC is display-only when bear+macro rules pass; still blocks if DVOL spikes past +3!
  const panicCalm = classifyMarketWeather({
    btcPrice: 55000, btcSma50d: 75000, btc24hPct: -11.0, altBear30dPct: 92, stablesChg30dPct: -1.0, dvolChg5: 1.5
  });
  assert.equal(panicCalm.weather, 'PANIC');
  assert.equal(panicCalm.panicAlert, true);
  assert.equal(panicCalm.shortAllowed, true);
  assert.equal(panicCalm.simpleShortAllowed, true);

  const panicVol = classifyMarketWeather({
    btcPrice: 55000, btcSma50d: 75000, btc24hPct: -11.0, altBear30dPct: 92, dvolChg5: 12
  });
  assert.equal(panicVol.weather, 'PANIC');
  assert.equal(panicVol.shortAllowed, false);
  assert.equal(panicVol.simpleShortAllowed, false);

  // C-39: BTC above 50d pauses #38 but leaves #41 simpleShortAllowed ON when ALT>=60%, St<=2%, DV<=3
  const btcUpAltDown = classifyMarketWeather({
    btcPrice: 90000, btcSma50d: 85000, btc24hPct: 1.2, altBear30dPct: 68, stablesChg30dPct: 0.5, dvolChg5: -1.0
  });
  assert.equal(btcUpAltDown.shortAllowed, false);
  assert.equal(btcUpAltDown.simpleShortAllowed, true);
  assert.match(btcUpAltDown.shortBlockReasons.join(' '), /50-day/);
});

test('computeMultiDayContext detects strictly closed 96h failed high and 24h OI/retail deltas', () => {
  const kl1h = [];
  const t0 = Date.UTC(2026, 0, 1);
  // 350 bars sloping down; max of prior 96 bars = 100
  for (let i = 0; i < 350; i++) {
    const px = 140 - i * 0.15;
    kl1h.push([t0 + i * 3_600_000, px, px + 0.5, px - 0.5, px, 1000, 0, 1000 * px, 10, 520]);
  }
  // Make bar -2 (last closed!) poke above prior 96h high then close red below it
  let hi96 = 0;
  for (let i = kl1h.length - 98; i < kl1h.length - 2; i++) if (kl1h[i][2] > hi96) hi96 = kl1h[i][2];
  const lastClosed = kl1h[kl1h.length - 2];
  lastClosed[1] = hi96 - 1;
  lastClosed[2] = hi96 + 3;
  lastClosed[3] = hi96 - 3;
  lastClosed[4] = hi96 - 2;
  const oi1h = Array.from({ length: 28 }, (_, i) => ({ sumOpenInterest: 1000 + i * 10 }));
  const rt1h = Array.from({ length: 28 }, (_, i) => ({ longAccount: 0.65 - i * 0.002 }));
  const ctx = computeMultiDayContext({ kl1h, oi1h, rt1h, fundingRates: Array(15).fill(0.0001) });
  assert.equal(ctx.ready, true);
  assert.equal(ctx.hasTakerVol, true);
  assert.equal(ctx.failedHi96, true);
  assert.ok(ctx.dOi24Pct > 0);
  assert.ok(ctx.dRet24Pct < 0);
  assert.ok(ctx.ch14d < 0);
});

test('computeOvercrowdingScore and computeDataQuality flag squeeze & MEXC blind spots', () => {
  const sqz = computeOvercrowdingScore({ frBps: -15, frZ7d: -2, dOi24Pct: 12 });
  assert.equal(sqz.regime, 'SQUEEZE_RISK');
  const hot = computeOvercrowdingScore({ frBps: 10, frZ7d: 2, dOi24Pct: 12 });
  assert.equal(hot.regime, 'CROWDED_LONG');
  const dq = computeDataQuality({ exchange: 'MEXC', obiPct: 0, hasOrderBook: true, hasOi24: false, hasRetail24: false, hasMultiDayKlines: false, hasRealCvd: false });
  assert.equal(dq.tier, 'THIN');
  assert.ok(dq.missing.includes('order book imbalance'));
});
