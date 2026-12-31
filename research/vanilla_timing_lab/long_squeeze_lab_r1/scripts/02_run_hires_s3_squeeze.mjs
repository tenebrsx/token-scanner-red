/**
 * 02_run_hires_s3_squeeze.mjs — 225-day Same-Venue Binance USD-M Microstructure & Basis Squeeze Lab.
 *
 * Uses ALL cached hires_s3 days (2026-05-15..2026-12-25: 19 core alts ~225d + 5 alts 30d + BTC ref).
 * Tests staged setup -> confirmation -> next executable 1m open with REAL:
 *   - klines1m.takerBuyBase (exact aggressive taker flow)
 *   - metrics5m.oiBase vs oiUsd (true contract covering vs price-inflation mirage!)
 *   - metrics5m.topPosLS (size ratio!) vs topAcctLS vs globalAcctLS (account ratios!)
 *   - metrics5m.takerLS
 *   - premium1m (true perp-vs-index discount)
 *   - book1m (1m-downsampled 30s cumulative % band depth: ±0.2%, ±1%, ±2% — NOT resting queue!)
 *
 * Strictly sequential, 1 coin in memory (~40 MB peak), --max-old-space-size=768 safe.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  M1, M5, M15, HOUR, DAY,
  HIRES_EARLY_END, HIRES_LATE_START,
  isExcludedSqueezeSymbol, splitOfHires, liqTierOf,
  mean, std, med, pct, r2, r3, r4,
  wilsonCi95Pct, dsrPct, pairedBlockBoot, clusteredTStat, exTop5Mean,
  mergeFundingSources, lastFundingCausal,
  sim1mLongConservative, computeSqueezeLabels1m,
  simulateFixedQtyPortfolioMtm, buildStratumKey, drawMatchedControl, makeRng,
} from './lib_squeeze_lab.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab/long_squeeze_lab_r1');
const OUT = path.join(LAB, 'results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const HIRES = path.join(CACHE, 'hires_s3');
const FDIR_M7 = path.join(CACHE, 'mega_7y/funding');
const FDIR_HM = path.join(HIRES, '_funding_monthly');
const VAULT_FDIRS = [
  'token_scanner_2025_h2/funding',
  'token_scanner_2026_h1/funding',
  'token_scanner_90d_oos/funding',
  'token_scanner_90d/funding',
];
const BTC_15M_VAULTS = [
  'token_scanner_2026_h1/klines15m/BTCUSDT.json',
  'token_scanner_90d_oos/klines15m/BTCUSDT.json',
  'token_scanner_90d/klines15m/BTCUSDT.json',
];

const PREREG = JSON.parse(await fs.readFile(path.join(LAB, 'PREREG_LONG_SQUEEZE_LAB_R1.json'), 'utf8'));
const TH = PREREG.thresholds;
const MIN_QV24 = PREREG.eligibility.minQv24Usd;
const DEDUP_MS = PREREG.eligibility.dedupHours * HOUR;
const ARM_WIN_MS = PREREG.arms.familyB_confirm.armedWindowHours * HOUR;
const D0_MS = Date.UTC(2026, 4, 15, 0, 0, 0);
const D1_MS = Date.UTC(2026, 11, 26, 0, 0, 0);
const N_DAYS = Math.ceil((D1_MS - D0_MS) / DAY);

const ARMS = [
  'SETUP_A_CROWD', 'SETUP_A_NO_FUND', 'SETUP_A_DISC_HIRES', 'SETUP_A_ACCT_DIAG_HIRES',
  'B1_SQZ_COVERING', 'B2_SQZ_MOM_BUILD', 'B3_SQZ_CONFIRM_NOOI', 'B4_CONFIRM_UNSTAGED',
  'B5_NOFUND_COVERING', 'B6_NOFUND_MOM_BUILD',
  'C1_SWEEP_RECLAIM_FLOW', 'C2_SWEEP_RECLAIM_OBI_PERSIST', 'C3_SWEEP_CROWD_OBI',
  'C2_SENS_OBI02_HIRES', 'C2_SENS_OBI2_HIRES',
  'CTRL_SIMPLE_MOM', 'CTRL_NEG_FUND_CARRY', 'CTRL_FUND_EXTREME_CARRY',
];

async function readJson(fp) {
  try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; }
}

function pctRankWindow(arr, endIdx, win, minN) {
  const v = arr[endIdx];
  if (!Number.isFinite(v)) return null;
  const st = Math.max(0, endIdx - win + 1);
  let cnt = 0, le = 0;
  for (let i = st; i <= endIdx; i++) {
    const x = arr[i];
    if (Number.isFinite(x)) { cnt++; if (x <= v) le++; }
  }
  return cnt >= minN ? le / cnt : null;
}

async function loadBtcPx15() {
  const mp = new Map();
  for (const rel of BTC_15M_VAULTS) {
    const a = await readJson(path.join(CACHE, rel));
    if (!Array.isArray(a)) continue;
    for (const r of a) {
      const ts = +r[0], c = +r[4];
      if (ts > 0 && c > 0) mp.set(ts, c);
    }
  }
  // Override/fill latest from hires_s3/BTCUSDT (same-venue Binance USD-M)
  const btcDir = path.join(HIRES, 'BTCUSDT');
  const days = (await fs.readdir(btcDir)).filter((f) => f.endsWith('.json')).sort();
  for (const fn of days) {
    const d = await readJson(path.join(btcDir, fn));
    if (!d) continue;
    const lastBy15 = new Map();
    for (const r of (d.klines1m || [])) {
      const ts = +r[0], c = +r[4];
      if (!(ts > 0 && c > 0)) continue;
      const t15 = Math.floor(ts / M15) * M15;
      const prev = lastBy15.get(t15);
      if (!prev || ts >= prev[0]) lastBy15.set(t15, [ts, c]);
    }
    for (const [t15, [, c]] of lastBy15.entries()) mp.set(t15, c);
  }
  return mp;
}

async function loadMergedFunding(sym, monthlyFiles) {
  const srcs = [];
  const m7 = await readJson(path.join(FDIR_M7, `${sym}.json`));
  if (m7) srcs.push(m7);
  for (const mf of monthlyFiles) {
    if (mf.startsWith(`${sym}-`)) {
      const a = await readJson(path.join(FDIR_HM, mf));
      if (a?.length) srcs.push(a);
    }
  }
  for (const vf of VAULT_FDIRS) {
    const a = await readJson(path.join(CACHE, vf, `${sym}.json`));
    if (a?.length) srcs.push(a);
  }
  return mergeFundingSources(srcs);
}

/**
 * Loads one coin strictly sequentially day-by-day, immediately reducing book1m/premium1m
 * to 15m summaries to stay < 40 MB per coin!
 */
