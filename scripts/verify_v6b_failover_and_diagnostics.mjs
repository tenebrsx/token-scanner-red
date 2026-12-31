/**
 * Verification suite for:
 *   1. #57 V6B_CHAMPION_SHADOW equity bug fix (stats.realizedPnlUsd -> A-Lab equity)
 *   2. Simulated HTTP 418 failover chain (primary fapi -> Bybit -> OKX -> Vision)
 *      + strict unclosed candle filtering (closeTime > nowMs) + FEED_FAILOVER audit log
 *   3. Order-book depth failover on HTTP 418
 *   4. Unified /api/diagnostics liveness, stale-bar, bucket friction drift & fleet health
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  V6bLiveLoopController,
  fetchLiveOrderBookFill,
  parseBybitClosedKlines,
  parseOkxClosedKlines
} from '../src/engine/v6bLiveLoop.js';
import { buildSystemDiagnostics } from '../src/engine/diagnosticsEngine.js';

const M15_MS = 900_000;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v6b-failover-test-'));
const stateFile = path.join(tmpDir, 'v6b_state.json');
const auditFile = path.join(tmpDir, 'v6b_audit.jsonl');

const nowMs = Date.UTC(2026, 11, 30, 8, 5, 0); // 08:05:00Z (08:00 candle is UNCLOSED!)
const lastClosedOpen = Date.UTC(2026, 11, 30, 7, 45, 0); // closes at 07:59:59.999Z

function makeBybitBars(countClosed, includeUnclosed = true) {
  const list = [];
  if (includeUnclosed) {
    list.push([String(lastClosedOpen + M15_MS), '95000', '96000', '94000', '95500', '100', '9500000']);
  }
  for (let i = 0; i < countClosed; i++) {
    const ot = lastClosedOpen - i * M15_MS;
    list.push([String(ot), '94000', '94500', '93500', '94200', '120', '11300000']);
  }
  return { retCode: 0, result: { list } };
}

function makeOkxBars(countClosed, includeUnclosed = true) {
  const data = [];
  if (includeUnclosed) {
    data.push([String(lastClosedOpen + M15_MS), '95000', '96000', '94000', '95500', '100', '100', '9500000', '0']);
  }
  for (let i = 0; i < countClosed; i++) {
    const ot = lastClosedOpen - i * M15_MS;
    data.push([String(ot), '94000', '94500', '93500', '94200', '120', '120', '11300000', '1']);
  }
  return { code: '0', data };
}

async function run() {
  // 1. Strict unclosed candle filtering on Bybit & OKX parsers
  const bybitParsed = parseBybitClosedKlines(makeBybitBars(210, true), nowMs, '15m');
  assert.equal(bybitParsed.length, 210, 'Bybit parser must drop unclosed candle');
  assert.ok(bybitParsed.every((b) => b.closeTime <= nowMs), 'All Bybit bars must be closed');
  assert.equal(bybitParsed[bybitParsed.length - 1].openTime, lastClosedOpen);

  const okxParsed = parseOkxClosedKlines(makeOkxBars(210, true), nowMs, '15m');
  assert.equal(okxParsed.length, 210, 'OKX parser must drop unclosed candle');
  assert.ok(okxParsed.every((b) => b.closeTime <= nowMs), 'All OKX bars must be closed');

  // 2. Simulated HTTP 418 on primary fapi -> automatic failover to Bybit during warmup
  const mockFetchJson = async (reqUrl) => {
    if (reqUrl.includes('/fapi/')) {
      const err = new Error(`HTTP 418 for ${reqUrl}`);
      err.httpStatus = 418;
      throw err;
    }
    if (reqUrl.includes('/v5/market/kline')) {
      return makeBybitBars(220, true);
    }
    if (reqUrl.includes('/v5/market/tickers')) {
      return {
        retCode: 0,
        result: {
          list: [
            { symbol: 'ETHUSDT', turnover24h: '50000000', price24hPcnt: '0.09', fundingRate: '0.0001' }
          ]
        }
      };
    }
    if (reqUrl.includes('/v5/market/orderbook')) {
      return {
        retCode: 0,
        result: {
          b: [['100.0', '50'], ['99.9', '50']],
          a: [['100.1', '50'], ['100.2', '50']]
        }
      };
    }
    throw new Error(`Unexpected endpoint in mock: ${reqUrl}`);
  };

  const logs = [];
  const ctrl = new V6bLiveLoopController({
    stateFilePath: stateFile,
    auditLogPath: auditFile,
    warmupMinBars: 200,
    warmupFetchBars: 220,
    fetchJson: mockFetchJson,
    logger: { log: (m) => logs.push(m), warn: (m) => logs.push(m) }
  });

  await ctrl.initAndWarmup({ skipNetworkWarmup: false, nowMs });
  assert.equal(ctrl.warmedUp, true, 'Controller must warm up via Bybit after HTTP 418');
  assert.equal(ctrl.activeFeedVenue, 'bybit', 'Active feed venue should fail over to bybit');
  assert.ok(ctrl.warmedSymbols.has('BTCUSDT'), 'BTCUSDT must be warmed');
  assert.ok(ctrl.warmedSymbols.has('ETHUSDT'), 'ETHUSDT must be warmed');
  assert.ok(ctrl.feedStats.binance_fapi.http418 >= 1, 'HTTP 418 counter must increment for binance_fapi');
  assert.ok(ctrl.recentFailovers.length >= 1, 'FEED_FAILOVER events must be recorded');

  const auditLines = fs.readFileSync(auditFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(
    auditLines.some((e) => e.event === 'FEED_FAILOVER' && e.from_venue === 'binance_fapi' && e.to_venue === 'bybit' && e.http_status === 418),
    'FEED_FAILOVER audit record must log binance_fapi (418) -> bybit'
  );

  // 3. Order-book depth failover on HTTP 418
  const ob = await fetchLiveOrderBookFill('ETHUSDT', 'BUY', 200, mockFetchJson);
  assert.ok(ob && ob.source === 'BYBIT_LINEAR_DEPTH25' && ob.fillPrice > 100, 'Order-book depth must fail over to Bybit');

  // 4. #57 V6B_CHAMPION_SHADOW equity bug fix (realizedPnlUsd -> A-Lab equity)
  ctrl.engine._recordClosedTrade({
    ts: nowMs,
    symbol: 'ETHUSDT',
    side: 'LONG',
    bucket: 'CALM_L',
    exitReason: 'TP',
    entryPrice: 3000,
    exitPrice: 3750,
    notionalUsd: 50,
    netRetPct: 24.6,
    pnlUsd: 12.3,
    rtFrictionBps: 80
  });
  const alabBook = ctrl.getALabPayload().books.V6B_CHAMPION_SHADOW;
  assert.equal(alabBook.equity, 1012.3, 'Row #57 equity must reflect realizedPnlUsd immediately');
  assert.equal(alabBook.roiPct, 1.23, 'Row #57 ROI must reflect realizedPnlUsd immediately');
  assert.equal(alabBook.closedCount, 1);
  assert.equal(alabBook.winRatePct, 100);

  // 5. Unified /api/diagnostics checks (stale-bar + bucket friction warn + HTTP 418)
  ctrl.engine.lastProcessedCloseTime = nowMs - 20 * 60_000; // 20m ago -> STALE (>16m)
  const diag = buildSystemDiagnostics({
    v6bController: ctrl,
    dataDir: path.resolve('data'),
    nowMs
  });
  assert.equal(diag.v6b.status, 'STALE', 'Diagnostics must flag STALE when last bar > 16m old');
  assert.equal(diag.v6b.bucketDrift.CALM_L.status, 'FRICTION_WARN', 'CALM_L 80 bps must trigger FRICTION_WARN (>=75 bps)');
  assert.ok(diag.alerts.some((a) => a.code === 'STALE'));
  assert.ok(diag.alerts.some((a) => a.code === 'BUCKET_FRICTION_WARN'));
  assert.ok(diag.alerts.some((a) => a.code === 'HTTP_418'));
  assert.ok(diag.fleet.totalRunners > 0, 'Fleet health must scan data/paper_trades_*.json');

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('ALL_FAILOVER_AND_DIAGNOSTICS_TESTS_PASS', {
    activeFeedVenue: ctrl.activeFeedVenue,
    warmedSymbols: ctrl.warmedSymbols.size,
    binance418s: ctrl.feedStats.binance_fapi.http418,
    alabEquity: alabBook.equity,
    diagStatus: diag.overallStatus,
    alertCodes: diag.alerts.map((a) => a.code),
    fleetRunners: diag.fleet.totalRunners
  });
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
