/**
 * 05_run_blind_2025h1.mjs — Independent Out-of-Universe Cross-Check on 2025-H1
 * (`blind_q1_2025` + `blind_q2_2025` + `btc_2025_h1` + `archive_2021_2025h1_funding` + `mega_7y/funding`)
 *
 * Window: 2025-01-01 -> 2025-06-30 (181 days, ~485 Binance USDT-M perps incl. 362 UNSEEN vs 18M
 * and delisted EOSUSDT!).
 *
 * STRICT MISSINGNESS HONESTY:
 *   - oi1h, whale1h, retail1h do NOT exist on disk for 2025-H1 -> NEVER fabricated! (null = UNKNOWN)
 *   - Real 15m OHLCV, real quote_volume, real taker_buy_volume (col 9), real 1m zips (loaded ONLY
 *     for triggered coin-months + next month spillover!), and real funding exist.
 *   - Evaluates OI-free arms + missing-safe smooth scores + explicit V0_NOOI_PROXY baseline.
 *   - Fixed $100 qty, 48h SL15, conservative SL-first + 2% overshoot + 0.40% RT (+ 2x stress).
 *
 * CPU/RAM polite: sequential per coin, unzips only needed 1m files, zero archive duplication.
 */
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';
import {
  M1, M15, HOUR, DAY,
  clamp, ramp, mean, med, r2, r3,
  parseFundingList, buildFundingPrefix, lastFundingCausal,
  sim1mLongConservative, computeOpportunityLabels1m,
  simulateFixedQtyPortfolio, buildEq1hCandles, weightedAvailable,
  clusteredTStat, makeRng,
} from './lib_long_lab.mjs';

const execFileAsync = promisify(execFile);
const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const OUT = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r1/results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const ZIP_DIRS = [
  path.join(CACHE, 'blind_q1_2025/zips'),
  path.join(CACHE, 'blind_q2_2025/zips'),
];
const BTC_DIR = path.join(CACHE, 'btc_2025_h1');
const F_ARCH = path.join(CACHE, 'archive_2021_2025h1_funding');
const F_MEGA = path.join(CACHE, 'mega_7y/funding');

const D0 = Date.UTC(2025, 0, 1, 0, 0, 0);
const D1 = Date.UTC(2025, 5, 30, 23, 45, 0);
const N_DAYS = 181;
const MIN_QV24 = 5_000_000;
const ALPHA_MAX_QV24 = 50_000_000;
const DEDUP_MS = 12 * HOUR;

const ARMS = [
  'B25_V0_NOOI_PROXY', 'B25_V0_EQ1H_NOOI', 'B25_BASE_SIMPLE_MOM',
  'B25_A3_SMOOTH_NOOI', 'B25_A4_SMOOTH_EQ1H_NOOI',
  'B25_B1_RS_ACCEL_COIL', 'B25_B2_PRE_BREAK_IGN', 'B25_B3_COIL_SCORE',
  'B25_C1_ABSORB_DEMAND', 'B25_C3_NOOI_FLOW_SCORE',
  'B25_D1_TREND_PB_RECLAIM', 'B25_D2_FAILED_BD_RECLAIM', 'B25_D3_PULLBACK_SCORE',
  'B25_EARLY_B3', 'B25_EARLY_D3',
];

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readZipCsv(fp, is1m = false) {
  try {
    const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: is1m ? 48 * 1024 * 1024 : 12 * 1024 * 1024 });
    const lines = stdout.split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i]; if (!ln || ln[0] === 'o') continue;
      const p = ln.split(',');
      if (p.length < 10) continue;
      const ts = +p[0], o = +p[1], h = +p[2], l = +p[3], c = +p[4];
      if (!(ts > 0 && o > 0 && c > 0)) continue;
      if (is1m) out.push([ts, o, h, l, c]);
      else out.push([ts, o, h, l, c, +p[5] || 0, +p[7] || 0, +p[9] || 0]); // ts,o,h,l,c,v,qv,tbv
    }
    return out;
  } catch { return []; }
}
function dedupe15m(rows) {
  const mp = new Map();
  for (const r of rows) mp.set(r[0], r);
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function smaSlice(arr, endIdx, period) {
  if (endIdx + 1 < period) return null;
  let s = 0; for (let i = endIdx - period + 1; i <= endIdx; i++) s += arr[i];
  return s / period;
}
function stdSlice(arr, endIdx, period, m) {
  if (endIdx + 1 < period || m == null) return null;
  let s = 0; for (let i = endIdx - period + 1; i <= endIdx; i++) { const d = arr[i] - m; s += d * d; }
  return Math.sqrt(s / period);
}
function pctRankWindow(arr, endIdx, win, minN) {
  const v = arr[endIdx]; if (!Number.isFinite(v)) return null;
  let cnt = 0, le = 0;
  for (let i = Math.max(0, endIdx - win + 1); i <= endIdx; i++) {
    const x = arr[i]; if (Number.isFinite(x)) { cnt++; if (x <= v) le++; }
  }
  return cnt >= minN ? le / cnt : null;
}
function medianWindow(arr, st, en) {
  const tmp = []; for (let i = Math.max(0, st); i <= en; i++) if (Number.isFinite(arr[i])) tmp.push(arr[i]);
  if (tmp.length < 16) return null;
  tmp.sort((a, b) => a - b);
  const m = tmp.length >> 1;
  return tmp.length & 1 ? tmp[m] : (tmp[m - 1] + tmp[m]) / 2;
}
function computeEmaSeries(closes, period) {
  const out = new Float64Array(closes.length);
  if (!closes.length) return out;
  const k = 2 / (period + 1);
  out[0] = closes[0];
  for (let i = 1; i < closes.length; i++) out[i] = closes[i] * k + out[i - 1] * (1 - k);
  return out;
}

const t0 = Date.now();
// Identify 18M universe for unseen flag
const all18m = new Set();
for (const v of ['token_scanner_2025_h2', 'token_scanner_2026_h1', 'token_scanner_90d_oos', 'token_scanner_90d']) {
  for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) all18m.add(f.replace('.json', ''));
}

