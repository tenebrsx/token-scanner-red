/**
 * observer_v4_3.mjs — Monotone Causal Observer with Provenance-Verified Book Freshness (v4_3)
 *
 * Strictly isolated under research/vanilla_timing_lab/v4_3/ (v4_2/ immutable!).
 * Key fixes over v4_2:
 *   1) Late older events (`rawAvailableAtMs < st.lastAvailableAtMs`) NEVER silently rewrite
 *      earlier decisions: logs explicit `LATE_EVENT_DETECTED` and processes at monotone
 *      watermark `effectiveAvailableAtMs = Math.max(rawAvailableAtMs, st.lastAvailableAtMs)`.
 *   2) Book freshness comes STRICTLY from recorded book acquisition provenance
 *      (`item.provenance?.bookObservedWallMs ?? item.provenance?.obFetchedAtMs ?? item.obSummary?.fetchedAtMs`),
 *      NEVER from candle age (`lastCandleOpenTs`). When missing/stale/cross-venue, falls back
 *      transparently to precommitted `NEXT_FULL_1M_OPEN_SLIP` (recording `depthFallbackReason`).
 *   3) Primary valid cohort = `strictFullBarVerified`; `depthMidBarDiagnostics` kept strictly separate!
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import { reconcileFundingEventsV42 } from './funding_reconciler_v4_3.mjs';
import { readGzipIncremental } from './followup_runner_v4_3.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const M1 = 60_000, HOUR = 3_600_000;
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
const makeEventId = (...parts) => crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 20);
const hydrateCompact = (s) => ({
  ...s,
  candles: (s.candles || []).map((c) => (Array.isArray(c) ? { time: c[0], open: c[1], high: c[2], low: c[3], close: c[4], volume: c[5] } : c)),
});

export function computeDepthVwapFill(orderBook, dir, targetNotionalUsd) {
  const bids = (Array.isArray(orderBook?.bids) ? orderBook.bids : []).map(([p, q]) => [num(p), num(q)]).filter(([p, q]) => p > 0 && q > 0).sort((a, b) => b[0] - a[0]);
  const asks = (Array.isArray(orderBook?.asks) ? orderBook.asks : []).map(([p, q]) => [num(p), num(q)]).filter(([p, q]) => p > 0 && q > 0).sort((a, b) => a[0] - b[0]);
  if (!bids.length || !asks.length) return { ok: false, reason: 'EMPTY_ORDERBOOK' };
  const bestBid = bids[0][0], bestAsk = asks[0][0];
  if (!(bestAsk > bestBid)) return { ok: false, reason: 'CROSSED_ORDERBOOK' };
  const spreadBps = ((bestAsk - bestBid) / ((bestBid + bestAsk) / 2)) * 10_000;
  const levels = dir > 0 ? asks : bids;
  let remUsd = targetNotionalUsd, qty = 0, spentUsd = 0, availUsd = 0;
  for (const [p, q] of levels) {
    const lvUsd = p * q; availUsd += lvUsd;
    if (remUsd > 0) { const take = Math.min(remUsd, lvUsd); qty += take / p; spentUsd += take; remUsd -= take; }
  }
  if (remUsd > 1e-6 || !(qty > 0)) return { ok: false, reason: 'INSUFFICIENT_DEPTH', availableBookUsd: r2(availUsd), spreadBps: r2(spreadBps) };
  const vwapPx = spentUsd / qty;
  const impactBps = (dir > 0 ? (vwapPx - bestAsk) / bestAsk : (bestBid - vwapPx) / bestBid) * 10_000;
  return { ok: true, fillPx: vwapPx, spreadBps: r2(spreadBps), bookImpactBps: r2(impactBps), availableBookUsd: r2(availUsd) };
}

export async function scanExistingEventIdsStreaming(eventsFp) {
  const ids = new Set();
  if (!existsSync(eventsFp)) return { ids, badLines: 0, hasIncompleteTail: false };
  const st = await fs.stat(eventsFp);
  let hasIncompleteTail = false;
  if (st.size > 0) {
    const fh = await fs.open(eventsFp, 'r');
    try { const b = Buffer.alloc(1); await fh.read(b, 0, 1, st.size - 1); hasIncompleteTail = b[0] !== 0x0a; } finally { await fh.close(); }
  }
  let badLines = 0;
  const rl = readline.createInterface({ input: createReadStream(eventsFp, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    const t = line.trim(); if (!t) continue;
    try { const o = JSON.parse(t); if (o?.eventId) ids.add(o.eventId); } catch { badLines++; }
  }
  return { ids, badLines, hasIncompleteTail };
}

function emptyState(startMs, baseEq) {
  return {
    version: 'v4.3',
    startMs,
    cursors: { snap: {}, sync: {}, followup: {} },
    seenEventIds: [],
    cyclesProcessed: 0,
    cyclesBeforeStartSkipped: 0,
    lateEventsDetected: 0,
    truncatedTailsSeen: 0,
    badJsonLinesSeen: 0,
    recoveredEventIdsFromLog: 0,
    lastAvailableAtMs: 0,
    portfolio: Object.fromEntries(ALL_ARMS.map((a) => [a, { realizedUsd: 0, peakEqCloseUsd: baseEq, maxDdClosePct: 0, peakEqWorstUsd: baseEq, maxDdWorstPct: 0, riskKillTriggered: false, riskKillAtTs: null, lastEqCloseUsd: baseEq }])),
    openBySym: Object.fromEntries(ALL_ARMS.map((a) => [a, {}])),
    pendingFill: Object.fromEntries(ALL_ARMS.map((a) => [a, {}])),
    execTrades: Object.fromEntries(ALL_ARMS.map((a) => [a, []])),
    pendingFundingTradeIdxs: Object.fromEntries(ALL_ARMS.map((a) => [a, []])),
    sigEpisodes: Object.fromEntries(ALL_ARMS.map((a) => [a, []])),
    sigLastByVenueSym: Object.fromEntries(ALL_ARMS.map((a) => [a, {}])),
    barsByVenueSym: {},
    fundingByVenueSym: {},
    counters: {
      filledBidAskDepth: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      filledBidAskMidBarUnobs: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      filledNext1mOpenSlip: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      depthFallbackReasons: {},
      noFillDepth: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      noFillTimeout: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      blockedRiskKill: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      blockedPortfolioCap: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      staleSignalSkipped: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      missingInputsFailClosed: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      venueSwitchBlocked: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      unmappedVenueTelemetrySeen: {},
    },
  };
}

export function createObserverV43({ prereg, state = null, preExistingEventIds = null, evalTokenFn = evaluateToken } = {}) {
  const cfg = prereg.matchingAndExecutionRules;
  const risk = prereg.riskAndCostAssumptions;
  const maxBookFreshnessMs = cfg.maxBookFreshnessMs ?? 60_000;
  const blockedHigh = new Set(prereg.blockedHighStates);
  const shortVetoes = new Set(prereg.shortVetoCodes);

  const st = state || emptyState(prereg.prospectiveStartMs, risk.baseEquityUsd);
  const eventIdSet = new Set(st.seenEventIds);
  if (preExistingEventIds) {
    let added = 0;
    for (const id of preExistingEventIds) if (!eventIdSet.has(id)) { eventIdSet.add(id); st.seenEventIds.push(id); added++; }
    st.recoveredEventIdsFromLog += added;
  }
  const newEvents = [];
  const bump = (m, k) => { m[k] = (m[k] || 0) + 1; };

  const emit = (kind, arm, cycleId, venue, sym, extraKey, payload) => {
    const eventId = makeEventId(kind, arm || '', cycleId || '', venue || '', sym || '', extraKey || '');
    if (eventIdSet.has(eventId)) return false;
    eventIdSet.add(eventId);
    st.seenEventIds.push(eventId);
    newEvents.push({ eventId, kind, arm, cycleId, venue, sym, ...payload });
    return true;
  };

  const mergeBars = (vKey, bars, availAtMs) => {
    const arr = st.barsByVenueSym[vKey] || [];
    const seen = new Set(arr.map((b) => b.bar1mOpenTs));
    for (const b of bars || []) {
      if (!seen.has(b.bar1mOpenTs) && b.open > 0 && b.high > 0 && b.low > 0 && b.close > 0) {
        arr.push({ ...b, availableAtMs: Math.max(Number(b.availableAtMs ?? availAtMs), availAtMs) });
        seen.add(b.bar1mOpenTs);
      }
    }
    arr.sort((a, b) => a.bar1mOpenTs - b.bar1mOpenTs);
    st.barsByVenueSym[vKey] = arr.slice(-900);
  };

  const mergeFunding = (vKey, settlements, markBars1m, coverageRanges, availAtMs) => {
    const cur = st.fundingByVenueSym[vKey] || { settlements: [], markBars1m: [], coverageRanges: [] };
    const sSeen = new Set(cur.settlements.map((x) => `${x.fundingTime}:${x.fundingRate}`));
    for (const x of settlements || []) {
      const k = `${x.fundingTime}:${x.fundingRate}`;
      if (!sSeen.has(k)) { cur.settlements.push({ ...x, availableAtMs: Math.max(Number(x.availableAtMs ?? availAtMs), availAtMs) }); sSeen.add(k); }
    }
    const mSeen = new Set(cur.markBars1m.map((x) => x.bar1mOpenTs));
    for (const b of markBars1m || []) {
      if (!mSeen.has(b.bar1mOpenTs)) { cur.markBars1m.push({ ...b, availableAtMs: Math.max(Number(b.availableAtMs ?? availAtMs), availAtMs) }); mSeen.add(b.bar1mOpenTs); }
    }
    const rSeen = new Set(cur.coverageRanges.map((r) => `${r[0]}:${r[1]}`));
    for (const r of coverageRanges || []) {
      const a = Number(r[0]), b = Number(r[1]), av = Math.max(Number(r[2] ?? availAtMs), availAtMs);
      if (Number.isFinite(a) && Number.isFinite(b) && !rSeen.has(`${a}:${b}`)) { cur.coverageRanges.push([a, b, av]); rSeen.add(`${a}:${b}`); }
    }
    st.fundingByVenueSym[vKey] = cur;
  };

  const updatePortfolioMtm = (arm, asOfMs, cycleId) => {
    const pf = st.portfolio[arm];
    let unrlC = 0, unrlW = 0;
    for (const p of Object.values(st.openBySym[arm])) {
      const isL = p.dir > 0, rem = p.tp1Filled ? 0.5 : 1.0;
      const locked = p.tp1Filled ? 0.5 * p.qty * (isL ? p.tp1 - p.entryFillPx : p.entryFillPx - p.tp1) : 0;
      const cPx = p.lastVerifiedClose ?? p.entryFillPx, wPx = p.lastVerifiedWorst ?? cPx;
      unrlC += locked + rem * p.qty * (isL ? cPx - p.entryFillPx : p.entryFillPx - cPx);
      unrlW += locked + rem * p.qty * (isL ? wPx - p.entryFillPx : p.entryFillPx - wPx);
    }
    const eqC = risk.baseEquityUsd + pf.realizedUsd + unrlC;
    const eqW = risk.baseEquityUsd + pf.realizedUsd + unrlW;
    pf.lastEqCloseUsd = eqC;
    if (eqC > pf.peakEqCloseUsd) pf.peakEqCloseUsd = eqC;
    if (eqW > pf.peakEqWorstUsd) pf.peakEqWorstUsd = eqW;
    const ddC = pf.peakEqCloseUsd > 0 ? ((pf.peakEqCloseUsd - eqC) / pf.peakEqCloseUsd) * 100 : 0;
    const ddW = pf.peakEqWorstUsd > 0 ? ((pf.peakEqWorstUsd - eqW) / pf.peakEqWorstUsd) * 100 : 0;
    if (ddC > pf.maxDdClosePct) pf.maxDdClosePct = ddC;
    if (ddW > pf.maxDdWorstPct) pf.maxDdWorstPct = ddW;
    if (!pf.riskKillTriggered && Math.max(ddC, ddW) >= risk.killDdPct) {
      pf.riskKillTriggered = true; pf.riskKillAtTs = asOfMs;
      emit('RISK_KILL_TRIGGERED', arm, cycleId, null, null, String(asOfMs), { ddClosePct: r2(ddC), ddWorstPct: r2(ddW) });
    }
  };

  const reconcilePendingFunding = (asOfMs, tag) => {
    for (const arm of ALL_ARMS) {
      const keep = [];
      for (const idx of st.pendingFundingTradeIdxs[arm]) {
        const tr = st.execTrades[arm][idx];
        if (!tr || tr.censored || tr.fundingVerified || asOfMs - tr.exitTs > 24 * HOUR) continue;
        const fData = st.fundingByVenueSym[`${tr.venue}::${tr.sym}`];
        const fr = reconcileFundingEventsV42({
          venue: tr.venue, entryTs: tr.entryTs, exitTs: tr.exitTs, asOfMs,
          tp1FillTs: tr.tp1FillTs, entryQty: tr.qty, dir: tr.dir,
          settlements: fData?.settlements || [], markBars1m: fData?.markBars1m || [],
          coverageRanges: (fData?.coverageRanges || []).map(([a, b, av]) => ({ startMs: a, endMs: b, availableAtMs: av })),
        });
        if (fr.verified && fr.verifiedCashUsd !== null) {
          tr.fundingStatus = fr.status; tr.fundingVerified = true; tr.fundingVerifiedCashUsd = fr.verifiedCashUsd;
          tr.netVerified040Usd = r2(tr.netPriceOnly040Usd + fr.verifiedCashUsd);
          tr.netVerified040R = r3(tr.netVerified040Usd / risk.riskPerTradeUsd);
          st.portfolio[arm].realizedUsd += fr.verifiedCashUsd;
          emit('FUNDING_RECONCILED', arm, tag, tr.venue, tr.sym, `${tr.sigTs}:${asOfMs}`, { sigTs: tr.sigTs, verified: true, status: fr.status, verifiedCashUsd: fr.verifiedCashUsd, reconciledAtMs: asOfMs });
        } else { tr.fundingStatus = fr.status; keep.push(idx); }
      }
      st.pendingFundingTradeIdxs[arm] = keep;
    }
  };

  const closePosition = (arm, pos, exitTs, exitPx, reason, censored, continuousPathVerified, asOfMs, cycleId) => {
    const isL = pos.dir > 0, entryPx = pos.entryFillPx;
    const feeUsd = pos.notionalUsd * (risk.primaryFeeRtPct / 100);
    let grossPct = null, netPriceOnly040Usd = null, netPriceOnly040Pct = null, netPriceOnly040R = null;
    let funding = { status: 'UNVERIFIED_CENSORED', verified: false, verifiedCashUsd: null };
    let netVerified040Usd = null, netVerified040R = null;
    if (!censored && exitPx > 0) {
      const leg2 = pos.qty * (isL ? exitPx - entryPx : entryPx - exitPx);
      const leg1 = pos.tp1Filled ? pos.qty * (isL ? pos.tp1 - entryPx : entryPx - pos.tp1) : 0;
      const grossUsd = pos.tp1Filled ? 0.5 * leg1 + 0.5 * leg2 : leg2;
      grossPct = (grossUsd / pos.notionalUsd) * 100;
      netPriceOnly040Usd = grossUsd - feeUsd;
      netPriceOnly040Pct = grossPct - risk.primaryFeeRtPct;
      netPriceOnly040R = netPriceOnly040Usd / risk.riskPerTradeUsd;
      st.portfolio[arm].realizedUsd += netPriceOnly040Usd;
      const fData = st.fundingByVenueSym[`${pos.venue}::${pos.sym}`];
      funding = reconcileFundingEventsV42({
        venue: pos.venue, entryTs: pos.entryTs, exitTs, asOfMs,
        tp1FillTs: pos.tp1FillTs, entryQty: pos.qty, dir: pos.dir,
        settlements: fData?.settlements || [], markBars1m: fData?.markBars1m || [],
        coverageRanges: (fData?.coverageRanges || []).map(([a, b, av]) => ({ startMs: a, endMs: b, availableAtMs: av })),
      });
      if (funding.verified && funding.verifiedCashUsd !== null) {
        netVerified040Usd = r2(netPriceOnly040Usd + funding.verifiedCashUsd);
        netVerified040R = r3(netVerified040Usd / risk.riskPerTradeUsd);
        st.portfolio[arm].realizedUsd += funding.verifiedCashUsd;
      }
    }
    const trade = {
      arm, venue: pos.venue, sym: pos.sym, dir: pos.dir,
      sigCycleId: pos.sigCycleId, sigDecisionId: pos.sigDecisionId,
      sigTs: pos.sigTs, sigRefLastPx: pos.sigRefLastPx,
      entryTs: pos.entryTs, entryBarFloorTs: pos.entryBarFloorTs,
      entryMethod: pos.entryMethod, depthFallbackReason: pos.depthFallbackReason,
      entryMidBarRemainder: pos.entryMidBarRemainder, midBarGapMs: pos.midBarGapMs,
      entryFillPx: entryPx, notionalUsd: r2(pos.notionalUsd), qty: pos.qty,
      exitTs, exitPx: censored ? null : exitPx,
      tp1Filled: pos.tp1Filled, tp1FillTs: pos.tp1FillTs,
      censored, continuousPathVerified, strictFullBarVerified: continuousPathVerified && !censored,
      reason, grossPct: r3(grossPct), netPriceOnly040Usd: r2(netPriceOnly040Usd), netPriceOnly040Pct: r3(netPriceOnly040Pct), netPriceOnly040R: r3(netPriceOnly040R),
      fundingStatus: funding.status, fundingVerified: funding.verified, fundingVerifiedCashUsd: funding.verifiedCashUsd,
      netVerified040Usd, netVerified040R,
    };
    const idx = st.execTrades[arm].push(trade) - 1;
    if (!censored && !funding.verified) st.pendingFundingTradeIdxs[arm].push(idx);
    emit('EXEC_CLOSE', arm, cycleId, pos.venue, pos.sym, `${pos.sigTs}:${reason}`, trade);
  };

  function stepOpenPositions(arm, asOfMs, cycleId) {
    const mp = st.openBySym[arm];
    for (const sym of Object.keys(mp)) {
      const pos = mp[sym];
      const bars = st.barsByVenueSym[`${pos.venue}::${sym}`] || [];
      const cands = bars.filter((b) => b.availableAtMs <= asOfMs && b.bar1mOpenTs >= pos.nextBarOpenTs && b.bar1mCloseTs <= asOfMs);
      let closed = false;
      for (const b of cands) {
        if (b.bar1mOpenTs > pos.nextBarOpenTs) {
          closePosition(arm, pos, pos.lastVerifiedCloseTs || pos.entryTs, null, 'CENSORED_GAP_MISSING_1M', true, false, asOfMs, cycleId);
          closed = true; break;
        }
        const isL = pos.dir > 0;
        pos.lastVerifiedClose = b.close; pos.lastVerifiedWorst = isL ? b.low : b.high; pos.lastVerifiedCloseTs = b.bar1mCloseTs;
        pos.nextBarOpenTs = b.bar1mOpenTs + M1; pos.verifiedBarsSeen++;
        if (isL ? b.low <= pos.sl : b.high >= pos.sl) {
          const fillPx = isL ? Math.min(b.open, pos.sl) : Math.max(b.open, pos.sl);
          closePosition(arm, pos, b.bar1mCloseTs, fillPx, pos.tp1Filled ? 'BE_STOP_BAR' : 'HARD_SL_BAR', false, pos.entryMidBarRemainder === null, asOfMs, cycleId);
          closed = true; break;
        }
        if (isL ? b.high >= pos.tp2 : b.low <= pos.tp2) {
          closePosition(arm, pos, b.bar1mCloseTs, pos.tp2, 'TP2_HIT_BAR', false, pos.entryMidBarRemainder === null, asOfMs, cycleId);
          closed = true; break;
        }
        if (!pos.tp1Filled && (isL ? b.high >= pos.tp1 : b.low <= pos.tp1)) {
          pos.tp1Filled = true; pos.tp1FillTs = b.bar1mCloseTs; pos.sl = pos.entryFillPx;
        }
        if (b.bar1mCloseTs - pos.entryTs >= cfg.maxHoldMs) {
          closePosition(arm, pos, b.bar1mCloseTs, b.close, 'TIME_EXIT_BAR', false, pos.entryMidBarRemainder === null, asOfMs, cycleId);
          closed = true; break;
        }
      }
      if (closed) { delete mp[sym]; continue; }
      const lastRef = pos.lastVerifiedCloseTs || pos.entryTs;
      if (asOfMs - lastRef > cfg.maxObsGapCensorMs) {
        closePosition(arm, pos, lastRef, null, pos.verifiedBarsSeen > 0 ? 'CENSORED_GAP_MISSING_1M' : 'MISSING_SAME_VENUE_FOLLOWUP', true, false, asOfMs, cycleId);
        delete mp[sym];
      }
    }
    updatePortfolioMtm(arm, asOfMs, cycleId);
  }

  function tryFillPending(arm, asOfMs, byVenueSym, cycleId) {
    const pend = st.pendingFill[arm], pf = st.portfolio[arm];
    for (const sym of Object.keys(pend)) {
      const p = pend[sym];
      if (asOfMs <= p.sigTs) continue;
      if (pf.riskKillTriggered) { st.counters.blockedRiskKill[arm]++; delete pend[sym]; continue; }
      if (st.openBySym[arm][sym]) { delete pend[sym]; continue; }
      const openList = Object.values(st.openBySym[arm]);
      const grossUsed = openList.reduce((s, o) => s + o.notionalUsd, 0);
      const stopFrac = Math.max(risk.minStopDistFrac, Math.abs(p.plan.stopLoss - p.sigRefLastPx) / p.sigRefLastPx);
      const targetNotionalUsd = Math.min(risk.maxNotionalPerTradeUsd, risk.riskPerTradeUsd / stopFrac, Math.max(0, risk.maxGrossExposureUsd - grossUsed));
      if (openList.length >= risk.maxConcurrentPositions || targetNotionalUsd < 10) {
        st.counters.blockedPortfolioCap[arm]++; delete pend[sym]; continue;
      }

      // Priority 1: ONLY when explicit recorded BOOK ACQUISITION PROVENANCE exists, is fresh (<=60s), and matches venue!
      // NEVER uses candle age (`lastCandleOpenTs`) as book freshness!
      let fill = null;
      let depthFallbackReason = null;
      const item = byVenueSym ? byVenueSym.get(`${p.venue}::${sym}`) : null;
      if (item && asOfMs - p.sigTs <= 60_000) {
        const bookTs = item.provenance?.bookObservedWallMs ?? item.provenance?.obFetchedAtMs ?? item.obSummary?.fetchedAtMs ?? null;
        const bookVenue = (item.provenance?.bookSourceVenue ?? item.snapshot.exchange ?? 'UNKNOWN').toUpperCase();
        if (!finite(bookTs)) {
          depthFallbackReason = 'BOOK_PROVENANCE_MISSING';
        } else if (bookVenue !== p.venue) {
          depthFallbackReason = 'BOOK_VENUE_MISMATCH';
        } else if (asOfMs - num(bookTs) > maxBookFreshnessMs || num(bookTs) > asOfMs) {
          depthFallbackReason = 'BOOK_STALE_OR_FUTURE';
        } else {
          const depth = computeDepthVwapFill(item.snapshot.orderBook, p.dir, targetNotionalUsd);
          if (depth.ok) {
            const midRem = asOfMs % M1 !== 0;
            fill = {
              fillPx: depth.fillPx, method: 'BID_ASK_DEPTH_VWAP', depthFallbackReason: null,
              spreadBps: depth.spreadBps, impactBps: depth.bookImpactBps,
              entryTs: asOfMs, entryBarFloorTs: Math.ceil(asOfMs / M1) * M1,
              entryMidBarRemainder: midRem ? 'UNOBSERVABLE_MID_BAR_REMAINDER' : null,
              midBarGapMs: midRem ? (Math.ceil(asOfMs / M1) * M1 - asOfMs) : 0,
            };
          } else if (depth.reason === 'INSUFFICIENT_DEPTH' || depth.reason === 'CROSSED_ORDERBOOK') {
            st.counters.noFillDepth[arm]++;
            emit('NO_FILL_DEPTH', arm, cycleId, p.venue, sym, String(p.sigTs), depth);
            delete pend[sym]; continue;
          } else depthFallbackReason = depth.reason;
        }
        if (depthFallbackReason) bump(st.counters.depthFallbackReasons, depthFallbackReason);
      }

      // Priority 2: precommitted NEXT_FULL_1M_OPEN_SLIP (entire fill bar stepped stop-first!)
      if (!fill) {
        const firstFullOpen = p.precommittedFirstFullOpenTs;
        if (p.sigTs < firstFullOpen) {
          const b = (st.barsByVenueSym[`${p.venue}::${sym}`] || []).find((x) => x.availableAtMs <= asOfMs && x.bar1mOpenTs === firstFullOpen && x.bar1mCloseTs <= asOfMs);
          if (b) {
            const slipMult = p.dir > 0 ? (1 + cfg.next1mOpenAdverseSlipBps / 10_000) : (1 - cfg.next1mOpenAdverseSlipBps / 10_000);
            fill = {
              fillPx: b.open * slipMult, method: 'NEXT_FULL_1M_OPEN_SLIP',
              depthFallbackReason: depthFallbackReason || p.depthFallbackReason || 'NO_EXPLICIT_BOOK_AT_NEXT_TICK',
              spreadBps: null, impactBps: cfg.next1mOpenAdverseSlipBps,
              entryTs: b.bar1mOpenTs, entryBarFloorTs: b.bar1mOpenTs,
              entryMidBarRemainder: null, midBarGapMs: 0,
            };
          } else if (depthFallbackReason) {
            p.depthFallbackReason = depthFallbackReason;
          }
        }
      }

      if (fill) {
        const ratio = fill.fillPx / p.sigRefLastPx;
        const initialSl = p.plan.stopLoss * ratio;
        const adjStopFrac = Math.max(risk.minStopDistFrac, Math.abs(initialSl - fill.fillPx) / fill.fillPx);
        const notionalUsd = Math.min(targetNotionalUsd, risk.riskPerTradeUsd / adjStopFrac);
        if (fill.method === 'BID_ASK_DEPTH_VWAP') {
          st.counters.filledBidAskDepth[arm]++;
          if (fill.entryMidBarRemainder) st.counters.filledBidAskMidBarUnobs[arm]++;
        } else st.counters.filledNext1mOpenSlip[arm]++;
        st.openBySym[arm][sym] = {
          sym, venue: p.venue, dir: p.dir,
          sigCycleId: p.sigCycleId, sigDecisionId: p.sigDecisionId,
          sigTs: p.sigTs, sigRefLastPx: p.sigRefLastPx,
          entryTs: fill.entryTs, entryBarFloorTs: fill.entryBarFloorTs, nextBarOpenTs: fill.entryBarFloorTs,
          entryMethod: fill.method, depthFallbackReason: fill.depthFallbackReason,
          entryMidBarRemainder: fill.entryMidBarRemainder, midBarGapMs: fill.midBarGapMs,
          entryFillPx: fill.fillPx, notionalUsd, qty: notionalUsd / fill.fillPx,
          initialSl, sl: initialSl, tp1: p.plan.tp1 * ratio, tp2: p.plan.tp2 * ratio,
          tp1Filled: false, tp1FillTs: null, verifiedBarsSeen: 0,
          lastVerifiedClose: fill.fillPx, lastVerifiedWorst: fill.fillPx, lastVerifiedCloseTs: fill.entryTs,
        };
        emit('EXEC_FILL', arm, cycleId, p.venue, sym, String(p.sigTs), { sigTs: p.sigTs, entryTs: fill.entryTs, entryMethod: fill.method, depthFallbackReason: fill.depthFallbackReason, entryMidBarRemainder: fill.entryMidBarRemainder, entryFillPx: fill.fillPx, notionalUsd: r2(notionalUsd) });
        delete pend[sym]; continue;
      }
      if (asOfMs - p.sigTs > 180_000) {
        st.counters.noFillTimeout[arm]++;
        emit('NO_FILL_TIMEOUT', arm, cycleId, p.venue, sym, String(p.sigTs), { sigTs: p.sigTs, checkedTs: asOfMs });
        delete pend[sym];
      }
    }
  }

  function processCausalEvent(ev) {
    const rawAsOf = Number(ev.availableAtMs);
    if (!Number.isFinite(rawAsOf)) return false;
    // Monotone causal watermark: late older event NEVER rewrites earlier decisions!
    let asOfMs = rawAsOf;
    if (st.lastAvailableAtMs > 0 && rawAsOf < st.lastAvailableAtMs) {
      st.lateEventsDetected++;
      asOfMs = st.lastAvailableAtMs;
      emit('LATE_EVENT_DETECTED', null, ev.tieKey || ev.kind, null, null, `${rawAsOf}:${asOfMs}`, { eventKind: ev.kind, rawAvailableAtMs: rawAsOf, effectiveAvailableAtMs: asOfMs });
    } else {
      st.lastAvailableAtMs = rawAsOf;
    }

    if (ev.kind === 'TELEMETRY' || ev.kind === 'FOLLOWUP') {
      const rows = ev.kind === 'TELEMETRY' ? (ev.payload.openPosTelemetry || []) : (ev.payload.results || []);
      for (const row of rows) {
        const tv = (row.tradeVenue || row.venue || 'UNKNOWN').toUpperCase();
        if (!row.telemetryVenue || row.telemetryVenue.toUpperCase() !== tv || row.status !== 'OK_SAME_VENUE') {
          bump(st.counters.unmappedVenueTelemetrySeen, `${tv}:${row.status || 'UNKNOWN'}`);
          continue;
        }
        const vk = `${tv}::${row.symbol}`;
        if (Array.isArray(row.bars1m) && row.bars1m.length) mergeBars(vk, row.bars1m, asOfMs);
        if ((row.settlements?.length || 0) > 0 || (row.fundingCoverageRanges?.length || 0) > 0) {
          mergeFunding(vk, row.settlements || [], row.markBars1m || [], row.fundingCoverageRanges || [], asOfMs);
        }
      }
      const tag = ev.payload.cycleId || `${ev.kind}:${asOfMs}`;
      for (const arm of ALL_ARMS) tryFillPending(arm, asOfMs, null, tag);
      for (const arm of ALL_ARMS) stepOpenPositions(arm, asOfMs, tag);
      reconcilePendingFunding(asOfMs, tag);
      return true;
    }

    if (ev.kind === 'CYCLE') {
      const rec = ev.payload;
      if (!rec || rec.v !== '2.2' || !rec.cycleId) return false;
      if (rawAsOf < st.startMs) { st.cyclesBeforeStartSkipped++; return false; }
      st.cyclesProcessed++;

      const byVenueSym = new Map();
      for (const item of rec.entries || []) {
        const s = item?.snapshot;
        if (!s || !finite(s.price) || num(s.price) <= 0) continue;
        byVenueSym.set(`${(s.exchange || 'UNKNOWN').toUpperCase()}::${s.symbol}`, item);
      }
      for (const arm of ALL_ARMS) tryFillPending(arm, asOfMs, byVenueSym, rec.cycleId);
      for (const arm of ALL_ARMS) stepOpenPositions(arm, asOfMs, rec.cycleId);
      reconcilePendingFunding(asOfMs, rec.cycleId);

      for (const item of rec.entries || []) {
        const s = item?.snapshot, le = item?.liveEval;
        if (!s || !le || !finite(s.price) || num(s.price) <= 0) continue;
        const venue = (s.exchange || 'UNKNOWN').toUpperCase(), sym = s.symbol, vKey = `${venue}::${sym}`;
        const lastC = item.provenance?.lastCandleOpenTs;
        const isStaleCandle = finite(lastC) && asOfMs - num(lastC) > cfg.maxCandleStalenessMs;
        const isCtrlL = le.stateCode === 'STRONG_LONG', isCtrlS = le.stateCode === 'STRONG_SHORT';
        const mayChal = (finite(s.spotCvdSlope) && (num(s.spotCvdSlope) >= 10 || num(s.spotCvdSlope) <= -6)) || (finite(le.longScore) && num(le.longScore) >= 68) || (finite(le.shortScore) && num(le.shortScore) >= 72);
        if (!isCtrlL && !isCtrlS && !mayChal) continue;

        const out = evalTokenFn({ ...hydrateCompact(s), evaluatedAtMs: asOfMs });
        const stInfo = out.metrics?.structure || {}, vol = out.metrics?.volRegime || {};
        const atr = vol.atr || num(s.price) * 0.015;
        const mkL = () => (out.tradePlan?.tp2 > 0 && out.tradePlan.direction === 'LONG' ? out.tradePlan : { direction: 'LONG', stopLoss: Math.min(num(s.price) - atr * 1.1, Math.max(num(s.price) - atr * 2.8, (stInfo.lastHigherLow || num(s.price) - atr * 1.6) * 0.998)), tp1: num(s.price) + atr * 1.5, tp2: num(s.price) + atr * 3.2 });
        const mkS = () => (out.tradePlan?.tp2 > 0 && out.tradePlan.direction === 'SHORT' ? out.tradePlan : { direction: 'SHORT', stopLoss: Math.max(num(s.price) + atr * 1.1, Math.min(num(s.price) + atr * 2.8, (stInfo.recentSwingHigh || num(s.price) + atr * 1.6) * 1.002)), tp1: num(s.price) - atr * 1.5, tp2: num(s.price) - atr * 3.2 });
        const blocked = blockedHigh.has(le.stateCode);
        const shortVetoed = (le.vetoes || []).some((v) => shortVetoes.has(v));
        const vwapPx = num(out.metrics?.vwap || 0);
        const aboveVwap = vwapPx > 0 && num(s.price) >= vwapPx, belowVwap = vwapPx > 0 && num(s.price) < vwapPx;
        const trigStruct = Boolean(stInfo.bosBullish || vol.isSqueeze || out.quadrant?.code === 'REAL_MOMENTUM');

        const fire = (arm, plan) => {
          if (isStaleCandle) { st.counters.staleSignalSkipped[arm]++; return; }
          if (!plan || !(plan.stopLoss > 0 && plan.tp1 > 0 && plan.tp2 > 0)) return;
          if (asOfMs - (st.sigLastByVenueSym[arm][vKey] ?? -Infinity) >= cfg.signalEpisodeDebounceMs) {
            st.sigLastByVenueSym[arm][vKey] = asOfMs;
            const ep = { arm, venue, sym, dir: dirOf(arm), sigTs: asOfMs, sigRefLastPx: num(s.price), cycleId: rec.cycleId, decisionId: item.decisionId || le.decisionId || null };
            st.sigEpisodes[arm].push(ep);
            emit('SIGNAL_EPISODE', arm, rec.cycleId, venue, sym, String(asOfMs), ep);
          }
          if (st.portfolio[arm].riskKillTriggered) { st.counters.blockedRiskKill[arm]++; return; }
          const curOpen = st.openBySym[arm][sym];
          if (curOpen) { if (curOpen.venue !== venue) st.counters.venueSwitchBlocked[arm]++; return; }
          if (st.pendingFill[arm][sym]) return;
          st.pendingFill[arm][sym] = { venue, sym, dir: dirOf(arm), sigCycleId: rec.cycleId, sigDecisionId: item.decisionId || le.decisionId || null, sigTs: asOfMs, precommittedFirstFullOpenTs: Math.ceil(asOfMs / M1) * M1, sigRefLastPx: num(s.price), plan };
          emit('SIGNAL_PENDING_FILL', arm, rec.cycleId, venue, sym, String(asOfMs), { sigTs: asOfMs, sigRefLastPx: num(s.price) });
        };

        if (isCtrlL) fire('CTRL_LIVE_VANILLA_SL', mkL());
        if (isCtrlS) fire('CTRL_LIVE_VANILLA_SS', mkS());
        if (!finite(s.spotCvdSlope) || !finite(s.fundingRate)) { if (finite(le.longScore) && num(le.longScore) >= 68) st.counters.missingInputsFailClosed.C1_SL_SCORE72_EARLY++; continue; }
        if (!blocked && num(s.spotCvdSlope) >= 10 && trigStruct && num(s.fundingRate) <= 0.00025 && finite(le.longScore) && num(le.longScore) >= 72) fire('C1_SL_SCORE72_EARLY', mkL());
        if (!blocked && aboveVwap && stInfo.trend === 'UPTREND' && num(s.spotCvdSlope) >= 10 && finite(s.perpCvdSlope) && num(s.perpCvdSlope) >= 5 && num(s.fundingRate) <= 0.00025 && finite(s.oiChangePct) && num(s.oiChangePct) >= 1 && finite(le.longScore) && num(le.longScore) >= 68 && s.oiDivergenceBearish !== true && !stInfo.chochBearish) fire('C2_HOLD_PRE_BOS_68', mkL());
        if (!shortVetoed && belowVwap && (out.metrics?.volumeProfile?.inAirPocket || stInfo.bosBearish) && num(s.spotCvdSlope) <= -6 && finite(le.shortScore) && num(le.shortScore) >= 72) fire('S1_SS_SCORE72_EARLY', mkS());
      }
      return true;
    }
    return false;
  }

  function summarizeArm(arm) {
    const all = st.execTrades[arm];
    const strictFull = all.filter((t) => !t.censored && t.strictFullBarVerified);
    const depthMidBar = all.filter((t) => !t.censored && t.entryMidBarRemainder === 'UNOBSERVABLE_MID_BAR_REMAINDER');
    const verFunding = all.filter((t) => !t.censored && t.fundingVerified);
    const pf = st.portfolio[arm];
    return {
      primaryStrictFullBarCohort: {
        n: strictFull.length,
        avgNetPriceOnly040Pct: r3(mean(strictFull.map((t) => t.netPriceOnly040Pct))),
        verifiedFundingClosed: verFunding.length,
        totalVerifiedFundingUsd: r4(verFunding.reduce((s, t) => s + (t.fundingVerifiedCashUsd || 0), 0)),
        verdict: strictFull.length < risk.minClosedCleanPerArm ? `INSUFFICIENT_SAMPLE (${strictFull.length}/${risk.minClosedCleanPerArm})` : 'READY_FOR_REVIEW',
      },
      depthMidBarDiagnostics: {
        n: depthMidBar.length,
        avgNetPriceOnly040Pct: r3(mean(depthMidBar.map((t) => t.netPriceOnly040Pct))),
      },
      coverage: {
        signalEpisodes: st.sigEpisodes[arm].length,
        filledBidAskDepth: st.counters.filledBidAskDepth[arm],
        filledBidAskMidBarUnobs: st.counters.filledBidAskMidBarUnobs[arm],
        filledNext1mOpenSlip: st.counters.filledNext1mOpenSlip[arm],
        blockedRiskKill: st.counters.blockedRiskKill[arm],
        openNow: Object.keys(st.openBySym[arm]).length,
        pendingFundingClosed: st.pendingFundingTradeIdxs[arm].length,
        censored: all.filter((t) => t.censored).length,
      },
      portfolio: { realizedUsd: r2(pf.realizedUsd), maxMtmDdClosePct: r2(pf.maxDdClosePct), maxMtmDdWorstIntrabarPct: r2(pf.maxDdWorstPct), riskKillTriggered: pf.riskKillTriggered },
    };
  }

  return {
    state: st,
    processCausalEvent,
    flushNewEvents: () => newEvents.splice(0, newEvents.length),
    getSummary: () => ({
      version: 'v4.3',
      prospectiveStartUtc: new Date(st.startMs).toISOString(),
      cyclesProcessed: st.cyclesProcessed,
      cyclesBeforeStartSkipped: st.cyclesBeforeStartSkipped,
      lateEventsDetected: st.lateEventsDetected,
      truncatedTailsSeen: st.truncatedTailsSeen,
      badJsonLinesSeen: st.badJsonLinesSeen,
      recoveredEventIdsFromLog: st.recoveredEventIdsFromLog,
      depthFallbackReasons: st.counters.depthFallbackReasons,
      unmappedVenueTelemetrySeen: st.counters.unmappedVenueTelemetrySeen,
      longComparison: Object.fromEntries(LONG_ARMS.map((a) => [a, summarizeArm(a)])),
      shortsDiagnostic: Object.fromEntries(SHORT_ARMS.map((a) => [a, summarizeArm(a)])),
    }),
  };
}

export async function runObserverV43Once({
  tapeDir = path.join(os.homedir(), 'token_scanner_cache', 'live_tape_v2_2'),
  followupDir = null,
  stateDir = path.join(__dirname, 'state'),
  preregPath = path.join(__dirname, 'PREREG_LOCK_v4_3.json'),
  evalTokenFn = evaluateToken,
} = {}) {
  const prereg = JSON.parse(await fs.readFile(preregPath, 'utf8'));
  await fs.mkdir(stateDir, { recursive: true });
  const ckptFp = path.join(stateDir, 'checkpoint.json'), eventsFp = path.join(stateDir, 'events.jsonl'), sumFp = path.join(stateDir, 'summary.json');
  const recovered = await scanExistingEventIdsStreaming(eventsFp);
  const loadedState = existsSync(ckptFp) ? JSON.parse(await fs.readFile(ckptFp, 'utf8')) : null;
  const eng = createObserverV43({ prereg, state: loadedState, preExistingEventIds: recovered.ids, evalTokenFn });
  eng.state.badJsonLinesSeen += recovered.badLines;

  const deltaEvents = [];
  const loadDir = async (dir, suffix, bucket, makeEv) => {
    if (!dir || !existsSync(dir)) return;
    for (const n of (await fs.readdir(dir)).filter((f) => f.endsWith(suffix)).sort()) {
      const prev = eng.state.cursors[bucket][n] || { byteOffset: 0, inode: null };
      const rd = await readGzipIncremental(path.join(dir, n), prev.byteOffset, prev.inode);
      if (rd.truncated) eng.state.truncatedTailsSeen++;
      eng.state.cursors[bucket][n] = { byteOffset: rd.byteOffset, inode: rd.inode };
      for (let i = 0; i < rd.records.length; i++) {
        const e = makeEv(rd.records[i], `${n}:${prev.byteOffset}:${i}`);
        if (e) deltaEvents.push(e);
      }
    }
  };
  await loadDir(tapeDir, '.v2_2_sync.jsonl.gz', 'sync', (r, tie) => r?.type === 'OPEN_POS_TELEMETRY' ? { kind: 'TELEMETRY', kindRank: 0, availableAtMs: Number(r.finishedWallMs ?? r.ts ?? r.observedWallMs), tieKey: tie, payload: r } : null);
  await loadDir(followupDir, '.followup.jsonl.gz', 'followup', (r, tie) => r?.type === 'FOLLOWUP_BATCH' ? { kind: 'FOLLOWUP', kindRank: 0, availableAtMs: Number(r.finishedWallMs ?? r.observedWallMs), tieKey: tie, payload: r } : null);
  await loadDir(tapeDir, '.v2_2.jsonl.gz', 'snap', (r, tie) => r?.v === '2.2' && r?.cycleId ? { kind: 'CYCLE', kindRank: 1, availableAtMs: Number(r.observedWallMs ?? r.evaluatedAtMs), tieKey: r.cycleId || tie, payload: r } : null);

  deltaEvents.sort((a, b) => (a.availableAtMs - b.availableAtMs) || (a.kindRank - b.kindRank) || String(a.tieKey).localeCompare(String(b.tieKey)));
  for (const e of deltaEvents) eng.processCausalEvent(e);

  const events = eng.flushNewEvents();
  if (events.length) {
    const prefix = recovered.hasIncompleteTail ? '\n' : '';
    await fs.appendFile(eventsFp, prefix + events.map((e) => `${JSON.stringify(e)}\n`).join(''));
  }
  const summary = eng.getSummary();
  const ckTmp = `${ckptFp}.tmp`, smTmp = `${sumFp}.tmp`;
  await fs.writeFile(ckTmp, JSON.stringify(eng.state)); await fs.rename(ckTmp, ckptFp);
  await fs.writeFile(smTmp, JSON.stringify(summary, null, 2)); await fs.rename(smTmp, sumFp);
  return { deltaReadCount: deltaEvents.length, appendedEvents: events.length, summary };
}
