/**
 * Live Tape Recorder (PATCHED v2.2 CANDIDATE — ISOLATED LAB COPY ONLY, NOT INSTALLED!)
 *
 * Off-by-default feature flag: `process.env.LIVE_TAPE_VERSION === 'v2_2'`.
 * When unset / 'v1', behavior is 100% identical to original src/engine/liveTape.js!
 *
 * v2.2 guarantees:
 *   - Full 20-level OB, preserved null missingness (no -> 0/1.0/50 coercion), exact (venue, sym).
 *   - Dual timestamps (`evaluatedAtMs`, `observedWallMs`, `lastCandleOpenTs`, `lastCandleClosed`).
 *   - Deterministic `decisionId` linking entries/exits/vetoes to triggering snapshot.
 *   - Transitions INCLUDING transitions TO `CHOP_NO_TRADE` (idle).
 *   - Zero dedupe suppression on actionable/transition/entry/exit/veto cycles (idle <15s deduped).
 *   - Single oversized record cap (`maxRecordBytes` default 512 KiB): trims candles -> else drops w/ gap.
 *   - Bounded queue (drop-idle-first) + persistent `data_quality_gaps.jsonl` on ANY actionable drop,
 *     oversized drop, or disk error -> `getCaptureIntegrity().complete === false` (fail closed!).
 *   - Independent read-only same-venue open-position telemetry helper (bounded rate limit, funding provenance).
 *   - ZERO deletion/rotation of existing tape files.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { analyzeOrderBook } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';

export const DEFAULT_LIVE_TAPE_DIR =
  process.env.LIVE_TAPE_DIR || path.join(os.homedir(), 'token_scanner_cache', 'live_tape');

const DEDUPE_MS = Number(process.env.LIVE_TAPE_DEDUPE_MS || 15_000);
const ACTIONABLE = new Set(['FORCE_EXIT', 'SQUEEZE_TRAP', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT', 'STRONG_LONG', 'NEAR_EXHAUSTION']);
const lastRecordedBySource = new Map();
const prevStateByVenueSym = new Map();
const numOrNull = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

function dayKey(tsMs) { return new Date(tsMs).toISOString().slice(0, 10); }
function compactCandle(c) { return [c.time, c.open, c.high, c.low, c.close, c.volume]; }
function compactOrderBook(book, price, maxLvls = 10) {
  if (!book?.bids?.length && !book?.asks?.length) return { bids: [], asks: [], summary: analyzeOrderBook([], [], price) };
  const bids = (book.bids || []).slice(0, maxLvls).map(([p, q]) => [Number(p), Number(q)]);
  const asks = (book.asks || []).slice(0, maxLvls).map(([p, q]) => [Number(p), Number(q)]);
  return { bids, asks, summary: analyzeOrderBook(bids, asks, price) };
}

export function makeDecisionId(cycleId, venue, symbol) {
  return crypto.createHash('sha1').update(`${cycleId}|${venue}|${symbol}`).digest('hex').slice(0, 16);
}

/**
 * Independent read-only same-venue open-position telemetry fetcher (bounded rate limit, zero ledger mutation!).
 * Never substitutes Binance as if same-venue MEXC/GATE — explicit `telemetryVenue` & `fundingProvenance`!
 */
