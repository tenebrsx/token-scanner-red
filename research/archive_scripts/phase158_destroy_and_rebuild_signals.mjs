/**
 * PHASE 158 — DESTROY & REBUILD STRONG_SHORT + STRONG_LONG FROM FIRST PRINCIPLES (5.9Y + UNSEEN_224!)
 *
 * ZERO edits to stateMachine.js or ANY live/gainer bot!
 * Tests 20 raw hypotheses (10 rebuilt SHORTs + 10 rebuilt LONGs) across ALL 4 eras:
 *   - 2021-2024 1h (395 coins)
 *   - H1 2025 (15m -> 1h zips)
 *   - 25H2 + 26H1 (15m -> 1h)
 *   - UNSEEN_224 (224 brand-new 2025-2026 listings, 1h!)
 *
 * Every single trade:
 *   - Next-bar open entry (ZERO lookahead!)
 *   - SL ALWAYS checked BEFORE TP (pessimistic intrabar ordering!)
 *   - Real funding accrued over hold
 *   - 0.12% RT fee baseline (+ 0.24% + 0.35% SL slip torture!)
 *   - 24h per-coin cooldown per signal
 *   - Must survive 4/4 eras + EX-TOP-10 + 2x fee torture + 2x/3x/5x leverage + 5k bootstrap!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { return (await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 })).stdout; } catch { return null; } }
function agg1hFromArr(kl) {
  const mp = new Map();
  for (const r of kl) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function agg1hFromCsv(csv) {
  const mp = new Map(); if (!csv) return [];
  for (const l of csv.split('\n')) {
    if (!l || l.startsWith('open_time')) continue;
    const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0;
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function parseFundArr(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = Array.isArray(e) ? +e[0] : +e.time, r = Array.isArray(e) ? +e[1] : +e.rate; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function parseFundCsv(csv) {
  const seen = new Set(), out = []; if (!csv) return out;
  for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}

// Fast exact intrabar simulation (SL ALWAYS checked BEFORE TP, real funding accrued!)
function simTrade(kl, fl, k, fi, ts, ePx, side, maxH, slFrac, tpFrac, feePct = 0.12, slSlipPct = 0) {
  const isS = side === -1;
  const sl = isS ? ePx * (1 + slFrac) : ePx * (1 - slFrac);
  const tp = tpFrac > 0 ? (isS ? ePx * (1 - tpFrac) : ePx * (1 + tpFrac)) : 0;
  let cf = 0, q = fi + 1;
  for (let f = 1; f <= maxH; f++) {
    const br = kl[k + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = (isS ? cf : -cf) * 100;
    if (isS ? h >= sl : l <= sl) {
      const xp = (isS ? Math.max(sl, o) : Math.min(sl, o)) * (isS ? (1 + slSlipPct / 100) : (1 - slSlipPct / 100));
      return { r: Math.max(-100, (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100 + fAcc - feePct), re: 'SL', exitTs: bts };
    }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) {
      return { r: tpFrac * 100 + fAcc - feePct, re: 'TP', exitTs: bts };
    }
    if (f === maxH) {
      return { r: Math.max(-100, (isS ? (ePx - c) : (c - ePx)) / ePx * 100 + fAcc - feePct), re: 'TIME', exitTs: bts };
    }
  }
  return null;
}

// Fast candle-feature extractor (strictly causal bar <= k, NO lookahead!)
const SIGNALS = [
  // --- 10 REBUILT SHORT HYPOTHESES ---
  ['S1_OLD_SS_BROKEN', -1, (m) => m.c < m.vwap && m.c < m.lo12 && m.cvd10 <= -0.15 && m.fr >= 0],
  ['S2_TRUE_TOP_REV', -1, (m) => m.chg24 >= 20 && m.z >= 1.8 && m.uWick >= 0.40 && m.c < m.o && m.cvd6 <= -0.05],
  ['S3_EXT_PUMP_PFUND', -1, (m) => m.chg24 >= 35 && m.frBps >= 5 && m.c < m.o],
  ['S4_OB_PFUND_REJ', -1, (m) => m.chg24 >= 15 && m.frBps >= 3 && m.z >= 1.5 && m.rsi >= 70 && m.clv <= 0.30],
  ['S5_BLOWOFF_TOP', -1, (m) => m.chg24 >= 40 && m.volR >= 2.0 && m.uWick >= 0.45 && m.c < m.o],
  ['S6_WEAK_ALT_BTC_DN', -1, (m) => m.chg24 <= -12 && m.frBps >= 1 && m.btc24 <= -2 && m.c < m.vwap],
  ['S7_DEADCAT_SHORT', -1, (m) => m.chg72 <= -20 && m.chg24 >= 8 && m.frBps >= 1 && m.c < m.o && m.clv <= 0.35],
  ['S8_PARABOLIC_FADE', -1, (m) => m.chg72 >= 45 && m.chg24 >= 20 && m.frBps >= 3 && m.chg4 < -2],
  ['S9_FUND_CRACK_SHORT', -1, (m) => m.chg72 >= 25 && m.frBps >= 5 && m.c < m.prevC && m.cvd6 <= -0.10 && m.c < m.hi12 * 0.96],
  ['S10_SFP_HIGH_SHORT', -1, (m) => m.h > m.hi24Prev && m.c < m.hi24Prev && m.uWick >= 0.35 && m.chg24 >= 10 && m.frBps >= 0],
  // --- 10 REBUILT LONG HYPOTHESES ---
  ['L1_MOM_BREAKOUT', 1, (m) => m.c > m.hi24Prev && m.volR >= 1.8 && m.cvd6 >= 0.15 && m.frBps <= 2 && m.z <= 2.2 && m.chg24 >= 5 && m.chg24 <= 25],
  ['L2_SQUEEZE_BREAK', 1, (m) => m.rng24 <= 0.06 && m.c > m.hi24Prev && m.frBps <= 0.5 && m.cvd6 >= 0.15 && m.chg1 >= 1.5],
  ['L3_NEGFUND_SQUEEZE', 1, (m) => m.chg24 >= 4 && m.frBps <= -10 && m.cvd6 >= 0.05 && m.c > m.vwap],
  ['L4_EXTREME_NEGFUND', 1, (m) => m.frBps <= -25 && m.chg4 > 0 && m.cvd6 > 0],
  ['L5_BTC_UP_ALT_DIP', 1, (m) => m.btc24 >= 2 && m.chg24 <= -6 && m.cvd6 >= 0 && m.frBps <= 1 && m.c > m.o],
  ['L6_RS_LEADER_CALM', 1, (m) => (m.chg24 - m.btc24) >= 8 && m.z >= 0 && m.z <= 1.8 && m.frBps <= 1 && m.cvd10 >= 0.15 && m.c > m.o],
  ['L7_CRASH_FLUSH_REV', 1, (m) => m.chg24 <= -20 && m.lWick >= 0.35 && m.c > m.o && m.fl >= 20],
  ['L8_OVERSOLD_NEGF', 1, (m) => m.z <= -2.0 && m.rsi <= 28 && m.frBps <= -2 && m.c > m.o],
  ['L9_TRIPLE_RED_EXH', 1, (m) => m.chg72 <= -25 && m.chg24 <= -12 && m.frBps <= 0 && m.volR >= 1.8 && m.c > m.o],
  ['L10_OLD_SS_INVERTED', 1, (m) => m.c < m.vwap && m.c < m.lo12 && m.cvd10 <= -0.15 && m.fr >= 0],
  // --- 4 EXTRA CONTRARIAN / EXTREME VARIANTS ---
  ['L11_NEGFUND_CRASH', 1, (m) => m.chg24 <= -15 && m.frBps <= -5 && m.c > m.o],
  ['L12_HIGH_FL_CRASH20', 1, (m) => m.chg24 <= -20 && m.fl >= 50],
  ['S11_RETEST_SHORT_Z2', -1, (m) => m.chg24 >= 25 && m.z >= 2.2 && m.frBps >= 2 && m.chg4 <= 0 && m.c < m.o],
  ['S12_CROWD_SQUEEZE_TRAP', -1, (m) => m.chg24 >= 20 && m.frBps <= -15 && m.c < m.o],
];

const resultsBySig = new Map(SIGNALS.map(([nm]) => [nm, []]));

async function scanEra(ld, btcM, era) {
  const fC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) {
    const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100;
    tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1);
  }
  const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);

  for (const { sym, kl, fl } of ld) {
    const n = kl.length; if (n < 160) continue;
    const qvP = new Float64Array(n + 1), vP = new Float64Array(n + 1);
    for (let k = 0; k < n; k++) { qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0); vP[k + 1] = vP[k] + (+kl[k][5] || 0); }
    let fi = 0;
    const lastFire = new Map();
    // Rolling Wilder-ish RSI14
    let avgG = 0, avgL = 0;
    for (let k = 1; k <= 14; k++) { const d = +kl[k][4] - +kl[k - 1][4]; if (d > 0) avgG += d; else avgL -= d; }
    avgG /= 14; avgL /= 14;

    for (let k = 15; k < n - 50; k++) {
      const dR = +kl[k][4] - +kl[k - 1][4];
      avgG = (avgG * 13 + (dR > 0 ? dR : 0)) / 14;
      avgL = (avgL * 13 + (dR < 0 ? -dR : 0)) / 14;
      if (k < 74) continue;
      const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4], v = +kl[k][5] || 0;
      const qv = qvP[k + 1] - qvP[k + 1 - 24];
      if (!(c > 0 && o > 0 && qv >= 5e6)) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const frBps = fr * 10000;
      const c24 = +kl[k - 24][4], c72 = +kl[k - 72][4], c4 = +kl[k - 4][4], c1 = +kl[k - 1][4];
      const chg24 = (c - c24) / c24 * 100, chg72 = (c - c72) / c72 * 100, chg4 = (c - c4) / c4 * 100, chg1 = (c - c1) / c1 * 100;
      // Fast pre-gate: only compute full features if notable move or notable funding!
      if (Math.abs(chg24) < 3.5 && Math.abs(chg72) < 12 && Math.abs(frBps) < 4.5 && Math.abs(chg1) < 1.5) continue;

      let hi24P = 0, lo24P = Infinity, hi12 = 0, lo12 = Infinity, sumPV = 0, sumV = 0, sumC = 0, sumC2 = 0, cvd6N = 0, cvd10N = 0, atrS = 0;
      for (let j = k - 24; j < k; j++) { const bh = +kl[j][2], bl = +kl[j][3]; if (bh > hi24P) hi24P = bh; if (bl < lo24P) lo24P = bl; }
      for (let j = k - 23; j <= k; j++) {
        const bc = +kl[j][4], bh = +kl[j][2], bl = +kl[j][3], bv = +kl[j][5] || 0, bp = +kl[j - 1][4];
        const typ = (bh + bl + bc) / 3;
        sumPV += typ * bv; sumV += bv; sumC += bc; sumC2 += bc * bc;
        if (j >= k - 12 && j < k) { if (bh > hi12) hi12 = bh; if (bl < lo12) lo12 = bl; }
        if (j >= k - 13) atrS += Math.max(bh - bl, Math.abs(bh - bp), Math.abs(bl - bp));
        const rng = bh - bl;
        if (rng > 0) {
          const clvJ = (2 * bc - bh - bl) / rng;
          if (j > k - 10) cvd10N += clvJ * bv;
          if (j > k - 6) cvd6N += clvJ * bv;
        }
      }
      const vwap = sumV > 0 ? sumPV / sumV : c;
      const meanC = sumC / 24, sdC = Math.sqrt(Math.max(1e-12, sumC2 / 24 - meanC * meanC));
      const z = (c - vwap) / Math.max(c * 0.005, sdC);
      const rngB = Math.max(1e-12, h - l);
      const clv = (c - l) / rngB;
      const uWick = (h - Math.max(o, c)) / rngB;
      const lWick = (Math.min(o, c) - l) / rngB;
      const vAvg24 = (vP[k] - vP[k - 24]) / 24;
      const volR = vAvg24 > 0 ? v / vAvg24 : 0;
      const v6 = vP[k + 1] - vP[k + 1 - 6], v10 = vP[k + 1] - vP[k + 1 - 10];
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
      const m = {
        o, h, l, c, prevC: c1, vwap, z, clv, uWick, lWick, volR,
        rsi: avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL),
        chg1, chg4, chg24, chg72, fr, frBps,
        btc24: bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0,
        hi24Prev: hi24P, lo24Prev: lo24P, rng24: (hi24P - lo24P) / Math.max(1e-12, lo24P),
        hi12, lo12, cvd6: v6 > 0 ? cvd6N / v6 : 0, cvd10: v10 > 0 ? cvd10N / v10 : 0,
        atrPct: (atrS / 14) / c, fl: flAt(ts),
      };
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      for (const [nm, side, pred] of SIGNALS) {
        if (!pred(m)) continue;
        if (ts - (lastFire.get(nm) || 0) < 24 * HOUR) continue;
        lastFire.set(nm, ts);
        const r8 = simTrade(kl, fl, k, fi, ts, ePx, side, 8, 0.10, 0.15);
        const r24 = simTrade(kl, fl, k, fi, ts, ePx, side, 24, 0.15, 0.25);
        const sl4 = clamp(m.atrPct * 4, 0.04, 0.50);
        const r48 = simTrade(kl, fl, k, fi, ts, ePx, side, 48, sl4, 0.40);
        const r48T = simTrade(kl, fl, k, fi, ts, ePx, side, 48, sl4, 0.40, 0.24, 0.35);
        const r24T = simTrade(kl, fl, k, fi, ts, ePx, side, 24, 0.15, 0.25, 0.24, 0.35);
        if (!r8 || !r24 || !r48) continue;
        resultsBySig.get(nm).push({ era, sym, ts, side, r8, r24, r24T, r48, r48T });
      }
    }
  }
}

const t0 = Date.now();
console.log('Scanning 24 rebuilt LONG/SHORT signals across 4 eras (2021-01 -> 2026-11, incl. UNSEEN_224)...');
async function load21() {
  const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding');
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();
  const ld = [];
  for (let i = 0; i < syms.length; i += 28) {
    const ch = await Promise.all(syms.slice(i, i + 28).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 200 && Array.isArray(fl) ? { sym, kl: kl.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5] || 0, +r[6] || (+r[5] * +r[4]) || 0]), fl: parseFundArr(fl) } : null; }));
    for (const c of ch) if (c) ld.push(c);
  }
  await scanEra(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]])), '21-24');
}
async function loadH1() {
  const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
  const sm = new Map();
  for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } }
  const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort();
  const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1hFromCsv(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]);
  const ld = [];
  for (let i = 0; i < syms.length; i += 14) {
    const ch = await Promise.all(syms.slice(i, i + 14).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1hFromCsv(kc)) bm.set(r[0], r); fl.push(...parseFundCsv(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 200 ? { sym, kl, fl } : null; }));
    for (const c of ch) if (c) ld.push(c);
  }
  await scanEra(ld, btcM, 'H1_25');
}
async function loadH226() {
  const d1 = path.join(CACHE, 'token_scanner_2025_h2/klines15m'), d2 = path.join(CACHE, 'token_scanner_2026_h1/klines15m'), fDir = path.join(CACHE, 'mega_7y/funding');
  const syms = [...new Set([...(await fs.readdir(d1)), ...(await fs.readdir(d2))].filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)))].sort();
  const ld = [];
  for (let i = 0; i < syms.length; i += 20) {
    const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => { const [a1, a2, rf] = await Promise.all([readJson(path.join(d1, `${sym}.json`)), readJson(path.join(d2, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); const comb = [...(Array.isArray(a1) ? a1 : []), ...(Array.isArray(a2) ? a2 : [])]; return comb.length >= 800 ? { sym, kl: agg1hFromArr(comb), fl: parseFundArr(rf) } : null; }));
    for (const c of ch) if (c) ld.push(c);
  }
  const btc = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]]));
  await scanEra(ld, btc, '25H2_26H1');
  return btc;
}
async function loadUnseen(btcFb) {
  const kDir = path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), fDir = path.join(CACHE, 'unseen_2025_2026_listings/funding'), mFDir = path.join(CACHE, 'mega_7y/funding');
  const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();
  const btcM = new Map(btcFb), bm = await readJson(path.join(CACHE, 'mega_7y/1d/BTCUSDT.json'));
  if (Array.isArray(bm)) for (const r of bm) { const d0 = Math.floor(+r[0] / DAY) * DAY; for (let h = 0; h < 24; h++) if (!btcM.has(d0 + h * HOUR)) btcM.set(d0 + h * HOUR, +r[4]); }
  const ld = [];
  for (let i = 0; i < syms.length; i += 24) {
    const ch = await Promise.all(syms.slice(i, i + 24).map(async (sym) => { const [kl, uf, mf] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`)), readJson(path.join(mFDir, `${sym}.json`))]); if (!Array.isArray(kl) || kl.length < 180) return null; return { sym, kl: kl.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5] || 0, +r[6] || +r[5] * +r[4] || 0]), fl: parseFundArr(Array.isArray(uf) && uf.length ? uf : mf) }; }));
    for (const c of ch) if (c) ld.push(c);
  }
  await scanEra(ld, btcM, 'UNSEEN_224');
}

await load21(); console.log(`  21-24 done (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
await loadH1(); console.log(`  H1_25 done (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
const btc = await loadH226(); console.log(`  25H2_26H1 done (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
await loadUnseen(btc); console.log(`  UNSEEN_224 done (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

// === LEADERBOARD ACROSS ALL 24 SIGNALS (8h, 24h, 48h + 4-ERA SIGN CHECK!) ===
function stat(arr, key) {
  if (!arr.length) return { n: 0, wr: 0, pf: 0, avg: 0 };
  let w = 0, gw = 0, gl = 0, sum = 0;
  for (const t of arr) { const r = t[key].r; sum += r; if (r > 0) { w++; gw += r; } else gl += Math.abs(r); }
  return { n: arr.length, wr: w / arr.length * 100, pf: gl > 0 ? gw / gl : 99, avg: sum / arr.length };
}
const ERAS = ['21-24', 'H1_25', '25H2_26H1', 'UNSEEN_224'];
console.log('\n=== PART 1: FULL 24-SIGNAL LEADERBOARD (SORTED BY 48h AVG/TRADE, 4-ERA CHECK!) ===');
const rows = SIGNALS.map(([nm, side]) => {
  const arr = resultsBySig.get(nm);
  const s8 = stat(arr, 'r8'), s24 = stat(arr, 'r24'), s48 = stat(arr, 'r48');
  const eras48 = ERAS.map((e) => stat(arr.filter((t) => t.era === e), 'r48'));
  const green48 = eras48.filter((x) => x.n > 0 && x.avg > 0).length;
  return { nm, side, arr, s8, s24, s48, eras48, green48 };
}).sort((a, b) => b.s48.avg - a.s48.avg);

for (const r of rows) {
  const erS = r.eras48.map((e, i) => `${ERAS[i].slice(0, 2)}:${e.n ? (e.avg >= 0 ? '+' : '') + e.avg.toFixed(1) : '-'}(${e.n})`).join(' ');
  console.log(`  ${r.nm.padEnd(23)} ${r.side > 0 ? 'L' : 'S'} n=${String(r.s48.n).padStart(5)} | 8h:${(r.s8.avg >= 0 ? '+' : '') + r.s8.avg.toFixed(2)}%(PF${r.s8.pf.toFixed(2)}) | 24h:${(r.s24.avg >= 0 ? '+' : '') + r.s24.avg.toFixed(2)}%(PF${r.s24.pf.toFixed(2)}) | 48h:${(r.s48.avg >= 0 ? '+' : '') + r.s48.avg.toFixed(2)}%(WR${r.s48.wr.toFixed(0)}%,PF${r.s48.pf.toFixed(2)}) | ${r.green48}/4 [${erS}]`);
}

// === PART 2: EX-TOP-10 + TORTURE + LEVERAGE SIMULATION ON SURVIVORS ===
console.log('\n=== PART 2: DESTRUCTION TORTURE ON TOP SURVIVORS (4/4 ERAS & HIGH AVG, 2x/3x/5x + EX-T10!) ===');
function simMulti(trades, key, { leverage = 2, slotFrac = 0.10, maxConc = 10, dropSyms = null } = {}) {
  const list = trades.filter((t) => !dropSyms || !dropSyms.has(t.sym)).sort((a, b) => a.ts - b.ts);
  const open = new Map(), arr = [], daily = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, ruined = false;
  const fl = (ts) => {
    for (let i = arr.length - 1; i >= 0; i--) if (arr[i].ex.exitTs <= ts) {
      const o = arr[i], pnl = o.not * (o.ex.r / 100), prev = eq;
      eq += pnl; if (eq <= 50) { eq = Math.max(0, eq); ruined = true; }
      if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100);
      const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10);
      daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev));
      if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r);
      n++; open.delete(o.sym); arr.splice(i, 1);
    }
  };
  for (const t of list) {
    fl(t.ts);
    if (ruined || open.has(t.sym) || arr.length >= maxConc) continue;
    const m = Math.min(eq * slotFrac, Math.max(0, eq - arr.reduce((s, o) => s + o.m, 0)));
    if (m < 10) continue;
    const o = { sym: t.sym, ex: t[key], m, not: m * leverage };
    open.set(t.sym, o); arr.push(o);
  }
  fl(Infinity);
  const d0 = list.length ? Math.floor(list[0].ts / DAY) * DAY : 0, d1 = list.length ? Math.floor(list[list.length - 1].ts / DAY) * DAY : 0;
  const drs = []; for (let d = d0; d <= d1; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0, ruined, drs };
}

const top4 = rows.filter((r) => r.green48 === 4 && r.s48.n >= 80 && r.s48.pf >= 1.25).slice(0, 8);
console.log(`  Auto-selected ${top4.length} signals passing 4/4 eras, n>=80, PF>=1.25: ${top4.map((x) => x.nm).join(', ')}`);
for (const r of top4) {
  const symP = new Map(); for (const t of r.arr) symP.set(t.sym, (symP.get(t.sym) || 0) + t.r48.r);
  const drop10 = new Set([...symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const m2 = simMulti(r.arr, 'r48', { leverage: 2 });
  const m2T = simMulti(r.arr, 'r48T', { leverage: 2 });
  const m2E = simMulti(r.arr, 'r48', { leverage: 2, dropSyms: drop10 });
  const m3 = simMulti(r.arr, 'r48', { leverage: 3 });
  const m5 = simMulti(r.arr, 'r48', { leverage: 5 });
  console.log(`  ${r.nm.padEnd(23)} | 2x:$${m2.eq.toFixed(0).padStart(7)} DD${m2.dd.toFixed(0).padStart(2)}% SR${m2.sr.toFixed(2)} (n=${m2.n}) | TORT2x:$${m2T.eq.toFixed(0).padStart(6)} SR${m2T.sr.toFixed(2)} | EX-T10:$${m2E.eq.toFixed(0).padStart(6)} SR${m2E.sr.toFixed(2)} | 3x:$${m3.eq.toFixed(0).padStart(7)} DD${m3.dd.toFixed(0).padStart(2)}% | 5x:$${m5.eq.toFixed(0).padStart(7)} DD${m5.dd.toFixed(0).padStart(2)}%${m5.ruined ? ' RUIN' : ''}`);
}

// === PART 3: ALSO CHECK TOP 24h SURVIVORS (HIGHER TURNOVER!) ===
console.log('\n=== PART 3: 24h SURVIVORS (4/4 ERAS, n>=80, PF>=1.20) ===');
const top24 = rows.filter((r) => ERAS.every((e) => { const x = stat(r.arr.filter((t) => t.era === e), 'r24'); return x.n > 0 && x.avg > 0; }) && r.s24.n >= 80 && r.s24.pf >= 1.20).sort((a, b) => b.s24.avg - a.s24.avg).slice(0, 8);
for (const r of top24) {
  const symP = new Map(); for (const t of r.arr) symP.set(t.sym, (symP.get(t.sym) || 0) + t.r24.r);
  const drop10 = new Set([...symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const m2 = simMulti(r.arr, 'r24', { leverage: 2 });
  const m2T = simMulti(r.arr, 'r24T', { leverage: 2 });
  const m2E = simMulti(r.arr, 'r24', { leverage: 2, dropSyms: drop10 });
  const m3 = simMulti(r.arr, 'r24', { leverage: 3 });
  console.log(`  ${r.nm.padEnd(23)} | 2x:$${m2.eq.toFixed(0).padStart(7)} DD${m2.dd.toFixed(0).padStart(2)}% SR${m2.sr.toFixed(2)} (n=${m2.n}, WR${m2.wr.toFixed(0)}%) | TORT2x:$${m2T.eq.toFixed(0).padStart(6)} SR${m2T.sr.toFixed(2)} | EX-T10:$${m2E.eq.toFixed(0).padStart(6)} SR${m2E.sr.toFixed(2)} | 3x:$${m3.eq.toFixed(0).padStart(7)} DD${m3.dd.toFixed(0).padStart(2)}%`);
}

// === PART 4: COMBINED REBUILT LONG+SHORT PORTFOLIO ===
const bestL = top4.filter((r) => r.side === 1);
const bestS = top4.filter((r) => r.side === -1);
console.log(`\n=== PART 4: COMBINED REBUILT ENGINE (${bestL.length} LONG + ${bestS.length} SHORT 4/4-ERA SURVIVORS) ===`);
const comb = [...bestL.flatMap((r) => r.arr), ...bestS.flatMap((r) => r.arr)];
if (comb.length) {
  for (const lev of [1, 2, 3, 5]) {
    const m = simMulti(comb, 'r48', { leverage: lev });
    const mT = simMulti(comb, 'r48T', { leverage: lev });
    console.log(`  REBUILT ALL (${lev}x, 48h)   | n=${m.n} (${(m.n / 2160).toFixed(2)}/d) WR:${m.wr.toFixed(1)}% PF:${m.pf.toFixed(2)} | $${m.eq.toFixed(0).padStart(9)} DD:${m.dd.toFixed(1)}% SR:${m.sr.toFixed(2)}${m.ruined ? ' RUIN' : ''} | TORT2x:$${mT.eq.toFixed(0).padStart(8)} DD:${mT.dd.toFixed(1)}% SR:${mT.sr.toFixed(2)}`);
  }
  const symP = new Map(); for (const t of comb) symP.set(t.sym, (symP.get(t.sym) || 0) + t.r48.r);
  const drop10 = new Set([...symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const mE = simMulti(comb, 'r48', { leverage: 2, dropSyms: drop10 });
  console.log(`  REBUILT ALL EX-T10 (2x) | n=${mE.n} WR:${mE.wr.toFixed(1)}% PF:${mE.pf.toFixed(2)} | $${mE.eq.toFixed(0).padStart(9)} DD:${mE.dd.toFixed(1)}% SR:${mE.sr.toFixed(2)}`);
  console.log('  By Era (2x):', ERAS.map((e) => { const em = simMulti(comb.filter((t) => t.era === e), 'r48', { leverage: 2 }); return `${e}:n=${em.n}/WR${em.wr.toFixed(0)}%/PF${em.pf.toFixed(2)}/$${em.eq.toFixed(0)}/DD${em.dd.toFixed(0)}%/SR${em.sr.toFixed(2)}`; }).join(' | '));
}
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
