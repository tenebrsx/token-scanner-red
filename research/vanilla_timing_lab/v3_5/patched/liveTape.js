/**
 * Live Tape Recorder — Zero-Proxy Historical Capture
 *
 * Persists every real live Top-18 scan cycle to daily multi-member gzipped JSONL files:
 *   ~/token_scanner_cache/live_tape/YYYY-MM-DD.jsonl.gz  (override with LIVE_TAPE_DIR)
 *
 * Multi-member gzip (`zlib.gzipSync` per appended line) is RFC-1952 valid, crash-safe,
 * requires zero extra API calls, and lets `replayLiveTape.js` verify 100% live==replay parity.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { analyzeOrderBook } from './microstructure.js';
import { isProviderCoolingDown } from '../exchanges/http.js';

export const DEFAULT_LIVE_TAPE_DIR =
  process.env.LIVE_TAPE_DIR || path.join(os.homedir(), 'token_scanner_cache', 'live_tape');

const DEDUPE_MS = Number(process.env.LIVE_TAPE_DEDUPE_MS || 15_000);
const lastRecordedBySource = new Map();

function dayKey(tsMs) {
  return new Date(tsMs).toISOString().slice(0, 10);
}

function compactCandle(c) {
  return [c.time, c.open, c.high, c.low, c.close, c.volume];
}

function compactOrderBook(book, price) {
  if (!book?.bids?.length && !book?.asks?.length) {
    return { bids: [], asks: [], summary: analyzeOrderBook([], [], price) };
  }
  const bids = (book.bids || []).slice(0, 10).map(([p, q]) => [Number(p), Number(q)]);
  const asks = (book.asks || []).slice(0, 10).map(([p, q]) => [Number(p), Number(q)]);
  return { bids, asks, summary: analyzeOrderBook(bids, asks, price) };
}

/**
 * Records a live scan cycle into `YYYY-MM-DD.jsonl.gz`.
 * Never throws; returns `{ recorded: boolean, file?, count? }`.
 */
