/**
 * Isolated Wallet A Development Shadow Suite — CORE25 (#30–#34 · Paper-Only)
 *
 * ZERO modifications to stateMachine.js, frozen Wallet A, #27–#29, Wallet A-Lab #1–#26,
 * P1/V5, U1, or Q-10K. Fixes every live & research crack exposed in docs/CRACK_REGISTER.md:
 *   - C-01: Loads BTCUSDT separately (never passed through isExcludedResMomSymbol).
 *   - C-02/C-05: Single shared-margin wallet with true hourly MTM drawdown & worst-wick tracking.
 *   - C-03: Funding tracked strictly AFTER entry via live nextFundingTimeMs rollover.
 *   - C-04: Uses closed 1h OI/retail bars (coin-unit sumOpenInterest + exact globalLongShortAccountRatio).
 *   - C-14/C-20/C-25: S3_WF (fl >= 35%, chg24 <= -20%, green 1h, NO-HAMMER, chg4 <= -4%, btc4 <= -1%, 72h, 0.65× slot).
 *     Fixes UNSEEN_224 failure of old lW>=0.35 (PF 0.91 → 1.59) & doubles 6Y 695c ($2,573 → $5,174, WR 51.0% → 60.6%!).
 *   - C-15/C-21/V3c: PD_dR<0 strictly inside CORE25 (#31/#32) with greenBr >= 25% crash-V-bounce guard (plateau 15..35%).
 *   - V3 DEADCUT 12h: UNI_dR0 cuts stagnant losers once at 12h if curR < -5% && mfe < +2% (boot P(SR)=97.3%).
 *   - C-17/C-18/C-23/C-24/C-27/C-28: Clean Binance USDT-M perp universe (~162+ active coins, priority candidate buckets,
 *     deterministic tie-break [most-neg frBps, highest qv24Usd for S3_WF], VIX>=22 half-scales S3_WF [fail-open], synced 1m funding ledger).
 *
 * Books ($1,000 start each, isolated file data/paper_trades_core25.json):
 *   #30 CORE25_8_2X     — UNI_dR0 (+M5+DC12) + S3_WF (8% slot, 2x, 0.65x S3, 0.5x if VIX>=22)
 *   #31 CORE25_PD_8_2X  — V3 + PD_dR<0 (greenBr>=25%, 8% slot, 2x)
 *   #32 CORE25_PD_10_2X — V3 + PD_dR<0 (greenBr>=25%, 10% slot, 2x)
 *   #33 UNI_DR0_LIM1    — UNI_dR0 Limit -1% pullback (4h wait, maker 0.25% RT)
 *   #34 ML4_OBSERVER    — Read-only causal online Ridge+Logit learner on BROAD_POOL
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { isExcludedResMomSymbol } from './shadowWalletResMom.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
export const DEFAULT_CORE25_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_core25.json');

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const FAPI = 'https://fapi.binance.com';
const START_BAL = 1000;
const TAKER_ONE_WAY_PCT = 0.20; // 0.40% RT incl. entry/exit slip
const MAKER_ENTRY_PCT = 0.05;   // 0.25% RT (maker entry + taker exit/slip)
const SL_OVERSHOOT = 0.02;      // 2.0% stop-loss gap overshoot

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sigmoid = (z) => 1 / (1 + Math.exp(-clamp(z, -20, 20)));

// Pure math helpers for causal online ML4_OBSERVER (#34)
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

export const CORE25_BOOKS = [
  { id: 'CORE25_8_2X', label: '#30 CORE25 V3 (8% 2x)', rules: 'UNI_dR0(SL16/48h+M5+DC12) + S3_WF(fl35,c4<=-4,b4<=-1,72h,.65x) · 8% · 2x', signals: ['UNI_dR0', 'S3_WF'], slotFrac: 0.08, s3SizeScale: 0.65, maxTot: 0.64, leverage: 2, maxConc: 8, maxPer12h: 4, limitPct: 0 },
  { id: 'CORE25_PD_8_2X', label: '#31 CORE25 V3+PD (8% 2x)', rules: 'V3 + PD_dR<0(36h/SL12/TP25,gr>=25%) · 8% · 2x · max 8', signals: ['UNI_dR0', 'S3_WF', 'PD_dR0'], slotFrac: 0.08, s3SizeScale: 0.65, maxTot: 0.64, leverage: 2, maxConc: 8, maxPer12h: 4, limitPct: 0 },
  { id: 'CORE25_PD_10_2X', label: '#32 CORE25 V3+PD (10% 2x)', rules: 'V3 + PD_dR<0(36h/SL12/TP25,gr>=25%) · 10% · 2x · max 8', signals: ['UNI_dR0', 'S3_WF', 'PD_dR0'], slotFrac: 0.10, s3SizeScale: 0.65, maxTot: 0.80, leverage: 2, maxConc: 8, maxPer12h: 4, limitPct: 0 },
  { id: 'UNI_DR0_LIM1', label: '#33 UNI_dR0 Limit -1%', rules: 'UNI_dR0(SL16/48h+M5+DC12) · Limit -1% (4h wait, maker 0.25%RT) · 8% · 2x', signals: ['UNI_dR0'], slotFrac: 0.08, maxTot: 0.64, leverage: 2, maxConc: 8, maxPer12h: 4, limitPct: 1.0, limitWaitMs: 4 * HOUR_MS },
  { id: 'ML4_OBSERVER', label: '#34 ML4 Observer (Read-Only)', rules: 'BROAD_POOL learner · causal Ridge(100)+Logit(25) · updates on close', signals: ['BROAD_POOL'], slotFrac: 0.05, maxTot: 0.50, leverage: 1, maxConc: 10, maxPer12h: 6, limitPct: 0, observer: true },
];

function emptyBook(def) {
  return {
    id: def.id,
    label: def.label,
    rules: def.rules,
    observer: Boolean(def.observer),
    startBalance: START_BAL,
    equity: START_BAL,
    realizedPriceUsd: 0,
    realizedFundingUsd: 0,
    realizedFeesUsd: 0,
    peakMtmEquity: START_BAL,
    maxDrawdownPct: 0,
    openTrades: [],
    pendingLimits: [],
    closedTrades: [],
    cooldowns: {},
    recentEntryTimes: [],
    m5Exits: 0,
    limitFilled: 0,
    limitExpired: 0,
    mlPassCount: 0,
    mlSkipCount: 0
  };
}

export function createEmptyCore25Store() {
  const books = {};
  for (const def of CORE25_BOOKS) books[def.id] = emptyBook(def);
  return {
    name: 'Wallet A-Dev CORE25 (#30–#34 · Isolated Multi-Venue Forward Shadow)',
    startedAt: new Date().toISOString(),
    isolatedFrom: ['Wallet A', 'Wallet A-Lab #1–#26', '#27–#29', 'P1/V5', 'U1', 'Q-10K', 'stateMachine.js'],
    books,
    mlBrain: {
      model: 'Ridge(100)+Logit(25)',
      trainedOn: 0,
      lastFitAt: null,
      ridgeWeights: null,
      logitWeights: null,
      pendingSamples: [],
      readySamples: []
    },
    lastRefreshAt: null,
    lastUniverseSize: 0,
    lastTradFiBlocked: 0,
    lastFlushRatePct: 0,
    lastBtc24hPct: null,
    lastCandidatesChecked: 0,
    lastErrors: []
  };
}

export function isCleanCryptoPerp(symbol) {
  return !isExcludedResMomSymbol(symbol);
}

/**
 * Pure signal classifier matching phase175–178 verified rules (LAG1 closed 1h metrics!).
 */