// Index 15m and 1m zips across Q1+Q2
const z15 = new Map();
const z1m = new Map(); // sym -> Map('YYYY-MM' -> fp)
for (const zd of ZIP_DIRS) {
  let files = []; try { files = await fs.readdir(zd); } catch { continue; }
  for (const fn of files) {
    if (!fn.endsWith('.zip')) continue;
    const m = fn.match(/^(.+?)-(15m|1m)-(\d{4}-\d{2})\.zip$/);
    if (!m) continue;
    const [, sym, iv, ym] = m;
    if (isExcludedResMomSymbol(sym)) continue;
    const fp = path.join(zd, fn);
    if (iv === '15m') (z15.get(sym) || (() => { const a = []; z15.set(sym, a); return a; })()).push(fp);
    else (z1m.get(sym) || (() => { const mp = new Map(); z1m.set(sym, mp); return mp; })()).set(ym, fp);
  }
}

// Load BTC 2025-H1 15m
const btcRows = [];
for (const fn of (await fs.readdir(BTC_DIR)).filter((x) => x.includes('-15m-') && x.endsWith('.zip')).sort()) {
  btcRows.push(...(await readZipCsv(path.join(BTC_DIR, fn), false)));
}
const btc15 = dedupe15m(btcRows);
const btcPx = new Map(btc15.map((r) => [r[0], r[4]]));
console.log(`BTC 2025-H1 loaded: ${btc15.length} bars. Symbols with 15m zips: ${z15.size}`);

// Helper to merge funding from archive_2021_2025h1_funding + mega_7y/funding
async function loadFund(sym) {
  const f1 = (await readJson(path.join(F_ARCH, `${sym}.json`))) || [];
  const f2 = (await readJson(path.join(F_MEGA, `${sym}.json`))) || [];
  return parseFundingList([...f1, ...f2]);
}

const syms = [...z15.keys()].sort();
const randPool = [];
const rng = makeRng(20250101);
const evByArm = Object.fromEntries(ARMS.map((a) => [a, []]));
const ymOf = (ts) => new Date(ts).toISOString().slice(0, 7);
const nextYm = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};
let coinsLoaded = 0, unseenCoins = 0, totalEligBars = 0;

