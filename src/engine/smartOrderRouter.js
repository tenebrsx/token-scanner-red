/**
 * Multi-Venue Smart Order Router (`SOR`) — Strictly Read-Only L2 Benchmark
 *
 * Fetches real live top-20/50 L2 order books simultaneously across **Gate, OKX, Bitget, and MEXC**
 * (proper `quantoMultiplier` / `ctVal` / `contractSize` base-qty scaling!), filters out dislocated
 * outlier venues (`>= 15%` deviation from multi-venue perp median), and compares:
 *   1. Pinned single venue (the leg's assigned entry `source`)
 *   2. Best single venue (`SOR`: lowest `spread/2 + impact10kBps` effective execution cost)
 *   3. Multi-venue proportional-depth split (`$100k` split across top clean venues by `maxSafeOrder20bpUsd`)
 *
 * Zero real orders, zero wallet mutations — purely measures real live routing savings in bps.
 */
import { CONFIG } from '../config.js';
import { analyzeExecutionBook, detectCrossVenueDislocation } from './executionIntelligence.js';
import { fetchGateTickerMap } from '../exchanges/gate.js';
import { fetchOkxTickerMap } from '../exchanges/okx.js';
import { fetchBitgetTickerMap } from '../exchanges/bitget.js';
import { fetchMexcTickerMap } from '../exchanges/mexc.js';

const VENUES = ['gate', 'okx', 'bitget', 'mexc'];

async function fetchJsonSafe(url, timeoutMs = 4500) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

/**
 * Pure multi-venue route evaluator given normalized `{ [venue]: { bids, asks } }` books.
 */
