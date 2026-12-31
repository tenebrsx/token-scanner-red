import { CONFIG } from '../config.js';
import { analyzeOrderBook, computeCandleCVDProxy, computeTradeCVD } from '../engine/microstructure.js';
import { recordAndComputeRolling } from '../engine/rollingHistory.js';
import { recordProviderOk, recordProviderError, isProviderCoolingDown } from './http.js';

const DETAIL_TTL_MS = 6 * 60 * 60 * 1000;      // 6h cache for contractSize & active state
const FUNDING_FALLBACK_TTL_MS = 15 * 60 * 1000;// 15m cache when nextSettleTime is unavailable
const SPOT_MISS_TTL_MS = 6 * 60 * 60 * 1000;   // 6h negative cache for perp-only contracts
const ENRICH_CONCURRENCY = Number(process.env.MEXC_CONCURRENCY || 6);
const KLINE_LOOKBACK_BARS = 290;
const KLINE_INTERVAL_SEC = 900;                // 15m

// Module-level caches (zero extra HTTP churn across 60s scans)
let contractMetaCache = { fetchedAt: 0, bySymbol: new Map() };
const nextSettleCache = new Map();             // symbol -> { nextSettleTimeMs, fetchedAt }
const spotStatusCache = new Map();             // spotSymbol -> { available, checkedAt }

export function resetMexcCaches() {
  contractMetaCache = { fetchedAt: 0, bySymbol: new Map() };
  nextSettleCache.clear();
  spotStatusCache.clear();
}

