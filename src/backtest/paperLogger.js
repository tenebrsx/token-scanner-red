import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades.json');

const ENTRY_STATES = new Set([
  'FLIP_SHORT',
  'STRONG_SHORT',
  'STRONG_LONG',
  'CAPITULATION_FLIP'
]);

const FEE_AND_SLIPPAGE_PCT = 0.12; // round-trip %
const TP1_SCALE_OUT_PCT = 0.5;
const MAX_HOLD_MS = 8 * 60 * 60 * 1000; // 8 hours
const VETO_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour per symbol

function emptyStore() {
  return {
    startedAt: new Date().toISOString(),
    openTrades: [],
    closedTrades: [],
    vetoesLogged: []
  };
}

export async function loadPaperStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  return {
    startedAt: parsed.startedAt || new Date().toISOString(),
    openTrades: Array.isArray(parsed.openTrades) ? parsed.openTrades : [],
    closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
    vetoesLogged: Array.isArray(parsed.vetoesLogged) ? parsed.vetoesLogged : []
  };
}

export async function savePaperStore(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

function calcLegPnlPct(direction, entryPrice, exitPrice) {
  return direction === 'SHORT'
    ? ((entryPrice - exitPrice) / entryPrice) * 100
    : ((exitPrice - entryPrice) / entryPrice) * 100;
}

/**
 * Pure update function (easy to unit-test):
 * 1. Grades open paper trades against current live prices.
 * 2. Opens new paper trades on actionable entry states (1 open trade max per symbol).
 * 3. Logs SQUEEZE_TRAP hard vetoes so you can audit how many squeezes were avoided.
 */
export function processScanIntoPaperStore(store, tokens = [], {
  nowMs = Date.now(),
  feeAndSlippagePct = FEE_AND_SLIPPAGE_PCT,
  maxHoldMs = MAX_HOLD_MS
} = {}) {
  const priceBySymbol = new Map();
  for (const t of tokens) {
    if (t.symbol && Number.isFinite(t.price) && t.price > 0) {
      priceBySymbol.set(t.symbol, t.price);
    }
  }

  let opened = 0;
  let closed = 0;
  let vetoesAdded = 0;
  let priceUpdated = 0;

  // 1. Grade open trades
  const stillOpen = [];
  for (const trade of store.openTrades) {
    const livePrice = priceBySymbol.get(trade.symbol);
    if (!livePrice) {
      stillOpen.push(trade);
      continue;
    }

    const isShort = trade.direction === 'SHORT';
    const slHit = isShort ? livePrice >= trade.stopLoss : livePrice <= trade.stopLoss;
    const tp1Hit = !trade.tp1Filled && (isShort ? livePrice <= trade.tp1 : livePrice >= trade.tp1);
    const tp2Hit = isShort ? livePrice <= trade.tp2 : livePrice >= trade.tp2;
    const ageMs = nowMs - new Date(trade.entryTime).getTime();

    let exitPrice = null;
    let exitReason = null;

    if (slHit) {
      exitPrice = trade.stopLoss;
      exitReason = trade.tp1Filled ? 'BE_STOP' : 'HARD_SL';
    } else if (tp2Hit) {
      exitPrice = trade.tp2;
      exitReason = 'TP2_HIT';
    } else {
      if (tp1Hit) {
        trade.tp1Filled = true;
        trade.tp1FilledAt = new Date(nowMs).toISOString();
        trade.stopLoss = trade.entryPrice; // lock breakeven
        priceUpdated++;
      }
      if (ageMs >= maxHoldMs) {
        exitPrice = livePrice;
        exitReason = 'TIME_EXIT';
      }
    }

    if (exitPrice !== null) {
      const grossPnlPct = trade.tp1Filled
        ? calcLegPnlPct(trade.direction, trade.entryPrice, trade.tp1) * TP1_SCALE_OUT_PCT +
          calcLegPnlPct(trade.direction, trade.entryPrice, exitPrice) * (1 - TP1_SCALE_OUT_PCT)
        : calcLegPnlPct(trade.direction, trade.entryPrice, exitPrice);

      const netPnlPct = Number((grossPnlPct - feeAndSlippagePct).toFixed(3));
      store.closedTrades.push({
        ...trade,
        exitTime: new Date(nowMs).toISOString(),
        exitPrice,
        exitReason,
        netPnlPct
      });
      closed++;
    } else {
      if (trade.lastPrice !== livePrice) {
        priceUpdated++;
      }
      trade.lastPrice = livePrice;
      trade.lastUpdatedAt = new Date(nowMs).toISOString();
      stillOpen.push(trade);
    }
  }
  store.openTrades = stillOpen;

  const openSymbols = new Set(store.openTrades.map((t) => t.symbol));

  // 2. Open new paper trades & log SQUEEZE_TRAP vetoes
  for (const token of tokens) {
    const code = token.state?.code;

    // Log Hard Vetoes with 1h cooldown per symbol
    if (code === 'SQUEEZE_TRAP' && token.vetoes?.length) {
      const recentVeto = store.vetoesLogged.find(
        (v) =>
          v.symbol === token.symbol &&
          nowMs - new Date(v.at).getTime() < VETO_COOLDOWN_MS
      );
      if (!recentVeto) {
        store.vetoesLogged.push({
          symbol: token.symbol,
          exchange: token.exchange,
          at: new Date(nowMs).toISOString(),
          price: token.price,
          fundingRatePct: token.metrics?.fundingRatePct,
          oiChangePct: token.metrics?.oiChangePct,
          reason: token.vetoes[0].reason
        });
        vetoesAdded++;
      }
      continue;
    }

    if (
      ENTRY_STATES.has(code) &&
      !openSymbols.has(token.symbol) &&
      token.tradePlan?.stopLoss &&
      token.tradePlan?.tp1 &&
      token.tradePlan?.tp2
    ) {
      store.openTrades.push({
        id: `${token.symbol}-${nowMs}`,
        symbol: token.symbol,
        exchange: token.exchange,
        state: code,
        direction: token.tradePlan.direction,
        convictionScore: token.convictionScore,
        entryTime: new Date(nowMs).toISOString(),
        entryPrice: token.price,
        lastPrice: token.price,
        stopLoss: token.tradePlan.stopLoss,
        initialStopLoss: token.tradePlan.stopLoss,
        tp1: token.tradePlan.tp1,
        tp2: token.tradePlan.tp2,
        tp1Filled: false,
        snapshotMetrics: {
          fundingRatePct: token.metrics?.fundingRatePct,
          fundingVelocityPct: token.metrics?.fundingVelocityPct,
          oiChangePct: token.metrics?.oiChangePct,
          spotCvdSlope: token.metrics?.spotCvdSlope,
          perpCvdSlope: token.metrics?.perpCvdSlope,
          zScore: token.metrics?.zScore,
          obiPct: token.metrics?.orderBook?.obiPct,
          quadrant: token.quadrant?.code
        }
      });
      openSymbols.add(token.symbol);
      opened++;
    }
  }

  return { opened, closed, vetoesAdded, priceUpdated };
}

export function buildPaperScorecard(store, {
  startingBalance = Number(process.env.PAPER_START_BALANCE || 1000),
  positionMarginUsd = Number(process.env.PAPER_MARGIN_USD || 100),
  leverage = Number(process.env.PAPER_LEVERAGE || 3)
} = {}) {
  const notionalUsd = positionMarginUsd * leverage;
  const closed = store.closedTrades || [];
  const open = store.openTrades || [];

  const wins = closed.filter((t) => t.netPnlPct > 0);
  const losses = closed.filter((t) => t.netPnlPct <= 0);
  const grossWin = wins.reduce((s, t) => s + t.netPnlPct, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnlPct, 0));
  const netPnlPct = Number((grossWin - grossLoss).toFixed(2));
  const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99 : 0;

  let realizedPnlUsd = 0;
  const closedWithUsd = closed.map((t) => {
    const pnlUsd = Number(((t.netPnlPct / 100) * notionalUsd).toFixed(2));
    realizedPnlUsd += pnlUsd;
    return { ...t, notionalUsd, marginUsd: positionMarginUsd, leverage, pnlUsd };
  });

  let unrealizedPnlUsd = 0;
  const openWithUsd = open.map((t) => {
    const curPrice = t.lastPrice || t.entryPrice;
    const rawPct = t.tp1Filled
      ? calcLegPnlPct(t.direction, t.entryPrice, t.tp1) * TP1_SCALE_OUT_PCT +
        calcLegPnlPct(t.direction, t.entryPrice, curPrice) * (1 - TP1_SCALE_OUT_PCT)
      : calcLegPnlPct(t.direction, t.entryPrice, curPrice);
    const uUsd = Number(((rawPct / 100) * notionalUsd).toFixed(2));
    unrealizedPnlUsd += uUsd;
    return {
      ...t,
      notionalUsd,
      marginUsd: positionMarginUsd,
      leverage,
      unrealizedPnlPct: Number(rawPct.toFixed(2)),
      unrealizedPnlUsd: uUsd
    };
  });

  realizedPnlUsd = Number(realizedPnlUsd.toFixed(2));
  unrealizedPnlUsd = Number(unrealizedPnlUsd.toFixed(2));
  const marginInUse = Number((open.length * positionMarginUsd).toFixed(2));
  const equity = Number((startingBalance + realizedPnlUsd + unrealizedPnlUsd).toFixed(2));
  const availableBalance = Number((startingBalance + realizedPnlUsd - marginInUse).toFixed(2));
  const returnPct = Number((((equity - startingBalance) / startingBalance) * 100).toFixed(2));

  const byState = {};
  const exitReasons = {};
  for (const t of closed) {
    exitReasons[t.exitReason] = (exitReasons[t.exitReason] || 0) + 1;
    if (!byState[t.state]) {
      byState[t.state] = { trades: 0, wins: 0, netPnlPct: 0 };
    }
    byState[t.state].trades++;
    if (t.netPnlPct > 0) byState[t.state].wins++;
    byState[t.state].netPnlPct = Number((byState[t.state].netPnlPct + t.netPnlPct).toFixed(2));
  }
  for (const k of Object.keys(byState)) {
    byState[k].winRatePct = Number(((byState[k].wins / byState[k].trades) * 100).toFixed(1));
  }

  const fOrigin = new URL(CONFIG.endpoints.binanceFuturesBase).origin;
  const wsStreamBase = `${fOrigin.replace('https://fapi.', 'wss://fstream.')}/stream`;

  return {
    startedAt: store.startedAt,
    wsStreamBase,
    wallet: {
      startingBalance,
      equity,
      availableBalance,
      marginInUse,
      realizedPnlUsd,
      unrealizedPnlUsd,
      returnPct,
      positionMarginUsd,
      leverage,
      notionalUsd
    },
    openCount: open.length,
    closedCount: closed.length,
    vetoesLoggedCount: store.vetoesLogged.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: closed.length ? Number(((wins.length / closed.length) * 100).toFixed(1)) : 0,
    profitFactor,
    netPnlPct,
    avgTradePct: closed.length ? Number((netPnlPct / closed.length).toFixed(3)) : 0,
    exitReasons,
    byState,
    openTrades: openWithUsd,
    recentClosedTrades: closedWithUsd.slice(-25).reverse(),
    recentVetoes: store.vetoesLogged.slice(-25).reverse()
  };
}

