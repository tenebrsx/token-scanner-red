/**
 * Isolated Delta-Neutral Basis-Carry Shadow Suite (#49–#51, Paper-Only, Zero Keys!)
 *
 * Strictly isolated in `data/paper_trades_dn_basis_carry.json`:
 *   - ZERO mutations to locked `#27–#29`, `Wallet A-Lab #1–#26`, `P1/V5`, `U1`, `Q-10K`,
 *     `stateMachine.js`, `riskEngine.js`, `aggregator.js`, `paperLogger.js`, or live trades.
 *
 * Books ($10,000 start each, 2.5x Classic Two-Wallet Margin, max 10 concurrent):
 *   - #49 `DN_N50_B1_CAP50_96`   : r8h <= -50bp, basis0 <= -1.0%, FF > -10bp/8h or 96h, CAP+50%, BSL-15%
 *   - #50 `DN_N100_B1_CAP50_168` : r8h <= -100bp, basis0 <= -1.0%, FF > -10bp/8h or 168h, CAP+50%, BSL-15%
 *   - #51 `DN_N50_B1_SP20_CAP50` : #49 + live spotSpread <= 20bp entry gate (tests C-48 live!)
 *
 * Real-world honesty baked in:
 *   - Equal-coin qty (TRUE Δ = 0.0000), side-of-book fills (buy perp Ask / short spot Bid -> sell perp Bid / cover spot Ask)
 *   - Live L2 depth (limit=20) VWAP slippage logged for BOTH $1k and $5k legs at entry/exit
 *   - Actual settled funding ONLY from `fapi/v1/fundingRate` (strictly `ft > entryMs`, minute-bucket dedupe)
 *   - 4 parallel equity ladders: B100 (primary), B200, B365, and MakerB100 comparator
 *   - Live public `isMarginTradingAllowed` flag (fail-closed if unavailable; never assumes borrowable inventory!)
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { isExcludedResMomSymbol } from './shadowWalletResMom.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_dn_basis_carry.json');

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const M1_MS = 60_000;
const START_EQUITY = 10_000;
const MAX_OPEN = 10;
const BUFFER_MULT = 2.5;        // Classic two-wallet 2.5x capital multiplier (40% active pair / 60% cash buffer)
const COOLDOWN_MS = 24 * HOUR_MS;
const MIN_PERP_QV24 = 5_000_000;
const MAX_ABS_BASIS0 = 0.20;
const SPOT_CAP_PCT = 0.50;      // Unwind both legs if spot rallies >= +50%
const BASIS_SL_PCT = -0.15;     // Unwind both legs if combined basis loss <= -15% of active pair budget
const TAKER_FEE_SIDE = 0.0010;  // 10bp per side conservative (0.20% RT on total pair notional, ON TOP of real book spread!)
const MAKER_FEE_RT = 0.0010;    // 10bp RT maker comparator
const POLL_MIN_MS = 90_000;     // At most once every 90s during live scanner loop
const MARGIN_TTL_MS = 6 * HOUR_MS;
const FUND_INFO_TTL_MS = 30 * 60_000;
const FETCH_TIMEOUT_MS = 6_000;
const STD_IVS = [1, 2, 4, 8];

export const DN_BOOKS = [
  {
    id: 'DN_N50_B1_CAP50_96',
    label: '#49 DN_N50_B1_CAP50_96 (2.5×)',
    rules: 'MARGIN · r8h≤-50bp · b0≤-1% · FF>-10bp/96h · CAP50/BSL15 · L2 fills · B100/200/365',
    thr8h: -0.0050,
    maxBasis0: -0.010,
    flip8h: -0.0010,
    maxHoldH: 96,
    maxSpotSpreadBps: null,
  },
  {
    id: 'DN_N100_B1_CAP50_168',
    label: '#50 DN_N100_B1_CAP50_168 (2.5×)',
    rules: 'MARGIN · r8h≤-100bp · b0≤-1% · FF>-10bp/168h · CAP50/BSL15 · L2 fills · B100/200/365',
    thr8h: -0.0100,
    maxBasis0: -0.010,
    flip8h: -0.0010,
    maxHoldH: 168,
    maxSpotSpreadBps: null,
  },
  {
    id: 'DN_N50_B1_SP20_CAP50',
    label: '#51 DN_N50_B1_SP20_CAP50 (2.5×)',
    rules: 'MARGIN · #49 + live spotSpread≤20bp (C-48 test) · CAP50/BSL15 · L2 fills · B100/200/365',
    thr8h: -0.0050,
    maxBasis0: -0.010,
    flip8h: -0.0010,
    maxHoldH: 96,
    maxSpotSpreadBps: 20,
  },
];

const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r4 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(4));
const isExcluded = (s) => {
  const sym = String(s || '').toUpperCase();
  return !sym || !sym.endsWith('USDT') || isExcludedResMomSymbol(sym);
};
const minuteBucket = (ms) => Math.round(Number(ms) / M1_MS) * M1_MS;

function normInterval(ivH) {
  const h = Number(ivH);
  if (STD_IVS.includes(h)) return h;
  return 8;
}

/**
 * Computes exact L2 VWAP fill price for `targetUsd` notional on one side of the order book.
 * Returns { vwap, top, slipBps, filledUsd, fullFill } or null if empty.
 */
