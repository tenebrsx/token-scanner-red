import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import {
  P1_CONFIG,
  P1_SLEEVES,
  computeRv20Pct,
  computeBetaVsBtc,
  computeP1Rankings,
  aggregateFundingDailySums,
  computeCarryAccelRanking,
  stepP1Daily,
  markP1Live,
  applyP1WickCandles,
  parseOkxDailyCandles,
  fetchBtcDailyClosesWithFailover,
  loadP1Store,
  saveP1Store,
  getWalletP1Scorecard
} from '../src/backtest/shadowWalletPerpCvd.js';

async function tmpStore(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'p1-test-'));
  return path.join(dir, `${name}.json`);
}

function makeCloses(n, start, stepPct) {
  const out = [start];
  for (let i = 1; i < n; i++) out.push(out[i - 1] * (1 + stepPct * (i % 2 === 0 ? 1.5 : -0.5)));
  return out;
}

function makeSyntheticRows(dayList) {
  const rows = [];
  for (let i = 1; i <= 20; i++) {
    const dailyCvdByDay = {};
    // Coin 20 has highest persistent taker buying, Coin 1 has strongest selling
    for (const dk of dayList) dailyCvdByDay[dk] = (i - 10.5) / 10;
    const isPeakHugger = i === 1; // Coin 1 hugging 21d high -> must be deferred on short side
    const closes = makeCloses(25, 10, i === 20 ? 0.03 : 0.005); // Coin 20 has higher vol
    const highs = isPeakHugger ? closes.map(() => closes.at(-1) * 1.01) : closes.map((c) => c * 1.25);
    rows.push({
      symbol: `ALT${i}USDT`,
      price: closes.at(-1),
      closes,
      highs,
      qv7Avg: 25_000_000,
      dailyCvdByDay,
      lsrAccount: i === 2 ? 0.4 : i === 19 ? 4.0 : 1.0,
      source: 'gate'
    });
  }
  // Excluded non-crypto / stable symbols should be filtered out
  rows.push({
    symbol: 'USDCUSDT',
    price: 1,
    closes: makeCloses(25, 1, 0),
    highs: makeCloses(25, 1, 0),
    qv7Avg: 500_000_000,
    dailyCvdByDay: Object.fromEntries(dayList.map((d) => [d, 0.9])),
    source: 'gate'
  });
  rows.push({
    symbol: 'XAUUSDT',
    price: 2600,
    closes: makeCloses(25, 2600, 0.001),
    highs: makeCloses(25, 2700, 0.001),
    qv7Avg: 500_000_000,
    dailyCvdByDay: Object.fromEntries(dayList.map((d) => [d, -0.9])),
    source: 'gate'
  });
  return rows;
}

test('computeRv20Pct floors vol at 1.5% and falls back to 5.0% for short series', () => {
  assert.equal(computeRv20Pct([100, 101]), 5.0);
  assert.equal(computeRv20Pct(Array(25).fill(100)), 1.5);
  assert.ok(computeRv20Pct(makeCloses(25, 100, 0.05)) > 3);
});

test('computeP1Rankings enforces exclusion, peak deferral, BTC vol cap, inv-vol weighting, and retail fade tiebreaker', () => {
  const dayList = Array.from({ length: 28 }, (_, i) =>
    new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10)
  );
  const rows = makeSyntheticRows(dayList);

  // Calm BTC -> full 1.0x gross scale
  const calmBtc = Array.from({ length: 25 }, (_, i) => 100 * (1 + (i % 2 === 0 ? 0.005 : -0.005)));
  const r1 = computeP1Rankings(rows, dayList, { btcCloses: calmBtc });
  assert.equal(r1.ready, true);
  assert.equal(r1.poolSize, 20); // USDC and XAU excluded
  assert.equal(r1.btcVolScale, 1);
  // ALT1USDT is hugging its 21d peak so it is deferred from shorts
  assert.equal(r1.shorts.some((x) => x.symbol === 'ALT1USDT'), false);
  // Gross sum of absolute weights (including optional BTC beta hedge) equals 1.0x
  const gross1 = [...r1.longs, ...r1.shorts, ...(r1.btcHedge ? [r1.btcHedge] : [])].reduce((s, x) => s + Math.abs(x.sideWeight), 0);
  assert.ok(Math.abs(gross1 - 1.0) < 1e-6, `Expected gross 1.0, got ${gross1}`);

  // High-vol BTC (~8%/d swings) -> scales gross down strictly below 1.0x
  const wildBtc = Array.from({ length: 25 }, (_, i) => 100 * (i % 2 === 0 ? 1.0 : 1.09));
  const r2 = computeP1Rankings(rows, dayList, { btcCloses: wildBtc });
  assert.ok(r2.btcVolScale < 0.7, `Expected scaled down btcVolScale, got ${r2.btcVolScale}`);
  const gross2 = [...r2.longs, ...r2.shorts, ...(r2.btcHedge ? [r2.btcHedge] : [])].reduce((s, x) => s + Math.abs(x.sideWeight), 0);
  assert.ok(Math.abs(gross2 - r2.btcVolScale) < 0.01);

  // Retail fade tiebreaker boosts crowded-short ALT2 (lsr 0.4) above uncrowded ALT19 (lsr 4.0)
  const rCrowd = computeP1Rankings(rows, dayList, { btcCloses: calmBtc, signalMode: 'rank', retailFadeWeight: 0.25 });
  assert.ok(rCrowd.ready);
  const alt2Base = r1.rankBySym.ALT2USDT;
  const alt2CrowdScore = [...rCrowd.longs, ...rCrowd.shorts].find((x) => x.symbol === 'ALT2USDT')?.score;
  if (alt2CrowdScore != null) assert.ok(alt2CrowdScore > alt2Base);
  assert.equal(rCrowd.longs.some((x) => x.symbol === 'ALT19USDT'), false);
});

