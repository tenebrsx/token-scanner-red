/**
 * R29 Passive Telemetry Recorder — Recording-Only, Zero Extra Network Calls, Zero Behavior Changes
 *
 * R30 Guard Fixes:
 *   1) True pre-append daily byte cap: checks `dailyBytesCache.bytes + nextBytes > maxDailyBytes`
 *      so `maxDailyBytes=1` writes `0` bytes (never overshoots!).
 *   2) Fail-closed disk probe: if `statfsFn` throws or returns invalid values (or `freeBytes === null`),
 *      NEVER writes blindly — records `DISK_PROBE_UNAVAILABLE`, resets `lastDiskCheckMs = 0` so the
 *      next cycle re-probes automatically and resumes cleanly once healthy.
 *   3) Non-`ENOENT` `statFn` failures also fail closed (`DISK_STAT_UNAVAILABLE`).
 *   4) Shares `computeStrictBreadth` & `assessAutoBreadthForVeto` from `m15BreadthGate.js` so
 *      passive telemetry and the R30 M15 veto challenger stay 100% locked together.
 *
 * Storage: `~/token_scanner_cache/r29_passive_telemetry/YYYY-MM-DD.r29.jsonl.gz` (multi-member RFC-1952 gzip)
 * Guards : `R29_TELEMETRY_ENABLED=0` kill switch · 55s dedupe · 8 MiB/day cap · 5 GiB min free disk · 16-item queue
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  computeStrictBreadth,
  assessAutoBreadthForVeto,
  FROZEN_MIN_QV24,
} from './m15BreadthGate.js';

export { computeStrictBreadth };

export const DEFAULT_R29_DIR =
  process.env.R29_TELEMETRY_DIR || path.join(os.homedir(), 'token_scanner_cache', 'r29_passive_telemetry');

const DEDUPE_MS = Number(process.env.R29_DEDUPE_MS || 55_000);
const MAX_DAILY_BYTES = Number(process.env.R29_MAX_DAILY_BYTES || 8 * 1024 * 1024);
const MIN_FREE_DISK_BYTES = Number(process.env.R29_MIN_FREE_DISK_BYTES || 5 * 1024 * 1024 * 1024);
const MAX_QUEUE_ITEMS = 16;
const MAX_HISTORY_KEYS = 200;
const MAX_HISTORY_PTS = 320; // >= 4.89h at 55s cadence, >= 5.33h at 60s cadence
const HOUR_MS = 3_600_000;

const numOrNull = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);
const dayKey = (tsMs) => new Date(tsMs).toISOString().slice(0, 10);

function findPriorSample(hist, nowMs, targetAgeMs, tolMs = 5 * 60_000) {
  if (!Array.isArray(hist) || !hist.length) return null;
  let best = null;
  let bestErr = Infinity;
  for (let i = hist.length - 1; i >= 0; i--) {
    const age = nowMs - hist[i].ts;
    if (age < targetAgeMs - tolMs) continue;
    if (age > targetAgeMs + tolMs) break;
    const err = Math.abs(age - targetAgeMs);
    if (err < bestErr) {
      bestErr = err;
      best = hist[i];
    }
  }
  return best;
}

export function createR29TelemetryWriter({
  dir = DEFAULT_R29_DIR,
  dedupeMs = DEDUPE_MS,
  maxDailyBytes = MAX_DAILY_BYTES,
  minFreeDiskBytes = MIN_FREE_DISK_BYTES,
  maxQueueItems = MAX_QUEUE_ITEMS,
  diskProbeIntervalMs = 5 * 60_000,
  statfsFn = (d) => fs.statfs(d),
  statFn = (p) => fs.stat(p),
  mkdirFn = (d) => fs.mkdir(d, { recursive: true }),
  appendFn = (fp, buf) => fs.appendFile(fp, buf),
} = {}) {
  const history = new Map(); // `${venue}:${sym}` -> [{ ts, px, oiUsd }]
  const lastBySource = new Map();
  const queue = [];
  let flushPromise = null;
  let droppedCount = 0;
  let writtenCount = 0;
  let writtenBytes = 0;
  let lastError = null;
  let lastDiskError = null;
  let lastDiskCheckMs = 0;
  let freeBytes = null;
  let dailyBytesCache = { day: '', bytes: 0 };
  const droppedByReason = {};

  const bumpDrop = (reason) => {
    droppedCount++;
    droppedByReason[reason] = (droppedByReason[reason] || 0) + 1;
    lastError = reason;
  };

  const touchHistory = (key, pt) => {
    if (history.has(key)) {
      const arr = history.get(key);
      if (arr.length && pt.ts - arr[arr.length - 1].ts < 50_000) return arr;
      arr.push(pt);
      if (arr.length > MAX_HISTORY_PTS) arr.splice(0, arr.length - MAX_HISTORY_PTS);
      history.delete(key);
      history.set(key, arr);
      return arr;
    }
    if (history.size >= MAX_HISTORY_KEYS) {
      const oldestKey = history.keys().next().value;
      if (oldestKey !== undefined) history.delete(oldestKey);
    }
    const arr = [pt];
    history.set(key, arr);
    return arr;
  };

  async function ensureDiskOk(day, nextBytes = 0) {
    const now = Date.now();
    if (!Number.isFinite(nextBytes) || nextBytes < 0) {
      return { ok: false, reason: 'INVALID_PAYLOAD_SIZE' };
    }
    if (!Number.isFinite(maxDailyBytes) || maxDailyBytes < 0 || !Number.isFinite(minFreeDiskBytes) || minFreeDiskBytes < 0) {
      return { ok: false, reason: 'INVALID_DISK_LIMIT_CONFIG' };
    }

    if (freeBytes === null || now - lastDiskCheckMs >= diskProbeIntervalMs) {
      try {
        await mkdirFn(dir);
        const st = await statfsFn(dir);
        const bavail = Number(st?.bavail);
        const bsize = Number(st?.bsize);
        if (!Number.isFinite(bavail) || !Number.isFinite(bsize) || bavail < 0 || bsize <= 0) {
          throw new Error('INVALID_STATFS_RESULT');
        }
        freeBytes = bavail * bsize;
        lastDiskCheckMs = now;
        lastDiskError = null;
      } catch (err) {
        // Fail closed AND reset probe timestamp so next cycle retries and recovers automatically
        freeBytes = null;
        lastDiskCheckMs = 0;
        lastDiskError = err?.message || 'DISK_PROBE_FAILED';
        return { ok: false, reason: 'DISK_PROBE_UNAVAILABLE' };
      }
    }

    if (freeBytes === null || !Number.isFinite(freeBytes)) {
      return { ok: false, reason: 'DISK_PROBE_UNAVAILABLE' };
    }
    if (freeBytes < minFreeDiskBytes) {
      return { ok: false, reason: 'LOW_FREE_DISK' };
    }

    if (dailyBytesCache.day !== day) {
      const fp = path.join(dir, `${day}.r29.jsonl.gz`);
      try {
        const st = await statFn(fp);
        const sz = Number(st?.size);
        if (!Number.isFinite(sz) || sz < 0) {
          return { ok: false, reason: 'DISK_STAT_UNAVAILABLE' };
        }
        dailyBytesCache = { day, bytes: sz };
      } catch (err) {
        if (err?.code === 'ENOENT') {
          dailyBytesCache = { day, bytes: 0 };
        } else {
          lastDiskError = err?.message || 'DISK_STAT_FAILED';
          return { ok: false, reason: 'DISK_STAT_UNAVAILABLE' };
        }
      }
    }

    // Strict pre-append cap INCLUDING this item's exact compressed byte length
    if (dailyBytesCache.bytes + nextBytes > maxDailyBytes) {
      return { ok: false, reason: 'DAILY_BYTE_CAP' };
    }
    // Also ensure this single append would not dip below the free-disk floor
    if (freeBytes - nextBytes < minFreeDiskBytes) {
      return { ok: false, reason: 'LOW_FREE_DISK' };
    }
    return { ok: true };
  }

  function flush() {
    if (flushPromise) return flushPromise;
    flushPromise = (async () => {
      try {
        while (queue.length) {
          const item = queue.shift();
          const disk = await ensureDiskOk(item.day, item.gz.length);
          if (!disk.ok) {
            bumpDrop(disk.reason);
            continue;
          }
          try {
            await mkdirFn(dir);
            const fp = path.join(dir, `${item.day}.r29.jsonl.gz`);
            await appendFn(fp, item.gz);
            dailyBytesCache.bytes += item.gz.length;
            freeBytes = Math.max(0, freeBytes - item.gz.length);
            writtenCount++;
            writtenBytes += item.gz.length;
            lastError = null;
          } catch (err) {
            // Invalidate cached byte count & force re-probe on next cycle
            dailyBytesCache = { day: '', bytes: 0 };
            lastDiskCheckMs = 0;
            lastDiskError = err?.message || 'APPEND_FAILED';
            bumpDrop('WRITE_ERROR');
          }
        }
      } catch (err) {
        lastError = err?.message || 'WRITE_ERROR';
      } finally {
        flushPromise = null;
        if (queue.length) void flush();
      }
    })();
    return flushPromise;
  }

  async function record({ feed, results = [], systemicBreadth = null, nowMs = Date.now(), bypassDedupe = false } = {}) {
    try {
      if (process.env.R29_TELEMETRY_ENABLED === '0') return { recorded: false, reason: 'DISABLED' };
      const source = feed?.source || 'unknown';
      if (!feed || feed.isFallback || source === 'sim') return { recorded: false, reason: 'SKIP_NON_LIVE' };
      const lastAt = lastBySource.get(source) || 0;
      if (!bypassDedupe && nowMs - lastAt < dedupeMs) return { recorded: false, reason: 'DEDUPED' };

      const hasUniverse = Array.isArray(feed.universeRows) && feed.universeRows.length > 0;
      const breadthM15 = computeStrictBreadth(feed.universeRows, { usedFallbackSnapshots: !hasUniverse, flushDropPct: -15, minQv24: FROZEN_MIN_QV24, maxFlatBars: 6 });
      const breadthM8 = computeStrictBreadth(feed.universeRows, { usedFallbackSnapshots: !hasUniverse, flushDropPct: -8, minQv24: FROZEN_MIN_QV24, maxFlatBars: Infinity });
      const gate = assessAutoBreadthForVeto({ feed, nowMs });

      const rosterRows = [];
      let btcRow = null;
      if (hasUniverse) {
        for (const r of feed.universeRows) {
          const sym = r?.symbol;
          if (!sym) continue;
          const qv = numOrNull(r.quoteVolume24h ?? r.quoteVol24h);
          if (sym === 'BTCUSDT') btcRow = r;
          if (qv === null || qv < FROZEN_MIN_QV24) continue;
          rosterRows.push([
            sym,
            r.source || source,
            numOrNull(r.price),
            numOrNull(r.ret24Pct),
            Math.round(qv),
            numOrNull(r.totalOiUsd ?? r.oiUsd),
            numOrNull(r.fundingRate),
            numOrNull(r.flatBars),
          ]);
        }
      }

      let btcCtx = { available: false, price: null, source: null, ret1hPct: null, ret4hPct: null, reason: 'NO_BTC_IN_FEED' };
      if (btcRow && numOrNull(btcRow.price) > 0) {
        const bKey = `${btcRow.source || source}:BTCUSDT`;
        const bHist = touchHistory(bKey, { ts: nowMs, px: Number(btcRow.price), oiUsd: null });
        const p1 = findPriorSample(bHist, nowMs, HOUR_MS);
        const p4 = findPriorSample(bHist, nowMs, 4 * HOUR_MS);
        btcCtx = {
          available: true,
          price: Number(btcRow.price),
          source: btcRow.source || source,
          ret1hPct: p1 && p1.px > 0 ? Number((((btcRow.price - p1.px) / p1.px) * 100).toFixed(4)) : null,
          ret4hPct: p4 && p4.px > 0 ? Number((((btcRow.price - p4.px) / p4.px) * 100).toFixed(4)) : null,
          reason: (!p1 || !p4) ? 'WARMING_UP_CAUSAL_HISTORY' : null,
        };
      }

      const evalBySym = new Map();
      for (const e of results) if (e?.symbol) evalBySym.set(e.symbol, e);
      const snapTelemetry = (feed.snapshots || []).map((s) => {
        const venue = String(s.exchange || source).toLowerCase();
        const oiUsd = s.hasOiData && numOrNull(s.oiUsd) > 0 ? Number(s.oiUsd) : null;
        const px = numOrNull(s.price);
        let oiChg1h = null;
        let oiChg4h = null;
        if (px > 0) {
          const hist = touchHistory(`${venue}:${s.symbol}`, { ts: nowMs, px, oiUsd });
          if (oiUsd !== null) {
            const o1 = findPriorSample(hist, nowMs, HOUR_MS);
            const o4 = findPriorSample(hist, nowMs, 4 * HOUR_MS);
            if (o1 && o1.oiUsd > 0) oiChg1h = Number((((oiUsd - o1.oiUsd) / o1.oiUsd) * 100).toFixed(3));
            if (o4 && o4.oiUsd > 0) oiChg4h = Number((((oiUsd - o4.oiUsd) / o4.oiUsd) * 100).toFixed(3));
          }
        }
        const ev = evalBySym.get(s.symbol);
        const missing = [];
        if (!s.hasSpotData) missing.push('realSpot');
        if (oiUsd === null) missing.push('oiUsd');
        if (oiChg1h === null) missing.push('oiChg1h');
        if (oiChg4h === null) missing.push('oiChg4h');
        missing.push('closed1mSpotTaker', 'closed1mPerpTaker', 'spotQv15m');
        return {
          sym: s.symbol,
          venue,
          px,
          chg24: numOrNull(s.change24hPct),
          qv24: numOrNull(s.quoteVolume24h),
          hasSpot: s.hasSpotData == null ? null : Boolean(s.hasSpotData),
          spotSrc: s.dataSources?.spotCvdSource ?? null,
          spotCvdBlend: s.hasSpotData ? numOrNull(s.spotCvdSlope) : null,
          spotTakerBuySharePct: numOrNull(s.dataSources?.spotTakerBuySharePct),
          perpCvdBlend: numOrNull(s.perpCvdSlope),
          basisPct: s.hasSpotData ? numOrNull(s.perpSpotBasisPct) : null,
          oiUsd,
          oiChgVenueNative: numOrNull(s.oiChangePct),
          oiChg1hCausal: oiChg1h,
          oiChg4hCausal: oiChg4h,
          fr: numOrNull(s.fundingRate),
          nextFtMs: numOrNull(s.nextFundingTimeMs),
          stateCode: ev?.state?.code ?? null,
          missing,
        };
      });

      const payload = {
        schema: 'r29_passive_telemetry_v1',
        ts: nowMs,
        iso: new Date(nowMs).toISOString(),
        source,
        activeVenues: Array.isArray(feed.activeVenues) ? feed.activeVenues : [],
        universeHealth: {
          validForVeto: gate.valid,
          vetoActive: gate.vetoActive,
          reason: gate.reason,
          isPartialSource: gate.isPartialSource,
          expectedVenues: gate.expectedVenues,
          activePerpVenues: gate.activePerpVenues,
          missingVenues: gate.missingVenues,
          degradedVenues: gate.degradedVenues,
          staleVenues: gate.staleVenues,
          unknownVenues: gate.unknownVenues,
          providerAgesMs: gate.providerAgesMs,
          spotPresent: gate.spotPresent,
          flatBarsProvenance: gate.flatBarsProvenance,
        },
        nativeBreadth: systemicBreadth ? { activeCount: numOrNull(systemicBreadth.activeCount), flushBreadthPct: numOrNull(systemicBreadth.flushBreadthPct), regime: systemicBreadth.regime ?? null } : null,
        breadthM15Strict: breadthM15,
        breadthM8Strict: breadthM8,
        btcCtx,
        schemaGaps: ['NO_CLOSED_1M_SPOT_TAKER_STREAM', 'NO_CLOSED_1M_PERP_TAKER_STREAM', 'NO_15M_SPOT_QUOTE_VOL', 'NO_CLOSED_1M_BTC_KLINES', 'ROSTER_SNAPSHOT_ONLY_NOT_OHLCV', 'FLAT_BARS_24H_RANGE_PROXY_HL_ZERO'],
        rosterCount: rosterRows.length,
        roster: rosterRows.slice(0, 400),
        snapshots: snapTelemetry,
        stats: { historyKeys: history.size, droppedCount, writtenCount, writtenBytes },
      };
      const gz = zlib.gzipSync(`${JSON.stringify(payload)}\n`);
      if (queue.length >= maxQueueItems) {
        queue.shift();
        bumpDrop('QUEUE_OVERFLOW');
      }
      queue.push({ day: dayKey(nowMs), gz });
      lastBySource.set(source, nowMs);
      void flush();
      return { recorded: true, queued: true, bytes: gz.length, rosterCount: payload.roster.length, snapCount: snapTelemetry.length, breadthM15Valid: breadthM15.valid, universeValidForVeto: gate.valid };
    } catch (err) {
      lastError = err?.message || 'RECORD_ERROR';
      return { recorded: false, reason: lastError };
    }
  }

  return {
    record,
    flush,
    getStatus: () => ({
      dir,
      queueLen: queue.length,
      historyKeys: history.size,
      writtenCount,
      writtenBytes,
      droppedCount,
      droppedByReason: { ...droppedByReason },
      lastError,
      lastDiskError,
      freeBytes,
      dailyBytes: { ...dailyBytesCache },
    }),
  };
}

const defaultWriter = createR29TelemetryWriter();
export function recordR29PassiveTelemetryCycle(args) {
  return defaultWriter.record(args);
}
export function getR29TelemetryStatus() {
  return defaultWriter.getStatus();
}
