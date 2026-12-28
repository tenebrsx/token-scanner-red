import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runDailyAudit, getLatestDailyAudit } from '../src/engine/dailyAudit.js';

function healthyInputs(nowMs) {
  const freshIso = new Date(nowMs - 5 * 60_000).toISOString();
  return {
    nowMs,
    p1: {
      equity: 10004.7,
      lastRefreshAt: freshIso,
      lastError: null,
      lastCoverage: { fundingClocks: 35, perpDislocSkipped: 2 },
      dislocations: [],
      limitShadow: { makerFills: 17, totalClosed: 18, pendingCount: 0, makerFillRatePct: 94.4, avgSavedBps: 5.57, avgAdverseDriftBps: 7.05 },
      execTelemetry: { medianSpreadBps: 2.6, medianMaxSafe20bpUsd: 13000, illiquidWarnCount: 0 },
      sleeves: {
        P1_CLV_BLEND: {
          tranchesTotal: 7,
          openLegs: [{ symbol: 'APTUSDT', source: 'gate', entryPrice: 8.5, lastPrice: 8.6, notionalUsd: 120, openedAt: freshIso }]
        }
      }
    },
    u1: {
      primaryBook: 'U1_SUPER_X',
      lastUpdateAt: freshIso,
      books: {
        U1_SUPER_X: {
          id: 'U1_SUPER_X', equity: 10011.37, roiPct: 0.11, c3ReserveMax: 0.20, t1CapMax: 0.20,
          daysTracked: 1, maxDrawdownPct: 0.1, health: { status: 'WARMING_UP' },
          weights: { c3: 0, t1: 0, p1: 1, cash: 0, gross: 1 }
        }
      }
    },
    c1: { books: { C1: { activeEpisode: false }, C3: { activeEpisode: false } } },
    t1: { exposurePct: 0 },
    mlSnap: { execRows: 18, tradeRows: 0 },
    tapeFiles: [{ file: '2026-12-28.jsonl.gz', sizeMb: 29.7, updatedAt: freshIso }]
  };
}

test('runDailyAudit returns PASS on healthy state and persists latest + dated report', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'daily-audit-test-'));
  const nowMs = Date.parse('2026-12-28T06:00:00Z');
  try {
    const report = await runDailyAudit({ ...healthyInputs(nowMs), outDir });
    assert.equal(report.verdict, 'PASS');
    assert.equal(report.day, '2026-12-28');
    assert.equal(report.summary.failCount, 0);
    assert.equal(report.summary.warnCount, 0);
    assert.match(report.digest, /\[Audit PASS\] 2026-12-28/);

    const latest = await getLatestDailyAudit(outDir);
    assert.equal(latest.verdict, 'PASS');
    const dated = JSON.parse(await fs.readFile(path.join(outDir, '2026-12-28.json'), 'utf8'));
    assert.equal(dated.day, '2026-12-28');
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('runDailyAudit returns FAIL on gross leverage > 1.0 or NaN open leg', async () => {
  const nowMs = Date.parse('2026-12-28T06:00:00Z');
  const inp1 = healthyInputs(nowMs);
  inp1.u1.books.U1_SUPER_X.weights.gross = 1.15;
  const r1 = await runDailyAudit({ ...inp1, persist: false });
  assert.equal(r1.verdict, 'FAIL');
  assert.equal(r1.checks.find((c) => c.name === 'u1_leverage_caps').status, 'FAIL');

  const inp2 = healthyInputs(nowMs);
  inp2.p1.sleeves.P1_CLV_BLEND.openLegs[0].lastPrice = NaN;
  const r2 = await runDailyAudit({ ...inp2, persist: false });
  assert.equal(r2.verdict, 'FAIL');
  assert.equal(r2.checks.find((c) => c.name === 'open_leg_integrity').status, 'FAIL');
});

test('runDailyAudit returns WARN on stale refresh, low Lim30 fill rate (n>=30), or stale tape', async () => {
  const nowMs = Date.parse('2026-12-28T06:00:00Z');
  const inp = healthyInputs(nowMs);
  inp.p1.lastRefreshAt = new Date(nowMs - 90 * 60_000).toISOString();
  inp.p1.limitShadow = { makerFills: 20, totalClosed: 30, pendingCount: 0, makerFillRatePct: 66.7, avgSavedBps: -1.5, avgAdverseDriftBps: 8.2 };
  inp.tapeFiles[0].updatedAt = new Date(nowMs - 30 * 60_000).toISOString();

  const r = await runDailyAudit({ ...inp, persist: false });
  assert.equal(r.verdict, 'WARN');
  assert.equal(r.checks.find((c) => c.name === 'p1_freshness_errors').status, 'WARN');
  assert.equal(r.checks.find((c) => c.name === 'exec_lim30_parity').status, 'WARN');
  assert.equal(r.checks.find((c) => c.name === 'ml_dataset_tape').status, 'WARN');
});