export function computeL2Vwap(levels, targetUsd) {
  if (!Array.isArray(levels) || !levels.length || !(targetUsd > 0)) return null;
  let remUsd = targetUsd;
  let totalQty = 0;
  let totalUsd = 0;
  const top = Number(levels[0][0]);
  if (!(top > 0)) return null;
  for (const lvl of levels) {
    const px = Number(lvl[0]);
    const qty = Number(lvl[1]);
    if (!(px > 0 && qty > 0)) continue;
    const capUsd = px * qty;
    const takeUsd = Math.min(remUsd, capUsd);
    totalUsd += takeUsd;
    totalQty += takeUsd / px;
    remUsd -= takeUsd;
    if (remUsd <= 1e-6) break;
  }
  if (!(totalQty > 0)) return null;
  const vwap = totalUsd / totalQty;
  const slipBps = Math.abs(vwap - top) / top * 10_000;
  return { vwap, top, slipBps: r2(slipBps), filledUsd: r2(totalUsd), fullFill: remUsd <= 1e-3 };
}

function emptyBook(def) {
  return {
    id: def.id,
    label: def.label,
    rules: def.rules,
    startBalance: START_EQUITY,
    equity: START_EQUITY,          // Primary: B100 (100% APR borrow, real L2/book spreads + taker fees)
    equityB200: START_EQUITY,
    equityB365: START_EQUITY,
    equityMakerB100: START_EQUITY,
    peakEquity: START_EQUITY,
    maxDrawdownPct: 0,
    fundingPnlUsd: 0,
    borrowB100Usd: 0,
    feesUsd: 0,
    openPositions: [],
    closedTrades: [],
    cooldowns: {},
    recentEvents: [],
    exitReasons: {},
    skipReasons: {},
  };
}

export function createEmptyDnStore(nowMs = Date.now()) {
  const iso = new Date(nowMs).toISOString();
  return {
    name: 'Delta-Neutral Basis-Carry Shadow Suite (#49–#51)',
    startedAt: iso,
    lastRefreshAt: null,
    lastPollOkAt: null,
    lastPollError: null,
    marginCount: 0,
    lastCandidates: [],
    isolatedFrom: ['#27–#29', 'Wallet A', 'Wallet A-Lab #1–#26', 'P1', 'U1', 'V5', 'Q-10K', 'riskEngine'],
    books: Object.fromEntries(DN_BOOKS.map((d) => [d.id, emptyBook(d)])),
  };
}

function recordDd(book) {
  if (book.equity > book.peakEquity) book.peakEquity = book.equity;
  const dd = book.peakEquity > 0 ? ((book.peakEquity - book.equity) / book.peakEquity) * 100 : 0;
  if (dd > book.maxDrawdownPct) book.maxDrawdownPct = r4(dd);
}

/**
 * Pure deterministic step function: accrues settled funding, checks exits (SPOT_CAP, BASIS_SL,
 * FUND_FLIP, TIME), and opens eligible entries using real live quotes & optional L2 depth fills.
 * Exported cleanly for deterministic unit testing with zero network calls!
 */