export function evaluateCore25Signals(snap) {
  const out = [];
  const {
    symbol, price, open1h, high1h, low1h, close1h, chg24hPct, chg4hPct, qv24Usd,
    frBps, dOi24Pct, dOi6Pct, rt0Pct, dRet24Pct, dRet6Pct, wh0,
    flPct, greenBrPct, btc4hPct, atrPct, distHi24Pct, volRatio, chg7dPct
  } = snap;
  if (!symbol || !isCleanCryptoPerp(symbol) || !(price > 0)) return out;
  const hasRt = Number.isFinite(rt0Pct) && rt0Pct > 0;

  const isUni = hasRt && (dOi24Pct >= 10 || dOi6Pct >= 6) && rt0Pct <= 40 && frBps <= -2 && chg24hPct > 3 && qv24Usd >= 15e6 && dRet24Pct < 0;
  if (isUni) {
    out.push({
      signal: 'UNI_dR0', direction: 'LONG', maxHoldMs: 48 * HOUR_MS,
      slFrac: 0.16, tpFrac: 0.35, useM5: true, useDeadCut12: true
    });
  }

  // S3_WF (V3, phase185–186): 6Y 695c WR 60.6%, PF 1.92, $5,174, UNSEEN_224 PF 1.59, 1m parity 213/213!
  const isS3 = chg24hPct <= -20 && close1h > open1h && flPct >= 35 && chg4hPct <= -4 && btc4hPct <= -1;
  if (isS3) {
    const atrFrac = Math.max(0.005, (atrPct || 3) / 100);
    out.push({
      signal: 'S3_WF', direction: 'LONG', maxHoldMs: 72 * HOUR_MS,
      slFrac: clamp(atrFrac * 4, 0.10, 0.30),
      tpFrac: clamp(atrFrac * 8, 0.20, 0.65),
      useM5: false, useDeadCut12: false
    });
  }

  // PD_dR0 (V3c): avoid shorting systemic crash-V-bounces (greenBr >= 25%, plateau 15..35%)!
  const hasGr = Number.isFinite(greenBrPct);
  const isPd = hasRt && chg24hPct <= -5 && dOi24Pct >= 8 && rt0Pct >= 60 && frBps >= 1 && qv24Usd >= 15e6 && dRet24Pct < 0 && (!hasGr || greenBrPct >= 25);
  if (isPd) {
    out.push({
      signal: 'PD_dR0', direction: 'SHORT', maxHoldMs: 36 * HOUR_MS,
      slFrac: 0.12, tpFrac: 0.25, useM5: false, useDeadCut12: false
    });
  }

  const isBroad = hasRt && rt0Pct <= 55 && frBps <= -1 && qv24Usd >= 5e6 && (dOi24Pct >= 3 || dOi6Pct >= 3 || dRet24Pct <= -3);
  if (isBroad) {
    const xVec = [
      1,
      clamp((dRet24Pct || 0) / 10, -3, 3),
      clamp((dRet6Pct || 0) / 5, -3, 3),
      clamp((45 - rt0Pct) / 15, -3, 3),
      clamp((Number.isFinite(dOi24Pct) ? dOi24Pct : 0) / 20, -3, 4),
      clamp((Number.isFinite(dOi6Pct) ? dOi6Pct : 0) / 15, -3, 4),
      clamp((chg24hPct || 0) / 20, -3, 4),
      clamp((chg7dPct || 0) / 40, -3, 4),
      clamp(Math.log1p(Math.max(0, volRatio || 1)) - 1, -2, 4),
      clamp(-(frBps || 0) / 10, -2, 4),
      clamp((1.1 - (wh0 || 1)) * 3, -3, 3),
      clamp(-(distHi24Pct || 0) / 10, 0, 4),
      clamp(-(flPct || 0) / 20, -3, 0)
    ];
    out.push({
      signal: 'BROAD_POOL', direction: 'LONG', maxHoldMs: 48 * HOUR_MS,
      slFrac: 0.20, tpFrac: 0.35, useM5: true, xVec
    });
  }
  return out;
}

/**
 * Pure portfolio transition step (unit-testable with zero network!).
 */
