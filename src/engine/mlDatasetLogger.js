/**
 * Append-Only Zero-Lookahead ML Dataset Harvester (Strictly Read-Only on Wallets)
 *
 * Persists structured JSONL training tables under `~/token_scanner_cache/ml_dataset/`:
 *   - `executions.jsonl` : Execution ML table predicting `P(maker fill in 30m)` & `adverseDriftBps`
 *                          from live `P1` `limitShadow.history` rows.
 *   - `trades.jsonl`     : Meta-Labeler table predicting `labelWin` / `labelSl` / `labelChop` / `netPnlPct`
 *                          from closed legs across all 8 `Wallet P1` sleeves.
 *   - `seen_ids.json`    : Deduplication registry so restarts never duplicate rotated rows.
 *   - `snapshot.json`    : Aggregate readiness metrics & counts (`readyForExecMl`, `readyForMetaMl`).
 *
 * Strictly enforces causality: rows where fill/exit timestamp precedes placed/entry timestamp
 * are rejected and counted under `skippedLookahead`.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readJsonStoreSafe, writeJsonStoreAtomic } from '../backtest/safeJsonStore.js';
import { loadP1Store, P1_SLEEVES } from '../backtest/shadowWalletPerpCvd.js';

export const DEFAULT_ML_DATASET_DIR = path.join(os.homedir(), 'token_scanner_cache', 'ml_dataset');
export const ML_MIN_ROWS_READY = 500;

function parseJsonl(raw) {
  if (!raw || !raw.trim()) return [];
  const rows = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      rows.push(JSON.parse(trimmed));
    } catch {
      // Ignore truncated partial trailing line safely
    }
  }
  return rows;
}

async function readJsonlFile(filePath) {
  try {
    return parseJsonl(await fs.readFile(filePath, 'utf8'));
  } catch (err) {
    if (err?.code === 'ENOENT') return [];
    throw err;
  }
}

async function appendJsonlRows(filePath, rows) {
  if (!rows.length) return;
  const payload = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
  await fs.appendFile(filePath, payload, 'utf8');
}

function numOrNull(v) {
  return Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null;
}

/**
 * Pure transformer: converts a settled `limitShadow` order into a zero-lookahead Execution ML row.
 * Returns null when invalid or violating causality (`filledAtMs < placedAtMs`).
 */
export function buildExecutionMlRow(ord) {
  if (!ord || !ord.id || !ord.symbol) return null;
  if (ord.status !== 'MAKER_FILL' && ord.status !== 'MARKET_FALLBACK') return null;
  const placedAtMs = Number(ord.placedAtMs);
  const filledAtMs = Number(ord.filledAtMs);
  if (!Number.isFinite(placedAtMs) || !Number.isFinite(filledAtMs) || placedAtMs <= 0) return null;
  if (filledAtMs < placedAtMs) return { __lookahead: true };

  const notionalUsd = Number(ord.notionalUsd || 0);
  const takerRefPrice = Number(ord.takerRefPrice || 0);
  const limitPrice = Number(ord.limitPrice || 0);
  const spreadBps = (takerRefPrice > 0 && limitPrice > 0)
    ? Number((((2 * Math.abs(takerRefPrice - limitPrice)) / takerRefPrice) * 10_000).toFixed(2))
    : null;
  const placedDate = new Date(placedAtMs);
  const takerFeeBps = Number(ord.takerFeeBps ?? 5);
  const makerFeeBps = Number(ord.makerFeeBps ?? 2);
  const adverseDriftBps = Number(ord.adverseDriftBps ?? 0);
  const savedBps = Number(ord.savedBps ?? 0);
  const savedUsd = Number(ord.savedUsd ?? 0);

  return {
    id: String(ord.id),
    tsPlaced: placedDate.toISOString(),
    symbol: String(ord.symbol),
    source: String(ord.source || 'gate'),
    side: String(ord.side || 'BUY').toUpperCase(),
    notionalUsd: Number(notionalUsd.toFixed(2)),
    logNotional: notionalUsd > 0 ? Number(Math.log10(notionalUsd).toFixed(4)) : null,
    limitPrice: limitPrice > 0 ? limitPrice : null,
    takerRefPrice: takerRefPrice > 0 ? takerRefPrice : null,
    spreadBps,
    takerImpactBps: Number(Number(ord.takerImpactBps ?? 0).toFixed(2)),
    placedHourUtc: placedDate.getUTCHours(),
    placedDowUtc: placedDate.getUTCDay(),
    feeDiffBps: Number((takerFeeBps - makerFeeBps).toFixed(2)),
    // Outcome labels (observed strictly at filledAtMs >= placedAtMs)
    status: ord.status,
    labelMakerFill: ord.status === 'MAKER_FILL' ? 1 : 0,
    adverseDriftBps: Number(adverseDriftBps.toFixed(2)),
    savedBps: Number(savedBps.toFixed(2)),
    savedUsd: Number(savedUsd.toFixed(4)),
    timeToFillSec: Number(((filledAtMs - placedAtMs) / 1000).toFixed(1))
  };
}

