import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_d.json');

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
const CATASTROPHE_SL_PCT = 0.20; // Symmetric 20% catastrophe cap (Longs & Shorts)
const PROFIT_LOCK_TRIGGER_ATR = 2.2;
const PROFIT_LOCK_LEVEL_ATR = 1.0;
const STEP2_LOCK_TRIGGER_TP2_RATIO = 0.75; // MFE >= 75% of TP2 -> lock SL to 50% of TP2
const STEP2_LOCK_LEVEL_TP2_RATIO = 0.50;

const BTC_SHORT_VETO_1H_PCT = 1.0;   // Block new alt SHORTS if BTC 1h >= +1.0%
const BTC_LONG_VETO_1H_PCT = -1.5;   // Block new alt LONGS if BTC 1h <= -1.5%
const LOSS_COOLDOWN_MS = 60 * 60 * 1000; // 60m post-loss per-symbol cooldown

const COMP_EQUITY_PCT = 0.10; // 10% of live realized equity
const MIN_MARGIN_USD = 60;
const MAX_MARGIN_USD = 250;

const WATCHLIST_TTL_MS = 8 * 60 * 60 * 1000;
const WATCHLIST_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const FUND_COOLDOWN_MS = 4 * 60 * 60 * 1000;

let cachedBtc1h = { pct: 0, fetchedAt: 0 };

export async function fetchBtc1hChangePct() {
  if (Date.now() - cachedBtc1h.fetchedAt < 50_000) return cachedBtc1h.pct;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `${CONFIG.endpoints.binanceFuturesBase}/klines?symbol=BTCUSDT&interval=15m&limit=6`,
      { signal: controller.signal }
    );
    if (!res.ok) return cachedBtc1h.pct;
    const raw = await res.json();
    if (!Array.isArray(raw) || raw.length < 5) return cachedBtc1h.pct;
    // Use last 4 completed 15m bars (drop still-forming last bar)
    const closed = raw.slice(0, -1);
    const refOpen = Number(closed[closed.length - 4]?.[1] || 0);
    const lastClose = Number(closed.at(-1)?.[4] || 0);
    if (refOpen > 0 && lastClose > 0) {
      const pct = Number((((lastClose - refOpen) / refOpen) * 100).toFixed(2));
      cachedBtc1h = { pct, fetchedAt: Date.now() };
      return pct;
    }
  } catch {} finally {
    clearTimeout(timer);
  }
  return cachedBtc1h.pct;
}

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
    lossCooldowns: {},
    lastFundingMeta: {},
    thesisExitsCount: 0,
    profitLocksCount: 0,
    step2LocksCount: 0,
    breadthSkipsCount: 0,
    floorGuardSkipsCount: 0,
    btcVetoSkipsCount: 0,
    lossCooldownSkipsCount: 0,
    catCapCount: 0,
    lastBreadthGreenPct: 50,
    lastBtc1hPct: 0
  };
}

export async function loadWalletDStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  return {
    ...emptyStore(),
    ...parsed,
    openTrades: Array.isArray(parsed.openTrades) ? parsed.openTrades : [],
    closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
    watchlist: parsed.watchlist && typeof parsed.watchlist === 'object' ? parsed.watchlist : {},
    watchlistCooldowns: parsed.watchlistCooldowns && typeof parsed.watchlistCooldowns === 'object' ? parsed.watchlistCooldowns : {},
    fundArmed: parsed.fundArmed && typeof parsed.fundArmed === 'object' ? parsed.fundArmed : {},
    fundCooldowns: parsed.fundCooldowns && typeof parsed.fundCooldowns === 'object' ? parsed.fundCooldowns : {},
    posPreCooldowns: parsed.posPreCooldowns && typeof parsed.posPreCooldowns === 'object' ? parsed.posPreCooldowns : {},
    lossCooldowns: parsed.lossCooldowns && typeof parsed.lossCooldowns === 'object' ? parsed.lossCooldowns : {},
    lastFundingMeta: parsed.lastFundingMeta && typeof parsed.lastFundingMeta === 'object' ? parsed.lastFundingMeta : {}
  };
}

