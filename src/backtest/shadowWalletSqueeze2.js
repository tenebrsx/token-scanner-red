/**
 * Shadow Wallet S2 — Forward-Test Paper Wallet for Optimized 2-Stage `SQUEEZE_5M_10M`
 *
 * Rules (validated across H1 2026 PF 1.81 / blind H2 2025 PF 1.92):
 *   - Stage 1 (WATCHLIST): Closed 5m candle >= +5% ($10M+ 24h quote vol)
 *   - Stage 2 (CHECK at 10m total, fallback check at 15m):
 *       * <= +2% -> IGNORE (faded fakeout)
 *       * > +5% AND funding < 0% AND upperWick <= 20% -> LONG!
 *   - Isolated store: `data/paper_trades_wallet_squeeze2.json`
 *   - Conservative sizing: $1,000 start, 3x lev, max 4 open, 5% equity risk cap
 *   - REAL friction: 0.10% fee RT, 0.05% entry / 0.20% stop slip, exact 8h funding
 *
 * API efficiency: only fetches closed 5m klines for coins that are already armed,
 * open in S2, or moved >= +3.5% on the latest 15m candle (~0–2 calls per cycle!).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import {
  SQUEEZE_5M_10M_DEFAULTS,
  evaluateSqueeze5m10mStep
} from '../engine/strategies/squeeze5m10m.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_squeeze2.json');

const START_BALANCE = 1000;
const LEVERAGE = 3;
const MAX_POS = 4;
const RISK_CAP_PCT = 5.0;
const FEE_RT_PCT = 0.10;
const ENTRY_SLIP_PCT = 0.05;
const STOP_SLIP_PCT = 0.20;
const MAINT_MARGIN_PCT = 0.5;
const FETCH_TTL_MS = 45_000;

const kline5mCache = new Map();

function fmt(n) {
  return Number.isFinite(n) && n > 0 ? Number(n.toPrecision(6)) : null;
}

function emptyStore() {
  return {
    name: 'Shadow Wallet S2 (SQUEEZE_5M_10M)',
    startedAt: new Date().toISOString(),
    startBalance: START_BALANCE,
    watchlist: {},
    openTrades: [],
    closedTrades: [],
    sigCooldowns: {},
    armedCount: 0,
    ignoredFadeCount: 0,
    ignoredRejectCount: 0,
    liqCount: 0
  };
}

export async function loadWalletSqueeze2Store(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  return {
    ...emptyStore(),
    ...parsed,
    watchlist: parsed.watchlist && typeof parsed.watchlist === 'object' ? parsed.watchlist : {},
    openTrades: Array.isArray(parsed.openTrades) ? parsed.openTrades : [],
    closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
    sigCooldowns: parsed.sigCooldowns || {}
  };
}

export async function saveWalletSqueeze2Store(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

async function fetchClosed5mBars(source, symbol) {
  const key = `${source}:${symbol}`;
  const cached = kline5mCache.get(key);
  if (cached && Date.now() - cached.at < FETCH_TTL_MS) return cached.bars;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const now = Date.now();
    let bars = [];
    if (String(source).toLowerCase().includes('mexc')) {
      const mexcSym = symbol.replace(/USDT$/, '_USDT');
      const endSec = Math.floor(now / 1000);
      const startSec = endSec - 10 * 300;
      const res = await fetch(`${CONFIG.endpoints.mexcContractBase}/kline/${mexcSym}?interval=Min5&start=${startSec}&end=${endSec}`, { signal: controller.signal });
      if (!res.ok) return null;
      const raw = await res.json();
      const d = raw?.data;
      if (!d?.close?.length) return null;
      for (let i = 0; i < d.close.length; i++) {
        const ts = Number(d.time[i]) * 1000;
        if (ts + 300_000 > now) continue; // strictly closed 5m bars only
        bars.push({
          time: ts,
          open: Number(d.open[i]),
          high: Number(d.high[i]),
          low: Number(d.low[i]),
          close: Number(d.close[i]),
          volume: Number(d.vol[i])
        });
      }
    } else {
      const res = await fetch(`${CONFIG.endpoints.binanceFuturesBase}/klines?symbol=${symbol}&interval=5m&limit=10`, { signal: controller.signal });
      if (!res.ok) return null;
      const raw = await res.json();
      if (!Array.isArray(raw)) return null;
      for (const k of raw) {
        const closeTime = Number(k[6] || 0);
        if (closeTime > now) continue; // strictly closed 5m bars only
        bars.push({
          time: Number(k[0]),
          open: Number(k[1]),
          high: Number(k[2]),
          low: Number(k[3]),
          close: Number(k[4]),
          volume: Number(k[5])
        });
      }
    }
    if (!bars.length) return null;
    kline5mCache.set(key, { at: Date.now(), bars });
    return bars;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function calcEquity(store) {
  const realized = store.closedTrades.reduce((s, t) => s + (t.pnlUsd || 0), 0);
  const unrealized = store.openTrades.reduce((s, t) => s + (t.unrealizedUsd || 0), 0);
  return { realized, unrealized, equity: Math.max(0, START_BALANCE + realized + unrealized) };
}

/**
 * Pure trade grading helper (exported for unit tests).
 */
