/**
 * followup_collector_v4_1.mjs — Lab-Only Rate-Budgeted Same-Venue Paper-Follow-Up Collector
 *
 * SAFETY:
 *   - NEVER deployed, NEVER starts a background daemon automatically.
 *   - Default refuses live network unless caller passes `fetchImpl` (offline fixture)
 *     OR explicitly sets `allowNetwork: true` (after Dot review/approval!).
 *   - Existing same-venue snapshots checked FIRST (skips polling when contiguous bars already current).
 *   - Deduplicates open watch tickets across ALL arms (CTRL/C1/C2/S1) by `(venue, symbol)`.
 *   - Batch AbortController + AbortSignal.any([signal, timeout]); lock held until actual settle!
 *   - Shared rate guard (Binance weight cap 1500/2400, <=16 tickets/min; MEXC <=24 tickets/min).
 *   - ZERO proxy for GATE/OKX (`<VENUE>_UNAVAILABLE_FROM_HOST`, 0 Binance HTTP calls!).
 *   - Non-destructive 5 GiB `fs.statfs` warning (never deletes or rotates data).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const M1 = 60_000;
const FIVE_GIB = 5 * 1024 ** 3;
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Deduplicates open watch tickets across arms by `(venue, symbol)`.
 * Merges `[earliestOpenTs, latestDeadlineTs]` and keeps every arm/ticketId link.
 */
export function deduplicateWatchTickets(rawTickets = []) {
  const map = new Map();
  for (const t of rawTickets) {
    const venue = String(t.venue || t.exchange || 'UNKNOWN').toUpperCase();
    const symbol = t.symbol;
    if (!symbol) continue;
    const key = `${venue}::${symbol}`;
    const entryTs = Number(t.entryTs || t.sigTs || 0);
    const deadlineTs = Number(t.deadlineTs || entryTs + 8 * 3_600_000);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        key, venue, symbol,
        earliestEntryTs: entryTs,
        latestDeadlineTs: deadlineTs,
        needFunding: Boolean(t.needFunding),
        arms: [t.arm].filter(Boolean),
        ticketIds: [t.ticketId || `${t.arm}:${entryTs}`],
      });
    } else {
      if (entryTs < existing.earliestEntryTs) existing.earliestEntryTs = entryTs;
      if (deadlineTs > existing.latestDeadlineTs) existing.latestDeadlineTs = deadlineTs;
      existing.needFunding = existing.needFunding || Boolean(t.needFunding);
      if (t.arm && !existing.arms.includes(t.arm)) existing.arms.push(t.arm);
      const tid = t.ticketId || `${t.arm}:${entryTs}`;
      if (!existing.ticketIds.includes(tid)) existing.ticketIds.push(tid);
    }
  }
  return [...map.values()];
}

function hasCurrentContiguousBars(existingBars, fromOpenTs, targetCloseTs) {
  if (!Array.isArray(existingBars) || !existingBars.length) return false;
  if (targetCloseTs <= fromOpenTs) return true;
  const set = new Set(existingBars.map((b) => Number(b.bar1mOpenTs)));
  for (let t = fromOpenTs; t + M1 <= targetCloseTs; t += M1) {
    if (!set.has(t)) return false;
  }
  return true;
}

function parseRetryAfterMs(res, fallbackMs) {
  const raw = res?.headers?.get?.('retry-after');
  const s = Number(raw);
  if (Number.isFinite(s) && s > 0) return Math.min(300_000, Math.max(5_000, Math.round(s * 1000)));
  return fallbackMs;
}

