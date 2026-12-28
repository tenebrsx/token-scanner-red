/**
 * Shadow Wallet K — Live Paper Wallet (`SNIPER v2 MAXP` Short OB-MR · 3x | 10% risk | 33% cap)
 *
 * Upgraded based on 18-month proof (H2'25 + H1'26 + blind Q3'26 + blind Q4'26):
 *   - n=126 | WR 67.5% | PF 2.36 (Stress 2.19) | 15/18 green months | Liq: 0
 *   - $1,000 -> $12,530 (+1,153%, Stress +904%) DD 24.3% | Blind 6M OOS: +159% (S +143%, DD 14.7%)
 *   - Even without SPK_30_L5: +1,035% (PF 2.20, OOS +137%, S +119%)
 *
 *   Stage 1 (ARM): Closed 15m bar with 24h gain >= +10% crosses >= 5% below 24h peak
 *   Stage 2 (CONFIRM after 15m hold):
 *     - Still >= 5.0% below peak24
 *     - Funding inside (-0.05%, 0%)
 *     - Krutons 1h metrics ready:
 *         * SNIPER_V2 : chg24 >= +10%, OB >= 60, vol >= 80, mom < 95
 *                       -> TP1 -8% / TP2 -22% / 24h + SPK_30_L5 + DEC_240_P50
 *     - Peak SL = peak24 * 1.005 (+0.5% above peak)
 *     - 12h post-signal cooldown per symbol
 *
 * Exit engine: Uses exact production `src/engine/tpSystem.js` + `src/engine/slSystem.js`:
 *   - TP_WIN: FLAT_TP (240m, <=2.0% band, >=120m elapsed, >=+2% profit)
 *             + POST_TP1 NEAR_TP_BOUNCE (80% of TP2, 3.0% bounce)
 *   - SL_SNIPER: ADV_SPIKE_SL (30m, <= -5%) + TIME_DECAY_PARTIAL (240m, MFE < 2%, PnL <= -1%, close 50%)
 *
 * Isolated store: `data/paper_trades_wallet_k.json` (never touches Wallets A–E, M, S, S2).
 * Sizing: $1,000 start, 3x lev, max 4 open, 10% equity risk cap (capped 33% margin/trade).
 * Friction: REAL (0.10% fee RT, 0.05% entry slip, 0.20% stop slip, exact 8h funding).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { createTpState, evaluateTpBar, getTpStatus } from '../engine/tpSystem.js';
import { createSlState, evaluateSlBar, getSlStatus } from '../engine/slSystem.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_k.json');

const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;
const BAR15_MS = 900_000;

export const WALLET_K_CONFIG = {
  startBalance: 1000,
  leverage: 3,
  maxOpen: 4,
  riskCapPct: 10.0,
  maxMarginFrac: 0.33,
  feeRtPct: 0.10,
  entrySlipPct: 0.05,
  stopSlipPct: 0.20,
  maintMarginPct: 0.5,
  confirmHoldMs: 15 * MIN_MS,
  armExpiryMs: 45 * MIN_MS,
  cooldownMs: 12 * HOUR_MS,
  minChg24Pct: 10.0,
  minObMr: 60,
  minVolScore: 80,
  maxMomScore: 95,
  tpWin: {
    flatEnabled: true,
    flatWindowMin: 240,
    flatBandPct: 2.0,
    flatMinElapsedMin: 120,
    flatMinProfitPct: 2.0,
    nearTpEnabled: true,
    nearTp2Frac: 0.80,
    bouncePct: 3.0,
    nearTpConfirmBars: 1,
    nearTpScope: 'POST_TP1'
  },
  slSniper: {
    spikeEnabled: true,
    spikeWindowMin: 30,
    spikeLossPct: 5.0,
    spikeConfirmBars: 1,
    decayEnabled: true,
    decayWindowMin: 240,
    decayMaxMfePct: 2.0,
    decayMaxPnlPct: -1.0,
    decayPartialFrac: 0.5
  }
};

function fmt(n) {
  return Number.isFinite(n) && n > 0 ? Number(n.toPrecision(6)) : null;
}

function emptyStore() {
  return {
    name: 'Shadow Wallet K (SNIPER v2 MAXP · 3x/10%/33%)',
    startedAt: new Date().toISOString(),
    startBalance: WALLET_K_CONFIG.startBalance,
    watchlist: {},
    openTrades: [],
    closedTrades: [],
    sigCooldowns: {},
    armedCount: 0,
    expiredCount: 0,
    origCount: 0,
    sniperCount: 0,
    bothCount: 0,
    liqCount: 0
  };
}

export async function loadWalletKStore(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  return {
    ...emptyStore(),
    ...parsed,
    watchlist: parsed.watchlist && typeof parsed.watchlist === 'object' ? parsed.watchlist : {},
    openTrades: Array.isArray(parsed.openTrades) ? parsed.openTrades : [],
    closedTrades: Array.isArray(parsed.closedTrades) ? parsed.closedTrades : [],
    sigCooldowns: parsed.sigCooldowns || {}
  };
}

export async function saveWalletKStore(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

function calcEquity(store) {
  const realized = store.closedTrades.reduce((s, t) => s + (t.pnlUsd || 0), 0);
  const unrealized = store.openTrades.reduce((s, t) => s + (t.unrealizedUsd || 0), 0);
  return { realized, unrealized, equity: Math.max(0, WALLET_K_CONFIG.startBalance + realized + unrealized) };
}

/**
 * Evaluates a candidate against SNIPER v2 MAXP gates (pure, exported for unit tests).
 * Tags `SNIPER_V2_PREC` when chg24 >= +12% (precision subset) else `SNIPER_V2_MAXP` (+10..12%).
 */