export async function fetchSameVenueOpenTelemetryReadOnly(openTrades = [], {
  maxPerCycle = 8,
  timeoutMs = 3500,
  fetchImpl = fetch,
  nowMs = Date.now(),
} = {}) {
  const out = [];
  const slice = openTrades.slice(0, maxPerCycle);
  for (const t of slice) {
    const venue = (t.exchange || 'UNKNOWN').toUpperCase();
    const sym = t.symbol;
    const contract = sym.endsWith('USDT') ? `${sym.slice(0, -4)}_USDT` : sym;
    const rec = { tradeId: t.id, symbol: sym, tradeVenue: venue, telemetryVenue: venue, observedWallMs: nowMs, lastBar1mOpenTs: null, lastBar1mCloseTs: null, lastBar1mClosePx: null, fundingRate: null, fundingProvenance: 'UNAVAILABLE', status: 'SKIPPED' };
    try {
      if (venue === 'BINANCE') {
        const [kR, pR] = await Promise.all([
          fetchImpl(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=1m&limit=3`, { signal: AbortSignal.timeout(timeoutMs) }),
          fetchImpl(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${sym}`, { signal: AbortSignal.timeout(timeoutMs) }),
        ]);
        if (kR?.ok) {
          const k = await kR.json();
          const closed = Array.isArray(k) ? k.filter((b) => +b[0] + 60_000 <= nowMs).at(-1) : null;
          if (closed) { rec.lastBar1mOpenTs = +closed[0]; rec.lastBar1mCloseTs = +closed[0] + 60_000; rec.lastBar1mClosePx = +closed[4]; rec.status = 'OK_SAME_VENUE'; }
        }
        if (pR?.ok) {
          const pm = await pR.json();
          if (Number.isFinite(+pm?.lastFundingRate)) { rec.fundingRate = +pm.lastFundingRate; rec.fundingProvenance = 'BINANCE_PREMIUM_INDEX_LIVE'; }
        }
      } else if (venue === 'MEXC') {
        const endSec = Math.floor(nowMs / 1000), startSec = endSec - 300;
        const kR = await fetchImpl(`https://contract.mexc.com/api/v1/contract/kline/${contract}?interval=Min1&start=${startSec}&end=${endSec}`, { signal: AbortSignal.timeout(timeoutMs) });
        if (kR?.ok) {
          const d = (await kR.json())?.data;
          if (d?.time?.length) {
            const idx = d.time.length - 1;
            const ot = +d.time[idx] * 1000;
            if (ot + 60_000 <= nowMs) { rec.lastBar1mOpenTs = ot; rec.lastBar1mCloseTs = ot + 60_000; rec.lastBar1mClosePx = +d.close[idx]; rec.status = 'OK_SAME_VENUE'; }
          }
        }
        rec.fundingProvenance = 'MEXC_NOT_FETCHED_IN_LIGHT_POLL';
      } else {
        rec.status = `${venue}_READ_ONLY_NOT_WIRED`;
      }
    } catch (e) { rec.status = `ERR_${e?.code || 'FETCH'}`; }
    out.push(rec);
  }
  return out;
}

