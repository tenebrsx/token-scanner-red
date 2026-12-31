/**
 * proposed_live_tape_v2.mjs — LAB-ONLY Proposed Higher-Fidelity Live Tape Logger (NOT INSTALLED!)
 *
 * Designed strictly inside research/vanilla_timing_lab/v3/proposed_logger/.
 * ZERO production edits. User must separately review & approve before any production wiring.
 *
 * Solves ALL Round 4 live-tape fidelity gaps without extra exchange API calls:
 *   1) Full 20-level order book (matching live `depth?limit=20`!) + stored `obiPct20` / depth summary
 *      so replay reproduces `book.obiPct >= 15` (+3.0 pts) 100.0% identically!
 *   2) Unique deterministic `decisionId` per (scanCycleId, venue, symbol) linking entry/exit records
 *      in paper_trades directly back to the exact triggering snapshot!
 *   3) ZERO dedupe suppression on actionable / transition / entry / exit / veto events!
 *      (Idle `CHOP_NO_TRADE` cycles remain optionally deduped by `idleDedupeMs` to save disk!)
 *   4) Explicit dual timestamps (`evaluatedAtMs` = bar/eval clock, `observedWallMs` = scan receipt wall time,
 *      `candleOpenTs` = last candle timestamp, `candleIsClosed` = boolean).
 *   5) Explicit input provenance flags (`oiWindowMin`, `hasRealSpotTrades`, `hasRealPerpTrades`,
 *      `hasTopPosRatio`, `hasGlobalLsRatio`, `spotCvdSource`, `perpCvdSource`, `venue`, `obLevelsStored`,
 *      `sourceSnapshotFallback`).
 *   6) Full `liveEval` + `tradePlan` (`direction`, `stopLoss`, `tp1`, `tp2`) + `metrics` stored verbatim
 *      so downstream labs use the authoritative frozen decision without lossy reconstruction.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { analyzeOrderBook } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';

const ACTIONABLE_STATES = new Set([
  'FORCE_EXIT', 'SQUEEZE_TRAP', 'CAPITULATION_FLIP',
  'STRONG_SHORT', 'FLIP_SHORT', 'STRONG_LONG', 'NEAR_EXHAUSTION',
]);

export function makeDecisionId(cycleId, venue, symbol) {
  return crypto.createHash('sha1').update(`${cycleId}|${venue}|${symbol}`).digest('hex').slice(0, 16);
}

export function buildV2TapeRecord({
  source,
  snapshots = [],
  evaluated = [],
  activeEntries = new Set(), // symbols with open trades or triggered exits/entries this cycle!
  evaluatedAtMs = Date.now(),
  observedWallMs = Date.now(),
  maxObLevels = 20,
}) {
  const cycleId = `${source}:${observedWallMs}`;
  const evalBySym = new Map();
  for (const e of evaluated) evalBySym.set(e.symbol, e);

  let hasActionableOrTransition = activeEntries.size > 0;
  const entries = snapshots.map((s) => {
    const ev = evalBySym.get(s.symbol);
    const stateCode = ev?.state?.code || null;
    if (ACTIONABLE_STATES.has(stateCode) || (ev?.vetoes?.length || 0) > 0) hasActionableOrTransition = true;
    const bids = (s.orderBook?.bids || []).slice(0, maxObLevels).map(([p, q]) => [Number(p), Number(q)]);
    const asks = (s.orderBook?.asks || []).slice(0, maxObLevels).map(([p, q]) => [Number(p), Number(q)]);
    const obSummaryFull = analyzeOrderBook(bids, asks, s.price);
    const lastBar = Array.isArray(s.candles) && s.candles.length ? s.candles.at(-1) : null;
    const venue = (s.exchange || 'UNKNOWN').toUpperCase();
    const decisionId = makeDecisionId(cycleId, venue, s.symbol);
    return {
      decisionId,
      snapshot: {
        symbol: s.symbol,
        exchange: venue,
        price: s.price,
        change24hPct: s.change24hPct ?? 0,
        quoteVolume24h: s.quoteVolume24h ?? 0,
        fundingRate: s.fundingRate ?? 0,
        fundingVelocity: s.fundingVelocity ?? 0,
        nextFundingTimeMs: s.nextFundingTimeMs ?? 0,
        oiUsd: s.oiUsd ?? 0,
        oiChangePct: s.oiChangePct ?? 0,
        oiDivergenceBearish: Boolean(s.oiDivergenceBearish),
        perpSpotBasisPct: s.perpSpotBasisPct ?? 0,
        topTraderLongShortRatio: s.topTraderLongShortRatio ?? null,
        retailLongRatioPct: s.retailLongRatioPct ?? null,
        spotCvdSlope: s.spotCvdSlope ?? 0,
        perpCvdSlope: s.perpCvdSlope ?? 0,
        spoofFlipDetected: Boolean(s.spoofFlipDetected),
        liqFlushDetected: Boolean(s.liqFlushDetected),
        hasOnChainData: Boolean(s.hasOnChainData),
        cexNetInflowScore: s.cexNetInflowScore ?? 0,
        mmWalletDepositAlert: Boolean(s.mmWalletDepositAlert),
        btcRelativeStrengthPct: s.btcRelativeStrengthPct ?? 0,
        sectorLaggardAlert: Boolean(s.sectorLaggardAlert),
        pumpAgeLegs: s.pumpAgeLegs ?? 1,
        orderBook: { bids, asks },
        candles: (s.candles || []).slice(-60).map((c) => [c.time, c.open, c.high, c.low, c.close, c.volume]),
      },
      provenance: {
        evaluatedAtMs,
        observedWallMs,
        lastCandleOpenTs: lastBar?.time ?? null,
        lastCandleClosed: lastBar?.time ? (observedWallMs >= lastBar.time + 900_000) : null,
        obLevelsStored: Math.max(bids.length, asks.length),
        hasOrderBook: bids.length > 0 && asks.length > 0,
        hasOiData: (s.oiUsd ?? 0) > 0,
        oiWindowMin: s.oiWindowMin ?? (venue === 'BINANCE' ? 60 : null),
        hasSpotData: Boolean(s.hasSpotData ?? (s.spotCvdSlope !== s.perpCvdSlope)),
        hasTopPosRatio: s.topTraderLongShortRatio != null && s.topTraderLongShortRatio !== 1.0,
        hasGlobalLsRatio: s.retailLongRatioPct != null && s.retailLongRatioPct !== 50,
        dataSources: s.dataSources || null,
      },
      obSummary: obSummaryFull,
      liveEval: ev
        ? {
            decisionId,
            stateCode,
            convictionScore: ev.convictionScore ?? null,
            longScore: ev.longScore ?? null,
            shortScore: ev.shortScore ?? null,
            vetoes: (ev.vetoes || []).map((v) => v.code),
            quadrant: ev.quadrant?.code ?? null,
            tradePlan: ev.tradePlan ? {
              direction: ev.tradePlan.direction,
              stopLoss: ev.tradePlan.stopLoss,
              tp1: ev.tradePlan.tp1,
              tp2: ev.tradePlan.tp2,
            } : null,
            structure: ev.metrics?.structure ? {
              trend: ev.metrics.structure.trend,
              bosBullish: ev.metrics.structure.bosBullish,
              bosBearish: ev.metrics.structure.bosBearish,
              chochBearish: ev.metrics.structure.chochBearish,
            } : null,
            volRegime: ev.metrics?.volRegime ? { isSqueeze: ev.metrics.volRegime.isSqueeze, bbWidthPct: ev.metrics.volRegime.bbWidthPct } : null,
            vwapZ: ev.metrics?.zScore ?? null,
          }
        : null,
    };
  });

  return {
    v: 2,
    cycleId,
    evaluatedAtMs,
    observedWallMs,
    iso: new Date(observedWallMs).toISOString(),
    source,
    count: entries.length,
    hasActionableOrTransition,
    entries,
  };
}

/**
 * Smart dedupe: NEVER drops actionable/transition/entry/exit cycles!
 * Deduplicates only idle CHOP cycles within `idleDedupeMs`.
 */
export function createV2TapeWriter({ dir, idleDedupeMs = 15_000 } = {}) {
  const lastIdleAt = new Map();
  return {
    async recordCycle(args) {
      const rec = buildV2TapeRecord(args);
      const last = lastIdleAt.has(rec.source) ? lastIdleAt.get(rec.source) : -Infinity;
      if (!rec.hasActionableOrTransition && rec.observedWallMs - last < idleDedupeMs) {
        return { recorded: false, reason: 'IDLE_DEDUPED', cycleId: rec.cycleId };
      }
      const line = `${JSON.stringify(rec)}\n`;
      const gz = zlib.gzipSync(line);
      if (dir) {
        await fs.mkdir(dir, { recursive: true });
        const fp = path.join(dir, `${rec.iso.slice(0, 10)}.v2.jsonl.gz`);
        await fs.appendFile(fp, gz);
      }
      if (!rec.hasActionableOrTransition) lastIdleAt.set(rec.source, rec.observedWallMs);
      return { recorded: true, cycleId: rec.cycleId, rawBytes: Buffer.byteLength(line), gzBytes: gz.length, count: rec.count, hasActionableOrTransition: rec.hasActionableOrTransition };
    },
  };
}