/**
 * Pure transformer: converts a closed `P1` trade into a zero-lookahead Meta-Labeler row.
 * Returns null when invalid or violating causality (`exitMs < entryMs`).
 */
export function buildTradeMlRow(c, sleeveId) {
  if (!c || !c.id || !c.symbol || !c.entryTime || !c.exitTime) return null;
  const entryMs = Date.parse(c.entryTime);
  const exitMs = Date.parse(c.exitTime);
  if (!Number.isFinite(entryMs) || !Number.isFinite(exitMs)) return null;
  if (exitMs < entryMs) return { __lookahead: true };

  const entryDate = new Date(entryMs);
  const netPnlUsd = Number(c.netPnlUsd ?? 0);
  const pricePnlUsd = Number(c.pricePnlUsd ?? 0);
  const fundingPnlUsd = Number(c.fundingPnlUsd ?? 0);
  const netPnlPct = Number(c.netPnlPct ?? 0);
  const exitReason = String(c.exitReason || 'UNKNOWN');

  return {
    id: String(c.id),
    sleeveId: String(sleeveId || c.sleeveId || 'UNKNOWN'),
    trancheId: numOrNull(c.trancheId),
    symbol: String(c.symbol),
    side: String(c.side || 'LONG').toUpperCase(),
    source: String(c.source || 'auto'),
    entryTime: entryDate.toISOString(),
    entryHourUtc: entryDate.getUTCHours(),
    entryDowUtc: entryDate.getUTCDay(),
    pcvdRank: numOrNull(c.pcvdRank),
    rv20Pct: numOrNull(c.rv20Pct),
    beta: numOrNull(c.beta),
    lsrAccount: numOrNull(c.lsrAccount),
    notionalUsd: numOrNull(c.notionalUsd),
    isBetaHedge: Boolean(c.isBetaHedge),
    // Outcome labels (observed strictly at exitTime >= entryTime)
    exitTime: new Date(exitMs).toISOString(),
    exitReason,
    netPnlPct: Number(netPnlPct.toFixed(4)),
    pricePnlUsd: Number(pricePnlUsd.toFixed(4)),
    fundingPnlUsd: Number(fundingPnlUsd.toFixed(4)),
    netPnlUsd: Number(netPnlUsd.toFixed(4)),
    labelWin: netPnlUsd > 0 ? 1 : 0,
    labelSl: exitReason === 'SL+60%' ? 1 : 0,
    labelChop: exitReason === 'CHOP_EXIT' ? 1 : 0,
    holdHours: Number(((exitMs - entryMs) / 3_600_000).toFixed(2))
  };
}

function summarizeDatasetRows(execRows, tradeRows, { nowMs, addedExec, addedTrades, skippedLookahead }) {
  const execCount = execRows.length;
  const execMakerFills = execRows.filter((r) => r.labelMakerFill === 1).length;
  const execFallbacks = execRows.filter((r) => r.labelMakerFill === 0);
  const sumSavedBps = execRows.reduce((s, r) => s + Number(r.savedBps || 0), 0);
  const sumDrift = execFallbacks.reduce((s, r) => s + Number(r.adverseDriftBps || 0), 0);

  const tradeCount = tradeRows.length;
  const tradeWins = tradeRows.filter((r) => r.labelWin === 1).length;
  const tradeSlCount = tradeRows.filter((r) => r.labelSl === 1).length;
  const tradeChopCount = tradeRows.filter((r) => r.labelChop === 1).length;
  const nowIso = new Date(nowMs).toISOString();

  return {
    ts: nowIso,
    lastHarvestAt: nowIso,
    minRowsReady: ML_MIN_ROWS_READY,
    execRows: execCount,
    execMakerFills,
    execMarketFallbacks: execFallbacks.length,
    execMakerRatePct: execCount > 0 ? Number(((execMakerFills / execCount) * 100).toFixed(1)) : null,
    avgSavedBps: execCount > 0 ? Number((sumSavedBps / execCount).toFixed(2)) : null,
    avgAdverseDriftBps: execFallbacks.length > 0 ? Number((sumDrift / execFallbacks.length).toFixed(2)) : null,
    tradeRows: tradeCount,
    tradeWins,
    tradeSlCount,
    tradeChopCount,
    tradeWinRatePct: tradeCount > 0 ? Number(((tradeWins / tradeCount) * 100).toFixed(1)) : null,
    readyForExecMl: execCount >= ML_MIN_ROWS_READY,
    readyForMetaMl: tradeCount >= ML_MIN_ROWS_READY,
    addedExec,
    addedTrades,
    skippedLookahead
  };
}

