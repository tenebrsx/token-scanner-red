/**
 * observer_v4.mjs — Read-Only Streaming Prospective Comparison Observer (Round 5)
 *
 * Strictly isolated under research/vanilla_timing_lab/v4/:
 *   - ZERO network calls, ZERO production writes, ZERO background daemon.
 *   - Reads v2.2 live tape (`~/token_scanner_cache/live_tape_v2_2/*.v2_2*.jsonl.gz`) read-only.
 *   - Atomic checkpoint + append-only deduped JSONL event ledger (idempotent restarts!).
 *   - Frozen C1_SL_SCORE72_EARLY, C2_HOLD_PRE_BOS_68 (primary LONG) + S1_SS_SCORE72_EARLY
 *     (isolated SHORT diagnostic) vs authoritative recorded liveEval labels.
 *   - Strict no-look-ahead, next-observed same-venue fill, staleness check, gap-through &
 *     same-bar stop-first, permanent >15m gap censor, ZERO cross-venue substitution,
 *     bijective 1-to-1 episode matching, equal risk ($10 = 1R / $1k base) & costs (0.40% / 0.12% RT).
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { evaluateToken } from '../../../src/engine/stateMachine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const M1 = 60_000, HOUR = 3_600_000;
const DEFAULT_TAPE_DIR = path.join(os.homedir(), 'token_scanner_cache', 'live_tape_v2_2');
const DEFAULT_PREREG_PATH = path.join(__dirname, 'PREREG_LOCK_v4.json');

export const LONG_ARMS = ['CTRL_LIVE_VANILLA_SL', 'C1_SL_SCORE72_EARLY', 'C2_HOLD_PRE_BOS_68'];
export const SHORT_ARMS = ['CTRL_LIVE_VANILLA_SS', 'S1_SS_SCORE72_EARLY'];
export const ALL_ARMS = [...LONG_ARMS, ...SHORT_ARMS];
const dirOf = (arm) => (SHORT_ARMS.includes(arm) ? -1 : 1);
const finite = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
const num = (v) => Number(v);
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2; };

function makeEventId(...parts) {
  return crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 20);
}

function hydrateCompact(s) {
  return {
    ...s,
    candles: (s.candles || []).map((c) => (Array.isArray(c) ? { time: c[0], open: c[1], high: c[2], low: c[3], close: c[4], volume: c[5] } : c)),
  };
}

/**
 * Safely streams a multi-member `.jsonl.gz` file.
 * Tolerates a truncated/in-flight trailing gzip member without losing complete prior lines.
 */
export async function readGzipJsonlSafe(fp) {
  const records = [];
  let truncatedTail = false;
  let badJsonLines = 0;
  let leftover = '';

  const gunzip = zlib.createGunzip();
  const stream = createReadStream(fp);

  await new Promise((resolve) => {
    const finish = () => resolve();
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
    gunzip.on('error', () => { truncatedTail = true; stream.destroy(); finish(); });
    stream.on('error', () => { truncatedTail = true; finish(); });
    gunzip.on('end', () => {
      const tail = leftover.trim();
      if (tail) { try { records.push(JSON.parse(tail)); } catch { badJsonLines++; truncatedTail = true; } }
      finish();
    });
    stream.pipe(gunzip);
  });

  return { records, truncatedTail, badJsonLines };
}

function emptyState(startMs) {
  return {
    version: 'v4.0',
    startMs,
    processedCycleIds: [],
    processedSyncKeys: [],
    seenEventIds: [],
    cyclesProcessed: 0,
    cyclesBeforeStartSkipped: 0,
    truncatedTailsSeen: 0,
    badJsonLinesSeen: 0,
    lastObservedWallMs: 0,
    // Per-arm execution state (strict per-SYMBOL gate matching paperLogger.js!)
    openBySym: Object.fromEntries(ALL_ARMS.map((a) => [a, {}])),
    pendingFill: Object.fromEntries(ALL_ARMS.map((a) => [a, {}])),
    execTrades: Object.fromEntries(ALL_ARMS.map((a) => [a, []])),
    // Per-arm signal-level unique episodes keyed by venue::symbol
    sigEpisodes: Object.fromEntries(ALL_ARMS.map((a) => [a, []])),
    sigLastByVenueSym: Object.fromEntries(ALL_ARMS.map((a) => [a, {}])),
    // Counters
    counters: {
      staleSignalSkipped: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      noFillTimeout: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      noFillStale: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      missingInputsFailClosed: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      venueSwitchBlocked: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      missingSameVenueFollowup: Object.fromEntries(ALL_ARMS.map((a) => [a, 0])),
      unmappedVenueTelemetrySeen: {},
    },
    // Same-venue closed 1m bars buffered strictly from OPEN_POS_TELEMETRY (never proxied!)
    syncBarsByVenueSym: {},
  };
}

