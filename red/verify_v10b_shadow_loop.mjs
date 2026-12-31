/**
 * Offline Integration Verification Suite for Wired `src/engine/v10bShadowLoop.js` (Slot #61 `v10-C`, 6 Legs)
 * Strictly offline (zero network calls, zero live HTTP servers).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  V10bShadowLoopController,
  V10cShadowLoopController,
  aggregateClosed1hBars,
  buildV10bEuphoriaS4Candidate,
  buildV10cFlipsAndSl48Candidate,
  computeCausalAtr14
} from '../src/engine/v10bShadowLoop.js';
import { M1_MS, M15_MS } from '../red/v10UnifiedEngine.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v10c-shadow-loop-test-'));
const stateFile = path.join(tmpDir, 'v10c_unified_state.json');
const auditFile = path.join(tmpDir, 'v10c_execution_audit.jsonl');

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
  console.log('Running Wired V10-C (#61) Shadow Loop Offline Integration Suite...');

  // 1. Controller initialization & safety locks
  assert.equal(V10cShadowLoopController, V10bShadowLoopController, 'V10cShadowLoopController alias must match');
  const ctrl = new V10cShadowLoopController({
    stateFilePath: stateFile,
    auditLogPath: auditFile,
    logger: silentLogger
  });
  assert.equal(ctrl.engineTag, 'v10-C');
  assert.equal(ctrl.alabBookId, 'V10C_UNIFIED_SHADOW');
  assert.equal(ctrl.engine.LIVE_TRADING, false, 'LIVE_TRADING must be hard-locked false');
  assert.equal(ctrl.engine.mode, 'PAPER_SANDBOX', 'Mode must be PAPER_SANDBOX');
  assert.ok(ctrl.engine.model, 'v6bModelArtifact latest_live must load cleanly');
  assert.equal(ctrl.pokerModelLoaded, true, 'poker8ModelArtifact.json must load cleanly');
  const initRes = await ctrl.initAndWarmup({ skipNetworkWarmup: true });
  assert.equal(initRes.restored, false);
  assert.ok(fs.existsSync(stateFile), 'Fresh state file should be written atomically');
  console.log('  [PASS] 1. Safety locks, v10-C metadata, model artifacts (ML + Poker-8), and atomic state init');

  // 2. Causal 1h aggregation excludes incomplete hours & enforces hour boundary
  const baseTs = Date.UTC(2026, 11, 30, 0, 0, 0); // aligned to 00:00 UTC
  const bars202 = makeFlatBars(202, 100, baseTs, M15_MS, 250_000); // 50 full hours + 2 partial 15m bars
  const agg1h = aggregateClosed1hBars(bars202);
  assert.equal(agg1h.length, 50, 'Partial current hour (2x15m) must be excluded from closed 1h bars');
  assert.equal(
    buildV10cFlipsAndSl48Candidate({
      symbol: 'SL48USDT',
      closedBars15m: bars202, // ends at :15, NOT hour boundary :45
      btcCtx: { btc24Pct: 0 }
    }),
    null,
    'Non-hour-boundary 15m bar must not emit SL48_LIM / FLIPS_INV8H'
  );
  assert.equal(
    buildV10cFlipsAndSl48Candidate({
      symbol: 'BTCUSDT',
      closedBars15m: bars202.slice(0, 200),
      btcCtx: { btc24Pct: 0 }
    }),
    null,
    'BTCUSDT must be excluded from SL48_LIM / FLIPS_INV8H'
  );
  console.log('  [PASS] 2. Causal 1h aggregation excludes incomplete hours & enforces exact hour boundary');

  // 3. EUPHORIA_S4 causal candidate builder
  const s4Bars = makeFlatBars(212, 100, baseTs, M15_MS, 200_000); // 53 full hours, ends at :45
  for (let i = 116; i < 209; i++) {
    const px = 100 + ((i - 116) / 92) * 22;
    s4Bars[i].open = px;
    s4Bars[i].high = px * 1.01;
    s4Bars[i].low = px * 0.99;
    s4Bars[i].close = px;
  }
  s4Bars[209].close = 122; s4Bars[209].high = 123; s4Bars[209].low = 121;
  s4Bars[210].close = 121; s4Bars[210].high = 122; s4Bars[210].low = 120;
  s4Bars[211].close = 120; s4Bars[211].high = 121; s4Bars[211].low = 119;

  const atr14 = computeCausalAtr14(s4Bars);
  assert.ok(atr14 > 0, 'Causal ATR14 must be positive');
  const s4Cand = buildV10bEuphoriaS4Candidate({
    symbol: 'EUPHUSDT',
    closedBars15m: s4Bars,
    fundingRate: 0.0020,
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
  console.log('  [PASS] 3. EUPHORIA_S4 causal candidate builder enforces +15 bps floor, stall, and BTC exclusion');

  // 4. 15m Closed-Bar Processing + Idempotency + 4 Passive Limit Legs (S4 + INV8H + SL48_LIM + FLIPS_INV8H)
  const btcBars = makeFlatBars(212, 90_000, baseTs, M15_MS, 50_000_000);
  for (let i = 196; i < 212; i++) {
    const px = 90_000 * (1 - 0.06 * ((i - 195) / 16));
    btcBars[i].open = px; btcBars[i].high = px * 1.002; btcBars[i].low = px * 0.998; btcBars[i].close = px;
  }
  const barCloseTs = btcBars[btcBars.length - 1].openTime + M15_MS;
  const barsBySymbol = new Map([
    ['EUPHUSDT', s4Bars[s4Bars.length - 1]],
    ['ALT1USDT', { open: 10, high: 10.1, low: 9.9, close: 10 }],
    ['SL48USDT', { open: 50, high: 51, low: 49, close: 50 }],
    ['FLIPUSDT', { open: 20, high: 20.5, low: 19.5, close: 20 }]
  ]);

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
      },
      {
        symbol: 'SL48USDT',
        leg: 'SL48_LIM',
        code: 'STRONG_LONG',
        signalClose: 50,
        qv24Usd: 15_000_000,
        atrFrac: 0.04
      },
      {
        symbol: 'FLIPUSDT',
        leg: 'FLIPS_INV8H',
        code: 'FLIP_SHORT',
        signalClose: 20,
        qv24Usd: 12_000_000,
        atrFrac: 0.04
      }
    ]
  });
  assert.equal(res1.skipped, false, 'First closed 15m bar must process');
  assert.equal(ctrl.engine.pendingLimits.length, 4, 'All 4 passive limit legs (S4, INV8H, SL48_LIM, FLIPS_INV8H) should be resting');

  const dupRes = await ctrl.processClosedBarPayload({
    barCloseTs,
    btcClosed15m: btcBars,
    barsBySymbol,
    candidates: []
  });
  assert.equal(dupRes.skipped, true, 'Duplicate bar close must be skipped');
  console.log('  [PASS] 4. 15m closed-bar idempotency & 4-leg passive limit placement (S4, INV8H, SL48_LIM, FLIPS_INV8H)');

  // 5. 1-Minute Chronological Replay drives S4-1M-Q5, SL48_LIM 1M-Q5, FLIPS_INV8H 1M-Q5 fills & TP-Q5 Maker exits
  const s4Ord = ctrl.engine.pendingLimits.find((o) => o.symbol === 'EUPHUSDT');
  const sl48Ord = ctrl.engine.pendingLimits.find((o) => o.symbol === 'SL48USDT');
  const flipOrd = ctrl.engine.pendingLimits.find((o) => o.symbol === 'FLIPUSDT');
  assert.ok(s4Ord && sl48Ord && flipOrd, 'All three 1M-Q5 pending limits must exist');

  const m1Ts1 = barCloseTs + M1_MS;
  const m1Ts2 = barCloseTs + 2 * M1_MS;
  const m1Ts3 = barCloseTs + 3 * M1_MS;

  const expectedS4Tp = s4Ord.limitPrice * 0.80;
  const expectedSl48Tp = sl48Ord.limitPrice * 1.25;
  const expectedFlipTp = flipOrd.limitPrice * 1.20;

  const m1Replay = ctrl.processClosed1mPayload(new Map([
    ['EUPHUSDT', [
      { openTime: m1Ts1 - M1_MS, closeTime: m1Ts1, open: s4Ord.limitPrice, high: s4Ord.limitPrice * 1.0003, low: s4Ord.limitPrice * 0.999, close: s4Ord.limitPrice },
      { openTime: m1Ts2 - M1_MS, closeTime: m1Ts2, open: s4Ord.limitPrice, high: s4Ord.limitPrice * 1.0008, low: s4Ord.limitPrice * 0.998, close: s4Ord.limitPrice * 0.999 },
      { openTime: m1Ts3 - M1_MS, closeTime: m1Ts3, open: s4Ord.limitPrice * 0.95, high: s4Ord.limitPrice * 0.96, low: expectedS4Tp * 0.9990, close: expectedS4Tp * 0.9992 }
    ]],
    ['SL48USDT', [
      // Minute 1: touch within 3 bps (must NOT fill)
      { openTime: m1Ts1 - M1_MS, closeTime: m1Ts1, open: sl48Ord.limitPrice * 1.01, high: sl48Ord.limitPrice * 1.01, low: sl48Ord.limitPrice * 0.9997, close: sl48Ord.limitPrice * 1.005 },
      // Minute 2: clear >= 5 bps (must fill Maker LONG)
      { openTime: m1Ts2 - M1_MS, closeTime: m1Ts2, open: sl48Ord.limitPrice * 1.002, high: sl48Ord.limitPrice * 1.005, low: sl48Ord.limitPrice * 0.9992, close: sl48Ord.limitPrice * 1.003 },
      // Minute 3: clear TP-Q5 (+25% + 5 bps)
      { openTime: m1Ts3 - M1_MS, closeTime: m1Ts3, open: sl48Ord.limitPrice * 1.05, high: expectedSl48Tp * 1.0010, low: sl48Ord.limitPrice * 1.04, close: expectedSl48Tp * 1.0008 }
    ]],
    ['FLIPUSDT', [
      { openTime: m1Ts1 - M1_MS, closeTime: m1Ts1, open: flipOrd.limitPrice * 1.01, high: flipOrd.limitPrice * 1.01, low: flipOrd.limitPrice * 0.9997, close: flipOrd.limitPrice * 1.005 },
      { openTime: m1Ts2 - M1_MS, closeTime: m1Ts2, open: flipOrd.limitPrice * 1.002, high: flipOrd.limitPrice * 1.005, low: flipOrd.limitPrice * 0.9992, close: flipOrd.limitPrice * 1.003 },
      { openTime: m1Ts3 - M1_MS, closeTime: m1Ts3, open: flipOrd.limitPrice * 1.05, high: expectedFlipTp * 1.0010, low: flipOrd.limitPrice * 1.04, close: expectedFlipTp * 1.0008 }
    ]]
  ]));

  assert.equal(m1Replay.minutesReplayed, 3);
  assert.equal(ctrl.engine.stats.s4Maker1mFills, 1, 'EUPHORIA_S4 1M-Q5 must fill on minute 2');
  assert.equal(ctrl.engine.stats.sl48Maker1mFills, 1, 'SL48_LIM 1M-Q5 must fill on minute 2');
  assert.equal(ctrl.engine.stats.flipsMaker1mFills, 1, 'FLIPS_INV8H 1M-Q5 must fill on minute 2');
  assert.equal(ctrl.engine.stats.makerTpFills, 3, 'All 3 1M-Q5 positions must exit TP_MAKER on minute 3');
  assert.equal(ctrl.engine.closedTrades.length, 3);
  assert.ok(ctrl.engine.closedTrades.every((t) => t.exitReason === 'TP_MAKER'));
  console.log('  [PASS] 5. 1m chronological replay drives S4, SL48_LIM, and FLIPS_INV8H 1M-Q5 fills & TP-Q5 Maker exits');

  // 6. Scorecard & A-Lab Payload Shapes + Crash Recovery Persistence
  const sc = ctrl.getScorecard();
  assert.equal(sc.LIVE_TRADING, false);
  assert.equal(sc.engineTag, 'v10-C');
  assert.equal(sc.engineLabel, 'v10-C-UNIFIED');
  assert.equal(sc.schemaVersion, 'v10-c-unified-1');
  assert.equal(sc.exposure.maxGrossPct, 150);
  assert.equal(sc.exposure.maxNetSidePct, 100);
  assert.ok(sc.equityUsd > 1000, 'Winning TP_MAKER trades should increase equity');

  const alab = ctrl.getALabPayload();
  assert.ok(alab.books.V10C_UNIFIED_SHADOW, 'A-Lab payload must expose V10C_UNIFIED_SHADOW');

  const ctrl2 = new V10cShadowLoopController({
    stateFilePath: stateFile,
    auditLogPath: auditFile,
    logger: silentLogger
  });
  const rec = await ctrl2.initAndWarmup({ skipNetworkWarmup: true });
  assert.equal(rec.restored, true, 'Second controller must restore persisted state');
  assert.equal(ctrl2.engine.closedTrades.length, 3);
  assert.equal(ctrl2.engine.pendingLimits.length, 1, 'Remaining INV8H limit must survive restart');
  console.log('  [PASS] 6. Scorecard (v10-c-unified-1), A-Lab payload (V10C_UNIFIED_SHADOW), and atomic crash-recovery reload');

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('\nALL 6/6 WIRED V10-C (#61) SHADOW LOOP INTEGRATION TESTS PASSED.');
}

runTests().catch((err) => {
  console.error('INTEGRATION TEST FAILED:', err);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
});
