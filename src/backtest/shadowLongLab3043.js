/**
 * Isolated Port-3043 + R17/R18 Full-Engine Shadow Suite (#42–#48 · Native 3040 · Paper-Only)
 *
 * Copies the COMPLETE native port-3040 Vanilla A-Control engine:
 *   - Full multi-exchange scanner snapshots (ALL tokens, real Spot/Perp CVD, OI, funding, L2 book)
 *   - Full Vanilla A-Control sizing & exit rules ($1,000 start, $100 × 3x = $300 notional,
 *     max 10 open, 1 open/symbol, 8h max hold, TP1→BE 50/50 scale-out, 0.12% RT parity fee)
 *   - Dual brutal-honesty accounting (`honestEquity040`: 0.40% RT + 2.0% SL gap overshoot)
 *   - Full 4-layer `walletAMlMonitor` active monitor & close-writer (`SL_CAP_15`, `MonV2` P(SL)>=0.55,
 *     `M5_FLIP_CUT`, causal online `Ridge(100)+Logit(25)` brain, `ML_STAGNANT_CUT`)
 *   - Exact Binance `1m` intrabar wick check (SL before TP) when listed
 *   - Causal lagged FNG (>= 1d lag, `null` strictly distinct from real `0`)
 *
 * ZERO edits to locked files (`stateMachine.js`, `#27–#29`, `Wallet A-Lab #1–#26`, `P1/V5`, `U1`,
 * `Q-10K`, `paperLogger.js`, `data/paper_trades.json`, `research/vanilla_timing_lab/` / port 3043).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { readJsonStoreSafe, writeJsonStoreAtomic } from './safeJsonStore.js';
import {
  WALLET_A_SL_CAP_FRAC,
  fitOnlineWalletABrain,
  evaluateWalletAMlMonitor,
  loadWalletAMonV2,
  loadMarketBreadthFromCore25
} from '../engine/walletAMlMonitor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
export const DEFAULT_LONG_LAB_3043_STORE_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_long_lab_3043.json');
export const DEFAULT_CONTROL_READONLY_PATH = path.join(ROOT_DIR, 'data', 'paper_trades.json');
export const DEFAULT_BEAST_READONLY_PATH = path.join(ROOT_DIR, 'data', 'paper_trades_beast.json');
export const DEFAULT_FNG_CACHE_PATH = path.join(os.homedir(), 'token_scanner_cache', 'frontier_data', 'fng.json');

const M1_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const START_BAL = 1000;
const MARGIN_USD = 100;
const LEVERAGE = 3;
const NOTIONAL_USD = MARGIN_USD * LEVERAGE; // $300 exact Vanilla A-Control parity
const MAX_OPEN = 10;
const MAX_HOLD_MS = 8 * HOUR_MS;
const TP1_SCALE = 0.5;
const VANILLA_RT_FEE_PCT = 0.12;
const HONEST_RT_FEE_PCT = 0.40;
const HONEST_SL_OVERSHOOT = 0.02;

// Exact port-3043 (`v4_3/PREREG_LOCK_v4_3.json`) safety guards
export const BLOCKED_HIGH_STATES = Object.freeze(new Set([
  'SQUEEZE_TRAP',
  'CAPITULATION_FLIP',
  'STRONG_SHORT',
  'FLIP_SHORT',
  'NEAR_EXHAUSTION'
]));
export const SHORT_VETO_CODES = Object.freeze(new Set([
  'VETO_SQUEEZE_TRAP',
  'VETO_FUNDING_CLOCK'
]));
export const R17_CLIFF_PRE_MS = M1_MS; // tightened by 329c OOS: [ft - 1m, ft + 1m)
export const R17_CLIFF_POST_MS = M1_MS;
export const R17_CLIFF_RATE_THRESHOLD = -0.0005; // -5 bps known-prior rate
export const R17_CLIFF_MAX_WAIT_MS = 10 * M1_MS;

const VANILLA_STATES = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']);

const finite = (v) => v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v));
const num = (v) => Number(v);
const fmtPx = (n) => Number(Number(n).toPrecision(6));
const calcLegPct = (dir, entry, exit) => (dir === 'SHORT' ? ((entry - exit) / entry) * 100 : ((exit - entry) / entry) * 100);

export const LONG_LAB_3043_BOOKS = Object.freeze([
  {
    id: 'L42_CTRL_VANILLA_ML',
    label: '#42 3040 Ctrl Copy (Vanilla + ML)',
    rules: 'Exact Wallet A Control copy (SL/CF/FS/SS) · $100×3x · 8h TP1→BE · 4-layer ML + SLcap15',
    slMode: 'VANILLA',
    ssMode: 'VANILLA',
    useR17Cliff: false,
    useR18Suite: false,
    requireFng40ForR18: false
  },
  {
    id: 'L43_3043_C1_EARLY72_ML',
    label: '#43 3043 C1 Early72 (Full ML)',
    rules: 'Vanilla A + 3043 C1 (longScore>=72, BOS/SQZ/REAL_MOM, spotCVD>=10) · 4-layer ML + SLcap15',
    slMode: 'C1_EARLY72',
    ssMode: 'VANILLA',
    useR17Cliff: false,
    useR18Suite: false,
    requireFng40ForR18: false
  },
  {
    id: 'L44_3043_C2_PREBOS68_ML',
    label: '#44 3043 C2 Pre-BOS 68 (Full ML)',
    rules: 'Vanilla A + 3043 C2 (pre-BOS >=VWAP UPTREND, OI>=1%, score>=68) · 4-layer ML + SLcap15',
    slMode: 'C2_PREBOS68',
    ssMode: 'VANILLA',
    useR17Cliff: false,
    useR18Suite: false,
    requireFng40ForR18: false
  },
  {
    id: 'L45_3043_S1_EARLY72_ML',
    label: '#45 3043 S1 Short72 (Full ML)',
    rules: 'Vanilla A + 3043 S1 (shortScore>=72, <VWAP, airPocket/BOS, spotCVD<=-6) · 4-layer ML + SLcap15',
    slMode: 'VANILLA',
    ssMode: 'S1_EARLY72',
    useR17Cliff: false,
    useR18Suite: false,
    requireFng40ForR18: false
  },
  {
    id: 'L46_3043_COMBO_R17_CLIFF',
    label: '#46 3043 C1+C2+S1 + R17 Cliff',
    rules: 'Vanilla A + 3043 C1+C2+S1 + R17 [ft-1m,ft+1m) cliff guard (prevFR<=-5bp) · 4-layer ML',
    slMode: 'C1_OR_C2',
    ssMode: 'S1_EARLY72',
    useR17Cliff: true,
    useR18Suite: false,
    requireFng40ForR18: false
  },
  {
    id: 'L47_R18_SUITE_R17_ML',
    label: '#47 R18 Suite (H1-H4) + R17',
    rules: 'Vanilla A + R18 15m proxy (VolCompRS/Pullback/NegFundIgn/SFP-Low) + R17 cliff · 4-layer ML',
    slMode: 'VANILLA',
    ssMode: 'VANILLA',
    useR17Cliff: true,
    useR18Suite: true,
    requireFng40ForR18: false
  },
  {
    id: 'L48_R18_FNG40_R17_ML',
    label: '#48 R18 (FNG>=40) + R17',
    rules: 'Same as #47, but R18 H1-H4 Long entries gated on lagged FNG>=40 (R15/R18 rough diamond)',
    slMode: 'VANILLA',
    ssMode: 'VANILLA',
    useR17Cliff: true,
    useR18Suite: true,
    requireFng40ForR18: true
  }
]);

function emptyBook(def) {
  return {
    id: def.id,
    label: def.label,
    rules: def.rules,
    startBalance: START_BAL,
    equity: START_BAL,
    honestEquity040: START_BAL,
    peakEquity: START_BAL,
    maxDrawdownPct: 0,
    peakHonestEquity040: START_BAL,
    maxHonestDrawdownPct: 0,
    realizedPnlUsd: 0,
    realizedHonestPnlUsd: 0,
    openTrades: [],
    closedTrades: [],
    pendingCliffEntries: [],
    ownBrain: null,
    mlDecisions: [],
    mlExits: 0,
    cliffDeferrals: 0,
    cliffFilled: 0,
    cliffExpired: 0,
    skippedByFng: 0,
    missingInputSkips: 0
  };
}

export function createEmptyLongLab3043Store(nowMs = Date.now(), controlBrainSeed = null) {
  const books = {};
  for (const def of LONG_LAB_3043_BOOKS) books[def.id] = emptyBook(def);
  return {
    schemaVersion: 'long_lab_3043_full_engine_v1',
    name: 'Port-3043 + R17/R18 Full-Engine Vanilla A-Control Shadow Suite (#42–#48)',
    startedAt: new Date(nowMs).toISOString(),
    isolatedFrom: ['Wallet A (Control)', 'paperLogger.js', 'stateMachine.js', '#27–#29', 'Wallet A-Lab #1–#26', 'CORE25 #30–#34', 'Vanilla ML #35–#37', 'Beast #38–#41', 'P1/V5', 'U1', 'Q-10K', 'port 3043 v4_3'],
    controlBrainSeed,
    lastRefreshAt: null,
    lastScanSource: null,
    lastFng: null,
    lastFngSource: 'missing',
    lastFlushPct: null,
    lastBreadthPct: null,
    lastErrors: [],
    books
  };
}

/**
 * Exact `v4_3/observer_v4_3.mjs` `C1_SL_SCORE72_EARLY`, `C2_HOLD_PRE_BOS_68`, `S1_SS_SCORE72_EARLY`
 * evaluators using the FULL native `3040` `evaluateToken()` output (zero missing spot/OI when venue supplies them).
 */
