/**
 * shadowWalletAM15Lab.js — Isolated Native Wallet A Mirror Control vs M15>=30% Flush-Veto Challenger (R31)
 *
 * R31 Concurrency & Integrity Fixes:
 *   1) Per-store single authoritative serialized queue (`storeLocks`, keyed by `path.resolve(storePath)`,
 *      bounded `MAX_LOCK_QUEUE = 8`): EVERY read-modify-write (`init`, `scan`, `price sync`) runs
 *      exclusively inside `withStoreLock(...)` — eliminates the R30 lost-update race completely.
 *   2) Strictly READ-ONLY `getWalletAM15LabScorecard()`: dashboard polling NEVER mutates the store,
 *      NEVER runs HTTP fetches, and can NEVER overwrite a completed scan.
 *   3) Single-owner price grading: `syncM15LabOpenPrices()` is scheduled ONLY by `server.js`'s
 *      background loop, shares the exact same `withStoreLock`, rejects stale timestamps, and uses
 *      bounded telemetry caching (`10s` TTL, max `200` keys, max `24` open symbols per fetch).
 *   4) Idempotent ordered scan IDs (`processedScanIds` ring buffer, last `128`) + monotonic
 *      `lastProcessedScanMs` / `lastSyncMs` guards reject duplicates and out-of-order replays.
 *   5) ONLY automatic live `auto` (`isFallback === false`) scans initialize or advance the pair.
 *
 * Honest native Wallet A paper capital limitations (intentionally preserved for exact parity):
 *   - `paperLogger.js` has NO cash/margin cap or max-concurrent-position cap (`availableBalance` can
 *     turn negative if >10 symbols fire simultaneously on `$1,000`), NO liquidation engine, NO funding
 *     accrual, and flat `0.12%` RT fee/slippage (vs `0.40%` RT conservative offline stress benchmark).
 *
 * `SL_A` / `SL_B` remain explicitly BLOCKED until exact closed 1m spot/perp taker and BTC feeds exist.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { processScanIntoPaperStore, buildPaperScorecard } from './paperLogger.js';
import { loadWalletAMonV2, loadMarketBreadthFromCore25 } from '../engine/walletAMlMonitor.js';
import {
  assessAutoBreadthForVeto,
  VETO_ENTRY_STATES,
  FLAT_BARS_PROVENANCE,
  FROZEN_FLUSH_DROP_PCT,
  FROZEN_VETO_THRESHOLD_PCT,
} from '../engine/m15BreadthGate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_m15_veto_lab.json');

const START_BALANCE = 1_000;
const MARGIN_USD = 100;
const LEVERAGE = 3;
const VETO_COOLDOWN_MS = 60 * 60 * 1000;
const MAX_VETO_EVENTS = 200;
const MAX_INVALID_EVENTS = 100;
const MAX_PROCESSED_SCAN_IDS = 128;
const MAX_LOCK_QUEUE = 8;
const MAX_TELEMETRY_SYMBOLS = 24;
const TELEMETRY_CACHE_TTL_MS = 10_000;
const MAX_TELEMETRY_CACHE_KEYS = 200;

export const M15_LAB_IDS = {
  CTRL: 'M15_WA_CTRL',
  VETO: 'M15_WA_VETO30',
};

// Per-store serialized queue: key = path.resolve(storePath) -> { tail: Promise, pending: number }
const storeLocks = new Map();
// Bounded short-TTL telemetry cache to prevent duplicate Binance calls on rapid bursts
const telemetryCache = new Map(); // sym -> { fetchedAt, entry }

export function withStoreLock(storePath, fn, { maxQueueDepth = MAX_LOCK_QUEUE } = {}) {
  const key = path.resolve(storePath);
  let state = storeLocks.get(key);
  if (!state) {
    state = { tail: Promise.resolve(), pending: 0 };
    storeLocks.set(key, state);
  }
  if (state.pending >= maxQueueDepth) {
    return Promise.resolve({ skipped: true, reason: 'QUEUE_FULL', queueDepth: state.pending });
  }
  state.pending++;
  const run = state.tail.catch(() => {}).then(async () => {
    try {
      return await fn();
    } finally {
      state.pending--;
      if (state.pending === 0 && storeLocks.get(key) === state) {
        storeLocks.delete(key);
      }
    }
  });
  state.tail = run.catch(() => {});
  return run;
}

export function getStoreLockQueueDepth(storePath = DEFAULT_STORE_PATH) {
  return storeLocks.get(path.resolve(storePath))?.pending || 0;
}

function emptyNativeWalletBook(iso) {
  return {
    startedAt: iso,
    openTrades: [],
    closedTrades: [],
    vetoesLogged: [],
    mlBrain: null,
    mlDecisions: [],
  };
}

export function createEmptyM15LabStore(nowMs = Date.now()) {
  const iso = new Date(nowMs).toISOString();
  return {
    schema: 'm15_veto_lab_v2',
    name: 'Wallet A Native M15 Flush-Veto Pair (R31)',
    startedAt: iso,
    lastRefreshAt: null,
    lastProcessedScanMs: null,
    lastSyncMs: null,
    processedScanIds: [],
    isolatedFrom: ['Wallet A', '#1–#56', 'live_tape_v2_2'],
    config: {
      startBalance: START_BALANCE,
      positionMarginUsd: MARGIN_USD,
      leverage: LEVERAGE,
      notionalUsd: MARGIN_USD * LEVERAGE,
      feeAndSlippagePct: 0.12,
      maxHoldHours: 8,
      flushDropPct: FROZEN_FLUSH_DROP_PCT,
      vetoThresholdPct: FROZEN_VETO_THRESHOLD_PCT,
      vetoStates: [...VETO_ENTRY_STATES],
      flatBarsProvenance: FLAT_BARS_PROVENANCE,
      capitalLimitations: 'NATIVE_PARITY_NO_MARGIN_CAP_NO_MAX_OPEN_CAP_NO_LIQ_NO_FUNDING_FLAT_012RT',
      slABStatus: 'BLOCKED_MISSING_EXACT_1M_SPOT_PERP_TAKER_AND_BTC_FEEDS',
    },
    ctrl: emptyNativeWalletBook(iso),
    veto: emptyNativeWalletBook(iso),
    ctrlDd: { peakEquity: START_BALANCE, maxDrawdownPct: 0 },
    vetoDd: { peakEquity: START_BALANCE, maxDrawdownPct: 0 },
    stats: {
      scansSeen: 0,
      validBreadthScans: 0,
      vetoActiveScans: 0,
      noVetoInvalidBreadthScans: 0,
      noVetoInvalidShortCandidates: 0,
      noVetoInvalidReasons: {},
      vetoedSignalTicks: 0,
      vetoedEntries: 0,
      vetoedCtrlMatched: 0,
      duplicateScansSkipped: 0,
      outOfOrderScansSkipped: 0,
      syncCyclesApplied: 0,
      lastGate: null,
    },
    vetoEvents: [],
    invalidBreadthEvents: [],
  };
}

function updateDrawdown(ddState, equity) {
  if (!Number.isFinite(equity)) return;
  if (equity > ddState.peakEquity) ddState.peakEquity = Number(equity.toFixed(2));
  const dd = ddState.peakEquity > 0 ? ((ddState.peakEquity - equity) / ddState.peakEquity) * 100 : 0;
  if (dd > ddState.maxDrawdownPct) ddState.maxDrawdownPct = Number(dd.toFixed(2));
}

function normalizeStore(parsed, nowMs = Date.now()) {
  if (!parsed) return null;
  const fresh = createEmptyM15LabStore(nowMs);
  return {
    ...fresh,
    ...parsed,
    config: { ...fresh.config, ...(parsed.config || {}) },
    processedScanIds: Array.isArray(parsed.processedScanIds) ? parsed.processedScanIds.slice(-MAX_PROCESSED_SCAN_IDS) : [],
    ctrl: { ...emptyNativeWalletBook(parsed.startedAt || fresh.startedAt), ...(parsed.ctrl || {}) },
    veto: { ...emptyNativeWalletBook(parsed.startedAt || fresh.startedAt), ...(parsed.veto || {}) },
    ctrlDd: { ...fresh.ctrlDd, ...(parsed.ctrlDd || {}) },
    vetoDd: { ...fresh.vetoDd, ...(parsed.vetoDd || {}) },
    stats: { ...fresh.stats, ...(parsed.stats || {}), noVetoInvalidReasons: { ...(parsed.stats?.noVetoInvalidReasons || {}) } },
    vetoEvents: Array.isArray(parsed.vetoEvents) ? parsed.vetoEvents : [],
    invalidBreadthEvents: Array.isArray(parsed.invalidBreadthEvents) ? parsed.invalidBreadthEvents : [],
  };
}

function touchTelemetryCache(sym, entry, nowMs) {
  if (telemetryCache.has(sym)) telemetryCache.delete(sym);
  else if (telemetryCache.size >= MAX_TELEMETRY_CACHE_KEYS) {
    const oldest = telemetryCache.keys().next().value;
    if (oldest !== undefined) telemetryCache.delete(oldest);
  }
  telemetryCache.set(sym, { fetchedAt: nowMs, entry });
}

/**
 * Shared live telemetry fetch across BOTH books (same 3 Binance Futures endpoints as `paperLogger.js`)
 * with bounded symbol count (`<= 24`) and bounded short-TTL cache (`10s`, `<= 200` keys).
 */
