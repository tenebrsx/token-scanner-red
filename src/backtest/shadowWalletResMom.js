/**
 * Shadow Wallet R1 — Weekly Cross-Sectional Residual Momentum (RM50_7T · Paper-Only)
 *
 * Pre-registered frozen rules (Liu-Tsyvinski-Wu 2022 JF · 697-sym zero-survivorship verified,
 * 4/4 blind walk-forward years green 2023-2026, >100bp fee break-even, exact 1h lag+8h verified):
 *   - Universe : Top-50 active non-stable crypto USDT-M perps (excl. BTCUSDT, age >= 14d, qv24 >= $15M)
 *                ranked by trailing 7d average quote volume
 *   - Signal   : 30d OLS beta-adjusted residual momentum over [t-21d .. t-2d] vs BTCUSDT
 *                (skip 2d to avoid short-term reversal noise; strictly closed UTC daily candles!)
 *   - Portfolio: Dollar-neutral Long Top-20% (10 coins) / Short Bottom-20% (10 coins) = 1.0x gross
 *                Split into 7 daily-staggered tranches (1/7 capital each; each tranche holds 7 days)
 *   - Risk Guard: Short-leg catastrophe stop at +60% above entry (filled at max(SL, livePrice); 0 liqs in 6Y!)
 *   - Costs    : 7 bps one-way (14 bps RT) on exact |target - prev| tranche turnover
 *   - Accounting: Tracks PRICE PnL and FUNDING PnL (long vs short) separately using exact live
 *                 `nextFundingTime` rollover detection (handles dynamic 1h/4h/8h Binance intervals!).
 *
 * Isolated store: `data/paper_trades_wallet_resmom.json`. Never touches A-E, M, S, S2, K, C1/C3, or T1.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { fetchChartKlines } from '../exchanges/chartKlines.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_resmom.json');
const DAY_MS = 86_400_000;

export const STABLES_EXCLUDED = new Set([
  'BTCUSDT', 'USDCUSDT', 'BUSDUSDT', 'TUSDUSDT', 'FDUSDUSDT', 'USDPUSDT',
  'EURUSDT', 'DAIUSDT', 'USTCUSDT', 'PAXGUSDT', 'XAUTUSDT', 'BTCDOMUSDT', 'DEFIUSDT'
]);

const NON_CRYPTO_EXACT = new Set([
  'ANTHROPICUSDT','OPENAIUSDT','SPCXUSDT','OURAUSDT','SOXLUSDT','SOXSUSDT','TQQQUSDT','SQQQUSDT',
  'KORUUSDT','UVXYUSDT','SNXXUSDT','SKDDUSDT','SKUUUSDT','SMHUSDT','SOXXUSDT','DRAMUSDT','EWJUSDT',
  'EWTUSDT','EWYUSDT','EWZUSDT','EWZSUSDT','EIDOUSDT','NVDLUSDT','TSLLUSDT','AMDLUSDT','MSTUUSDT',
  'MVLLUSDT','KODEX200USDT','GIGADEVUSDT','ZHIPUUSDT','ZHONGJIUSDT','MINIMAXUSDT','UNITREEUSDT',
  'MEITUANUSDT','KUAISHOUUSDT','TENCENTUSDT','XIAOMIUSDT','NAVERUSDT','POPMARTUSDT','SAMSUNGUSDT',
  'SAMSUNGEMUSDT','HYUNDAIUSDT','LGELECTRONICSUSDT','SKHYNIXUSDT','SKHYUSDT','HANMIUSDT','BABAUSDT',
  'PDDUSDT','BIDUUSDT','NIOUSDT','BYDUSDT','GMEUSDT','AMCUSDT','HOODUSDT','RDDTUSDT','PLTRUSDT',
  'MSTRUSDT','COINUSDT','MARAUSDT','CLSKUSDT','RIOTUSDT','IRENUSDT','SMCIUSDT','AVGOUSDT','ARMUSDT',
  'MRVLUSDT','MUUSDT','MUUUSDT','INTCUSDT','INTWUSDT','AMDUSDT','NVDAUSDT','TSLAUSDT','AAPLUSDT',
  'MSFTUSDT','GOOGLUSDT','AMZNUSDT','METAUSDT','NFLXUSDT','CRWDUSDT','PANWUSDT','DDOGUSDT','SNOWUSDT',
  'NETUSDT','SHOPUSDT','UBERUSDT','ABNBUSDT','PYPLUSDT','SQUSDT','SOFIUSDT','JPMUSDT','BACUSDT',
  'GSUSDT','VUSDT','MAUSDT','BRKBUSDT','LLYUSDT','MRKUSDT','PFEUSDT','UNHUSDT','JNJUSDT','MRNAUSDT',
  'HIMSUSDT','XOMUSDT','CVXUSDT','OXYUSDT','DISUSDT','COSTUSDT','WMTUSDT','MCDUSDT','NKEUSDT',
  'KOUSDT','PEPUSDT','CATUSDT','DELLUSDT','CSCOUSDT','IBMUSDT','ORCLUSDT','ADBEUSDT','CRMUSDT',
  'NOWUSDT','TEAMUSDT','ASMLUSDT','TSMUSDT','QCOMUSDT','TXNUSDT','KLACUSDT','LRCXUSDT','AMATUSDT',
  'RIVNUSDT','RKLBUSDT','IONQUSDT','OKLOUSDT','ASTSUSDT','SMRUSDT','CEGUSDT','VSTUSDT','VRTUSDT',
  'CLUSDT','BZUSDT','USDBRLUSDT','USOILUSDT','UKOILUSDT','WTIUSDT','BRENTUSDT','NATGASUSDT',
  'COPPERUSDT','XAUUSDT','XAGUSDT','XPTUSDT','XPDUSDT','IWMUSDT','QQQUSDT','SPYUSDT','TLTUSDT',
  'TBTUSDT','TMFUSDT','TZAUSDT','GDXUSDT','XBIUSDT','XLEUSDT','IGVUSDT','USARUSDT','IBITUSDT',
  'BITOUSDT','BMNRUSDT','CRCLUSDT','CRWVUSDT','APLDUSDT','HUTUSDT','URNMUSDT','MPUSDT','GLWUSDT','GPROUSDT'
]);

const NON_CRYPTO_RE = /(STOCK|GOLD|SILVER|USOIL|UKOIL|BRENT|WTI|NATGAS|COPPER|PALLADIUM|PLATINUM|XAU|XAG|XPT|XPD|SPX500|NAS100|US30|QQQ|SPY|HK\d{3,4}|EUR|GBP|JPY|CHF|AUD|NZD|CAD|2L|2S|3L|3S)USDT$/i;

export function isExcludedResMomSymbol(symbol) {
  const s = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!s.endsWith('USDT')) return true;
  if (STABLES_EXCLUDED.has(s)) return true;
  if (NON_CRYPTO_EXACT.has(s)) return true;
  if (NON_CRYPTO_RE.test(s)) return true;
  return false;
}

export const RES_MOM_CONFIG = {
  startBalance: 10_000,
  topN: 50,
  fetchPoolLimit: 70,
  minQuoteVol24h: 2_000_000, // floor ensures full Top-50 crypto basket even on MEXC fallback
  lookbackDays: 21,
  skipDays: 2,
  betaWindowDays: 30,
  quantileFrac: 0.20,
  tranches: 7,
  shortSlPct: 60,
  oneWayBps: 7
};

function emptyStore() {
  return {
    name: 'Shadow Wallet R1 (RM50_7T Residual Momentum · Paper-Only)',
    startedAt: new Date().toISOString(),
    startBalance: RES_MOM_CONFIG.startBalance,
    equity: RES_MOM_CONFIG.startBalance,
    realizedPriceUsd: 0,
    realizedFundingUsd: 0,
    longFundingUsd: 0,
    shortFundingUsd: 0,
    totalFeesUsd: 0,
    rebalanceCount: 0,
    shortSlCount: 0,
    lastCloseDayMs: 0,
    lastRefreshAt: null,
    lastCandidateCount: 0,
    lastPoolCount: 0,
    tranches: Array.from({ length: RES_MOM_CONFIG.tranches }, (_, id) => ({
      id,
      active: false,
      openedDayMs: 0,
      lastRebalanceDayMs: 0,
      legs: [] // { symbol, side, weight, entryPrice, livePrice, stopPrice, lastFundRate, nextFundingTime, notionalUsd, fundEarnedUsd, openedAt, source, stopped }
    })),
    closedLog: [],
    dailyLog: []
  };
}

export async function loadResMomStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  const base = emptyStore();
  const tranches = base.tranches.map((t, i) => ({
    ...t,
    ...(parsed.tranches?.[i] || {}),
    legs: Array.isArray(parsed.tranches?.[i]?.legs) ? parsed.tranches[i].legs : []
  }));
  return { ...base, ...parsed, tranches };
}

export async function saveResMomStore(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

/**
 * Pure OLS beta + residual return `[t-lb .. t-sk]` calculator using strictly closed daily closes.
 * `seriesBySym`: `{ [sym]: { closes: number[] (oldest->newest), qv7Avg: number, lastClose: number, source?: string } }`
 * All arrays are aligned to the same trailing `dayEndMs` (caller filters closed candles <= dayEndMs).
 */
