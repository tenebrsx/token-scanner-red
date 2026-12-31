/**
 * PHASE 200 — 6-YEAR 695-COIN REALITY TEST & TORTURE ON LH1e + BTC24>0
 *
 * Tests whether phase199b's 18M winner (`LH1e + BTC24>0`: failed 72h high inside 7d+14d downtrend
 * while BTC is green) is a TIMELESS CRYPTO LAW across bull/bear/chop (2021–2026) — or an 18M fluke!
 *
 * Brutal anti-overfit gates (AGENTS.md):
 *   - Full 6Y 695c universe (2021–2026) incl. UNSEEN_224 new 2025–26 listings; BTCUSDT loaded separately
 *   - Real Binance funding accrual (SHORT receives +r, LONG pays +r) + 0.40% RT + 2.0% SL overshoot
 *   - Liquid floor qv24 >= $10M & deterministic tie-break (qv24 desc, sym asc)
 *   - Year-by-year breakdown (2021..2026) + 2021–23 vs 2024–26 blind split + UNSEEN_224 standalone
 *   - Full portfolio re-sim EX-TOP-10-COINS, EX-TOP-20-COINS, EX-2022, EX-OCT25
 *   - BTC24 plateau (>-1 / >0 / >+1 / >+2 vs <=0) + inverted LONG side check
 *   - Neighbor plateau (FHI48/72/96, ch7 only / ch14 only / both, SL15/20/25, 48h/72h/96h)
 *   - Torture (k+2, 5% SL, 0.60% RT), delay sweep (k+1..k+12h), fee sweep (0.40%..2.00% RT)
 *   - DSR500, P(ret>0), monthly green rate, daily ρ & 80/20 blend vs 6Y S3_WF!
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
const oct0 = Date.UTC(2025, 9, 1), oct1 = Date.UTC(2025, 10, 1);
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 200;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 4, 0) / a.length : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const yrOf = (ts) => new Date(ts).getUTCFullYear();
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
let seed = 200200; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function bootPGt0(a, B = 2000) {
  const n = a.length; let win = 0;
  for (let i = 0; i < B; i++) { let s = 0; for (let j = 0; j < n; j++) s += a[Math.floor(rnd() * n)]; if (s > 0) win++; }
  return win / B * 100;
}
function bootPGt(a, b, B = 2000) {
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
      return { r: Math.max(-100, pxR + fAcc - rtFee), exitTs: bts + HOUR, re: 'SL', slF, dir, entryTs: eTs, ePx, fAcc, holdH: f + 1 };
    }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) {
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts) * 100;
      return { r: tpF * 100 + fAcc - rtFee, exitTs: bts + HOUR, re: 'TP', slF, dir, entryTs: eTs, ePx, fAcc, holdH: f + 1 };
    }
    if (f + 1 === maxH) {
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts + HOUR) * 100;
      const pxR = isS ? (ePx - c) / ePx * 100 : (c - ePx) / ePx * 100;
      return { r: Math.max(-100, pxR + fAcc - rtFee), exitTs: bts + HOUR, re: 'TIME', slF, dir, entryTs: eTs, ePx, fAcc, holdH: maxH };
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

async function loadCoin6y(sym) {
  const mp = new Map();
  const [arch, un, ...vks] = await Promise.all([
    readJson(path.join(A1H, `${sym}.json`)),
    unseenSet.has(sym) ? readJson(path.join(UNSEEN_KL, `${sym}.json`)) : null,
    ...VAULTS.map(([v]) => readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`))),
  ]);
  for (const arr of [arch, un]) if (Array.isArray(arr)) for (const r of arr) {
    const ts = +r[0], c = +r[4], v = +r[5] || 0, qv = +r[7] || +r[6] || v * c;
    if (ts >= s6Start - 400 * HOUR && ts <= s6End + 160 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]);
  }
  for (const k of vks) if (Array.isArray(k)) for (const r of k) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (ts < s6Start - 400 * HOUR || ts > s6End + 160 * HOUR || !(c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

// Always load BTCUSDT separately!
const btcKl = await loadCoin6y('BTCUSDT'), btcC = new Float32Array(TOTAL_H);
for (const r of btcKl) { const i = hIdx(r[0]); if (i >= 0 && i < TOTAL_H) btcC[i] = r[4]; }

// Note: some archive_2021_2024_1h rows have quote vol in r[7] (Binance kline), fallback to v*c if absent.
// Pass 1: compute flush rate for S3_WF benchmark
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H);
const EV = {}; // key -> array of lightweight events (compact closed+worst-wick curve on demand = none, store hourly eq Δ or realized + sl-capped DD!)
const pushEv = (id, sym, isUnseen, ts, qv, ex, extra, lm, cd = DAY) => {
  if (!ex || ts - (lm[id] || 0) < cd) return;
  lm[id] = ts;
  (EV[id] ||= []).push({ sym, isUnseen, ts, yr: yrOf(ts), qv, entryTs: ex.entryTs, exitTs: ex.exitTs, r: ex.r, fAcc: ex.fAcc, slF: ex.slF, dir: ex.dir, re: ex.re, ...extra });
};
// For exact hourly mark-to-market drawdown on key portfolios, keep minimal path arrays (close, worstWick) only for primary LH1e & LH1e_b0!
const PATH_MTM = new Map(); // `${sym}:${entryTs}:${holdH}` -> Float32Array(2*holdH) [closeR, wickR]
function saveMtmPath(sym, kl, eIdx, eTs, ePx, dir, holdH, slF) {
  const key = `${sym}:${eTs}:${holdH}`;
  if (PATH_MTM.has(key)) return key;
  const arr = new Float32Array(holdH * 2);
  const isS = dir < 0, wCap = slF > 0 ? -(slF + 0.02) : -1;
  for (let f = 0; f < holdH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const c = br[4], wp = isS ? br[2] : br[3];
    arr[f * 2] = isS ? (ePx - c) / ePx : (c - ePx) / ePx;
    arr[f * 2 + 1] = Math.max(wCap, isS ? (ePx - wp) / ePx : (wp - ePx) / ePx);
  }
  PATH_MTM.set(key, arr);
  return key;
}

// First load flush breadth
for (let i = 0; i < uList.length; i += 30) {
  await Promise.all(uList.slice(i, i + 30).map(async (sym) => {
    if (sym === 'BTCUSDT') return;
    const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
    for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; }
  }));
}
const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };

let loadedCoins = 0;
for (let i = 0; i < uList.length; i += 25) {
  await Promise.all(uList.slice(i, i + 25).map(async (sym) => {
    if (sym === 'BTCUSDT') return;
    const kl = await loadCoin6y(sym); if (kl.length < 400) return;
    loadedCoins++;
    const rf = (await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)));
    const fl = parseFund(rf), fp = buildFundPrefix(fl);
    const px = new Map(); for (const r of kl) px.set(r[0], r[4]);
    const isUn = unseenSet.has(sym), n = kl.length;
    const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][5];
    const lm = {};
    for (let k = 48; k < n - 112; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], c = kl[k][4];
      if (ts < s6Start || ts > s6End || !(c > 0 && o > 0)) continue;
      const qv = qvP[k + 1] - qvP[Math.max(0, k + 1 - 24)]; if (qv < 10e6) continue;
      const bi = hIdx(ts); if (bi < 24 || bi >= TOTAL_H || !(btcC[bi] > 0 && btcC[bi - 24] > 0)) continue;
      const btc24 = (btcC[bi] - btcC[bi - 24]) / btcC[bi - 24] * 100;
      const btc4 = bi >= 4 && btcC[bi - 4] > 0 ? (btcC[bi] - btcC[bi - 4]) / btcC[bi - 4] * 100 : 0;

      const p4 = px.get(ts - 4 * HOUR), p24 = px.get(ts - DAY), p7d = px.get(ts - WEEK), p14d = px.get(ts - 14 * DAY);
      const ch4 = p4 > 0 ? (c - p4) / p4 * 100 : NaN;
      const ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const ch7d = p7d > 0 ? (c - p7d) / p7d * 100 : NaN;
      const ch14d = p14d > 0 ? (c - p14d) / p14d * 100 : NaN;
      const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;

      // S3_WF benchmark (OHLC+funding exact)
      if (Number.isFinite(ch24) && ch24 <= -20 && c > o && ch4 <= -4 && btc4 <= -1 && flAt(ts) >= 35 && k >= 14) {
        let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
        const atr = Math.max(0.005, (as / 14) / c), slF = clamp(atr * 4, 0.10, 0.30), tpF = clamp(atr * 8, 0.20, 0.65);
        pushEv('S3_WF', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], 1, 72, slF, tpF), {}, lm);
      }

      // 48h / 72h / 96h failed highs
      let hi48 = 0, hi72 = 0, hi96 = 0;
      if (k >= 96) for (let j = k - 96; j < k; j++) { const hj = kl[j][2]; if (hj > hi96) hi96 = hj; if (j >= k - 72 && hj > hi72) hi72 = hj; if (j >= k - 48 && hj > hi48) hi48 = hj; }
      else if (k >= 72) for (let j = k - 72; j < k; j++) { const hj = kl[j][2]; if (hj > hi72) hi72 = hj; if (j >= k - 48 && hj > hi48) hi48 = hj; }
      else continue;
      const f48 = h > hi48 && c < hi48 && c < o;
      const f72 = h > hi72 && c < hi72 && c < o;
      const f96 = k >= 96 && h > hi96 && c < hi96 && c < o;
      const dt7 = Number.isFinite(ch7d) && ch7d <= 0;
      const dt14 = Number.isFinite(ch14d) && ch14d <= 0;
      const lh1 = f72 && dt7;
      const lh1e = f72 && dt7 && dt14;

      // Controls (unconditional 1% sample? No, full 24h cooldown like 18M!)
      pushEv('0_UNCOND_SHORT', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0), {}, lm);
      if (dt7 && dt14) pushEv('0_DT14_ONLY', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0), {}, lm);
      if (dt7 && dt14 && btc24 > 0) pushEv('0_DT14_b>0', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0), {}, lm);

      // Core LH1e & LH1 & BTC24 plateau!
      if (lh1e) {
        const exBase = runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0);
        const mk = exBase ? saveMtmPath(sym, kl, k + 1, eb[0], eb[1], -1, exBase.holdH, 0.20) : null;
        pushEv('LH1e_ALL', sym, isUn, ts, qv, exBase, { mk }, lm);
        pushEv('LH1e_INV_LONG', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], 1, 72, 0.20, 0), {}, lm);
        if (btc24 <= 0) pushEv('LH1e_b<=0', sym, isUn, ts, qv, exBase, { mk }, lm);
        for (const bt of [-1, 0, 1, 2]) if (btc24 > bt) pushEv(`LH1e_b>${bt}`, sym, isUn, ts, qv, exBase, { mk }, lm);
        if (btc24 > 0) {
          pushEv('LH1e_b>0_INV_L', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], 1, 72, 0.20, 0), {}, lm);
          pushEv('LH1e_b>0_NOSL', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0, 0), {}, lm);
          pushEv('LH1e_b>0_SL15', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.15, 0), {}, lm);
          pushEv('LH1e_b>0_SL25', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.25, 0), {}, lm);
          pushEv('LH1e_b>0_SL25_TP20', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.25, 0.20), {}, lm);
          pushEv('LH1e_b>0_48h', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 48, 0.20, 0), {}, lm);
          pushEv('LH1e_b>0_96h', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 96, 0.20, 0), {}, lm);
          // Torture & delay & fee sweeps
          const eb2 = kl[k + 2];
          if (eb2 && eb2[1] > 0) pushEv('TORT_LH1e_b>0', sym, isUn, ts, qv, runDir(kl, fp, k + 2, eb2[0], eb2[1], -1, 72, 0.20, 0, { slSlip: 0.05, rtFee: 0.60 }), {}, lm);
          for (const dly of [2, 4, 6, 12]) { const ed = kl[k + dly]; if (ed && ed[1] > 0) pushEv(`DLY${dly}_b>0`, sym, isUn, ts, qv, runDir(kl, fp, k + dly, ed[0], ed[1], -1, 72, 0.20, 0), {}, lm); }
          for (const fee of [0.80, 1.20, 2.00]) pushEv(`FEE${fee}_b>0`, sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0, { rtFee: fee }), {}, lm);
        }
      }
      // Neighbors (plateau anti-overfit!)
      if (lh1 && btc24 > 0) pushEv('LH1_ch7_b>0', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0), {}, lm);
      if (f72 && dt14 && btc24 > 0) pushEv('FHI72_ch14_b>0', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0), {}, lm);
      if (f48 && dt7 && dt14 && btc24 > 0) pushEv('FHI48_dt14_b>0', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0), {}, lm);
      if (f96 && dt7 && dt14 && btc24 > 0) pushEv('FHI96_dt14_b>0', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0), {}, lm);
      if (f72 && ch7d >= 10) pushEv('TOP_FHI72_ch7>=10', sym, isUn, ts, qv, runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.20, 0), {}, lm);
    }
  }));
}
console.log(`Loaded ${loadedCoins} 6Y coins (${unseenSet.size} unseen) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// Event-level summary helper (with week-clustered tW & 2021–26 year splits!)
function evSummary(id) {
  const a = EV[id] || []; if (!a.length) return;
  const rs = a.map((x) => x.r), wr = rs.filter((r) => r > 0).length / rs.length * 100;
  const gw = rs.filter((r) => r > 0).reduce((s, r) => s + r, 0), gl = Math.abs(rs.filter((r) => r <= 0).reduce((s, r) => s + r, 0));
  const byW = new Map(); for (const x of a) { const wk = Math.floor(x.ts / WEEK); (byW.get(wk) || byW.set(wk, []).get(wk)).push(x.r); }
  const wkM = [...byW.values()].map(mean), tW = wkM.length >= 2 && std(wkM) > 0 ? mean(wkM) / (std(wkM) / Math.sqrt(wkM.length)) : 0;
  const y1 = a.filter((x) => x.yr <= 2023).map((x) => x.r), y2 = a.filter((x) => x.yr >= 2024).map((x) => x.r);
  const un = a.filter((x) => x.isUnseen).map((x) => x.r);
  const ys = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { const s = a.filter((x) => x.yr === y).map((x) => x.r); return `${String(y).slice(2)}:${s.length ? (mean(s) >= 0 ? '+' : '') + mean(s).toFixed(1) : '-'}`; }).join(' ');
  console.log(`  ${id.padEnd(20)} | n=${String(a.length).padStart(6)} WR:${wr.toFixed(1)}% PF:${(gl ? gw / gl : 99).toFixed(2)} avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% tW=${tW.toFixed(2)} | 21-23:${mean(y1).toFixed(2)}% 24-26:${mean(y2).toFixed(2)}% UN:${un.length}(${un.length ? mean(un).toFixed(2) : '-'}%) | ${ys}`);
}

console.log('\n=== PART 1: 6Y 695c EVENT-LEVEL REALITY CHECK (0.40% RT + 2% SL + REAL FUNDING) ===');
['0_UNCOND_SHORT', '0_DT14_ONLY', '0_DT14_b>0', 'TOP_FHI72_ch7>=10', 'LH1e_ALL', 'LH1e_b<=0', 'LH1e_b>-1', 'LH1e_b>0', 'LH1e_b>1', 'LH1e_b>2', 'LH1e_INV_LONG', 'LH1e_b>0_INV_L', 'LH1_ch7_b>0', 'FHI72_ch14_b>0', 'FHI48_dt14_b>0', 'FHI96_dt14_b>0', 'LH1e_b>0_SL15', 'LH1e_b>0_SL25', 'LH1e_b>0_SL25_TP20', 'LH1e_b>0_NOSL', 'LH1e_b>0_48h', 'LH1e_b>0_96h'].forEach(evSummary);

// Portfolio sim (compounding $1,000, deterministic tie-break qv24 desc then sym asc, MTM DDw where PATH_MTM exists else realized+worst-open-loss proxy)
const dedup = (arr) => {
  const s = new Set(), o = [];
  for (const e of [...arr].sort((a, b) => a.entryTs - b.entryTs || b.qv - a.qv || a.sym.localeCompare(b.sym))) {
    const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`;
    if (!s.has(k)) { s.add(k); o.push(e); }
  }
  return o;
};
function sim6Port(evs, { sf = 0.05, lev = 1, maxConc = 20, maxPer12h = 8, mt = 1.0, dropSyms = null, onlyUnseen = false, dropYr = 0, dropOct25 = false, startTs = s6Start, endTs = s6End } = {}) {
  const list = dedup(evs).filter((e) =>
    e.entryTs >= startTs && e.entryTs <= endTs &&
    (!dropSyms || !dropSyms.has(e.sym)) &&
    (!onlyUnseen || e.isUnseen) &&
    (!dropYr || e.yr !== dropYr) &&
    (!dropOct25 || e.entryTs < oct0 || e.entryTs >= oct1)
  );
  const byTs = new Map(); for (const e of list) (byTs.get(e.entryTs) || byTs.set(e.entryTs, []).get(e.entryTs)).push(e);
  for (const cs of byTs.values()) cs.sort((a, b) => b.qv - a.qv || a.sym.localeCompare(b.sym));
  const open = new Map(), rec = [], md = [], moEq = new Map(), yrEq = new Map(), symP = new Map(), exT = [];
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
        const m = Math.min(eq * sf, Math.max(0, eq * mt - um));
        if (m < 10) continue; open.set(t.sym, { ...t, m, not: m * lev }); rec.push(hr);
      }
    }
    let uc = 0, uw = 0;
    for (const o of open.values()) {
      const pArr = o.mk ? PATH_MTM.get(o.mk) : null;
      if (pArr) {
        const f = Math.floor((hr - o.entryTs) / HOUR);
        if (f >= 0 && f * 2 + 1 < pArr.length) { uc += o.not * pArr[f * 2]; uw += o.not * pArr[f * 2 + 1]; }
      }
    }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw);
    if (ec > pk) pk = ec; dd = Math.max(dd, pk > 0 ? (pk - ew) / pk * 100 : 0);
    if (hr <= endTs && new Date(hr).getUTCHours() === 23) {
      const dk = new Date(hr).toISOString().slice(0, 10);
      if (dk !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; pd = dk; }
      moEq.set(dk.slice(0, 7), ec); yrEq.set(dk.slice(0, 4), ec);
    }
  }
  const mos = [...moEq.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  let moGr = 0, pm = 1000; for (const [, v] of mos) { if (v > pm) moGr++; pm = v; }
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { const s = exT.filter((x) => x.yr === y); return `${String(y).slice(2)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`; }).join(' ');
  const yGr = [2021, 2022, 2023, 2024, 2025, 2026].filter((y) => { const s = exT.filter((x) => x.yr === y); return s.length > 0 && mean(s.map((x) => x.r)) > 0; }).length;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, dsr500: dsr(md, 500) * 100, p0: bootPGt0(md), moGr, moTot: mos.length, yGr, yrs, md, symP };
}

const P20 = { sf: 0.05, lev: 1, maxConc: 20, maxPer12h: 8, mt: 1.0 };
const P10 = { sf: 0.10, lev: 1, maxConc: 10, maxPer12h: 4, mt: 1.0 };
function rep6(nm, id, opts = P20) {
  const evs = EV[id] || [];
  const r = sim6Port(evs, opts);
  const top10 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const top20 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map((x) => x[0]));
  const ex10 = sim6Port(evs, { ...opts, dropSyms: top10 });
  const ex20 = sim6Port(evs, { ...opts, dropSyms: top20 });
  const un = sim6Port(evs, { ...opts, onlyUnseen: true, startTs: Date.UTC(2025, 0, 1) });
  console.log(`  ${nm.padEnd(24)} | n=${String(r.n).padStart(5)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(6)} DD:${r.dd.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR:${r.dsr500.toFixed(0)}% P0:${r.p0.toFixed(0)}% Mo:${r.moGr}/${r.moTot} [${r.yGr}/6y] EX10:$${Math.round(ex10.eq)} EX20:$${Math.round(ex20.eq)} UN:$${Math.round(un.eq)}(${un.n}) | ${r.yrs}`);
  return r;
}

console.log('\n=== PART 2: 6Y $1,000 PORTFOLIO REALITY CHECK (20s 1x, DET TIE-BREAK qv24↓, 2021–2026) ===');
rep6('CTRL: 0_UNCOND_SHORT', '0_UNCOND_SHORT');
rep6('CTRL: 0_DT14_ONLY', '0_DT14_ONLY');
rep6('CTRL: 0_DT14_b>0', '0_DT14_b>0');
rep6('TOP_FHI72_ch7>=10', 'TOP_FHI72_ch7>=10');
const rAll = rep6('LH1e_ALL (20s)', 'LH1e_ALL');
rep6('LH1e_b<=0 (BTC red)', 'LH1e_b<=0');
const rB0 = rep6('LH1e_b>0 (20s)', 'LH1e_b>0');
rep6('LH1e_b>-1 (20s)', 'LH1e_b>-1');
rep6('LH1e_b>1 (20s)', 'LH1e_b>1');
rep6('LH1e_b>2 (20s)', 'LH1e_b>2');
rep6('LH1e_b>0 (10s 1x)', 'LH1e_b>0', P10);
rep6('LH1_ch7_b>0 (20s)', 'LH1_ch7_b>0');
rep6('FHI72_ch14_b>0 (20s)', 'FHI72_ch14_b>0');
rep6('FHI48_dt14_b>0 (20s)', 'FHI48_dt14_b>0');
rep6('FHI96_dt14_b>0 (20s)', 'FHI96_dt14_b>0');
rep6('LH1e_b>0_SL15', 'LH1e_b>0_SL15');
rep6('LH1e_b>0_SL25', 'LH1e_b>0_SL25');
rep6('LH1e_b>0_SL25_TP20', 'LH1e_b>0_SL25_TP20');
rep6('LH1e_b>0_48h', 'LH1e_b>0_48h');
rep6('LH1e_b>0_96h', 'LH1e_b>0_96h');

console.log('\n=== PART 3: BLIND ERA SPLITS, EX-2022, EX-OCT25, TORTURE, DELAY & FEE SWEEP ===');
rep6('2021–23 LH1e_b>0', 'LH1e_b>0', { ...P20, startTs: Date.UTC(2021, 0, 1), endTs: Date.UTC(2023, 11, 31) });
rep6('2024–26 LH1e_b>0', 'LH1e_b>0', { ...P20, startTs: Date.UTC(2024, 0, 1), endTs: s6End });
rep6('EX-2022 LH1e_b>0', 'LH1e_b>0', { ...P20, dropYr: 2022 });
rep6('EX-OCT25 LH1e_b>0', 'LH1e_b>0', { ...P20, dropOct25: true });
rep6('TORT LH1e_b>0 (k+2,5%,.6%)', 'TORT_LH1e_b>0');
for (const dly of [2, 4, 6, 12]) rep6(`DELAY k+${dly}h LH1e_b>0`, `DLY${dly}_b>0`);
for (const fee of [0.80, 1.20, 2.00]) rep6(`FEE ${fee}% RT LH1e_b>0`, `FEE${fee}_b>0`);

console.log('\n=== PART 4: 6Y BLEND VS S3_WF (EXACT 6Y BENCHMARK, 0.65x*8% 2x) ===');
const rS3 = sim6Port(EV.S3_WF || [], { sf: 0.052, lev: 2, maxConc: 8, maxPer12h: 4, mt: 0.64 });
console.log(`  S3_WF solo (6Y)          | n=${rS3.n} WR:${rS3.wr.toFixed(1)}% PF:${rS3.pf.toFixed(2)} $${Math.round(rS3.eq)} SRm:${rS3.sr.toFixed(2)} DSR:${rS3.dsr500.toFixed(0)}% Mo:${rS3.moGr}/${rS3.moTot} [${rS3.yGr}/6y] | ${rS3.yrs}`);
for (const [nm, sl] of [['LH1e_ALL', rAll], ['LH1e_b>0', rB0]]) {
  for (const w of [0.20, 0.30]) {
    const mdB = rS3.md.map((x, i) => (1 - w) * x + w * (sl.md[i] || 0));
    let eq = 1000, pk = 1000, dd = 0; for (const d of mdB) { eq *= (1 + d); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
    const sr = std(mdB) > 0 ? mean(mdB) / std(mdB) * Math.sqrt(365) : 0;
    console.log(`  ${Math.round((1 - w) * 100)}/${Math.round(w * 100)} S3_WF + ${nm.padEnd(9)} | $${String(Math.round(eq)).padStart(6)} DDd:${dd.toFixed(1)}% SRm:${sr.toFixed(2)} (vs ${rS3.sr.toFixed(2)}) DSR:${(dsr(mdB, 500) * 100).toFixed(0)}% ρ=${corr(rS3.md, sl.md).toFixed(3)} P>S3=${bootPGt(mdB, rS3.md).toFixed(1)}%`);
  }
}

console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
