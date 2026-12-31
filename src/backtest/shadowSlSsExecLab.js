/**
 * Isolated STRONG_LONG & STRONG_SHORT Direct Execution Lab (#52–#56, Paper-Only)
 *
 * Strictly isolated in `data/paper_trades_sl_ss_exec_lab.json`:
 *   - ZERO edits to `stateMachine.js`, `paperLogger.js`, `riskEngine.js`, `aggregator.js`,
 *     `#1–#26`, `#27–#29`, `#30–#34`, `#35–#37`, `#38–#41`, `#42–#48`, or `#49–#51`.
 *
 * Books ($1,000 start, $100 margin x 3x = $300 notional, max 10 concurrent, 24h post-close cooldown):
 *   - #52 `SLSS_CTRL_BLIND`       : Exact STRONG_LONG + STRONG_SHORT, market entry, 8h TP1->BE, raw SL (control)
 *   - #53 `SL_LIM15_SL12TP25_48H` : STRONG_LONG -> -1.5% pullback limit (4h wait), 48h NO-BE, SL 12% / TP 25%
 *   - #54 `SL_LIM15_FR_48H`       : #53 + funding > -2bp A/B gate (tests Phase 217 18M vs 21-24 split live)
 *   - #55 `SS_INV_LONG_8H_LIM10`  : STRONG_SHORT -> INVERTED LONG, -1.0% limit (4h wait), 8h NO-BE, raw SL dist
 *   - #56 `SLSS_COMBO_EX_MEXC`    : #53 + #55 excluding MEXC (tests live WA_CTRL MEXC drag directly)
 *
 * Dual accounting per book:
 *   - `equity`          : realistic RT fee (0.25% maker-limit entry + taker exit; 0.40% on #52 market control)
 *   - `honestEquity040` : brutal 0.40% RT + 2.0% SL overshoot on every book!
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_sl_ss_exec_lab.json');

const HOUR_MS = 3_600_000;
const START_EQUITY = 1_000;
const MARGIN_USD = 100;
const LEVERAGE = 3;
const MAX_OPEN = 10;
const COOLDOWN_MS = 24 * HOUR_MS;
const LIM_WAIT_MS = 4 * HOUR_MS;
const MARKET_RT_PCT = 0.40;
const LIMIT_RT_PCT = 0.25;
const SL_OVERSHOOT = 0.02;

export const SLSS_BOOKS = [
  {
    id: 'SLSS_CTRL_BLIND',
    label: '#52 SLSS_CTRL_BLIND (Control)',
    rules: 'SL+SS · Market · 8h TP1→BE · raw SL · 0.40% RT (clean baseline)',
    states: ['STRONG_LONG', 'STRONG_SHORT'],
    invertStates: [],
    limPb: 0,
    maxHoldH: 8,
    useTp1Be: true,
    fixedSl: 0,
    fixedTp: 0,
    minFrBps: null,
    excludeMexc: false,
    rtFeePct: MARKET_RT_PCT,
  },
  {
    id: 'SL_LIM15_SL12TP25_48H',
    label: '#53 SL_LIM15_SL12TP25_48H',
    rules: 'STRONG_LONG · -1.5% limit(4h) · 48h NO-BE · SL12/TP25 · 0.25% RT',
    states: ['STRONG_LONG'],
    invertStates: [],
    limPb: 0.015,
    maxHoldH: 48,
    useTp1Be: false,
    fixedSl: 0.12,
    fixedTp: 0.25,
    minFrBps: null,
    excludeMexc: false,
    rtFeePct: LIMIT_RT_PCT,
  },
  {
    id: 'SL_LIM15_FR_48H',
    label: '#54 SL_LIM15_FR_48H (fr>-2bp)',
    rules: 'STRONG_LONG · #53 + funding > -2bp A/B gate · 0.25% RT',
    states: ['STRONG_LONG'],
    invertStates: [],
    limPb: 0.015,
    maxHoldH: 48,
    useTp1Be: false,
    fixedSl: 0.12,
    fixedTp: 0.25,
    minFrBps: -2,
    excludeMexc: false,
    rtFeePct: LIMIT_RT_PCT,
  },
  {
    id: 'SS_INV_LONG_8H_LIM10',
    label: '#55 SS_INV_LONG_8H_LIM10',
    rules: 'STRONG_SHORT→LONG · -1.0% limit(4h) · 8h NO-BE · raw SL dist · 0.25% RT',
    states: ['STRONG_SHORT'],
    invertStates: ['STRONG_SHORT'],
    limPb: 0.010,
    maxHoldH: 8,
    useTp1Be: false,
    fixedSl: 0,
    fixedTp: 0,
    minFrBps: null,
    excludeMexc: false,
    rtFeePct: LIMIT_RT_PCT,
  },
  {
    id: 'SLSS_COMBO_EX_MEXC',
    label: '#56 SLSS_COMBO_EX_MEXC',
    rules: '#53 (SL) + #55 (SS→LONG) · Ex-MEXC venues only · 0.25% RT',
    states: ['STRONG_LONG', 'STRONG_SHORT'],
    invertStates: ['STRONG_SHORT'],
    limPb: 0.015,
    ssLimPb: 0.010,
    maxHoldH: 48,
    ssMaxHoldH: 8,
    useTp1Be: false,
    fixedSl: 0.12,
    fixedTp: 0.25,
    ssFixedSl: 0,
    minFrBps: null,
    excludeMexc: true,
    rtFeePct: LIMIT_RT_PCT,
  },
];

const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r4 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(4));

function emptyBook(def) {
  return {
    id: def.id,
    label: def.label,
    rules: def.rules,
    startBalance: START_EQUITY,
    equity: START_EQUITY,
    honestEquity040: START_EQUITY,
    peakEquity: START_EQUITY,
    maxDrawdownPct: 0,
    openTrades: [],
    pendingLimits: [],
    closedTrades: [],
    cooldowns: {},
    skipReasons: {},
    filledLimits: 0,
    expiredLimits: 0,
  };
}

export function createEmptySlSsStore(nowMs = Date.now()) {
  return {
    name: 'STRONG_LONG & STRONG_SHORT Execution Lab (#52–#56)',
    startedAt: new Date(nowMs).toISOString(),
    lastRefreshAt: null,
    isolatedFrom: ['Wallet A', '#1–#26', '#27–#29', '#30–#34', '#35–#37', '#38–#41', '#42–#48', '#49–#51'],
    books: Object.fromEntries(SLSS_BOOKS.map((d) => [d.id, emptyBook(d)])),
  };
}

function updateDd(book) {
  if (book.equity > book.peakEquity) book.peakEquity = book.equity;
  const dd = book.peakEquity > 0 ? ((book.peakEquity - book.equity) / book.peakEquity) * 100 : 0;
  if (dd > book.maxDrawdownPct) book.maxDrawdownPct = r4(dd);
}

function openTrade(book, sig, { isLong, entryPrice, rawSlFrac, tp1Frac, tp2Frac, maxHoldH, useTp1Be, rtFeePct, nowMs, entryMode }) {
  const slDist = Math.max(0.005, rawSlFrac);
  const stopLoss = isLong ? entryPrice * (1 - slDist) : entryPrice * (1 + slDist);
  const tp1 = tp1Frac > 0 ? (isLong ? entryPrice * (1 + tp1Frac) : entryPrice * (1 - tp1Frac)) : null;
  const tp2 = tp2Frac > 0 ? (isLong ? entryPrice * (1 + tp2Frac) : entryPrice * (1 - tp2Frac)) : null;
  book.openTrades.push({
    id: `${sig.symbol}_${sig.state}_${nowMs}`,
    symbol: sig.symbol,
    exchange: sig.exchange,
    state: sig.state,
    direction: isLong ? 'LONG' : 'SHORT',
    entryMode,
    entryMs: nowMs,
    entryTime: new Date(nowMs).toISOString(),
    entryPrice,
    lastPrice: entryPrice,
    stopLoss,
    tp1,
    tp2,
    tp1Frac,
    tp2Frac,
    tp1Filled: false,
    useTp1Be,
    maxHoldH,
    rtFeePct,
    frBpsAtEntry: r2(sig.frBps),
    zScoreAtEntry: r2(sig.zScore),
    mfePct: 0,
    maePct: 0,
    unrealizedPnlPct: 0,
    fundingPnlPct: 0,
    lastFundingClock: sig.fundingClock || null,
  });
  book.cooldowns[sig.symbol] = nowMs;
}

function closeTrade(book, pos, exitPrice, exitReason, nowMs) {
  const isL = pos.direction === 'LONG';
  const rawRemRet = ((isL ? (exitPrice - pos.entryPrice) : (pos.entryPrice - exitPrice)) / pos.entryPrice) * 100;
  const grossRet = pos.tp1Filled && pos.useTp1Be ? 0.5 * (pos.tp1Frac * 100) + 0.5 * rawRemRet : rawRemRet;
  const netRetPct = Math.max(-100, grossRet + (pos.fundingPnlPct || 0) - pos.rtFeePct);

  // Honest 0.40% RT + 2.0% SL overshoot comparator
  let honestRemRet = rawRemRet;
  if (exitReason === 'HARD_SL' || exitReason === 'BE_STOP') {
    const slipPx = exitPrice * (isL ? (1 - SL_OVERSHOOT) : (1 + SL_OVERSHOOT));
    honestRemRet = ((isL ? (slipPx - pos.entryPrice) : (pos.entryPrice - slipPx)) / pos.entryPrice) * 100;
  }
  const honestGross = pos.tp1Filled && pos.useTp1Be ? 0.5 * (pos.tp1Frac * 100) + 0.5 * honestRemRet : honestRemRet;
  const honestRetPct = Math.max(-100, honestGross + (pos.fundingPnlPct || 0) - MARKET_RT_PCT);

  const pnlUsd = (MARGIN_USD * LEVERAGE) * (netRetPct / 100);
  const honestUsd = (MARGIN_USD * LEVERAGE) * (honestRetPct / 100);
  book.equity = r4(book.equity + pnlUsd);
  book.honestEquity040 = r4(book.honestEquity040 + honestUsd);
  book.cooldowns[pos.symbol] = nowMs; // 24h post-close cooldown
  updateDd(book);

  book.closedTrades.push({
    symbol: pos.symbol,
    exchange: pos.exchange,
    state: pos.state,
    direction: pos.direction,
    entryMode: pos.entryMode,
    entryTime: pos.entryTime,
    exitTime: new Date(nowMs).toISOString(),
    holdH: r2((nowMs - pos.entryMs) / HOUR_MS),
    entryPrice: pos.entryPrice,
    exitPrice,
    exitReason,
    frBpsAtEntry: pos.frBpsAtEntry,
    zScoreAtEntry: pos.zScoreAtEntry,
    mfePct: r2(pos.mfePct),
    maePct: r2(pos.maePct),
    netPnlPct: r2(netRetPct),
    netPnlUsd: r2(pnlUsd),
    honestRet040Pct: r2(honestRetPct),
  });
  if (book.closedTrades.length > 300) book.closedTrades.shift();
}

/**
 * Pure deterministic step function exported for unit testing.
 * Evaluates live `results` array from scanner: marks open trades, checks pending pullback limits,
 * and arms/opens new STRONG_LONG & STRONG_SHORT signals strictly per book rules.
 */
