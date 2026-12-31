/**
 * server.mjs — Lightweight Read-Only Local Leaderboard (127.0.0.1:3043)
 *
 * Strictly isolated under research/vanilla_timing_lab/leaderboard/:
 *   - Bound EXCLUSIVELY to 127.0.0.1 (default port 3043).
 *   - READ-ONLY: zero writes to any run state, zero exchange/external calls,
 *     zero auth exposure, zero npm dependencies.
 *   - Reads v4_3/run_state/{APPROVED_LAUNCH_LOCK.json, coordinator_checkpoint.json,
 *     coordinator.jsonl, coordinator.pid, observer_state/summary.json,
 *     observer_state/checkpoint.json}.
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_RUN_STATE = path.resolve(__dirname, '../v4_3/run_state');
const HTML_PATH = path.join(__dirname, 'index.html');
const HOST = '127.0.0.1';
const DEFAULT_PORT = 3043;
const STALE_MS = 3 * 60_000;     // >3m since last cycle -> STALE
const OFFLINE_MS = 10 * 60_000;  // >10m since last cycle -> OFFLINE
const HOUR = 3_600_000;

const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const med = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function fmtAst(ms) {
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Puerto_Rico', // fixed UTC-4 (AST)
    month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(new Date(ms)) + ' AST';
}

async function readJsonSafe(fp) {
  if (!existsSync(fp)) return { ok: false, missing: true, data: null };
  try {
    return { ok: true, missing: false, data: JSON.parse(await fs.readFile(fp, 'utf8')) };
  } catch (e) {
    return { ok: false, missing: false, error: e?.message || 'PARSE_ERR', data: null };
  }
}

async function readLastJsonlLine(fp) {
  if (!existsSync(fp)) return { ok: false, missing: true, data: null };
  try {
    const raw = await fs.readFile(fp, 'utf8');
    const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      try { return { ok: true, missing: false, data: JSON.parse(lines[i]) }; } catch { /* skip partial tail */ }
    }
    return { ok: false, missing: false, error: 'NO_VALID_JSONL', data: null };
  } catch (e) {
    return { ok: false, missing: false, error: e?.message || 'READ_ERR', data: null };
  }
}

function checkPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/**
 * Bijective 1-to-1 episode matching strictly on same (venue, symbol)
 * inside [ctrl.sigTs - 4h, ctrl.sigTs + 15s].
 */
function matchVsControl(chalEps = [], ctrlEps = []) {
  if (!Array.isArray(chalEps) || !Array.isArray(ctrlEps)) return null;
  const cands = [];
  for (let i = 0; i < chalEps.length; i++) {
    for (let j = 0; j < ctrlEps.length; j++) {
      const c = chalEps[i], b = ctrlEps[j];
      if (!c || !b || c.venue !== b.venue || c.sym !== b.sym) continue;
      const dt = c.sigTs - b.sigTs; // negative => challenger earlier
      if (dt >= -4 * HOUR && dt <= 15_000) cands.push({ i, j, dt, absDt: Math.abs(dt) });
    }
  }
  cands.sort((a, b) => a.absDt - b.absDt || a.dt - b.dt || a.i - b.i || a.j - b.j);
  const usedC = new Set(), usedB = new Set(), leadsMin = [];
  for (const x of cands) {
    if (usedC.has(x.i) || usedB.has(x.j)) continue;
    usedC.add(x.i); usedB.add(x.j);
    leadsMin.push(-x.dt / 60_000); // positive = earlier than Vanilla
  }
  return {
    matched: leadsMin.length,
    ctrlOnly: ctrlEps.length - leadsMin.length,
    chalOnly: chalEps.length - leadsMin.length,
    medianLeadMin: r2(med(leadsMin)),
  };
}

