import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { fetchBtc1hChangePct } from './shadowWalletD.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { isExcludedResMomSymbol } from './shadowWalletResMom.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_e.json');
const CORE_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_e_core.json');
const CORE_EXCLUDE_STATES = ['FLIP_SHORT', 'POS_FUND_PRE'];
const CORE_SHORT_CHG24H_FLOOR_PCT = -15; // Phase 53 (329c 30d 1m): r24<-15% shorts hit -1.29% avg8h, 40.6% WR, 3.65x SL16.5% rate

// Core-5 main states (drops STRONG_LONG and WATCHLIST_SHORT)
const ENTRY_STATES = new Set([
  'FLIP_SHORT',
  'STRONG_SHORT',
  'CAPITULATION_FLIP'
]);

const DEFAULT_LEVERAGE = 5;
const FEE_AND_SLIPPAGE_PCT = 0.12;
const TP1_SCALE_OUT_PCT = 0.65; // Q1 champion: 65% off at TP1 -> BE, 35% runner
const MAX_HOLD_MS = 8 * 60 * 60 * 1000;

const LONG_SL_ATR_CAP = 1.8;
const CATASTROPHE_SL_PCT = 0.165; // 16.5% symmetric cap (clean buffer before 5x isolated liq ~19.5%)
const LIQ_MMR = 0.005;
const PROFIT_LOCK_TRIGGER_ATR = 2.2;
const PROFIT_LOCK_LEVEL_ATR = 1.0;
const STEP2_LOCK_TRIGGER_TP2_RATIO = 0.75;
const STEP2_LOCK_LEVEL_TP2_RATIO = 0.50;

const BTC_SHORT_VETO_1H_PCT = 1.0;
const BTC_LONG_VETO_1H_PCT = -1.5;
const LOSS_COOLDOWN_MS = 60 * 60 * 1000;

const COMP_EQUITY_PCT = 0.10;
const MIN_MARGIN_USD = 60;
const MAX_MARGIN_USD = 250;

const FUND_COOLDOWN_MS = 4 * 60 * 60 * 1000;

export { fetchBtc1hChangePct };

function emptyStore() {
  return {
    startedAt: new Date().toISOString(),
    openTrades: [],
    closedTrades: [],
    fundArmed: {},
    fundCooldowns: {},
    fundUnwindFiresCount: 0,
    posPreCooldowns: {},
    posPreFiresCount: 0,
    lossCooldowns: {},
    lastFundingMeta: {},
    thesisExitsCount: 0,
    profitLocksCount: 0,
    step2LocksCount: 0,
    breadthSkipsCount: 0,
    floorGuardSkipsCount: 0,
    btcVetoSkipsCount: 0,
    lossCooldownSkipsCount: 0,
    waterfallSkipsCount: 0,
    catCapCount: 0,
    liqCount: 0,
    lastBreadthGreenPct: 50,
    lastBtc1hPct: 0
  };
}

export async function loadWalletEStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  return {
    ...emptyStore(),
    ...parsed,
    openTrades: Array.isArray(parsed.openTrades) ? parsed.openTrades : [],
    closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
    fundArmed: parsed.fundArmed && typeof parsed.fundArmed === 'object' ? parsed.fundArmed : {},
    fundCooldowns: parsed.fundCooldowns && typeof parsed.fundCooldowns === 'object' ? parsed.fundCooldowns : {},
    posPreCooldowns: parsed.posPreCooldowns && typeof parsed.posPreCooldowns === 'object' ? parsed.posPreCooldowns : {},
    lossCooldowns: parsed.lossCooldowns && typeof parsed.lossCooldowns === 'object' ? parsed.lossCooldowns : {},
    lastFundingMeta: parsed.lastFundingMeta && typeof parsed.lastFundingMeta === 'object' ? parsed.lastFundingMeta : {}
  };
}

