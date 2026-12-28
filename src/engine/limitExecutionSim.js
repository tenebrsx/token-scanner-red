/**
 * Live `LIMIT 30m` Shadow Execution Ledger (Strictly Read-Only / Paper Telemetry)
 *
 *Empirically tests the 5.12M-frame `LIMIT 30m` post-only execution hypothesis against REAL live
 * venue quotes & prices — explicitly capturing real adverse selection on unfilled orders:
 *   - Places shadow post-only quote at `bestBid` (BUY) / `bestAsk` (SELL) with 2 bp strict touch-through
 *   - Filled within 30m: `MAKER_FILL` (2 bp fee, 0 bp slip; saves `5 + takerImpact - 2` bp)
 *   - Unfilled at 30m: `MARKET_FALLBACK` (5 bp fee + takerImpact + adverse drift vs `takerRefPrice`)
 *
 * Zero impact on wallet PnL/equity — tracks empirical maker fill %, adverse drift, and net bp saved.
 */

export const LIMIT_SHADOW_WINDOW_MS = 30 * 60_000;
const MAX_HISTORY = 200;

export function emptyLimitShadow() {
  return {
    pending: [],
    history: [],
    totals: {
      makerFills: 0,
      marketFallbacks: 0,
      totalSavedUsd: 0,
      sumSavedBps: 0,
      sumAdverseDriftBps: 0,
      fallbackCountForDrift: 0
    }
  };
}

export function normalizeLimitShadow(raw) {
  const base = emptyLimitShadow();
  if (!raw || typeof raw !== 'object') return base;
  return {
    pending: Array.isArray(raw.pending) ? raw.pending : [],
    history: Array.isArray(raw.history) ? raw.history : [],
    totals: { ...base.totals, ...(raw.totals || {}) }
  };
}

/**
 * Queues a shadow post-only order from an `analyzeExecutionBook` snapshot.
 */
export function enqueueLimitShadowOrder(ledger, {
  id,
  symbol,
  source = 'gate',
  side = 'BUY',
  notionalUsd = 1000,
  execInfo,
  takerFeeBps = 5,
  makerFeeBps = 2,
  windowMs = LIMIT_SHADOW_WINDOW_MS,
  repegMax = 0,
  repegWindowMs = LIMIT_SHADOW_WINDOW_MS,
  nowMs = Date.now()
} = {}) {
  if (!ledger || !symbol || !execInfo?.ok || !(execInfo.limitPostOnlyPrice > 0) || !(execInfo.mid > 0)) {
    return null;
  }
  const isBuy = String(side).toUpperCase() !== 'SELL' && String(side).toUpperCase() !== 'SHORT';
  const normSide = isBuy ? 'BUY' : 'SELL';
  const key = id || `${symbol}-${normSide}-${source}-${Math.floor(nowMs / 60_000)}`;
  if (ledger.pending.some((o) => o.id === key)) return null;

  const limitPrice = execInfo.limitPostOnlyPrice;
  const touchPrice = isBuy ? limitPrice * 0.9998 : limitPrice * 1.0002;
  const takerImpactBps = Number(execInfo.impactTargetBps ?? execInfo.impact10kBps ?? 0);
  const order = {
    id: key,
    symbol,
    source,
    side: normSide,
    notionalUsd: Number(Number(notionalUsd || 0).toFixed(2)),
    limitPrice,
    touchPrice: Number(touchPrice.toPrecision(8)),
    takerRefPrice: execInfo.mid,
    takerImpactBps: Number(takerImpactBps.toFixed(2)),
    takerFeeBps,
    makerFeeBps,
    repegMax: Math.max(0, Number(repegMax || 0)),
    repegCount: 0,
    repegWindowMs: Math.max(60_000, Number(repegWindowMs || windowMs)),
    placedAtMs: nowMs,
    expiresAtMs: nowMs + windowMs,
    status: 'PENDING'
  };
  ledger.pending.push(order);
  return order;
}

/**
 * Advances pending shadow orders against live venue-pinned quotes.
 */