export function evaluate3043Signals(token) {
  const out = { c1: false, c2: false, s1: false, missingForC: false };
  if (!token || !(num(token.price) > 0)) return out;
  const code = token.state?.code;
  const blocked = BLOCKED_HIGH_STATES.has(code);
  const vetoes = Array.isArray(token.vetoes) ? token.vetoes : [];
  const shortVetoed = vetoes.some((v) => SHORT_VETO_CODES.has(typeof v === 'string' ? v : v?.code));
  const m = token.metrics || {};
  const st = m.structure || {};
  const vol = m.volRegime || {};
  const vp = m.volumeProfile || {};
  const px = num(token.price);
  const vwap = num(m.vwap || 0);
  const aboveVwap = vwap > 0 && px >= vwap;
  const belowVwap = vwap > 0 && px < vwap;
  const trigStruct = Boolean(st.bosBullish || vol.isSqueeze || token.quadrant?.code === 'REAL_MOMENTUM');

  const spotCvd = finite(m.spotCvdSlope) ? num(m.spotCvdSlope) : null;
  const perpCvd = finite(m.perpCvdSlope) ? num(m.perpCvdSlope) : null;
  const fundingRate = finite(m.fundingRatePct) ? num(m.fundingRatePct) / 100 : null;
  const oiChg = finite(m.oiChangePct) ? num(m.oiChangePct) : null;
  const longScore = finite(token.longScore) ? num(token.longScore) : null;
  const shortScore = finite(token.shortScore) ? num(token.shortScore) : null;

  if (spotCvd === null || fundingRate === null) {
    if (longScore !== null && longScore >= 68) out.missingForC = true;
  } else {
    if (!blocked && spotCvd >= 10 && trigStruct && fundingRate <= 0.00025 && longScore !== null && longScore >= 72) {
      out.c1 = true;
    }
    if (
      !blocked &&
      aboveVwap &&
      st.trend === 'UPTREND' &&
      spotCvd >= 10 &&
      perpCvd !== null && perpCvd >= 5 &&
      fundingRate <= 0.00025 &&
      oiChg !== null && oiChg >= 1 &&
      longScore !== null && longScore >= 68 &&
      m.oiDivergenceBearish !== true &&
      !st.chochBearish
    ) {
      out.c2 = true;
    }
  }
  if (!shortVetoed && belowVwap && (vp.inAirPocket || st.bosBearish) && spotCvd !== null && spotCvd <= -6 && shortScore !== null && shortScore >= 72) {
    out.s1 = true;
  }
  return out;
}

/**
 * Exact `R17` ex-funding settlement-cliff guard (`[ft - 1m, ft + 1m)` when `prevFundingRate <= -5 bp`).
 * Purely causal: uses ONLY known-prior funding rate (`prevFundingRate`).
 */
export function evaluateR17CliffGuard(nowMs, { prevFundingRate, nextFundingTimeMs } = {}) {
  if (!finite(prevFundingRate) || !finite(nextFundingTimeMs) || num(nextFundingTimeMs) <= 0) {
    return { deferred: false, status: 'UNKNOWN_FUNDING_STATE', clearAtMs: null };
  }
  const fr = num(prevFundingRate);
  const ft = num(nextFundingTimeMs);
  if (fr > R17_CLIFF_RATE_THRESHOLD) {
    return { deferred: false, status: 'RATE_ABOVE_THRESHOLD_NO_DEFER', clearAtMs: null };
  }
  const winStart = ft - R17_CLIFF_PRE_MS;
  const winEnd = ft + R17_CLIFF_POST_MS;
  if (nowMs >= winStart && nowMs < winEnd) {
    return { deferred: true, status: 'DEFERRED_CLIFF_GATE', clearAtMs: winEnd, settlementTsMs: ft };
  }
  return { deferred: false, status: 'CLEAR', clearAtMs: null };
}

