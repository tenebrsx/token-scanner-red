/**
 * Record envelope builder, validators, dedupe & conflict quarantine,
 * clock-skew guard, flow-minute aggregator, liquidation throttle/overflow aggregator,
 * and unsupported-venue handler. Zero fabrication, zero silent overwrites.
 */

export const SCHEMA_ID = 'fresh_data_pilot_24h_v1';

export function isFinitePos(x) {
  return typeof x === 'number' && Number.isFinite(x) && x > 0;
}

export function isFiniteNonNeg(x) {
  return typeof x === 'number' && Number.isFinite(x) && x >= 0;
}

export function buildEnvelope({
  recordType,
  venue,
  nativeSymbol,
  canonicalSymbol,
  eventTsMs,
  receiptWallMs,
  monotonicNs = null,
  seqId = null,
  units,
  payload
}) {
  if (!recordType || !venue || !nativeSymbol || !canonicalSymbol) {
    return { ok: false, reason: 'MISSING_IDENTITY_FIELD' };
  }
  if (!Number.isInteger(receiptWallMs) || receiptWallMs <= 0) {
    return { ok: false, reason: 'INVALID_RECEIPT_WALL_MS' };
  }
  if (eventTsMs !== null && (!Number.isInteger(eventTsMs) || eventTsMs <= 0)) {
    return { ok: false, reason: 'INVALID_EVENT_TS_MS' };
  }
  if (eventTsMs !== null && eventTsMs > receiptWallMs + 2000) {
    return { ok: false, reason: `CLOCK_SKEW_FUTURE:${eventTsMs - receiptWallMs}ms` };
  }
  if (!units || typeof units !== 'object' || Object.keys(units).length === 0) {
    return { ok: false, reason: 'MISSING_UNITS' };
  }
  if (!payload || typeof payload !== 'object') {
    return { ok: false, reason: 'MISSING_PAYLOAD' };
  }
  return {
    ok: true,
    record: {
      schemaId: SCHEMA_ID,
      recordType,
      venue,
      nativeSymbol,
      canonicalSymbol,
      eventTsMs,
      receiptWallMs,
      monotonicNs: monotonicNs !== null ? String(monotonicNs) : null,
      seqId: seqId !== null && seqId !== undefined ? String(seqId) : null,
      units,
      ...payload
    }
  };
}

export function validateKline1m(k, receiptWallMs) {
  if (!k || k.isClosed !== true) return { ok: false, reason: 'KLINE_NOT_CLOSED' };
  if (!Number.isInteger(k.barOpenTsMs) || !Number.isInteger(k.barCloseTsMs)) return { ok: false, reason: 'KLINE_BAD_TS' };
  if (k.barCloseTsMs !== k.barOpenTsMs + 60_000) return { ok: false, reason: 'KLINE_BAD_SPAN' };
  if (k.barCloseTsMs > receiptWallMs + 2000) return { ok: false, reason: 'KLINE_FUTURE_CLOSE' };
  if (!isFinitePos(k.o) || !isFinitePos(k.h) || !isFinitePos(k.l) || !isFinitePos(k.c)) return { ok: false, reason: 'KLINE_BAD_OHLC' };
  if (k.h < k.l || k.h < Math.max(k.o, k.c) || k.l > Math.min(k.o, k.c)) return { ok: false, reason: 'KLINE_OHLC_INVARIANT' };
  if (!isFiniteNonNeg(k.baseVol) && k.baseVol !== null) return { ok: false, reason: 'KLINE_BAD_BASE_VOL' };
  if (!isFiniteNonNeg(k.quoteVol) && k.quoteVol !== null) return { ok: false, reason: 'KLINE_BAD_QUOTE_VOL' };
  return { ok: true };
}

export function validateFundingSettle(f, receiptWallMs) {
  if (!f || f.isSettled !== true) return { ok: false, reason: 'FUNDING_NOT_SETTLED' };
  if (!Number.isInteger(f.fundingTimeMs) || f.fundingTimeMs <= 0) return { ok: false, reason: 'FUNDING_BAD_TS' };
  if (f.fundingTimeMs > receiptWallMs + 2000) return { ok: false, reason: 'FUNDING_FUTURE_TS' };
  if (typeof f.fundingRate !== 'number' || !Number.isFinite(f.fundingRate)) return { ok: false, reason: 'FUNDING_BAD_RATE' };
  return { ok: true };
}

export function buildUnsupportedRecord({ venue, nativeSymbol, canonicalSymbol, recordType, reason, receiptWallMs }) {
  return buildEnvelope({
    recordType: 'AVAILABILITY_NA',
    venue,
    nativeSymbol,
    canonicalSymbol,
    eventTsMs: null,
    receiptWallMs,
    units: { status: 'STRING' },
    payload: { unavailableRecordType: recordType, status: 'N/A', reason }
  }).record;
}