export function classifyShortObSignal({ chg24Pct, fundingRate, krutons }) {
  if (!krutons?.ready) return null;
  const fundPct = (fundingRate || 0) * 100;
  if (!(fundPct < 0 && fundPct > -0.05)) return null;

  const ob = Number(krutons.overboughtMR || 0);
  const vol = Number(krutons.volScore || 0);
  const mom = Number(krutons.momScore ?? 100);

  if (
    chg24Pct < WALLET_K_CONFIG.minChg24Pct ||
    ob < WALLET_K_CONFIG.minObMr ||
    vol < WALLET_K_CONFIG.minVolScore ||
    mom >= WALLET_K_CONFIG.maxMomScore
  ) {
    return null;
  }

  const isPrec = chg24Pct >= 12.0;
  return {
    matchTag: isPrec ? 'SNIPER_V2_PREC' : 'SNIPER_V2_MAXP',
    profile: 'SNIPER_V2',
    tp1Pct: 8,
    tp2Pct: 22,
    maxHoldMin: 1440,
    slOptions: WALLET_K_CONFIG.slSniper
  };
}

/**
 * Computes closed-bar 24h gain and peak drawdown trigger on a snapshot's 15m candles.
 * Uses the latest strictly closed bar (or `candles.at(-1)` when `useLastBar: true`).
 */
export function detectPeakDropTrigger(candles, { useLastBar = false } = {}) {
  if (!Array.isArray(candles) || candles.length < 98) return null;
  const idx = useLastBar ? candles.length - 1 : candles.length - 2;
  if (idx < 96) return null;
  const b = candles[idx];
  const prev = candles[idx - 1];
  const ref24 = candles[idx - 96];
  if (!b || !prev || !ref24 || !(ref24.close > 0) || !(b.close > 0)) return null;

  const chg24Pct = ((b.close - ref24.close) / ref24.close) * 100;
  if (chg24Pct < WALLET_K_CONFIG.minChg24Pct) return null;

  let peak24 = -Infinity;
  for (let j = idx - 95; j <= idx; j++) {
    if (candles[j].high > peak24) peak24 = candles[j].high;
  }
  if (!(peak24 > 0)) return null;

  const ddPct = ((peak24 - b.close) / peak24) * 100;
  const prevDdPct = ((peak24 - prev.close) / peak24) * 100;
  if (ddPct >= 5.0 && prevDdPct < 5.0) {
    return {
      barTs: b.time || Date.now(),
      barCloseMs: (b.time || Date.now()) + BAR15_MS,
      peak24,
      chg24Pct: Number(chg24Pct.toFixed(2)),
      ddPct: Number(ddPct.toFixed(2))
    };
  }
  return null;
}

