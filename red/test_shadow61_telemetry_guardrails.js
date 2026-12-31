/**
 * Deterministic Mock Event Replay & Unit Verification Suite
 * for `red/v10ExecutionGuardrails.js` and `red/shadow61MicrostructureCollector.js`.
 *
 * Strictly offline (zero live network calls, zero ports touched, zero mutations to frozen v10UnifiedEngine.js).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  V10ExecutionGuardrails,
  WaveLongClusteringGuard,
  KellyDriftMonitor,
  PositionReconciliationWatchdog,
  generateIdempotentClientOrderId,
  buildProtectiveStopOrder,
  evaluateStopDivergence,
  evaluatePreTradeHygiene,
  computeCappedNotionalUsd,
  evaluateAdlRisk,
  attachProtectiveStopWithRetry
} from './v10ExecutionGuardrails.js';
import {
  Shadow61MicrostructureCollector,
  LiquidationRingBuffer,
  computeL2Metrics,
  getMonthlyNdjsonPath
} from './shadow61MicrostructureCollector.js';

const BASE_TS = Date.UTC(2026, 11, 31, 10, 0, 0); // 2026-12-31T10:00:00.000Z

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

function makeMockDepth(midPx, top5UsdPerLevel = 10_000, spreadBps = 4) {
  const half = (spreadBps / 20_000) * midPx;
  const bids = [];
  const asks = [];
  for (let i = 0; i < 20; i += 1) {
    const bp = midPx - half - i * midPx * 0.0002;
    const ap = midPx + half + i * midPx * 0.0002;
    bids.push([bp.toFixed(6), (top5UsdPerLevel / bp).toFixed(4)]);
    asks.push([ap.toFixed(6), ((top5UsdPerLevel * 0.8) / ap).toFixed(4)]);
  }
  return { bids, asks };
}

console.log('Running Shadow #61 Telemetry & Live Execution Guardrails Verification...');

// 1. Hard Read-Only Safety Lock
await test('Collector hard-locks LIVE_TRADING: false', () => {
  assert.throws(
    () => new Shadow61MicrostructureCollector({ LIVE_TRADING: true }),
    /HARD SAFETY LOCK/
  );
  const c = new Shadow61MicrostructureCollector({ logDir: os.tmpdir() });
  assert.equal(c.LIVE_TRADING, false);
});

// 2. Vulnerability #1: ADL Quantile & 0.5% 24h-Vol Cap
await test('Guard #1: adlQuantile >= 4 triggers alert & <= 0.5% 24h-vol caps notional', () => {
  const okAdl = evaluateAdlRisk({ symbol: 'DOGEUSDT', side: 'SHORT', leg: 'SQ_BLEED', adlQuantile: 3 });
  assert.equal(okAdl.alert, false);
  const highAdl = evaluateAdlRisk({ symbol: 'DOGEUSDT', side: 'SHORT', leg: 'SQ_BLEED', adlQuantile: 4 });
  assert.equal(highAdl.alert, true);
  assert.equal(highAdl.severity, 'HIGH');
  const critAdl = evaluateAdlRisk({ symbol: 'DOGEUSDT', side: 'SHORT', leg: 'EUPHORIA_S4', adlQuantile: 5 });
  assert.equal(critAdl.severity, 'CRITICAL');

  const cap = computeCappedNotionalUsd({
    kellySlotUsd: 120_000,
    top5DepthUsd: 1_000_000,
    vol24hUsd: 20_000_000 // 0.5% = $100,000
  });
  assert.equal(cap.effectiveNotionalUsd, 100_000);
  assert.equal(cap.bindingCap, 'VOL24H_050PCT');
  assert.equal(cap.wasTrimmed, true);
});

// 3. Vulnerability #2: Delisting, < $15M Vol, > 150 bps Mark-Last Hygiene Gate
await test('Guard #2: Hygiene blocks delisting, < $15M 24h vol, and > 150 bps mark-vs-last divergence', () => {
  const good = evaluatePreTradeHygiene({
    vol24hUsd: 25_000_000,
    markPrice: 1.000,
    lastPrice: 1.005, // 50 bps
    contractStatus: 'TRADING'
  });
  assert.equal(good.allowed, true);

  const lowVol = evaluatePreTradeHygiene({
    vol24hUsd: 14_900_000,
    markPrice: 1.0,
    lastPrice: 1.001
  });
  assert.equal(lowVol.allowed, false);
  assert.ok(lowVol.reasons.some((r) => r.startsWith('LOW_24H_VOLUME')));

  const badDiv = evaluatePreTradeHygiene({
    vol24hUsd: 50_000_000,
    markPrice: 1.0,
    lastPrice: 1.018 // 180 bps > 150 bps
  });
  assert.equal(badDiv.allowed, false);
  assert.ok(badDiv.reasons.some((r) => r.startsWith('MARK_LAST_DIVERGENCE')));

  const delist = evaluatePreTradeHygiene({
    vol24hUsd: 50_000_000,
    markPrice: 1.0,
    lastPrice: 1.0,
    isDelisting: true
  });
  assert.equal(delist.allowed, false);
  assert.ok(delist.reasons.some((r) => r.startsWith('DELISTING_OR_NON_TRADING_STATUS')));
});

// 4. Vulnerability #3: MARK_PRICE Stop Order & Stop Divergence Detection
await test('Guard #3: Protective STOP_MARKET uses MARK_PRICE & detects phantom Last-Price stop', () => {
  const stopOrd = buildProtectiveStopOrder({
    leg: 'FLUSH_L',
    symbol: 'SOLUSDT',
    positionSide: 'LONG',
    stopPrice: 88.0,
    quantity: 12.5,
    signalTs: BASE_TS
  });
  assert.equal(stopOrd.type, 'STOP_MARKET');
  assert.equal(stopOrd.workingType, 'MARK_PRICE');
  assert.equal(stopOrd.reduceOnly, true);
  assert.equal(stopOrd.side, 'SELL');
  assert.ok(stopOrd.newClientOrderId.length <= 36);

  // Thin wick: Last dips below 88.0 to 87.2, Mark stays at 88.6 -> phantom last stop
  const div = evaluateStopDivergence({
    side: 'LONG',
    stopPrice: 88.0,
    markPrice: 88.6,
    lastPrice: 87.2
  });
  assert.equal(div.triggeredOnLast, true);
  assert.equal(div.triggeredOnMark, false);
  assert.equal(div.phantomLastStop, true);
  assert.ok(div.markVsLastBps > 150);
});

// 5. Vulnerability #4: Idempotent ClientOrderId, 429/503 Retry, & 15s Reconciliation Watchdog
await test('Guard #4: Idempotent newClientOrderId + 429/503 stop retry + 15s reconciliation watchdog', async () => {
  const id1 = generateIdempotentClientOrderId({ leg: 'FLUSH_L', symbol: 'ETHUSDT', signalTs: BASE_TS, action: 'ENT' });
  const id2 = generateIdempotentClientOrderId({ leg: 'FLUSH_L', symbol: 'ETHUSDT', signalTs: BASE_TS, action: 'ENT' });
  assert.equal(id1, id2);
  assert.ok(id1.length <= 36);
  assert.match(id1, /^[.A-Z:/a-z0-9_-]{1,36}$/);

  const stopOrd = buildProtectiveStopOrder({
    leg: 'FLUSH_L',
    symbol: 'ETHUSDT',
    positionSide: 'LONG',
    stopPrice: 2800,
    quantity: 1.2,
    signalTs: BASE_TS
  });

  const seenIds = [];
  let callCount = 0;
  const attachRes = await attachProtectiveStopWithRetry({
    stopOrderPayload: stopOrd,
    baseDelayMs: 1,
    sleepFn: async () => {},
    submitOrderFn: async (payload) => {
      callCount += 1;
      seenIds.push(payload.newClientOrderId);
      if (callCount === 1) {
        const e = new Error('Too Many Requests');
        e.status = 429;
        throw e;
      }
      if (callCount === 2) {
        const e = new Error('Service Unavailable');
        e.status = 503;
        throw e;
      }
      return { orderId: 999001, status: 'NEW' };
    }
  });
  assert.equal(attachRes.attached, true);
  assert.equal(attachRes.attempts, 3);
  assert.deepEqual(seenIds, [stopOrd.newClientOrderId, stopOrd.newClientOrderId, stopOrd.newClientOrderId]);

  // Reconciliation Watchdog catches orphan, phantom, missing stop, and size mismatch
  const alerts = [];
  const wd = new PositionReconciliationWatchdog({
    reconcileIntervalMs: 15_000,
    getLocalPositions: () => [
      { symbol: 'SOLUSDT', qty: 10, stopPrice: 88 },
      { symbol: 'AVAXUSDT', qty: 20, stopPrice: 25 },
      { symbol: 'LINKUSDT', qty: 50, stopPrice: 12 }
    ],
    fetchExchangeState: async () => ({
      positions: [
        { symbol: 'SOLUSDT', positionAmt: '10' },   // missing stop
        { symbol: 'AVAXUSDT', positionAmt: '15' },  // size mismatch + has stop
        { symbol: 'PEPEUSDT', positionAmt: '1000' } // orphan exchange position
      ],
      openOrders: [
        { symbol: 'AVAXUSDT', type: 'STOP_MARKET', reduceOnly: true, workingType: 'MARK_PRICE' }
      ]
    }),
    onDiscrepancy: (rec) => alerts.push(rec)
  });

  const recRes = await wd.runOnce(BASE_TS);
  assert.equal(recRes.ok, false);
  const types = new Set(recRes.discrepancies.map((d) => d.type));
  assert.ok(types.has('ORPHAN_EXCHANGE_POSITION'));
  assert.ok(types.has('PHANTOM_LOCAL_POSITION'));
  assert.ok(types.has('MISSING_PROTECTIVE_STOP'));
  assert.ok(types.has('SIZE_MISMATCH'));
  assert.equal(alerts.length, 1);
});

// 6. Vulnerability #5: Low-Cap Capacity Ceiling (`0.25 * top5_depth_usd`)
await test('Guard #5: L2 top-5 depth cap (0.25 * top5_depth_usd) trims low-cap meme slot', () => {
  const cap = computeCappedNotionalUsd({
    kellySlotUsd: 35_000,
    top5DepthUsd: 20_000, // 25% = $5,000
    vol24hUsd: 40_000_000 // 0.5% = $200,000
  });
  assert.equal(cap.effectiveNotionalUsd, 5_000);
  assert.equal(cap.bindingCap, 'L2_TOP5_DEPTH_25PCT');
  assert.equal(cap.wasTrimmed, true);
});

// 7. Vulnerability #6: Rolling 60-Trade Poker-8 Kelly Drift Auto-Revert (> 1.5 SE)
await test('Guard #6: Rolling 60-trade Kelly-vs-flat drift (> 1.5 SE) auto-reverts to 1.0x flat and recovers', () => {
  const mon = new KellyDriftMonitor();
  // Feed 60 trades where Kelly sizing (1.5x on losers, 0.7x on winners) lags flat by > 1.5 SE
  for (let i = 0; i < 60; i += 1) {
    const isLoss = i % 2 === 0;
    mon.recordClosedTrade({
      ts: BASE_TS + i * 60_000,
      symbol: 'ALTUSDT',
      leg: 'FLUSH_L',
      flatRetPct: isLoss ? -3.0 : 2.0,
      kellyMult: isLoss ? 1.45 : 0.75 // diff: -1.35% on loss, -0.50% on win -> strictly negative mean
    });
  }
  const st = mon.getStatus();
  assert.equal(st.ready, true);
  assert.ok(st.tStat < -1.5, `Expected tStat < -1.5, got ${st.tStat}`);
  assert.equal(st.revertedToFlat, true);
  assert.equal(mon.getEffectiveKellyMult(1.65), 1.0);
  assert.equal(st.lastEvent.event, 'KELLY_DRIFT_AUTO_REVERT');

  // Now feed 60 strong Kelly-outperforming trades -> should recover
  for (let i = 0; i < 60; i += 1) {
    mon.recordClosedTrade({
      ts: BASE_TS + (60 + i) * 60_000,
      symbol: 'ALTUSDT',
      leg: 'FLUSH_L',
      flatRetPct: 4.0,
      kellyMult: 1.40
    });
  }
  assert.equal(mon.getStatus().revertedToFlat, false);
  assert.equal(mon.getEffectiveKellyMult(1.65), 1.65);
  assert.equal(mon.getStatus().lastEvent.event, 'KELLY_DRIFT_RECOVERED');
});

// 8. Blind Spot #2 (`L1-WAVE3`): <= 3 Concurrent Longs per 2h Across All 4 Long Legs
await test('Blind Spot #2 (L1-WAVE3): Allows 3 longs in 2h, blocks 4th, allows shorts, resets after 2h', () => {
  const wg = new WaveLongClusteringGuard();
  wg.recordEntry({ side: 'LONG', leg: 'FLUSH_L', symbol: 'SOLUSDT', ts: BASE_TS });
  wg.recordEntry({ side: 'LONG', leg: 'SL48_LIM', symbol: 'AVAXUSDT', ts: BASE_TS + 10 * 60_000 });
  wg.recordEntry({ side: 'LONG', leg: 'FLIPS_INV8H', symbol: 'LINKUSDT', ts: BASE_TS + 20 * 60_000 });

  const fourthLong = wg.canEnter({ side: 'LONG', leg: 'INV8H_REVERSAL', nowTs: BASE_TS + 30 * 60_000 });
  assert.equal(fourthLong.allowed, false);
  assert.match(fourthLong.reason, /L1_WAVE3_CAP/);

  const shortEntry = wg.canEnter({ side: 'SHORT', leg: 'SQ_BLEED', nowTs: BASE_TS + 30 * 60_000 });
  assert.equal(shortEntry.allowed, true);

  // After 2h + 1ms from first long, slot opens up
  const after2h = wg.canEnter({ side: 'LONG', leg: 'FLUSH_L', nowTs: BASE_TS + 2 * 3_600_000 + 1 });
  assert.equal(after2h.allowed, true);
});

// 9. End-to-End Mock Event Replay on Shadow61MicrostructureCollector + NDJSON Verification
await test('End-to-End Mock Event Replay: !forceOrder@arr + REST burst + Queue Fill/Miss + Markout + NDJSON', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow61-test-'));
  try {
    const collector = new Shadow61MicrostructureCollector({
      logDir: tmpDir,
      slotId: 'S61'
    });

    // Replay global !forceOrder@arr & BTC streams
    collector.handleGlobalStreamMessage({
      stream: '!forceOrder@arr',
      data: { e: 'forceOrder', E: BASE_TS - 30_000, o: { s: 'SOLUSDT', S: 'SELL', ap: '100', q: '500', T: BASE_TS - 30_000 } }
    }, BASE_TS - 30_000);
    collector.handleGlobalStreamMessage({
      stream: '!forceOrder@arr',
      data: { e: 'forceOrder', E: BASE_TS - 120_000, o: { s: 'DOGEUSDT', S: 'BUY', ap: '0.20', q: '500000', T: BASE_TS - 120_000 } }
    }, BASE_TS - 120_000);
    collector.handleGlobalStreamMessage({
      stream: 'btcusdt@bookTicker',
      data: { s: 'BTCUSDT', b: '95000', a: '95002' }
    }, BASE_TS - 1_000);
    collector.handleGlobalStreamMessage({
      stream: 'btcusdt@markPrice@1s',
      data: { e: 'markPriceUpdate', s: 'BTCUSDT', p: '95001', r: '0.0001' }
    }, BASE_TS - 1_000);

    // Signal A: SOLUSDT LONG (FLUSH_L) -> passes guardrails, fills via strict queue trade-through, logs 1m & 5m markout
    const solRes = await collector.onCandidateSignal({
      symbol: 'SOLUSDT',
      side: 'LONG',
      leg: 'FLUSH_L',
      limitPx: 99.98,
      signalTs: BASE_TS,
      ttlMs: 180_000,
      equityUsd: 100_000,
      rawKellyMult: 1.50, // F4-B raw = 10k * 1.25 * 1.50 = $18,750
      prefetchedBurst: {
        depth: makeMockDepth(100.0, 12_000, 4), // top5 bid depth ~$60k -> 25% cap = $15,000 -> trims $18,750 -> $15,000!
        prem: { markPrice: '100.02', lastFundingRate: '-0.0004', nextFundingTime: BASE_TS + 45 * 60_000 },
        spotTick: { bidPrice: '100.08', askPrice: '100.12' }, // perp trading at discount to spot
        tick24: { lastPrice: '100.00', quoteVolume: '250000000' }
      }
    });
    assert.equal(solRes.tracked, true);
    assert.equal(solRes.snapshot.sym_liq_usd_60s, 50_000);
    assert.equal(solRes.snapshot.mkt_liq_usd_5m, 150_000);
    assert.equal(solRes.snapshot.dual_shadow_sizing.bindingCap, 'L2_TOP5_DEPTH_25PCT');
    assert.equal(solRes.snapshot.dual_shadow_sizing.f4bEffectiveNotionalUsd, 15_000);
    assert.equal(solRes.snapshot.dual_shadow_sizing.v10c0FlatNotionalUsd, 10_000);
    assert.ok(solRes.snapshot.perp_spot_basis_bps < 0);

    // Feed aggTrade strictly through 99.98 at t + 25s -> triggers strict_queue_filled
    collector.onSymbolMarketTick({ symbol: 'SOLUSDT', price: 99.95, qty: 20, ts: BASE_TS + 25_000 });
    // Feed 1m post-fill tick (+15 bps favorable)
    collector.onSymbolMarketTick({ symbol: 'SOLUSDT', price: 100.13, qty: 5, ts: BASE_TS + 85_000 });
    // Feed 5m post-fill tick (+40 bps favorable) -> finalizes and writes NDJSON
    const finA = collector.onSymbolMarketTick({ symbol: 'SOLUSDT', price: 100.38, qty: 5, ts: BASE_TS + 325_000 });
    assert.equal(finA.length, 1);
    assert.equal(finA[0].strict_queue_filled, true);
    assert.equal(finA[0].fill_latency_sec, 25);
    assert.ok(finA[0].adverse_selection_1m_bps > 10);
    assert.ok(finA[0].adverse_selection_5m_bps > 35);

    // Signal B: DOGEUSDT SHORT (EUPHORIA_S4) -> passes guardrails, misses queue before TTL, triggers ADL alert
    const dogeRes = await collector.onCandidateSignal({
      symbol: 'DOGEUSDT',
      side: 'SHORT',
      leg: 'EUPHORIA_S4',
      limitPx: 0.205,
      signalTs: BASE_TS + 10_000,
      ttlMs: 180_000,
      equityUsd: 100_000,
      rawKellyMult: 1.0,
      adlQuantile: 4,
      prefetchedBurst: {
        depth: makeMockDepth(0.200, 30_000, 5),
        prem: { markPrice: '0.2001', lastFundingRate: '0.0020', nextFundingTime: BASE_TS + 30 * 60_000 },
        spotTick: { bidPrice: '0.1995', askPrice: '0.1997' },
        tick24: { lastPrice: '0.2000', quoteVolume: '180000000' }
      }
    });
    assert.equal(dogeRes.tracked, true);
    const flushedB = collector.flushExpiredTrackers(BASE_TS + 200_000);
    assert.equal(flushedB.length, 1);
    assert.equal(flushedB[0].strict_queue_filled, false);

    // Signal C: Microcap blocked by < $15M volume & > 150 bps mark-last divergence
    const microRes = await collector.onCandidateSignal({
      symbol: 'TINYUSDT',
      side: 'LONG',
      leg: 'SL48_LIM',
      limitPx: 0.50,
      signalTs: BASE_TS + 15_000,
      equityUsd: 100_000,
      prefetchedBurst: {
        depth: makeMockDepth(0.50, 2_000, 20),
        prem: { markPrice: '0.500', lastFundingRate: '0.0001', nextFundingTime: BASE_TS + 60 * 60_000 },
        spotTick: null,
        tick24: { lastPrice: '0.512', quoteVolume: '8000000' } // 240 bps div + $8M vol
      }
    });
    assert.equal(microRes.blocked, true);
    assert.ok(microRes.snapshot.block_reasons.length >= 2);

    // Log a phantom Last-Price stop check
    const stopDiv = collector.logStopCheck({
      symbol: 'SOLUSDT',
      leg: 'FLUSH_L',
      side: 'LONG',
      stopPrice: 88.0,
      markPrice: 88.5,
      lastPrice: 87.4,
      ts: BASE_TS + 400_000
    });
    assert.equal(stopDiv.phantomLastStop, true);

    // Verify NDJSON file exists and every line parses cleanly
    const ndjsonPath = getMonthlyNdjsonPath(tmpDir, BASE_TS);
    assert.ok(ndjsonPath.endsWith('shadow61_microstructure_2026-12.ndjson'));
    const lines = fs.readFileSync(ndjsonPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 5); // ADL_ALERT + SIGNAL_GUARDRAIL_BLOCKED + 2x SIGNAL_QUEUE_TELEMETRY + STOP_MARK_VS_LAST_CHECK
    assert.equal(collector.stats.strictQueueFills, 1);
    assert.equal(collector.stats.strictQueueMisses, 1);
    assert.equal(collector.stats.signalsBlockedByGuardrails, 1);
    assert.equal(collector.stats.adlAlertsLogged, 1);
    assert.equal(collector.stats.stopDivergenceLogged, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

console.log(`\nALL ${passed} TESTS PASSED cleanly.`);
