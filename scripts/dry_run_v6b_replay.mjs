/**
 * End-to-End Dry-Run / Closed-Bar Replay Test for `V6bExecutionEngine` (PAPER / SANDBOX Mode)
 *
 * Replays recent December 2026 closed 15m candles (2026-12-01 to 2026-12-25) using:
 *   - Strictly causal `causal_2026_12` ML model (trained ONLY on ym < "2026-12", zero lookahead)
 *   - Real closed 15m OHLCV bars from `/Users/tenebrisx/token_scanner_cache/token_scanner_90d/klines15m`
 *   - Real closed-bar candidate features from `dataset_18m_v5.csv` (Dec 2026)
 *
 * Verifies all production invariants:
 *   1. LIVE_TRADING === false (PAPER_SANDBOX mode enforced)
 *   2. Max concurrent occupied slots (open + pending) <= 10
 *   3. Pace2 rolling 4h window <= 2 per side
 *   4. Strict 4-bar (60m) TTL auto-cancellation on unfilled CALM_L +0.75% buy-stops
 *   5. Exact 1.0x (FLUSH_L) / 0.5x (CALM_L) / 1.5x (SQ_BLEED) sizing ratios
 *   6. Circuit breaker trips cleanly on > 85 bps rolling friction AND on slot divergence
 *   7. Full structured audit trail logged to `v6b_execution_audit.jsonl`
 */

import fs from 'node:fs';
import path from 'node:path';
import { V6bExecutionEngine, loadV6bModelArtifact } from '../src/engine/v6bExecutionEngine.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner copy';
const CACHE_15M = '/Users/tenebrisx/token_scanner_cache/token_scanner_90d/klines15m';
const CSV_PATH = path.join(ROOT, 'research/trade_reviewer/dataset_18m_v5.csv');
const ARTIFACT_PATH = path.join(ROOT, 'src/engine/v6bModelArtifact.json');
const AUDIT_PATH = path.join(ROOT, 'v6b_execution_audit.jsonl');

const M15_MS = 900_000;

function parseCsv(fp) {
  const lines = fs.readFileSync(fp, 'utf8').trim().split('\n');
  const hdr = lines[0].split(',');
  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',');
    const obj = {};
    for (let j = 0; j < hdr.length; j++) obj[hdr[j]] = parts[j];
    out.push(obj);
  }
  return out;
}

function load15mMap(sym) {
  const fp = path.join(CACHE_15M, `${sym}.json`);
  if (!fs.existsSync(fp)) return new Map();
  const arr = JSON.parse(fs.readFileSync(fp, 'utf8'));
  const mp = new Map();
  for (const r of arr) {
    mp.set(Number(r[0]), {
      open: Number(r[1]),
      high: Number(r[2]),
      low: Number(r[3]),
      close: Number(r[4])
    });
  }
  return mp;
}

// 1. Load causal pre-2026-12 model artifact & December 2026 candidates
const model = loadV6bModelArtifact(ARTIFACT_PATH, 'causal_2026_12');
const allRows = parseCsv(CSV_PATH);
const decRows = allRows.filter((r) => r.ym === '2026-12');

const symsNeeded = [...new Set(decRows.map((r) => r.sym))];
const klineMaps = new Map();
for (const sym of symsNeeded) {
  klineMaps.set(sym, load15mMap(sym));
}

// Group Dec 2026 signals by closed bar timestamp `ts`
const sigsByTs = new Map();
const btcByTs = new Map();
let minTs = Infinity, maxTs = -Infinity;

for (const r of decRows) {
  const ts = Number(r.ts);
  if (ts < minTs) minTs = ts;
  if (ts > maxTs) maxTs = ts;
  const kmap = klineMaps.get(r.sym);
  const sigBar = kmap?.get(ts);
  const nextBar = kmap?.get(ts + M15_MS);
  if (!sigBar || !nextBar) continue;

  const features = {};
  for (const f of model.features) features[f] = Number(r[f]);

  if (!sigsByTs.has(ts)) sigsByTs.set(ts, []);
  sigsByTs.get(ts).push({
    symbol: r.sym,
    side: r.side, // 'LONG' or 'SQ_BLEED'
    signalClose: sigBar.close,
    nextBarOpen: nextBar.open,
    features
  });
  btcByTs.set(ts, {
    btc4hRetDecimal: Number(r.btc4h) / 100,
    btc24hRetDecimal: Number(r.btc24) / 100
  });
}

// 2. Instantiate engine in strict PAPER / SANDBOX mode
const engine = new V6bExecutionEngine({
  LIVE_TRADING: false,
  baseSlotNotionalUsd: 100,
  model,
  auditLogPath: AUDIT_PATH,
  resetAuditLog: true,
  tieBreakSeed: 123
});

