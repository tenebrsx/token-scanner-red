/**
 * Automated Daily Live Audit & Parity Report (Strictly Read-Only on Wallets)
 *
 * Writes daily JSON snapshots to `~/token_scanner_cache/daily_audits/YYYY-MM-DD.json` + `latest.json`.
 * Verifies:
 *   1. Leverage & sleeve cap invariants across all `U1` books (`gross <= 1.0001`, caps, non-negative cash)
 *   2. Freshness, refresh errors, `fundingClocks` coverage, `perpDislocSkipped`, active dislocations
 *   3. `Lim30` maker-fill parity vs `94.0%` 5.12M-frame benchmark + L2 spread/depth telemetry
 *   4. Bootstrap drift bounds (`WARMING_UP` < 14d, then `maxDrawdownPct <= 34.9%` P95 & rolling health)
 *   5. ML dataset readiness (`N/500`) and `liveTape` recording freshness (`< 15m`)
 *   6. NaN / invalid-price / missing-source / stuck-exit audit across all open `P1` legs
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readJsonStoreSafe, writeJsonStoreAtomic } from '../backtest/safeJsonStore.js';
import { ML_MIN_ROWS_READY } from './mlDatasetLogger.js';

export const DEFAULT_DAILY_AUDIT_DIR = path.join(os.homedir(), 'token_scanner_cache', 'daily_audits');
export const LIM30_BENCHMARK_PCT = 94.0;
export const BOOT_P95_DD_PCT = 34.9;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

function worstStatus(statuses) {
  if (statuses.includes('FAIL')) return 'FAIL';
  if (statuses.includes('WARN')) return 'WARN';
  return 'PASS';
}

function checkU1Invariants(u1) {
  if (!u1) return { name: 'u1_leverage_caps', status: 'WARN', detail: 'U1 scorecard unavailable', value: null };
  const books = u1.books ? Object.values(u1.books) : [u1];
  const violations = [];
  let maxGross = 0;

  for (const bk of books) {
    const id = bk.id || 'U1';
    const w = bk.weights || bk.lastWeights || {};
    const gross = Number(w.gross ?? ((w.c3 || 0) + (w.t1 || 0) + (w.p1 || 0)));
    const c3 = Number(w.c3 || 0);
    const t1 = Number(w.t1 || 0);
    const cash = Number(w.cash ?? (1 - gross));
    const c3Max = Number(bk.c3ReserveMax ?? 0.20);
    const t1Max = Number(bk.t1CapMax ?? 0.20);

    if (Number.isFinite(gross)) maxGross = Math.max(maxGross, gross);
    if (!Number.isFinite(bk.equity) || bk.equity <= 0) violations.push(`${id} equity=${bk.equity}`);
    if (!Number.isFinite(gross) || gross > 1.0001) violations.push(`${id} gross=${gross.toFixed(4)}`);
    if (c3 > c3Max + 1e-4) violations.push(`${id} c3=${c3.toFixed(4)}>${c3Max}`);
    if (t1 > t1Max + 1e-4) violations.push(`${id} t1=${t1.toFixed(4)}>${t1Max}`);
    if (cash < -1e-4) violations.push(`${id} cash=${cash.toFixed(4)}`);
  }

  return {
    name: 'u1_leverage_caps',
    status: violations.length ? 'FAIL' : 'PASS',
    detail: violations.length
      ? `Violations: ${violations.join('; ')}`
      : `${books.length} books verified (max gross ${maxGross.toFixed(4)}x <= 1.0001x)`,
    value: { booksChecked: books.length, maxGross: Number(maxGross.toFixed(4)), violations }
  };
}

function checkFreshnessAndErrors(p1, u1, nowMs) {
  const issues = [];
  let status = 'PASS';
  const p1AgeMin = p1?.lastRefreshAt ? Number(((nowMs - Date.parse(p1.lastRefreshAt)) / MINUTE_MS).toFixed(1)) : null;
  const u1AgeMin = u1?.lastUpdateAt ? Number(((nowMs - Date.parse(u1.lastUpdateAt)) / MINUTE_MS).toFixed(1)) : null;

  if (p1?.lastError) { status = 'WARN'; issues.push(`P1 error: ${p1.lastError}`); }
  if (p1AgeMin == null || p1AgeMin > 60) { status = 'WARN'; issues.push(`P1 stale (${p1AgeMin ?? 'never'}m)`); }
  if (u1AgeMin == null || u1AgeMin > 30) { status = 'WARN'; issues.push(`U1 stale (${u1AgeMin ?? 'never'}m)`); }

  const cov = p1?.lastCoverage || {};
  const fundingClocks = Number(cov.fundingClocks ?? 0);
  const perpDislocSkipped = Number(cov.perpDislocSkipped ?? 0);
  const dislocations = Array.isArray(p1?.dislocations) ? p1.dislocations.length : 0;

  return {
    name: 'p1_freshness_errors',
    status,
    detail: issues.length
      ? `${issues.join('; ')} · FC:${fundingClocks} · disloc:${dislocations} (skip:${perpDislocSkipped})`
      : `P1 ${p1AgeMin}m · U1 ${u1AgeMin}m · FC:${fundingClocks} · disloc:${dislocations} (skip:${perpDislocSkipped})`,
    value: { p1AgeMin, u1AgeMin, lastError: p1?.lastError || null, fundingClocks, perpDislocSkipped, dislocations }
  };
}

function checkExecutionParity(p1) {
  const ls = p1?.limitShadow || null;
  const ex = p1?.execTelemetry || null;
  const totalClosed = Number(ls?.totalClosed ?? 0);
  const makerRate = ls?.makerFillRatePct ?? null;
  const avgSavedBps = ls?.avgSavedBps ?? null;
  const avgDriftBps = ls?.avgAdverseDriftBps ?? null;
  const spreadBps = ex?.medianSpreadBps ?? null;
  const safe20Usd = ex?.medianMaxSafe20bpUsd ?? null;
  const illiquidWarn = Number(ex?.illiquidWarnCount ?? 0);

  let status = 'PASS';
  let note = `Lim30 ${ls?.makerFills ?? 0}/${totalClosed}`;
  if (totalClosed >= 30 && makerRate != null && makerRate < 80) {
    status = 'WARN';
    note += ` (${makerRate}% < 80% floor vs ${LIM30_BENCHMARK_PCT}% bench)`;
  } else if (totalClosed > 0) {
    note += ` (${makerRate}% vs ${LIM30_BENCHMARK_PCT}% bench, avg ${avgSavedBps >= 0 ? '+' : ''}${avgSavedBps}bp)`;
  } else {
    note += ' (no settled orders yet)';
  }
  if (spreadBps != null) note += ` · spread ${spreadBps}bp`;
  if (safe20Usd != null) note += ` · safe20 $${Math.round(safe20Usd / 1000)}k`;
  if (illiquidWarn > 0) note += ` · ILLIQUID_WARN ${illiquidWarn}`;

  return {
    name: 'exec_lim30_parity',
    status,
    detail: note,
    value: {
      totalClosed,
      makerFills: ls?.makerFills ?? 0,
      pendingCount: ls?.pendingCount ?? 0,
      makerFillRatePct: makerRate,
      benchmarkPct: LIM30_BENCHMARK_PCT,
      avgSavedBps,
      avgAdverseDriftBps: avgDriftBps,
      medianSpreadBps: spreadBps,
      medianMaxSafe20bpUsd: safe20Usd,
      illiquidWarnCount: illiquidWarn
    }
  };
}

function checkBootstrapDrift(u1) {
  if (!u1) return { name: 'u1_bootstrap_drift', status: 'WARN', detail: 'U1 unavailable', value: null };
  const primaryId = u1.primaryBook || 'U1_SUPER_X';
  const bk = u1.books?.[primaryId] || u1;
  const days = Number(bk.daysTracked ?? 0);
  const dd = Number(bk.maxDrawdownPct ?? 0);
  const hStatus = bk.health?.status || (days < 14 ? 'WARMING_UP' : 'UNKNOWN');

  if (days < 14 || hStatus === 'WARMING_UP') {
    return {
      name: 'u1_bootstrap_drift',
      status: 'PASS',
      detail: `${primaryId} WARMING_UP (${days}/14d) · DD ${dd.toFixed(2)}% vs P95 ${BOOT_P95_DD_PCT}%`,
      value: { primaryBook: primaryId, daysTracked: days, healthStatus: hStatus, maxDrawdownPct: dd, p95DdPct: BOOT_P95_DD_PCT }
    };
  }

  const flagged = dd > BOOT_P95_DD_PCT || hStatus === 'DRIFT_WARN' || hStatus === 'UNDERPERFORMING';
  return {
    name: 'u1_bootstrap_drift',
    status: flagged ? 'WARN' : 'PASS',
    detail: `${primaryId} ${hStatus} (${days}d) · DD ${dd.toFixed(2)}% vs P95 ${BOOT_P95_DD_PCT}%`,
    value: { primaryBook: primaryId, daysTracked: days, healthStatus: hStatus, maxDrawdownPct: dd, p95DdPct: BOOT_P95_DD_PCT }
  };
}

function checkMlAndTape(mlSnap, tapeFiles, nowMs) {
  const execRows = Number(mlSnap?.execRows ?? 0);
  const tradeRows = Number(mlSnap?.tradeRows ?? 0);
  const files = Array.isArray(tapeFiles) ? tapeFiles : [];
  const totalTapeMb = Number(files.reduce((s, f) => s + Number(f.sizeMb || 0), 0).toFixed(2));
  const newest = files.at(-1) || null;
  const newestAgeMin = newest?.updatedAt ? Number(((nowMs - Date.parse(newest.updatedAt)) / MINUTE_MS).toFixed(1)) : null;

  let status = 'PASS';
  const notes = [`ML exec ${execRows}/${ML_MIN_ROWS_READY}`, `trades ${tradeRows}/${ML_MIN_ROWS_READY}`];
  if (!files.length) {
    status = 'WARN';
    notes.push('liveTape missing');
  } else {
    notes.push(`tape ${totalTapeMb}MB (${newestAgeMin}m ago)`);
    if (newestAgeMin == null || newestAgeMin > 15) status = 'WARN';
  }

  return {
    name: 'ml_dataset_tape',
    status,
    detail: notes.join(' · '),
    value: { execRows, tradeRows, minRowsReady: ML_MIN_ROWS_READY, readyForExecMl: execRows >= ML_MIN_ROWS_READY, readyForMetaMl: tradeRows >= ML_MIN_ROWS_READY, tapeFiles: files.length, totalTapeMb, tapeNewestAgeMin: newestAgeMin }
  };
}

function checkOpenLegIntegrity(p1, nowMs) {
  const sleeves = p1?.sleeves || {};
  const bad = [];
  const stale = [];
  let checked = 0;

  for (const [id, sl] of Object.entries(sleeves)) {
    const legs = Array.isArray(sl?.openLegs) ? sl.openLegs : [];
    const maxHoldDays = Math.max(21, (sl?.tranchesTotal || 7) * 3);
    for (const l of legs) {
      checked++;
      if (!(Number(l.entryPrice) > 0) || !Number.isFinite(Number(l.entryPrice))) bad.push(`${id}:${l.symbol} entry=${l.entryPrice}`);
      if (!(Number(l.lastPrice) > 0) || !Number.isFinite(Number(l.lastPrice))) bad.push(`${id}:${l.symbol} live=${l.lastPrice}`);
      if (!Number.isFinite(Number(l.notionalUsd)) || Number(l.notionalUsd) <= 0) bad.push(`${id}:${l.symbol} notional=${l.notionalUsd}`);
      if (!l.source || typeof l.source !== 'string') bad.push(`${id}:${l.symbol} missing source`);
      if (l.openedAt) {
        const ageDays = (nowMs - Date.parse(l.openedAt)) / DAY_MS;
        if (Number.isFinite(ageDays) && ageDays > maxHoldDays) stale.push(`${id}:${l.symbol} ${ageDays.toFixed(1)}d`);
      }
    }
  }

  const status = bad.length ? 'FAIL' : (stale.length ? 'WARN' : 'PASS');
  const detail = bad.length
    ? `Invalid legs: ${bad.slice(0, 6).join('; ')}`
    : (stale.length
      ? `${checked} legs ok, ${stale.length} aged > max hold (${stale.slice(0, 4).join(', ')})`
      : `${checked} open legs clean (0 NaN, 0 missing source, 0 stuck)`);

  return {
    name: 'open_leg_integrity',
    status,
    detail,
    value: { checkedLegs: checked, invalidCount: bad.length, staleCount: stale.length, invalid: bad.slice(0, 10), stale: stale.slice(0, 10) }
  };
}

/**
 * Runs all live parity & invariant checks and writes daily + latest audit JSON snapshots.
 */
