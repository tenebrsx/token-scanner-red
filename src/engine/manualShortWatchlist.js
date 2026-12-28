/**
 * Manual Short Watchlist Store (ISOLATED from Shadow Wallets A–E / M / S)
 *
 * Adding or removing coins here ONLY affects the trader's UI watchlist:
 *   - Manual entries live in `data/manual_short_watchlist.json` and NEVER
 *     auto-open paper trades or alter Wallet C-1m benchmark statistics.
 *   - Removing an auto-armed Wallet C-1m coin records a UI dismissal (default 24h)
 *     so it hides cleanly from the dashboard strip while Wallet C-1m keeps its
 *     forward-test integrity intact.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from '../backtest/safeJsonStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'manual_short_watchlist.json');

const DISMISS_TTL_MS = 24 * 60 * 60 * 1000;

export function normalizeWatchSymbol(raw) {
  const clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) return '';
  return clean.endsWith('USDT') ? clean : `${clean}USDT`;
}

function emptyStore() {
  return {
    items: {},
    dismissed: {},
    updatedAt: new Date().toISOString()
  };
}

function pruneDismissed(store, nowMs = Date.now()) {
  if (!store.dismissed || typeof store.dismissed !== 'object') {
    store.dismissed = {};
    return false;
  }
  let changed = false;
  for (const [sym, entry] of Object.entries(store.dismissed)) {
    const exp = Number(entry?.expiresAtMs || 0);
    if (exp > 0 && exp <= nowMs) {
      delete store.dismissed[sym];
      changed = true;
    }
  }
  return changed;
}

export async function loadManualShortWatchlist(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  const store = parsed
    ? {
        items: parsed.items && typeof parsed.items === 'object' ? parsed.items : {},
        dismissed: parsed.dismissed && typeof parsed.dismissed === 'object' ? parsed.dismissed : {},
        updatedAt: parsed.updatedAt || new Date().toISOString()
      }
    : emptyStore();
  pruneDismissed(store);
  return store;
}

export async function saveManualShortWatchlist(store, storePath = DEFAULT_STORE_PATH) {
  store.updatedAt = new Date().toISOString();
  await writeJsonStoreAtomic(storePath, store);
  return store;
}

export function serializeWatchlist(store) {
  pruneDismissed(store);
  const items = Object.values(store.items || {}).sort(
    (a, b) => new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime()
  );
  const dismissed = Object.values(store.dismissed || {}).sort(
    (a, b) => Number(b.dismissedAtMs || 0) - Number(a.dismissedAtMs || 0)
  );
  return {
    items,
    dismissed,
    updatedAt: store.updatedAt
  };
}

export async function addManualShortWatch({
  symbol,
  source = 'binance',
  price = 0,
  peakPrice = 0,
  note = '',
  storePath = DEFAULT_STORE_PATH
}) {
  const sym = normalizeWatchSymbol(symbol);
  if (!sym) throw new Error('Valid symbol is required');
  const store = await loadManualShortWatchlist(storePath);
  const nowIso = new Date().toISOString();
  const existing = store.items[sym];
  const entryPrice = Number(price || 0);
  const peak = Math.max(Number(peakPrice || 0), entryPrice, Number(existing?.peakPrice || 0));

  store.items[sym] = {
    symbol: sym,
    source: String(source || existing?.source || 'binance').toLowerCase(),
    addedAt: existing?.addedAt || nowIso,
    updatedAt: nowIso,
    addedPrice: existing?.addedPrice || entryPrice || 0,
    peakPrice: peak || 0,
    note: String(note || existing?.note || '').slice(0, 120)
  };
  // If user re-adds a previously dismissed symbol, clear the dismissal so it's visible
  if (store.dismissed[sym]) delete store.dismissed[sym];

  await saveManualShortWatchlist(store, storePath);
  return serializeWatchlist(store);
}

export async function removeManualShortWatch({
  symbol,
  kind = 'manual',
  storePath = DEFAULT_STORE_PATH,
  nowMs = Date.now()
}) {
  const sym = normalizeWatchSymbol(symbol);
  if (!sym) throw new Error('Valid symbol is required');
  const store = await loadManualShortWatchlist(storePath);

  if (kind === 'auto') {
    store.dismissed[sym] = {
      symbol: sym,
      dismissedAt: new Date(nowMs).toISOString(),
      dismissedAtMs: nowMs,
      expiresAtMs: nowMs + DISMISS_TTL_MS
    };
  } else {
    delete store.items[sym];
    // Also hide if it wasn't manual and caller didn't specify kind
    if (kind === 'any') {
      store.dismissed[sym] = {
        symbol: sym,
        dismissedAt: new Date(nowMs).toISOString(),
        dismissedAtMs: nowMs,
        expiresAtMs: nowMs + DISMISS_TTL_MS
      };
    }
  }

  await saveManualShortWatchlist(store, storePath);
  return serializeWatchlist(store);
}

export async function restoreDismissedShortWatches({ symbol = '', storePath = DEFAULT_STORE_PATH } = {}) {
  const store = await loadManualShortWatchlist(storePath);
  if (symbol) {
    const sym = normalizeWatchSymbol(symbol);
    delete store.dismissed[sym];
  } else {
    store.dismissed = {};
  }
  await saveManualShortWatchlist(store, storePath);
  return serializeWatchlist(store);
}
