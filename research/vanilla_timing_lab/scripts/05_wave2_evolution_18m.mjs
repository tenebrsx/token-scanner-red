/**
 * 05_wave2_evolution_18m.mjs — Wave 2: Timeframe-Scaled Vanilla (1h-eq @ 15m), L_B3_SCORE65 Decomposition,
 * Dip-Absorption vs Breakout, True Failed-Continuation Overextended Shorts, & Random Baseline!
 *
 * Fixes OOM from 03 by writing compact per-arm JSONL incrementally (RAM < 300 MB).
 * Strictly causal: closed 15m bar `k` -> enter next executable 1m open (`ts + 15m`),
 * real 1h OI/whale/retail strictly `ts - 1h`, real 1m takerBuy where available (fail closed),
 * funding strictly `fl.t > execTs`.
 *
 * Measures:
 *   - Pure Gross & Net Fixed-Horizon Returns (`1h`, `4h`, `8h`, `24h`, `48h`, NO SL clipping, real funding - 0.40% RT)
 *   - Trade P&L at Vanilla `8h TP1->BE`, Wide `24h SL12/NO-BE`, Wide `48h SL15/NO-BE`, Wide `48h SL20/NO-BE`
 *     (SL before TP, 2.0% SL overshoot, 0.40% RT + real funding)
 *   - Mobility recall, early-50% capture, median lag (min), % move already spent
 *   - Unconditional `frBps × chg24` & `L_B3_SCORE65` sub-bucket decompositions!
 *   - `CTRL_RAND_LONG` / `CTRL_RAND_SHORT` baseline on identical eligible bars!
 */
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const RESULTS = path.join(LAB, 'results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');

const M1 = 60_000, M15 = 15 * M1, HOUR = 3_600_000, DAY = 86_400_000;
const D0 = Date.UTC(2025, 6, 1), D1 = Date.UTC(2026, 11, 25);
const SPLIT_TRAIN_END = Date.UTC(2026, 2, 30);
const SPLIT_DEV_START = Date.UTC(2026, 3, 1);
const SPLIT_DEV_END = Date.UTC(2026, 6, 30);
const SPLIT_HOLD_START = Date.UTC(2026, 7, 1);
const splitOf = (ts) => (ts < SPLIT_TRAIN_END ? 'TRAIN' : ts >= SPLIT_DEV_START && ts < SPLIT_DEV_END ? 'DEV' : ts >= SPLIT_HOLD_START ? 'HOLDOUT_INT' : 'PURGE');
const ymOf = (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const liqTier = (qv24) => (qv24 < 20e6 ? 'LOW_5_20M' : qv24 < 100e6 ? 'MID_20_100M' : 'HIGH_100M+');

const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025', 'chunks_1m', 'gz'],
  ['token_scanner_2026_h1', 'metrics_h1', 'chunks_1m', 'gz'],
  ['token_scanner_90d_oos', 'metrics90d', 'chunks_1m', 'json'],
  ['token_scanner_90d', 'metrics90d', 'chunks_v2', 'json'],
];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(2)));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(3)));

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
function dedupeSort15m(arr) {
  const mp = new Map();
  for (const r of arr) {
    const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0 && o > 0)) continue;
    mp.set(ts, [ts, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function buildFundPrefix(fl) {
  const ts = new Float64Array(fl.length), pref = new Float64Array(fl.length + 1);
  for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; }
  return { ts, pref };
}
function upperBound(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
function fundSumStrict(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[upperBound(fp.ts, e)] - fp.pref[upperBound(fp.ts, s)]; }
function lastFundRateAt(fl, ts) {
  let lo = 0, hi = fl.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (fl[m].t <= ts) lo = m + 1; else hi = m; }
  const idx = lo - 1;
  return { rate: idx >= 0 ? fl[idx].r : 0, prevRate: idx >= 1 ? fl[idx - 1].r : (idx >= 0 ? fl[idx].r : 0), nextTs: lo < fl.length ? fl[lo].t : 0 };
}

// Resample 48 1h-equivalent bars strictly ending at closed 15m bar `k` (192 x 15m bars -> 48 x 1h!)
// Evaluates exact Vanilla math with 1h physics at 15m cadence!
function buildEq1hCandles(kl, k, nHours = 60) {
  const start = k - nHours * 4 + 1;
  if (start < 0) return null;
  const out = new Array(nHours);
  for (let h = 0; h < nHours; h++) {
    const i0 = start + h * 4;
    const o = kl[i0][1];
    let hi = kl[i0][2], lo = kl[i0][3], v = 0;
    for (let j = 0; j < 4; j++) {
      const b = kl[i0 + j];
      if (b[2] > hi) hi = b[2];
      if (b[3] < lo) lo = b[3];
      v += b[5] || 0;
    }
    const c = kl[i0 + 3][4];
    out[h] = { time: kl[i0][0], open: o, high: hi, low: lo, close: c, volume: v };
  }
  return out;
}

// Fast sim on 1m (fallback to 15m if incomplete)
function simWide(execTs, dir, m1Map, px15, kl, k, fp, hMin, slFrac, tpFrac = 0, rtFeePct = 0.40, slOvershoot = 0.02) {
  const b0 = m1Map.get(execTs);
  const ePx = b0?.[0] || kl[k + 1]?.[1] || 0;
  if (!(ePx > 0)) return null;
  const isL = dir > 0;
  const stopPx = isL ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tpPx = tpFrac > 0 ? (isL ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let exitPx = null, exitTs = execTs, reason = null, cnt1m = 0;
  if (b0) {
    for (let m = 0; m < hMin; m++) {
      const b = m1Map.get(execTs + m * M1);
      if (!b) continue;
      cnt1m++;
      const [o, h, l, c] = b;
      if (slFrac > 0 && (isL ? l <= stopPx : h >= stopPx)) {
        exitPx = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 1 - slOvershoot : 1 + slOvershoot);
        reason = 'SL'; exitTs = execTs + (m + 1) * M1; break;
      }
      if (tpPx > 0 && (isL ? h >= tpPx : l <= tpPx)) {
        exitPx = tpPx; reason = 'TP'; exitTs = execTs + (m + 1) * M1; break;
      }
      if (m === hMin - 1) { exitPx = c; reason = 'TIME'; exitTs = execTs + (m + 1) * M1; }
    }
  }
  if (exitPx === null || (b0 && cnt1m < hMin * 0.7)) {
    const nb = Math.ceil(hMin / 15);
    exitPx = null;
    for (let f = 1; f <= nb; f++) {
      const b = kl[k + f]; if (!b) break;
      const [bts, o, h, l, c] = b;
      if (slFrac > 0 && (isL ? l <= stopPx : h >= stopPx)) {
        exitPx = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 1 - slOvershoot : 1 + slOvershoot);
        reason = 'SL'; exitTs = bts + M15; break;
      }
      if (tpPx > 0 && (isL ? h >= tpPx : l <= tpPx)) {
        exitPx = tpPx; reason = 'TP'; exitTs = bts + M15; break;
      }
      if (f === nb) { exitPx = c; reason = 'TIME'; exitTs = bts + M15; }
    }
  }
  if (exitPx === null) return null;
  const gross = ((isL ? (exitPx - ePx) : (ePx - exitPx)) / ePx) * 100;
  const fund = (isL ? -1 : 1) * fundSumStrict(fp, execTs, exitTs) * 100;
  return { netPct: r3(gross + fund - rtFeePct), grossPct: r3(gross), fundPct: r3(fund), reason, exitTs };
}

