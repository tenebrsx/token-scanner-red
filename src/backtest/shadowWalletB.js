import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_b.json');

const ENTRY_STATES = new Set([
  'FLIP_SHORT',
  'STRONG_SHORT',
  'STRONG_LONG',
  'CAPITULATION_FLIP'
]);

const FEE_AND_SLIPPAGE_PCT = 0.12;
const TP1_SCALE_OUT_PCT = 0.5;
const MAX_HOLD_MS = 8 * 60 * 60 * 1000;
const SL_ATR_CAP = 1.8;
const WATCHLIST_TTL_MS = 8 * 60 * 60 * 1000;
const WATCHLIST_COOLDOWN_MS = 4 * 60 * 60 * 1000;

function emptyStore() {
  return {
    startedAt: new Date().toISOString(),
    openTrades: [],
    closedTrades: [],
    pendingEntries: {},
    watchlist: {},
    watchlistCooldowns: {},
    watchlistFiresCount: 0,
    bufferSkipsCount: 0,
    thesisExitsCount: 0
  };
}

export async function loadWalletBStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  return {
    startedAt: parsed.startedAt || new Date().toISOString(),
    openTrades: Array.isArray(parsed.openTrades) ? parsed.openTrades : [],
    closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
    pendingEntries: parsed.pendingEntries && typeof parsed.pendingEntries === 'object' ? parsed.pendingEntries : {},
    watchlist: parsed.watchlist && typeof parsed.watchlist === 'object' ? parsed.watchlist : {},
    watchlistCooldowns: parsed.watchlistCooldowns && typeof parsed.watchlistCooldowns === 'object' ? parsed.watchlistCooldowns : {},
    watchlistFiresCount: Number(parsed.watchlistFiresCount || 0),
    bufferSkipsCount: Number(parsed.bufferSkipsCount || 0),
    thesisExitsCount: Number(parsed.thesisExitsCount || 0)
  };
}

