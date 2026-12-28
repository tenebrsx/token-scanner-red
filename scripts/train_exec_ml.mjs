#!/usr/bin/env node
/**
 * Offline Purged Walk-Forward Execution ML Trainer v4 (Shadow-Only / Zero Auto-Promotion)
 *
 * Upgraded after Phase 45 (`156,480` real `1m` `bookDepth` orders):
 *   1. Deduplicates cross-sleeve copies (`symbol|side|minute`) & enforces `--purge-hours 24`
 *   2. Training-median imputation for missing features & legacy pre-fix re-pegged `spreadBps`
 *      (never injects fake `0 bp` spread signal!)
 *   3. **Huber IRLS (`delta=15 bp`, 6 iters)** for `E[savedBps]` — immune to `MAGMA`-style runaway tails
 *   4. **L2 Logistic `P(MAKER_FILL)`** + 10-bin ECE + **Pinball `Q90` tail risk** w/ coverage check
 *   5. **Deterministic seeded order-weighted day-block bootstrap** (`seed=42`, `1,000` trials)
 *   6. **Volatile-day gate (`vol10PctDays >= 3`)**, `exMexcDeltaBps >= 0`, `bootP5DeltaBps > 0`,
 *      `ece < 0.08`, `0.82 <= q90Coverage <= 0.96`, AND optional `--compare-file` paired A/B audit.
 *
 * Usage:
 *   node scripts/train_exec_ml.mjs [--table exec|repeg|sor_repeg|passive5|queue|queue_exmexc|queue_10k]
 *                                  [--min-rows 500] [--purge-hours 24] [--compare-file path] [--force]
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const flagVal = (name, fb) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fb; };
const force = args.includes('--force');
const table = flagVal('--table', 'queue');
const minRows = Number(flagVal('--min-rows', 500));
const purgeHours = Number(flagVal('--purge-hours', 24));
const dir = path.join(os.homedir(), 'token_scanner_cache', 'ml_dataset');
const TABLE_FILES = {
  exec: ['executions.jsonl', 'exec_ml_report.json'],
  repeg: ['repeg_executions.jsonl', 'exec_repeg_ml_report.json'],
  sor_repeg: ['sor_repeg_executions.jsonl', 'exec_sor_repeg_ml_report.json'],
  passive5: ['passive5_executions.jsonl', 'exec_passive5_ml_report.json'],
  queue: ['queue_executions.jsonl', 'exec_queue_ml_report.json'],
  queue_exmexc: ['queue_exmexc_executions.jsonl', 'exec_queue_exmexc_ml_report.json'],
  queue_10k: ['queue_10k_executions.jsonl', 'exec_queue_10k_ml_report.json']
};
const [defaultFile, defaultReport] = TABLE_FILES[table] || TABLE_FILES.queue;
const dataPath = flagVal('--file', path.join(dir, defaultFile));
const outPath = flagVal('--out', path.join(dir, defaultReport));
const comparePath = flagVal('--compare-file', null);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); if (!s.length) return 0; const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

function dedupeOrders(rows) {
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const slot = Math.floor(Date.parse(r.tsPlaced) / 60_000);
    const key = r.symbol && r.side ? `${r.symbol}|${r.side}|${slot}` : r.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    [M[i], M[piv]] = [M[piv], M[i]];
    const div = M[i][i] || 1e-9;
    for (let c = i; c <= n; c++) M[i][c] /= div;
    for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i]; for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; }
  }
  return M.map((row) => row[n]);
}

function fitWeightedRidge(X, y, w, lam = 60) {
  const D = X[0].length;
  const XtX = Array.from({ length: D + 1 }, (_, r) => Array.from({ length: D + 1 }, (_, c) => (r === c && r < D ? lam : 0)));
  const Xty = new Float64Array(D + 1);
  for (let i = 0; i < X.length; i++) {
    const wi = w ? w[i] : 1;
    const yi = y[i];
    const row = X[i];
    for (let r = 0; r < D; r++) {
      Xty[r] += wi * row[r] * yi;
      for (let c = 0; c < D; c++) XtX[r][c] += wi * row[r] * row[c];
      XtX[r][D] += wi * row[r];
      XtX[D][r] += wi * row[r];
    }
    Xty[D] += wi * yi;
    XtX[D][D] += wi;
  }
  return solveLinear(XtX, Array.from(Xty));
}

function fitHuberRidge(X, y, lam = 60, delta = 15, iters = 6) {
  const D = X[0].length;
  let beta = fitWeightedRidge(X, y.map((v) => Math.max(-100, Math.min(100, v))), null, lam);
  for (let it = 0; it < iters; it++) {
    const w = new Float64Array(X.length);
    for (let i = 0; i < X.length; i++) {
      let pred = beta[D];
      for (let j = 0; j < D; j++) pred += beta[j] * X[i][j];
      const ar = Math.abs(y[i] - pred);
      w[i] = ar <= delta ? 1 : delta / ar;
    }
    beta = fitWeightedRidge(X, y, w, lam);
  }
  return beta;
}

function aucOf(pairs) {
  const pos = pairs.filter((r) => r.y === 1).map((r) => r.p).sort((a, b) => a - b);
  const neg = pairs.filter((r) => r.y === 0).map((r) => r.p).sort((a, b) => a - b);
  if (!pos.length || !neg.length) return null;
  let wins = 0, ties = 0, j = 0;
  for (const p of pos) {
    while (j < neg.length && neg[j] < p) j++;
    let k = j; while (k < neg.length && neg[k] === p) k++;
    wins += j; ties += (k - j);
  }
  return Number(((wins + 0.5 * ties) / (pos.length * neg.length)).toFixed(4));
}

function seededDayBlockBootP5(evals, diffFn, trials = 1000, seed = 42) {
  const byDay = new Map();
  for (const e of evals) {
    const o = byDay.get(e.day) || { sum: 0, cnt: 0 };
    o.sum += diffFn(e);
    o.cnt += 1;
    byDay.set(e.day, o);
  }
  const days = [...byDay.values()];
  if (days.length < 2) return 0;
  let x = seed >>> 0;
  const rnd = () => { x = (Math.imul(1664525, x) + 1013904223) >>> 0; return x / 4294967296; };
  const outs = [];
  for (let t = 0; t < trials; t++) {
    let s = 0, c = 0;
    for (let k = 0; k < days.length; k++) {
      const d = days[Math.floor(rnd() * days.length)];
      s += d.sum; c += d.cnt;
    }
    outs.push(c > 0 ? s / c : 0);
  }
  outs.sort((a, b) => a - b);
  return outs[Math.floor(outs.length * 0.05)];
}

async function readJsonl(filePath) {
  const raw = await fs.readFile(filePath, 'utf8').catch(() => '');
  return raw.split('\n').map((l) => l.trim()).filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter((r) => r && Number.isFinite(Date.parse(r.tsPlaced)))
    .sort((a, b) => Date.parse(a.tsPlaced) - Date.parse(b.tsPlaced));
}

async function main() {
  const parsed = await readJsonl(dataPath);
  const rows = dedupeOrders(parsed);
  const vol10PctDays = new Set(
    rows.filter((r) => Math.abs(Number(r.change24hPct || 0)) >= 10).map((r) => String(r.tsPlaced).slice(0, 10))
  ).size;

  if ((rows.length < minRows || vol10PctDays < 3) && !force) {
    console.log(JSON.stringify({
      status: 'WAITING_FOR_DATA',
      modelVersion: 'exec_ml_v4',
      table,
      rawRows: parsed.length,
      uniqueRows: rows.length,
      minRows,
      vol10PctDays,
      minVolDays: 3,
      dataPath
    }, null, 2));
    return;
  }

  const split = Math.floor(rows.length * 0.65);
  const splitMs = Date.parse(rows[split]?.tsPlaced || '0');
  const purgeMs = Math.max(0, purgeHours) * 3_600_000;
  const train = rows.slice(0, split);
  const rawTest = rows.slice(split).filter((r) => Date.parse(r.tsPlaced) >= splitMs + purgeMs);
  const test = rawTest.length >= 5 ? rawTest : (force ? rows.slice(split) : rawTest);
  if (train.length < 10 || test.length < 5) {
    console.log(JSON.stringify({ status: 'INSUFFICIENT_PURGED_SPLIT', modelVersion: 'exec_ml_v4', table, train: train.length, test: test.length, purgeHours }, null, 2));
    return;
  }

  const featNames = ['logNotional', 'spreadBps', 'takerImpactBps', 'isBuy', 'sinHr', 'cosHr', 'obi1', 'logDepth1Usd', 'rv20Pct', 'fundingRateBps'];
  let legacyPoisonedSpreadRows = 0;
  const toRawVec = (r) => {
    const hr = Number(r.placedHourUtc || 0);
    const isBuy = String(r.side || 'BUY').toUpperCase() !== 'SELL';
    const il = Number(r.initLimitPrice || r.limitPrice || 0);
    const ref = Number(r.takerRefPrice || 0);
    const crossedRef = il > 0 && ref > 0 && (isBuy ? il > ref : il < ref);
    // Strict anti-leak: guard both missing initLimitPrice AND legacy rows where post-repeg limitPrice leaked into initLimitPrice!
    const poisonedSpread = Number(r.repegCount || 0) > 0 && (!(Number(r.initLimitPrice) > 0) || crossedRef);
    if (poisonedSpread) legacyPoisonedSpreadRows++;
    const safeSpread = poisonedSpread
      ? null
      : (r.spreadBps != null && Number.isFinite(Number(r.spreadBps)) && Number(r.spreadBps) >= 0 ? Number(r.spreadBps) : null);
    const num = (v) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
    return [
      num(r.logNotional),
      safeSpread,
      num(r.takerImpactBps),
      isBuy ? 1 : -1,
      Math.sin((2 * Math.PI * hr) / 24),
      Math.cos((2 * Math.PI * hr) / 24),
      num(r.obi1),
      num(r.logDepth1Usd),
      num(r.rv20Pct),
      num(r.fundingRateBps)
    ];
  };
  const D = featNames.length;
  const xTrNullable = train.map(toRawVec);
  const imputeMeds = Array.from({ length: D }, (_, j) => medOf(xTrNullable.map((v) => v[j]).filter((x) => x != null)));
  const impute = (v) => v.map((x, j) => (x != null && Number.isFinite(x) ? x : imputeMeds[j]));
  const xTrRaw = xTrNullable.map(impute);
  const mu = Array.from({ length: D }, (_, j) => mean(xTrRaw.map((v) => v[j])));
  const sd = Array.from({ length: D }, (_, j) => Math.max(1e-5, std(xTrRaw.map((v) => v[j]))));
  const norm = (v) => impute(v).map((x, j) => Math.max(-4, Math.min(4, (x - mu[j]) / sd[j])));
  const xTr = xTrNullable.map(norm);

  // 1) L2 Logistic Regression predicting P(MAKER_FILL)
  const wL = new Float64Array(D);
  const baseRate = Math.max(0.01, Math.min(0.99, mean(train.map((r) => Number(r.labelMakerFill || 0)))));
  let bL = Math.log(baseRate / (1 - baseRate));
  for (let ep = 0; ep < 300; ep++) {
    const gw = new Float64Array(D); let gb = 0;
    for (let i = 0; i < train.length; i++) {
      let z = bL; for (let j = 0; j < D; j++) z += wL[j] * xTr[i][j];
      const err = sigmoid(z) - Number(train[i].labelMakerFill || 0);
      gb += err; for (let j = 0; j < D; j++) gw[j] += err * xTr[i][j];
    }
    bL -= 0.08 * (gb / train.length);
    for (let j = 0; j < D; j++) wL[j] -= 0.08 * ((gw[j] + 15 * wL[j]) / train.length);
  }

  // 2) Huber IRLS Regression (delta=15 bp) predicting E[savedBps] — outlier-robust!
  const betaEv = fitHuberRidge(xTr, train.map((r) => Number(r.savedBps || 0)), 60, 15, 6);

  // 3) Pinball-loss Q90(adverseDriftBps) tail-risk model
  const wQ = new Float64Array(D);
  const trDrifts = train.map((r) => Number(r.adverseDriftBps || 0)).sort((a, b) => a - b);
  let bQ = trDrifts[Math.min(trDrifts.length - 1, Math.floor(trDrifts.length * 0.90))] || 0;
  for (let ep = 0; ep < 200; ep++) {
    const gw = new Float64Array(D); let gb = 0;
    for (let i = 0; i < train.length; i++) {
      let pred = bQ; for (let j = 0; j < D; j++) pred += wQ[j] * xTr[i][j];
      const g = (Number(train[i].adverseDriftBps || 0) - pred) >= 0 ? -0.90 : 0.10;
      gb += g; for (let j = 0; j < D; j++) gw[j] += g * xTr[i][j];
    }
    const step = 0.8 / (1 + ep * 0.01);
    bQ -= step * (gb / train.length);
    for (let j = 0; j < D; j++) wQ[j] -= step * ((gw[j] + 10 * wQ[j]) / train.length);
  }

  const evals = test.map((r) => {
    const xn = norm(toRawVec(r));
    let z = bL; for (let j = 0; j < D; j++) z += wL[j] * xn[j];
    const evPred = [...xn, 1].reduce((s, x, j) => s + x * betaEv[j], 0);
    let q90Pred = bQ; for (let j = 0; j < D; j++) q90Pred += wQ[j] * xn[j];
    return {
      day: String(r.tsPlaced).slice(0, 10),
      source: String(r.source || 'gate').toLowerCase(),
      y: Number(r.labelMakerFill || 0),
      p: sigmoid(z),
      evPred,
      q90Pred,
      savedBps: Number(r.savedBps || 0),
      adverseDriftBps: Number(r.adverseDriftBps || 0)
    };
  });

  // 4) 10-bin ECE + Q90 coverage + seeded order-weighted day-block bootstrap
  const bins = Array.from({ length: 10 }, () => []);
  for (const e of evals) bins[Math.min(9, Math.floor(e.p * 10))].push(e);
  const ece = bins.reduce((s, b) => (b.length ? s + (b.length / evals.length) * Math.abs(mean(b.map((x) => x.p)) - mean(b.map((x) => x.y))) : s), 0);
  const q90Cov = mean(evals.map((e) => (e.adverseDriftBps <= e.q90Pred ? 1 : 0)));
  const q90Calibrated = q90Cov >= 0.82 && q90Cov <= 0.96;

  // Diagnostic router comparison (kept strictly shadow-only; NO auto taker-skip in live ADAPT v3!)
  const naiveSaved = mean(evals.map((e) => e.savedBps));
  const evDiagSaved = mean(evals.map((e) => (e.evPred >= 0 ? e.savedBps : 0)));
  const bootP5Bps = seededDayBlockBootP5(evals, (e) => (e.evPred >= 0 ? e.savedBps : 0) - e.savedBps, 1000, 42);
  const exMexc = evals.filter((e) => e.source !== 'mexc');
  const exMexcDeltaBps = exMexc.length
    ? mean(exMexc.map((e) => (e.evPred >= 0 ? e.savedBps : 0) - e.savedBps))
    : 0;

  // Optional paired passive A/B summary (--compare-file)
  let pairedAb = null;
  if (comparePath) {
    const cmpRows = dedupeOrders(await readJsonl(comparePath));
    const cmpByKey = new Map(cmpRows.map((r) => [`${r.symbol}|${r.side}|${Math.floor(Date.parse(r.tsPlaced) / 60_000)}`, r]));
    const pairs = [];
    for (const r of rows) {
      const k = `${r.symbol}|${r.side}|${Math.floor(Date.parse(r.tsPlaced) / 60_000)}`;
      const c = cmpByKey.get(k);
      if (c) pairs.push({ day: String(r.tsPlaced).slice(0, 10), d: Number(c.savedBps || 0) - Number(r.savedBps || 0) });
    }
    if (pairs.length >= 1) {
      pairedAb = {
        compareFile: path.basename(comparePath),
        matchedPairs: pairs.length,
        meanDeltaBps: Number(mean(pairs.map((p) => p.d)).toFixed(3)),
        bootP5DeltaBps: Number(seededDayBlockBootP5(pairs, (p) => p.d, 1000, 42).toFixed(3))
      };
    }
  }

  const auc = aucOf(evals);
  const brier = mean(evals.map((e) => (e.p - e.y) ** 2));
  const brierConst = mean(evals.map((e) => (baseRate - e.y) ** 2));
  const trainPos = train.filter((r) => Number(r.labelMakerFill || 0) === 1).length;
  const trainNeg = train.length - trainPos;
  const testPos = evals.filter((e) => e.y === 1).length;
  const testNeg = evals.length - testPos;
  const hasBothClasses = trainPos >= 25 && trainNeg >= 25 && testPos >= 10 && testNeg >= 10;
  const driftStd = std(train.map((r) => Number(r.adverseDriftBps || 0)));
  const q90NonDegenerate = driftStd > 0 && bQ > 0;
  const mexcSharePct = Number(((rows.filter((r) => String(r.source || '').toLowerCase() === 'mexc').length / rows.length) * 100).toFixed(1));
  // Binary taker-skip evaluation is DIAGNOSTIC ONLY (disproven in Phase 18B & Phase 45) — never auto-promote on it!
  const binaryDiagWouldPass = rows.length >= minRows
    && vol10PctDays >= 3
    && hasBothClasses
    && q90NonDegenerate
    && (auc != null && auc > 0.55)
    && ece < 0.08
    && q90Calibrated
    && evDiagSaved > naiveSaved + 0.25
    && bootP5Bps > 0
    && exMexcDeltaBps >= 0;
  const promoted = false;

  const report = {
    ts: new Date().toISOString(),
    modelVersion: 'exec_ml_v4',
    loss: 'huber_irls_15bp',
    imputation: 'train_median_no_repeg_leak',
    binarySkipDiagnosticOnly: true,
    table,
    status: rows.length < minRows
      ? 'SHADOW_ONLY_INSUFFICIENT_DATA'
      : (!hasBothClasses ? 'CLASS_COLLAPSE_NO_FALLBACKS' : (binaryDiagWouldPass ? 'DIAGNOSTIC_PASS_NEEDS_MULTI_ACTION_AB' : 'KEEP_ADAPT_V3_BASELINE')),
    rawRows: parsed.length,
    uniqueRows: rows.length,
    vol10PctDays,
    mexcSharePct,
    legacyPoisonedSpreadRows,
    classBalance: { trainPos, trainNeg, testPos, testNeg, hasBothClasses },
    trainRows: train.length,
    testRows: test.length,
    purgeGapFallbackUsed: rawTest.length < 5 && force,
    purgeHours,
    minRows,
    auc,
    brier: Number(brier.toFixed(5)),
    brierConst: Number(brierConst.toFixed(5)),
    ece: Number(ece.toFixed(5)),
    q90EmpiricalCoverage: Number(q90Cov.toFixed(4)),
    q90Calibrated,
    q90NonDegenerate,
    naiveBaselineAvgSavedBps: Number(naiveSaved.toFixed(3)),
    evDiagSavedBps: Number(evDiagSaved.toFixed(3)),
    bestMlDeltaVsBaselineBps: Number((evDiagSaved - naiveSaved).toFixed(3)),
    bootP5DeltaBps: Number(bootP5Bps.toFixed(3)),
    exMexcDeltaBps: Number(exMexcDeltaBps.toFixed(3)),
    binaryDiagWouldPass,
    pairedAb,
    logisticWeights: Object.fromEntries(featNames.map((n, j) => [n, Number(wL[j].toFixed(4))])),
    ridgeEvWeights: Object.fromEntries(featNames.map((n, j) => [n, Number(betaEv[j].toFixed(4))])),
    ridgeEvIntercept: Number(betaEv[D].toFixed(4)),
    q90DriftWeights: Object.fromEntries(featNames.map((n, j) => [n, Number(wQ[j].toFixed(4))])),
    q90Intercept: Number(bQ.toFixed(4)),
    featureImputeMedians: Object.fromEntries(featNames.map((n, j) => [n, Number(imputeMeds[j].toFixed(5))])),
    featureMeans: Object.fromEntries(featNames.map((n, j) => [n, Number(mu[j].toFixed(5))])),
    featureStds: Object.fromEntries(featNames.map((n, j) => [n, Number(sd[j].toFixed(5))])),
    intercept: Number(bL.toFixed(4)),
    promoted
  };
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => { console.error(err); process.exit(1); });
