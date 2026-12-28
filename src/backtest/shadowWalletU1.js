/**
 * Shadow Wallet U1 — Unified Adaptive Flagship Portfolio (`SUPER-D` / `SUPER-G` / `U1 BAL legacy`)
 *
 * Strictly <= 1.0x gross exposure, zero leverage blowups, paper-only, read-only on C3, T1, and P1.
 *
 * Side-by-side live books (`data/paper_trades_wallet_u1.json`, `7Y` `BTC + 693` crypto perps, `M=1,880`):
 *   - `U1_SUPER_X` (NEW TOP CHALLENGER · C1 48h!): C1(br>=15%, 48h) <= 20% + T1-10 <= 20% + G 50/50 ENS(+CLV15)
 *     7Y (M=1,980, 20/20 cell plateau SR 2.73-2.98!): $1.26M (+103%/yr), DD ~32%, SR 2.98 (3.15/2.76),
 *     65/82 (79.3%) green months, 23/24 positive rolling 12M windows (zero edits to frozen C1/C3!).
 *   - `U1_SUPER_D` (PRIMARY): C3 <= 20% + T1 <= 20% + 50/50 ENS(`P1_HYB_NOBH` + `P1_FAST_Q10_3T`)
 *     7Y: $867,289 (+92.3%/yr), DD 31.9%, Calm 2.89, SR 2.70, DSR 100.0%, 7/7 green (22:+1%),
 *         10k boot DD Med 22.9% [P95 34.0%], P(DD>=30%) 12.4%, P(DD>=50%) 0.1%, SR P5 2.06.
 *   - `U1_SUPER_G` (CHALLENGER +CLV15): C3 <= 20% + T1 <= 20% + 50/50 ENS(`P1_CLV_BLEND` + `P1_FAST_Q10_3T_CLV`)
 *     7Y: $944,656 (+94.7%/yr), DD 31.8%, Calm 2.98, SR 2.76, DSR 100.0%, 7/7 green (22:+2%),
 *         10k boot DD Med 23.2% [P95 34.5%], P(DD>=30%) 13.9%, P(DD>=50%) 0.1%, SR P5 2.12.
 *   - `U1_BAL_LEGACY` (BASELINE): C3 <= 30% + T1 <= 25% + single `P1_HYB_GATESPOT` (q15 7T BH)
 *     7Y: $422,237 (+73.0%/yr), DD 36.7%, SR 2.37, DSR 99.6%.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { getWalletCascadeScorecard } from './shadowWalletCascade.js';
import { getWalletTrendScorecard } from './shadowWalletTrend.js';
import { getWalletP1Scorecard } from './shadowWalletPerpCvd.js';
import { computeRollingHealth } from '../engine/executionIntelligence.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_u1.json');

export const U1_CONFIG = {
  startBalance: 10_000,
  c3ReserveMax: 0.20, // SUPER-D/G 7Y plateau optimum (20/20: SR 2.70-2.76, P(DD>=30%) 12.4-13.9%, 22 green!)
  t1CapMax: 0.20,
  switchFeeBps: 7
};

export const U1_BOOKS = ['U1_SUPER_D', 'U1_SUPER_G', 'U1_SUPER_X', 'U1_SUPER_X2', 'U1_SUPER_X2G', 'U1_BAL_LEGACY'];

export const U1_BOOK_META = {
  U1_SUPER_D: {
    label: 'SUPER-D 20/20 (C3 96h · ENS no-BH)',
    shortLabel: 'SUPER-D',
    cascadeBook: 'C3',
    c3ReserveMax: 0.20,
    t1CapMax: 0.20,
    ddBrake: null,
    p1Sleeves: ['P1_HYB_NOBH', 'P1_FAST_Q10_3T'],
    p1Label: 'P1 ENS 50/50 (7T q15 + 3T q10 no-BH)',
    expectedSr: 2.5
  },
  U1_SUPER_G: {
    label: 'SUPER-G 20/20 (C3 96h · +CLV15)',
    shortLabel: 'SUPER-G',
    cascadeBook: 'C3',
    c3ReserveMax: 0.20,
    t1CapMax: 0.20,
    ddBrake: null,
    p1Sleeves: ['P1_CLV_BLEND', 'P1_FAST_Q10_3T_CLV'],
    p1Label: 'P1 ENS CLV 85/15 (7T q15 + 3T q10)',
    expectedSr: 2.5
  },
  U1_SUPER_X: {
    label: 'SUPER-X 20/20 (C1 48h · +CLV15)',
    shortLabel: 'SUPER-X',
    cascadeBook: 'C1',
    c3ReserveMax: 0.20,
    t1CapMax: 0.20,
    ddBrake: null,
    p1Sleeves: ['P1_CLV_BLEND', 'P1_FAST_Q10_3T_CLV'],
    p1Label: 'P1 ENS CLV 85/15 (7T q15 + 3T q10)',
    expectedSr: 2.7
  },
  U1_SUPER_X2: {
    label: 'SUPER-X2 V2G (C1 48h · rv3% · SL+100w/-50c)',
    shortLabel: 'SUPER-X2',
    cascadeBook: 'C1',
    c3ReserveMax: 0.20,
    t1CapMax: 0.20,
    ddBrake: null,
    p1Sleeves: ['P1_CLV_7T_V2', 'P1_FAST_3T_V2'],
    p1Label: 'P1 V2G ENS (rv3%, SL+100w/-50c, minD 0.5%)',
    expectedSr: 2.8
  },
  U1_SUPER_X2G: {
    label: 'SUPER-X2G V2G+Brake (12%->0.6×)',
    shortLabel: 'X2-Guard',
    cascadeBook: 'C1',
    c3ReserveMax: 0.20,
    t1CapMax: 0.20,
    ddBrake: { thrPct: 12, scale: 0.6 },
    p1Sleeves: ['P1_CLV_7T_V2', 'P1_FAST_3T_V2'],
    p1Label: 'P1 V2G ENS + 12% DD-Brake (0.6×)',
    expectedSr: 2.9
  },
  U1_BAL_LEGACY: {
    label: 'U1 BAL legacy (30/25 · P1 v6 BH)',
    shortLabel: 'BAL-leg',
    cascadeBook: 'C3',
    c3ReserveMax: 0.30,
    t1CapMax: 0.25,
    ddBrake: null,
    p1Sleeves: ['P1_HYB_GATESPOT'],
    p1Label: 'P1 Hybrid (7T q15 RobZ √|z| BH)',
    expectedSr: 2.3
  }
};

function emptyBook(id) {
  return {
    id,
    startedAt: new Date().toISOString(),
    startBalance: U1_CONFIG.startBalance,
    equity: U1_CONFIG.startBalance,
    peakEquity: U1_CONFIG.startBalance,
    maxDrawdownPct: 0,
    totalSwitchFeesUsd: 0,
    lastWeights: { c3: 0, t1: 0, p1: 1, cash: 0, gross: 1 },
    lastScale: 1,
    lastSleeveEq: { c3: null, t1: null, p1: null, p1A: null, p1B: null },
    lastT1ExposureFrac: 0,
    lastUpdateAt: null,
    dailyLog: []
  };
}

function emptyStore() {
  const books = {};
  for (const id of U1_BOOKS) books[id] = emptyBook(id);
  return {
    name: 'Shadow Wallet U1 (SUPER-D / SUPER-G / BAL legacy · <=1.0x · Paper-Only)',
    primaryBook: 'U1_SUPER_X',
    startedAt: new Date().toISOString(),
    books
  };
}

export async function loadU1Store(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  const base = emptyStore();
  // Seamless migration from single-book v1 store -> preserve live history inside U1_BAL_LEGACY
  if (!parsed.books && Number.isFinite(parsed.equity)) {
    base.startedAt = parsed.startedAt || base.startedAt;
    base.books.U1_BAL_LEGACY = {
      ...emptyBook('U1_BAL_LEGACY'),
      startedAt: parsed.startedAt || base.startedAt,
      startBalance: parsed.startBalance ?? U1_CONFIG.startBalance,
      equity: parsed.equity,
      peakEquity: parsed.peakEquity ?? parsed.equity,
      maxDrawdownPct: parsed.maxDrawdownPct ?? 0,
      totalSwitchFeesUsd: parsed.totalSwitchFeesUsd ?? 0,
      lastWeights: { ...emptyBook('U1_BAL_LEGACY').lastWeights, ...(parsed.lastWeights || {}) },
      lastSleeveEq: { ...emptyBook('U1_BAL_LEGACY').lastSleeveEq, ...(parsed.lastSleeveEq || {}) },
      lastT1ExposureFrac: parsed.lastT1ExposureFrac ?? 0,
      lastUpdateAt: parsed.lastUpdateAt ?? null,
      dailyLog: Array.isArray(parsed.dailyLog) ? parsed.dailyLog : []
    };
    return base;
  }
  const books = {};
  for (const id of U1_BOOKS) {
    const eb = emptyBook(id);
    const pb = parsed.books?.[id] || {};
    books[id] = {
      ...eb,
      ...pb,
      lastWeights: { ...eb.lastWeights, ...(pb.lastWeights || {}) },
      lastSleeveEq: { ...eb.lastSleeveEq, ...(pb.lastSleeveEq || {}) },
      dailyLog: Array.isArray(pb.dailyLog) ? pb.dailyLog : []
    };
  }
  return { ...base, ...parsed, primaryBook: parsed.primaryBook && U1_BOOK_META[parsed.primaryBook] ? parsed.primaryBook : 'U1_SUPER_X', books };
}

export async function saveU1Store(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

/**
 * Pure allocator: computes strictly <= 1.0x target weights from current sleeve state.
 */
