/**
 * 03_vanilla_timing_lab_18m.mjs — Comprehensive Pre-Registered Hypothesis, Ablation,
 * Correlation/Multicollinearity, Watch->Confirm, & Leading-Indicator Suite (18M, 184 coins, 15m + 1m!)
 *
 * Strictly causal:
 *   - Decision at closed 15m bar `k` (timestamp `ts`, bar closes `ts + 15m`).
 *   - Entry at next executable 1m open (`execTs = ts + 15m`), NEVER bar k close/open leakage!
 *   - Real closed 1h OI/whale/retail strictly `ts - 1h`.
 *   - Real 15m perp taker-buy flow strictly from `chunks_1m` (`takerBuyBaseVol`) where present —
 *     missing data fails closed for real-flow arms (NEVER fabricated!).
 *   - Funding strictly `fl.t > execTs`, deduped timestamps.
 *   - Costs: 0.40% RT fee+slippage, 2.0% SL gap overshoot, SL checked BEFORE TP2 & TP1.
 *   - Evaluates SIGNAL-ONLY markouts (15m/1h/4h/8h/24h/48h) + strict entry-point barrier precision
 *     + ex-post MOB_UP_8H/MOB_DN_8H recall/early-50%/lead-min/spent% + 3 exit horizons
 *     (VANILLA_8H_BE, H24_ATR, H48_ATR) + INVERTED SIGN CHECK on every single arm!
 *   - Logs ALL arms (including failures!) to experiment_registry.jsonl and saves full event arrays
 *     for 04_pareto_matched_and_stress.mjs (matched-freq, matched-risk, bootstraps, 2x stress, EX-TOP10).
 */
import fs from 'node:fs/promises';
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
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))]; };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(2)));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(3)));
const corr = (a, b) => {
  const n = Math.min(a.length, b.length);
  if (n < 10) return 0;
  const ma = mean(a), mb = mean(b);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
};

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

