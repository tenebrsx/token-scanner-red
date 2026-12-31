/**
 * PHASE 211 — DEEP TRADE-BY-TRADE AUTOPSY OF B_SIMPLE_3 (#41) & ROUND 3 SIMPLE ITERATIONS
 *
 * Shows EVERYTHING honestly:
 *   1) Winners vs Losers anatomy (MFE, MAE, holdH, SL/TP/TIME, wick, funding, rv, qv, age, BTC24, ch24/7/14)
 *   2) Worst 10 & Best 10 trades verbatim
 *   3) MFE giveback check (how many losers were green first?)
 *   4) UNSEEN_224 autopsy (age, qv, funding interval, exchange/listing era)
 *   5) Round 3 simple hypotheses (BE ratchet, TRAIL, squeeze early-cut, ATR SL/TP, upperWick,
 *      skip deep neg funding fr<=-10bp, skip new listings <30d/<60d, max holding check, INV checks)
 *   6) Step-by-step "Fix Waterfall" table comparing: OLD BROKEN LIVE #38 → +fix top-32 → +fix isPanic → +drop BTC50 → +96h → any R3 winner!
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
const PRE_H = 220 * 24, TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 220, TOTAL_D = Math.ceil((s6End - s6Start) / DAY) + 5;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR), dIdx = (ts) => Math.floor((ts - s6Start) / DAY);
const BASE_DAY = Math.floor(s6Start / DAY);
const YR_OF_D = new Int16Array(TOTAL_D + 50);
for (let d = 0; d < YR_OF_D.length; d++) YR_OF_D[d] = new Date((BASE_DAY + d) * DAY).getUTCFullYear();
const yrOfTs = (ts) => { const j = dIdx(ts); return j >= 0 && j < YR_OF_D.length ? YR_OF_D[j] : new Date(ts).getUTCFullYear(); };
const dkOf = (ts) => new Date(ts).toISOString().slice(0, 10);
const D2023 = Date.UTC(2023, 0, 1), D2024 = Date.UTC(2024, 0, 1), D2025 = Date.UTC(2025, 0, 1);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const med = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 4, 0) / a.length : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804014327 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(dr, nT = 500) {
  const T = dr.length, s = std(dr); if (T < 30 || !(s > 0)) return 0;
  const srD = mean(dr) / s, sk = skew(dr), ku = kurt(dr), g = 0.5772156649;
  const z = (n) => Math.max(0, Math.sqrt(2 * Math.log(n)) - (Math.log(Math.log(n)) + Math.log(4 * Math.PI)) / (2 * Math.sqrt(2 * Math.log(n))));
  const eM = ((1 - g) * z(nT) + g * z(nT * Math.E)) / Math.sqrt(T);
  return normCdf((srD - eM) * Math.sqrt(T - 1) / Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD)));
}
let seed = 211211; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function bootPair(a, b, B = 3000, blk = 14) {
  const n = Math.min(a.length, b.length), nb = Math.ceil(n / blk); let wSr = 0, wEq = 0;
  for (let i = 0; i < B; i++) {
    let sa = 0, sa2 = 0, sb = 0, sb2 = 0, la = 0, lb = 0, cnt = 0;
    for (let bl = 0; bl < nb; bl++) { const st = Math.floor(rnd() * Math.max(1, n - blk)); for (let j = 0; j < blk && cnt < n; j++, cnt++) { const xa = a[st + j], xb = b[st + j]; sa += xa; sa2 += xa * xa; sb += xb; sb2 += xb * xb; la += Math.log(Math.max(1e-6, 1 + xa)); lb += Math.log(Math.max(1e-6, 1 + xb)); } }
    const ma = sa / cnt, mb = sb / cnt;
    if (ma / Math.sqrt(Math.max(1e-12, sa2 / cnt - ma * ma)) > mb / Math.sqrt(Math.max(1e-12, sb2 / cnt - mb * mb))) wSr++;
    if (la > lb) wEq++;
  }
  return { pEq: wEq / B * 100, pSr: wSr / B * 100 };
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) { const s = new Set(), o = []; if (!Array.isArray(arr)) return o; for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || s.has(t)) continue; s.add(t); o.push({ t, r }); } return o.sort((a, b) => a.t - b.t); }
function buildFp(fl) { const ts = new Float64Array(fl.length), pref = new Float64Array(fl.length + 1); for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; } return { ts, pref }; }
function ub(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
function fSum(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]; }
function buildMacroArr(pairs) { const sorted = pairs.sort((a, b) => a[0] - b[0]); const OFF = 250, arr = new Float64Array(TOTAL_D + 300).fill(NaN); let pi = 0, last = NaN; for (let d = -OFF; d < TOTAL_D + 40; d++) { while (pi < sorted.length && sorted[pi][0] <= BASE_DAY + d) { last = sorted[pi][1]; pi++; } arr[d + OFF] = last; } return (ts, lag = 1) => { const idx = Math.floor(ts / DAY) - BASE_DAY - lag + OFF; return idx >= 0 && idx < arr.length ? arr[idx] : NaN; }; }
const parseJsonDay = (arr, idx) => (arr || []).map((r) => [Math.floor(+r[0] / DAY), +r[idx]]).filter(([d, v]) => Number.isFinite(d) && Number.isFinite(v) && v > 0);

const t0 = Date.now();
const [dvBtcR, stR] = await Promise.all([readJson(path.join(FDATA, 'dvol_BTC.json')), readJson(path.join(FDATA, 'defillama_stables.json'))]);
const dvolAt = buildMacroArr(parseJsonDay(dvBtcR, 4)), stAt = buildMacroArr(parseJsonDay(stR, 1));
const unseenSet = new Set(); for (const f of await fs.readdir(UNSEEN_KL)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) unseenSet.add(s); }
const uSet = new Set(['BTCUSDT', ...unseenSet]);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();

async function loadCoin6y(sym, extraBackH = 400) {
  const mp = new Map();
  const [arch, un, ...vks] = await Promise.all([readJson(path.join(A1H, `${sym}.json`)), unseenSet.has(sym) ? readJson(path.join(UNSEEN_KL, `${sym}.json`)) : null, ...VAULTS.map(([v]) => readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)))]);
  for (const arr of [arch, un]) if (Array.isArray(arr)) for (const r of arr) { const ts = +r[0], c = +r[4], v = +r[5] || 0, qv = +r[7] || +r[6] || v * c; if (ts >= s6Start - extraBackH * HOUR && ts <= s6End + 200 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]); }
  for (const k of vks) if (Array.isArray(k)) for (const r of k) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (ts < s6Start - extraBackH * HOUR || ts > s6End + 200 * HOUR || !(c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

const btcKl = await loadCoin6y('BTCUSDT', PRE_H + 50), btcFS = s6Start - PRE_H * HOUR, bLen = PRE_H + TOTAL_H;
const btcC = new Float64Array(bLen); for (const r of btcKl) { const i = Math.floor((r[0] - btcFS) / HOUR); if (i >= 0 && i < bLen) btcC[i] = r[4]; }
const btcP = new Float64Array(bLen + 1), btcCnt = new Int32Array(bLen + 1);
for (let i = 0; i < bLen; i++) { btcP[i + 1] = btcP[i] + btcC[i]; btcCnt[i + 1] = btcCnt[i] + (btcC[i] > 0 ? 1 : 0); }
const altT30 = new Int16Array(TOTAL_H), altD30 = new Int16Array(TOTAL_H), COINS = [];
for (let i = 0; i < uList.length; i += 30) {
  await Promise.all(uList.slice(i, i + 30).map(async (sym) => {
    if (sym === 'BTCUSDT') return; const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const fp = buildFp(parseFund((await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)))));
    const p = new Float32Array(TOTAL_H), n = kl.length;
    const tsA = new Float64Array(n), oA = new Float32Array(n), hA = new Float32Array(n), lA = new Float32Array(n), cA = new Float32Array(n), qvP = new Float64Array(n + 1);
    const ch24A = new Float32Array(n).fill(NaN), ch7A = new Float32Array(n).fill(NaN), ch14A = new Float32Array(n).fill(NaN);
    for (let k = 0; k < n; k++) { const r = kl[k]; tsA[k] = r[0]; oA[k] = r[1]; hA[k] = r[2]; lA[k] = r[3]; cA[k] = r[4]; qvP[k + 1] = qvP[k] + r[5]; const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
    let p24i = 0, p7i = 0, p14i = 0;
    for (let k = 0; k < n; k++) {
      const t = tsA[k], c = cA[k];
      while (p24i < k && tsA[p24i] < t - DAY) p24i++; if (tsA[p24i] === t - DAY && cA[p24i] > 0) ch24A[k] = (c - cA[p24i]) / cA[p24i] * 100;
      while (p7i < k && tsA[p7i] < t - WEEK) p7i++; if (tsA[p7i] === t - WEEK && cA[p7i] > 0) ch7A[k] = (c - cA[p7i]) / cA[p7i] * 100;
      while (p14i < k && tsA[p14i] < t - 14 * DAY) p14i++; if (tsA[p14i] === t - 14 * DAY && cA[p14i] > 0) ch14A[k] = (c - cA[p14i]) / cA[p14i] * 100;
    }
    for (let j = 720; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 720] > 0) { altT30[j]++; if (p[j] < p[j - 720]) altD30[j]++; }
    COINS.push({ sym, isUn: unseenSet.has(sym), n, tsA, oA, hA, lA, cA, qvP, ch24A, ch7A, ch14A, fp });
  }));
}
const top32ByDay = new Array(TOTAL_D + 10);
{
  const dq = new Array(TOTAL_D + 10); for (let d = 0; d < dq.length; d++) dq[d] = [];
  for (const co of COINS) for (let k = 720; k < co.n; k++) { if (co.tsA[k] < s6Start || co.tsA[k] > s6End || (co.tsA[k] / HOUR) % 24 !== 0) continue; const d = dIdx(co.tsA[k]); if (d >= 0 && d < dq.length) { const qv = co.qvP[k + 1] - co.qvP[k + 1 - 24]; if (qv >= 10e6) dq[d].push([qv, co.sym]); } }
  for (let d = 0; d < dq.length; d++) top32ByDay[d] = new Set(dq[d].sort((a, b) => b[0] - a[0]).slice(0, 32).map((x) => x[1]));
}
const abAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && altT30[j] >= 20 ? altD30[j] / altT30[j] * 100 : NaN; };

// Rich trade simulator with optional BE / TRAIL / early-cut / ATR SL/TP!
function runTrade(co, eIdx, maxH, slF, tpF, { beAt = 0, trailTrig = 0, trailLock = 0, earlyCutH = 0, earlyCutPct = -8, earlyCutBtc = 0, slSlip = 0.02, rtFee = 0.40 } = {}) {
  if (eIdx < 0 || eIdx + maxH >= co.n) return null;
  const ePx = co.oA[eIdx], eTs = co.tsA[eIdx]; if (!(ePx > 0)) return null;
  let sl = ePx * (1 + slF), tp = tpF > 0 ? ePx * (1 - tpF) : 0, mfe = 0, mae = 0, beOn = false, trOn = false;
  const eBi = Math.floor((eTs - btcFS) / HOUR);
  const btc0 = eBi >= 0 && eBi < bLen ? btcC[eBi] : 0;
  for (let f = 0; f < maxH; f++) {
    const idx = eIdx + f, bts = co.tsA[idx], o = co.oA[idx], h = co.hA[idx], l = co.lA[idx], c = co.cA[idx];
    const fav = (ePx - l) / ePx * 100, adv = (ePx - h) / ePx * 100;
    if (fav > mfe) mfe = fav;
    if (adv < mae) mae = adv;
    if (h >= sl) {
      const xp = Math.max(sl, o) * (1 + slSlip);
      const pxR = (ePx - xp) / ePx * 100, fd = fSum(co.fp, eTs, bts) * 100;
      return { r: Math.max(-100, pxR + fd - rtFee), pxR, fd, re: trOn ? 'TRAIL' : (beOn ? 'BE' : 'SL'), holdH: f + 1, mfe, mae, eIdx, entryTs: eTs, exitTs: bts + HOUR, ePx, slF };
    }
    if (tp > 0 && l <= tp) {
      const fd = fSum(co.fp, eTs, bts) * 100;
      return { r: Math.max(-100, tpF * 100 + fd - rtFee), pxR: tpF * 100, fd, re: 'TP', holdH: f + 1, mfe, mae, eIdx, entryTs: eTs, exitTs: bts + HOUR, ePx, slF };
    }
    const curR = (ePx - c) / ePx * 100;
    if (beAt > 0 && !beOn && mfe >= beAt) { sl = Math.min(sl, ePx * (1 - 0.004)); beOn = true; }
    if (trailTrig > 0 && !trOn && mfe >= trailTrig) { sl = Math.min(sl, ePx * (1 - trailLock / 100)); trOn = true; }
    if (earlyCutH > 0 && f + 1 >= earlyCutH && curR <= earlyCutPct) {
      let btcJump = true;
      if (earlyCutBtc > 0 && btc0 > 0) { const biNow = eBi + f; btcJump = biNow < bLen && btcC[biNow] > 0 && (btcC[biNow] - btc0) / btc0 * 100 >= earlyCutBtc; }
      if (btcJump) {
        const fd = fSum(co.fp, eTs, bts + HOUR) * 100;
        return { r: Math.max(-100, curR + fd - rtFee), pxR: curR, fd, re: 'CUT', holdH: f + 1, mfe, mae, eIdx, entryTs: eTs, exitTs: bts + HOUR, ePx, slF };
      }
    }
    if (f + 1 === maxH) {
      const fd = fSum(co.fp, eTs, bts + HOUR) * 100;
      return { r: Math.max(-100, curR + fd - rtFee), pxR: curR, fd, re: 'TIME', holdH: maxH, mfe, mae, eIdx, entryTs: eTs, exitTs: bts + HOUR, ePx, slF };
    }
  }
  return null;
}

function scanAll(opts = {}) {
  const { maxH = 96, slF = 0.25, tpF = 0.20, atrMode = false, ...exitOpts } = opts;
  const out = [];
  for (let ci = 0; ci < COINS.length; ci++) {
    const co = COINS[ci]; if (co.n < 400) continue; let lastTs = 0;
    for (let k = 96; k < co.n - maxH - 3; k++) {
      const ts = co.tsA[k]; if (ts < s6Start || ts > s6End || ts - lastTs < DAY) continue;
      const o = co.oA[k], h = co.hA[k], c = co.cA[k], l = co.lA[k]; if (!(c > 0 && o > 0 && c < o)) continue;
      const qv = co.qvP[k + 1] - co.qvP[k + 1 - 24]; if (qv < 10e6) continue;
      if (!Number.isFinite(co.ch7A[k]) || co.ch7A[k] > 0 || !Number.isFinite(co.ch14A[k]) || co.ch14A[k] > 0) continue;
      const bi = Math.floor((ts - btcFS) / HOUR); if (bi < 50 * 24 || bi >= bLen || !(btcC[bi] > 0 && btcC[bi - 24] > 0)) continue;
      const btc24 = (btcC[bi] - btcC[bi - 24]) / btcC[bi - 24] * 100; if (!(btc24 > 0)) continue;
      let hi = 0; for (let j = k - 96; j < k; j++) if (co.hA[j] > hi) hi = co.hA[j];
      if (!(h > hi && c < hi)) continue;
      let as = 0; for (let j = Math.max(1, k - 13); j <= k; j++) as += Math.max(co.hA[j] - co.lA[j], Math.abs(co.hA[j] - co.cA[j - 1]), Math.abs(co.lA[j] - co.cA[j - 1]));
      const atr = (as / 14) / c;
      const uSl = atrMode ? clamp(atr * 6, 0.12, 0.30) : slF;
      const uTp = atrMode ? clamp(atr * 5, 0.12, 0.30) : tpF;
      const ex = runTrade(co, k + 1, maxH, uSl, uTp, exitOpts);
      if (!ex) continue; lastTs = ts;
      const st0 = stAt(ts, 1), st30 = stAt(ts, 31), stChg30 = st0 > 0 && st30 > 0 ? (st0 - st30) / st30 * 100 : NaN;
      const dv0 = dvolAt(ts, 1), dv5 = dvolAt(ts, 6), dvChg5 = Number.isFinite(dv0) && Number.isFinite(dv5) ? dv0 - dv5 : NaN;
      const cnt50 = btcCnt[bi + 1] - btcCnt[bi + 1 - 1200], bBear = cnt50 >= 960 && btcC[bi] < (btcP[bi + 1] - btcP[bi + 1 - 1200]) / cnt50;
      const ab = abAt(ts), ab60 = Number.isFinite(ab) && ab >= 60;
      const isPanic = btc24 <= -8 || (Number.isFinite(ab) && ab >= 88) || (Number.isFinite(dvChg5) && dvChg5 >= 8);
      const frIdx = ub(co.fp.ts, ts) - 1, frBps = frIdx >= 0 ? (co.fp.pref[frIdx + 1] - co.fp.pref[frIdx]) * 10000 : NaN;
      const fundIntervalH = frIdx >= 2 ? Math.round((co.fp.ts[frIdx] - co.fp.ts[frIdx - 1]) / HOUR) : 8;
      let rv = NaN; if (k >= 24) { const rr = []; for (let j = k - 23; j <= k; j++) if (co.cA[j - 1] > 0) rr.push((co.cA[j] - co.cA[j - 1]) / co.cA[j - 1]); if (rr.length >= 16) rv = std(rr) * 100; }
      const rng = h - l, uWick = rng > 0 ? (h - Math.max(o, c)) / rng : 0;
      const ageDays = (ts - co.tsA[0]) / DAY;
      const d = dIdx(ts);
      out.push({
        sym: co.sym, ci, isUn: co.isUn, yr: yrOfTs(ts), qv, btc24, ch24: co.ch24A[k], ch7: co.ch7A[k], ch14: co.ch14A[k],
        uWick, atrPct: atr * 100, rv, frBps, fundIntervalH, ageDays, ab, ab60, bBear, stChg30, dvChg5, isPanic,
        inT32: !!top32ByDay[d]?.has(co.sym),
        okSD: (!Number.isFinite(stChg30) || stChg30 <= 2) && (!Number.isFinite(dvChg5) || dvChg5 <= 3),
        ...ex
      });
    }
  }
  return out;
}

function sim(evs, opts = {}) {
  const { sf = 0.05, maxConc = 20, maxPer12h = 8, dropYr = 0, onlyUnseen = false, startTs = s6Start, dropSyms = null } = opts;
  const ded = new Set(), list = [];
  for (const e of [...evs].sort((a, b) => a.entryTs - b.entryTs || b.qv - a.qv || a.sym.localeCompare(b.sym))) {
    if (e.entryTs < startTs || e.entryTs > s6End) continue;
    if (dropYr && e.yr === dropYr) continue;
    if (onlyUnseen && !e.isUn) continue;
    if (dropSyms && dropSyms.has(e.sym)) continue;
    const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!ded.has(k)) { ded.add(k); list.push(e); }
  }
  const byTs = new Map(); for (const e of list) (byTs.get(e.entryTs) || byTs.set(e.entryTs, []).get(e.entryTs)).push(e);
  for (const cs of byTs.values()) cs.sort((a, b) => b.qv - a.qv || a.sym.localeCompare(b.sym));
  const open = new Map(), rec = [], md = [], exT = [], symP = new Map();
  let eq = 1000, pk = 1000, dd = 0, w = 0, gw = 0, gl = 0, pe = 1000, lastD = -1;
  for (let hr = startTs; hr <= s6End + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.exitTs <= hr) { eq += o.not * (o.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.r); exT.push(o); if (o.r > 0) { w++; gw += o.r; } else gl += Math.abs(o.r); open.delete(sy); }
    const cs = byTs.get(hr); if (cs) { while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift(); for (const t of cs) { if (open.has(t.sym) || open.size >= maxConc || rec.length >= maxPer12h) continue; let um = 0; for (const o of open.values()) um += o.m; const m = Math.min(eq * sf, Math.max(0, eq - um)); if (m < 10) continue; open.set(t.sym, { ...t, m, not: m }); rec.push(hr); } }
    let uc = 0, uw = 0; for (const o of open.values()) { const co = COINS[o.ci], f = Math.floor((hr - o.entryTs) / HOUR); if (co && f >= 0 && o.eIdx + f < co.n && f < o.holdH) { uc += o.not * (o.ePx - co.cA[o.eIdx + f]) / o.ePx; uw += o.not * Math.max(-(o.slF + 0.02), (o.ePx - co.hA[o.eIdx + f]) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; dd = Math.max(dd, pk > 0 ? (pk - ew) / pk * 100 : 0);
    const dn = dIdx(hr); if (hr <= s6End && dn !== lastD && ((hr / HOUR) % 24 === 23)) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; lastD = dn; }
  }
  const n = exT.length, yArr = [2021, 2022, 2023, 2024, 2025, 2026];
  const yrs = yArr.map((y) => { const s = exT.filter((x) => x.yr === y); return `${String(y).slice(2)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'})`; }).join(' ');
  const yGr = yArr.filter((y) => { const s = exT.filter((x) => x.yr === y); return s.length > 0 && mean(s.map((x) => x.r)) > 0; }).length;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, dsr: dsr(md, 500) * 100, yGr, yrs, md, exT, symP };
}

const gLiveBroken = (x) => !x.isPanic && x.bBear && x.ab60 && x.okSD && x.inT32 && x.ch24 <= 8;
const g38Old = (x) => x.bBear && x.ab60 && x.okSD;
const gBS3 = (x) => x.ab60 && x.okSD;

const s72 = scanAll({ maxH: 72, slF: 0.25, tpF: 0.20 });
const s96 = scanAll({ maxH: 96, slF: 0.25, tpF: 0.20 });
const s96_2015 = scanAll({ maxH: 96, slF: 0.20, tpF: 0.15 });

// ===================== 1. FULL TRADE-BY-TRADE AUTOPSY OF B_SIMPLE_3 (96h 25/20) =====================
const bs3Sim = sim(s96.filter(gBS3));
const trs = bs3Sim.exT;
const wins = trs.filter((t) => t.r > 0), loss = trs.filter((t) => t.r <= 0);
console.log(`=== 1. TRADE-BY-TRADE AUTOPSY: B_SIMPLE_3 (96h SL25/TP20, n=${trs.length} executed!) ===`);
const rc = {}; for (const t of trs) rc[t.re] = (rc[t.re] || 0) + 1;
console.log(`  Exit breakdown: TP=${rc.TP || 0} (${((rc.TP || 0) / trs.length * 100).toFixed(1)}%) | SL=${rc.SL || 0} (${((rc.SL || 0) / trs.length * 100).toFixed(1)}%) | TIME=${rc.TIME || 0} (${((rc.TIME || 0) / trs.length * 100).toFixed(1)}%)`);
console.log(`  Avg Win: +${mean(wins.map((t) => t.r)).toFixed(2)}% (med +${med(wins.map((t) => t.r)).toFixed(2)}%) | Avg Loss: ${mean(loss.map((t) => t.r)).toFixed(2)}% (med ${med(loss.map((t) => t.r)).toFixed(2)}%)`);
console.log(`  Avg Funding/tr: ${mean(trs.map((t) => t.fd)).toFixed(3)}% | Avg Price PnL/tr: +${mean(trs.map((t) => t.pxR)).toFixed(2)}%`);
console.log('\n  --- Winners vs Losers Feature Comparison (Mean / Median) ---');
for (const [k, lbl] of [
  ['mfe', 'MFE (max profit %)'], ['mae', 'MAE (max drawdown %)'], ['holdH', 'Hold hours'],
  ['ch24', '24h move %'], ['ch7', '7d move %'], ['ch14', '14d move %'],
  ['btc24', 'BTC 24h move %'], ['uWick', 'Upper wick ratio'], ['rv', '24h volatility %'],
  ['atrPct', 'ATR 14h %'], ['frBps', 'Funding bps'], ['ab', 'AltBear 30d %'],
  ['stChg30', 'Stables 30d %'], ['dvChg5', 'DVOL 5d Δ'], ['ageDays', 'Listing age (days)'],
]) {
  const wa = wins.map((t) => t[k]).filter(Number.isFinite), la = loss.map((t) => t[k]).filter(Number.isFinite);
  console.log(`  ${lbl.padEnd(22)} | WIN ${mean(wa).toFixed(2).padStart(7)} (med ${med(wa).toFixed(2).padStart(6)}) | LOSS ${mean(la).toFixed(2).padStart(7)} (med ${med(la).toFixed(2).padStart(6)})`);
}
console.log(`  Median 24h vol: WIN $${(med(wins.map((t) => t.qv)) / 1e6).toFixed(1)}M | LOSS $${(med(loss.map((t) => t.qv)) / 1e6).toFixed(1)}M`);
console.log(`  MFE Givebacks (losers that were green FIRST): >=+5%: ${loss.filter((t) => t.mfe >= 5).length}/${loss.length} (${(loss.filter((t) => t.mfe >= 5).length / loss.length * 100).toFixed(1)}%) | >=+10%: ${loss.filter((t) => t.mfe >= 10).length}/${loss.length} | >=+12%: ${loss.filter((t) => t.mfe >= 12).length}/${loss.length}`);

console.log('\n  --- Worst 10 Trades (B_SIMPLE_3 96h SL25/TP20) ---');
for (const t of [...trs].sort((a, b) => a.r - b.r).slice(0, 10)) {
  console.log(`    ${dkOf(t.entryTs)} ${t.sym.padEnd(13)} ${t.re.padEnd(4)} ${t.r.toFixed(2).padStart(7)}% | MFE:+${t.mfe.toFixed(1)}% hold:${t.holdH}h qv:$${(t.qv / 1e6).toFixed(0)}M rv:${t.rv.toFixed(1)}% fr:${Number.isFinite(t.frBps) ? t.frBps.toFixed(1) : '?'}bp int:${t.fundIntervalH}h age:${t.ageDays.toFixed(0)}d un:${t.isUn ? 'Y' : 'N'}`);
}
console.log('\n  --- Best 10 Trades (B_SIMPLE_3 96h SL25/TP20) ---');
for (const t of [...trs].sort((a, b) => b.r - a.r).slice(0, 10)) {
  console.log(`    ${dkOf(t.entryTs)} ${t.sym.padEnd(13)} ${t.re.padEnd(4)} +${t.r.toFixed(2).padStart(6)}% | MAE:${t.mae.toFixed(1)}% hold:${t.holdH}h qv:$${(t.qv / 1e6).toFixed(0)}M rv:${t.rv.toFixed(1)}% fr:${Number.isFinite(t.frBps) ? t.frBps.toFixed(1) : '?'}bp age:${t.ageDays.toFixed(0)}d un:${t.isUn ? 'Y' : 'N'}`);
}

console.log('\n=== 2. UNSEEN_224 AUTOPSY (WHY WAS IT FLAT?) ===');
const unTrs = s96.filter((x) => gBS3(x) && x.isUn);
for (const [lbl, fn] of [
  ['ALL UNSEEN_224', () => true],
  ['age < 30d', (t) => t.ageDays < 30],
  ['age 30–90d', (t) => t.ageDays >= 30 && t.ageDays < 90],
  ['age >= 90d', (t) => t.ageDays >= 90],
  ['4h/1h funding (<8h)', (t) => t.fundIntervalH < 8],
  ['8h normal funding', (t) => t.fundIntervalH >= 8],
  ['frBps < -5bp', (t) => t.frBps < -5],
  ['frBps >= -5bp', (t) => t.frBps >= -5],
  ['ch24 > +5%', (t) => t.ch24 > 5],
  ['ch24 <= +5%', (t) => t.ch24 <= 5],
  ['uWick >= 0.30', (t) => t.uWick >= 0.30],
  ['uWick < 0.30', (t) => t.uWick < 0.30],
]) {
  const s = unTrs.filter(fn);
  console.log(`  ${lbl.padEnd(22)} | n=${String(s.length).padStart(2)} WR:${s.length ? (s.filter((x) => x.r > 0).length / s.length * 100).toFixed(0) : '-'}% avg:${s.length ? mean(s.map((x) => x.r)).toFixed(2) : '-'}%`);
}

console.log('\n=== 3. ROUND 3 SIMPLE ITERATIONS (TEST HONESTLY — KEEP ONLY WHAT BEATS BASE BOTH ERAS!) ===');
const baseR = sim(s96.filter(gBS3));
const testVar = (nm, evs, fn = gBS3, opts = {}) => {
  const f = evs.filter(fn), r = sim(f, opts);
  const top20 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map((x) => x[0]));
  const ex20 = sim(f, { ...opts, dropSyms: top20 }), ex22 = sim(f, { ...opts, dropYr: 2022 });
  const un = sim(f, { ...opts, onlyUnseen: true, startTs: D2025 });
  const bp = bootPair(r.md, baseR.md);
  console.log(`  ${nm.padEnd(32)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(4)} DD:${r.dd.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR:${r.dsr.toFixed(0)}% [${r.yGr}/6y] EX20:$${Math.round(ex20.eq)} ex22:$${Math.round(ex22.eq)} UN:$${Math.round(un.eq)}(${un.n}) P(SR)=${bp.pSr.toFixed(1)}%`);
  return r;
};
// Exits / trade management
testVar('BASE: BS3 96h SL25/TP20', s96);
testVar('R3a: BE @ +8%', scanAll({ maxH: 96, slF: 0.25, tpF: 0.20, beAt: 8 }));
testVar('R3b: BE @ +10%', scanAll({ maxH: 96, slF: 0.25, tpF: 0.20, beAt: 10 }));
testVar('R3c: TRAIL +10% → lock +3%', scanAll({ maxH: 96, slF: 0.25, tpF: 0.20, trailTrig: 10, trailLock: 3 }));
testVar('R3d: EarlyCut 24h <= -8%', scanAll({ maxH: 96, slF: 0.25, tpF: 0.20, earlyCutH: 24, earlyCutPct: -8 }));
testVar('R3e: EarlyCut 24h <= -5% & BTC+3', scanAll({ maxH: 96, slF: 0.25, tpF: 0.20, earlyCutH: 24, earlyCutPct: -5, earlyCutBtc: 3 }));
testVar('R3f: ATR SL(6x) / TP(5x) [12–30]', scanAll({ maxH: 96, atrMode: true }));
// Simple entry filters (check if ANY actually help BOTH eras without killing n!)
testVar('R3g: Skip fr <= -10bp (squeeze)', s96, (x) => gBS3(x) && (!Number.isFinite(x.frBps) || x.frBps > -10));
testVar('R3h: Skip fr <= -5bp', s96, (x) => gBS3(x) && (!Number.isFinite(x.frBps) || x.frBps > -5));
testVar('R3i: Skip age < 30d (new coin)', s96, (x) => gBS3(x) && x.ageDays >= 30);
testVar('R3j: Skip age < 60d', s96, (x) => gBS3(x) && x.ageDays >= 60);
testVar('R3k: Skip 4h/1h accel fund', s96, (x) => gBS3(x) && x.fundIntervalH >= 8);
testVar('R3l: UpperWick >= 0.25', s96, (x) => gBS3(x) && x.uWick >= 0.25);
testVar('R3m: UpperWick >= 0.40', s96, (x) => gBS3(x) && x.uWick >= 0.40);
testVar('R3n: Skip ch24 > +8%', s96, (x) => gBS3(x) && x.ch24 <= 8);
testVar('R3o: SL20/TP15 (simpler tight)', s96_2015);
testVar('R3p: 20s 5% -> 10s 10% (2x size)', s96, gBS3, { sf: 0.10, maxConc: 10, maxPer12h: 4 });
testVar('R3q: BS3 + 96h + 8s/12h cap', s96, gBS3, { sf: 0.05, maxConc: 20, maxPer12h: 8 });

console.log('\n=== 4. HONEST BEFORE → AFTER FIX WATERFALL ===');
const rows = [
  ['1. OLD LIVE #38 (t32+chg<=8+isPanic)', s72, gLiveBroken],
  ['2. +Fix C-37 (all >=$10M, no chg<=8)', s72, (x) => !x.isPanic && g38Old(x)],
  ['3. +Fix C-38 (drop isPanic block)', s72, g38Old],
  ['4. +Fix C-39 (drop BTC<50d = BS3 72)', s72, gBS3],
  ['5. +Hold 96h (BS3 96h SL25/TP20)', s96, gBS3],
  ['6. Alt: BS3 96h SL20/TP15', s96_2015, gBS3],
];
const rOld = sim(s72.filter(gLiveBroken));
for (const [nm, evs, fn] of rows) {
  const f = evs.filter(fn), r = sim(f);
  const top20 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map((x) => x[0]));
  const ex20 = sim(f, { dropSyms: top20 }), ex22 = sim(f, { dropYr: 2022 }), un = sim(f, { onlyUnseen: true, startTs: D2025 });
  const bp = bootPair(r.md, rOld.md);
  console.log(`  ${nm.padEnd(37)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(4)} DDw:${r.dd.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR:${r.dsr.toFixed(0)}% [${r.yGr}/6y] EX20:$${Math.round(ex20.eq)} ex22:$${Math.round(ex22.eq)} UN:$${Math.round(un.eq)}(${un.n}) vsOld P(Eq)=${bp.pEq.toFixed(1)}%/P(SR)=${bp.pSr.toFixed(1)}% | ${r.yrs}`);
}

console.log(`\nPHASE 211 COMPLETE in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