export function evaluateDnBookStep(book, def, marketMap, nowMs, { fundingBySym = null, depthFills = null } = {}) {
  let changed = false;
  const bumpSkip = (rsn) => { book.skipReasons[rsn] = (book.skipReasons[rsn] || 0) + 1; };

  // 1. Update open positions: accrue settled funding + check CAP50 / BASIS_SL / FUND_FLIP / TIME
  const remaining = [];
  for (const pos of book.openPositions) {
    const mkt = marketMap.get(pos.sym);
    if (!mkt) { remaining.push(pos); continue; }

    // Accrue any NEW settled funding events strictly AFTER entryMs (minute-bucket deduped!)
    const seenSet = new Set(pos.settledBuckets || []);
    let latestSettledR8h = pos.lastSettledR8h;
    const fRows = fundingBySym?.get(pos.sym) || [];
    for (const ev of fRows) {
      const ft = Number(ev.fundingTime);
      const fr = Number(ev.fundingRate);
      if (!(ft > pos.entryMs && ft <= nowMs && Number.isFinite(fr))) continue;
      const bk = minuteBucket(ft);
      if (seenSet.has(bk)) continue;
      seenSet.add(bk);
      const markAtEv = Number(ev.markPrice) > 0 ? Number(ev.markPrice) : mkt.perpMark;
      // LONG perp receives negative funding -> pnl = -qty * mark * fr
      const pnlUsd = -pos.qty * markAtEv * fr;
      pos.fundingPnlUsd = (pos.fundingPnlUsd || 0) + pnlUsd;
      pos.fundingCount = (pos.fundingCount || 0) + 1;
      pos.lastSettledAtMs = Math.max(pos.lastSettledAtMs || pos.entryMs, ft);
      // Infer interval from previous settled bucket if available
      let ivH = pos.lastIvH || mkt.ivH || 8;
      if (ev.ivH && STD_IVS.includes(Number(ev.ivH))) ivH = Number(ev.ivH);
      latestSettledR8h = fr * (8 / ivH);
      pos.lastIvH = ivH;
      pos.lastSettledR8h = latestSettledR8h;
      changed = true;
    }
    pos.settledBuckets = [...seenSet].sort((a, b) => a - b).slice(-200);

    // Update live extremes & MTM
    const spUp = (mkt.spotAsk - pos.spotEntry) / pos.spotEntry;
    const pDn = (mkt.perpBid - pos.perpEntry) / pos.perpEntry;
    const liveBasisPnlUsd = pos.qty * ((mkt.perpBid - pos.perpEntry) - (mkt.spotAsk - pos.spotEntry));
    const liveBasisPnlPct = (liveBasisPnlUsd / pos.pairBudgetUsd) * 100;
    pos.lastPerpBid = mkt.perpBid;
    pos.lastSpotAsk = mkt.spotAsk;
    pos.lastBasisPnlPct = r2(liveBasisPnlPct);
    pos.lastR8hBps = r2(mkt.r8h * 10_000);
    pos.maxSpotUpPct = r2(Math.max(pos.maxSpotUpPct || 0, spUp * 100));
    pos.minPerpDnPct = r2(Math.min(pos.minPerpDnPct || 0, pDn * 100));
    pos.minBasisPnlPct = r2(Math.min(pos.minBasisPnlPct || 0, liveBasisPnlPct));
    const holdH = (nowMs - pos.entryMs) / HOUR_MS;
    pos.holdHours = r2(holdH);

    let exitReason = null;
    if (spUp >= SPOT_CAP_PCT) exitReason = 'SPOT_CAP50';
    else if (liveBasisPnlUsd / pos.pairBudgetUsd <= BASIS_SL_PCT) exitReason = 'BASIS_SL15';
    else if (latestSettledR8h !== null && Number.isFinite(latestSettledR8h) && latestSettledR8h > def.flip8h && pos.fundingCount > 0) exitReason = 'FUND_FLIP';
    else if (holdH >= def.maxHoldH) exitReason = 'TIME';

    if (!exitReason) { remaining.push(pos); continue; }

    // Close using L2 depth VWAP if provided, else top-of-book side fills (sell perp Bid, buy-to-cover spot Ask)
    const df = depthFills?.exit?.get(pos.sym) || null;
    const perpExit = df?.perpBidVwap > 0 ? df.perpBidVwap : mkt.perpBid;
    const spotExit = df?.spotAskVwap > 0 ? df.spotAskVwap : mkt.spotAsk;
    const perpExitMid = mkt.perpMid;
    const spotExitMid = mkt.spotMid;
    const basisPnlUsd = pos.qty * ((perpExit - pos.perpEntry) - (spotExit - pos.spotEntry));
    const midBasisPnlUsd = pos.qty * ((perpExitMid - pos.perpEntryMid) - (spotExitMid - pos.spotEntryMid));
    const exitNotional = pos.qty * (perpExit + spotExit);
    const feeRtUsd = (pos.entryFeeUsd || 0) + TAKER_FEE_SIDE * exitNotional;
    const makerFeeRtUsd = MAKER_FEE_RT * 0.5 * (pos.pairBudgetUsd + exitNotional);
    const holdDays = Math.max(0, (nowMs - pos.entryMs) / DAY_MS);
    const borBase = pos.qty * pos.spotEntry * (holdDays / 365);
    const bor100 = borBase * 1.00;
    const bor200 = borBase * 2.00;
    const bor365 = borBase * 3.65;
    const fUsd = pos.fundingPnlUsd || 0;

    const netB100 = basisPnlUsd + fUsd - bor100 - feeRtUsd;
    const netB200 = basisPnlUsd + fUsd - bor200 - feeRtUsd;
    const netB365 = basisPnlUsd + fUsd - bor365 - feeRtUsd;
    const netMakerB100 = midBasisPnlUsd + fUsd - bor100 - makerFeeRtUsd;

    book.equity = r4(book.equity + netB100);
    book.equityB200 = r4(book.equityB200 + netB200);
    book.equityB365 = r4(book.equityB365 + netB365);
    book.equityMakerB100 = r4(book.equityMakerB100 + netMakerB100);
    book.fundingPnlUsd = r4(book.fundingPnlUsd + fUsd);
    book.borrowB100Usd = r4(book.borrowB100Usd + bor100);
    book.feesUsd = r4(book.feesUsd + feeRtUsd);
    book.exitReasons[exitReason] = (book.exitReasons[exitReason] || 0) + 1;
    // Enforce 24h cooldown from close so CAP50/BASIS_SL15/TIME exits never churn or re-enter the same squeeze immediately
    book.cooldowns[pos.sym] = nowMs;
    recordDd(book);

    const closed = {
      sym: pos.sym,
      entryAt: new Date(pos.entryMs).toISOString(),
      exitAt: new Date(nowMs).toISOString(),
      holdHours: r2(holdH),
      reason: exitReason,
      entryR8hBps: pos.entryR8hBps,
      entryBasis0Pct: pos.entryBasis0Pct,
      entrySpotSpreadBps: pos.entrySpotSpreadBps,
      exitSpotSpreadBps: r2(mkt.spotSpreadBps),
      l2Slip1kBps: pos.l2Slip1kBps,
      l2Slip5kBps: pos.l2Slip5kBps,
      exitL2Slip1kBps: df?.slip1kBps ?? null,
      fillSource: df?.source || 'bookTicker',
      pairBudgetUsd: r2(pos.pairBudgetUsd),
      slotCapUsd: r2(pos.slotCapUsd),
      basisPnlUsd: r2(basisPnlUsd),
      fundingPnlUsd: r2(fUsd),
      fundingCount: pos.fundingCount || 0,
      bor100Usd: r2(bor100),
      feeRtUsd: r2(feeRtUsd),
      netB100Usd: r2(netB100),
      netB200Usd: r2(netB200),
      netB365Usd: r2(netB365),
      netMakerB100Usd: r2(netMakerB100),
      rocSlotPct: r2((netB100 / pos.slotCapUsd) * 100),
      maxSpotUpPct: pos.maxSpotUpPct,
      minBasisPnlPct: pos.minBasisPnlPct,
    };
    book.closedTrades.push(closed);
    if (book.closedTrades.length > 400) book.closedTrades.shift();
    book.recentEvents.push({ ts: closed.exitAt, type: 'CLOSE', sym: pos.sym, reason: exitReason, netB100Usd: closed.netB100Usd });
    if (book.recentEvents.length > 100) book.recentEvents.shift();
    changed = true;
  }
  book.openPositions = remaining;

  // 2. Evaluate new entries (deterministic ranking: deepest funding r8h first, then spotQv/perpQv desc, then sym!)
  if (book.openPositions.length >= MAX_OPEN) return changed;
  const openSyms = new Set(book.openPositions.map((p) => p.sym));
  const cands = [...marketMap.values()]
    .filter((m) => m.isMargin && m.perpQv24 >= MIN_PERP_QV24 && m.r8h <= def.thr8h && m.basis0 <= def.maxBasis0 && Math.abs(m.basis0) <= MAX_ABS_BASIS0)
    .sort((a, b) => a.r8h - b.r8h || b.perpQv24 - a.perpQv24 || a.sym.localeCompare(b.sym));

  for (const m of cands) {
    if (book.openPositions.length >= MAX_OPEN) break;
    if (openSyms.has(m.sym)) continue;
    if (nowMs - (book.cooldowns[m.sym] || 0) < COOLDOWN_MS) { bumpSkip('COOLDOWN'); continue; }
    if (def.maxSpotSpreadBps !== null && m.spotSpreadBps > def.maxSpotSpreadBps) { bumpSkip('SPREAD_GT_20BP'); continue; }
    // Post-R17 cliff guard: never enter within 60s of the settlement timestamp!
    if (m.nextFundingTime > 0 && (m.nextFundingTime - nowMs >= -60_000 && m.nextFundingTime - nowMs <= 60_000)) { bumpSkip('R17_CLIFF'); continue; }

    const slotCapUsd = book.equity / MAX_OPEN;
    const pairBudgetUsd = slotCapUsd / BUFFER_MULT;
    const df = depthFills?.entry?.get(m.sym) || null;
    const perpEntry = df?.perpAskVwap > 0 ? df.perpAskVwap : m.perpAsk;
    const spotEntry = df?.spotBidVwap > 0 ? df.spotBidVwap : m.spotBid;
    if (!(perpEntry > 0 && spotEntry > 0)) { bumpSkip('BAD_QUOTE'); continue; }
    const qty = pairBudgetUsd / (perpEntry + spotEntry);
    const entryFeeUsd = TAKER_FEE_SIDE * pairBudgetUsd;

    book.openPositions.push({
      sym: m.sym,
      entryMs: nowMs,
      entryAt: new Date(nowMs).toISOString(),
      qty,
      perpEntry,
      spotEntry,
      perpEntryMid: m.perpMid,
      spotEntryMid: m.spotMid,
      slotCapUsd,
      pairBudgetUsd,
      entryFeeUsd,
      entryR8hBps: r2(m.r8h * 10_000),
      entryBasis0Pct: r2(m.basis0 * 100),
      entrySpotSpreadBps: r2(m.spotSpreadBps),
      entryPerpSpreadBps: r2(m.perpSpreadBps),
      entryIvH: m.ivH,
      lastIvH: m.ivH,
      l2Slip1kBps: df?.slip1kBps ?? null,
      l2Slip5kBps: df?.slip5kBps ?? null,
      fillSource: df?.source || 'bookTicker',
      fundingPnlUsd: 0,
      fundingCount: 0,
      lastSettledAtMs: nowMs,
      lastSettledR8h: null,
      settledBuckets: [],
      maxSpotUpPct: 0,
      minPerpDnPct: 0,
      minBasisPnlPct: 0,
      lastBasisPnlPct: 0,
      lastPerpBid: m.perpBid,
      lastSpotAsk: m.spotAsk,
      lastR8hBps: r2(m.r8h * 10_000),
      holdHours: 0,
    });
    book.cooldowns[m.sym] = nowMs;
    openSyms.add(m.sym);
    book.recentEvents.push({ ts: new Date(nowMs).toISOString(), type: 'OPEN', sym: m.sym, r8hBps: r2(m.r8h * 10_000), basis0Pct: r2(m.basis0 * 100), spSprBps: r2(m.spotSpreadBps) });
    if (book.recentEvents.length > 100) book.recentEvents.shift();
    changed = true;
  }
  return changed;
}