export function evaluateSlSsBookStep(book, def, results, nowMs) {
  const bySym = new Map();
  for (const r of results || []) {
    if (!r?.symbol || !(Number(r.price) > 0)) continue;
    bySym.set(r.symbol, r);
  }
  const bump = (k) => { book.skipReasons[k] = (book.skipReasons[k] || 0) + 1; };

  // 1. Update open trades & check SL-before-TP-before-TIME
  const keptOpen = [];
  for (const pos of book.openTrades) {
    const r = bySym.get(pos.symbol);
    if (!r) { keptOpen.push(pos); continue; }
    const px = Number(r.price);
    const isL = pos.direction === 'LONG';
    pos.lastPrice = px;
    const unrl = ((isL ? (px - pos.entryPrice) : (pos.entryPrice - px)) / pos.entryPrice) * 100;
    pos.unrealizedPnlPct = r2(unrl);
    if (unrl > (pos.mfePct || 0)) pos.mfePct = r2(unrl);
    if (unrl < (pos.maePct || 0)) pos.maePct = r2(unrl);

    // Track real funding clock flip using reported last fundingRatePct
    const fc = r.metrics?.fundingClock || null;
    if (fc && fc !== pos.lastFundingClock) {
      const frPct = Number(r.metrics?.fundingRatePct || 0);
      if (Number.isFinite(frPct)) pos.fundingPnlPct = (pos.fundingPnlPct || 0) + (isL ? -frPct : frPct);
      pos.lastFundingClock = fc;
    }

    const ageH = (nowMs - pos.entryMs) / HOUR_MS;
    if (isL ? px <= pos.stopLoss : px >= pos.stopLoss) {
      closeTrade(book, pos, px, pos.tp1Filled && pos.useTp1Be ? 'BE_STOP' : 'HARD_SL', nowMs);
      continue;
    }
    if (pos.tp2 && (isL ? px >= pos.tp2 : px <= pos.tp2)) {
      closeTrade(book, pos, pos.tp2, 'TP2_HIT', nowMs);
      continue;
    }
    if (pos.useTp1Be && !pos.tp1Filled && pos.tp1 && (isL ? px >= pos.tp1 : px <= pos.tp1)) {
      pos.tp1Filled = true;
      pos.stopLoss = pos.entryPrice;
    }
    if (ageH >= pos.maxHoldH) {
      closeTrade(book, pos, px, 'TIME_EXIT', nowMs);
      continue;
    }
    keptOpen.push(pos);
  }
  book.openTrades = keptOpen;

  // 2. Check pending pullback LIMIT orders (4h window, exact touch!)
  const openSyms = new Set(book.openTrades.map((p) => p.symbol));
  const keptPend = [];
  for (const p of book.pendingLimits) {
    if (nowMs >= p.expiresMs) { book.expiredLimits++; continue; }
    if (book.openTrades.length >= MAX_OPEN || openSyms.has(p.symbol)) { keptPend.push(p); continue; }
    const r = bySym.get(p.symbol);
    if (!r) { keptPend.push(p); continue; }
    const px = Number(r.price);
    const touched = p.isLong ? px <= p.limitPrice : px >= p.limitPrice;
    if (touched) {
      book.filledLimits++;
      openTrade(book, p.sig, {
        isLong: p.isLong,
        entryPrice: p.limitPrice,
        rawSlFrac: p.rawSlFrac,
        tp1Frac: p.tp1Frac,
        tp2Frac: p.tp2Frac,
        maxHoldH: p.maxHoldH,
        useTp1Be: p.useTp1Be,
        rtFeePct: def.rtFeePct,
        nowMs,
        entryMode: `LIM_${Math.round(p.limPb * 1000) / 10}%`,
      });
      openSyms.add(p.symbol);
    } else {
      keptPend.push(p);
    }
  }
  book.pendingLimits = keptPend;

  // 3. Process new STRONG_LONG / STRONG_SHORT signals
  const pendSyms = new Set(book.pendingLimits.map((p) => p.symbol));
  for (const r of results || []) {
    const code = r?.state?.code;
    if (!def.states.includes(code)) continue;
    const sym = r.symbol;
    const price = Number(r.price);
    const tp = r.tradePlan;
    if (!sym || !(price > 0) || !tp || !(tp.stopLoss > 0 && tp.tp1 > 0 && tp.tp2 > 0)) continue;
    if (openSyms.has(sym) || pendSyms.has(sym)) continue;
    if (nowMs - (book.cooldowns[sym] || 0) < COOLDOWN_MS) { bump('COOLDOWN'); continue; }
    const ex = String(r.exchange || '').toUpperCase();
    if (def.excludeMexc && ex === 'MEXC') { bump('SKIP_MEXC'); continue; }

    const frBps = Number(r.metrics?.fundingRatePct || 0) * 100;
    if (def.minFrBps !== null && !(frBps > def.minFrBps)) { bump('FR_LE_NEG2'); continue; }

    const inverted = def.invertStates.includes(code);
    const baseLong = code === 'STRONG_LONG';
    const isLong = inverted ? !baseLong : baseLong;
    const isSs = code === 'STRONG_SHORT';

    const rawSl = Math.abs(price - tp.stopLoss) / price;
    const t1 = Math.abs(tp.tp1 - price) / price;
    const t2 = Math.abs(tp.tp2 - price) / price;
    const fixSl = isSs && def.ssFixedSl !== undefined ? def.ssFixedSl : def.fixedSl;
    const slFrac = fixSl > 0 ? fixSl : rawSl;
    const tp1Frac = def.fixedTp > 0 && !isSs ? def.fixedTp * 0.5 : t1;
    const tp2Frac = def.fixedTp > 0 && !isSs ? def.fixedTp : t2;
    const maxHoldH = isSs && def.ssMaxHoldH ? def.ssMaxHoldH : def.maxHoldH;
    const limPb = isSs && def.ssLimPb !== undefined ? def.ssLimPb : def.limPb;
    const sig = { symbol: sym, exchange: ex, state: code, frBps, zScore: Number(r.metrics?.zScore || 0), fundingClock: r.metrics?.fundingClock || null };

    if (limPb > 0) {
      if (book.pendingLimits.length >= 20) continue;
      book.pendingLimits.push({
        symbol: sym,
        isLong,
        limPb,
        limitPrice: isLong ? price * (1 - limPb) : price * (1 + limPb),
        rawSlFrac: slFrac,
        tp1Frac,
        tp2Frac,
        maxHoldH,
        useTp1Be: def.useTp1Be,
        expiresMs: nowMs + LIM_WAIT_MS,
        sig,
      });
      pendSyms.add(sym);
      book.cooldowns[sym] = nowMs;
    } else {
      if (book.openTrades.length >= MAX_OPEN) break;
      openTrade(book, sig, {
        isLong,
        entryPrice: price,
        rawSlFrac: slFrac,
        tp1Frac,
        tp2Frac,
        maxHoldH,
        useTp1Be: def.useTp1Be,
        rtFeePct: def.rtFeePct,
        nowMs,
        entryMode: 'MARKET',
      });
      openSyms.add(sym);
    }
  }
}