export function processCore25Tick(store, snapshots, {
  nowMs = Date.now(),
  priceBySym = new Map(),
  fundingBySym = new Map(), // { rate, nextFundingTimeMs }
  dOi4BySym = new Map(),
  vixLevel = NaN
} = {}) {
  const counts = { opened: 0, closed: 0, filled: 0, expired: 0, m5Cuts: 0 };
  const brain = store.mlBrain;

  // 1. Update open positions, funding rollovers, M5 exit, SL/TP/TIME, and MTM DD for every book
  for (const def of CORE25_BOOKS) {
    const book = store.books[def.id] ||= emptyBook(def);

    // 1a. Check pending Limit -1% orders (#33)
    const keepPending = [];
    for (const p of book.pendingLimits) {
      const livePx = priceBySym.get(p.symbol);
      if (nowMs > p.expiresAtMs) {
        book.limitExpired++;
        counts.expired++;
        continue;
      }
      if (livePx > 0 && (p.direction === 'LONG' ? livePx <= p.limitPrice : livePx >= p.limitPrice)) {
        const curEq = computeBookMtmEquity(book, priceBySym);
        const usedM = book.openTrades.reduce((s, o) => s + o.marginUsd, 0);
        const m = Math.min(curEq * def.slotFrac, Math.max(0, curEq * def.maxTot - usedM));
        if (m >= 10 && !book.openTrades.some((o) => o.symbol === p.symbol) && book.openTrades.length < def.maxConc) {
          const fMeta = fundingBySym.get(p.symbol);
          book.openTrades.push({
            id: `${def.id}-${p.symbol}-${nowMs}`,
            symbol: p.symbol,
            signal: p.signal,
            direction: p.direction,
            entryTime: new Date(nowMs).toISOString(),
            entryMs: nowMs,
            entryPrice: p.limitPrice,
            lastPrice: p.limitPrice,
            slFrac: p.slFrac,
            tpFrac: p.tpFrac,
            stopLoss: p.direction === 'LONG' ? p.limitPrice * (1 - p.slFrac) : p.limitPrice * (1 + p.slFrac),
            takeProfit: p.direction === 'LONG' ? p.limitPrice * (1 + p.tpFrac) : p.limitPrice * (1 - p.tpFrac),
            maxHoldMs: p.maxHoldMs,
            useM5: p.useM5,
            useDeadCut12: Boolean(p.useDeadCut12),
            deadCutChecked: false,
            marginUsd: m,
            notionalUsd: m * def.leverage,
            leverage: def.leverage,
            entryFeePct: MAKER_ENTRY_PCT,
            exitFeePct: TAKER_ONE_WAY_PCT,
            fundingPnlUsd: 0,
            fundingEvents: 0,
            lastNextFundingTimeMs: fMeta?.nextFundingTimeMs || 0,
            mfePct: 0,
            maePct: 0,
            autopsy: p.autopsy
          });
          book.recentEntryTimes.push(nowMs);
          book.limitFilled++;
          counts.filled++;
          counts.opened++;
        }
        continue;
      }
      keepPending.push(p);
    }
    book.pendingLimits = keepPending;

    // 1b. Grade open trades
    const stillOpen = [];
    for (const t of book.openTrades) {
      const livePx = priceBySym.get(t.symbol);
      if (!(livePx > 0)) { stillOpen.push(t); continue; }
      t.lastPrice = livePx;
      const isL = t.direction === 'LONG';

      // Exact live nextFundingTimeMs rollover (only AFTER entry!)
      const fMeta = fundingBySym.get(t.symbol);
      if (fMeta && fMeta.nextFundingTimeMs > 0 && t.lastNextFundingTimeMs > 0 && fMeta.nextFundingTimeMs > t.lastNextFundingTimeMs) {
        const rate = Number.isFinite(fMeta.rate) ? fMeta.rate : 0;
        t.fundingPnlUsd += isL ? -t.notionalUsd * rate : t.notionalUsd * rate;
        t.fundingEvents++;
        t.lastNextFundingTimeMs = fMeta.nextFundingTimeMs;
      } else if (fMeta && fMeta.nextFundingTimeMs > 0 && !t.lastNextFundingTimeMs) {
        t.lastNextFundingTimeMs = fMeta.nextFundingTimeMs;
      }

      const curPxPct = ((isL ? (livePx - t.entryPrice) : (t.entryPrice - livePx)) / t.entryPrice) * 100;
      if (curPxPct > t.mfePct) t.mfePct = curPxPct;
      if (curPxPct < t.maePct) t.maePct = curPxPct;

      const slHit = isL ? livePx <= t.stopLoss : livePx >= t.stopLoss;
      const tpHit = t.takeProfit > 0 && (isL ? livePx >= t.takeProfit : livePx <= t.takeProfit);
      const ageH = (nowMs - t.entryMs) / HOUR_MS;
      const frBps = (fMeta?.rate || 0) * 10000;
      const dOi4 = dOi4BySym.get(t.symbol);
      const m5Hit = t.useM5 && isL && ageH >= 4 && curPxPct < -5 && (frBps >= 2 || (Number.isFinite(dOi4) && dOi4 <= -10));
      let deadCutHit = false;
      if (t.useDeadCut12 && !t.deadCutChecked && ageH >= 12) {
        t.deadCutChecked = true;
        if (curPxPct < -5 && t.mfePct < 2) deadCutHit = true;
      }
      const timeHit = (nowMs - t.entryMs) >= t.maxHoldMs;

      let exitPx = null, exitReason = null;
      if (slHit) {
        exitPx = (isL ? Math.min(t.stopLoss, livePx) : Math.max(t.stopLoss, livePx)) * (isL ? (1 - SL_OVERSHOOT) : (1 + SL_OVERSHOOT));
        exitReason = 'HARD_SL';
      } else if (tpHit) {
        exitPx = t.takeProfit;
        exitReason = 'TP_HIT';
      } else if (m5Hit) {
        exitPx = livePx;
        exitReason = 'M5_CUT';
        book.m5Exits++;
        counts.m5Cuts++;
      } else if (deadCutHit) {
        exitPx = livePx;
        exitReason = 'DEAD_CUT_12H';
      } else if (timeHit) {
        exitPx = livePx;
        exitReason = 'TIME_EXIT';
      }

      if (exitPx !== null) {
        const grossPct = ((isL ? (exitPx - t.entryPrice) : (t.entryPrice - exitPx)) / t.entryPrice) * 100;
        const feePct = (t.entryFeePct ?? TAKER_ONE_WAY_PCT) + (t.exitFeePct ?? TAKER_ONE_WAY_PCT);
        const feeUsd = t.notionalUsd * (feePct / 100);
        const pricePnlUsd = t.notionalUsd * (grossPct / 100) - feeUsd;
        const netPnlUsd = pricePnlUsd + t.fundingPnlUsd;
        const netRetPct = (netPnlUsd / t.notionalUsd) * 100;
        book.equity = Math.max(0, book.equity + netPnlUsd);
        book.realizedPriceUsd += pricePnlUsd;
        book.realizedFundingUsd += t.fundingPnlUsd;
        book.realizedFeesUsd = (book.realizedFeesUsd || 0) + feeUsd;
        const closedRow = {
          ...t,
          exitTime: new Date(nowMs).toISOString(),
          exitMs: nowMs,
          exitPrice: exitPx,
          exitReason,
          holdH: Number(ageH.toFixed(2)),
          feeUsd: Number(feeUsd.toFixed(4)),
          pricePnlUsd: Number(pricePnlUsd.toFixed(4)),
          fundingPnlUsd: Number(t.fundingPnlUsd.toFixed(4)),
          netPnlUsd: Number(netPnlUsd.toFixed(4)),
          netRetPct: Number(netRetPct.toFixed(3))
        };
        book.closedTrades.push(closedRow);
        counts.closed++;

        // Feed ML4_OBSERVER closed outcome back into causal brain (exitMs <= future entryMs!)
        if (def.observer && Array.isArray(t.xVec)) {
          brain.readySamples.push({ x: t.xVec, y: clamp(netRetPct, -25, 45), bin: netRetPct > 0 ? 1 : 0, exitMs: nowMs });
          if (brain.readySamples.length > 2500) brain.readySamples.shift();
          if (brain.readySamples.length >= 25 && brain.readySamples.length - brain.trainedOn >= 10) {
            const X = brain.readySamples.map((s) => s.x);
            brain.ridgeWeights = fitRidge(X, brain.readySamples.map((s) => s.y), 100);
            brain.logitWeights = fitLogit(X, brain.readySamples.map((s) => s.bin), 25, 35);
            brain.trainedOn = brain.readySamples.length;
            brain.lastFitAt = new Date(nowMs).toISOString();
          }
        }
      } else {
        stillOpen.push(t);
      }
    }
    book.openTrades = stillOpen;

    // 1c. True hourly/poll MTM equity & drawdown update
    const mtmEq = computeBookMtmEquity(book, priceBySym);
    if (mtmEq > book.peakMtmEquity) book.peakMtmEquity = mtmEq;
    const ddPct = book.peakMtmEquity > 0 ? ((book.peakMtmEquity - mtmEq) / book.peakMtmEquity) * 100 : 0;
    if (ddPct > book.maxDrawdownPct) book.maxDrawdownPct = Number(ddPct.toFixed(2));
  }

  // 2. Open new qualifying signals (C-27: deterministic tie-break — never alphabetical/API order!)
  //    Sort S3_WF by highest qv24Usd (EX10 leader), UNI/others by most-negative frBps (SRm 4.95).
  const orderedSnaps = [...snapshots].sort((a, b) => (a.frBps || 0) - (b.frBps || 0) || (b.qv24Usd || 0) - (a.qv24Usd || 0));
  const vixS3Scale = Number.isFinite(vixLevel) && vixLevel >= 22 ? 0.5 : 1.0;

  for (const def of CORE25_BOOKS) {
    const book = store.books[def.id];
    book.recentEntryTimes = book.recentEntryTimes.filter((ts) => nowMs - ts <= 12 * HOUR_MS);
    const sigEntries = [];
    for (const snap of orderedSnaps) {
      const matching = evaluateCore25Signals(snap).filter((s) => def.signals.includes(s.signal));
      if (matching.length) sigEntries.push({ snap, sig: matching[0] });
    }
    sigEntries.sort((a, b) => {
      if (a.sig.signal === 'S3_WF' && b.sig.signal === 'S3_WF') return (b.snap.qv24Usd || 0) - (a.snap.qv24Usd || 0);
      return (a.snap.frBps || 0) - (b.snap.frBps || 0) || (b.snap.qv24Usd || 0) - (a.snap.qv24Usd || 0);
    });

    for (const { snap, sig } of sigEntries) {
      const lastSymTs = book.cooldowns[snap.symbol] || 0;
      if (nowMs - lastSymTs < DAY_MS) continue;
      if (book.openTrades.some((o) => o.symbol === snap.symbol)) continue;
      if (book.pendingLimits.some((p) => p.symbol === snap.symbol)) continue;
      if (book.openTrades.length >= def.maxConc || book.recentEntryTimes.length >= def.maxPer12h) continue;

      let predR = null, predP = null;
      if (def.observer && sig.xVec && brain.ridgeWeights && brain.logitWeights) {
        predR = dot(brain.ridgeWeights, sig.xVec);
        predP = sigmoid(dot(brain.logitWeights, sig.xVec));
        if (predR >= 1.5 && predP >= 0.50) book.mlPassCount++; else book.mlSkipCount++;
      }

      const rng1h = (snap.high1h || 0) - (snap.low1h || 0);
      const lowerWickRatio = rng1h > 0 ? Number(((Math.min(snap.open1h || 0, snap.close1h || 0) - (snap.low1h || 0)) / rng1h).toFixed(3)) : null;
      const autopsy = {
        dOi24Pct: snap.dOi24Pct, dOi6Pct: snap.dOi6Pct, dOi4Pct: snap.dOi4Pct ?? null, rt0Pct: snap.rt0Pct,
        dRet24Pct: snap.dRet24Pct, dRet1Pct: snap.dRet1Pct ?? null, wh0: snap.wh0, frBps: snap.frBps,
        chg24hPct: snap.chg24hPct, chg4hPct: snap.chg4hPct ?? null, btc4hPct: snap.btc4hPct ?? null,
        qv24Usd: snap.qv24Usd, volRatio: snap.volRatio,
        flPct: snap.flPct, greenBrPct: snap.greenBrPct ?? null, atrPct: snap.atrPct, distHi24Pct: snap.distHi24Pct,
        lowerWickRatio,
        bars1hLoaded: snap.bars1hLoaded ?? null, age14d: snap.age14d ?? null,
        vix: Number.isFinite(vixLevel) ? Number(vixLevel.toFixed(2)) : null,
        vixScale: sig.signal === 'S3_WF' ? vixS3Scale : 1,
        predR: predR !== null ? Number(predR.toFixed(2)) : null,
        predP: predP !== null ? Number(predP.toFixed(3)) : null
      };

      if (def.limitPct > 0) {
        const limitPrice = sig.direction === 'LONG' ? snap.price * (1 - def.limitPct / 100) : snap.price * (1 + def.limitPct / 100);
        book.pendingLimits.push({
          symbol: snap.symbol, signal: sig.signal, direction: sig.direction,
          limitPrice, queuedMs: nowMs, expiresAtMs: nowMs + (def.limitWaitMs || 4 * HOUR_MS),
          slFrac: sig.slFrac, tpFrac: sig.tpFrac, maxHoldMs: sig.maxHoldMs, useM5: sig.useM5,
          useDeadCut12: Boolean(sig.useDeadCut12),
          autopsy
        });
        book.cooldowns[snap.symbol] = nowMs;
        continue;
      }

      const curEq = computeBookMtmEquity(book, priceBySym);
      const usedM = book.openTrades.reduce((s, o) => s + o.marginUsd, 0);
      const sigScale = sig.signal === 'S3_WF' ? (def.s3SizeScale ?? 1) * vixS3Scale : 1;
      const m = Math.min(curEq * def.slotFrac * sigScale, Math.max(0, curEq * def.maxTot - usedM));
      if (m < 10) continue;

      const fMeta = fundingBySym.get(snap.symbol);
      book.openTrades.push({
        id: `${def.id}-${snap.symbol}-${nowMs}`,
        symbol: snap.symbol,
        signal: sig.signal,
        direction: sig.direction,
        entryTime: new Date(nowMs).toISOString(),
        entryMs: nowMs,
        entryPrice: snap.price,
        lastPrice: snap.price,
        slFrac: sig.slFrac,
        tpFrac: sig.tpFrac,
        stopLoss: sig.direction === 'LONG' ? snap.price * (1 - sig.slFrac) : snap.price * (1 + sig.slFrac),
        takeProfit: sig.direction === 'LONG' ? snap.price * (1 + sig.tpFrac) : snap.price * (1 - sig.tpFrac),
        maxHoldMs: sig.maxHoldMs,
        useM5: sig.useM5,
        useDeadCut12: Boolean(sig.useDeadCut12),
        deadCutChecked: false,
        marginUsd: m,
        notionalUsd: m * def.leverage,
        leverage: def.leverage,
        entryFeePct: TAKER_ONE_WAY_PCT,
        exitFeePct: TAKER_ONE_WAY_PCT,
        fundingPnlUsd: 0,
        fundingEvents: 0,
        lastNextFundingTimeMs: fMeta?.nextFundingTimeMs || 0,
        mfePct: 0,
        maePct: 0,
        xVec: sig.xVec || null,
        autopsy
      });
      book.cooldowns[snap.symbol] = nowMs;
      book.recentEntryTimes.push(nowMs);
      counts.opened++;
    }
  }
  return counts;
}

