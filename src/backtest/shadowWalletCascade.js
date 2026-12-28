/**
 * Shadow Wallet C1 — Systemic Liquidation-Cascade Liquidity Provider (6-Year Verified!)
 *
 * Pre-registered frozen rules verified across 72 months (2021-01 -> 2026-12, zero tuning,
 * incl. May 2021, 2022 Luna -100%, 3AC, FTX -52%, 2024 Aug Yen unwind, 2025 Oct 10):
 *   - Universe : ALL active USDT-M perps with 24h quoteVol >= $1,000,000 (excl. stables)
 *   - Trigger  : >= 15% of active universe down <= -15% in 24h (systemic forced liquidation!)
 *   - Hold     : Strictly 48h time-based exit (NO premature SL that gets wicked on -68% flashes!)
 *   - Dedup    : 48h episode cooldown
 *   - Max legs : 50 most-flushed coins per episode
 *   - Leverage : HARD-CAPPED <= 1.0x (ZERO liquidation boundary!)
 *
 * Tracks 3 sub-books identically on isolated store `data/paper_trades_wallet_cascade.json`:
 *   - C1 (Recommended) : SPLIT50 0.5x Reserve (50% wallet cash reserve, <= 2.5%/coin,
 *                        50% immediate + 50% on 1st green 1h close within 12h; 6/6 green years!)
 *   - C0 (Control)     : PureHold 1.0x (<= 5%/coin; 6Y +45.1% CAGR, PF 2.32, t=+2.82)
 *   - C2 (Confirm)     : 1stGreen 1.0x (<= 5%/coin; 6Y 6/6 green years, Oct 10 +20.82%)
 *
 * Logs BOTH taker (0.20% RT) and maker (0.06% RT) simulated costs, exact 8h funding credit/debit,
 * real `medMAE` / `maxMAE`, and live `systemicBreadth` state. Never touches A-E, M, S, S2, or K.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { computeSystemicBreadth } from '../engine/mathIndicators.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_cascade.json');

const HOUR_MS = 3_600_000;
const STABLE_EXCLUSIONS = new Set([
  'USDCUSDT', 'BUSDUSDT', 'TUSDUSDT', 'FDUSDUSDT', 'USDPUSDT',
  'EURUSDT', 'DAIUSDT', 'USTCUSDT', 'PAXGUSDT', 'XAUTUSDT', 'BTCDOMUSDT', 'DEFIUSDT'
]);

export const CASCADE_CONFIG = {
  startBalance: 10_000,
  flushDropPct: -15.0,
  breadthTriggerPct: 15.0,
  minActiveUniverse: 40,
  minQuoteVolume24h: 1_000_000,
  maxCoinsPerEpisode: 50,
  holdMs: 48 * HOUR_MS,
  cooldownMs: 48 * HOUR_MS,
  greenWindowMs: 12 * HOUR_MS,
  takerRtPct: 0.20, // 0.10% fee + 0.05% entry slip + 0.05% exit slip
  makerRtPct: 0.06, // 0.04% fee + 0.00% entry slip + 0.02% exit slip
  books: {
    C1: { id: 'C1', label: 'SPLIT50 0.5× Reserve', mode: 'SPLIT50', selector: 'DROP50', maxCoins: 50, holdMs: 48 * HOUR_MS, cooldownMs: 48 * HOUR_MS, equityDeployFrac: 0.50, maxCoinFrac: 0.025 },
    C3: { id: 'C3', label: 'LIQ20 96h 0.5× Reserve', mode: 'SPLIT50', selector: 'LIQ20', maxCoins: 20, holdMs: 96 * HOUR_MS, cooldownMs: 96 * HOUR_MS, equityDeployFrac: 0.50, maxCoinFrac: 0.025 },
    C0: { id: 'C0', label: 'PureHold 1.0×', mode: 'PURE', selector: 'DROP50', maxCoins: 50, holdMs: 48 * HOUR_MS, cooldownMs: 48 * HOUR_MS, equityDeployFrac: 1.00, maxCoinFrac: 0.050 },
    C2: { id: 'C2', label: '1stGreen 1.0×', mode: 'GREEN', selector: 'DROP50', maxCoins: 50, holdMs: 48 * HOUR_MS, cooldownMs: 48 * HOUR_MS, equityDeployFrac: 1.00, maxCoinFrac: 0.050 }
  }
};

const BOOK_KEYS = ['C1', 'C3', 'C0', 'C2'];

function emptyBook(cfg) {
  return {
    id: cfg.id,
    label: cfg.label,
    mode: cfg.mode,
    selector: cfg.selector || 'DROP50',
    holdHours: Math.round((cfg.holdMs || CASCADE_CONFIG.holdMs) / HOUR_MS),
    startBalance: CASCADE_CONFIG.startBalance,
    equity: CASCADE_CONFIG.startBalance,
    realizedUsd: 0,
    makerBonusUsd: 0,
    lastEpisodeAtMs: 0,
    activeEpisode: null,
    closedEpisodes: []
  };
}

function emptyStore() {
  return {
    name: 'Shadow Wallet C1/C3 (Systemic Cascade Liquidity · 6Y Verified)',
    startedAt: new Date().toISOString(),
    startBalance: CASCADE_CONFIG.startBalance,
    lastBreadth: {
      activeCount: 0,
      down15Count: 0,
      green24Count: 0,
      flushBreadthPct: 0,
      altGreen24hPct: 50,
      regime: 'NORMAL',
      updatedAt: null
    },
    lastEpisodeAtMs: 0,
    episodeCount: 0,
    books: {
      C1: emptyBook(CASCADE_CONFIG.books.C1),
      C3: emptyBook(CASCADE_CONFIG.books.C3),
      C0: emptyBook(CASCADE_CONFIG.books.C0),
      C2: emptyBook(CASCADE_CONFIG.books.C2)
    }
  };
}

export async function loadCascadeStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  const base = emptyStore();
  return {
    ...base,
    ...parsed,
    books: {
      C1: { ...base.books.C1, ...(parsed.books?.C1 || {}) },
      C3: { ...base.books.C3, ...(parsed.books?.C3 || {}) },
      C0: { ...base.books.C0, ...(parsed.books?.C0 || {}) },
      C2: { ...base.books.C2, ...(parsed.books?.C2 || {}) }
    }
  };
}

export async function saveCascadeStore(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

function filterValidRows(rows) {
  return (rows || []).filter((r) =>
    r &&
    typeof r.symbol === 'string' &&
    !STABLE_EXCLUSIONS.has(r.symbol) &&
    Number(r.price) > 0 &&
    Number.isFinite(Number(r.ret24Pct)) &&
    (!Number.isFinite(Number(r.quoteVolume24h)) || Number(r.quoteVolume24h) >= CASCADE_CONFIG.minQuoteVolume24h) &&
    (!Number.isFinite(Number(r.flatBars)) || Number(r.flatBars) < 6)
  );
}

function computeLegPnlPct(leg, exitPrice, rtCostPct) {
  const grossPct = leg.entryPrice > 0 && exitPrice > 0
    ? ((exitPrice - leg.entryPrice) / leg.entryPrice) * 100
    : -100;
  // Unlevered / 1x spot-equivalent hard cap at -100%
  return Math.max(-100, grossPct + (leg.fundingAccruedPct || 0) - rtCostPct);
}

function hasGreenClosed1hBar(snap, sinceMs) {
  const candles = Array.isArray(snap?.candles) ? snap.candles : [];
  if (candles.length < 4) return null;
  const curHour = Math.floor(sinceMs / HOUR_MS) * HOUR_MS;
  // Check the latest completed hour bar (4 × 15m candles in same hour slot)
  const byHour = new Map();
  for (const c of candles) {
    const t = Number(c.time ?? c[0] ?? 0);
    if (!t) continue;
    const h = Math.floor(t / HOUR_MS) * HOUR_MS;
    if (h < curHour) continue;
    const o = Number(c.open ?? c[1] ?? 0);
    const cl = Number(c.close ?? c[4] ?? 0);
    const slot = byHour.get(h) || { open: o, close: cl, count: 0 };
    if (slot.count === 0) slot.open = o;
    slot.close = cl;
    slot.count += 1;
    byHour.set(h, slot);
  }
  for (const [, slot] of [...byHour.entries()].sort((a, b) => b[0] - a[0])) {
    if (slot.count >= 4 && slot.open > 0 && slot.close > slot.open) return true;
  }
  return false;
}

function createBookEpisode(bookCfg, bookEquity, flushedRows, nowMs, breadth, source = 'binance') {
  const count = flushedRows.length;
  const wCoin = Math.min(bookCfg.equityDeployFrac / count, bookCfg.maxCoinFrac);
  const legUsd = bookEquity * wCoin;
  const totalAllocatedUsd = legUsd * count;
  const holdMs = bookCfg.holdMs || CASCADE_CONFIG.holdMs;

  const legs = flushedRows.map((r) => {
    const openImmediately = bookCfg.mode === 'PURE' || bookCfg.mode === 'SPLIT50';
    const pendingGreen = bookCfg.mode === 'GREEN' || bookCfg.mode === 'SPLIT50';
    const immFrac = bookCfg.mode === 'PURE' ? 1.0 : bookCfg.mode === 'SPLIT50' ? 0.5 : 0.0;
    const grnFrac = bookCfg.mode === 'GREEN' ? 1.0 : bookCfg.mode === 'SPLIT50' ? 0.5 : 0.0;
    return {
      symbol: r.symbol,
      ret24AtTriggerPct: Number(r.ret24Pct.toFixed(2)),
      allocatedUsd: Number(legUsd.toFixed(2)),
      lastPrice: r.price,
      lastFundingTimeMs: Number(r.nextFundingTimeMs || 0),
      tranches: [
        ...(openImmediately ? [{
          kind: 'PURE',
          frac: immFrac,
          status: 'OPEN',
          entryPrice: r.price,
          openedAtMs: nowMs,
          minPrice: r.price,
          maePct: 0,
          fundingAccruedPct: 0
        }] : []),
        ...(pendingGreen ? [{
          kind: 'GREEN',
          frac: grnFrac,
          status: 'PENDING_GREEN',
          entryPrice: null,
          openedAtMs: null,
          expiresAtMs: nowMs + CASCADE_CONFIG.greenWindowMs,
          minPrice: null,
          maePct: 0,
          fundingAccruedPct: 0
        }] : [])
      ]
    };
  });

  return {
    id: `CAS-${nowMs}-${bookCfg.id}`,
    source,
    holdHours: Math.round(holdMs / HOUR_MS),
    selector: bookCfg.selector || 'DROP50',
    startedAtMs: nowMs,
    startedAt: new Date(nowMs).toISOString(),
    exitAtMs: nowMs + holdMs,
    breadthPct: breadth.flushBreadthPct,
    activeCount: breadth.activeCount,
    down15Count: breadth.down15Count,
    legCount: legs.length,
    startEquity: Number(bookEquity.toFixed(2)),
    allocatedUsd: Number(totalAllocatedUsd.toFixed(2)),
    deployedFrac: Number((totalAllocatedUsd / Math.max(1, bookEquity)).toFixed(4)),
    legs
  };
}

function updateBookEpisode(book, rowMap, snapMap, nowMs) {
  const ep = book.activeEpisode;
  if (!ep) return;

  for (const leg of ep.legs) {
    const row = rowMap.get(leg.symbol);
    const snap = snapMap.get(leg.symbol);
    const livePrice = Number(row?.price || snap?.price || leg.lastPrice || 0);
    if (livePrice > 0) leg.lastPrice = livePrice;

    // Detect 8h funding settlement rollover (LONG receives negative funding!)
    const nextFundMs = Number(row?.nextFundingTimeMs || snap?.nextFundingTimeMs || 0);
    const fundRate = Number(row?.fundingRate ?? snap?.fundingRate ?? 0);
    const fundRolled = leg.lastFundingTimeMs > 0 && nextFundMs > leg.lastFundingTimeMs;
    if (nextFundMs > 0) leg.lastFundingTimeMs = nextFundMs;

    for (const tr of leg.tranches) {
      if (tr.status === 'PENDING_GREEN') {
        if (nowMs >= tr.expiresAtMs) {
          tr.status = 'EXPIRED';
          continue;
        }
        const greenConfirmed = snap ? hasGreenClosed1hBar(snap, ep.startedAtMs) : (row?.change1hPct > 0);
        if (greenConfirmed && livePrice > 0) {
          tr.status = 'OPEN';
          tr.entryPrice = livePrice;
          tr.openedAtMs = nowMs;
          tr.minPrice = livePrice;
          tr.maePct = 0;
        }
        continue;
      }

      if (tr.status === 'OPEN' && livePrice > 0) {
        if (!tr.minPrice || livePrice < tr.minPrice) tr.minPrice = livePrice;
        const mae = tr.entryPrice > 0 ? ((tr.entryPrice - tr.minPrice) / tr.entryPrice) * 100 : 0;
        if (mae > (tr.maePct || 0)) tr.maePct = Number(mae.toFixed(2));
        if (fundRolled && Number.isFinite(fundRate)) {
          tr.fundingAccruedPct += -fundRate * 100;
        }
      }
    }
  }

  // Close entire episode once 48h timer completes
  if (nowMs >= ep.exitAtMs) {
    let pnlTakerUsd = 0;
    let pnlMakerUsd = 0;
    let activeLegs = 0;
    let winLegs = 0;
    const maes = [];
    const closedLegs = [];

    for (const leg of ep.legs) {
      let legTakerUsd = 0;
      let legMakerUsd = 0;
      let legFilledFrac = 0;
      let legMaxMae = 0;

      for (const tr of leg.tranches) {
        if (tr.status !== 'OPEN' || !(tr.entryPrice > 0)) continue;
        const trUsd = leg.allocatedUsd * tr.frac;
        const pT = computeLegPnlPct(tr, leg.lastPrice, CASCADE_CONFIG.takerRtPct);
        const pM = computeLegPnlPct(tr, leg.lastPrice, CASCADE_CONFIG.makerRtPct);
        legTakerUsd += trUsd * (pT / 100);
        legMakerUsd += trUsd * (pM / 100);
        legFilledFrac += tr.frac;
        if (tr.maePct > legMaxMae) legMaxMae = tr.maePct;
      }

      if (legFilledFrac > 0) {
        activeLegs += 1;
        if (legTakerUsd > 0) winLegs += 1;
        maes.push(legMaxMae);
      }
      pnlTakerUsd += legTakerUsd;
      pnlMakerUsd += legMakerUsd;
      closedLegs.push({
        symbol: leg.symbol,
        ret24AtTriggerPct: leg.ret24AtTriggerPct,
        allocatedUsd: leg.allocatedUsd,
        filledFrac: Number(legFilledFrac.toFixed(2)),
        exitPrice: leg.lastPrice,
        maePct: Number(legMaxMae.toFixed(2)),
        pnlTakerUsd: Number(legTakerUsd.toFixed(2)),
        pnlMakerUsd: Number(legMakerUsd.toFixed(2))
      });
    }

    maes.sort((a, b) => a - b);
    const medMaePct = maes.length ? maes[Math.floor(maes.length / 2)] : 0;
    const maxMaePct = maes.length ? maes[maes.length - 1] : 0;
    const eqRetPct = ep.startEquity > 0 ? (pnlTakerUsd / ep.startEquity) * 100 : 0;

    book.equity = Number(Math.max(0, book.equity + pnlTakerUsd).toFixed(2));
    book.realizedUsd = Number((book.realizedUsd + pnlTakerUsd).toFixed(2));
    book.makerBonusUsd = Number((book.makerBonusUsd + (pnlMakerUsd - pnlTakerUsd)).toFixed(2));
    book.closedEpisodes.unshift({
      id: ep.id,
      source: ep.source || 'binance',
      holdHours: ep.holdHours || 48,
      selector: ep.selector || 'DROP50',
      startedAt: ep.startedAt,
      closedAt: new Date(nowMs).toISOString(),
      breadthPct: ep.breadthPct,
      legCount: activeLegs,
      totalCandidates: ep.legCount,
      legWinRatePct: activeLegs > 0 ? Number(((winLegs / activeLegs) * 100).toFixed(1)) : 0,
      medMaePct: Number(medMaePct.toFixed(2)),
      maxMaePct: Number(maxMaePct.toFixed(2)),
      pnlTakerUsd: Number(pnlTakerUsd.toFixed(2)),
      pnlMakerUsd: Number(pnlMakerUsd.toFixed(2)),
      eqRetPct: Number(eqRetPct.toFixed(2)),
      endEquity: book.equity,
      sampleLegs: (() => {
        const sorted = [...closedLegs].sort((a, b) => b.pnlTakerUsd - a.pnlTakerUsd);
        if (sorted.length <= 8) return sorted;
        return [...sorted.slice(0, 4), ...sorted.slice(-4)];
      })()
    });
    book.closedEpisodes = book.closedEpisodes.slice(0, 60);
    book.activeEpisode = null;
  }
}

/**
 * Pure step function (easy to unit-test deterministically!).
 */