export function gradeOpenTradesSqueeze2(store, snapBySym, { nowMs = Date.now() } = {}) {
  const stillOpen = [];
  for (const t of store.openTrades) {
    const s = snapBySym.get(t.symbol);
    if (!s || !(s.price > 0)) {
      stillOpen.push(t);
      continue;
    }
    const price = s.price;
    t.lastPrice = fmt(price);
    t.lastSeenAt = new Date(nowMs).toISOString();

    // Funding settlement credit/debit (LONG receives negative, pays positive)
    const nextFundMs = s.nextFundingTimeMs || 0;
    if (nextFundMs && t.lastFundingCheckMs && nextFundMs > t.lastFundingCheckMs) {
      const ratePct = (s.fundingRate || 0) * 100;
      t.fundingPnlPct = Number(((t.fundingPnlPct || 0) - ratePct * (t.tp1Filled ? 0.5 : 1.0)).toFixed(4));
      t.lastFundingCheckMs = nextFundMs;
    } else if (!t.lastFundingCheckMs && nextFundMs) {
      t.lastFundingCheckMs = nextFundMs;
    }

    const elapsed = nowMs - t.openedAtMs;
    let exitPrice = null;
    let exitReason = null;

    if (price <= t.liqPrice) {
      exitPrice = t.liqPrice;
      exitReason = 'LIQ';
      store.liqCount++;
    } else if (price <= t.stopLoss) {
      exitPrice = t.stopLoss * (1 - STOP_SLIP_PCT / 100);
      exitReason = t.tp1Filled ? 'BE' : 'SL';
    } else if (price >= t.tp2) {
      exitPrice = t.tp2;
      exitReason = 'TP2';
    } else if (!t.tp1Filled && price >= t.tp1) {
      t.tp1Filled = true;
      t.stopLoss = t.entryPrice;
    } else if (elapsed >= SQUEEZE_5M_10M_DEFAULTS.maxHoldMs) {
      exitPrice = price * (1 - ENTRY_SLIP_PCT / 100);
      exitReason = 'TIME';
    }

    if (exitPrice !== null) {
      const grossPct = t.tp1Filled
        ? ((t.tp1 - t.entryPrice) / t.entryPrice) * 100 * 0.5 + ((exitPrice - t.entryPrice) / t.entryPrice) * 100 * 0.5
        : ((exitPrice - t.entryPrice) / t.entryPrice) * 100;
      const netPct = grossPct + (t.fundingPnlPct || 0) - FEE_RT_PCT;
      const pnlUsd = exitReason === 'LIQ'
        ? -t.marginUsd
        : Number((t.notionalUsd * (netPct / 100)).toFixed(2));
      store.closedTrades.push({
        ...t,
        closedAt: new Date(nowMs).toISOString(),
        closedAtMs: nowMs,
        exitPrice: fmt(exitPrice),
        exitReason,
        pnlPct: Number(netPct.toFixed(2)),
        pnlUsd
      });
    } else {
      const uPct = t.tp1Filled
        ? ((t.tp1 - t.entryPrice) / t.entryPrice) * 100 * 0.5 + ((price - t.entryPrice) / t.entryPrice) * 100 * 0.5
        : ((price - t.entryPrice) / t.entryPrice) * 100;
      t.unrealizedUsd = Number((t.notionalUsd * ((uPct + (t.fundingPnlPct || 0)) / 100)).toFixed(2));
      stillOpen.push(t);
    }
  }
  store.openTrades = stillOpen;
}

