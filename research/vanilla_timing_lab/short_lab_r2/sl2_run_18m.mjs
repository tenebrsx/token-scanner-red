/**
 * sl2_run_18m.mjs — Short Lab R2 Full 18M Multi-Regime Evaluation
 *
 * Archives ONLY (2025-07-01 -> 2026-12-26, Binance UM Perp 1m + mega_7y/funding).
 * Labeled DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH.
 * Zero live v4_3 outcomes, zero network calls, zero edits outside short_lab_r2/.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import {
  CUTOFF_MS, M1, M15, HOUR, DAY,
  clamp, r2, r3, pct, mean, median,
  isExcludedShortSym, classifySplitR2, ymOf, closedPriorHourTs,
  makeRng, detHashInt, computeRollingBeta, isActivePumpVetoed, computeRwScore,
  parseFunding, lastFundingAsOf, simulateShortContiguous1m, simulateShortPortfolio,
  removeTop5Pct, concentrationStats, pairedDateBlockAlpha, buildMonthRegimeMap,
} from './sl2_harness.mjs';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_DIR = path.join(path.dirname(new URL(import.meta.url).pathname), 'results');

const D0 = Date.UTC(2025, 6, 1);
const D1 = Date.UTC(2026, 11, 25, 23, 45);
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025', 'chunks_1m', 'gz'],
  ['token_scanner_2026_h1', 'metrics_h1', 'chunks_1m', 'gz'],
  ['token_scanner_90d_oos', 'metrics90d', 'chunks_1m', 'json'],
  ['token_scanner_90d', 'metrics90d', 'chunks_v2', 'json'],
];
const EXITS = {
  E1_8H_SL6_TP9: { maxHoldMin: 480, slFrac: 0.06, tpFrac: 0.09 },
  E2_24H_SL8_TP16: { maxHoldMin: 1440, slFrac: 0.08, tpFrac: 0.16 },
  E3_48H_SL15_NOTP: { maxHoldMin: 2880, slFrac: 0.15, tpFrac: null },
};
const EXIT_KEYS = Object.keys(EXITS);

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }

function dedupeSort15m(arr) {
  const mp = new Map();
  for (const r of arr) {
    const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && o > 0 && c > 0 && ts < CUTOFF_MS)) continue;
    mp.set(ts, [ts, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

function buildQuantiles(sortedArr, nBins = 40) {
  const q = new Float32Array(nBins + 1);
  const len = sortedArr.length;
  for (let i = 0; i <= nBins; i++) {
    q[i] = sortedArr[Math.min(len - 1, Math.floor((i / nBins) * (len - 1)))];
  }
  return q;
}

function quantileRank(val, q) {
  const nBins = q.length - 1;
  if (val <= q[0]) return 0;
  if (val >= q[nBins]) return 1;
  let lo = 0, hi = nBins;
  while (lo + 1 < hi) {
    const m = (lo + hi) >> 1;
    if (q[m] <= val) lo = m; else hi = m;
  }
  const span = q[hi] - q[lo];
  const frac = span > 1e-12 ? (val - q[lo]) / span : 0.5;
  return clamp((lo + frac) / nBins, 0, 1);
}

// Zero-allocation exact match to src/engine/indicators.js computeAnchoredVWAP(lookback=48)
function fastAnchoredVwap(kl, k, lookback = 48) {
  const start = Math.max(0, k - lookback + 1);
  let minIdx = start, maxIdx = start, minLow = Infinity, maxHigh = -Infinity;
  for (let i = start; i <= k; i++) {
    const c = kl[i];
    if (c[3] < minLow) { minLow = c[3]; minIdx = i; }
    if (c[2] > maxHigh) { maxHigh = c[2]; maxIdx = i; }
  }
  const lastClose = kl[k][4];
  const midpoint = (minLow + maxHigh) / 2;
  let anchorIdx = lastClose >= midpoint ? minIdx : maxIdx;
  if (k + 1 - anchorIdx < 6) anchorIdx = Math.max(start, k + 1 - 12);
  let cumPV = 0, cumV = 0;
  for (let i = anchorIdx; i <= k; i++) {
    const c = kl[i];
    const tp = (c[2] + c[3] + c[4]) / 3;
    const vol = Math.max(c[5] || 0, 1e-9);
    cumPV += tp * vol;
    cumV += vol;
  }
  return cumV > 0 ? cumPV / cumV : lastClose;
}

// Zero-allocation exact match to src/engine/microstructure.js computeCandleCVDProxy(lookback=12)
function fastCandleCvd12(kl, k) {
  const start = Math.max(0, k - 11);
  let buyVol = 0, sellVol = 0;
  for (let i = start; i <= k; i++) {
    const c = kl[i];
    const range = Math.max(c[2] - c[3], 1e-9);
    const buyShare = Math.min(1, Math.max(0, (c[4] - c[3]) / range));
    const v = c[5] || 0;
    buyVol += v * buyShare;
    sellVol += v * (1 - buyShare);
  }
  const total = buyVol + sellVol;
  return total > 0 ? ((buyVol - sellVol) / total) * 100 : 0;
}

// Compute compact trade metrics (without mtmMarks to save RAM once summarized)
function stripMarks(t) {
  const { mtmMarks, ...rest } = t;
  return rest;
}

async function run() {
  const tStart = Date.now();
  await fs.mkdir(OUT_DIR, { recursive: true });

  // Index 1m chunk files per symbol (and month/sub for fast targeted Pass 3!)
  const symSet = new Set();
  const chunkIndex = new Map();
  for (const [v, , chDir, kind] of VAULTS) {
    const kFiles = await fs.readdir(path.join(CACHE, v, 'klines15m'));
    for (const f of kFiles) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', '');
      if (!isExcludedShortSym(sym)) symSet.add(sym);
    }
    let subs = [];
    try { subs = (await fs.readdir(path.join(CACHE, v, chDir))).sort(); } catch { continue; }
    for (const sub of subs) {
      let files = [];
      try { files = await fs.readdir(path.join(CACHE, v, chDir, sub)); } catch { continue; }
      for (const f of files) {
        const sym = f.replace(/\.json(\.gz)?$/, '');
        if (isExcludedShortSym(sym)) continue;
        if (!chunkIndex.has(sym)) chunkIndex.set(sym, []);
        chunkIndex.get(sym).push({ fp: path.join(CACHE, v, chDir, sub, f), isGz: kind === 'gz' || f.endsWith('.gz') });
      }
    }
  }
  const syms = [...symSet].sort();

  // Load BTCUSDT SEPARATELY (never through isExcludedShortSym!)
  const btcRaw = [];
  for (const [v] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m/BTCUSDT.json'));
    if (Array.isArray(k)) btcRaw.push(...k);
  }
  const btc15 = dedupeSort15m(btcRaw);
  const btcPx15 = new Map(btc15.map((r) => [r[0], r[4]]));
  const monthRegimes = buildMonthRegimeMap(btc15);

  // Build uniform 1h BTC return grid for rolling beta
  const hGrid0 = Math.floor(D0 / HOUR) * HOUR - 80 * HOUR;
  const hGridLen = Math.ceil((D1 - hGrid0) / HOUR) + 4;
  const btcRet1h = new Float64Array(hGridLen).fill(NaN);
  for (let i = 0; i < hGridLen; i++) {
    const t = hGrid0 + i * HOUR;
    const p1 = btcPx15.get(t), p0 = btcPx15.get(t - HOUR);
    if (p1 > 0 && p0 > 0) btcRet1h[i] = (p1 - p0) / p0;
  }

  // Uniform 15m grid index across [D0 .. D1]
  const tGridLen = Math.floor((D1 - D0) / M15) + 1;
  const nSyms = syms.length;
  console.log(`R2 Pass 1: loading ${nSyms} non-equity symbols across ${tGridLen} 15m slots...`);

  // Compact matrices for cross-sectional ranking & exact C3 timestamp-matched null (only ~40MB total!)
  // resBtcMat[gi] -> we avoid storing all floats in memory; store per-ts arrays? No, 52k*180 Float32 = 37MB!
  const ELIG = new Uint8Array(tGridLen * nSyms);
  const ret4Mat = new Float32Array(tGridLen * nSyms).fill(NaN);
  const chg24Mat = new Float32Array(tGridLen * nSyms).fill(NaN);
  const qv24Mat = new Float32Array(tGridLen * nSyms).fill(0);
  const resBtcMat = new Float32Array(tGridLen * nSyms).fill(NaN);
  const coinBetaCache = []; // light: valid flag per coin
  const validSymIdx = [];

  const coinRet1hBuf = new Float64Array(hGridLen);
  for (let si = 0; si < nSyms; si++) {
    const sym = syms[si];
    const kArr = [];
    for (const [v] of VAULTS) {
      const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`));
      if (Array.isArray(k)) kArr.push(...k);
    }
    if (kArr.length < 1500) { coinBetaCache.push(false); continue; }
    const kl = dedupeSort15m(kArr);
    const pxMap = new Map(kl.map((r) => [r[0], r[4]]));
    coinRet1hBuf.fill(NaN);
    for (let i = 0; i < hGridLen; i++) {
      const t = hGrid0 + i * HOUR;
      const p1 = pxMap.get(t), p0 = pxMap.get(t - HOUR);
      if (p1 > 0 && p0 > 0) coinRet1hBuf[i] = (p1 - p0) / p0;
    }

    // Precompute rolling beta once per hour (strictly causal: uses closed prior hours <= floor(ts/HOUR)*HOUR!)
    const betaByH = new Float32Array(hGridLen).fill(NaN);
    for (let i = 48; i < hGridLen; i++) {
      const b = computeRollingBeta(coinRet1hBuf, btcRet1h, i, 72, 48);
      if (b !== null) betaByH[i] = b;
    }

    const qvP = new Float64Array(kl.length + 1);
    for (let i = 0; i < kl.length; i++) qvP[i + 1] = qvP[i] + kl[i][6];
    let okBars = 0;
    for (let i = 96; i < kl.length; i++) {
      const ts = kl[i][0];
      if (ts < D0 || ts > D1) continue;
      if (kl[i - 96][0] !== ts - 96 * M15 || kl[i - 16][0] !== ts - 16 * M15) continue;
      const qv24 = qvP[i + 1] - qvP[i + 1 - 96];
      if (qv24 < 5e6) continue;
      const gi = Math.floor((ts - D0) / M15);
      const hi = Math.floor((Math.floor(ts / HOUR) * HOUR - hGrid0) / HOUR);
      const beta = hi >= 0 && hi < hGridLen ? betaByH[hi] : NaN;
      if (!Number.isFinite(beta)) continue;
      const btcNow = btcPx15.get(ts), btc4 = btcPx15.get(ts - 4 * HOUR);
      if (!(btcNow > 0 && btc4 > 0)) continue;
      const btcR4 = ((btcNow - btc4) / btc4) * 100;
      const r4 = ((kl[i][4] - kl[i - 16][4]) / kl[i - 16][4]) * 100;
      const c24 = ((kl[i][4] - kl[i - 96][4]) / kl[i - 96][4]) * 100;
      const off = gi * nSyms + si;
      ELIG[off] = 1;
      ret4Mat[off] = r4;
      chg24Mat[off] = c24;
      qv24Mat[off] = qv24;
      resBtcMat[off] = r4 - beta * btcR4;
      okBars++;
    }
    if (okBars > 0) { validSymIdx.push(si); coinBetaCache.push(true); }
    else coinBetaCache.push(false);
  }

  // Compute cross-sectional market stats, quantile tables, MACRO_ON, and deterministic control plans
  const btc4Arr = new Float32Array(tGridLen).fill(NaN);
  const greenBr24Arr = new Float32Array(tGridLen).fill(NaN);
  const flPct4Arr = new Float32Array(tGridLen).fill(NaN);
  const medRet4Arr = new Float32Array(tGridLen).fill(NaN);
  const eligCntArr = new Uint16Array(tGridLen);
  const macroOnArr = new Uint8Array(tGridLen);
  const qResBtc = new Array(tGridLen).fill(null);
  const qResMkt = new Array(tGridLen).fill(null);

  const macroPoolPlan = new Map(); // si -> Set(gi)
  const macroBasketPlan = new Map(); // si -> Set(gi)
  const addPlan = (mp, si, gi) => { let s = mp.get(si); if (!s) { s = new Set(); mp.set(si, s); } s.add(gi); };

  let macroOnBars = 0, btcCrashBars = 0, btcFlatBars = 0, btcRallyBars = 0;
  let lastBasketGi = -9999;
  const rBtcTmp = [], rMktTmp = [], r4Tmp = [];
  for (let gi = 0; gi < tGridLen; gi++) {
    const ts = D0 + gi * M15;
    const bNow = btcPx15.get(ts), b4 = btcPx15.get(ts - 4 * HOUR);
    const btcR4 = bNow > 0 && b4 > 0 ? ((bNow - b4) / b4) * 100 : NaN;
    btc4Arr[gi] = btcR4;
    if (Number.isFinite(btcR4)) {
      if (btcR4 <= -2.0) btcCrashBars++;
      else if (btcR4 >= 2.0) btcRallyBars++;
      else btcFlatBars++;
    }
    const base = gi * nSyms;
    r4Tmp.length = 0; rBtcTmp.length = 0;
    let nEl = 0, nGr = 0, nFl4 = 0;
    const eligSi = [];
    const liqSi = [];
    for (let si = 0; si < nSyms; si++) {
      const off = base + si;
      if (!ELIG[off]) continue;
      nEl++;
      eligSi.push(si);
      if (qv24Mat[off] >= 15e6) liqSi.push(si);
      if (chg24Mat[off] > 0) nGr++;
      if (ret4Mat[off] <= -3.0) nFl4++;
      r4Tmp.push(ret4Mat[off]);
      rBtcTmp.push(resBtcMat[off]);
    }
    eligCntArr[gi] = nEl;
    if (nEl < 20) continue;
    r4Tmp.sort((a, b) => a - b);
    const medR4 = r4Tmp[r4Tmp.length >> 1];
    medRet4Arr[gi] = medR4;
    const grBr = (nGr / nEl) * 100;
    const flP = (nFl4 / nEl) * 100;
    greenBr24Arr[gi] = grBr;
    flPct4Arr[gi] = flP;

    rMktTmp.length = 0;
    for (const si of eligSi) rMktTmp.push(ret4Mat[base + si] - medR4);
    rBtcTmp.sort((a, b) => a - b);
    rMktTmp.sort((a, b) => a - b);
    qResBtc[gi] = buildQuantiles(rBtcTmp, 40);
    qResMkt[gi] = buildQuantiles(rMktTmp, 40);

    const macroOn = Number.isFinite(btcR4) && btcR4 <= -2.0 && (flP >= 25.0 || grBr <= 35.0);
    if (macroOn) {
      macroOnArr[gi] = 1;
      macroOnBars++;
      // Pick 10 deterministic eligible coins per MACRO_ON bar for C1 matched-rand & 200-draw MC null
      const scoredC1 = eligSi.map((si) => ({ si, h: detHashInt(gi, si) })).sort((a, b) => a.h - b.h);
      for (let j = 0; j < Math.min(10, scoredC1.length); j++) addPlan(macroPoolPlan, scoredC1[j].si, gi);

      // Pure short-beta basket C2: 10 liquid coins per MACRO_ON event (12h = 48-bar market cooldown!)
      if (gi - lastBasketGi >= 48 && liqSi.length >= 10) {
        lastBasketGi = gi;
        const scoredC2 = liqSi.map((si) => ({ si, h: detHashInt(gi * 17 + 91, si) })).sort((a, b) => a.h - b.h);
        for (let j = 0; j < 10; j++) addPlan(macroBasketPlan, scoredC2[j].si, gi);
      }
    }
  }
  console.log(`Pass 1 done (${((Date.now() - tStart) / 1000).toFixed(1)}s): ${validSymIdx.length} valid beta coins | MACRO_ON=${macroOnBars} bars | CRASH=${btcCrashBars} FLAT=${btcFlatBars} RALLY=${btcRallyBars}`);

  // Pass 2: Per-coin 1m loading, signal emission, contiguous 1m simulation (base + 2x stress)
  const ARM_LIST = [
    'A1_MACRO_WEAK_PCTL', 'A1_NOREGIME',
    'A2_MACRO_FAIL_RECLAIM', 'A2_NOREGIME',
    'B1_TH_1.8', 'B1_TH_2.3', 'B1_TH_2.8',
    'B2_TH_1.6', 'B2_TH_2.1', 'B2_TH_2.6',
    'C1_MACRO_POOL', 'C2_MACRO_BROAD_BASKET',
    'C4_VANILLA_SS_PROXY', 'C4_VANILLA_SS_MACRO',
  ];
  const baseRes = {}, stressRes = {};
  for (const a of ARM_LIST) {
    baseRes[a] = {}; stressRes[a] = {};
    for (const ek of EXIT_KEYS) { baseRes[a][ek] = []; stressRes[a][ek] = []; }
  }

  // Flat Float64Array-backed 1m store (4x faster, ~30MB vs 300MB Map, ZERO GC thrash!)
  const M1_SPAN = Math.floor((D1 + 3 * DAY - (D0 - DAY)) / M1) + 1;
  const M1_ORIGIN = D0 - DAY;
  const m1Buf = new Float64Array(M1_SPAN * 4);
  const m1Valid = new Uint8Array(M1_SPAN);
  const m1View = {
    get(ts) {
      const i = (ts - M1_ORIGIN) / M1;
      if (i < 0 || i >= M1_SPAN || (i | 0) !== i || !m1Valid[i]) return undefined;
      const o = i * 4;
      return [m1Buf[o], m1Buf[o + 1], m1Buf[o + 2], m1Buf[o + 3]];
    },
  };

  async function loadCoin1m(sym, idx15, klLen) {
    m1Valid.fill(0);
    const tbArr = new Float64Array(klLen);
    const vArr = new Float64Array(klLen);
    for (const { fp, isGz } of (chunkIndex.get(sym) || [])) {
      const arr = isGz ? await readGzJson(fp) : await readJson(fp);
      if (!Array.isArray(arr)) continue;
      for (const r of arr) {
        const ts = +r[0];
        if (!(ts > 0 && +r[4] > 0 && ts < CUTOFF_MS)) continue;
        const mi = (ts - M1_ORIGIN) / M1;
        if (mi < 0 || mi >= M1_SPAN || (mi | 0) !== mi || m1Valid[mi]) continue;
        m1Valid[mi] = 1;
        const off = mi * 4;
        m1Buf[off] = +r[1]; m1Buf[off + 1] = +r[2]; m1Buf[off + 2] = +r[3]; m1Buf[off + 3] = +r[4];
        const idx = idx15.get(Math.floor(ts / M15) * M15);
        if (idx !== undefined) { tbArr[idx] += (+r[6] || 0); vArr[idx] += (+r[5] || 0); }
      }
    }
    return { m1Map: m1View, tbArr, vArr };
  }

  const t2 = Date.now();
  let fundingMissingCoins = 0;
  for (let pIdx = 0; pIdx < validSymIdx.length; pIdx++) {
    const si = validSymIdx[pIdx];
    const sym = syms[si];
    const kArr = [], oi = {};
    for (const [v, ms] of VAULTS) {
      const [k, m] = await Promise.all([
        readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)),
        readJson(path.join(CACHE, v, ms, `${sym}.json`)),
      ]);
      if (Array.isArray(k)) kArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h);
    }
    const kl = dedupeSort15m(kArr);
    const idx15 = new Map(kl.map((r, i) => [r[0], i]));
    const flRaw = await readJson(path.join(FDIR, `${sym}.json`));
    const fl = parseFunding(flRaw);
    if (!fl.length) fundingMissingCoins++;
    const { m1Map, tbArr, vArr } = await loadCoin1m(sym, idx15, kl.length);

    // Causal EMA16 on 15m closes
    const ema16 = new Float64Array(kl.length);
    for (let i = 0; i < kl.length; i++) ema16[i] = i === 0 ? kl[i][4] : (2 / 17) * kl[i][4] + (15 / 17) * ema16[i - 1];

    const lastEmit = new Map();
    const c1Set = macroPoolPlan.get(si);
    const c2Set = macroBasketPlan.get(si);

    const record = (armId, barCloseTs, cdMs, split, meta) => {
      if (cdMs > 0 && barCloseTs - (lastEmit.get(armId) ?? -Infinity) < cdMs) return;
      if (cdMs > 0) lastEmit.set(armId, barCloseTs);
      for (const ek of EXIT_KEYS) {
        const br = simulateShortContiguous1m({ entryTs: barCloseTs, m1Map, fundingList: fl, exitSpec: EXITS[ek], feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true });
        baseRes[armId][ek].push({ sym, split, ...meta, ...br });
        const sr = simulateShortContiguous1m({ entryTs: barCloseTs, m1Map, fundingList: fl, exitSpec: EXITS[ek], feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true });
        stressRes[armId][ek].push({ sym, split, ...meta, ...sr });
      }
    };

    for (let k = 96; k < kl.length - 4; k++) {
      const ts = kl[k][0];
      if (ts < D0 || ts > D1) continue;
      const gi = Math.floor((ts - D0) / M15);
      const barCloseTs = ts + M15;
      if (barCloseTs >= CUTOFF_MS) break;
      const split = classifySplitR2(barCloseTs);
      if (split === 'PURGE') continue;
      const off = gi * nSyms + si;
      if (!ELIG[off]) continue;
      const qB = qResBtc[gi], qM = qResMkt[gi];
      if (!qB || !qM) continue;

      const [, op, hi, lo, cl] = kl[k];
      const clv = (hi - lo) > 1e-12 ? (cl - lo) / (hi - lo) : 0.5;
      const perpImb = vArr[k] > 0 ? ((2 * tbArr[k] - vArr[k]) / vArr[k]) * 100 : null;
      const ret4h = ret4Mat[off];
      const chg24 = chg24Mat[off];
      const btcR4 = btc4Arr[gi];
      const grBr24 = greenBr24Arr[gi];
      const macroOn = macroOnArr[gi] === 1;
      const btcReg = btcR4 <= -2.0 ? 'CRASH' : btcR4 >= 2.0 ? 'RALLY' : 'FLAT';
      const ym = ymOf(barCloseTs);
      const metaBase = { gi, ym, btcReg, macroOn };

      // C1 & C2 exact deterministic plans (no cooldown override)
      if (c1Set?.has(gi)) {
        let p4L = Infinity; for (let j = k - 4; j < k; j++) if (kl[j][3] < p4L) p4L = kl[j][3];
        if (!isActivePumpVetoed({ ret4h, chg24, close: cl, open: op, prior4Low: p4L, perpImb15m: perpImb })) {
          record('C1_MACRO_POOL', barCloseTs, 0, split, metaBase);
        }
      }
      if (c2Set?.has(gi)) {
        record('C2_MACRO_BROAD_BASKET', barCloseTs, 0, split, metaBase);
      }

      if (perpImb === null) continue;
      let prior4Low = Infinity, prior4High = -Infinity, lo8 = Infinity;
      for (let j = k - 4; j < k; j++) { if (kl[j][3] < prior4Low) prior4Low = kl[j][3]; if (kl[j][2] > prior4High) prior4High = kl[j][2]; }
      for (let j = k - 8; j < k; j++) if (kl[j][3] < lo8) lo8 = kl[j][3];

      const fInfo = lastFundingAsOf(fl, ts);
      const fr = fInfo.found ? fInfo.rate : null;
      const mTs = closedPriorHourTs(ts);
      const oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
      const oiChg4 = Number.isFinite(oi0) && oi0 > 0 && Number.isFinite(oi4) && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : null;

      // Zero-allocation exact 48-bar Anchored VWAP (matches src/engine/indicators.js)
      const vwap = fastAnchoredVwap(kl, k, 48);
      const belowVwap = vwap > 0 && cl < vwap;
      const pumpVetoed = isActivePumpVetoed({ ret4h, chg24, close: cl, open: op, prior4Low, perpImb15m: perpImb });
      const failedReclaim = hi > Math.max(ema16[k], prior4High) && cl < ema16[k] && belowVwap && cl < op && clv <= 0.35;

      const pctRankResBtc = quantileRank(resBtcMat[off], qB);
      const pctRankResMkt = quantileRank(ret4h - medRet4Arr[gi], qM);

      // (A) Macro flush + weakest percentile / failed reclaim (+ exact no-regime counterparts!)
      if (!pumpVetoed && chg24 > -22 && perpImb <= -10 && belowVwap) {
        if (pctRankResBtc <= 0.20) {
          record('A1_NOREGIME', barCloseTs, 6 * HOUR, split, metaBase);
          if (macroOn) record('A1_MACRO_WEAK_PCTL', barCloseTs, 6 * HOUR, split, metaBase);
        }
        if (failedReclaim) {
          record('A2_NOREGIME', barCloseTs, 6 * HOUR, split, metaBase);
          if (macroOn) record('A2_MACRO_FAIL_RECLAIM', barCloseTs, 6 * HOUR, split, metaBase);
        }
      }

      // (B) Continuous relative-weakness residual score (NO hard BTC gate — allows BTC-flat!)
      if (!pumpVetoed && chg24 > -25) {
        const scB1 = computeRwScore({ pctRankResBtc, pctRankResMkt, perpImb15m: perpImb, belowVwap, failedReclaim, brokeLo8: cl < lo8, fr, oiChg4, greenBr24: grBr24, includeBreadth: true });
        for (const th of [1.8, 2.3, 2.8]) {
          if (scB1 >= th) record(`B1_TH_${th.toFixed(1)}`, barCloseTs, 6 * HOUR, split, { ...metaBase, sc: r2(scB1) });
        }
        const scB2 = computeRwScore({ pctRankResBtc, pctRankResMkt, perpImb15m: perpImb, belowVwap, failedReclaim, brokeLo8: cl < lo8, fr, oiChg4, greenBr24: grBr24, includeBreadth: false });
        for (const th of [1.6, 2.1, 2.6]) {
          if (scB2 >= th) record(`B2_TH_${th.toFixed(1)}`, barCloseTs, 6 * HOUR, split, { ...metaBase, sc: r2(scB2) });
        }
      }

      // (C4) Frozen Vanilla STRONG_SHORT proxy (honest Binance archive proxy — no fake topTrader/OB!)
      if (Math.abs(chg24) >= 8 && belowVwap && (fr ?? 0) > -0.002) {
        const cvdProxy = fastCandleCvd12(kl, k);
        if (cvdProxy <= -6) {
          const sLen = Math.min(60, k + 1);
          const slice48 = new Array(sLen);
          const sStart = k - sLen + 1;
          for (let j = 0; j < sLen; j++) {
            const b = kl[sStart + j];
            slice48[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 };
          }
          const b24 = btcPx15.get(ts - DAY);
          const btc24 = btcPx15.get(ts) > 0 && b24 > 0 ? ((btcPx15.get(ts) - b24) / b24) * 100 : 0;
          const ev = evaluateToken({
            symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24Mat[off],
            candles: slice48, fundingRate: fr ?? 0, fundingVelocity: fInfo.found ? fr - fInfo.prevRate : 0,
            oiUsd: oi0 > 0 ? oi0 : 0, oiChangePct: oiChg4 ?? 0, oiDivergenceBearish: false,
            perpSpotBasisPct: 0, topTraderLongShortRatio: 1.0, retailLongRatioPct: 50,
            spotCvdSlope: cvdProxy, perpCvdSlope: perpImb, hasOnChainData: false,
            btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: barCloseTs,
          });
          if (ev.state.code === 'STRONG_SHORT') {
            record('C4_VANILLA_SS_PROXY', barCloseTs, 6 * HOUR, split, metaBase);
            if (macroOn) record('C4_VANILLA_SS_MACRO', barCloseTs, 6 * HOUR, split, metaBase);
          }
        }
      }
    }
    if ((pIdx + 1) % 30 === 0 || pIdx === 9 || pIdx === validSymIdx.length - 1) {
      const rssMb = Math.round(process.memoryUsage().rss / 1048576);
      const totB = baseRes.A1_NOREGIME.E2_24H_SL8_TP16.length + baseRes['B1_TH_1.8'].E2_24H_SL8_TP16.length;
      console.log(`  Pass 2 progress: ${pIdx + 1}/${validSymIdx.length} (${((Date.now() - t2) / 1000).toFixed(1)}s) rss=${rssMb}MB A1nr+B1=${totB}`);
      if (rssMb > 2500) throw new Error(`RSS_SAFETY_ABORT: ${rssMb}MB`);
    }
  }

  // Freeze B1 & B2 thresholds strictly using TRAIN split (using E2_24H_SL8_TP16 base mean, n>=100!)
  function pickTrainBest(cands) {
    let best = cands[0], bestAvg = -Infinity;
    for (const k of cands) {
      const tr = baseRes[k].E2_24H_SL8_TP16.filter((t) => t.split === 'TRAIN' && t.status === 'EXECUTED');
      const avg = tr.length >= 100 ? mean(tr.map((x) => x.netPct)) : -999;
      if (avg > bestAvg) { bestAvg = avg; best = k; }
    }
    return { key: best, trainAvg: r3(bestAvg) };
  }
  const b1Pick = pickTrainBest(['B1_TH_1.8', 'B1_TH_2.3', 'B1_TH_2.8']);
  const b2Pick = pickTrainBest(['B2_TH_1.6', 'B2_TH_2.1', 'B2_TH_2.6']);
  console.log(`TRAIN-frozen picks: B1=${b1Pick.key} (${b1Pick.trainAvg}%), B2=${b2Pick.key} (${b2Pick.trainAvg}%)`);

  // Save raw train-grid sensitivity for B1/B2 transparency BEFORE freeing unselected B arms!
  const bGrid = ['B1_TH_1.8', 'B1_TH_2.3', 'B1_TH_2.8', 'B2_TH_1.6', 'B2_TH_2.1', 'B2_TH_2.6'].map((id) => ({
    armId: id,
    trainE2N: baseRes[id].E2_24H_SL8_TP16.filter((t) => t.split === 'TRAIN' && t.status === 'EXECUTED').length,
    trainE2Avg: r3(mean(baseRes[id].E2_24H_SL8_TP16.filter((t) => t.split === 'TRAIN' && t.status === 'EXECUTED').map((t) => t.netPct))),
    devE2Avg: r3(mean(baseRes[id].E2_24H_SL8_TP16.filter((t) => t.split === 'DEV' && t.status === 'EXECUTED').map((t) => t.netPct))),
    holdE2Avg: r3(mean(baseRes[id].E2_24H_SL8_TP16.filter((t) => t.split === 'HOLDOUT_INT' && t.status === 'EXECUTED').map((t) => t.netPct))),
  }));
  // Free unselected B1/B2 arms & heavy Pass-1 matrices immediately so Pass 3 stays well under heap cap!
  for (const k of ['B1_TH_1.8', 'B1_TH_2.3', 'B1_TH_2.8', 'B2_TH_1.6', 'B2_TH_2.1', 'B2_TH_2.6']) {
    if (k !== b1Pick.key && k !== b2Pick.key) { delete baseRes[k]; delete stressRes[k]; }
  }
  ret4Mat.fill(0); chg24Mat.fill(0); qv24Mat.fill(0); resBtcMat.fill(0);
  qResBtc.length = 0; qResMkt.length = 0;

  // Build exact C1_MACRO_MATCHED_RAND matching exact A1 timestamps + count (+ 200-draw MC null!)
  const c1PoolByGi = new Map();
  for (const t of baseRes.C1_MACRO_POOL.E2_24H_SL8_TP16) {
    if (!c1PoolByGi.has(t.gi)) c1PoolByGi.set(t.gi, []);
    c1PoolByGi.get(t.gi).push(t);
  }
  const rngC1 = makeRng(2026122921);
  const c1MatchedByExit = { E1_8H_SL6_TP9: { base: [], stress: [] }, E2_24H_SL8_TP16: { base: [], stress: [] }, E3_48H_SL15_NOTP: { base: [], stress: [] } };
  const c1IdxMap = new Map();
  baseRes.C1_MACRO_POOL.E2_24H_SL8_TP16.forEach((t, idx) => c1IdxMap.set(`${t.gi}|${t.sym}`, idx));
  const a1E2 = baseRes.A1_MACRO_WEAK_PCTL.E2_24H_SL8_TP16;
  const mcA1MatchIdxs = [];
  for (const aTr of a1E2) {
    const pool = (c1PoolByGi.get(aTr.gi) || []).filter((p) => p.sym !== aTr.sym);
    if (!pool.length) continue;
    const picked = pool[Math.floor(rngC1() * pool.length)];
    const pIdx = c1IdxMap.get(`${picked.gi}|${picked.sym}`);
    mcA1MatchIdxs.push(pool.map((p) => c1IdxMap.get(`${p.gi}|${p.sym}`)));
    for (const ek of EXIT_KEYS) {
      c1MatchedByExit[ek].base.push(baseRes.C1_MACRO_POOL[ek][pIdx]);
      c1MatchedByExit[ek].stress.push(stressRes.C1_MACRO_POOL[ek][pIdx]);
    }
  }

  // 200-draw paired Monte Carlo null for A1 vs random same-MACRO_ON coin (on E2_24H_SL8_TP16!)
  const a1MeanE2 = mean(a1E2.filter((t) => t.status === 'EXECUTED').map((t) => t.netPct));
  const mcMeans = [];
  const rngMc = makeRng(2026122999);
  for (let d = 0; d < 200; d++) {
    let sum = 0, cnt = 0;
    for (const candList of mcA1MatchIdxs) {
      const idx = candList[Math.floor(rngMc() * candList.length)];
      const tr = baseRes.C1_MACRO_POOL.E2_24H_SL8_TP16[idx];
      if (tr && tr.status === 'EXECUTED') { sum += tr.netPct; cnt++; }
    }
    if (cnt > 0) mcMeans.push(sum / cnt);
  }
  const mcNullSummary = {
    draws: mcMeans.length,
    a1MeanPct: r3(a1MeanE2),
    mcMeanPct: r3(mean(mcMeans)),
    mcP95Pct: r3([...mcMeans].sort((a, b) => a - b)[Math.floor(mcMeans.length * 0.95)]),
    pBeatsMcPct: mcMeans.length ? pct(mcMeans.filter((m) => a1MeanE2 > m).length, mcMeans.length) : null,
  };
  // Free C1_MACRO_POOL now that matched C1 and MC null are computed
  delete baseRes.C1_MACRO_POOL;
  delete stressRes.C1_MACRO_POOL;
  c1PoolByGi.clear();
  c1IdxMap.clear();
  mcA1MatchIdxs.length = 0;

  // Summarize & free non-B1 arms early (saves ~1.2GB before Pass 3!)
  const preReportByExit = {};
  const savePrePass2Checkpoint = async () => {
    const ck = { generatedAt: new Date().toISOString(), trainFrozen: { b1: b1Pick, b2: b2Pick, bGrid }, mcNullA1vsMacroRandE2: mcNullSummary, rssMb: Math.round(process.memoryUsage().rss / 1048576) };
    await fs.writeFile(path.join(OUT_DIR, 'sl2_pass2_checkpoint.json'), JSON.stringify(ck, null, 2));
  };
  await savePrePass2Checkpoint();

  // Pass 3: Exact timestamp- & count-matched C3_B1_MATCHED_RAND (different eligible coin at EVERY B1 timestamp!)
  console.log(`R2 Pass 3: Exact timestamp-matched C3_B1_MATCHED_RAND... rss=${Math.round(process.memoryUsage().rss / 1048576)}MB`);
  const b1Ref = baseRes[b1Pick.key].E2_24H_SL8_TP16;
  const c3NeedBySi = new Map();
  const rngC3 = makeRng(2026122933);
  let c3TargetCount = 0;
  for (const tr of b1Ref) {
    const gi = tr.gi;
    const base = gi * nSyms;
    const eligOthers = [];
    for (let si = 0; si < nSyms; si++) {
      if (ELIG[base + si] && syms[si] !== tr.sym) eligOthers.push(si);
    }
    if (!eligOthers.length) continue;
    const pickSi = eligOthers[Math.floor(rngC3() * eligOthers.length)];
    if (!c3NeedBySi.has(pickSi)) c3NeedBySi.set(pickSi, []);
    c3NeedBySi.get(pickSi).push({ gi, barCloseTs: tr.entryTs, split: tr.split, ym: tr.ym, btcReg: tr.btcReg, macroOn: tr.macroOn });
    c3TargetCount++;
  }
  const c3ByExit = { E1_8H_SL6_TP9: { base: [], stress: [] }, E2_24H_SL8_TP16: { base: [], stress: [] }, E3_48H_SL15_NOTP: { base: [], stress: [] } };
  let p3i = 0;
  const t3 = Date.now();
  for (const [si, reqs] of c3NeedBySi.entries()) {
    const sym = syms[si];
    const fl = parseFunding(await readJson(path.join(FDIR, `${sym}.json`)));
    m1Valid.fill(0);
    for (const { fp, isGz } of (chunkIndex.get(sym) || [])) {
      const arr = isGz ? await readGzJson(fp) : await readJson(fp);
      if (!Array.isArray(arr)) continue;
      for (const r of arr) {
        const ts = +r[0];
        if (!(ts > 0 && +r[4] > 0 && ts < CUTOFF_MS)) continue;
        const mi = (ts - M1_ORIGIN) / M1;
        if (mi < 0 || mi >= M1_SPAN || (mi | 0) !== mi || m1Valid[mi]) continue;
        m1Valid[mi] = 1;
        const off = mi * 4;
        m1Buf[off] = +r[1]; m1Buf[off + 1] = +r[2]; m1Buf[off + 2] = +r[3]; m1Buf[off + 3] = +r[4];
      }
    }
    for (const q of reqs) {
      for (const ek of EXIT_KEYS) {
        c3ByExit[ek].base.push({ sym, split: q.split, gi: q.gi, ym: q.ym, btcReg: q.btcReg, macroOn: q.macroOn, ...simulateShortContiguous1m({ entryTs: q.barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: EXITS[ek], feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true }) });
        c3ByExit[ek].stress.push({ sym, split: q.split, gi: q.gi, ym: q.ym, btcReg: q.btcReg, macroOn: q.macroOn, ...simulateShortContiguous1m({ entryTs: q.barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: EXITS[ek], feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true }) });
      }
    }
    c3NeedBySi.delete(si);
    p3i++;
    if (p3i % 30 === 0 || p3i === 10) {
      console.log(`  Pass 3 progress: ${p3i} coins (${((Date.now() - t3) / 1000).toFixed(1)}s) rss=${Math.round(process.memoryUsage().rss / 1048576)}MB`);
    }
  }
  console.log(`Pass 3 done: ${c3TargetCount} exact B1-matched random trades simulated.`);

  // Helper to assemble full honest summary for any arm on any exit
  function summarize(armId, rawBase, rawStress, ctrlRefBase) {
    const execB = rawBase.filter((t) => t.status === 'EXECUTED');
    const execS = rawStress.filter((t) => t.status === 'EXECUTED');
    const portB = simulateShortPortfolio(execB);
    const portS = simulateShortPortfolio(execS);

    // Ex-top-10 coins re-sim on portfolio
    const pnlByCoin = new Map();
    for (const t of portB.taken) pnlByCoin.set(t.trade.sym, (pnlByCoin.get(t.trade.sym) || 0) + t.pnl);
    const top10 = new Set([...pnlByCoin.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s]) => s));
    const portEx10 = simulateShortPortfolio(execB.filter((t) => !top10.has(t.sym)));

    const wP = execB.filter((x) => x.netPct > 0).reduce((s, x) => s + x.netPct, 0);
    const lP = Math.abs(execB.filter((x) => x.netPct <= 0).reduce((s, x) => s + x.netPct, 0));
    const wS = execS.filter((x) => x.netPct > 0).reduce((s, x) => s + x.netPct, 0);
    const lS = Math.abs(execS.filter((x) => x.netPct <= 0).reduce((s, x) => s + x.netPct, 0));

    const bySplit = {};
    for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
      const sub = execB.filter((t) => t.split === sp);
      const subS = execS.filter((t) => t.split === sp);
      bySplit[sp] = {
        n: sub.length,
        wrPct: pct(sub.filter((x) => x.netPct > 0).length, sub.length),
        avgBasePct: r3(mean(sub.map((x) => x.netPct))),
        avgStressPct: r3(mean(subS.map((x) => x.netPct))),
      };
    }

    const byBtcReg = {};
    for (const br of ['CRASH', 'FLAT', 'RALLY']) {
      const sub = execB.filter((t) => t.btcReg === br);
      byBtcReg[br] = {
        n: sub.length,
        wrPct: pct(sub.filter((x) => x.netPct > 0).length, sub.length),
        avgBasePct: r3(mean(sub.map((x) => x.netPct))),
      };
    }

    const byMonth = {};
    const byMonthReg = { BEAR: [], RANGE: [], BULL: [] };
    for (const ym of Object.keys(monthRegimes).sort()) {
      if (ym < '2025-07' || ym > '2026-12') continue;
      const sub = execB.filter((t) => t.ym === ym);
      const avg = r3(mean(sub.map((x) => x.netPct)));
      byMonth[ym] = { reg: monthRegimes[ym].regime, btcPct: monthRegimes[ym].btcRetPct, n: sub.length, avgPct: avg };
      if (sub.length > 0) byMonthReg[monthRegimes[ym].regime].push(...sub.map((x) => x.netPct));
    }
    const posMonths = Object.values(byMonth).filter((m) => m.n > 0 && m.avgPct > 0).length;
    const actMonths = Object.values(byMonth).filter((m) => m.n > 0).length;

    return {
      armId,
      standalone: {
        emitted: rawBase.length,
        executed: execB.length,
        noFill: rawBase.filter((t) => t.status === 'NO_FILL_MISSING_ENTRY_BAR').length,
        censoredGap: rawBase.filter((t) => t.status === 'CENSORED_GAP').length,
        unverifiedFunding: execB.filter((t) => !t.fundingVerified).length,
        tradesPerDay: r2(execB.length / 543),
        wrPct: pct(execB.filter((x) => x.netPct > 0).length, execB.length),
        avgPriceRetPct: r3(mean(execB.map((x) => x.priceRetPct))),
        avgFundingPct: r3(mean(execB.map((x) => x.fundingPct))),
        avgNetPct: r3(mean(execB.map((x) => x.netPct))),
        medianNetPct: r3(median(execB.map((x) => x.netPct))),
        pctPF: lP > 0 ? r2(wP / lP) : (wP > 0 ? 99 : null),
        stress2xAvgPct: r3(mean(execS.map((x) => x.netPct))),
        stress2xPF: lS > 0 ? r2(wS / lS) : (wS > 0 ? 99 : null),
        top5Removed: removeTop5Pct(execB),
        concentration: concentrationStats(execB),
      },
      portfolio: {
        executedBeforeKill: portB.portfolioExecuted,
        skippedKill: portB.skippedKill,
        skippedCap: portB.skippedCap,
        skippedSym: portB.skippedSym,
        finalEq: portB.finalEq,
        ddMtmPct: portB.ddMtmPct,
        kill15: portB.kill15,
        killAtIso: portB.killAtIso,
        dollarPF: portB.dollarPF,
        ex10FinalEq: portEx10.finalEq,
        ex10DD: portEx10.ddMtmPct,
        stress2xFinalEq: portS.finalEq,
        stress2xDD: portS.ddMtmPct,
        stress2xKill15: portS.kill15,
      },
      alphaVsCtrl: ctrlRefBase ? pairedDateBlockAlpha(rawBase, ctrlRefBase) : null,
      bySplit,
      byBtc4hRegime: byBtcReg,
      byMonthRegime: {
        BEAR: { n: byMonthReg.BEAR.length, avgPct: r3(mean(byMonthReg.BEAR)) },
        RANGE: { n: byMonthReg.RANGE.length, avgPct: r3(mean(byMonthReg.RANGE)) },
        BULL: { n: byMonthReg.BULL.length, avgPct: r3(mean(byMonthReg.BULL)) },
      },
      posMonths: `${posMonths}/${actMonths}`,
      byMonth,
    };
  }

  const finalArms = [
    'A1_MACRO_WEAK_PCTL', 'A1_NOREGIME',
    'A2_MACRO_FAIL_RECLAIM', 'A2_NOREGIME',
    b1Pick.key, b2Pick.key,
    'C1_MACRO_MATCHED_RAND', 'C2_MACRO_BROAD_BASKET', 'C3_B1_MATCHED_RAND',
    'C4_VANILLA_SS_PROXY', 'C4_VANILLA_SS_MACRO',
  ];

  const reportByExit = {};
  for (const ek of EXIT_KEYS) {
    const getPair = (id) => {
      if (id === 'C1_MACRO_MATCHED_RAND') return c1MatchedByExit[ek];
      if (id === 'C3_B1_MATCHED_RAND') return c3ByExit[ek];
      return { base: baseRes[id][ek], stress: stressRes[id][ek] };
    };
    const c1Base = c1MatchedByExit[ek].base;
    const c2Base = baseRes.C2_MACRO_BROAD_BASKET[ek];
    const c3Base = c3ByExit[ek].base;
    reportByExit[ek] = finalArms.map((id) => {
      const { base, stress } = getPair(id);
      const ctrl = id.startsWith('A') ? c1Base : (id.startsWith('B') ? c3Base : null);
      const row = summarize(id, base, stress, ctrl);
      if (id.startsWith('A')) row.alphaVsBroadBasket = pairedDateBlockAlpha(base, c2Base);
      if (id === 'C4_VANILLA_SS_MACRO') row.alphaVsMacroRand = pairedDateBlockAlpha(base, c1Base);
      return row;
    });
  }

  const out = {
    generatedAt: new Date().toISOString(),
    preregId: 'PREREG_SHORT_LAB_R2',
    cutoffMs: CUTOFF_MS,
    archiveLabel: 'DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH',
    elapsedSec: r2((Date.now() - tStart) / 1000),
    universe: {
      totalNonEquitySymbols: nSyms,
      validBetaSymbols: validSymIdx.length,
      fundingMissingCoins,
      macroOnBars15m: macroOnBars,
      btcBarRegimes15m: { CRASH: btcCrashBars, FLAT: btcFlatBars, RALLY: btcRallyBars },
      monthRegimes,
    },
    trainFrozen: { b1: b1Pick, b2: b2Pick, bGrid },
    mcNullA1vsMacroRandE2: mcNullSummary,
    reportByExit,
  };
  await fs.writeFile(path.join(OUT_DIR, 'sl2_18m_eval.json'), JSON.stringify(out, null, 2));

  console.log(`\n=== SHORT LAB R2 COMPLETE (${out.elapsedSec}s) ===`);
  console.log('A1 vs 200-draw MC null (E2):', JSON.stringify(mcNullSummary));
  console.log('B grid (TRAIN-only pick):', JSON.stringify(bGrid));
  for (const ek of EXIT_KEYS) {
    console.log(`\n--- ${ek} ---`);
    for (const r of reportByExit[ek]) {
      const s = r.standalone, p = r.portfolio;
      console.log(`${r.armId.padEnd(23)} n=${String(s.executed).padStart(4)} wr=${String(s.wrPct).padStart(5)}% avg=${String(s.avgNetPct).padStart(6)}% s2x=${String(s.stress2xAvgPct).padStart(6)}% pPF=${String(s.pctPF).padStart(4)} aCtrl=${String(r.alphaVsCtrl?.alphaPct ?? '-').padStart(6)} p=${String(r.alphaVsCtrl?.pAlphaGt0Pct ?? '-').padStart(5)} top5=${String(s.top5Removed.avgNetPct).padStart(6)}% | P:ex=${String(p.executedBeforeKill).padStart(4)} eq=${String(p.finalEq).padStart(7)} dd=${String(p.ddMtmPct).padStart(5)}% k15=${String(p.kill15).padEnd(5)} posM=${r.posMonths} hld=${r.bySplit.HOLDOUT_INT.avgBasePct}%`);
    }
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