export async function runDailyAudit({
  p1 = null,
  u1 = null,
  c1 = null,
  t1 = null,
  mlSnap = null,
  tapeFiles = [],
  outDir = DEFAULT_DAILY_AUDIT_DIR,
  nowMs = Date.now(),
  persist = true
} = {}) {
  const ts = new Date(nowMs).toISOString();
  const day = ts.slice(0, 10);

  const checks = [
    checkU1Invariants(u1),
    checkFreshnessAndErrors(p1, u1, nowMs),
    checkExecutionParity(p1),
    checkBootstrapDrift(u1),
    checkMlAndTape(mlSnap, tapeFiles, nowMs),
    checkOpenLegIntegrity(p1, nowMs)
  ];

  const verdict = worstStatus(checks.map((c) => c.status));
  const passCount = checks.filter((c) => c.status === 'PASS').length;
  const warnCount = checks.filter((c) => c.status === 'WARN').length;
  const failCount = checks.filter((c) => c.status === 'FAIL').length;

  const primaryBk = u1?.books?.[u1.primaryBook || 'U1_SUPER_X'] || u1 || null;
  const summary = {
    primaryBook: primaryBk?.id || 'U1_SUPER_X',
    u1Equity: primaryBk?.equity ?? null,
    u1RoiPct: primaryBk?.roiPct ?? null,
    p1PrimaryEquity: p1?.equity ?? null,
    c1Active: Boolean(c1?.books?.C1?.activeEpisode),
    c3Active: Boolean(c1?.books?.C3?.activeEpisode),
    t1ExposurePct: t1?.exposurePct ?? null,
    execRows: Number(mlSnap?.execRows ?? 0),
    tradeRows: Number(mlSnap?.tradeRows ?? 0),
    passCount,
    warnCount,
    failCount
  };

  const digestLines = [
    `[Audit ${verdict}] ${day} (${passCount} PASS · ${warnCount} WARN · ${failCount} FAIL)`,
    `U1 ${summary.primaryBook}: $${summary.u1Equity ?? '—'} (${summary.u1RoiPct ?? '—'}%) | P1: $${summary.p1PrimaryEquity ?? '—'} | T1 exp: ${summary.t1ExposurePct ?? '—'}%`,
    ...checks.map((c) => `- ${c.status} ${c.name}: ${c.detail}`)
  ];

  const report = { ts, day, verdict, checks, summary, digest: digestLines.join('\n') };

  if (persist) {
    await fs.mkdir(outDir, { recursive: true });
    await writeJsonStoreAtomic(path.join(outDir, `${day}.json`), report);
    await writeJsonStoreAtomic(path.join(outDir, 'latest.json'), report);
  }
  return report;
}

export async function getLatestDailyAudit(outDir = DEFAULT_DAILY_AUDIT_DIR) {
  return await readJsonStoreSafe(path.join(outDir, 'latest.json')).catch(() => null);
}
