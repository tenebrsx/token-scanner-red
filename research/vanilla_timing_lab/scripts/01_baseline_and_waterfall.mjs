/**
 * 01_baseline_and_waterfall.mjs — Control A Reproduction, Waterfall, Last-Rule-to-Fire,
 * Mobility Event Capture & Exact 1m Executable Markouts (18M Real OI/Whale/Retail/1m Taker CVD)
 *
 * ZERO edits to any live/locked file. Loads frozen src modules (verified SHA-256) strictly read-only.
 * Streams coin-by-coin to keep RAM low and avoid interfering with the live daemon (PID 15868).
 *
 * Outputs:
 *   - results/01_baseline_summary.json  (Control A 1h parity + 15m Proxy/Real/Scan18 + waterfall + markouts + splits)
 *   - results/01_events_15m.json        (all Control A 15m signal records + mobility onset matches for challenger comparisons)
 *   - results/01_mobility_episodes.json (pre-registered ex-post MOB_UP/MOB_DN onsets — MEASUREMENT ONLY!)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import {
  computeAnchoredVWAP,
  computeVolatilityRegime,
  computeVolumeProfile,
  analyzeStructure,
} from '/Users/tenebrisx/Downloads/token-scanner/src/engine/indicators.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const RESULTS = path.join(LAB, 'results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');

const M1 = 60_000;
const M15 = 15 * M1;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const D0 = Date.UTC(2025, 6, 1);  // 2025-07-01T00:00Z
const D1 = Date.UTC(2026, 11, 25); // 2026-12-25T00:00Z
const N_DAYS = Math.floor((D1 - D0) / DAY) + 1;

// Pre-registered chronological splits with 48h purge/embargo
const SPLIT_TRAIN_END = Date.UTC(2026, 2, 30);   // 2026-03-30 (purge 03-30..04-01)
const SPLIT_DEV_START = Date.UTC(2026, 3, 1);    // 2026-04-01
const SPLIT_DEV_END = Date.UTC(2026, 6, 30);     // 2026-07-30 (purge 07-30..08-01)
const SPLIT_HOLD_START = Date.UTC(2026, 7, 1);   // 2026-08-01 -> 2026-12-25

const splitOf = (ts) => {
  if (ts < SPLIT_TRAIN_END) return 'TRAIN';
  if (ts >= SPLIT_DEV_START && ts < SPLIT_DEV_END) return 'DEV';
  if (ts >= SPLIT_HOLD_START) return 'HOLDOUT_INT';
  return 'PURGE';
};
const ymOf = (ts) => {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const half18 = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
const liqTier = (qv24) => (qv24 < 20e6 ? 'LOW_5_20M' : qv24 < 100e6 ? 'MID_20_100M' : 'HIGH_100M+');

const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025', 'chunks_1m', 'gz'],
  ['token_scanner_2026_h1', 'metrics_h1', 'chunks_1m', 'gz'],
  ['token_scanner_90d_oos', 'metrics90d', 'chunks_1m', 'json'],
  ['token_scanner_90d', 'metrics90d', 'chunks_v2', 'json'],
];

const ENTRY_STATES = new Set(['STRONG_LONG', 'CAPITULATION_FLIP', 'FLIP_SHORT', 'STRONG_SHORT']);

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))]; };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(2)));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(3)));

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }

// 0. Verify frozen manifest integrity before running!
const manifest = await readJson(path.join(LAB, 'frozen_manifest.json'));
let hashMismatches = 0;
for (const entry of manifest.files) {
  if (entry.missing) continue;
  const buf = await fs.readFile(path.join(ROOT, entry.path));
  const h = crypto.createHash('sha256').update(buf).digest('hex');
  if (h !== entry.sha256) { console.error('HASH MISMATCH:', entry.path); hashMismatches++; }
}
if (hashMismatches > 0) throw new Error(`Frozen manifest mismatch: ${hashMismatches}`);
console.log(`Manifest verified: ${manifest.files.length} frozen files exact SHA-256 match.`);

// 1. Discover clean Binance universe (BTCUSDT loaded separately!)
const t0 = Date.now();
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) {
  const dir = path.join(CACHE, v, 'klines15m');
  for (const f of await fs.readdir(dir)) {
    if (!f.endsWith('.json')) continue;
    const s = f.replace('.json', '');
    if (!isExcludedResMomSymbol(s)) sSet.add(s);
  }
}
const syms = [...sSet].sort();

// Pre-index available 1m chunk files per symbol (fast directory scan, zero content reads yet)
const chunkIndex = new Map(); // sym -> array of { fp, isGz }
for (const [v, , chDir, kind] of VAULTS) {
  const rootDir = path.join(CACHE, v, chDir);
  let subs = [];
  try { subs = (await fs.readdir(rootDir)).sort(); } catch { continue; }
  for (const sub of subs) {
    const sd = path.join(rootDir, sub);
    let files = [];
    try { files = await fs.readdir(sd); } catch { continue; }
    for (const f of files) {
      const sym = f.replace(/\.json(\.gz)?$/, '');
      if (!sSet.has(sym)) continue;
      if (!chunkIndex.has(sym)) chunkIndex.set(sym, []);
      chunkIndex.get(sym).push({ fp: path.join(sd, f), isGz: kind === 'gz' || f.endsWith('.gz') });
    }
  }
}

function dedupeSort15m(arr) {
  const mp = new Map();
  for (const r of arr) {
    const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0 && o > 0)) continue;
    mp.set(ts, [ts, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function agg1h(kl15) {
  const mp = new Map();
  for (const r of kl15) {
    const hk = Math.floor(r[0] / HOUR) * HOUR;
    const ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, r[1], r[2], r[3], r[4], r[5], r[6]]);
    else { if (r[2] > ex[2]) ex[2] = r[2]; if (r[3] < ex[3]) ex[3] = r[3]; ex[4] = r[4]; ex[5] += r[5]; ex[6] += r[6]; }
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

// 2. Lightweight Pass 1: load BTCUSDT + compute 15m breadth, 1h breadth, and top-18 |chg24| cutoff per 15m ts
console.log(`Pass 1: Building BTC reference, breadth & SCAN_LIMIT=18 cutoffs across ${syms.length} symbols...`);
const btcRaw = [];
for (const [v] of VAULTS) {
  const k = await readJson(path.join(CACHE, v, 'klines15m/BTCUSDT.json'));
  if (Array.isArray(k)) btcRaw.push(...k);
}
const btc15 = dedupeSort15m(btcRaw);
const btcPx15 = new Map(btc15.map((r) => [r[0], r[4]]));
const btc1h = agg1h(btc15);
const btcPx1h = new Map(btc1h.map((r) => [r[0], r[4]]));

// For top-18 cutoff per 15m ts, keep top-20 |chg24| values (qv24 >= $5M) — tiny memory!
const br15 = new Map(); // ts -> { n, up, fl }
const br1h = new Map(); // hts -> { n, up, fl }
const top18MinAbsChg15 = new Map(); // ts -> sorted desc top 18 absChg24 array (qv24 >= $5M)
const top18AutoMinAbsChg15 = new Map(); // ts -> sorted desc top 18 absChg24 (qv24 >= $1M, |chg|>=5%)

const validSyms = [];
for (const sym of syms) {
  if (sym === 'BTCUSDT') continue;
  const kArr = [];
  let oiCount = 0;
  for (const [v, ms] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`));
    if (Array.isArray(k)) kArr.push(...k);
    const m = await readJson(path.join(CACHE, v, ms, `${sym}.json`));
    if (m?.oi1h) oiCount += Object.keys(m.oi1h).length;
  }
  if (kArr.length < 2000 || oiCount < 500) continue;
  validSyms.push(sym);
  const kl = dedupeSort15m(kArr);
  const px = new Map(kl.map((r) => [r[0], r[4]]));
  const qvPref = new Float64Array(kl.length + 1);
  for (let i = 0; i < kl.length; i++) qvPref[i + 1] = qvPref[i] + kl[i][6];
  for (let i = 96; i < kl.length; i++) {
    const ts = kl[i][0];
    if (ts < D0 || ts > D1) continue;
    const p24 = px.get(ts - DAY);
    if (!(p24 > 0)) continue;
    const qv24 = qvPref[i + 1] - qvPref[Math.max(0, i + 1 - 96)];
    const chg24 = ((kl[i][4] - p24) / p24) * 100;
    const absChg = Math.abs(chg24);
    let b = br15.get(ts); if (!b) { b = { n: 0, up: 0, fl: 0 }; br15.set(ts, b); }
    b.n++; if (chg24 > 0) b.up++; if (chg24 <= -8) b.fl++;
    if (qv24 >= 5e6 && absChg >= 8) {
      let arr = top18MinAbsChg15.get(ts);
      if (!arr) { arr = []; top18MinAbsChg15.set(ts, arr); }
      if (arr.length < 18 || absChg > arr[arr.length - 1]) {
        arr.push(absChg);
        arr.sort((x, y) => y - x);
        if (arr.length > 18) arr.length = 18;
      }
    }
    if (qv24 >= 1e6 && absChg >= 5) {
      let arr = top18AutoMinAbsChg15.get(ts);
      if (!arr) { arr = []; top18AutoMinAbsChg15.set(ts, arr); }
      if (arr.length < 18 || absChg > arr[arr.length - 1]) {
        arr.push(absChg);
        arr.sort((x, y) => y - x);
        if (arr.length > 18) arr.length = 18;
      }
    }
  }
  const h1 = agg1h(kl);
  const hpx = new Map(h1.map((r) => [r[0], r[4]]));
  for (let i = 24; i < h1.length; i++) {
    const ts = h1[i][0]; if (ts < D0 || ts > D1) continue;
    const p24 = hpx.get(ts - DAY); if (!(p24 > 0)) continue;
    const ch = ((h1[i][4] - p24) / p24) * 100;
    let b = br1h.get(ts); if (!b) { b = { n: 0, up: 0, fl: 0 }; br1h.set(ts, b); }
    b.n++; if (ch > 0) b.up++; if (ch <= -8) b.fl++;
  }
}
const cutoff18At = (ts) => { const a = top18MinAbsChg15.get(ts); return a && a.length >= 18 ? a[17] : 0; };
const fl15At = (ts) => { const b = br15.get(ts); return b && b.n >= 20 ? (b.fl / b.n) * 100 : 33.3; };
const gr15At = (ts) => { const b = br15.get(ts); return b && b.n >= 20 ? (b.up / b.n) * 100 : 36.5; };
const fl1hAt = (ts) => { const b = br1h.get(ts); return b && b.n >= 20 ? (b.fl / b.n) * 100 : 33.3; };
console.log(`Pass 1 complete in ${((Date.now() - t0) / 1000).toFixed(1)}s: ${validSyms.length} clean perps (+BTCUSDT=${btc15.length} bars)`);

// Helper: load coin 1m bars as compact Map<ts, [o,h,l,c,v,tbv]> + aggregate 15m real taker CVD
async function loadCoin1mData(sym) {
  const files = chunkIndex.get(sym) || [];
  const m1Map = new Map(); // ts1m -> [o,h,l,c,v,tbv]
  const tb15 = new Map();  // ts15m -> { v, tbv }
  for (const { fp, isGz } of files) {
    const arr = isGz ? await readGzJson(fp) : await readJson(fp);
    if (!Array.isArray(arr)) continue;
    for (const r of arr) {
      const ts = +r[0];
      if (!(ts > 0 && +r[4] > 0)) continue;
      if (m1Map.has(ts)) continue;
      const o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, tbv = +r[6] || 0;
      m1Map.set(ts, [o, h, l, c, v, tbv]);
      const t15 = Math.floor(ts / M15) * M15;
      let acc = tb15.get(t15);
      if (!acc) { acc = { v: 0, tbv: 0, cnt: 0 }; tb15.set(t15, acc); }
      acc.v += v;
      acc.tbv += tbv;
      acc.cnt++;
    }
  }
  return { m1Map, tb15 };
}

// Markouts + Trade Sim on exact 1m (fallback to 15m if 1m missing, strictly flagged!)
const MARKOUT_MINS = [1, 5, 15, 60, 240, 480, 1440, 2880];
function measureFromExec(execTs, dir, m1Map, px15Map, kl15, idx15, slDistFrac, tp1DistFrac, tp2DistFrac, fp, maxHoldMins = 480, useTp1Be = true, rtFeePct = 0.40, slOvershoot = 0.02, delayMins = 0) {
  const startTs = execTs + delayMins * M1;
  const b0 = m1Map.get(startTs);
  let ePx = 0, used1m = false;
  if (b0 && b0[0] > 0) { ePx = b0[0]; used1m = true; }
  else {
    const f15 = kl15[idx15 + 1];
    if (f15 && f15[1] > 0) ePx = f15[1];
  }
  if (!(ePx > 0)) return null;

  const isL = dir > 0;
  const markouts = {};
  for (const hm of MARKOUT_MINS) {
    const targetTs = startTs + hm * M1;
    const bm = m1Map.get(targetTs);
    let px = 0;
    if (bm && bm[0] > 0) px = bm[0];
    else {
      const t15 = Math.floor(targetTs / M15) * M15;
      px = px15Map.get(t15) || 0;
    }
    if (px > 0) markouts[hm] = r3(((isL ? (px - ePx) : (ePx - px)) / ePx) * 100);
    else markouts[hm] = null;
  }

  // Simulate exact 1m path (SL before TP!) over maxHoldMins (default 8h = 480m) and 24h/48h MFE/MAE
  const stopInit = isL ? ePx * (1 - slDistFrac) : ePx * (1 + slDistFrac);
  const tp1Px = isL ? ePx * (1 + tp1DistFrac) : ePx * (1 - tp1DistFrac);
  const tp2Px = isL ? ePx * (1 + tp2DistFrac) : ePx * (1 - tp2DistFrac);
  let stopPx = stopInit, tp1Hit = false;
  let exitPx = null, exitReason = null, exitTs = startTs;
  let mfe8h = 0, mae8h = 0, mfe24h = 0, mae24h = 0, timeToMfeMin = 0;
  let mfePeakPrice8h = ePx;
  let minCheck1m = 0;
  const runSim = (maxM, allowExit) => {
    for (let m = 0; m < maxM; m++) {
      const ts = startTs + m * M1;
      const b = m1Map.get(ts);
      if (!b) continue;
      if (m < maxHoldMins) minCheck1m++;
      const [o, h, l, c] = b;
      const fav = ((isL ? (h - ePx) : (ePx - l)) / ePx) * 100;
      const adv = ((isL ? (l - ePx) : (ePx - h)) / ePx) * 100;
      if (m < 480) {
        if (fav > mfe8h) { mfe8h = fav; mfePeakPrice8h = isL ? h : l; timeToMfeMin = m; }
        if (adv < mae8h) mae8h = adv;
      }
      if (fav > mfe24h) mfe24h = fav;
      if (adv < mae24h) mae24h = adv;
      if (allowExit && exitPx === null && m < maxHoldMins) {
        if (isL ? l <= stopPx : h >= stopPx) {
          exitPx = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? (1 - slOvershoot) : (1 + slOvershoot));
          exitReason = tp1Hit && useTp1Be ? 'BE_STOP' : 'HARD_SL';
          exitTs = ts + M1;
        } else if (isL ? h >= tp2Px : l <= tp2Px) {
          exitPx = tp2Px;
          exitReason = 'TP2_HIT';
          exitTs = ts + M1;
        } else if (!tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) {
          tp1Hit = true;
          if (useTp1Be) stopPx = ePx;
        }
      }
      if (m === maxHoldMins - 1 && allowExit && exitPx === null) {
        exitPx = c;
        exitReason = 'TIME_EXIT';
        exitTs = ts + M1;
      }
    }
  };
  if (used1m) runSim(1440, true);
  // Fallback to 15m if 1m missing or incomplete
  if (exitPx === null) {
    const nBars = Math.ceil(maxHoldMins / 15);
    let stop15 = stopInit, tp1_15 = false;
    for (let f = 1; f <= Math.max(nBars, 96); f++) {
      const b = kl15[idx15 + f];
      if (!b) break;
      const [bts, o, h, l, c] = b;
      const fav = ((isL ? (h - ePx) : (ePx - l)) / ePx) * 100;
      const adv = ((isL ? (l - ePx) : (ePx - h)) / ePx) * 100;
      if (f <= 32 && fav > mfe8h) { mfe8h = fav; mfePeakPrice8h = isL ? h : l; timeToMfeMin = f * 15; }
      if (f <= 32 && adv < mae8h) mae8h = adv;
      if (fav > mfe24h) mfe24h = fav;
      if (adv < mae24h) mae24h = adv;
      if (exitPx === null && f <= nBars) {
        if (isL ? l <= stop15 : h >= stop15) {
          exitPx = (isL ? Math.min(stop15, o) : Math.max(stop15, o)) * (isL ? (1 - slOvershoot) : (1 + slOvershoot));
          exitReason = tp1_15 && useTp1Be ? 'BE_STOP' : 'HARD_SL';
          exitTs = bts + M15;
        } else if (isL ? h >= tp2Px : l <= tp2Px) {
          exitPx = tp2Px;
          exitReason = 'TP2_HIT';
          exitTs = bts + M15;
        } else if (!tp1_15 && (isL ? h >= tp1Px : l <= tp1Px)) {
          tp1_15 = true;
          if (useTp1Be) stop15 = ePx;
        }
        if (f === nBars && exitPx === null) { exitPx = c; exitReason = 'TIME_EXIT'; exitTs = bts + M15; }
      }
    }
    if (exitPx === null) return null;
    tp1Hit = tp1_15;
  }

  const grossPct = tp1Hit && useTp1Be
    ? 0.5 * tp1DistFrac * 100 + 0.5 * (((isL ? (exitPx - ePx) : (ePx - exitPx)) / ePx) * 100)
    : ((isL ? (exitPx - ePx) : (ePx - exitPx)) / ePx) * 100;
  const fundPct = (isL ? -1 : 1) * fundSumStrict(fp, startTs, exitTs) * 100;
  const netPct = grossPct + fundPct - rtFeePct;
  const netR = slDistFrac > 0 ? netPct / (slDistFrac * 100) : 0;

  return {
    used1m: used1m && minCheck1m >= 400,
    minCheck1m,
    ePx, execTs: startTs, exitTs, exitReason,
    grossPct: r3(grossPct), fundPct: r3(fundPct), netPct: r3(netPct), netR: r3(netR),
    mfe8h: r3(mfe8h), mae8h: r3(mae8h), mfe24h: r3(mfe24h), mae24h: r3(mae24h),
    timeToMfeMin, mfePeakPrice8h, markouts,
  };
}

// Ex-post mobility onset detector (MEASUREMENT ONLY — never visible to signals!)
// Episode onset t0 = first eligible 15m bar where next 8h achieves +8% favorable before -5% adverse (dedup 12h),
// and similarly 24h: +12% before -7%.
function detectMobilityEpisodes(sym, kl15, px15Map, qvPref, m1Map) {
  const ups8 = [], dns8 = [], ups24 = [], dns24 = [];
  let lastUp8 = -1e18, lastDn8 = -1e18, lastUp24 = -1e18, lastDn24 = -1e18;
  for (let i = 48; i < kl15.length - 96; i++) {
    const ts = kl15[i][0];
    if (ts < D0 || ts > D1) continue;
    const p24 = px15Map.get(ts - DAY);
    if (!(p24 > 0)) continue;
    const qv24 = qvPref[i + 1] - qvPref[Math.max(0, i + 1 - 96)];
    if (qv24 < 5e6) continue;

    const eTs = ts + M15;
    const b0 = m1Map.get(eTs);
    const ePx = b0?.[0] || kl15[i + 1][1];
    if (!(ePx > 0)) continue;

    // Fast 15m scan first; refine? 15m bar high/low conservative check: adverse checked before favorable!
    let up8Hit = false, dn8Hit = false, up8Dead = false, dn8Dead = false, up8Peak = ePx, dn8Peak = ePx, up8PeakTs = eTs, dn8PeakTs = eTs;
    let up24Hit = false, dn24Hit = false, up24Dead = false, dn24Dead = false, up24Peak = ePx, dn24Peak = ePx;
    for (let f = 1; f <= 96; f++) {
      const b = kl15[i + f];
      if (!b) break;
      const hiR = (b[2] - ePx) / ePx;
      const loR = (b[3] - ePx) / ePx;
      if (f <= 32) {
        if (!up8Dead) {
          if (loR <= -0.05) up8Dead = true;
          else if (hiR >= 0.08) up8Hit = true;
        }
        if (b[2] > up8Peak) { up8Peak = b[2]; up8PeakTs = b[0] + M15; }
        if (!dn8Dead) {
          if (hiR >= 0.05) dn8Dead = true;
          else if (loR <= -0.08) dn8Hit = true;
        }
        if (b[3] < dn8Peak) { dn8Peak = b[3]; dn8PeakTs = b[0] + M15; }
      }
      if (!up24Dead) {
        if (loR <= -0.07) up24Dead = true;
        else if (hiR >= 0.12) up24Hit = true;
      }
      if (b[2] > up24Peak) up24Peak = b[2];
      if (!dn24Dead) {
        if (hiR >= 0.07) dn24Dead = true;
        else if (loR <= -0.12) dn24Hit = true;
      }
      if (b[3] < dn24Peak) dn24Peak = b[3];
    }
    const chg24 = ((kl15[i][4] - p24) / p24) * 100;
    if (up8Hit && ts - lastUp8 >= 12 * HOUR) {
      lastUp8 = ts;
      ups8.push({ sym, t0: eTs, px0: ePx, peakPx: up8Peak, peakTs: up8PeakTs, movePct: r2(((up8Peak - ePx) / ePx) * 100), qv24, chg24: r2(chg24), split: splitOf(ts), ym: ymOf(ts) });
    }
    if (dn8Hit && ts - lastDn8 >= 12 * HOUR) {
      lastDn8 = ts;
      dns8.push({ sym, t0: eTs, px0: ePx, peakPx: dn8Peak, peakTs: dn8PeakTs, movePct: r2(((ePx - dn8Peak) / ePx) * 100), qv24, chg24: r2(chg24), split: splitOf(ts), ym: ymOf(ts) });
    }
    if (up24Hit && ts - lastUp24 >= 12 * HOUR) {
      lastUp24 = ts;
      ups24.push({ sym, t0: eTs, px0: ePx, peakPx: up24Peak, movePct: r2(((up24Peak - ePx) / ePx) * 100), qv24, chg24: r2(chg24), split: splitOf(ts), ym: ymOf(ts) });
    }
    if (dn24Hit && ts - lastDn24 >= 12 * HOUR) {
      lastDn24 = ts;
      dns24.push({ sym, t0: eTs, px0: ePx, peakPx: dn24Peak, movePct: r2(((ePx - dn24Peak) / ePx) * 100), qv24, chg24: r2(chg24), split: splitOf(ts), ym: ymOf(ts) });
    }
  }
  return { ups8, dns8, ups24, dns24 };
}

// Compute real 15m taker CVD normalized slope over lookback bars
function realCvdSlope(kl15, endIdx, tb15, lookback = 12) {
  let buy = 0, sell = 0, found = 0;
  for (let j = endIdx - lookback + 1; j <= endIdx; j++) {
    if (j < 0) continue;
    const acc = tb15.get(kl15[j][0]);
    if (!acc || acc.v <= 0) continue;
    buy += acc.tbv;
    sell += Math.max(0, acc.v - acc.tbv);
    found++;
  }
  if (found < Math.ceil(lookback * 0.5) || buy + sell <= 0) return { valid: false, slope: null };
  return { valid: true, slope: Number((((buy - sell) / (buy + sell)) * 100).toFixed(1)) };
}

// Pass 2: Stream coin-by-coin through Control A (1h Parity + 15m Proxy CVD + 15m Real CVD + Scan18)
console.log(`Pass 2: Running Control A (1h parity + 15m Proxy/Real/Scan18), waterfall & mobility detection...`);
const t1 = Date.now();

const wf = {
  totalBars15m: 0,
  passQv5M: 0,
  passAbsChg8: 0,
  passScan18: 0,
  hasRealTakerOnElig: 0,
  // STRONG_LONG sub-condition counts on eligible (qv>=5M, |chg|>=8%)
  sl_cvdGe10: 0,
  sl_bosBull: 0,
  sl_isSqueeze: 0,
  sl_realMom: 0,
  sl_frLe25: 0,
  sl_scoreGe75: 0,
  sl_blockedByHigher: 0, // passed all SL conditions but stolen by priority 2-6!
  sl_blockedBy: {},
  sl_fired: 0,
  // STRONG_SHORT sub-condition counts on eligible
  ss_notVetoed: 0,
  ss_belowVwap: 0,
  ss_airPocket: 0,
  ss_bosBear: 0,
  ss_cvdLeNeg6: 0,
  ss_scoreGe75: 0,
  ss_fired: 0,
  // Last-rule-to-fire distributions (count of triggers where rule was FALSE on bar k-1 and TRUE on bar k!)
  sl_lastRule: {},
  ss_lastRule: {},
  // Earlier precursor lead (bars before trigger when each rule first turned true in prior 48 bars)
  sl_prevTrueBars: { cvdGe10: [], triggerStruct: [], frLe25: [], scoreGe75: [], btcRS3: [], oiGt3: [], aboveVwap: [] },
  ss_prevTrueBars: { notVetoed: [], belowVwap: [], airOrBos: [], cvdLeNeg6: [], scoreGe75: [], choch: [] },
};

const events1hParity = [];   // exact phase212 parity check
const events15mProxy = [];   // native 15m with candle CVD proxy
const events15mReal = [];    // native 15m with real 15m perp taker CVD (where valid, annotated!)
const allMob = { ups8: [], dns8: [], ups24: [], dns24: [] };

const c1hData = new Map(); // sym -> { kl, fp } kept minimal for portfolio sim
const m15IdxMap = new Map(); // only store exit markouts inside event objects!

function slSubFlags(ev, fr, cvd) {
  const m = ev.metrics;
  const st = m.structure || {};
  return {
    cvdGe10: cvd >= 10,
    triggerStruct: Boolean(st.bosBullish || m.volRegime?.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM'),
    frLe25: fr <= 0.00025,
    scoreGe75: ev.longScore >= 75,
    notVetoedHigher: !['SQUEEZE_TRAP', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT', 'NEAR_EXHAUSTION'].includes(ev.state.code),
    btcRS3: (m.btcRelativeStrengthPct || 0) >= 3,
    oiGt3: (m.oiChangePct || 0) > 3,
    aboveVwap: m.vwap > 0 && ev.price >= m.vwap,
    bosBull: Boolean(st.bosBullish),
    isSqueeze: Boolean(m.volRegime?.isSqueeze),
    realMom: ev.quadrant?.code === 'REAL_MOMENTUM',
  };
}
function ssSubFlags(ev, cvd) {
  const m = ev.metrics;
  const st = m.structure || {};
  return {
    notVetoed: !(ev.vetoes || []).some((v) => v.blocks === 'SHORT'),
    belowVwap: m.vwap > 0 && ev.price < m.vwap,
    airOrBos: Boolean(m.volumeProfile?.inAirPocket || st.bosBearish),
    inAirPocket: Boolean(m.volumeProfile?.inAirPocket),
    bosBear: Boolean(st.bosBearish),
    cvdLeNeg6: cvd <= -6,
    scoreGe75: ev.shortScore >= 75,
    choch: Boolean(st.chochBearish),
    overext: m.zScore >= 2.3 || ev.change24hPct >= 35,
  };
}

let coinsDone = 0;
let coinsWith1m = 0;
for (const sym of validSyms) {
  coinsDone++;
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
  const kl15 = dedupeSort15m(kArr);
  const px15 = new Map(kl15.map((r) => [r[0], r[4]]));
  const qvPref15 = new Float64Array(kl15.length + 1);
  for (let i = 0; i < kl15.length; i++) qvPref15[i + 1] = qvPref15[i] + kl15[i][6];
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const fp = buildFundPrefix(fl);

  const { m1Map, tb15 } = await loadCoin1mData(sym);
  if (m1Map.size > 0) coinsWith1m++;

  // Detect ex-post mobility episodes (measurement only!)
  const mob = detectMobilityEpisodes(sym, kl15, px15, qvPref15, m1Map);
  allMob.ups8.push(...mob.ups8);
  allMob.dns8.push(...mob.dns8);
  allMob.ups24.push(...mob.ups24);
  allMob.dns24.push(...mob.dns24);

  // ---- A. Exact phase212 1h parity check ----
  const kl1h = agg1h(kl15);
  const px1h = new Map(kl1h.map((r) => [r[0], r[4]]));
  const qvPref1h = new Float64Array(kl1h.length + 1);
  for (let i = 0; i < kl1h.length; i++) qvPref1h[i + 1] = qvPref1h[i] + kl1h[i][6];
  const last1hByState = {};
  for (let k = 48; k < kl1h.length - 50; k++) {
    const ts = kl1h[k][0]; if (ts < D0 || ts > D1) continue;
    const cl = kl1h[k][4], p24 = px1h.get(ts - DAY); if (!(cl > 0 && p24 > 0)) continue;
    const qv24 = qvPref1h[k + 1] - qvPref1h[Math.max(0, k + 1 - 24)];
    const chg24 = ((cl - p24) / p24) * 100;
    if (qv24 < 5e6 || Math.abs(chg24) < 8) continue;
    const mTs = ts - HOUR;
    const oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
    const oiChg4 = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : 0;
    let peakOi = oi0; for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (v > peakOi) peakOi = v; }
    let l4H = -Infinity, pH = -Infinity;
    for (let j = k - 3; j <= k; j++) if (kl1h[j][2] > l4H) l4H = kl1h[j][2];
    for (let j = k - 11; j <= k - 4; j++) if (kl1h[j][2] > pH) pH = kl1h[j][2];
    const oiDivBear = oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96;
    const whVal = +wh[mTs], rtVal = +rt[mTs];
    const topRatio = Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0;
    const { rate: fr, prevRate } = lastFundRateAt(fl, ts);
    const retailPct = Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50);
    const slc = new Array(49);
    for (let j = 0; j < 49; j++) { const b = kl1h[k - 48 + j]; slc[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 }; }
    const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
    const bNow = btcPx1h.get(ts) || 0, b24 = btcPx1h.get(ts - DAY) || 0;
    const btc24 = bNow > 0 && b24 > 0 ? ((bNow - b24) / b24) * 100 : 0;
    const ev = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: slc, fundingRate: fr, fundingVelocity: fr - prevRate,
      oiUsd: oi0 || 0, oiChangePct: oiChg4, oiDivergenceBearish: oiDivBear,
      topTraderLongShortRatio: topRatio, retailLongRatioPct: retailPct,
      spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false,
      liqFlushDetected: chg24 <= -14 && oiChg4 <= -8,
      btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: ts + HOUR,
    });
    const code = ev.state?.code;
    if (!ENTRY_STATES.has(code)) continue;
    const tp = ev.tradePlan;
    if (!tp || !(tp.stopLoss > 0) || !(tp.tp1 > 0) || !(tp.tp2 > 0)) continue;
    if (last1hByState[code] !== undefined && ts - last1hByState[code] < 4 * HOUR) continue;
    last1hByState[code] = ts;
    const eIdx = k + 1;
    const ePx = kl1h[eIdx][1];
    const eTs = kl1h[eIdx][0];
    const slD = Math.abs(cl - tp.stopLoss) / cl, tp1D = Math.abs(tp.tp1 - cl) / cl, tp2D = Math.abs(tp.tp2 - cl) / cl;
    if (!(slD > 0.002 && tp2D > 0.002 && ePx > 0)) continue;
    const isL = tp.direction === 'LONG';
    let stopPx = isL ? ePx * (1 - slD) : ePx * (1 + slD), tp1Hit = false, exitPx = null, exitTs = eTs, exitReason = null;
    const tp1Px = isL ? ePx * (1 + tp1D) : ePx * (1 - tp1D), tp2Px = isL ? ePx * (1 + tp2D) : ePx * (1 - tp2D);
    for (let f = 0; f < 8; f++) {
      const br = kl1h[eIdx + f]; if (!br) break;
      const [, o, h, l, c] = br;
      if (isL ? l <= stopPx : h >= stopPx) { exitPx = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 0.98 : 1.02); exitReason = tp1Hit ? 'BE_STOP' : 'HARD_SL'; exitTs = br[0] + HOUR; break; }
      if (isL ? h >= tp2Px : l <= tp2Px) { exitPx = tp2Px; exitReason = 'TP2_HIT'; exitTs = br[0] + HOUR; break; }
      if (!tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; stopPx = ePx; }
      if (f === 7) { exitPx = c; exitReason = 'TIME_EXIT'; exitTs = br[0] + HOUR; }
    }
    if (exitPx === null) continue;
    const gross = tp1Hit ? 0.5 * tp1D * 100 + 0.5 * (((isL ? exitPx - ePx : ePx - exitPx) / ePx) * 100) : ((isL ? exitPx - ePx : ePx - exitPx) / ePx) * 100;
    const fPct = (isL ? -1 : 1) * fundSumStrict(fp, eTs, exitTs) * 100;
    events1hParity.push({ sym, code, dir: isL ? 1 : -1, eTs, exitTs, qv24, netPct: r3(gross + fPct - 0.40), exitReason });
  }

  // ---- B. Native Live 15m Control A (Proxy CVD + Real 15m Taker CVD + Waterfall + Last-Rule-to-Fire) ----
  const lastProxyByState = {};
  const lastRealByState = {};
  // Pre-build reusable candle object ring? Simple slice over 60 bars (exact volumeProfile lookback!)
  const histFlags = new Map(); // k -> { slF, ssF } only stored briefly for prev bar & 48-bar lookback when needed
  let prevProxyEv = null, prevProxyK = -10, prevProxyFr = 0, prevProxyCvd = 0;

  for (let k = 60; k < kl15.length - 100; k++) {
    const ts = kl15[k][0];
    if (ts < D0 || ts > D1) continue;
    wf.totalBars15m++;
    const cl = kl15[k][4], p24 = px15.get(ts - DAY);
    if (!(cl > 0 && p24 > 0)) continue;
    const qv24 = qvPref15[k + 1] - qvPref15[Math.max(0, k + 1 - 96)];
    if (qv24 < 5e6) continue;
    wf.passQv5M++;
    const chg24 = ((cl - p24) / p24) * 100;
    if (Math.abs(chg24) < 8) { prevProxyEv = null; continue; }
    wf.passAbsChg8++;
    const inScan18 = Math.abs(chg24) >= cutoff18At(ts);
    if (inScan18) wf.passScan18++;

    // Strictly causal closed 1h metrics (`floor(ts/1h)*1h - 1h`)
    const mTs = ts - HOUR;
    const oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
    const oiChg4 = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : 0;
    let peakOi = oi0; for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (v > peakOi) peakOi = v; }
    let l4H = -Infinity, pH = -Infinity;
    for (let j = k - 15; j <= k; j++) if (kl15[j][2] > l4H) l4H = kl15[j][2];
    for (let j = k - 47; j <= k - 16; j++) if (kl15[j][2] > pH) pH = kl15[j][2];
    const oiDivBear = oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96;

    const whVal = +wh[mTs], rtVal = +rt[mTs];
    const topRatio = Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0;
    const { rate: fr, prevRate, nextTs } = lastFundRateAt(fl, ts);
    const retailPct = Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50);

    // 60 bars (exact volumeProfile lookback; AWAP uses 48, structure 24, BB 20)
    const slc = new Array(60);
    for (let j = 0; j < 60; j++) {
      const b = kl15[k - 59 + j];
      slc[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 };
    }
    const cvdProxy = computeCandleCVDProxy(slc, 12).normalizedSlope;
    const bNow = btcPx15.get(ts) || 0, b24 = btcPx15.get(ts - DAY) || 0;
    const btc24 = bNow > 0 && b24 > 0 ? ((bNow - b24) / b24) * 100 : 0;

    const baseSnap = {
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: slc, fundingRate: fr, fundingVelocity: fr - prevRate, nextFundingTimeMs: nextTs,
      oiUsd: oi0 || 0, oiChangePct: oiChg4, oiDivergenceBearish: oiDivBear,
      topTraderLongShortRatio: topRatio, retailLongRatioPct: retailPct,
      spotCvdSlope: cvdProxy, perpCvdSlope: cvdProxy, hasOnChainData: false,
      liqFlushDetected: chg24 <= -14 && oiChg4 <= -8,
      btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: ts + M15,
    };
    const ev = evaluateToken(baseSnap);
    const code = ev.state?.code;
    const slF = slSubFlags(ev, fr, cvdProxy);
    const ssF = ssSubFlags(ev, cvdProxy);

    // Waterfall counts (Proxy CVD native 15m)
    if (slF.cvdGe10) wf.sl_cvdGe10++;
    if (slF.bosBull) wf.sl_bosBull++;
    if (slF.isSqueeze) wf.sl_isSqueeze++;
    if (slF.realMom) wf.sl_realMom++;
    if (slF.frLe25) wf.sl_frLe25++;
    if (slF.scoreGe75) wf.sl_scoreGe75++;
    if (slF.cvdGe10 && slF.triggerStruct && slF.frLe25 && slF.scoreGe75) {
      if (code === 'STRONG_LONG') wf.sl_fired++;
      else { wf.sl_blockedByHigher++; wf.sl_blockedBy[code] = (wf.sl_blockedBy[code] || 0) + 1; }
    }
    if (ssF.notVetoed) wf.ss_notVetoed++;
    if (ssF.belowVwap) wf.ss_belowVwap++;
    if (ssF.inAirPocket) wf.ss_airPocket++;
    if (ssF.bosBear) wf.ss_bosBear++;
    if (ssF.cvdLeNeg6) wf.ss_cvdLeNeg6++;
    if (ssF.scoreGe75) wf.ss_scoreGe75++;
    if (code === 'STRONG_SHORT') wf.ss_fired++;

    // Real 15m taker CVD variant (strictly only when 1m takerBuy exists — never fabricated!)
    const rc = realCvdSlope(kl15, k, tb15, 12);
    let evReal = null;
    if (rc.valid) {
      wf.hasRealTakerOnElig++;
      evReal = evaluateToken({ ...baseSnap, spotCvdSlope: rc.slope, perpCvdSlope: rc.slope });
    }

    // Record Proxy signal (4h per-(sym,state) dedup — same as phase212!)
    if (ENTRY_STATES.has(code) && (lastProxyByState[code] === undefined || ts - lastProxyByState[code] >= 4 * HOUR)) {
      const tp = ev.tradePlan;
      if (tp && tp.stopLoss > 0 && tp.tp1 > 0 && tp.tp2 > 0) {
        const slD = Math.abs(cl - tp.stopLoss) / cl, tp1D = Math.abs(tp.tp1 - cl) / cl, tp2D = Math.abs(tp.tp2 - cl) / cl;
        if (slD > 0.002 && tp2D > 0.002) {
          const dir = tp.direction === 'LONG' ? 1 : -1;
          const execTs = ts + M15;
          const res = measureFromExec(execTs, dir, m1Map, px15, kl15, k, slD, tp1D, tp2D, fp, 480, true, 0.40, 0.02, 0);
          if (res) {
            lastProxyByState[code] = ts;
            // Last-rule-to-fire attribution vs k-1!
            let lastRule = 'PREV_NA';
            if (prevProxyEv && prevProxyK === k - 1) {
              if (code === 'STRONG_LONG') {
                const pf = slSubFlags(prevProxyEv, prevProxyFr, prevProxyCvd);
                const newlyTrue = [];
                if (!pf.cvdGe10 && slF.cvdGe10) newlyTrue.push('cvd>=10');
                if (!pf.triggerStruct && slF.triggerStruct) newlyTrue.push('bos/sqz/REAL_MOM');
                if (!pf.frLe25 && slF.frLe25) newlyTrue.push('fr<=2.5bp');
                if (!pf.scoreGe75 && slF.scoreGe75) newlyTrue.push('longScore>=75');
                if (!pf.notVetoedHigher && slF.notVetoedHigher) newlyTrue.push('unblocked_priority');
                lastRule = newlyTrue.length ? newlyTrue.join('+') : 'UNKNOWN';
                wf.sl_lastRule[lastRule] = (wf.sl_lastRule[lastRule] || 0) + 1;
              } else if (code === 'STRONG_SHORT') {
                const pf = ssSubFlags(prevProxyEv, prevProxyCvd);
                const newlyTrue = [];
                if (!pf.notVetoed && ssF.notVetoed) newlyTrue.push('unvetoed');
                if (!pf.belowVwap && ssF.belowVwap) newlyTrue.push('belowVwap');
                if (!pf.airOrBos && ssF.airOrBos) newlyTrue.push('airPocket/bosBear');
                if (!pf.cvdLeNeg6 && ssF.cvdLeNeg6) newlyTrue.push('cvd<=-6');
                if (!pf.scoreGe75 && ssF.scoreGe75) newlyTrue.push('shortScore>=75');
                lastRule = newlyTrue.length ? newlyTrue.join('+') : 'UNKNOWN';
                wf.ss_lastRule[lastRule] = (wf.ss_lastRule[lastRule] || 0) + 1;
              }
            } else if (code === 'STRONG_LONG') {
              lastRule = 'ENTERED_ELIG_CH8';
              wf.sl_lastRule[lastRule] = (wf.sl_lastRule[lastRule] || 0) + 1;
            } else if (code === 'STRONG_SHORT') {
              lastRule = 'ENTERED_ELIG_CH8';
              wf.ss_lastRule[lastRule] = (wf.ss_lastRule[lastRule] || 0) + 1;
            }

            // Pre-signal move (15m / 1h / 4h / 24h)
            const p15m = kl15[k - 1]?.[4] || cl;
            const p1h = kl15[k - 4]?.[4] || cl;
            const p4h = kl15[k - 16]?.[4] || cl;
            events15mProxy.push({
              sym, code, dir, sigTs: ts, execTs: res.execTs, exitTs: res.exitTs,
              inScan18, split: splitOf(ts), half: half18(ts), ym: ymOf(ts),
              qv24, tier: liqTier(qv24), conv: ev.convictionScore,
              chg24: r2(chg24), btc24: r2(btc24), flPct: r2(fl15At(ts)), grBrPct: r2(gr15At(ts)),
              frBps: r2(fr * 10000), oiChg4: r2(oiChg4), retailPct: r2(retailPct), topRatio: r2(topRatio),
              cvdProxy: r2(cvdProxy), cvdReal: rc.valid ? r2(rc.slope) : null,
              zScore: ev.metrics?.zScore, bbWidthPct: ev.metrics?.volRegime?.bbWidthPct,
              atrPct: ev.metrics?.volRegime?.atrPct, rsi14: ev.metrics?.rsi14,
              inAirPocket: Boolean(ev.metrics?.volumeProfile?.inAirPocket),
              bosBull: Boolean(ev.metrics?.structure?.bosBullish),
              bosBear: Boolean(ev.metrics?.structure?.bosBearish),
              chochBear: Boolean(ev.metrics?.structure?.chochBearish),
              sfpHigh: Boolean(ev.metrics?.structure?.sfpHigh),
              sfpLow: Boolean(ev.metrics?.structure?.sfpLow),
              isSqueeze: Boolean(ev.metrics?.volRegime?.isSqueeze),
              quad: ev.quadrant?.code,
              slDistPct: r2(slD * 100), tp1DistPct: r2(tp1D * 100), tp2DistPct: r2(tp2D * 100),
              pre15m: r2(((cl - p15m) / p15m) * 100),
              pre1h: r2(((cl - p1h) / p1h) * 100),
              pre4h: r2(((cl - p4h) / p4h) * 100),
              lastRule,
              ...res,
            });
          }
        }
      }
    }

    // Record Real-CVD signal (only on bars where real 1m takerBuy exists!)
    if (evReal) {
      const codeR = evReal.state?.code;
      if (ENTRY_STATES.has(codeR) && (lastRealByState[codeR] === undefined || ts - lastRealByState[codeR] >= 4 * HOUR)) {
        const tp = evReal.tradePlan;
        if (tp && tp.stopLoss > 0 && tp.tp1 > 0 && tp.tp2 > 0) {
          const slD = Math.abs(cl - tp.stopLoss) / cl, tp1D = Math.abs(tp.tp1 - cl) / cl, tp2D = Math.abs(tp.tp2 - cl) / cl;
          if (slD > 0.002 && tp2D > 0.002) {
            const dir = tp.direction === 'LONG' ? 1 : -1;
            const res = measureFromExec(ts + M15, dir, m1Map, px15, kl15, k, slD, tp1D, tp2D, fp, 480, true, 0.40, 0.02, 0);
            if (res) {
              lastRealByState[codeR] = ts;
              events15mReal.push({
                sym, code: codeR, dir, sigTs: ts, execTs: res.execTs, exitTs: res.exitTs,
                inScan18, split: splitOf(ts), half: half18(ts), ym: ymOf(ts),
                qv24, tier: liqTier(qv24), conv: evReal.convictionScore,
                chg24: r2(chg24), btc24: r2(btc24), flPct: r2(fl15At(ts)),
                frBps: r2(fr * 10000), oiChg4: r2(oiChg4), cvdReal: r2(rc.slope), cvdProxy: r2(cvdProxy),
                slDistPct: r2(slD * 100), ...res,
              });
            }
          }
        }
      }
    }

    prevProxyEv = ev; prevProxyK = k; prevProxyFr = fr; prevProxyCvd = cvdProxy;
  }

  if (coinsDone % 25 === 0 || coinsDone === validSyms.length) {
    console.log(`  ... ${coinsDone}/${validSyms.length} coins | ${((Date.now() - t1) / 1000).toFixed(1)}s | 1h=${events1hParity.length} 15mP=${events15mProxy.length} 15mR=${events15mReal.length} mobU8=${allMob.ups8.length} mobD8=${allMob.dns8.length}`);
  }
}

// 3. Evaluate stats, mobility capture/lag/captureRatio, and simple shared-wallet portfolio simulation
function summarizeEvents(evList) {
  if (!evList.length) return { n: 0 };
  const rets = evList.map((e) => e.netPct);
  const rVals = evList.map((e) => e.netR ?? 0);
  const wins = rets.filter((x) => x > 0);
  const gw = wins.reduce((s, x) => s + x, 0);
  const gl = Math.abs(rets.filter((x) => x <= 0).reduce((s, x) => s + x, 0));
  const mark = {};
  for (const hm of MARKOUT_MINS) {
    const arr = evList.map((e) => e.markouts?.[hm]).filter((x) => x != null && Number.isFinite(x));
    mark[`${hm}m`] = arr.length ? { n: arr.length, mean: r3(mean(arr)), med: r3(med(arr)), hitPct: r2((arr.filter((x) => x > 0).length / arr.length) * 100) } : null;
  }
  const mfes = evList.map((e) => e.mfe8h).filter((x) => x != null);
  const maes = evList.map((e) => e.mae8h).filter((x) => x != null);
  const pres = evList.map((e) => e.dir * (e.pre4h ?? 0));
  return {
    n: evList.length,
    syms: new Set(evList.map((e) => e.sym)).size,
    wrPct: r2((wins.length / evList.length) * 100),
    pf: r2(gl > 0 ? gw / gl : 99),
    avgPct: r3(mean(rets)),
    medPct: r3(med(rets)),
    avgR: r3(mean(rVals)),
    sumPct: r2(rets.reduce((s, x) => s + x, 0)),
    p5Pct: r2(pct(rets, 0.05)),
    p1Pct: r2(pct(rets, 0.01)),
    worstPct: r2(Math.min(...rets)),
    used1mPct: r2((evList.filter((e) => e.used1m).length / evList.length) * 100),
    mfe8hMean: r2(mean(mfes)), mae8hMean: r2(mean(maes)),
    pre4hSignedMed: r2(med(pres)),
    pre4hSignedP75: r2(pct(pres, 0.75)),
    markouts: mark,
  };
}

function matchMobility(signals, episodes, labelDir) {
  // Group signals by sym
  const bySym = new Map();
  for (const s of signals) {
    if (!bySym.has(s.sym)) bySym.set(s.sym, []);
    bySym.get(s.sym).push(s);
  }
  for (const arr of bySym.values()) arr.sort((a, b) => a.execTs - b.execTs);

  let capturedAny = 0, capturedEarly50 = 0;
  const lagsMin = [], spentPctArr = [], captureRatios = [];
  const matchedSigSet = new Set();

  for (const ep of episodes) {
    const arr = bySym.get(ep.sym) || [];
    // Match first signal in [t0 - 2h, t0 + 12h]
    const hit = arr.find((s) => s.execTs >= ep.t0 - 2 * HOUR && s.execTs <= ep.t0 + 12 * HOUR);
    if (!hit) continue;
    capturedAny++;
    matchedSigSet.add(`${hit.sym}:${hit.execTs}`);
    const lagMin = (hit.execTs - ep.t0) / M1;
    lagsMin.push(lagMin);
    const totalMove = labelDir > 0 ? ep.peakPx - ep.px0 : ep.px0 - ep.peakPx;
    const remMove = labelDir > 0 ? ep.peakPx - hit.ePx : hit.ePx - ep.peakPx;
    if (totalMove > 0) {
      const capRatio = remMove / totalMove;
      const spentPct = (1 - capRatio) * 100;
      captureRatios.push(capRatio);
      spentPctArr.push(spentPct);
      if (capRatio >= 0.5 && hit.execTs <= ep.peakTs) capturedEarly50++;
    }
  }
  const precision = signals.length ? (matchedSigSet.size / signals.length) * 100 : 0;
  const recall = episodes.length ? (capturedAny / episodes.length) * 100 : 0;
  const recallEarly50 = episodes.length ? (capturedEarly50 / episodes.length) * 100 : 0;
  return {
    episodes: episodes.length,
    signals: signals.length,
    capturedAny,
    recallPct: r2(recall),
    capturedEarly50,
    recallEarly50Pct: r2(recallEarly50),
    precisionPct: r2(precision),
    earlyFalsePositives: signals.length - matchedSigSet.size,
    lagMinFromOnset: { p10: r2(pct(lagsMin, 0.1)), p25: r2(pct(lagsMin, 0.25)), p50: r2(med(lagsMin)), p75: r2(pct(lagsMin, 0.75)), p90: r2(pct(lagsMin, 0.9)) },
    moveAlreadySpentPct: { p25: r2(pct(spentPctArr, 0.25)), p50: r2(med(spentPctArr)), p75: r2(pct(spentPctArr, 0.75)), p90: r2(pct(spentPctArr, 0.9)) },
    captureRatio: { p25: r3(pct(captureRatios, 0.25)), p50: r3(med(captureRatios)), p75: r3(pct(captureRatios, 0.75)) },
  };
}

function simPortfolio(evList, { startBal = 1000, slotFrac = 0.10, maxConc = 10 } = {}) {
  const sorted = [...evList].sort((a, b) => (a.execTs || a.eTs) - (b.execTs || b.eTs) || b.qv24 - a.qv24);
  let eq = startBal;
  const active = [];
  const executed = [];
  const dailyEq = new Float64Array(N_DAYS).fill(startBal);
  for (const e of sorted) {
    const et = e.execTs || e.eTs;
    // Settle closed positions
    active.sort((a, b) => a.exitTs - b.exitTs);
    while (active.length && active[0].exitTs <= et) {
      const done = active.shift();
      eq += done.pnlUsd;
    }
    if (active.length >= maxConc || active.some((x) => x.sym === e.sym)) continue;
    const notional = eq * slotFrac;
    const pnlUsd = notional * (e.netPct / 100);
    active.push({ sym: e.sym, exitTs: e.exitTs, pnlUsd });
    executed.push(e);
    const di = clamp(Math.floor((e.exitTs - D0) / DAY), 0, N_DAYS - 1);
    for (let d = di; d < N_DAYS; d++) dailyEq[d] = eq + pnlUsd;
  }
  while (active.length) { const done = active.shift(); eq += done.pnlUsd; }
  const rets = executed.map((e) => e.netPct);
  const gw = rets.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const gl = Math.abs(rets.filter((x) => x <= 0).reduce((s, x) => s + x, 0));
  let peak = startBal, maxDD = 0;
  const dRets = [];
  for (let d = 0; d < N_DAYS; d++) {
    if (dailyEq[d] > peak) peak = dailyEq[d];
    const dd = ((peak - dailyEq[d]) / peak) * 100;
    if (dd > maxDD) maxDD = dd;
    if (d > 0) dRets.push((dailyEq[d] - dailyEq[d - 1]) / Math.max(1, dailyEq[d - 1]));
  }
  const srm = std(dRets) > 0 ? (mean(dRets) / std(dRets)) * Math.sqrt(365) : 0;
  return { n: executed.length, finalEq: r2(eq), wrPct: executed.length ? r2((rets.filter((x) => x > 0).length / executed.length) * 100) : 0, pf: r2(gl > 0 ? gw / gl : 99), avgPct: r3(mean(rets)), maxDDPct: r2(maxDD), srAnn: r2(srm) };
}

// Build comprehensive summary
const byState = (arr) => Object.fromEntries([...ENTRY_STATES].map((st) => [st, summarizeEvents(arr.filter((e) => e.code === st))]));
const bySplit = (arr, st) => Object.fromEntries(['TRAIN', 'DEV', 'HOLDOUT_INT'].map((sp) => [sp, summarizeEvents(arr.filter((e) => e.code === st && e.split === sp))]));
const byTier = (arr, st) => Object.fromEntries(['LOW_5_20M', 'MID_20_100M', 'HIGH_100M+'].map((tr) => [tr, summarizeEvents(arr.filter((e) => e.code === st && e.tier === tr))]));
const byMonth = (arr, st) => {
  const ms = [...new Set(arr.map((e) => e.ym))].sort();
  return Object.fromEntries(ms.map((ym) => [ym, summarizeEvents(arr.filter((e) => e.code === st && e.ym === ym))]));
};

const slProxy = events15mProxy.filter((e) => e.code === 'STRONG_LONG');
const ssProxy = events15mProxy.filter((e) => e.code === 'STRONG_SHORT');
const slReal = events15mReal.filter((e) => e.code === 'STRONG_LONG');
const ssReal = events15mReal.filter((e) => e.code === 'STRONG_SHORT');

const summary = {
  generatedAt: new Date().toISOString(),
  window: { D0: new Date(D0).toISOString(), D1: new Date(D1).toISOString(), days: N_DAYS, coinsLoaded: validSyms.length, coinsWith1m },
  splits: { TRAIN: '2025-07-01..2026-03-30 (previously mined)', DEV: '2026-04-01..2026-07-30 (previously mined)', HOLDOUT_INT: '2026-08-01..2026-12-25 (untouched by this lab, previously mined in repo)' },
  phase212_1h_parity: {
    counts: [...ENTRY_STATES].reduce((a, s) => { a[s] = events1hParity.filter((e) => e.code === s).length; return a; }, {}),
    portfolio: simPortfolio(events1hParity),
    byState: Object.fromEntries([...ENTRY_STATES].map((s) => {
      const sub = events1hParity.filter((e) => e.code === s);
      const rets = sub.map((x) => x.netPct);
      const gw = rets.filter((x) => x > 0).reduce((a, b) => a + b, 0);
      const gl = Math.abs(rets.filter((x) => x <= 0).reduce((a, b) => a + b, 0));
      return [s, { n: sub.length, wrPct: r2((rets.filter((x) => x > 0).length / Math.max(1, sub.length)) * 100), pf: r2(gl > 0 ? gw / gl : 99), avgPct: r3(mean(rets)) }];
    })),
  },
  waterfall_15m_proxy: wf,
  controlA_15m_proxy: {
    portfolioAll: simPortfolio(events15mProxy),
    portfolioScan18: simPortfolio(events15mProxy.filter((e) => e.inScan18)),
    byState: byState(events15mProxy),
    STRONG_LONG_bySplit: bySplit(events15mProxy, 'STRONG_LONG'),
    STRONG_SHORT_bySplit: bySplit(events15mProxy, 'STRONG_SHORT'),
    STRONG_LONG_byTier: byTier(events15mProxy, 'STRONG_LONG'),
    STRONG_SHORT_byTier: byTier(events15mProxy, 'STRONG_SHORT'),
    STRONG_LONG_byMonth: byMonth(events15mProxy, 'STRONG_LONG'),
    STRONG_SHORT_byMonth: byMonth(events15mProxy, 'STRONG_SHORT'),
    STRONG_LONG_scan18: summarizeEvents(slProxy.filter((e) => e.inScan18)),
    STRONG_SHORT_scan18: summarizeEvents(ssProxy.filter((e) => e.inScan18)),
    mobility: {
      STRONG_LONG_vs_MOB_UP_8H: matchMobility(slProxy, allMob.ups8, 1),
      STRONG_LONG_vs_MOB_UP_24H: matchMobility(slProxy, allMob.ups24, 1),
      STRONG_LONG_scan18_vs_MOB_UP_8H: matchMobility(slProxy.filter((e) => e.inScan18), allMob.ups8, 1),
      STRONG_SHORT_vs_MOB_DN_8H: matchMobility(ssProxy, allMob.dns8, -1),
      STRONG_SHORT_vs_MOB_DN_24H: matchMobility(ssProxy, allMob.dns24, -1),
      STRONG_SHORT_scan18_vs_MOB_DN_8H: matchMobility(ssProxy.filter((e) => e.inScan18), allMob.dns8, -1),
    },
  },
  controlA_15m_realCvd: {
    portfolioAll: simPortfolio(events15mReal),
    portfolioScan18: simPortfolio(events15mReal.filter((e) => e.inScan18)),
    byState: byState(events15mReal),
    mobility: {
      STRONG_LONG_vs_MOB_UP_8H: matchMobility(slReal, allMob.ups8, 1),
      STRONG_SHORT_vs_MOB_DN_8H: matchMobility(ssReal, allMob.dns8, -1),
    },
  },
  mobilityCounts: { ups8: allMob.ups8.length, dns8: allMob.dns8.length, ups24: allMob.ups24.length, dns24: allMob.dns24.length },
};

await fs.writeFile(path.join(RESULTS, '01_baseline_summary.json'), JSON.stringify(summary, null, 2));
await fs.writeFile(path.join(RESULTS, '01_events_15m.json'), JSON.stringify({ proxy: events15mProxy, real: events15mReal }));
await fs.writeFile(path.join(RESULTS, '01_mobility_episodes.json'), JSON.stringify(allMob));

console.log('\n=== 01 BASELINE SUMMARY ===');
console.log('1h PARITY:', JSON.stringify(summary.phase212_1h_parity));
console.log('WATERFALL:', JSON.stringify(wf));
console.log('15m PROXY ALL:', JSON.stringify(summary.controlA_15m_proxy.portfolioAll), '| SCAN18:', JSON.stringify(summary.controlA_15m_proxy.portfolioScan18));
console.log('15m PROXY SL:', JSON.stringify(summary.controlA_15m_proxy.byState.STRONG_LONG));
console.log('15m PROXY SS:', JSON.stringify(summary.controlA_15m_proxy.byState.STRONG_SHORT));
console.log('15m REAL CVD SL:', JSON.stringify(summary.controlA_15m_realCvd.byState.STRONG_LONG));
console.log('15m REAL CVD SS:', JSON.stringify(summary.controlA_15m_realCvd.byState.STRONG_SHORT));
console.log('MOBILITY SL vs UP8:', JSON.stringify(summary.controlA_15m_proxy.mobility.STRONG_LONG_vs_MOB_UP_8H));
console.log('MOBILITY SS vs DN8:', JSON.stringify(summary.controlA_15m_proxy.mobility.STRONG_SHORT_vs_MOB_DN_8H));
console.log(`Total runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