export async function recordLiveTapeCycle({
  source,
  snapshots = [],
  evaluated = [],
  dir = DEFAULT_LIVE_TAPE_DIR,
  nowMs = Date.now(),
  bypassDedupe = false
} = {}) {
  if (process.env.LIVE_TAPE_ENABLED === '0') return { recorded: false, reason: 'DISABLED' };
  if (!snapshots.length || source === 'sim') return { recorded: false, reason: 'SKIP_NON_LIVE' };

  const lastAt = lastRecordedBySource.get(source) || 0;
  if (!bypassDedupe && nowMs - lastAt < DEDUPE_MS) {
    return { recorded: false, reason: 'DEDUPED' };
  }

  const evalBySym = new Map();
  for (const e of evaluated) evalBySym.set(e.symbol, e);

  const entries = snapshots.map((s) => {
    const ev = evalBySym.get(s.symbol);
    const candles = Array.isArray(s.candles) ? s.candles.slice(-60).map(compactCandle) : [];
    const ob = compactOrderBook(s.orderBook, s.price);
    return {
      snapshot: {
        symbol: s.symbol,
        exchange: s.exchange,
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
        topTraderLongShortRatio: s.topTraderLongShortRatio ?? 1,
        retailLongRatioPct: s.retailLongRatioPct ?? 50,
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
        hasSpotData: s.hasSpotData ?? (s.spotCvdSlope !== s.perpCvdSlope),
        hasOrderBook: Boolean(ob.bids.length && ob.asks.length),
        hasOiData: (s.oiUsd ?? 0) > 0,
        dataSources: s.dataSources || null,
        orderBook: { bids: ob.bids, asks: ob.asks },
        candles
      },
      obSummary: ob.summary,
      liveEval: ev
        ? {
            stateCode: ev.state?.code || null,
            convictionScore: ev.convictionScore ?? null,
            longScore: ev.longScore ?? null,
            shortScore: ev.shortScore ?? null,
            vetoes: (ev.vetoes || []).map((v) => v.code),
            strongLong: ev.strongLong
              ? {
                  trend5L: {
                    enter: ev.strongLong.trend5L?.enter,
                    score: ev.strongLong.trend5L?.score
                  },
                  v3Combo: {
                    enter: ev.strongLong.v3Combo?.enter,
                    score: ev.strongLong.v3Combo?.score
                  }
                }
              : null,
            squeezeSurge15m: ev.squeezeSurge15m
              ? {
                  enter: ev.squeezeSurge15m.enter,
                  score: ev.squeezeSurge15m.score,
                  tier75: ev.squeezeSurge15m.tier75,
                  fundNegUw20: ev.squeezeSurge15m.fundNegUw20
                }
              : null,
            meanReversionV3: ev.meanReversionV3
              ? {
                  stage: ev.meanReversionV3.stage,
                  reason: ev.meanReversionV3.reason
                }
              : null
          }
        : null
    };
  });

  const record = {
    v: 1,
    ts: nowMs,
    iso: new Date(nowMs).toISOString(),
    source,
    count: entries.length,
    entries
  };

  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${dayKey(nowMs)}.jsonl.gz`);
  const gzChunk = zlib.gzipSync(`${JSON.stringify(record)}\n`);
  await fs.appendFile(file, gzChunk);
  lastRecordedBySource.set(source, nowMs);
  return { recorded: true, file, count: entries.length };
}

/**
 * Inflates a multi-member `.jsonl.gz` live tape file and returns parsed cycle records.
 */
export async function readLiveTapeDay(dateStr, dir = DEFAULT_LIVE_TAPE_DIR) {
  const file = path.join(dir, `${dateStr}.jsonl.gz`);
  const raw = await fs.readFile(file);
  const text = zlib.gunzipSync(raw).toString('utf8');
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/**
 * Expands a compact recorded snapshot back into the exact object expected by
 * `evaluateToken()` and `evaluateStrongLongSuite()`.
 */
export function hydrateTapeSnapshot(compactSnap) {
  return {
    ...compactSnap,
    candles: (compactSnap.candles || []).map(([time, open, high, low, close, volume]) => ({
      time, open, high, low, close, volume
    }))
  };
}

/**
 * Lists recorded live tape days with file sizes.
 */
export async function listLiveTapeDays(dir = DEFAULT_LIVE_TAPE_DIR) {
  try {
    const names = (await fs.readdir(dir)).filter((n) => n.endsWith('.jsonl.gz')).sort();
    const days = await Promise.all(
      names.map(async (name) => {
        const st = await fs.stat(path.join(dir, name));
        return { date: name.replace(/\.jsonl\.gz$/, ''), file: path.join(dir, name), bytes: st.size };
      })
    );
    return days;
  } catch {
    return [];
  }
}

// ============================================================================
// ADDITIVE v2.2 EXPORTS (Active ONLY when process.env.LIVE_TAPE_VERSION === 'v2_2')
// Original v1 functions & exports above remain 100% byte-for-byte unchanged!
// Writes to an independent sibling archive (default ~/token_scanner_cache/live_tape_v2_2)
// so v1 readers, listLiveTapeDays(), and existing logs stay completely untouched.
// ============================================================================

export const DEFAULT_LIVE_TAPE_V22_DIR =
  process.env.LIVE_TAPE_V22_DIR || path.join(os.homedir(), 'token_scanner_cache', 'live_tape_v2_2');

function resolveV22Dir() {
  return process.env.LIVE_TAPE_V22_DIR || path.join(os.homedir(), 'token_scanner_cache', 'live_tape_v2_2');
}

const V22_ACTIONABLE = new Set([
  'FORCE_EXIT', 'SQUEEZE_TRAP', 'CAPITULATION_FLIP',
  'STRONG_SHORT', 'FLIP_SHORT', 'STRONG_LONG', 'NEAR_EXHAUSTION',
]);
const V22_BINANCE_SOFT_WEIGHT = Number(process.env.LIVE_TAPE_V22_BN_WEIGHT_CAP || 1500);
const V22_WEIGHT_WINDOW_MS = 60_000;
const V22_MIN_FREE_BYTES = Number(process.env.LIVE_TAPE_V22_MIN_FREE_BYTES || 5 * 1024 * 1024 * 1024); // 5 GiB
const v22NumOrNull = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const v22WritersByDir = new Map();

const defaultRateGuard = {
  binanceUsedWeight1m: null,
  binanceWeightAtMs: 0,
  binanceBackoffUntilMs: 0,
  mexcBackoffUntilMs: 0,
  lastRateLimitReason: null,
};

function parseRetryAfterMs(res, fallbackMs) {
  const raw = res?.headers?.get?.('retry-after');
  if (!raw) return fallbackMs;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs > 0) return Math.min(300_000, Math.max(5_000, Math.round(secs * 1000)));
  return fallbackMs;
}

function observeVenueHeaders(venue, res, rateGuard, nowMs) {
  if (!res) return;
  if (venue === 'BINANCE') {
    const wRaw = res.headers?.get?.('x-mbx-used-weight-1m');
    if (wRaw !== null && wRaw !== undefined && wRaw !== '' && Number.isFinite(Number(wRaw))) {
      rateGuard.binanceUsedWeight1m = Number(wRaw);
      rateGuard.binanceWeightAtMs = nowMs;
      if (rateGuard.binanceUsedWeight1m >= V22_BINANCE_SOFT_WEIGHT) {
        rateGuard.binanceBackoffUntilMs = Math.max(rateGuard.binanceBackoffUntilMs, nowMs + 30_000);
        rateGuard.lastRateLimitReason = `BINANCE_WEIGHT_${rateGuard.binanceUsedWeight1m}`;
      }
    }
    if (res.status === 429 || res.status === 418) {
      const pauseMs = parseRetryAfterMs(res, 60_000);
      rateGuard.binanceBackoffUntilMs = Math.max(rateGuard.binanceBackoffUntilMs, nowMs + pauseMs);
      rateGuard.lastRateLimitReason = `BINANCE_HTTP_${res.status}`;
    }
  } else if (venue === 'MEXC' && (res.status === 429 || res.status >= 500)) {
    const pauseMs = parseRetryAfterMs(res, 30_000);
    rateGuard.mexcBackoffUntilMs = Math.max(rateGuard.mexcBackoffUntilMs, nowMs + pauseMs);
    rateGuard.lastRateLimitReason = `MEXC_HTTP_${res.status}`;
  }
}

function checkVenueRateGuard(venue, rateGuard, nowMs, coolingDownFn = isProviderCoolingDown) {
  if (venue === 'BINANCE') {
    if (coolingDownFn('binance', nowMs)) return { allowed: false, reason: 'SHARED_HTTP_COOLDOWN_BINANCE' };
    if (rateGuard.binanceBackoffUntilMs > nowMs) return { allowed: false, reason: rateGuard.lastRateLimitReason || 'BINANCE_BACKOFF' };
    if (
      rateGuard.binanceUsedWeight1m !== null &&
      nowMs - rateGuard.binanceWeightAtMs < V22_WEIGHT_WINDOW_MS &&
      rateGuard.binanceUsedWeight1m >= V22_BINANCE_SOFT_WEIGHT
    ) {
      return { allowed: false, reason: `BINANCE_WEIGHT_${rateGuard.binanceUsedWeight1m}` };
    }
  } else if (venue === 'MEXC') {
    if (coolingDownFn('mexc', nowMs)) return { allowed: false, reason: 'SHARED_HTTP_COOLDOWN_MEXC' };
    if (rateGuard.mexcBackoffUntilMs > nowMs) return { allowed: false, reason: rateGuard.lastRateLimitReason || 'MEXC_BACKOFF' };
  }
  return { allowed: true, reason: null };
}

export function getV22RateGuardState(nowMs = Date.now(), rateGuard = defaultRateGuard) {
  return {
    binanceUsedWeight1m: rateGuard.binanceUsedWeight1m,
    binanceWeightAgeMs: rateGuard.binanceWeightAtMs ? nowMs - rateGuard.binanceWeightAtMs : null,
    binanceBackoffRemainingMs: Math.max(0, rateGuard.binanceBackoffUntilMs - nowMs),
    mexcBackoffRemainingMs: Math.max(0, rateGuard.mexcBackoffUntilMs - nowMs),
    binanceSharedCooldown: isProviderCoolingDown('binance', nowMs),
    mexcSharedCooldown: isProviderCoolingDown('mexc', nowMs),
    lastRateLimitReason: rateGuard.lastRateLimitReason,
  };
}

export function makeDecisionId(cycleId, venue, symbol) {
  return crypto.createHash('sha1').update(`${cycleId}|${venue}|${symbol}`).digest('hex').slice(0, 16);
}

/**
 * Independent read-only same-venue open-position telemetry fetcher.
 * Returns FULL closed 1m OHLCV bars (`open, high, low, close, volume, bar1mOpenTs, bar1mCloseTs`)
 * + `observedWallMs`, `fundingRate`, `fundingProvenance`, and explicit `status`.
 * NEVER silently substitutes Binance for MEXC/GATE/OKX or mutates shared circuit breakers!
 */
export async function fetchSameVenueOpenTelemetryReadOnly(openTrades = [], {
  maxPerCycle = 8,
  timeoutMs = 3500,
  signal = null,
  fetchImpl = fetch,
  nowMs = Date.now(),
  rateGuard = defaultRateGuard,
  coolingDownFn = isProviderCoolingDown,
} = {}) {
  const out = [];
  const slice = openTrades.slice(0, maxPerCycle);
  for (const t of slice) {
    const venue = (t.exchange || 'UNKNOWN').toUpperCase();
    const sym = t.symbol;
    const contract = sym.endsWith('USDT') ? `${sym.slice(0, -4)}_USDT` : sym;
    const rec = {
      tradeId: t.id,
      decisionId: t.decisionId || null,
      symbol: sym,
      tradeVenue: venue,
      telemetryVenue: venue,
      observedWallMs: nowMs,
      bars1m: [],
      fundingRate: null,
      fundingProvenance: 'UNAVAILABLE',
      status: 'SKIPPED',
    };
    if (signal?.aborted) {
      rec.telemetryVenue = null;
      rec.status = 'ABORTED_BATCH_DEADLINE';
      out.push(rec);
      continue;
    }
    if (venue !== 'BINANCE' && venue !== 'MEXC') {
      // Explicit gap: NEVER silently proxy GATE/OKX/other to Binance!
      rec.telemetryVenue = null;
      rec.status = `${venue}_UNAVAILABLE_OR_UNWIRED`;
      out.push(rec);
      continue;
    }
    const guard = checkVenueRateGuard(venue, rateGuard, nowMs, coolingDownFn);
    if (!guard.allowed) {
      rec.status = `SKIPPED_RATE_GUARD:${guard.reason}`;
      out.push(rec);
      continue;
    }
    const reqSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs);
    try {
      if (venue === 'BINANCE') {
        const [kR, pR] = await Promise.all([
          fetchImpl(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=1m&limit=5`, { signal: reqSignal }),
          fetchImpl(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${sym}`, { signal: reqSignal }),
        ]);
        observeVenueHeaders('BINANCE', kR, rateGuard, nowMs);
        observeVenueHeaders('BINANCE', pR, rateGuard, nowMs);
        if (kR?.ok) {
          const k = await kR.json();
          if (Array.isArray(k)) {
            rec.bars1m = k
              .filter((b) => Array.isArray(b) && Number(b[0]) + 60_000 <= nowMs)
              .map((b) => ({
                bar1mOpenTs: Number(b[0]), bar1mCloseTs: Number(b[0]) + 60_000,
                open: v22NumOrNull(b[1]), high: v22NumOrNull(b[2]), low: v22NumOrNull(b[3]),
                close: v22NumOrNull(b[4]), volume: v22NumOrNull(b[5]) ?? 0,
              }))
              .filter((b) => b.open !== null && b.high !== null && b.low !== null && b.close !== null)
              .sort((a, b) => a.bar1mOpenTs - b.bar1mOpenTs);
            rec.status = rec.bars1m.length ? 'OK_SAME_VENUE' : 'EMPTY_CLOSED_BARS';
          }
        } else {
          rec.status = `ERR_HTTP_${kR?.status ?? 'NET'}`;
        }
        if (pR?.ok) {
          const pm = await pR.json();
          const fr = v22NumOrNull(pm?.lastFundingRate);
          if (fr !== null) {
            rec.fundingRate = fr;
            rec.fundingProvenance = 'BINANCE_PREMIUM_INDEX_LIVE';
          }
        }
      } else if (venue === 'MEXC') {
        const endSec = Math.floor(nowMs / 1000);
        const startSec = endSec - 360;
        const kR = await fetchImpl(`https://contract.mexc.com/api/v1/contract/kline/${contract}?interval=Min1&start=${startSec}&end=${endSec}`, { signal: reqSignal });
        observeVenueHeaders('MEXC', kR, rateGuard, nowMs);
        if (kR?.ok) {
          const payload = await kR.json();
          const d = payload?.data;
          if (payload?.success !== false && Array.isArray(d?.time) && d.time.length) {
            for (let i = 0; i < d.time.length; i++) {
              const otSec = v22NumOrNull(d.time[i]);
              const open = v22NumOrNull(d.open?.[i]);
              const high = v22NumOrNull(d.high?.[i]);
              const low = v22NumOrNull(d.low?.[i]);
              const close = v22NumOrNull(d.close?.[i]);
              if (otSec === null || open === null || high === null || low === null || close === null) continue;
              const ot = otSec * 1000;
              if (ot + 60_000 <= nowMs) {
                rec.bars1m.push({
                  bar1mOpenTs: ot, bar1mCloseTs: ot + 60_000,
                  open, high, low, close, volume: v22NumOrNull(d.vol?.[i]) ?? 0,
                });
              }
            }
            rec.bars1m.sort((a, b) => a.bar1mOpenTs - b.bar1mOpenTs);
            rec.status = rec.bars1m.length ? 'OK_SAME_VENUE' : 'EMPTY_CLOSED_BARS';
          } else {
            rec.status = 'EMPTY_OR_UNLISTED';
          }
        } else {
          rec.status = `ERR_HTTP_${kR?.status ?? 'NET'}`;
        }
        rec.fundingProvenance = 'MEXC_NOT_FETCHED_IN_LIGHT_POLL';
      }
    } catch (e) {
      rec.status = signal?.aborted ? 'ABORTED_BATCH_DEADLINE' : `ERR_${e?.code || e?.name || 'FETCH'}`;
    }
    out.push(rec);
  }
  for (const t of openTrades.slice(maxPerCycle)) {
    const venue = (t.exchange || 'UNKNOWN').toUpperCase();
    out.push({
      tradeId: t.id, decisionId: t.decisionId || null, symbol: t.symbol,
      tradeVenue: venue, telemetryVenue: null, observedWallMs: nowMs,
      bars1m: [], fundingRate: null, fundingProvenance: 'UNAVAILABLE',
      status: 'CAP_TRUNCATED',
    });
  }
  return out;
}

