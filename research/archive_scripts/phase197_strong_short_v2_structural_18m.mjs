/**
 * PHASE 197 — STRONG_SHORT V2 STRUCTURAL REDESIGN (18M ONLY — NO 6Y YET!)
 *
 * Strictly causal, high-count, zero edits to any live or locked file.
 * Anti-bias controls built in:
 *   - Unconditional every-24h random altcoin SHORT baseline (measures raw 18M alt bleed!)
 *   - Real Binance funding accrual included in BOTH trade sims AND hourly return curves
 *   - Honest 2.0% SL overshoot + 0.40% RT taker (and separate 0.20% vs 0.40% RT maker-retest check)
 *   - Honest k=48 start for 48h signals (7d signals explicitly require k>=168, logged)
 *   - H2_25 / H1_26 / H2_26 split checks + EX-TOP-10-COINS + inverted LONG check!
 *
 * Part 1: FAIL_HI structural breakout-rejection family (48h/72h/96h/120h/7d)
 *         + horizon curve (1h..120h) + SL geometry (SL12/SL20/SL25/NO-SL/STRUCT_WICK)
 *         + maker-limit retest entry vs taker market entry
 * Part 2: PD_W vs PD_24 on real 18M 1h OI / retail / funding (C-32 follow-up!)
 * Part 3: Isolated STRONG_SHORT V2 structural prototype vs V1 breakdown proxy
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tStat = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0);
const half18 = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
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

// Funding lookup helper: cumulative funding rate r between (eTs, endTs]
// For SHORT: receives positive r (+cf*100); for LONG: pays positive r (-cf*100).
function buildFundPrefix(fl) {
  const ts = new Float64Array(fl.length);
  const pref = new Float64Array(fl.length + 1);
  for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; }
  return { ts, pref };
}
function upperBound(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] <= x) lo = mid + 1; else hi = mid; }
  return lo;
}
function fundSumBetween(fp, startExcl, endIncl) {
  if (!fp.ts.length || endIncl <= startExcl) return 0;
  return fp.pref[upperBound(fp.ts, endIncl)] - fp.pref[upperBound(fp.ts, startExcl)];
}
function avgFundBpsBetween(fp, startExcl, endIncl) {
  const i0 = upperBound(fp.ts, startExcl), i1 = upperBound(fp.ts, endIncl);
  if (i1 <= i0) return NaN;
  return ((fp.pref[i1] - fp.pref[i0]) / (i1 - i0)) * 10000;
}

function runDir(dir, kl, fp, eIdx, eTs, ePx, maxH, slF, tpF, { slSlip = 0.02, rtFee = 0.40 } = {}) {
  if (eIdx < 0 || eIdx + maxH >= kl.length || !(ePx > 0)) return null;
  const isS = dir === 'SHORT';
  const sl = slF > 0 ? (isS ? ePx * (1 + slF) : ePx * (1 - slF)) : (isS ? Infinity : -Infinity);
  const tp = tpF > 0 ? (isS ? ePx * (1 - tpF) : ePx * (1 + tpF)) : 0;
  let mfe = 0, mae = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) return null;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100;
    const adv = isS ? (ePx - h) / ePx * 100 : (l - ePx) / ePx * 100;
    if (fav > mfe) mfe = fav; if (adv < mae) mae = adv;
    const hitSl = isS ? h >= sl : l <= sl;
    const hitTp = tp > 0 && (isS ? l <= tp : h >= tp);
    if (hitSl) {
      const xp = isS ? Math.max(sl, o) * (1 + slSlip) : Math.min(sl, o) * (1 - slSlip);
      const cf = fundSumBetween(fp, eTs, bts);
      const fAcc = (isS ? cf : -cf) * 100;
      const pxR = isS ? (ePx - xp) / ePx * 100 : (xp - ePx) / ePx * 100;
      return { r: Math.max(-100, pxR + fAcc - rtFee), fAcc, pxR, mfe, mae, re: 'SL', h: f + 1 };
    }
    if (hitTp) {
      const cf = fundSumBetween(fp, eTs, bts);
      const fAcc = (isS ? cf : -cf) * 100;
      const pxR = tpF * 100;
      return { r: pxR + fAcc - rtFee, fAcc, pxR, mfe, mae, re: 'TP', h: f + 1 };
    }
    if (f + 1 === maxH) {
      const cf = fundSumBetween(fp, eTs, bts + HOUR);
      const fAcc = (isS ? cf : -cf) * 100;
      const pxR = isS ? (ePx - c) / ePx * 100 : (c - ePx) / ePx * 100;
      return { r: Math.max(-100, pxR + fAcc - rtFee), fAcc, pxR, mfe, mae, re: 'TIME', h: maxH };
    }
  }
  return null;
}

// Strict maker limit retest for SHORT: limitPx > signal close; fills on first bar f in [0..ttl-1] with high >= limitPx.
// To stay brutally conservative (SL before TP within fill bar), check SL on fill bar immediately!
function runShortLimit(kl, fp, startIdx, limitPx, ttlH, maxH, slF, tpF, { slSlip = 0.02, rtFee = 0.20 } = {}) {
  for (let f = 0; f < ttlH; f++) {
    const br = kl[startIdx + f]; if (!br) return null;
    if (br[2] >= limitPx) {
      const fillIdx = startIdx + f;
      if (fillIdx + maxH >= kl.length) return null;
      const ePx = limitPx, eTs = br[0];
      const sl = slF > 0 ? ePx * (1 + slF) : Infinity;
      const tp = tpF > 0 ? ePx * (1 - tpF) : 0;
      let mfe = 0, mae = 0;
      // Check fill bar adversarially first (SL checked on fill bar high, skip TP on fill bar to avoid ambiguity)
      if (br[2] >= sl) {
        const xp = sl * (1 + slSlip);
        const pxR = (ePx - xp) / ePx * 100;
        return { r: Math.max(-100, pxR - rtFee), fAcc: 0, pxR, mfe: 0, mae: (ePx - br[2]) / ePx * 100, re: 'SL_FILL', h: 0 };
      }
      for (let g = 1; g < maxH; g++) {
        const b2 = kl[fillIdx + g]; if (!b2) return null;
        const bts = b2[0], o = b2[1], h = b2[2], l = b2[3], c = b2[4];
        const fav = (ePx - l) / ePx * 100, adv = (ePx - h) / ePx * 100;
        if (fav > mfe) mfe = fav; if (adv < mae) mae = adv;
        if (h >= sl) {
          const xp = Math.max(sl, o) * (1 + slSlip);
          const fAcc = fundSumBetween(fp, eTs, bts) * 100;
          const pxR = (ePx - xp) / ePx * 100;
          return { r: Math.max(-100, pxR + fAcc - rtFee), fAcc, pxR, mfe, mae, re: 'SL', h: g };
        }
        if (tp > 0 && l <= tp) {
          const fAcc = fundSumBetween(fp, eTs, bts) * 100;
          return { r: tpF * 100 + fAcc - rtFee, fAcc, pxR: tpF * 100, mfe, mae, re: 'TP', h: g };
        }
        if (g + 1 === maxH) {
          const fAcc = fundSumBetween(fp, eTs, bts + HOUR) * 100;
          const pxR = (ePx - c) / ePx * 100;
          return { r: Math.max(-100, pxR + fAcc - rtFee), fAcc, pxR, mfe, mae, re: 'TIME', h: maxH };
        }
      }
      return null;
    }
  }
  return null;
}

const t0 = Date.now();
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
  if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
}
const loaded = [], syms = [...sSet].sort();
let btcPx = new Map();
for (let i = 0; i < syms.length; i += 30) {
  const ch = await Promise.all(syms.slice(i, i + 30).map(async (sym) => {
    const klArr = [], oi = {}, rt = {}, wh = {};
    for (const [v, ms] of VAULTS) {
      const [k, m] = await Promise.all([
        readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)),
        readJson(path.join(CACHE, v, ms, `${sym}.json`))
      ]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h);
      if (m?.retail1h) Object.assign(rt, m.retail1h);
      if (m?.whale1h) Object.assign(wh, m.whale1h);
    }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map();
    for (const r of kl) px.set(r[0], r[4]);
    const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
    return { sym, kl, oi, rt, wh, fl, fp: buildFundPrefix(fl), px };
  }));
  for (const c of ch) if (c) { loaded.push(c); if (c.sym === 'BTCUSDT') btcPx = c.px; }
}
console.log(`Loaded ${loaded.length} 18M coins in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// Precompute causal hourly market green breadth (% of liquid alts with close > close_24h_ago)
const brMap = new Map(); // ts -> { n, up, dn }
for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { kl, px } = coin;
  for (let k = 48; k < kl.length; k++) {
    const ts = kl[k][0]; if (ts < d0 || ts > d1) continue;
    const p24 = px.get(ts - DAY); if (!(p24 > 0)) continue;
    let b = brMap.get(ts); if (!b) { b = { n: 0, up: 0 }; brMap.set(ts, b); }
    b.n++; if (kl[k][4] > p24) b.up++;
  }
}
const greenBrAt = (ts) => { const b = brMap.get(ts); return b && b.n >= 20 ? (b.up / b.n) * 100 : NaN; };

const B = {}, FILL_OPP = {}, PATH = {};
const add = (id, sym, ts, obj, lm, cd = 24 * HOUR) => {
  if (!obj || ts - (lm[id] || 0) < cd) return;
  lm[id] = ts; (B[id] ||= []).push({ sym, ts, half: half18(ts), ...obj });
};
const addLimit = (id, oppId, sym, ts, obj, lm, cd = 24 * HOUR) => {
  if (ts - (lm[oppId] || 0) >= cd) {
    lm[oppId] = ts;
    FILL_OPP[id] = (FILL_OPP[id] || 0) + 1;
    if (obj) (B[id] ||= []).push({ sym, ts, half: half18(ts), ...obj });
  }
};
const sampPath = (id, kl, fp, k, lm, cd = 24 * HOUR) => {
  const ts = kl[k][0], eb = kl[k + 1]; if (!eb || !(eb[1] > 0) || k + 121 >= kl.length) return;
  if (ts - (lm['P_' + id] || 0) < cd) return;
  lm['P_' + id] = ts;
  const ePx = eb[1], eTs = eb[0], row = PATH[id] ||= { n: 0, h: {} };
  row.n++;
  for (const hh of [1, 4, 8, 12, 24, 36, 48, 72, 96, 120]) {
    const br = kl[k + hh]; if (!br) continue;
    const cf = fundSumBetween(fp, eTs, br[0] + HOUR) * 100;
    const r = (ePx - br[4]) / ePx * 100 + cf - 0.40;
    (row.h[hh] ||= []).push(r);
  }
};

const dOiFn = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;
let earlyBarCount48 = 0, totalBars = 0;

for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, oi, rt, wh, fl, fp, px } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  let fi = 0; const lm = {};
  for (let k = 48; k < n - 122; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], lo = kl[k][3], c = kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const qv = qvP[k + 1] - qvP[Math.max(0, k + 1 - 24)]; if (qv < 10e6) continue;
    totalBars++; if (k < 168) earlyBarCount48++;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
    const ePx = eb[1], eTs = eb[0];

    const mTs = ts - HOUR, pM = px.get(mTs) || c;
    const o0 = +oi[mTs], o4 = +oi[mTs - 4 * HOUR], o24 = +oi[mTs - DAY], o7d = +oi[mTs - 7 * DAY];
    const do4 = dOiFn(o0, o4, pM, px.get(mTs - 4 * HOUR));
    const do24 = dOiFn(o0, o24, pM, px.get(mTs - DAY));
    const do7d = dOiFn(o0, o7d, pM, px.get(mTs - 7 * DAY));
    const r0 = +rt[mTs] || 0, r24 = +rt[mTs - DAY] || 0, r7d = +rt[mTs - 7 * DAY] || 0;
    const dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN;
    const dr7d = r0 > 0 && r7d > 0 ? r0 - r7d : NaN;
    const w0 = +wh[mTs] || 0, w24 = +wh[mTs - DAY] || 0, dw24 = w0 > 0 && w24 > 0 ? w0 - w24 : NaN;

    const p24 = px.get(ts - DAY), p7d = px.get(ts - 7 * DAY), p4 = px.get(ts - 4 * HOUR);
    const ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const ch7d = p7d > 0 ? (c - p7d) / p7d * 100 : NaN;
    const ch4 = p4 > 0 ? (c - p4) / p4 * 100 : NaN;
    const b0 = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0, b7d = btcPx.get(ts - 7 * DAY) || 0;
    const btc24 = b0 && b24 ? (b0 - b24) / b24 * 100 : NaN;
    const btc7d = b0 && b7d ? (b0 - b7d) / b7d * 100 : NaN;
    const grBr = greenBrAt(ts);
    const avgFr7d = avgFundBpsBetween(fp, ts - 7 * DAY, ts);

    const rng = Math.max(1e-12, h - lo), uW = (h - Math.max(o, c)) / rng;
    const shortCover = Number.isFinite(do4) && do4 < -2 && ch4 > 0;
    const oiBuildDn = Number.isFinite(do4) && do4 >= 2 && ch4 < 0;

    // 0) UNCONDITIONAL BASELINE (every 24h on liquid alt)
    sampPath('0_UNCOND_ALL_SHORT', kl, fp, k, lm);
    add('0_UNCOND_SHORT (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    add('0_UNCOND_SHORT (72h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);

    // High/low windows (honest k=48 for 48h; exact required window for 72/96/120/168)
    const hiLo = (win) => {
      if (k < win) return null;
      let hi = 0, loW = Infinity;
      for (let j = k - win; j < k; j++) { if (kl[j][2] > hi) hi = kl[j][2]; if (kl[j][3] < loW) loW = kl[j][3]; }
      return { hi, lo: loW };
    };
    const w48 = hiLo(48), w72 = hiLo(72), w96 = hiLo(96), w120 = hiLo(120), w168 = hiLo(168);
    const f48 = w48 && h > w48.hi && c < w48.hi && c < o;
    const f72 = w72 && h > w72.hi && c < w72.hi && c < o;
    const f96 = w96 && h > w96.hi && c < w96.hi && c < o;
    const f120 = w120 && h > w120.hi && c < w120.hi && c < o;
    const f168 = w168 && h > w168.hi && c < w168.hi && c < o;
    const b72 = w72 && c < w72.lo && c < o;

    // ========== PART 1: FAIL_HI STRUCTURAL BREAKOUT REJECTION ==========
    if (f48) {
      sampPath('B_FAIL_HI48', kl, fp, k, lm);
      add('P1_FHI48 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    }
    if (f72) {
      sampPath('B_FAIL_HI72', kl, fp, k, lm);
      if (fr >= 0) sampPath('B_FAIL_HI72 fr>=0', kl, fp, k, lm);
      const wickStop20 = Math.min(0.20, Math.max(0.04, (h * 1.015 - ePx) / ePx));
      const wickStop25 = Math.min(0.25, Math.max(0.05, (h * 1.03 - ePx) / ePx));
      add('P1_FHI72 (36h SL12/TP25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 36, 0.12, 0.25), lm);
      add('P1_FHI72 (72h SL12)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.12, 0), lm);
      add('P1_FHI72 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('P1_FHI72 (72h SL25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.25, 0), lm);
      add('P1_FHI72 (72h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      add('P1_FHI72 (72h WICK+1.5 c20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, wickStop20, 0), lm);
      add('P1_FHI72 (72h WICK+3.0 c25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, wickStop25, 0), lm);
      add('P1_FHI72 (72h SL20/TP15)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0.15), lm);
      add('P1_FHI72 (72h SL20/TP25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0.25), lm);
      add('P1_FHI72 (96h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 96, 0.20, 0), lm);
      add('P1_FHI72 (96h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 96, 0, 0), lm);
      add('P1_FHI72 (120h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 120, 0.20, 0), lm);
      add('P1_FHI72 (120h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 120, 0, 0), lm);
      // Inverted LONG sanity check!
      add('INV_FHI72_LONG (72h NO-SL)', sym, ts, runDir('LONG', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      // Maker limit retest entries (separate fee=0.20% vs taker=0.40%!)
      const lim1 = c * 1.01, lim15 = c * 1.015, limWick = c + 0.5 * Math.max(0, h - c);
      addLimit('LIM1%_FHI72 (72h SL20 f20)', 'O_L1', sym, ts, runShortLimit(kl, fp, k + 1, lim1, 6, 72, 0.20, 0, { rtFee: 0.20 }), lm);
      addLimit('LIM1%_FHI72 (72h SL20 f40)', 'O_L1B', sym, ts, runShortLimit(kl, fp, k + 1, lim1, 6, 72, 0.20, 0, { rtFee: 0.40 }), lm);
      addLimit('LIM1.5%_FHI72 (72h SL20 f20)', 'O_L15', sym, ts, runShortLimit(kl, fp, k + 1, lim15, 6, 72, 0.20, 0, { rtFee: 0.20 }), lm);
      addLimit('LIM_W50_FHI72 (72h SL20 f20)', 'O_LW', sym, ts, runShortLimit(kl, fp, k + 1, limWick, 6, 72, 0.20, 0, { rtFee: 0.20 }), lm);
      addLimit('LIM_W50_FHI72 (72h NOSL f20)', 'O_LW2', sym, ts, runShortLimit(kl, fp, k + 1, limWick, 6, 72, 0, 0, { rtFee: 0.20 }), lm);
      if (uW >= 0.30) add('P1_FHI72 + uW>=0.30 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (uW >= 0.30) add('P1_FHI72 + uW>=0.30 (72h NOSL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      if (fr >= 0) add('P1_FHI72 + fr>=0 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (fr >= 0) add('P1_FHI72 + fr>=0 (96h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 96, 0, 0), lm);
      if (fr >= 0) add('P1_FHI72 + fr>=0 (120h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 120, 0, 0), lm);
    }
    if (f96) {
      sampPath('B_FAIL_HI96', kl, fp, k, lm);
      add('P1_FHI96 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('P1_FHI96 (96h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 96, 0, 0), lm);
    }
    if (f120) {
      sampPath('B_FAIL_HI120', kl, fp, k, lm);
      add('P1_FHI120 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('P1_FHI120 (96h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 96, 0, 0), lm);
    }
    if (f168) {
      sampPath('B_FAIL_HI7D', kl, fp, k, lm);
      add('P1_FHI7D (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('P1_FHI7D (96h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 96, 0, 0), lm);
      add('P1_FHI7D (120h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 120, 0, 0), lm);
    }

    // ========== PART 2: PD_24 vs PD_W ON REAL 18M 1H OI/RETAIL/FUNDING ==========
    if (Number.isFinite(ch24) && ch24 <= -5 && do24 >= 5 && fr >= 1 && r0 >= 60 && dr24 < 0) {
      add('P2_PD24 (36h SL12/TP25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 36, 0.12, 0.25), lm);
      add('P2_PD24 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('P2_PD24 (72h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      if (grBr >= 25) add('P2_PD24 + gr>=25 (36h SL12)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 36, 0.12, 0.25), lm);
      if (grBr >= 25) add('P2_PD24 + gr>=25 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    }
    if (k >= 168 && Number.isFinite(ch7d) && Number.isFinite(do7d) && Number.isFinite(avgFr7d) && Number.isFinite(dr7d)) {
      if (ch7d <= -5 && do7d >= 5 && avgFr7d >= 1 && r0 >= 60 && dr7d < 0) {
        add('P2_PDW (36h SL12/TP25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 36, 0.12, 0.25), lm);
        add('P2_PDW (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
        add('P2_PDW (72h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
        add('P2_PDW (120h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 120, 0, 0), lm);
        add('INV_PDW_LONG (72h NO-SL)', sym, ts, runDir('LONG', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
        if (grBr >= 25) add('P2_PDW + gr>=25 (36h SL12)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 36, 0.12, 0.25), lm);
        if (grBr >= 25) add('P2_PDW + gr>=25 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
        if (grBr >= 25) add('P2_PDW + gr>=25 (72h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      }
      if (ch7d <= -5 && do7d >= 0 && avgFr7d >= 1 && r0 >= 55 && dr7d < 0) {
        add('P2_PDW_LOOSE (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
        add('P2_PDW_LOOSE (72h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      }
      if (ch7d <= -3 && do7d >= 0 && avgFr7d >= 0.5 && r0 >= 55 && dr7d < 0) {
        add('P2_PDW_BROAD (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      }
      // Step-by-step PD_W ablation: which factor actually carries the edge?
      if (ch7d <= -5 && do7d >= 5 && avgFr7d >= 1) {
        add('P2_ABL_noRt (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      }
      if (ch7d <= -5 && r0 >= 60 && dr7d < 0) {
        add('P2_ABL_noOiFr (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      }
    }

    // ========== PART 3: ISOLATED STRONG_SHORT V2 STRUCTURAL PROTOTYPE ==========
    // V1 proxy: breakdown chasing + allows SHORT_COVERING + loose -20bp veto
    if (b72 && fr > -20) {
      add('P3_V1_PROXY (36h SL12/TP25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 36, 0.12, 0.25), lm);
    }
    // V2 step 1: drop SHORT_COVERING, tighten veto to -2bp, require OI building dn
    if (b72 && !shortCover && oiBuildDn && fr >= -2) {
      add('P3_V2_BRK_NOBUG (36h SL12)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 36, 0.12, 0.25), lm);
      add('P3_V2_BRK_NOBUG (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    }
    // V2 step 2: flip entry model from breakdown-chase -> failed 72h breakout (!shortCover, fr>=0)
    if (f72 && !shortCover && fr >= 0) {
      add('P3_V2_FHI (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('P3_V2_FHI (72h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      if (dr24 < 0) add('P3_V2_FHI+dr24<0 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (dr24 < 0) add('P3_V2_FHI+dr24<0 (72h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      if (Number.isFinite(btc24) && btc24 <= 2) add('P3_V2_FHI+btc<=2 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (grBr >= 25) add('P3_V2_FHI+gr>=25 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (Number.isFinite(do24) && do24 >= 0) add('P3_V2_FHI+dOi>=0 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (Number.isFinite(do24) && do24 >= 0) add('P3_V2_FHI+dOi>=0 (72h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      if (Number.isFinite(dw24) && dw24 < 0) add('P3_V2_FHI+dWh<0 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (Number.isFinite(ch7d) && ch7d >= 10) add('P3_V2_FHI+ch7d>=10 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (Number.isFinite(ch7d) && ch7d <= 0) add('P3_V2_FHI+ch7d<=0 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    }
    // V2 blended structural high-count candidate: FAIL_HI72 OR (OI_BUILDING_DN & CROWD_UNWIND & !pump)
    if (!shortCover && fr >= 0 && ((f72 && (Number.isNaN(do24) || do24 >= -2)) || (oiBuildDn && r0 >= 55 && dr24 < 0 && ch24 <= 0))) {
      add('P3_V2_BLEND (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('P3_V2_BLEND (72h NO-SL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
    }
  }
}

console.log(`Bars scanned (k>=48): ${totalBars} (k<168 early listing bars: ${earlyBarCount48})`);

function reportBucket(title, keys) {
  console.log(`\n=== ${title} ===`);
  for (const k of keys) {
    const a = B[k]; if (!a || !a.length) continue;
    const rs = a.map((x) => x.r), w = rs.filter((r) => r > 0).length;
    const gw = rs.filter((r) => r > 0).reduce((s, r) => s + r, 0);
    const gl = Math.abs(rs.filter((r) => r <= 0).reduce((s, r) => s + r, 0));
    const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => {
      const s = a.filter((x) => x.half === h);
      return `${h.slice(0, 2)}${h.slice(3)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`;
    }).join(' ');
    const g3 = ['H2_25', 'H1_26', 'H2_26'].filter((h) => { const s = a.filter((x) => x.half === h); return s.length > 0 && mean(s.map((x) => x.r)) > 0; }).length;
    const fA = mean(a.map((x) => x.fAcc)), mfe = mean(a.map((x) => x.mfe)), mae = mean(a.map((x) => x.mae));
    const slPct = (a.filter((x) => x.re === 'SL' || x.re === 'SL_FILL').length / a.length * 100).toFixed(0);
    const fillTag = FILL_OPP[k] ? ` fill:${(a.length / FILL_OPP[k] * 100).toFixed(0)}%` : '';
    console.log(`  ${k.padEnd(31)} | n=${String(a.length).padStart(4)} WR:${(w / a.length * 100).toFixed(1)}% PF:${(gl ? gw / gl : 99).toFixed(2)} avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} [${g3}/3] SL:${slPct.padStart(2)}% MFE:+${mfe.toFixed(1)} MAE:${mae.toFixed(1)} fd:${fA >= 0 ? '+' : ''}${fA.toFixed(2)}${fillTag} | ${hs}`);
  }
}

const allK = Object.keys(B).sort();
reportBucket('BASE + PART 1: FAIL_HI STRUCTURAL BREAKOUT REJECTION (18M, k=48, REAL FUNDING)', allK.filter((k) => k.startsWith('0_') || k.startsWith('P1_') || k.startsWith('LIM') || k.startsWith('INV_FHI')));
reportBucket('PART 2: PD_24 vs PD_W ON REAL 18M 1H OI/RETAIL/FUNDING (C-32 FOLLOW-UP)', allK.filter((k) => k.startsWith('P2_') || k.startsWith('INV_PDW')));
reportBucket('PART 3: ISOLATED STRONG_SHORT V2 STRUCTURAL PROTOTYPE', allK.filter((k) => k.startsWith('P3_')));

console.log('\n=== UNCONDITIONAL NET-OF-FUNDING SHORT RETURN CURVE (NO SL/TP, -0.40% RT) ===');
for (const id of ['0_UNCOND_ALL_SHORT', 'B_FAIL_HI48', 'B_FAIL_HI72', 'B_FAIL_HI72 fr>=0', 'B_FAIL_HI96', 'B_FAIL_HI120', 'B_FAIL_HI7D']) {
  const obj = PATH[id]; if (!obj) continue;
  const row = [1, 4, 8, 12, 24, 36, 48, 72, 96, 120].map((hh) => `${hh}h:${mean(obj.h[hh] || []).toFixed(2)}%`).join(' ');
  console.log(`  ${id.padEnd(20)} (n=${String(obj.n).padStart(4)}) | ${row}`);
}

// EX-TOP-10-COINS check on top positive or notable candidates
console.log('\n=== EX-TOP-10-COINS CHECK (BY SUM PNL PER COIN) ===');
const checkKeys = allK.filter((k) => {
  const a = B[k]; return a && a.length >= 25 && (mean(a.map((x) => x.r)) > 0 || k === '0_UNCOND_SHORT (72h NO-SL)' || k === 'P1_FHI72 (72h SL20)' || k === 'P2_PDW (72h SL20)');
});
for (const k of checkKeys) {
  const a = B[k];
  const byCoin = new Map();
  for (const x of a) byCoin.set(x.sym, (byCoin.get(x.sym) || 0) + x.r);
  const top10 = new Set([...byCoin.entries()].sort((p, q) => q[1] - p[1]).slice(0, 10).map((p) => p[0]));
  const ex = a.filter((x) => !top10.has(x.sym));
  const rs = ex.map((x) => x.r);
  const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => { const s = ex.filter((x) => x.half === h); return `${h.slice(0, 2)}${h.slice(3)}:${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%`; }).join(' ');
  const g3 = ['H2_25', 'H1_26', 'H2_26'].filter((h) => { const s = ex.filter((x) => x.half === h); return s.length > 0 && mean(s.map((x) => x.r)) > 0; }).length;
  console.log(`  ${k.padEnd(31)} | all:+${mean(a.map((x) => x.r)).toFixed(2)}% (n=${a.length}) -> ex10c:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% (n=${ex.length}, WR:${(rs.filter((r) => r > 0).length / Math.max(1, rs.length) * 100).toFixed(1)}%, t=${tStat(rs).toFixed(2)}, [${g3}/3]) | ${hs}`);
}

console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
