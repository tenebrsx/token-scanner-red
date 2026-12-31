/**
 * Multi-exchange fallback & cross-exchange data enrichment mesh (`auto` mode).
 *
 * How it works:
 *  1. Fetches full-universe ticker snapshots in parallel across ALL healthy public venues
 *     (`gate`, `mexc`, `bitget`, `okx`, `hyperliquid`, `binance-spot`).
 *  2. Builds a unified cross-exchange breadth map (`universeRows`, union of symbols,
 *     deduplicated by highest 24h quote volume) so breadth & strategies see the full market.
 *  3. Ranks the top active movers across all live venues and fetches primary OHLCV / book /
 *     trades from the best available venue covering each coin (automatic failover if blocked
 *     or unlisted).
 *  4. Outsources missing & confirming datapoints from ALL other venues listing that coin:
 *       - Whale position L/S (`top_lsr_size`) & live liquidation USD -> Gate.io `contract_stats`
 *       - Retail L/S ratio -> Gate.io / OKX Rubik / Bitget `account-long-short`
 *       - Real Spot CVD (`takerBuyQuoteVolume` + spot `aggTrades`) -> Binance Spot Vision
 *       - Perp taker buy/sell flow -> Gate.io / OKX Rubik
 *       - DEX reference funding/OI/premium -> Hyperliquid
 *       - Cross-venue total OI, total 24h vol, median funding, price spread (bps)
 *     IMPORTANT: keeps primary-venue `oiUsd` & `fundingRate` stable scan-to-scan so rolling
 *     deltas inside existing shadow wallets never spike when an auxiliary venue blinks.
 */
import { CONFIG } from '../config.js';
import {
  fetchJson,
  mapWithConcurrency,
  isProviderCoolingDown,
  recordProviderOk,
  recordProviderError,
  getProviderHealth,
  medianNumber,
  normalizeBaseSymbol,
  toUsdtPair
} from './http.js';
import { fetchGateTickerMap, fetchGateAuxStats, enrichGateToken, fetchGateSingleToken } from './gate.js';
import { fetchOkxTickerMap, fetchOkxAuxStats, enrichOkxToken, fetchOkxSingleToken } from './okx.js';
import { fetchBitgetTickerMap, fetchBitgetAuxStats, enrichBitgetToken, fetchBitgetSingleToken } from './bitget.js';
import { fetchHyperliquidTickerMap, enrichHyperliquidToken, fetchHyperliquidSingleToken } from './hyperliquid.js';
import { fetchBinanceSpotTickerMap, fetchBinanceSpotAux } from './binanceSpotVision.js';
import { fetchMexcTickerMap, enrichMexcToken } from './mexc.js';
import { fetchBinanceUniverseWithMeta } from './binance.js';

export const LIVE_FALLBACK_CHAIN = ['gate', 'mexc', 'bitget', 'okx', 'hyperliquid', 'binance'];
const PRIMARY_PRIORITY = ['gate', 'mexc', 'bitget', 'okx', 'hyperliquid'];
const ENRICH_CONCURRENCY = Number(process.env.AUTO_CONCURRENCY || 5);

/**
 * Probes geo-restricted or optional venues lazily (no impact when cooling down).
 * Used by `/api/sources?probe=1` so the user can inspect every venue's exact status.
 */
export async function probeAllProviders() {
  const checks = [
    ['gate', () => fetchGateTickerMap({ force: true })],
    ['mexc', () => fetchMexcTickerMap({ force: true })],
    ['bitget', () => fetchBitgetTickerMap({ force: true })],
    ['okx', () => fetchOkxTickerMap({ force: true })],
    ['hyperliquid', () => fetchHyperliquidTickerMap({ force: true })],
    ['binance-spot', () => fetchBinanceSpotTickerMap({ force: true })],
    ['binance', async () => {
      if (isProviderCoolingDown('binance')) return;
      const t0 = Date.now();
      try {
        await fetchJson(`${CONFIG.endpoints.binanceFuturesBase}/ticker/24hr?symbol=BTCUSDT`, {
          provider: 'binance',
          timeoutMs: 4500,
          retries: 0,
          trackHealth: true
        });
      } catch (err) {
        if (!err?.status) recordProviderError('binance', err, { latencyMs: Date.now() - t0 });
      }
    }],
    ['bybit', async () => {
      if (isProviderCoolingDown('bybit')) return;
      const t0 = Date.now();
      try {
        await fetchJson(`${CONFIG.endpoints.bybitBase}/v5/market/tickers?category=linear&symbol=BTCUSDT`, {
          provider: 'bybit',
          timeoutMs: 4500,
          retries: 0,
          trackHealth: true
        });
      } catch (err) {
        if (!err?.status) recordProviderError('bybit', err, { latencyMs: Date.now() - t0 });
      }
    }]
  ];

  await Promise.allSettled(checks.map(([, fn]) => fn()));
  return getProviderHealth();
}

