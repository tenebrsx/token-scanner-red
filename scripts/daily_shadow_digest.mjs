/**
 * Standalone Read-Only Daily Shadow Scorecard (`scripts/daily_shadow_digest.mjs`)
 *
 * Aggregates live shadow performance, per-bucket realized RT slippage/friction vs. breakeven
 * ceilings, and feed health across:
 *   - #57 V6B_CHAMPION_SHADOW (188 / 99 / 146 bps ceilings)
 *   - #58 V7_SNIPER_SHADOW    (242 / 132 bps ceilings)
 *   - #59 INV8H_REVERSAL_SHADOW (427 bps ceiling)
 *
 * Can be imported by `server.js` (`GET /api/paper/digest`) with live in-memory controllers,
 * or run directly from the CLI (`node scripts/daily_shadow_digest.mjs [--json]`) in pure
 * read-only disk mode against `data/*_state.json` and `*_execution_audit.jsonl`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  V6B_BACKTEST_BASELINES,
  V7_SNIPER_BACKTEST_BASELINES,
  INV8H_BACKTEST_BASELINES
} from '../src/engine/diagnosticsEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..');
const STALE_15M_MS = 16 * 60 * 1000;

function readJsonReadOnly(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function scanAuditLogReadOnly(auditPath) {
  const summary = {
    exists: false,
    totalLines: 0,
    failoverEvents: 0,
    http418Events: 0,
    http429Events: 0,
    staleBarSkips: 0,
    circuitBreakerTriggers: 0,
    lastEventIso: null
  };
  if (!auditPath || !fs.existsSync(auditPath)) return summary;
  summary.exists = true;
  try {
    const raw = fs.readFileSync(auditPath, 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    summary.totalLines = lines.length;
    for (const line of lines) {
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      if (rec.ts_iso) summary.lastEventIso = rec.ts_iso;
      const ev = String(rec.event || '').toUpperCase();
      if (ev === 'FEED_FAILOVER') {
        summary.failoverEvents += 1;
        if (Number(rec.http_status) === 418) summary.http418Events += 1;
        if (Number(rec.http_status) === 429) summary.http429Events += 1;
      } else if (ev === 'CIRCUIT_BREAKER_TRIPPED' || ev === 'CIRCUIT_BREAKER') {
        summary.circuitBreakerTriggers += 1;
      } else if (ev.includes('STALE') || String(rec.reason || '').toUpperCase().includes('STALE')) {
        summary.staleBarSkips += 1;
      }
    }
  } catch {}
  return summary;
}

function computeClosedMetrics(closedTrades = [], startingEquityUsd = 1000, realizedPnlOverride = null) {
  const list = Array.isArray(closedTrades) ? closedTrades : [];
  let wins = 0;
  let losses = 0;
  let grossWinUsd = 0;
  let grossLossUsd = 0;
  let sumPnlUsd = 0;
  for (const tr of list) {
    const p = Number(tr?.pnlUsd ?? 0);
    sumPnlUsd += p;
    if (p > 0) {
      wins += 1;
      grossWinUsd += p;
    } else if (p < 0) {
      losses += 1;
      grossLossUsd += Math.abs(p);
    }
  }
  const realizedPnlUsd = realizedPnlOverride != null && Number.isFinite(Number(realizedPnlOverride))
    ? Number(Number(realizedPnlOverride).toFixed(2))
    : Number(sumPnlUsd.toFixed(2));
  const equityUsd = Number((startingEquityUsd + realizedPnlUsd).toFixed(2));
  const roiPct = startingEquityUsd > 0
    ? Number((((equityUsd - startingEquityUsd) / startingEquityUsd) * 100).toFixed(2))
    : 0;
  const winRatePct = list.length > 0 ? Number(((wins / list.length) * 100).toFixed(1)) : null;
  const profitFactor = grossLossUsd > 0
    ? Number((grossWinUsd / grossLossUsd).toFixed(2))
    : (grossWinUsd > 0 ? 99 : null);

  return {
    closedCount: list.length,
    wins,
    losses,
    grossWinUsd: Number(grossWinUsd.toFixed(2)),
    grossLossUsd: Number(grossLossUsd.toFixed(2)),
    realizedPnlUsd,
    equityUsd,
    roiPct,
    winRatePct,
    profitFactor
  };
}

function buildBucketFrictionRows(bucketDefs, liveFrictionByBucket = {}, fillsByBucket = {}) {
  const out = {};
  for (const [name, cfg] of Object.entries(bucketDefs)) {
    const rawFric = liveFrictionByBucket[name];
    const liveFric = rawFric != null && Number.isFinite(Number(rawFric)) ? Number(Number(rawFric).toFixed(2)) : null;
    const headroomBps = liveFric != null ? Number((cfg.ceilingBps - liveFric).toFixed(2)) : null;
    const status = liveFric == null
      ? 'OK'
      : liveFric >= cfg.ceilingBps
        ? 'BREACH_CEILING'
        : liveFric >= cfg.warnBps
          ? 'FRICTION_WARN'
          : 'OK';
    out[name] = {
      status,
      fills: Number(fillsByBucket[name] || 0),
      rollingFrictionBps: liveFric,
      warnBps: cfg.warnBps,
      ceilingBps: cfg.ceilingBps,
      headroomBps,
      backtestPf: cfg.pf ?? cfg.pf18m1m ?? null
    };
  }
  return out;
}

function extractDiskBucketFriction(stateObj, bucketNames) {
  const out = {};
  const map = stateObj?.bucketFrictionsBps || stateObj?.bucketFrictionHistory || null;
  if (map && typeof map === 'object') {
    for (const name of bucketNames) {
      const arr = Array.isArray(map[name]) ? map[name] : [];
      if (arr.length > 0) {
        const avg = arr.reduce((s, x) => s + Number(x || 0), 0) / arr.length;
        out[name] = Number(avg.toFixed(2));
      } else {
        out[name] = null;
      }
    }
    return out;
  }
  // Fallback for #59 single-bucket `recentFrictionBps`
  if (bucketNames.length === 1 && Array.isArray(stateObj?.recentFrictionBps) && stateObj.recentFrictionBps.length > 0) {
    const arr = stateObj.recentFrictionBps;
    out[bucketNames[0]] = Number((arr.reduce((s, x) => s + Number(x || 0), 0) / arr.length).toFixed(2));
  }
  return out;
}

function summarizeFeedHealth({ sc, audit, nowMs }) {
  const feedStats = sc?.feedStats || {};
  let live418 = 0;
  let live429 = 0;
  let liveOtherErr = 0;
  let liveSuccesses = 0;
  for (const st of Object.values(feedStats)) {
    live418 += Number(st?.http418 || 0);
    live429 += Number(st?.http429 || 0);
    liveOtherErr += Number(st?.otherErrors || 0);
    liveSuccesses += Number(st?.successes || 0);
  }
  const lastCloseTs = Number(sc?.lastProcessedCloseTime || 0);
  const barAgeMinutes = lastCloseTs > 0 ? Number((Math.max(0, nowMs - lastCloseTs) / 60_000).toFixed(1)) : null;
  const isStaleNow = Boolean(sc?.warmedUp && barAgeMinutes != null && barAgeMinutes > STALE_15M_MS / 60_000);
  const cbTripped = Boolean(sc?.circuitBreakerTripped);

  return {
    activeFeedVenue: sc?.activeFeedVenue || 'disk_snapshot',
    warmedUp: sc ? Boolean(sc.warmedUp) : null,
    warmedSymbolsCount: sc?.warmedSymbolsCount ?? null,
    lastProcessedCloseIso: lastCloseTs > 0 ? new Date(lastCloseTs).toISOString() : null,
    barAgeMinutes,
    isStaleNow,
    http418: Math.max(live418, audit.http418Events),
    http429: Math.max(live429, audit.http429Events),
    otherFeedErrors: liveOtherErr,
    feedSuccesses: liveSuccesses,
    failoverCount: Math.max(Array.isArray(sc?.recentFailovers) ? sc.recentFailovers.length : 0, audit.failoverEvents),
    staleBarSkips: audit.staleBarSkips + (isStaleNow ? 1 : 0),
    circuitBreakerTripped: cbTripped,
    circuitBreakerReason: sc?.circuitBreakerReason || null,
    circuitBreakerTriggers: Math.max(cbTripped ? 1 : 0, audit.circuitBreakerTriggers)
  };
}

function summarizeV6bStyleSlot({
  slotNum,
  bookId,
  label,
  controller,
  statePath,
  auditPath,
  bucketDefs,
  backtestTargets,
  nowMs
}) {
  const sc = controller ? controller.getScorecard() : null;
  const alab = controller ? controller.getALabPayload()?.books?.[bookId] : null;
  const diskState = sc ? null : readJsonReadOnly(statePath);
  const audit = scanAuditLogReadOnly(auditPath);

  const startBal = Number(diskState?.startingEquityUsd ?? 1000);
  const closedList = controller?.engine?.closedTrades || diskState?.closedTrades || [];
  const realizedOverride = sc?.stats?.realizedPnlUsd ?? diskState?.stats?.realizedPnlUsd ?? null;
  const metrics = computeClosedMetrics(closedList, startBal, realizedOverride);
  const maxDrawdownPct = Number(alab?.maxDrawdownPct ?? controller?.engine?.maxDrawdownPct ?? diskState?.maxDrawdownPct ?? 0);

  const openCount = sc ? (sc.openPositions?.length || 0) : (diskState?.openPositions?.length || 0);
  const pendingCount = sc
    ? ((sc.pendingStops?.length ?? sc.pendingLimits?.length) || 0)
    : ((diskState?.pendingStops?.length ?? diskState?.pendingLimits?.length) || 0);

  const bucketNames = Object.keys(bucketDefs);
  const liveFrictionMap = sc?.bucketFrictionBps
    ? sc.bucketFrictionBps
    : (bucketNames.length === 1 && sc
      ? { [bucketNames[0]]: metrics.closedCount > 0 ? sc.rollingRtFrictionBps : null }
      : extractDiskBucketFriction(diskState, bucketNames));

  const fillsMap = sc?.stats?.fillsByBucket
    || diskState?.stats?.fillsByBucket
    || (bucketNames.length === 1 ? { [bucketNames[0]]: Number(sc?.stats?.limitsFilled ?? diskState?.stats?.limitsFilled ?? 0) } : {});

  const bucketFriction = buildBucketFrictionRows(bucketDefs, liveFrictionMap, fillsMap);
  const feedHealth = summarizeFeedHealth({
    sc: sc || (diskState ? {
      lastProcessedCloseTime: diskState.lastProcessedCloseTime,
      circuitBreakerTripped: diskState.circuitBreakerTripped,
      circuitBreakerReason: diskState.circuitBreakerReason
    } : null),
    audit,
    nowMs
  });

  return {
    slot: slotNum,
    bookId,
    label,
    source: sc ? 'live_memory' : (diskState ? 'disk_state' : 'not_initialized'),
    mode: sc?.mode || diskState?.mode || 'PAPER_SANDBOX',
    LIVE_TRADING: sc?.LIVE_TRADING ?? diskState?.LIVE_TRADING ?? false,
    startingEquityUsd: startBal,
    equityUsd: metrics.equityUsd,
    netPnlUsd: metrics.realizedPnlUsd,
    roiPct: metrics.roiPct,
    openCount,
    pendingCount,
    closedCount: metrics.closedCount,
    wins: metrics.wins,
    losses: metrics.losses,
    winRatePct: metrics.winRatePct,
    profitFactor: metrics.profitFactor,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    rollingRtFrictionBps: sc ? Number(sc.rollingRtFrictionBps || 0) : 0,
    backtestTargets,
    bucketFriction,
    feedHealth
  };
}

export function buildDailyShadowDigest({
  v6bController = null,
  v7Controller = null,
  inv8hController = null,
  dataDir = path.join(DEFAULT_ROOT_DIR, 'data'),
  rootDir = DEFAULT_ROOT_DIR,
  nowMs = Date.now()
} = {}) {
  const slot57 = summarizeV6bStyleSlot({
    slotNum: 57,
    bookId: 'V6B_CHAMPION_SHADOW',
    label: '#57 V6B_CHAMPION_SHADOW',
    controller: v6bController,
    statePath: path.join(dataDir, 'v6b_state.json'),
    auditPath: path.join(rootDir, 'v6b_execution_audit.jsonl'),
    bucketDefs: V6B_BACKTEST_BASELINES.buckets,
    backtestTargets: {
      pfRange: V6B_BACKTEST_BASELINES.monteCarlo100Seed.real040.uwPf,
      maxDdRangePct: V6B_BACKTEST_BASELINES.monteCarlo100Seed.real040.maxDdPct,
      netRoiRangePct: V6B_BACKTEST_BASELINES.monteCarlo100Seed.real040.netPct
    },
    nowMs
  });

  const slot58 = summarizeV6bStyleSlot({
    slotNum: 58,
    bookId: 'V7_SNIPER_SHADOW',
    label: '#58 V7_SNIPER_SHADOW',
    controller: v7Controller,
    statePath: path.join(dataDir, 'v7_sniper_state.json'),
    auditPath: path.join(rootDir, 'v7_sniper_execution_audit.jsonl'),
    bucketDefs: V7_SNIPER_BACKTEST_BASELINES.buckets,
    backtestTargets: {
      real040: V7_SNIPER_BACKTEST_BASELINES.v7A2Baseline.real040,
      stress070: V7_SNIPER_BACKTEST_BASELINES.v7A2Baseline.stress070
    },
    nowMs
  });

  const slot59 = summarizeV6bStyleSlot({
    slotNum: 59,
    bookId: 'INV8H_REVERSAL_SHADOW',
    label: '#59 INV8H_REVERSAL_SHADOW',
    controller: inv8hController,
    statePath: path.join(dataDir, 'inv8h_state.json'),
    auditPath: path.join(rootDir, 'inv8h_execution_audit.jsonl'),
    bucketDefs: {
      INV_8H_LIM_0_5ATR: INV8H_BACKTEST_BASELINES.bucket
    },
    backtestTargets: {
      pf18m1m: INV8H_BACKTEST_BASELINES.bucket.pf18m1m,
      wrPct18m1m: INV8H_BACKTEST_BASELINES.bucket.wrPct18m1m,
      avgPct18m1m: INV8H_BACKTEST_BASELINES.bucket.avgPct18m1m,
      maxDdPct18m1m: INV8H_BACKTEST_BASELINES.bucket.maxDdPct18m1m,
      pf6y: INV8H_BACKTEST_BASELINES.bucket.pf6y
    },
    nowMs
  });

  const slots = [slot57, slot58, slot59];
  const totalStarting = slots.reduce((s, x) => s + x.startingEquityUsd, 0);
  const totalEquity = Number(slots.reduce((s, x) => s + x.equityUsd, 0).toFixed(2));
  const totalNetPnl = Number(slots.reduce((s, x) => s + x.netPnlUsd, 0).toFixed(2));
  const totalClosed = slots.reduce((s, x) => s + x.closedCount, 0);
  const totalWins = slots.reduce((s, x) => s + x.wins, 0);
  const totalOpen = slots.reduce((s, x) => s + x.openCount, 0);
  const totalPending = slots.reduce((s, x) => s + x.pendingCount, 0);

  const feedSummary = {
    totalHttp418: slots.reduce((s, x) => s + x.feedHealth.http418, 0),
    totalHttp429: slots.reduce((s, x) => s + x.feedHealth.http429, 0),
    totalFailovers: slots.reduce((s, x) => s + x.feedHealth.failoverCount, 0),
    totalStaleBarSkips: slots.reduce((s, x) => s + x.feedHealth.staleBarSkips, 0),
    totalCircuitBreakerTriggers: slots.reduce((s, x) => s + x.feedHealth.circuitBreakerTriggers, 0),
    anyCircuitBreakerTripped: slots.some((x) => x.feedHealth.circuitBreakerTripped)
  };

  const ceilingBreaches = [];
  for (const sl of slots) {
    for (const [bName, b] of Object.entries(sl.bucketFriction)) {
      if (b.status === 'BREACH_CEILING' || b.status === 'FRICTION_WARN') {
        ceilingBreaches.push({
          slot: sl.slot,
          bookId: sl.bookId,
          bucket: bName,
          status: b.status,
          rollingFrictionBps: b.rollingFrictionBps,
          ceilingBps: b.ceilingBps
        });
      }
    }
  }

  return {
    generatedAtIso: new Date(nowMs).toISOString(),
    LIVE_TRADING: false,
    totals: {
      startingEquityUsd: totalStarting,
      equityUsd: totalEquity,
      netPnlUsd: totalNetPnl,
      roiPct: totalStarting > 0 ? Number(((totalNetPnl / totalStarting) * 100).toFixed(2)) : 0,
      openPositions: totalOpen,
      pendingOrders: totalPending,
      closedTrades: totalClosed,
      winRatePct: totalClosed > 0 ? Number(((totalWins / totalClosed) * 100).toFixed(1)) : null,
      ceilingBreachCount: ceilingBreaches.length
    },
    ceilingBreaches,
    feedSummary,
    slots: {
      v6b: slot57,
      v7: slot58,
      inv8h: slot59
    }
  };
}

export function formatDailyShadowDigestText(d) {
  const lines = [];
  lines.push(`=== DAILY SHADOW SCORECARD (${d.generatedAtIso}) | LIVE_TRADING=${d.LIVE_TRADING} ===`);
  lines.push(
    `PORTFOLIO: Eq $${d.totals.equityUsd.toFixed(2)} (Net ${d.totals.netPnlUsd >= 0 ? '+' : ''}$${d.totals.netPnlUsd.toFixed(2)} / ${d.totals.roiPct >= 0 ? '+' : ''}${d.totals.roiPct}%)` +
    ` | Closed=${d.totals.closedTrades} | Open=${d.totals.openPositions} | Pending=${d.totals.pendingOrders}` +
    ` | WR=${d.totals.winRatePct != null ? `${d.totals.winRatePct}%` : '—'}`
  );
  lines.push(
    `FEED HEALTH: 418=${d.feedSummary.totalHttp418} | 429=${d.feedSummary.totalHttp429}` +
    ` | Failovers=${d.feedSummary.totalFailovers} | StaleSkips=${d.feedSummary.totalStaleBarSkips}` +
    ` | CB_Triggers=${d.feedSummary.totalCircuitBreakerTriggers}`
  );
  lines.push('');
  for (const sl of [d.slots.v6b, d.slots.v7, d.slots.inv8h]) {
    const wr = sl.winRatePct != null ? `${sl.winRatePct}%` : '—';
    const pf = sl.profitFactor != null ? `${sl.profitFactor}` : '—';
    lines.push(
      `${sl.label} [${sl.source} | ${sl.mode}]: Eq $${sl.equityUsd.toFixed(2)} (${sl.netPnlUsd >= 0 ? '+' : ''}$${sl.netPnlUsd.toFixed(2)})` +
      ` | Closed=${sl.closedCount} WR=${wr} PF=${pf} MaxDD=${sl.maxDrawdownPct}%` +
      ` | Feed=${sl.feedHealth.activeFeedVenue} (418:${sl.feedHealth.http418} 429:${sl.feedHealth.http429} CB:${sl.feedHealth.circuitBreakerTripped ? 'TRIPPED' : 'OK'})`
    );
    for (const [bName, b] of Object.entries(sl.bucketFriction)) {
      const fr = b.rollingFrictionBps != null ? `${b.rollingFrictionBps}bp` : '—';
      const hd = b.headroomBps != null ? ` (headroom ${b.headroomBps}bp)` : '';
      lines.push(`    - ${bName}: ${b.status} | fills=${b.fills} | RT=${fr} / ceil=${b.ceilingBps}bp${hd} | BT_PF=${b.backtestPf ?? '—'}`);
    }
  }
  return lines.join('\n');
}

// Standalone CLI execution (`node scripts/daily_shadow_digest.mjs [--json]`)
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  const digest = buildDailyShadowDigest();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(digest, null, 2));
  } else {
    console.log(formatDailyShadowDigestText(digest));
  }
}