export function buildV22Record({
  source, snapshots = [], evaluated = [], stateMap = prevStateByVenueSym,
  entryExitEvents = [], openPosTelemetry = [], evaluatedAtMs = Date.now(), observedWallMs = Date.now(), maxObLevels = 20,
}) {
  const cycleId = `${source}:${observedWallMs}`;
  const evalBySym = new Map(evaluated.map((e) => [e.symbol, e]));
  let hasActionableOrTransition = entryExitEvents.length > 0;
  const transitions = [];
  const entries = snapshots.map((s) => {
    const ev = evalBySym.get(s.symbol);
    const venue = (s.exchange || 'UNKNOWN').toUpperCase();
    const vKey = `${venue}::${s.symbol}`;
    const stateCode = ev?.state?.code ?? null;
    const prevState = stateMap.has(vKey) ? stateMap.get(vKey) : null;
    if (prevState !== null && stateCode !== prevState) {
      transitions.push({ venue, symbol: s.symbol, from: prevState, to: stateCode }); // includes -> CHOP_NO_TRADE!
      hasActionableOrTransition = true;
    }
    stateMap.set(vKey, stateCode);
    if (ACTIONABLE.has(stateCode) || (ev?.vetoes?.length || 0) > 0) hasActionableOrTransition = true;
    const rawB = Array.isArray(s.orderBook?.bids) ? s.orderBook.bids : [];
    const rawA = Array.isArray(s.orderBook?.asks) ? s.orderBook.asks : [];
    const ob = compactOrderBook({ bids: rawB, asks: rawA }, s.price, maxObLevels);
    const lastBar = Array.isArray(s.candles) && s.candles.length ? s.candles.at(-1) : null;
    const decisionId = makeDecisionId(cycleId, venue, s.symbol);
    return {
      decisionId,
      snapshot: {
        symbol: s.symbol, exchange: venue, price: numOrNull(s.price), change24hPct: numOrNull(s.change24hPct),
        quoteVolume24h: numOrNull(s.quoteVolume24h), fundingRate: numOrNull(s.fundingRate),
        fundingVelocity: numOrNull(s.fundingVelocity), nextFundingTimeMs: numOrNull(s.nextFundingTimeMs),
        oiUsd: numOrNull(s.oiUsd), oiChangePct: numOrNull(s.oiChangePct),
        oiDivergenceBearish: s.oiDivergenceBearish == null ? null : Boolean(s.oiDivergenceBearish),
        perpSpotBasisPct: numOrNull(s.perpSpotBasisPct),
        topTraderLongShortRatio: numOrNull(s.topTraderLongShortRatio),
        retailLongRatioPct: numOrNull(s.retailLongRatioPct),
        spotCvdSlope: numOrNull(s.spotCvdSlope), perpCvdSlope: numOrNull(s.perpCvdSlope),
        spoofFlipDetected: s.spoofFlipDetected == null ? null : Boolean(s.spoofFlipDetected),
        liqFlushDetected: s.liqFlushDetected == null ? null : Boolean(s.liqFlushDetected),
        hasOnChainData: s.hasOnChainData == null ? null : Boolean(s.hasOnChainData),
        cexNetInflowScore: numOrNull(s.cexNetInflowScore),
        mmWalletDepositAlert: s.mmWalletDepositAlert == null ? null : Boolean(s.mmWalletDepositAlert),
        btcRelativeStrengthPct: numOrNull(s.btcRelativeStrengthPct),
        sectorLaggardAlert: s.sectorLaggardAlert == null ? null : Boolean(s.sectorLaggardAlert),
        pumpAgeLegs: numOrNull(s.pumpAgeLegs),
        orderBook: { bids: ob.bids, asks: ob.asks },
        candles: (s.candles || []).slice(-60).map(compactCandle),
      },
      provenance: {
        evaluatedAtMs, observedWallMs,
        lastCandleOpenTs: lastBar?.time ?? null,
        lastCandleClosed: lastBar?.time != null ? observedWallMs >= lastBar.time + 900_000 : null,
        obLevelsStored: Math.max(ob.bids.length, ob.asks.length),
        hasOrderBook: ob.bids.length > 0 && ob.asks.length > 0,
        hasOiData: numOrNull(s.oiUsd) !== null && Number(s.oiUsd) > 0,
        hasSpotData: s.hasSpotData == null ? null : Boolean(s.hasSpotData),
        dataSources: s.dataSources || null,
      },
      obSummary: ob.bids.length && ob.asks.length ? ob.summary : null,
      liveEval: ev ? {
        decisionId, stateCode,
        convictionScore: numOrNull(ev.convictionScore), longScore: numOrNull(ev.longScore), shortScore: numOrNull(ev.shortScore),
        vetoes: (ev.vetoes || []).map((v) => v.code), quadrant: ev.quadrant?.code ?? null,
        vwapZ: numOrNull(ev.metrics?.zScore),
        tradePlan: ev.tradePlan ? { direction: ev.tradePlan.direction, stopLoss: numOrNull(ev.tradePlan.stopLoss), tp1: numOrNull(ev.tradePlan.tp1), tp2: numOrNull(ev.tradePlan.tp2) } : null,
      } : null,
    };
  });
  return { v: '2.2', cycleId, evaluatedAtMs, observedWallMs, iso: new Date(observedWallMs).toISOString(), source, count: entries.length, hasActionableOrTransition, transitions, entryExitEvents, openPosTelemetry, entries };
}

/**
 * Bounded queue + oversized record cap + persistent data-quality gap log!
 * Never throws into live scanner; flips `captureIntegrity.complete = false` on any gap/error.
 */