/**
 * Native 15m-candle adaptation of R18's 4 Long hypotheses (explicitly tagged `15m_live_proxy_of_R18_1m`).
 * Fails closed whenever required candle history, quote volume, funding, OI, or flow is missing!
 */
export function evaluateR18SuiteOn15m(token, snapshot) {
  const hits = [];
  const candles = Array.isArray(snapshot?.candles) ? snapshot.candles : [];
  if (candles.length < 30 || !token || !(num(token.price) > 0)) return hits;
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const cm = num(last.close);
  const om = num(last.open);
  const hm = num(last.high);
  const lm = num(last.low);
  if (!(cm > 0 && om > 0 && hm >= lm && lm > 0)) return hits;

  const m = token.metrics || {};
  const qv24 = num(token.quoteVolume24h || 0);
  if (qv24 < 5_000_000) return hits;
  const prevFund = finite(m.fundingRatePct) ? num(m.fundingRatePct) / 100 : null;
  const oiChg = finite(m.oiChangePct) ? num(m.oiChangePct) : null;
  const perpCvd = finite(m.perpCvdSlope) ? num(m.perpCvdSlope) : null;
  const spotCvd = finite(m.spotCvdSlope) ? num(m.spotCvdSlope) : null;
  const btcRsPct = finite(m.btcRelativeStrengthPct) ? num(m.btcRelativeStrengthPct) : null;
  const clv = hm > lm ? (cm - lm) / (hm - lm) : 0.5;
  const q1Bar = hm > lm ? (2 * clv - 1) : 0; // candle-location aggressor proxy when tick tape absent
  const n = candles.length;

  const barQv = (c) => {
    const qv = num(c.quoteVolume ?? (num(c.volume || 0) * num(c.close || 0)));
    return Number.isFinite(qv) && qv > 0 ? qv : 0;
  };
  const meanTr = (startIdx, endIdx) => {
    let sum = 0, cnt = 0;
    for (let i = Math.max(0, startIdx); i <= Math.min(n - 1, endIdx); i++) {
      const ci = candles[i];
      if (num(ci.close) > 0 && num(ci.high) >= num(ci.low)) {
        sum += (num(ci.high) - num(ci.low)) / num(ci.close);
        cnt++;
      }
    }
    return cnt > 0 ? sum / cnt : 0;
  };
  const sumQv = (startIdx, endIdx) => {
    let sum = 0;
    for (let i = Math.max(0, startIdx); i <= Math.min(n - 1, endIdx); i++) sum += barQv(candles[i]);
    return sum;
  };

  // H1_VOL_COMP_RS_BREAK: requires full 72h (288 × 15m bars) + BTC RS >= +2% + 24h breakout + 4h vol surge
  if (n >= 288 && btcRsPct !== null && btcRsPct >= 2.0 && cm > num(prev.close) && q1Bar >= 0.10) {
    const atr12 = meanTr(n - 48, n - 1);
    const atr72 = meanTr(n - 288, n - 1);
    const qv4 = sumQv(n - 16, n - 1);
    const qv72 = sumQv(n - 288, n - 17);
    let hi24 = -Infinity;
    for (let i = n - 97; i < n - 1; i++) if (num(candles[i].high) > hi24) hi24 = num(candles[i].high);
    if (atr72 > 0 && atr12 / atr72 <= 0.65 && qv72 > 0 && qv4 >= 1.5 * (qv72 / 17) && cm > hi24) {
      hits.push('H1_VOL_COMP_RS_BREAK');
    }
  }

  // H2_PULLBACK_RECLAIM: 4h impulse >= +4%, OI up >= +1%, FR <= +2bp, 30–65% retrace, reclaim bar
  if (n >= 20 && prevFund !== null && prevFund <= 0.0002 && oiChg !== null && oiChg >= 1.0 && cm > om && clv >= 0.65 && q1Bar >= 0.20) {
    const base4 = num(candles[n - 17].close);
    if (base4 > 0 && (cm - base4) / base4 >= 0.04) {
      let hi4 = -Infinity, lo4 = Infinity;
      for (let i = n - 17; i < n - 1; i++) {
        hi4 = Math.max(hi4, num(candles[i].high));
        lo4 = Math.min(lo4, num(candles[i].low));
      }
      const rng4 = hi4 - lo4;
      const retFrac = rng4 > 0 ? (hi4 - lm) / rng4 : 0;
      const cooledPrev = perpCvd === null || perpCvd <= 12; // avoid chasing peak blow-off
      if (retFrac >= 0.30 && retFrac <= 0.65 && cm > num(prev.high) && cooledPrev) {
        hits.push('H2_PULLBACK_RECLAIM');
      }
    }
  }

  // H3_NEG_FUND_QUIET_IGNITION: FR <= -3bp, quiet 2h base (<=3%), OI >= +2%, volume >= 2x 15h avg, break 1h high
  if (n >= 64 && prevFund !== null && prevFund <= -0.0003 && oiChg !== null && oiChg >= 2.0 && q1Bar >= 0.20 && (spotCvd === null || spotCvd >= 0)) {
    const c2h = num(candles[n - 9].close);
    if (c2h > 0 && Math.abs((cm - c2h) / c2h) <= 0.03 && cm > num(prev.close)) {
      const avgQv60 = sumQv(n - 61, n - 2) / 60;
      let hi1h = -Infinity;
      for (let i = n - 5; i < n - 1; i++) hi1h = Math.max(hi1h, num(candles[i].high));
      if (avgQv60 > 0 && barQv(last) >= 2.0 * avgQv60 && cm > hi1h) {
        hits.push('H3_NEG_FUND_QUIET_IGNITION');
      }
    }
  }

  // H4_SFP_LOW_SWEEP: sweep below 6h low, close back above low*1.001, clv>=0.70, vol >= 2.5x avg, FR <= +2bp
  if (n >= 97 && prevFund !== null && prevFund <= 0.0002 && q1Bar >= 0.15 && clv >= 0.70) {
    const c24 = num(candles[n - 97].close);
    if (c24 > 0 && (cm - c24) / c24 >= -0.20) {
      let lo6 = Infinity;
      for (let i = n - 25; i < n - 1; i++) lo6 = Math.min(lo6, num(candles[i].low));
      const avgQv60 = sumQv(Math.max(0, n - 61), n - 2) / Math.min(60, n - 2);
      if (Number.isFinite(lo6) && lm < lo6 && cm >= lo6 * 1.001 && avgQv60 > 0 && barQv(last) >= 2.5 * avgQv60) {
        hits.push('H4_SFP_LOW_SWEEP');
      }
    }
  }
  return hits;
}

