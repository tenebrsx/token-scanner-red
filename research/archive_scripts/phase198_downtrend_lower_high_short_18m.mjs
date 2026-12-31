/**
 * PHASE 198 — DOWNTREND LOWER-HIGH SHORTS + PD_W CONCENTRATION AUDIT + RUNNER-RETEST LONG (18M ONLY!)
 *
 * Driven directly by phase197's 1.67%/tr structural discovery:
 *   - FAIL_HI72 + ch7d>=+10% (picking tops on winners): n=2,486 WR 51.7% PF 0.79 -1.30% (t=-4.54)
 *   - FAIL_HI72 + ch7d<=0%   (shorting dead-cat bounces): n=1,402 WR 58.0% PF 1.09 +0.37% [3/3]
 *
 * Strictly 18M-only, zero locked/live edits, brutal anti-bias controls:
 *   - Compare against 0_UNCOND_SHORT AND 0_DOWNTREND_ONLY_SHORT (ch7d<=0 / px<SMA168)
 *   - Real Binance funding accrual + 2.0% SL overshoot + 0.40% RT
 *   - Symmetric trimmed mean (ex-top-10 & bot-10 coins), ex-top-10 coins, coin-equal-weighted mean,
 *     and coin-clustered + week-clustered t-stats!
 *   - Check inverted LONG on FAIL_HI72 + ch7d>=+10% ("buying breakout retest on weekly winners")!
 *   - De-dupe & audit P2_PDW (top coins, 7d cooldown, coin-mean, median, per-half).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000, WEEK = 7 * DAY;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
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
function buildFundPrefix(fl) {
  const ts = new Float64Array(fl.length), pref = new Float64Array(fl.length + 1);
  for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; }
  return { ts, pref };
}
function upperBound(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
function fundSumBetween(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[upperBound(fp.ts, e)] - fp.pref[upperBound(fp.ts, s)]; }
function avgFundBpsBetween(fp, s, e) { const i0 = upperBound(fp.ts, s), i1 = upperBound(fp.ts, e); return i1 <= i0 ? NaN : ((fp.pref[i1] - fp.pref[i0]) / (i1 - i0)) * 10000; }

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
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts) * 100;
      const pxR = isS ? (ePx - xp) / ePx * 100 : (xp - ePx) / ePx * 100;
      return { r: Math.max(-100, pxR + fAcc - rtFee), fAcc, pxR, mfe, mae, re: 'SL', h: f + 1 };
    }
    if (hitTp) {
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts) * 100;
      return { r: tpF * 100 + fAcc - rtFee, fAcc, pxR: tpF * 100, mfe, mae, re: 'TP', h: f + 1 };
    }
    if (f + 1 === maxH) {
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts + HOUR) * 100;
      const pxR = isS ? (ePx - c) / ePx * 100 : (c - ePx) / ePx * 100;
      return { r: Math.max(-100, pxR + fAcc - rtFee), fAcc, pxR, mfe, mae, re: 'TIME', h: maxH };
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
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h);
      if (m?.retail1h) Object.assign(rt, m.retail1h);
      if (m?.whale1h) Object.assign(wh, m.whale1h);
    }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map(); for (const r of kl) px.set(r[0], r[4]);
    const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
    return { sym, kl, oi, rt, wh, fl, fp: buildFundPrefix(fl), px };
  }));
  for (const c of ch) if (c) { loaded.push(c); if (c.sym === 'BTCUSDT') btcPx = c.px; }
}
console.log(`Loaded ${loaded.length} 18M coins in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

const brMap = new Map();
for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  for (let k = 48; k < coin.kl.length; k++) {
    const ts = coin.kl[k][0]; if (ts < d0 || ts > d1) continue;
    const p24 = coin.px.get(ts - DAY); if (!(p24 > 0)) continue;
    let b = brMap.get(ts); if (!b) { b = { n: 0, up: 0 }; brMap.set(ts, b); }
    b.n++; if (coin.kl[k][4] > p24) b.up++;
  }
}
const greenBrAt = (ts) => { const b = brMap.get(ts); return b && b.n >= 20 ? (b.up / b.n) * 100 : NaN; };
const dOiFn = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;

const B = {};
const add = (id, sym, ts, obj, lm, cd = DAY) => {
  if (!obj || ts - (lm[id] || 0) < cd) return;
  lm[id] = ts; (B[id] ||= []).push({ sym, ts, half: half18(ts), wk: Math.floor(ts / WEEK), ...obj });
};

for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, oi, rt, wh, fl, fp, px } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1), cP = new Float64Array(n + 1);
  for (let k = 0; k < n; k++) { qvP[k + 1] = qvP[k] + kl[k][6]; cP[k + 1] = cP[k] + kl[k][4]; }
  let fi = 0; const lm = {};
  for (let k = 48; k < n - 170; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], lo = kl[k][3], c = kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const qv = qvP[k + 1] - qvP[Math.max(0, k + 1 - 24)]; if (qv < 10e6) continue;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
    const ePx = eb[1], eTs = eb[0];

    const p24 = px.get(ts - DAY), p7d = px.get(ts - WEEK), p14d = px.get(ts - 14 * DAY), p30d = px.get(ts - 30 * DAY);
    const ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const ch7d = p7d > 0 ? (c - p7d) / p7d * 100 : NaN;
    const ch14d = p14d > 0 ? (c - p14d) / p14d * 100 : NaN;
    const ch30d = p30d > 0 ? (c - p30d) / p30d * 100 : NaN;
    const b0 = btcPx.get(ts) || 0, b7d = btcPx.get(ts - WEEK) || 0;
    const btc7d = b0 && b7d ? (b0 - b7d) / b7d * 100 : NaN;
    const rel7d = Number.isFinite(ch7d) && Number.isFinite(btc7d) ? ch7d - btc7d : NaN;

    const sma24 = k >= 24 ? (cP[k + 1] - cP[k + 1 - 24]) / 24 : NaN;
    const sma72 = k >= 72 ? (cP[k + 1] - cP[k + 1 - 72]) / 72 : NaN;
    const sma168 = k >= 168 ? (cP[k + 1] - cP[k + 1 - 168]) / 168 : NaN;
    const sma336 = k >= 336 ? (cP[k + 1] - cP[k + 1 - 336]) / 336 : NaN;

    const mTs = ts - HOUR, pM = px.get(mTs) || c;
    const o0 = +oi[mTs], o24 = +oi[mTs - DAY], o7d = +oi[mTs - WEEK];
    const do24 = dOiFn(o0, o24, pM, px.get(mTs - DAY));
    const do7d = dOiFn(o0, o7d, pM, px.get(mTs - WEEK));
    const r0 = +rt[mTs] || 0, r24 = +rt[mTs - DAY] || 0, r7d = +rt[mTs - WEEK] || 0;
    const dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN;
    const dr7d = r0 > 0 && r7d > 0 ? r0 - r7d : NaN;
    const avgFr7d = avgFundBpsBetween(fp, ts - WEEK, ts);
    const grBr = greenBrAt(ts);

    let hi72 = 0, lo72 = Infinity;
    if (k >= 72) for (let j = k - 72; j < k; j++) { if (kl[j][2] > hi72) hi72 = kl[j][2]; if (kl[j][3] < lo72) lo72 = kl[j][3]; }
    const f72 = k >= 72 && h > hi72 && c < hi72 && c < o;

    // 30d drawdown check (already in structural downtrend from 30d high)
    let hi30d = 0;
    if (k >= 720) for (let j = k - 720; j < k; j += 4) if (kl[j][2] > hi30d) hi30d = kl[j][2];
    const dd30d = hi30d > 0 ? (c - hi30d) / hi30d * 100 : NaN;

    // ======= PART 1: BASELINES VS DOWNTREND LOWER-HIGH SHORTS =======
    add('0_UNCOND_SHORT (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    add('0_UNCOND_SHORT (72h NOSL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
    add('0_UNCOND_SHORT (168h SL25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 168, 0.25, 0), lm);

    if (ch7d <= 0) {
      add('0_DT_CH7<=0 ONLY (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('0_DT_CH7<=0 ONLY (72h NOSL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      add('0_DT_CH7<=0 ONLY (120h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 120, 0.20, 0), lm);
      add('0_DT_CH7<=0 ONLY (168h SL25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 168, 0.25, 0), lm);
      add('0_DT_CH7<=0 INV_LONG (72h SL20)', sym, ts, runDir('LONG', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    }
    if (ch7d <= -10) add('0_DT_CH7<=-10 ONLY (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    if (ch7d >= 10) {
      add('0_UP_CH7>=10 ONLY (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('0_UP_CH7>=10 INV_LONG (72h SL20)', sym, ts, runDir('LONG', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    }
    if (Number.isFinite(sma168) && c < sma168 && sma72 < sma168) {
      add('0_DT_SMA72<168 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('0_DT_SMA72<168 (120h SL25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 120, 0.25, 0), lm);
    }
    if (Number.isFinite(sma336) && sma72 < sma168 && sma168 < sma336) {
      add('0_DT_STACK_72<168<336 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('0_DT_STACK_72<168<336 (120h SL25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 120, 0.25, 0), lm);
      add('0_DT_STACK_72<168<336 (168h SL25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 168, 0.25, 0), lm);
    }

    // Structural Lower-High Bounce Failures in Downtrend!
    if (f72 && ch7d <= 0) {
      add('LH1_FHI72+ch7<=0 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('LH1_FHI72+ch7<=0 (72h SL15)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.15, 0), lm);
      add('LH1_FHI72+ch7<=0 (72h SL25/TP20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.25, 0.20), lm);
      add('LH1_FHI72+ch7<=0 (72h NOSL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      add('LH1_FHI72+ch7<=0 (120h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 120, 0.20, 0), lm);
      add('LH1_FHI72+ch7<=0 (168h SL25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 168, 0.25, 0), lm);
      add('LH1_INV_LONG (72h SL20)', sym, ts, runDir('LONG', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (fr >= 0) add('LH1b_FHI72+ch7<=0+fr>=0 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (fr >= 0) add('LH1b_FHI72+ch7<=0+fr>=0 (72h NOSL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      if (fr >= 0) add('LH1b_FHI72+ch7<=0+fr>=0 (120h SL25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 120, 0.25, 0), lm);
      if (fr >= 0 && do24 >= 0) add('LH1c_FHI72+ch7<=0+fr>=0+do>=0', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (ch7d <= -5) add('LH1d_FHI72+ch7<=-5 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (ch14d <= 0) add('LH1e_FHI72+ch7<=0+ch14<=0', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    }
    // SMA168 rejection in downtrend (rally pokes SMA168 then closes red below it — high count!)
    if (Number.isFinite(sma168) && sma72 < sma168 && h >= sma168 && c < sma168 && c < o) {
      add('LH2_REJ_SMA168 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('LH2_REJ_SMA168 (72h NOSL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      add('LH2_REJ_SMA168 (120h SL25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 120, 0.25, 0), lm);
      if (fr >= 0) add('LH2b_REJ_SMA168+fr>=0 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    }
    // SMA72 rejection in stacked downtrend
    if (Number.isFinite(sma168) && sma72 < sma168 && h >= sma72 && c < sma72 && c < o && ch24 > 0) {
      add('LH3_BOUNCE_SMA72 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (fr >= 0) add('LH3b_BOUNCE_SMA72+fr>=0 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    }
    // 24h green dead-cat bounce fading red while structurally down (ch7d<=-5, ch24>=+3%, red close)
    if (ch7d <= -5 && ch24 >= 3 && c < o) {
      add('LH4_DCAT_ch7<=-5_up3 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('LH4_DCAT_ch7<=-5_up3 (72h NOSL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm);
      if (fr >= 0) add('LH4b_DCAT+fr>=0 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (fr >= 0 && do24 >= 0) add('LH4c_DCAT+fr>=0+do>=0 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    }
    // Relative weakness + downtrend (alt lags BTC by >=5% over 7d, failed 72h bounce)
    if (Number.isFinite(rel7d) && rel7d <= -5 && ch7d <= 0 && c < o && Number.isFinite(sma24) && c < sma24) {
      add('LH5_REL7<=-5_DN (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      if (fr >= 0) add('LH5b_REL7<=-5_DN+fr>=0 (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    }
    // Deep structural bleed (30d drawdown <= -25%, weak bounce fading red)
    if (Number.isFinite(dd30d) && dd30d <= -25 && ch24 >= 2 && c < o && fr >= 0) {
      add('LH6_DD30<=-25_BOUNCE (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('LH6_DD30<=-25_BOUNCE (120h SL25)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 120, 0.25, 0), lm);
    }
    // Symmetric check: ch7d >= +10% + FHI72 -> RUNNER RETEST LONG vs SHORT!
    if (f72 && ch7d >= 10) {
      add('UP_FHI72+ch7>=10 SHORT (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('UP_FHI72+ch7>=10 LONG (72h SL20)', sym, ts, runDir('LONG', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
      add('UP_FHI72+ch7>=10 LONG (72h SL15/TP30)', sym, ts, runDir('LONG', kl, fp, k + 1, eTs, ePx, 72, 0.15, 0.30), lm);
      add('UP_FHI72+ch7>=10 LONG (120h SL20)', sym, ts, runDir('LONG', kl, fp, k + 1, eTs, ePx, 120, 0.20, 0), lm);
      if (fr <= 2) add('UP_FHI72+ch7>=10+fr<=2 LONG (72h SL20)', sym, ts, runDir('LONG', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm);
    }

    // ======= PART 2: PD_W EXACT AUDIT (BOTH 24H CD AND 7D CD!) =======
    if (k >= 168 && Number.isFinite(ch7d) && Number.isFinite(do7d) && Number.isFinite(avgFr7d) && Number.isFinite(dr7d)) {
      if (ch7d <= -5 && do7d >= 5 && avgFr7d >= 1 && r0 >= 60 && dr7d < 0) {
        add('PDW_24hCD (72h NOSL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm, DAY);
        add('PDW_7dCD (72h NOSL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm, WEEK);
        add('PDW_7dCD (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm, WEEK);
        if (grBr >= 25) {
          add('PDW_gr25_24hCD (72h NOSL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm, DAY);
          add('PDW_gr25_7dCD (72h NOSL)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0, 0), lm, WEEK);
          add('PDW_gr25_7dCD (72h SL20)', sym, ts, runDir('SHORT', kl, fp, k + 1, eTs, ePx, 72, 0.20, 0), lm, WEEK);
        }
      }
    }
  }
}

function statsLine(k) {
  const a = B[k]; if (!a || !a.length) return;
  const rs = a.map((x) => x.r), w = rs.filter((r) => r > 0).length;
  const gw = rs.filter((r) => r > 0).reduce((s, r) => s + r, 0);
  const gl = Math.abs(rs.filter((r) => r <= 0).reduce((s, r) => s + r, 0));
  const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => {
    const s = a.filter((x) => x.half === h);
    return `${h.slice(0, 2)}${h.slice(3)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`;
  }).join(' ');
  const g3 = ['H2_25', 'H1_26', 'H2_26'].filter((h) => { const s = a.filter((x) => x.half === h); return s.length > 0 && mean(s.map((x) => x.r)) > 0; }).length;
  // Coin-equal-weighted mean & coin-clustered t-stat
  const byC = new Map(); for (const x of a) { let arr = byC.get(x.sym); if (!arr) { arr = []; byC.set(x.sym, arr); } arr.push(x.r); }
  const coinMeans = [...byC.values()].map(mean);
  // Week-clustered t-stat
  const byW = new Map(); for (const x of a) { let arr = byW.get(x.wk); if (!arr) { arr = []; byW.set(x.wk, arr); } arr.push(x.r); }
  const wkMeans = [...byW.values()].map(mean);
  const slPct = (a.filter((x) => x.re === 'SL').length / a.length * 100).toFixed(0);
  console.log(`  ${k.padEnd(35)} | n=${String(a.length).padStart(4)}(${String(byC.size).padStart(3)}c) WR:${(w / a.length * 100).toFixed(1)}% PF:${(gl ? gw / gl : 99).toFixed(2)} avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% cEq:${mean(coinMeans) >= 0 ? '+' : ''}${mean(coinMeans).toFixed(2)}% tW=${tStat(wkMeans).toFixed(2)} [${g3}/3] SL:${slPct.padStart(2)}% fd:${mean(a.map((x) => x.fAcc)).toFixed(2)} | ${hs}`);
}

const allK = Object.keys(B).sort();
console.log('\n=== PART 1A: BASELINES (ALL vs DOWNTREND vs UPTREND) ===');
allK.filter((k) => k.startsWith('0_')).forEach(statsLine);
console.log('\n=== PART 1B: STRUCTURAL LOWER-HIGH SHORTS IN DOWNTRENDS ===');
allK.filter((k) => k.startsWith('LH')).forEach(statsLine);
console.log('\n=== PART 1C: INVERTED COROLLARY — WEEKLY WINNERS (ch7d>=+10% + FHI72) LONG vs SHORT ===');
allK.filter((k) => k.startsWith('UP_')).forEach(statsLine);
console.log('\n=== PART 2: PD_W EXACT AUDIT (24h COOLDOWN vs 7d COOLDOWN) ===');
allK.filter((k) => k.startsWith('PDW')).forEach(statsLine);

console.log('\n=== SYMMETRIC TRIMMED ROBUSTNESS (EX-TOP-10 vs EX-TOP-10&BOT-10 COINS) ===');
const robKeys = allK.filter((k) => {
  const a = B[k]; if (!a || a.length < 30) return false;
  return mean(a.map((x) => x.r)) > 0 || k === '0_DT_CH7<=0 ONLY (72h SL20)' || k === '0_UNCOND_SHORT (72h SL20)';
});
for (const k of robKeys) {
  const a = B[k];
  const byC = new Map(); for (const x of a) byC.set(x.sym, (byC.get(x.sym) || 0) + x.r);
  const sorted = [...byC.entries()].sort((p, q) => q[1] - p[1]).map((p) => p[0]);
  const m = Math.min(10, Math.floor(sorted.length * 0.15)); // fair cap on small coin sets too!
  const exT = new Set(sorted.slice(0, 10));
  const exSym = new Set([...sorted.slice(0, m), ...sorted.slice(sorted.length - m)]);
  const exT_r = a.filter((x) => !exT.has(x.sym)).map((x) => x.r);
  const exSym_r = a.filter((x) => !exSym.has(x.sym)).map((x) => x.r);
  console.log(`  ${k.padEnd(35)} | all:${mean(a.map((x) => x.r)) >= 0 ? '+' : ''}${mean(a.map((x) => x.r)).toFixed(2)}% med:${median(a.map((x) => x.r)).toFixed(2)}% | exTop10:${mean(exT_r) >= 0 ? '+' : ''}${mean(exT_r).toFixed(2)}%(n=${exT_r.length}) | trim±${m}c:${mean(exSym_r) >= 0 ? '+' : ''}${mean(exSym_r).toFixed(2)}%(n=${exSym_r.length})`);
}

// Print exact top/bottom coins for PDW_7dCD (72h NOSL)
for (const pk of ['PDW_24hCD (72h NOSL)', 'PDW_gr25_7dCD (72h NOSL)', 'PDW_gr25_7dCD (72h SL20)']) {
  const a = B[pk]; if (!a) continue;
  const byC = new Map();
  for (const x of a) { const e = byC.get(x.sym) || { n: 0, s: 0, hs: {} }; e.n++; e.s += x.r; e.hs[x.half] = (e.hs[x.half] || 0) + 1; byC.set(x.sym, e); }
  const rows = [...byC.entries()].sort((p, q) => q[1].s - p[1].s);
  console.log(`\n=== COIN CONCENTRATION: ${pk} (n=${a.length}, coins=${rows.length}, sum=${rows.reduce((s, r) => s + r[1].s, 0).toFixed(1)}%) ===`);
  console.log('  TOP 8:', rows.slice(0, 8).map(([s, e]) => `${s}(n=${e.n},${e.s.toFixed(1)}%)`).join(', '));
  console.log('  BOT 5:', rows.slice(-5).map(([s, e]) => `${s}(n=${e.n},${e.s.toFixed(1)}%)`).join(', '));
}

console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