export function mergeUniverseMaps(venueMaps) {
  // venueMaps: { gate: Map, mexc: Map, bitget: Map, okx: Map, hyperliquid: Map, 'binance-spot': Map }
  const bySymbol = new Map();

  const perpVenues = ['gate', 'mexc', 'bitget', 'okx', 'hyperliquid'];
  for (const venue of perpVenues) {
    const map = venueMaps[venue];
    if (!map || !map.size) continue;
    for (const [sym, entry] of map.entries()) {
      if (sym === 'BTCUSDT') continue;
      let agg = bySymbol.get(sym);
      if (!agg) {
        agg = {
          symbol: sym,
          bestRow: null,
          bestVol: -1,
          venues: {},
          venueCount: 0,
          totalQuoteVolume24h: 0,
          totalOiUsd: 0
        };
        bySymbol.set(sym, agg);
      }
      agg.venues[venue] = entry;
      agg.venueCount += 1;
      agg.totalQuoteVolume24h += Number(entry.quoteVolume24h || 0);
      agg.totalOiUsd += Number(entry.oiUsd || 0);

      if ((entry.quoteVolume24h || 0) > agg.bestVol) {
        agg.bestVol = entry.quoteVolume24h || 0;
        agg.bestRow = {
          symbol: sym,
          price: entry.price,
          ret24Pct: entry.change24hPct ?? entry.ret24Pct ?? 0,
          quoteVolume24h: entry.quoteVolume24h || 0,
          fundingRate: entry.fundingRate || 0,
          nextFundingTimeMs: 0,
          flatBars: entry.flatBars || 0,
          source: venue
        };
      }
    }
  }

  const universeRows = [...bySymbol.values()]
    .filter((a) => a.bestRow)
    .map((a) => ({
      ...a.bestRow,
      venueCount: a.venueCount,
      totalQuoteVolume24h: a.totalQuoteVolume24h,
      totalOiUsd: a.totalOiUsd
    }));

  return { bySymbol, universeRows };
}