test('stepP1Daily rotates tranches, charges 7bps exact turnover, cuts decaying underwater legs, and dedupes days', () => {
  const dayList = Array.from({ length: 28 }, (_, i) =>
    new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10)
  );
  const rows = makeSyntheticRows(dayList);
  const ranking = computeP1Rankings(rows, dayList);
  const closePx = Object.fromEntries(rows.map((r) => [r.symbol, r.price]));
  const day0 = Date.UTC(2026, 11, 20);
  const sleeve = {
    id: 'P1_SMART_S3',
    equity: P1_CONFIG.startBalance,
    startBalance: P1_CONFIG.startBalance,
    realizedPriceUsd: 0,
    realizedFundingUsd: 0,
    longFundingUsd: 0,
    shortFundingUsd: 0,
    totalFeesUsd: 0,
    rebalanceCount: 0,
    shortSlCount: 0,
    chopExitCount: 0,
    lastCloseDayMs: 0,
    lastBtcVolScale: 1,
    tranches: Array.from({ length: P1_CONFIG.tranches }, (_, tid) => ({
      id: tid, active: false, openedDayMs: 0, legs: []
    })),
    closedLog: [],
    dailyLog: []
  };

  const step1 = stepP1Daily(sleeve, ranking, { dayMs: day0, closePricesBySym: closePx, nowMs: day0 + 1000 });
  assert.equal(step1.rotated, true);
  // Turnover inside 1/7 tranche = 1.0x ($10k/7 * 7bps = $1.00 exact)
  assert.ok(Math.abs(sleeve.totalFeesUsd - 1.0) < 0.02, `Expected ~$1.00 fee, got ${sleeve.totalFeesUsd}`);

  // Same day call must be deduped
  const dup = stepP1Daily(sleeve, ranking, { dayMs: day0, closePricesBySym: closePx, nowMs: day0 + 2000 });
  assert.equal(dup.rotated, false);
  assert.equal(dup.reason, 'ALREADY_ROTATED');

  // Next day: underwater long whose pcvdRank drops below 0.50 triggers CHOP_EXIT
  const day1 = day0 + 86_400_000;
  const openLong = sleeve.tranches[step1.trancheId].legs.find((l) => l.side === 'LONG');
  const decayedRanking = {
    ...ranking,
    rankBySym: { ...ranking.rankBySym, [openLong.symbol]: 0.25 }
  };
  const dropPx = { ...closePx, [openLong.symbol]: openLong.entryPrice * 0.96 };
  const step2 = stepP1Daily(sleeve, decayedRanking, { dayMs: day1, closePricesBySym: dropPx, nowMs: day1 + 1000 });
  assert.equal(step2.rotated, true);
  assert.equal(step2.chopExits, 1);
  assert.equal(sleeve.chopExitCount, 1);
  assert.equal(openLong.stopped, true);
  assert.equal(sleeve.closedLog.some((c) => c.exitReason === 'CHOP_EXIT' && c.symbol === openLong.symbol), true);
});

test('markP1Live dedupes funding rollovers, triggers SL+60% short stop, and getWalletP1Scorecard persists all 4 sleeves', async () => {
  const sp = await tmpStore('wallet-p1');
  const store = await loadP1Store(sp);
  assert.deepEqual(Object.keys(store.sleeves), P1_SLEEVES);

  const dayList = Array.from({ length: 28 }, (_, i) =>
    new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10)
  );
  const rows = makeSyntheticRows(dayList);
  const ranking = computeP1Rankings(rows, dayList);
  const closePx = Object.fromEntries(rows.map((r) => [r.symbol, r.price]));
  const day0 = Date.UTC(2026, 11, 20);
  const sl = store.sleeves.P1_HYB_GATESPOT;
  const step = stepP1Daily(sl, ranking, { dayMs: day0, closePricesBySym: closePx, nowMs: day0 + 1000 });
  assert.equal(step.rotated, true);

  const tr = sl.tranches[step.trancheId];
  const longLeg = tr.legs.find((l) => l.side === 'LONG');
  const shortLeg = tr.legs.find((l) => l.side === 'SHORT');
  longLeg.lastFundRate = -0.01;
  longLeg.nextFundingTime = day0 + 3600_000;

  const live = {
    [longLeg.symbol]: { price: longLeg.entryPrice, fundingRate: -0.01, nextFundingTime: day0 + 7200_000 },
    [shortLeg.symbol]: { price: shortLeg.entryPrice * 1.65, fundingRate: 0, nextFundingTime: day0 + 7200_000 }
  };
  const m1 = markP1Live(sl, live, { nowMs: day0 + 4000_000 });
  assert.equal(m1.slHits, 1);
  assert.equal(shortLeg.stopped, true);
  assert.equal(sl.shortSlCount, 1);
  const fundAfter1 = sl.realizedFundingUsd;
  assert.ok(Math.abs(fundAfter1 - longLeg.notionalUsd * 0.01) < 0.01);

  // Calling again with identical nextFundingTime must NOT double-count funding
  markP1Live(sl, live, { nowMs: day0 + 4050_000 });
  assert.equal(sl.realizedFundingUsd, fundAfter1);

  // Venue-pinning regression (INITUSDT OKX entry vs Gate -16% dislocation): must use entry venue first!
  longLeg.stopped = false;
  longLeg.source = 'okx';
  longLeg.entryPrice = 0.2452;
  markP1Live(
    sl,
    { [longLeg.symbol]: { price: 0.2048, fundingRate: -0.004, nextFundingTime: day0 + 7200_000 } },
    {
      nowMs: day0 + 4060_000,
      liveByVenue: {
        [longLeg.symbol]: {
          gate: { price: 0.2048, fundingRate: -0.004, nextFundingTime: day0 + 7200_000 },
          okx: { price: 0.2445, fundingRate: -0.0005, nextFundingTime: day0 + 7200_000 }
        }
      }
    }
  );
  assert.equal(longLeg.livePrice, 0.2445, 'Expected OKX leg to stay pinned to OKX price despite Gate dislocation');
  assert.equal(longLeg.lastFundRate, -0.0005, 'Expected OKX leg to stay pinned to OKX funding rate');

  await saveP1Store(store, sp);
  const sc = await getWalletP1Scorecard(sp);
  assert.equal(sc.primarySleeve, 'P1_HYB_GATESPOT');
  assert.equal(sc.shortSlCount, 1);
  assert.ok(sc.longFundingUsd > 0);
  assert.equal(Object.keys(sc.sleeves).length, 19);
  assert.equal(sc.sleeves.P1_HYB_GATESPOT.closedLog[0].exitReason, 'SL+60%');
  assert.equal(sc.sleeves.P1_FAST_Q10_3T.tranchesTotal, 3);
  assert.equal(sc.sleeves.P1_CLV_BLEND.tranchesTotal, 7);
  assert.equal(sc.sleeves.P1_FAST_Q10_3T_CLV.tranchesTotal, 3);

  // Verify 3-tranche rotation divides capital by 3 and logs ROTATE_3D on second cycle
  const fastSl = store.sleeves.P1_FAST_Q10_3T;
  const rFast = computeP1Rankings(rows, dayList, { quantileFrac: 0.10, betaHedge: false });
  const fs1 = stepP1Daily(fastSl, rFast, { dayMs: day0, closePricesBySym: closePx, nowMs: day0 + 1000 });
  assert.equal(fs1.rotated, true);
  assert.ok(Math.abs(fastSl.totalFeesUsd - (10_000 / 3) * (P1_CONFIG.oneWayBps / 10_000)) < 0.05);
  const fs2 = stepP1Daily(fastSl, rFast, { dayMs: day0 + 3 * 86_400_000, closePricesBySym: closePx, nowMs: day0 + 3 * 86_400_000 + 1000 });
  assert.equal(fs2.rotated, true);
  assert.equal(fastSl.closedLog[0].exitReason, 'ROTATE_3D');

  // Verify CLV 85/15 RobZ blend shifts score when CLV strongly favors one coin
  const clvRows = rows.map((r) => {
    const dailyClvByDay = {};
    for (const dk of dayList) dailyClvByDay[dk] = r.symbol === 'ALT15USDT' ? 0.95 : r.symbol === 'ALT5USDT' ? -0.95 : 0;
    return { ...r, dailyClvByDay };
  });
  const rNoClv = computeP1Rankings(clvRows, dayList, { clvWeight: 0, betaHedge: false });
  const rClv = computeP1Rankings(clvRows, dayList, { clvWeight: 0.15, betaHedge: false });
  const s15a = [...rNoClv.longs, ...rNoClv.shorts].find((x) => x.symbol === 'ALT15USDT')?.score;
  const s15b = [...rClv.longs, ...rClv.shorts].find((x) => x.symbol === 'ALT15USDT')?.score;
  if (s15a != null && s15b != null) assert.ok(s15b > s15a);
});