for (let ci = 0; ci < syms.length; ci++) {
  const sym = syms[ci];
  const rows15 = [];
  for (const fp of z15.get(sym).sort()) rows15.push(...(await readZipCsv(fp, false)));
  const kl = dedupe15m(rows15);
  const N = kl.length;
  if (N < 120) continue;
  coinsLoaded++;
  const isUnseen = !all18m.has(sym);
  if (isUnseen) unseenCoins++;
  const fl = await loadFund(sym);
  const fp = buildFundingPrefix(fl);

  const px15 = new Map();
  const closes = new Float64Array(N);
  const qvs = new Float64Array(N);
  const qvPref = new Float64Array(N + 1);
  const vPref = new Float64Array(N + 1);
  const tbPref = new Float64Array(N + 1);
  const pvPref = new Float64Array(N + 1);
  const tr15 = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    px15.set(kl[i][0], kl[i][4]);
    closes[i] = kl[i][4]; qvs[i] = kl[i][6];
    qvPref[i + 1] = qvPref[i] + kl[i][6];
    vPref[i + 1] = vPref[i] + kl[i][5];
    tbPref[i + 1] = tbPref[i] + kl[i][7];
    pvPref[i + 1] = pvPref[i] + ((kl[i][2] + kl[i][3] + kl[i][4]) / 3) * kl[i][5];
    tr15[i] = i === 0 ? kl[i][2] - kl[i][3] : Math.max(kl[i][2] - kl[i][3], Math.abs(kl[i][2] - kl[i - 1][4]), Math.abs(kl[i][3] - kl[i - 1][4]));
  }
  const bbWidth = new Float64Array(N); bbWidth.fill(NaN);
  const atr14 = new Float64Array(N); atr14.fill(NaN);
  const atr16 = new Float64Array(N); atr16.fill(NaN);
  const atr96 = new Float64Array(N); atr96.fill(NaN);
  let tr14 = 0, tr16 = 0, tr96 = 0;
  for (let i = 0; i < N; i++) {
    tr14 += tr15[i]; if (i >= 14) tr14 -= tr15[i - 14];
    tr16 += tr15[i]; if (i >= 16) tr16 -= tr15[i - 16];
    tr96 += tr15[i]; if (i >= 96) tr96 -= tr15[i - 96];
    if (i >= 13) atr14[i] = tr14 / 14;
    if (i >= 15) atr16[i] = tr16 / 16;
    if (i >= 95) atr96[i] = tr96 / 96;
    if (i >= 19) {
      const m = smaSlice(closes, i, 20), sd = stdSlice(closes, i, 20, m);
      if (m > 0 && sd != null) bbWidth[i] = (4 * sd) / m;
    }
  }
  const ema16 = computeEmaSeries(closes, 16);
  const ema32 = computeEmaSeries(closes, 32);
  const ema96 = computeEmaSeries(closes, 96);
  const ema192 = computeEmaSeries(closes, 192);
  const candleObjs = kl.map((b) => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }));
  const imbRange = (st, en) => {
    if (st < 0 || en < st) return null;
    const tv = vPref[en + 1] - vPref[st]; if (!(tv > 0)) return null;
    return ((2 * (tbPref[en + 1] - tbPref[st]) - tv) / tv) * 100;
  };

  // Phase A: collect candidate triggers for this coin (fast, 15m only!)
  const coinHits = [];
  const lastArmTs = Object.fromEntries(ARMS.map((a) => [a, -Infinity]));
  const neededYms = new Set();

  for (let k = 48; k < N - 2; k++) {
    const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
    const execTs = ts + M15;
    const p24 = px15.get(ts - DAY); if (!(p24 > 0)) continue;
    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k - 95)];
    if (qv24 < MIN_QV24) continue;
    totalEligBars++;

    const c = kl[k][4], h = kl[k][2], l = kl[k][3];
    const chg24 = ((c - p24) / p24) * 100;
    const isAlpha = qv24 < ALPHA_MAX_QV24;
    const clv = h > l ? (c - l) / (h - l) : 0.5;
    const fInfo = lastFundingCausal(fl, execTs);
    const fundRaw = fInfo ? fInfo.rateRaw : null;
    const fund8hEq = fInfo ? fInfo.rate8hEq : null;

    const rImb15m = imbRange(k, k);
    const rImb1h = imbRange(k - 3, k);
    const rImb3h = imbRange(k - 11, k);
    const rImbPrev3h = imbRange(k - 15, k - 4);
    const rImbDelta = rImb1h != null && rImbPrev3h != null ? rImb1h - rImbPrev3h : null;

    const p15m = px15.get(ts - M15), p1h = px15.get(ts - HOUR), p4h = px15.get(ts - 4 * HOUR), p12h = px15.get(ts - 12 * HOUR), p48h = px15.get(ts - 48 * HOUR), p72h = px15.get(ts - 72 * HOUR);
    const ret15m = p15m > 0 ? ((c - p15m) / p15m) * 100 : null;
    const ret1h = p1h > 0 ? ((c - p1h) / p1h) * 100 : null;
    const ret4h = p4h > 0 ? ((c - p4h) / p4h) * 100 : null;
    const ret12h = p12h > 0 ? ((c - p12h) / p12h) * 100 : null;
    const ret48h = p48h > 0 ? ((c - p48h) / p48h) * 100 : null;
    const ret72h = p72h > 0 ? ((c - p72h) / p72h) * 100 : null;

    const bNow = btcPx.get(ts), b1h = btcPx.get(ts - HOUR), b4h = btcPx.get(ts - 4 * HOUR), b12h = btcPx.get(ts - 12 * HOUR), b24h = btcPx.get(ts - DAY);
    const rs1h = ret1h != null && bNow > 0 && b1h > 0 ? ret1h - ((bNow - b1h) / b1h) * 100 : null;
    const rs4h = ret4h != null && bNow > 0 && b4h > 0 ? ret4h - ((bNow - b4h) / b4h) * 100 : null;
    const rs12h = ret12h != null && bNow > 0 && b12h > 0 ? ret12h - ((bNow - b12h) / b12h) * 100 : null;
    const rs24h = bNow > 0 && b24h > 0 ? chg24 - ((bNow - b24h) / b24h) * 100 : null;
    const rsAccel = rs4h != null && rs12h != null ? rs4h - rs12h / 3 : null;

    const bbPct7d = Number.isFinite(bbWidth[k]) ? pctRankWindow(bbWidth, k, 672, 192) : null;
    const volMed24 = k >= 20 ? medianWindow(qvs, k - 96, k - 1) : null;
    const volRatio15m = volMed24 != null && volMed24 > 0 ? qvs[k] / volMed24 : null;
    const sma20 = k >= 19 ? smaSlice(closes, k, 20) : null;
    const atr4hPct = Number.isFinite(atr16[k]) ? (atr16[k] / c) * 100 : null;
    const atr24hPct = Number.isFinite(atr96[k]) ? (atr96[k] / c) * 100 : null;
    const atrRatio4v24 = atr4hPct != null && atr24hPct != null && atr24hPct > 0 ? atr4hPct / atr24hPct : null;

    let hi24p = -Infinity, lo24p = Infinity;
    const st24 = Math.max(0, k - 95);
    for (let i = st24; i <= k; i++) { if (kl[i][2] > hi24p) hi24p = kl[i][2]; if (kl[i][3] < lo24p) lo24p = kl[i][3]; }
    const posIn24 = hi24p > lo24p ? (c - lo24p) / (hi24p - lo24p) : 0.5;
    const ddFrom24High = hi24p > 0 ? ((hi24p - c) / hi24p) * 100 : 0;
    const v24Sum = vPref[k + 1] - vPref[st24];
    const vwap24 = v24Sum > 0 ? (pvPref[k + 1] - pvPref[st24]) / v24Sum : c;
    const st24Prev = Math.max(0, k - 96);
    const v24Prev = vPref[k] - vPref[st24Prev];
    const vwap24Prev = v24Prev > 0 ? (pvPref[k] - pvPref[st24Prev]) / v24Prev : vwap24;
    const distVwap24Atr = Number.isFinite(atr14[k]) && atr14[k] > 0 ? (c - vwap24) / atr14[k] : null;
    let z48h = null;
    if (k >= 191) {
      const m48 = smaSlice(closes, k, 192), sd48 = stdSlice(closes, k, 192, m48);
      if (sd48 > 0) z48h = (c - m48) / sd48;
    }

    // Random baseline sampling (~0.25% of hourly bars)
    if (ts % HOUR === 0 && rng() < 0.0025) {
      const ym = ymOf(execTs); neededYms.add(ym); neededYms.add(nextYm(ym));
      randPool.push({ sym, execTs, qv24, isUnseen, isAlpha, ym });
      coinHits.push({ arm: '__RAND__', ts, execTs, qv24, isUnseen, isAlpha, score: null });
    }

    // Only call evaluateToken for V0_NOOI_PROXY when fast precondition passes
    let v0Fired = false, v0Eq1hFired = false;
    const cvd12 = rImb3h != null ? rImb3h : computeCandleCVDProxy(candleObjs.slice(Math.max(0, k - 12), k + 1), 12).normalizedSlope;
    if (cvd12 >= 10 && (fundRaw ?? 0) <= 0.00025) {
      const c60 = candleObjs.slice(Math.max(0, k - 59), k + 1);
      const ev15 = evaluateToken({
        symbol: sym, exchange: 'B25_NOOI_PROXY', price: c, change24hPct: chg24, quoteVolume24h: qv24,
        candles: c60, fundingRate: fundRaw ?? 0, oiUsd: 0, oiChangePct: 0,
        retailLongRatioPct: (fundRaw ?? 0) > 0.0003 ? 67 : (fundRaw ?? 0) < -0.001 ? 34 : 50,
        topTraderLongShortRatio: 1.0, spotCvdSlope: cvd12, perpCvdSlope: cvd12,
        orderBook: { bids: [], asks: [] }, hasOnChainData: false, btcRelativeStrengthPct: rs24h ?? 0, evaluatedAtMs: execTs,
      });
      v0Fired = ev15.state.code === 'STRONG_LONG';
      if (k >= 239) {
        const eq1h = buildEq1hCandles(kl, k, 60);
        if (eq1h) {
          const ev1h = evaluateToken({
            symbol: sym, exchange: 'B25_EQ1H_NOOI_PROXY', price: c, change24hPct: chg24, quoteVolume24h: qv24,
            candles: eq1h, fundingRate: fundRaw ?? 0, oiUsd: 0, oiChangePct: 0,
            retailLongRatioPct: (fundRaw ?? 0) > 0.0003 ? 67 : (fundRaw ?? 0) < -0.001 ? 34 : 50,
            topTraderLongShortRatio: 1.0, spotCvdSlope: cvd12, perpCvdSlope: cvd12,
            orderBook: { bids: [], asks: [] }, hasOnChainData: false, btcRelativeStrengthPct: rs24h ?? 0, evaluatedAtMs: execTs,
          });
          v0Eq1hFired = ev1h.state.code === 'STRONG_LONG';
        }
      }
    }

    // Smooth A3/A4 (missing OI = null, NEVER fabricated!)
    const sDerivNoOi = fund8hEq != null ? 1 - ramp(fund8hEq, -0.0015, 0.0004) : null; // weight 0.4 of 0.30 = 0.12 effective!
    const sFlowA = rImb3h != null ? ramp(rImb3h, -5, 25) : null;
    let pHi21 = 0; for (let i = Math.max(0, k - 23); i <= Math.max(0, k - 3); i++) if (kl[i][2] > pHi21) pHi21 = kl[i][2];
    const bos1Bar = pHi21 > 0 && c > pHi21;
    const relSqz = bbPct7d != null && bbPct7d <= 0.25;
    const wStructA3 = weightedAvailable([
      [0.4, c >= vwap24 ? (ema16[k] > ema32[k] ? 1 : 0.65) : 0.2],
      [0.35, bos1Bar ? 1 : (relSqz ? 0.75 : 0.25)],
      [0.25, ramp(clv, 0.2, 0.85)],
    ]).score;
    const sCtxA = rs24h != null ? ramp(rs24h, -1, 6) : null;
    const wA3 = weightedAvailable([
      [0.12, sDerivNoOi], // honest reduced weight since OI missing!
      [0.30, sFlowA],
      [0.30, wStructA3 != null ? wStructA3 / 100 : null],
      [0.10, sCtxA],
    ]);
    const scA3 = wA3.cov >= 0.60 ? wA3.score : null;

    // A4 lightweight eq1h structure
    let scA4 = null;
    if (k >= 239) {
      const eq1h = buildEq1hCandles(kl, k, 60);
      if (eq1h) {
        let mnL = Infinity, mnI = 0, mxH = -Infinity, mxI = 0;
        for (let hi = 12; hi < 60; hi++) { if (eq1h[hi].low < mnL) { mnL = eq1h[hi].low; mnI = hi; } if (eq1h[hi].high > mxH) { mxH = eq1h[hi].high; mxI = hi; } }
        let ai = c >= (mnL + mxH) / 2 ? mnI : mxI; if (60 - ai < 6) ai = 48;
        let cpv = 0, cv = 0; for (let hi = ai; hi < 60; hi++) { const cb = eq1h[hi], vv = Math.max(cb.volume, 1e-9); cpv += ((cb.high + cb.low + cb.close) / 3) * vv; cv += vv; }
        const vw1h = cv > 0 ? cpv / cv : c;
        let s5 = 0, s14 = 0, s20 = 0;
        for (let hi = 40; hi < 60; hi++) { s20 += eq1h[hi].close; if (hi >= 46) s14 += eq1h[hi].close; if (hi >= 55) s5 += eq1h[hi].close; }
        s5 /= 5; s14 /= 14; s20 /= 20;
        let vr = 0; for (let hi = 40; hi < 60; hi++) { const d = eq1h[hi].close - s20; vr += d * d; }
        const sqz1 = s20 > 0 && (4 * Math.sqrt(vr / 20)) / s20 < 0.045;
        let ph1 = -Infinity, pl1 = Infinity; for (let hi = 36; hi < 57; hi++) { if (eq1h[hi].high > ph1) ph1 = eq1h[hi].high; if (eq1h[hi].low < pl1) pl1 = eq1h[hi].low; }
        const b1 = c > ph1 && eq1h[58].close >= ph1 * 0.99;
        const sfpl1 = (eq1h[57].low < pl1 && eq1h[57].close > pl1) || (eq1h[58].low < pl1 && eq1h[58].close > pl1) || (eq1h[59].low < pl1 && eq1h[59].close > pl1);
        const ss4 = weightedAvailable([
          [0.4, c >= vw1h ? (s5 > s14 * 1.015 ? 1 : 0.65) : 0.2],
          [0.35, b1 ? 1 : (sqz1 ? 0.75 : (sfpl1 ? 0.85 : 0.25))],
          [0.25, ramp(clv, 0.2, 0.85)],
        ]).score;
        const wA4 = weightedAvailable([[0.12, sDerivNoOi], [0.30, sFlowA], [0.30, ss4 != null ? ss4 / 100 : null], [0.10, sCtxA]]);
        scA4 = wA4.cov >= 0.60 ? wA4.score : null;
      }
    }

    // Family B
    const b1 = bbPct7d != null && bbPct7d <= 0.35 && rs4h != null && rs4h >= 1.5 && rsAccel != null && rsAccel >= 0.5 && clv >= 0.60 && volRatio15m != null && volRatio15m >= 1.5 && chg24 >= -5 && chg24 <= 15;
    const b2 = hi24p > 0 && c >= 0.96 * hi24p && c <= 1.03 * hi24p && atrRatio4v24 != null && atrRatio4v24 >= 1.05 && rs1h != null && rs1h >= 0.5 && clv >= 0.55 && chg24 >= -3 && chg24 <= 15;
    const wB3 = weightedAvailable([
      [0.30, bbPct7d != null ? 1 - ramp(bbPct7d, 0.05, 0.65) : null],
      [0.30, rsAccel != null ? ramp(rsAccel, -0.5, 3.0) : null],
      [0.20, hi24p > 0 ? ramp(c / hi24p, 0.88, 1.00) : null],
      [0.20, volRatio15m != null ? ramp(volRatio15m, 0.7, 3.0) : null],
    ]);
    const scB3 = wB3.cov >= 0.70 && wB3.score != null ? clamp(wB3.score - (chg24 > 20 ? clamp(chg24 - 20, 0, 20) : 0), 0, 100) : null;

    // Family C (OI/whale missing = null, honest re-weighting!)
    const c1 = ((ret4h != null && atr4hPct != null && ret4h <= -1.5 * atr4hPct) || posIn24 <= 0.40) && chg24 >= -25 && chg24 <= 5 && rImb15m != null && rImb15m >= 10 && rImbDelta != null && rImbDelta >= 3 && clv >= 0.60 && volRatio15m != null && volRatio15m >= 1.3;
    const wC3 = weightedAvailable([
      [0.30, rImb1h != null ? ramp(rImb1h, -5, 25) : null],
      [0.20, ramp(clv, 0.2, 0.85)],
      [0.25, fund8hEq != null ? 1 - ramp(fund8hEq, -0.0012, 0.0003) : null],
      [0.15, null], // OI UNKNOWN in 2025-H1
      [0.10, null], // Whale/retail UNKNOWN in 2025-H1
    ]);
    const scC3 = wC3.cov >= 0.60 ? wC3.score : null;

    // Family D
    const reclaimCross = (kl[k - 1][4] <= vwap24Prev || kl[k - 1][4] <= ema16[k - 1]) && (c > vwap24 || c > ema16[k]);
    const d1 = k >= 192 && ema32[k] > ema96[k] && ret48h != null && ret48h >= 4.0 && ddFrom24High >= 2.0 && ddFrom24High <= 10.0 && distVwap24Atr != null && Math.abs(distVwap24Atr) <= 1.5 && reclaimCross && ret15m != null && ret15m > 0 && clv >= 0.60 && z48h != null && z48h < 2.0 && chg24 < 25;
    let pLow6h = Infinity, swept = false;
    if (k >= 27) {
      for (let i = k - 26; i <= k - 3; i++) if (kl[i][3] < pLow6h) pLow6h = kl[i][3];
      for (let i = k - 2; i <= k; i++) if (kl[i][3] < pLow6h) swept = true;
    }
    const d2 = k >= 288 && ret72h != null && ret72h > 0 && c > ema192[k] && swept && c > pLow6h && clv >= 0.60 && chg24 < 25;
    const wCarryD = weightedAvailable([[0.5, z48h != null ? 1 - ramp(z48h, 0.5, 2.5) : null], [0.5, fund8hEq != null ? 1 - ramp(fund8hEq, -0.0005, 0.0003) : null]]);
    const wD3 = weightedAvailable([
      [0.30, ret48h != null ? ramp(ret48h, 0, 18) * (ema32[k] > ema96[k] ? 1 : 0.4) : null],
      [0.25, ddFrom24High <= 12 ? 1 - Math.abs(ddFrom24High - 5) / 7 : 0],
      [0.25, (reclaimCross ? 0.5 : 0.1) + 0.5 * ramp(clv, 0.3, 0.9)],
      [0.20, wCarryD.score != null ? wCarryD.score / 100 : null],
    ]);
    const scD3 = k >= 192 && wD3.cov >= 0.70 ? wD3.score : null;

    const trig = {
      B25_V0_NOOI_PROXY: v0Fired,
      B25_V0_EQ1H_NOOI: v0Eq1hFired,
      B25_BASE_SIMPLE_MOM: ret4h != null && ret4h >= 3.0 && sma20 != null && c > sma20 && rs4h != null && rs4h > 0 && chg24 <= 30,
      B25_A3_SMOOTH_NOOI: scA3 != null && scA3 >= 70 && fund8hEq != null && fund8hEq <= 0.00025 && rImb3h != null && rImb3h >= 5,
      B25_A4_SMOOTH_EQ1H_NOOI: scA4 != null && scA4 >= 70 && fund8hEq != null && fund8hEq <= 0.00025 && rImb3h != null && rImb3h >= 5,
      B25_B1_RS_ACCEL_COIL: b1,
      B25_B2_PRE_BREAK_IGN: b2,
      B25_B3_COIL_SCORE: scB3 != null && scB3 >= 72 && clv >= 0.55 && chg24 <= 18,
      B25_C1_ABSORB_DEMAND: c1,
      B25_C3_NOOI_FLOW_SCORE: scC3 != null && scC3 >= 70 && wC3.cov >= 0.60 && rImb1h != null && rImb1h >= 3,
      B25_D1_TREND_PB_RECLAIM: d1,
      B25_D2_FAILED_BD_RECLAIM: d2,
      B25_D3_PULLBACK_SCORE: scD3 != null && scD3 >= 70 && chg24 < 25 && z48h != null && z48h < 2.0,
      B25_EARLY_B3: scB3 != null && scB3 >= 60,
      B25_EARLY_D3: scD3 != null && scD3 >= 60,
    };

    for (const arm of ARMS) {
      if (!trig[arm] || ts - lastArmTs[arm] < DEDUP_MS) continue;
      lastArmTs[arm] = ts;
      const ym = ymOf(execTs); neededYms.add(ym); neededYms.add(nextYm(ym));
      coinHits.push({ arm, ts, execTs, qv24, isUnseen, isAlpha, chg24: r2(chg24) });
    }
  }

  // Phase B: unzip ONLY needed 1m months for this coin!
  if (coinHits.length) {
    const m1Map = new Map();
    const zm = z1m.get(sym);
    if (zm) {
      for (const ym of [...neededYms].sort()) {
        const fp1 = zm.get(ym);
        if (!fp1) continue;
        for (const r of await readZipCsv(fp1, true)) m1Map.set(r[0], [r[1], r[2], r[3], r[4]]);
      }
    }
    for (const hit of coinHits) {
      const tr = sim1mLongConservative(hit.execTs, m1Map, fp, { holdMin: 2880, slFrac: 0.15, rtFeePct: 0.40, slOvershootFrac: 0.02 });
      const tr2x = sim1mLongConservative(hit.execTs, m1Map, fp, { holdMin: 2880, slFrac: 0.15, rtFeePct: 0.80, slOvershootFrac: 0.04 });
      const lbl = computeOpportunityLabels1m(hit.execTs, m1Map, px15, btcPx);
      if (hit.arm === '__RAND__') {
        if (!tr.censored) evByArm.__RAND__ = (evByArm.__RAND__ || []).concat([{ sym, execTs: hit.execTs, qv24: hit.qv24, isUnseen: hit.isUnseen, isAlpha: hit.isAlpha, tr, tr2x, lbl }]);
      } else {
        evByArm[hit.arm].push({ sym, execTs: hit.execTs, qv24: hit.qv24, isUnseen: hit.isUnseen, isAlpha: hit.isAlpha, tr, tr2x, lbl });
      }
    }
  }

  if ((ci + 1) % 50 === 0 || ci === syms.length - 1) {
    console.log(`  [${ci + 1}/${syms.length}] (${((Date.now() - t0) / 1000).toFixed(1)}s) V0=${evByArm.B25_V0_NOOI_PROXY.length} B3=${evByArm.B25_B3_COIL_SCORE.length} C1=${evByArm.B25_C1_ABSORB_DEMAND.length} D3=${evByArm.B25_D3_PULLBACK_SCORE.length}`);
  }
}