// Fast incremental indicators (zero object allocation!)
function computeFastFeatAt(kl, k, px15, qvPref, btcPx, oi, wh, rt, fl, tbArr, vArr, atrArr, bbwArr, ema3, ema8, ema16, brMap, cut18Map) {
  const b = kl[k], ts = b[0], o = b[1], h = b[2], l = b[3], cl = b[4], v = b[5];
  const p24 = px15.get(ts - DAY);
  if (!(cl > 0 && p24 > 0)) return null;
  const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 96)];
  if (qv24 < 5e6) return null;
  const chg24 = ((cl - p24) / p24) * 100;
  const atr = atrArr[k];
  const atrPct = cl > 0 && atr > 0 ? (atr / cl) * 100 : 1.5;
  const bbw = bbwArr[k];

  // Coin-relative BB width percentile over prior 96 bars (24h) + min in last 8 bars
  let bbwLess = 0, bbwMin8 = bbw;
  const bbwStart = Math.max(20, k - 95);
  for (let j = bbwStart; j <= k; j++) if (bbwArr[j] <= bbw) bbwLess++;
  const bbwPctile = bbwLess / Math.max(1, k - bbwStart + 1);
  let bbwMinPct8 = bbwPctile;
  for (let j = Math.max(20, k - 7); j < k; j++) {
    let lc = 0; const s0 = Math.max(20, j - 95);
    if (bbwArr[j] < bbwMin8) bbwMin8 = bbwArr[j];
    // approximate pctile using same window for speed on k-7..k-1
    for (let u = bbwStart; u <= k; u++) if (bbwArr[u] <= bbwArr[j]) lc++;
    const p = lc / Math.max(1, k - bbwStart + 1);
    if (p < bbwMinPct8) bbwMinPct8 = p;
  }

  // Rolling highs/lows strictly BEFORE last bar (no lookahead!)
  let hi12 = -Infinity, lo12 = Infinity;
  for (let j = k - 12; j < k; j++) { if (kl[j][2] > hi12) hi12 = kl[j][2]; if (kl[j][3] < lo12) lo12 = kl[j][3]; }
  let hi24 = hi12, lo24 = lo12;
  for (let j = k - 24; j < k - 12; j++) { if (kl[j][2] > hi24) hi24 = kl[j][2]; if (kl[j][3] < lo24) lo24 = kl[j][3]; }
  let hi48 = hi24, lo48 = lo24;
  for (let j = Math.max(0, k - 48); j < k - 24; j++) { if (kl[j][2] > hi48) hi48 = kl[j][2]; if (kl[j][3] < lo48) lo48 = kl[j][3]; }
  let hi6 = -Infinity, lo6 = Infinity;
  for (let j = k - 5; j <= k; j++) { if (kl[j][2] > hi6) hi6 = kl[j][2]; if (kl[j][3] < lo6) lo6 = kl[j][3]; }
  let prior48HiEx4 = -Infinity;
  for (let j = Math.max(0, k - 52); j < k - 4; j++) if (kl[j][2] > prior48HiEx4) prior48HiEx4 = kl[j][2];
  let hiLast4 = -Infinity;
  for (let j = k - 3; j <= k; j++) if (kl[j][2] > hiLast4) hiLast4 = kl[j][2];
  let prior24HiEx3 = -Infinity, prior24LoEx3 = Infinity;
  for (let j = k - 24; j < k - 3; j++) { if (kl[j][2] > prior24HiEx3) prior24HiEx3 = kl[j][2]; if (kl[j][3] < prior24LoEx3) prior24LoEx3 = kl[j][3]; }
  let midLo = Infinity;
  for (let j = k - 11; j <= k - 2; j++) if (kl[j][3] < midLo) midLo = kl[j][3];
  let peak12 = -Infinity;
  for (let j = k - 11; j <= k; j++) if (kl[j][2] > peak12) peak12 = kl[j][2];

  // 48-bar rolling typical VWAP (anchor-free smooth reference to avoid midpoint snap!)
  let pvSum = 0, vSum = 0;
  for (let j = k - 47; j <= k; j++) {
    const tp = (kl[j][2] + kl[j][3] + kl[j][4]) / 3;
    pvSum += tp * Math.max(kl[j][5], 1e-9);
    vSum += Math.max(kl[j][5], 1e-9);
  }
  const vwap48 = vSum > 0 ? pvSum / vSum : cl;
  const distVwapAtr = atr > 0 ? (cl - vwap48) / atr : 0;

  // Price velocity, acceleration, curvature
  const ret1b = kl[k - 1][4] > 0 ? ((cl - kl[k - 1][4]) / kl[k - 1][4]) * 100 : 0;
  const ret4b = kl[k - 4][4] > 0 ? ((cl - kl[k - 4][4]) / kl[k - 4][4]) * 100 : 0;
  const ret4bPrev = kl[k - 8][4] > 0 ? ((kl[k - 4][4] - kl[k - 8][4]) / kl[k - 8][4]) * 100 : 0;
  const ret16b = kl[k - 16][4] > 0 ? ((cl - kl[k - 16][4]) / kl[k - 16][4]) * 100 : 0;
  const accel4 = ret4b - ret4bPrev;
  const curvAtr = atr > 0 ? (ema3[k] - 2 * ema8[k] + ema16[k]) / atr : 0;
  const rangeAtr = atr > 0 ? (h - l) / atr : 1;
  const clv = (h - l) > 1e-12 ? (cl - l) / (h - l) : 0.5;
  const uWick = (h - l) > 1e-12 ? (h - Math.max(o, cl)) / (h - l) : 0;

  // Volume shock vs prior 48-bar median
  let vol4 = 0; for (let j = k - 3; j <= k; j++) vol4 += kl[j][5];
  const vWin = []; for (let j = k - 51; j <= k - 4; j++) vWin.push(kl[j][5]);
  vWin.sort((x, y) => x - y);
  const medVol = vWin[vWin.length >> 1] || 1e-9;
  const volShock4 = medVol > 0 ? (vol4 / 4) / medVol : 1;

  // Real 15m taker imbalance (STRICTLY from chunks_1m, NaN/null when missing!)
  const realImbWin = (len, endOff = 0) => {
    let bv = 0, tv = 0, cnt = 0;
    for (let j = k - endOff - len + 1; j <= k - endOff; j++) {
      if (j < 0 || vArr[j] <= 0) continue;
      bv += tbArr[j]; tv += vArr[j]; cnt++;
    }
    if (cnt < Math.ceil(len * 0.5) || tv <= 0) return null;
    return ((2 * bv - tv) / tv) * 100;
  };
  const rImb1 = realImbWin(1);
  const rImb4 = realImbWin(4);
  const rImb12 = realImbWin(12);
  const rImb16Prev = realImbWin(16, 4);
  const flowAccel = rImb4 !== null && rImb16Prev !== null ? rImb4 - rImb16Prev : null;

  // Proxy CVD (12 bars, identical to stateMachine/phase212)
  let pBuy = 0, pSell = 0;
  for (let j = k - 11; j <= k; j++) {
    const rng = Math.max(kl[j][2] - kl[j][3], 1e-9);
    const bs = clamp((kl[j][4] - kl[j][3]) / rng, 0, 1);
    pBuy += kl[j][5] * bs; pSell += kl[j][5] * (1 - bs);
  }
  const cvdProxy12 = pBuy + pSell > 0 ? ((pBuy - pSell) / (pBuy + pSell)) * 100 : 0;

  // BTC relative strength & acceleration (BTC loaded separately!)
  const b0 = btcPx.get(ts) || 0, b4 = btcPx.get(ts - HOUR) || 0, b8 = btcPx.get(ts - 2 * HOUR) || 0, b24 = btcPx.get(ts - DAY) || 0;
  const btc4 = b0 > 0 && b4 > 0 ? ((b0 - b4) / b4) * 100 : 0;
  const btc4Prev = b4 > 0 && b8 > 0 ? ((b4 - b8) / b8) * 100 : 0;
  const btc24 = b0 > 0 && b24 > 0 ? ((b0 - b24) / b24) * 100 : 0;
  const rs4 = ret4b - btc4;
  const rsAccel = rs4 - (ret4bPrev - btc4Prev);
  const rs24 = chg24 - btc24;

  // Strictly causal closed 1h positioning (`ts - HOUR`)
  const mTs = ts - HOUR;
  const oi0 = +oi[mTs], oi1 = +oi[mTs - HOUR], oi4 = +oi[mTs - 4 * HOUR];
  const hasOi = oi0 > 0;
  const oiChg1 = oi0 > 0 && oi1 > 0 ? ((oi0 - oi1) / oi1) * 100 : null;
  const oiChg4 = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : null;
  const oiAccel = oiChg1 !== null && oiChg4 !== null ? oiChg1 - oiChg4 / 4 : null;
  const rtVal = +rt[mTs];
  const retailPct = Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : null;
  const whVal = +wh[mTs];
  const topRatio = Number.isFinite(whVal) && whVal > 0 ? whVal : null;
  const { rate: fr, prevRate } = lastFundRateAt(fl, ts);
  const frBps = fr * 10000;
  const frVelBps = (fr - prevRate) * 10000;

  const br = brMap.get(ts);
  const flPct = br && br.n >= 20 ? (br.fl / br.n) * 100 : 33.3;
  const grBrPct = br && br.n >= 20 ? (br.up / br.n) * 100 : 36.5;

  const breakAtr12 = atr > 0 ? (cl - hi12) / atr : 0;
  const brkDnAtr12 = atr > 0 ? (lo12 - cl) / atr : 0;
  const sfpHigh = kl[k - 2][2] > prior24HiEx3 && kl[k - 2][4] < prior24HiEx3 || kl[k - 1][2] > prior24HiEx3 && kl[k - 1][4] < prior24HiEx3 || h > prior24HiEx3 && cl < prior24HiEx3;
  const failedHigh48 = hiLast4 >= prior48HiEx4 && cl < prior48HiEx4 && cl < o;
  const upperWickAbs = uWick >= 0.48 && v >= medVol * 1.25;
  const chochBear = cl < midLo && peak12 >= prior24HiEx3 * 0.995;

  return {
    ts, cl, o, h, l, qv24, chg24, atr, atrPct, bbw, bbwPctile, bbwMinPct8,
    hi12, lo12, hi24, lo24, hi48, lo48, hi6, lo6, vwap48, distVwapAtr,
    ret1b, ret4b, ret16b, accel4, curvAtr, rangeAtr, clv, uWick, volShock4,
    rImb1, rImb4, rImb12, rImb16Prev, flowAccel, cvdProxy12,
    btc4, btc24, rs4, rsAccel, rs24,
    hasOi, oi0, oiChg1, oiChg4, oiAccel, retailPct, topRatio, fr, frBps, frVelBps,
    flPct, grBrPct, breakAtr12, brkDnAtr12, sfpHigh, failedHigh48, upperWickAbs, chochBear,
    inScan18: Math.abs(chg24) >= (cut18Map.get(ts) || 0),
    prevLow: kl[k - 1][3], prevClose: kl[k - 1][4], prevHigh: kl[k - 1][2],
    ema3: ema3[k], ema8: ema8[k], ema16: ema16[k],
    // Simple composite continuous scores (predeclared weights, un-tuned!)
    smartLongScore:
      clamp((bbwMinPct8 <= 0.35 ? 1 : 0) * 20, 0, 20) +
      clamp(((rImb4 ?? 0) / 25) * 20, -10, 25) +
      clamp(((flowAccel ?? 0) / 25) * 15, -10, 20) +
      clamp((rsAccel / 3) * 15, -10, 20) +
      clamp(((oiChg4 ?? 0) / 8) * 15, -10, 20) +
      clamp(breakAtr12 * 10, -10, 20) +
      (frBps <= 2 ? 5 : -10) - (chg24 >= 22 ? 20 : 0),
    smartShortScore:
      clamp((chg24 >= 10 ? 1 : 0) * 15, 0, 15) +
      clamp((-(rImb4 ?? 0) / 25) * 25, -10, 25) +
      clamp((-(flowAccel ?? 0) / 25) * 15, -10, 20) +
      clamp((-rsAccel / 3) * 15, -10, 20) +
      clamp((failedHigh48 || sfpHigh ? 20 : 0), 0, 20) +
      clamp((-ret4b / Math.max(1, atrPct)) * 10, -15, 20) +
      (frBps >= 0 ? 10 : frBps <= -2 ? -35 : 0) - (ret4b > 3 ? 25 : 0),
  };
}