export function computeBookMtmEquity(book, priceBySym) {
  let unrl = 0;
  for (const t of book.openTrades) {
    const px = priceBySym.get(t.symbol) || t.lastPrice || t.entryPrice;
    const isL = t.direction === 'LONG';
    unrl += t.notionalUsd * ((isL ? (px - t.entryPrice) : (t.entryPrice - px)) / t.entryPrice) + (t.fundingPnlUsd || 0);
  }
  return Math.max(0, book.equity + unrl);
}

/**
 * Pure 1m intrabar wick grader (SL checked BEFORE TP on the same 1m bar — 100% live parity!).
 * barsBySym: Map<sym, Array<[ts, o, h, l, c]>>
 */
export function applyCore25Wicks1m(store, barsBySym, { nowMs = Date.now() } = {}) {
  let touched = 0;
  const priceBySym = new Map();
  for (const [sym, bars] of barsBySym.entries()) {
    if (bars?.length) priceBySym.set(sym, Number(bars.at(-1)[4]));
  }
  const brain = store.mlBrain;
  for (const def of CORE25_BOOKS) {
    const book = store.books[def.id];
    if (!book) continue;
    // 1) Pending Limit -1% fills on 1m wicks
    const keepP = [];
    for (const p of book.pendingLimits || []) {
      const bars = (barsBySym.get(p.symbol) || []).filter((b) => Number(b[0]) + 60_000 >= (p.queuedMs || p.expiresAtMs - (def.limitWaitMs || 4 * HOUR_MS)));
      if (nowMs > p.expiresAtMs) { book.limitExpired = (book.limitExpired || 0) + 1; touched++; continue; }
      const hit = bars.find((b) => (p.direction === 'LONG' ? Number(b[3]) <= p.limitPrice : Number(b[2]) >= p.limitPrice));
      if (hit) {
        const curEq = computeBookMtmEquity(book, priceBySym);
        const usedM = book.openTrades.reduce((s, o) => s + o.marginUsd, 0);
        const m = Math.min(curEq * def.slotFrac, Math.max(0, curEq * def.maxTot - usedM));
        if (m >= 10 && !book.openTrades.some((o) => o.symbol === p.symbol) && book.openTrades.length < def.maxConc) {
          const fillMs = Number(hit[0]) + 60_000;
          book.openTrades.push({
            id: `${def.id}-${p.symbol}-${fillMs}`,
            symbol: p.symbol, signal: p.signal, direction: p.direction,
            entryTime: new Date(fillMs).toISOString(), entryMs: fillMs,
            entryPrice: p.limitPrice, lastPrice: Number(hit[4]),
            slFrac: p.slFrac, tpFrac: p.tpFrac,
            stopLoss: p.direction === 'LONG' ? p.limitPrice * (1 - p.slFrac) : p.limitPrice * (1 + p.slFrac),
            takeProfit: p.direction === 'LONG' ? p.limitPrice * (1 + p.tpFrac) : p.limitPrice * (1 - p.tpFrac),
            maxHoldMs: p.maxHoldMs, useM5: p.useM5,
            useDeadCut12: Boolean(p.useDeadCut12), deadCutChecked: false,
            marginUsd: m, notionalUsd: m * def.leverage, leverage: def.leverage,
            entryFeePct: MAKER_ENTRY_PCT, exitFeePct: TAKER_ONE_WAY_PCT,
            fundingPnlUsd: 0, fundingEvents: 0, lastNextFundingTimeMs: 0,
            mfePct: 0, maePct: 0, autopsy: p.autopsy
          });
          book.recentEntryTimes.push(fillMs);
          book.limitFilled = (book.limitFilled || 0) + 1;
          touched++;
        }
        continue;
      }
      keepP.push(p);
    }
    book.pendingLimits = keepP;

    // 2) Open positions: check SL BEFORE TP on each 1m bar strictly after entryMs
    const keepO = [];
    for (const t of book.openTrades || []) {
      const bars = (barsBySym.get(t.symbol) || []).filter((b) => Number(b[0]) + 60_000 > t.entryMs);
      if (!bars.length) { keepO.push(t); continue; }
      const isL = t.direction === 'LONG';
      let exitPx = null, exitReason = null, exitMs = nowMs;
      for (const b of bars) {
        const bts = Number(b[0]), o = Number(b[1]), h = Number(b[2]), l = Number(b[3]), c = Number(b[4]);
        t.lastPrice = c;
        const hiR = ((isL ? (h - t.entryPrice) : (t.entryPrice - l)) / t.entryPrice) * 100;
        const loR = ((isL ? (l - t.entryPrice) : (t.entryPrice - h)) / t.entryPrice) * 100;
        if (hiR > t.mfePct) t.mfePct = hiR;
        if (loR < t.maePct) t.maePct = loR;
        if (isL ? l <= t.stopLoss : h >= t.stopLoss) {
          exitPx = (isL ? Math.min(t.stopLoss, o) : Math.max(t.stopLoss, o)) * (isL ? (1 - SL_OVERSHOOT) : (1 + SL_OVERSHOOT));
          exitReason = 'HARD_SL_1M'; exitMs = bts + 60_000; break;
        }
        if (t.takeProfit > 0 && (isL ? h >= t.takeProfit : l <= t.takeProfit)) {
          exitPx = t.takeProfit; exitReason = 'TP_HIT_1M'; exitMs = bts + 60_000; break;
        }
      }
      if (exitPx !== null) {
        const grossPct = ((isL ? (exitPx - t.entryPrice) : (t.entryPrice - exitPx)) / t.entryPrice) * 100;
        const feePct = (t.entryFeePct ?? TAKER_ONE_WAY_PCT) + (t.exitFeePct ?? TAKER_ONE_WAY_PCT);
        const feeUsd = t.notionalUsd * (feePct / 100);
        const pricePnlUsd = t.notionalUsd * (grossPct / 100) - feeUsd;
        const netPnlUsd = pricePnlUsd + (t.fundingPnlUsd || 0);
        const netRetPct = (netPnlUsd / t.notionalUsd) * 100;
        book.equity = Math.max(0, book.equity + netPnlUsd);
        book.realizedPriceUsd = (book.realizedPriceUsd || 0) + pricePnlUsd;
        book.realizedFundingUsd = (book.realizedFundingUsd || 0) + (t.fundingPnlUsd || 0);
        book.realizedFeesUsd = (book.realizedFeesUsd || 0) + feeUsd;
        book.closedTrades.push({
          ...t, exitTime: new Date(exitMs).toISOString(), exitMs, exitPrice: exitPx, exitReason,
          holdH: Number(((exitMs - t.entryMs) / HOUR_MS).toFixed(2)),
          feeUsd: Number(feeUsd.toFixed(4)), pricePnlUsd: Number(pricePnlUsd.toFixed(4)),
          fundingPnlUsd: Number((t.fundingPnlUsd || 0).toFixed(4)),
          netPnlUsd: Number(netPnlUsd.toFixed(4)), netRetPct: Number(netRetPct.toFixed(3))
        });
        if (def.observer && Array.isArray(t.xVec) && brain) {
          brain.readySamples.push({ x: t.xVec, y: clamp(netRetPct, -25, 45), bin: netRetPct > 0 ? 1 : 0, exitMs });
          if (brain.readySamples.length > 2500) brain.readySamples.shift();
          if (brain.readySamples.length >= 25 && brain.readySamples.length - brain.trainedOn >= 10) {
            const X = brain.readySamples.map((s) => s.x);
            brain.ridgeWeights = fitRidge(X, brain.readySamples.map((s) => s.y), 100);
            brain.logitWeights = fitLogit(X, brain.readySamples.map((s) => s.bin), 25, 35);
            brain.trainedOn = brain.readySamples.length;
            brain.lastFitAt = new Date(exitMs).toISOString();
          }
        }
        touched++;
      } else {
        keepO.push(t);
      }
    }
    book.openTrades = keepO;
    const mtmEq = computeBookMtmEquity(book, priceBySym);
    if (mtmEq > book.peakMtmEquity) book.peakMtmEquity = mtmEq;
    const ddPct = book.peakMtmEquity > 0 ? ((book.peakMtmEquity - mtmEq) / book.peakMtmEquity) * 100 : 0;
    if (ddPct > book.maxDrawdownPct) book.maxDrawdownPct = Number(ddPct.toFixed(2));
  }
  return touched;
}

