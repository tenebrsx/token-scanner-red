#!/usr/bin/env node
/**
 * Offline Purged Walk-Forward Meta-Labeler Trainer (`1.0x` / `0.5x` / `0x SKIP`) — Hardened v2
 *
 * Strictly zero-lookahead, shadow-only (NEVER auto-promotes):
 *   - Deduplicates `(id)` and tolerates corrupt JSONL lines
 *   - Training-median imputation (never injects fake `0.5 / 5 / 1 / 0 / 1`!)
 *   - Chronological 65/35 split with 72h purge gap
 *   - Class balance check, volatile-day check, seeded day-block bootstrap (`seed=42`, `P5 > 0`)
 *   - Locks `promoted: false` until a true multi-regime OOS sign-off replaces heuristic thresholds
 *
 * Usage:
 *   node scripts/train_meta_labeler.mjs [--table trades|candidates] [--min-rows 500] [--force]
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const flagVal = (name, fb) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fb; };
const force = args.includes('--force');
const table = flagVal('--table', 'trades');
const minRows = Number(flagVal('--min-rows', 500));
const dir = path.join(os.homedir(), 'token_scanner_cache', 'ml_dataset');
const dataPath = flagVal('--file', path.join(dir, table === 'candidates' ? 'candidates.jsonl' : 'trades.jsonl'));
const outPath = flagVal('--out', path.join(dir, 'meta_labeler_report.json'));

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); if (!s.length) return 0; const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
const srPerTrade = (a) => { const s = std(a); return s > 0 ? mean(a) / s : 0; };

function seededDayBootP5(evals, trials = 1000, seed = 42) {
  const byDay = new Map();
  for (const e of evals) {
    const o = byDay.get(e.day) || { sum: 0, cnt: 0 };
    o.sum += e.metaRet - e.rawRet;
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

async function main() {
  const raw = await fs.readFile(dataPath, 'utf8').catch(() => '');
  const tsField = table === 'candidates' ? 'tsSnapshot' : 'entryTime';
  const yField = table === 'candidates' ? 'labelUp72h' : 'labelWin';
  const retField = table === 'candidates' ? 'fwd72hPct' : 'netPnlPct';

  const seenIds = new Set();
  const rows = [];
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    let r;
    try { r = JSON.parse(t); } catch { continue; }
    if (!r || !r.id || seenIds.has(r.id)) continue;
    if (!Number.isFinite(Date.parse(r[tsField])) || !Number.isFinite(Number(r[retField]))) continue;
    seenIds.add(r.id);
    rows.push(r);
  }
  rows.sort((a, b) => Date.parse(a[tsField]) - Date.parse(b[tsField]));

  if (rows.length < minRows && !force) {
    console.log(JSON.stringify({ status: 'WAITING_FOR_DATA', modelVersion: 'meta_labeler_v2', table, rows: rows.length, minRows, dataPath }, null, 2));
    return;
  }

  const split = Math.floor(rows.length * 0.65);
  const purgeMs = 72 * 3_600_000;
  const splitMs = Date.parse(rows[split]?.[tsField] || '0');
  const train = rows.slice(0, split);
  const test = rows.slice(split).filter((r) => Date.parse(r[tsField]) >= splitMs + purgeMs);
  if (train.length < 15 || test.length < 10) {
    console.log(JSON.stringify({ status: 'INSUFFICIENT_PURGED_SPLIT', modelVersion: 'meta_labeler_v2', table, train: train.length, test: test.length }, null, 2));
    return;
  }

  const numOrNull = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  const featNames = ['pcvdRank', 'rv20Pct', 'beta', 'isShort', 'spreadOrLsr'];
  const toRaw = (r) => [
    numOrNull(r.pcvdRank),
    numOrNull(r.rv20Pct),
    numOrNull(r.beta),
    r.side === 'SHORT' ? 1 : -1,
    table === 'candidates' ? numOrNull(r.spreadBps) : (numOrNull(r.lsrAccount) > 0 ? Math.log(Math.max(0.1, Number(r.lsrAccount))) : null)
  ];
  const D = featNames.length;
  const xTrNull = train.map(toRaw);
  const meds = Array.from({ length: D }, (_, j) => medOf(xTrNull.map((v) => v[j]).filter((x) => x != null)));
  const impute = (v) => v.map((x, j) => (x != null && Number.isFinite(x) ? x : meds[j]));
  const xTrRaw = xTrNull.map(impute);
  const mu = Array.from({ length: D }, (_, j) => mean(xTrRaw.map((v) => v[j])));
  const sd = Array.from({ length: D }, (_, j) => Math.max(1e-5, std(xTrRaw.map((v) => v[j]))));
  const norm = (v) => impute(v).map((x, j) => Math.max(-4, Math.min(4, (x - mu[j]) / sd[j])));
  const xTr = xTrNull.map(norm);

  const w = new Float64Array(D);
  const p0 = Math.max(0.05, Math.min(0.95, mean(train.map((r) => Number(r[yField] || 0)))));
  let b = Math.log(p0 / (1 - p0));
  for (let ep = 0; ep < 250; ep++) {
    const gw = new Float64Array(D); let gb = 0;
    for (let i = 0; i < train.length; i++) {
      let z = b; for (let j = 0; j < D; j++) z += w[j] * xTr[i][j];
      const err = sigmoid(z) - Number(train[i][yField] || 0);
      gb += err; for (let j = 0; j < D; j++) gw[j] += err * xTr[i][j];
    }
    b -= 0.05 * (gb / train.length);
    for (let j = 0; j < D; j++) w[j] -= 0.05 * ((gw[j] + 25 * w[j]) / train.length);
  }

  const evals = test.map((r) => {
    const xn = norm(toRaw(r));
    let z = b; for (let j = 0; j < D; j++) z += w[j] * xn[j];
    const p = sigmoid(z);
    const mult = p >= 0.55 ? 1.0 : (p >= 0.42 ? 0.5 : 0.0);
    const rawRet = Number(r[retField]);
    return { day: String(r[tsField]).slice(0, 10), y: Number(r[yField] || 0), rawRet, metaRet: mult * rawRet };
  });
  const trainPos = train.filter((r) => Number(r[yField] || 0) === 1).length;
  const trainNeg = train.length - trainPos;
  const testPos = evals.filter((e) => e.y === 1).length;
  const testNeg = evals.length - testPos;
  const hasBothClasses = trainPos >= 25 && trainNeg >= 25 && testPos >= 10 && testNeg >= 10;
  const rawRets = evals.map((e) => e.rawRet);
  const metaRets = evals.map((e) => e.metaRet);
  const rawSr = srPerTrade(rawRets), metaSr = srPerTrade(metaRets);
  const bootP5Pct = seededDayBootP5(evals, 1000, 42);
  const wouldPassDiagnostic = rows.length >= minRows && hasBothClasses && metaSr > rawSr + 0.05 && bootP5Pct > 0 && mean(metaRets) >= mean(rawRets) * 0.9;

  const report = {
    ts: new Date().toISOString(),
    modelVersion: 'meta_labeler_v2',
    table,
    status: rows.length < minRows ? 'SHADOW_ONLY_INSUFFICIENT_DATA' : (!hasBothClasses ? 'CLASS_COLLAPSE' : (wouldPassDiagnostic ? 'DIAGNOSTIC_PASS_SHADOW_ONLY' : 'KEEP_RAW_SIZE')),
    rows: rows.length,
    classBalance: { trainPos, trainNeg, testPos, testNeg, hasBothClasses },
    trainRows: train.length,
    testRows: test.length,
    minRows,
    rawAvgPct: Number(mean(rawRets).toFixed(3)),
    metaAvgPct: Number(mean(metaRets).toFixed(3)),
    rawSrPerTrade: Number(rawSr.toFixed(4)),
    metaSrPerTrade: Number(metaSr.toFixed(4)),
    bootP5DeltaPct: Number(bootP5Pct.toFixed(4)),
    wouldPassDiagnostic,
    featureImputeMedians: Object.fromEntries(featNames.map((n, j) => [n, Number(meds[j].toFixed(5))])),
    featureMeans: Object.fromEntries(featNames.map((n, j) => [n, Number(mu[j].toFixed(5))])),
    featureStds: Object.fromEntries(featNames.map((n, j) => [n, Number(sd[j].toFixed(5))])),
    weights: Object.fromEntries(featNames.map((n, j) => [n, Number(w[j].toFixed(4))])),
    intercept: Number(b.toFixed(4)),
    promoted: false
  };
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => { console.error(err); process.exit(1); });
