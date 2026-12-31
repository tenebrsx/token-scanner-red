/**
 * 03_run_18m_squeeze.mjs — Broad 18-Month (2025-07-01..2026-12-25) Binance USD-M Squeeze Study.
 *
 * Strictly sequential, 1 coin in memory via flat typed arrays (~45 MB/coin, --max-old-space-size=768 safe).
 * Key forensic safeguards:
 *   - causal18mHourKey(execTs): fixes 55-min lookahead in 18M metrics JSONs!
 *   - oiBaseProxy = oiUsd / px_at_h55 (labeled proxy! guards price-inflation OI mirage).
 *   - whale1h = topPosLS (size ratio!), retail1h = globalAcctLS long% (account ratio, NOT size!).
 *   - chunks_1m[5]=baseVol, chunks_1m[6]=takerBuyBase (EXACT aggressive taker flow!).
 *   - Missing L2 OBI, premium/basis, topAcctLS = UNKNOWN (NEVER imputed or faked!).
 *   - Merged funding from mega_7y + 4 vault funding JSONs; missing coverage censored fail-closed.
 *   - Primary portfolio: fixed $100 qty, max 10 concurrent, PERMANENT 15% HOURLY MTM KILL.
 *
 * Prior-mining notice: 18M archive was previously mined -> DIAGNOSTIC ONLY, NOT independent OOS.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import {
  M1, M15, HOUR, DAY,
  isExcludedSqueezeSymbol, splitOf18m, causal18mHourKey, liqTierOf,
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
const FDIR_M7 = path.join(CACHE, 'mega_7y/funding');

const PREREG = JSON.parse(await fs.readFile(path.join(LAB, 'PREREG_LONG_SQUEEZE_LAB_R1.json'), 'utf8'));
const TH = PREREG.thresholds;
const MIN_QV24 = PREREG.eligibility.minQv24Usd;
const DEDUP_MS = PREREG.eligibility.dedupHours * HOUR;
const ARM_WIN_MS = PREREG.arms.familyB_confirm.armedWindowHours * HOUR;

const D0 = Date.UTC(2025, 6, 1, 0, 0, 0);
const D1 = Date.UTC(2026, 11, 26, 0, 0, 0);
const TOTAL_MIN = Math.ceil((D1 - D0) / M1);
const N_DAYS = Math.ceil((D1 - D0) / DAY);

const VAULTS = [
  { root: 'token_scanner_2025_h2', met: 'metrics_h2_2025', cDir: 'chunks_1m', subs: ['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'], gz: true },
  { root: 'token_scanner_2026_h1', met: 'metrics_h1', cDir: 'chunks_1m', subs: ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'], gz: true },
  { root: 'token_scanner_90d_oos', met: 'metrics90d', cDir: 'chunks_1m', subs: ['c1', 'c2', 'c3'], gz: false },
  { root: 'token_scanner_90d', met: 'metrics90d', cDir: 'chunks_v2', subs: ['c1', 'c2', 'c3'], gz: false },
];

const ARMS = [
  'SETUP_A_CROWD', 'SETUP_A_NO_FUND',
  'B1_SQZ_COVERING', 'B2_SQZ_MOM_BUILD', 'B3_SQZ_CONFIRM_NOOI', 'B4_CONFIRM_UNSTAGED',
  'B5_NOFUND_COVERING', 'B6_NOFUND_MOM_BUILD',
  'C1_SWEEP_RECLAIM_FLOW',
  'CTRL_SIMPLE_MOM', 'CTRL_NEG_FUND_CARRY', 'CTRL_FUND_EXTREME_CARRY',
];

async function readJson(fp) {
  try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; }
}
async function readGzJson(fp) {
  try {
    const buf = await fs.readFile(fp);
    return JSON.parse(zlib.gunzipSync(buf).toString('utf8'));
  } catch { return null; }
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

// Compact hourly MTM storage: Float32Array of [uPx0, uFund0, uPx1, uFund1, ...] starting at mtmStartTs
function packMtm(mtmPts) {
  if (!mtmPts || !mtmPts.length) return { sTs: 0, arr: null };
  const arr = new Float32Array(mtmPts.length * 2);
  for (let i = 0; i < mtmPts.length; i++) {
    arr[i * 2] = mtmPts[i][1];
    arr[i * 2 + 1] = mtmPts[i][2];
  }
  return { sTs: mtmPts[0][0], arr };
}
function unpackMtm(sTs, arr) {
  if (!arr || !arr.length) return [];
  const n = arr.length / 2;
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = [sTs + i * HOUR, arr[i * 2], arr[i * 2 + 1]];
  return out;
}

// Preload BTCUSDT 15m close series (same-venue Binance USD-M)
const btcPx15 = new Map();
for (const v of VAULTS) {
  const a = await readJson(path.join(CACHE, v.root, 'klines15m/BTCUSDT.json'));
  if (!Array.isArray(a)) continue;
  for (const r of a) { const ts = +r[0], c = +r[4]; if (ts > 0 && c > 0) btcPx15.set(ts, c); }
}

// Discover union of symbols across 4 vaults (excl. BTCUSDT, stables, stock-perps, HKD, ambiguous CVXUSDT)
const symSet = new Set();
for (const v of VAULTS) {
  const fs1 = await fs.readdir(path.join(CACHE, v.root, 'klines15m'));
  for (const f of fs1) if (f.endsWith('.json')) symSet.add(f.replace('.json', ''));
}
const allAlts = [...symSet].filter((s) => !isExcludedSqueezeSymbol(s)).sort();
console.log(`[18M] BTC bars=${btcPx15.size}, alts=${allAlts.length}`);

// Allocate reusable flat typed arrays ONCE (~25 MB total, ZERO per-coin reallocation churn!)
const m1O = new Float32Array(TOTAL_MIN);
const m1H = new Float32Array(TOTAL_MIN);
const m1L = new Float32Array(TOTAL_MIN);
const m1C = new Float32Array(TOTAL_MIN);
const m1V = new Float32Array(TOTAL_MIN);
const m1TB = new Float32Array(TOTAL_MIN);
const m1Adapter = {
  get(ts) {
    const mi = Math.floor((ts - D0) / M1);
    if (mi < 0 || mi >= TOTAL_MIN) return undefined;
    const o = m1O[mi];
    if (!(o > 0)) return undefined;
    return [o, m1H[mi], m1L[mi], m1C[mi]];
  },
};

const evByArm = Object.fromEntries(ARMS.map((a) => [a, []]));
const censorCounts = Object.fromEntries(ARMS.map((a) => [a, {}]));
const randPool = [];
const sqzEpisodes = [];
const fieldCov = {
  eligBars: 0, hasFund: 0, hasOiProxy4h: 0, hasOiProxy2h: 0, hasTopPos: 0, hasGlobAcct: 0,
  hasTakerFlow1h: 0, oiMirageUsdUpBaseFlat: 0,
};
let totalFundingConflicts = 0;
let coinsProcessed = 0;
const tStart = Date.now();

for (let si = 0; si < allAlts.length; si++) {
  const sym = allAlts[si];
  // 1. Load & dedupe 15m klines
  const k15Map = new Map();
  const oi1h = Object.create(null);
  const whale1h = Object.create(null);
  const retail1h = Object.create(null);
  const fundSrcs = [];
  const m7 = await readJson(path.join(FDIR_M7, `${sym}.json`));
  if (m7) fundSrcs.push(m7);

  for (const v of VAULTS) {
    const k = await readJson(path.join(CACHE, v.root, 'klines15m', `${sym}.json`));
    if (Array.isArray(k)) {
      for (const r of k) {
        const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], vol = +r[5] || 0, qv = +r[6] || vol * c;
        if (ts >= D0 - 2 * DAY && ts < D1 && o > 0 && c > 0) k15Map.set(ts, [ts, o, h, l, c, vol, qv]);
      }
    }
    const met = await readJson(path.join(CACHE, v.root, v.met, `${sym}.json`));
    if (met) {
      if (met.oi1h) Object.assign(oi1h, met.oi1h);
      if (met.whale1h) Object.assign(whale1h, met.whale1h);
      if (met.retail1h) Object.assign(retail1h, met.retail1h);
    }
    const f = await readJson(path.join(CACHE, v.root, 'funding', `${sym}.json`));
    if (f?.length) fundSrcs.push(f);
  }
  const kl15 = [...k15Map.values()].sort((a, b) => a[0] - b[0]);
  if (kl15.length < 150) continue;
  const fp = mergeFundingSources(fundSrcs);
  totalFundingConflicts += fp.conflicts;

  // 2. Clear & load 1m chunks into flat typed arrays (cols: [ts, o, h, l, c, baseVol, takerBuyBase])
  m1O.fill(0); m1H.fill(0); m1L.fill(0); m1C.fill(0); m1V.fill(0); m1TB.fill(0);
  let loaded1m = 0;
  for (const v of VAULTS) {
    for (const sub of v.subs) {
      const fn = `${sym}.${v.gz ? 'json.gz' : 'json'}`;
      const p = path.join(CACHE, v.root, v.cDir, sub, fn);
      const arr = v.gz ? await readGzJson(p) : await readJson(p);
      if (!Array.isArray(arr)) continue;
      for (let i = 0; i < arr.length; i++) {
        const r = arr[i];
        const ts = +r[0];
        if (ts < D0 || ts >= D1) continue;
        const mi = Math.floor((ts - D0) / M1);
        if (mi < 0 || mi >= TOTAL_MIN) continue;
        const o = +r[1], h = +r[2], l = +r[3], c = +r[4];
        if (!(o > 0 && h > 0 && l > 0 && c > 0)) continue;
        m1O[mi] = o; m1H[mi] = h; m1L[mi] = l; m1C[mi] = c;
        m1V[mi] = +r[5] || 0;
        m1TB[mi] = +r[6] || 0; // verified exact takerBuyBase!
        loaded1m++;
      }
    }
  }
  if (loaded1m < 5000) continue;
  coinsProcessed++;

  // Precompute 15m rolling bbWidth20, atr15%, taker sums, px15Map
  const n = kl15.length;
  const px15 = new Map();
  const closes = new Float64Array(n);
  const bbWidth = new Float64Array(n).fill(NaN);
  const atr15 = new Float64Array(n).fill(NaN);
  const barV = new Float64Array(n);
  const barTB = new Float64Array(n);
  const barCov1m = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const b = kl15[i];
    px15.set(b[0], b[4]);
    closes[i] = b[4];
    const mi0 = Math.floor((b[0] - D0) / M1);
    if (mi0 >= 0 && mi0 + 14 < TOTAL_MIN) {
      let vs = 0, tbs = 0, cnt = 0;
      for (let m = 0; m < 15; m++) {
        if (m1O[mi0 + m] > 0) { vs += m1V[mi0 + m]; tbs += m1TB[mi0 + m]; cnt++; }
      }
      barV[i] = vs; barTB[i] = tbs; barCov1m[i] = cnt;
    }
  }
  for (let i = 19; i < n; i++) {
    let s = 0; for (let j = i - 19; j <= i; j++) s += closes[j];
    const m = s / 20;
    let vv = 0; for (let j = i - 19; j <= i; j++) { const d = closes[j] - m; vv += d * d; }
    bbWidth[i] = m > 0 ? (4 * Math.sqrt(vv / 20) / m) * 100 : NaN;
  }
  for (let i = 14; i < n; i++) {
    let trSum = 0;
    for (let j = i - 13; j <= i; j++) {
      const pc = kl15[j - 1][4];
      const tr = Math.max(kl15[j][2] - kl15[j][3], Math.abs(kl15[j][2] - pc), Math.abs(kl15[j][3] - pc));
      trSum += pc > 0 ? (tr / pc) * 100 : 0;
    }
    atr15[i] = trSum / 14;
  }

  // Causal oiBaseProxy helper: oiUsd[h] / px_at_(h+55m) (fallback 15m close at h+45m, strictly <= execTs!)
  const getOiBaseProxy = (hKey) => {
    const oiUsd = Number(oi1h[hKey]);
    if (!(oiUsd > 0)) return { oiUsd: null, oiBaseP: null };
    const mi = Math.floor((hKey + 55 * M1 - D0) / M1);
    let px = mi >= 0 && mi < TOTAL_MIN ? m1C[mi] : 0;
    if (!(px > 0)) px = px15.get(hKey + 45 * M1) || 0;
    return { oiUsd, oiBaseP: px > 0 ? oiUsd / px : null };
  };

  let armedCrowd = -Infinity, armedNoFund = -Infinity;
  const lastFired = Object.fromEntries(ARMS.map((a) => [a, -Infinity]));
  let lastEpTs = -Infinity;

  for (let k = 48; k < n - 2; k++) {
    const b = kl15[k];
    const bTs = b[0];
    if (bTs < D0) continue;
    const execTs = bTs + M15;
    if (execTs >= D1) continue;
    const split = splitOf18m(execTs, 48 * HOUR);

    const qvStart = Math.max(0, k - 95);
    let qv24 = 0; for (let i = qvStart; i <= k; i++) qv24 += kl15[i][6];
    const qv24Scaled = k >= 95 ? qv24 : qv24 * (96 / (k + 1));
    if (qv24Scaled < MIN_QV24) continue;
    fieldCov.eligBars++;

    const p24 = k >= 96 ? kl15[k - 96][4] : kl15[0][4];
    const chg24 = p24 > 0 ? ((b[4] - p24) / p24) * 100 : null;
    const ret1h = kl15[k - 4][4] > 0 ? ((b[4] - kl15[k - 4][4]) / kl15[k - 4][4]) * 100 : null;
    const btcNow = btcPx15.get(bTs), btc4 = btcPx15.get(bTs - 4 * HOUR);
    const btc4hRet = btcNow > 0 && btc4 > 0 ? ((btcNow - btc4) / btc4) * 100 : null;
    const clv = b[2] > b[3] ? (b[4] - b[3]) / (b[2] - b[3]) : 0.5;
    const atr = Number.isFinite(atr15[k]) ? atr15[k] : null;
    const liqTier = liqTierOf(qv24Scaled);

    // Exact 1m aggressive taker flow (require >= 45/60m coverage for 1h, >= 22/30m for 30m)
    let v1h = 0, tb1h = 0, c1h = 0;
    for (let i = k - 3; i <= k; i++) { v1h += barV[i]; tb1h += barTB[i]; c1h += barCov1m[i]; }
    const takerImb1h = c1h >= 45 && v1h > 0 ? ((2 * tb1h - v1h) / v1h) * 100 : null;
    const c30 = barCov1m[k - 1] + barCov1m[k];
    const v30 = barV[k - 1] + barV[k];
    const tb30 = barTB[k - 1] + barTB[k];
    const takerImb30m = c30 >= 22 && v30 > 0 ? ((2 * tb30 - v30) / v30) * 100 : null;
    if (takerImb1h != null) fieldCov.hasTakerFlow1h++;

    // STRICTLY CAUSAL 18M metrics lookup (fixes 55-min lookahead trap!)
    const hKey = causal18mHourKey(execTs);
    const topPosLS = Number(whale1h[hKey]) > 0 ? Number(whale1h[hKey]) : null;
    const globAcctLongPct = Number(retail1h[hKey]) > 0 ? Number(retail1h[hKey]) : null;
    const oNow = getOiBaseProxy(hKey);
    const o2h = getOiBaseProxy(hKey - 2 * HOUR);
    const o4h = getOiBaseProxy(hKey - 4 * HOUR);
    const oiBasePChg2h = oNow.oiBaseP && o2h.oiBaseP ? ((oNow.oiBaseP - o2h.oiBaseP) / o2h.oiBaseP) * 100 : null;
    const oiBasePChg4h = oNow.oiBaseP && o4h.oiBaseP ? ((oNow.oiBaseP - o4h.oiBaseP) / o4h.oiBaseP) * 100 : null;
    const oiUsdChg4h = oNow.oiUsd && o4h.oiUsd ? ((oNow.oiUsd - o4h.oiUsd) / o4h.oiUsd) * 100 : null;

    if (oiBasePChg4h != null) fieldCov.hasOiProxy4h++;
    if (oiBasePChg2h != null) fieldCov.hasOiProxy2h++;
    if (topPosLS != null) fieldCov.hasTopPos++;
    if (globAcctLongPct != null) fieldCov.hasGlobAcct++;
    if (oiUsdChg4h != null && oiBasePChg4h != null && oiUsdChg4h >= 2.0 && oiBasePChg4h <= 0) fieldCov.oiMirageUsdUpBaseFlat++;

    const fInfo = lastFundingCausal(fp, execTs);
    const fund8hEq = fInfo ? fInfo.rate8hEq : null;
    if (fund8hEq != null) fieldCov.hasFund++;

    // Structure
    const bbPct = pctRankWindow(bbWidth, k, 672, 96);
    const loSt = Math.max(0, k - 96);
    let prior24Low = Infinity;
    for (let i = loSt; i < k; i++) if (kl15[i][3] < prior24Low) prior24Low = kl15[i][3];
    const failedBd24 = Number.isFinite(prior24Low) && b[3] <= prior24Low * 1.005 && b[4] > prior24Low;
    const compressedOrFailBd = (bbPct != null && bbPct <= TH.setupBbPctile7dMax) || failedBd24;

    let prior1hHigh = -Infinity;
    for (let i = k - 4; i < k; i++) if (kl15[i][2] > prior1hHigh) prior1hHigh = kl15[i][2];

    const inSetupChg = chg24 != null && chg24 >= TH.setupChg24MinPct && chg24 <= TH.setupChg24MaxPct;
    const setupANoFund = Boolean(topPosLS != null && topPosLS <= TH.topPosLsShortMax && oiBasePChg4h != null && oiBasePChg4h >= TH.setupOiBaseBuild4hMinPct && compressedOrFailBd && inSetupChg);
    const setupACrowd = Boolean(setupANoFund && fund8hEq != null && fund8hEq <= TH.setupFund8hEqMax);
    if (setupACrowd) armedCrowd = bTs;
    if (setupANoFund) armedNoFund = bTs;

    const hasCrowdArm = bTs - armedCrowd <= ARM_WIN_MS;
    const hasNoFundArm = bTs - armedNoFund <= ARM_WIN_MS;

    const momPriceTrig = ret1h != null && ret1h >= TH.confirmRet1hMinPct && b[4] > prior1hHigh && clv >= TH.confirmClvMin && chg24 != null && chg24 <= TH.confirmChg24MaxPct;
    const confirmBase = momPriceTrig && takerImb1h != null && takerImb1h >= TH.confirmTakerImb1hMinPct;
    const isCovering = oiBasePChg2h != null && oiBasePChg2h <= TH.coverOiBaseMaxPct;
    const isMomBuild = oiBasePChg2h != null && oiBasePChg2h >= TH.momBuildOiBaseMinPct;

    let sweepOk = false;
    if (k >= 10) {
      let priorLowC = Infinity;
      for (let i = Math.max(0, k - 98); i <= k - 2; i++) if (kl15[i][3] < priorLowC) priorLowC = kl15[i][3];
      const sweepLow = Math.min(kl15[k - 1][3], b[3]);
      sweepOk = Number.isFinite(priorLowC) && sweepLow < priorLowC * (1 - TH.sweepDepthFrac) && b[4] > priorLowC && clv >= TH.sweepClvMin && chg24 != null && chg24 <= TH.sweepChg24MaxPct;
    }
    const c1 = Boolean(sweepOk && takerImb30m != null && takerImb30m >= TH.sweepTakerImb30mMinPct);

    const trig = {
      SETUP_A_CROWD: setupACrowd,
      SETUP_A_NO_FUND: setupANoFund,
      B1_SQZ_COVERING: hasCrowdArm && confirmBase && isCovering,
      B2_SQZ_MOM_BUILD: hasCrowdArm && confirmBase && isMomBuild,
      B3_SQZ_CONFIRM_NOOI: hasCrowdArm && confirmBase,
      B4_CONFIRM_UNSTAGED: confirmBase && isCovering,
      B5_NOFUND_COVERING: hasNoFundArm && confirmBase && isCovering,
      B6_NOFUND_MOM_BUILD: hasNoFundArm && confirmBase && isMomBuild,
      C1_SWEEP_RECLAIM_FLOW: c1,
      CTRL_SIMPLE_MOM: momPriceTrig,
      CTRL_NEG_FUND_CARRY: Boolean(fund8hEq != null && fund8hEq <= -0.0005 && chg24 != null && chg24 >= -20 && chg24 <= 20),
      CTRL_FUND_EXTREME_CARRY: Boolean(fund8hEq != null && fund8hEq <= -0.0020 && chg24 != null && chg24 >= -20 && chg24 <= 20),
    };

    // Sample unbiased 6-hourly pool for matched controls (~90k bars max, low RAM)
    const is6hSample = bTs % (6 * HOUR) === 0;
    let cachedLbl = null;
    let cachedT24 = null;
    if (is6hSample && split !== 'PURGE') {
      cachedLbl = computeSqueezeLabels1m(execTs, m1Adapter, px15, btcPx15);
      cachedT24 = sim1mLongConservative(execTs, m1Adapter, fp, { holdMin: 1440, slFrac: 0.10, rtFeePct: 0.40, slOvershootFrac: 0.02, captureMtm: false });
      if (cachedLbl && !cachedT24.censored) {
        randPool.push({
          sym, execTs, split, qv24: qv24Scaled, liqTier, btc4hRet, atr15Pct: atr,
          sqz12: cachedLbl.sqz12_6_12h, trap12: cachedLbl.falseBreakTrap12h,
          px: cachedT24.pricePnlPct, net: cachedT24.netPnlPct, fund: cachedT24.fundPnlPct,
        });
      }
      if (cachedLbl?.sqz15_8_24h === 1 && execTs - lastEpTs >= DEDUP_MS) {
        lastEpTs = execTs;
        sqzEpisodes.push({ sym, epTs: execTs, split, liqTier });
      }
    }

    for (const arm of ARMS) {
      if (!trig[arm] || bTs - lastFired[arm] < DEDUP_MS) continue;
      lastFired[arm] = bTs;
      const t24 = cachedT24 && cachedT24.mtmPts ? cachedT24 : sim1mLongConservative(execTs, m1Adapter, fp, { holdMin: 1440, slFrac: 0.10, rtFeePct: 0.40, slOvershootFrac: 0.02, captureMtm: true });
      if (t24.censored) {
        censorCounts[arm][t24.censorReason] = (censorCounts[arm][t24.censorReason] || 0) + 1;
        continue;
      }
      const lbl = cachedLbl || computeSqueezeLabels1m(execTs, m1Adapter, px15, btcPx15);
      const t48 = sim1mLongConservative(execTs, m1Adapter, fp, { holdMin: 2880, slFrac: 0.15, rtFeePct: 0.40, slOvershootFrac: 0.02, captureMtm: false });
      const t12 = sim1mLongConservative(execTs, m1Adapter, fp, { holdMin: 720, slFrac: 0.07, rtFeePct: 0.40, slOvershootFrac: 0.02, captureMtm: false });
      const t2x = sim1mLongConservative(execTs, m1Adapter, fp, { holdMin: 1440, slFrac: 0.10, rtFeePct: 0.80, slOvershootFrac: 0.04, captureMtm: false });
      const tTail5 = sim1mLongConservative(execTs, m1Adapter, fp, { holdMin: 1440, slFrac: 0.10, rtFeePct: 0.40, slOvershootFrac: 0.05, captureMtm: false });
      const packed = packMtm(t24.mtmPts);
      const stageLeadMin = arm.startsWith('B1') || arm.startsWith('B2') || arm.startsWith('B3')
        ? (bTs - armedCrowd) / M1
        : arm.startsWith('B5') || arm.startsWith('B6')
          ? (bTs - armedNoFund) / M1
          : 0;
      evByArm[arm].push({
        sym, execTs, exitTs: t24.exitTs, qv24: qv24Scaled, split, liqTier, btc4hRet, atr15Pct: atr,
        stageLeadMin, fund8hEq,
        er: t24.exitReason, px: t24.pricePnlPct, fn: t24.fundPnlPct, fe: t24.feePnlPct, nt: t24.netPnlPct, slip: t24.slipBeyondStopPct,
        sTs: packed.sTs, mtm: packed.arr,
        t48: t48.censored ? null : { exitTs: t48.exitTs, er: t48.exitReason, px: t48.pricePnlPct, fn: t48.fundPnlPct, fe: t48.feePnlPct, nt: t48.netPnlPct },
        t12: t12.censored ? null : { exitTs: t12.exitTs, er: t12.exitReason, px: t12.pricePnlPct, fn: t12.fundPnlPct, fe: t12.feePnlPct, nt: t12.netPnlPct },
        t2x: t2x.censored ? null : { exitTs: t2x.exitTs, er: t2x.exitReason, px: t2x.pricePnlPct, fn: t2x.fundPnlPct, fe: t2x.feePnlPct, nt: t2x.netPnlPct },
        tail5: tTail5.censored ? null : tTail5.netPnlPct,
        sqz12: lbl?.sqz12_6_12h ?? null, sqz15: lbl?.sqz15_8_24h ?? null,
        sqzEx: lbl?.sqzExBtc10_24h ?? null, trap12: lbl?.falseBreakTrap12h ?? null,
        mfe24: lbl?.mfe24Pct ?? null, mae24: lbl?.mae24Pct ?? null, exBtc24: lbl?.exBtc24h ?? null,
      });
    }
  }
  if ((si + 1) % 25 === 0 || si === allAlts.length - 1) {
    const rssMb = Math.round(process.memoryUsage().rss / 1e6);
    console.log(`  [18M ${si + 1}/${allAlts.length}] sym=${sym} rss=${rssMb}MB dt=${((Date.now() - tStart) / 1000).toFixed(0)}s B1=${evByArm.B1_SQZ_COVERING.length} B2=${evByArm.B2_SQZ_MOM_BUILD.length} C1=${evByArm.C1_SWEEP_RECLAIM_FLOW.length} pool=${randPool.length}`);
  }
}

console.log(`[18M] Collection done in ${((Date.now() - tStart) / 1000).toFixed(1)}s. Analyzing...`);
const allAtrs = randPool.map((x) => x.atr15Pct).filter(Number.isFinite);
const atrCuts = [pct(allAtrs, 1 / 3) ?? 0.5, pct(allAtrs, 2 / 3) ?? 1.0];
const poolByStratum = new Map();
for (const r of randPool) {
  const k = buildStratumKey(r, atrCuts);
  if (!poolByStratum.has(k)) poolByStratum.set(k, []);
  poolByStratum.get(k).push(r);
}

const evalRecall = (evs) => {
  if (!sqzEpisodes.length) return { episodes: 0, strictPct: null, earlyPct: null, medLeadMin: null };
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
      const dh = (st - ep.epTs) / HOUR;
      if (dh >= -12 && dh <= 0) { hitS = true; if (bestLead == null || -dh * 60 < bestLead) bestLead = -dh * 60; }
      if (dh >= -12 && dh <= 4) hitE = true;
    }
    if (hitS) strict++;
    if (hitE) early++;
    if (bestLead != null) leads.push(bestLead);
  }
  return { episodes: sqzEpisodes.length, strictPct: r2((strict / sqzEpisodes.length) * 100), earlyPct: r2((early / sqzEpisodes.length) * 100), medLeadMin: leads.length ? r2(med(leads)) : null };
};

const toPortInput = (evs) => evs.map((e) => ({
  sym: e.sym, execTs: e.execTs, exitTs: e.exitTs, qv24: e.qv24,
  exitReason: e.er, pricePnlPct: e.px, fundPnlPct: e.fn, feePnlPct: e.fe, netPnlPct: e.nt,
  mtmPts: unpackMtm(e.sTs, e.mtm),
}));
const toSimplePort = (evs, key) => evs.filter((e) => e[key]).map((e) => ({
  sym: e.sym, execTs: e.execTs, exitTs: e[key].exitTs, qv24: e.qv24,
  exitReason: e[key].er, pricePnlPct: e[key].px, fundPnlPct: e[key].fn, feePnlPct: e[key].fe, netPnlPct: e[key].nt,
  mtmPts: [],
}));

const N_TRIALS_18M = ARMS.length * 3; // 36
const momPtMtm = simulateFixedQtyPortfolioMtm(toPortInput(evByArm.CTRL_SIMPLE_MOM), { day0Ms: D0, nDays: N_DAYS, killMode: 'MTM_15' });
const negFundPtMtm = simulateFixedQtyPortfolioMtm(toPortInput(evByArm.CTRL_NEG_FUND_CARRY), { day0Ms: D0, nDays: N_DAYS, killMode: 'MTM_15' });

const summary = {};
const rng = makeRng(20261230);

for (const arm of ARMS) {
  const evs = evByArm[arm];
  const nFilled = evs.length;
  const nCens = Object.values(censorCounts[arm]).reduce((s, x) => s + x, 0);
  const lab12 = evs.filter((e) => e.sqz12 != null);
  const lab15 = evs.filter((e) => e.sqz15 != null);
  const labTrap = evs.filter((e) => e.trap12 != null);
  const labEx = evs.filter((e) => e.sqzEx != null);
  const sqz12Hit = lab12.filter((e) => e.sqz12 === 1).length;
  const sqz15Hit = lab15.filter((e) => e.sqz15 === 1).length;
  const trapHit = labTrap.filter((e) => e.trap12 === 1).length;
  const exHit = labEx.filter((e) => e.sqzEx === 1).length;

  const pxRets = evs.map((e) => e.px);
  const fundRets = evs.map((e) => e.fn);
  const netRets = evs.map((e) => e.nt);
  const slSlips = evs.filter((e) => e.er === 'SL').map((e) => e.slip);

  const pIn = toPortInput(evs);
  const ptMtm = simulateFixedQtyPortfolioMtm(pIn, { day0Ms: D0, nDays: N_DAYS, killMode: 'MTM_15' });
  const ptUncap = simulateFixedQtyPortfolioMtm(pIn, { day0Ms: D0, nDays: N_DAYS, killMode: 'NONE' });
  const ptEx10Mtm = simulateFixedQtyPortfolioMtm(pIn, { day0Ms: D0, nDays: N_DAYS, killMode: 'MTM_15', excludeSyms: new Set(ptMtm.top10Syms) });
  const ptEx10Uncap = simulateFixedQtyPortfolioMtm(pIn, { day0Ms: D0, nDays: N_DAYS, killMode: 'NONE', excludeSyms: new Set(ptUncap.top10Syms) });
  const pt2xUncap = simulateFixedQtyPortfolioMtm(toSimplePort(evs, 't2x'), { day0Ms: D0, nDays: N_DAYS, killMode: 'NONE' });
  const pt48Uncap = simulateFixedQtyPortfolioMtm(toSimplePort(evs, 't48'), { day0Ms: D0, nDays: N_DAYS, killMode: 'NONE' });
  const pt12Uncap = simulateFixedQtyPortfolioMtm(toSimplePort(evs, 't12'), { day0Ms: D0, nDays: N_DAYS, killMode: 'NONE' });
  // Note: 2x stress with MTM kill conservatively approximated on realized closed curve if MTM pts omitted; label explicitly!
  const pt2xMtm = simulateFixedQtyPortfolioMtm(toSimplePort(evs, 't2x'), { day0Ms: D0, nDays: N_DAYS, killMode: 'MTM_15' });

  const t48F = evs.filter((e) => e.t48);
  const t12F = evs.filter((e) => e.t12);
  const t2xF = evs.filter((e) => e.t2x);
  const t5F = evs.filter((e) => e.tail5 != null);

  let randStats = null;
  if (nFilled >= 5) {
    const mcPx = [], mcNet = [], mcSqz12 = [], mcTrap = [];
    for (let b = 0; b < 200; b++) {
      const { picked } = drawMatchedControl(evs, poolByStratum, atrCuts, rng);
      if (!picked.length) continue;
      mcPx.push(mean(picked.map((x) => x.px)));
      mcNet.push(mean(picked.map((x) => x.net)));
      const p12 = picked.filter((x) => x.sqz12 != null);
      if (p12.length) mcSqz12.push((p12.filter((x) => x.sqz12 === 1).length / p12.length) * 100);
      const pt = picked.filter((x) => x.trap12 != null);
      if (pt.length) mcTrap.push((pt.filter((x) => x.trap12 === 1).length / pt.length) * 100);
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

  const splitRows = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const sub = evs.filter((e) => e.split === sp);
    splitRows[sp] = sub.length ? {
      n: sub.length,
      pxPct: r3(mean(sub.map((e) => e.px))),
      fundPct: r3(mean(sub.map((e) => e.fn))),
      netPct: r3(mean(sub.map((e) => e.nt))),
    } : { n: 0 };
  }
  const liqRows = {};
  for (const lt of ['LOW', 'MID', 'HIGH']) {
    const sub = evs.filter((e) => e.liqTier === lt);
    liqRows[lt] = sub.length ? {
      n: sub.length,
      pxPct: r3(mean(sub.map((e) => e.px))),
      fundPct: r3(mean(sub.map((e) => e.fn))),
      netPct: r3(mean(sub.map((e) => e.nt))),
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
    avgMfe24Pct: r3(mean(evs.filter((e) => e.mfe24 != null).map((e) => e.mfe24))),
    avgMae24Pct: r3(mean(evs.filter((e) => e.mae24 != null).map((e) => e.mae24))),
    avgExBtc24Pct: r3(mean(evs.filter((e) => e.exBtc24 != null).map((e) => e.exBtc24))),
    recall: evalRecall(evs),
    h24Signal: {
      avgPxPct: r3(mean(pxRets)),
      medPxPct: r3(med(pxRets)),
      avgFundPct: r3(mean(fundRets)),
      avgNetPct: r3(mean(netRets)),
      exTop5PxPct: exTop5Mean(pxRets),
      exTop5NetPct: exTop5Mean(netRets),
      tPx: clusteredTStat(evs, (e) => e.px),
      tNet: clusteredTStat(evs, (e) => e.nt),
      slCount: slSlips.length,
      slSlipTailPct: slSlips.length ? { p50: r3(med(slSlips)), p95: r3(pct(slSlips, 0.95)), max: r3(Math.max(...slSlips)) } : null,
    },
    h24_2xAvgNetPct: t2xF.length ? r3(mean(t2xF.map((e) => e.t2x.nt))) : null,
    h24_tail5AvgNetPct: t5F.length ? r3(mean(t5F.map((e) => e.tail5))) : null,
    h48AvgPxNet: t48F.length ? { n: t48F.length, px: r3(mean(t48F.map((e) => e.t48.px))), fund: r3(mean(t48F.map((e) => e.t48.fn))), net: r3(mean(t48F.map((e) => e.t48.nt))) } : null,
    h12AvgPxNet: t12F.length ? { n: t12F.length, px: r3(mean(t12F.map((e) => e.t12.px))), fund: r3(mean(t12F.map((e) => e.t12.fn))), net: r3(mean(t12F.map((e) => e.t12.nt))) } : null,
    portPrimaryMtm15: {
      n: ptMtm.n, finalEq: ptMtm.finalEq, noFundEq: ptMtm.noFundEq,
      cumPriceUsd: ptMtm.cumPriceUsd, cumFundUsd: ptMtm.cumFundUsd, cumFeeUsd: ptMtm.cumFeeUsd,
      pfNet: ptMtm.pfNet, pfPx: ptMtm.pfPx, maxMtmDdPct: ptMtm.maxMtmDdPct,
      srAnn: ptMtm.srAnn, srPxFeeAnn: ptMtm.srPxFeeAnn, dsrPct: dsrPct(ptMtm.dailyRets, N_TRIALS_18M),
      killed: ptMtm.killed, killReason: ptMtm.killReason, killedAtIso: ptMtm.killedAtIso,
      exTop10Eq: ptEx10Mtm.finalEq, stress2xEqClosedKill: pt2xMtm.finalEq,
      accountingErrUsd: ptMtm.accountingErrUsd,
    },
    DIAGNOSTIC_UNCAPPED: {
      n: ptUncap.n, finalEq: ptUncap.finalEq, noFundEq: ptUncap.noFundEq,
      cumPriceUsd: ptUncap.cumPriceUsd, cumFundUsd: ptUncap.cumFundUsd, cumFeeUsd: ptUncap.cumFeeUsd,
      pfNet: ptUncap.pfNet, maxMtmDdPct: ptUncap.maxMtmDdPct,
      srAnn: ptUncap.srAnn, dsrPct: dsrPct(ptUncap.dailyRets, N_TRIALS_18M),
      exTop10Eq: ptEx10Uncap.finalEq, stress2xEq: pt2xUncap.finalEq,
      h48Eq: pt48Uncap.finalEq, h12Eq: pt12Uncap.finalEq,
      hhi: ptUncap.hhi, top1Coin: ptUncap.top1Coin,
      accountingErrUsd: ptUncap.accountingErrUsd,
    },
    matchedRand: randStats,
    bootVsMomMtm: pairedBlockBoot(ptMtm.dailyRets, momPtMtm.dailyRets),
    bootVsNegFundMtm: pairedBlockBoot(ptMtm.dailyRets, negFundPtMtm.dailyRets),
    bootPxVsMomMtm: pairedBlockBoot(ptMtm.dailyPxFeeRets, momPtMtm.dailyPxFeeRets),
    splits: splitRows,
    liqTiers: liqRows,
    btcRegime: {
      up: { n: btcUp.length, px: btcUp.length ? r3(mean(btcUp.map((e) => e.px))) : null, net: btcUp.length ? r3(mean(btcUp.map((e) => e.nt))) : null },
      dn: { n: btcDn.length, px: btcDn.length ? r3(mean(btcDn.map((e) => e.px))) : null, net: btcDn.length ? r3(mean(btcDn.map((e) => e.nt))) : null },
    },
  };
  // Free memory as we finish each arm? Keep array ref until end (just clear if huge? not needed)
}

const out = {
  generatedAtUtc: new Date().toISOString(),
  tier: 'ARCHIVE_18M_BINANCE_USDM_CAUSAL_SHIFT',
  priorMiningNote: 'DIAGNOSTIC ONLY (previously mined archive, NOT independent OOS). L2/basis/topAcctLS = UNKNOWN.',
  nTrials: N_TRIALS_18M,
  coinsLoaded: coinsProcessed,
  totalFundingConflicts,
  atrCuts,
  sqzEpisodesCount: sqzEpisodes.length,
  randPoolSize: randPool.length,
  fieldCov,
  summary,
};

await fs.writeFile(path.join(OUT, '03_18m_squeeze.json'), JSON.stringify(out, null, 2));
console.log('\n=== 18M SUMMARY (PRIMARY: H24_SL10, MTM 15% KILL) ===');
for (const arm of ARMS) {
  const s = summary[arm];
  const p = s.portPrimaryMtm15;
  const u = s.DIAGNOSTIC_UNCAPPED;
  console.log(`${arm.padEnd(25)} n=${String(s.filled).padStart(5)}(c=${String(s.censored).padStart(3)}) sqz12=${String(s.sqz12Pct ?? '-').padStart(5)}% trap=${String(s.trap12Pct ?? '-').padStart(5)}% px=${String(s.h24Signal.avgPxPct ?? '-').padStart(6)}% f=${String(s.h24Signal.avgFundPct ?? '-').padStart(5)}% net=${String(s.h24Signal.avgNetPct ?? '-').padStart(6)}% | MTM15:$${String(p.finalEq).padStart(7)}(nf:$${p.noFundEq},DD:${p.maxMtmDdPct}%,k=${p.killed?'Y':'N'}) | UNCAP:$${u.finalEq}(ex10:$${u.exTop10Eq})`);
}
console.log('\nfieldCov:', JSON.stringify(fieldCov));