async function fetchSharedLiveTelemetry(openTrades = [], nowMs = Date.now()) {
  const map = new Map();
  const seen = new Set();
  const toFetch = [];
  for (const t of openTrades) {
    const sym = t?.symbol;
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    const cached = telemetryCache.get(sym);
    if (cached && nowMs - cached.fetchedAt < TELEMETRY_CACHE_TTL_MS) {
      map.set(sym, cached.entry);
    } else if (toFetch.length < MAX_TELEMETRY_SYMBOLS) {
      toFetch.push(sym);
    }
  }
  if (!toFetch.length) return map;

  const base = CONFIG.endpoints.binanceFuturesBase;
  const origin = new URL(base).origin;
  await Promise.all(toFetch.map(async (sym) => {
    const entry = {};
    try {
      const [kRes, pRes, oRes] = await Promise.all([
        fetch(`${base}/klines?symbol=${sym}&interval=1m&limit=3`, { signal: AbortSignal.timeout(4000) }).catch(() => null),
        fetch(`${base}/premiumIndex?symbol=${sym}`, { signal: AbortSignal.timeout(4000) }).catch(() => null),
        fetch(`${origin}/futures/data/openInterestHist?symbol=${sym}&period=1h&limit=8`, { signal: AbortSignal.timeout(4000) }).catch(() => null),
      ]);
      if (kRes?.ok) {
        const k = await kRes.json();
        if (Array.isArray(k) && k.length) {
          entry.bars1m = k;
          entry.priceSource = 'binance_1m';
        }
      }
      if (pRes?.ok) {
        const pm = await pRes.json();
        if (pm?.lastFundingRate !== undefined) entry.frBps = Number(pm.lastFundingRate || 0) * 10000;
      }
      if (oRes?.ok) {
        const oi = await oRes.json();
        if (Array.isArray(oi) && oi.length >= 6) {
          const oi0 = Number(oi.at(-2)?.sumOpenInterest || 0);
          const oi4 = Number(oi.at(-6)?.sumOpenInterest || 0);
          if (oi0 > 0 && oi4 > 0) entry.dOi4Pct = ((oi0 - oi4) / oi4) * 100;
        }
      }
    } catch {
      // Non-blocking fallback to live ticker price
    }
    if (Object.keys(entry).length) {
      touchTelemetryCache(sym, entry, nowMs);
      map.set(sym, entry);
    }
  }));
  return map;
}

