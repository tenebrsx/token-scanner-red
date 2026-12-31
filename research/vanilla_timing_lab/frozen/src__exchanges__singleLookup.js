/**
 * Strictly READ-ONLY single-coin 7-layer lookup.
 * Does NOT touch scanner.js, Wallet A (paperLogger), Wallet B (shadowWalletB),
 * rollingHistory, or Telegram alerts. Zero side effects.
 */
import { CONFIG } from '../config.js';
import { evaluateToken } from '../engine/stateMachine.js';
import { computeMeanReversionScore } from '../engine/meanReversion.js';
import { evaluateMeanReversionV3 } from '../engine/meanReversionV3.js';
import { computeKrutonsMetrics } from '../engine/krutonsMetrics.js';
import { evaluateSqueezeSurge15m } from '../engine/strategies/squeezeSurge15m.js';
import { evaluateLongWatch } from '../engine/longWatch.js';
import { computeCandleCVDProxy, computeTradeCVD } from '../engine/microstructure.js';
import { lookupSingleTokenCrossExchange } from './aggregator.js';
import { isProviderCoolingDown } from './http.js';

function evaluateLookupSnapshot(snapshot) {
  const evaluated = evaluateToken(snapshot);
  evaluated.squeezeSurge15m = evaluateSqueezeSurge15m(snapshot);
  const lastBar = Array.isArray(snapshot.candles) ? snapshot.candles.at(-1) : null;
  const ret15Pct = lastBar && lastBar.open > 0 ? ((lastBar.close - lastBar.open) / lastBar.open) * 100 : 0;
  const rng15 = lastBar ? Math.max(1e-9, lastBar.high - lastBar.low) : 1;
  const closePosPct = lastBar ? ((lastBar.close - lastBar.low) / rng15) * 100 : 50;
  evaluated.meanReversion = computeMeanReversionScore(evaluated, {
    ret15Pct,
    closePosPct,
    candles: snapshot.candles
  });
  evaluated.meanReversionV3 = evaluateMeanReversionV3(snapshot, evaluated);
  evaluated.krutons = computeKrutonsMetrics(snapshot.candles, {
    fundingRate: snapshot.fundingRate || 0,
    quoteVolume24h: snapshot.quoteVolume24h || 0,
    spotCvdSlope: snapshot.spotCvdSlope || 0,
    perpCvdSlope: snapshot.perpCvdSlope || 0
  });
  evaluated.longWatch = evaluateLongWatch({
    snapshot,
    squeezeSurge15m: evaluated.squeezeSurge15m,
    twoMin: { hasWindow: false, ret2mPct: null, windowSec: 0, samples: 0 }
  });
  return evaluated;
}

async function fetchJson(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function normalizeSymbol(raw) {
  const clean = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) throw new Error('Enter a coin symbol (e.g. BTC, SOL, WIFUSDT)');
  return clean.endsWith('USDT') ? clean : `${clean}USDT`;
}