export function createObserverEngine({ prereg, state = null, evalTokenFn = evaluateToken } = {}) {
  const cfg = prereg.matchingAndExecutionRules;
  const risk = prereg.riskAndCostAssumptions;
  const blockedHigh = new Set(prereg.blockedHighStates);
  const shortVetoes = new Set(prereg.shortVetoCodes);

  const st = state || emptyState(prereg.prospectiveStartMs);
  const cycleSet = new Set(st.processedCycleIds);
  const syncKeySet = new Set(st.processedSyncKeys);
  const eventIdSet = new Set(st.seenEventIds);
  const newEvents = [];

  const emit = (kind, arm, cycleId, venue, sym, extraKey, payload) => {
    const eventId = makeEventId(kind, arm || '', cycleId || '', venue || '', sym || '', extraKey || '');
    if (eventIdSet.has(eventId)) return false;
    eventIdSet.add(eventId);
    st.seenEventIds.push(eventId);
    newEvents.push({ eventId, kind, arm, cycleId, venue, sym, ...payload });
    return true;
  };

  const closePosition = (arm, pos, exitTs, exitPx, reason, censored, missingFollowup, cycleId) => {
    const isL = pos.dir > 0;
    const entryPx = pos.entryFillPx;
    const stopFrac = Math.max(risk.minStopDistFrac, Math.abs(pos.initialSl - entryPx) / entryPx);
    const notionalUsd = Math.min(risk.maxNotionalPerTradeUsd, risk.riskPerTradeUsd / stopFrac);
    const qty = notionalUsd / entryPx;
    const fee040Usd = notionalUsd * (risk.primaryFeeRtPct / 100);
    const fee012Usd = notionalUsd * (risk.secondaryFeeRtPct / 100);

    let grossPct = null, grossUsd = null, net040Pct = null, net012Pct = null, net040R = null, net012R = null;
    if (!censored && exitPx > 0) {
      const leg2Pct = ((isL ? exitPx - entryPx : entryPx - exitPx) / entryPx) * 100;
      const leg1Pct = pos.tp1Filled ? ((isL ? pos.tp1 - entryPx : entryPx - pos.tp1) / entryPx) * 100 : 0;
      grossPct = pos.tp1Filled ? 0.5 * leg1Pct + 0.5 * leg2Pct : leg2Pct;
      grossUsd = (grossPct / 100) * notionalUsd;
      net040Pct = grossPct - risk.primaryFeeRtPct;
      net012Pct = grossPct - risk.secondaryFeeRtPct;
      net040R = (grossUsd - fee040Usd) / risk.riskPerTradeUsd;
      net012R = (grossUsd - fee012Usd) / risk.riskPerTradeUsd;
    }
    if (missingFollowup) st.counters.missingSameVenueFollowup[arm]++;

    const trade = {
      arm, venue: pos.venue, sym: pos.sym, dir: pos.dir,
      sigCycleId: pos.sigCycleId, sigDecisionId: pos.sigDecisionId,
      sigTs: pos.sigTs, entryTs: pos.entryTs, exitTs,
      fillLagMs: pos.entryTs - pos.sigTs,
      entryFillPx: entryPx, exitPx: censored ? null : exitPx,
      initialSl: pos.initialSl, tp1: pos.tp1, tp2: pos.tp2,
      tp1Filled: pos.tp1Filled,
      mfePct: r3(pos.mfePct), maePct: r3(pos.maePct),
      notionalUsd: r2(notionalUsd), qty,
      reason, censored, missingFollowup: Boolean(missingFollowup),
      fundingProvenance: cfg.fundingProvenance,
      grossPct: r3(grossPct), net040Pct: r3(net040Pct), net012Pct: r3(net012Pct),
      net040R: r3(net040R), net012R: r3(net012R),
    };
    st.execTrades[arm].push(trade);
    emit('EXEC_CLOSE', arm, cycleId, pos.venue, pos.sym, `${pos.sigTs}:${reason}`, trade);
  };

  /**
   * Step an open position on a full closed 1m OHLC bar (stop-first + adverse gap-through!).
   */
  const stepBar = (arm, pos, bar, cycleId) => {
    const isL = pos.dir > 0;
    const o = bar.open, h = bar.high, l = bar.low, c = bar.close;
    const hiPct = ((isL ? h - pos.entryFillPx : pos.entryFillPx - l) / pos.entryFillPx) * 100;
    const loPct = ((isL ? l - pos.entryFillPx : pos.entryFillPx - h) / pos.entryFillPx) * 100;
    if (hiPct > pos.mfePct) pos.mfePct = hiPct;
    if (loPct < pos.maePct) pos.maePct = loPct;
    pos.lastSeenTs = bar.bar1mCloseTs;
    pos.lastPx = c;

    // 1. SAME-BAR STOP-FIRST + ADVERSE GAP-THROUGH FILL!
    if (isL ? l <= pos.sl : h >= pos.sl) {
      const fillPx = isL ? Math.min(o, pos.sl) : Math.max(o, pos.sl);
      closePosition(arm, pos, bar.bar1mCloseTs, fillPx, pos.tp1Filled ? 'BE_STOP_BAR' : 'HARD_SL_BAR', false, false, cycleId);
      return true;
    }
    // 2. TP2
    if (isL ? h >= pos.tp2 : l <= pos.tp2) {
      closePosition(arm, pos, bar.bar1mCloseTs, pos.tp2, 'TP2_HIT_BAR', false, false, cycleId);
      return true;
    }
    // 3. TP1 (50% scale-out -> move SL to entry BE)
    if (!pos.tp1Filled && (isL ? h >= pos.tp1 : l <= pos.tp1)) {
      pos.tp1Filled = true;
      pos.sl = pos.entryFillPx;
    }
    // 4. Max hold
    if (bar.bar1mCloseTs - pos.entryTs >= cfg.maxHoldMs) {
      closePosition(arm, pos, bar.bar1mCloseTs, c, 'TIME_EXIT_BAR', false, false, cycleId);
      return true;
    }
    return false;
  };

  /**
   * Step an open position on a sparse observed quote (adverse market/gap fill = actual `px`).
   */
  const stepQuote = (arm, pos, obsTs, px, cycleId) => {
    const isL = pos.dir > 0;
    const retPct = ((isL ? px - pos.entryFillPx : pos.entryFillPx - px) / pos.entryFillPx) * 100;
    if (retPct > pos.mfePct) pos.mfePct = retPct;
    if (retPct < pos.maePct) pos.maePct = retPct;
    pos.lastSeenTs = obsTs;
    pos.lastPx = px;

    if (isL ? px <= pos.sl : px >= pos.sl) {
      closePosition(arm, pos, obsTs, px, pos.tp1Filled ? 'BE_STOP_MKT' : 'HARD_SL_MKT', false, false, cycleId);
      return true;
    }
    if (isL ? px >= pos.tp2 : px <= pos.tp2) {
      closePosition(arm, pos, obsTs, pos.tp2, 'TP2_LIMIT', false, false, cycleId);
      return true;
    }
    if (!pos.tp1Filled && (isL ? px >= pos.tp1 : px <= pos.tp1)) {
      pos.tp1Filled = true;
      pos.sl = pos.entryFillPx;
    }
    if (obsTs - pos.entryTs >= cfg.maxHoldMs) {
      closePosition(arm, pos, obsTs, px, 'TIME_EXIT_MKT', false, false, cycleId);
      return true;
    }
    return false;
  };

  function ingestSyncEvent(evt) {
    if (!evt || evt.type !== 'OPEN_POS_TELEMETRY' || !Array.isArray(evt.openPosTelemetry)) return;
    const sk = `${evt.cycleId}|${evt.finishedWallMs || evt.ts || evt.observedWallMs}`;
    if (syncKeySet.has(sk)) return;
    syncKeySet.add(sk);
    st.processedSyncKeys.push(sk);

    for (const row of evt.openPosTelemetry) {
      const tradeVenue = (row.tradeVenue || 'UNKNOWN').toUpperCase();
      if (!row.telemetryVenue || row.telemetryVenue.toUpperCase() !== tradeVenue || row.status !== 'OK_SAME_VENUE') {
        const key = `${tradeVenue}:${row.status || 'UNKNOWN'}`;
        st.counters.unmappedVenueTelemetrySeen[key] = (st.counters.unmappedVenueTelemetrySeen[key] || 0) + 1;
        continue;
      }
      const vKey = `${tradeVenue}::${row.symbol}`;
      const existing = st.syncBarsByVenueSym[vKey] || [];
      const seen = new Set(existing.map((b) => b.bar1mOpenTs));
      for (const b of row.bars1m || []) {
        if (!seen.has(b.bar1mOpenTs) && b.open > 0 && b.high > 0 && b.low > 0 && b.close > 0) {
          existing.push(b);
          seen.add(b.bar1mOpenTs);
        }
      }
      existing.sort((a, b) => a.bar1mOpenTs - b.bar1mOpenTs);
      // Bound rolling cache per symbol (last 600 bars = 10h)
      st.syncBarsByVenueSym[vKey] = existing.slice(-600);
    }
  }

  function ingestCycle(rec) {
    if (!rec || rec.v !== '2.2' || !rec.cycleId) return false;
    const ts = Number(rec.observedWallMs ?? rec.evaluatedAtMs);
    if (!Number.isFinite(ts)) return false;
    if (ts < st.startMs) { st.cyclesBeforeStartSkipped++; return false; }
    if (cycleSet.has(rec.cycleId)) return false;
    cycleSet.add(rec.cycleId);
    st.processedCycleIds.push(rec.cycleId);
    st.cyclesProcessed++;
    if (ts > st.lastObservedWallMs) st.lastObservedWallMs = ts;

    // Build point-in-time same-(venue, symbol) lookup strictly from THIS cycle
    const byVenueSym = new Map();
    for (const item of rec.entries || []) {
      const s = item?.snapshot;
      if (!s || !finite(s.price) || Number(s.price) <= 0) continue;
      const venue = (s.exchange || 'UNKNOWN').toUpperCase();
      byVenueSym.set(`${venue}::${s.symbol}`, item);
    }

    // 1. Fill pending signals ONLY on strictly later observed same-venue tick (<=60s, fresh!)
    for (const arm of ALL_ARMS) {
      const pend = st.pendingFill[arm];
      for (const sym of Object.keys(pend)) {
        const p = pend[sym];
        if (ts <= p.sigTs) continue;
        if (ts - p.sigTs > 60_000) {
          st.counters.noFillTimeout[arm]++;
          emit('NO_FILL_TIMEOUT', arm, rec.cycleId, p.venue, sym, String(p.sigTs), { sigTs: p.sigTs, checkedTs: ts });
          delete pend[sym];
          continue;
        }
        const item = byVenueSym.get(`${p.venue}::${sym}`);
        if (!item) continue;
        const lastC = item.provenance?.lastCandleOpenTs;
        if (finite(lastC) && ts - Number(lastC) > cfg.maxCandleStalenessMs) {
          st.counters.noFillStale[arm]++;
          emit('NO_FILL_STALE', arm, rec.cycleId, p.venue, sym, String(p.sigTs), { sigTs: p.sigTs, obsTs: ts, lastCandleOpenTs: lastC });
          delete pend[sym];
          continue;
        }
        if (st.openBySym[arm][sym]) { delete pend[sym]; continue; }
        const fillPx = Number(item.snapshot.price);
        const ratio = fillPx / p.sigPx;
        const initialSl = p.plan.stopLoss * ratio;
        st.openBySym[arm][sym] = {
          sym, venue: p.venue, dir: p.dir,
          sigCycleId: p.sigCycleId, sigDecisionId: p.sigDecisionId,
          sigTs: p.sigTs, entryTs: ts, lastSeenTs: ts,
          entryFillPx: fillPx, lastPx: fillPx,
          initialSl, sl: initialSl, tp1: p.plan.tp1 * ratio, tp2: p.plan.tp2 * ratio,
          tp1Filled: false, mfePct: 0, maePct: 0,
        };
        emit('EXEC_FILL', arm, rec.cycleId, p.venue, sym, String(p.sigTs), { sigTs: p.sigTs, entryTs: ts, fillLagMs: ts - p.sigTs, entryFillPx: fillPx });
        delete pend[sym];
      }
    }

    // 2. Step open positions (same-venue closed 1m telemetry bars first, then cycle quote; >15m gap -> permanent censor!)
    for (const arm of ALL_ARMS) {
      const mp = st.openBySym[arm];
      for (const sym of Object.keys(mp)) {
        const pos = mp[sym];
        const vKey = `${pos.venue}::${sym}`;
        let closed = false;

        // First apply any strictly same-venue closed 1m bars observed up to `ts`
        const bars = st.syncBarsByVenueSym[vKey] || [];
        for (const b of bars) {
          if (b.bar1mCloseTs <= pos.lastSeenTs || b.bar1mOpenTs < pos.entryTs || b.bar1mCloseTs > ts) continue;
          if (stepBar(arm, pos, b, rec.cycleId)) { closed = true; break; }
        }
        if (closed) { delete mp[sym]; continue; }

        const item = byVenueSym.get(vKey);
        if (item) {
          const lastC = item.provenance?.lastCandleOpenTs;
          const stale = finite(lastC) && ts - Number(lastC) > cfg.maxCandleStalenessMs;
          if (!stale && stepQuote(arm, pos, ts, Number(item.snapshot.price), rec.cycleId)) {
            delete mp[sym];
            continue;
          }
        }
        // Permanent >15m gap censor (NEVER resumes even if coin reappears later!)
        if (ts - pos.lastSeenTs > cfg.maxObsGapCensorMs) {
          closePosition(arm, pos, pos.lastSeenTs, pos.lastPx, 'CENSORED_GAP_GT15M', true, true, rec.cycleId);
          delete mp[sym];
        }
      }
    }

    // 3. Evaluate arms causally from THIS cycle's point-in-time snapshot ONLY
    for (const item of rec.entries || []) {
      const s = item?.snapshot;
      const le = item?.liveEval;
      if (!s || !le || !finite(s.price) || Number(s.price) <= 0) continue;
      const venue = (s.exchange || 'UNKNOWN').toUpperCase();
      const sym = s.symbol;
      const vKey = `${venue}::${sym}`;
      const lastC = item.provenance?.lastCandleOpenTs;
      const isStale = finite(lastC) && ts - Number(lastC) > cfg.maxCandleStalenessMs;

      const isCtrlLong = le.stateCode === 'STRONG_LONG';
      const isCtrlShort = le.stateCode === 'STRONG_SHORT';
      const mayChal = (finite(s.spotCvdSlope) && (num(s.spotCvdSlope) >= 10 || num(s.spotCvdSlope) <= -6))
        || (finite(le.longScore) && num(le.longScore) >= 68)
        || (finite(le.shortScore) && num(le.shortScore) >= 72);
      if (!isCtrlLong && !isCtrlShort && !mayChal) continue;

      const ev = evalTokenFn({ ...hydrateCompact(s), evaluatedAtMs: ts });
      const stInfo = ev.metrics?.structure || {};
      const vol = ev.metrics?.volRegime || {};
      const atr = vol.atr || Number(s.price) * 0.015;
      const makeLongPlan = () => {
        if (ev.tradePlan?.tp2 > 0 && ev.tradePlan.direction === 'LONG') return ev.tradePlan;
        const structSl = (stInfo.lastHigherLow || Number(s.price) - atr * 1.6) * 0.998;
        return { direction: 'LONG', stopLoss: Math.min(Number(s.price) - atr * 1.1, Math.max(Number(s.price) - atr * 2.8, structSl)), tp1: Number(s.price) + atr * 1.5, tp2: Number(s.price) + atr * 3.2 };
      };
      const makeShortPlan = () => {
        if (ev.tradePlan?.tp2 > 0 && ev.tradePlan.direction === 'SHORT') return ev.tradePlan;
        const structSl = (stInfo.recentSwingHigh || Number(s.price) + atr * 1.6) * 1.002;
        return { direction: 'SHORT', stopLoss: Math.max(Number(s.price) + atr * 1.1, Math.min(Number(s.price) + atr * 2.8, structSl)), tp1: Number(s.price) - atr * 1.5, tp2: Number(s.price) - atr * 3.2 };
      };

      const isBlockedHigh = blockedHigh.has(le.stateCode);
      const isShortVetoed = (le.vetoes || []).some((v) => shortVetoes.has(v));
      const vwapPx = Number(ev.metrics?.vwap || 0);
      const aboveVwap = vwapPx > 0 && Number(s.price) >= vwapPx;
      const belowVwap = vwapPx > 0 && Number(s.price) < vwapPx;
      const trigStruct = Boolean(stInfo.bosBullish || vol.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM');

      const fire = (arm, plan) => {
        if (isStale) { st.counters.staleSignalSkipped[arm]++; return; }
        if (!plan || !(plan.stopLoss > 0 && plan.tp1 > 0 && plan.tp2 > 0)) return;
        const prevSig = st.sigLastByVenueSym[arm][vKey] ?? -Infinity;
        if (ts - prevSig >= cfg.signalEpisodeDebounceMs) {
          st.sigLastByVenueSym[arm][vKey] = ts;
          const ep = { arm, venue, sym, dir: dirOf(arm), sigTs: ts, sigPx: Number(s.price), cycleId: rec.cycleId, decisionId: item.decisionId || le.decisionId || null };
          st.sigEpisodes[arm].push(ep);
          emit('SIGNAL_EPISODE', arm, rec.cycleId, venue, sym, String(ts), ep);
        }
        const curOpen = st.openBySym[arm][sym];
        if (curOpen) {
          if (curOpen.venue !== venue) st.counters.venueSwitchBlocked[arm]++;
          return;
        }
        if (st.pendingFill[arm][sym]) return;
        st.pendingFill[arm][sym] = { venue, sym, dir: dirOf(arm), sigCycleId: rec.cycleId, sigDecisionId: item.decisionId || le.decisionId || null, sigTs: ts, sigPx: Number(s.price), plan };
        emit('SIGNAL_PENDING_FILL', arm, rec.cycleId, venue, sym, String(ts), { sigTs: ts, sigPx: Number(s.price) });
      };

      // Authoritative stored liveEval controls
      if (isCtrlLong) fire('CTRL_LIVE_VANILLA_SL', makeLongPlan());
      if (isCtrlShort) fire('CTRL_LIVE_VANILLA_SS', makeShortPlan());

      // Strict fail-closed finite checks on v2.2 preserved nulls!
      if (!finite(s.spotCvdSlope) || !finite(s.fundingRate)) {
        if (finite(le.longScore) && num(le.longScore) >= 68) st.counters.missingInputsFailClosed.C1_SL_SCORE72_EARLY++;
        continue;
      }
      if (!isBlockedHigh && num(s.spotCvdSlope) >= 10 && trigStruct && num(s.fundingRate) <= 0.00025 && finite(le.longScore) && num(le.longScore) >= 72) {
        fire('C1_SL_SCORE72_EARLY', makeLongPlan());
      }
      if (!isBlockedHigh && aboveVwap && stInfo.trend === 'UPTREND' && num(s.spotCvdSlope) >= 10 && finite(s.perpCvdSlope) && num(s.perpCvdSlope) >= 5 && num(s.fundingRate) <= 0.00025 && finite(s.oiChangePct) && num(s.oiChangePct) >= 1 && finite(le.longScore) && num(le.longScore) >= 68 && s.oiDivergenceBearish !== true && !stInfo.chochBearish) {
        fire('C2_HOLD_PRE_BOS_68', makeLongPlan());
      }
      if (!isShortVetoed && belowVwap && (ev.metrics?.volumeProfile?.inAirPocket || stInfo.bosBearish) && num(s.spotCvdSlope) <= -6 && finite(le.shortScore) && num(le.shortScore) >= 72) {
        fire('S1_SS_SCORE72_EARLY', makeShortPlan());
      }
    }
    return true;
  }

  function bijectivePairEpisodes(chalEps, ctrlEps) {
    const winBefore = cfg.bijectiveMatchWindowMs.beforeCtrlMs;
    const winAfter = cfg.bijectiveMatchWindowMs.afterCtrlMs;
    const cands = [];
    for (let i = 0; i < chalEps.length; i++) {
      for (let j = 0; j < ctrlEps.length; j++) {
        const c = chalEps[i], b = ctrlEps[j];
        if (c.venue !== b.venue || c.sym !== b.sym) continue;
        const dt = c.sigTs - b.sigTs; // negative => challenger earlier
        if (dt >= -winBefore && dt <= winAfter) cands.push({ i, j, dt, absDt: Math.abs(dt) });
      }
    }
    cands.sort((a, b) => a.absDt - b.absDt || a.dt - b.dt || a.i - b.i || a.j - b.j);
    const usedC = new Set(), usedB = new Set(), matched = [];
    for (const cd of cands) {
      if (usedC.has(cd.i) || usedB.has(cd.j)) continue;
      usedC.add(cd.i); usedB.add(cd.j);
      matched.push({ chal: chalEps[cd.i], ctrl: ctrlEps[cd.j], leadSec: +( -cd.dt / 1000 ).toFixed(1), leadMin: +( -cd.dt / 60_000 ).toFixed(2) });
    }
    return {
      both: matched.length,
      ctrlOnly: ctrlEps.length - matched.length,
      chalOnly: chalEps.length - matched.length,
      recallVsCtrl: ctrlEps.length ? r3(matched.length / ctrlEps.length) : null,
      precisionVsCtrl: chalEps.length ? r3(matched.length / chalEps.length) : null,
      medianLeadMin: r2(med(matched.map((m) => m.leadMin))),
      meanLeadMin: r2(mean(matched.map((m) => m.leadMin))),
      matched,
    };
  }

  function summarizeTrades(arm) {
    const all = st.execTrades[arm];
    const closed = all.filter((t) => !t.censored);
    const censored = all.filter((t) => t.censored);
    const missingFollowup = all.filter((t) => t.missingFollowup);
    const openNow = Object.keys(st.openBySym[arm]).length;
    const wins = closed.filter((t) => t.net040R > 0);
    const losses = closed.filter((t) => t.net040R <= 0);
    const gW = wins.reduce((s, t) => s + t.net040R, 0);
    const gL = Math.abs(losses.reduce((s, t) => s + t.net040R, 0));
    const gWPct = closed.filter((t) => t.net040Pct > 0).reduce((s, t) => s + t.net040Pct, 0);
    const gLPct = Math.abs(closed.filter((t) => t.net040Pct <= 0).reduce((s, t) => s + t.net040Pct, 0));
    let eqR = 0, peakR = 0, maxDdR = 0;
    for (const t of [...closed].sort((a, b) => a.exitTs - b.exitTs)) {
      eqR += t.net040R;
      if (eqR > peakR) peakR = eqR;
      if (peakR - eqR > maxDdR) maxDdR = peakR - eqR;
    }
    const fills = all.length + openNow;
    const noFills = st.counters.noFillTimeout[arm] + st.counters.noFillStale[arm];
    return {
      signalEpisodes: st.sigEpisodes[arm].length,
      filledEntries: fills,
      noFillTimeout: st.counters.noFillTimeout[arm],
      noFillStale: st.counters.noFillStale[arm],
      staleSignalSkipped: st.counters.staleSignalSkipped[arm],
      venueSwitchBlocked: st.counters.venueSwitchBlocked[arm],
      fillRate: fills + noFills > 0 ? r3(fills / (fills + noFills)) : null,
      openAtSnapshot: openNow,
      closedClean: closed.length,
      censored: censored.length,
      missingSameVenueFollowup: missingFollowup.length,
      censorRate: all.length > 0 ? r3(censored.length / all.length) : null,
      missingFollowupRate: all.length > 0 ? r3(missingFollowup.length / all.length) : null,
      winRate040: closed.length ? r3(wins.length / closed.length) : null,
      avgNet040Pct: r3(mean(closed.map((t) => t.net040Pct))),
      avgNet012Pct: r3(mean(closed.map((t) => t.net012Pct))),
      avgNet040R: r3(mean(closed.map((t) => t.net040R))),
      pfDollar040: gL > 0 ? r2(gW / gL) : null,
      pfPct040: gLPct > 0 ? r2(gWPct / gLPct) : null,
      medianMfePct: r3(med(closed.map((t) => t.mfePct))),
      medianMaePct: r3(med(closed.map((t) => t.maePct))),
      totalNet040R: r3(eqR),
      maxRealizedDdR: r3(maxDdR),
      maxRealizedDdPctOfBase: r2((maxDdR * risk.riskPerTradeUsd / risk.baseEquityUsd) * 100),
      verdict: closed.length < risk.minClosedTradesForVerdict ? `INSUFFICIENT_SAMPLE (${closed.length}/${risk.minClosedTradesForVerdict})` : 'READY_FOR_REVIEW',
    };
  }

  function buildPriceImprovement(chalArm, ctrlArm) {
    const cList = st.execTrades[chalArm].filter((t) => !t.censored);
    const bList = st.execTrades[ctrlArm].filter((t) => !t.censored);
    const cands = [];
    for (let i = 0; i < cList.length; i++) {
      for (let j = 0; j < bList.length; j++) {
        const c = cList[i], b = bList[j];
        if (c.venue !== b.venue || c.sym !== b.sym) continue;
        const dt = c.entryTs - b.entryTs;
        if (dt >= -cfg.bijectiveMatchWindowMs.beforeCtrlMs && dt <= cfg.bijectiveMatchWindowMs.afterCtrlMs) {
          cands.push({ i, j, absDt: Math.abs(dt), dt });
        }
      }
    }
    cands.sort((a, b) => a.absDt - b.absDt || a.dt - b.dt);
    const uC = new Set(), uB = new Set(), bps = [];
    for (const cd of cands) {
      if (uC.has(cd.i) || uB.has(cd.j)) continue;
      uC.add(cd.i); uB.add(cd.j);
      const c = cList[cd.i], b = bList[cd.j];
      const imp = c.dir > 0
        ? ((b.entryFillPx - c.entryFillPx) / b.entryFillPx) * 10_000
        : ((c.entryFillPx - b.entryFillPx) / b.entryFillPx) * 10_000;
      bps.push(imp);
    }
    return { matchedFilledPairs: bps.length, medianPriceImprovementBps: r2(med(bps)), meanPriceImprovementBps: r2(mean(bps)) };
  }

  function getSummary() {
    const longTimingVsCtrl = {
      C1_SL_SCORE72_EARLY: {
        ...(({ matched, ...rest }) => rest)(bijectivePairEpisodes(st.sigEpisodes.C1_SL_SCORE72_EARLY, st.sigEpisodes.CTRL_LIVE_VANILLA_SL)),
        priceImprovement: buildPriceImprovement('C1_SL_SCORE72_EARLY', 'CTRL_LIVE_VANILLA_SL'),
      },
      C2_HOLD_PRE_BOS_68: {
        ...(({ matched, ...rest }) => rest)(bijectivePairEpisodes(st.sigEpisodes.C2_HOLD_PRE_BOS_68, st.sigEpisodes.CTRL_LIVE_VANILLA_SL)),
        priceImprovement: buildPriceImprovement('C2_HOLD_PRE_BOS_68', 'CTRL_LIVE_VANILLA_SL'),
      },
    };
    const shortTimingVsCtrl = {
      S1_SS_SCORE72_EARLY: {
        ...(({ matched, ...rest }) => rest)(bijectivePairEpisodes(st.sigEpisodes.S1_SS_SCORE72_EARLY, st.sigEpisodes.CTRL_LIVE_VANILLA_SS)),
        priceImprovement: buildPriceImprovement('S1_SS_SCORE72_EARLY', 'CTRL_LIVE_VANILLA_SS'),
      },
    };
    return {
      generatedAt: new Date().toISOString(),
      prospectiveStartUtc: new Date(st.startMs).toISOString(),
      cyclesProcessed: st.cyclesProcessed,
      cyclesBeforeStartSkipped: st.cyclesBeforeStartSkipped,
      lastObservedWallIso: st.lastObservedWallMs ? new Date(st.lastObservedWallMs).toISOString() : null,
      truncatedTailsSeen: st.truncatedTailsSeen,
      badJsonLinesSeen: st.badJsonLinesSeen,
      unmappedVenueTelemetrySeen: st.counters.unmappedVenueTelemetrySeen,
      riskAndCosts: risk,
      longComparison: {
        arms: Object.fromEntries(LONG_ARMS.map((a) => [a, summarizeTrades(a)])),
        pairwiseVsCtrl: longTimingVsCtrl,
      },
      shortsDiagnostic: {
        note: 'DIAGNOSTIC_ONLY_SEPARATE_FROM_LONG_NO_TUNING',
        arms: Object.fromEntries(SHORT_ARMS.map((a) => [a, summarizeTrades(a)])),
        pairwiseVsCtrl: shortTimingVsCtrl,
      },
    };
  }

  return {
    state: st,
    ingestSyncEvent,
    ingestCycle,
    flushNewEvents: () => newEvents.splice(0, newEvents.length),
    getSummary,
  };
}

export async function runObserverOnce({
  tapeDir = DEFAULT_TAPE_DIR,
  stateDir = path.join(__dirname, 'state'),
  preregPath = DEFAULT_PREREG_PATH,
  summaryOut = null,
} = {}) {
  const prereg = JSON.parse(await fs.readFile(preregPath, 'utf8'));
  await fs.mkdir(stateDir, { recursive: true });
  const ckptFp = path.join(stateDir, 'checkpoint.json');
  const eventsFp = path.join(stateDir, 'events.jsonl');
  const sumFp = summaryOut || path.join(stateDir, 'summary.json');

  let loadedState = null;
  if (existsSync(ckptFp)) {
    loadedState = JSON.parse(await fs.readFile(ckptFp, 'utf8'));
  }
  const eng = createObserverEngine({ prereg, state: loadedState });

  if (existsSync(tapeDir)) {
    const names = (await fs.readdir(tapeDir)).sort();
    // 1. Ingest sync/telemetry files first so closed 1m same-venue bars are available
    for (const n of names.filter((f) => f.endsWith('.v2_2_sync.jsonl.gz'))) {
      const { records, truncatedTail, badJsonLines } = await readGzipJsonlSafe(path.join(tapeDir, n));
      if (truncatedTail) eng.state.truncatedTailsSeen++;
      eng.state.badJsonLinesSeen += badJsonLines;
      for (const r of records) eng.ingestSyncEvent(r);
    }
    // 2. Collect snapshot cycles & sort strictly causally by (observedWallMs, cycleId)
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
    await fs.appendFile(eventsFp, events.map((e) => `${JSON.stringify(e)}\n`).join(''));
  }
  const summary = eng.getSummary();
  const ckptTmp = `${ckptFp}.tmp`;
  await fs.writeFile(ckptTmp, JSON.stringify(eng.state));
  await fs.rename(ckptTmp, ckptFp);
  const sumTmp = `${sumFp}.tmp`;
  await fs.writeFile(sumTmp, JSON.stringify(summary, null, 2));
  await fs.rename(sumTmp, sumFp);
  return { appendedEvents: events.length, summary };
}

// CLI entry point
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
  const tapeDir = getArg('--tape-dir', DEFAULT_TAPE_DIR);
  const stateDir = getArg('--state-dir', path.join(__dirname, 'state'));
  const preregPath = getArg('--prereg', DEFAULT_PREREG_PATH);
  const res = await runObserverOnce({ tapeDir, stateDir, preregPath });
  console.log(JSON.stringify({ appendedEvents: res.appendedEvents, summary: res.summary }, null, 2));
}
