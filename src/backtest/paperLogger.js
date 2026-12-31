import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import {
  WALLET_A_SL_CAP_FRAC,
  fitOnlineWalletABrain,
  evaluateWalletAMlMonitor,
  loadWalletAMonV2,
  loadMarketBreadthFromCore25
} from '../engine/walletAMlMonitor.js';
import { recordV22SyncEvent } from '../engine/liveTape.js';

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
    vetoesLogged: [],
    mlBrain: null,
    mlDecisions: []
  };
}

export async function loadPaperStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  return {
    startedAt: parsed.startedAt || new Date().toISOString(),
    openTrades: Array.isArray(parsed.openTrades) ? parsed.openTrades : [],
    closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
    vetoesLogged: Array.isArray(parsed.vetoesLogged) ? parsed.vetoesLogged : [],
    mlBrain: parsed.mlBrain || null,
    mlDecisions: Array.isArray(parsed.mlDecisions) ? parsed.mlDecisions : []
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
  maxHoldMs = MAX_HOLD_MS,
  enableMl = false,
  monModel = null,
  liveTelemetryBySym = new Map(),
  flPct = NaN,
  brPct = NaN,
  decisionIdBySym = null,
  onPaperEvent = null
} = {}) {
  const priceBySymbol = new Map();
  for (const t of tokens) {
    if (t.symbol && Number.isFinite(t.price) && t.price > 0) {
      priceBySymbol.set(t.symbol, t.price);
    }
  }
  if (!Array.isArray(store.mlDecisions)) store.mlDecisions = [];
  if (enableMl && !store.mlBrain?.ready && (store.closedTrades?.length || 0) >= 25) {
    store.mlBrain = fitOnlineWalletABrain(store.closedTrades, { nowMs });
  }

  let opened = 0;
  let closed = 0;
  let vetoesAdded = 0;
  let priceUpdated = 0;
  let mlExits = 0;

  // 1. Grade open trades
  const stillOpen = [];
  for (const trade of store.openTrades) {
    const livePrice = priceBySymbol.get(trade.symbol);
    if (!livePrice) {
      stillOpen.push(trade);
      continue;
    }

    const isShort = trade.direction === 'SHORT';
    const isLong = !isShort;
    const liveCtx = liveTelemetryBySym.get(trade.symbol) || {};
    const bars1m = Array.isArray(liveCtx.bars1m)
      ? liveCtx.bars1m.filter((b) => Number(b[0]) + 60_000 > (Date.parse(trade.entryTime || '') || 0))
      : [];

    // Cap oversized uncapped SLs (e.g. MAGMAUSDT 35.2% -> 15%) when ML risk control is active
    if (enableMl && !trade.tp1Filled && trade.entryPrice > 0 && trade.stopLoss > 0) {
      const slDistFrac = Math.abs((trade.entryPrice - trade.stopLoss) / trade.entryPrice);
      if (slDistFrac > WALLET_A_SL_CAP_FRAC) {
        trade.rawStopLoss = trade.rawStopLoss || trade.stopLoss;
        trade.stopLoss = Number((isLong ? trade.entryPrice * (1 - WALLET_A_SL_CAP_FRAC) : trade.entryPrice * (1 + WALLET_A_SL_CAP_FRAC)).toPrecision(6));
        trade.initialStopLoss = trade.stopLoss;
        trade.slCapped = true;
        priceUpdated++;
      }
    }

    let exitPrice = null;
    let exitReason = null;
    const curRNow = ((isLong ? (livePrice - trade.entryPrice) : (trade.entryPrice - livePrice)) / trade.entryPrice) * 100;
    if (curRNow > Number(trade.mfePct ?? -999)) trade.mfePct = Number(curRNow.toFixed(3));
    if (curRNow < Number(trade.maePct ?? 999)) trade.maePct = Number(curRNow.toFixed(3));

    if (enableMl && bars1m.length) {
      for (const b of bars1m) {
        const o = Number(b[1]), h = Number(b[2]), l = Number(b[3]);
        const hiR = ((isLong ? (h - trade.entryPrice) : (trade.entryPrice - l)) / trade.entryPrice) * 100;
        const loR = ((isLong ? (l - trade.entryPrice) : (trade.entryPrice - h)) / trade.entryPrice) * 100;
        if (hiR > Number(trade.mfePct ?? -999)) trade.mfePct = Number(hiR.toFixed(3));
        if (loR < Number(trade.maePct ?? 999)) trade.maePct = Number(loR.toFixed(3));
        // Exact SL-before-TP intrabar wick check
        if (isShort ? h >= trade.stopLoss : l <= trade.stopLoss) {
          exitPrice = trade.stopLoss;
          exitReason = trade.tp1Filled ? 'BE_STOP' : (trade.slCapped ? 'SL_CAP_15' : 'HARD_SL');
          break;
        }
        if (isShort ? l <= trade.tp2 : h >= trade.tp2) {
          exitPrice = trade.tp2;
          exitReason = 'TP2_HIT';
          break;
        }
        if (!trade.tp1Filled && (isShort ? l <= trade.tp1 : h >= trade.tp1)) {
          trade.tp1Filled = true;
          trade.tp1FilledAt = new Date(Number(b[0]) + 60_000).toISOString();
          trade.stopLoss = trade.entryPrice;
          priceUpdated++;
        }
        void o;
      }
    } else {
      const slHit = isShort ? livePrice >= trade.stopLoss : livePrice <= trade.stopLoss;
      const tp1Hit = !trade.tp1Filled && (isShort ? livePrice <= trade.tp1 : livePrice >= trade.tp1);
      const tp2Hit = isShort ? livePrice <= trade.tp2 : livePrice >= trade.tp2;
      if (slHit) {
        exitPrice = trade.stopLoss;
        exitReason = trade.tp1Filled ? 'BE_STOP' : (trade.slCapped ? 'SL_CAP_15' : 'HARD_SL');
      } else if (tp2Hit) {
        exitPrice = trade.tp2;
        exitReason = 'TP2_HIT';
      } else if (tp1Hit) {
        trade.tp1Filled = true;
        trade.tp1FilledAt = new Date(nowMs).toISOString();
        trade.stopLoss = trade.entryPrice; // lock breakeven
        priceUpdated++;
      }
    }

    const ageMs = nowMs - new Date(trade.entryTime).getTime();
    if (enableMl) {
      const mlRes = evaluateWalletAMlMonitor(
        trade,
        {
          price: livePrice,
          frBps: liveCtx.frBps,
          dOi4Pct: liveCtx.dOi4Pct,
          priceSource: liveCtx.priceSource || 'binance_live',
          flPct,
          brPct
        },
        { monModel, mlBrain: store.mlBrain, nowMs, maxHoldMs }
      );
      if (JSON.stringify(trade.ml?.status) !== JSON.stringify(mlRes.status) || Math.abs((trade.ml?.pSL ?? -1) - (mlRes.telemetry.pSL ?? -1)) >= 0.005) {
        priceUpdated++;
      }
      trade.ml = mlRes.telemetry;
      if (exitPrice === null && mlRes.shouldClose) {
        exitPrice = livePrice;
        exitReason = mlRes.exitReason;
        mlExits++;
        store.mlDecisions.push({
          tradeId: trade.id,
          symbol: trade.symbol,
          state: trade.state,
          direction: trade.direction,
          exitReason,
          exitPrice,
          curRPct: mlRes.telemetry.curRPct,
          pSL: mlRes.telemetry.pSL,
          predR: mlRes.telemetry.predR,
          predP: mlRes.telemetry.predP,
          frBps: mlRes.telemetry.frBps,
          dOi4Pct: mlRes.telemetry.dOi4Pct,
          reason: mlRes.telemetry.reason,
          at: new Date(nowMs).toISOString()
        });
        if (store.mlDecisions.length > 200) store.mlDecisions = store.mlDecisions.slice(-200);
      }
    }
    if (exitPrice === null && ageMs >= maxHoldMs) {
      exitPrice = livePrice;
      exitReason = 'TIME_EXIT';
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
      if (onPaperEvent) {
        onPaperEvent({ kind: 'EXIT', tradeId: trade.id, decisionId: trade.decisionId || null, symbol: trade.symbol, exchange: trade.exchange, reason: exitReason, price: exitPrice, ts: nowMs });
      }
      closed++;
      if (enableMl) {
        store.mlBrain = fitOnlineWalletABrain(store.closedTrades, { nowMs });
      }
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
        if (onPaperEvent) {
          onPaperEvent({ kind: 'VETO', decisionId: decisionIdBySym?.get(token.symbol) || null, symbol: token.symbol, exchange: token.exchange, reason: token.vetoes[0].code, price: token.price, ts: nowMs });
        }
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
      const rawSl = Number(token.tradePlan.stopLoss);
      const isL = token.tradePlan.direction === 'LONG';
      const rawSlDistFrac = token.price > 0 ? Math.abs((token.price - rawSl) / token.price) : 0;
      const slCapped = Boolean(enableMl && rawSlDistFrac > WALLET_A_SL_CAP_FRAC);
      const effSl = slCapped
        ? Number((isL ? token.price * (1 - WALLET_A_SL_CAP_FRAC) : token.price * (1 + WALLET_A_SL_CAP_FRAC)).toPrecision(6))
        : rawSl;
      store.openTrades.push({
        id: `${token.symbol}-${nowMs}`,
        ...(decisionIdBySym?.get(token.symbol) ? { decisionId: decisionIdBySym.get(token.symbol) } : {}),
        symbol: token.symbol,
        exchange: token.exchange,
        state: code,
        direction: token.tradePlan.direction,
        convictionScore: token.convictionScore,
        entryTime: new Date(nowMs).toISOString(),
        entryPrice: token.price,
        lastPrice: token.price,
        stopLoss: effSl,
        initialStopLoss: effSl,
        rawStopLoss: rawSl,
        slCapped,
        tp1: token.tradePlan.tp1,
        tp2: token.tradePlan.tp2,
        tp1Filled: false,
        mfePct: 0,
        maePct: 0,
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
      if (onPaperEvent) {
        onPaperEvent({ kind: 'ENTRY', tradeId: `${token.symbol}-${nowMs}`, decisionId: decisionIdBySym?.get(token.symbol) || null, symbol: token.symbol, exchange: token.exchange, state: code, price: token.price, ts: nowMs });
      }
    }
  }

  return { opened, closed, vetoesAdded, priceUpdated, mlExits };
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
    recentVetoes: store.vetoesLogged.slice(-25).reverse(),
    mlBrain: store.mlBrain ? {
      model: store.mlBrain.model,
      ready: Boolean(store.mlBrain.ready),
      trainedOn: store.mlBrain.trainedOn || 0,
      lastFitAt: store.mlBrain.lastFitAt || null,
      sampleWinRatePct: store.mlBrain.sampleWinRatePct ?? null,
      sampleAvgPct: store.mlBrain.sampleAvgPct ?? null
    } : null,
    mlDecisions: (store.mlDecisions || []).slice(-20).reverse()
  };
}

async function fetchLiveTelemetryForOpen(openTrades = []) {
  const map = new Map();
  const base = CONFIG.endpoints.binanceFuturesBase;
  const origin = new URL(base).origin;
  await Promise.all(openTrades.slice(0, 20).map(async (t) => {
    const sym = t.symbol;
    const entry = {};
    try {
      const [kRes, pRes, oRes] = await Promise.all([
        fetch(`${base}/klines?symbol=${sym}&interval=1m&limit=3`, { signal: AbortSignal.timeout(4000) }).catch(() => null),
        fetch(`${base}/premiumIndex?symbol=${sym}`, { signal: AbortSignal.timeout(4000) }).catch(() => null),
        fetch(`${origin}/futures/data/openInterestHist?symbol=${sym}&period=1h&limit=8`, { signal: AbortSignal.timeout(4000) }).catch(() => null)
      ]);
      if (kRes?.ok) {
        const k = await kRes.json();
        if (Array.isArray(k) && k.length) { entry.bars1m = k; entry.priceSource = 'binance_1m'; }
      }
      if (pRes?.ok) {
        const pm = await pRes.json();
        if (pm?.lastFundingRate !== undefined) entry.frBps = Number(pm.lastFundingRate || 0) * 10000;
      }
      if (oRes?.ok) {
        const oi = await oRes.json();
        if (Array.isArray(oi) && oi.length >= 6) {
          const oi0 = Number(oi.at(-2)?.sumOpenInterest || 0);
          const oi4 = Number(oi.at(-6)?.sumOpenInterest || 0);
          if (oi0 > 0 && oi4 > 0) entry.dOi4Pct = ((oi0 - oi4) / oi4) * 100;
        }
      }
    } catch {}
    if (Object.keys(entry).length) map.set(sym, entry);
  }));
  return map;
}

export async function recordLiveScan(source, tokens, storePath = DEFAULT_STORE_PATH, opts = {}) {
  // Never pollute the real forward-test scorecard with simulator runs
  if (source === 'sim' || !Array.isArray(tokens) || !tokens.length) {
    return { skipped: true, opened: 0, closed: 0, vetoesAdded: 0, priceUpdated: 0, mlExits: 0 };
  }
  const store = await loadPaperStore(storePath);
  const [monModel, breadth, liveTelemetryBySym] = await Promise.all([
    opts.monModelLoader ? opts.monModelLoader() : loadWalletAMonV2(),
    opts.breadthLoader ? opts.breadthLoader() : loadMarketBreadthFromCore25(),
    store.openTrades?.length ? (opts.telemetryFetcher ? opts.telemetryFetcher(store.openTrades) : fetchLiveTelemetryForOpen(store.openTrades)) : Promise.resolve(new Map())
  ]);
  const delta = processScanIntoPaperStore(store, tokens, {
    enableMl: true,
    monModel,
    liveTelemetryBySym,
    flPct: breadth.flPct,
    brPct: breadth.brPct,
    decisionIdBySym: opts.decisionIdBySym || null,
    onPaperEvent: opts.onPaperEvent || null
  });
  if (delta.opened > 0 || delta.closed > 0 || delta.vetoesAdded > 0 || delta.priceUpdated > 0) {
    await savePaperStore(store, storePath);
  }
  if (opts.onOpenTradesSnapshot) opts.onOpenTradesSnapshot([...store.openTrades]);
  return { skipped: false, ...delta };
}

/**
 * Directly refreshes live prices, 1m wicks, funding, OI, and ML close-writer decisions
 * for every open Wallet A trade so protection stays active even if a token drops out of top-18 scan.
 */
export async function syncOpenTradePrices(store, storePath, opts = {}) {
  if (!store.openTrades?.length) return;
  try {
    const fetchFn = opts.fetchImpl || fetch;
    const [priceRes, monModel, breadth, liveTelemetryBySym] = await Promise.all([
      fetchFn(`${CONFIG.endpoints.binanceFuturesBase}/ticker/price`, { signal: AbortSignal.timeout(4500) }),
      opts.monModelLoader ? opts.monModelLoader() : loadWalletAMonV2(),
      opts.breadthLoader ? opts.breadthLoader() : loadMarketBreadthFromCore25(),
      opts.telemetryFetcher ? opts.telemetryFetcher(store.openTrades) : fetchLiveTelemetryForOpen(store.openTrades)
    ]);
    if (!priceRes.ok) return;
    const all = await priceRes.json();
    if (!Array.isArray(all)) return;

    const priceMap = new Map(all.map((x) => [x.symbol, Number(x.price)]));
    const pseudoTokens = store.openTrades
      .map((t) => {
        const bars = liveTelemetryBySym.get(t.symbol)?.bars1m;
        const barPx = Array.isArray(bars) && bars.length ? Number(bars.at(-1)?.[4] || 0) : 0;
        const px = barPx > 0 ? barPx : (priceMap.get(t.symbol) || t.lastPrice || 0);
        return px > 0 ? { symbol: t.symbol, price: px } : null;
      })
      .filter(Boolean);

    if (!pseudoTokens.length) return;
    const onSyncEvt = process.env.LIVE_TAPE_VERSION === 'v2_2'
      ? (e) => {
          if (e.kind === 'EXIT') {
            recordV22SyncEvent({ ...e, kind: 'SYNC_EXIT' }, { dir: opts.tapeDir }).catch(() => {});
          }
          if (opts.onPaperEvent) opts.onPaperEvent(e);
        }
      : (opts.onPaperEvent || null);
    const delta = processScanIntoPaperStore(store, pseudoTokens, {
      enableMl: true,
      monModel,
      liveTelemetryBySym,
      flPct: breadth.flPct,
      brPct: breadth.brPct,
      onPaperEvent: onSyncEvt
    });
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
