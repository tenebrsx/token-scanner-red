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
      partialFallbacks: 0,
      makerFilledUsd: 0,
      totalNotionalUsd: 0,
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
  repegWindowsMs = null,
  passiveOffsetBps = 0,
  rv20Pct = null,
  fundingRateBps = null,
  sorExMexcVenue = null,
  sorSaved10kBps = null,
  quoteAgeMs = null,
  venueMidSpreadPct = null,
  change24hPct = null,
  liqGrade = null,
  band02Usd = null,
  queueAheadFrac = 0,
  nowMs = Date.now()
} = {}) {
  if (!ledger || !symbol || !execInfo?.ok || !(execInfo.limitPostOnlyPrice > 0) || !(execInfo.mid > 0)) {
    return null;
  }
  const isBuy = String(side).toUpperCase() !== 'SELL' && String(side).toUpperCase() !== 'SHORT';
  const normSide = isBuy ? 'BUY' : 'SELL';
  const key = id || `${symbol}-${normSide}-${source}-${Math.floor(nowMs / 60_000)}`;
  if (ledger.pending.some((o) => o.id === key)) return null;

  // Clamp >= 0 so callers can never pass a crossing limit that fakes a maker fill
  const offBps = Math.max(0, Number.isFinite(Number(passiveOffsetBps)) ? Number(passiveOffsetBps) : 0);
  const baseLim = execInfo.limitPostOnlyPrice;
  const limitPrice = offBps > 0
    ? Number((isBuy ? baseLim * (1 - offBps / 10_000) : baseLim * (1 + offBps / 10_000)).toPrecision(8))
    : baseLim;
  const touchPrice = isBuy ? limitPrice * 0.9998 : limitPrice * 1.0002;
  const takerImpactBps = Number(execInfo.impactTargetBps ?? execInfo.impact10kBps ?? 0);
  const b1 = Number(execInfo.bidDepth1PctUsd ?? 0), a1 = Number(execInfo.askDepth1PctUsd ?? 0);
  const b02 = Number(execInfo.bidDepth02Usd ?? 0), a02 = Number(execInfo.askDepth02Usd ?? 0);
  const sideBand02 = Number.isFinite(Number(band02Usd)) && Number(band02Usd) > 0
    ? Number(band02Usd)
    : ((isBuy ? b02 : a02) > 0 ? (isBuy ? b02 : a02) : ((b1 + a1) > 0 ? 0.125 * (b1 + a1) : 0));
  const qFrac = Math.max(0, Number.isFinite(Number(queueAheadFrac)) ? Number(queueAheadFrac) : 0);
  const qAheadInitUsd = qFrac > 0 && sideBand02 > 0 ? Number((qFrac * sideBand02).toFixed(2)) : 0;
  const ordNotional = Number(Number(notionalUsd || 0).toFixed(2));
  const depth1PctUsd = (b1 > 0 || a1 > 0) ? Number((b1 + a1).toFixed(2)) : null;
  const obi1 = (b1 + a1) > 0 ? Number(((b1 - a1) / (b1 + a1)).toFixed(4)) : null;
  const cleanWins = Array.isArray(repegWindowsMs)
    ? repegWindowsMs.map(Number).filter((w) => Number.isFinite(w) && w >= 60_000)
    : [];
  const initWinMs = cleanWins.length ? cleanWins[0] : Math.max(60_000, Number(windowMs || LIMIT_SHADOW_WINDOW_MS));
  const effRepegMax = cleanWins.length ? cleanWins.length - 1 : Math.max(0, Number(repegMax || 0));
  const order = {
    id: key,
    symbol,
    source,
    side: normSide,
    notionalUsd: ordNotional,
    band02Usd: sideBand02 > 0 ? Math.round(sideBand02) : null,
    queueAheadFrac: qFrac,
    queueAheadInitUsd: qAheadInitUsd,
    queueAheadRemainingUsd: qAheadInitUsd,
    cumThroughVolUsd: 0,
    filledMakerUsd: 0,
    filledMakerDriftSum: 0,
    remUsd: ordNotional,
    windowPlacedAtMs: nowMs,
    lastTradeTsMs: nowMs,
    lastTsSeenIds: [],
    seenTradeIds: [],
    initLimitPrice: limitPrice,
    initSpreadBps: Number.isFinite(Number(execInfo.spreadBps)) ? Number(Number(execInfo.spreadBps).toFixed(2)) : null,
    limitPrice,
    touchPrice: Number(touchPrice.toPrecision(8)),
    takerRefPrice: execInfo.mid,
    takerImpactBps: Number(takerImpactBps.toFixed(2)),
    takerFeeBps,
    makerFeeBps,
    passiveOffsetBps: offBps,
    obi1,
    depth1PctUsd,
    rv20Pct: Number.isFinite(Number(rv20Pct)) && rv20Pct !== null ? Number(Number(rv20Pct).toFixed(3)) : null,
    fundingRateBps: Number.isFinite(Number(fundingRateBps)) && fundingRateBps !== null ? Number(Number(fundingRateBps).toFixed(3)) : null,
    sorExMexcVenue: sorExMexcVenue || null,
    sorSaved10kBps: Number.isFinite(Number(sorSaved10kBps)) && sorSaved10kBps !== null ? Number(Number(sorSaved10kBps).toFixed(2)) : null,
    quoteAgeMs: Number.isFinite(Number(quoteAgeMs)) && Number(quoteAgeMs) >= 0 ? Math.round(Number(quoteAgeMs)) : null,
    venueMidSpreadPct: Number.isFinite(Number(venueMidSpreadPct)) && venueMidSpreadPct !== null ? Number(Number(venueMidSpreadPct).toFixed(3)) : null,
    change24hPct: Number.isFinite(Number(change24hPct)) && change24hPct !== null ? Number(Number(change24hPct).toFixed(2)) : null,
    liqGrade: liqGrade || execInfo.liquidityGrade || null,
    repegMax: effRepegMax,
    repegCount: 0,
    repegWindowMs: Math.max(60_000, Number(repegWindowMs || initWinMs)),
    repegWindowsMs: cleanWins.length ? cleanWins : null,
    touchCount: 0,
    placedAtMs: nowMs,
    expiresAtMs: nowMs + initWinMs,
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
      // Maker fill: 2 bp fee; account honestly for passiveOffsetBps bonus and/or re-peg drift vs original takerRefPrice!
      const fillDriftBps = ((ord.repegCount > 0 || (ord.passiveOffsetBps || 0) > 0) && ord.takerRefPrice > 0)
        ? (isBuy ? ((ord.limitPrice / ord.takerRefPrice) - 1) * 10_000 : (1 - (ord.limitPrice / ord.takerRefPrice)) * 10_000)
        : 0;
      const savedBps = (ord.takerFeeBps + ord.takerImpactBps) - (ord.makerFeeBps + fillDriftBps);
      const savedUsd = ord.notionalUsd * (savedBps / 10_000);
      const closed = {
        ...ord,
        status: 'MAKER_FILL',
        touchCount: (ord.touchCount || 0) + 1,
        fillPrice: ord.limitPrice,
        fillFeeBps: ord.makerFeeBps,
        adverseDriftBps: Number(fillDriftBps.toFixed(2)),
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
      // Re-peg post-only quote to live price (honoring passiveOffsetBps >= 0 & repegWindowsMs) while preserving original `takerRefPrice`
      const nextCount = (ord.repegCount || 0) + 1;
      const offBps = Math.max(0, Number(ord.passiveOffsetBps || 0));
      const nextLim = offBps > 0
        ? Number((isBuy ? px * (1 - offBps / 10_000) : px * (1 + offBps / 10_000)).toPrecision(8))
        : px;
      const nextTouch = isBuy ? nextLim * 0.9998 : nextLim * 1.0002;
      const nextWinMs = Array.isArray(ord.repegWindowsMs) && ord.repegWindowsMs[nextCount] >= 60_000
        ? ord.repegWindowsMs[nextCount]
        : (ord.repegWindowMs || LIMIT_SHADOW_WINDOW_MS);
      keep.push({
        ...ord,
        limitPrice: nextLim,
        touchPrice: Number(nextTouch.toPrecision(8)),
        repegCount: nextCount,
        expiresAtMs: nowMs + nextWinMs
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
  const totalClosed = (t.makerFills || 0) + (t.marketFallbacks || 0) + (t.partialFallbacks || 0);
  const volMakerPct = (t.totalNotionalUsd || 0) > 0
    ? Number(((t.makerFilledUsd / t.totalNotionalUsd) * 100).toFixed(1))
    : null;
  return {
    pendingCount: norm.pending.length,
    makerFills: t.makerFills || 0,
    marketFallbacks: t.marketFallbacks || 0,
    partialFallbacks: t.partialFallbacks || 0,
    totalClosed,
    makerFillRatePct: totalClosed > 0 ? Number(((t.makerFills / totalClosed) * 100).toFixed(1)) : null,
    volumeWeightedMakerPct: volMakerPct,
    makerFilledUsd: Number((t.makerFilledUsd || 0).toFixed(2)),
    totalNotionalUsd: Number((t.totalNotionalUsd || 0).toFixed(2)),
    avgSavedBps: totalClosed > 0 ? Number((t.sumSavedBps / totalClosed).toFixed(2)) : null,
    avgAdverseDriftBps: t.fallbackCountForDrift > 0 ? Number((t.sumAdverseDriftBps / t.fallbackCountForDrift).toFixed(2)) : null,
    totalSavedUsd: Number((t.totalSavedUsd || 0).toFixed(2)),
    recent: norm.history.slice(0, 12),
    pendingSample: norm.pending.slice(0, 12)
  };
}

/**
 * Stage 2 queue-aware partial-fill ticker consuming normalized real exchange prints
 * (`[{ id, tsMs, price, quoteUsd, side: 'BUY'|'SELL' }]`) with strict `tsMs >= placedAtMs`
 * and `tradeId` deduplication so zero prints double-count across polling intervals.
 */
export function tickLimitShadowOrdersWithTrades(ledger, tradesByVenueSym = {}, liveByVenue = {}, liveBySym = {}, {
  nowMs = Date.now()
} = {}) {
  if (!ledger?.pending?.length) return { filled: 0, partialExpired: 0, expired: 0, repegged: 0, stillPending: 0 };
  const keep = [];
  let filled = 0, partialExpired = 0, expired = 0, repegged = 0;

  for (const ord of ledger.pending) {
    const isBuy = ord.side === 'BUY';
    const key = `${ord.source}:${ord.symbol}`;
    const tradesRaw = Array.isArray(tradesByVenueSym?.[key]) ? tradesByVenueSym[key] : [];
    const trades = tradesRaw.length > 1 && tradesRaw.some((t, i) => i > 0 && (t?.tsMs ?? 0) < (tradesRaw[i - 1]?.tsMs ?? 0))
      ? [...tradesRaw].sort((a, b) => (a?.tsMs ?? 0) - (b?.tsMs ?? 0))
      : tradesRaw;
    let qRem = Number(ord.queueAheadRemainingUsd ?? ord.queueAheadInitUsd ?? 0);
    let cumThrough = Number(ord.cumThroughVolUsd || 0);
    let mUsd = Number(ord.filledMakerUsd || 0);
    let rem = Number.isFinite(Number(ord.remUsd)) ? Number(ord.remUsd) : Number(ord.notionalUsd || 0);
    let touchCount = Number(ord.touchCount || 0);
    const windowStartMs = Number(ord.windowPlacedAtMs || ord.placedAtMs || 0);
    let lastTs = Math.max(windowStartMs, Number(ord.lastTradeTsMs || windowStartMs));
    const hasExactMsSet = Array.isArray(ord.lastTsSeenIds);
    const sameTsSeen = new Set(hasExactMsSet ? ord.lastTsSeenIds : (Array.isArray(ord.seenTradeIds) ? ord.seenTradeIds : []));
    const curFillDriftBps = ((ord.repegCount > 0 || (ord.passiveOffsetBps || 0) > 0) && ord.takerRefPrice > 0)
      ? (isBuy ? ((ord.limitPrice / ord.takerRefPrice) - 1) * 10_000 : (1 - (ord.limitPrice / ord.takerRefPrice)) * 10_000)
      : 0;
    let mDriftSum = (ord.filledMakerDriftSum !== null && ord.filledMakerDriftSum !== undefined && Number.isFinite(Number(ord.filledMakerDriftSum)))
      ? Number(ord.filledMakerDriftSum)
      : (mUsd * curFillDriftBps);

    for (const tr of trades) {
      if (rem <= 1) break;
      if (!tr || !tr.id || !(tr.quoteUsd > 0) || !(tr.price > 0)) continue;
      // Strict anti-lookback: never match prints from before the CURRENT limit window was placed!
      if (tr.tsMs < windowStartMs || tr.tsMs < lastTs) continue;
      if (tr.tsMs === lastTs && sameTsSeen.has(tr.id)) continue;
      // Count opposing aggressor at/beyond touch OR any print strictly through touchPrice
      const strictlyThrough = isBuy ? tr.price <= ord.touchPrice : tr.price >= ord.touchPrice;
      const oppAtTouch = (isBuy ? (tr.side === 'SELL' && tr.price <= ord.limitPrice) : (tr.side === 'BUY' && tr.price >= ord.limitPrice));
      if (!strictlyThrough && !oppAtTouch) continue;
      if (tr.tsMs > lastTs) {
        lastTs = tr.tsMs;
        sameTsSeen.clear();
      }
      sameTsSeen.add(tr.id);
      touchCount++;
      let avail = Number(tr.quoteUsd);
      cumThrough += avail;
      if (qRem > 0) {
        const burn = Math.min(qRem, avail);
        qRem -= burn;
        avail -= burn;
      }
      if (avail > 0) {
        const take = Math.min(rem, avail);
        mUsd += take;
        mDriftSum += take * curFillDriftBps;
        rem -= take;
      }
    }

    const boundedSameTs = [...sameTsSeen].slice(-500);
    const makerAvgDriftBps = mUsd > 0 ? (mDriftSum / mUsd) : curFillDriftBps;
    const makerSavedBps = (ord.takerFeeBps + ord.takerImpactBps) - (ord.makerFeeBps + makerAvgDriftBps);

    const vRow = liveByVenue?.[ord.symbol]?.[ord.source];
    const row = (vRow && vRow.price > 0) ? vRow : liveBySym?.[ord.symbol];
    const px = Number(row?.price || 0);

    if (rem <= 1) {
      const savedUsd = ord.notionalUsd * (makerSavedBps / 10_000);
      ledger.history.unshift({
        ...ord,
        status: 'MAKER_FILL',
        filledMakerUsd: Number(ord.notionalUsd.toFixed(2)),
        filledMakerDriftSum: Number(mDriftSum.toFixed(4)),
        remUsd: 0,
        cumThroughVolUsd: Number(cumThrough.toFixed(2)),
        queueAheadRemainingUsd: Number(qRem.toFixed(2)),
        touchCount,
        lastTradeTsMs: lastTs,
        lastTsSeenIds: boundedSameTs,
        seenTradeIds: boundedSameTs.slice(-60),
        fillPrice: ord.limitPrice,
        fillFeeBps: ord.makerFeeBps,
        adverseDriftBps: Number(makerAvgDriftBps.toFixed(2)),
        savedBps: Number(makerSavedBps.toFixed(2)),
        savedUsd: Number(savedUsd.toFixed(4)),
        filledAtMs: nowMs
      });
      ledger.totals.makerFills += 1;
      ledger.totals.makerFilledUsd = (ledger.totals.makerFilledUsd || 0) + ord.notionalUsd;
      ledger.totals.totalNotionalUsd = (ledger.totals.totalNotionalUsd || 0) + ord.notionalUsd;
      ledger.totals.sumSavedBps += makerSavedBps;
      ledger.totals.totalSavedUsd += savedUsd;
      filled++;
    } else if (nowMs >= ord.expiresAtMs && (ord.repegCount || 0) < (ord.repegMax || 0) && px > 0) {
      const nextCount = (ord.repegCount || 0) + 1;
      const offBps = Math.max(0, Number(ord.passiveOffsetBps || 0));
      const nextLim = offBps > 0
        ? Number((isBuy ? px * (1 - offBps / 10_000) : px * (1 + offBps / 10_000)).toPrecision(8))
        : px;
      const nextTouch = isBuy ? nextLim * 0.9998 : nextLim * 1.0002;
      const nextWinMs = Array.isArray(ord.repegWindowsMs) && ord.repegWindowsMs[nextCount] >= 60_000
        ? ord.repegWindowsMs[nextCount]
        : (ord.repegWindowMs || LIMIT_SHADOW_WINDOW_MS);
      // Reset queue position AND advance windowPlacedAtMs/lastTradeTsMs to nowMs (prevents Window-1 lookback leak!)
      const resetQ = Number(ord.queueAheadInitUsd || 0);
      keep.push({
        ...ord,
        limitPrice: nextLim,
        touchPrice: Number(nextTouch.toPrecision(8)),
        queueAheadRemainingUsd: resetQ,
        cumThroughVolUsd: Number(cumThrough.toFixed(2)),
        filledMakerUsd: Number(mUsd.toFixed(2)),
        filledMakerDriftSum: Number(mDriftSum.toFixed(4)),
        remUsd: Number(rem.toFixed(2)),
        touchCount,
        windowPlacedAtMs: nowMs,
        lastTradeTsMs: Math.max(lastTs, nowMs),
        lastTsSeenIds: [],
        seenTradeIds: [],
        repegCount: nextCount,
        expiresAtMs: nowMs + nextWinMs
      });
      repegged++;
    } else if (nowMs >= ord.expiresAtMs) {
      const ref = ord.takerRefPrice || px || ord.limitPrice;
      const livePx = px > 0 ? px : ref;
      const adverseDriftBps = ref > 0
        ? (isBuy ? ((livePx / ref) - 1) * 10_000 : (1 - (livePx / ref)) * 10_000)
        : 0;
      const mFrac = ord.notionalUsd > 0 ? mUsd / ord.notionalUsd : 0;
      const rFrac = 1 - mFrac;
      // Smaller leftover remUsd pays reduced taker impact proportional to rFrac (approx √rFrac..rFrac)
      const remImpBps = ord.takerImpactBps * Math.sqrt(Math.max(0, rFrac));
      const remSavedBps = (ord.takerImpactBps - remImpBps) - adverseDriftBps;
      const blendedSavedBps = mFrac * makerSavedBps + rFrac * remSavedBps;
      const savedUsd = ord.notionalUsd * (blendedSavedBps / 10_000);
      const isPartial = mUsd > 1;
      ledger.history.unshift({
        ...ord,
        status: isPartial ? 'PARTIAL_MAKER_FALLBACK' : 'MARKET_FALLBACK',
        filledMakerUsd: Number(mUsd.toFixed(2)),
        filledMakerDriftSum: Number(mDriftSum.toFixed(4)),
        remUsd: Number(rem.toFixed(2)),
        cumThroughVolUsd: Number(cumThrough.toFixed(2)),
        queueAheadRemainingUsd: Number(qRem.toFixed(2)),
        touchCount,
        lastTradeTsMs: lastTs,
        lastTsSeenIds: boundedSameTs,
        seenTradeIds: boundedSameTs.slice(-60),
        fillPrice: livePx,
        fillFeeBps: Number((mFrac * ord.makerFeeBps + rFrac * ord.takerFeeBps).toFixed(2)),
        adverseDriftBps: Number(adverseDriftBps.toFixed(2)),
        savedBps: Number(blendedSavedBps.toFixed(2)),
        savedUsd: Number(savedUsd.toFixed(4)),
        filledAtMs: nowMs
      });
      if (isPartial) {
        ledger.totals.partialFallbacks = (ledger.totals.partialFallbacks || 0) + 1;
        partialExpired++;
      } else {
        ledger.totals.marketFallbacks += 1;
        expired++;
      }
      ledger.totals.makerFilledUsd = (ledger.totals.makerFilledUsd || 0) + mUsd;
      ledger.totals.totalNotionalUsd = (ledger.totals.totalNotionalUsd || 0) + ord.notionalUsd;
      ledger.totals.sumSavedBps += blendedSavedBps;
      ledger.totals.totalSavedUsd += savedUsd;
      ledger.totals.sumAdverseDriftBps += adverseDriftBps;
      ledger.totals.fallbackCountForDrift += 1;
    } else {
      keep.push({
        ...ord,
        queueAheadRemainingUsd: Number(qRem.toFixed(2)),
        cumThroughVolUsd: Number(cumThrough.toFixed(2)),
        filledMakerUsd: Number(mUsd.toFixed(2)),
        filledMakerDriftSum: Number(mDriftSum.toFixed(4)),
        remUsd: Number(rem.toFixed(2)),
        touchCount,
        lastTradeTsMs: lastTs,
        lastTsSeenIds: boundedSameTs,
        seenTradeIds: boundedSameTs.slice(-60)
      });
    }
  }

  ledger.pending = keep;
  if (ledger.history.length > MAX_HISTORY) ledger.history = ledger.history.slice(0, MAX_HISTORY);
  return { filled, partialExpired, expired, repegged, stillPending: keep.length };
}