test('computeBetaVsBtc recovers linear beta, EWM10 prioritizes recent flow, buffer hysteresis keeps q25 legs, and BTC hedge reduces |netBeta| <= 1.0x', () => {
  // Exact 2.0x beta series
  const btc = [100];
  const alt2x = [10];
  for (let i = 1; i <= 30; i++) {
    const r = (i % 2 === 0 ? 0.02 : -0.015) + (i % 3 === 0 ? 0.005 : -0.002);
    btc.push(btc.at(-1) * (1 + r));
    alt2x.push(alt2x.at(-1) * (1 + 2.0 * r));
  }
  const b = computeBetaVsBtc(alt2x, btc);
  assert.ok(Math.abs(b - 2.0) < 0.05, `Expected beta ~2.0, got ${b}`);
  assert.equal(computeBetaVsBtc([10, 11], [100, 101]), 1.0);

  // Buffer hysteresis: ALT16 has rank 0.79 (outside q15=top 3, inside q25=top 5)
  const dayList = Array.from({ length: 28 }, (_, i) =>
    new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10)
  );
  const rows = makeSyntheticRows(dayList);
  const rNoBuf = computeP1Rankings(rows, dayList, { btcCloses: btc, betaHedge: false });
  assert.equal(rNoBuf.longs.some((x) => x.symbol === 'ALT16USDT'), false);

  const rWithBuf = computeP1Rankings(rows, dayList, {
    btcCloses: btc,
    betaHedge: false,
    prevLongSyms: ['ALT16USDT']
  });
  assert.equal(rWithBuf.longs.some((x) => x.symbol === 'ALT16USDT'), true);

  // BTC beta-hedge: give top long coin high beta so netBetaBefore > 0.05 -> hedge SHORT BTCUSDT <= 1.0x gross
  const skewedRows = rows.map((r) => (r.symbol === 'ALT20USDT' ? { ...r, closes: alt2x } : r));
  const rHedged = computeP1Rankings(skewedRows, dayList, { btcCloses: btc, btcPrice: btc.at(-1), betaHedge: true });
  assert.ok(rHedged.btcHedge != null, 'Expected BTC hedge leg when |netBetaBefore| > 0.01');
  assert.ok(Math.abs(rHedged.netBetaAfter) < Math.abs(rHedged.netBetaBefore));
  const totalGross = [...rHedged.longs, ...rHedged.shorts, rHedged.btcHedge].reduce((s, x) => s + Math.abs(x.sideWeight), 0);
  assert.ok(totalGross <= rHedged.btcVolScale + 1e-6, `Expected gross <= ${rHedged.btcVolScale}, got ${totalGross}`);

  // EWM(hl=10d) reacts faster to recent reversal than equal-weight over 28d
  const revRows = makeSyntheticRows(dayList);
  const flipCoin = revRows.find((r) => r.symbol === 'ALT10USDT');
  for (let i = 0; i < dayList.length; i++) {
    flipCoin.dailyCvdByDay[dayList[i]] = i >= 18 ? 1.5 : -0.9; // flipped bullish last 10 days
  }
  const rEwm = computeP1Rankings(revRows, dayList, { btcCloses: btc, betaHedge: false, ewmMode: 'single', ewmHalfLifeDays: 10, rev3dWeight: 0 });
  const rFlat = computeP1Rankings(revRows, dayList, { btcCloses: btc, betaHedge: false, ewmMode: 'single', ewmHalfLifeDays: 1000, rev3dWeight: 0 });
  assert.ok(rEwm.rankBySym.ALT10USDT > rFlat.rankBySym.ALT10USDT, 'Expected EWM10 to weight recent flip higher than flat average');

  // Multi-EWM (3/7/21d) blends fast/medium/slow scales strictly between hl=3 and hl=21
  const rFast = computeP1Rankings(revRows, dayList, { btcCloses: btc, betaHedge: false, ewmMode: 'single', ewmHalfLifeDays: 3, rev3dWeight: 0 });
  const rSlow = computeP1Rankings(revRows, dayList, { btcCloses: btc, betaHedge: false, ewmMode: 'single', ewmHalfLifeDays: 21, rev3dWeight: 0 });
  const rMulti = computeP1Rankings(revRows, dayList, { btcCloses: btc, betaHedge: false, ewmMode: 'multi', rev3dWeight: 0 });
  assert.ok(rMulti.rankBySym.ALT10USDT < rFast.rankBySym.ALT10USDT && rMulti.rankBySym.ALT10USDT > rSlow.rankBySym.ALT10USDT,
    `Expected Multi-EWM (${rMulti.rankBySym.ALT10USDT}) strictly between hl=21 (${rSlow.rankBySym.ALT10USDT}) and hl=3 (${rFast.rankBySym.ALT10USDT})`);

  // adv^0.25 tilts weight toward deeper-liquidity coins (ALT20 $200M vs ALT19 $25M)
  const advRows = rows.map((r) => (r.symbol === 'ALT20USDT' ? { ...r, qv7Avg: 200_000_000 } : r));
  const rAdv0 = computeP1Rankings(advRows, dayList, { btcCloses: btc, betaHedge: false, advPow: 0, rev3dWeight: 0 });
  const rAdv25 = computeP1Rankings(advRows, dayList, { btcCloses: btc, betaHedge: false, advPow: 0.25, rev3dWeight: 0 });
  const w20a = rAdv0.longs.find((x) => x.symbol === 'ALT20USDT')?.sideWeight || 0;
  const w20b = rAdv25.longs.find((x) => x.symbol === 'ALT20USDT')?.sideWeight || 0;
  assert.ok(w20b > w20a, `Expected adv^0.25 to increase ALT20 weight (${w20a} -> ${w20b})`);

  // REV_3D(0.15) boosts a coin pulling back over 3 days relative to one that spiked
  const revTimingRows = rows.map((r) => {
    if (r.symbol === 'ALT17USDT') return { ...r, closes: [...r.closes.slice(0, -4), 10, 9.5, 9.0, 8.2] }; // -18% pullback
    if (r.symbol === 'ALT18USDT') return { ...r, closes: [...r.closes.slice(0, -4), 10, 10.8, 11.6, 12.5] }; // +25% chase
    return r;
  });
  const rRev = computeP1Rankings(revTimingRows, dayList, { btcCloses: btc, betaHedge: false, signalMode: 'rank', rev3dWeight: 0.25 });
  assert.ok(rRev.longs.some((x) => x.symbol === 'ALT17USDT'), 'Expected REV_3D pullback coin ALT17 to enter top longs');

  // MAD Robust-Z (±4.0) caps wild outliers AND separates extreme institutional flow from mild flow
  const robzRows = makeSyntheticRows(dayList).map((r) => {
    const out = { ...r, dailyCvdByDay: { ...r.dailyCvdByDay } };
    if (r.symbol === 'ALT5USDT') for (const dk of dayList) out.dailyCvdByDay[dk] = 100; // insane glitch spike
    if (r.symbol === 'ALT12USDT') for (const dk of dayList) out.dailyCvdByDay[dk] = 0.90; // real extreme flow (> ALT19 0.85)
    return out;
  });
  const rRobZ = computeP1Rankings(robzRows, dayList, { btcCloses: btc, betaHedge: false, signalMode: 'robz', robzCap: 4.0, convictionPow: 0.5, rev3dWeight: 0 });
  const glitchLong = rRobZ.longs.find((x) => x.symbol === 'ALT5USDT');
  assert.ok(glitchLong && glitchLong.score <= 4.0 + 1e-6, `Expected RobZ glitch score capped <= 4.0, got ${glitchLong?.score}`);
  assert.ok(rRobZ.longs.some((x) => x.symbol === 'ALT12USDT'), 'Expected extreme-flow ALT12 to enter top longs under RobZ');
  // sqrt(|robz|) tilts weight up toward capped extreme ALT5 vs equal-conviction (p=0)
  const rRobZEq = computeP1Rankings(robzRows, dayList, { btcCloses: btc, betaHedge: false, signalMode: 'robz', robzCap: 4.0, convictionPow: 0, rev3dWeight: 0 });
  const wSqrt = rRobZ.longs.find((x) => x.symbol === 'ALT5USDT')?.sideWeight || 0;
  const wEq = rRobZEq.longs.find((x) => x.symbol === 'ALT5USDT')?.sideWeight || 0;
  assert.ok(wSqrt > wEq, `Expected sqrt(|robz|) weight (${wSqrt}) > eqWt (${wEq}) for extreme ALT5`);
});