export function buildCrossVenueConsensus(symbol, venuesObj, spotTickerMap) {
  const priceList = [];
  const fundingList = [];
  const priceVenues = [];
  const oiVenues = [];
  const fundingVenues = [];
  const oiByVenue = {};
  const fundingByVenue = {};
  let totalCrossVenueOiUsd = 0;
  let totalCrossVenueVol24h = 0;

  for (const [venue, entry] of Object.entries(venuesObj || {})) {
    if (!entry) continue;
    if (entry.price > 0) {
      priceList.push(entry.price);
      priceVenues.push(venue);
    }
    if (entry.quoteVolume24h > 0) {
      totalCrossVenueVol24h += entry.quoteVolume24h;
    }
    if (entry.oiUsd > 0) {
      oiVenues.push(venue);
      oiByVenue[venue] = Math.round(entry.oiUsd);
      totalCrossVenueOiUsd += entry.oiUsd;
    }
    // Exclude OKX ticker fundingRate=0 placeholder (fetched via aux endpoint instead)
    if (venue !== 'okx' && Number.isFinite(entry.fundingRate) && entry.fundingRate !== 0) {
      fundingList.push(entry.fundingRate);
      fundingVenues.push(venue);
      fundingByVenue[venue] = entry.fundingRate;
    }
  }

  const spot = spotTickerMap?.get?.(symbol) || null;
  if (spot?.price > 0) {
    priceList.push(spot.price);
    priceVenues.push('binance-spot');
  }

  let crossVenueSpreadBps = 0;
  if (priceList.length >= 2) {
    const minP = Math.min(...priceList);
    const maxP = Math.max(...priceList);
    const mid = (minP + maxP) / 2;
    crossVenueSpreadBps = mid > 0 ? Number((((maxP - minP) / mid) * 10_000).toFixed(1)) : 0;
  }

  const hl = venuesObj?.hyperliquid || null;
  return {
    priceVenues,
    oiVenues,
    fundingVenues,
    oiByVenue,
    fundingByVenue,
    fundingMedian: fundingList.length ? medianNumber(fundingList) : null,
    totalCrossVenueOiUsd: Math.round(totalCrossVenueOiUsd),
    totalCrossVenueVol24h: Math.round(totalCrossVenueVol24h),
    crossVenueSpreadBps,
    dexSource: hl ? 'hyperliquid' : null,
    dexFundingRate: hl ? hl.fundingRate : null,
    dexOiUsd: hl ? Math.round(hl.oiUsd || 0) : null,
    dexPremiumPct: hl ? Number((hl.premiumPct || 0).toFixed(3)) : null,
    hasBinanceSpot: Boolean(spot)
  };
}

/**
 * Enriches a primary snapshot with missing & confirming datapoints from ALL other
 * live exchanges covering the same coin. Safe to call on any snapshot.
 */
