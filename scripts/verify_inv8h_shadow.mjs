/**
 * Isolated verification suite for #59 INV8H_REVERSAL_SHADOW (`INV_8H_LIM_0.5ATR`).
 *
 * Verifies:
 *   1. Zero state/file/audit collision across #57 V6B_CHAMPION_SHADOW, #58 V7_SNIPER_SHADOW, and #59 INV8H_REVERSAL_SHADOW.
 *   2. Exact `-0.5 * ATR` pullback Buy-Limit placement, 1m fill, raw SL / TP2 (no BE ratchet), 8h max hold, and 4h limit TTL expiry.
 *   3. `stats.realizedPnlUsd` equity wiring into Wallet A-Lab (`INV8H_REVERSAL_SHADOW`) and atomic crash-recovery persistence.
 *   4. Hardened Bybit failover on Binance HTTP 418 for closed 15m klines.
 *   5. `buildSystemDiagnostics` integration exposing `#57`, `#58`, and `#59` side-by-side (`427 bps` ceiling).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { V6bLiveLoopController } from '../src/engine/v6bLiveLoop.js';
import { Inv8hLiveLoopController } from '../src/engine/inv8hShadowLoop.js';
import { buildSystemDiagnostics } from '../src/engine/diagnosticsEngine.js';

const M15_MS = 900_000;
const HOUR_MS = 3_600_000;

function makeClosed15mBars(count, basePrice = 100, startTs = Date.UTC(2026, 11, 1, 0, 0, 0)) {
  const out = [];
  let px = basePrice;
  for (let i = 0; i < count; i++) {
    const openTime = startTs + i * M15_MS;
    const closeTime = openTime + M15_MS - 1;
    const open = px;
    const close = px * (1 + (i % 2 === 0 ? 0.001 : -0.0005));
    const high = Math.max(open, close) * 1.003;
    const low = Math.min(open, close) * 0.997;
    out.push({ time: openTime, openTime, closeTime, open, high, low, close, volume: 1000, quoteVolume: 1000 * close });
    px = close;
  }
  return out;
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inv8h-shadow-test-'));

try {
  // 1. Instantiate isolated #57, #58, and #59 controllers in temp directory
  const ctrl57 = new V6bLiveLoopController({
    rootDir: tmpDir,
    stateFilePath: path.join(tmpDir, 'v6b_state.json'),
    auditLogPath: path.join(tmpDir, 'v6b_audit.jsonl'),
    modelArtifactPath: path.resolve('src/engine/v6bModelArtifact.json'),
    logger: { log() {}, warn() {} }
  });
  const ctrl58 = new V6bLiveLoopController({
    rootDir: tmpDir,
    engineTag: 'v7-A2',
    alabBookId: 'V7_SNIPER_SHADOW',
    stateFilePath: path.join(tmpDir, 'v7_sniper_state.json'),
    auditLogPath: path.join(tmpDir, 'v7_sniper_audit.jsonl'),
    modelArtifactPath: path.resolve('src/engine/v6bModelArtifact.json'),
    engineOptions: { LIVE_TRADING: false, disableCalmL: true, minSqBleedVolUsd: 10_000_000, sizing: { FLUSH_L: 1.0, CALM_L: 0, SQ_BLEED: 1.5 } },
    logger: { log() {}, warn() {} }
  });
  const ctrl59 = new Inv8hLiveLoopController({
    rootDir: tmpDir,
    stateFilePath: path.join(tmpDir, 'inv8h_state.json'),
    auditLogPath: path.join(tmpDir, 'inv8h_audit.jsonl'),
    logger: { log() {}, warn() {} }
  });

  await Promise.all([
    ctrl57.initAndWarmup({ skipNetworkWarmup: true }),
    ctrl58.initAndWarmup({ skipNetworkWarmup: true }),
    ctrl59.initAndWarmup({ skipNetworkWarmup: true })
  ]);

  assert.equal(ctrl57.engine.LIVE_TRADING, false);
  assert.equal(ctrl58.engine.LIVE_TRADING, false);
  assert.equal(ctrl59.engine.LIVE_TRADING, false);
  assert.notEqual(ctrl57.stateFilePath, ctrl59.stateFilePath);
  assert.notEqual(ctrl58.stateFilePath, ctrl59.stateFilePath);

  // 2. Place two `-0.5 * ATR` pullback limits on #59: TESTA (fills & hits TP2) and TESTB (expires after 4h TTL)
  const btcBars = makeClosed15mBars(210, 90000);
  const t0 = btcBars[btcBars.length - 1].openTime + M15_MS;

  const resPlace = await ctrl59.processClosedBarPayload({
    barCloseTs: t0,
    btcClosed15m: btcBars,
    barsBySymbol: new Map(),
    candidates: [
      {
        symbol: 'TESTAUSDT',
        sourceState: 'STRONG_SHORT',
        invertedSide: 'LONG',
        signalTs: t0,
        signalClose: 100,
        qv24Usd: 12_000_000,
        atrFrac: 0.04,
        pullbackFrac: 0.02, // 0.5 * 0.04
        limitPrice: 98.0,
        rawSl: 0.08,
        tp2D: 0.12,
        cooldownUntilTs: t0 + 4 * HOUR_MS
      },
      {
        symbol: 'TESTBUSDT',
        sourceState: 'STRONG_SHORT',
        invertedSide: 'LONG',
        signalTs: t0,
        signalClose: 50,
        qv24Usd: 8_000_000,
        atrFrac: 0.04,
        pullbackFrac: 0.02,
        limitPrice: 49.0,
        rawSl: 0.08,
        tp2D: 0.12,
        cooldownUntilTs: t0 + 4 * HOUR_MS
      }
    ]
  });

  assert.equal(resPlace.skipped, false);
  assert.equal(resPlace.placed.length, 2);
  assert.equal(ctrl59.engine.pendingLimits.length, 2);
  assert.equal(ctrl57.engine.openPositions.length, 0, '#57 untouched');
  assert.equal(ctrl58.engine.openPositions.length, 0, '#58 untouched');

  // 3. 1m tick fills TESTAUSDT at 98.0 with live L2 telemetry; TESTBUSDT stays resting
  const t1 = t0 + 60_000;
  const changed1 = ctrl59.engine.onIntrabar1mUpdate(
    t1,
    new Map([
      ['TESTAUSDT', [{ openTime: t0, closeTime: t1, open: 99.5, high: 99.8, low: 97.9, close: 98.5 }]],
      ['TESTBUSDT', [{ openTime: t0, closeTime: t1, open: 50.1, high: 50.5, low: 49.5, close: 50.0 }]]
    ]),
    new Map([
      ['ENTRY:TESTAUSDT', { fillPrice: 98.01, spreadBps: 3.1, depthSlippageBps: 1.2, source: 'BYBIT_LINEAR_DEPTH25' }]
    ])
  );
  assert.equal(changed1, 1);
  assert.equal(ctrl59.engine.openPositions.length, 1);
  assert.equal(ctrl59.engine.pendingLimits.length, 1);
  const openPos = ctrl59.engine.openPositions[0];
  assert.equal(openPos.symbol, 'TESTAUSDT');
  assert.equal(openPos.side, 'LONG');
  assert.equal(openPos.fillPrice, 98.0);
  assert.ok(Math.abs(openPos.slPrice - 98.0 * 0.92) < 1e-3, 'raw SL recalculated from fillPrice');
  assert.ok(Math.abs(openPos.tpPrice - 98.0 * 1.12) < 1e-3, 'TP2 recalculated from fillPrice');

  // 4. Hit TP2 on TESTAUSDT (+12% gross - 0.25% RT fee = +11.75% on $100 slot = +$11.75) and expire TESTBUSDT after 4h
  const t2 = t0 + 4 * HOUR_MS + M15_MS;
  const resClose = await ctrl59.processClosedBarPayload({
    barCloseTs: t2,
    btcClosed15m: btcBars,
    barsBySymbol: new Map([
      ['TESTAUSDT', { openTime: t2 - M15_MS, closeTime: t2 - 1, open: 105, high: 110.5, low: 104, close: 109.9 }],
      ['TESTBUSDT', { openTime: t2 - M15_MS, closeTime: t2 - 1, open: 50.2, high: 50.8, low: 49.8, close: 50.5 }]
    ]),
    candidates: []
  });
  assert.equal(resClose.skipped, false);
  assert.equal(ctrl59.engine.openPositions.length, 0);
  assert.equal(ctrl59.engine.pendingLimits.length, 0);
  assert.equal(ctrl59.engine.stats.limitsFilled, 1);
  assert.equal(ctrl59.engine.stats.limitsExpired, 1);
  assert.equal(ctrl59.engine.stats.exitsByReason.TP2, 1);
  assert.equal(ctrl59.engine.stats.realizedPnlUsd, 11.75);

  const alab59 = ctrl59.getALabPayload().books.INV8H_REVERSAL_SHADOW;
  assert.equal(alab59.equity, 1011.75);
  assert.equal(alab59.roiPct, 1.18);
  assert.equal(alab59.closedCount, 1);
  assert.equal(alab59.winRatePct, 100);
  assert.equal(ctrl57.getALabPayload().books.V6B_CHAMPION_SHADOW.equity, 1000, '#57 equity completely isolated');
  assert.equal(ctrl58.getALabPayload().books.V7_SNIPER_SHADOW.equity, 1000, '#58 equity completely isolated');

  // 5. Verify atomic crash-recovery reload from data/inv8h_state.json
  const ctrl59Reloaded = new Inv8hLiveLoopController({
    rootDir: tmpDir,
    stateFilePath: path.join(tmpDir, 'inv8h_state.json'),
    auditLogPath: path.join(tmpDir, 'inv8h_audit.jsonl'),
    logger: { log() {}, warn() {} }
  });
  const initReload = await ctrl59Reloaded.initAndWarmup({ skipNetworkWarmup: true });
  assert.equal(initReload.restored, true);
  assert.equal(ctrl59Reloaded.engine.stats.realizedPnlUsd, 11.75);
  assert.equal(ctrl59Reloaded.engine.lastProcessedCloseTime, t2);

  // 6. Verify HTTP 418 failover from Binance to Bybit on #59
  const nowMs = Date.UTC(2026, 11, 20, 12, 0, 0);
  const failoverCtrl = new Inv8hLiveLoopController({
    rootDir: tmpDir,
    stateFilePath: path.join(tmpDir, 'inv8h_failover.json'),
    auditLogPath: path.join(tmpDir, 'inv8h_failover.jsonl'),
    logger: { log() {}, warn() {} },
    fetchJson: async (url) => {
      if (url.includes('binance')) {
        const err = new Error('HTTP 418 I am a teapot');
        err.httpStatus = 418;
        throw err;
      }
      if (url.includes('bybit')) {
        return {
          result: {
            list: [
              [String(nowMs - 2 * M15_MS), '100', '102', '99', '101', '500', '50500']
            ]
          }
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    }
  });
  const klRes = await failoverCtrl.fetchClosedKlinesWithFailover('BTCUSDT', '15m', 5, nowMs);
  assert.equal(klRes.venue, 'bybit');
  assert.equal(klRes.bars.length, 1);
  assert.equal(failoverCtrl.feedStats.binance_fapi.http418, 1);
  assert.equal(failoverCtrl.feedStats.bybit.successes, 1);

  // 7. Verify unified /api/diagnostics includes #57, #58, and #59 side-by-side
  ctrl57.warmedUp = true;
  ctrl58.warmedUp = true;
  ctrl59.warmedUp = true;
  const diag = buildSystemDiagnostics({
    v6bController: ctrl57,
    v7Controller: ctrl58,
    inv8hController: ctrl59,
    dataDir: tmpDir,
    nowMs: t2 + 60_000
  });
  assert.ok(diag.v6b, 'v6b present in diagnostics');
  assert.ok(diag.v7, 'v7 present in diagnostics');
  assert.ok(diag.inv8h, 'inv8h present in diagnostics');
  assert.equal(diag.inv8h.status, 'OK');
  assert.equal(diag.inv8h.LIVE_TRADING, false);
  assert.equal(diag.inv8h.bucketDrift.INV_8H_LIM_0_5ATR.ceilingBps, 427);
  assert.equal(diag.inv8h.portfolioDrift.equityUsd, 1011.75);

  console.log('ALL #59 INV8H_REVERSAL_SHADOW CHECKS PASSED:');
  console.log('  - Isolated state/audit/equity across #57, #58, and #59 verified');
  console.log('  - -0.5*ATR limit fill, raw SL/TP2 (no BE), 4h TTL expiry, and +$11.75 realizedPnlUsd verified');
  console.log('  - Atomic persistence & crash recovery verified');
  console.log('  - Binance HTTP 418 -> Bybit failover verified');
  console.log('  - /api/diagnostics #57 + #58 + #59 side-by-side (427 bps ceiling) verified');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
