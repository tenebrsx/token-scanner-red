import { CONFIG } from '../config.js';
import { analyzeOrderBook, computeCandleCVDProxy, computeTradeCVD } from '../engine/microstructure.js';
import { recordAndComputeRolling } from '../engine/rollingHistory.js';

async function fetchJson(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches top moving USDT perpetual futures from Binance Futures + Spot public APIs,
 * including live whale vs. retail ratios, funding velocity, OI history, aggTrade CVD, and spoof-flip tracking.
 */
/**
 * Fetches top moving USDT perpetual futures PLUS full-universe 24h breadth rows
 * (zero extra API calls — reuses `/ticker/24hr` and `/premiumIndex`).
 */
export async function fetchBinanceUniverseWithMeta(limit = CONFIG.scanLimit) {
  const fBase = CONFIG.endpoints.binanceFuturesBase;
  const [tickers, premiums] = await Promise.all([
    fetchJson(`${fBase}/ticker/24hr`),
    fetchJson(`${fBase}/premiumIndex`)
  ]);

  const premiumMap = new Map(premiums.map((p) => [p.symbol, p]));
  const btc = tickers.find((t) => t.symbol === 'BTCUSDT');
  const btcChangePct = btc ? Number(btc.priceChangePercent || 0) : 0;

  const allUsdt = tickers
    .filter((t) => t.symbol.endsWith('USDT') && !t.symbol.includes('_'))
    .map((t) => {
      const prem = premiumMap.get(t.symbol) || {};
      return {
        symbol: t.symbol,
        price: Number(t.lastPrice || 0),
        change24hPct: Number(t.priceChangePercent || 0),
        ret24Pct: Number(t.priceChangePercent || 0),
        quoteVolume24h: Number(t.quoteVolume || 0),
        fundingRate: Number(prem.lastFundingRate || 0),
        nextFundingTimeMs: Number(prem.nextFundingTime || 0),
        markPrice: Number(prem.markPrice || t.lastPrice || 0),
        indexPrice: Number(prem.indexPrice || t.lastPrice || 0),
        flatBars: Number(t.highPrice) > 0 && Number(t.highPrice) === Number(t.lowPrice) ? 24 : 0
      };
    })
    .filter((t) => t.price > 0);

  const universeRows = allUsdt.filter((t) => t.symbol !== 'BTCUSDT');

  const candidates = allUsdt
    .filter(
      (t) =>
        t.quoteVolume24h >= CONFIG.min24hQuoteVolume &&
        Math.abs(t.change24hPct) >= CONFIG.minAbs24hChangePct
    )
    .sort((a, b) => Math.abs(b.change24hPct) - Math.abs(a.change24hPct))
    .slice(0, limit);

  const enriched = await Promise.all(
    candidates.map(async (c) => {
      try {
        return await enrichBinanceToken(c, btcChangePct);
      } catch {
        return null;
      }
    })
  );

  return {
    snapshots: enriched.filter(Boolean),
    universeRows
  };
}

export async function fetchBinanceUniverse(limit = CONFIG.scanLimit) {
  const { snapshots } = await fetchBinanceUniverseWithMeta(limit);
  return snapshots;
}

async function enrichBinanceToken(t, btcChangePct) {
  const fBase = CONFIG.endpoints.binanceFuturesBase;
  const sBase = CONFIG.endpoints.binanceSpotBase;
  const fDataBase = `${new URL(fBase).origin}/futures/data`;

  const [
    perpKlinesRes,
    spotKlinesRes,
    depthRes,
    oiRes,
    topRatioRes,
    globalRatioRes,
    fundingHistRes,
    perpTradesRes,
    spotTradesRes
  ] = await Promise.allSettled([
    fetchJson(`${fBase}/klines?symbol=${t.symbol}&interval=15m&limit=290`),
    fetchJson(`${sBase}/klines?symbol=${t.symbol}&interval=15m&limit=36`),
    fetchJson(`${fBase}/depth?symbol=${t.symbol}&limit=20`),
    fetchJson(`${fDataBase}/openInterestHist?symbol=${t.symbol}&period=15m&limit=12`),
    fetchJson(`${fDataBase}/topLongShortPositionRatio?symbol=${t.symbol}&period=15m&limit=4`),
    fetchJson(`${fDataBase}/globalLongShortAccountRatio?symbol=${t.symbol}&period=15m&limit=4`),
    fetchJson(`${fBase}/fundingRate?symbol=${t.symbol}&limit=4`),
    fetchJson(`${fBase}/aggTrades?symbol=${t.symbol}&limit=100`),
    fetchJson(`${sBase}/aggTrades?symbol=${t.symbol}&limit=100`)
  ]);

  const parseKlines = (raw) =>
    Array.isArray(raw)
      ? raw.map((k) => ({
          time: Number(k[0]),
          open: Number(k[1]),
          high: Number(k[2]),
          low: Number(k[3]),
          close: Number(k[4]),
          volume: Number(k[5])
        }))
      : [];

  const candles = perpKlinesRes.status === 'fulfilled' ? parseKlines(perpKlinesRes.value) : [];
  const spotCandles = spotKlinesRes.status === 'fulfilled' ? parseKlines(spotKlinesRes.value) : [];

  const perpCandleCvd = computeCandleCVDProxy(candles, 12).normalizedSlope;
  let perpCvdSlope = perpCandleCvd;
  if (perpTradesRes.status === 'fulfilled' && Array.isArray(perpTradesRes.value)) {
    const pTrades = perpTradesRes.value.map((tr) => ({
      price: Number(tr.p),
      qty: Number(tr.q),
      isBuyerMaker: Boolean(tr.m)
    }));
    const pTradeCvd = computeTradeCVD(pTrades);
    perpCvdSlope = Number((pTradeCvd.normalizedSlope * 0.7 + perpCandleCvd * 0.3).toFixed(1));
  }

  const spotCandleCvd = spotCandles.length
    ? computeCandleCVDProxy(spotCandles, 12).normalizedSlope
    : Number((perpCvdSlope * 0.72).toFixed(1));
  let spotCvdSlope = spotCandleCvd;
  if (spotTradesRes.status === 'fulfilled' && Array.isArray(spotTradesRes.value)) {
    const sTrades = spotTradesRes.value.map((tr) => ({
      price: Number(tr.p),
      qty: Number(tr.q),
      isBuyerMaker: Boolean(tr.m)
    }));
    const sTradeCvd = computeTradeCVD(sTrades);
    spotCvdSlope = Number((sTradeCvd.normalizedSlope * 0.7 + spotCandleCvd * 0.3).toFixed(1));
  }

  let orderBook = { bids: [], asks: [] };
  if (depthRes.status === 'fulfilled' && depthRes.value) {
    orderBook = {
      bids: (depthRes.value.bids || []).map((b) => [Number(b[0]), Number(b[1])]),
      asks: (depthRes.value.asks || []).map((a) => [Number(a[0]), Number(a[1])])
    };
  }
  const bookMetrics = analyzeOrderBook(orderBook.bids, orderBook.asks, t.price);

  let oiUsd = 0;
  let oiChangePct = 0;
  let oiDivergenceBearish = false;
  if (oiRes.status === 'fulfilled' && Array.isArray(oiRes.value) && oiRes.value.length >= 2) {
    const arr = oiRes.value;
    const latestOi = Number(arr.at(-1).sumOpenInterestValue || 0);
    const earlierOi = Number(arr[Math.max(0, arr.length - 5)].sumOpenInterestValue || latestOi);
    oiUsd = latestOi;
    oiChangePct = earlierOi > 0 ? ((latestOi - earlierOi) / earlierOi) * 100 : 0;

    const peakOi = Math.max(...arr.slice(0, -2).map((x) => Number(x.sumOpenInterestValue || 0)));
    const last4High = candles.length >= 12 ? Math.max(...candles.slice(-4).map((c) => c.high)) : t.price;
    const prevHigh = candles.length >= 12 ? Math.max(...candles.slice(-12, -4).map((c) => c.high)) : t.price;
    oiDivergenceBearish = last4High > prevHigh && latestOi < peakOi * 0.96;
  }

  let topTraderLongShortRatio = 1.0;
  if (topRatioRes.status === 'fulfilled' && Array.isArray(topRatioRes.value) && topRatioRes.value.length) {
    topTraderLongShortRatio = Number(topRatioRes.value.at(-1).longShortRatio || 1.0);
  }
  let retailLongRatioPct = t.fundingRate > 0.0003 ? 67 : t.fundingRate < -0.001 ? 34 : 50;
  if (globalRatioRes.status === 'fulfilled' && Array.isArray(globalRatioRes.value) && globalRatioRes.value.length) {
    retailLongRatioPct = Number((Number(globalRatioRes.value.at(-1).longAccount || 0.5) * 100).toFixed(1));
  }

  let fundingVelocity = 0;
  if (fundingHistRes.status === 'fulfilled' && Array.isArray(fundingHistRes.value) && fundingHistRes.value.length >= 2) {
    const fArr = fundingHistRes.value;
    const latestF = Number(fArr.at(-1).fundingRate || t.fundingRate);
    const prevF = Number(fArr[0].fundingRate || latestF);
    fundingVelocity = Number((latestF - prevF).toFixed(6));
  }

  const rolling = recordAndComputeRolling(`BINANCE:${t.symbol}`, {
    time: Date.now(),
    price: t.price,
    oiUsd,
    fundingRate: t.fundingRate,
    whaleWallSide: bookMetrics.whaleWallSide,
    whaleWallMultiplier: bookMetrics.whaleWallMultiplier,
    obiPct: bookMetrics.obiPct
  });

  const perpSpotBasisPct =
    t.indexPrice > 0 ? ((t.markPrice - t.indexPrice) / t.indexPrice) * 100 : 0;

  return {
    symbol: t.symbol,
    exchange: 'BINANCE',
    price: t.price,
    change24hPct: t.change24hPct,
    quoteVolume24h: t.quoteVolume24h,
    candles,
    fundingRate: t.fundingRate,
    fundingVelocity: fundingVelocity || rolling.fundingVelocity,
    nextFundingTimeMs: t.nextFundingTimeMs,
    oiUsd,
    oiChangePct,
    oiDivergenceBearish,
    perpSpotBasisPct,
    topTraderLongShortRatio,
    retailLongRatioPct,
    spotCvdSlope,
    perpCvdSlope,
    orderBook,
    spoofFlipDetected: rolling.spoofFlipDetected,
    liqFlushDetected: t.change24hPct <= -14 && oiChangePct <= -8,
    hasOnChainData: false,
    cexNetInflowScore: 0,
    mmWalletDepositAlert: false,
    btcRelativeStrengthPct: Number((t.change24hPct - btcChangePct).toFixed(2)),
    sectorLaggardAlert: false,
    pumpAgeLegs: t.change24hPct > 60 ? 3 : t.change24hPct > 25 ? 2 : 1
  };
}