/**
 * Processes a live scan cycle into Shadow Wallet S2 (accepts optional `bars5mBySym` for tests).
 */
export async function recordShadowWalletSqueeze2Scan(
  source,
  snapshots,
  { storePath = DEFAULT_STORE_PATH, nowMs = Date.now(), bars5mBySym = null } = {}
) {
  if (!Array.isArray(snapshots) || !snapshots.length || source === 'sim') return null;
  const store = await loadWalletSqueeze2Store(storePath);
  const snapBySym = new Map();
  for (const s of snapshots) if (s?.symbol && s?.price > 0) snapBySym.set(s.symbol, s);

  // 1. Grade open trades
  gradeOpenTradesSqueeze2(store, snapBySym, { nowMs });

  // 2. Pick symbols worth checking on 5m (already armed OR moved >= +3.5% in recent 15m)
  const checkSyms = [];
  for (const s of snapshots) {
    if (!s?.symbol || !(s.price > 0)) continue;
    if (store.watchlist[s.symbol]) {
      checkSyms.push(s);
      continue;
    }
    if (store.openTrades.some((t) => t.symbol === s.symbol)) continue;
    if ((store.sigCooldowns[s.symbol] || 0) > nowMs) continue;
    if ((s.quoteVolume24h || 0) < SQUEEZE_5M_10M_DEFAULTS.minQuoteVol24h) continue;
    const c = s.candles || [];
    const last = c.at(-1);
    const prev = c.at(-2);
    const rLast = last?.open > 0 ? ((last.close - last.open) / last.open) * 100 : 0;
    const rPrev = prev?.open > 0 ? ((prev.close - prev.open) / prev.open) * 100 : 0;
    const rngLast = last?.open > 0 ? ((last.high - last.low) / last.open) * 100 : 0;
    if (Math.max(rLast, rPrev, rngLast) >= 3.5) {
      checkSyms.push(s);
    }
  }

  // 3. Evaluate 2-stage 5m -> 10m/15m rule
  for (const s of checkSyms.slice(0, 8)) {
    const bars5m = bars5mBySym
      ? bars5mBySym.get(s.symbol)
      : await fetchClosed5mBars(source, s.symbol);
    if (!bars5m?.length) continue;

    const step = evaluateSqueeze5m10mStep({
      bars5m,
      quoteVolume24h: s.quoteVolume24h || 0,
      fundingRate: s.fundingRate || 0,
      currentArm: store.watchlist[s.symbol] || null,
      cooldownUntilMs: store.sigCooldowns[s.symbol] || 0,
      nowMs
    });

    if (step.action === 'ARM') {
      store.watchlist[s.symbol] = { symbol: s.symbol, exchange: s.exchange || source.toUpperCase(), source, ...step.arm };
      store.armedCount++;
    } else if (step.action === 'UPDATE' && step.arm) {
      store.watchlist[s.symbol] = { symbol: s.symbol, exchange: s.exchange || source.toUpperCase(), source, ...step.arm };
    } else if (step.action === 'IGNORE_FADE') {
      delete store.watchlist[s.symbol];
      store.ignoredFadeCount++;
    } else if (step.action === 'IGNORE_EXPIRED') {
      delete store.watchlist[s.symbol];
      store.ignoredRejectCount++;
    } else if (step.action === 'CONFIRM_LONG' && step.signal) {
      delete store.watchlist[s.symbol];
      if (store.openTrades.length >= MAX_POS) continue;
      if (store.openTrades.some((t) => t.symbol === s.symbol)) continue;

      const { equity } = calcEquity(store);
      if (equity < 100) continue;
      const sig = step.signal;
      const fillPrice = fmt(s.price * (1 + ENTRY_SLIP_PCT / 100));
      const sl = fmt(fillPrice * (1 - SQUEEZE_5M_10M_DEFAULTS.slPct / 100));
      const tp1 = fmt(fillPrice * (1 + SQUEEZE_5M_10M_DEFAULTS.tp1Pct / 100));
      const tp2 = fmt(fillPrice * (1 + SQUEEZE_5M_10M_DEFAULTS.tp2Pct / 100));
      const liqPrice = fmt(fillPrice * (1 - 1 / LEVERAGE + MAINT_MARGIN_PCT / 100));
      const riskUsd = equity * (RISK_CAP_PCT / 100);
      const slFrac = SQUEEZE_5M_10M_DEFAULTS.slPct / 100;
      const margin = Number(Math.min(equity * 0.25, riskUsd / (slFrac * LEVERAGE)).toFixed(2));

      store.openTrades.push({
        symbol: s.symbol,
        exchange: s.exchange || source.toUpperCase(),
        source,
        openedAt: new Date(nowMs).toISOString(),
        openedAtMs: nowMs,
        direction: 'LONG',
        state: `SQUEEZE_5M_${sig.windowMin}M`,
        windowMin: sig.windowMin,
        armRet5mPct: sig.armRet5mPct,
        totalRetPct: sig.totalRetPct,
        upperWickPct: sig.upperWickPct,
        fundingPct: sig.fundingPct,
        spotCvdSlope: s.spotCvdSlope ?? null,
        perpCvdSlope: s.perpCvdSlope ?? null,
        signalPrice: fmt(s.price),
        entryPrice: fillPrice,
        lastPrice: fillPrice,
        stopLoss: sl,
        tp1,
        tp2,
        liqPrice,
        tp1Filled: false,
        fundingPnlPct: 0,
        lastFundingCheckMs: s.nextFundingTimeMs || 0,
        marginUsd: margin,
        notionalUsd: Number((margin * LEVERAGE).toFixed(2)),
        unrealizedUsd: 0
      });
      store.sigCooldowns[s.symbol] = nowMs + SQUEEZE_5M_10M_DEFAULTS.cooldownMs;
    }
  }

  // Also clean up any expired watchlist entries whose symbols dropped out of the scan
  for (const [sym, arm] of Object.entries(store.watchlist)) {
    if (nowMs - arm.armCloseMs > SQUEEZE_5M_10M_DEFAULTS.armExpiryMs) {
      delete store.watchlist[sym];
      store.ignoredRejectCount++;
    }
  }

  await saveWalletSqueeze2Store(store, storePath);
  return store;
}