async function loadCoinCompact(sym) {
  const dir = path.join(HIRES, sym);
  const days = (await fs.readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  if (!days.length) return null;
  const firstDayMs = Date.parse(`${days[0].slice(0, 10)}T00:00:00Z`);
  const lastDayMs = Date.parse(`${days[days.length - 1].slice(0, 10)}T00:00:00Z`);
  const totalMin = Math.ceil((lastDayMs + DAY - firstDayMs) / M1);
  const totalM5 = Math.ceil(totalMin / 5);

  // Flat typed arrays for minimal RAM & zero GC churn
  const m1O = new Float32Array(totalMin);
  const m1H = new Float32Array(totalMin);
  const m1L = new Float32Array(totalMin);
  const m1C = new Float32Array(totalMin);

  const m5OiBase = new Float64Array(totalM5);
  const m5OiUsd = new Float64Array(totalM5);
  const m5TopPos = new Float32Array(totalM5);
  const m5TopAcct = new Float32Array(totalM5);
  const m5GlobAcct = new Float32Array(totalM5);
  const m5TakerLS = new Float32Array(totalM5);

  const bars15Map = new Map();
  const getBar = (t15) => {
    let b = bars15Map.get(t15);
    if (!b) {
      b = {
        ts: t15, o: 0, h: -Infinity, l: Infinity, c: 0, firstTs: Infinity, lastTs: -1,
        v: 0, qv: 0, tbv: 0,
        premSum: 0, premCnt: 0,
        o02Sum: 0, o02Cnt: 0, o02Abv: 0,
        o1Sum: 0, o1Cnt: 0, o1Abv: 0,
        o2Sum: 0, o2Cnt: 0, o2Abv: 0,
      };
      bars15Map.set(t15, b);
    }
    return b;
  };

  for (const fn of days) {
    const d = await readJson(path.join(dir, fn));
    if (!d) continue;
    for (const r of (d.klines1m || [])) {
      const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4];
      if (!(ts >= firstDayMs && o > 0 && h > 0 && l > 0 && c > 0)) continue;
      const mi = Math.floor((ts - firstDayMs) / M1);
      if (mi >= 0 && mi < totalMin) { m1O[mi] = o; m1H[mi] = h; m1L[mi] = l; m1C[mi] = c; }
      const b = getBar(Math.floor(ts / M15) * M15);
      if (ts < b.firstTs) { b.o = o; b.firstTs = ts; }
      if (ts >= b.lastTs) { b.c = c; b.lastTs = ts; }
      if (h > b.h) b.h = h;
      if (l < b.l) b.l = l;
      b.v += +r[5] || 0;
      b.qv += +r[6] || 0;
      b.tbv += +r[8] || 0; // exact Binance takerBuyBase!
    }
    for (const r of (d.premium1m || [])) {
      const ts = +r[0], pv = +r[4];
      if (!(ts >= firstDayMs) || !Number.isFinite(pv)) continue;
      const b = bars15Map.get(Math.floor(ts / M15) * M15);
      if (b) { b.premSum += pv * 100; b.premCnt++; }
    }
    for (const r of (d.book1m || [])) {
      // [mTs, b02, a02, b1, a1, b5, a5, obi02, obi1, obi2, obi5]
      const ts = +r[0];
      if (!(ts >= firstDayMs)) continue;
      const b = bars15Map.get(Math.floor(ts / M15) * M15);
      if (!b) continue;
      if ((+r[1] || 0) + (+r[2] || 0) > 0 && Number.isFinite(+r[7])) {
        const v02 = +r[7] * 100; b.o02Sum += v02; b.o02Cnt++; if (v02 > TH.obiPersistSnapMinPct) b.o02Abv++;
      }
      if ((+r[3] || 0) + (+r[4] || 0) > 0 && Number.isFinite(+r[8])) {
        const v1 = +r[8] * 100; b.o1Sum += v1; b.o1Cnt++; if (v1 > TH.obiPersistSnapMinPct) b.o1Abv++;
      }
      // Note: book1m tuple lacks b2/a2 separately; require b5+a5 > 0 as non-empty check for obi2
      if ((+r[5] || 0) + (+r[6] || 0) > 0 && Number.isFinite(+r[9])) {
        const v2 = +r[9] * 100; b.o2Sum += v2; b.o2Cnt++; if (v2 > TH.obiPersistSnapMinPct) b.o2Abv++;
      }
    }
    for (const r of (d.metrics5m || [])) {
      const ts = +r?.ts;
      if (!(ts >= firstDayMs)) continue;
      const i5 = Math.floor((ts - firstDayMs) / M5);
      if (i5 < 0 || i5 >= totalM5) continue;
      m5OiBase[i5] = +r.oiBase || 0;
      m5OiUsd[i5] = +r.oiUsd || 0;
      m5TopPos[i5] = +r.topPosLS || 0;
      m5TopAcct[i5] = +r.topAcctLS || 0;
      m5GlobAcct[i5] = +r.globalAcctLS || 0;
      m5TakerLS[i5] = +r.takerLS || 0;
    }
  }

  const kl15 = [...bars15Map.values()].filter((b) => b.o > 0 && b.c > 0).sort((a, b) => a.ts - b.ts);
  // Thin Map adapter over typed arrays for shared lib_squeeze_lab functions
  const m1Map = {
    get(ts) {
      const mi = Math.floor((ts - firstDayMs) / M1);
      if (mi < 0 || mi >= totalMin) return undefined;
      const o = m1O[mi];
      if (!(o > 0)) return undefined;
      return [o, m1H[mi], m1L[mi], m1C[mi]];
    },
  };
  const getM5 = (ts) => {
    const i5 = Math.floor((ts - firstDayMs) / M5);
    if (i5 < 0 || i5 >= totalM5) return null;
    if (!(m5OiBase[i5] > 0 || m5OiUsd[i5] > 0 || m5TopPos[i5] > 0 || m5TopAcct[i5] > 0)) return null;
    return {
      oiBase: m5OiBase[i5] > 0 ? m5OiBase[i5] : null,
      oiUsd: m5OiUsd[i5] > 0 ? m5OiUsd[i5] : null,
      topPosLS: m5TopPos[i5] > 0 ? m5TopPos[i5] : null,
      topAcctLS: m5TopAcct[i5] > 0 ? m5TopAcct[i5] : null,
      globalAcctLS: m5GlobAcct[i5] > 0 ? m5GlobAcct[i5] : null,
      takerLS: m5TakerLS[i5] > 0 ? m5TakerLS[i5] : null,
    };
  };
  return { days: days.length, kl15, m1Map, getM5 };
}