export function buildV22Record({
  source,
  snapshots = [],
  evaluated = [],
  stateMap = new Map(),
  entryExitEvents = [],
  openPosTelemetry = [],
  telemetryMeta = null,
  evaluatedAtMs = Date.now(),
  observedWallMs = Date.now(),
  maxObLevels = 20,
}) {
  const cycleId = `${source}:${evaluatedAtMs}`;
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
      transitions.push({ venue, symbol: s.symbol, from: prevState, to: stateCode });
      hasActionableOrTransition = true;
    }
    stateMap.set(vKey, stateCode);
    if (V22_ACTIONABLE.has(stateCode) || (ev?.vetoes?.length || 0) > 0) hasActionableOrTransition = true;

    const rawB = Array.isArray(s.orderBook?.bids) ? s.orderBook.bids : [];
    const rawA = Array.isArray(s.orderBook?.asks) ? s.orderBook.asks : [];
    const bids = rawB.slice(0, maxObLevels).map(([p, q]) => [Number(p), Number(q)]);
    const asks = rawA.slice(0, maxObLevels).map(([p, q]) => [Number(p), Number(q)]);
    const obSummary = bids.length && asks.length ? analyzeOrderBook(bids, asks, s.price) : null;
    const lastBar = Array.isArray(s.candles) && s.candles.length ? s.candles.at(-1) : null;
    const decisionId = makeDecisionId(cycleId, venue, s.symbol);

    return {
      decisionId,
      snapshot: {
        symbol: s.symbol, exchange: venue,
        price: v22NumOrNull(s.price), change24hPct: v22NumOrNull(s.change24hPct),
        quoteVolume24h: v22NumOrNull(s.quoteVolume24h), fundingRate: v22NumOrNull(s.fundingRate),
        fundingVelocity: v22NumOrNull(s.fundingVelocity), nextFundingTimeMs: v22NumOrNull(s.nextFundingTimeMs),
        oiUsd: v22NumOrNull(s.oiUsd), oiChangePct: v22NumOrNull(s.oiChangePct),
        oiDivergenceBearish: s.oiDivergenceBearish == null ? null : Boolean(s.oiDivergenceBearish),
        perpSpotBasisPct: v22NumOrNull(s.perpSpotBasisPct),
        topTraderLongShortRatio: v22NumOrNull(s.topTraderLongShortRatio),
        retailLongRatioPct: v22NumOrNull(s.retailLongRatioPct),
        spotCvdSlope: v22NumOrNull(s.spotCvdSlope), perpCvdSlope: v22NumOrNull(s.perpCvdSlope),
        spoofFlipDetected: s.spoofFlipDetected == null ? null : Boolean(s.spoofFlipDetected),
        liqFlushDetected: s.liqFlushDetected == null ? null : Boolean(s.liqFlushDetected),
        hasOnChainData: s.hasOnChainData == null ? null : Boolean(s.hasOnChainData),
        cexNetInflowScore: v22NumOrNull(s.cexNetInflowScore),
        mmWalletDepositAlert: s.mmWalletDepositAlert == null ? null : Boolean(s.mmWalletDepositAlert),
        btcRelativeStrengthPct: v22NumOrNull(s.btcRelativeStrengthPct),
        sectorLaggardAlert: s.sectorLaggardAlert == null ? null : Boolean(s.sectorLaggardAlert),
        pumpAgeLegs: v22NumOrNull(s.pumpAgeLegs),
        orderBook: { bids, asks },
        candles: (s.candles || []).slice(-60).map(compactCandle),
      },
      provenance: {
        evaluatedAtMs, observedWallMs,
        lastCandleOpenTs: lastBar?.time ?? null,
        lastCandleClosed: lastBar?.time != null ? observedWallMs >= lastBar.time + 900_000 : null,
        obLevelsStored: Math.max(bids.length, asks.length),
        hasOrderBook: bids.length > 0 && asks.length > 0,
        hasOiData: v22NumOrNull(s.oiUsd) !== null && Number(s.oiUsd) > 0,
        hasSpotData: s.hasSpotData == null ? null : Boolean(s.hasSpotData),
        dataSources: s.dataSources || null,
      },
      obSummary,
      liveEval: ev ? {
        decisionId, stateCode,
        convictionScore: v22NumOrNull(ev.convictionScore), longScore: v22NumOrNull(ev.longScore), shortScore: v22NumOrNull(ev.shortScore),
        vetoes: (ev.vetoes || []).map((v) => v.code),
        quadrant: ev.quadrant?.code ?? null,
        vwapZ: v22NumOrNull(ev.metrics?.zScore),
        tradePlan: ev.tradePlan ? {
          direction: ev.tradePlan.direction,
          stopLoss: v22NumOrNull(ev.tradePlan.stopLoss),
          tp1: v22NumOrNull(ev.tradePlan.tp1),
          tp2: v22NumOrNull(ev.tradePlan.tp2),
        } : null,
        strongLong: ev.strongLong
          ? {
              trend5L: { enter: ev.strongLong.trend5L?.enter, score: ev.strongLong.trend5L?.score },
              v3Combo: { enter: ev.strongLong.v3Combo?.enter, score: ev.strongLong.v3Combo?.score },
            }
          : null,
        squeezeSurge15m: ev.squeezeSurge15m
          ? {
              enter: ev.squeezeSurge15m.enter,
              score: ev.squeezeSurge15m.score,
              tier75: ev.squeezeSurge15m.tier75,
              fundNegUw20: ev.squeezeSurge15m.fundNegUw20,
            }
          : null,
        meanReversionV3: ev.meanReversionV3
          ? { stage: ev.meanReversionV3.stage, reason: ev.meanReversionV3.reason }
          : null,
      } : null,
    };
  });

  return {
    v: '2.2', cycleId, evaluatedAtMs, observedWallMs, iso: new Date(observedWallMs).toISOString(),
    source, count: entries.length, hasActionableOrTransition, transitions, entryExitEvents, telemetryMeta, openPosTelemetry, entries,
  };
}