/**
 * Pure deterministic step function (exported for unit tests).
 * Mutates `store` using exact native `processScanIntoPaperStore` for BOTH control and challenger.
 */
export function processScanIntoM15LabStore(store, {
  feed,
  results = [],
  nowMs = Date.now(),
  monModel = null,
  liveTelemetryBySym = new Map(),
  flPct = NaN,
  brPct = NaN,
  maxProviderAgeMs,
} = {}) {
  const gate = assessAutoBreadthForVeto({ feed, nowMs, maxProviderAgeMs });
  store.stats.scansSeen++;
  store.stats.lastGate = {
    ts: nowMs,
    iso: new Date(nowMs).toISOString(),
    valid: gate.valid,
    vetoActive: gate.vetoActive,
    reason: gate.reason,
    flushBreadthPct: gate.flushBreadthPct,
    activeCount: gate.activeCount,
    flushCount: gate.flushCount,
    excludedUnknown: gate.excludedUnknown,
    excludedLowQv: gate.excludedLowQv,
    excludedFlat: gate.excludedFlat,
    missingVenues: gate.missingVenues,
    degradedVenues: gate.degradedVenues,
    staleVenues: gate.staleVenues,
    unknownVenues: gate.unknownVenues,
    spotPresent: gate.spotPresent,
    isPartialSource: gate.isPartialSource,
    flatBarsProvenance: gate.flatBarsProvenance,
  };

  if (gate.valid) {
    store.stats.validBreadthScans++;
    if (gate.vetoActive) store.stats.vetoActiveScans++;
  } else {
    store.stats.noVetoInvalidBreadthScans++;
    store.stats.noVetoInvalidReasons[gate.reason] = (store.stats.noVetoInvalidReasons[gate.reason] || 0) + 1;
  }

  const ctrlOpenBefore = new Set((store.ctrl.openTrades || []).map((t) => t.symbol));
  const commonOpts = { nowMs, enableMl: true, monModel, liveTelemetryBySym, flPct, brPct };

  // 1) Run native Wallet A mirror control in a single exact call
  const ctrlDelta = processScanIntoPaperStore(store.ctrl, results, commonOpts);

  // 2) Run challenger in 2 strictly non-overlapping phases (ZERO edits to `paperLogger.js`,
  //    NO double-grading of `bars1m`/`TP1->BE`, AND catches same-scan close+re-entry!):
  const priceOnlyTokens = results.map((t) => ({ symbol: t.symbol, price: t.price }));
  const vetoPhase1 = processScanIntoPaperStore(store.veto, priceOnlyTokens, commonOpts);
  const stillOpenTrades = store.veto.openTrades;
  const openAfterClose = new Set(stillOpenTrades.map((t) => t.symbol));

  const blockedCandidates = [];
  let invalidShortCandidates = 0;
  const newCandidateTokens = [];
  for (const t of results) {
    if (openAfterClose.has(t.symbol)) continue;
    const code = t?.state?.code;
    const isEligibleShort =
      VETO_ENTRY_STATES.has(code) &&
      t.tradePlan?.stopLoss &&
      t.tradePlan?.tp1 &&
      t.tradePlan?.tp2;
    if (isEligibleShort) {
      if (!gate.valid) {
        invalidShortCandidates++;
        newCandidateTokens.push(t);
        continue;
      }
      if (gate.vetoActive) {
        blockedCandidates.push(t);
        newCandidateTokens.push({ ...t, state: { ...t.state, code: 'M15_FLUSH_VETOED' } });
        continue;
      }
    }
    newCandidateTokens.push(t);
  }

  let vetoPhase2;
  store.veto.openTrades = [];
  try {
    vetoPhase2 = processScanIntoPaperStore(store.veto, newCandidateTokens, commonOpts);
  } finally {
    store.veto.openTrades = [...stillOpenTrades, ...store.veto.openTrades];
  }
  const vetoDelta = {
    opened: vetoPhase2.opened,
    closed: vetoPhase1.closed,
    vetoesAdded: vetoPhase2.vetoesAdded,
    priceUpdated: vetoPhase1.priceUpdated,
    mlExits: vetoPhase1.mlExits,
  };

  if (invalidShortCandidates > 0) {
    store.stats.noVetoInvalidShortCandidates += invalidShortCandidates;
  }
  if (!gate.valid) {
    const prevInv = store.invalidBreadthEvents.at(-1);
    const shouldLogInv =
      invalidShortCandidates > 0 ||
      !prevInv ||
      prevInv.reason !== gate.reason ||
      nowMs - (prevInv.ts || 0) >= 10 * 60_000;
    if (shouldLogInv) {
      store.invalidBreadthEvents.push({
        ts: nowMs,
        iso: new Date(nowMs).toISOString(),
        reason: gate.reason,
        shortCandidatesNotVetoed: invalidShortCandidates,
        missingVenues: gate.missingVenues,
        degradedVenues: gate.degradedVenues,
        staleVenues: gate.staleVenues,
        activeCount: gate.activeCount,
      });
      if (store.invalidBreadthEvents.length > MAX_INVALID_EVENTS) {
        store.invalidBreadthEvents = store.invalidBreadthEvents.slice(-MAX_INVALID_EVENTS);
      }
    }
  }

  const ctrlOpenedNow = new Set(
    (store.ctrl.openTrades || [])
      .filter((t) => !ctrlOpenBefore.has(t.symbol))
      .map((t) => t.symbol)
  );
  for (const t of store.ctrl.closedTrades || []) {
    if (Date.parse(t.exitTime || '') === nowMs && store.ctrl.openTrades.some((o) => o.symbol === t.symbol)) {
      ctrlOpenedNow.add(t.symbol);
    }
  }

  let vetoLoggedNow = 0;
  for (const t of blockedCandidates) {
    store.stats.vetoedSignalTicks++;
    const matchedCtrlOpen = ctrlOpenedNow.has(t.symbol);
    const recent = [...store.vetoEvents].reverse().find(
      (v) => v.symbol === t.symbol && nowMs - (v.ts || 0) < VETO_COOLDOWN_MS
    );
    if (matchedCtrlOpen || !recent) {
      store.vetoEvents.push({
        ts: nowMs,
        iso: new Date(nowMs).toISOString(),
        symbol: t.symbol,
        exchange: t.exchange,
        state: t.state.code,
        price: t.price,
        flushBreadthPct: gate.flushBreadthPct,
        activeCount: gate.activeCount,
        matchedCtrlOpen,
        reason: gate.reason,
      });
      if (store.vetoEvents.length > MAX_VETO_EVENTS) {
        store.vetoEvents = store.vetoEvents.slice(-MAX_VETO_EVENTS);
      }
      store.stats.vetoedEntries++;
      if (matchedCtrlOpen) store.stats.vetoedCtrlMatched++;
      vetoLoggedNow++;
    }
  }

  const ctrlCard = buildPaperScorecard(store.ctrl, { startingBalance: START_BALANCE, positionMarginUsd: MARGIN_USD, leverage: LEVERAGE });
  const vetoCard = buildPaperScorecard(store.veto, { startingBalance: START_BALANCE, positionMarginUsd: MARGIN_USD, leverage: LEVERAGE });
  updateDrawdown(store.ctrlDd, ctrlCard.wallet.equity);
  updateDrawdown(store.vetoDd, vetoCard.wallet.equity);
  store.lastRefreshAt = new Date(nowMs).toISOString();

  return { gate, ctrlDelta, vetoDelta, vetoLoggedNow, invalidShortCandidates };
}