test('V2G rules apply rvFloorPct=3.0, shortSlPct=100, longCloseSlPct=50, and minDeltaW dust-skip', () => {
  assert.equal(computeRv20Pct(Array.from({ length: 25 }, () => 100), 3.0), 3.0);
  const dayList = Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10));
  const btc = Array.from({ length: 25 }, (_, i) => 50_000 + i * 20);
  const rows = Array.from({ length: 20 }, (_, k) => {
    const cvd = {};
    for (const dk of dayList) cvd[dk] = (k - 10) / 10;
    return { symbol: `V${k + 1}USDT`, price: 10, closes: Array.from({ length: 25 }, () => 10), highs: Array.from({ length: 25 }, () => 12), qv7Avg: 15_000_000, dailyCvdByDay: cvd, source: 'gate' };
  });
  const rank = computeP1Rankings(rows, dayList, { btcCloses: btc, betaHedge: false, rvFloorPct: 3.0 });
  assert.ok(rank.longs.every((x) => x.rv20Pct >= 3.0));

  const sl = {
    id: 'P1_CLV_7T_V2', equity: 10_000, startBalance: 10_000, realizedPriceUsd: 0, realizedFundingUsd: 0,
    longFundingUsd: 0, shortFundingUsd: 0, totalFeesUsd: 0, rebalanceCount: 0, shortSlCount: 0, longSlCount: 0,
    chopExitCount: 0, lastCloseDayMs: 0, lastBtcVolScale: 1, closedLog: [], dailyLog: [],
    tranches: Array.from({ length: 7 }, (_, id) => ({ id, active: false, openedDayMs: 0, legs: [] }))
  };
  const d0 = Date.UTC(2026, 11, 20);
  stepP1Daily(sl, rank, { dayMs: d0, closePricesBySym: {}, nowMs: d0 });
  const tr0 = sl.tranches[Math.floor(d0 / 86_400_000) % 7];
  const shortLeg = tr0.legs.find((l) => l.side === 'SHORT');
  const longLeg = tr0.legs.find((l) => l.side === 'LONG');
  assert.ok(Math.abs(shortLeg.stopPrice / shortLeg.entryPrice - 2.0) < 0.01, `Expected SL+100%, got ${shortLeg.stopPrice / shortLeg.entryPrice}`);

  // Next day: LONG leg closes at -55% (<= -50%c) -> SL-50%C must trigger on stepP1Daily!
  const d1 = d0 + 86_400_000;
  stepP1Daily(sl, rank, { dayMs: d1, closePricesBySym: { [longLeg.symbol]: longLeg.entryPrice * 0.45 }, nowMs: d1 });
  assert.equal(sl.longSlCount, 1);
  assert.ok(sl.closedLog.some((c) => c.symbol === longLeg.symbol && c.exitReason === 'SL-50%C'));
});