export function computeU1Weights({
  c3Active = false,
  t1ExposureFrac = 0,
  p1Ready = true,
  c3ReserveMax = U1_CONFIG.c3ReserveMax,
  t1CapMax = U1_CONFIG.t1CapMax
} = {}) {
  const c3W = c3Active ? c3ReserveMax : 0;
  const t1Target = Math.max(0, Math.min(t1CapMax, Number(t1ExposureFrac || 0)));
  const t1W = Math.min(t1Target, Math.max(0, 1 - c3W));
  const p1W = p1Ready ? Math.max(0, 1 - c3W - t1W) : 0;
  const gross = c3W + t1W + p1W;
  const cash = Math.max(0, 1 - gross);
  return {
    c3: Number(c3W.toFixed(4)),
    t1: Number(t1W.toFixed(4)),
    p1: Number(p1W.toFixed(4)),
    cash: Number(cash.toFixed(4)),
    gross: Number(gross.toFixed(4))
  };
}

/**
 * Pure incremental mark-to-market step for one U1 book (strictly causal, explicit 7bp switching fee).
 * Supports single `p1Equity` OR exact constant-mix `50/50` ensemble via `p1SubEquityA` + `p1SubEquityB`.
 */
export function stepU1State(book, {
  c3Equity,
  c3Active = false,
  t1Equity,
  t1ExposureFrac = 0,
  p1Equity,
  p1SubEquityA = null,
  p1SubEquityB = null,
  p1Ready = true,
  c3ReserveMax = U1_CONFIG.c3ReserveMax,
  t1CapMax = U1_CONFIG.t1CapMax,
  ddBrake = null,
  nowMs = Date.now()
} = {}) {
  const safeEq = (v, fb) => (Number.isFinite(v) && v > 0 ? v : fb);
  const useEns = Number.isFinite(p1SubEquityA) && p1SubEquityA > 0 && Number.isFinite(p1SubEquityB) && p1SubEquityB > 0;
  const c3Now = safeEq(c3Equity, book.lastSleeveEq.c3 ?? 10_000);
  const t1Now = safeEq(t1Equity, book.lastSleeveEq.t1 ?? 10_000);
  const p1ANow = useEns ? p1SubEquityA : null;
  const p1BNow = useEns ? p1SubEquityB : null;
  const p1Now = useEns ? (0.5 * p1ANow + 0.5 * p1BNow) : safeEq(p1Equity, book.lastSleeveEq.p1 ?? 10_000);

  const prev = book.lastSleeveEq;
  const prevScale = Number.isFinite(book.lastScale) && book.lastScale > 0 ? book.lastScale : 1;
  const initialized = prev.c3 != null && prev.t1 != null && prev.p1 != null;
  let dayDeltaPct = 0;
  let swFeeUsd = 0;
  let nextScale = prevScale;

  if (initialized) {
    const rC3 = prev.c3 > 0 ? c3Now / prev.c3 - 1 : 0;
    const rT1 = prev.t1 > 0 ? t1Now / prev.t1 - 1 : 0;
    const rP1 = (useEns && prev.p1A > 0 && prev.p1B > 0)
      ? 0.5 * (p1ANow / prev.p1A - 1) + 0.5 * (p1BNow / prev.p1B - 1)
      : (prev.p1 > 0 ? p1Now / prev.p1 - 1 : 0);

    // Apply previously held sleeve weights & DD-Brake scale to realized interval returns (strictly causal!)
    const wPrev = book.lastWeights;
    const prevT1Exp = Number(book.lastT1ExposureFrac ?? 0);
    const c3Scale = wPrev.c3 > 0 ? wPrev.c3 / 0.50 : 0; // C3/C1 book runs 0.50x internally
    const t1Scale = wPrev.t1 > 0 && prevT1Exp > 0 ? Math.min(1, wPrev.t1 / prevT1Exp) : 0;
    const portRet = prevScale * (c3Scale * rC3 + t1Scale * rT1 + wPrev.p1 * rP1);

    const eqPreFee = Math.max(0, book.equity * (1 + portRet));
    const pkNow = Math.max(book.peakEquity || book.startBalance, eqPreFee);
    const curDdPct = pkNow > 0 ? ((pkNow - eqPreFee) / pkNow) * 100 : 0;
    nextScale = ddBrake && curDdPct >= ddBrake.thrPct ? ddBrake.scale : 1;

    const wNextBase = computeU1Weights({ c3Active, t1ExposureFrac, p1Ready, c3ReserveMax, t1CapMax });
    const dP1 = Math.abs(wNextBase.p1 - wPrev.p1);
    const dScale = Math.abs(nextScale - prevScale);
    swFeeUsd = book.equity * (prevScale * dP1 + dScale) * (U1_CONFIG.switchFeeBps / 10_000);

    const nextEq = Math.max(0, eqPreFee - swFeeUsd);
    dayDeltaPct = book.equity > 0 ? ((nextEq / book.equity) - 1) * 100 : 0;
    book.equity = Number(nextEq.toFixed(2));
    book.totalSwitchFeesUsd = Number(((book.totalSwitchFeesUsd || 0) + swFeeUsd).toFixed(4));
    book.lastWeights = wNextBase;
    book.lastScale = nextScale;
  } else {
    book.lastWeights = computeU1Weights({ c3Active, t1ExposureFrac, p1Ready, c3ReserveMax, t1CapMax });
    book.lastScale = 1;
  }

  book.lastSleeveEq = { c3: c3Now, t1: t1Now, p1: Number(p1Now.toFixed(2)), p1A: p1ANow, p1B: p1BNow };
  book.lastT1ExposureFrac = Math.max(0, Number(t1ExposureFrac || 0));
  book.peakEquity = Math.max(book.peakEquity || book.startBalance, book.equity);
  const dd = book.peakEquity > 0 ? ((book.peakEquity - book.equity) / book.peakEquity) * 100 : 0;
  book.maxDrawdownPct = Number(Math.max(book.maxDrawdownPct || 0, dd).toFixed(2));
  book.lastUpdateAt = new Date(nowMs).toISOString();

  const day = book.lastUpdateAt.slice(0, 10);
  const snap = {
    day,
    equity: book.equity,
    roiPct: Number((((book.equity - book.startBalance) / book.startBalance) * 100).toFixed(2)),
    deltaPct: Number(dayDeltaPct.toFixed(3)),
    weights: { ...book.lastWeights },
    swFeeUsd: Number(swFeeUsd.toFixed(2))
  };
  if (book.dailyLog[0]?.day === day) {
    book.dailyLog[0] = {
      ...snap,
      deltaPct: Number(((book.dailyLog[0].deltaPct || 0) + dayDeltaPct).toFixed(3)),
      swFeeUsd: Number(((book.dailyLog[0].swFeeUsd || 0) + swFeeUsd).toFixed(2))
    };
  } else {
    book.dailyLog.unshift(snap);
    if (book.dailyLog.length > 365) book.dailyLog = book.dailyLog.slice(0, 365);
  }
  return snap;
}