export async function recordLiveScan(source, tokens, storePath = DEFAULT_STORE_PATH) {
  // Never pollute the real forward-test scorecard with simulator runs
  if (source === 'sim' || !Array.isArray(tokens) || !tokens.length) {
    return { skipped: true, opened: 0, closed: 0, vetoesAdded: 0, priceUpdated: 0 };
  }
  const store = await loadPaperStore(storePath);
  const delta = processScanIntoPaperStore(store, tokens);
  if (delta.opened > 0 || delta.closed > 0 || delta.vetoesAdded > 0 || delta.priceUpdated > 0) {
    await savePaperStore(store, storePath);
  }
  return { skipped: false, ...delta };
}

/**
 * Directly refreshes live prices for every open paper trade from Binance Futures
 * so mark-to-market PnL stays live even if a token temporarily drops out of the top-18 scan.
 */
async function syncOpenTradePrices(store, storePath) {
  if (!store.openTrades?.length) return;
  try {
    const res = await fetch(`${CONFIG.endpoints.binanceFuturesBase}/ticker/price`);
    if (!res.ok) return;
    const all = await res.json();
    if (!Array.isArray(all)) return;

    const priceMap = new Map(all.map((x) => [x.symbol, Number(x.price)]));
    const pseudoTokens = store.openTrades
      .filter((t) => priceMap.get(t.symbol) > 0)
      .map((t) => ({ symbol: t.symbol, price: priceMap.get(t.symbol) }));

    if (!pseudoTokens.length) return;
    const delta = processScanIntoPaperStore(store, pseudoTokens);
    if (delta.closed > 0 || delta.priceUpdated > 0) {
      await savePaperStore(store, storePath);
    }
  } catch {
    // Non-blocking: fall back to last persisted price if offline
  }
}

export async function getPaperScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadPaperStore(storePath);
  await syncOpenTradePrices(store, storePath);
  return buildPaperScorecard(store);
}