export async function enrichSnapshotCrossExchange(snap, venuesObj = {}, spotTickerMap = null) {
  if (!snap) return snap;
  const primary = String(snap.exchange || '').toLowerCase();
  const sym = toUsdtPair(snap.symbol);
  const consensus = buildCrossVenueConsensus(sym, venuesObj, spotTickerMap);

  const tasks = [];
  const needGate = primary !== 'gate' && Boolean(venuesObj.gate) && !isProviderCoolingDown('gate');
  const needOkx = primary !== 'okx' && Boolean(venuesObj.okx) && !isProviderCoolingDown('okx');
  const needBitget = primary !== 'bitget' && Boolean(venuesObj.bitget) && !isProviderCoolingDown('bitget');
  const needSpot = (!snap.hasSpotData || primary !== 'binance') && Boolean(spotTickerMap?.has?.(sym) || !spotTickerMap) && !isProviderCoolingDown('binance-spot');

  if (needGate) tasks.push(fetchGateAuxStats(sym).then((d) => ['gate', d]).catch(() => ['gate', null]));
  if (needOkx) tasks.push(fetchOkxAuxStats(sym).then((d) => ['okx', d]).catch(() => ['okx', null]));
  if (needBitget) tasks.push(fetchBitgetAuxStats(sym).then((d) => ['bitget', d]).catch(() => ['bitget', null]));
  if (needSpot) tasks.push(fetchBinanceSpotAux(sym).then((d) => ['binance-spot', d]).catch(() => ['binance-spot', null]));

  const settled = await Promise.all(tasks);
  const aux = Object.fromEntries(settled);

  let whaleRatioSource = snap.hasWhaleRatio ? primary : null;
  let retailRatioSource = (primary === 'gate' && snap.hasWhaleRatio) || primary === 'binance' || (primary === 'okx' && snap.retailLongRatioPct !== 50) || (primary === 'bitget' && snap.retailLongRatioPct !== 50) ? primary : null;
  let spotCvdSource = snap.hasSpotData ? primary : null;
  let perpCvdSource = primary;
  let liqSource = snap.hasRealLiqData ? primary : null;
  let liveLiqUsd15m = snap.liveLiqUsd15m || 0;
  let spotTakerBuySharePct = null;

  // 1. Outsource whale L/S, live liquidations, OI history & perp taker flow from Gate.io
  const gateAux = aux.gate;
  if (gateAux) {
    if (!snap.hasWhaleRatio && gateAux.topTraderLongShortRatio != null) {
      snap.topTraderLongShortRatio = gateAux.topTraderLongShortRatio;
      snap.hasWhaleRatio = true;
      whaleRatioSource = 'gate';
    }
    if (!retailRatioSource && gateAux.retailLongRatioPct != null) {
      snap.retailLongRatioPct = gateAux.retailLongRatioPct;
      retailRatioSource = 'gate';
    }
    if (!snap.hasRealLiqData) {
      snap.hasRealLiqData = true;
      liqSource = 'gate';
      liveLiqUsd15m = gateAux.liveLiqUsd15m || 0;
      if (gateAux.longLiqUsd1h > Math.max(25_000, (gateAux.oiUsd || 0) * 0.008) && snap.change24hPct <= -5) {
        snap.liqFlushDetected = true;
      }
    }
    if (!snap.hasOiData && gateAux.oiUsd > 0) {
      snap.oiUsd = gateAux.oiUsd;
      snap.oiChangePct = gateAux.oiChangePct;
      snap.hasOiData = true;
    }
    if (gateAux.takerFlowSlope != null && !snap.hasTakerFlowRatio) {
      snap.perpCvdSlope = Number((snap.perpCvdSlope * 0.7 + gateAux.takerFlowSlope * 0.3).toFixed(1));
      snap.hasTakerFlowRatio = true;
      perpCvdSource = `${primary}+gate`;
    }
  }

  // 2. OKX Rubik auxiliary funding, OI, taker flow, retail L/S
  const okxAux = aux.okx;
  if (okxAux) {
    if (okxAux.oiUsd > 0 && !consensus.oiByVenue.okx) {
      consensus.oiVenues.push('okx');
      consensus.oiByVenue.okx = Math.round(okxAux.oiUsd);
      consensus.totalCrossVenueOiUsd += Math.round(okxAux.oiUsd);
    }
    if (okxAux.fundingRate !== null) {
      consensus.fundingVenues.push('okx');
      consensus.fundingByVenue.okx = okxAux.fundingRate;
      if (!snap.nextFundingTimeMs && okxAux.nextFundingTimeMs) {
        snap.nextFundingTimeMs = okxAux.nextFundingTimeMs;
      }
      if (!snap.fundingRate) snap.fundingRate = okxAux.fundingRate;
    }
    if (!retailRatioSource && okxAux.retailLongRatioPct != null) {
      snap.retailLongRatioPct = okxAux.retailLongRatioPct;
      retailRatioSource = 'okx';
    }
    if (okxAux.takerFlowSlope != null) {
      if (!snap.hasTakerFlowRatio) {
        snap.perpCvdSlope = Number((snap.perpCvdSlope * 0.7 + okxAux.takerFlowSlope * 0.3).toFixed(1));
        snap.hasTakerFlowRatio = true;
        perpCvdSource = `${primary}+okx`;
      } else {
        perpCvdSource = `${perpCvdSource}+okx`;
      }
    }
  }

  // 3. Bitget auxiliary retail L/S & funding settlement clock
  const bgAux = aux.bitget;
  if (bgAux) {
    if (!retailRatioSource && bgAux.retailLongRatioPct != null) {
      snap.retailLongRatioPct = bgAux.retailLongRatioPct;
      retailRatioSource = 'bitget';
    }
    if (!snap.nextFundingTimeMs && bgAux.nextFundingTimeMs) {
      snap.nextFundingTimeMs = bgAux.nextFundingTimeMs;
    }
    if (!snap.fundingRate && bgAux.fundingRate !== null) {
      snap.fundingRate = bgAux.fundingRate;
    }
  }

  // 4. Official Binance Spot Vision exact taker-buy Spot CVD (major upgrade over perp*0.72 proxy!)
  const spotAux = aux['binance-spot'];
  if (spotAux) {
    spotTakerBuySharePct = spotAux.takerBuySharePct;
    if (!snap.hasSpotData) {
      snap.spotCvdSlope = spotAux.spotCvdSlope;
      snap.hasSpotData = true;
      spotCvdSource = 'binance-spot';
    } else {
      // Blend real Binance Spot taker flow with primary exchange spot tape
      snap.spotCvdSlope = Number((snap.spotCvdSlope * 0.45 + spotAux.spotCvdSlope * 0.55).toFixed(1));
      spotCvdSource = `${primary}+binance-spot`;
    }
    if (spotAux.spotPrice > 0 && snap.perpSpotBasisPct === 0) {
      snap.perpSpotBasisPct = Number((((snap.price - spotAux.spotPrice) / spotAux.spotPrice) * 100).toFixed(3));
    }
  }

  // Backfill primary venue OI/funding into consensus when primary's ticker lacked them (e.g. OKX)
  if (snap.oiUsd > 0 && !consensus.oiByVenue[primary]) {
    consensus.oiVenues.push(primary);
    consensus.oiByVenue[primary] = Math.round(snap.oiUsd);
    consensus.totalCrossVenueOiUsd += Math.round(snap.oiUsd);
  }
  if (snap.fundingRate && !consensus.fundingByVenue[primary]) {
    consensus.fundingVenues.push(primary);
    consensus.fundingByVenue[primary] = snap.fundingRate;
    consensus.fundingMedian = medianNumber(Object.values(consensus.fundingByVenue));
  }

  const allSources = new Set([
    primary,
    ...consensus.priceVenues,
    ...consensus.oiVenues,
    ...consensus.fundingVenues,
    whaleRatioSource,
    retailRatioSource,
    spotCvdSource,
    liqSource
  ].filter(Boolean));

  const dataPointsCount = [
    snap.candles?.length > 0,
    snap.hasOrderBook,
    snap.hasOiData,
    snap.fundingRate !== 0,
    snap.hasSpotData,
    snap.hasWhaleRatio,
    Boolean(retailRatioSource),
    snap.hasTakerFlowRatio,
    snap.hasRealLiqData,
    Boolean(consensus.dexSource),
    consensus.priceVenues.length >= 2
  ].filter(Boolean).length;

  snap.dataSources = {
    primary,
    venues: [...allSources],
    venueCount: allSources.size,
    priceVenues: consensus.priceVenues,
    oiVenues: consensus.oiVenues,
    fundingVenues: consensus.fundingVenues,
    fundingMedian: consensus.fundingMedian,
    whaleRatioSource,
    retailRatioSource,
    spotCvdSource,
    spotTakerBuySharePct,
    perpCvdSource,
    liqSource,
    liveLiqUsd15m: Math.round(liveLiqUsd15m),
    dexSource: consensus.dexSource,
    dexFundingRate: consensus.dexFundingRate,
    dexOiUsd: consensus.dexOiUsd,
    dexPremiumPct: consensus.dexPremiumPct,
    totalCrossVenueOiUsd: consensus.totalCrossVenueOiUsd,
    totalCrossVenueVol24h: consensus.totalCrossVenueVol24h,
    crossVenueSpreadBps: consensus.crossVenueSpreadBps,
    hasWhaleRatio: Boolean(snap.hasWhaleRatio),
    hasRealLiqData: Boolean(snap.hasRealLiqData),
    hasSpotData: Boolean(snap.hasSpotData),
    hasTakerFlowRatio: Boolean(snap.hasTakerFlowRatio),
    dataPointsCount,
    dataPointsMax: 11
  };

  return snap;
}