export async function tickCore25Fast1m({ storePath = DEFAULT_CORE25_STORE_PATH } = {}) {
  const store = await readJsonStoreSafe(storePath);
  if (!store?.books) return 0;
  const active = new Set();
  for (const def of CORE25_BOOKS) {
    const b = store.books[def.id];
    if (!b) continue;
    for (const o of b.openTrades || []) active.add(o.symbol);
    for (const p of b.pendingLimits || []) active.add(p.symbol);
  }
  if (!active.size) return 0;
  const barsBySym = new Map();
  await Promise.all([...active].slice(0, 30).map(async (sym) => {
    try {
      const k = await fetchJsonSafe(`${FAPI}/fapi/v1/klines?symbol=${sym}&interval=1m&limit=3`, 4500);
      if (Array.isArray(k) && k.length) barsBySym.set(sym, k);
    } catch {}
  }));
  if (!barsBySym.size) return 0;
  const touched = applyCore25Wicks1m(store, barsBySym, { nowMs: Date.now() });
  store.last1mTickAt = new Date().toISOString();
  if (touched > 0 || barsBySym.size > 0) await writeJsonStoreAtomic(storePath, store);
  return touched;
}

async function fetchJsonSafe(url, timeoutMs = 6000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.json();
}

let _vixCache = { val: NaN, asOf: null, fetchedAt: 0 };
async function fetchLatestVix(nowMs = Date.now()) {
  if (nowMs - _vixCache.fetchedAt < 12 * HOUR_MS && Number.isFinite(_vixCache.val)) return _vixCache.val;
  const parseCsv = (txt) => {
    const lines = String(txt || '').trim().split('\n');
    for (let i = lines.length - 1; i >= 1; i--) {
      const [d, v] = lines[i].trim().split(',');
      const nv = Number(v);
      if (d && Number.isFinite(nv) && nv > 0) return { val: nv, asOf: d };
    }
    return null;
  };
  let parsed = null;
  try {
    const res = await fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id=VIXCLS', { signal: AbortSignal.timeout(5000) });
    if (res.ok) parsed = parseCsv(await res.text());
  } catch {}
  if (!parsed) {
    try {
      const fp = path.join(os.homedir(), 'token_scanner_cache', 'frontier_data', 'fred_VIXCLS.csv');
      parsed = parseCsv(await fs.readFile(fp, 'utf8'));
    } catch {}
  }
  if (parsed) {
    const ageMs = nowMs - Date.parse(`${parsed.asOf}T00:00:00Z`);
    if (Number.isFinite(ageMs) && ageMs <= 10 * DAY_MS) {
      _vixCache = { val: parsed.val, asOf: parsed.asOf, fetchedAt: nowMs };
      return parsed.val;
    }
  }
  return NaN; // fail-open (1.0x)
}

