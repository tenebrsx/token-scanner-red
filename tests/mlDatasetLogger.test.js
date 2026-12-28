import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildExecutionMlRow,
  buildTradeMlRow,
  summarizeUniqueExecutionRows,
  harvestMlDataset,
  getMlDatasetSnapshot
} from '../src/engine/mlDatasetLogger.js';

function makeTempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

test('buildExecutionMlRow computes decision-time spread, drift, and rejects lookahead', () => {
  const placed = Date.parse('2026-12-28T05:00:00Z');
  const filled = placed + 120_000;
  const row = buildExecutionMlRow({
    id: 'ORD-1',
    symbol: 'XRPUSDT',
    source: 'okx',
    side: 'BUY',
    notionalUsd: 1000,
    limitPrice: 0.7805,
    takerRefPrice: 0.78055,
    takerImpactBps: 0.64,
    takerFeeBps: 5,
    makerFeeBps: 2,
    placedAtMs: placed,
    status: 'MAKER_FILL',
    adverseDriftBps: 0,
    savedBps: 3.64,
    savedUsd: 0.364,
    filledAtMs: filled
  });

  assert.equal(row.labelMakerFill, 1);
  assert.equal(row.logNotional, 3);
  assert.equal(row.placedHourUtc, 5);
  assert.equal(row.feeDiffBps, 3);
  assert.equal(row.timeToFillSec, 120);
  // 2 * |0.78055 - 0.7805| / 0.78055 * 10000 = 1.2811 -> 1.28
  assert.equal(row.spreadBps, 1.28);

  const bad = buildExecutionMlRow({
    id: 'ORD-BAD',
    symbol: 'XRPUSDT',
    placedAtMs: placed,
    filledAtMs: placed - 1000,
    status: 'MAKER_FILL'
  });
  assert.deepEqual(bad, { __lookahead: true });
  assert.equal(buildExecutionMlRow({ id: 'ORD-PEND', symbol: 'BTCUSDT', status: 'PENDING', placedAtMs: placed, filledAtMs: filled }), null);
});

test('buildTradeMlRow derives labels and rejects exitTime before entryTime', () => {
  const row = buildTradeMlRow({
    id: 'TR-1',
    trancheId: 2,
    symbol: 'APTUSDT',
    side: 'SHORT',
    source: 'gate',
    entryTime: '2026-12-20T04:00:00Z',
    exitTime: '2026-12-27T04:00:00Z',
    exitReason: 'SL+60%',
    pcvdRank: 0.08,
    rv20Pct: 6.4,
    beta: 1.25,
    lsrAccount: 1.9,
    notionalUsd: 250,
    isBetaHedge: false,
    pricePnlUsd: -150,
    fundingPnlUsd: 2.5,
    netPnlUsd: -147.5,
    netPnlPct: -59.0
  }, 'P1_CLV_BLEND');

  assert.equal(row.sleeveId, 'P1_CLV_BLEND');
  assert.equal(row.labelWin, 0);
  assert.equal(row.labelSl, 1);
  assert.equal(row.labelChop, 0);
  assert.equal(row.holdHours, 168);
  assert.equal(row.pcvdRank, 0.08);
  assert.equal(row.entryHourUtc, 4);

  const bad = buildTradeMlRow({
    id: 'TR-BAD',
    symbol: 'APTUSDT',
    entryTime: '2026-12-27T04:00:00Z',
    exitTime: '2026-12-20T04:00:00Z'
  }, 'P1_CLV_BLEND');
  assert.deepEqual(bad, { __lookahead: true });
});