console.log('[hires_s3 225d] Loading BTCUSDT reference...');
const btcPx15 = await loadBtcPx15();
const monthlyFiles = await fs.readdir(FDIR_HM);
const allDirs = (await fs.readdir(HIRES)).filter((x) => !x.startsWith('_')).sort();
const altCoins = allDirs.filter((s) => !isExcludedSqueezeSymbol(s));
console.log(`[hires_s3 225d] BTC bars=${btcPx15.size}, alts=${altCoins.length}`);

const evByArm = Object.fromEntries(ARMS.map((a) => [a, []]));
const censorCounts = Object.fromEntries(ARMS.map((a) => [a, {}]));
const randPool = [];
const sqzEpisodes = []; // 12h-deduped SQZ_IMPULSE_15_8_24H episodes from hourly pool
const fieldCov = {
  eligBars: 0, hasFund: 0, hasOiBase4h: 0, hasOiBase1h: 0, hasTopPos: 0, hasTopAcct: 0,
  hasGlobAcct: 0, hasTakerLS: 0, hasPrem15: 0, hasObi02: 0, hasObi1: 0, hasObi2: 0,
  hasTakerFlow1h: 0,
  oiMirageUsdUpBaseFlat: 0, // count of bars where oiUsd4h >= +2% while oiBase4h <= 0%!
  posVsAcctDisagree: 0,     // count of bars where topPosLS <= 1.30 while topAcctLS > 1.30 (or vice versa)
};
let totalFundingConflicts = 0;
const coinStats = [];

