/**
 * Hyperliquid decentralized perpetual futures public API adapter (`api.hyperliquid.xyz/info`).
 * Provides CEX-independent reference funding, OI, oracle/mark premium, L2 book,
 * trade-count candles, and side-tagged recent trades.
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
  normalizeBaseSymbol
} from './http.js';

const CONCURRENCY = Number(process.env.HL_CONCURRENCY || 4);
const TICKER_TTL_MS = 20_000;

let tickerCache = { fetchedAt: 0, bySymbol: new Map(), rawList: [] };

const HL_IV = {
  '1': { iv: '1m', ms: 60_000 }, '1m': { iv: '1m', ms: 60_000 },
  '5': { iv: '5m', ms: 300_000 }, '5m': { iv: '5m', ms: 300_000 },
  '15': { iv: '15m', ms: 900_000 }, '15m': { iv: '15m', ms: 900_000 },
  '60': { iv: '1h', ms: 3_600_000 }, '1h': { iv: '1h', ms: 3_600_000 },
  '240': { iv: '4h', ms: 14_400_000 }, '4h': { iv: '4h', ms: 14_400_000 },
  'D': { iv: '1d', ms: 86_400_000 }, '1d': { iv: '1d', ms: 86_400_000 }
};

export function resetHyperliquidCaches() {
  tickerCache = { fetchedAt: 0, bySymbol: new Map(), rawList: [] };
}

export async function fetchHyperliquidTickerMap({ force = false } = {}) {
  const now = Date.now();
  if (!force && tickerCache.bySymbol.size > 0 && now - tickerCache.fetchedAt < TICKER_TTL_MS) {
    return tickerCache;
  }
  if (isProviderCoolingDown('hyperliquid', now)) return tickerCache;

  const t0 = Date.now();
  try {
    const res = await fetchJson(CONFIG.endpoints.hyperliquidInfoUrl, {
      provider: 'hyperliquid',
      method: 'POST',
      body: { type: 'metaAndAssetCtxs' },
      timeoutMs: 8000,
      retries: 1
    });
    const universe = Array.isArray(res?.[0]?.universe) ? res[0].universe : [];
    const ctxs = Array.isArray(res?.[1]) ? res[1] : [];
    const map = new Map();
    for (let i = 0; i < Math.min(universe.length, ctxs.length); i++) {
      const coin = universe[i]?.name;
      const ctx = ctxs[i];
      if (!coin || !ctx) continue;
      const markPx = Number(ctx.markPx || ctx.midPx || 0);
      if (markPx <= 0) continue;
      const prevPx = Number(ctx.prevDayPx || markPx);
      const chg = prevPx > 0 ? ((markPx - prevPx) / prevPx) * 100 : 0;
      const oiBase = Number(ctx.openInterest || 0);
      // Normalize HL kPEPE -> 1000PEPEUSDT key, standard BTC -> BTCUSDT
      const symbol = coin.startsWith('k') && coin.length > 2 && coin[1] === coin[1].toUpperCase()
        ? `1000${coin.slice(1)}USDT`
        : `${coin}USDT`;
      map.set(symbol, {
        coin,
        symbol,
        price: markPx,
        change24hPct: Number(chg.toFixed(2)),
        ret24Pct: Number(chg.toFixed(2)),
        quoteVolume24h: Number(ctx.dayNtlVlm || 0),
        // Hyperliquid funding is hourly; express raw 1h rate and note DEX source
        fundingRate: Number(ctx.funding || 0) * 8, // normalized to 8h-equivalent for cross-venue parity
        rawFundingRate1h: Number(ctx.funding || 0),
        markPrice: markPx,
        indexPrice: Number(ctx.oraclePx || markPx),
        premiumPct: Number(ctx.premium || 0) * 100,
        oiUsd: oiBase * markPx,
        highPrice: 0,
        lowPrice: 0,
        flatBars: 0
      });
    }
    if (map.size > 0) {
      tickerCache = { fetchedAt: now, bySymbol: map, rawList: [...map.values()] };
      recordProviderOk('hyperliquid', { status: 200, latencyMs: Date.now() - t0, contractCount: map.size });
    }
    return tickerCache;
  } catch (err) {
    recordProviderError('hyperliquid', err, { latencyMs: Date.now() - t0 });
    throw err;
  }
}

export async function enrichHyperliquidToken(t, btcChangePct = 0) {
  const url = CONFIG.endpoints.hyperliquidInfoUrl;
  const endMs = Date.now();
  const startMs = endMs - 200 * 900_000;

  const [klineRes, bookRes, tradesRes] = await Promise.allSettled([
    fetchJson(url, {
      method: 'POST',
      body: { type: 'candleSnapshot', req: { coin: t.coin, interval: '15m', startTime: startMs, endTime: endMs } },
      timeoutMs: 7000,
      retries: 0
    }),
    fetchJson(url, {
      method: 'POST',
      body: { type: 'l2Book', coin: t.coin },
      timeoutMs: 5500,
      retries: 0
    }),
    fetchJson(url, {
      method: 'POST',
      body: { type: 'recentTrades', coin: t.coin },
      timeoutMs: 5500,
      retries: 0
    })
  ]);

  const candles = klineRes.status === 'fulfilled' && Array.isArray(klineRes.value)
    ? klineRes.value.map((k) => ({
        time: Number(k.t),
        open: Number(k.o),
        high: Number(k.h),
        low: Number(k.l),
        close: Number(k.c),
        volume: Number(k.v || 0),
        trades: Number(k.n || 0)
      }))
    : [];

  let orderBook = { bids: [], asks: [] };
  const lv = bookRes.status === 'fulfilled' ? bookRes.value?.levels : null;
  if (Array.isArray(lv) && lv.length === 2) {
    orderBook = {
      bids: (lv[0] || []).map((b) => [Number(b.px), Number(b.sz)]),
      asks: (lv[1] || []).map((a) => [Number(a.px), Number(a.sz)])
    };
  }
  const bookMetrics = analyzeOrderBook(orderBook.bids, orderBook.asks, t.price);

  const perpCandleCvd = computeCandleCVDProxy(candles, 12).normalizedSlope;
  let perpCvdSlope = perpCandleCvd;
  if (tradesRes.status === 'fulfilled' && Array.isArray(tradesRes.value) && tradesRes.value.length) {
    const trades = tradesRes.value.map((tr) => ({
      price: Number(tr.px),
      qty: Number(tr.sz),
      side: tr.side === 'B' ? 'BUY' : 'SELL'
    }));
    perpCvdSlope = Number((computeTradeCVD(trades).normalizedSlope * 0.7 + perpCandleCvd * 0.3).toFixed(1));
  }

  const oiUsd = t.oiUsd || 0;
  const rolling = recordAndComputeRolling(`HL:${t.symbol}`, {
    time: Date.now(),
    price: t.price,
    oiUsd,
    fundingRate: t.fundingRate,
    whaleWallSide: bookMetrics.whaleWallSide,
    whaleWallMultiplier: bookMetrics.whaleWallMultiplier,
    obiPct: bookMetrics.obiPct
  });
  const oiChangePct = rolling.oiChangePct !== null ? rolling.oiChangePct : 0;

  return {
    symbol: t.symbol,
    exchange: 'HYPERLIQUID',
    price: t.price,
    change24hPct: t.change24hPct,
    quoteVolume24h: t.quoteVolume24h,
    candles,
    fundingRate: t.fundingRate,
    fundingVelocity: rolling.fundingVelocity,
    nextFundingTimeMs: 0,
    oiUsd,
    oiChangePct,
    oiDivergenceBearish: Boolean(rolling.oiDivergenceBearish),
    perpSpotBasisPct: t.premiumPct || 0,
    topTraderLongShortRatio: 1.0,
    retailLongRatioPct: 50,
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

export async function fetchHyperliquidUniverseWithMeta(limit = CONFIG.scanLimit) {
  const { bySymbol, rawList } = await fetchHyperliquidTickerMap({ force: true });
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
      flatBars: 0,
      source: 'hyperliquid'
    }));

  const minVol = Number(process.env.HL_MIN_24H_QUOTE_VOLUME || 500_000);
  const minChg = Number(process.env.HL_MIN_ABS_24H_CHANGE_PCT || 4);
  const candidates = rawList
    .filter((t) => t.quoteVolume24h >= minVol && Math.abs(t.change24hPct) >= minChg)
    .sort((a, b) => Math.abs(b.change24hPct) - Math.abs(a.change24hPct))
    .slice(0, limit);

  const enriched = await mapWithConcurrency(candidates, CONCURRENCY, async (c) => {
    try {
      return await enrichHyperliquidToken(c, btcChangePct);
    } catch {
      return null;
    }
  });

  return { snapshots: enriched.filter(Boolean), universeRows };
}

export async function fetchHyperliquidChartKlines({ symbol, interval = '15', limit = 180, startMs = null, endMs = null }) {
  const base = normalizeBaseSymbol(symbol);
  const coin = base.startsWith('1000') ? `k${base.slice(4)}` : base;
  const spec = HL_IV[String(interval)] || HL_IV['15'];
  const eMs = endMs ? Math.floor(endMs) : Date.now();
  const sMs = startMs ? Math.floor(startMs) : eMs - Math.min(300, Math.max(40, limit)) * spec.ms;

  const raw = await fetchJson(CONFIG.endpoints.hyperliquidInfoUrl, {
    provider: 'hyperliquid',
    method: 'POST',
    body: { type: 'candleSnapshot', req: { coin, interval: spec.iv, startTime: sMs, endTime: eMs } },
    timeoutMs: 8000,
    retries: 0,
    trackHealth: true
  });
  if (!Array.isArray(raw) || !raw.length) throw new Error(`No Hyperliquid klines for ${symbol}`);
  return raw.map((k) => ({
    time: Number(k.t),
    open: Number(k.o),
    high: Number(k.h),
    low: Number(k.l),
    close: Number(k.c),
    volume: Number(k.v || 0)
  }));
}

export async function fetchHyperliquidSingleToken(rawSymbol) {
  const base = normalizeBaseSymbol(rawSymbol);
  const { bySymbol } = await fetchHyperliquidTickerMap();
  const t = bySymbol.get(`${base}USDT`) || bySymbol.get(`1000${base.replace(/^1000/, '')}USDT`);
  if (!t) throw new Error(`Symbol ${base} not found on Hyperliquid`);
  const btc = bySymbol.get('BTCUSDT');
  return enrichHyperliquidToken(t, btc?.change24hPct || 0);
}