// Runtime caches & single-flight mutex
let writeChain = Promise.resolve();
let pollInFlight = false;
let lastPollAttemptMs = 0;
let marginCache = { atMs: 0, set: null };
let fundInfoCache = { atMs: 0, map: null };

async function jget(url, fetchImpl = fetch, timeoutMs = FETCH_TIMEOUT_MS) {
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r.json();
}

async function getMarginSet(nowMs, fetchImpl) {
  if (marginCache.set && nowMs - marginCache.atMs < MARGIN_TTL_MS) return marginCache.set;
  const info = await jget('https://data-api.binance.vision/api/v3/exchangeInfo', fetchImpl, 12_000);
  const set = new Set();
  for (const s of info?.symbols || []) {
    if (s.quoteAsset === 'USDT' && s.status === 'TRADING' && s.isMarginTradingAllowed === true) set.add(s.symbol);
  }
  marginCache = { atMs: nowMs, set };
  return set;
}

async function getFundInfoMap(nowMs, fetchImpl) {
  if (fundInfoCache.map && nowMs - fundInfoCache.atMs < FUND_INFO_TTL_MS) return fundInfoCache.map;
  const rows = await jget('https://fapi.binance.com/fapi/v1/fundingInfo', fetchImpl);
  const map = new Map();
  for (const x of rows || []) map.set(x.symbol, normInterval(x.fundingIntervalHours));
  fundInfoCache = { atMs: nowMs, map };
  return map;
}