test('aggregateFundingDailySums sums completed UTC days and ignores future/invalid rows', () => {
  const d0 = Date.UTC(2026, 11, 20);
  const d1 = d0 + 86_400_000;
  const sums = aggregateFundingDailySums([
    { tsMs: d0, rate: 0.0001 },
    { tsMs: d0 + 8 * 3600_000, rate: 0.0002 },
    { tsMs: d0 + 16 * 3600_000, rate: 0.0003 },
    { tsMs: d0 + 1000, rate: NaN },
    { tsMs: d1, rate: 0.99 } // strictly excluded when maxDayMs = d0
  ], { maxDayMs: d0 });
  assert.deepEqual(Object.keys(sums), ['2026-12-20']);
  assert.ok(Math.abs(sums['2026-12-20'] - 0.0006) < 1e-9);
});

test('computeCarryAccelRanking ranks -(f_1d - f_45d), enforces <=1.0x gross, and disables CHOP_EXIT on P1_CARRY_1_45', () => {
  const dayList = Array.from({ length: 45 }, (_, i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10));
  const lastDk = dayList.at(-1);
  const btc = Array.from({ length: 25 }, (_, i) => 50_000 * (1 + (i % 2 === 0 ? 0.005 : -0.005)));
  const rows = Array.from({ length: 20 }, (_, i) => {
    const dailyFundByDay = {};
    for (const dk of dayList) dailyFundByDay[dk] = 0.0003; // baseline 3bp/d
    // Coin 1: funding plunged (-20bp delta -> LONG), Coin 20: funding spiked (+20bp delta -> SHORT)
    dailyFundByDay[lastDk] = 0.0003 + (i - 9.5) * 0.0002;
    return {
      symbol: `CRY${i + 1}USDT`,
      price: 10,
      closes: Array.from({ length: 25 }, () => 10),
      highs: Array.from({ length: 25 }, () => 11),
      qv7Avg: i === 0 ? 100_000_000 : 15_000_000,
      dailyFundByDay,
      source: 'gate'
    };
  });
  rows.push({
    symbol: 'USDCUSDT', price: 1, closes: Array(25).fill(1), highs: Array(25).fill(1), qv7Avg: 500_000_000,
    dailyFundByDay: Object.fromEntries(dayList.map((d) => [d, -0.01])), source: 'gate'
  });

  const rk = computeCarryAccelRanking(rows, dayList, { btcCloses: btc });
  assert.equal(rk.ready, true);
  assert.equal(rk.poolSize, 20);
  assert.equal(rk.btcHedge, null);
  assert.deepEqual(rk.rankBySym, {});
  assert.equal(rk.longs[0].symbol, 'CRY1USDT', 'Funding drop must rank #1 LONG');
  assert.equal(rk.shorts[0].symbol, 'CRY20USDT', 'Funding spike must rank #1 SHORT');
  const gross = [...rk.longs, ...rk.shorts].reduce((s, x) => s + Math.abs(x.sideWeight), 0);
  assert.ok(Math.abs(gross - 1.0) < 1e-6, `Expected gross 1.0, got ${gross}`);

  // Confirm disableChopExit skips CHOP_EXIT even when rankBySym says decayed, while SL-50%C still fires
  const sl = {
    id: 'P1_CARRY_1_45', equity: 10_000, startBalance: 10_000, realizedPriceUsd: 0, realizedFundingUsd: 0,
    longFundingUsd: 0, shortFundingUsd: 0, totalFeesUsd: 0, rebalanceCount: 0, shortSlCount: 0, longSlCount: 0,
    chopExitCount: 0, lastCloseDayMs: 0, lastBtcVolScale: 1, closedLog: [], dailyLog: [],
    tranches: Array.from({ length: 7 }, (_, id) => ({ id, active: false, openedDayMs: 0, legs: [] }))
  };
  const d0 = Date.UTC(2026, 11, 20);
  stepP1Daily(sl, rk, { dayMs: d0, closePricesBySym: {}, nowMs: d0 });
  const tr0 = sl.tranches[Math.floor(d0 / 86_400_000) % 7];
  const lLeg = tr0.legs.find((l) => l.side === 'LONG');
  const fakeDecayed = { ...rk, rankBySym: { [lLeg.symbol]: 0.05 } };
  const s1 = stepP1Daily(sl, fakeDecayed, { dayMs: d0 + 86_400_000, closePricesBySym: { [lLeg.symbol]: lLeg.entryPrice * 0.90 }, nowMs: d0 + 86_400_000 });
  assert.equal(s1.chopExits, 0, 'P1_CARRY_1_45 must skip CHOP_EXIT');
  assert.equal(lLeg.stopped, false);
  stepP1Daily(sl, fakeDecayed, { dayMs: d0 + 2 * 86_400_000, closePricesBySym: { [lLeg.symbol]: lLeg.entryPrice * 0.45 }, nowMs: d0 + 2 * 86_400_000 });
  assert.ok(sl.longSlCount >= 1 && lLeg.stopped, 'P1_CARRY_1_45 must still trigger SL-50%C');
  assert.ok(sl.closedLog.some((c) => c.symbol === lLeg.symbol && c.exitReason === 'SL-50%C'));
});

test('aggregateFundingDailySums deduplicates overlapping pagination timestamps cleanly', () => {
  const t1 = Date.UTC(2026, 11, 20, 0, 0, 0);
  const t2 = Date.UTC(2026, 11, 20, 8, 0, 0);
  const sums = aggregateFundingDailySums([
    { tsMs: t1, rate: 0.001 },
    { tsMs: t1 + 1000, rate: 0.001 }, // duplicate pagination overlap (same 1m bucket!)
    { tsMs: t2, rate: 0.002 }
  ], { maxDayMs: Date.UTC(2026, 11, 20) });
  assert.equal(Number(sums['2026-12-20'].toFixed(6)), 0.003);
});