for (const sym of altCoins) {
  const coin = await loadCoinCompact(sym);
  if (!coin || coin.kl15.length < 150) continue;
  const fp = await loadMergedFunding(sym, monthlyFiles);
  totalFundingConflicts += fp.conflicts;

  const { kl15, m1Map, getM5 } = coin;
  const px15 = new Map(kl15.map((b) => [b.ts, b.c]));
  const n = kl15.length;

  // Precompute causal rolling bbWidth20 and atr15m%
  const closes = new Float64Array(n);
  const bbWidth = new Float64Array(n).fill(NaN);
  const atr15 = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) closes[i] = kl15[i].c;
  for (let i = 19; i < n; i++) {
    let s = 0; for (let j = i - 19; j <= i; j++) s += closes[j];
    const m = s / 20;
    let v = 0; for (let j = i - 19; j <= i; j++) { const d = closes[j] - m; v += d * d; }
    bbWidth[i] = m > 0 ? (4 * Math.sqrt(v / 20) / m) * 100 : NaN;
  }
  for (let i = 14; i < n; i++) {
    let trSum = 0;
    for (let j = i - 13; j <= i; j++) {
      const pc = kl15[j - 1].c;
      const tr = Math.max(kl15[j].h - kl15[j].l, Math.abs(kl15[j].h - pc), Math.abs(kl15[j].l - pc));
      trSum += pc > 0 ? (tr / pc) * 100 : 0;
    }
    atr15[i] = trSum / 14;
  }

  let armedCrowd = -Infinity, armedNoFund = -Infinity, armedDisc = -Infinity, armedAcct = -Infinity;
  const lastFired = Object.fromEntries(ARMS.map((a) => [a, -Infinity]));
  let lastEpTs = -Infinity;
  let coinElig = 0, coinFundOk = 0;

  for (let k = 48; k < n - 2; k++) {
    const b = kl15[k];
    const execTs = b.ts + M15;
    const split = splitOfHires(execTs, 48 * HOUR);

    // Trailing 24h quote volume (strictly closed up to k; handles early bars k=48..95 honestly!)
    const qvStart = Math.max(0, k - 95);
    let qv24 = 0;
    for (let i = qvStart; i <= k; i++) qv24 += kl15[i].qv;
    const qv24Scaled = k >= 95 ? qv24 : qv24 * (96 / (k + 1));
    if (qv24Scaled < MIN_QV24) continue;
    coinElig++;
    fieldCov.eligBars++;

    const p24 = k >= 96 ? kl15[k - 96].c : kl15[0].c;
    const p4 = kl15[k - 4].c; // 1h ago
    const p16 = k >= 16 ? kl15[k - 16].c : null; // 4h ago
    const chg24 = p24 > 0 ? ((b.c - p24) / p24) * 100 : null;
    const ret1h = p4 > 0 ? ((b.c - p4) / p4) * 100 : null;
    const ret4h = p16 > 0 ? ((b.c - p16) / p16) * 100 : null;
    const btcNow = btcPx15.get(b.ts), btc4 = btcPx15.get(b.ts - 4 * HOUR);
    const btc4hRet = btcNow > 0 && btc4 > 0 ? ((btcNow - btc4) / btc4) * 100 : null;
    const clv = b.h > b.l ? (b.c - b.l) / (b.h - b.l) : 0.5;
    const atr = Number.isFinite(atr15[k]) ? atr15[k] : null;
    const liqTier = liqTierOf(qv24Scaled);

    // Exact 1m-aggregated taker flow (strictly closed bars)
    let v1h = 0, tb1h = 0;
    for (let i = k - 3; i <= k; i++) { v1h += kl15[i].v; tb1h += kl15[i].tbv; }
    const takerImb1h = v1h > 0 ? ((2 * tb1h - v1h) / v1h) * 100 : null;
    const v30 = kl15[k - 1].v + b.v;
    const tb30 = kl15[k - 1].tbv + b.tbv;
    const takerImb30m = v30 > 0 ? ((2 * tb30 - v30) / v30) * 100 : null;
    if (takerImb1h != null) fieldCov.hasTakerFlow1h++;

    // Strictly closed 5m metrics <= b.ts + 10m (inside closed bar [b.ts, b.ts+15m))
    const m5Key = b.ts + 10 * M1;
    const mNow = getM5(m5Key) || getM5(b.ts + 5 * M1) || getM5(b.ts);
    const m1h = getM5(m5Key - HOUR) || getM5(b.ts + 5 * M1 - HOUR);
    const m4h = getM5(m5Key - 4 * HOUR) || getM5(b.ts + 5 * M1 - 4 * HOUR);
    const oiBaseChg1h = mNow?.oiBase && m1h?.oiBase ? ((mNow.oiBase - m1h.oiBase) / m1h.oiBase) * 100 : null;
    const oiBaseChg4h = mNow?.oiBase && m4h?.oiBase ? ((mNow.oiBase - m4h.oiBase) / m4h.oiBase) * 100 : null;
    const oiUsdChg4h = mNow?.oiUsd && m4h?.oiUsd ? ((mNow.oiUsd - m4h.oiUsd) / m4h.oiUsd) * 100 : null;
    const topPosLS = mNow?.topPosLS ?? null;
    const topAcctLS = mNow?.topAcctLS ?? null;
    const globAcctLS = mNow?.globalAcctLS ?? null;
    const takerLS = mNow?.takerLS ?? null;

    if (oiBaseChg4h != null) fieldCov.hasOiBase4h++;
    if (oiBaseChg1h != null) fieldCov.hasOiBase1h++;
    if (topPosLS != null) fieldCov.hasTopPos++;
    if (topAcctLS != null) fieldCov.hasTopAcct++;
    if (globAcctLS != null) fieldCov.hasGlobAcct++;
    if (takerLS != null) fieldCov.hasTakerLS++;
    if (oiUsdChg4h != null && oiBaseChg4h != null && oiUsdChg4h >= 2.0 && oiBaseChg4h <= 0) fieldCov.oiMirageUsdUpBaseFlat++;
    if (topPosLS != null && topAcctLS != null && ((topPosLS <= 1.30) !== (topAcctLS <= 1.30))) fieldCov.posVsAcctDisagree++;

    // Closed premium & bookDepth persistence (requiring >= 10 of 15 valid snapshots!)
    const prem15 = b.premCnt >= 10 ? b.premSum / b.premCnt : null;
    const obi02Avg = b.o02Cnt >= 10 ? b.o02Sum / b.o02Cnt : null;
    const obi1Avg = b.o1Cnt >= 10 ? b.o1Sum / b.o1Cnt : null;
    const obi2Avg = b.o2Cnt >= 10 ? b.o2Sum / b.o2Cnt : null;
    if (prem15 != null) fieldCov.hasPrem15++;
    if (obi02Avg != null) fieldCov.hasObi02++;
    if (obi1Avg != null) fieldCov.hasObi1++;
    if (obi2Avg != null) fieldCov.hasObi2++;

    // Causal funding
    const fInfo = lastFundingCausal(fp, execTs);
    const fund8hEq = fInfo ? fInfo.rate8hEq : null;
    if (fund8hEq != null) { fieldCov.hasFund++; coinFundOk++; }

    // Price structure
    const bbPct = pctRankWindow(bbWidth, k, 672, 96);
    const loSt = Math.max(0, k - 96);
    let prior24Low = Infinity;
    for (let i = loSt; i < k; i++) if (kl15[i].l < prior24Low) prior24Low = kl15[i].l;
    const failedBd24 = Number.isFinite(prior24Low) && b.l <= prior24Low * 1.005 && b.c > prior24Low;
    const compressedOrFailBd = (bbPct != null && bbPct <= TH.setupBbPctile7dMax) || failedBd24;

    let prior1hHigh = -Infinity;
    for (let i = k - 4; i < k; i++) if (kl15[i].h > prior1hHigh) prior1hHigh = kl15[i].h;

    // Family A setups (update armed timestamps strictly causally on closed bar k!)
    const inSetupChg = chg24 != null && chg24 >= TH.setupChg24MinPct && chg24 <= TH.setupChg24MaxPct;
    const oiBuildOk = oiBaseChg4h != null && oiBaseChg4h >= TH.setupOiBaseBuild4hMinPct;
    const setupANoFund = Boolean(topPosLS != null && topPosLS <= TH.topPosLsShortMax && oiBuildOk && compressedOrFailBd && inSetupChg);
    const setupACrowd = Boolean(setupANoFund && fund8hEq != null && fund8hEq <= TH.setupFund8hEqMax);
    const setupADisc = Boolean(setupANoFund && prem15 != null && prem15 <= TH.setupPrem15mMaxPct);
    const setupAAcctDiag = Boolean(topAcctLS != null && topAcctLS <= TH.topAcctLsDiagMax && fund8hEq != null && fund8hEq <= TH.setupFund8hEqMax && oiBuildOk && compressedOrFailBd && inSetupChg);

    if (setupACrowd) armedCrowd = b.ts;
    if (setupANoFund) armedNoFund = b.ts;
    if (setupADisc) armedDisc = b.ts;
    if (setupAAcctDiag) armedAcct = b.ts;

    const hasCrowdArm = b.ts - armedCrowd <= ARM_WIN_MS;
    const hasNoFundArm = b.ts - armedNoFund <= ARM_WIN_MS;

    // Family B staged confirmation
    const momPriceTrig = ret1h != null && ret1h >= TH.confirmRet1hMinPct && b.c > prior1hHigh && clv >= TH.confirmClvMin && chg24 != null && chg24 <= TH.confirmChg24MaxPct;
    const confirmBase = momPriceTrig && takerImb1h != null && takerImb1h >= TH.confirmTakerImb1hMinPct;
    const isCovering = oiBaseChg1h != null && oiBaseChg1h <= TH.coverOiBaseMaxPct;
    const isMomBuild = oiBaseChg1h != null && oiBaseChg1h >= TH.momBuildOiBaseMinPct;

    // Family C failed sweep / reclaim (strictly prior 24h low before [k-1..k])
    let sweepOk = false;
    if (k >= 10) {
      let priorLowC = Infinity;
      const cSt = Math.max(0, k - 98);
      for (let i = cSt; i <= k - 2; i++) if (kl15[i].l < priorLowC) priorLowC = kl15[i].l;
      const sweepLow = Math.min(kl15[k - 1].l, b.l);
      sweepOk = Number.isFinite(priorLowC) && sweepLow < priorLowC * (1 - TH.sweepDepthFrac) && b.c > priorLowC && clv >= TH.sweepClvMin && chg24 != null && chg24 <= TH.sweepChg24MaxPct;
    }
    const c1 = Boolean(sweepOk && takerImb30m != null && takerImb30m >= TH.sweepTakerImb30mMinPct);
    const c2 = Boolean(c1 && obi1Avg != null && obi1Avg >= TH.obiPersistAvgMinPct && b.o1Abv >= TH.obiPersistMinCountOf15);
    const c3 = Boolean(c2 && ((fund8hEq != null && fund8hEq <= 0) || (prem15 != null && prem15 <= -0.02)));
    const c2_02 = Boolean(c1 && obi02Avg != null && obi02Avg >= TH.obiPersistAvgMinPct && b.o02Abv >= TH.obiPersistMinCountOf15);
    const c2_2 = Boolean(c1 && obi2Avg != null && obi2Avg >= TH.obiPersistAvgMinPct && b.o2Abv >= TH.obiPersistMinCountOf15);

    const trig = {
      SETUP_A_CROWD: setupACrowd,
      SETUP_A_NO_FUND: setupANoFund,
      SETUP_A_DISC_HIRES: setupADisc,
      SETUP_A_ACCT_DIAG_HIRES: setupAAcctDiag,
      B1_SQZ_COVERING: hasCrowdArm && confirmBase && isCovering,
      B2_SQZ_MOM_BUILD: hasCrowdArm && confirmBase && isMomBuild,
      B3_SQZ_CONFIRM_NOOI: hasCrowdArm && confirmBase,
      B4_CONFIRM_UNSTAGED: confirmBase && isCovering,
      B5_NOFUND_COVERING: hasNoFundArm && confirmBase && isCovering,
      B6_NOFUND_MOM_BUILD: hasNoFundArm && confirmBase && isMomBuild,
      C1_SWEEP_RECLAIM_FLOW: c1,
      C2_SWEEP_RECLAIM_OBI_PERSIST: c2,
      C3_SWEEP_CROWD_OBI: c3,
      C2_SENS_OBI02_HIRES: c2_02,
      C2_SENS_OBI2_HIRES: c2_2,
      CTRL_SIMPLE_MOM: momPriceTrig,
      CTRL_NEG_FUND_CARRY: Boolean(fund8hEq != null && fund8hEq <= -0.0005 && chg24 != null && chg24 >= -20 && chg24 <= 20),
      CTRL_FUND_EXTREME_CARRY: Boolean(fund8hEq != null && fund8hEq <= -0.0020 && chg24 != null && chg24 >= -20 && chg24 <= 20),
    };

    // Sample unbiased hourly pool for matched random controls & episode recall base rate
    const isHour = b.ts % HOUR === 0;
    let cachedLbl = null;
    let cachedT24 = null;
    if (isHour && split !== 'PURGE') {
      cachedLbl = computeSqueezeLabels1m(execTs, m1Map, px15, btcPx15);
      cachedT24 = sim1mLongConservative(execTs, m1Map, fp, { holdMin: 1440, slFrac: 0.10, rtFeePct: 0.40, slOvershootFrac: 0.02, captureMtm: true });
      if (cachedLbl && !cachedT24.censored) {
        randPool.push({
          sym, execTs, split, qv24: qv24Scaled, liqTier, btc4hRet, atr15Pct: atr,
          lbl: cachedLbl, t24: cachedT24,
        });
      }
      if (cachedLbl?.sqz15_8_24h === 1 && execTs - lastEpTs >= DEDUP_MS) {
        lastEpTs = execTs;
        sqzEpisodes.push({ sym, epTs: execTs, split, liqTier });
      }
    }

    for (const arm of ARMS) {
      if (!trig[arm] || b.ts - lastFired[arm] < DEDUP_MS) continue;
      lastFired[arm] = b.ts;
      const t24 = cachedT24 || sim1mLongConservative(execTs, m1Map, fp, { holdMin: 1440, slFrac: 0.10, rtFeePct: 0.40, slOvershootFrac: 0.02, captureMtm: true });
      if (t24.censored) {
        censorCounts[arm][t24.censorReason] = (censorCounts[arm][t24.censorReason] || 0) + 1;
        continue;
      }
      const lbl = cachedLbl || computeSqueezeLabels1m(execTs, m1Map, px15, btcPx15);
      const t48 = sim1mLongConservative(execTs, m1Map, fp, { holdMin: 2880, slFrac: 0.15, rtFeePct: 0.40, slOvershootFrac: 0.02, captureMtm: false });
      const t12 = sim1mLongConservative(execTs, m1Map, fp, { holdMin: 720, slFrac: 0.07, rtFeePct: 0.40, slOvershootFrac: 0.02, captureMtm: false });
      const t24_2x = sim1mLongConservative(execTs, m1Map, fp, { holdMin: 1440, slFrac: 0.10, rtFeePct: 0.80, slOvershootFrac: 0.04, captureMtm: true });
      const t24_tail5 = sim1mLongConservative(execTs, m1Map, fp, { holdMin: 1440, slFrac: 0.10, rtFeePct: 0.40, slOvershootFrac: 0.05, captureMtm: false });
      const stageLeadMin = arm.startsWith('B1') || arm.startsWith('B2') || arm.startsWith('B3')
        ? (b.ts - armedCrowd) / M1
        : arm.startsWith('B5') || arm.startsWith('B6')
          ? (b.ts - armedNoFund) / M1
          : 0;
      evByArm[arm].push({
        sym, execTs, split, qv24: qv24Scaled, liqTier, btc4hRet, atr15Pct: atr,
        stageLeadMin, fund8hEq, prem15, topPosLS, topAcctLS, globAcctLS, oiBaseChg1h, oiBaseChg4h, takerImb1h, obi1Avg,
        lbl, t24, t48, t12, t24_2x, t24_tail5,
      });
    }
  }
  coinStats.push({ sym, days: coin.days, eligBars: coinElig, fundOkBars: coinFundOk, fundConflicts: fp.conflicts, fundSpan: fp.list.length ? `${new Date(fp.list[0].t).toISOString().slice(0, 10)}..${new Date(fp.list[fp.list.length - 1].t).toISOString().slice(0, 10)}` : 'NONE' });
  console.log(`  [${sym.padEnd(10)}] d=${String(coin.days).padStart(3)} elig=${String(coinElig).padStart(5)} B1=${evByArm.B1_SQZ_COVERING.filter((x) => x.sym === sym).length} B2=${evByArm.B2_SQZ_MOM_BUILD.filter((x) => x.sym === sym).length} C2=${evByArm.C2_SWEEP_RECLAIM_OBI_PERSIST.filter((x) => x.sym === sym).length}`);
}