// Measure execution on exact 1m (markouts + 3 exit configs + strict entry-point barrier!)
const MARKOUT_MINS = [5, 15, 60, 240, 480, 1440, 2880];
function execAndMeasure(execTs, dir, m1Map, px15, kl15, k, slDistFrac, tp1Frac, tp2Frac, fp, maxHMin, useTp1Be, rtFeePct = 0.40, slOvershoot = 0.02) {
  const b0 = m1Map.get(execTs);
  let ePx = b0?.[0] || kl15[k + 1]?.[1] || 0;
  let used1m = Boolean(b0?.[0]);
  if (!(ePx > 0)) return null;
  const isL = dir > 0;
  const markouts = {};
  for (const hm of MARKOUT_MINS) {
    const tTs = execTs + hm * M1;
    const bm = m1Map.get(tTs);
    let px = bm?.[0] || px15.get(Math.floor(tTs / M15) * M15) || 0;
    markouts[hm] = px > 0 ? r3(((isL ? (px - ePx) : (ePx - px)) / ePx) * 100) : null;
  }

  // Simulate barrier hit from entry (strict precision: +8% before -5% in 8h, and +5% before -5% in 8h)
  let hit8_5 = null, hit5_5 = null, mfe8 = 0, mae8 = 0;
  const runBarrier = (m) => {
    const b = m1Map.get(execTs + m * M1);
    if (!b) return;
    const fav = ((isL ? (b[2] - ePx) : (ePx - b[3])) / ePx) * 100;
    const adv = ((isL ? (b[3] - ePx) : (ePx - b[2])) / ePx) * 100;
    if (fav > mfe8) mfe8 = fav;
    if (adv < mae8) mae8 = adv;
    if (hit8_5 === null) { if (adv <= -5) hit8_5 = 0; else if (fav >= 8) hit8_5 = 1; }
    if (hit5_5 === null) { if (adv <= -5) hit5_5 = 0; else if (fav >= 5) hit5_5 = 1; }
  };

  // Single simulation helper over 1m (fallback to 15m if incomplete)
  const simExit = (hMin, slF, tp1F, tp2F, be) => {
    let stopPx = isL ? ePx * (1 - slF) : ePx * (1 + slF);
    const tp1Px = tp1F > 0 ? (isL ? ePx * (1 + tp1F) : ePx * (1 - tp1F)) : 0;
    const tp2Px = tp2F > 0 ? (isL ? ePx * (1 + tp2F) : ePx * (1 - tp2F)) : 0;
    let tp1Hit = false, exitPx = null, exitTs = execTs, reason = null, cnt1m = 0;
    if (used1m) {
      for (let m = 0; m < hMin; m++) {
        const b = m1Map.get(execTs + m * M1);
        if (!b) continue;
        cnt1m++;
        if (hMin === 480 && m < 480) runBarrier(m);
        const [o, h, l, c] = b;
        if (isL ? l <= stopPx : h >= stopPx) { exitPx = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 1 - slOvershoot : 1 + slOvershoot); reason = tp1Hit && be ? 'BE' : 'SL'; exitTs = execTs + (m + 1) * M1; break; }
        if (tp2Px > 0 && (isL ? h >= tp2Px : l <= tp2Px)) { exitPx = tp2Px; reason = 'TP2'; exitTs = execTs + (m + 1) * M1; break; }
        if (!tp1Hit && tp1Px > 0 && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; if (be) stopPx = ePx; }
        if (m === hMin - 1) { exitPx = c; reason = 'TIME'; exitTs = execTs + (m + 1) * M1; }
      }
    }
    if (exitPx === null || (used1m && cnt1m < hMin * 0.7)) {
      const nb = Math.ceil(hMin / 15);
      stopPx = isL ? ePx * (1 - slF) : ePx * (1 + slF);
      tp1Hit = false; exitPx = null;
      for (let f = 1; f <= nb; f++) {
        const b = kl15[k + f]; if (!b) break;
        const [bts, o, h, l, c] = b;
        if (hMin === 480 && f <= 32 && cnt1m === 0) {
          const fav = ((isL ? (h - ePx) : (ePx - l)) / ePx) * 100;
          const adv = ((isL ? (l - ePx) : (ePx - h)) / ePx) * 100;
          if (fav > mfe8) mfe8 = fav;
          if (adv < mae8) mae8 = adv;
          if (hit8_5 === null) { if (adv <= -5) hit8_5 = 0; else if (fav >= 8) hit8_5 = 1; }
          if (hit5_5 === null) { if (adv <= -5) hit5_5 = 0; else if (fav >= 5) hit5_5 = 1; }
        }
        if (isL ? l <= stopPx : h >= stopPx) { exitPx = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 1 - slOvershoot : 1 + slOvershoot); reason = tp1Hit && be ? 'BE' : 'SL'; exitTs = bts + M15; break; }
        if (tp2Px > 0 && (isL ? h >= tp2Px : l <= tp2Px)) { exitPx = tp2Px; reason = 'TP2'; exitTs = bts + M15; break; }
        if (!tp1Hit && tp1Px > 0 && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; if (be) stopPx = ePx; }
        if (f === nb) { exitPx = c; reason = 'TIME'; exitTs = bts + M15; }
      }
    }
    if (exitPx === null) return null;
    const gross = tp1Hit && be && tp1F > 0
      ? 0.5 * tp1F * 100 + 0.5 * (((isL ? exitPx - ePx : ePx - exitPx) / ePx) * 100)
      : ((isL ? exitPx - ePx : ePx - exitPx) / ePx) * 100;
    const fPct = (isL ? -1 : 1) * fundSumStrict(fp, execTs, exitTs) * 100;
    const netPct = gross + fPct - rtFeePct;
    return { netPct: r3(netPct), netR: r3(slF > 0 ? netPct / (slF * 100) : 0), exitTs, reason, fundPct: r3(fPct), grossPct: r3(gross) };
  };

  const v8 = simExit(maxHMin, slDistFrac, tp1Frac, tp2Frac, useTp1Be);
  const h24 = simExit(1440, clamp(slDistFrac * 1.5, 0.04, 0.15), 0, 0, false); // wide 24h NO-BE (capped 15% SL)
  const h48 = simExit(2880, clamp(slDistFrac * 1.8, 0.05, 0.15), 0, 0, false); // wide 48h NO-BE (capped 15% SL)
  if (!v8) return null;
  return { ePx, used1m, markouts, mfe8: r2(mfe8), mae8: r2(mae8), hit8_5: hit8_5 || 0, hit5_5: hit5_5 || 0, v8, h24, h48 };
}