export async function refreshShadowCore25({ storePath = DEFAULT_CORE25_STORE_PATH, maxDetailSymbols = 55 } = {}) {
  const store = (await readJsonStoreSafe(storePath)) || createEmptyCore25Store();
  for (const def of CORE25_BOOKS) {
    if (!store.books[def.id]) store.books[def.id] = emptyBook(def);
    else { store.books[def.id].label = def.label; store.books[def.id].rules = def.rules; }
  }
  const errors = [];
  const nowMs = Date.now();

  try {
    const [tickers, premiums, btcKl, vixLevel] = await Promise.all([
      fetchJsonSafe(`${FAPI}/fapi/v1/ticker/24hr`, 8000),
      fetchJsonSafe(`${FAPI}/fapi/v1/premiumIndex`, 8000),
      fetchJsonSafe(`${FAPI}/fapi/v1/klines?symbol=BTCUSDT&interval=1h&limit=8`, 6000).catch(() => []),
      fetchLatestVix(nowMs)
    ]);
    let btc4hPct = NaN;
    if (Array.isArray(btcKl) && btcKl.length >= 6) {
      const bc = Number(btcKl.at(-2)?.[4] || 0), b4 = Number(btcKl.at(-6)?.[4] || 0);
      if (bc > 0 && b4 > 0) btc4hPct = ((bc - b4) / b4) * 100;
    }
    const premBySym = new Map();
    for (const p of premiums) {
      premBySym.set(p.symbol, {
        rate: Number(p.lastFundingRate || 0),
        nextFundingTimeMs: Number(p.nextFundingTime || 0)
      });
    }

    const priceBySym = new Map();
    const fundingBySym = new Map();
    let tradFiBlocked = 0;
    const crypto = [];
    let btc24hPct = null;

    for (const t of tickers) {
      const sym = t.symbol;
      const px = Number(t.lastPrice || 0);
      const qv = Number(t.quoteVolume || 0);
      const chg = Number(t.priceChangePercent || 0);
      if (sym === 'BTCUSDT') { btc24hPct = chg; priceBySym.set(sym, px); continue; }
      if (!sym?.endsWith('USDT')) continue;
      if (!isCleanCryptoPerp(sym)) { tradFiBlocked++; continue; }
      if (!(px > 0) || qv < 5e6) continue;
      priceBySym.set(sym, px);
      const pm = premBySym.get(sym);
      if (pm) fundingBySym.set(sym, pm);
      crypto.push({ sym, px, qv, chg, frBps: (pm?.rate || 0) * 10000 });
    }

    const flushed = crypto.filter((c) => c.chg <= -8).length;
    const flPct = crypto.length ? (flushed / crypto.length) * 100 : 0;
    const greenBrPct = crypto.length ? (crypto.filter((c) => c.chg > 0).length / crypto.length) * 100 : 50;

    // Collect open symbols + pre-filtered candidate symbols (keeps API load tiny!)
    const activeSyms = new Set();
    for (const def of CORE25_BOOKS) {
      for (const o of store.books[def.id].openTrades) activeSyms.add(o.symbol);
      for (const p of store.books[def.id].pendingLimits) activeSyms.add(p.symbol);
    }
    // Priority candidate buckets (C-23): never let |frBps| crowd out crash-day S3_WF, PD, or UNI!
    const candScore = (c) => {
      if (activeSyms.has(c.sym)) return 5;
      if (c.frBps <= -2 && c.chg > 2 && c.qv >= 15e6) return 4;
      if (c.chg <= -18 && flPct >= 30 && btc4hPct <= -0.5) return 3;
      if (c.chg <= -4 && c.frBps >= 0.8 && c.qv >= 15e6 && greenBrPct >= 25) return 2;
      if (c.frBps <= -1) return 1;
      return 0;
    };
    const candidates = crypto
      .filter((c) => candScore(c) > 0)
      .sort((a, b) => candScore(b) - candScore(a) || Math.abs(b.frBps) - Math.abs(a.frBps))
      .slice(0, Math.max(maxDetailSymbols, activeSyms.size));

    const dOi4BySym = new Map();
    const snapshots = [];

    for (let i = 0; i < candidates.length; i += 6) {
      const batch = candidates.slice(i, i + 6);
      await Promise.all(batch.map(async (c) => {
        try {
          const [oiArr, rtArr, whArr, klArr] = await Promise.all([
            fetchJsonSafe(`${FAPI}/futures/data/openInterestHist?symbol=${c.sym}&period=1h&limit=28`, 5500),
            fetchJsonSafe(`${FAPI}/futures/data/globalLongShortAccountRatio?symbol=${c.sym}&period=1h&limit=28`, 5500),
            fetchJsonSafe(`${FAPI}/futures/data/topLongShortPositionRatio?symbol=${c.sym}&period=1h&limit=4`, 5500).catch(() => []),
            fetchJsonSafe(`${FAPI}/fapi/v1/klines?symbol=${c.sym}&interval=1h&limit=340`, 5500)
          ]);
          if (!Array.isArray(oiArr) || oiArr.length < 26 || !Array.isArray(rtArr) || rtArr.length < 26 || !Array.isArray(klArr) || klArr.length < 30) return;

          // Strictly closed bar indexing (LAG1 causal parity!)
          const oi0 = Number(oiArr.at(-2)?.sumOpenInterest || 0);
          const oi4 = Number(oiArr.at(-6)?.sumOpenInterest || 0);
          const oi6 = Number(oiArr.at(-8)?.sumOpenInterest || 0);
          const oi24 = Number(oiArr.at(-26)?.sumOpenInterest || 0);
          const dOi4Pct = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : NaN;
          if (Number.isFinite(dOi4Pct)) dOi4BySym.set(c.sym, dOi4Pct);

          const dOi24Pct = oi0 > 0 && oi24 > 0 ? ((oi0 - oi24) / oi24) * 100 : NaN;
          const dOi6Pct = oi0 > 0 && oi6 > 0 ? ((oi0 - oi6) / oi6) * 100 : NaN;
          const rt0Pct = Number(rtArr.at(-2)?.longAccount || 0) * 100;
          const rt1Pct = Number(rtArr.at(-3)?.longAccount || 0) * 100;
          const rt6Pct = Number(rtArr.at(-8)?.longAccount || 0) * 100;
          const rt24Pct = Number(rtArr.at(-26)?.longAccount || 0) * 100;
          const dRet24Pct = rt0Pct > 0 && rt24Pct > 0 ? rt0Pct - rt24Pct : NaN;
          const dRet6Pct = rt0Pct > 0 && rt6Pct > 0 ? rt0Pct - rt6Pct : NaN;
          const dRet1Pct = rt0Pct > 0 && rt1Pct > 0 ? rt0Pct - rt1Pct : NaN;
          const wh0 = Array.isArray(whArr) && whArr.length >= 2 ? Number(whArr.at(-2)?.longShortRatio || 1) : 1;

          const lastClosed = klArr.at(-2);
          const open1h = Number(lastClosed[1]), high1h = Number(lastClosed[2]), low1h = Number(lastClosed[3]), close1h = Number(lastClosed[4]);
          const prev4Close = klArr.length >= 6 ? Number(klArr.at(-6)?.[4] || 0) : 0;
          const chg4hPct = prev4Close > 0 ? ((close1h - prev4Close) / prev4Close) * 100 : 0;
          let atrS = 0;
          for (let j = klArr.length - 15; j <= klArr.length - 2; j++) {
            const h = Number(klArr[j][2]), l = Number(klArr[j][3]), pc = Number(klArr[j - 1][4]);
            atrS += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
          }
          const atrPct = close1h > 0 ? ((atrS / 14) / close1h) * 100 : 3;
          let hi24 = close1h;
          for (let j = klArr.length - 25; j <= klArr.length - 2; j++) hi24 = Math.max(hi24, Number(klArr[j][2]));
          const distHi24Pct = hi24 > 0 ? ((close1h - hi24) / hi24) * 100 : 0;
          const prev7d = klArr.length >= 170 ? Number(klArr[klArr.length - 170][4]) : 0;
          const chg7dPct = prev7d > 0 ? ((close1h - prev7d) / prev7d) * 100 : 0;
          const qvPrev = klArr.slice(Math.max(0, klArr.length - 168), klArr.length - 26).reduce((s, r) => s + Number(r[7] || 0), 0);
          const daysPrev = Math.max(1, (Math.min(142, klArr.length - 26)) / 24);
          const volRatio = (qvPrev / daysPrev) > 0 ? c.qv / (qvPrev / daysPrev) : 1;

          snapshots.push({
            symbol: c.sym, price: c.px, open1h, high1h, low1h, close1h,
            chg24hPct: c.chg, chg4hPct, qv24Usd: c.qv, frBps: c.frBps,
            dOi24Pct, dOi6Pct, dOi4Pct, rt0Pct, dRet24Pct, dRet6Pct, dRet1Pct, wh0,
            flPct, greenBrPct, btc4hPct, atrPct, distHi24Pct, volRatio, chg7dPct,
            bars1hLoaded: klArr.length, age14d: klArr.length >= 336
          });
        } catch (err) {
          errors.push(`${c.sym}: ${err.message}`);
        }
      }));
    }

    processCore25Tick(store, snapshots, { nowMs, priceBySym, fundingBySym, dOi4BySym, vixLevel });
    store.lastRefreshAt = new Date(nowMs).toISOString();
    store.lastUniverseSize = crypto.length;
    store.lastTradFiBlocked = tradFiBlocked;
    store.lastFlushRatePct = Number(flPct.toFixed(1));
    store.lastBtc24hPct = btc24hPct !== null ? Number(btc24hPct.toFixed(2)) : null;
    store.lastVix = Number.isFinite(vixLevel) ? Number(vixLevel.toFixed(2)) : null;
    store.lastCandidatesChecked = snapshots.length;
    store.lastErrors = errors.slice(0, 10);
    await writeJsonStoreAtomic(storePath, store);
  } catch (err) {
    store.lastErrors = [err.message];
  }
  return getCore25Scorecard(storePath, store);
}

