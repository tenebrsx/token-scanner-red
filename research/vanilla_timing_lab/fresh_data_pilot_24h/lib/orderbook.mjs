/**
 * Pure synchronized L2 order-book state machines for Binance USD-M, OKX SWAP, and Bybit Linear,
 * plus exact %-band depth computation with strict full-coverage verification (never approximates).
 */

function applyLevels(sideMap, levels) {
  if (!Array.isArray(levels)) return;
  for (const lvl of levels) {
    if (!Array.isArray(lvl) || lvl.length < 2) continue;
    const px = Number(lvl[0]);
    const qty = Number(lvl[1]);
    if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(qty) || qty < 0) continue;
    if (qty === 0) sideMap.delete(px);
    else sideMap.set(px, qty);
  }
}

function pruneSide(sideMap, isBid, midPx, { maxLevels = 2500, pruneOutsideBps = 700 } = {}) {
  if (sideMap.size <= maxLevels) return 0;
  let pruned = 0;
  if (midPx > 0) {
    for (const px of sideMap.keys()) {
      const distBps = isBid ? ((midPx - px) / midPx) * 10_000 : ((px - midPx) / midPx) * 10_000;
      if (distBps > pruneOutsideBps) {
        sideMap.delete(px);
        pruned += 1;
      }
    }
  }
  if (sideMap.size > maxLevels) {
    const keys = Array.from(sideMap.keys()).sort((a, b) => (isBid ? b - a : a - b));
    for (let i = maxLevels; i < keys.length; i++) {
      sideMap.delete(keys[i]);
      pruned += 1;
    }
  }
  return pruned;
}

function getBestPrices(bids, asks) {
  let bestBid = 0;
  for (const px of bids.keys()) if (px > bestBid) bestBid = px;
  let bestAsk = Infinity;
  for (const px of asks.keys()) if (px < bestAsk) bestAsk = px;
  return { bestBid, bestAsk: bestAsk === Infinity ? 0 : bestAsk };
}

export class BinanceDiffBook {
  constructor(symbol, { maxLevels = 2500, pruneOutsideBps = 700, maxBuffer = 600 } = {}) {
    this.symbol = symbol;
    this.maxLevels = maxLevels;
    this.pruneOutsideBps = pruneOutsideBps;
    this.maxBuffer = maxBuffer;
    this.bids = new Map();
    this.asks = new Map();
    this.buffer = [];
    this.synced = false;
    this.awaitingFirstOverlap = false;
    this.lastUpdateId = null;
    this.lastEventTsMs = null;
    this.lastReceiptWallMs = null;
    this.resyncCount = 0;
    this.resyncCountSinceEmit = 0;
    this.gapCount = 0;
    this.prunedLevels = 0;
    this.needSnapshot = true;
    this.lastGapReason = null;
  }

  onDiff(ev, receiptWallMs) {
    if (!ev || !Number.isFinite(Number(ev.U)) || !Number.isFinite(Number(ev.u))) {
      return { action: 'IGNORED_MALFORMED' };
    }
    const norm = {
      U: Number(ev.U),
      u: Number(ev.u),
      pu: ev.pu !== undefined ? Number(ev.pu) : null,
      E: Number(ev.E || ev.T || 0),
      b: ev.b || [],
      a: ev.a || [],
      receiptWallMs
    };
    if (!this.synced) {
      if (this.awaitingFirstOverlap && this.lastUpdateId !== null) {
        if (norm.u < this.lastUpdateId) {
          return { action: 'DROPPED_STALE' };
        }
        if (norm.U <= this.lastUpdateId && norm.u >= this.lastUpdateId) {
          applyLevels(this.bids, norm.b);
          applyLevels(this.asks, norm.a);
          this.lastUpdateId = norm.u;
          this.lastEventTsMs = norm.E || null;
          this.lastReceiptWallMs = receiptWallMs;
          this.awaitingFirstOverlap = false;
          this.synced = true;
          const { bestBid, bestAsk } = getBestPrices(this.bids, this.asks);
          if (bestBid > 0 && bestAsk > 0 && bestBid >= bestAsk) {
            this.triggerResync(`CROSSED_BOOK:${bestBid}>=${bestAsk}`);
            return { action: 'RESYNC_REQUIRED', reason: this.lastGapReason };
          }
          return { action: 'APPLIED_FIRST_OVERLAP' };
        }
        this.triggerResync(`SNAPSHOT_STALE_WAIT_OVERLAP:U=${norm.U}>snapId=${this.lastUpdateId}`);
        this.buffer.push(norm);
        return { action: 'RESYNC_REQUIRED', reason: this.lastGapReason };
      }
      if (this.buffer.length >= this.maxBuffer) this.buffer.shift();
      this.buffer.push(norm);
      return { action: 'BUFFERED' };
    }
    if (norm.u <= this.lastUpdateId) {
      return { action: 'DROPPED_STALE' };
    }
    if (norm.pu !== null && norm.pu !== this.lastUpdateId) {
      this.triggerResync(`SEQ_GAP_PU:${norm.pu}!=${this.lastUpdateId}`);
      this.buffer.push(norm);
      return { action: 'RESYNC_REQUIRED', reason: this.lastGapReason };
    }
    applyLevels(this.bids, norm.b);
    applyLevels(this.asks, norm.a);
    this.lastUpdateId = norm.u;
    this.lastEventTsMs = norm.E || null;
    this.lastReceiptWallMs = receiptWallMs;
    const { bestBid, bestAsk } = getBestPrices(this.bids, this.asks);
    if (bestBid > 0 && bestAsk > 0 && bestBid >= bestAsk) {
      this.triggerResync(`CROSSED_BOOK:${bestBid}>=${bestAsk}`);
      return { action: 'RESYNC_REQUIRED', reason: this.lastGapReason };
    }
    const mid = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : 0;
    this.prunedLevels += pruneSide(this.bids, true, mid, { maxLevels: this.maxLevels, pruneOutsideBps: this.pruneOutsideBps });
    this.prunedLevels += pruneSide(this.asks, false, mid, { maxLevels: this.maxLevels, pruneOutsideBps: this.pruneOutsideBps });
    return { action: 'APPLIED' };
  }

