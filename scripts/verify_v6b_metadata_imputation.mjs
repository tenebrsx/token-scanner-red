/**
 * Verification suite for v6-B live feature-drift fix:
 *   1. Bybit metadata failover (/v5/market/open-interest, /v5/market/account-ratio, /v5/market/funding/history)
 *   2. Strict training-mean imputation fallback (ridge.mu[i]) when both Binance and Bybit fail -> z === 0.0
 *   3. Zero artificial score inflation vs old whaleLS=1.0 default
 *   4. Diagnostics & scorecard exposure (metadataSource, imputedFeatureCounts, metadataStats)
 */

import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {
  loadV6bModelArtifact,
  getV6bFeatureMeans,
  scoreV6bMlLong
} from '../src/engine/v6bExecutionEngine.js';
import {
  V6bLiveLoopController,
  buildV6bClosedBarCandidates,
  parseBybitOpenInterest,
  parseBybitAccountRatio,
  parseBybitFundingHistory
} from '../src/engine/v6bLiveLoop.js';
import { buildSystemDiagnostics } from '../src/engine/diagnosticsEngine.js';

const ROOT = path.resolve(process.cwd());
const ARTIFACT_PATH = path.join(ROOT, 'src/engine/v6bModelArtifact.json');
const model = loadV6bModelArtifact(ARTIFACT_PATH, 'latest_live');
const means = getV6bFeatureMeans(model);

function makeClosed15mBars(count = 230, startPrice = 100, dipPrice = 80, bounceEnd = 90, nowMs = Date.now()) {
  const M15 = 900_000;
  const endOpen = Math.floor(nowMs / M15) * M15 - M15;
  const bars = [];
  for (let i = 0; i < count; i++) {
    const t = endOpen - (count - 1 - i) * M15;
    let px = startPrice;
    if (i >= count - 96 && i < count - 10) {
      const frac = (i - (count - 96)) / 86;
      px = startPrice + (dipPrice - startPrice) * frac;
    } else if (i >= count - 10) {
      const frac = (i - (count - 10)) / 9;
      px = dipPrice + (bounceEnd - dipPrice) * frac;
    }
    bars.push({
      time: t,
      openTime: t,
      closeTime: t + M15 - 1,
      open: px * 0.99,
      high: px * 1.01,
      low: px * 0.985,
      close: px,
      volume: 15000,
      quoteVolume: 15000 * px
    });
  }
  return bars;
}