export function evaluateMultiVenueRoute(booksByVenue = {}, {
  symbol = '',
  side = 'BUY',
  pinnedSource = 'gate',
  notionalUsd = 10_000,
  dislocPct = 15,
  excludeVenues = []
} = {}) {
  const excl = new Set((excludeVenues || []).map((v) => String(v).toLowerCase()));
  const normSide = String(side).toUpperCase() === 'SHORT' || String(side).toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
  const analyzed = {};
  const mids = {};

  for (const [venue, bk] of Object.entries(booksByVenue || {})) {
    if (excl.has(String(venue).toLowerCase())) continue;
    if (!bk?.bids?.length || !bk?.asks?.length) continue;
    const info = analyzeExecutionBook(bk.bids, bk.asks, { side: normSide, notionalUsd });
    if (!info.ok || !(info.mid > 0)) continue;
    analyzed[venue] = info;
    mids[venue] = info.mid;
  }

  const disloc = detectCrossVenueDislocation(mids, { warnPct: dislocPct, criticalPct: 35 });
  const outlierSet = new Set((disloc.outliers || []).map((o) => o.venue));
  const cleanVenues = Object.keys(analyzed).filter((v) => !outlierSet.has(v));
  const pool = cleanVenues.length ? cleanVenues : Object.keys(analyzed);

  if (!pool.length) {
    return { ok: false, symbol, side: normSide, pinnedSource, venuesChecked: 0, dislocatedVenues: [...outlierSet] };
  }

  // Pick best single venue by lowest effective 10k cost (spread/2 + impact10kBps)
  const effCost10k = (v) => ((analyzed[v].spreadBps ?? 999) / 2) + (analyzed[v].impact10kBps ?? 999);
  const effCost100k = (v) => ((analyzed[v].spreadBps ?? 999) / 2) + (analyzed[v].impact100kBps ?? 999);
  const bestVenue = [...pool].sort((a, b) => effCost10k(a) - effCost10k(b))[0];
  const best100kVenue = [...pool].sort((a, b) => effCost100k(a) - effCost100k(b))[0];
  const pinnedVenue = analyzed[pinnedSource] ? pinnedSource : pool[0];

  // Proportional-depth split for $100k across clean venues weighted by maxSafeOrder20bpUsd (floor $100)
  const weights = pool.map((v) => Math.max(100, Number(analyzed[v].maxSafeOrder20bpUsd || 0)));
  const wSum = weights.reduce((a, b) => a + b, 0);
  let splitImp100kBps = 0;
  const splitPlan = [];
  for (let i = 0; i < pool.length; i++) {
    const v = pool[i];
    const frac = weights[i] / wSum;
    const clipUsd = 100_000 * frac;
    const bk = booksByVenue[v];
    const subInfo = analyzeExecutionBook(bk.bids, bk.asks, { side: normSide, notionalUsd: clipUsd });
    const imp = subInfo.ok ? Number(subInfo.impactTargetBps ?? subInfo.impact10kBps ?? 0) : Number(analyzed[v].impact100kBps ?? 0);
    splitImp100kBps += frac * imp;
    splitPlan.push({
      venue: v,
      sharePct: Number((frac * 100).toFixed(1)),
      clip100kUsd: Math.round(clipUsd),
      impactBps: Number(imp.toFixed(2)),
      safe20Usd: Number(analyzed[v].maxSafeOrder20bpUsd || 0),
      spreadBps: analyzed[v].spreadBps ?? null,
      band02Usd: Math.round(normSide === 'BUY' ? Number(analyzed[v].askDepth02Usd || 0) : Number(analyzed[v].bidDepth02Usd || 0)),
      mid: analyzed[v].mid,
      limitPostOnlyPrice: analyzed[v].limitPostOnlyPrice
    });
  }
  splitPlan.sort((a, b) => b.sharePct - a.sharePct);

  const pInfo = analyzed[pinnedVenue];
  const bInfo = analyzed[bestVenue];
  const totalSafe20Usd = pool.reduce((s, v) => s + Number(analyzed[v].maxSafeOrder20bpUsd || 0), 0);

  return {
    ok: true,
    symbol,
    side: normSide,
    pinnedSource: pinnedVenue,
    bestVenue,
    best100kVenue,
    switchedVenue: bestVenue !== pinnedVenue,
    venuesChecked: Object.keys(analyzed).length,
    dislocatedVenues: [...outlierSet],
    pinnedSpreadBps: pInfo.spreadBps,
    bestSpreadBps: bInfo.spreadBps,
    savedSpreadBps: Number(((pInfo.spreadBps ?? 0) - (bInfo.spreadBps ?? 0)).toFixed(2)),
    pinnedImp10kBps: pInfo.impact10kBps,
    bestImp10kBps: bInfo.impact10kBps,
    savedImp10kBps: Number(((pInfo.impact10kBps ?? 0) - (bInfo.impact10kBps ?? 0)).toFixed(2)),
    pinnedImp100kBps: pInfo.impact100kBps,
    bestSingleImp100kBps: analyzed[best100kVenue].impact100kBps,
    splitImp100kBps: Number(splitImp100kBps.toFixed(2)),
    saved100kSplitBps: Number(((pInfo.impact100kBps ?? 0) - splitImp100kBps).toFixed(2)),
    pinnedSafe20Usd: pInfo.maxSafeOrder20bpUsd,
    totalSafe20Usd: Math.round(totalSafe20Usd),
    bestMid: bInfo.mid,
    bestBidDepth02Usd: bInfo.bidDepth02Usd ?? null,
    bestAskDepth02Usd: bInfo.askDepth02Usd ?? null,
    bestBidDepth1PctUsd: bInfo.bidDepth1PctUsd ?? null,
    bestAskDepth1PctUsd: bInfo.askDepth1PctUsd ?? null,
    bestLiquidityGrade: bInfo.liquidityGrade ?? null,
    limitPostOnlyPrice: bInfo.limitPostOnlyPrice,
    estLimitSavingsBps: bInfo.estLimitSavingsBps,
    splitPlan
  };
}