function summarizeBook(id, label, rules, bookStore, ddState, extra = {}) {
  const sc = buildPaperScorecard(bookStore, { startingBalance: START_BALANCE, positionMarginUsd: MARGIN_USD, leverage: LEVERAGE });
  const longNotional = sc.openTrades.filter((t) => t.direction === 'LONG').reduce((s, t) => s + (t.notionalUsd || 0), 0);
  const shortNotional = sc.openTrades.filter((t) => t.direction === 'SHORT').reduce((s, t) => s + (t.notionalUsd || 0), 0);
  const openNotional = longNotional + shortNotional;
  return {
    id,
    label,
    rules,
    startedAt: bookStore.startedAt,
    equity: sc.wallet.equity,
    roiPct: sc.wallet.returnPct,
    maxDrawdownPct: ddState?.maxDrawdownPct ?? 0,
    availableBalance: sc.wallet.availableBalance,
    marginInUse: sc.wallet.marginInUse,
    realizedPnlUsd: sc.wallet.realizedPnlUsd,
    unrealizedPnlUsd: sc.wallet.unrealizedPnlUsd,
    openNotionalUsd: Number(openNotional.toFixed(2)),
    openLongNotionalUsd: Number(longNotional.toFixed(2)),
    openShortNotionalUsd: Number(shortNotional.toFixed(2)),
    grossExposurePct: Number(((openNotional / START_BALANCE) * 100).toFixed(1)),
    openCount: sc.openCount,
    closedCount: sc.closedCount,
    vetoesLoggedCount: sc.vetoesLoggedCount,
    wins: sc.wins,
    losses: sc.losses,
    winRatePct: sc.closedCount ? sc.winRatePct : null,
    profitFactor: sc.closedCount ? sc.profitFactor : null,
    netPnlPct: sc.netPnlPct,
    avgTradePct: sc.avgTradePct,
    exitReasons: sc.exitReasons,
    byState: sc.byState,
    openTrades: sc.openTrades,
    recentClosedTrades: sc.recentClosedTrades,
    recentVetoes: sc.recentVetoes,
    mlBrain: sc.mlBrain,
    mlDecisions: sc.mlDecisions,
    ...extra,
  };
}