async function fetchDepthFill(sym, side, fetchImpl) {
  try {
    const [pD, sD] = await Promise.all([
      jget(`https://fapi.binance.com/fapi/v1/depth?symbol=${sym}&limit=20`, fetchImpl),
      jget(`https://data-api.binance.vision/api/v3/depth?symbol=${sym}&limit=20`, fetchImpl),
    ]);
    if (side === 'entry') {
      const p1 = computeL2Vwap(pD?.asks, 500), s1 = computeL2Vwap(sD?.bids, 500);
      const p5 = computeL2Vwap(pD?.asks, 2500), s5 = computeL2Vwap(sD?.bids, 2500);
      if (!p1 || !s1) return null;
      return {
        source: 'l2_depth_20',
        perpAskVwap: p1.vwap,
        spotBidVwap: s1.vwap,
        slip1kBps: r2(0.5 * (p1.slipBps + s1.slipBps)),
        slip5kBps: p5 && s5 ? r2(0.5 * (p5.slipBps + s5.slipBps)) : null,
      };
    }
    const p1 = computeL2Vwap(pD?.bids, 500), s1 = computeL2Vwap(sD?.asks, 500);
    if (!p1 || !s1) return null;
    return {
      source: 'l2_depth_20',
      perpBidVwap: p1.vwap,
      spotAskVwap: s1.vwap,
      slip1kBps: r2(0.5 * (p1.slipBps + s1.slipBps)),
    };
  } catch {
    return null;
  }
}

