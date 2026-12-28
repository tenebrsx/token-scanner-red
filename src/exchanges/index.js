import { fetchSimulatedUniverse } from './mockProvider.js';
import {
  fetchAutoUniverseWithMeta,
  fetchWithSingleVenueFallback,
  LIVE_FALLBACK_CHAIN,
  probeAllProviders
} from './aggregator.js';
import { getProviderHealth } from './http.js';
import { CONFIG } from '../config.js';

export { getProviderHealth, probeAllProviders, LIVE_FALLBACK_CHAIN };

/**
 * Unified multi-exchange market-data router.
 *
 * Supported modes:
 *   - "auto"        Multi-exchange mesh + fallback across Gate, MEXC, Bitget, OKX,
 *                   Hyperliquid DEX, and Binance Spot Vision (skips geo-blocked venues).
 *   - "gate" | "mexc" | "bitget" | "okx" | "hyperliquid" | "binance"
 *                   Primary requested venue; if blocked (e.g. HTTP 451) or unavailable,
 *                   transparently falls back to `auto` cross-exchange mesh before `sim`.
 *   - "sim"         Offline 9-state simulator.
 */
export async function fetchMarketSnapshots(source = CONFIG.defaultSource, limit = CONFIG.scanLimit) {
  const mode = (source || CONFIG.defaultSource || 'auto').toLowerCase();

  if (mode === 'sim') {
    const snapshots = fetchSimulatedUniverse();
    return {
      source: 'sim',
      isFallback: false,
      warning: null,
      activeVenues: [],
      providers: getProviderHealth(),
      snapshots,
      universeRows: snapshots.map((s) => ({
        symbol: s.symbol,
        price: s.price,
        ret24Pct: s.change24hPct || 0,
        quoteVolume24h: s.quoteVolume24h || 0,
        fundingRate: s.fundingRate || 0,
        nextFundingTimeMs: s.nextFundingTimeMs || 0,
        flatBars: 0
      }))
    };
  }

  // Primary "auto" multi-exchange mesh mode
  if (mode === 'auto') {
    try {
      const res = await fetchAutoUniverseWithMeta(limit);
      return {
        source: 'auto',
        isFallback: false,
        warning: null,
        activeVenues: res.activeVenues,
        providers: getProviderHealth(),
        snapshots: res.snapshots,
        universeRows: res.universeRows
      };
    } catch (err) {
      return {
        source: 'sim',
        isFallback: true,
        warning: `All live exchanges unavailable (${err.message}). Showing 9-state simulator.`,
        activeVenues: [],
        providers: getProviderHealth(),
        snapshots: fetchSimulatedUniverse(),
        universeRows: []
      };
    }
  }

  // Single-venue request with automatic multi-exchange live fallback
  try {
    const res = await fetchWithSingleVenueFallback(mode, limit);
    if (!res?.snapshots?.length) {
      throw new Error(`No qualifying tokens returned from ${mode.toUpperCase()}`);
    }
    return {
      source: mode,
      isFallback: false,
      warning: null,
      activeVenues: [mode],
      providers: getProviderHealth(),
      snapshots: res.snapshots,
      universeRows: res.universeRows
    };
  } catch (primaryErr) {
    // Fallback Step 1: try the full cross-exchange mesh before giving up to `sim`
    try {
      const autoRes = await fetchAutoUniverseWithMeta(limit);
      const venueList = autoRes.activeVenues.map((v) => v.toUpperCase()).join(', ');
      return {
        source: 'auto',
        isFallback: true,
        fallbackFrom: mode,
        warning: `${mode.toUpperCase()} unavailable (${primaryErr.message}). Automatically fell back to multi-exchange mesh (${venueList}).`,
        activeVenues: autoRes.activeVenues,
        providers: getProviderHealth(),
        snapshots: autoRes.snapshots,
        universeRows: autoRes.universeRows
      };
    } catch (meshErr) {
      return {
        source: 'sim',
        isFallback: true,
        fallbackFrom: mode,
        warning: `${mode.toUpperCase()} failed (${primaryErr.message}) and multi-exchange fallback failed (${meshErr.message}). Showing 9-state simulator.`,
        activeVenues: [],
        providers: getProviderHealth(),
        snapshots: fetchSimulatedUniverse(),
        universeRows: []
      };
    }
  }
}