export function buildM15LabScorecard(store, { initialized = true } = {}) {
  const s = store.stats || {};
  const ctrl = summarizeBook(
    M15_LAB_IDS.CTRL,
    'M15 Mirror Ctrl (Native A)',
    'Fresh $1k native Wallet A mirror · $100×3x · 0.12% RT · 8h TP1→BE · 4-layer ML + 15% SL cap · no extra veto (no margin/open cap or funding)',
    store.ctrl,
    store.ctrlDd
  );
  const veto = summarizeBook(
    M15_LAB_IDS.VETO,
    'M15 Veto ≥30% (Native A)',
    'Identical native Wallet A + vetoes new STRONG_SHORT/FLIP_SHORT when verified complete native -15% breadth ≥30%',
    store.veto,
    store.vetoDd,
    {
      vetoedEntries: s.vetoedEntries || 0,
      vetoedCtrlMatched: s.vetoedCtrlMatched || 0,
      vetoedSignalTicks: s.vetoedSignalTicks || 0,
      noVetoInvalidBreadthScans: s.noVetoInvalidBreadthScans || 0,
      noVetoInvalidShortCandidates: s.noVetoInvalidShortCandidates || 0,
      noVetoInvalidReasons: s.noVetoInvalidReasons || {},
      recentVetoEvents: (store.vetoEvents || []).slice(-25).reverse(),
      recentInvalidBreadthEvents: (store.invalidBreadthEvents || []).slice(-15).reverse(),
    }
  );
  return {
    name: store.name,
    initialized,
    startedAt: store.startedAt,
    lastRefreshAt: store.lastRefreshAt,
    lastProcessedScanMs: store.lastProcessedScanMs,
    lastSyncMs: store.lastSyncMs,
    config: store.config,
    comparison: {
      deltaEquityUsd: Number((veto.equity - ctrl.equity).toFixed(2)),
      deltaRoiPct: Number((veto.roiPct - ctrl.roiPct).toFixed(2)),
      exposureDiffPct: Number((veto.grossExposurePct - ctrl.grossExposurePct).toFixed(1)),
      ctrlOpenNotionalUsd: ctrl.openNotionalUsd,
      vetoOpenNotionalUsd: veto.openNotionalUsd,
      vetoedEntries: s.vetoedEntries || 0,
      vetoedCtrlMatched: s.vetoedCtrlMatched || 0,
      vetoedSignalTicks: s.vetoedSignalTicks || 0,
      duplicateScansSkipped: s.duplicateScansSkipped || 0,
      outOfOrderScansSkipped: s.outOfOrderScansSkipped || 0,
      syncCyclesApplied: s.syncCyclesApplied || 0,
      scansSeen: s.scansSeen || 0,
      validBreadthScans: s.validBreadthScans || 0,
      vetoActiveScans: s.vetoActiveScans || 0,
      noVetoInvalidBreadthScans: s.noVetoInvalidBreadthScans || 0,
      noVetoInvalidShortCandidates: s.noVetoInvalidShortCandidates || 0,
      noVetoInvalidReasons: s.noVetoInvalidReasons || {},
      lastGate: s.lastGate || null,
    },
    books: {
      [M15_LAB_IDS.CTRL]: ctrl,
      [M15_LAB_IDS.VETO]: veto,
    },
  };
}