async function run() {
  const nowMs = Date.parse('2026-12-30T08:00:00.000Z');
  const bars = makeClosed15mBars(230, 100, 80, 90, nowMs);

  // 1. Unit test Bybit parsers (reverse-chronological responses)
  const bybitOi = parseBybitOpenInterest({
    retCode: 0,
    result: {
      list: [
        { openInterest: '1300', timestamp: '1767081600000' },
        { openInterest: '1200', timestamp: '1767078000000' }, // causal oi0
        { openInterest: '1000', timestamp: '1767074400000' }  // causal oi1 -> +20%
      ]
    }
  }, bars);
  assert.ok(bybitOi && Math.abs(bybitOi.oiChg1h - 20) < 1e-6, `Expected Bybit oiChg1h=20, got ${bybitOi?.oiChg1h}`);

  const bybitRatio = parseBybitAccountRatio({
    retCode: 0,
    result: {
      list: [
        { symbol: 'SOLUSDT', buyRatio: '0.70', sellRatio: '0.30', timestamp: '1767081600000' },
        { symbol: 'SOLUSDT', buyRatio: '0.60', sellRatio: '0.40', timestamp: '1767078000000' }, // causal row -> 1.5, 60%
        { symbol: 'SOLUSDT', buyRatio: '0.55', sellRatio: '0.45', timestamp: '1767074400000' }
      ]
    }
  });
  assert.ok(Math.abs(bybitRatio.whaleLS - 1.5) < 1e-6, `Expected whaleLS=1.5, got ${bybitRatio?.whaleLS}`);
  assert.ok(Math.abs(bybitRatio.retailLong - 60) < 1e-6, `Expected retailLong=60, got ${bybitRatio?.retailLong}`);

  const bybitFr = parseBybitFundingHistory({
    retCode: 0,
    result: {
      list: [
        { fundingRate: '0.0002', fundingRateTimestamp: '1767081600000' },
        { fundingRate: '0.0001', fundingRateTimestamp: '1767052800000' }
      ]
    }
  });
  assert.equal(bybitFr.fundingRate, 0.0002);
  assert.equal(bybitFr.prevFundingRate, 0.0001);

  // 2. Test Bybit failover inside controller when Binance returns HTTP 418
  const tmpDir = os.tmpdir();
  const ctrlBybit = new V6bLiveLoopController({
    stateFilePath: path.join(tmpDir, 'v6b_meta_bybit_state.json'),
    auditLogPath: path.join(tmpDir, 'v6b_meta_bybit_audit.jsonl'),
    modelArtifactPath: ARTIFACT_PATH,
    logger: { log() {}, warn() {}, error() {} },
    fetchJson: async (url) => {
      if (url.includes('fapi.binance.com')) {
        const e = new Error('HTTP 418 simulated');
        e.httpStatus = 418;
        throw e;
      }
      if (url.includes('/v5/market/open-interest')) {
        return {
          result: {
            list: [
              { openInterest: '1300', timestamp: '1767081600000' },
              { openInterest: '1100', timestamp: '1767078000000' },
              { openInterest: '1000', timestamp: '1767074400000' }
            ]
          }
        };
      }
      if (url.includes('/v5/market/account-ratio')) {
        return {
          result: {
            list: [
              { buyRatio: '0.68', sellRatio: '0.32', timestamp: '1767081600000' },
              { buyRatio: '0.64', sellRatio: '0.36', timestamp: '1767078000000' },
              { buyRatio: '0.60', sellRatio: '0.40', timestamp: '1767074400000' }
            ]
          }
        };
      }
      if (url.includes('/v5/market/funding/history')) {
        return {
          result: {
            list: [
              { fundingRate: '0.00015', fundingRateTimestamp: '1767081600000' },
              { fundingRate: '0.00010', fundingRateTimestamp: '1767052800000' }
            ]
          }
        };
      }
      throw new Error(`Unexpected URL ${url}`);
    }
  });
  ctrlBybit.engine.hotReloadModelIfChanged(ARTIFACT_PATH, 'latest_live', { force: true, ts: nowMs });
  const metaBybit = await ctrlBybit.fetchSymbolMetadataWithFailover('SOLUSDT', bars, new Map(), nowMs);
  assert.equal(metaBybit.source, 'bybit');
  assert.ok(Math.abs(metaBybit.oiChg1h - 10) < 1e-6);
  assert.ok(Math.abs(metaBybit.whaleLS - (0.64 / 0.36)) < 1e-6);
  assert.ok(Math.abs(metaBybit.retailLong - 64) < 1e-6);

  // 3. Test BOTH Binance & Bybit metadata failing -> strict training-mean imputation (z === 0.0)
  const ctrlImpute = new V6bLiveLoopController({
    stateFilePath: path.join(tmpDir, 'v6b_meta_imp_state.json'),
    auditLogPath: path.join(tmpDir, 'v6b_meta_imp_audit.jsonl'),
    modelArtifactPath: ARTIFACT_PATH,
    logger: { log() {}, warn() {}, error() {} },
    fetchJson: async () => {
      const e = new Error('HTTP 418 both venues down');
      e.httpStatus = 418;
      throw e;
    }
  });
  ctrlImpute.engine.hotReloadModelIfChanged(ARTIFACT_PATH, 'latest_live', { force: true, ts: nowMs });
  const metaImpute = await ctrlImpute.fetchSymbolMetadataWithFailover('UNLISTEDUSDT', bars, new Map(), nowMs);
  assert.equal(metaImpute.source, 'mean_imputed');
  assert.equal(metaImpute.whaleLS, null);
  assert.equal(metaImpute.retailLong, null);
  assert.equal(metaImpute.oiChg1h, null);
  assert.equal(metaImpute.fundingRate, null);

  // Score with all-missing metadata vs exact ridge.mu[i] vs old buggy whaleLS=1.0 fallback
  const baseFeats = {};
  for (let i = 0; i < model.features.length; i++) {
    baseFeats[model.features[i]] = model.ridge.mu[i];
  }
  const missingMetaFeats = {
    ...baseFeats,
    frBps: null,
    fVelBps: null,
    oiChg1h: null,
    oiDiv: null,
    whaleLS: null,
    retailLong: null
  };
  const oldBuggyFeats = {
    ...baseFeats,
    frBps: 0,
    fVelBps: 0,
    oiChg1h: 0,
    oiDiv: 0,
    whaleLS: 1.0,
    retailLong: 50.0
  };

  const scExactMu = scoreV6bMlLong(baseFeats, model);
  const scImputed = scoreV6bMlLong(missingMetaFeats, model);
  const scOldBug = scoreV6bMlLong(oldBuggyFeats, model);

  // Every missing feature imputes to ridge.mu[i] -> exact 0.0 score delta (z === 0.0)
  assert.ok(Math.abs(scImputed.mlScore - scExactMu.mlScore) < 1e-12, `Expected 0 delta, got ${scImputed.mlScore - scExactMu.mlScore}`);
  assert.equal(scImputed.imputedFeatures.length, 6);
  // Confirm old whaleLS=1.0 bug artificially inflated score while mean imputation does NOT
  assert.ok(scOldBug.mlScore > scImputed.mlScore + 0.15, `Expected old bug inflation > 0.15, got ${(scOldBug.mlScore - scImputed.mlScore).toFixed(4)}`);

  // Verify buildV6bClosedBarCandidates imputes exact ridge.mu[i] and records imputedFeatureCounts
  const btcCtx = {
    btc1hPct: 0.1,
    btc4hPct: -0.5,
    btc24Pct: -1.0,
    btc7dPct: -2.0,
    btcVsEma7Pct: -1.5,
    btcVsEma30Pct: -2.5,
    btc4hRetDecimal: -0.005,
    btc24hRetDecimal: -0.01
  };
  const cands = buildV6bClosedBarCandidates({
    symbol: 'UNLISTEDUSDT',
    closedBars15m: bars,
    btcCtx,
    fundingRate: metaImpute.fundingRate,
    prevFundingRate: metaImpute.prevFundingRate,
    oiUsd: metaImpute.oiUsd,
    oiChg1h: metaImpute.oiChg1h,
    oiDivergenceBearish: metaImpute.oiDivergenceBearish,
    whaleLS: metaImpute.whaleLS,
    retailLong: metaImpute.retailLong,
    featureMeans: means,
    onImputed: (name) => ctrlImpute._recordImputedFeature(name),
    warmupMinBars: 200
  });
  assert.ok(cands.length >= 1, 'Expected at least 1 candidate from +18% mover bars');
  const f = cands[0].features;
  for (const name of ['frBps', 'fVelBps', 'oiChg1h', 'oiDiv', 'whaleLS', 'retailLong']) {
    const idx = model.features.indexOf(name);
    const z = (f[name] - model.ridge.mu[idx]) / model.ridge.sd[idx];
    assert.ok(Math.abs(z) < 1e-12, `Feature ${name} z-score must be 0.0, got ${z}`);
  }

  // 4. Verify scorecard & diagnostics exposure
  ctrlImpute.metadataSource = 'mean_imputed';
  ctrlImpute.warmedUp = true;
  const sc = ctrlImpute.getScorecard();
  assert.equal(sc.metadataSource, 'mean_imputed');
  assert.equal(sc.imputedFeatureCounts.whaleLS, 1);
  assert.equal(sc.imputedFeatureCounts.retailLong, 1);

  const diag = buildSystemDiagnostics({ v6bController: ctrlImpute, dataDir: path.join(ROOT, 'data'), nowMs });
  assert.equal(diag.v6b.metadataSource, 'mean_imputed');
  assert.equal(diag.v6b.imputedFeatureCounts.whaleLS, 1);
  assert.ok(diag.alerts.some((a) => a.code === 'METADATA_MEAN_IMPUTED'), 'Expected METADATA_MEAN_IMPUTED alert');

  console.log('ALL_METADATA_FAILOVER_AND_IMPUTATION_TESTS_PASS', {
    bybitFailover: {
      source: metaBybit.source,
      oiChg1h: Number(metaBybit.oiChg1h.toFixed(2)),
      whaleLS: Number(metaBybit.whaleLS.toFixed(4)),
      retailLong: Number(metaBybit.retailLong.toFixed(2))
    },
    imputationCheck: {
      imputedScore: Number(scImputed.mlScore.toFixed(6)),
      exactMuScore: Number(scExactMu.mlScore.toFixed(6)),
      deltaVsExactMu: Number((scImputed.mlScore - scExactMu.mlScore).toFixed(12)),
      oldBuggyScoreInflationRemoved: Number((scOldBug.mlScore - scImputed.mlScore).toFixed(4)),
      imputedFeatureCounts: sc.imputedFeatureCounts
    }
  });
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