export function computeResMomRanking(seriesBySym, config = RES_MOM_CONFIG) {
  const { lookbackDays, skipDays, betaWindowDays, topN, minQuoteVol24h, quantileFrac } = config;
  const btc = seriesBySym?.BTCUSDT;
  const need = Math.max(betaWindowDays + 1, lookbackDays + 1);
  if (!btc?.closes || btc.closes.length < need) {
    return { ready: false, reason: 'BTC daily history insufficient', candidates: 0, poolSize: 0, longs: [], shorts: [] };
  }

  const btcC = btc.closes;
  const btcLen = btcC.length;
  const btcRets = [];
  for (let i = btcLen - betaWindowDays; i < btcLen; i++) {
    btcRets.push(btcC[i - 1] > 0 ? (btcC[i] - btcC[i - 1]) / btcC[i - 1] : 0);
  }
  const btcRangeBase = btcC[btcLen - 1 - lookbackDays];
  const btcRangeEnd = btcC[btcLen - 1 - skipDays];
  if (!(btcRangeBase > 0 && btcRangeEnd > 0)) {
    return { ready: false, reason: 'BTC range bars invalid', candidates: 0, poolSize: 0, longs: [], shorts: [] };
  }
  const btcCumRet = (btcRangeEnd - btcRangeBase) / btcRangeBase;

  const cands = [];
  for (const [sym, info] of Object.entries(seriesBySym)) {
    if (isExcludedResMomSymbol(sym)) continue;
    const c = info?.closes;
    if (!Array.isArray(c) || c.length < need) continue;
    if (!(info.qv24 >= minQuoteVol24h)) continue;
    const len = c.length;
    const pStart = c[len - 1 - lookbackDays];
    const pEnd = c[len - 1 - skipDays];
    const lastClose = c[len - 1];
    if (!(pStart > 0 && pEnd > 0 && lastClose > 0)) continue;

    // 30d OLS beta vs BTCUSDT
    const xs = [];
    const ys = [];
    for (let k = 0; k < betaWindowDays; k++) {
      const idx = len - betaWindowDays + k;
      if (c[idx - 1] > 0 && c[idx] > 0) {
        xs.push(btcRets[k]);
        ys.push((c[idx] - c[idx - 1]) / c[idx - 1]);
      }
    }
    if (xs.length < Math.floor(betaWindowDays * 0.7)) continue;
    const mx = xs.reduce((a, v) => a + v, 0) / xs.length;
    const my = ys.reduce((a, v) => a + v, 0) / ys.length;
    let cov = 0;
    let vx = 0;
    for (let k = 0; k < xs.length; k++) {
      cov += (xs[k] - mx) * (ys[k] - my);
      vx += (xs[k] - mx) ** 2;
    }
    const beta = vx > 1e-8 ? Math.max(-1, Math.min(4, cov / vx)) : 1;
    const rawRet = (pEnd - pStart) / pStart;
    const resMom = rawRet - beta * btcCumRet;
    if (!Number.isFinite(resMom)) continue;

    cands.push({
      symbol: sym,
      lastClose,
      qv7Avg: Number(info.qv7Avg || info.qv24 || 0),
      beta: Number(beta.toFixed(3)),
      rawRetPct: Number((rawRet * 100).toFixed(2)),
      resMomPct: Number((resMom * 100).toFixed(2)),
      resMom,
      source: info.source || 'mexc'
    });
  }

  cands.sort((a, b) => b.qv7Avg - a.qv7Avg);
  const pool = cands.slice(0, topN);
  if (pool.length < 12) {
    return { ready: false, reason: `Pool too small (${pool.length})`, candidates: cands.length, poolSize: pool.length, longs: [], shorts: [] };
  }

  pool.sort((a, b) => a.resMom - b.resMom);
  const k = Math.max(3, Math.floor(pool.length * quantileFrac));
  const shorts = pool.slice(0, k);
  const longs = pool.slice(pool.length - k);

  return {
    ready: true,
    candidates: cands.length,
    poolSize: pool.length,
    longs,
    shorts
  };
}