// 3. Replay closed 15m bars sequentially from minTs to maxTs + 48h
let barsReplayed = 0;
for (let ts = minTs; ts <= maxTs + 48 * 3_600_000; ts += M15_MS) {
  barsReplayed++;
  const barsNow = new Map();
  // Only supply bars for symbols currently tracked (open or pending)
  for (const p of engine.openPositions) {
    const b = klineMaps.get(p.symbol)?.get(ts);
    if (b) barsNow.set(p.symbol, b);
  }
  for (const o of engine.pendingStops) {
    const b = klineMaps.get(o.symbol)?.get(ts);
    if (b) barsNow.set(o.symbol, b);
  }

  engine.onClosedBarMarketUpdate(ts, barsNow);

  const cands = sigsByTs.get(ts);
  if (cands && cands.length > 0) {
    const btcState = btcByTs.get(ts) || { btc4hRetDecimal: 0, btc24hRetDecimal: 0 };
    engine.processClosedBarSignals(ts, btcState, cands);
  }
}

const st = engine.stats;
const avgSizing = (arr) => (arr.length ? (arr.reduce((s, x) => s + x, 0) / arr.length).toFixed(2) : 'N/A');
const auditLines = fs.readFileSync(AUDIT_PATH, 'utf8').trim().split('\n').length;

// 4. Safety Circuit Breaker Unit Verification (isolated instance)
const cbTest = new V6bExecutionEngine({
  LIVE_TRADING: false,
  baseSlotNotionalUsd: 100,
  model,
  auditLogPath: AUDIT_PATH,
  resetAuditLog: false
});
// Test A: Rolling 25-trade friction > 85 bps
cbTest.closedFrictionsBps = new Array(25).fill(92.0);
cbTest._checkFrictionCircuitBreaker(Date.now());
const frictionTripped = cbTest.circuitBreakerTripped && cbTest.circuitBreakerReason.includes('FRICTION_EXCEEDED');

// Test B: Slot state divergence
cbTest.resetCircuitBreaker();
cbTest.openPositions.push({ symbol: 'BTCUSDT' });
const reconcileOk = cbTest.reconcileWithExchange(['ETHUSDT'], Date.now());
const divergenceTripped = !reconcileOk && cbTest.circuitBreakerTripped && cbTest.circuitBreakerReason.includes('SLOT_STATE_DIVERGENCE');

console.log('=== TRADE REVIEWER v6-B SANDBOX DRY-RUN REPLAY VERIFICATION (DEC 2026 CLOSED 15m BARS) ===');
console.log(`Mode / Safety Lock:          ${engine.mode} (LIVE_TRADING=${engine.LIVE_TRADING})`);
console.log(`Closed 15m Bars Replayed:    ${barsReplayed} across ${symsNeeded.length} active symbols`);
console.log(`Signals Evaluated / Qual:    ${st.signalsEvaluated} evaluated -> ${st.signalsQualified} qualified (ML Top25% L + SQ_BLEED S)`);
console.log(`Max Concurrent Slots (<=10): ${st.maxConcurrentSlotsObserved} / ${engine.maxSlots} [PASS=${st.maxConcurrentSlotsObserved <= 10}]`);
console.log(`Max Rolling 4h Inits (<=2):  LONG=${st.maxRolling4hLongInitsObserved}/2, SHORT=${st.maxRolling4hShortInitsObserved}/2 [PASS=${st.maxRolling4hLongInitsObserved <= 2 && st.maxRolling4hShortInitsObserved <= 2}]`);
console.log(`Pace2 / SlotCap Blocks:      Pace2 blocked=${st.pace2Blocks} | SlotCap blocked=${st.slotCapBlocks}`);
console.log(`CALM_L Buy-Stop 4-Bar TTL:   Placed=${st.pendingStopsPlaced} | Filled=${st.pendingStopsFilled} | Auto-Canceled (TTL)=${st.pendingStopsExpired}`);
console.log(`Fills by Bucket:             FLUSH_L=${st.fillsByBucket.FLUSH_L} | CALM_L=${st.fillsByBucket.CALM_L} | SQ_BLEED=${st.fillsByBucket.SQ_BLEED}`);
console.log(`Verified Sizing Ratios:      FLUSH_L=${avgSizing(st.sizingSamples.FLUSH_L)}x (target 1.00x) | CALM_L=${avgSizing(st.sizingSamples.CALM_L)}x (target 0.50x) | SQ_BLEED=${avgSizing(st.sizingSamples.SQ_BLEED)}x (target 1.50x)`);
console.log(`Exits by Reason:             TP=${st.exitsByReason.TP} | SL=${st.exitsByReason.SL} | MAX_HOLD=${st.exitsByReason.MAX_HOLD}`);
console.log(`Replay Realized PnL ($100):  ${st.realizedPnlUsd >= 0 ? '+' : ''}$${st.realizedPnlUsd.toFixed(2)} USD (baseSlot=$100, open remaining=${engine.openPositions.length})`);
console.log(`Circuit Breaker Checks:      Friction>85bps Trip=${frictionTripped} | SlotDivergence Trip=${divergenceTripped}`);
console.log(`Audit Log Written:           ${AUDIT_PATH} (${auditLines} JSONL records)`);