function getLatest24hChange(candles) {
  if (!Array.isArray(candles) || candles.length < 98) return null;
  const idx = candles.length - 2;
  const b = candles[idx];
  const ref = candles[idx - 96];
  if (!b || !ref || !(ref.close > 0)) return null;
  return ((b.close - ref.close) / ref.close) * 100;
}

/**
 * Pure grader using exact `tpSystem.js` + `slSystem.js` state machines (exported for unit tests).
 */
export function gradeOpenTradesWalletK(store, snapBySym, { nowMs = Date.now() } = {}) {
  const stillOpen = [];
  for (const t of store.openTrades) {
    const s = snapBySym.get(t.symbol);
    if (!s || !(s.price > 0)) {
      stillOpen.push(t);
      continue;
    }
    const price = s.price;
    t.lastPrice = fmt(price);
    t.lastSeenAt = new Date(nowMs).toISOString();

    // Funding settlement credit/debit (SHORT receives positive, pays negative)
    const nextFundMs = s.nextFundingTimeMs || 0;
    if (nextFundMs && t.lastFundingCheckMs && nextFundMs > t.lastFundingCheckMs) {
      const ratePct = (s.fundingRate || 0) * 100;
      const rem = t.tpState?.remaining ?? 1.0;
      t.fundingPnlPct = Number(((t.fundingPnlPct || 0) + ratePct * rem).toFixed(4));
      t.lastFundingCheckMs = nextFundMs;
    } else if (!t.lastFundingCheckMs && nextFundMs) {
      t.lastFundingCheckMs = nextFundMs;
    }

    // Liquidation check first (worst-case adverse)
    if (price >= t.liqPrice) {
      store.liqCount++;
      store.closedTrades.push({
        ...t,
        tpState: undefined,
        slState: undefined,
        closedAt: new Date(nowMs).toISOString(),
        closedAtMs: nowMs,
        exitPrice: fmt(t.liqPrice),
        exitReason: 'LIQ',
        pnlPct: Number((-100 / WALLET_K_CONFIG.leverage).toFixed(2)),
        pnlUsd: -t.marginUsd
      });
      continue;
    }

    const bar = { ts: nowMs, open: price, high: price, low: price, close: price, volume: Math.max(1, s.quoteVolume24h ? s.quoteVolume24h / 1440 : 1) };

    // 1) Step TP state machine (hard SL / BE / TP1 / TP2 / FLAT_TP / NEAR_TP_BOUNCE / TIME_STOP)
    const tpRes = evaluateTpBar(t.tpState, bar);
    t.tpState = tpRes.state;
    let grossPct = Number(t.realizedGrossPct || 0);
    const fills = Array.isArray(t.fills) ? t.fills : [];

    for (const ev of tpRes.events) {
      let fp = ev.price;
      if (ev.reason === 'SL' || ev.reason === 'BE_STOP') fp = ev.price * (1 + WALLET_K_CONFIG.stopSlipPct / 100);
      else if (['TIME_STOP', 'FLAT_TP', 'NEAR_TP_BOUNCE'].includes(ev.reason)) fp = ev.price * (1 + WALLET_K_CONFIG.entrySlipPct / 100);
      grossPct += ((t.entryPrice - fp) / t.entryPrice) * 100 * ev.closeFrac;
      fills.push({ reason: ev.reason, price: fmt(fp), closeFrac: ev.closeFrac, ts: ev.ts });
    }

    // 2) Step SL dud-cutter (if not already closed by TP)
    if (!tpRes.closed && t.slState) {
      const slRes = evaluateSlBar(t.slState, bar, { tp1Done: t.tpState.tp1Done, currentSlPrice: t.tpState.slPrice });
      t.slState = slRes.state;
      if (slRes.exitEvent) {
        const fp = slRes.exitEvent.price * (1 + WALLET_K_CONFIG.stopSlipPct / 100);
        const frac = Math.min(t.tpState.remaining, slRes.exitEvent.closeFrac ?? 1.0);
        grossPct += ((t.entryPrice - fp) / t.entryPrice) * 100 * frac;
        fills.push({ reason: slRes.exitEvent.reason, price: fmt(fp), closeFrac: frac, ts: slRes.exitEvent.ts });
        const nextRem = Math.max(0, t.tpState.remaining - frac);
        t.tpState = { ...t.tpState, remaining: nextRem, closed: nextRem <= 1e-9 };
      }
      if (slRes.slPrice < t.tpState.slPrice) {
        t.tpState = { ...t.tpState, slPrice: slRes.slPrice };
      }
    }

    // Throttle rolling windowBars to 1 sample/min (prevents unbounded JSON growth on 20s scans)
    if (Array.isArray(t.tpState.windowBars) && t.tpState.windowBars.length > 260) {
      const dedup = [];
      let lastMin = -1;
      for (const wb of t.tpState.windowBars) {
        const m = Math.floor(wb.ts / MIN_MS);
        if (m !== lastMin) { dedup.push(wb); lastMin = m; }
        else dedup[dedup.length - 1] = wb;
      }
      t.tpState = { ...t.tpState, windowBars: dedup.slice(-260) };
    }

    t.realizedGrossPct = Number(grossPct.toFixed(4));
    t.fills = fills;
    t.tp1Filled = Boolean(t.tpState.tp1Done);
    t.stopLoss = fmt(t.tpState.slPrice);
    t.tpStatus = getTpStatus(t.tpState);
    t.slStatus = getSlStatus(t.slState);

    if (t.tpState.closed) {
      const netPct = grossPct + (t.fundingPnlPct || 0) - WALLET_K_CONFIG.feeRtPct;
      const pnlUsd = Number((t.notionalUsd * (netPct / 100)).toFixed(2));
      store.closedTrades.push({
        ...t,
        tpState: undefined,
        slState: undefined,
        closedAt: new Date(nowMs).toISOString(),
        closedAtMs: nowMs,
        exitPrice: fmt(fills.at(-1)?.price ?? price),
        exitReason: fills.at(-1)?.reason ?? 'CLOSED',
        pnlPct: Number(netPct.toFixed(2)),
        pnlUsd
      });
    } else {
      const remPct = ((t.entryPrice - price) / t.entryPrice) * 100 * (t.tpState.remaining ?? 1);
      const uPct = grossPct + remPct + (t.fundingPnlPct || 0);
      t.unrealizedUsd = Number((t.notionalUsd * (uPct / 100)).toFixed(2));
      stillOpen.push(t);
    }
  }
  store.openTrades = stillOpen;
}