test('harvestMlDataset deduplicates across restarts, skips lookahead, and snapshots totals', async () => {
  const outDir = await makeTempDir('ml-ds-test-');
  const placed = Date.parse('2026-12-28T01:00:00Z');
  const fakeStore = {
    limitShadow: {
      history: [
        {
          id: 'E-1', symbol: 'SOLUSDT', source: 'gate', side: 'BUY', notionalUsd: 500,
          limitPrice: 150, takerRefPrice: 150.03, takerImpactBps: 1.2, takerFeeBps: 5, makerFeeBps: 2,
          placedAtMs: placed, filledAtMs: placed + 60_000, status: 'MAKER_FILL',
          adverseDriftBps: 0, savedBps: 4.2, savedUsd: 0.21
        },
        {
          id: 'E-2', symbol: 'XRPUSDT', source: 'okx', side: 'SELL', notionalUsd: 500,
          limitPrice: 0.8, takerRefPrice: 0.7999, takerImpactBps: 0.8, takerFeeBps: 5, makerFeeBps: 2,
          placedAtMs: placed, filledAtMs: placed + 1_800_000, status: 'MARKET_FALLBACK',
          adverseDriftBps: 6.0, savedBps: -6.0, savedUsd: -0.30
        },
        {
          id: 'E-BAD', symbol: 'BADUSDT', source: 'gate', side: 'BUY', notionalUsd: 100,
          placedAtMs: placed, filledAtMs: placed - 5_000, status: 'MAKER_FILL'
        }
      ]
    },
    sleeves: {
      P1_CLV_BLEND: {
        closedLog: [
          {
            id: 'T-1', trancheId: 0, symbol: 'ETHUSDT', side: 'LONG', source: 'gate',
            entryTime: '2026-12-21T00:00:00Z', exitTime: '2026-12-28T00:00:00Z', exitReason: 'ROTATE_7D',
            pricePnlUsd: 40, fundingPnlUsd: -1, netPnlUsd: 39, netPnlPct: 7.8,
            pcvdRank: 0.92, rv20Pct: 4.1, beta: 1.1, notionalUsd: 500
          }
        ]
      }
    }
  };

  try {
    const s1 = await harvestMlDataset({ p1Store: fakeStore, outDir, nowMs: placed + 2_000_000 });
    assert.equal(s1.execRows, 2);
    assert.equal(s1.execMakerFills, 1);
    assert.equal(s1.execMarketFallbacks, 1);
    assert.equal(s1.execMakerRatePct, 50);
    assert.equal(s1.avgSavedBps, -0.9);
    assert.equal(s1.avgAdverseDriftBps, 6);
    assert.equal(s1.tradeRows, 1);
    assert.equal(s1.tradeWinRatePct, 100);
    assert.equal(s1.addedExec, 2);
    assert.equal(s1.addedTrades, 1);
    assert.equal(s1.skippedLookahead, 1);
    assert.equal(s1.readyForExecMl, false);
    assert.equal(s1.readyForMetaMl, false);

    // Re-harvest after history rotates (empty history still keeps seen_ids & totals intact)
    const s2 = await harvestMlDataset({ p1Store: fakeStore, outDir, nowMs: placed + 2_060_000 });
    assert.equal(s2.execRows, 2);
    assert.equal(s2.tradeRows, 1);
    assert.equal(s2.addedExec, 0);
    assert.equal(s2.addedTrades, 0);

    // Candidate snapshot matures strictly at +24h and +72h with zero lookahead
    const cStore = {
      lastExecTelemetry: {
        bySymbol: {
          APTUSDT: { spreadBps: 3.2, bidDepth1PctUsd: 6000, askDepth1PctUsd: 4000, maxSafeOrder20bpUsd: 9000, impact100kBps: 45, estLimitSavingsBps: 6.2, liquidityGrade: 'THIN' }
        }
      },
      sleeves: {
        P1_CLV_7T_V2: {
          tranches: [{ active: true, legs: [{ symbol: 'APTUSDT', side: 'LONG', source: 'gate', livePrice: 10.0, pcvdRank: 0.9, rv20Pct: 5.0, beta: 1.1, notionalUsd: 300, stopped: false }] }]
        }
      }
    };
    const t0 = Date.parse('2026-12-28T00:00:00Z');
    const c0 = await harvestMlDataset({ p1Store: cStore, outDir, nowMs: t0 });
    assert.equal(c0.pendingCandidates, 1);
    assert.equal(c0.candidateRows, 0);

    cStore.sleeves.P1_CLV_7T_V2.tranches[0].legs[0].livePrice = 11.0; // +10% at 25h
    const c24 = await harvestMlDataset({ p1Store: cStore, outDir, nowMs: t0 + 25 * 3_600_000 });
    assert.equal(c24.candidateRows, 0);

    cStore.sleeves.P1_CLV_7T_V2.tranches[0].legs[0].livePrice = 12.0; // +20% at 73h
    const c72 = await harvestMlDataset({ p1Store: cStore, outDir, nowMs: t0 + 73 * 3_600_000 });
    assert.equal(c72.candidateRows, 1);

    const view = await getMlDatasetSnapshot(outDir);
    assert.equal(view.recentExecutions.length, 2);
    assert.equal(view.recentTrades.length, 1);
    assert.equal(view.recentTrades[0].pcvdRank, 0.92);
    assert.equal(view.recentCandidates.length, 1);
    assert.equal(view.recentCandidates[0].fwd24hPct, 10);
    assert.equal(view.recentCandidates[0].fwd72hPct, 20);
    assert.equal(view.recentCandidates[0].obi1, 0.2);

    // Dedup cross-sleeve duplicate fallback orders so median stays honest
    const dup = summarizeUniqueExecutionRows([
      { id: 'A', symbol: 'BTWUSDT', side: 'BUY', tsPlaced: '2026-12-28T06:18:22Z', status: 'MARKET_FALLBACK', savedBps: -495.66, adverseDriftBps: 495.66 },
      { id: 'B', symbol: 'BTWUSDT', side: 'BUY', tsPlaced: '2026-12-28T06:18:22Z', status: 'MARKET_FALLBACK', savedBps: -495.66, adverseDriftBps: 495.66 },
      { id: 'C', symbol: 'SOLUSDT', side: 'BUY', tsPlaced: '2026-12-28T06:18:22Z', status: 'MAKER_FILL', savedBps: 6.0, adverseDriftBps: 0 },
      { id: 'D', symbol: 'ETHUSDT', side: 'SELL', tsPlaced: '2026-12-28T06:18:22Z', status: 'MAKER_FILL', savedBps: 5.0, adverseDriftBps: 0 }
    ]);
    assert.equal(dup.rawCount, 4);
    assert.equal(dup.uniqueCount, 3);
    assert.equal(dup.uniqueMakerFills, 2);
    assert.equal(dup.medianSavedBps, 5);
    assert.equal(dup.maxFallbackDriftBps, 495.66);

    // Stage 1 arena tables (sor_repeg_executions.jsonl & passive5_executions.jsonl) + no-snapshot fallback
    const stage1Dir = await makeTempDir('ml-ds-s1-');
    try {
      const s1Store = {
        limitSorRepegShadow: {
          history: [{
            id: 'SR-1', symbol: 'SOLUSDT', source: 'okx', side: 'BUY', notionalUsd: 1000,
            limitPrice: 150, takerRefPrice: 150.02, takerImpactBps: 2.5, takerFeeBps: 5, makerFeeBps: 2,
            placedAtMs: placed, filledAtMs: placed + 120_000, status: 'MAKER_FILL',
            adverseDriftBps: 0, savedBps: 5.5, savedUsd: 0.55,
            sorExMexcVenue: 'bitget', sorSaved10kBps: 4.1, quoteAgeMs: 210, touchCount: 1, liqGrade: 'DEEP'
          }]
        },
        limitPassive5Shadow: {
          history: [{
            id: 'P5-1', symbol: 'SOLUSDT', source: 'bitget', side: 'SELL', notionalUsd: 1000,
            limitPrice: 150.08, takerRefPrice: 150.0, takerImpactBps: 3.0, takerFeeBps: 5, makerFeeBps: 2,
            placedAtMs: placed, filledAtMs: placed + 240_000, status: 'MAKER_FILL',
            passiveOffsetBps: 5, adverseDriftBps: -5.33, savedBps: 11.33, savedUsd: 1.133, touchCount: 1
          }]
        },
        limitQueueShadow: {
          history: [{
            id: 'Q-1', symbol: 'SOLUSDT', source: 'okx', side: 'BUY', notionalUsd: 1000,
            limitPrice: 150.0, takerRefPrice: 150.0, takerImpactBps: 10.0, takerFeeBps: 5, makerFeeBps: 2,
            placedAtMs: placed, filledAtMs: placed + 1_800_000, status: 'PARTIAL_MAKER_FALLBACK',
            filledMakerUsd: 600, cumThroughVolUsd: 1000, queueAheadInitUsd: 400, queueAheadRemainingUsd: 0,
            adverseDriftBps: 20, savedBps: 1.27, savedUsd: 0.127, touchCount: 3
          }]
        },
        limitQueueExMexcShadow: {
          history: [{
            id: 'QX-1', symbol: 'SOLUSDT', source: 'bitget', side: 'BUY', notionalUsd: 1000,
            limitPrice: 150.0, takerRefPrice: 150.0, takerImpactBps: 8.0, takerFeeBps: 5, makerFeeBps: 2,
            placedAtMs: placed, filledAtMs: placed + 120_000, status: 'MAKER_FILL',
            filledMakerUsd: 1000, cumThroughVolUsd: 1500, queueAheadInitUsd: 300, queueAheadRemainingUsd: 0,
            adverseDriftBps: 0, savedBps: 6.5, savedUsd: 0.65, touchCount: 1
          }]
        },
        limitQueue10kShadow: {
          history: [{
            id: 'Q10K-1', symbol: 'SOLUSDT', source: 'okx', side: 'BUY', notionalUsd: 10_000,
            limitPrice: 150.0, takerRefPrice: 150.0, takerImpactBps: 14.0, takerFeeBps: 5, makerFeeBps: 2,
            placedAtMs: placed, filledAtMs: placed + 1_800_000, status: 'PARTIAL_MAKER_FALLBACK',
            filledMakerUsd: 4000, cumThroughVolUsd: 4500, queueAheadInitUsd: 500, queueAheadRemainingUsd: 0,
            adverseDriftBps: 25, savedBps: -2.1, savedUsd: -2.1, touchCount: 8
          }]
        }
      };
      const h1 = await harvestMlDataset({ p1Store: s1Store, outDir: stage1Dir, nowMs: placed + 300_000 });
      assert.equal(h1.sorRepegExecRows, 1);
      assert.equal(h1.passive5ExecRows, 1);
      assert.equal(h1.queueExecRows, 1);
      assert.equal(h1.queueExMexcExecRows, 1);
      assert.equal(h1.queue10kExecRows, 1);
      assert.equal(h1.addedSorRepeg, 1);
      assert.equal(h1.addedPassive5, 1);
      assert.equal(h1.addedQueue, 1);
      assert.equal(h1.addedQueueExm, 1);
      assert.equal(h1.addedQueue10k, 1);
      // Remove snapshot.json to test getMlDatasetSnapshot fallback signature
      await fs.rm(path.join(stage1Dir, 'snapshot.json'));
      const snapFallback = await getMlDatasetSnapshot(stage1Dir);
      assert.equal(snapFallback.sorRepegExecRows, 1);
      assert.equal(snapFallback.passive5ExecRows, 1);
      assert.equal(snapFallback.queueExecRows, 1);
      assert.equal(snapFallback.queueExMexcExecRows, 1);
      assert.equal(snapFallback.queue10kExecRows, 1);
      assert.equal(snapFallback.queue10kUniqueStats.uniqueCount, 1);
      assert.equal(snapFallback.recentQueue10kExecutions[0].notionalUsd, 10_000);
      assert.equal(snapFallback.recentQueue10kExecutions[0].makerFillFrac, 0.4);

      // Anti-leak check: re-pegged orders MUST keep pre-repeg initLimitPrice for spreadBps
      const repegLeakTest = buildExecutionMlRow({
        id: 'LEAK-1', symbol: 'BEATUSDT', source: 'mexc', side: 'SELL', notionalUsd: 92.61,
        initLimitPrice: 0.04858, limitPrice: 0.04777, takerRefPrice: 0.04857,
        repegCount: 1, repegMax: 1, placedAtMs: placed, filledAtMs: placed + 1_900_000,
        status: 'MAKER_FILL', adverseDriftBps: 164.71, savedBps: -140.67
      });
      assert.ok(repegLeakTest.spreadBps < 10, `Expected pre-repeg spreadBps < 10, got ${repegLeakTest.spreadBps}`);
      assert.equal(repegLeakTest.initLimitPrice, 0.04858);

      // Legacy re-pegged row missing initLimitPrice MUST NOT copy post-repeg limitPrice or emit poisoned spreadBps
      const legacyRepegged = buildExecutionMlRow({
        id: 'LEGACY-RPG-1', symbol: 'BIGTIMEUSDT', source: 'mexc', side: 'BUY', notionalUsd: 64.25,
        limitPrice: 0.00441, takerRefPrice: 0.0044035,
        repegCount: 1, repegMax: 1, placedAtMs: placed, filledAtMs: placed + 2_000_000,
        status: 'MAKER_FILL', adverseDriftBps: 14.76, savedBps: -7.5
      });
      assert.equal(legacyRepegged.initLimitPrice, null);
      assert.equal(legacyRepegged.spreadBps, null);
      assert.equal(snapFallback.sorRepegUniqueStats.uniqueCount, 1);
      assert.equal(snapFallback.passive5UniqueStats.uniqueCount, 1);
      assert.equal(snapFallback.queueUniqueStats.uniqueCount, 1);
      assert.equal(snapFallback.recentQueueExecutions[0].makerFillFrac, 0.6);
      assert.equal(snapFallback.recentQueueExecutions[0].status, 'PARTIAL_MAKER_FALLBACK');
      assert.equal(snapFallback.recentSorRepegExecutions[0].sorExMexcVenue, 'bitget');
      assert.equal(snapFallback.recentSorRepegExecutions[0].touchCount, 1);
      assert.equal(snapFallback.recentPassive5Executions[0].passiveOffsetBps, 5);
    } finally {
      await fs.rm(stage1Dir, { recursive: true, force: true });
    }
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});