// Build ATR terciles & stratified random pool
const allAtrs = randPool.map((x) => x.atr15Pct).filter(Number.isFinite);
const atrCuts = [pct(allAtrs, 1 / 3) ?? 0.5, pct(allAtrs, 2 / 3) ?? 1.0];
const poolByStratum = new Map();
for (const r of randPool) {
  const k = buildStratumKey(r, atrCuts);
  if (!poolByStratum.has(k)) poolByStratum.set(k, []);
  poolByStratum.get(k).push(r);
}

// Episode index per symbol for recall/lead-time
const epBySym = new Map();
for (const ep of sqzEpisodes) {
  if (!epBySym.has(ep.sym)) epBySym.set(ep.sym, []);
  epBySym.get(ep.sym).push(ep);
}
const evalRecall = (evs) => {
  if (!sqzEpisodes.length) return { strictPct: null, earlyPct: null, medLeadMin: null };
  const sigBySym = new Map();
  for (const e of evs) {
    if (!sigBySym.has(e.sym)) sigBySym.set(e.sym, []);
    sigBySym.get(e.sym).push(e.execTs);
  }
  let strict = 0, early = 0;
  const leads = [];
  for (const ep of sqzEpisodes) {
    const tsList = sigBySym.get(ep.sym);
    if (!tsList) continue;
    let hitS = false, hitE = false, bestLead = null;
    for (const st of tsList) {
      const dh = (st - ep.epTs) / HOUR; // negative = lead before episode!
      if (dh >= -12 && dh <= 0) { hitS = true; if (bestLead == null || -dh * 60 < bestLead) bestLead = -dh * 60; }
      if (dh >= -12 && dh <= 4) hitE = true;
    }
    if (hitS) strict++;
    if (hitE) early++;
    if (bestLead != null) leads.push(bestLead);
  }
  return {
    episodes: sqzEpisodes.length,
    strictPct: r2((strict / sqzEpisodes.length) * 100),
    earlyPct: r2((early / sqzEpisodes.length) * 100),
    medLeadMin: leads.length ? r2(med(leads)) : null,
  };
};