/**
 * Processes a live scan cycle into unified Shadow Wallet K (`ORIG` + `SNIPER` shorts).
 */
export async function recordShadowWalletKScan(
  source,
  snapshots,
  evaluatedResults = [],
  { storePath = DEFAULT_STORE_PATH, nowMs = Date.now(), useLastBar = false } = {}
) {
  if (!Array.isArray(snapshots) || !snapshots.length || source === 'sim') return null;
  const store = await loadWalletKStore(storePath);
  const snapBySym = new Map();
  const evalBySym = new Map();
  for (const s of snapshots) if (s?.symbol && s?.price > 0) snapBySym.set(s.symbol, s);
  for (const e of evaluatedResults) if (e?.symbol) evalBySym.set(e.symbol, e);

  // 1. Grade open trades
  gradeOpenTradesWalletK(store, snapBySym, { nowMs });

  // 2. Check existing armed watchlist entries for 15m hold confirmation
  for (const [sym, arm] of Object.entries(store.watchlist)) {
    if (nowMs > arm.armCloseMs + WALLET_K_CONFIG.armExpiryMs) {
      delete store.watchlist[sym];
      store.expiredCount++;
      continue;
    }
    const s = snapBySym.get(sym);
    const ev = evalBySym.get(sym);
    if (!s || !ev) continue;

    const liveDdPct = arm.peak24 > 0 ? ((arm.peak24 - s.price) / arm.peak24) * 100 : 0;
    arm.liveDdPct = Number(liveDdPct.toFixed(2));
    arm.lastPrice = fmt(s.price);

    // Wait until 15m hold completes
    if (nowMs < arm.confirmAtMs) continue;

    // Must still be >= 5.0% below peak24
    if (liveDdPct < 5.0) {
      delete store.watchlist[sym];
      store.expiredCount++;
      continue;
    }

    const chg24Pct = getLatest24hChange(s.candles) ?? arm.chg24Pct;
    const match = classifyShortObSignal({ chg24Pct, fundingRate: s.fundingRate || 0, krutons: ev.krutons });
    if (!match) {
      // Wait up to expiry in case funding/OB ticks in, otherwise let it expire naturally
      arm.waitingGate = true;
      continue;
    }

    // Confirmed! Fire unified trade (deduped against openTrades & cooldown)
    delete store.watchlist[sym];
    if (store.openTrades.length >= WALLET_K_CONFIG.maxOpen) continue;
    if (store.openTrades.some((t) => t.symbol === sym)) continue;
    if ((store.sigCooldowns[sym] || 0) > nowMs) continue;

    const { equity } = calcEquity(store);
    if (equity < 100) continue;

    const entryPrice = fmt(s.price * (1 - WALLET_K_CONFIG.entrySlipPct / 100));
    const slPrice = fmt(arm.peak24 * 1.005);
    const slDistPct = Math.max(2.0, ((slPrice - entryPrice) / entryPrice) * 100);
    const riskUsd = equity * (WALLET_K_CONFIG.riskCapPct / 100);
    const margin = Number(Math.min(equity * WALLET_K_CONFIG.maxMarginFrac, riskUsd / ((slDistPct / 100) * WALLET_K_CONFIG.leverage)).toFixed(2));
    const tp1Price = fmt(entryPrice * (1 - match.tp1Pct / 100));
    const tp2Price = fmt(entryPrice * (1 - match.tp2Pct / 100));
    const liqPrice = fmt(entryPrice * (1 + 1 / WALLET_K_CONFIG.leverage - WALLET_K_CONFIG.maintMarginPct / 100));

    const tpState = createTpState({
      side: 'SHORT',
      entryPrice,
      slPrice,
      tp1Price,
      tp2Price,
      entryTs: nowMs,
      atrPct: ev.krutons?.atrPct || null,
      options: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: match.maxHoldMin }
    });
    const slState = createSlState({
      side: 'SHORT',
      entryPrice,
      slPrice,
      entryTs: nowMs,
      options: match.slOptions
    });

    if (match.matchTag === 'SNIPER_V2_PREC') store.bothCount++;
    else store.sniperCount++;

    store.openTrades.push({
      symbol: sym,
      exchange: s.exchange || source.toUpperCase(),
      source,
      openedAt: new Date(nowMs).toISOString(),
      openedAtMs: nowMs,
      direction: 'SHORT',
      state: `SHORT_${match.matchTag}`,
      matchTag: match.matchTag,
      profile: match.profile,
      chg24Pct: Number(chg24Pct.toFixed(2)),
      peak24: fmt(arm.peak24),
      dropFromPeakPct: Number(liveDdPct.toFixed(2)),
      overboughtMR: ev.krutons?.overboughtMR ?? null,
      volScore: ev.krutons?.volScore ?? null,
      momScore: ev.krutons?.momScore ?? null,
      fundingPct: Number(((s.fundingRate || 0) * 100).toFixed(4)),
      signalPrice: fmt(s.price),
      entryPrice,
      lastPrice: entryPrice,
      stopLoss: slPrice,
      slDistPct: Number(slDistPct.toFixed(2)),
      tp1: tp1Price,
      tp2: tp2Price,
      liqPrice,
      tp1Filled: false,
      realizedGrossPct: 0,
      fills: [],
      fundingPnlPct: 0,
      lastFundingCheckMs: s.nextFundingTimeMs || 0,
      marginUsd: margin,
      notionalUsd: Number((margin * WALLET_K_CONFIG.leverage).toFixed(2)),
      unrealizedUsd: 0,
      tpState,
      slState,
      tpStatus: getTpStatus(tpState),
      slStatus: getSlStatus(slState)
    });
    store.sigCooldowns[sym] = nowMs + WALLET_K_CONFIG.cooldownMs;
  }

  // 3. Arm newly detected top-gainer -5% peak drops on closed 15m bar
  for (const s of snapshots) {
    if (!s?.symbol || !(s.price > 0)) continue;
    if (store.watchlist[s.symbol]) continue;
    if (store.openTrades.some((t) => t.symbol === s.symbol)) continue;
    if ((store.sigCooldowns[s.symbol] || 0) > nowMs) continue;

    const trig = detectPeakDropTrigger(s.candles, { useLastBar });
    if (!trig) continue;

    store.watchlist[s.symbol] = {
      symbol: s.symbol,
      exchange: s.exchange || source.toUpperCase(),
      source,
      armedAt: new Date(nowMs).toISOString(),
      armedAtMs: nowMs,
      armCloseMs: trig.barCloseMs,
      confirmAtMs: trig.barCloseMs + WALLET_K_CONFIG.confirmHoldMs,
      peak24: fmt(trig.peak24),
      chg24Pct: trig.chg24Pct,
      ddPct: trig.ddPct,
      liveDdPct: trig.ddPct,
      lastPrice: fmt(s.price),
      waitingGate: false
    };
    store.armedCount++;
  }

  await saveWalletKStore(store, storePath);
  return store;
}