function fixedNetHorizon(execTs, dir, m1Map, px15, kl, k, fp, mins) {
  const b0 = m1Map.get(execTs);
  const ePx = b0?.[0] || kl[k + 1]?.[1] || 0;
  if (!(ePx > 0)) return null;
  const tTs = execTs + mins * M1;
  const bm = m1Map.get(tTs);
  const xPx = bm?.[0] || px15.get(Math.floor(tTs / M15) * M15) || 0;
  if (!(xPx > 0)) return null;
  const isL = dir > 0;
  const gross = ((isL ? (xPx - ePx) : (ePx - xPx)) / ePx) * 100;
  const fund = (isL ? -1 : 1) * fundSumStrict(fp, execTs, tTs) * 100;
  return { gross: r3(gross), net: r3(gross + fund - 0.40) };
}

// Pre-registered Wave 2 arms (explicitly tagged as WAVE2 in registry for multiple-testing honesty!)
const W2_ARMS = [
  // Controls & random baselines
  { id: 'W2_CTRL_RAND_L', dir: 1, tag: 'CTRL', cdH: 4 },
  { id: 'W2_CTRL_RAND_S', dir: -1, tag: 'CTRL', cdH: 4 },
  // 1. Timeframe-Scaled Vanilla (exact 1h-equivalent Vanilla math evaluated at 15m cadence!)
  { id: 'W2_EQ1H_SL_1H', dir: 1, tag: 'EQ1H', cdH: 4 },    // fires only on :00 (1h close baseline)
  { id: 'W2_EQ1H_SL_15M', dir: 1, tag: 'EQ1H', cdH: 4 },   // exact 1h-eq math every 15m!
  { id: 'W2_EQ1H_SL_UNMASK', dir: 1, tag: 'EQ1H', cdH: 4 },// + unmask SQUEEZE_TRAP
  { id: 'W2_EQ1H_SL_SC68', dir: 1, tag: 'EQ1H', cdH: 4 },  // + longScore>=68 (attainable w/o spot/obi!)
  { id: 'W2_EQ1H_CAP_15M', dir: 1, tag: 'EQ1H', cdH: 4 },  // CAPITULATION_FLIP 1h-eq @ 15m!
  { id: 'W2_EQ1H_FS_15M', dir: -1, tag: 'EQ1H', cdH: 4 },  // FLIP_SHORT 1h-eq @ 15m!
  { id: 'W2_EQ1H_FS_FRNEG', dir: -1, tag: 'EQ1H', cdH: 4 },// FLIP_SHORT 1h-eq @ 15m + fr<0 (known law check!)
  { id: 'W2_EQ1H_SS_15M', dir: -1, tag: 'EQ1H', cdH: 4 },  // STRONG_SHORT 1h-eq @ 15m!
  { id: 'W2_EQ1H_SS_INV_L', dir: 1, tag: 'INV', cdH: 4 },  // STRONG_SHORT inverted -> LONG!
  // 2. Decomposition of L_B3_SCORE65 (why did it have +0.379% @ 24h?!)
  { id: 'W2_S65_PUMP_UP8', dir: 1, tag: 'DECOMP', cdH: 4 },  // chg24 >= +8%
  { id: 'W2_S65_DIP_DN8', dir: 1, tag: 'DECOMP', cdH: 4 },   // chg24 <= -8%
  { id: 'W2_S65_DIP_DN8_FRPOS', dir: 1, tag: 'DECOMP', cdH: 4 }, // chg24 <= -8% & fr >= 0
  { id: 'W2_S65_DIP_DN8_FRNEG', dir: 1, tag: 'DECOMP', cdH: 4 }, // chg24 <= -8% & fr < 0
  { id: 'W2_S65_DIP_DN15_FL20', dir: 1, tag: 'DECOMP', cdH: 4 }, // systemic dip absorption!
  // 3. Early Dip-Absorption / Shakeout-Reclaim (inspired by 02_hires_s3 t=-8.9 & L_DIAG_DIP_ABSORB lag=15m!)
  { id: 'W2_DIP_ABS_ALL', dir: 1, tag: 'POST02', cdH: 6 },
  { id: 'W2_DIP_ABS_FRPOS', dir: 1, tag: 'POST02', cdH: 6 },
  { id: 'W2_DIP_ABS_FRNEG', dir: 1, tag: 'POST02', cdH: 6 },
  { id: 'W2_DIP_ABS_WHALE', dir: 1, tag: 'POST02', cdH: 6 }, // topRatio/retailRatio >= 1.2 & oiChg1 <= 0!
  { id: 'W2_DIP_ABS_FL25', dir: 1, tag: 'POST02', cdH: 6 },  // flush breadth >= 25%!
  { id: 'W2_DIP_ABS_OIFLUSH', dir: 1, tag: 'POST02', cdH: 6 }, // oiChg4 <= -4% & rImb1 >= 15 & clv>=0.65
  // 4. Positive-Funding + Clean Long Breakout (testing corr(frBps,fwd24h)=+0.043!)
  { id: 'W2_BRK_FRPOS', dir: 1, tag: 'POST03', cdH: 4 },
  { id: 'W2_BRK_FRNEG', dir: 1, tag: 'POST03', cdH: 4 },
  // 5. True Failed-Continuation Overextended Shorts (never short active squeeze!)
  { id: 'W2_S_OVEREXT25_ROLL', dir: -1, tag: 'SHORT_EVO', cdH: 6 },
  { id: 'W2_S_OVEREXT35_ROLL', dir: -1, tag: 'SHORT_EVO', cdH: 6 },
  { id: 'W2_S_CROWDED_TOP', dir: -1, tag: 'POST02', cdH: 6 },    // chg24>=12, fr>=2bp, oiChg4>=5, retail>=60, rImb4<=-10, cl<prevLow
  { id: 'W2_S_FHI_BEAR', dir: -1, tag: 'SHORT_EVO', cdH: 6 },    // failed 24h high, grBr<=40, btc24<=2, fr>=0, clv<=0.35
  { id: 'W2_S_FHI_BEAR_ANYFR', dir: -1, tag: 'SHORT_EVO', cdH: 6 },
  { id: 'W2_S_POP_FADE_FRNEG', dir: -1, tag: 'POST02', cdH: 6 }, // chg24>=20, oiChg4>=5, fr<=-2bp (check squeeze trap!)
  { id: 'W2_S_INV_OVEREXT25_L', dir: 1, tag: 'INV', cdH: 6 },    // exact inverted check!
  { id: 'W2_S_INV_CROWDED_TOP_L', dir: 1, tag: 'INV', cdH: 6 },  // exact inverted check!
];

