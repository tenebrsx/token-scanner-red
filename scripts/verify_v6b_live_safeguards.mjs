/**
 * End-to-End Verification Suite for the 4 Production Reliability Safeguards
 * wired into `V6bExecutionEngine` + `V6bLiveLoopController` (PAPER_SANDBOX mode).
 *
 * Tests:
 *   1. Atomic State Persistence & Crash Recovery (`data/v6b_state.json`)
 *   2. Startup Warmup Guard (>= 200 closed 15m bars) & Idempotent Bar-Close Guard (`lastProcessedCloseTime`)
 *   3. Realistic Live Order-Book Shadow Fills (FLUSH_L 1.0x ask walk, SQ_BLEED 1.5x bid walk, CALM_L 0.5x 1m stop trigger)
 *   4. Monthly Causal Model Hot-Reload (without resetting open slots/PnL) & Structured 15m Health Heartbeat
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  V6bLiveLoopController,
  walkOrderBookForNotional,
  fetchLiveOrderBookFill
} from '../src/engine/v6bLiveLoop.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner copy';
const TMP_DIR = path.join(ROOT, 'data', 'v6b_verify_tmp');
const STATE_PATH = path.join(TMP_DIR, 'v6b_state.json');
const AUDIT_PATH = path.join(TMP_DIR, 'v6b_execution_audit.jsonl');
const ARTIFACT_SRC = path.join(ROOT, 'src', 'engine', 'v6bModelArtifact.json');
const ARTIFACT_TMP = path.join(TMP_DIR, 'v6bModelArtifact_hotreload.json');
const M15_MS = 900_000;

fs.rmSync(TMP_DIR, { recursive: true, force: true });
fs.mkdirSync(TMP_DIR, { recursive: true });
fs.copyFileSync(ARTIFACT_SRC, ARTIFACT_TMP);

// Build synthetic closed BTCUSDT 15m bars (220 bars) with controllable 4h/24h return
function makeBtcBars(count, endCloseTs, { flush = false } = {}) {
  const out = [];
  const startOpen = endCloseTs - count * M15_MS;
  for (let i = 0; i < count; i++) {
    const openTime = startOpen + i * M15_MS;
    const basePx = flush && i >= count - 16 ? 90_000 * (1 - 0.042 * ((i - (count - 16) + 1) / 16)) : 90_000;
    out.push({
      time: openTime,
      openTime,
      closeTime: openTime + M15_MS - 1,
      open: basePx,
      high: basePx * 1.002,
      low: basePx * 0.998,
      close: basePx,
      volume: 1000,
      quoteVolume: 1000 * basePx
    });
  }
  return out;
}

// High-scoring ML Top25% long feature map (deeply negative btcVsEma7 + btc24 triggers top leaf in GBDT+Ridge)
const HIGH_ML_LONG_FEATURES = {
  longScore: 78, shortScore: 30, chg24: -14.5, chg4h: -6.2, chg1h: 1.4, qv24Log: 7.9,
  btc1h: -0.8, btc24: -4.2, btc7d: -5.5, btcVsEma7: -4.1, btcVsEma30: 7.1, rsBtc: -10.3,
  frBps: -8.5, fVelBps: -3.2, oiChg1h: 4.5, oiDiv: 0, whaleLS: 0.95, retailLong: 42.0,
  cvd: 24.0, zScore: 1.8, stretch: 3.1, rsi14: 68.0, atrPct: 1.9, bbWidth: 11.2,
  distEma7d: -15.0, belowVwap: 0, inAirPocket: 1, bosBull: 1, bosBear: 0, chochBear: 0,
  sfpHi: 0, sfpLo: 1, wickAbs: 0, isSqueeze: 1
};

// Mock Binance Futures REST fetch for order-book depth, bookTicker, and 1m klines
const mockFetchJson = async (url) => {
  if (url.includes('/fapi/v1/depth?symbol=SOLUSDT')) {
    return {
      asks: [['100.12', '0.40'], ['100.18', '0.50'], ['100.25', '2.00']],
      bids: [['100.06', '1.00'], ['100.02', '2.00']]
    };
  }
  if (url.includes('/fapi/v1/ticker/bookTicker?symbol=SOLUSDT')) {
    return { symbol: 'SOLUSDT', bidPrice: '100.06', askPrice: '100.12' };
  }
  if (url.includes('/fapi/v1/depth?symbol=DOGEUSDT')) {
    return {
      asks: [['0.2002', '1000']],
      bids: [['0.1997', '300'], ['0.1995', '400'], ['0.1992', '1000']]
    };
  }
  if (url.includes('/fapi/v1/ticker/bookTicker?symbol=DOGEUSDT')) {
    return { symbol: 'DOGEUSDT', bidPrice: '0.1997', askPrice: '0.2002' };
  }
  if (url.includes('/fapi/v1/depth?symbol=AVAXUSDT')) {
    return {
      asks: [['20.165', '1.5'], ['20.180', '5.0']],
      bids: [['20.145', '5.0']]
    };
  }
  if (url.includes('/fapi/v1/ticker/bookTicker?symbol=AVAXUSDT')) {
    return { symbol: 'AVAXUSDT', bidPrice: '20.145', askPrice: '20.165' };
  }
  if (url.includes('/fapi/v1/klines?symbol=AVAXUSDT&interval=1m')) {
    // 1m tick breaches CALM_L stopPrice (20.00 * 1.0075 = 20.15)
    const t1 = Date.UTC(2026, 11, 30, 0, 32, 0);
    return [
      [t1 - 60_000, '20.05', '20.10', '20.02', '20.08', '500', t1 - 1],
      [t1, '20.08', '20.19', '20.07', '20.17', '800', t1 + 59_999]
    ];
  }
  throw new Error(`Unexpected mock URL: ${url}`);
};

const logs = [];
const captureLogger = {
  log: (msg) => logs.push(String(msg)),
  warn: (msg) => logs.push(`WARN: ${msg}`)
};

// Instantiate Controller #1 in strict PAPER_SANDBOX mode
const ctrl1 = new V6bLiveLoopController({
  rootDir: ROOT,
  stateFilePath: STATE_PATH,
  auditLogPath: AUDIT_PATH,
  modelArtifactPath: ARTIFACT_TMP,
  modelKey: 'latest_live',
  warmupMinBars: 200,
  fetchJson: mockFetchJson,
  logger: captureLogger,
  engineOptions: { resetAuditLog: true, baseSlotNotionalUsd: 100 }
});

await ctrl1.initAndWarmup({ skipNetworkWarmup: true });
assert.equal(ctrl1.engine.LIVE_TRADING, false, 'LIVE_TRADING must stay false');
assert.equal(ctrl1.engine.mode, 'PAPER_SANDBOX', 'Mode must be PAPER_SANDBOX');

// --- TEST 2A: Startup Warmup Guard (< 200 closed 15m bars rejected) ---
const bar1Ts = Date.UTC(2026, 11, 30, 0, 15, 0);
const warmupRejected = await ctrl1.processClosedBarPayload({
  barCloseTs: bar1Ts,
  btcClosed15m: makeBtcBars(150, bar1Ts, { flush: true }),
  barsBySymbol: new Map(),
  candidates: [{ symbol: 'SOLUSDT', side: 'LONG', signalClose: 100.0, features: HIGH_ML_LONG_FEATURES }]
});
assert.equal(warmupRejected.skipped, true, 'Should skip when < 200 closed bars');
assert.match(warmupRejected.reason, /WARMUP_INCOMPLETE/);

// --- TEST 3A: Realistic Order-Book Shadow Fills for FLUSH_L (1.0x Market Buy) & SQ_BLEED (1.5x Market Sell) ---
const obSol = await fetchLiveOrderBookFill('SOLUSDT', 'BUY', 100, mockFetchJson);
const obDoge = await fetchLiveOrderBookFill('DOGEUSDT', 'SELL', 150, mockFetchJson);
assert.ok(obSol && obSol.fillPrice > 100.12 && obSol.depthSlippageBps > 0, 'SOLUSDT $100 ask walk should incur multi-level depth slippage');
assert.ok(obDoge && obDoge.fillPrice < 0.1997 && obDoge.depthSlippageBps > 0, 'DOGEUSDT $150 bid walk should incur multi-level depth slippage');

const obMapBar1 = new Map([['SOLUSDT', obSol], ['DOGEUSDT', obDoge]]);
const resBar1 = await ctrl1.processClosedBarPayload({
  barCloseTs: bar1Ts,
  btcClosed15m: makeBtcBars(220, bar1Ts, { flush: true }),
  barsBySymbol: new Map(),
  candidates: [
    { symbol: 'SOLUSDT', side: 'LONG', signalClose: 100.0, features: HIGH_ML_LONG_FEATURES },
    { symbol: 'DOGEUSDT', side: 'SQ_BLEED', signalClose: 0.2000, features: HIGH_ML_LONG_FEATURES }
  ],
  orderBookFills: obMapBar1
});
assert.equal(resBar1.skipped, false, 'Bar 1 should process cleanly once warmed up');
assert.equal(ctrl1.engine.openPositions.length, 2, 'Should open FLUSH_L + SQ_BLEED');
assert.equal(ctrl1.engine.openPositions[0].fillPrice, obSol.fillPrice, 'FLUSH_L must use ask-walked order-book fill');
assert.equal(ctrl1.engine.openPositions[1].fillPrice, obDoge.fillPrice, 'SQ_BLEED must use bid-walked order-book fill');
assert.equal(ctrl1.engine.openPositions[0].notionalUsd, 100, 'FLUSH_L must be 1.0x ($100)');
assert.equal(ctrl1.engine.openPositions[1].notionalUsd, 150, 'SQ_BLEED must be 1.5x ($150)');
assert.equal(resBar1.heartbeat.is_btc_flush, true, 'Heartbeat should reflect is_btc_flush=true');

// --- TEST 2B: Idempotent Bar-Close Guard (Duplicate trigger for same bar1Ts ignored) ---
const dupRes = await ctrl1.processClosedBarPayload({
  barCloseTs: bar1Ts,
  btcClosed15m: makeBtcBars(220, bar1Ts, { flush: true }),
  barsBySymbol: new Map(),
  candidates: [{ symbol: 'ETHUSDT', side: 'LONG', signalClose: 3500.0, features: HIGH_ML_LONG_FEATURES }]
});
assert.equal(dupRes.skipped, true, 'Duplicate bar close must be skipped');
assert.match(dupRes.reason, /DUPLICATE_BAR_CLOSE/);
assert.equal(ctrl1.engine.openPositions.length, 2, 'No duplicate positions opened on repeated barCloseTs');

// --- BAR 2 (Calm BTC): Place CALM_L (+0.75% buy-stop, 0.5x = $50) on AVAXUSDT ---
const bar2Ts = bar1Ts + M15_MS;
const resBar2 = await ctrl1.processClosedBarPayload({
  barCloseTs: bar2Ts,
  btcClosed15m: makeBtcBars(220, bar2Ts, { flush: false }),
  barsBySymbol: new Map([
    ['SOLUSDT', { open: 100.2, high: 102.0, low: 99.5, close: 101.5 }],
    ['DOGEUSDT', { open: 0.199, high: 0.201, low: 0.197, close: 0.198 }]
  ]),
  candidates: [
    { symbol: 'AVAXUSDT', side: 'LONG', signalClose: 20.00, features: HIGH_ML_LONG_FEATURES }
  ]
});
assert.equal(resBar2.skipped, false);
assert.equal(ctrl1.engine.pendingStops.length, 1, 'Should place 1 resting CALM_L buy-stop');
assert.equal(ctrl1.engine.pendingStops[0].notionalUsd, 50, 'CALM_L must be 0.5x ($50)');
assert.equal(Number(ctrl1.engine.pendingStops[0].stopPrice.toFixed(4)), 20.15, 'CALM_L stopPrice = signalClose * 1.0075');

// Seed friction samples before crash test
ctrl1.engine.closedFrictionsBps.push(44.2, 46.8, 41.5);
await ctrl1.engine.saveStateAtomic(STATE_PATH);

// --- TEST 1: Atomic State Persistence & Crash Recovery ---
assert.ok(fs.existsSync(STATE_PATH), 'data/v6b_state.json must exist');
const persistedJson = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
assert.equal(persistedJson.lastProcessedCloseTime, bar2Ts);
assert.equal(persistedJson.openPositions.length, 2);
assert.equal(persistedJson.pendingStops.length, 1);
assert.equal(persistedJson.pendingStops[0].remainingTtlBars, 4);
assert.equal(persistedJson.closedFrictionsBps.length, 3);

// Simulate fresh process startup (Controller #2)
const ctrl2 = new V6bLiveLoopController({
  rootDir: ROOT,
  stateFilePath: STATE_PATH,
  auditLogPath: AUDIT_PATH,
  modelArtifactPath: ARTIFACT_TMP,
  modelKey: 'latest_live',
  warmupMinBars: 200,
  fetchJson: mockFetchJson,
  logger: captureLogger
});
const init2 = await ctrl2.initAndWarmup({ skipNetworkWarmup: true });
assert.equal(init2.restored, true, 'Controller #2 must restore persisted state on startup');
assert.equal(ctrl2.engine.openPositions.length, 2, 'Restored openPositions count must match');
assert.equal(ctrl2.engine.pendingStops.length, 1, 'Restored pendingStops count must match');
assert.equal(ctrl2.engine.lastProcessedCloseTime, bar2Ts, 'Restored lastProcessedCloseTime must match');
assert.equal(ctrl2.engine.closedFrictionsBps.length, 3, 'Restored rolling friction buffer must match');
assert.equal(ctrl2.engine.circuitBreakerTripped, false, 'Reconciliation should succeed cleanly');

// --- TEST 3B: Live 1m CALM_L Buy-Stop Monitoring & Trigger Logging ---
const filled1m = await ctrl2.tickLive1mStops(Date.UTC(2026, 11, 30, 0, 33, 0));
assert.equal(filled1m, 1, 'Live 1m tick should trigger AVAXUSDT CALM_L buy-stop');
assert.equal(ctrl2.engine.pendingStops.length, 0, 'Pending stop should clear upon 1m fill');
assert.equal(ctrl2.engine.openPositions.length, 3, 'Open positions should increment to 3 (SOL, DOGE, AVAX)');
const avaxPos = ctrl2.engine.openPositions.find((p) => p.symbol === 'AVAXUSDT');
assert.ok(avaxPos && avaxPos.fillPrice >= 20.165, 'CALM_L 1m fill should incorporate live ask book price');

// --- TEST 4: Monthly Causal Model Hot-Reload WITHOUT Resetting Open Slots/PnL ---
const openBeforeReload = ctrl2.engine.openPositions.length;
const pnlBeforeReload = ctrl2.engine.stats.realizedPnlUsd;
const artRaw = JSON.parse(fs.readFileSync(ARTIFACT_TMP, 'utf8'));
artRaw.models.latest_live.train_max_ym = '2027-01';
artRaw.models.latest_live.thresholds.top25_q75 = 0.435;
fs.writeFileSync(ARTIFACT_TMP, JSON.stringify(artRaw, null, 2));
// Bump mtime explicitly by +2s to ensure mtime change detection even within same millisecond
const futureMtime = new Date(Date.now() + 2000);
fs.utimesSync(ARTIFACT_TMP, futureMtime, futureMtime);

const reloadRes = ctrl2.reloadModelArtifact({ force: false, ts: bar2Ts + 120_000 });
assert.equal(reloadRes.reloaded, true, 'Model should hot-reload when artifact file updates');
assert.equal(ctrl2.engine.modelMeta.trainMaxYm, '2027-01', 'New monthly train_max_ym should be active');
assert.equal(ctrl2.engine.model.thresholds.top25_q75, 0.435, 'New q75 threshold should be active');
assert.equal(ctrl2.engine.openPositions.length, openBeforeReload, 'Hot-reload must NOT reset open positions');
assert.equal(ctrl2.engine.stats.realizedPnlUsd, pnlBeforeReload, 'Hot-reload must NOT reset cumulative PnL');

// Verify audit log contains realistic order-book fills, LIVE_1M_TICK trigger, and MODEL_HOT_RELOAD
const auditRecs = fs.readFileSync(AUDIT_PATH, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const solFill = auditRecs.find((r) => r.event === 'FILL' && r.symbol === 'SOLUSDT');
const dogeFill = auditRecs.find((r) => r.event === 'FILL' && r.symbol === 'DOGEUSDT');
const avaxFill = auditRecs.find((r) => r.event === 'FILL' && r.symbol === 'AVAXUSDT');
const reloadRec = auditRecs.find((r) => r.event === 'MODEL_HOT_RELOAD');
assert.equal(solFill?.order_book_source, 'BINANCE_FAPI_DEPTH20');
assert.equal(dogeFill?.order_book_source, 'BINANCE_FAPI_DEPTH20');
assert.equal(avaxFill?.trigger_source, 'LIVE_1M_TICK');
assert.ok(avaxFill?.trigger_ts_iso, 'CALM_L 1m trigger must log exact trigger_ts_iso');
assert.equal(reloadRec?.new_train_max_ym, '2027-01');
assert.equal(reloadRec?.open_slots_preserved, 3);

// Clean up temporary verification directory
fs.rmSync(TMP_DIR, { recursive: true, force: true });

console.log('=== v6-B LIVE 15m LOOP & 4 PRODUCTION SAFEGUARDS VERIFICATION: ALL PASS ===');
console.log(`1. Atomic Persistence & Crash Recovery: PASS (restored 2 open, 1 pending w/ 4-bar TTL, 3 friction samples, lastProcessedCloseTime=${new Date(bar2Ts).toISOString()})`);
console.log(`2. Warmup (>=200 bars) & Idempotency:   PASS (150 bars -> WARMUP_INCOMPLETE; duplicate barCloseTs -> DUPLICATE_BAR_CLOSE)`);
console.log(`3. Live Order-Book & 1m Stop Fills:     PASS (FLUSH_L SOL fill=${obSol.fillPrice.toFixed(4)} [${solFill.slippage_bps}bps], SQ_BLEED DOGE fill=${obDoge.fillPrice.toFixed(5)} [${dogeFill.slippage_bps}bps], CALM_L AVAX 1m fill=${avaxPos.fillPrice.toFixed(4)} [${avaxFill.slippage_bps}bps] @ ${avaxFill.trigger_ts_iso})`);
console.log(`4. Monthly Hot-Reload & Heartbeat:      PASS (2026-12 -> 2027-01 hot-reloaded w/ 3 open slots preserved, 0 reset)`);
console.log('Sample 15m Health Heartbeats:');
for (const line of logs.filter((l) => l.includes('HEARTBEAT'))) {
  console.log(`  ${line}`);
}
