/**
 * PHASE 203 — 6Y 695c PORTFOLIO VERIFICATION OF PHASE 0 SURVIVORS (ZERO OVERFIT!)
 *
 * Verifies the exact 3 Simpson's-safe discoveries from phase202 inside real $1,000 MTM portfolios:
 *   1) Stables30d <= +2% (and <= 0% plateau!) on FHI96_dt14_b>0 (both eras SAME sign: +0.91/+1.04%, +1.34/+1.98%!)
 *   2) DVOL 5d change <= +3 (skip volatility spikes — both eras SAME sign: -1.43/-2.18% when >+3!)
 *   3) Combined Weather: BTC<50d & ALT>=60% + Stables30d<=+2% + DVOL5d<=+3
 *   4) Also tests 10Y yield 20d<=0 half/skip sizing on 6Y S3_WF (checking EX10, UNSEEN, and 6/6 yrs!)
 *   5) Full torture (k+2, 5% SL, 0.60% RT), EX-TOP-10/20, EX-2022, UNSEEN_223, DSR500, and S3_WF blend!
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
const PRE_H = 70 * 24, TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 200;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 4, 0) / a.length : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const yrOf = (ts) => new Date(ts).getUTCFullYear();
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
let seed = 203203; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function bootPGt0(a, B = 1500) { const n = a.length; let w = 0; for (let i = 0; i < B; i++) { let s = 0; for (let j = 0; j < n; j++) s += a[Math.floor(rnd() * n)]; if (s > 0) w++; } return w / B * 100; }
function bootPGt(a, b, B = 1500) {
  const n = Math.min(a.length, b.length); let w = 0;
  for (let i = 0; i < B; i++) { let sa = 0, sa2 = 0, sb = 0, sb2 = 0; for (let j = 0; j < n; j++) { const k = Math.floor(rnd() * n); sa += a[k]; sa2 += a[k] * a[k]; sb += b[k]; sb2 += b[k] * b[k]; } const ma = sa / n, mb = sb / n; if (ma / Math.sqrt(Math.max(1e-12, sa2 / n - ma * ma)) > mb / Math.sqrt(Math.max(1e-12, sb2 / n - mb * mb))) w++; }
  return w / B * 100;
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readText(fp) { try { return await fs.readFile(fp, 'utf8'); } catch { return ''; } }
function parseFund(arr) { const seen = new Set(), out = []; if (!Array.isArray(arr)) return out; for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); } return out.sort((a, b) => a.t - b.t); }
function buildFp(fl) { const ts = new Float64Array(fl.length), pref = new Float64Array(fl.length + 1); for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; } return { ts, pref }; }
function ub(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
function fSum(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]; }
function makeDayLookup(pairs) {
  pairs.sort((a, b) => a[0].localeCompare(b[0])); const memo = new Map();
  return (ts, back = 0) => { const dk = new Date(ts - (1 + back) * DAY).toISOString().slice(0, 10); if (memo.has(dk)) return memo.get(dk); let lo = 0, hi = pairs.length - 1, ans = NaN; while (lo <= hi) { const m = (lo + hi) >> 1; if (pairs[m][0] <= dk) { ans = pairs[m][1]; lo = m + 1; } else hi = m - 1; } memo.set(dk, ans); return ans; };
}
const parseFred = (txt) => txt.split('\n').slice(1).map((l) => { const [d, v] = l.trim().split(','); return [d, +v]; }).filter(([d, v]) => d && Number.isFinite(v) && v > 0);
const parseJD = (arr, idx) => (arr || []).map((r) => [new Date(+r[0]).toISOString().slice(0, 10), +r[idx]]).filter(([, v]) => Number.isFinite(v) && v > 0);
const dvolAt = makeDayLookup(parseJD(await readJson(path.join(FDATA, 'dvol_BTC.json')), 4));
const stAt = makeDayLookup(parseJD(await readJson(path.join(FDATA, 'defillama_stables.json')), 1));
const y10At = makeDayLookup(parseFred(await readText(path.join(FDATA, 'fred_DGS10.csv'))));

function runDir(kl, fp, eIdx, eTs, ePx, dir, maxH, slF, tpF, { slSlip = 0.02, rtFee = 0.40 } = {}) {
  if (eIdx < 0 || eIdx + maxH >= kl.length || !(ePx > 0)) return null;
  const isS = dir < 0, sl = isS ? ePx * (1 + slF) : ePx * (1 - slF), tp = tpF > 0 ? (isS ? ePx * (1 - tpF) : ePx * (1 + tpF)) : 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) return null;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) * (1 + slSlip) : Math.min(sl, o) * (1 - slSlip); return { r: Math.max(-100, (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100 + (isS ? 1 : -1) * fSum(fp, eTs, bts) * 100 - rtFee), exitTs: bts + HOUR, re: 'SL', slF, dir, entryTs: eTs, ePx, holdH: f + 1 }; }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) return { r: tpF * 100 + (isS ? 1 : -1) * fSum(fp, eTs, bts) * 100 - rtFee, exitTs: bts + HOUR, re: 'TP', slF, dir, entryTs: eTs, ePx, holdH: f + 1 };
    if (f + 1 === maxH) return { r: Math.max(-100, (isS ? (ePx - c) : (c - ePx)) / ePx * 100 + (isS ? 1 : -1) * fSum(fp, eTs, bts + HOUR) * 100 - rtFee), exitTs: bts + HOUR, re: 'TIME', slF, dir, entryTs: eTs, ePx, holdH: maxH };
  }
  return null;
}

const t0 = Date.now();
const unseenSet = new Set(); for (const f of await fs.readdir(UNSEEN_KL)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) unseenSet.add(s); }
const uSet = new Set(['BTCUSDT', ...unseenSet]);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();

async function loadCoin6y(sym, extraBackH = 400) {
  const mp = new Map();
  const [arch, un, ...vks] = await Promise.all([readJson(path.join(A1H, `${sym}.json`)), unseenSet.has(sym) ? readJson(path.join(UNSEEN_KL, `${sym}.json`)) : null, ...VAULTS.map(([v]) => readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)))]);
  for (const arr of [arch, un]) if (Array.isArray(arr)) for (const r of arr) { const ts = +r[0], c = +r[4], v = +r[5] || 0, qv = +r[7] || +r[6] || v * c; if (ts >= s6Start - extraBackH * HOUR && ts <= s6End + 120 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]); }
  for (const k of vks) if (Array.isArray(k)) for (const r of k) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (ts < s6Start - extraBackH * HOUR || ts > s6End + 120 * HOUR || !(c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

const btcKl = await loadCoin6y('BTCUSDT', PRE_H + 50), btcFS = s6Start - PRE_H * HOUR, bLen = PRE_H + TOTAL_H;
const btcC = new Float64Array(bLen); for (const r of btcKl) { const i = Math.floor((r[0] - btcFS) / HOUR); if (i >= 0 && i < bLen) btcC[i] = r[4]; }
const btcP = new Float64Array(bLen + 1), btcCnt = new Int32Array(bLen + 1);
for (let i = 0; i < bLen; i++) { btcP[i + 1] = btcP[i] + btcC[i]; btcCnt[i + 1] = btcCnt[i] + (btcC[i] > 0 ? 1 : 0); }
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H), altT30 = new Int16Array(TOTAL_H), altD30 = new Int16Array(TOTAL_H);
for (let i = 0; i < uList.length; i += 30) {
  await Promise.all(uList.slice(i, i + 30).map(async (sym) => {
    if (sym === 'BTCUSDT') return; const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
    for (let j = 24; j < TOTAL_H; j++) { if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; } if (j >= 720 && p[j] > 0 && p[j - 720] > 0) { altT30[j]++; if (p[j] < p[j - 720]) altD30[j]++; } }
  }));
}
const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };
const abAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && altT30[j] >= 20 ? altD30[j] / altT30[j] * 100 : NaN; };

const fhiBase = [], fhiTort = [], s3Base = [], PATH = new Map();
function saveM(sym, kl, ei, eTs, ePx, dir, holdH, slF) {
  const k = `${sym}:${eTs}:${holdH}`; if (PATH.has(k)) return k;
  const a = new Float32Array(holdH * 2), isS = dir < 0, wc = -(slF + 0.02);
  for (let f = 0; f < holdH; f++) { const br = kl[ei + f]; if (!br) break; a[f * 2] = isS ? (ePx - br[4]) / ePx : (br[4] - ePx) / ePx; a[f * 2 + 1] = Math.max(wc, isS ? (ePx - (isS ? br[2] : br[3])) / ePx : (br[3] - ePx) / ePx); }
  PATH.set(k, a); return k;
}

for (let i = 0; i < uList.length; i += 25) {
  await Promise.all(uList.slice(i, i + 25).map(async (sym) => {
    if (sym === 'BTCUSDT') return; const kl = await loadCoin6y(sym); if (kl.length < 400) return;
    const fp = buildFp(parseFund((await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)))));
    const px = new Map(); for (const r of kl) px.set(r[0], r[4]);
    const isUn = unseenSet.has(sym), n = kl.length, qvP = new Float64Array(n + 1);
    for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][5];
    let lF = 0, lS = 0;
    for (let k = 96; k < n - 80; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], c = kl[k][4];
      if (ts < s6Start || ts > s6End || !(c > 0 && o > 0)) continue;
      const qv = qvP[k + 1] - qvP[k + 1 - 24]; if (qv < 10e6) continue;
      const bi = Math.floor((ts - btcFS) / HOUR); if (bi < 50 * 24 || bi >= bLen || !(btcC[bi] > 0 && btcC[bi - 24] > 0)) continue;
      const btc24 = (btcC[bi] - btcC[bi - 24]) / btcC[bi - 24] * 100, btc4 = (btcC[bi] - btcC[bi - 4]) / btcC[bi - 4] * 100;
      const cnt50 = btcCnt[bi + 1] - btcCnt[bi + 1 - 1200], s50 = cnt50 >= 960 ? (btcP[bi + 1] - btcP[bi + 1 - 1200]) / cnt50 : NaN;
      const bBear = Number.isFinite(s50) && btcC[bi] < s50, ab = abAt(ts);
      const st0 = stAt(ts), st30 = stAt(ts, 30), stChg30 = st0 > 0 && st30 > 0 ? (st0 - st30) / st30 * 100 : NaN;
      const dv0 = dvolAt(ts), dv5 = dvolAt(ts, 5), dvChg5 = Number.isFinite(dv0) && Number.isFinite(dv5) ? dv0 - dv5 : NaN;
      const y0 = y10At(ts), y20 = y10At(ts, 20), yChg20 = Number.isFinite(y0) && Number.isFinite(y20) ? y0 - y20 : NaN;
      const p4 = px.get(ts - 4 * HOUR), p24 = px.get(ts - DAY), p7 = px.get(ts - WEEK), p14 = px.get(ts - 14 * DAY);
      const ch4 = p4 > 0 ? (c - p4) / p4 * 100 : NaN, ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
      const meta = { sym, isUn, ts, yr: yrOf(ts), qv, bBear, ab60: Number.isFinite(ab) && ab >= 60, stChg30, dvChg5, yChg20 };

      if (ts - lS >= DAY && ch24 <= -20 && c > o && ch4 <= -4 && btc4 <= -1 && flAt(ts) >= 35) {
        let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
        const atr = Math.max(0.005, (as / 14) / c), ex = runDir(kl, fp, k + 1, eb[0], eb[1], 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65));
        if (ex) { lS = ts; s3Base.push({ ...meta, ...ex, mk: saveM(sym, kl, k + 1, eb[0], eb[1], 1, ex.holdH, ex.slF) }); }
      }
      if (ts - lF >= DAY && btc24 > 0 && p7 > 0 && c <= p7 && p14 > 0 && c <= p14) {
        let hi96 = 0; for (let j = k - 96; j < k; j++) if (kl[j][2] > hi96) hi96 = kl[j][2];
        if (h > hi96 && c < hi96 && c < o) {
          const ex = runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.25, 0.20);
          if (ex) {
            lF = ts; fhiBase.push({ ...meta, ...ex, mk: saveM(sym, kl, k + 1, eb[0], eb[1], -1, ex.holdH, 0.25) });
            const eb2 = kl[k + 2]; if (eb2 && eb2[1] > 0) { const xt = runDir(kl, fp, k + 2, eb2[0], eb2[1], -1, 72, 0.25, 0.20, { slSlip: 0.05, rtFee: 0.60 }); if (xt) fhiTort.push({ ...meta, ...xt, mk: null }); }
          }
        }
      }
    }
  }));
}
console.log(`Loaded & scanned 6Y 695c in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

const dedup = (arr) => { const s = new Set(), o = []; for (const e of [...arr].sort((a, b) => a.entryTs - b.entryTs || b.qv - a.qv || a.sym.localeCompare(b.sym))) { const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!s.has(k)) { s.add(k); o.push(e); } } return o; };
function sim(evs, { sf = 0.05, lev = 1, maxConc = 20, maxPer12h = 8, mt = 1.0, scaleFn = null, dropSyms = null, onlyUnseen = false, dropYr = 0, startTs = s6Start } = {}) {
  const list = dedup(evs).filter((e) => e.entryTs >= startTs && (!dropSyms || !dropSyms.has(e.sym)) && (!onlyUnseen || e.isUn) && (!dropYr || e.yr !== dropYr));
  const byTs = new Map(); for (const e of list) (byTs.get(e.entryTs) || byTs.set(e.entryTs, []).get(e.entryTs)).push(e);
  for (const cs of byTs.values()) cs.sort((a, b) => b.qv - a.qv || a.sym.localeCompare(b.sym));
  const open = new Map(), rec = [], md = [], symP = new Map(), exT = [];
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '';
  for (let hr = startTs; hr <= s6End + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.exitTs <= hr) { eq += o.not * (o.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.r); exT.push(o); if (o.r > 0) { w++; gw += o.r; } else gl += Math.abs(o.r); n++; open.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) { if (open.has(t.sym) || open.size >= maxConc || rec.length >= maxPer12h) continue; let um = 0; for (const o of open.values()) um += o.m; const sc = scaleFn ? scaleFn(t) : 1; const m = Math.min(eq * sf * sc, Math.max(0, eq * mt - um)); if (m < 10) continue; open.set(t.sym, { ...t, m, not: m * lev }); rec.push(hr); }
    }
    let uc = 0, uw = 0; for (const o of open.values()) { const pA = o.mk ? PATH.get(o.mk) : null; if (pA) { const f = Math.floor((hr - o.entryTs) / HOUR); if (f >= 0 && f * 2 + 1 < pA.length) { uc += o.not * pA[f * 2]; uw += o.not * pA[f * 2 + 1]; } } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; dd = Math.max(dd, pk > 0 ? (pk - ew) / pk * 100 : 0);
    if (hr <= s6End && new Date(hr).getUTCHours() === 23) { const dk = new Date(hr).toISOString().slice(0, 10); if (dk !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; pd = dk; } }
  }
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { const s = exT.filter((x) => x.yr === y); return `${String(y).slice(2)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`; }).join(' ');
  const yGr = [2021, 2022, 2023, 2024, 2025, 2026].filter((y) => { const s = exT.filter((x) => x.yr === y); return s.length > 0 && mean(s.map((x) => x.r)) > 0; }).length;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, dsr500: dsr(md, 500) * 100, p0: bootPGt0(md), yGr, yrs, md, symP };
}

const P20 = { sf: 0.05, lev: 1, maxConc: 20, maxPer12h: 8, mt: 1.0 };
const P10 = { sf: 0.10, lev: 1, maxConc: 10, maxPer12h: 4, mt: 1.0 };
const rep = (nm, evs, fn, opts = P20) => {
  const f = evs.filter(fn), r = sim(f, opts);
  const top10 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const top20 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map((x) => x[0]));
  const ex10 = sim(f, { ...opts, dropSyms: top10 }), ex20 = sim(f, { ...opts, dropSyms: top20 }), ex22 = sim(f, { ...opts, dropYr: 2022 });
  const un = sim(f, { ...opts, onlyUnseen: true, startTs: Date.UTC(2025, 0, 1) });
  console.log(`  ${nm.padEnd(31)} | n=${String(r.n).padStart(4)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DD:${r.dd.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR:${r.dsr500.toFixed(0)}% P0:${r.p0.toFixed(0)}% [${r.yGr}/6y] EX10:$${Math.round(ex10.eq)} EX20:$${Math.round(ex20.eq)} ex22:$${Math.round(ex22.eq)} UN:$${Math.round(un.eq)}(${un.n}) | ${r.yrs}`);
  return r;
};

console.log('\n=== PART 1: FHI96 BEAR SHORT + STABLES30d & DVOL5d PLATEAU (6Y 695c, 20s 1x) ===');
const okSt2 = (x) => !Number.isFinite(x.stChg30) || x.stChg30 <= 2;
const okSt0 = (x) => !Number.isFinite(x.stChg30) || x.stChg30 <= 0;
const okDv3 = (x) => !Number.isFinite(x.dvChg5) || x.dvChg5 <= 3;
const okDv0 = (x) => !Number.isFinite(x.dvChg5) || x.dvChg5 <= 0;
const bearW = (x) => x.bBear && x.ab60;

rep('FHI96 | all (no weather)', fhiBase, () => true);
rep('FHI96 | BTC<50d & ALT>=60%', fhiBase, bearW);
rep('FHI96 | Stables30d <= +2%', fhiBase, okSt2);
rep('FHI96 | Stables30d <= 0%', fhiBase, okSt0);
rep('FHI96 | DVOL5d <= +3', fhiBase, okDv3);
rep('FHI96 | DVOL5d <= 0', fhiBase, okDv0);
const rSD = rep('FHI96 | St<=2 & DVOL5d<=3', fhiBase, (x) => okSt2(x) && okDv3(x));
const rFull = rep('FHI96 | Bear+St<=2+DVOL5d<=3', fhiBase, (x) => bearW(x) && okSt2(x) && okDv3(x));
rep('FHI96 | Bear+St<=0+DVOL5d<=3', fhiBase, (x) => bearW(x) && okSt0(x) && okDv3(x));
rep('10s FHI96 | St<=2 & DVOL5d<=3', fhiBase, (x) => okSt2(x) && okDv3(x), P10);
rep('10s FHI96 | Bear+St<=2+DV<=3', fhiBase, (x) => bearW(x) && okSt2(x) && okDv3(x), P10);

console.log('\n=== PART 2: TORTURE (k+2, 5% SL, 0.60% RT) ===');
rep('TORT | St<=2 & DVOL5d<=3', fhiTort, (x) => okSt2(x) && okDv3(x));
rep('TORT | Bear+St<=2+DVOL5d<=3', fhiTort, (x) => bearW(x) && okSt2(x) && okDv3(x));
rep('TORT | Bear+St<=0+DVOL5d<=3', fhiTort, (x) => bearW(x) && okSt0(x) && okDv3(x));

console.log('\n=== PART 3: S3_WF + 10Y YIELD CHECK (6Y 695c, 0.65x*8% 2x) ===');
const P3 = { sf: 0.052, lev: 2, maxConc: 8, maxPer12h: 4, mt: 0.64 };
const rS3 = rep('S3_WF solo', s3Base, () => true, P3);
rep('S3_WF | 10Y20d <= +0.10', s3Base, (x) => !Number.isFinite(x.yChg20) || x.yChg20 <= 0.10, P3);
rep('S3_WF | 10Y20d <= 0', s3Base, (x) => !Number.isFinite(x.yChg20) || x.yChg20 <= 0, P3);
rep('S3_WF | 10Y20d>0.10 half-size', s3Base, () => true, { ...P3, scaleFn: (x) => Number.isFinite(x.yChg20) && x.yChg20 > 0.10 ? 0.5 : 1.0 });

console.log('\n=== PART 4: NON-COMPETING BLEND S3_WF + BEAST FHI96 ===');
for (const [nm, sl] of [['St<=2+DV<=3', rSD], ['Bear+St<=2+DV<=3', rFull]]) {
  for (const w of [0.20, 0.30]) {
    const mdB = rS3.md.map((x, i) => (1 - w) * x + w * (sl.md[i] || 0));
    let eq = 1000, pk = 1000, dd = 0; for (const d of mdB) { eq *= (1 + d); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
    const sr = std(mdB) > 0 ? mean(mdB) / std(mdB) * Math.sqrt(365) : 0;
    console.log(`  ${Math.round((1 - w) * 100)}/${Math.round(w * 100)} S3_WF + ${nm.padEnd(18)} | $${String(Math.round(eq)).padStart(5)} DDd:${dd.toFixed(1)}% SRm:${sr.toFixed(2)} (vs ${rS3.sr.toFixed(2)}) DSR:${(dsr(mdB, 500) * 100).toFixed(0)}% ρ=${corr(rS3.md, sl.md).toFixed(3)} P>S3=${bootPGt(mdB, rS3.md).toFixed(1)}%`);
  }
}
console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