test('computeP1Rankings shortRet7Cap enforces waterfall deferral in cash and replace modes', () => {
  const dayList = Array.from({ length: 28 }, (_, i) =>
    new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10)
  );
  const rows = makeSyntheticRows(dayList).map((r) => {
    if (r.symbol === 'ALT2USDT') {
      // ALT2USDT is the #1 eligible short (ALT1 is peak-hugging). Give it a -45% 7d waterfall crash!
      const closes = Array(25).fill(10);
      closes[closes.length - 1] = 5.5;
      return { ...r, price: 5.5, closes, highs: Array(25).fill(15) };
    }
    return r;
  });
  const calmBtc = Array.from({ length: 25 }, (_, i) => 100 * (1 + (i % 2 === 0 ? 0.005 : -0.005)));

  // Default (null): V2G keeps ALT2USDT short with full 0.5 short gross
  const rBase = computeP1Rankings(rows, dayList, { btcCloses: calmBtc, betaHedge: false });
  assert.equal(rBase.shorts.some((x) => x.symbol === 'ALT2USDT'), true);
  assert.deepEqual(rBase.deferredWaterfallShorts, []);

  // CASH mode (V3): drops ALT2USDT without replacing, parking its weight in cash (short gross < 0.5)
  const rCash = computeP1Rankings(rows, dayList, { btcCloses: calmBtc, betaHedge: false, shortRet7Cap: -0.35, shortDeferMode: 'cash' });
  assert.equal(rCash.shorts.some((x) => x.symbol === 'ALT2USDT'), false);
  assert.deepEqual(rCash.deferredWaterfallShorts, ['ALT2USDT']);
  const shortGrossCash = rCash.shorts.reduce((s, x) => s + Math.abs(x.sideWeight), 0);
  assert.ok(shortGrossCash < 0.49 && shortGrossCash > 0.1, `Expected cash-parked short gross < 0.5, got ${shortGrossCash}`);
  assert.equal(rCash.shorts.length, rBase.shorts.length - 1);

  // REPLACE mode: skips ALT2USDT and pulls next eligible short to preserve full 0.5 short gross
  const rRep = computeP1Rankings(rows, dayList, { btcCloses: calmBtc, betaHedge: false, shortRet7Cap: -0.35, shortDeferMode: 'replace' });
  assert.equal(rRep.shorts.some((x) => x.symbol === 'ALT2USDT'), false);
  assert.deepEqual(rRep.deferredWaterfallShorts, ['ALT2USDT']);
  const shortGrossRep = rRep.shorts.reduce((s, x) => s + Math.abs(x.sideWeight), 0);
  assert.ok(Math.abs(shortGrossRep - 0.5) < 1e-6, `Expected replaced short gross 0.5, got ${shortGrossRep}`);
  assert.equal(rRep.shorts.length, rBase.shorts.length);
});

test('V4 markP1Live triggers resting shortTpPct=-35% limit once and CARRY_2_60_V2 honors buf+S7+60d', () => {
  const dayList = Array.from({ length: 60 }, (_, i) =>
    new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10)
  );
  // 1) V4 resting SHORT_TP (-35% from entry, fills at exact tpPrice, marks stopped, logs TP-35%)
  const rows = makeSyntheticRows(dayList.slice(-28));
  const rk = computeP1Rankings(rows, dayList.slice(-28), { betaHedge: false, shortRet7Cap: -0.35, shortDeferMode: 'cash' });
  const sl = {
    id: 'P1_CLV_7T_V4', equity: 10_000, startBalance: 10_000, realizedPriceUsd: 0, realizedFundingUsd: 0,
    longFundingUsd: 0, shortFundingUsd: 0, totalFeesUsd: 0, rebalanceCount: 0, shortSlCount: 0, shortTpCount: 0,
    longSlCount: 0, chopExitCount: 0, lastCloseDayMs: 0, lastBtcVolScale: 1, closedLog: [], dailyLog: [],
    tranches: Array.from({ length: 7 }, (_, id) => ({ id, active: false, openedDayMs: 0, legs: [] }))
  };
  const d0 = Date.UTC(2026, 11, 20);
  stepP1Daily(sl, rk, { dayMs: d0, closePricesBySym: {}, nowMs: d0 });
  const tr = sl.tranches[Math.floor(d0 / 86_400_000) % 7];
  const sLeg = tr.legs.find((l) => l.side === 'SHORT');
  assert.ok(sLeg && sLeg.tpPrice > 0 && Math.abs(sLeg.tpPrice / sLeg.entryPrice - 0.65) < 0.005);
  const eqBefore = sl.equity;
  // Price plunges -42% (through -35% limit) -> fills at exact tpPrice (65% of entry, +35% profit minus 7bp fee)
  markP1Live(sl, { [sLeg.symbol]: { price: sLeg.entryPrice * 0.58 } }, { nowMs: d0 + 60_000 });
  assert.equal(sLeg.stopped, true);
  assert.equal(sl.shortTpCount, 1);
  assert.ok(sl.closedLog.some((c) => c.symbol === sLeg.symbol && c.exitReason === 'TP-35%'));
  const expectedNet = sLeg.notionalUsd * ((1 - sLeg.tpPrice / sLeg.entryPrice) - P1_CONFIG.oneWayBps / 10_000);
  assert.ok(Math.abs((sl.equity - eqBefore) - expectedNet) < 0.1, `Expected +${expectedNet.toFixed(2)}, got ${(sl.equity - eqBefore).toFixed(2)}`);

  // 2) CARRY_2_60_V2 honors shortWindow=2, longWindow=60, bufferQuantileFrac=0.25, and S7<-35% cash-park
  const cryRows = Array.from({ length: 20 }, (_, i) => {
    const sym = `CRY${i + 1}USDT`;
    const fm = {};
    for (let d = 0; d < 60; d++) fm[dayList[d]] = d >= 58 ? (i - 10) * 0.0005 : 0;
    const isWfShort = i === 19; // highest funding spike (#1 short) crashing -45%
    const closes = Array(25).fill(10);
    if (isWfShort) closes[closes.length - 1] = 5.5;
    return { symbol: sym, price: closes.at(-1), closes, highs: closes.map((c) => c * 1.2), qv7Avg: 20_000_000, dailyFundByDay: fm, source: 'gate' };
  });
  const rkC = computeCarryAccelRanking(cryRows, dayList, {
    shortWindow: 2, longWindow: 60, bufferQuantileFrac: 0.25, shortRet7Cap: -0.35, shortDeferMode: 'cash'
  });
  assert.equal(rkC.ready, true);
  assert.equal(rkC.shorts.some((x) => x.symbol === 'CRY20USDT'), false);
  assert.deepEqual(rkC.deferredWaterfallShorts, ['CRY20USDT']);
  const cShortGross = rkC.shorts.reduce((s, x) => s + Math.abs(x.sideWeight), 0);
  assert.ok(cShortGross < 0.49, `Expected cash-parked carry short gross < 0.5, got ${cShortGross}`);
});

