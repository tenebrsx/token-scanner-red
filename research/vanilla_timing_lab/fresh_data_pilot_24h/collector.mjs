#!/usr/bin/env node
/**
 * Isolated 24-hour read-only fresh market data pilot collector.
 * - Writes DISABLED by default unless --enable-writes, --run-dir, and --approval-file (writesEnabled:true) are ALL supplied.
 * - Zero strategy scoring, zero orders, zero API keys, zero proxies, zero launchd/autostart, zero deletions.
 * - Single detached finite process with absolute 24h deadline, <=25,000,000 byte cap (with 500,000B reserved final manifest),
 *   strict host resource guards (disk >10 GiB, mem >=30%, swap >=1 GiB, heap <=128 MB, RSS <=220 MB),
 *   and immediate hard stop (no retry/restart) on HTTP 418/429 or Binance 1m weight >= 1200.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_LIMITS,
  probeHostMac,
  evaluateHostGuards,
  createDeadlineGuard,
  clampTimeoutMs,
  evaluateRateLimitResponse,
  computeBackoffMs,
  acquireLock,
  releaseLock,
  assertWritesAuthorized
} from './lib/guards.mjs';
import {
  BinanceDiffBook,
  OkxDiffBook,
  BybitDiffBook,
  computeBookBands
} from './lib/orderbook.mjs';
import {
  buildEnvelope,
  validateKline1m,
  validateFundingSettle,
  buildUnsupportedRecord,
  BoundedDeduper,
  FlowMinuteAggregator,
  LiquidationThrottler
} from './lib/schema.mjs';
import { PilotStorage, sha256Hex } from './lib/storage.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PREREG_PATH = path.join(__dirname, 'PREREG_PILOT_24H_v1_1.json');

export function parseArgs(argv) {
  const args = {
    enableWrites: false,
    smokeTest: false,
    smokeMs: 12_000,
    runDir: null,
    approvalFile: null,
    preregPath: PREREG_PATH,
    maxElapsedMs: null
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--enable-writes') args.enableWrites = true;
    else if (a === '--smoke-test') args.smokeTest = true;
    else if (a === '--smoke-ms') args.smokeMs = Number(argv[++i] || 12_000);
    else if (a === '--run-dir') args.runDir = argv[++i] || null;
    else if (a === '--approval-file') args.approvalFile = argv[++i] || null;
    else if (a === '--prereg') args.preregPath = argv[++i] || PREREG_PATH;
    else if (a === '--max-elapsed-ms') {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error(`INVALID_MAX_ELAPSED_MS:${val}`);
      }
      args.maxElapsedMs = val;
    }
  }
  return args;
}

function toAstIso(ms) {
  const d = new Date(ms - 4 * 3600_000);
  return d.toISOString().replace('Z', '-04:00');
}

function numOrNull(x) {
  if (x === null || x === undefined || x === '') return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}

function roundPx(x, digits = 10) {
  return Number.isFinite(x) ? Number(x.toPrecision(digits)) : null;
}

function bboTracker() {
  return {
    bidPx: null,
    bidRawQty: null,
    askPx: null,
    askRawQty: null,
    minSpreadBps: null,
    maxSpreadBps: null,
    updatesInMin: 0,
    lastEventTsMs: null,
    lastReceiptWallMs: null,
    lastSeqId: null,
    eventTsSource: null
  };
}

function updateBbo(tr, { bidPx, bidRawQty, askPx, askRawQty, eventTsMs, receiptWallMs, seqId, eventTsSource }) {
  if (!(bidPx > 0) || !(askPx > 0) || bidPx >= askPx) return;
  const mid = (bidPx + askPx) / 2;
  const sp = ((askPx - bidPx) / mid) * 10_000;
  tr.bidPx = bidPx;
  tr.bidRawQty = Number.isFinite(bidRawQty) ? bidRawQty : null;
  tr.askPx = askPx;
  tr.askRawQty = Number.isFinite(askRawQty) ? askRawQty : null;
  tr.minSpreadBps = tr.minSpreadBps === null ? sp : Math.min(tr.minSpreadBps, sp);
  tr.maxSpreadBps = tr.maxSpreadBps === null ? sp : Math.max(tr.maxSpreadBps, sp);
  tr.updatesInMin += 1;
  tr.lastEventTsMs = eventTsMs;
  tr.lastReceiptWallMs = receiptWallMs;
  tr.lastSeqId = seqId ?? null;
  tr.eventTsSource = eventTsSource || null;
}

function resetBboWindow(tr) {
  tr.minSpreadBps = null;
  tr.maxSpreadBps = null;
  tr.updatesInMin = 0;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export class PilotCollector {
  constructor({
    prereg,
    runDir,
    runId,
    writesEnabled,
    smokeTest = false,
    smokeMs = 12_000,
    maxElapsedMsOverride = null,
    nowFn = () => Date.now(),
    monoFn = () => process.hrtime.bigint(),
    hostProbeFn = probeHostMac,
    fetchFn = (...a) => globalThis.fetch(...a),
    sleepFn = sleep,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval,
    wsFactory = (url) => new WebSocket(url),
    registerSignals = true
  }) {
    this.prereg = prereg;
    this.preregHash = sha256Hex(Buffer.from(JSON.stringify(prereg)));
    this.runDir = runDir;
    this.runId = runId;
    this.writesEnabled = writesEnabled;
    this.smokeTest = smokeTest;
    this.smokeMs = smokeMs;
    this.nowFn = nowFn;
    this.monoFn = monoFn;
    this.hostProbeFn = hostProbeFn;
    this.fetchFn = fetchFn;
    this.sleepFn = sleepFn;
    this.setTimeoutFn = setTimeoutFn;
    this.clearTimeoutFn = clearTimeoutFn;
    this.setIntervalFn = setIntervalFn;
    this.clearIntervalFn = clearIntervalFn;
    this.wsFactory = wsFactory;
    this.registerSignals = registerSignals;

    this.limits = { ...DEFAULT_LIMITS, ...prereg.hardLimits };
    if (Number.isFinite(maxElapsedMsOverride) && maxElapsedMsOverride > 0) {
      // Never allow override to exceed prereg 24h cap!
      this.limits.maxElapsedMs = Math.min(this.limits.maxElapsedMs, maxElapsedMsOverride);
    }
    this.core = prereg.coreSymbols12;
    this.coreSet = new Set(this.core.map((c) => c.canonical));
    this.byCanonical = new Map(this.core.map((c) => [c.canonical, c]));
    this.byBnUsdm = new Map(this.core.map((c) => [c.native.BINANCE_USDM, c]));
    this.byBnSpot = new Map(this.core.map((c) => [c.native.BINANCE_SPOT, c]));
    this.byOkx = new Map(this.core.map((c) => [c.native.OKX_SWAP, c]));
    this.byOkxIdx = new Map(this.core.map((c) => [c.native.OKX_INDEX, c]));
    this.byBybit = new Map(this.core.map((c) => [c.native.BYBIT_LINEAR, c]));
    this.byGate = new Map(this.core.map((c) => [c.native.GATE_USDT, c]));

    // Absolute deadline captured at ACTUAL run start, BEFORE initialization!
    this.startWallMs = this.nowFn();
    this.startMonoNs = this.monoFn();
    this.deadline = createDeadlineGuard({
      startWallMs: this.startWallMs,
      startMonoNs: this.startMonoNs,
      maxElapsedMs: this.limits.maxElapsedMs
    });

    this.storage = writesEnabled
      ? new PilotStorage({
          runDir,
          runId,
          limits: this.limits,
          deadlineGuard: this.deadline,
          nowFn: this.nowFn,
          monoFn: this.monoFn,
          onHardByteCap: (reason) => { this.stop(reason, 2); },
          onDeadlineReached: (reason) => { this.stop(reason, 0); }
        })
      : null;

    this.deduper = new BoundedDeduper();
    this.flowAgg = new FlowMinuteAggregator();
    this.liqThrottler = new LiquidationThrottler({
      coreSymbolsSet: this.coreSet,
      maxEventsPerVenuePerMin: this.limits.maxLiqEventsPerVenuePerMin
    });

    this.bnBooks = new Map(this.core.map((c) => [c.canonical, new BinanceDiffBook(c.native.BINANCE_USDM, { maxLevels: this.limits.maxBookLevelsPerSide, pruneOutsideBps: this.limits.pruneOutsideBps })]));
    this.okxBooks = new Map(this.core.map((c) => [c.canonical, new OkxDiffBook(c.native.OKX_SWAP, { maxLevels: this.limits.maxBookLevelsPerSide, pruneOutsideBps: this.limits.pruneOutsideBps })]));
    this.bybitBooks = new Map(this.core.map((c) => [c.canonical, new BybitDiffBook(c.native.BYBIT_LINEAR, { maxLevels: this.limits.maxBookLevelsPerSide, pruneOutsideBps: this.limits.pruneOutsideBps })]));

    this.bbo = {
      BINANCE_USDM: new Map(this.core.map((c) => [c.canonical, bboTracker()])),
      BINANCE_SPOT: new Map(this.core.map((c) => [c.canonical, bboTracker()])),
      OKX_SWAP: new Map(this.core.map((c) => [c.canonical, bboTracker()])),
      BYBIT_LINEAR: new Map(this.core.map((c) => [c.canonical, bboTracker()])),
      GATE_USDT: new Map(this.core.map((c) => [c.canonical, bboTracker()]))
    };

    this.markState = {
      BINANCE_USDM: new Map(),
      OKX_SWAP: new Map(),
      BYBIT_LINEAR: new Map(),
      GATE_USDT: new Map()
    };
    this.okxIndexPx = new Map();
    this.okxFundingAnn = new Map();
    this.okxOiState = new Map();
    this.bnFundingIntervalH = new Map();
    this.bybitFundingIntervalH = new Map();
    this.okxContractMult = new Map(); // canonical -> ctVal * ctMult (verified live)
    this.okxResubCooldown = new Map();
    this.bybitResubCooldown = new Map();
    this.bnLastSnapAt = new Map();
    this.bnSnapTimestamps = [];

    this.wsHandles = new Map();
    this.wsState = {};
    this.timers = [];
    this.stopping = false;
    this.stopReason = null;
    this.exitCode = 0;
    this.lockInfo = null;
    this.lastBlockFlushMs = this.startWallMs;
    this.firstBlockFlushed = false;
    this.lastHostCheck = null;
    this.clockCheckLast = null;
    this.lastWeight1m = {};
    this.freshSamples = {};
    this.smokeMsgCounts = {};
    this.rejectCounts = {};
    this.gapCounts = {};
    this.restCallCount = 0;
    this.onExitResolve = null;
    this.statusPath = runDir ? path.join(runDir, 'status.json') : null;
    this.lockPath = runDir ? path.join(runDir, 'pilot.lock') : null;
  }

  _checkDeadlineOrStop() {
    const dl = this.deadline.check(this.nowFn(), this.monoFn());
    if (!dl.ok) {
      this._bump(this.rejectCounts, dl.reason);
      if (!this.stopping) this.stop(dl.reason, 0);
      return { ok: false, dl };
    }
    return { ok: true, dl };
  }

  _clampSleep(ms) {
    const delay = clampTimeoutMs(ms, this.deadline, this.nowFn(), this.monoFn());
    if (delay <= 0) return Promise.resolve(false);
    return this.sleepFn(delay).then(() => this._checkDeadlineOrStop().ok);
  }

  _bump(map, key) {
    map[key] = (map[key] || 0) + 1;
  }

  emit(envelopeArgs, dedupeFields = null) {
    if (this.stopping) return false;
    if (!this._checkDeadlineOrStop().ok) return false;
    const monoNs = this.monoFn() - this.startMonoNs;
    const res = buildEnvelope({ ...envelopeArgs, monotonicNs: monoNs });
    if (!res.ok) {
      this._bump(this.rejectCounts, res.reason.split(':')[0]);
      if (res.reason.startsWith('CLOCK_SKEW_FUTURE') && envelopeArgs.recordType !== 'GAP_EVENT') {
        this.emitGap('CLOCK_SKEW_REJECT', envelopeArgs.venue, [envelopeArgs.canonicalSymbol], res.reason);
      }
      return false;
    }
    const rec = res.record;
    if (dedupeFields) {
      const dd = this.deduper.check(rec, dedupeFields);
      if (dd.action === 'DUPLICATE_SKIP') return false;
      if (dd.action === 'CONFLICT_QUARANTINE') {
        this._bump(this.gapCounts, 'CONFLICT_QUARANTINED');
        if (this.storage) {
          const qEnq = this.storage.enqueue(buildEnvelope({
            recordType: 'GAP_EVENT',
            venue: rec.venue,
            nativeSymbol: rec.nativeSymbol,
            canonicalSymbol: rec.canonicalSymbol,
            eventTsMs: rec.eventTsMs,
            receiptWallMs: rec.receiptWallMs,
            monotonicNs: monoNs,
            units: { diffs: 'ARRAY' },
            payload: { gapKind: 'CONFLICT_QUARANTINED', reason: dd.key, diffs: dd.diffs.slice(0, 5) }
          }).record);
          if (qEnq.shouldFlush) this._flushBlockSafe('RAW_SIZE_LIMIT');
        }
        return false;
      }
    }
    const sKey = `${rec.venue}:${rec.recordType}`;
    if (!this.freshSamples[sKey]) {
      this.freshSamples[sKey] = {
        canonicalSymbol: rec.canonicalSymbol,
        eventTsMs: rec.eventTsMs,
        receiptWallMs: rec.receiptWallMs
      };
    } else {
      this.freshSamples[sKey].lastEventTsMs = rec.eventTsMs;
      this.freshSamples[sKey].lastReceiptWallMs = rec.receiptWallMs;
    }
    if (this.smokeTest) {
      this._bump(this.smokeMsgCounts, sKey);
      return true;
    }
    if (this.storage) {
      const enq = this.storage.enqueue(rec);
      if (!enq.ok) {
        if (enq.reason?.startsWith('DEADLINE_')) this.stop(enq.reason, 0);
        return false;
      }
      if (enq.shouldFlush) {
        this._flushBlockSafe('RAW_SIZE_LIMIT');
      }
      return enq.ok;
    }
    return false;
  }

  emitGap(gapKind, venue, affectedSymbols, reason) {
    if (this.stopping || !this._checkDeadlineOrStop().ok) return;
    this._bump(this.gapCounts, `${venue}:${gapKind}`);
    const now = this.nowFn();
    this.emit({
      recordType: 'GAP_EVENT',
      venue,
      nativeSymbol: affectedSymbols.length === 1 ? affectedSymbols[0] : 'MULTI',
      canonicalSymbol: affectedSymbols.length === 1 ? affectedSymbols[0] : 'ALL_CORE',
      eventTsMs: null,
      receiptWallMs: now,
      units: { gapKind: 'STRING' },
      payload: { gapKind, startTsMs: now, endTsMs: now, reason, affectedSymbols }
    });
  }

  _flushBlockSafe(reason) {
    if (!this.storage || this.stopping || !this._checkDeadlineOrStop().ok) return;
    const now = this.nowFn();
    const res = this.storage.flushBlock({ reason, nowMs: now });
    if (res.flushed) {
      this.lastBlockFlushMs = this.nowFn();
      this.firstBlockFlushed = true;
      this.storage.log('info', 'block_closed', {
        blockIndex: res.blockIndex,
        fileName: res.fileName,
        reason,
        records: res.recordCount,
        rawBytes: res.rawBytes,
        gzBytes: res.gzBytes,
        gzSha256: res.gzSha256
      });
    } else if (res.reason !== 'EMPTY') {
      this.storage.log('warn', 'block_flush_stopped', res);
    }
  }

  async safeFetchJson(venue, url, timeoutMs = 10_000) {
    if (this.stopping) return null;
    const chk = this._checkDeadlineOrStop();
    if (!chk.ok) return null;
    const effTimeoutMs = Math.max(1, clampTimeoutMs(timeoutMs, this.deadline, this.nowFn(), this.monoFn()));
    this.restCallCount += 1;
    let res;
    try {
      res = await this.fetchFn(url, { signal: AbortSignal.timeout(effTimeoutMs) });
    } catch (e) {
      if (!this.stopping && this._checkDeadlineOrStop().ok && this.storage) {
        this.storage.log('warn', 'rest_fetch_error', { venue, url: url.split('?')[0], err: e.message });
      }
      return null;
    }
    if (!this._checkDeadlineOrStop().ok) return null;
    const rl = evaluateRateLimitResponse({ venue, status: res.status, headers: res.headers });
    if (venue === 'BINANCE_USDM' || venue === 'BINANCE_SPOT') {
      const w = res.headers?.get ? res.headers.get('x-mbx-used-weight-1m') : res.headers?.['x-mbx-used-weight-1m'];
      if (w) this.lastWeight1m[venue] = Number(w);
    }
    if (rl.hardStop) {
      this.storage?.log('error', 'rate_limit_hard_stop', { venue, status: res.status, reason: rl.reason });
      this.stop(`RATE_LIMIT_STOP:${rl.reason}`, 3);
      return null;
    }
    if (!res.ok) {
      this.storage?.log('warn', 'rest_http_non_200', { venue, status: res.status, url: url.split('?')[0] });
      return null;
    }
    try {
      const json = await res.json();
      if (!this._checkDeadlineOrStop().ok) return null;
      return json;
    } catch (e) {
      this._bump(this.rejectCounts, 'REST_BAD_JSON');
      return null;
    }
  }

  async runHostGuardCheck(context = 'periodic') {
    const snap = this.hostProbeFn(this.runDir || '/System/Volumes/Data');
    const verdict = evaluateHostGuards(snap, this.limits);
    this.lastHostCheck = { context, ...verdict };
    if (!verdict.ok) {
      const reason = `HOST_GUARD_STOP:${verdict.reasons.join(',')}`;
      this.storage?.log('error', 'host_guard_failed', { context, reasons: verdict.reasons, snap });
      if (!this.smokeTest && this.writesEnabled) {
        await this.stop(reason, 2);
      }
    }
    return verdict;
  }

  async checkClockOffset() {
    if (this.stopping || !this._checkDeadlineOrStop().ok) return;
    const t0 = this.nowFn();
    const srv = await this.safeFetchJson('BINANCE_USDM', 'https://fapi.binance.com/fapi/v1/time', 6000);
    const t1 = this.nowFn();
    if (!this._checkDeadlineOrStop().ok) return;
    if (!srv || !Number.isFinite(Number(srv.serverTime))) return;
    const rttMs = t1 - t0;
    const midWallMs = Math.round((t0 + t1) / 2);
    const offsetMs = midWallMs - Number(srv.serverTime);
    const skewFlag = Math.abs(offsetMs) > this.limits.ntpWarnAbsOffsetMs;
    this.clockCheckLast = { checkedAtMs: t1, rttMs, serverTimeMs: Number(srv.serverTime), offsetMs, skewFlag };
    this.emit({
      recordType: 'CLOCK_CHECK',
      venue: 'BINANCE_USDM',
      nativeSymbol: 'SYSTEM',
      canonicalSymbol: 'SYSTEM',
      eventTsMs: Number(srv.serverTime),
      receiptWallMs: t1,
      units: { rttMs: 'MS', offsetMs: 'MS' },
      payload: { rttMs, localMidWallMs: midWallMs, serverTimeMs: Number(srv.serverTime), offsetMs, skewFlag }
    });
  }

  async fetchInstrumentMeta() {
    if (this.stopping || !this._checkDeadlineOrStop().ok) return;
    const now = this.nowFn();
    // Helper to unwrap pre-built AVAILABILITY_NA record into emit() envelope args
    const emitNa = (naRec) => this.emit({
      recordType: naRec.recordType,
      venue: naRec.venue,
      nativeSymbol: naRec.nativeSymbol,
      canonicalSymbol: naRec.canonicalSymbol,
      eventTsMs: naRec.eventTsMs,
      receiptWallMs: naRec.receiptWallMs,
      units: naRec.units,
      payload: {
        unavailableRecordType: naRec.unavailableRecordType,
        status: naRec.status,
        reason: naRec.reason
      }
    });
    const [bUsd, fInfo] = await Promise.all([
      this.safeFetchJson('BINANCE_USDM', 'https://fapi.binance.com/fapi/v1/exchangeInfo'),
      this.safeFetchJson('BINANCE_USDM', 'https://fapi.binance.com/fapi/v1/fundingInfo')
    ]);
    if (this.stopping || !this._checkDeadlineOrStop().ok) return;
    if (Array.isArray(fInfo)) {
      for (const row of fInfo) {
        const iv = numOrNull(row.fundingIntervalHours);
        if (this.byBnUsdm.has(row.symbol) && iv !== null && iv > 0) {
          this.bnFundingIntervalH.set(row.symbol, iv);
        }
      }
    }
    if (Array.isArray(bUsd?.symbols)) {
      for (const c of this.core) {
        const m = bUsd.symbols.find((x) => x.symbol === c.native.BINANCE_USDM);
        if (!m) {
          emitNa(buildUnsupportedRecord({ venue: 'BINANCE_USDM', nativeSymbol: c.native.BINANCE_USDM, canonicalSymbol: c.canonical, recordType: 'INST_META', reason: 'MISSING_IN_EXCHANGE_INFO', receiptWallMs: this.nowFn() }));
          continue;
        }
        const pf = (m.filters || []).find((f) => f.filterType === 'PRICE_FILTER');
        const lf = (m.filters || []).find((f) => f.filterType === 'LOT_SIZE');
        const hasIv = this.bnFundingIntervalH.has(m.symbol);
        this.emit({
          recordType: 'INST_META',
          venue: 'BINANCE_USDM',
          nativeSymbol: m.symbol,
          canonicalSymbol: c.canonical,
          eventTsMs: Number(bUsd.serverTime || now),
          receiptWallMs: this.nowFn(),
          units: { contractSize: 'BASE_TOKEN', tickSize: 'USDT', lotSize: 'BASE_TOKEN', fundingIntervalHours: hasIv ? 'HOURS' : 'MISSING' },
          payload: {
            contractType: m.contractType,
            status: m.status,
            baseAsset: m.baseAsset,
            quoteAsset: m.quoteAsset,
            marginAsset: m.marginAsset,
            contractSize: 1,
            tickSize: numOrNull(pf?.tickSize),
            lotSize: numOrNull(lf?.stepSize),
            onboardDateMs: numOrNull(m.onboardDate),
            fundingIntervalHours: hasIv ? this.bnFundingIntervalH.get(m.symbol) : null,
            fundingIntervalSource: hasIv ? 'BINANCE_FUNDING_INFO' : 'MISSING_NOT_DEFAULTED',
            isMacroRef: c.isMacroRef,
            rosterEligible: c.rosterEligible
          }
        });
      }
    }

    // 2. Binance Spot (only the 12 core symbols, NOT full 18MB payload!)
    const symsParam = encodeURIComponent(JSON.stringify(this.core.map((c) => c.native.BINANCE_SPOT)));
    const bSpot = await this.safeFetchJson('BINANCE_SPOT', `https://api.binance.com/api/v3/exchangeInfo?symbols=${symsParam}`);
    if (this.stopping || !this._checkDeadlineOrStop().ok) return;
    if (Array.isArray(bSpot?.symbols)) {
      for (const c of this.core) {
        const m = bSpot.symbols.find((x) => x.symbol === c.native.BINANCE_SPOT);
        if (!m) {
          emitNa(buildUnsupportedRecord({ venue: 'BINANCE_SPOT', nativeSymbol: c.native.BINANCE_SPOT, canonicalSymbol: c.canonical, recordType: 'INST_META', reason: 'MISSING_ON_SPOT', receiptWallMs: this.nowFn() }));
          continue;
        }
        const pf = (m.filters || []).find((f) => f.filterType === 'PRICE_FILTER');
        const lf = (m.filters || []).find((f) => f.filterType === 'LOT_SIZE');
        this.emit({
          recordType: 'INST_META',
          venue: 'BINANCE_SPOT',
          nativeSymbol: m.symbol,
          canonicalSymbol: c.canonical,
          eventTsMs: Number(bSpot.serverTime || this.nowFn()),
          receiptWallMs: this.nowFn(),
          units: { tickSize: 'USDT', lotSize: 'BASE_TOKEN' },
          payload: {
            contractType: 'SPOT',
            status: m.status,
            baseAsset: m.baseAsset,
            quoteAsset: m.quoteAsset,
            tickSize: numOrNull(pf?.tickSize),
            lotSize: numOrNull(lf?.stepSize),
            isMacroRef: c.isMacroRef,
            rosterEligible: c.rosterEligible
          }
        });
      }
    }

    // 3. OKX SWAP (verified ctVal * ctMult!)
    const okxInfo = await this.safeFetchJson('OKX_SWAP', 'https://www.okx.com/api/v5/public/instruments?instType=SWAP');
    if (this.stopping || !this._checkDeadlineOrStop().ok) return;
    if (Array.isArray(okxInfo?.data)) {
      for (const c of this.core) {
        const m = okxInfo.data.find((x) => x.instId === c.native.OKX_SWAP);
        if (!m) {
          emitNa(buildUnsupportedRecord({ venue: 'OKX_SWAP', nativeSymbol: c.native.OKX_SWAP, canonicalSymbol: c.canonical, recordType: 'INST_META', reason: 'MISSING_ON_OKX', receiptWallMs: this.nowFn() }));
          continue;
        }
        const ctVal = numOrNull(m.ctVal);
        const ctMult = numOrNull(m.ctMult) ?? 1;
        if (ctVal > 0 && ctMult > 0) this.okxContractMult.set(c.canonical, ctVal * ctMult);
        this.emit({
          recordType: 'INST_META',
          venue: 'OKX_SWAP',
          nativeSymbol: m.instId,
          canonicalSymbol: c.canonical,
          eventTsMs: null,
          receiptWallMs: this.nowFn(),
          units: { ctVal: m.ctValCcy || 'BASE_TOKEN', ctMult: 'RATIO', tickSize: 'USDT', lotSize: 'CONTRACTS' },
          payload: {
            contractType: m.instType,
            status: m.state,
            ctVal,
            ctMult,
            effectiveBasePerContract: ctVal > 0 ? ctVal * ctMult : null,
            ctValCcy: m.ctValCcy,
            settleCcy: m.settleCcy,
            tickSize: numOrNull(m.tickSz),
            lotSize: numOrNull(m.lotSz),
            onboardDateMs: numOrNull(m.listTime),
            fundingIntervalHours: null,
            fundingIntervalSource: 'MISSING_ON_OKX_PLANNED_FEEDS',
            isMacroRef: c.isMacroRef,
            rosterEligible: c.rosterEligible
          }
        });
      }
    }

    // 4. Bybit Linear
    const bybitInfo = await this.safeFetchJson('BYBIT_LINEAR', 'https://api.bybit.com/v5/market/instruments-info?category=linear&limit=1000');
    if (this.stopping || !this._checkDeadlineOrStop().ok) return;
    if (Array.isArray(bybitInfo?.result?.list)) {
      for (const c of this.core) {
        const m = bybitInfo.result.list.find((x) => x.symbol === c.native.BYBIT_LINEAR);
        if (!m) {
          emitNa(buildUnsupportedRecord({ venue: 'BYBIT_LINEAR', nativeSymbol: c.native.BYBIT_LINEAR, canonicalSymbol: c.canonical, recordType: 'INST_META', reason: 'MISSING_ON_BYBIT', receiptWallMs: this.nowFn() }));
          continue;
        }
        const fiMin = numOrNull(m.fundingInterval);
        const fiHours = fiMin !== null && fiMin > 0 ? fiMin / 60 : null;
        if (fiHours !== null) this.bybitFundingIntervalH.set(m.symbol, fiHours);
        this.emit({
          recordType: 'INST_META',
          venue: 'BYBIT_LINEAR',
          nativeSymbol: m.symbol,
          canonicalSymbol: c.canonical,
          eventTsMs: numOrNull(bybitInfo.time),
          receiptWallMs: this.nowFn(),
          units: { contractSize: 'BASE_TOKEN', tickSize: 'USDT', lotSize: 'BASE_TOKEN', fundingIntervalHours: fiHours !== null ? 'HOURS' : 'MISSING' },
          payload: {
            contractType: m.contractType,
            status: m.status,
            baseAsset: m.baseCoin,
            quoteAsset: m.quoteCoin,
            marginAsset: m.settleCoin,
            contractSize: 1,
            tickSize: numOrNull(m.priceFilter?.tickSize),
            lotSize: numOrNull(m.lotSizeFilter?.qtyStep),
            onboardDateMs: numOrNull(m.launchTime),
            fundingIntervalHours: fiHours,
            fundingIntervalSource: fiHours !== null ? 'BYBIT_INSTRUMENTS_INFO' : 'MISSING_NOT_DEFAULTED',
            isMacroRef: c.isMacroRef,
            rosterEligible: c.rosterEligible
          }
        });
      }
    }

    // 5. Gate.io USDT REST is N/A (api.gateio.ws resolved to :: / ECONNREFUSED directly — never bypass/proxy!)
    for (const rt of ['INST_META', 'BOOK_BAND_1M', 'FUNDING_SETTLE']) {
      emitNa(buildUnsupportedRecord({
        venue: 'GATE_USDT',
        nativeSymbol: 'ALL_12_CORE',
        canonicalSymbol: 'ALL_CORE',
        recordType: rt,
        reason: 'N/A_GATE_REST_UNREACHABLE_LOCAL_SINKHOLE_NO_PROXY_NO_QUANTO_GUESS',
        receiptWallMs: this.nowFn()
      }));
    }
  }

  async fetchBinanceSnapshot(canonical) {
    if (this.stopping || !this._checkDeadlineOrStop().ok) return;
    const now = this.nowFn();
    const last = this.bnLastSnapAt.get(canonical) || 0;
    if (now - last < 12_000) return; // per-symbol cooldown
    this.bnSnapTimestamps = this.bnSnapTimestamps.filter((t) => now - t < 60_000);
    if (this.bnSnapTimestamps.length >= 18) return; // global safety cap (only initial 12 + <=6 resyncs/min)
    this.bnLastSnapAt.set(canonical, now);
    this.bnSnapTimestamps.push(now);

    const c = this.byCanonical.get(canonical);
    const book = this.bnBooks.get(canonical);
    if (!c || !book) return;
    const snap = await this.safeFetchJson('BINANCE_USDM', `https://fapi.binance.com/fapi/v1/depth?symbol=${c.native.BINANCE_USDM}&limit=1000`, 8000);
    if (!snap || this.stopping || !this._checkDeadlineOrStop().ok) return;
    const res = book.applySnapshot(snap, this.nowFn());
    if (!res.ok) {
      this.emitGap('DEPTH_RESYNC', 'BINANCE_USDM', [canonical], res.reason);
    }
  }

  async pollBinanceOi5m() {
    for (const c of this.core) {
      if (this.stopping || !this._checkDeadlineOrStop().ok) return;
      const rows = await this.safeFetchJson('BINANCE_USDM', `https://fapi.binance.com/futures/data/openInterestHist?symbol=${c.native.BINANCE_USDM}&period=5m&limit=2`, 8000);
      const recv = this.nowFn();
      if (this.stopping || !this._checkDeadlineOrStop().ok) return;
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const ts = numOrNull(r.timestamp);
          const oiBase = numOrNull(r.sumOpenInterest);
          const oiQuoteUsd = numOrNull(r.sumOpenInterestValue);
          if (!ts || !(oiBase > 0) || !(oiQuoteUsd > 0) || ts > recv + 2000) continue;
          this.emit({
            recordType: 'OI_5M',
            venue: 'BINANCE_USDM',
            nativeSymbol: c.native.BINANCE_USDM,
            canonicalSymbol: c.canonical,
            eventTsMs: ts,
            receiptWallMs: recv,
            seqId: ts,
            units: { oiBase: 'BASE_TOKEN', oiQuoteUsd: 'USDT', oiUnit: 'BASE_TOKEN_AND_USDT' },
            payload: {
              bucketOpenTsMs: ts - 300_000,
              bucketCloseTsMs: ts,
              oiBase,
              oiQuoteUsd,
              oiUnit: 'BASE_TOKEN_AND_USDT'
            }
          }, ['oiBase', 'oiQuoteUsd']);
        }
      }
      if (!(await this._clampSleep(350))) return;
    }
  }

  async reconcileFundingSettlements() {
    for (const c of this.core) {
      if (this.stopping || !this._checkDeadlineOrStop().ok) return;
      // Binance USD-M settled funding
      const bn = await this.safeFetchJson('BINANCE_USDM', `https://fapi.binance.com/fapi/v1/fundingRate?symbol=${c.native.BINANCE_USDM}&limit=3`, 8000);
      const recvBn = this.nowFn();
      if (this.stopping || !this._checkDeadlineOrStop().ok) return;
      if (Array.isArray(bn)) {
        for (const r of bn) {
          const hasIv = this.bnFundingIntervalH.has(c.native.BINANCE_USDM);
          const markPrice = numOrNull(r.markPrice);
          const row = {
            fundingTimeMs: numOrNull(r.fundingTime),
            fundingRate: numOrNull(r.fundingRate),
            markPrice,
            markPricePresent: markPrice !== null && markPrice > 0,
            markPriceStatus: markPrice !== null && markPrice > 0 ? 'EXCHANGE_SETTLE_MARK' : 'MISSING_OR_INVALID',
            fundingIntervalHours: hasIv ? this.bnFundingIntervalH.get(c.native.BINANCE_USDM) : null,
            fundingIntervalSource: hasIv ? 'BINANCE_FUNDING_INFO' : 'MISSING_NOT_DEFAULTED',
            rateType: r.rateType || null,
            isSettled: true
          };
          if (validateFundingSettle(row, recvBn).ok) {
            this.emit({
              recordType: 'FUNDING_SETTLE',
              venue: 'BINANCE_USDM',
              nativeSymbol: c.native.BINANCE_USDM,
              canonicalSymbol: c.canonical,
              eventTsMs: row.fundingTimeMs,
              receiptWallMs: recvBn,
              seqId: row.fundingTimeMs,
              units: { fundingRate: 'FRACTION_PER_INTERVAL', markPrice: row.markPricePresent ? 'USDT' : 'MISSING', fundingIntervalHours: hasIv ? 'HOURS' : 'MISSING' },
              payload: row
            }, ['fundingRate']);
          }
        }
      }
      if (!(await this._clampSleep(300))) return;

      // OKX SWAP settled funding
      const okx = await this.safeFetchJson('OKX_SWAP', `https://www.okx.com/api/v5/public/funding-rate-history?instId=${c.native.OKX_SWAP}&limit=3`, 8000);
      const recvOkx = this.nowFn();
      if (this.stopping || !this._checkDeadlineOrStop().ok) return;
      if (Array.isArray(okx?.data)) {
        for (const r of okx.data) {
          const realizedRate = numOrNull(r.realizedRate);
          const histFundingRate = numOrNull(r.fundingRate);
          const row = {
            fundingTimeMs: numOrNull(r.fundingTime),
            fundingRate: realizedRate !== null ? realizedRate : histFundingRate,
            realizedRate,
            announcedRateAtHist: histFundingRate,
            rateSource: realizedRate !== null ? 'REALIZED_RATE' : (histFundingRate !== null ? 'FALLBACK_FUNDING_RATE' : 'MISSING'),
            markPrice: null,
            markPricePresent: false,
            markPriceStatus: 'MISSING_ON_OKX_FUNDING_HISTORY_ENDPOINT',
            fundingIntervalHours: null,
            fundingIntervalSource: 'MISSING_ON_OKX_PLANNED_FEEDS',
            method: r.method || null,
            isSettled: true
          };
          if (validateFundingSettle(row, recvOkx).ok) {
            this.emit({
              recordType: 'FUNDING_SETTLE',
              venue: 'OKX_SWAP',
              nativeSymbol: c.native.OKX_SWAP,
              canonicalSymbol: c.canonical,
              eventTsMs: row.fundingTimeMs,
              receiptWallMs: recvOkx,
              seqId: row.fundingTimeMs,
              units: { fundingRate: 'FRACTION_PER_INTERVAL', markPrice: 'MISSING', fundingIntervalHours: 'MISSING' },
              payload: row
            }, ['fundingRate']);
          }
        }
      }
      if (!(await this._clampSleep(300))) return;

      // Bybit Linear settled funding
      const byb = await this.safeFetchJson('BYBIT_LINEAR', `https://api.bybit.com/v5/market/funding/history?category=linear&symbol=${c.native.BYBIT_LINEAR}&limit=3`, 8000);
      const recvByb = this.nowFn();
      if (this.stopping || !this._checkDeadlineOrStop().ok) return;
      if (Array.isArray(byb?.result?.list)) {
        for (const r of byb.result.list) {
          const hasIv = this.bybitFundingIntervalH.has(c.native.BYBIT_LINEAR);
          const row = {
            fundingTimeMs: numOrNull(r.fundingRateTimestamp),
            fundingRate: numOrNull(r.fundingRate),
            markPrice: null,
            markPricePresent: false,
            markPriceStatus: 'MISSING_ON_BYBIT_FUNDING_HISTORY_ENDPOINT',
            fundingIntervalHours: hasIv ? this.bybitFundingIntervalH.get(c.native.BYBIT_LINEAR) : null,
            fundingIntervalSource: hasIv ? 'BYBIT_INSTRUMENTS_INFO' : 'MISSING_NOT_DEFAULTED',
            isSettled: true
          };
          if (validateFundingSettle(row, recvByb).ok) {
            this.emit({
              recordType: 'FUNDING_SETTLE',
              venue: 'BYBIT_LINEAR',
              nativeSymbol: c.native.BYBIT_LINEAR,
              canonicalSymbol: c.canonical,
              eventTsMs: row.fundingTimeMs,
              receiptWallMs: recvByb,
              seqId: row.fundingTimeMs,
              units: { fundingRate: 'FRACTION_PER_INTERVAL', markPrice: 'MISSING', fundingIntervalHours: hasIv ? 'HOURS' : 'MISSING' },
              payload: row
            }, ['fundingRate']);
          }
        }
      }
      if (!(await this._clampSleep(300))) return;
    }
  }

  connectWs({ id, venue, url, onOpen, onMessage, onReconnect, heartbeatMs = 0, heartbeatPayloadFn = null }) {
    const state = { id, venue, connected: false, reconnects: 0, attempt: 0, lastMsgMs: 0, msgCount: 0, hbTimer: null, retryTimer: null, ws: null };
    this.wsState[id] = state;

    const clearTimers = () => {
      if (state.hbTimer) { this.clearIntervalFn(state.hbTimer); state.hbTimer = null; }
      if (state.retryTimer) { this.clearTimeoutFn(state.retryTimer); state.retryTimer = null; }
    };

    const scheduleReconnect = (why) => {
      clearTimers();
      state.connected = false;
      if (this.stopping || !this._checkDeadlineOrStop().ok) return;
      if (state.attempt >= 25) {
        this.emitGap('WS_RECONNECT_EXHAUSTED', venue, ['ALL_CORE'], `${id}:${why}`);
        return;
      }
      const rawDelay = computeBackoffMs(state.attempt);
      const delay = clampTimeoutMs(rawDelay, this.deadline, this.nowFn(), this.monoFn());
      if (delay <= 0) {
        this._checkDeadlineOrStop();
        return;
      }
      state.attempt += 1;
      state.reconnects += 1;
      this.emitGap('WS_DISCONNECT', venue, ['ALL_CORE'], `${id}:${why}:retryIn=${delay}ms`);
      state.retryTimer = this.setTimeoutFn(() => openNow(), delay);
    };

    const openNow = () => {
      if (this.stopping || !this._checkDeadlineOrStop().ok) return;
      let ws;
      try {
        ws = this.wsFactory(url);
      } catch (e) {
        return scheduleReconnect(`construct_err:${e.message}`);
      }
      state.ws = ws;
      this.wsHandles.set(id, { ws, close: () => { clearTimers(); try { ws.close(); } catch {} } });

      ws.onopen = () => {
        if (this.stopping || !this._checkDeadlineOrStop().ok) { try { ws.close(); } catch {} return; }
        state.connected = true;
        state.attempt = 0;
        if (heartbeatMs > 0 && heartbeatPayloadFn) {
          state.hbTimer = this.setIntervalFn(() => {
            if (this.stopping || !this._checkDeadlineOrStop().ok) { clearTimers(); return; }
            if (ws.readyState === 1) {
              const p = heartbeatPayloadFn();
              try { ws.send(typeof p === 'string' ? p : JSON.stringify(p)); } catch {}
            }
          }, heartbeatMs);
        }
        if (state.reconnects > 0 && onReconnect) onReconnect(ws);
        if (onOpen) onOpen(ws);
      };

      ws.onmessage = (ev) => {
        if (this.stopping || !this._checkDeadlineOrStop().ok) return;
        const recvMs = this.nowFn();
        state.lastMsgMs = recvMs;
        state.msgCount += 1;
        const txt = typeof ev.data === 'string' ? ev.data : '';
        if (!txt || txt === 'pong') return;
        let msg;
        try { msg = JSON.parse(txt); } catch { this._bump(this.rejectCounts, `${id}:BAD_JSON`); return; }
        try { onMessage(msg, recvMs, ws); } catch (e) {
          this._bump(this.rejectCounts, `${id}:HANDLER_ERR`);
          this.storage?.log('warn', 'ws_handler_error', { id, err: e.message });
        }
      };

      ws.onerror = (ev) => {
        if (this.stopping) return;
        const msg = String(ev?.message || '');
        if (msg.includes('429') || msg.includes('418')) {
          this.stop(`RATE_LIMIT_WS:${id}:${msg}`, 3);
        }
      };

      ws.onclose = (ev) => {
        if (this.stopping) return;
        scheduleReconnect(`close_${ev?.code || 0}`);
      };
    };

    openNow();
  }

  startAllStreams() {
    // 1. Binance USD-M Market stream (kline_1m, markPrice@1s, per-symbol forceOrder)
    const bnMarketStreams = this.core.flatMap((c) => {
      const low = c.native.BINANCE_USDM.toLowerCase();
      return [`${low}@kline_1m`, `${low}@markPrice@1s`, `${low}@forceOrder`];
    });
    this.connectWs({
      id: 'bn_usdm_market',
      venue: 'BINANCE_USDM',
      url: `wss://fstream.binance.com/market/stream?streams=${bnMarketStreams.join('/')}`,
      onMessage: (msg, recvMs) => this.handleBnUsdmMarket(msg, recvMs)
    });

    // 2. Binance USD-M Public stream (depth@500ms, bookTicker)
    const bnPublicStreams = this.core.flatMap((c) => {
      const low = c.native.BINANCE_USDM.toLowerCase();
      return [`${low}@depth@500ms`, `${low}@bookTicker`];
    });
    this.connectWs({
      id: 'bn_usdm_public',
      venue: 'BINANCE_USDM',
      url: `wss://fstream.binance.com/public/stream?streams=${bnPublicStreams.join('/')}`,
      onOpen: () => {
        // Stagger initial depth snapshots safely (350ms spacing), clamped to remaining deadline
        const delay = clampTimeoutMs(1500, this.deadline, this.nowFn(), this.monoFn());
        if (delay > 0) {
          this.timers.push(this.setTimeoutFn(() => { this.bootstrapBinanceSnapshots().catch(() => {}); }, delay));
        }
      },
      onReconnect: () => {
        for (const b of this.bnBooks.values()) b.resetForReconnect('WS_RECONNECT');
      },
      onMessage: (msg, recvMs) => this.handleBnUsdmPublic(msg, recvMs)
    });

    // 3. Binance Spot (kline_1m, bookTicker)
    const bnSpotStreams = this.core.flatMap((c) => {
      const low = c.native.BINANCE_SPOT.toLowerCase();
      return [`${low}@kline_1m`, `${low}@bookTicker`];
    });
    this.connectWs({
      id: 'bn_spot',
      venue: 'BINANCE_SPOT',
      url: `wss://stream.binance.com:9443/stream?streams=${bnSpotStreams.join('/')}`,
      onMessage: (msg, recvMs) => this.handleBnSpot(msg, recvMs)
    });

    // 4. OKX SWAP public WS (port 443!)
    this.connectWs({
      id: 'okx_swap',
      venue: 'OKX_SWAP',
      url: 'wss://ws.okx.com/ws/v5/public',
      heartbeatMs: 20_000,
      heartbeatPayloadFn: () => 'ping',
      onReconnect: () => {
        for (const b of this.okxBooks.values()) b.triggerResync('WS_RECONNECT');
      },
      onOpen: (ws) => {
        const args = [];
        for (const c of this.core) {
          args.push({ channel: 'bbo-tbt', instId: c.native.OKX_SWAP });
          args.push({ channel: 'trades', instId: c.native.OKX_SWAP });
          args.push({ channel: 'books', instId: c.native.OKX_SWAP });
          args.push({ channel: 'mark-price', instId: c.native.OKX_SWAP });
          args.push({ channel: 'funding-rate', instId: c.native.OKX_SWAP });
          args.push({ channel: 'open-interest', instId: c.native.OKX_SWAP });
          args.push({ channel: 'index-tickers', instId: c.native.OKX_INDEX });
        }
        args.push({ channel: 'liquidation-orders', instType: 'SWAP' });
        ws.send(JSON.stringify({ op: 'subscribe', args }));
      },
      onMessage: (msg, recvMs, ws) => this.handleOkx(msg, recvMs, ws)
    });

    // 5. Bybit Linear public WS
    this.connectWs({
      id: 'bybit_linear',
      venue: 'BYBIT_LINEAR',
      url: 'wss://stream.bybit.com/v5/public/linear',
      heartbeatMs: 20_000,
      heartbeatPayloadFn: () => ({ op: 'ping' }),
      onReconnect: () => {
        for (const b of this.bybitBooks.values()) b.triggerResync('WS_RECONNECT');
      },
      onOpen: (ws) => {
        const topics = [];
        for (const c of this.core) {
          const s = c.native.BYBIT_LINEAR;
          topics.push(`kline.1.${s}`, `publicTrade.${s}`, `tickers.${s}`, `orderbook.200.${s}`, `allLiquidation.${s}`);
        }
        // Send in batches of 10 topics (Bybit limit friendly!)
        for (let i = 0; i < topics.length; i += 10) {
          ws.send(JSON.stringify({ op: 'subscribe', args: topics.slice(i, i + 10) }));
        }
      },
      onMessage: (msg, recvMs, ws) => this.handleBybit(msg, recvMs, ws)
    });

    // 6. Gate.io USDT Futures WS (REST api.gateio.ws is N/A sinkhole locally; unscaled raw contracts tagged honestly!)
    this.connectWs({
      id: 'gate_usdt',
      venue: 'GATE_USDT',
      url: 'wss://fx-ws.gateio.ws/v4/ws/usdt',
      heartbeatMs: 20_000,
      heartbeatPayloadFn: () => ({ time: Math.floor(this.nowFn() / 1000), channel: 'futures.ping' }),
      onOpen: (ws) => {
        const t = Math.floor(this.nowFn() / 1000);
        const contracts = this.core.map((c) => c.native.GATE_USDT);
        ws.send(JSON.stringify({ time: t, channel: 'futures.book_ticker', event: 'subscribe', payload: contracts }));
        ws.send(JSON.stringify({ time: t, channel: 'futures.trades', event: 'subscribe', payload: contracts }));
        ws.send(JSON.stringify({ time: t, channel: 'futures.tickers', event: 'subscribe', payload: contracts }));
        ws.send(JSON.stringify({ time: t, channel: 'futures.public_liquidates', event: 'subscribe', payload: contracts }));
        for (const contract of contracts) {
          ws.send(JSON.stringify({ time: t, channel: 'futures.candlesticks', event: 'subscribe', payload: ['1m', contract] }));
        }
      },
      onMessage: (msg, recvMs) => this.handleGate(msg, recvMs)
    });
  }

  async bootstrapBinanceSnapshots() {
    for (const c of this.core) {
      if (this.stopping || !this._checkDeadlineOrStop().ok) return;
      if ((this.lastWeight1m.BINANCE_USDM || 0) >= 800) {
        // Yield remaining snapshots to slow minute-rollup recovery (2/min) rather than stacking onto shared-IP Binance weight!
        this.storage?.log('info', 'bn_snapshot_bootstrap_yield_weight', { weight1m: this.lastWeight1m.BINANCE_USDM, pendingSymbol: c.canonical });
        return;
      }
      const b = this.bnBooks.get(c.canonical);
      if (b && b.needSnapshot) {
        await this.fetchBinanceSnapshot(c.canonical);
        if (!(await this._clampSleep(450))) return;
      }
    }
  }

  handleBnUsdmMarket(msg, recvMs) {
    const d = msg?.data;
    if (!d) return;
    if (d.e === 'kline' && d.k) {
      const k = d.k;
      const c = this.byBnUsdm.get(k.s);
      if (!c || k.x !== true) return;
      const barOpenTsMs = numOrNull(k.t);
      const barCloseTsMs = barOpenTsMs !== null ? barOpenTsMs + 60_000 : null;
      const payload = {
        barOpenTsMs,
        barCloseTsMs,
        exchangeBarCloseTsMs: numOrNull(k.T),
        o: numOrNull(k.o),
        h: numOrNull(k.h),
        l: numOrNull(k.l),
        c: numOrNull(k.c),
        baseVol: numOrNull(k.v),
        quoteVol: numOrNull(k.q),
        tradeCount: numOrNull(k.n),
        takerBuyBase: numOrNull(k.V),
        takerBuyQuote: numOrNull(k.Q),
        isClosed: true
      };
      const v = validateKline1m(payload, recvMs);
      if (!v.ok) { this._bump(this.rejectCounts, `BN_USDM_KLINE:${v.reason}`); return; }
      this.emit({
        recordType: 'KLINE_1M',
        venue: 'BINANCE_USDM',
        nativeSymbol: k.s,
        canonicalSymbol: c.canonical,
        eventTsMs: barCloseTsMs,
        receiptWallMs: recvMs,
        seqId: k.L ?? barCloseTsMs,
        units: { price: 'USDT', baseVol: 'BASE_TOKEN', quoteVol: 'USDT', takerBuyBase: 'BASE_TOKEN', takerBuyQuote: 'USDT' },
        payload
      }, ['o', 'h', 'l', 'c', 'baseVol', 'quoteVol', 'takerBuyQuote']);
    } else if (d.e === 'markPriceUpdate') {
      const c = this.byBnUsdm.get(d.s);
      if (!c) return;
      const markPx = numOrNull(d.p);
      const indexPx = numOrNull(d.i);
      const premBps = markPx > 0 && indexPx > 0 ? Number((((markPx - indexPx) / indexPx) * 10_000).toFixed(4)) : null;
      const hasIv = this.bnFundingIntervalH.has(d.s);
      this.markState.BINANCE_USDM.set(c.canonical, {
        eventTsMs: numOrNull(d.E),
        receiptWallMs: recvMs,
        markPx,
        indexPx,
        estSettlePx: numOrNull(d.P),
        premBps,
        announcedFundingRate: numOrNull(d.r),
        nextFundingTsMs: numOrNull(d.T),
        fundingIntervalHours: hasIv ? this.bnFundingIntervalH.get(d.s) : null,
        fundingIntervalSource: hasIv ? 'BINANCE_FUNDING_INFO' : 'MISSING_NOT_DEFAULTED',
        isSettled: false
      });
    } else if (d.e === 'forceOrder' && d.o) {
      const o = d.o;
      const c = this.byBnUsdm.get(o.s);
      if (!c) return;
      const rawOrderSide = o.S;
      const liqSide = rawOrderSide === 'SELL' ? 'LONG_LIQ' : rawOrderSide === 'BUY' ? 'SHORT_LIQ' : 'UNKNOWN';
      const avgPx = numOrNull(o.ap) ?? numOrNull(o.p);
      const filledQty = numOrNull(o.z) ?? numOrNull(o.l) ?? numOrNull(o.q);
      const quoteUsd = avgPx > 0 && filledQty > 0 ? Number((avgPx * filledQty).toFixed(2)) : null;
      const eventTsMs = numOrNull(o.T) ?? numOrNull(d.E);
      const th = this.liqThrottler.ingest({ venue: 'BINANCE_USDM', canonicalSymbol: c.canonical, eventTsMs, receiptWallMs: recvMs, quoteUsd, rawQty: filledQty, liqSide });
      if (!th.emit) return;
      this.emit({
        recordType: 'LIQ_PRINT',
        venue: 'BINANCE_USDM',
        nativeSymbol: o.s,
        canonicalSymbol: c.canonical,
        eventTsMs,
        receiptWallMs: recvMs,
        seqId: `${o.T}_${o.S}_${o.z}`,
        units: { price: 'USDT', baseQty: 'BASE_TOKEN', quoteUsd: 'USDT' },
        payload: {
          liqSide,
          rawOrderSide,
          priceSemantics: 'ORDER_AVG_FILL_PRICE',
          price: avgPx,
          orderPx: numOrNull(o.p),
          baseQty: filledQty,
          origQty: numOrNull(o.q),
          lastFilledQty: numOrNull(o.l),
          quoteUsd,
          orderStatus: o.X || null,
          isThrottledFeed: true,
          feedSemantics: 'THROTTLED_LIQ_SNAPSHOT_1_PER_SYM_PER_SEC',
          burstTruncatedFlag: th.burstTruncatedFlag
        }
      });
    }
  }

  handleBnUsdmPublic(msg, recvMs) {
    const d = msg?.data;
    if (!d) return;
    if (d.e === 'depthUpdate') {
      const c = this.byBnUsdm.get(d.s);
      if (!c) return;
      const book = this.bnBooks.get(c.canonical);
      const r = book.onDiff(d, recvMs);
      if (r.action === 'RESYNC_REQUIRED') {
        this.emitGap('DEPTH_RESYNC', 'BINANCE_USDM', [c.canonical], r.reason);
        this.fetchBinanceSnapshot(c.canonical).catch(() => {});
      }
    } else if (d.e === 'bookTicker') {
      const c = this.byBnUsdm.get(d.s);
      if (!c) return;
      updateBbo(this.bbo.BINANCE_USDM.get(c.canonical), {
        bidPx: numOrNull(d.b),
        bidRawQty: numOrNull(d.B),
        askPx: numOrNull(d.a),
        askRawQty: numOrNull(d.A),
        eventTsMs: numOrNull(d.T) ?? numOrNull(d.E),
        receiptWallMs: recvMs,
        seqId: d.u,
        eventTsSource: 'EXCHANGE_T_OR_E'
      });
    }
  }

  handleBnSpot(msg, recvMs) {
    const d = msg?.data;
    if (!d) return;
    if (d.e === 'kline' && d.k) {
      const k = d.k;
      const c = this.byBnSpot.get(k.s);
      if (!c || k.x !== true) return;
      const barOpenTsMs = numOrNull(k.t);
      const barCloseTsMs = barOpenTsMs !== null ? barOpenTsMs + 60_000 : null;
      const payload = {
        barOpenTsMs,
        barCloseTsMs,
        exchangeBarCloseTsMs: numOrNull(k.T),
        o: numOrNull(k.o),
        h: numOrNull(k.h),
        l: numOrNull(k.l),
        c: numOrNull(k.c),
        baseVol: numOrNull(k.v),
        quoteVol: numOrNull(k.q),
        tradeCount: numOrNull(k.n),
        takerBuyBase: numOrNull(k.V),
        takerBuyQuote: numOrNull(k.Q),
        isClosed: true
      };
      const v = validateKline1m(payload, recvMs);
      if (!v.ok) { this._bump(this.rejectCounts, `BN_SPOT_KLINE:${v.reason}`); return; }
      this.emit({
        recordType: 'KLINE_1M',
        venue: 'BINANCE_SPOT',
        nativeSymbol: k.s,
        canonicalSymbol: c.canonical,
        eventTsMs: barCloseTsMs,
        receiptWallMs: recvMs,
        seqId: k.L ?? barCloseTsMs,
        units: { price: 'USDT', baseVol: 'BASE_TOKEN', quoteVol: 'USDT', takerBuyBase: 'BASE_TOKEN', takerBuyQuote: 'USDT' },
        payload
      }, ['o', 'h', 'l', 'c', 'baseVol', 'quoteVol', 'takerBuyQuote']);
    } else if (d.s && d.b && d.a) {
      const c = this.byBnSpot.get(d.s);
      if (!c) return;
      updateBbo(this.bbo.BINANCE_SPOT.get(c.canonical), {
        bidPx: numOrNull(d.b),
        bidRawQty: numOrNull(d.B),
        askPx: numOrNull(d.a),
        askRawQty: numOrNull(d.A),
        eventTsMs: null,
        receiptWallMs: recvMs,
        seqId: d.u,
        eventTsSource: 'ABSENT_ON_SPOT_BOOKTICKER_RECEIPT_ONLY'
      });
    }
  }

  handleOkx(msg, recvMs, ws) {
    if (msg.event) return;
    const ch = msg?.arg?.channel;
    const rows = Array.isArray(msg?.data) ? msg.data : [];
    if (!ch || rows.length === 0) return;

    if (ch === 'bbo-tbt') {
      const c = this.byOkx.get(msg.arg.instId);
      if (!c) return;
      const d = rows[0];
      const bid = d.bids?.[0];
      const ask = d.asks?.[0];
      if (!bid || !ask) return;
      updateBbo(this.bbo.OKX_SWAP.get(c.canonical), {
        bidPx: numOrNull(bid[0]),
        bidRawQty: numOrNull(bid[1]),
        askPx: numOrNull(ask[0]),
        askRawQty: numOrNull(ask[1]),
        eventTsMs: numOrNull(d.ts),
        receiptWallMs: recvMs,
        seqId: d.seqId ?? null,
        eventTsSource: 'EXCHANGE_TS'
      });
    } else if (ch === 'trades') {
      for (const tr of rows) {
        const c = this.byOkx.get(tr.instId);
        if (!c) continue;
        const mult = this.okxContractMult.get(c.canonical);
        const side = tr.side === 'buy' ? 'BUY' : tr.side === 'sell' ? 'SELL' : 'UNKNOWN';
        this.flowAgg.addTrade({
          venue: 'OKX_SWAP',
          nativeSymbol: tr.instId,
          canonicalSymbol: c.canonical,
          tradeTsMs: numOrNull(tr.ts),
          receiptWallMs: recvMs,
          price: numOrNull(tr.px),
          rawSize: numOrNull(tr.sz),
          side,
          contractMult: mult || 0,
          multVerified: Boolean(mult > 0),
          isStartupTimeMs: this.startWallMs
        });
      }
    } else if (ch === 'books') {
      const c = this.byOkx.get(msg.arg.instId);
      if (!c) return;
      const book = this.okxBooks.get(c.canonical);
      const r = book.onMessage(msg.action, rows[0], recvMs);
      if (r.action === 'RESYNC_REQUIRED') {
        this.emitGap('DEPTH_RESYNC', 'OKX_SWAP', [c.canonical], r.reason);
        const last = this.okxResubCooldown.get(c.canonical) || 0;
        if (recvMs - last > 10_000 && ws.readyState === 1) {
          this.okxResubCooldown.set(c.canonical, recvMs);
          try {
            ws.send(JSON.stringify({ op: 'unsubscribe', args: [{ channel: 'books', instId: c.native.OKX_SWAP }] }));
            ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'books', instId: c.native.OKX_SWAP }] }));
          } catch {}
        }
      }
    } else if (ch === 'mark-price') {
      const c = this.byOkx.get(msg.arg.instId);
      if (!c) return;
      const d = rows[0];
      const cur = this.markState.OKX_SWAP.get(c.canonical) || {};
      const markPx = numOrNull(d.markPx);
      const idxObj = this.okxIndexPx.get(c.canonical);
      const indexPx = idxObj?.px ?? null;
      const ann = this.okxFundingAnn.get(c.canonical);
      this.markState.OKX_SWAP.set(c.canonical, {
        ...cur,
        eventTsMs: numOrNull(d.ts),
        markPriceTsMs: numOrNull(d.ts),
        indexTsMs: idxObj?.ts ?? null,
        fundingRateTsMs: ann?.ts ?? null,
        receiptWallMs: recvMs,
        markPx,
        indexPx,
        premBps: markPx > 0 && indexPx > 0 ? Number((((markPx - indexPx) / indexPx) * 10_000).toFixed(4)) : null,
        announcedFundingRate: ann?.fundingRate ?? null,
        nextFundingRate: ann?.nextFundingRate ?? null,
        nextFundingTsMs: ann?.nextFundingTsMs ?? null,
        fundingIntervalHours: null,
        fundingIntervalSource: 'MISSING_ON_OKX_PLANNED_FEEDS',
        isSettled: false
      });
    } else if (ch === 'index-tickers') {
      const c = this.byOkxIdx.get(msg.arg.instId);
      if (!c) return;
      const d = rows[0];
      this.okxIndexPx.set(c.canonical, { px: numOrNull(d.idxPx), ts: numOrNull(d.ts) });
    } else if (ch === 'funding-rate') {
      const c = this.byOkx.get(msg.arg.instId);
      if (!c) return;
      const d = rows[0];
      this.okxFundingAnn.set(c.canonical, {
        fundingRate: numOrNull(d.fundingRate),
        nextFundingRate: numOrNull(d.nextFundingRate),
        nextFundingTsMs: numOrNull(d.fundingTime),
        ts: numOrNull(d.ts)
      });
    } else if (ch === 'open-interest') {
      const c = this.byOkx.get(msg.arg.instId);
      if (!c) return;
      const d = rows[0];
      this.okxOiState.set(c.canonical, {
        oiContracts: numOrNull(d.oi),
        oiBase: numOrNull(d.oiCcy),
        oiQuoteUsd: numOrNull(d.oiUsd),
        eventTsMs: numOrNull(d.ts),
        receiptWallMs: recvMs
      });
    } else if (ch === 'liquidation-orders') {
      for (const item of rows) {
        const c = this.byOkx.get(item.instId);
        if (!c) continue; // strictly drop non-core!
        const mult = this.okxContractMult.get(c.canonical);
        for (const det of item.details || []) {
          const posSide = String(det.posSide || '').toLowerCase();
          const orderSide = String(det.side || '').toLowerCase();
          const liqSide = posSide === 'long' ? 'LONG_LIQ' : posSide === 'short' ? 'SHORT_LIQ' : orderSide === 'sell' ? 'LONG_LIQ' : orderSide === 'buy' ? 'SHORT_LIQ' : 'UNKNOWN';
          const bkPx = numOrNull(det.bkPx);
          const sz = numOrNull(det.sz);
          const baseQty = mult > 0 && sz > 0 ? sz * mult : null;
          const quoteUsd = baseQty > 0 && bkPx > 0 ? Number((baseQty * bkPx).toFixed(2)) : null;
          const eventTsMs = numOrNull(det.ts) ?? numOrNull(det.bkTime);
          const th = this.liqThrottler.ingest({ venue: 'OKX_SWAP', canonicalSymbol: c.canonical, eventTsMs, receiptWallMs: recvMs, quoteUsd, rawQty: sz, liqSide });
          if (!th.emit) continue;
          this.emit({
            recordType: 'LIQ_PRINT',
            venue: 'OKX_SWAP',
            nativeSymbol: item.instId,
            canonicalSymbol: c.canonical,
            eventTsMs,
            receiptWallMs: recvMs,
            seqId: `${eventTsMs}_${posSide}_${det.sz}`,
            units: { price: 'USDT', rawContracts: 'CONTRACTS', baseQty: mult > 0 ? 'BASE_TOKEN' : 'N/A', quoteUsd: mult > 0 ? 'USDT' : 'N/A' },
            payload: {
              liqSide,
              posSide: det.posSide || null,
              rawOrderSide: det.side || null,
              priceSemantics: 'BANKRUPTCY_PRICE',
              price: bkPx,
              bkLoss: numOrNull(det.bkLoss),
              rawContracts: sz,
              baseQty,
              quoteUsd,
              isThrottledFeed: true,
              feedSemantics: 'OKX_PUBLIC_LIQUIDATION_ORDERS_SNAPSHOT',
              burstTruncatedFlag: th.burstTruncatedFlag
            }
          });
        }
      }
    }
  }

  handleBybit(msg, recvMs, ws) {
    if (msg.op === 'pong' || msg.op === 'subscribe') return;
    const topic = String(msg.topic || '');
    if (!topic) return;

    if (topic.startsWith('kline.1.')) {
      const sym = topic.slice('kline.1.'.length);
      const c = this.byBybit.get(sym);
      if (!c) return;
      for (const k of msg.data || []) {
        if (k.confirm !== true) continue;
        const barOpenTsMs = numOrNull(k.start);
        const barCloseTsMs = barOpenTsMs !== null ? barOpenTsMs + 60_000 : null;
        const payload = {
          barOpenTsMs,
          barCloseTsMs,
          exchangeBarCloseTsMs: numOrNull(k.end),
          o: numOrNull(k.open),
          h: numOrNull(k.high),
          l: numOrNull(k.low),
          c: numOrNull(k.close),
          baseVol: numOrNull(k.volume),
          quoteVol: numOrNull(k.turnover),
          isClosed: true
        };
        const v = validateKline1m(payload, recvMs);
        if (!v.ok) { this._bump(this.rejectCounts, `BYBIT_KLINE:${v.reason}`); continue; }
        this.emit({
          recordType: 'KLINE_1M',
          venue: 'BYBIT_LINEAR',
          nativeSymbol: sym,
          canonicalSymbol: c.canonical,
          eventTsMs: barCloseTsMs,
          receiptWallMs: recvMs,
          seqId: barCloseTsMs,
          units: { price: 'USDT', baseVol: 'BASE_TOKEN', quoteVol: 'USDT' },
          payload
        }, ['o', 'h', 'l', 'c', 'baseVol', 'quoteVol']);
      }
    } else if (topic.startsWith('publicTrade.')) {
      const sym = topic.slice('publicTrade.'.length);
      const c = this.byBybit.get(sym);
      if (!c) return;
      for (const tr of msg.data || []) {
        const side = tr.S === 'Buy' ? 'BUY' : tr.S === 'Sell' ? 'SELL' : 'UNKNOWN';
        this.flowAgg.addTrade({
          venue: 'BYBIT_LINEAR',
          nativeSymbol: sym,
          canonicalSymbol: c.canonical,
          tradeTsMs: numOrNull(tr.T),
          receiptWallMs: recvMs,
          price: numOrNull(tr.p),
          rawSize: numOrNull(tr.v),
          side,
          contractMult: 1,
          multVerified: true,
          isStartupTimeMs: this.startWallMs
        });
      }
    } else if (topic.startsWith('tickers.')) {
      const sym = topic.slice('tickers.'.length);
      const c = this.byBybit.get(sym);
      if (!c || !msg.data) return;
      const cur = this.markState.BYBIT_LINEAR.get(c.canonical) || {};
      const next = { ...cur, ...msg.data, _ts: numOrNull(msg.ts), _recv: recvMs };
      this.markState.BYBIT_LINEAR.set(c.canonical, next);
      const bidPx = numOrNull(next.bid1Price);
      const askPx = numOrNull(next.ask1Price);
      if (bidPx > 0 && askPx > 0) {
        updateBbo(this.bbo.BYBIT_LINEAR.get(c.canonical), {
          bidPx,
          bidRawQty: numOrNull(next.bid1Size),
          askPx,
          askRawQty: numOrNull(next.ask1Size),
          eventTsMs: numOrNull(msg.ts),
          receiptWallMs: recvMs,
          seqId: msg.cs ?? null,
          eventTsSource: 'EXCHANGE_TS'
        });
      }
    } else if (topic.startsWith('orderbook.200.')) {
      const sym = topic.slice('orderbook.200.'.length);
      const c = this.byBybit.get(sym);
      if (!c) return;
      const book = this.bybitBooks.get(c.canonical);
      const r = book.onMessage(msg.type, msg.data, numOrNull(msg.ts), recvMs);
      if (r.action === 'RESYNC_REQUIRED') {
        this.emitGap('DEPTH_RESYNC', 'BYBIT_LINEAR', [c.canonical], r.reason);
        const last = this.bybitResubCooldown.get(c.canonical) || 0;
        if (recvMs - last > 10_000 && ws.readyState === 1) {
          this.bybitResubCooldown.set(c.canonical, recvMs);
          try {
            ws.send(JSON.stringify({ op: 'unsubscribe', args: [topic] }));
            ws.send(JSON.stringify({ op: 'subscribe', args: [topic] }));
          } catch {}
        }
      }
    } else if (topic.startsWith('allLiquidation.')) {
      const sym = topic.slice('allLiquidation.'.length);
      const c = this.byBybit.get(sym);
      if (!c) return;
      for (const liq of msg.data || []) {
        // Per official Bybit v5 docs: S='Buy' => LONG position liquidated; S='Sell' => SHORT position liquidated!
        const posSide = liq.S;
        const liqSide = posSide === 'Buy' ? 'LONG_LIQ' : posSide === 'Sell' ? 'SHORT_LIQ' : 'UNKNOWN';
        const px = numOrNull(liq.p);
        const baseQty = numOrNull(liq.v);
        const quoteUsd = px > 0 && baseQty > 0 ? Number((px * baseQty).toFixed(2)) : null;
        const eventTsMs = numOrNull(liq.T) ?? numOrNull(msg.ts);
        const th = this.liqThrottler.ingest({ venue: 'BYBIT_LINEAR', canonicalSymbol: c.canonical, eventTsMs, receiptWallMs: recvMs, quoteUsd, rawQty: baseQty, liqSide });
        if (!th.emit) continue;
        this.emit({
          recordType: 'LIQ_PRINT',
          venue: 'BYBIT_LINEAR',
          nativeSymbol: sym,
          canonicalSymbol: c.canonical,
          eventTsMs,
          receiptWallMs: recvMs,
          seqId: `${eventTsMs}_${posSide}_${liq.v}`,
          units: { price: 'USDT', baseQty: 'BASE_TOKEN', quoteUsd: 'USDT' },
          payload: {
            liqSide,
            rawPositionSide: posSide || null,
            priceSemantics: 'BANKRUPTCY_PRICE',
            price: px,
            baseQty,
            quoteUsd,
            isThrottledFeed: true,
            feedSemantics: 'BYBIT_ALL_LIQUIDATION_500MS_PUSH',
            burstTruncatedFlag: th.burstTruncatedFlag
          }
        });
      }
    }
  }

  handleGate(msg, recvMs) {
    if (msg.event !== 'update' || !msg.channel) return;
    const ch = msg.channel;
    const res = msg.result;
    if (!res) return;

    if (ch === 'futures.book_ticker') {
      const c = this.byGate.get(res.s);
      if (!c) return;
      updateBbo(this.bbo.GATE_USDT.get(c.canonical), {
        bidPx: numOrNull(res.b),
        bidRawQty: numOrNull(res.B),
        askPx: numOrNull(res.a),
        askRawQty: numOrNull(res.A),
        eventTsMs: numOrNull(res.t) ?? numOrNull(msg.time_ms),
        receiptWallMs: recvMs,
        seqId: res.u ?? null,
        eventTsSource: 'EXCHANGE_T_RAW_SIZE_CONTRACTS_UNVERIFIED'
      });
    } else if (ch === 'futures.trades' && Array.isArray(res)) {
      for (const tr of res) {
        const c = this.byGate.get(tr.contract);
        if (!c) continue;
        const sz = numOrNull(tr.size);
        if (!sz) continue;
        const tRaw = numOrNull(tr.create_time_ms) ?? (numOrNull(tr.create_time) ? numOrNull(tr.create_time) * 1000 : null);
        this.flowAgg.addTrade({
          venue: 'GATE_USDT',
          nativeSymbol: tr.contract,
          canonicalSymbol: c.canonical,
          tradeTsMs: tRaw !== null ? Math.round(tRaw) : null,
          receiptWallMs: recvMs,
          price: numOrNull(tr.price),
          rawSize: Math.abs(sz),
          side: sz > 0 ? 'BUY' : 'SELL',
          contractMult: 0,
          multVerified: false, // api.gateio.ws REST unreachable -> NEVER guess quanto_multiplier!
          isStartupTimeMs: this.startWallMs
        });
      }
    } else if (ch === 'futures.tickers' && Array.isArray(res)) {
      for (const tk of res) {
        const c = this.byGate.get(tk.contract);
        if (!c) continue;
        const tkTs = numOrNull(tk.t);
        const envTs = numOrNull(msg.time_ms);
        const rawIv = numOrNull(tk.funding_interval);
        const rawNext = numOrNull(tk.funding_next_apply);
        this.markState.GATE_USDT.set(c.canonical, {
          eventTsMs: tkTs !== null && tkTs > 0 ? tkTs : (envTs !== null && envTs > 0 ? envTs : null),
          eventTsSource: tkTs !== null && tkTs > 0 ? 'TICKER_T' : (envTs !== null && envTs > 0 ? 'WS_ENVELOPE_TIME_MS' : 'MISSING'),
          receiptWallMs: recvMs,
          markPx: numOrNull(tk.mark_price),
          indexPx: numOrNull(tk.index_price),
          lastPx: numOrNull(tk.last),
          announcedFundingRate: numOrNull(tk.funding_rate),
          indicativeFundingRate: numOrNull(tk.funding_rate_indicative),
          fundingIntervalHours: rawIv !== null && rawIv > 0 ? rawIv / 3600 : null,
          fundingIntervalSource: rawIv !== null && rawIv > 0 ? 'GATE_WS_TICKERS' : 'MISSING_OR_ZERO',
          nextFundingTsMs: rawNext !== null && rawNext > 0 ? rawNext * 1000 : null,
          oiRawContracts: numOrNull(tk.total_size),
          vol24hQuoteUsd: numOrNull(tk.volume_24h_quote),
          vol24hBaseReported: numOrNull(tk.volume_24h_base),
          isSettled: false
        });
      }
    } else if (ch === 'futures.candlesticks' && Array.isArray(res)) {
      for (const k of res) {
        if (k.w !== true) continue;
        const name = String(k.n || '');
        const contract = name.startsWith('1m_') ? name.slice(3) : name;
        const c = this.byGate.get(contract);
        if (!c) continue;
        const barOpenTsMs = numOrNull(k.t) !== null ? Number(k.t) * 1000 : null;
        const barCloseTsMs = barOpenTsMs !== null ? barOpenTsMs + 60_000 : null;
        const payload = {
          barOpenTsMs,
          barCloseTsMs,
          o: numOrNull(k.o),
          h: numOrNull(k.h),
          l: numOrNull(k.l),
          c: numOrNull(k.c),
          baseVol: null,
          quoteVol: numOrNull(k.a),
          rawContractVol: numOrNull(k.v),
          unitNote: 'quoteVol=USDT_EXCHANGE_REPORTED; rawContractVol=CONTRACTS_QUANTO_UNVERIFIED',
          isClosed: true
        };
        const v = validateKline1m(payload, recvMs);
        if (!v.ok) { this._bump(this.rejectCounts, `GATE_KLINE:${v.reason}`); continue; }
        this.emit({
          recordType: 'KLINE_1M',
          venue: 'GATE_USDT',
          nativeSymbol: contract,
          canonicalSymbol: c.canonical,
          eventTsMs: barCloseTsMs,
          receiptWallMs: recvMs,
          seqId: barCloseTsMs,
          units: { price: 'USDT', quoteVol: 'USDT_EXCHANGE_REPORTED', rawContractVol: 'CONTRACTS_QUANTO_UNVERIFIED' },
          payload
        }, ['o', 'h', 'l', 'c', 'quoteVol', 'rawContractVol']);
      }
    } else if (ch === 'futures.public_liquidates' && Array.isArray(res)) {
      for (const liq of res) {
        const c = this.byGate.get(liq.contract);
        if (!c) continue;
        const sz = numOrNull(liq.size);
        const tRaw = numOrNull(liq.time) ?? numOrNull(liq.time_ms) ?? numOrNull(msg.time_ms);
        const eventTsMs = tRaw !== null ? (tRaw > 1e12 ? Math.round(tRaw) : Math.round(tRaw * 1000)) : null;
        const th = this.liqThrottler.ingest({ venue: 'GATE_USDT', canonicalSymbol: c.canonical, eventTsMs, receiptWallMs: recvMs, quoteUsd: null, rawQty: sz !== null ? Math.abs(sz) : null, liqSide: 'UNKNOWN' });
        if (!th.emit) continue;
        this.emit({
          recordType: 'LIQ_PRINT',
          venue: 'GATE_USDT',
          nativeSymbol: liq.contract,
          canonicalSymbol: c.canonical,
          eventTsMs,
          receiptWallMs: recvMs,
          seqId: `${eventTsMs}_${liq.size}_${liq.price}`,
          units: { price: 'USDT', rawSignedContracts: 'CONTRACTS_QUANTO_UNVERIFIED', quoteUsd: 'N/A' },
          payload: {
            liqSide: 'RAW_SIGNED_SIZE_SEE_GATE_V4',
            rawSignedContracts: sz,
            priceSemantics: 'GATE_LIQ_ORDER_PRICE',
            price: numOrNull(liq.price),
            quoteUsd: null,
            isThrottledFeed: true,
            feedSemantics: 'GATE_PUBLIC_LIQUIDATES_WS_UNSCALED',
            burstTruncatedFlag: th.burstTruncatedFlag
          }
        });
      }
    }
  }

  emitMinuteRollup() {
    if (this.stopping || !this._checkDeadlineOrStop().ok) return;
    const now = this.nowFn();
    const minCloseTsMs = Math.floor(now / 60_000) * 60_000;
    const minOpenTsMs = minCloseTsMs - 60_000;

    // 1. BOOK_BAND_1M (Binance USD-M, OKX SWAP, Bybit Linear)
    for (const c of this.core) {
      const bnBands = computeBookBands(this.bnBooks.get(c.canonical), { contractMult: 1, multVerified: true });
      this.emit({
        recordType: 'BOOK_BAND_1M',
        venue: 'BINANCE_USDM',
        nativeSymbol: c.native.BINANCE_USDM,
        canonicalSymbol: c.canonical,
        eventTsMs: bnBands.snapshotEventTsMs ?? minCloseTsMs,
        receiptWallMs: now,
        seqId: bnBands.lastUpdateId ?? minCloseTsMs,
        units: { price: 'USDT', depthUsd: 'USDT', obi: 'UNITLESS_RATIO_-1_TO_1', coveredBps: 'BPS_FROM_MID' },
        payload: { minOpenTsMs, minCloseTsMs, ...bnBands }
      }, ['refMidPx', 'maxBidCoveredBps', 'maxAskCoveredBps']);

      const okxMult = this.okxContractMult.get(c.canonical);
      const okxBands = computeBookBands(this.okxBooks.get(c.canonical), { contractMult: okxMult || 0, multVerified: Boolean(okxMult > 0) });
      this.emit({
        recordType: 'BOOK_BAND_1M',
        venue: 'OKX_SWAP',
        nativeSymbol: c.native.OKX_SWAP,
        canonicalSymbol: c.canonical,
        eventTsMs: okxBands.snapshotEventTsMs ?? minCloseTsMs,
        receiptWallMs: now,
        seqId: okxBands.lastUpdateId ?? minCloseTsMs,
        units: { price: 'USDT', depthUsd: 'USDT', obi: 'UNITLESS_RATIO_-1_TO_1', coveredBps: 'BPS_FROM_MID' },
        payload: { minOpenTsMs, minCloseTsMs, ...okxBands }
      }, ['refMidPx', 'maxBidCoveredBps', 'maxAskCoveredBps']);

      const bybBands = computeBookBands(this.bybitBooks.get(c.canonical), { contractMult: 1, multVerified: true });
      this.emit({
        recordType: 'BOOK_BAND_1M',
        venue: 'BYBIT_LINEAR',
        nativeSymbol: c.native.BYBIT_LINEAR,
        canonicalSymbol: c.canonical,
        eventTsMs: bybBands.snapshotEventTsMs ?? minCloseTsMs,
        receiptWallMs: now,
        seqId: bybBands.lastUpdateId ?? minCloseTsMs,
        units: { price: 'USDT', depthUsd: 'USDT', obi: 'UNITLESS_RATIO_-1_TO_1', coveredBps: 'BPS_FROM_MID' },
        payload: { minOpenTsMs, minCloseTsMs, ...bybBands }
      }, ['refMidPx', 'maxBidCoveredBps', 'maxAskCoveredBps']);
    }

    // 2. BBO_1M across all 5 venues
    for (const [venue, map] of Object.entries(this.bbo)) {
      const sizeUnit = venue === 'OKX_SWAP' ? 'CONTRACTS_OKX' : venue === 'GATE_USDT' ? 'CONTRACTS_QUANTO_UNVERIFIED' : 'BASE_TOKEN';
      for (const c of this.core) {
        const tr = map.get(c.canonical);
        if (!tr || !(tr.bidPx > 0) || !(tr.askPx > 0)) continue;
        const okxMult = venue === 'OKX_SWAP' ? this.okxContractMult.get(c.canonical) : null;
        const bidQtyUsd = venue === 'OKX_SWAP' ? (okxMult > 0 && tr.bidRawQty > 0 ? Number((tr.bidPx * tr.bidRawQty * okxMult).toFixed(2)) : null)
          : venue === 'GATE_USDT' ? null
          : (tr.bidRawQty > 0 ? Number((tr.bidPx * tr.bidRawQty).toFixed(2)) : null);
        const askQtyUsd = venue === 'OKX_SWAP' ? (okxMult > 0 && tr.askRawQty > 0 ? Number((tr.askPx * tr.askRawQty * okxMult).toFixed(2)) : null)
          : venue === 'GATE_USDT' ? null
          : (tr.askRawQty > 0 ? Number((tr.askPx * tr.askRawQty).toFixed(2)) : null);
        const mid = (tr.bidPx + tr.askPx) / 2;
        const spreadBps = ((tr.askPx - tr.bidPx) / mid) * 10_000;
        this.emit({
          recordType: 'BBO_1M',
          venue,
          nativeSymbol: c.native[venue],
          canonicalSymbol: c.canonical,
          eventTsMs: tr.lastEventTsMs,
          receiptWallMs: now,
          seqId: tr.lastSeqId ?? minCloseTsMs,
          units: { price: 'USDT', rawQty: sizeUnit, qtyUsd: venue === 'GATE_USDT' ? 'N/A' : 'USDT', spreadBps: 'BPS_FROM_MID' },
          payload: {
            minOpenTsMs,
            minCloseTsMs,
            bidPx: tr.bidPx,
            bidRawQty: tr.bidRawQty,
            bidQtyUsd,
            askPx: tr.askPx,
            askRawQty: tr.askRawQty,
            askQtyUsd,
            spreadBps: Number(spreadBps.toFixed(3)),
            minSpreadBpsInMin: tr.minSpreadBps !== null ? Number(tr.minSpreadBps.toFixed(3)) : null,
            maxSpreadBpsInMin: tr.maxSpreadBps !== null ? Number(tr.maxSpreadBps.toFixed(3)) : null,
            updatesInMin: tr.updatesInMin,
            bboRecvWallMs: tr.lastReceiptWallMs,
            eventTsSource: tr.eventTsSource,
            staleNoUpdateInMin: tr.updatesInMin === 0
          }
        });
        resetBboWindow(tr);
      }
    }

    // 3. MARK_INDEX_PREM_1M (announced funding rate strictly isSettled:false!) + OI_1M
    for (const c of this.core) {
      const bn = this.markState.BINANCE_USDM.get(c.canonical);
      if (bn) {
        this.emit({
          recordType: 'MARK_INDEX_PREM_1M',
          venue: 'BINANCE_USDM',
          nativeSymbol: c.native.BINANCE_USDM,
          canonicalSymbol: c.canonical,
          eventTsMs: bn.eventTsMs,
          receiptWallMs: now,
          units: { markPx: 'USDT', indexPx: 'USDT', premBps: 'BPS', announcedFundingRate: 'FRACTION_PER_INTERVAL' },
          payload: { minOpenTsMs, minCloseTsMs, ...bn }
        });
      }
      const okx = this.markState.OKX_SWAP.get(c.canonical);
      if (okx) {
        this.emit({
          recordType: 'MARK_INDEX_PREM_1M',
          venue: 'OKX_SWAP',
          nativeSymbol: c.native.OKX_SWAP,
          canonicalSymbol: c.canonical,
          eventTsMs: okx.eventTsMs,
          receiptWallMs: now,
          units: { markPx: 'USDT', indexPx: 'USDT', premBps: 'BPS', announcedFundingRate: 'FRACTION_PER_INTERVAL' },
          payload: { minOpenTsMs, minCloseTsMs, ...okx }
        });
      }
      const okxOi = this.okxOiState.get(c.canonical);
      if (okxOi) {
        this.emit({
          recordType: 'OI_1M',
          venue: 'OKX_SWAP',
          nativeSymbol: c.native.OKX_SWAP,
          canonicalSymbol: c.canonical,
          eventTsMs: okxOi.eventTsMs,
          receiptWallMs: now,
          units: { oiContracts: 'CONTRACTS_OKX', oiBase: 'BASE_TOKEN', oiQuoteUsd: 'USDT', oiUnit: 'BASE_TOKEN_AND_USDT_OKX_REPORTED' },
          payload: { minOpenTsMs, minCloseTsMs, ...okxOi, oiUnit: 'BASE_TOKEN_AND_USDT_OKX_REPORTED' }
        });
      }
      const byb = this.markState.BYBIT_LINEAR.get(c.canonical);
      if (byb) {
        const markPx = numOrNull(byb.markPrice);
        const indexPx = numOrNull(byb.indexPrice);
        this.emit({
          recordType: 'MARK_INDEX_PREM_1M',
          venue: 'BYBIT_LINEAR',
          nativeSymbol: c.native.BYBIT_LINEAR,
          canonicalSymbol: c.canonical,
          eventTsMs: byb._ts,
          receiptWallMs: now,
          units: { markPx: 'USDT', indexPx: 'USDT', premBps: 'BPS', announcedFundingRate: 'FRACTION_PER_INTERVAL' },
          payload: {
            minOpenTsMs,
            minCloseTsMs,
            markPx,
            indexPx,
            premBps: markPx > 0 && indexPx > 0 ? Number((((markPx - indexPx) / indexPx) * 10_000).toFixed(4)) : null,
            announcedFundingRate: numOrNull(byb.fundingRate),
            nextFundingTsMs: numOrNull(byb.nextFundingTime),
            fundingIntervalHours: (() => {
              const fromTk = numOrNull(byb.fundingIntervalHour);
              if (fromTk !== null && fromTk > 0) return fromTk;
              return this.bybitFundingIntervalH.has(c.native.BYBIT_LINEAR) ? this.bybitFundingIntervalH.get(c.native.BYBIT_LINEAR) : null;
            })(),
            fundingIntervalSource: (() => {
              const fromTk = numOrNull(byb.fundingIntervalHour);
              if (fromTk !== null && fromTk > 0) return 'BYBIT_WS_TICKERS';
              return this.bybitFundingIntervalH.has(c.native.BYBIT_LINEAR) ? 'BYBIT_INSTRUMENTS_INFO' : 'MISSING_NOT_DEFAULTED';
            })(),
            fundingTsSemantics: 'TICKER_LAST_DELTA_TS_NOT_FUNDING_CHANGE_TS',
            isSettled: false
          }
        });
        const oiBase = numOrNull(byb.openInterest);
        const oiQuoteUsd = numOrNull(byb.openInterestValue);
        if (oiBase !== null || oiQuoteUsd !== null) {
          this.emit({
            recordType: 'OI_1M',
            venue: 'BYBIT_LINEAR',
            nativeSymbol: c.native.BYBIT_LINEAR,
            canonicalSymbol: c.canonical,
            eventTsMs: byb._ts,
            receiptWallMs: now,
            units: { oiBase: 'BASE_TOKEN_BYBIT_REPORTED', oiQuoteUsd: 'USDT_BYBIT_REPORTED', singleOpenInterest: 'BASE_TOKEN_SINGLE_SIDED' },
            payload: {
              minOpenTsMs,
              minCloseTsMs,
              oiBase,
              oiQuoteUsd,
              singleOpenInterest: numOrNull(byb.singleOpenInterest),
              singleOpenInterestValue: numOrNull(byb.singleOpenInterestValue),
              oiUnit: 'BASE_TOKEN_AND_USDT_BYBIT_REPORTED'
            }
          });
        }
      }
      const gt = this.markState.GATE_USDT.get(c.canonical);
      if (gt) {
        const premBps = gt.markPx > 0 && gt.indexPx > 0 ? Number((((gt.markPx - gt.indexPx) / gt.indexPx) * 10_000).toFixed(4)) : null;
        this.emit({
          recordType: 'MARK_INDEX_PREM_1M',
          venue: 'GATE_USDT',
          nativeSymbol: c.native.GATE_USDT,
          canonicalSymbol: c.canonical,
          eventTsMs: gt.eventTsMs,
          receiptWallMs: now,
          units: { markPx: 'USDT', indexPx: 'USDT', premBps: 'BPS', announcedFundingRate: 'FRACTION_PER_INTERVAL', oiRawContracts: 'CONTRACTS_QUANTO_UNVERIFIED', vol24hQuoteUsd: 'USDT_EXCHANGE_REPORTED' },
          payload: { minOpenTsMs, minCloseTsMs, ...gt, premBps }
        });
      }
    }

    // 4. Closed FLOW_1M bars (OKX, Bybit, Gate)
    for (const f of this.flowAgg.flushClosedBefore(minCloseTsMs, now)) {
      this.emit({
        recordType: 'FLOW_1M',
        venue: f.venue,
        nativeSymbol: f.nativeSymbol,
        canonicalSymbol: f.canonicalSymbol,
        eventTsMs: f.eventTsMs,
        receiptWallMs: f.receiptWallMs,
        seqId: f.barCloseTsMs,
        units: f.multVerified
          ? { buyBase: 'BASE_TOKEN', sellBase: 'BASE_TOKEN', buyQuoteUsd: 'USDT', sellQuoteUsd: 'USDT' }
          : { buyRawContracts: 'CONTRACTS_QUANTO_UNVERIFIED', sellRawContracts: 'CONTRACTS_QUANTO_UNVERIFIED', quoteUsd: 'N/A' },
        payload: f
      }, ['buyTrades', 'sellTrades', 'buyRawContracts', 'sellRawContracts']);
    }

    // 5. Liquidation burst overflow summaries
    for (const ov of this.liqThrottler.flushOverflows(minOpenTsMs)) {
      this.emit({
        recordType: 'LIQ_OVERFLOW_1M',
        venue: ov.venue,
        nativeSymbol: 'CORE_12',
        canonicalSymbol: 'ALL_CORE',
        eventTsMs: ov.minCloseTsMs,
        receiptWallMs: now,
        units: { overflowUsd: 'USDT_IF_VERIFIED', overflowRawQty: 'VENUE_NATIVE' },
        payload: ov
      });
    }

    // Slow, rate-safe recovery for any Binance book awaiting snapshot after a rapid reconnect (respects 12s cooldown + 18/min cap + shared-IP weight)
    let recovered = 0;
    if ((this.lastWeight1m.BINANCE_USDM || 0) < 800) {
      for (const c of this.core) {
        if (recovered >= 2) break;
        const b = this.bnBooks.get(c.canonical);
        if (b && b.needSnapshot) {
          recovered += 1;
          this.fetchBinanceSnapshot(c.canonical).catch(() => {});
        }
      }
    }

    // 6. HEALTH_1M + deduper prune + block flush check + status snapshot
    this.deduper.prune(now);
    const ba = this.storage ? this.storage.getByteAccounting() : null;
    const elapsedHrs = Math.max(1 / 60, (now - this.startWallMs) / 3_600_000);
    const bytesPerHour = ba ? Math.round(ba.dirTotalBytes / elapsedHrs) : 0;
    const mem = process.memoryUsage();
    const bnSynced = [...this.bnBooks.values()].filter((b) => b.synced).length;
    const okxSynced = [...this.okxBooks.values()].filter((b) => b.synced).length;
    const bybSynced = [...this.bybitBooks.values()].filter((b) => b.synced).length;

    this.emit({
      recordType: 'HEALTH_1M',
      venue: 'SYSTEM',
      nativeSymbol: 'COLLECTOR',
      canonicalSymbol: 'SYSTEM',
      eventTsMs: minCloseTsMs,
      receiptWallMs: now,
      units: { heapUsedBytes: 'BYTES', rssBytes: 'BYTES', dirTotalBytes: 'BYTES' },
      payload: {
        elapsedSec: Math.round((now - this.startWallMs) / 1000),
        remainingSec: Math.max(0, Math.round(this.deadline.check(now, this.monoFn()).remainingMs / 1000)),
        heapUsedBytes: mem.heapUsed,
        rssBytes: mem.rss,
        dirTotalBytes: ba?.dirTotalBytes ?? 0,
        pendingRawBytes: ba?.pendingRawBytes ?? 0,
        bytesPerHourEst: bytesPerHour,
        projected24hBytes: bytesPerHour * 24,
        syncedBooks: { BINANCE_USDM: bnSynced, OKX_SWAP: okxSynced, BYBIT_LINEAR: bybSynced },
        wsConnected: Object.fromEntries(Object.entries(this.wsState).map(([k, v]) => [k, { connected: v.connected, reconnects: v.reconnects, msgCount: v.msgCount }])),
        duplicatesSkipped: this.deduper.duplicateCount,
        conflictsQuarantined: this.deduper.conflictCount,
        lastWeight1m: this.lastWeight1m,
        hostGuard: this.lastHostCheck ? { ok: this.lastHostCheck.ok, freeDiskGiB: roundPx(this.lastHostCheck.snapshot.freeDiskGiB, 5), memFreePct: this.lastHostCheck.snapshot.memFreePct, freeSwapGiB: roundPx(this.lastHostCheck.snapshot.freeSwapGiB, 5) } : null
      }
    });

    if (this.stopping || !this._checkDeadlineOrStop().ok) return;
    const flushEvery = this.firstBlockFlushed ? this.limits.blockFlushIntervalMs : this.limits.initialBlockFlushAfterMs;
    if (now - this.lastBlockFlushMs >= flushEvery) {
      this._flushBlockSafe(this.firstBlockFlushed ? 'INTERVAL_15M' : 'INITIAL_VERIFY_FLUSH');
    }
    this.writeStatusSnapshot();
  }

  writeStatusSnapshot() {
    if (!this.writesEnabled || !this.storage || this.stopping || this.storage.byteCapTripped) return { written: false, reason: 'SKIPPED' };
    if (!this._checkDeadlineOrStop().ok) return { written: false, reason: 'DEADLINE_REACHED' };
    const now = this.nowFn();
    const dl = this.deadline.check(now, this.monoFn());
    if (!dl.ok) return { written: false, reason: dl.reason };
    const ba = this.storage.getByteAccounting();
    const elapsedHrs = Math.max(1 / 60, (now - this.startWallMs) / 3_600_000);
    const obj = {
      runId: this.runId,
      pid: process.pid,
      state: this.stopping ? 'STOPPED' : 'RUNNING',
      stopReason: this.stopReason,
      startUtc: new Date(this.startWallMs).toISOString(),
      startAst: toAstIso(this.startWallMs),
      deadlineUtc: new Date(this.deadline.deadlineWallMs).toISOString(),
      deadlineAst: toAstIso(this.deadline.deadlineWallMs),
      updatedUtc: new Date(now).toISOString(),
      elapsedSec: Math.round(dl.wallElapsedMs / 1000),
      remainingSec: Math.max(0, Math.round(dl.remainingMs / 1000)),
      bytes: ba,
      bytesPerHourEst: Math.round(ba.dirTotalBytes / elapsedHrs),
      projected24hBytes: Math.round((ba.dirTotalBytes / elapsedHrs) * 24),
      syncedBooks: {
        BINANCE_USDM: [...this.bnBooks.values()].filter((b) => b.synced).length,
        OKX_SWAP: [...this.okxBooks.values()].filter((b) => b.synced).length,
        BYBIT_LINEAR: [...this.bybitBooks.values()].filter((b) => b.synced).length
      },
      wsState: Object.fromEntries(Object.entries(this.wsState).map(([k, v]) => [k, { connected: v.connected, reconnects: v.reconnects, msgCount: v.msgCount, lastMsgMs: v.lastMsgMs }])),
      lastHostCheck: this.lastHostCheck,
      clockCheckLast: this.clockCheckLast,
      lastWeight1m: this.lastWeight1m,
      freshSamples: this.freshSamples,
      rejectCounts: this.rejectCounts,
      gapCounts: this.gapCounts,
      duplicatesSkipped: this.deduper.duplicateCount,
      conflictsQuarantined: this.deduper.conflictCount,
      restCallCount: this.restCallCount,
      recordTypeCounts: this.storage.recordTypeCounts,
      venueCounts: this.storage.venueCounts
    };
    return this.storage.writeStatusSnapshot(obj);
  }

  scheduleNextMinuteRollup() {
    if (this.stopping || !this._checkDeadlineOrStop().ok) return;
    const now = this.nowFn();
    const nextMin = (Math.floor(now / 60_000) + 1) * 60_000 + 3000;
    const desired = Math.max(500, nextMin - now);
    const delay = clampTimeoutMs(desired, this.deadline, now, this.monoFn());
    if (delay <= 0 || delay < desired) {
      // Do not schedule a rollup at/past the deadline!
      return;
    }
    const t = this.setTimeoutFn(() => {
      if (this.stopping || !this._checkDeadlineOrStop().ok) return;
      this.emitMinuteRollup();
      this.scheduleNextMinuteRollup();
    }, delay);
    this.timers.push(t);
  }

  async start() {
    // Always verify host guards immediately before starting!
    const preGuard = await this.runHostGuardCheck('startup_preflight');
    if (!preGuard.ok) {
      console.error(JSON.stringify({ status: 'BLOCKED_HOST_GUARD', reasons: preGuard.reasons, snapshot: preGuard.snapshot }));
      return { ok: false, status: 'BLOCKED_HOST_GUARD', reasons: preGuard.reasons, exitCode: 4 };
    }

    if (this.smokeTest) {
      await this.checkClockOffset();
      await this.fetchInstrumentMeta();
      if (!this.stopping && this._checkDeadlineOrStop().ok) {
        this.startAllStreams();
        await this._clampSleep(this.smokeMs);
      }
      const summary = {
        status: this.stopping ? this.stopReason : 'SMOKE_TEST_OK',
        exitCode: this.stopping ? this.exitCode : 0,
        writesEnabled: false,
        clockCheck: this.clockCheckLast,
        okxVerifiedMultCount: this.okxContractMult.size,
        bnSynced: [...this.bnBooks.values()].filter((b) => b.synced).length,
        okxSynced: [...this.okxBooks.values()].filter((b) => b.synced).length,
        bybitSynced: [...this.bybitBooks.values()].filter((b) => b.synced).length,
        wsState: Object.fromEntries(Object.entries(this.wsState).map(([k, v]) => [k, { connected: v.connected, msgCount: v.msgCount, reconnects: v.reconnects }])),
        freshSamples: this.freshSamples,
        smokeMsgCounts: this.smokeMsgCounts,
        lastWeight1m: this.lastWeight1m,
        rejectCounts: this.rejectCounts,
        gapCounts: this.gapCounts,
        restCallCount: this.restCallCount,
        hostAfter: this.hostProbeFn('/System/Volumes/Data')
      };
      if (!this.stopping) {
        await this.stop('SMOKE_TEST_COMPLETE', 0);
      }
      return summary;
    }

    // Acquire unique lock BEFORE creating/writing data directories (also checks fresh runDir & byte budget!)
    const lockRes = acquireLock({
      lockPath: this.lockPath,
      runId: this.runId,
      entryScript: __filename,
      pid: process.pid,
      startWallMs: this.startWallMs,
      limits: this.limits
    });
    if (!lockRes.ok) {
      console.error(JSON.stringify({ status: 'BLOCKED_LOCK', reason: lockRes.reason }));
      return { ok: false, status: 'BLOCKED_LOCK', reason: lockRes.reason, exitCode: 4 };
    }
    this.lockInfo = lockRes.lock;

    try {
      this.storage.init();
    } catch (err) {
      releaseLock(this.lockPath, this.lockInfo.ownershipToken, process.pid);
      console.error(JSON.stringify({ status: 'BLOCKED_RUN_DIR', reason: err.message }));
      return { ok: false, status: 'BLOCKED_RUN_DIR', reason: err.message, exitCode: 4 };
    }

    if (this.registerSignals) {
      process.on('SIGINT', () => { this.stop('SIGNAL_SIGINT', 0); });
      process.on('SIGTERM', () => { this.stop('SIGNAL_SIGTERM', 0); });
      process.on('uncaughtException', (err) => {
        this.storage?.log('error', 'uncaught_exception', { err: err.message });
        this.stop(`UNCAUGHT_EXCEPTION:${err.message}`, 2);
      });
      process.on('unhandledRejection', (err) => {
        this.storage?.log('error', 'unhandled_rejection', { err: String(err?.message || err) });
        this.stop(`UNHANDLED_REJECTION:${String(err?.message || err)}`, 2);
      });
    }

    // Reject startup log if initialization already crossed the absolute deadline!
    if (!this._checkDeadlineOrStop().ok) {
      return this._exitPromiseResult ?? { ok: true, status: 'STOPPED_AT_DEADLINE_INIT', stopReason: this.stopReason, exitCode: this.exitCode, manifestRes: this._lastManifestRes };
    }

    this.storage.log('info', 'pilot_started', {
      runId: this.runId,
      pid: process.pid,
      preregHash: this.preregHash,
      startUtc: new Date(this.startWallMs).toISOString(),
      startAst: toAstIso(this.startWallMs),
      deadlineUtc: new Date(this.deadline.deadlineWallMs).toISOString(),
      deadlineAst: toAstIso(this.deadline.deadlineWallMs),
      limits: this.limits,
      preflightGuard: preGuard.snapshot
    });

    // Startup REST metadata & clock check (all check deadline before & after awaits!)
    await this.checkClockOffset();
    await this.fetchInstrumentMeta();
    if (this.stopping || !this._checkDeadlineOrStop().ok) {
      return this._exitPromiseResult ?? { ok: this.exitCode === 0, status: 'STOPPED_DURING_INIT', stopReason: this.stopReason, exitCode: this.exitCode, manifestRes: this._lastManifestRes };
    }

    this.startAllStreams();

    // Deadline hard timer strictly uses REMAINING time (never full maxElapsedMs!)
    const dlNow = this.deadline.check(this.nowFn(), this.monoFn());
    if (!dlNow.ok) {
      await this.stop(dlNow.reason, 0);
      return this._exitPromiseResult ?? { ok: true, stopReason: this.stopReason, exitCode: 0, manifestRes: this._lastManifestRes };
    }
    const dlTimer = this.setTimeoutFn(() => {
      const check = this.deadline.check(this.nowFn(), this.monoFn());
      this.stop(check.ok ? 'DEADLINE_REACHED_24H' : check.reason, 0);
    }, Math.min(2_147_483_647, Math.max(1, Math.floor(dlNow.remainingMs))));
    this.timers.push(dlTimer);

    // Periodic host & deadline guard check (every 30s — low CPU)
    const guardTimer = this.setIntervalFn(() => {
      const dl = this.deadline.check(this.nowFn(), this.monoFn());
      if (!dl.ok) { this.stop(dl.reason, 0); return; }
      this.runHostGuardCheck('periodic_30s').catch(() => {});
    }, this.limits.hostCheckIntervalMs);
    this.timers.push(guardTimer);

    // Initial OI & funding settle reconcile after startup settles, clamped to remaining deadline
    const oiDelay = clampTimeoutMs(20_000, this.deadline, this.nowFn(), this.monoFn());
    if (oiDelay > 0 && oiDelay >= 20_000) {
      this.timers.push(this.setTimeoutFn(() => { this.pollBinanceOi5m().catch(() => {}); }, oiDelay));
    }
    const fDelay = clampTimeoutMs(30_000, this.deadline, this.nowFn(), this.monoFn());
    if (fDelay > 0 && fDelay >= 30_000) {
      this.timers.push(this.setTimeoutFn(() => { this.reconcileFundingSettlements().catch(() => {}); }, fDelay));
    }

    // Steady-state 5m Binance OI poll & 60m funding settlement reconcile + clock check
    if (dlNow.remainingMs > 300_000) {
      this.timers.push(this.setIntervalFn(() => {
        if (!this._checkDeadlineOrStop().ok) return;
        this.pollBinanceOi5m().catch(() => {});
      }, 300_000));
    }
    if (dlNow.remainingMs > 3_600_000) {
      this.timers.push(this.setIntervalFn(() => {
        if (!this._checkDeadlineOrStop().ok) return;
        this.checkClockOffset().catch(() => {});
        this.reconcileFundingSettlements().catch(() => {});
      }, 3_600_000));
    }

    this.scheduleNextMinuteRollup();
    this.writeStatusSnapshot();

    return new Promise((resolve) => {
      if (this.stopping && this._exitPromiseResult) {
        resolve(this._exitPromiseResult);
      } else {
        this.onExitResolve = resolve;
      }
    });
  }

  async stop(reason, exitCode = 0) {
    if (this.stopping) return this._exitPromiseResult;
    this.stopping = true;
    this.stopReason = reason;
    this.exitCode = exitCode;

    for (const t of this.timers) {
      this.clearTimeoutFn(t);
      this.clearIntervalFn(t);
    }
    this.timers = [];
    for (const h of this.wsHandles.values()) {
      try { h.close(); } catch {}
    }
    this.wsHandles.clear();

    const stopNowMs = this.nowFn();
    const stopMonoNs = this.monoFn();
    const dlAtStop = this.deadline.check(stopNowMs, stopMonoNs);
    const deadlineExceededAtStop = !dlAtStop.ok || String(reason || '').startsWith('DEADLINE_');

    if (this.storage && this.writesEnabled) {
      // STRICT RULE: Reject ALL data/block/log/status writes at or after deadline!
      // Only allow bounded final metadata (FINAL_MANIFEST.json + compact STOP_STATUS.json) from reserved pool.
      if (!deadlineExceededAtStop && !this.storage.byteCapTripped && !this.storage.writeErrorTripped && reason !== 'ACTIVE_BYTE_CAP_REACHED') {
        try {
          this.storage.flushBlock({ reason: `FINAL_FLUSH:${reason}`, nowMs: stopNowMs });
        } catch (e) {
          if (this.deadline.check(this.nowFn(), this.monoFn()).ok) {
            this.storage.log('error', 'final_flush_error', { err: e.message });
          }
        }
        const postFlushDl = this.deadline.check(this.nowFn(), this.monoFn());
        if (postFlushDl.ok) {
          this.storage.log('info', 'pilot_stopped', { reason, exitCode });
        }
      }
      const postStopDl = this.deadline.check(this.nowFn(), this.monoFn());
      const finalDeadlineExceeded = deadlineExceededAtStop || !postStopDl.ok;
      const manifestRes = this.storage.writeFinalManifest({
        stopReason: reason,
        exitCode,
        deadlineExceededAtStop: finalDeadlineExceeded,
        startUtc: new Date(this.startWallMs).toISOString(),
        startAst: toAstIso(this.startWallMs),
        deadlineUtc: new Date(this.deadline.deadlineWallMs).toISOString(),
        deadlineAst: toAstIso(this.deadline.deadlineWallMs),
        stoppedUtc: new Date(stopNowMs).toISOString(),
        stoppedAst: toAstIso(stopNowMs),
        elapsedMs: stopNowMs - this.startWallMs,
        preregHash: this.preregHash,
        lastHostCheck: this.lastHostCheck,
        clockCheckLast: this.clockCheckLast,
        lastWeight1m: this.lastWeight1m,
        duplicatesSkipped: this.deduper.duplicateCount,
        conflictsQuarantined: this.deduper.conflictCount,
        rejectCounts: this.rejectCounts,
        gapCounts: this.gapCounts,
        freshSamples: this.freshSamples,
        restCallCount: this.restCallCount
      });
      this._lastManifestRes = manifestRes;
      if (this.lockInfo) {
        releaseLock(this.lockPath, this.lockInfo.ownershipToken, process.pid);
      }
      const result = { ok: exitCode === 0, stopReason: reason, exitCode, deadlineExceededAtStop, manifestRes };
      this._exitPromiseResult = result;
      if (this.onExitResolve) {
        this.onExitResolve(result);
      }
      return result;
    }
    const result = { ok: exitCode === 0, stopReason: reason, exitCode, deadlineExceededAtStop };
    this._exitPromiseResult = result;
    if (this.onExitResolve) {
      this.onExitResolve(result);
    }
    return result;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const prereg = JSON.parse(fs.readFileSync(args.preregPath, 'utf8'));

  if (args.smokeTest) {
    const c = new PilotCollector({
      prereg,
      runDir: null,
      runId: 'smoke_readonly',
      writesEnabled: false,
      smokeTest: true,
      smokeMs: Math.min(30_000, Math.max(4_000, args.smokeMs))
    });
    const res = await c.start();
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.exitCode ?? 0);
  }

  // Writes MUST be explicitly activated via --enable-writes + --run-dir + active approval JSON file!
  const auth = assertWritesAuthorized({
    enableWrites: args.enableWrites,
    runDir: args.runDir,
    approvalFile: args.approvalFile
  });
  if (!auth.ok) {
    console.error(JSON.stringify({ status: 'WRITES_DISABLED_BLOCKED', reason: auth.reason }));
    process.exit(4);
  }

  const resolvedRunDir = path.resolve(args.runDir);
  const collector = new PilotCollector({
    prereg,
    runDir: resolvedRunDir,
    runId: auth.approval.runId,
    writesEnabled: true,
    smokeTest: false,
    maxElapsedMsOverride: args.maxElapsedMs
  });
  const res = await collector.start();
  process.exit(res.exitCode ?? 0);
}

if (path.resolve(process.argv[1] || '') === __filename) {
  main().catch((err) => {
    console.error(JSON.stringify({ status: 'FATAL', err: err.message }));
    process.exit(1);
  });
}