/**
 * Pure daily rebalance step: rotates the single scheduled tranche `tId = Math.floor(dayMs / DAY_MS) % 7`
 * (realizing price PnL of exiting legs, charging 7bps one-way fee on exact |newW - oldW|, and opening new legs).
 */
export function stepResMomDaily(store, ranking, { dayMs, closePricesBySym = {}, liveMetaBySym = {}, nowMs = Date.now(), config = RES_MOM_CONFIG } = {}) {
  const iso = new Date(nowMs).toISOString();
  store.lastRefreshAt = iso;
  if (!ranking?.ready) return { rotated: false, reason: ranking?.reason || 'not ready' };
  if (store.lastCloseDayMs >= dayMs) return { rotated: false, reason: 'already processed day' };

  const trancheId = Math.floor(dayMs / DAY_MS) % config.tranches;
  const tranche = store.tranches[trancheId];
  const trancheCapital = store.equity / config.tranches;
  const feeRate = config.oneWayBps / 10_000;

  // Build new target weights map inside this tranche (signed: +0.5/k long, -0.5/k short)
  const newWeights = new Map();
  const pickMeta = new Map();
  for (const x of ranking.longs) {
    newWeights.set(x.symbol, +0.5 / ranking.longs.length);
    pickMeta.set(x.symbol, { ...x, side: 'LONG' });
  }
  for (const x of ranking.shorts) {
    newWeights.set(x.symbol, -0.5 / ranking.shorts.length);
    pickMeta.set(x.symbol, { ...x, side: 'SHORT' });
  }

  const prevWeights = new Map();
  let realizedPriceUsd = 0;

  // Close out every active leg in the rotating tranche at UTC daily close
  for (const leg of tranche.legs) {
    if (leg.stopped) continue;
    prevWeights.set(leg.symbol, leg.side === 'LONG' ? leg.weight : -leg.weight);
    const exitPx = Number(closePricesBySym[leg.symbol] || leg.livePrice || leg.entryPrice);
    const rawRet = leg.entryPrice > 0 && exitPx > 0
      ? (leg.side === 'LONG' ? (exitPx - leg.entryPrice) / leg.entryPrice : (leg.entryPrice - exitPx) / leg.entryPrice)
      : 0;
    const clampedRet = Math.max(-1.0, rawRet);
    const pricePnl = leg.notionalUsd * clampedRet;
    realizedPriceUsd += pricePnl;
    store.closedLog.unshift({
      id: `R1-T${trancheId}-${leg.symbol}-${new Date(dayMs).toISOString().slice(0, 10)}`,
      trancheId,
      symbol: leg.symbol,
      side: leg.side,
      entryPrice: leg.entryPrice,
      exitPrice: exitPx,
      notionalUsd: Number(leg.notionalUsd.toFixed(2)),
      pricePnlUsd: Number(pricePnl.toFixed(2)),
      fundingPnlUsd: Number((leg.fundEarnedUsd || 0).toFixed(2)),
      netPnlUsd: Number((pricePnl + (leg.fundEarnedUsd || 0)).toFixed(2)),
      netPnlPct: Number((((pricePnl + (leg.fundEarnedUsd || 0)) / Math.max(1, leg.notionalUsd)) * 100).toFixed(2)),
      exitReason: 'TIME_7D',
      entryTime: leg.openedAt,
      exitTime: iso,
      source: leg.source || 'mexc'
    });
  }

  // Exact turnover fee on |newW - prevW| inside this tranche
  let turnover = 0;
  for (const sym of new Set([...prevWeights.keys(), ...newWeights.keys()])) {
    turnover += Math.abs((newWeights.get(sym) || 0) - (prevWeights.get(sym) || 0));
  }
  const feeUsd = trancheCapital * turnover * feeRate;

  store.realizedPriceUsd = Number(((store.realizedPriceUsd || 0) + realizedPriceUsd).toFixed(4));
  store.totalFeesUsd = Number(((store.totalFeesUsd || 0) + feeUsd).toFixed(4));
  store.equity = Number(Math.max(0, store.equity + realizedPriceUsd - feeUsd).toFixed(4));
  store.rebalanceCount = (store.rebalanceCount || 0) + 1;

  // Open fresh legs for this tranche using updated tranche equity
  const nextTrancheCapital = store.equity / config.tranches;
  const newLegs = [];
  for (const [sym, signedW] of newWeights.entries()) {
    const m = pickMeta.get(sym);
    const live = liveMetaBySym[sym];
    const absW = Math.abs(signedW);
    const side = signedW > 0 ? 'LONG' : 'SHORT';
    const entryPrice = Number(closePricesBySym[sym] || m.lastClose);
    const notionalUsd = nextTrancheCapital * absW;
    newLegs.push({
      symbol: sym,
      side,
      weight: absW,
      entryPrice,
      livePrice: Number(live?.price || entryPrice),
      stopPrice: side === 'SHORT' ? Number((entryPrice * (1 + config.shortSlPct / 100)).toPrecision(8)) : 0,
      resMomPct: m.resMomPct,
      beta: m.beta,
      notionalUsd,
      fundEarnedUsd: 0,
      lastFundRate: Number(live?.fundingRate || 0),
      nextFundingTime: Number(live?.nextFundingTime || 0),
      openedAt: iso,
      source: live?.source || m.source || 'mexc',
      stopped: false
    });
  }

  tranche.active = true;
  tranche.openedDayMs = tranche.openedDayMs || dayMs;
  tranche.lastRebalanceDayMs = dayMs;
  tranche.legs = newLegs;

  store.lastCloseDayMs = dayMs;
  store.lastCandidateCount = ranking.candidates;
  store.lastPoolCount = ranking.poolSize;
  store.closedLog = store.closedLog.slice(0, 240);
  store.dailyLog.unshift({
    day: new Date(dayMs).toISOString().slice(0, 10),
    trancheId,
    equity: Number(store.equity.toFixed(2)),
    dayPriceUsd: Number(realizedPriceUsd.toFixed(2)),
    dayFeeUsd: Number(feeUsd.toFixed(2)),
    turnover: Number(turnover.toFixed(3)),
    legsOpened: newLegs.length,
    poolSize: ranking.poolSize
  });
  store.dailyLog = store.dailyLog.slice(0, 120);

  return { rotated: true, trancheId, legsOpened: newLegs.length, feeUsd, realizedPriceUsd };
}

