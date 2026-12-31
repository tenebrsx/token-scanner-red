/**
 * observer_v4_1.mjs — Hardened Read-Only Prospective Comparison Observer (v4_1)
 *
 * Strictly isolated under research/vanilla_timing_lab/v4_1/ (v4/ preserved immutable!).
 * ZERO network calls, ZERO production edits, ZERO restarts, ZERO tuning (C1/C2/S1 frozen!).
 *
 * Measurement upgrades over v4:
 *   1) Simulated executable fills ONLY:
 *        - Priority 1: `BID_ASK_DEPTH_VWAP` walking 20-level order book for exact target notionalUsd.
 *        - Priority 2: `NEXT_FULL_1M_OPEN_SLIP` (barOpenTs >= ceil(sigTs/M1)*M1, +5bps adverse slip).
 *        - NEVER treats `snapshot.price` / last price as executable!
 *   2) Strict contiguous closed 1m bars ONLY for TP/SL & MFE/MAE:
 *        - Zero pre-entry intrabar wicks (`bar1mOpenTs >= entryBarFloorTs`).
 *        - Exact minute contiguity (missing minute -> permanent `CENSORED_GAP_MISSING_1M`).
 *        - Sparse quote ticks are NEVER claimed as verified TP/SL/MFE/MAE paths.
 *   3) Exact funding settlement & mark-price reconciliation via `funding_reconciler_v4_1.mjs`.
 *   4) Crash-safe idempotency even if process dies BETWEEN `appendFile(events.jsonl)` and
 *      `rename(checkpoint.tmp, checkpoint.json)` (streams existing eventIds on startup!).
 *   5) Actual MTM equity/drawdown (close & worst intrabar) + permanent unreset 15% risk kill
 *      + equal portfolio constraints ($1k base, $10=1R, 1x gross cap, max 10 conc, per-symbol gate).
 *   6) Regime counts, coverage funnel, and matched `bothVerifiedClosed` cohort metrics.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import { reconcileFundingEvents } from './funding_reconciler_v4_1.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const M1 = 60_000;
export const LONG_ARMS = ['CTRL_LIVE_VANILLA_SL', 'C1_SL_SCORE72_EARLY', 'C2_HOLD_PRE_BOS_68'];
export const SHORT_ARMS = ['CTRL_LIVE_VANILLA_SS', 'S1_SS_SCORE72_EARLY'];
export const ALL_ARMS = [...LONG_ARMS, ...SHORT_ARMS];
const dirOf = (arm) => (SHORT_ARMS.includes(arm) ? -1 : 1);
const finite = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
const num = (v) => Number(v);
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const r4 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(4));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2; };

const makeEventId = (...parts) => crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 20);
const hydrateCompact = (s) => ({
  ...s,
  candles: (s.candles || []).map((c) => (Array.isArray(c) ? { time: c[0], open: c[1], high: c[2], low: c[3], close: c[4], volume: c[5] } : c)),
});

/**
 * Walks real L2 order book for exact target notionalUsd.
 * Never returns last price; fails closed on empty, crossed, or insufficient depth!
 */
export function computeDepthVwapFill(orderBook, dir, targetNotionalUsd) {
  const rawBids = Array.isArray(orderBook?.bids) ? orderBook.bids : [];
  const rawAsks = Array.isArray(orderBook?.asks) ? orderBook.asks : [];
  const bids = rawBids.map(([p, q]) => [num(p), num(q)]).filter(([p, q]) => p > 0 && q > 0).sort((a, b) => b[0] - a[0]);
  const asks = rawAsks.map(([p, q]) => [num(p), num(q)]).filter(([p, q]) => p > 0 && q > 0).sort((a, b) => a[0] - b[0]);
  if (!bids.length || !asks.length) return { ok: false, reason: 'EMPTY_ORDERBOOK' };
  const bestBid = bids[0][0], bestAsk = asks[0][0];
  if (!(bestAsk > bestBid)) return { ok: false, reason: 'CROSSED_ORDERBOOK' };
  const mid = (bestBid + bestAsk) / 2;
  const spreadBps = ((bestAsk - bestBid) / mid) * 10_000;
  const levels = dir > 0 ? asks : bids;

  let remUsd = targetNotionalUsd, qty = 0, spentUsd = 0, availUsd = 0;
  for (const [p, q] of levels) {
    const lvUsd = p * q;
    availUsd += lvUsd;
    if (remUsd > 0) {
      const takeUsd = Math.min(remUsd, lvUsd);
      qty += takeUsd / p;
      spentUsd += takeUsd;
      remUsd -= takeUsd;
    }
  }
  if (remUsd > 1e-6 || !(qty > 0)) {
    return { ok: false, reason: 'INSUFFICIENT_DEPTH', availableBookUsd: r2(availUsd), depthRatio: r3(availUsd / targetNotionalUsd), spreadBps: r2(spreadBps) };
  }
  const vwapPx = spentUsd / qty;
  const impactBps = (dir > 0 ? (vwapPx - bestAsk) / bestAsk : (bestBid - vwapPx) / bestBid) * 10_000;
  return {
    ok: true,
    method: 'BID_ASK_DEPTH_VWAP',
    fillPx: vwapPx,
    bestBid, bestAsk, mid,
    spreadBps: r2(spreadBps),
    bookImpactBps: r2(impactBps),
    availableBookUsd: r2(availUsd),
    depthRatio: r3(availUsd / targetNotionalUsd),
  };
}

function classifyLiqTier(qv) {
  if (!finite(qv) || num(qv) <= 0) return 'UNKNOWN';
  const v = num(qv);
  if (v < 10e6) return 'LT_10M';
  if (v < 50e6) return '10M_TO_50M';
  return 'GE_50M';
}
function classifyFundingRegime(fr) {
  if (!finite(fr)) return 'UNKNOWN';
  const bps = num(fr) * 10_000;
  if (bps < 0) return 'FR_NEG';
  if (bps <= 2.5) return 'FR_0_TO_2_5BPS';
  return 'FR_GT_2_5BPS';
}
function classifyBtcBucket(rs) {
  if (!finite(rs)) return 'UNKNOWN';
  const v = num(rs);
  if (v < 0) return 'LAGGING_BTC';
  if (v < 5) return 'OUTPERF_0_5PCT';
  return 'OUTPERF_GE_5PCT';
}