function buildFallbackLongPlan(token) {
  const px = num(token.price);
  const st = token.metrics?.structure || {};
  const atr = num(token.metrics?.volRegime?.atr) > 0 ? num(token.metrics.volRegime.atr) : px * 0.015;
  if (token.tradePlan?.direction === 'LONG' && token.tradePlan.stopLoss > 0 && token.tradePlan.tp1 > 0 && token.tradePlan.tp2 > 0) {
    return token.tradePlan;
  }
  const rawSl = (num(st.lastHigherLow) > 0 ? num(st.lastHigherLow) : px - atr * 1.6) * 0.998;
  return {
    direction: 'LONG',
    entryZone: fmtPx(px),
    stopLoss: fmtPx(Math.min(px - atr * 1.1, Math.max(px - atr * 2.8, rawSl))),
    tp1: fmtPx(px + atr * 1.5),
    tp2: fmtPx(px + atr * 3.2)
  };
}

function buildFallbackShortPlan(token) {
  const px = num(token.price);
  const st = token.metrics?.structure || {};
  const atr = num(token.metrics?.volRegime?.atr) > 0 ? num(token.metrics.volRegime.atr) : px * 0.015;
  if (token.tradePlan?.direction === 'SHORT' && token.tradePlan.stopLoss > 0 && token.tradePlan.tp1 > 0 && token.tradePlan.tp2 > 0) {
    return token.tradePlan;
  }
  const rawSl = (num(st.recentSwingHigh) > 0 ? num(st.recentSwingHigh) : px + atr * 1.6) * 1.002;
  return {
    direction: 'SHORT',
    entryZone: fmtPx(px),
    stopLoss: fmtPx(Math.max(px + atr * 1.1, Math.min(px + atr * 2.8, rawSl))),
    tp1: fmtPx(px - atr * 1.5),
    tp2: fmtPx(px - atr * 3.2)
  };
}

function computeBookMtmEquity(book, priceBySym, useHonest = false) {
  let unr = 0;
  for (const t of book.openTrades || []) {
    const px = priceBySym.get(t.symbol) || t.lastPrice || t.entryPrice;
    if (!(px > 0 && t.entryPrice > 0)) continue;
    const rawPct = t.tp1Filled
      ? calcLegPct(t.direction, t.entryPrice, t.tp1) * TP1_SCALE + calcLegPct(t.direction, t.entryPrice, px) * (1 - TP1_SCALE)
      : calcLegPct(t.direction, t.entryPrice, px);
    unr += (rawPct / 100) * NOTIONAL_USD;
  }
  const baseEq = useHonest ? book.honestEquity040 : book.equity;
  return Math.max(0, baseEq + unr);
}

function openTradeInBook(book, token, stateLabel, plan, nowMs, {
  isR18 = false,
  cliffDeferred = false,
  deferredFromMs = null,
  fngNow = null,
  entryPriceOverride = null
} = {}) {
  const px = entryPriceOverride > 0 ? entryPriceOverride : num(token.price);
  if (!(px > 0) || !plan || !(num(plan.stopLoss) > 0 && num(plan.tp1) > 0 && num(plan.tp2) > 0)) return false;
  if (book.openTrades.length >= MAX_OPEN || book.openTrades.some((o) => o.symbol === token.symbol)) return false;

  const dir = plan.direction === 'SHORT' ? 'SHORT' : 'LONG';
  const isL = dir === 'LONG';
  const ratio = num(token.price) > 0 ? px / num(token.price) : 1;
  const rawSl = num(plan.stopLoss) * ratio;
  const rawSlDistFrac = Math.abs((px - rawSl) / px);
  const slCapped = rawSlDistFrac > WALLET_A_SL_CAP_FRAC;
  const effSl = slCapped
    ? fmtPx(isL ? px * (1 - WALLET_A_SL_CAP_FRAC) : px * (1 + WALLET_A_SL_CAP_FRAC))
    : fmtPx(rawSl);

  book.openTrades.push({
    id: `${book.id}-${token.symbol}-${nowMs}`,
    symbol: token.symbol,
    exchange: token.exchange || 'UNKNOWN',
    state: stateLabel,
    signalSource: isR18 ? 'R18_15M_PROXY' : (stateLabel.startsWith('C1_') || stateLabel.startsWith('C2_') || stateLabel.startsWith('S1_') ? 'PORT_3043_RULE' : 'VANILLA_CONTROL'),
    direction: dir,
    convictionScore: token.convictionScore ?? null,
    entryTime: new Date(nowMs).toISOString(),
    entryPrice: px,
    lastPrice: px,
    stopLoss: effSl,
    initialStopLoss: effSl,
    rawStopLoss: fmtPx(rawSl),
    slCapped,
    tp1: fmtPx(num(plan.tp1) * ratio),
    tp2: fmtPx(num(plan.tp2) * ratio),
    tp1Filled: false,
    mfePct: 0,
    maePct: 0,
    cliffDeferred,
    deferredFromMs,
    entryFng: fngNow,
    marginUsd: MARGIN_USD,
    leverage: LEVERAGE,
    notionalUsd: NOTIONAL_USD,
    snapshotMetrics: {
      fundingRatePct: token.metrics?.fundingRatePct,
      fundingVelocityPct: token.metrics?.fundingVelocityPct,
      oiChangePct: token.metrics?.oiChangePct,
      spotCvdSlope: token.metrics?.spotCvdSlope,
      perpCvdSlope: token.metrics?.perpCvdSlope,
      zScore: token.metrics?.zScore,
      obiPct: token.metrics?.orderBook?.obiPct,
      quadrant: token.quadrant?.code
    }
  });
  return true;
}

/**
 * Pure transition step (100% deterministic & unit-testable, zero network).
 */
