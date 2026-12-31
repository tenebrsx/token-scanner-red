/**
 * PHASE 170 — UNION_SQZ (S1∪F6), 15m INTRABAR PARITY, EX-T10/EX-OCT25 TRUTH CHECK,
 *             PD 1d/2d BLIND 2022-24 TEST & CLEAN SIZING CURVE
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
 * Realistic 0.40% RT + 2.0% SL overshoot (plus 5.0% SL torture & 0.60% RT check).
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
const QTRS = ['H2_25', 'H1_26', 'Q3_26', 'Q4_26'];
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const DAYS_SPAN = Math.round((d1 - d0) / DAY) + 1;
const qtrOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : ts < Date.UTC(2026, 9, 1) ? 'Q3_26' : 'Q4_26');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const corr = (a, b) => {
  const ma = mean(a), mb = mean(b); let n = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; n += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? n / Math.sqrt(da * db) : 0;
};
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function dedup15m(kl) {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], c = +r[4]; if (ts > 0 && c > 0 && !mp.has(ts)) mp.set(ts, [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5] || 0, +r[6] || (+r[5] || 0) * c]); }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function agg1h(kl15) {
  const mp = new Map();
  for (const r of kl15) {
    const hk = Math.floor(r[0] / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, r[1], r[2], r[3], r[4], r[5], r[6]]);
    else { if (r[2] > ex[2]) ex[2] = r[2]; if (r[3] < ex[3]) ex[3] = r[3]; ex[4] = r[4]; ex[5] += r[5]; ex[6] += r[6]; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function runExit1h(coin, k, fi, ts, ePx, dir, maxH, slFrac, tpFrac, useM5 = false, slSlip = 0.02, rtFee = 0.40) {
  const { kl, oi, fl, pxByTs } = coin;
  const sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let cf = 0, q = fi + 1;
  for (let f = 1; f <= maxH; f++) {
    const br = kl[k + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    if (dir > 0) {
      if (l <= sl) { const xp = Math.min(sl, o) * (1 - slSlip); return { r: Math.max(-100, (xp - ePx) / ePx * 100 + fAcc - rtFee), re: 'SL', exitTs: bts, slFrac, holdH: f }; }
      if (tp > 0 && h >= tp) return { r: tpFrac * 100 + fAcc - rtFee, re: 'TP', exitTs: bts, slFrac, holdH: f };
    } else {
      if (h >= sl) { const xp = Math.max(sl, o) * (1 + slSlip); return { r: Math.max(-100, (ePx - xp) / ePx * 100 + fAcc - rtFee), re: 'SL', exitTs: bts, slFrac, holdH: f }; }
      if (tp > 0 && l <= tp) return { r: tpFrac * 100 + fAcc - rtFee, re: 'TP', exitTs: bts, slFrac, holdH: f };
    }
    const curR = dir > 0 ? (c - ePx) / ePx * 100 : (ePx - c) / ePx * 100;
    if (useM5 && dir > 0 && f >= 4 && curR < -5) {
      const oiN = +oi[bts], oi4 = +oi[bts - 4 * HOUR], p4 = pxByTs.get(bts - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && p4 > 0 ? ((oiN / c) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), re: 'M5', exitTs: bts, slFrac, holdH: f };
    }
    if (f === maxH) return { r: Math.max(-100, curR + fAcc - rtFee), re: 'TIME', exitTs: bts, slFrac, holdH: f };
  }
  return null;
}

// Strict 15m intrabar wick check (starts at exact 1h entry timestamp `entryTs`, checks SL before TP on same 15m bar!)
function runExit15m(coin, entryTs, ePx, dir, maxH, slFrac, tpFrac, useM5 = false, slSlip = 0.02, rtFee = 0.40) {
  const { kl15, ts15Idx, oi, fl, pxByTs } = coin;
  const idx0 = ts15Idx.get(entryTs);
  if (idx0 === undefined) return null;
  const sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  const endTs = entryTs + maxH * HOUR;
  let q = 0; while (q < fl.length && fl[q].t <= entryTs - HOUR) q++;
  let cf = 0;
  for (let i = idx0; i < kl15.length; i++) {
    const br = kl15[i], bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    if (bts >= endTs) break;
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > entryTs - HOUR) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    if (dir > 0) {
      if (l <= sl) { const xp = Math.min(sl, o) * (1 - slSlip); return { r: Math.max(-100, (xp - ePx) / ePx * 100 + fAcc - rtFee), re: 'SL', exitTs: bts, slFrac }; }
      if (tp > 0 && h >= tp) return { r: tpFrac * 100 + fAcc - rtFee, re: 'TP', exitTs: bts, slFrac };
    } else {
      if (h >= sl) { const xp = Math.max(sl, o) * (1 + slSlip); return { r: Math.max(-100, (ePx - xp) / ePx * 100 + fAcc - rtFee), re: 'SL', exitTs: bts, slFrac }; }
      if (tp > 0 && l <= tp) return { r: tpFrac * 100 + fAcc - rtFee, re: 'TP', exitTs: bts, slFrac };
    }
    const isHourClose = (bts % HOUR) === 45 * 60_000;
    const hrTs = Math.floor(bts / HOUR) * HOUR;
    const ageH = Math.floor((hrTs - (entryTs - HOUR)) / HOUR);
    const curR = dir > 0 ? (c - ePx) / ePx * 100 : (ePx - c) / ePx * 100;
    if (useM5 && dir > 0 && isHourClose && ageH >= 4 && curR < -5) {
      const oiN = +oi[hrTs], oi4 = +oi[hrTs - 4 * HOUR], p4 = pxByTs.get(hrTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && p4 > 0 ? ((oiN / c) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), re: 'M5', exitTs: bts, slFrac };
    }
    if (bts + 15 * 60_000 >= endTs) return { r: Math.max(-100, curR + fAcc - rtFee), re: 'TIME', exitTs: bts, slFrac };
  }
  return null;
}

function sim(evs, { lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 3, heatCap = 0 } = {}) {
  const list = [...evs].sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, sumR = 0, slCnt = 0, m5Cnt = 0;
  let holdFracSum = 0;
  const exTrades = [];
  const fl = (ts) => {
    for (let i = act.length - 1; i >= 0; i--) if (act[i].ex.exitTs <= ts) {
      const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq;
      eq += pnl; if (eq <= 100) eq = Math.max(0, eq);
      if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100);
      const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10);
      daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev));
      if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r);
      if (o.ex.re === 'SL') slCnt++; if (o.ex.re === 'M5') m5Cnt++;
      sumR += o.ex.r; holdFracSum += (o.m / Math.max(10, prev)) * ((o.ex.exitTs - o.ts) / HOUR);
      exTrades.push({ sym: o.sym, ts: o.ts, exitTs: o.ex.exitTs, r: o.ex.r, pnl, qtr: o.qtr });
      n++; open.delete(o.sym); act.splice(i, 1);
    }
  };
  for (const t of list) {
    fl(t.ts); if (eq <= 100 || open.has(t.sym) || act.length >= maxConc) continue;
    while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift();
    if (recent.length >= maxPer12h) continue;
    let m = Math.min(eq * slotFrac, Math.max(0, eq * maxTot - act.reduce((s, o) => s + o.m, 0)));
    if (heatCap > 0) { const h = act.reduce((s, o) => s + o.not * o.ex.slFrac, 0); m = Math.min(m, Math.max(0, (eq * heatCap - h) / (lev * t.ex.slFrac))); }
    if (m < 10) continue;
    const o = { sym: t.sym, ts: t.ts, qtr: t.qtr, ex: t.ex, m, not: m * lev }; open.set(t.sym, o); act.push(o); recent.push(t.ts);
  }
  fl(Infinity);
  const drs = []; for (let d = d0; d <= d1; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  const cagr = ((Math.max(1, eq) / 1000) ** (365 / drs.length) - 1) * 100;
  const qRes = {}; for (const q of QTRS) { const s = exTrades.filter((x) => x.qtr === q); qRes[q] = { n: s.length, avg: s.length ? mean(s.map((x) => x.r)) : 0 }; }
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? sumR / n : 0, eq, cagr, dd, sr: std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0, slCnt, m5Cnt, util: holdFracSum / (DAYS_SPAN * 24) * 100, drs, qRes, exTrades };
}

function exTopN(evs, cfg, nDrop, byRaw = true) {
  const base = sim(evs, cfg);
  const sorted = [...base.exTrades].sort((a, b) => byRaw ? (b.r - a.r) : (b.pnl - a.pnl));
  const drop = new Set(sorted.slice(0, nDrop).map((x) => `${x.sym}:${x.ts}`));
  return sim(evs.filter((e) => !drop.has(`${e.sym}:${e.ts}`)), cfg);
}
function exOct25(evs, cfg) {
  const lo = Date.UTC(2025, 9, 1), hi = Date.UTC(2025, 10, 1);
  return sim(evs.filter((e) => !(e.ts >= lo && e.ts < hi)), cfg);
}
let seed = 170170; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function mcRuin(rs) {
  let d30 = 0, d50 = 0, ruin = 0; const N = rs.length, B = 14, P = 5000;
  for (let p = 0; p < P; p++) {
    let e = 1000, pk = 1000, md = 0;
    for (let kk = 0; kk < Math.ceil(N / B); kk++) {
      const i0 = Math.floor(rnd() * N);
      for (let j = 0; j < B && kk * B + j < N; j++) { e *= Math.max(0.01, 1 + rs[(i0 + j) % N]); if (e > pk) pk = e; const d = (pk - e) / pk; if (d > md) md = d; }
    }
    if (md >= 0.30) d30++; if (md >= 0.50) d50++; if (e <= 100) ruin++;
  }
  return `P30=${(d30 / 50).toFixed(1)}% P50=${(d50 / 50).toFixed(1)}% Ruin=${(ruin / 50).toFixed(1)}%`;
}
function bootPair(ra, rb) { let wE = 0, wS = 0; const N = ra.length, B = 14; for (let p = 0; p < 5000; p++) { let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0; for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { const a = ra[(i0 + j) % N], b = rb[(i0 + j) % N]; ea *= Math.max(0.01, 1 + a); eb *= Math.max(0.01, 1 + b); sa += a; s2a += a * a; sb += b; s2b += b * b; } } if (ea > eb) wE++; if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wS++; } return `P(Eq)=${(wE / 50).toFixed(1)}% P(SR)=${(wS / 50).toFixed(1)}%`; }

const t0 = Date.now();
const sSet = new Set();
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [];
const syms = [...sSet].sort();
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const klArr = [], oi = {}, rt = {};
    for (const [v, mSub] of VAULTS) {
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h);
    }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || Object.keys(oi).length < 500) return null;
    const kl15 = dedup15m(klArr), ts15Idx = new Map(); for (let j = 0; j < kl15.length; j++) ts15Idx.set(kl15[j][0], j);
    const kl = agg1h(kl15), pxByTs = new Map(); for (let j = 0; j < kl.length; j++) pxByTs.set(+kl[j][0], +kl[j][4]);
    return { sym, kl15, ts15Idx, kl, oi, rt, fl: parseFund(rf), pxByTs };
  }));
  for (const c of ch) if (c) loaded.push(c);
}
const fC = new Map(), tC = new Map();
for (const { kl } of loaded) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const btcCoin = loaded.find((x) => x.sym === 'BTCUSDT'), btcM = new Map((btcCoin?.kl || []).map((r) => [r[0], r[4]]));

const isS1 = (x) => x.dOi24 >= 10 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv >= 15e6;
const isF6 = (x) => x.dOi6 >= 6 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv >= 15e6;
const isUNI = (x) => (x.dOi24 >= 10 || x.dOi6 >= 6) && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv >= 15e6;
const isUNI_L = (x) => (x.dOi24 >= 10 || x.dOi6 >= 6) && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 0 && x.qv >= 10e6;
const isS3 = (x) => x.chg24 <= -20 && x.lW >= 0.35 && x.green && x.fl >= 20 && x.btc24 > -3;
const isPD = (x) => x.chg24 <= -5 && x.dOi24 >= 8 && x.rt0 >= 60 && x.fr >= 1 && x.qv >= 15e6;

const DEFS = [
  ['S1_X2_M5', isS1, 1, 48, 0.20, 0.35, true],
  ['S1_X10', isS1, 1, 24, 0.15, 0, false],
  ['F6_X2_M5', isF6, 1, 48, 0.20, 0.35, true],
  ['UNI_SQZ_X2_M5', isUNI, 1, 48, 0.20, 0.35, true],
  ['UNI_SQZ_X10', isUNI, 1, 24, 0.15, 0, false],
  ['UNI_LOOSE_X2_M5', isUNI_L, 1, 48, 0.20, 0.35, true],
  ['S3_L7_X4', isS3, 1, 48, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65), false],
  ['PD_QV15_24', isPD, -1, 24, 0.15, 0.25, false],
];
const ev1h = DEFS.map(() => []);
const ev15m = DEFS.map(() => []);
const ev5sl = DEFS.map(() => []);
const ev15mParity = DEFS.map(() => ({ ok: 0, flipTpSl: 0, flipSlTp: 0, sumDiff: 0, tot: 0 }));

for (const coin of loaded) {
  const { sym, kl, oi, rt, fl, pxByTs } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
  const lasts = DEFS.map(() => 0); let fi = 0;
  for (let k = 48; k < n - 52; k++) {
    const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const oi0 = +oi[ts], oi6 = +oi[ts - 6 * HOUR], oi24 = +oi[ts - DAY];
    const p6 = pxByTs.get(ts - 6 * HOUR), p24 = pxByTs.get(ts - DAY), rt0 = +rt[ts] || 0;
    const dOi24 = oi0 > 0 && oi24 > 0 && p24 > 0 ? ((oi0 / c) - (oi24 / p24)) / (oi24 / p24) * 100 : NaN;
    const dOi6 = oi0 > 0 && oi6 > 0 && p6 > 0 ? ((oi0 / c) - (oi6 / p6)) / (oi6 / p6) * 100 : NaN;
    const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const qv = qvP[k + 1] - qvP[k + 1 - 24], lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l);
    const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
    const fl_ = flAt(ts), green = c > o, entryTs = +kl[k + 1][0], ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(+kl[j][2] - +kl[j][3], Math.abs(+kl[j][2] - +kl[j - 1][4]), Math.abs(+kl[j][3] - +kl[j - 1][4]));
    const atr = Math.max(0.005, (atrS / 14) / c);
    const x = { dOi24, dOi6, rt0, fr, chg24, qv, lW, green, fl: fl_, btc24, atr };
    for (let i = 0; i < DEFS.length; i++) {
      const [, fn, dir, maxH, slV, tpV, useM5] = DEFS[i];
      if (ts - lasts[i] < 24 * HOUR || !fn(x)) continue;
      const slF = typeof slV === 'function' ? slV(x) : slV;
      const tpF = typeof tpV === 'function' ? tpV(x) : tpV;
      const a = runExit1h(coin, k, fi, ts, ePx, dir, maxH, slF, tpF, useM5, 0.02, 0.40);
      const b = runExit15m(coin, entryTs, ePx, dir, maxH, slF, tpF, useM5, 0.02, 0.40);
      const t5 = runExit1h(coin, k, fi, ts, ePx, dir, maxH, slF, tpF, useM5, 0.05, 0.60);
      if (a) {
        lasts[i] = ts;
        ev1h[i].push({ sym, ts, qtr: qtrOf(ts), ex: a });
        if (t5) ev5sl[i].push({ sym, ts, qtr: qtrOf(ts), ex: t5 });
        if (b) {
          ev15m[i].push({ sym, ts, qtr: qtrOf(ts), ex: b });
          const st = ev15mParity[i]; st.tot++; st.sumDiff += (b.r - a.r);
          if (a.re === b.re) st.ok++;
          if (a.re === 'TP' && b.re === 'SL') st.flipTpSl++;
          if (a.re === 'SL' && b.re === 'TP') st.flipSlTp++;
        }
      }
    }
  }
}

console.log(`Loaded ${loaded.length} coins (${((Date.now() - t0) / 1000).toFixed(1)}s)\n`);
console.log('=== PART 1: EXACT 15m INTRABAR PARITY & EX-T10 (BY RAW% vs BY $PNL vs EX-OCT25!) ===');
const res1h = [];
for (let i = 0; i < DEFS.length; i++) {
  const nm = DEFS[i][0], r = sim(ev1h[i]), r15 = sim(ev15m[i]), rt5 = sim(ev5sl[i]);
  const eRaw = exTopN(ev1h[i], {}, 10, true), ePnl = exTopN(ev1h[i], {}, 10, false), eOct = exOct25(ev1h[i], {});
  const p = ev15mParity[i];
  const qs = QTRS.map((q) => `${r.qRes[q].avg >= 0 ? '+' : ''}${r.qRes[q].avg.toFixed(1)}(${r.qRes[q].n})`).join(' ');
  console.log(`  ${nm.padEnd(16)} | n=${String(r.n).padStart(3)} (${(r.n / DAYS_SPAN).toFixed(2)}/d) WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} avg:${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2)}% SL:${r.slCnt} M5:${r.m5Cnt} | $1h:${Math.round(r.eq)} DD:${r.dd.toFixed(1)}% SR:${r.sr.toFixed(2)}`);
  console.log(`     15mPARITY: match=${p.ok}/${p.tot} TP→SL=${p.flipTpSl} SL→TP=${p.flipSlTp} avgDiff=${(p.sumDiff / Math.max(1, p.tot)).toFixed(2)}% | $15m:${Math.round(r15.eq)} SR:${r15.sr.toFixed(2)}`);
  console.log(`     EX10(raw%):$${Math.round(eRaw.eq)}/SR${eRaw.sr.toFixed(2)} | EX10($pnl):$${Math.round(ePnl.eq)}/SR${ePnl.sr.toFixed(2)} | EX-OCT25:$${Math.round(eOct.eq)}/SR${eOct.sr.toFixed(2)} | TORT(5%SL+0.60%):$${Math.round(rt5.eq)} PF:${rt5.pf.toFixed(2)} SR:${rt5.sr.toFixed(2)}`);
  console.log(`     Qs: ${qs}`);
  res1h.push(r);
}

// Inspect exact reason for phase166 EX10=$1383 vs phase168=$2860 (drop top 10 by entry_r from raw S1 list?!)
const rawTop10 = [...ev1h[0]].sort((a, b) => b.ex.r - a.ex.r).slice(0, 10);
const s1Base = res1h[0];
const s1ExTop10RawPrint = rawTop10.map((x) => `${x.sym}:${x.ex.r.toFixed(1)}%`).join(', ');
console.log(`\n  DIAG S1 Top 10 raw r%: ${s1ExTop10RawPrint}`);
const s1BaseSortedPnl = [...s1Base.exTrades].sort((a, b) => b.pnl - a.pnl).slice(0, 5).map((x) => `${x.sym}:$${Math.round(x.pnl)}(${x.r.toFixed(1)}%)`).join(', ');
console.log(`  DIAG S1 Top 5 $PnL: ${s1BaseSortedPnl}`);
const s1Ex10AllR = [...s1Base.exTrades].sort((a, b) => b.r - a.r).slice(10);
let eqX = 1000; for (const x of s1Ex10AllR) eqX *= (1 + 0.16 * (x.r / 100));
console.log(`  DIAG S1 simple comp w/o top10 r%: $${Math.round(eqX)} (vs phase166 $1,383 -> check if phase166 filtered by 10%?)`);

console.log('\n=== PART 2: 5Y WEEKLY BLIND TEST OF PD (1d / 2d / 7d!) ON 150 COINS (2022–2024 vs 2025–2026) ===');
const wDir = path.join(CACHE, 'frontier_data/metrics_5y_weekly');
const pDir = path.join(CACHE, 'frontier_data/all697_perp_1d');
const wFiles = (await fs.readdir(wDir)).filter((f) => f.endsWith('.json'));
const bins = { 'PD_1d_BLIND22_24': [], 'PD_2d_BLIND22_24': [], 'PD_7d_BLIND22_24': [], 'PD_STRICT_1d_BLIND': [], 'PD_1d_H25_26': [], 'CTRL_1d_BLIND': [] };
for (const f of wFiles) {
  const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) continue;
  const rows = await readJson(path.join(wDir, f));
  const kl = await readJson(path.join(pDir, `${sym}.json`));
  const rf = await readJson(path.join(FDIR, `${sym}.json`));
  if (!Array.isArray(rows) || !Array.isArray(kl) || !Array.isArray(rf)) continue;
  const dm = new Map(kl.map((r) => [new Date(+r[0]).toISOString().slice(0, 10), +r[4]]));
  const fl = parseFund(rf);
  for (let i = 1; i < rows.length; i++) {
    const [dStr, , , gLS, oiUsd] = rows[i], [dPrev, , , , oiPrev] = rows[i - 1];
    const tNow = Date.parse(dStr + 'T00:00:00Z');
    const pNow = dm.get(dStr), pPrev = dm.get(dPrev);
    const p1 = dm.get(new Date(tNow + DAY).toISOString().slice(0, 10));
    const p2 = dm.get(new Date(tNow + 2 * DAY).toISOString().slice(0, 10));
    const p7 = dm.get(new Date(tNow + 7 * DAY).toISOString().slice(0, 10));
    if (!(pNow > 0 && pPrev > 0 && p1 > 0 && +oiUsd > 0 && +oiPrev > 0 && +gLS > 0)) continue;
    const chgW = (pNow - pPrev) / pPrev * 100, dOiCnsW = ((+oiUsd / pNow) - (+oiPrev / pPrev)) / (+oiPrev / pPrev) * 100;
    const retPct = (+gLS / (1 + +gLS)) * 100;
    let fS = 0, fC_ = 0; for (const e of fl) if (e.t >= tNow - 7 * DAY && e.t <= tNow) { fS += e.r; fC_++; }
    const fBps = fC_ ? (fS / fC_) * 10000 : 0;
    const s1d = (pNow - p1) / pNow * 100 - 0.40;
    const s2d = p2 > 0 ? (pNow - p2) / pNow * 100 - 0.40 : NaN;
    const s7d = p7 > 0 ? (pNow - p7) / pNow * 100 - 0.40 : NaN;
    if (tNow < Date.UTC(2025, 0, 1)) bins.CTRL_1d_BLIND.push(s1d);
    if (chgW <= -5 && dOiCnsW >= 8 && retPct >= 60 && fBps >= 1) {
      if (tNow < Date.UTC(2025, 0, 1)) {
        bins.PD_1d_BLIND22_24.push(s1d);
        if (Number.isFinite(s2d)) bins.PD_2d_BLIND22_24.push(s2d);
        if (Number.isFinite(s7d)) bins.PD_7d_BLIND22_24.push(s7d);
        if (chgW <= -10 && retPct >= 65) bins.PD_STRICT_1d_BLIND.push(s1d);
      } else bins.PD_1d_H25_26.push(s1d);
    }
  }
}
for (const [k, a] of Object.entries(bins)) {
  const wr = a.length ? a.filter((x) => x > 0).length / a.length * 100 : 0;
  console.log(`  ${k.padEnd(20)} | n=${String(a.length).padStart(5)} avg=${(mean(a) >= 0 ? '+' : '') + mean(a).toFixed(2)}% WR=${wr.toFixed(1)}%`);
}

console.log('\n=== PART 3: UPGRADED CLEAN PORTFOLIO (S1∪F6 + S3 vs S1 + S3 vs OLD TRIO) & 5k MC ===');
const blend = (arr, ws) => arr[0].map((_, i) => arr.reduce((s, r, j) => s + r[i] * ws[j], 0));
function showD(nm, drs) {
  let e = 1000, pk = 1000, dd = 0; for (const r of drs) { e *= Math.max(0.01, 1 + r); if (e > pk) pk = e; dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 1000) ** (365 / drs.length) - 1) * 100, sr = std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0;
  console.log(`  ${nm.padEnd(36)} | $${String(Math.round(e)).padStart(7)} (${cagr.toFixed(0).padStart(4)}%) DD:${dd.toFixed(1).padStart(5)}% SR:${sr.toFixed(2)} | ${mcRuin(drs)}`);
  return drs;
}
const c8 = { lev: 2, slotFrac: 0.08, maxTot: 0.64 };
const c15 = { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 };
const c15_3 = { lev: 3, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.30 };
const c20_3 = { lev: 3, slotFrac: 0.20, maxTot: 0.95, heatCap: 0.35 };
const uS1 = sim(ev1h[0], c8), uU = sim(ev1h[3], c8), uUL = sim(ev1h[5], c8), uS3 = sim(ev1h[6], c8), uU10 = sim(ev1h[4], c8);
const bS1S3 = showD('50/50 S1+S3 (8% 2x)', blend([uS1.drs, uS3.drs], [0.5, 0.5]));
const bUS3 = showD('60/40 UNI_SQZ+S3 (8% 2x)', blend([uU.drs, uS3.drs], [0.6, 0.4]));
const bUL = showD('60/40 UNI_LOOSE+S3 (8% 2x)', blend([uUL.drs, uS3.drs], [0.6, 0.4]));
const bTrio = showD('UPG TRIO 35/30/35 UNI/U10/S3 (8%2x)', blend([uU.drs, uU10.drs, uS3.drs], [0.35, 0.30, 0.35]));
console.log(`  Boot 60/40 UNI_SQZ+S3 vs S1+S3:      ${bootPair(bUS3, bS1S3)}`);
console.log(`  Boot 60/40 UNI_LOOSE+S3 vs S1+S3:    ${bootPair(bUL, bS1S3)}`);
console.log(`  Boot UPG_TRIO vs S1+S3:              ${bootPair(bTrio, bS1S3)}`);
console.log('  --- Higher Utilization (Same Exact Trades, Less Idle Cash) ---');
const uU15 = sim(ev1h[3], c15), uS315 = sim(ev1h[6], c15), uU10_15 = sim(ev1h[4], c15);
showD('UNI_SQZ ALONE (15% 2x H25)', uU15.drs);
showD('60/40 UNI_SQZ+S3 (15% 2x H25)', blend([uU15.drs, uS315.drs], [0.6, 0.4]));
const uU15_3 = sim(ev1h[3], c15_3), uS315_3 = sim(ev1h[6], c15_3), uU10_15_3 = sim(ev1h[4], c15_3);
showD('UNI_SQZ ALONE (15% 3x H30)', uU15_3.drs);
showD('60/40 UNI_SQZ+S3 (15% 3x H30)', blend([uU15_3.drs, uS315_3.drs], [0.6, 0.4]));
showD('UPG TRIO 35/30/35 (15% 3x H30)', blend([uU15_3.drs, uU10_15_3.drs, uS315_3.drs], [0.35, 0.30, 0.35]));
const uU20_3 = sim(ev1h[3], c20_3), uS320_3 = sim(ev1h[6], c20_3);
showD('60/40 UNI_SQZ+S3 (20% 3x H35)', blend([uU20_3.drs, uS320_3.drs], [0.6, 0.4]));
// 15m parity on the 15% 3x H30 winner!
const pU15_3 = sim(ev15m[3], c15_3), pS315_3 = sim(ev15m[6], c15_3);
showD('60/40 UNI_SQZ+S3 [15m!] (15% 3x H30)', blend([pU15_3.drs, pS315_3.drs], [0.6, 0.4]));
console.log(`  ρ(UNI_SQZ, S3)=${corr(uU.drs, uS3.drs).toFixed(3)} | UNI_SQZ raw=${ev1h[3].length} ex=${uU.n} (${(uU.n / DAYS_SPAN).toFixed(2)}/d) util=${uU.util.toFixed(1)}%`);
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