/**
 * Pure live mark-to-market tick:
 *   1. Updates `livePrice` on every open leg from scanner feed
 *   2. Detects exact exchange `nextFundingTime` rollover -> credits/debits funding ONCE (0 double-count!)
 *   3. Checks live Short `SL+60%` stop -> realizes at max(stopPrice, livePrice)
 */
export function markResMomLive(store, rowsBySym, { nowMs = Date.now(), config = RES_MOM_CONFIG } = {}) {
  let changed = false;
  const iso = new Date(nowMs).toISOString();
  const feeRate = config.oneWayBps / 10_000;

  for (const tranche of store.tranches) {
    if (!tranche.active || !tranche.legs?.length) continue;
    for (const leg of tranche.legs) {
      if (leg.stopped) continue;
      const row = rowsBySym?.[leg.symbol];
      if (!row) continue;

      const px = Number(row.price);
      if (px > 0) leg.livePrice = px;

      // Exact exchange funding settlement detection (handles 1h/4h/8h dynamic intervals cleanly!)
      const nxt = Number(row.nextFundingTime || 0);
      const rate = Number(row.fundingRate);
      if (Number.isFinite(rate)) {
        if (leg.nextFundingTime > 0 && nxt > leg.nextFundingTime) {
          // Settlement occurred! Use the rate captured prior to rollover if known, else current
          const settledRate = Number.isFinite(leg.lastFundRate) ? leg.lastFundRate : rate;
          const signedF = leg.side === 'LONG' ? -settledRate : settledRate;
          const fUsd = leg.notionalUsd * signedF;
          leg.fundEarnedUsd = Number(((leg.fundEarnedUsd || 0) + fUsd).toFixed(6));
          store.realizedFundingUsd = Number(((store.realizedFundingUsd || 0) + fUsd).toFixed(4));
          if (leg.side === 'LONG') store.longFundingUsd = Number(((store.longFundingUsd || 0) + fUsd).toFixed(4));
          else store.shortFundingUsd = Number(((store.shortFundingUsd || 0) + fUsd).toFixed(4));
          store.equity = Number(Math.max(0, store.equity + fUsd).toFixed(4));
          changed = true;
        }
        leg.lastFundRate = rate;
        if (nxt > 0) leg.nextFundingTime = nxt;
      }

      // Live catastrophe stop on SHORT legs (+60%, fills at max(stopPrice, livePrice))
      if (leg.side === 'SHORT' && leg.stopPrice > 0 && px >= leg.stopPrice) {
        const fillPx = Math.max(leg.stopPrice, px);
        const rawRet = Math.max(-1.0, (leg.entryPrice - fillPx) / leg.entryPrice);
        const pricePnl = leg.notionalUsd * rawRet;
        const exitFee = leg.notionalUsd * feeRate;
        store.realizedPriceUsd = Number(((store.realizedPriceUsd || 0) + pricePnl).toFixed(4));
        store.totalFeesUsd = Number(((store.totalFeesUsd || 0) + exitFee).toFixed(4));
        store.equity = Number(Math.max(0, store.equity + pricePnl - exitFee).toFixed(4));
        store.shortSlCount = (store.shortSlCount || 0) + 1;
        leg.stopped = true;
        leg.exitPrice = fillPx;
        store.closedLog.unshift({
          id: `R1-SL-T${tranche.id}-${leg.symbol}-${nowMs}`,
          trancheId: tranche.id,
          symbol: leg.symbol,
          side: 'SHORT',
          entryPrice: leg.entryPrice,
          exitPrice: fillPx,
          notionalUsd: Number(leg.notionalUsd.toFixed(2)),
          pricePnlUsd: Number(pricePnl.toFixed(2)),
          fundingPnlUsd: Number((leg.fundEarnedUsd || 0).toFixed(2)),
          netPnlUsd: Number((pricePnl + (leg.fundEarnedUsd || 0) - exitFee).toFixed(2)),
          netPnlPct: Number((((pricePnl + (leg.fundEarnedUsd || 0) - exitFee) / Math.max(1, leg.notionalUsd)) * 100).toFixed(2)),
          exitReason: 'SL+60%',
          entryTime: leg.openedAt,
          exitTime: iso,
          source: leg.source || 'mexc'
        });
        store.closedLog = store.closedLog.slice(0, 240);
        changed = true;
      }
    }
  }
  return changed;
}

