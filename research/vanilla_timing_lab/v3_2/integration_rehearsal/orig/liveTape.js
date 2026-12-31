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
import { analyzeOrderBook } from './microstructure.js';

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
