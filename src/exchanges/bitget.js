/**
 * Bitget USDT-FUTURES public API adapter (`api.bitget.com/api/v2/mix/market`).
 * 900+ USDT perp contracts, fast bulk tickers, L2 depth, side-tagged fills,
 * OI, funding + next update, and hourly account long/short ratios.
 */
import { CONFIG } from '../config.js';
import { analyzeOrderBook, computeCandleCVDProxy, computeTradeCVD } from '../engine/microstructure.js';
import { recordAndComputeRolling } from '../engine/rollingHistory.js';
import {
  fetchJson,
  mapWithConcurrency,
  recordProviderOk,
  recordProviderError,
  isProviderCoolingDown,
  toUsdtPair
} from './http.js';

const CONCURRENCY = Number(process.env.BITGET_CONCURRENCY || 5);
const TICKER_TTL_MS = 20_000;
const AUX_TTL_MS = 45_000;

let tickerCache = { fetchedAt: 0, bySymbol: new Map(), rawList: [] };
const auxCache = new Map();

const BITGET_GRAN = {
  '1': '1m', '1m': '1m',
  '5': '5m', '5m': '5m',
  '15': '15m', '15m': '15m',
  '60': '1H', '1h': '1H',
  '240': '4H', '4h': '4H',
  'D': '1D', '1d': '1D'
};

export function resetBitgetCaches() {
  tickerCache = { fetchedAt: 0, bySymbol: new Map(), rawList: [] };
  auxCache.clear();
}

export async function fetchBitgetTickerMap({ force = false } = {}) {
  const now = Date.now();
  if (!force && tickerCache.bySymbol.size > 0 && now - tickerCache.fetchedAt < TICKER_TTL_MS) {
    return tickerCache;
  }
  if (isProviderCoolingDown('bitget', now)) return tickerCache;

  const base = CONFIG.endpoints.bitgetFuturesBase;
  const t0 = Date.now();
  try {
    const res = await fetchJson(`${base}/tickers?productType=USDT-FUTURES`, {
      provider: 'bitget',
      timeoutMs: 8500,
      retries: 1
    });
    const list = Array.isArray(res?.data) ? res.data : [];
    const map = new Map();
    for (const t of list) {
      if (!t?.symbol?.endsWith('USDT')) continue;
      const price = Number(t.lastPr || 0);
      if (price <= 0) continue;
      const chgPct = Number(t.change24h || 0) * 100;
      const markPrice = Number(t.markPrice || price);
      const oiBase = Number(t.holdingAmount || 0);
      map.set(t.symbol, {
        symbol: t.symbol,
        price,
        change24hPct: Number(chgPct.toFixed(2)),
        ret24Pct: Number(chgPct.toFixed(2)),
        quoteVolume24h: Number(t.usdtVolume || t.quoteVolume || 0),
        fundingRate: Number(t.fundingRate || 0),
        markPrice,
        indexPrice: Number(t.indexPrice || price),
        oiUsd: oiBase * markPrice,
        highPrice: Number(t.high24h || 0),
        lowPrice: Number(t.low24h || 0),
        flatBars: Number(t.high24h) > 0 && Number(t.high24h) === Number(t.low24h) ? 24 : 0
      });
    }
    if (map.size > 0) {
      tickerCache = { fetchedAt: now, bySymbol: map, rawList: [...map.values()] };
      recordProviderOk('bitget', { status: 200, latencyMs: Date.now() - t0, contractCount: map.size });
    }
    return tickerCache;
  } catch (err) {
    recordProviderError('bitget', err, { latencyMs: Date.now() - t0 });
    throw err;
  }
}