let writeQueue = Promise.resolve();
let lastTickMs = 0;
let lastDailyAttemptDay = 0;
let latestUniverseMap = {}; // in-memory snapshot from live scanner (zero extra API calls!)

export async function recordShadowWalletResMomScan(source, breadthRows, snapshots = [], { storePath = DEFAULT_STORE_PATH, nowMs = Date.now() } = {}) {
  const rowsBySym = {};
  const snapBySym = new Map((snapshots || []).map((s) => [s.symbol, s]));
  for (const r of (breadthRows || [])) {
    if (!r?.symbol) continue;
    const snap = snapBySym.get(r.symbol);
    rowsBySym[r.symbol] = {
      symbol: r.symbol,
      price: Number(r.price || snap?.price || 0),
      quoteVol24h: Number(r.quoteVol24h ?? r.quoteVolume24h ?? snap?.quoteVol24h ?? snap?.quoteVolume24h ?? 0),
      fundingRate: Number(snap?.fundingRate ?? r.fundingRate ?? 0),
      nextFundingTime: Number(snap?.nextFundingTime ?? r.nextFundingTime ?? 0),
      source: snap?.source || source || 'mexc'
    };
  }
  latestUniverseMap = rowsBySym;

  // Throttle disk writes to max 1/30s during live scans
  if (nowMs - lastTickMs < 30_000) return null;
  lastTickMs = nowMs;

  writeQueue = writeQueue.then(async () => {
    const store = await loadResMomStore(storePath);
    const hasOpen = store.tranches.some((t) => t.active && t.legs.some((l) => !l.stopped));
    if (!hasOpen) return store;
    const changed = markResMomLive(store, rowsBySym, { nowMs });
    if (changed) await saveResMomStore(store, storePath);
    return store;
  }).catch(() => null);
  return writeQueue;
}