function buildAccountCard({ id, label, subtitle, armSummary, execTrades, sigEpisodes, ctrlEpisodes, baseEq, minTrades, dataAvailable }) {
  if (!dataAvailable || !armSummary) {
    return {
      id, label, subtitle, dataAvailable: false,
      baseEquityUsd: baseEq, equityUsd: null, pnlPriceOnlyUsd: null, pnlPriceOnlyPct: null,
      pnlVerifiedUsd: null, pnlVerifiedPct: null, hasUnverifiedPnl: null,
      tradesClosedStrict: null, tradesVerifiedFunding: null, tradesOpen: null,
      tradesCensored: null, depthMidBarDiagCount: null, signalsCount: null,
      pendingFundingCount: null, winRatePct: null, profitFactor: null,
      maxDdClosePct: null, maxDdWorstPct: null, riskKillTriggered: null,
      matching: null, minTradesForVerdict: minTrades, verdict: 'DATA_MISSING',
    };
  }

  const cov = armSummary.coverage || {};
  const pf = armSummary.portfolio || {};
  const primary = armSummary.primaryStrictFullBarCohort || {};
  const midDiag = armSummary.depthMidBarDiagnostics || {};

  const strictClosed = Number.isFinite(primary.n) ? primary.n : null;
  const verFundingCount = Number.isFinite(primary.verifiedFundingClosed) ? primary.verifiedFundingClosed : null;
  const hasTradesArr = Array.isArray(execTrades);
  const strictTrades = hasTradesArr ? execTrades.filter((t) => !t.censored && t.strictFullBarVerified) : null;
  const verTrades = hasTradesArr ? execTrades.filter((t) => !t.censored && t.strictFullBarVerified && t.fundingVerified && Number.isFinite(t.netVerified040Usd)) : null;

  // Price-only P&L (strict full-bar closed trades, ex unverified funding) vs Verified P&L (incl. verified funding)
  const priceOnlyUsd = strictTrades
    ? strictTrades.reduce((s, t) => s + (Number(t.netPriceOnly040Usd) || 0), 0)
    : (Number.isFinite(pf.realizedUsd) ? pf.realizedUsd : null);
  const verifiedUsd = verTrades
    ? verTrades.reduce((s, t) => s + Number(t.netVerified040Usd), 0)
    : null;
  const unverifiedClosedCount = (strictClosed !== null && verFundingCount !== null)
    ? Math.max(0, strictClosed - verFundingCount)
    : null;

  // Win rate & PF strictly on closed trades (N/A when 0 closed or 0 gross losses)
  let winRatePct = null, profitFactor = null, pfBasis = null;
  if (strictTrades && strictTrades.length > 0) {
    const wins = strictTrades.filter((t) => (Number(t.netPriceOnly040Usd) || 0) > 0);
    winRatePct = r2((wins.length / strictTrades.length) * 100);
    const grossW = wins.reduce((s, t) => s + Number(t.netPriceOnly040Usd), 0);
    const grossL = Math.abs(strictTrades.filter((t) => (Number(t.netPriceOnly040Usd) || 0) <= 0).reduce((s, t) => s + Number(t.netPriceOnly040Usd), 0));
    profitFactor = grossL > 0 ? r2(grossW / grossL) : null;
    pfBasis = unverifiedClosedCount === 0 ? 'verified' : 'price-only';
  }

  // Equity = baseEq + observed realized P&L (verified if every strict closed trade has verified funding, else price-only labelled)
  const allClosedVerified = strictClosed !== null && strictClosed > 0 && unverifiedClosedCount === 0;
  const activePnlUsd = allClosedVerified && verifiedUsd !== null ? verifiedUsd : priceOnlyUsd;
  const equityUsd = activePnlUsd !== null ? r2(baseEq + activePnlUsd) : null;
  const matching = ctrlEpisodes ? matchVsControl(sigEpisodes, ctrlEpisodes) : null;

  const verdict = strictClosed === null
    ? 'DATA_MISSING'
    : (strictClosed < minTrades ? `No verdict yet (${strictClosed}/${minTrades})` : 'Sample reached — review');

  return {
    id, label, subtitle, dataAvailable: true,
    baseEquityUsd: baseEq,
    equityUsd,
    equityBasis: strictClosed === 0 ? 'initial' : (allClosedVerified ? 'verified' : 'price-only'),
    pnlPriceOnlyUsd: r2(priceOnlyUsd),
    pnlPriceOnlyPct: priceOnlyUsd !== null ? r3((priceOnlyUsd / baseEq) * 100) : null,
    pnlVerifiedUsd: verFundingCount === 0 ? null : r2(verifiedUsd),
    pnlVerifiedPct: verFundingCount === 0 || verifiedUsd === null ? null : r3((verifiedUsd / baseEq) * 100),
    unverifiedClosedCount,
    tradesClosedStrict: strictClosed,
    tradesVerifiedFunding: verFundingCount,
    tradesOpen: Number.isFinite(cov.openNow) ? cov.openNow : null,
    tradesCensored: Number.isFinite(cov.censored) ? cov.censored : null,
    pendingFundingCount: Number.isFinite(cov.pendingFundingClosed) ? cov.pendingFundingClosed : null,
    depthMidBarDiagCount: Number.isFinite(midDiag.n) ? midDiag.n : null,
    signalsCount: Number.isFinite(cov.signalEpisodes) ? cov.signalEpisodes : null,
    winRatePct,
    profitFactor,
    pfBasis,
    maxDdClosePct: Number.isFinite(pf.maxMtmDdClosePct) ? r2(pf.maxMtmDdClosePct) : null,
    maxDdWorstPct: Number.isFinite(pf.maxMtmDdWorstIntrabarPct) ? r2(pf.maxMtmDdWorstIntrabarPct) : null,
    riskKillTriggered: typeof pf.riskKillTriggered === 'boolean' ? pf.riskKillTriggered : null,
    matching,
    minTradesForVerdict: minTrades,
    verdict,
  };
}

