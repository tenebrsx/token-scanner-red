/**
 * Shared HTTP client with timeout, retry, bounded concurrency, and per-provider
 * circuit breakers so geo-blocked (HTTP 451 / 403) or rate-limited (429) venues
 * are skipped immediately instead of stalling live scans.
 */

export const PROVIDER_META = {
  gate: {
    id: 'gate',
    label: 'Gate.io',
    kind: 'perp',
    capabilities: ['tickers', 'klines', 'depth', 'trades', 'oi_hist', 'whale_ratio', 'retail_ratio', 'taker_flow', 'liquidations', 'funding']
  },
  mexc: {
    id: 'mexc',
    label: 'MEXC',
    kind: 'perp',
    capabilities: ['tickers', 'klines', 'depth', 'trades', 'oi', 'funding', 'spot_cvd']
  },
  bitget: {
    id: 'bitget',
    label: 'Bitget',
    kind: 'perp',
    capabilities: ['tickers', 'klines', 'depth', 'trades', 'oi', 'retail_ratio', 'funding']
  },
  okx: {
    id: 'okx',
    label: 'OKX',
    kind: 'perp',
    capabilities: ['tickers', 'klines', 'depth', 'trades', 'oi', 'taker_flow', 'retail_ratio', 'liquidations', 'funding']
  },
  hyperliquid: {
    id: 'hyperliquid',
    label: 'Hyperliquid DEX',
    kind: 'dex_perp',
    capabilities: ['tickers', 'klines', 'depth', 'trades', 'oi', 'funding', 'basis']
  },
  'binance-spot': {
    id: 'binance-spot',
    label: 'Binance Spot Vision',
    kind: 'spot',
    capabilities: ['tickers', 'spot_klines', 'spot_taker_cvd', 'spot_trades']
  },
  binance: {
    id: 'binance',
    label: 'Binance Futures',
    kind: 'perp',
    capabilities: ['tickers', 'klines', 'depth', 'trades', 'oi_hist', 'whale_ratio', 'retail_ratio', 'funding', 'spot_cvd']
  },
  bybit: {
    id: 'bybit',
    label: 'Bybit Linear',
    kind: 'perp',
    capabilities: ['tickers', 'klines', 'oi', 'funding']
  }
};

const BLOCK_COOLDOWN_MS = 30 * 60 * 1000;   // 30m for HTTP 451 / 403 geo-blocks
const RATE_LIMIT_COOLDOWN_MS = 60 * 1000;   // 60s for HTTP 429
const ERROR_COOLDOWN_MS = 2 * 60 * 1000;    // 2m after 3 consecutive failures
const ERROR_TRIP_COUNT = 3;

const healthMap = new Map();

function ensureHealth(providerId) {
  let h = healthMap.get(providerId);
  if (!h) {
    const meta = PROVIDER_META[providerId] || { id: providerId, label: providerId, kind: 'other', capabilities: [] };
    h = {
      id: providerId,
      label: meta.label,
      kind: meta.kind,
      capabilities: [...meta.capabilities],
      status: 'unprobed',      // unprobed | ok | degraded | blocked | cooldown
      lastStatus: null,
      latencyMs: null,
      contractCount: 0,
      consecutiveErrors: 0,
      totalOk: 0,
      totalErrors: 0,
      lastError: null,
      lastOkAt: null,
      lastAttemptAt: null,
      cooldownUntil: 0
    };
    healthMap.set(providerId, h);
  }
  return h;
}

export function resetProviderHealth() {
  healthMap.clear();
}

export function isProviderCoolingDown(providerId, nowMs = Date.now()) {
  const h = healthMap.get(providerId);
  if (!h) return false;
  return h.cooldownUntil > nowMs;
}

export function recordProviderOk(providerId, { status = 200, latencyMs = null, contractCount = null } = {}) {
  const h = ensureHealth(providerId);
  const now = Date.now();
  h.status = 'ok';
  h.lastStatus = status;
  if (latencyMs !== null) h.latencyMs = Math.round(latencyMs);
  if (typeof contractCount === 'number' && contractCount > 0) h.contractCount = contractCount;
  h.consecutiveErrors = 0;
  h.totalOk += 1;
  h.lastError = null;
  h.lastOkAt = new Date(now).toISOString();
  h.lastAttemptAt = h.lastOkAt;
  h.cooldownUntil = 0;
}

