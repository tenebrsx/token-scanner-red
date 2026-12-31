/**
 * PHASE 172 — BRUTAL CRACK-FIX AUDIT (C-01, C-02, C-03, C-04, C-05, C-08, C-09)
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
 * Tests every single crack exposed in docs/CRACK_REGISTER.md:
 *   C-01: Fix silent BTCUSDT drop (btcCoin was undefined in phase163-171!)
 *   C-02: True hourly MTM Drawdown (close MTM + worst-wick MTM + daily MTM returns!)
 *   C-03: Fix funding boundary leak (fl.t > entryTs, NOT fl.t > ts!) + price vs funding split
 *   C-04: OI/retail 1h lag & k+2 entry delay torture (catches any hidden 1h lookahead!)
 *   C-05: True SINGLE shared-margin wallet (no daily-blended double-betting!)
 *   C-08: Exact 18M 1m intrabar wick parity across ALL 4 vaults (chunks_1m/*.gz + chunks_v2!)
 *   C-09: Exact Bailey-López de Prado DSR & MinTRL (N_trials = 50 / 150 / 300 / 500)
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
const QTRS = ['H2_25', 'H1_26', 'Q3_26', 'Q4_26'];
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const DAYS_SPAN = Math.round((d1 - d0) / DAY) + 1;
const qtrOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : ts < Date.UTC(2026, 9, 1) ? 'Q3_26' : 'Q4_26');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? mean(a.map((x) => ((x - m) / s) ** 3)) : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? mean(a.map((x) => ((x - m) / s) ** 4)) : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const corr = (a, b) => {
  const ma = mean(a), mb = mean(b); let n = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; n += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? n / Math.sqrt(da * db) : 0;
};
// Standard normal CDF (Abramowitz & Stegun)
function normCdf(x) {
  const sign = x < 0 ? -1 : 1; x = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}
function dsr(dailyRets, nTrials) {
  const T = dailyRets.length; if (T < 30) return { psr0: 0, dsr: 0, minTrlY: 99 };
  const srD = std(dailyRets) > 0 ? mean(dailyRets) / std(dailyRets) : 0;
  const g3 = skew(dailyRets), g4 = kurt(dailyRets);
  const srStd = Math.sqrt(Math.max(1e-12, (1 - g3 * srD + ((g4 - 1) / 4) * srD * srD) / (T - 1)));
  // Euler-Mascheroni approximation for max of N standard normals
  const euler = 0.5772156649;
  const inv = (p) => { // rational approx
    const a = Math.log(1 / (p * p)); const t = Math.sqrt(a);
    return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t);
  };
  const z1 = inv(1 / Math.max(2, nTrials)), z2 = inv(1 / (Math.max(2, nTrials) * Math.E));
  const srStarD = Math.sqrt(1 / T) * ((1 - euler) * z1 + euler * z2); // under null var=1/T
  const psr0 = normCdf(srD / srStd);
  const dsrP = normCdf((srD - srStarD) / srStd);
  const minTrlD = srD > 0 ? 1 + (1 - g3 * srD + ((g4 - 1) / 4) * srD * srD) * (1.64485 / srD) ** 2 : 99999;
  return { psr0: psr0 * 100, dsr: dsrP * 100, minTrlY: minTrlD / 365, srAnn: srD * Math.sqrt(365), srStarAnn: srStarD * Math.sqrt(365), g3, g4 };
}

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { const buf = await fs.readFile(fp); return JSON.parse(zlib.gunzipSync(buf).toString('utf8')); } catch { return null; } }
function agg1h(kl) {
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
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}

// Hourly exit simulator with strict funding boundary flag & M5 OI-lag flag
function runExit1h(coin, entryIdx, sigTs, entryTs, ePx, dir, maxH, slFrac, tpFrac, {
  useM5 = false, strictFund = true, m5Lag1h = false, slSlip = 0.02, rtFee = 0.40,
} = {}) {
  const { kl, oi, fl, pxByTs } = coin;
  const sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  const fundFloor = strictFund ? entryTs : sigTs;
  let q = 0; while (q < fl.length && fl[q].t <= fundFloor) q++;
  let cf = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[entryIdx + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > fundFloor) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    if (dir > 0) {
      if (l <= sl) {
        const xp = Math.min(sl, o) * (1 - slSlip);
        const pxR = (xp - ePx) / ePx * 100;
        return { r: Math.max(-100, pxR + fAcc - rtFee), pxR, fAcc, re: 'SL', exitTs: bts + HOUR, exitBarTs: bts, slFrac, tpFrac, entryIdx, entryTs, ePx, dir };
      }
      if (tp > 0 && h >= tp) {
        const pxR = tpFrac * 100;
        return { r: pxR + fAcc - rtFee, pxR, fAcc, re: 'TP', exitTs: bts + HOUR, exitBarTs: bts, slFrac, tpFrac, entryIdx, entryTs, ePx, dir };
      }
    } else {
      if (h >= sl) {
        const xp = Math.max(sl, o) * (1 + slSlip);
        const pxR = (ePx - xp) / ePx * 100;
        return { r: Math.max(-100, pxR + fAcc - rtFee), pxR, fAcc, re: 'SL', exitTs: bts + HOUR, exitBarTs: bts, slFrac, tpFrac, entryIdx, entryTs, ePx, dir };
      }
      if (tp > 0 && l <= tp) {
        const pxR = tpFrac * 100;
        return { r: pxR + fAcc - rtFee, pxR, fAcc, re: 'TP', exitTs: bts + HOUR, exitBarTs: bts, slFrac, tpFrac, entryIdx, entryTs, ePx, dir };
      }
    }
    const curR = dir > 0 ? (c - ePx) / ePx * 100 : (ePx - c) / ePx * 100;
    if (useM5 && dir > 0 && f + 1 >= 4 && curR < -5) {
      const mTs = m5Lag1h ? bts - HOUR : bts;
      const oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
      const pN = m5Lag1h ? (pxByTs.get(mTs) || c) : c;
      const p4 = pxByTs.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), pxR: curR, fAcc, re: 'M5', exitTs: bts + HOUR, exitBarTs: bts, slFrac, tpFrac, entryIdx, entryTs, ePx, dir };
    }
    if (f + 1 === maxH) {
      // also collect any funding settling exactly at bts + HOUR if closing at end of bar
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > fundFloor) cf += fl[q].r; q++; }
      const fEnd = dir > 0 ? -cf * 100 : cf * 100;
      return { r: Math.max(-100, curR + fEnd - rtFee), pxR: curR, fAcc: fEnd, re: 'TIME', exitTs: bts + HOUR, exitBarTs: bts, slFrac, tpFrac, entryIdx, entryTs, ePx, dir };
    }
  }
  return null;
}

// TRUE HOURLY MARK-TO-MARKET PORTFOLIO SIMULATOR (C-02 + C-05!)
function simMTM(evs, coinBySym, { lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 3, heatCap = 0, useMtm = true } = {}) {
  const list = [...evs].sort((a, b) => a.entryTs - b.entryTs || a.sym.localeCompare(b.sym));
  const evByTs = new Map();
  for (const e of list) { const arr = evByTs.get(e.entryTs) || []; arr.push(e); evByTs.set(e.entryTs, arr); }
  const open = new Map(), recent = [];
  let cashEq = 1000, pkExit = 1000, ddExit = 0;
  let pkMtm = 1000, ddMtmClose = 0, ddMtmWick = 0;
  let n = 0, w = 0, gw = 0, gl = 0, sumR = 0, sumPx = 0, sumF = 0, slCnt = 0, m5Cnt = 0, liqRisk = 0;
  const mtmDaily = [], exitDailyMap = new Map();
  let prevDayEq = 1000, prevDayKey = '';

  for (let hr = d0; hr <= d1 + DAY; hr += HOUR) {
    // 1) Settle exits completing at `hr`
    for (const [sym, o] of [...open.entries()]) {
      if (o.ex.exitTs <= hr) {
        const pnl = o.not * (o.ex.r / 100);
        cashEq += pnl;
        if (cashEq <= 100) cashEq = Math.max(0, cashEq);
        if (cashEq > pkExit) pkExit = cashEq;
        ddExit = Math.max(ddExit, pkExit > 0 ? (pkExit - cashEq) / pkExit * 100 : 100);
        const dk = new Date(hr).toISOString().slice(0, 10);
        exitDailyMap.set(dk, (exitDailyMap.get(dk) || 0) + pnl / Math.max(10, cashEq - pnl));
        if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r);
        if (o.ex.re === 'SL') slCnt++; if (o.ex.re === 'M5') m5Cnt++;
        sumR += o.ex.r; sumPx += o.ex.pxR; sumF += o.ex.fAcc;
        n++; open.delete(sym);
      }
    }
    // 2) Open new signals at `hr`
    const cands = evByTs.get(hr);
    if (cands && cashEq > 100) {
      while (recent.length && hr - recent[0] > 12 * HOUR) recent.shift();
      for (const t of cands) {
        if (open.has(t.sym) || open.size >= maxConc || recent.length >= maxPer12h) continue;
        // compute current unrealized MTM eq for honest sizing
        let unrl = 0;
        for (const o of open.values()) { const br = coinBySym.get(o.sym).barByTs.get(hr - HOUR); if (br) { const u = o.dir > 0 ? (br[4] - o.ePx) / o.ePx : (o.ePx - br[4]) / o.ePx; unrl += o.not * u; } }
        const curEq = Math.max(0, cashEq + unrl);
        let usedM = 0, curHeat = 0;
        for (const o of open.values()) { usedM += o.m; curHeat += o.not * o.ex.slFrac; }
        let m = Math.min(curEq * slotFrac, Math.max(0, curEq * maxTot - usedM));
        if (heatCap > 0) m = Math.min(m, Math.max(0, (curEq * heatCap - curHeat) / (lev * t.ex.slFrac)));
        if (m < 10) continue;
        open.set(t.sym, { sym: t.sym, ex: t.ex, dir: t.ex.dir, ePx: t.ex.ePx, m, not: m * lev });
        recent.push(hr);
      }
    }
    // 3) Hourly Mark-to-Market equity (close AND worst intra-hour wick!)
    let unrlClose = 0, unrlWick = 0;
    for (const o of open.values()) {
      const br = coinBySym.get(o.sym).barByTs.get(hr);
      if (br) {
        const uC = o.dir > 0 ? (br[4] - o.ePx) / o.ePx : (o.ePx - br[4]) / o.ePx;
        const wPx = o.dir > 0 ? br[3] : br[2];
        const uW = o.dir > 0 ? (wPx - o.ePx) / o.ePx : (o.ePx - wPx) / o.ePx;
        const wCap = Math.max(-o.ex.slFrac - 0.02, uW);
        unrlClose += o.not * uC;
        unrlWick += o.not * wCap;
      }
    }
    const eqC = Math.max(0, cashEq + unrlClose);
    const eqW = Math.max(0, cashEq + unrlWick);
    if (eqW <= 100) liqRisk++;
    if (eqC > pkMtm) pkMtm = eqC;
    ddMtmClose = Math.max(ddMtmClose, pkMtm > 0 ? (pkMtm - eqC) / pkMtm * 100 : 100);
    ddMtmWick = Math.max(ddMtmWick, pkMtm > 0 ? (pkMtm - eqW) / pkMtm * 100 : 100);
    const dk = new Date(hr).toISOString().slice(0, 10);
    if (hr <= d1 && new Date(hr).getUTCHours() === 23 && dk !== prevDayKey) {
      mtmDaily.push(prevDayEq > 0 ? (eqC - prevDayEq) / prevDayEq : 0);
      prevDayEq = eqC; prevDayKey = dk;
    }
  }
  const cagr = ((Math.max(1, cashEq) / 1000) ** (365 / Math.max(1, mtmDaily.length)) - 1) * 100;
  const srMtm = std(mtmDaily) > 0 ? mean(mtmDaily) / std(mtmDaily) * Math.sqrt(365) : 0;
  const exitDrs = []; for (let d = d0; d <= d1; d += DAY) exitDrs.push(exitDailyMap.get(new Date(d).toISOString().slice(0, 10)) || 0);
  const srExit = std(exitDrs) > 0 ? mean(exitDrs) / std(exitDrs) * Math.sqrt(365) : 0;
  return {
    n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? sumR / n : 0,
    avgPx: n ? sumPx / n : 0, avgF: n ? sumF / n : 0, slCnt, m5Cnt, liqRisk,
    eq: cashEq, cagr, ddExit, ddMtmClose, ddMtmWick, srExit, srMtm, mtmDaily,
  };
}

let seed = 172172; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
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

// ===== LOAD DATA (FIX C-01: load BTCUSDT directly regardless of oi1h!) =====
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
      if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); if (m?.whale1h) Object.assign(wh, m.whale1h);
    }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), pxByTs = new Map(), barByTs = new Map();
    for (let j = 0; j < kl.length; j++) { pxByTs.set(+kl[j][0], +kl[j][4]); barByTs.set(+kl[j][0], kl[j]); }
    return { sym, kl, oi, rt, wh, fl: parseFund(rf), pxByTs, barByTs };
  }));
  for (const c of ch) if (c) { loaded.push(c); coinBySym.set(c.sym, c); }
}
const btcCoin = coinBySym.get('BTCUSDT');
if (!btcCoin) throw new Error('BTCUSDT still missing!');
const btcM = btcCoin.pxByTs;
const btc1dRaw = await readJson(path.join(CACHE, 'frontier_data/all697_perp_1d/BTCUSDT.json'));
const btcDayMap = new Map((btc1dRaw || []).map((r) => [new Date(+r[0]).toISOString().slice(0, 10), +r[4]]));
const btcDaily = []; for (let d = d0; d <= d1; d += DAY) { const p1 = btcDayMap.get(new Date(d).toISOString().slice(0, 10)), p0 = btcDayMap.get(new Date(d - DAY).toISOString().slice(0, 10)); btcDaily.push(p1 > 0 && p0 > 0 ? (p1 - p0) / p0 : 0); }

// Breadth (184c) — also test BTC 24h distribution!
const fC = new Map(), tC = new Map();
for (const { kl, sym } of loaded) {
  if (sym === 'BTCUSDT') continue;
  for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
}
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);

console.log(`Loaded ${loaded.length} coins | BTCUSDT bars=${btcCoin.kl.length} (FIXED C-01!) | (${((Date.now() - t0) / 1000).toFixed(1)}s)\n`);

// Signal collector parameterized by lag mode (C-03 + C-04)
function collect(spec, { oiLagH = 0, entryOff = 1, strictFund = true, m5Lag1h = false, slSlip = 0.02, rtFee = 0.40 } = {}) {
  const [, fn, dir, maxH, slV, tpV, useM5] = spec;
  const out = [];
  for (const coin of loaded) {
    if (coin.sym === 'BTCUSDT') continue;
    const { sym, kl, oi, rt, fl, pxByTs } = coin, n = kl.length;
    const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let last = 0, fi = 0;
    for (let k = 48; k < n - 54; k++) {
      const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
      if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
      if (ts - last < 24 * HOUR) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
      const mTs = ts - oiLagH * HOUR;
      const pM = oiLagH > 0 ? (pxByTs.get(mTs) || 0) : c;
      const oi0 = +oi[mTs], oi6 = +oi[mTs - 6 * HOUR], oi24 = +oi[mTs - DAY];
      const p6 = pxByTs.get(mTs - 6 * HOUR), p24m = pxByTs.get(mTs - DAY), p24 = pxByTs.get(ts - DAY);
      const rt0 = +rt[mTs] || 0;
      const dOi24 = oi0 > 0 && oi24 > 0 && pM > 0 && p24m > 0 ? ((oi0 / pM) - (oi24 / p24m)) / (oi24 / p24m) * 100 : NaN;
      const dOi6 = oi0 > 0 && oi6 > 0 && pM > 0 && p6 > 0 ? ((oi0 / pM) - (oi6 / p6)) / (oi6 / p6) * 100 : NaN;
      const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const qv = qvP[k + 1] - qvP[k + 1 - 24], lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l);
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
      const fl_ = flAt(ts), green = c > o;
      let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(+kl[j][2] - +kl[j][3], Math.abs(+kl[j][2] - +kl[j - 1][4]), Math.abs(+kl[j][3] - +kl[j - 1][4]));
      const atr = Math.max(0.005, (atrS / 14) / c);
      const x = { dOi24, dOi6, rt0, fr, chg24, qv, lW, green, fl: fl_, btc24, atr };
      if (!fn(x)) continue;
      const eBar = kl[k + entryOff]; if (!eBar || !(+eBar[1] > 0)) continue;
      const slF = typeof slV === 'function' ? slV(x) : slV;
      const tpF = typeof tpV === 'function' ? tpV(x) : tpV;
      const ex = runExit1h(coin, k + entryOff, ts, +eBar[0], +eBar[1], dir, maxH, slF, tpF, { useM5, strictFund, m5Lag1h, slSlip, rtFee });
      if (ex) { last = ts; out.push({ sym, sigTs: ts, entryTs: +eBar[0], qtr: qtrOf(ts), ex, src: spec[0] }); }
    }
  }
  return out;
}

const isS1 = (x) => x.dOi24 >= 10 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv >= 15e6;
const isF6 = (x) => x.dOi6 >= 6 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv >= 15e6;
const isUNI = (x) => (x.dOi24 >= 10 || x.dOi6 >= 6) && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv >= 15e6;
const isS3_REAL = (x) => x.chg24 <= -20 && x.lW >= 0.35 && x.green && x.fl >= 20 && x.btc24 > -3;
const isS3_NOBTC = (x) => x.chg24 <= -20 && x.lW >= 0.35 && x.green && x.fl >= 20;
const isPD = (x) => x.chg24 <= -5 && x.dOi24 >= 8 && x.rt0 >= 60 && x.fr >= 1 && x.qv >= 15e6;

const S1 = ['S1', isS1, 1, 48, 0.20, 0.35, true];
const F6 = ['F6', isF6, 1, 48, 0.20, 0.35, true];
const UNI = ['UNI', isUNI, 1, 48, 0.20, 0.35, true];
const S3_REAL = ['S3_REAL_BTC', isS3_REAL, 1, 48, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65), false];
const S3_NOBTC = ['S3_OLD_NOBTC', isS3_NOBTC, 1, 48, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65), false];
const PD = ['PD', isPD, -1, 24, 0.15, 0.25, false];

function pRow(lbl, r) {
  console.log(`  ${lbl.padEnd(32)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} avg:${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2)}% (px:${r.avgPx.toFixed(1)} f:${r.avgF.toFixed(2)}) SL:${String(r.slCnt).padStart(2)} | $${String(Math.round(r.eq)).padStart(6)} DDx:${r.ddExit.toFixed(1)}% DDc:${r.ddMtmClose.toFixed(1)}% DDw:${r.ddMtmWick.toFixed(1)}% | SRx:${r.srExit.toFixed(2)} SRm:${r.srMtm.toFixed(2)}`);
}

console.log('=== PART 1: C-01 (BTC FIX!), C-02 (TRUE HOURLY MTM DD!) & C-03 (FUNDING BOUNDARY LEAK!) ===');
pRow('S3_OLD_NOBTC (old bug!)', simMTM(collect(S3_NOBTC, { strictFund: false }), coinBySym));
pRow('S3_REAL_BTC (FIXED! strictF)', simMTM(collect(S3_REAL, { strictFund: true }), coinBySym));
pRow('S1 (old fl>ts)', simMTM(collect(S1, { strictFund: false }), coinBySym));
pRow('S1 (strict fl>entryTs)', simMTM(collect(S1, { strictFund: true }), coinBySym));
pRow('F6 (old fl>ts)', simMTM(collect(F6, { strictFund: false }), coinBySym));
pRow('F6 (strict fl>entryTs)', simMTM(collect(F6, { strictFund: true }), coinBySym));
pRow('UNI (strict fl>entryTs)', simMTM(collect(UNI, { strictFund: true }), coinBySym));
pRow('PD (strict fl>entryTs)', simMTM(collect(PD, { strictFund: true }), coinBySym));

console.log('\n=== PART 2: C-04 (OI/RETAIL 1h LAG & k+2 ENTRY DELAY — ZERO LOOKAHEAD TORTURE!) ===');
for (const [nm, sp] of [['S1', S1], ['F6', F6], ['UNI', UNI], ['PD', PD]]) {
  pRow(`${nm} LAG0 (k+1, oi[ts])`, simMTM(collect(sp, { oiLagH: 0, entryOff: 1, strictFund: true, m5Lag1h: false }), coinBySym));
  pRow(`${nm} LAG1_OI (k+1, oi[ts-1h])`, simMTM(collect(sp, { oiLagH: 1, entryOff: 1, strictFund: true, m5Lag1h: true }), coinBySym));
  pRow(`${nm} LAG1_ENT (k+2, oi[ts])`, simMTM(collect(sp, { oiLagH: 0, entryOff: 2, strictFund: true, m5Lag1h: true }), coinBySym));
  pRow(`${nm} LAG_BOTH (k+2, oi[ts-1h])`, simMTM(collect(sp, { oiLagH: 1, entryOff: 2, strictFund: true, m5Lag1h: true }), coinBySym));
}

console.log('\n=== PART 3: C-05 (TRUE SINGLE SHARED-MARGIN WALLET, HOURLY MTM + 5k MC + FIXED ρBTC!) ===');
const evS1 = collect(S1, { oiLagH: 1, entryOff: 1, strictFund: true, m5Lag1h: true });
const evF6 = collect(F6, { oiLagH: 1, entryOff: 1, strictFund: true, m5Lag1h: true });
const evUNI = collect(UNI, { oiLagH: 1, entryOff: 1, strictFund: true, m5Lag1h: true });
const evS3 = collect(S3_REAL, { strictFund: true });
const evPD = collect(PD, { oiLagH: 1, entryOff: 1, strictFund: true });
const s1r = simMTM(evS1, coinBySym), s3r = simMTM(evS3, coinBySym), pdr = simMTM(evPD, coinBySym), unir = simMTM(evUNI, coinBySym);
console.log(`  Fixed MTM ρBTC: S1=${corr(s1r.mtmDaily, btcDaily.slice(0, s1r.mtmDaily.length)).toFixed(3)} | UNI=${corr(unir.mtmDaily, btcDaily.slice(0, unir.mtmDaily.length)).toFixed(3)} | S3_REAL=${corr(s3r.mtmDaily, btcDaily.slice(0, s3r.mtmDaily.length)).toFixed(3)} | PD=${corr(pdr.mtmDaily, btcDaily.slice(0, pdr.mtmDaily.length)).toFixed(3)} | ρ(UNI,S3)=${corr(unir.mtmDaily, s3r.mtmDaily).toFixed(3)} | ρ(UNI,PD)=${corr(unir.mtmDaily, pdr.mtmDaily).toFixed(3)}`);

for (const [nm, evs, cfg] of [
  ['SHARED UNI+S3 (8% 2x)', [...evUNI, ...evS3], { lev: 2, slotFrac: 0.08, maxTot: 0.64, maxConc: 8, maxPer12h: 3 }],
  ['SHARED UNI+S3+PD (8% 2x)', [...evUNI, ...evS3, ...evPD], { lev: 2, slotFrac: 0.08, maxTot: 0.64, maxConc: 8, maxPer12h: 4 }],
  ['SHARED UNI+S3 (15% 2x H25)', [...evUNI, ...evS3], { lev: 2, slotFrac: 0.15, maxTot: 0.90, maxConc: 8, maxPer12h: 4, heatCap: 0.25 }],
  ['SHARED UNI+S3+PD (15% 2x H25)', [...evUNI, ...evS3, ...evPD], { lev: 2, slotFrac: 0.15, maxTot: 0.90, maxConc: 8, maxPer12h: 4, heatCap: 0.25 }],
  ['SHARED UNI+S3 (15% 3x H30)', [...evUNI, ...evS3], { lev: 3, slotFrac: 0.15, maxTot: 0.90, maxConc: 8, maxPer12h: 4, heatCap: 0.30 }],
  ['SHARED UNI+S3+PD (15% 3x H30)', [...evUNI, ...evS3, ...evPD], { lev: 3, slotFrac: 0.15, maxTot: 0.90, maxConc: 8, maxPer12h: 4, heatCap: 0.30 }],
]) {
  const r = simMTM(evs, coinBySym, cfg);
  console.log(`  ${nm.padEnd(32)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} | $${String(Math.round(r.eq)).padStart(6)} (${r.cagr.toFixed(0).padStart(4)}%) DDc:${r.ddMtmClose.toFixed(1)}% DDw:${r.ddMtmWick.toFixed(1)}% SRm:${r.srMtm.toFixed(2)} | ${mcRuin(r.mtmDaily)}`);
}

// ===== PART 4: C-08 EXACT 18M 1m INTRABAR PARITY (ALL 4 VAULTS: chunks_1m/*.gz + c1/c2/c3!) =====
console.log('\n=== PART 4: C-08 EXACT 18M 1m INTRABAR WICK + CHASE AUDIT ===');
const load1mCache = new Map();
async function get1mForMonth(sym, ts) {
  const d = new Date(ts), ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const key = `${sym}:${ym}`;
  if (load1mCache.has(key)) return load1mCache.get(key);
  if (load1mCache.size > 40) load1mCache.delete(load1mCache.keys().next().value); // bound RAM!
  let arr = null;
  if (ym >= '2025-07' && ym <= '2025-12') arr = await readGzJson(path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', ym, `${sym}.json.gz`));
  else if (ym >= '2026-01' && ym <= '2026-06') arr = await readGzJson(path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', ym, `${sym}.json.gz`));
  else {
    // 90d_oos (Q3) + 90d (Q4)
    const parts = [];
    for (const [v, sub] of [['token_scanner_90d_oos', 'chunks_1m'], ['token_scanner_90d', 'chunks_v2']]) {
      for (const c of ['c1', 'c2', 'c3']) { const a = await readJson(path.join(CACHE, v, sub, c, `${sym}.json`)); if (Array.isArray(a)) parts.push(...a); }
    }
    if (parts.length) arr = parts.sort((x, y) => +x[0] - +y[0]);
  }
  load1mCache.set(key, arr || []);
  return arr || [];
}
async function get1mWindow(sym, startTs, endTs) {
  const m1 = await get1mForMonth(sym, startTs);
  const m2 = new Date(startTs).getUTCMonth() !== new Date(endTs).getUTCMonth() ? await get1mForMonth(sym, endTs) : [];
  const mp = new Map();
  for (const r of [...m1, ...m2]) { const t = +r[0]; if (t >= startTs && t <= endTs && !mp.has(t)) mp.set(t, [+r[0], +r[1], +r[2], +r[3], +r[4]]); }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
async function audit1m(nm, evs, { chasePct = 0, slSlip = 0.02, rtFee = 0.40 } = {}) {
  let matched = 0, tot = 0, flipTpSl = 0, flipSlTp = 0, sum1h = 0, sum1m = 0, miss = 0;
  for (const ev of evs) {
    const coin = coinBySym.get(ev.sym), { dir, slFrac, tpFrac, entryTs, exitTs } = ev.ex;
    const isL = dir > 0;
    const maxEnd = ev.ex.re === 'M5' ? exitTs : (entryTs + (ev.src === 'PD' ? 24 : 48) * HOUR);
    const bars = await get1mWindow(ev.sym, entryTs, Math.max(exitTs, maxEnd));
    if (bars.length < 30) { miss++; continue; }
    const ePxRaw = bars[0][1];
    const ePx = isL ? ePxRaw * (1 + chasePct / 100) : ePxRaw * (1 - chasePct / 100);
    const sl = isL ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
    const tp = tpFrac > 0 ? (isL ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
    let q = 0; while (q < coin.fl.length && coin.fl[q].t <= entryTs) q++;
    let cf = 0, r1m = null, re1m = 'TIME';
    for (let i = 0; i < bars.length; i++) {
      const [bts, o, h, l, c] = bars[i];
      if (bts >= maxEnd) { r1m = (isL ? (c - ePx) : (ePx - c)) / ePx * 100 + (isL ? -cf : cf) * 100 - rtFee; re1m = 'TIME'; break; }
      while (q < coin.fl.length && coin.fl[q].t <= bts) { if (coin.fl[q].t > entryTs) cf += coin.fl[q].r; q++; }
      const fAcc = (isL ? -cf : cf) * 100;
      if (isL ? l <= sl : h >= sl) {
        const xp = (isL ? Math.min(sl, o) : Math.max(sl, o)) * (isL ? (1 - slSlip) : (1 + slSlip));
        r1m = Math.max(-100, (isL ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - rtFee); re1m = 'SL'; break;
      }
      if (tp > 0 && (isL ? h >= tp : l <= tp)) { r1m = tpFrac * 100 + fAcc - rtFee; re1m = 'TP'; break; }
      if (i === bars.length - 1) { r1m = Math.max(-100, (isL ? (c - ePx) : (ePx - c)) / ePx * 100 + fAcc - rtFee); re1m = 'TIME'; }
    }
    if (r1m === null) continue;
    tot++; sum1h += ev.ex.r; sum1m += r1m;
    if (ev.ex.re === re1m || (ev.ex.re === 'M5' && re1m === 'TIME')) matched++;
    if (ev.ex.re === 'TP' && re1m === 'SL') flipTpSl++;
    if (ev.ex.re === 'SL' && re1m === 'TP') flipSlTp++;
  }
  console.log(`  1m ${nm.padEnd(28)} | covered=${tot}/${evs.length} (miss=${miss}) | match=${matched}/${tot} TP→SL=${flipTpSl} SL→TP=${flipSlTp} | avg1h=${(sum1h / Math.max(1, tot)).toFixed(2)}% vs avg1m=${(sum1m / Math.max(1, tot)).toFixed(2)}% (Δ=${((sum1m - sum1h) / Math.max(1, tot)).toFixed(2)}%)`);
}
await audit1m('S1 LAG1 (0% chase, 2%SL)', evS1, { chasePct: 0, slSlip: 0.02 });
await audit1m('S1 LAG1 (+0.35% chase, 5%SL)', evS1, { chasePct: 0.35, slSlip: 0.05, rtFee: 0.60 });
await audit1m('UNI LAG1 (0% chase, 2%SL)', evUNI, { chasePct: 0, slSlip: 0.02 });
await audit1m('UNI LAG1 (+0.35% chase, 5%SL)', evUNI, { chasePct: 0.35, slSlip: 0.05, rtFee: 0.60 });
await audit1m('S3_REAL (0% chase, 2%SL)', evS3, { chasePct: 0, slSlip: 0.02 });
await audit1m('PD LAG1 (0% chase, 2%SL)', evPD, { chasePct: 0, slSlip: 0.02 });

// ===== PART 5: C-09 EXACT DSR & MIN-TRL (TRUE HOURLY MTM DAILY RETURNS!) =====
console.log('\n=== PART 5: C-09 BAILEY-LOPEZ DE PRADO DSR & MinTRL (TRUE MTM DAILY RETURNS!) ===');
for (const [nm, r] of [
  ['S1 LAG1_OI (2x 8%)', s1r],
  ['UNI LAG1_OI (2x 8%)', unir],
  ['S3_REAL_BTC (2x 8%)', s3r],
  ['PD LAG1_OI (2x 8%)', pdr],
  ['SHARED UNI+S3 (15% 2x H25)', simMTM([...evUNI, ...evS3], coinBySym, { lev: 2, slotFrac: 0.15, maxTot: 0.90, maxConc: 8, maxPer12h: 4, heatCap: 0.25 })],
  ['SHARED UNI+S3+PD (15% 2x H25)', simMTM([...evUNI, ...evS3, ...evPD], coinBySym, { lev: 2, slotFrac: 0.15, maxTot: 0.90, maxConc: 8, maxPer12h: 4, heatCap: 0.25 })],
]) {
  const d50 = dsr(r.mtmDaily, 50), d150 = dsr(r.mtmDaily, 150), d300 = dsr(r.mtmDaily, 300), d500 = dsr(r.mtmDaily, 500);
  console.log(`  ${nm.padEnd(30)} | SRm=${d150.srAnn.toFixed(2)} skew=${d150.g3.toFixed(2)} kurt=${d150.g4.toFixed(1)} PSR(0)=${d150.psr0.toFixed(1)}% MinTRL=${d150.minTrlY.toFixed(2)}y | DSR: N50=${d50.dsr.toFixed(1)}% N150=${d150.dsr.toFixed(1)}% N300=${d300.dsr.toFixed(1)}% N500=${d500.dsr.toFixed(1)}%`);
}
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