// Compact streaming stats accumulator + JSONL writer for finalists only (saves huge RAM!)
const statsByArm = {};
const STREAM_ARMS = new Set([
  'W2_EQ1H_SL_1H', 'W2_EQ1H_SL_15M', 'W2_EQ1H_SL_UNMASK', 'W2_EQ1H_SL_SC68',
  'W2_EQ1H_CAP_15M', 'W2_EQ1H_FS_15M', 'W2_EQ1H_FS_FRNEG', 'W2_EQ1H_SS_15M', 'W2_EQ1H_SS_INV_L',
  'W2_S65_DIP_DN8', 'W2_S65_DIP_DN15_FL20', 'W2_DIP_ABS_ALL', 'W2_DIP_ABS_WHALE', 'W2_DIP_ABS_FL25', 'W2_DIP_ABS_OIFLUSH',
  'W2_S_OVEREXT25_ROLL', 'W2_S_OVEREXT35_ROLL', 'W2_S_CROWDED_TOP', 'W2_S_FHI_BEAR', 'W2_CTRL_RAND_L', 'W2_CTRL_RAND_S',
]);
const jsonlPath = path.join(RESULTS, '05_wave2_events.jsonl');
const wsOut = createWriteStream(jsonlPath);

function mkAcc() {
  return {
    n: 0, syms: new Set(),
    g60: [], n60: [], g240: [], n240: [], g480: [], n480: [], g1440: [], n1440: [], g2880: [], n2880: [],
    sl12_24: [], sl15_48: [], sl20_48: [], tp25_sl15_48: [],
    splits: { TRAIN: { n: 0, s24: 0, s48: 0, s48sl15: 0, s48sl20: 0 }, DEV: { n: 0, s24: 0, s48: 0, s48sl15: 0, s48sl20: 0 }, HOLDOUT_INT: { n: 0, s24: 0, s48: 0, s48sl15: 0, s48sl20: 0 } },
    capAny: 0, cap50: 0, lags: [], spents: [],
    p8_5: 0,
  };
}
for (const a of W2_ARMS) statsByArm[a.id] = mkAcc();

// Unconditional frBps x chg24 matrix (every 20th eligible bar, real funding + 24h net fwd!)
const frBuckets = ['<-10', '-10..-1', '-1..0', '0..+1', '+1..+3', '>+3'];
const chgBuckets = ['<=-20', '-20..-8', '-8..+8', '+8..+20', '>=+20'];
const heatMap = {};
const fBkt = (x) => (x < -10 ? '<-10' : x < -1 ? '-10..-1' : x < 0 ? '-1..0' : x <= 1 ? '0..+1' : x <= 3 ? '+1..+3' : '>+3');
const cBkt = (x) => (x <= -20 ? '<=-20' : x <= -8 ? '-20..-8' : x < 8 ? '-8..+8' : x < 20 ? '+8..+20' : '>=+20');
for (const fb of frBuckets) for (const cb of chgBuckets) heatMap[`${fb}|${cb}`] = { n: 0, sum24: 0, sum48: 0, w24: 0 };