export async function saveWalletBStore(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

function calcLegPnlPct(direction, entryPrice, exitPrice) {
  return direction === 'SHORT'
    ? ((entryPrice - exitPrice) / entryPrice) * 100
    : ((exitPrice - entryPrice) / entryPrice) * 100;
}

/**
 * Wallet B (Shadow A/B Full Stack) — completely isolated from Wallet A:
 * 1. Immediate entry on ENTRY_STATES (no confirmation buffer)
 * 2. Upgraded STRONG_LONG quality gate: No 1m climax (spotCvd < 90), clean trend (Z >= 1.0),
 *    real new-money OI (oiChangePct >= 10%), and non-crowded funding (<= +0.01%)
 * 3. Asymmetric 1.8x ATR Hard SL Cap on LONGS ONLY (shorts keep vanilla stop room)
 * 4. Mean Reversion Watchlist Sniper (WATCHLIST_SHORT): arms on SQUEEZE_TRAP, NEAR_EXHAUSTION,
 *    or PARABOLIC_Z (24h >= +20% & Z >= 2.0), tracks peak & OI, and fires only after veto clears,
 *    peak holds >= 15m, pullback 1.5-6.0%, Spot CVD <= -15, and OI fades
 * 5. Live Position-Aware Thesis-Death Exits (2-scan hysteresis; immediate on SQUEEZE_TRAP / FORCE_EXIT;
 *    ignores CHOP/HOLD noise; profit-only NEAR_EXHAUSTION trailing stop)
 */
export function processScanIntoWalletB(store, tokens = [], {
  nowMs = Date.now(),
  feeAndSlippagePct = FEE_AND_SLIPPAGE_PCT,
  maxHoldMs = MAX_HOLD_MS,
  isPriceOnlySync = false
} = {}) {
  if (!store.watchlist || typeof store.watchlist !== 'object') store.watchlist = {};
  if (!store.watchlistCooldowns || typeof store.watchlistCooldowns !== 'object') store.watchlistCooldowns = {};
  if (!Number.isFinite(store.watchlistFiresCount)) store.watchlistFiresCount = 0;

  const tokenBySymbol = new Map();
  for (const t of tokens) {
    if (t.symbol && Number.isFinite(t.price) && t.price > 0) {
      tokenBySymbol.set(t.symbol, t);
    }
  }

  let opened = 0;
  let closed = 0;
  let priceUpdated = 0;
  let bufferSkips = 0;
  let thesisExits = 0;
  let watchlistChanged = 0;

  // 1. Grade & manage open Wallet B trades
  const stillOpen = [];
  for (const trade of store.openTrades) {
    const tok = tokenBySymbol.get(trade.symbol);
    if (!tok) {
      stillOpen.push(trade);
      continue;
    }

    const livePrice = tok.price;
    const isShort = trade.direction === 'SHORT';
    const slHit = isShort ? livePrice >= trade.stopLoss : livePrice <= trade.stopLoss;
    const tp1Hit = !trade.tp1Filled && (isShort ? livePrice <= trade.tp1 : livePrice >= trade.tp1);
    const tp2Hit = isShort ? livePrice <= trade.tp2 : livePrice >= trade.tp2;
    const ageMs = nowMs - new Date(trade.entryTime).getTime();

    let exitPrice = null;
    let exitReason = null;

    if (slHit) {
      exitPrice = trade.stopLoss;
      exitReason = trade.tp1Filled ? 'BE_STOP' : (trade.trailed ? 'TRAIL_STOP' : 'HARD_SL');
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

      // Live position-aware state evaluation (only on full scanner snapshots, not price-only syncs)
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

        const opposingSignal = isShort
          ? (liveState === 'CAPITULATION_FLIP' || liveState === 'STRONG_LONG' || (curPnlPct < -0.5 && struct.bosBullish && spotCvd >= 12))
          : (liveState === 'FLIP_SHORT' || liveState === 'STRONG_SHORT' || (curPnlPct < -0.5 && struct.chochBearish && spotCvd <= -12));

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
        } else {
          if (trade.invalidStreak) {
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
      if (trade.lastPrice !== livePrice) priceUpdated++;
      trade.lastPrice = livePrice;
      trade.lastUpdatedAt = new Date(nowMs).toISOString();
      stillOpen.push(trade);
    }
  }
  store.openTrades = stillOpen;

  if (isPriceOnlySync) {
    return { opened, closed, priceUpdated, bufferSkips, thesisExits, watchlistChanged };
  }

  const openSymbols = new Set(store.openTrades.map((t) => t.symbol));

  // Clear any legacy pending buffer entries from prior runs
  if (store.pendingEntries && Object.keys(store.pendingEntries).length) {
    store.pendingEntries = {};
    priceUpdated++;
  }

  // Prune expired watchlist cooldowns
  for (const [sym, untilMs] of Object.entries(store.watchlistCooldowns)) {
    if (nowMs >= untilMs) {
      delete store.watchlistCooldowns[sym];
      watchlistChanged++;
    }
  }

  // 2a. Arm Mean Reversion Watchlist Sniper on SQUEEZE_TRAP, NEAR_EXHAUSTION, or PARABOLIC_Z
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
        estSl: Number((token.price + (token.metrics?.volRegime?.atr || token.price * 0.015) * 0.5).toPrecision(6)),
        gates: { vetoClear: false, hold15m: false, pullback: false, cvd: false, oiFade: false },
        readyCount: 0,
        lastUpdatedAt: new Date(nowMs).toISOString()
      };
      watchlistChanged++;
    }
  }

  // 2b. Evaluate armed Watchlist Sniper coins & fire WATCHLIST_SHORT when all 5 gates align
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

    if (price > wl.peakPrice) {
      wl.peakPrice = price;
      wl.peakTsMs = nowMs;
    }
    if (oiUsd > (wl.peakOi || 0)) {
      wl.peakOi = oiUsd;
    }

    // Already mean-reverted back to VWAP -> drop from watchlist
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
        store.openTrades.push({
          id: `B-WL-${sym}-${nowMs}`,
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
          tp1Filled: false,
          trailed: false,
          invalidStreak: 0,
          exhaustStreak: 0
        });
        openSymbols.add(sym);
        delete store.watchlist[sym];
        store.watchlistCooldowns[sym] = nowMs + WATCHLIST_COOLDOWN_MS;
        store.watchlistFiresCount = (store.watchlistFiresCount || 0) + 1;
        opened++;
      }
    }
  }

  // 2c. Process main entry candidates immediately (no buffer) with upgraded STRONG_LONG gate + Longs-only 1.8x ATR SL cap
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

    if (code === 'STRONG_LONG') {
      const spotCvd = token.metrics?.spotCvdSlope ?? 0;
      const zScore = token.metrics?.zScore ?? 0;
      const oiChg = token.metrics?.oiChangePct ?? 0;
      const fundingPct = token.metrics?.fundingRatePct ?? 0;
      if (spotCvd >= 90 || zScore < 1.0 || oiChg < 10 || fundingPct > 0.01) {
        continue;
      }
    }

    const dir = token.tradePlan.direction;
    const atr = token.metrics?.volRegime?.atr || token.price * 0.015;
    let cappedSl = token.tradePlan.stopLoss;
    if (dir === 'LONG') {
      cappedSl = Number(Math.max(cappedSl, token.price - atr * SL_ATR_CAP).toPrecision(6));
    }

    store.openTrades.push({
      id: `B-${token.symbol}-${nowMs}`,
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
      tp1: token.tradePlan.tp1,
      tp2: token.tradePlan.tp2,
      tp1Filled: false,
      trailed: false,
      invalidStreak: 0,
      exhaustStreak: 0
    });
    openSymbols.add(token.symbol);
    opened++;
  }

  store.thesisExitsCount += thesisExits;
  return { opened, closed, priceUpdated, bufferSkips, thesisExits, watchlistChanged };
}

