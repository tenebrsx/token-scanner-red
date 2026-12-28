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

test('runDailyAudit records u1Comparison, fundingClockPct, REPEG parity, and 4v vs exMEXC SOR check', async () => {
  const nowMs = Date.parse('2026-12-28T06:00:00Z');
  const inp = healthyInputs(nowMs);
  inp.p1.lastCoverage = { fundingClocks: 1, perpDislocSkipped: 2 };
  inp.p1.limitRepegShadow = { makerFills: 14, totalClosed: 14, pendingCount: 1, makerFillRatePct: 100, avgSavedBps: 6.08 };
  inp.p1.limitSorRepegShadow = { makerFills: 12, totalClosed: 13, pendingCount: 2, makerFillRatePct: 92.3, avgSavedBps: 8.4 };
  inp.p1.limitPassive5Shadow = { makerFills: 10, totalClosed: 11, pendingCount: 4, makerFillRatePct: 90.9, avgSavedBps: 11.2 };
  inp.u1.books.U1_SUPER_X2 = {
    id: 'U1_SUPER_X2', equity: 10025.5, roiPct: 0.26, c3ReserveMax: 0.20, t1CapMax: 0.20,
    daysTracked: 1, maxDrawdownPct: 0.05, health: { status: 'WARMING_UP' },
    weights: { c3: 0, t1: 0, p1: 1, cash: 0, gross: 1 }
  };
  const sor = {
    symbolsSampled: 18,
    switchedVenueCount: 14,
    dislocatedVenuesExcluded: 1,
    bestVenueWins: { mexc: 9, bitget: 6, okx: 2, gate: 1 },
    medians: { pinnedImp10kBps: 14.9, bestImp10kBps: 4.7, savedImp10kBps: 6.1, pinnedImp100kBps: 84.9, splitImp100kBps: 18.9, pinnedSafe20Usd: 12400, totalSafe20Usd: 123700 },
    exMexc: { medians: { pinnedImp10kBps: 16.2, bestImp10kBps: 9.6, savedImp10kBps: 2.1, pinnedSafe20Usd: 17300, totalSafe20Usd: 47400 } }
  };
  const r = await runDailyAudit({ ...inp, sor, persist: false });
  assert.equal(r.verdict, 'PASS');
  assert.equal(r.checks.length, 7);
  assert.equal(r.checks.find((c) => c.name === 'p1_freshness_errors').value.fundingClockPct, 100);
  assert.equal(r.checks.find((c) => c.name === 'exec_lim30_parity').value.repegMakerFills, 14);
  assert.equal(r.checks.find((c) => c.name === 'exec_lim30_parity').value.sorRepegMakerFills, 12);
  assert.equal(r.checks.find((c) => c.name === 'exec_lim30_parity').value.passive5MakerFills, 10);
  assert.match(r.checks.find((c) => c.name === 'exec_lim30_parity').detail, /SOR-Rpg 12\/13/);
  assert.match(r.checks.find((c) => c.name === 'exec_lim30_parity').detail, /P5\+5bp 10\/11/);
  assert.equal(r.summary.u1Comparison.U1_SUPER_X2.equity, 10025.5);
  assert.equal(r.summary.sorSaved10kBps, 6.1);
  assert.equal(r.summary.sorExMexcSaved10kBps, 2.1);
  assert.match(r.checks.find((c) => c.name === 'sor_multi_venue').detail, /exMEXC/);
  assert.match(r.digest, /SUPER_X2:\$10025\.5/);
});