export function createV22TapeWriter({
  dir = DEFAULT_LIVE_TAPE_DIR, idleDedupeMs = DEDUPE_MS,
  maxQueueItems = 64, maxQueueBytes = 4 * 1024 * 1024, maxRecordBytes = 512 * 1024,
  appendFn = (fp, buf) => fs.appendFile(fp, buf),
  mkdirFn = (d) => fs.mkdir(d, { recursive: true }),
} = {}) {
  const queue = [];
  let queueBytes = 0, flushing = false;
  const lastIdleAt = new Map();
  const stateMap = new Map();
  const gapLog = [];
  const stats = { enqueued: 0, written: 0, idleDeduped: 0, trimmedOversized: 0, droppedOversized: 0, droppedIdleBp: 0, droppedActionableBp: 0, diskErrors: 0, lastError: null };

  const recordGap = (kind, cycleId, reason, count = 1) => {
    const gap = { kind, ts: Date.now(), cycleId, reason, count };
    gapLog.push(gap);
    if (gapLog.length > 500) gapLog.shift();
    // Best-effort persistent write to data_quality_gaps.jsonl (never throws!)
    Promise.resolve(mkdirFn(dir)).then(() => appendFn(path.join(dir, 'data_quality_gaps.jsonl'), `${JSON.stringify(gap)}\n`)).catch(() => {});
  };

  const evict = (incomingBytes, important, cycleId) => {
    while ((queue.length >= maxQueueItems || queueBytes + incomingBytes > maxQueueBytes) && queue.length > 0) {
      const iIdx = queue.findIndex((q) => !q.important);
      if (iIdx >= 0) { const [rm] = queue.splice(iIdx, 1); queueBytes -= rm.buf.length; stats.droppedIdleBp++; }
      else if (!important) { stats.droppedIdleBp++; return false; }
      else { const rm = queue.shift(); queueBytes -= rm.buf.length; stats.droppedActionableBp++; recordGap('ACTIONABLE_DROPPED_BACKPRESSURE', rm.cycleId, 'QUEUE_FULL'); }
    }
    if (incomingBytes > maxQueueBytes) { if (important) recordGap('ACTIONABLE_DROPPED_BACKPRESSURE', cycleId, 'EXCEEDS_QUEUE_BYTES'); return false; }
    return true;
  };

  const flush = async () => {
    if (flushing) return;
    flushing = true;
    try {
      while (queue.length > 0) {
        const item = queue.shift();
        queueBytes -= item.buf.length;
        try { await mkdirFn(dir); await appendFn(item.fp, item.buf); stats.written++; }
        catch (err) { stats.diskErrors++; stats.lastError = err?.code || err?.message || 'DISK_ERR'; recordGap('DISK_WRITE_ERROR', item.cycleId, stats.lastError); }
      }
    } finally { flushing = false; }
  };

  return {
    enqueue(args) {
      const rec = buildV22Record({ ...args, stateMap });
      const last = lastIdleAt.has(rec.source) ? lastIdleAt.get(rec.source) : -Infinity;
      if (!rec.hasActionableOrTransition && rec.observedWallMs - last < idleDedupeMs) { stats.idleDeduped++; return { enqueued: false, reason: 'IDLE_DEDUPED', cycleId: rec.cycleId }; }
      let line = `${JSON.stringify(rec)}\n`;
      if (Buffer.byteLength(line) > maxRecordBytes) {
        // First try trimming candles to 10 bars (preserving full 20-lvl OB & liveEval & decisionId!)
        for (const e of rec.entries) e.snapshot.candles = e.snapshot.candles.slice(-10);
        line = `${JSON.stringify(rec)}\n`;
        if (Buffer.byteLength(line) <= maxRecordBytes) { stats.trimmedOversized++; recordGap('RECORD_TRIMMED_CANDLES', rec.cycleId, 'GT_MAX_RECORD_BYTES'); }
        else { stats.droppedOversized++; recordGap('OVERSIZED_RECORD_DROPPED', rec.cycleId, `BYTES_${Buffer.byteLength(line)}`); return { enqueued: false, reason: 'OVERSIZED_RECORD_DROPPED', cycleId: rec.cycleId }; }
      }
      const gz = zlib.gzipSync(line);
      const fp = path.join(dir, `${rec.iso.slice(0, 10)}.v2_2.jsonl.gz`);
      if (!evict(gz.length, rec.hasActionableOrTransition, rec.cycleId)) return { enqueued: false, reason: 'BACKPRESSURE_DROP', cycleId: rec.cycleId };
      queue.push({ fp, buf: gz, important: rec.hasActionableOrTransition, cycleId: rec.cycleId });
      queueBytes += gz.length; stats.enqueued++;
      if (!rec.hasActionableOrTransition) lastIdleAt.set(rec.source, rec.observedWallMs);
      void flush();
      return { enqueued: true, cycleId: rec.cycleId, rawBytes: Buffer.byteLength(line), gzBytes: gz.length, important: rec.hasActionableOrTransition, decisionIds: rec.entries.map((e) => e.decisionId) };
    },
    async drain() { while (flushing || queue.length > 0) await new Promise((r) => setTimeout(r, 10)); },
    getCaptureIntegrity() {
      const complete = stats.droppedActionableBp === 0 && stats.droppedOversized === 0 && stats.diskErrors === 0;
      return { complete, failClosedReason: complete ? null : 'DATA_QUALITY_GAPS_PRESENT', gapCount: gapLog.length, stats: { ...stats } };
    },
    getGaps() { return [...gapLog]; },
  };
}

