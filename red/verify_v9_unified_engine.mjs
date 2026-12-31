#!/usr/bin/env node
/**
 * Offline Verification Suite for `red/v9UnifiedEngine.js` (Frozen C3M2 Champion Architecture)
 * Zero HTTP Server, strictly isolated in `red/`.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  V9UnifiedEngine,
  scoreV9MlLong,
  scorePoker8Overlay,
  loadPoker8ArtifactSync,
  DEFAULT_POKER8_ARTIFACT_PATH,
  POKER8_FEATURES,
  M15_MS
} from './v9UnifiedEngine.js';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'v9_unified_c3m2_test_'));
const AUDIT_A = path.join(TMP_DIR, 'audit_a.jsonl');
const STATE_A = path.join(TMP_DIR, 'state_a.json');
const STATE_B = path.join(TMP_DIR, 'state_b.json');

const MOCK_MODEL = {
  features: ['chg24', 'cvd', 'oiChg1h', 'whaleLS'],
  ridge: {
    mu: [-10.0, 12.0, -1.0, 1.5],
    sd: [5.0, 6.0, 2.0, 0.5],
    intercept: 0.0,
    weights: [-0.4, 0.5, -0.3, -0.2],
    pred_mu: 0.0,
    pred_sd: 1.0
  },
  gbdt: {
    base: 0.5,
    lr: 0.1,
    trees: [
      { f: 0, thr: -10.0, vl: 2.0, vr: -2.0 },
      { f: 1, thr: 12.0, vl: -1.0, vr: 1.5 }
    ],
    pred_mu: 0.5,
    pred_sd: 0.5
  },
  ensemble_weights: { ridge: 0.45, gbdt: 0.55 },
  thresholds: { top25_q75: 0.42929 }
};

// Deterministic Poker-8 mock to verify exact ~0.80x weak-odds vs ~1.20x high-odds bounds
const MOCK_POKER_MODEL = {
  schemaVersion: 'poker8-overlay-1',
  features: [...POKER8_FEATURES],
  legs: {
    FLUSH_L: {
      ensemble_weights: { ridge: 1.0, gbdt: 0.0 },
      recenter: { median: 0.0, sd: 1.0 },
      ridge: {
        mu: [0, 0, 0, 0, 1.0, 50, 0, 0],
        sd: [1, 1, 1, 1, 1, 1, 1, 1],
        intercept: 0.0,
        weights: [0, 0, 0, 1.0, 0, 0, 0, 0],
        pred_mu: 0.0,
        pred_sd: 1.0
      },
      gbdt: { base: 0.0, lr: 0.0, trees: [], pred_mu: 0.0, pred_sd: 1.0 }
    },
    SQ_BLEED: {
      ensemble_weights: { ridge: 1.0, gbdt: 0.0 },
      recenter: { median: 0.0, sd: 1.0 },
      ridge: {
        mu: [0, 0, 0, 0, 1.0, 50, 0, 0],
        sd: [1, 1, 1, 1, 1, 1, 1, 1],
        intercept: 0.0,
        weights: [0, 0, 0, 0, 0, 0, 1.0, 0],
        pred_mu: 0.0,
        pred_sd: 1.0
      },
      gbdt: { base: 0.0, lr: 0.0, trees: [], pred_mu: 0.0, pred_sd: 1.0 }
    }
  }
};

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

try {
  console.log('Running V9 Unified Engine (C3M2 Champion) Offline Verification Suite...');

  // 1. Safety lock & default mode
  test('Safety Lock: LIVE_TRADING defaults false, engineLabel v9-UNIFIED-C3M2 & throws without liveAdapter', () => {
    const eng = new V9UnifiedEngine({ enableAuditLog: false });
    assert.equal(eng.LIVE_TRADING, false);
    assert.equal(eng.mode, 'PAPER_SANDBOX');
    assert.equal(eng.cfg.engineLabel, 'v9-UNIFIED-C3M2');
    assert.ok(eng.pokerModel && eng.pokerModel.schemaVersion === 'poker8-overlay-1');
    assert.throws(() => new V9UnifiedEngine({ LIVE_TRADING: true, enableAuditLog: false }), /SAFETY LOCK/);
  });

  // 2. Frozen red/poker8ModelArtifact.json loading & real-model bounds verification
  test('Frozen red/poker8ModelArtifact.json loads cleanly & produces bounded [0.80x, 1.20x] overlays', () => {
    const art = loadPoker8ArtifactSync(DEFAULT_POKER8_ARTIFACT_PATH);
    assert.equal(art.schemaVersion, 'poker8-overlay-1');
    assert.equal(art.engineLabel, 'v9-UNIFIED-C3M2');
    assert.deepEqual(art.features, [...POKER8_FEATURES]);
    assert.equal(art.legs.FLUSH_L.gbdt.trees.length, 35);
    assert.equal(art.legs.SQ_BLEED.gbdt.trees.length, 20);

    const strongFl = scorePoker8Overlay({
      btcVsEma30: -6.0, btcVsEma7: -4.0, btc24: -9.5, distEma7d: 18.0,
      whaleLS: 0.7, retailLong: 38.0, oiChg1h: 6.5, frBps: 4.0
    }, 'FLUSH_L', art);
    const weakFl = scorePoker8Overlay({
      btcVsEma30: 2.0, btcVsEma7: 1.5, btc24: -3.2, distEma7d: -22.0,
      whaleLS: 2.4, retailLong: 76.0, oiChg1h: -6.0, frBps: -5.0
    }, 'FLUSH_L', art);
    assert.ok(strongFl.pokerMult > 1.05 && strongFl.pokerMult <= 1.20);
    assert.ok(weakFl.pokerMult >= 0.80 && weakFl.pokerMult < 0.95);
    assert.ok(strongFl.pokerMult > weakFl.pokerMult);
  });

  // 3. Poker-8 missing metadata fallback (exact z_causal === 0.0 -> 1.00x) & partial ridge.mu[i] imputation
  test('Poker-8 missing metadata returns exact z_causal === 0.0 -> 1.00x & partial missing imputes to ridge.mu[i]', () => {
    const art = loadPoker8ArtifactSync(DEFAULT_POKER8_ARTIFACT_PATH);
    const emptyRes = scorePoker8Overlay({}, 'FLUSH_L', art);
    const nullRes = scorePoker8Overlay({
      btcVsEma30: null, btcVsEma7: undefined, btc24: '', distEma7d: Number.NaN,
      whaleLS: null, retailLong: undefined, oiChg1h: '', frBps: Number.NaN
    }, 'SQ_BLEED', art);
    assert.equal(emptyRes.zCausal, 0.0);
    assert.equal(emptyRes.pokerMult, 1.0);
    assert.equal(emptyRes.fallbackNeutral, true);
    assert.equal(nullRes.zCausal, 0.0);
    assert.equal(nullRes.pokerMult, 1.0);
    assert.equal(nullRes.fallbackNeutral, true);

    // Partial missingness: passing only distEma7d=5.0 vs passing distEma7d=5.0 + explicit ridge.mu[i] for other 7
    const mu = art.legs.FLUSH_L.ridge.mu;
    const explicitMu = Object.fromEntries(POKER8_FEATURES.map((f, idx) => [f, idx === 3 ? 5.0 : mu[idx]]));
    const partialRes = scorePoker8Overlay({ distEma7d: 5.0 }, 'FLUSH_L', art);
    const exactMuRes = scorePoker8Overlay(explicitMu, 'FLUSH_L', art);
    assert.equal(partialRes.imputedFeatures.length, 7);
    assert.ok(Math.abs(partialRes.zCausal - exactMuRes.zCausal) < 1e-12);
    assert.ok(Math.abs(partialRes.pokerMult - exactMuRes.pokerMult) < 1e-12);
  });

  // 4. Poker-8 end-to-end 0.80x weak-odds vs 1.20x high-odds sizing on FLUSH_L & SQ_BLEED (INV8H untouched)
  test('M2 Poker-8 Bet-Sizing Overlay scales FLUSH_L & SQ_BLEED in [0.80x, 1.20x] while keeping INV8H 1.50x', () => {
    const eng = new V9UnifiedEngine({ model: MOCK_MODEL, pokerModel: MOCK_POKER_MODEL, enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    const strongFeats = { chg24: -20, cvd: 25, oiChg1h: -5, whaleLS: 1.0 };

    const execFl = eng.processClosedBarSignals(t0, { btc4hRetDecimal: -0.055, btc24hRetDecimal: -0.09 }, [
      { leg: 'FLUSH_L', symbol: 'FL_HI', signalClose: 100, qv24Usd: 10_000_000, features: strongFeats, pokerFeatures: { distEma7d: 6.0 } },
      { leg: 'FLUSH_L', symbol: 'FL_LO', signalClose: 100, qv24Usd: 10_000_000, features: strongFeats, pokerFeatures: { distEma7d: -6.0 } }
    ]);
    assert.equal(execFl.length, 2);
    const hiFl = execFl.find((e) => e.symbol === 'FL_HI');
    const loFl = execFl.find((e) => e.symbol === 'FL_LO');
    assert.ok(Math.abs(hiFl.pokerMult - 1.20) < 1e-4);
    assert.ok(Math.abs(loFl.pokerMult - 0.80) < 1e-4);
    assert.ok(Math.abs(hiFl.notionalUsd - 100 * 1.40 * 1.20) < 0.05); // $168.00
    assert.ok(Math.abs(loFl.notionalUsd - 100 * 1.40 * 0.80) < 0.05); // $112.00

    const baseSq = { leg: 'SQ_BLEED', state: 'SQUEEZE_TRAP', chg24: -12, isBlockedSL: false, btcVsEma30: -2.0, qv24Usd: 15_000_000, signalClose: 10.5, prev3Close: 10.0 };
    const execSq = eng.processClosedBarSignals(t0 + M15_MS, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { ...baseSq, symbol: 'SQ_HI', pokerFeatures: { oiChg1h: 6.0 } },
      { ...baseSq, symbol: 'SQ_LO', pokerFeatures: { oiChg1h: -6.0 } },
      { leg: 'INV8H_REVERSAL', symbol: 'INV_UNTOUCHED', qv24Usd: 10_000_000, signalClose: 50, atrFrac: 0.04, rawSl: 0.06, tp2D: 0.12 }
    ]);
    const hiSq = execSq.find((e) => e.symbol === 'SQ_HI');
    const loSq = execSq.find((e) => e.symbol === 'SQ_LO');
    const inv = execSq.find((e) => e.symbol === 'INV_UNTOUCHED');
    assert.ok(Math.abs(hiSq.notionalUsd - 100 * 1.50 * 1.20) < 0.05); // $180.00
    assert.ok(Math.abs(loSq.notionalUsd - 100 * 1.50 * 0.80) < 0.05); // $120.00
    assert.equal(inv.sizingMult, 1.50);
    assert.equal(inv.notionalUsd, 150);
  });

  // 5. Strict ridge.mu[i] imputation on v6 Long ML scorer
  test('Strict ridge.mu[i] imputation on v6 ML scorer produces exact parity with explicit means', () => {
    const withMeans = scoreV9MlLong({ chg24: -10.0, cvd: 12.0, oiChg1h: -1.0, whaleLS: 1.5 }, MOCK_MODEL);
    const withMissing = scoreV9MlLong({ chg24: null, cvd: undefined, oiChg1h: '', whaleLS: Number.NaN }, MOCK_MODEL);
    assert.equal(withMissing.imputedFeatures.length, 4);
    assert.ok(Math.abs(withMeans.mlScore - withMissing.mlScore) < 1e-12);
    assert.equal(withMissing.q75Threshold, 0.42929);
  });

  // 6. CALM_L permanently disabled
  test('CALM_L permanently disabled when !isBtcFlush', () => {
    const eng = new V9UnifiedEngine({ model: MOCK_MODEL, enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    const res = eng.processClosedBarSignals(t0, { btc4hRetDecimal: -0.01, btc24hRetDecimal: -0.02 }, [
      { leg: 'FLUSH_L', symbol: 'AAAUSDT', signalClose: 10.0, qv24Usd: 12_000_000, features: { chg24: -20, cvd: 25, oiChg1h: -5, whaleLS: 1.0 } }
    ]);
    assert.equal(res.length, 0);
    assert.equal(eng.stats.calmLRejected, 1);
  });

  // 7. Leg 1 (FLUSH_L) C3 Severity Tiering (0.85x mild vs 1.40x deep) with neutral 1.00x fallback + Pace2
  test('Leg 1 FLUSH_L: 0.85x mild vs 1.40x deep sizing (1.00x neutral on missing poker metadata), Pace2 LONG', () => {
    const eng = new V9UnifiedEngine({ model: MOCK_MODEL, enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    const strongFeats = { chg24: -20, cvd: 25, oiChg1h: -5, whaleLS: 1.0 };

    const rMild = eng.processClosedBarSignals(t0, { btc4hRetDecimal: -0.035, btc24hRetDecimal: -0.04 }, [
      { leg: 'FLUSH_L', symbol: 'LOWVOL', signalClose: 10, qv24Usd: 3_000_000, features: strongFeats, pokerFeatures: {} },
      { leg: 'FLUSH_L', symbol: 'MILD1', signalClose: 100, qv24Usd: 8_000_000, features: strongFeats, pokerFeatures: {} }
    ]);
    assert.equal(eng.stats.flushVolRejected, 1);
    assert.equal(rMild.length, 1);
    assert.equal(rMild[0].pokerMult, 1.0);
    assert.equal(rMild[0].sizingMult, 0.85);
    assert.equal(rMild[0].notionalUsd, 85);
    assert.equal(eng.openPositions[0].stopPrice, 88);
    assert.equal(eng.openPositions[0].tpPrice, 125);

    const rDeep = eng.processClosedBarSignals(t0 + M15_MS, { btc4hRetDecimal: -0.055, btc24hRetDecimal: -0.06 }, [
      { leg: 'FLUSH_L', symbol: 'DEEP1', signalClose: 50, qv24Usd: 9_000_000, features: strongFeats, pokerFeatures: {} },
      { leg: 'FLUSH_L', symbol: 'DEEP2', signalClose: 50, qv24Usd: 9_000_000, features: strongFeats, pokerFeatures: {} }
    ]);
    assert.equal(rDeep.length, 1);
    assert.equal(rDeep[0].sizingMult, 1.40);
    assert.equal(rDeep[0].notionalUsd, 140);
    assert.equal(eng.stats.pace2Blocks, 1);
  });

  // 8. Leg 2 (SQ_BLEED): $10M vol floor + close[k] > close[k-3] bounce filter + 1.50x base sizing
  test('Leg 2 SQ_BLEED: $10M vol floor + close[k] > close[k-3] bounce filter + 1.50x neutral fallback', () => {
    const eng = new V9UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    const baseSq = { leg: 'SQ_BLEED', state: 'SQUEEZE_TRAP', chg24: -12.0, isBlockedSL: false, btcVsEma30: -2.5 };
    const res = eng.processClosedBarSignals(t0, { btc4hRetDecimal: -0.01, btc24hRetDecimal: -0.01 }, [
      { ...baseSq, symbol: 'SQ_LOWVOL', qv24Usd: 7_000_000, signalClose: 10.5, prev3Close: 10.0 },
      { ...baseSq, symbol: 'SQ_RED45M', qv24Usd: 15_000_000, signalClose: 9.8, prev3Close: 10.0 },
      { ...baseSq, symbol: 'SQ_FLAT45', qv24Usd: 15_000_000, signalClose: 10.0, prev3Close: 10.0 },
      { ...baseSq, symbol: 'SQ_PASS',   qv24Usd: 15_000_000, signalClose: 10.2, prev3Close: 10.0 }
    ]);
    assert.equal(eng.stats.sqVolRejected, 1);
    assert.equal(eng.stats.sqBounceRejected, 2);
    assert.equal(res.length, 1);
    assert.equal(res[0].symbol, 'SQ_PASS');
    assert.equal(res[0].pokerMult, 1.0);
    assert.equal(res[0].sizingMult, 1.50);
    assert.equal(res[0].notionalUsd, 150);
  });

  // 9. Leg 3 (INV8H_REVERSAL): 1.50x sizing, -0.50*ATR limit active on t+1, 8% cap, fillPrice SL/TP & 16-bar TTL
  test('Leg 3 INV8H_REVERSAL: 1.50x sizing, -0.50*ATR limit active on t+1, 8% cap & 16-bar TTL', () => {
    const eng = new V9UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    const res = eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { leg: 'INV8H_REVERSAL', symbol: 'INV1', qv24Usd: 8_000_000, signalClose: 100.0, atrFrac: 0.04, rawSl: 0.06, tp2D: 0.12 },
      { leg: 'INV8H_REVERSAL', symbol: 'INV_CAP', qv24Usd: 8_000_000, signalClose: 100.0, atrFrac: 0.30, rawSl: 0.06, tp2D: 0.12 }
    ]);
    assert.equal(res.length, 2);
    const ordInv1 = eng.pendingLimits.find((o) => o.symbol === 'INV1');
    const ordCap = eng.pendingLimits.find((o) => o.symbol === 'INV_CAP');
    assert.ok(ordInv1 && Math.abs(ordInv1.limitPrice - 98.0) < 1e-9);
    assert.equal(ordInv1.sizingMult, 1.50);
    assert.equal(ordInv1.notionalUsd, 150);
    assert.ok(ordCap && Math.abs(ordCap.limitPrice - 92.0) < 1e-9);

    eng.onClosedBarMarketUpdate(t0, new Map([['INV1', { open: 100, high: 101, low: 95, close: 99 }]]));
    assert.equal(eng.openPositions.length, 0);

    eng.onClosedBarMarketUpdate(t0 + M15_MS, new Map([
      ['INV1', { open: 99, high: 100, low: 97.5, close: 99.5 }],
      ['INV_CAP', { open: 100, high: 101, low: 95, close: 100 }]
    ]));
    assert.equal(eng.openPositions.length, 1);
    assert.equal(eng.openPositions[0].fillPrice, 98.0);
    assert.equal(eng.openPositions[0].notionalUsd, 150);
    assert.ok(Math.abs(eng.openPositions[0].stopPrice - 98.0 * 0.94) < 1e-9);
    assert.ok(Math.abs(eng.openPositions[0].tpPrice - 98.0 * 1.12) < 1e-9);

    for (let b = 2; b <= 16; b += 1) {
      eng.onClosedBarMarketUpdate(t0 + b * M15_MS, new Map([
        ['INV1', { open: 99, high: 100, low: 98, close: 99 }],
        ['INV_CAP', { open: 100, high: 101, low: 95, close: 100 }]
      ]));
    }
    assert.equal(eng.pendingLimits.length, 0);
    assert.equal(eng.stats.pendingLimitsExpired, 1);
  });

  // 10. Hard 150% Gross Portfolio Exposure Cap under C3M2 boosted sizing
  test('Hard 150% Gross Exposure Cap trims boosted 1.80x order to exact headroom & blocks excess', () => {
    const eng = new V9UnifiedEngine({ pokerModel: MOCK_POKER_MODEL, enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    for (let i = 0; i < 8; i += 1) {
      eng.openPositions.push({
        symbol: `PRE${i}`, side: 'LONG', bucket: 'FLUSH_L', entryTs: t0 - M15_MS,
        fillPrice: 100, stopPrice: 88, tpPrice: 125, notionalUsd: 177.5,
        sizingMult: 1.40, entryFeeBps: 20, entrySlipBps: 0, barsHeld: 1, maxHoldBars: 192
      });
    }
    assert.equal(eng.getTotalGrossNotionalUsd(), 1420);

    const baseSq = { leg: 'SQ_BLEED', state: 'SQUEEZE_TRAP', chg24: -10, isBlockedSL: false, btcVsEma30: -2, qv24Usd: 15_000_000, signalClose: 10.5, prev3Close: 10.0, pokerFeatures: { oiChg1h: 6.0 } };
    const exec = eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { ...baseSq, symbol: 'TRIM_ME' },
      { ...baseSq, symbol: 'BLOCK_ME' }
    ]);
    assert.equal(exec.length, 1);
    assert.equal(exec[0].notionalUsd, 80); // trimmed from $180 -> $80 headroom
    assert.equal(eng.getTotalGrossNotionalUsd(), 1500); // exact 150.0% ceiling
    assert.equal(eng.stats.grossCapTrims, 1);
    assert.equal(eng.stats.grossCapBlocks, 1);
    assert.equal(eng.stats.maxGrossExposurePctObserved, 150);
  });

  // 11. Causal Stagnation / Time-Decay Exits: 24h FLUSH_L & 12h SQ_BLEED (< +3.0%)
  test('Causal Stagnation Exit: closes FLUSH_L at 24h (96b) & SQ_BLEED at 12h (48b) iff unrealized < +3.0%', () => {
    const eng = new V9UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    eng.openPositions.push(
      { symbol: 'FL_STAG', side: 'LONG', bucket: 'FLUSH_L', entryTs: t0, fillPrice: 100, stopPrice: 88, tpPrice: 125, notionalUsd: 100, sizingMult: 1.0, entryFeeBps: 20, entrySlipBps: 0, barsHeld: 94, maxHoldBars: 192 },
      { symbol: 'FL_WIN',  side: 'LONG', bucket: 'FLUSH_L', entryTs: t0, fillPrice: 100, stopPrice: 88, tpPrice: 125, notionalUsd: 100, sizingMult: 1.0, entryFeeBps: 20, entrySlipBps: 0, barsHeld: 95, maxHoldBars: 192 },
      { symbol: 'SQ_STAG', side: 'SHORT', bucket: 'SQ_BLEED', entryTs: t0, fillPrice: 100, stopPrice: 108, tpPrice: 84, notionalUsd: 150, sizingMult: 1.5, entryFeeBps: 20, entrySlipBps: 0, barsHeld: 47, maxHoldBars: 96 },
      { symbol: 'SQ_WIN',  side: 'SHORT', bucket: 'SQ_BLEED', entryTs: t0, fillPrice: 100, stopPrice: 108, tpPrice: 84, notionalUsd: 150, sizingMult: 1.5, entryFeeBps: 20, entrySlipBps: 0, barsHeld: 47, maxHoldBars: 96 }
    );

    eng.onClosedBarMarketUpdate(t0 + M15_MS, new Map([
      ['FL_STAG', { open: 101, high: 102, low: 100, close: 101.0 }],
      ['FL_WIN',  { open: 103, high: 104, low: 102, close: 103.5 }],
      ['SQ_STAG', { open: 99,  high: 100, low: 98,  close: 98.5  }],
      ['SQ_WIN',  { open: 97,  high: 98,  low: 95,  close: 96.0  }]
    ]));
    assert.equal(eng.stats.exitsByReason.STAGNATION, 1);
    assert.equal(eng.closedTrades[0].symbol, 'SQ_STAG');
    assert.equal(eng.closedTrades[0].exitReason, 'STAGNATION');
    assert.equal(eng.openPositions.length, 3);

    eng.onClosedBarMarketUpdate(t0 + 2 * M15_MS, new Map([
      ['FL_STAG', { open: 102, high: 103, low: 101, close: 102.5 }],
      ['FL_WIN',  { open: 104, high: 105, low: 103, close: 104.0 }],
      ['SQ_WIN',  { open: 96,  high: 97,  low: 95,  close: 96.0  }]
    ]));
    assert.equal(eng.stats.exitsByReason.STAGNATION, 2);
    assert.equal(eng.closedTrades[1].symbol, 'FL_STAG');
    assert.equal(eng.closedTrades[1].exitReason, 'STAGNATION');
    assert.equal(eng.openPositions.length, 2);
  });

  // 12. Rolling 25-trade > 85 bps friction circuit breaker
  test('Friction Circuit Breaker trips above 85 bps over rolling 25 trades', () => {
    const eng = new V9UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    for (let i = 0; i < 25; i += 1) {
      eng._recordClosedTrade({
        ts: t0 + i * M15_MS, symbol: `SYM${i}`, side: 'SHORT', bucket: 'SQ_BLEED',
        exitReason: 'TP', entryPrice: 100, exitPrice: 99, notionalUsd: 100,
        netRetPct: 0.1, pnlUsd: 0.1, rtFrictionBps: 92.0
      });
    }
    assert.equal(eng.circuitBreakerTripped, true);
    assert.match(eng.circuitBreakerReason, /ROLLING_25_FRICTION_EXCEEDED/);
    const blocked = eng.processClosedBarSignals(t0 + 30 * M15_MS, { btc4hRetDecimal: -0.06, btc24hRetDecimal: -0.09 }, [
      { leg: 'INV8H_REVERSAL', symbol: 'BLK1', qv24Usd: 10_000_000, signalClose: 100, atrFrac: 0.04, rawSl: 0.05, tp2D: 0.10 }
    ]);
    assert.equal(blocked.length, 0);
    assert.equal(eng.stats.circuitBreakerBlocks, 1);
  });

  // 13. Hard 25% Portfolio Peak-to-Trough Drawdown Kill-Switch
  test('Hard 25% Peak-to-Trough Drawdown Kill-Switch cancels pending limits & halts entries', () => {
    const eng = new V9UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { leg: 'INV8H_REVERSAL', symbol: 'PEND1', qv24Usd: 10_000_000, signalClose: 100, atrFrac: 0.04, rawSl: 0.05, tp2D: 0.10 }
    ]);
    assert.equal(eng.pendingLimits.length, 1);

    eng._recordClosedTrade({
      ts: t0 + M15_MS, symbol: 'CRASH1', side: 'LONG', bucket: 'FLUSH_L',
      exitReason: 'SL', entryPrice: 100, exitPrice: 74.5, notionalUsd: 1000,
      netRetPct: -25.5, pnlUsd: -255.0, rtFrictionBps: 40.0
    });
    assert.equal(eng.killSwitchTripped, true);
    assert.equal(eng.pendingLimits.length, 0);
    assert.equal(eng.stats.pendingLimitsCancelled, 1);

    const after = eng.processClosedBarSignals(t0 + 2 * M15_MS, { btc4hRetDecimal: -0.06, btc24hRetDecimal: -0.09 }, [
      { leg: 'INV8H_REVERSAL', symbol: 'AFTER_KS', qv24Usd: 10_000_000, signalClose: 100, atrFrac: 0.04, rawSl: 0.05, tp2D: 0.10 }
    ]);
    assert.equal(after.length, 0);
    assert.equal(eng.stats.killSwitchBlocks, 1);
  });

  // 14. Atomic state persistence & zero collision between instances
  test('Atomic persistence round-trip (v9-unified-c3m2-1) & zero state collision across instances', () => {
    const t0 = 1_760_000_000_000;
    const engA = new V9UnifiedEngine({ stateFilePath: STATE_A, auditLogPath: AUDIT_A });
    const engB = new V9UnifiedEngine({ stateFilePath: STATE_B, enableAuditLog: false });

    engA.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { leg: 'INV8H_REVERSAL', symbol: 'ISO_A', qv24Usd: 10_000_000, signalClose: 50, atrFrac: 0.04, rawSl: 0.05, tp2D: 0.10 }
    ]);
    engA.markBarCloseProcessed(t0);
    const saved = engA.saveStateAtomic();
    assert.equal(saved.schemaVersion, 'v9-unified-c3m2-1');
    engB.saveStateAtomic();

    const restoredA = new V9UnifiedEngine({ stateFilePath: STATE_A, enableAuditLog: false });
    const restoredB = new V9UnifiedEngine({ stateFilePath: STATE_B, enableAuditLog: false });
    assert.equal(restoredA.loadStateSafe(), true);
    assert.equal(restoredB.loadStateSafe(), true);
    assert.equal(restoredA.pendingLimits.length, 1);
    assert.equal(restoredA.pendingLimits[0].symbol, 'ISO_A');
    assert.equal(restoredA.shouldProcessBarClose(t0), false);
    assert.equal(restoredB.pendingLimits.length, 0);
    assert.equal(fs.existsSync(AUDIT_A), true);
  });

  console.log(`\nALL ${passed}/${passed} V9 UNIFIED ENGINE (C3M2) VERIFICATION TESTS PASSED.`);
} finally {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
}