async function enrichPrimaryFromVenue(venue, entry, btcChangePct) {
  if (venue === 'gate') return enrichGateToken(entry, btcChangePct);
  if (venue === 'mexc') return enrichMexcToken(entry, btcChangePct);
  if (venue === 'bitget') return enrichBitgetToken(entry, btcChangePct);
  if (venue === 'okx') return enrichOkxToken(entry, btcChangePct);
  if (venue === 'hyperliquid') return enrichHyperliquidToken(entry, btcChangePct);
  throw new Error(`Unsupported primary venue: ${venue}`);
}

/**
 * Fetches full-universe live snapshots using ALL healthy public exchanges in parallel,
 * automatically skipping geo-blocked / cooling-down venues and enriching every mover
 * with cross-exchange datapoints.
 */
export async function fetchAutoUniverseWithMeta(limit = CONFIG.scanLimit) {
  const [gateRes, mexcRes, bitgetRes, okxRes, hlRes, spotRes] = await Promise.allSettled([
    fetchGateTickerMap(),
    fetchMexcTickerMap(),
    fetchBitgetTickerMap(),
    fetchOkxTickerMap(),
    fetchHyperliquidTickerMap(),
    fetchBinanceSpotTickerMap()
  ]);

  const venueMaps = {
    gate: gateRes.status === 'fulfilled' ? gateRes.value.bySymbol : new Map(),
    mexc: mexcRes.status === 'fulfilled' ? mexcRes.value.bySymbol : new Map(),
    bitget: bitgetRes.status === 'fulfilled' ? bitgetRes.value.bySymbol : new Map(),
    okx: okxRes.status === 'fulfilled' ? okxRes.value.bySymbol : new Map(),
    hyperliquid: hlRes.status === 'fulfilled' ? hlRes.value.bySymbol : new Map()
  };
  const spotTickerMap = spotRes.status === 'fulfilled' ? spotRes.value : new Map();

  const activePerpVenues = PRIMARY_PRIORITY.filter((v) => venueMaps[v].size > 0);
  if (!activePerpVenues.length) {
    throw new Error('All live exchange ticker endpoints failed or are cooling down');
  }

  // Pick BTC 24h change consensus (median across active perp venues)
  const btcChanges = activePerpVenues
    .map((v) => venueMaps[v].get('BTCUSDT')?.change24hPct)
    .filter((n) => Number.isFinite(n));
  const btcChangePct = btcChanges.length ? medianNumber(btcChanges) : 0;

  const { bySymbol, universeRows } = mergeUniverseMaps(venueMaps);

  // Select top active movers across the merged cross-exchange universe
  const minVol = Number(process.env.AUTO_MIN_24H_QUOTE_VOLUME || 1_000_000);
  const minChg = Number(process.env.AUTO_MIN_ABS_24H_CHANGE_PCT || 5);
  const candidates = [...bySymbol.values()]
    .filter((a) => a.bestRow && a.bestRow.quoteVolume24h >= minVol && Math.abs(a.bestRow.ret24Pct) >= minChg)
    .sort((a, b) => Math.abs(b.bestRow.ret24Pct) - Math.abs(a.bestRow.ret24Pct))
    .slice(0, limit);

  const snapshots = (await mapWithConcurrency(candidates, ENRICH_CONCURRENCY, async (agg) => {
    // Try primary venues in data-richness order for this specific coin (automatic per-coin failover!)
    const candidateVenues = PRIMARY_PRIORITY.filter((v) => Boolean(agg.venues[v]) && !isProviderCoolingDown(v));
    let snap = null;
    for (const v of candidateVenues) {
      try {
        snap = await enrichPrimaryFromVenue(v, agg.venues[v], btcChangePct);
        if (snap && snap.candles?.length >= 10) break;
      } catch {
        // try next venue listing this coin
      }
    }
    if (!snap) return null;
    try {
      return await enrichSnapshotCrossExchange(snap, agg.venues, spotTickerMap);
    } catch {
      return snap;
    }
  })).filter(Boolean);

  if (!snapshots.length) {
    throw new Error(`Active venues [${activePerpVenues.join(', ')}] returned 0 qualifying snapshots`);
  }

  return {
    source: 'auto',
    activeVenues: [
      ...activePerpVenues,
      ...(spotTickerMap.size > 0 ? ['binance-spot'] : [])
    ],
    snapshots,
    universeRows
  };
}

