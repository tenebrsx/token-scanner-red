/**
 * Shadow Wallet T1 — Liquid-10 Majors Daily Trend Overlay (6Y Verified Plateau!)
 *
 * Pre-registered frozen rules (2021-2026 gap-free, 28/30 plateau SR > 0.50, ZERO leverage):
 *   - Universe : 10 guaranteed deep-spot majors (BTC, ETH, SOL, BNB, XRP, DOGE, ADA, AVAX, LINK, LTC)
 *   - Signal   : Strictly CLOSED UTC daily close > SMA(50) -> Long, else Cash (0%)
 *   - Sizing   : Per-coin 20d realized-vol target 25% ann., hard-capped at 1.0 (max 10% equity/coin)
 *   - Costs    : 5 bps one-way (10 bps RT) charged on every weight change |target - prev|
 *   - Paired   : Designed to pair 50% with `Wallet C3 (96h LIQ20 0.5×)` (`rho = -0.0207`,
 *                6Y $10k -> $71,377, CAGR +38.9%, MaxDD 19.2%, Calmar 2.02, exSR 1.54, DSR250 85.5%).
 *
 * Isolated store: `data/paper_trades_wallet_trend.json`. Never touches A-E, M, S, S2, K, or C1/C3.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { fetchChartKlines } from '../exchanges/chartKlines.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_trend.json');
const DAY_MS = 86_400_000;

export const TREND_CONFIG = {
  startBalance: 10_000,
  symbols: [
    'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT',
    'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT'
  ],
  smaLen: 50,
  volWindowDays: 20,
  targetVolAnn: 0.25,
  oneWayBps: 5
};

function emptyStore() {
  const positions = {};
  for (const sym of TREND_CONFIG.symbols) {
    positions[sym] = {
      symbol: sym,
      weight: 0, // 0..1 of its 10% slot
      entryRefPrice: 0,
      lastClose: 0,
      livePrice: 0,
      sma50: 0,
      volAnnPct: 0,
      signalLong: false,
      source: null,
      updatedAt: null
    };
  }
  return {
    name: 'Shadow Wallet T1 (Liquid-10 SMA(50) Vol25% · 6Y Verified)',
    startedAt: new Date().toISOString(),
    startBalance: TREND_CONFIG.startBalance,
    equity: TREND_CONFIG.startBalance,
    realizedUsd: 0,
    totalFeesUsd: 0,
    rebalanceCount: 0,
    lastCloseDayMs: 0,
    lastRefreshAt: null,
    positions,
    dailyLog: []
  };
}

export async function loadTrendStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  const base = emptyStore();
  const positions = { ...base.positions };
  for (const sym of TREND_CONFIG.symbols) {
    positions[sym] = { ...base.positions[sym], ...(parsed.positions?.[sym] || {}) };
  }
  return { ...base, ...parsed, positions };
}

export async function saveTrendStore(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

/**
 * Pure closed-form target calculator matching `phase4_gapfree_c3_plus_tsmom_6y.mjs`.
 * `closedCloses` must be oldest -> newest strictly CLOSED UTC daily closes.
 */
export function computeTrendTargetFromCloses(
  closedCloses,
  { smaLen = TREND_CONFIG.smaLen, volWindowDays = TREND_CONFIG.volWindowDays, targetVolAnn = TREND_CONFIG.targetVolAnn } = {}
) {
  const closes = (closedCloses || []).filter((v) => Number.isFinite(v) && v > 0);
  if (closes.length < Math.floor(smaLen * 0.8)) {
    return {
      ready: false,
      lastClose: closes.length ? closes[closes.length - 1] : 0,
      sma50: 0,
      volAnnPct: 0,
      signalLong: false,
      targetWeight: 0
    };
  }
  const win = closes.slice(-smaLen);
  const sma50 = win.reduce((a, v) => a + v, 0) / win.length;
  const lastClose = closes[closes.length - 1];
  const signalLong = lastClose > sma50;

  let volAnn = 0;
  let targetWeight = signalLong ? 1.0 : 0.0;
  const needRet = Math.min(volWindowDays, closes.length - 1);
  if (needRet >= 12) {
    const rs = [];
    for (let i = closes.length - needRet; i < closes.length; i++) {
      rs.push((closes[i] - closes[i - 1]) / closes[i - 1]);
    }
    const mu = rs.reduce((a, v) => a + v, 0) / rs.length;
    const sd = Math.sqrt(rs.reduce((a, v) => a + (v - mu) ** 2, 0) / rs.length);
    volAnn = sd * Math.sqrt(365);
    if (signalLong && volAnn > 0.05) {
      targetWeight = Math.min(1.0, targetVolAnn / volAnn);
    }
  }

  return {
    ready: true,
    lastClose,
    sma50,
    volAnnPct: Number((volAnn * 100).toFixed(2)),
    signalLong,
    targetWeight: Number(targetWeight.toFixed(6))
  };
}

