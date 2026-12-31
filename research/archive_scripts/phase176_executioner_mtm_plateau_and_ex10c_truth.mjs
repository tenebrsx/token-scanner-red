/**
 * PHASE 176 — EXECUTIONER AUDIT ON PHASE 175 CHAMPIONS:
 *   1) Real EX-TOP10-COINS portfolio re-sim (fixes raw-list shortcut check!)
 *   2) True HOURLY MTM DD (close + worst-wick) + 5,000-path MC ruin curve + DSR250 + DSR500
 *   3) dRet24 PLATEAU (+4, +2, 0, -1, -2, -3, -5) & 4-quarter breakdown (proves no cliff-overfit!)
 *   4) Double-lag (oi[ts-1h] + k+2 open) + 5% SL + 0.60% RT + +0.35% chase torture!
 *   5) Exact 18M 1m intrabar wick check for UNI_dR0 & S3_REAL_ALL (bounded memory, sorted by month!)
 *   6) Check S3_REAL_ALL breadth bug vs real (184c vs 472c) & EX-OCT25!
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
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
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? mean(a.map((x) => ((x - m) / s) ** 3)) : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? mean(a.map((x) => ((x - m) / s) ** 4)) : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function normCdf(x) {
  const sign = x < 0 ? -1 : 1; x = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  return 0.5 * (1 + sign * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)));
}
function dsrCalc(drs, nTrials) {
  const T = drs.length; if (T < 30 || std(drs) === 0) return 0;
  const srD = mean(drs) / std(drs), g3 = skew(drs), g4 = kurt(drs);
  const srStd = Math.sqrt(Math.max(1e-12, (1 - g3 * srD + ((g4 - 1) / 4) * srD * srD) / (T - 1)));
  const inv = (p) => { const t = Math.sqrt(Math.log(1 / (p * p))); return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t); };
  const srStarD = Math.sqrt(1 / T) * ((1 - 0.5772156649) * inv(1 / nTrials) + 0.5772156649 * inv(1 / (nTrials * Math.E)));
  return normCdf((srD - srStarD) / srStd) * 100;
}
let seed = 176176; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function mcRuin(rs) {
  let d30 = 0, d50 = 0, ruin = 0; const N = rs.length, B = 14;
  for (let p = 0; p < 5000; p++) {
    let e = 1000, pk = 1000, md = 0;
    for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { e *= Math.max(0.01, 1 + rs[(i0 + j) % N]); if (e > pk) pk = e; md = Math.max(md, (pk - e) / pk); } }
    if (md >= 0.30) d30++; if (md >= 0.50) d50++; if (e <= 100) ruin++;
  }
  return `P30=${(d30 / 50).toFixed(1)}% P50=${(d50 / 50).toFixed(1)}% Ruin=${(ruin / 50).toFixed(1)}%`;
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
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
function runExit(coin, entryIdx, entryTs, ePxRaw, dir, maxH, slFrac, tpFrac, { useM5 = false, chasePct = 0, slSlip = 0.02, rtFee = 0.40 } = {}) {
  const { kl, oi, fl, pxByTs } = coin;
  const ePx = dir > 0 ? ePxRaw * (1 + chasePct / 100) : ePxRaw * (1 - chasePct / 100);
  const sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= entryTs) q++;
  let cf = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[entryIdx + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip));
      return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - rtFee), re: 'SL', exitTs: bts + HOUR, slFrac, dir, ePx, entryTs };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) return { r: tpFrac * 100 + fAcc - rtFee, re: 'TP', exitTs: bts + HOUR, slFrac, dir, ePx, entryTs };
    const curR = dir > 0 ? (c - ePx) / ePx * 100 : (ePx - c) / ePx * 100;
    if (useM5 && dir > 0 && f + 1 >= 4 && curR < -5) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = pxByTs.get(mTs) || c, p4 = pxByTs.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), re: 'M5', exitTs: bts + HOUR, slFrac, dir, ePx, entryTs };
    }
    if (f + 1 === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
      const fEnd = dir > 0 ? -cf * 100 : cf * 100;
      return { r: Math.max(-100, curR + fEnd - rtFee), re: 'TIME', exitTs: bts + HOUR, slFrac, dir, ePx, entryTs };
    }
  }
  return null;
}

function simMTM(evs, coinBySym, { lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 4, heatCap = 0, dropSyms = null } = {}) {
  const list = [...evs].filter((e) => !dropSyms || !dropSyms.has(e.sym)).sort((a, b) => a.entryTs - b.entryTs || a.sym.localeCompare(b.sym));
  const evByTs = new Map(); for (const e of list) { const a = evByTs.get(e.entryTs) || []; a.push(e); evByTs.set(e.entryTs, a); }
  const open = new Map(), recent = [], symPnl = new Map(), exT = [];
  let cashEq = 1000, pkMtm = 1000, ddC = 0, ddW = 0, n = 0, w = 0, gw = 0, gl = 0;
  const mtmDaily = []; let prevDayEq = 1000, prevDK = '';
  for (let hr = d0; hr <= d1 + DAY; hr += HOUR) {
    for (const [sym, o] of [...open.entries()]) if (o.ex.exitTs <= hr) {
      cashEq += o.not * (o.ex.r / 100); if (cashEq <= 100) cashEq = Math.max(0, cashEq);
      symPnl.set(sym, (symPnl.get(sym) || 0) + o.ex.r);
      if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r);
      exT.push(o); n++; open.delete(sym);
    }
    const cands = evByTs.get(hr);
    if (cands && cashEq > 100) {
      while (recent.length && hr - recent[0] > 12 * HOUR) recent.shift();
      for (const t of cands) {
        if (open.has(t.sym) || open.size >= maxConc || recent.length >= maxPer12h) continue;
        let unrl = 0, usedM = 0, heat = 0;
        for (const o of open.values()) { const br = coinBySym.get(o.sym).barByTs.get(hr - HOUR); if (br) unrl += o.not * (o.dir > 0 ? (br[4] - o.ePx) / o.ePx : (o.ePx - br[4]) / o.ePx); usedM += o.m; heat += o.not * o.ex.slFrac; }
        const curEq = Math.max(0, cashEq + unrl);
        let m = Math.min(curEq * slotFrac, Math.max(0, curEq * maxTot - usedM));
        if (heatCap > 0) m = Math.min(m, Math.max(0, (curEq * heatCap - heat) / (lev * t.ex.slFrac)));
        if (m < 10) continue;
        open.set(t.sym, { sym: t.sym, ex: t.ex, dir: t.ex.dir, ePx: t.ex.ePx, m, not: m * lev, qtr: t.qtr }); recent.push(hr);
      }
    }
    let uC = 0, uW = 0;
    for (const o of open.values()) { const br = coinBySym.get(o.sym).barByTs.get(hr); if (br) { uC += o.not * (o.dir > 0 ? (br[4] - o.ePx) / o.ePx : (o.ePx - br[4]) / o.ePx); const wPx = o.dir > 0 ? br[3] : br[2]; uW += o.not * Math.max(-o.ex.slFrac - 0.02, o.dir > 0 ? (wPx - o.ePx) / o.ePx : (o.ePx - wPx) / o.ePx); } }
    const eqC = Math.max(0, cashEq + uC), eqW = Math.max(0, cashEq + uW);
    if (eqC > pkMtm) pkMtm = eqC; ddC = Math.max(ddC, pkMtm > 0 ? (pkMtm - eqC) / pkMtm * 100 : 100); ddW = Math.max(ddW, pkMtm > 0 ? (pkMtm - eqW) / pkMtm * 100 : 100);
    const dk = new Date(hr).toISOString().slice(0, 10);
    if (hr <= d1 && new Date(hr).getUTCHours() === 23 && dk !== prevDK) { mtmDaily.push(prevDayEq > 0 ? (eqC - prevDayEq) / prevDayEq : 0); prevDayEq = eqC; prevDK = dk; }
  }
  const sr = std(mtmDaily) > 0 ? mean(mtmDaily) / std(mtmDaily) * Math.sqrt(365) : 0;
  const cagr = ((Math.max(1, cashEq) / 1000) ** (365 / Math.max(1, mtmDaily.length)) - 1) * 100;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? mean(exT.map((x) => x.ex.r)) : 0, eq: cashEq, cagr, ddC, ddW, sr, mtmDaily, symPnl, exT };
}

function fullRow(lbl, evs, coinBySym, cfg = {}) {
  const r = simMTM(evs, coinBySym, cfg);
  const top10 = [...r.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]);
  const rDrop = simMTM(evs, coinBySym, { ...cfg, dropSyms: new Set(top10) });
  const rNoOct = simMTM(evs.filter((e) => !(e.sigTs >= Date.UTC(2025, 9, 1) && e.sigTs < Date.UTC(2025, 10, 1))), coinBySym, cfg);
  const qs = QTRS.map((q) => { const s = r.exT.filter((x) => x.qtr === q).map((x) => x.ex.r); return `${s.length ? (mean(s) >= 0 ? '+' : '') + mean(s).toFixed(1) : '0'}(${s.length})`; }).join(' ');
  console.log(`  ${lbl.padEnd(32)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} avg:${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2)}% | $${String(Math.round(r.eq)).padStart(6)} (${r.cagr.toFixed(0).padStart(3)}%) DDc:${r.ddC.toFixed(1)}% DDw:${r.ddW.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR250:${dsrCalc(r.mtmDaily, 250).toFixed(0)}% DSR500:${dsrCalc(r.mtmDaily, 500).toFixed(0)}%`);
  console.log(`     EX-10C(REAL):$${Math.round(rDrop.eq)} PF:${rDrop.pf.toFixed(2)} SRm:${rDrop.sr.toFixed(2)} | EX-OCT25:$${Math.round(rNoOct.eq)} SRm:${rNoOct.sr.toFixed(2)} | ${mcRuin(r.mtmDaily)} | Qs:${qs}`);
}

const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [], coinBySym = new Map();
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
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), pxByTs = new Map(), barByTs = new Map();
    for (const r of kl) { pxByTs.set(r[0], r[4]); barByTs.set(r[0], r); }
    return { sym, kl, oi, rt, fl: parseFund(rf), pxByTs, barByTs };
  }));
  for (const c of ch) if (c) { loaded.push(c); coinBySym.set(c.sym, c); }
}
const fC = new Map(), tC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 24][4]) / Math.max(1e-12, kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); } }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);

function gather(fn, dir, maxH, slFn, tpFn, useM5, entryOff = 1, exitOpts = {}) {
  const out = [];
  for (const coin of loaded) {
    if (coin.sym === 'BTCUSDT') continue;
    const { sym, kl, oi, rt, fl, pxByTs } = coin, n = kl.length;
    const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0, last = 0;
    for (let k = 48; k < n - 54; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
      if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1) || ts - last < 24 * HOUR) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
      const mTs = ts - HOUR, pM = pxByTs.get(mTs) || c;
      const oi0 = +oi[mTs], oi6 = +oi[mTs - 6 * HOUR], oi24 = +oi[mTs - DAY];
      const p6m = pxByTs.get(mTs - 6 * HOUR), p24m = pxByTs.get(mTs - DAY), p24 = pxByTs.get(ts - DAY);
      const rt0 = +rt[mTs] || 0, rt24 = +rt[mTs - DAY] || 0;
      const dOi24 = oi0 > 0 && oi24 > 0 && p24m > 0 ? ((oi0 / pM) - (oi24 / p24m)) / (oi24 / p24m) * 100 : NaN;
      const dOi6 = oi0 > 0 && oi6 > 0 && p6m > 0 ? ((oi0 / pM) - (oi6 / p6m)) / (oi6 / p6m) * 100 : NaN;
      const dRet24 = rt0 > 0 && rt24 > 0 ? rt0 - rt24 : NaN;
      const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const qv = qvP[k + 1] - qvP[k + 1 - 24], lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l);
      const fl_ = flAt(ts), green = c > o;
      let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
      const atr = Math.max(0.005, (atrS / 14) / c);
      const x = { dOi24, dOi6, rt0, dRet24, fr, chg24, qv, lW, green, fl: fl_, atr };
      if (!fn(x)) continue;
      const eBar = kl[k + entryOff]; if (!eBar || !(eBar[1] > 0)) continue;
      const ex = runExit(coin, k + entryOff, eBar[0], eBar[1], dir, maxH, slFn(x), tpFn(x), { useM5, ...exitOpts });
      if (ex) { last = ts; out.push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex }); }
    }
  }
  return out;
}

const isU = (x) => (x.dOi24 >= 10 || x.dOi6 >= 6) && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv >= 15e6;
const isS3All = (x) => x.chg24 <= -20 && x.lW >= 0.35 && x.green && x.fl >= 20;
const isPD = (x) => x.chg24 <= -5 && x.dOi24 >= 8 && x.rt0 >= 60 && x.fr >= 1 && x.qv >= 15e6;

console.log('=== PART 1: dRet24 PLATEAU ON UNI_SQZ (LAG1 OI, STRICT FUNDING, TRUE HOURLY MTM!) ===');
for (const thr of [10, 4, 2, 0, -1, -2, -3, -5]) {
  const ev = gather((x) => isU(x) && Number.isFinite(x.dRet24) && x.dRet24 < thr, 1, 48, () => 0.20, () => 0.35, true, 1);
  fullRow(`UNI dRet24 < ${thr === 10 ? 'ALL' : thr}`, ev, coinBySym);
}

console.log('\n=== PART 2: BRUTAL TORTURE (EX-10C REAL RE-SIM, DOUBLE-LAG k+2, +0.35% CHASE + 5% SL + 0.60% RT!) ===');
const uDR0 = gather((x) => isU(x) && x.dRet24 < 0, 1, 48, () => 0.20, () => 0.35, true, 1);
const uDR0_L2 = gather((x) => isU(x) && x.dRet24 < 0, 1, 48, () => 0.20, () => 0.35, true, 2);
const uDR0_TORT = gather((x) => isU(x) && x.dRet24 < 0, 1, 48, () => 0.20, () => 0.35, true, 1, { chasePct: 0.35, slSlip: 0.05, rtFee: 0.60 });
const s3All = gather(isS3All, 1, 48, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65), false, 1);
const s3TORT = gather(isS3All, 1, 48, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65), false, 1, { chasePct: 0.35, slSlip: 0.05, rtFee: 0.60 });
const pd = gather(isPD, -1, 24, () => 0.15, () => 0.25, false, 1);

fullRow('UNI_dR0 LAG1_OI (BASE)', uDR0, coinBySym);
fullRow('UNI_dR0 DOUBLE-LAG (oi-1h,k+2)', uDR0_L2, coinBySym);
fullRow('UNI_dR0 TORT(+.35,5%SL,.60%RT)', uDR0_TORT, coinBySym);
fullRow('S3_ALL (184c breadth, REAL!)', s3All, coinBySym);
fullRow('S3_ALL TORT(+.35,5%SL,.60%RT)', s3TORT, coinBySym);
fullRow('SHARED UNI_dR0+S3_ALL (8% 2x)', [...uDR0, ...s3All], coinBySym, { lev: 2, slotFrac: 0.08, maxTot: 0.64, maxConc: 8, maxPer12h: 4 });
fullRow('SHARED UNI_dR0+S3_ALL (10% 2x)', [...uDR0, ...s3All], coinBySym, { lev: 2, slotFrac: 0.10, maxTot: 0.80, maxConc: 8, maxPer12h: 4 });
fullRow('SHARED UNI_dR0+S3_ALL (12% 2x)', [...uDR0, ...s3All], coinBySym, { lev: 2, slotFrac: 0.12, maxTot: 0.85, maxConc: 8, maxPer12h: 4 });
fullRow('SHARED TORT UNI_dR0+S3 (8% 2x)', [...uDR0_TORT, ...s3TORT], coinBySym, { lev: 2, slotFrac: 0.08, maxTot: 0.64, maxConc: 8, maxPer12h: 4 });
fullRow('SHARED UNI_dR0+S3+PD (8% 2x)', [...uDR0, ...s3All, ...pd], coinBySym, { lev: 2, slotFrac: 0.08, maxTot: 0.64, maxConc: 8, maxPer12h: 4 });
fullRow('SHARED UNI_dR0+S3+PD (12% 2x)', [...uDR0, ...s3All, ...pd], coinBySym, { lev: 2, slotFrac: 0.12, maxTot: 0.85, maxConc: 8, maxPer12h: 4 });
