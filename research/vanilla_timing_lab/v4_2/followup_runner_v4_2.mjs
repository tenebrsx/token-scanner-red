/**
 * followup_runner_v4_2.mjs — Single-Instance Incremental Follow-Up Orchestrator (v4_2)
 *
 * NOT LAUNCHED / NO LIVE NETWORK BY DEFAULT (`allowNetwork=false`, CLI requires `--allow-network-reviewed`).
 * Fixes v4_1 Blocker 3 & Blocker 4:
 *   - Atomic `wx` PID lockfile (single-instance, stale-PID safe, clean signal release).
 *   - Incremental byte cursors on observer `events.jsonl` AND `v2_2_sync.jsonl.gz` (NO full replay!).
 *   - Tracks BOTH open/pending tickets AND already-closed positions missing verified funding
 *     (`pendingFundingTickets`, retained up to 24h post-close).
 *   - Deduplicates across ALL arms by `(venue, symbol)`.
 *   - Reuses already-recorded same-venue closed 1m bars first (zero duplicate polls!).
 *   - Enforces hard TOTAL HTTP request cap per cycle (`maxTotalRequestsPerCycle`, default 32),
 *     counting **3 requests per Binance ticket on settlement** (`klines` + `fundingRate` + `markPriceKlines`).
 *   - Emits interval-specific `fundingCoverageRanges: [[startMs, endMs]]` (MEXC missing mark stays unverified!).
 *   - Batch AbortController + lock held until settle; passive cooldown + weight >= 1500 guard;
 *     ZERO proxy for GATE/OKX; non-destructive 5 GiB `fs.statfs` warning.
 */
import fs from 'node:fs/promises';
import { existsSync, openSync, closeSync, writeSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const M1 = 60_000, HOUR = 3_600_000;
const FIVE_GIB = 5 * 1024 ** 3;
const RFC1952_MAGIC = Buffer.from([0x1f, 0x8b, 0x08]);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Exact incremental RFC-1952 multi-member gzip reader from `byteOffset`.
 * Never advances past a truncated trailing member!
 */
export async function readGzipIncremental(fp, byteOffset = 0, prevInode = null) {
  const st = await fs.stat(fp);
  const inode = String(st.ino);
  const start = prevInode && prevInode !== inode || st.size < byteOffset ? 0 : byteOffset;
  if (st.size <= start) return { records: [], byteOffset: start, inode, truncated: false, bytesRead: 0 };

  const fh = await fs.open(fp, 'r');
  let buf;
  try {
    const len = st.size - start;
    buf = Buffer.allocUnsafe(len);
    const { bytesRead } = await fh.read(buf, 0, len, start);
    buf = buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }

  const records = [];
  let off = 0, truncated = false;
  while (off < buf.length) {
    try {
      const txt = zlib.gunzipSync(buf.subarray(off)).toString('utf8');
      for (const l of txt.split('\n')) { const t = l.trim(); if (t) { try { records.push(JSON.parse(t)); } catch { /* skip malformed line */ } } }
      off = buf.length;
      break;
    } catch {
      let cand = buf.indexOf(RFC1952_MAGIC, off + 10);
      let ok = false;
      while (cand >= 0) {
        try {
          const txt = zlib.gunzipSync(buf.subarray(off, cand)).toString('utf8');
          for (const l of txt.split('\n')) { const t = l.trim(); if (t) { try { records.push(JSON.parse(t)); } catch { /* skip malformed line */ } } }
          off = cand; ok = true; break;
        } catch { cand = buf.indexOf(RFC1952_MAGIC, cand + 1); }
      }
      if (!ok) { truncated = true; break; }
    }
  }
  return { records, byteOffset: start + off, inode, truncated, bytesRead: off };
}

async function readJsonlIncremental(fp, byteOffset = 0, prevInode = null) {
  if (!existsSync(fp)) return { records: [], byteOffset: 0, inode: null, bytesRead: 0 };
  const st = await fs.stat(fp);
  const inode = String(st.ino);
  const start = prevInode && prevInode !== inode || st.size < byteOffset ? 0 : byteOffset;
  if (st.size <= start) return { records: [], byteOffset: start, inode, bytesRead: 0 };

  const fh = await fs.open(fp, 'r');
  let buf;
  try {
    const len = st.size - start;
    buf = Buffer.allocUnsafe(len);
    const { bytesRead } = await fh.read(buf, 0, len, start);
    buf = buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
  const lastNl = buf.lastIndexOf(0x0a); // only advance through complete '\n'-terminated lines!
  if (lastNl < 0) return { records: [], byteOffset: start, inode, bytesRead: 0 };
  const txt = buf.subarray(0, lastNl).toString('utf8');
  const records = [];
  for (const l of txt.split('\n')) {
    const t = l.trim();
    if (!t) continue;
    try { records.push(JSON.parse(t)); } catch { /* ignore partial/bad line */ }
  }
  return { records, byteOffset: start + lastNl + 1, inode, bytesRead: lastNl + 1 };
}

function isPidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

export function acquireSingleInstanceLock(lockFp) {
  try {
    const fd = openSync(lockFp, 'wx');
    writeSync(fd, `${process.pid}\n`);
    closeSync(fd);
    return () => { try { unlinkSync(lockFp); } catch { /* ignore */ } };
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const raw = fs.readFile(lockFp, 'utf8');
    throw Object.assign(new Error(`LOCK_EXISTS:${lockFp}`), { code: 'LOCK_EXISTS', rawPromise: raw });
  }
}

export async function acquireSingleInstanceLockAsync(lockFp) {
  await fs.mkdir(path.dirname(lockFp), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lockFp, 'wx');
      writeSync(fd, `${process.pid}\n`);
      closeSync(fd);
      return () => { try { unlinkSync(lockFp); } catch { /* ignore */ } };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let existingPid = NaN;
      try { existingPid = Number((await fs.readFile(lockFp, 'utf8')).trim()); } catch { /* stale */ }
      if (Number.isInteger(existingPid) && existingPid > 0 && isPidAlive(existingPid)) {
        throw Object.assign(new Error(`ALREADY_RUNNING_PID_${existingPid}`), { code: 'ALREADY_RUNNING', pid: existingPid });
      }
      // Dead PID stale lock -> safely remove & retry once
      await fs.unlink(lockFp).catch(() => {});
    }
  }
  throw new Error(`FAILED_LOCK:${lockFp}`);
}

