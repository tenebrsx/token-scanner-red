/**
 * proposed_live_tape_v2_1.mjs — Round 4B Hardened Review-Ready Logger (LAB ONLY — NOT INSTALLED!)
 *
 * Preserves exact raw values & missingness (NEVER coerces null -> 0/1.0/50!),
 * records transitions INCLUDING transitions TO CHOP_NO_TRADE (idle),
 * links every entry/exit/veto back to triggering snapshot via deterministic `decisionId`,
 * uses bounded in-memory write queue (drop-idle-first backpressure), and handles disk errors safely.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { analyzeOrderBook } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';

const ACTIONABLE = new Set(['FORCE_EXIT', 'SQUEEZE_TRAP', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT', 'STRONG_LONG', 'NEAR_EXHAUSTION']);
const numOrNull = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

export function makeDecisionId(cycleId, venue, symbol) {
  return crypto.createHash('sha1').update(`${cycleId}|${venue}|${symbol}`).digest('hex').slice(0, 16);
}

export function buildV21Record({
  source,
  snapshots = [],
  evaluated = [],
  prevStateByVenueSym = new Map(),
  entryExitEvents = [], // [{ kind: 'ENTRY'|'EXIT'|'VETO', decisionId, symbol, exchange, tradeId, reason, price, ts }]
  openPosTelemetry = [], // read-only snapshots from existing open-position poller w/ exact 1m close/event ts!
  evaluatedAtMs = Date.now(),
  observedWallMs = Date.now(),
  maxObLevels = 20,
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
    const prevState = prevStateByVenueSym.has(vKey) ? prevStateByVenueSym.get(vKey) : null;
    if (prevState !== null && stateCode !== prevState) {
      transitions.push({ venue, symbol: s.symbol, from: prevState, to: stateCode }); // INCLUDES -> CHOP_NO_TRADE!
      hasActionableOrTransition = true;
    }
    prevStateByVenueSym.set(vKey, stateCode);
    if (ACTIONABLE.has(stateCode) || (ev?.vetoes?.length || 0) > 0) hasActionableOrTransition = true;

    const rawBids = Array.isArray(s.orderBook?.bids) ? s.orderBook.bids : null;
    const rawAsks = Array.isArray(s.orderBook?.asks) ? s.orderBook.asks : null;
    const bids = rawBids ? rawBids.slice(0, maxObLevels).map(([p, q]) => [Number(p), Number(q)]) : [];
    const asks = rawAsks ? rawAsks.slice(0, maxObLevels).map(([p, q]) => [Number(p), Number(q)]) : [];
    const lastBar = Array.isArray(s.candles) && s.candles.length ? s.candles.at(-1) : null;
    const decisionId = makeDecisionId(cycleId, venue, s.symbol);

    return {
      decisionId,
      snapshot: {
        symbol: s.symbol,
        exchange: venue,
        price: numOrNull(s.price),
        change24hPct: numOrNull(s.change24hPct),
        quoteVolume24h: numOrNull(s.quoteVolume24h),
        fundingRate: numOrNull(s.fundingRate),
        fundingVelocity: numOrNull(s.fundingVelocity),
        nextFundingTimeMs: numOrNull(s.nextFundingTimeMs),
        oiUsd: numOrNull(s.oiUsd),
        oiChangePct: numOrNull(s.oiChangePct),
        oiDivergenceBearish: s.oiDivergenceBearish == null ? null : Boolean(s.oiDivergenceBearish),
        perpSpotBasisPct: numOrNull(s.perpSpotBasisPct),
        topTraderLongShortRatio: numOrNull(s.topTraderLongShortRatio), // preserves null (NO -> 1.0!)
        retailLongRatioPct: numOrNull(s.retailLongRatioPct),           // preserves null (NO -> 50!)
        spotCvdSlope: numOrNull(s.spotCvdSlope),
        perpCvdSlope: numOrNull(s.perpCvdSlope),
        spoofFlipDetected: s.spoofFlipDetected == null ? null : Boolean(s.spoofFlipDetected),
        liqFlushDetected: s.liqFlushDetected == null ? null : Boolean(s.liqFlushDetected),
        hasOnChainData: s.hasOnChainData == null ? null : Boolean(s.hasOnChainData),
        cexNetInflowScore: numOrNull(s.cexNetInflowScore),
        mmWalletDepositAlert: s.mmWalletDepositAlert == null ? null : Boolean(s.mmWalletDepositAlert),
        btcRelativeStrengthPct: numOrNull(s.btcRelativeStrengthPct),
        sectorLaggardAlert: s.sectorLaggardAlert == null ? null : Boolean(s.sectorLaggardAlert),
        pumpAgeLegs: numOrNull(s.pumpAgeLegs),
        orderBook: { bids, asks },
        candles: (s.candles || []).slice(-60).map((c) => [c.time, c.open, c.high, c.low, c.close, c.volume]),
      },
      provenance: {
        evaluatedAtMs,
        observedWallMs,
        lastCandleOpenTs: lastBar?.time ?? null,
        lastCandleClosed: lastBar?.time != null ? observedWallMs >= lastBar.time + 900_000 : null,
        obLevelsStored: Math.max(bids.length, asks.length),
        hasOrderBook: bids.length > 0 && asks.length > 0,
        hasOiData: numOrNull(s.oiUsd) !== null && Number(s.oiUsd) > 0,
        hasSpotData: s.hasSpotData == null ? null : Boolean(s.hasSpotData),
        hasWhaleRatio: s.hasWhaleRatio == null ? (numOrNull(s.topTraderLongShortRatio) !== null && Number(s.topTraderLongShortRatio) !== 1.0) : Boolean(s.hasWhaleRatio),
        dataSources: s.dataSources || null,
      },
      obSummary: bids.length && asks.length ? analyzeOrderBook(bids, asks, s.price) : null,
      liveEval: ev ? {
        decisionId, stateCode,
        convictionScore: numOrNull(ev.convictionScore),
        longScore: numOrNull(ev.longScore),
        shortScore: numOrNull(ev.shortScore),
        vetoes: (ev.vetoes || []).map((v) => v.code),
        quadrant: ev.quadrant?.code ?? null,
        vwapZ: numOrNull(ev.metrics?.zScore),
        tradePlan: ev.tradePlan ? {
          direction: ev.tradePlan.direction,
          stopLoss: numOrNull(ev.tradePlan.stopLoss),
          tp1: numOrNull(ev.tradePlan.tp1),
          tp2: numOrNull(ev.tradePlan.tp2),
        } : null,
      } : null,
    };
  });

  return {
    v: '2.1', cycleId, evaluatedAtMs, observedWallMs, iso: new Date(observedWallMs).toISOString(),
    source, count: entries.length, hasActionableOrTransition, transitions, entryExitEvents, openPosTelemetry, entries,
  };
}

/**
 * Bounded async writer with drop-idle-first backpressure & disk-failure containment.
 * NEVER throws into scanner loop, NEVER stalls on disk errors!
 */