export async function fetchBitgetAuxStats(rawSymbol) {
  const sym = toUsdtPair(rawSymbol);
  if (!sym || isProviderCoolingDown('bitget')) return null;

  const now = Date.now();
  const cached = auxCache.get(sym);
  if (cached && now - cached.at < AUX_TTL_MS) return cached.data;

  if (tickerCache.bySymbol.size > 0 && !tickerCache.bySymbol.has(sym)) {
    auxCache.set(sym, { at: now, data: null });
    return null;
  }

  const base = CONFIG.endpoints.bitgetFuturesBase;
  const [lsRes, fundRes] = await Promise.allSettled([
    fetchJson(`${base}/account-long-short?symbol=${sym}&productType=USDT-FUTURES&period=1H`, { timeoutMs: 5000, retries: 0 }),
    fetchJson(`${base}/current-fund-rate?symbol=${sym}&productType=USDT-FUTURES`, { timeoutMs: 5000, retries: 0 })
  ]);

  let retailLongRatioPct = null;
  if (lsRes.status === 'fulfilled' && Array.isArray(lsRes.value?.data) && lsRes.value.data.length) {
    const latest = lsRes.value.data.at(-1);
    const lPct = Number(latest.longAccountRatio || 0);
    if (lPct > 0) retailLongRatioPct = Number((lPct * 100).toFixed(1));
  }

  let fundingRate = null;
  let nextFundingTimeMs = 0;
  if (fundRes.status === 'fulfilled' && Array.isArray(fundRes.value?.data) && fundRes.value.data.length) {
    const f = fundRes.value.data[0];
    fundingRate = Number(f.fundingRate || 0);
    nextFundingTimeMs = Number(f.nextUpdate || 0);
  }

  const data = (retailLongRatioPct !== null || fundingRate !== null)
    ? { source: 'bitget', retailLongRatioPct, fundingRate, nextFundingTimeMs }
    : null;
  auxCache.set(sym, { at: now, data });
  return data;
}

export async function enrichBitgetToken(t, btcChangePct = 0) {
  const base = CONFIG.endpoints.bitgetFuturesBase;
  const [klineRes, depthRes, fillsRes, aux] = await Promise.all([
    fetchJson(`${base}/candles?symbol=${t.symbol}&productType=USDT-FUTURES&granularity=15m&limit=200`, { timeoutMs: 7000, retries: 0 }).catch(() => null),
    fetchJson(`${base}/merge-depth?symbol=${t.symbol}&productType=USDT-FUTURES&limit=20`, { timeoutMs: 5500, retries: 0 }).catch(() => null),
    fetchJson(`${base}/fills?symbol=${t.symbol}&productType=USDT-FUTURES&limit=100`, { timeoutMs: 5500, retries: 0 }).catch(() => null),
    fetchBitgetAuxStats(t.symbol).catch(() => null)
  ]);

  const candles = Array.isArray(klineRes?.data)
    ? klineRes.data.map((k) => ({
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5] || 0)
      }))
    : [];

  let orderBook = { bids: [], asks: [] };
  const dd = depthRes?.data;
  if (dd) {
    orderBook = {
      bids: (dd.bids || []).map((b) => [Number(b[0]), Number(b[1])]),
      asks: (dd.asks || []).map((a) => [Number(a[0]), Number(a[1])])
    };
  }
  const bookMetrics = analyzeOrderBook(orderBook.bids, orderBook.asks, t.price);

  const perpCandleCvd = computeCandleCVDProxy(candles, 12).normalizedSlope;
  let perpCvdSlope = perpCandleCvd;
  if (Array.isArray(fillsRes?.data) && fillsRes.data.length) {
    const trades = fillsRes.data.map((tr) => ({
      price: Number(tr.price),
      qty: Number(tr.size),
      side: tr.side === 'buy' ? 'BUY' : 'SELL'
    }));
    perpCvdSlope = Number((computeTradeCVD(trades).normalizedSlope * 0.7 + perpCandleCvd * 0.3).toFixed(1));
  }

  const oiUsd = t.oiUsd || 0;
  const fundingRate = aux?.fundingRate ?? t.fundingRate ?? 0;
  const rolling = recordAndComputeRolling(`BITGET:${t.symbol}`, {
    time: Date.now(),
    price: t.price,
    oiUsd,
    fundingRate,
    whaleWallSide: bookMetrics.whaleWallSide,
    whaleWallMultiplier: bookMetrics.whaleWallMultiplier,
    obiPct: bookMetrics.obiPct
  });
  const oiChangePct = rolling.oiChangePct !== null ? rolling.oiChangePct : 0;
  const perpSpotBasisPct = t.indexPrice > 0 ? ((t.markPrice - t.indexPrice) / t.indexPrice) * 100 : 0;

  return {
    symbol: t.symbol,
    exchange: 'BITGET',
    price: t.price,
    change24hPct: t.change24hPct,
    quoteVolume24h: t.quoteVolume24h,
    candles,
    fundingRate,
    fundingVelocity: rolling.fundingVelocity,
    nextFundingTimeMs: aux?.nextFundingTimeMs || 0,
    oiUsd,
    oiChangePct,
    oiDivergenceBearish: Boolean(rolling.oiDivergenceBearish),
    perpSpotBasisPct,
    topTraderLongShortRatio: 1.0,
    retailLongRatioPct: aux?.retailLongRatioPct ?? 50,
    spotCvdSlope: Number((perpCvdSlope * 0.72).toFixed(1)),
    perpCvdSlope,
    orderBook,
    spoofFlipDetected: rolling.spoofFlipDetected,
    liqFlushDetected: t.change24hPct <= -14 && oiChangePct <= -8,
    hasOnChainData: false,
    hasSpotData: false,
    hasOrderBook: orderBook.bids.length > 0 && orderBook.asks.length > 0,
    hasOiData: oiUsd > 0,
    hasWhaleRatio: false,
    hasRealLiqData: false,
    hasTakerFlowRatio: false,
    cexNetInflowScore: 0,
    mmWalletDepositAlert: false,
    btcRelativeStrengthPct: Number((t.change24hPct - btcChangePct).toFixed(2)),
    sectorLaggardAlert: false,
    pumpAgeLegs: t.change24hPct > 60 ? 3 : t.change24hPct > 25 ? 2 : 1
  };
}

