/**
 * Append-Only Zero-Lookahead ML Dataset Harvester (Strictly Read-Only on Wallets)
 *
 * Persists structured JSONL training tables under `~/token_scanner_cache/ml_dataset/`:
 *   - `executions.jsonl`       : Pure `Lim30` orders predicting `P(maker fill in 30m)` & `adverseDriftBps`
 *   - `repeg_executions.jsonl` : Side-by-side `REPEG 30+30m` orders with honest drift vs `takerRefPrice`
 *   - `trades.jsonl`           : Closed legs across all `Wallet P1` sleeves (`labelWin`, `labelSl`, `labelChop`)
 *   - `candidates.jsonl`       : Daily candidate L2 snapshots (`spread`, `depth`, `OBI1`) paired strictly
 *                                later with realized `+24h` & `+72h` venue-pinned forward returns + `slHit24h`
 *   - `pending_candidates.json`: Open candidate snapshots awaiting `+72h` maturation (zero lookahead!)
 *   - `seen_ids.json`          : Deduplication registry across restarts and log rotations
 *   - `snapshot.json`          : Aggregate counts & readiness (`readyForExecMl`, `readyForMetaMl`)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readJsonStoreSafe, writeJsonStoreAtomic } from '../backtest/safeJsonStore.js';
import { loadP1Store, P1_SLEEVES } from '../backtest/shadowWalletPerpCvd.js';

export const DEFAULT_ML_DATASET_DIR = path.join(os.homedir(), 'token_scanner_cache', 'ml_dataset');
export const ML_MIN_ROWS_READY = 500;
const HOUR_MS = 3_600_000;

function parseJsonl(raw) {
  if (!raw || !raw.trim()) return [];
  const rows = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try { rows.push(JSON.parse(trimmed)); } catch {}
  }
  return rows;
}

async function readJsonlFile(filePath) {
  try { return parseJsonl(await fs.readFile(filePath, 'utf8')); }
  catch (err) { if (err?.code === 'ENOENT') return []; throw err; }
}

async function appendJsonlRows(filePath, rows) {
  if (!rows.length) return;
  await fs.appendFile(filePath, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
}

function numOrNull(v) {
  return Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null;
}

/**
 * Pure transformer: converts a settled shadow order (`MAKER_FILL`, `PARTIAL_MAKER_FALLBACK`,
 * `MARKET_FALLBACK`) into a zero-lookahead ML row.
 */