test('V5 dimensionless shortRet7ZCap=-1.5σ and shortTpRvMult=6 clamp [15%, 55%] cleanly', () => {
  const dayList = Array.from({ length: 28 }, (_, i) =>
    new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10)
  );
  // ALT2USDT: calm coin (rv ~3% floor -> 7d sigma ~7.9%). A -18% 7d drop is -2.27σ -> MUST defer under z<-1.5σ!
  // ALT3USDT: flat calm coin (rv ~3% floor -> 6×3% = 18% TP!)
  const rows = makeSyntheticRows(dayList).map((r) => {
    if (r.symbol === 'ALT2USDT') {
      const closes = Array(25).fill(10);
      closes[closes.length - 1] = 8.2; // -18% in 7d (~-1.9σ)
      return { ...r, price: 8.2, closes, highs: Array(25).fill(15) };
    }
    if (r.symbol === 'ALT3USDT') {
      return { ...r, price: 10, closes: Array(25).fill(10), highs: Array(25).fill(15) };
    }
    return r;
  });
  const rk = computeP1Rankings(rows, dayList, { betaHedge: false, rvFloorPct: 3.0, shortRet7ZCap: -1.5, shortDeferMode: 'cash' });
  assert.equal(rk.shorts.some((x) => x.symbol === 'ALT2USDT'), false, 'Low-vol -18% drop must defer under -1.5σ');
  assert.deepEqual(rk.deferredWaterfallShorts, ['ALT2USDT']);
  const sl = {
    id: 'P1_CLV_7T_V5', equity: 10_000, startBalance: 10_000, realizedPriceUsd: 0, realizedFundingUsd: 0,
    longFundingUsd: 0, shortFundingUsd: 0, totalFeesUsd: 0, rebalanceCount: 0, shortSlCount: 0, shortTpCount: 0,
    longSlCount: 0, chopExitCount: 0, lastCloseDayMs: 0, lastBtcVolScale: 1, closedLog: [], dailyLog: [],
    tranches: Array.from({ length: 7 }, (_, id) => ({ id, active: false, openedDayMs: 0, legs: [] }))
  };
  const d0 = Date.UTC(2026, 11, 20);
  stepP1Daily(sl, rk, { dayMs: d0, closePricesBySym: {}, nowMs: d0 });
  const tr = sl.tranches[Math.floor(d0 / 86_400_000) % 7];
  const leg3 = tr.legs.find((l) => l.symbol === 'ALT3USDT' && l.side === 'SHORT');
  assert.ok(leg3 && leg3.tpPct === 18, `Expected rv3%*6=18% TP for calm ALT3USDT, got ${leg3?.tpPct}`);
  // Lower clamp check (rvFloorPct=1.5% -> 6*1.5=9% clamped to 15%)
  const rkLow = computeP1Rankings(rows, dayList, { betaHedge: false, rvFloorPct: 1.5, shortRet7ZCap: -1.5, shortDeferMode: 'cash' });
  const slLow = { ...sl, equity: 10_000, lastCloseDayMs: 0, tranches: Array.from({ length: 7 }, (_, id) => ({ id, active: false, openedDayMs: 0, legs: [] })), closedLog: [] };
  stepP1Daily(slLow, rkLow, { dayMs: d0, closePricesBySym: {}, nowMs: d0 });
  const legLow = slLow.tranches[Math.floor(d0 / 86_400_000) % 7].legs.find((l) => l.symbol === 'ALT3USDT' && l.side === 'SHORT');
  assert.equal(legLow?.tpPct, 15, 'TP must clamp at 15% floor');
  markP1Live(sl, { ALT3USDT: { price: leg3.entryPrice * 0.80 } }, { nowMs: d0 + 60_000 });
  assert.equal(leg3.stopped, true);
  assert.equal(sl.shortTpCount, 1);
  assert.ok(sl.closedLog.some((c) => c.symbol === 'ALT3USDT' && c.exitReason === 'TP-18%'));

  // Cross-venue dislocation guard: missing gate quote falling back to mismatched mexc quote (-45%) must NOT fire TP/SL
  const leg2 = sl.tranches[Math.floor(d0 / 86_400_000) % 7].legs.find((l) => l.symbol !== 'ALT3USDT' && l.side === 'SHORT');
  if (leg2) {
    const prevPx = leg2.livePrice;
    const prevTp = sl.shortTpCount;
    markP1Live(sl, { [leg2.symbol]: { price: prevPx * 0.50, source: 'mexc' } }, { nowMs: d0 + 120_000, liveByVenue: {} });
    assert.equal(leg2.stopped, false, 'Mismatched cross-venue fallback must never fire TP');
    assert.equal(leg2.livePrice, prevPx, 'Mismatched cross-venue fallback must not poison livePrice');
    assert.equal(sl.shortTpCount, prevTp);
  }
});