export async function refreshShadowWalletU1({
  storePath = DEFAULT_STORE_PATH,
  nowMs = Date.now()
} = {}) {
  const [store, scC1, scT1, scP1] = await Promise.all([
    loadU1Store(storePath),
    getWalletCascadeScorecard().catch(() => null),
    getWalletTrendScorecard().catch(() => null),
    getWalletP1Scorecard().catch(() => null)
  ]);

  const t1Equity = scT1?.equity ?? 10_000;
  const t1ExposureFrac = (scT1?.exposurePct ?? 0) / 100;
  const p1Sleeves = scP1?.sleeves || {};

  for (const id of U1_BOOKS) {
    const meta = U1_BOOK_META[id];
    const book = store.books[id];
    const casBook = scC1?.books?.[meta.cascadeBook || 'C3'];
    const c3Active = Boolean(casBook?.activeEpisode);
    const c3Equity = casBook?.equity ?? 10_000;
    if (meta.p1Sleeves.length === 2) {
      const sA = p1Sleeves[meta.p1Sleeves[0]];
      const sB = p1Sleeves[meta.p1Sleeves[1]];
      const rA = Boolean((sA?.openCount || 0) > 0 || (sA?.tranchesActive || 0) > 0);
      const rB = Boolean((sB?.openCount || 0) > 0 || (sB?.tranchesActive || 0) > 0);
      if (!rA || !rB) {
        stepU1State(book, {
          c3Equity, c3Active, t1Equity, t1ExposureFrac,
          p1Equity: 10_000, p1Ready: false,
          c3ReserveMax: meta.c3ReserveMax, t1CapMax: meta.t1CapMax, ddBrake: meta.ddBrake || null, nowMs
        });
      } else {
        stepU1State(book, {
          c3Equity, c3Active, t1Equity, t1ExposureFrac,
          p1SubEquityA: sA.equity, p1SubEquityB: sB.equity, p1Ready: true,
          c3ReserveMax: meta.c3ReserveMax, t1CapMax: meta.t1CapMax, ddBrake: meta.ddBrake || null, nowMs
        });
      }
    } else {
      const s = p1Sleeves[meta.p1Sleeves[0]] || scP1;
      const p1Ready = Boolean((s?.openCount || 0) > 0 || (s?.tranchesActive || 0) > 0);
      stepU1State(book, {
        c3Equity, c3Active, t1Equity, t1ExposureFrac,
        p1Equity: s?.equity ?? 10_000, p1Ready,
        c3ReserveMax: meta.c3ReserveMax, t1CapMax: meta.t1CapMax, ddBrake: meta.ddBrake || null, nowMs
      });
    }
  }

  await saveU1Store(store, storePath);
  return store;
}

