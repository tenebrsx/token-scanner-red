/**
 * PHASE 201 — 6Y 695c "MARKET WEATHER SWITCH" FOR SHORTS (CLASSIC, CAUSAL, ZERO OVERFIT!)
 *
 * Tests the hypothesis surfaced by phase200:
 *   "Shorting weak coins works in bear weather (2022, 2025, 2026) and dies in bull weather (2021, 2023, 2024)."
 *
 * Tests ONLY classic textbook, strictly causal (lag-1d / closed-bar) weather switches:
 *   - BTC < SMA50d, BTC < SMA100d, BTC < SMA200d
 *   - BTC 30d <= 0, BTC 90d <= 0
 *   - FNG < 45, FNG < 35 (lagged 1d)
 *   - VIX >= 20, VIX >= 25 (lagged 1d)
 *   - ALT_BEAR_50 / ALT_BEAR_60 (% of active liquid alts < their own 30d close > 50% / 60%)
 *   - PLUS inverted BULL-weather slices (to prove losses truly concentrate in bull weather!)
 *
 * Tested across 5 structures (including mandatory random & breakdown controls!):
 *   1) LH1e_b>0         (72h failed high, ch7<=0 & ch14<=0, BTC24>0, SL20 & SL25/TP20)
 *   2) FHI96_dt14_b>0   (96h failed high, ch7<=0 & ch14<=0, BTC24>0, SL25/TP20)
 *   3) BASE_BRK_b72     (current STRONG_SHORT breakdown-chase proxy — does bear weather save it?)
 *   4) 0_DT14_b>0       (bare downtrend control)
 *   5) 0_UNCOND_SHORT   (random shorting control!)
 *
 * Full torture gates: 2021–26 year splits, 2021–23 vs 2024–26 Simpson's check, UNSEEN_223,
 * EX-2022, EX-TOP-10/20 re-sim, TORTURE (k+2, 5% SL, 0.60% RT), DSR500, P(ret>0),
 * and non-competing 80/20 blend vs 6Y S3_WF.
 *
 * ZERO edits to any live or locked file.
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
const PRE_H = 220 * 24; // extra BTC history for 200d SMA starting Jan 2021!
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 200;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 4, 0) / a.length : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const yrOf = (ts) => new Date(ts).getUTCFullYear();
const dayKeyLag1 = (ts) => new Date(ts - DAY).toISOString().slice(0, 10);
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
function dsr(dailyRets, nTrials = 500) {
  const T = dailyRets.length, s = std(dailyRets); if (T < 30 || !(s > 0)) return 0;
  const srD = mean(dailyRets) / s, sk = skew(dailyRets), ku = kurt(dailyRets), g = 0.5772156649;
  const z = (n) => Math.max(0, Math.sqrt(2 * Math.log(n)) - (Math.log(Math.log(n)) + Math.log(4 * Math.PI)) / (2 * Math.sqrt(2 * Math.log(n))));
  const eMax = ((1 - g) * z(nTrials) + g * z(nTrials * Math.E)) / Math.sqrt(T);
  return normCdf((srD - eMax) * Math.sqrt(T - 1) / Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD)));
}
function corr(a, b) {
  const n = Math.min(a.length, b.length); if (n < 5) return 0;
  const ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n));
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}
let seed = 201201; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function bootPGt0(a, B = 1500) {
  const n = a.length; let win = 0;
  for (let i = 0; i < B; i++) { let s = 0; for (let j = 0; j < n; j++) s += a[Math.floor(rnd() * n)]; if (s > 0) win++; }
  return win / B * 100;
}
function bootPGt(a, b, B = 1500) {
  const n = Math.min(a.length, b.length); let win = 0;
  for (let i = 0; i < B; i++) {
    let sa = 0, sa2 = 0, sb = 0, sb2 = 0;
    for (let j = 0; j < n; j++) { const k = Math.floor(rnd() * n); sa += a[k]; sa2 += a[k] * a[k]; sb += b[k]; sb2 += b[k] * b[k]; }
    const ma = sa / n, mb = sb / n;
    if (ma / Math.sqrt(Math.max(1e-12, sa2 / n - ma * ma)) > mb / Math.sqrt(Math.max(1e-12, sb2 / n - mb * mb))) win++;
  }
  return win / B * 100;
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readText(fp) { try { return await fs.readFile(fp, 'utf8'); } catch { return ''; } }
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
function fundSumBetween(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[upperBound(fp.ts, e)] - fp.pref[upperBound(fp.ts, s)]; }

// Load lagged macro data (FNG & VIX — strictly prior day!)
const fngRaw = (await readJson(path.join(FDATA, 'fng.json'))) || [];
const fngByDay = new Map(); for (const [ts, v] of fngRaw) fngByDay.set(new Date(+ts).toISOString().slice(0, 10), +v);
const vixCsv = await readText(path.join(FDATA, 'fred_VIXCLS.csv'));
const vixDays = [];
for (const ln of vixCsv.split('\n').slice(1)) { const [dk, vs] = ln.trim().split(','); const v = +vs; if (dk && Number.isFinite(v) && v > 0) vixDays.push([dk, v]); }
const vixCache = new Map();
function vixLag1(ts) {
  const dk = dayKeyLag1(ts); if (vixCache.has(dk)) return vixCache.get(dk);
  let lo = 0, hi = vixDays.length - 1, ans = NaN;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (vixDays[m][0] <= dk) { ans = vixDays[m][1]; lo = m + 1; } else hi = m - 1; }
  vixCache.set(dk, ans); return ans;
}

function runDir(kl, fp, eIdx, eTs, ePx, dir, maxH, slF, tpF, { slSlip = 0.02, rtFee = 0.40 } = {}) {
  if (eIdx < 0 || eIdx + maxH >= kl.length || !(ePx > 0)) return null;
  const isS = dir < 0;
  const sl = slF > 0 ? (isS ? ePx * (1 + slF) : ePx * (1 - slF)) : (isS ? Infinity : -Infinity);
  const tp = tpF > 0 ? (isS ? ePx * (1 - tpF) : ePx * (1 + tpF)) : 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) return null;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    if (isS ? h >= sl : l <= sl) {
      const xp = isS ? Math.max(sl, o) * (1 + slSlip) : Math.min(sl, o) * (1 - slSlip);
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts) * 100;
      const pxR = isS ? (ePx - xp) / ePx * 100 : (xp - ePx) / ePx * 100;
      return { r: Math.max(-100, pxR + fAcc - rtFee), exitTs: bts + HOUR, re: 'SL', slF, dir, entryTs: eTs, ePx, holdH: f + 1 };
    }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) {
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts) * 100;
      return { r: tpF * 100 + fAcc - rtFee, exitTs: bts + HOUR, re: 'TP', slF, dir, entryTs: eTs, ePx, holdH: f + 1 };
    }
    if (f + 1 === maxH) {
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts + HOUR) * 100;
      const pxR = isS ? (ePx - c) / ePx * 100 : (c - ePx) / ePx * 100;
      return { r: Math.max(-100, pxR + fAcc - rtFee), exitTs: bts + HOUR, re: 'TIME', slF, dir, entryTs: eTs, ePx, holdH: maxH };
    }
  }
  return null;
}

const t0 = Date.now();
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
    if (ts >= s6Start - extraBackH * HOUR && ts <= s6End + 160 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]);
  }
  for (const k of vks) if (Array.isArray(k)) for (const r of k) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (ts < s6Start - extraBackH * HOUR || ts > s6End + 160 * HOUR || !(c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

// Always load BTCUSDT separately with extra 220d history for 200d SMA!
const btcKl = await loadCoin6y('BTCUSDT', PRE_H + 50);
const btcFullStart = s6Start - PRE_H * HOUR;
const BTC_LEN = PRE_H + TOTAL_H;
const btcC = new Float64Array(BTC_LEN);
for (const r of btcKl) { const i = Math.floor((r[0] - btcFullStart) / HOUR); if (i >= 0 && i < BTC_LEN) btcC[i] = r[4]; }
const btcP = new Float64Array(BTC_LEN + 1), btcCnt = new Int32Array(BTC_LEN + 1);
for (let i = 0; i < BTC_LEN; i++) { btcP[i + 1] = btcP[i] + btcC[i]; btcCnt[i + 1] = btcCnt[i] + (btcC[i] > 0 ? 1 : 0); }
function btcWeatherAt(ts) {
  const bi = Math.floor((ts - btcFullStart) / HOUR);
  if (bi < 24 || bi >= BTC_LEN || !(btcC[bi] > 0)) return null;
  const c = btcC[bi];
  const sma = (hrs) => {
    if (bi < hrs) return NaN;
    const cnt = btcCnt[bi + 1] - btcCnt[bi + 1 - hrs];
    return cnt >= hrs * 0.8 ? (btcP[bi + 1] - btcP[bi + 1 - hrs]) / cnt : NaN;
  };
  const ret = (hrs) => (bi >= hrs && btcC[bi - hrs] > 0 ? (c - btcC[bi - hrs]) / btcC[bi - hrs] * 100 : NaN);
  return { c, btc24: ret(24), btc4: ret(4), btc30d: ret(30 * 24), btc90d: ret(90 * 24), s50: sma(50 * 24), s100: sma(100 * 24), s200: sma(200 * 24) };
}

// Pass 1: flush breadth (for S3_WF) + altcoin 30d bear breadth (% of alts < own 30d close)
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H);
const altTot30 = new Int16Array(TOTAL_H), altDn30 = new Int16Array(TOTAL_H);
for (let i = 0; i < uList.length; i += 30) {
  await Promise.all(uList.slice(i, i + 30).map(async (sym) => {
    if (sym === 'BTCUSDT') return;
    const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
    for (let j = 24; j < TOTAL_H; j++) {
      if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; }
      if (j >= 720 && p[j] > 0 && p[j - 720] > 0) { altTot30[j]++; if (p[j] < p[j - 720]) altDn30[j]++; }
    }
  }));
}
const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };
const altBearAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && altTot30[j] >= 20 ? altDn30[j] / altTot30[j] * 100 : NaN; };

// Pass 2: gather events + weather tags + torture outcomes!
const EV = {};
const PATH_MTM = new Map();
function saveMtm(sym, kl, eIdx, eTs, ePx, dir, holdH, slF) {
  const key = `${sym}:${eTs}:${holdH}`; if (PATH_MTM.has(key)) return key;
  const arr = new Float32Array(holdH * 2), isS = dir < 0, wCap = slF > 0 ? -(slF + 0.02) : -1;
  for (let f = 0; f < holdH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const c = br[4], wp = isS ? br[2] : br[3];
    arr[f * 2] = isS ? (ePx - c) / ePx : (c - ePx) / ePx;
    arr[f * 2 + 1] = Math.max(wCap, isS ? (ePx - wp) / ePx : (wp - ePx) / ePx);
  }
  PATH_MTM.set(key, arr); return key;
}
const pushEv = (id, sym, isUn, ts, qv, ex, wTag, mk, lm, cd = DAY) => {
  if (!ex || ts - (lm[id] || 0) < cd) return;
  lm[id] = ts;
  (EV[id] ||= []).push({ sym, isUn, ts, yr: yrOf(ts), wk: Math.floor(ts / WEEK), qv, entryTs: ex.entryTs, exitTs: ex.exitTs, r: ex.r, slF: ex.slF, dir: ex.dir, re: ex.re, mk, ...wTag });
};

for (let i = 0; i < uList.length; i += 25) {
  await Promise.all(uList.slice(i, i + 25).map(async (sym) => {
    if (sym === 'BTCUSDT') return;
    const kl = await loadCoin6y(sym); if (kl.length < 400) return;
    const rf = (await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)));
    const fl = parseFund(rf), fp = buildFundPrefix(fl);
    const px = new Map(); for (const r of kl) px.set(r[0], r[4]);
    const isUn = unseenSet.has(sym), n = kl.length;
    const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][5];
    const lm = {};
    for (let k = 48; k < n - 105; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], c = kl[k][4];
      if (ts < s6Start || ts > s6End || !(c > 0 && o > 0)) continue;
      const qv = qvP[k + 1] - qvP[Math.max(0, k + 1 - 24)]; if (qv < 10e6) continue;
      const bw = btcWeatherAt(ts); if (!bw || !Number.isFinite(bw.btc24)) continue;
      const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;

      const fng = fngByDay.get(dayKeyLag1(ts)) ?? NaN;
      const vix = vixLag1(ts);
      const ab = altBearAt(ts);
      const wTag = {
        bLt50: Number.isFinite(bw.s50) && bw.c < bw.s50,
        bLt100: Number.isFinite(bw.s100) && bw.c < bw.s100,
        bLt200: Number.isFinite(bw.s200) && bw.c < bw.s200,
        b30Neg: Number.isFinite(bw.btc30d) && bw.btc30d <= 0,
        b90Neg: Number.isFinite(bw.btc90d) && bw.btc90d <= 0,
        fng45: Number.isFinite(fng) && fng < 45,
        fng35: Number.isFinite(fng) && fng < 35,
        vix20: Number.isFinite(vix) && vix >= 20,
        vix25: Number.isFinite(vix) && vix >= 25,
        ab50: Number.isFinite(ab) && ab >= 50,
        ab60: Number.isFinite(ab) && ab >= 60,
        b50_or_fng45: (Number.isFinite(bw.s50) && bw.c < bw.s50) || (Number.isFinite(fng) && fng < 45),
        b50_and_ab60: (Number.isFinite(bw.s50) && bw.c < bw.s50) && (Number.isFinite(ab) && ab >= 60),
      };

      const p4 = px.get(ts - 4 * HOUR), p24 = px.get(ts - DAY), p7d = px.get(ts - WEEK), p14d = px.get(ts - 14 * DAY);
      const ch4 = p4 > 0 ? (c - p4) / p4 * 100 : NaN, ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const ch7d = p7d > 0 ? (c - p7d) / p7d * 100 : NaN, ch14d = p14d > 0 ? (c - p14d) / p14d * 100 : NaN;

      // S3_WF benchmark
      if (Number.isFinite(ch24) && ch24 <= -20 && c > o && ch4 <= -4 && bw.btc4 <= -1 && flAt(ts) >= 35 && k >= 14) {
        let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
        const atr = Math.max(0.005, (as / 14) / c), slF = clamp(atr * 4, 0.10, 0.30), tpF = clamp(atr * 8, 0.20, 0.65);
        pushEv('S3_WF', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], 1, 72, slF, tpF), wTag, null, lm);
      }

      if (k < 72) continue;
      let hi72 = 0, lo72 = Infinity, hi96 = 0;
      const loIdx = Math.max(0, k - 96);
      for (let j = loIdx; j < k; j++) {
        const hj = kl[j][2], lj = kl[j][3];
        if (hj > hi96) hi96 = hj;
        if (j >= k - 72) { if (hj > hi72) hi72 = hj; if (lj < lo72) lo72 = lj; }
      }
      const f72 = h > hi72 && c < hi72 && c < o;
      const f96 = k >= 96 && h > hi96 && c < hi96 && c < o;
      const b72 = c < lo72 && c < o;
      const dt14 = Number.isFinite(ch7d) && ch7d <= 0 && Number.isFinite(ch14d) && ch14d <= 0;

      // Controls
      pushEv('0_RAND', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0), wTag, null, lm);
      if (dt14 && bw.btc24 > 0) pushEv('0_DT14_b>0', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0), wTag, null, lm);
      if (b72) pushEv('BASE_BRK_b72', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25), wTag, null, lm);

      if (f72 && dt14 && bw.btc24 > 0) {
        const ex = runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0);
        const mk = ex ? saveMtm(sym, kl, k + 1, eb[0], eb[1], -1, ex.holdH, 0.20) : null;
        pushEv('LH1e_b>0', sym, isUn, ts, qv, ex, wTag, mk, lm);
        const ex2 = runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.25, 0.20);
        pushEv('LH1e_b>0_2520', sym, isUn, ts, qv, ex2, wTag, mk, lm);
        const eb2 = kl[k + 2];
        if (eb2 && eb2[1] > 0) pushEv('TORT_LH1e_b>0', sym, isUn, ts, qv, runDir(kl, fp, k + 2, eb2[0], eb2[1], -1, 72, 0.20, 0, { slSlip: 0.05, rtFee: 0.60 }), wTag, null, lm);
      }
      if (f96 && dt14 && bw.btc24 > 0) {
        const ex = runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.25, 0.20);
        const mk = ex ? saveMtm(sym, kl, k + 1, eb[0], eb[1], -1, ex.holdH, 0.25) : null;
        pushEv('FHI96_dt14_b>0', sym, isUn, ts, qv, ex, wTag, mk, lm);
        const eb2 = kl[k + 2];
        if (eb2 && eb2[1] > 0) pushEv('TORT_FHI96', sym, isUn, ts, qv, runDir(kl, fp, k + 2, eb2[0], eb2[1], -1, 72, 0.25, 0.20, { slSlip: 0.05, rtFee: 0.60 }), wTag, null, lm);
      }
    }
  }));
}
console.log(`Loaded & scanned 6Y 695c in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

const WEATHERS = [
  ['ALL (no switch)', () => true],
  ['BTC < SMA50d', (x) => x.bLt50],
  ['BTC >= SMA50d (BULL!)', (x) => !x.bLt50],
  ['BTC < SMA100d', (x) => x.bLt100],
  ['BTC < SMA200d', (x) => x.bLt200],
  ['BTC >= SMA200d (BULL!)', (x) => !x.bLt200],
  ['BTC 30d <= 0', (x) => x.b30Neg],
  ['BTC 90d <= 0', (x) => x.b90Neg],
  ['FNG < 45 (lag1)', (x) => x.fng45],
  ['FNG >= 45 (BULL!)', (x) => !x.fng45],
  ['FNG < 35 (lag1)', (x) => x.fng35],
  ['VIX >= 20 (lag1)', (x) => x.vix20],
  ['VIX >= 25 (lag1)', (x) => x.vix25],
  ['ALT_BEAR >= 50%', (x) => x.ab50],
  ['ALT_BEAR >= 60%', (x) => x.ab60],
  ['BTC<50d OR FNG<45', (x) => x.b50_or_fng45],
  ['BTC<50d AND ALT>=60%', (x) => x.b50_and_ab60],
];

// PART 1: Event-level weather table + Simpson's Paradox check (2021–23 vs 2024–26!)
for (const sig of ['LH1e_b>0', 'FHI96_dt14_b>0', '0_DT14_b>0', '0_RAND', 'BASE_BRK_b72']) {
  const arr = EV[sig] || [];
  console.log(`\n=== PART 1: ${sig} BY CLASSIC MARKET WEATHER SWITCH (6Y 695c, 21–23 vs 24–26!) ===`);
  for (const [wn, fn] of WEATHERS) {
    const s = arr.filter(fn); if (s.length < 30) continue;
    const rs = s.map((x) => x.r), wr = rs.filter((r) => r > 0).length / rs.length * 100;
    const gw = rs.filter((r) => r > 0).reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((r) => r <= 0).reduce((a, b) => a + b, 0));
    const byW = new Map(); for (const x of s) (byW.get(x.wk) || byW.set(x.wk, []).get(x.wk)).push(x.r);
    const wM = [...byW.values()].map(mean), tW = wM.length >= 2 && std(wM) > 0 ? mean(wM) / (std(wM) / Math.sqrt(wM.length)) : 0;
    const e1 = s.filter((x) => x.yr <= 2023).map((x) => x.r), e2 = s.filter((x) => x.yr >= 2024).map((x) => x.r);
    const un = s.filter((x) => x.isUn).map((x) => x.r);
    const ys = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { const ss = s.filter((x) => x.yr === y).map((x) => x.r); return `${String(y).slice(2)}:${ss.length ? (mean(ss) >= 0 ? '+' : '') + mean(ss).toFixed(1) : '-'}`; }).join(' ');
    console.log(`  ${wn.padEnd(22)} | n=${String(s.length).padStart(6)} WR:${wr.toFixed(1)}% PF:${(gl ? gw / gl : 99).toFixed(2)} avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% tW=${tW.toFixed(2)} | 21-23:${mean(e1).toFixed(2)}% 24-26:${mean(e2).toFixed(2)}% UN:${un.length}(${un.length ? mean(un).toFixed(1) : '-'}%) | ${ys}`);
  }
}

// PART 2: Full $1,000 MTM Portfolio Sim for top textbook switches!
const dedup = (arr) => {
  const s = new Set(), o = [];
  for (const e of [...arr].sort((a, b) => a.entryTs - b.entryTs || b.qv - a.qv || a.sym.localeCompare(b.sym))) {
    const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`;
    if (!s.has(k)) { s.add(k); o.push(e); }
  }
  return o;
};
function sim6(evs, { sf = 0.05, lev = 1, maxConc = 20, maxPer12h = 8, mt = 1.0, dropSyms = null, onlyUnseen = false, dropYr = 0, startTs = s6Start, endTs = s6End } = {}) {
  const list = dedup(evs).filter((e) => e.entryTs >= startTs && e.entryTs <= endTs && (!dropSyms || !dropSyms.has(e.sym)) && (!onlyUnseen || e.isUn) && (!dropYr || e.yr !== dropYr));
  const byTs = new Map(); for (const e of list) (byTs.get(e.entryTs) || byTs.set(e.entryTs, []).get(e.entryTs)).push(e);
  for (const cs of byTs.values()) cs.sort((a, b) => b.qv - a.qv || a.sym.localeCompare(b.sym));
  const open = new Map(), rec = [], md = [], moEq = new Map(), symP = new Map(), exT = [];
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '';
  for (let hr = startTs; hr <= endTs + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.exitTs <= hr) {
      eq += o.not * (o.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.r); exT.push(o);
      if (o.r > 0) { w++; gw += o.r; } else gl += Math.abs(o.r); n++; open.delete(sy);
    }
    const cs = byTs.get(hr); if (cs) {
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= maxConc || rec.length >= maxPer12h) continue;
        let um = 0; for (const o of open.values()) um += o.m;
        const m = Math.min(eq * sf, Math.max(0, eq * mt - um)); if (m < 10) continue;
        open.set(t.sym, { ...t, m, not: m * lev }); rec.push(hr);
      }
    }
    let uc = 0, uw = 0;
    for (const o of open.values()) { const pA = o.mk ? PATH_MTM.get(o.mk) : null; if (pA) { const f = Math.floor((hr - o.entryTs) / HOUR); if (f >= 0 && f * 2 + 1 < pA.length) { uc += o.not * pA[f * 2]; uw += o.not * pA[f * 2 + 1]; } } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; dd = Math.max(dd, pk > 0 ? (pk - ew) / pk * 100 : 0);
    if (hr <= endTs && new Date(hr).getUTCHours() === 23) { const dk = new Date(hr).toISOString().slice(0, 10); if (dk !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; pd = dk; } moEq.set(dk.slice(0, 7), ec); }
  }
  const mos = [...moEq.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  let moGr = 0, pm = 1000; for (const [, v] of mos) { if (v > pm) moGr++; pm = v; }
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { const s = exT.filter((x) => x.yr === y); return `${String(y).slice(2)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`; }).join(' ');
  const yGr = [2021, 2022, 2023, 2024, 2025, 2026].filter((y) => { const s = exT.filter((x) => x.yr === y); return s.length > 0 && mean(s.map((x) => x.r)) > 0; }).length;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, dsr500: dsr(md, 500) * 100, p0: bootPGt0(md), moGr, moTot: mos.length, yGr, yrs, md, symP };
}

const P20 = { sf: 0.05, lev: 1, maxConc: 20, maxPer12h: 8, mt: 1.0 };
const rep = (nm, id, fn, opts = P20) => {
  const evs = (EV[id] || []).filter(fn);
  const r = sim6(evs, opts);
  const top10 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const top20 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map((x) => x[0]));
  const ex10 = sim6(evs, { ...opts, dropSyms: top10 });
  const ex20 = sim6(evs, { ...opts, dropSyms: top20 });
  const un = sim6(evs, { ...opts, onlyUnseen: true, startTs: Date.UTC(2025, 0, 1) });
  const ex22 = sim6(evs, { ...opts, dropYr: 2022 });
  console.log(`  ${nm.padEnd(28)} | n=${String(r.n).padStart(4)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DD:${r.dd.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR:${r.dsr500.toFixed(0)}% P0:${r.p0.toFixed(0)}% [${r.yGr}/6y] EX10:$${Math.round(ex10.eq)} EX20:$${Math.round(ex20.eq)} ex22:$${Math.round(ex22.eq)} UN:$${Math.round(un.eq)}(${un.n}) | ${r.yrs}`);
  return r;
};

console.log('\n=== PART 2: 6Y $1,000 MTM PORTFOLIOS WITH TEXTBOOK MARKET WEATHER SWITCHES (20s 1x) ===');
const SW = [
  ['BTC<SMA50d', (x) => x.bLt50],
  ['BTC<SMA100d', (x) => x.bLt100],
  ['BTC<SMA200d', (x) => x.bLt200],
  ['BTC 30d<=0', (x) => x.b30Neg],
  ['FNG<45', (x) => x.fng45],
  ['VIX>=20', (x) => x.vix20],
  ['ALT_BEAR>=60%', (x) => x.ab60],
  ['BTC<50d & ALT>=60%', (x) => x.b50_and_ab60],
];
const kept = {};
for (const [sn, fn] of SW) {
  kept[`LH1e_${sn}`] = rep(`LH1e_b>0 | ${sn}`, 'LH1e_b>0', fn);
  kept[`FHI96_${sn}`] = rep(`FHI96    | ${sn}`, 'FHI96_dt14_b>0', fn);
}
// Controls under BTC<SMA50d & FNG<45!
rep('CTRL 0_RAND | BTC<SMA50d', '0_RAND', (x) => x.bLt50);
rep('CTRL DT14   | BTC<SMA50d', '0_DT14_b>0', (x) => x.bLt50);
rep('CTRL BASE_BRK | BTC<SMA50d', 'BASE_BRK_b72', (x) => x.bLt50);
rep('CTRL 0_RAND | FNG<45', '0_RAND', (x) => x.fng45);

console.log('\n=== PART 3: TORTURE (k+2, 5% SL, 0.60% RT) & BLEND VS 6Y S3_WF ===');
for (const [sn, fn] of [['BTC<SMA50d', (x) => x.bLt50], ['BTC<SMA100d', (x) => x.bLt100], ['BTC<SMA200d', (x) => x.bLt200], ['FNG<45', (x) => x.fng45], ['ALT_BEAR>=60%', (x) => x.ab60], ['BTC<50d & ALT>=60%', (x) => x.b50_and_ab60]]) {
  rep(`TORT LH1e | ${sn}`, 'TORT_LH1e_b>0', fn);
  rep(`TORT FHI96| ${sn}`, 'TORT_FHI96', fn);
}
const rS3 = sim6(EV.S3_WF || [], { sf: 0.052, lev: 2, maxConc: 8, maxPer12h: 4, mt: 0.64 });
console.log(`\n  S3_WF solo (6Y): $${Math.round(rS3.eq)} SRm:${rS3.sr.toFixed(2)} DSR:${rS3.dsr500.toFixed(0)}%`);
for (const [k, sl] of Object.entries(kept)) {
  if (sl.eq < 1100) continue;
  for (const w of [0.20, 0.30]) {
    const mdB = rS3.md.map((x, i) => (1 - w) * x + w * (sl.md[i] || 0));
    let eq = 1000, pk = 1000, dd = 0; for (const d of mdB) { eq *= (1 + d); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
    const sr = std(mdB) > 0 ? mean(mdB) / std(mdB) * Math.sqrt(365) : 0;
    console.log(`  ${Math.round((1 - w) * 100)}/${Math.round(w * 100)} S3_WF + ${k.padEnd(22)} | $${String(Math.round(eq)).padStart(5)} DDd:${dd.toFixed(1)}% SRm:${sr.toFixed(2)} (vs ${rS3.sr.toFixed(2)}) DSR:${(dsr(mdB, 500) * 100).toFixed(0)}% ρ=${corr(rS3.md, sl.md).toFixed(3)} P>S3=${bootPGt(mdB, rS3.md).toFixed(1)}%`);
  }
}

console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
