/**
 * server.mjs — Read-Only Local Leaderboard v2 (Staged Copy, 127.0.0.1:3043)
 *
 * Strictly isolated under research/vanilla_timing_lab/leaderboard_v2/:
 *   - Original `research/vanilla_timing_lab/leaderboard/` preserved untouched for rollback.
 *   - Bound EXCLUSIVELY to 127.0.0.1 (default port 3043).
 *   - READ-ONLY: zero writes anywhere, zero exchange/external calls, zero npm deps.
 *   - Adds paginated `/api/records` (`positions`, `signals`, `history`) across all 5 arms
 *     sourced directly from observer_state/{checkpoint.json, events.jsonl (bounded tail)}.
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
const STALE_MS = 3 * 60_000;
const OFFLINE_MS = 10 * 60_000;
const MAX_EVENTS_TAIL_BYTES = 2 * 1024 * 1024; // bounded 2 MiB tail read!
const HOUR = 3_600_000;

export const ALL_ARMS = [
  'CTRL_LIVE_VANILLA_SL',
  'C1_SL_SCORE72_EARLY',
  'C2_HOLD_PRE_BOS_68',
  'CTRL_LIVE_VANILLA_SS',
  'S1_SS_SCORE72_EARLY',
];
export const ARM_LABELS = {
  CTRL_LIVE_VANILLA_SL: 'Vanilla Long',
  C1_SL_SCORE72_EARLY: 'C1 Early Score',
  C2_HOLD_PRE_BOS_68: 'C2 Pre-breakout',
  CTRL_LIVE_VANILLA_SS: 'Vanilla Short',
  S1_SS_SCORE72_EARLY: 'S1 Short 72',
};

const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const numOrNull = (v) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2; };

function fmtAst(ms) {
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Puerto_Rico',
    month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(new Date(ms)) + ' AST';
}

async function readJsonSafe(fp) {
  if (!existsSync(fp)) return { ok: false, missing: true, data: null };
  try { return { ok: true, missing: false, data: JSON.parse(await fs.readFile(fp, 'utf8')) }; }
  catch (e) { return { ok: false, missing: false, error: e?.message || 'PARSE_ERR', data: null }; }
}

async function readJsonlTailSafe(fp, maxBytes = MAX_EVENTS_TAIL_BYTES) {
  if (!existsSync(fp)) return { ok: false, missing: true, truncated: false, rows: [] };
  try {
    const st = await fs.stat(fp);
    const start = Math.max(0, st.size - maxBytes);
    const truncated = start > 0;
    const fh = await fs.open(fp, 'r');
    let buf;
    try {
      buf = Buffer.allocUnsafe(st.size - start);
      const { bytesRead } = await fh.read(buf, 0, buf.length, start);
      buf = buf.subarray(0, bytesRead);
    } finally { await fh.close(); }
    const text = buf.toString('utf8');
    const lines = text.split('\n');
    // If truncated at arbitrary byte boundary, discard the partial first line
    if (truncated && lines.length) lines.shift();
    const rows = [];
    for (const l of lines) {
      const t = l.trim(); if (!t) continue;
      try { rows.push(JSON.parse(t)); } catch { /* skip partial tail line */ }
    }
    return { ok: true, missing: false, truncated, rows };
  } catch (e) {
    return { ok: false, missing: false, truncated: false, error: e?.message || 'READ_ERR', rows: [] };
  }
}

function checkPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function matchVsControl(chalEps = [], ctrlEps = []) {
  if (!Array.isArray(chalEps) || !Array.isArray(ctrlEps)) return null;
  const cands = [];
  for (let i = 0; i < chalEps.length; i++) {
    for (let j = 0; j < ctrlEps.length; j++) {
      const c = chalEps[i], b = ctrlEps[j];
      if (!c || !b || c.venue !== b.venue || c.sym !== b.sym) continue;
      const dt = c.sigTs - b.sigTs;
      if (dt >= -4 * HOUR && dt <= 15_000) cands.push({ i, j, dt, absDt: Math.abs(dt) });
    }
  }
  cands.sort((a, b) => a.absDt - b.absDt || a.dt - b.dt || a.i - b.i || a.j - b.j);
  const uC = new Set(), uB = new Set(), leads = [];
  for (const x of cands) {
    if (uC.has(x.i) || uB.has(x.j)) continue;
    uC.add(x.i); uB.add(x.j);
    leads.push(-x.dt / 60_000);
  }
  return { matched: leads.length, ctrlOnly: ctrlEps.length - leads.length, chalOnly: chalEps.length - leads.length, medianLeadMin: r2(med(leads)) };
}