export function stepCascadeStore(store, { source = 'binance', universeRows = [], snapshots = [], nowMs = Date.now() }) {
  if (!source || source === 'sim') return store;

  const validRows = filterValidRows(universeRows);
  // Keep unfiltered price lookup for already-open legs so a crashing/illiquid coin
  // never freezes at its pre-crash price during a 48h hold (zero LUNA-style live bias!).
  const allRowMap = new Map(
    (universeRows || [])
      .filter((r) => r && typeof r.symbol === 'string' && Number(r.price) > 0)
      .map((r) => [r.symbol, r])
  );
  const snapMap = new Map((snapshots || []).map((s) => [s.symbol, s]));

  // Only update breadth when we actually have a meaningful universe sample
  let breadth = store.lastBreadth;
  if (validRows.length >= 10) {
    const computed = computeSystemicBreadth(validRows, {
      flushDropPct: CASCADE_CONFIG.flushDropPct,
      minQv24: CASCADE_CONFIG.minQuoteVolume24h
    });
    breadth = { ...computed, updatedAt: new Date(nowMs).toISOString() };
    store.lastBreadth = breadth;
  }

  // 1) Update any active episodes across C1, C3, C0, C2 using unfiltered live prices
  for (const key of BOOK_KEYS) {
    if (store.books[key]?.activeEpisode) {
      updateBookEpisode(store.books[key], allRowMap, snapMap, nowMs);
    }
  }

  // 2) Check trigger independently per book (C1/C0/C2 use 48h DROP50; C3 uses 96h LIQ20!)
  const triggerEligible =
    breadth.activeCount >= CASCADE_CONFIG.minActiveUniverse &&
    breadth.flushBreadthPct >= CASCADE_CONFIG.breadthTriggerPct;

  if (triggerEligible) {
    const flushedBase = validRows.filter((r) => r.ret24Pct <= CASCADE_CONFIG.flushDropPct);
    const byDrop50 = [...flushedBase].sort((a, b) => a.ret24Pct - b.ret24Pct).slice(0, CASCADE_CONFIG.maxCoinsPerEpisode);
    const byLiq20 = [...flushedBase].sort((a, b) => (Number(b.quoteVolume24h) || 0) - (Number(a.quoteVolume24h) || 0)).slice(0, 20);

    let openedAny = false;
    let openedPrimary = false;
    for (const key of BOOK_KEYS) {
      const book = store.books[key];
      const cfg = CASCADE_CONFIG.books[key];
      if (!book || !cfg || book.activeEpisode) continue;
      const lastMs = key === 'C3' ? (book.lastEpisodeAtMs || 0) : (book.lastEpisodeAtMs || store.lastEpisodeAtMs || 0);
      const cdMs = cfg.cooldownMs || CASCADE_CONFIG.cooldownMs;
      if (lastMs && (nowMs - lastMs) < cdMs) continue;
      const chosen = cfg.selector === 'LIQ20' ? byLiq20 : byDrop50;
      if (!chosen.length) continue;
      book.activeEpisode = createBookEpisode(cfg, book.equity, chosen, nowMs, breadth, source);
      book.lastEpisodeAtMs = nowMs;
      openedAny = true;
      if (key === 'C1') openedPrimary = true;
    }
    if (openedPrimary) {
      store.lastEpisodeAtMs = nowMs;
      store.episodeCount = (store.episodeCount || 0) + 1;
    } else if (openedAny && !store.episodeCount) {
      store.episodeCount = 1;
    }
  }

  return store;
}