// Pass 1: BTC + breadth
const t0 = Date.now();
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) {
  for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
    if (!f.endsWith('.json')) continue;
    const s = f.replace('.json', '');
    if (!isExcludedResMomSymbol(s)) sSet.add(s);
  }
}
const syms = [...sSet].sort();
const chunkIndex = new Map();
for (const [v, , chDir, kind] of VAULTS) {
  let subs = []; try { subs = (await fs.readdir(path.join(CACHE, v, chDir))).sort(); } catch { continue; }
  for (const sub of subs) {
    let files = []; try { files = await fs.readdir(path.join(CACHE, v, chDir, sub)); } catch { continue; }
    for (const f of files) {
      const sym = f.replace(/\.json(\.gz)?$/, '');
      if (!sSet.has(sym)) continue;
      if (!chunkIndex.has(sym)) chunkIndex.set(sym, []);
      chunkIndex.get(sym).push({ fp: path.join(CACHE, v, chDir, sub, f), isGz: kind === 'gz' || f.endsWith('.gz') });
    }
  }
}
const btcRaw = [];
for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m/BTCUSDT.json')); if (Array.isArray(k)) btcRaw.push(...k); }
const btc15 = dedupeSort15m(btcRaw);
const btcPx = new Map(btc15.map((r) => [r[0], r[4]]));

const brMap = new Map();
const validSyms = [];
for (const sym of syms) {
  if (sym === 'BTCUSDT') continue;
  const kArr = []; let oiCnt = 0;
  for (const [v, ms] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)); if (Array.isArray(k)) kArr.push(...k);
    const m = await readJson(path.join(CACHE, v, ms, `${sym}.json`)); if (m?.oi1h) oiCnt += Object.keys(m.oi1h).length;
  }
  if (kArr.length < 2000 || oiCnt < 500) continue;
  validSyms.push(sym);
  const kl = dedupeSort15m(kArr);
  const px = new Map(kl.map((r) => [r[0], r[4]]));
  for (let i = 96; i < kl.length; i++) {
    const ts = kl[i][0]; if (ts < D0 || ts > D1) continue;
    const p24 = px.get(ts - DAY); if (!(p24 > 0)) continue;
    const ch = ((kl[i][4] - p24) / p24) * 100;
    let b = brMap.get(ts); if (!b) { b = { n: 0, up: 0, fl: 0 }; brMap.set(ts, b); }
    b.n++; if (ch > 0) b.up++; if (ch <= -8) b.fl++;
  }
}

const mobAll = JSON.parse(await fs.readFile(path.join(RESULTS, '01_mobility_episodes.json'), 'utf8'));
const mobUpBySym = new Map(), mobDnBySym = new Map();
for (const ep of mobAll.ups8) { if (!mobUpBySym.has(ep.sym)) mobUpBySym.set(ep.sym, []); mobUpBySym.get(ep.sym).push(ep); }
for (const ep of mobAll.dns8) { if (!mobDnBySym.has(ep.sym)) mobDnBySym.set(ep.sym, []); mobDnBySym.get(ep.sym).push(ep); }

let rng = 5052026;
const rnd = () => { rng = (rng * 1664525 + 1013904223) >>> 0; return rng / 4294967296; };

async function loadCoin1m(sym, kl15, idx15ByTs) {
  const m1Map = new Map();
  const tbArr = new Float64Array(kl15.length), vArr = new Float64Array(kl15.length);
  for (const { fp, isGz } of (chunkIndex.get(sym) || [])) {
    const arr = isGz ? await readGzJson(fp) : await readJson(fp);
    if (!Array.isArray(arr)) continue;
    for (const r of arr) {
      const ts = +r[0]; if (!(ts > 0 && +r[4] > 0) || m1Map.has(ts)) continue;
      m1Map.set(ts, [+r[1], +r[2], +r[3], +r[4]]);
      const idx = idx15ByTs.get(Math.floor(ts / M15) * M15);
      if (idx !== undefined) { tbArr[idx] += (+r[6] || 0); vArr[idx] += (+r[5] || 0); }
    }
  }
  return { m1Map, tbArr, vArr };
}

console.log(`Pass 1 ready (${((Date.now() - t0) / 1000).toFixed(1)}s). Running Wave 2 on ${validSyms.length} coins...`);
const t1 = Date.now();
let done = 0;

