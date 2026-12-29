/**
 * Shadow Wallet P1 — Smart Multi-Exchange Perp-CVD Engine (Paper-Only)
 *
 * Implements the 6Y zero-survivorship verified winners (`694` Binance perps, `M=1,150`):
 *   - `P1_SMART_S3`     : `BIN_LAG2 [S3]` q15% 7T + InvVol(1/rv20d) + PeakDef(-5%/21d) +
 *                         LinearRankWt + EarlyChopExit + BTC_VOL_CAP(4%/d)
 *                         (6Y: $194,241, +68.9%/yr, DD 24.6%, SR 2.11, DSR 95.8%, 6/6 green)
 *   - `P1_HYB_GATESPOT` : Same smart engine; S3 d-2..d-28 + live exact-UTC Gate+Spot d-1..d-0
 *                         (9M causal: +101.5%, DD 9.5%, SR 2.70)
 *   - `P1_LIVE_NONBIN`  : Same smart engine; 0% Binance perp (OKX causal UTC+8 + Gate + Spot)
 *                         (9M causal: +65.5%, DD 8.6%, SR 2.08, 30D blind +3.5%)
 *   - `P1_CROWD_BLEND`  : Live multi-exchange PCVD + RETAIL_FADE (-log(globalAcctLS) * 0.25)
 *                         (5Y 60c: SR 0.68 -> 1.47, DD 29.8% -> 16.4%, 5/5 green, corr 0.199)
 *
 * Also enforces:
 *   - Strictly `<= 1.0x` gross exposure, 7 daily-staggered tranches
 *   - Short-leg catastrophe SL at +60% (mark-price friendly; 0 extra 1m wicks)
 *   - 7 bps one-way (14 bps RT) exact `|target - prev|` tranche turnover fee
 *   - Exact funding rollover settlement (handles 1h/4h/8h intervals without double-counting)
 *   - Strictly isolated store `data/paper_trades_wallet_p1.json` (0 impact on A-E, M, S, S2, K, C1/C3, T1, R1)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import { isExcludedResMomSymbol } from './shadowWalletResMom.js';
import { fetchGateTickerMap } from '../exchanges/gate.js';
import { fetchOkxTickerMap } from '../exchanges/okx.js';
import { fetchMexcTickerMap } from '../exchanges/mexc.js';
import { fetchBitgetTickerMap } from '../exchanges/bitget.js';
import { fetchBinanceSpotTickerMap } from '../exchanges/binanceSpotVision.js';
import { buildExecutionTelemetry, detectCrossVenueDislocation } from '../engine/executionIntelligence.js';
import { runSmartOrderRouterBenchmark } from '../engine/smartOrderRouter.js';
import { fetchVenueRecentTrades } from '../engine/venueTrades.js';
import {
  emptyLimitShadow,
  normalizeLimitShadow,
  enqueueLimitShadowOrder,
  tickLimitShadowOrders,
  tickLimitShadowOrdersWithTrades,
  summarizeLimitShadow
} from '../engine/limitExecutionSim.js';
import { CONFIG } from '../config.js';

const execFileP = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DEFAULT_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_wallet_p1.json');
const S3_CACHE_DIR = path.join(os.homedir(), 'token_scanner_cache', 'wallet_p1_s3');
const FUND_DAILY_CACHE_DIR = path.join(os.homedir(), 'token_scanner_cache', 'wallet_p1_funding_daily');

const DAY_MS = 86_400_000;
const REFRESH_TTL_MS = 15 * 60_000;

export const P1_CONFIG = {
  startBalance: 10_000,
  topN: 75,
  fetchPoolLimit: 90,
  minQuoteVol24h: 3_000_000,
  quantileFrac: 0.15,
  bufferQuantileFrac: 0.25, // no-trade hysteresis: keep expiring slot legs still inside top/bot 25%
  ewmHalfLifeDays: 7,       // fallback single-scale hl=7d when history < 14d
  ewmMode: 'multi',         // 7Y #1 multi-scale filter: 0.25*hl3 + 0.50*hl7 + 0.25*hl21
  ewmMultiWeights: [[3, 0.25], [7, 0.50], [21, 0.25]],
  signalMode: 'robz',       // MAD Robust-Z (±4.0) preserves magnitude (7Y SR 2.46-2.55, DSR 99.9%, EX10 1.65-1.75; 5.12M 1m SR 2.73, SL:0!)
  robzCap: 4.0,             // dead center of ±3.5..±5.0 1m + 7Y plateau
  convictionPow: 0.5,       // damped sqrt(|robz|) sizing (7Y SR 2.48->2.55, L2 2.23->2.26, PO 2.12->2.18, 50bp 2.17->2.22; 1m SR 2.70->2.73)
  advPow: 0.25,             // capacity-aware tilt (6Y: SR 2.17->2.29, DSR 98.3%, adv $815M->$1.38B)
  rev3dWeight: 0,           // dropped: robz_m NO_REV beat REV15 on both 7Y (SR 2.46 vs 2.43) and 5.12M 1m (SR 2.70 SL:0 vs 1.91 SL:2)
  betaHedgeMaxFrac: 0.25,   // cap BTC market-neutral hedge leg at 25% of tranche gross
  tranches: 7,
  shortSlPct: 60,
  oneWayBps: 7,
  btcVolCapPct: 4.0, // daily realized vol cap (scales gross down only if BTC rv20d > 4%/d)
  retailFadeWeight: 0.25,   // kept ONLY on P1_CROWD_BLEND paper challenger (disproved on 150c 5Y)
  peakDeferRatio: 0.95
};

export const P1_SLEEVES = [
  'P1_SMART_S3',
  'P1_HYB_GATESPOT',
  'P1_LIVE_NONBIN',
  'P1_CROWD_BLEND',
  'P1_HYB_NOBH',
  'P1_FAST_Q10_3T',
  'P1_CLV_BLEND',
  'P1_FAST_Q10_3T_CLV',
  'P1_CLV_7T_V2',
  'P1_FAST_3T_V2',
  'P1_CLV_7T_V3',
  'P1_FAST_3T_V3',
  'P1_CLV_7T_V4',
  'P1_FAST_3T_V4',
  'P1_CLV_7T_V5',
  'P1_FAST_3T_V5',
  'P1_CARRY_1_45',
  'P1_CARRY_2_60_V2',
  'P1_CARRY_2_60_V3'
];

export const P1_SLEEVE_META = {
  P1_SMART_S3:        { tranches: 7, quantileFrac: 0.15, betaHedge: true,  clvWeight: 0,    rvFloorPct: 1.5, shortSlPct: 60,  longCloseSlPct: 0,  minDeltaW: 0,     label: 'S3 anchor',        shortLabel: 'S3' },
  P1_HYB_GATESPOT:    { tranches: 7, quantileFrac: 0.15, betaHedge: true,  clvWeight: 0,    rvFloorPct: 1.5, shortSlPct: 60,  longCloseSlPct: 0,  minDeltaW: 0,     label: 'Hybrid Gate+Spot', shortLabel: 'Hybrid' },
  P1_LIVE_NONBIN:     { tranches: 7, quantileFrac: 0.15, betaHedge: true,  clvWeight: 0,    rvFloorPct: 1.5, shortSlPct: 60,  longCloseSlPct: 0,  minDeltaW: 0,     label: 'Live non-Binance', shortLabel: 'Live' },
  P1_CROWD_BLEND:     { tranches: 7, quantileFrac: 0.15, betaHedge: true,  clvWeight: 0,    rvFloorPct: 1.5, shortSlPct: 60,  longCloseSlPct: 0,  minDeltaW: 0,     label: 'Crowd blend',      shortLabel: 'Crowd' },
  P1_HYB_NOBH:        { tranches: 7, quantileFrac: 0.15, betaHedge: false, clvWeight: 0,    rvFloorPct: 1.5, shortSlPct: 60,  longCloseSlPct: 0,  minDeltaW: 0,     label: 'Hybrid no-BH',     shortLabel: 'Hyb-noBH' },
  P1_FAST_Q10_3T:     { tranches: 3, quantileFrac: 0.10, betaHedge: false, clvWeight: 0,    rvFloorPct: 1.5, shortSlPct: 60,  longCloseSlPct: 0,  minDeltaW: 0,     label: 'Fast 3T q10',      shortLabel: '3T-q10' },
  P1_CLV_BLEND:       { tranches: 7, quantileFrac: 0.15, betaHedge: false, clvWeight: 0.15, rvFloorPct: 1.5, shortSlPct: 60,  longCloseSlPct: 0,  minDeltaW: 0,     label: 'CLV 85/15 7T',     shortLabel: 'CLV-7T' },
  P1_FAST_Q10_3T_CLV: { tranches: 3, quantileFrac: 0.10, betaHedge: false, clvWeight: 0.15, rvFloorPct: 1.5, shortSlPct: 60,  longCloseSlPct: 0,  minDeltaW: 0,     label: 'Fast 3T CLV',      shortLabel: '3T-CLV' },
  P1_CLV_7T_V2:       { tranches: 7, quantileFrac: 0.15, betaHedge: false, clvWeight: 0.15, rvFloorPct: 3.0, shortSlPct: 100, longCloseSlPct: 50, minDeltaW: 0.005, label: 'CLV 7T V2G',       shortLabel: 'CLV-7v2' },
  P1_FAST_3T_V2:      { tranches: 3, quantileFrac: 0.10, betaHedge: false, clvWeight: 0.15, rvFloorPct: 3.0, shortSlPct: 100, longCloseSlPct: 50, minDeltaW: 0.005, label: 'Fast 3T V2G',      shortLabel: '3T-v2' },
  P1_CLV_7T_V3:       { tranches: 7, quantileFrac: 0.15, betaHedge: false, clvWeight: 0.15, rvFloorPct: 3.0, shortSlPct: 100, longCloseSlPct: 50, minDeltaW: 0.005, shortRet7Cap: -0.35, shortDeferMode: 'cash', label: 'CLV 7T V3 (S7)',  shortLabel: 'CLV-7v3' },
  P1_FAST_3T_V3:      { tranches: 3, quantileFrac: 0.10, betaHedge: false, clvWeight: 0.15, rvFloorPct: 3.0, shortSlPct: 100, longCloseSlPct: 50, minDeltaW: 0.005, shortRet7Cap: -0.35, shortDeferMode: 'cash', label: 'Fast 3T V3 (S7)', shortLabel: '3T-v3' },
  P1_CLV_7T_V4:       { tranches: 7, quantileFrac: 0.15, betaHedge: false, clvWeight: 0.15, rvFloorPct: 3.0, shortSlPct: 100, shortTpPct: 35, longCloseSlPct: 50, minDeltaW: 0.005, shortRet7Cap: -0.35, shortDeferMode: 'cash', label: 'CLV 7T V4 (S7+TP35)',  shortLabel: 'CLV-7v4' },
  P1_FAST_3T_V4:      { tranches: 3, quantileFrac: 0.10, betaHedge: false, clvWeight: 0.15, rvFloorPct: 3.0, shortSlPct: 100, shortTpPct: 35, longCloseSlPct: 50, minDeltaW: 0.005, shortRet7Cap: -0.35, shortDeferMode: 'cash', label: 'Fast 3T V4 (S7+TP35)', shortLabel: '3T-v4' },
  P1_CLV_7T_V5:       { tranches: 7, quantileFrac: 0.15, betaHedge: false, clvWeight: 0.15, rvFloorPct: 3.0, shortSlPct: 100, shortTpRvMult: 6, shortTpMinPct: 15, shortTpMaxPct: 55, longCloseSlPct: 50, minDeltaW: 0.005, shortRet7ZCap: -1.5, shortDeferMode: 'cash', label: 'CLV 7T V5 (dimless)',  shortLabel: 'CLV-7v5' },
  P1_FAST_3T_V5:      { tranches: 3, quantileFrac: 0.10, betaHedge: false, clvWeight: 0.15, rvFloorPct: 3.0, shortSlPct: 100, shortTpRvMult: 6, shortTpMinPct: 15, shortTpMaxPct: 55, longCloseSlPct: 50, minDeltaW: 0.005, shortRet7ZCap: -1.5, shortDeferMode: 'cash', label: 'Fast 3T V5 (dimless)', shortLabel: '3T-v5' },
  P1_CARRY_1_45:      { tranches: 7, quantileFrac: 0.15, betaHedge: false, clvWeight: 0,    rvFloorPct: 3.0, shortSlPct: 100, longCloseSlPct: 50, minDeltaW: 0.005, disableChopExit: true, label: 'Carry Accel 1/45', shortLabel: 'Cry-1/45' },
  P1_CARRY_2_60_V2:   { tranches: 7, quantileFrac: 0.15, betaHedge: false, clvWeight: 0,    rvFloorPct: 3.0, shortSlPct: 100, longCloseSlPct: 50, minDeltaW: 0.005, disableChopExit: true, shortRet7Cap: -0.35, shortDeferMode: 'cash', label: 'Carry 2/60 V2 (b25+S7)', shortLabel: 'Cry-2/60' },
  P1_CARRY_2_60_V3:   { tranches: 7, quantileFrac: 0.15, betaHedge: false, clvWeight: 0,    rvFloorPct: 3.0, shortSlPct: 100, longCloseSlPct: 50, minDeltaW: 0.005, disableChopExit: true, shortRet7ZCap: -1.5, shortDeferMode: 'cash', label: 'Carry 2/60 V3 (z-1.5σ)', shortLabel: 'Cry-v3' }
};

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);

function emptySleeve(id) {
  const trCount = P1_SLEEVE_META[id]?.tranches ?? P1_CONFIG.tranches;
  return {
    id,
    equity: P1_CONFIG.startBalance,
    startBalance: P1_CONFIG.startBalance,
    realizedPriceUsd: 0,
    realizedFundingUsd: 0,
    longFundingUsd: 0,
    shortFundingUsd: 0,
    totalFeesUsd: 0,
    rebalanceCount: 0,
    shortSlCount: 0,
    shortTpCount: 0,
    chopExitCount: 0,
    lastCloseDayMs: 0,
    lastBtcVolScale: 1,
    tranches: Array.from({ length: trCount }, (_, tid) => ({
      id: tid,
      active: false,
      openedDayMs: 0,
      legs: []
    })),
    closedLog: [],
    dailyLog: []
  };
}

function emptyStore() {
  const sleeves = {};
  for (const id of P1_SLEEVES) sleeves[id] = emptySleeve(id);
  return {
    name: 'Shadow Wallet P1 (Smart Multi-Exchange Perp-CVD · Paper-Only)',
    startedAt: new Date().toISOString(),
    primarySleeve: 'P1_HYB_GATESPOT',
    lastRefreshAt: null,
    lastPoolCount: 0,
    lastCoverage: { s3: 0, gate: 0, okx: 0, spot: 0, retailLs: 0 },
    lastExecTelemetry: null,
    lastDislocations: [],
    lastWickCheckAtMs: 0,
    limitShadow: emptyLimitShadow(),
    limitRepegShadow: emptyLimitShadow(),
    limitSorRepegShadow: emptyLimitShadow(),
    limitPassive5Shadow: emptyLimitShadow(),
    limitQueueShadow: emptyLimitShadow(),
    limitQueueExMexcShadow: emptyLimitShadow(),
    limitQueue10kShadow: emptyLimitShadow(),
    lastError: null,
    sleeves
  };
}

export async function loadP1Store(storePath = DEFAULT_STORE_PATH) {
  const parsed = await readJsonStoreSafe(storePath);
  if (!parsed) return emptyStore();
  const base = emptyStore();
  const sleeves = {};
  for (const id of P1_SLEEVES) {
    const sb = base.sleeves[id];
    const sp = parsed.sleeves?.[id] || {};
    sleeves[id] = {
      ...sb,
      ...sp,
      tranches: sb.tranches.map((t, i) => ({
        ...t,
        ...(sp.tranches?.[i] || {}),
        legs: Array.isArray(sp.tranches?.[i]?.legs) ? sp.tranches[i].legs : []
      })),
      closedLog: Array.isArray(sp.closedLog) ? sp.closedLog : [],
      dailyLog: Array.isArray(sp.dailyLog) ? sp.dailyLog : []
    };
  }
  return {
    ...base,
    ...parsed,
    limitShadow: normalizeLimitShadow(parsed.limitShadow),
    limitRepegShadow: normalizeLimitShadow(parsed.limitRepegShadow),
    limitSorRepegShadow: normalizeLimitShadow(parsed.limitSorRepegShadow),
    limitPassive5Shadow: normalizeLimitShadow(parsed.limitPassive5Shadow),
    limitQueueShadow: normalizeLimitShadow(parsed.limitQueueShadow),
    limitQueueExMexcShadow: normalizeLimitShadow(parsed.limitQueueExMexcShadow),
    limitQueue10kShadow: normalizeLimitShadow(parsed.limitQueue10kShadow),
    sleeves
  };
}

export async function saveP1Store(store, storePath = DEFAULT_STORE_PATH) {
  await writeJsonStoreAtomic(storePath, store);
}

/**
 * Pure helper: computes daily realized vol % from close array (trailing 20 returns).
 */
export function computeRv20Pct(closes = [], rvFloorPct = 1.5) {
  const rets = [];
  const start = Math.max(1, closes.length - 20);
  for (let i = start; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
  }
  if (rets.length < 10) return Math.max(rvFloorPct, 5.0);
  return Math.max(rvFloorPct, std(rets) * 100);
}

/**
 * Pure helper: computes 30d OLS beta vs BTC daily returns (bounded [0..3], default 1).
 */