/**
 * Fetches a single coin across multiple exchanges with automatic fallback AND
 * cross-exchange enrichment (used by `/api/lookup`).
 */
export async function lookupSingleTokenCrossExchange(rawSymbol, preferredSource = 'auto') {
  const base = normalizeBaseSymbol(rawSymbol);
  if (!base) throw new Error('Invalid symbol');
  const sym = `${base}USDT`;

  const [gateRes, mexcRes, bitgetRes, okxRes, hlRes, spotRes] = await Promise.allSettled([
    fetchGateTickerMap(),
    fetchMexcTickerMap(),
    fetchBitgetTickerMap(),
    fetchOkxTickerMap(),
    fetchHyperliquidTickerMap(),
    fetchBinanceSpotTickerMap()
  ]);
  const venueMaps = {
    gate: gateRes.status === 'fulfilled' ? gateRes.value.bySymbol : new Map(),
    mexc: mexcRes.status === 'fulfilled' ? mexcRes.value.bySymbol : new Map(),
    bitget: bitgetRes.status === 'fulfilled' ? bitgetRes.value.bySymbol : new Map(),
    okx: okxRes.status === 'fulfilled' ? okxRes.value.bySymbol : new Map(),
    hyperliquid: hlRes.status === 'fulfilled' ? hlRes.value.bySymbol : new Map()
  };
  const spotTickerMap = spotRes.status === 'fulfilled' ? spotRes.value : new Map();

  const venuesObj = {};
  for (const v of PRIMARY_PRIORITY) {
    if (venueMaps[v].has(sym)) venuesObj[v] = venueMaps[v].get(sym);
  }

  const pref = String(preferredSource || 'auto').toLowerCase();
  const order = pref === 'auto'
    ? PRIMARY_PRIORITY
    : [pref, ...PRIMARY_PRIORITY.filter((v) => v !== pref)];

  let snap = null;
  let usedSource = null;
  for (const v of order) {
    if (v === 'binance') continue; // handled via singleLookup when requested directly
    if (isProviderCoolingDown(v)) continue;
    try {
      if (v === 'gate') snap = await fetchGateSingleToken(sym);
      else if (v === 'okx') snap = await fetchOkxSingleToken(sym);
      else if (v === 'bitget') snap = await fetchBitgetSingleToken(sym);
      else if (v === 'hyperliquid') snap = await fetchHyperliquidSingleToken(sym);
      else if (v === 'mexc' && venueMaps.mexc.has(sym)) {
        const btc = venueMaps.mexc.get('BTCUSDT');
        snap = await enrichMexcToken(venueMaps.mexc.get(sym), btc?.change24hPct || 0);
      }
      if (snap) {
        usedSource = v;
        break;
      }
    } catch {
      // failover to next venue
    }
  }

  if (!snap) {
    throw new Error(`Symbol ${sym} not found on any active exchange (${order.join(', ')})`);
  }

  await enrichSnapshotCrossExchange(snap, venuesObj, spotTickerMap);
  return { source: usedSource, snapshot: snap };
}