function compareFieldValues(key, a, b) {
  if (a === b) return true;
  if (typeof a !== 'number' || typeof b !== 'number') return String(a ?? '') === String(b ?? '');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  if (key.toLowerCase().includes('rate') || key.toLowerCase().includes('funding')) {
    return Math.abs(a - b) <= 1e-8;
  }
  const denom = Math.max(1e-12, Math.abs(a), Math.abs(b));
  return Math.abs(a - b) / denom <= 1e-10;
}

export class BoundedDeduper {
  constructor({ maxBucketsMs = 15 * 60_000, maxFundingKeys = 2000 } = {}) {
    this.maxBucketsMs = maxBucketsMs;
    this.maxFundingKeys = maxFundingKeys;
    this.seen = new Map();
    this.seenFunding = new Map();
    this.duplicateCount = 0;
    this.conflictCount = 0;
  }

  check(record, compareFields) {
    if (!record?.recordType || !record?.venue || !record?.nativeSymbol) {
      return { action: 'REJECT', reason: 'MISSING_DEDUPE_FIELDS' };
    }
    const isFunding = record.recordType === 'FUNDING_SETTLE';
    const rawTs = record.barCloseTsMs ?? record.bucketCloseTsMs ?? record.fundingTimeMs ?? record.eventTsMs ?? record.receiptWallMs;
    const bucketMs = isFunding ? Number(rawTs) : Math.round(Number(rawTs) / 60_000) * 60_000;
    const key = `${record.recordType}|${record.venue}|${record.nativeSymbol}|${bucketMs}`;
    const store = isFunding ? this.seenFunding : this.seen;
    const sig = {};
    for (const f of compareFields) sig[f] = record[f];

    if (store.has(key)) {
      const prev = store.get(key).sig;
      const diffs = [];
      for (const f of compareFields) {
        if (!compareFieldValues(f, prev[f], sig[f])) {
          diffs.push({ field: f, prev: prev[f], incoming: sig[f] });
        }
      }
      if (diffs.length === 0) {
        this.duplicateCount += 1;
        return { action: 'DUPLICATE_SKIP', key };
      }
      this.conflictCount += 1;
      return { action: 'CONFLICT_QUARANTINE', key, diffs };
    }
    store.set(key, { bucketMs, sig });
    if (isFunding && store.size > this.maxFundingKeys) {
      const oldestKey = store.keys().next().value;
      store.delete(oldestKey);
    }
    return { action: 'ACCEPT', key };
  }

  prune(nowMs) {
    const cutoff = nowMs - this.maxBucketsMs;
    for (const [k, v] of this.seen) {
      if (v.bucketMs < cutoff) this.seen.delete(k);
    }
  }
}

export class FlowMinuteAggregator {
  constructor() {
    this.buckets = new Map();
    this.startedAtByKey = new Map();
  }

  addTrade({ venue, nativeSymbol, canonicalSymbol, tradeTsMs, receiptWallMs, price, rawSize, side, contractMult = 1, multVerified = true, isStartupTimeMs = 0 }) {
    if (!Number.isInteger(tradeTsMs) || tradeTsMs <= 0) return { ok: false, reason: 'BAD_TRADE_TS' };
    if (tradeTsMs > receiptWallMs + 2000) return { ok: false, reason: 'CLOCK_SKEW_FUTURE' };
    if (!isFinitePos(price) || !isFinitePos(rawSize)) return { ok: false, reason: 'BAD_TRADE_PX_OR_SZ' };
    if (side !== 'BUY' && side !== 'SELL') return { ok: false, reason: 'BAD_TRADE_SIDE' };

    const minOpen = Math.floor(tradeTsMs / 60_000) * 60_000;
    const key = `${venue}|${nativeSymbol}`;
    let b = this.buckets.get(key);
    if (!b || b.minOpenTsMs !== minOpen) {
      b = {
        venue,
        nativeSymbol,
        canonicalSymbol,
        minOpenTsMs: minOpen,
        minCloseTsMs: minOpen + 60_000,
        firstTradeTsMs: tradeTsMs,
        lastTradeTsMs: tradeTsMs,
        localRecvLastMs: receiptWallMs,
        buyBase: 0,
        sellBase: 0,
        buyQuoteUsd: 0,
        sellQuoteUsd: 0,
        buyRawContracts: 0,
        sellRawContracts: 0,
        buyTrades: 0,
        sellTrades: 0,
        maxSingleTradeUsd: 0,
        maxSingleRawContracts: 0,
        multVerified,
        isPartialMinute: isStartupTimeMs > minOpen + 1000
      };
      this.buckets.set(key, b);
    }
    b.firstTradeTsMs = Math.min(b.firstTradeTsMs, tradeTsMs);
    b.lastTradeTsMs = Math.max(b.lastTradeTsMs, tradeTsMs);
    b.localRecvLastMs = Math.max(b.localRecvLastMs, receiptWallMs);
    if (side === 'BUY') {
      b.buyRawContracts += rawSize;
      b.buyTrades += 1;
      if (multVerified && contractMult > 0) {
        const base = rawSize * contractMult;
        const usd = base * price;
        b.buyBase += base;
        b.buyQuoteUsd += usd;
        if (usd > b.maxSingleTradeUsd) b.maxSingleTradeUsd = usd;
      }
      if (rawSize > b.maxSingleRawContracts) b.maxSingleRawContracts = rawSize;
    } else {
      b.sellRawContracts += rawSize;
      b.sellTrades += 1;
      if (multVerified && contractMult > 0) {
        const base = rawSize * contractMult;
        const usd = base * price;
        b.sellBase += base;
        b.sellQuoteUsd += usd;
        if (usd > b.maxSingleTradeUsd) b.maxSingleTradeUsd = usd;
      }
      if (rawSize > b.maxSingleRawContracts) b.maxSingleRawContracts = rawSize;
    }
    return { ok: true };
  }