export function buildExecutionMlRow(ord) {
  if (!ord || !ord.id || !ord.symbol) return null;
  if (ord.status !== 'MAKER_FILL' && ord.status !== 'MARKET_FALLBACK' && ord.status !== 'PARTIAL_MAKER_FALLBACK') return null;
  const placedAtMs = Number(ord.placedAtMs);
  const filledAtMs = Number(ord.filledAtMs);
  if (!Number.isFinite(placedAtMs) || !Number.isFinite(filledAtMs) || placedAtMs <= 0) return null;
  if (filledAtMs < placedAtMs) return { __lookahead: true };

  const notionalUsd = Number(ord.notionalUsd || 0);
  const takerRefPrice = Number(ord.takerRefPrice || 0);
  const limitPrice = Number(ord.limitPrice || 0);
  const isBuy = String(ord.side || 'BUY').toUpperCase() !== 'SELL' && String(ord.side || 'BUY').toUpperCase() !== 'SHORT';
  const wasRepegged = Number(ord.repegCount || 0) > 0;
  // Strictly use initial pre-repeg limit/spread — NEVER copy post-repeg limitPrice into initLimitPrice!
  const rawInitLim = Number(ord.initLimitPrice) > 0
    ? Number(ord.initLimitPrice)
    : (!wasRepegged && limitPrice > 0 ? limitPrice : 0);
  const initCrossedRef = rawInitLim > 0 && takerRefPrice > 0 && (isBuy ? rawInitLim > takerRefPrice : rawInitLim < takerRefPrice);
  const initLimitPrice = initCrossedRef && wasRepegged ? 0 : rawInitLim;
  const spreadBps = Number.isFinite(Number(ord.initSpreadBps)) && ord.initSpreadBps !== null && Number(ord.initSpreadBps) >= 0 && !(wasRepegged && initCrossedRef)
    ? Number(Number(ord.initSpreadBps).toFixed(2))
    : ((takerRefPrice > 0 && initLimitPrice > 0 && !(isBuy ? initLimitPrice > takerRefPrice : initLimitPrice < takerRefPrice))
      ? Number((((2 * Math.abs(takerRefPrice - initLimitPrice)) / takerRefPrice) * 10_000).toFixed(2))
      : null);
  const placedDate = new Date(placedAtMs);
  const takerFeeBps = Number(ord.takerFeeBps ?? 5);
  const makerFeeBps = Number(ord.makerFeeBps ?? 2);

  return {
    id: String(ord.id),
    tsPlaced: placedDate.toISOString(),
    symbol: String(ord.symbol),
    source: String(ord.source || 'gate'),
    side: String(ord.side || 'BUY').toUpperCase(),
    notionalUsd: Number(notionalUsd.toFixed(2)),
    logNotional: notionalUsd > 0 ? Number(Math.log10(notionalUsd).toFixed(4)) : null,
    initLimitPrice: initLimitPrice > 0 ? initLimitPrice : null,
    limitPrice: limitPrice > 0 ? limitPrice : null,
    takerRefPrice: takerRefPrice > 0 ? takerRefPrice : null,
    spreadBps,
    takerImpactBps: Number(Number(ord.takerImpactBps ?? 0).toFixed(2)),
    passiveOffsetBps: Number(ord.passiveOffsetBps ?? 0),
    obi1: numOrNull(ord.obi1),
    depth1PctUsd: numOrNull(ord.depth1PctUsd),
    logDepth1Usd: Number(ord.depth1PctUsd) > 0 ? Number(Math.log10(Number(ord.depth1PctUsd)).toFixed(4)) : null,
    rv20Pct: numOrNull(ord.rv20Pct),
    fundingRateBps: numOrNull(ord.fundingRateBps),
    sorExMexcVenue: ord.sorExMexcVenue || null,
    sorSaved10kBps: numOrNull(ord.sorSaved10kBps),
    quoteAgeMs: numOrNull(ord.quoteAgeMs),
    venueMidSpreadPct: numOrNull(ord.venueMidSpreadPct),
    change24hPct: numOrNull(ord.change24hPct),
    liqGrade: ord.liqGrade || null,
    touchCount: Number(ord.touchCount ?? 0),
    repegMax: Number(ord.repegMax ?? 0),
    repegCount: Number(ord.repegCount ?? 0),
    placedHourUtc: placedDate.getUTCHours(),
    placedDowUtc: placedDate.getUTCDay(),
    feeDiffBps: Number((takerFeeBps - makerFeeBps).toFixed(2)),
    status: ord.status,
    labelMakerFill: ord.status === 'MAKER_FILL' ? 1 : 0,
    makerFillFrac: notionalUsd > 0 && Number.isFinite(Number(ord.filledMakerUsd))
      ? Number(Math.max(0, Math.min(1, Number(ord.filledMakerUsd) / notionalUsd)).toFixed(4))
      : (ord.status === 'MAKER_FILL' ? 1 : 0),
    filledMakerUsd: numOrNull(ord.filledMakerUsd),
    cumThroughVolUsd: numOrNull(ord.cumThroughVolUsd),
    queueAheadInitUsd: numOrNull(ord.queueAheadInitUsd),
    queueAheadRemainingUsd: numOrNull(ord.queueAheadRemainingUsd),
    adverseDriftBps: Number(Number(ord.adverseDriftBps ?? 0).toFixed(2)),
    savedBps: Number(Number(ord.savedBps ?? 0).toFixed(2)),
    savedUsd: Number(Number(ord.savedUsd ?? 0).toFixed(4)),
    timeToFillSec: Number(((filledAtMs - placedAtMs) / 1000).toFixed(1))
  };
}

/**
 * Pure transformer: converts a closed `P1` trade into a zero-lookahead Meta-Labeler row.
 */
