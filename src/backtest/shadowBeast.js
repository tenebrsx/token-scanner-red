/**
 * Isolated Beast Shadow Suite (#38–#41 · Paper-Only)
 *
 * ZERO modifications to stateMachine.js, riskEngine.js, #27–#29, Wallet A-Lab #1–#26,
 * CORE25 #30–#34, Vanilla ML #35–#37, P1/V5, U1, or Q-10K.
 *
 * Connects all 5 pillars from src/engine/contextEngine.js:
 *   1) Market Weather Compass (isPanic display-only after C-38 fix; 3-rule simpleShortAllowed for #41)
 *   2) Multi-day Coin Positioning (strictly closed 1h bars across ALL >= $10M clean Binance perps; C-37 fix)
 *   3) Overcrowding & Squeeze Meter (0–100 from 7d funding z-score + dOi24, fetched after FHI96 trigger)
 *   4) Data Quality Badge (FULL / PARTIAL / THIN — uses real Binance taker-buy CVD flag)
 *   5) Play-by-play Decision Diary (weather shifts, entries, exits, and blocked-by-weather counts)
 *
 * Books ($1,000 start each, isolated file data/paper_trades_beast.json):
 *   #38 FHI96_BEAR_WEATHER — FHI96_dt14_b>0 (72h SL25/TP20, 5% 1x, max 20) BTC<50d & ALT>=60% & St<=2% & DV<=3 (no isPanic block)
 *   #39 FHI96_MACRO_LIQ    — FHI96_dt14_b>0 (72h SL25/TP20, 5% 1x, max 20) gated only on Stables30d<=+2% & DVOL5d<=+3
 *   #40 BEAST_UNIFIED      — Non-competing 80/20 blend: $800 read-only mirror of #31 CORE25 delta + $200 #38 sleeve
 *   #41 B_SIMPLE_3_96H     — Simpler 3-rule FHI96 (96h SL25/TP20, 5% 1x, max 20): ALT>=60% & St<=2% & DV<=3 (NO BTC<50d, NO isPanic)
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { isExcludedResMomSymbol } from './shadowWalletResMom.js';
import {
  classifyMarketWeather,
  computeMultiDayContext,
  computeOvercrowdingScore,
  computeDataQuality,
  loadMacroSnapshot
} from '../engine/contextEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
export const DEFAULT_BEAST_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_beast.json');
export const DEFAULT_CORE25_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_core25.json');

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const FAPI = 'https://fapi.binance.com';
const START_BAL = 1000;
const TAKER_RT_PCT = 0.40; // 0.40% RT incl. entry/exit slip
const SL_OVERSHOOT = 0.02; // 2.0% stop-loss gap overshoot
const SL_FRAC = 0.25;
const TP_FRAC = 0.20;
const MAX_HOLD_MS = 72 * HOUR_MS;

const NON_CRYPTO_RE = /(STOCK|XAU|XAG|PAXG|EUR|GBP|JPY|CHF|AUD|CAD|NZD|CNH|NVDA|AAPL|TSLA|MSFT|AMZN|GOOG|META|COIN|MSTR|HOOD|SPY|QQQ|WTI|BRENT|CLUSDT|NGUSDT|COPPER|PLAT|PALL)/i;
export const isCleanBeastCryptoPerp = (sym) => {
  const s = String(sym || '').toUpperCase();
  if (!s.endsWith('USDT') || s === 'BTCUSDT') return false;
  if (isExcludedResMomSymbol(s) || NON_CRYPTO_RE.test(s)) return false;
  return true;
};

export const BEAST_BOOKS = [
  {
    id: 'FHI96_BEAR_WEATHER',
    label: '#38 FHI96 Bear Weather',
    rules: 'FHI96 (ch7<=0, ch14<=0, BTC24>0, 72h SL25/TP20) · BTC<50d & ALT>=60% & St<=2% & DV<=3 · 5% 1x',
    mode: 'BEAR_FULL',
    maxHoldMs: MAX_HOLD_MS, slFrac: SL_FRAC, tpFrac: TP_FRAC,
    slotFrac: 0.05, maxConc: 20, maxPer12h: 8, lev: 1
  },
  {
    id: 'FHI96_MACRO_LIQ',
    label: '#39 FHI96 Macro Liquidity',
    rules: 'FHI96 (ch7<=0, ch14<=0, BTC24>0, 72h SL25/TP20) · Stables30d<=+2% & DVOL5d<=+3 · 5% 1x',
    mode: 'MACRO_LIQ',
    maxHoldMs: MAX_HOLD_MS, slFrac: SL_FRAC, tpFrac: TP_FRAC,
    slotFrac: 0.05, maxConc: 20, maxPer12h: 8, lev: 1
  },
  {
    id: 'BEAST_UNIFIED',
    label: '#40 Beast Unified (80/20)',
    rules: 'Non-competing 80% #31 CORE25 mirror + 20% #38 FHI96 Bear Weather sleeve',
    mode: 'UNIFIED',
    maxHoldMs: MAX_HOLD_MS, slFrac: SL_FRAC, tpFrac: TP_FRAC,
    coreWeight: 0.80, shortWeight: 0.20, slotFrac: 0.05, maxConc: 20, maxPer12h: 8, lev: 1
  },
  {
    id: 'B_SIMPLE_3_96H',
    label: '#41 Simple 3-Rule (96h)',
    rules: 'FHI96 (ch7<=0, ch14<=0, BTC24>0, 96h SL25/TP20) · ALT>=60% & St<=2% & DV<=3 (no BTC<50d, no Panic block) · 5% 1x',
    mode: 'SIMPLE_3',
    maxHoldMs: 96 * HOUR_MS, slFrac: SL_FRAC, tpFrac: TP_FRAC,
    slotFrac: 0.05, maxConc: 20, maxPer12h: 8, lev: 1
  }
];

function emptyBook(def) {
  return {
    id: def.id,
    label: def.label,
    rules: def.rules,
    mode: def.mode,
    startBalance: START_BAL,
    equity: START_BAL,
    peakEquity: START_BAL,
    maxDrawdownPct: 0,
    realizedPriceUsd: 0,
    realizedFundingUsd: 0,
    realizedFeesUsd: 0,
    openTrades: [],
    closedTrades: [],
    cooldowns: {},
    recentEntryTimes: [],
    skippedByWeather: 0,
    coreBaseEquity: null,
    coreSleeveEquity: def.mode === 'UNIFIED' ? START_BAL * def.coreWeight : 0,
    shortSleeveEquity: def.mode === 'UNIFIED' ? START_BAL * def.shortWeight : 0
  };
}

export function createEmptyBeastStore(nowIso = new Date().toISOString()) {
  const books = {};
  for (const def of BEAST_BOOKS) books[def.id] = emptyBook(def);
  return {
    name: 'Beast Indicator Shadow Suite (#38–#41)',
    startedAt: nowIso,
    isolatedFrom: 'locked wallets #1–#29, CORE25 #30–#34, Vanilla ML #35–#37, P1/V5, U1, Q-10K',
    lastRefreshAt: null,
    lastUniverseSize: 0,
    lastCandidatesChecked: 0,
    lastPrefilterPassed: 0,
    lastErrors: [],
    weather: null,
    tenYearHalfSizeActive: false,
    dataQualitySummary: { full: 0, partial: 0, thin: 0 },
    decisionLog: [],
    books
  };
}

function logDecision(store, entry) {
  if (!Array.isArray(store.decisionLog)) store.decisionLog = [];
  store.decisionLog.push({ at: entry.at || new Date().toISOString(), ...entry });
  if (store.decisionLog.length > 100) store.decisionLog = store.decisionLog.slice(-100);
}

function bookMtmEquity(book, def, priceBySym) {
  if (def.mode === 'UNIFIED') {
    let u = 0;
    for (const t of book.openTrades || []) {
      const lp = Number(priceBySym.get(t.symbol) || t.lastPrice || t.entryPrice);
      if (t.entryPrice > 0 && lp > 0) u += t.notionalUsd * ((t.entryPrice - lp) / t.entryPrice);
    }
    return Number((book.coreSleeveEquity + book.shortSleeveEquity + u).toFixed(2));
  }
  let u = 0;
  for (const t of book.openTrades || []) {
    const lp = Number(priceBySym.get(t.symbol) || t.lastPrice || t.entryPrice);
    if (t.entryPrice > 0 && lp > 0) u += t.notionalUsd * ((t.entryPrice - lp) / t.entryPrice);
  }
  return Number((book.equity + u).toFixed(2));
}

function updateDrawdown(book, mtmEq) {
  if (mtmEq > book.peakEquity) book.peakEquity = mtmEq;
  const dd = book.peakEquity > 0 ? ((book.peakEquity - mtmEq) / book.peakEquity) * 100 : 0;
  if (dd > book.maxDrawdownPct) book.maxDrawdownPct = Number(dd.toFixed(2));
}

export function processBeastTick(store, candidates = [], {
  weather,
  priceBySym = new Map(),
  fundingBySym = new Map(),
  core31Equity = null,
  nowMs = Date.now()
} = {}) {
  const counts = { opened: 0, closed: 0, skippedWeather: 0 };
  const prevW = store.weather?.weather || null;
  const prevAllow = store.weather?.shortAllowed;
  if (weather) {
    store.weather = weather;
    store.tenYearHalfSizeActive = Number.isFinite(weather.metrics?.y10Chg20) && weather.metrics.y10Chg20 > 0.10;
    if (prevW !== weather.weather || prevAllow !== weather.shortAllowed) {
      logDecision(store, {
        at: new Date(nowMs).toISOString(),
        kind: 'WEATHER',
        text: `Market weather: ${weather.weather} (${weather.shortAllowed ? 'FHI96 shorts ON' : 'FHI96 shorts PAUSED'}) — ${weather.summaryPlain}`
      });
    }
  }
  const w = store.weather || classifyMarketWeather({});
  const macroLiqOk =
    (w.metrics?.stablesChg30dPct === null || w.metrics.stablesChg30dPct <= 2.0) &&
    (w.metrics?.dvolChg5 === null || w.metrics.dvolChg5 <= 3.0);

  // 1) Manage open positions + funding rollover + #40 Core31 mirror sync
  for (const def of BEAST_BOOKS) {
    const book = store.books[def.id] ||= emptyBook(def);
    if (def.mode === 'UNIFIED' && Number.isFinite(Number(core31Equity)) && Number(core31Equity) > 0) {
      if (!(book.coreBaseEquity > 0)) book.coreBaseEquity = Number(core31Equity);
      book.coreSleeveEquity = START_BAL * def.coreWeight * (Number(core31Equity) / book.coreBaseEquity);
    }

    const stillOpen = [];
    for (const t of book.openTrades || []) {
      const lp = Number(priceBySym.get(t.symbol) || t.lastPrice || t.entryPrice);
      if (lp > 0) t.lastPrice = lp;

      const fMeta = fundingBySym.get(t.symbol);
      if (fMeta && fMeta.nextFundingTimeMs > 0 && t.lastNextFundingTimeMs > 0 && fMeta.nextFundingTimeMs > t.lastNextFundingTimeMs) {
        const rate = Number.isFinite(fMeta.rate) ? fMeta.rate : 0;
        // SHORT receives positive funding!
        t.fundingPnlUsd = Number((t.fundingPnlUsd + t.notionalUsd * rate).toFixed(4));
        t.fundingEvents = (t.fundingEvents || 0) + 1;
        t.lastNextFundingTimeMs = fMeta.nextFundingTimeMs;
      } else if (fMeta && fMeta.nextFundingTimeMs > 0 && !t.lastNextFundingTimeMs) {
        t.lastNextFundingTimeMs = fMeta.nextFundingTimeMs;
      }

      const ageMs = nowMs - (t.entryMs || Date.parse(t.entryTime || '') || nowMs);
      const curR = t.entryPrice > 0 ? ((t.entryPrice - lp) / t.entryPrice) * 100 : 0;
      t.mfePct = Math.max(t.mfePct || 0, curR);
      t.maePct = Math.min(t.maePct || 0, curR);

      const holdLimitMs = def.maxHoldMs || MAX_HOLD_MS;
      let exitReason = null, exitPrice = null;
      const hiCheck = Math.max(lp, Number(t.intrabarHigh || lp));
      const loCheck = Math.min(lp, Number(t.intrabarLow || lp));
      t.intrabarHigh = null; t.intrabarLow = null;
      if (hiCheck >= t.stopLoss) { exitReason = 'SL'; exitPrice = t.stopLoss * (1 + SL_OVERSHOOT); }
      else if (loCheck <= t.takeProfit) { exitReason = 'TP'; exitPrice = t.takeProfit; }
      else if (ageMs >= holdLimitMs) { exitReason = 'TIME'; exitPrice = lp; }

      if (exitReason) {
        const priceUsd = t.notionalUsd * ((t.entryPrice - exitPrice) / t.entryPrice);
        const feesUsd = t.notionalUsd * (TAKER_RT_PCT / 100);
        const netUsd = priceUsd + (t.fundingPnlUsd || 0) - feesUsd;
        const netPct = t.notionalUsd > 0 ? (netUsd / t.notionalUsd) * 100 : 0;
        book.realizedPriceUsd += priceUsd;
        book.realizedFundingUsd += t.fundingPnlUsd || 0;
        book.realizedFeesUsd += feesUsd;
        if (def.mode === 'UNIFIED') book.shortSleeveEquity = Math.max(0, book.shortSleeveEquity + netUsd);
        else book.equity = Math.max(0, book.equity + netUsd);
        book.closedTrades.push({
          ...t,
          exitTime: new Date(nowMs).toISOString(),
          exitPrice,
          exitReason,
          pricePnlUsd: Number(priceUsd.toFixed(2)),
          feesUsd: Number(feesUsd.toFixed(2)),
          netPnlUsd: Number(netUsd.toFixed(2)),
          netPnlPct: Number(netPct.toFixed(2))
        });
        if (def.mode !== 'UNIFIED') {
          logDecision(store, {
            at: new Date(nowMs).toISOString(),
            kind: 'EXIT',
            bookId: def.id,
            symbol: t.symbol,
            text: `${def.label} closed ${t.symbol} SHORT (${exitReason}) at ${netPct >= 0 ? '+' : ''}${netPct.toFixed(2)}%`
          });
        }
        counts.closed++;
      } else {
        stillOpen.push(t);
      }
    }
    book.openTrades = stillOpen;
  }

  // 2) Deterministic entry evaluation (qv24 desc, symbol asc)
  const ordered = [...candidates].sort((a, b) => (b.ctx?.qv24h || 0) - (a.ctx?.qv24h || 0) || String(a.symbol).localeCompare(String(b.symbol)));
  for (const cand of ordered) {
    const ctx = cand.ctx;
    if (!ctx?.ready || !ctx.failedHi96) continue;
    if (!(Number.isFinite(ctx.ch7d) && ctx.ch7d <= 0 && Number.isFinite(ctx.ch14d) && ctx.ch14d <= 0)) continue;
    if (!(Number.isFinite(w.metrics?.btc24hPct) && w.metrics.btc24hPct > 0)) continue;
    if (!(ctx.qv24h >= 10e6)) continue;
    const entryPx = Number(priceBySym.get(cand.symbol) || ctx.close1h);
    if (!(entryPx > 0)) continue;

    for (const def of BEAST_BOOKS) {
      const book = store.books[def.id];
      const allowed = def.mode === 'MACRO_LIQ'
        ? macroLiqOk
        : (def.mode === 'SIMPLE_3' ? Boolean(w.simpleShortAllowed ?? (w.metrics?.altBear30dPct >= 60 && macroLiqOk)) : Boolean(w.shortAllowed));
      if (!allowed) {
        book.skippedByWeather = (book.skippedByWeather || 0) + 1;
        counts.skippedWeather++;
        continue;
      }
      if (book.openTrades.some((o) => o.symbol === cand.symbol)) continue;
      if (book.openTrades.length >= def.maxConc) continue;
      if (nowMs - (book.cooldowns[cand.symbol] || 0) < DAY_MS) continue;
      book.recentEntryTimes = (book.recentEntryTimes || []).filter((ts) => nowMs - ts <= 12 * HOUR_MS);
      if (book.recentEntryTimes.length >= def.maxPer12h) continue;

      const baseEq = def.mode === 'UNIFIED' ? book.shortSleeveEquity : bookMtmEquity(book, def, priceBySym);
      const margin = Math.min(baseEq * def.slotFrac, Math.max(0, baseEq));
      if (margin < 10) continue;
      const fMeta = fundingBySym.get(cand.symbol);
      const slFrac = def.slFrac || SL_FRAC;
      const tpFrac = def.tpFrac || TP_FRAC;
      const tr = {
        id: `${def.id}-${cand.symbol}-${nowMs}`,
        symbol: cand.symbol,
        direction: 'SHORT',
        signal: 'FHI96_DT14_B>0',
        entryTime: new Date(nowMs).toISOString(),
        entryMs: nowMs,
        entryPrice: entryPx,
        lastPrice: entryPx,
        stopLoss: Number((entryPx * (1 + slFrac)).toFixed(8)),
        takeProfit: Number((entryPx * (1 - tpFrac)).toFixed(8)),
        marginUsd: Number(margin.toFixed(2)),
        notionalUsd: Number((margin * def.lev).toFixed(2)),
        leverage: def.lev,
        fundingPnlUsd: 0,
        fundingEvents: 0,
        lastNextFundingTimeMs: fMeta?.nextFundingTimeMs || 0,
        mfePct: 0, maePct: 0,
        context: {
          weather: w.weather,
          ch7d: Number(ctx.ch7d.toFixed(2)),
          ch14d: Number(ctx.ch14d.toFixed(2)),
          dOi24Pct: ctx.dOi24Pct != null ? Number(ctx.dOi24Pct.toFixed(2)) : null,
          dRet24Pct: ctx.dRet24Pct != null ? Number(ctx.dRet24Pct.toFixed(2)) : null,
          frBps: ctx.frBps != null ? Number(ctx.frBps.toFixed(2)) : null,
          overcrowding: cand.overcrowding?.score ?? null,
          dataQuality: cand.quality?.tier || 'FULL'
        }
      };
      book.openTrades.push(tr);
      book.cooldowns[cand.symbol] = nowMs;
      book.recentEntryTimes.push(nowMs);
      if (def.id !== 'BEAST_UNIFIED') {
        logDecision(store, {
          at: new Date(nowMs).toISOString(),
          kind: 'ENTRY',
          bookId: def.id,
          symbol: cand.symbol,
          text: `${def.label} opened ${cand.symbol} SHORT @ ${entryPx} (${w.weather}, 7d ${ctx.ch7d.toFixed(1)}%, 14d ${ctx.ch14d.toFixed(1)}%)`
        });
      }
      counts.opened++;
    }
  }

  for (const def of BEAST_BOOKS) {
    const book = store.books[def.id];
    const mtm = bookMtmEquity(book, def, priceBySym);
    updateDrawdown(book, mtm);
  }
  store.lastRefreshAt = new Date(nowMs).toISOString();
  return counts;
}

async function fetchJsonSafe(url, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; } finally { clearTimeout(t); }
}

export async function refreshShadowBeast({
  storePath = DEFAULT_BEAST_STORE_PATH,
  core25Path = DEFAULT_CORE25_PATH,
  fetchJson = fetchJsonSafe,
  allowLiveMacro = true,
  nowMs = Date.now()
} = {}) {
  const store = (await readJsonStoreSafe(storePath)) || createEmptyBeastStore(new Date(nowMs).toISOString());
  store.name = 'Beast Indicator Shadow Suite (#38–#41)';
  for (const def of BEAST_BOOKS) store.books[def.id] ||= emptyBook(def);
  const errors = [];
  try {
    const [tickers, premArr, btcDaily, macro, core25Store] = await Promise.all([
      fetchJson(`${FAPI}/fapi/v1/ticker/24hr`),
      fetchJson(`${FAPI}/fapi/v1/premiumIndex`),
      fetchJson(`${FAPI}/fapi/v1/klines?symbol=BTCUSDT&interval=1d&limit=60`),
      loadMacroSnapshot({ nowMs, allowLive: allowLiveMacro }),
      readJsonStoreSafe(core25Path).catch(() => null)
    ]);
    if (!Array.isArray(tickers) || !tickers.length) {
      store.lastErrors = ['Binance 24hr ticker unavailable'];
      await writeJsonStoreAtomic(storePath, store);
      return getBeastScorecard(storePath, store);
    }

    const premBySym = new Map();
    if (Array.isArray(premArr)) for (const p of premArr) {
      premBySym.set(p.symbol, { rate: Number(p.lastFundingRate || 0), nextFundingTimeMs: Number(p.nextFundingTime || 0) });
    }
    const priceBySym = new Map(), fundingBySym = new Map();
    let btcPrice = null, btc24hPct = null, btcSma50d = null, btc30dPct = null;
    const crypto = [];
    for (const t of tickers) {
      const sym = t.symbol, px = Number(t.lastPrice || 0), qv = Number(t.quoteVolume || 0), chg = Number(t.priceChangePercent || 0);
      if (sym === 'BTCUSDT') { btcPrice = px; btc24hPct = chg; priceBySym.set(sym, px); continue; }
      if (!isCleanBeastCryptoPerp(sym) || !(px > 0) || qv < 10e6) continue;
      priceBySym.set(sym, px);
      const pm = premBySym.get(sym); if (pm) fundingBySym.set(sym, pm);
      crypto.push({ sym, px, qv, chg });
    }

    if (Array.isArray(btcDaily) && btcDaily.length >= 52) {
      const closed = btcDaily.slice(0, -1);
      const last50 = closed.slice(-50);
      btcSma50d = last50.reduce((s, r) => s + Number(r[4]), 0) / last50.length;
      if (closed.length >= 31) {
        const c0 = Number(closed[closed.length - 1][4]), c30 = Number(closed[closed.length - 31][4]);
        if (c30 > 0) btc30dPct = ((c0 - c30) / c30) * 100;
      }
    }

    // Approximate 30d alt breadth cleanly using top liquid 60 coins' daily klines (cached 1h!)
    const altBear30dPct = await getCachedAltBear30d(crypto.slice().sort((a, b) => b.qv - a.qv).slice(0, 60), nowMs, fetchJson);
    const weather = classifyMarketWeather({
      btcPrice, btcSma50d, btc24hPct, btc30dPct, altBear30dPct,
      stablesChg30dPct: macro?.stablesChg30dPct,
      dvol: macro?.dvol, dvolChg5: macro?.dvolChg5,
      y10Chg20: macro?.y10Chg20, dxyChg20: macro?.dxyChg20,
      fng: macro?.fng, vix: macro?.vix
    });

    // C-37 fix: 2-stage full-universe scan across ALL >= $10M clean Binance perps (no max 32, no chg<=8 drop!).
    // Stage 1: fetch cheap 1h klines only, run failedHi96 + ch7d<=0 + ch14d<=0 prefilter.
    // Stage 2: fetch OI/retail/funding ONLY for open positions or coins that pass the prefilter!
    const openSyms = new Set();
    for (const def of BEAST_BOOKS) for (const o of store.books[def.id]?.openTrades || []) openSyms.add(o.symbol);
    const scanList = crypto.slice().sort((a, b) => (openSyms.has(b.sym) ? 1 : 0) - (openSyms.has(a.sym) ? 1 : 0) || b.qv - a.qv);

    const klBySym = new Map();
    const prePassed = [];
    for (let i = 0; i < scanList.length; i += 10) {
      await Promise.all(scanList.slice(i, i + 10).map(async (c) => {
        try {
          const kl1h = await fetchJson(`${FAPI}/fapi/v1/klines?symbol=${c.sym}&interval=1h&limit=345`, 5500);
          if (!Array.isArray(kl1h) || kl1h.length < 26) return;
          const baseCtx = computeMultiDayContext({ kl1h });
          if (!baseCtx.ready) return;
          klBySym.set(c.sym, { kl1h, baseCtx });
          const trigger = baseCtx.failedHi96 && Number.isFinite(baseCtx.ch7d) && baseCtx.ch7d <= 0 && Number.isFinite(baseCtx.ch14d) && baseCtx.ch14d <= 0;
          if (openSyms.has(c.sym) || trigger) prePassed.push(c);
        } catch (e) { errors.push(`${c.sym}: ${e.message}`); }
      }));
    }

    const candidates = [];
    const dqSum = { full: 0, partial: 0, thin: 0 };
    for (let i = 0; i < prePassed.length; i += 6) {
      await Promise.all(prePassed.slice(i, i + 6).map(async (c) => {
        try {
          const kl1h = klBySym.get(c.sym)?.kl1h || [];
          const [oi1h, rt1h, frHist] = await Promise.all([
            fetchJson(`${FAPI}/futures/data/openInterestHist?symbol=${c.sym}&period=1h&limit=28`, 5500),
            fetchJson(`${FAPI}/futures/data/globalLongShortAccountRatio?symbol=${c.sym}&period=1h&limit=28`, 5500),
            fetchJson(`${FAPI}/fapi/v1/fundingRate?symbol=${c.sym}&limit=22`, 5500),
          ]);
          const ctx = computeMultiDayContext({ kl1h, oi1h, rt1h, fundingRates: frHist });
          const overcrowding = computeOvercrowdingScore({ frBps: ctx.frBps, frZ7d: ctx.frZ7d, dOi24Pct: ctx.dOi24Pct });
          const quality = computeDataQuality({
            exchange: 'BINANCE',
            hasOrderBook: false, obiPct: 0,
            hasOi24: ctx.dOi24Pct !== null,
            hasRetail24: ctx.dRet24Pct !== null,
            hasMultiDayKlines: ctx.ch14d !== null,
            hasRealCvd: Boolean(ctx.hasTakerVol)
          });
          if (quality.tier === 'FULL') dqSum.full++;
          else if (quality.tier === 'PARTIAL') dqSum.partial++;
          else dqSum.thin++;
          candidates.push({ symbol: c.sym, ctx, overcrowding, quality });
        } catch (e) { errors.push(`${c.sym}: ${e.message}`); }
      }));
    }

    const core31Equity = core25Store?.books?.CORE25_PD_8_2X?.equity ?? null;
    processBeastTick(store, candidates, { weather, priceBySym, fundingBySym, core31Equity, nowMs });
    store.lastUniverseSize = crypto.length;
    store.lastCandidatesChecked = klBySym.size;
    store.lastPrefilterPassed = prePassed.length;
    store.dataQualitySummary = dqSum;
    store.lastErrors = errors.slice(-5);
    await writeJsonStoreAtomic(storePath, store);
  } catch (e) {
    store.lastErrors = [e.message];
    await writeJsonStoreAtomic(storePath, store).catch(() => {});
  }
  return getBeastScorecard(storePath, store);
}

let _altBearCache = { pct: null, at: 0 };
async function getCachedAltBear30d(coins, nowMs, fetchJson = fetchJsonSafe) {
  if (fetchJson === fetchJsonSafe && _altBearCache.pct !== null && nowMs - _altBearCache.at < HOUR_MS) return _altBearCache.pct;
  if (!coins.length) return _altBearCache.pct;
  let tot = 0, dn = 0;
  for (let i = 0; i < coins.length; i += 10) {
    await Promise.all(coins.slice(i, i + 10).map(async (c) => {
      const kl = await fetchJson(`${FAPI}/fapi/v1/klines?symbol=${c.sym}&interval=1d&limit=33`, 4500);
      if (!Array.isArray(kl) || kl.length < 32) return;
      const cl = kl.slice(0, -1);
      const c0 = Number(cl[cl.length - 1][4]), c30 = Number(cl[cl.length - 31][4]);
      if (c0 > 0 && c30 > 0) { tot++; if (c0 < c30) dn++; }
    }));
  }
  if (tot >= 20) {
    const pct = (dn / tot) * 100;
    if (fetchJson === fetchJsonSafe) _altBearCache = { pct, at: nowMs };
    return pct;
  }
  return fetchJson === fetchJsonSafe ? _altBearCache.pct : null;
}

export async function getBeastScorecard(storePath = DEFAULT_BEAST_STORE_PATH, preloaded = null) {
  const store = preloaded || (await readJsonStoreSafe(storePath)) || createEmptyBeastStore();
  const books = {};
  for (const def of BEAST_BOOKS) {
    const b = store.books?.[def.id] || emptyBook(def);
    const cl = b.closedTrades || [];
    const wins = cl.filter((t) => t.netPnlUsd > 0).length;
    const gw = cl.filter((t) => t.netPnlUsd > 0).reduce((s, t) => s + t.netPnlUsd, 0);
    const gl = Math.abs(cl.filter((t) => t.netPnlUsd <= 0).reduce((s, t) => s + t.netPnlUsd, 0));
    const eq = def.mode === 'UNIFIED'
      ? Number(((b.coreSleeveEquity || START_BAL * def.coreWeight) + (b.shortSleeveEquity || START_BAL * def.shortWeight)).toFixed(2))
      : Number((b.equity ?? START_BAL).toFixed(2));
    books[def.id] = {
      id: b.id,
      label: b.label,
      rules: b.rules,
      mode: b.mode,
      equity: eq,
      roiPct: Number((((eq - START_BAL) / START_BAL) * 100).toFixed(2)),
      maxDrawdownPct: Number((b.maxDrawdownPct || 0).toFixed(2)),
      openCount: (b.openTrades || []).length,
      closedCount: cl.length,
      winRatePct: cl.length ? Number(((wins / cl.length) * 100).toFixed(1)) : null,
      profitFactor: gl > 0 ? Number((gw / gl).toFixed(2)) : null,
      skippedByWeather: b.skippedByWeather || 0,
      realizedFundingUsd: Number((b.realizedFundingUsd || 0).toFixed(2)),
      realizedFeesUsd: Number((b.realizedFeesUsd || 0).toFixed(2)),
      openTrades: b.openTrades || [],
      recentClosed: cl.slice(-20).reverse()
    };
  }
  return {
    name: store.name,
    startedAt: store.startedAt,
    isolatedFrom: store.isolatedFrom,
    lastRefreshAt: store.lastRefreshAt,
    lastUniverseSize: store.lastUniverseSize,
    lastCandidatesChecked: store.lastCandidatesChecked,
    lastPrefilterPassed: store.lastPrefilterPassed || 0,
    lastErrors: store.lastErrors || [],
    weather: store.weather,
    tenYearHalfSizeActive: Boolean(store.tenYearHalfSizeActive),
    dataQualitySummary: store.dataQualitySummary || { full: 0, partial: 0, thin: 0 },
    decisionLog: (store.decisionLog || []).slice(-20).reverse(),
    books
  };
}
