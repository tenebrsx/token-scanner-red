import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import {
  CASCADE_CONFIG,
  stepCascadeStore,
  loadCascadeStore,
  recordShadowWalletCascadeScan,
  getWalletCascadeScorecard
} from '../src/backtest/shadowWalletCascade.js';

function makeUniverse(count = 50, flushedCount = 0, basePrice = 100) {
  return Array.from({ length: count }, (_, i) => ({
    symbol: `COIN${i}USDT`,
    price: i < flushedCount ? basePrice * 0.8 : basePrice,
    ret24Pct: i < flushedCount ? -20 : 1.0,
    quoteVolume24h: 5_000_000,
    fundingRate: i < flushedCount ? -0.001 : 0.0001,
    nextFundingTimeMs: 1_000_000,
    flatBars: 0
  }));
}

async function tmpStorePath(name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cascade-test-'));
  return path.join(dir, `${name}.json`);
}

test('Wallet C1 ignores isolated solo bleeders (< 15% breadth flush)', async () => {
  const sp = await tmpStorePath('solo');
  const store = await loadCascadeStore(sp);
  const rows = makeUniverse(50, 5); // 10% flushed -> STRESS_WATCH, NOT trigger!
  stepCascadeStore(store, { source: 'binance', universeRows: rows, snapshots: [], nowMs: 1_700_000_000_000 });
  assert.equal(store.episodeCount, 0);
  assert.equal(store.lastBreadth.flushBreadthPct, 10);
  assert.equal(store.lastBreadth.regime, 'STRESS_WATCH');
  assert.equal(store.books.C1.activeEpisode, null);
  assert.equal(store.books.C0.activeEpisode, null);
  assert.equal(store.books.C2.activeEpisode, null);
});

test('Wallet C1 triggers on >= 15% systemic flush, enforces 0.5x/1x caps, splits 50/50, tracks MAE & funding, exits at 48h', async () => {
  const sp = await tmpStorePath('cascade-full');
  const t0 = 1_700_000_000_000;
  const rows0 = makeUniverse(50, 10, 100); // 20% flushed (10 coins at $80) -> TRIGGER!
  await recordShadowWalletCascadeScan('binance', rows0, [], { storePath: sp, nowMs: t0 });

  let sc = await getWalletCascadeScorecard(sp);
  assert.equal(sc.episodeCount, 1);
  assert.equal(sc.lastBreadth.regime, 'SYSTEMIC_CASCADE');
  // C1 = 0.5x cap -> 10 coins * $250 (2.5%/coin) = $2,500 deployed (25% of $10k)
  assert.equal(sc.books.C1.activeEpisode.allocatedUsd, 2500);
  // C0 = 1.0x cap -> 10 coins * $500 (5%/coin) = $5,000 deployed (50% of $10k)
  assert.equal(sc.books.C0.activeEpisode.allocatedUsd, 5000);
  // C2 = pending 1stGreen (0 open yet, 10 pending)
  assert.equal(sc.books.C2.openLegs, 0);
  assert.equal(sc.books.C2.pendingLegs, 10);

  // Advance 2h: price dips -10% to $72 (records MAE=10%) & funding settles (-0.10% -> LONG receives +0.10%)
  const rowsDip = makeUniverse(50, 10, 100).map((r, i) =>
    i < 10 ? { ...r, price: 72, nextFundingTimeMs: 1_000_000 + 8 * 3_600_000 } : r
  );
  await recordShadowWalletCascadeScan('binance', rowsDip, [], { storePath: sp, nowMs: t0 + 2 * 3_600_000 });

  // Advance 4h: 1st green 1h close on COIN0..COIN9 at $84 -> triggers GREEN tranche in C1 & C2!
  const snapsGreen = Array.from({ length: 10 }, (_, i) => ({
    symbol: `COIN${i}USDT`,
    price: 84,
    fundingRate: -0.001,
    nextFundingTimeMs: 1_000_000 + 8 * 3_600_000,
    candles: [0, 1, 2, 3].map((k) => ({
      time: (Math.floor((t0 + 4 * 3_600_000) / 3_600_000) * 3_600_000) + k * 900_000,
      open: 80 + k,
      high: 85,
      low: 79,
      close: 81 + k
    }))
  }));
  const rowsGreen = makeUniverse(50, 10, 100).map((r, i) =>
    i < 10 ? { ...r, price: 84, nextFundingTimeMs: 1_000_000 + 8 * 3_600_000 } : r
  );
  await recordShadowWalletCascadeScan('binance', rowsGreen, snapsGreen, { storePath: sp, nowMs: t0 + 4 * 3_600_000 });

  sc = await getWalletCascadeScorecard(sp);
  assert.equal(sc.books.C2.openLegs, 10);
  assert.equal(sc.books.C2.pendingLegs, 0);

  // Cooldown prevents double-triggering at +24h even if still flushed
  await recordShadowWalletCascadeScan('binance', rowsGreen, snapsGreen, { storePath: sp, nowMs: t0 + 24 * 3_600_000 });
  sc = await getWalletCascadeScorecard(sp);
  assert.equal(sc.episodeCount, 1);

  // Exit at 48h: price rebounds to $92 (+15% on PURE @ $80, +9.52% on GREEN @ $84)
  const rowsExit = makeUniverse(50, 0, 100).map((r, i) =>
    i < 10 ? { ...r, price: 92, ret24Pct: 12, nextFundingTimeMs: 1_000_000 + 8 * 3_600_000 } : r
  );
  await recordShadowWalletCascadeScan('binance', rowsExit, [], { storePath: sp, nowMs: t0 + CASCADE_CONFIG.holdMs });

  sc = await getWalletCascadeScorecard(sp);
  assert.equal(sc.books.C0.activeEpisode, null);
  assert.equal(sc.books.C0.episodeCount, 1);
  assert.equal(sc.books.C1.episodeCount, 1);
  assert.equal(sc.books.C2.episodeCount, 1);
  assert.ok(sc.books.C0.equity > 10_700, `Expected C0 > $10,700, got ${sc.books.C0.equity}`);
  assert.ok(sc.books.C1.equity > 10_280 && sc.books.C1.equity < sc.books.C0.equity, `Expected C1 positive and lower-variance than C0, got ${sc.books.C1.equity}`);
  assert.ok(sc.books.C1.makerBonusUsd > 0, 'Maker simulation should outperform taker');
  assert.equal(sc.books.C0.closedEpisodes[0].medMaePct, 10);
});