export async function fetchBitgetUniverseWithMeta(limit = CONFIG.scanLimit) {
  const { bySymbol, rawList } = await fetchBitgetTickerMap({ force: true });
  const btc = bySymbol.get('BTCUSDT');
  const btcChangePct = btc ? btc.change24hPct : 0;

  const universeRows = rawList
    .filter((t) => t.symbol !== 'BTCUSDT')
    .map((t) => ({
      symbol: t.symbol,
      price: t.price,
      ret24Pct: t.change24hPct,
      quoteVolume24h: t.quoteVolume24h,
      fundingRate: t.fundingRate,
      nextFundingTimeMs: 0,
      flatBars: t.flatBars,
      source: 'bitget'
    }));

  const minVol = Number(process.env.BITGET_MIN_24H_QUOTE_VOLUME || 1_000_000);
  const minChg = Number(process.env.BITGET_MIN_ABS_24H_CHANGE_PCT || 5);
  const candidates = rawList
    .filter((t) => t.quoteVolume24h >= minVol && Math.abs(t.change24hPct) >= minChg)
    .sort((a, b) => Math.abs(b.change24hPct) - Math.abs(a.change24hPct))
    .slice(0, limit);

  const enriched = await mapWithConcurrency(candidates, CONCURRENCY, async (c) => {
    try {
      return await enrichBitgetToken(c, btcChangePct);
    } catch {
      return null;
    }
  });

  return { snapshots: enriched.filter(Boolean), universeRows };
}

export async function fetchBitgetChartKlines({ symbol, interval = '15', limit = 180, startMs = null, endMs = null }) {
  const sym = toUsdtPair(symbol);
  const gran = BITGET_GRAN[String(interval)] || '15m';
  const qs = new URLSearchParams({
    symbol: sym,
    productType: 'USDT-FUTURES',
    granularity: gran,
    limit: String(Math.min(200, Math.max(40, limit)))
  });
  if (startMs) qs.set('startTime', String(Math.floor(startMs)));
  if (endMs) qs.set('endTime', String(Math.floor(endMs)));
  const raw = await fetchJson(`${CONFIG.endpoints.bitgetFuturesBase}/candles?${qs.toString()}`, {
    provider: 'bitget',
    timeoutMs: 8000,
    retries: 0,
    trackHealth: true
  });
  const rows = raw?.data;
  if (!Array.isArray(rows) || !rows.length) throw new Error(`No Bitget klines for ${sym}`);
  return rows.map((k) => ({
    time: Number(k[0]),
    open: Number(k[1]),
    high: Number(k[2]),
    low: Number(k[3]),
    close: Number(k[4]),
    volume: Number(k[5] || 0)
  }));
}

export async function fetchBitgetSingleToken(rawSymbol) {
  const sym = toUsdtPair(rawSymbol);
  const { bySymbol } = await fetchBitgetTickerMap();
  const t = bySymbol.get(sym);
  if (!t) throw new Error(`Symbol ${sym} not found on Bitget USDT-FUTURES`);
  const btc = bySymbol.get('BTCUSDT');
  return enrichBitgetToken(t, btc?.change24hPct || 0);
}