/**
 * Serialized, idempotent, ordered scan ingestion.
 * ONLY automatic non-fallback `auto` scans initialize or advance the pair.
 */
export function recordShadowWalletAM15Scan({
  feed,
  results = [],
  nowMs = Date.now(),
  scanId = null,
  storePath = DEFAULT_STORE_PATH,
  maxQueueDepth = MAX_LOCK_QUEUE,
  monModelLoader = loadWalletAMonV2,
  breadthLoader = loadMarketBreadthFromCore25,
  telemetryFetcher = fetchSharedLiveTelemetry,
} = {}) {
  if (!feed || feed.isFallback === true || feed.source !== 'auto' || !Array.isArray(results) || !results.length) {
    return Promise.resolve({ skipped: true, reason: feed?.source === 'sim' ? 'SKIP_SIM' : (feed?.isFallback ? 'SKIP_FALLBACK' : (feed?.source !== 'auto' ? 'WAIT_FOR_AUTO_SOURCE' : 'EMPTY_RESULTS')) });
  }
  if (!Number.isFinite(nowMs)) {
    return Promise.resolve({ skipped: true, reason: 'INVALID_TIMESTAMP' });
  }
  const effectiveScanId = String(scanId || feed.scanId || `${feed.source}:${nowMs}`);

  return withStoreLock(storePath, async () => {
    const existing = await readJsonStoreSafe(storePath);
    const store = normalizeStore(existing, nowMs) || createEmptyM15LabStore(nowMs);

    // Idempotent duplicate scan guard
    if (store.processedScanIds.includes(effectiveScanId)) {
      store.stats.duplicateScansSkipped = (store.stats.duplicateScansSkipped || 0) + 1;
      return { skipped: true, reason: 'DUPLICATE_SCAN_ID', scanId: effectiveScanId };
    }
    // Strict monotonic ordering guard (never rewind state on delayed scan)
    if (store.lastProcessedScanMs !== null && nowMs < store.lastProcessedScanMs) {
      store.stats.outOfOrderScansSkipped = (store.stats.outOfOrderScansSkipped || 0) + 1;
      return { skipped: true, reason: 'OUT_OF_ORDER_SCAN', nowMs, lastProcessedScanMs: store.lastProcessedScanMs };
    }

    const unionOpen = [...(store.ctrl.openTrades || []), ...(store.veto.openTrades || [])];
    const [monModel, breadth, liveTelemetryBySym] = await Promise.all([
      monModelLoader(),
      breadthLoader(),
      unionOpen.length ? telemetryFetcher(unionOpen, nowMs) : Promise.resolve(new Map()),
    ]);

    const res = processScanIntoM15LabStore(store, {
      feed,
      results,
      nowMs,
      monModel,
      liveTelemetryBySym,
      flPct: breadth.flPct,
      brPct: breadth.brPct,
    });

    store.processedScanIds.push(effectiveScanId);
    if (store.processedScanIds.length > MAX_PROCESSED_SCAN_IDS) {
      store.processedScanIds = store.processedScanIds.slice(-MAX_PROCESSED_SCAN_IDS);
    }
    store.lastProcessedScanMs = nowMs;

    await writeJsonStoreAtomic(storePath, store);
    return { skipped: false, scanId: effectiveScanId, ...res };
  }, { maxQueueDepth });
}