let writeChain = Promise.resolve();
export async function loadSlSsStore(storePath = DEFAULT_STORE_PATH, nowMs = Date.now()) {
  const existing = await readJsonStoreSafe(storePath);
  if (existing && existing.books) return existing;
  return createEmptySlSsStore(nowMs);
}

export async function recordShadowSlSsExecScan(_source, results, { storePath = DEFAULT_STORE_PATH, nowMs = Date.now() } = {}) {
  const task = writeChain.then(async () => {
    const store = await loadSlSsStore(storePath, nowMs);
    store.lastRefreshAt = new Date(nowMs).toISOString();
    for (const def of SLSS_BOOKS) {
      if (!store.books[def.id]) store.books[def.id] = emptyBook(def);
      evaluateSlSsBookStep(store.books[def.id], def, results, nowMs);
    }
    await writeJsonStoreAtomic(storePath, store);
    return store;
  });
  writeChain = task.catch(() => {});
  return task;
}

export async function getSlSsExecLabScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadSlSsStore(storePath);
  const books = {};
  for (const def of SLSS_BOOKS) {
    const b = store.books[def.id] || emptyBook(def);
    const closed = b.closedTrades || [];
    const wins = closed.filter((t) => Number(t.netPnlPct) > 0);
    const losses = closed.filter((t) => Number(t.netPnlPct) <= 0);
    const gW = wins.reduce((s, t) => s + Number(t.netPnlUsd || 0), 0);
    const gL = Math.abs(losses.reduce((s, t) => s + Number(t.netPnlUsd || 0), 0));
    books[def.id] = {
      id: def.id,
      label: def.label,
      rules: def.rules,
      startBalance: b.startBalance,
      equity: r2(b.equity),
      honestEquity040: r2(b.honestEquity040),
      roiPct: r2(((b.equity - b.startBalance) / b.startBalance) * 100),
      maxDrawdownPct: r2(b.maxDrawdownPct),
      openCount: (b.openTrades || []).length,
      pendingCount: (b.pendingLimits || []).length,
      filledLimits: b.filledLimits || 0,
      expiredLimits: b.expiredLimits || 0,
      closedCount: closed.length,
      winRatePct: closed.length ? r2((wins.length / closed.length) * 100) : null,
      profitFactor: gL > 0 ? r2(gW / gL) : (gW > 0 ? 99 : null),
      skipReasons: b.skipReasons || {},
      openTrades: (b.openTrades || []).slice(-20),
      pendingLimits: (b.pendingLimits || []).map((p) => ({ symbol: p.symbol, direction: p.isLong ? 'LONG' : 'SHORT', limitPrice: p.limitPrice, expiresAtMs: p.expiresMs })),
      recentClosed: closed.slice(-30).reverse(),
    };
  }
  return { name: store.name, startedAt: store.startedAt, lastRefreshAt: store.lastRefreshAt, isolatedFrom: store.isolatedFrom, books };
}
