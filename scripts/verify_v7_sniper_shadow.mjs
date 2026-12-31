import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  V6bLiveLoopController,
  getV6bLiveController,
  getV7SniperController
} from '../src/engine/v6bLiveLoop.js';
import { buildSystemDiagnostics } from '../src/engine/diagnosticsEngine.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v7-sniper-test-'));
const silentLogger = { log() {}, warn() {}, error() {} };

function makeClosedBars(count, basePrice = 100, startTs = Date.now() - 250 * 900_000) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const openTime = startTs + i * 900_000;
    out.push({
      time: openTime,
      openTime,
      closeTime: openTime + 899_999,
      open: basePrice,
      high: basePrice * 1.005,
      low: basePrice * 0.995,
      close: basePrice,
      volume: 1000,
      quoteVolume: 1000 * basePrice
    });
  }
  return out;
}

async function run() {
  // 1. Verify singletons have strictly isolated state & audit files and LIVE_TRADING === false
  const s57 = getV6bLiveController();
  const s58 = getV7SniperController();
  assert.notEqual(s57, s58, '#57 and #58 must be distinct controller instances');
  assert.notEqual(s57.stateFilePath, s58.stateFilePath, '#57 and #58 must use separate state files');
  assert.notEqual(s57.auditLogPath, s58.auditLogPath, '#57 and #58 must use separate audit logs');
  assert.equal(path.basename(s58.stateFilePath), 'v7_sniper_state.json');
  assert.equal(path.basename(s58.auditLogPath), 'v7_sniper_execution_audit.jsonl');
  assert.equal(s57.engine.LIVE_TRADING, false);
  assert.equal(s58.engine.LIVE_TRADING, false);
  assert.equal(s57.engine.disableCalmL, false);
  assert.equal(s58.engine.disableCalmL, true);
  assert.equal(s57.engine.minSqBleedVolUsd, 5_000_000, '#57 must keep $5M SQ_BLEED floor');
  assert.equal(s58.engine.minSqBleedVolUsd, 10_000_000, '#58 must enforce $10M SQ_BLEED floor');
  assert.deepEqual(s58.engine.sizing, { FLUSH_L: 1.0, CALM_L: 0, SQ_BLEED: 1.5 });

  // 2. Side-by-side execution test in isolated temp files
  const ctrl57 = new V6bLiveLoopController({
    rootDir: process.cwd(),
    stateFilePath: path.join(tmpDir, 'v6b_state.json'),
    auditLogPath: path.join(tmpDir, 'v6b_audit.jsonl'),
    logger: silentLogger
  });
  const ctrl58 = new V6bLiveLoopController({
    rootDir: process.cwd(),
    stateFilePath: path.join(tmpDir, 'v7_sniper_state.json'),
    auditLogPath: path.join(tmpDir, 'v7_sniper_audit.jsonl'),
    engineTag: 'v7-A2',
    alabBookId: 'V7_SNIPER_SHADOW',
    alabBookLabel: '#58 V7_SNIPER_SHADOW (v7-A2)',
    alabBookRules: 'FLUSH_L 1.0x Mkt + SQ_BLEED 1.5x Mkt (CALM_L Disabled) · 10s · Uncapped · Pace2 · PAPER_SANDBOX',
    logger: silentLogger,
    engineOptions: {
      LIVE_TRADING: false,
      disableCalmL: true,
      minSqBleedVolUsd: 10_000_000,
      engineLabel: 'v7-A2',
      maxSlots: 10,
      pace2MaxPer4h: 2,
      sizing: { FLUSH_L: 1.0, CALM_L: 0, SQ_BLEED: 1.5 }
    }
  });

  await ctrl57.initAndWarmup({ skipNetworkWarmup: true });
  await ctrl58.initAndWarmup({ skipNetworkWarmup: true });

  // Construct a guaranteed Top25% LONG feature vector (high positive z-score on key features)
  const strongLongFeatures = {};
  const model = ctrl58.engine.model;
  for (let i = 0; i < model.features.length; i++) {
    const f = model.features[i];
    const w = model.ridge.weights[i];
    strongLongFeatures[f] = model.ridge.mu[i] + (w >= 0 ? 2.5 : -2.5) * model.ridge.sd[i];
  }

  const btcCalm = makeClosedBars(210, 100_000);
  const barCloseCalm = btcCalm[btcCalm.length - 1].openTime + 900_000;
  const calmCands = [
    { symbol: 'SOLUSDT', side: 'LONG', signalClose: 150, qv24Usd: 7_000_000, features: strongLongFeatures },
    { symbol: 'THINUSDT', side: 'SQ_BLEED', signalClose: 5, qv24Usd: 7_000_000, features: strongLongFeatures },
    { symbol: 'AVAXUSDT', side: 'SQ_BLEED', signalClose: 30, qv24Usd: 12_000_000, features: strongLongFeatures }
  ];

  // Process CALM bar on both engines
  await ctrl57.processClosedBarPayload({
    barCloseTs: barCloseCalm,
    btcClosed15m: btcCalm,
    barsBySymbol: new Map(),
    candidates: calmCands
  });
  await ctrl58.processClosedBarPayload({
    barCloseTs: barCloseCalm,
    btcClosed15m: btcCalm,
    barsBySymbol: new Map(),
    candidates: calmCands
  });

  // #57 places CALM_L pending stop + BOTH SQ_BLEED ($7M THINUSDT and $12M AVAXUSDT)
  assert.equal(ctrl57.engine.pendingStops.length, 1, '#57 should place 1 CALM_L pending stop in calm regime');
  assert.ok(ctrl57.engine.openPositions.some((p) => p.symbol === 'THINUSDT'), '#57 must still allow $7M SQ_BLEED');
  assert.ok(ctrl57.engine.openPositions.some((p) => p.symbol === 'AVAXUSDT'), '#57 must allow $12M SQ_BLEED');

  // #58 skips CALM_L AND blocks $7M THINUSDT SQ_BLEED, filling ONLY $12M AVAXUSDT SQ_BLEED at 1.5x
  assert.equal(ctrl58.engine.pendingStops.length, 0, '#58 must NEVER place CALM_L pending stops');
  assert.equal(ctrl58.engine.openPositions.length, 1, '#58 should fill ONLY >=$10M SQ_BLEED in calm regime');
  assert.equal(ctrl58.engine.openPositions[0].symbol, 'AVAXUSDT', '#58 must block $7M THINUSDT and fill $12M AVAXUSDT');
  assert.equal(ctrl58.engine.openPositions[0].bucket, 'SQ_BLEED');
  assert.equal(ctrl58.engine.openPositions[0].notionalUsd, 150, '#58 SQ_BLEED must be 1.5x ($150)');

  // Process BTC FLUSH bar (BTC 4h < -3.0%) on #58 -> must fill FLUSH_L at 1.0x ($100)
  const btcFlush = makeClosedBars(210, 100_000, barCloseCalm - 209 * 900_000);
  btcFlush[btcFlush.length - 1].close = 95_000; // -5% 4h drop -> is_btc_flush === true
  const barCloseFlush = btcFlush[btcFlush.length - 1].openTime + 900_000;
  await ctrl58.processClosedBarPayload({
    barCloseTs: barCloseFlush,
    btcClosed15m: btcFlush,
    barsBySymbol: new Map(),
    candidates: [{ symbol: 'ETHUSDT', side: 'LONG', signalClose: 3000, features: strongLongFeatures }]
  });

  assert.equal(ctrl58.engine.openPositions.length, 2, '#58 should fill FLUSH_L during BTC flush');
  const flushPos = ctrl58.engine.openPositions.find((p) => p.symbol === 'ETHUSDT');
  assert.ok(flushPos, 'ETHUSDT FLUSH_L position must exist');
  assert.equal(flushPos.bucket, 'FLUSH_L');
  assert.equal(flushPos.notionalUsd, 100, '#58 FLUSH_L must be 1.0x ($100)');

  // 3. Verify isolated state files & A-Lab equity wiring (stats.realizedPnlUsd)
  ctrl58.engine.stats.realizedPnlUsd = 42.5;
  await ctrl58.engine.saveStateAtomic(ctrl58.stateFilePath);
  const alab58 = ctrl58.getALabPayload().books.V7_SNIPER_SHADOW;
  const alab57 = ctrl57.getALabPayload().books.V6B_CHAMPION_SHADOW;
  assert.equal(alab58.equity, 1042.5, '#58 A-Lab equity must reflect stats.realizedPnlUsd');
  assert.equal(alab57.equity, 1000, '#57 A-Lab equity must remain untouched by #58');

  // 4. Verify /api/diagnostics includes both v6b and v7 with exact 242 bps FLUSH_L / 123 bps SQ_BLEED ceilings
  ctrl57.warmedUp = true;
  ctrl58.warmedUp = true;
  const diag = buildSystemDiagnostics({
    v6bController: ctrl57,
    v7Controller: ctrl58,
    dataDir: tmpDir,
    nowMs: barCloseFlush + 60_000
  });
  assert.ok(diag.v6b && diag.v7, 'Diagnostics must include both v6b and v7');
  assert.equal(diag.v7.bucketDrift.FLUSH_L.ceilingBps, 242);
  assert.equal(diag.v7.bucketDrift.SQ_BLEED.ceilingBps, 132);
  assert.equal(diag.v7.disableCalmL, true);
  assert.equal(diag.v7.LIVE_TRADING, false);

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('ALL V7_SNIPER_SHADOW (#58) VERIFICATION CHECKS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