export async function saveWalletDStore(store, storePath = DEFAULT_STORE_PATH) {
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
 * Wallet D (v2 Champion · Live Tick — C2 Spec):
 * Completely isolated from Wallets A, B, C, C-1m, M, and stateMachine.js:
 * 1. Dynamic 10% realized-equity margin sizing clamped [$60, $250] x 3x leverage
 * 2. All 7 entry engines (zero cherry-picking)
 * 3. Uncapped structural Short SL + 20% symmetric catastrophe SL cap (both Longs & Shorts)
 * 4. Pre-TP1-Only Uniform THESIS_DEAD (all 7 states, 2-scan streak; disabled once TP1 fills)
 * 5. Two-Stage Profit Lock: Step-1 (MFE >= 2.2x ATR -> +1.0x ATR) + Step-2 (MFE >= 75% TP2 -> 50% TP2)
 * 6. BTC 1h Regime Veto (No alt Shorts if BTC 1h >= +1.0%; No alt Longs if BTC 1h <= -1.5%)
 * 7. 60-minute Post-Loss Per-Symbol Cooldown (stops revenge whipsaw re-entries)
 */
export function processScanIntoWalletD(store, tokens = [], {
  nowMs = Date.now(),
  feeAndSlippagePct = FEE_AND_SLIPPAGE_PCT,
  maxHoldMs = MAX_HOLD_MS,
  isPriceOnlySync = false,
  snapMetaBySymbol = null,
  btc1hPct = 0,
  startingBalance = Number(process.env.PAPER_START_BALANCE || 1000),
  leverage = Number(process.env.PAPER_LEVERAGE || 3)
} = {}) {
  if (!store.watchlist || typeof store.watchlist !== 'object') store.watchlist = {};
  if (!store.watchlistCooldowns || typeof store.watchlistCooldowns !== 'object') store.watchlistCooldowns = {};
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
  let watchlistChanged = 0;
  let fundChanged = 0;

  // 1. Grade & manage open Wallet D trades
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

    const favDist = isShort ? (trade.entryPrice - livePrice) : (livePrice - trade.entryPrice);
    const favAtr = favDist / tradeAtr;
    if (favAtr > (trade.mfeAtr || 0)) {
      trade.mfeAtr = Number(favAtr.toFixed(2));
      priceUpdated++;
    }
    if (favDist > (trade.mfeDist || 0)) {
      trade.mfeDist = favDist;
    }

    const slHit = isShort ? livePrice >= trade.stopLoss : livePrice <= trade.stopLoss;
    const tp1Hit = !trade.tp1Filled && (isShort ? livePrice <= trade.tp1 : livePrice >= trade.tp1);
    const tp2Hit = isShort ? livePrice <= trade.tp2 : livePrice >= trade.tp2;
    const ageMs = nowMs - new Date(trade.entryTime).getTime();

    let exitPrice = null;
    let exitReason = null;

    if (slHit) {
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

      // Step-1 Profit Lock: >= 2.2x ATR MFE -> lock SL to +1.0x ATR favorable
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

      // Step-2 Profit Lock: >= 75% of TP2 distance -> lock SL to 50% of TP2 distance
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

      // Uniform Pre-TP1-Only THESIS_DEAD + Immediate FORCE_EXIT / SQUEEZE_EXIT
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

      if (pnlUsd < 0) {
        store.lossCooldowns[trade.symbol] = nowMs + LOSS_COOLDOWN_MS;
      }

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

  if (isPriceOnlySync) {
    return { opened, closed, priceUpdated, thesisExits, profitLocks, step2Locks, watchlistChanged, fundChanged };
  }

  store.lastBtc1hPct = btc1hPct;
  const openSymbols = new Set(store.openTrades.map((t) => t.symbol));

  const tryOpenTrade = (tradeObj) => {
    if (openSymbols.has(tradeObj.symbol)) return false;
    // 60m post-loss symbol cooldown
    if ((store.lossCooldowns[tradeObj.symbol] || 0) > nowMs) {
      store.lossCooldownSkipsCount = (store.lossCooldownSkipsCount || 0) + 1;
      return false;
    }
    // BTC 1h Regime Veto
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

  for (const mapName of ['watchlistCooldowns', 'fundCooldowns', 'posPreCooldowns', 'lossCooldowns']) {
    for (const [sym, untilMs] of Object.entries(store[mapName])) {
      if (nowMs >= untilMs) {
        delete store[mapName][sym];
        if (mapName === 'watchlistCooldowns') watchlistChanged++;
        else if (mapName !== 'lossCooldowns') fundChanged++;
      }
    }
  }

  // 2a. Arm Mean Reversion Watchlist Sniper
  for (const token of tokens) {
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

  // 2b. Evaluate Watchlist Sniper & fire WATCHLIST_SHORT
  for (const [sym, wl] of Object.entries(store.watchlist)) {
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

    if (price > wl.peakPrice) { wl.peakPrice = price; wl.peakTsMs = nowMs; }
    if (oiUsd > (wl.peakOi || 0)) wl.peakOi = oiUsd;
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

    const estSl = Number((wl.peakPrice + atr * 0.5).toPrecision(6));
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
          id: `D-WL-${sym}-${nowMs}`,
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

  // 2c. FUNDING_UNWIND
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
            id: `D-FU-${sym}-${nowMs}`,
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

  // 2d. POS_FUND_PRE
  for (const token of tokens) {
    const sym = token.symbol;
    if (!sym || openSymbols.has(sym) || (store.posPreCooldowns[sym] || 0) > nowMs) continue;
    const minsRem = token.metrics?.fundingClock?.minsRemaining ?? 999;
    const fundPct = token.metrics?.fundingRatePct ?? 0;
    const spotCvd = token.metrics?.spotCvdSlope ?? 0;
    const code = token.state?.code || 'UNKNOWN';
    const notVetoed = code !== 'SQUEEZE_TRAP' && (!token.vetoes || token.vetoes.length === 0);

    if (minsRem >= 2 && minsRem <= 20 && fundPct >= 0.05 && spotCvd <= -12 && notVetoed) {
      const price = token.price;
      const atr = token.metrics?.volRegime?.atr || price * 0.015;
      if (getDistToLowAtr(token, atr) < 1.0) continue;

      const sl = Number((price + atr * 1.2).toPrecision(6));
      const slDistPct = ((sl - price) / price) * 100;
      if (slDistPct >= 1.2 && slDistPct <= 6.0) {
        const ok = tryOpenTrade({
          id: `D-PF-${sym}-${nowMs}`,
          symbol: sym,
          exchange: token.exchange || 'BINANCE',
          state: 'POS_FUND_PRE',
          currentScannerState: code,
          direction: 'SHORT',
          convictionScore: token.convictionScore || 70,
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
          store.posPreCooldowns[sym] = nowMs + FUND_COOLDOWN_MS;
          store.posPreFiresCount = (store.posPreFiresCount || 0) + 1;
          fundChanged++;
        }
      }
    }
  }

  // 2e. Main Entry States (Uncapped Short SL + 20% Symmetric Catastrophe Cap + BTC Veto + 60m Loss Cooldown)
  for (const token of tokens) {
    const code = token.state?.code;
    if (
      !ENTRY_STATES.has(code) ||
      openSymbols.has(token.symbol) ||
      !token.tradePlan?.stopLoss ||
      !token.tradePlan?.tp1 ||
      !token.tradePlan?.tp2
    ) {
      continue;
    }

    const atr = token.metrics?.volRegime?.atr || token.price * 0.015;

    if (code === 'STRONG_LONG') {
      const spotCvd = token.metrics?.spotCvdSlope ?? 0;
      const zScore = token.metrics?.zScore ?? 0;
      const oiChg = token.metrics?.oiChangePct ?? 0;
      const fundingPct = token.metrics?.fundingRatePct ?? 0;
      if (spotCvd >= 90 || zScore < 1.0 || oiChg < 10 || fundingPct > 0.01) continue;
    }

    if (code === 'STRONG_SHORT' && breadthGreenPct > 70) {
      store.breadthSkipsCount = (store.breadthSkipsCount || 0) + 1;
      continue;
    }

    if (code === 'FLIP_SHORT' && getDistToLowAtr(token, atr) < 1.0) {
      store.floorGuardSkipsCount = (store.floorGuardSkipsCount || 0) + 1;
      continue;
    }

    const dir = token.tradePlan.direction;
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
      id: `D-${token.symbol}-${nowMs}`,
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

  return { opened, closed, priceUpdated, thesisExits, profitLocks, step2Locks, watchlistChanged, fundChanged };
}

export function buildWalletDScorecard(store, {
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
    name: 'Wallet D (v2 Champion · Live Tick)',
    rulesSummary: '10% Comp ($60–$250 × 3x) · Uncapped + 20% Catastrophe Cap · Pre-TP1 THESIS_DEAD (All 7) · Step-1 & Step-2 Profit Lock (75%→50% TP2) · BTC 1h Veto · 60m Loss Cooldown',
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
    step2LocksCount: store.step2LocksCount || 0,
    breadthSkipsCount: store.breadthSkipsCount || 0,
    floorGuardSkipsCount: store.floorGuardSkipsCount || 0,
    btcVetoSkipsCount: store.btcVetoSkipsCount || 0,
    lossCooldownSkipsCount: store.lossCooldownSkipsCount || 0,
    catCapCount: store.catCapCount || 0,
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

export async function recordShadowWalletDScan(source, tokens, { snapMetaBySymbol = null, storePath = DEFAULT_STORE_PATH } = {}) {
  if (source === 'sim' || !Array.isArray(tokens) || !tokens.length) {
    return { skipped: true };
  }
  const [store, btc1hPct] = await Promise.all([loadWalletDStore(storePath), fetchBtc1hChangePct()]);
  const delta = processScanIntoWalletD(store, tokens, { isPriceOnlySync: false, snapMetaBySymbol, btc1hPct });
  await saveWalletDStore(store, storePath);
  return { skipped: false, ...delta };
}

async function syncWalletDOpenPrices(store, storePath) {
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
    const delta = processScanIntoWalletD(store, pseudoTokens, { isPriceOnlySync: true });
    if (delta.closed > 0 || delta.priceUpdated > 0 || delta.profitLocks > 0 || delta.step2Locks > 0) {
      await saveWalletDStore(store, storePath);
    }
  } catch {}
}

export async function getWalletDScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadWalletDStore(storePath);
  await syncWalletDOpenPrices(store, storePath);
  return buildWalletDScorecard(store);
}
