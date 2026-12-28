/**
 * Read-only live kline fetcher for native interactive & replay charts (`/api/chart`).
 * Supports `auto`, `gate`, `mexc`, `okx`, `bitget`, `hyperliquid`, `binance-spot`, and `binance`
 * across 1m / 5m / 15m / 1h / 4h / 1d with automatic cross-exchange failover.
 */
import { CONFIG } from '../config.js';
import { fetchJson, isProviderCoolingDown, recordProviderOk, recordProviderError, toUsdtPair } from './http.js';
import { fetchGateChartKlines } from './gate.js';
import { fetchOkxChartKlines } from './okx.js';
import { fetchBitgetChartKlines } from './bitget.js';
import { fetchHyperliquidChartKlines } from './hyperliquid.js';
import { fetchBinanceSpotChartKlines } from './binanceSpotVision.js';

const CACHE = new Map();
const CACHE_TTL_MS = 10_000;

const BINANCE_IV = {
  '1': '1m', '1m': '1m',
  '5': '5m', '5m': '5m',
  '15': '15m', '15m': '15m',
  '60': '1h', '1h': '1h',
  '240': '4h', '4h': '4h',
  'D': '1d', '1d': '1d'
};

const MEXC_IV = {
  '1': { iv: 'Min1', sec: 60 }, '1m': { iv: 'Min1', sec: 60 },
  '5': { iv: 'Min5', sec: 300 }, '5m': { iv: 'Min5', sec: 300 },
  '15': { iv: 'Min15', sec: 900 }, '15m': { iv: 'Min15', sec: 900 },
  '60': { iv: 'Min60', sec: 3600 }, '1h': { iv: 'Min60', sec: 3600 },
  '240': { iv: 'Hour4', sec: 14400 }, '4h': { iv: 'Hour4', sec: 14400 },
  'D': { iv: 'Day1', sec: 86400 }, '1d': { iv: 'Day1', sec: 86400 }
};

const CHART_FALLBACK_ORDER = ['gate', 'mexc', 'okx', 'bitget', 'hyperliquid', 'binance-spot', 'binance'];

function normalizeSource(raw) {
  const s = String(raw || 'auto').toLowerCase();
  if (s.includes('gate')) return 'gate';
  if (s.includes('okx')) return 'okx';
  if (s.includes('bitget')) return 'bitget';
  if (s.includes('hyperliquid') || s === 'hl') return 'hyperliquid';
  if (s.includes('binance-spot') || s === 'bspot') return 'binance-spot';
  if (s.includes('binance')) return 'binance';
  if (s.includes('mexc')) return 'mexc';
  return 'auto';
}

async function fetchMexcChart({ symbol, interval, limit, startMs, endMs }) {
  const m = MEXC_IV[interval] || MEXC_IV['15'];
  const sym = toUsdtPair(symbol);
  const mexcSym = sym.replace(/USDT$/, '_USDT');
  const endSec = endMs ? Math.floor(endMs / 1000) : Math.floor(Date.now() / 1000);
  const startSec = startMs ? Math.floor(startMs / 1000) : endSec - (limit + 4) * m.sec;
  const raw = await fetchJson(
    `${CONFIG.endpoints.mexcContractBase}/kline/${mexcSym}?interval=${m.iv}&start=${startSec}&end=${endSec}`,
    { provider: 'mexc', timeoutMs: 8000, retries: 0, trackHealth: true }
  );
  const d = raw?.data;
  if (!d?.close?.length) throw new Error(`No MEXC klines for ${sym}`);
  const start = startMs ? 0 : Math.max(0, d.close.length - limit);
  const out = [];
  for (let i = start; i < d.close.length; i++) {
    out.push({
      time: Number(d.time[i]) * 1000,
      open: Number(d.open[i]),
      high: Number(d.high[i]),
      low: Number(d.low[i]),
      close: Number(d.close[i]),
      volume: Number(d.vol[i])
    });
  }
  return out;
}

async function fetchBinanceChart({ symbol, interval, limit, startMs, endMs }) {
  const sym = toUsdtPair(symbol);
  const iv = BINANCE_IV[interval] || '15m';
  const qs = new URLSearchParams({ symbol: sym, interval: iv, limit: String(limit) });
  if (startMs) qs.set('startTime', String(Math.floor(startMs)));
  if (endMs) qs.set('endTime', String(Math.floor(endMs)));
  const t0 = Date.now();
  try {
    const raw = await fetchJson(`${CONFIG.endpoints.binanceFuturesBase}/klines?${qs.toString()}`, {
      provider: 'binance',
      timeoutMs: 6000,
      retries: 0,
      trackHealth: true
    });
    if (!Array.isArray(raw) || !raw.length) throw new Error(`No Binance klines for ${sym}`);
    recordProviderOk('binance', { status: 200, latencyMs: Date.now() - t0 });
    return raw.map((k) => ({
      time: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5])
    }));
  } catch (err) {
    recordProviderError('binance', err, { status: err?.status || null, latencyMs: Date.now() - t0 });
    throw err;
  }
}

async function fetchByVenue(venue, opts) {
  if (venue === 'gate') return fetchGateChartKlines(opts);
  if (venue === 'mexc') return fetchMexcChart(opts);
  if (venue === 'okx') return fetchOkxChartKlines(opts);
  if (venue === 'bitget') return fetchBitgetChartKlines(opts);
  if (venue === 'hyperliquid') return fetchHyperliquidChartKlines(opts);
  if (venue === 'binance-spot') return fetchBinanceSpotChartKlines({ ...opts, interval: BINANCE_IV[opts.interval] || '15m' });
  if (venue === 'binance') return fetchBinanceChart(opts);
  throw new Error(`Unsupported chart venue: ${venue}`);
}

export async function fetchChartKlines({
  symbol,
  source = 'auto',
  interval = '15',
  limit = 180,
  startMs = null,
  endMs = null
}) {
  const sym = toUsdtPair(symbol);
  if (!sym) throw new Error('Symbol required');
  const src = normalizeSource(source);
  const lim = Math.min(1000, Math.max(40, Number(limit) || 180));
  const ivKey = String(interval || '15');
  const sMs = startMs ? Number(startMs) : null;
  const eMs = endMs ? Number(endMs) : null;

  const cacheKey = `${src}:${sym}:${ivKey}:${lim}:${sMs || 0}:${eMs || 0}`;
  const cached = CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.payload;

  const order = src === 'auto'
    ? CHART_FALLBACK_ORDER
    : [src, ...CHART_FALLBACK_ORDER.filter((v) => v !== src)];

  let candles = null;
  let usedSource = null;
  let lastErr = null;
  const tried = [];

  for (const venue of order) {
    if (isProviderCoolingDown(venue)) continue;
    tried.push(venue);
    try {
      const data = await fetchByVenue(venue, { symbol: sym, interval: ivKey, limit: lim, startMs: sMs, endMs: eMs });
      if (Array.isArray(data) && data.length > 0) {
        candles = data;
        usedSource = venue;
        break;
      }
    } catch (err) {
      lastErr = err;
    }
  }

  if (!candles?.length) {
    throw new Error(`No klines for ${sym} across [${tried.join(', ') || 'all cooling down'}]${lastErr ? `: ${lastErr.message}` : ''}`);
  }

  const payload = {
    symbol: sym,
    source: usedSource,
    requestedSource: src,
    fallbackUsed: src !== 'auto' && usedSource !== src,
    interval: BINANCE_IV[ivKey] || '15m',
    candles,
    fetchedAt: new Date().toISOString()
  };
  CACHE.set(cacheKey, { at: Date.now(), payload });
  return payload;
}
