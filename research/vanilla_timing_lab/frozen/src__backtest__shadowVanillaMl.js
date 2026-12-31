/**
 * Isolated Vanilla Wallet A + Active In-Trade Machine Shadow Suite (#35–#37 · Paper-Only)
 *
 * ZERO modifications to frozen `Wallet A` (`data/paper_trades.json`), `paperLogger.js`,
 * `stateMachine.js`, `#27–#29`, `Wallet A-Lab #1–#26`, `CORE25 #30–#34`, `P1/V5`, `U1`, or `Q-10K`.
 *
 * Reads frozen `data/paper_trades.json` strictly READ-ONLY to mirror every normal Vanilla
 * Wallet A entry (STRONG_LONG, CAPITULATION_FLIP, FLIP_SHORT, STRONG_SHORT) side-by-side:
 *   #35 VANILLA_MIRROR_BLIND — Exact Vanilla 8h + TP1->BE exits, 0 machine cuts (control)
 *   #36 VANILLA_ML_MONITOR   — Exact Vanilla 8h + TP1->BE + active MonV2 P(SL)>=0.55 + M5 flip + SL cap 15%
 *   #37 VANILLA_ML_24H_SURG  — Exact Vanilla entries + 24h NO-BE + MonV2>=0.55 + M5 flip + SL cap 15%
 *
 * Counterfactual proof: every early machine exit in #36 records its paired trade ID so when
 * #35 finishes the same Vanilla trade, we compute exact `savedPct = mlNetRetPct - blindNetRetPct`
 * (`+` = machine saved money, `-` = cut a winner early).
 *
 * Realistic accounting across all 3 books ($1,000 start, 10% equity × 1x):
 *   - 0.40% RT fee+slip (0.20% each way), 2.0% SL gap overshoot, strict post-entry funding rollover
 *   - Binance 1m intrabar wick check (SL before TP) when listed; otherwise Vanilla live lastPrice
 *   - Also records `vanillaParityPct` (0.12% RT, exact SL) for apples-to-apples comparison vs Wallet A
 *   - Causal online Ridge(100)+Logit(25) brain trains strictly on matured #35 trades (`exitMs <= curMs`)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
export const DEFAULT_VANILLA_ML_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_vanilla_ml.json');
export const DEFAULT_VANILLA_SOURCE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades.json');
export const DEFAULT_CORE25_READONLY_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_core25.json');
export const DEFAULT_MON_V2_PATH = path.join(ROOT_DIR, 'models', 'wallet_a_monitor_v2.json');

const HOUR_MS = 3_600_000;
const FAPI = 'https://fapi.binance.com';
const START_BAL = 1000;
const SLOT_FRAC = 0.10;
const MAX_TOT = 1.00;
const MAX_CONC = 10;
const LEV = 1;
const ONE_WAY_FEE_PCT = 0.20; // 0.40% RT realistic fee+slip
const VANILLA_RT_FEE_PCT = 0.12;
const SL_OVERSHOOT = 0.02;
const SL_CAP_FRAC = 0.15; // prevents uncapped MAGMAUSDT -35.3% stops in #36/#37
const TP1_SCALE = 0.5;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sigmoid = (z) => 1 / (1 + Math.exp(-clamp(z, -20, 20)));

function fitRidge(X, y, lambda = 100) {
  if (X.length < 25) return null;
  const d = X[0].length;
  const A = Array.from({ length: d }, () => new Float64Array(d));
  const b = new Float64Array(d);
  for (let i = 0; i < X.length; i++) {
    const xi = X[i], yi = y[i];
    for (let r = 0; r < d; r++) {
      b[r] += xi[r] * yi;
      for (let c = 0; c < d; c++) A[r][c] += xi[r] * xi[c];
    }
  }
  for (let r = 1; r < d; r++) A[r][r] += lambda;
  const M = A.map((row, r) => [...row, b[r]]);
  for (let col = 0; col < d; col++) {
    let piv = col;
    for (let r = col + 1; r < d; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    [M[col], M[piv]] = [M[piv], M[col]];
    const pv = M[col][col];
    if (Math.abs(pv) < 1e-10) continue;
    for (let c = col; c <= d; c++) M[col][c] /= pv;
    for (let r = 0; r < d; r++) if (r !== col) { const f = M[r][col]; for (let c = col; c <= d; c++) M[r][c] -= f * M[col][c]; }
  }
  return M.map((row) => row[d]);
}

function fitLogit(X, yBin, lambda = 25, iters = 35) {
  if (X.length < 25) return null;
  const d = X[0].length;
  const w = new Float64Array(d);
  const invN = 1 / X.length;
  for (let it = 0; it < iters; it++) {
    const g = new Float64Array(d);
    for (let i = 0; i < X.length; i++) {
      const xi = X[i];
      let z = 0;
      for (let j = 0; j < d; j++) z += w[j] * xi[j];
      const e = sigmoid(z) - yBin[i];
      for (let j = 0; j < d; j++) g[j] += e * xi[j];
    }
    for (let j = 0; j < d; j++) w[j] -= 0.08 * (g[j] * invN + (j > 0 ? lambda * invN * w[j] : 0));
  }
  return [...w];
}

const dot = (w, x) => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i] * x[i]; return s; };

export function scoreVanillaMonV2(monModel, featObj) {
  if (!monModel || !Array.isArray(monModel.features) || !Array.isArray(monModel.w) || !Array.isArray(monModel.mu) || !Array.isArray(monModel.sd)) {
    return { available: false, prob: null, threshold: 0.55, shouldExit: false };
  }
  const slDistPct = Number(featObj?.slDistPct);
  if (!(Number.isFinite(slDistPct) && slDistPct > 0)) {
    return { available: false, prob: null, threshold: Number(monModel.threshold ?? 0.55), shouldExit: false };
  }
  const rawVec = {
    fracTime: Number(featObj?.fracTime),
    slLeftFrac: clamp(Number(featObj?.slLeftPct) / slDistPct, 0, 1.5),
    curR_atr: clamp(Number(featObj?.curR) / slDistPct, -1.5, 3),
    mfe_atr: clamp(Number(featObj?.mfe) / slDistPct, 0, 4),
    flNow: Number(featObj?.flNow),
    brNow: Number(featObj?.brNow)
  };
  let z = Number(monModel.b0 || 0);
  for (let i = 0; i < monModel.features.length; i++) {
    const v = rawVec[monModel.features[i]];
    if (!Number.isFinite(v)) return { available: false, prob: null, threshold: Number(monModel.threshold ?? 0.55), shouldExit: false };
    const sd = Math.max(1e-6, Number(monModel.sd[i] || 1));
    z += clamp((v - Number(monModel.mu[i] || 0)) / sd, -4, 4) * Number(monModel.w[i] || 0);
  }
  const prob = sigmoid(z);
  const threshold = Number(monModel.threshold ?? 0.55);
  return { available: true, prob: Number(prob.toFixed(4)), threshold, shouldExit: prob >= threshold };
}

export const VANILLA_ML_BOOKS = [
  {
    id: 'VANILLA_MIRROR_BLIND',
    label: '#35 Vanilla A Mirror (Blind)',
    rules: 'Exact Wallet A entries · 8h TP1→BE · 0 machine cuts · control (1m/fund/2%SL)',
    maxHoldMs: 8 * HOUR_MS,
    useTp1Be: true,
    useMachine: false,
    capSlFrac: 0
  },
  {
    id: 'VANILLA_ML_MONITOR',
    label: '#36 Vanilla A + Machine (8h)',
    rules: 'Exact Wallet A entries · 8h TP1→BE · MonV2>=0.55 + M5 flip + SLcap 15%',
    maxHoldMs: 8 * HOUR_MS,
    useTp1Be: true,
    useMachine: true,
    capSlFrac: SL_CAP_FRAC
  },
  {
    id: 'VANILLA_ML_24H_SURG',
    label: '#37 Vanilla A + Machine (24h)',
    rules: 'Exact Wallet A entries · 24h NO-BE · MonV2>=0.55 + M5 flip + SLcap 15%',
    maxHoldMs: 24 * HOUR_MS,
    useTp1Be: false,
    useMachine: true,
    capSlFrac: SL_CAP_FRAC
  }
];

function emptyBook(def) {
  return {
    id: def.id,
    label: def.label,
    rules: def.rules,
    startBalance: START_BAL,
    equity: START_BAL,
    realizedPriceUsd: 0,
    realizedFundingUsd: 0,
    realizedFeesUsd: 0,
    peakMtmEquity: START_BAL,
    maxDrawdownPct: 0,
    openTrades: [],
    closedTrades: [],
    machineExits: 0,
    monV2Exits: 0,
    m5Exits: 0,
    slCapExits: 0,
    savedCount: 0,
    cutWinnerCount: 0,
    netSavedPct: 0
  };
}

export function createEmptyVanillaMlStore() {
  const books = {};
  for (const def of VANILLA_ML_BOOKS) books[def.id] = emptyBook(def);
  return {
    name: 'Vanilla Wallet A + Active In-Trade Machine (#35–#37 · Read-Only Mirror)',
    startedAt: new Date().toISOString(),
    isolatedFrom: ['Wallet A', 'paperLogger.js', 'stateMachine.js', '#27–#29', 'Wallet A-Lab #1–#26', 'CORE25 #30–#34', 'P1/V5', 'U1', 'Q-10K'],
    seenVanillaIds: [],
    books,
    mlBrain: {
      model: 'Ridge(100)+Logit(25)',
      trainedOn: 0,
      lastFitAt: null,
      ridgeWeights: null,
      logitWeights: null,
      readySamples: []
    },
    lastRefreshAt: null,
    lastFlushPct: null,
    lastBreadthPct: null,
    lastErrors: []
  };
}

function buildEntryVec(vt, flPct) {
  const sm = vt.snapshotMetrics || {};
  const isL = vt.direction === 'LONG' ? 1 : 0;
  const initSl = Number(vt.initialStopLoss || vt.stopLoss || 0);
  const slDistPct = vt.entryPrice > 0 && initSl > 0 ? Math.abs((vt.entryPrice - initSl) / vt.entryPrice) * 100 : 10;
  return [
    1,
    isL,
    vt.state === 'STRONG_LONG' ? 1 : 0,
    vt.state === 'CAPITULATION_FLIP' ? 1 : 0,
    vt.state === 'FLIP_SHORT' ? 1 : 0,
    vt.state === 'STRONG_SHORT' ? 1 : 0,
    String(vt.exchange || '').toUpperCase() === 'MEXC' ? 1 : 0,
    clamp((Number(vt.convictionScore) || 70) / 100, 0, 1.2),
    clamp(((Number(sm.fundingRatePct) || 0) * 100) / 10, -4, 4), // bps / 10
    clamp((Number(sm.oiChangePct) || 0) / 20, -3, 3),
    clamp((Number(sm.zScore) || 0) / 3, -3, 3),
    clamp((Number(sm.obiPct) || 0) / 50, -2, 2),
    clamp(slDistPct / 15, 0, 3),
    clamp((Number.isFinite(flPct) ? flPct : 20) / 50, 0, 2)
  ];
}

function computeBookMtmEquity(book, priceBySym) {
  let unrl = 0;
  for (const t of book.openTrades || []) {
    const px = priceBySym.get(t.symbol) || t.lastPrice || t.entryPrice;
    const isL = t.direction === 'LONG';
    const remFrac = t.tp1Filled && t.useTp1Be ? (1 - TP1_SCALE) : 1;
    const realizedTp1 = t.tp1Filled && t.useTp1Be ? t.notionalUsd * TP1_SCALE * (((isL ? (t.tp1 - t.entryPrice) : (t.entryPrice - t.tp1)) / t.entryPrice)) : 0;
    const openLeg = t.notionalUsd * remFrac * (((isL ? (px - t.entryPrice) : (t.entryPrice - px)) / t.entryPrice));
    unrl += realizedTp1 + openLeg + (t.fundingPnlUsd || 0);
  }
  return Math.max(0, book.equity + unrl);
}

/**
 * Pure transition step (100% unit-testable, zero network).
 * - Mirrors any newly opened Vanilla trade (`vanillaOpenTrades`) into #35, #36, #37.
 * - Grades open positions with live price, optional 1m wicks (SL before TP!), funding rollover,
 *   MonV2 P(SL), M5 flow-flip, and SL cap 15%.
 * - Updates counterfactual `savedPct` whenever #35 finishes a trade that #36 exited early!
 */