/**
 * Harvests newly settled `Lim30` orders and newly closed `P1` legs into append-only JSONL files.
 */
export async function harvestMlDataset({
  p1Store = null,
  outDir = DEFAULT_ML_DATASET_DIR,
  nowMs = Date.now()
} = {}) {
  await fs.mkdir(outDir, { recursive: true });
  const store = p1Store || await loadP1Store();

  const execPath = path.join(outDir, 'executions.jsonl');
  const tradesPath = path.join(outDir, 'trades.jsonl');
  const seenPath = path.join(outDir, 'seen_ids.json');
  const snapPath = path.join(outDir, 'snapshot.json');

  const seenRaw = await readJsonStoreSafe(seenPath).catch(() => null);
  const existingExecRows = await readJsonlFile(execPath);
  const existingTradeRows = await readJsonlFile(tradesPath);

  const seenExec = new Set([...(seenRaw?.execIds || []), ...existingExecRows.map((r) => r.id)]);
  const seenTrade = new Set([...(seenRaw?.tradeIds || []), ...existingTradeRows.map((r) => r.id)]);

  let skippedLookahead = 0;
  const newExecRows = [];
  const limHist = Array.isArray(store?.limitShadow?.history) ? store.limitShadow.history : [];
  for (const ord of limHist) {
    if (!ord?.id || seenExec.has(String(ord.id))) continue;
    const row = buildExecutionMlRow(ord);
    if (!row) continue;
    if (row.__lookahead) { skippedLookahead++; continue; }
    seenExec.add(row.id);
    newExecRows.push(row);
  }

  const newTradeRows = [];
  const sleevesObj = store?.sleeves || {};
  const sleeveIds = [...new Set([...P1_SLEEVES, ...Object.keys(sleevesObj)])];
  for (const sleeveId of sleeveIds) {
    const closedLog = Array.isArray(sleevesObj[sleeveId]?.closedLog) ? sleevesObj[sleeveId].closedLog : [];
    for (const c of closedLog) {
      if (!c?.id || seenTrade.has(String(c.id))) continue;
      const row = buildTradeMlRow(c, sleeveId);
      if (!row) continue;
      if (row.__lookahead) { skippedLookahead++; continue; }
      seenTrade.add(row.id);
      newTradeRows.push(row);
    }
  }

  // Chronological append order (oldest new item first)
  newExecRows.sort((a, b) => Date.parse(a.tsPlaced) - Date.parse(b.tsPlaced));
  newTradeRows.sort((a, b) => Date.parse(a.exitTime) - Date.parse(b.exitTime));

  await appendJsonlRows(execPath, newExecRows);
  await appendJsonlRows(tradesPath, newTradeRows);

  const allExec = [...existingExecRows, ...newExecRows];
  const allTrades = [...existingTradeRows, ...newTradeRows];
  const snapshot = summarizeDatasetRows(allExec, allTrades, {
    nowMs,
    addedExec: newExecRows.length,
    addedTrades: newTradeRows.length,
    skippedLookahead
  });

  await writeJsonStoreAtomic(seenPath, {
    updatedAt: snapshot.ts,
    execIds: [...seenExec],
    tradeIds: [...seenTrade]
  });
  await writeJsonStoreAtomic(snapPath, snapshot);

  return snapshot;
}

/**
 * Returns `snapshot.json` plus the last 5 rows of each JSONL table for `/api/ml/dataset`.
 */
export async function getMlDatasetSnapshot(outDir = DEFAULT_ML_DATASET_DIR) {
  const snapPath = path.join(outDir, 'snapshot.json');
  const execPath = path.join(outDir, 'executions.jsonl');
  const tradesPath = path.join(outDir, 'trades.jsonl');

  const [snap, execRows, tradeRows] = await Promise.all([
    readJsonStoreSafe(snapPath).catch(() => null),
    readJsonlFile(execPath),
    readJsonlFile(tradesPath)
  ]);

  const base = snap || summarizeDatasetRows(execRows, tradeRows, {
    nowMs: Date.now(),
    addedExec: 0,
    addedTrades: 0,
    skippedLookahead: 0
  });

  return {
    ...base,
    recentExecutions: execRows.slice(-5).reverse(),
    recentTrades: tradeRows.slice(-5).reverse()
  };
}