export async function readGzipJsonlSafe(fp) {
  const records = [];
  let truncatedTail = false, badJsonLines = 0, leftover = '';
  const gunzip = zlib.createGunzip();
  const stream = createReadStream(fp);
  await new Promise((resolve) => {
    const consume = (chunk) => {
      leftover += chunk.toString('utf8');
      let nl;
      while ((nl = leftover.indexOf('\n')) >= 0) {
        const line = leftover.slice(0, nl).trim();
        leftover = leftover.slice(nl + 1);
        if (!line) continue;
        try { records.push(JSON.parse(line)); } catch { badJsonLines++; }
      }
    };
    gunzip.on('data', consume);
    gunzip.on('error', () => { truncatedTail = true; stream.destroy(); resolve(); });
    stream.on('error', () => { truncatedTail = true; resolve(); });
    gunzip.on('end', () => {
      const tail = leftover.trim();
      if (tail) { try { records.push(JSON.parse(tail)); } catch { badJsonLines++; truncatedTail = true; } }
      resolve();
    });
    stream.pipe(gunzip);
  });
  return { records, truncatedTail, badJsonLines };
}

/**
 * Scans existing append-only `events.jsonl` to recover committed eventIds after a crash
 * between `appendFile(events.jsonl)` and `rename(checkpoint.tmp, checkpoint.json)`.
 * Returns `{ ids, trailingCorruptBytes }` so caller knows if a partial line needs truncation/skip.
 */
export async function scanExistingEventIds(eventsFp) {
  const ids = new Set();
  if (!existsSync(eventsFp)) return { ids, badLines: 0, hasIncompleteTail: false };
  const raw = await fs.readFile(eventsFp, 'utf8');
  const hasIncompleteTail = raw.length > 0 && !raw.endsWith('\n');
  const lines = raw.split('\n');
  let badLines = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const obj = JSON.parse(line);
      if (obj?.eventId) ids.add(obj.eventId);
    } catch {
      badLines++;
    }
  }
  return { ids, badLines, hasIncompleteTail };
}

function emptyState(startMs, baseEq) {
  return {
    version: 'v4.1',
    startMs,
    processedCycleIds: [],
    processedSyncKeys: [],
    processedFollowupKeys: [],
    seenEventIds: [],
    cyclesProcessed: 0,
    cyclesBeforeStartSkipped: 0,
    truncatedTailsSeen: 0,
    badJsonLinesSeen: 0,
    recoveredEventIdsFromLog: 0,
    lastObservedWallMs: 0,
    // Per-arm execution + MTM portfolio state
    portfolio: Object.fromEntries(ALL_ARMS.map((a) => [a, {
      realizedUsd: 0,
      peakEqCloseUsd: baseEq,
      maxDdClosePct: 0,
      peakEqWorstUsd: baseEq,
      maxDdWorstPct: 0,
      riskKillTriggered: false,
      riskKillAtTs: null,
      lastEqCloseUsd: baseEq,
    }])),
    openBySym: Object.fromEntries(ALL_ARMS.map((a) => [a, {}])),
    pendingFill: Object.fromEntries(ALL_ARMS.map((a) => [a, {}])),
    execTrades: Object.fromEntries(ALL_ARMS.map((a) => [a, []])),
    sigEpisodes: Object.fromEntries(ALL_ARMS.map((a) => [a, []])),
    sigLastByVenueSym: Object.fromEntries(ALL_ARMS.map((a) => [a, {}])),
    // Same-venue verified bar & funding stores (NEVER cross-venue!)
    barsByVenueSym: {},
    fundingByVenueSym: {}, // key -> { settlements: [], markBars1m: [], coverageComplete: bool, intervalHours: 8, intervalVerified: bool }
    // Counters & regime tallies
    counters: {
      filledBidAskDepth: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      filledNext1mOpenSlip: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      noFillDepth: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      noFillStale: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      noFillTimeout: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      blockedRiskKill: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      blockedPortfolioCap: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      staleSignalSkipped: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      missingInputsFailClosed: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      venueSwitchBlocked: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      unmappedVenueTelemetrySeen: {},
    },
    regimes: Object.fromEntries(ALL_ARMS.map((a) => [a, { byVenue: {}, byLiqTier: {}, byFunding: {}, byBtcBucket: {} }])),
  };
}