export async function buildLeaderboardPayload(runStateDir = DEFAULT_RUN_STATE, nowMs = Date.now()) {
  const obsDir = path.join(runStateDir, 'observer_state');
  const [lockR, coordCkR, coordLogR, sumR, ckptR] = await Promise.all([
    readJsonSafe(path.join(runStateDir, 'APPROVED_LAUNCH_LOCK.json')),
    readJsonSafe(path.join(runStateDir, 'coordinator_checkpoint.json')),
    readLastJsonlLine(path.join(runStateDir, 'coordinator.jsonl')),
    readJsonSafe(path.join(obsDir, 'summary.json')),
    readJsonSafe(path.join(obsDir, 'checkpoint.json')),
  ]);

  let pid = null, pidAlive = false;
  const pidFp = path.join(runStateDir, 'coordinator.pid');
  if (existsSync(pidFp)) {
    try { pid = Number((await fs.readFile(pidFp, 'utf8')).trim()); pidAlive = checkPidAlive(pid); } catch { /* ignore */ }
  }

  const baseEq = Number(lockR.data?.riskAndCostAssumptions?.baseEquityUsd || 1000);
  const minTrades = Number(lockR.data?.riskAndCostAssumptions?.minClosedCleanPerArm || 100);
  const lastHbMs = Number(coordCkR.data?.lastCycleOkAtMs || coordLogR.data?.ts || NaN);
  const hbAgeMs = Number.isFinite(lastHbMs) ? Math.max(0, nowMs - lastHbMs) : null;

  let healthState = 'LIVE';
  const warnings = [];
  if (!sumR.ok) {
    healthState = 'MISSING_DATA';
    warnings.push(sumR.missing ? 'Observer summary.json not found yet — waiting for first cycle.' : `Observer summary.json unreadable: ${sumR.error}`);
  }
  if (!ckptR.ok && sumR.ok) {
    warnings.push(ckptR.missing ? 'Observer checkpoint.json missing — win rate, PF, and episode lead times show N/A.' : `Observer checkpoint.json unreadable: ${ckptR.error}`);
  }
  if (!Number.isFinite(lastHbMs)) {
    healthState = 'OFFLINE';
    warnings.push('No coordinator heartbeat found.');
  } else if (hbAgeMs > OFFLINE_MS) {
    healthState = 'OFFLINE';
    warnings.push(`Coordinator heartbeat is ${Math.round(hbAgeMs / 60_000)}m old (>10m). Process may be stopped.`);
  } else if (hbAgeMs > STALE_MS) {
    if (healthState === 'LIVE') healthState = 'STALE';
    warnings.push(`Data is stale: last completed cycle was ${Math.round(hbAgeMs / 60_000)}m ago (>3m).`);
  }
  if (pid !== null && !pidAlive) {
    healthState = 'OFFLINE';
    warnings.push(`Coordinator PID ${pid} is not running.`);
  }
  if (coordCkR.data?.stopReason) {
    healthState = 'OFFLINE';
    warnings.push(`Coordinator self-stopped: ${coordCkR.data.stopReason}.`);
  }

  const s = sumR.data;
  const ck = ckptR.data;
  const lc = s?.longComparison || {};
  const sc = s?.shortsDiagnostic || {};
  const tradesByArm = ck?.execTrades || {};
  const sigByArm = ck?.sigEpisodes || {};
  const dataAvail = sumR.ok;
  const ckAvail = ckptR.ok;

  const longCards = [
    buildAccountCard({
      id: 'CTRL_LIVE_VANILLA_SL', label: 'Vanilla control', subtitle: 'Recorded live STRONG_LONG',
      armSummary: lc.CTRL_LIVE_VANILLA_SL, execTrades: ckAvail ? tradesByArm.CTRL_LIVE_VANILLA_SL : null,
      sigEpisodes: ckAvail ? sigByArm.CTRL_LIVE_VANILLA_SL : null, ctrlEpisodes: null,
      baseEq, minTrades, dataAvailable: dataAvail,
    }),
    buildAccountCard({
      id: 'C1_SL_SCORE72_EARLY', label: 'C1 Early Score', subtitle: 'Frozen score >= 72 gate',
      armSummary: lc.C1_SL_SCORE72_EARLY, execTrades: ckAvail ? tradesByArm.C1_SL_SCORE72_EARLY : null,
      sigEpisodes: ckAvail ? sigByArm.C1_SL_SCORE72_EARLY : null, ctrlEpisodes: ckAvail ? sigByArm.CTRL_LIVE_VANILLA_SL : null,
      baseEq, minTrades, dataAvailable: dataAvail,
    }),
    buildAccountCard({
      id: 'C2_HOLD_PRE_BOS_68', label: 'C2 Pre-breakout', subtitle: 'Frozen hold-trail score >= 68',
      armSummary: lc.C2_HOLD_PRE_BOS_68, execTrades: ckAvail ? tradesByArm.C2_HOLD_PRE_BOS_68 : null,
      sigEpisodes: ckAvail ? sigByArm.C2_HOLD_PRE_BOS_68 : null, ctrlEpisodes: ckAvail ? sigByArm.CTRL_LIVE_VANILLA_SL : null,
      baseEq, minTrades, dataAvailable: dataAvail,
    }),
  ];

  const shortCards = [
    buildAccountCard({
      id: 'CTRL_LIVE_VANILLA_SS', label: 'Vanilla short', subtitle: 'Recorded live STRONG_SHORT',
      armSummary: sc.CTRL_LIVE_VANILLA_SS, execTrades: ckAvail ? tradesByArm.CTRL_LIVE_VANILLA_SS : null,
      sigEpisodes: ckAvail ? sigByArm.CTRL_LIVE_VANILLA_SS : null, ctrlEpisodes: null,
      baseEq, minTrades, dataAvailable: dataAvail,
    }),
    buildAccountCard({
      id: 'S1_SS_SCORE72_EARLY', label: 'S1 Short Score 72', subtitle: 'Frozen short diagnostic',
      armSummary: sc.S1_SS_SCORE72_EARLY, execTrades: ckAvail ? tradesByArm.S1_SS_SCORE72_EARLY : null,
      sigEpisodes: ckAvail ? sigByArm.S1_SS_SCORE72_EARLY : null, ctrlEpisodes: ckAvail ? sigByArm.CTRL_LIVE_VANILLA_SS : null,
      baseEq, minTrades, dataAvailable: dataAvail,
    }),
  ];

  const unmappedEntries = Object.entries(s?.unmappedVenueTelemetrySeen || {});
  const totalUnmapped = unmappedEntries.reduce((acc, [, v]) => acc + Number(v || 0), 0);

  return {
    generatedAtMs: nowMs,
    generatedAtAst: fmtAst(nowMs),
    readOnly: true,
    health: {
      state: healthState,
      pid: Number.isInteger(pid) && pid > 0 ? pid : null,
      pidAlive,
      lastCycleOkAtMs: Number.isFinite(lastHbMs) ? lastHbMs : null,
      lastCycleOkAst: fmtAst(lastHbMs),
      heartbeatAgeSec: hbAgeMs !== null ? Math.round(hbAgeMs / 1000) : null,
      consecutiveErrors: Number.isFinite(coordCkR.data?.consecutiveErrors) ? coordCkR.data.consecutiveErrors : null,
      lastFollowupStatus: coordCkR.data?.lastFollowupStatus || null,
      lastTotalReqs: Number.isFinite(coordCkR.data?.totalReqs) ? coordCkR.data.totalReqs : null,
      rollingUsed60s: Number.isFinite(coordLogR.data?.rollingUsed60s) ? coordLogR.data.rollingUsed60s : null,
      rssMiB: Number.isFinite(coordLogR.data?.rssMiB) ? coordLogR.data.rssMiB : null,
      warnings,
    },
    trial: {
      version: s?.version || lockR.data?.version || null,
      startUtc: s?.prospectiveStartUtc || lockR.data?.prospectiveStartUtc || null,
      startAst: fmtAst(Date.parse(s?.prospectiveStartUtc || lockR.data?.prospectiveStartUtc || '')),
      baseEquityUsd: baseEq,
      minTradesForVerdict: minTrades,
      cyclesProcessed: Number.isFinite(s?.cyclesProcessed) ? s.cyclesProcessed : null,
      cyclesBeforeStartSkipped: Number.isFinite(s?.cyclesBeforeStartSkipped) ? s.cyclesBeforeStartSkipped : null,
      lateEventsDetected: Number.isFinite(s?.lateEventsDetected) ? s.lateEventsDetected : null,
      truncatedTailsSeen: Number.isFinite(s?.truncatedTailsSeen) ? s.truncatedTailsSeen : null,
      unmappedVenueCounts: s?.unmappedVenueTelemetrySeen || null,
      totalUnmappedVenueRows: sumR.ok ? totalUnmapped : null,
      note: 'Read-only paper trial view. No verdict until 100 strict full-bar verified closed trades per account.',
    },
    longAccounts: longCards,
    shortAccounts: shortCards,
  };
}

