/**
 * Stage 3/4 Execution ML Shadow Scorer & Calibration Drift Monitor (Strictly Read-Only)
 *
 * Loads a trained JSON artifact emitted by `scripts/train_exec_ml.mjs` v3/v4 ONLY when it has
 * passed ALL strict promotion checks (`promoted === true`, `auc > 0.55`, `ece < 0.08`,
 * `q90Calibrated !== false`, `bootP5DeltaBps > 0`, `exMexcDeltaBps >= 0`).
 *
 * Never executes orders and never overrides `ADAPT v3` automatically — records shadow
 * predictions (`mlPredFillProb`, `mlPredSavedBps`, `mlPredQ90DriftBps`, `mlRecAction`).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_EXEC_ML_REPORT = path.join(os.homedir(), 'token_scanner_cache', 'ml_dataset', 'exec_queue_ml_report.json');
const FEAT_NAMES = ['logNotional', 'spreadBps', 'takerImpactBps', 'isBuy', 'sinHr', 'cosHr', 'obi1', 'logDepth1Usd', 'rv20Pct', 'fundingRateBps'];
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

export function isExecMlArtifactEligible(art) {
  return Boolean(
    art
    && art.promoted === true
    && Number(art.auc) > 0.55
    && Number(art.ece) < 0.08
    && art.q90Calibrated !== false
    && Number(art.bootP5DeltaBps) > 0
    && Number(art.exMexcDeltaBps) >= 0
    && art.logisticWeights
    && art.ridgeEvWeights
    && art.featureMeans
    && art.featureStds
  );
}

export async function loadExecMlArtifact(filePath = DEFAULT_EXEC_ML_REPORT) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return isExecMlArtifactEligible(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function buildExecMlFeatureMap(ord, imputeMedians = null) {
  const placedMs = Number(ord?.placedAtMs || Date.now());
  const d = new Date(placedMs);
  const hr = d.getUTCHours();
  const isBuy = String(ord?.side || 'BUY').toUpperCase() !== 'SELL' && String(ord?.side || 'BUY').toUpperCase() !== 'SHORT';
  const notUsd = Number(ord?.notionalUsd || 0);
  const refPx = Number(ord?.takerRefPrice || 0);
  const initLimPx = Number(ord?.initLimitPrice || (Number(ord?.repegCount || 0) === 0 ? ord?.limitPrice : 0) || 0);
  const crossedRef = initLimPx > 0 && refPx > 0 && (isBuy ? initLimPx > refPx : initLimPx < refPx);
  const poisonedSpread = Number(ord?.repegCount || 0) > 0 && (!(Number(ord?.initLimitPrice) > 0) || crossedRef);
  const numOrMed = (val, key) => {
    const n = Number(val);
    if (val != null && val !== '' && Number.isFinite(n)) return n;
    const m = Number(imputeMedians?.[key]);
    return Number.isFinite(m) ? m : 0;
  };
  const rawSpread = !poisonedSpread && ord?.spreadBps != null && Number.isFinite(Number(ord.spreadBps)) && Number(ord.spreadBps) >= 0
    ? Number(ord.spreadBps)
    : (!poisonedSpread && refPx > 0 && initLimPx > 0 && !crossedRef ? ((2 * Math.abs(refPx - initLimPx)) / refPx) * 10_000 : null);
  const d1 = Number(ord?.depth1PctUsd || 0);
  return {
    logNotional: notUsd > 0 ? Math.log10(notUsd) : numOrMed(null, 'logNotional'),
    spreadBps: numOrMed(rawSpread, 'spreadBps'),
    takerImpactBps: numOrMed(ord?.takerImpactBps, 'takerImpactBps'),
    isBuy: isBuy ? 1 : -1,
    sinHr: Math.sin((2 * Math.PI * hr) / 24),
    cosHr: Math.cos((2 * Math.PI * hr) / 24),
    obi1: numOrMed(ord?.obi1, 'obi1'),
    logDepth1Usd: d1 > 0 ? Math.log10(d1) : numOrMed(null, 'logDepth1Usd'),
    rv20Pct: numOrMed(ord?.rv20Pct, 'rv20Pct'),
    fundingRateBps: numOrMed(ord?.fundingRateBps, 'fundingRateBps')
  };
}

/**
 * Pure shadow scorer for a single order snapshot. Never throws; falls back cleanly on NaN/missing model.
 */