// Portfolio daily curves for paired block bootstrap vs CTRL_SIMPLE_MOM & CTRL_NEG_FUND_CARRY
const N_TRIALS_HIRES = ARMS.length * 3; // 3 horizons x 18 arms = 54
const toPortInput = (evs, key = 't24') => evs.filter((e) => e[key] && !e[key].censored).map((e) => ({
  sym: e.sym, execTs: e.execTs, exitTs: e[key].exitTs, qv24: e.qv24,
  exitReason: e[key].exitReason, pricePnlPct: e[key].pricePnlPct,
  fundPnlPct: e[key].fundPnlPct, feePnlPct: e[key].feePnlPct, netPnlPct: e[key].netPnlPct,
  mtmPts: e[key].mtmPts || [],
}));

const momPtMtm = simulateFixedQtyPortfolioMtm(toPortInput(evByArm.CTRL_SIMPLE_MOM), { day0Ms: D0_MS, nDays: N_DAYS, killMode: 'MTM_15' });
const negFundPtMtm = simulateFixedQtyPortfolioMtm(toPortInput(evByArm.CTRL_NEG_FUND_CARRY), { day0Ms: D0_MS, nDays: N_DAYS, killMode: 'MTM_15' });

const summary = {};
const rng = makeRng(20261229);