export async function saveWalletEStore(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

function calcLegPnlPct(direction, entryPrice, exitPrice) {
  return direction === 'SHORT'
    ? ((entryPrice - exitPrice) / entryPrice) * 100
    : ((exitPrice - entryPrice) / entryPrice) * 100;
}

function getLiqPrice(direction, entryPrice, lev) {
  const dist = Math.max(0.01, (1 / lev) - LIQ_MMR);
  return direction === 'SHORT' ? entryPrice * (1 + dist) : entryPrice * (1 - dist);
}

function getWalletSizingState(store, {
  startingBalance = Number(process.env.PAPER_START_BALANCE || 1000),
  leverage = DEFAULT_LEVERAGE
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
 * Wallet E (High-Lev Q1 · 5x Core-5 + 65% TP1 · Live Tick):
 * Completely isolated from Wallets A, B, C, C-1m, D, D-1m, M, and stateMachine.js:
 * 1. 5x leverage · Dynamic 10% realized-equity margin clamped [$60, $250] ($300–$1,250 notional)
 * 2. Core-5 states only (CAPITULATION_FLIP, STRONG_SHORT, FLIP_SHORT, POS_FUND_PRE, FUNDING_UNWIND)
 *    — drops WATCHLIST_SHORT & STRONG_LONG (negative PF under high-leverage slippage)
 * 3. 16.5% symmetric catastrophe SL cap (buffer before ~19.5% 5x isolated liquidation)
 * 4. 65% TP1 scale-out -> BE, 35% runner + Step-1 & Step-2 Profit Locks
 * 5. Pre-TP1-Only Uniform THESIS_DEAD · BTC 1h Regime Veto · 60m Post-Loss Symbol Cooldown
 */
export function processScanIntoWalletE(store, tokens = [], {
  nowMs = Date.now(),
  feeAndSlippagePct = FEE_AND_SLIPPAGE_PCT,
  maxHoldMs = MAX_HOLD_MS,
  isPriceOnlySync = false,
  allowAutoOpen = true,
  snapMetaBySymbol = null,
  btc1hPct = 0,
  excludeStates = [],
  shortChange24hFloorPct = null,
  startingBalance = Number(process.env.PAPER_START_BALANCE || 1000),
  leverage = DEFAULT_LEVERAGE
} = {}) {
  const excludedSet = new Set(Array.isArray(excludeStates) ? excludeStates : []);
  if (!store.fundArmed || typeof store.fundArmed !== 'object') store.fundArmed = {};
  if (!store.fundCooldowns || typeof store.fundCooldowns !== 'object') store.fundCooldowns = {};
  if (!store.posPreCooldowns || typeof store.posPreCooldowns !== 'object') store.posPreCooldowns = {};
  if (!store.lossCooldowns || typeof store.lossCooldowns !== 'object') store.lossCooldowns = {};
  if (!store.lastFundingMeta || typeof store.lastFundingMeta !== 'object') store.lastFundingMeta = {};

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
  let step2Locks = 0;
  let fundChanged = 0;

  // 1. Grade & manage open Wallet E trades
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
    const tLev = trade.leverage || leverage;
    const liqPrice = trade.liqPrice || getLiqPrice(trade.direction, trade.entryPrice, tLev);

    const favDist = isShort ? (trade.entryPrice - livePrice) : (livePrice - trade.entryPrice);
    const favAtr = favDist / tradeAtr;
    if (favAtr > (trade.mfeAtr || 0)) {
      trade.mfeAtr = Number(favAtr.toFixed(2));
      priceUpdated++;
    }
    if (favDist > (trade.mfeDist || 0)) {
      trade.mfeDist = favDist;
    }

    const liqHit = !trade.tp1Filled && (isShort ? livePrice >= liqPrice : livePrice <= liqPrice);
    const slHit = isShort ? livePrice >= trade.stopLoss : livePrice <= trade.stopLoss;
    const tp1Hit = !trade.tp1Filled && (isShort ? livePrice <= trade.tp1 : livePrice >= trade.tp1);
    const tp2Hit = isShort ? livePrice <= trade.tp2 : livePrice >= trade.tp2;
    const ageMs = nowMs - new Date(trade.entryTime).getTime();

    let exitPrice = null;
    let exitReason = null;

    if (liqHit) {
      exitPrice = liqPrice;
      exitReason = 'LIQUIDATED';
      store.liqCount = (store.liqCount || 0) + 1;
    } else if (slHit) {
      exitPrice = trade.stopLoss;
      exitReason = trade.lock2Active
        ? 'PROFIT_LOCK_2'
        : trade.lockActive
          ? 'PROFIT_LOCK'
          : trade.tp1Filled
            ? 'BE_STOP'
            : trade.trailed
              ? 'TRAIL_STOP'
              : 'HARD_SL';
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

      if (trade.tp1Filled && !trade.lockActive && tradeAtr > 0 && (trade.mfeAtr || 0) >= PROFIT_LOCK_TRIGGER_ATR) {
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

      if (trade.tp1Filled && !trade.lock2Active) {
        const tp2Dist = Math.abs(trade.tp2 - trade.entryPrice);
        if (tp2Dist > 0 && (trade.mfeDist || 0) >= tp2Dist * STEP2_LOCK_TRIGGER_TP2_RATIO) {
          const lock2Level = Number((isShort
            ? trade.entryPrice - tp2Dist * STEP2_LOCK_LEVEL_TP2_RATIO
            : trade.entryPrice + tp2Dist * STEP2_LOCK_LEVEL_TP2_RATIO
          ).toPrecision(6));
          const validLock2 = isShort
            ? lock2Level < trade.stopLoss && lock2Level > livePrice
            : lock2Level > trade.stopLoss && lock2Level < livePrice;
          if (validLock2) {
            trade.stopLoss = lock2Level;
            trade.lock2Active = true;
            trade.lock2ActivatedAt = new Date(nowMs).toISOString();
            step2Locks++;
            priceUpdated++;
          }
        }
      }

      if (!isPriceOnlySync && tok.state?.code) {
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

        if (immediateKill) {
          exitPrice = livePrice;
          exitReason = liveState === 'SQUEEZE_TRAP' ? 'SQUEEZE_EXIT' : 'FORCE_EXIT';
          thesisExits++;
        } else if (!trade.tp1Filled) {
          const opposingSignal = isShort
            ? (liveState === 'CAPITULATION_FLIP' || liveState === 'STRONG_LONG' || (curPnlPct < -0.5 && struct.bosBullish && spotCvd >= 12))
            : (liveState === 'FLIP_SHORT' || liveState === 'STRONG_SHORT' || (curPnlPct < -0.5 && struct.chochBearish && spotCvd <= -12));

          if (opposingSignal) {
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
        }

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

      if (exitPrice === null && ageMs >= maxHoldMs) {
        exitPrice = livePrice;
        exitReason = 'TIME_EXIT';
      }
    }

    if (exitPrice !== null) {
      const tMargin = trade.marginUsd || 100;
      const tNotional = trade.notionalUsd || Number((tMargin * tLev).toFixed(2));
      const scalePct = trade.tp1ScaleOutPct ?? TP1_SCALE_OUT_PCT;
      let netPnlPct;
      let pnlUsd;

      if (exitReason === 'LIQUIDATED') {
        pnlUsd = Number((-tMargin).toFixed(2));
        netPnlPct = Number((-100 / tLev).toFixed(3));
      } else {
        const grossPnlPct = trade.tp1Filled
          ? calcLegPnlPct(trade.direction, trade.entryPrice, trade.tp1) * scalePct +
            calcLegPnlPct(trade.direction, trade.entryPrice, exitPrice) * (1 - scalePct)
          : calcLegPnlPct(trade.direction, trade.entryPrice, exitPrice);
        netPnlPct = Number((grossPnlPct - feeAndSlippagePct).toFixed(3));
        pnlUsd = Number(Math.max(-tMargin, (netPnlPct / 100) * tNotional).toFixed(2));
      }

      if (pnlUsd < 0) {
        store.lossCooldowns[trade.symbol] = nowMs + LOSS_COOLDOWN_MS;
      }

      store.closedTrades.push({
        ...trade,
        marginUsd: tMargin,
        leverage: tLev,
        notionalUsd: tNotional,
        tp1ScaleOutPct: scalePct,
        exitTime: new Date(nowMs).toISOString(),
        exitPrice,
        exitReason,
        netPnlPct,
        pnlUsd
      });
      closed++;
    } else {
      if (trade.lastPrice !== livePrice) priceUpdated++;
      trade.lastPrice = livePrice;
      trade.lastUpdatedAt = new Date(nowMs).toISOString();
      stillOpen.push(trade);
    }
  }
  store.openTrades = stillOpen;
  store.profitLocksCount = (store.profitLocksCount || 0) + profitLocks;
  store.step2LocksCount = (store.step2LocksCount || 0) + step2Locks;
  store.thesisExitsCount = (store.thesisExitsCount || 0) + thesisExits;

  if (isPriceOnlySync || !allowAutoOpen) {
    return { opened, closed, priceUpdated, thesisExits, profitLocks, step2Locks, fundChanged };
  }

  store.lastBtc1hPct = btc1hPct;
  const openSymbols = new Set(store.openTrades.map((t) => t.symbol));

  const tryOpenTrade = (tradeObj) => {
    if (openSymbols.has(tradeObj.symbol)) return false;
    if ((store.lossCooldowns[tradeObj.symbol] || 0) > nowMs) {
      store.lossCooldownSkipsCount = (store.lossCooldownSkipsCount || 0) + 1;
      return false;
    }
    if (
      (tradeObj.direction === 'SHORT' && btc1hPct >= BTC_SHORT_VETO_1H_PCT) ||
      (tradeObj.direction === 'LONG' && btc1hPct <= BTC_LONG_VETO_1H_PCT)
    ) {
      store.btcVetoSkipsCount = (store.btcVetoSkipsCount || 0) + 1;
      return false;
    }
    const sizing = getWalletSizingState(store, { startingBalance, leverage });
    if (sizing.availableBalance < sizing.nextMarginUsd) return false;
    store.openTrades.push({
      ...tradeObj,
      marginUsd: sizing.nextMarginUsd,
      leverage: sizing.leverage,
      notionalUsd: sizing.nextNotionalUsd,
      tp1ScaleOutPct: TP1_SCALE_OUT_PCT,
      liqPrice: Number(getLiqPrice(tradeObj.direction, tradeObj.entryPrice, sizing.leverage).toPrecision(6)),
      mfeAtr: 0,
      mfeDist: 0,
      lockActive: false,
      lock2Active: false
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

  const greenCount = tokens.filter((t) => (t.change24hPct ?? 0) > 0).length;
  const breadthGreenPct = tokens.length ? Number(((greenCount / tokens.length) * 100).toFixed(1)) : 50;
  store.lastBreadthGreenPct = breadthGreenPct;

  for (const mapName of ['fundCooldowns', 'posPreCooldowns', 'lossCooldowns']) {
    for (const [sym, untilMs] of Object.entries(store[mapName])) {
      if (nowMs >= untilMs) {
        delete store[mapName][sym];
        if (mapName !== 'lossCooldowns') fundChanged++;
      }
    }
  }

  // 2a. FUNDING_UNWIND (Core-5)
  for (const token of tokens) {
    const sym = token.symbol;
    const fc = token.metrics?.fundingClock;
    if (!sym || !fc) continue;
    const fundPct = token.metrics?.fundingRatePct ?? 0;
    const nextIso = fc.nextSettlementIso || '';
    const minsRem = fc.minsRemaining ?? 999;
    const prev = store.lastFundingMeta[sym];

    if (prev && prev.fundingRatePct <= -0.05 && !store.fundArmed[sym] && (store.fundCooldowns[sym] || 0) <= nowMs) {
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
    store.lastFundingMeta[sym] = { nextSettlementIso: nextIso, minsRemaining: minsRem, fundingRatePct: fundPct, seenAtMs: nowMs };
  }

  for (const [sym, fa] of Object.entries(store.fundArmed)) {
    const minsPost = (nowMs - fa.armedAtMs) / 60_000;
    if (minsPost > 25) { delete store.fundArmed[sym]; fundChanged++; continue; }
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
        const sl = Number((fa.payoutHigh + atr * 0.5).toPrecision(6));
        const slDistPct = ((sl - price) / price) * 100;
        if (slDistPct >= 1.2 && slDistPct <= 6.0) {
          const ok = tryOpenTrade({
            id: `E-FU-${sym}-${nowMs}`,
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
            tp1: Number((price - atr * 1.5).toPrecision(6)),
            tp2: Number((price - atr * 3.2).toPrecision(6)),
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

  // 2b. POS_FUND_PRE removed (existing closed history preserved).

  // 2c. Main Core-5 Entry States (CAPITULATION_FLIP, STRONG_SHORT, FLIP_SHORT) + 16.5% Catastrophe SL Cap
  for (const token of tokens) {
    const code = token.state?.code;
    if (
      !ENTRY_STATES.has(code) ||
      excludedSet.has(code) ||
      openSymbols.has(token.symbol) ||
      !token.tradePlan?.stopLoss ||
      !token.tradePlan?.tp1 ||
      !token.tradePlan?.tp2
    ) {
      continue;
    }

    const atr = token.metrics?.volRegime?.atr || token.price * 0.015;

    if (code === 'STRONG_SHORT' && breadthGreenPct > 70) {
      store.breadthSkipsCount = (store.breadthSkipsCount || 0) + 1;
      continue;
    }

    if (code === 'FLIP_SHORT' && getDistToLowAtr(token, atr) < 1.0) {
      store.floorGuardSkipsCount = (store.floorGuardSkipsCount || 0) + 1;
      continue;
    }

    const dir = token.tradePlan.direction;
    if (dir === 'SHORT' && shortChange24hFloorPct != null && Number.isFinite(Number(token.change24hPct)) && Number(token.change24hPct) < shortChange24hFloorPct) {
      store.waterfallSkipsCount = (store.waterfallSkipsCount || 0) + 1;
      continue;
    }
    let finalSl = token.tradePlan.stopLoss;
    if (dir === 'LONG') {
      finalSl = Number(Math.max(finalSl, token.price - atr * LONG_SL_ATR_CAP).toPrecision(6));
      const catLongSl = token.price * (1 - CATASTROPHE_SL_PCT);
      if (finalSl < catLongSl) {
        finalSl = Number(catLongSl.toPrecision(6));
        store.catCapCount = (store.catCapCount || 0) + 1;
      }
    } else if (dir === 'SHORT') {
      const catShortSl = token.price * (1 + CATASTROPHE_SL_PCT);
      if (finalSl > catShortSl) {
        finalSl = Number(catShortSl.toPrecision(6));
        store.catCapCount = (store.catCapCount || 0) + 1;
      }
    }

    tryOpenTrade({
      id: `E-${token.symbol}-${nowMs}`,
      symbol: token.symbol,
      exchange: token.exchange,
      state: code,
      currentScannerState: code,
      direction: dir,
      convictionScore: token.convictionScore,
      entryTime: new Date(nowMs).toISOString(),
      entryPrice: token.price,
      lastPrice: token.price,
      stopLoss: finalSl,
      initialStopLoss: finalSl,
      tp1: token.tradePlan.tp1,
      tp2: token.tradePlan.tp2,
      atr,
      tp1Filled: false,
      trailed: false,
      invalidStreak: 0,
      exhaustStreak: 0
    });
  }

  return { opened, closed, priceUpdated, thesisExits, profitLocks, step2Locks, fundChanged };
}

export function buildWalletEScorecard(store, {
  startingBalance = Number(process.env.PAPER_START_BALANCE || 1000),
  leverage = DEFAULT_LEVERAGE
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
    const scalePct = t.tp1ScaleOutPct ?? TP1_SCALE_OUT_PCT;
    marginInUse += m;
    const curPrice = t.lastPrice || t.entryPrice;
    const rawPct = t.tp1Filled
      ? calcLegPnlPct(t.direction, t.entryPrice, t.tp1) * scalePct +
        calcLegPnlPct(t.direction, t.entryPrice, curPrice) * (1 - scalePct)
      : calcLegPnlPct(t.direction, t.entryPrice, curPrice);
    const uUsd = Number(Math.max(-m, (rawPct / 100) * not).toFixed(2));
    unrealizedPnlUsd += uUsd;
    return {
      ...t,
      marginUsd: m,
      leverage: lev,
      notionalUsd: not,
      tp1ScaleOutPct: scalePct,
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

  const fundArmedEntries = Object.values(store.fundArmed || {}).sort(
    (a, b) => (a.minsPost || 0) - (b.minsPost || 0)
  );

  const fOrigin = new URL(CONFIG.endpoints.binanceFuturesBase).origin;
  const wsStreamBase = `${fOrigin.replace('https://fapi.', 'wss://fstream.')}/stream`;

  return {
    name: 'Wallet E (High-Lev Q1 · 5x Core-5 · Live Tick)',
    rulesSummary: '5x Lev · 10% Comp ($60–$250) · Core-5 Only (Drops WL Short & Strong Long) · 16.5% SL Cap · 65% TP1 Scale-Out · Step-1 & Step-2 PL · BTC Veto · 60m Loss CD',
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
    fundArmedCount: fundArmedEntries.length,
    fundArmedEntries,
    fundUnwindFiresCount: store.fundUnwindFiresCount || 0,
    posPreFiresCount: store.posPreFiresCount || 0,
    thesisExitsCount: store.thesisExitsCount || 0,
    profitLocksCount: store.profitLocksCount || 0,
    step2LocksCount: store.step2LocksCount || 0,
    breadthSkipsCount: store.breadthSkipsCount || 0,
    floorGuardSkipsCount: store.floorGuardSkipsCount || 0,
    btcVetoSkipsCount: store.btcVetoSkipsCount || 0,
    lossCooldownSkipsCount: store.lossCooldownSkipsCount || 0,
    waterfallSkipsCount: store.waterfallSkipsCount || 0,
    catCapCount: store.catCapCount || 0,
    liqCount: store.liqCount || 0,
    lastBreadthGreenPct: store.lastBreadthGreenPct ?? 50,
    lastBtc1hPct: store.lastBtc1hPct ?? 0,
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

export async function recordShadowWalletEScan(source, tokens, { snapMetaBySymbol = null, storePath = DEFAULT_STORE_PATH } = {}) {
  if (source === 'sim' || !Array.isArray(tokens) || !tokens.length) {
    return { skipped: true };
  }
  const [store, btc1hPct] = await Promise.all([loadWalletEStore(storePath), fetchBtc1hChangePct()]);
  const delta = processScanIntoWalletE(store, tokens, { isPriceOnlySync: false, snapMetaBySymbol, btc1hPct });
  await saveWalletEStore(store, storePath);
  return { skipped: false, ...delta };
}

async function syncWalletEOpenPrices(store, storePath) {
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
    const delta = processScanIntoWalletE(store, pseudoTokens, { isPriceOnlySync: true });
    if (delta.closed > 0 || delta.priceUpdated > 0 || delta.profitLocks > 0 || delta.step2Locks > 0) {
      await saveWalletEStore(store, storePath);
    }
  } catch {}
}

export async function getWalletEScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadWalletEStore(storePath);
  await syncWalletEOpenPrices(store, storePath);
  return buildWalletEScorecard(store);
}

/**
 * Isolated `Wallet E-Core` challenger (Phase 53):
 * Freezes Wallet E untouched while vetoing `FLIP_SHORT` + `POS_FUND_PRE` and
 * intraday waterfall shorts (`change24hPct < -15%`, 329c 30d 1m: avg8h -1.29%, 3.65x SL16.5% rate).
 */
export async function recordShadowWalletECoreScan(source, tokens, { snapMetaBySymbol = null, storePath = CORE_STORE_PATH } = {}) {
  if (source === 'sim' || !Array.isArray(tokens) || !tokens.length) return { skipped: true };
  const [store, btc1hPct] = await Promise.all([loadWalletEStore(storePath), fetchBtc1hChangePct()]);
  const openSyms = new Set((store.openTrades || []).map((t) => String(t.symbol || '').toUpperCase()));
  const filteredTokens = tokens.filter((t) => {
    const s = String(t?.symbol || '').toUpperCase();
    return openSyms.has(s) || s === 'BTCUSDT' || !isExcludedResMomSymbol(s);
  });
  const delta = processScanIntoWalletE(store, filteredTokens, {
    isPriceOnlySync: false,
    snapMetaBySymbol,
    btc1hPct,
    excludeStates: CORE_EXCLUDE_STATES,
    shortChange24hFloorPct: CORE_SHORT_CHG24H_FLOOR_PCT
  });
  await saveWalletEStore(store, storePath);
  return { skipped: false, ...delta };
}

export async function getWalletECoreScorecard(storePath = CORE_STORE_PATH) {
  const store = await loadWalletEStore(storePath);
  await syncWalletEOpenPrices(store, storePath);
  const card = buildWalletEScorecard(store);
  return {
    ...card,
    name: 'Wallet E-Core (Challenger · ex-FLIP_SHORT / ex-POS_FUND_PRE / no waterfall<-15%)',
    rulesSummary: `${card.rulesSummary} · FLIP_SHORT & POS_FUND_PRE vetoed · skips SHORT when 24h < -15%`,
    excludeStates: CORE_EXCLUDE_STATES,
    shortChange24hFloorPct: CORE_SHORT_CHG24H_FLOOR_PCT
  };
}