export function computeBetaVsBtc(closes = [], btcCloses = []) {
  const n = Math.min(30, closes.length - 1, btcCloses.length - 1);
  if (n < 15) return 1.0;
  const xs = [], ys = [];
  for (let k = 0; k < n; k++) {
    const c0 = closes[closes.length - 1 - n + k], c1 = closes[closes.length - n + k];
    const b0 = btcCloses[btcCloses.length - 1 - n + k], b1 = btcCloses[btcCloses.length - n + k];
    if (c0 > 0 && c1 > 0 && b0 > 0 && b1 > 0) {
      xs.push(b1 / b0 - 1);
      ys.push(c1 / c0 - 1);
    }
  }
  if (xs.length < 15) return 1.0;
  const mx = mean(xs), my = mean(ys);
  let cov = 0, vx = 0;
  for (let i = 0; i < xs.length; i++) { cov += (xs[i] - mx) * (ys[i] - my); vx += (xs[i] - mx) ** 2; }
  return vx > 1e-8 ? Math.max(0, Math.min(3.0, cov / vx)) : 1.0;
}

/**
 * Pure cross-sectional ranking using EWM(hl=10d) daily CVD percentile ranks,
 * no-trade buffer hysteresis (q15 enter / q25 keep), inverse-vol x linear-rank weights,
 * peak deferral, BTC vol cap, and optional BTC beta-neutral hedge (strictly <= 1.0x gross).
 */
export function computeP1Rankings(rows = [], dayList = [], {
  topN = P1_CONFIG.topN,
  quantileFrac = P1_CONFIG.quantileFrac,
  bufferQuantileFrac = P1_CONFIG.bufferQuantileFrac,
  ewmHalfLifeDays = P1_CONFIG.ewmHalfLifeDays,
  ewmMode = P1_CONFIG.ewmMode,
  ewmMultiWeights = P1_CONFIG.ewmMultiWeights,
  signalMode = P1_CONFIG.signalMode,
  robzCap = P1_CONFIG.robzCap,
  convictionPow = P1_CONFIG.convictionPow,
  advPow = P1_CONFIG.advPow,
  rev3dWeight = P1_CONFIG.rev3dWeight,
  clvWeight = 0,
  rvFloorPct = 1.5,
  btcCloses = [],
  btcPrice = 0,
  prevLongSyms = [],
  prevShortSyms = [],
  betaHedge = true,
  retailFadeWeight = 0,
  peakDeferRatio = P1_CONFIG.peakDeferRatio,
  shortRet7Cap = null,
  shortRet7ZCap = null,
  shortDeferMode = 'replace',
  btcVolCapPct = P1_CONFIG.btcVolCapPct
} = {}) {
  const clean = rows.filter((r) => !isExcludedResMomSymbol(r.symbol) && r.price > 0 && (r.qv7Avg || 0) >= P1_CONFIG.minQuoteVol24h);
  clean.sort((a, b) => (b.qv7Avg || 0) - (a.qv7Avg || 0));
  const top = clean.slice(0, topN);
  if (top.length < 12 || dayList.length < 7) {
    return { ready: false, poolSize: top.length, longs: [], shorts: [], btcHedge: null, netBetaBefore: 0, netBetaAfter: 0, rankBySym: {}, btcVolScale: 1 };
  }

  // Build daily cross-sectional percentile ranks [0..1] AND MAD Robust-Z (±robzCap)
  const medianOf = (arr) => {
    const s = [...arr].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
  };
  const symRanksByDay = new Map(top.map((r) => [r.symbol, []]));
  const symRobZByDay = new Map(top.map((r) => [r.symbol, []]));
  const symClvRobZByDay = new Map(top.map((r) => [r.symbol, []]));
  for (const dk of dayList) {
    const vals = [];
    const clvVals = [];
    for (const r of top) {
      const v = r.dailyCvdByDay?.[dk];
      if (Number.isFinite(v)) vals.push([v, r.symbol]);
      if (clvWeight > 0) {
        const cv = r.dailyClvByDay?.[dk];
        if (Number.isFinite(cv)) clvVals.push([cv, r.symbol]);
      }
    }
    if (vals.length < 6) {
      for (const r of top) {
        symRanksByDay.get(r.symbol).push(NaN);
        symRobZByDay.get(r.symbol).push(NaN);
      }
    } else {
      vals.sort((a, b) => a[0] - b[0]);
      const rawVals = vals.map((x) => x[0]);
      const med = medianOf(rawVals);
      const mad = Math.max(1e-5, medianOf(rawVals.map((v) => Math.abs(v - med))) * 1.4826);
      const dayR = new Map();
      const dayZ = new Map();
      for (let j = 0; j < vals.length; j++) {
        dayR.set(vals[j][1], j / (vals.length - 1));
        dayZ.set(vals[j][1], Math.max(-robzCap, Math.min(robzCap, (vals[j][0] - med) / mad)));
      }
      for (const r of top) {
        symRanksByDay.get(r.symbol).push(dayR.has(r.symbol) ? dayR.get(r.symbol) : NaN);
        symRobZByDay.get(r.symbol).push(dayZ.has(r.symbol) ? dayZ.get(r.symbol) : NaN);
      }
    }
    if (clvWeight > 0) {
      if (clvVals.length < 6) {
        for (const r of top) symClvRobZByDay.get(r.symbol).push(NaN);
      } else {
        const cRaw = clvVals.map((x) => x[0]);
        const cMed = medianOf(cRaw);
        const cMad = Math.max(1e-5, medianOf(cRaw.map((v) => Math.abs(v - cMed))) * 1.4826);
        const dayCZ = new Map();
        for (const [cv, sym] of clvVals) dayCZ.set(sym, Math.max(-robzCap, Math.min(robzCap, (cv - cMed) / cMad)));
        for (const r of top) symClvRobZByDay.get(r.symbol).push(dayCZ.has(r.symbol) ? dayCZ.get(r.symbol) : NaN);
      }
    }
  }

  // Multi-scale EWM (0.25*hl3 + 0.50*hl7 + 0.25*hl21) over daily cross-sectional ranks (strictly causal)
  const calcEwm = (arr, hl) => {
    const dec = Math.exp(-Math.LN2 / Math.max(1, hl));
    let num = 0, den = 0, cnt = 0;
    for (let d = 0; d < arr.length; d++) {
      const val = arr[arr.length - 1 - d];
      if (!Number.isFinite(val)) continue;
      const w = Math.pow(dec, d);
      num += w * val;
      den += w;
      cnt++;
    }
    return { val: den > 0 ? num / den : null, cnt };
  };
  const minObs = Math.min(7, dayList.length);
  const useMulti = ewmMode === 'multi' && dayList.length >= 14 && Array.isArray(ewmMultiWeights) && ewmMultiWeights.length > 0;
  const useRobZ = signalMode === 'robz';
  const evalSeries = (arr) => {
    if (useMulti) {
      let wSum = 0, vSum = 0;
      for (const [hl, wt] of ewmMultiWeights) {
        const res = calcEwm(arr, hl);
        if (res.cnt < minObs || res.val == null) return null;
        vSum += wt * res.val;
        wSum += wt;
      }
      return wSum > 0 ? vSum / wSum : null;
    }
    const res = calcEwm(arr, ewmHalfLifeDays);
    return (res.cnt >= minObs && res.val != null) ? res.val : null;
  };
  const scored = [];
  const rankBySym = {};
  for (const r of top) {
    const pcvdRank = evalSeries(symRanksByDay.get(r.symbol));
    if (pcvdRank == null) continue;
    let sigVal = useRobZ ? (evalSeries(symRobZByDay.get(r.symbol)) ?? 0) : pcvdRank;
    if (useRobZ && clvWeight > 0) {
      const clvZ = evalSeries(symClvRobZByDay.get(r.symbol));
      if (clvZ != null) sigVal = (1 - clvWeight) * sigVal + clvWeight * clvZ;
    }
    // Optional paper-only RETAIL FADE challenger tilt (disabled on core RobZ sleeves)
    const rfAdj = (retailFadeWeight > 0 && Number.isFinite(r.lsrAccount) && r.lsrAccount > 0)
      ? Math.max(-0.35, Math.min(0.35, -Math.log(r.lsrAccount) * retailFadeWeight))
      : 0;
    const score = sigVal + rfAdj;
    const rv20Pct = computeRv20Pct(r.closes || [], rvFloorPct);
    const beta = computeBetaVsBtc(r.closes || [], btcCloses);
    const closes = r.closes || [];
    const cNow = closes.at(-1) || r.price;
    const c3d = closes.length >= 4 ? closes[closes.length - 4] : 0;
    const rev3d = (cNow > 0 && c3d > 0) ? -(cNow / c3d - 1) : 0;
    const c7d = closes.length >= 8 ? closes[closes.length - 8] : 0;
    const ret7d = (cNow > 0 && c7d > 0) ? (cNow / c7d - 1) : 0;
    const ret7Z = (rv20Pct > 0) ? (ret7d / ((rv20Pct / 100) * Math.sqrt(7))) : 0;
    const waterfallShort = (Number.isFinite(shortRet7ZCap) && ret7Z < shortRet7ZCap)
      || (Number.isFinite(shortRet7Cap) && ret7d < shortRet7Cap);
    const highs = r.highs || closes;
    const pk21 = highs.length ? Math.max(...highs.slice(-21)) : r.price;
    const huggingPeak = pk21 > 0 && r.price >= pk21 * peakDeferRatio;
    rankBySym[r.symbol] = Number(pcvdRank.toFixed(3));
    scored.push({
      symbol: r.symbol,
      price: r.price,
      qv7Avg: r.qv7Avg || 0,
      pcvdRank: Number(pcvdRank.toFixed(4)),
      rev3d,
      ret7d: Number(ret7d.toFixed(4)),
      ret7Z: Number(ret7Z.toFixed(3)),
      waterfallShort,
      rfAdj,
      score: Number(score.toFixed(4)),
      rv20Pct: Number(rv20Pct.toFixed(2)),
      beta: Number(beta.toFixed(3)),
      lsrAccount: r.lsrAccount ?? null,
      huggingPeak,
      source: r.source || 'auto'
    });
  }

  if (scored.length < 10) {
    return { ready: false, poolSize: scored.length, longs: [], shorts: [], btcHedge: null, netBetaBefore: 0, netBetaAfter: 0, rankBySym, btcVolScale: 1 };
  }

  // Optional REV_3D pullback/pop timing rank blend (cross-sectional percentile ranks inside pool)
  if (rev3dWeight > 0) {
    const ordP = scored.map((x, idx) => [x.pcvdRank, idx]).sort((a, b) => a[0] - b[0]);
    const ordR = scored.map((x, idx) => [x.rev3d, idx]).sort((a, b) => a[0] - b[0]);
    const pPct = new Float64Array(scored.length);
    const rPct = new Float64Array(scored.length);
    for (let j = 0; j < ordP.length; j++) {
      pPct[ordP[j][1]] = j / (ordP.length - 1);
      rPct[ordR[j][1]] = j / (ordR.length - 1);
    }
    for (let i = 0; i < scored.length; i++) {
      scored[i].score = Number(((1 - rev3dWeight) * pPct[i] + rev3dWeight * rPct[i] + scored[i].rfAdj).toFixed(4));
    }
  }

  scored.sort((a, b) => a.score - b.score);
  const k = Math.max(2, Math.floor(scored.length * quantileFrac));
  const btcRv = btcCloses.length >= 12 ? computeRv20Pct(btcCloses) : btcVolCapPct;
  const btcVolScale = Math.min(1.0, btcVolCapPct / Math.max(1.5, btcRv));

  // No-trade buffer hysteresis: keep prior expiring-slot legs still inside top/bot bufferQuantileFrac
  const shortEligible = (x) => !x.huggingPeak && (shortDeferMode === 'cash' || !x.waterfallShort);
  let shortCands, longCands;
  if (bufferQuantileFrac && (prevLongSyms.length || prevShortSyms.length)) {
    const bufK = Math.max(k + 1, Math.floor(scored.length * bufferQuantileFrac));
    const prevS = new Set(prevShortSyms);
    const prevL = new Set(prevLongSyms);
    const keptS = scored.filter((x, idx) => prevS.has(x.symbol) && idx < bufK && shortEligible(x));
    const rev = [...scored].reverse();
    const keptL = rev.filter((x, idx) => prevL.has(x.symbol) && idx < bufK);
    const kSSet = new Set(keptS.map((x) => x.symbol));
    const kLSet = new Set(keptL.map((x) => x.symbol));
    shortCands = [...keptS, ...scored.filter((x) => !kSSet.has(x.symbol) && shortEligible(x)).slice(0, Math.max(0, k - keptS.length))].slice(0, k);
    longCands = [...keptL, ...rev.filter((x) => !kLSet.has(x.symbol)).slice(0, Math.max(0, k - keptL.length))].slice(0, k);
    shortCands.sort((a, b) => a.score - b.score);
    longCands.sort((a, b) => b.score - a.score);
  } else {
    shortCands = scored.filter(shortEligible).slice(0, k);
    longCands = [...scored].reverse().slice(0, k);
  }

  // Assign Inverse-Vol (1/rv20) x conviction (sqrt(|robz|) for RobZ, else linear rank) x Capacity-Aware (adv^0.25)
  const assign = (list, sideSign) => {
    if (!list.length) return [];
    const raws = list.map((x, idx) => {
      const conv = (useRobZ && Number.isFinite(convictionPow))
        ? (convictionPow === 0 ? 1 : Math.pow(Math.max(0.1, Math.abs(x.score)), convictionPow))
        : (list.length - idx);
      return conv * (1 / Math.max(1.5, x.rv20Pct)) * Math.pow(Math.max(5e6, x.qv7Avg || 5e6) / 1e7, advPow);
    });
    const total = raws.reduce((a, b) => a + b, 0);
    return list.map((x, idx) => ({
      ...x,
      side: sideSign > 0 ? 'LONG' : 'SHORT',
      sideWeight: sideSign * (0.5 * btcVolScale) * (raws[idx] / total)
    }));
  };

  let shorts = assign(shortCands, -1);
  let deferredWaterfallShorts = [];
  if (Number.isFinite(shortRet7Cap) || Number.isFinite(shortRet7ZCap)) {
    if (shortDeferMode === 'cash') {
      deferredWaterfallShorts = shorts.filter((x) => x.waterfallShort).map((x) => x.symbol);
      shorts = shorts.filter((x) => !x.waterfallShort);
    } else {
      deferredWaterfallShorts = scored.filter((x) => !x.huggingPeak && x.waterfallShort).slice(0, k).map((x) => x.symbol);
    }
  }
  let longs = assign(longCands, 1);
  const netBetaBefore = [...longs, ...shorts].reduce((s, x) => s + x.sideWeight * x.beta, 0);
  let netBetaAfter = netBetaBefore;
  let btcHedge = null;

  // Optional BTC beta-neutral hedge leg (capped at ±25%, rescaled so total gross <= btcVolScale <= 1.0x)
  const resolvedBtcPrice = btcPrice > 0 ? btcPrice : (btcCloses.at(-1) || 0);
  if (betaHedge && resolvedBtcPrice > 0) {
    const rawHedgeW = Math.max(-P1_CONFIG.betaHedgeMaxFrac, Math.min(P1_CONFIG.betaHedgeMaxFrac, -netBetaBefore));
    if (Math.abs(rawHedgeW) > 0.01) {
      const gNow = [...longs, ...shorts].reduce((s, x) => s + Math.abs(x.sideWeight), 0) + Math.abs(rawHedgeW);
      const sc = gNow > btcVolScale ? btcVolScale / gNow : 1;
      longs = longs.map((x) => ({ ...x, sideWeight: x.sideWeight * sc }));
      shorts = shorts.map((x) => ({ ...x, sideWeight: x.sideWeight * sc }));
      const hedgeW = rawHedgeW * sc;
      btcHedge = {
        symbol: 'BTCUSDT',
        price: resolvedBtcPrice,
        pcvdRank: null,
        score: 0,
        rv20Pct: Number(btcRv.toFixed(2)),
        beta: 1.0,
        lsrAccount: null,
        huggingPeak: false,
        source: 'gate',
        side: hedgeW > 0 ? 'LONG' : 'SHORT',
        sideWeight: hedgeW,
        isBetaHedge: true
      };
      netBetaAfter = [...longs, ...shorts].reduce((s, x) => s + x.sideWeight * x.beta, 0) + hedgeW;
    }
  }

  return {
    ready: true,
    poolSize: scored.length,
    btcVolScale: Number(btcVolScale.toFixed(3)),
    netBetaBefore: Number(netBetaBefore.toFixed(3)),
    netBetaAfter: Number(netBetaAfter.toFixed(3)),
    shorts,
    longs,
    btcHedge,
    deferredWaterfallShorts,
    rankBySym
  };
}

/**
 * Pure helper: sums settled funding rates per completed UTC day (`YYYY-MM-DD`).
 * Strictly ignores entries after `maxDayMs + DAY_MS - 1` (zero partial-day/lookahead leakage).
 */
export function aggregateFundingDailySums(entries = [], { maxDayMs = Infinity } = {}) {
  const maxTs = Number.isFinite(maxDayMs) ? maxDayMs + DAY_MS - 1 : Infinity;
  const out = {};
  const seen = new Set();
  for (const e of entries) {
    const tsMs = Number(e?.tsMs);
    const rate = Number(e?.rate);
    if (!Number.isFinite(tsMs) || !Number.isFinite(rate) || tsMs > maxTs) continue;
    // Deduplicate overlapping pagination timestamps (1m bucket)
    const bucket = Math.round(tsMs / 60_000);
    if (seen.has(bucket)) continue;
    seen.add(bucket);
    const dk = dayKey(tsMs);
    out[dk] = (out[dk] || 0) + rate;
  }
  return out;
}