export function processLongLab3043Tick(store, tokens = [], {
  snapshotsBySym = new Map(),
  nowMs = Date.now(),
  monModel = null,
  liveTelemetryBySym = new Map(),
  flPct = NaN,
  brPct = NaN,
  fngNow = null,
  fngSource = 'missing'
} = {}) {
  const priceBySym = new Map();
  const tokenBySym = new Map();
  for (const t of tokens || []) {
    if (t?.symbol && num(t.price) > 0) {
      priceBySym.set(t.symbol, num(t.price));
      tokenBySym.set(t.symbol, t);
    }
  }
  const totals = { opened: 0, closed: 0, mlExits: 0, cliffDeferred: 0, cliffFilled: 0 };

  // Pre-evaluate 3043 & R18 rules once per token across all 7 books
  const sig3043BySym = new Map();
  const r18BySym = new Map();
  for (const t of tokens || []) {
    if (!t?.symbol) continue;
    sig3043BySym.set(t.symbol, evaluate3043Signals(t));
    r18BySym.set(t.symbol, evaluateR18SuiteOn15m(t, snapshotsBySym.get(t.symbol)));
  }

  for (const def of LONG_LAB_3043_BOOKS) {
    const book = store.books[def.id] ||= emptyBook(def);
    if (!Array.isArray(book.pendingCliffEntries)) book.pendingCliffEntries = [];
    if (!Array.isArray(book.mlDecisions)) book.mlDecisions = [];
    const activeBrain = book.ownBrain?.ready ? book.ownBrain : store.controlBrainSeed;

    // 1) Process R17 deferred settlement-cliff entries whose clearance window opened
    const keepPending = [];
    for (const p of book.pendingCliffEntries) {
      if (nowMs > p.clearAtMs + R17_CLIFF_MAX_WAIT_MS) {
        book.cliffExpired = (book.cliffExpired || 0) + 1;
        continue;
      }
      if (nowMs >= p.clearAtMs) {
        const px = priceBySym.get(p.symbol) || Number(liveTelemetryBySym.get(p.symbol)?.bars1m?.at(-1)?.[1] || 0);
        if (px > 0) {
          const liveTok = tokenBySym.get(p.symbol) || p.tokenStub;
          const ok = openTradeInBook(book, liveTok, p.stateLabel, p.plan, nowMs, {
            isR18: p.isR18,
            cliffDeferred: true,
            deferredFromMs: p.signalTsMs,
            fngNow,
            entryPriceOverride: px
          });
          if (ok) { book.cliffFilled = (book.cliffFilled || 0) + 1; totals.opened++; totals.cliffFilled++; }
          continue;
        }
      }
      keepPending.push(p);
    }
    book.pendingCliffEntries = keepPending;

    // 2) Grade open positions with FULL 4-layer ML monitor & close-writer + Binance 1m wicks (SL-before-TP)
    const stillOpen = [];
    for (const trade of book.openTrades) {
      const livePx = priceBySym.get(trade.symbol) || Number(liveTelemetryBySym.get(trade.symbol)?.bars1m?.at(-1)?.[4] || 0);
      if (!(livePx > 0)) {
        stillOpen.push(trade);
        continue;
      }
      const isS = trade.direction === 'SHORT';
      const isL = !isS;
      const liveCtx = liveTelemetryBySym.get(trade.symbol) || {};
      const entryMs = Date.parse(trade.entryTime || '') || 0;
      const bars1m = Array.isArray(liveCtx.bars1m)
        ? liveCtx.bars1m.filter((b) => Number(b[0]) + M1_MS > entryMs)
        : [];

      let exitPx = null, honestExitPx = null, exitReason = null;
      const curRNow = calcLegPct(trade.direction, trade.entryPrice, livePx);
      if (curRNow > num(trade.mfePct ?? -999)) trade.mfePct = Number(curRNow.toFixed(3));
      if (curRNow < num(trade.maePct ?? 999)) trade.maePct = Number(curRNow.toFixed(3));

      if (bars1m.length) {
        for (const b of bars1m) {
          const o = num(b[1]), h = num(b[2]), l = num(b[3]);
          const hiR = ((isL ? (h - trade.entryPrice) : (trade.entryPrice - l)) / trade.entryPrice) * 100;
          const loR = ((isL ? (l - trade.entryPrice) : (trade.entryPrice - h)) / trade.entryPrice) * 100;
          if (hiR > num(trade.mfePct ?? -999)) trade.mfePct = Number(hiR.toFixed(3));
          if (loR < num(trade.maePct ?? 999)) trade.maePct = Number(loR.toFixed(3));
          if (isS ? h >= trade.stopLoss : l <= trade.stopLoss) {
            exitPx = trade.stopLoss;
            honestExitPx = (isS ? Math.max(o, trade.stopLoss) : Math.min(o, trade.stopLoss)) * (isS ? (1 + HONEST_SL_OVERSHOOT) : (1 - HONEST_SL_OVERSHOOT));
            exitReason = trade.tp1Filled ? 'BE_STOP' : (trade.slCapped ? 'SL_CAP_15' : 'HARD_SL');
            break;
          }
          if (isS ? l <= trade.tp2 : h >= trade.tp2) {
            exitPx = trade.tp2;
            honestExitPx = trade.tp2;
            exitReason = 'TP2_HIT';
            break;
          }
          if (!trade.tp1Filled && (isS ? l <= trade.tp1 : h >= trade.tp1)) {
            trade.tp1Filled = true;
            trade.tp1FilledAt = new Date(Number(b[0]) + M1_MS).toISOString();
            trade.stopLoss = trade.entryPrice;
          }
        }
      } else {
        const slHit = isS ? livePx >= trade.stopLoss : livePx <= trade.stopLoss;
        const tp1Hit = !trade.tp1Filled && (isS ? livePx <= trade.tp1 : livePx >= trade.tp1);
        const tp2Hit = isS ? livePx <= trade.tp2 : livePx >= trade.tp2;
        if (slHit) {
          exitPx = trade.stopLoss;
          honestExitPx = trade.stopLoss * (isS ? (1 + HONEST_SL_OVERSHOOT) : (1 - HONEST_SL_OVERSHOOT));
          exitReason = trade.tp1Filled ? 'BE_STOP' : (trade.slCapped ? 'SL_CAP_15' : 'HARD_SL');
        } else if (tp2Hit) {
          exitPx = trade.tp2;
          honestExitPx = trade.tp2;
          exitReason = 'TP2_HIT';
        } else if (tp1Hit) {
          trade.tp1Filled = true;
          trade.tp1FilledAt = new Date(nowMs).toISOString();
          trade.stopLoss = trade.entryPrice;
        }
      }

      const mlRes = evaluateWalletAMlMonitor(
        trade,
        {
          price: livePx,
          frBps: liveCtx.frBps,
          dOi4Pct: liveCtx.dOi4Pct,
          priceSource: liveCtx.priceSource || (bars1m.length ? 'binance_1m' : 'scan'),
          flPct,
          brPct
        },
        { monModel, mlBrain: activeBrain, nowMs, maxHoldMs: MAX_HOLD_MS }
      );
      trade.ml = { ...mlRes.telemetry, brainSource: book.ownBrain?.ready ? 'own' : (store.controlBrainSeed?.ready ? 'control_seed' : 'warming') };

      if (exitPx === null && mlRes.shouldClose) {
        exitPx = livePx;
        honestExitPx = livePx;
        exitReason = mlRes.exitReason;
        book.mlExits++;
        totals.mlExits++;
        book.mlDecisions.push({
          tradeId: trade.id, symbol: trade.symbol, state: trade.state, direction: trade.direction,
          exitReason, exitPrice: exitPx, curRPct: mlRes.telemetry.curRPct, pSL: mlRes.telemetry.pSL,
          predR: mlRes.telemetry.predR, predP: mlRes.telemetry.predP, reason: mlRes.telemetry.reason,
          brainSource: trade.ml.brainSource, at: new Date(nowMs).toISOString()
        });
        if (book.mlDecisions.length > 100) book.mlDecisions = book.mlDecisions.slice(-100);
      }
      if (exitPx === null && nowMs - entryMs >= MAX_HOLD_MS) {
        exitPx = livePx;
        honestExitPx = livePx;
        exitReason = 'TIME_EXIT';
      }

      if (exitPx !== null) {
        const grossPct = trade.tp1Filled
          ? calcLegPct(trade.direction, trade.entryPrice, trade.tp1) * TP1_SCALE + calcLegPct(trade.direction, trade.entryPrice, exitPx) * (1 - TP1_SCALE)
          : calcLegPct(trade.direction, trade.entryPrice, exitPx);
        const honestGrossPct = trade.tp1Filled
          ? calcLegPct(trade.direction, trade.entryPrice, trade.tp1) * TP1_SCALE + calcLegPct(trade.direction, trade.entryPrice, honestExitPx) * (1 - TP1_SCALE)
          : calcLegPct(trade.direction, trade.entryPrice, honestExitPx);

        const netPnlPct = Number((grossPct - VANILLA_RT_FEE_PCT).toFixed(3));
        const honestNetPct = Number((honestGrossPct - HONEST_RT_FEE_PCT).toFixed(3));
        const pnlUsd = (netPnlPct / 100) * NOTIONAL_USD;
        const honestPnlUsd = (honestNetPct / 100) * NOTIONAL_USD;

        book.equity = Math.max(0, Number((book.equity + pnlUsd).toFixed(4)));
        book.honestEquity040 = Math.max(0, Number((book.honestEquity040 + honestPnlUsd).toFixed(4)));
        book.realizedPnlUsd = Number((book.realizedPnlUsd + pnlUsd).toFixed(4));
        book.realizedHonestPnlUsd = Number((book.realizedHonestPnlUsd + honestPnlUsd).toFixed(4));

        book.closedTrades.push({
          ...trade,
          exitTime: new Date(nowMs).toISOString(),
          exitPrice: exitPx,
          honestExitPrice: honestExitPx,
          exitReason,
          netPnlPct,
          honestNetPct,
          pnlUsd: Number(pnlUsd.toFixed(2)),
          honestPnlUsd: Number(honestPnlUsd.toFixed(2))
        });
        totals.closed++;
        if (book.closedTrades.length >= 25 && (book.closedTrades.length - (book.ownBrain?.trainedOn || 0) >= 5)) {
          book.ownBrain = fitOnlineWalletABrain(book.closedTrades, { nowMs });
        }
      } else {
        trade.lastPrice = livePx;
        trade.lastUpdatedAt = new Date(nowMs).toISOString();
        stillOpen.push(trade);
      }
    }
    book.openTrades = stillOpen;

    // 3) Evaluate candidate entries for this book's exact rule set
    const openSyms = new Set(book.openTrades.map((t) => t.symbol));
    const pendSyms = new Set(book.pendingCliffEntries.map((p) => p.symbol));

    for (const token of tokens || []) {
      if (book.openTrades.length >= MAX_OPEN) break;
      const sym = token?.symbol;
      if (!sym || openSyms.has(sym) || pendSyms.has(sym)) continue;
      const code = token.state?.code;
      const sig3043 = sig3043BySym.get(sym) || { c1: false, c2: false, s1: false, missingForC: false };
      if ((def.slMode === 'C1_EARLY72' || def.slMode === 'C2_PREBOS68' || def.slMode === 'C1_OR_C2') && sig3043.missingForC) {
        book.missingInputSkips = (book.missingInputSkips || 0) + 1;
      }

      let pick = null; // { label, plan, isR18 }
      // Short/Flip/Cap rules matching Vanilla A-Control unless overridden
      if (code === 'CAPITULATION_FLIP' || code === 'FLIP_SHORT') {
        if (token.tradePlan?.stopLoss && token.tradePlan?.tp1 && token.tradePlan?.tp2) {
          pick = { label: code, plan: token.tradePlan, isR18: false };
        }
      } else if (def.ssMode === 'S1_EARLY72' && sig3043.s1) {
        pick = { label: 'S1_SS_SCORE72_EARLY', plan: buildFallbackShortPlan(token), isR18: false };
      } else if (def.ssMode === 'VANILLA' && code === 'STRONG_SHORT' && token.tradePlan?.stopLoss && token.tradePlan?.tp1 && token.tradePlan?.tp2) {
        pick = { label: 'STRONG_SHORT', plan: token.tradePlan, isR18: false };
      }

      // Long rules (Vanilla SL vs 3043 C1 / C2 / C1+C2)
      if (!pick) {
        if (def.slMode === 'VANILLA' && code === 'STRONG_LONG' && token.tradePlan?.stopLoss && token.tradePlan?.tp1 && token.tradePlan?.tp2) {
          pick = { label: 'STRONG_LONG', plan: token.tradePlan, isR18: false };
        } else if (def.slMode === 'C1_EARLY72' && sig3043.c1) {
          pick = { label: 'C1_SL_SCORE72_EARLY', plan: buildFallbackLongPlan(token), isR18: false };
        } else if (def.slMode === 'C2_PREBOS68' && sig3043.c2) {
          pick = { label: 'C2_HOLD_PRE_BOS_68', plan: buildFallbackLongPlan(token), isR18: false };
        } else if (def.slMode === 'C1_OR_C2' && (sig3043.c1 || sig3043.c2)) {
          pick = { label: sig3043.c1 ? 'C1_SL_SCORE72_EARLY' : 'C2_HOLD_PRE_BOS_68', plan: buildFallbackLongPlan(token), isR18: false };
        }
      }

      // R18 15m proxy Long theories (only on #47 / #48; #48 gates on lagged FNG >= 40)
      if (!pick && def.useR18Suite) {
        const r18Hits = r18BySym.get(sym) || [];
        if (r18Hits.length) {
          if (def.requireFng40ForR18 && !(finite(fngNow) && num(fngNow) >= 40)) {
            book.skippedByFng = (book.skippedByFng || 0) + 1;
          } else {
            pick = { label: r18Hits[0], plan: buildFallbackLongPlan(token), isR18: true };
          }
        }
      }

      if (!pick) continue;

      // R17 ex-funding settlement-cliff guard on LONG entries when prevFundingRate <= -5bp
      if (def.useR17Cliff && pick.plan.direction === 'LONG') {
        const prevFundingRate = finite(token.metrics?.fundingRatePct) ? num(token.metrics.fundingRatePct) / 100 : null;
        const nextFundingTimeMs = token.metrics?.fundingClock?.nextFundingTimeMs ?? null;
        const cg = evaluateR17CliffGuard(nowMs, { prevFundingRate, nextFundingTimeMs });
        if (cg.deferred) {
          book.pendingCliffEntries.push({
            symbol: sym,
            stateLabel: pick.label,
            plan: pick.plan,
            isR18: pick.isR18,
            signalTsMs: nowMs,
            clearAtMs: cg.clearAtMs,
            settlementTsMs: cg.settlementTsMs,
            tokenStub: { symbol: sym, exchange: token.exchange, price: token.price, convictionScore: token.convictionScore, metrics: token.metrics, quadrant: token.quadrant }
          });
          pendSyms.add(sym);
          book.cliffDeferrals = (book.cliffDeferrals || 0) + 1;
          totals.cliffDeferred++;
          continue;
        }
      }

      if (openTradeInBook(book, token, pick.label, pick.plan, nowMs, { isR18: pick.isR18, fngNow })) {
        openSyms.add(sym);
        totals.opened++;
      }
    }

    // 4) Update MTM drawdown curves (both parity & honest 0.40%)
    const mtm = computeBookMtmEquity(book, priceBySym, false);
    const mtmH = computeBookMtmEquity(book, priceBySym, true);
    if (mtm > book.peakEquity) book.peakEquity = mtm;
    if (mtmH > book.peakHonestEquity040) book.peakHonestEquity040 = mtmH;
    const dd = book.peakEquity > 0 ? ((book.peakEquity - mtm) / book.peakEquity) * 100 : 0;
    const ddH = book.peakHonestEquity040 > 0 ? ((book.peakHonestEquity040 - mtmH) / book.peakHonestEquity040) * 100 : 0;
    if (dd > book.maxDrawdownPct) book.maxDrawdownPct = Number(dd.toFixed(2));
    if (ddH > book.maxHonestDrawdownPct) book.maxHonestDrawdownPct = Number(ddH.toFixed(2));
  }

  store.lastFng = finite(fngNow) ? num(fngNow) : null;
  store.lastFngSource = fngSource;
  store.lastFlushPct = Number.isFinite(flPct) ? Number(flPct.toFixed(1)) : null;
  store.lastBreadthPct = Number.isFinite(brPct) ? Number(brPct.toFixed(1)) : null;
  return totals;
}

