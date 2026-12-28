/**
 * Shadow Paper Wallet S — Live Forward-Test for `SQUEEZE_SURGE_15M`
 *
 * Completely isolated from Wallets A–E and M.
 * Writes safely to `data/paper_trades_wallet_squeeze.json` via `safeJsonStore.js`.
 *
 * Mirrors the exact 12-month portfolio simulation rules:
 *   - $1,000 start | 3x lev | max 4 pos | 5% risk cap (compPct 22%, $25–$1,000)
 *   - SL -5% | TP1 +8% (50% -> BE) | TP2 +18% | 8h max hold | 12h per-coin CD | 4h loss CD
 *   - REAL friction: 0.10% round-trip fee + 0.05% entry slip + 0.20% stop slip
 *   - Tracks subset tags (`tier75`, `fundNegUw20`) + real live Spot CVD & OBI flags on every trade
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateSqueezeSurge15m, SQUEEZE_SURGE_DEFAULTS } from '../engine/strategies/squeezeSurge15m.js';
import { analyzeOrderBook } from '../engine/microstructure.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_squeeze.json');

const START_BALANCE = 1000;
const LEVERAGE = 3;
const MAX_POS = 4;
const COMP_PCT = 0.22;
const MIN_MARGIN = 25;
const MAX_MARGIN = 1000;
const RISK_CAP_PCT = 0.05;
const LOSS_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const LIQ_MMR = 0.005;

const FEE_RT_PCT = 0.10;
const ENTRY_SLIP_PCT = 0.05;
const STOP_SLIP_PCT = 0.20;

function applyFill(price, slipPct, isEntry) {
  const m = slipPct / 100;
  return isEntry ? price * (1 + m) : price * (1 - m);
}

function fmt(n) {
  return Number(n.toPrecision(6));
}

function emptyStore() {
  return {
    name: 'Shadow Wallet S (SQUEEZE_SURGE_15M)',
    startedAt: new Date().toISOString(),
    startBalance: START_BALANCE,
    openTrades: [],
    closedTrades: [],
    sigCooldowns: {},
    lossCooldowns: {},
    lastBarBySymbol: {},
    seenCandidates: 0,
    skippedLowScore: 0,
    liqCount: 0
  };
}

export async function loadWalletSqueezeStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  return {
    ...emptyStore(),
    ...parsed,
    openTrades: Array.isArray(parsed.openTrades) ? parsed.openTrades : [],
    closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
    sigCooldowns: parsed.sigCooldowns || {},
    lossCooldowns: parsed.lossCooldowns || {},
    lastBarBySymbol: parsed.lastBarBySymbol || {}
  };
}

export async function saveWalletSqueezeStore(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

function calcEquity(store) {
  const realized = store.closedTrades.reduce((s, t) => s + (t.pnlUsd || 0), 0);
  const unrealized = store.openTrades.reduce((s, t) => s + (t.unrealizedUsd || 0), 0);
  return { realized, unrealized, equity: START_BALANCE + realized + unrealized };
}

function closeTrade(store, tr, exitPrice, exitReason, nowMs) {
  const tp1Scale = SQUEEZE_SURGE_DEFAULTS.tp1Scale;
  let netPct, pnlUsd;
  if (exitReason === 'LIQUIDATED') {
    netPct = -100 / LEVERAGE;
    pnlUsd = Number((-tr.marginUsd).toFixed(2));
    store.liqCount++;
  } else {
    const grossPct = tr.tp1Filled
      ? ((tr.tp1 - tr.entryPrice) / tr.entryPrice) * 100 * tp1Scale +
        ((exitPrice - tr.entryPrice) / tr.entryPrice) * 100 * (1 - tp1Scale)
      : ((exitPrice - tr.entryPrice) / tr.entryPrice) * 100;
    netPct = Number((grossPct + (tr.fundingPnlPct || 0) - FEE_RT_PCT).toFixed(3));
    pnlUsd = Number(Math.max(-tr.marginUsd, (netPct / 100) * tr.notionalUsd).toFixed(2));
  }

  if (pnlUsd < 0) store.lossCooldowns[tr.symbol] = nowMs + LOSS_COOLDOWN_MS;
  store.closedTrades.push({
    ...tr,
    exitPrice: fmt(exitPrice),
    exitReason,
    closedAt: new Date(nowMs).toISOString(),
    closedAtMs: nowMs,
    netPnlPct: netPct,
    pnlUsd
  });
}

/**
 * Updates open positions and evaluates new `SQUEEZE_SURGE_15M` entries on a live scan.
 */