export function buildTradeMlRow(c, sleeveId) {
  if (!c || !c.id || !c.symbol || !c.entryTime || !c.exitTime) return null;
  const entryMs = Date.parse(c.entryTime);
  const exitMs = Date.parse(c.exitTime);
  if (!Number.isFinite(entryMs) || !Number.isFinite(exitMs)) return null;
  if (exitMs < entryMs) return { __lookahead: true };

  const entryDate = new Date(entryMs);
  const netPnlUsd = Number(c.netPnlUsd ?? 0);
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
    exitTime: new Date(exitMs).toISOString(),
    exitReason,
    netPnlPct: Number(Number(c.netPnlPct ?? 0).toFixed(4)),
    pricePnlUsd: Number(Number(c.pricePnlUsd ?? 0).toFixed(4)),
    fundingPnlUsd: Number(Number(c.fundingPnlUsd ?? 0).toFixed(4)),
    netPnlUsd: Number(netPnlUsd.toFixed(4)),
    labelWin: netPnlUsd > 0 ? 1 : 0,
    labelSl: /^SL\+/.test(exitReason) ? 1 : 0,
    labelChop: exitReason === 'CHOP_EXIT' ? 1 : 0,
    holdHours: Number(((exitMs - entryMs) / HOUR_MS).toFixed(2))
  };
}

/**
 * Pure helper: extracts live venue-pinned prices from open `P1` legs (zero external API calls).
 */
export function buildLivePriceMapFromP1(p1Store) {
  const byVenue = {};
  const bySym = {};
  for (const id of Object.keys(p1Store?.sleeves || {})) {
    const sl = p1Store.sleeves[id];
    for (const tr of sl?.tranches || []) {
      if (!tr?.active) continue;
      for (const l of tr?.legs || []) {
        const px = Number(l?.livePrice || 0);
        if (l?.stopped || !(px > 0) || !l?.symbol) continue;
        const src = l.source || 'auto';
        byVenue[`${l.symbol}:${src}`] = px;
        if (!bySym[l.symbol]) bySym[l.symbol] = px;
      }
    }
  }
  return { byVenue, bySym };
}

/**
 * Pure candidate-snapshot updater: records new once-per-coin-day L2 snapshots and matures
 * pending snapshots strictly at `+24h` and `+72h` (zero lookahead!).
 */