async function fetchVenueBook(symbol, venue, scales, limit = 50, timeoutMs = 4500) {
  const base = symbol.replace(/USDT$/, '');
  if (venue === 'gate') {
    const qm = scales.gateQuanto.get(symbol);
    if (!(qm > 0)) return null; // Never silently default contract multiplier to 1!
    const d = await fetchJsonSafe(`${CONFIG.endpoints.gateFuturesBase}/order_book?contract=${base}_USDT&limit=${limit}`, timeoutMs);
    if (!d?.bids?.length || !d?.asks?.length) return null;
    return { bids: d.bids.map((b) => [Number(b.p), Number(b.s) * qm]), asks: d.asks.map((a) => [Number(a.p), Number(a.s) * qm]) };
  }
  if (venue === 'okx') {
    const cv = scales.okxCtVal.get(symbol);
    if (!(cv > 0)) return null; // Never silently default ctVal to 1 (100x+ BTC/PEPE error)!
    const d = await fetchJsonSafe(`${CONFIG.endpoints.okxBase}/market/books?instId=${base}-USDT-SWAP&sz=${limit}`, timeoutMs);
    const b = d?.data?.[0];
    if (!b?.bids?.length || !b?.asks?.length) return null;
    return { bids: b.bids.map((x) => [Number(x[0]), Number(x[1]) * cv]), asks: b.asks.map((x) => [Number(x[0]), Number(x[1]) * cv]) };
  }
  if (venue === 'bitget') {
    const d = await fetchJsonSafe(`${CONFIG.endpoints.bitgetFuturesBase}/merge-depth?symbol=${symbol}&productType=USDT-FUTURES&limit=${limit}`, timeoutMs);
    const dd = d?.data;
    if (!dd?.bids?.length || !dd?.asks?.length) return null;
    return { bids: dd.bids.map((x) => [Number(x[0]), Number(x[1])]), asks: dd.asks.map((x) => [Number(x[0]), Number(x[1])]) };
  }
  if (venue === 'mexc') {
    const cs = scales.mexcSize.get(symbol);
    if (!(cs > 0)) return null; // Never silently default contractSize to 1 (10,000x BTC error)!
    const d = await fetchJsonSafe(`${CONFIG.endpoints.mexcContractBase}/depth/${base}_USDT?limit=${Math.min(20, limit)}`, timeoutMs);
    const dd = d?.data;
    if (!dd?.bids?.length || !dd?.asks?.length) return null;
    return { bids: dd.bids.map((x) => [Number(x[0]), Number(x[1]) * cs]), asks: dd.asks.map((x) => [Number(x[0]), Number(x[1]) * cs]) };
  }
  return null;
}

const medOf = (arr) => {
  const s = arr.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? Number(s[Math.floor(s.length / 2)].toFixed(2)) : null;
};

function summarizeRoutes(routes) {
  const switchedCount = routes.filter((r) => r.switchedVenue).length;
  const dislocExcluded = routes.reduce((s, r) => s + r.dislocatedVenues.length, 0);
  const bestCounts = {};
  for (const r of routes) bestCounts[r.bestVenue] = (bestCounts[r.bestVenue] || 0) + 1;
  return {
    symbolsSampled: routes.length,
    switchedVenueCount: switchedCount,
    switchedVenuePct: routes.length ? Number(((switchedCount / routes.length) * 100).toFixed(1)) : 0,
    dislocatedVenuesExcluded: dislocExcluded,
    bestVenueWins: bestCounts,
    medians: {
      pinnedSpreadBps: medOf(routes.map((r) => r.pinnedSpreadBps)),
      bestSpreadBps: medOf(routes.map((r) => r.bestSpreadBps)),
      savedSpreadBps: medOf(routes.map((r) => r.savedSpreadBps)),
      pinnedImp10kBps: medOf(routes.map((r) => r.pinnedImp10kBps)),
      bestImp10kBps: medOf(routes.map((r) => r.bestImp10kBps)),
      savedImp10kBps: medOf(routes.map((r) => r.savedImp10kBps)),
      pinnedImp100kBps: medOf(routes.map((r) => r.pinnedImp100kBps)),
      bestSingleImp100kBps: medOf(routes.map((r) => r.bestSingleImp100kBps)),
      splitImp100kBps: medOf(routes.map((r) => r.splitImp100kBps)),
      saved100kSplitBps: medOf(routes.map((r) => r.saved100kSplitBps)),
      pinnedSafe20Usd: routes.length ? Math.round(medOf(routes.map((r) => r.pinnedSafe20Usd))) : null,
      totalSafe20Usd: routes.length ? Math.round(medOf(routes.map((r) => r.totalSafe20Usd))) : null
    }
  };
}

/**
 * Fetches verified contract multipliers across Gate, OKX, and MEXC (never defaults silently to 1!).
 */
export async function fetchVerifiedContractScales() {
  const [gRes, oRes, mRes] = await Promise.allSettled([
    fetchGateTickerMap(),
    fetchOkxTickerMap(),
    fetchMexcTickerMap()
  ]);
  const gateQuanto = new Map(), okxCtVal = new Map(), mexcSize = new Map();
  if (gRes.status === 'fulfilled') for (const [s, e] of gRes.value.bySymbol.entries()) if (e.quantoMultiplier > 0) gateQuanto.set(s, e.quantoMultiplier);
  if (oRes.status === 'fulfilled') for (const [s, e] of oRes.value.bySymbol.entries()) if (e.ctVal > 0) okxCtVal.set(s, e.ctVal);
  if (mRes.status === 'fulfilled') for (const [s, e] of mRes.value.bySymbol.entries()) if (e.contractSize > 0) mexcSize.set(s, e.contractSize);
  return { gateQuanto, okxCtVal, mexcSize };
}

