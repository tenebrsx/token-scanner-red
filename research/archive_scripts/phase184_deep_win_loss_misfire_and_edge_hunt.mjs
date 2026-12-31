/**
 * PHASE 184 — DEEP WIN-LOSS ANATOMY, MISFIRE DETECTION, 40-FEATURE IC SCAN
 *             & UNCONSUMED SIGNAL HUNT (UNI_dR0, S3_fl35, PD_dR0 + N1..N10)
 *
 * Uses ALL untapped cache data: whale1h, 15m microstructure, dvol_BTC, fng, stables,
 * flush-rate velocity, funding delta, listing age, settlement clock, and trade history!
 * Splits EVERY finding into H2_25 / H1_26 / H2_26 to kill single-period mirages immediately!
 *
 * ZERO edits to ANY live file or locked gainer.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const FDATA = path.join(CACHE, 'frontier_data');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const halfOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
function spearman(xs, ys) {
  const n = xs.length; if (n < 15) return 0;
  const rank = (arr) => {
    const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const r = new Float64Array(n);
    for (let i = 0; i < n; ) {
      let j = i; while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j++;
      const rv = (i + j) / 2; for (let k = i; k <= j; k++) r[idx[k][1]] = rv; i = j + 1;
    }
    return r;
  };
  const rx = rank(xs), ry = rank(ys);
  const mx = mean([...rx]), my = mean([...ry]);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
// Aggregate 15m -> 1h AND preserve last 15m CLV + 4×15m CVD proxy!
function agg1hMicro(kl15) {
  const mp = new Map();
  const byH = new Map();
  for (const r of kl15) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR;
    const ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
    const arr = byH.get(hk) || []; arr.push([ts, o, h, lo, c, qv]); byH.set(hk, arr);
  }
  const micro = new Map();
  for (const [hk, arr] of byH.entries()) {
    arr.sort((a, b) => a[0] - b[0]);
    const last = arr.at(-1);
    const lClv = (2 * last[4] - last[2] - last[3]) / Math.max(1e-12, last[2] - last[3]);
    let cvdN = 0, qvS = 0;
    for (const b of arr) { const rng = Math.max(1e-12, b[2] - b[3]); cvdN += ((2 * b[4] - b[2] - b[3]) / rng) * b[5]; qvS += b[5]; }
    const upBars = arr.filter((b) => b[4] > b[1]).length / arr.length;
    micro.set(hk, { lClv, cvd1h: qvS > 0 ? cvdN / qvS : 0, upBars });
  }
  return { kl: [...mp.values()].sort((a, b) => a[0] - b[0]), micro };
}

// Load macro series (strictly t-1 causal!)
const fngRaw = (await readJson(path.join(FDATA, 'fng.json'))) || [];
const fngByDay = new Map(); for (const [ts, v] of fngRaw) fngByDay.set(new Date(+ts).toISOString().slice(0, 10), +v);
const dvolRaw = (await readJson(path.join(FDATA, 'dvol_BTC.json'))) || [];
const dvolByDay = new Map(); for (const r of dvolRaw) dvolByDay.set(new Date(+r[0]).toISOString().slice(0, 10), +r[4]);
const stblRaw = (await readJson(path.join(FDATA, 'defillama_stables.json'))) || [];
const stblByDay = new Map(); for (const [ts, v] of stblRaw) stblByDay.set(new Date(+ts).toISOString().slice(0, 10), +v);
const dayKey = (ts) => new Date(ts - DAY).toISOString().slice(0, 10);
const stblChg30 = (ts) => {
  const n = stblByDay.get(dayKey(ts)), p = stblByDay.get(dayKey(ts - 30 * DAY));
  return n > 0 && p > 0 ? (n - p) / p * 100 : NaN;
};
const dvolChg7 = (ts) => {
  const n = dvolByDay.get(dayKey(ts)), p = dvolByDay.get(dayKey(ts - 7 * DAY));
  return n > 0 && p > 0 ? (n - p) / p * 100 : NaN;
};

// Load 18M coins incl. whale1h + 15m micro!
const t0 = Date.now();
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [], coinBySym = new Map();
const syms = [...sSet].sort();
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const klArr = [], oi = {}, rt = {}, wh = {};
    for (const [v, mSub] of VAULTS) {
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h);
      if (m?.retail1h) Object.assign(rt, m.retail1h);
      if (m?.whale1h) Object.assign(wh, m.whale1h);
    }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const { kl, micro } = agg1hMicro(klArr);
    const pxByTs = new Map(); for (const r of kl) pxByTs.set(r[0], r[4]);
    return { sym, kl, micro, oi, rt, wh, fl: parseFund(rf), pxByTs };
  }));
  for (const c of ch) if (c) { loaded.push(c); coinBySym.set(c.sym, c); }
}
const btcM = coinBySym.get('BTCUSDT').pxByTs;
const fC = new Map(), tC = new Map(), gC = new Map();
for (const { kl, sym } of loaded) {
  if (sym === 'BTCUSDT') continue;
  for (let k = 24; k < kl.length; k++) {
    const ts = kl[k][0], chg = (kl[k][4] - kl[k - 24][4]) / Math.max(1e-12, kl[k - 24][4]) * 100;
    tC.set(ts, (tC.get(ts) || 0) + 1);
    if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1);
    if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1);
  }
}
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const greenBrAt = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50);
console.log(`Loaded ${loaded.length} coins w/ whale1h + 15m micro + DVOL/FNG/STBL (${((Date.now() - t0) / 1000).toFixed(1)}s)\n`);

function runExitFull(coin, eIdx, eTs, ePx, dir, maxH, slF, tpF, useM5 = false) {
  const { kl, oi, fl, pxByTs } = coin;
  const sl = dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF);
  const tp = tpF > 0 ? (dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++;
  let cf = 0, mfe = 0, mae = 0;
  const path = {};
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    const hiR = (dir > 0 ? (h - ePx) : (ePx - l)) / ePx * 100;
    const loR = (dir > 0 ? (l - ePx) : (ePx - h)) / ePx * 100;
    if (hiR > mfe) mfe = hiR; if (loR < mae) mae = loR;
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    const hr = f + 1;
    if (hr === 1 || hr === 2 || hr === 4 || hr === 6 || hr === 12 || hr === 18 || hr === 24 || hr === 36 || hr === 48) path[hr] = curR;
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? 0.98 : 1.02);
      return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - 0.40), re: 'SL', hr, mfe, mae, path, fAcc, exitTs: bts + HOUR };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) {
      return { r: tpF * 100 + fAcc - 0.40, re: 'TP', hr, mfe, mae, path, fAcc, exitTs: bts + HOUR };
    }
    if (useM5 && dir > 0 && hr >= 4 && curR < -5 && oi) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = pxByTs.get(mTs) || c, p4 = pxByTs.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - 0.40), re: 'M5', hr, mfe, mae, path, fAcc, exitTs: bts + HOUR };
    }
    if (hr === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
      return { r: Math.max(-100, curR + (dir > 0 ? -cf * 100 : cf * 100) - 0.40), re: 'TIME', hr, mfe, mae, path, fAcc: (dir > 0 ? -cf : cf) * 100, exitTs: bts + HOUR };
    }
  }
  return null;
}

const FEAT_KEYS = [
  'dOi24', 'dOi6', 'dOi4', 'dOi1', 'oiAccel',
  'rt0', 'dRet24', 'dRet6', 'dRet1', 'retAccel',
  'wh0', 'dWh24', 'dWh6', 'wrDiv',
  'fr', 'frDelta24', 'chg24', 'chg1', 'chg4', 'chg7d',
  'distHi24', 'distLo24', 'lW', 'uW', 'bodyFrac', 'clv1h', 'atrPct',
  'qv24', 'qv14', 'volRatio',
  'btc24', 'btc4', 'btc7d', 'fl_', 'dFl6', 'greenBr',
  'fng', 'dvol', 'dvolChg7', 'stbl30',
  'hourUtc', 'distFundH', 'ageH',
  'f15Clv', 'f15Cvd', 'f15Up',
];

const legs = { UNI: [], S3: [], PD: [] };
const newSigs = {
  N1_EARLY_SQZ: [], N2_PANIC_SQZ: [], N3_OI_FLUSH: [], N4_FOMO_SHORT: [],
  N5_WHALE_DIV: [], N6_FRESH_SHORT: [], N7_S3_NO_HAMMER: [], N8_FR_EXT_SQZ: [],
  N9_PD_NO_OI: [], N10_UNI_5TO15M: [], N11_S3_FL25_DR0: [], N12_UNI_FR1: [],
};
const sigTsCounts = new Map();

for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, micro, oi, rt, wh, fl, pxByTs } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  let fi = 0;
  const last = {};
  const ok = (id, ts, cd = 24 * HOUR) => { if (ts - (last[id] || 0) < cd) return false; last[id] = ts; return true; };
  for (let k = 48; k < n - 80; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    let f24i = fi; while (f24i > 0 && fl[f24i].t > ts - DAY) f24i--;
    const fr24 = (fl.length && fl[f24i].t <= ts - DAY ? fl[f24i].r : 0) * 10000;
    const frDelta24 = fr - fr24;
    const mTs = ts - HOUR, pM = pxByTs.get(mTs) || c;
    const oi0 = +oi[mTs], oi1 = +oi[mTs - HOUR], oi4 = +oi[mTs - 4 * HOUR], oi6 = +oi[mTs - 6 * HOUR], oi24 = +oi[mTs - DAY];
    const p1m = pxByTs.get(mTs - HOUR), p4m = pxByTs.get(mTs - 4 * HOUR), p6m = pxByTs.get(mTs - 6 * HOUR), p24m = pxByTs.get(mTs - DAY);
    const dOi = (oa, ob, pa, pb) => oa > 0 && ob > 0 && pa > 0 && pb > 0 ? ((oa / pa) - (ob / pb)) / (ob / pb) * 100 : NaN;
    const dOi24 = dOi(oi0, oi24, pM, p24m), dOi6 = dOi(oi0, oi6, pM, p6m), dOi4 = dOi(oi0, oi4, pM, p4m), dOi1 = dOi(oi0, oi1, pM, p1m);
    const oiAccel = Number.isFinite(dOi6) && Number.isFinite(dOi24) ? dOi6 - dOi24 / 4 : NaN;
    const rt0 = +rt[mTs] || 0, rt1 = +rt[mTs - HOUR] || 0, rt6 = +rt[mTs - 6 * HOUR] || 0, rt24 = +rt[mTs - DAY] || 0;
    const dRet24 = rt0 > 0 && rt24 > 0 ? rt0 - rt24 : NaN;
    const dRet6 = rt0 > 0 && rt6 > 0 ? rt0 - rt6 : NaN;
    const dRet1 = rt0 > 0 && rt1 > 0 ? rt0 - rt1 : NaN;
    const retAccel = Number.isFinite(dRet6) && Number.isFinite(dRet24) ? dRet6 - dRet24 / 4 : NaN;
    const wh0 = +wh[mTs] || 0, wh6 = +wh[mTs - 6 * HOUR] || 0, wh24 = +wh[mTs - DAY] || 0;
    const dWh24 = wh0 > 0 && wh24 > 0 ? wh0 - wh24 : NaN;
    const dWh6 = wh0 > 0 && wh6 > 0 ? wh0 - wh6 : NaN;
    const wrDiv = Number.isFinite(dWh24) && Number.isFinite(dRet24) ? dWh24 * 100 - dRet24 : NaN;
    const p1 = pxByTs.get(ts - HOUR), p4 = pxByTs.get(ts - 4 * HOUR), p24 = pxByTs.get(ts - DAY), p7d = pxByTs.get(ts - 7 * DAY);
    const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const chg1 = p1 > 0 ? (c - p1) / p1 * 100 : NaN;
    const chg4 = p4 > 0 ? (c - p4) / p4 * 100 : NaN;
    const chg7d = p7d > 0 ? (c - p7d) / p7d * 100 : NaN;
    let hi24 = c, lo24 = c; for (let j = k - 23; j <= k; j++) { if (kl[j][2] > hi24) hi24 = kl[j][2]; if (kl[j][3] < lo24) lo24 = kl[j][3]; }
    const distHi24 = hi24 > 0 ? (c - hi24) / hi24 * 100 : 0;
    const distLo24 = lo24 > 0 ? (c - lo24) / lo24 * 100 : 0;
    const rng = Math.max(1e-12, h - l);
    const lW = (Math.min(o, c) - l) / rng, uW = (h - Math.max(o, c)) / rng, bodyFrac = (c - o) / rng, clv1h = (2 * c - h - l) / rng;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
    const atrPct = (atrS / 14) / c * 100, atr = Math.max(0.005, atrPct / 100);
    const qv24 = qvP[k + 1] - qvP[k + 1 - 24];
    const qv14 = k >= 336 ? (qvP[k + 1 - 24] - qvP[k + 1 - 336]) / 13 : NaN;
    const volRatio = qv14 > 0 ? qv24 / qv14 : NaN;
    const bn = btcM.get(ts) || 0, b4 = btcM.get(ts - 4 * HOUR) || 0, b24 = btcM.get(ts - DAY) || 0, b7 = btcM.get(ts - 7 * DAY) || 0;
    const btc24 = bn && b24 ? (bn - b24) / b24 * 100 : NaN;
    const btc4 = bn && b4 ? (bn - b4) / b4 * 100 : NaN;
    const btc7d = bn && b7 ? (bn - b7) / b7 * 100 : NaN;
    const fl_ = flAt(ts), dFl6 = fl_ - flAt(ts - 6 * HOUR), greenBr = greenBrAt(ts);
    const hourUtc = Math.floor((ts % DAY) / HOUR), distFundH = (8 - (hourUtc % 8)) % 8;
    const mc = micro.get(ts) || { lClv: 0, cvd1h: 0, upBars: 0.5 };
    const mkFeats = () => ({
      dOi24, dOi6, dOi4, dOi1, oiAccel,
      rt0, dRet24, dRet6, dRet1, retAccel,
      wh0, dWh24, dWh6, wrDiv,
      fr, frDelta24, chg24, chg1, chg4, chg7d,
      distHi24, distLo24, lW, uW, bodyFrac, clv1h, atrPct,
      qv24: qv24 / 1e6, qv14: qv14 / 1e6, volRatio,
      btc24, btc4, btc7d, fl_, dFl6, greenBr,
      fng: fngByDay.get(dayKey(ts)) ?? NaN, dvol: dvolByDay.get(dayKey(ts)) ?? NaN, dvolChg7: dvolChg7(ts), stbl30: stblChg30(ts),
      hourUtc, distFundH, ageH: k,
      f15Clv: mc.lClv, f15Cvd: mc.cvd1h, f15Up: mc.upBars,
    });
    const eBar = kl[k + 1]; if (!eBar || !(eBar[1] > 0)) continue;
    const ePx = eBar[1], eTs = eBar[0], green = c > o, red = c < o;

    // EXISTING 3 CORE LEGS
    if ((dOi24 >= 10 || dOi6 >= 6) && rt0 > 0 && rt0 <= 40 && fr <= -2 && chg24 > 3 && qv24 >= 15e6 && dRet24 < 0 && ok('UNI', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, 1, 48, 0.16, 0.35, true);
      if (ex) { legs.UNI.push({ sym, ts, half: halfOf(ts), ex, f: mkFeats() }); sigTsCounts.set(`UNI:${ts}`, (sigTsCounts.get(`UNI:${ts}`) || 0) + 1); }
    }
    if (chg24 <= -20 && lW >= 0.35 && green && fl_ >= 35 && ok('S3', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65), false);
      if (ex) { legs.S3.push({ sym, ts, half: halfOf(ts), ex, f: mkFeats() }); sigTsCounts.set(`S3:${ts}`, (sigTsCounts.get(`S3:${ts}`) || 0) + 1); }
    }
    if (chg24 <= -5 && dOi24 >= 8 && rt0 >= 60 && fr >= 1 && qv24 >= 15e6 && dRet24 < 0 && ok('PD', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, -1, 36, 0.12, 0.25, false);
      if (ex) { legs.PD.push({ sym, ts, half: halfOf(ts), ex, f: mkFeats() }); sigTsCounts.set(`PD:${ts}`, (sigTsCounts.get(`PD:${ts}`) || 0) + 1); }
    }

    // 12 UNCONSUMED SIGNAL HYPOTHESES (all strictly non-overlapping checks or standalone!)
    if (fr <= -6 && dOi6 >= 6 && rt0 > 0 && rt0 <= 40 && dRet24 < 0 && chg24 >= -5 && chg24 <= 3 && qv24 >= 10e6 && ok('N1', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, 1, 48, 0.16, 0.35, true);
      if (ex) newSigs.N1_EARLY_SQZ.push({ sym, ts, half: halfOf(ts), r: ex.r, re: ex.re });
    }
    if (chg24 <= -15 && fr <= -2 && dRet24 < -2 && rt0 > 0 && rt0 <= 45 && qv24 >= 10e6 && ok('N2', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, 1, 48, 0.16, 0.35, false);
      if (ex) newSigs.N2_PANIC_SQZ.push({ sym, ts, half: halfOf(ts), r: ex.r, re: ex.re });
    }
    if (dOi24 <= -15 && chg24 <= -10 && fr <= -1 && green && qv24 >= 10e6 && ok('N3', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, 1, 48, 0.16, 0.35, false);
      if (ex) newSigs.N3_OI_FLUSH.push({ sym, ts, half: halfOf(ts), r: ex.r, re: ex.re });
    }
    if (chg24 >= 25 && dRet24 >= 3 && fr >= 2 && uW >= 0.35 && red && qv24 >= 15e6 && ok('N4', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, -1, 36, 0.15, 0.30, false);
      if (ex) newSigs.N4_FOMO_SHORT.push({ sym, ts, half: halfOf(ts), r: ex.r, re: ex.re });
    }
    if (dWh24 >= 0.15 && dRet24 <= -3 && rt0 > 0 && rt0 <= 45 && dOi24 >= 5 && qv24 >= 15e6 && ok('N5', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, 1, 48, 0.16, 0.35, true);
      if (ex) newSigs.N5_WHALE_DIV.push({ sym, ts, half: halfOf(ts), r: ex.r, re: ex.re });
    }
    if (k >= 48 && k <= 336 && chg24 <= -5 && red && qv24 >= 10e6 && ok('N6', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, -1, 48, 0.20, 0.35, false);
      if (ex) newSigs.N6_FRESH_SHORT.push({ sym, ts, half: halfOf(ts), r: ex.r, re: ex.re });
    }
    if (fl_ >= 35 && chg24 <= -20 && green && lW < 0.35 && ok('N7', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65), false);
      if (ex) newSigs.N7_S3_NO_HAMMER.push({ sym, ts, half: halfOf(ts), r: ex.r, re: ex.re });
    }
    if (fr <= -15 && rt0 > 0 && rt0 <= 45 && dRet24 < 0 && qv24 >= 10e6 && ok('N8', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, 1, 48, 0.16, 0.35, true);
      if (ex) newSigs.N8_FR_EXT_SQZ.push({ sym, ts, half: halfOf(ts), r: ex.r, re: ex.re });
    }
    if (chg24 <= -5 && dOi24 < 8 && rt0 >= 60 && fr >= 1 && qv24 >= 15e6 && dRet24 < 0 && ok('N9', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, -1, 36, 0.12, 0.25, false);
      if (ex) newSigs.N9_PD_NO_OI.push({ sym, ts, half: halfOf(ts), r: ex.r, re: ex.re });
    }
    if ((dOi24 >= 10 || dOi6 >= 6) && rt0 > 0 && rt0 <= 40 && fr <= -2 && chg24 > 3 && qv24 >= 5e6 && qv24 < 15e6 && dRet24 < 0 && ok('N10', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, 1, 48, 0.16, 0.35, true);
      if (ex) newSigs.N10_UNI_5TO15M.push({ sym, ts, half: halfOf(ts), r: ex.r, re: ex.re });
    }
    if (chg24 <= -20 && lW >= 0.35 && green && fl_ >= 25 && fl_ < 35 && dRet24 < 0 && ok('N11', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65), false);
      if (ex) newSigs.N11_S3_FL25_DR0.push({ sym, ts, half: halfOf(ts), r: ex.r, re: ex.re });
    }
    if ((dOi24 >= 10 || dOi6 >= 6) && rt0 > 0 && rt0 <= 40 && fr > -2 && fr <= -1 && chg24 > 3 && qv24 >= 15e6 && dRet24 < 0 && ok('N12', ts)) {
      const ex = runExitFull(coin, k + 1, eTs, ePx, 1, 48, 0.16, 0.35, true);
      if (ex) newSigs.N12_UNI_FR1.push({ sym, ts, half: halfOf(ts), r: ex.r, re: ex.re });
    }
  }
}

// 1) DEEP LOSS ANATOMY + MFE GIVEBACK + EARLY TRAJECTORY + TOP FEATURE ICs
for (const leg of ['UNI', 'S3', 'PD']) {
  const arr = legs[leg];
  const wins = arr.filter((x) => x.ex.r > 0), loss = arr.filter((x) => x.ex.r <= 0);
  const gw = wins.reduce((s, x) => s + x.ex.r, 0), gl = Math.abs(loss.reduce((s, x) => s + x.ex.r, 0));
  console.log(`\n${'='.repeat(78)}\nLEG ${leg}: n=${arr.length} | WR=${(wins.length / arr.length * 100).toFixed(1)}% | PF=${(gw / Math.max(1e-9, gl)).toFixed(2)} | avg=${mean(arr.map((x) => x.ex.r)).toFixed(2)}% | total=${(gw - gl).toFixed(0)}%`);
  // Exit breakdown
  const byRe = {}; for (const x of arr) { (byRe[x.ex.re] ||= []).push(x.ex.r); }
  console.log('  Exit reasons:', Object.entries(byRe).map(([k, rs]) => `${k}:${rs.length}(WR=${(rs.filter((r) => r > 0).length / rs.length * 100).toFixed(0)}%,avg=${mean(rs).toFixed(1)}%,sum=${rs.reduce((a, b) => a + b, 0).toFixed(0)}%)`).join(' | '));
  // Half-year breakdown
  const byH = {}; for (const x of arr) (byH[x.half] ||= []).push(x.ex.r);
  console.log('  By half-year:', ['H2_25', 'H1_26', 'H2_26'].map((h) => { const rs = byH[h] || []; return `${h}:${rs.length}(WR=${rs.length ? (rs.filter((r) => r > 0).length / rs.length * 100).toFixed(0) : '-'}%,avg=${mean(rs).toFixed(1)}%)`; }).join(' | '));
  // MFE giveback on LOSERS!
  console.log('  LOSERS THAT WERE GREEN FIRST (MFE>=T):', [3, 5, 8, 10, 12, 15, 20].map((T) => `>=+${T}%:${loss.filter((x) => x.ex.mfe >= T).length}/${loss.length}`).join(' | '));
  // Early WIN vs LOSS trajectory
  const hrs = [1, 2, 4, 6, 12, 18, 24, 36];
  console.log('  WIN  avg px% @hr:', hrs.map((h) => `${h}h:${mean(wins.map((x) => x.ex.path[h]).filter(Number.isFinite)).toFixed(1)}%`).join(' '));
  console.log('  LOSS avg px% @hr:', hrs.map((h) => `${h}h:${mean(loss.map((x) => x.ex.path[h]).filter(Number.isFinite)).toFixed(1)}%`).join(' '));
  // Top Spearman ICs (overall + sign consistency across 3 half-years!)
  const ics = [];
  for (const fk of FEAT_KEYS) {
    const pairs = arr.filter((x) => Number.isFinite(x.f[fk]));
    if (pairs.length < Math.max(25, arr.length * 0.5)) continue;
    const rho = spearman(pairs.map((x) => x.f[fk]), pairs.map((x) => x.ex.r));
    const hRhos = ['H2_25', 'H1_26', 'H2_26'].map((h) => {
      const ps = pairs.filter((x) => x.half === h);
      return ps.length >= 10 ? spearman(ps.map((x) => x.f[fk]), ps.map((x) => x.ex.r)) : NaN;
    });
    const sameSign = hRhos.filter((v) => Number.isFinite(v) && Math.sign(v) === Math.sign(rho)).length;
    const hCnt = hRhos.filter(Number.isFinite).length;
    ics.push({ fk, rho, n: pairs.length, hRhos, sameSign, hCnt, winM: mean(pairs.filter((x) => x.ex.r > 0).map((x) => x.f[fk])), lossM: mean(pairs.filter((x) => x.ex.r <= 0).map((x) => x.f[fk])) });
  }
  ics.sort((a, b) => Math.abs(b.rho) - Math.abs(a.rho));
  console.log('  TOP 14 CAUSAL FEATURES (Spearman ρ + half-year sign consistency!):');
  for (const it of ics.slice(0, 14)) {
    const hs = it.hRhos.map((v) => (Number.isFinite(v) ? (v >= 0 ? '+' : '') + v.toFixed(2) : '  n/a')).join('/');
    console.log(`    ${it.fk.padEnd(11)} ρ=${(it.rho >= 0 ? '+' : '') + it.rho.toFixed(3)} [${hs}] ${it.sameSign}/${it.hCnt} | WIN=${it.winM.toFixed(2)} LOSS=${it.lossM.toFixed(2)} (n=${it.n})`);
  }
  // Worst 8 losers
  console.log('  WORST 8 LOSERS:');
  for (const x of [...loss].sort((a, b) => a.ex.r - b.ex.r).slice(0, 8)) {
    console.log(`    ${x.sym.padEnd(14)} ${new Date(x.ts).toISOString().slice(0, 13)} ${x.ex.re.padEnd(4)} r=${x.ex.r.toFixed(1)}% mfe=+${x.ex.mfe.toFixed(1)}% | chg=${x.f.chg24.toFixed(0)}% oi24=${x.f.dOi24.toFixed(0)}% rt=${x.f.rt0.toFixed(0)}% dR=${x.f.dRet24.toFixed(1)} wh=${x.f.wh0.toFixed(2)} fr=${x.f.fr.toFixed(1)} qv=$${x.f.qv24.toFixed(0)}M btc=${x.f.btc24.toFixed(1)}% fl=${x.f.fl_.toFixed(0)}% age=${Math.round(x.f.ageH / 24)}d`);
  }
}

// 2) UNCONSUMED SIGNAL HUNT (N1..N12)
console.log(`\n${'='.repeat(78)}\nUNCONSUMED NEW SIGNALS (N1..N12 — STRICT H2_25 / H1_26 / H2_26 SPLIT!)`);
for (const [nm, arr] of Object.entries(newSigs)) {
  if (!arr.length) { console.log(`  ${nm.padEnd(18)} | n=0`); continue; }
  const rs = arr.map((x) => x.r), w = rs.filter((r) => r > 0).length;
  const gw = rs.filter((r) => r > 0).reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((r) => r <= 0).reduce((a, b) => a + b, 0));
  const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => { const s = arr.filter((x) => x.half === h); return `${h.slice(0, 2)}${h.slice(3)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`; }).join(' ');
  console.log(`  ${nm.padEnd(18)} | n=${String(arr.length).padStart(4)} WR:${(w / arr.length * 100).toFixed(1)}% PF:${(gl ? gw / gl : 99).toFixed(2)} avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% | ${hs}`);
}
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
