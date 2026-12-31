/**
 * Shadow Carry-Apex Live Forward-Paper Runner (`#27` & `#28`, Paper-Only)
 *
 * Strictly isolated in `data/paper_trades_carry_apex.json`:
 *   - ZERO mutations to frozen `Wallet A`, the existing 26 `Wallet A-Lab` books,
 *     `P1`, `U1`, `V1–V5`, `Q-10K`, `ml_dataset/`, `execMlShadow.js`, `riskEngine.js`,
 *     `dailyAudit.js`, `aggregator.js`, or `stateMachine.js`.
 *
 * Tracks two books side-by-side at `$10,000.00` starting equity (matching backtests):
 *   - #27 `M10_APEX_STBL_QV65`
 *         Pure carry baseline (`APEX_CARRY_PRESETS.M10_APEX_STBL_QV65`):
 *         `F=1.0, C=(0.60, 0.40), minQv=$65M, top-75, 8h cadence (tr=2d -> 6 slots),
 *         rv20<=18%, lR7>=-35%, LONG_KILL(-25% & f8<-0.5%), S-SL+40% / CD48h,
 *         partial S-TP 50@10% / 50@15% (hold cash), STABLES 30d<0=0.75x`.
 *         §87 5.9Y (686c, 1h): N7 $3,816,050 (173%, DD 18.0%, SR 3.35, Cal 9.61)
 *                               W3 $6.72M (SR 3.60) | AC $1M $1.17M (SR 2.71)
 *
 *   - #28 `A20_FIX40_PLUS_M10_STBL_QV65`
 *         Single-balance HARD_BUF (`buf=0.10, uMax=0.40`, `0% V5`) fusing #27 with
 *         `Wallet A (FIX40)` (`capSoftOff, CAP TP+40%, SS TP+40%, MFE>=50->+20,
 *         FS slL/slDist<0.35, MonV2>=0.55 on SS, RED72 on FS/CAP, armor sizing,
 *         maxCap24h=2, 20 slots x 5%`). Guarantees `grossExposure <= 1.0000x`!
 *         §87 5.9Y (686c, 1h): N7 $5,680,939 (192%, DD 18.6%, SR 3.72, Cal 10.32)
 *                               W3 $9,423,087 (218%, DD 20.2%, SR 3.95, Cal 10.82)
 *                               Full QUAD 1.0x (qv65 PART): $2.12M (147%, SR 2.97, 6/6 yrs green)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { isExcludedResMomSymbol } from './shadowWalletResMom.js';
import {
  APEX_CARRY_PRESETS,
  computeCarryAlphaScores,
  selectCarryTranche,
  evaluateCarryBar,
  computeHardBufSplit,
} from '../engine/carryAlphaEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_carry_apex.json');
const DEFAULT_MON_V2_PATH = path.join(ROOT_DIR, 'models', 'wallet_a_monitor_v2.json');
const LOCAL_STABLES_CACHE_PATH = path.join(os.homedir(), 'token_scanner_cache', 'frontier_data', 'defillama_stables.json');

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const H8_MS = 8 * HOUR_MS;
const START_EQUITY_USD = 10_000;
const CARRY_FEE = 0.0007;      // 7 bp taker (rebalance, SL, LONG_KILL)
const CARRY_TP_FEE = 0.0003;   // 3 bp maker limit TP
const CARRY_SL_SLIP = 0.0015;  // 15 bp stop slippage
const SWITCH_FEE = 0.0014;     // 14 bp RT switching fee when carryWeight shifts
const FETCH_TIMEOUT_MS = 5_000;
const STABLES_TTL_MS = 6 * HOUR_MS;
const FUNDING_POLL_MS = 20 * 60_000;
const EXTRA_EXCLUDED = new Set(['CRMLUSDT']);
const PRESET = APEX_CARRY_PRESETS.M10_APEX_STBL_QV65;
const PRESET_Q08 = APEX_CARRY_PRESETS.M10_UNION_A_Q08;
const N_SLOTS = Math.round((PRESET.trDays * 24) / PRESET.rebalanceHours); // 6

const WA_FEE_PCT = 0.12;        // 12 bp RT conservative fee
const WA_TP_FEE_PCT = 0.09;     // 9 bp RT maker TP
const WA_MAX_OPEN = 20;
const WA_SLOT_FRAC = 0.05;
const WA_CD_MS = 24 * HOUR_MS;
const WA_MIN_QV = 5_000_000;

let writeChain = Promise.resolve();
let monV2Cache = null;
let stablesCache = { atMs: 0, chg30d: null, source: 'none' };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const std = (arr) => {
  if (arr.length < 2) return 0;
  const m = arr.reduce((s, x) => s + x, 0) / arr.length;
  return Math.sqrt(arr.reduce((s, x) => s + (x - m) ** 2, 0) / (arr.length - 1));
};
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
const isExcluded = (sym) => {
  const s = String(sym || '').toUpperCase();
  return !s || !s.endsWith('USDT') || EXTRA_EXCLUDED.has(s) || isExcludedResMomSymbol(s);
};

export function floor8hEpoch(nowMs) {
  return Math.floor(nowMs / H8_MS) * H8_MS;
}

export function next8hEpoch(nowMs) {
  return floor8hEpoch(nowMs) + H8_MS;
}

function emptyCarryBook(id, label, rules) {
  return {
    id,
    label,
    rules,
    startBalance: START_EQUITY_USD,
    equity: START_EQUITY_USD,
    peakEquity: START_EQUITY_USD,
    maxDrawdownPct: 0,
    slots: Array.from({ length: N_SLOTS }, () => []),
    cooldowns: {},
    lastEpochMs: 0,
    lastFundingPollMs: 0,
    lastSpreadScale: null,
    lastStablesScale: null,
    lastStablesChg30d: null,
    lastStablesSource: 'none',
    lastCarryWeight: 1.0,
    lastGrossExposure: 0,
    maxGrossExposure: 0,
    leakCount: 0,
    rebalances: 0,
    tpHits: 0,
    slHits: 0,
    longKills: 0,
    fundingEvents: 0,
    fundingPnlUsd: 0,
    feesUsd: 0,
    waOpenTrades: [],
    waClosedTrades: [],
    waCooldowns: {},
    waCapOpens: [],
    waPrevCarryWeight: 1 - PRESET.walletABuf,
    recentEvents: [],
    dailyEquity: [],
  };
}

export function createEmptyCarryApexStore(nowMs = Date.now()) {
  const nowIso = new Date(nowMs).toISOString();
  return {
    name: 'Apex Carry-CVD Forward Paper Suite (#27–#29)',
    startedAt: nowIso,
    lastUpdatedAt: nowIso,
    isolatedFrom: ['Wallet A', 'Wallet A-Lab (26 books)', 'P1', 'U1', 'V5', 'Q-10K', 'riskEngine'],
    nextRebalanceAt: new Date(next8hEpoch(nowMs)).toISOString(),
    books: {
      M10_APEX_STBL_QV65: emptyCarryBook(
        'M10_APEX_STBL_QV65',
        '#27 M10_APEX_STBL_QV65 (Pure Carry)',
        '8h tr=2d (6 slots) · F=1.0 C(.60,.40) · q=.10/b=.20 · qv>=$65M top-75 · rv<=18% lR7>=-35% L-Kill(-25%&f<-.5%) · S-SL40/CD48 · S-TP 50@10/50@15 · STBL30d<0=0.75x'
      ),
      A20_FIX40_PLUS_M10_STBL_QV65: emptyCarryBook(
        'A20_FIX40_PLUS_M10_STBL_QV65',
        '#28 A20(FIX40)+M10_STBL_QV65 (q=.10, 1.0×)',
        'Single-balance HARD_BUF(10%/40%, 0% V5, <=1.0000×) fusing #27 (q=.10) with Wallet A(FIX40): capSoftOff, CAP/SS TP+40%, MFE50->+20, MonV2 SS, RED72, armor sizing, mc2'
      ),
      A20_FIX40_PLUS_UNION_A_Q08: emptyCarryBook(
        'A20_FIX40_PLUS_UNION_A_Q08',
        '#29 A20(FIX40)+UNION-A (q=.08, 1.0×)',
        'Higher-conviction twin of #28 (q=.08/b=.18): §88 5.9Y N7 $9.26M (DD 22.5%, SR 3.72) / W3 $15.23M (SR 3.94) · EX-T15 SR 2.09 · jitter min SR 3.05 · boot P(SR>#28)=49.3%'
      ),
    },
  };
}

export async function loadCarryApexStore(storePath = DEFAULT_STORE_PATH) {
  const loaded = await readJsonStoreSafe(storePath);
  if (loaded?.books?.M10_APEX_STBL_QV65 && loaded?.books?.A20_FIX40_PLUS_M10_STBL_QV65) {
    // Non-destructive migration: add #29 synced to existing epoch without disturbing #27/#28
    if (!loaded.books.A20_FIX40_PLUS_UNION_A_Q08) {
      const b29 = emptyCarryBook(
        'A20_FIX40_PLUS_UNION_A_Q08',
        '#29 A20(FIX40)+UNION-A (q=.08, 1.0×)',
        'Higher-conviction twin of #28 (q=.08/b=.18): §88 5.9Y N7 $9.26M (DD 22.5%, SR 3.72) / W3 $15.23M (SR 3.94) · EX-T15 SR 2.09 · jitter min SR 3.05 · boot P(SR>#28)=49.3%'
      );
      b29.lastEpochMs = Number(loaded.books.M10_APEX_STBL_QV65.lastEpochMs || 0);
      b29.lastFundingPollMs = Number(loaded.books.M10_APEX_STBL_QV65.lastFundingPollMs || 0);
      loaded.books.A20_FIX40_PLUS_UNION_A_Q08 = b29;
      loaded.name = 'Apex Carry-CVD Forward Paper Suite (#27–#29)';
    }
    return loaded;
  }
  return createEmptyCarryApexStore();
}

export async function saveCarryApexStore(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

async function fetchJson(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ac.signal });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function loadMonV2(modelPath = DEFAULT_MON_V2_PATH) {
  if (monV2Cache) return monV2Cache;
  try {
    monV2Cache = JSON.parse(await fs.readFile(modelPath, 'utf8'));
  } catch {
    monV2Cache = null;
  }
  return monV2Cache;
}

function predMonV2(mod, ageMin, slLeftPct, curPct, mfePct, slDistPct, flushPct, breadthPct) {
  if (!mod || !Array.isArray(mod.w)) return 0;
  const sd = Math.max(2, slDistPct);
  const vec = [
    ageMin / 2880,
    clamp(slLeftPct / sd, 0, 1.5),
    clamp(curPct / sd, -1.5, 3),
    clamp(mfePct / sd, 0, 4),
    Number.isFinite(flushPct) ? flushPct : 8,
    Number.isFinite(breadthPct) ? breadthPct : 50,
  ];
  let z = mod.b0;
  for (let i = 0; i < mod.w.length; i++) {
    z += clamp((vec[i] - mod.mu[i]) / mod.sd[i], -4, 4) * mod.w[i];
  }
  return sig(z);
}

export async function fetchStablesChg30d(nowMs = Date.now()) {
  if (stablesCache.atMs > 0 && nowMs - stablesCache.atMs < STABLES_TTL_MS) return stablesCache;
  const dm0 = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const computeFromMap = (byDay, source) => {
    const latest = [...byDay.entries()].filter(([d]) => d < dm0).sort((a, b) => b[0] - a[0])[0];
    if (!latest || nowMs - latest[0] > 72 * HOUR_MS) return null;
    const v1 = byDay.get(dm0 - DAY_MS) ?? latest[1];
    const v0 = byDay.get(latest[0] - 30 * DAY_MS);
    if (v1 > 0 && v0 > 0) {
      return { atMs: nowMs, chg30d: Number(((v1 - v0) / v0).toFixed(5)), source };
    }
    return null;
  };
  const data = await fetchJson('https://stablecoins.llama.fi/stablecoincharts/all', 6_000);
  if (Array.isArray(data) && data.length >= 35) {
    const byDay = new Map();
    for (const row of data) {
      const ts = Number(row?.date) * 1000;
      const usd = Number(row?.totalCirculatingUSD?.peggedUSD ?? row?.totalCirculating?.peggedUSD ?? 0);
      if (ts > 0 && usd > 0) byDay.set(Math.floor(ts / DAY_MS) * DAY_MS, usd);
    }
    const res = computeFromMap(byDay, 'defillama');
    if (res) { stablesCache = res; return stablesCache; }
  }
  // Fallback strictly to local cache if fresh (<= 72h)
  try {
    const raw = JSON.parse(await fs.readFile(LOCAL_STABLES_CACHE_PATH, 'utf8'));
    if (Array.isArray(raw) && raw.length >= 35) {
      const byDay = new Map();
      for (const [ts, usd] of raw) {
        if (Number(ts) > 0 && Number(usd) > 0) byDay.set(Math.floor(Number(ts) / DAY_MS) * DAY_MS, Number(usd));
      }
      const res = computeFromMap(byDay, 'local_cache');
      if (res) { stablesCache = res; return stablesCache; }
    }
  } catch {}
  stablesCache = { atMs: nowMs, chg30d: null, source: 'unavailable' };
  return stablesCache;
}

/**
 * Fetches live Binance USDT-M perp candidates with strictly closed UTC daily bars (`tbq` CVD)
 * and deduplicated historical funding rates prior to `epochMs`.
 */