/**
 * Pure cross-sectional `CARRY_ACCEL` ranking (`-(mean(last S days) - mean(last L days))` daily settled funding sum).
 * Validated in Phases 39–42 (`mega_7y`: SR 1.25, 25/25 cells pos, 6/6 disjoint halves pos; `164d` 1m bookDepth: +0.35..+0.37 SR lift).
 * Strictly `<= 1.0x` gross exposure, MAD Robust-Z (±4.0), `1/rv20(floor 3%) * adv^0.25`, zero beta hedge.
 */
export function computeCarryAccelRanking(rows = [], dayList = [], {
  topN = P1_CONFIG.topN,
  quantileFrac = P1_CONFIG.quantileFrac,
  bufferQuantileFrac = 0,
  prevLongSyms = [],
  prevShortSyms = [],
  shortRet7Cap = null,
  shortRet7ZCap = null,
  shortDeferMode = 'replace',
  shortWindow = 1,
  longWindow = 45,
  minLongObs = 20,
  robzCap = P1_CONFIG.robzCap,
  rvFloorPct = 3.0,
  advPow = P1_CONFIG.advPow,
  btcCloses = [],
  btcVolCapPct = P1_CONFIG.btcVolCapPct
} = {}) {
  const clean = rows.filter((r) => !isExcludedResMomSymbol(r.symbol) && r.price > 0 && (r.qv7Avg || 0) >= P1_CONFIG.minQuoteVol24h);
  clean.sort((a, b) => (b.qv7Avg || 0) - (a.qv7Avg || 0));
  const top = clean.slice(0, topN);
  if (top.length < 12 || dayList.length < Math.max(shortWindow, minLongObs)) {
    return { ready: false, poolSize: top.length, longs: [], shorts: [], btcHedge: null, netBetaBefore: 0, netBetaAfter: 0, rankBySym: {}, btcVolScale: 1 };
  }
  const shortDays = dayList.slice(-Math.max(1, shortWindow));
  const longDays = dayList.slice(-Math.max(1, longWindow));
  const minShortObs = Math.min(2, shortWindow);
  const scored = [];
  for (const r of top) {
    const fm = r.dailyFundByDay || {};
    let sSum = 0, sCnt = 0, lSum = 0, lCnt = 0;
    for (const dk of shortDays) { const v = fm[dk]; if (Number.isFinite(v)) { sSum += v; sCnt++; } }
    for (const dk of longDays) { const v = fm[dk]; if (Number.isFinite(v)) { lSum += v; lCnt++; } }
    if (sCnt < minShortObs || lCnt < minLongObs) continue;
    const val = -((sSum / sCnt) - (lSum / lCnt));
    const rv20Pct = computeRv20Pct(r.closes || [], rvFloorPct);
    const beta = computeBetaVsBtc(r.closes || [], btcCloses);
    const closes = r.closes || [];
    const cNow = closes.at(-1) || r.price;
    const c7d = closes.length >= 8 ? closes[closes.length - 8] : 0;
    const ret7d = (cNow > 0 && c7d > 0) ? (cNow / c7d - 1) : 0;
    const ret7Z = (rv20Pct > 0) ? (ret7d / ((rv20Pct / 100) * Math.sqrt(7))) : 0;
    const waterfallShort = (Number.isFinite(shortRet7ZCap) && ret7Z < shortRet7ZCap)
      || (Number.isFinite(shortRet7Cap) && ret7d < shortRet7Cap);
    scored.push({
      symbol: r.symbol,
      price: r.price,
      qv7Avg: r.qv7Avg || 0,
      rawVal: val,
      pcvdRank: null,
      ret7d: Number(ret7d.toFixed(4)),
      ret7Z: Number(ret7Z.toFixed(3)),
      waterfallShort,
      rv20Pct: Number(rv20Pct.toFixed(2)),
      beta: Number(beta.toFixed(3)),
      lsrAccount: r.lsrAccount ?? null,
      huggingPeak: false,
      source: r.source || 'auto'
    });
  }
  if (scored.length < 12) {
    return { ready: false, poolSize: scored.length, longs: [], shorts: [], btcHedge: null, netBetaBefore: 0, netBetaAfter: 0, rankBySym: {}, btcVolScale: 1 };
  }
  const medianOf = (arr) => {
    const s = [...arr].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
  };
  const rawVals = scored.map((x) => x.rawVal);
  const med = medianOf(rawVals);
  const mad = Math.max(1e-7, medianOf(rawVals.map((v) => Math.abs(v - med))) * 1.4826);
  for (const x of scored) {
    x.score = Number(Math.max(-robzCap, Math.min(robzCap, (x.rawVal - med) / mad)).toFixed(4));
  }
  scored.sort((a, b) => a.score - b.score);
  const k = Math.max(2, Math.floor(scored.length * quantileFrac));
  const btcRv = btcCloses.length >= 12 ? computeRv20Pct(btcCloses) : btcVolCapPct;
  const btcVolScale = Math.min(1.0, btcVolCapPct / Math.max(1.5, btcRv));
  const shortEligible = (x) => shortDeferMode === 'cash' || !x.waterfallShort;
  let shortCands, longCands;
  if (bufferQuantileFrac > 0 && (prevLongSyms.length || prevShortSyms.length)) {
    const bufK = Math.max(k + 1, Math.floor(scored.length * bufferQuantileFrac));
    const prevS = new Set(prevShortSyms), prevL = new Set(prevLongSyms);
    const keptS = scored.filter((x, idx) => prevS.has(x.symbol) && idx < bufK && shortEligible(x));
    const rev = [...scored].reverse();
    const keptL = rev.filter((x, idx) => prevL.has(x.symbol) && idx < bufK);
    const kSSet = new Set(keptS.map((x) => x.symbol)), kLSet = new Set(keptL.map((x) => x.symbol));
    shortCands = [...keptS, ...scored.filter((x) => !kSSet.has(x.symbol) && shortEligible(x)).slice(0, Math.max(0, k - keptS.length))].slice(0, k);
    longCands = [...keptL, ...rev.filter((x) => !kLSet.has(x.symbol)).slice(0, Math.max(0, k - keptL.length))].slice(0, k);
    shortCands.sort((a, b) => a.score - b.score);
    longCands.sort((a, b) => b.score - a.score);
  } else {
    shortCands = scored.filter(shortEligible).slice(0, k);
    longCands = [...scored].reverse().slice(0, k);
  }
  const assign = (list, sideSign) => {
    const raws = list.map((x) => (1 / Math.max(rvFloorPct, x.rv20Pct)) * Math.pow(Math.max(5e6, x.qv7Avg || 5e6) / 1e7, advPow));
    const total = raws.reduce((a, b) => a + b, 0);
    return list.map((x, idx) => ({
      ...x,
      side: sideSign > 0 ? 'LONG' : 'SHORT',
      sideWeight: sideSign * (0.5 * btcVolScale) * (raws[idx] / total)
    }));
  };
  let shorts = assign(shortCands, -1);
  let deferredWaterfallShorts = [];
  if (Number.isFinite(shortRet7Cap) || Number.isFinite(shortRet7ZCap)) {
    if (shortDeferMode === 'cash') {
      deferredWaterfallShorts = shorts.filter((x) => x.waterfallShort).map((x) => x.symbol);
      shorts = shorts.filter((x) => !x.waterfallShort);
    } else {
      deferredWaterfallShorts = scored.filter((x) => x.waterfallShort).slice(0, k).map((x) => x.symbol);
    }
  }
  const longs = assign(longCands, 1);
  const netBeta = [...longs, ...shorts].reduce((s, x) => s + x.sideWeight * x.beta, 0);
  return {
    ready: true,
    poolSize: scored.length,
    btcVolScale: Number(btcVolScale.toFixed(3)),
    netBetaBefore: Number(netBeta.toFixed(3)),
    netBetaAfter: Number(netBeta.toFixed(3)),
    shorts,
    longs,
    btcHedge: null,
    deferredWaterfallShorts,
    rankBySym: {}
  };
}

/**
 * Pure daily tranche rotation + early chop cut + exact 7bp turnover charge.
 */
export function stepP1Daily(sleeve, ranking, {
  dayMs,
  closePricesBySym = {},
  nowMs = Date.now(),
  shortSlPct = null,
  shortTpPct = null,
  longCloseSlPct = null,
  minDeltaW = null
} = {}) {
  if (!ranking?.ready) return { rotated: false, reason: 'NOT_READY' };
  if (sleeve.lastCloseDayMs && dayMs <= sleeve.lastCloseDayMs) {
    return { rotated: false, reason: 'ALREADY_ROTATED' };
  }

  const slMeta = P1_SLEEVE_META[sleeve.id] || {};
  const effShortSlPct = shortSlPct ?? slMeta.shortSlPct ?? P1_CONFIG.shortSlPct;
  const effShortTpPct = shortTpPct ?? slMeta.shortTpPct ?? 0;
  const effShortTpRvMult = slMeta.shortTpRvMult ?? 0;
  const effShortTpMinPct = slMeta.shortTpMinPct ?? 15;
  const effShortTpMaxPct = slMeta.shortTpMaxPct ?? 55;
  const effLongCloseSlPct = longCloseSlPct ?? slMeta.longCloseSlPct ?? 0;
  const effMinDeltaW = minDeltaW ?? slMeta.minDeltaW ?? 0;
  const disableChop = Boolean(slMeta.disableChopExit);

  const trCount = sleeve.tranches.length;
  const slot = Math.floor(dayMs / DAY_MS) % trCount;
  const tr = sleeve.tranches[slot];
  const prevW = new Map();
  let realizedDelta = 0;

  // 1. Early chop-decay & daily-close long collapse guard (`SL-50%C`) on OTHER active tranches
  let chopExits = 0;
  for (const ot of sleeve.tranches) {
    if (!ot.active || ot.id === slot) continue;
    for (const leg of ot.legs) {
      if (leg.stopped) continue;
      const px = closePricesBySym[leg.symbol] || leg.livePrice || leg.entryPrice;
      if (!(px > 0)) continue;
      const uRet = leg.side === 'LONG' ? (px / leg.entryPrice - 1) : (1 - px / leg.entryPrice);
      const longCollapse = effLongCloseSlPct > 0 && leg.side === 'LONG' && px <= leg.entryPrice * (1 - effLongCloseSlPct / 100);
      const rk = ranking.rankBySym?.[leg.symbol];
      const decayed = !disableChop && !longCollapse && Number.isFinite(rk) && uRet < -0.01 && ((leg.side === 'LONG' && rk < 0.50) || (leg.side === 'SHORT' && rk > 0.50));
      if (longCollapse || decayed) {
        const pnl = leg.notionalUsd * uRet;
        const fee = leg.notionalUsd * (P1_CONFIG.oneWayBps / 10_000);
        realizedDelta += pnl - fee;
        sleeve.totalFeesUsd += fee;
        sleeve.realizedPriceUsd += pnl - fee;
        if (decayed) { sleeve.chopExitCount = (sleeve.chopExitCount || 0) + 1; chopExits++; }
        if (longCollapse) { sleeve.longSlCount = (sleeve.longSlCount || 0) + 1; }
        leg.stopped = true;
        sleeve.closedLog.unshift({
          id: `${sleeve.id}-${leg.symbol}-${dayMs}-${longCollapse ? 'LSL' : 'C'}`,
          trancheId: ot.id,
          symbol: leg.symbol,
          side: leg.side,
          source: leg.source || 'auto',
          entryPrice: leg.entryPrice,
          exitPrice: px,
          entryTime: leg.openedAt,
          exitTime: new Date(nowMs).toISOString(),
          exitReason: longCollapse ? `SL-${effLongCloseSlPct}%C` : 'CHOP_EXIT',
          pcvdRank: leg.pcvdRank ?? null,
          rv20Pct: leg.rv20Pct ?? null,
          beta: leg.beta ?? 1.0,
          lsrAccount: leg.lsrAccount ?? null,
          notionalUsd: leg.notionalUsd ?? null,
          isBetaHedge: Boolean(leg.isBetaHedge),
          pricePnlUsd: Number((pnl - fee).toFixed(2)),
          fundingPnlUsd: Number((leg.fundEarnedUsd || 0).toFixed(2)),
          netPnlUsd: Number((pnl - fee + (leg.fundEarnedUsd || 0)).toFixed(2)),
          netPnlPct: Number(((uRet - P1_CONFIG.oneWayBps / 10_000) * 100).toFixed(2))
        });
      }
    }
  }

  // 2. Close expiring slot tranche
  if (tr.active) {
    for (const leg of tr.legs) {
      if (leg.stopped) continue;
      const px = closePricesBySym[leg.symbol] || leg.livePrice || leg.entryPrice;
      const ret = leg.side === 'LONG' ? (px / leg.entryPrice - 1) : (1 - px / leg.entryPrice);
      const pnl = leg.notionalUsd * ret;
      prevW.set(leg.symbol, (prevW.get(leg.symbol) || 0) + (leg.side === 'LONG' ? 1 : -1) * leg.notionalUsd);
      realizedDelta += pnl;
      sleeve.realizedPriceUsd += pnl;
      sleeve.closedLog.unshift({
        id: `${sleeve.id}-${leg.symbol}-${dayMs}`,
        trancheId: slot,
        symbol: leg.symbol,
        side: leg.side,
        source: leg.source || 'auto',
        entryPrice: leg.entryPrice,
        exitPrice: px,
        entryTime: leg.openedAt,
        exitTime: new Date(nowMs).toISOString(),
        exitReason: trCount === 3 ? 'ROTATE_3D' : 'ROTATE_7D',
        pcvdRank: leg.pcvdRank ?? null,
        rv20Pct: leg.rv20Pct ?? null,
        beta: leg.beta ?? 1.0,
        lsrAccount: leg.lsrAccount ?? null,
        notionalUsd: leg.notionalUsd ?? null,
        isBetaHedge: Boolean(leg.isBetaHedge),
        pricePnlUsd: Number(pnl.toFixed(2)),
        fundingPnlUsd: Number((leg.fundEarnedUsd || 0).toFixed(2)),
        netPnlUsd: Number((pnl + (leg.fundEarnedUsd || 0)).toFixed(2)),
        netPnlPct: Number((ret * 100).toFixed(2))
      });
    }
  }

  const slotCapital = (sleeve.equity + realizedDelta) / trCount;
  const newLegs = [];
  const newW = new Map();
  const minDeltaUsd = effMinDeltaW > 0 ? effMinDeltaW * Math.max(0, sleeve.equity + realizedDelta) : 0;
  const pickList = [...ranking.longs, ...ranking.shorts, ...(ranking.btcHedge ? [ranking.btcHedge] : [])];
  for (const x of pickList) {
    const entryPrice = closePricesBySym[x.symbol] || x.price;
    if (!(entryPrice > 0)) continue;
    let notionalUsd = Math.abs(x.sideWeight) * slotCapital;
    if (notionalUsd < 1) continue;
    if (minDeltaUsd > 0) {
      const prevSigned = prevW.get(x.symbol) || 0;
      const sameSide = (x.side === 'LONG' && prevSigned > 0) || (x.side === 'SHORT' && prevSigned < 0);
      if (sameSide && Math.abs(notionalUsd - Math.abs(prevSigned)) < minDeltaUsd) {
        notionalUsd = Math.abs(prevSigned);
      }
    }
    const signed = x.side === 'LONG' ? notionalUsd : -notionalUsd;
    newW.set(x.symbol, (newW.get(x.symbol) || 0) + signed);
    const legTpPct = effShortTpRvMult > 0
      ? Math.max(effShortTpMinPct, Math.min(effShortTpMaxPct, (x.rv20Pct || 3.0) * effShortTpRvMult))
      : effShortTpPct;
    newLegs.push({
      symbol: x.symbol,
      side: x.side,
      weight: Number((x.sideWeight / trCount).toFixed(5)),
      entryPrice,
      livePrice: entryPrice,
      stopPrice: (!x.isBetaHedge && x.side === 'SHORT') ? Number((entryPrice * (1 + effShortSlPct / 100)).toPrecision(6)) : 0,
      tpPrice: (!x.isBetaHedge && x.side === 'SHORT' && legTpPct > 0) ? Number((entryPrice * (1 - legTpPct / 100)).toPrecision(6)) : 0,
      tpPct: (!x.isBetaHedge && x.side === 'SHORT' && legTpPct > 0) ? Number(legTpPct.toFixed(1)) : 0,
      pcvdRank: x.pcvdRank,
      rv20Pct: x.rv20Pct,
      beta: x.beta ?? 1.0,
      isBetaHedge: Boolean(x.isBetaHedge),
      lsrAccount: x.lsrAccount,
      lastFundRate: 0,
      nextFundingTime: 0,
      notionalUsd: Number(notionalUsd.toFixed(2)),
      fundEarnedUsd: 0,
      openedAt: new Date(nowMs).toISOString(),
      source: x.source || 'auto',
      stopped: false
    });
  }

  let turnoverUsd = 0;
  for (const sy of new Set([...prevW.keys(), ...newW.keys()])) {
    turnoverUsd += Math.abs((newW.get(sy) || 0) - (prevW.get(sy) || 0));
  }
  const feeUsd = turnoverUsd * (P1_CONFIG.oneWayBps / 10_000);
  sleeve.totalFeesUsd += feeUsd;
  sleeve.realizedPriceUsd -= feeUsd;
  sleeve.equity = Number((sleeve.equity + realizedDelta - feeUsd).toFixed(2));
  sleeve.lastCloseDayMs = dayMs;
  sleeve.lastBtcVolScale = ranking.btcVolScale;
  sleeve.lastNetBeta = ranking.netBetaAfter ?? 0;
  sleeve.rebalanceCount += 1;

  tr.active = true;
  tr.openedDayMs = dayMs;
  tr.legs = newLegs;

  if (sleeve.closedLog.length > 400) sleeve.closedLog = sleeve.closedLog.slice(0, 400);
  sleeve.dailyLog.unshift({ day: dayKey(dayMs), equity: sleeve.equity, slot, feeUsd: Number(feeUsd.toFixed(2)), chopExits, btcVolScale: ranking.btcVolScale });
  if (sleeve.dailyLog.length > 180) sleeve.dailyLog = sleeve.dailyLog.slice(0, 180);

  return { rotated: true, trancheId: slot, feeUsd: Number(feeUsd.toFixed(2)), legs: newLegs.length, chopExits };
}