export function stepPendingCandidates(pendingList, p1Store, nowMs) {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const { byVenue, bySym } = buildLivePriceMapFromP1(p1Store);
  const execBySym = p1Store?.lastExecTelemetry?.bySymbol || {};
  const existingIds = new Set(pendingList.map((p) => p.id));

  // Snapshot unique active legs from flagship sleeves once per coin-day
  const sourceSleeves = ['P1_CLV_7T_V2', 'P1_FAST_3T_V2', 'P1_CARRY_1_45', 'P1_CLV_BLEND', 'P1_FAST_Q10_3T_CLV', 'P1_HYB_GATESPOT'];
  for (const sid of sourceSleeves) {
    const sl = p1Store?.sleeves?.[sid];
    for (const tr of sl?.tranches || []) {
      if (!tr?.active) continue;
      for (const l of tr?.legs || []) {
        if (l?.stopped || !l?.symbol || !(Number(l.livePrice) > 0)) continue;
        const src = l.source || 'gate';
        const cid = `${day}:${l.symbol}:${l.side}:${src}`;
        if (existingIds.has(cid)) continue;
        const ex = execBySym[l.symbol] || {};
        const d1 = (Number(ex.bidDepth1PctUsd || 0) + Number(ex.askDepth1PctUsd || 0));
        const obi1 = d1 > 0 ? Number((((Number(ex.bidDepth1PctUsd || 0) - Number(ex.askDepth1PctUsd || 0)) / d1)).toFixed(4)) : null;
        existingIds.add(cid);
        pendingList.push({
          id: cid,
          tsSnapshot: nowMs,
          day,
          symbol: l.symbol,
          source: src,
          side: l.side,
          snapPrice: Number(l.livePrice),
          pcvdRank: numOrNull(l.pcvdRank),
          rv20Pct: numOrNull(l.rv20Pct),
          beta: numOrNull(l.beta),
          lsrAccount: numOrNull(l.lsrAccount),
          notionalUsd: numOrNull(l.notionalUsd),
          spreadBps: numOrNull(ex.spreadBps),
          depth1PctUsd: d1 > 0 ? Math.round(d1) : null,
          obi1,
          maxSafe20bpUsd: numOrNull(ex.maxSafeOrder20bpUsd),
          impact100kBps: numOrNull(ex.impact100kBps),
          limitSavingsBps: numOrNull(ex.estLimitSavingsBps),
          liquidityGrade: ex.liquidityGrade || null,
          price24h: null,
          price72h: null,
          slHit24h: false
        });
      }
    }
  }

  const stillPending = [];
  const matured = [];
  for (const p of pendingList) {
    const px = byVenue[`${p.symbol}:${p.source}`] || bySym[p.symbol] || null;
    const ageH = (nowMs - p.tsSnapshot) / HOUR_MS;
    if (px && ageH >= 24 && p.price24h == null) {
      p.price24h = px;
      const advMove = p.side === 'SHORT' ? (px / p.snapPrice - 1) : (1 - px / p.snapPrice);
      if (p.side === 'SHORT' && advMove >= 0.60) p.slHit24h = true;
    }
    if (px && ageH >= 72) {
      p.price72h = px;
      const dir = p.side === 'SHORT' ? -1 : 1;
      const r24 = p.price24h != null ? dir * (p.price24h / p.snapPrice - 1) * 100 : null;
      const r72 = dir * (px / p.snapPrice - 1) * 100;
      matured.push({
        id: p.id,
        tsSnapshot: new Date(p.tsSnapshot).toISOString(),
        tsMatured: new Date(nowMs).toISOString(),
        day: p.day,
        symbol: p.symbol,
        source: p.source,
        side: p.side,
        snapPrice: p.snapPrice,
        pcvdRank: p.pcvdRank,
        rv20Pct: p.rv20Pct,
        beta: p.beta,
        lsrAccount: p.lsrAccount,
        notionalUsd: p.notionalUsd,
        spreadBps: p.spreadBps,
        depth1PctUsd: p.depth1PctUsd,
        obi1: p.obi1,
        maxSafe20bpUsd: p.maxSafe20bpUsd,
        impact100kBps: p.impact100kBps,
        limitSavingsBps: p.limitSavingsBps,
        liquidityGrade: p.liquidityGrade,
        fwd24hPct: r24 != null ? Number(r24.toFixed(3)) : null,
        fwd72hPct: Number(r72.toFixed(3)),
        labelUp24h: r24 != null ? (r24 > 0 ? 1 : 0) : null,
        labelUp72h: r72 > 0 ? 1 : 0,
        slHit24h: p.slHit24h ? 1 : 0
      });
    } else if (ageH <= 14 * 24) {
      stillPending.push(p);
    }
  }
  return { stillPending, matured };
}

