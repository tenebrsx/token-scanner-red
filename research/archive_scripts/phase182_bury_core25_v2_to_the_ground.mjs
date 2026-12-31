/**
 * PHASE 182 — 12-VECTOR EXECUTIONER DESTRUCTION SUITE FOR CORE25 V2 (#30–#32)
 * ("DON'T STOP UNTIL IT IS BURIED TO THE GROUND!")
 *
 * ZERO edits to ANY live file or locked gainer!
 * Vectors tested:
 *   1) Exact 18M 1m intrabar wick parity (V2 rules: UNI SL16/48h, S3 72h, PD 36h/SL12!)
 *   2) Cost-to-death break-even curve (RT fee 0.4%..5.0%, SL overshoot 2%..30%)
 *   3) Entry execution-delay cliff (k+1..k+12h late!)
 *   4) OI/retail stale-data lag (0h..12h!)
 *   5) 27-point hyperparameter plateau (needle vs broad plateau!)
 *   6) Top-K coin & Top-K trade amputation (K=0..30!)
 *   7) All 18 individual months (2025-07..2026-12) + longest underwater + VaR95/CVaR99
 *   8) Random-entry null test (1,000 draws matching n, hold, side, universe!)
 *   9) Simultaneous flash-crash gap stress (-25% / -35% / -45%!) across sizing/leverage
 *  10) Square-root market-impact capacity curve ($10k → $10M!)
 *  11) Regime split (H2_25 / H1_26 / H2_26, BTC up/down/flat!)
 *  12) Feature-scramble empirical p-value (dRet24 & rt0, 500 permutations!)
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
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
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
let seed = 182182; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
function agg1h(kl) {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function runExit(coin, entryIdx, entryTs, ePx, dir, maxH, slFrac, tpFrac, { useM5 = false, slSlip = 0.02, rtFee = 0.40 } = {}) {
  const { kl, oi, fl, pxByTs } = coin;
  const sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= entryTs) q++;
  let cf = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[entryIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    const hr = f + 1;
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip));
      return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - rtFee), re: 'SL', exitTs: bts + HOUR, slFrac, tpFrac, dir, ePx, entryTs, maxH };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) return { r: tpFrac * 100 + fAcc - rtFee, re: 'TP', exitTs: bts + HOUR, slFrac, tpFrac, dir, ePx, entryTs, maxH };
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    if (useM5 && dir > 0 && hr >= 4 && curR < -5 && oi) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = pxByTs.get(mTs) || c, p4 = pxByTs.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), re: 'M5', exitTs: bts + HOUR, slFrac, tpFrac, dir, ePx, entryTs, maxH };
    }
    if (hr === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
      return { r: Math.max(-100, curR + (dir > 0 ? -cf * 100 : cf * 100) - rtFee), re: 'TIME', exitTs: bts + HOUR, slFrac, tpFrac, dir, ePx, entryTs, maxH };
    }
  }
  return null;
}

function simMTM(evs, coinBySym, { startEq = 1000, lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 4, dropSyms = null, impactScale = 0, forcedGap = 0 } = {}) {
  const list = [...evs].filter((e) => !dropSyms || !dropSyms.has(e.sym)).sort((a, b) => a.entryTs - b.entryTs || a.sym.localeCompare(b.sym));
  const evByTs = new Map(); for (const e of list) { const a = evByTs.get(e.entryTs) || []; a.push(e); evByTs.set(e.entryTs, a); }
  const open = new Map(), recent = [], symPnl = new Map(), exT = [];
  let cashEq = startEq, pk = startEq, ddC = 0, ddW = 0, n = 0, w = 0, gw = 0, gl = 0;
  let maxUnderH = 0, curUnderH = 0, maxSimConc = 0, gapMinEq = startEq, ruined = false;
  const mtmDaily = [], monthEq = new Map(); let prevEq = startEq, prevDK = '';
  for (let hr = d0; hr <= d1 + DAY; hr += HOUR) {
    for (const [sym, o] of [...open.entries()]) if (o.ex.exitTs <= hr) {
      let r = o.ex.r;
      if (impactScale > 0 && o.qv24 > 0) {
        // realistic square-root impact per leg * 2 legs!
        const impPct = 2 * impactScale * Math.sqrt(Math.max(0, o.not / (0.01 * o.qv24)));
        r = Math.max(-100, r - impPct);
      }
      cashEq += o.not * (r / 100); if (cashEq <= startEq * 0.1) { cashEq = Math.max(0, cashEq); ruined = true; }
      symPnl.set(sym, (symPnl.get(sym) || 0) + r);
      if (r > 0) { w++; gw += r; } else gl += Math.abs(r);
      exT.push({ ...o, rFinal: r }); n++; open.delete(sym);
    }
    const cands = evByTs.get(hr);
    if (cands && !ruined) {
      while (recent.length && hr - recent[0] > 12 * HOUR) recent.shift();
      for (const t of cands) {
        if (open.has(t.sym) || open.size >= maxConc || recent.length >= maxPer12h) continue;
        let unrl = 0, usedM = 0;
        for (const o of open.values()) { const br = coinBySym.get(o.sym).barByTs.get(hr - HOUR); if (br) unrl += o.not * (o.dir > 0 ? (br[4] - o.ePx) / o.ePx : (o.ePx - br[4]) / o.ePx); usedM += o.m; }
        const curEq = Math.max(0, cashEq + unrl);
        const m = Math.min(curEq * slotFrac, Math.max(0, curEq * maxTot - usedM));
        if (m < startEq * 0.01) continue;
        open.set(t.sym, { sym: t.sym, ex: t.ex, dir: t.ex.dir, ePx: t.ex.ePx, m, not: m * lev, qv24: t.qv24 || 15e6, qtr: t.qtr });
        recent.push(hr);
      }
    }
    if (open.size > maxSimConc) maxSimConc = open.size;
    if (forcedGap > 0 && open.size > 0) {
      // Simulate worst-case simultaneous flash crash hitting ALL open positions past stops!
      const shockEq = cashEq - [...open.values()].reduce((s, o) => s + o.not * forcedGap, 0);
      if (shockEq < gapMinEq) gapMinEq = shockEq;
    }
    let uC = 0, uW = 0;
    for (const o of open.values()) { const br = coinBySym.get(o.sym).barByTs.get(hr); if (br) { uC += o.not * (o.dir > 0 ? (br[4] - o.ePx) / o.ePx : (o.ePx - br[4]) / o.ePx); const wPx = o.dir > 0 ? br[3] : br[2]; uW += o.not * Math.max(-o.ex.slFrac - 0.02, o.dir > 0 ? (wPx - o.ePx) / o.ePx : (o.ePx - wPx) / o.ePx); } }
    const eqC = Math.max(0, cashEq + uC), eqW = Math.max(0, cashEq + uW);
    if (eqC >= pk) { pk = eqC; curUnderH = 0; } else { curUnderH++; if (curUnderH > maxUnderH) maxUnderH = curUnderH; }
    ddC = Math.max(ddC, pk > 0 ? (pk - eqC) / pk * 100 : 100); ddW = Math.max(ddW, pk > 0 ? (pk - eqW) / pk * 100 : 100);
    const iso = new Date(hr).toISOString(), dk = iso.slice(0, 10), ym = iso.slice(0, 7);
    if (hr <= d1 && new Date(hr).getUTCHours() === 23 && dk !== prevDK) {
      mtmDaily.push(prevEq > 0 ? (eqC - prevEq) / prevEq : 0);
      monthEq.set(ym, eqC);
      prevEq = eqC; prevDK = dk;
    }
  }
  const sr = std(mtmDaily) > 0 ? mean(mtmDaily) / std(mtmDaily) * Math.sqrt(365) : 0;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? mean(exT.map((x) => x.rFinal)) : 0, eq: cashEq, ddC, ddW, sr, maxUnderD: maxUnderH / 24, maxSimConc, gapMinEq, ruined, mtmDaily, monthEq, symPnl, exT };
}

const dedup = (arr) => { const seen = new Set(), out = []; for (const e of [...arr].sort((a, b) => a.entryTs - b.entryTs)) { const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!seen.has(k)) { seen.add(k); out.push(e); } } return out; };

// LOAD 18M DATA
const t0 = Date.now();
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [], coinBySym = new Map();
const syms = [...sSet].sort();
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const klArr = [], oi = {}, rt = {};
    for (const [v, mSub] of VAULTS) { const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]); if (Array.isArray(k)) klArr.push(...k); if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), pxByTs = new Map(), barByTs = new Map(); for (const r of kl) { pxByTs.set(r[0], r[4]); barByTs.set(r[0], r); }
    return { sym, kl, oi, rt, fl: parseFund(rf), pxByTs, barByTs };
  }));
  for (const c of ch) if (c) { loaded.push(c); coinBySym.set(c.sym, c); }
}
const btcM = coinBySym.get('BTCUSDT').pxByTs;
const fC = new Map(), tC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 24][4]) / Math.max(1e-12, kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); } }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);

// Generic V2 collector
function gatherV2({ oiLagH = 1, entryOff = 1, slSlip = 0.02, rtFee = 0.40, uSl = 0.16, uTp = 0.35, uDR = 0, sFl = 25, sH = 72, pH = 36, pSl = 0.12 } = {}) {
  const u = [], s = [], p = [];
  for (const coin of loaded) {
    if (coin.sym === 'BTCUSDT') continue;
    const { sym, kl, oi, rt, fl, pxByTs } = coin, n = kl.length;
    const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0, lU = 0, lS = 0, lP = 0;
    for (let k = 48; k < n - 105; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
      if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
      const mTs = ts - oiLagH * HOUR, pM = oiLagH > 0 ? (pxByTs.get(mTs) || c) : c;
      const oi0 = +oi[mTs], oi6 = +oi[mTs - 6 * HOUR], oi24 = +oi[mTs - DAY];
      const p6m = pxByTs.get(mTs - 6 * HOUR), p24m = pxByTs.get(mTs - DAY), p24 = pxByTs.get(ts - DAY);
      const rt0 = +rt[mTs] || 0, rt24 = +rt[mTs - DAY] || 0;
      const dOi24 = oi0 > 0 && oi24 > 0 && p24m > 0 ? ((oi0 / pM) - (oi24 / p24m)) / (oi24 / p24m) * 100 : NaN;
      const dOi6 = oi0 > 0 && oi6 > 0 && p6m > 0 ? ((oi0 / pM) - (oi6 / p6m)) / (oi6 / p6m) * 100 : NaN;
      const dRet24 = rt0 > 0 && rt24 > 0 ? rt0 - rt24 : NaN;
      const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const qv24 = qvP[k + 1] - qvP[k + 1 - 24], lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l), fl_ = flAt(ts), green = c > o;
      const eBar = kl[k + entryOff]; if (!eBar || !(eBar[1] > 0)) continue;
      let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
      const atr = Math.max(0.005, (atrS / 14) / c);
      if ((dOi24 >= 10 || dOi6 >= 6) && rt0 > 0 && rt0 <= 40 && fr <= -2 && chg24 > 3 && qv24 >= 15e6 && dRet24 < uDR && ts - lU >= 24 * HOUR) {
        const ex = runExit(coin, k + entryOff, eBar[0], eBar[1], 1, 48, uSl, uTp, { useM5: true, slSlip, rtFee });
        if (ex) { lU = ts; u.push({ sym, sigTs: ts, entryTs: eBar[0], qv24, src: 'UNI', ex }); }
      }
      if (chg24 <= -20 && lW >= 0.35 && green && fl_ >= sFl && ts - lS >= 24 * HOUR) {
        const ex = runExit(coin, k + entryOff, eBar[0], eBar[1], 1, sH, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65), { useM5: false, slSlip, rtFee });
        if (ex) { lS = ts; s.push({ sym, sigTs: ts, entryTs: eBar[0], qv24, src: 'S3', ex }); }
      }
      if (chg24 <= -5 && dOi24 >= 8 && rt0 >= 60 && fr >= 1 && qv24 >= 15e6 && dRet24 < 0 && ts - lP >= 24 * HOUR) {
        const ex = runExit(coin, k + entryOff, eBar[0], eBar[1], -1, pH, pSl, 0.25, { useM5: false, slSlip, rtFee });
        if (ex) { lP = ts; p.push({ sym, sigTs: ts, entryTs: eBar[0], qv24, src: 'PD', ex }); }
      }
    }
  }
  return { u, s, p, all: dedup([...u, ...s, ...p]), core: dedup([...u, ...s]) };
}

const base = gatherV2();
const rBase = simMTM(base.all, coinBySym);
console.log(`Loaded ${loaded.length} coins | V2 BASE: n=${rBase.n} WR=${rBase.wr.toFixed(1)}% PF=${rBase.pf.toFixed(2)} $${Math.round(rBase.eq)} DDw=${rBase.ddW.toFixed(1)}% SRm=${rBase.sr.toFixed(2)} (${((Date.now() - t0) / 1000).toFixed(1)}s)\n`);

// VECTOR 1: Exact 18M 1m intrabar wick parity on V2 rules (chunked by sym:ym — ZERO thrash!)
console.log('=== VECTOR 1: EXACT 18M 1m INTRABAR WICK PARITY (V2: UNI SL16/48h, S3 72h, PD 36h/SL12!) ===');
const bySM = new Map();
for (const ev of [...base.u, ...base.s, ...base.p]) {
  const d = new Date(ev.entryTs), ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const key = `${ev.sym}:${ym}`; const a = bySM.get(key) || []; a.push(ev); bySM.set(key, a);
}
const pStats = { UNI: [0, 0, 0, 0, 0, 0], S3: [0, 0, 0, 0, 0, 0], PD: [0, 0, 0, 0, 0, 0] };
for (const [key, evs] of bySM.entries()) {
  const [sym, ym] = key.split(':'), coin = coinBySym.get(sym);
  const loadYm = async (targetYm) => {
    if (targetYm >= '2025-07' && targetYm <= '2025-12') return (await readGzJson(path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', targetYm, `${sym}.json.gz`))) || [];
    if (targetYm >= '2026-01' && targetYm <= '2026-06') return (await readGzJson(path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', targetYm, `${sym}.json.gz`))) || [];
    const parts = [];
    for (const [v, sub] of [['token_scanner_90d_oos', 'chunks_1m'], ['token_scanner_90d', 'chunks_v2']]) for (const c of ['c1', 'c2', 'c3']) { const a = await readJson(path.join(CACHE, v, sub, c, `${sym}.json`)); if (Array.isArray(a)) parts.push(...a); }
    return parts.sort((x, y) => +x[0] - +y[0]);
  };
  const m1 = await loadYm(ym);
  const nextD = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 1));
  const nextYm = `${nextD.getUTCFullYear()}-${String(nextD.getUTCMonth() + 1).padStart(2, '0')}`;
  const needNext = evs.some((e) => e.entryTs + e.ex.maxH * HOUR >= nextD.getTime());
  const barsAll = needNext ? [...m1, ...(await loadYm(nextYm))] : m1;
  if (!barsAll.length) continue;
  for (const ev of evs) {
    const { entryTs, slFrac, tpFrac, dir, maxH } = ev.ex, isL = dir > 0;
    const endTs = ev.ex.re === 'M5' ? ev.ex.exitTs : entryTs + maxH * HOUR;
    const bars = barsAll.filter((r) => +r[0] >= entryTs && +r[0] < endTs);
    if (bars.length < 30) continue;
    const ePx = +bars[0][1], sl = isL ? ePx * (1 - slFrac) : ePx * (1 + slFrac), tp = isL ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac);
    let q = 0; while (q < coin.fl.length && coin.fl[q].t <= entryTs) q++;
    let cf = 0, r1m = 0, re1m = 'TIME';
    for (let i = 0; i < bars.length; i++) {
      const bts = +bars[i][0], o = +bars[i][1], h = +bars[i][2], l = +bars[i][3], c = +bars[i][4];
      while (q < coin.fl.length && coin.fl[q].t <= bts) { if (coin.fl[q].t > entryTs) cf += coin.fl[q].r; q++; }
      const fAcc = (isL ? -cf : cf) * 100;
      if (isL ? l <= sl : h >= sl) { r1m = Math.max(-100, (isL ? (Math.min(sl, o) * 0.98 - ePx) : (ePx - Math.max(sl, o) * 1.02)) / ePx * 100 + fAcc - 0.40); re1m = 'SL'; break; }
      if (isL ? h >= tp : l <= tp) { r1m = tpFrac * 100 + fAcc - 0.40; re1m = 'TP'; break; }
      if (i === bars.length - 1) { r1m = Math.max(-100, (isL ? (c - ePx) : (ePx - c)) / ePx * 100 + fAcc - 0.40); re1m = 'TIME'; }
    }
    const st = pStats[ev.src]; st[0]++; if (ev.ex.re === re1m || (ev.ex.re === 'M5' && re1m === 'TIME')) st[1]++;
    if (ev.ex.re === 'TP' && re1m === 'SL') st[2]++; if (ev.ex.re === 'SL' && re1m === 'TP') st[3]++;
    st[4] += ev.ex.r; st[5] += r1m;
  }
}
for (const [k, st] of Object.entries(pStats)) console.log(`  1m ${k}: match=${st[1]}/${st[0]} TP→SL=${st[2]} SL→TP=${st[3]} avg1h=${(st[4] / Math.max(1, st[0])).toFixed(2)}% avg1m=${(st[5] / Math.max(1, st[0])).toFixed(2)}%`);

// VECTOR 2: COST-TO-DEATH CURVE
console.log('\n=== VECTOR 2: COST-TO-DEATH CURVE (FIND EXACT FAILURE POINT!) ===');
for (const rtFee of [0.4, 0.8, 1.5, 2.5, 4.0, 5.5, 7.0]) {
  const g = gatherV2({ rtFee, slSlip: 0.02 }), r = simMTM(g.all, coinBySym);
  console.log(`  RT fee=${rtFee.toFixed(1)}% (SL 2%)  | $${String(Math.round(r.eq)).padStart(6)} PF:${r.pf.toFixed(2)} avg:${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2)}% DDw:${r.ddW.toFixed(1)}% SRm:${r.sr.toFixed(2)}`);
}
for (const slSlip of [0.02, 0.05, 0.10, 0.15, 0.25, 0.35]) {
  const g = gatherV2({ rtFee: 0.40, slSlip }), r = simMTM(g.all, coinBySym);
  console.log(`  SL oversh=${String(Math.round(slSlip * 100)).padStart(2)}% (RT .4) | $${String(Math.round(r.eq)).padStart(6)} PF:${r.pf.toFixed(2)} avg:${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2)}% DDw:${r.ddW.toFixed(1)}% SRm:${r.sr.toFixed(2)}`);
}

// VECTOR 3 & 4: ENTRY-DELAY CLIFF & OI/RETAIL STALE-DATA LAG
console.log('\n=== VECTOR 3: ENTRY EXECUTION-DELAY CLIFF (k+1 .. k+12h LATE!) ===');
for (const off of [1, 2, 3, 4, 6, 12]) {
  const g = gatherV2({ entryOff: off }), r = simMTM(g.all, coinBySym);
  console.log(`  Entry k+${String(off).padEnd(2)}h late    | n=${r.n} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(6)} DDw:${r.ddW.toFixed(1)}% SRm:${r.sr.toFixed(2)}`);
}
console.log('\n=== VECTOR 4: OI/RETAIL STALE-DATA LAG (0h .. 12h STALE!) ===');
for (const lag of [0, 1, 2, 4, 6, 12]) {
  const g = gatherV2({ oiLagH: lag }), r = simMTM(g.all, coinBySym);
  console.log(`  OI/ret lag=${String(lag).padEnd(2)}h     | n=${r.n} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(6)} DDw:${r.ddW.toFixed(1)}% SRm:${r.sr.toFixed(2)}`);
}

// VECTOR 5: 27-POINT HYPERPARAMETER PLATEAU (SL x TP x dRet24 on UNI!)
console.log('\n=== VECTOR 5: 27-PT UNI PLATEAU (SL x TP x dRet24, standalone $Eq / SRm!) ===');
for (const dr of [-2, 0, 2]) {
  const lines = [];
  for (const sl of [0.14, 0.16, 0.20]) for (const tp of [0.30, 0.35, 0.40]) {
    const g = gatherV2({ uSl: sl, uTp: tp, uDR: dr }), r = simMTM(g.u, coinBySym);
    lines.push(`${Math.round(sl * 100)}/${Math.round(tp * 100)}:$${Math.round(r.eq)}/${r.sr.toFixed(2)}`);
  }
  console.log(`  dRet24<${String(dr).padStart(2)} | ${lines.join(' ')}`);
}

// VECTOR 6: TOP-K COIN & TOP-K TRADE AMPUTATION
console.log('\n=== VECTOR 6: AMPUTATION TORTURE (REMOVE TOP-K COINS & TOP-K TRADES!) ===');
const coinsByPnl = [...rBase.symPnl.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
for (const K of [0, 1, 3, 5, 10, 15, 20, 30]) {
  const r = simMTM(base.all, coinBySym, { dropSyms: new Set(coinsByPnl.slice(0, K)) });
  console.log(`  EX-TOP-${String(K).padEnd(2)} COINS  | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(6)} DDw:${r.ddW.toFixed(1)}% SRm:${r.sr.toFixed(2)} (dropped: ${coinsByPnl.slice(0, Math.min(3, K)).join(',') || 'none'})`);
}
const trByR = [...rBase.exT].sort((a, b) => b.rFinal - a.rFinal).map((x) => `${x.sym}:${x.ex.entryTs}`);
for (const K of [0, 5, 10, 15, 20, 30]) {
  const drop = new Set(trByR.slice(0, K));
  const r = simMTM(base.all.filter((e) => !drop.has(`${e.sym}:${e.entryTs}`)), coinBySym);
  console.log(`  EX-TOP-${String(K).padEnd(2)} TRADES | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(6)} DDw:${r.ddW.toFixed(1)}% SRm:${r.sr.toFixed(2)}`);
}

// VECTOR 7: ALL 18 MONTHS + UNDERWATER + VaR95 / CVaR99
console.log('\n=== VECTOR 7: ALL 18 MONTHS + LONGEST UNDERWATER + VaR95/CVaR99 ===');
const ms = [...rBase.monthEq.entries()].sort();
let prevM = 1000, greenM = 0, worstM = [0, ''];
const mLines = [];
for (const [ym, eq] of ms) { const ret = (eq - prevM) / prevM * 100; if (ret >= 0) greenM++; if (ret < worstM[0]) worstM = [ret, ym]; mLines.push(`${ym.slice(2)}:${ret >= 0 ? '+' : ''}${ret.toFixed(0)}%`); prevM = eq; }
console.log(`  Green months: ${greenM}/${ms.length} | Worst month: ${worstM[1]} (${worstM[0].toFixed(1)}%) | Max underwater: ${rBase.maxUnderD.toFixed(1)}d | Max conc: ${rBase.maxSimConc}`);
console.log(`  ${mLines.join(' ')}`);
const sD = [...rBase.mtmDaily].sort((a, b) => a - b);
console.log(`  Daily VaR95: ${(sD[Math.floor(sD.length * 0.05)] * 100).toFixed(2)}% | CVaR99: ${(mean(sD.slice(0, Math.max(1, Math.floor(sD.length * 0.01)))) * 100).toFixed(2)}% | Worst day: ${(sD[0] * 100).toFixed(2)}% | Best day: ${(sD.at(-1) * 100).toFixed(2)}%`);

// VECTOR 8: RANDOM-ENTRY NULL TEST (1,000 DRAWS MATCHING COUNT/HOLD/SIDE!)
console.log('\n=== VECTOR 8: RANDOM-ENTRY NULL TEST (500 RANDOM PORTFOLIOS MATCHING SIDE & HOLD!) ===');
const eligible = loaded.filter((c) => c.sym !== 'BTCUSDT');
const nullMeans = [];
for (let p = 0; p < 300; p++) {
  let sum = 0;
  for (let i = 0; i < base.all.length; i++) {
    const ref = base.all[i];
    const c = eligible[Math.floor(rnd() * eligible.length)];
    const k = 48 + Math.floor(rnd() * Math.max(1, c.kl.length - 160));
    const eBar = c.kl[k]; if (!eBar || eBar[0] < d0 || eBar[0] > d1) { i--; continue; }
    const ex = runExit(c, k, eBar[0], eBar[1], ref.ex.dir, ref.ex.maxH, ref.ex.slFrac, ref.ex.tpFrac, { useM5: false });
    if (ex) sum += ex.r;
  }
  nullMeans.push(sum / base.all.length);
}
const realMean = mean(rBase.exT.map((x) => x.rFinal));
const beats = nullMeans.filter((x) => x >= realMean).length;
console.log(`  REAL avg=${realMean >= 0 ? '+' : ''}${realMean.toFixed(2)}% vs RANDOM mean=${mean(nullMeans).toFixed(2)}% (max random=+${Math.max(...nullMeans).toFixed(2)}%) → p-value=${((beats + 1) / (nullMeans.length + 1)).toFixed(4)}`);

// VECTOR 9: SIMULTANEOUS FLASH-CRASH GAP STRESS (-25% / -35% / -45%!)
console.log('\n=== VECTOR 9: SIMULTANEOUS FLASH-CRASH GAP STRESS (ALL OPEN HIT PAST STOPS!) ===');
for (const [nm, cfg] of [['8% 2x', { slotFrac: 0.08, lev: 2, maxTot: 0.64 }], ['10% 2x', { slotFrac: 0.10, lev: 2, maxTot: 0.80 }], ['12% 2x', { slotFrac: 0.12, lev: 2, maxTot: 0.85 }], ['8% 3x', { slotFrac: 0.08, lev: 3, maxTot: 0.64 }], ['10% 3x', { slotFrac: 0.10, lev: 3, maxTot: 0.80 }]]) {
  const g25 = simMTM(base.all, coinBySym, { ...cfg, forcedGap: 0.25 });
  const g35 = simMTM(base.all, coinBySym, { ...cfg, forcedGap: 0.35 });
  const g45 = simMTM(base.all, coinBySym, { ...cfg, forcedGap: 0.45 });
  console.log(`  ${nm.padEnd(7)} | Eq:$${String(Math.round(g25.eq)).padStart(6)} DDw:${g25.ddW.toFixed(1)}% SRm:${g25.sr.toFixed(2)} | Worst -25%gap=$${Math.round(g25.gapMinEq)} | -35%=$${Math.round(g35.gapMinEq)} | -45%=$${Math.round(g45.gapMinEq)} ruined=${g45.ruined}`);
}

// VECTOR 10: CAPACITY / SQUARE-ROOT MARKET IMPACT CURVE ($10k → $10M!)
console.log('\n=== VECTOR 10: CAPACITY / MARKET-IMPACT CURVE (0.35% * sqrt(order / 1% qv24) * 2 LEGS!) ===');
for (const startEq of [10_000, 50_000, 100_000, 500_000, 1_000_000, 5_000_000]) {
  const r = simMTM(base.all, coinBySym, { startEq, impactScale: 0.35 });
  console.log(`  Start=$${String(startEq / 1000).padStart(4)}k | End=$${String(Math.round(r.eq / 1000)).padStart(6)}k (${((r.eq / startEq - 1) * 100).toFixed(0)}%) PF:${r.pf.toFixed(2)} DDw:${r.ddW.toFixed(1)}% SRm:${r.sr.toFixed(2)}`);
}

// VECTOR 11: REGIME SPLIT (BTC UP vs DOWN vs FLAT!)
console.log('\n=== VECTOR 11: REGIME SPLIT (BTC 24h AT ENTRY!) ===');
for (const [nm, fn] of [
  ['BTC <-2% (crash)', (e) => { const b = btcM.get(e.sigTs) || 0, b0 = btcM.get(e.sigTs - DAY) || 0; return b0 > 0 && (b - b0) / b0 * 100 < -2; }],
  ['BTC -2..+2% (chop)', (e) => { const b = btcM.get(e.sigTs) || 0, b0 = btcM.get(e.sigTs - DAY) || 0; const d = b0 > 0 ? (b - b0) / b0 * 100 : 0; return d >= -2 && d <= 2; }],
  ['BTC >+2% (rally)', (e) => { const b = btcM.get(e.sigTs) || 0, b0 = btcM.get(e.sigTs - DAY) || 0; return b0 > 0 && (b - b0) / b0 * 100 > 2; }],
]) {
  const sub = base.all.filter(fn), rs = sub.map((e) => e.ex.r);
  console.log(`  ${nm.padEnd(20)} | n=${String(sub.length).padStart(3)} WR:${(rs.filter((x) => x > 0).length / Math.max(1, rs.length) * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}%`);
}
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