/**
 * Marks open legs with live prices, settles exact funding rollovers (1h/4h/8h safe),
 * and enforces the +60% short-leg catastrophe stop.
 */
export function markP1Live(sleeve, liveBySym = {}, { nowMs = Date.now(), liveByVenue = null } = {}) {
  let slHits = 0;
  for (const tr of sleeve.tranches) {
    if (!tr.active) continue;
    for (const leg of tr.legs) {
      if (leg.stopped) continue;
      // Pin strictly to entry venue first to avoid cross-venue MTM dislocation (e.g. INITUSDT/ANTUSDT OKX vs Gate)
      const venueRow = liveByVenue?.[leg.symbol]?.[leg.source];
      const hasVenueQuote = Boolean(venueRow && venueRow.price > 0);
      const row = hasVenueQuote ? venueRow : liveBySym[leg.symbol];
      if (!row || !(row.price > 0)) continue;
      // Guard: never trigger SL/TP or poison MTM on a sudden >35% cross-venue fallback mismatch
      const fallbackMismatch = !hasVenueQuote
        && leg.source && leg.source !== 'auto'
        && row.source && row.source !== leg.source
        && leg.livePrice > 0
        && (row.price < leg.livePrice * 0.65 || row.price > leg.livePrice * 1.35);
      if (fallbackMismatch) continue;
      leg.livePrice = row.price;

      // Exact funding settlement rollover (no double-count when nextFundingTime unchanged)
      if (row.nextFundingTime > 0 && leg.nextFundingTime > 0 && row.nextFundingTime > leg.nextFundingTime) {
        const rate = Number.isFinite(leg.lastFundRate) ? leg.lastFundRate : 0;
        const flow = (leg.side === 'LONG' ? -1 : 1) * leg.notionalUsd * rate;
        leg.fundEarnedUsd = Number(((leg.fundEarnedUsd || 0) + flow).toFixed(4));
        sleeve.realizedFundingUsd += flow;
        if (leg.side === 'LONG') sleeve.longFundingUsd += flow;
        else sleeve.shortFundingUsd += flow;
        sleeve.equity = Number((sleeve.equity + flow).toFixed(2));
      }
      if (Number.isFinite(row.fundingRate)) leg.lastFundRate = row.fundingRate;
      if (row.nextFundingTime > 0) leg.nextFundingTime = row.nextFundingTime;

      // Short-leg catastrophe SL (+60% above entry)
      if (leg.side === 'SHORT' && leg.stopPrice > 0 && row.price >= leg.stopPrice) {
        const ret = 1 - row.price / leg.entryPrice;
        const pnl = Math.max(-leg.notionalUsd, leg.notionalUsd * ret);
        const fee = leg.notionalUsd * (P1_CONFIG.oneWayBps / 10_000);
        sleeve.realizedPriceUsd += pnl - fee;
        sleeve.totalFeesUsd += fee;
        sleeve.equity = Number((sleeve.equity + pnl - fee).toFixed(2));
        sleeve.shortSlCount += 1;
        slHits++;
        leg.stopped = true;
        sleeve.closedLog.unshift({
          id: `${sleeve.id}-${leg.symbol}-${nowMs}-SL`,
          trancheId: tr.id,
          symbol: leg.symbol,
          side: 'SHORT',
          source: leg.source || 'auto',
          entryPrice: leg.entryPrice,
          exitPrice: row.price,
          entryTime: leg.openedAt,
          exitTime: new Date(nowMs).toISOString(),
          exitReason: `SL+${P1_SLEEVE_META[sleeve.id]?.shortSlPct ?? P1_CONFIG.shortSlPct}%`,
          pcvdRank: leg.pcvdRank ?? null,
          rv20Pct: leg.rv20Pct ?? null,
          beta: leg.beta ?? 1.0,
          lsrAccount: leg.lsrAccount ?? null,
          notionalUsd: leg.notionalUsd ?? null,
          isBetaHedge: Boolean(leg.isBetaHedge),
          pricePnlUsd: Number((pnl - fee).toFixed(2)),
          fundingPnlUsd: Number((leg.fundEarnedUsd || 0).toFixed(2)),
          netPnlUsd: Number((pnl - fee + (leg.fundEarnedUsd || 0)).toFixed(2)),
          netPnlPct: Number(((ret - P1_CONFIG.oneWayBps / 10_000) * 100).toFixed(2))
        });
      } else if (leg.side === 'SHORT' && leg.tpPrice > 0 && row.price <= leg.tpPrice) {
        // Resting limit buy-to-cover TP (Phase 50B–50D): fills at exact limit tpPrice, conservative 7bp exit fee
        const fillPx = leg.tpPrice;
        const ret = 1 - fillPx / leg.entryPrice;
        const pnl = leg.notionalUsd * ret;
        const fee = leg.notionalUsd * (P1_CONFIG.oneWayBps / 10_000);
        sleeve.realizedPriceUsd += pnl - fee;
        sleeve.totalFeesUsd += fee;
        sleeve.equity = Number((sleeve.equity + pnl - fee).toFixed(2));
        sleeve.shortTpCount = (sleeve.shortTpCount || 0) + 1;
        leg.stopped = true;
        sleeve.closedLog.unshift({
          id: `${sleeve.id}-${leg.symbol}-${nowMs}-TP`,
          trancheId: tr.id,
          symbol: leg.symbol,
          side: 'SHORT',
          source: leg.source || 'auto',
          entryPrice: leg.entryPrice,
          exitPrice: fillPx,
          entryTime: leg.openedAt,
          exitTime: new Date(nowMs).toISOString(),
          exitReason: `TP-${leg.tpPct || P1_SLEEVE_META[sleeve.id]?.shortTpPct || 35}%`,
          pcvdRank: leg.pcvdRank ?? null,
          rv20Pct: leg.rv20Pct ?? null,
          beta: leg.beta ?? 1.0,
          lsrAccount: leg.lsrAccount ?? null,
          notionalUsd: leg.notionalUsd ?? null,
          isBetaHedge: Boolean(leg.isBetaHedge),
          pricePnlUsd: Number((pnl - fee).toFixed(2)),
          fundingPnlUsd: Number((leg.fundEarnedUsd || 0).toFixed(2)),
          netPnlUsd: Number((pnl - fee + (leg.fundEarnedUsd || 0)).toFixed(2)),
          netPnlPct: Number(((ret - P1_CONFIG.oneWayBps / 10_000) * 100).toFixed(2))
        });
      }
    }
  }
  return { slHits };
}

const WICK_TP_SLEEVES = ['P1_CLV_7T_V4', 'P1_FAST_3T_V4', 'P1_CLV_7T_V5', 'P1_FAST_3T_V5'];
const WICK_CHECK_INTERVAL_MS = 5 * 60_000;

/**
 * Pure, causal, same-venue 1m-wick SL-first TP/SL parity check (Phase 53).
 * Catches resting V4/V5 limit buy-to-cover TP hits AND short catastrophe SL hits
 * that occurred between quote polls. Strictly evaluates completed 1m bars opened
 * at or after entry (`ts >= openedMs && ts + 60_000 <= nowMs`) and deduplicates via
 * `leg.lastWickCheckMs`. SL is checked strictly before TP on the same bar (gap-aware).
 */
export function applyP1WickCandles(sleeve, candlesByVenue = {}, {
  nowMs = Date.now(),
  includeOpenBar = false
} = {}) {
  let tpHits = 0;
  let slHits = 0;
  let checkedBars = 0;
  if (!sleeve?.tranches) return { tpHits, slHits, checkedBars };
  const slPctLabel = P1_SLEEVE_META[sleeve.id]?.shortSlPct ?? P1_CONFIG.shortSlPct;

  for (const tr of sleeve.tranches) {
    if (!tr.active) continue;
    for (const leg of tr.legs) {
      if (leg.stopped || leg.side !== 'SHORT') continue;
      if (!(leg.stopPrice > 0) && !(leg.tpPrice > 0)) continue;
      const key = `${leg.source || 'auto'}:${leg.symbol}`;
      const rawBars = candlesByVenue?.[key];
      if (!Array.isArray(rawBars) || !rawBars.length) continue;

      const openedMs = leg.openedAt ? Date.parse(leg.openedAt) : 0;
      const minTs = Math.max(Number.isFinite(openedMs) ? openedMs : 0, (leg.lastWickCheckMs || 0) + 1);
      const maxTs = includeOpenBar ? nowMs : (nowMs - 60_000);
      const bars = rawBars
        .map((b) => ({
          ts: Number(b?.ts ?? b?.time ?? 0),
          o: Number(b?.o ?? b?.open ?? 0),
          h: Number(b?.h ?? b?.high ?? 0),
          l: Number(b?.l ?? b?.low ?? 0),
          c: Number(b?.c ?? b?.close ?? 0)
        }))
        .filter((b) => b.ts >= minTs && b.ts <= maxTs && b.o > 0 && b.h >= b.l && b.l > 0)
        .sort((a, b) => a.ts - b.ts);

      for (const b of bars) {
        // Basic OHLC sanity check (rejects garbled cross-symbol spikes, never masks real 2x stops)
        if (leg.entryPrice > 0 && (b.o > leg.entryPrice * 5 || b.o < leg.entryPrice * 0.1)) continue;
        checkedBars++;

        if (leg.stopPrice > 0 && b.h >= leg.stopPrice) {
          const fillPx = Math.max(leg.stopPrice, b.o);
          const ret = 1 - fillPx / leg.entryPrice;
          const pnl = Math.max(-leg.notionalUsd, leg.notionalUsd * ret);
          const fee = leg.notionalUsd * (P1_CONFIG.oneWayBps / 10_000);
          sleeve.realizedPriceUsd += pnl - fee;
          sleeve.totalFeesUsd += fee;
          sleeve.equity = Number((sleeve.equity + pnl - fee).toFixed(2));
          sleeve.shortSlCount += 1;
          slHits++;
          leg.stopped = true;
          leg.lastWickCheckMs = b.ts;
          sleeve.closedLog.unshift({
            id: `${sleeve.id}-${leg.symbol}-${b.ts}-SL1M`,
            trancheId: tr.id,
            symbol: leg.symbol,
            side: 'SHORT',
            source: leg.source || 'auto',
            entryPrice: leg.entryPrice,
            exitPrice: fillPx,
            entryTime: leg.openedAt,
            exitTime: new Date(b.ts + 60_000).toISOString(),
            exitReason: `SL+${slPctLabel}%`,
            fillMode: '1m_wick',
            wickBarTs: b.ts,
            pcvdRank: leg.pcvdRank ?? null,
            rv20Pct: leg.rv20Pct ?? null,
            beta: leg.beta ?? 1.0,
            lsrAccount: leg.lsrAccount ?? null,
            notionalUsd: leg.notionalUsd ?? null,
            isBetaHedge: Boolean(leg.isBetaHedge),
            pricePnlUsd: Number((pnl - fee).toFixed(2)),
            fundingPnlUsd: Number((leg.fundEarnedUsd || 0).toFixed(2)),
            netPnlUsd: Number((pnl - fee + (leg.fundEarnedUsd || 0)).toFixed(2)),
            netPnlPct: Number(((ret - P1_CONFIG.oneWayBps / 10_000) * 100).toFixed(2))
          });
          break;
        }
        if (leg.tpPrice > 0 && b.l <= leg.tpPrice) {
          const fillPx = leg.tpPrice;
          const ret = 1 - fillPx / leg.entryPrice;
          const pnl = leg.notionalUsd * ret;
          const fee = leg.notionalUsd * (P1_CONFIG.oneWayBps / 10_000);
          sleeve.realizedPriceUsd += pnl - fee;
          sleeve.totalFeesUsd += fee;
          sleeve.equity = Number((sleeve.equity + pnl - fee).toFixed(2));
          sleeve.shortTpCount = (sleeve.shortTpCount || 0) + 1;
          tpHits++;
          leg.stopped = true;
          leg.lastWickCheckMs = b.ts;
          sleeve.closedLog.unshift({
            id: `${sleeve.id}-${leg.symbol}-${b.ts}-TP1M`,
            trancheId: tr.id,
            symbol: leg.symbol,
            side: 'SHORT',
            source: leg.source || 'auto',
            entryPrice: leg.entryPrice,
            exitPrice: fillPx,
            entryTime: leg.openedAt,
            exitTime: new Date(b.ts + 60_000).toISOString(),
            exitReason: `TP-${leg.tpPct || P1_SLEEVE_META[sleeve.id]?.shortTpPct || 35}%`,
            fillMode: '1m_wick',
            wickBarTs: b.ts,
            pcvdRank: leg.pcvdRank ?? null,
            rv20Pct: leg.rv20Pct ?? null,
            beta: leg.beta ?? 1.0,
            lsrAccount: leg.lsrAccount ?? null,
            notionalUsd: leg.notionalUsd ?? null,
            isBetaHedge: Boolean(leg.isBetaHedge),
            pricePnlUsd: Number((pnl - fee).toFixed(2)),
            fundingPnlUsd: Number((leg.fundEarnedUsd || 0).toFixed(2)),
            netPnlUsd: Number((pnl - fee + (leg.fundEarnedUsd || 0)).toFixed(2)),
            netPnlPct: Number(((ret - P1_CONFIG.oneWayBps / 10_000) * 100).toFixed(2))
          });
          break;
        }
        leg.lastWickCheckMs = b.ts;
      }
    }
  }
  if (sleeve.closedLog.length > 400) sleeve.closedLog = sleeve.closedLog.slice(0, 400);
  return { tpHits, slHits, checkedBars };
}

export async function fetchVenueRecent1mCandles(symbol, venue, { limit = 25 } = {}) {
  const sym = String(symbol || '').toUpperCase();
  const base = sym.replace(/USDT$/, '');
  const lim = Math.max(2, Math.min(60, Number(limit || 25)));
  if (!base) return [];
  if (venue === 'gate') {
    const raw = await fetchJsonSafe(`${CONFIG.endpoints.gateFuturesBase}/candlesticks?contract=${base}_USDT&interval=1m&limit=${lim}`, 4500);
    if (!Array.isArray(raw)) return [];
    return raw.map((r) => ({ ts: Number(r.t) * 1000, o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c) }));
  }
  if (venue === 'okx') {
    const raw = await fetchJsonSafe(`${CONFIG.endpoints.okxBase}/market/candles?instId=${base}-USDT-SWAP&bar=1m&limit=${lim}`, 4500);
    if (!Array.isArray(raw?.data)) return [];
    return raw.data.map((r) => ({ ts: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]) }));
  }
  if (venue === 'bitget') {
    const raw = await fetchJsonSafe(`${CONFIG.endpoints.bitgetFuturesBase}/candles?symbol=${sym}&productType=USDT-FUTURES&granularity=1m&limit=${lim}`, 4500);
    if (!Array.isArray(raw?.data)) return [];
    return raw.data.map((r) => ({ ts: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]) }));
  }
  if (venue === 'mexc') {
    const endSec = Math.floor(Date.now() / 1000);
    const startSec = endSec - (lim + 4) * 60;
    const raw = await fetchJsonSafe(`${CONFIG.endpoints.mexcContractBase}/kline/${base}_USDT?interval=Min1&start=${startSec}&end=${endSec}`, 4500);
    const d = raw?.data;
    if (!Array.isArray(d?.close) || !d.close.length) return [];
    const start = Math.max(0, d.close.length - lim);
    const out = [];
    for (let i = start; i < d.close.length; i++) {
      out.push({ ts: Number(d.time[i]) * 1000, o: Number(d.open[i]), h: Number(d.high[i]), l: Number(d.low[i]), c: Number(d.close[i]) });
    }
    return out;
  }
  return [];
}

async function runP1WickParityCheck(store, { nowMs = Date.now(), force = false, limit = 25 } = {}) {
  if (!force && store.lastWickCheckAtMs > 0 && nowMs - store.lastWickCheckAtMs < WICK_CHECK_INTERVAL_MS) {
    return { skipped: true, tpHits: 0, slHits: 0, fetched: 0 };
  }
  const targets = new Map();
  for (const id of WICK_TP_SLEEVES) {
    const sl = store.sleeves?.[id];
    if (!sl?.tranches) continue;
    for (const tr of sl.tranches) {
      if (!tr.active) continue;
      for (const leg of tr.legs) {
        if (leg.stopped || leg.side !== 'SHORT' || !(leg.tpPrice > 0 || leg.stopPrice > 0)) continue;
        if (!leg.source || leg.source === 'auto') continue;
        const k = `${leg.source}:${leg.symbol}`;
        if (!targets.has(k)) targets.set(k, { venue: leg.source, symbol: leg.symbol });
      }
    }
  }
  store.lastWickCheckAtMs = nowMs;
  if (!targets.size) return { skipped: false, tpHits: 0, slHits: 0, fetched: 0 };
  const candlesByVenue = {};
  const entries = [...targets.entries()].slice(0, 60);
  await mapConc(entries, 4, async ([k, meta]) => {
    const bars = await fetchVenueRecent1mCandles(meta.symbol, meta.venue, { limit }).catch(() => []);
    if (bars.length) candlesByVenue[k] = bars;
  });
  let tpHits = 0;
  let slHits = 0;
  for (const id of WICK_TP_SLEEVES) {
    const out = applyP1WickCandles(store.sleeves[id], candlesByVenue, { nowMs });
    tpHits += out.tpHits;
    slHits += out.slHits;
  }
  return { skipped: false, tpHits, slHits, fetched: Object.keys(candlesByVenue).length };
}

