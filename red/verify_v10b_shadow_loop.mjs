/**
 * Offline Integration Verification Suite for Wired `src/engine/v10bShadowLoop.js`
 * Strictly offline (zero network calls, zero live HTTP servers).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  V10bShadowLoopController,
  buildV10bEuphoriaS4Candidate,
  computeCausalAtr14
} from '../src/engine/v10bShadowLoop.js';
import { M1_MS, M15_MS } from '../red/v10UnifiedEngine.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v10b-shadow-loop-test-'));
const stateFile = path.join(tmpDir, 'v10b_unified_state.json');
const auditFile = path.join(tmpDir, 'v10b_execution_audit.jsonl');

function makeFlatBars(count, basePrice, startTs, stepMs = M15_MS, volUsd = 250_000) {
  const bars = [];
  for (let i = 0; i < count; i++) {
    const openTime = startTs + i * stepMs;
    const p = basePrice;
    bars.push({
      time: openTime,
      openTime,
      closeTime: openTime + stepMs - 1,
      open: p,
      high: p * 1.005,
      low: p * 0.995,
      close: p,
      volume: volUsd / p,
      quoteVolume: volUsd
    });
  }
  return bars;
}

const silentLogger = { log: () => {}, warn: () => {}, error: () => {} };

async function runTests() {
  console.log('Running Wired V10-B Shadow Loop Offline Integration Suite...');

  // 1. Controller initialization & safety locks
  const ctrl = new V10bShadowLoopController({
    stateFilePath: stateFile,
    auditLogPath: auditFile,
    logger: silentLogger
  });
  assert.equal(ctrl.engine.LIVE_TRADING, false, 'LIVE_TRADING must be hard-locked false');
  assert.equal(ctrl.engine.mode, 'PAPER_SANDBOX', 'Mode must be PAPER_SANDBOX');
  assert.ok(ctrl.engine.model, 'v6bModelArtifact latest_live must load cleanly');
  assert.equal(ctrl.pokerModelLoaded, true, 'poker8ModelArtifact.json must load cleanly');
  const initRes = await ctrl.initAndWarmup({ skipNetworkWarmup: true });
  assert.equal(initRes.restored, false);
  assert.ok(fs.existsSync(stateFile), 'Fresh state file should be written atomically');
  console.log('  [PASS] Safety locks, model artifacts (ML + Poker-8), and fresh atomic state init');

  // 2. EUPHORIA_S4 causal candidate builder
  const baseTs = Date.UTC(2026, 11, 30, 0, 0, 0);
  const s4Bars = makeFlatBars(210, 100, baseTs, M15_MS, 200_000);
  // Ramp last 96 bars +20% and stall last 3 bars
  for (let i = 114; i < 207; i++) {
    const px = 100 + ((i - 114) / 92) * 22;
    s4Bars[i].open = px;
    s4Bars[i].high = px * 1.01;
    s4Bars[i].low = px * 0.99;
    s4Bars[i].close = px;
  }
  s4Bars[207].close = 122; s4Bars[207].high = 123; s4Bars[207].low = 121;
  s4Bars[208].close = 121; s4Bars[208].high = 122; s4Bars[208].low = 120;
  s4Bars[209].close = 120; s4Bars[209].high = 121; s4Bars[209].low = 119; // close[k] < close[k-3]

  const atr14 = computeCausalAtr14(s4Bars);
  assert.ok(atr14 > 0, 'Causal ATR14 must be positive');
  const s4Cand = buildV10bEuphoriaS4Candidate({
    symbol: 'EUPHUSDT',
    closedBars15m: s4Bars,
    fundingRate: 0.0020, // +20 bps >= +15 bps floor
    warmupMinBars: 200
  });
  assert.ok(s4Cand && s4Cand.leg === 'EUPHORIA_S4', 'Should build valid EUPHORIA_S4 candidate');
  assert.equal(
    buildV10bEuphoriaS4Candidate({ symbol: 'BTCUSDT', closedBars15m: s4Bars, fundingRate: 0.0020, warmupMinBars: 200 }),
    null,
    'BTCUSDT must be excluded from EUPHORIA_S4'
  );
  assert.equal(
    buildV10bEuphoriaS4Candidate({ symbol: 'EUPHUSDT', closedBars15m: s4Bars, fundingRate: 0.0010, warmupMinBars: 200 }),
    null,
    'Funding < +15 bps must be rejected'
  );
  console.log('  [PASS] EUPHORIA_S4 causal candidate builder enforces +15 bps floor, stall, and BTC exclusion');

  // 3. 15m Closed-Bar Processing + Idempotency + EX1 & S4-1M-Q5 placement
  const btcBars = makeFlatBars(210, 90_000, baseTs, M15_MS, 50_000_000);
  // Simulate deep BTC flush (-6% over 4h)
  for (let i = 194; i < 210; i++) {
    const px = 90_000 * (1 - 0.06 * ((i - 193) / 16));
    btcBars[i].open = px; btcBars[i].high = px * 1.002; btcBars[i].low = px * 0.998; btcBars[i].close = px;
  }
  const barCloseTs = btcBars[btcBars.length - 1].openTime + M15_MS;
  const barsBySymbol = new Map([
    ['EUPHUSDT', s4Bars[s4Bars.length - 1]],
    ['ALT1USDT', { open: 10, high: 10.1, low: 9.9, close: 10 }]
  ]);

  // Inject an S4 candidate + a direct INV8H candidate
  const res1 = await ctrl.processClosedBarPayload({
    barCloseTs,
    btcClosed15m: btcBars,
    barsBySymbol,
    candidates: [
      s4Cand,
      {
        symbol: 'ALT1USDT',
        leg: 'INV8H_REVERSAL',
        code: 'STRONG_SHORT',
        signalClose: 10,
        qv24Usd: 20_000_000,
        atrFrac: 0.02,
        rawSl: 0.08,
        tp2D: 0.16
      }
    ]
  });
  assert.equal(res1.skipped, false, 'First closed 15m bar must process');
  assert.equal(ctrl.engine.pendingLimits.length, 2, 'Both EUPHORIA_S4 and INV8H_REVERSAL limits should be resting');

  // Duplicate bar close must be skipped cleanly
  const dupRes = await ctrl.processClosedBarPayload({
    barCloseTs,
    btcClosed15m: btcBars,
    barsBySymbol,
    candidates: []
  });
  assert.equal(dupRes.skipped, true, 'Duplicate bar close must be skipped');
  console.log('  [PASS] 15m closed-bar idempotency & multi-leg limit placement');

  // 4. 1-Minute Chronological Replay drives S4-1M-Q5 fill & TP-Q5 Maker exit
  const s4Ord = ctrl.engine.pendingLimits.find((o) => o.symbol === 'EUPHUSDT');
  assert.ok(s4Ord, 'EUPHORIA_S4 pending limit must exist');
  const m1Ts1 = barCloseTs + M1_MS;
  const m1Ts2 = barCloseTs + 2 * M1_MS;
  const m1Ts3 = barCloseTs + 3 * M1_MS;

  // Minute 1: touch within 3 bps (must NOT fill)
  // Minute 2: clear >= 5 bps (must fill Maker SHORT)
  // Minute 3: clear TP-Q5 (-20% - 5 bps) (must close TP_MAKER with 5 bps exit fee)
  const expectedTp = s4Ord.limitPrice * 0.80;
  const m1Replay = ctrl.processClosed1mPayload(new Map([
    ['EUPHUSDT', [
      { openTime: m1Ts1 - M1_MS, closeTime: m1Ts1, open: s4Ord.limitPrice, high: s4Ord.limitPrice * 1.0003, low: s4Ord.limitPrice * 0.999, close: s4Ord.limitPrice },
      { openTime: m1Ts2 - M1_MS, closeTime: m1Ts2, open: s4Ord.limitPrice, high: s4Ord.limitPrice * 1.0008, low: s4Ord.limitPrice * 0.998, close: s4Ord.limitPrice * 0.999 },
      { openTime: m1Ts3 - M1_MS, closeTime: m1Ts3, open: s4Ord.limitPrice * 0.95, high: s4Ord.limitPrice * 0.96, low: expectedTp * 0.9990, close: expectedTp * 0.9992 }
    ]]
  ]));
  assert.equal(m1Replay.minutesReplayed, 3);
  assert.equal(ctrl.engine.stats.s4Maker1mFills, 1, 'S4-1M-Q5 must fill on minute 2 (>= 5 bps)');
  assert.equal(ctrl.engine.stats.makerTpFills, 1, 'TP-Q5 must exit TP_MAKER on minute 3 (>= 5 bps)');
  assert.equal(ctrl.engine.closedTrades.length, 1);
  assert.equal(ctrl.engine.closedTrades[0].exitReason, 'TP_MAKER');
  console.log('  [PASS] 1m chronological replay drives S4-1M-Q5 Maker fill & TP-Q5 Maker exit');

  // 5. Scorecard & A-Lab Payload Shapes + Crash Recovery Persistence
  const sc = ctrl.getScorecard();
  assert.equal(sc.LIVE_TRADING, false);
  assert.equal(sc.schemaVersion, 'v10-b-unified-1');
  assert.equal(sc.exposure.maxGrossPct, 150);
  assert.equal(sc.exposure.maxNetSidePct, 100);
  assert.ok(sc.equityUsd > 1000, 'Winning TP_MAKER trade should increase equity');

  const alab = ctrl.getALabPayload();
  assert.ok(alab.books.V10B_UNIFIED_SHADOW, 'A-Lab payload must expose V10B_UNIFIED_SHADOW');

  // Crash recovery check: fresh controller loads exact state from disk
  const ctrl2 = new V10bShadowLoopController({
    stateFilePath: stateFile,
    auditLogPath: auditFile,
    logger: silentLogger
  });
  const rec = await ctrl2.initAndWarmup({ skipNetworkWarmup: true });
  assert.equal(rec.restored, true, 'Second controller must restore persisted state');
  assert.equal(ctrl2.engine.closedTrades.length, 1);
  assert.equal(ctrl2.engine.pendingLimits.length, 1, 'Remaining INV8H limit must survive restart');
  console.log('  [PASS] Scorecard, A-Lab payload, and atomic crash-recovery reload');

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('\nALL 5/5 WIRED V10-B SHADOW LOOP INTEGRATION TESTS PASSED.');
}

runTests().catch((err) => {
  console.error('INTEGRATION TEST FAILED:', err);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
});