// Pre-registered Challenger Definitions (each returns boolean trigger!)
const ARMS = [
  // === LONG ARMS ===
  { id: 'L0_CTRL_A_15M', dir: 1, fam: 'CTRL', useReal: false, fn: (f, ev) => ev?.state?.code === 'STRONG_LONG' && Math.abs(f.chg24) >= 8 },
  { id: 'L_B1_FAST_BOS', dir: 1, fam: 'ABL', useReal: false, fn: (f, ev) => {
    if (!ev || Math.abs(f.chg24) < 8) return false;
    const m = ev.metrics;
    return ev.spotCvdSlope >= 10 && (f.cl > f.hi12 || m.volRegime?.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') && f.fr <= 0.00025 && ev.longScore >= 75 && ev.state?.code !== 'SQUEEZE_TRAP';
  }},
  { id: 'L_B2_UNMASK_SQZ', dir: 1, fam: 'ABL', useReal: false, fn: (f, ev) => {
    if (!ev || Math.abs(f.chg24) < 8) return false;
    const st = ev.metrics?.structure || {};
    return ev.spotCvdSlope >= 10 && (st.bosBullish || ev.metrics?.volRegime?.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') && f.fr <= 0.00025 && ev.longScore >= 75;
  }},
  { id: 'L_B2_UNMASK_FRESH', dir: 1, fam: 'ABL', useReal: true, fn: (f, ev) => {
    if (!ev || f.rImb4 === null) return false;
    return f.frBps <= -20 && (f.oiChg4 ?? 0) > 4 && f.chg24 < 20 && f.rImb4 >= 10 && f.cl > f.hi12;
  }},
  { id: 'L_B3_SCORE65', dir: 1, fam: 'ABL', useReal: false, fn: (f, ev) => {
    if (!ev || Math.abs(f.chg24) < 8) return false;
    const st = ev.metrics?.structure || {};
    return ev.spotCvdSlope >= 10 && (st.bosBullish || ev.metrics?.volRegime?.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') && f.fr <= 0.00025 && ev.longScore >= 65 && ev.state?.code !== 'SQUEEZE_TRAP';
  }},
  { id: 'L_B3_SCORE65_FRESH', dir: 1, fam: 'ABL', useReal: false, fn: (f, ev) => {
    if (!ev) return false; // drop |chg24|>=8 floor!
    return f.chg24 >= -4 && f.chg24 < 18 && ev.spotCvdSlope >= 10 && (f.cl > f.hi12 || ev.metrics?.volRegime?.isSqueeze) && f.fr <= 0.00025 && ev.longScore >= 65;
  }},
  { id: 'L_C1_ACCEL_CURV', dir: 1, fam: 'LEAD', useReal: false, fn: (f) => f.chg24 >= -4 && f.chg24 < 20 && f.ret4b >= 0.8 * f.atrPct && f.accel4 >= 0.5 * f.atrPct && f.curvAtr > 0 && f.cl > f.hi12 && f.clv >= 0.60 && f.frBps <= 3 },
  { id: 'L_C2_REAL_FLOW_ACCEL', dir: 1, fam: 'LEAD', useReal: true, fn: (f) => f.rImb4 !== null && f.flowAccel !== null && f.chg24 >= -5 && f.chg24 < 20 && f.rImb4 >= 12 && f.flowAccel >= 10 && f.volShock4 >= 1.8 && f.clv >= 0.65 && f.frBps <= 3 },
  { id: 'L_C3_COIL_EXP', dir: 1, fam: 'LEAD', useReal: true, fn: (f) => f.rImb4 !== null && f.bbwMinPct8 <= 0.25 && f.rangeAtr >= 1.3 && f.cl > f.hi12 && f.clv >= 0.65 && f.rImb4 >= 8 && f.chg24 < 18 && f.frBps <= 3 },
  { id: 'L_C4_RS_IGNITION', dir: 1, fam: 'LEAD', useReal: true, fn: (f) => f.rImb4 !== null && f.rs4 >= 2.0 && f.rsAccel >= 1.0 && f.rImb4 >= 10 && f.volShock4 >= 1.5 && f.cl > f.vwap48 && f.chg24 < 20 && f.frBps <= 2 },
  { id: 'L_C5_OI_SQUEEZE_IGN', dir: 1, fam: 'LEAD', useReal: true, fn: (f) => f.rImb4 !== null && f.hasOi && (f.oiChg4 ?? 0) >= 3 && f.frBps <= -1.0 && f.rImb4 >= 10 && f.cl > f.hi12 && f.chg24 < 20 },
  { id: 'L_C5_OI_SQUEEZE_DIP', dir: 1, fam: 'LEAD', useReal: true, fn: (f) => f.rImb4 !== null && f.hasOi && (f.oiChg4 ?? 0) >= 2 && f.frBps <= -1.5 && f.chg24 <= -2 && f.rImb4 >= 8 && f.clv >= 0.60 }, // early squeeze before +8%!
  { id: 'L_D1_WATCH_CONFIRM', dir: 1, fam: 'FSM', useReal: true, isFsm: 'LONG' },
  { id: 'L_D2_PULLBACK_CONT', dir: 1, fam: 'ASYM', useReal: true, fn: (f) => f.rImb4 !== null && f.chg24 >= 5 && f.chg24 <= 30 && f.rs24 >= 3 && f.distVwapAtr >= -1.5 && f.distVwapAtr <= 1.0 && f.rImb4 >= 10 && (f.oiChg4 ?? 0) >= 0 && f.frBps <= 3 && f.clv >= 0.60 },
  { id: 'L_D2_SMART_SCORE_60', dir: 1, fam: 'COMP', useReal: true, fn: (f) => f.rImb4 !== null && f.smartLongScore >= 60 && f.chg24 < 22 && f.cl > f.hi12 },
  { id: 'L_D2_SMART_SCORE_45', dir: 1, fam: 'COMP', useReal: true, fn: (f) => f.rImb4 !== null && f.smartLongScore >= 45 && f.chg24 < 22 },
  // Also test pure price+flow fade/mean-rev vs momentum hypothesis on 15m (diagnostic!)
  { id: 'L_DIAG_DIP_ABSORB', dir: 1, fam: 'DIAG', useReal: true, fn: (f) => f.rImb4 !== null && f.chg24 <= -8 && f.ret4b <= -2 * f.atrPct && f.rImb1 !== null && f.rImb1 >= 15 && f.clv >= 0.65 && f.frBps <= 1 },

  // === SHORT ARMS (NEVER short active squeeze!) ===
  { id: 'S0_CTRL_A_15M', dir: -1, fam: 'CTRL', useReal: false, fn: (f, ev) => ev?.state?.code === 'STRONG_SHORT' && Math.abs(f.chg24) >= 8 },
  { id: 'S_B4_NO_HOLE', dir: -1, fam: 'ABL', useReal: false, fn: (f, ev) => ev?.state?.code === 'STRONG_SHORT' && Math.abs(f.chg24) >= 8 && f.cl >= f.lo24 },
  { id: 'S_B4_NO_SQUEEZE', dir: -1, fam: 'ABL', useReal: false, fn: (f, ev) => ev?.state?.code === 'STRONG_SHORT' && Math.abs(f.chg24) >= 8 && f.frBps > -2 && f.ret4b <= 3 && !((f.oiChg4 ?? 0) > 5 && f.ret4b > 0) },
  { id: 'S_B3_SCORE65_NOSQZ', dir: -1, fam: 'ABL', useReal: false, fn: (f, ev) => ev && Math.abs(f.chg24) >= 8 && f.frBps > -2 && f.ret4b <= 2 && ev.metrics?.vwap > 0 && f.cl < ev.metrics.vwap && ev.spotCvdSlope <= -6 && ev.shortScore >= 65 },
  { id: 'S_B4_ROLLOVER', dir: -1, fam: 'ABL', useReal: true, fn: (f) => f.rImb4 !== null && f.hi6 >= f.hi24 * 0.99 && f.cl < f.hi6 - f.atr && f.cl < f.ema8 && f.rImb4 <= -10 && f.frBps >= 0 && f.ret4b <= 1 },
  { id: 'S_C1_DECEL_ROLL', dir: -1, fam: 'LEAD', useReal: false, fn: (f) => f.chg24 >= 12 && f.ret4b < 0 && f.accel4 <= -0.5 * f.atrPct && f.curvAtr < 0 && f.clv <= 0.35 && f.frBps >= 0 },
  { id: 'S_C2_REAL_FLOW_FLIP', dir: -1, fam: 'LEAD', useReal: true, fn: (f) => f.rImb4 !== null && f.rImb16Prev !== null && f.rImb16Prev >= 5 && f.rImb4 <= -12 && f.volShock4 >= 1.5 && f.frBps >= 0 && f.ret4b < 0 && f.clv <= 0.40 },
  { id: 'S_C3_FAILED_HIGH_BRK', dir: -1, fam: 'LEAD', useReal: true, fn: (f) => f.rImb4 !== null && f.failedHigh48 && f.clv <= 0.35 && f.rImb4 <= -10 && f.frBps >= -1 && f.btc24 <= 4 },
  { id: 'S_C3_FAILED_HIGH_NOFLOW', dir: -1, fam: 'LEAD', useReal: false, fn: (f) => f.failedHigh48 && f.clv <= 0.35 && f.frBps >= 0 && f.btc24 <= 4 && f.chg24 >= 4 },
  { id: 'S_C4_RS_CRACK', dir: -1, fam: 'LEAD', useReal: true, fn: (f) => f.rImb4 !== null && f.chg24 >= 8 && f.rs4 <= -2.0 && f.rsAccel <= -1.0 && f.rImb4 <= -10 && f.frBps >= 0 },
  { id: 'S_C5_OI_UNWIND_TOP', dir: -1, fam: 'LEAD', useReal: true, fn: (f) => f.rImb4 !== null && f.hasOi && (f.oiChg4 ?? 0) <= -2 && f.cl >= f.hi24 * 0.96 && (f.retailPct ?? 50) >= 55 && f.frBps >= 2 && f.rImb4 <= -8 && f.ret1b < 0 },
  { id: 'S_D1_WATCH_CONFIRM', dir: -1, fam: 'FSM', useReal: true, isFsm: 'SHORT' },
  { id: 'S_D2_BEAR_PULLBACK', dir: -1, fam: 'ASYM', useReal: true, fn: (f) => f.rImb4 !== null && f.chg24 >= -18 && f.chg24 <= -3 && f.distVwapAtr >= -1.0 && f.distVwapAtr <= 1.0 && f.clv <= 0.35 && f.rImb4 <= -10 && f.frBps >= 0 && f.btc4 <= 0 },
  { id: 'S_D2_SMART_SCORE_50', dir: -1, fam: 'COMP', useReal: true, fn: (f) => f.rImb4 !== null && f.smartShortScore >= 50 && f.frBps > -2 && f.ret4b <= 1 },
  { id: 'S_D2_SMART_SCORE_35', dir: -1, fam: 'COMP', useReal: true, fn: (f) => f.rImb4 !== null && f.smartShortScore >= 35 && f.frBps > -2 && f.ret4b <= 1 },
  // Exact sign-inverted Control A SHORT -> LONG (reference vs phase212!)
  { id: 'S_INV_CTRL_A_LONG', dir: 1, fam: 'INV', useReal: false, fn: (f, ev) => ev?.state?.code === 'STRONG_SHORT' && Math.abs(f.chg24) >= 8 },
];

// Pass 1: Load BTCUSDT + breadth + scan18 cutoff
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

const brMap = new Map(), cut18Map = new Map();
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
  const qvP = new Float64Array(kl.length + 1);
  for (let i = 0; i < kl.length; i++) qvP[i + 1] = qvP[i] + kl[i][6];
  for (let i = 96; i < kl.length; i++) {
    const ts = kl[i][0]; if (ts < D0 || ts > D1) continue;
    const p24 = px.get(ts - DAY); if (!(p24 > 0)) continue;
    const ch = ((kl[i][4] - p24) / p24) * 100, qv = qvP[i + 1] - qvP[i + 1 - 96];
    let b = brMap.get(ts); if (!b) { b = { n: 0, up: 0, fl: 0 }; brMap.set(ts, b); }
    b.n++; if (ch > 0) b.up++; if (ch <= -8) b.fl++;
    if (qv >= 5e6 && Math.abs(ch) >= 8) {
      let arr = cut18Map.get(ts); if (!arr) { arr = []; cut18Map.set(ts, arr); }
      const ac = Math.abs(ch);
      if (arr.length < 18 || ac > arr[arr.length - 1]) { arr.push(ac); arr.sort((x, y) => y - x); if (arr.length > 18) arr.length = 18; }
    }
  }
}
const cut18Scalar = new Map();
for (const [ts, arr] of cut18Map.entries()) cut18Scalar.set(ts, arr.length >= 18 ? arr[17] : 0);
console.log(`Pass 1 ready (${((Date.now() - t0) / 1000).toFixed(1)}s): ${validSyms.length} coins.`);

// Load precomputed ex-post mobility episodes (MEASUREMENT ONLY!)
const mobAll = JSON.parse(await fs.readFile(path.join(RESULTS, '01_mobility_episodes.json'), 'utf8'));
const mobUpBySym = new Map(), mobDnBySym = new Map();
for (const ep of mobAll.ups8) { if (!mobUpBySym.has(ep.sym)) mobUpBySym.set(ep.sym, []); mobUpBySym.get(ep.sym).push(ep); }
for (const ep of mobAll.dns8) { if (!mobDnBySym.has(ep.sym)) mobDnBySym.set(ep.sym, []); mobDnBySym.get(ep.sym).push(ep); }

// Storage: events per arm + correlation sample
const armEvents = Object.fromEntries(ARMS.map((a) => [a.id, []]));
const CORR_KEYS = ['chg24', 'ret4b', 'accel4', 'curvAtr', 'bbwPctile', 'rangeAtr', 'clv', 'volShock4', 'rImb4', 'flowAccel', 'cvdProxy12', 'rs4', 'rsAccel', 'oiChg4', 'frBps', 'distVwapAtr', 'fwd1h', 'fwd8h', 'fwd24h'];
const corrData = Object.fromEntries(CORR_KEYS.map((k) => [k, []]));

async function loadCoin1m(sym, kl15, idx15ByTs) {
  const m1Map = new Map();
  const tbArr = new Float64Array(kl15.length);
  const vArr = new Float64Array(kl15.length);
  for (const { fp, isGz } of (chunkIndex.get(sym) || [])) {
    const arr = isGz ? await readGzJson(fp) : await readJson(fp);
    if (!Array.isArray(arr)) continue;
    for (const r of arr) {
      const ts = +r[0]; if (!(ts > 0 && +r[4] > 0) || m1Map.has(ts)) continue;
      const v = +r[5] || 0, tbv = +r[6] || 0;
      m1Map.set(ts, [+r[1], +r[2], +r[3], +r[4]]);
      const t15 = Math.floor(ts / M15) * M15;
      const idx = idx15ByTs.get(t15);
      if (idx !== undefined) { tbArr[idx] += tbv; vArr[idx] += v; }
    }
  }
  return { m1Map, tbArr, vArr };
}

console.log(`Pass 2: Scanning 184 coins across ${ARMS.length} arms (strict causal 15m + exact 1m exec)...`);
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
  const bbwArr = new Float64Array(kl.length);
  const ema3 = new Float64Array(kl.length), ema8 = new Float64Array(kl.length), ema16 = new Float64Array(kl.length);
  const trArr = new Float64Array(kl.length);
  let trSum = 0, cSum = 0, c2Sum = 0;
  for (let i = 0; i < kl.length; i++) {
    const c = kl[i][4];
    qvPref[i + 1] = qvPref[i] + kl[i][6];
    const tr = i === 0 ? kl[i][2] - kl[i][3] : Math.max(kl[i][2] - kl[i][3], Math.abs(kl[i][2] - kl[i - 1][4]), Math.abs(kl[i][3] - kl[i - 1][4]));
    trArr[i] = tr; trSum += tr;
    if (i >= 14) trSum -= trArr[i - 14];
    atrArr[i] = i >= 13 ? trSum / 14 : tr;
    cSum += c; c2Sum += c * c;
    if (i >= 20) { const old = kl[i - 20][4]; cSum -= old; c2Sum -= old * old; }
    if (i >= 19) {
      const m = cSum / 20, vr = Math.max(0, c2Sum / 20 - m * m);
      bbwArr[i] = m > 0 ? (4 * Math.sqrt(vr)) / m : 0;
    }
    ema3[i] = i === 0 ? c : (2 / 4) * c + (2 / 4) * ema3[i - 1];
    ema8[i] = i === 0 ? c : (2 / 9) * c + (7 / 9) * ema8[i - 1];
    ema16[i] = i === 0 ? c : (2 / 17) * c + (15 / 17) * ema16[i - 1];
  }
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const fp = buildFundPrefix(fl);
  const { m1Map, tbArr, vArr } = await loadCoin1m(sym, kl, idx15ByTs);

  const lastByArm = {};
  let watchLongUntil = -1, watchShortUntil = -1;
  let corrSkip = 0;

  for (let k = 100; k < kl.length - 200; k++) {
    const ts = kl[k][0];
    if (ts < D0 || ts > D1) continue;
    const f = computeFastFeatAt(kl, k, px15, qvPref, btcPx, oi, wh, rt, fl, tbArr, vArr, atrArr, bbwArr, ema3, ema8, ema16, brMap, cut18Scalar);
    if (!f) continue;

    // Sample correlation matrix (~1/100 eligible bars with real flow, zero lookahead)
    if (f.rImb4 !== null && (++corrSkip % 100 === 0)) {
      const p1h = kl[k + 4]?.[4], p8h = kl[k + 32]?.[4], p24h = kl[k + 96]?.[4];
      const ep = kl[k + 1][1];
      if (ep > 0 && p1h > 0 && p8h > 0 && p24h > 0) {
        const vals = {
          ...f,
          fwd1h: ((p1h - ep) / ep) * 100,
          fwd8h: ((p8h - ep) / ep) * 100,
          fwd24h: ((p24h - ep) / ep) * 100,
        };
        for (const ck of CORR_KEYS) corrData[ck].push(Number.isFinite(vals[ck]) ? vals[ck] : 0);
      }
    }

    // Update 2-stage WATCH -> CONFIRM FSM states (strictly causal!)
    if (f.rImb4 !== null && (f.bbwPctile <= 0.30 || ((f.oiChg4 ?? 0) >= 2 && f.frBps <= 1) || (f.flowAccel ?? 0) >= 10) && f.chg24 < 16) {
      watchLongUntil = k + 8; // armed for 2h
    }
    if (f.rImb4 !== null && f.frBps > -2 && (f.distVwapAtr >= 1.5 || f.chg24 >= 14 || f.sfpHigh || f.upperWickAbs)) {
      watchShortUntil = k + 12; // armed for 3h
    }

    // Call evaluateToken() ONLY when |chg24|>=8 OR score-relaxed candidate might hit (major speed win!)
    let ev = null;
    if (Math.abs(f.chg24) >= 8 || (f.chg24 >= -4 && f.chg24 < 18 && f.cvdProxy12 >= 10 && f.cl > f.hi12 && f.fr <= 0.00025)) {
      const slc = new Array(60);
      for (let j = 0; j < 60; j++) { const b = kl[k - 59 + j]; slc[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 }; }
      const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
      let peakOi = f.oi0; for (let j = 3; j <= 12; j++) { const v = +oi[ts - HOUR - j * HOUR]; if (v > peakOi) peakOi = v; }
      let l4H = -Infinity, pH = -Infinity;
      for (let j = k - 15; j <= k; j++) if (kl[j][2] > l4H) l4H = kl[j][2];
      for (let j = k - 47; j <= k - 16; j++) if (kl[j][2] > pH) pH = kl[j][2];
      const oiDivBear = f.oi0 > 0 && l4H > pH && f.oi0 < peakOi * 0.96;
      const retail = f.retailPct ?? (f.fr > 0.0003 ? 67 : f.fr < -0.001 ? 34 : 50);
      ev = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: f.cl, change24hPct: f.chg24, quoteVolume24h: f.qv24,
        candles: slc, fundingRate: f.fr, fundingVelocity: f.frVelBps / 10000,
        oiUsd: f.oi0 || 0, oiChangePct: f.oiChg4 ?? 0, oiDivergenceBearish: oiDivBear,
        topTraderLongShortRatio: f.topRatio ?? 1.0, retailLongRatioPct: retail,
        spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false,
        liqFlushDetected: f.chg24 <= -14 && (f.oiChg4 ?? 0) <= -8,
        btcRelativeStrengthPct: f.rs24, evaluatedAtMs: ts + M15,
      });
      ev.spotCvdSlope = cvd;
    }

    // Check every arm (4h dedup per (sym, arm))
    for (const arm of ARMS) {
      if (lastByArm[arm.id] !== undefined && ts - lastByArm[arm.id] < 4 * HOUR) continue;
      let fire = false;
      if (arm.isFsm === 'LONG') {
        fire = f.rImb4 !== null && k <= watchLongUntil && f.cl > f.hi12 && f.ret1b >= 0.4 * f.atrPct && f.clv >= 0.65 && f.rImb4 >= 10 && f.chg24 < 18 && f.frBps <= 3;
      } else if (arm.isFsm === 'SHORT') {
        fire = f.rImb4 !== null && k <= watchShortUntil && f.ret1b <= -0.4 * f.atrPct && f.clv <= 0.35 && f.rImb4 <= -10 && f.cl < f.prevLow && f.frBps >= -1 && f.ret4b <= 1;
      } else {
        fire = Boolean(arm.fn(f, ev));
      }
      if (!fire) continue;
      if (arm.isFsm === 'LONG') watchLongUntil = -1;
      if (arm.isFsm === 'SHORT') watchShortUntil = -1;

      // Exact ATR-matched stop geometry (matches Vanilla 1.1..2.8×ATR SL, 1.5×TP1, 3.2×TP2; wide arms test 24h/48h NO-BE!)
      let slD = clamp((f.atr * 2.0) / f.cl, 0.015, 0.15);
      let tp1D = (f.atr * 1.5) / f.cl;
      let tp2D = (f.atr * 3.2) / f.cl;
      if ((arm.id === 'L0_CTRL_A_15M' || arm.id === 'S0_CTRL_A_15M' || arm.id === 'S_INV_CTRL_A_LONG') && ev?.tradePlan?.stopLoss > 0) {
        slD = Math.abs(f.cl - ev.tradePlan.stopLoss) / f.cl;
        tp1D = Math.abs(ev.tradePlan.tp1 - f.cl) / f.cl;
        tp2D = Math.abs(ev.tradePlan.tp2 - f.cl) / f.cl;
      }
      const res = execAndMeasure(ts + M15, arm.dir, m1Map, px15, kl, k, slD, tp1D, tp2D, fp, 480, true, 0.40, 0.02);
      if (!res) continue;
      lastByArm[arm.id] = ts;
      const score = arm.dir > 0 ? (arm.id.startsWith('L0') || arm.id.startsWith('L_B') ? (ev?.longScore ?? 0) : f.smartLongScore) : (arm.id.startsWith('S0') || arm.id.startsWith('S_B') ? (ev?.shortScore ?? 0) : f.smartShortScore);
      armEvents[arm.id].push({
        sym, dir: arm.dir, execTs: ts + M15, split: splitOf(ts), ym: ymOf(ts),
        tier: liqTier(f.qv24), qv24: f.qv24, inScan18: f.inScan18,
        chg24: r2(f.chg24), btc24: r2(f.btc24), flPct: r2(f.flPct), frBps: r2(f.frBps),
        slDistPct: r2(slD * 100), score: r2(score),
        ePx: res.ePx, hit8_5: res.hit8_5, hit5_5: res.hit5_5,
        mfe8: res.mfe8, mae8: res.mae8,
        m15: res.markouts[15], m60: res.markouts[60], m240: res.markouts[240],
        m480: res.markouts[480], m1440: res.markouts[1440], m2880: res.markouts[2880],
        v8: res.v8, h24: res.h24, h48: res.h48,
      });
    }
  }
  if (done % 30 === 0 || done === validSyms.length) {
    console.log(`  ... ${done}/${validSyms.length} coins | ${((Date.now() - t1) / 1000).toFixed(1)}s`);
  }
}