async function loadLaggedFng({ fngPath = DEFAULT_FNG_CACHE_PATH, beastPath = DEFAULT_BEAST_READONLY_PATH, nowMs = Date.now() } = {}) {
  try {
    const raw = JSON.parse(await fs.readFile(fngPath, 'utf8'));
    if (Array.isArray(raw) && raw.length) {
      const lim = nowMs - DAY_MS;
      let best = null;
      for (const row of raw) {
        if (Array.isArray(row) && num(row[0]) <= lim && finite(row[1])) best = row;
      }
      if (best) return { value: num(best[1]), source: 'cache_fng_lag1d' };
    }
  } catch {}
  try {
    const b = await readJsonStoreSafe(beastPath);
    const val = b?.weather?.metrics?.fng;
    if (finite(val)) return { value: num(val), source: 'beast_weather_fng' };
  } catch {}
  return { value: null, source: 'missing' };
}

async function fetchLiveTelemetryForOpen(openTrades = []) {
  const map = new Map();
  const base = CONFIG.endpoints.binanceFuturesBase;
  const origin = new URL(base).origin;
  const syms = [...new Set(openTrades.map((t) => t.symbol))].slice(0, 20);
  await Promise.all(syms.map(async (sym) => {
    const entry = {};
    try {
      const [kRes, pRes, oRes] = await Promise.all([
        fetch(`${base}/klines?symbol=${sym}&interval=1m&limit=3`, { signal: AbortSignal.timeout(4000) }).catch(() => null),
        fetch(`${base}/premiumIndex?symbol=${sym}`, { signal: AbortSignal.timeout(4000) }).catch(() => null),
        fetch(`${origin}/futures/data/openInterestHist?symbol=${sym}&period=1h&limit=8`, { signal: AbortSignal.timeout(4000) }).catch(() => null)
      ]);
      if (kRes?.ok) {
        const k = await kRes.json();
        if (Array.isArray(k) && k.length) { entry.bars1m = k; entry.priceSource = 'binance_1m'; }
      }
      if (pRes?.ok) {
        const pm = await pRes.json();
        if (pm?.lastFundingRate !== undefined) entry.frBps = num(pm.lastFundingRate || 0) * 10000;
      }
      if (oRes?.ok) {
        const oi = await oRes.json();
        if (Array.isArray(oi) && oi.length >= 6) {
          const oi0 = num(oi.at(-2)?.sumOpenInterest || 0);
          const oi4 = num(oi.at(-6)?.sumOpenInterest || 0);
          if (oi0 > 0 && oi4 > 0) entry.dOi4Pct = ((oi0 - oi4) / oi4) * 100;
        }
      }
    } catch {}
    if (Object.keys(entry).length) map.set(sym, entry);
  }));
  return map;
}