/**
 * Pure step function over daily closed series `{ [sym]: { closedCloses, latestClosedDayMs, livePrice, source } }`.
 */
export function stepTrendStore(store, dataBySym, { nowMs = Date.now() } = {}) {
  const slotFrac = 1 / TREND_CONFIG.symbols.length;
  const feeRate = TREND_CONFIG.oneWayBps / 10_000;
  const iso = new Date(nowMs).toISOString();

  // Determine the latest closed UTC day present across valid symbols
  let newestClosedDay = 0;
  for (const sym of TREND_CONFIG.symbols) {
    const d = Number(dataBySym?.[sym]?.latestClosedDayMs || 0);
    if (d > newestClosedDay) newestClosedDay = d;
  }

  const isInit = !store.lastCloseDayMs;
  const isNewDay = newestClosedDay > store.lastCloseDayMs;
  let dayGrossUsd = 0;
  let dayFeeUsd = 0;
  let changed = false;

  for (const sym of TREND_CONFIG.symbols) {
    const pos = store.positions[sym];
    const row = dataBySym?.[sym];
    if (!row) continue;
    if (Number(row.livePrice) > 0) pos.livePrice = Number(row.livePrice);
    if (row.source) pos.source = row.source;

    const sig = computeTrendTargetFromCloses(row.closedCloses);
    if (!sig.ready) continue;

    if (isInit || isNewDay) {
      // Realize PnL from previous closed day -> new closed day BEFORE rebalancing
      if (isNewDay && pos.weight > 0 && pos.lastClose > 0 && sig.lastClose > 0) {
        const ret = (sig.lastClose - pos.lastClose) / pos.lastClose;
        dayGrossUsd += store.equity * slotFrac * pos.weight * ret;
      }
      const dw = Math.abs(sig.targetWeight - pos.weight);
      if (dw > 1e-6) {
        dayFeeUsd += store.equity * slotFrac * dw * feeRate;
        store.rebalanceCount = (store.rebalanceCount || 0) + 1;
        changed = true;
      }
      pos.weight = sig.targetWeight;
      pos.entryRefPrice = sig.lastClose;
      pos.lastClose = sig.lastClose;
      pos.sma50 = Number(sig.sma50.toFixed(sig.sma50 >= 100 ? 2 : 6));
      pos.volAnnPct = sig.volAnnPct;
      pos.signalLong = sig.signalLong;
      pos.updatedAt = iso;
    } else if (pos.lastClose <= 0) {
      pos.lastClose = sig.lastClose;
      pos.sma50 = Number(sig.sma50.toFixed(sig.sma50 >= 100 ? 2 : 6));
      pos.volAnnPct = sig.volAnnPct;
      pos.signalLong = sig.signalLong;
    }
  }

  if ((isInit || isNewDay) && newestClosedDay > 0) {
    const netUsd = dayGrossUsd - dayFeeUsd;
    store.equity = Number(Math.max(0, store.equity + netUsd).toFixed(2));
    store.realizedUsd = Number(((store.realizedUsd || 0) + netUsd).toFixed(2));
    store.totalFeesUsd = Number(((store.totalFeesUsd || 0) + dayFeeUsd).toFixed(2));
    store.lastCloseDayMs = newestClosedDay;

    const totalExpPct = TREND_CONFIG.symbols.reduce(
      (sum, sym) => sum + (store.positions[sym]?.weight || 0) * slotFrac * 100,
      0
    );
    store.dailyLog.unshift({
      day: new Date(newestClosedDay).toISOString().slice(0, 10),
      equity: store.equity,
      dayPnlUsd: Number(netUsd.toFixed(2)),
      dayFeeUsd: Number(dayFeeUsd.toFixed(2)),
      exposurePct: Number(totalExpPct.toFixed(2)),
      rebalanced: changed
    });
    store.dailyLog = store.dailyLog.slice(0, 120);
  }

  store.lastRefreshAt = iso;
  return store;
}