export function parseOkxDailyCandles(rawData = [], maxDayMs = Infinity) {
  const rows = Array.isArray(rawData) ? rawData : [];
  const valid = rows
    .filter((r) => {
      if (!Array.isArray(r) || r.length < 5) return false;
      const ts = Number(r[0]);
      const c = Number(r[4]);
      if (!(ts > 0) || !(c > 0)) return false;
      if (r.length >= 9 && String(r[8]) === '0') return false;
      if (Number.isFinite(maxDayMs) && ts + DAY_MS - 1 > maxDayMs + 60_000) return false;
      return true;
    })
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  const closes = [];
  const highs = [];
  const clvByDay = {};
  for (const r of valid) {
    const dk = dayKey(Number(r[0]));
    const h = Number(r[2]), l = Number(r[3]), cl = Number(r[4]);
    closes.push(cl);
    highs.push(h);
    if (h > l && Number.isFinite(cl)) clvByDay[dk] = (2 * cl - h - l) / (h - l);
  }
  return { closes, highs, clvByDay };
}

/**
 * Resilient BTC 30d daily close fetcher with failover: Gate -> OKX (1Dutc) -> Binance Spot Vision.
 * Prevents single-venue outages from blinding `computeBetaVsBtc` (all betas=1) and `BTC_VOL_CAP`.
 */
export async function fetchBtcDailyClosesWithFailover({
  fetchJson = fetchJsonSafe,
  endpoints = CONFIG.endpoints,
  maxDayMs = Infinity
} = {}) {
  const gateK = await fetchJson(`${endpoints.gateFuturesBase}/candlesticks?contract=BTC_USDT&interval=1d&limit=33`);
  if (Array.isArray(gateK) && gateK.length) {
    const closes = gateK
      .filter((k) => !Number.isFinite(maxDayMs) || Number(k.t) * 1000 <= maxDayMs)
      .map((k) => Number(k.c))
      .filter((x) => x > 0);
    if (closes.length >= 16) return { source: 'gate', closes };
  }
  const okxRes = await fetchJson(`${endpoints.okxBase}/market/candles?instId=BTC-USDT-SWAP&bar=1Dutc&limit=33`);
  if (Array.isArray(okxRes?.data) && okxRes.data.length) {
    const { closes } = parseOkxDailyCandles(okxRes.data, maxDayMs);
    if (closes.length >= 16) return { source: 'okx', closes };
  }
  const spotK = await fetchJson(`${endpoints.binanceSpotVisionBase}/klines?symbol=BTCUSDT&interval=1d&limit=33`);
  if (Array.isArray(spotK) && spotK.length) {
    const closes = spotK
      .filter((k) => !Number.isFinite(maxDayMs) || Number(k[6]) <= maxDayMs + 60_000)
      .map((k) => Number(k[4]))
      .filter((x) => x > 0);
    if (closes.length >= 16) return { source: 'binance_spot', closes };
  }
  return { source: 'none', closes: [] };
}

async function fetchJsonSafe(url, timeoutMs = 6000) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

async function fetchS3DailyCvd(symbol, dayStr) {
  const fp = path.join(S3_CACHE_DIR, `${symbol}-${dayStr}.json`);
  try {
    const cached = JSON.parse(await fs.readFile(fp, 'utf8'));
    // Invalidate legacy pre-Phase-11 cache entries that lacked `l` / `clv` fields
    if (cached && Object.prototype.hasOwnProperty.call(cached, 'clv') && Object.prototype.hasOwnProperty.call(cached, 'l')) {
      return cached;
    }
  } catch {}
  try {
    const url = `https://data.binance.vision/data/futures/um/daily/klines/${symbol}/1d/${symbol}-1d-${dayStr}.zip`;
    const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!r.ok) return null;
    await fs.mkdir(S3_CACHE_DIR, { recursive: true });
    const tmp = path.join(os.tmpdir(), `p1s3_${symbol}_${dayStr}_${process.pid}.zip`);
    await fs.writeFile(tmp, Buffer.from(await r.arrayBuffer()));
    const { stdout } = await execFileP('unzip', ['-p', tmp]);
    await fs.unlink(tmp).catch(() => {});
    const line = stdout.split('\n').find((ln) => ln && ln[0] >= '0' && ln[0] <= '9');
    if (!line) return null;
    const c = line.split(',');
    const h = Number(c[2]), l = Number(c[3]), cl = Number(c[4]), qv = Number(c[7] || 0), tbq = Number(c[10] || 0);
    const out = { c: cl, h, l, qv, cvd: qv > 0 ? (2 * tbq - qv) / qv : null, clv: h > l ? (2 * cl - h - l) / (h - l) : null };
    await fs.writeFile(fp, JSON.stringify(out));
    return out;
  } catch { return null; }
}