const defaultV22Writer = createV22TapeWriter();

/**
 * Drop-in entry point (feature-flagged OFF by default: LIVE_TAPE_VERSION='v2_2' enables v2.2!).
 */
export async function recordLiveTapeCycle(args = {}) {
  if (process.env.LIVE_TAPE_ENABLED === '0') return { recorded: false, reason: 'DISABLED' };
  if (!args.snapshots?.length || args.source === 'sim') return { recorded: false, reason: 'SKIP_NON_LIVE' };
  if (process.env.LIVE_TAPE_VERSION === 'v2_2') {
    const r = defaultV22Writer.enqueue(args);
    return { recorded: r.enqueued, version: 'v2_2', ...r };
  }
  // Exact original v1 path when LIVE_TAPE_VERSION !== 'v2_2' (zero change to default behavior!)
  const { source, snapshots = [], evaluated = [], dir = DEFAULT_LIVE_TAPE_DIR, nowMs = Date.now(), bypassDedupe = false } = args;
  const lastAt = lastRecordedBySource.get(source) || 0;
  if (!bypassDedupe && nowMs - lastAt < DEDUPE_MS) return { recorded: false, reason: 'DEDUPED' };
  const evalBySym = new Map(evaluated.map((e) => [e.symbol, e]));
  const entries = snapshots.map((s) => {
    const ev = evalBySym.get(s.symbol);
    const ob = compactOrderBook(s.orderBook, s.price, 10);
    return { snapshot: { ...s, orderBook: { bids: ob.bids, asks: ob.asks }, candles: (s.candles || []).slice(-60).map(compactCandle) }, obSummary: ob.summary, liveEval: ev ? { stateCode: ev.state?.code || null, convictionScore: ev.convictionScore ?? null, longScore: ev.longScore ?? null, shortScore: ev.shortScore ?? null, vetoes: (ev.vetoes || []).map((v) => v.code) } : null };
  });
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${dayKey(nowMs)}.jsonl.gz`);
  await fs.appendFile(file, zlib.gzipSync(`${JSON.stringify({ v: 1, ts: nowMs, iso: new Date(nowMs).toISOString(), source, count: entries.length, entries })}\n`));
  lastRecordedBySource.set(source, nowMs);
  return { recorded: true, version: 'v1', file, count: entries.length };
}