function summarizeDatasetRows(execRows, repegRows, sorRepegRows, passive5Rows, queueRows, queueExmRows, queue10kRows, tradeRows, candRows, pendingCount, { nowMs, addedExec, addedRepeg, addedSorRepeg = 0, addedPassive5 = 0, addedQueue = 0, addedQueueExm = 0, addedQueue10k = 0, addedTrades, addedCands, skippedLookahead }) {
  const execCount = execRows.length;
  const execMakerFills = execRows.filter((r) => r.labelMakerFill === 1).length;
  const execFallbacks = execRows.filter((r) => r.labelMakerFill === 0);
  const sumSavedBps = execRows.reduce((s, r) => s + Number(r.savedBps || 0), 0);
  const sumDrift = execFallbacks.reduce((s, r) => s + Number(r.adverseDriftBps || 0), 0);

  const briefExec = (rows) => {
    const n = rows.length;
    const f = rows.filter((r) => r.labelMakerFill === 1).length;
    const sm = rows.reduce((s, r) => s + Number(r.savedBps || 0), 0);
    return {
      rows: n,
      makerRatePct: n > 0 ? Number(((f / n) * 100).toFixed(1)) : null,
      avgSavedBps: n > 0 ? Number((sm / n).toFixed(2)) : null
    };
  };
  const repegB = briefExec(repegRows);
  const sorRpgB = briefExec(sorRepegRows);
  const pass5B = briefExec(passive5Rows);
  const queueB = briefExec(queueRows);
  const queueExmB = briefExec(queueExmRows);
  const queue10kB = briefExec(queue10kRows);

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
    repegExecRows: repegB.rows,
    repegMakerRatePct: repegB.makerRatePct,
    repegAvgSavedBps: repegB.avgSavedBps,
    sorRepegExecRows: sorRpgB.rows,
    sorRepegMakerRatePct: sorRpgB.makerRatePct,
    sorRepegAvgSavedBps: sorRpgB.avgSavedBps,
    passive5ExecRows: pass5B.rows,
    passive5MakerRatePct: pass5B.makerRatePct,
    passive5AvgSavedBps: pass5B.avgSavedBps,
    queueExecRows: queueB.rows,
    queueMakerRatePct: queueB.makerRatePct,
    queueAvgSavedBps: queueB.avgSavedBps,
    queueExMexcExecRows: queueExmB.rows,
    queueExMexcMakerRatePct: queueExmB.makerRatePct,
    queueExMexcAvgSavedBps: queueExmB.avgSavedBps,
    queue10kExecRows: queue10kB.rows,
    queue10kMakerRatePct: queue10kB.makerRatePct,
    queue10kAvgSavedBps: queue10kB.avgSavedBps,
    tradeRows: tradeCount,
    tradeWins,
    tradeSlCount,
    tradeChopCount,
    tradeWinRatePct: tradeCount > 0 ? Number(((tradeWins / tradeCount) * 100).toFixed(1)) : null,
    candidateRows: candRows.length,
    pendingCandidates: pendingCount,
    readyForExecMl: execCount >= ML_MIN_ROWS_READY,
    readyForMetaMl: (tradeCount >= ML_MIN_ROWS_READY) || (candRows.length >= ML_MIN_ROWS_READY),
    addedExec,
    addedRepeg,
    addedSorRepeg,
    addedPassive5,
    addedQueue,
    addedQueueExm,
    addedQueue10k,
    addedTrades,
    addedCands,
    skippedLookahead
  };
}

/**
 * Harvests `Lim30`, `REPEG 30+30m`, `SOR+REPEG`, `P5+5bp`, closed `P1` legs, and candidate L2 rows.
 */
