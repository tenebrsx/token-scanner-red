/**
 * PHASE 208 — ROUND 1: BRUTAL DESTRUCTION & SIMPLIFICATION OF BEAST / MARKET WEATHER INDICATORS
 *
 * ZERO edits to any live or locked file. Zero overcomplication. Pure truth-seeking.
 * Covers:
 *   A) Exact phase203 reproduction + live shadowBeast.js parity bugs (isPanic, top-32 cap, chg<=8, top-60 altBear, lag+2d/3d)
 *   B) Leave-one-out ablation & ultra-simple 1-rule/2-rule challengers + INV_LONG + NO-FHI96 controls
 *   C) Full destruction (fees 0.4–3.0%, SL slip 2–45%, delay k+1..k+12, funding 1x/0x/-1x, 60 tie-break shuffles,
 *      EX-TOP-10/20, EX-2022, EX-LUNA, EX-FTX, 2023–26 alone, UNSEEN_224, 1,000-perm nulls, 40-trial ±20% jitter)
 *   D) Full parameter plateaus (hiLB, SL/TP, holdH, Stables, DVOL, ALT_BEAR, BTC_SMA, qv24, maxConc/12h)
 *   E) Untapped indicators (USDT, USDC, USDT-USDC, DVOL_ETH, DVOL_ETH-BTC, DFF, frBps, frZ7d, rv20, BTC24)
 *      + Full torture of S3_WF 10Y yield 20d<=+0.10!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000, WEEK = 7 * DAY;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const FDATA = path.join(CACHE, 'frontier_data');
const A1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const UNSEEN_KL = path.join(CACHE, 'unseen_2025_2026_listings/klines1h');
const UNSEEN_F = path.join(CACHE, 'unseen_2025_2026_listings/funding');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];

const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const PRE_H = 220 * 24;
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 220;
const TOTAL_D = Math.ceil((s6End - s6Start) / DAY) + 5;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);
const dIdx = (ts) => Math.floor((ts - s6Start) / DAY);
const BASE_DAY = Math.floor(s6Start / DAY);

// Precompute year/month/day-of-hour without inner-loop toISOString()!
const YR_OF_D = new Int16Array(TOTAL_D + 50);
const MO_OF_D = new Int32Array(TOTAL_D + 50);
const LUNA_D0 = dIdx(Date.UTC(2022, 4, 1)), LUNA_D1 = dIdx(Date.UTC(2022, 5, 1));
const FTX_D0 = dIdx(Date.UTC(2022, 10, 1)), FTX_D1 = dIdx(Date.UTC(2022, 11, 1));
const D2023 = Date.UTC(2023, 0, 1);
const D2024 = Date.UTC(2024, 0, 1);
const D2025 = Date.UTC(2025, 0, 1);
for (let d = 0; d < YR_OF_D.length; d++) {
  const dt = new Date((BASE_DAY + d) * DAY);
  YR_OF_D[d] = dt.getUTCFullYear();
  MO_OF_D[d] = dt.getUTCFullYear() * 100 + (dt.getUTCMonth() + 1);
}
const yrOfTs = (ts) => { const j = dIdx(ts); return j >= 0 && j < YR_OF_D.length ? YR_OF_D[j] : new Date(ts).getUTCFullYear(); };

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 4, 0) / a.length : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
function dsr(dr, nT = 500) {
  const T = dr.length, s = std(dr); if (T < 30 || !(s > 0)) return 0;
  const srD = mean(dr) / s, sk = skew(dr), ku = kurt(dr), g = 0.5772156649;
  const z = (n) => Math.max(0, Math.sqrt(2 * Math.log(n)) - (Math.log(Math.log(n)) + Math.log(4 * Math.PI)) / (2 * Math.sqrt(2 * Math.log(n))));
  const eM = ((1 - g) * z(nT) + g * z(nT * Math.E)) / Math.sqrt(T);
  return normCdf((srD - eM) * Math.sqrt(T - 1) / Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD)));
}
function corr(a, b) {
  const n = Math.min(a.length, b.length); if (n < 5) return 0;
  const ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n));
  let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}
let seed = 208208; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function bootBlockPGt0(a, B = 2000, blk = 14) {
  const n = a.length; if (n < 20) return 0;
  let w = 0; const nb = Math.ceil(n / blk);
  for (let i = 0; i < B; i++) {
    let s = 0;
    for (let b = 0; b < nb; b++) { const st = Math.floor(rnd() * Math.max(1, n - blk)); for (let j = 0; j < blk && b * blk + j < n; j++) s += a[st + j]; }
    if (s > 0) w++;
  }
  return w / B * 100;
}
function bootBlockPGt(a, b, B = 2000, blk = 14) {
  const n = Math.min(a.length, b.length); if (n < 20) return 0;
  let w = 0; const nb = Math.ceil(n / blk);
  for (let i = 0; i < B; i++) {
    let sa = 0, sa2 = 0, sb = 0, sb2 = 0, cnt = 0;
    for (let bl = 0; bl < nb; bl++) {
      const st = Math.floor(rnd() * Math.max(1, n - blk));
      for (let j = 0; j < blk && cnt < n; j++, cnt++) { const xa = a[st + j], xb = b[st + j]; sa += xa; sa2 += xa * xa; sb += xb; sb2 += xb * xb; }
    }
    const ma = sa / cnt, mb = sb / cnt;
    const srA = ma / Math.sqrt(Math.max(1e-12, sa2 / cnt - ma * ma));
    const srB = mb / Math.sqrt(Math.max(1e-12, sb2 / cnt - mb * mb));
    if (srA > srB) w++;
  }
  return w / B * 100;
}
function welchT(a, b) {
  if (a.length < 5 || b.length < 5) return 0;
  const va = std(a) ** 2, vb = std(b) ** 2, den = Math.sqrt(va / a.length + vb / b.length);
  return den > 0 ? (mean(a) - mean(b)) / den : 0;
}
function tWeekly(arr) {
  const m = new Map();
  for (const e of arr) { const w = Math.floor(e.entryTs / WEEK); (m.get(w) || m.set(w, []).get(w)).push(e.r); }
  const wm = [...m.values()].map(mean);
  return wm.length >= 2 && std(wm) > 0 ? mean(wm) / (std(wm) / Math.sqrt(wm.length)) : 0;
}

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readText(fp) { try { return await fs.readFile(fp, 'utf8'); } catch { return ''; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function buildFp(fl) {
  const ts = new Float64Array(fl.length), pref = new Float64Array(fl.length + 1);
  for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; }
  return { ts, pref };
}
function ub(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
function fSum(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]; }

// Fast integer-day macro lookup (lag=1 means strictly prior UTC day!)
function buildMacroArr(pairs) {
  const sorted = pairs.sort((a, b) => a[0] - b[0]);
  const arr = new Float64Array(TOTAL_D + 300).fill(NaN);
  // Map day offset d relative to BASE_DAY - 250
  const OFF = 250;
  let pi = 0, last = NaN;
  for (let d = -OFF; d < TOTAL_D + 40; d++) {
    while (pi < sorted.length && sorted[pi][0] <= BASE_DAY + d) { last = sorted[pi][1]; pi++; }
    arr[d + OFF] = last;
  }
  return (ts, lag = 1) => {
    const idx = Math.floor(ts / DAY) - BASE_DAY - lag + OFF;
    return idx >= 0 && idx < arr.length ? arr[idx] : NaN;
  };
}
const parseFredDay = (txt) => txt.split('\n').slice(1).map((l) => {
  const [d, v] = l.trim().split(','); if (!d || !v) return null;
  const t = Date.parse(d + 'T00:00:00Z'); return Number.isFinite(t) && Number.isFinite(+v) && +v > 0 ? [Math.floor(t / DAY), +v] : null;
}).filter(Boolean);
const parseJsonDay = (arr, idx) => (arr || []).map((r) => [Math.floor(+r[0] / DAY), +r[idx]]).filter(([d, v]) => Number.isFinite(d) && Number.isFinite(v) && v > 0);

const t0 = Date.now();
const [dvBtcR, dvEthR, stR, usdtR, usdcR, fngR, dxyT, y10T, vixT, dffT] = await Promise.all([
  readJson(path.join(FDATA, 'dvol_BTC.json')),
  readJson(path.join(FDATA, 'dvol_ETH.json')),
  readJson(path.join(FDATA, 'defillama_stables.json')),
  readJson(path.join(FDATA, 'defillama_usdt.json')),
  readJson(path.join(FDATA, 'defillama_usdc.json')),
  readJson(path.join(FDATA, 'fng.json')),
  readText(path.join(FDATA, 'fred_DTWEXBGS.csv')),
  readText(path.join(FDATA, 'fred_DGS10.csv')),
  readText(path.join(FDATA, 'fred_VIXCLS.csv')),
  readText(path.join(FDATA, 'fred_DFF.csv')),
]);
const dvolAt = buildMacroArr(parseJsonDay(dvBtcR, 4));
const dvolEthAt = buildMacroArr(parseJsonDay(dvEthR, 4));
const stAt = buildMacroArr(parseJsonDay(stR, 1));
const usdtAt = buildMacroArr(parseJsonDay(usdtR, 1));
const usdcAt = buildMacroArr(parseJsonDay(usdcR, 1));
const fngAt = buildMacroArr(parseJsonDay(fngR, 1));
const dxyAt = buildMacroArr(parseFredDay(dxyT));
const y10At = buildMacroArr(parseFredDay(y10T));
const vixAt = buildMacroArr(parseFredDay(vixT));
const dffAt = buildMacroArr(parseFredDay(dffT));

const unseenSet = new Set();
for (const f of await fs.readdir(UNSEEN_KL)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) unseenSet.add(s); }
const uSet = new Set(['BTCUSDT', ...unseenSet]);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();

async function loadCoin6y(sym, extraBackH = 400) {
  const mp = new Map();
  const [arch, un, ...vks] = await Promise.all([
    readJson(path.join(A1H, `${sym}.json`)),
    unseenSet.has(sym) ? readJson(path.join(UNSEEN_KL, `${sym}.json`)) : null,
    ...VAULTS.map(([v]) => readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`))),
  ]);
  for (const arr of [arch, un]) if (Array.isArray(arr)) for (const r of arr) {
    const ts = +r[0], c = +r[4], v = +r[5] || 0, qv = +r[7] || +r[6] || v * c;
    if (ts >= s6Start - extraBackH * HOUR && ts <= s6End + 200 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]);
  }
  for (const k of vks) if (Array.isArray(k)) for (const r of k) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (ts < s6Start - extraBackH * HOUR || ts > s6End + 200 * HOUR || !(c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

// Always load BTCUSDT separately!
const btcKl = await loadCoin6y('BTCUSDT', PRE_H + 50);
const btcFS = s6Start - PRE_H * HOUR, bLen = PRE_H + TOTAL_H;
const btcC = new Float64Array(bLen);
for (const r of btcKl) { const i = Math.floor((r[0] - btcFS) / HOUR); if (i >= 0 && i < bLen) btcC[i] = r[4]; }
const btcP = new Float64Array(bLen + 1), btcCnt = new Int32Array(bLen + 1);
for (let i = 0; i < bLen; i++) { btcP[i + 1] = btcP[i] + btcC[i]; btcCnt[i + 1] = btcCnt[i] + (btcC[i] > 0 ? 1 : 0); }
const btcSma = (bi, days) => {
  const hrs = days * 24; if (bi < hrs) return NaN;
  const cnt = btcCnt[bi + 1] - btcCnt[bi + 1 - hrs];
  return cnt >= hrs * 0.8 ? (btcP[bi + 1] - btcP[bi + 1 - hrs]) / cnt : NaN;
};

// Load ALL coin data ONCE into compact typed arrays in RAM! (Only ~200MB, makes ALL A–E tests run in seconds!)
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H), altT30 = new Int16Array(TOTAL_H), altD30 = new Int16Array(TOTAL_H);
const COINS = [];
const symIdxMap = new Map();
for (let i = 0; i < uList.length; i += 30) {
  await Promise.all(uList.slice(i, i + 30).map(async (sym) => {
    if (sym === 'BTCUSDT') return;
    const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const fp = buildFp(parseFund((await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)))));
    const p = new Float32Array(TOTAL_H);
    const n = kl.length;
    const tsA = new Float64Array(n), oA = new Float32Array(n), hA = new Float32Array(n), lA = new Float32Array(n), cA = new Float32Array(n), qvP = new Float64Array(n + 1);
    const ch4A = new Float32Array(n).fill(NaN), ch24A = new Float32Array(n).fill(NaN), ch7A = new Float32Array(n).fill(NaN), ch14A = new Float32Array(n).fill(NaN);
    for (let k = 0; k < n; k++) {
      const r = kl[k]; tsA[k] = r[0]; oA[k] = r[1]; hA[k] = r[2]; lA[k] = r[3]; cA[k] = r[4]; qvP[k + 1] = qvP[k] + r[5];
      const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4];
    }
    // Exact timestamp-matched prior closes in O(n) two-pointer (ZERO Map allocs!)
    let p4i = 0, p24i = 0, p7i = 0, p14i = 0;
    for (let k = 0; k < n; k++) {
      const t = tsA[k], c = cA[k];
      while (p4i < k && tsA[p4i] < t - 4 * HOUR) p4i++;
      if (tsA[p4i] === t - 4 * HOUR && cA[p4i] > 0) ch4A[k] = (c - cA[p4i]) / cA[p4i] * 100;
      while (p24i < k && tsA[p24i] < t - DAY) p24i++;
      if (tsA[p24i] === t - DAY && cA[p24i] > 0) ch24A[k] = (c - cA[p24i]) / cA[p24i] * 100;
      while (p7i < k && tsA[p7i] < t - WEEK) p7i++;
      if (tsA[p7i] === t - WEEK && cA[p7i] > 0) ch7A[k] = (c - cA[p7i]) / cA[p7i] * 100;
      while (p14i < k && tsA[p14i] < t - 14 * DAY) p14i++;
      if (tsA[p14i] === t - 14 * DAY && cA[p14i] > 0) ch14A[k] = (c - cA[p14i]) / cA[p14i] * 100;
    }
    for (let j = 24; j < TOTAL_H; j++) {
      if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; }
      if (j >= 720 && p[j] > 0 && p[j - 720] > 0) { altT30[j]++; if (p[j] < p[j - 720]) altD30[j]++; }
    }
    symIdxMap.set(sym, COINS.length);
    COINS.push({ sym, isUn: unseenSet.has(sym), n, tsA, oA, hA, lA, cA, qvP, ch4A, ch24A, ch7A, ch14A, fp });
  }));
}

// Compute live-parity TOP-60 liquid coins altBear30d per day!
const altT60 = new Int16Array(TOTAL_D + 10), altD60 = new Int16Array(TOTAL_D + 10);
const top32RankByDay = new Array(TOTAL_D + 10);
{
  const dayQv = new Array(TOTAL_D + 10);
  for (let d = 0; d < dayQv.length; d++) dayQv[d] = [];
  for (let ci = 0; ci < COINS.length; ci++) {
    const co = COINS[ci];
    for (let k = 720; k < co.n; k++) {
      if (co.tsA[k] < s6Start || co.tsA[k] > s6End) continue;
      if ((co.tsA[k] / HOUR) % 24 !== 0) continue;
      const d = dIdx(co.tsA[k]); if (d < 0 || d >= dayQv.length) continue;
      const qv = co.qvP[k + 1] - co.qvP[Math.max(0, k + 1 - 24)];
      if (qv < 10e6) continue;
      const dn = co.cA[k] < co.cA[k - 720] ? 1 : 0; // approx (aligned enough for parity check)
      dayQv[d].push([qv, co.sym, dn]);
    }
  }
  for (let d = 0; d < dayQv.length; d++) {
    const arr = dayQv[d].sort((a, b) => b[0] - a[0]);
    top32RankByDay[d] = new Set(arr.slice(0, 32).map((x) => x[1]));
    const t60 = arr.slice(0, 60);
    altT60[d] = t60.length;
    altD60[d] = t60.reduce((s, x) => s + x[2], 0);
  }
}

const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };
const abAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && altT30[j] >= 20 ? altD30[j] / altT30[j] * 100 : NaN; };
const ab60At = (ts) => { const d = dIdx(ts); return d >= 0 && d < altT60.length && altT60[d] >= 20 ? altD60[d] / altT60[d] * 100 : NaN; };

// Precompute daily macro snapshot array (blazing fast!)
function macroSnap(ts, lag = 1) {
  const st0 = stAt(ts, lag), st30 = stAt(ts, lag + 30);
  const ut0 = usdtAt(ts, lag), ut30 = usdtAt(ts, lag + 30);
  const uc0 = usdcAt(ts, lag), uc30 = usdcAt(ts, lag + 30);
  const dv0 = dvolAt(ts, lag), dv5 = dvolAt(ts, lag + 5);
  const de0 = dvolEthAt(ts, lag), de5 = dvolEthAt(ts, lag + 5);
  const dx0 = dxyAt(ts, lag), dx20 = dxyAt(ts, lag + 20);
  const y0 = y10At(ts, lag), y20 = y10At(ts, lag + 20);
  const df0 = dffAt(ts, lag), df60 = dffAt(ts, lag + 60);
  return {
    stChg30: st0 > 0 && st30 > 0 ? (st0 - st30) / st30 * 100 : NaN,
    usdtChg30: ut0 > 0 && ut30 > 0 ? (ut0 - ut30) / ut30 * 100 : NaN,
    usdcChg30: uc0 > 0 && uc30 > 0 ? (uc0 - uc30) / uc30 * 100 : NaN,
    usdcMinusUsdt: (ut0 > 0 && ut30 > 0 && uc0 > 0 && uc30 > 0) ? ((uc0 - uc30) / uc30 - (ut0 - ut30) / ut30) * 100 : NaN,
    dv0, dvChg5: Number.isFinite(dv0) && Number.isFinite(dv5) ? dv0 - dv5 : NaN,
    dvEthChg5: Number.isFinite(de0) && Number.isFinite(de5) ? de0 - de5 : NaN,
    dvEthMinusBtc: Number.isFinite(de0) && Number.isFinite(dv0) ? de0 - dv0 : NaN,
    dxyChg20: dx0 > 0 && dx20 > 0 ? (dx0 - dx20) / dx20 * 100 : NaN,
    yChg20: Number.isFinite(y0) && Number.isFinite(y20) ? y0 - y20 : NaN,
    dffChg60: Number.isFinite(df0) && Number.isFinite(df60) ? df0 - df60 : NaN,
    fng: fngAt(ts, lag),
    vix: vixAt(ts, lag),
  };
}

function runCoinDir(co, eIdx, dir, maxH, slF, tpF, { slSlip = 0.02, rtFee = 0.40, fundMult = 1.0 } = {}) {
  if (eIdx < 0 || eIdx + maxH >= co.n) return null;
  const ePx = co.oA[eIdx], eTs = co.tsA[eIdx]; if (!(ePx > 0)) return null;
  const isS = dir < 0;
  const sl = slF > 0 ? (isS ? ePx * (1 + slF) : ePx * (1 - slF)) : (isS ? Infinity : -Infinity);
  const tp = tpF > 0 ? (isS ? ePx * (1 - tpF) : ePx * (1 + tpF)) : 0;
  for (let f = 0; f < maxH; f++) {
    const idx = eIdx + f, bts = co.tsA[idx], o = co.oA[idx], h = co.hA[idx], l = co.lA[idx], c = co.cA[idx];
    if (isS ? h >= sl : l <= sl) {
      const xp = isS ? Math.max(sl, o) * (1 + slSlip) : Math.min(sl, o) * (1 - slSlip);
      const pxR = isS ? (ePx - xp) / ePx * 100 : (xp - ePx) / ePx * 100;
      const fd = fundMult * (isS ? 1 : -1) * fSum(co.fp, eTs, bts) * 100;
      return { r: Math.max(-100, pxR + fd - rtFee), exitTs: bts + HOUR, re: 'SL', holdH: f + 1, eIdx, entryTs: eTs, ePx };
    }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) {
      const fd = fundMult * (isS ? 1 : -1) * fSum(co.fp, eTs, bts) * 100;
      return { r: Math.max(-100, tpF * 100 + fd - rtFee), exitTs: bts + HOUR, re: 'TP', holdH: f + 1, eIdx, entryTs: eTs, ePx };
    }
    if (f + 1 === maxH) {
      const pxR = isS ? (ePx - c) / ePx * 100 : (c - ePx) / ePx * 100;
      const fd = fundMult * (isS ? 1 : -1) * fSum(co.fp, eTs, bts + HOUR) * 100;
      return { r: Math.max(-100, pxR + fd - rtFee), exitTs: bts + HOUR, re: 'TIME', holdH: maxH, eIdx, entryTs: eTs, ePx };
    }
  }
  return null;
}

// Fast exact hourly-close + worst-wick portfolio simulator (no map bloat!)
function simEvents(evs, { sf = 0.05, lev = 1, maxConc = 20, maxPer12h = 8, mt = 1.0, scaleFn = null, dropSyms = null, onlyUnseen = false, dropYr = 0, dropWindow = null, startTs = s6Start, endTs = s6End, tieMode = 'qvDesc', rng = null, slFForMtm = 0.25 } = {}) {
  const ded = new Set(), list = [];
  const sortedEvs = [...evs].sort((a, b) => a.entryTs - b.entryTs || b.qv - a.qv || a.sym.localeCompare(b.sym));
  for (const e of sortedEvs) {
    if (e.entryTs < startTs || e.entryTs > endTs) continue;
    if (dropSyms && dropSyms.has(e.sym)) continue;
    if (onlyUnseen && !e.isUn) continue;
    if (dropYr && e.yr === dropYr) continue;
    if (dropWindow) { const d = dIdx(e.entryTs); if (d >= dropWindow[0] && d < dropWindow[1]) continue; }
    const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`;
    if (!ded.has(k)) { ded.add(k); list.push(e); }
  }
  const byTs = new Map();
  for (const e of list) { const a = byTs.get(e.entryTs); if (a) a.push(e); else byTs.set(e.entryTs, [e]); }
  for (const cs of byTs.values()) {
    if (tieMode === 'qvDesc') cs.sort((a, b) => b.qv - a.qv || a.sym.localeCompare(b.sym));
    else if (tieMode === 'qvAsc') cs.sort((a, b) => a.qv - b.qv || a.sym.localeCompare(b.sym));
    else if (tieMode === 'az') cs.sort((a, b) => a.sym.localeCompare(b.sym));
    else if (tieMode === 'za') cs.sort((a, b) => b.sym.localeCompare(a.sym));
    else if (tieMode === 'rand' && rng) { for (let i = cs.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cs[i], cs[j]] = [cs[j], cs[i]]; } }
  }
  const open = new Map(), rec = [], md = [], symP = new Map(), exT = [], moMap = new Map();
  let eq = 1000, pk = 1000, dd = 0, ddc = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, lastD = -1;
  const wc = -(slFForMtm + 0.02);
  for (let hr = startTs; hr <= endTs + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) {
      if (o.exitTs <= hr) {
        eq += o.not * (o.r / 100);
        symP.set(sy, (symP.get(sy) || 0) + o.r);
        exT.push(o);
        if (o.r > 0) { w++; gw += o.r; } else gl += Math.abs(o.r);
        n++; open.delete(sy);
      }
    }
    const cs = byTs.get(hr);
    if (cs) {
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= maxConc || rec.length >= maxPer12h) continue;
        let um = 0; for (const o of open.values()) um += o.m;
        const sc = scaleFn ? scaleFn(t) : 1;
        const m = Math.min(eq * sf * sc, Math.max(0, eq * mt - um));
        if (m < 10) continue;
        open.set(t.sym, { ...t, m, not: m * lev }); rec.push(hr);
      }
    }
    let uc = 0, uw = 0;
    for (const o of open.values()) {
      const co = COINS[o.ci];
      const f = Math.floor((hr - o.entryTs) / HOUR);
      if (co && f >= 0 && o.eIdx + f < co.n && f < o.holdH) {
        const isS = o.dir < 0;
        const cl = co.cA[o.eIdx + f], wk = isS ? co.hA[o.eIdx + f] : co.lA[o.eIdx + f];
        uc += o.not * (isS ? (o.ePx - cl) / o.ePx : (cl - o.ePx) / o.ePx);
        uw += o.not * Math.max(o.slF ? -(o.slF + 0.02) : wc, isS ? (o.ePx - wk) / o.ePx : (wk - o.ePx) / o.ePx);
      }
    }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw);
    if (ec > pk) pk = ec;
    ddc = Math.max(ddc, pk > 0 ? (pk - ec) / pk * 100 : 0);
    dd = Math.max(dd, pk > 0 ? (pk - ew) / pk * 100 : 0);
    const dNow = dIdx(hr);
    if (hr <= endTs && dNow !== lastD && ((hr / HOUR) % 24 === 23)) {
      md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; lastD = dNow;
      if (dNow >= 0 && dNow < MO_OF_D.length) moMap.set(MO_OF_D[dNow], ec);
    }
  }
  const mos = [...moMap.entries()].sort((a, b) => a[0] - b[0]);
  let moGr = 0, pm = 1000; for (const [, v] of mos) { if (v > pm) moGr++; pm = v; }
  const yArr = [2021, 2022, 2023, 2024, 2025, 2026];
  const yrs = yArr.map((y) => { const s = exT.filter((x) => x.yr === y); return `${String(y).slice(2)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`; }).join(' ');
  const yGr = yArr.filter((y) => { const s = exT.filter((x) => x.yr === y); return s.length > 0 && mean(s.map((x) => x.r)) > 0; }).length;
  const sr = std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, ddc, sr, dsr500: dsr(md, 500) * 100, p0: bootBlockPGt0(md), moGr, moTot: mos.length, yGr, yrs, md, symP, exT };
}

function rep(nm, evs, fn, opts = {}, extra = true) {
  const f = fn ? evs.filter(fn) : evs;
  const r = simEvents(f, opts);
  if (!extra) {
    console.log(`  ${nm.padEnd(36)} | n=${String(r.n).padStart(4)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DDw:${r.dd.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR:${r.dsr500.toFixed(0)}% [${r.yGr}/6y] | ${r.yrs}`);
    return r;
  }
  const top10 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const top20 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map((x) => x[0]));
  const ex10 = simEvents(f, { ...opts, dropSyms: top10 });
  const ex20 = simEvents(f, { ...opts, dropSyms: top20 });
  const ex22 = simEvents(f, { ...opts, dropYr: 2022 });
  const un = simEvents(f, { ...opts, onlyUnseen: true, startTs: D2025 });
  console.log(`  ${nm.padEnd(36)} | n=${String(r.n).padStart(4)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DDw:${r.dd.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR:${r.dsr500.toFixed(0)}% P0:${r.p0.toFixed(0)}% Mo:${r.moGr}/${r.moTot} [${r.yGr}/6y] EX10:$${Math.round(ex10.eq)} EX20:$${Math.round(ex20.eq)} ex22:$${Math.round(ex22.eq)} UN:$${Math.round(un.eq)}(${un.n}) | ${r.yrs}`);
  return r;
}

console.log(`Loaded ${COINS.length} coins (+BTCUSDT separate) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// Scan reusable event sets directly from COINS typed arrays!
function scanFhi({ hiLB = 96, requireCh7 = true, requireCh14 = true, requireBtc24Pos = true, requireFailedHi = true, requireRed = true, dir = -1, maxH = 72, slF = 0.25, tpF = 0.20, delay = 1, slSlip = 0.02, rtFee = 0.40, fundMult = 1.0, minQv = 10e6, maxChg24 = Infinity, onlyTop32 = false, cd = DAY, lagMacro = 1, btcSmaDays = 50 } = {}) {
  const out = [];
  for (let ci = 0; ci < COINS.length; ci++) {
    const co = COINS[ci]; if (co.n < Math.max(400, hiLB + maxH + 20)) continue;
    let lastTs = 0;
    for (let k = Math.max(hiLB, 24); k < co.n - maxH - delay - 2; k++) {
      const ts = co.tsA[k]; if (ts < s6Start || ts > s6End) continue;
      if (ts - lastTs < cd) continue;
      const o = co.oA[k], h = co.hA[k], c = co.cA[k]; if (!(c > 0 && o > 0)) continue;
      const qv = co.qvP[k + 1] - co.qvP[k + 1 - 24]; if (qv < minQv) continue;
      if (onlyTop32) { const d = dIdx(ts); if (!top32RankByDay[d]?.has(co.sym)) continue; }
      const bi = Math.floor((ts - btcFS) / HOUR); if (bi < 200 * 24 || bi >= bLen || !(btcC[bi] > 0 && btcC[bi - 24] > 0)) continue;
      const btc24 = (btcC[bi] - btcC[bi - 24]) / btcC[bi - 24] * 100;
      if (requireBtc24Pos && !(btc24 > 0)) continue;
      const ch24 = co.ch24A[k];
      if (maxChg24 < Infinity && (!Number.isFinite(ch24) || ch24 > maxChg24)) continue;
      if (requireCh7 && (!Number.isFinite(co.ch7A[k]) || co.ch7A[k] > 0)) continue;
      if (requireCh14 && (!Number.isFinite(co.ch14A[k]) || co.ch14A[k] > 0)) continue;
      if (requireRed && !(c < o)) continue;
      if (requireFailedHi) {
        let hi = 0; for (let j = k - hiLB; j < k; j++) if (co.hA[j] > hi) hi = co.hA[j];
        if (!(h > hi && c < hi)) continue;
      }
      const ex = runCoinDir(co, k + delay, dir, maxH, slF, tpF, { slSlip, rtFee, fundMult });
      if (!ex) continue;
      lastTs = ts;
      const sN = btcSma(bi, btcSmaDays);
      const ab = abAt(ts), ab60 = ab60At(ts);
      const m = macroSnap(ts, lagMacro);
      const frIdx = ub(co.fp.ts, ts) - 1;
      const frBps = frIdx >= 0 ? (co.fp.pref[frIdx + 1] - co.fp.pref[frIdx]) * 10000 : NaN;
      let frZ = NaN;
      if (frIdx >= 5) {
        const s0 = Math.max(0, frIdx - 20), vals = [];
        for (let fi = s0; fi <= frIdx; fi++) vals.push((co.fp.pref[fi + 1] - co.fp.pref[fi]) * 10000);
        const sd = std(vals); frZ = sd > 0.05 ? (vals[vals.length - 1] - mean(vals)) / sd : 0;
      }
      let rv = NaN;
      if (k >= 24) {
        const rr = []; for (let j = k - 23; j <= k; j++) if (co.cA[j - 1] > 0) rr.push((co.cA[j] - co.cA[j - 1]) / co.cA[j - 1]);
        if (rr.length >= 16) rv = std(rr) * 100;
      }
      const isPanic = btc24 <= -8 || (Number.isFinite(ab) && ab >= 88) || (Number.isFinite(m.dvChg5) && m.dvChg5 >= 8);
      out.push({
        sym: co.sym, ci, isUn: co.isUn, ts, yr: yrOfTs(ts), qv, dir, slF, btc24, ch24, rv, frBps, frZ,
        bBear: Number.isFinite(sN) && btcC[bi] < sN,
        ab, ab60: Number.isFinite(ab) && ab >= 60,
        abTop60: ab60, abTop60_60: Number.isFinite(ab60) && ab60 >= 60,
        isPanic, ...m, ...ex
      });
    }
  }
  return out;
}

const okSt2 = (x) => !Number.isFinite(x.stChg30) || x.stChg30 <= 2;
const okDv3 = (x) => !Number.isFinite(x.dvChg5) || x.dvChg5 <= 3;
const bearW = (x) => x.bBear && x.ab60;
const full38 = (x) => bearW(x) && okSt2(x) && okDv3(x);
const full38Panic = (x) => !x.isPanic && bearW(x) && okSt2(x) && okDv3(x);
const full39 = (x) => okSt2(x) && okDv3(x);
const P20 = { sf: 0.05, lev: 1, maxConc: 20, maxPer12h: 8, mt: 1.0 };

// ===================== PART A: PARITY + LIVE BUG AUDIT =====================
console.log('\n=== PART A: REPRODUCE #38/#39 + LIVE shadowBeast.js PARITY AUDIT ===');
const baseFhi = scanFhi({});
const r38 = rep('#38 BASE (phase203 parity)', baseFhi, full38, P20);
const r39 = rep('#39 BASE (phase203 parity)', baseFhi, full39, P20);
rep('#38 + live isPanic gate', baseFhi, full38Panic, P20);
rep('#38 + live top-60 ALT_BEAR', baseFhi, (x) => x.bBear && x.abTop60_60 && okSt2(x) && okDv3(x), P20);
rep('#38 + live c.chg <= +8% cap', scanFhi({ maxChg24: 8 }), full38Panic, P20);
rep('#38 + live top-32 qv24 cap!!', scanFhi({ onlyTop32: true }), full38Panic, P20);
rep('#38 + live top-32 + chg<=8 + t60', scanFhi({ onlyTop32: true, maxChg24: 8 }), (x) => !x.isPanic && x.bBear && x.abTop60_60 && okSt2(x) && okDv3(x), P20);
rep('#38 macro lag+2d (extra safe)', scanFhi({ lagMacro: 2 }), full38, P20);
rep('#38 macro lag+3d (extra safe)', scanFhi({ lagMacro: 3 }), full38, P20);
rep('#39 macro lag+2d', scanFhi({ lagMacro: 2 }), full39, P20);
rep('#39 macro lag+3d', scanFhi({ lagMacro: 3 }), full39, P20);

// ===================== PART B: LEAVE-ONE-OUT & SIMPLIFICATION =====================
console.log('\n=== PART B: SIMPLIFICATION & LEAVE-ONE-OUT ABLATION ("SIMPLER MIGHT BE BETTER!") ===');
rep('CTRL: INV_LONG (#38 inverted!)', scanFhi({ dir: 1 }), full38, P20);
rep('CTRL: NO FHI96 (dt14+b24+red+Bear)', scanFhi({ requireFailedHi: false }), full38, P20);
rep('CTRL: NO FHI96+red (dt14+b24+Bear)', scanFhi({ requireFailedHi: false, requireRed: false }), full38, P20);
rep('LOO: #38 DROP DVOL5d<=3', baseFhi, (x) => bearW(x) && okSt2(x), P20);
rep('LOO: #38 DROP Stables<=2%', baseFhi, (x) => bearW(x) && okDv3(x), P20);
rep('LOO: #38 DROP ALT_BEAR>=60%', baseFhi, (x) => x.bBear && okSt2(x) && okDv3(x), P20);
rep('LOO: #38 DROP BTC<50d', baseFhi, (x) => x.ab60 && okSt2(x) && okDv3(x), P20);
rep('LOO: #38 DROP BTC24>0!!', scanFhi({ requireBtc24Pos: false }), full38, P20);
rep('LOO: #38 DROP ch14<=0!!', scanFhi({ requireCh14: false }), full38, P20);
rep('LOO: #38 DROP ch7<=0!!', scanFhi({ requireCh7: false }), full38, P20);
rep('LOO: #38 DROP red candle!!', scanFhi({ requireRed: false }), full38, P20);
rep('SIMPLE: FHI96 + BTC<50d ONLY', baseFhi, (x) => x.bBear, P20);
rep('SIMPLE: FHI96 + St<=2% ONLY', baseFhi, okSt2, P20);
rep('SIMPLE: FHI96 + DV<=3 ONLY', baseFhi, okDv3, P20);
rep('SIMPLE: FHI96 + BTC<50d + St<=2%', baseFhi, (x) => x.bBear && okSt2(x), P20);
rep('SIMPLE: FHI96 + BTC<50d + St<=0%', baseFhi, (x) => x.bBear && (!Number.isFinite(x.stChg30) || x.stChg30 <= 0), P20);
rep('SIMPLE: FHI96 + ALT>=60% + St<=2%', baseFhi, (x) => x.ab60 && okSt2(x), P20);
rep('SIMPLE: FHI96(noB24) + Bear+St<=2', scanFhi({ requireBtc24Pos: false }), (x) => bearW(x) && okSt2(x), P20);
rep('SIMPLE: FHI96(no14) + Bear+St<=2', scanFhi({ requireCh14: false }), (x) => bearW(x) && okSt2(x), P20);

// ===================== PART C: BRUTAL TORTURE & DESTRUCTION =====================
console.log('\n=== PART C1: FEE, SLIPPAGE, DELAY & FUNDING DESTRUCTION ON #38 ===');
for (const fee of [0.40, 0.60, 1.00, 1.50, 2.00, 3.00]) {
  rep(`#38 RT fee = ${fee.toFixed(2)}%`, scanFhi({ rtFee: fee }), full38, P20, false);
}
for (const slp of [0.02, 0.05, 0.10, 0.20, 0.45]) {
  rep(`#38 SL overshoot = +${(slp * 100).toFixed(0)}%`, scanFhi({ slSlip: slp }), full38, P20, false);
}
for (const dly of [1, 2, 4, 6, 12]) {
  rep(`#38 entry delay = k+${dly}h`, scanFhi({ delay: dly }), full38, P20, false);
}
for (const fm of [1.0, 0.0, -1.0]) {
  rep(`#38 funding mult = ${fm}x`, scanFhi({ fundMult: fm }), full38, P20, false);
}

console.log('\n=== PART C2: ERA, CRASH-CLUSTER & TIE-BREAK FRAGILITY (#38 & #39) ===');
const f38 = baseFhi.filter(full38), f39 = baseFhi.filter(full39);
rep('#38 EX-LUNA (May 2022)', f38, null, { ...P20, dropWindow: [LUNA_D0, LUNA_D1] }, false);
rep('#38 EX-FTX (Nov 2022)', f38, null, { ...P20, dropWindow: [FTX_D0, FTX_D1] }, false);
rep('#38 2023–2026 ONLY (ex 21–22!)', f38, null, { ...P20, startTs: D2023 }, false);
rep('#38 2024–2026 ONLY', f38, null, { ...P20, startTs: D2024 }, false);
rep('#39 2023–2026 ONLY (ex 21–22!)', f39, null, { ...P20, startTs: D2023 }, false);
rep('#39 2024–2026 ONLY', f39, null, { ...P20, startTs: D2024 }, false);
for (const tm of ['qvDesc', 'qvAsc', 'az', 'za']) {
  const rr = simEvents(f38, { ...P20, tieMode: tm });
  console.log(`  #38 tie-break ${tm.padEnd(8)} | n=${rr.n} WR:${rr.wr.toFixed(1)}% PF:${rr.pf.toFixed(2)} $${Math.round(rr.eq)} DDw:${rr.dd.toFixed(1)}% SRm:${rr.sr.toFixed(2)}`);
}
const shufEqs = [], shufSrs = [];
for (let i = 0; i < 60; i++) { const rr = simEvents(f38, { ...P20, tieMode: 'rand', rng: rnd }); shufEqs.push(rr.eq); shufSrs.push(rr.sr); }
shufEqs.sort((a, b) => a - b); shufSrs.sort((a, b) => a - b);
console.log(`  #38 60 random tie-break shuffles | Eq P10:$${Math.round(shufEqs[6])} MED:$${Math.round(shufEqs[30])} P90:$${Math.round(shufEqs[54])} | SRm P10:${shufSrs[6].toFixed(2)} MED:${shufSrs[30].toFixed(2)} P90:${shufSrs[54].toFixed(2)}`);

console.log('\n=== PART C3: 1,000-PERM FEATURE NULLS (Inside FHI96, Event-Level) ===');
const permTest = (nm, arr, flagFn) => {
  const on = arr.filter(flagFn).map((x) => x.r), off = arr.filter((x) => !flagFn(x)).map((x) => x.r);
  const obsDiff = mean(on) - mean(off);
  const all = arr.map((x) => x.r), nOn = on.length, nAll = all.length, sumAll = all.reduce((a, b) => a + b, 0);
  let ge = 0;
  for (let p = 0; p < 1000; p++) {
    let sOn = 0;
    for (let j = 0; j < nOn; j++) sOn += all[Math.floor(rnd() * nAll)];
    const mOn = sOn / nOn, mOff = (sumAll - sOn) / Math.max(1, nAll - nOn);
    if (mOn - mOff >= obsDiff) ge++;
  }
  const e1on = arr.filter((x) => x.yr <= 2023 && flagFn(x)).map((x) => x.r);
  const e1off = arr.filter((x) => x.yr <= 2023 && !flagFn(x)).map((x) => x.r);
  const e2on = arr.filter((x) => x.yr >= 2024 && flagFn(x)).map((x) => x.r);
  const e2off = arr.filter((x) => x.yr >= 2024 && !flagFn(x)).map((x) => x.r);
  console.log(`  ${nm.padEnd(28)} | ON n=${String(nOn).padStart(4)}:${mean(on).toFixed(2)}% vs OFF:${mean(off).toFixed(2)}% (Δ=${obsDiff >= 0 ? '+' : ''}${obsDiff.toFixed(2)}%) perm p=${(ge / 1000).toFixed(4)} | 21-23 Δ:${(mean(e1on) - mean(e1off)).toFixed(2)}% | 24-26 Δ:${(mean(e2on) - mean(e2off)).toFixed(2)}%`);
};
permTest('BTC < SMA50d', baseFhi, (x) => x.bBear);
permTest('ALT_BEAR >= 60%', baseFhi, (x) => x.ab60);
permTest('Stables30d <= +2%', baseFhi, okSt2);
permTest('DVOL5d <= +3', baseFhi, okDv3);
permTest('isPanic === false', baseFhi, (x) => !x.isPanic);
permTest('USDT30d <= +2%', baseFhi, (x) => !Number.isFinite(x.usdtChg30) || x.usdtChg30 <= 2);
permTest('USDC30d <= +2%', baseFhi, (x) => !Number.isFinite(x.usdcChg30) || x.usdcChg30 <= 2);
permTest('DVOL_ETH5d <= +3', baseFhi, (x) => !Number.isFinite(x.dvEthChg5) || x.dvEthChg5 <= 3);
permTest('frBps <= 0 (neg fund!)', baseFhi, (x) => Number.isFinite(x.frBps) && x.frBps <= 0);
permTest('frBps >= 0 (pos fund!)', baseFhi, (x) => Number.isFinite(x.frBps) && x.frBps >= 0);
permTest('frZ7d >= 0 (hot fund)', baseFhi, (x) => Number.isFinite(x.frZ) && x.frZ >= 0);
permTest('frZ7d <= -0.5 (cold fund)', baseFhi, (x) => Number.isFinite(x.frZ) && x.frZ <= -0.5);

console.log('\n=== PART C4: 40-TRIAL ±20% JITTER MONTE CARLO (#38 thresholds!) ===');
const jEqs = [], jSrs = [], jDds = [];
for (let t = 0; t < 40; t++) {
  const jAb = 60 * (0.8 + rnd() * 0.4);
  const jSt = 2.0 + (rnd() * 2 - 1) * 1.5; // +0.5% .. +3.5%
  const jDv = 3.0 * (0.8 + rnd() * 0.4); // 2.4 .. 3.6
  const rr = simEvents(baseFhi.filter((x) => x.bBear && Number.isFinite(x.ab) && x.ab >= jAb && (!Number.isFinite(x.stChg30) || x.stChg30 <= jSt) && (!Number.isFinite(x.dvChg5) || x.dvChg5 <= jDv)), P20);
  jEqs.push(rr.eq); jSrs.push(rr.sr); jDds.push(rr.dd);
}
jEqs.sort((a, b) => a - b); jSrs.sort((a, b) => a - b); jDds.sort((a, b) => a - b);
console.log(`  #38 40-trial jitter | Eq min:$${Math.round(jEqs[0])} p10:$${Math.round(jEqs[4])} MED:$${Math.round(jEqs[20])} max:$${Math.round(jEqs[39])} | SRm min:${jSrs[0].toFixed(2)} p10:${jSrs[4].toFixed(2)} MED:${jSrs[20].toFixed(2)} max:${jSrs[39].toFixed(2)} | DD med:${jDds[20].toFixed(1)}% max:${jDds[39].toFixed(1)}%`);

// ===================== PART D: FULL PARAMETER PLATEAUS =====================
console.log('\n=== PART D1: hiLookback & SL/TP & holdH PLATEAUS (inside Bear+St<=2+DV<=3) ===');
for (const lb of [24, 48, 72, 96, 120, 168, 240]) rep(`hiLB=${lb}h`, scanFhi({ hiLB: lb }), full38, P20, false);
for (const [sl, tp] of [[0.15, 0.15], [0.20, 0.15], [0.20, 0.20], [0.25, 0.15], [0.25, 0.20], [0.25, 0.25], [0.30, 0.20], [0.30, 0.30], [0.20, 0], [0.25, 0], [0.30, 0]]) {
  rep(`SL=${(sl * 100).toFixed(0)}%/TP=${tp ? (tp * 100).toFixed(0) + '%' : 'NO'}`, scanFhi({ slF: sl, tpF: tp }), full38, { ...P20, slFForMtm: sl }, false);
}
for (const hh of [24, 36, 48, 72, 96, 120, 168]) rep(`maxHold=${hh}h`, scanFhi({ maxH: hh }), full38, P20, false);

console.log('\n=== PART D2: STABLES, DVOL, ALT_BEAR, BTC_SMA, qv24, maxConc PLATEAUS ===');
for (const st of [-2, -1, 0, 1, 2, 3, 5, 10]) rep(`Stables30d <= ${st}%`, baseFhi, (x) => bearW(x) && okDv3(x) && (!Number.isFinite(x.stChg30) || x.stChg30 <= st), P20, false);
for (const dv of [-2, 0, 1, 2, 3, 5, 8]) rep(`DVOL5d <= ${dv}`, baseFhi, (x) => bearW(x) && okSt2(x) && (!Number.isFinite(x.dvChg5) || x.dvChg5 <= dv), P20, false);
for (const ab of [40, 50, 55, 60, 65, 70, 75]) rep(`ALT_BEAR >= ${ab}%`, baseFhi, (x) => x.bBear && okSt2(x) && okDv3(x) && Number.isFinite(x.ab) && x.ab >= ab, P20, false);
for (const sm of [20, 30, 50, 75, 100, 150, 200]) rep(`BTC < SMA${sm}d`, scanFhi({ btcSmaDays: sm }), (x) => x.bBear && x.ab60 && okSt2(x) && okDv3(x), P20, false);
for (const qm of [5, 10, 20, 30, 50]) rep(`minQv = $${qm}M`, scanFhi({ minQv: qm * 1e6 }), full38, P20, false);
for (const [mc, mp] of [[10, 4], [10, 99], [20, 8], [20, 99], [30, 12]]) {
  rep(`maxConc=${mc} max12h=${mp}`, f38, null, { sf: 1 / mc, lev: 1, maxConc: mc, maxPer12h: mp, mt: 1.0 }, false);
}

// ===================== PART E: UNTAPPED INDICATORS + S3_WF 10Y TORTURE =====================
console.log('\n=== PART E1: UNTAPPED INDICATORS ON FHI96 (21–23 vs 24–26 SIMPSON CHECK!) ===');
const sliceRep = (nm, arr, fn) => {
  const on = arr.filter(fn), e1 = on.filter((x) => x.yr <= 2023).map((x) => x.r), e2 = on.filter((x) => x.yr >= 2024).map((x) => x.r);
  const rs = on.map((x) => x.r);
  console.log(`  ${nm.padEnd(32)} | n=${String(on.length).padStart(4)} avg:${mean(rs).toFixed(2)}% tW=${tWeekly(on).toFixed(2)} | 21-23:${mean(e1).toFixed(2)}%(${e1.length}) | 24-26:${mean(e2).toFixed(2)}%(${e2.length})`);
};
for (const [nm, fn] of [
  ['USDT30d <= +2%', (x) => x.usdtChg30 <= 2],
  ['USDT30d > +2%', (x) => x.usdtChg30 > 2],
  ['USDC30d <= +2%', (x) => x.usdcChg30 <= 2],
  ['USDC30d > +2%', (x) => x.usdcChg30 > 2],
  ['USDC−USDT <= 0 (no USDC surge)', (x) => x.usdcMinusUsdt <= 0],
  ['USDC−USDT > 0', (x) => x.usdcMinusUsdt > 0],
  ['DVOL_ETH5d <= +3', (x) => x.dvEthChg5 <= 3],
  ['DVOL_ETH5d > +3', (x) => x.dvEthChg5 > 3],
  ['DVOL_ETH-BTC <= 13', (x) => x.dvEthMinusBtc <= 13],
  ['DVOL_ETH-BTC > 13', (x) => x.dvEthMinusBtc > 13],
  ['DFF 60d <= 0 (cutting/flat)', (x) => x.dffChg60 <= 0],
  ['DFF 60d > 0 (hiking)', (x) => x.dffChg60 > 0],
  ['FNG < 35', (x) => x.fng < 35],
  ['FNG 35..65', (x) => x.fng >= 35 && x.fng <= 65],
  ['FNG > 65', (x) => x.fng > 65],
  ['frBps < 0 (neg fund)', (x) => x.frBps < 0],
  ['frBps >= 0 (pos fund)', (x) => x.frBps >= 0],
  ['frZ7d < -1 (oversold fund)', (x) => x.frZ < -1],
  ['frZ7d > +1 (crowded long)', (x) => x.frZ > 1],
  ['rv24h < 2%', (x) => x.rv < 2],
  ['rv24h 2–4%', (x) => x.rv >= 2 && x.rv < 4],
  ['rv24h >= 4%', (x) => x.rv >= 4],
]) sliceRep(nm, baseFhi, fn);

console.log('\n=== PART E2: TORTURING S3_WF + 10Y YIELD 20d <= +0.10 (6Y 695c) ===');
function scanS3({ delay = 1, slSlip = 0.02, rtFee = 0.40, lagMacro = 1 } = {}) {
  const out = [];
  for (let ci = 0; ci < COINS.length; ci++) {
    const co = COINS[ci]; if (co.n < 400) continue;
    let lastTs = 0;
    for (let k = 48; k < co.n - 80; k++) {
      const ts = co.tsA[k]; if (ts < s6Start || ts > s6End || ts - lastTs < DAY) continue;
      const o = co.oA[k], c = co.cA[k]; if (!(c > o && o > 0)) continue;
      const qv = co.qvP[k + 1] - co.qvP[k + 1 - 24]; if (qv < 10e6) continue;
      if (flAt(ts) < 35) continue;
      const bi = Math.floor((ts - btcFS) / HOUR); if (bi < 24 || bi >= bLen || !(btcC[bi] > 0 && btcC[bi - 4] > 0)) continue;
      const btc4 = (btcC[bi] - btcC[bi - 4]) / btcC[bi - 4] * 100; if (btc4 > -1) continue;
      if (!Number.isFinite(co.ch4A[k]) || !Number.isFinite(co.ch24A[k]) || co.ch4A[k] > -4 || co.ch24A[k] > -20) continue;
      let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(co.hA[j] - co.lA[j], Math.abs(co.hA[j] - co.cA[j - 1]), Math.abs(co.lA[j] - co.cA[j - 1]));
      const atr = Math.max(0.005, (as / 14) / c), slF = clamp(atr * 4, 0.10, 0.30), tpF = clamp(atr * 8, 0.20, 0.65);
      const ex = runCoinDir(co, k + delay, 1, 72, slF, tpF, { slSlip, rtFee });
      if (!ex) continue; lastTs = ts;
      const m = macroSnap(ts, lagMacro);
      out.push({ sym: co.sym, ci, isUn: co.isUn, ts, yr: yrOfTs(ts), qv, dir: 1, slF, ...m, ...ex });
    }
  }
  return out;
}
const s3 = scanS3({});
const P3 = { sf: 0.052, lev: 2, maxConc: 8, maxPer12h: 4, mt: 0.64 };
const rS3Base = rep('S3_WF BASE (no 10Y)', s3, null, P3);
const rS3Half = rep('S3_WF + 10Y>0.10 HALF', s3, null, { ...P3, scaleFn: (x) => Number.isFinite(x.yChg20) && x.yChg20 > 0.10 ? 0.5 : 1.0 });
rep('S3_WF + 10Y>0.10 SKIP', s3, (x) => !Number.isFinite(x.yChg20) || x.yChg20 <= 0.10, P3);
rep('S3_WF + 10Y<=0 ONLY', s3, (x) => !Number.isFinite(x.yChg20) || x.yChg20 <= 0, P3);
console.log(`  Boot P(SR 10Y-HALF > S3_BASE) = ${bootBlockPGt(rS3Half.md, rS3Base.md).toFixed(1)}%`);
for (const yc of [-0.1, 0.0, 0.05, 0.10, 0.15, 0.20, 0.30]) {
  rep(`S3_WF 10Y>${yc.toFixed(2)} HALF`, s3, null, { ...P3, scaleFn: (x) => Number.isFinite(x.yChg20) && x.yChg20 > yc ? 0.5 : 1.0 }, false);
}
permTest('S3_WF: 10Y20d <= +0.10', s3, (x) => !Number.isFinite(x.yChg20) || x.yChg20 <= 0.10);
permTest('S3_WF: 10Y20d <= 0.00', s3, (x) => !Number.isFinite(x.yChg20) || x.yChg20 <= 0);
const s3T = scanS3({ delay: 2, slSlip: 0.05, rtFee: 0.60 });
rep('TORT S3_WF BASE', s3T, null, P3, false);
rep('TORT S3_WF 10Y>0.10 HALF', s3T, null, { ...P3, scaleFn: (x) => Number.isFinite(x.yChg20) && x.yChg20 > 0.10 ? 0.5 : 1.0 }, false);

console.log(`\nPHASE 208 COMPLETE in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