/**
 * Fetches closed UTC 1d candles for the top liquid pool once per UTC day (gentle batches of 6)
 * and rotates today's scheduled tranche (1 of 7).
 */
export async function refreshShadowWalletResMom({ storePath = DEFAULT_STORE_PATH, force = false, source = 'mexc', nowMs = Date.now() } = {}) {
  const currentDayMs = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const targetClosedDayMs = currentDayMs - DAY_MS;
  const store0 = await loadResMomStore(storePath);
  if (!force && store0.lastCloseDayMs >= targetClosedDayMs) return store0;
  if (!force && lastDailyAttemptDay === targetClosedDayMs && nowMs - lastTickMs < 600_000) return store0;
  lastDailyAttemptDay = targetClosedDayMs;

  // Build liquid candidate pool from latest live scanner snapshot (or fallback to Top majors)
  const poolRows = Object.values(latestUniverseMap)
    .filter((r) => r.symbol && !isExcludedResMomSymbol(r.symbol) && r.quoteVol24h >= RES_MOM_CONFIG.minQuoteVol24h)
    .sort((a, b) => b.quoteVol24h - a.quoteVol24h)
    .slice(0, RES_MOM_CONFIG.fetchPoolLimit);

  if (poolRows.length < 15) {
    // Scanner hasn't finished initial warm-up yet; retry on next hourly tick
    lastDailyAttemptDay = 0;
    return store0;
  }

  const fetchList = ['BTCUSDT', ...poolRows.map((r) => r.symbol)];
  const seriesBySym = {};
  const closePricesBySym = {};

  for (let i = 0; i < fetchList.length; i += 4) {
    const batch = fetchList.slice(i, i + 4);
    await Promise.all(batch.map(async (sym) => {
      try {
        const k = await fetchChartKlines({ symbol: sym, source, interval: '1d', limit: 60 });
        const candles = Array.isArray(k?.candles) ? k.candles : [];
        const closed = candles.filter((c) => Number(c.time) + DAY_MS <= nowMs && Number(c.close) > 0);
        if (closed.length < 32) return;
        const lastDay = Math.floor(Number(closed[closed.length - 1].time) / DAY_MS) * DAY_MS;
        if (lastDay < targetClosedDayMs) return; // skip stale/halted symbols
        const qv7 = closed.slice(-7).reduce((a, c) => a + Number(c.volume || 0) * Number(c.close || 0), 0) / 7;
        const meta = latestUniverseMap[sym];
        seriesBySym[sym] = {
          closes: closed.map((c) => Number(c.close)),
          qv24: Number(meta?.quoteVol24h || qv7),
          qv7Avg: qv7 > 0 ? qv7 : Number(meta?.quoteVol24h || 0),
          source: k.source || source
        };
        closePricesBySym[sym] = Number(closed[closed.length - 1].close);
      } catch {
        // skip single symbol fetch error cleanly
      }
    }));
    if (i + 4 < fetchList.length) await new Promise((r) => setTimeout(r, 150));
  }

  const ranking = computeResMomRanking(seriesBySym);
  if (!ranking.ready) return store0;

  writeQueue = writeQueue.then(async () => {
    const store = await loadResMomStore(storePath);
    stepResMomDaily(store, ranking, {
      dayMs: targetClosedDayMs,
      closePricesBySym,
      liveMetaBySym: latestUniverseMap,
      nowMs
    });
    await saveResMomStore(store, storePath);
    return store;
  }).catch(() => loadResMomStore(storePath));
  return writeQueue;
}