export async function loadDnStore(storePath = DEFAULT_STORE_PATH, nowMs = Date.now()) {
  const existing = await readJsonStoreSafe(storePath);
  if (existing && existing.books) return existing;
  return createEmptyDnStore(nowMs);
}

/**
 * Live throttled poll (runs non-blocking from scanner loop every >= 90s).
 * Zero API keys required. Fail-closed on missing margin list or stale quotes!
 */
export async function recordShadowDnBasisCarryScan(_source, _results, { storePath = DEFAULT_STORE_PATH, fetchImpl = fetch, nowMs = Date.now(), force = false } = {}) {
  if (!force && (pollInFlight || nowMs - lastPollAttemptMs < POLL_MIN_MS)) return null;
  pollInFlight = true;
  lastPollAttemptMs = nowMs;

  const task = writeChain.then(async () => {
    const store = await loadDnStore(storePath, nowMs);
    store.lastRefreshAt = new Date(nowMs).toISOString();
    try {
      const [marginSet, fundInfo, premRows, tick24, perpBook, spotBook] = await Promise.all([
        getMarginSet(nowMs, fetchImpl),
        getFundInfoMap(nowMs, fetchImpl),
        jget('https://fapi.binance.com/fapi/v1/premiumIndex', fetchImpl),
        jget('https://fapi.binance.com/fapi/v1/ticker/24hr', fetchImpl),
        jget('https://fapi.binance.com/fapi/v1/ticker/bookTicker', fetchImpl),
        jget('https://data-api.binance.vision/api/v3/ticker/bookTicker', fetchImpl),
      ]);
      if (!marginSet || marginSet.size < 100) throw new Error(`marginSet too small (${marginSet?.size || 0}) — fail-closed`);
      store.marginCount = marginSet.size;

      const qvMap = new Map(); for (const x of tick24 || []) qvMap.set(x.symbol, Number(x.quoteVolume || 0));
      const pBk = new Map(); for (const x of perpBook || []) pBk.set(x.symbol, { bid: Number(x.bidPrice), ask: Number(x.askPrice) });
      const sBk = new Map(); for (const x of spotBook || []) sBk.set(x.symbol, { bid: Number(x.bidPrice), ask: Number(x.askPrice) });

      const marketMap = new Map();
      for (const x of premRows || []) {
        const sym = x.symbol;
        if (isExcluded(sym)) continue;
        const pb = pBk.get(sym), sb = sBk.get(sym);
        if (!pb || !sb || !(pb.bid > 0 && pb.ask >= pb.bid && sb.bid > 0 && sb.ask >= sb.bid)) continue;
        const ivH = fundInfo.get(sym) || 8;
        const fr = Number(x.lastFundingRate);
        if (!Number.isFinite(fr)) continue;
        const r8h = fr * (8 / ivH);
        const perpMid = 0.5 * (pb.bid + pb.ask);
        const spotMid = 0.5 * (sb.bid + sb.ask);
        const basis0 = (perpMid - spotMid) / spotMid;
        marketMap.set(sym, {
          sym,
          isMargin: marginSet.has(sym),
          ivH,
          fr,
          r8h,
          nextFundingTime: Number(x.nextFundingTime || 0),
          perpMark: Number(x.markPrice || perpMid),
          perpBid: pb.bid,
          perpAsk: pb.ask,
          perpMid,
          spotBid: sb.bid,
          spotAsk: sb.ask,
          spotMid,
          basis0,
          perpSpreadBps: ((pb.ask - pb.bid) / pb.bid) * 10_000,
          spotSpreadBps: ((sb.ask - sb.bid) / sb.bid) * 10_000,
          perpQv24: qvMap.get(sym) || 0,
        });
      }

      // Fetch real settled funding history ONLY for symbols currently held open!
      const openSyms = new Set();
      for (const b of Object.values(store.books)) for (const p of b.openPositions) openSyms.add(p.sym);
      const fundingBySym = new Map();
      for (const sym of openSyms) {
        let minStart = nowMs;
        for (const b of Object.values(store.books)) {
          for (const p of b.openPositions) if (p.sym === sym) minStart = Math.min(minStart, p.lastSettledAtMs || p.entryMs);
        }
        try {
          const rows = await jget(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${sym}&startTime=${Math.floor(minStart) + 1}&limit=100`, fetchImpl);
          if (Array.isArray(rows)) {
            const ivH = fundInfo.get(sym) || 8;
            fundingBySym.set(sym, rows.map((r) => ({ fundingTime: Number(r.fundingTime), fundingRate: Number(r.fundingRate), markPrice: Number(r.markPrice || 0), ivH })));
          }
        } catch { /* retry next poll */ }
      }

      // Fetch L2 depth=20 ONLY for candidate entries & open positions (tiny REST footprint!)
      const entryNeed = new Set();
      for (const m of marketMap.values()) {
        if (m.isMargin && m.perpQv24 >= MIN_PERP_QV24 && m.r8h <= -0.0050 && m.basis0 <= -0.010 && Math.abs(m.basis0) <= MAX_ABS_BASIS0) entryNeed.add(m.sym);
      }
      const depthFills = { entry: new Map(), exit: new Map() };
      for (const sym of [...entryNeed].slice(0, 12)) {
        const df = await fetchDepthFill(sym, 'entry', fetchImpl);
        if (df) depthFills.entry.set(sym, df);
      }
      for (const sym of openSyms) {
        const df = await fetchDepthFill(sym, 'exit', fetchImpl);
        if (df) depthFills.exit.set(sym, df);
      }

      // Snapshot top 10 negative-funding marginable candidates for live observability!
      store.lastCandidates = [...marketMap.values()]
        .filter((m) => m.isMargin && m.r8h <= -0.0020)
        .sort((a, b) => a.r8h - b.r8h)
        .slice(0, 10)
        .map((m) => ({
          sym: m.sym,
          ivH: m.ivH,
          r8hBps: r2(m.r8h * 10_000),
          basis0Pct: r2(m.basis0 * 100),
          spotSpreadBps: r2(m.spotSpreadBps),
          perpQv24M: r2(m.perpQv24 / 1e6),
          eligibleN50: m.perpQv24 >= MIN_PERP_QV24 && m.r8h <= -0.0050 && m.basis0 <= -0.010,
          eligibleSp20: m.perpQv24 >= MIN_PERP_QV24 && m.r8h <= -0.0050 && m.basis0 <= -0.010 && m.spotSpreadBps <= 20,
        }));

      for (const def of DN_BOOKS) {
        if (!store.books[def.id]) store.books[def.id] = emptyBook(def);
        evaluateDnBookStep(store.books[def.id], def, marketMap, nowMs, { fundingBySym, depthFills });
      }
      store.lastPollOkAt = new Date(nowMs).toISOString();
      store.lastPollError = null;
      await writeJsonStoreAtomic(storePath, store);
      return store;
    } catch (err) {
      store.lastPollError = String(err?.message || err);
      await writeJsonStoreAtomic(storePath, store).catch(() => {});
      return null;
    }
  });
  writeChain = task.catch(() => {});
  try {
    return await task;
  } finally {
    pollInFlight = false;
  }
}

export async function getDnBasisCarryScorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadDnStore(storePath);
  const books = {};
  for (const def of DN_BOOKS) {
    const b = store.books[def.id] || emptyBook(def);
    const closed = b.closedTrades || [];
    const wins = closed.filter((t) => Number(t.netB100Usd) > 0);
    const losses = closed.filter((t) => Number(t.netB100Usd) <= 0);
    const gW = wins.reduce((s, t) => s + Number(t.netB100Usd), 0);
    const gL = Math.abs(losses.reduce((s, t) => s + Number(t.netB100Usd), 0));
    books[def.id] = {
      id: def.id,
      label: def.label,
      rules: def.rules,
      startBalance: b.startBalance,
      equity: r2(b.equity),
      equityB200: r2(b.equityB200),
      equityB365: r2(b.equityB365),
      equityMakerB100: r2(b.equityMakerB100),
      roiPct: r2(((b.equity - b.startBalance) / b.startBalance) * 100),
      maxDrawdownPct: r2(b.maxDrawdownPct),
      fundingPnlUsd: r2(b.fundingPnlUsd),
      borrowB100Usd: r2(b.borrowB100Usd),
      feesUsd: r2(b.feesUsd),
      openCount: (b.openPositions || []).length,
      closedCount: closed.length,
      winRatePct: closed.length ? r2((wins.length / closed.length) * 100) : null,
      profitFactor: gL > 0 ? r2(gW / gL) : (gW > 0 ? 99 : null),
      exitReasons: b.exitReasons || {},
      skipReasons: b.skipReasons || {},
      openPositions: (b.openPositions || []).slice(-20),
      recentClosed: closed.slice(-30).reverse(),
      recentEvents: (b.recentEvents || []).slice(-25).reverse(),
    };
  }
  return {
    name: store.name,
    startedAt: store.startedAt,
    lastRefreshAt: store.lastRefreshAt,
    lastPollOkAt: store.lastPollOkAt,
    lastPollError: store.lastPollError,
    marginCount: store.marginCount || 0,
    lastCandidates: store.lastCandidates || [],
    isolatedFrom: store.isolatedFrom,
    books,
  };
}