  applySnapshot(snap, receiptWallMs) {
    if (!snap || !Number.isFinite(Number(snap.lastUpdateId))) {
      return { ok: false, reason: 'INVALID_SNAPSHOT' };
    }
    const snapId = Number(snap.lastUpdateId);
    const remaining = this.buffer.filter((e) => e.u >= snapId);
    if (remaining.length === 0) {
      // Wait for the first live overlapping diff (U <= snapId && u >= snapId) without checking pu against snapId!
      this.bids.clear();
      this.asks.clear();
      applyLevels(this.bids, snap.bids);
      applyLevels(this.asks, snap.asks);
      this.lastUpdateId = snapId;
      this.lastReceiptWallMs = receiptWallMs;
      this.lastEventTsMs = snap.E || snap.T || null;
      this.buffer = [];
      this.synced = false;
      this.awaitingFirstOverlap = true;
      this.needSnapshot = false;
      return { ok: true, appliedBuffered: 0, note: 'AWAITING_FIRST_OVERLAP' };
    }
    const first = remaining[0];
    if (!(first.U <= snapId && first.u >= snapId)) {
      this.lastGapReason = `SNAPSHOT_STALE:first.U=${first.U}>snapId=${snapId}`;
      this.gapCount += 1;
      this.needSnapshot = true;
      this.synced = false;
      return { ok: false, reason: this.lastGapReason };
    }
    this.bids.clear();
    this.asks.clear();
    applyLevels(this.bids, snap.bids);
    applyLevels(this.asks, snap.asks);
    this.lastUpdateId = snapId;
    let applied = 0;
    for (let i = 0; i < remaining.length; i++) {
      const ev = remaining[i];
      if (i > 0 && ev.pu !== null && ev.pu !== this.lastUpdateId) {
        this.triggerResync(`BUFFER_GAP_PU:${ev.pu}!=${this.lastUpdateId}`);
        return { ok: false, reason: this.lastGapReason };
      }
      applyLevels(this.bids, ev.b);
      applyLevels(this.asks, ev.a);
      this.lastUpdateId = ev.u;
      this.lastEventTsMs = ev.E || null;
      this.lastReceiptWallMs = ev.receiptWallMs;
      applied += 1;
    }
    this.buffer = [];
    this.synced = true;
    this.awaitingFirstOverlap = false;
    this.needSnapshot = false;
    const { bestBid, bestAsk } = getBestPrices(this.bids, this.asks);
    if (bestBid > 0 && bestAsk > 0 && bestBid >= bestAsk) {
      this.triggerResync(`CROSSED_BOOK_POST_SNAP:${bestBid}>=${bestAsk}`);
      return { ok: false, reason: this.lastGapReason };
    }
    return { ok: true, appliedBuffered: applied };
  }