export async function harvestMlDataset({
  p1Store = null,
  outDir = DEFAULT_ML_DATASET_DIR,
  nowMs = Date.now()
} = {}) {
  await fs.mkdir(outDir, { recursive: true });
  const store = p1Store || await loadP1Store();

  const execPath = path.join(outDir, 'executions.jsonl');
  const repegPath = path.join(outDir, 'repeg_executions.jsonl');
  const sorRepegPath = path.join(outDir, 'sor_repeg_executions.jsonl');
  const passive5Path = path.join(outDir, 'passive5_executions.jsonl');
  const queuePath = path.join(outDir, 'queue_executions.jsonl');
  const queueExmPath = path.join(outDir, 'queue_exmexc_executions.jsonl');
  const queue10kPath = path.join(outDir, 'queue_10k_executions.jsonl');
  const tradesPath = path.join(outDir, 'trades.jsonl');
  const candPath = path.join(outDir, 'candidates.jsonl');
  const pendingPath = path.join(outDir, 'pending_candidates.json');
  const seenPath = path.join(outDir, 'seen_ids.json');
  const snapPath = path.join(outDir, 'snapshot.json');

  const [seenRaw, pendingRaw, existingExec, existingRepeg, existingSorRepeg, existingPass5, existingQueue, existingQueueExm, existingQueue10k, existingTrades, existingCands] = await Promise.all([
    readJsonStoreSafe(seenPath).catch(() => null),
    readJsonStoreSafe(pendingPath).catch(() => null),
    readJsonlFile(execPath),
    readJsonlFile(repegPath),
    readJsonlFile(sorRepegPath),
    readJsonlFile(passive5Path),
    readJsonlFile(queuePath),
    readJsonlFile(queueExmPath),
    readJsonlFile(queue10kPath),
    readJsonlFile(tradesPath),
    readJsonlFile(candPath)
  ]);

  const seenExec = new Set([...(seenRaw?.execIds || []), ...existingExec.map((r) => r.id)]);
  const seenRepeg = new Set([...(seenRaw?.repegIds || []), ...existingRepeg.map((r) => r.id)]);
  const seenSorRepeg = new Set([...(seenRaw?.sorRepegIds || []), ...existingSorRepeg.map((r) => r.id)]);
  const seenPass5 = new Set([...(seenRaw?.passive5Ids || []), ...existingPass5.map((r) => r.id)]);
  const seenQueue = new Set([...(seenRaw?.queueIds || []), ...existingQueue.map((r) => r.id)]);
  const seenQueueExm = new Set([...(seenRaw?.queueExmIds || []), ...existingQueueExm.map((r) => r.id)]);
  const seenQueue10k = new Set([...(seenRaw?.queue10kIds || []), ...existingQueue10k.map((r) => r.id)]);
  const seenTrade = new Set([...(seenRaw?.tradeIds || []), ...existingTrades.map((r) => r.id)]);
  const seenCand = new Set([...(seenRaw?.candIds || []), ...existingCands.map((r) => r.id)]);

  let skippedLookahead = 0;
  const harvestExecList = (hist, seen) => {
    const out = [];
    for (const ord of Array.isArray(hist) ? hist : []) {
      if (!ord?.id || seen.has(String(ord.id))) continue;
      const row = buildExecutionMlRow(ord);
      if (!row) continue;
      if (row.__lookahead) { skippedLookahead++; continue; }
      seen.add(row.id);
      out.push(row);
    }
    out.sort((a, b) => Date.parse(a.tsPlaced) - Date.parse(b.tsPlaced));
    return out;
  };
  const newExec = harvestExecList(store?.limitShadow?.history, seenExec);
  const newRepeg = harvestExecList(store?.limitRepegShadow?.history, seenRepeg);
  const newSorRepeg = harvestExecList(store?.limitSorRepegShadow?.history, seenSorRepeg);
  const newPass5 = harvestExecList(store?.limitPassive5Shadow?.history, seenPass5);
  const newQueue = harvestExecList(store?.limitQueueShadow?.history, seenQueue);
  const newQueueExm = harvestExecList(store?.limitQueueExMexcShadow?.history, seenQueueExm);
  const newQueue10k = harvestExecList(store?.limitQueue10kShadow?.history, seenQueue10k);

  const newTrades = [];
  const sleevesObj = store?.sleeves || {};
  for (const sleeveId of [...new Set([...P1_SLEEVES, ...Object.keys(sleevesObj)])]) {
    for (const c of Array.isArray(sleevesObj[sleeveId]?.closedLog) ? sleevesObj[sleeveId].closedLog : []) {
      if (!c?.id || seenTrade.has(String(c.id))) continue;
      const row = buildTradeMlRow(c, sleeveId);
      if (!row) continue;
      if (row.__lookahead) { skippedLookahead++; continue; }
      seenTrade.add(row.id);
      newTrades.push(row);
    }
  }
  newTrades.sort((a, b) => Date.parse(a.exitTime) - Date.parse(b.exitTime));

  const pendArr = Array.isArray(pendingRaw?.items) ? pendingRaw.items : [];
  const { stillPending, matured } = stepPendingCandidates(pendArr, store, nowMs);
  const newCands = matured.filter((c) => !seenCand.has(c.id));
  for (const c of newCands) seenCand.add(c.id);

  await Promise.all([
    appendJsonlRows(execPath, newExec),
    appendJsonlRows(repegPath, newRepeg),
    appendJsonlRows(sorRepegPath, newSorRepeg),
    appendJsonlRows(passive5Path, newPass5),
    appendJsonlRows(queuePath, newQueue),
    appendJsonlRows(queueExmPath, newQueueExm),
    appendJsonlRows(queue10kPath, newQueue10k),
    appendJsonlRows(tradesPath, newTrades),
    appendJsonlRows(candPath, newCands)
  ]);

  const snapshot = summarizeDatasetRows(
    [...existingExec, ...newExec],
    [...existingRepeg, ...newRepeg],
    [...existingSorRepeg, ...newSorRepeg],
    [...existingPass5, ...newPass5],
    [...existingQueue, ...newQueue],
    [...existingQueueExm, ...newQueueExm],
    [...existingQueue10k, ...newQueue10k],
    [...existingTrades, ...newTrades],
    [...existingCands, ...newCands],
    stillPending.length,
    {
      nowMs,
      addedExec: newExec.length,
      addedRepeg: newRepeg.length,
      addedSorRepeg: newSorRepeg.length,
      addedPassive5: newPass5.length,
      addedQueue: newQueue.length,
      addedQueueExm: newQueueExm.length,
      addedQueue10k: newQueue10k.length,
      addedTrades: newTrades.length,
      addedCands: newCands.length,
      skippedLookahead
    }
  );

  await Promise.all([
    writeJsonStoreAtomic(pendingPath, { updatedAt: snapshot.ts, items: stillPending }),
    writeJsonStoreAtomic(seenPath, {
      updatedAt: snapshot.ts,
      execIds: [...seenExec],
      repegIds: [...seenRepeg],
      sorRepegIds: [...seenSorRepeg],
      passive5Ids: [...seenPass5],
      queueIds: [...seenQueue],
      queueExmIds: [...seenQueueExm],
      queue10kIds: [...seenQueue10k],
      tradeIds: [...seenTrade],
      candIds: [...seenCand]
    }),
    writeJsonStoreAtomic(snapPath, snapshot)
  ]);
  return snapshot;
}

