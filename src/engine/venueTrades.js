/**
 * Multi-Venue Public Recent-Trades Normalizer & Fetcher (Strictly Read-Only)
 *
 * Normalizes public executed trade prints across **Gate, OKX, Bitget, and MEXC**
 * with exact contract-size scaling (`quantoMultiplier` / `ctVal` / `contractSize`)
 * and strict timestamp normalization (handles Gate's float-seconds `create_time_ms`!).
 */
import { CONFIG } from '../config.js';

async function fetchJsonSafe(url, timeoutMs = 4500) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

/**
 * Pure trade normalizer -> `[{ id, tsMs, price, baseQty, quoteUsd, side: 'BUY'|'SELL' }]` sorted asc.
 */
export function normalizeVenueTrades(venue, raw, { contractMult = 1 } = {}) {
  const mult = Number(contractMult) > 0 ? Number(contractMult) : 1;
  const out = [];

  if (venue === 'gate' && Array.isArray(raw)) {
    for (const r of raw) {
      const price = Number(r?.price);
      const rawSz = Number(r?.size);
      if (!(price > 0) || !Number.isFinite(rawSz) || rawSz === 0) continue;
      const tRaw = Number(r?.create_time_ms ?? r?.create_time);
      if (!Number.isFinite(tRaw) || tRaw <= 0) continue;
      const tsMs = tRaw > 1e12 ? Math.round(tRaw) : Math.round(tRaw * 1000);
      const baseQty = Math.abs(rawSz) * mult;
      out.push({
        id: String(r.id ?? `${tsMs}-${price}-${rawSz}`),
        tsMs,
        price,
        baseQty,
        quoteUsd: price * baseQty,
        side: rawSz > 0 ? 'BUY' : 'SELL'
      });
    }
  } else if (venue === 'okx' && Array.isArray(raw?.data)) {
    for (const r of raw.data) {
      const price = Number(r?.px);
      const sz = Number(r?.sz);
      const tsMs = Number(r?.ts);
      if (!(price > 0) || !(sz > 0) || !(tsMs > 0)) continue;
      const baseQty = sz * mult;
      out.push({
        id: String(r.tradeId ?? `${tsMs}-${price}-${sz}`),
        tsMs,
        price,
        baseQty,
        quoteUsd: price * baseQty,
        side: String(r.side).toLowerCase() === 'sell' ? 'SELL' : 'BUY'
      });
    }
  } else if (venue === 'bitget' && Array.isArray(raw?.data)) {
    for (const r of raw.data) {
      const price = Number(r?.price);
      const sz = Number(r?.size);
      const tsMs = Number(r?.ts);
      if (!(price > 0) || !(sz > 0) || !(tsMs > 0)) continue;
      out.push({
        id: String(r.tradeId ?? `${tsMs}-${price}-${sz}`),
        tsMs,
        price,
        baseQty: sz,
        quoteUsd: price * sz,
        side: String(r.side).toLowerCase() === 'sell' ? 'SELL' : 'BUY'
      });
    }
  } else if (venue === 'mexc' && Array.isArray(raw?.data)) {
    for (const r of raw.data) {
      const price = Number(r?.p);
      const v = Number(r?.v);
      const tsMs = Number(r?.t ?? r?.cts);
      if (!(price > 0) || !(v > 0) || !(tsMs > 0)) continue;
      const baseQty = v * mult;
      out.push({
        id: String(r.i ?? `${tsMs}-${price}-${v}`),
        tsMs,
        price,
        baseQty,
        quoteUsd: price * baseQty,
        side: Number(r.T) === 2 ? 'SELL' : 'BUY'
      });
    }
  }

  out.sort((a, b) => a.tsMs - b.tsMs);
  return out;
}

/**
 * Fetches recent public trades for one venue+symbol pair (strictly read-only).
 */
export async function fetchVenueRecentTrades(symbol, venue, { limit = 100, contractMult = 1, timeoutMs = 4500 } = {}) {
  if (!symbol || !venue) return [];
  const base = symbol.replace(/USDT$/, '');
  const lim = Math.max(1, Math.min(200, Math.round(limit)));
  let raw = null;
  if (venue === 'gate') {
    raw = await fetchJsonSafe(`${CONFIG.endpoints.gateFuturesBase}/trades?contract=${base}_USDT&limit=${lim}`, timeoutMs);
  } else if (venue === 'okx') {
    raw = await fetchJsonSafe(`${CONFIG.endpoints.okxBase}/market/trades?instId=${base}-USDT-SWAP&limit=${lim}`, timeoutMs);
  } else if (venue === 'bitget') {
    raw = await fetchJsonSafe(`${CONFIG.endpoints.bitgetFuturesBase}/fills?symbol=${symbol}&productType=USDT-FUTURES&limit=${lim}`, timeoutMs);
  } else if (venue === 'mexc') {
    raw = await fetchJsonSafe(`${CONFIG.endpoints.mexcContractBase}/deals/${base}_USDT?limit=${lim}`, timeoutMs);
  }
  return normalizeVenueTrades(venue, raw, { contractMult });
}