test('Wallet C1 caps single-coin collapse loss strictly at -100% (LUNA scenario)', async () => {
  const sp = await tmpStorePath('luna');
  const t0 = 1_700_000_000_000;
  const rows0 = makeUniverse(50, 10, 100);
  await recordShadowWalletCascadeScan('binance', rows0, [], { storePath: sp, nowMs: t0 });
  // COIN0 goes to zero (0.0001), others hold flat
  const rowsExit = makeUniverse(50, 0, 100).map((r, i) =>
    i === 0 ? { ...r, price: 0.00001 } : i < 10 ? { ...r, price: 80 } : r
  );
  await recordShadowWalletCascadeScan('binance', rowsExit, [], { storePath: sp, nowMs: t0 + CASCADE_CONFIG.holdMs });
  const sc = await getWalletCascadeScorecard(sp);
  const lunaLeg = sc.books.C0.closedEpisodes[0].sampleLegs.find((l) => l.symbol === 'COIN0USDT');
  // Worst leg IS now preserved inside sampleLegs (top 4 winners + worst 4 losers for honest risk visibility!)
  assert.ok(sc.books.C0.equity >= 9480 && sc.books.C0.equity <= 9510, `Expected LUNA loss capped around -$500 on $500 leg, got eq=${sc.books.C0.equity}`);
  assert.ok(lunaLeg, 'Worst COIN0 leg must appear in sampleLegs (never hide tail losses)');
  assert.ok(lunaLeg.pnlTakerUsd <= -499, `Expected capped ~-$500 loss on COIN0, got ${lunaLeg.pnlTakerUsd}`);
});