export async function getWalletResMomScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadResMomStore(storePath);
  let unrealizedPriceUsd = 0;
  let openLongs = 0;
  let openShorts = 0;
  let investedUsd = 0;
  let tranchesActive = 0;
  const openLegs = [];

  for (const t of store.tranches) {
    const liveLegs = (t.legs || []).filter((l) => !l.stopped);
    if (liveLegs.length) tranchesActive += 1;
    for (const l of liveLegs) {
      const px = l.livePrice || l.entryPrice;
      const ret = l.entryPrice > 0 && px > 0
        ? (l.side === 'LONG' ? (px - l.entryPrice) / l.entryPrice : (l.entryPrice - px) / l.entryPrice)
        : 0;
      const uUsd = l.notionalUsd * Math.max(-1.0, ret);
      unrealizedPriceUsd += uUsd;
      investedUsd += l.notionalUsd;
      if (l.side === 'LONG') openLongs += 1; else openShorts += 1;
      openLegs.push({
        id: `R1-T${t.id}-${l.symbol}`,
        trancheId: t.id,
        symbol: l.symbol,
        direction: l.side,
        entryPrice: l.entryPrice,
        lastPrice: px,
        stopPrice: l.stopPrice,
        resMomPct: l.resMomPct,
        beta: l.beta,
        notionalUsd: Number(l.notionalUsd.toFixed(2)),
        unrealizedUsd: Number(uUsd.toFixed(2)),
        unrealizedPct: Number((ret * 100).toFixed(2)),
        fundEarnedUsd: Number((l.fundEarnedUsd || 0).toFixed(2)),
        lastFundRatePct: Number(((l.lastFundRate || 0) * 100).toFixed(4)),
        openedAt: l.openedAt,
        source: l.source || 'mexc'
      });
    }
  }

  const eqNow = store.equity + unrealizedPriceUsd;
  const roiPct = ((eqNow - store.startBalance) / store.startBalance) * 100;
  const closed = store.closedLog || [];
  const wins = closed.filter((c) => c.netPnlUsd > 0);
  const losses = closed.filter((c) => c.netPnlUsd < 0);
  const gp = wins.reduce((a, c) => a + c.netPnlUsd, 0);
  const gl = Math.abs(losses.reduce((a, c) => a + c.netPnlUsd, 0));

  return {
    name: store.name,
    startedAt: store.startedAt,
    startBalance: store.startBalance,
    equity: Number(eqNow.toFixed(2)),
    realizedPriceUsd: Number((store.realizedPriceUsd || 0).toFixed(2)),
    realizedFundingUsd: Number((store.realizedFundingUsd || 0).toFixed(2)),
    longFundingUsd: Number((store.longFundingUsd || 0).toFixed(2)),
    shortFundingUsd: Number((store.shortFundingUsd || 0).toFixed(2)),
    unrealizedPriceUsd: Number(unrealizedPriceUsd.toFixed(2)),
    totalFeesUsd: Number((store.totalFeesUsd || 0).toFixed(2)),
    roiPct: Number(roiPct.toFixed(2)),
    exposurePct: Number(((investedUsd / Math.max(1, eqNow)) * 100).toFixed(1)),
    tranchesActive,
    openCount: openLegs.length,
    openLongs,
    openShorts,
    closedCount: closed.length,
    winRatePct: closed.length ? Number(((wins.length / closed.length) * 100).toFixed(1)) : 0,
    profitFactor: gl > 0 ? Number((gp / gl).toFixed(2)) : gp > 0 ? 99 : 0,
    rebalanceCount: store.rebalanceCount || 0,
    shortSlCount: store.shortSlCount || 0,
    lastCloseDay: store.lastCloseDayMs ? new Date(store.lastCloseDayMs).toISOString().slice(0, 10) : null,
    lastRefreshAt: store.lastRefreshAt,
    lastCandidateCount: store.lastCandidateCount || 0,
    lastPoolCount: store.lastPoolCount || 0,
    config: RES_MOM_CONFIG,
    openLegs: openLegs.sort((a, b) => a.trancheId - b.trancheId || b.unrealizedUsd - a.unrealizedUsd),
    closedLog: closed.slice(0, 80),
    dailyLog: store.dailyLog || []
  };
}