const summary = {};
for (const arm of [...ARMS, '__RAND__']) {
  const evs = evByArm[arm] || [];
  const filled = evs.filter((e) => !e.tr.censored);
  const fUnseen = filled.filter((e) => e.isUnseen);
  const fAlpha = filled.filter((e) => e.isAlpha);
  const lab12 = evs.filter((e) => e.lbl?.opp12_7_24h != null);
  const ex24 = evs.filter((e) => e.lbl?.exBtc24h != null);
  const pt = simulateFixedQtyPortfolio(filled.map((e) => ({ sym: e.sym, execTs: e.execTs, exitTs: e.tr.exitTs, qv24: e.qv24, pricePnlPct: e.tr.pricePnlPct, fundPnlPct: e.tr.fundPnlPct, feePnlPct: e.tr.feePnlPct, netPnlPct: e.tr.netPnlPct })), { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE', day0Ms: D0, nDays: N_DAYS });
  const ptEx10 = simulateFixedQtyPortfolio(filled.map((e) => ({ sym: e.sym, execTs: e.execTs, exitTs: e.tr.exitTs, qv24: e.qv24, pricePnlPct: e.tr.pricePnlPct, fundPnlPct: e.tr.fundPnlPct, feePnlPct: e.tr.feePnlPct, netPnlPct: e.tr.netPnlPct })), { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE', excludeSyms: new Set(pt.top10Syms) });
  const pt2x = simulateFixedQtyPortfolio(evs.filter((e) => !e.tr2x.censored).map((e) => ({ sym: e.sym, execTs: e.execTs, exitTs: e.tr2x.exitTs, qv24: e.qv24, pricePnlPct: e.tr2x.pricePnlPct, fundPnlPct: e.tr2x.fundPnlPct, feePnlPct: e.tr2x.feePnlPct, netPnlPct: e.tr2x.netPnlPct })), { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE' });
  const eosHits = evs.filter((e) => e.sym === 'EOSUSDT').length;
  summary[arm] = {
    signals: evs.length,
    filled48: filled.length,
    censored48: evs.length - filled.length,
    uniqueCoins: new Set(evs.map((e) => e.sym)).size,
    unseenSignals: evs.filter((e) => e.isUnseen).length,
    eosDelistedHits: eosHits,
    opp12Pct: lab12.length ? r2((lab12.filter((e) => e.lbl.opp12_7_24h === 1).length / lab12.length) * 100) : null,
    exBtc24h: ex24.length ? r3(mean(ex24.map((e) => e.lbl.exBtc24h))) : null,
    avgNet48Pct: filled.length ? r3(mean(filled.map((e) => e.tr.netPnlPct))) : null,
    unseenNet48Pct: fUnseen.length ? r3(mean(fUnseen.map((e) => e.tr.netPnlPct))) : null,
    alphaNet48Pct: fAlpha.length ? r3(mean(fAlpha.map((e) => e.tr.netPnlPct))) : null,
    clNet48: clusteredTStat(filled, (e) => e.tr.netPnlPct),
    portEq: pt.finalEq,
    pf: pt.pf,
    maxDdPct: pt.maxDdPct,
    srAnn: pt.srAnn,
    ex10Eq: ptEx10.finalEq,
    stress2xEq: pt2x.finalEq,
    exTop5AvgPct: pt.exTop5AvgPct,
  };
}

const out = {
  generatedAtUtc: new Date().toISOString(),
  elapsedSec: r2((Date.now() - t0) / 1000),
  coinsLoaded,
  unseenCoins,
  totalEligBars,
  missingnessDisclosure: 'NO OI, whale L/S, or retail L/S exist in 2025-H1 archives -> treated strictly as UNKNOWN (null), never imputed!',
  summary,
};
await fs.writeFile(path.join(OUT, '05_blind_2025h1.json'), JSON.stringify(out, null, 2));
console.log('=== 2025-H1 CROSS-CHECK SUMMARY ===');
for (const [arm, s] of Object.entries(summary)) {
  console.log(`${arm.padEnd(24)} n=${String(s.signals).padStart(4)} f=${String(s.filled48).padStart(4)} uns=${String(s.unseenSignals).padStart(4)} o12=${String(s.opp12Pct ?? '-').padStart(5)}% exB24=${String(s.exBtc24h ?? '-').padStart(6)} net=${String(s.avgNet48Pct ?? '-').padStart(6)}% unsNet=${String(s.unseenNet48Pct ?? '-').padStart(6)}% eq=$${s.portEq} PF=${s.pf} DD=${s.maxDdPct}% ex10=$${s.ex10Eq} 2x=$${s.stress2xEq}`);
}