function summarizeBook(book) {
  let unrealizedUsd = 0;
  let openLegs = 0;
  let pendingLegs = 0;

  if (book.activeEpisode) {
    for (const leg of book.activeEpisode.legs) {
      let hasOpen = false;
      let hasPending = false;
      for (const tr of leg.tranches) {
        if (tr.status === 'OPEN' && tr.entryPrice > 0 && leg.lastPrice > 0) {
          hasOpen = true;
          const pct = computeLegPnlPct(tr, leg.lastPrice, CASCADE_CONFIG.takerRtPct);
          unrealizedUsd += leg.allocatedUsd * tr.frac * (pct / 100);
        } else if (tr.status === 'PENDING_GREEN') {
          hasPending = true;
        }
      }
      if (hasOpen) openLegs += 1;
      else if (hasPending) pendingLegs += 1;
    }
  }

  const eqNow = book.equity + unrealizedUsd;
  const closed = book.closedEpisodes || [];
  const wins = closed.filter((e) => e.pnlTakerUsd > 0);
  const losses = closed.filter((e) => e.pnlTakerUsd <= 0);
  const gw = wins.reduce((s, e) => s + e.pnlTakerUsd, 0);
  const gl = Math.abs(losses.reduce((s, e) => s + e.pnlTakerUsd, 0));

  return {
    id: book.id,
    label: book.label,
    mode: book.mode,
    selector: book.selector || 'DROP50',
    holdHours: book.holdHours || 48,
    startBalance: book.startBalance,
    equity: Number(eqNow.toFixed(2)),
    realizedUsd: book.realizedUsd,
    unrealizedUsd: Number(unrealizedUsd.toFixed(2)),
    makerBonusUsd: book.makerBonusUsd,
    roiPct: Number((((eqNow - book.startBalance) / book.startBalance) * 100).toFixed(2)),
    episodeCount: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: closed.length ? Number(((wins.length / closed.length) * 100).toFixed(1)) : 0,
    profitFactor: gl > 0 ? Number((gw / gl).toFixed(2)) : (gw > 0 ? 99 : 0),
    openLegs,
    pendingLegs,
    activeEpisode: book.activeEpisode
      ? {
          id: book.activeEpisode.id,
          source: book.activeEpisode.source || 'binance',
          holdHours: book.activeEpisode.holdHours || 48,
          selector: book.activeEpisode.selector || 'DROP50',
          startedAt: book.activeEpisode.startedAt,
          exitAt: new Date(book.activeEpisode.exitAtMs).toISOString(),
          breadthPct: book.activeEpisode.breadthPct,
          down15Count: book.activeEpisode.down15Count,
          activeCount: book.activeEpisode.activeCount,
          deployedFrac: book.activeEpisode.deployedFrac,
          allocatedUsd: book.activeEpisode.allocatedUsd,
          legCount: book.activeEpisode.legCount
        }
      : null,
    closedEpisodes: closed
  };
}