function summarizeBook(book) {
  const meta = U1_BOOK_META[book.id] || U1_BOOK_META.U1_SUPER_D;
  const roiPct = Number((((book.equity - book.startBalance) / book.startBalance) * 100).toFixed(2));
  const realizedUsd = Number((book.equity - book.startBalance).toFixed(2));
  const wins = book.dailyLog.filter((d) => (d.deltaPct || 0) > 0).length;
  const health = computeRollingHealth(book.dailyLog.slice().reverse().map((d) => d.deltaPct || 0), { expectedSr: meta.expectedSr, minDays: 14 });
  return {
    id: book.id,
    label: meta.label,
    shortLabel: meta.shortLabel,
    p1Label: meta.p1Label,
    p1Sleeves: meta.p1Sleeves,
    cascadeBook: meta.cascadeBook || 'C3',
    c3ReserveMax: meta.c3ReserveMax,
    t1CapMax: meta.t1CapMax,
    ddBrake: meta.ddBrake || null,
    lastScale: book.lastScale ?? 1,
    startedAt: book.startedAt,
    startBalance: book.startBalance,
    equity: book.equity,
    roiPct,
    realizedUsd,
    peakEquity: book.peakEquity,
    maxDrawdownPct: book.maxDrawdownPct || 0,
    totalSwitchFeesUsd: Number((book.totalSwitchFeesUsd || 0).toFixed(2)),
    weights: book.lastWeights,
    lastSleeveEq: book.lastSleeveEq,
    lastUpdateAt: book.lastUpdateAt,
    daysTracked: book.dailyLog.length,
    winRatePct: book.dailyLog.length ? Number(((wins / book.dailyLog.length) * 100).toFixed(1)) : 0,
    health,
    dailyLog: book.dailyLog.slice(0, 60)
  };
}

export async function getWalletU1Scorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadU1Store(storePath);
  const books = {};
  for (const id of U1_BOOKS) books[id] = summarizeBook(store.books[id]);
  const primary = books[store.primaryBook] || books.U1_SUPER_D;
  return {
    name: store.name,
    primaryBook: store.primaryBook,
    ...primary,
    books
  };
}
