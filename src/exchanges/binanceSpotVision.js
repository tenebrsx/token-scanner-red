/**
 * Official public Binance Spot Vision market-data adapter (`data-api.binance.vision/api/v3`).
 * Supplies real Spot OHLCV, exact `takerBuyQuoteVolume`, trade counts, and spot aggTrades
 * for cross-exchange `spotCvdSlope` enrichment (never touches geo-blocked `fapi.binance.com`).
 */
import { CONFIG } from '../config.js';
import { computeCandleCVDProxy, computeTradeCVD } from '../engine/microstructure.js';
import { fetchJson, isProviderCoolingDown, recordProviderOk, recordProviderError, toUsdtPair } from './http.js';

const TICKER_TTL_MS = 30_000;
const AUX_TTL_MS = 45_000;

let tickerCache = { fetchedAt: 0, bySymbol: new Map() };
const auxCache = new Map();

export function resetBinanceSpotVisionCaches() {
  tickerCache = { fetchedAt: 0, bySymbol: new Map() };
  auxCache.clear();
}

export async function fetchBinanceSpotTickerMap({ force = false } = {}) {
  const now = Date.now();
  if (!force && tickerCache.bySymbol.size > 0 && now - tickerCache.fetchedAt < TICKER_TTL_MS) {
    return tickerCache.bySymbol;
  }
  if (isProviderCoolingDown('binance-spot', now)) return tickerCache.bySymbol;

  const base = CONFIG.endpoints.binanceSpotVisionBase;
  const t0 = Date.now();
  try {
    const raw = await fetchJson(`${base}/ticker/24hr`, {
      provider: 'binance-spot',
      timeoutMs: 8000,
      retries: 0
    });
    const map = new Map();
    if (Array.isArray(raw)) {
      for (const t of raw) {
        if (!t?.symbol?.endsWith('USDT')) continue;
        const price = Number(t.lastPrice || 0);
        if (price <= 0) continue;
        map.set(t.symbol, {
          symbol: t.symbol,
          price,
          change24hPct: Number(t.priceChangePercent || 0),
          quoteVolume24h: Number(t.quoteVolume || 0),
          tradeCount24h: Number(t.count || 0)
        });
      }
    }
    if (map.size > 0) {
      tickerCache = { fetchedAt: now, bySymbol: map };
      recordProviderOk('binance-spot', { status: 200, latencyMs: Date.now() - t0, contractCount: map.size });
    }
    return map;
  } catch (err) {
    recordProviderError('binance-spot', err, { latencyMs: Date.now() - t0 });
    return tickerCache.bySymbol;
  }
}

/**
 * Fetches exact Spot taker-buy CVD (`takerBuyQuoteVolume` on 15m klines + live aggTrades).
 */
export async function fetchBinanceSpotAux(rawSymbol) {
  const sym = toUsdtPair(rawSymbol);
  if (!sym || isProviderCoolingDown('binance-spot')) return null;

  const now = Date.now();
  const cached = auxCache.get(sym);
  if (cached && now - cached.at < AUX_TTL_MS) return cached.data;

  // If we have a fresh universe ticker map and the pair isn't listed on Binance Spot, skip HTTP calls
  if (tickerCache.bySymbol.size > 0 && !tickerCache.bySymbol.has(sym)) {
    auxCache.set(sym, { at: now, data: null });
    return null;
  }

  const base = CONFIG.endpoints.binanceSpotVisionBase;
  const [klineRes, tradesRes] = await Promise.allSettled([
    fetchJson(`${base}/klines?symbol=${sym}&interval=15m&limit=36`, { timeoutMs: 5000, retries: 0 }),
    fetchJson(`${base}/aggTrades?symbol=${sym}&limit=100`, { timeoutMs: 5000, retries: 0 })
  ]);

  let takerBuySharePct = null;
  let spotCvdFromTaker = null;
  let spotCandles = [];
  if (klineRes.status === 'fulfilled' && Array.isArray(klineRes.value) && klineRes.value.length) {
    let totalQv = 0;
    let totalTbq = 0;
    spotCandles = klineRes.value.map((k) => {
      const qv = Number(k[7] || 0);
      const tbq = Number(k[10] || 0);
      totalQv += qv;
      totalTbq += tbq;
      return {
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
        quoteVolume: qv,
        takerBuyQuoteVolume: tbq,
        trades: Number(k[8] || 0)
      };
    });
    if (totalQv > 0) {
      takerBuySharePct = Number(((totalTbq / totalQv) * 100).toFixed(1));
      // Use last 12 bars (3h) for responsive taker flow slope (-100..+100)
      const tail = spotCandles.slice(-12);
      const qSum = tail.reduce((s, c) => s + c.quoteVolume, 0);
      const tbSum = tail.reduce((s, c) => s + c.takerBuyQuoteVolume, 0);
      if (qSum > 0) {
        const netRatio = (2 * tbSum - qSum) / qSum; // [-1, +1]
        spotCvdFromTaker = Math.max(-100, Math.min(100, netRatio * 220));
      }
    }
  }

  let spotTradeCvd = null;
  if (tradesRes.status === 'fulfilled' && Array.isArray(tradesRes.value) && tradesRes.value.length) {
    const trades = tradesRes.value.map((tr) => ({
      price: Number(tr.p),
      qty: Number(tr.q),
      isBuyerMaker: Boolean(tr.m)
    }));
    spotTradeCvd = computeTradeCVD(trades).normalizedSlope;
  }

  if (spotCandles.length === 0 && spotTradeCvd === null) {
    auxCache.set(sym, { at: now, data: null });
    return null;
  }

  const candleFallback = spotCandles.length ? computeCandleCVDProxy(spotCandles, 12).normalizedSlope : 0;
  const klineSignal = spotCvdFromTaker !== null ? spotCvdFromTaker : candleFallback;
  const spotCvdSlope = spotTradeCvd !== null
    ? Number((spotTradeCvd * 0.65 + klineSignal * 0.35).toFixed(1))
    : Number(klineSignal.toFixed(1));

  const data = {
    source: 'binance-spot',
    symbol: sym,
    spotCvdSlope,
    takerBuySharePct,
    spotPrice: spotCandles.length ? spotCandles.at(-1).close : 0,
    spotTradeCount15m: spotCandles.length ? spotCandles.at(-1).trades : 0,
    candles: spotCandles
  };
  auxCache.set(sym, { at: now, data });
  return data;
}

export async function fetchBinanceSpotChartKlines({ symbol, interval = '15m', limit = 180, startMs = null, endMs = null }) {
  const sym = toUsdtPair(symbol);
  const qs = new URLSearchParams({ symbol: sym, interval, limit: String(limit) });
  if (startMs) qs.set('startTime', String(Math.floor(startMs)));
  if (endMs) qs.set('endTime', String(Math.floor(endMs)));
  const raw = await fetchJson(`${CONFIG.endpoints.binanceSpotVisionBase}/klines?${qs.toString()}`, {
    provider: 'binance-spot',
    timeoutMs: 8000,
    retries: 0,
    trackHealth: true
  });
  if (!Array.isArray(raw) || !raw.length) throw new Error(`No Binance Spot klines for ${sym}`);
  return raw.map((k) => ({
    time: Number(k[0]),
    open: Number(k[1]),
    high: Number(k[2]),
    low: Number(k[3]),
    close: Number(k[4]),
    volume: Number(k[5])
  }));
}