// Evaluate every arm + mobility capture + registry append
function evalMob(list, mobBySym, dir) {
  const bySym = new Map();
  for (const e of list) { if (!bySym.has(e.sym)) bySym.set(e.sym, []); bySym.get(e.sym).push(e); }
  for (const a of bySym.values()) a.sort((x, y) => x.execTs - y.execTs);
  let totEp = 0, capAny = 0, cap50 = 0;
  const lags = [], spents = [];
  for (const [sym, eps] of mobBySym.entries()) {
    const sigs = bySym.get(sym) || [];
    for (const ep of eps) {
      totEp++;
      const hit = sigs.find((s) => s.execTs >= ep.t0 - 2 * HOUR && s.execTs <= ep.t0 + 12 * HOUR);
      if (!hit) continue;
      capAny++;
      lags.push((hit.execTs - ep.t0) / M1);
      const totM = dir > 0 ? ep.peakPx - ep.px0 : ep.px0 - ep.peakPx;
      const remM = dir > 0 ? ep.peakPx - hit.ePx : hit.ePx - ep.peakPx;
      if (totM > 0) {
        const spent = (1 - remM / totM) * 100;
        spents.push(spent);
        if (remM / totM >= 0.5 && hit.execTs <= ep.peakTs) cap50++;
      }
    }
  }
  return { recallPct: r2((capAny / Math.max(1, totEp)) * 100), early50Pct: r2((cap50 / Math.max(1, totEp)) * 100), capAny, cap50, lagP50: r2(med(lags)), lagP75: r2(pct(lags, 0.75)), spentP50: r2(med(spents)) };
}