export function processVanillaMlTick(store, vanillaOpenTrades = [], {
  nowMs = Date.now(),
  priceBySym = new Map(),
  bars1mBySym = new Map(),
  fundingBySym = new Map(),
  dOi4BySym = new Map(),
  monModel = null,
  flPct = NaN,
  brPct = NaN
} = {}) {
  const counts = { mirrored: 0, closed: 0, machineCuts: 0 };
  const seenSet = new Set(store.seenVanillaIds || []);
  const brain = store.mlBrain;

  // 1) Mirror newly seen Vanilla Wallet A open trades into ALL 3 books simultaneously
  for (const vt of vanillaOpenTrades) {
    if (!vt?.id || seenSet.has(vt.id)) continue;
    const entryPx = Number(vt.entryPrice || 0);
    const rawSl = Number(vt.initialStopLoss || vt.stopLoss || 0);
    if (!(entryPx > 0 && rawSl > 0)) continue;
    const isL = vt.direction === 'LONG';
    const rawSlDistFrac = Math.abs((entryPx - rawSl) / entryPx);
    const entryMs = Date.parse(vt.entryTime) || nowMs;
    const xVec = buildEntryVec(vt, flPct);
    let predR = null, predP = null;
    if (brain?.ridgeWeights && brain?.logitWeights) {
      predR = Number(dot(brain.ridgeWeights, xVec).toFixed(2));
      predP = Number(sigmoid(dot(brain.logitWeights, xVec)).toFixed(3));
    }

    for (const def of VANILLA_ML_BOOKS) {
      const book = store.books[def.id] ||= emptyBook(def);
      if (book.openTrades.some((o) => o.symbol === vt.symbol) || book.openTrades.length >= MAX_CONC) continue;
      const curEq = computeBookMtmEquity(book, priceBySym);
      const usedM = book.openTrades.reduce((s, o) => s + o.marginUsd, 0);
      const m = Math.min(curEq * SLOT_FRAC, Math.max(0, curEq * MAX_TOT - usedM));
      if (m < 10) continue;

      const slCapped = def.capSlFrac > 0 && rawSlDistFrac > def.capSlFrac;
      const effSlDistFrac = slCapped ? def.capSlFrac : rawSlDistFrac;
      const initTp1Filled = Boolean(def.useTp1Be && vt.tp1Filled);
      const effSl = initTp1Filled ? entryPx : (isL ? entryPx * (1 - effSlDistFrac) : entryPx * (1 + effSlDistFrac));
      const initPx = Number(priceBySym.get(vt.symbol) || vt.lastPrice || entryPx);
      const initR = initPx > 0 ? ((isL ? (initPx - entryPx) : (entryPx - initPx)) / entryPx) * 100 : 0;
      const fMeta = fundingBySym.get(vt.symbol);

      book.openTrades.push({
        id: `${def.id}-${vt.id}`,
        vanillaId: vt.id,
        symbol: vt.symbol,
        exchange: vt.exchange || 'UNKNOWN',
        state: vt.state,
        direction: vt.direction,
        convictionScore: vt.convictionScore ?? null,
        entryTime: vt.entryTime || new Date(entryMs).toISOString(),
        entryMs,
        entryPrice: entryPx,
        lastPrice: initPx,
        initialStopLoss: isL ? entryPx * (1 - effSlDistFrac) : entryPx * (1 + effSlDistFrac),
        stopLoss: effSl,
        rawStopLoss: rawSl,
        slCapped,
        slDistPct: Number((effSlDistFrac * 100).toFixed(3)),
        tp1: Number(vt.tp1 || 0),
        tp2: Number(vt.tp2 || 0),
        tp1Filled: initTp1Filled,
        tp1FilledAt: initTp1Filled ? (vt.tp1FilledAt || new Date(nowMs).toISOString()) : null,
        useTp1Be: def.useTp1Be,
        maxHoldMs: def.maxHoldMs,
        marginUsd: m,
        notionalUsd: m * LEV,
        fundingPnlUsd: 0,
        fundingEvents: 0,
        lastNextFundingTimeMs: fMeta?.nextFundingTimeMs || 0,
        mfePct: Number(Math.max(0, initR).toFixed(3)),
        maePct: Number(Math.min(0, initR).toFixed(3)),
        lastMonProb: null,
        peakMonProb: 0,
        lastFrBps: fMeta ? Number((fMeta.rate * 10000).toFixed(2)) : null,
        lastDOi4Pct: Number.isFinite(dOi4BySym.get(vt.symbol)) ? Number(dOi4BySym.get(vt.symbol).toFixed(2)) : null,
        priceSource: bars1mBySym.has(vt.symbol) ? 'binance_1m' : 'vanilla_lastPrice',
        predR,
        predP,
        healthStatus: predP !== null && predP < 0.40 ? 'RISK_HIGH' : 'HOLD',
        xVec,
        snapshotMetrics: vt.snapshotMetrics || null
      });
    }
    seenSet.add(vt.id);
    counts.mirrored++;
  }
  store.seenVanillaIds = [...seenSet].slice(-1000);

  // Build quick lookup of Vanilla live lastPrice for non-Binance (e.g. MEXC-only) tickers
  const vanillaPxBySym = new Map();
  for (const vt of vanillaOpenTrades) if (vt?.symbol && Number(vt.lastPrice) > 0) vanillaPxBySym.set(vt.symbol, Number(vt.lastPrice));

  // 2) Grade all 3 books
  for (const def of VANILLA_ML_BOOKS) {
    const book = store.books[def.id] ||= emptyBook(def);
    const stillOpen = [];
    for (const t of book.openTrades) {
      const isL = t.direction === 'LONG';
      const bars = (bars1mBySym.get(t.symbol) || []).filter((b) => Number(b[0]) + 60_000 > t.entryMs);
      const fallbackPx = priceBySym.get(t.symbol) || vanillaPxBySym.get(t.symbol) || t.lastPrice || t.entryPrice;

      // Exact post-entry funding rollover
      const fMeta = fundingBySym.get(t.symbol);
      if (fMeta && fMeta.nextFundingTimeMs > 0 && t.lastNextFundingTimeMs > 0 && fMeta.nextFundingTimeMs > t.lastNextFundingTimeMs) {
        const rate = Number.isFinite(fMeta.rate) ? fMeta.rate : 0;
        const remFrac = t.tp1Filled && t.useTp1Be ? (1 - TP1_SCALE) : 1;
        t.fundingPnlUsd += (isL ? -1 : 1) * t.notionalUsd * remFrac * rate;
        t.fundingEvents++;
        t.lastNextFundingTimeMs = fMeta.nextFundingTimeMs;
      } else if (fMeta && fMeta.nextFundingTimeMs > 0 && !t.lastNextFundingTimeMs) {
        t.lastNextFundingTimeMs = fMeta.nextFundingTimeMs;
      }
      if (fMeta) t.lastFrBps = Number((fMeta.rate * 10000).toFixed(2));
      const dOi4 = dOi4BySym.get(t.symbol);
      if (Number.isFinite(dOi4)) t.lastDOi4Pct = Number(dOi4.toFixed(2));

      let exitPx = null, exitReason = null, exitMs = nowMs, rawStopPx = null;
      const checkBar = (o, h, l, c, bts) => {
        t.lastPrice = c;
        const hiR = ((isL ? (h - t.entryPrice) : (t.entryPrice - l)) / t.entryPrice) * 100;
        const loR = ((isL ? (l - t.entryPrice) : (t.entryPrice - h)) / t.entryPrice) * 100;
        if (hiR > t.mfePct) t.mfePct = Number(hiR.toFixed(3));
        if (loR < t.maePct) t.maePct = Number(loR.toFixed(3));
        // SL checked BEFORE TP!
        if (isL ? l <= t.stopLoss : h >= t.stopLoss) {
          rawStopPx = t.stopLoss;
          exitPx = (isL ? Math.min(t.stopLoss, o) : Math.max(t.stopLoss, o)) * (isL ? (1 - SL_OVERSHOOT) : (1 + SL_OVERSHOOT));
          exitReason = t.tp1Filled && t.useTp1Be ? 'BE_STOP' : (t.slCapped ? 'SL_CAP_15' : 'HARD_SL');
          exitMs = bts;
          return true;
        }
        if (t.tp2 > 0 && (isL ? h >= t.tp2 : l <= t.tp2)) {
          exitPx = t.tp2; exitReason = 'TP2_HIT'; exitMs = bts; return true;
        }
        if (t.useTp1Be && !t.tp1Filled && t.tp1 > 0 && (isL ? h >= t.tp1 : l <= t.tp1)) {
          t.tp1Filled = true;
          t.tp1FilledAt = new Date(bts).toISOString();
          t.stopLoss = t.entryPrice;
        }
        return false;
      };

      if (bars.length) {
        t.priceSource = 'binance_1m';
        for (const b of bars) {
          if (checkBar(Number(b[1]), Number(b[2]), Number(b[3]), Number(b[4]), Number(b[0]) + 60_000)) break;
        }
      } else if (fallbackPx > 0) {
        checkBar(fallbackPx, fallbackPx, fallbackPx, fallbackPx, nowMs);
      }

      const ageH = Math.max(0, (nowMs - t.entryMs) / HOUR_MS);
      const curPx = t.lastPrice;
      const curR = ((isL ? (curPx - t.entryPrice) : (t.entryPrice - curPx)) / t.entryPrice) * 100;
      const slLeftPct = isL ? ((curPx - t.stopLoss) / t.entryPrice) * 100 : ((t.stopLoss - curPx) / t.entryPrice) * 100;
      const monRes = scoreVanillaMonV2(monModel, {
        slDistPct: t.slDistPct,
        fracTime: clamp(ageH / (t.maxHoldMs / HOUR_MS), 0, 1.5),
        slLeftPct,
        curR,
        mfe: t.mfePct,
        flNow: Number.isFinite(flPct) ? flPct : 33.3,
        brNow: Number.isFinite(brPct) ? brPct : 36.5
      });
      if (monRes.available) {
        t.lastMonProb = monRes.prob;
        if (monRes.prob > (t.peakMonProb || 0)) t.peakMonProb = monRes.prob;
        t.healthStatus = monRes.prob >= 0.55 ? 'EXIT_ALERT' : (monRes.prob >= 0.35 ? 'WARN' : 'HOLD');
      }

      // Active in-trade machine exits (#36 and #37 only; never #35 control!)
      if (exitPx === null && def.useMachine) {
        const frBps = t.lastFrBps ?? 0;
        const m5Flip = ageH >= 4 && curR < -5 && ((isL ? frBps >= 2 : frBps <= -2) || (Number.isFinite(dOi4) && dOi4 <= -10));
        if (ageH >= 1 && monRes.available && monRes.shouldExit && !t.tp1Filled) {
          exitPx = curPx; exitReason = 'MON_V2_CUT';
          book.monV2Exits++; book.machineExits++; counts.machineCuts++;
        } else if (m5Flip && !t.tp1Filled) {
          exitPx = curPx; exitReason = 'M5_FLIP_CUT';
          book.m5Exits++; book.machineExits++; counts.machineCuts++;
        }
      }
      if (exitPx === null && (nowMs - t.entryMs) >= t.maxHoldMs) {
        exitPx = curPx; exitReason = 'TIME_EXIT';
      }

      if (exitPx !== null) {
        if (exitReason === 'SL_CAP_15') { book.slCapExits++; book.machineExits++; }
        const legPct = (xp) => ((isL ? (xp - t.entryPrice) : (t.entryPrice - xp)) / t.entryPrice) * 100;
        const grossPct = t.tp1Filled && t.useTp1Be
          ? legPct(t.tp1) * TP1_SCALE + legPct(exitPx) * (1 - TP1_SCALE)
          : legPct(exitPx);
        const parityGross = t.tp1Filled && t.useTp1Be
          ? legPct(t.tp1) * TP1_SCALE + legPct(rawStopPx ?? exitPx) * (1 - TP1_SCALE)
          : legPct(rawStopPx ?? exitPx);
        const feePct = ONE_WAY_FEE_PCT * 2;
        const feeUsd = t.notionalUsd * (feePct / 100);
        const pricePnlUsd = t.notionalUsd * (grossPct / 100) - feeUsd;
        const netPnlUsd = pricePnlUsd + (t.fundingPnlUsd || 0);
        const netRetPct = (netPnlUsd / t.notionalUsd) * 100;
        const vanillaParityPct = Number((parityGross - VANILLA_RT_FEE_PCT).toFixed(3));

        book.equity = Math.max(0, book.equity + netPnlUsd);
        book.realizedPriceUsd += pricePnlUsd;
        book.realizedFundingUsd += (t.fundingPnlUsd || 0);
        book.realizedFeesUsd += feeUsd;

        const closedRow = {
          ...t,
          exitTime: new Date(exitMs).toISOString(),
          exitMs,
          exitPrice: exitPx,
          exitReason,
          holdH: Number(((exitMs - t.entryMs) / HOUR_MS).toFixed(2)),
          feeUsd: Number(feeUsd.toFixed(4)),
          pricePnlUsd: Number(pricePnlUsd.toFixed(4)),
          fundingPnlUsd: Number((t.fundingPnlUsd || 0).toFixed(4)),
          netPnlUsd: Number(netPnlUsd.toFixed(4)),
          netRetPct: Number(netRetPct.toFixed(3)),
          vanillaParityPct,
          savedVsBlindPct: null
        };
        book.closedTrades.push(closedRow);
        counts.closed++;

        // Feed matured #35 Vanilla outcomes into causal online mlBrain (`exitMs <= curMs`)
        if (def.id === 'VANILLA_MIRROR_BLIND' && Array.isArray(t.xVec)) {
          brain.readySamples.push({ x: t.xVec, y: clamp(netRetPct, -25, 45), bin: netRetPct > 0 ? 1 : 0, exitMs });
          if (brain.readySamples.length > 2500) brain.readySamples.shift();
          if (brain.readySamples.length >= 25 && brain.readySamples.length - brain.trainedOn >= 5) {
            const X = brain.readySamples.map((s) => s.x);
            brain.ridgeWeights = fitRidge(X, brain.readySamples.map((s) => s.y), 100);
            brain.logitWeights = fitLogit(X, brain.readySamples.map((s) => s.bin), 25, 35);
            brain.trainedOn = brain.readySamples.length;
            brain.lastFitAt = new Date(exitMs).toISOString();
          }
        }
      } else {
        stillOpen.push(t);
      }
    }
    book.openTrades = stillOpen;
    const mtmEq = computeBookMtmEquity(book, priceBySym);
    if (mtmEq > book.peakMtmEquity) book.peakMtmEquity = mtmEq;
    const ddPct = book.peakMtmEquity > 0 ? ((book.peakMtmEquity - mtmEq) / book.peakMtmEquity) * 100 : 0;
    if (ddPct > book.maxDrawdownPct) book.maxDrawdownPct = Number(ddPct.toFixed(2));
  }

  // 3) Reconcile exact counterfactual `savedVsBlindPct` on #36 & #37 once paired #35 trade closes
  const blindClosedByVid = new Map();
  for (const c of store.books.VANILLA_MIRROR_BLIND.closedTrades || []) blindClosedByVid.set(c.vanillaId, c);
  for (const id of ['VANILLA_ML_MONITOR', 'VANILLA_ML_24H_SURG']) {
    const book = store.books[id];
    let saved = 0, cutW = 0, netS = 0;
    for (const c of book.closedTrades || []) {
      const bc = blindClosedByVid.get(c.vanillaId);
      if (!bc) continue;
      const diff = Number((c.netRetPct - bc.netRetPct).toFixed(3));
      c.savedVsBlindPct = diff;
      if (['MON_V2_CUT', 'M5_FLIP_CUT', 'SL_CAP_15'].includes(c.exitReason)) {
        if (diff > 0) saved++;
        else if (diff < 0) cutW++;
        netS += diff;
      }
    }
    book.savedCount = saved;
    book.cutWinnerCount = cutW;
    book.netSavedPct = Number(netS.toFixed(2));
  }

  return counts;
}

