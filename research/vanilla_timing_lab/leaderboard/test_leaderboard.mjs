/**
 * test_leaderboard.mjs — Offline Verification Suite for Read-Only Local Leaderboard (B1–B6)
 * Spawns ephemeral 127.0.0.1:0 test servers only (never leaves a daemon running, zero writes to v4_3).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { buildLeaderboardPayload, createLeaderboardServer } from './server.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lb_test_'));
const NOW = Date.UTC(2026, 11, 29, 13, 0, 0);

function mkSummary({ nCtrl = 0, nC1 = 0, verC1 = 0, sigC1 = 0, openC1 = 0, ddC1 = 0, midC1 = 0 } = {}) {
  const arm = (n, ver, sig, op, dd, mid) => ({
    primaryStrictFullBarCohort: { n, avgNetPriceOnly040Pct: n ? 1.5 : null, verifiedFundingClosed: ver, totalVerifiedFundingUsd: ver ? -0.1 : 0, verdict: `INSUFFICIENT_SAMPLE (${n}/100)` },
    depthMidBarDiagnostics: { n: mid, avgNetPriceOnly040Pct: null },
    coverage: { signalEpisodes: sig, openNow: op, pendingFundingClosed: n - ver, censored: 0 },
    portfolio: { realizedUsd: n ? 10 : 0, maxMtmDdClosePct: dd, maxMtmDdWorstIntrabarPct: dd * 1.2, riskKillTriggered: false },
  });
  return {
    version: 'v4.3', prospectiveStartUtc: '2026-12-29T12:28:00.000Z',
    cyclesProcessed: 12, cyclesBeforeStartSkipped: 65, lateEventsDetected: 0, truncatedTailsSeen: 0,
    unmappedVenueTelemetrySeen: { 'GATE:GATE_UNAVAILABLE_OR_UNWIRED': 12 },
    longComparison: { CTRL_LIVE_VANILLA_SL: arm(nCtrl, 0, nCtrl, 0, 0, 0), C1_SL_SCORE72_EARLY: arm(nC1, verC1, sigC1, openC1, ddC1, midC1), C2_HOLD_PRE_BOS_68: arm(0, 0, 0, 0, 0, 0) },
    shortsDiagnostic: { CTRL_LIVE_VANILLA_SS: arm(0, 0, 0, 0, 0, 0), S1_SS_SCORE72_EARLY: arm(0, 0, 0, 0, 0, 0) },
  };
}

async function writeFixture(dir, { summary, checkpoint, coordCkpt, coordLog, pid }) {
  const obs = path.join(dir, 'observer_state');
  await fs.mkdir(obs, { recursive: true });
  await fs.writeFile(path.join(dir, 'APPROVED_LAUNCH_LOCK.json'), JSON.stringify({ version: 'v4.3', prospectiveStartUtc: '2026-12-29T12:28:00.000Z', riskAndCostAssumptions: { baseEquityUsd: 1000, minClosedCleanPerArm: 100 } }));
  if (summary !== undefined) await fs.writeFile(path.join(obs, 'summary.json'), typeof summary === 'string' ? summary : JSON.stringify(summary));
  if (checkpoint !== undefined) await fs.writeFile(path.join(obs, 'checkpoint.json'), typeof checkpoint === 'string' ? checkpoint : JSON.stringify(checkpoint));
  if (coordCkpt !== undefined) await fs.writeFile(path.join(dir, 'coordinator_checkpoint.json'), JSON.stringify(coordCkpt));
  if (coordLog !== undefined) await fs.writeFile(path.join(dir, 'coordinator.jsonl'), `${JSON.stringify(coordLog)}\n`);
  if (pid !== undefined) await fs.writeFile(path.join(dir, 'coordinator.pid'), `${pid}\n`);
}

try {
  // B1: Live/fresh fixture with verified + unverified closed trades, win rate, PF, max DD, 1-to-1 matching
  const d1 = path.join(tmp, 'b1');
  await writeFixture(d1, {
    summary: mkSummary({ nCtrl: 1, nC1: 2, verC1: 1, sigC1: 2, openC1: 1, ddC1: 2.5, midC1: 1 }),
    checkpoint: {
      execTrades: {
        CTRL_LIVE_VANILLA_SL: [{ censored: false, strictFullBarVerified: true, fundingVerified: false, netPriceOnly040Usd: 5 }],
        C1_SL_SCORE72_EARLY: [
          { censored: false, strictFullBarVerified: true, fundingVerified: true, netPriceOnly040Usd: 20, netVerified040Usd: 19.9 },
          { censored: false, strictFullBarVerified: true, fundingVerified: false, netPriceOnly040Usd: -10, netVerified040Usd: null },
        ],
        C2_HOLD_PRE_BOS_68: [], CTRL_LIVE_VANILLA_SS: [], S1_SS_SCORE72_EARLY: [],
      },
      sigEpisodes: {
        CTRL_LIVE_VANILLA_SL: [{ venue: 'BINANCE', sym: 'BTCUSDT', sigTs: NOW - 10 * 60_000 }],
        C1_SL_SCORE72_EARLY: [
          { venue: 'BINANCE', sym: 'BTCUSDT', sigTs: NOW - 16 * 60_000 }, // 6.00 min earlier!
          { venue: 'MEXC', sym: 'ETHUSDT', sigTs: NOW - 20 * 60_000 },
        ],
        C2_HOLD_PRE_BOS_68: [], CTRL_LIVE_VANILLA_SS: [], S1_SS_SCORE72_EARLY: [],
      },
    },
    coordCkpt: { lastCycleOkAtMs: NOW - 20_000, consecutiveErrors: 0, lastFollowupStatus: 'COMPLETED', totalReqs: 3 },
    coordLog: { ts: NOW - 20_000, rollingUsed60s: 3, rssMiB: 75.2 },
    pid: process.pid,
  });
  const p1 = await buildLeaderboardPayload(d1, NOW);
  assert.equal(p1.health.state, 'LIVE');
  const c1 = p1.longAccounts.find((a) => a.id === 'C1_SL_SCORE72_EARLY');
  assert.equal(c1.pnlPriceOnlyUsd, 10);
  assert.equal(c1.pnlVerifiedUsd, 19.9);
  assert.equal(c1.unverifiedClosedCount, 1);
  assert.equal(c1.winRatePct, 50);
  assert.equal(c1.profitFactor, 2);
  assert.equal(c1.maxDdClosePct, 2.5);
  assert.equal(c1.maxDdWorstPct, 3);
  assert.equal(c1.matching.matched, 1);
  assert.equal(c1.matching.chalOnly, 1);
  assert.equal(c1.matching.medianLeadMin, 6);
  assert.equal(p1.shortAccounts.length, 2);
  console.log('  PASS  B1: Live fixture computes verified vs price-only P&L, WR, PF, DD, and 1-to-1 lead time');

  // B2: Clean zero-signals/zero-closed fixture distinguishes 0 from N/A
  const d2 = path.join(tmp, 'b2');
  await writeFixture(d2, {
    summary: mkSummary(),
    checkpoint: { execTrades: { CTRL_LIVE_VANILLA_SL: [], C1_SL_SCORE72_EARLY: [], C2_HOLD_PRE_BOS_68: [], CTRL_LIVE_VANILLA_SS: [], S1_SS_SCORE72_EARLY: [] }, sigEpisodes: { CTRL_LIVE_VANILLA_SL: [], C1_SL_SCORE72_EARLY: [], C2_HOLD_PRE_BOS_68: [], CTRL_LIVE_VANILLA_SS: [], S1_SS_SCORE72_EARLY: [] } },
    coordCkpt: { lastCycleOkAtMs: NOW - 10_000, consecutiveErrors: 0, totalReqs: 0 },
    coordLog: { ts: NOW - 10_000, rollingUsed60s: 0, rssMiB: 73.9 },
    pid: process.pid,
  });
  const p2 = await buildLeaderboardPayload(d2, NOW);
  const v2 = p2.longAccounts[0];
  assert.equal(v2.signalsCount, 0);
  assert.equal(v2.tradesClosedStrict, 0);
  assert.equal(v2.winRatePct, null, '0 closed trades -> winRate N/A');
  assert.equal(v2.profitFactor, null, '0 closed trades -> PF N/A');
  assert.equal(v2.equityUsd, 1000);
  console.log('  PASS  B2: Zero-trade clean state distinguishes 0 counts from N/A ratios');

  // B3: Stale heartbeat (>3m) triggers STALE warning
  const d3 = path.join(tmp, 'b3');
  await writeFixture(d3, { summary: mkSummary(), coordCkpt: { lastCycleOkAtMs: NOW - 5 * 60_000 }, pid: process.pid });
  const p3 = await buildLeaderboardPayload(d3, NOW);
  assert.equal(p3.health.state, 'STALE');
  assert.ok(p3.health.warnings.some((w) => w.toLowerCase().includes('stale')));
  console.log('  PASS  B3: Stale heartbeat (>3m) surfaces STALE warning');

  // B4: Missing summary & corrupt checkpoint fail gracefully to MISSING_DATA / OFFLINE / N/A
  const d4 = path.join(tmp, 'b4');
  await writeFixture(d4, { checkpoint: '{corrupt_json' });
  const p4 = await buildLeaderboardPayload(d4, NOW);
  assert.equal(p4.health.state, 'OFFLINE');
  assert.equal(p4.longAccounts[0].dataAvailable, false);
  assert.equal(p4.longAccounts[0].equityUsd, null);
  assert.equal(p4.longAccounts[0].verdict, 'DATA_MISSING');
  console.log('  PASS  B4: Missing summary & corrupt checkpoint handled cleanly (N/A, 0 crash)');

  // B5: HTTP API (127.0.0.1 bind, GET/HEAD ok, POST 405, CSP, zero external URLs, valid inline JS!)
  const srv = createLeaderboardServer({ runStateDir: d1 });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const addr = srv.address();
  assert.equal(addr.address, '127.0.0.1');
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    const hR = await fetch(`${base}/api/health`); assert.equal(hR.status, 200);
    const lR = await fetch(`${base}/api/leaderboard`); assert.equal(lR.status, 200);
    assert.ok(lR.headers.get('content-security-policy').includes("connect-src 'self'"));
    const body = await lR.json(); assert.equal(body.readOnly, true); assert.equal(body.longAccounts.length, 3);
    const pR = await fetch(`${base}/api/leaderboard`, { method: 'POST' }); assert.equal(pR.status, 405);
    const html = await (await fetch(`${base}/`)).text();
    assert.ok(!/https?:\/\//i.test(html.replace(/127\.0\.0\.1:3043/g, '')), 'HTML must have ZERO external URLs!');
    assert.ok(html.includes('Long accounts') && html.includes('Shorts diagnostic') && html.includes('15000'));
    // Syntax-check inline <script> block via node vm.Script
    const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
    assert.ok(scriptMatch, 'Inline script missing');
    new vm.Script(scriptMatch[1]);
  } finally {
    await new Promise((r) => srv.close(r));
  }
  console.log('  PASS  B5: 127.0.0.1 bind, /api/health, /api/leaderboard, POST=405, CSP, 0 external URLs, JS syntax valid');

  // B6: Read-only smoke check on ACTUAL live v4_3/run_state/ (zero writes!)
  const realDir = path.resolve('research/vanilla_timing_lab/v4_3/run_state');
  const before = JSON.stringify(await fs.readdir(realDir));
  const realPayload = await buildLeaderboardPayload(realDir);
  const after = JSON.stringify(await fs.readdir(realDir));
  assert.equal(after, before, 'Leaderboard must NOT create/modify any file in run_state!');
  assert.equal(realPayload.longAccounts.length, 3);
  assert.equal(realPayload.shortAccounts.length, 2);
  console.log(`  PASS  B6: Real v4_3/run_state smoke OK (state=${realPayload.health.state}, pid=${realPayload.health.pid}, cycles=${realPayload.trial.cyclesProcessed}, unmapped=${realPayload.trial.totalUnmappedVenueRows}, 0 writes)`);
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}

console.log('\nALL 6/6 LEADERBOARD TESTS PASSED! (TEMP SANDBOX REMOVED)');
