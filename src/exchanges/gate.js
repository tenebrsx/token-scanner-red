/**
 * Gate.io USDT Perpetual Futures public API adapter (`api.gateio.ws/api/v4/futures/usdt`).
 * Key advantage: 1,000+ USDT perp contracts AND `contract_stats` returning live
 * whale position L/S (`top_lsr_size`), retail L/S (`lsr_account`), live liquidation USD
 * (`long_liq_usd`/`short_liq_usd`), OI history USD, and taker buy/sell flow (`long_taker_size`/`short_taker_size`).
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
  toUsdtPair,
  normalizeBaseSymbol
} from './http.js';

const CONCURRENCY = Number(process.env.GATE_CONCURRENCY || 5);
const TICKER_TTL_MS = 20_000;
const AUX_TTL_MS = 45_000;

let tickerCache = { fetchedAt: 0, bySymbol: new Map(), rawList: [] };
const auxCache = new Map();

const GATE_IV = {
  '1': '1m', '1m': '1m',
  '5': '5m', '5m': '5m',
  '15': '15m', '15m': '15m',
  '60': '1h', '1h': '1h',
  '240': '4h', '4h': '4h',
  'D': '1d', '1d': '1d'
};

export function resetGateCaches() {
  tickerCache = { fetchedAt: 0, bySymbol: new Map(), rawList: [] };
  auxCache.clear();
}

export function toGateContract(rawSymbol) {
  const base = normalizeBaseSymbol(rawSymbol);
  return base ? `${base}_USDT` : '';
}

export async function fetchGateTickerMap({ force = false } = {}) {
  const now = Date.now();
  if (!force && tickerCache.bySymbol.size > 0 && now - tickerCache.fetchedAt < TICKER_TTL_MS) {
    return tickerCache;
  }
  if (isProviderCoolingDown('gate', now)) return tickerCache;

  const base = CONFIG.endpoints.gateFuturesBase;
  const t0 = Date.now();
  try {
    const list = await fetchJson(`${base}/tickers`, {
      provider: 'gate',
      timeoutMs: 8500,
      retries: 1
    });
    const rows = Array.isArray(list) ? list : [];
    const map = new Map();
    for (const t of rows) {
      if (!t?.contract?.endsWith('_USDT')) continue;
      const price = Number(t.last || 0);
      if (price <= 0) continue;
      const qm = Number(t.quanto_multiplier || 1) || 1;
      const oiContracts = Number(t.total_size || 0);
      const entry = {
        contract: t.contract,
        symbol: t.contract.replace('_', ''),
        price,
        change24hPct: Number(t.change_percentage || 0),
        ret24Pct: Number(t.change_percentage || 0),
        quoteVolume24h: Number(t.volume_24h_quote || t.volume_24h_settle || 0),
        fundingRate: Number(t.funding_rate || 0),
        markPrice: Number(t.mark_price || price),
        indexPrice: Number(t.index_price || price),
        oiContracts,
        quantoMultiplier: qm,
        oiUsd: oiContracts * qm * Number(t.mark_price || price),
        highPrice: Number(t.high_24h || 0),
        lowPrice: Number(t.low_24h || 0),
        flatBars: Number(t.high_24h) > 0 && Number(t.high_24h) === Number(t.low_24h) ? 24 : 0
      };
      map.set(entry.symbol, entry);
    }
    if (map.size > 0) {
      tickerCache = { fetchedAt: now, bySymbol: map, rawList: [...map.values()] };
      recordProviderOk('gate', { status: 200, latencyMs: Date.now() - t0, contractCount: map.size });
    }
    return tickerCache;
  } catch (err) {
    recordProviderError('gate', err, { latencyMs: Date.now() - t0 });
    throw err;
  }
}

function parseGateStats(statsArr) {
  if (!Array.isArray(statsArr) || !statsArr.length) return null;
  const latest = statsArr.at(-1);
  const oiUsd = Number(latest.open_interest_usd || 0);
  const earlier = statsArr[Math.max(0, statsArr.length - 5)];
  const earlierOiUsd = Number(earlier?.open_interest_usd || oiUsd);
  const oiChangePct = earlierOiUsd > 0 ? ((oiUsd - earlierOiUsd) / earlierOiUsd) * 100 : 0;

  // Whale & retail positioning ratios
  const topTraderLongShortRatio = Number(latest.top_lsr_size || 0) > 0 ? Number(latest.top_lsr_size) : null;
  const lsrAccount = Number(latest.lsr_account || 0);
  const retailLongRatioPct = lsrAccount > 0 ? Number(((lsrAccount / (1 + lsrAccount)) * 100).toFixed(1)) : null;

  // Live liquidation flow across last 4 x 15m bars (~1h) and latest 15m bar
  const tail4 = statsArr.slice(-4);
  const longLiqUsd1h = tail4.reduce((s, r) => s + Number(r.long_liq_usd || 0), 0);
  const shortLiqUsd1h = tail4.reduce((s, r) => s + Number(r.short_liq_usd || 0), 0);
  const longLiqUsd15m = Number(latest.long_liq_usd || 0);
  const shortLiqUsd15m = Number(latest.short_liq_usd || 0);

  // Perp taker flow slope from cumulative last 4 bars (handles sparse single-bar zeros)
  const longTaker = tail4.reduce((s, r) => s + Number(r.long_taker_size || 0), 0);
  const shortTaker = tail4.reduce((s, r) => s + Number(r.short_taker_size || 0), 0);
  const takerTotal = longTaker + shortTaker;
  const takerFlowSlope = takerTotal > 0
    ? Number((((longTaker - shortTaker) / takerTotal) * 100).toFixed(1))
    : null;

  const fundingStart = Number(statsArr[0]?.last_funding_rate || latest.last_funding_rate || 0);
  const fundingLatest = Number(latest.last_funding_rate || 0);
  const fundingVelocity = Number((fundingLatest - fundingStart).toFixed(6));

  return {
    source: 'gate',
    oiUsd,
    oiChangePct,
    topTraderLongShortRatio,
    retailLongRatioPct,
    longLiqUsd15m,
    shortLiqUsd15m,
    longLiqUsd1h,
    shortLiqUsd1h,
    liveLiqUsd15m: longLiqUsd15m + shortLiqUsd15m,
    takerFlowSlope,
    fundingVelocity,
    series: statsArr
  };
}

export async function fetchGateAuxStats(rawSymbol) {
  const sym = toUsdtPair(rawSymbol);
  if (!sym || isProviderCoolingDown('gate')) return null;

  const now = Date.now();
  const cached = auxCache.get(sym);
  if (cached && now - cached.at < AUX_TTL_MS) return cached.data;

  if (tickerCache.bySymbol.size > 0 && !tickerCache.bySymbol.has(sym)) {
    auxCache.set(sym, { at: now, data: null });
    return null;
  }

  const base = CONFIG.endpoints.gateFuturesBase;
  const contract = toGateContract(sym);
  try {
    const raw = await fetchJson(`${base}/contract_stats?contract=${contract}&interval=15m&limit=12`, {
      timeoutMs: 5500,
      retries: 0
    });
    const parsed = parseGateStats(raw);
    auxCache.set(sym, { at: now, data: parsed });
    return parsed;
  } catch {
    auxCache.set(sym, { at: now, data: null });
    return null;
  }
}

export async function enrichGateToken(t, btcChangePct = 0) {
  const base = CONFIG.endpoints.gateFuturesBase;
  const contract = t.contract || toGateContract(t.symbol);
  const qm = t.quantoMultiplier || 1;

  const [klineRes, statsRes, depthRes, tradesRes] = await Promise.allSettled([
    fetchJson(`${base}/candlesticks?contract=${contract}&interval=15m&limit=290`, { timeoutMs: 7000, retries: 0 }),
    fetchJson(`${base}/contract_stats?contract=${contract}&interval=15m&limit=16`, { timeoutMs: 6500, retries: 0 }),
    fetchJson(`${base}/order_book?contract=${contract}&limit=20`, { timeoutMs: 5500, retries: 0 }),
    fetchJson(`${base}/trades?contract=${contract}&limit=100`, { timeoutMs: 5500, retries: 0 })
  ]);

  const candles = klineRes.status === 'fulfilled' && Array.isArray(klineRes.value)
    ? klineRes.value.map((k) => ({
        time: Number(k.t) * 1000,
        open: Number(k.o),
        high: Number(k.h),
        low: Number(k.l),
        close: Number(k.c),
        volume: Number(k.v || 0) * qm
      }))
    : [];

  let orderBook = { bids: [], asks: [] };
  if (depthRes.status === 'fulfilled' && depthRes.value) {
    orderBook = {
      bids: (depthRes.value.bids || []).map((b) => [Number(b.p), Number(b.s) * qm]),
      asks: (depthRes.value.asks || []).map((a) => [Number(a.p), Number(a.s) * qm])
    };
  }
  const bookMetrics = analyzeOrderBook(orderBook.bids, orderBook.asks, t.price);

  const perpCandleCvd = computeCandleCVDProxy(candles, 12).normalizedSlope;
  let perpCvdSlope = perpCandleCvd;
  if (tradesRes.status === 'fulfilled' && Array.isArray(tradesRes.value) && tradesRes.value.length) {
    const trades = tradesRes.value.map((tr) => {
      const sz = Number(tr.size || 0);
      return {
        price: Number(tr.price),
        qty: Math.abs(sz) * qm,
        side: sz >= 0 ? 'BUY' : 'SELL'
      };
    });
    const tradeCvd = computeTradeCVD(trades);
    perpCvdSlope = Number((tradeCvd.normalizedSlope * 0.7 + perpCandleCvd * 0.3).toFixed(1));
  }

  const stats = statsRes.status === 'fulfilled' ? parseGateStats(statsRes.value) : null;
  if (stats && stats.takerFlowSlope !== null) {
    perpCvdSlope = Number((perpCvdSlope * 0.65 + stats.takerFlowSlope * 0.35).toFixed(1));
  }

  const oiUsd = stats?.oiUsd > 0 ? stats.oiUsd : t.oiUsd;
  let oiChangePct = stats ? stats.oiChangePct : 0;
  let oiDivergenceBearish = false;
  if (stats?.series?.length >= 4) {
    const peakOi = Math.max(...stats.series.slice(0, -2).map((x) => Number(x.open_interest_usd || 0)));
    const last4High = candles.length >= 12 ? Math.max(...candles.slice(-4).map((c) => c.high)) : t.price;
    const prevHigh = candles.length >= 12 ? Math.max(...candles.slice(-12, -4).map((c) => c.high)) : t.price;
    oiDivergenceBearish = peakOi > 0 && last4High > prevHigh && oiUsd < peakOi * 0.96;
  }

  const rolling = recordAndComputeRolling(`GATE:${t.symbol}`, {
    time: Date.now(),
    price: t.price,
    oiUsd,
    fundingRate: t.fundingRate,
    whaleWallSide: bookMetrics.whaleWallSide,
    whaleWallMultiplier: bookMetrics.whaleWallMultiplier,
    obiPct: bookMetrics.obiPct
  });
  if (!stats && rolling.oiChangePct !== null) oiChangePct = rolling.oiChangePct;
  if (!stats && rolling.oiDivergenceBearish !== null) oiDivergenceBearish = rolling.oiDivergenceBearish;

  const perpSpotBasisPct = t.indexPrice > 0 ? ((t.markPrice - t.indexPrice) / t.indexPrice) * 100 : 0;
  const topTraderLongShortRatio = stats?.topTraderLongShortRatio ?? 1.0;
  const retailLongRatioPct = stats?.retailLongRatioPct ?? (t.fundingRate > 0.0003 ? 67 : t.fundingRate < -0.001 ? 34 : 50);
  const liqFlushDetected = Boolean(
    (stats && stats.longLiqUsd1h > Math.max(25_000, oiUsd * 0.008) && t.change24hPct <= -5) ||
    (t.change24hPct <= -14 && oiChangePct <= -8)
  );

  return {
    symbol: t.symbol,
    exchange: 'GATE',
    price: t.price,
    change24hPct: t.change24hPct,
    quoteVolume24h: t.quoteVolume24h,
    candles,
    fundingRate: t.fundingRate,
    fundingVelocity: stats?.fundingVelocity || rolling.fundingVelocity,
    nextFundingTimeMs: 0,
    oiUsd,
    oiChangePct,
    oiDivergenceBearish,
    perpSpotBasisPct,
    topTraderLongShortRatio,
    retailLongRatioPct,
    spotCvdSlope: Number((perpCvdSlope * 0.72).toFixed(1)),
    perpCvdSlope,
    orderBook,
    spoofFlipDetected: rolling.spoofFlipDetected,
    liqFlushDetected,
    hasOnChainData: false,
    hasSpotData: false,
    hasOrderBook: orderBook.bids.length > 0 && orderBook.asks.length > 0,
    hasOiData: oiUsd > 0,
    hasWhaleRatio: stats?.topTraderLongShortRatio != null,
    hasRealLiqData: Boolean(stats),
    hasTakerFlowRatio: stats?.takerFlowSlope != null,
    liveLiqUsd15m: stats?.liveLiqUsd15m || 0,
    cexNetInflowScore: 0,
    mmWalletDepositAlert: false,
    btcRelativeStrengthPct: Number((t.change24hPct - btcChangePct).toFixed(2)),
    sectorLaggardAlert: false,
    pumpAgeLegs: t.change24hPct > 60 ? 3 : t.change24hPct > 25 ? 2 : 1
  };
}

export async function fetchGateUniverseWithMeta(limit = CONFIG.scanLimit) {
  const { bySymbol, rawList } = await fetchGateTickerMap({ force: true });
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
      source: 'gate'
    }));

  const minVol = Number(process.env.GATE_MIN_24H_QUOTE_VOLUME || 1_000_000);
  const minChg = Number(process.env.GATE_MIN_ABS_24H_CHANGE_PCT || 5);
  const candidates = rawList
    .filter((t) => t.quoteVolume24h >= minVol && Math.abs(t.change24hPct) >= minChg)
    .sort((a, b) => Math.abs(b.change24hPct) - Math.abs(a.change24hPct))
    .slice(0, limit);

  const enriched = await mapWithConcurrency(candidates, CONCURRENCY, async (c) => {
    try {
      return await enrichGateToken(c, btcChangePct);
    } catch {
      return null;
    }
  });

  return { snapshots: enriched.filter(Boolean), universeRows };
}

export async function fetchGateChartKlines({ symbol, interval = '15', limit = 180, startMs = null, endMs = null }) {
  const contract = toGateContract(symbol);
  const iv = GATE_IV[String(interval)] || '15m';
  const qs = new URLSearchParams({ contract, interval: iv });
  if (startMs && endMs) {
    qs.set('from', String(Math.floor(startMs / 1000)));
    qs.set('to', String(Math.floor(endMs / 1000)));
  } else {
    qs.set('limit', String(Math.min(1000, Math.max(40, limit))));
  }
  const raw = await fetchJson(`${CONFIG.endpoints.gateFuturesBase}/candlesticks?${qs.toString()}`, {
    provider: 'gate',
    timeoutMs: 8000,
    retries: 0,
    trackHealth: true
  });
  if (!Array.isArray(raw) || !raw.length) throw new Error(`No Gate klines for ${symbol}`);
  return raw.map((k) => ({
    time: Number(k.t) * 1000,
    open: Number(k.o),
    high: Number(k.h),
    low: Number(k.l),
    close: Number(k.c),
    volume: Number(k.v || 0)
  }));
}

export async function fetchGateSingleToken(rawSymbol) {
  const sym = toUsdtPair(rawSymbol);
  const { bySymbol } = await fetchGateTickerMap();
  let t = bySymbol.get(sym);
  if (!t) {
    const contract = toGateContract(sym);
    const raw = await fetchJson(`${CONFIG.endpoints.gateFuturesBase}/contracts/${contract}`, { timeoutMs: 6000, retries: 0 });
    if (!raw?.last_price) throw new Error(`Symbol ${sym} not found on Gate.io Futures`);
    const qm = Number(raw.quanto_multiplier || 1) || 1;
    t = {
      contract,
      symbol: sym,
      price: Number(raw.last_price),
      change24hPct: 0,
      quoteVolume24h: 0,
      fundingRate: Number(raw.funding_rate || 0),
      markPrice: Number(raw.mark_price || raw.last_price),
      indexPrice: Number(raw.index_price || raw.last_price),
      quantoMultiplier: qm,
      oiUsd: Number(raw.position_size || 0) * qm * Number(raw.mark_price || raw.last_price)
    };
  }
  const btc = bySymbol.get('BTCUSDT');
  return enrichGateToken(t, btc?.change24hPct || 0);
}