async function fetchJsonSafe(url, timeoutMs = 4500) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function refreshShadowVanillaMl({
  storePath = DEFAULT_VANILLA_ML_STORE_PATH,
  vanillaPath = DEFAULT_VANILLA_SOURCE_PATH,
  core25Path = DEFAULT_CORE25_READONLY_PATH,
  monV2Path = DEFAULT_MON_V2_PATH
} = {}) {
  const store = (await readJsonStoreSafe(storePath)) || createEmptyVanillaMlStore();
  for (const def of VANILLA_ML_BOOKS) {
    if (!store.books[def.id]) store.books[def.id] = emptyBook(def);
    else { store.books[def.id].label = def.label; store.books[def.id].rules = def.rules; }
  }
  const errors = [];
  const nowMs = Date.now();
  try {
    const [vanilla, c25, monModel] = await Promise.all([
      readJsonStoreSafe(vanillaPath).catch(() => null),
      readJsonStoreSafe(core25Path).catch(() => null),
      readJsonStoreSafe(monV2Path).catch(() => null)
    ]);
    const vanillaOpen = Array.isArray(vanilla?.openTrades) ? vanilla.openTrades : [];
    const flPct = Number.isFinite(Number(c25?.lastFlushRatePct)) ? Number(c25.lastFlushRatePct) : NaN;
    const brPct = 100 - (Number.isFinite(flPct) ? flPct : 50);

    const activeSyms = new Set();
    for (const vt of vanillaOpen) if (vt?.symbol) activeSyms.add(vt.symbol);
    for (const def of VANILLA_ML_BOOKS) for (const o of store.books[def.id].openTrades) activeSyms.add(o.symbol);

    const priceBySym = new Map();
    const bars1mBySym = new Map();
    const fundingBySym = new Map();
    const dOi4BySym = new Map();
    for (const vt of vanillaOpen) if (vt?.symbol && Number(vt.lastPrice) > 0) priceBySym.set(vt.symbol, Number(vt.lastPrice));

    await Promise.all([...activeSyms].slice(0, 25).map(async (sym) => {
      try {
        const [k1m, pm, oiArr] = await Promise.all([
          fetchJsonSafe(`${FAPI}/fapi/v1/klines?symbol=${sym}&interval=1m&limit=3`).catch(() => null),
          fetchJsonSafe(`${FAPI}/fapi/v1/premiumIndex?symbol=${sym}`).catch(() => null),
          fetchJsonSafe(`${FAPI}/futures/data/openInterestHist?symbol=${sym}&period=1h&limit=8`).catch(() => null)
        ]);
        if (Array.isArray(k1m) && k1m.length) {
          bars1mBySym.set(sym, k1m);
          const lastC = Number(k1m.at(-1)?.[4] || 0);
          if (lastC > 0) priceBySym.set(sym, lastC);
        }
        if (pm && pm.lastFundingRate !== undefined) {
          fundingBySym.set(sym, { rate: Number(pm.lastFundingRate || 0), nextFundingTimeMs: Number(pm.nextFundingTime || 0) });
        }
        if (Array.isArray(oiArr) && oiArr.length >= 6) {
          const oi0 = Number(oiArr.at(-2)?.sumOpenInterest || 0);
          const oi4 = Number(oiArr.at(-6)?.sumOpenInterest || 0);
          if (oi0 > 0 && oi4 > 0) dOi4BySym.set(sym, ((oi0 - oi4) / oi4) * 100);
        }
      } catch (err) {
        errors.push(`${sym}: ${err.message}`);
      }
    }));

    processVanillaMlTick(store, vanillaOpen, { nowMs, priceBySym, bars1mBySym, fundingBySym, dOi4BySym, monModel, flPct, brPct });
    store.lastRefreshAt = new Date(nowMs).toISOString();
    store.lastFlushPct = Number.isFinite(flPct) ? Number(flPct.toFixed(1)) : null;
    store.lastBreadthPct = Number.isFinite(brPct) ? Number(brPct.toFixed(1)) : null;
    store.lastErrors = errors.slice(0, 10);
    await writeJsonStoreAtomic(storePath, store);
  } catch (err) {
    store.lastErrors = [err.message];
  }
  return getVanillaMlScorecard(storePath, store);
}