async function lookupBinance(rawSymbol) {
  const fBase = CONFIG.endpoints.binanceFuturesBase;
  const sBase = CONFIG.endpoints.binanceSpotBase;
  const fDataBase = `${new URL(fBase).origin}/futures/data`;

  let sym = normalizeSymbol(rawSymbol);
  let ticker;
  try {
    ticker = await fetchJson(`${fBase}/ticker/24hr?symbol=${sym}`);
  } catch {
    // Fallback for 1000-prefixed Binance contracts (e.g. PEPE -> 1000PEPEUSDT)
    if (!sym.startsWith('1000')) {
      sym = `1000${sym}`;
      ticker = await fetchJson(`${fBase}/ticker/24hr?symbol=${sym}`);
    } else {
      throw new Error(`Symbol ${sym} not found on Binance Futures`);
    }
  }

  const [
    premRes,
    btcRes,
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
    fetchJson(`${fBase}/premiumIndex?symbol=${sym}`),
    fetchJson(`${fBase}/ticker/24hr?symbol=BTCUSDT`),
    fetchJson(`${fBase}/klines?symbol=${sym}&interval=15m&limit=290`),
    fetchJson(`${sBase}/klines?symbol=${sym}&interval=15m&limit=36`),
    fetchJson(`${fBase}/depth?symbol=${sym}&limit=20`),
    fetchJson(`${fDataBase}/openInterestHist?symbol=${sym}&period=15m&limit=12`),
    fetchJson(`${fDataBase}/topLongShortPositionRatio?symbol=${sym}&period=15m&limit=4`),
    fetchJson(`${fDataBase}/globalLongShortAccountRatio?symbol=${sym}&period=15m&limit=4`),
    fetchJson(`${fBase}/fundingRate?symbol=${sym}&limit=4`),
    fetchJson(`${fBase}/aggTrades?symbol=${sym}&limit=100`),
    fetchJson(`${sBase}/aggTrades?symbol=${sym}&limit=100`)
  ]);

  const prem = premRes.status === 'fulfilled' ? premRes.value : {};
  const btcChangePct = btcRes.status === 'fulfilled' ? Number(btcRes.value?.priceChangePercent || 0) : 0;

  const price = Number(ticker.lastPrice || 0);
  const change24hPct = Number(ticker.priceChangePercent || 0);
  const quoteVolume24h = Number(ticker.quoteVolume || 0);
  const fundingRate = Number(prem.lastFundingRate || 0);
  const nextFundingTimeMs = Number(prem.nextFundingTime || 0);
  const markPrice = Number(prem.markPrice || price);
  const indexPrice = Number(prem.indexPrice || price);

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
    perpCvdSlope = Number((computeTradeCVD(pTrades).normalizedSlope * 0.7 + perpCandleCvd * 0.3).toFixed(1));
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
    spotCvdSlope = Number((computeTradeCVD(sTrades).normalizedSlope * 0.7 + spotCandleCvd * 0.3).toFixed(1));
  }

  let orderBook = { bids: [], asks: [] };
  if (depthRes.status === 'fulfilled' && depthRes.value) {
    orderBook = {
      bids: (depthRes.value.bids || []).map((b) => [Number(b[0]), Number(b[1])]),
      asks: (depthRes.value.asks || []).map((a) => [Number(a[0]), Number(a[1])])
    };
  }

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
    const last4High = candles.length >= 12 ? Math.max(...candles.slice(-4).map((c) => c.high)) : price;
    const prevHigh = candles.length >= 12 ? Math.max(...candles.slice(-12, -4).map((c) => c.high)) : price;
    oiDivergenceBearish = last4High > prevHigh && latestOi < peakOi * 0.96;
  }

  let topTraderLongShortRatio = 1.0;
  if (topRatioRes.status === 'fulfilled' && Array.isArray(topRatioRes.value) && topRatioRes.value.length) {
    topTraderLongShortRatio = Number(topRatioRes.value.at(-1).longShortRatio || 1.0);
  }
  let retailLongRatioPct = fundingRate > 0.0003 ? 67 : fundingRate < -0.001 ? 34 : 50;
  if (globalRatioRes.status === 'fulfilled' && Array.isArray(globalRatioRes.value) && globalRatioRes.value.length) {
    retailLongRatioPct = Number((Number(globalRatioRes.value.at(-1).longAccount || 0.5) * 100).toFixed(1));
  }

  let fundingVelocity = 0;
  if (fundingHistRes.status === 'fulfilled' && Array.isArray(fundingHistRes.value) && fundingHistRes.value.length >= 2) {
    const fArr = fundingHistRes.value;
    fundingVelocity = Number((Number(fArr.at(-1).fundingRate || fundingRate) - Number(fArr[0].fundingRate || fundingRate)).toFixed(6));
  }

  const perpSpotBasisPct = indexPrice > 0 ? ((markPrice - indexPrice) / indexPrice) * 100 : 0;

  return evaluateLookupSnapshot({
    symbol: sym,
    exchange: 'BINANCE',
    price,
    change24hPct,
    quoteVolume24h,
    candles,
    fundingRate,
    fundingVelocity,
    nextFundingTimeMs,
    oiUsd,
    oiChangePct,
    oiDivergenceBearish,
    perpSpotBasisPct,
    topTraderLongShortRatio,
    retailLongRatioPct,
    spotCvdSlope,
    perpCvdSlope,
    orderBook,
    spoofFlipDetected: false,
    liqFlushDetected: change24hPct <= -14 && oiChangePct <= -8,
    hasOnChainData: false,
    cexNetInflowScore: 0,
    mmWalletDepositAlert: false,
    btcRelativeStrengthPct: Number((change24hPct - btcChangePct).toFixed(2)),
    sectorLaggardAlert: false,
    pumpAgeLegs: change24hPct > 60 ? 3 : change24hPct > 25 ? 2 : 1
  });
}