/**
 * Helper used by `index.js` when a caller explicitly asks for a blocked single venue
 * (e.g. `binance`), transparently falling back down the live chain instead of dropping
 * directly into the offline simulator.
 */
export async function fetchWithSingleVenueFallback(venue, limit) {
  const t0 = Date.now();
  try {
    if (venue === 'binance') {
      if (isProviderCoolingDown('binance')) {
        throw new Error('HTTP 451 (circuit breaker active)');
      }
      const res = await fetchBinanceUniverseWithMeta(limit);
      if (res.snapshots?.length) {
        recordProviderOk('binance', { status: 200, latencyMs: Date.now() - t0, contractCount: res.universeRows?.length || 0 });
      }
      return res;
    }
    if (venue === 'gate') return await import('./gate.js').then((m) => m.fetchGateUniverseWithMeta(limit));
    if (venue === 'okx') return await import('./okx.js').then((m) => m.fetchOkxUniverseWithMeta(limit));
    if (venue === 'bitget') return await import('./bitget.js').then((m) => m.fetchBitgetUniverseWithMeta(limit));
    if (venue === 'hyperliquid') return await import('./hyperliquid.js').then((m) => m.fetchHyperliquidUniverseWithMeta(limit));
    if (venue === 'mexc') return await import('./mexc.js').then((m) => m.fetchMexcUniverseWithMeta(limit));
    throw new Error(`Unknown exchange source: ${venue}`);
  } catch (err) {
    if (venue === 'binance') {
      const status = /451/.test(err.message) ? 451 : /403/.test(err.message) ? 403 : err?.status || null;
      recordProviderError('binance', err, { status, latencyMs: Date.now() - t0 });
    }
    throw err;
  }
}