export async function recordShadowWalletSqueezeScan(
  source,
  snapshots = [],
  { storePath = DEFAULT_STORE_PATH, nowMs = Date.now(), minScore = SQUEEZE_SURGE_DEFAULTS.minScore } = {}
) {
  if (!snapshots.length || source === 'sim') return null;
  const store = await loadWalletSqueezeStore(storePath);
  const snapBySym = new Map();
  for (const s of snapshots) snapBySym.set(s.symbol, s);

  // 1. Grade & manage open trades (conservative SL-before-TP)
  const stillOpen = [];
  for (const tr of store.openTrades) {
    const s = snapBySym.get(tr.symbol);
    const price = s?.price || tr.lastPrice || tr.entryPrice;
    tr.lastPrice = price;
    tr.lastSeenAt = new Date(nowMs).toISOString();

    // Update unrealized PnL
    const tp1Scale = SQUEEZE_SURGE_DEFAULTS.tp1Scale;
    const rawPct = tr.tp1Filled
      ? ((tr.tp1 - tr.entryPrice) / tr.entryPrice) * 100 * tp1Scale +
        ((price - tr.entryPrice) / tr.entryPrice) * 100 * (1 - tp1Scale)
      : ((price - tr.entryPrice) / tr.entryPrice) * 100;
    tr.unrealizedUsd = Number(Math.max(-tr.marginUsd, ((rawPct + (tr.fundingPnlPct || 0)) / 100) * tr.notionalUsd).toFixed(2));

    // Accrue funding once per settlement crossed
    const nextFund = s?.nextFundingTimeMs || 0;
    if (nextFund && tr.lastFundingCheckMs && nextFund !== tr.lastFundingCheckMs && tr.lastFundingCheckMs <= nowMs) {
      const fRate = s?.fundingRate || 0;
      tr.fundingPnlPct = Number(((tr.fundingPnlPct || 0) - fRate * 100 * (tr.tp1Filled ? (1 - tp1Scale) : 1.0)).toFixed(4));
    }
    if (nextFund) tr.lastFundingCheckMs = nextFund;

    const liqHit = !tr.tp1Filled && price <= tr.liqPrice;
    const slHit = price <= tr.stopLoss;
    const tp1Hit = !tr.tp1Filled && price >= tr.tp1;
    const tp2Hit = price >= tr.tp2;
    const expired = nowMs - tr.openedAtMs >= SQUEEZE_SURGE_DEFAULTS.maxHoldMs;

    if (liqHit) {
      closeTrade(store, tr, tr.liqPrice, 'LIQUIDATED', nowMs);
    } else if (slHit) {
      const fill = applyFill(Math.min(tr.stopLoss, price), STOP_SLIP_PCT, false);
      if (!tr.tp1Filled && fill <= tr.liqPrice) closeTrade(store, tr, tr.liqPrice, 'LIQUIDATED', nowMs);
      else closeTrade(store, tr, fill, tr.tp1Filled ? 'BE_STOP' : 'HARD_SL', nowMs);
    } else if (tp2Hit) {
      closeTrade(store, tr, tr.tp2, 'TP2_HIT', nowMs);
    } else {
      if (tp1Hit) {
        tr.tp1Filled = true;
        tr.tp1HitAt = new Date(nowMs).toISOString();
        tr.stopLoss = tr.entryPrice;
      }
      if (expired) {
        const fill = applyFill(price, ENTRY_SLIP_PCT, false);
        closeTrade(store, tr, fill, 'TIME_EXIT', nowMs);
      } else {
        stillOpen.push(tr);
      }
    }
  }
  store.openTrades = stillOpen;

  // 2. Evaluate new SQUEEZE_SURGE_15M entries (once per closed 15m bar per symbol)
  for (const s of snapshots) {
    const res = evaluateSqueezeSurge15m(s, { minScore });
    if (!res.barTime) continue;

    // Count unique >=8% surge candidates for live diagnostics
    const lastBarKey = `${s.symbol}:${res.barTime}`;
    if (res.ret15Pct >= SQUEEZE_SURGE_DEFAULTS.minRet15Pct && store.lastBarBySymbol[s.symbol] !== res.barTime) {
      store.lastBarBySymbol[s.symbol] = res.barTime;
      store.seenCandidates++;
      if (!res.enter) store.skippedLowScore++;
    } else if (!res.enter) {
      continue;
    }

    if (!res.enter) continue;
    if (store.openTrades.some((t) => t.symbol === s.symbol)) continue;
    if ((store.sigCooldowns[s.symbol] || 0) > nowMs) continue;
    if ((store.lossCooldowns[s.symbol] || 0) > nowMs) continue;
    if (store.openTrades.length >= MAX_POS) continue;
    if (store.closedTrades.some((t) => `${t.symbol}:${t.barTime}` === lastBarKey)) continue;

    const { equity } = calcEquity(store);
    const usedMargin = store.openTrades.reduce((sum, t) => sum + t.marginUsd, 0);
    let margin = Math.max(MIN_MARGIN, Math.min(MAX_MARGIN, Number((equity * COMP_PCT).toFixed(2))));
    const riskMargin = (equity * RISK_CAP_PCT) / (LEVERAGE * (SQUEEZE_SURGE_DEFAULTS.slPct / 100));
    margin = Math.max(MIN_MARGIN, Math.min(margin, Number(riskMargin.toFixed(2))));
    if (equity - usedMargin < margin || equity < MIN_MARGIN) continue;

    const fillPrice = fmt(applyFill(s.price, ENTRY_SLIP_PCT, true));
    const sl = fmt(fillPrice * (1 - SQUEEZE_SURGE_DEFAULTS.slPct / 100));
    const tp1 = fmt(fillPrice * (1 + SQUEEZE_SURGE_DEFAULTS.tp1Pct / 100));
    const tp2 = fmt(fillPrice * (1 + SQUEEZE_SURGE_DEFAULTS.tp2Pct / 100));
    const liqPrice = fmt(fillPrice * (1 - (1 / LEVERAGE - LIQ_MMR)));
    const obSummary = s.orderBook ? analyzeOrderBook(s.orderBook.bids, s.orderBook.asks, s.price) : null;

    store.openTrades.push({
      symbol: s.symbol,
      exchange: s.exchange || source.toUpperCase(),
      source,
      barTime: res.barTime,
      openedAt: new Date(nowMs).toISOString(),
      openedAtMs: nowMs,
      direction: 'LONG',
      score: res.score,
      tier75: res.tier75,
      fundNegUw20: res.fundNegUw20,
      reasons: res.reasons,
      ret15Pct: res.ret15Pct,
      upperWickPct: res.upperWickPct,
      fundingPct: res.fundingPct,
      retailPct: res.retailPct,
      whaleRatio: res.whaleRatio,
      spotCvdSlope: s.spotCvdSlope ?? null,
      perpCvdSlope: s.perpCvdSlope ?? null,
      obiPct: obSummary?.obiPct ?? null,
      dataFlags: res.dataFlags,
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
    store.sigCooldowns[s.symbol] = nowMs + SQUEEZE_SURGE_DEFAULTS.cooldownMs;
  }

  await saveWalletSqueezeStore(store, storePath);
  return store;
}

export async function getWalletSqueezeScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadWalletSqueezeStore(storePath);
  const { realized, unrealized, equity } = calcEquity(store);
  const closed = store.closedTrades;
  const wins = closed.filter((t) => t.pnlUsd > 0);
  const losses = closed.filter((t) => t.pnlUsd <= 0);
  const grossW = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const grossL = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));

  const subsetStats = (pred) => {
    const sub = closed.filter(pred);
    const sw = sub.filter((t) => t.pnlUsd > 0);
    const sgw = sw.reduce((a, t) => a + t.pnlUsd, 0);
    const sgl = Math.abs(sub.filter((t) => t.pnlUsd <= 0).reduce((a, t) => a + t.pnlUsd, 0));
    return {
      trades: sub.length,
      wins: sw.length,
      winRatePct: sub.length ? Number(((sw.length / sub.length) * 100).toFixed(1)) : 0,
      profitFactor: sgl > 0 ? Number((sgw / sgl).toFixed(2)) : (sgw > 0 ? 99 : 0),
      netUsd: Number((sgw - sgl).toFixed(2))
    };
  };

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
    seenCandidates: store.seenCandidates,
    skippedLowScore: store.skippedLowScore,
    liqCount: store.liqCount,
    subsets: {
      tier75: subsetStats((t) => t.tier75),
      fundNegUw20: subsetStats((t) => t.fundNegUw20)
    },
    openTrades: store.openTrades,
    recentClosed: closed.slice(-20).reverse()
  };
}