  flushClosedBefore(closeTsCutoffMs, receiptWallMs) {
    const out = [];
    for (const [key, b] of this.buckets) {
      if (b.minCloseTsMs <= closeTsCutoffMs) {
        this.buckets.delete(key);
        const r = (x, d = 4) => Number(x.toFixed(d));
        out.push({
          venue: b.venue,
          nativeSymbol: b.nativeSymbol,
          canonicalSymbol: b.canonicalSymbol,
          eventTsMs: b.minCloseTsMs,
          receiptWallMs,
          barOpenTsMs: b.minOpenTsMs,
          barCloseTsMs: b.minCloseTsMs,
          firstTradeTsMs: b.firstTradeTsMs,
          lastTradeTsMs: b.lastTradeTsMs,
          localRecvLastMs: b.localRecvLastMs,
          buyBase: b.multVerified ? r(b.buyBase, 6) : null,
          sellBase: b.multVerified ? r(b.sellBase, 6) : null,
          buyQuoteUsd: b.multVerified ? r(b.buyQuoteUsd, 2) : null,
          sellQuoteUsd: b.multVerified ? r(b.sellQuoteUsd, 2) : null,
          buyRawContracts: r(b.buyRawContracts, 6),
          sellRawContracts: r(b.sellRawContracts, 6),
          buyTrades: b.buyTrades,
          sellTrades: b.sellTrades,
          maxSingleTradeUsd: b.multVerified ? r(b.maxSingleTradeUsd, 2) : null,
          maxSingleRawContracts: r(b.maxSingleRawContracts, 6),
          isPartialMinute: b.isPartialMinute,
          unitTag: b.multVerified ? 'BASE_TOKEN_AND_USDT' : 'CONTRACTS_QUANTO_UNVERIFIED',
          multVerified: b.multVerified
        });
      }
    }
    return out;
  }
}

export class LiquidationThrottler {
  constructor({ coreSymbolsSet, maxEventsPerVenuePerMin = 200 } = {}) {
    this.coreSymbolsSet = coreSymbolsSet;
    this.maxEventsPerVenuePerMin = maxEventsPerVenuePerMin;
    this.windows = new Map();
  }

  ingest({ venue, canonicalSymbol, eventTsMs, receiptWallMs, quoteUsd, rawQty, liqSide }) {
    if (!this.coreSymbolsSet.has(canonicalSymbol)) {
      return { emit: false, reason: 'NON_CORE_FILTERED' };
    }
    const minOpen = Math.floor(receiptWallMs / 60_000) * 60_000;
    let w = this.windows.get(venue);
    if (!w || w.minOpen !== minOpen) {
      w = { minOpen, emitted: 0, overflowCount: 0, overflowLongUsd: 0, overflowShortUsd: 0, overflowRawQty: 0, overflowLongCount: 0, overflowShortCount: 0 };
      this.windows.set(venue, w);
    }
    if (w.emitted < this.maxEventsPerVenuePerMin) {
      w.emitted += 1;
      return { emit: true, burstTruncatedFlag: false };
    }
    w.overflowCount += 1;
    if (liqSide === 'LONG_LIQ') {
      w.overflowLongCount += 1;
      if (Number.isFinite(quoteUsd)) w.overflowLongUsd += quoteUsd;
    } else if (liqSide === 'SHORT_LIQ') {
      w.overflowShortCount += 1;
      if (Number.isFinite(quoteUsd)) w.overflowShortUsd += quoteUsd;
    }
    if (Number.isFinite(rawQty)) w.overflowRawQty += rawQty;
    return { emit: false, reason: 'BURST_OVERFLOW_AGGREGATED' };
  }

  flushOverflows(nowMinOpenMs) {
    const out = [];
    for (const [venue, w] of this.windows) {
      if (w.minOpen < nowMinOpenMs) {
        if (w.overflowCount > 0) {
          out.push({
            venue,
            minOpenTsMs: w.minOpen,
            minCloseTsMs: w.minOpen + 60_000,
            overflowCount: w.overflowCount,
            overflowLongCount: w.overflowLongCount,
            overflowShortCount: w.overflowShortCount,
            overflowLongUsd: Number(w.overflowLongUsd.toFixed(2)),
            overflowShortUsd: Number(w.overflowShortUsd.toFixed(2)),
            overflowRawQty: Number(w.overflowRawQty.toFixed(6)),
            burstTruncatedFlag: true
          });
        }
        this.windows.delete(venue);
      }
    }
    return out;
  }
}