async function loadOrInitStore(storePath, controlPath, nowMs) {
  const existing = await readJsonStoreSafe(storePath);
  if (existing?.schemaVersion === 'long_lab_3043_full_engine_v1') {
    for (const def of LONG_LAB_3043_BOOKS) {
      if (!existing.books[def.id]) existing.books[def.id] = emptyBook(def);
      else { existing.books[def.id].label = def.label; existing.books[def.id].rules = def.rules; }
    }
    return existing;
  }
  let seedBrain = null;
  try {
    const ctrl = await readJsonStoreSafe(controlPath);
    if (Array.isArray(ctrl?.closedTrades) && ctrl.closedTrades.length >= 25) {
      seedBrain = fitOnlineWalletABrain(ctrl.closedTrades, { nowMs });
    }
  } catch {}
  return createEmptyLongLab3043Store(nowMs, seedBrain);
}

let _lastScanLock = Promise.resolve();

export function recordShadowLongLab3043Scan(source, tokens, {
  snapshots = [],
  storePath = DEFAULT_LONG_LAB_3043_STORE_PATH,
  controlPath = DEFAULT_CONTROL_READONLY_PATH
} = {}) {
  if (source === 'sim' || !Array.isArray(tokens) || !tokens.length) {
    return Promise.resolve({ skipped: true });
  }
  const job = _lastScanLock.then(async () => {
    const nowMs = Date.now();
    const store = await loadOrInitStore(storePath, controlPath, nowMs);
    const allOpen = LONG_LAB_3043_BOOKS.flatMap((d) => store.books[d.id]?.openTrades || []);
    const [monModel, breadth, fng, liveTelemetryBySym] = await Promise.all([
      loadWalletAMonV2(),
      loadMarketBreadthFromCore25(),
      loadLaggedFng({ nowMs }),
      allOpen.length ? fetchLiveTelemetryForOpen(allOpen) : Promise.resolve(new Map())
    ]);
    const snapshotsBySym = new Map((snapshots || []).filter((s) => s?.symbol).map((s) => [s.symbol, s]));
    const totals = processLongLab3043Tick(store, tokens, {
      snapshotsBySym,
      nowMs,
      monModel,
      liveTelemetryBySym,
      flPct: breadth.flPct,
      brPct: breadth.brPct,
      fngNow: fng.value,
      fngSource: fng.source
    });
    store.lastRefreshAt = new Date(nowMs).toISOString();
    store.lastScanSource = source;
    await writeJsonStoreAtomic(storePath, store);
    return { skipped: false, ...totals };
  });
  _lastScanLock = job.catch(() => {});
  return job;
}