  triggerResync(reason) {
    this.synced = false;
    this.awaitingFirstOverlap = false;
    this.needSnapshot = true;
    this.bids.clear();
    this.asks.clear();
    this.buffer = [];
    this.resyncCount += 1;
    this.resyncCountSinceEmit += 1;
    this.gapCount += 1;
    this.lastGapReason = reason;
  }

  resetForReconnect(reason = 'WS_RECONNECT') {
    this.triggerResync(reason);
  }
}

export class OkxDiffBook {
  constructor(symbol, { maxLevels = 2500, pruneOutsideBps = 700 } = {}) {
    this.symbol = symbol;
    this.maxLevels = maxLevels;
    this.pruneOutsideBps = pruneOutsideBps;
    this.bids = new Map();
    this.asks = new Map();
    this.synced = false;
    this.lastSeqId = null;
    this.lastEventTsMs = null;
    this.lastReceiptWallMs = null;
    this.resyncCount = 0;
    this.resyncCountSinceEmit = 0;
    this.gapCount = 0;
    this.prunedLevels = 0;
    this.lastGapReason = null;
  }

  onMessage(action, d, receiptWallMs) {
    if (!d) return { action: 'IGNORED_EMPTY' };
    const seqId = d.seqId !== undefined ? Number(d.seqId) : null;
    const prevSeqId = d.prevSeqId !== undefined ? Number(d.prevSeqId) : null;
    if (action === 'snapshot') {
      this.bids.clear();
      this.asks.clear();
      applyLevels(this.bids, d.bids);
      applyLevels(this.asks, d.asks);
      this.lastSeqId = seqId;
      this.lastEventTsMs = Number(d.ts || 0) || null;
      this.lastReceiptWallMs = receiptWallMs;
      const { bestBid, bestAsk } = getBestPrices(this.bids, this.asks);
      if (!(bestBid > 0 && bestAsk > 0 && bestBid < bestAsk)) {
        this.triggerResync(`CROSSED_OR_EMPTY_SNAPSHOT:${bestBid}/${bestAsk}`);
        return { action: 'RESYNC_REQUIRED', reason: this.lastGapReason };
      }
      this.synced = true;
      return { action: 'SNAPSHOT_APPLIED' };
    }
    if (!this.synced) return { action: 'WAITING_SNAPSHOT' };
    if (seqId !== null && prevSeqId !== null && this.lastSeqId !== null && prevSeqId !== this.lastSeqId) {
      this.triggerResync(`OKX_SEQ_GAP:${prevSeqId}!=${this.lastSeqId}`);
      return { action: 'RESYNC_REQUIRED', reason: this.lastGapReason };
    }
    applyLevels(this.bids, d.bids);
    applyLevels(this.asks, d.asks);
    this.lastSeqId = seqId;
    this.lastEventTsMs = Number(d.ts || 0) || null;
    this.lastReceiptWallMs = receiptWallMs;
    const { bestBid, bestAsk } = getBestPrices(this.bids, this.asks);
    if (bestBid > 0 && bestAsk > 0 && bestBid >= bestAsk) {
      this.triggerResync(`OKX_CROSSED:${bestBid}>=${bestAsk}`);
      return { action: 'RESYNC_REQUIRED', reason: this.lastGapReason };
    }
    const mid = (bestBid + bestAsk) / 2;
    this.prunedLevels += pruneSide(this.bids, true, mid, { maxLevels: this.maxLevels, pruneOutsideBps: this.pruneOutsideBps });
    this.prunedLevels += pruneSide(this.asks, false, mid, { maxLevels: this.maxLevels, pruneOutsideBps: this.pruneOutsideBps });
    return { action: 'UPDATED' };
  }

  triggerResync(reason) {
    this.synced = false;
    this.bids.clear();
    this.asks.clear();
    this.lastSeqId = null;
    this.resyncCount += 1;
    this.resyncCountSinceEmit += 1;
    this.gapCount += 1;
    this.lastGapReason = reason;
  }
}

export class BybitDiffBook {
  constructor(symbol, { maxLevels = 2500, pruneOutsideBps = 700 } = {}) {
    this.symbol = symbol;
    this.maxLevels = maxLevels;
    this.pruneOutsideBps = pruneOutsideBps;
    this.bids = new Map();
    this.asks = new Map();
    this.synced = false;
    this.awaitingFirstOverlap = false;
    this.lastUpdateId = null;
    this.lastCrossSeq = null;
    this.lastEventTsMs = null;
    this.lastReceiptWallMs = null;
    this.resyncCount = 0;
    this.resyncCountSinceEmit = 0;
    this.gapCount = 0;
    this.prunedLevels = 0;
    this.lastGapReason = null;
  }

