/**
 * PHASE 199B — EXACT 1m WICK PARITY (MEMORY-SAFE) + BTC24>0 STRUCTURAL CHECK + NON-COMPETING #31 SLEEVE (18M ONLY)
 *
 * Fixes phase199's Part 3 OOM by streaming one (sym, ym) 1m chunk at a time (zero unbounded cache).
 * Tests phase199's two surprising conditional discoveries cleanly WITHOUT filter-stacking:
 *   1) Idiosyncratic weakness: shorting failed bounces while BTC24 > 0 (plateau: -1/0/+1/+2)
 *      vs market-wide flushes (BTC24 <= 0) — checks LH1, LH1e, LH2, LH4, and BASE_V1!
 *   2) Hollow short-covering bounce check: shortCover inside downtrend (ch7<=0) vs uptrend (ch7>0)!
 *   3) Exact Binance 1m intrabar wick parity (SL before TP + minute-exact funding) on executed trades!
 *   4) Non-competing 80/20 & 70/30 sleeve blend with #31 CORE25 V3.1 (zero slot cannibalization!).
 *
 * ZERO edits to any live or locked file. STRICTLY 18M ONLY (no 6Y yet).
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000, WEEK = 7 * DAY;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const FDATA = path.join(CACHE, 'frontier_data');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const oct0 = Date.UTC(2025, 9, 1), oct1 = Date.UTC(2025, 10, 1);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 4, 0) / a.length : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const half18 = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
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
let seed = 199200; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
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
function bootPGt0(a, B = 1500) {
  const n = a.length; let win = 0;
  for (let i = 0; i < B; i++) { let s = 0; for (let j = 0; j < n; j++) s += a[Math.floor(rnd() * n)]; if (s > 0) win++; }
  return win / B * 100;
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
const agg1h = (kl) => {
  const mp = new Map();
  for (const r of kl) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};
function buildFundPrefix(fl) {
  const ts = new Float64Array(fl.length), pref = new Float64Array(fl.length + 1);
  for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; }
  return { ts, pref };
}
function upperBound(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
function fundSumBetween(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[upperBound(fp.ts, e)] - fp.pref[upperBound(fp.ts, s)]; }
const fngRaw = (await readJson(path.join(FDATA, 'fng.json'))) || [];
const fngByDay = new Map(); for (const [ts, v] of fngRaw) fngByDay.set(new Date(+ts).toISOString().slice(0, 10), +v);

function runTrade(kl, fp, eIdx, eTs, ePx, dir, maxH, slF, tpF, { useM5 = false, deadH = 0, slSlip = 0.02, rtFee = 0.40, oi = null, px = null, fl = null } = {}) {
  if (eIdx < 0 || eIdx + maxH >= kl.length || !(ePx > 0)) return null;
  const isS = dir < 0;
  const sl = slF > 0 ? (isS ? ePx * (1 + slF) : ePx * (1 - slF)) : (isS ? Infinity : -Infinity);
  const tp = tpF > 0 ? (isS ? ePx * (1 - tpF) : ePx * (1 + tpF)) : 0;
  let mfe = 0, q = 0; if (useM5 && fl) while (q < fl.length && fl[q].t <= eTs) q++;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) return null;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    if (isS ? h >= sl : l <= sl) {
      const xp = isS ? Math.max(sl, o) * (1 + slSlip) : Math.min(sl, o) * (1 - slSlip);
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts) * 100;
      const pxR = isS ? (ePx - xp) / ePx * 100 : (xp - ePx) / ePx * 100;
      return { r: Math.max(-100, pxR + fAcc - rtFee), exitTs: bts + HOUR, re: 'SL', slF, tpF, maxH, dir, entryTs: eTs, ePx };
    }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) {
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts) * 100;
      return { r: tpF * 100 + fAcc - rtFee, exitTs: bts + HOUR, re: 'TP', slF, tpF, maxH, dir, entryTs: eTs, ePx };
    }
    const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100;
    if (fav > mfe) mfe = fav;
    const curR = isS ? (ePx - c) / ePx * 100 : (c - ePx) / ePx * 100;
    const hr = f + 1;
    if (useM5 && !isS && hr >= 4 && curR < -5 && oi && px && fl) {
      while (q < fl.length && fl[q].t <= bts) q++;
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const mTs = bts - HOUR, oN = +oi[mTs], o4 = +oi[mTs - 4 * HOUR], pN = px.get(mTs) || c, p4 = px.get(mTs - 4 * HOUR);
      const dOi4 = oN > 0 && o4 > 0 && pN > 0 && p4 > 0 ? ((oN / pN) - (o4 / p4)) / (o4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) {
        return { r: Math.max(-100, curR - fundSumBetween(fp, eTs, bts) * 100 - rtFee), exitTs: bts + HOUR, re: 'M5', slF, tpF, maxH, dir, entryTs: eTs, ePx };
      }
    }
    if (deadH > 0 && hr === deadH && curR < -5 && mfe < 2) {
      return { r: Math.max(-100, curR + (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts) * 100 - rtFee), exitTs: bts + HOUR, re: 'DEAD', slF, tpF, maxH, dir, entryTs: eTs, ePx };
    }
    if (hr === maxH) {
      return { r: Math.max(-100, curR + (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts + HOUR) * 100 - rtFee), exitTs: bts + HOUR, re: 'TIME', slF, tpF, maxH, dir, entryTs: eTs, ePx };
    }
  }
  return null;
}

const t0 = Date.now();
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
  if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
}
const cbs = new Map(), loaded = [], syms = [...sSet].sort();
let btcPx = new Map();
for (let i = 0; i < syms.length; i += 30) {
  const ch = await Promise.all(syms.slice(i, i + 30).map(async (sym) => {
    const klArr = [], oi = {}, rt = {};
    for (const [v, ms] of VAULTS) {
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h);
      if (m?.retail1h) Object.assign(rt, m.retail1h);
    }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map(), br = new Map();
    for (const r of kl) { px.set(r[0], r[4]); br.set(r[0], r); }
    const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
    return { sym, kl, br, oi, rt, fl, fp: buildFundPrefix(fl), px };
  }));
  for (const c of ch) if (c) { loaded.push(c); cbs.set(c.sym, c); if (c.sym === 'BTCUSDT') btcPx = c.px; }
}
console.log(`Loaded ${loaded.length} 18M coins in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

const brMap = new Map();
for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  for (let k = 48; k < coin.kl.length; k++) {
    const ts = coin.kl[k][0]; if (ts < d0 || ts > d1) continue;
    const p24 = coin.px.get(ts - DAY); if (!(p24 > 0)) continue;
    const ch = (coin.kl[k][4] - p24) / p24 * 100;
    let b = brMap.get(ts); if (!b) { b = { n: 0, up: 0, fl: 0 }; brMap.set(ts, b); }
    b.n++; if (ch > 0) b.up++; if (ch <= -10) b.fl++;
  }
}
const grAt = (ts) => { const b = brMap.get(ts); return b && b.n >= 20 ? b.up / b.n * 100 : NaN; };
const flAt = (ts) => { const b = brMap.get(ts); return b && b.n >= 20 ? b.fl / b.n * 100 : 0; };
const dOiFn = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;

function scan({ entryOff = 1, slSlip = 0.02, rtFee = 0.40 } = {}) {
  const out = {};
  const add = (id, sym, ts, qv, src, dir, eb, slF, ex, lm, cd = DAY) => {
    if (!ex || ts - (lm[id] || 0) < cd) return;
    lm[id] = ts; (out[id] ||= []).push({ sym, ts, qv, half: half18(ts), wk: Math.floor(ts / WEEK), src, dir, entryTs: eb[0], ePx: eb[1], slF, ex });
  };
  for (const coin of loaded) {
    if (coin.sym === 'BTCUSDT') continue;
    const { sym, kl, oi, rt, fl, fp, px } = coin, n = kl.length;
    const qvP = new Float64Array(n + 1), cP = new Float64Array(n + 1);
    for (let k = 0; k < n; k++) { qvP[k + 1] = qvP[k] + kl[k][6]; cP[k + 1] = cP[k] + kl[k][4]; }
    let fi = 0; const lm = {};
    for (let k = 48; k < n - 125; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], c = kl[k][4];
      if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
      const qv = qvP[k + 1] - qvP[Math.max(0, k + 1 - 24)]; if (qv < 10e6) continue;
      const eb = kl[k + entryOff]; if (!eb || !(eb[1] > 0)) continue;
      const p4 = px.get(ts - 4 * HOUR), p24 = px.get(ts - DAY), p7d = px.get(ts - WEEK), p14d = px.get(ts - 14 * DAY);
      const ch4 = p4 > 0 ? (c - p4) / p4 * 100 : NaN, ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const ch7d = p7d > 0 ? (c - p7d) / p7d * 100 : NaN, ch14d = p14d > 0 ? (c - p14d) / p14d * 100 : NaN;
      const b0 = btcPx.get(ts) || 0, b4 = btcPx.get(ts - 4 * HOUR) || 0, b24 = btcPx.get(ts - DAY) || 0;
      const btc4 = b0 && b4 ? (b0 - b4) / b4 * 100 : 0, btc24 = b0 && b24 ? (b0 - b24) / b24 * 100 : NaN;
      const gr = grAt(ts), flR = flAt(ts), fng = fngByDay.get(dayKeyLag1(ts)) ?? 50;
      const mTs = ts - HOUR, pM = px.get(mTs) || c;
      const o0 = +oi[mTs], o4 = +oi[mTs - 4 * HOUR], o6 = +oi[mTs - 6 * HOUR], o24 = +oi[mTs - DAY];
      const do4 = dOiFn(o0, o4, pM, px.get(mTs - 4 * HOUR)), do6 = dOiFn(o0, o6, pM, px.get(mTs - 6 * HOUR)), do24 = dOiFn(o0, o24, pM, px.get(mTs - DAY));
      const r0 = +rt[mTs] || 0, r24 = +rt[mTs - DAY] || 0, dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN;
      const sc = Number.isFinite(do4) && do4 < -2 && ch4 > 0;
      const sma72 = k >= 72 ? (cP[k + 1] - cP[k + 1 - 72]) / 72 : NaN;
      const sma168 = k >= 168 ? (cP[k + 1] - cP[k + 1 - 168]) / 168 : NaN;
      let hi72 = 0, lo72 = Infinity;
      if (k >= 72) for (let j = k - 72; j < k; j++) { if (kl[j][2] > hi72) hi72 = kl[j][2]; if (kl[j][3] < lo72) lo72 = kl[j][3]; }
      const f72 = k >= 72 && h > hi72 && c < hi72 && c < o;
      const lh1 = f72 && ch7d <= 0, lh1e = f72 && ch7d <= 0 && ch14d <= 0;
      const lh2 = Number.isFinite(sma168) && sma72 < sma168 && h >= sma168 && c < sma168 && c < o;
      const lh4 = ch7d <= -5 && ch24 >= 3 && c < o;

      // CORE25 #31
      if ((do24 >= 10 || do6 >= 6) && r0 > 0 && r0 <= 40 && fr <= -2 && ch24 > 3 && qv >= 15e6 && dr24 < 0)
        add('C31', sym, ts, qv, 'UNI', 1, eb, 0.16, runTrade(kl, fp, k + entryOff, eb[0], eb[1], 1, 48, 0.16, 0.35, { useM5: true, deadH: 12, slSlip, rtFee, oi, px, fl }), lm, 6 * HOUR);
      if (ch24 <= -20 && c > o && flR >= 35 && ch4 <= -4 && btc4 <= -1 && k >= 14) {
        let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
        const atr = Math.max(0.005, (as / 14) / c), slF = clamp(atr * 4, 0.10, 0.30), tpF = clamp(atr * 8, 0.20, 0.65);
        add('C31_S3', sym, ts, qv, 'S3', 1, eb, slF, runTrade(kl, fp, k + entryOff, eb[0], eb[1], 1, 72, slF, tpF, { slSlip, rtFee }), lm, 6 * HOUR);
      }
      if (ch24 <= -5 && do24 >= 8 && r0 >= 60 && fr >= 1 && qv >= 15e6 && dr24 < 0 && fng < 45 && gr >= 25)
        add('C31_PD', sym, ts, qv, 'PD', -1, eb, 0.12, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 36, 0.12, 0.25, { slSlip, rtFee }), lm, 6 * HOUR);

      // SHORT_COVERING conditional physics: downtrend vs uptrend!
      if (sc && ch7d <= 0) add('SC_DOWNTREND', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
      if (sc && ch7d > 0) add('SC_UPTREND', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);

      // BTC24 plateau check (no cherry-picking!)
      if (lh1e) {
        add('LH1e', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
        for (const bt of [-1, 0, 1, 2]) if (btc24 > bt) add(`LH1e_b>${bt}`, sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
        if (btc24 > 0 && fr >= -2) add('LH1e_b>0_fr>-2', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
        if (btc24 > 0 && rt && dr24 < 0) add('LH1e_b>0_dR<0', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
        if (gr >= 50) add('LH1e_gr>=50', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
        if (gr >= 50 && btc24 > 0) add('LH1e_b>0_gr50', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
      }
      if (lh1 && btc24 > 0) add('LH1_b>0', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
      if (lh1 && btc24 > 0) add('LH1_b>0_2520', sym, ts, qv, 'SS', -1, eb, 0.25, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.25, 0.20, { slSlip, rtFee }), lm);
      if (lh2) add('LH2', sym, ts, qv, 'SS', -1, eb, 0.25, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 120, 0.25, 0, { slSlip, rtFee }), lm);
      if (lh4) add('LH4', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
      if (lh4 && btc24 > 0) add('LH4_b>0', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
      if (lh4 && btc24 > 0) add('LH4_b>0_120', sym, ts, qv, 'SS', -1, eb, 0.25, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 120, 0.25, 0, { slSlip, rtFee }), lm);
      // High-count BTC24>0 blended relative-weakness short (LH1 OR LH4 when BTC green & coin weak!)
      if (btc24 > 0 && (lh1 || lh4)) add('SS_RW_b>0', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
      if (btc24 > 0 && (lh1 || (lh4 && ch14d <= 0))) add('SS_RW14_b>0', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
      // Control: BTC24>0 + ch7<=0 alone (NO failed bounce trigger!)
      if (btc24 > 0 && ch7d <= 0) add('CTRL_DT_b>0', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
      if (btc24 > 0 && ch7d <= 0 && ch14d <= 0) add('CTRL_DT14_b>0', sym, ts, qv, 'SS', -1, eb, 0.20, runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.20, 0, { slSlip, rtFee }), lm);
    }
  }
  return out;
}

const base = scan();
const tort = scan({ entryOff: 2, slSlip: 0.05, rtFee: 0.60 });

const dedup = (arr) => {
  const s = new Set(), o = [];
  for (const e of [...arr].sort((a, b) => a.entryTs - b.entryTs || b.qv - a.qv || a.sym.localeCompare(b.sym))) {
    const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`;
    if (!s.has(k)) { s.add(k); o.push(e); }
  }
  return o;
};
function simPort(evs, { sf = 0.05, lev = 1, maxConc = 20, maxPer12h = 8, mt = 1.0, s3Scale = 0.65, dropSyms = null, dropOct25 = false, trackTrades = false } = {}) {
  const list = dedup(evs).filter((e) => (!dropSyms || !dropSyms.has(e.sym)) && (!dropOct25 || e.entryTs < oct0 || e.entryTs >= oct1));
  const byTs = new Map(); for (const e of list) (byTs.get(e.entryTs) || byTs.set(e.entryTs, []).get(e.entryTs)).push(e);
  for (const cs of byTs.values()) cs.sort((a, b) => b.qv - a.qv || a.sym.localeCompare(b.sym));
  const open = new Map(), rec = [], md = [], moEq = new Map(), symP = new Map(), exT = [];
  let eq = 1000, pk = 1000, ddw = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '';
  for (let hr = d0; hr <= d1 + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.ex.exitTs <= hr) {
      eq += o.not * (o.ex.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.ex.r); exT.push(o);
      if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(sy);
    }
    const cs = byTs.get(hr); if (cs) {
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= maxConc || rec.length >= maxPer12h) continue;
        let u = 0, um = 0; for (const o of open.values()) { const b = cbs.get(o.sym).br.get(hr - HOUR); if (b) u += o.not * (o.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); um += o.m; }
        const ce = Math.max(0, eq + u), m = Math.min(ce * sf * (t.src === 'S3' ? s3Scale : 1), Math.max(0, ce * mt - um));
        if (m < 10) continue; open.set(t.sym, { ...t, m, not: m * lev }); rec.push(hr);
      }
    }
    let uc = 0, uw = 0; for (const o of open.values()) { const b = cbs.get(o.sym).br.get(hr); if (b) { uc += o.not * (o.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); const wp = o.dir > 0 ? b[3] : b[2]; uw += o.not * Math.max(-(o.slF + 0.02), o.dir > 0 ? (wp - o.ePx) / o.ePx : (o.ePx - wp) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; ddw = Math.max(ddw, pk > 0 ? (pk - ew) / pk * 100 : 0);
    if (hr <= d1 && new Date(hr).getUTCHours() === 23) {
      const dk = new Date(hr).toISOString().slice(0, 10); if (dk !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; pd = dk; }
      moEq.set(dk.slice(0, 7), ec);
    }
  }
  const mos = [...moEq.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  let moGr = 0, pm = 1000; for (const [, v] of mos) { if (v > pm) moGr++; pm = v; }
  const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => { const ts = exT.filter((x) => x.half === h); return `${h.slice(0, 2)}${h.slice(3)}:${ts.length}(${(ts.filter((x) => x.ex.r > 0).length / Math.max(1, ts.length) * 100).toFixed(0)}%,${mean(ts.map((x) => x.ex.r)).toFixed(1)}%)`; }).join(' ');
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, ddw, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, dsr500: dsr(md, 500) * 100, p0: bootPGt0(md), moGr, moTot: mos.length, md, symP, exT: trackTrades ? exT : null, hs };
}

const P20 = { sf: 0.05, lev: 1, maxConc: 20, maxPer12h: 8, mt: 1.0 };
const P10 = { sf: 0.10, lev: 1, maxConc: 10, maxPer12h: 4, mt: 1.0 };
const P31 = { sf: 0.08, lev: 2, maxConc: 8, maxPer12h: 4, mt: 0.64 };
const rep = (nm, evs, opts = P20) => {
  const r = simPort(evs || [], { ...opts, trackTrades: true });
  const top10 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const ex10 = simPort(evs || [], { ...opts, dropSyms: top10 });
  const exO = simPort(evs || [], { ...opts, dropOct25: true });
  console.log(`  ${nm.padEnd(24)} | n=${String(r.n).padStart(4)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DDw:${r.ddw.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR:${r.dsr500.toFixed(0)}% P0:${r.p0.toFixed(0)}% Mo:${r.moGr}/${r.moTot} EX10:$${String(Math.round(ex10.eq)).padStart(4)} exO25:$${String(Math.round(exO.eq)).padStart(4)} | ${r.hs}`);
  return r;
};

console.log('\n=== PART 1: SHORT_COVERING IN DOWNTREND vs UPTREND (BUG AUDIT!) ===');
for (const k of ['SC_DOWNTREND', 'SC_UPTREND']) {
  const a = base[k] || [], rs = a.map((x) => x.ex.r);
  const byW = new Map(); for (const x of a) (byW.get(x.wk) || byW.set(x.wk, []).get(x.wk)).push(x.ex.r);
  console.log(`  ${k.padEnd(16)} | n=${String(a.length).padStart(5)} WR:${(rs.filter((r) => r > 0).length / Math.max(1, rs.length) * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% tW=${tStat([...byW.values()].map(mean)).toFixed(2)}`);
}
function tStat(a) { return a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0; }

console.log('\n=== PART 2: BTC24>0 IDIOSYNCRATIC-WEAKNESS PLATEAU & PORTFOLIOS (20s 1x, k=48) ===');
rep('CTRL_DT_b>0', base['CTRL_DT_b>0']);
rep('CTRL_DT14_b>0', base['CTRL_DT14_b>0']);
const rLH1e = rep('LH1e (all)', base.LH1e);
const rL1e_b0 = rep('LH1e + BTC24>0', base['LH1e_b>0']);
rep('LH1e + BTC24>-1', base['LH1e_b>-1']);
rep('LH1e + BTC24>1', base['LH1e_b>1']);
rep('LH1e + BTC24>2', base['LH1e_b>2']);
rep('LH1e + b>0 + fr>=-2', base['LH1e_b>0_fr>-2']);
rep('LH1e + b>0 + dRet<0', base['LH1e_b>0_dR<0']);
rep('LH1e + gr>=50', base['LH1e_gr>=50']);
const rL1_b0 = rep('LH1 + BTC24>0', base['LH1_b>0']);
rep('LH1 + b>0 (SL25/TP20)', base['LH1_b>0_2520']);
const rL4_b0 = rep('LH4 + BTC24>0 (72h)', base['LH4_b>0']);
rep('LH4 + BTC24>0 (120h)', base['LH4_b>0_120']);
const rRW = rep('SS_RW_b>0 (LH1|LH4)', base['SS_RW_b>0']);
const rRW14 = rep('SS_RW14_b>0 (LH1|LH4_14)', base['SS_RW14_b>0']);

console.log('\n=== PART 2B: 10s 1x + TORTURE (k+2, 5% SL, 0.60% RT) ===');
rep('10s LH1e + BTC24>0', base['LH1e_b>0'], P10);
rep('10s LH1 + BTC24>0', base['LH1_b>0'], P10);
rep('10s SS_RW14_b>0', base['SS_RW14_b>0'], P10);
rep('TORT LH1e (all)', tort.LH1e);
rep('TORT LH1e + BTC24>0', tort['LH1e_b>0']);
rep('TORT LH1 + BTC24>0', tort['LH1_b>0']);
rep('TORT LH4 + BTC24>0', tort['LH4_b>0']);
rep('TORT SS_RW14_b>0', tort['SS_RW14_b>0']);

console.log('\n=== PART 2C: NON-COMPETING SLEEVE BLEND WITH #31 CORE25 V3.1 (ZERO SLOT CANNIBALIZATION!) ===');
const r31 = rep('#31 CORE25 (solo)', [...(base.C31 || []), ...(base.C31_S3 || []), ...(base.C31_PD || [])], P31);
for (const [nm, sl] of [['LH1e', rLH1e], ['LH1e+BTC>0', rL1e_b0], ['LH1+BTC>0', rL1_b0], ['LH4+BTC>0', rL4_b0], ['SS_RW14_b>0', rRW14]]) {
  for (const w of [0.20, 0.30]) {
    const mdB = r31.md.map((x, i) => (1 - w) * x + w * (sl.md[i] || 0));
    let eq = 1000, pk = 1000, dd = 0; for (const d of mdB) { eq *= (1 + d); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
    const sr = std(mdB) > 0 ? mean(mdB) / std(mdB) * Math.sqrt(365) : 0;
    console.log(`  ${`${Math.round((1 - w) * 100)}/${Math.round(w * 100)} #31 + ${nm}`.padEnd(32)} | $${String(Math.round(eq)).padStart(5)} DDd:${dd.toFixed(1)}% SRm:${sr.toFixed(2)} (vs 4.34) DSR:${(dsr(mdB, 500) * 100).toFixed(0)}% ρ=${corr(r31.md, sl.md).toFixed(3)} P>31=${bootPGt(mdB, r31.md).toFixed(1)}%`);
  }
}

// ==================== PART 3: MEMORY-SAFE STREAMING 1m WICK PARITY ====================
console.log('\n=== PART 3: EXACT 1m INTRABAR WICK PARITY (STREAMING, ZERO OOM!) ===');
async function loadMonth1m(sym, ym) {
  if (ym >= '2025-07' && ym <= '2025-12') return (await readGzJson(path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', ym, `${sym}.json.gz`))) || [];
  if (ym >= '2026-01' && ym <= '2026-06') return (await readGzJson(path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', ym, `${sym}.json.gz`))) || [];
  const parts = [];
  for (const [v, sub] of [['token_scanner_90d_oos', 'chunks_1m'], ['token_scanner_90d', 'chunks_v2']]) {
    for (const c of ['c1', 'c2', 'c3']) { const a = await readJson(path.join(CACHE, v, sub, c, `${sym}.json`)); if (Array.isArray(a)) parts.push(...a); }
  }
  return parts.sort((x, y) => +x[0] - +y[0]);
}
async function parity(label, trades) {
  if (!trades?.length) return;
  const bySM = new Map();
  for (const t of trades) {
    const d = new Date(t.entryTs), ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const k = `${t.sym}:${ym}`; (bySM.get(k) || bySM.set(k, []).get(k)).push(t);
  }
  let pt = 0, pm = 0, nSl = 0, sN = 0, s1h = 0, s1m = 0, miss = 0;
  for (const [key, list] of bySM.entries()) {
    const [sym, ym] = key.split(':'), coin = cbs.get(sym); if (!coin) continue;
    const nd = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 1)), nYm = `${nd.getUTCFullYear()}-${String(nd.getUTCMonth() + 1).padStart(2, '0')}`;
    const m1 = await loadMonth1m(sym, ym);
    const needNext = list.some((t) => t.entryTs + t.ex.maxH * HOUR >= nd.getTime());
    const allB = needNext ? m1.concat(await loadMonth1m(sym, nYm)) : m1;
    for (const t of list) {
      const maxMs = t.ex.maxH * HOUR;
      // Binary-search start index for speed
      let lo = 0, hi = allB.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (+allB[mid][0] < t.entryTs) lo = mid + 1; else hi = mid; }
      const endTs = t.entryTs + maxMs;
      if (lo >= allB.length || +allB[lo][0] >= endTs) { miss++; continue; }
      const ePx = +allB[lo][1], sl = ePx * (1 + t.slF), tp = t.ex.tpF > 0 ? ePx * (1 - t.ex.tpF) : 0;
      let re1 = 'TIME', r1 = 0, lastIdx = lo, cnt = 0;
      for (let i = lo; i < allB.length && +allB[i][0] < endTs; i++) {
        cnt++; lastIdx = i;
        const bts = +allB[i][0], o = +allB[i][1], h = +allB[i][2], l = +allB[i][3];
        if (h >= sl) {
          const xp = Math.max(sl, o) * 1.02;
          const fA = fundSumBetween(coin.fp, t.entryTs, bts) * 100;
          r1 = Math.max(-100, (ePx - xp) / ePx * 100 + fA - 0.40); re1 = 'SL'; break;
        }
        if (tp > 0 && l <= tp) {
          const fA = fundSumBetween(coin.fp, t.entryTs, bts) * 100;
          r1 = t.ex.tpF * 100 + fA - 0.40; re1 = 'TP'; break;
        }
      }
      if (cnt < 30) { miss++; continue; }
      if (re1 === 'TIME') {
        const last = allB[lastIdx], fA = fundSumBetween(coin.fp, t.entryTs, +last[0] + 60_000) * 100;
        r1 = Math.max(-100, (ePx - +last[4]) / ePx * 100 + fA - 0.40);
      }
      pt++; if (re1 === t.ex.re) pm++;
      if (t.ex.re !== 'SL' && re1 === 'SL') nSl++;
      if (t.ex.re === 'SL' && re1 !== 'SL') sN++;
      s1h += t.ex.r; s1m += r1;
    }
  }
  console.log(`  1m ${label.padEnd(20)} | match=${pm}/${pt} (miss=${miss}) nonSL→SL=${nSl} SL→nonSL=${sN} avg1h=${(s1h / Math.max(1, pt)).toFixed(2)}% avg1m=${(s1m / Math.max(1, pt)).toFixed(2)}% Δ=${((s1m - s1h) / Math.max(1, pt)).toFixed(2)}%`);
}

await parity('LH1e (all)', rLH1e.exT);
await parity('LH1e + BTC24>0', rL1e_b0.exT);
await parity('LH1 + BTC24>0', rL1_b0.exT);
await parity('LH4 + BTC24>0', rL4_b0.exT);
await parity('SS_RW14_b>0', rRW14.exT);
const rLH2 = simPort(base.LH2 || [], { ...P20, trackTrades: true });
await parity('LH2 (120h SL25)', rLH2.exT);

console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