let writeQueue = Promise.resolve();
let lastFetchAtMs = 0;

export async function refreshShadowWalletTrend({ storePath = DEFAULT_STORE_PATH, force = false, source = 'mexc', nowMs = Date.now() } = {}) {
  if (!force && lastFetchAtMs > 0 && nowMs - lastFetchAtMs < 60_000) {
    return loadTrendStore(storePath);
  }
  lastFetchAtMs = nowMs;

  const dataBySym = {};
  await Promise.all(TREND_CONFIG.symbols.map(async (sym) => {
    try {
      const k = await fetchChartKlines({ symbol: sym, source, interval: '1d', limit: 80 });
      const candles = Array.isArray(k?.candles) ? k.candles : [];
      if (!candles.length) return;
      const closed = candles.filter((c) => Number(c.time) + DAY_MS <= nowMs && Number(c.close) > 0);
      if (!closed.length) return;
      const liveCandle = candles[candles.length - 1];
      dataBySym[sym] = {
        closedCloses: closed.map((c) => Number(c.close)),
        latestClosedDayMs: Math.floor(Number(closed[closed.length - 1].time) / DAY_MS) * DAY_MS,
        livePrice: Number(liveCandle?.close || closed[closed.length - 1].close),
        source: k.source || source
      };
    } catch {
      // Preserve existing state for this symbol cleanly if upstream rate-limits/fails
    }
  }));

  if (!Object.keys(dataBySym).length) return loadTrendStore(storePath);

  writeQueue = writeQueue.then(async () => {
    const store = await loadTrendStore(storePath);
    stepTrendStore(store, dataBySym, { nowMs });
    await saveTrendStore(store, storePath);
    return store;
  }).catch(() => loadTrendStore(storePath));
  return writeQueue;
}

export async function getWalletTrendScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadTrendStore(storePath);
  const slotFrac = 1 / TREND_CONFIG.symbols.length;
  let unrealizedUsd = 0;
  let investedFrac = 0;
  let activeLongs = 0;
  const positionsList = TREND_CONFIG.symbols.map((sym) => {
    const p = store.positions[sym];
    const portfolioWeightPct = (p.weight || 0) * slotFrac * 100;
    const allocatedUsd = store.equity * slotFrac * (p.weight || 0);
    const liveRet = p.weight > 0 && p.lastClose > 0 && p.livePrice > 0
      ? (p.livePrice - p.lastClose) / p.lastClose
      : 0;
    const uUsd = allocatedUsd * liveRet;
    unrealizedUsd += uUsd;
    investedFrac += (p.weight || 0) * slotFrac;
    if (p.weight > 0) activeLongs += 1;
    return {
      ...p,
      portfolioWeightPct: Number(portfolioWeightPct.toFixed(2)),
      allocatedUsd: Number(allocatedUsd.toFixed(2)),
      unrealizedUsd: Number(uUsd.toFixed(2)),
      unrealizedPct: Number((liveRet * 100).toFixed(2))
    };
  });

  const eqNow = store.equity + unrealizedUsd;
  const roiPct = ((eqNow - store.startBalance) / store.startBalance) * 100;
  return {
    name: store.name,
    startedAt: store.startedAt,
    startBalance: store.startBalance,
    equity: Number(eqNow.toFixed(2)),
    realizedUsd: Number((store.realizedUsd || 0).toFixed(2)),
    unrealizedUsd: Number(unrealizedUsd.toFixed(2)),
    totalFeesUsd: Number((store.totalFeesUsd || 0).toFixed(2)),
    roiPct: Number(roiPct.toFixed(2)),
    exposurePct: Number((investedFrac * 100).toFixed(2)),
    idleCashPct: Number(((1 - investedFrac) * 100).toFixed(2)),
    activeLongs,
    rebalanceCount: store.rebalanceCount || 0,
    lastCloseDay: store.lastCloseDayMs ? new Date(store.lastCloseDayMs).toISOString().slice(0, 10) : null,
    lastRefreshAt: store.lastRefreshAt,
    config: TREND_CONFIG,
    positions: positionsList,
    dailyLog: store.dailyLog || []
  };
}