export async function fetchLiveCarryCandidates(epochMs) {
  const tickers = await fetchJson('https://fapi.binance.com/fapi/v1/ticker/24hr', 7_000);
  if (!Array.isArray(tickers) || !tickers.length) return { candidates: [], priceMap: new Map() };
  const priceMap = new Map();
  const prelim = [];
  for (const tk of tickers) {
    const sym = String(tk?.symbol || '').toUpperCase();
    const px = Number(tk?.lastPrice || 0);
    if (sym && px > 0) priceMap.set(sym, px);
    if (isExcluded(sym)) continue;
    const qv24 = Number(tk?.quoteVolume || 0);
    if (qv24 >= 40e6 && px > 0) prelim.push({ sym, qv24, px });
  }
  prelim.sort((a, b) => b.qv24 - a.qv24);
  const topList = prelim.slice(0, 110);
  const candidates = [];

  for (let i = 0; i < topList.length; i += 10) {
    const batch = topList.slice(i, i + 10);
    const out = await Promise.all(batch.map(async ({ sym, px }) => {
      const [kl, fr] = await Promise.all([
        fetchJson(`https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(sym)}&interval=1d&limit=25`),
        fetchJson(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${encodeURIComponent(sym)}&limit=24`),
      ]);
      if (!Array.isArray(kl) || kl.length < 16) return null;
      // Keep ONLY strictly closed UTC daily candles prior to epochMs (zero lookahead!)
      const closed = kl.filter((r) => Number(r[6]) < epochMs && Number(r[4]) > 0);
      if (closed.length < 15) return null;
      const tail = closed.slice(-22);
      const qv7Arr = tail.slice(-7).map((r) => Number(r[7]) || 0);
      const qv7 = qv7Arr.reduce((s, x) => s + x, 0) / Math.max(1, qv7Arr.length);
      if (qv7 < PRESET.minQvUsd) return null;

      const cvds = tail.map((r) => {
        const qv = Number(r[7]) || 0;
        const tbq = Number(r[10]) || 0;
        return qv > 0 ? (2 * tbq - qv) / qv : 0;
      });
      const c3Arr = cvds.slice(-3);
      const c14Arr = cvds.slice(-14);
      const cvd3 = c3Arr.reduce((s, x) => s + x, 0) / Math.max(1, c3Arr.length);
      const cvd14 = c14Arr.reduce((s, x) => s + x, 0) / Math.max(1, c14Arr.length);

      const cs = tail.map((r) => Number(r[4]));
      const rets = [];
      for (let j = Math.max(1, cs.length - 20); j < cs.length; j++) {
        rets.push((cs[j] - cs[j - 1]) / Math.max(1e-12, cs[j - 1]));
      }
      const rv20 = Math.max(PRESET.minRv20, std(rets));
      const r7 = cs.length >= 8 ? (cs[cs.length - 1] - cs[cs.length - 8]) / Math.max(1e-12, cs[cs.length - 8]) : 0;

      // Deduplicate funding timestamps in Set before summing exact [epoch-8h, epoch) & [epoch-24h, epoch)
      const seen = new Set();
      let f8p1 = 0, f24Roll = 0, cnt24 = 0;
      if (Array.isArray(fr)) {
        for (const e of fr) {
          const ts = Number(e?.fundingTime || 0);
          const rate = Number(e?.fundingRate);
          if (!(ts > 0) || ts >= epochMs || !Number.isFinite(rate) || seen.has(ts)) continue;
          seen.add(ts);
          if (ts >= epochMs - H8_MS) f8p1 += rate;
          if (ts >= epochMs - DAY_MS) { f24Roll += rate; cnt24++; }
        }
      }
      if (cnt24 === 0) return null;
      return { sym, qv7, rv20, r7, f8p1, f24Roll, cvd3, cvd14, entryPrice: px };
    }));
    for (const c of out) if (c) candidates.push(c);
  }
  return { candidates, priceMap };
}

async function fetchBulkBinancePrices() {
  const arr = await fetchJson('https://fapi.binance.com/fapi/v1/ticker/price', 5_000);
  const map = new Map();
  if (Array.isArray(arr)) {
    for (const r of arr) {
      const sym = String(r?.symbol || '').toUpperCase();
      const px = Number(r?.price || 0);
      if (sym && px > 0) map.set(sym, px);
    }
  }
  return map;
}

async function fetchRecentFundingBySym(syms) {
  const out = new Map();
  const uniq = [...new Set(syms)];
  for (let i = 0; i < uniq.length; i += 10) {
    await Promise.all(uniq.slice(i, i + 10).map(async (sym) => {
      const arr = await fetchJson(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${encodeURIComponent(sym)}&limit=12`);
      if (!Array.isArray(arr)) return;
      const seen = new Set();
      const clean = [];
      for (const e of arr) {
        const ts = Number(e?.fundingTime || 0);
        const rate = Number(e?.fundingRate);
        if (!(ts > 0) || !Number.isFinite(rate) || seen.has(ts)) continue;
        seen.add(ts);
        clean.push({ ts, rate });
      }
      clean.sort((a, b) => a.ts - b.ts);
      out.set(sym, clean);
    }));
  }
  return out;
}

function recordEvent(book, evt) {
  book.recentEvents.push(evt);
  if (book.recentEvents.length > 60) book.recentEvents = book.recentEvents.slice(-60);
}

function recordDailyEquity(book, nowMs) {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const eq = Number(book.equity.toFixed(2));
  const last = book.dailyEquity.at(-1);
  if (last && last.day === day) {
    last.equity = eq;
  } else {
    book.dailyEquity.push({ day, equity: eq });
    if (book.dailyEquity.length > 730) book.dailyEquity = book.dailyEquity.slice(-730);
  }
}

function calcBookCarryUnrealized(book, priceMap) {
  let activeWeight = 0;
  let openLegs = 0;
  for (const slot of book.slots) {
    for (const p of slot) {
      if (p.closed || p.w <= 1e-8) continue;
      openLegs++;
      activeWeight += p.w;
      const livePx = priceMap.get(p.sym);
      if (livePx > 0) p.livePrice = livePx;
    }
  }
  return { activeWeight, openLegs };
}

function calcAtrPct(token) {
  const c = token?.candles;
  if (!Array.isArray(c) || c.length < 15) return Number(token?.metrics?.atrPct || 3);
  let sum = 0, n = 0;
  for (let i = Math.max(1, c.length - 14); i < c.length; i++) {
    const cur = c[i], prev = c[i - 1];
    sum += Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
    n++;
  }
  const px = Number(token?.price || c.at(-1)?.close || 1);
  return n > 0 && px > 0 ? ((sum / n) / px) * 100 : 3;
}

/**
 * Steps a single carry book (`#27` or the carry sleeve of `#28`) across a live tick:
 * marks prices, checks SL BEFORE TP, executes partial TP rungs & LONG_KILL,
 * settles any newly crossed Binance funding timestamps, and rebalances on new 8h UTC epochs.
 */
export function stepCarryBookTick(book, {
  nowMs,
  priceMap,
  fundingBySym = null,
  rebalanceBundle = null, // { epochMs, ranked, grossScale, spreadScale, stablesScale, stablesChg30d, stablesSource }
  navScale = 1.0,
  preset = PRESET,
}) {
  const navBefore = Math.max(10, book.equity);
  const cdMap = new Map(Object.entries(book.cooldowns || {}));
  let totalDeltaUsd = 0;

  // 1. Live mark-to-market + SL-first / partial-TP / LONG_KILL evaluation on all open legs
  for (const slot of book.slots) {
    for (let i = 0; i < slot.length; i++) {
      const p = slot[i];
      if (p.closed || p.w <= 1e-8) continue;
      const px = priceMap.get(p.sym);
      if (!(px > 0)) continue;

      let fundingRate = 0;
      let priorFunding8h = Number(p.lastPriorFunding8h || 0);
      const rows = fundingBySym?.get(p.sym);
      if (Array.isArray(rows) && rows.length) {
        const prevMs = Number(p.lastSettledFundingMs || p.openedAt || nowMs);
        let maxTs = prevMs;
        for (const ev of rows) {
          if (ev.ts > prevMs && ev.ts <= nowMs) {
            fundingRate += ev.rate;
            if (ev.ts > maxTs) maxTs = ev.ts;
          }
          if (ev.ts <= nowMs && ev.ts >= nowMs - H8_MS) priorFunding8h = ev.rate;
        }
        p.lastSettledFundingMs = maxTs;
        p.lastPriorFunding8h = priorFunding8h;
        if (fundingRate !== 0) {
          book.fundingEvents += 1;
          book.fundingPnlUsd = Number((book.fundingPnlUsd + (-p.side * p.w * p.notionalBaseUsd * fundingRate)).toFixed(4));
        }
      }

      const prevRef = Number(p.curPrice || p.entryPrice);
      const bar = { o: prevRef, h: Math.max(prevRef, px), l: Math.min(prevRef, px), c: px, ts: nowMs };
      const res = evaluateCarryBar(p, bar, {
        fundingRate,
        priorFunding8h,
        tpMode: 'wick',
        takerFee: CARRY_FEE,
        tpFee: CARRY_TP_FEE,
        slSlippage: CARRY_SL_SLIP,
        config: preset,
      });
      const baseUsd = Number(p.notionalBaseUsd || navBefore);
      totalDeltaUsd += res.pnl * baseUsd;
      const updated = { ...res.position, notionalBaseUsd: baseUsd, lastSettledFundingMs: p.lastSettledFundingMs || p.openedAt, lastPriorFunding8h: priorFunding8h, livePrice: px };
      slot[i] = updated;

      for (const evt of res.events) {
        if (evt.type === 'SHORT_TP') book.tpHits += 1;
        if (evt.type === 'SHORT_SL') { book.slHits += 1; cdMap.set(`S:${evt.sym}`, evt.cooldownUntil); }
        if (evt.type === 'LONG_KILL') { book.longKills += 1; cdMap.set(`L:${evt.sym}`, evt.cooldownUntil); }
        recordEvent(book, { at: new Date(nowMs).toISOString(), ...evt });
      }
    }
  }

  // 2. Rebalance active 8h slot when a new 8h UTC epoch arrives
  if (rebalanceBundle && rebalanceBundle.epochMs > Number(book.lastEpochMs || 0)) {
    const { epochMs, ranked, grossScale, spreadScale, stablesScale, stablesChg30d, stablesSource } = rebalanceBundle;
    const slotIdx = Math.floor(epochMs / H8_MS) % N_SLOTS;
    const prevHoldings = book.slots[slotIdx] || [];
    const entryPrices = new Map(ranked.map((x) => [x.sym, priceMap.get(x.sym) || x.entryPrice]));
    const nextRaw = selectCarryTranche({
      ranked,
      prevHoldings,
      cooldownUntil: cdMap,
      nowMs: epochMs,
      grossScale: grossScale * navScale,
      entryPrices,
      config: preset,
    });

    const prevW = new Map();
    for (const p of prevHoldings) if (!p.closed && p.w > 1e-8) prevW.set(`${p.side}:${p.sym}`, p.w);
    const nextW = new Map();
    for (const p of nextRaw) nextW.set(`${p.side}:${p.sym}`, p.w);

    let turnover = 0;
    for (const [k, w] of nextW) turnover += Math.abs(w - (prevW.get(k) || 0));
    for (const [k, w] of prevW) if (!nextW.has(k)) turnover += w;
    const feeUsd = turnover * navBefore * CARRY_FEE;
    totalDeltaUsd -= feeUsd;
    book.feesUsd = Number((book.feesUsd + feeUsd).toFixed(4));

    book.slots[slotIdx] = nextRaw.map((p) => ({
      ...p,
      notionalBaseUsd: navBefore,
      lastSettledFundingMs: epochMs,
      lastPriorFunding8h: 0,
      livePrice: p.entryPrice,
    }));
    book.lastEpochMs = epochMs;
    book.lastSpreadScale = Number(spreadScale.toFixed(3));
    book.lastStablesScale = Number(stablesScale.toFixed(3));
    book.lastStablesChg30d = stablesChg30d;
    book.lastStablesSource = stablesSource || 'none';
    book.rebalances += 1;
    recordEvent(book, {
      at: new Date(nowMs).toISOString(),
      type: 'REBALANCE',
      slot: slotIdx,
      legs: nextRaw.length,
      turnoverPct: Number((turnover * 100).toFixed(2)),
      scale: Number((grossScale * navScale).toFixed(3)),
    });
  }

  book.cooldowns = Object.fromEntries([...cdMap.entries()].filter(([, ts]) => ts > nowMs));
  book.equity = Number(Math.max(10, book.equity + totalDeltaUsd).toFixed(2));
  if (book.equity > book.peakEquity) book.peakEquity = book.equity;
  if (book.peakEquity > 0) {
    const dd = ((book.peakEquity - book.equity) / book.peakEquity) * 100;
    book.maxDrawdownPct = Number(Math.max(book.maxDrawdownPct || 0, dd).toFixed(2));
  }
  recordDailyEquity(book, nowMs);
  return { deltaUsd: totalDeltaUsd };
}

/**
 * Isolated `Wallet A (FIX40)` sub-sleeve stepping strictly inside book #28 (`A20_FIX40_PLUS_M10_STBL_QV65`):
 *   - capSoftOff (NO soft-SL on CAP), CAP TP +40%, SS TP +40%
 *   - FS slL/slDist < 0.35, SS MonV2 >= 0.55, MFE >= 50 -> lock +20, RED72 on FS/CAP
 *   - Armor sizing [0.25x..1.80x], maxCap24h=2, single-balance HARD_BUF(10%/40%) <= 1.0000x!
 */
export function stepWalletAFix40Sleeve(book, tokens, {
  nowMs,
  priceMap,
  monV2Model = null,
  flushRatePct = null,
  breadthPct = null,
}) {
  const nav = Math.max(10, book.equity);
  const open = book.waOpenTrades;
  const cd = book.waCooldowns || {};
  const bySym = new Map((tokens || []).map((t) => [String(t?.symbol || '').toUpperCase(), t]));
  let realizedDelta = 0;

  // 1. Mark & evaluate existing open Wallet A FIX40 legs
  for (let i = open.length - 1; i >= 0; i--) {
    const tr = open[i];
    const px = priceMap.get(tr.symbol) || Number(bySym.get(tr.symbol)?.price || 0);
    if (!(px > 0)) continue;
    tr.lastPrice = px;
    const isS = tr.direction === 'SHORT';
    const curR = (isS ? (tr.entryPrice - px) / tr.entryPrice : (px - tr.entryPrice) / tr.entryPrice) * 100;
    tr.curPnlPct = Number(curR.toFixed(2));
    tr.mfePct = Math.max(Number(tr.mfePct || 0), curR);
    const slDistPct = Math.max(2, Number(tr.slDistPct || 15));
    const slLeftPct = (isS ? (tr.stopLoss - px) : (px - tr.stopLoss)) / tr.entryPrice * 100;
    const ageMin = (nowMs - tr.entryTime) / 60_000;

    let closeReason = null;
    let feePct = WA_FEE_PCT;
    if (isS ? px >= tr.stopLoss : px <= tr.stopLoss) {
      closeReason = 'SL';
    } else if ((tr.state === 'CAPITULATION_FLIP' || tr.state === 'STRONG_SHORT') && curR >= 40) {
      closeReason = 'TP40';
      feePct = WA_TP_FEE_PCT;
    } else if (tr.mfePct >= 50 && curR <= 20) {
      closeReason = 'TRAIL_50_20';
    } else if (tr.state === 'FLIP_SHORT' && slLeftPct / slDistPct < 0.35 && nowMs - (tr.lastCheckMs || 0) >= HOUR_MS) {
      closeReason = 'FS_SOFT35';
    } else if (tr.state === 'STRONG_SHORT' && monV2Model && nowMs - (tr.lastCheckMs || 0) >= HOUR_MS) {
      const pSl = predMonV2(monV2Model, ageMin, slLeftPct, curR, tr.mfePct, slDistPct, flushRatePct, breadthPct);
      tr.lastMonV2Prob = Number(pSl.toFixed(3));
      if (pSl >= 0.55) closeReason = 'MON_V2_SS';
    }
    if (nowMs - (tr.lastCheckMs || 0) >= HOUR_MS) tr.lastCheckMs = nowMs;

    const maxAgeMs = tr.extendedRed72 ? 72 * HOUR_MS : 48 * HOUR_MS;
    if (!closeReason && nowMs - tr.entryTime >= maxAgeMs) {
      if (!tr.extendedRed72 && curR <= 0 && tr.state !== 'STRONG_SHORT') {
        tr.extendedRed72 = true;
      } else {
        closeReason = tr.extendedRed72 ? 'TIME_72H' : 'TIME_48H';
      }
    }

    if (closeReason) {
      const netR = Math.max(-100, curR - feePct);
      const pnlUsd = (tr.marginUsd * netR) / 100;
      realizedDelta += pnlUsd;
      cd[tr.symbol] = nowMs + WA_CD_MS;
      book.waClosedTrades.push({
        symbol: tr.symbol,
        state: tr.state,
        direction: tr.direction,
        entryTime: new Date(tr.entryTime).toISOString(),
        exitTime: new Date(nowMs).toISOString(),
        exitReason: closeReason,
        marginUsd: Number(tr.marginUsd.toFixed(2)),
        netPnlPct: Number(netR.toFixed(2)),
        pnlUsd: Number(pnlUsd.toFixed(2)),
      });
      if (book.waClosedTrades.length > 200) book.waClosedTrades = book.waClosedTrades.slice(-200);
      recordEvent(book, { at: new Date(nowMs).toISOString(), type: `WA_${closeReason}`, sym: tr.symbol, pnlUsd: Number(pnlUsd.toFixed(2)) });
      open.splice(i, 1);
    }
  }

  // 2. Enforce single-balance HARD_BUF split <= 1.0000x
  const usedMarginUsd = open.reduce((s, o) => s + o.marginUsd, 0);
  const split = computeHardBufSplit({ nav, openWalletAMargin: usedMarginUsd, buf: PRESET.walletABuf, uMax: PRESET.walletAUMax });

  // 3. Admit eligible new Wallet A FIX40 setups (strictly bounded by `split.walletAAvailUsd`!)
  book.waCapOpens = (book.waCapOpens || []).filter((ts) => nowMs - ts <= DAY_MS);
  let availUsd = split.walletAAvailUsd;
  const activeSyms = new Set(open.map((o) => o.symbol));

  for (const t of tokens || []) {
    if (open.length >= WA_MAX_OPEN || availUsd < 10) break;
    const sym = String(t?.symbol || '').toUpperCase();
    const code = t?.state?.code;
    const fr = Number(t?.metrics?.fundingRatePct ?? 0) / 100;
    const qv24 = Number(t?.quoteVolume24h || 0);
    const px = Number(t?.price || 0);
    if (!sym || isExcluded(sym) || qv24 < WA_MIN_QV || !(px > 0)) continue;
    if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
    if (activeSyms.has(sym) || (cd[sym] || 0) > nowMs) continue;
    if (code === 'CAPITULATION_FLIP' && book.waCapOpens.length >= 2) continue;

    const atrPct = calcAtrPct(t);
    const slDistPct = Math.min(50, Math.max(2, atrPct * 4));
    let mult = slDistPct < 15 ? 0.35 : (slDistPct >= 25 ? 1.45 : 1.0);
    if (code === 'CAPITULATION_FLIP') {
      const fl = Number.isFinite(flushRatePct) ? flushRatePct : 8;
      const chg = Number(t?.change24hPct || 0);
      if (fl >= 50 && chg <= -20) mult *= 1.45;
      else if (fl < 50) mult *= 0.40;
      const recentCaps = open.filter((o) => o.state === 'CAPITULATION_FLIP' && nowMs - o.entryTime <= 12 * HOUR_MS).length;
      mult *= recentCaps <= 1 ? 1.0 : (recentCaps <= 3 ? 0.70 : (recentCaps <= 5 ? 0.50 : 0.35));
    }
    const rawMargin = nav * WA_SLOT_FRAC * clamp(mult, 0.25, 1.80);
    const marginUsd = Math.min(rawMargin, availUsd);
    if (marginUsd < Math.max(8, rawMargin * 0.5)) continue;

    const isS = code === 'FLIP_SHORT';
    open.push({
      symbol: sym,
      state: code,
      direction: isS ? 'SHORT' : 'LONG',
      entryTime: nowMs,
      lastCheckMs: nowMs,
      entryPrice: px,
      lastPrice: px,
      stopLoss: isS ? px * (1 + slDistPct / 100) : px * (1 - slDistPct / 100),
      slDistPct,
      marginUsd: Number(marginUsd.toFixed(2)),
      mfePct: 0,
      curPnlPct: 0,
      extendedRed72: false,
    });
    activeSyms.add(sym);
    availUsd -= marginUsd;
    if (code === 'CAPITULATION_FLIP') book.waCapOpens.push(nowMs);
    recordEvent(book, { at: new Date(nowMs).toISOString(), type: `WA_OPEN_${code}`, sym, marginUsd: Number(marginUsd.toFixed(2)) });
  }

  // 4. Switching fee when carryWeight changes vs previous tick + invariant audit
  const nextUsedUsd = open.reduce((s, o) => s + o.marginUsd, 0);
  const finalSplit = computeHardBufSplit({ nav, openWalletAMargin: nextUsedUsd, buf: PRESET.walletABuf, uMax: PRESET.walletAUMax });
  const dw = Math.abs(finalSplit.carryWeight - Number(book.waPrevCarryWeight ?? finalSplit.carryWeight));
  if (dw > 0.001) {
    const swFee = dw * nav * SWITCH_FEE;
    realizedDelta -= swFee;
    book.feesUsd = Number((book.feesUsd + swFee).toFixed(4));
    book.waPrevCarryWeight = finalSplit.carryWeight;
  }
  const grossExp = Math.min(1.5, finalSplit.carryWeight + nextUsedUsd / nav);
  book.lastCarryWeight = Number(finalSplit.carryWeight.toFixed(4));
  book.lastGrossExposure = Number(grossExp.toFixed(4));
  book.maxGrossExposure = Number(Math.max(book.maxGrossExposure || 0, grossExp).toFixed(4));
  if (grossExp > 1.0001) book.leakCount = Number(book.leakCount || 0) + 1;

  book.waCooldowns = Object.fromEntries(Object.entries(cd).filter(([, ts]) => ts > nowMs));
  book.equity = Number(Math.max(10, book.equity + realizedDelta).toFixed(2));
  return finalSplit;
}

export function buildCarryApexScorecard(store) {
  const books = {};
  for (const [id, b] of Object.entries(store.books || {})) {
    const activeLegs = [];
    for (let si = 0; si < (b.slots || []).length; si++) {
      for (const p of b.slots[si]) {
        if (!p.closed && p.w > 1e-8) {
          activeLegs.push({
            slot: si,
            sym: p.sym,
            side: p.side === 1 ? 'LONG' : 'SHORT',
            weightPct: Number((p.w * 100).toFixed(2)),
            entryPrice: p.entryPrice,
            livePrice: p.livePrice || p.curPrice || p.entryPrice,
            slPx: p.slPx || 0,
            tpRungs: (p.tpRungs || []).map((r) => ({ tpPct: r.tpPct, hit: r.hit })),
          });
        }
      }
    }
    const ct = b.waClosedTrades || [];
    const roiPct = ((Number(b.equity) - Number(b.startBalance || START_EQUITY_USD)) / Number(b.startBalance || START_EQUITY_USD)) * 100;
    books[id] = {
      id: b.id,
      label: b.label,
      rules: b.rules,
      startBalance: b.startBalance,
      equity: Number(Number(b.equity || START_EQUITY_USD).toFixed(2)),
      roiPct: Number(roiPct.toFixed(2)),
      maxDrawdownPct: Number(b.maxDrawdownPct || 0),
      openCarryLegs: activeLegs.length,
      openWaTrades: (b.waOpenTrades || []).length,
      closedWaTrades: ct.length,
      rebalances: Number(b.rebalances || 0),
      tpHits: Number(b.tpHits || 0),
      slHits: Number(b.slHits || 0),
      longKills: Number(b.longKills || 0),
      fundingEvents: Number(b.fundingEvents || 0),
      fundingPnlUsd: Number(b.fundingPnlUsd || 0),
      feesUsd: Number(b.feesUsd || 0),
      carryWeight: Number(b.lastCarryWeight ?? 1),
      grossExposure: Number(b.lastGrossExposure ?? 0),
      maxGrossExposure: Number(b.maxGrossExposure ?? 0),
      leakCount: Number(b.leakCount || 0),
      stablesScale: b.lastStablesScale,
      stablesChg30d: b.lastStablesChg30d,
      stablesSource: b.lastStablesSource,
      spreadScale: b.lastSpreadScale,
      lastEpochIso: b.lastEpochMs ? new Date(b.lastEpochMs).toISOString() : null,
      activeLegs: activeLegs.slice(0, 30),
      recentEvents: (b.recentEvents || []).slice(-12).reverse(),
    };
  }
  return {
    name: store.name,
    startedAt: store.startedAt,
    lastUpdatedAt: store.lastUpdatedAt,
    nextRebalanceAt: store.nextRebalanceAt,
    isolatedFrom: store.isolatedFrom,
    books,
  };
}

export async function recordShadowCarryApexScan(source, tokens, {
  storePath = DEFAULT_STORE_PATH,
  modelPath = DEFAULT_MON_V2_PATH,
  nowMs = Date.now(),
  flushRatePct = null,
  breadthPct = null,
} = {}) {
  if (!source || source === 'sim' || !Array.isArray(tokens) || !tokens.length) return { skipped: true };
  const run = async () => {
    const [store, monV2Model] = await Promise.all([
      loadCarryApexStore(storePath),
      loadMonV2(modelPath),
    ]);
    const b27 = store.books.M10_APEX_STBL_QV65;
    const b28 = store.books.A20_FIX40_PLUS_M10_STBL_QV65;
    const b29 = store.books.A20_FIX40_PLUS_UNION_A_Q08;
    const epochMs = floor8hEpoch(nowMs);

    // Initialize lastEpochMs on very first boot so slot 0 opens cleanly on the next 8h UTC boundary (00Z/08Z/16Z).
    if (!b27.lastEpochMs && !b28.lastEpochMs) {
      b27.lastEpochMs = epochMs;
      b28.lastEpochMs = epochMs;
      b29.lastEpochMs = epochMs;
      store.nextRebalanceAt = new Date(epochMs + H8_MS).toISOString();
    }

    const needRebal = epochMs > Number(b27.lastEpochMs || 0) || epochMs > Number(b28.lastEpochMs || 0) || epochMs > Number(b29.lastEpochMs || 0);
    let rebalanceBundle = null;
    const priceMap = await fetchBulkBinancePrices();
    for (const t of tokens) {
      const sym = String(t?.symbol || '').toUpperCase();
      const px = Number(t?.price || 0);
      if (sym && px > 0 && !priceMap.has(sym)) priceMap.set(sym, px);
    }

    if (needRebal) {
      const [univ, stbl] = await Promise.all([
        fetchLiveCarryCandidates(epochMs),
        fetchStablesChg30d(nowMs),
      ]);
      for (const [s, px] of univ.priceMap) priceMap.set(s, px);
      const scored = computeCarryAlphaScores(univ.candidates, PRESET, { stablesChg30d: stbl.chg30d });
      if (scored.ranked.length >= 10) {
        rebalanceBundle = {
          epochMs,
          ranked: scored.ranked,
          grossScale: scored.grossScale,
          spreadScale: scored.spreadScale,
          stablesScale: scored.stablesScale,
          stablesChg30d: stbl.chg30d,
          stablesSource: stbl.source,
        };
        store.nextRebalanceAt = new Date(epochMs + H8_MS).toISOString();
      }
    }

    // Periodically poll real Binance funding settlements for all live open carry legs
    const openSyms = [];
    for (const b of [b27, b28, b29]) {
      for (const slot of b.slots) for (const p of slot) if (!p.closed && p.w > 1e-8) openSyms.push(p.sym);
    }
    let fundingBySym = null;
    if (openSyms.length && (needRebal || nowMs - Number(b27.lastFundingPollMs || 0) >= FUNDING_POLL_MS)) {
      fundingBySym = await fetchRecentFundingBySym(openSyms);
      b27.lastFundingPollMs = nowMs;
      b28.lastFundingPollMs = nowMs;
      b29.lastFundingPollMs = nowMs;
    }

    // Step #27 (pure carry q=.10, 1.0x budget)
    stepCarryBookTick(b27, { nowMs, priceMap, fundingBySym, rebalanceBundle, navScale: 1.0, preset: PRESET });
    const w27 = calcBookCarryUnrealized(b27, priceMap);
    b27.lastCarryWeight = 1.0;
    b27.lastGrossExposure = Number(Math.min(1, w27.activeWeight).toFixed(4));
    b27.maxGrossExposure = Number(Math.max(b27.maxGrossExposure || 0, b27.lastGrossExposure).toFixed(4));

    // Step #28 (single-balance HARD_BUF: Wallet A FIX40 + Carry q=.10 <= 1.0000x!)
    const split28 = stepWalletAFix40Sleeve(b28, tokens, { nowMs, priceMap, monV2Model, flushRatePct, breadthPct });
    stepCarryBookTick(b28, { nowMs, priceMap, fundingBySym, rebalanceBundle, navScale: split28.carryWeight, preset: PRESET });
    calcBookCarryUnrealized(b28, priceMap);

    // Step #29 (higher-conviction twin: Wallet A FIX40 + UNION-A q=.08/b=.18 <= 1.0000x!)
    const split29 = stepWalletAFix40Sleeve(b29, tokens, { nowMs, priceMap, monV2Model, flushRatePct, breadthPct });
    stepCarryBookTick(b29, { nowMs, priceMap, fundingBySym, rebalanceBundle, navScale: split29.carryWeight, preset: PRESET_Q08 });
    calcBookCarryUnrealized(b29, priceMap);

    store.lastUpdatedAt = new Date(nowMs).toISOString();
    await saveCarryApexStore(store, storePath);
    return { skipped: false, rebalanced: Boolean(rebalanceBundle), nextRebalanceAt: store.nextRebalanceAt };
  };
  const next = writeChain.then(run, run);
  writeChain = next.catch(() => {});
  return next;
}

export async function getCarryApexScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadCarryApexStore(storePath);
  return buildCarryApexScorecard(store);
}