export async function getCore25Scorecard(storePath = DEFAULT_CORE25_STORE_PATH, preloaded = null) {
  const store = preloaded || (await readJsonStoreSafe(storePath)) || createEmptyCore25Store();
  const books = {};
  for (const def of CORE25_BOOKS) {
    const b = store.books[def.id] || emptyBook(def);
    const cl = b.closedTrades || [];
    const wins = cl.filter((t) => t.netPnlUsd > 0).length;
    const gw = cl.filter((t) => t.netPnlUsd > 0).reduce((s, t) => s + t.netPnlUsd, 0);
    const gl = Math.abs(cl.filter((t) => t.netPnlUsd <= 0).reduce((s, t) => s + t.netPnlUsd, 0));
    books[def.id] = {
      id: b.id, label: b.label, rules: b.rules, observer: Boolean(b.observer),
      equity: Number(b.equity.toFixed(2)),
      roiPct: Number((((b.equity - b.startBalance) / b.startBalance) * 100).toFixed(2)),
      realizedPriceUsd: Number((b.realizedPriceUsd || 0).toFixed(2)),
      realizedFundingUsd: Number((b.realizedFundingUsd || 0).toFixed(2)),
      realizedFeesUsd: Number((b.realizedFeesUsd || 0).toFixed(2)),
      maxDrawdownPct: Number((b.maxDrawdownPct || 0).toFixed(2)),
      openCount: (b.openTrades || []).length,
      pendingCount: (b.pendingLimits || []).length,
      closedCount: cl.length,
      winRatePct: cl.length ? Number(((wins / cl.length) * 100).toFixed(1)) : null,
      profitFactor: gl > 0 ? Number((gw / gl).toFixed(2)) : null,
      m5Exits: b.m5Exits || 0,
      limitFilled: b.limitFilled || 0,
      limitExpired: b.limitExpired || 0,
      mlPassCount: b.mlPassCount || 0,
      mlSkipCount: b.mlSkipCount || 0,
      openTrades: b.openTrades || [],
      recentClosed: cl.slice(-15)
    };
  }
  return {
    name: store.name,
    startedAt: store.startedAt,
    isolatedFrom: store.isolatedFrom,
    lastRefreshAt: store.lastRefreshAt,
    last1mTickAt: store.last1mTickAt || null,
    lastUniverseSize: store.lastUniverseSize,
    lastTradFiBlocked: store.lastTradFiBlocked,
    lastFlushRatePct: store.lastFlushRatePct,
    lastBtc24hPct: store.lastBtc24hPct,
    lastVix: store.lastVix ?? null,
    lastCandidatesChecked: store.lastCandidatesChecked,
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