/**
 * Deduplicates cross-sleeve copies of identical orders (`symbol|side|minute`) and reports
 * honest mean + median + P95 drift so one duplicated outlier cannot distort live audit health.
 */
export function summarizeUniqueExecutionRows(rows = []) {
  const seen = new Set();
  const uniq = [];
  for (const r of rows || []) {
    if (!r || !r.symbol || (r.status !== 'MAKER_FILL' && r.status !== 'MARKET_FALLBACK' && r.status !== 'PARTIAL_MAKER_FALLBACK')) continue;
    const minSlot = Math.floor(Date.parse(r.tsPlaced || '') / 60_000);
    const key = `${r.symbol}|${r.side}|${Number.isFinite(minSlot) ? minSlot : r.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniq.push(r);
  }
  const med = (arr) => {
    const s = arr.filter(Number.isFinite).sort((a, b) => a - b);
    if (!s.length) return null;
    const m = s.length >> 1;
    return Number((s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m])).toFixed(2));
  };
  const makerFills = uniq.filter((r) => r.status === 'MAKER_FILL').length;
  const saved = uniq.map((r) => Number(r.savedBps)).filter(Number.isFinite);
  const drifts = uniq.filter((r) => r.status === 'MARKET_FALLBACK').map((r) => Number(r.adverseDriftBps)).filter(Number.isFinite).sort((a, b) => a - b);
  return {
    rawCount: (rows || []).length,
    uniqueCount: uniq.length,
    uniqueMakerFills: makerFills,
    uniqueMakerPct: uniq.length ? Number(((makerFills / uniq.length) * 100).toFixed(1)) : null,
    meanSavedBps: saved.length ? Number((saved.reduce((a, b) => a + b, 0) / saved.length).toFixed(2)) : null,
    medianSavedBps: med(saved),
    maxFallbackDriftBps: drifts.length ? Number(drifts[drifts.length - 1].toFixed(2)) : 0
  };
}

/**
 * Returns `snapshot.json` plus the last 5 rows of each ML table for `/api/ml/dataset`.
 */
export async function getMlDatasetSnapshot(outDir = DEFAULT_ML_DATASET_DIR) {
  const [snap, pendingRaw, execRows, repegRows, sorRepegRows, passive5Rows, queueRows, queueExmRows, queue10kRows, tradeRows, candRows] = await Promise.all([
    readJsonStoreSafe(path.join(outDir, 'snapshot.json')).catch(() => null),
    readJsonStoreSafe(path.join(outDir, 'pending_candidates.json')).catch(() => null),
    readJsonlFile(path.join(outDir, 'executions.jsonl')),
    readJsonlFile(path.join(outDir, 'repeg_executions.jsonl')),
    readJsonlFile(path.join(outDir, 'sor_repeg_executions.jsonl')),
    readJsonlFile(path.join(outDir, 'passive5_executions.jsonl')),
    readJsonlFile(path.join(outDir, 'queue_executions.jsonl')),
    readJsonlFile(path.join(outDir, 'queue_exmexc_executions.jsonl')),
    readJsonlFile(path.join(outDir, 'queue_10k_executions.jsonl')),
    readJsonlFile(path.join(outDir, 'trades.jsonl')),
    readJsonlFile(path.join(outDir, 'candidates.jsonl'))
  ]);

  const computed = summarizeDatasetRows(
    execRows, repegRows, sorRepegRows, passive5Rows, queueRows, queueExmRows, queue10kRows, tradeRows, candRows, pendingRaw?.items?.length || 0,
    { nowMs: Date.now(), addedExec: 0, addedRepeg: 0, addedSorRepeg: 0, addedPassive5: 0, addedQueue: 0, addedQueueExm: 0, addedQueue10k: 0, addedTrades: 0, addedCands: 0, skippedLookahead: 0 }
  );
  const base = snap
    ? {
        ...computed,
        ...snap,
        sorRepegExecRows: snap.sorRepegExecRows ?? computed.sorRepegExecRows,
        sorRepegMakerRatePct: snap.sorRepegMakerRatePct ?? computed.sorRepegMakerRatePct,
        sorRepegAvgSavedBps: snap.sorRepegAvgSavedBps ?? computed.sorRepegAvgSavedBps,
        passive5ExecRows: snap.passive5ExecRows ?? computed.passive5ExecRows,
        passive5MakerRatePct: snap.passive5MakerRatePct ?? computed.passive5MakerRatePct,
        passive5AvgSavedBps: snap.passive5AvgSavedBps ?? computed.passive5AvgSavedBps,
        queueExecRows: snap.queueExecRows ?? computed.queueExecRows,
        queueMakerRatePct: snap.queueMakerRatePct ?? computed.queueMakerRatePct,
        queueAvgSavedBps: snap.queueAvgSavedBps ?? computed.queueAvgSavedBps,
        queueExMexcExecRows: snap.queueExMexcExecRows ?? computed.queueExMexcExecRows,
        queueExMexcMakerRatePct: snap.queueExMexcMakerRatePct ?? computed.queueExMexcMakerRatePct,
        queueExMexcAvgSavedBps: snap.queueExMexcAvgSavedBps ?? computed.queueExMexcAvgSavedBps,
        queue10kExecRows: snap.queue10kExecRows ?? computed.queue10kExecRows,
        queue10kMakerRatePct: snap.queue10kMakerRatePct ?? computed.queue10kMakerRatePct,
        queue10kAvgSavedBps: snap.queue10kAvgSavedBps ?? computed.queue10kAvgSavedBps
      }
    : computed;
  return {
    ...base,
    execUniqueStats: summarizeUniqueExecutionRows(execRows),
    repegUniqueStats: summarizeUniqueExecutionRows(repegRows),
    sorRepegUniqueStats: summarizeUniqueExecutionRows(sorRepegRows),
    passive5UniqueStats: summarizeUniqueExecutionRows(passive5Rows),
    queueUniqueStats: summarizeUniqueExecutionRows(queueRows),
    queueExMexcUniqueStats: summarizeUniqueExecutionRows(queueExmRows),
    queue10kUniqueStats: summarizeUniqueExecutionRows(queue10kRows),
    recentExecutions: execRows.slice(-5).reverse(),
    recentRepegExecutions: repegRows.slice(-5).reverse(),
    recentSorRepegExecutions: sorRepegRows.slice(-5).reverse(),
    recentPassive5Executions: passive5Rows.slice(-5).reverse(),
    recentQueueExecutions: queueRows.slice(-5).reverse(),
    recentQueueExMexcExecutions: queueExmRows.slice(-5).reverse(),
    recentQueue10kExecutions: queue10kRows.slice(-5).reverse(),
    recentTrades: tradeRows.slice(-5).reverse(),
    recentCandidates: candRows.slice(-5).reverse()
  };
}