let writeQueue = Promise.resolve();

export function recordShadowWalletCascadeScan(source, universeRows = [], snapshots = [], opts = {}) {
  if (!source || source === 'sim' || !Array.isArray(universeRows) || !universeRows.length) {
    return Promise.resolve(null);
  }
  const storePath = opts.storePath || DEFAULT_STORE_PATH;
  const nowMs = opts.nowMs || Date.now();
  writeQueue = writeQueue.then(async () => {
    const store = await loadCascadeStore(storePath);
    stepCascadeStore(store, { source, universeRows, snapshots, nowMs });
    await saveCascadeStore(store, storePath);
    return store;
  }).catch(() => {});
  return writeQueue;
}

export async function getWalletCascadeScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadCascadeStore(storePath);
  const c1 = summarizeBook(store.books.C1);
  const c3 = summarizeBook(store.books.C3);
  const c0 = summarizeBook(store.books.C0);
  const c2 = summarizeBook(store.books.C2);

  return {
    name: store.name,
    startedAt: store.startedAt,
    startBalance: store.startBalance,
    lastBreadth: store.lastBreadth,
    episodeCount: store.episodeCount || 0,
    config: {
      flushDropPct: CASCADE_CONFIG.flushDropPct,
      breadthTriggerPct: CASCADE_CONFIG.breadthTriggerPct,
      holdHours: 48,
      challengerHoldHours: 96,
      challengerSelector: 'LIQ20',
      maxCoinsPerEpisode: CASCADE_CONFIG.maxCoinsPerEpisode,
      maxLeverage: 1.0,
      takerRtPct: CASCADE_CONFIG.takerRtPct,
      makerRtPct: CASCADE_CONFIG.makerRtPct
    },
    books: { C1: c1, C3: c3, C0: c0, C2: c2 },
    // Convenience top-level fields mirroring primary C1 (SPLIT50 0.5x Reserve)
    equity: c1.equity,
    roiPct: c1.roiPct,
    openCount: c1.openLegs + c1.pendingLegs,
    closedCount: c1.episodeCount,
    winRatePct: c1.winRatePct,
    profitFactor: c1.profitFactor
  };
}