function hasContiguousBars(bars, fromOpenTs, targetCloseTs) {
  if (!Array.isArray(bars) || !bars.length || targetCloseTs <= fromOpenTs) return false;
  const set = new Set(bars.map((b) => Number(b.bar1mOpenTs)));
  for (let t = fromOpenTs; t + M1 <= targetCloseTs; t += M1) if (!set.has(t)) return false;
  return true;
}

export function createFollowupRunner({
  observerEventsFp,
  syncTapeDir = null,
  outDir,
  stateDir,
  fetchImpl = null,
  allowNetwork = false,
  coolingDownFn = () => false,
  statfsFn = (d) => fs.statfs(d),
  warnFn = (m) => console.warn(m),
  maxTotalRequestsPerCycle = 32,
  binanceMaxTicketsPerCycle = 16,
  mexcMaxTicketsPerCycle = 24,
  binanceWeightCap = 1500,
  perReqTimeoutMs = 4000,
  hardDeadlineMs = 20_000,
  postCloseFundingRetentionMs = 24 * HOUR,
  minFreeBytes = FIVE_GIB,
} = {}) {
  const httpFetch = typeof fetchImpl === 'function' ? fetchImpl : (allowNetwork ? fetch : null);
  let inFlight = false, activeTimedOut = false, seq = 0, activePromise = null;
  let lastDiskCheckMs = 0;

  const ckptFp = path.join(stateDir, 'followup_checkpoint.json');
  const parseRetry = (res, fb) => {
    const s = Number(res?.headers?.get?.('retry-after'));
    return Number.isFinite(s) && s > 0 ? Math.min(300_000, Math.max(5_000, Math.round(s * 1000))) : fb;
  };

  async function loadCkpt() {
    if (!existsSync(ckptFp)) {
      return {
        eventsCursor: { byteOffset: 0, inode: null },
        syncCursors: {},
        openTickets: {},            // tradeKey -> { venue, symbol, arm, entryTs, deadlineTs, needBars, needFunding, closedAtTs, lastBookCheck }
        pendingFundingTickets: {},  // tradeKey -> { venue, symbol, arm, entryTs, exitTs, closedAtTs }
        recordedBars: {},           // venue::symbol -> [{ bar1mOpenTs, bar1mCloseTs, open, high, low, close }]
        rate: { binanceUsedWeight1m: null, binanceWeightAtMs: 0, binanceBackoffUntilMs: 0, mexcBackoffUntilMs: 0, lastReason: null },
        stats: { ticks: 0, httpCalls: 0, reusedSnapshot: 0, cappedByTotalReq: 0, cappedByVenue: 0, skippedRateGuard: 0, skippedUnmapped: 0, skippedInFlight: 0, abortedDeadline: 0, timedOut: 0, lateSettled: 0, fundingPollsClosed: 0, diskLowWarnings: 0 },
      };
    }
    return JSON.parse(await fs.readFile(ckptFp, 'utf8'));
  }

  async function saveCkpt(ck) {
    await fs.mkdir(stateDir, { recursive: true });
    const tmp = `${ckptFp}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(ck));
    await fs.rename(tmp, ckptFp);
  }

  function observeHeaders(ck, venue, res, nowMs) {
    if (!res) return;
    if (venue === 'BINANCE') {
      const w = num(res.headers?.get?.('x-mbx-used-weight-1m'));
      if (w !== null) {
        ck.rate.binanceUsedWeight1m = w; ck.rate.binanceWeightAtMs = nowMs;
        if (w >= binanceWeightCap) {
          ck.rate.binanceBackoffUntilMs = Math.max(ck.rate.binanceBackoffUntilMs, nowMs + 30_000);
          ck.rate.lastReason = `BINANCE_WEIGHT_${w}`;
        }
      }
      if (res.status === 429 || res.status === 418) {
        ck.rate.binanceBackoffUntilMs = Math.max(ck.rate.binanceBackoffUntilMs, nowMs + parseRetry(res, 60_000));
        ck.rate.lastReason = `BINANCE_HTTP_${res.status}`;
      }
    } else if (venue === 'MEXC' && (res.status === 429 || res.status >= 500)) {
      ck.rate.mexcBackoffUntilMs = Math.max(ck.rate.mexcBackoffUntilMs, nowMs + parseRetry(res, 30_000));
      ck.rate.lastReason = `MEXC_HTTP_${res.status}`;
    }
  }

  function venueAllowed(ck, venue, nowMs) {
    if (venue === 'BINANCE') {
      if (coolingDownFn('binance', nowMs)) return { ok: false, reason: 'SHARED_COOLDOWN_BINANCE' };
      if (ck.rate.binanceBackoffUntilMs > nowMs) return { ok: false, reason: ck.rate.lastReason || 'BINANCE_BACKOFF' };
      if (ck.rate.binanceUsedWeight1m !== null && nowMs - ck.rate.binanceWeightAtMs < 60_000 && ck.rate.binanceUsedWeight1m >= binanceWeightCap) {
        return { ok: false, reason: `BINANCE_WEIGHT_${ck.rate.binanceUsedWeight1m}` };
      }
    } else if (venue === 'MEXC') {
      if (coolingDownFn('mexc', nowMs)) return { ok: false, reason: 'SHARED_COOLDOWN_MEXC' };
      if (ck.rate.mexcBackoffUntilMs > nowMs) return { ok: false, reason: ck.rate.lastReason || 'MEXC_BACKOFF' };
    }
    return { ok: true, reason: null };
  }

  async function ingestDelta(ck, nowMs) {
    // 1. Incremental read of observer events.jsonl (no full replay!)
    if (observerEventsFp && existsSync(observerEventsFp)) {
      const ev = await readJsonlIncremental(observerEventsFp, ck.eventsCursor.byteOffset, ck.eventsCursor.inode);
      ck.eventsCursor = { byteOffset: ev.byteOffset, inode: ev.inode };
      for (const e of ev.records) {
        const key = `${e.arm}|${e.venue}|${e.sym}|${e.sigTs}`;
        if (e.kind === 'SIGNAL_PENDING_FILL' || e.kind === 'EXEC_FILL') {
          const entryTs = Number(e.entryTs || e.sigTs);
          ck.openTickets[key] = {
            venue: String(e.venue).toUpperCase(), symbol: e.sym, arm: e.arm,
            entryTs, deadlineTs: entryTs + 8 * HOUR, needBars: true, needFunding: false,
            bookSourceVenue: e.bookSourceVenue || null, bookAgeMs: e.bookAgeMs ?? null,
          };
        } else if (e.kind === 'EXEC_CLOSE') {
          delete ck.openTickets[key];
          if (!e.censored && !e.fundingVerified) {
            ck.pendingFundingTickets[key] = {
              venue: String(e.venue).toUpperCase(), symbol: e.sym, arm: e.arm,
              entryTs: Number(e.entryTs), exitTs: Number(e.exitTs), closedAtTs: nowMs,
            };
          }
        } else if (e.kind === 'FUNDING_RECONCILED' && e.verified) {
          delete ck.pendingFundingTickets[key];
        }
      }
    }
    // Prune expired post-close funding tickets (>24h)
    for (const [k, t] of Object.entries(ck.pendingFundingTickets)) {
      if (nowMs - t.closedAtTs > postCloseFundingRetentionMs) delete ck.pendingFundingTickets[k];
    }
    // 2. Incremental read of recorded v2_2_sync.jsonl.gz same-venue bars (zero duplicate replay!)
    if (syncTapeDir && existsSync(syncTapeDir)) {
      const names = (await fs.readdir(syncTapeDir)).filter((f) => f.endsWith('.v2_2_sync.jsonl.gz')).sort();
      for (const n of names) {
        const fp = path.join(syncTapeDir, n);
        const prev = ck.syncCursors[n] || { byteOffset: 0, inode: null };
        const rd = await readGzipIncremental(fp, prev.byteOffset, prev.inode);
        ck.syncCursors[n] = { byteOffset: rd.byteOffset, inode: rd.inode };
        for (const evt of rd.records) {
          if (evt?.type !== 'OPEN_POS_TELEMETRY') continue;
          for (const row of evt.openPosTelemetry || []) {
            const tv = String(row.tradeVenue || '').toUpperCase();
            if (!row.telemetryVenue || row.telemetryVenue.toUpperCase() !== tv || row.status !== 'OK_SAME_VENUE') continue;
            const vk = `${tv}::${row.symbol}`;
            const arr = ck.recordedBars[vk] || [];
            const seen = new Set(arr.map((b) => b.bar1mOpenTs));
            for (const b of row.bars1m || []) if (!seen.has(b.bar1mOpenTs)) { arr.push(b); seen.add(b.bar1mOpenTs); }
            arr.sort((a, b) => a.bar1mOpenTs - b.bar1mOpenTs);
            ck.recordedBars[vk] = arr.slice(-900);
          }
        }
      }
    }
  }

  function buildDedupedTargets(ck) {
    const map = new Map();
    const add = (tk, isFundingOnly) => {
      const vk = `${tk.venue}::${tk.symbol}`;
      const cur = map.get(vk);
      const entryTs = tk.entryTs;
      const endTs = isFundingOnly ? tk.exitTs : tk.deadlineTs;
      if (!cur) {
        map.set(vk, { key: vk, venue: tk.venue, symbol: tk.symbol, earliestEntryTs: entryTs, latestEndTs: endTs, needBars: !isFundingOnly, needFunding: isFundingOnly, arms: [tk.arm] });
      } else {
        cur.earliestEntryTs = Math.min(cur.earliestEntryTs, entryTs);
        cur.latestEndTs = Math.max(cur.latestEndTs, endTs);
        cur.needBars = cur.needBars || !isFundingOnly;
        cur.needFunding = cur.needFunding || isFundingOnly;
        if (!cur.arms.includes(tk.arm)) cur.arms.push(tk.arm);
      }
    };
    for (const tk of Object.values(ck.openTickets)) add(tk, false);
    for (const tk of Object.values(ck.pendingFundingTickets)) add(tk, true);
    return [...map.values()];
  }

  async function runTick(nowMs, signal) {
    if (!httpFetch) throw new Error('LIVE_NETWORK_DISABLED: pass fetchImpl fixture or Dot-approved allowNetwork=true');
    const ck = await loadCkpt();
    ck.stats.ticks++;
    await ingestDelta(ck, nowMs);
    const targets = buildDedupedTargets(ck);
    const targetCloseTs = Math.floor(nowMs / M1) * M1;
    let totalReqs = 0, bnTickets = 0, mxTickets = 0;
    const results = [];

    for (const tg of targets) {
      if (signal?.aborted) {
        ck.stats.abortedDeadline++;
        results.push({ key: tg.key, venue: tg.venue, symbol: tg.symbol, status: 'ABORTED_BATCH_DEADLINE', bars1m: [], settlements: [], markBars1m: [], fundingCoverageRanges: [] });
        continue;
      }
      // Hard zero proxy for GATE/OKX/unsupported
      if (tg.venue !== 'BINANCE' && tg.venue !== 'MEXC') {
        ck.stats.skippedUnmapped++;
        results.push({ key: tg.key, venue: tg.venue, symbol: tg.symbol, telemetryVenue: null, status: `${tg.venue}_UNAVAILABLE_FROM_HOST`, bars1m: [], settlements: [], markBars1m: [], fundingCoverageRanges: [] });
        continue;
      }
      const fromOpenTs = Math.ceil(tg.earliestEntryTs / M1) * M1;
      const barsAlreadyOk = !tg.needBars || hasContiguousBars(ck.recordedBars[tg.key], fromOpenTs, targetCloseTs);
      if (barsAlreadyOk && !tg.needFunding) {
        ck.stats.reusedSnapshot++;
        results.push({ key: tg.key, venue: tg.venue, symbol: tg.symbol, telemetryVenue: tg.venue, status: 'REUSED_EXISTING_SNAPSHOT', bars1m: [], settlements: [], markBars1m: [], fundingCoverageRanges: [] });
        continue;
      }
      // Exact request cost: Binance = 1 (klines) + 2 on settlement (fundingRate + markPriceKlines) = 3 total!
      const estReqs = tg.venue === 'BINANCE'
        ? ((barsAlreadyOk ? 0 : 1) + (tg.needFunding ? 2 : 0))
        : ((barsAlreadyOk ? 0 : 1) + (tg.needFunding ? 1 : 0));
      if (totalReqs + estReqs > maxTotalRequestsPerCycle) {
        ck.stats.cappedByTotalReq++;
        results.push({ key: tg.key, venue: tg.venue, symbol: tg.symbol, status: 'CAP_TRUNCATED_REQUEST_BUDGET', estReqs, remainingReqs: maxTotalRequestsPerCycle - totalReqs, bars1m: [], settlements: [], markBars1m: [], fundingCoverageRanges: [] });
        continue;
      }
      if ((tg.venue === 'BINANCE' && bnTickets >= binanceMaxTicketsPerCycle) || (tg.venue === 'MEXC' && mxTickets >= mexcMaxTicketsPerCycle)) {
        ck.stats.cappedByVenue++;
        results.push({ key: tg.key, venue: tg.venue, symbol: tg.symbol, status: 'CAP_TRUNCATED_VENUE', bars1m: [], settlements: [], markBars1m: [], fundingCoverageRanges: [] });
        continue;
      }
      const g = venueAllowed(ck, tg.venue, nowMs);
      if (!g.ok) {
        ck.stats.skippedRateGuard++;
        results.push({ key: tg.key, venue: tg.venue, symbol: tg.symbol, status: `SKIPPED_RATE_GUARD:${g.reason}`, bars1m: [], settlements: [], markBars1m: [], fundingCoverageRanges: [] });
        continue;
      }

      const reqSig = signal ? AbortSignal.any([signal, AbortSignal.timeout(perReqTimeoutMs)]) : AbortSignal.timeout(perReqTimeoutMs);
      const out = { key: tg.key, venue: tg.venue, symbol: tg.symbol, telemetryVenue: tg.venue, observedWallMs: nowMs, status: 'OK_SAME_VENUE', bars1m: [], settlements: [], markBars1m: [], fundingCoverageRanges: [], arms: tg.arms };
      try {
        if (tg.venue === 'BINANCE') {
          bnTickets++;
          const startMs = Math.max(fromOpenTs, targetCloseTs - 60 * M1);
          if (!barsAlreadyOk) {
            totalReqs++; ck.stats.httpCalls++;
            const kR = await httpFetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${tg.symbol}&interval=1m&startTime=${startMs}&endTime=${targetCloseTs}&limit=65`, { signal: reqSig });
            observeHeaders(ck, 'BINANCE', kR, nowMs);
            if (kR?.ok) {
              const arr = await kR.json();
              if (Array.isArray(arr)) {
                out.bars1m = arr.filter((b) => Array.isArray(b) && Number(b[0]) + M1 <= nowMs).map((b) => ({ bar1mOpenTs: Number(b[0]), bar1mCloseTs: Number(b[0]) + M1, open: num(b[1]), high: num(b[2]), low: num(b[3]), close: num(b[4]), volume: num(b[5]) ?? 0, availableAtMs: nowMs }));
              }
            } else { out.status = `ERR_HTTP_${kR?.status ?? 'NET'}`; }
          }
          if (tg.needFunding && !signal?.aborted && venueAllowed(ck, 'BINANCE', nowMs).ok) {
            ck.stats.fundingPollsClosed++;
            totalReqs += 2; ck.stats.httpCalls += 2;
            const fStart = tg.earliestEntryTs, fEnd = Math.min(targetCloseTs, tg.latestEndTs);
            const [fR, mR] = await Promise.all([
              httpFetch(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${tg.symbol}&startTime=${fStart}&endTime=${fEnd}&limit=100`, { signal: reqSig }),
              httpFetch(`https://fapi.binance.com/fapi/v1/markPriceKlines?symbol=${tg.symbol}&interval=1m&startTime=${Math.max(fStart, fEnd - 60 * M1)}&endTime=${fEnd}&limit=65`, { signal: reqSig }),
            ]);
            observeHeaders(ck, 'BINANCE', fR, nowMs);
            observeHeaders(ck, 'BINANCE', mR, nowMs);
            if (fR?.ok) {
              const fa = await fR.json();
              if (Array.isArray(fa)) {
                out.settlements = fa.map((x) => ({ fundingTime: Number(x.fundingTime), fundingRate: Number(x.fundingRate), markPrice: num(x.markPrice), source: 'BINANCE_FUNDING_RATE_API', availableAtMs: nowMs }));
                if (fa.length < 100) out.fundingCoverageRanges.push([fStart, fEnd, nowMs]);
              }
            }
            if (mR?.ok) {
              const ma = await mR.json();
              if (Array.isArray(ma)) out.markBars1m = ma.filter((b) => Array.isArray(b) && Number(b[0]) + M1 <= nowMs).map((b) => ({ bar1mOpenTs: Number(b[0]), open: num(b[1]), high: num(b[2]), low: num(b[3]), close: num(b[4]), availableAtMs: nowMs }));
            }
          }
        } else if (tg.venue === 'MEXC') {
          mxTickets++;
          const contract = tg.symbol.endsWith('USDT') ? `${tg.symbol.slice(0, -4)}_USDT` : tg.symbol;
          const startSec = Math.floor(Math.max(fromOpenTs, targetCloseTs - 60 * M1) / 1000);
          const endSec = Math.floor(targetCloseTs / 1000);
          if (!barsAlreadyOk) {
            totalReqs++; ck.stats.httpCalls++;
            const kR = await httpFetch(`https://contract.mexc.com/api/v1/contract/kline/${contract}?interval=Min1&start=${startSec}&end=${endSec}`, { signal: reqSig });
            observeHeaders(ck, 'MEXC', kR, nowMs);
            if (kR?.ok) {
              const pd = await kR.json(); const d = pd?.data;
              if (pd?.success !== false && Array.isArray(d?.time)) {
                for (let i = 0; i < d.time.length; i++) {
                  const ot = num(d.time[i]) * 1000, o = num(d.open?.[i]), h = num(d.high?.[i]), l = num(d.low?.[i]), c = num(d.close?.[i]);
                  if (Number.isFinite(ot) && o !== null && h !== null && l !== null && c !== null && ot + M1 <= nowMs) {
                    out.bars1m.push({ bar1mOpenTs: ot, bar1mCloseTs: ot + M1, open: o, high: h, low: l, close: c, volume: num(d.vol?.[i]) ?? 0, availableAtMs: nowMs });
                  }
                }
              }
            } else { out.status = `ERR_HTTP_${kR?.status ?? 'NET'}`; }
          }
          if (tg.needFunding && !signal?.aborted && venueAllowed(ck, 'MEXC', nowMs).ok) {
            ck.stats.fundingPollsClosed++;
            totalReqs++; ck.stats.httpCalls++;
            const fStart = tg.earliestEntryTs, fEnd = Math.min(targetCloseTs, tg.latestEndTs);
            const fR = await httpFetch(`https://contract.mexc.com/api/v1/contract/funding_rate/history?symbol=${contract}&page_num=1&page_size=50`, { signal: reqSig });
            observeHeaders(ck, 'MEXC', fR, nowMs);
            if (fR?.ok) {
              const fd = await fR.json(); const list = fd?.data?.resultList;
              if (fd?.success !== false && Array.isArray(list)) {
                // Explicitly preserve markPrice: null (MEXC history returns NO mark price -> stays UNVERIFIED_MISSING_MARK!)
                out.settlements = list.map((x) => ({ fundingTime: Number(x.settleTime), fundingRate: Number(x.fundingRate), markPrice: null, source: 'MEXC_FUNDING_HISTORY', availableAtMs: nowMs }));
                const oldest = list.length ? Math.min(...list.map((x) => Number(x.settleTime))) : Infinity;
                if (oldest <= fStart || list.length < 50) out.fundingCoverageRanges.push([fStart, fEnd, nowMs]);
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
      if (!lastDiskCheckMs || nowMs - lastDiskCheckMs >= 5 * 60_000) {
        lastDiskCheckMs = nowMs;
        try {
          await fs.mkdir(outDir, { recursive: true });
          const st = await statfsFn(outDir);
          const free = Number(st?.bavail) * Number(st?.bsize);
          if (Number.isFinite(free) && free < minFreeBytes) {
            ck.stats.diskLowWarnings++;
            warnFn(`[followup v4_2] LOW DISK SPACE: ${(free / 1024 ** 3).toFixed(2)} GiB free (< ${(minFreeBytes / 1024 ** 3).toFixed(2)} GiB). No data deleted.`);
          }
        } catch { /* non-fatal */ }
      }
      await fs.mkdir(outDir, { recursive: true });
      const fp = path.join(outDir, `${new Date(nowMs).toISOString().slice(0, 10)}.followup.jsonl.gz`);
      await fs.appendFile(fp, zlib.gzipSync(`${JSON.stringify({ v: '4.2', type: 'FOLLOWUP_BATCH', observedWallMs: nowMs, totalReqs, results })}\n`));
    }
    await saveCkpt(ck);
    return { totalReqs, results, stats: { ...ck.stats }, openTicketCount: Object.keys(ck.openTickets).length, pendingFundingCount: Object.keys(ck.pendingFundingTickets).length };
  }

  return {
    tickOnce({ nowMs = Date.now() } = {}) {
      if (inFlight) return { accepted: false, status: 'SKIPPED_IN_FLIGHT', timedOutActive: activeTimedOut };
      const mySeq = ++seq;
      const ac = new AbortController();
      let timedOut = false;
      inFlight = true; activeTimedOut = false;
      const timer = setTimeout(() => { if (seq === mySeq && inFlight && !timedOut) { timedOut = true; activeTimedOut = true; ac.abort(Object.assign(new Error('HARD_TIMEOUT'), { code: 'HARD_TIMEOUT' })); } }, hardDeadlineMs);
      activePromise = Promise.resolve().then(() => runTick(nowMs, ac.signal)).finally(() => { clearTimeout(timer); if (seq === mySeq) { inFlight = false; activeTimedOut = false; } });
      return { accepted: true, status: 'DISPATCHED' };
    },
    async waitIdle() { return activePromise ? await activePromise : null; },
    isInFlight: () => inFlight,
  };
}

// Explicit CLI entry point (NOT launched! Refuses network without --allow-network-reviewed!)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
  const allowNetwork = args.includes('--allow-network-reviewed');
  if (!allowNetwork) {
    console.error('REFUSED: followup_runner_v4_2.mjs requires explicit --allow-network-reviewed after Dot approval.');
    process.exit(2);
  }
  const stateDir = get('--state-dir', path.join(__dirname, 'followup_state'));
  const release = await acquireSingleInstanceLockAsync(path.join(stateDir, 'followup.pid'));
  process.on('SIGINT', () => { release(); process.exit(0); });
  process.on('SIGTERM', () => { release(); process.exit(0); });
  try {
    const runner = createFollowupRunner({
      observerEventsFp: get('--events', path.join(__dirname, 'state', 'events.jsonl')),
      syncTapeDir: get('--sync-dir', path.join(os.homedir(), 'token_scanner_cache', 'live_tape_v2_2')),
      outDir: get('--out-dir', path.join(__dirname, 'followup_bars')),
      stateDir,
      allowNetwork: true,
    });
    runner.tickOnce();
    const out = await runner.waitIdle();
    console.log(JSON.stringify(out, null, 2));
  } finally {
    release();
  }
}