  onMessage(type, data, tsMs, receiptWallMs) {
    if (!data) return { action: 'IGNORED_EMPTY' };
    const u = Number(data.u);
    const seq = data.seq !== undefined ? Number(data.seq) : null;
    if (type === 'snapshot' || u === 1) {
      if (u === 1 && this.synced) {
        this.resyncCount += 1;
        this.resyncCountSinceEmit += 1;
        this.lastGapReason = 'BYBIT_SERVER_RESET_U1';
      }
      this.bids.clear();
      this.asks.clear();
      applyLevels(this.bids, data.b);
      applyLevels(this.asks, data.a);
      this.lastUpdateId = Number.isFinite(u) ? u : null;
      this.lastCrossSeq = seq;
      this.lastEventTsMs = Number(tsMs || 0) || null;
      this.lastReceiptWallMs = receiptWallMs;
      const { bestBid, bestAsk } = getBestPrices(this.bids, this.asks);
      if (!(bestBid > 0 && bestAsk > 0 && bestBid < bestAsk)) {
        this.triggerResync(`BYBIT_CROSSED_SNAPSHOT:${bestBid}/${bestAsk}`);
        return { action: 'RESYNC_REQUIRED', reason: this.lastGapReason };
      }
      this.synced = true;
      return { action: u === 1 ? 'RESET_SNAPSHOT_APPLIED' : 'SNAPSHOT_APPLIED' };
    }
    if (!this.synced) return { action: 'WAITING_SNAPSHOT' };
    if (Number.isFinite(u) && this.lastUpdateId !== null && u !== this.lastUpdateId + 1) {
      if (u <= this.lastUpdateId) return { action: 'DROPPED_STALE' };
      // Bybit occasionally increments u by >1 only when updates are skipped -> flag gap and resync
      this.triggerResync(`BYBIT_U_GAP:${u}!=${this.lastUpdateId}+1`);
      return { action: 'RESYNC_REQUIRED', reason: this.lastGapReason };
    }
    applyLevels(this.bids, data.b);
    applyLevels(this.asks, data.a);
    this.lastUpdateId = Number.isFinite(u) ? u : this.lastUpdateId;
    this.lastCrossSeq = seq;
    this.lastEventTsMs = Number(tsMs || 0) || null;
    this.lastReceiptWallMs = receiptWallMs;
    const { bestBid, bestAsk } = getBestPrices(this.bids, this.asks);
    if (bestBid > 0 && bestAsk > 0 && bestBid >= bestAsk) {
      this.triggerResync(`BYBIT_CROSSED:${bestBid}>=${bestAsk}`);
      return { action: 'RESYNC_REQUIRED', reason: this.lastGapReason };
    }
    const mid = (bestBid + bestAsk) / 2;
    this.prunedLevels += pruneSide(this.bids, true, mid, { maxLevels: this.maxLevels, pruneOutsideBps: this.pruneOutsideBps });
    this.prunedLevels += pruneSide(this.asks, false, mid, { maxLevels: this.maxLevels, pruneOutsideBps: this.pruneOutsideBps });
    return { action: 'UPDATED' };
  }

  triggerResync(reason) {
    this.synced = false;
    this.bids.clear();
    this.asks.clear();
    this.lastUpdateId = null;
    this.lastCrossSeq = null;
    this.resyncCount += 1;
    this.resyncCountSinceEmit += 1;
    this.gapCount += 1;
    this.lastGapReason = reason;
  }
}

