import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_m.json');

const FEE_AND_SLIPPAGE_PCT = 0.12; // round-trip % (identical to Wallet A)
const TP1_SCALE_OUT_PCT = 0.5;
const MAX_HOLD_MS = 8 * 60 * 60 * 1000; // 8 hours (identical to Wallet A)

function emptyStore() {
  return {
    startedAt: new Date().toISOString(),
    openTrades: [],
    closedTrades: []
  };
}

export async function loadManualWalletStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  return {
    startedAt: parsed.startedAt || new Date().toISOString(),
    openTrades: Array.isArray(parsed.openTrades) ? parsed.openTrades : [],
    closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : []
  };
}

export async function saveManualWalletStore(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

function calcLegPnlPct(direction, entryPrice, exitPrice) {
  return direction === 'SHORT'
    ? ((entryPrice - exitPrice) / entryPrice) * 100
    : ((exitPrice - entryPrice) / entryPrice) * 100;
}

function getWalletDefaults() {
  return {
    startingBalance: Number(process.env.PAPER_START_BALANCE || 1000),
    positionMarginUsd: Number(process.env.PAPER_MARGIN_USD || 100),
    leverage: Number(process.env.PAPER_LEVERAGE || 3)
  };
}

/**
 * Pure grading function for Wallet M:
 * Applies Wallet A's exact automatic TP1 (50% scale-out + BE stop), TP2, Hard SL, and 8h Time Exit rules.
 * NEVER auto-opens trades — entries are strictly manual.
 */
export function gradeManualWalletOpenTrades(store, tokens = [], {
  nowMs = Date.now(),
  feeAndSlippagePct = FEE_AND_SLIPPAGE_PCT,
  maxHoldMs = MAX_HOLD_MS
} = {}) {
  const priceBySymbol = new Map();
  for (const t of tokens) {
    if (t?.symbol && Number.isFinite(t.price) && t.price > 0) {
      priceBySymbol.set(t.symbol.toUpperCase(), t.price);
    }
  }

  let closed = 0;
  let priceUpdated = 0;

  const stillOpen = [];
  for (const trade of store.openTrades) {
    const livePrice = priceBySymbol.get(trade.symbol.toUpperCase());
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
        closedManually: false,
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
  return { opened: 0, closed, priceUpdated };
}

export function buildManualWalletScorecard(store, overrides = {}) {
  const { startingBalance, positionMarginUsd, leverage } = {
    ...getWalletDefaults(),
    ...overrides
  };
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
  let manualClosesCount = 0;
  let autoClosesCount = 0;

  for (const t of closed) {
    exitReasons[t.exitReason] = (exitReasons[t.exitReason] || 0) + 1;
    if (t.exitReason === 'MANUAL_CLOSE' || t.closedManually) {
      manualClosesCount++;
    } else {
      autoClosesCount++;
    }
    if (!byState[t.state]) {
      byState[t.state] = { trades: 0, wins: 0, netPnlPct: 0, netPnlUsd: 0 };
    }
    const pnlUsd = Number(((t.netPnlPct / 100) * notionalUsd).toFixed(2));
    byState[t.state].trades++;
    if (t.netPnlPct > 0) byState[t.state].wins++;
    byState[t.state].netPnlPct = Number((byState[t.state].netPnlPct + t.netPnlPct).toFixed(2));
    byState[t.state].netPnlUsd = Number((byState[t.state].netPnlUsd + pnlUsd).toFixed(2));
  }
  for (const k of Object.keys(byState)) {
    byState[k].winRatePct = Number(((byState[k].wins / byState[k].trades) * 100).toFixed(1));
  }

  const fOrigin = new URL(CONFIG.endpoints.binanceFuturesBase).origin;
  const wsStreamBase = `${fOrigin.replace('https://fapi.', 'wss://fstream.')}/stream`;

  return {
    startedAt: store.startedAt,
    mode: 'MANUAL',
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
    manualOpensCount: open.length + closed.length,
    manualClosesCount,
    autoClosesCount,
    wins: wins.length,
    losses: losses.length,
    winRatePct: closed.length ? Number(((wins.length / closed.length) * 100).toFixed(1)) : 0,
    profitFactor,
    netPnlPct,
    avgTradePct: closed.length ? Number((netPnlPct / closed.length).toFixed(3)) : 0,
    exitReasons,
    byState,
    openTrades: openWithUsd,
    recentClosedTrades: closedWithUsd.slice(-25).reverse()
  };
}

/**
 * Manually open a trade in Wallet M using the bot's automatic TP1 / TP2 / SL rules.
 */
export async function openManualWalletTrade(payload = {}, storePath = DEFAULT_STORE_PATH, { nowMs = Date.now() } = {}) {
  const symbol = String(payload.symbol || '').trim().toUpperCase();
  const direction = String(payload.direction || '').trim().toUpperCase();
  const entryPrice = Number(payload.entryPrice);
  const stopLoss = Number(payload.stopLoss);
  const tp1 = Number(payload.tp1);
  const tp2 = Number(payload.tp2);

  if (!symbol) throw new Error('Missing token symbol.');
  if (direction !== 'LONG' && direction !== 'SHORT') {
    throw new Error(`Invalid trade direction "${direction}" — must be LONG or SHORT.`);
  }
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) throw new Error('Invalid entryPrice.');
  if (!Number.isFinite(stopLoss) || stopLoss <= 0) throw new Error('Invalid stopLoss.');
  if (!Number.isFinite(tp1) || tp1 <= 0) throw new Error('Invalid tp1.');
  if (!Number.isFinite(tp2) || tp2 <= 0) throw new Error('Invalid tp2.');

  if (direction === 'SHORT' && !(stopLoss > entryPrice && tp1 < entryPrice && tp2 < entryPrice)) {
    throw new Error('SHORT trade requires stopLoss > entryPrice and tp1/tp2 < entryPrice.');
  }
  if (direction === 'LONG' && !(stopLoss < entryPrice && tp1 > entryPrice && tp2 > entryPrice)) {
    throw new Error('LONG trade requires stopLoss < entryPrice and tp1/tp2 > entryPrice.');
  }

  const store = await loadManualWalletStore(storePath);
  if (store.openTrades.some((t) => t.symbol.toUpperCase() === symbol)) {
    throw new Error(`${symbol} already has an open trade in Wallet M.`);
  }

  const preview = buildManualWalletScorecard(store);
  if (preview.wallet.availableBalance < preview.wallet.positionMarginUsd) {
    throw new Error(
      `Insufficient available balance ($${preview.wallet.availableBalance.toFixed(2)}) for $${preview.wallet.positionMarginUsd} margin.`
    );
  }

  const trade = {
    id: `M-${symbol}-${nowMs}`,
    symbol,
    exchange: payload.exchange || 'BINANCE',
    state: payload.state || 'MANUAL',
    direction,
    convictionScore: Number.isFinite(Number(payload.convictionScore)) ? Number(payload.convictionScore) : null,
    openedManually: true,
    entryTime: new Date(nowMs).toISOString(),
    entryPrice,
    lastPrice: entryPrice,
    stopLoss,
    initialStopLoss: stopLoss,
    tp1,
    tp2,
    tp1Filled: false,
    snapshotMetrics: payload.snapshotMetrics || null
  };

  store.openTrades.push(trade);
  await saveManualWalletStore(store, storePath);

  return {
    trade,
    scorecard: buildManualWalletScorecard(store)
  };
}

async function fetchLiveSymbolPrice(symbol) {
  try {
    const res = await fetch(`${CONFIG.endpoints.binanceFuturesBase}/ticker/price?symbol=${encodeURIComponent(symbol)}`);
    if (!res.ok) return null;
    const data = await res.json();
    const p = Number(data?.price);
    return Number.isFinite(p) && p > 0 ? p : null;
  } catch {
    return null;
  }
}

/**
 * Manually close an open trade in Wallet M at live market price (or explicit exitPrice).
 */
export async function closeManualWalletTrade(
  { id, symbol, exitPrice } = {},
  storePath = DEFAULT_STORE_PATH,
  { nowMs = Date.now(), feeAndSlippagePct = FEE_AND_SLIPPAGE_PCT } = {}
) {
  const store = await loadManualWalletStore(storePath);
  const normSym = symbol ? String(symbol).trim().toUpperCase() : '';
  const idx = store.openTrades.findIndex(
    (t) => (id && t.id === id) || (normSym && t.symbol.toUpperCase() === normSym)
  );
  if (idx === -1) {
    throw new Error(`No open trade found in Wallet M for ${symbol || id || 'request'}.`);
  }

  const trade = store.openTrades[idx];
  let resolvedExit = Number(exitPrice);
  if (!Number.isFinite(resolvedExit) || resolvedExit <= 0) {
    const live = await fetchLiveSymbolPrice(trade.symbol);
    resolvedExit = live || trade.lastPrice || trade.entryPrice;
  }

  const grossPnlPct = trade.tp1Filled
    ? calcLegPnlPct(trade.direction, trade.entryPrice, trade.tp1) * TP1_SCALE_OUT_PCT +
      calcLegPnlPct(trade.direction, trade.entryPrice, resolvedExit) * (1 - TP1_SCALE_OUT_PCT)
    : calcLegPnlPct(trade.direction, trade.entryPrice, resolvedExit);

  const netPnlPct = Number((grossPnlPct - feeAndSlippagePct).toFixed(3));
  const closedTrade = {
    ...trade,
    exitTime: new Date(nowMs).toISOString(),
    exitPrice: resolvedExit,
    exitReason: 'MANUAL_CLOSE',
    closedManually: true,
    netPnlPct
  };

  store.openTrades.splice(idx, 1);
  store.closedTrades.push(closedTrade);
  await saveManualWalletStore(store, storePath);

  return {
    trade: closedTrade,
    scorecard: buildManualWalletScorecard(store)
  };
}

/**
 * Called by live scanner loop: ONLY grades existing manually-opened trades.
 * Never auto-opens trades.
 */
export async function recordManualWalletMScan(source, tokens, storePath = DEFAULT_STORE_PATH) {
  if (source === 'sim' || !Array.isArray(tokens) || !tokens.length) {
    return { skipped: true, opened: 0, closed: 0, priceUpdated: 0 };
  }
  const store = await loadManualWalletStore(storePath);
  if (!store.openTrades.length) {
    return { skipped: false, opened: 0, closed: 0, priceUpdated: 0 };
  }
  const delta = gradeManualWalletOpenTrades(store, tokens);
  if (delta.closed > 0 || delta.priceUpdated > 0) {
    await saveManualWalletStore(store, storePath);
  }
  return { skipped: false, ...delta };
}

async function syncManualOpenTradePrices(store, storePath) {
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
    const delta = gradeManualWalletOpenTrades(store, pseudoTokens);
    if (delta.closed > 0 || delta.priceUpdated > 0) {
      await saveManualWalletStore(store, storePath);
    }
  } catch {
    // Non-blocking: fall back to last persisted price if offline
  }
}

export async function getManualWalletScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadManualWalletStore(storePath);
  await syncManualOpenTradePrices(store, storePath);
  return buildManualWalletScorecard(store);
}