export async function getVanillaMlScorecard(storePath = DEFAULT_VANILLA_ML_STORE_PATH, preloaded = null) {
  const store = preloaded || (await readJsonStoreSafe(storePath)) || createEmptyVanillaMlStore();
  const books = {};
  for (const def of VANILLA_ML_BOOKS) {
    const b = store.books[def.id] || emptyBook(def);
    const cl = b.closedTrades || [];
    const wins = cl.filter((t) => t.netPnlUsd > 0).length;
    const gw = cl.filter((t) => t.netPnlUsd > 0).reduce((s, t) => s + t.netPnlUsd, 0);
    const gl = Math.abs(cl.filter((t) => t.netPnlUsd <= 0).reduce((s, t) => s + t.netPnlUsd, 0));
    books[def.id] = {
      id: b.id, label: b.label, rules: b.rules,
      equity: Number(b.equity.toFixed(2)),
      roiPct: Number((((b.equity - b.startBalance) / b.startBalance) * 100).toFixed(2)),
      realizedPriceUsd: Number((b.realizedPriceUsd || 0).toFixed(2)),
      realizedFundingUsd: Number((b.realizedFundingUsd || 0).toFixed(2)),
      realizedFeesUsd: Number((b.realizedFeesUsd || 0).toFixed(2)),
      maxDrawdownPct: Number((b.maxDrawdownPct || 0).toFixed(2)),
      openCount: (b.openTrades || []).length,
      closedCount: cl.length,
      winRatePct: cl.length ? Number(((wins / cl.length) * 100).toFixed(1)) : null,
      profitFactor: gl > 0 ? Number((gw / gl).toFixed(2)) : null,
      machineExits: b.machineExits || 0,
      monV2Exits: b.monV2Exits || 0,
      m5Exits: b.m5Exits || 0,
      slCapExits: b.slCapExits || 0,
      savedCount: b.savedCount || 0,
      cutWinnerCount: b.cutWinnerCount || 0,
      netSavedPct: b.netSavedPct || 0,
      openTrades: b.openTrades || [],
      recentClosed: cl.slice(-15)
    };
  }
  return {
    name: store.name,
    startedAt: store.startedAt,
    isolatedFrom: store.isolatedFrom,
    lastRefreshAt: store.lastRefreshAt,
    lastFlushPct: store.lastFlushPct,
    lastBreadthPct: store.lastBreadthPct,
    lastErrors: store.lastErrors || [],
    mlBrain: {
      model: store.mlBrain?.model || 'Ridge(100)+Logit(25)',
      trainedOn: store.mlBrain?.trainedOn || 0,
      lastFitAt: store.mlBrain?.lastFitAt || null,
      readyCount: store.mlBrain?.readySamples?.length || 0
    },
    books
  };
}