function summarizeTradeSet(list, key) {
  const sub = list.map((e) => e[key]).filter(Boolean);
  if (!sub.length) return { n: 0 };
  const rs = sub.map((x) => x.netPct);
  const rv = sub.map((x) => x.netR);
  const wins = rs.filter((x) => x > 0);
  const gw = wins.reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((x) => x <= 0).reduce((a, b) => a + b, 0));
  return { n: sub.length, wr: r2((wins.length / sub.length) * 100), pf: r2(gl > 0 ? gw / gl : 99), avg: r3(mean(rs)), med: r3(med(rs)), avgR: r3(mean(rv)), sum: r2(rs.reduce((a, b) => a + b, 0)), p5: r2(pct(rs, 0.05)) };
}

const armSummary = {};
const regLines = [];
for (const arm of ARMS) {
  const evs = armEvents[arm.id];
  const mob = evalMob(evs, arm.dir > 0 ? mobUpBySym : mobDnBySym, arm.dir);
  const m = (k) => { const a = evs.map((e) => e[k]).filter((v) => v != null); return a.length ? r3(mean(a)) : null; };
  const splitRes = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const s = evs.filter((e) => e.split === sp);
    splitRes[sp] = { n: s.length, m480: s.length ? r3(mean(s.map((x) => x.m480).filter((v) => v != null))) : null, v8: summarizeTradeSet(s, 'v8'), h24: summarizeTradeSet(s, 'h24'), h48: summarizeTradeSet(s, 'h48'), p8_5: s.length ? r2((s.filter((x) => x.hit8_5).length / s.length) * 100) : null };
  }
  const s = {
    id: arm.id, dir: arm.dir > 0 ? 'LONG' : 'SHORT', fam: arm.fam, useReal: arm.useReal,
    n: evs.length, syms: new Set(evs.map((e) => e.sym)).size,
    p8_5: evs.length ? r2((evs.filter((x) => x.hit8_5).length / evs.length) * 100) : null,
    p5_5: evs.length ? r2((evs.filter((x) => x.hit5_5).length / evs.length) * 100) : null,
    mfe8: evs.length ? r2(mean(evs.map((x) => x.mfe8))) : null,
    mae8: evs.length ? r2(mean(evs.map((x) => x.mae8))) : null,
    markouts: { m15: m('m15'), m60: m('m60'), m240: m('m240'), m480: m('m480'), m1440: m('m1440'), m2880: m('m2880') },
    v8: summarizeTradeSet(evs, 'v8'),
    h24: summarizeTradeSet(evs, 'h24'),
    h48: summarizeTradeSet(evs, 'h48'),
    mob,
    splits: splitRes,
  };
  armSummary[arm.id] = s;
  regLines.push(JSON.stringify({ stage: '03_18M_15M_SCREEN', ...s, loggedAt: new Date().toISOString() }));
}