export function createLeaderboardServer({ runStateDir = DEFAULT_RUN_STATE, htmlPath = HTML_PATH } = {}) {
  const secHeaders = {
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none';",
  };
  return http.createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...secHeaders, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'READ_ONLY_GET_ONLY' }));
      return;
    }
    const urlPath = (req.url || '/').split('?')[0];
    try {
      if (urlPath === '/api/health') {
        res.writeHead(200, { ...secHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: true, mode: 'read-only', bound: HOST }));
        return;
      }
      if (urlPath === '/api/leaderboard') {
        const payload = await buildLeaderboardPayload(runStateDir);
        res.writeHead(200, { ...secHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify(payload));
        return;
      }
      if (urlPath === '/' || urlPath === '/index.html') {
        const html = await fs.readFile(htmlPath, 'utf8');
        res.writeHead(200, { ...secHeaders, 'Content-Type': 'text/html; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : html);
        return;
      }
      res.writeHead(404, { ...secHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (e) {
      res.writeHead(500, { ...secHeaders, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: e?.message || 'INTERNAL_ERR' }));
    }
  });
}

// Explicit CLI entry point (NOT launched by build step!)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
  const port = Number(get('--port', process.env.LB_PORT || DEFAULT_PORT));
  const runStateDir = path.resolve(get('--run-state', DEFAULT_RUN_STATE));
  const server = createLeaderboardServer({ runStateDir });
  server.listen(port, HOST, () => {
    console.log(`Read-only paper trial leaderboard listening on http://${HOST}:${port} (reading ${runStateDir})`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