export function buildWalletBScorecard(store, {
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
    if (!byState[t.state]) byState[t.state] = { trades: 0, wins: 0, netPnlPct: 0 };
    byState[t.state].trades++;
    if (t.netPnlPct > 0) byState[t.state].wins++;
    byState[t.state].netPnlPct = Number((byState[t.state].netPnlPct + t.netPnlPct).toFixed(2));
  }
  for (const k of Object.keys(byState)) {
    byState[k].winRatePct = Number(((byState[k].wins / byState[k].trades) * 100).toFixed(1));
  }

  const watchlistEntries = Object.values(store.watchlist || {}).sort(
    (a, b) => (b.readyCount || 0) - (a.readyCount || 0) || (b.pullbackPct || 0) - (a.pullbackPct || 0)
  );

  const fOrigin = new URL(CONFIG.endpoints.binanceFuturesBase).origin;
  const wsStreamBase = `${fOrigin.replace('https://fapi.', 'wss://fstream.')}/stream`;

  return {
    name: 'Wallet B (Full Stack · Shadow A/B)',
    rulesSummary: 'No buffer · Fixed STRONG_LONG (Spot<90, Z≥1, OI≥10%, Fund≤0.01%) · 1.8×ATR Long SL · Watchlist Sniper · thesis exits',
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
    pendingCount: Object.keys(store.pendingEntries || {}).length,
    pendingEntries: Object.values(store.pendingEntries || {}),
    watchlistCount: watchlistEntries.length,
    watchlistFiresCount: store.watchlistFiresCount || 0,
    watchlistEntries,
    bufferSkipsCount: store.bufferSkipsCount || 0,
    thesisExitsCount: store.thesisExitsCount || 0,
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

export async function recordShadowWalletBScan(source, tokens, storePath = DEFAULT_STORE_PATH) {
  if (source === 'sim' || !Array.isArray(tokens) || !tokens.length) {
    return { skipped: true };
  }
  const store = await loadWalletBStore(storePath);
  const delta = processScanIntoWalletB(store, tokens, { isPriceOnlySync: false });
  if (
    delta.opened > 0 ||
    delta.closed > 0 ||
    delta.priceUpdated > 0 ||
    delta.bufferSkips > 0 ||
    delta.thesisExits > 0 ||
    delta.watchlistChanged > 0
  ) {
    await saveWalletBStore(store, storePath);
  }
  return { skipped: false, ...delta };
}

async function syncWalletBOpenPrices(store, storePath) {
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
    const delta = processScanIntoWalletB(store, pseudoTokens, { isPriceOnlySync: true });
    if (delta.closed > 0 || delta.priceUpdated > 0) {
      await saveWalletBStore(store, storePath);
    }
  } catch {}
}

export async function getWalletBScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadWalletBStore(storePath);
  await syncWalletBOpenPrices(store, storePath);
  return buildWalletBScorecard(store);
}