export function tickLimitShadowOrders(ledger, liveByVenue = {}, liveBySym = {}, { nowMs = Date.now() } = {}) {
  if (!ledger?.pending?.length) return { filled: 0, expired: 0, repegged: 0, stillPending: 0 };
  const keep = [];
  let filled = 0, expired = 0, repegged = 0;

  for (const ord of ledger.pending) {
    const vRow = liveByVenue?.[ord.symbol]?.[ord.source];
    const row = (vRow && vRow.price > 0) ? vRow : liveBySym?.[ord.symbol];
    const px = Number(row?.price || 0);
    const isBuy = ord.side === 'BUY';
    const touched = px > 0 && (isBuy ? px <= ord.touchPrice : px >= ord.touchPrice);

    if (touched) {
      // Maker fill: 2 bp fee; honestly deduct any drift incurred if order was re-pegged vs original takerRefPrice!
      const repegDriftBps = (ord.repegCount > 0 && ord.takerRefPrice > 0)
        ? (isBuy ? ((ord.limitPrice / ord.takerRefPrice) - 1) * 10_000 : (1 - (ord.limitPrice / ord.takerRefPrice)) * 10_000)
        : 0;
      const savedBps = (ord.takerFeeBps + ord.takerImpactBps) - (ord.makerFeeBps + repegDriftBps);
      const savedUsd = ord.notionalUsd * (savedBps / 10_000);
      const closed = {
        ...ord,
        status: 'MAKER_FILL',
        fillPrice: ord.limitPrice,
        fillFeeBps: ord.makerFeeBps,
        adverseDriftBps: Number(repegDriftBps.toFixed(2)),
        savedBps: Number(savedBps.toFixed(2)),
        savedUsd: Number(savedUsd.toFixed(4)),
        filledAtMs: nowMs
      };
      ledger.history.unshift(closed);
      ledger.totals.makerFills += 1;
      ledger.totals.sumSavedBps += savedBps;
      ledger.totals.totalSavedUsd += savedUsd;
      filled++;
    } else if (nowMs >= ord.expiresAtMs && (ord.repegCount || 0) < (ord.repegMax || 0) && px > 0) {
      // Re-peg post-only quote to live price while preserving original `takerRefPrice` for honest drift accounting
      const nextCount = (ord.repegCount || 0) + 1;
      const nextTouch = isBuy ? px * 0.9998 : px * 1.0002;
      keep.push({
        ...ord,
        limitPrice: px,
        touchPrice: Number(nextTouch.toPrecision(8)),
        repegCount: nextCount,
        expiresAtMs: nowMs + (ord.repegWindowMs || LIMIT_SHADOW_WINDOW_MS)
      });
      repegged++;
    } else if (nowMs >= ord.expiresAtMs) {
      // Unfilled fallback at +30m: explicitly charge REAL adverse drift vs takerRefPrice!
      const ref = ord.takerRefPrice || px || ord.limitPrice;
      const livePx = px > 0 ? px : ref;
      const adverseDriftBps = ref > 0
        ? (isBuy ? ((livePx / ref) - 1) * 10_000 : (1 - (livePx / ref)) * 10_000)
        : 0;
      const savedBps = -adverseDriftBps;
      const savedUsd = ord.notionalUsd * (savedBps / 10_000);
      const closed = {
        ...ord,
        status: 'MARKET_FALLBACK',
        fillPrice: livePx,
        fillFeeBps: ord.takerFeeBps,
        adverseDriftBps: Number(adverseDriftBps.toFixed(2)),
        savedBps: Number(savedBps.toFixed(2)),
        savedUsd: Number(savedUsd.toFixed(4)),
        filledAtMs: nowMs
      };
      ledger.history.unshift(closed);
      ledger.totals.marketFallbacks += 1;
      ledger.totals.sumSavedBps += savedBps;
      ledger.totals.totalSavedUsd += savedUsd;
      ledger.totals.sumAdverseDriftBps += adverseDriftBps;
      ledger.totals.fallbackCountForDrift += 1;
      expired++;
    } else {
      keep.push(ord);
    }
  }

  ledger.pending = keep;
  if (ledger.history.length > MAX_HISTORY) ledger.history = ledger.history.slice(0, MAX_HISTORY);
  return { filled, expired, repegged, stillPending: keep.length };
}

export function summarizeLimitShadow(ledger) {
  const norm = normalizeLimitShadow(ledger);
  const t = norm.totals;
  const totalClosed = (t.makerFills || 0) + (t.marketFallbacks || 0);
  return {
    pendingCount: norm.pending.length,
    makerFills: t.makerFills || 0,
    marketFallbacks: t.marketFallbacks || 0,
    totalClosed,
    makerFillRatePct: totalClosed > 0 ? Number(((t.makerFills / totalClosed) * 100).toFixed(1)) : null,
    avgSavedBps: totalClosed > 0 ? Number((t.sumSavedBps / totalClosed).toFixed(2)) : null,
    avgAdverseDriftBps: t.fallbackCountForDrift > 0 ? Number((t.sumAdverseDriftBps / t.fallbackCountForDrift).toFixed(2)) : null,
    totalSavedUsd: Number((t.totalSavedUsd || 0).toFixed(2)),
    recent: norm.history.slice(0, 12),
    pendingSample: norm.pending.slice(0, 12)
  };
}