test('Wallet C1 keeps tracking live crash price even when open leg drops below $1M volume or goes flat', async () => {
  const sp = await tmpStorePath('illiquid-crash');
  const t0 = 1_700_000_000_000;
  const rows0 = makeUniverse(50, 10, 100);
  await recordShadowWalletCascadeScan('binance', rows0, [], { storePath: sp, nowMs: t0 });
  // COIN0 crashes to $40 AND its 24h volume dries up to $50k with 12 flat bars -> MUST NOT freeze at $80!
  const rowsDry = makeUniverse(50, 0, 100).map((r, i) =>
    i === 0 ? { ...r, price: 40, quoteVolume24h: 50_000, flatBars: 12 } : i < 10 ? { ...r, price: 80 } : r
  );
  await recordShadowWalletCascadeScan('binance', rowsDry, [], { storePath: sp, nowMs: t0 + CASCADE_CONFIG.holdMs });
  const sc = await getWalletCascadeScorecard(sp);
  const coin0 = sc.books.C0.closedEpisodes[0].sampleLegs.find((l) => l.symbol === 'COIN0USDT');
  assert.ok(coin0, 'COIN0 leg should be present in worst-4 sampleLegs');
  assert.equal(coin0.exitPrice, 40);
  // 50% drawdown on $500 C0 leg -> ~$250 loss (not frozen $0 loss!)
  assert.ok(coin0.pnlTakerUsd <= -250 && coin0.pnlTakerUsd >= -255, `Expected ~-$251 loss on COIN0, got ${coin0.pnlTakerUsd}`);
});

test('C3 challenger independently selects LIQ20, holds 96h while C1 closes at 48h, and tags venue source', async () => {
  const sp = await tmpStorePath('c3-liq20-96h');
  const t0 = 1_700_000_000_000;
  // 150 active coins: 25 flushed (>=16.6% breadth). Top 20 by quoteVolume24h are COIN5..COIN24 ($50M),
  // whereas COIN0..COIN4 are low-volume ($1.2M) deepest drops (-30%).
  const rows0 = Array.from({ length: 150 }, (_, i) => ({
    symbol: `COIN${i}USDT`,
    price: i < 25 ? 80 : 100,
    ret24Pct: i < 5 ? -30 : i < 25 ? -18 : 1,
    quoteVolume24h: i >= 5 && i < 25 ? 50_000_000 : 1_200_000,
    fundingRate: -0.0005,
    nextFundingTimeMs: 1_000_000,
    flatBars: 0
  }));
  await recordShadowWalletCascadeScan('mexc', rows0, [], { storePath: sp, nowMs: t0 });
  let sc = await getWalletCascadeScorecard(sp);
  assert.equal(sc.books.C1.activeEpisode.legCount, 25);
  assert.equal(sc.books.C3.activeEpisode.legCount, 20); // LIQ20 cap!
  assert.equal(sc.books.C3.activeEpisode.source, 'mexc');
  assert.equal(sc.books.C3.activeEpisode.holdHours, 96);
  // Check raw store confirms C3 picked COIN5..COIN24 (high liquidity), excluding low-liq COIN0
  const raw = await loadCascadeStore(sp);
  assert.equal(raw.books.C3.activeEpisode.legs.some((l) => l.symbol === 'COIN0USDT'), false);
  assert.equal(raw.books.C3.activeEpisode.legs.some((l) => l.symbol === 'COIN5USDT'), true);

  // At +48h: C1 closes, C3 MUST STAY OPEN!
  const rows48 = rows0.map((r, i) => (i < 25 ? { ...r, price: 90, ret24Pct: 5 } : r));
  await recordShadowWalletCascadeScan('mexc', rows48, [], { storePath: sp, nowMs: t0 + 48 * 3_600_000 });
  sc = await getWalletCascadeScorecard(sp);
  assert.equal(sc.books.C1.activeEpisode, null);
  assert.equal(sc.books.C1.episodeCount, 1);
  assert.equal(sc.books.C1.closedEpisodes[0].source, 'mexc');
  assert.ok(sc.books.C3.activeEpisode, 'C3 must stay open past 48h');
  assert.equal(sc.books.C3.episodeCount, 0);

  // At +96h: C3 closes cleanly!
  const rows96 = rows0.map((r, i) => (i < 25 ? { ...r, price: 96, ret24Pct: 10 } : r));
  await recordShadowWalletCascadeScan('mexc', rows96, [], { storePath: sp, nowMs: t0 + 96 * 3_600_000 });
  sc = await getWalletCascadeScorecard(sp);
  assert.equal(sc.books.C3.activeEpisode, null);
  assert.equal(sc.books.C3.episodeCount, 1);
  assert.equal(sc.books.C3.closedEpisodes[0].holdHours, 96);
  assert.ok(sc.books.C3.equity > 10_200, `Expected C3 profit on 80->96 rebound, got ${sc.books.C3.equity}`);
});