export async function getWalletSqueeze2Scorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadWalletSqueeze2Store(storePath);
  const { realized, unrealized, equity } = calcEquity(store);
  const closed = store.closedTrades;
  const wins = closed.filter((t) => t.pnlUsd > 0);
  const losses = closed.filter((t) => t.pnlUsd <= 0);
  const grossW = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const grossL = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));

  return {
    name: store.name,
    startedAt: store.startedAt,
    startBalance: START_BALANCE,
    equity: Number(equity.toFixed(2)),
    roiPct: Number((((equity - START_BALANCE) / START_BALANCE) * 100).toFixed(2)),
    realizedUsd: Number(realized.toFixed(2)),
    unrealizedUsd: Number(unrealized.toFixed(2)),
    totalTrades: closed.length,
    openCount: store.openTrades.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: closed.length ? Number(((wins.length / closed.length) * 100).toFixed(1)) : 0,
    profitFactor: grossL > 0 ? Number((grossW / grossL).toFixed(2)) : (grossW > 0 ? 99 : 0),
    armedCount: store.armedCount,
    ignoredFadeCount: store.ignoredFadeCount,
    ignoredRejectCount: store.ignoredRejectCount,
    liqCount: store.liqCount,
    watchlistEntries: Object.values(store.watchlist || {}).sort((a, b) => (b.armBarTs || 0) - (a.armBarTs || 0)),
    openTrades: store.openTrades,
    recentClosed: closed.slice(-20).reverse()
  };
}