test('applyP1WickCandles enforces SL-first, catches missed TP wicks, skips cross-venue/pre-entry bars, and deduplicates via lastWickCheckMs', () => {
  const t0 = Date.UTC(2026, 11, 28, 0, 0, 0);
  const makeSleeve = (legs) => ({
    id: 'P1_CLV_7T_V5',
    equity: 10_000,
    startBalance: 10_000,
    realizedPriceUsd: 0,
    realizedFundingUsd: 0,
    totalFeesUsd: 0,
    shortSlCount: 0,
    shortTpCount: 0,
    closedLog: [],
    tranches: [{ id: 0, active: true, openedDayMs: t0, legs }]
  });

  // 1) Same-bar BOTH SL and TP hit -> SL-first, gap-aware at max(stopPrice, open)
  const bothLeg = {
    symbol: 'BOTHUDST'.replace('UDST', 'USDT'), side: 'SHORT', source: 'gate',
    entryPrice: 100, livePrice: 100, stopPrice: 200, tpPrice: 70, tpPct: 30,
    notionalUsd: 1000, openedAt: new Date(t0).toISOString(), stopped: false, fundEarnedUsd: 0
  };
  const sBoth = makeSleeve([bothLeg]);
  const resBoth = applyP1WickCandles(sBoth, {
    'gate:BOTHUSDT': [
      { ts: t0 - 60_000, o: 100, h: 250, l: 50, c: 100 }, // pre-entry -> MUST ignore
      { ts: t0 + 60_000, o: 210, h: 220, l: 60, c: 95 },  // gap open above SL + hits TP -> SL at 210!
      { ts: t0 + 180_000, o: 100, h: 105, l: 60, c: 90 }
    ]
  }, { nowMs: t0 + 240_000 });
  assert.equal(resBoth.slHits, 1);
  assert.equal(resBoth.tpHits, 0);
  assert.equal(bothLeg.stopped, true);
  assert.equal(sBoth.closedLog[0].fillMode, '1m_wick');
  assert.equal(sBoth.closedLog[0].exitPrice, 210);
  assert.ok(sBoth.closedLog[0].pricePnlUsd <= -1000); // capped at -notionalUsd minus fee

  // 2) Missed-wick TP catch (closes back above tpPrice, only wick low touches tpPrice)
  const tpLeg = {
    symbol: 'WICKUSDT', side: 'SHORT', source: 'gate',
    entryPrice: 100, livePrice: 98, stopPrice: 200, tpPrice: 75, tpPct: 25,
    notionalUsd: 1000, openedAt: new Date(t0).toISOString(), stopped: false, fundEarnedUsd: 0
  };
  const sTp = makeSleeve([tpLeg]);
  // Cross-venue candle under okx must be skipped completely
  const rCross = applyP1WickCandles(sTp, {
    'okx:WICKUSDT': [{ ts: t0 + 60_000, o: 90, h: 95, l: 50, c: 90 }]
  }, { nowMs: t0 + 180_000 });
  assert.equal(rCross.tpHits, 0);
  assert.equal(tpLeg.stopped, false);
  // Open (still forming) bar at nowMs - 30s must be ignored when includeOpenBar=false
  const rOpen = applyP1WickCandles(sTp, {
    'gate:WICKUSDT': [{ ts: t0 + 150_000, o: 90, h: 92, l: 70, c: 90 }]
  }, { nowMs: t0 + 180_000 });
  assert.equal(rOpen.tpHits, 0);
  assert.equal(tpLeg.stopped, false);
  // Closed same-venue wick fills at exact limit tpPrice=75 with 7bp exit fee ($0.70)
  const rTp = applyP1WickCandles(sTp, {
    'gate:WICKUSDT': [{ ts: t0 + 60_000, o: 90, h: 92, l: 74.5, c: 91 }]
  }, { nowMs: t0 + 180_000 });
  assert.equal(rTp.tpHits, 1);
  assert.equal(tpLeg.stopped, true);
  assert.equal(sTp.shortTpCount, 1);
  assert.equal(sTp.closedLog[0].exitPrice, 75);
  assert.equal(sTp.closedLog[0].exitReason, 'TP-25%');
  assert.equal(sTp.closedLog[0].fillMode, '1m_wick');
  assert.equal(sTp.closedLog[0].pricePnlUsd, 249.3); // $250 - $0.70 (7bp)
  // Re-running with same candle deduplicates cleanly
  const rDup = applyP1WickCandles(sTp, {
    'gate:WICKUSDT': [{ ts: t0 + 60_000, o: 90, h: 92, l: 74.5, c: 91 }]
  }, { nowMs: t0 + 240_000 });
  assert.equal(rDup.tpHits, 0);
  assert.equal(sTp.shortTpCount, 1);
});

test('parseOkxDailyCandles filters unconfirmed bars, sorts chronologically, and computes CLV', () => {
  const d0 = Date.UTC(2026, 11, 25);
  const d1 = d0 + 86_400_000;
  const d2 = d1 + 86_400_000;
  // OKX returns newest-first; d2 has confirm='0' (still forming) and must be excluded
  const raw = [
    [String(d2), '105', '110', '104', '109', '100', '10', '1000', '0'],
    [String(d1), '100', '110', '90', '110', '100', '10', '1000', '1'],
    [String(d0), '100', '102', '98', '98', '100', '10', '1000', '1']
  ];
  const out = parseOkxDailyCandles(raw, d1 + 86_400_000 - 1);
  assert.deepEqual(out.closes, [98, 110]);
  assert.deepEqual(out.highs, [102, 110]);
  assert.equal(out.clvByDay['2026-12-25'], -1);
  assert.equal(out.clvByDay['2026-12-26'], 1);
  assert.equal(out.clvByDay['2026-12-27'], undefined);
});

test('fetchBtcDailyClosesWithFailover falls over Gate -> OKX (1Dutc) -> Binance Spot Vision', async () => {
  const dBase = Date.UTC(2026, 11, 1);
  const okxRows = Array.from({ length: 20 }, (_, i) => {
    const ts = dBase + (19 - i) * 86_400_000;
    return [String(ts), '50000', '51000', '49000', String(50000 + (19 - i) * 100), '1', '1', '1', '1'];
  });
  const spotRows = Array.from({ length: 20 }, (_, i) => {
    const ts = dBase + i * 86_400_000;
    return [ts, '50000', '51000', '49000', String(50000 + i * 50), '1', ts + 86_399_999];
  });
  const maxDayMs = dBase + 20 * 86_400_000;

  // Gate down -> OKX succeeds
  const rOkx = await fetchBtcDailyClosesWithFailover({
    maxDayMs,
    fetchJson: async (url) => (url.includes('okx') ? { data: okxRows } : null)
  });
  assert.equal(rOkx.source, 'okx');
  assert.equal(rOkx.closes.length, 20);
  assert.equal(rOkx.closes[0], 50000);
  assert.equal(rOkx.closes[19], 51900);

  // Gate + OKX down -> Binance Spot Vision succeeds
  const rSpot = await fetchBtcDailyClosesWithFailover({
    maxDayMs,
    fetchJson: async (url) => (url.includes('binance.vision') ? spotRows : null)
  });
  assert.equal(rSpot.source, 'binance_spot');
  assert.equal(rSpot.closes.length, 20);
  assert.equal(rSpot.closes[19], 50950);

  // All down -> graceful empty fallback
  const rNone = await fetchBtcDailyClosesWithFailover({
    maxDayMs,
    fetchJson: async () => null
  });
  assert.equal(rNone.source, 'none');
  assert.equal(rNone.closes.length, 0);
});