/**
 * Benchmarks multi-venue SOR across a list of open `P1` legs (read-only, bounded concurrency).
 * Always computes BOTH `4-venue` and `3-venue exMexc` honesty stats from the exact same L2 fetch!
 */
export async function runSmartOrderRouterBenchmark(legs = [], { maxSymbols = 18, concurrency = 4, excludeVenues = [] } = {}) {
  const [gRes, oRes, bRes, mRes] = await Promise.allSettled([
    fetchGateTickerMap(),
    fetchOkxTickerMap(),
    fetchBitgetTickerMap(),
    fetchMexcTickerMap()
  ]);
  const scales = { gateQuanto: new Map(), okxCtVal: new Map(), mexcSize: new Map() };
  const avail = {
    gate: gRes.status === 'fulfilled' ? gRes.value.bySymbol : new Map(),
    okx: oRes.status === 'fulfilled' ? oRes.value.bySymbol : new Map(),
    bitget: bRes.status === 'fulfilled' ? bRes.value.bySymbol : new Map(),
    mexc: mRes.status === 'fulfilled' ? mRes.value.bySymbol : new Map()
  };
  for (const [s, e] of avail.gate.entries()) if (e.quantoMultiplier > 0) scales.gateQuanto.set(s, e.quantoMultiplier);
  for (const [s, e] of avail.okx.entries()) if (e.ctVal > 0) scales.okxCtVal.set(s, e.ctVal);
  for (const [s, e] of avail.mexc.entries()) if (e.contractSize > 0) scales.mexcSize.set(s, e.contractSize);

  const uniq = new Map();
  for (const l of legs || []) {
    if (!l?.symbol || uniq.has(l.symbol)) continue;
    uniq.set(l.symbol, { symbol: l.symbol, side: l.direction || l.side || 'LONG', pinnedSource: l.source || 'gate', notionalUsd: l.notionalUsd || 10_000 });
    if (uniq.size >= maxSymbols) break;
  }
  const items = [...uniq.values()];
  const routes = [];
  const exMexcRoutes = [];
  let idx = 0;

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const it = items[idx++];
      const booksByVenue = {};
      await Promise.all(VENUES.filter((v) => avail[v].has(it.symbol)).map(async (v) => {
        const bk = await fetchVenueBook(it.symbol, v, scales);
        if (bk) booksByVenue[v] = bk;
      }));
      const r = evaluateMultiVenueRoute(booksByVenue, { ...it, notionalUsd: 10_000, excludeVenues });
      const rEx = evaluateMultiVenueRoute(booksByVenue, { ...it, notionalUsd: 10_000, excludeVenues: [...new Set([...(excludeVenues || []), 'mexc'])] });
      if (r.ok) {
        r.exMexcBestVenue = rEx.ok ? rEx.bestVenue : null;
        r.exMexcRoute = rEx.ok ? {
          ok: true,
          bestVenue: rEx.bestVenue,
          bestMid: rEx.bestMid,
          bestSpreadBps: rEx.bestSpreadBps,
          limitPostOnlyPrice: rEx.limitPostOnlyPrice,
          bestImp10kBps: rEx.bestImp10kBps,
          bestBidDepth02Usd: rEx.bestBidDepth02Usd,
          bestAskDepth02Usd: rEx.bestAskDepth02Usd,
          bestBidDepth1PctUsd: rEx.bestBidDepth1PctUsd,
          bestAskDepth1PctUsd: rEx.bestAskDepth1PctUsd,
          bestLiquidityGrade: rEx.bestLiquidityGrade,
          savedImp10kBps: rEx.savedImp10kBps
        } : null;
        routes.push(r);
      }
      if (rEx.ok) exMexcRoutes.push(rEx);
    }
  }));

  routes.sort((a, b) => b.saved100kSplitBps - a.saved100kSplitBps);
  const fullSum = summarizeRoutes(routes);
  const exMexcSum = summarizeRoutes(exMexcRoutes);

  return {
    ts: new Date().toISOString(),
    mode: 'READ_ONLY_L2_BENCHMARK',
    ...fullSum,
    exMexc: exMexcSum,
    routes
  };
}