/**
 * Single-owner background price/1m/ML grading for open trades (scheduled ONLY by `server.js`).
 * Runs inside the EXACT same per-store lock as `recordShadowWalletAM15Scan` so scan vs sync can
 * never lose updates, and rejects stale/out-of-order sync timestamps. NEVER emits `live_tape_v2_2` sync events!
 */
export function syncM15LabOpenPrices(storePath = DEFAULT_STORE_PATH, opts = {}) {
  const maxQueueDepth = opts.maxQueueDepth ?? MAX_LOCK_QUEUE;
  return withStoreLock(storePath, async () => {
    const existing = await readJsonStoreSafe(storePath);
    if (!existing) return { skipped: true, reason: 'NOT_INITIALIZED' };
    const store = normalizeStore(existing);
    const nowMs = opts.nowMs ?? Date.now();
    if ((store.lastProcessedScanMs !== null && nowMs < store.lastProcessedScanMs) || (store.lastSyncMs !== null && nowMs < store.lastSyncMs)) {
      return { skipped: true, reason: 'OUT_OF_ORDER_SYNC', nowMs };
    }
    const unionOpen = [...(store.ctrl.openTrades || []), ...(store.veto.openTrades || [])];
    if (!unionOpen.length) return { skipped: true, reason: 'NO_OPEN_TRADES' };

    try {
      const fetchFn = opts.fetchImpl || fetch;
      const [priceRes, monModel, breadth, liveTelemetryBySym] = await Promise.all([
        fetchFn(`${CONFIG.endpoints.binanceFuturesBase}/ticker/price`, { signal: AbortSignal.timeout(4500) }),
        opts.monModelLoader ? opts.monModelLoader() : loadWalletAMonV2(),
        opts.breadthLoader ? opts.breadthLoader() : loadMarketBreadthFromCore25(),
        opts.telemetryFetcher ? opts.telemetryFetcher(unionOpen, nowMs) : fetchSharedLiveTelemetry(unionOpen, nowMs),
      ]);
      if (!priceRes?.ok) return { skipped: true, reason: 'PRICE_FETCH_FAILED' };
      const all = await priceRes.json();
      if (!Array.isArray(all)) return { skipped: true, reason: 'INVALID_PRICE_PAYLOAD' };
      const priceMap = new Map(all.map((x) => [x.symbol, Number(x.price)]));
      const seen = new Set();
      const pseudoTokens = [];
      for (const t of unionOpen) {
        if (!t?.symbol || seen.has(t.symbol)) continue;
        seen.add(t.symbol);
        const bars = liveTelemetryBySym.get(t.symbol)?.bars1m;
        const barPx = Array.isArray(bars) && bars.length ? Number(bars.at(-1)?.[4] || 0) : 0;
        const px = barPx > 0 ? barPx : (priceMap.get(t.symbol) || t.lastPrice || 0);
        if (px > 0) pseudoTokens.push({ symbol: t.symbol, price: px });
      }
      if (!pseudoTokens.length) return { skipped: true, reason: 'NO_PRICES' };

      const commonOpts = { nowMs, enableMl: true, monModel, liveTelemetryBySym, flPct: breadth.flPct, brPct: breadth.brPct };
      const d1 = processScanIntoPaperStore(store.ctrl, pseudoTokens, commonOpts);
      const d2 = processScanIntoPaperStore(store.veto, pseudoTokens, commonOpts);
      store.lastSyncMs = nowMs;
      if (d1.closed > 0 || d1.priceUpdated > 0 || d2.closed > 0 || d2.priceUpdated > 0) {
        const c = buildPaperScorecard(store.ctrl, { startingBalance: START_BALANCE, positionMarginUsd: MARGIN_USD, leverage: LEVERAGE });
        const v = buildPaperScorecard(store.veto, { startingBalance: START_BALANCE, positionMarginUsd: MARGIN_USD, leverage: LEVERAGE });
        updateDrawdown(store.ctrlDd, c.wallet.equity);
        updateDrawdown(store.vetoDd, v.wallet.equity);
        store.lastRefreshAt = new Date(nowMs).toISOString();
        store.stats.syncCyclesApplied = (store.stats.syncCyclesApplied || 0) + 1;
        await writeJsonStoreAtomic(storePath, store);
      }
      return { skipped: false, ctrlDelta: d1, vetoDelta: d2 };
    } catch {
      return { skipped: true, reason: 'SYNC_ERROR' };
    }
  }, { maxQueueDepth });
}

/**
 * Strictly READ-ONLY scorecard getter for dashboard/API polling.
 * Zero disk writes, zero HTTP calls, zero lock contention with the background writer!
 */
export async function getWalletAM15LabScorecard(storePath = DEFAULT_STORE_PATH) {
  const existing = await readJsonStoreSafe(storePath);
  if (!existing) {
    return buildM15LabScorecard(createEmptyM15LabStore(), { initialized: false });
  }
  return buildM15LabScorecard(normalizeStore(existing), { initialized: true });
}