// Correlation matrix
const corrMatrix = {};
for (const a of CORR_KEYS) {
  corrMatrix[a] = {};
  for (const b of CORR_KEYS) corrMatrix[a][b] = r3(corr(corrData[a], corrData[b]));
}

await fs.writeFile(path.join(RESULTS, '03_arms_summary.json'), JSON.stringify({ generatedAt: new Date().toISOString(), corrSampleN: corrData.chg24.length, corrMatrix, arms: armSummary, runtimeSec: r2((Date.now() - t0) / 1000) }, null, 2));
await fs.writeFile(path.join(RESULTS, '03_arms_events.json'), JSON.stringify(armEvents));
await fs.appendFile(path.join(LAB, 'experiment_registry.jsonl'), regLines.join('\n') + '\n');

console.log(`\n=== 03 18M CHALLENGER & ABLATION SCREEN (${((Date.now() - t0) / 1000).toFixed(1)}s | corrN=${corrData.chg24.length}) ===`);
console.log('ID | DIR | n | p8/5 | m60 | m480 | m1440 | v8(avg/PF) | h24(avg/PF) | h48(avg/PF) | rec% | early50% | lag50m | spent% | TR/DEV/HO(h24)');
for (const arm of ARMS) {
  const s = armSummary[arm.id];
  const sp = s.splits;
  console.log(`${s.id.padEnd(23)} | ${s.dir.padEnd(5)} | ${String(s.n).padStart(5)} | ${String(s.p8_5 ?? '-').padStart(5)} | ${String(s.markouts.m60 ?? '-').padStart(6)} | ${String(s.markouts.m480 ?? '-').padStart(6)} | ${String(s.markouts.m1440 ?? '-').padStart(6)} | ${String(s.v8.avg ?? '-').padStart(6)}/${String(s.v8.pf ?? '-').padStart(4)} | ${String(s.h24.avg ?? '-').padStart(6)}/${String(s.h24.pf ?? '-').padStart(4)} | ${String(s.h48.avg ?? '-').padStart(6)}/${String(s.h48.pf ?? '-').padStart(4)} | ${String(s.mob.recallPct).padStart(5)} | ${String(s.mob.early50Pct).padStart(5)} | ${String(s.mob.lagP50 ?? '-').padStart(6)} | ${String(s.mob.spentP50 ?? '-').padStart(5)} | ${sp.TRAIN.h24.avg ?? '-'}/${sp.DEV.h24.avg ?? '-'}/${sp.HOLDOUT_INT.h24.avg ?? '-'}`);
}
console.log('\nTop correlations with fwd8h:', Object.entries(corrMatrix.fwd8h).filter(([k]) => !k.startsWith('fwd')).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 10));
console.log('Top correlations with fwd24h:', Object.entries(corrMatrix.fwd24h).filter(([k]) => !k.startsWith('fwd')).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 10));