function buildAccountCard({ id, label, subtitle, armSummary, execTrades, sigEpisodes, ctrlEpisodes, baseEq, minTrades, dataAvailable }) {
  if (!dataAvailable || !armSummary) {
    return {
      id, label, subtitle, dataAvailable: false, baseEquityUsd: baseEq,
      equityUsd: null, equityBasis: 'missing', pnlPriceOnlyUsd: null, pnlPriceOnlyPct: null,
      pnlVerifiedUsd: null, pnlVerifiedPct: null, unverifiedClosedCount: null,
      tradesClosedStrict: null, tradesVerifiedFunding: null, tradesOpen: null,
      tradesCensored: null, pendingFundingCount: null, depthMidBarDiagCount: null,
      signalsCount: null, winRatePct: null, profitFactor: null, pfBasis: null,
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
  const hasTrades = Array.isArray(execTrades);
  const strictTrades = hasTrades ? execTrades.filter((t) => !t.censored && t.strictFullBarVerified) : null;
  const verTrades = hasTrades ? execTrades.filter((t) => !t.censored && t.strictFullBarVerified && t.fundingVerified && Number.isFinite(t.netVerified040Usd)) : null;

  const priceOnlyUsd = strictTrades
    ? strictTrades.reduce((s, t) => s + (Number(t.netPriceOnly040Usd) || 0), 0)
    : (Number.isFinite(pf.realizedUsd) ? pf.realizedUsd : null);
  const verifiedUsd = verTrades ? verTrades.reduce((s, t) => s + Number(t.netVerified040Usd), 0) : null;
  const unverifiedClosedCount = (strictClosed !== null && verFundingCount !== null) ? Math.max(0, strictClosed - verFundingCount) : null;

  let winRatePct = null, profitFactor = null, pfBasis = null;
  if (strictTrades && strictTrades.length > 0) {
    const wins = strictTrades.filter((t) => (Number(t.netPriceOnly040Usd) || 0) > 0);
    winRatePct = r2((wins.length / strictTrades.length) * 100);
    const grossW = wins.reduce((s, t) => s + Number(t.netPriceOnly040Usd), 0);
    const grossL = Math.abs(strictTrades.filter((t) => (Number(t.netPriceOnly040Usd) || 0) <= 0).reduce((s, t) => s + Number(t.netPriceOnly040Usd), 0));
    profitFactor = grossL > 0 ? r2(grossW / grossL) : null;
    pfBasis = unverifiedClosedCount === 0 ? 'verified' : 'price-only';
  }

  const allVerified = strictClosed !== null && strictClosed > 0 && unverifiedClosedCount === 0;
  const activePnl = allVerified && verifiedUsd !== null ? verifiedUsd : priceOnlyUsd;
  return {
    id, label, subtitle, dataAvailable: true, baseEquityUsd: baseEq,
    equityUsd: activePnl !== null ? r2(baseEq + activePnl) : null,
    equityBasis: strictClosed === 0 ? 'initial' : (allVerified ? 'verified' : 'price-only'),
    pnlPriceOnlyUsd: r2(priceOnlyUsd), pnlPriceOnlyPct: priceOnlyUsd !== null ? r3((priceOnlyUsd / baseEq) * 100) : null,
    pnlVerifiedUsd: verFundingCount === 0 ? null : r2(verifiedUsd),
    pnlVerifiedPct: verFundingCount === 0 || verifiedUsd === null ? null : r3((verifiedUsd / baseEq) * 100),
    unverifiedClosedCount, tradesClosedStrict: strictClosed, tradesVerifiedFunding: verFundingCount,
    tradesOpen: Number.isFinite(cov.openNow) ? cov.openNow : null,
    tradesCensored: Number.isFinite(cov.censored) ? cov.censored : null,
    pendingFundingCount: Number.isFinite(cov.pendingFundingClosed) ? cov.pendingFundingClosed : null,
    depthMidBarDiagCount: Number.isFinite(midDiag.n) ? midDiag.n : null,
    signalsCount: Number.isFinite(cov.signalEpisodes) ? cov.signalEpisodes : null,
    winRatePct, profitFactor, pfBasis,
    maxDdClosePct: Number.isFinite(pf.maxMtmDdClosePct) ? r2(pf.maxMtmDdClosePct) : null,
    maxDdWorstPct: Number.isFinite(pf.maxMtmDdWorstIntrabarPct) ? r2(pf.maxMtmDdWorstIntrabarPct) : null,
    riskKillTriggered: typeof pf.riskKillTriggered === 'boolean' ? pf.riskKillTriggered : null,
    matching: ctrlEpisodes ? matchVsControl(sigEpisodes, ctrlEpisodes) : null,
    minTradesForVerdict: minTrades,
    verdict: strictClosed === null ? 'DATA_MISSING' : (strictClosed < minTrades ? `No verdict yet (${strictClosed}/${minTrades})` : 'Sample reached — review'),
  };
}

/**
 * Extracts normalized, strictly honest rows for all 3 tabs from checkpoint + bounded events tail.
 */
function extractTabRows(ck, eventsRows = []) {
  const positions = [];
  const signals = [];
  const history = [];
  if (!ck) return { positions, signals, history };

  // Index latest event outcomes by arm|venue|sym|sigTs for enriching signal status & reconciled funding
  const evtStatusByKey = new Map();
  const reconciledByKey = new Map();
  for (const e of eventsRows) {
    if (!e || !e.arm) continue;
    const key = `${e.arm}|${e.venue}|${e.sym}|${e.sigTs}`;
    if (e.kind === 'FUNDING_RECONCILED' && e.verified) {
      reconciledByKey.set(key, e);
    } else if (e.kind === 'NO_FILL_TIMEOUT' || e.kind === 'NO_FILL_DEPTH' || e.kind === 'EXEC_FILL' || e.kind === 'EXEC_CLOSE') {
      evtStatusByKey.set(key, e);
    }
  }

  // 1) Open Positions (open P&L ONLY when verifiedBarsSeen > 0 && finite(lastVerifiedClose)!)
  const openSet = new Set();
  for (const arm of ALL_ARMS) {
    const mp = ck.openBySym?.[arm] || {};
    for (const pos of Object.values(mp)) {
      if (!pos) continue;
      openSet.add(`${arm}|${pos.venue}|${pos.sym}|${pos.sigTs}`);
      const isL = pos.dir > 0;
      const markSupported = Number(pos.verifiedBarsSeen || 0) > 0 && Number.isFinite(Number(pos.lastVerifiedClose));
      let openPnlUsd = null, openPnlPct = null;
      if (markSupported && Number.isFinite(pos.qty) && Number.isFinite(pos.entryFillPx) && Number.isFinite(pos.notionalUsd) && pos.notionalUsd > 0) {
        const markPx = Number(pos.lastVerifiedClose);
        const remFrac = pos.tp1Filled ? 0.5 : 1.0;
        const locked = pos.tp1Filled ? 0.5 * pos.qty * (isL ? pos.tp1 - pos.entryFillPx : pos.entryFillPx - pos.tp1) : 0;
        openPnlUsd = r2(locked + remFrac * pos.qty * (isL ? markPx - pos.entryFillPx : pos.entryFillPx - markPx));
        openPnlPct = r3((openPnlUsd / pos.notionalUsd) * 100);
      }
      positions.push({
        arm, armLabel: ARM_LABELS[arm] || arm,
        sym: pos.sym, venue: pos.venue, side: isL ? 'LONG' : 'SHORT',
        decisionId: pos.sigDecisionId || null,
        sigTs: pos.sigTs, sigAst: fmtAst(pos.sigTs),
        entryTs: pos.entryTs, entryAst: fmtAst(pos.entryTs),
        entryMethod: pos.entryMethod || null,
        depthFallbackReason: pos.depthFallbackReason || null,
        entryMidBarRemainder: pos.entryMidBarRemainder || null,
        entryPx: numOrNull(pos.entryFillPx),
        notionalUsd: r2(numOrNull(pos.notionalUsd)),
        qty: numOrNull(pos.qty),
        verifiedMarkPx: markSupported ? numOrNull(pos.lastVerifiedClose) : null,
        verifiedMarkTs: markSupported ? numOrNull(pos.lastVerifiedCloseTs) : null,
        verifiedMarkAst: markSupported ? fmtAst(Number(pos.lastVerifiedCloseTs)) : null,
        verifiedBarsSeen: Number(pos.verifiedBarsSeen || 0),
        openPnlSupported: markSupported,
        openPnlUsd, openPnlPct,
        stopLoss: numOrNull(pos.sl), initialSl: numOrNull(pos.initialSl),
        tp1: numOrNull(pos.tp1), tp2: numOrNull(pos.tp2),
        tp1Filled: Boolean(pos.tp1Filled),
        sortTs: Number(pos.entryTs || pos.sigTs || 0),
      });
    }
  }

  // 2) Pending Fills + Signal Episodes
  const pendSet = new Set();
  for (const arm of ALL_ARMS) {
    const mp = ck.pendingFill?.[arm] || {};
    for (const p of Object.values(mp)) {
      if (!p) continue;
      const key = `${arm}|${p.venue}|${p.sym}|${p.sigTs}`;
      pendSet.add(key);
      signals.push({
        arm, armLabel: ARM_LABELS[arm] || arm,
        rowType: 'PENDING_FILL', status: 'Pending fill',
        sym: p.sym, venue: p.venue, side: p.dir > 0 ? 'LONG' : 'SHORT',
        decisionId: p.sigDecisionId || null,
        sigTs: p.sigTs, sigAst: fmtAst(p.sigTs),
        firstFullOpenTs: numOrNull(p.precommittedFirstFullOpenTs),
        firstFullOpenAst: fmtAst(Number(p.precommittedFirstFullOpenTs)),
        refLastPx: numOrNull(p.sigRefLastPx),
        stopLoss: numOrNull(p.plan?.stopLoss),
        tp1: numOrNull(p.plan?.tp1), tp2: numOrNull(p.plan?.tp2),
        note: p.depthFallbackReason || 'Awaiting next precommitted 1m open',
        sortTs: Number(p.sigTs || 0),
      });
    }
    for (const ep of ck.sigEpisodes?.[arm] || []) {
      if (!ep) continue;
      const key = `${arm}|${ep.venue}|${ep.sym}|${ep.sigTs}`;
      if (pendSet.has(key)) continue; // already shown as active pending fill
      let status = 'Signal observed';
      let note = 'Observed episode';
      if (openSet.has(key)) { status = 'Filled (open)'; note = 'Active position in Positions tab'; }
      else if (evtStatusByKey.has(key)) {
        const ev = evtStatusByKey.get(key);
        if (ev.kind === 'EXEC_CLOSE') { status = ev.censored ? 'Censored' : 'Closed'; note = ev.reason || ''; }
        else if (ev.kind === 'EXEC_FILL') { status = 'Filled'; note = ev.entryMethod || ''; }
        else if (ev.kind === 'NO_FILL_TIMEOUT') { status = 'No fill (timeout)'; note = 'No eligible fill bar within 180s'; }
        else if (ev.kind === 'NO_FILL_DEPTH') { status = 'No fill (depth)'; note = ev.reason || 'Insufficient book depth'; }
      }
      signals.push({
        arm, armLabel: ARM_LABELS[arm] || arm,
        rowType: 'SIGNAL', status,
        sym: ep.sym, venue: ep.venue, side: ep.dir > 0 ? 'LONG' : 'SHORT',
        decisionId: ep.decisionId || null,
        sigTs: ep.sigTs, sigAst: fmtAst(ep.sigTs),
        firstFullOpenTs: null, firstFullOpenAst: null,
        refLastPx: numOrNull(ep.sigRefLastPx),
        stopLoss: null, tp1: null, tp2: null, note,
        sortTs: Number(ep.sigTs || 0),
      });
    }
  }

  // 3) Trade History (ALL closed + censored rows; ZERO invented P&L on censored!)
  for (const arm of ALL_ARMS) {
    for (const t of ck.execTrades?.[arm] || []) {
      if (!t) continue;
      const key = `${arm}|${t.venue}|${t.sym}|${t.sigTs}`;
      const recEv = reconciledByKey.get(key);
      const censored = Boolean(t.censored);
      const fundingVerified = !censored && Boolean(t.fundingVerified || recEv);
      const fundingStatus = recEv ? recEv.status : (t.fundingStatus || 'UNVERIFIED');
      const fundingCashUsd = recEv ? numOrNull(recEv.verifiedCashUsd) : numOrNull(t.fundingVerifiedCashUsd);
      const netPriceOnlyUsd = censored ? null : numOrNull(t.netPriceOnly040Usd);
      const netPriceOnlyPct = censored ? null : numOrNull(t.netPriceOnly040Pct);
      const netVerifiedUsd = censored ? null : (fundingVerified && numOrNull(t.netVerified040Usd) !== null
        ? numOrNull(t.netVerified040Usd)
        : (fundingVerified && netPriceOnlyUsd !== null && fundingCashUsd !== null ? r2(netPriceOnlyUsd + fundingCashUsd) : null));
      history.push({
        arm, armLabel: ARM_LABELS[arm] || arm,
        sym: t.sym, venue: t.venue, side: t.dir > 0 ? 'LONG' : 'SHORT',
        decisionId: t.sigDecisionId || null,
        entryTs: numOrNull(t.entryTs), entryAst: fmtAst(Number(t.entryTs)),
        exitTs: numOrNull(t.exitTs), exitAst: fmtAst(Number(t.exitTs)),
        entryMethod: t.entryMethod || null,
        depthFallbackReason: t.depthFallbackReason || null,
        entryMidBarRemainder: t.entryMidBarRemainder || null,
        entryPx: numOrNull(t.entryFillPx),
        exitPx: censored ? null : numOrNull(t.exitPx),
        notionalUsd: r2(numOrNull(t.notionalUsd)),
        qty: numOrNull(t.qty),
        tp1Filled: Boolean(t.tp1Filled),
        stopLoss: numOrNull(t.initialSl), tp1: numOrNull(t.tp1), tp2: numOrNull(t.tp2),
        exitReason: t.reason || null,
        censored,
        strictFullBarVerified: Boolean(t.strictFullBarVerified),
        costBadge: t.entryMethod === 'NEXT_FULL_1M_OPEN_SLIP' ? '0.40% RT + 5bps slip' : '0.40% RT',
        fundingVerified,
        fundingStatus,
        fundingCashUsd: fundingVerified ? fundingCashUsd : null,
        netPriceOnlyUsd, netPriceOnlyPct,
        netVerifiedUsd,
        netVerifiedPct: (netVerifiedUsd !== null && Number(t.notionalUsd) > 0) ? r3((netVerifiedUsd / 1000) * 100) : null,
        sortTs: Number(t.exitTs || t.entryTs || t.sigTs || 0),
      });
    }
  }

  const byNewest = (a, b) => (b.sortTs - a.sortTs) || a.sym.localeCompare(b.sym) || a.arm.localeCompare(b.arm);
  positions.sort(byNewest);
  signals.sort(byNewest);
  history.sort(byNewest);
  return { positions, signals, history };
}

export async function buildLeaderboardPayload(runStateDir = DEFAULT_RUN_STATE, nowMs = Date.now()) {
  const obsDir = path.join(runStateDir, 'observer_state');
  const [lockR, coordCkR, coordLogR, sumR, ckptR, evR] = await Promise.all([
    readJsonSafe(path.join(runStateDir, 'APPROVED_LAUNCH_LOCK.json')),
    readJsonSafe(path.join(runStateDir, 'coordinator_checkpoint.json')),
    readJsonlTailSafe(path.join(runStateDir, 'coordinator.jsonl'), 64 * 1024),
    readJsonSafe(path.join(obsDir, 'summary.json')),
    readJsonSafe(path.join(obsDir, 'checkpoint.json')),
    readJsonlTailSafe(path.join(obsDir, 'events.jsonl'), MAX_EVENTS_TAIL_BYTES),
  ]);
  const lastCoordLog = coordLogR.rows.length ? coordLogR.rows.at(-1) : null;

  let pid = null, pidAlive = false;
  const pidFp = path.join(runStateDir, 'coordinator.pid');
  if (existsSync(pidFp)) {
    try { pid = Number((await fs.readFile(pidFp, 'utf8')).trim()); pidAlive = checkPidAlive(pid); } catch { /* ignore */ }
  }

  const baseEq = Number(lockR.data?.riskAndCostAssumptions?.baseEquityUsd || 1000);
  const minTrades = Number(lockR.data?.riskAndCostAssumptions?.minClosedCleanPerArm || 100);
  const lastHbMs = Number(coordCkR.data?.lastCycleOkAtMs || lastCoordLog?.ts || NaN);
  const hbAgeMs = Number.isFinite(lastHbMs) ? Math.max(0, nowMs - lastHbMs) : null;

  let healthState = 'LIVE';
  const warnings = [];
  if (!sumR.ok) {
    healthState = 'MISSING_DATA';
    warnings.push(sumR.missing ? 'Observer summary.json not found yet — waiting for first cycle.' : `Observer summary.json unreadable: ${sumR.error}`);
  }
  if (!ckptR.ok && sumR.ok) {
    warnings.push(ckptR.missing ? 'Observer checkpoint.json missing — tables, win rate, PF, and lead times show N/A.' : `Observer checkpoint.json unreadable: ${ckptR.error}`);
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

  const s = sumR.data, ck = ckptR.data;
  const lc = s?.longComparison || {}, sc = s?.shortsDiagnostic || {};
  const tr = ck?.execTrades || {}, sg = ck?.sigEpisodes || {};
  const rows = ckptR.ok ? extractTabRows(ck, evR.ok ? evR.rows : []) : { positions: [], signals: [], history: [] };
  const totalUnmapped = Object.entries(s?.unmappedVenueTelemetrySeen || {}).reduce((a, [, v]) => a + Number(v || 0), 0);

  return {
    generatedAtMs: nowMs,
    generatedAtAst: fmtAst(nowMs),
    readOnly: true,
    uiVersion: 'v2',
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
      rollingUsed60s: Number.isFinite(lastCoordLog?.rollingUsed60s) ? lastCoordLog.rollingUsed60s : null,
      rssMiB: Number.isFinite(lastCoordLog?.rssMiB) ? lastCoordLog.rssMiB : null,
      warnings,
    },
    trial: {
      version: s?.version || lockR.data?.version || null,
      startUtc: s?.prospectiveStartUtc || lockR.data?.prospectiveStartUtc || null,
      startAst: fmtAst(Date.parse(s?.prospectiveStartUtc || lockR.data?.prospectiveStartUtc || '')),
      baseEquityUsd: baseEq, minTradesForVerdict: minTrades,
      cyclesProcessed: Number.isFinite(s?.cyclesProcessed) ? s.cyclesProcessed : null,
      cyclesBeforeStartSkipped: Number.isFinite(s?.cyclesBeforeStartSkipped) ? s.cyclesBeforeStartSkipped : null,
      lateEventsDetected: Number.isFinite(s?.lateEventsDetected) ? s.lateEventsDetected : null,
      totalUnmappedVenueRows: sumR.ok ? totalUnmapped : null,
    },
    counts: ckptR.ok ? {
      positions: rows.positions.length,
      signals: rows.signals.length,
      history: rows.history.length,
      censored: rows.history.filter((r) => r.censored).length,
      eventsTailTruncated: Boolean(evR.truncated),
    } : { positions: null, signals: null, history: null, censored: null, eventsTailTruncated: false },
    longAccounts: [
      buildAccountCard({ id: 'CTRL_LIVE_VANILLA_SL', label: 'Vanilla control', subtitle: 'Recorded live STRONG_LONG', armSummary: lc.CTRL_LIVE_VANILLA_SL, execTrades: ckptR.ok ? tr.CTRL_LIVE_VANILLA_SL : null, sigEpisodes: ckptR.ok ? sg.CTRL_LIVE_VANILLA_SL : null, ctrlEpisodes: null, baseEq, minTrades, dataAvailable: sumR.ok }),
      buildAccountCard({ id: 'C1_SL_SCORE72_EARLY', label: 'C1 Early Score', subtitle: 'Frozen score >= 72 gate', armSummary: lc.C1_SL_SCORE72_EARLY, execTrades: ckptR.ok ? tr.C1_SL_SCORE72_EARLY : null, sigEpisodes: ckptR.ok ? sg.C1_SL_SCORE72_EARLY : null, ctrlEpisodes: ckptR.ok ? sg.CTRL_LIVE_VANILLA_SL : null, baseEq, minTrades, dataAvailable: sumR.ok }),
      buildAccountCard({ id: 'C2_HOLD_PRE_BOS_68', label: 'C2 Pre-breakout', subtitle: 'Frozen hold-trail score >= 68', armSummary: lc.C2_HOLD_PRE_BOS_68, execTrades: ckptR.ok ? tr.C2_HOLD_PRE_BOS_68 : null, sigEpisodes: ckptR.ok ? sg.C2_HOLD_PRE_BOS_68 : null, ctrlEpisodes: ckptR.ok ? sg.CTRL_LIVE_VANILLA_SL : null, baseEq, minTrades, dataAvailable: sumR.ok }),
    ],
    shortAccounts: [
      buildAccountCard({ id: 'CTRL_LIVE_VANILLA_SS', label: 'Vanilla short', subtitle: 'Recorded live STRONG_SHORT', armSummary: sc.CTRL_LIVE_VANILLA_SS, execTrades: ckptR.ok ? tr.CTRL_LIVE_VANILLA_SS : null, sigEpisodes: ckptR.ok ? sg.CTRL_LIVE_VANILLA_SS : null, ctrlEpisodes: null, baseEq, minTrades, dataAvailable: sumR.ok }),
      buildAccountCard({ id: 'S1_SS_SCORE72_EARLY', label: 'S1 Short Score 72', subtitle: 'Frozen short diagnostic', armSummary: sc.S1_SS_SCORE72_EARLY, execTrades: ckptR.ok ? tr.S1_SS_SCORE72_EARLY : null, sigEpisodes: ckptR.ok ? sg.S1_SS_SCORE72_EARLY : null, ctrlEpisodes: ckptR.ok ? sg.CTRL_LIVE_VANILLA_SS : null, baseEq, minTrades, dataAvailable: sumR.ok }),
    ],
  };
}

export async function buildRecordsPayload(runStateDir = DEFAULT_RUN_STATE, query = new URLSearchParams(), nowMs = Date.now()) {
  const obsDir = path.join(runStateDir, 'observer_state');
  const [ckptR, evR] = await Promise.all([
    readJsonSafe(path.join(obsDir, 'checkpoint.json')),
    readJsonlTailSafe(path.join(obsDir, 'events.jsonl'), MAX_EVENTS_TAIL_BYTES),
  ]);

  const tabRaw = String(query.get('tab') || 'positions').toLowerCase();
  const tab = ['positions', 'signals', 'history'].includes(tabRaw) ? tabRaw : 'positions';
  const arm = String(query.get('arm') || 'ALL');
  const q = String(query.get('q') || '').trim().toUpperCase();
  const venue = String(query.get('venue') || 'ALL').toUpperCase();
  const side = String(query.get('side') || 'ALL').toUpperCase();
  const limit = Math.max(1, Math.min(100, Number(query.get('limit') || 50) || 50));
  const pageReq = Math.max(1, Number(query.get('page') || 1) || 1);

  if (!ckptR.ok) {
    return {
      generatedAtAst: fmtAst(nowMs), readOnly: true, dataAvailable: false,
      warning: ckptR.missing ? 'Observer checkpoint.json not found yet.' : `Observer checkpoint.json unreadable: ${ckptR.error}`,
      tab, total: null, page: 1, limit, totalPages: 1, rows: [],
      availableArms: ALL_ARMS, availableVenues: ['BINANCE', 'MEXC', 'GATE', 'OKX'],
      eventsTailTruncated: false,
    };
  }

  const all = extractTabRows(ckptR.data, evR.ok ? evR.rows : []);
  const observedVenues = new Set(['BINANCE', 'MEXC', 'GATE', 'OKX']);
  for (const list of [all.positions, all.signals, all.history]) for (const r of list) if (r.venue) observedVenues.add(r.venue);

  const source = all[tab] || [];
  const filtered = source.filter((r) => {
    if (arm !== 'ALL' && r.arm !== arm) return false;
    if (venue !== 'ALL' && r.venue !== venue) return false;
    if (side !== 'ALL' && r.side !== side) return false;
    if (q && !String(r.sym || '').toUpperCase().includes(q)) return false;
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(pageReq, totalPages);
  const offset = (page - 1) * limit;
  const rows = filtered.slice(offset, offset + limit);

  return {
    generatedAtAst: fmtAst(nowMs), readOnly: true, dataAvailable: true,
    warning: evR.truncated ? 'events.jsonl exceeded 2 MiB tail window; older signal statuses use checkpoint state.' : null,
    tab, total, page, limit, totalPages, rows,
    counts: { positions: all.positions.length, signals: all.signals.length, history: all.history.length },
    availableArms: ALL_ARMS,
    availableVenues: [...observedVenues].sort(),
    eventsTailTruncated: Boolean(evR.truncated),
  };
}

export function createLeaderboardV2Server({ runStateDir = DEFAULT_RUN_STATE, htmlPath = HTML_PATH } = {}) {
  const secHeaders = {
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; connect-src 'self' wss://contract.mexc.com wss://fstream.binance.com wss://fx-ws.gateio.ws wss://ws.okx.com; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none';",
  };
  return http.createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...secHeaders, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'READ_ONLY_GET_ONLY' }));
      return;
    }
    const u = new URL(req.url || '/', `http://${HOST}`);
    try {
      if (u.pathname === '/api/health') {
        res.writeHead(200, { ...secHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: true, mode: 'read-only', uiVersion: 'v2', bound: HOST }));
        return;
      }
      if (u.pathname === '/api/leaderboard') {
        const payload = await buildLeaderboardPayload(runStateDir);
        res.writeHead(200, { ...secHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify(payload));
        return;
      }
      if (u.pathname === '/api/records') {
        const payload = await buildRecordsPayload(runStateDir, u.searchParams);
        res.writeHead(200, { ...secHeaders, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify(payload));
        return;
      }
      if (u.pathname === '/' || u.pathname === '/index.html') {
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
  const port = Number(get('--port', process.env.LB_PORT || DEFAULT_PORT));
  const runStateDir = path.resolve(get('--run-state', DEFAULT_RUN_STATE));
  const server = createLeaderboardV2Server({ runStateDir });
  server.listen(port, HOST, () => {
    console.log(`Read-only paper trial leaderboard v2 listening on http://${HOST}:${port} (reading ${runStateDir})`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
