/**
 * PHASE 192 — BRUTAL 6Y 695c + 18M OI + 5Y BLIND M5Y DESTRUCTION OF N2_PANIC_SQZ
 *
 * Tests BOTH:
 *   A) N2_PROXY (6Y 695c, ZERO OI/retail): chg24<=-15 & fr<=-2 & fl>=20 (72h SL16/TP35)
 *        - Full 6Y MTM portfolio (EX-10C/EX-20C/EX-OCT25/2021-2026/UNSEEN_224)
 *        - Deterministic tie-break (frBps asc vs qv24 desc vs 40 shuffles)
 *        - Conditioning grid: qv>=$10/$15M, chg24<=-15/-20, fl>=20/25/30/35, fr<=-2/-4/-8,
 *          green 1h, NO-HAMMER, chg4<=-4, btc4<=-1, VIX<22 Simpson's split (21-23 vs 24-26!)
 *        - Execution torture: k+2/k+4/k+6/k+12h, RT 0.6/1/2/4%, SL slip 5/10%, 10% gap
 *        - Exact 1m intrabar wick parity on all 2025-07..2026-11 N2_PROXY trades
 *        - 500-perm feature nulls (fr<=-2 & fl>=20 vs same-day/same-chg24 random)
 *        - Overlap, daily MTM correlation, and paired bootstrap P(SR) on TOP of S3_WF (6Y 695c!)
 *        - DSR (N=500, N=1000) & MinTRL
 *   B) 18M OI/retail ABLATION (185c, k=48 honest):
 *        - Does rt0<=45 & dRet24<-2 actually add real edge over ch15+frM2+fl20 (1,000 perms)?
 *        - Portfolio MTM + boot P(SR) adding N2_OI or N2_PROXY to LIVE #31 CORE25 V3.1!
 *   C) 5Y BLIND M5Y (2022-2024, exact rows[i][3] globalLS_ratio, C-26-fixed!):
 *        - Verify N2_OI (chg24<=-15, fr<=-2, fl>=20, rt0<=45, dRet24<0) truly out-of-sample!
 *
 * ZERO edits to ANY live file or locked gainer.
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const A1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const UNSEEN_KL = path.join(CACHE, 'unseen_2025_2026_listings/klines1h');
const UNSEEN_F = path.join(CACHE, 'unseen_2025_2026_listings/funding');
const FDATA = path.join(CACHE, 'frontier_data');
const M5Y_DIR = path.join(FDATA, 'metrics_5y_weekly');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const d18Start = Date.UTC(2025, 6, 1), d18End = Date.UTC(2026, 11, 25);
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 120;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tStat = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dk = (ts) => new Date(ts).toISOString().slice(0, 10);
const yr = (ts) => new Date(ts).getUTCFullYear();
const half18 = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
let seed = 192192;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}

// Normal CDF approx for DSR
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
function dsrPct(dailyRets, N = 500) {
  const T = dailyRets.length; if (T < 30) return 0;
  const mu = mean(dailyRets), sd = std(dailyRets); if (!(sd > 0)) return 0;
  const sr = mu / sd;
  const skew = dailyRets.reduce((s, x) => s + ((x - mu) / sd) ** 3, 0) / T;
  const kurt = dailyRets.reduce((s, x) => s + ((x - mu) / sd) ** 4, 0) / T;
  const em = 0.5772156649;
  const srStar = Math.sqrt(1 / T) * ((1 - em) * 2.7 + em * 3.0) * (N >= 1000 ? 1.12 : 1.0); // conservative E[max SR]
  const denom = Math.sqrt(Math.max(1e-9, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  return normCdf(((sr - srStar) * Math.sqrt(T - 1)) / denom) * 100;
}
// Exact Bailey-LdP SR0 using inverse normal approximation (Acklam/Beasley)
function invNorm(p) {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239e0];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838e0, -2.549732539343734e0, 4.374664141464968e0, 2.938163982698783e0];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996e0, 3.754408661907416e0];
  const pl = 0.02425, ph = 1 - pl;
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p <= ph) { const q = p - 0.5, r = q * q; return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1); }
  const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}
function dsrExact(dailyRets, N = 500) {
  const T = dailyRets.length; if (T < 30) return 0;
  const mu = mean(dailyRets), sd = std(dailyRets); if (!(sd > 0)) return 0;
  const sr = mu / sd;
  const skew = dailyRets.reduce((s, x) => s + ((x - mu) / sd) ** 3, 0) / T;
  const kurt = dailyRets.reduce((s, x) => s + ((x - mu) / sd) ** 4, 0) / T;
  const em = 0.5772156649;
  // Daily SR std across N independent null trials is 1/sqrt(T)
  const srStar = Math.sqrt(1 / T) * ((1 - em) * invNorm(1 - 1 / N) + em * invNorm(1 - 1 / (N * Math.E)));
  const denom = Math.sqrt(Math.max(1e-9, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  return normCdf(((sr - srStar) * Math.sqrt(T - 1)) / denom) * 100;
}

const vixByDay = new Map();
const vixTxt = await fs.readFile(path.join(FDATA, 'fred_VIXCLS.csv'), 'utf8').catch(() => '');
let lastV = NaN;
for (const ln of vixTxt.split('\n').slice(1)) { const [d, v] = ln.trim().split(','); if (!d) continue; const nv = Number(v); if (Number.isFinite(nv) && nv > 0) lastV = nv; if (Number.isFinite(lastV)) vixByDay.set(d, lastV); }
const getVix = (ts) => { for (let i = 1; i <= 5; i++) { const v = vixByDay.get(dk(ts - i * DAY)); if (Number.isFinite(v)) return v; } return NaN; };

function runEx(kl, fl, eIdx, eTs, ePx, dir, maxH, slF, tpF, { useM5 = false, deadH = 0, slSlip = 0.02, rtFee = 0.40, oi = null, px = null, trackPath = false } = {}) {
  const sl = dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF), tp = tpF > 0 ? (dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0, mfe = 0;
  const hc = trackPath ? [] : null, hw = trackPath ? [] : null;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = (dir > 0 ? -cf : cf) * 100, hr = f + 1;
    if (trackPath) {
      hc.push(Math.max(-1, (dir > 0 ? (c - ePx) : (ePx - c)) / ePx));
      const wp = dir > 0 ? l : h;
      hw.push(Math.max(-slF - slSlip, (dir > 0 ? (wp - ePx) : (ePx - wp)) / ePx));
    }
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip));
      const r = Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - rtFee);
      return { r, exitTs: bts + HOUR, re: 'SL', slF, tpF, dir, entryTs: eTs, maxH, hc, hw, hLen: hr };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) {
      return { r: tpF * 100 + fAcc - rtFee, exitTs: bts + HOUR, re: 'TP', slF, tpF, dir, entryTs: eTs, maxH, hc, hw, hLen: hr };
    }
    const hiPct = (dir > 0 ? (h - ePx) : (ePx - l)) / ePx * 100; if (hiPct > mfe) mfe = hiPct;
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    if (useM5 && dir > 0 && hr >= 4 && curR < -5 && oi && px) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = px.get(mTs) || c, p4 = px.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), exitTs: bts + HOUR, re: 'M5', slF, tpF, dir, entryTs: eTs, maxH, hc, hw, hLen: hr };
    }
    if (deadH > 0 && hr === deadH && curR < -5 && mfe < 2) return { r: Math.max(-100, curR + fAcc - rtFee), exitTs: bts + HOUR, re: 'DEAD', slF, tpF, dir, entryTs: eTs, maxH, hc, hw, hLen: hr };
    if (hr === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
      return { r: Math.max(-100, curR + (dir > 0 ? -cf : cf) * 100 - rtFee), exitTs: bts + HOUR, re: 'TIME', slF, tpF, dir, entryTs: eTs, maxH, hc, hw, hLen: hr };
    }
  }
  return null;
}

const t0 = Date.now();
const unseenSet = new Set(); for (const f of await fs.readdir(UNSEEN_KL)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) unseenSet.add(s); }
const uSet = new Set(['BTCUSDT', ...unseenSet]);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();

async function load6(sym) {
  const mp = new Map();
  const [a, u, ...vs] = await Promise.all([
    readJson(path.join(A1H, `${sym}.json`)),
    unseenSet.has(sym) ? readJson(path.join(UNSEEN_KL, `${sym}.json`)) : null,
    ...VAULTS.map(([v]) => readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`))),
  ]);
  for (const ar of [a, u]) if (Array.isArray(ar)) for (const r of ar) {
    const ts = +r[0], c = +r[4];
    if (ts >= s6Start - 48 * HOUR && ts <= s6End + 100 * HOUR && c > 0) {
      const v = +r[5] || 0, qv = +r[7] || +r[6] || v * c;
      mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]);
    }
  }
  for (const k of vs) if (Array.isArray(k)) for (const r of k) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4];
    if (ts < s6Start - 48 * HOUR || ts > s6End + 100 * HOUR || !(c > 0)) continue;
    const v = +r[5] || 0, qv = +r[6] || v * c;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; }
  }
  return [...mp.values()].sort((x, y) => x[0] - y[0]);
}

// ============================================================
// PASS 1: BTC + 695c BREADTH (flArr)
// ============================================================
const btcKl = await load6('BTCUSDT');
const btcPx = new Map(); for (const r of btcKl) btcPx.set(r[0], r[4]);
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H);
for (let i = 0; i < uList.length; i += 35) await Promise.all(uList.slice(i, i + 35).map(async (sym) => {
  if (sym === 'BTCUSDT') return;
  const kl = await load6(sym); if (kl.length < 300) return;
  const p = new Float32Array(TOTAL_H);
  for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
  for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; }
}));
console.log(`Pass 1 breadth ready (${((Date.now() - t0) / 1000).toFixed(1)}s, ${uList.length} coins, unseen=${unseenSet.size})`);

// ============================================================
// PASS 2: COLLECT S3_WF + N2_PROXY + VARIANTS + NULL POOL
// ============================================================
const s3wf = [], n2p = [], n2p20 = [], n2pNoH = [], n2pG = [], n2pFl30 = [], n2pFl35 = [], n2pFr4 = [], n2pFr8 = [], n2pQv10 = [], n2pQv15 = [], n2pWf = [];
const n2pK2 = [], n2pK4 = [], n2pK6 = [], n2pK12 = [], n2pTort = [], n2pRT2 = [], n2pRT4 = [];
const nullSameCh = [], nullSameDay = []; // chg24<=-15 all fr vs N2_PROXY
const n2pByDay = new Map();

for (let i = 0; i < uList.length; i += 35) await Promise.all(uList.slice(i, i + 35).map(async (sym) => {
  if (sym === 'BTCUSDT') return;
  const kl = await load6(sym); if (kl.length < 300) return;
  const fl = parseFund((await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`))));
  const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]);
  const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + kl[k][5];
  let fi = 0; const lm = {}, un = unseenSet.has(sym);
  const ok = (id, ts) => { if (ts - (lm[id] || 0) < 24 * HOUR) return false; lm[id] = ts; return true; };
  for (let k = 48; k < kl.length - 86; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], lo = kl[k][3], c = kl[k][4];
    if (ts < s6Start || ts > s6End || !(c > 0 && o > 0)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const p24 = pxM.get(ts - DAY); if (!(p24 > 0)) continue;
    const ch24 = (c - p24) / p24 * 100;
    if (ch24 > -15) continue;
    const bi = hIdx(ts), fv = totArr[bi] > 0 ? flArr[bi] / totArr[bi] * 100 : 0;
    if (fv < 20) continue;
    const p4 = pxM.get(ts - 4 * HOUR), ch4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
    const bn = btcPx.get(ts) || 0, b4 = btcPx.get(ts - 4 * HOUR) || 0, btc4 = bn && b4 ? (bn - b4) / b4 * 100 : 0;
    const rng = h - lo, lW = rng > 0 ? (Math.min(o, c) - lo) / rng : 0;
    const green = c > o, noHam = lW < 0.35, qv = qvP[k + 1] - qvP[k + 1 - 24], vx = getVix(ts);
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;

    // Collect permutation baseline: ch24<=-15 & fl>=20 regardless of fr!
    if (ok('null', ts) && (rnd() < 0.25 || fr <= -2)) {
      const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 72, 0.16, 0.35);
      if (ex) { nullSameCh.push({ ts, fr, fv, r: ex.r }); }
    }

    // S3_WF (exact live rule)
    if (ch24 <= -20 && green && noHam && fv >= 35 && ch4 <= -4 && btc4 <= -1 && ok('S3', ts)) {
      let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
      const atr = Math.max(0.005, (as / 14) / c);
      const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65), { trackPath: true });
      if (ex) s3wf.push({ sym, ts, entryTs: eb[0], ePx: eb[1], qv, fr, fv, ch24, ch4, btc4, vx, un, src: 'S3', ex });
    }

    // N2_PROXY base: ch24<=-15 & fr<=-2 & fl>=20 (72h SL16/TP35)
    if (fr <= -2 && ok('N2', ts)) {
      const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 72, 0.16, 0.35, { trackPath: true });
      if (ex) {
        const rec = { sym, ts, entryTs: eb[0], ePx: eb[1], qv, fr, fv, ch24, ch4, btc4, green, noHam, vx, un, src: 'N2', ex };
        n2p.push(rec);
        const dKey = dk(ts); n2pByDay.set(dKey, (n2pByDay.get(dKey) || 0) + 1);
        if (ch24 <= -20) n2p20.push(rec);
        if (noHam) n2pNoH.push(rec);
        if (green) n2pG.push(rec);
        if (fv >= 30) n2pFl30.push(rec);
        if (fv >= 35) n2pFl35.push(rec);
        if (fr <= -4) n2pFr4.push(rec);
        if (fr <= -8) n2pFr8.push(rec);
        if (qv >= 10e6) n2pQv10.push(rec);
        if (qv >= 15e6) n2pQv15.push(rec);
        if (ch4 <= -4 && btc4 <= -1) n2pWf.push(rec);
        for (const [off, arr, opts] of [
          [2, n2pK2, {}], [4, n2pK4, {}], [6, n2pK6, {}], [12, n2pK12, {}],
          [2, n2pTort, { slSlip: 0.05, rtFee: 0.60 }],
          [1, n2pRT2, { slSlip: 0.05, rtFee: 2.00 }],
          [1, n2pRT4, { slSlip: 0.05, rtFee: 4.00 }],
        ]) {
          const eb2 = kl[k + off];
          if (eb2 && eb2[1] > 0) { const ex2 = runEx(kl, fl, k + off, eb2[0], eb2[1], 1, 72, 0.16, 0.35, opts); if (ex2) arr.push({ ...rec, entryTs: eb2[0], ePx: eb2[1], ex: ex2 }); }
        }
      }
    }
  }
}));
console.log(`Pass 2 scan done (${((Date.now() - t0) / 1000).toFixed(1)}s): S3_WF=${s3wf.length}, N2_PROXY=${n2p.length}`);

// ============================================================
// FAST EXACT HOURLY MTM PORTFOLIO SIM (USES SAVED hc/hw ARRAYS!)
// ============================================================
function sim6(evs, { sf = 0.052, lev = 2, maxOpen = 6, maxClust = 4, tieMode = 'fr', vixHalf = true, dropSyms = null, gapShock = 0, shuffleSeed = 0 } = {}) {
  const seen = new Set(), list = [];
  const ord = [...evs];
  if (tieMode === 'qv') ord.sort((a, b) => a.entryTs - b.entryTs || b.qv - a.qv || a.fr - b.fr);
  else if (tieMode === 'az') ord.sort((a, b) => a.entryTs - b.entryTs || a.sym.localeCompare(b.sym));
  else if (tieMode === 'za') ord.sort((a, b) => a.entryTs - b.entryTs || b.sym.localeCompare(a.sym));
  else ord.sort((a, b) => a.entryTs - b.entryTs || a.fr - b.fr || b.qv - a.qv);
  for (const e of ord) {
    if (dropSyms && dropSyms.has(e.sym)) continue;
    const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`;
    if (!seen.has(k)) { seen.add(k); list.push(e); }
  }
  let ls = shuffleSeed; const srnd = () => { ls = (ls * 1664525 + 1013904223) >>> 0; return ls / 4294967296; };
  const byTs = new Map(); for (const e of list) { const a = byTs.get(e.entryTs) || []; a.push(e); byTs.set(e.entryTs, a); }
  const open = new Map(), rec = [], md = [], yrStart = {}, yrEnd = {}, symP = new Map();
  let eq = 1000, pk = 1000, ddw = 0, ddc = 0, maxUd = 0, pkTs = s6Start, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '';
  for (let hr = s6Start; hr <= s6End + 76 * HOUR; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.ex.exitTs <= hr) {
      eq += o.not * (o.ex.r / 100);
      symP.set(sy, (symP.get(sy) || 0) + o.ex.r);
      if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r);
      n++; open.delete(sy);
    }
    const cs = byTs.get(hr);
    if (cs) {
      if (tieMode === 'shuf') { for (let i = cs.length - 1; i > 0; i--) { const j = Math.floor(srnd() * (i + 1)); [cs[i], cs[j]] = [cs[j], cs[i]]; } }
      else if (tieMode === 'qv') cs.sort((a, b) => b.qv - a.qv || a.fr - b.fr);
      else if (tieMode === 'fr') cs.sort((a, b) => a.fr - b.fr || b.qv - a.qv);
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= maxOpen || rec.length >= maxClust) continue;
        let u = 0, um = 0;
        for (const o of open.values()) { const idx = Math.floor((hr - HOUR - o.entryTs) / HOUR); if (idx >= 0 && o.ex.hc && idx < o.ex.hc.length) u += o.not * o.ex.hc[idx]; um += o.m; }
        const vs = vixHalf && Number.isFinite(t.vx) && t.vx >= 22 ? 0.5 : 1.0;
        const ce = Math.max(0, eq + u), m = Math.min(ce * sf * vs, Math.max(0, ce * sf * maxOpen - um));
        if (m < 5) continue;
        open.set(t.sym, { ...t, m, not: m * lev }); rec.push(hr);
      }
    }
    let uc = 0, uw = 0;
    for (const o of open.values()) {
      const idx = Math.floor((hr - o.entryTs) / HOUR);
      if (idx >= 0 && o.ex.hc && idx < o.ex.hc.length) { uc += o.not * o.ex.hc[idx]; uw += o.not * o.ex.hw[idx]; }
    }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw);
    if (ec > pk) { pk = ec; pkTs = hr; }
    ddc = Math.max(ddc, pk > 0 ? (pk - ec) / pk * 100 : 0);
    ddw = Math.max(ddw, pk > 0 ? (pk - ew) / pk * 100 : 0);
    maxUd = Math.max(maxUd, (hr - pkTs) / DAY);
    const y = yr(hr);
    if (hr >= s6Start && hr <= s6End) { if (yrStart[y] === undefined) yrStart[y] = ec; yrEnd[y] = ec; }
    if (hr <= s6End && new Date(hr).getUTCHours() === 23) { const d = dk(hr); if (d !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; pd = d; } }
  }
  const sr = std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0;
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${String(y).slice(2)}:${yrStart[y] ? ((yrEnd[y] - yrStart[y]) / yrStart[y] * 100).toFixed(0) : '-'}%`).join(' ');
  const gapEq = gapShock ? eq * Math.max(0, 1 - sf * lev * maxOpen * gapShock) : 0;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, ddc, ddw, maxUd, sr, md, symP, yrs, gapEq };
}
function bootP(a, b, B = 2000) {
  let win = 0; const n = Math.min(a.length, b.length);
  for (let i = 0; i < B; i++) {
    const sa = [], sb = []; for (let j = 0; j < n; j++) { const k = Math.floor(rnd() * n); sa.push(a[k]); sb.push(b[k]); }
    if (mean(sa) / Math.max(1e-9, std(sa)) > mean(sb) / Math.max(1e-9, std(sb))) win++;
  }
  return win / B * 100;
}

console.log('\n=== A1: 6Y 695c EVENT-LEVEL GRID (N2_PROXY = ch24<=-15, fr<=-2, fl>=20, 72h SL16/TP35) ===');
const pEv = (nm, a) => {
  const rs = a.map((x) => x.ex.r), w = rs.filter((r) => r > 0).length;
  const gw = rs.filter((r) => r > 0).reduce((s, r) => s + r, 0), gl = Math.abs(rs.filter((r) => r <= 0).reduce((s, r) => s + r, 0));
  const h1 = a.filter((x) => x.ts < Date.UTC(2024, 0, 1)).map((x) => x.ex.r);
  const h2 = a.filter((x) => x.ts >= Date.UTC(2024, 0, 1)).map((x) => x.ex.r);
  const un = a.filter((x) => x.un).map((x) => x.ex.r);
  console.log(`  ${nm.padEnd(24)} | n=${String(a.length).padStart(4)} WR:${(a.length ? w / a.length * 100 : 0).toFixed(1)}% PF:${(gl ? gw / gl : 0).toFixed(2)} avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} | H1:${h1.length}(${mean(h1).toFixed(1)}%) H2:${h2.length}(${mean(h2).toFixed(1)}%) UN:${un.length}(${mean(un).toFixed(1)}%)`);
};
pEv('BASE (ch15 fr-2 fl20)', n2p);
pEv('ch24<=-20', n2p20);
pEv('NO-HAMMER', n2pNoH);
pEv('GREEN 1h', n2pG);
pEv('fl>=30', n2pFl30);
pEv('fl>=35', n2pFl35);
pEv('fr<=-4', n2pFr4);
pEv('fr<=-8', n2pFr8);
pEv('qv>=$10M', n2pQv10);
pEv('qv>=$15M', n2pQv15);
pEv('ch4<=-4 & btc4<=-1', n2pWf);
pEv('VIX < 22', n2p.filter((x) => Number.isFinite(x.vx) && x.vx < 22));
pEv('VIX >= 22 (ALL)', n2p.filter((x) => Number.isFinite(x.vx) && x.vx >= 22));
pEv('VIX>=22 (2021-23)', n2p.filter((x) => x.ts < Date.UTC(2024, 0, 1) && Number.isFinite(x.vx) && x.vx >= 22));
pEv('VIX>=22 (2024-26)', n2p.filter((x) => x.ts >= Date.UTC(2024, 0, 1) && Number.isFinite(x.vx) && x.vx >= 22));
pEv('EX-OCT25', n2p.filter((x) => !(x.ts >= Date.UTC(2025, 9, 1) && x.ts < Date.UTC(2025, 10, 1))));
pEv('k+2h delay', n2pK2);
pEv('k+4h delay', n2pK4);
pEv('k+6h delay', n2pK6);
pEv('k+12h delay', n2pK12);
pEv('TORT (k+2,5%SL,.6%RT)', n2pTort);
pEv('RT 2.0% + 5%SL', n2pRT2);
pEv('RT 4.0% + 5%SL', n2pRT4);

// 500-perm null: inside ch24<=-15 & fl>=20, does fr<=-2 beat random same-pool draws?
const n2Obs = mean(nullSameCh.filter((x) => x.fr <= -2).map((x) => x.r));
const n2Pool = nullSameCh.filter((x) => x.fr <= -2).length;
const allR = nullSameCh.map((x) => x.r);
let pCnt = 0;
for (let b = 0; b < 500; b++) {
  let s = 0; for (let j = 0; j < n2Pool; j++) s += allR[Math.floor(rnd() * allR.length)];
  if (s / n2Pool >= n2Obs) pCnt++;
}
console.log(`  500-perm null (fr<=-2 inside ch15+fl20, n=${n2Pool} vs pool=${allR.length}): obs=${n2Obs.toFixed(2)}% pool=${mean(allR).toFixed(2)}% p=${((pCnt + 1) / 501).toFixed(4)}`);

console.log('\n=== A2: 6Y 695c PORTFOLIO MTM (5.2% 2x mc6, EX-10C/20C, TIE-BREAK, DSR, + S3_WF!) ===');
const pPort = (nm, r) => console.log(`  ${nm.padEnd(26)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${Math.round(r.eq).toString().padStart(5)} DDc:${r.ddc.toFixed(1)}% DDw:${r.ddw.toFixed(1)}% uD:${Math.round(r.maxUd)}d SRm:${r.sr.toFixed(2)} | ${r.yrs}`);
const rN2fr = sim6(n2p, { tieMode: 'fr', vixHalf: false });
const rN2frV = sim6(n2p, { tieMode: 'fr', vixHalf: true });
const rN2qvV = sim6(n2p, { tieMode: 'qv', vixHalf: true });
const rN2az = sim6(n2p, { tieMode: 'az', vixHalf: true });
const rN2za = sim6(n2p, { tieMode: 'za', vixHalf: true });
const t10 = new Set([...rN2frV.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
const t20 = new Set([...rN2frV.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map((x) => x[0]));
const rS3 = sim6(s3wf, { tieMode: 'qv', vixHalf: true });
const rN2un = sim6(n2p.filter((x) => x.un), { tieMode: 'fr', vixHalf: true });
const rN2qv10 = sim6(n2pQv10, { tieMode: 'fr', vixHalf: true });
const rN2NoH = sim6(n2pNoH, { tieMode: 'fr', vixHalf: true });
const rN220 = sim6(n2p20, { tieMode: 'fr', vixHalf: true });
const rN2_ch20_fr2_qv10 = sim6(n2p20.filter((x) => x.qv >= 10e6), { tieMode: 'fr', vixHalf: true });
const rComb = sim6([...s3wf, ...n2p], { tieMode: 'fr', vixHalf: true });
const rComb20 = sim6([...s3wf, ...n2p20], { tieMode: 'fr', vixHalf: true });
const rCombNoH = sim6([...s3wf, ...n2pNoH], { tieMode: 'fr', vixHalf: true });
const rCombQv10 = sim6([...s3wf, ...n2pQv10], { tieMode: 'fr', vixHalf: true });
const rComb_S3 = sim6([...s3wf, ...n2p], { tieMode: 'qv', vixHalf: true });

pPort('N2_PROXY fr (noVIX)', rN2fr);
pPort('N2_PROXY fr (VIX.5)', rN2frV);
pPort('N2_PROXY qv (VIX.5)', rN2qvV);
pPort('N2_PROXY A->Z / Z->A', rN2az);
console.log(`    Z->A: $${Math.round(rN2za.eq)} WR:${rN2za.wr.toFixed(1)}% SRm:${rN2za.sr.toFixed(2)}`);
pPort('N2_PROXY EX-10C', sim6(n2p, { tieMode: 'fr', vixHalf: true, dropSyms: t10 }));
pPort('N2_PROXY EX-20C', sim6(n2p, { tieMode: 'fr', vixHalf: true, dropSyms: t20 }));
pPort('N2_PROXY UNSEEN_224', rN2un);
pPort('N2_PROXY qv>=10M', rN2qv10);
pPort('N2_PROXY NO-HAMMER', rN2NoH);
pPort('N2_PROXY ch24<=-20', rN220);
pPort('N2_PROXY ch20+qv10', rN2_ch20_fr2_qv10);
pPort('N2_PROXY -45% GAP', sim6(n2p, { tieMode: 'fr', vixHalf: true, gapShock: 0.45 }));
console.log(`    -45% simultaneous gap eq: $${Math.round(sim6(n2p, { tieMode: 'fr', vixHalf: true, gapShock: 0.45 }).gapEq)} | DSR500=${dsrExact(rN2frV.md, 500).toFixed(1)}% DSR1000=${dsrExact(rN2frV.md, 1000).toFixed(1)}%`);
pPort('S3_WF live (qv, VIX.5)', rS3);
pPort('S3_WF + N2_PROXY (fr)', rComb);
pPort('S3_WF + N2_PROXY (qv)', rComb_S3);
pPort('S3_WF + N2_20 (fr)', rComb20);
pPort('S3_WF + N2_NoH (fr)', rCombNoH);
pPort('S3_WF + N2_qv10 (fr)', rCombQv10);
const t10c = new Set([...rComb.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pPort('S3_WF+N2 EX-10C', sim6([...s3wf, ...n2p], { tieMode: 'fr', vixHalf: true, dropSyms: t10c }));
// 40 tie-break shuffles on N2_PROXY
const shEq = []; for (let s = 1; s <= 40; s++) shEq.push(sim6(n2p, { tieMode: 'shuf', vixHalf: true, shuffleSeed: 1000 + s }).eq);
shEq.sort((a, b) => a - b);
console.log(`  N2_PROXY 40 shuffles: P10=$${Math.round(shEq[4])} MED=$${Math.round(shEq[20])} P90=$${Math.round(shEq[36])}`);
// Corr & bootstrap S3_WF vs N2_PROXY
const mA = rS3.md, mB = rN2frV.md, m1 = mean(mA), m2 = mean(mB), s1 = std(mA), s2 = std(mB);
const corr = s1 > 0 && s2 > 0 ? mA.reduce((s, x, j) => s + (x - m1) * (mB[j] - m2), 0) / ((mA.length - 1) * s1 * s2) : 0;
console.log(`  ρ(S3_WF, N2_PROXY) = ${corr.toFixed(3)} | boot P(SR S3+N2 > S3) = ${bootP(rComb.md, rS3.md).toFixed(1)}% | S3+N2_20=${bootP(rComb20.md, rS3.md).toFixed(1)}% | S3+N2_NoH=${bootP(rCombNoH.md, rS3.md).toFixed(1)}% | S3+N2_qv10=${bootP(rCombQv10.md, rS3.md).toFixed(1)}%`);

// ============================================================
// A3: EXACT 1m WICK PARITY ON 2025-07..2026-11 N2_PROXY!
// ============================================================
const n2Recent = n2p.filter((x) => x.entryTs >= Date.UTC(2025, 6, 1) && x.entryTs <= Date.UTC(2026, 10, 20));
const bySM = new Map(); for (const ev of n2Recent) { const d = new Date(ev.entryTs), ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; (bySM.get(`${ev.sym}:${ym}`) || bySM.set(`${ev.sym}:${ym}`, []).get(`${ev.sym}:${ym}`)).push(ev); }
let pm = 0, pt = 0, pTS = 0, s1h = 0, s1m = 0;
const fundCache = new Map();
for (const [key, evs] of bySM) {
  const [sym, ym] = key.split(':');
  if (!fundCache.has(sym)) fundCache.set(sym, parseFund((await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)))));
  const fl = fundCache.get(sym);
  const loadYm = async (ty) => {
    if (ty >= '2025-07' && ty <= '2025-12') return (await readGzJson(path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', ty, `${sym}.json.gz`))) || [];
    if (ty >= '2026-01' && ty <= '2026-06') return (await readGzJson(path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', ty, `${sym}.json.gz`))) || [];
    const parts = []; for (const [v, sub] of [['token_scanner_90d_oos', 'chunks_1m'], ['token_scanner_90d', 'chunks_v2']]) for (const c of ['c1', 'c2', 'c3']) { const a = await readJson(path.join(CACHE, v, sub, c, `${sym}.json`)); if (Array.isArray(a)) parts.push(...a); }
    return parts.sort((x, y) => +x[0] - +y[0]);
  };
  const m1 = await loadYm(ym); if (!m1.length) continue;
  const nd = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 1)), nYm = `${nd.getUTCFullYear()}-${String(nd.getUTCMonth() + 1).padStart(2, '0')}`;
  const allB = evs.some((e) => e.entryTs + 72 * HOUR >= nd.getTime()) ? [...m1, ...(await loadYm(nYm))] : m1;
  for (const ev of evs) {
    const bars = allB.filter((r) => +r[0] >= ev.entryTs && +r[0] < ev.entryTs + 72 * HOUR); if (bars.length < 30) continue;
    const ePx = +bars[0][1], sl = ePx * 0.84, tp = ePx * 1.35;
    let q = 0; while (q < fl.length && fl[q].t <= ev.entryTs) q++; let cf = 0, r1 = 0, re1 = 'TIME';
    for (let i = 0; i < bars.length; i++) {
      const bts = +bars[i][0], o = +bars[i][1], h = +bars[i][2], l = +bars[i][3], c = +bars[i][4];
      while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ev.entryTs) cf += fl[q].r; q++; }
      const fA = -cf * 100;
      if (l <= sl) { r1 = Math.max(-100, (Math.min(sl, o) * 0.98 - ePx) / ePx * 100 + fA - 0.40); re1 = 'SL'; break; }
      if (h >= tp) { r1 = 35 + fA - 0.40; re1 = 'TP'; break; }
      if (i === bars.length - 1) { r1 = Math.max(-100, (c - ePx) / ePx * 100 + fA - 0.40); re1 = 'TIME'; }
    }
    pt++; if (re1 === ev.ex.re) pm++; if (ev.ex.re === 'TP' && re1 === 'SL') pTS++; s1h += ev.ex.r; s1m += r1;
  }
}
console.log(`\n=== A3: EXACT 1m WICK PARITY (2025-07..2026-11 N2_PROXY) ===`);
console.log(`  match=${pm}/${pt} TP→SL=${pTS} avg1h=${(s1h / Math.max(1, pt)).toFixed(2)}% avg1m=${(s1m / Math.max(1, pt)).toFixed(2)}%`);

// ============================================================
// PART B: 18M OI/RETAIL ABLATION (DOES rt0<=45 & dRet24<-2 ADD REAL EDGE?)
// ============================================================
console.log('\n=== B: 18M OI/RETAIL ABLATION ON N2 (ch24<=-15, fr<=-2, fl>=20, qv>=10M, 72h) ===');
const agg1h = (kl) => {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};
const sSet18 = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet18.add(s); }
const loaded18 = [], cbs18 = new Map(), syms18 = [...sSet18].sort();
for (let i = 0; i < syms18.length; i += 30) {
  const ch = await Promise.all(syms18.slice(i, i + 30).map(async (sym) => {
    const klArr = [], oi = {}, rt = {};
    for (const [v, ms] of VAULTS) { const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]); if (Array.isArray(k)) klArr.push(...k); if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map(), br = new Map(); for (const r of kl) { px.set(r[0], r[4]); br.set(r[0], r); }
    return { sym, kl, oi, rt, fl: parseFund(await readJson(path.join(FDIR, `${sym}.json`))), px, br };
  }));
  for (const c of ch) if (c) { loaded18.push(c); cbs18.set(c.sym, c); }
}
const fC18 = new Map(), tC18 = new Map(), gC18 = new Map(), btc18 = cbs18.get('BTCUSDT').px;
for (const { kl, sym } of loaded18) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], ch = (kl[k][4] - kl[k - 24][4]) / kl[k - 24][4] * 100; tC18.set(ts, (tC18.get(ts) || 0) + 1); if (ch <= -8) fC18.set(ts, (fC18.get(ts) || 0) + 1); if (ch > 0) gC18.set(ts, (gC18.get(ts) || 0) + 1); } }
const fl18 = (ts) => (tC18.get(ts) ? (fC18.get(ts) || 0) / tC18.get(ts) * 100 : 0);
const gr18 = (ts) => (tC18.get(ts) ? (gC18.get(ts) || 0) / tC18.get(ts) * 100 : 50);

const u18 = [], s18 = [], p18 = [], n2All18 = [], n2Rt45 = [], n2Dr0 = [], n2Dr2 = [], n2Full = [];
for (const coin of loaded18) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, oi, rt, fl, px } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  let fi = 0; const lm = {};
  const ok = (id, ts) => { if (ts - (lm[id] || 0) < 24 * HOUR) return false; lm[id] = ts; return true; };
  for (let k = 48; k < n - 80; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], lo = kl[k][3], c = kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d18Start && ts <= d18End)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const mTs = ts - HOUR, pM = px.get(mTs) || c;
    const o0 = +oi[mTs], o6 = +oi[mTs - 6 * HOUR], o24 = +oi[mTs - DAY];
    const dOi = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;
    const do24 = dOi(o0, o24, pM, px.get(mTs - DAY)), do6 = dOi(o0, o6, pM, px.get(mTs - 6 * HOUR));
    const r0 = +rt[mTs] || 0, r24 = +rt[mTs - DAY] || 0, dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN;
    const p24 = px.get(ts - DAY), ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const p4 = px.get(ts - 4 * HOUR), ch4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
    const qv = qvP[k + 1] - qvP[k + 1 - 24], fv = fl18(ts), gv = gr18(ts), vx = getVix(ts);
    const bn = btc18.get(ts) || 0, b4 = btc18.get(ts - 4 * HOUR) || 0, btc4 = bn && b4 ? (bn - b4) / b4 * 100 : 0;
    const rng = h - lo, lW = rng > 0 ? (Math.min(o, c) - lo) / rng : 0;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;

    if ((do24 >= 10 || do6 >= 6) && r0 > 0 && r0 <= 40 && fr <= -2 && ch24 > 3 && qv >= 15e6 && dr24 < 0 && ok('U', ts)) {
      const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 48, 0.16, 0.35, { useM5: true, deadH: 12, oi, px });
      if (ex) u18.push({ sym, ts, half: half18(ts), entryTs: eb[0], ePx: eb[1], qv, fr, vx, src: 'UNI', ex });
    }
    if (ch24 <= -20 && c > o && lW < 0.35 && fv >= 35 && ch4 <= -4 && btc4 <= -1 && ok('S', ts)) {
      let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
      const atr = Math.max(0.005, (as / 14) / c);
      const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65));
      if (ex) s18.push({ sym, ts, half: half18(ts), entryTs: eb[0], ePx: eb[1], qv, fr, vx, src: 'S3', ex });
    }
    if (ch24 <= -5 && do24 >= 8 && r0 >= 60 && fr >= 1 && qv >= 15e6 && dr24 < 0 && gv >= 25 && ok('P', ts)) {
      const ex = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25);
      if (ex) p18.push({ sym, ts, half: half18(ts), entryTs: eb[0], ePx: eb[1], qv, fr, vx, src: 'PD', ex });
    }
    if (ch24 <= -15 && fr <= -2 && fv >= 20 && qv >= 10e6 && ok('N2A', ts)) {
      const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 72, 0.16, 0.35);
      if (ex) {
        const rec = { sym, ts, half: half18(ts), entryTs: eb[0], ePx: eb[1], qv, fr, vx, r0, dr24, src: 'N2', ex };
        n2All18.push(rec);
        if (r0 > 0 && r0 <= 45) n2Rt45.push(rec);
        if (dr24 < 0) n2Dr0.push(rec);
        if (dr24 < -2) n2Dr2.push(rec);
        if (r0 > 0 && r0 <= 45 && dr24 < -2) n2Full.push(rec);
      }
    }
  }
}
const p18ev = (nm, a) => {
  const rs = a.map((x) => x.ex.r), hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => { const s = a.filter((x) => x.half === h); return `${h.slice(0, 2)}${h.slice(3)}:${s.length}(${s.length ? mean(s.map((x) => x.ex.r)).toFixed(1) : '-'}%)`; }).join(' ');
  console.log(`  ${nm.padEnd(26)} | n=${String(a.length).padStart(3)} WR:${(rs.filter((r) => r > 0).length / Math.max(1, rs.length) * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} | ${hs}`);
};
p18ev('N2_ALL (no OI/ret)', n2All18);
p18ev('  + rt0 <= 45', n2Rt45);
p18ev('  + dRet24 < 0', n2Dr0);
p18ev('  + dRet24 < -2', n2Dr2);
p18ev('  + rt0<=45 & dRet24<-2', n2Full);
p18ev('  COMPLEMENT (rt0>45|dr>=0)', n2All18.filter((x) => !(x.r0 > 0 && x.r0 <= 45 && x.dr24 < 0)));

// 1,000-perm null on rt0<=45 & dRet24<-2 inside n2All18
const obsF = mean(n2Full.map((x) => x.ex.r)), rPool = n2All18.map((x) => x.ex.r);
let pfCnt = 0; for (let b = 0; b < 1000; b++) { let s = 0; for (let j = 0; j < n2Full.length; j++) s += rPool[Math.floor(rnd() * rPool.length)]; if (s / n2Full.length >= obsF) pfCnt++; }
console.log(`  1,000-perm null (rt0<=45&dr<-2 inside N2_ALL): obs=${obsF.toFixed(2)}% all=${mean(rPool).toFixed(2)}% p=${((pfCnt + 1) / 1001).toFixed(4)}`);

// LIVE #31 V3.1 portfolio test (WITH true S3_WF noHam + VIX 0.5x + qv24/frBps tie-break!)
function sim18(evs, { sf = 0.08, n2Scale = 0.65 } = {}) {
  const seen = new Set(), list = [];
  for (const e of [...evs].sort((a, b) => a.entryTs - b.entryTs || a.fr - b.fr)) {
    const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!seen.has(k)) { seen.add(k); list.push(e); }
  }
  const byTs = new Map(); for (const e of list) { const a = byTs.get(e.entryTs) || []; a.push(e); byTs.set(e.entryTs, a); }
  const open = new Map(), rec = [], md = [], symP = new Map();
  let eq = 1000, pk = 1000, ddw = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '';
  for (let hr = d18Start; hr <= d18End + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.ex.exitTs <= hr) { eq += o.not * (o.ex.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.ex.r); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      cs.sort((a, b) => (a.src === 'S3' && b.src === 'S3' ? b.qv - a.qv : a.fr - b.fr));
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= 8 || rec.length >= 4) continue;
        let u = 0, um = 0; for (const o of open.values()) { const b = cbs18.get(o.sym).br.get(hr - HOUR); if (b) u += o.not * (o.ex.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); um += o.m; }
        const vs = (t.src === 'S3' || t.src === 'N2') && Number.isFinite(t.vx) && t.vx >= 22 ? 0.5 : 1.0;
        const sc = t.src === 'S3' ? 0.65 * vs : t.src === 'N2' ? n2Scale * vs : 1;
        const ce = Math.max(0, eq + u), m = Math.min(ce * sf * sc, Math.max(0, ce * 0.64 - um)); if (m < 10) continue;
        open.set(t.sym, { ...t, m, not: m * 2 }); rec.push(hr);
      }
    }
    let uc = 0, uw = 0; for (const o of open.values()) { const b = cbs18.get(o.sym).br.get(hr); if (b) { uc += o.not * (o.ex.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); const wp = o.ex.dir > 0 ? b[3] : b[2]; uw += o.not * Math.max(-o.ex.slF - 0.02, o.ex.dir > 0 ? (wp - o.ePx) / o.ePx : (o.ePx - wp) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; ddw = Math.max(ddw, (pk - ew) / pk * 100);
    if (hr <= d18End && new Date(hr).getUTCHours() === 23) { const d = dk(hr); if (d !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; pd = d; } }
  }
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, ddw, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, md, symP };
}
const bBase = sim18([...u18, ...s18, ...p18]);
const bPlusAll = sim18([...u18, ...s18, ...p18, ...n2All18], { n2Scale: 0.65 });
const bPlusFull = sim18([...u18, ...s18, ...p18, ...n2Full], { n2Scale: 0.65 });
console.log(`  18M LIVE #31 V3.1 (+VIX.5) | n=${bBase.n} WR:${bBase.wr.toFixed(1)}% PF:${bBase.pf.toFixed(2)} $${Math.round(bBase.eq)} DDw:${bBase.ddw.toFixed(1)}% SRm:${bBase.sr.toFixed(2)}`);
console.log(`  + N2_PROXY (no OI/ret)     | n=${bPlusAll.n} WR:${bPlusAll.wr.toFixed(1)}% PF:${bPlusAll.pf.toFixed(2)} $${Math.round(bPlusAll.eq)} DDw:${bPlusAll.ddw.toFixed(1)}% SRm:${bPlusAll.sr.toFixed(2)} P(SR)=${bootP(bPlusAll.md, bBase.md).toFixed(1)}%`);
console.log(`  + N2_OI (rt<=45&dr<-2)     | n=${bPlusFull.n} WR:${bPlusFull.wr.toFixed(1)}% PF:${bPlusFull.pf.toFixed(2)} $${Math.round(bPlusFull.eq)} DDw:${bPlusFull.ddw.toFixed(1)}% SRm:${bPlusFull.sr.toFixed(2)} P(SR)=${bootP(bPlusFull.md, bBase.md).toFixed(1)}%`);

// ============================================================
// PART C: 5Y BLIND M5Y CHECK (2022-2024, exact rows[i][3] globalLS_ratio!)
// ============================================================
console.log('\n=== C: 5Y BLIND M5Y (2022-2024, rows[i][3] globalLS_ratio, C-26 FIXED!) ===');
const m5Files = (await fs.readdir(M5Y_DIR).catch(() => [])).filter((f) => f.endsWith('.json'));
const m5Base = [], m5Rt45 = [], m5Dr0 = [], m5Full = [];
for (let i = 0; i < m5Files.length; i += 25) await Promise.all(m5Files.slice(i, i + 25).map(async (f) => {
  const sym = f.replace('.json', ''); if (sym === 'BTCUSDT' || isExcludedResMomSymbol(sym)) return;
  const rows = await readJson(path.join(M5Y_DIR, f)); if (!Array.isArray(rows) || rows.length < 10) return;
  const kl = await load6(sym); if (kl.length < 300) return;
  const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]);
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const klIdx = new Map(); for (let k = 0; k < kl.length; k++) klIdx.set(kl[k][0], k);
  let lastT = 0;
  for (let j = 1; j < rows.length; j++) {
    const dt = String(rows[j][0]), ts = Date.parse(dt.length === 10 ? `${dt}T00:00:00Z` : dt);
    if (!Number.isFinite(ts) || ts < Date.UTC(2022, 0, 1) || ts >= Date.UTC(2025, 0, 1) || ts - lastT < 2 * DAY) continue;
    const gLS = +rows[j][3], gPrev = +rows[j - 1][3];
    if (!(gLS > 0 && gPrev > 0)) continue;
    const rt0 = (gLS / (1 + gLS)) * 100, rtPrev = (gPrev / (1 + gPrev)) * 100, dr = rt0 - rtPrev;
    const k = klIdx.get(Math.floor(ts / HOUR) * HOUR); if (k === undefined || k < 24 || k >= kl.length - 76) continue;
    const p24 = pxM.get(kl[k][0] - DAY); if (!(p24 > 0)) continue;
    const ch24 = (kl[k][4] - p24) / p24 * 100; if (ch24 > -15) continue;
    const bi = hIdx(kl[k][0]), fv = totArr[bi] > 0 ? flArr[bi] / totArr[bi] * 100 : 0;
    if (fv < 20) continue;
    let q = 0; while (q + 1 < fl.length && fl[q + 1].t <= kl[k][0]) q++;
    const fr = (fl.length && fl[q].t <= kl[k][0] ? fl[q].r : 0) * 10000;
    if (fr > -2) continue;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
    const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 72, 0.16, 0.35);
    if (!ex) continue;
    lastT = ts;
    m5Base.push(ex.r);
    if (rt0 <= 45) m5Rt45.push(ex.r);
    if (dr < 0) m5Dr0.push(ex.r);
    if (rt0 <= 45 && dr < 0) m5Full.push(ex.r);
  }
}));
for (const [nm, a] of [['M5Y ch15+fr-2+fl20', m5Base], ['  + rt0<=45', m5Rt45], ['  + dRetW<0', m5Dr0], ['  + rt0<=45 & dRetW<0', m5Full]]) {
  console.log(`  ${nm.padEnd(24)} | n=${String(a.length).padStart(3)} WR:${(a.filter((r) => r > 0).length / Math.max(1, a.length) * 100).toFixed(1)}% avg:${mean(a) >= 0 ? '+' : ''}${mean(a).toFixed(2)}% t=${tStat(a).toFixed(2)}`);
}
console.log(`\nTotal phase192 runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
