import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { isExcludedResMomSymbol } from './shadowWalletResMom.js';
import {
  fitOnlineWalletABrain,
  evaluateWalletAMlMonitor,
  loadWalletAMonV2,
  loadMarketBreadthFromCore25
} from '../engine/walletAMlMonitor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_c.json');
const CORE_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_c_core.json');
const CORE_EXCLUDE_STATES = ['WATCHLIST_SHORT', 'POS_FUND_PRE'];
const LIVE_EXCLUDE_STATES = ['WATCHLIST_SHORT'];

const ENTRY_STATES = new Set([
  'FLIP_SHORT',
  'STRONG_SHORT',
  'STRONG_LONG',
  'CAPITULATION_FLIP'
]);

const FEE_AND_SLIPPAGE_PCT = 0.12;
const TP1_SCALE_OUT_PCT = 0.5;
const MAX_HOLD_MS = 8 * 60 * 60 * 1000;

const LONG_SL_ATR_CAP = 1.8;
const WALLET_A_SL_CAP_FRAC = 0.15;
const SHORT_SL_MAX_PCT = 0.08; // Cap Short SL <= 8%
const PROFIT_LOCK_TRIGGER_ATR = 2.2;
const PROFIT_LOCK_LEVEL_ATR = 1.0;

const COMP_EQUITY_PCT = 0.10; // 10% of live realized equity
const MIN_MARGIN_USD = 60;
const MAX_MARGIN_USD = 250;

const WATCHLIST_TTL_MS = 8 * 60 * 60 * 1000;
const WATCHLIST_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const FUND_COOLDOWN_MS = 4 * 60 * 60 * 1000;

function emptyStore() {
  return {
    startedAt: new Date().toISOString(),
    openTrades: [],
    closedTrades: [],
    watchlist: {},
    watchlistCooldowns: {},
    watchlistFiresCount: 0,
    fundArmed: {},
    fundCooldowns: {},
    fundUnwindFiresCount: 0,
    posPreCooldowns: {},
    posPreFiresCount: 0,
    lastFundingMeta: {},
    thesisExitsCount: 0,
    profitLocksCount: 0,
    breadthSkipsCount: 0,
    floorGuardSkipsCount: 0,
    shortSlCapsCount: 0,
    lastBreadthGreenPct: 50,
    mlBrain: null,
    mlDecisions: [],
    mlExitsCount: 0
  };
}

export async function loadWalletCStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  return {
    startedAt: parsed.startedAt || new Date().toISOString(),
    openTrades: Array.isArray(parsed.openTrades) ? parsed.openTrades : [],
    closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
    watchlist: parsed.watchlist && typeof parsed.watchlist === 'object' ? parsed.watchlist : {},
    watchlistCooldowns: parsed.watchlistCooldowns && typeof parsed.watchlistCooldowns === 'object' ? parsed.watchlistCooldowns : {},
    watchlistFiresCount: Number(parsed.watchlistFiresCount || 0),
    fundArmed: parsed.fundArmed && typeof parsed.fundArmed === 'object' ? parsed.fundArmed : {},
    fundCooldowns: parsed.fundCooldowns && typeof parsed.fundCooldowns === 'object' ? parsed.fundCooldowns : {},
    fundUnwindFiresCount: Number(parsed.fundUnwindFiresCount || 0),
    posPreCooldowns: parsed.posPreCooldowns && typeof parsed.posPreCooldowns === 'object' ? parsed.posPreCooldowns : {},
    posPreFiresCount: Number(parsed.posPreFiresCount || 0),
    lastFundingMeta: parsed.lastFundingMeta && typeof parsed.lastFundingMeta === 'object' ? parsed.lastFundingMeta : {},
    thesisExitsCount: Number(parsed.thesisExitsCount || 0),
    profitLocksCount: Number(parsed.profitLocksCount || 0),
    breadthSkipsCount: Number(parsed.breadthSkipsCount || 0),
    floorGuardSkipsCount: Number(parsed.floorGuardSkipsCount || 0),
    shortSlCapsCount: Number(parsed.shortSlCapsCount || 0),
    lastBreadthGreenPct: Number.isFinite(parsed.lastBreadthGreenPct) ? parsed.lastBreadthGreenPct : 50,
    mlBrain: parsed.mlBrain || null,
    mlDecisions: Array.isArray(parsed.mlDecisions) ? parsed.mlDecisions : [],
    mlExitsCount: Number(parsed.mlExitsCount || 0)
  };
}