async function lookupMexc(rawSymbol) {
  const mBase = CONFIG.endpoints.mexcContractBase;
  const sBase = CONFIG.endpoints.mexcSpotBase;
  const sym = normalizeSymbol(rawSymbol);
  const mexcSym = sym.replace(/USDT$/, '_USDT');

  const [tickerRes, klineRes, depthRes, fundRes, spotTradesRes] = await Promise.allSettled([
    fetchJson(`${mBase}/ticker?symbol=${mexcSym}`),
    fetchJson(`${mBase}/kline/${mexcSym}?interval=Min15`),
    fetchJson(`${mBase}/depth/${mexcSym}?limit=20`),
    fetchJson(`${mBase}/funding_rate/${mexcSym}`),
    fetchJson(`${sBase}/trades?symbol=${sym}&limit=80`)
  ]);

  const t = tickerRes.status === 'fulfilled' ? tickerRes.value?.data : null;
  if (!t || !Number(t.lastPrice)) {
    throw new Error(`Symbol ${sym} not found on MEXC Futures`);
  }

  const price = Number(t.lastPrice);
  const change24hPct = Number(t.riseFallRate || 0) * 100;
  const quoteVolume24h = Number(t.amount24 || 0);
  const fundingRate = Number(fundRes.status === 'fulfilled' ? fundRes.value?.data?.fundingRate : t.fundingRate || 0);
  const nextFundingTimeMs = Number(fundRes.status === 'fulfilled' ? fundRes.value?.data?.nextSettleTime : 0);

  const candles = [];
  const kd = klineRes.status === 'fulfilled' ? klineRes.value?.data : null;
  if (kd?.close) {
    const start = Math.max(0, kd.close.length - 60);
    for (let i = start; i < kd.close.length; i++) {
      candles.push({
        time: Number(kd.time[i]) * 1000,
        open: Number(kd.open[i]),
        high: Number(kd.high[i]),
        low: Number(kd.low[i]),
        close: Number(kd.close[i]),
        volume: Number(kd.vol[i])
      });
    }
  }

  const perpCvdSlope = computeCandleCVDProxy(candles, 12).normalizedSlope;
  let spotCvdSlope = Number((perpCvdSlope * 0.75).toFixed(1));
  if (spotTradesRes.status === 'fulfilled' && Array.isArray(spotTradesRes.value) && spotTradesRes.value.length) {
    const sTrades = spotTradesRes.value.map((tr) => ({
      price: Number(tr.price),
      qty: Number(tr.qty),
      isBuyerMaker: Boolean(tr.isBuyerMaker)
    }));
    spotCvdSlope = Number(computeTradeCVD(sTrades).normalizedSlope.toFixed(1));
  }

  let orderBook = { bids: [], asks: [] };
  const dd = depthRes.status === 'fulfilled' ? depthRes.value?.data : null;
  if (dd) {
    orderBook = {
      bids: (dd.bids || []).map((b) => [Number(b[0]), Number(b[1])]),
      asks: (dd.asks || []).map((a) => [Number(a[0]), Number(a[1])])
    };
  }

  const indexPrice = Number(t.indexPrice || price);
  const fairPrice = Number(t.fairPrice || price);
  const perpSpotBasisPct = indexPrice > 0 ? ((fairPrice - indexPrice) / indexPrice) * 100 : 0;

  return evaluateLookupSnapshot({
    symbol: sym,
    exchange: 'MEXC',
    price,
    change24hPct,
    quoteVolume24h,
    candles,
    fundingRate,
    fundingVelocity: 0,
    nextFundingTimeMs,
    oiUsd: Number(t.holdVol || 0) * price,
    oiChangePct: 0,
    oiDivergenceBearish: false,
    perpSpotBasisPct,
    topTraderLongShortRatio: 1.0,
    retailLongRatioPct: 50,
    spotCvdSlope,
    perpCvdSlope,
    orderBook,
    spoofFlipDetected: false,
    liqFlushDetected: false,
    hasOnChainData: false,
    cexNetInflowScore: 0,
    mmWalletDepositAlert: false,
    btcRelativeStrengthPct: 0,
    sectorLaggardAlert: false,
    pumpAgeLegs: change24hPct > 60 ? 3 : change24hPct > 25 ? 2 : 1
  });
}

export async function lookupSingleToken({ symbol, source = CONFIG.defaultSource } = {}) {
  const src = String(source || 'auto').toLowerCase();

  // If Binance Futures is requested directly and not blocked, try it first before multi-exchange fallback
  if (src === 'binance' && !isProviderCoolingDown('binance')) {
    try {
      const token = await lookupBinance(symbol);
      return { readOnly: true, source: 'binance', fallbackUsed: false, token };
    } catch {
      // fall through to multi-exchange lookup
    }
  }

  try {
    const res = await lookupSingleTokenCrossExchange(symbol, src === 'sim' ? 'auto' : src);
    const token = evaluateLookupSnapshot(res.snapshot);
    return {
      readOnly: true,
      source: res.source,
      requestedSource: src,
      fallbackUsed: src !== 'auto' && src !== 'sim' && res.source !== src,
      token
    };
  } catch (err) {
    // Final direct MEXC fallback in case ticker cache missed a brand-new contract
    if (src === 'mexc') {
      const token = await lookupMexc(symbol);
      return { readOnly: true, source: 'mexc', fallbackUsed: false, token };
    }
    throw err;
  }
}