export async function getWalletKScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadWalletKStore(storePath);
  const { realized, unrealized, equity } = calcEquity(store);
  const closed = store.closedTrades;
  const wins = closed.filter((t) => t.pnlUsd > 0);
  const losses = closed.filter((t) => t.pnlUsd <= 0);
  const grossW = wins.reduce((s, t) => s + t.pnlUsd, 0);
  const grossL = Math.abs(losses.reduce((s, t) => s + t.pnlUsd, 0));

  return {
    name: store.name,
    startedAt: store.startedAt,
    startBalance: WALLET_K_CONFIG.startBalance,
    equity: Number(equity.toFixed(2)),
    roiPct: Number((((equity - WALLET_K_CONFIG.startBalance) / WALLET_K_CONFIG.startBalance) * 100).toFixed(2)),
    realizedUsd: Number(realized.toFixed(2)),
    unrealizedUsd: Number(unrealized.toFixed(2)),
    totalTrades: closed.length,
    openCount: store.openTrades.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: closed.length ? Number(((wins.length / closed.length) * 100).toFixed(1)) : 0,
    profitFactor: grossL > 0 ? Number((grossW / grossL).toFixed(2)) : (grossW > 0 ? 99 : 0),
    armedCount: store.armedCount,
    expiredCount: store.expiredCount,
    origCount: store.origCount,
    sniperCount: store.sniperCount,
    bothCount: store.bothCount,
    liqCount: store.liqCount,
    watchlistEntries: Object.values(store.watchlist || {}).sort((a, b) => (b.armedAtMs || 0) - (a.armedAtMs || 0)),
    openTrades: store.openTrades.map(({ tpState, slState, ...rest }) => rest),
    recentClosed: closed.slice(-20).reverse()
  };
}
