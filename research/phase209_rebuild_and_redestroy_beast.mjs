/**
 * PHASE 209 — ROUND 2: AUTOPSY, SIMPLER REBUILD, EPISODE-CLUSTERED 10Y CHECK,
 * RE-DESTRUCTION, & EXACT 18M 1m INTRABAR WICK PARITY!
 *
 * ZERO edits to any live or locked file.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000, WEEK = 7 * DAY;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const FDATA = path.join(CACHE, 'frontier_data');
const A1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const UNSEEN_KL = path.join(CACHE, 'unseen_2025_2026_listings/klines1h');
const UNSEEN_F = path.join(CACHE, 'unseen_2025_2026_listings/funding');
const M1_DIRS = [
  path.join(CACHE, 'chunks_1m'),
  path.join(CACHE, 'chunks_1m_c1'),
  path.join(CACHE, 'chunks_1m_c2'),
  path.join(CACHE, 'chunks_1m_c3'),
];
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];

const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const PRE_H = 220 * 24, TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 220, TOTAL_D = Math.ceil((s6End - s6Start) / DAY) + 5;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR), dIdx = (ts) => Math.floor((ts - s6Start) / DAY);
const BASE_DAY = Math.floor(s6Start / DAY);
const YR_OF_D = new Int16Array(TOTAL_D + 50), MO_OF_D = new Int32Array(TOTAL_D + 50);
for (let d = 0; d < YR_OF_D.length; d++) { const dt = new Date((BASE_DAY + d) * DAY); YR_OF_D[d] = dt.getUTCFullYear(); MO_OF_D[d] = dt.getUTCFullYear() * 100 + dt.getUTCMonth() + 1; }
const yrOfTs = (ts) => { const j = dIdx(ts); return j >= 0 && j < YR_OF_D.length ? YR_OF_D[j] : new Date(ts).getUTCFullYear(); };
const dkOf = (ts) => new Date(ts).toISOString().slice(0, 10);
const LUNA_D0 = dIdx(Date.UTC(2022, 4, 1)), LUNA_D1 = dIdx(Date.UTC(2022, 5, 1));
const FTX_D0 = dIdx(Date.UTC(2022, 10, 1)), FTX_D1 = dIdx(Date.UTC(2022, 11, 1));
const D2023 = Date.UTC(2023, 0, 1), D2024 = Date.UTC(2024, 0, 1), D2025 = Date.UTC(2025, 0, 1), D2025_07 = Date.UTC(2025, 6, 1), D2026_12 = Date.UTC(2026, 11, 1);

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
let seed = 209209; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function bootBlockPGt0(a, B = 2000, blk = 14) {
  const n = a.length; let w = 0; const nb = Math.ceil(n / blk);
  for (let i = 0; i < B; i++) { let s = 0; for (let b = 0; b < nb; b++) { const st = Math.floor(rnd() * Math.max(1, n - blk)); for (let j = 0; j < blk && b * blk + j < n; j++) s += a[st + j]; } if (s > 0) w++; }
  return w / B * 100;
}
function bootPair(a, b, B = 3000, blk = 14) {
  const n = Math.min(a.length, b.length), nb = Math.ceil(n / blk);
  let wSr = 0, wEq = 0;
  for (let i = 0; i < B; i++) {
    let sa = 0, sa2 = 0, sb = 0, sb2 = 0, la = 0, lb = 0, cnt = 0;
    for (let bl = 0; bl < nb; bl++) {
      const st = Math.floor(rnd() * Math.max(1, n - blk));
      for (let j = 0; j < blk && cnt < n; j++, cnt++) {
        const xa = a[st + j], xb = b[st + j];
        sa += xa; sa2 += xa * xa; sb += xb; sb2 += xb * xb;
        la += Math.log(Math.max(1e-6, 1 + xa)); lb += Math.log(Math.max(1e-6, 1 + xb));
      }
    }
    const ma = sa / cnt, mb = sb / cnt;
    if (ma / Math.sqrt(Math.max(1e-12, sa2 / cnt - ma * ma)) > mb / Math.sqrt(Math.max(1e-12, sb2 / cnt - mb * mb))) wSr++;
    if (la > lb) wEq++;
  }
  return { pEq: wEq / B * 100, pSr: wSr / B * 100 };
}
function corr(a, b) {
  const n = Math.min(a.length, b.length); if (n < 5) return 0;
  const ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n));
  let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readText(fp) { try { return await fs.readFile(fp, 'utf8'); } catch { return ''; } }
function parseFund(arr) { const s = new Set(), o = []; if (!Array.isArray(arr)) return o; for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || s.has(t)) continue; s.add(t); o.push({ t, r }); } return o.sort((a, b) => a.t - b.t); }
function buildFp(fl) { const ts = new Float64Array(fl.length), pref = new Float64Array(fl.length + 1); for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; } return { ts, pref }; }
function ub(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
function fSum(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]; }
function buildMacroArr(pairs) {
  const sorted = pairs.sort((a, b) => a[0] - b[0]); const OFF = 250;
  const arr = new Float64Array(TOTAL_D + 300).fill(NaN); let pi = 0, last = NaN;
  for (let d = -OFF; d < TOTAL_D + 40; d++) { while (pi < sorted.length && sorted[pi][0] <= BASE_DAY + d) { last = sorted[pi][1]; pi++; } arr[d + OFF] = last; }
  return (ts, lag = 1) => { const idx = Math.floor(ts / DAY) - BASE_DAY - lag + OFF; return idx >= 0 && idx < arr.length ? arr[idx] : NaN; };
}
const parseFredDay = (txt) => txt.split('\n').slice(1).map((l) => { const [d, v] = l.trim().split(','); if (!d || !v) return null; const t = Date.parse(d + 'T00:00:00Z'); return Number.isFinite(t) && Number.isFinite(+v) && +v > 0 ? [Math.floor(t / DAY), +v] : null; }).filter(Boolean);
const parseJsonDay = (arr, idx) => (arr || []).map((r) => [Math.floor(+r[0] / DAY), +r[idx]]).filter(([d, v]) => Number.isFinite(d) && Number.isFinite(v) && v > 0);

const t0 = Date.now();
const [dvBtcR, dvEthR, stR, usdtR, usdcR, y10T, vixT] = await Promise.all([
  readJson(path.join(FDATA, 'dvol_BTC.json')),
  readJson(path.join(FDATA, 'dvol_ETH.json')),
  readJson(path.join(FDATA, 'defillama_stables.json')),
  readJson(path.join(FDATA, 'defillama_usdt.json')),
  readJson(path.join(FDATA, 'defillama_usdc.json')),
  readText(path.join(FDATA, 'fred_DGS10.csv')),
  readText(path.join(FDATA, 'fred_VIXCLS.csv')),
]);
const dvolAt = buildMacroArr(parseJsonDay(dvBtcR, 4));
const dvolEthAt = buildMacroArr(parseJsonDay(dvEthR, 4));
const stAt = buildMacroArr(parseJsonDay(stR, 1));
const usdtAt = buildMacroArr(parseJsonDay(usdtR, 1));
const usdcAt = buildMacroArr(parseJsonDay(usdcR, 1));
const y10At = buildMacroArr(parseFredDay(y10T));
const vixAt = buildMacroArr(parseFredDay(vixT));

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
  for (const arr of [arch, un]) if (Array.isArray(arr)) for (const r of arr) { const ts = +r[0], c = +r[4], v = +r[5] || 0, qv = +r[7] || +r[6] || v * c; if (ts >= s6Start - extraBackH * HOUR && ts <= s6End + 200 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]); }
  for (const k of vks) if (Array.isArray(k)) for (const r of k) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (ts < s6Start - extraBackH * HOUR || ts > s6End + 200 * HOUR || !(c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

const btcKl = await loadCoin6y('BTCUSDT', PRE_H + 50);
const btcFS = s6Start - PRE_H * HOUR, bLen = PRE_H + TOTAL_H;
const btcC = new Float64Array(bLen); for (const r of btcKl) { const i = Math.floor((r[0] - btcFS) / HOUR); if (i >= 0 && i < bLen) btcC[i] = r[4]; }
const btcP = new Float64Array(bLen + 1), btcCnt = new Int32Array(bLen + 1);
for (let i = 0; i < bLen; i++) { btcP[i + 1] = btcP[i] + btcC[i]; btcCnt[i + 1] = btcCnt[i] + (btcC[i] > 0 ? 1 : 0); }
const btcSma = (bi, days) => { const hrs = days * 24; if (bi < hrs) return NaN; const cnt = btcCnt[bi + 1] - btcCnt[bi + 1 - hrs]; return cnt >= hrs * 0.8 ? (btcP[bi + 1] - btcP[bi + 1 - hrs]) / cnt : NaN; };

const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H), altT30 = new Int16Array(TOTAL_H), altD30 = new Int16Array(TOTAL_H);
const COINS = [];
for (let i = 0; i < uList.length; i += 30) {
  await Promise.all(uList.slice(i, i + 30).map(async (sym) => {
    if (sym === 'BTCUSDT') return; const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const fp = buildFp(parseFund((await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)))));
    const p = new Float32Array(TOTAL_H), n = kl.length;
    const tsA = new Float64Array(n), oA = new Float32Array(n), hA = new Float32Array(n), lA = new Float32Array(n), cA = new Float32Array(n), qvP = new Float64Array(n + 1);
    const ch4A = new Float32Array(n).fill(NaN), ch24A = new Float32Array(n).fill(NaN), ch7A = new Float32Array(n).fill(NaN), ch14A = new Float32Array(n).fill(NaN);
    for (let k = 0; k < n; k++) { const r = kl[k]; tsA[k] = r[0]; oA[k] = r[1]; hA[k] = r[2]; lA[k] = r[3]; cA[k] = r[4]; qvP[k + 1] = qvP[k] + r[5]; const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
    let p4i = 0, p24i = 0, p7i = 0, p14i = 0;
    for (let k = 0; k < n; k++) {
      const t = tsA[k], c = cA[k];
      while (p4i < k && tsA[p4i] < t - 4 * HOUR) p4i++; if (tsA[p4i] === t - 4 * HOUR && cA[p4i] > 0) ch4A[k] = (c - cA[p4i]) / cA[p4i] * 100;
      while (p24i < k && tsA[p24i] < t - DAY) p24i++; if (tsA[p24i] === t - DAY && cA[p24i] > 0) ch24A[k] = (c - cA[p24i]) / cA[p24i] * 100;
      while (p7i < k && tsA[p7i] < t - WEEK) p7i++; if (tsA[p7i] === t - WEEK && cA[p7i] > 0) ch7A[k] = (c - cA[p7i]) / cA[p7i] * 100;
      while (p14i < k && tsA[p14i] < t - 14 * DAY) p14i++; if (tsA[p14i] === t - 14 * DAY && cA[p14i] > 0) ch14A[k] = (c - cA[p14i]) / cA[p14i] * 100;
    }
    for (let j = 24; j < TOTAL_H; j++) { if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; } if (j >= 720 && p[j] > 0 && p[j - 720] > 0) { altT30[j]++; if (p[j] < p[j - 720]) altD30[j]++; } }
    COINS.push({ sym, isUn: unseenSet.has(sym), n, tsA, oA, hA, lA, cA, qvP, ch4A, ch24A, ch7A, ch14A, fp });
  }));
}

// Compute live-parity TOP-60/TOP-100/ALL ranks per day!
const topNByDay = new Array(TOTAL_D + 10);
{
  const dq = new Array(TOTAL_D + 10); for (let d = 0; d < dq.length; d++) dq[d] = [];
  for (const co of COINS) for (let k = 720; k < co.n; k++) {
    if (co.tsA[k] < s6Start || co.tsA[k] > s6End || (co.tsA[k] / HOUR) % 24 !== 0) continue;
    const d = dIdx(co.tsA[k]); if (d < 0 || d >= dq.length) continue;
    const qv = co.qvP[k + 1] - co.qvP[k + 1 - 24]; if (qv >= 10e6) dq[d].push([qv, co.sym]);
  }
  for (let d = 0; d < dq.length; d++) {
    const s = dq[d].sort((a, b) => b[0] - a[0]).map((x) => x[1]);
    topNByDay[d] = { t32: new Set(s.slice(0, 32)), t60: new Set(s.slice(0, 60)), t100: new Set(s.slice(0, 100)) };
  }
}

const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };
const abAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && altT30[j] >= 20 ? altD30[j] / altT30[j] * 100 : NaN; };
const macroAt = (ts, lag = 1) => {
  const st0 = stAt(ts, lag), st30 = stAt(ts, lag + 30);
  const ut0 = usdtAt(ts, lag), ut30 = usdtAt(ts, lag + 30);
  const dv0 = dvolAt(ts, lag), dv5 = dvolAt(ts, lag + 5);
  const de0 = dvolEthAt(ts, lag), de5 = dvolEthAt(ts, lag + 5);
  const y0 = y10At(ts, lag), y20 = y10At(ts, lag + 20);
  return {
    stChg30: st0 > 0 && st30 > 0 ? (st0 - st30) / st30 * 100 : NaN,
    usdtChg30: ut0 > 0 && ut30 > 0 ? (ut0 - ut30) / ut30 * 100 : NaN,
    dvChg5: Number.isFinite(dv0) && Number.isFinite(dv5) ? dv0 - dv5 : NaN,
    dvEthChg5: Number.isFinite(de0) && Number.isFinite(de5) ? de0 - de5 : NaN,
    yChg20: Number.isFinite(y0) && Number.isFinite(y20) ? y0 - y20 : NaN,
    vix: vixAt(ts, lag),
  };
};

function runDir(co, eIdx, dir, maxH, slF, tpF, { slSlip = 0.02, rtFee = 0.40, fundMult = 1.0 } = {}) {
  if (eIdx < 0 || eIdx + maxH >= co.n) return null;
  const ePx = co.oA[eIdx], eTs = co.tsA[eIdx]; if (!(ePx > 0)) return null;
  const isS = dir < 0, sl = isS ? ePx * (1 + slF) : ePx * (1 - slF), tp = tpF > 0 ? (isS ? ePx * (1 - tpF) : ePx * (1 + tpF)) : 0;
  for (let f = 0; f < maxH; f++) {
    const idx = eIdx + f, bts = co.tsA[idx], o = co.oA[idx], h = co.hA[idx], l = co.lA[idx], c = co.cA[idx];
    if (isS ? h >= sl : l <= sl) {
      const xp = isS ? Math.max(sl, o) * (1 + slSlip) : Math.min(sl, o) * (1 - slSlip);
      const pxR = isS ? (ePx - xp) / ePx * 100 : (xp - ePx) / ePx * 100;
      return { r: Math.max(-100, pxR + fundMult * (isS ? 1 : -1) * fSum(co.fp, eTs, bts) * 100 - rtFee), exitTs: bts + HOUR, re: 'SL', holdH: f + 1, eIdx, entryTs: eTs, ePx };
    }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) {
      return { r: Math.max(-100, tpF * 100 + fundMult * (isS ? 1 : -1) * fSum(co.fp, eTs, bts) * 100 - rtFee), exitTs: bts + HOUR, re: 'TP', holdH: f + 1, eIdx, entryTs: eTs, ePx };
    }
    if (f + 1 === maxH) {
      const pxR = isS ? (ePx - c) / ePx * 100 : (c - ePx) / ePx * 100;
      return { r: Math.max(-100, pxR + fundMult * (isS ? 1 : -1) * fSum(co.fp, eTs, bts + HOUR) * 100 - rtFee), exitTs: bts + HOUR, re: 'TIME', holdH: maxH, eIdx, entryTs: eTs, ePx };
    }
  }
  return null;
}

function scanFhi({ maxH = 72, slF = 0.25, tpF = 0.20, delay = 1, slSlip = 0.02, rtFee = 0.40, fundMult = 1.0, lagMacro = 1, hiLB = 96, dir = -1 } = {}) {
  const out = [];
  for (let ci = 0; ci < COINS.length; ci++) {
    const co = COINS[ci]; if (co.n < 400) continue;
    let lastTs = 0;
    for (let k = hiLB; k < co.n - maxH - delay - 2; k++) {
      const ts = co.tsA[k]; if (ts < s6Start || ts > s6End || ts - lastTs < DAY) continue;
      const o = co.oA[k], h = co.hA[k], c = co.cA[k]; if (!(c > 0 && o > 0 && c < o)) continue;
      const qv = co.qvP[k + 1] - co.qvP[k + 1 - 24]; if (qv < 10e6) continue;
      if (!Number.isFinite(co.ch7A[k]) || co.ch7A[k] > 0 || !Number.isFinite(co.ch14A[k]) || co.ch14A[k] > 0) continue;
      const bi = Math.floor((ts - btcFS) / HOUR); if (bi < 200 * 24 || bi >= bLen || !(btcC[bi] > 0 && btcC[bi - 24] > 0)) continue;
      const btc24 = (btcC[bi] - btcC[bi - 24]) / btcC[bi - 24] * 100; if (!(btc24 > 0)) continue;
      let hi = 0; for (let j = k - hiLB; j < k; j++) if (co.hA[j] > hi) hi = co.hA[j];
      if (!(h > hi && c < hi)) continue;
      const ex = runDir(co, k + delay, dir, maxH, slF, tpF, { slSlip, rtFee, fundMult });
      if (!ex) continue; lastTs = ts;
      const s50 = btcSma(bi, 50), ab = abAt(ts), m = macroAt(ts, lagMacro);
      const d = dIdx(ts), tn = topNByDay[d] || {};
      let rv = NaN; if (k >= 24) { const rr = []; for (let j = k - 23; j <= k; j++) if (co.cA[j - 1] > 0) rr.push((co.cA[j] - co.cA[j - 1]) / co.cA[j - 1]); if (rr.length >= 16) rv = std(rr) * 100; }
      out.push({ sym: co.sym, ci, isUn: co.isUn, ts, yr: yrOfTs(ts), qv, dir, slF, tpF, maxH, btc24, rv, ch24: co.ch24A[k], ch7: co.ch7A[k], ch14: co.ch14A[k], bBear: Number.isFinite(s50) && btcC[bi] < s50, ab, ab60: Number.isFinite(ab) && ab >= 60, inT32: !!tn.t32?.has(co.sym), inT60: !!tn.t60?.has(co.sym), inT100: !!tn.t100?.has(co.sym), ...m, ...ex });
    }
  }
  return out;
}

function sim(evs, { sf = 0.05, lev = 1, maxConc = 20, maxPer12h = 8, mt = 1.0, scaleFn = null, dropSyms = null, onlyUnseen = false, dropYr = 0, dropWin = null, startTs = s6Start, endTs = s6End, tieMode = 'qvDesc', rng = null } = {}) {
  const ded = new Set(), list = [];
  for (const e of [...evs].sort((a, b) => a.entryTs - b.entryTs || b.qv - a.qv || a.sym.localeCompare(b.sym))) {
    if (e.entryTs < startTs || e.entryTs > endTs) continue;
    if (dropSyms && dropSyms.has(e.sym)) continue;
    if (onlyUnseen && !e.isUn) continue;
    if (dropYr && e.yr === dropYr) continue;
    if (dropWin) { const d = dIdx(e.entryTs); if (d >= dropWin[0] && d < dropWin[1]) continue; }
    const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`;
    if (!ded.has(k)) { ded.add(k); list.push(e); }
  }
  const byTs = new Map(); for (const e of list) (byTs.get(e.entryTs) || byTs.set(e.entryTs, []).get(e.entryTs)).push(e);
  for (const cs of byTs.values()) {
    if (tieMode === 'qvDesc') cs.sort((a, b) => b.qv - a.qv || a.sym.localeCompare(b.sym));
    else if (tieMode === 'rand' && rng) { for (let i = cs.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cs[i], cs[j]] = [cs[j], cs[i]]; } }
  }
  const open = new Map(), rec = [], md = [], symP = new Map(), exT = [], moMap = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, lastD = -1;
  for (let hr = startTs; hr <= endTs + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.exitTs <= hr) {
      eq += o.not * (o.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.r); exT.push(o);
      if (o.r > 0) { w++; gw += o.r; } else gl += Math.abs(o.r); n++; open.delete(sy);
    }
    const cs = byTs.get(hr); if (cs) {
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) { if (open.has(t.sym) || open.size >= maxConc || rec.length >= maxPer12h) continue; let um = 0; for (const o of open.values()) um += o.m; const m = Math.min(eq * sf * (scaleFn ? scaleFn(t) : 1), Math.max(0, eq * mt - um)); if (m < 10) continue; open.set(t.sym, { ...t, m, not: m * lev }); rec.push(hr); }
    }
    let uc = 0, uw = 0;
    for (const o of open.values()) { const co = COINS[o.ci], f = Math.floor((hr - o.entryTs) / HOUR); if (co && f >= 0 && o.eIdx + f < co.n && f < o.holdH) { const isS = o.dir < 0; const cl = co.cA[o.eIdx + f], wk = isS ? co.hA[o.eIdx + f] : co.lA[o.eIdx + f]; uc += o.not * (isS ? (o.ePx - cl) / o.ePx : (cl - o.ePx) / o.ePx); uw += o.not * Math.max(-(o.slF + 0.02), isS ? (o.ePx - wk) / o.ePx : (wk - o.ePx) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; dd = Math.max(dd, pk > 0 ? (pk - ew) / pk * 100 : 0);
    const dn = dIdx(hr); if (hr <= endTs && dn !== lastD && ((hr / HOUR) % 24 === 23)) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; lastD = dn; if (dn >= 0 && dn < MO_OF_D.length) moMap.set(MO_OF_D[dn], ec); }
  }
  const yArr = [2021, 2022, 2023, 2024, 2025, 2026];
  const yrs = yArr.map((y) => { const s = exT.filter((x) => x.yr === y); return `${String(y).slice(2)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`; }).join(' ');
  const yGr = yArr.filter((y) => { const s = exT.filter((x) => x.yr === y); return s.length > 0 && mean(s.map((x) => x.r)) > 0; }).length;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, dsr500: dsr(md, 500) * 100, p0: bootBlockPGt0(md), yGr, yrs, md, symP, exT };
}

const rep = (nm, evs, fn, opts = {}, full = true) => {
  const f = fn ? evs.filter(fn) : evs, r = sim(f, opts);
  if (!full) { console.log(`  ${nm.padEnd(36)} | n=${String(r.n).padStart(4)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DDw:${r.dd.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR:${r.dsr500.toFixed(0)}% [${r.yGr}/6y] | ${r.yrs}`); return r; }
  const top10 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const top20 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map((x) => x[0]));
  const ex10 = sim(f, { ...opts, dropSyms: top10 }), ex20 = sim(f, { ...opts, dropSyms: top20 }), ex22 = sim(f, { ...opts, dropYr: 2022 });
  const un = sim(f, { ...opts, onlyUnseen: true, startTs: D2025 });
  console.log(`  ${nm.padEnd(36)} | n=${String(r.n).padStart(4)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DDw:${r.dd.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR:${r.dsr500.toFixed(0)}% P0:${r.p0.toFixed(0)}% [${r.yGr}/6y] EX10:$${Math.round(ex10.eq)} EX20:$${Math.round(ex20.eq)} ex22:$${Math.round(ex22.eq)} UN:$${Math.round(un.eq)}(${un.n}) | ${r.yrs}`);
  return r;
};

console.log(`Loaded ${COINS.length} coins in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
const f72 = scanFhi({});
const f96 = scanFhi({ maxH: 96 });
const f96_2015 = scanFhi({ maxH: 96, slF: 0.20, tpF: 0.15 });
const f72_2015 = scanFhi({ maxH: 72, slF: 0.20, tpF: 0.15 });

const okSt2 = (x) => !Number.isFinite(x.stChg30) || x.stChg30 <= 2;
const okDv3 = (x) => !Number.isFinite(x.dvChg5) || x.dvChg5 <= 3;
const okUsdt2 = (x) => !Number.isFinite(x.usdtChg30) || x.usdtChg30 <= 2;
const okDvEth3 = (x) => !Number.isFinite(x.dvEthChg5) || x.dvEthChg5 <= 3;
const g38 = (x) => x.bBear && x.ab60 && okSt2(x) && okDv3(x);
const g39 = (x) => okSt2(x) && okDv3(x);
const gS3 = (x) => x.ab60 && okSt2(x) && okDv3(x); // #38 MINUS BTC<50d!
const gEth = (x) => x.ab60 && okUsdt2(x) && okDvEth3(x);
const P20 = { sf: 0.05, lev: 1, maxConc: 20, maxPer12h: 8, mt: 1.0 };

// ===================== 1. ROUND 1 AUTOPSY =====================
console.log('\n=== 1. AUTOPSY: WHICH isPanic SUB-FLAG KILLED #38? ===');
for (const [nm, fn] of [
  ['#38 altBear >= 88% (blocked by isPanic!)', (x) => g38(x) && x.ab >= 88],
  ['#38 altBear < 88%', (x) => g38(x) && x.ab < 88],
  ['#38 dvolChg5 >= 8 (only w/o DV<=3)', (x) => x.bBear && x.ab60 && okSt2(x) && x.dvChg5 >= 8],
  ['#38 dvolChg5 in (3, 8)', (x) => x.bBear && x.ab60 && okSt2(x) && x.dvChg5 > 3 && x.dvChg5 < 8],
]) {
  const s = f72.filter(fn), e1 = s.filter((x) => x.yr <= 2023).map((x) => x.r), e2 = s.filter((x) => x.yr >= 2024).map((x) => x.r);
  console.log(`  ${nm.padEnd(42)} | n=${String(s.length).padStart(4)} avg:${mean(s.map((x) => x.r)).toFixed(2)}% | 21-23:${mean(e1).toFixed(2)}%(${e1.length}) | 24-26:${mean(e2).toFixed(2)}%(${e2.length})`);
}

console.log('\n=== 2. AUTOPSY: INSIDE St<=2% & DV<=3, CHECK ALT>=60% vs BTC<50d BY ERA (SIMPSON CHECK!) ===');
for (const [nm, fn] of [
  ['St<=2+DV<=3 & BTC>=50d & ALT>=60% (DROPPED by #38!)', (x) => g39(x) && !x.bBear && x.ab60],
  ['St<=2+DV<=3 & BTC<50d  & ALT>=60% (= live #38)', (x) => g39(x) && x.bBear && x.ab60],
  ['St<=2+DV<=3 & BTC<50d  & ALT<60%', (x) => g39(x) && x.bBear && !x.ab60],
  ['St<=2+DV<=3 & BTC>=50d & ALT<60%', (x) => g39(x) && !x.bBear && !x.ab60],
]) {
  const s = f72.filter(fn), e1 = s.filter((x) => x.yr <= 2023).map((x) => x.r), e2 = s.filter((x) => x.yr >= 2024).map((x) => x.r);
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { const a = s.filter((x) => x.yr === y).map((x) => x.r); return `${String(y).slice(2)}:${a.length}(${a.length ? mean(a).toFixed(1) : '-'})`; }).join(' ');
  console.log(`  ${nm.padEnd(52)} | n=${String(s.length).padStart(4)} avg:${mean(s.map((x) => x.r)).toFixed(2)}% | 21-23:${mean(e1).toFixed(2)}%(${e1.length}) 24-26:${mean(e2).toFixed(2)}%(${e2.length}) | ${yrs}`);
}

console.log('\n=== 3. AUTOPSY: UNSEEN_224, 2024, & DEC 2026 ON B_SIMPLE_3 ===');
const bs3Tr = f72.filter(gS3);
const un = bs3Tr.filter((x) => x.isUn), y24 = bs3Tr.filter((x) => x.yr === 2024), dec26 = bs3Tr.filter((x) => x.ts >= D2026_12);
console.log(`  UNSEEN_224 (n=${un.length}): WR ${(un.filter((x) => x.r > 0).length / Math.max(1, un.length) * 100).toFixed(1)}%, avg ${mean(un.map((x) => x.r)).toFixed(2)}% | by qv: <30M=${mean(un.filter((x) => x.qv < 30e6).map((x) => x.r)).toFixed(2)}%(${un.filter((x) => x.qv < 30e6).length}) vs >=30M=${mean(un.filter((x) => x.qv >= 30e6).map((x) => x.r)).toFixed(2)}%(${un.filter((x) => x.qv >= 30e6).length})`);
console.log(`  2024       (n=${y24.length}): WR ${(y24.filter((x) => x.r > 0).length / Math.max(1, y24.length) * 100).toFixed(1)}%, avg ${mean(y24.map((x) => x.r)).toFixed(2)}% | bBear=${mean(y24.filter((x) => x.bBear).map((x) => x.r)).toFixed(2)}%(${y24.filter((x) => x.bBear).length}) vs !bBear=${mean(y24.filter((x) => !x.bBear).map((x) => x.r)).toFixed(2)}%(${y24.filter((x) => !x.bBear).length})`);
console.log(`  Dec 2026   (n=${dec26.length}): WR ${(dec26.filter((x) => x.r > 0).length / Math.max(1, dec26.length) * 100).toFixed(1)}%, avg ${mean(dec26.map((x) => x.r)).toFixed(2)}%`);
console.log('  Worst 8 trades of B_SIMPLE_3:', [...bs3Tr].sort((a, b) => a.r - b.r).slice(0, 8).map((x) => `${x.sym}(${dkOf(x.ts)}, qv=$${(x.qv / 1e6).toFixed(0)}M, rv=${x.rv.toFixed(1)}%, ${x.r.toFixed(1)}%)`).join(', '));

// ===================== 2. REBUILD SIMPLER / STRONGER CANDIDATES =====================
console.log('\n=== 4. SIMPLER / STRONGER REBUILD HEAD-TO-HEAD (6Y 687c, 20s 1x) ===');
const r38 = rep('#38 BASE (4-gate, 72h 25/20)', f72, g38, P20);
const r39 = rep('#39 BASE (2-gate, 72h 25/20)', f72, g39, P20);
const rS3 = rep('B_SIMPLE_3 (3-gate NO BTC50, 72h)', f72, gS3, P20);
const rS3_2015 = rep('B_SIMPLE_3 (72h SL20/TP15)', f72_2015, gS3, P20);
const rS3_96 = rep('B_SIMPLE_3 (96h SL25/TP20)', f96, gS3, P20);
const rS3_96_2015 = rep('B_SIMPLE_3 (96h SL20/TP15)', f96_2015, gS3, P20);
rep('B_SIMPLE_3 (USDT+DVOL_ETH, 72h)', f72, gEth, P20);
rep('B_SIMPLE_3 (USDT+DVOL_ETH, 96h)', f96, gEth, P20);
rep('B_SIMPLE_3 live TOP-32 cap!', f72, (x) => gS3(x) && x.inT32, P20);
rep('B_SIMPLE_3 live TOP-60 cap!', f72, (x) => gS3(x) && x.inT60, P20);
rep('B_SIMPLE_3 live TOP-100 cap!', f72, (x) => gS3(x) && x.inT100, P20);

console.log('\n  --- Paired 3,000-path 14d-block bootstrap vs #38 & #39 ---');
for (const [nm, rr] of [['B_SIMPLE_3 (72h)', rS3], ['B_SIMPLE_3 (72h 20/15)', rS3_2015], ['B_SIMPLE_3 (96h)', rS3_96], ['B_SIMPLE_3 (96h 20/15)', rS3_96_2015]]) {
  const b38 = bootPair(rr.md, r38.md), b39 = bootPair(rr.md, r39.md);
  console.log(`  ${nm.padEnd(26)} vs #38: P(Eq)=${b38.pEq.toFixed(1)}% P(SR)=${b38.pSr.toFixed(1)}% | vs #39: P(Eq)=${b39.pEq.toFixed(1)}% P(SR)=${b39.pSr.toFixed(1)}%`);
}

// ===================== 3. ROUND 2 RE-DESTRUCTION OF B_SIMPLE_3 (72h & 96h!) =====================
console.log('\n=== 5. ROUND 2 DESTRUCTION OF B_SIMPLE_3 (NO BTC<50d, NO isPanic!) ===');
for (const [lbl, evs] of [['BS3_72h', f72], ['BS3_96h_2015', f96_2015]]) {
  const sub = evs.filter(gS3);
  rep(`${lbl} EX-LUNA (May 2022)`, sub, null, { ...P20, dropWin: [LUNA_D0, LUNA_D1] }, false);
  rep(`${lbl} EX-FTX (Nov 2022)`, sub, null, { ...P20, dropWin: [FTX_D0, FTX_D1] }, false);
  rep(`${lbl} 2023–2026 ONLY`, sub, null, { ...P20, startTs: D2023 }, false);
  rep(`${lbl} 2024–2026 ONLY`, sub, null, { ...P20, startTs: D2024 }, false);
}
for (const fee of [0.60, 1.00, 1.50, 2.00, 3.00]) rep(`BS3_96h_2015 RT=${fee.toFixed(2)}%`, scanFhi({ maxH: 96, slF: 0.20, tpF: 0.15, rtFee: fee }), gS3, P20, false);
for (const slp of [0.05, 0.10, 0.20, 0.45]) rep(`BS3_96h_2015 SLslip=+${(slp * 100).toFixed(0)}%`, scanFhi({ maxH: 96, slF: 0.20, tpF: 0.15, slSlip: slp }), gS3, P20, false);
for (const dly of [2, 4, 6, 12]) rep(`BS3_96h_2015 delay=k+${dly}h`, scanFhi({ maxH: 96, slF: 0.20, tpF: 0.15, delay: dly }), gS3, P20, false);
rep('BS3_96h_2015 fund=0x', scanFhi({ maxH: 96, slF: 0.20, tpF: 0.15, fundMult: 0 }), gS3, P20, false);
rep('BS3_96h_2015 fund=-1x', scanFhi({ maxH: 96, slF: 0.20, tpF: 0.15, fundMult: -1 }), gS3, P20, false);
rep('BS3_72h macro lag+2d', scanFhi({ lagMacro: 2 }), gS3, P20, false);
rep('BS3_72h macro lag+3d', scanFhi({ lagMacro: 3 }), gS3, P20, false);
rep('BS3_96h_2015 macro lag+2d', scanFhi({ maxH: 96, slF: 0.20, tpF: 0.15, lagMacro: 2 }), gS3, P20, false);
rep('BS3_96h_2015 macro lag+3d', scanFhi({ maxH: 96, slF: 0.20, tpF: 0.15, lagMacro: 3 }), gS3, P20, false);
rep('INV_LONG BS3_96h_2015', scanFhi({ maxH: 96, slF: 0.20, tpF: 0.15, dir: 1 }), gS3, P20, false);
const bs3_96_jEq = [], bs3_96_jSr = [];
for (let t = 0; t < 40; t++) {
  const jAb = 60 * (0.8 + rnd() * 0.4), jSt = 2.0 + (rnd() * 2 - 1) * 1.5, jDv = 3.0 * (0.8 + rnd() * 0.4);
  const rr = sim(f96_2015.filter((x) => Number.isFinite(x.ab) && x.ab >= jAb && (!Number.isFinite(x.stChg30) || x.stChg30 <= jSt) && (!Number.isFinite(x.dvChg5) || x.dvChg5 <= jDv)), P20);
  bs3_96_jEq.push(rr.eq); bs3_96_jSr.push(rr.sr);
}
bs3_96_jEq.sort((a, b) => a - b); bs3_96_jSr.sort((a, b) => a - b);
console.log(`  BS3_96h_2015 40-trial ±20% jitter | Eq min:$${Math.round(bs3_96_jEq[0])} p10:$${Math.round(bs3_96_jEq[4])} MED:$${Math.round(bs3_96_jEq[20])} max:$${Math.round(bs3_96_jEq[39])} | SRm min:${bs3_96_jSr[0].toFixed(2)} p10:${bs3_96_jSr[4].toFixed(2)} MED:${bs3_96_jSr[20].toFixed(2)} max:${bs3_96_jSr[39].toFixed(2)}`);

// Also check rv24h >= 4% vs < 4% inside B_SIMPLE_3
console.log(`  BS3_72h rv24h<2%: n=${f72.filter((x) => gS3(x) && x.rv < 2).length} avg=${mean(f72.filter((x) => gS3(x) && x.rv < 2).map((x) => x.r)).toFixed(2)}% | rv24h>=2%: n=${f72.filter((x) => gS3(x) && x.rv >= 2).length} avg=${mean(f72.filter((x) => gS3(x) && x.rv >= 2).map((x) => x.r)).toFixed(2)}%`);

// ===================== 4. EPISODE-CLUSTERED AUDIT OF S3_WF 10Y YIELD! =====================
console.log('\n=== 6. EPISODE-CLUSTERED AUTOPSY OF S3_WF 10Y20d <= +0.10 (IS IT REAL OR 2 LUCKY DAYS?!) ===');
const s3 = [];
for (let ci = 0; ci < COINS.length; ci++) {
  const co = COINS[ci]; if (co.n < 400) continue; let lastTs = 0;
  for (let k = 48; k < co.n - 80; k++) {
    const ts = co.tsA[k]; if (ts < s6Start || ts > s6End || ts - lastTs < DAY) continue;
    const o = co.oA[k], c = co.cA[k]; if (!(c > o && o > 0) || co.qvP[k + 1] - co.qvP[k + 1 - 24] < 10e6 || flAt(ts) < 35) continue;
    const bi = Math.floor((ts - btcFS) / HOUR); if (bi < 24 || bi >= bLen || !(btcC[bi] > 0 && btcC[bi - 4] > 0) || (btcC[bi] - btcC[bi - 4]) / btcC[bi - 4] * 100 > -1) continue;
    if (!Number.isFinite(co.ch4A[k]) || !Number.isFinite(co.ch24A[k]) || co.ch4A[k] > -4 || co.ch24A[k] > -20) continue;
    let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(co.hA[j] - co.lA[j], Math.abs(co.hA[j] - co.cA[j - 1]), Math.abs(co.lA[j] - co.cA[j - 1]));
    const atr = Math.max(0.005, (as / 14) / c), ex = runDir(co, k + 1, 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65));
    if (!ex) continue; lastTs = ts;
    s3.push({ sym: co.sym, ci, isUn: co.isUn, ts, yr: yrOfTs(ts), qv: co.qvP[k + 1] - co.qvP[k + 1 - 24], dir: 1, slF: clamp(atr * 4, 0.10, 0.30), ...macroAt(ts, 1), yLag2: macroAt(ts, 2).yChg20, yLag3: macroAt(ts, 3).yChg20, ...ex });
  }
}
// Group into independent 5-day crash episodes!
const s3Sorted = [...s3].sort((a, b) => a.entryTs - b.entryTs);
const eps = [];
for (const e of s3Sorted) {
  if (!eps.length || e.entryTs - eps[eps.length - 1].endTs > 5 * DAY) eps.push({ startTs: e.entryTs, endTs: e.entryTs, trades: [e] });
  else { const ep = eps[eps.length - 1]; ep.endTs = e.entryTs; ep.trades.push(e); }
}
const epRows = eps.map((ep) => ({
  d: dkOf(ep.startTs), yr: yrOfTs(ep.startTs), n: ep.trades.length,
  y20: mean(ep.trades.map((x) => x.yChg20).filter(Number.isFinite)),
  yLag2: mean(ep.trades.map((x) => x.yLag2).filter(Number.isFinite)),
  st30: mean(ep.trades.map((x) => x.stChg30).filter(Number.isFinite)),
  avgR: mean(ep.trades.map((x) => x.r)),
  wr: ep.trades.filter((x) => x.r > 0).length / ep.trades.length * 100
}));
console.log(`  Total independent 5-day crash episodes: ${epRows.length}`);
const epLe = epRows.filter((e) => e.y20 <= 0.10), epGt = epRows.filter((e) => e.y20 > 0.10);
const tEp = (() => { const va = std(epLe.map((e) => e.avgR)) ** 2, vb = std(epGt.map((e) => e.avgR)) ** 2; const den = Math.sqrt(va / Math.max(1, epLe.length) + vb / Math.max(1, epGt.length)); return den > 0 ? (mean(epLe.map((e) => e.avgR)) - mean(epGt.map((e) => e.avgR))) / den : 0; })();
console.log(`  EPISODE-LEVEL 10Y20d<=+0.10 (${epLe.length} eps): avg=${mean(epLe.map((e) => e.avgR)).toFixed(2)}% (win eps ${epLe.filter((e) => e.avgR > 0).length}/${epLe.length})`);
console.log(`  EPISODE-LEVEL 10Y20d>+0.10  (${epGt.length} eps): avg=${mean(epGt.map((e) => e.avgR)).toFixed(2)}% (win eps ${epGt.filter((e) => e.avgR > 0).length}/${epGt.length}) | Welch t_ep = ${tEp.toFixed(2)}`);
for (const e of epRows) console.log(`    ${e.d}  n=${String(e.n).padStart(3)}  10Y20d=${(e.y20 >= 0 ? '+' : '') + e.y20.toFixed(3)}  lag2=${(e.yLag2 >= 0 ? '+' : '') + e.yLag2.toFixed(3)}  St30=${e.st30.toFixed(1)}%  WR=${e.wr.toFixed(0)}%  avg=${e.avgR >= 0 ? '+' : ''}${e.avgR.toFixed(2)}%`);

// Blend B_SIMPLE_3 & B_SIMPLE_3_96H_2015 vs S3_WF!
const P3 = { sf: 0.052, lev: 2, maxConc: 8, maxPer12h: 4, mt: 0.64 };
const rS3Core = sim(s3, P3);
console.log(`\n=== 7. NON-COMPETING BLENDS vs S3_WF (S3_WF solo: $${Math.round(rS3Core.eq)}, SRm ${rS3Core.sr.toFixed(2)}) ===`);
for (const [nm, sl] of [['#38 BASE', r38], ['B_SIMPLE_3 (72h)', rS3], ['B_SIMPLE_3 (96h 20/15)', rS3_96_2015]]) {
  for (const w of [0.15, 0.25]) {
    const mdB = rS3Core.md.map((x, i) => (1 - w) * x + w * (sl.md[i] || 0));
    let eq = 1000, pk = 1000, dd = 0; for (const d of mdB) { eq *= 1 + d; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
    const sr = std(mdB) > 0 ? mean(mdB) / std(mdB) * Math.sqrt(365) : 0;
    const bp = bootPair(mdB, rS3Core.md);
    console.log(`  ${Math.round((1 - w) * 100)}/${Math.round(w * 100)} S3_WF + ${nm.padEnd(23)} | $${String(Math.round(eq)).padStart(5)} DDd:${dd.toFixed(1)}% SRm:${sr.toFixed(2)} DSR:${(dsr(mdB, 500) * 100).toFixed(0)}% ρ=${corr(rS3Core.md, sl.md).toFixed(3)} P(SR>S3)=${bp.pSr.toFixed(1)}%`);
  }
}

// ===================== 5. STREAMING EXACT 18M 1m WICK PARITY! =====================
console.log('\n=== 8. STREAMING EXACT 18M 1m INTRABAR WICK PARITY (SL BEFORE TP, ZERO RAM BLOAT!) ===');
const m1Index = new Map(); // "SYM:YYYY-MM" -> fullPath
for (const dir of M1_DIRS) {
  let files = []; try { files = await fs.readdir(dir); } catch { continue; }
  for (const f of files) {
    if (!f.endsWith('.json.gz') && !f.endsWith('.gz')) continue;
    const m = f.match(/^([A-Z0-9]+)_(\d{4}-\d{2})/);
    if (m) m1Index.set(`${m[1]}:${m[2]}`, path.join(dir, f));
  }
}
async function check1mParity(nm, trades) {
  const groups = new Map();
  for (const t of trades) {
    if (t.entryTs < D2025_07) continue;
    const ym = dkOf(t.entryTs).slice(0, 7);
    const k = `${t.sym}:${ym}`;
    if (!m1Index.has(k)) continue;
    (groups.get(k) || groups.set(k, []).get(k)).push(t);
  }
  let matched = 0, flipsToSl = 0, flipsFromSl = 0, sum1h = 0, sum1m = 0;
  for (const [k, ts] of groups) {
    let rows;
    try { rows = JSON.parse(zlib.gunzipSync(await fs.readFile(m1Index.get(k))).toString('utf8')); } catch { continue; }
    if (!Array.isArray(rows) || !rows.length) continue;
    // Also attach next month if trade crosses month boundary!
    const [sym, ym] = k.split(':');
    const [yy, mm] = ym.split('-').map(Number);
    const nextYm = `${mm === 12 ? yy + 1 : yy}-${String(mm === 12 ? 1 : mm + 1).padStart(2, '0')}`;
    if (m1Index.has(`${sym}:${nextYm}`)) {
      try { const r2 = JSON.parse(zlib.gunzipSync(await fs.readFile(m1Index.get(`${sym}:${nextYm}`))).toString('utf8')); if (Array.isArray(r2)) rows = rows.concat(r2); } catch {}
    }
    const co = COINS[ts[0].ci];
    for (const t of ts) {
      const ePx = t.ePx, sl = ePx * (1 + t.slF), tp = ePx * (1 - t.tpF), endTs = t.entryTs + t.maxH * HOUR;
      let s = 0, hi = rows.length;
      while (s < hi) { const m = (s + hi) >> 1; if (+rows[m][0] < t.entryTs) s = m + 1; else hi = m; }
      if (s >= rows.length || +rows[s][0] - t.entryTs > 120_000) continue;
      let r1m = null, re1m = 'TIME';
      for (let i = s; i < rows.length; i++) {
        const b = rows[i], bts = +b[0], o = +b[1], h = +b[2], l = +b[3], c = +b[4];
        if (bts >= endTs) break;
        if (h >= sl) { const xp = Math.max(sl, o) * 1.02; r1m = Math.max(-100, (ePx - xp) / ePx * 100 + fSum(co.fp, t.entryTs, bts) * 100 - 0.40); re1m = 'SL'; break; }
        if (l <= tp) { r1m = Math.max(-100, t.tpF * 100 + fSum(co.fp, t.entryTs, bts) * 100 - 0.40); re1m = 'TP'; break; }
        r1m = Math.max(-100, (ePx - c) / ePx * 100 + fSum(co.fp, t.entryTs, bts + 60_000) * 100 - 0.40);
      }
      if (r1m === null) continue;
      matched++; sum1h += t.r; sum1m += r1m;
      if (t.re !== 'SL' && re1m === 'SL') flipsToSl++;
      if (t.re === 'SL' && re1m !== 'SL') flipsFromSl++;
    }
  }
  console.log(`  1m PARITY ${nm.padEnd(26)} | matched=${String(matched).padStart(4)} | nonSL→SL=${flipsToSl} SL→nonSL=${flipsFromSl} | avg1h=${(sum1h / Math.max(1, matched)).toFixed(2)}% avg1m=${(sum1m / Math.max(1, matched)).toFixed(2)}% Δ=${((sum1m - sum1h) / Math.max(1, matched)).toFixed(2)}%`);
}
console.log(`  Indexed ${m1Index.size} 1m .gz chunks`);
await check1mParity('B_SIMPLE_3 (72h 25/20)', f72.filter(gS3));
await check1mParity('B_SIMPLE_3 (96h 20/15)', f96_2015.filter(gS3));
await check1mParity('#38 BASE (72h 25/20)', f72.filter(g38));

console.log(`\nPHASE 209 COMPLETE in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
