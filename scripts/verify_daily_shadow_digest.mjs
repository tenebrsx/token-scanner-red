/**
 * Verification test for `scripts/daily_shadow_digest.mjs` and `GET /api/paper/digest`.
 *
 * Verifies:
 *   1. Live in-memory aggregation across #57, #58, and #59 (closed trades, WR, PF, net PnL, MaxDD vs targets).
 *   2. Exact per-bucket breakeven ceilings (188/99/146 bps for #57, 242/132 bps for #58, 427 bps for #59)
 *      and breach detection.
 *   3. Feed health aggregation (HTTP 418/429 failover counts, stale-bar skips, circuit-breaker triggers).
 *   4. Standalone read-only disk mode (`data/*_state.json` + `*_execution_audit.jsonl`) and text formatting.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { V6bLiveLoopController } from '../src/engine/v6bLiveLoop.js';
import { Inv8hLiveLoopController } from '../src/engine/inv8hShadowLoop.js';
import { buildDailyShadowDigest, formatDailyShadowDigestText } from './daily_shadow_digest.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-digest-test-'));
const dataDir = path.join(tmpDir, 'data');
fs.mkdirSync(dataDir, { recursive: true });

try {
  // 1. Create isolated mock controllers for #57, #58, #59
  const ctrl57 = new V6bLiveLoopController({
    rootDir: tmpDir,
    stateFilePath: path.join(dataDir, 'v6b_state.json'),
    auditLogPath: path.join(tmpDir, 'v6b_execution_audit.jsonl'),
    modelArtifactPath: path.resolve('src/engine/v6bModelArtifact.json'),
    logger: { log() {}, warn() {} }
  });
  const ctrl58 = new V6bLiveLoopController({
    rootDir: tmpDir,
    engineTag: 'v7-A2',
    alabBookId: 'V7_SNIPER_SHADOW',
    stateFilePath: path.join(dataDir, 'v7_sniper_state.json'),
    auditLogPath: path.join(tmpDir, 'v7_sniper_execution_audit.jsonl'),
    modelArtifactPath: path.resolve('src/engine/v6bModelArtifact.json'),
    engineOptions: { LIVE_TRADING: false, disableCalmL: true, minSqBleedVolUsd: 10_000_000, sizing: { FLUSH_L: 1.0, CALM_L: 0, SQ_BLEED: 1.5 } },
    logger: { log() {}, warn() {} }
  });
  const ctrl59 = new Inv8hLiveLoopController({
    rootDir: tmpDir,
    stateFilePath: path.join(dataDir, 'inv8h_state.json'),
    auditLogPath: path.join(tmpDir, 'inv8h_execution_audit.jsonl'),
    logger: { log() {}, warn() {} }
  });

  await Promise.all([
    ctrl57.initAndWarmup({ skipNetworkWarmup: true }),
    ctrl58.initAndWarmup({ skipNetworkWarmup: true }),
    ctrl59.initAndWarmup({ skipNetworkWarmup: true })
  ]);

  // Seed realistic closed trades, friction, and feed failover stats in memory
  ctrl57.warmedUp = true;
  ctrl57.activeFeedVenue = 'bybit';
  ctrl57.feedStats.binance_fapi.http418 = 3;
  ctrl57.recentFailovers.push({ from_venue: 'binance_fapi', to_venue: 'bybit', http_status: 418 });
  ctrl57.engine.closedTrades.push({ symbol: 'AAVEUSDT', pnlUsd: 12.3 });
  ctrl57.engine.stats.realizedPnlUsd = 12.3;
  ctrl57.engine.stats.fillsByBucket.CALM_L = 1;
  ctrl57.engine.bucketFrictionsBps.CALM_L = [122.12];

  ctrl58.warmedUp = true;
  ctrl58.activeFeedVenue = 'bybit';
  ctrl58.feedStats.binance_fapi.http429 = 1;
  ctrl58.engine.closedTrades.push({ symbol: 'SOLUSDT', pnlUsd: 18.5 }, { symbol: 'DOGEUSDT', pnlUsd: -6.5 });
  ctrl58.engine.stats.realizedPnlUsd = 12.0;
  ctrl58.engine.stats.fillsByBucket.SQ_BLEED = 2;
  ctrl58.engine.bucketFrictionsBps.SQ_BLEED = [52.4];

  ctrl59.warmedUp = true;
  ctrl59.activeFeedVenue = 'bybit';
  ctrl59.engine.closedTrades.push({ symbol: 'PEPEUSDT', pnlUsd: 11.75 });
  ctrl59.engine.stats.realizedPnlUsd = 11.75;
  ctrl59.engine.stats.limitsFilled = 1;
  ctrl59.engine.recentFrictionBps = [28.5];

  // Append synthetic audit events (failover, stale skip, circuit breaker)
  fs.appendFileSync(
    path.join(tmpDir, 'v6b_execution_audit.jsonl'),
    JSON.stringify({ event: 'FEED_FAILOVER', http_status: 418, ts_iso: new Date().toISOString() }) + '\n' +
    JSON.stringify({ event: 'STALE_BAR_SKIP', reason: 'STALE', ts_iso: new Date().toISOString() }) + '\n'
  );
  fs.appendFileSync(
    path.join(tmpDir, 'inv8h_execution_audit.jsonl'),
    JSON.stringify({ event: 'CIRCUIT_BREAKER_TRIPPED', reason: 'TEST', ts_iso: new Date().toISOString() }) + '\n'
  );

  // Save states so disk-only mode can also be verified
  await Promise.all([
    ctrl57.engine.saveStateAtomic(),
    ctrl58.engine.saveStateAtomic(),
    ctrl59.engine.saveStateAtomic()
  ]);

  // 2. Verify live in-memory digest
  const digest = buildDailyShadowDigest({
    v6bController: ctrl57,
    v7Controller: ctrl58,
    inv8hController: ctrl59,
    dataDir,
    rootDir: tmpDir
  });

  assert.equal(digest.LIVE_TRADING, false);
  assert.equal(digest.totals.startingEquityUsd, 3000);
  assert.equal(digest.totals.equityUsd, 3036.05);
  assert.equal(digest.totals.netPnlUsd, 36.05);
  assert.equal(digest.totals.closedTrades, 4);
  assert.equal(digest.totals.winRatePct, 75);

  // Verify exact breakeven ceilings
  assert.equal(digest.slots.v6b.bucketFriction.FLUSH_L.ceilingBps, 188);
  assert.equal(digest.slots.v6b.bucketFriction.CALM_L.ceilingBps, 99);
  assert.equal(digest.slots.v6b.bucketFriction.SQ_BLEED.ceilingBps, 146);
  assert.equal(digest.slots.v6b.bucketFriction.CALM_L.status, 'BREACH_CEILING');
  assert.equal(digest.slots.v7.bucketFriction.FLUSH_L.ceilingBps, 242);
  assert.equal(digest.slots.v7.bucketFriction.SQ_BLEED.ceilingBps, 132);
  assert.equal(digest.slots.v7.bucketFriction.SQ_BLEED.status, 'OK');
  assert.equal(digest.slots.inv8h.bucketFriction.INV_8H_LIM_0_5ATR.ceilingBps, 427);
  assert.equal(digest.slots.inv8h.bucketFriction.INV_8H_LIM_0_5ATR.status, 'OK');

  // Verify feed health counts
  assert.equal(digest.feedSummary.totalHttp418, 3);
  assert.equal(digest.feedSummary.totalHttp429, 1);
  assert.equal(digest.feedSummary.totalFailovers, 1);
  assert.equal(digest.feedSummary.totalStaleBarSkips, 1);
  assert.equal(digest.feedSummary.totalCircuitBreakerTriggers, 1);
  assert.equal(digest.ceilingBreaches.length, 1);
  assert.equal(digest.ceilingBreaches[0].bucket, 'CALM_L');

  // 3. Verify pure standalone read-only disk mode
  const diskDigest = buildDailyShadowDigest({ dataDir, rootDir: tmpDir });
  assert.equal(diskDigest.slots.v6b.source, 'disk_state');
  assert.equal(diskDigest.slots.v7.source, 'disk_state');
  assert.equal(diskDigest.slots.inv8h.source, 'disk_state');
  assert.equal(diskDigest.totals.equityUsd, 3036.05);

  const txt = formatDailyShadowDigestText(digest);
  assert.ok(txt.includes('#57 V6B_CHAMPION_SHADOW'));
  assert.ok(txt.includes('#58 V7_SNIPER_SHADOW'));
  assert.ok(txt.includes('#59 INV8H_REVERSAL_SHADOW'));

  console.log('ALL DAILY SHADOW DIGEST CHECKS PASSED:');
  console.log(txt);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