for (const arm of ARMS) {
  const evs = evByArm[arm];
  const nFilled = evs.length;
  const nCens = Object.values(censorCounts[arm]).reduce((s, x) => s + x, 0);
  const lab12 = evs.filter((e) => e.lbl?.sqz12_6_12h != null);
  const lab15 = evs.filter((e) => e.lbl?.sqz15_8_24h != null);
  const labTrap = evs.filter((e) => e.lbl?.falseBreakTrap12h != null);
  const labEx = evs.filter((e) => e.lbl?.sqzExBtc10_24h != null);

  const sqz12Hit = lab12.filter((e) => e.lbl.sqz12_6_12h === 1).length;
  const sqz15Hit = lab15.filter((e) => e.lbl.sqz15_8_24h === 1).length;
  const trapHit = labTrap.filter((e) => e.lbl.falseBreakTrap12h === 1).length;
  const exHit = labEx.filter((e) => e.lbl.sqzExBtc10_24h === 1).length;

  const pxRets = evs.map((e) => e.t24.pricePnlPct);
  const fundRets = evs.map((e) => e.t24.fundPnlPct);
  const netRets = evs.map((e) => e.t24.netPnlPct);
  const slSlips = evs.filter((e) => e.t24.exitReason === 'SL').map((e) => e.t24.slipBeyondStopPct);

  const ptMtm = simulateFixedQtyPortfolioMtm(toPortInput(evs, 't24'), { day0Ms: D0_MS, nDays: N_DAYS, killMode: 'MTM_15' });
  const ptUncap = simulateFixedQtyPortfolioMtm(toPortInput(evs, 't24'), { day0Ms: D0_MS, nDays: N_DAYS, killMode: 'NONE' });
  const ptEx10Mtm = simulateFixedQtyPortfolioMtm(toPortInput(evs, 't24'), { day0Ms: D0_MS, nDays: N_DAYS, killMode: 'MTM_15', excludeSyms: new Set(ptMtm.top10Syms) });
  const ptEx10Uncap = simulateFixedQtyPortfolioMtm(toPortInput(evs, 't24'), { day0Ms: D0_MS, nDays: N_DAYS, killMode: 'NONE', excludeSyms: new Set(ptUncap.top10Syms) });
  const pt2xMtm = simulateFixedQtyPortfolioMtm(toPortInput(evs, 't24_2x'), { day0Ms: D0_MS, nDays: N_DAYS, killMode: 'MTM_15' });
  const pt48Mtm = simulateFixedQtyPortfolioMtm(toPortInput(evs, 't48'), { day0Ms: D0_MS, nDays: N_DAYS, killMode: 'MTM_15' });
  const pt12Mtm = simulateFixedQtyPortfolioMtm(toPortInput(evs, 't12'), { day0Ms: D0_MS, nDays: N_DAYS, killMode: 'MTM_15' });

  const t48Filled = evs.filter((e) => e.t48 && !e.t48.censored);
  const t12Filled = evs.filter((e) => e.t12 && !e.t12.censored);
  const t2xFilled = evs.filter((e) => e.t24_2x && !e.t24_2x.censored);
  const tail5Filled = evs.filter((e) => e.t24_tail5 && !e.t24_tail5.censored);

  // Matched random control: 200 signal MC draws + 100 portfolio MC draws (keeps runtime <30s!)
  let randStats = null;
  if (nFilled >= 5) {
    const mcPx = [], mcNet = [], mcSqz12 = [], mcTrap = [];
    for (let b = 0; b < 200; b++) {
      const { picked } = drawMatchedControl(evs, poolByStratum, atrCuts, rng);
      if (!picked.length) continue;
      mcPx.push(mean(picked.map((x) => x.t24.pricePnlPct)));
      mcNet.push(mean(picked.map((x) => x.t24.netPnlPct)));
      const p12 = picked.filter((x) => x.lbl?.sqz12_6_12h != null);
      if (p12.length) mcSqz12.push((p12.filter((x) => x.lbl.sqz12_6_12h === 1).length / p12.length) * 100);
      const pt = picked.filter((x) => x.lbl?.falseBreakTrap12h != null);
      if (pt.length) mcTrap.push((pt.filter((x) => x.lbl.falseBreakTrap12h === 1).length / pt.length) * 100);
    }
    const obsPx = mean(pxRets), obsNet = mean(netRets);
    randStats = {
      reps: mcPx.length,
      randAvgPxPct: r3(mean(mcPx)),
      pBeatRandPx: r2((mcPx.filter((x) => obsPx > x).length / Math.max(1, mcPx.length)) * 100),
      randAvgNetPct: r3(mean(mcNet)),
      pBeatRandNet: r2((mcNet.filter((x) => obsNet > x).length / Math.max(1, mcNet.length)) * 100),
      randSqz12Pct: r2(mean(mcSqz12)),
      randTrap12Pct: r2(mean(mcTrap)),
    };
  }

  // Chronological & BTC regime splits
  const splitRows = {};
  for (const sp of ['H_EARLY', 'H_LATE']) {
    const sub = evs.filter((e) => e.split === sp);
    splitRows[sp] = sub.length ? {
      n: sub.length,
      pxPct: r3(mean(sub.map((e) => e.t24.pricePnlPct))),
      fundPct: r3(mean(sub.map((e) => e.t24.fundPnlPct))),
      netPct: r3(mean(sub.map((e) => e.t24.netPnlPct))),
    } : { n: 0 };
  }
  const btcUp = evs.filter((e) => e.btc4hRet != null && e.btc4hRet >= 0);
  const btcDn = evs.filter((e) => e.btc4hRet != null && e.btc4hRet < 0);

  summary[arm] = {
    candidates: nFilled + nCens,
    filled: nFilled,
    censored: nCens,
    censorReasons: censorCounts[arm],
    uniqueCoins: new Set(evs.map((e) => e.sym)).size,
    avgStageLeadMin: r2(mean(evs.map((e) => e.stageLeadMin))),
    sqz12Pct: lab12.length ? r2((sqz12Hit / lab12.length) * 100) : null,
    sqz12Ci95: wilsonCi95Pct(sqz12Hit, lab12.length),
    sqz15Pct: lab15.length ? r2((sqz15Hit / lab15.length) * 100) : null,
    sqzExBtc10Pct: labEx.length ? r2((exHit / labEx.length) * 100) : null,
    trap12Pct: labTrap.length ? r2((trapHit / labTrap.length) * 100) : null,
    avgMfe24Pct: r3(mean(evs.filter((e) => e.lbl?.mfe24Pct != null).map((e) => e.lbl.mfe24Pct))),
    avgMae24Pct: r3(mean(evs.filter((e) => e.lbl?.mae24Pct != null).map((e) => e.lbl.mae24Pct))),
    avgExBtc24Pct: r3(mean(evs.filter((e) => e.lbl?.exBtc24h != null).map((e) => e.lbl.exBtc24h))),
    recall: evalRecall(evs),
    h24Signal: {
      avgPxPct: r3(mean(pxRets)),
      medPxPct: r3(med(pxRets)),
      avgFundPct: r3(mean(fundRets)),
      avgNetPct: r3(mean(netRets)),
      exTop5PxPct: exTop5Mean(pxRets),
      exTop5NetPct: exTop5Mean(netRets),
      tPx: clusteredTStat(evs, (e) => e.t24.pricePnlPct),
      tNet: clusteredTStat(evs, (e) => e.t24.netPnlPct),
      slCount: slSlips.length,
      slSlipTailPct: slSlips.length ? { p50: r3(med(slSlips)), p95: r3(pct(slSlips, 0.95)), max: r3(Math.max(...slSlips)) } : null,
    },
    h24_2xAvgNetPct: t2xFilled.length ? r3(mean(t2xFilled.map((e) => e.t24_2x.netPnlPct))) : null,
    h24_tail5AvgNetPct: tail5Filled.length ? r3(mean(tail5Filled.map((e) => e.t24_tail5.netPnlPct))) : null,
    h48AvgPxNet: t48Filled.length ? { n: t48Filled.length, px: r3(mean(t48Filled.map((e) => e.t48.pricePnlPct))), fund: r3(mean(t48Filled.map((e) => e.t48.fundPnlPct))), net: r3(mean(t48Filled.map((e) => e.t48.netPnlPct))) } : null,
    h12AvgPxNet: t12Filled.length ? { n: t12Filled.length, px: r3(mean(t12Filled.map((e) => e.t12.pricePnlPct))), fund: r3(mean(t12Filled.map((e) => e.t12.fundPnlPct))), net: r3(mean(t12Filled.map((e) => e.t12.netPnlPct))) } : null,
    portPrimaryMtm15: {
      n: ptMtm.n, finalEq: ptMtm.finalEq, noFundEq: ptMtm.noFundEq,
      cumPriceUsd: ptMtm.cumPriceUsd, cumFundUsd: ptMtm.cumFundUsd, cumFeeUsd: ptMtm.cumFeeUsd,
      pfNet: ptMtm.pfNet, pfPx: ptMtm.pfPx, maxMtmDdPct: ptMtm.maxMtmDdPct,
      srAnn: ptMtm.srAnn, srPxFeeAnn: ptMtm.srPxFeeAnn, dsrPct: dsrPct(ptMtm.dailyRets, N_TRIALS_HIRES),
      killed: ptMtm.killed, killReason: ptMtm.killReason, killedAtIso: ptMtm.killedAtIso,
      exTop10Eq: ptEx10Mtm.finalEq, stress2xEq: pt2xMtm.finalEq,
      h48Eq: pt48Mtm.finalEq, h12Eq: pt12Mtm.finalEq,
      accountingErrUsd: ptMtm.accountingErrUsd,
    },
    DIAGNOSTIC_UNCAPPED: {
      n: ptUncap.n, finalEq: ptUncap.finalEq, noFundEq: ptUncap.noFundEq,
      cumPriceUsd: ptUncap.cumPriceUsd, cumFundUsd: ptUncap.cumFundUsd, cumFeeUsd: ptUncap.cumFeeUsd,
      pfNet: ptUncap.pfNet, maxMtmDdPct: ptUncap.maxMtmDdPct,
      srAnn: ptUncap.srAnn, dsrPct: dsrPct(ptUncap.dailyRets, N_TRIALS_HIRES),
      exTop10Eq: ptEx10Uncap.finalEq, hhi: ptUncap.hhi, top1Coin: ptUncap.top1Coin,
      accountingErrUsd: ptUncap.accountingErrUsd,
    },
    matchedRand: randStats,
    bootVsMomMtm: pairedBlockBoot(ptMtm.dailyRets, momPtMtm.dailyRets),
    bootVsNegFundMtm: pairedBlockBoot(ptMtm.dailyRets, negFundPtMtm.dailyRets),
    bootPxVsMomMtm: pairedBlockBoot(ptMtm.dailyPxFeeRets, momPtMtm.dailyPxFeeRets),
    splits: splitRows,
    btcRegime: {
      up: { n: btcUp.length, px: btcUp.length ? r3(mean(btcUp.map((e) => e.t24.pricePnlPct))) : null, net: btcUp.length ? r3(mean(btcUp.map((e) => e.t24.netPnlPct))) : null },
      dn: { n: btcDn.length, px: btcDn.length ? r3(mean(btcDn.map((e) => e.t24.pricePnlPct))) : null, net: btcDn.length ? r3(mean(btcDn.map((e) => e.t24.netPnlPct))) : null },
    },
  };
}