async function fetchJson(url, { timeoutMs = 7000, retries = 1 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (res.status === 429 && attempt < retries) {
        clearTimeout(timer);
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        continue;
      }
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} for ${url}`);
        err.status = res.status;
        throw err;
      }
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (err?.status === 400 || err?.status === 404 || attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, 200));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const count = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        results[idx] = await worker(items[idx], idx);
      }
    })
  );
  return results;
}

/**
 * Fetches & caches MEXC `contractSize` + trading `state` (6h TTL).
 * Fixes 100x–10,000x `oiUsd` and order-book notional distortion (e.g. BTC_USDT = 0.0001).
 */
async function getContractMetaMap(base) {
  const now = Date.now();
  if (contractMetaCache.bySymbol.size > 0 && now - contractMetaCache.fetchedAt < DETAIL_TTL_MS) {
    return contractMetaCache.bySymbol;
  }
  try {
    const res = await fetchJson(`${base}/detail`, { timeoutMs: 8000, retries: 1 });
    const list = Array.isArray(res?.data) ? res.data : [];
    const map = new Map();
    for (const c of list) {
      if (!c?.symbol) continue;
      map.set(c.symbol, {
        contractSize: Number(c.contractSize || 1) || 1,
        active: Number(c.state ?? 0) === 0
      });
    }
    if (map.size > 0) {
      contractMetaCache = { fetchedAt: now, bySymbol: map };
    }
  } catch {
    // Keep stale cache if refresh fails; fallback defaults to contractSize = 1
  }
  return contractMetaCache.bySymbol;
}

async function getNextSettleTime(base, symbol) {
  const now = Date.now();
  const cached = nextSettleCache.get(symbol);
  if (cached) {
    const validUntil = cached.nextSettleTimeMs > now
      ? cached.nextSettleTimeMs
      : cached.fetchedAt + FUNDING_FALLBACK_TTL_MS;
    if (now < validUntil) return cached.nextSettleTimeMs;
  }
  try {
    const res = await fetchJson(`${base}/funding_rate/${symbol}`, { timeoutMs: 5000, retries: 0 });
    const nextSettleTimeMs = Number(res?.data?.nextSettleTime || 0);
    nextSettleCache.set(symbol, { nextSettleTimeMs, fetchedAt: now });
    return nextSettleTimeMs;
  } catch {
    nextSettleCache.set(symbol, { nextSettleTimeMs: 0, fetchedAt: now });
    return 0;
  }
}

function shouldFetchSpot(spotSymbol) {
  const entry = spotStatusCache.get(spotSymbol);
  if (!entry) return true;
  if (entry.available) return true;
  return Date.now() - entry.checkedAt >= SPOT_MISS_TTL_MS;
}

function markSpotResult(spotSymbol, res) {
  if (res.status === 'fulfilled') {
    spotStatusCache.set(spotSymbol, { available: true, checkedAt: Date.now() });
  } else {
    const st = res.reason?.status;
    if (st === 400 || st === 404) {
      spotStatusCache.set(spotSymbol, { available: false, checkedAt: Date.now() });
    }
  }
}

/**
 * Fetches top moving perpetual futures contracts from MEXC public API (no API key required).
 * Optimized with:
 *   - Bounded 62-bar kline window (`start`/`end`: ~6.3 KB vs 198 KB full dump, 31x smaller)
 *   - 6h cached `contractSize` map (accurate OI USD & USD order-book depth)
 *   - Settlement-TTL cached `nextSettleTime` (saves 1 req/coin/scan)
 *   - 6h negative cache for perp-only symbols without Spot markets
 *   - Bounded concurrency pool (`MEXC_CONCURRENCY`, default 6) + 429 retry
 */
let mexcTickerCache = { fetchedAt: 0, bySymbol: new Map(), rawList: [] };

export async function fetchMexcTickerMap({ force = false } = {}) {
  const now = Date.now();
  if (!force && mexcTickerCache.bySymbol.size > 0 && now - mexcTickerCache.fetchedAt < 20_000) {
    return mexcTickerCache;
  }
  if (isProviderCoolingDown('mexc', now)) return mexcTickerCache;

  const base = CONFIG.endpoints.mexcContractBase;
  const t0 = Date.now();
  try {
    const [tickerRes, metaMap] = await Promise.all([
      fetchJson(`${base}/ticker`),
      getContractMetaMap(base)
    ]);
    const all = Array.isArray(tickerRes?.data) ? tickerRes.data : [];
    const map = new Map();
    for (const t of all) {
      if (!t.symbol?.endsWith('_USDT')) continue;
      const meta = metaMap.get(t.symbol);
      if (meta && !meta.active) continue;
      const price = Number(t.lastPrice || 0);
      if (price <= 0) continue;
      const contractSize = meta?.contractSize || 1;
      const oiContracts = Number(t.holdVol || 0);
      const spotSym = t.symbol.replace('_', '');
      const change24hPct = Number(t.riseFallRate || 0) * 100;
      map.set(spotSym, {
        symbol: t.symbol,
        spotSymbol: spotSym,
        contractSize,
        price,
        change24hPct,
        ret24Pct: change24hPct,
        quoteVolume24h: Number(t.amount24 || 0),
        fundingRate: Number(t.fundingRate || 0),
        oiContracts,
        oiUsd: oiContracts * contractSize * price,
        fairPrice: Number(t.fairPrice || price),
        indexPrice: Number(t.indexPrice || price),
        highPrice: Number(t.high24Price || 0),
        lowPrice: Number(t.lower24Price || 0),
        flatBars: Number(t.high24Price) > 0 && Number(t.high24Price) === Number(t.lower24Price) ? 24 : 0
      });
    }
    if (map.size > 0) {
      mexcTickerCache = { fetchedAt: now, bySymbol: map, rawList: [...map.values()] };
      recordProviderOk('mexc', { status: 200, latencyMs: Date.now() - t0, contractCount: map.size });
    }
    return mexcTickerCache;
  } catch (err) {
    recordProviderError('mexc', err, { latencyMs: Date.now() - t0 });
    throw err;
  }
}

export async function fetchMexcUniverseWithMeta(limit = CONFIG.scanLimit) {
  const { bySymbol, rawList: allUsdt } = await fetchMexcTickerMap({ force: true });
  const btcTicker = bySymbol.get('BTCUSDT');
  const btcChangePct = btcTicker ? btcTicker.change24hPct : 0;

  const universeRows = allUsdt
    .filter((t) => t.spotSymbol !== 'BTCUSDT')
    .map((t) => ({
      symbol: t.spotSymbol,
      price: t.price,
      ret24Pct: t.change24hPct,
      quoteVolume24h: t.quoteVolume24h,
      fundingRate: t.fundingRate,
      nextFundingTimeMs: 0,
      flatBars: t.flatBars,
      source: 'mexc'
    }));

  const candidates = allUsdt
    .filter(
      (t) =>
        t.quoteVolume24h >= CONFIG.mexcMin24hQuoteVolume &&
        Math.abs(t.change24hPct) >= CONFIG.mexcMinAbs24hChangePct
    )
    .sort((a, b) => Math.abs(b.change24hPct) - Math.abs(a.change24hPct))
    .slice(0, limit);

  const enriched = await mapWithConcurrency(candidates, ENRICH_CONCURRENCY, async (c) => {
    try {
      return await enrichMexcToken(c, btcChangePct);
    } catch {
      return null;
    }
  });

  return {
    snapshots: enriched.filter(Boolean),
    universeRows
  };
}

export async function fetchMexcUniverse(limit = CONFIG.scanLimit) {
  const { snapshots } = await fetchMexcUniverseWithMeta(limit);
  return snapshots;
}

export async function enrichMexcToken(t, btcChangePct) {
  const base = CONFIG.endpoints.mexcContractBase;
  const spotBase = CONFIG.endpoints.mexcSpotBase;
  const spotSymbol = t.symbol.replace('_', '');
  const endSec = Math.floor(Date.now() / 1000);
  const startSec = endSec - KLINE_LOOKBACK_BARS * KLINE_INTERVAL_SEC;
  const wantSpot = shouldFetchSpot(spotSymbol);

  const [klineRes, depthRes, dealsRes, nextSettleRes, spotKlineRes, spotTradesRes] =
    await Promise.allSettled([
      fetchJson(`${base}/kline/${t.symbol}?interval=Min15&start=${startSec}&end=${endSec}`),
      fetchJson(`${base}/depth/${t.symbol}?limit=20`),
      fetchJson(`${base}/deals/${t.symbol}?limit=100`),
      getNextSettleTime(base, t.symbol),
      wantSpot
        ? fetchJson(`${spotBase}/klines?symbol=${spotSymbol}&interval=15m&limit=36`, { retries: 0 })
        : Promise.resolve(null),
      wantSpot
        ? fetchJson(`${spotBase}/trades?symbol=${spotSymbol}&limit=100`, { retries: 0 })
        : Promise.resolve(null)
    ]);

  if (wantSpot && spotKlineRes.status === 'rejected') markSpotResult(spotSymbol, spotKlineRes);
  else if (wantSpot && Array.isArray(spotKlineRes.value)) markSpotResult(spotSymbol, spotKlineRes);

  // Perp 15m klines (bounded to ~290 bars for a full 72h macro VWAP window)
  const candles = [];
  if (klineRes.status === 'fulfilled' && klineRes.value?.data?.close) {
    const d = klineRes.value.data;
    const len = d.close.length;
    const start = Math.max(0, len - 290);
    for (let i = start; i < len; i++) {
      candles.push({
        time: Number(d.time[i]) * 1000,
        open: Number(d.open[i]),
        high: Number(d.high[i]),
        low: Number(d.low[i]),
        close: Number(d.close[i]),
        volume: Number(d.vol[i]) * t.contractSize
      });
    }
  }

  // Spot 15m klines
  let spotCandles = [];
  if (spotKlineRes.status === 'fulfilled' && Array.isArray(spotKlineRes.value)) {
    spotCandles = spotKlineRes.value.map((k) => ({
      time: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5])
    }));
  }

  // Order book depth (scale contract qty -> base token qty using contractSize)
  let orderBook = { bids: [], asks: [] };
  if (depthRes.status === 'fulfilled' && depthRes.value?.data) {
    orderBook = {
      bids: (depthRes.value.data.bids || []).map((b) => [Number(b[0]), Number(b[1]) * t.contractSize]),
      asks: (depthRes.value.data.asks || []).map((a) => [Number(a[0]), Number(a[1]) * t.contractSize])
    };
  }
  const bookMetrics = analyzeOrderBook(orderBook.bids, orderBook.asks, t.price);

  // Live Perp CVD from trade tape + candle blend
  const perpCandleCvd = computeCandleCVDProxy(candles, 12).normalizedSlope;
  let perpCvdSlope = perpCandleCvd;
  if (dealsRes.status === 'fulfilled' && Array.isArray(dealsRes.value?.data)) {
    const trades = dealsRes.value.data.map((d) => ({
      price: Number(d.p),
      qty: Number(d.v) * t.contractSize,
      side: Number(d.T) === 1 ? 'BUY' : 'SELL'
    }));
    const tradeCvd = computeTradeCVD(trades);
    perpCvdSlope = Number((tradeCvd.normalizedSlope * 0.7 + perpCandleCvd * 0.3).toFixed(1));
  }

  // Live Spot CVD from Spot trade tape + candle blend
  const hasSpotTrades = spotTradesRes.status === 'fulfilled' && Array.isArray(spotTradesRes.value) && spotTradesRes.value.length > 0;
  const hasSpotData = spotCandles.length > 0 || hasSpotTrades;
  const spotCandleCvd = spotCandles.length
    ? computeCandleCVDProxy(spotCandles, 12).normalizedSlope
    : Number((perpCvdSlope * 0.7).toFixed(1));
  let spotCvdSlope = spotCandleCvd;
  if (hasSpotTrades) {
    const sTrades = spotTradesRes.value.map((tr) => ({
      price: Number(tr.price),
      qty: Number(tr.qty),
      isBuyerMaker: Boolean(tr.isBuyerMaker)
    }));
    const sTradeCvd = computeTradeCVD(sTrades);
    spotCvdSlope = Number((sTradeCvd.normalizedSlope * 0.7 + spotCandleCvd * 0.3).toFixed(1));
  }

  const nextFundingTimeMs =
    nextSettleRes.status === 'fulfilled' ? Number(nextSettleRes.value || 0) : 0;

  const perpSpotBasisPct =
    t.indexPrice > 0 ? ((t.price - t.indexPrice) / t.indexPrice) * 100 : 0;

  // Accurate OI USD using contractSize + rolling cross-scan tracking
  const oiUsd = t.oiContracts * t.contractSize * t.price;
  const rolling = recordAndComputeRolling(`MEXC:${spotSymbol}`, {
    time: Date.now(),
    price: t.price,
    oiUsd,
    fundingRate: t.fundingRate,
    whaleWallSide: bookMetrics.whaleWallSide,
    whaleWallMultiplier: bookMetrics.whaleWallMultiplier,
    obiPct: bookMetrics.obiPct
  });

  // Fallback to volume ratio only on the very first scan before 2+ OI samples exist
  const recentVol = candles.slice(-6).reduce((s, c) => s + c.volume, 0);
  const priorVol = candles.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2;
  const volRatio = priorVol > 0 ? (recentVol - priorVol) / priorVol : 0;
  const oiChangePct =
    rolling.oiChangePct !== null
      ? rolling.oiChangePct
      : Number(Math.max(-25, Math.min(35, volRatio * 14)).toFixed(2));

  const last6High = candles.length >= 12 ? Math.max(...candles.slice(-6).map((c) => c.high)) : t.price;
  const prev6High = candles.length >= 12 ? Math.max(...candles.slice(-12, -6).map((c) => c.high)) : t.price;
  const oiDivergenceBearish =
    rolling.oiDivergenceBearish !== null
      ? rolling.oiDivergenceBearish
      : last6High > prev6High && volRatio < -0.15;

  return {
    symbol: spotSymbol,
    exchange: 'MEXC',
    price: t.price,
    change24hPct: t.change24hPct,
    quoteVolume24h: t.quoteVolume24h,
    candles,
    fundingRate: t.fundingRate,
    fundingVelocity: rolling.fundingVelocity,
    nextFundingTimeMs,
    oiUsd,
    oiChangePct,
    oiDivergenceBearish,
    perpSpotBasisPct,
    topTraderLongShortRatio: 1.0,
    retailLongRatioPct: t.fundingRate > 0.0003 ? 68 : t.fundingRate < -0.001 ? 35 : 52,
    spotCvdSlope,
    perpCvdSlope,
    orderBook,
    spoofFlipDetected: rolling.spoofFlipDetected,
    liqFlushDetected: t.change24hPct <= -14 && (oiChangePct <= -8 || volRatio > 1.2),
    hasOnChainData: false,
    hasSpotData,
    hasOrderBook: orderBook.bids.length > 0 && orderBook.asks.length > 0,
    hasOiData: oiUsd > 0,
    cexNetInflowScore: 0,
    mmWalletDepositAlert: false,
    btcRelativeStrengthPct: Number((t.change24hPct - btcChangePct).toFixed(2)),
    sectorLaggardAlert: false,
    pumpAgeLegs: t.change24hPct > 60 ? 3 : t.change24hPct > 25 ? 2 : 1
  };
}