export function recordProviderError(providerId, err, { status = null, latencyMs = null, tripOnBlock = true } = {}) {
  const h = ensureHealth(providerId);
  const now = Date.now();
  const httpStatus = status ?? err?.status ?? null;
  h.lastStatus = httpStatus;
  if (latencyMs !== null) h.latencyMs = Math.round(latencyMs);
  h.consecutiveErrors += 1;
  h.totalErrors += 1;
  h.lastError = String(err?.message || err || 'Unknown error').slice(0, 180);
  h.lastAttemptAt = new Date(now).toISOString();

  if (tripOnBlock && (httpStatus === 451 || httpStatus === 403)) {
    h.status = 'blocked';
    h.cooldownUntil = now + BLOCK_COOLDOWN_MS;
  } else if (httpStatus === 429) {
    h.status = 'cooldown';
    h.cooldownUntil = now + RATE_LIMIT_COOLDOWN_MS;
  } else if (h.consecutiveErrors >= ERROR_TRIP_COUNT) {
    h.status = 'cooldown';
    h.cooldownUntil = now + ERROR_COOLDOWN_MS;
  } else {
    h.status = h.totalOk > 0 ? 'degraded' : 'cooldown';
  }
}

export function getProviderHealth(nowMs = Date.now()) {
  const order = ['gate', 'mexc', 'bitget', 'okx', 'hyperliquid', 'binance-spot', 'binance', 'bybit'];
  return order.map((id) => {
    const h = ensureHealth(id);
    const coolingDown = h.cooldownUntil > nowMs;
    const status = coolingDown
      ? (h.status === 'blocked' ? 'blocked' : 'cooldown')
      : (h.status === 'blocked' || h.status === 'cooldown' ? 'degraded' : h.status);
    return {
      id: h.id,
      label: h.label,
      kind: h.kind,
      status,
      lastStatus: h.lastStatus,
      latencyMs: h.latencyMs,
      contractCount: h.contractCount,
      consecutiveErrors: h.consecutiveErrors,
      totalOk: h.totalOk,
      totalErrors: h.totalErrors,
      lastError: h.lastError,
      lastOkAt: h.lastOkAt,
      cooldownRemainingSec: coolingDown ? Math.ceil((h.cooldownUntil - nowMs) / 1000) : 0,
      capabilities: h.capabilities
    };
  });
}

export async function fetchJson(url, {
  provider = null,
  method = 'GET',
  headers = undefined,
  body = undefined,
  timeoutMs = 7500,
  retries = 1,
  trackHealth = false
} = {}) {
  let lastErr;
  const serializedBody = body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined;
  const reqHeaders = serializedBody && !headers ? { 'Content-Type': 'application/json' } : headers;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const t0 = Date.now();
    try {
      const res = await fetch(url, {
        method,
        headers: reqHeaders,
        body: serializedBody,
        signal: controller.signal
      });
      const latencyMs = Date.now() - t0;
      if (res.status === 429 && attempt < retries) {
        clearTimeout(timer);
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        continue;
      }
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} for ${url}`);
        err.status = res.status;
        if (trackHealth && provider) {
          recordProviderError(provider, err, { status: res.status, latencyMs });
        }
        throw err;
      }
      const json = await res.json();
      if (trackHealth && provider) {
        recordProviderOk(provider, { status: res.status, latencyMs });
      }
      return json;
    } catch (err) {
      lastErr = err;
      const st = err?.status;
      if (st === 400 || st === 403 || st === 404 || st === 451 || attempt >= retries) {
        if (trackHealth && provider && !st) {
          recordProviderError(provider, err, { status: null });
        }
        throw err;
      }
      await new Promise((r) => setTimeout(r, 200));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

export async function mapWithConcurrency(items, concurrency, worker) {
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
 * Strips common exchange perp suffixes / multiplier prefixes to match the same
 * underlying asset across Gate (`BTC_USDT`), OKX (`BTC-USDT-SWAP`), Bitget (`BTCUSDT`),
 * MEXC (`BTC_USDT`), Hyperliquid (`BTC`), and Binance Spot Vision (`BTCUSDT`).
 */
export function normalizeBaseSymbol(raw) {
  let s = String(raw || '').toUpperCase().trim();
  s = s.replace(/-USDT-SWAP$/, '').replace(/-USD-SWAP$/, '');
  s = s.replace(/_USDT$/, '').replace(/_USDC$/, '');
  s = s.replace(/USDT$/, '');
  s = s.replace(/[^A-Z0-9]/g, '');
  return s;
}

export function toUsdtPair(raw) {
  const base = normalizeBaseSymbol(raw);
  return base ? `${base}USDT` : '';
}

export function medianNumber(values) {
  const arr = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!arr.length) return 0;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 === 1 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}