for (const sym of validSyms) {
  done++;
  const kArr = [], oi = {}, wh = {}, rt = {};
  for (const [v, ms] of VAULTS) {
    const [k, m] = await Promise.all([
      readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)),
      readJson(path.join(CACHE, v, ms, `${sym}.json`)),
    ]);
    if (Array.isArray(k)) kArr.push(...k);
    if (m?.oi1h) Object.assign(oi, m.oi1h);
    if (m?.whale1h) Object.assign(wh, m.whale1h);
    if (m?.retail1h) Object.assign(rt, m.retail1h);
  }
  const kl = dedupeSort15m(kArr);
  const px15 = new Map(kl.map((r) => [r[0], r[4]]));
  const idx15ByTs = new Map(kl.map((r, i) => [r[0], i]));
  const qvPref = new Float64Array(kl.length + 1);
  const atrArr = new Float64Array(kl.length);
  const trArr = new Float64Array(kl.length);
  let trSum = 0;
  for (let i = 0; i < kl.length; i++) {
    qvPref[i + 1] = qvPref[i] + kl[i][6];
    const tr = i === 0 ? kl[i][2] - kl[i][3] : Math.max(kl[i][2] - kl[i][3], Math.abs(kl[i][2] - kl[i - 1][4]), Math.abs(kl[i][3] - kl[i - 1][4]));
    trArr[i] = tr; trSum += tr;
    if (i >= 14) trSum -= trArr[i - 14];
    atrArr[i] = i >= 13 ? trSum / 14 : tr;
  }
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const fp = buildFundPrefix(fl);
  const { m1Map, tbArr, vArr } = await loadCoin1m(sym, kl, idx15ByTs);

  const lastByArm = {};
  const mobUps = mobUpBySym.get(sym) || [];
  const mobDns = mobDnBySym.get(sym) || [];
  let hmSkip = 0;

  // Helper to record one arm hit
  const recordHit = (arm, k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, slD) => {
    const execTs = ts + M15;
    const h60 = fixedNetHorizon(execTs, arm.dir, m1Map, px15, kl, k, fp, 60);
    const h240 = fixedNetHorizon(execTs, arm.dir, m1Map, px15, kl, k, fp, 240);
    const h480 = fixedNetHorizon(execTs, arm.dir, m1Map, px15, kl, k, fp, 480);
    const h1440 = fixedNetHorizon(execTs, arm.dir, m1Map, px15, kl, k, fp, 1440);
    const h2880 = fixedNetHorizon(execTs, arm.dir, m1Map, px15, kl, k, fp, 2880);
    if (!h1440 || !h480) return;

    const w24 = simWide(execTs, arm.dir, m1Map, px15, kl, k, fp, 1440, 0.12, 0);
    const w48_15 = simWide(execTs, arm.dir, m1Map, px15, kl, k, fp, 2880, 0.15, 0);
    const w48_20 = simWide(execTs, arm.dir, m1Map, px15, kl, k, fp, 2880, 0.20, 0);
    const w48_tp = simWide(execTs, arm.dir, m1Map, px15, kl, k, fp, 2880, 0.15, 0.25);
    if (!w24 || !w48_15 || !w48_20) return;

    const acc = statsByArm[arm.id];
    acc.n++; acc.syms.add(sym);
    if (h60) { acc.g60.push(h60.gross); acc.n60.push(h60.net); }
    if (h240) { acc.g240.push(h240.gross); acc.n240.push(h240.net); }
    acc.g480.push(h480.gross); acc.n480.push(h480.net);
    acc.g1440.push(h1440.gross); acc.n1440.push(h1440.net);
    if (h2880) { acc.g2880.push(h2880.gross); acc.n2880.push(h2880.net); }
    acc.sl12_24.push(w24.netPct); acc.sl15_48.push(w48_15.netPct); acc.sl20_48.push(w48_20.netPct);
    if (w48_tp) acc.tp25_sl15_48.push(w48_tp.netPct);

    const sp = splitOf(ts);
    if (acc.splits[sp]) {
      acc.splits[sp].n++;
      acc.splits[sp].s24 += h1440.net;
      if (h2880) acc.splits[sp].s48 += h2880.net;
      acc.splits[sp].s48sl15 += w48_15.netPct;
      acc.splits[sp].s48sl20 += w48_20.netPct;
    }

    // Strict entry-point barrier (+8% before -5% in 8h)
    const ePx = m1Map.get(execTs)?.[0] || kl[k + 1][1];
    const isL = arm.dir > 0;
    let bHit = 0;
    for (let f = 1; f <= 32; f++) {
      const bar = kl[k + f]; if (!bar) break;
      const fav = ((isL ? (bar[2] - ePx) : (ePx - bar[3])) / ePx) * 100;
      const adv = ((isL ? (bar[3] - ePx) : (ePx - bar[2])) / ePx) * 100;
      if (adv <= -5) break;
      if (fav >= 8) { bHit = 1; break; }
    }
    acc.p8_5 += bHit;

    // Match nearest MOB_UP/MOB_DN episode onset (measurement only!)
    const eps = isL ? mobUps : mobDns;
    for (const ep of eps) {
      if (execTs >= ep.t0 - 2 * HOUR && execTs <= ep.t0 + 12 * HOUR) {
        acc.capAny++;
        acc.lags.push((execTs - ep.t0) / M1);
        const totM = isL ? ep.peakPx - ep.px0 : ep.px0 - ep.peakPx;
        const remM = isL ? ep.peakPx - ePx : ePx - ep.peakPx;
        if (totM > 0) {
          acc.spents.push((1 - remM / totM) * 100);
          if (remM / totM >= 0.5 && execTs <= ep.peakTs) acc.cap50++;
        }
        break;
      }
    }

    lastByArm[arm.id] = ts;
    if (STREAM_ARMS.has(arm.id)) {
      wsOut.write(JSON.stringify({
        arm: arm.id, sym, dir: arm.dir, execTs, split: sp, ym: ymOf(ts), tier: liqTier(qv24),
        qv24: Math.round(qv24), chg24: r2(chg24), frBps: r2(frBps), oiChg4: oiChg4 == null ? null : r2(oiChg4),
        flPct: r2(flPct), grBrPct: r2(grBrPct), slDistPct: r2(slD * 100),
        n480: h480.net, n1440: h1440.net, n2880: h2880?.net ?? null,
        w24: w24.netPct, w24Ex: w24.exitTs, w24R: w24.reason,
        w48_15: w48_15.netPct, w48_15Ex: w48_15.exitTs, w48_15R: w48_15.reason,
        w48_20: w48_20.netPct, w48_20Ex: w48_20.exitTs, w48_20R: w48_20.reason,
        w48_tp: w48_tp?.netPct ?? null, w48_tpEx: w48_tp?.exitTs ?? null, w48_tpR: w48_tp?.reason ?? null,
      }) + '\n');
    }
  };

  for (let k = 240; k < kl.length - 200; k++) {
    const ts = kl[k][0];
    if (ts < D0 || ts > D1) continue;
    const p24 = px15.get(ts - DAY); if (!(p24 > 0)) continue;
    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 96)];
    if (qv24 < 5e6) continue;
    const cl = kl[k][4], o = kl[k][1], h = kl[k][2], l = kl[k][3];
    const chg24 = ((cl - p24) / p24) * 100;
    const atr = atrArr[k];
    const atrPct = cl > 0 && atr > 0 ? (atr / cl) * 100 : 1.5;
    const { rate: fr, prevRate, nextTs } = lastFundRateAt(fl, ts);
    const frBps = fr * 10000;

    // Unconditional frBps x chg24 heatmap (1/20 eligible bars!)
    if (++hmSkip % 20 === 0) {
      const h24 = fixedNetHorizon(ts + M15, 1, m1Map, px15, kl, k, fp, 1440);
      const h48 = fixedNetHorizon(ts + M15, 1, m1Map, px15, kl, k, fp, 2880);
      if (h24) {
        const key = `${fBkt(frBps)}|${cBkt(chg24)}`;
        const cell = heatMap[key];
        cell.n++; cell.sum24 += h24.net; if (h48) cell.sum48 += h48.net; if (h24.net > 0) cell.w24++;
      }
    }

    const mTs = ts - HOUR;
    const oi0 = +oi[mTs], oi1 = +oi[mTs - HOUR], oi4 = +oi[mTs - 4 * HOUR];
    const oiChg1 = oi0 > 0 && oi1 > 0 ? ((oi0 - oi1) / oi1) * 100 : null;
    const oiChg4 = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : null;
    const rtVal = +rt[mTs];
    const retailPct = Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : null;
    const whVal = +wh[mTs];
    const topRatio = Number.isFinite(whVal) && whVal > 0 ? whVal : null;
    const whaleRetRatio = topRatio !== null && retailPct !== null && retailPct < 99 ? topRatio / (retailPct / (100 - retailPct)) : null;

    const br = brMap.get(ts);
    const flPct = br && br.n >= 20 ? (br.fl / br.n) * 100 : 33.3;
    const grBrPct = br && br.n >= 20 ? (br.up / br.n) * 100 : 36.5;

    const ret1b = kl[k - 1][4] > 0 ? ((cl - kl[k - 1][4]) / kl[k - 1][4]) * 100 : 0;
    const ret4b = kl[k - 4][4] > 0 ? ((cl - kl[k - 4][4]) / kl[k - 4][4]) * 100 : 0;
    const clv = (h - l) > 1e-12 ? (cl - l) / (h - l) : 0.5;
    const b0 = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0;
    const btc24 = b0 > 0 && b24 > 0 ? ((b0 - b24) / b24) * 100 : 0;

    // Real taker imb (fail closed when missing!)
    const rImb = (len) => {
      let bv = 0, tv = 0, cnt = 0;
      for (let j = k - len + 1; j <= k; j++) { if (j < 0 || vArr[j] <= 0) continue; bv += tbArr[j]; tv += vArr[j]; cnt++; }
      return cnt >= Math.ceil(len * 0.5) && tv > 0 ? ((2 * bv - tv) / tv) * 100 : null;
    };
    const rImb1 = rImb(1), rImb4 = rImb(4);

    const canFire = (id, cdH) => lastByArm[id] === undefined || ts - lastByArm[id] >= cdH * HOUR;

    // Random controls (~0.25% chance on eligible bars -> ~5,000 samples across universe)
    if (rnd() < 0.0012) {
      if (canFire('W2_CTRL_RAND_L', 4)) recordHit(W2_ARMS[0], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.12);
      if (canFire('W2_CTRL_RAND_S', 4)) recordHit(W2_ARMS[1], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.12);
    }

    // ---- 1. Exact 1h-equivalent Vanilla math evaluated EVERY 15m (only when |chg24| >= 8%) ----
    if (Math.abs(chg24) >= 8) {
      const c1h = buildEq1hCandles(kl, k, 60);
      if (c1h) {
        const cvd = computeCandleCVDProxy(c1h, 12).normalizedSlope;
        let peakOi = oi0; for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (v > peakOi) peakOi = v; }
        let l4H = -Infinity, pH = -Infinity;
        for (let j = k - 15; j <= k; j++) if (kl[j][2] > l4H) l4H = kl[j][2];
        for (let j = k - 47; j <= k - 16; j++) if (kl[j][2] > pH) pH = kl[j][2];
        const oiDivBear = oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96;
        const ev = evaluateToken({
          symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
          candles: c1h, fundingRate: fr, fundingVelocity: fr - prevRate, nextFundingTimeMs: nextTs,
          oiUsd: oi0 || 0, oiChangePct: oiChg4 ?? 0, oiDivergenceBearish: oiDivBear,
          topTraderLongShortRatio: topRatio ?? 1.0, retailLongRatioPct: retailPct ?? (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50),
          spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false,
          liqFlushDetected: chg24 <= -14 && (oiChg4 ?? 0) <= -8,
          btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: ts + M15,
        });
        const code = ev.state?.code;
        const slD = ev.tradePlan?.stopLoss > 0 ? Math.abs(cl - ev.tradePlan.stopLoss) / cl : 0.08;
        const st = ev.metrics?.structure || {};
        const is1hClose = ((ts + M15) % HOUR) === 0;

        if (code === 'STRONG_LONG') {
          if (is1hClose && canFire('W2_EQ1H_SL_1H', 4)) recordHit(W2_ARMS[2], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, slD);
          if (canFire('W2_EQ1H_SL_15M', 4)) recordHit(W2_ARMS[3], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, slD);
        }
        const slTrig = cvd >= 10 && (st.bosBullish || ev.metrics?.volRegime?.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') && fr <= 0.00025;
        if (slTrig && ev.longScore >= 75 && canFire('W2_EQ1H_SL_UNMASK', 4)) recordHit(W2_ARMS[4], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, slD);
        if (slTrig && ev.longScore >= 68 && code !== 'SQUEEZE_TRAP' && canFire('W2_EQ1H_SL_SC68', 4)) recordHit(W2_ARMS[5], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, slD);
        if (code === 'CAPITULATION_FLIP' && canFire('W2_EQ1H_CAP_15M', 4)) recordHit(W2_ARMS[6], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, slD);
        if (code === 'FLIP_SHORT') {
          if (canFire('W2_EQ1H_FS_15M', 4)) recordHit(W2_ARMS[7], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, slD);
          if (fr < 0 && canFire('W2_EQ1H_FS_FRNEG', 4)) recordHit(W2_ARMS[8], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, slD);
        }
        if (code === 'STRONG_SHORT') {
          if (canFire('W2_EQ1H_SS_15M', 4)) recordHit(W2_ARMS[9], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, slD);
          if (canFire('W2_EQ1H_SS_INV_L', 4)) recordHit(W2_ARMS[10], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, slD);
        }
      }

      // ---- 2. L_B3_SCORE65 decomposition (15m native proxy CVD >= 10, fr<=2.5bp) ----
      let pB = 0, pS = 0;
      for (let j = k - 11; j <= k; j++) { const rng2 = Math.max(kl[j][2] - kl[j][3], 1e-9); const bs = clamp((kl[j][4] - kl[j][3]) / rng2, 0, 1); pB += kl[j][5] * bs; pS += kl[j][5] * (1 - bs); }
      const cvd15 = pB + pS > 0 ? ((pB - pS) / (pB + pS)) * 100 : 0;
      if (cvd15 >= 10 && fr <= 0.00025) {
        if (chg24 >= 8 && canFire('W2_S65_PUMP_UP8', 4)) recordHit(W2_ARMS[11], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.12);
        if (chg24 <= -8) {
          if (canFire('W2_S65_DIP_DN8', 4)) recordHit(W2_ARMS[12], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.12);
          if (fr >= 0 && canFire('W2_S65_DIP_DN8_FRPOS', 4)) recordHit(W2_ARMS[13], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.12);
          if (fr < 0 && canFire('W2_S65_DIP_DN8_FRNEG', 4)) recordHit(W2_ARMS[14], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.12);
          if (chg24 <= -15 && flPct >= 20 && canFire('W2_S65_DIP_DN15_FL20', 4)) recordHit(W2_ARMS[15], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
        }
      }
    }

    // ---- 3. Early Dip-Absorption (02_hires_s3 + L_DIAG_DIP_ABSORB) ----
    if (rImb1 !== null && rImb4 !== null && chg24 <= -8 && ret4b <= -2 * atrPct && rImb1 >= 15 && clv >= 0.65) {
      if (canFire('W2_DIP_ABS_ALL', 6)) recordHit(W2_ARMS[16], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
      if (frBps >= 0 && canFire('W2_DIP_ABS_FRPOS', 6)) recordHit(W2_ARMS[17], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
      if (frBps < 0 && canFire('W2_DIP_ABS_FRNEG', 6)) recordHit(W2_ARMS[18], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
      if (whaleRetRatio !== null && whaleRetRatio >= 1.2 && (oiChg1 ?? 0) <= 0 && canFire('W2_DIP_ABS_WHALE', 6)) recordHit(W2_ARMS[19], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
      if (flPct >= 25 && canFire('W2_DIP_ABS_FL25', 6)) recordHit(W2_ARMS[20], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
      if (oiChg4 !== null && oiChg4 <= -4 && canFire('W2_DIP_ABS_OIFLUSH', 6)) recordHit(W2_ARMS[21], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
    }

    // ---- 4. Breakout frPos vs frNeg test ----
    let hi12 = -Infinity, prior96Hi = -Infinity, hi16Last = -Infinity, peak12 = -Infinity;
    for (let j = k - 12; j < k; j++) if (kl[j][2] > hi12) hi12 = kl[j][2];
    for (let j = k - 112; j < k - 16; j++) if (kl[j][2] > prior96Hi) prior96Hi = kl[j][2];
    for (let j = k - 15; j <= k; j++) if (kl[j][2] > hi16Last) hi16Last = kl[j][2];
    for (let j = k - 11; j <= k; j++) if (kl[j][2] > peak12) peak12 = kl[j][2];

    if (rImb4 !== null && cl > hi12 && rImb4 >= 10 && clv >= 0.65 && chg24 < 20) {
      if (frBps >= 0.5 && canFire('W2_BRK_FRPOS', 4)) recordHit(W2_ARMS[22], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.12);
      if (frBps <= -1 && canFire('W2_BRK_FRNEG', 4)) recordHit(W2_ARMS[23], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.12);
    }

    // ---- 5. Failed-Continuation Overextended Shorts ----
    if (rImb4 !== null) {
      if (chg24 >= 25 && frBps >= 0 && ret1b < 0 && clv <= 0.35 && rImb4 <= -10 && cl < peak12 - atr) {
        if (canFire('W2_S_OVEREXT25_ROLL', 6)) recordHit(W2_ARMS[24], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
        if (canFire('W2_S_INV_OVEREXT25_L', 6)) recordHit(W2_ARMS[30], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
      }
      if (chg24 >= 35 && frBps >= 0 && ret1b < 0 && clv <= 0.35 && rImb4 <= -10 && cl < peak12 - atr) {
        if (canFire('W2_S_OVEREXT35_ROLL', 6)) recordHit(W2_ARMS[25], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
      }
      if (chg24 >= 12 && frBps >= 2 && (oiChg4 ?? -99) >= 5 && (retailPct ?? 0) >= 60 && rImb4 <= -10 && cl < kl[k - 1][3]) {
        if (canFire('W2_S_CROWDED_TOP', 6)) recordHit(W2_ARMS[26], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
        if (canFire('W2_S_INV_CROWDED_TOP_L', 6)) recordHit(W2_ARMS[31], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
      }
      if (hi16Last >= prior96Hi && cl < prior96Hi && cl < o && clv <= 0.35 && btc24 <= 2 && grBrPct <= 40) {
        if (frBps >= 0 && canFire('W2_S_FHI_BEAR', 6)) recordHit(W2_ARMS[27], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
        if (canFire('W2_S_FHI_BEAR_ANYFR', 6)) recordHit(W2_ARMS[28], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
      }
      if (chg24 >= 20 && (oiChg4 ?? -99) >= 5 && frBps <= -2 && clv <= 0.35 && rImb4 <= -10) {
        if (canFire('W2_S_POP_FADE_FRNEG', 6)) recordHit(W2_ARMS[29], k, ts, qv24, chg24, frBps, oiChg4, flPct, grBrPct, 0.15);
      }
    }
  }
  if (done % 30 === 0 || done === validSyms.length) {
    console.log(`  ... ${done}/${validSyms.length} coins | ${((Date.now() - t1) / 1000).toFixed(1)}s`);
  }
}
await new Promise((res) => wsOut.end(res));

const totMobUp = mobAll.ups8.length, totMobDn = mobAll.dns8.length;
const outSummary = {};
const regLines = [];
for (const arm of W2_ARMS) {
  const a = statsByArm[arm.id];
  const totEp = arm.dir > 0 ? totMobUp : totMobDn;
  const s = {
    id: arm.id, dir: arm.dir > 0 ? 'LONG' : 'SHORT', tag: arm.tag, n: a.n, syms: a.syms.size,
    p8_5: a.n ? r2((a.p8_5 / a.n) * 100) : null,
    gross: { m60: r3(mean(a.g60)), m240: r3(mean(a.g240)), m480: r3(mean(a.g480)), m1440: r3(mean(a.g1440)), m2880: r3(mean(a.g2880)) },
    netNoSl: { m60: r3(mean(a.n60)), m240: r3(mean(a.n240)), m480: r3(mean(a.n480)), m1440: r3(mean(a.n1440)), m2880: r3(mean(a.n2880)) },
    sl12_24: { avg: r3(mean(a.sl12_24)), wr: a.n ? r2((a.sl12_24.filter((x) => x > 0).length / a.n) * 100) : 0 },
    sl15_48: { avg: r3(mean(a.sl15_48)), wr: a.n ? r2((a.sl15_48.filter((x) => x > 0).length / a.n) * 100) : 0 },
    sl20_48: { avg: r3(mean(a.sl20_48)), wr: a.n ? r2((a.sl20_48.filter((x) => x > 0).length / a.n) * 100) : 0 },
    tp25_sl15_48: { avg: r3(mean(a.tp25_sl15_48)), wr: a.tp25_sl15_48.length ? r2((a.tp25_sl15_48.filter((x) => x > 0).length / a.tp25_sl15_48.length) * 100) : 0 },
    mob: { recallPct: r2((a.capAny / Math.max(1, totEp)) * 100), early50Pct: r2((a.cap50 / Math.max(1, totEp)) * 100), lagP50: r2(med(a.lags)), spentP50: r2(med(a.spents)) },
    splits: Object.fromEntries(['TRAIN', 'DEV', 'HOLDOUT_INT'].map((sp) => {
      const z = a.splits[sp];
      return [sp, { n: z.n, net24: z.n ? r3(z.s24 / z.n) : null, net48: z.n ? r3(z.s48 / z.n) : null, sl15_48: z.n ? r3(z.s48sl15 / z.n) : null, sl20_48: z.n ? r3(z.s48sl20 / z.n) : null }];
    })),
  };
  outSummary[arm.id] = s;
  regLines.push(JSON.stringify({ stage: '05_WAVE2_18M', ...s, loggedAt: new Date().toISOString() }));
}

const heatOut = Object.fromEntries(Object.entries(heatMap).map(([k, v]) => [k, { n: v.n, avg24: v.n ? r3(v.sum24 / v.n) : null, avg48: v.n ? r3(v.sum48 / v.n) : null, wr24: v.n ? r2((v.w24 / v.n) * 100) : null }]));

await fs.writeFile(path.join(RESULTS, '05_wave2_summary.json'), JSON.stringify({ generatedAt: new Date().toISOString(), arms: outSummary, frByChg24Heatmap: heatOut, runtimeSec: r2((Date.now() - t0) / 1000) }, null, 2));
await fs.appendFile(path.join(LAB, 'experiment_registry.jsonl'), regLines.join('\n') + '\n');

console.log(`\n=== 05 WAVE 2 RESULTS (${((Date.now() - t0) / 1000).toFixed(1)}s) ===`);
console.log('ID                     | DIR   |     n | n480  | n1440 | n2880 | sl12/24 | sl15/48 | sl20/48 | tp25/15 | rec%  | e50%  | lag50 | spnt% | TR/DEV/HO(n24)');
for (const arm of W2_ARMS) {
  const s = outSummary[arm.id], sp = s.splits;
  console.log(`${s.id.padEnd(22)} | ${s.dir.padEnd(5)} | ${String(s.n).padStart(5)} | ${String(s.netNoSl.m480).padStart(5)} | ${String(s.netNoSl.m1440).padStart(5)} | ${String(s.netNoSl.m2880).padStart(5)} | ${String(s.sl12_24.avg).padStart(7)} | ${String(s.sl15_48.avg).padStart(7)} | ${String(s.sl20_48.avg).padStart(7)} | ${String(s.tp25_sl15_48.avg).padStart(7)} | ${String(s.mob.recallPct).padStart(5)} | ${String(s.mob.early50Pct).padStart(5)} | ${String(s.mob.lagP50 ?? '-').padStart(5)} | ${String(s.mob.spentP50 ?? '-').padStart(5)} | ${sp.TRAIN.net24 ?? '-'}/${sp.DEV.net24 ?? '-'}/${sp.HOLDOUT_INT.net24 ?? '-'}`);
}
console.log('\n=== UNCONDITIONAL frBps x chg24 24H NET RETURN (LONG, NO SL, -0.40% RT + FUND) ===');
for (const fb of frBuckets) {
  console.log(fb.padEnd(8), chgBuckets.map((cb) => { const c = heatOut[`${fb}|${cb}`]; return `${cb}:${c.avg24}(n=${c.n})`.padEnd(18); }).join(' '));
}