export function createObserverV41({ prereg, state = null, preExistingEventIds = null, evalTokenFn = evaluateToken } = {}) {
  const cfg = prereg.matchingAndExecutionRules;
  const risk = prereg.riskAndCostAssumptions;
  const blockedHigh = new Set(prereg.blockedHighStates);
  const shortVetoes = new Set(prereg.shortVetoCodes);

  const st = state || emptyState(prereg.prospectiveStartMs, risk.baseEquityUsd);
  const cycleSet = new Set(st.processedCycleIds);
  const syncKeySet = new Set(st.processedSyncKeys);
  const fuKeySet = new Set(st.processedFollowupKeys);
  const eventIdSet = new Set(st.seenEventIds);
  if (preExistingEventIds) {
    let added = 0;
    for (const id of preExistingEventIds) {
      if (!eventIdSet.has(id)) { eventIdSet.add(id); st.seenEventIds.push(id); added++; }
    }
    st.recoveredEventIdsFromLog += added;
  }
  const newEvents = [];

  const emit = (kind, arm, cycleId, venue, sym, extraKey, payload) => {
    const eventId = makeEventId(kind, arm || '', cycleId || '', venue || '', sym || '', extraKey || '');
    if (eventIdSet.has(eventId)) return false;
    eventIdSet.add(eventId);
    st.seenEventIds.push(eventId);
    newEvents.push({ eventId, kind, arm, cycleId, venue, sym, ...payload });
    return true;
  };

  const bump = (map, k) => { map[k] = (map[k] || 0) + 1; };

  const mergeBars = (vKey, bars) => {
    const arr = st.barsByVenueSym[vKey] || [];
    const seen = new Set(arr.map((b) => b.bar1mOpenTs));
    for (const b of bars || []) {
      if (!seen.has(b.bar1mOpenTs) && b.open > 0 && b.high > 0 && b.low > 0 && b.close > 0) {
        arr.push(b); seen.add(b.bar1mOpenTs);
      }
    }
    arr.sort((a, b) => a.bar1mOpenTs - b.bar1mOpenTs);
    st.barsByVenueSym[vKey] = arr.slice(-900);
  };

  const mergeFunding = (vKey, settlements, markBars1m, coverageComplete, intervalHours = 8, intervalVerified = false) => {
    const cur = st.fundingByVenueSym[vKey] || { settlements: [], markBars1m: [], coverageComplete: false, intervalHours, intervalVerified };
    const sSeen = new Set(cur.settlements.map((x) => `${x.fundingTime}:${x.fundingRate}`));
    for (const x of settlements || []) {
      const k = `${x.fundingTime}:${x.fundingRate}`;
      if (!sSeen.has(k)) { cur.settlements.push(x); sSeen.add(k); }
    }
    const mSeen = new Set(cur.markBars1m.map((x) => x.bar1mOpenTs));
    for (const b of markBars1m || []) {
      if (!mSeen.has(b.bar1mOpenTs)) { cur.markBars1m.push(b); mSeen.add(b.bar1mOpenTs); }
    }
    cur.coverageComplete = cur.coverageComplete || Boolean(coverageComplete);
    cur.intervalVerified = cur.intervalVerified || Boolean(intervalVerified);
    cur.intervalHours = intervalHours;
    st.fundingByVenueSym[vKey] = cur;
  };

  function ingestTelemetryRow(row) {
    const tradeVenue = (row.tradeVenue || row.venue || 'UNKNOWN').toUpperCase();
    if (!row.telemetryVenue || row.telemetryVenue.toUpperCase() !== tradeVenue || row.status !== 'OK_SAME_VENUE') {
      bump(st.counters.unmappedVenueTelemetrySeen, `${tradeVenue}:${row.status || 'UNKNOWN'}`);
      return;
    }
    const vKey = `${tradeVenue}::${row.symbol}`;
    if (Array.isArray(row.bars1m) && row.bars1m.length) mergeBars(vKey, row.bars1m);
    if (Array.isArray(row.settlements) && (row.settlements.length || row.fundingCoverageComplete)) {
      mergeFunding(vKey, row.settlements, row.markBars1m || [], Boolean(row.fundingCoverageComplete));
    }
  }

  function ingestSyncEvent(evt) {
    if (!evt || evt.type !== 'OPEN_POS_TELEMETRY' || !Array.isArray(evt.openPosTelemetry)) return;
    const sk = `${evt.cycleId}|${evt.finishedWallMs || evt.ts || evt.observedWallMs}`;
    if (syncKeySet.has(sk)) return;
    syncKeySet.add(sk); st.processedSyncKeys.push(sk);
    for (const row of evt.openPosTelemetry) ingestTelemetryRow(row);
  }

  function ingestFollowupBatch(batch) {
    if (!batch || batch.type !== 'FOLLOWUP_BATCH' || !Array.isArray(batch.results)) return;
    const fk = `FU|${batch.observedWallMs}|${batch.results.length}`;
    if (fuKeySet.has(fk)) return;
    fuKeySet.add(fk); st.processedFollowupKeys.push(fk);
    for (const row of batch.results) ingestTelemetryRow(row);
  }

  const updatePortfolioMtm = (arm, ts, cycleId) => {
    const pf = st.portfolio[arm];
    const openList = Object.values(st.openBySym[arm]);
    let unrlClose = 0, unrlWorst = 0;
    for (const p of openList) {
      const remFrac = p.tp1Filled ? 0.5 : 1.0;
      const isL = p.dir > 0;
      const lockedTp1 = p.tp1Filled ? (0.5 * p.qty * (isL ? p.tp1 - p.entryFillPx : p.entryFillPx - p.tp1)) : 0;
      const cPx = p.lastVerifiedClose ?? p.entryFillPx;
      const wPx = p.lastVerifiedWorst ?? cPx;
      unrlClose += lockedTp1 + remFrac * p.qty * (isL ? cPx - p.entryFillPx : p.entryFillPx - cPx);
      unrlWorst += lockedTp1 + remFrac * p.qty * (isL ? wPx - p.entryFillPx : p.entryFillPx - wPx);
    }
    const eqClose = risk.baseEquityUsd + pf.realizedUsd + unrlClose;
    const eqWorst = risk.baseEquityUsd + pf.realizedUsd + unrlWorst;
    pf.lastEqCloseUsd = eqClose;
    if (eqClose > pf.peakEqCloseUsd) pf.peakEqCloseUsd = eqClose;
    if (eqWorst > pf.peakEqWorstUsd) pf.peakEqWorstUsd = eqWorst;
    const ddClose = pf.peakEqCloseUsd > 0 ? ((pf.peakEqCloseUsd - eqClose) / pf.peakEqCloseUsd) * 100 : 0;
    const ddWorst = pf.peakEqWorstUsd > 0 ? ((pf.peakEqWorstUsd - eqWorst) / pf.peakEqWorstUsd) * 100 : 0;
    if (ddClose > pf.maxDdClosePct) pf.maxDdClosePct = ddClose;
    if (ddWorst > pf.maxDdWorstPct) pf.maxDdWorstPct = ddWorst;

    // Permanent unreset 15% risk kill switch (triggered on MTM close OR worst intrabar DD >= 15%)
    if (!pf.riskKillTriggered && Math.max(ddClose, ddWorst) >= risk.killDdPct) {
      pf.riskKillTriggered = true;
      pf.riskKillAtTs = ts;
      emit('RISK_KILL_TRIGGERED', arm, cycleId, null, null, String(ts), { ddClosePct: r2(ddClose), ddWorstPct: r2(ddWorst), eqCloseUsd: r2(eqClose), eqWorstUsd: r2(eqWorst) });
    }
  };

  const closePosition = (arm, pos, exitTs, exitPx, reason, censored, verifiedPath, cycleId) => {
    const isL = pos.dir > 0;
    const entryPx = pos.entryFillPx;
    const feeUsd = pos.notionalUsd * (risk.primaryFeeRtPct / 100);
    const fee012Usd = pos.notionalUsd * (risk.secondaryFeeRtPct / 100);

    let grossUsd = null, grossPct = null, netPriceOnly040Usd = null, netPriceOnly040Pct = null, netPriceOnly040R = null;
    let funding = { status: 'UNVERIFIED_CENSORED', verified: false, verifiedCashUsd: null };
    let netVerified040Usd = null, netVerified040R = null, netVerified012Usd = null;

    if (!censored && verifiedPath && exitPx > 0) {
      const leg2Usd = pos.qty * (isL ? exitPx - entryPx : entryPx - exitPx);
      const leg1Usd = pos.tp1Filled ? pos.qty * (isL ? pos.tp1 - entryPx : entryPx - pos.tp1) : 0;
      grossUsd = pos.tp1Filled ? 0.5 * leg1Usd + 0.5 * leg2Usd : leg2Usd;
      grossPct = (grossUsd / pos.notionalUsd) * 100;
      netPriceOnly040Usd = grossUsd - feeUsd;
      netPriceOnly040Pct = grossPct - risk.primaryFeeRtPct;
      netPriceOnly040R = netPriceOnly040Usd / risk.riskPerTradeUsd;
      st.portfolio[arm].realizedUsd += netPriceOnly040Usd; // conservative realized price+fee; verified funding added below when verified!

      const fData = st.fundingByVenueSym[`${pos.venue}::${pos.sym}`];
      funding = reconcileFundingEvents({
        venue: pos.venue,
        entryTs: pos.entryTs,
        exitTs,
        tp1FillTs: pos.tp1FillTs,
        entryQty: pos.qty,
        dir: pos.dir,
        settlements: fData?.settlements ?? null,
        markBars1m: fData?.markBars1m ?? [],
        coverageComplete: Boolean(fData?.coverageComplete),
        intervalHours: fData?.intervalHours ?? 8,
        intervalVerified: Boolean(fData?.intervalVerified),
      });
      if (funding.verified && funding.verifiedCashUsd !== null) {
        netVerified040Usd = netPriceOnly040Usd + funding.verifiedCashUsd;
        netVerified040R = netVerified040Usd / risk.riskPerTradeUsd;
        netVerified012Usd = grossUsd - fee012Usd + funding.verifiedCashUsd;
        st.portfolio[arm].realizedUsd += funding.verifiedCashUsd;
      }
    }

    const trade = {
      arm, venue: pos.venue, sym: pos.sym, dir: pos.dir,
      sigCycleId: pos.sigCycleId, sigDecisionId: pos.sigDecisionId,
      sigTs: pos.sigTs, sigRefLastPx: pos.sigRefLastPx,
      entryTs: pos.entryTs, entryBarFloorTs: pos.entryBarFloorTs,
      entryMethod: pos.entryMethod, entrySpreadBps: pos.entrySpreadBps, entryImpactBps: pos.entryImpactBps,
      entryFillPx: entryPx, notionalUsd: r2(pos.notionalUsd), qty: pos.qty,
      exitTs, exitPx: censored ? null : exitPx,
      initialSl: pos.initialSl, tp1: pos.tp1, tp2: pos.tp2,
      tp1Filled: pos.tp1Filled, tp1FillTs: pos.tp1FillTs,
      verifiedPath, censored, reason,
      mfePct: verifiedPath ? r3(pos.mfePct) : null,
      maePct: verifiedPath ? r3(pos.maePct) : null,
      grossPct: r3(grossPct),
      netPriceOnly040Pct: r3(netPriceOnly040Pct),
      netPriceOnly040R: r3(netPriceOnly040R),
      fundingStatus: funding.status,
      fundingVerified: funding.verified,
      fundingVerifiedCashUsd: funding.verifiedCashUsd,
      netVerified040Usd: r2(netVerified040Usd),
      netVerified040R: r3(netVerified040R),
      netVerified012Usd: r2(netVerified012Usd),
    };
    st.execTrades[arm].push(trade);
    emit('EXEC_CLOSE', arm, cycleId, pos.venue, pos.sym, `${pos.sigTs}:${reason}`, trade);
  };

  function stepOpenPositions(arm, ts, cycleId) {
    const mp = st.openBySym[arm];
    for (const sym of Object.keys(mp)) {
      const pos = mp[sym];
      const vKey = `${pos.venue}::${sym}`;
      const bars = st.barsByVenueSym[vKey] || [];
      // Strictly closed bars starting AT OR AFTER entryBarFloorTs (zero pre-entry intrabar wick!)
      const candidates = bars.filter((b) => b.bar1mOpenTs >= pos.nextBarOpenTs && b.bar1mCloseTs <= ts);
      let closed = false;
      for (const b of candidates) {
        // STRICT MINUTE CONTIGUITY CHECK: any gap permanently censors!
        if (b.bar1mOpenTs > pos.nextBarOpenTs) {
          closePosition(arm, pos, pos.lastVerifiedCloseTs || pos.entryTs, null, 'CENSORED_GAP_MISSING_1M', true, false, cycleId);
          closed = true;
          break;
        }
        const isL = pos.dir > 0;
        const hiPct = ((isL ? b.high - pos.entryFillPx : pos.entryFillPx - b.low) / pos.entryFillPx) * 100;
        const loPct = ((isL ? b.low - pos.entryFillPx : pos.entryFillPx - b.high) / pos.entryFillPx) * 100;
        if (pos.mfePct === null || hiPct > pos.mfePct) pos.mfePct = hiPct;
        if (pos.maePct === null || loPct < pos.maePct) pos.maePct = loPct;
        pos.lastVerifiedClose = b.close;
        pos.lastVerifiedWorst = isL ? b.low : b.high;
        pos.lastVerifiedCloseTs = b.bar1mCloseTs;
        pos.nextBarOpenTs = b.bar1mOpenTs + M1;
        pos.verifiedBarsSeen++;

        // 1. SAME-BAR STOP-FIRST + ADVERSE GAP-THROUGH FILL!
        if (isL ? b.low <= pos.sl : b.high >= pos.sl) {
          const fillPx = isL ? Math.min(b.open, pos.sl) : Math.max(b.open, pos.sl);
          closePosition(arm, pos, b.bar1mCloseTs, fillPx, pos.tp1Filled ? 'BE_STOP_BAR' : 'HARD_SL_BAR', false, true, cycleId);
          closed = true;
          break;
        }
        // 2. TP2
        if (isL ? b.high >= pos.tp2 : b.low <= pos.tp2) {
          closePosition(arm, pos, b.bar1mCloseTs, pos.tp2, 'TP2_HIT_BAR', false, true, cycleId);
          closed = true;
          break;
        }
        // 3. TP1 (50% scale-out -> BE)
        if (!pos.tp1Filled && (isL ? b.high >= pos.tp1 : b.low <= pos.tp1)) {
          pos.tp1Filled = true;
          pos.tp1FillTs = b.bar1mCloseTs;
          pos.sl = pos.entryFillPx;
        }
        // 4. Max hold
        if (b.bar1mCloseTs - pos.entryTs >= cfg.maxHoldMs) {
          closePosition(arm, pos, b.bar1mCloseTs, b.close, 'TIME_EXIT_BAR', false, true, cycleId);
          closed = true;
          break;
        }
      }
      if (closed) { delete mp[sym]; continue; }

      // Missing same-venue closed 1m bar for >15m -> permanent censor (sparse quotes NEVER claim verified path!)
      const lastRef = pos.lastVerifiedCloseTs || pos.entryTs;
      if (ts - lastRef > cfg.maxObsGapCensorMs) {
        closePosition(arm, pos, lastRef, null, pos.verifiedBarsSeen > 0 ? 'CENSORED_GAP_MISSING_1M' : 'MISSING_SAME_VENUE_FOLLOWUP', true, false, cycleId);
        delete mp[sym];
      }
    }
    updatePortfolioMtm(arm, ts, cycleId);
  }

  function tryFillPending(arm, ts, byVenueSym, cycleId) {
    const pend = st.pendingFill[arm];
    const pf = st.portfolio[arm];
    for (const sym of Object.keys(pend)) {
      const p = pend[sym];
      if (ts <= p.sigTs) continue;
      if (pf.riskKillTriggered) { st.counters.blockedRiskKill[arm]++; delete pend[sym]; continue; }
      if (st.openBySym[arm][sym]) { delete pend[sym]; continue; }

      // Portfolio gross & concurrent slot constraints (EQUAL across all arms!)
      const openList = Object.values(st.openBySym[arm]);
      const grossUsed = openList.reduce((s, o) => s + o.notionalUsd, 0);
      const stopFrac = Math.max(risk.minStopDistFrac, Math.abs(p.plan.stopLoss - p.sigRefLastPx) / p.sigRefLastPx);
      const targetNotionalUsd = Math.min(risk.maxNotionalPerTradeUsd, risk.riskPerTradeUsd / stopFrac, Math.max(0, risk.maxGrossExposureUsd - grossUsed));
      if (openList.length >= risk.maxConcurrentPositions || targetNotionalUsd < 10) {
        st.counters.blockedPortfolioCap[arm]++;
        emit('BLOCKED_PORTFOLIO_CAP', arm, cycleId, p.venue, sym, String(p.sigTs), { openCount: openList.length, grossUsed: r2(grossUsed) });
        delete pend[sym];
        continue;
      }

      // Priority 1: real bid/ask depth VWAP on strictly next fresh same-venue snapshot (<= 60s)
      const item = byVenueSym.get(`${p.venue}::${sym}`);
      let fill = null;
      if (item && ts - p.sigTs <= 60_000) {
        const lastC = item.provenance?.lastCandleOpenTs;
        if (finite(lastC) && ts - Number(lastC) > cfg.maxCandleStalenessMs) {
          st.counters.noFillStale[arm]++;
          emit('NO_FILL_STALE', arm, cycleId, p.venue, sym, String(p.sigTs), { sigTs: p.sigTs, obsTs: ts, lastCandleOpenTs: lastC });
          delete pend[sym];
          continue;
        }
        const depth = computeDepthVwapFill(item.snapshot.orderBook, p.dir, targetNotionalUsd);
        if (depth.ok) {
          fill = { fillPx: depth.fillPx, method: 'BID_ASK_DEPTH_VWAP', spreadBps: depth.spreadBps, impactBps: depth.bookImpactBps, entryTs: ts, entryBarFloorTs: Math.ceil(ts / M1) * M1 };
        } else if (depth.reason === 'INSUFFICIENT_DEPTH' || depth.reason === 'CROSSED_ORDERBOOK') {
          st.counters.noFillDepth[arm]++;
          emit('NO_FILL_DEPTH', arm, cycleId, p.venue, sym, String(p.sigTs), depth);
          delete pend[sym];
          continue;
        }
        // If EMPTY_ORDERBOOK, fall through to Priority 2 (next full 1m open + adverse slip)
      }

      // Priority 2: explicit fallback — next FULL closed 1m open >= ceil(sigTs/M1)*M1 + adverse slippage!
      if (!fill) {
        const firstFullOpen = Math.ceil(p.sigTs / M1) * M1;
        const bars = st.barsByVenueSym[`${p.venue}::${sym}`] || [];
        const b = bars.find((x) => x.bar1mOpenTs === firstFullOpen && x.bar1mCloseTs <= ts);
        if (b) {
          const slipMult = p.dir > 0 ? (1 + cfg.next1mOpenAdverseSlipBps / 10_000) : (1 - cfg.next1mOpenAdverseSlipBps / 10_000);
          fill = { fillPx: b.open * slipMult, method: 'NEXT_FULL_1M_OPEN_SLIP', spreadBps: null, impactBps: cfg.next1mOpenAdverseSlipBps, entryTs: b.bar1mOpenTs, entryBarFloorTs: b.bar1mOpenTs + M1 };
        }
      }

      if (fill) {
        const ratio = fill.fillPx / p.sigRefLastPx;
        const initialSl = p.plan.stopLoss * ratio;
        const adjStopFrac = Math.max(risk.minStopDistFrac, Math.abs(initialSl - fill.fillPx) / fill.fillPx);
        const notionalUsd = Math.min(targetNotionalUsd, risk.riskPerTradeUsd / adjStopFrac);
        const qty = notionalUsd / fill.fillPx;
        if (fill.method === 'BID_ASK_DEPTH_VWAP') st.counters.filledBidAskDepth[arm]++;
        else st.counters.filledNext1mOpenSlip[arm]++;
        st.openBySym[arm][sym] = {
          sym, venue: p.venue, dir: p.dir,
          sigCycleId: p.sigCycleId, sigDecisionId: p.sigDecisionId,
          sigTs: p.sigTs, sigRefLastPx: p.sigRefLastPx,
          entryTs: fill.entryTs, entryBarFloorTs: fill.entryBarFloorTs, nextBarOpenTs: fill.entryBarFloorTs,
          entryMethod: fill.method, entrySpreadBps: fill.spreadBps, entryImpactBps: fill.impactBps,
          entryFillPx: fill.fillPx, notionalUsd, qty,
          initialSl, sl: initialSl, tp1: p.plan.tp1 * ratio, tp2: p.plan.tp2 * ratio,
          tp1Filled: false, tp1FillTs: null,
          mfePct: null, maePct: null, verifiedBarsSeen: 0,
          lastVerifiedClose: fill.fillPx, lastVerifiedWorst: fill.fillPx, lastVerifiedCloseTs: fill.entryTs,
        };
        emit('EXEC_FILL', arm, cycleId, p.venue, sym, String(p.sigTs), { sigTs: p.sigTs, entryTs: fill.entryTs, entryMethod: fill.method, entryFillPx: fill.fillPx, sigRefLastPx: p.sigRefLastPx, notionalUsd: r2(notionalUsd), spreadBps: fill.spreadBps, impactBps: fill.impactBps });
        delete pend[sym];
        continue;
      }

      if (ts - p.sigTs > 120_000) {
        st.counters.noFillTimeout[arm]++;
        emit('NO_FILL_TIMEOUT', arm, cycleId, p.venue, sym, String(p.sigTs), { sigTs: p.sigTs, checkedTs: ts });
        delete pend[sym];
      }
    }
  }

  function ingestCycle(rec) {
    if (!rec || rec.v !== '2.2' || !rec.cycleId) return false;
    const ts = Number(rec.observedWallMs ?? rec.evaluatedAtMs);
    if (!Number.isFinite(ts)) return false;
    if (ts < st.startMs) { st.cyclesBeforeStartSkipped++; return false; }
    if (cycleSet.has(rec.cycleId)) return false;
    cycleSet.add(rec.cycleId); st.processedCycleIds.push(rec.cycleId);
    st.cyclesProcessed++;
    if (ts > st.lastObservedWallMs) st.lastObservedWallMs = ts;

    const byVenueSym = new Map();
    for (const item of rec.entries || []) {
      const s = item?.snapshot;
      if (!s || !finite(s.price) || num(s.price) <= 0) continue;
      byVenueSym.set(`${(s.exchange || 'UNKNOWN').toUpperCase()}::${s.symbol}`, item);
    }

    for (const arm of ALL_ARMS) tryFillPending(arm, ts, byVenueSym, rec.cycleId);
    for (const arm of ALL_ARMS) stepOpenPositions(arm, ts, rec.cycleId);

    // Emit causal signals (FROZEN C1, C2, S1 + exact stored liveEval controls!)
    for (const item of rec.entries || []) {
      const s = item?.snapshot, le = item?.liveEval;
      if (!s || !le || !finite(s.price) || num(s.price) <= 0) continue;
      const venue = (s.exchange || 'UNKNOWN').toUpperCase();
      const sym = s.symbol, vKey = `${venue}::${sym}`;
      const lastC = item.provenance?.lastCandleOpenTs;
      const isStale = finite(lastC) && ts - num(lastC) > cfg.maxCandleStalenessMs;

      const isCtrlLong = le.stateCode === 'STRONG_LONG';
      const isCtrlShort = le.stateCode === 'STRONG_SHORT';
      const mayChal = (finite(s.spotCvdSlope) && (num(s.spotCvdSlope) >= 10 || num(s.spotCvdSlope) <= -6))
        || (finite(le.longScore) && num(le.longScore) >= 68)
        || (finite(le.shortScore) && num(le.shortScore) >= 72);
      if (!isCtrlLong && !isCtrlShort && !mayChal) continue;

      const ev = evalTokenFn({ ...hydrateCompact(s), evaluatedAtMs: ts });
      const stInfo = ev.metrics?.structure || {}, vol = ev.metrics?.volRegime || {};
      const atr = vol.atr || num(s.price) * 0.015;
      const makeLongPlan = () => {
        if (ev.tradePlan?.tp2 > 0 && ev.tradePlan.direction === 'LONG') return ev.tradePlan;
        const slS = (stInfo.lastHigherLow || num(s.price) - atr * 1.6) * 0.998;
        return { direction: 'LONG', stopLoss: Math.min(num(s.price) - atr * 1.1, Math.max(num(s.price) - atr * 2.8, slS)), tp1: num(s.price) + atr * 1.5, tp2: num(s.price) + atr * 3.2 };
      };
      const makeShortPlan = () => {
        if (ev.tradePlan?.tp2 > 0 && ev.tradePlan.direction === 'SHORT') return ev.tradePlan;
        const slS = (stInfo.recentSwingHigh || num(s.price) + atr * 1.6) * 1.002;
        return { direction: 'SHORT', stopLoss: Math.max(num(s.price) + atr * 1.1, Math.min(num(s.price) + atr * 2.8, slS)), tp1: num(s.price) - atr * 1.5, tp2: num(s.price) - atr * 3.2 };
      };

      const blocked = blockedHigh.has(le.stateCode);
      const shortVetoed = (le.vetoes || []).some((v) => shortVetoes.has(v));
      const vwapPx = num(ev.metrics?.vwap || 0);
      const aboveVwap = vwapPx > 0 && num(s.price) >= vwapPx;
      const belowVwap = vwapPx > 0 && num(s.price) < vwapPx;
      const trigStruct = Boolean(stInfo.bosBullish || vol.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM');

      const fire = (arm, plan) => {
        if (isStale) { st.counters.staleSignalSkipped[arm]++; return; }
        if (!plan || !(plan.stopLoss > 0 && plan.tp1 > 0 && plan.tp2 > 0)) return;
        const prevSig = st.sigLastByVenueSym[arm][vKey] ?? -Infinity;
        if (ts - prevSig >= cfg.signalEpisodeDebounceMs) {
          st.sigLastByVenueSym[arm][vKey] = ts;
          const ep = { arm, venue, sym, dir: dirOf(arm), sigTs: ts, sigRefLastPx: num(s.price), cycleId: rec.cycleId, decisionId: item.decisionId || le.decisionId || null };
          st.sigEpisodes[arm].push(ep);
          const rg = st.regimes[arm];
          bump(rg.byVenue, venue);
          bump(rg.byLiqTier, classifyLiqTier(s.quoteVolume24h));
          bump(rg.byFunding, classifyFundingRegime(s.fundingRate));
          bump(rg.byBtcBucket, classifyBtcBucket(s.btcRelativeStrengthPct));
          emit('SIGNAL_EPISODE', arm, rec.cycleId, venue, sym, String(ts), ep);
        }
        if (st.portfolio[arm].riskKillTriggered) { st.counters.blockedRiskKill[arm]++; return; }
        const curOpen = st.openBySym[arm][sym];
        if (curOpen) { if (curOpen.venue !== venue) st.counters.venueSwitchBlocked[arm]++; return; }
        if (st.pendingFill[arm][sym]) return;
        st.pendingFill[arm][sym] = { venue, sym, dir: dirOf(arm), sigCycleId: rec.cycleId, sigDecisionId: item.decisionId || le.decisionId || null, sigTs: ts, sigRefLastPx: num(s.price), plan };
        emit('SIGNAL_PENDING_FILL', arm, rec.cycleId, venue, sym, String(ts), { sigTs: ts, sigRefLastPx: num(s.price) });
      };

      if (isCtrlLong) fire('CTRL_LIVE_VANILLA_SL', makeLongPlan());
      if (isCtrlShort) fire('CTRL_LIVE_VANILLA_SS', makeShortPlan());

      if (!finite(s.spotCvdSlope) || !finite(s.fundingRate)) {
        if (finite(le.longScore) && num(le.longScore) >= 68) st.counters.missingInputsFailClosed.C1_SL_SCORE72_EARLY++;
        continue;
      }
      if (!blocked && num(s.spotCvdSlope) >= 10 && trigStruct && num(s.fundingRate) <= 0.00025 && finite(le.longScore) && num(le.longScore) >= 72) {
        fire('C1_SL_SCORE72_EARLY', makeLongPlan());
      }
      if (!blocked && aboveVwap && stInfo.trend === 'UPTREND' && num(s.spotCvdSlope) >= 10 && finite(s.perpCvdSlope) && num(s.perpCvdSlope) >= 5 && num(s.fundingRate) <= 0.00025 && finite(s.oiChangePct) && num(s.oiChangePct) >= 1 && finite(le.longScore) && num(le.longScore) >= 68 && s.oiDivergenceBearish !== true && !stInfo.chochBearish) {
        fire('C2_HOLD_PRE_BOS_68', makeLongPlan());
      }
      if (!shortVetoed && belowVwap && (ev.metrics?.volumeProfile?.inAirPocket || stInfo.bosBearish) && num(s.spotCvdSlope) <= -6 && finite(le.shortScore) && num(le.shortScore) >= 72) {
        fire('S1_SS_SCORE72_EARLY', makeShortPlan());
      }
    }
    return true;
  }

  function bijectiveVerifiedPair(chalArm, ctrlArm) {
    const winB = cfg.bijectiveMatchWindowMs.beforeCtrlMs, winA = cfg.bijectiveMatchWindowMs.afterCtrlMs;
    const cSig = st.sigEpisodes[chalArm], bSig = st.sigEpisodes[ctrlArm];
    const sigCands = [];
    for (let i = 0; i < cSig.length; i++) for (let j = 0; j < bSig.length; j++) {
      const c = cSig[i], b = bSig[j];
      if (c.venue !== b.venue || c.sym !== b.sym) continue;
      const dt = c.sigTs - b.sigTs;
      if (dt >= -winB && dt <= winA) sigCands.push({ i, j, dt, absDt: Math.abs(dt) });
    }
    sigCands.sort((a, b) => a.absDt - b.absDt || a.dt - b.dt || a.i - b.i || a.j - b.j);
    const uCS = new Set(), uBS = new Set(), leads = [];
    for (const x of sigCands) { if (uCS.has(x.i) || uBS.has(x.j)) continue; uCS.add(x.i); uBS.add(x.j); leads.push(-x.dt / 60_000); }

    // Identical outcome-coverage cohort: BOTH arms verified contiguous closed!
    const cTr = st.execTrades[chalArm].filter((t) => t.verifiedPath && !t.censored);
    const bTr = st.execTrades[ctrlArm].filter((t) => t.verifiedPath && !t.censored);
    const trCands = [];
    for (let i = 0; i < cTr.length; i++) for (let j = 0; j < bTr.length; j++) {
      const c = cTr[i], b = bTr[j];
      if (c.venue !== b.venue || c.sym !== b.sym) continue;
      const dt = c.entryTs - b.entryTs;
      if (dt >= -winB && dt <= winA) trCands.push({ i, j, dt, absDt: Math.abs(dt) });
    }
    trCands.sort((a, b) => a.absDt - b.absDt || a.dt - b.dt || a.i - b.i || a.j - b.j);
    const uCT = new Set(), uBT = new Set(), impBps = [], dPricePct = [], dVerR = [];
    for (const x of trCands) {
      if (uCT.has(x.i) || uBT.has(x.j)) continue;
      uCT.add(x.i); uBT.add(x.j);
      const c = cTr[x.i], b = bTr[x.j];
      impBps.push((c.dir > 0 ? (b.entryFillPx - c.entryFillPx) / b.entryFillPx : (c.entryFillPx - b.entryFillPx) / b.entryFillPx) * 10_000);
      dPricePct.push(c.netPriceOnly040Pct - b.netPriceOnly040Pct);
      if (c.fundingVerified && b.fundingVerified) dVerR.push(c.netVerified040R - b.netVerified040R);
    }
    return {
      signalBoth: leads.length,
      signalCtrlOnly: bSig.length - leads.length,
      signalChalOnly: cSig.length - leads.length,
      recallVsCtrl: bSig.length ? r3(leads.length / bSig.length) : null,
      precisionVsCtrl: cSig.length ? r3(leads.length / cSig.length) : null,
      medianLeadMin: r2(med(leads)),
      bothVerifiedClosed: impBps.length,
      medianExecPriceImprovementBps: r2(med(impBps)),
      meanNetPriceOnlyDeltaPct: r3(mean(dPricePct)),
      bothVerifiedFundingClosed: dVerR.length,
      meanNetVerifiedDeltaR: r3(mean(dVerR)),
    };
  }

  function summarizeArm(arm) {
    const all = st.execTrades[arm];
    const verifiedClosed = all.filter((t) => t.verifiedPath && !t.censored);
    const verifiedFunding = verifiedClosed.filter((t) => t.fundingVerified);
    const censGap = all.filter((t) => t.reason === 'CENSORED_GAP_MISSING_1M').length;
    const censNoFu = all.filter((t) => t.reason === 'MISSING_SAME_VENUE_FOLLOWUP').length;
    const pf = st.portfolio[arm];
    const wP = verifiedClosed.filter((t) => t.netPriceOnly040Pct > 0).reduce((s, t) => s + t.netPriceOnly040Pct, 0);
    const lP = Math.abs(verifiedClosed.filter((t) => t.netPriceOnly040Pct <= 0).reduce((s, t) => s + t.netPriceOnly040Pct, 0));
    const wV = verifiedFunding.filter((t) => t.netVerified040R > 0).reduce((s, t) => s + t.netVerified040R, 0);
    const lV = Math.abs(verifiedFunding.filter((t) => t.netVerified040R <= 0).reduce((s, t) => s + t.netVerified040R, 0));
    return {
      coverage: {
        signalEpisodes: st.sigEpisodes[arm].length,
        filledBidAskDepth: st.counters.filledBidAskDepth[arm],
        filledNext1mOpenSlip: st.counters.filledNext1mOpenSlip[arm],
        noFillDepth: st.counters.noFillDepth[arm],
        noFillStale: st.counters.noFillStale[arm],
        noFillTimeout: st.counters.noFillTimeout[arm],
        blockedRiskKill: st.counters.blockedRiskKill[arm],
        blockedPortfolioCap: st.counters.blockedPortfolioCap[arm],
        staleSignalSkipped: st.counters.staleSignalSkipped[arm],
        venueSwitchBlocked: st.counters.venueSwitchBlocked[arm],
        openNow: Object.keys(st.openBySym[arm]).length,
        verifiedClosedClean: verifiedClosed.length,
        verifiedFundingClosed: verifiedFunding.length,
        censoredGapMissing1m: censGap,
        censoredMissingSameVenueFollowup: censNoFu,
        censorRate: all.length ? r3((censGap + censNoFu) / all.length) : null,
      },
      priceOnlyExFunding040: {
        n: verifiedClosed.length,
        avgPct: r3(mean(verifiedClosed.map((t) => t.netPriceOnly040Pct))),
        avgR: r3(mean(verifiedClosed.map((t) => t.netPriceOnly040R))),
        pfPct: lP > 0 ? r2(wP / lP) : null,
        medianMfePct: r3(med(verifiedClosed.map((t) => t.mfePct))),
        medianMaePct: r3(med(verifiedClosed.map((t) => t.maePct))),
      },
      verifiedWithFunding040: {
        n: verifiedFunding.length,
        avgR: r3(mean(verifiedFunding.map((t) => t.netVerified040R))),
        pfDollar: lV > 0 ? r2(wV / lV) : null,
        totalVerifiedFundingUsd: r4(verifiedFunding.reduce((s, t) => s + (t.fundingVerifiedCashUsd || 0), 0)),
      },
      portfolio: {
        baseEquityUsd: risk.baseEquityUsd,
        realizedUsd: r2(pf.realizedUsd),
        lastEqCloseUsd: r2(pf.lastEqCloseUsd),
        maxMtmDdClosePct: r2(pf.maxDdClosePct),
        maxMtmDdWorstIntrabarPct: r2(pf.maxDdWorstPct),
        riskKillTriggered: pf.riskKillTriggered,
        riskKillAtTs: pf.riskKillAtTs,
      },
      regimes: st.regimes[arm],
      verdict: verifiedClosed.length < risk.minClosedCleanPerArm
        ? `INSUFFICIENT_SAMPLE (${verifiedClosed.length}/${risk.minClosedCleanPerArm})`
        : 'READY_FOR_REVIEW',
    };
  }

  return {
    state: st,
    ingestSyncEvent,
    ingestFollowupBatch,
    ingestCycle,
    flushNewEvents: () => newEvents.splice(0, newEvents.length),
    getSummary: () => ({
      generatedAt: new Date().toISOString(),
      version: 'v4.1',
      prospectiveStartUtc: new Date(st.startMs).toISOString(),
      cyclesProcessed: st.cyclesProcessed,
      cyclesBeforeStartSkipped: st.cyclesBeforeStartSkipped,
      recoveredEventIdsFromLog: st.recoveredEventIdsFromLog,
      truncatedTailsSeen: st.truncatedTailsSeen,
      badJsonLinesSeen: st.badJsonLinesSeen,
      unmappedVenueTelemetrySeen: st.counters.unmappedVenueTelemetrySeen,
      riskAndCosts: risk,
      longComparison: {
        arms: Object.fromEntries(LONG_ARMS.map((a) => [a, summarizeArm(a)])),
        matchedVsCtrl: {
          C1_SL_SCORE72_EARLY: bijectiveVerifiedPair('C1_SL_SCORE72_EARLY', 'CTRL_LIVE_VANILLA_SL'),
          C2_HOLD_PRE_BOS_68: bijectiveVerifiedPair('C2_HOLD_PRE_BOS_68', 'CTRL_LIVE_VANILLA_SL'),
        },
      },
      shortsDiagnostic: {
        note: 'DIAGNOSTIC_ONLY_SEPARATE_FROM_LONG_NO_TUNING',
        arms: Object.fromEntries(SHORT_ARMS.map((a) => [a, summarizeArm(a)])),
        matchedVsCtrl: {
          S1_SS_SCORE72_EARLY: bijectiveVerifiedPair('S1_SS_SCORE72_EARLY', 'CTRL_LIVE_VANILLA_SS'),
        },
      },
    }),
  };
}

export async function runObserverV41Once({
  tapeDir = path.join(os.homedir(), 'token_scanner_cache', 'live_tape_v2_2'),
  followupDir = null,
  stateDir = path.join(__dirname, 'state'),
  preregPath = path.join(__dirname, 'PREREG_LOCK_v4_1.json'),
} = {}) {
  const prereg = JSON.parse(await fs.readFile(preregPath, 'utf8'));
  await fs.mkdir(stateDir, { recursive: true });
  const ckptFp = path.join(stateDir, 'checkpoint.json');
  const eventsFp = path.join(stateDir, 'events.jsonl');
  const sumFp = path.join(stateDir, 'summary.json');

  // Crash-safe recovery: scan existing events.jsonl BEFORE replaying checkpoint!
  const recovered = await scanExistingEventIds(eventsFp);
  const loadedState = existsSync(ckptFp) ? JSON.parse(await fs.readFile(ckptFp, 'utf8')) : null;
  const eng = createObserverV41({ prereg, state: loadedState, preExistingEventIds: recovered.ids });
  eng.state.badJsonLinesSeen += recovered.badLines;

  if (existsSync(tapeDir)) {
    const names = (await fs.readdir(tapeDir)).sort();
    for (const n of names.filter((f) => f.endsWith('.v2_2_sync.jsonl.gz'))) {
      const { records, truncatedTail, badJsonLines } = await readGzipJsonlSafe(path.join(tapeDir, n));
      if (truncatedTail) eng.state.truncatedTailsSeen++;
      eng.state.badJsonLinesSeen += badJsonLines;
      for (const r of records) eng.ingestSyncEvent(r);
    }
    if (followupDir && existsSync(followupDir)) {
      const fn = (await fs.readdir(followupDir)).sort();
      for (const n of fn.filter((f) => f.endsWith('.followup.jsonl.gz'))) {
        const { records, truncatedTail, badJsonLines } = await readGzipJsonlSafe(path.join(followupDir, n));
        if (truncatedTail) eng.state.truncatedTailsSeen++;
        eng.state.badJsonLinesSeen += badJsonLines;
        for (const r of records) eng.ingestFollowupBatch(r);
      }
    }
    const snapRecs = [];
    for (const n of names.filter((f) => f.endsWith('.v2_2.jsonl.gz'))) {
      const { records, truncatedTail, badJsonLines } = await readGzipJsonlSafe(path.join(tapeDir, n));
      if (truncatedTail) eng.state.truncatedTailsSeen++;
      eng.state.badJsonLinesSeen += badJsonLines;
      for (const r of records) snapRecs.push(r);
    }
    snapRecs.sort((a, b) => (a.observedWallMs - b.observedWallMs) || String(a.cycleId).localeCompare(String(b.cycleId)));
    for (const r of snapRecs) eng.ingestCycle(r);
  }

  const events = eng.flushNewEvents();
  if (events.length) {
    // If prior crash left a partial line without trailing '\n', terminate cleanly first!
    const prefix = recovered.hasIncompleteTail ? '\n' : '';
    await fs.appendFile(eventsFp, prefix + events.map((e) => `${JSON.stringify(e)}\n`).join(''));
  }
  const summary = eng.getSummary();
  const ckptTmp = `${ckptFp}.tmp`;
  await fs.writeFile(ckptTmp, JSON.stringify(eng.state));
  await fs.rename(ckptTmp, ckptFp);
  const sumTmp = `${sumFp}.tmp`;
  await fs.writeFile(sumTmp, JSON.stringify(summary, null, 2));
  await fs.rename(sumTmp, sumFp);
  return { appendedEvents: events.length, recoveredIds: eng.state.recoveredEventIdsFromLog, summary };
}