export function createV22TapeWriter({
  dir = resolveV22Dir(), idleDedupeMs = DEDUPE_MS,
  maxQueueItems = 64, maxQueueBytes = 4 * 1024 * 1024, maxRecordBytes = 512 * 1024,
  minFreeBytes = V22_MIN_FREE_BYTES, diskCheckIntervalMs = 5 * 60_000,
  statfsFn = (d) => fs.statfs(d), warnFn = (msg) => console.warn(msg),
  appendFn = (fp, buf) => fs.appendFile(fp, buf),
  mkdirFn = (d) => fs.mkdir(d, { recursive: true }),
} = {}) {
  const queue = [];
  let queueBytes = 0, flushing = false;
  let lastDiskCheckMs = 0, diskChecking = false, diskFreeBytes = null, diskLowSpaceWarning = false;
  const lastIdleAt = new Map();
  const stateMap = new Map();
  const gapLog = [];
  const stats = { enqueued: 0, written: 0, idleDeduped: 0, trimmedOversized: 0, droppedOversized: 0, droppedIdleBp: 0, droppedActionableBp: 0, diskErrors: 0, diskLowWarnings: 0, lastError: null };

  const recordGap = (kind, cycleId, reason, count = 1) => {
    const gap = { kind, ts: Date.now(), cycleId, reason, count };
    gapLog.push(gap);
    if (gapLog.length > 500) gapLog.shift();
    Promise.resolve(mkdirFn(dir)).then(() => appendFn(path.join(dir, 'data_quality_gaps.jsonl'), `${JSON.stringify(gap)}\n`)).catch(() => {});
  };

  // Non-destructive free-space check (warns at <5 GiB remaining; NEVER deletes data)
  const checkDiskSpace = (cycleId) => {
    const now = Date.now();
    if (diskChecking || (lastDiskCheckMs && now - lastDiskCheckMs < diskCheckIntervalMs)) return;
    diskChecking = true;
    lastDiskCheckMs = now;
    Promise.resolve(mkdirFn(dir))
      .then(() => statfsFn(dir))
      .then((st) => {
        const free = Number(st?.bavail) * Number(st?.bsize);
        if (Number.isFinite(free)) {
          diskFreeBytes = free;
          if (free < minFreeBytes) {
            diskLowSpaceWarning = true;
            stats.diskLowWarnings++;
            const gib = (free / (1024 ** 3)).toFixed(2);
            const thrGib = (minFreeBytes / (1024 ** 3)).toFixed(2);
            warnFn(`[liveTape v2.2] LOW DISK SPACE: ${gib} GiB free (< ${thrGib} GiB threshold) at ${dir}. No data deleted.`);
            recordGap('DISK_LOW_SPACE_WARNING', cycleId, `FREE_${Math.round(free)}_BYTES`);
          } else {
            diskLowSpaceWarning = false;
          }
        }
      })
      .catch(() => {})
      .finally(() => { diskChecking = false; });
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
    dir,
    enqueue(args) {
      const rec = buildV22Record({ ...args, stateMap });
      const last = lastIdleAt.has(rec.source) ? lastIdleAt.get(rec.source) : -Infinity;
      if (!rec.hasActionableOrTransition && rec.observedWallMs - last < idleDedupeMs) { stats.idleDeduped++; return { enqueued: false, reason: 'IDLE_DEDUPED', cycleId: rec.cycleId }; }
      let line = `${JSON.stringify(rec)}\n`;
      if (Buffer.byteLength(line) > maxRecordBytes) {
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
      checkDiskSpace(rec.cycleId);
      void flush();
      return { enqueued: true, cycleId: rec.cycleId, rawBytes: Buffer.byteLength(line), gzBytes: gz.length, important: rec.hasActionableOrTransition, decisionIds: rec.entries.map((e) => e.decisionId) };
    },
    async enqueueSyncEvent(evt) {
      const line = `${JSON.stringify({ v: '2.2', type: 'SYNC_EVENT', observedWallMs: Date.now(), ...evt })}\n`;
      const gz = zlib.gzipSync(line);
      const fp = path.join(dir, `${dayKey(evt.ts || evt.evaluatedAtMs || Date.now())}.v2_2_sync.jsonl.gz`);
      if (!evict(gz.length, true, `SYNC:${evt.tradeId || evt.cycleId || evt.symbol || 'UNKNOWN'}`)) return { enqueued: false };
      queue.push({ fp, buf: gz, important: true, cycleId: `SYNC:${evt.tradeId || evt.cycleId || evt.symbol || 'UNKNOWN'}` });
      queueBytes += gz.length; stats.enqueued++;
      void flush();
      return { enqueued: true };
    },
    async drain() { while (flushing || diskChecking || queue.length > 0) await new Promise((r) => setTimeout(r, 10)); },
    getCaptureIntegrity() {
      const complete = stats.droppedActionableBp === 0 && stats.droppedOversized === 0 && stats.diskErrors === 0;
      return {
        complete,
        failClosedReason: complete ? null : 'DATA_QUALITY_GAPS_PRESENT',
        gapCount: gapLog.length,
        diskFreeBytes,
        diskLowSpaceWarning,
        diskWarnThresholdBytes: minFreeBytes,
        stats: { ...stats },
      };
    },
  };
}

export async function recordLiveTapeV22Cycle({
  source,
  snapshots = [],
  evaluated = [],
  v22Dir = null,
  dir = null,
  nowMs = Date.now(),
  ...v22Extras
} = {}) {
  if (process.env.LIVE_TAPE_ENABLED === '0' || process.env.LIVE_TAPE_VERSION !== 'v2_2') {
    return { recorded: false, reason: 'DISABLED' };
  }
  if (!snapshots.length || source === 'sim') return { recorded: false, reason: 'SKIP_NON_LIVE' };
  const targetDir = v22Dir || (dir && dir !== DEFAULT_LIVE_TAPE_DIR ? dir : resolveV22Dir());
  const r = getDefaultV22Writer(targetDir).enqueue({
    source, snapshots, evaluated, ...v22Extras,
    evaluatedAtMs: v22Extras.evaluatedAtMs ?? nowMs,
    observedWallMs: v22Extras.observedWallMs ?? nowMs,
  });
  return { recorded: r.enqueued, version: 'v2_2', dir: targetDir, ...r };
}

export function getDefaultV22Writer(dir = resolveV22Dir()) {
  let w = v22WritersByDir.get(dir);
  if (!w) { w = createV22TapeWriter({ dir }); v22WritersByDir.set(dir, w); }
  return w;
}

/**
 * Single-flight, non-blocking, zero-queue open-position telemetry dispatcher.
 * - Snapshot capture NEVER waits for telemetry.
 * - At most 1 background telemetry cycle is ever in flight; overlapping cycles are
 *   skipped immediately and recorded explicitly as `SKIPPED_IN_FLIGHT` in v2_2_sync.
 * - Batch AbortController propagates `signal` into per-request `AbortSignal.any([signal, timeout])`.
 * - Single-flight lock (`inFlight`) is held UNTIL the actual work promise settles:
 *   a non-cooperative hung promise fails closed for telemetry (snapshots continue)
 *   and NEVER releases early to allow overlapping exchange calls.
 * - Shares `rateGuard` and passively reads `isProviderCoolingDown` from `exchanges/http.js`.
 */
export function createV22TelemetryController({
  rateGuard = defaultRateGuard,
  fetchFn = fetchSameVenueOpenTelemetryReadOnly,
  coolingDownFn = isProviderCoolingDown,
  timeoutMs = 3500,
  hardDeadlineMs = 4500,
  maxPerCycle = 8,
} = {}) {
  let inFlight = false;
  let activeCycleId = null;
  let activeStartedWallMs = null;
  let activeTimedOut = false;
  let lastCompletedWallMs = null;
  let seq = 0;
  let activePromise = null;
  const stats = { dispatched: 0, completed: 0, skippedInFlight: 0, skippedRateGuard: 0, timedOut: 0, lateSettledAfterTimeout: 0, errors: 0 };

  const emitSync = (dir, evt) => {
    getDefaultV22Writer(dir).enqueueSyncEvent(evt).catch(() => {});
  };

  return {
    dispatch(openTrades = [], { cycleId = null, evaluatedAtMs = Date.now(), dir = resolveV22Dir(), fetchImpl = fetch, nowMs = Date.now() } = {}) {
      const lastAgeMs = lastCompletedWallMs === null ? null : Math.max(0, nowMs - lastCompletedWallMs);
      if (!Array.isArray(openTrades) || !openTrades.length) {
        return { status: 'NONE_OPEN', openCount: 0, inFlight, activeCycleId, timedOutActive: activeTimedOut, lastTelemetryWallMs: lastCompletedWallMs, lastTelemetryAgeMs: lastAgeMs, usedWeight1m: rateGuard.binanceUsedWeight1m };
      }
      if (inFlight) {
        stats.skippedInFlight++;
        emitSync(dir, {
          type: 'TELEMETRY_STATUS', status: 'SKIPPED_IN_FLIGHT', timedOutActive: activeTimedOut,
          cycleId, evaluatedAtMs, ts: nowMs,
          openCount: openTrades.length, activeCycleId, activeAgeMs: activeStartedWallMs ? nowMs - activeStartedWallMs : null,
          lastTelemetryWallMs: lastCompletedWallMs, lastTelemetryAgeMs: lastAgeMs,
        });
        return { status: 'SKIPPED_IN_FLIGHT', openCount: openTrades.length, inFlight: true, timedOutActive: activeTimedOut, activeCycleId, lastTelemetryWallMs: lastCompletedWallMs, lastTelemetryAgeMs: lastAgeMs, usedWeight1m: rateGuard.binanceUsedWeight1m };
      }
      // Check if every supported venue in this batch is currently rate-guarded
      const supportedVenues = [...new Set(openTrades.slice(0, maxPerCycle).map((t) => (t.exchange || 'UNKNOWN').toUpperCase()).filter((v) => v === 'BINANCE' || v === 'MEXC'))];
      if (supportedVenues.length > 0 && supportedVenues.every((v) => !checkVenueRateGuard(v, rateGuard, nowMs, coolingDownFn).allowed)) {
        const reasons = supportedVenues.map((v) => `${v}:${checkVenueRateGuard(v, rateGuard, nowMs, coolingDownFn).reason}`);
        stats.skippedRateGuard++;
        emitSync(dir, {
          type: 'TELEMETRY_STATUS', status: 'SKIPPED_RATE_GUARD', reasons, cycleId, evaluatedAtMs, ts: nowMs,
          openCount: openTrades.length, lastTelemetryWallMs: lastCompletedWallMs, lastTelemetryAgeMs: lastAgeMs,
          usedWeight1m: rateGuard.binanceUsedWeight1m,
        });
        return { status: 'SKIPPED_RATE_GUARD', reasons, openCount: openTrades.length, inFlight: false, timedOutActive: false, activeCycleId: null, lastTelemetryWallMs: lastCompletedWallMs, lastTelemetryAgeMs: lastAgeMs, usedWeight1m: rateGuard.binanceUsedWeight1m };
      }

      const mySeq = ++seq;
      const startedWallMs = nowMs;
      const abortCtrl = new AbortController();
      let timedOut = false;
      inFlight = true;
      activeCycleId = cycleId;
      activeStartedWallMs = startedWallMs;
      activeTimedOut = false;
      stats.dispatched++;

      const deadlineTimer = setTimeout(() => {
        if (seq !== mySeq || !inFlight || timedOut) return;
        timedOut = true;
        activeTimedOut = true;
        stats.timedOut++;
        const abortErr = Object.assign(new Error('TELEMETRY_HARD_TIMEOUT'), { code: 'HARD_TIMEOUT' });
        abortCtrl.abort(abortErr);
        emitSync(dir, {
          type: 'TELEMETRY_STATUS', status: 'TIMED_OUT',
          reason: 'HARD_TIMEOUT', cycleId, evaluatedAtMs,
          ts: Date.now(), startedWallMs, lockHeldUntilSettled: true,
          openCount: openTrades.length, lastTelemetryWallMs: lastCompletedWallMs,
        });
      }, hardDeadlineMs);

      const work = Promise.resolve().then(() =>
        fetchFn(openTrades, { maxPerCycle, timeoutMs, signal: abortCtrl.signal, fetchImpl, nowMs: startedWallMs, rateGuard, coolingDownFn })
      );
      activePromise = work
        .then((rows) => {
          const finishedWallMs = Date.now();
          if (timedOut) {
            stats.lateSettledAfterTimeout++;
            emitSync(dir, {
              type: 'TELEMETRY_STATUS', status: 'LATE_SETTLED_AFTER_TIMEOUT',
              cycleId, evaluatedAtMs, ts: finishedWallMs, startedWallMs, finishedWallMs,
              openCount: openTrades.length, abortedCount: Array.isArray(rows) ? rows.filter((r) => r?.status === 'ABORTED_BATCH_DEADLINE').length : null,
            });
            return;
          }
          lastCompletedWallMs = finishedWallMs;
          stats.completed++;
          emitSync(dir, {
            type: 'OPEN_POS_TELEMETRY', status: 'COMPLETED', cycleId, evaluatedAtMs,
            ts: finishedWallMs, startedWallMs, finishedWallMs,
            openPosTelemetry: rows, usedWeight1m: rateGuard.binanceUsedWeight1m,
          });
        })
        .catch((err) => {
          const finishedWallMs = Date.now();
          if (timedOut) {
            stats.lateSettledAfterTimeout++;
            emitSync(dir, {
              type: 'TELEMETRY_STATUS', status: 'LATE_REJECTED_AFTER_TIMEOUT',
              reason: err?.code || err?.message || 'ERR', cycleId, evaluatedAtMs,
              ts: finishedWallMs, startedWallMs, finishedWallMs,
            });
            return;
          }
          stats.errors++;
          emitSync(dir, {
            type: 'TELEMETRY_STATUS', status: 'ERR_DISPATCH',
            reason: err?.code || err?.message || 'ERR', cycleId, evaluatedAtMs,
            ts: finishedWallMs, startedWallMs, finishedWallMs,
            openCount: openTrades.length, lastTelemetryWallMs: lastCompletedWallMs,
          });
        })
        .finally(() => {
          clearTimeout(deadlineTimer);
          if (seq === mySeq) {
            inFlight = false;
            activeCycleId = null;
            activeStartedWallMs = null;
            activeTimedOut = false;
          }
        });

      return { status: 'DISPATCHED_ASYNC', openCount: openTrades.length, inFlight: true, timedOutActive: false, activeCycleId: cycleId, lastTelemetryWallMs: lastCompletedWallMs, lastTelemetryAgeMs: lastAgeMs, usedWeight1m: rateGuard.binanceUsedWeight1m };
    },
    async waitIdle() {
      if (activePromise) await activePromise;
    },
    getState() {
      return { inFlight, activeCycleId, activeStartedWallMs, activeTimedOut, lastCompletedWallMs, stats: { ...stats }, rateGuard: getV22RateGuardState(Date.now(), rateGuard) };
    },
  };
}

let defaultTelemetryCtrl = createV22TelemetryController();

export function dispatchV22OpenPosTelemetry(openTrades, opts = {}) {
  return defaultTelemetryCtrl.dispatch(openTrades, opts);
}

export function getV22TelemetryState() {
  return defaultTelemetryCtrl.getState();
}

export async function waitV22TelemetryIdle() {
  return defaultTelemetryCtrl.waitIdle();
}

export function resetV22TelemetryForTests() {
  defaultRateGuard.binanceUsedWeight1m = null;
  defaultRateGuard.binanceWeightAtMs = 0;
  defaultRateGuard.binanceBackoffUntilMs = 0;
  defaultRateGuard.mexcBackoffUntilMs = 0;
  defaultRateGuard.lastRateLimitReason = null;
  defaultTelemetryCtrl = createV22TelemetryController();
}

export async function recordV22SyncEvent(evt, { dir } = {}) {
  if (process.env.LIVE_TAPE_VERSION !== 'v2_2') return { enqueued: false, reason: 'DISABLED' };
  const targetDir = dir || resolveV22Dir();
  return getDefaultV22Writer(targetDir).enqueueSyncEvent(evt);
}

export function getLiveTapeCaptureIntegrity(dir = resolveV22Dir()) {
  return {
    ...getDefaultV22Writer(dir).getCaptureIntegrity(),
    telemetry: defaultTelemetryCtrl.getState(),
    dir,
  };
}
