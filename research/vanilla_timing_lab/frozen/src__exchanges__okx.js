/**
 * OKX USDT-SWAP public API adapter (`www.okx.com/api/v5`).
 * Fast (~440ms), 550+ USDT swaps, exposes live OI USD, funding rate + next settlement,
 * L2 order book, side-tagged trades, Rubik perp taker buy/sell flow, and L/S account ratio.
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

const CONCURRENCY = Number(process.env.OKX_CONCURRENCY || 6);
const INST_TTL_MS = 6 * 60 * 60 * 1000;
const TICKER_TTL_MS = 20_000;
const AUX_TTL_MS = 45_000;

let instCache = { fetchedAt: 0, byInstId: new Map() };
let tickerCache = { fetchedAt: 0, bySymbol: new Map(), rawList: [] };
const auxCache = new Map();

const OKX_BAR = {
  '1': '1m', '1m': '1m',
  '5': '5m', '5m': '5m',
  '15': '15m', '15m': '15m',
  '60': '1H', '1h': '1H',
  '240': '4H', '4h': '4H',
  'D': '1D', '1d': '1D'
};

export function resetOkxCaches() {
  instCache = { fetchedAt: 0, byInstId: new Map() };
  tickerCache = { fetchedAt: 0, bySymbol: new Map(), rawList: [] };
  auxCache.clear();
}

export function toOkxInstId(rawSymbol) {
  const base = normalizeBaseSymbol(rawSymbol);
  return base ? `${base}-USDT-SWAP` : '';
}

async function getInstrumentsMap() {
  const now = Date.now();
  if (instCache.byInstId.size > 0 && now - instCache.fetchedAt < INST_TTL_MS) {
    return instCache.byInstId;
  }
  try {
    const res = await fetchJson(`${CONFIG.endpoints.okxBase}/public/instruments?instType=SWAP`, {
      timeoutMs: 8000,
      retries: 1
    });
    const map = new Map();
    for (const c of res?.data || []) {
      if (!c?.instId?.endsWith('-USDT-SWAP')) continue;
      map.set(c.instId, {
        ctVal: Number(c.ctVal || 1) || 1,
        active: c.state === 'live'
      });
    }
    if (map.size > 0) instCache = { fetchedAt: now, byInstId: map };
  } catch {
    // keep stale cache
  }
  return instCache.byInstId;
}

export async function fetchOkxTickerMap({ force = false } = {}) {
  const now = Date.now();
  if (!force && tickerCache.bySymbol.size > 0 && now - tickerCache.fetchedAt < TICKER_TTL_MS) {
    return tickerCache;
  }
  if (isProviderCoolingDown('okx', now)) return tickerCache;

  const t0 = Date.now();
  try {
    const [res, instMap] = await Promise.all([
      fetchJson(`${CONFIG.endpoints.okxBase}/market/tickers?instType=SWAP`, {
        provider: 'okx',
        timeoutMs: 8000,
        retries: 1
      }),
      getInstrumentsMap()
    ]);
    const list = Array.isArray(res?.data) ? res.data : [];
    const map = new Map();
    for (const t of list) {
      if (!t?.instId?.endsWith('-USDT-SWAP')) continue;
      const meta = instMap.get(t.instId);
      if (meta && !meta.active) continue;
      const price = Number(t.last || 0);
      if (price <= 0) continue;
      const open24 = Number(t.open24h || price);
      const chg = open24 > 0 ? ((price - open24) / open24) * 100 : 0;
      const volCcy = Number(t.volCcy24h || 0);
      const symbol = t.instId.replace('-USDT-SWAP', 'USDT');
      map.set(symbol, {
        instId: t.instId,
        symbol,
        ctVal: meta?.ctVal || 1,
        price,
        change24hPct: Number(chg.toFixed(2)),
        ret24Pct: Number(chg.toFixed(2)),
        quoteVolume24h: volCcy * price,
        fundingRate: 0,
        highPrice: Number(t.high24h || 0),
        lowPrice: Number(t.low24h || 0),
        flatBars: Number(t.high24h) > 0 && Number(t.high24h) === Number(t.low24h) ? 24 : 0
      });
    }
    if (map.size > 0) {
      tickerCache = { fetchedAt: now, bySymbol: map, rawList: [...map.values()] };
      recordProviderOk('okx', { status: 200, latencyMs: Date.now() - t0, contractCount: map.size });
    }
    return tickerCache;
  } catch (err) {
    recordProviderError('okx', err, { latencyMs: Date.now() - t0 });
    throw err;
  }
}

export async function fetchOkxAuxStats(rawSymbol) {
  const sym = toUsdtPair(rawSymbol);
  if (!sym || isProviderCoolingDown('okx')) return null;

  const now = Date.now();
  const cached = auxCache.get(sym);
  if (cached && now - cached.at < AUX_TTL_MS) return cached.data;

  if (tickerCache.bySymbol.size > 0 && !tickerCache.bySymbol.has(sym)) {
    auxCache.set(sym, { at: now, data: null });
    return null;
  }

  const base = CONFIG.endpoints.okxBase;
  const instId = toOkxInstId(sym);
  const [oiRes, fundRes, takerRes, lsRes] = await Promise.allSettled([
    fetchJson(`${base}/public/open-interest?instType=SWAP&instId=${instId}`, { timeoutMs: 5000, retries: 0 }),
    fetchJson(`${base}/public/funding-rate?instId=${instId}`, { timeoutMs: 5000, retries: 0 }),
    fetchJson(`${base}/rubik/stat/taker-volume-contract?instId=${instId}&period=1H&limit=6`, { timeoutMs: 5000, retries: 0 }),
    fetchJson(`${base}/rubik/stat/contracts/long-short-account-ratio-contract?instId=${instId}&period=1H&limit=4`, { timeoutMs: 5000, retries: 0 })
  ]);

  const oiUsd = oiRes.status === 'fulfilled' ? Number(oiRes.value?.data?.[0]?.oiUsd || 0) : 0;
  const fRow = fundRes.status === 'fulfilled' ? fundRes.value?.data?.[0] : null;
  const fundingRate = fRow ? Number(fRow.fundingRate || 0) : null;
  const nextFundingTimeMs = fRow ? Number(fRow.nextFundingTime || 0) : 0;

  // OKX v5 taker-volume-contract rows: [ts, sellVol, buyVol] (newest-first)
  let takerFlowSlope = null;
  if (takerRes.status === 'fulfilled' && Array.isArray(takerRes.value?.data) && takerRes.value.data.length) {
    let buy = 0, sell = 0;
    for (const row of takerRes.value.data.slice(0, 4)) {
      sell += Number(row[1] || 0);
      buy += Number(row[2] || 0);
    }
    if (buy + sell > 0) {
      takerFlowSlope = Number((((buy - sell) / (buy + sell)) * 100).toFixed(1));
    }
  }

  let retailLongRatioPct = null;
  if (lsRes.status === 'fulfilled' && Array.isArray(lsRes.value?.data) && lsRes.value.data.length) {
    const ratio = Number(lsRes.value.data[0][1] || 0);
    if (ratio > 0) retailLongRatioPct = Number(((ratio / (1 + ratio)) * 100).toFixed(1));
  }

  const data = (oiUsd > 0 || fundingRate !== null || takerFlowSlope !== null || retailLongRatioPct !== null)
    ? { source: 'okx', oiUsd, fundingRate, nextFundingTimeMs, takerFlowSlope, retailLongRatioPct }
    : null;
  auxCache.set(sym, { at: now, data });
  return data;
}

export async function enrichOkxToken(t, btcChangePct = 0) {
  const base = CONFIG.endpoints.okxBase;
  const instId = t.instId || toOkxInstId(t.symbol);
  const ctVal = t.ctVal || 1;

  const [klineRes, booksRes, tradesRes, aux] = await Promise.all([
    fetchJson(`${base}/market/candles?instId=${instId}&bar=15m&limit=290`, { timeoutMs: 7000, retries: 0 }).catch(() => null),
    fetchJson(`${base}/market/books?instId=${instId}&sz=20`, { timeoutMs: 5500, retries: 0 }).catch(() => null),
    fetchJson(`${base}/market/trades?instId=${instId}&limit=100`, { timeoutMs: 5500, retries: 0 }).catch(() => null),
    fetchOkxAuxStats(t.symbol).catch(() => null)
  ]);

  const candles = Array.isArray(klineRes?.data)
    ? [...klineRes.data].reverse().map((k) => ({
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[6] || Number(k[5] || 0) * ctVal)
      }))
    : [];

  let orderBook = { bids: [], asks: [] };
  const bd = booksRes?.data?.[0];
  if (bd) {
    orderBook = {
      bids: (bd.bids || []).map((b) => [Number(b[0]), Number(b[1]) * ctVal]),
      asks: (bd.asks || []).map((a) => [Number(a[0]), Number(a[1]) * ctVal])
    };
  }
  const bookMetrics = analyzeOrderBook(orderBook.bids, orderBook.asks, t.price);

  const perpCandleCvd = computeCandleCVDProxy(candles, 12).normalizedSlope;
  let perpCvdSlope = perpCandleCvd;
  if (Array.isArray(tradesRes?.data) && tradesRes.data.length) {
    const trades = tradesRes.data.map((tr) => ({
      price: Number(tr.px),
      qty: Number(tr.sz) * ctVal,
      side: tr.side === 'buy' ? 'BUY' : 'SELL'
    }));
    perpCvdSlope = Number((computeTradeCVD(trades).normalizedSlope * 0.7 + perpCandleCvd * 0.3).toFixed(1));
  }
  if (aux?.takerFlowSlope != null) {
    perpCvdSlope = Number((perpCvdSlope * 0.65 + aux.takerFlowSlope * 0.35).toFixed(1));
  }

  const oiUsd = aux?.oiUsd || 0;
  const fundingRate = aux?.fundingRate ?? t.fundingRate ?? 0;
  const rolling = recordAndComputeRolling(`OKX:${t.symbol}`, {
    time: Date.now(),
    price: t.price,
    oiUsd,
    fundingRate,
    whaleWallSide: bookMetrics.whaleWallSide,
    whaleWallMultiplier: bookMetrics.whaleWallMultiplier,
    obiPct: bookMetrics.obiPct
  });

  const oiChangePct = rolling.oiChangePct !== null ? rolling.oiChangePct : 0;

  return {
    symbol: t.symbol,
    exchange: 'OKX',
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
    perpSpotBasisPct: 0,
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
    hasTakerFlowRatio: aux?.takerFlowSlope != null,
    cexNetInflowScore: 0,
    mmWalletDepositAlert: false,
    btcRelativeStrengthPct: Number((t.change24hPct - btcChangePct).toFixed(2)),
    sectorLaggardAlert: false,
    pumpAgeLegs: t.change24hPct > 60 ? 3 : t.change24hPct > 25 ? 2 : 1
  };
}

export async function fetchOkxUniverseWithMeta(limit = CONFIG.scanLimit) {
  const { bySymbol, rawList } = await fetchOkxTickerMap({ force: true });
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
      source: 'okx'
    }));

  const minVol = Number(process.env.OKX_MIN_24H_QUOTE_VOLUME || 2_000_000);
  const minChg = Number(process.env.OKX_MIN_ABS_24H_CHANGE_PCT || 5);
  const candidates = rawList
    .filter((t) => t.quoteVolume24h >= minVol && Math.abs(t.change24hPct) >= minChg)
    .sort((a, b) => Math.abs(b.change24hPct) - Math.abs(a.change24hPct))
    .slice(0, limit);

  const enriched = await mapWithConcurrency(candidates, CONCURRENCY, async (c) => {
    try {
      return await enrichOkxToken(c, btcChangePct);
    } catch {
      return null;
    }
  });

  return { snapshots: enriched.filter(Boolean), universeRows };
}

export async function fetchOkxChartKlines({ symbol, interval = '15', limit = 180, startMs = null, endMs = null }) {
  const instId = toOkxInstId(symbol);
  const bar = OKX_BAR[String(interval)] || '15m';
  const qs = new URLSearchParams({ instId, bar, limit: String(Math.min(300, Math.max(40, limit))) });
  if (endMs) qs.set('after', String(Math.floor(endMs)));
  if (startMs) qs.set('before', String(Math.max(0, Math.floor(startMs) - 1)));
  const raw = await fetchJson(`${CONFIG.endpoints.okxBase}/market/candles?${qs.toString()}`, {
    provider: 'okx',
    timeoutMs: 8000,
    retries: 0,
    trackHealth: true
  });
  const rows = raw?.data;
  if (!Array.isArray(rows) || !rows.length) throw new Error(`No OKX klines for ${symbol}`);
  return [...rows].reverse().map((k) => ({
    time: Number(k[0]),
    open: Number(k[1]),
    high: Number(k[2]),
    low: Number(k[3]),
    close: Number(k[4]),
    volume: Number(k[6] || k[5] || 0)
  }));
}

export async function fetchOkxSingleToken(rawSymbol) {
  const sym = toUsdtPair(rawSymbol);
  const { bySymbol } = await fetchOkxTickerMap();
  const t = bySymbol.get(sym);
  if (!t) throw new Error(`Symbol ${sym} not found on OKX USDT-SWAP`);
  const btc = bySymbol.get('BTCUSDT');
  return enrichOkxToken(t, btc?.change24hPct || 0);
}