async function fetchFundingDailySums(symbol, prefSource, {
  cutoffDayMs,
  maxDayMs,
  gateMap,
  okxMap,
  bgMap
} = {}) {
  const fp = path.join(FUND_DAILY_CACHE_DIR, `${symbol}.json`);
  let cached = {};
  try {
    const parsed = JSON.parse(await fs.readFile(fp, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) cached = parsed;
  } catch {}
  const lastDk = dayKey(maxDayMs);
  const oldEnough = Object.keys(cached).filter((k) => k <= lastDk).length >= 55;
  if (oldEnough && Number.isFinite(cached[lastDk])) return cached;

  const base = symbol.replace(/USDT$/, '');
  const tryOrder = [...new Set([prefSource === 'mexc' ? 'gate' : prefSource, 'gate', 'okx', 'bitget'])];
  const entries = [];
  const needFull = !oldEnough;
  const stopMs = needFull ? cutoffDayMs : (maxDayMs - 2 * DAY_MS);

  for (const src of tryOrder) {
    if (src === 'gate' && !gateMap.has(symbol)) continue;
    if (src === 'okx' && !okxMap.has(symbol)) continue;
    if (src === 'bitget' && !bgMap.has(symbol)) continue;
    const tmp = [];
    if (src === 'gate') {
      let toSec = Math.floor((maxDayMs + DAY_MS - 1) / 1000);
      const fromSec = Math.floor(stopMs / 1000);
      for (let p = 0; p < 5 && toSec > fromSec; p++) {
        const d = await fetchJsonSafe(`${CONFIG.endpoints.gateFuturesBase}/funding_rate?contract=${base}_USDT&limit=90&from=${fromSec}&to=${toSec}`, 5500);
        if (!Array.isArray(d) || !d.length) break;
        let minT = Infinity;
        for (const r of d) {
          const tsSec = Number(r?.t);
          const rate = Number(r?.r);
          if (Number.isFinite(tsSec) && Number.isFinite(rate)) {
            tmp.push({ tsMs: tsSec * 1000, rate });
            if (tsSec < minT) minT = tsSec;
          }
        }
        if (d.length < 90 || !Number.isFinite(minT) || minT <= fromSec) break;
        toSec = minT - 1;
      }
    } else if (src === 'okx') {
      let after = '';
      for (let p = 0; p < 5; p++) {
        const d = await fetchJsonSafe(`${CONFIG.endpoints.okxBase}/public/funding-rate-history?instId=${base}-USDT-SWAP&limit=100${after ? `&after=${after}` : ''}`, 5500);
        const arr = Array.isArray(d?.data) ? d.data : [];
        if (!arr.length) break;
        let minT = Infinity;
        for (const r of arr) {
          const tsMs = Number(r?.fundingTime);
          const rate = Number(r?.realizedRate ?? r?.fundingRate);
          if (Number.isFinite(tsMs) && Number.isFinite(rate)) {
            tmp.push({ tsMs, rate });
            if (tsMs < minT) minT = tsMs;
          }
        }
        if (arr.length < 100 || !Number.isFinite(minT) || minT <= stopMs) break;
        after = String(minT);
      }
    } else if (src === 'bitget') {
      for (let p = 1; p <= 5; p++) {
        const d = await fetchJsonSafe(`${CONFIG.endpoints.bitgetFuturesBase}/history-fund-rate?symbol=${symbol}&productType=USDT-FUTURES&pageSize=100&pageNo=${p}`, 5500);
        const arr = Array.isArray(d?.data) ? d.data : [];
        if (!arr.length) break;
        let minT = Infinity;
        for (const r of arr) {
          const tsMs = Number(r?.fundingTime);
          const rate = Number(r?.fundingRate);
          if (Number.isFinite(tsMs) && Number.isFinite(rate)) {
            tmp.push({ tsMs, rate });
            if (tsMs < minT) minT = tsMs;
          }
        }
        if (arr.length < 100 || !Number.isFinite(minT) || minT <= stopMs) break;
      }
    }
    if (tmp.length >= 3) {
      entries.push(...tmp);
      break;
    }
  }
  if (entries.length) {
    const fresh = aggregateFundingDailySums(entries, { maxDayMs });
    const merged = { ...cached };
    const stopDk = dayKey(stopMs);
    // On incremental refresh, never overwrite an already-complete boundary day with a partial page
    for (const [dk, val] of Object.entries(fresh)) {
      if (needFull || dk > stopDk || !Number.isFinite(merged[dk])) merged[dk] = val;
    }
    const keepKeys = Object.keys(merged).sort().slice(-120);
    const trimmed = Object.fromEntries(keepKeys.map((k) => [k, merged[k]]));
    await fs.mkdir(FUND_DAILY_CACHE_DIR, { recursive: true }).catch(() => {});
    await fs.writeFile(fp, JSON.stringify(trimmed)).catch(() => {});
    return trimmed;
  }
  return cached;
}

async function mapConc(items, conc, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(conc, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

async function enrichOpenFundingClocks(store, liveBySym, liveByVenue = null) {
  const targets = new Map(); // symbol -> source preference
  for (const id of P1_SLEEVES) {
    for (const tr of store.sleeves[id].tranches) {
      if (!tr.active) continue;
      for (const l of tr.legs) {
        if (!l.stopped && !targets.has(l.symbol)) targets.set(l.symbol, l.source || 'gate');
      }
    }
  }
  const syms = [...targets.keys()];
  let hits = 0;
  await mapConc(syms, 6, async (sym) => {
    const base = sym.replace(/USDT$/, '');
    const pref = targets.get(sym);
    const tryOrder = [...new Set([pref, 'gate', 'okx', 'bitget', 'mexc'])];
    for (const src of tryOrder) {
      let rate = NaN, nxt = 0;
      if (src === 'gate') {
        const d = await fetchJsonSafe(`${CONFIG.endpoints.gateFuturesBase}/contracts/${base}_USDT`, 4500);
        if (d?.funding_next_apply > 0) { nxt = Number(d.funding_next_apply) * 1000; rate = Number(d.funding_rate); }
      } else if (src === 'okx') {
        const d = await fetchJsonSafe(`${CONFIG.endpoints.okxBase}/public/funding-rate?instId=${base}-USDT-SWAP`, 4500);
        const r = d?.data?.[0];
        if (r?.nextFundingTime > 0) { nxt = Number(r.nextFundingTime); rate = Number(r.fundingRate); }
      } else if (src === 'bitget') {
        const d = await fetchJsonSafe(`${CONFIG.endpoints.bitgetFuturesBase}/current-fund-rate?symbol=${sym}&productType=USDT-FUTURES`, 4500);
        const r = d?.data?.[0];
        if (r?.nextUpdate > 0) { nxt = Number(r.nextUpdate); rate = Number(r.fundingRate); }
      } else if (src === 'mexc') {
        const d = await fetchJsonSafe(`${CONFIG.endpoints.mexcContractBase}/funding_rate/${base}_USDT`, 4500);
        const r = d?.data;
        if (r?.nextSettleTime > 0) { nxt = Number(r.nextSettleTime); rate = Number(r.fundingRate); }
      }
      if (nxt > 0) {
        if (!liveBySym[sym]) liveBySym[sym] = { price: 0, fundingRate: 0, nextFundingTime: 0 };
        liveBySym[sym].nextFundingTime = nxt;
        if (Number.isFinite(rate)) liveBySym[sym].fundingRate = rate;
        if (liveByVenue) {
          if (!liveByVenue[sym]) liveByVenue[sym] = {};
          if (!liveByVenue[sym][src]) liveByVenue[sym][src] = { price: 0, fundingRate: 0, nextFundingTime: 0 };
          liveByVenue[sym][src].nextFundingTime = nxt;
          if (Number.isFinite(rate)) liveByVenue[sym][src].fundingRate = rate;
        }
        hits++;
        break;
      }
    }
  });
  return hits;
}

let inFlight = null;

/**
 * Refreshes all 4 paper-only `Wallet P1` sleeves live using the multi-exchange mesh + S3 `d-2`.
 */
export async function refreshShadowWalletP1({
  storePath = DEFAULT_STORE_PATH,
  force = false,
  nowMs = Date.now()
} = {}) {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const store = await loadP1Store(storePath);
    if (!force && store.lastRefreshAt && nowMs - Date.parse(store.lastRefreshAt) < REFRESH_TTL_MS) {
      return store;
    }

    try {
      const [gateRes, okxRes, mexcRes, bgRes, spotRes] = await Promise.allSettled([
        fetchGateTickerMap(),
        fetchOkxTickerMap(),
        fetchMexcTickerMap(),
        fetchBitgetTickerMap(),
        fetchBinanceSpotTickerMap()
      ]);
      const gateMap = gateRes.status === 'fulfilled' ? gateRes.value.bySymbol : new Map();
      const okxMap = okxRes.status === 'fulfilled' ? okxRes.value.bySymbol : new Map();
      const mexcMap = mexcRes.status === 'fulfilled' ? mexcRes.value.bySymbol : new Map();
      const bgMap = bgRes.status === 'fulfilled' ? bgRes.value.bySymbol : new Map();
      const spotMap = spotRes.status === 'fulfilled' ? spotRes.value : new Map();

      // Build venue-pinned AND fallback live price/funding lookups for marking open legs
      const liveBySym = {};
      const liveByVenue = {};
      const poolMap = new Map();
      for (const [src, mp] of [['gate', gateMap], ['mexc', mexcMap], ['bitget', bgMap], ['okx', okxMap]]) {
        for (const [sym, e] of mp.entries()) {
          if (!liveByVenue[sym]) liveByVenue[sym] = {};
          liveByVenue[sym][src] = { price: e.price, fundingRate: e.fundingRate || 0, nextFundingTime: 0 };
          if (!liveBySym[sym]) liveBySym[sym] = { price: e.price, fundingRate: e.fundingRate || 0, nextFundingTime: 0 };
          if (isExcludedResMomSymbol(sym)) continue;
          const prev = poolMap.get(sym);
          if (!prev || (e.quoteVolume24h || 0) > prev.qv) {
            poolMap.set(sym, { symbol: sym, price: e.price, qv: e.quoteVolume24h || 0, source: src });
          }
        }
      }

      // Enrich exact live nextFundingTime clocks ONLY for open legs (handles 1h/4h/8h real settlements!)
      const fundingClockHits = await enrichOpenFundingClocks(store, liveBySym, liveByVenue);
      store.lastCoverage = { ...(store.lastCoverage || {}), fundingClocks: fundingClockHits };

      // Live L2 execution telemetry & cross-venue price dislocation scan across open legs (read-only)
      const openUniqueLegs = [];
      const seenOpen = new Set();
      for (const id of P1_SLEEVES) {
        for (const tr of store.sleeves[id].tranches) {
          if (!tr.active) continue;
          for (const l of tr.legs) {
            if (l.stopped || seenOpen.has(l.symbol)) continue;
            seenOpen.add(l.symbol);
            openUniqueLegs.push(l);
          }
        }
      }
      const gateQuantoMap = new Map();
      for (const [sym, e] of gateMap.entries()) if (e.quantoMultiplier > 0) gateQuantoMap.set(sym, e.quantoMultiplier);
      const okxCtValMap = new Map();
      for (const [sym, e] of okxMap.entries()) if (e.ctVal > 0) okxCtValMap.set(sym, e.ctVal);
      if (openUniqueLegs.length) {
        const prevExec = store.lastExecTelemetry;
        const freshExec = await buildExecutionTelemetry(openUniqueLegs, {
          gateQuantoMap,
          okxCtValMap,
          maxSymbols: 50,
          concurrency: 4
        }).catch(() => null);
        if (freshExec) {
          const prevAgeMin = prevExec?.sampledAt ? (nowMs - Date.parse(prevExec.sampledAt)) / 60_000 : Infinity;
          if (prevExec?.bySymbol && prevAgeMin <= 60 && freshExec.booksSampled < freshExec.totalTargets) {
            const merged = { ...freshExec.bySymbol };
            for (const l of openUniqueLegs) {
              if (!merged[l.symbol] && prevExec.bySymbol[l.symbol]) merged[l.symbol] = prevExec.bySymbol[l.symbol];
            }
            freshExec.bySymbol = merged;
            freshExec.booksSampled = Object.keys(merged).length;
          }
          store.lastExecTelemetry = freshExec;
        } else {
          store.lastExecTelemetry = prevExec || null;
        }
        const dislocs = [];
        for (const l of openUniqueLegs) {
          const venues = {};
          if (gateMap.get(l.symbol)?.price > 0) venues.gate = gateMap.get(l.symbol).price;
          if (okxMap.get(l.symbol)?.price > 0) venues.okx = okxMap.get(l.symbol).price;
          if (bgMap.get(l.symbol)?.price > 0) venues.bitget = bgMap.get(l.symbol).price;
          if (mexcMap.get(l.symbol)?.price > 0) venues.mexc = mexcMap.get(l.symbol).price;
          if (spotMap.get(l.symbol)?.price > 0) venues.spot = spotMap.get(l.symbol).price;
          const chk = detectCrossVenueDislocation(venues);
          if (!chk.ok) dislocs.push({ symbol: l.symbol, severity: chk.severity, maxDevPct: chk.maxDevPct, outliers: chk.outliers });
        }
        store.lastDislocations = dislocs;
      }

      // Advance any pending 5-way shadow execution ledgers against live venue-pinned quotes & real trades
      store.limitShadow = normalizeLimitShadow(store.limitShadow);
      store.limitRepegShadow = normalizeLimitShadow(store.limitRepegShadow);
      store.limitSorRepegShadow = normalizeLimitShadow(store.limitSorRepegShadow);
      store.limitPassive5Shadow = normalizeLimitShadow(store.limitPassive5Shadow);
      store.limitQueueShadow = normalizeLimitShadow(store.limitQueueShadow);
      store.limitQueueExMexcShadow = normalizeLimitShadow(store.limitQueueExMexcShadow);
      store.limitQueue10kShadow = normalizeLimitShadow(store.limitQueue10kShadow);
      tickLimitShadowOrders(store.limitShadow, liveByVenue, liveBySym, { nowMs });
      tickLimitShadowOrders(store.limitRepegShadow, liveByVenue, liveBySym, { nowMs });
      tickLimitShadowOrders(store.limitSorRepegShadow, liveByVenue, liveBySym, { nowMs });
      tickLimitShadowOrders(store.limitPassive5Shadow, liveByVenue, liveBySym, { nowMs });
      const combinedQPend = [...store.limitQueueShadow.pending, ...store.limitQueueExMexcShadow.pending, ...store.limitQueue10kShadow.pending];
      if (combinedQPend.length) {
        const qTrades = await fetchTradesForPending(combinedQPend, { gateMap, okxMap, mexcMap });
        if (store.limitQueueShadow.pending.length) tickLimitShadowOrdersWithTrades(store.limitQueueShadow, qTrades, liveByVenue, liveBySym, { nowMs });
        if (store.limitQueueExMexcShadow.pending.length) tickLimitShadowOrdersWithTrades(store.limitQueueExMexcShadow, qTrades, liveByVenue, liveBySym, { nowMs });
        if (store.limitQueue10kShadow.pending.length) tickLimitShadowOrdersWithTrades(store.limitQueue10kShadow, qTrades, liveByVenue, liveBySym, { nowMs });
      }

      const buildSorExecInfo = (route, fallbackInfo = null) => {
        if (!route?.ok || !(route.bestMid > 0) || !(route.limitPostOnlyPrice > 0)) return null;
        return {
          ok: true,
          mid: route.bestMid,
          spreadBps: route.bestSpreadBps ?? fallbackInfo?.spreadBps ?? null,
          limitPostOnlyPrice: route.limitPostOnlyPrice,
          impactTargetBps: Number.isFinite(Number(route.bestImp10kBps)) ? Number(route.bestImp10kBps) : (fallbackInfo?.impactTargetBps ?? 0),
          impact10kBps: route.bestImp10kBps ?? fallbackInfo?.impact10kBps ?? 0,
          bidDepth02Usd: route.bestBidDepth02Usd ?? fallbackInfo?.bidDepth02Usd ?? 0,
          askDepth02Usd: route.bestAskDepth02Usd ?? fallbackInfo?.askDepth02Usd ?? 0,
          bidDepth1PctUsd: route.bestBidDepth1PctUsd ?? fallbackInfo?.bidDepth1PctUsd ?? 0,
          askDepth1PctUsd: route.bestAskDepth1PctUsd ?? fallbackInfo?.askDepth1PctUsd ?? 0,
          liquidityGrade: route.bestLiquidityGrade || fallbackInfo?.liquidityGrade || null
        };
      };
      const getLegFeatureMeta = (l, srcVenue) => {
        const venues = {};
        if (gateMap.get(l.symbol)?.price > 0) venues.gate = gateMap.get(l.symbol).price;
        if (okxMap.get(l.symbol)?.price > 0) venues.okx = okxMap.get(l.symbol).price;
        if (bgMap.get(l.symbol)?.price > 0) venues.bitget = bgMap.get(l.symbol).price;
        if (mexcMap.get(l.symbol)?.price > 0) venues.mexc = mexcMap.get(l.symbol).price;
        const venueMidSpreadPct = Object.keys(venues).length >= 2 ? detectCrossVenueDislocation(venues).maxDevPct : null;
        const srcEntry = srcVenue === 'okx' ? okxMap.get(l.symbol)
          : srcVenue === 'bitget' ? bgMap.get(l.symbol)
            : srcVenue === 'mexc' ? mexcMap.get(l.symbol)
              : gateMap.get(l.symbol);
        const chg = srcEntry?.change24hPct ?? srcEntry?.changePct ?? gateMap.get(l.symbol)?.change24hPct ?? null;
        const rawFund = liveByVenue[l.symbol]?.[srcVenue]?.fundingRate ?? liveBySym[l.symbol]?.fundingRate ?? l.lastFundRate;
        return {
          rv20Pct: l.rv20Pct ?? null,
          fundingRateBps: Number.isFinite(Number(rawFund)) ? Number(rawFund) * 10_000 : null,
          venueMidSpreadPct: Number.isFinite(Number(venueMidSpreadPct)) ? Number(venueMidSpreadPct) : null,
          change24hPct: Number.isFinite(Number(chg)) ? Number(chg) : null
        };
      };
      const fetchSorRouteMap = async (legs) => {
        const t0 = Date.now();
        const rep = legs.length ? await runSmartOrderRouterBenchmark(legs, { maxSymbols: 35, concurrency: 4 }).catch(() => null) : null;
        const ageMs = Math.max(0, Date.now() - t0);
        const bySym = new Map();
        for (const r of rep?.routes || []) if (r?.ok && r.symbol) bySym.set(r.symbol, r);
        return { bySym, ageMs };
      };
      const PASSIVE5_WINDOWS_MS = [30 * 60_000, 30 * 60_000, 60 * 60_000];

      // Mark open legs live across ALL sleeves first (strictly pinned to each leg's entry venue!)
      for (const id of P1_SLEEVES) markP1Live(store.sleeves[id], liveBySym, { nowMs, liveByVenue });
      // True 1m-wick SL-first TP/SL parity check for live V4/V5 sleeves (5m throttled, same-venue only)
      await runP1WickParityCheck(store, { nowMs }).catch(() => {});

      const todayUtcMs = Math.floor(nowMs / DAY_MS) * DAY_MS;
      const lastClosedDayMs = todayUtcMs - DAY_MS;
      const needRotate = P1_SLEEVES.some((id) => store.sleeves[id].lastCloseDayMs < lastClosedDayMs);

      if (needRotate) {
        // Exclude coins with >=15% perp-vs-perp dislocation from NEW entries so venues never mix
        let perpDislocSkipped = 0;
        const pool = [...poolMap.values()].filter((x) => {
          if (x.qv < P1_CONFIG.minQuoteVol24h) return false;
          const perpVenues = {};
          if (gateMap.get(x.symbol)?.price > 0) perpVenues.gate = gateMap.get(x.symbol).price;
          if (okxMap.get(x.symbol)?.price > 0) perpVenues.okx = okxMap.get(x.symbol).price;
          if (bgMap.get(x.symbol)?.price > 0) perpVenues.bitget = bgMap.get(x.symbol).price;
          if (mexcMap.get(x.symbol)?.price > 0) perpVenues.mexc = mexcMap.get(x.symbol).price;
          const chk = detectCrossVenueDislocation(perpVenues, { warnPct: 15, criticalPct: 35 });
          if (!chk.ok) { perpDislocSkipped++; return false; }
          return true;
        }).sort((a, b) => b.qv - a.qv).slice(0, P1_CONFIG.fetchPoolLimit);
        const dayList = [];
        for (let k = 29; k >= 1; k--) dayList.push(dayKey(todayUtcMs - k * DAY_MS));
        const s3Days = dayList.slice(0, -1); // d-2..d-29 (d-2 is latest published S3 daily file!)
        const carryDayList = [];
        for (let k = 60; k >= 1; k--) carryDayList.push(dayKey(todayUtcMs - k * DAY_MS));
        const carryCutoffMs = todayUtcMs - 63 * DAY_MS;

        let s3Hits = 0, gateHits = 0, okxHits = 0, okxCandleHits = 0, spotHits = 0, retailHits = 0, carryFundHits = 0;
        const rowsS3 = [], rowsHyb = [], rowsLive = [], rowsCrowd = [], rowsCarry = [];
        const closePrices = {};

        // Fetch BTC 30d daily closes with Gate -> OKX (1Dutc) -> Binance Spot failover for betas & BTC_VOL_CAP
        const { source: btcSource, closes: btcCloses } = await fetchBtcDailyClosesWithFailover({ maxDayMs: lastClosedDayMs });

        await mapConc(pool, 6, async (item) => {
          const sym = item.symbol;
          const base = sym.replace(/USDT$/, '');
          closePrices[sym] = item.price;

          const [gateStats, gateK, okxTaker, spotK, dailyFundByDay] = await Promise.all([
            gateMap.has(sym) ? fetchJsonSafe(`${CONFIG.endpoints.gateFuturesBase}/contract_stats?contract=${base}_USDT&interval=1d&limit=32`) : null,
            gateMap.has(sym) ? fetchJsonSafe(`${CONFIG.endpoints.gateFuturesBase}/candlesticks?contract=${base}_USDT&interval=1d&limit=32`) : null,
            okxMap.has(sym) ? fetchJsonSafe(`${CONFIG.endpoints.okxBase}/rubik/stat/taker-volume-contract?instId=${base}-USDT-SWAP&period=1D&limit=32`) : null,
            spotMap.has(sym) ? fetchJsonSafe(`${CONFIG.endpoints.binanceSpotVisionBase}/klines?symbol=${sym}&interval=1d&limit=32`) : null,
            fetchFundingDailySums(sym, item.source, { cutoffDayMs: carryCutoffMs, maxDayMs: lastClosedDayMs, gateMap, okxMap, bgMap })
          ]);
          if (Object.keys(dailyFundByDay || {}).length >= 20) carryFundHits++;

          const s3Cvd = {}, s3Clv = {}, gateCvd = {}, gateClv = {}, okxCvd = {}, spotCvd = {}, spotClv = {};
          let okxClv = {};
          let lsrAccount = null;
          let closes = [], highs = [];

          const spotLastClose = Array.isArray(spotK) && spotK.length ? Number(spotK.at(-1)?.[4] || 0) : 0;
          const spotPriceMatches = spotLastClose > 0 && item.price > 0
            && spotLastClose >= item.price * 0.65 && spotLastClose <= item.price * 1.35;

          if (Array.isArray(gateK) && gateK.length) {
            closes = gateK.map((k) => Number(k.c));
            highs = gateK.map((k) => Number(k.h));
            for (const k of gateK) {
              const dk = dayKey(Number(k.t) * 1000);
              const h = Number(k.h), l = Number(k.l), cl = Number(k.c);
              if (h > l && Number.isFinite(cl)) gateClv[dk] = (2 * cl - h - l) / (h - l);
            }
          } else if (okxMap.has(sym)) {
            // Fallback to OKX 1Dutc candles when Gate is unavailable (preserves rv20Pct, ret7Z, beta & CLV)
            const okxK = await fetchJsonSafe(`${CONFIG.endpoints.okxBase}/market/candles?instId=${base}-USDT-SWAP&bar=1Dutc&limit=33`);
            const parsed = parseOkxDailyCandles(okxK?.data, lastClosedDayMs);
            const okxLast = parsed.closes.at(-1) || 0;
            const okxMatches = okxLast > 0 && item.price > 0 && okxLast >= item.price * 0.65 && okxLast <= item.price * 1.35;
            if (okxMatches && parsed.closes.length >= 10) {
              closes = parsed.closes;
              highs = parsed.highs;
              okxClv = parsed.clvByDay;
              okxCandleHits++;
            } else if (spotPriceMatches) {
              closes = spotK.map((k) => Number(k[4]));
              highs = spotK.map((k) => Number(k[2]));
            }
          } else if (spotPriceMatches) {
            closes = spotK.map((k) => Number(k[4]));
            highs = spotK.map((k) => Number(k[2]));
          }

          if (Array.isArray(gateStats) && gateStats.length) {
            gateHits++;
            for (const r of gateStats) {
              const dk = dayKey(Number(r.time) * 1000);
              const l = Number(r.long_taker_size || 0), s = Number(r.short_taker_size || 0);
              if (l + s > 0) gateCvd[dk] = (l - s) / (l + s);
            }
            const last = gateStats.at(-1);
            if (Number(last?.lsr_account || 0) > 0) { lsrAccount = Number(last.lsr_account); retailHits++; }
          }

          if (Array.isArray(okxTaker?.data) && okxTaker.data.length) {
            okxHits++;
            for (const r of okxTaker.data) {
              // STRICTLY CAUSAL UTC+8 close day (16:00Z open -> closes 24h later!)
              const closeDk = dayKey(Number(r[0]) + DAY_MS - 1);
              const sv = Number(r[1] || 0), bv = Number(r[2] || 0);
              if (bv + sv > 0) okxCvd[closeDk] = (bv - sv) / (bv + sv);
            }
          }

          if (spotPriceMatches) {
            spotHits++;
            for (const k of spotK) {
              const dk = dayKey(Number(k[0]));
              const h = Number(k[2]), l = Number(k[3]), cl = Number(k[4]);
              const qv = Number(k[7] || 0), tbq = Number(k[10] || 0);
              if (qv > 0) spotCvd[dk] = (2 * tbq - qv) / qv;
              if (h > l && Number.isFinite(cl)) spotClv[dk] = (2 * cl - h - l) / (h - l);
            }
          }

          // Fetch S3 d-2..d-29 (full 28d cached permanently per coin-day for Multi-EWM 3/7/21!)
          let gotS3 = false;
          for (const dk of s3Days) {
            const d = await fetchS3DailyCvd(sym, dk);
            if (d?.cvd != null) { s3Cvd[dk] = d.cvd; gotS3 = true; }
            if (d?.clv != null) s3Clv[dk] = d.clv;
          }
          if (gotS3) s3Hits++;

          const d0 = dayList.at(-1);
          const d1 = dayList.at(-2);
          const hybCvd = { ...s3Cvd };
          for (const dk of [d1, d0]) {
            const vs = [gateCvd[dk], spotCvd[dk]].filter((x) => Number.isFinite(x));
            if (vs.length) hybCvd[dk] = mean(vs);
          }
          const hybClv = {};
          for (const dk of dayList) {
            const v = Number.isFinite(s3Clv[dk])
              ? s3Clv[dk]
              : (Number.isFinite(gateClv[dk]) ? gateClv[dk] : (Number.isFinite(okxClv[dk]) ? okxClv[dk] : spotClv[dk]));
            if (Number.isFinite(v)) hybClv[dk] = v;
          }
          const liveCvd = {};
          for (const dk of dayList) {
            const vs = [okxCvd[dk], gateCvd[dk], spotCvd[dk]].filter((x) => Number.isFinite(x));
            if (vs.length) liveCvd[dk] = mean(vs);
          }

          const baseRow = { symbol: sym, price: item.price, closes, highs, qv7Avg: item.qv, lsrAccount, source: item.source };
          rowsS3.push({ ...baseRow, dailyCvdByDay: s3Cvd });
          rowsHyb.push({ ...baseRow, dailyCvdByDay: hybCvd, dailyClvByDay: hybClv });
          rowsLive.push({ ...baseRow, dailyCvdByDay: liveCvd });
          rowsCrowd.push({ ...baseRow, dailyCvdByDay: liveCvd });
          rowsCarry.push({ ...baseRow, dailyFundByDay });
        });

        store.lastPoolCount = pool.length;
        store.lastCoverage = { s3: s3Hits, gate: gateHits, okx: okxHits, okxCandles: okxCandleHits, btcSource, btcBars: btcCloses.length, spot: spotHits, retailLs: retailHits, carryFund: carryFundHits, fundingClocks: fundingClockHits, perpDislocSkipped };

        const prevSymsOf = (sl) => {
          const slot = Math.floor(lastClosedDayMs / DAY_MS) % sl.tranches.length;
          const legs = sl.tranches[slot]?.active ? sl.tranches[slot].legs.filter((l) => !l.stopped && !l.isBetaHedge) : [];
          return {
            prevLongSyms: legs.filter((l) => l.side === 'LONG').map((l) => l.symbol),
            prevShortSyms: legs.filter((l) => l.side === 'SHORT').map((l) => l.symbol)
          };
        };
        const btcLivePx = liveBySym.BTCUSDT?.price || btcCloses.at(-1) || 0;

        const rS3 = computeP1Rankings(rowsS3, s3Days, { btcCloses, btcPrice: btcLivePx, ...prevSymsOf(store.sleeves.P1_SMART_S3) });
        const rHyb = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, ...prevSymsOf(store.sleeves.P1_HYB_GATESPOT) });
        const rLive = computeP1Rankings(rowsLive, dayList, { btcCloses, btcPrice: btcLivePx, ...prevSymsOf(store.sleeves.P1_LIVE_NONBIN) });
        const rCrowd = computeP1Rankings(rowsCrowd, dayList, { btcCloses, btcPrice: btcLivePx, signalMode: 'rank', rev3dWeight: 0, retailFadeWeight: P1_CONFIG.retailFadeWeight, ...prevSymsOf(store.sleeves.P1_CROWD_BLEND) });
        // Isolated SUPER-D / SUPER-G challenger sleeves (zero impact on P1 v6 baseline above!)
        const rHybNoBh = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, betaHedge: false, ...prevSymsOf(store.sleeves.P1_HYB_NOBH) });
        const rFastQ10 = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, quantileFrac: 0.10, betaHedge: false, ...prevSymsOf(store.sleeves.P1_FAST_Q10_3T) });
        const rClv7T = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, clvWeight: 0.15, betaHedge: false, ...prevSymsOf(store.sleeves.P1_CLV_BLEND) });
        const rFastClv = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, quantileFrac: 0.10, clvWeight: 0.15, betaHedge: false, ...prevSymsOf(store.sleeves.P1_FAST_Q10_3T_CLV) });
        // Isolated V2G challenger sleeves (`rvFloor 3%`, `SL+100%w`, `longSL -50%c`, `minDeltaW 0.5%`)
        const rClv7V2 = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false, ...prevSymsOf(store.sleeves.P1_CLV_7T_V2) });
        const rFast3V2 = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, quantileFrac: 0.10, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false, ...prevSymsOf(store.sleeves.P1_FAST_3T_V2) });
        // Isolated V3 Signal-Engine challengers (V2G + SHORT_WATERFALL_DEFERRAL `ret7 < -35%` -> cash-park, Phase 49–49E)
        const rClv7V3 = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false, shortRet7Cap: -0.35, shortDeferMode: 'cash', ...prevSymsOf(store.sleeves.P1_CLV_7T_V3) });
        const rFast3V3 = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, quantileFrac: 0.10, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false, shortRet7Cap: -0.35, shortDeferMode: 'cash', ...prevSymsOf(store.sleeves.P1_FAST_3T_V3) });
        // Isolated V4 Signal-Engine challengers (V3 + resting maker SHORT_TP -35% limit buy-to-cover, Phase 50B–50D)
        const rClv7V4 = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false, shortRet7Cap: -0.35, shortDeferMode: 'cash', ...prevSymsOf(store.sleeves.P1_CLV_7T_V4) });
        const rFast3V4 = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, quantileFrac: 0.10, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false, shortRet7Cap: -0.35, shortDeferMode: 'cash', ...prevSymsOf(store.sleeves.P1_FAST_3T_V4) });
        // Isolated V5 Dimensionless Signal-Engine challengers (`ret7Z < -1.5σ -> cash` + `TP = clamp(6×rv20, 15%, 55%)`, Phase 51A–51B)
        const rClv7V5 = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false, shortRet7ZCap: -1.5, shortDeferMode: 'cash', ...prevSymsOf(store.sleeves.P1_CLV_7T_V5) });
        const rFast3V5 = computeP1Rankings(rowsHyb, dayList, { btcCloses, btcPrice: btcLivePx, quantileFrac: 0.10, clvWeight: 0.15, rvFloorPct: 3.0, betaHedge: false, shortRet7ZCap: -1.5, shortDeferMode: 'cash', ...prevSymsOf(store.sleeves.P1_FAST_3T_V5) });
        // Isolated orthogonal Carry-Acceleration challengers (frozen 1/45 vs V2 2/60 S7<-35% vs V3 2/60 z<-1.5σ)
        const rCarry = computeCarryAccelRanking(rowsCarry, carryDayList, { btcCloses });
        const rCarryV2 = computeCarryAccelRanking(rowsCarry, carryDayList, { btcCloses, shortWindow: 2, longWindow: 60, bufferQuantileFrac: 0.25, shortRet7Cap: -0.35, shortDeferMode: 'cash', ...prevSymsOf(store.sleeves.P1_CARRY_2_60_V2) });
        const rCarryV3 = computeCarryAccelRanking(rowsCarry, carryDayList, { btcCloses, shortWindow: 2, longWindow: 60, bufferQuantileFrac: 0.25, shortRet7ZCap: -1.5, shortDeferMode: 'cash', ...prevSymsOf(store.sleeves.P1_CARRY_2_60_V3) });

        stepP1Daily(store.sleeves.P1_SMART_S3, rS3, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        const hybRot = stepP1Daily(store.sleeves.P1_HYB_GATESPOT, rHyb, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        stepP1Daily(store.sleeves.P1_LIVE_NONBIN, rLive, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        stepP1Daily(store.sleeves.P1_CROWD_BLEND, rCrowd, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        stepP1Daily(store.sleeves.P1_HYB_NOBH, rHybNoBh, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        stepP1Daily(store.sleeves.P1_FAST_Q10_3T, rFastQ10, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        const clv7Rot = stepP1Daily(store.sleeves.P1_CLV_BLEND, rClv7T, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        const clv3Rot = stepP1Daily(store.sleeves.P1_FAST_Q10_3T_CLV, rFastClv, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        const v2_7Rot = stepP1Daily(store.sleeves.P1_CLV_7T_V2, rClv7V2, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        const v2_3Rot = stepP1Daily(store.sleeves.P1_FAST_3T_V2, rFast3V2, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        stepP1Daily(store.sleeves.P1_CLV_7T_V3, rClv7V3, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        stepP1Daily(store.sleeves.P1_FAST_3T_V3, rFast3V3, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        stepP1Daily(store.sleeves.P1_CLV_7T_V4, rClv7V4, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        stepP1Daily(store.sleeves.P1_FAST_3T_V4, rFast3V4, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        stepP1Daily(store.sleeves.P1_CLV_7T_V5, rClv7V5, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        stepP1Daily(store.sleeves.P1_FAST_3T_V5, rFast3V5, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        const carryRot = stepP1Daily(store.sleeves.P1_CARRY_1_45, rCarry, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        stepP1Daily(store.sleeves.P1_CARRY_2_60_V2, rCarryV2, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });
        stepP1Daily(store.sleeves.P1_CARRY_2_60_V3, rCarryV3, { dayMs: lastClosedDayMs, closePricesBySym: closePrices, nowMs });

        // Queue 5-way shadow arena orders on fresh Hybrid + SUPER-X + SUPER-X2 (V2G) + CARRY(1/45) rotations
        const rotBatches = [
          [hybRot, store.sleeves.P1_HYB_GATESPOT, 'P1H'],
          [clv7Rot, store.sleeves.P1_CLV_BLEND, 'P1C7'],
          [clv3Rot, store.sleeves.P1_FAST_Q10_3T_CLV, 'P1C3'],
          [v2_7Rot, store.sleeves.P1_CLV_7T_V2, 'P1V7'],
          [v2_3Rot, store.sleeves.P1_FAST_3T_V2, 'P1V3'],
          [carryRot, store.sleeves.P1_CARRY_1_45, 'P1CRY']
        ];
        const rotLegsAll = [];
        const rotSeen = new Set();
        for (const [rot, sl] of rotBatches) {
          if (!rot?.rotated) continue;
          for (const l of sl.tranches[rot.trancheId]?.legs || []) {
            if (l.stopped || rotSeen.has(l.symbol)) continue;
            rotSeen.add(l.symbol);
            rotLegsAll.push(l);
          }
        }
        const rotSor = await fetchSorRouteMap(rotLegsAll);

        const queueRot = (rot, sl, prefix) => {
          if (!rot?.rotated) return;
          const rotTr = sl.tranches[rot.trancheId];
          const bySym = store.lastExecTelemetry?.bySymbol || {};
          for (const l of rotTr?.legs || []) {
            if (l.stopped) continue;
            const pinnedInfo = bySym[l.symbol] || null;
            const sorR = rotSor.bySym.get(l.symbol) || null;
            const sorInfo = buildSorExecInfo(sorR, pinnedInfo);
            const side = l.side === 'SHORT' ? 'SELL' : 'BUY';
            const pinnedSrc = l.source || 'gate';
            if (pinnedInfo) {
              const pMeta = getLegFeatureMeta(l, pinnedSrc);
              enqueueLimitShadowOrder(store.limitShadow, {
                id: `${prefix}-${rot.trancheId}-${l.symbol}-${lastClosedDayMs}`,
                symbol: l.symbol,
                source: pinnedSrc,
                side,
                notionalUsd: l.notionalUsd,
                execInfo: pinnedInfo,
                ...pMeta,
                sorExMexcVenue: sorR?.exMexcBestVenue || null,
                sorSaved10kBps: sorR?.savedImp10kBps ?? null,
                liqGrade: pinnedInfo.liquidityGrade || null,
                nowMs
              });
              enqueueLimitShadowOrder(store.limitRepegShadow, {
                id: `${prefix}R-${rot.trancheId}-${l.symbol}-${lastClosedDayMs}`,
                symbol: l.symbol,
                source: pinnedSrc,
                side,
                notionalUsd: l.notionalUsd,
                execInfo: pinnedInfo,
                repegMax: 1,
                ...pMeta,
                sorExMexcVenue: sorR?.exMexcBestVenue || null,
                sorSaved10kBps: sorR?.savedImp10kBps ?? null,
                liqGrade: pinnedInfo.liquidityGrade || null,
                nowMs
              });
            }
            const routeInfo = sorInfo || pinnedInfo;
            const routeSrc = sorInfo ? sorR.bestVenue : pinnedSrc;
            if (routeInfo) {
              const sMeta = getLegFeatureMeta(l, routeSrc);
              enqueueLimitShadowOrder(store.limitSorRepegShadow, {
                id: `${prefix}SR-${rot.trancheId}-${l.symbol}-${lastClosedDayMs}`,
                symbol: l.symbol,
                source: routeSrc,
                side,
                notionalUsd: l.notionalUsd,
                execInfo: routeInfo,
                repegMax: 1,
                ...sMeta,
                sorExMexcVenue: sorR?.exMexcBestVenue || null,
                sorSaved10kBps: sorInfo ? (sorR.savedImp10kBps ?? null) : 0,
                quoteAgeMs: sorInfo ? rotSor.ageMs : null,
                liqGrade: routeInfo.liquidityGrade || null,
                nowMs
              });
              enqueueLimitShadowOrder(store.limitPassive5Shadow, {
                id: `${prefix}P5-${rot.trancheId}-${l.symbol}-${lastClosedDayMs}`,
                symbol: l.symbol,
                source: routeSrc,
                side,
                notionalUsd: l.notionalUsd,
                execInfo: routeInfo,
                repegWindowsMs: PASSIVE5_WINDOWS_MS,
                passiveOffsetBps: 5,
                ...sMeta,
                sorExMexcVenue: sorR?.exMexcBestVenue || null,
                sorSaved10kBps: sorInfo ? (sorR.savedImp10kBps ?? null) : 0,
                quoteAgeMs: sorInfo ? rotSor.ageMs : null,
                liqGrade: routeInfo.liquidityGrade || null,
                nowMs
              });
              enqueueLimitShadowOrder(store.limitQueueShadow, {
                id: `${prefix}Q-${rot.trancheId}-${l.symbol}-${lastClosedDayMs}`,
                symbol: l.symbol,
                source: routeSrc,
                side,
                notionalUsd: l.notionalUsd,
                execInfo: routeInfo,
                repegMax: 1,
                queueAheadFrac: 0.04,
                ...sMeta,
                sorExMexcVenue: sorR?.exMexcBestVenue || null,
                sorSaved10kBps: sorInfo ? (sorR.savedImp10kBps ?? null) : 0,
                quoteAgeMs: sorInfo ? rotSor.ageMs : null,
                liqGrade: routeInfo.liquidityGrade || null,
                nowMs
              });
              // Scaled $10k FIFO queue probe (zero extra HTTP calls: reuses exact same routeSrc:symbol trade feed!)
              const info10k = { ...routeInfo, impactTargetBps: Number(routeInfo.impact10kBps ?? routeInfo.impactTargetBps ?? 0) };
              enqueueLimitShadowOrder(store.limitQueue10kShadow, {
                id: `${prefix}Q10K-${rot.trancheId}-${l.symbol}-${lastClosedDayMs}`,
                symbol: l.symbol,
                source: routeSrc,
                side,
                notionalUsd: 10_000,
                execInfo: info10k,
                repegMax: 1,
                queueAheadFrac: 0.04,
                ...sMeta,
                sorExMexcVenue: sorR?.exMexcBestVenue || null,
                sorSaved10kBps: sorInfo ? (sorR.savedImp10kBps ?? null) : 0,
                quoteAgeMs: sorInfo ? rotSor.ageMs : null,
                liqGrade: routeInfo.liquidityGrade || null,
                nowMs
              });
              // 6th live shadow ledger: strict ex-MEXC FIFO queue (OKX/Gate/Bitget only!)
              const exmR = sorR?.exMexcRoute || null;
              const exmInfo = buildSorExecInfo(exmR, pinnedSrc !== 'mexc' ? pinnedInfo : null);
              const exmSrc = exmInfo ? exmR.bestVenue : (pinnedSrc !== 'mexc' ? pinnedSrc : null);
              if (exmInfo && exmSrc && exmSrc !== 'mexc') {
                const xMeta = getLegFeatureMeta(l, exmSrc);
                enqueueLimitShadowOrder(store.limitQueueExMexcShadow, {
                  id: `${prefix}QX-${rot.trancheId}-${l.symbol}-${lastClosedDayMs}`,
                  symbol: l.symbol,
                  source: exmSrc,
                  side,
                  notionalUsd: l.notionalUsd,
                  execInfo: exmInfo,
                  repegMax: 1,
                  queueAheadFrac: 0.04,
                  ...xMeta,
                  sorExMexcVenue: exmSrc,
                  sorSaved10kBps: exmR?.savedImp10kBps ?? 0,
                  quoteAgeMs: exmR ? rotSor.ageMs : null,
                  liqGrade: exmInfo.liquidityGrade || null,
                  nowMs
                });
              }
            }
          }
        };
        for (const [rot, sl, prefix] of rotBatches) queueRot(rot, sl, prefix);
      }

      // One-time live seed so the shadow LIMIT 30m ledger begins collecting real fill data immediately
      if (!store.limitShadow.pending.length && !store.limitShadow.history.length && store.lastExecTelemetry?.bySymbol) {
        const bySym = store.lastExecTelemetry.bySymbol;
        const seedDay = dayKey(nowMs);
        for (const tr of store.sleeves.P1_HYB_GATESPOT.tranches) {
          if (!tr.active) continue;
          for (const l of tr.legs) {
            if (l.stopped || !bySym[l.symbol]) continue;
            enqueueLimitShadowOrder(store.limitShadow, {
              id: `SEED-${seedDay}-${l.symbol}-${l.side}`,
              symbol: l.symbol,
              source: l.source || 'gate',
              side: l.side === 'SHORT' ? 'SELL' : 'BUY',
              notionalUsd: l.notionalUsd,
              execInfo: bySym[l.symbol],
              nowMs
            });
          }
        }
      }

      // One-time live seed so the shadow REPEG 30+30m ledger runs side-by-side immediately
      if (!store.limitRepegShadow.pending.length && !store.limitRepegShadow.history.length && store.lastExecTelemetry?.bySymbol) {
        const bySym = store.lastExecTelemetry.bySymbol;
        const seedDay = dayKey(nowMs);
        const seedSl = store.sleeves.P1_CLV_7T_V2?.tranches?.some((t) => t.active)
          ? store.sleeves.P1_CLV_7T_V2
          : store.sleeves.P1_HYB_GATESPOT;
        for (const tr of seedSl.tranches) {
          if (!tr.active) continue;
          for (const l of tr.legs) {
            if (l.stopped || !bySym[l.symbol]) continue;
            enqueueLimitShadowOrder(store.limitRepegShadow, {
              id: `SEEDR-${seedDay}-${l.symbol}-${l.side}`,
              symbol: l.symbol,
              source: l.source || 'gate',
              side: l.side === 'SHORT' ? 'SELL' : 'BUY',
              notionalUsd: l.notionalUsd,
              execInfo: bySym[l.symbol],
              repegMax: 1,
              nowMs
            });
          }
        }
      }

      // One-time live seed for Stage 1 SOR+REPEG, Passive+5bp, and Stage 2 Queue-Realistic Q-SOR ledgers
      const needSorSeed = !store.limitSorRepegShadow.pending.length && !store.limitSorRepegShadow.history.length;
      const needPass5Seed = !store.limitPassive5Shadow.pending.length && !store.limitPassive5Shadow.history.length;
      const needQueueSeed = !store.limitQueueShadow.pending.length && !store.limitQueueShadow.history.length;
      const needQueueExmSeed = !store.limitQueueExMexcShadow.pending.length && !store.limitQueueExMexcShadow.history.length;
      const needQueue10kSeed = !store.limitQueue10kShadow.pending.length && !store.limitQueue10kShadow.history.length;
      if ((needSorSeed || needPass5Seed || needQueueSeed || needQueueExmSeed || needQueue10kSeed) && store.lastExecTelemetry?.bySymbol) {
        const bySym = store.lastExecTelemetry.bySymbol;
        const seedDay = dayKey(nowMs);
        const seedSl = store.sleeves.P1_CLV_7T_V2?.tranches?.some((t) => t.active)
          ? store.sleeves.P1_CLV_7T_V2
          : store.sleeves.P1_HYB_GATESPOT;
        const seedLegs = [];
        for (const tr of seedSl.tranches) {
          if (!tr.active) continue;
          for (const l of tr.legs) if (!l.stopped && bySym[l.symbol]) seedLegs.push(l);
        }
        const seedSor = await fetchSorRouteMap(seedLegs);
        for (const l of seedLegs) {
          const pinnedInfo = bySym[l.symbol];
          const sorR = seedSor.bySym.get(l.symbol) || null;
          const sorInfo = buildSorExecInfo(sorR, pinnedInfo);
          const routeInfo = sorInfo || pinnedInfo;
          const routeSrc = sorInfo ? sorR.bestVenue : (l.source || 'gate');
          const side = l.side === 'SHORT' ? 'SELL' : 'BUY';
          const sMeta = getLegFeatureMeta(l, routeSrc);
          if (needSorSeed) {
            enqueueLimitShadowOrder(store.limitSorRepegShadow, {
              id: `SEEDSR-${seedDay}-${l.symbol}-${l.side}`,
              symbol: l.symbol,
              source: routeSrc,
              side,
              notionalUsd: l.notionalUsd,
              execInfo: routeInfo,
              repegMax: 1,
              ...sMeta,
              sorExMexcVenue: sorR?.exMexcBestVenue || null,
              sorSaved10kBps: sorInfo ? (sorR.savedImp10kBps ?? null) : 0,
              quoteAgeMs: sorInfo ? seedSor.ageMs : null,
              liqGrade: routeInfo.liquidityGrade || null,
              nowMs
            });
          }
          if (needPass5Seed) {
            enqueueLimitShadowOrder(store.limitPassive5Shadow, {
              id: `SEEDP5-${seedDay}-${l.symbol}-${l.side}`,
              symbol: l.symbol,
              source: routeSrc,
              side,
              notionalUsd: l.notionalUsd,
              execInfo: routeInfo,
              repegWindowsMs: PASSIVE5_WINDOWS_MS,
              passiveOffsetBps: 5,
              ...sMeta,
              sorExMexcVenue: sorR?.exMexcBestVenue || null,
              sorSaved10kBps: sorInfo ? (sorR.savedImp10kBps ?? null) : 0,
              quoteAgeMs: sorInfo ? seedSor.ageMs : null,
              liqGrade: routeInfo.liquidityGrade || null,
              nowMs
            });
          }
          if (needQueueSeed) {
            enqueueLimitShadowOrder(store.limitQueueShadow, {
              id: `SEEDQ-${seedDay}-${l.symbol}-${l.side}`,
              symbol: l.symbol,
              source: routeSrc,
              side,
              notionalUsd: l.notionalUsd,
              execInfo: routeInfo,
              repegMax: 1,
              queueAheadFrac: 0.04,
              ...sMeta,
              sorExMexcVenue: sorR?.exMexcBestVenue || null,
              sorSaved10kBps: sorInfo ? (sorR.savedImp10kBps ?? null) : 0,
              quoteAgeMs: sorInfo ? seedSor.ageMs : null,
              liqGrade: routeInfo.liquidityGrade || null,
              nowMs
            });
          }
          if (needQueue10kSeed) {
            const info10k = { ...routeInfo, impactTargetBps: Number(routeInfo.impact10kBps ?? routeInfo.impactTargetBps ?? 0) };
            enqueueLimitShadowOrder(store.limitQueue10kShadow, {
              id: `SEEDQ10K-${seedDay}-${l.symbol}-${l.side}`,
              symbol: l.symbol,
              source: routeSrc,
              side,
              notionalUsd: 10_000,
              execInfo: info10k,
              repegMax: 1,
              queueAheadFrac: 0.04,
              ...sMeta,
              sorExMexcVenue: sorR?.exMexcBestVenue || null,
              sorSaved10kBps: sorInfo ? (sorR.savedImp10kBps ?? null) : 0,
              quoteAgeMs: sorInfo ? seedSor.ageMs : null,
              liqGrade: routeInfo.liquidityGrade || null,
              nowMs
            });
          }
          if (needQueueExmSeed) {
            const exmR = sorR?.exMexcRoute || null;
            const pinnedSrc = l.source || 'gate';
            const exmInfo = buildSorExecInfo(exmR, pinnedSrc !== 'mexc' ? pinnedInfo : null);
            const exmSrc = exmInfo ? exmR.bestVenue : (pinnedSrc !== 'mexc' ? pinnedSrc : null);
            if (exmInfo && exmSrc && exmSrc !== 'mexc') {
              const xMeta = getLegFeatureMeta(l, exmSrc);
              enqueueLimitShadowOrder(store.limitQueueExMexcShadow, {
                id: `SEEDQX-${seedDay}-${l.symbol}-${l.side}`,
                symbol: l.symbol,
                source: exmSrc,
                side,
                notionalUsd: l.notionalUsd,
                execInfo: exmInfo,
                repegMax: 1,
                queueAheadFrac: 0.04,
                ...xMeta,
                sorExMexcVenue: exmSrc,
                sorSaved10kBps: exmR?.savedImp10kBps ?? 0,
                quoteAgeMs: exmR ? seedSor.ageMs : null,
                liqGrade: exmInfo.liquidityGrade || null,
                nowMs
              });
            }
          }
        }
      }

      store.lastRefreshAt = new Date(nowMs).toISOString();
      store.lastError = null;
      await saveP1Store(store, storePath);
    } catch (err) {
      store.lastError = String(err?.message || err).slice(0, 180);
      await saveP1Store(store, storePath).catch(() => {});
    } finally {
      inFlight = null;
    }
    return store;
  })();
  return inFlight;
}

function summarizeSleeve(sl) {
  const openLegs = [];
  let unrealizedUsd = 0, openLongs = 0, openShorts = 0;
  for (const tr of sl.tranches) {
    if (!tr.active) continue;
    for (const l of tr.legs) {
      if (l.stopped) continue;
      const ret = l.side === 'LONG' ? (l.livePrice / l.entryPrice - 1) : (1 - l.livePrice / l.entryPrice);
      const u = l.notionalUsd * ret;
      unrealizedUsd += u;
      if (l.side === 'LONG') openLongs++; else openShorts++;
      openLegs.push({
        id: `${sl.id}-${tr.id}-${l.symbol}`,
        trancheId: tr.id,
        symbol: l.symbol,
        direction: l.side,
        source: l.source || 'auto',
        entryPrice: l.entryPrice,
        lastPrice: l.livePrice,
        stopPrice: l.stopPrice,
        notionalUsd: l.notionalUsd,
        pcvdRank: l.pcvdRank,
        rv20Pct: l.rv20Pct,
        beta: l.beta ?? 1.0,
        isBetaHedge: Boolean(l.isBetaHedge),
        lsrAccount: l.lsrAccount,
        fundEarnedUsd: Number((l.fundEarnedUsd || 0).toFixed(2)),
        lastFundRatePct: Number(((l.lastFundRate || 0) * 100).toFixed(4)),
        unrealizedUsd: Number(u.toFixed(2)),
        unrealizedPct: Number((ret * 100).toFixed(2)),
        openedAt: l.openedAt
      });
    }
  }
  const equity = Number((sl.equity + unrealizedUsd).toFixed(2));
  const wins = sl.closedLog.filter((c) => c.netPnlUsd > 0);
  const losses = sl.closedLog.filter((c) => c.netPnlUsd <= 0);
  const lossAbs = Math.abs(losses.reduce((s, c) => s + c.netPnlUsd, 0));
  const winSum = wins.reduce((s, c) => s + c.netPnlUsd, 0);
  return {
    id: sl.id,
    startBalance: sl.startBalance,
    equity,
    roiPct: Number((((equity - sl.startBalance) / sl.startBalance) * 100).toFixed(2)),
    realizedPriceUsd: Number(sl.realizedPriceUsd.toFixed(2)),
    realizedFundingUsd: Number(sl.realizedFundingUsd.toFixed(2)),
    unrealizedPriceUsd: Number(unrealizedUsd.toFixed(2)),
    longFundingUsd: Number(sl.longFundingUsd.toFixed(2)),
    shortFundingUsd: Number(sl.shortFundingUsd.toFixed(2)),
    totalFeesUsd: Number(sl.totalFeesUsd.toFixed(2)),
    tranchesActive: sl.tranches.filter((t) => t.active).length,
    tranchesTotal: sl.tranches.length,
    openCount: openLegs.length,
    openLongs,
    openShorts,
    closedCount: sl.closedLog.length,
    winRatePct: sl.closedLog.length ? Number(((wins.length / sl.closedLog.length) * 100).toFixed(1)) : 0,
    profitFactor: lossAbs > 0 ? Number((winSum / lossAbs).toFixed(2)) : 0,
    shortSlCount: sl.shortSlCount || 0,
    shortTpCount: sl.shortTpCount || 0,
    chopExitCount: sl.chopExitCount || 0,
    lastBtcVolScale: sl.lastBtcVolScale || 1,
    lastNetBeta: sl.lastNetBeta || 0,
    openLegs,
    closedLog: sl.closedLog.slice(0, 60)
  };
}

export async function getWalletP1Scorecard(storePath = DEFAULT_STORE_PATH) {
  const store = await loadP1Store(storePath);
  const execBySym = store.lastExecTelemetry?.bySymbol || {};
  const sleeves = {};
  for (const id of P1_SLEEVES) {
    const sum = summarizeSleeve(store.sleeves[id]);
    sum.openLegs = sum.openLegs.map((l) => (execBySym[l.symbol] ? { ...l, exec: execBySym[l.symbol] } : l));
    sleeves[id] = sum;
  }
  const primary = sleeves[store.primarySleeve] || sleeves.P1_HYB_GATESPOT;
  return {
    name: store.name,
    startedAt: store.startedAt,
    primarySleeve: store.primarySleeve,
    lastRefreshAt: store.lastRefreshAt,
    lastPoolCount: store.lastPoolCount,
    lastCoverage: store.lastCoverage,
    execTelemetry: store.lastExecTelemetry || null,
    dislocations: store.lastDislocations || [],
    limitShadow: summarizeLimitShadow(store.limitShadow),
    limitRepegShadow: summarizeLimitShadow(store.limitRepegShadow),
    limitSorRepegShadow: summarizeLimitShadow(store.limitSorRepegShadow),
    limitPassive5Shadow: summarizeLimitShadow(store.limitPassive5Shadow),
    limitQueueShadow: summarizeLimitShadow(store.limitQueueShadow),
    limitQueueExMexcShadow: summarizeLimitShadow(store.limitQueueExMexcShadow),
    limitQueue10kShadow: summarizeLimitShadow(store.limitQueue10kShadow),
    lastError: store.lastError,
    ...primary,
    sleeves
  };
}

async function fetchTradesForPending(pending, { gateMap, okxMap, mexcMap }) {
  // Sort oldest-first and raise cap 40 -> 80 so rotation bursts never starve resting orders
  const sorted = [...(pending || [])].sort((a, b) => Number(a?.placedAtMs || 0) - Number(b?.placedAtMs || 0));
  const keys = [...new Set(sorted.map((o) => `${o.source}:${o.symbol}`))].slice(0, 80);
  const out = {};
  await mapConc(keys, 4, async (k) => {
    const [venue, sym] = k.split(':');
    // Never default missing contract multiplier to 1 (prevents 100x–10,000x fake trade USD!)
    let mult = 1;
    if (venue === 'gate') {
      mult = Number(gateMap.get(sym)?.quantoMultiplier || 0);
      if (!(mult > 0)) return;
    } else if (venue === 'okx') {
      mult = Number(okxMap.get(sym)?.ctVal || 0);
      if (!(mult > 0)) return;
    } else if (venue === 'mexc') {
      mult = Number(mexcMap.get(sym)?.contractSize || 0);
      if (!(mult > 0)) return;
    }
    out[k] = await fetchVenueRecentTrades(sym, venue, { limit: 100, contractMult: mult });
  });
  return out;
}

/**
 * Lightweight 60s tick: advances pending shadow execution ledgers using cached ticker maps
 * (and bounded public `/trades` polls ONLY when `limitQueueShadow` has pending orders).
 */
export async function tickShadowLimitOrdersFast({
  storePath = DEFAULT_STORE_PATH,
  nowMs = Date.now()
} = {}) {
  const store = await loadP1Store(storePath);
  const hasPendingLimits = Boolean(
    store.limitShadow?.pending?.length || store.limitRepegShadow?.pending?.length
    || store.limitSorRepegShadow?.pending?.length || store.limitPassive5Shadow?.pending?.length
    || store.limitQueueShadow?.pending?.length || store.limitQueueExMexcShadow?.pending?.length
    || store.limitQueue10kShadow?.pending?.length
  );
  const needWickCheck = !inFlight && (nowMs - (store.lastWickCheckAtMs || 0) >= WICK_CHECK_INTERVAL_MS);
  if (!hasPendingLimits && !needWickCheck) {
    return { skipped: true };
  }
  if (!hasPendingLimits && needWickCheck) {
    const wick = await runP1WickParityCheck(store, { nowMs }).catch(() => ({ skipped: true, tpHits: 0, slHits: 0 }));
    if (!wick.skipped) await saveP1Store(store, storePath);
    return { skipped: false, wickOnly: true, wick };
  }
  const [gateRes, okxRes, mexcRes, bgRes] = await Promise.allSettled([
    fetchGateTickerMap(),
    fetchOkxTickerMap(),
    fetchMexcTickerMap(),
    fetchBitgetTickerMap()
  ]);
  const gateMap = gateRes.status === 'fulfilled' ? gateRes.value.bySymbol : new Map();
  const okxMap = okxRes.status === 'fulfilled' ? okxRes.value.bySymbol : new Map();
  const mexcMap = mexcRes.status === 'fulfilled' ? mexcRes.value.bySymbol : new Map();
  const liveByVenue = {};
  const liveBySym = {};
  for (const [src, res] of [['gate', gateRes], ['okx', okxRes], ['mexc', mexcRes], ['bitget', bgRes]]) {
    if (res.status !== 'fulfilled') continue;
    for (const [sym, e] of res.value.bySymbol.entries()) {
      if (!(e.price > 0)) continue;
      if (!liveByVenue[sym]) liveByVenue[sym] = {};
      liveByVenue[sym][src] = { price: e.price };
      if (!liveBySym[sym]) liveBySym[sym] = { price: e.price };
    }
  }
  const out = tickLimitShadowOrders(store.limitShadow, liveByVenue, liveBySym, { nowMs });
  const outR = tickLimitShadowOrders(store.limitRepegShadow, liveByVenue, liveBySym, { nowMs });
  const outSR = tickLimitShadowOrders(store.limitSorRepegShadow, liveByVenue, liveBySym, { nowMs });
  const outP5 = tickLimitShadowOrders(store.limitPassive5Shadow, liveByVenue, liveBySym, { nowMs });
  let outQ = { filled: 0, partialExpired: 0, expired: 0, repegged: 0, stillPending: 0 };
  let outQX = { filled: 0, partialExpired: 0, expired: 0, repegged: 0, stillPending: 0 };
  let outQ10 = { filled: 0, partialExpired: 0, expired: 0, repegged: 0, stillPending: 0 };
  const hadQueue = Boolean(store.limitQueueShadow?.pending?.length || store.limitQueueExMexcShadow?.pending?.length || store.limitQueue10kShadow?.pending?.length);
  if (hadQueue) {
    const combinedPend = [...(store.limitQueueShadow?.pending || []), ...(store.limitQueueExMexcShadow?.pending || []), ...(store.limitQueue10kShadow?.pending || [])];
    const qTrades = await fetchTradesForPending(combinedPend, { gateMap, okxMap, mexcMap });
    if (store.limitQueueShadow?.pending?.length) outQ = tickLimitShadowOrdersWithTrades(store.limitQueueShadow, qTrades, liveByVenue, liveBySym, { nowMs });
    if (store.limitQueueExMexcShadow?.pending?.length) outQX = tickLimitShadowOrdersWithTrades(store.limitQueueExMexcShadow, qTrades, liveByVenue, liveBySym, { nowMs });
    if (store.limitQueue10kShadow?.pending?.length) outQ10 = tickLimitShadowOrdersWithTrades(store.limitQueue10kShadow, qTrades, liveByVenue, liveBySym, { nowMs });
  }
  let wickRes = { skipped: true, tpHits: 0, slHits: 0 };
  if (needWickCheck) {
    wickRes = await runP1WickParityCheck(store, { nowMs }).catch(() => ({ skipped: true, tpHits: 0, slHits: 0 }));
  }
  const dirty = hadQueue || !wickRes.skipped
    || out.filled > 0 || out.expired > 0 || out.repegged > 0
    || outR.filled > 0 || outR.expired > 0 || outR.repegged > 0
    || outSR.filled > 0 || outSR.expired > 0 || outSR.repegged > 0
    || outP5.filled > 0 || outP5.expired > 0 || outP5.repegged > 0
    || outQ.filled > 0 || outQ.partialExpired > 0 || outQ.expired > 0 || outQ.repegged > 0
    || outQX.filled > 0 || outQX.partialExpired > 0 || outQX.expired > 0 || outQX.repegged > 0
    || outQ10.filled > 0 || outQ10.partialExpired > 0 || outQ10.expired > 0 || outQ10.repegged > 0;
  if (dirty) await saveP1Store(store, storePath);
  return { limit: out, repeg: outR, sorRepeg: outSR, passive5: outP5, queue: outQ, queueExMexc: outQX, queue10k: outQ10, wick: wickRes };
}
