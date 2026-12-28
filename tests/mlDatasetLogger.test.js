import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildExecutionMlRow,
  buildTradeMlRow,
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

    const view = await getMlDatasetSnapshot(outDir);
    assert.equal(view.recentExecutions.length, 2);
    assert.equal(view.recentTrades.length, 1);
    assert.equal(view.recentTrades[0].pcvdRank, 0.92);
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});