export function createBoundedV21Writer({
  dir,
  idleDedupeMs = 15_000,
  maxQueueItems = 64,
  maxQueueBytes = 4 * 1024 * 1024,
  appendFn = (fp, buf) => fs.appendFile(fp, buf),
  mkdirFn = (d) => fs.mkdir(d, { recursive: true }),
} = {}) {
  const queue = [];
  let queueBytes = 0;
  let flushing = false;
  const lastIdleAt = new Map();
  const stats = { enqueued: 0, written: 0, idleDeduped: 0, droppedIdleBackpressure: 0, droppedActionableBackpressure: 0, diskErrors: 0, lastError: null };

  const evictForSpace = (incomingBytes, incomingImportant) => {
    while ((queue.length >= maxQueueItems || queueBytes + incomingBytes > maxQueueBytes) && queue.length > 0) {
      const idleIdx = queue.findIndex((q) => !q.important);
      if (idleIdx >= 0) {
        const [rm] = queue.splice(idleIdx, 1);
        queueBytes -= rm.buf.length;
        stats.droppedIdleBackpressure++;
      } else if (!incomingImportant) {
        stats.droppedIdleBackpressure++;
        return false;
      } else {
        const rm = queue.shift();
        queueBytes -= rm.buf.length;
        stats.droppedActionableBackpressure++;
      }
    }
    return true;
  };

  const flush = async () => {
    if (flushing) return;
    flushing = true;
    try {
      while (queue.length > 0) {
        const item = queue.shift();
        queueBytes -= item.buf.length;
        try {
          await mkdirFn(dir);
          await appendFn(item.fp, item.buf);
          stats.written++;
        } catch (err) {
          stats.diskErrors++;
          stats.lastError = err?.code || err?.message || 'DISK_ERR';
        }
      }
    } finally {
      flushing = false;
    }
  };

  return {
    enqueue(args) {
      const rec = buildV21Record(args);
      const last = lastIdleAt.has(rec.source) ? lastIdleAt.get(rec.source) : -Infinity;
      if (!rec.hasActionableOrTransition && rec.observedWallMs - last < idleDedupeMs) {
        stats.idleDeduped++;
        return { enqueued: false, reason: 'IDLE_DEDUPED', cycleId: rec.cycleId };
      }
      const rawLine = `${JSON.stringify(rec)}\n`;
      const gz = zlib.gzipSync(rawLine);
      const fp = path.join(dir, `${rec.iso.slice(0, 10)}.v2_1.jsonl.gz`);
      if (!evictForSpace(gz.length, rec.hasActionableOrTransition)) {
        return { enqueued: false, reason: 'BACKPRESSURE_DROP_IDLE', cycleId: rec.cycleId };
      }
      queue.push({ fp, buf: gz, important: rec.hasActionableOrTransition });
      queueBytes += gz.length;
      stats.enqueued++;
      if (!rec.hasActionableOrTransition) lastIdleAt.set(rec.source, rec.observedWallMs);
      void flush();
      return { enqueued: true, cycleId: rec.cycleId, rawBytes: Buffer.byteLength(rawLine), gzBytes: gz.length, important: rec.hasActionableOrTransition };
    },
    async drain() { while (flushing || queue.length > 0) await new Promise((r) => setTimeout(r, 10)); },
    getStats() { return { ...stats, queueItems: queue.length, queueBytes }; },
  };
}