export function scoreExecutionOrderShadow(ord, artifact = null) {
  if (!isExecMlArtifactEligible(artifact)) {
    return { status: 'NO_MODEL_BASELINE_ONLY', mlPredFillProb: null, mlPredSavedBps: null, mlPredQ90DriftBps: null, mlRecAction: 'ADAPT_BASELINE' };
  }
  const fMap = buildExecMlFeatureMap(ord, artifact.featureImputeMedians || null);
  let z = Number(artifact.intercept || 0);
  let ev = Number(artifact.ridgeEvIntercept ?? artifact.ridgeEvWeights?.intercept ?? 0);
  let q90 = Number(artifact.q90Intercept || 0);
  for (const name of FEAT_NAMES) {
    const mu = Number(artifact.featureMeans[name] ?? 0);
    const sd = Math.max(1e-5, Number(artifact.featureStds[name] ?? 1));
    const rawVal = Number(fMap[name] ?? 0);
    if (!Number.isFinite(rawVal)) {
      return { status: 'NAN_FALLBACK_BASELINE', mlPredFillProb: null, mlPredSavedBps: null, mlPredQ90DriftBps: null, mlRecAction: 'ADAPT_BASELINE' };
    }
    const xn = Math.max(-4, Math.min(4, (rawVal - mu) / sd));
    z += Number(artifact.logisticWeights[name] ?? 0) * xn;
    ev += Number(artifact.ridgeEvWeights[name] ?? 0) * xn;
    q90 += Number(artifact.q90DriftWeights?.[name] ?? 0) * xn;
  }
  const pFill = sigmoid(z);
  const mlRecAction = (ev < -1.0 && pFill < 0.45) ? 'SHADOW_SLICE_CAUTIOUS'
    : (q90 > 80 ? 'SHADOW_WIDE_PATIENT' : 'ADAPT_V3_BASELINE');
  return {
    status: 'SCORED_SHADOW',
    mlPredFillProb: Number(pFill.toFixed(4)),
    mlPredSavedBps: Number(ev.toFixed(2)),
    mlPredQ90DriftBps: Number(q90.toFixed(2)),
    mlRecAction
  };
}

/**
 * Calibration drift monitor over rolling settled rows containing `mlPredFillProb` & `labelMakerFill`.
 */
export function evaluateExecMlDrift(rows = [], { maxGapPct = 10, minRows = 30 } = {}) {
  const scored = (rows || []).filter((r) => Number.isFinite(Number(r?.mlPredFillProb)) && (r?.labelMakerFill === 0 || r?.labelMakerFill === 1));
  if (scored.length < minRows) {
    return { status: 'WARMING_UP', count: scored.length, minRows, realizedFillPct: null, predictedFillPct: null, gapPct: null };
  }
  const tail = scored.slice(-100);
  const realPct = (tail.reduce((s, r) => s + Number(r.labelMakerFill), 0) / tail.length) * 100;
  const predPct = (tail.reduce((s, r) => s + Number(r.mlPredFillProb), 0) / tail.length) * 100;
  const gapPct = Math.abs(realPct - predPct);
  return {
    status: gapPct > maxGapPct ? 'ML_EXEC_DRIFT' : 'CALIBRATED',
    count: tail.length,
    minRows,
    realizedFillPct: Number(realPct.toFixed(1)),
    predictedFillPct: Number(predPct.toFixed(1)),
    gapPct: Number(gapPct.toFixed(1))
  };
}