export async function getLongLab3043Scorecard(storePath = DEFAULT_LONG_LAB_3043_STORE_PATH) {
  const store = await loadOrInitStore(storePath, DEFAULT_CONTROL_READONLY_PATH, Date.now());
  const books = {};
  for (const def of LONG_LAB_3043_BOOKS) {
    const b = store.books[def.id] || emptyBook(def);
    const cl = b.closedTrades || [];
    const wins = cl.filter((t) => t.netPnlPct > 0);
    const gw = wins.reduce((s, t) => s + t.netPnlPct, 0);
    const gl = Math.abs(cl.filter((t) => t.netPnlPct <= 0).reduce((s, t) => s + t.netPnlPct, 0));
    const byState = {};
    for (const t of cl) {
      const k = t.state || 'UNKNOWN';
      byState[k] ||= { trades: 0, wins: 0, netPnlPct: 0, honestNetPct: 0 };
      byState[k].trades++;
      if (t.netPnlPct > 0) byState[k].wins++;
      byState[k].netPnlPct = Number((byState[k].netPnlPct + t.netPnlPct).toFixed(2));
      byState[k].honestNetPct = Number((byState[k].honestNetPct + (t.honestNetPct ?? t.netPnlPct)).toFixed(2));
    }
    const open = (b.openTrades || []).map((t) => {
      const curPx = t.lastPrice || t.entryPrice;
      const rawPct = t.tp1Filled
        ? calcLegPct(t.direction, t.entryPrice, t.tp1) * TP1_SCALE + calcLegPct(t.direction, t.entryPrice, curPx) * (1 - TP1_SCALE)
        : calcLegPct(t.direction, t.entryPrice, curPx);
      return { ...t, unrealizedPnlPct: Number(rawPct.toFixed(2)) };
    });
    const unrUsd = open.reduce((s, t) => s + ((t.unrealizedPnlPct / 100) * NOTIONAL_USD), 0);
    const eq = Number((b.equity + unrUsd).toFixed(2));
    const hEq = Number((b.honestEquity040 + unrUsd).toFixed(2));
    books[def.id] = {
      id: b.id, label: b.label, rules: b.rules,
      equity: eq,
      roiPct: Number((((eq - b.startBalance) / b.startBalance) * 100).toFixed(2)),
      honestEquity040: hEq,
      honestRoi040Pct: Number((((hEq - b.startBalance) / b.startBalance) * 100).toFixed(2)),
      maxDrawdownPct: Number((b.maxDrawdownPct || 0).toFixed(2)),
      maxHonestDrawdownPct: Number((b.maxHonestDrawdownPct || 0).toFixed(2)),
      openCount: open.length,
      pendingCliffCount: (b.pendingCliffEntries || []).length,
      closedCount: cl.length,
      winRatePct: cl.length ? Number(((wins.length / cl.length) * 100).toFixed(1)) : null,
      profitFactor: gl > 0 ? Number((gw / gl).toFixed(2)) : null,
      mlExits: b.mlExits || 0,
      cliffDeferrals: b.cliffDeferrals || 0,
      cliffFilled: b.cliffFilled || 0,
      cliffExpired: b.cliffExpired || 0,
      skippedByFng: b.skippedByFng || 0,
      missingInputSkips: b.missingInputSkips || 0,
      brainSource: b.ownBrain?.ready ? 'own' : (store.controlBrainSeed?.ready ? 'control_seed' : 'warming'),
      byState,
      openTrades: open,
      pendingCliffEntries: b.pendingCliffEntries || [],
      recentClosed: cl.slice(-20).reverse(),
      mlDecisions: (b.mlDecisions || []).slice(-15).reverse()
    };
  }
  return {
    schemaVersion: store.schemaVersion,
    name: store.name,
    startedAt: store.startedAt,
    isolatedFrom: store.isolatedFrom,
    lastRefreshAt: store.lastRefreshAt,
    lastScanSource: store.lastScanSource,
    lastFng: store.lastFng,
    lastFngSource: store.lastFngSource,
    lastFlushPct: store.lastFlushPct,
    lastBreadthPct: store.lastBreadthPct,
    controlBrainSeededOn: store.controlBrainSeed?.trainedOn || 0,
    books
  };
}