export async function saveWalletCStore(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

function calcLegPnlPct(direction, entryPrice, exitPrice) {
  return direction === 'SHORT'
    ? ((entryPrice - exitPrice) / entryPrice) * 100
    : ((exitPrice - entryPrice) / entryPrice) * 100;
}

function getWalletSizingState(store, {
  startingBalance = Number(process.env.PAPER_START_BALANCE || 1000),
  leverage = Number(process.env.PAPER_LEVERAGE || 3)
} = {}) {
  let realizedPnlUsd = 0;
  for (const t of store.closedTrades || []) {
    if (Number.isFinite(t.pnlUsd)) {
      realizedPnlUsd += t.pnlUsd;
    } else {
      const not = t.notionalUsd || (t.marginUsd || 100) * (t.leverage || leverage);
      realizedPnlUsd += (t.netPnlPct / 100) * not;
    }
  }
  const realizedEquity = startingBalance + realizedPnlUsd;
  const marginInUse = (store.openTrades || []).reduce((s, t) => s + (t.marginUsd || 100), 0);
  const availableBalance = realizedEquity - marginInUse;
  const rawMargin = realizedEquity * COMP_EQUITY_PCT;
  const nextMarginUsd = Number(Math.max(MIN_MARGIN_USD, Math.min(MAX_MARGIN_USD, rawMargin)).toFixed(2));
  return {
    startingBalance,
    leverage,
    realizedPnlUsd: Number(realizedPnlUsd.toFixed(2)),
    realizedEquity: Number(realizedEquity.toFixed(2)),
    marginInUse: Number(marginInUse.toFixed(2)),
    availableBalance: Number(availableBalance.toFixed(2)),
    nextMarginUsd,
    nextNotionalUsd: Number((nextMarginUsd * leverage).toFixed(2))
  };
}

/**
 * Wallet C (Champion + Cap Short SL <= 8% + 10% Equity Compounding Cap $250)
 * Completely isolated from Wallet A, Wallet B, and stateMachine.js:
 * 1. Dynamic 10% realized-equity margin sizing clamped [$60, $250] x 3x leverage
 * 2. Upgraded STRONG_LONG gate (Spot<90, Z>=1.0, OI>=10%, Fund<=0.01%)
 * 3. Breadth > 70% veto on STRONG_SHORT only
 * 4. Support-Floor Guard on FLIP_SHORT (distToLowAtr >= 1.0)
 * 5. Asymmetric SL Caps: Longs <= 1.8x ATR, Shorts <= 8.0%
 * 6. Mean Reversion Watchlist Sniper (WATCHLIST_SHORT)
 * 7. Two Funding-Clock engines: FUNDING_UNWIND (post-8h <= -0.05%) & POS_FUND_PRE (pre-8h >= +0.05%)
 * 8. Selective Thesis Exits: immediate FORCE_EXIT / SQUEEZE_TRAP; 2-scan THESIS_DEAD on WATCHLIST_SHORT only
 * 9. Post-TP1 Profit Lock: once TP1 filled & MFE >= 2.2x ATR -> lock SL to +1.0x ATR favorable
 */
export function processScanIntoWalletC(store, tokens = [], {
  nowMs = Date.now(),
  feeAndSlippagePct = FEE_AND_SLIPPAGE_PCT,
  maxHoldMs = MAX_HOLD_MS,
  isPriceOnlySync = false,
  snapMetaBySymbol = null,
  excludeStates = null,
  walletAStrongLongMode = false,
  enableMl = false,
  monModel = null,
  liveTelemetryBySym = new Map(),
  flPct = NaN,
  brPct = NaN,
  startingBalance = Number(process.env.PAPER_START_BALANCE || 1000),
  leverage = Number(process.env.PAPER_LEVERAGE || 3)
} = {}) {
  const excludedSet = excludeStates ? new Set(excludeStates) : null;
  const skipWatchlist = Boolean(excludedSet?.has('WATCHLIST_SHORT'));
  if (!store.watchlist || typeof store.watchlist !== 'object') store.watchlist = {};
  if (!store.watchlistCooldowns || typeof store.watchlistCooldowns !== 'object') store.watchlistCooldowns = {};
  if (!store.fundArmed || typeof store.fundArmed !== 'object') store.fundArmed = {};
  if (!store.fundCooldowns || typeof store.fundCooldowns !== 'object') store.fundCooldowns = {};
  if (!store.posPreCooldowns || typeof store.posPreCooldowns !== 'object') store.posPreCooldowns = {};
  if (!store.lastFundingMeta || typeof store.lastFundingMeta !== 'object') store.lastFundingMeta = {};
  if (!Array.isArray(store.mlDecisions)) store.mlDecisions = [];
  if (enableMl && !store.mlBrain?.ready && (store.closedTrades?.length || 0) >= 25) {
    store.mlBrain = fitOnlineWalletABrain(store.closedTrades, { nowMs });
  }

  const tokenBySymbol = new Map();
  for (const t of tokens) {
    if (t.symbol && Number.isFinite(t.price) && t.price > 0) {
      tokenBySymbol.set(t.symbol, t);
    }
  }

  let opened = 0;
  let closed = 0;
  let priceUpdated = 0;
  let thesisExits = 0;
  let profitLocks = 0;
  let watchlistChanged = 0;
  let fundChanged = 0;
  let mlExits = 0;

  // 1. Grade & manage open Wallet C trades
  const stillOpen = [];
  for (const trade of store.openTrades) {
    const tok = tokenBySymbol.get(trade.symbol);
    if (!tok) {
      stillOpen.push(trade);
      continue;
    }

    const livePrice = tok.price;
    const isShort = trade.direction === 'SHORT';
    const tradeAtr = trade.atr || trade.entryPrice * 0.015;

    // Track MFE in ATR units on every price tick/scan
    const favAtr = isShort
      ? (trade.entryPrice - livePrice) / tradeAtr
      : (livePrice - trade.entryPrice) / tradeAtr;
    if (favAtr > (trade.mfeAtr || 0)) {
      trade.mfeAtr = Number(favAtr.toFixed(2));
      priceUpdated++;
    }

    const slHit = isShort ? livePrice >= trade.stopLoss : livePrice <= trade.stopLoss;
    const tp1Hit = !trade.tp1Filled && (isShort ? livePrice <= trade.tp1 : livePrice >= trade.tp1);
    const tp2Hit = isShort ? livePrice <= trade.tp2 : livePrice >= trade.tp2;
    const ageMs = nowMs - new Date(trade.entryTime).getTime();
    const isWalletAStrongLong = trade.state === 'STRONG_LONG' && trade.strongLongMode === 'WALLET_A';

    let exitPrice = null;
    let exitReason = null;

    if (slHit) {
      exitPrice = trade.stopLoss;
      exitReason = trade.lockActive
        ? 'PROFIT_LOCK'
        : trade.tp1Filled
          ? 'BE_STOP'
          : trade.trailed
            ? 'TRAIL_STOP'
            : (isWalletAStrongLong && trade.slCapped ? 'SL_CAP_15' : 'HARD_SL');
    } else if (tp2Hit) {
      exitPrice = trade.tp2;
      exitReason = 'TP2_HIT';
    } else {
      if (tp1Hit) {
        trade.tp1Filled = true;
        trade.tp1FilledAt = new Date(nowMs).toISOString();
        trade.stopLoss = trade.entryPrice;
        priceUpdated++;
      }

      // Post-TP1 Profit Lock: >= 2.2x ATR MFE -> ratchet SL to +1.0x ATR favorable
      // (skipped for Wallet-A-style STRONG_LONG trades which use pure TP1->BE / TP2 / TIME_EXIT)
      if (!isWalletAStrongLong && trade.tp1Filled && !trade.lockActive && tradeAtr > 0 && (trade.mfeAtr || 0) >= PROFIT_LOCK_TRIGGER_ATR) {
        const lockLevel = Number((isShort
          ? trade.entryPrice - tradeAtr * PROFIT_LOCK_LEVEL_ATR
          : trade.entryPrice + tradeAtr * PROFIT_LOCK_LEVEL_ATR
        ).toPrecision(6));
        const validLock = isShort
          ? lockLevel < trade.stopLoss && lockLevel > livePrice
          : lockLevel > trade.stopLoss && lockLevel < livePrice;
        if (validLock) {
          trade.stopLoss = lockLevel;
          trade.lockActive = true;
          trade.lockActivatedAt = new Date(nowMs).toISOString();
          profitLocks++;
          priceUpdated++;
        }
      }

      // Selective live position-aware thesis exits (only on full scans; skipped on Wallet-A STRONG_LONG)
      if (!isPriceOnlySync && !isWalletAStrongLong && tok.state?.code) {
        const liveState = tok.state.code;
        if (trade.currentScannerState !== liveState) {
          trade.currentScannerState = liveState;
          priceUpdated++;
        }

        const spotCvd = tok.metrics?.spotCvdSlope ?? 0;
        const struct = tok.metrics?.structure || {};
        const curPnlPct = calcLegPnlPct(trade.direction, trade.entryPrice, livePrice);

        const immediateKill =
          liveState === 'FORCE_EXIT' ||
          (isShort && liveState === 'SQUEEZE_TRAP');

        const allowThesisDead = trade.state === 'WATCHLIST_SHORT';
        const opposingSignal = allowThesisDead && (
          liveState === 'CAPITULATION_FLIP' ||
          liveState === 'STRONG_LONG' ||
          (curPnlPct < -0.5 && struct.bosBullish && spotCvd >= 12)
        );

        if (immediateKill) {
          exitPrice = livePrice;
          exitReason = liveState === 'SQUEEZE_TRAP' ? 'SQUEEZE_EXIT' : 'FORCE_EXIT';
          thesisExits++;
        } else if (opposingSignal) {
          trade.invalidStreak = (trade.invalidStreak || 0) + 1;
          priceUpdated++;
          if (trade.invalidStreak >= 2) {
            exitPrice = livePrice;
            exitReason = 'THESIS_DEAD';
            thesisExits++;
          }
        } else if (trade.invalidStreak) {
          trade.invalidStreak = 0;
          priceUpdated++;
        }

        // Profit-only NEAR_EXHAUSTION trailing stop for LONG positions
        if (exitPrice === null && !isShort && curPnlPct >= 1.0) {
          if (liveState === 'NEAR_EXHAUSTION' && spotCvd <= -4) {
            trade.exhaustStreak = (trade.exhaustStreak || 0) + 1;
            priceUpdated++;
            if (trade.exhaustStreak >= 2) {
              const trailLevel = Number(Math.max(
                trade.entryPrice,
                struct.lastHigherLow || trade.entryPrice
              ).toPrecision(6));
              if (trailLevel > trade.stopLoss && trailLevel < livePrice) {
                trade.stopLoss = trailLevel;
                trade.trailed = true;
              }
            }
          } else if (trade.exhaustStreak) {
            trade.exhaustStreak = 0;
            priceUpdated++;
          }
        }
      }

      if (exitPrice === null && enableMl) {
        const liveCtx = liveTelemetryBySym?.get?.(trade.symbol) || {};
        const curRNow = trade.entryPrice > 0
          ? ((isShort ? (trade.entryPrice - livePrice) : (livePrice - trade.entryPrice)) / trade.entryPrice) * 100
          : 0;
        if (curRNow > Number(trade.mfePct ?? -999)) trade.mfePct = Number(curRNow.toFixed(3));
        if (curRNow < Number(trade.maePct ?? 999)) trade.maePct = Number(curRNow.toFixed(3));
        const bars1m = Array.isArray(liveCtx.bars1m)
          ? liveCtx.bars1m.filter((b) => Array.isArray(b) && Number(b[0]) + 60_000 > (Date.parse(trade.entryTime || '') || 0))
          : [];
        for (const b of bars1m) {
          const h = Number(b[2]), l = Number(b[3]);
          if (!(h > 0 && l > 0 && trade.entryPrice > 0)) continue;
          const hiR = ((isShort ? (trade.entryPrice - l) : (h - trade.entryPrice)) / trade.entryPrice) * 100;
          const loR = ((isShort ? (trade.entryPrice - h) : (l - trade.entryPrice)) / trade.entryPrice) * 100;
          if (hiR > Number(trade.mfePct ?? -999)) trade.mfePct = Number(hiR.toFixed(3));
          if (loR < Number(trade.maePct ?? 999)) trade.maePct = Number(loR.toFixed(3));
        }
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
        if (mlRes.shouldClose) {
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
    }

    if (exitPrice !== null) {
      const grossPnlPct = trade.tp1Filled
        ? calcLegPnlPct(trade.direction, trade.entryPrice, trade.tp1) * TP1_SCALE_OUT_PCT +
          calcLegPnlPct(trade.direction, trade.entryPrice, exitPrice) * (1 - TP1_SCALE_OUT_PCT)
        : calcLegPnlPct(trade.direction, trade.entryPrice, exitPrice);

      const netPnlPct = Number((grossPnlPct - feeAndSlippagePct).toFixed(3));
      const tMargin = trade.marginUsd || 100;
      const tLev = trade.leverage || leverage;
      const tNotional = trade.notionalUsd || Number((tMargin * tLev).toFixed(2));
      const pnlUsd = Number(((netPnlPct / 100) * tNotional).toFixed(2));

      store.closedTrades.push({
        ...trade,
        marginUsd: tMargin,
        leverage: tLev,
        notionalUsd: tNotional,
        exitTime: new Date(nowMs).toISOString(),
        exitPrice,
        exitReason,
        netPnlPct,
        pnlUsd
      });
      closed++;
      if (enableMl) {
        store.mlBrain = fitOnlineWalletABrain(store.closedTrades, { nowMs });
      }
    } else {
      if (trade.lastPrice !== livePrice) priceUpdated++;
      trade.lastPrice = livePrice;
      trade.lastUpdatedAt = new Date(nowMs).toISOString();
      stillOpen.push(trade);
    }
  }
  store.openTrades = stillOpen;
  store.profitLocksCount = (store.profitLocksCount || 0) + profitLocks;
  store.thesisExitsCount = (store.thesisExitsCount || 0) + thesisExits;
  store.mlExitsCount = (store.mlExitsCount || 0) + mlExits;

  if (isPriceOnlySync) {
    return { opened, closed, priceUpdated, thesisExits, profitLocks, watchlistChanged, fundChanged, mlExits };
  }

  const openSymbols = new Set(store.openTrades.map((t) => t.symbol));

  // Helper to allocate compounding margin per new trade
  const tryOpenTrade = (tradeObj) => {
    const sizing = getWalletSizingState(store, { startingBalance, leverage });
    if (sizing.availableBalance < sizing.nextMarginUsd) return false;
    store.openTrades.push({
      ...tradeObj,
      marginUsd: sizing.nextMarginUsd,
      leverage: sizing.leverage,
      notionalUsd: sizing.nextNotionalUsd,
      mfeAtr: 0,
      lockActive: false
    });
    openSymbols.add(tradeObj.symbol);
    opened++;
    return true;
  };

  const getDistToLowAtr = (token, atr) => {
    const meta = snapMetaBySymbol instanceof Map
      ? snapMetaBySymbol.get(token.symbol)
      : snapMetaBySymbol?.[token.symbol];
    const lowRef = (meta && meta.low48 > 0)
      ? meta.low48
      : (token.metrics?.structure?.recentSwingLow || 0);
    if (lowRef <= 0 || atr <= 0) return 99;
    return (token.price - lowRef) / atr;
  };

  // Market breadth (% of scanned universe green over 24h)
  const greenCount = tokens.filter((t) => (t.change24hPct ?? 0) > 0).length;
  const breadthGreenPct = tokens.length ? Number(((greenCount / tokens.length) * 100).toFixed(1)) : 50;
  store.lastBreadthGreenPct = breadthGreenPct;

  // Prune expired cooldowns
  for (const mapName of ['watchlistCooldowns', 'fundCooldowns', 'posPreCooldowns']) {
    for (const [sym, untilMs] of Object.entries(store[mapName])) {
      if (nowMs >= untilMs) {
        delete store[mapName][sym];
        if (mapName === 'watchlistCooldowns') watchlistChanged++;
        else fundChanged++;
      }
    }
  }

  // 2a. Arm Mean Reversion Watchlist Sniper (skipped when WATCHLIST_SHORT excluded, e.g. C-Core challenger)
  for (const token of skipWatchlist ? [] : tokens) {
    const sym = token.symbol;
    if (!sym || store.watchlist[sym] || (store.watchlistCooldowns[sym] || 0) > nowMs) continue;
    const code = token.state?.code;
    const z = token.metrics?.zScore ?? 0;
    const chg24h = token.change24hPct ?? 0;
    let trigger = null;
    if (code === 'SQUEEZE_TRAP') trigger = 'SQUEEZE_TRAP';
    else if (code === 'NEAR_EXHAUSTION') trigger = 'NEAR_EXHAUSTION';
    else if (chg24h >= 20 && z >= 2.0) trigger = 'PARABOLIC_Z';

    if (trigger) {
      const oiUsd = token.metrics?.oiUsd || 0;
      const atr = token.metrics?.volRegime?.atr || token.price * 0.015;
      store.watchlist[sym] = {
        symbol: sym,
        exchange: token.exchange || 'BINANCE',
        trigger,
        armedAtMs: nowMs,
        peakPrice: token.price,
        peakTsMs: nowMs,
        peakOi: oiUsd,
        lastPrice: token.price,
        lastVwap: token.metrics?.vwap || 0,
        lastZScore: Number(z.toFixed(2)),
        lastSpotCvd: Number((token.metrics?.spotCvdSlope ?? 0).toFixed(1)),
        lastOiChangePct: Number((token.metrics?.oiChangePct ?? 0).toFixed(1)),
        lastState: code || 'UNKNOWN',
        pullbackPct: 0,
        minsSincePeak: 0,
        estSl: Number((token.price + atr * 0.5).toPrecision(6)),
        gates: { vetoClear: false, hold15m: false, pullback: false, cvd: false, oiFade: false },
        readyCount: 0,
        lastUpdatedAt: new Date(nowMs).toISOString()
      };
      watchlistChanged++;
    }
  }

  // 2b. Evaluate armed Watchlist Sniper & fire WATCHLIST_SHORT
  for (const [sym, wl] of skipWatchlist ? [] : Object.entries(store.watchlist)) {
    if (nowMs - wl.armedAtMs > WATCHLIST_TTL_MS) {
      delete store.watchlist[sym];
      watchlistChanged++;
      continue;
    }
    const token = tokenBySymbol.get(sym);
    if (!token) continue;

    const price = token.price;
    const vwap = token.metrics?.vwap || 0;
    const z = token.metrics?.zScore ?? 0;
    const atr = token.metrics?.volRegime?.atr || price * 0.015;
    const spotCvd = token.metrics?.spotCvdSlope ?? 0;
    const oiUsd = token.metrics?.oiUsd || 0;
    const oiChangePct = token.metrics?.oiChangePct ?? 0;
    const oiDivergenceBearish = Boolean(token.metrics?.oiDivergenceBearish);
    const code = token.state?.code || 'UNKNOWN';

    if (price > wl.peakPrice) {
      wl.peakPrice = price;
      wl.peakTsMs = nowMs;
    }
    if (oiUsd > (wl.peakOi || 0)) {
      wl.peakOi = oiUsd;
    }

    if (vwap > 0 && price <= vwap) {
      delete store.watchlist[sym];
      watchlistChanged++;
      continue;
    }

    const minsSincePeak = Number(((nowMs - wl.peakTsMs) / 60_000).toFixed(1));
    const pullbackPct = Number((((wl.peakPrice - price) / wl.peakPrice) * 100).toFixed(2));
    const vetoClear = code !== 'SQUEEZE_TRAP' && (!token.vetoes || token.vetoes.length === 0);
    const hold15m = minsSincePeak >= 15;
    const pullbackOk = pullbackPct >= 1.5 && pullbackPct <= 6.0 && z >= 0.8 && vwap > 0 && price > vwap * 1.015;
    const cvdOk = spotCvd <= -15;
    const oiFadeOk = oiChangePct <= -1.0 || (wl.peakOi > 0 && oiUsd < wl.peakOi * 0.985) || oiDivergenceBearish;

    const estSl = Number(Math.min(wl.peakPrice + atr * 0.5, price * (1 + SHORT_SL_MAX_PCT)).toPrecision(6));
    const readyCount = [vetoClear, hold15m, pullbackOk, cvdOk, oiFadeOk].filter(Boolean).length;

    wl.lastPrice = price;
    wl.lastVwap = vwap;
    wl.lastZScore = Number(z.toFixed(2));
    wl.lastSpotCvd = Number(spotCvd.toFixed(1));
    wl.lastOiChangePct = Number(oiChangePct.toFixed(1));
    wl.lastState = code;
    wl.pullbackPct = pullbackPct;
    wl.minsSincePeak = minsSincePeak;
    wl.estSl = estSl;
    wl.gates = { vetoClear, hold15m, pullback: pullbackOk, cvd: cvdOk, oiFade: oiFadeOk };
    wl.readyCount = readyCount;
    wl.lastUpdatedAt = new Date(nowMs).toISOString();
    watchlistChanged++;

    if (vetoClear && hold15m && pullbackOk && cvdOk && oiFadeOk && !openSymbols.has(sym)) {
      const slDistPct = ((estSl - price) / price) * 100;
      const tp1 = Number(vwap.toPrecision(6));
      const tp1DistPct = ((price - tp1) / price) * 100;
      if (slDistPct >= 1.2 && slDistPct <= 8.0 && tp1DistPct >= 1.5) {
        const tp2 = Number(Math.max(price * 0.7, Math.min(vwap - atr * 1.5, price - (estSl - price) * 1.8)).toPrecision(6));
        const ok = tryOpenTrade({
          id: `C-WL-${sym}-${nowMs}`,
          symbol: sym,
          exchange: token.exchange || wl.exchange || 'BINANCE',
          state: 'WATCHLIST_SHORT',
          watchlistTrigger: wl.trigger,
          currentScannerState: code,
          direction: 'SHORT',
          convictionScore: token.convictionScore || 75,
          entryTime: new Date(nowMs).toISOString(),
          entryPrice: price,
          lastPrice: price,
          stopLoss: estSl,
          initialStopLoss: estSl,
          tp1,
          tp2,
          atr,
          tp1Filled: false,
          trailed: false,
          invalidStreak: 0,
          exhaustStreak: 0
        });
        if (ok) {
          delete store.watchlist[sym];
          store.watchlistCooldowns[sym] = nowMs + WATCHLIST_COOLDOWN_MS;
          store.watchlistFiresCount = (store.watchlistFiresCount || 0) + 1;
        }
      }
    }
  }

  // 2c. Funding-Clock Engine #1: FUNDING_UNWIND (Post-8h negative funding <= -0.05%)
  for (const token of tokens) {
    const sym = token.symbol;
    const fc = token.metrics?.fundingClock;
    if (!sym || !fc) continue;
    const fundPct = token.metrics?.fundingRatePct ?? 0;
    const nextIso = fc.nextSettlementIso || '';
    const minsRem = fc.minsRemaining ?? 999;
    const prev = store.lastFundingMeta[sym];

    if (
      prev &&
      prev.fundingRatePct <= -0.05 &&
      !store.fundArmed[sym] &&
      (store.fundCooldowns[sym] || 0) <= nowMs
    ) {
      const crossedIso = prev.nextSettlementIso && nextIso && nextIso !== prev.nextSettlementIso;
      const wrappedClock = prev.minsRemaining <= 10 && minsRem >= 400;
      if (crossedIso || wrappedClock) {
        store.fundArmed[sym] = {
          symbol: sym,
          exchange: token.exchange || 'BINANCE',
          armedAtMs: nowMs,
          fundingRatePct: prev.fundingRatePct,
          payoutPrice: token.price,
          payoutHigh: token.price,
          lastPrice: token.price,
          lastSpotCvd: Number((token.metrics?.spotCvdSlope ?? 0).toFixed(1)),
          minsPost: 0,
          lastUpdatedAt: new Date(nowMs).toISOString()
        };
        fundChanged++;
      }
    }

    store.lastFundingMeta[sym] = {
      nextSettlementIso: nextIso,
      minsRemaining: minsRem,
      fundingRatePct: fundPct,
      seenAtMs: nowMs
    };
  }

  for (const [sym, fa] of Object.entries(store.fundArmed)) {
    const minsPost = (nowMs - fa.armedAtMs) / 60_000;
    if (minsPost > 25) {
      delete store.fundArmed[sym];
      fundChanged++;
      continue;
    }
    const token = tokenBySymbol.get(sym);
    if (!token) continue;

    const price = token.price;
    const vwap = token.metrics?.vwap || 0;
    const atr = token.metrics?.volRegime?.atr || price * 0.015;
    const spotCvd = token.metrics?.spotCvdSlope ?? 0;
    const code = token.state?.code || 'UNKNOWN';

    if (price > fa.payoutHigh) fa.payoutHigh = price;
    fa.lastPrice = price;
    fa.lastSpotCvd = Number(spotCvd.toFixed(1));
    fa.minsPost = Number(minsPost.toFixed(1));
    fa.lastUpdatedAt = new Date(nowMs).toISOString();
    fundChanged++;

    if (minsPost >= 2 && minsPost <= 25 && !openSymbols.has(sym)) {
      const notVetoed = code !== 'SQUEEZE_TRAP' && (!token.vetoes || token.vetoes.length === 0);
      if (notVetoed && spotCvd <= -10 && price < fa.payoutPrice * 0.996 && (vwap <= 0 || price > vwap * 0.98)) {
        const sl = Number(Math.min(fa.payoutHigh + atr * 0.5, price * (1 + SHORT_SL_MAX_PCT)).toPrecision(6));
        const slDistPct = ((sl - price) / price) * 100;
        if (slDistPct >= 1.2 && slDistPct <= 6.0) {
          const tp1 = Number((price - atr * 1.5).toPrecision(6));
          const tp2 = Number((price - atr * 3.2).toPrecision(6));
          const ok = tryOpenTrade({
            id: `C-FU-${sym}-${nowMs}`,
            symbol: sym,
            exchange: token.exchange || fa.exchange || 'BINANCE',
            state: 'FUNDING_UNWIND',
            currentScannerState: code,
            direction: 'SHORT',
            convictionScore: token.convictionScore || 72,
            entryTime: new Date(nowMs).toISOString(),
            entryPrice: price,
            lastPrice: price,
            stopLoss: sl,
            initialStopLoss: sl,
            tp1,
            tp2,
            atr,
            tp1Filled: false,
            trailed: false,
            invalidStreak: 0,
            exhaustStreak: 0
          });
          if (ok) {
            delete store.fundArmed[sym];
            store.fundCooldowns[sym] = nowMs + FUND_COOLDOWN_MS;
            store.fundUnwindFiresCount = (store.fundUnwindFiresCount || 0) + 1;
          }
        }
      }
    }
  }

  // 2d. Funding-Clock Engine #2: POS_FUND_PRE removed (existing closed history preserved).

  // 2e. Main Entry States (Champion Filters + Asymmetric SL Caps + Compounding Sizing)
  for (const token of tokens) {
    const code = token.state?.code;
    if (
      !ENTRY_STATES.has(code) ||
      excludedSet?.has(code) ||
      openSymbols.has(token.symbol) ||
      !token.tradePlan?.stopLoss ||
      !token.tradePlan?.tp1 ||
      !token.tradePlan?.tp2
    ) {
      continue;
    }

    const atr = token.metrics?.volRegime?.atr || token.price * 0.015;

    const useWalletASl = code === 'STRONG_LONG' && walletAStrongLongMode;

    if (code === 'STRONG_LONG' && !useWalletASl) {
      const spotCvd = token.metrics?.spotCvdSlope ?? 0;
      const zScore = token.metrics?.zScore ?? 0;
      const oiChg = token.metrics?.oiChangePct ?? 0;
      const fundingPct = token.metrics?.fundingRatePct ?? 0;
      if (spotCvd >= 90 || zScore < 1.0 || oiChg < 10 || fundingPct > 0.01) {
        continue;
      }
    }

    // Breadth > 70% Veto on STRONG_SHORT only
    if (code === 'STRONG_SHORT' && breadthGreenPct > 70) {
      store.breadthSkipsCount = (store.breadthSkipsCount || 0) + 1;
      continue;
    }

    // Support-Floor Guard on FLIP_SHORT (must have >= 1.0x ATR room above 48-bar low)
    if (code === 'FLIP_SHORT') {
      const distToLowAtr = getDistToLowAtr(token, atr);
      if (distToLowAtr < 1.0) {
        store.floorGuardSkipsCount = (store.floorGuardSkipsCount || 0) + 1;
        continue;
      }
    }

    const dir = token.tradePlan.direction;
    const rawSl = Number(token.tradePlan.stopLoss);
    let cappedSl = rawSl;
    let slCapped = false;
    if (useWalletASl) {
      // Exact Wallet A STRONG_LONG stop loss: no 1.8x ATR cap, only 15% max distance guard
      const rawSlDistFrac = token.price > 0 ? Math.abs((token.price - rawSl) / token.price) : 0;
      if (rawSlDistFrac > WALLET_A_SL_CAP_FRAC) {
        cappedSl = Number((token.price * (1 - WALLET_A_SL_CAP_FRAC)).toPrecision(6));
        slCapped = true;
      }
    } else if (dir === 'LONG') {
      cappedSl = Number(Math.max(cappedSl, token.price - atr * LONG_SL_ATR_CAP).toPrecision(6));
    } else if (dir === 'SHORT') {
      const maxShortSl = token.price * (1 + SHORT_SL_MAX_PCT);
      if (cappedSl > maxShortSl) {
        cappedSl = Number(maxShortSl.toPrecision(6));
        store.shortSlCapsCount = (store.shortSlCapsCount || 0) + 1;
      }
    }

    tryOpenTrade({
      id: `C-${token.symbol}-${nowMs}`,
      symbol: token.symbol,
      exchange: token.exchange,
      state: code,
      currentScannerState: code,
      direction: dir,
      convictionScore: token.convictionScore,
      entryTime: new Date(nowMs).toISOString(),
      entryPrice: token.price,
      lastPrice: token.price,
      stopLoss: cappedSl,
      initialStopLoss: cappedSl,
      ...(useWalletASl ? { strongLongMode: 'WALLET_A', rawStopLoss: rawSl, slCapped } : {}),
      ...(enableMl || walletAStrongLongMode ? {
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
      } : {}),
      tp1: token.tradePlan.tp1,
      tp2: token.tradePlan.tp2,
      atr,
      tp1Filled: false,
      trailed: false,
      invalidStreak: 0,
      exhaustStreak: 0
    });
  }

  return { opened, closed, priceUpdated, thesisExits, profitLocks, watchlistChanged, fundChanged, mlExits };
}

export function buildWalletCScorecard(store, {
  startingBalance = Number(process.env.PAPER_START_BALANCE || 1000),
  leverage = Number(process.env.PAPER_LEVERAGE || 3)
} = {}) {
  const closed = store.closedTrades || [];
  const open = store.openTrades || [];

  const wins = closed.filter((t) => t.netPnlPct > 0);
  const losses = closed.filter((t) => t.netPnlPct <= 0);
  const grossWinUsd = wins.reduce((s, t) => s + Math.max(0, t.pnlUsd ?? 0), 0);
  const grossLossUsd = Math.abs(losses.reduce((s, t) => s + Math.min(0, t.pnlUsd ?? 0), 0));
  const grossWinPct = wins.reduce((s, t) => s + t.netPnlPct, 0);
  const grossLossPct = Math.abs(losses.reduce((s, t) => s + t.netPnlPct, 0));
  const netPnlPct = Number((grossWinPct - grossLossPct).toFixed(2));
  const profitFactor = grossLossUsd > 0
    ? Number((grossWinUsd / grossLossUsd).toFixed(2))
    : grossWinUsd > 0 ? 99 : 0;

  let realizedPnlUsd = 0;
  const closedWithUsd = closed.map((t) => {
    const m = t.marginUsd || 100;
    const lev = t.leverage || leverage;
    const not = t.notionalUsd || Number((m * lev).toFixed(2));
    const pnlUsd = Number.isFinite(t.pnlUsd) ? t.pnlUsd : Number(((t.netPnlPct / 100) * not).toFixed(2));
    realizedPnlUsd += pnlUsd;
    return { ...t, marginUsd: m, leverage: lev, notionalUsd: not, pnlUsd };
  });

  let unrealizedPnlUsd = 0;
  let marginInUse = 0;
  const openWithUsd = open.map((t) => {
    const m = t.marginUsd || 100;
    const lev = t.leverage || leverage;
    const not = t.notionalUsd || Number((m * lev).toFixed(2));
    marginInUse += m;
    const curPrice = t.lastPrice || t.entryPrice;
    const rawPct = t.tp1Filled
      ? calcLegPnlPct(t.direction, t.entryPrice, t.tp1) * TP1_SCALE_OUT_PCT +
        calcLegPnlPct(t.direction, t.entryPrice, curPrice) * (1 - TP1_SCALE_OUT_PCT)
      : calcLegPnlPct(t.direction, t.entryPrice, curPrice);
    const uUsd = Number(((rawPct / 100) * not).toFixed(2));
    unrealizedPnlUsd += uUsd;
    return {
      ...t,
      marginUsd: m,
      leverage: lev,
      notionalUsd: not,
      unrealizedPnlPct: Number(rawPct.toFixed(2)),
      unrealizedPnlUsd: uUsd
    };
  });

  realizedPnlUsd = Number(realizedPnlUsd.toFixed(2));
  unrealizedPnlUsd = Number(unrealizedPnlUsd.toFixed(2));
  marginInUse = Number(marginInUse.toFixed(2));
  const equity = Number((startingBalance + realizedPnlUsd + unrealizedPnlUsd).toFixed(2));
  const availableBalance = Number((startingBalance + realizedPnlUsd - marginInUse).toFixed(2));
  const returnPct = Number((((equity - startingBalance) / startingBalance) * 100).toFixed(2));
  const nextMarginUsd = Number(
    Math.max(MIN_MARGIN_USD, Math.min(MAX_MARGIN_USD, (startingBalance + realizedPnlUsd) * COMP_EQUITY_PCT)).toFixed(2)
  );
  const nextNotionalUsd = Number((nextMarginUsd * leverage).toFixed(2));

  const byState = {};
  const exitReasons = {};
  for (const t of closedWithUsd) {
    exitReasons[t.exitReason] = (exitReasons[t.exitReason] || 0) + 1;
    if (!byState[t.state]) byState[t.state] = { trades: 0, wins: 0, netPnlPct: 0, netPnlUsd: 0 };
    byState[t.state].trades++;
    if (t.netPnlPct > 0) byState[t.state].wins++;
    byState[t.state].netPnlPct = Number((byState[t.state].netPnlPct + t.netPnlPct).toFixed(2));
    byState[t.state].netPnlUsd = Number((byState[t.state].netPnlUsd + t.pnlUsd).toFixed(2));
  }
  for (const k of Object.keys(byState)) {
    byState[k].winRatePct = Number(((byState[k].wins / byState[k].trades) * 100).toFixed(1));
  }

  const watchlistEntries = Object.values(store.watchlist || {}).sort(
    (a, b) => (b.readyCount || 0) - (a.readyCount || 0) || (b.pullbackPct || 0) - (a.pullbackPct || 0)
  );
  const fundArmedEntries = Object.values(store.fundArmed || {}).sort(
    (a, b) => (a.minsPost || 0) - (b.minsPost || 0)
  );

  const fOrigin = new URL(CONFIG.endpoints.binanceFuturesBase).origin;
  const wsStreamBase = `${fOrigin.replace('https://fapi.', 'wss://fstream.')}/stream`;

  return {
    name: 'Wallet C (Champion · 10% Comp Cap $250)',
    rulesSummary: '10% Equity Comp ($60–$250 × 3x) · Short SL ≤ 8% · Long SL ≤ 1.8×ATR · Breadth>70% SS Veto · Floor Guard · Profit Lock (+1×ATR) · Watchlist + 8h Funding Engines',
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
      positionMarginUsd: nextMarginUsd,
      minMarginUsd: MIN_MARGIN_USD,
      maxMarginUsd: MAX_MARGIN_USD,
      compPct: COMP_EQUITY_PCT * 100,
      leverage,
      notionalUsd: nextNotionalUsd
    },
    openCount: open.length,
    closedCount: closed.length,
    watchlistCount: watchlistEntries.length,
    watchlistFiresCount: store.watchlistFiresCount || 0,
    watchlistEntries,
    fundArmedCount: fundArmedEntries.length,
    fundArmedEntries,
    fundUnwindFiresCount: store.fundUnwindFiresCount || 0,
    posPreFiresCount: store.posPreFiresCount || 0,
    thesisExitsCount: store.thesisExitsCount || 0,
    profitLocksCount: store.profitLocksCount || 0,
    breadthSkipsCount: store.breadthSkipsCount || 0,
    floorGuardSkipsCount: store.floorGuardSkipsCount || 0,
    shortSlCapsCount: store.shortSlCapsCount || 0,
    lastBreadthGreenPct: store.lastBreadthGreenPct ?? 50,
    wins: wins.length,
    losses: losses.length,
    winRatePct: closed.length ? Number(((wins.length / closed.length) * 100).toFixed(1)) : 0,
    profitFactor,
    netPnlPct,
    exitReasons,
    byState,
    openTrades: openWithUsd,
    recentClosedTrades: closedWithUsd.slice(-25).reverse()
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
        if (Array.isArray(k) && k.length && Array.isArray(k[0])) { entry.bars1m = k; entry.priceSource = 'binance_1m'; }
      }
      if (pRes?.ok) {
        const pm = await pRes.json();
        if (pm && !Array.isArray(pm) && pm.lastFundingRate !== undefined) entry.frBps = Number(pm.lastFundingRate || 0) * 10000;
      }
      if (oRes?.ok) {
        const oi = await oRes.json();
        if (Array.isArray(oi) && oi.length >= 6 && oi.at(-2)?.sumOpenInterest !== undefined) {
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

export function buildLiveWalletCScorecard(store, options = {}) {
  const card = buildWalletCScorecard(store, options);
  const inactiveWatchlistEntries = card.watchlistEntries;
  return {
    ...card,
    name: 'Wallet C (Champion · 10% Comp Cap $250 · Watchlist Short Disabled · Wallet A STRONG_LONG + ML)',
    rulesSummary: '10% Equity Comp ($60–$250 × 3x) · STRONG_LONG = Wallet A (unfiltered, SL≤15%, TP1→BE/TP2/8h) · Wallet A Raw ML Monitor/Writer (MonV2 + Ridge/Logit + M5) · Short SL ≤ 8% · Breadth>70% SS Veto · Floor Guard · Profit Lock (+1×ATR, other states) · Watchlist Short Disabled · 8h Funding (FUNDING_UNWIND; POS_FUND_PRE history kept)',
    watchlistShortEnabled: false,
    walletAStrongLongMode: true,
    mlEnabled: true,
    mlExitsCount: store.mlExitsCount || 0,
    mlBrain: store.mlBrain ? {
      model: store.mlBrain.model,
      ready: Boolean(store.mlBrain.ready),
      trainedOn: store.mlBrain.trainedOn || 0,
      lastFitAt: store.mlBrain.lastFitAt || null,
      sampleWinRatePct: store.mlBrain.sampleWinRatePct ?? null,
      sampleAvgPct: store.mlBrain.sampleAvgPct ?? null
    } : null,
    mlDecisions: (store.mlDecisions || []).slice(-20).reverse(),
    excludeStates: [...LIVE_EXCLUDE_STATES],
    watchlistCount: 0,
    watchlistEntries: [],
    inactiveWatchlistCount: inactiveWatchlistEntries.length,
    inactiveWatchlistEntries
  };
}

export async function recordShadowWalletCScan(source, tokens, {
  snapMetaBySymbol = null,
  storePath = DEFAULT_STORE_PATH,
  monModelLoader = null,
  breadthLoader = null,
  telemetryFetcher = null
} = {}) {
  if (source === 'sim' || !Array.isArray(tokens) || !tokens.length) {
    return { skipped: true };
  }
  const store = await loadWalletCStore(storePath);
  const [monModel, breadth, liveTelemetryBySym] = await Promise.all([
    monModelLoader ? monModelLoader() : loadWalletAMonV2(),
    breadthLoader ? breadthLoader() : loadMarketBreadthFromCore25(),
    store.openTrades?.length ? (telemetryFetcher ? telemetryFetcher(store.openTrades) : fetchLiveTelemetryForOpen(store.openTrades)) : Promise.resolve(new Map())
  ]);
  const delta = processScanIntoWalletC(store, tokens, {
    isPriceOnlySync: false,
    snapMetaBySymbol,
    excludeStates: LIVE_EXCLUDE_STATES,
    walletAStrongLongMode: true,
    enableMl: true,
    monModel,
    liveTelemetryBySym,
    flPct: breadth.flPct,
    brPct: breadth.brPct
  });
  await saveWalletCStore(store, storePath);
  return { skipped: false, ...delta };
}

async function syncWalletCOpenPrices(store, storePath, opts = {}) {
  if (!store.openTrades?.length) return;
  try {
    const [res, monModel, breadth, liveTelemetryBySym] = await Promise.all([
      fetch(`${CONFIG.endpoints.binanceFuturesBase}/ticker/price`, { signal: AbortSignal.timeout(4500) }),
      opts.monModelLoader ? opts.monModelLoader() : loadWalletAMonV2(),
      opts.breadthLoader ? opts.breadthLoader() : loadMarketBreadthFromCore25(),
      opts.telemetryFetcher ? opts.telemetryFetcher(store.openTrades) : fetchLiveTelemetryForOpen(store.openTrades)
    ]);
    if (!res.ok) return;
    const all = await res.json();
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
    const delta = processScanIntoWalletC(store, pseudoTokens, {
      isPriceOnlySync: true,
      enableMl: true,
      monModel,
      liveTelemetryBySym,
      flPct: breadth.flPct,
      brPct: breadth.brPct
    });
    if (delta.closed > 0 || delta.priceUpdated > 0 || delta.profitLocks > 0 || delta.mlExits > 0) {
      await saveWalletCStore(store, storePath);
    }
  } catch {}
}

export async function getWalletCScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadWalletCStore(storePath);
  await syncWalletCOpenPrices(store, storePath);
  return buildLiveWalletCScorecard(store);
}

/**
 * Isolated `Wallet C-Core` challenger (WATCHLIST_SHORT + POS_FUND_PRE vetoed; frozen Wallet C untouched).
 */
export async function recordShadowWalletCCoreScan(source, tokens, { snapMetaBySymbol = null, storePath = CORE_STORE_PATH } = {}) {
  if (source === 'sim' || !Array.isArray(tokens) || !tokens.length) return { skipped: true };
  const store = await loadWalletCStore(storePath);
  const openSyms = new Set((store.openTrades || []).map((t) => String(t.symbol || '').toUpperCase()));
  const filteredTokens = tokens.filter((t) => {
    const s = String(t?.symbol || '').toUpperCase();
    return openSyms.has(s) || s === 'BTCUSDT' || !isExcludedResMomSymbol(s);
  });
  const delta = processScanIntoWalletC(store, filteredTokens, { isPriceOnlySync: false, snapMetaBySymbol, excludeStates: CORE_EXCLUDE_STATES });
  await saveWalletCStore(store, storePath);
  return { skipped: false, ...delta };
}

export async function getWalletCCoreScorecard(storePath = CORE_STORE_PATH) {
  const store = await loadWalletCStore(storePath);
  await syncWalletCOpenPrices(store, storePath);
  const card = buildWalletCScorecard(store);
  return {
    ...card,
    name: 'Wallet C-Core (Challenger · ex-WATCHLIST_SHORT / ex-POS_FUND_PRE)',
    rulesSummary: `${card.rulesSummary} · WATCHLIST_SHORT & POS_FUND_PRE vetoed`
  };
}