export function createFollowupCollector({
  outDir = null,
  fetchImpl = null,
  allowNetwork = false,
  coolingDownFn = () => false,
  statfsFn = (d) => fs.statfs(d),
  warnFn = (m) => console.warn(m),
  binanceMaxPerCycle = 16,
  mexcMaxPerCycle = 24,
  binanceWeightCap = 1500,
  perReqTimeoutMs = 4000,
  hardDeadlineMs = 20_000,
  minFreeBytes = FIVE_GIB,
} = {}) {
  const hasInjectedFetch = typeof fetchImpl === 'function';
  const httpFetch = hasInjectedFetch ? fetchImpl : (allowNetwork ? fetch : null);

  let inFlight = false;
  let activeTimedOut = false;
  let seq = 0;
  let activePromise = null;
  let lastDiskCheckMs = 0;
  let diskLowSpaceWarning = false;
  const rate = { binanceUsedWeight1m: null, binanceWeightAtMs: 0, binanceBackoffUntilMs: 0, mexcBackoffUntilMs: 0, lastReason: null };
  const stats = {
    cycles: 0, completed: 0, skippedInFlight: 0, timedOut: 0, lateSettled: 0,
    reusedExistingSnapshot: 0, polledBinance: 0, polledMexc: 0,
    skippedRateGuard: 0, skippedUnmappedVenue: 0, abortedDeadline: 0, capTruncated: 0,
    fundingPolled: 0, httpCalls: 0, diskLowWarnings: 0,
  };

  const observeHeaders = (venue, res, nowMs) => {
    if (!res) return;
    if (venue === 'BINANCE') {
      const w = num(res.headers?.get?.('x-mbx-used-weight-1m'));
      if (w !== null) {
        rate.binanceUsedWeight1m = w;
        rate.binanceWeightAtMs = nowMs;
        if (w >= binanceWeightCap) {
          rate.binanceBackoffUntilMs = Math.max(rate.binanceBackoffUntilMs, nowMs + 30_000);
          rate.lastReason = `BINANCE_WEIGHT_${w}`;
        }
      }
      if (res.status === 429 || res.status === 418) {
        rate.binanceBackoffUntilMs = Math.max(rate.binanceBackoffUntilMs, nowMs + parseRetryAfterMs(res, 60_000));
        rate.lastReason = `BINANCE_HTTP_${res.status}`;
      }
    } else if (venue === 'MEXC' && (res.status === 429 || res.status >= 500)) {
      rate.mexcBackoffUntilMs = Math.max(rate.mexcBackoffUntilMs, nowMs + parseRetryAfterMs(res, 30_000));
      rate.lastReason = `MEXC_HTTP_${res.status}`;
    }
  };

  const guardAllows = (venue, nowMs) => {
    if (venue === 'BINANCE') {
      if (coolingDownFn('binance', nowMs)) return { ok: false, reason: 'SHARED_COOLDOWN_BINANCE' };
      if (rate.binanceBackoffUntilMs > nowMs) return { ok: false, reason: rate.lastReason || 'BINANCE_BACKOFF' };
      if (rate.binanceUsedWeight1m !== null && nowMs - rate.binanceWeightAtMs < 60_000 && rate.binanceUsedWeight1m >= binanceWeightCap) {
        return { ok: false, reason: `BINANCE_WEIGHT_${rate.binanceUsedWeight1m}` };
      }
    } else if (venue === 'MEXC') {
      if (coolingDownFn('mexc', nowMs)) return { ok: false, reason: 'SHARED_COOLDOWN_MEXC' };
      if (rate.mexcBackoffUntilMs > nowMs) return { ok: false, reason: rate.lastReason || 'MEXC_BACKOFF' };
    }
    return { ok: true, reason: null };
  };

  async function maybeCheckDisk(nowMs) {
    if (!outDir || (lastDiskCheckMs && nowMs - lastDiskCheckMs < 5 * 60_000)) return;
    lastDiskCheckMs = nowMs;
    try {
      await fs.mkdir(outDir, { recursive: true });
      const st = await statfsFn(outDir);
      const free = Number(st?.bavail) * Number(st?.bsize);
      if (Number.isFinite(free) && free < minFreeBytes) {
        diskLowSpaceWarning = true;
        stats.diskLowWarnings++;
        warnFn(`[followup v4_1] LOW DISK SPACE: ${(free / 1024 ** 3).toFixed(2)} GiB free (< ${(minFreeBytes / 1024 ** 3).toFixed(2)} GiB). No data deleted.`);
      } else {
        diskLowSpaceWarning = false;
      }
    } catch { /* non-fatal */ }
  }

  async function runBatch(rawTickets, { existingBarsByVenueSym = {}, nowMs = Date.now(), signal = null } = {}) {
    if (!httpFetch) {
      throw new Error('LIVE_NETWORK_DISABLED: pass offline fetchImpl fixture or Dot-approved allowNetwork=true');
    }
    const tickets = deduplicateWatchTickets(rawTickets);
    const targetCloseTs = Math.floor(nowMs / M1) * M1; // latest strictly closed 1m close
    const results = [];
    let bnCount = 0, mxCount = 0;

    for (const tk of tickets) {
      if (signal?.aborted) {
        stats.abortedDeadline++;
        results.push({ key: tk.key, venue: tk.venue, symbol: tk.symbol, status: 'ABORTED_BATCH_DEADLINE', bars1m: [], settlements: [], markBars1m: [], coverageComplete: false });
        continue;
      }
      // 1. ZERO proxy for GATE / OKX / unsupported venues
      if (tk.venue !== 'BINANCE' && tk.venue !== 'MEXC') {
        stats.skippedUnmappedVenue++;
        results.push({ key: tk.key, venue: tk.venue, symbol: tk.symbol, telemetryVenue: null, status: `${tk.venue}_UNAVAILABLE_FROM_HOST`, bars1m: [], settlements: [], markBars1m: [], coverageComplete: false });
        continue;
      }
      // 2. Reuse existing same-venue snapshot bars FIRST (zero extra API call when contiguous!)
      const fromOpenTs = Math.ceil(tk.earliestEntryTs / M1) * M1;
      const existing = existingBarsByVenueSym[tk.key] || [];
      if (!tk.needFunding && hasCurrentContiguousBars(existing, fromOpenTs, targetCloseTs)) {
        stats.reusedExistingSnapshot++;
        results.push({ key: tk.key, venue: tk.venue, symbol: tk.symbol, telemetryVenue: tk.venue, status: 'REUSED_EXISTING_SNAPSHOT', bars1m: [], settlements: [], markBars1m: [], coverageComplete: true });
        continue;
      }
      // 3. Per-venue ticket cap
      if (tk.venue === 'BINANCE' && bnCount >= binanceMaxPerCycle) {
        stats.capTruncated++;
        results.push({ key: tk.key, venue: tk.venue, symbol: tk.symbol, status: 'CAP_TRUNCATED', bars1m: [], settlements: [], markBars1m: [], coverageComplete: false });
        continue;
      }
      if (tk.venue === 'MEXC' && mxCount >= mexcMaxPerCycle) {
        stats.capTruncated++;
        results.push({ key: tk.key, venue: tk.venue, symbol: tk.symbol, status: 'CAP_TRUNCATED', bars1m: [], settlements: [], markBars1m: [], coverageComplete: false });
        continue;
      }
      // 4. Rate guard
      const g = guardAllows(tk.venue, nowMs);
      if (!g.ok) {
        stats.skippedRateGuard++;
        results.push({ key: tk.key, venue: tk.venue, symbol: tk.symbol, status: `SKIPPED_RATE_GUARD:${g.reason}`, bars1m: [], settlements: [], markBars1m: [], coverageComplete: false });
        continue;
      }

      const reqSig = signal ? AbortSignal.any([signal, AbortSignal.timeout(perReqTimeoutMs)]) : AbortSignal.timeout(perReqTimeoutMs);
      const out = { key: tk.key, venue: tk.venue, symbol: tk.symbol, telemetryVenue: tk.venue, observedWallMs: nowMs, status: 'ERR_UNKNOWN', bars1m: [], settlements: [], markBars1m: [], coverageComplete: false, arms: tk.arms };
      try {
        if (tk.venue === 'BINANCE') {
          bnCount++; stats.polledBinance++;
          const startMs = Math.max(fromOpenTs, targetCloseTs - 60 * M1);
          stats.httpCalls++;
          const kR = await httpFetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${tk.symbol}&interval=1m&startTime=${startMs}&endTime=${targetCloseTs}&limit=65`, { signal: reqSig });
          observeHeaders('BINANCE', kR, nowMs);
          if (kR?.ok) {
            const arr = await kR.json();
            if (Array.isArray(arr)) {
              out.bars1m = arr
                .filter((b) => Array.isArray(b) && Number(b[0]) + M1 <= nowMs)
                .map((b) => ({ bar1mOpenTs: Number(b[0]), bar1mCloseTs: Number(b[0]) + M1, open: num(b[1]), high: num(b[2]), low: num(b[3]), close: num(b[4]), volume: num(b[5]) ?? 0 }))
                .filter((b) => b.open !== null && b.high !== null && b.low !== null && b.close !== null)
                .sort((a, b) => a.bar1mOpenTs - b.bar1mOpenTs);
              out.status = out.bars1m.length ? 'OK_SAME_VENUE' : 'EMPTY_CLOSED_BARS';
              out.coverageComplete = out.bars1m.length > 0;
            }
          } else {
            out.status = `ERR_HTTP_${kR?.status ?? 'NET'}`;
          }
          if (tk.needFunding && !signal?.aborted && guardAllows('BINANCE', nowMs).ok) {
            stats.fundingPolled++;
            stats.httpCalls += 2;
            const [fR, mR] = await Promise.all([
              httpFetch(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${tk.symbol}&startTime=${tk.earliestEntryTs}&endTime=${targetCloseTs}&limit=100`, { signal: reqSig }),
              httpFetch(`https://fapi.binance.com/fapi/v1/markPriceKlines?symbol=${tk.symbol}&interval=1m&startTime=${startMs}&endTime=${targetCloseTs}&limit=65`, { signal: reqSig }),
            ]);
            observeHeaders('BINANCE', fR, nowMs);
            observeHeaders('BINANCE', mR, nowMs);
            if (fR?.ok) {
              const fa = await fR.json();
              if (Array.isArray(fa)) {
                out.settlements = fa.map((x) => ({ fundingTime: Number(x.fundingTime), fundingRate: Number(x.fundingRate), markPrice: num(x.markPrice), source: 'BINANCE_FUNDING_RATE_API' }));
                out.fundingCoverageComplete = fa.length < 100;
              }
            }
            if (mR?.ok) {
              const ma = await mR.json();
              if (Array.isArray(ma)) {
                out.markBars1m = ma.filter((b) => Array.isArray(b) && Number(b[0]) + M1 <= nowMs).map((b) => ({ bar1mOpenTs: Number(b[0]), open: num(b[1]), high: num(b[2]), low: num(b[3]), close: num(b[4]) }));
              }
            }
          }
        } else if (tk.venue === 'MEXC') {
          mxCount++; stats.polledMexc++;
          const contract = tk.symbol.endsWith('USDT') ? `${tk.symbol.slice(0, -4)}_USDT` : tk.symbol;
          const startSec = Math.floor(Math.max(fromOpenTs, targetCloseTs - 60 * M1) / 1000);
          const endSec = Math.floor(targetCloseTs / 1000);
          stats.httpCalls++;
          const kR = await httpFetch(`https://contract.mexc.com/api/v1/contract/kline/${contract}?interval=Min1&start=${startSec}&end=${endSec}`, { signal: reqSig });
          observeHeaders('MEXC', kR, nowMs);
          if (kR?.ok) {
            const payload = await kR.json();
            const d = payload?.data;
            if (payload?.success !== false && Array.isArray(d?.time) && d.time.length) {
              for (let i = 0; i < d.time.length; i++) {
                const ot = num(d.time[i]) * 1000;
                const o = num(d.open?.[i]), h = num(d.high?.[i]), l = num(d.low?.[i]), c = num(d.close?.[i]);
                if (!Number.isFinite(ot) || o === null || h === null || l === null || c === null) continue;
                if (ot + M1 <= nowMs) out.bars1m.push({ bar1mOpenTs: ot, bar1mCloseTs: ot + M1, open: o, high: h, low: l, close: c, volume: num(d.vol?.[i]) ?? 0 });
              }
              out.bars1m.sort((a, b) => a.bar1mOpenTs - b.bar1mOpenTs);
              out.status = out.bars1m.length ? 'OK_SAME_VENUE' : 'EMPTY_CLOSED_BARS';
              out.coverageComplete = out.bars1m.length > 0;
            } else {
              out.status = 'EMPTY_OR_UNLISTED';
            }
          } else {
            out.status = `ERR_HTTP_${kR?.status ?? 'NET'}`;
          }
          if (tk.needFunding && !signal?.aborted && guardAllows('MEXC', nowMs).ok) {
            stats.fundingPolled++;
            stats.httpCalls++;
            const fR = await httpFetch(`https://contract.mexc.com/api/v1/contract/funding_rate/history?symbol=${contract}&page_num=1&page_size=50`, { signal: reqSig });
            observeHeaders('MEXC', fR, nowMs);
            if (fR?.ok) {
              const fd = await fR.json();
              const list = fd?.data?.resultList;
              if (fd?.success !== false && Array.isArray(list)) {
                out.settlements = list.map((x) => ({ fundingTime: Number(x.settleTime), fundingRate: Number(x.fundingRate), markPrice: null, source: 'MEXC_FUNDING_HISTORY_FIXTURE' }));
                const oldest = list.length ? Math.min(...list.map((x) => Number(x.settleTime))) : Infinity;
                out.fundingCoverageComplete = oldest <= tk.earliestEntryTs || list.length < 50;
              }
            }
          }
        }
      } catch (e) {
        out.status = signal?.aborted ? 'ABORTED_BATCH_DEADLINE' : `ERR_${e?.code || e?.name || 'FETCH'}`;
      }
      results.push(out);
    }

    if (outDir && results.length) {
      await maybeCheckDisk(nowMs);
      await fs.mkdir(outDir, { recursive: true });
      const day = new Date(nowMs).toISOString().slice(0, 10);
      const line = `${JSON.stringify({ v: '4.1', type: 'FOLLOWUP_BATCH', observedWallMs: nowMs, results })}\n`;
      await fs.appendFile(path.join(outDir, `${day}.followup.jsonl.gz`), zlib.gzipSync(line));
    }
    return results;
  }

  return {
    dispatch(rawTickets = [], opts = {}) {
      if (inFlight) {
        stats.skippedInFlight++;
        return { accepted: false, status: 'SKIPPED_IN_FLIGHT', timedOutActive: activeTimedOut };
      }
      const mySeq = ++seq;
      const abortCtrl = new AbortController();
      let timedOut = false;
      inFlight = true;
      activeTimedOut = false;
      stats.cycles++;
      const timer = setTimeout(() => {
        if (seq !== mySeq || !inFlight || timedOut) return;
        timedOut = true;
        activeTimedOut = true;
        stats.timedOut++;
        abortCtrl.abort(Object.assign(new Error('FOLLOWUP_HARD_TIMEOUT'), { code: 'HARD_TIMEOUT' }));
      }, hardDeadlineMs);

      const work = Promise.resolve().then(() => runBatch(rawTickets, { ...opts, signal: abortCtrl.signal }));
      activePromise = work
        .then((res) => { if (timedOut) stats.lateSettled++; else stats.completed++; return res; })
        .catch(() => { if (timedOut) stats.lateSettled++; return []; })
        .finally(() => {
          clearTimeout(timer);
          if (seq === mySeq) { inFlight = false; activeTimedOut = false; }
        });
      return { accepted: true, status: 'DISPATCHED', uniqueTickets: deduplicateWatchTickets(rawTickets).length };
    },
    async waitIdle() { return activePromise ? await activePromise : []; },
    getState() { return { inFlight, activeTimedOut, diskLowSpaceWarning, stats: { ...stats }, rate: { ...rate } }; },
  };
}