export function computeBookBands(book, { contractMult = 1, multVerified = true } = {}) {
  const resyncSince = book.resyncCountSinceEmit || 0;
  book.resyncCountSinceEmit = 0;

  if (!book.synced || !multVerified || !(contractMult > 0) || book.bids.size === 0 || book.asks.size === 0) {
    return {
      bookSynced: Boolean(book.synced),
      valid: false,
      resyncCountSincePrevMin: resyncSince,
      gapCountTotal: book.gapCount || 0,
      lastGapReason: book.lastGapReason || null,
      band02Complete: false,
      band1Complete: false,
      band2Complete: false,
      band5Complete: false,
      maxBidCoveredBps: 0,
      maxAskCoveredBps: 0,
      queueClaim: 'BLOCKED_AGG_BAND_ONLY'
    };
  }

  const bidLevels = Array.from(book.bids.entries()).sort((a, b) => b[0] - a[0]);
  const askLevels = Array.from(book.asks.entries()).sort((a, b) => a[0] - b[0]);
  const bestBidPx = bidLevels[0][0];
  const bestAskPx = askLevels[0][0];
  if (!(bestBidPx > 0 && bestAskPx > 0 && bestBidPx < bestAskPx)) {
    return {
      bookSynced: false,
      valid: false,
      resyncCountSincePrevMin: resyncSince,
      gapCountTotal: book.gapCount || 0,
      lastGapReason: 'CROSSED_AT_SNAPSHOT',
      band02Complete: false,
      band1Complete: false,
      band2Complete: false,
      band5Complete: false,
      maxBidCoveredBps: 0,
      maxAskCoveredBps: 0,
      queueClaim: 'BLOCKED_AGG_BAND_ONLY'
    };
  }

  const refMidPx = (bestBidPx + bestAskPx) / 2;
  const spreadBps = ((bestAskPx - bestBidPx) / refMidPx) * 10_000;
  const minBidPx = bidLevels[bidLevels.length - 1][0];
  const maxAskPx = askLevels[askLevels.length - 1][0];
  const maxBidCoveredBps = ((refMidPx - minBidPx) / refMidPx) * 10_000;
  const maxAskCoveredBps = ((maxAskPx - refMidPx) / refMidPx) * 10_000;

  let b02 = 0, b1 = 0, b2 = 0, b5 = 0;
  for (const [px, qty] of bidLevels) {
    const bps = ((refMidPx - px) / refMidPx) * 10_000;
    if (bps > 500) break;
    const usd = px * qty * contractMult;
    b5 += usd;
    if (bps <= 200) b2 += usd;
    if (bps <= 100) b1 += usd;
    if (bps <= 20) b02 += usd;
  }
  let a02 = 0, a1 = 0, a2 = 0, a5 = 0;
  for (const [px, qty] of askLevels) {
    const bps = ((px - refMidPx) / refMidPx) * 10_000;
    if (bps > 500) break;
    const usd = px * qty * contractMult;
    a5 += usd;
    if (bps <= 200) a2 += usd;
    if (bps <= 100) a1 += usd;
    if (bps <= 20) a02 += usd;
  }

  const band02Complete = maxBidCoveredBps >= 20 && maxAskCoveredBps >= 20;
  const band1Complete = maxBidCoveredBps >= 100 && maxAskCoveredBps >= 100;
  const band2Complete = maxBidCoveredBps >= 200 && maxAskCoveredBps >= 200;
  const band5Complete = maxBidCoveredBps >= 500 && maxAskCoveredBps >= 500;
  const obi = (b, a) => (b + a > 0 ? Number(((b - a) / (b + a)).toFixed(6)) : null);
  const r2 = (x) => Number(x.toFixed(2));

  return {
    bookSynced: true,
    valid: true,
    lastUpdateId: book.lastUpdateId ?? book.lastSeqId ?? null,
    snapshotEventTsMs: book.lastEventTsMs,
    snapshotReceiptWallMs: book.lastReceiptWallMs,
    refMidPx: Number(refMidPx.toPrecision(10)),
    bestBidPx,
    bestBidQtyUsd: r2(bidLevels[0][0] * bidLevels[0][1] * contractMult),
    bestAskPx,
    bestAskQtyUsd: r2(askLevels[0][0] * askLevels[0][1] * contractMult),
    spreadBps: Number(spreadBps.toFixed(3)),
    bidLevelsCount: bidLevels.length,
    askLevelsCount: askLevels.length,
    bid02Usd: band02Complete ? r2(b02) : null,
    ask02Usd: band02Complete ? r2(a02) : null,
    bid1Usd: band1Complete ? r2(b1) : null,
    ask1Usd: band1Complete ? r2(a1) : null,
    bid2Usd: band2Complete ? r2(b2) : null,
    ask2Usd: band2Complete ? r2(a2) : null,
    bid5Usd: band5Complete ? r2(b5) : null,
    ask5Usd: band5Complete ? r2(a5) : null,
    rawPartialBid5Usd: r2(b5),
    rawPartialAsk5Usd: r2(a5),
    obi02: band02Complete ? obi(b02, a02) : null,
    obi1: band1Complete ? obi(b1, a1) : null,
    obi2: band2Complete ? obi(b2, a2) : null,
    obi5: band5Complete ? obi(b5, a5) : null,
    maxBidCoveredBps: Number(maxBidCoveredBps.toFixed(2)),
    maxAskCoveredBps: Number(maxAskCoveredBps.toFixed(2)),
    band02Complete,
    band1Complete,
    band2Complete,
    band5Complete,
    resyncCountSincePrevMin: resyncSince,
    gapCountTotal: book.gapCount || 0,
    queueClaim: 'BLOCKED_AGG_BAND_ONLY'
  };
}