const out = {
  generatedAtUtc: new Date().toISOString(),
  tier: 'HIRES_S3_225D_BINANCE_USDM',
  priorMiningNote: 'DIAGNOSTIC ONLY (previously cached historical archive, small 25-alt universe).',
  nTrials: N_TRIALS_HIRES,
  altCoinsCount: altCoins.length,
  totalFundingConflicts,
  atrCuts,
  sqzEpisodesCount: sqzEpisodes.length,
  randPoolSize: randPool.length,
  fieldCov,
  coinStats,
  summary,
};

await fs.writeFile(path.join(OUT, '02_hires_s3_225d_squeeze.json'), JSON.stringify(out, null, 2));
console.log('\n=== HIRES_S3 225D SUMMARY (PRIMARY: H24_SL10, MTM 15% KILL) ===');
for (const arm of ARMS) {
  const s = summary[arm];
  const p = s.portPrimaryMtm15;
  const u = s.DIAGNOSTIC_UNCAPPED;
  console.log(`${arm.padEnd(29)} n=${String(s.filled).padStart(4)}(c=${String(s.censored).padStart(2)}) sqz12=${String(s.sqz12Pct ?? '-').padStart(5)}% trap=${String(s.trap12Pct ?? '-').padStart(5)}% px=${String(s.h24Signal.avgPxPct ?? '-').padStart(6)}% f=${String(s.h24Signal.avgFundPct ?? '-').padStart(5)}% net=${String(s.h24Signal.avgNetPct ?? '-').padStart(6)}% | MTM15:$${String(p.finalEq).padStart(7)}(nf:$${p.noFundEq},DD:${p.maxMtmDdPct}%,k=${p.killed?'Y':'N'}) | UNCAP:$${u.finalEq}(ex10:$${u.exTop10Eq})`);
}
console.log('\nfieldCov:', JSON.stringify(fieldCov));
