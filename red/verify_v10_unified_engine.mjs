#!/usr/bin/env node
/**
 * Comprehensive Offline Verification Suite for `red/v10UnifiedEngine.js` (Promoted v10-C 6-Leg Engine: V10B+BOTH-RAW)
 * Zero HTTP Server, strictly isolated in `red/`.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  V10UnifiedEngine,
  scoreV10MlLong,
  scorePoker8Overlay,
  loadPoker8ArtifactSync,
  DEFAULT_POKER8_ARTIFACT_PATH,
  POKER8_FEATURES,
  M1_MS,
  M15_MS,
  HOUR_MS
} from './v10UnifiedEngine.js';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'v10_c_unified_test_'));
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
  console.log('Running V10-C Unified Engine Offline Verification Suite (6 Legs)...');

  // 1. Safety locks: LIVE_TRADING & S4 +15 bps funding hard floor & v10-C defaults
  test('Safety Locks: LIVE_TRADING=false default, v10-C 6-leg defaults (N100/TP-Q5/1M-Q5), throws without liveAdapter or s4MinFundingBps < 15', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    assert.equal(eng.LIVE_TRADING, false);
    assert.equal(eng.mode, 'PAPER_SANDBOX');
    assert.equal(eng.cfg.engineLabel, 'v10-C-UNIFIED');
    assert.equal(eng.cfg.maxGrossExposureMult, 1.50);
    assert.equal(eng.cfg.maxNetSideExposureMult, 1.00);
    assert.equal(eng.cfg.makerTpEnabled, true);
    assert.equal(eng.cfg.makerTpQueueClearanceBps, 5.0);
    assert.deepEqual(
      eng.cfg.makerTpBuckets,
      ['FLUSH_L', 'SQ_BLEED', 'EUPHORIA_S4', 'SL48_LIM', 'FLIPS_INV8H']
    );
    assert.equal(eng.cfg.s4QueueClearanceBps, 5.0);
    assert.equal(eng.cfg.sl48QueueClearanceBps, 5.0);
    assert.equal(eng.cfg.flipsQueueClearanceBps, 5.0);
    assert.equal(eng.cfg.sl48MaxHoldBars, 192);
    assert.equal(eng.cfg.flipsMaxHoldBars, 32);
    assert.ok(eng.pokerModel && eng.pokerModel.schemaVersion === 'poker8-overlay-1');
    assert.throws(() => new V10UnifiedEngine({ LIVE_TRADING: true, enableAuditLog: false }), /SAFETY LOCK/);
    assert.throws(() => new V10UnifiedEngine({ s4MinFundingBps: 12.0, enableAuditLog: false }), /s4MinFundingBps/);
  });

  // 2. Frozen Poker-8 artifact loading & bounded [0.80x, 1.20x] overlay
  test('Frozen red/poker8ModelArtifact.json loads cleanly & produces bounded [0.80x, 1.20x] overlays', () => {
    const art = loadPoker8ArtifactSync(DEFAULT_POKER8_ARTIFACT_PATH);
    assert.equal(art.schemaVersion, 'poker8-overlay-1');
    assert.deepEqual(art.features, [...POKER8_FEATURES]);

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

  // 3. Strict ridge.mu[i] imputation on both scoreV10MlLong and scorePoker8Overlay + neutral fallback
  test('Missing-feature imputation strictly uses ridge.mu[i] & empty Poker-8 returns exact 1.00x neutral', () => {
    const withMeans = scoreV10MlLong({ chg24: -10.0, cvd: 12.0, oiChg1h: -1.0, whaleLS: 1.5 }, MOCK_MODEL);
    const withMissing = scoreV10MlLong({ chg24: null, cvd: undefined, oiChg1h: '', whaleLS: Number.NaN }, MOCK_MODEL);
    assert.equal(withMissing.imputedFeatures.length, 4);
    assert.ok(Math.abs(withMeans.mlScore - withMissing.mlScore) < 1e-12);

    const art = loadPoker8ArtifactSync(DEFAULT_POKER8_ARTIFACT_PATH);
    const emptyRes = scorePoker8Overlay({}, 'FLUSH_L', art);
    assert.equal(emptyRes.zCausal, 0.0);
    assert.equal(emptyRes.pokerMult, 1.0);
    assert.equal(emptyRes.fallbackNeutral, true);

    const mu = art.legs.FLUSH_L.ridge.mu;
    const explicitMu = Object.fromEntries(POKER8_FEATURES.map((f, idx) => [f, idx === 3 ? 5.0 : mu[idx]]));
    const partialRes = scorePoker8Overlay({ distEma7d: 5.0 }, 'FLUSH_L', art);
    const exactMuRes = scorePoker8Overlay(explicitMu, 'FLUSH_L', art);
    assert.equal(partialRes.imputedFeatures.length, 7);
    assert.ok(Math.abs(partialRes.zCausal - exactMuRes.zCausal) < 1e-12);
    assert.ok(Math.abs(partialRes.pokerMult - exactMuRes.pokerMult) < 1e-12);
  });

  // 4. CALM_L permanently disabled
  test('CALM_L permanently disabled when !isBtcFlush', () => {
    const eng = new V10UnifiedEngine({ model: MOCK_MODEL, enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    const res = eng.processClosedBarSignals(t0, { btc4hRetDecimal: -0.01, btc24hRetDecimal: -0.02 }, [
      { leg: 'FLUSH_L', symbol: 'AAAUSDT', signalClose: 10.0, qv24Usd: 12_000_000, features: { chg24: -20, cvd: 25, oiChg1h: -5, whaleLS: 1.0 } }
    ]);
    assert.equal(res.length, 0);
    assert.equal(eng.stats.calmLRejected, 1);
  });

  // 5. Leg 1 (FLUSH_L) + EX1-STRICT-5B: 4 bps touch does NOT fill, 5 bps trade-through fills Maker @ sig_close
  test('Leg 1 FLUSH_L + EX1-STRICT-5B LONG queue-clearance: 4 bps touch does NOT fill; >= 5 bps fills Maker @ sig_close', () => {
    const eng = new V10UnifiedEngine({ model: MOCK_MODEL, pokerModel: MOCK_POKER_MODEL, enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    const strongFeats = { chg24: -20, cvd: 25, oiChg1h: -5, whaleLS: 1.0 };

    const res = eng.processClosedBarSignals(t0, { btc4hRetDecimal: -0.055, btc24hRetDecimal: -0.09 }, [
      { leg: 'FLUSH_L', symbol: 'FL_MAKER', signalClose: 100.0, qv24Usd: 12_000_000, features: strongFeats, pokerFeatures: { distEma7d: 6.0 } }
    ]);
    assert.equal(res.length, 1);
    assert.equal(res[0].action, 'EX1_POST_ONLY_PLACED');
    assert.ok(Math.abs(res[0].notionalUsd - 100 * 1.40 * 1.20) < 0.05);

    eng.onClosed1mBarUpdate(t0, new Map([['FL_MAKER', { open: 100, high: 100, low: 95, close: 99 }]]));
    assert.equal(eng.openPositions.length, 0);

    const ev1 = eng.onClosed1mBarUpdate(t0 + M1_MS, new Map([['FL_MAKER', { open: 100.1, high: 100.2, low: 99.96, close: 100.05 }]]));
    assert.equal(ev1.length, 0);

    const ev2 = eng.onClosed1mBarUpdate(t0 + 2 * M1_MS, new Map([['FL_MAKER', { open: 100.05, high: 100.1, low: 99.90, close: 100.0 }]]));
    assert.equal(ev2.length, 1);
    assert.equal(ev2[0].action, 'EX1_MAKER_FILL');
    assert.equal(ev2[0].fillPrice, 100.0);
    assert.equal(eng.openPositions[0].entryFeeBps, 5);
    assert.equal(eng.stats.ex1MakerFills, 1);
  });

  // 6. Leg 2 (SQ_BLEED) + EX1-STRICT-5B: 3m TTL expiry -> TAKER_FALLBACK_PENDING -> minute 4 open Taker fill
  test('Leg 2 SQ_BLEED + EX1-STRICT-5B SHORT TTL transition: 3m without 5 bps clearance -> minute 4 Market Taker fallback', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    const baseSq = { leg: 'SQ_BLEED', state: 'SQUEEZE_TRAP', chg24: -12.0, isBlockedSL: false, btcVsEma30: -2.5 };

    const res = eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { ...baseSq, symbol: 'SQ_LOWVOL', qv24Usd: 7_000_000, signalClose: 100, prev3Close: 99 },
      { ...baseSq, symbol: 'SQ_NO_BNC', qv24Usd: 15_000_000, signalClose: 99, prev3Close: 100 },
      { ...baseSq, symbol: 'SQ_FB',     qv24Usd: 15_000_000, signalClose: 100.0, prev3Close: 99.0 }
    ]);
    assert.equal(eng.stats.sqVolRejected, 1);
    assert.equal(eng.stats.sqBounceRejected, 1);
    assert.equal(res.length, 1);

    eng.onClosed1mBarUpdate(t0 + 1 * M1_MS, new Map([['SQ_FB', { open: 99.9, high: 100.00, low: 99.7, close: 99.8 }]]));
    eng.onClosed1mBarUpdate(t0 + 2 * M1_MS, new Map([['SQ_FB', { open: 99.8, high: 100.04, low: 99.6, close: 99.7 }]]));
    eng.onClosed1mBarUpdate(t0 + 3 * M1_MS, new Map([['SQ_FB', { open: 99.7, high: 99.90,  low: 99.5, close: 99.6 }]]));
    assert.equal(eng.pendingEx1Orders[0].state, 'TAKER_FALLBACK_PENDING');

    const ev4 = eng.onClosed1mBarUpdate(t0 + 4 * M1_MS, new Map([['SQ_FB', { open: 99.50, high: 99.7, low: 99.2, close: 99.4 }]]));
    assert.equal(ev4[0].action, 'EX1_TAKER_FALLBACK');
    assert.equal(eng.openPositions[0].entryFeeBps, 20);
    assert.ok(Math.abs(eng.openPositions[0].entrySlipBps - 50.0) < 1e-6);
  });

  // 7. EX1 missing-1m-feed graceful fallback + conservative fill-bar SL_FILL_BAR
  test('EX1 graceful 15m fallback when 1m feed is absent & conservative fill-bar SL_FILL_BAR check', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    const baseSq = { leg: 'SQ_BLEED', state: 'SQUEEZE_TRAP', chg24: -10, isBlockedSL: false, btcVsEma30: -2, qv24Usd: 15_000_000, prev3Close: 99 };

    eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { ...baseSq, symbol: 'SQ_NO1M', signalClose: 100.0 },
      { ...baseSq, symbol: 'SQ_SLFB', signalClose: 100.0 }
    ]);

    const evSl = eng.onClosed1mBarUpdate(t0 + M1_MS, new Map([
      ['SQ_SLFB', { open: 100.0, high: 108.5, low: 99.9, close: 107.0 }]
    ]));
    assert.equal(evSl[0].action, 'SL_FILL_BAR');

    eng.onClosedBarMarketUpdate(t0 + M15_MS, new Map([
      ['SQ_NO1M', { open: 99.8, high: 100.2, low: 99.0, close: 99.5 }]
    ]));
    assert.equal(eng.openPositions.length, 1);
    assert.equal(eng.openPositions[0].symbol, 'SQ_NO1M');
    assert.equal(eng.openPositions[0].entryFeeBps, 20);
  });

  // 8. Leg 3 (INV8H_REVERSAL): 1.50x sizing, -0.50*ATR limit active t+1, 8% cap & 16-bar TTL
  test('Leg 3 INV8H_REVERSAL: 1.50x sizing, -0.50*ATR limit active t+1, 8% cap & 16-bar TTL', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    const res = eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { leg: 'INV8H_REVERSAL', symbol: 'INV1', qv24Usd: 8_000_000, signalClose: 100.0, atrFrac: 0.04, rawSl: 0.06, tp2D: 0.12 },
      { leg: 'INV8H_REVERSAL', symbol: 'INV_CAP', qv24Usd: 8_000_000, signalClose: 100.0, atrFrac: 0.30, rawSl: 0.06, tp2D: 0.12 }
    ]);
    assert.equal(res.length, 2);
    assert.ok(Math.abs(eng.pendingLimits.find((o) => o.symbol === 'INV1').limitPrice - 98.0) < 1e-9);
    assert.ok(Math.abs(eng.pendingLimits.find((o) => o.symbol === 'INV_CAP').limitPrice - 92.0) < 1e-9);

    eng.onClosedBarMarketUpdate(t0 + M15_MS, new Map([
      ['INV1', { open: 99, high: 100, low: 97.5, close: 99.5 }],
      ['INV_CAP', { open: 100, high: 101, low: 95, close: 100 }]
    ]));
    assert.equal(eng.openPositions.length, 1);
    assert.equal(eng.openPositions[0].fillPrice, 98.0);
    assert.equal(eng.openPositions[0].notionalUsd, 150);

    for (let b = 2; b <= 16; b += 1) {
      eng.onClosedBarMarketUpdate(t0 + b * M15_MS, new Map([
        ['INV1', { open: 99, high: 100, low: 98, close: 99 }],
        ['INV_CAP', { open: 100, high: 101, low: 95, close: 100 }]
      ]));
    }
    assert.equal(eng.pendingLimits.length, 0);
    assert.equal(eng.stats.pendingLimitsExpired, 1);
  });

  // 9. Leg 4 (EUPHORIA_S4) S4-1M-Q5: 1m >= 5 bps queue clearance, minute-by-minute SL ordering & 240m TTL
  test('Leg 4 S4-1M-Q5: 1m 4 bps touch does NOT fill, >= 5 bps fills Maker, minute-by-minute SL & 240m TTL', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    const baseS4 = { leg: 'EUPHORIA_S4', qv24Usd: 15_000_000, frBps: 18.0, ret24hPct: 22.0, signalClose: 100.0, prev3Close: 102.0, atr14: 4.0 };

    const res = eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { ...baseS4, symbol: 'BTCUSDT' },
      { ...baseS4, symbol: 'S4_LOWVOL', qv24Usd: 8_000_000 },
      { ...baseS4, symbol: 'S4_LOWFR',  frBps: 14.9 },
      { ...baseS4, symbol: 'S4_LOWRET', ret24hPct: 14.5 },
      { ...baseS4, symbol: 'S4_NOSTALL', prev3Close: 100.0 },
      { ...baseS4, symbol: 'S4_OK1' }, // lim = 101.0, req Q5 = 101.0505
      { ...baseS4, symbol: 'S4_OK2' }
    ]);
    const paceRes = eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { ...baseS4, symbol: 'S4_PACE3' }
    ]);
    assert.equal(paceRes.length, 0);
    assert.equal(eng.stats.pace2Blocks, 1);
    assert.equal(res.length, 2);

    const ev1 = eng.onClosed1mBarUpdate(t0 + M1_MS, new Map([
      ['S4_OK1', { open: 100.5, high: 101.04, low: 100.2, close: 100.8 }],
      ['S4_OK2', { open: 100.0, high: 100.5,  low: 99.8,  close: 100.1 }]
    ]));
    assert.equal(ev1.length, 0);
    assert.equal(eng.openPositions.length, 0);

    const ev2 = eng.onClosed1mBarUpdate(t0 + 2 * M1_MS, new Map([
      ['S4_OK1', { open: 100.8, high: 101.06, low: 100.5, close: 100.6 }],
      ['S4_OK2', { open: 100.1, high: 100.4,  low: 99.9,  close: 100.0 }]
    ]));
    assert.equal(ev2.length, 1);
    assert.equal(ev2[0].action, 'S4_1M_Q5_FILL');
    assert.equal(eng.stats.s4Maker1mFills, 1);
    assert.equal(eng.openPositions[0].fillPrice, 101.0);
    assert.equal(eng.openPositions[0].entryFeeBps, 5);

    const ev3 = eng.onClosed1mBarUpdate(t0 + 3 * M1_MS, new Map([
      ['S4_OK1', { open: 105.0, high: 111.5, low: 104.0, close: 110.0 }],
      ['S4_OK2', { open: 100.0, high: 100.4, low: 99.9,  close: 100.0 }]
    ]));
    assert.equal(ev3.length, 1);
    assert.equal(ev3[0].action, 'SL');
    assert.equal(eng.openPositions.length, 0);

    for (let m = 4; m <= 240; m += 1) {
      eng.onClosed1mBarUpdate(t0 + m * M1_MS, new Map([
        ['S4_OK2', { open: 100.0, high: 100.5, low: 99.9, close: 100.0 }]
      ]));
    }
    assert.equal(eng.pendingLimits.length, 0);
    assert.equal(eng.stats.pendingLimitsExpired, 1);
  });

  // 10. Leg 5 (SL48_LIM): -0.50*ATR Buy-Limit, 1M-Q5 >= 5 bps clearance, 240m TTL, TP-Q5, Pace2 & ZERO stagnation cut
  test('Leg 5 SL48_LIM (STRONG_LONG): 1M-Q5 >= 5 bps clearance, active t+1, 240m TTL, TP-Q5 & full 48h hold (no stagnation cut)', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;

    // Code routing ('STRONG_LONG' -> SL48_LIM), volume gate ($5M), 8% pullback cap, Pace2 (max 2 / 4h)
    const res = eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { code: 'STRONG_LONG', symbol: 'SL_LOWVOL', qv24Usd: 3_000_000, signalClose: 100.0, atrFrac: 0.04 },
      { code: 'STRONG_LONG', symbol: 'SL_OK1',    qv24Usd: 12_000_000, signalClose: 100.0, atrFrac: 0.04 }, // lim = 98.0, Q5 = 97.951
      { code: 'STRONG_LONG', symbol: 'SL_OK2',    qv24Usd: 12_000_000, signalClose: 100.0, atrFrac: 0.30 }  // lim = 92.0 (8% cap)
    ]);
    assert.equal(eng.stats.sl48VolRejected, 1);
    assert.equal(res.length, 2);
    assert.equal(res[0].leg, 'SL48_LIM');
    assert.equal(res[0].notionalUsd, 100); // 1.00x base slot
    assert.ok(Math.abs(eng.pendingLimits.find((o) => o.symbol === 'SL_OK1').limitPrice - 98.0) < 1e-9);
    assert.ok(Math.abs(eng.pendingLimits.find((o) => o.symbol === 'SL_OK2').limitPrice - 92.0) < 1e-9);

    // 3rd SL48_LIM within 4h blocked by Pace2
    const paceBlocked = eng.processClosedBarSignals(t0 + M15_MS, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { code: 'STRONG_LONG', symbol: 'SL_PACE3', qv24Usd: 12_000_000, signalClose: 100.0, atrFrac: 0.04 }
    ]);
    assert.equal(paceBlocked.length, 0);
    assert.equal(eng.stats.pace2Blocks, 1);

    // Same-minute t0 bar MUST NOT fill (active strictly starting minute t+1)
    const ev0 = eng.onClosed1mBarUpdate(t0, new Map([['SL_OK1', { open: 100, high: 100, low: 95, close: 99 }]]));
    assert.equal(ev0.length, 0);
    assert.equal(eng.openPositions.length, 0);

    // Minute 1: touches 97.97 (3.06 bps < 5 bps required) -> MUST NOT FILL
    const ev1 = eng.onClosed1mBarUpdate(t0 + M1_MS, new Map([
      ['SL_OK1', { open: 99.0, high: 99.2, low: 97.97, close: 98.5 }],
      ['SL_OK2', { open: 99.0, high: 99.5, low: 95.0,  close: 98.0 }]
    ]));
    assert.equal(ev1.length, 0);
    assert.equal(eng.openPositions.length, 0);

    // Minute 2: clears 97.95 (<= 97.951) -> Fills SL48_1M_Q5_FILL Maker at 98.0 (SL=86.24, TP=122.50)
    const ev2 = eng.onClosed1mBarUpdate(t0 + 2 * M1_MS, new Map([
      ['SL_OK1', { open: 98.5, high: 98.6, low: 97.94, close: 98.2 }],
      ['SL_OK2', { open: 98.0, high: 98.5, low: 95.0,  close: 98.0 }]
    ]));
    assert.equal(ev2.length, 1);
    assert.equal(ev2[0].action, 'SL48_1M_Q5_FILL');
    assert.equal(eng.stats.sl48Maker1mFills, 1);
    assert.equal(eng.stats.fillsByBucket.SL48_LIM, 1);
    assert.equal(eng.openPositions[0].fillPrice, 98.0);
    assert.equal(eng.openPositions[0].entryFeeBps, 5);
    assert.equal(eng.openPositions[0].maxHoldBars, 192);

    // Advance SL_OK1 to 24h (96 bars) with flat +1.0% unrealized PnL -> MUST NOT stagnation-exit!
    eng.openPositions[0].barsHeld = 95;
    eng.openPositions[0].saw1mFeedSinceLast15m = false;
    eng.onClosedBarMarketUpdate(t0 + 96 * M15_MS, new Map([
      ['SL_OK1', { open: 98.5, high: 99.5, low: 98.0, close: 98.98 }] // +1.0% < +3.0%
    ]));
    assert.equal(eng.openPositions.length, 1, 'SL48_LIM must NOT cut at 24h stagnation');
    assert.equal(eng.stats.exitsByReason.STAGNATION, 0);

    // TP-Q5 check on SL_OK1 (tpPrice = 122.50, req Q5 = 122.56125):
    // 1) Touch 122.53 (2.4 bps) -> missed TP touch, stays open
    const evTpMiss = eng.onClosed1mBarUpdate(t0 + 96 * M15_MS + M1_MS, new Map([
      ['SL_OK1', { open: 122.0, high: 122.53, low: 121.8, close: 122.1 }]
    ]));
    assert.equal(evTpMiss.length, 0);
    assert.equal(eng.stats.makerTpMissedTouches, 1);
    assert.equal(eng.openPositions.length, 1);

    // 2) Clear 122.60 (>= 122.56125) -> TP_MAKER exit (5 bps exit fee, 10 bps RT total)
    const evTpHit = eng.onClosed1mBarUpdate(t0 + 96 * M15_MS + 2 * M1_MS, new Map([
      ['SL_OK1', { open: 122.1, high: 122.60, low: 122.0, close: 122.4 }]
    ]));
    assert.equal(evTpHit.length, 1);
    assert.equal(evTpHit[0].action, 'TP_MAKER');
    assert.equal(evTpHit[0].exitFeeBps, 5);
    assert.equal(eng.closedTrades[0].rtFrictionBps, 10);

    // SL_OK2 expires cleanly at minute 240
    for (let m = 3; m <= 240; m += 1) {
      eng.onClosed1mBarUpdate(t0 + m * M1_MS, new Map([
        ['SL_OK2', { open: 98.0, high: 98.5, low: 95.0, close: 98.0 }]
      ]));
    }
    assert.equal(eng.pendingLimits.length, 0);
    assert.equal(eng.stats.pendingLimitsExpired, 1);
  });

  // 11. Leg 6 (FLIPS_INV8H): FLIP_SHORT -> LONG, 1M-Q5 >= 5 bps clearance, fill-bar SL ordering (2% slip) & 8h MAX_HOLD
  test('Leg 6 FLIPS_INV8H (FLIP_SHORT -> LONG): 1M-Q5 >= 5 bps clearance, fill-bar SL (2% slip), 8h hold & 240m TTL', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;

    const res = eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { code: 'FLIP_SHORT', symbol: 'FL_LOWV', qv24Usd: 4_000_000, signalClose: 100.0, atrFrac: 0.04 },
      { code: 'FLIP_SHORT', symbol: 'FL_OK',   qv24Usd: 10_000_000, signalClose: 100.0, atrFrac: 0.04 }, // lim=98.0, Q5=97.951
      { code: 'FLIP_SHORT', symbol: 'FL_SLFB', qv24Usd: 10_000_000, signalClose: 100.0, atrFrac: 0.04 }  // lim=98.0, SL=88.2
    ]);
    assert.equal(eng.stats.flipsVolRejected, 1);
    assert.equal(res.length, 2);
    assert.equal(res[0].leg, 'FLIPS_INV8H');
    assert.equal(res[0].notionalUsd, 100);

    // Minute 1: FL_OK touches 97.98 (2 bps) -> NO FILL; FL_SLFB crashes through lim & -10% SL (88.2) on fill minute -> SL_FILL_BAR with 2% slip
    const ev1 = eng.onClosed1mBarUpdate(t0 + M1_MS, new Map([
      ['FL_OK',   { open: 99.0, high: 99.1, low: 97.98, close: 98.5 }],
      ['FL_SLFB', { open: 98.5, high: 98.5, low: 87.5,  close: 88.0 }]
    ]));
    assert.equal(ev1.length, 1);
    assert.equal(ev1[0].action, 'SL_FILL_BAR');
    assert.equal(ev1[0].symbol, 'FL_SLFB');
    assert.equal(eng.stats.exitsByReason.SL_FILL_BAR, 1);
    assert.ok(Math.abs(eng.closedTrades[0].exitPrice - 88.2 * 0.98) < 1e-4, 'FLIPS_INV8H SL must apply 2% stop slip');

    // Minute 2: FL_OK clears 97.94 (<= 97.951) -> Fills Maker at 98.0 (maxHoldBars = 32 = 8h)
    const ev2 = eng.onClosed1mBarUpdate(t0 + 2 * M1_MS, new Map([
      ['FL_OK', { open: 98.5, high: 98.6, low: 97.94, close: 98.2 }]
    ]));
    assert.equal(ev2.length, 1);
    assert.equal(ev2[0].action, 'FLIPS_1M_Q5_FILL');
    assert.equal(eng.stats.flipsMaker1mFills, 2);
    assert.equal(eng.openPositions[0].maxHoldBars, 32);

    // Advance FL_OK to bar 32 (8h) -> closes cleanly as MAX_HOLD
    eng.openPositions[0].barsHeld = 31;
    eng.onClosedBarMarketUpdate(t0 + 32 * M15_MS, new Map([
      ['FL_OK', { open: 100.0, high: 101.0, low: 99.5, close: 100.5 }]
    ]));
    assert.equal(eng.openPositions.length, 0);
    assert.equal(eng.stats.exitsByReason.MAX_HOLD, 1);
  });

  // 12. N100 Multi-Long Trimming & Blocking across ALL 4 LONG legs (`FLUSH_L`, `INV8H_REVERSAL`, `SL48_LIM`, `FLIPS_INV8H`)
  test('N100 Multi-Long Cap trims & blocks across FLUSH_L + INV8H_REVERSAL + SL48_LIM + FLIPS_INV8H while allowing SHORT hedges up to 150% gross', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    // Pre-populate $930 LONG across FLUSH_L ($430) + INV8H_REVERSAL ($300) + SL48_LIM ($200) -> $70 net-long headroom to $1,000
    eng.openPositions.push(
      { symbol: 'L_FL1',  side: 'LONG', bucket: 'FLUSH_L',        entryTs: t0 - M15_MS, fillPrice: 100, stopPrice: 88, tpPrice: 125, notionalUsd: 430, sizingMult: 1.4, entryFeeBps: 5, entrySlipBps: 0, barsHeld: 1, maxHoldBars: 192 },
      { symbol: 'L_INV1', side: 'LONG', bucket: 'INV8H_REVERSAL', entryTs: t0 - M15_MS, fillPrice: 100, stopPrice: 92, tpPrice: 116, notionalUsd: 300, sizingMult: 1.5, entryFeeBps: 5, entrySlipBps: 0, barsHeld: 1, maxHoldBars: 32 },
      { symbol: 'L_SL1',  side: 'LONG', bucket: 'SL48_LIM',       entryTs: t0 - M15_MS, fillPrice: 100, stopPrice: 88, tpPrice: 125, notionalUsd: 200, sizingMult: 1.0, entryFeeBps: 5, entrySlipBps: 0, barsHeld: 1, maxHoldBars: 192 }
    );
    assert.equal(eng.getNetDirectionalNotionalUsd().netLongUsd, 930);

    // Next LONG ($100 SL48_LIM) must be TRIMMED to $70 (netLong = $1,000 = 100%), and a subsequent FLIPS_INV8H LONG must be BLOCKED!
    const res1 = eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { code: 'STRONG_LONG', symbol: 'SL_TRIM', qv24Usd: 10_000_000, signalClose: 100, atrFrac: 0.04 }
    ]);
    assert.equal(res1.length, 1);
    assert.equal(res1[0].notionalUsd, 70);
    assert.equal(eng.stats.netSideCapTrims, 1);
    assert.equal(eng.getNetDirectionalNotionalUsd().netLongUsd, 1000);

    const res2 = eng.processClosedBarSignals(t0 + M15_MS, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { code: 'FLIP_SHORT', symbol: 'FL_BLK', qv24Usd: 10_000_000, signalClose: 100, atrFrac: 0.04 }
    ]);
    assert.equal(res2.length, 0);
    assert.equal(eng.stats.netSideCapBlocks, 1);

    // Opposite-side SHORT ($150 SQ_BLEED + $100 EUPHORIA_S4) IS ALLOWED (gross $1,000 -> $1,250 <= $1,500)
    const resShort = eng.processClosedBarSignals(t0 + 2 * M15_MS, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { leg: 'SQ_BLEED', symbol: 'SQ_HEDGE', state: 'SQUEEZE_TRAP', chg24: -10, isBlockedSL: false, btcVsEma30: -2, qv24Usd: 15_000_000, signalClose: 100, prev3Close: 99 },
      { leg: 'EUPHORIA_S4', symbol: 'S4_HEDGE', qv24Usd: 15_000_000, frBps: 20, ret24hPct: 25, signalClose: 100, prev3Close: 102, atr14: 4 }
    ]);
    assert.equal(resShort.length, 2);
    const expAfter = eng.getNetDirectionalNotionalUsd();
    assert.equal(expAfter.grossNotionalUsd, 1250);
    assert.equal(expAfter.netLongUsd, 750);
    assert.equal(eng.stats.maxNetLongExposurePctObserved, 100);
    assert.equal(eng.stats.maxGrossExposurePctObserved, 125);
  });

  // 13. Hard 150% Gross Portfolio Exposure Cap across balanced two-sided positions
  test('Hard 150% Gross Exposure Cap trims & blocks balanced two-sided positions at exact 150% ceiling', () => {
    const eng = new V10UnifiedEngine({ pokerModel: MOCK_POKER_MODEL, enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    for (let i = 0; i < 3; i += 1) {
      eng.openPositions.push(
        { symbol: `BL${i}`, side: 'LONG',  bucket: 'FLUSH_L',  entryTs: t0 - M15_MS, fillPrice: 100, stopPrice: 88,  tpPrice: 125, notionalUsd: 200, sizingMult: 1.4, entryFeeBps: 5, entrySlipBps: 0, barsHeld: 1, maxHoldBars: 192 },
        { symbol: `BS${i}`, side: 'SHORT', bucket: 'SQ_BLEED', entryTs: t0 - M15_MS, fillPrice: 100, stopPrice: 108, tpPrice: 84,  notionalUsd: 200, sizingMult: 1.5, entryFeeBps: 5, entrySlipBps: 0, barsHeld: 1, maxHoldBars: 96 }
      );
    }
    eng.pendingLimits.push({ symbol: 'PL1', bucket: 'EUPHORIA_S4', side: 'SHORT', placedTs: t0 - M15_MS, limitPrice: 101, notionalUsd: 110, sizingMult: 1.0, barsElapsed: 0, ttlBars: 16 });
    eng.pendingEx1Orders.push({ symbol: 'EX1', bucket: 'FLUSH_L', side: 'LONG', placedTs: t0 - M1_MS, limitPrice: 100, slPct: 0.12, tpPct: 0.25, maxHoldBars: 192, notionalUsd: 110, sizingMult: 1.0, minsElapsed: 0, state: 'POST_ONLY_WAITING' });
    assert.equal(eng.getTotalGrossNotionalUsd(), 1420);

    const baseSq = { leg: 'SQ_BLEED', state: 'SQUEEZE_TRAP', chg24: -10, isBlockedSL: false, btcVsEma30: -2, qv24Usd: 15_000_000, signalClose: 10.5, prev3Close: 10.0, pokerFeatures: { oiChg1h: 6.0 } };
    const exec = eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { ...baseSq, symbol: 'TRIM_ME' },
      { ...baseSq, symbol: 'BLOCK_ME' }
    ]);
    assert.equal(exec.length, 1);
    assert.equal(exec[0].notionalUsd, 80);
    assert.equal(eng.getTotalGrossNotionalUsd(), 1500);
    assert.equal(eng.stats.grossCapTrims, 1);
    assert.equal(eng.stats.grossCapBlocks, 1);
  });

  // 14. TP-Q5 1-Minute Post-Only Maker Take-Profit: >= 5 bps clears as TP_MAKER (5 bps fee)
  test('TP-Q5 1m Post-Only Maker-TP: >= 5 bps beyond tpPrice fills TP_MAKER with 5 bps exit fee (10 bps RT total)', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    eng.openPositions.push({
      symbol: 'MTP_WIN', side: 'SHORT', bucket: 'SQ_BLEED', entryTs: t0,
      fillPrice: 100.0, stopPrice: 108.0, tpPrice: 84.0, notionalUsd: 150,
      sizingMult: 1.5, entryFeeBps: 5, entrySlipBps: 0, barsHeld: 1, maxHoldBars: 96,
      saw1mFeedSinceLast15m: false, missedTpTouchOn1m: false
    });

    const ev = eng.onClosed1mBarUpdate(t0 + M1_MS, new Map([
      ['MTP_WIN', { open: 84.5, high: 84.6, low: 83.95, close: 84.1 }]
    ]));
    assert.equal(ev.length, 1);
    assert.equal(ev[0].action, 'TP_MAKER');
    assert.equal(ev[0].exitFeeBps, 5);
    assert.equal(ev[0].exitPrice, 84.0);
    assert.equal(eng.stats.makerTpFills, 1);
    assert.equal(eng.stats.exitsByReason.TP_MAKER, 1);
    assert.equal(eng.closedTrades[0].rtFrictionBps, 10);
  });

  // 15. TP-Q5 Missed-TP Bounceback: 0-4 bps touch keeps position open & respects later SL
  test('TP-Q5 Missed-TP Bounceback: 0-4 bps touch logs missedTpTouch, does NOT falsely close on 15m, and respects later SL', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    eng.openPositions.push({
      symbol: 'MTP_MISS', side: 'LONG', bucket: 'FLUSH_L', entryTs: t0,
      fillPrice: 100.0, stopPrice: 88.0, tpPrice: 125.0, notionalUsd: 100,
      sizingMult: 1.0, entryFeeBps: 5, entrySlipBps: 0, barsHeld: 1, maxHoldBars: 192,
      saw1mFeedSinceLast15m: false, missedTpTouchOn1m: false
    });

    const ev1 = eng.onClosed1mBarUpdate(t0 + M1_MS, new Map([
      ['MTP_MISS', { open: 124.5, high: 125.04, low: 124.0, close: 124.2 }]
    ]));
    assert.equal(ev1.length, 0);
    assert.equal(eng.openPositions.length, 1);
    assert.equal(eng.stats.makerTpMissedTouches, 1);

    eng.onClosedBarMarketUpdate(t0 + M15_MS, new Map([
      ['MTP_MISS', { open: 124.5, high: 125.04, low: 120.0, close: 121.0 }]
    ]));
    assert.equal(eng.openPositions.length, 1);

    const evSl = eng.onClosed1mBarUpdate(t0 + M15_MS + M1_MS, new Map([
      ['MTP_MISS', { open: 89.0, high: 89.2, low: 87.5, close: 87.8 }]
    ]));
    assert.equal(evSl.length, 1);
    assert.equal(evSl[0].action, 'SL');
    assert.equal(eng.openPositions.length, 0);
  });

  // 16. Causal Stagnation Exits across FLUSH_L (24h), SQ_BLEED (12h), and EUPHORIA_S4 (24h)
  test('Causal Stagnation Exit closes FLUSH_L (96b), SQ_BLEED (48b), and EUPHORIA_S4 (96b) iff unrealized < +3.0%', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    eng.openPositions.push(
      { symbol: 'FL_STAG', side: 'LONG',  bucket: 'FLUSH_L',     entryTs: t0, fillPrice: 100, stopPrice: 88,  tpPrice: 125, notionalUsd: 100, sizingMult: 1.0, entryFeeBps: 5, entrySlipBps: 0, barsHeld: 95, maxHoldBars: 192 },
      { symbol: 'SQ_STAG', side: 'SHORT', bucket: 'SQ_BLEED',    entryTs: t0, fillPrice: 100, stopPrice: 108, tpPrice: 84,  notionalUsd: 150, sizingMult: 1.5, entryFeeBps: 5, entrySlipBps: 0, barsHeld: 47, maxHoldBars: 96 },
      { symbol: 'S4_STAG', side: 'SHORT', bucket: 'EUPHORIA_S4', entryTs: t0, fillPrice: 100, stopPrice: 110, tpPrice: 80,  notionalUsd: 100, sizingMult: 1.0, entryFeeBps: 5, entrySlipBps: 0, barsHeld: 95, maxHoldBars: 192 },
      { symbol: 'S4_WIN',  side: 'SHORT', bucket: 'EUPHORIA_S4', entryTs: t0, fillPrice: 100, stopPrice: 110, tpPrice: 80,  notionalUsd: 100, sizingMult: 1.0, entryFeeBps: 5, entrySlipBps: 0, barsHeld: 95, maxHoldBars: 192 }
    );

    eng.onClosedBarMarketUpdate(t0 + M15_MS, new Map([
      ['FL_STAG', { open: 101, high: 102, low: 100, close: 102.0 }],
      ['SQ_STAG', { open: 99,  high: 100, low: 98,  close: 98.5  }],
      ['S4_STAG', { open: 99,  high: 100, low: 98,  close: 98.0  }],
      ['S4_WIN',  { open: 96,  high: 97,  low: 95,  close: 96.5  }]
    ]));
    assert.equal(eng.stats.exitsByReason.STAGNATION, 3);
    assert.equal(eng.openPositions.length, 1);
    assert.equal(eng.openPositions[0].symbol, 'S4_WIN');
  });

  // 17. Rolling 25-trade > 85 bps friction circuit breaker blocks all 6 legs
  test('Friction Circuit Breaker trips above 85 bps over rolling 25 trades & blocks all 6 legs', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    for (let i = 0; i < 25; i += 1) {
      eng._recordClosedTrade({
        ts: t0 + i * M15_MS, symbol: `SYM${i}`, side: 'LONG', bucket: 'SL48_LIM',
        exitReason: 'TP_MAKER', entryPrice: 100, exitPrice: 101, notionalUsd: 100,
        netRetPct: 0.1, pnlUsd: 0.1, rtFrictionBps: 90.0
      });
    }
    assert.equal(eng.circuitBreakerTripped, true);
    assert.match(eng.circuitBreakerReason, /ROLLING_25_FRICTION_EXCEEDED/);
    const blocked = eng.processClosedBarSignals(t0 + 30 * M15_MS, { btc4hRetDecimal: -0.06, btc24hRetDecimal: -0.09 }, [
      { leg: 'EUPHORIA_S4', symbol: 'BLK_S4', qv24Usd: 15_000_000, frBps: 20, ret24hPct: 25, signalClose: 100, prev3Close: 102, atr14: 4 },
      { code: 'STRONG_LONG', symbol: 'BLK_SL48', qv24Usd: 10_000_000, signalClose: 100, atrFrac: 0.04 },
      { code: 'FLIP_SHORT',  symbol: 'BLK_FLIPS', qv24Usd: 10_000_000, signalClose: 100, atrFrac: 0.04 }
    ]);
    assert.equal(blocked.length, 0);
    assert.equal(eng.stats.circuitBreakerBlocks, 3);
  });

  // 18. Hard 25% Portfolio Peak-to-Trough Drawdown Kill-Switch cancels pendingLimits (incl. SL48/FLIPS) & pendingEx1Orders
  test('Hard 25% Peak-to-Trough Drawdown Kill-Switch cancels all resting pendingLimits & pendingEx1Orders and halts entries', () => {
    const eng = new V10UnifiedEngine({ enableAuditLog: false });
    const t0 = 1_760_000_000_000;
    eng.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { leg: 'EUPHORIA_S4', symbol: 'PEND_S4', qv24Usd: 15_000_000, frBps: 20, ret24hPct: 25, signalClose: 100, prev3Close: 102, atr14: 4 },
      { code: 'STRONG_LONG', symbol: 'PEND_SL48', qv24Usd: 10_000_000, signalClose: 100, atrFrac: 0.04 },
      { code: 'FLIP_SHORT',  symbol: 'PEND_FLIPS', qv24Usd: 10_000_000, signalClose: 100, atrFrac: 0.04 },
      { leg: 'SQ_BLEED', symbol: 'PEND_EX1', state: 'SQUEEZE_TRAP', chg24: -10, isBlockedSL: false, btcVsEma30: -2, qv24Usd: 15_000_000, signalClose: 100, prev3Close: 99 }
    ]);
    eng._recordClosedTrade({
      ts: t0 + M15_MS, symbol: 'CRASH1', side: 'LONG', bucket: 'FLUSH_L',
      exitReason: 'SL', entryPrice: 100, exitPrice: 74.5, notionalUsd: 1000,
      netRetPct: -25.5, pnlUsd: -255.0, rtFrictionBps: 40.0
    });
    assert.equal(eng.killSwitchTripped, true);
    assert.equal(eng.pendingLimits.length, 0);
    assert.equal(eng.pendingEx1Orders.length, 0);
    assert.equal(eng.stats.pendingLimitsCancelled, 3);
    assert.equal(eng.stats.ex1OrdersCancelled, 1);
  });

  // 19. Atomic state persistence (v10-c-unified-1) across all 6 legs & zero state collision across instances
  test('Atomic persistence round-trip (v10-c-unified-1) preserves all 6-leg state & zero instance collision', () => {
    const t0 = 1_760_000_000_000;
    const engA = new V10UnifiedEngine({ stateFilePath: STATE_A, auditLogPath: AUDIT_A });
    const engB = new V10UnifiedEngine({ stateFilePath: STATE_B, enableAuditLog: false });

    engA.processClosedBarSignals(t0, { btc4hRetDecimal: 0, btc24hRetDecimal: 0 }, [
      { leg: 'EUPHORIA_S4', symbol: 'ISO_S4',    qv24Usd: 15_000_000, frBps: 20, ret24hPct: 25, signalClose: 50, prev3Close: 51, atr14: 2 },
      { code: 'STRONG_LONG', symbol: 'ISO_SL48', qv24Usd: 10_000_000, signalClose: 100, atrFrac: 0.04 },
      { code: 'FLIP_SHORT',  symbol: 'ISO_FLIPS', qv24Usd: 10_000_000, signalClose: 100, atrFrac: 0.04 },
      { leg: 'SQ_BLEED', symbol: 'ISO_EX1', state: 'SQUEEZE_TRAP', chg24: -10, isBlockedSL: false, btcVsEma30: -2, qv24Usd: 15_000_000, signalClose: 100, prev3Close: 99 }
    ]);
    engA.markBarCloseProcessed(t0);
    const saved = engA.saveStateAtomic();
    assert.equal(saved.schemaVersion, 'v10-c-unified-1');
    assert.equal(saved.recentSl48Inits.length, 1);
    assert.equal(saved.recentFlipsInits.length, 1);
    engB.saveStateAtomic();

    const restoredA = new V10UnifiedEngine({ stateFilePath: STATE_A, enableAuditLog: false });
    const restoredB = new V10UnifiedEngine({ stateFilePath: STATE_B, enableAuditLog: false });
    assert.equal(restoredA.loadStateSafe(), true);
    assert.equal(restoredB.loadStateSafe(), true);
    assert.equal(restoredA.pendingLimits.length, 3);
    assert.deepEqual(restoredA.pendingLimits.map((o) => o.bucket).sort(), ['EUPHORIA_S4', 'FLIPS_INV8H', 'SL48_LIM']);
    assert.equal(restoredA.pendingEx1Orders.length, 1);
    assert.equal(restoredA.recentSl48Inits.length, 1);
    assert.equal(restoredA.recentFlipsInits.length, 1);
    assert.equal(restoredA.shouldProcessBarClose(t0), false);
    assert.equal(restoredB.pendingLimits.length, 0);
    assert.equal(fs.existsSync(AUDIT_A), true);
  });

  console.log(`\nALL ${passed}/${passed} V10-C UNIFIED ENGINE VERIFICATION TESTS PASSED.`);
} finally {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
}
