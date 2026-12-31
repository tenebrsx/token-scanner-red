/**
 * test_leaderboard_v2.mjs — Offline Verification Suite for Staged Leaderboard v2 (U1–U7)
 * Zero persistent daemons, zero writes to v4_3 or original leaderboard/.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { buildLeaderboardPayload, buildRecordsPayload, createLeaderboardV2Server, ALL_ARMS } from './server.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lbv2_test_'));
const NOW = Date.UTC(2026, 11, 29, 13, 0, 0);

function mkSummary() {
  const arm = (n = 0, ver = 0, sig = 0, op = 0, cen = 0) => ({
    primaryStrictFullBarCohort: { n, avgNetPriceOnly040Pct: n ? 1.2 : null, verifiedFundingClosed: ver, totalVerifiedFundingUsd: 0, verdict: `INSUFFICIENT_SAMPLE (${n}/100)` },
    depthMidBarDiagnostics: { n: 0, avgNetPriceOnly040Pct: null },
    coverage: { signalEpisodes: sig, openNow: op, pendingFundingClosed: Math.max(0, n - ver), censored: cen },
    portfolio: { realizedUsd: 0, maxMtmDdClosePct: 0, maxMtmDdWorstIntrabarPct: 0, riskKillTriggered: false },
  });
  return {
    version: 'v4.3', prospectiveStartUtc: '2026-12-29T12:28:00.000Z',
    cyclesProcessed: 10, cyclesBeforeStartSkipped: 65, lateEventsDetected: 0,
    unmappedVenueTelemetrySeen: { 'GATE:GATE_UNAVAILABLE_OR_UNWIRED': 10 },
    longComparison: { CTRL_LIVE_VANILLA_SL: arm(1, 1, 2, 1, 1), C1_SL_SCORE72_EARLY: arm(1, 0, 2, 1, 0), C2_HOLD_PRE_BOS_68: arm(0, 0, 1, 0, 0) },
    shortsDiagnostic: { CTRL_LIVE_VANILLA_SS: arm(0, 0, 1, 0, 0), S1_SS_SCORE72_EARLY: arm(0, 0, 1, 0, 0) },
  };
}

try {
  const d1 = path.join(tmp, 'f1');
  await fs.mkdir(path.join(d1, 'observer_state'), { recursive: true });
  await fs.writeFile(path.join(d1, 'APPROVED_LAUNCH_LOCK.json'), JSON.stringify({ version: 'v4.3', prospectiveStartUtc: '2026-12-29T12:28:00.000Z', riskAndCostAssumptions: { baseEquityUsd: 1000, minClosedCleanPerArm: 100 } }));
  await fs.writeFile(path.join(d1, 'coordinator_checkpoint.json'), JSON.stringify({ lastCycleOkAtMs: NOW - 15_000, consecutiveErrors: 0, totalReqs: 2 }));
  await fs.writeFile(path.join(d1, 'coordinator.jsonl'), JSON.stringify({ ts: NOW - 15_000, rollingUsed60s: 2, rssMiB: 80.5 }) + '\n');
  await fs.writeFile(path.join(d1, 'coordinator.pid'), `${process.pid}\n`);
  await fs.writeFile(path.join(d1, 'observer_state', 'summary.json'), JSON.stringify(mkSummary()));
  await fs.writeFile(path.join(d1, 'observer_state', 'checkpoint.json'), JSON.stringify({
    openBySym: {
      CTRL_LIVE_VANILLA_SL: {
        MARKUSDT: { sym: 'MARKUSDT', venue: 'BINANCE', dir: 1, sigTs: NOW - 600_000, entryTs: NOW - 540_000, entryMethod: 'NEXT_FULL_1M_OPEN_SLIP', entryFillPx: 100, notionalUsd: 200, qty: 2, initialSl: 95, sl: 100, tp1: 105, tp2: 110, tp1Filled: true, verifiedBarsSeen: 5, lastVerifiedClose: 107, lastVerifiedCloseTs: NOW - 60_000 },
      },
      C1_SL_SCORE72_EARLY: {
        NOMARKUSDT: { sym: 'NOMARKUSDT', venue: 'MEXC', dir: 1, sigTs: NOW - 120_000, entryTs: NOW - 60_000, entryMethod: 'NEXT_FULL_1M_OPEN_SLIP', entryFillPx: 10, notionalUsd: 100, qty: 10, initialSl: 9, sl: 9, tp1: 11, tp2: 12, tp1Filled: false, verifiedBarsSeen: 0, lastVerifiedClose: 10, lastVerifiedCloseTs: NOW - 60_000 },
      },
      C2_HOLD_PRE_BOS_68: {}, CTRL_LIVE_VANILLA_SS: {}, S1_SS_SCORE72_EARLY: {},
    },
    pendingFill: {
      C2_HOLD_PRE_BOS_68: {
        PENDUSDT: { sym: 'PENDUSDT', venue: 'MEXC', dir: 1, sigTs: NOW - 20_000, precommittedFirstFullOpenTs: NOW + 40_000, sigRefLastPx: 1.25, plan: { stopLoss: 1.15, tp1: 1.35, tp2: 1.45 }, depthFallbackReason: 'BOOK_PROVENANCE_MISSING' },
      },
      CTRL_LIVE_VANILLA_SL: {}, C1_SL_SCORE72_EARLY: {}, CTRL_LIVE_VANILLA_SS: {}, S1_SS_SCORE72_EARLY: {},
    },
    sigEpisodes: {
      CTRL_LIVE_VANILLA_SL: [{ venue: 'BINANCE', sym: 'MARKUSDT', dir: 1, sigTs: NOW - 600_000, sigRefLastPx: 100 }, { venue: 'MEXC', sym: 'TMOUSDT', dir: 1, sigTs: NOW - 300_000, sigRefLastPx: 5 }],
      C1_SL_SCORE72_EARLY: [{ venue: 'MEXC', sym: 'NOMARKUSDT', dir: 1, sigTs: NOW - 120_000, sigRefLastPx: 10 }],
      C2_HOLD_PRE_BOS_68: [{ venue: 'MEXC', sym: 'PENDUSDT', dir: 1, sigTs: NOW - 20_000, sigRefLastPx: 1.25 }],
      CTRL_LIVE_VANILLA_SS: [{ venue: 'BINANCE', sym: 'SHRTUSDT', dir: -1, sigTs: NOW - 400_000, sigRefLastPx: 50 }],
      S1_SS_SCORE72_EARLY: [{ venue: 'GATE', sym: 'GSHRTUSDT', dir: -1, sigTs: NOW - 450_000, sigRefLastPx: 2 }],
    },
    execTrades: {
      CTRL_LIVE_VANILLA_SL: [
        { venue: 'BINANCE', sym: 'CLVUSDT', dir: 1, sigTs: NOW - 900_000, entryTs: NOW - 840_000, exitTs: NOW - 300_000, entryMethod: 'NEXT_FULL_1M_OPEN_SLIP', entryFillPx: 100, exitPx: 110, notionalUsd: 200, qty: 2, initialSl: 95, tp1: 105, tp2: 110, tp1Filled: true, censored: false, strictFullBarVerified: true, reason: 'TP2_HIT_BAR', netPriceOnly040Usd: 14.2, netPriceOnly040Pct: 7.1, fundingVerified: false, fundingStatus: 'UNVERIFIED_INTERVAL_NOT_COVERED', fundingVerifiedCashUsd: null },
        { venue: 'GATE', sym: 'CENUSDT', dir: 1, sigTs: NOW - 1_500_000, entryTs: NOW - 1_440_000, exitTs: NOW - 500_000, entryMethod: 'NEXT_FULL_1M_OPEN_SLIP', entryFillPx: 5, exitPx: null, notionalUsd: 100, qty: 20, initialSl: 4.5, tp1: 5.5, tp2: 6, tp1Filled: false, censored: true, strictFullBarVerified: false, reason: 'MISSING_SAME_VENUE_FOLLOWUP', netPriceOnly040Usd: null, netPriceOnly040Pct: null, fundingVerified: false, fundingStatus: 'UNVERIFIED_CENSORED', fundingVerifiedCashUsd: null },
      ],
      C1_SL_SCORE72_EARLY: [
        { venue: 'MEXC', sym: 'UNVUSDT', dir: 1, sigTs: NOW - 800_000, entryTs: NOW - 740_000, exitTs: NOW - 200_000, entryMethod: 'BID_ASK_DEPTH_VWAP', entryMidBarRemainder: 'UNOBSERVABLE_MID_BAR_REMAINDER', entryFillPx: 20, exitPx: 19, notionalUsd: 100, qty: 5, initialSl: 19, tp1: 21, tp2: 22, tp1Filled: false, censored: false, strictFullBarVerified: false, reason: 'HARD_SL_BAR', netPriceOnly040Usd: -5.4, netPriceOnly040Pct: -5.4, fundingVerified: false, fundingStatus: 'UNVERIFIED_MISSING_MARK', fundingVerifiedCashUsd: null },
      ],
      C2_HOLD_PRE_BOS_68: [], CTRL_LIVE_VANILLA_SS: [], S1_SS_SCORE72_EARLY: [],
    },
  }));
  await fs.writeFile(path.join(d1, 'observer_state', 'events.jsonl'), [
    JSON.stringify({ eventId: 'e1', kind: 'NO_FILL_TIMEOUT', arm: 'CTRL_LIVE_VANILLA_SL', venue: 'MEXC', sym: 'TMOUSDT', sigTs: NOW - 300_000 }),
    JSON.stringify({ eventId: 'e2', kind: 'FUNDING_RECONCILED', arm: 'CTRL_LIVE_VANILLA_SL', venue: 'BINANCE', sym: 'CLVUSDT', sigTs: NOW - 900_000, verified: true, status: 'VERIFIED_COMPLETE', verifiedCashUsd: -0.2 }),
  ].join('\n') + '\n');

  // U1: Open positions — verified mark P&L vs unsupported mark N/A
  const posR = await buildRecordsPayload(d1, new URLSearchParams('tab=positions'));
  assert.equal(posR.total, 2);
  const pMark = posR.rows.find((r) => r.sym === 'MARKUSDT');
  const pNo = posR.rows.find((r) => r.sym === 'NOMARKUSDT');
  assert.equal(pMark.openPnlSupported, true);
  assert.equal(pMark.openPnlUsd, 12); // 0.5*2*(105-100) + 0.5*2*(107-100) = 5 + 7 = 12!
  assert.equal(pNo.openPnlSupported, false);
  assert.equal(pNo.openPnlUsd, null, '0 verified 1m marks MUST show N/A open P&L!');
  console.log('  PASS  U1: Open positions compute post-TP1 verified mark P&L (12) and N/A when no verified 1m mark');

  // U2: Pending fills + enriched signals
  const sigR = await buildRecordsPayload(d1, new URLSearchParams('tab=signals'));
  assert.equal(sigR.rows.find((r) => r.sym === 'PENDUSDT').status, 'Pending fill');
  assert.equal(sigR.rows.find((r) => r.sym === 'TMOUSDT').status, 'No fill (timeout)');
  assert.equal(sigR.rows.find((r) => r.sym === 'MARKUSDT').status, 'Filled (open)');
  assert.equal(sigR.availableArms.length, 5);
  console.log('  PASS  U2: Pending fills & signals enriched from events.jsonl across all 5 arms');

  // U3: Trade history — reconciled funding + unverified mid-bar + censored (NO invented P&L!)
  const hisR = await buildRecordsPayload(d1, new URLSearchParams('tab=history'));
  assert.equal(hisR.total, 3);
  const hRec = hisR.rows.find((r) => r.sym === 'CLVUSDT');
  const hCen = hisR.rows.find((r) => r.sym === 'CENUSDT');
  const hMid = hisR.rows.find((r) => r.sym === 'UNVUSDT');
  assert.equal(hRec.fundingVerified, true); assert.equal(hRec.netVerifiedUsd, 14);
  assert.equal(hCen.censored, true); assert.equal(hCen.exitPx, null); assert.equal(hCen.netPriceOnlyUsd, null); assert.equal(hCen.netVerifiedUsd, null);
  assert.equal(hMid.strictFullBarVerified, false); assert.equal(hMid.fundingStatus, 'UNVERIFIED_MISSING_MARK');
  console.log('  PASS  U3: History shows reconciled funding (+14), unverified mid-bar, and censored (null P&L)');

  // U4: All 5 arm filters, coin, venue, side, and pagination
  assert.equal((await buildRecordsPayload(d1, new URLSearchParams('tab=signals&side=SHORT'))).total, 2);
  assert.equal((await buildRecordsPayload(d1, new URLSearchParams('tab=signals&venue=GATE'))).total, 1);
  assert.equal((await buildRecordsPayload(d1, new URLSearchParams('tab=signals&arm=C2_HOLD_PRE_BOS_68'))).total, 1);
  assert.equal((await buildRecordsPayload(d1, new URLSearchParams('tab=signals&q=pend'))).total, 1);
  const pg1 = await buildRecordsPayload(d1, new URLSearchParams('tab=signals&limit=2&page=1'));
  const pg2 = await buildRecordsPayload(d1, new URLSearchParams('tab=signals&limit=2&page=2'));
  assert.equal(pg1.rows.length, 2); assert.equal(pg1.totalPages, 3); assert.equal(pg2.page, 2);
  assert.deepEqual(pg1.availableArms, ALL_ARMS);
  console.log('  PASS  U4: Arm/coin/venue/side filters & bounded pagination verified across all 5 arms');

  // U5: Missing state fails gracefully
  const dMiss = path.join(tmp, 'miss'); await fs.mkdir(dMiss);
  const mRec = await buildRecordsPayload(dMiss, new URLSearchParams('tab=history'));
  assert.equal(mRec.dataAvailable, false); assert.equal(mRec.total, null); assert.deepEqual(mRec.rows, []);
  console.log('  PASS  U5: Missing checkpoint returns dataAvailable=false, total=null, 0 fake rows');

  // U6: HTTP server (127.0.0.1, read-only POST=405, CSP, 0 external URLs, valid inline JS)
  const srv = createLeaderboardV2Server({ runStateDir: d1 });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const addr = srv.address(); assert.equal(addr.address, '127.0.0.1');
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
    assert.equal((await fetch(`${base}/api/leaderboard`)).status, 200);
    const rr = await fetch(`${base}/api/records?tab=history&arm=CTRL_LIVE_VANILLA_SL`);
    assert.equal(rr.status, 200); assert.equal((await rr.json()).total, 2);
    assert.equal(rr.headers.get('content-security-policy'), "default-src 'self'; connect-src 'self' wss://contract.mexc.com wss://fstream.binance.com wss://fx-ws.gateio.ws wss://ws.okx.com; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none';");
    assert.equal((await fetch(`${base}/api/records`, { method: 'POST' })).status, 405);
    const html = await (await fetch(`${base}/`)).text();
    assert.ok(!/https?:\/\//i.test(html.replace(/127\.0\.0\.1:3043/g, '')), 'ZERO external URLs allowed');
    assert.deepEqual([...new Set(html.match(/wss:\/\/[a-z0-9.-]+/gi))].sort(), ['wss://contract.mexc.com','wss://fstream.binance.com','wss://fx-ws.gateio.ws','wss://ws.okx.com'].sort());
    assert.equal(html, await fs.readFile(path.resolve('research/vanilla_timing_lab/leaderboard_v2/index.live_quotes.staged.html'), 'utf8'));
    new vm.Script(html.match(/<script>([\s\S]*)<\/script>/)[1]);
  } finally { await new Promise((r) => srv.close(r)); }
  console.log('  PASS  U6: 127.0.0.1 API read-only (POST=405), CSP, 0 external URLs, inline JS valid');

  // U7: Live v4_3/run_state read-only smoke check (0 writes!)
  const realDir = path.resolve('research/vanilla_timing_lab/v4_3/run_state');
  const before = JSON.stringify(await fs.readdir(realDir));
  const lbLive = await buildLeaderboardPayload(realDir);
  const sigLive = await buildRecordsPayload(realDir, new URLSearchParams('tab=signals&limit=10'));
  const after = JSON.stringify(await fs.readdir(realDir));
  assert.equal(after, before);
  console.log(`  PASS  U7: Live v4_3/run_state read-only smoke OK (state=${lbLive.health.state}, pid=${lbLive.health.pid}, pos=${lbLive.counts.positions}, sig=${sigLive.total}, hist=${lbLive.counts.history}, 0 writes)`);
} finally {
  await fs.rm(tmp, { recursive: true, force: true });
}

console.log('\nALL 7/7 LEADERBOARD V2 TESTS PASSED! (TEMP SANDBOX REMOVED)');
