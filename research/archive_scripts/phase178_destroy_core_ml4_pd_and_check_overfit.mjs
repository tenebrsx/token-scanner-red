/**
 * PHASE 178 — DESTROY CORE + ML4 + PD_dR<0!
 *   1) Paired bootstrap (5,000 paths, B=14d): Does ML4 ACTUALLY beat CORE25 + PD_dR<0?
 *   2) PD_dR<0 double-lag (oi[ts-1h] + k+2 open) + 5% SL + 0.60% RT + 0.35% chase torture!
 *   3) Anti-concentration cap (max 1 trade/coin/7d & EX-RIVERUSDT & EX-OCT25 & EX-10C)!
 *   4) Leverage/slot curve (8%, 10%, 12% 2x) with true hourly MTM DDc/DDw + 5k MC ruin curve!
 *   5) Check M5 monitor on PD_dR<0 (short thesis break: fr<=-2bp || dOi4<=-10% when r<-5%)
 *      AND S3_fl25 (long thesis break)!
 *   6) Verify live scanner coin coverage from data/backtest_universe_200.json & paper_trades!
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
const qtrOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : ts < Date.UTC(2026, 9, 1) ? 'Q3_26' : 'Q4_26');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? mean(a.map((x) => ((x - m) / s) ** 3)) : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? mean(a.map((x) => ((x - m) / s) ** 4)) : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sigmoid = (z) => 1 / (1 + Math.exp(-clamp(z, -20, 20)));
function normCdf(x) {
  const s = x < 0 ? -1 : 1; x = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  return 0.5 * (1 + s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)));
}
function dsrCalc(drs, nTrials = 500) {
  const T = drs.length; if (T < 30 || std(drs) === 0) return 0;
  const srD = mean(drs) / std(drs), g3 = skew(drs), g4 = kurt(drs);
  const srStd = Math.sqrt(Math.max(1e-12, (1 - g3 * srD + ((g4 - 1) / 4) * srD * srD) / (T - 1)));
  const inv = (p) => { const t = Math.sqrt(Math.log(1 / (p * p))); return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t); };
  const srStarD = Math.sqrt(1 / T) * ((1 - 0.5772156649) * inv(1 / nTrials) + 0.5772156649 * inv(1 / (nTrials * Math.E)));
  return normCdf((srD - srStarD) / srStd) * 100;
}
let seed = 178178; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function mcRuin(rs) {
  let d30 = 0, d50 = 0, ruin = 0; const N = rs.length, B = 14;
  for (let p = 0; p < 5000; p++) {
    let e = 1000, pk = 1000, md = 0;
    for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { e *= Math.max(0.01, 1 + rs[(i0 + j) % N]); if (e > pk) pk = e; md = Math.max(md, (pk - e) / pk); } }
    if (md >= 0.30) d30++; if (md >= 0.50) d50++; if (e <= 100) ruin++;
  }
  return `P30=${(d30 / 50).toFixed(1)}% P50=${(d50 / 50).toFixed(1)}% Ruin=${(ruin / 50).toFixed(1)}%`;
}
function bootPair(ra, rb) { let wE = 0, wS = 0; const N = Math.min(ra.length, rb.length), B = 14; for (let p = 0; p < 5000; p++) { let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0; for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { const a = ra[(i0 + j) % N], b = rb[(i0 + j) % N]; ea *= Math.max(0.01, 1 + a); eb *= Math.max(0.01, 1 + b); sa += a; s2a += a * a; sb += b; s2b += b * b; } } if (ea > eb) wE++; if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wS++; } return `P(Eq)=${(wE / 50).toFixed(1)}% P(SR)=${(wS / 50).toFixed(1)}%`; }
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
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
function fitRidge(X, y, lambda = 100) {
  if (X.length < 20) return null;
  const d = X[0].length, A = Array.from({ length: d }, () => new Float64Array(d)), b = new Float64Array(d);
  for (let i = 0; i < X.length; i++) { const xi = X[i], yi = y[i]; for (let r = 0; r < d; r++) { b[r] += xi[r] * yi; for (let c = 0; c < d; c++) A[r][c] += xi[r] * xi[c]; } }
  for (let r = 1; r < d; r++) A[r][r] += lambda;
  const M = A.map((row, r) => [...row, b[r]]);
  for (let col = 0; col < d; col++) { let piv = col; for (let r = col + 1; r < d; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r; [M[col], M[piv]] = [M[piv], M[col]]; const pv = M[col][col]; if (Math.abs(pv) < 1e-10) continue; for (let c = col; c <= d; c++) M[col][c] /= pv; for (let r = 0; r < d; r++) if (r !== col) { const f = M[r][col]; for (let c = col; c <= d; c++) M[r][c] -= f * M[col][c]; } }
  return M.map((row) => row[d]);
}
function fitLogit(X, yBin, lambda = 25, iters = 35) {
  if (X.length < 25) return null;
  const d = X[0].length, w = new Float64Array(d);
  for (let it = 0; it < iters; it++) {
    const g = new Float64Array(d);
    for (let i = 0; i < X.length; i++) { const xi = X[i]; let z = 0; for (let j = 0; j < d; j++) z += w[j] * xi[j]; const e = sigmoid(z) - yBin[i]; for (let j = 0; j < d; j++) g[j] += e * xi[j]; }
    const invN = 1 / X.length; for (let j = 0; j < d; j++) w[j] -= 0.08 * (g[j] * invN + (j > 0 ? lambda * invN * w[j] : 0));
  }
  return w;
}
const dot = (w, x) => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i] * x[i]; return s; };

function runExit(coin, entryIdx, entryTs, ePxRaw, dir, maxH, slFrac, tpFrac, { useM5 = false, chasePct = 0, slSlip = 0.02, rtFee = 0.40 } = {}) {
  const { kl, oi, fl, pxByTs } = coin;
  const ePx = dir > 0 ? ePxRaw * (1 + chasePct / 100) : ePxRaw * (1 - chasePct / 100);
  const sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= entryTs) q++;
  let cf = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[entryIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip));
      return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - rtFee), re: 'SL', exitTs: bts + HOUR, slFrac, dir, ePx, entryTs };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) return { r: tpFrac * 100 + fAcc - rtFee, re: 'TP', exitTs: bts + HOUR, slFrac, dir, ePx, entryTs };
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    if (useM5 && f + 1 >= 4 && curR < -5) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = pxByTs.get(mTs) || c, p4 = pxByTs.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      const thesisBreak = dir > 0 ? (frBps >= 2 || dOi4 <= -10) : (frBps <= -2 || dOi4 <= -10);
      if (thesisBreak) return { r: Math.max(-100, curR + fAcc - rtFee), re: 'M5', exitTs: bts + HOUR, slFrac, dir, ePx, entryTs };
    }
    if (f + 1 === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
      const fEnd = dir > 0 ? -cf * 100 : cf * 100;
      return { r: Math.max(-100, curR + fEnd - rtFee), re: 'TIME', exitTs: bts + HOUR, slFrac, dir, ePx, entryTs };
    }
  }
  return null;
}

function simMTM(evs, coinBySym, { lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 4, dropSyms = null, symCdH = 0 } = {}) {
  const list = [...evs].filter((e) => !dropSyms || !dropSyms.has(e.sym)).sort((a, b) => a.entryTs - b.entryTs || a.sym.localeCompare(b.sym));
  const evByTs = new Map(); for (const e of list) { const a = evByTs.get(e.entryTs) || []; a.push(e); evByTs.set(e.entryTs, a); }
  const open = new Map(), recent = [], lastSym = new Map(), symPnl = new Map(), exT = [];
  let cashEq = 1000, pk = 1000, ddC = 0, ddW = 0, n = 0, w = 0, gw = 0, gl = 0;
  const mtmDaily = []; let prevEq = 1000, prevDK = '';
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
        if (symCdH > 0 && hr - (lastSym.get(t.sym) || 0) < symCdH * HOUR) continue;
        let unrl = 0, usedM = 0;
        for (const o of open.values()) { const br = coinBySym.get(o.sym).barByTs.get(hr - HOUR); if (br) unrl += o.not * (o.dir > 0 ? (br[4] - o.ePx) / o.ePx : (o.ePx - br[4]) / o.ePx); usedM += o.m; }
        const curEq = Math.max(0, cashEq + unrl);
        const m = Math.min(curEq * slotFrac, Math.max(0, curEq * maxTot - usedM));
        if (m < 10) continue;
        open.set(t.sym, { sym: t.sym, ex: t.ex, dir: t.ex.dir, ePx: t.ex.ePx, m, not: m * lev, qtr: t.qtr });
        recent.push(hr); lastSym.set(t.sym, hr);
      }
    }
    let uC = 0, uW = 0;
    for (const o of open.values()) { const br = coinBySym.get(o.sym).barByTs.get(hr); if (br) { uC += o.not * (o.dir > 0 ? (br[4] - o.ePx) / o.ePx : (o.ePx - br[4]) / o.ePx); const wPx = o.dir > 0 ? br[3] : br[2]; uW += o.not * Math.max(-o.ex.slFrac - 0.02, o.dir > 0 ? (wPx - o.ePx) / o.ePx : (o.ePx - wPx) / o.ePx); } }
    const eqC = Math.max(0, cashEq + uC), eqW = Math.max(0, cashEq + uW);
    if (eqC > pk) pk = eqC; ddC = Math.max(ddC, pk > 0 ? (pk - eqC) / pk * 100 : 100); ddW = Math.max(ddW, pk > 0 ? (pk - eqW) / pk * 100 : 100);
    const dk = new Date(hr).toISOString().slice(0, 10);
    if (hr <= d1 && new Date(hr).getUTCHours() === 23 && dk !== prevDK) { mtmDaily.push(prevEq > 0 ? (eqC - prevEq) / prevEq : 0); prevEq = eqC; prevDK = dk; }
  }
  const sr = std(mtmDaily) > 0 ? mean(mtmDaily) / std(mtmDaily) * Math.sqrt(365) : 0;
  const cagr = ((Math.max(1, cashEq) / 1000) ** (365 / Math.max(1, mtmDaily.length)) - 1) * 100;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? mean(exT.map((x) => x.ex.r)) : 0, eq: cashEq, cagr, ddC, ddW, sr, mtmDaily, symPnl, exT };
}
function row(lbl, evs, coinBySym, cfg = {}) {
  const r = simMTM(evs, coinBySym, cfg);
  const top10 = [...r.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]);
  const rd = simMTM(evs, coinBySym, { ...cfg, dropSyms: new Set(top10) });
  const rNoOct = simMTM(evs.filter((e) => !(e.sigTs >= Date.UTC(2025, 9, 1) && e.sigTs < Date.UTC(2025, 10, 1))), coinBySym, cfg);
  const qs = QTRS.map((q) => { const s = r.exT.filter((x) => x.qtr === q).map((x) => x.ex.r); return `${s.length ? (mean(s) >= 0 ? '+' : '') + mean(s).toFixed(1) : '0'}(${s.length})`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)}| n=${String(r.n).padStart(3)} (${(r.n / 543).toFixed(2)}/d) WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} avg:${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2)}% | $${String(Math.round(r.eq)).padStart(6)} (${r.cagr.toFixed(0).padStart(3)}%) DDw:${r.ddW.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR500:${dsrCalc(r.mtmDaily, 500).toFixed(0)}%`);
  console.log(`     EX-10C:$${Math.round(rd.eq)}/PF${rd.pf.toFixed(2)} | EX-OCT25:$${Math.round(rNoOct.eq)} | ${mcRuin(r.mtmDaily)} | Qs:${qs}`);
  return r;
}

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
    for (const r of kl) { pxByTs.set(r[0], r[4]); barByTs.set(r[0], r); }
    return { sym, kl, oi, rt, wh, fl: parseFund(rf), pxByTs, barByTs };
  }));
  for (const c of ch) if (c) { loaded.push(c); coinBySym.set(c.sym, c); }
}
const fC = new Map(), tC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 24][4]) / Math.max(1e-12, kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); } }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);

const dedup = (arr) => { const seen = new Set(), out = []; for (const e of [...arr].sort((a, b) => a.entryTs - b.entryTs)) { const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!seen.has(k)) { seen.add(k); out.push(e); } } return out; };

function gatherAll(entryOff = 1, exitOpts = {}) {
  const u = [], s25 = [], s25m5 = [], pdN = [], pdNm5 = [], bp = [];
  for (const coin of loaded) {
    if (coin.sym === 'BTCUSDT') continue;
    const { sym, kl, oi, rt, wh, fl, pxByTs } = coin, n = kl.length;
    const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0, lU = 0, lS = 0, lP = 0, lB = 0;
    for (let k = 336; k < n - 54; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
      if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
      const mTs = ts - HOUR, pM = pxByTs.get(mTs) || c;
      const oi0 = +oi[mTs], oi6 = +oi[mTs - 6 * HOUR], oi24 = +oi[mTs - DAY];
      const p6m = pxByTs.get(mTs - 6 * HOUR), p24m = pxByTs.get(mTs - DAY), p24 = pxByTs.get(ts - DAY), p7d = pxByTs.get(ts - 7 * DAY);
      const rt0 = +rt[mTs] || 0, rt6 = +rt[mTs - 6 * HOUR] || 0, rt24 = +rt[mTs - DAY] || 0, wh0 = +wh[mTs] || 0;
      const dOi24 = oi0 > 0 && oi24 > 0 && p24m > 0 ? ((oi0 / pM) - (oi24 / p24m)) / (oi24 / p24m) * 100 : NaN;
      const dOi6 = oi0 > 0 && oi6 > 0 && p6m > 0 ? ((oi0 / pM) - (oi6 / p6m)) / (oi6 / p6m) * 100 : NaN;
      const dRet24 = rt0 > 0 && rt24 > 0 ? rt0 - rt24 : 0, dRet6 = rt0 > 0 && rt6 > 0 ? rt0 - rt6 : 0;
      const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : 0, chg7d = p7d > 0 ? (c - p7d) / p7d * 100 : 0;
      const qv24 = qvP[k + 1] - qvP[k + 1 - 24], qv14 = (qvP[k + 1 - 24] - qvP[k + 1 - 336]) / 13;
      const vr = qv14 > 0 ? qv24 / qv14 : 1;
      let hi24 = c; for (let j = k - 23; j <= k; j++) if (kl[j][2] > hi24) hi24 = kl[j][2];
      const distHi24 = hi24 > 0 ? (c - hi24) / hi24 * 100 : 0;
      const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l), fl_ = flAt(ts), green = c > o;
      const eBar = kl[k + entryOff]; if (!eBar || !(eBar[1] > 0)) continue;
      let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
      const atr = Math.max(0.005, (atrS / 14) / c);
      if ((dOi24 >= 10 || dOi6 >= 6) && rt0 > 0 && rt0 <= 40 && fr <= -2 && chg24 > 3 && qv24 >= 15e6 && dRet24 < 0 && ts - lU >= 24 * HOUR) {
        const ex = runExit(coin, k + entryOff, eBar[0], eBar[1], 1, 48, 0.20, 0.35, { useM5: true, ...exitOpts });
        if (ex) { lU = ts; u.push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex }); }
      }
      if (chg24 <= -20 && lW >= 0.35 && green && fl_ >= 25 && ts - lS >= 24 * HOUR) {
        const ex = runExit(coin, k + entryOff, eBar[0], eBar[1], 1, 48, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65), { useM5: false, ...exitOpts });
        const exm = runExit(coin, k + entryOff, eBar[0], eBar[1], 1, 48, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65), { useM5: true, ...exitOpts });
        if (ex) { lS = ts; s25.push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex }); if (exm) s25m5.push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex: exm }); }
      }
      if (chg24 <= -5 && dOi24 >= 8 && rt0 >= 60 && fr >= 1 && qv24 >= 15e6 && dRet24 < 0 && ts - lP >= 24 * HOUR) {
        const ex = runExit(coin, k + entryOff, eBar[0], eBar[1], -1, 24, 0.15, 0.25, { useM5: false, ...exitOpts });
        const exm = runExit(coin, k + entryOff, eBar[0], eBar[1], -1, 24, 0.15, 0.25, { useM5: true, ...exitOpts });
        if (ex) { lP = ts; pdN.push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex }); if (exm) pdNm5.push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex: exm }); }
      }
      if (rt0 > 0 && rt0 <= 55 && fr <= -1 && qv24 >= 5e6 && (dOi24 >= 3 || dOi6 >= 3 || dRet24 <= -3) && ts - lB >= 24 * HOUR) {
        const ex = runExit(coin, k + entryOff, eBar[0], eBar[1], 1, 48, 0.20, 0.35, { useM5: true, ...exitOpts });
        if (ex) {
          lB = ts;
          bp.push({
            sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex,
            xVec: [1, clamp(dRet24 / 10, -3, 3), clamp(dRet6 / 5, -3, 3), clamp((45 - rt0) / 15, -3, 3), clamp((Number.isFinite(dOi24) ? dOi24 : 0) / 20, -3, 4), clamp((Number.isFinite(dOi6) ? dOi6 : 0) / 15, -3, 4), clamp(chg24 / 20, -3, 4), clamp(chg7d / 40, -3, 4), clamp(Math.log1p(Math.max(0, vr)) - 1, -2, 4), clamp(-fr / 10, -2, 4), clamp((1.1 - wh0) * 3, -3, 3), clamp(-distHi24 / 10, 0, 4), clamp(-fl_ / 20, -3, 0)],
          });
        }
      }
    }
  }
  // Causal ML4 on bp
  const sorted = [...bp].sort((a, b) => a.sigTs - b.sigTs);
  const pend = [], rX = [], rY = [], rBin = [], ml4 = []; let wR = null, wLog = null, lastF = 0;
  for (const t of sorted) {
    for (let i = pend.length - 1; i >= 0; i--) if (pend[i].ex.exitTs <= t.sigTs) { rX.push(pend[i].xVec); rY.push(clamp(pend[i].ex.r, -25, 45)); rBin.push(pend[i].ex.r > 0 ? 1 : 0); pend.splice(i, 1); }
    pend.push(t); if (rX.length < 100) continue;
    if (!wR || rX.length - lastF >= 25) { wR = fitRidge(rX, rY, 100); wLog = fitLogit(rX, rBin, 25, 35); lastF = rX.length; }
    if (wR && wLog && dot(wR, t.xVec) >= 1.5 && sigmoid(dot(wLog, t.xVec)) >= 0.50) ml4.push(t);
  }
  return { u, s25, s25m5, pdN, pdNm5, ml4 };
}

const b = gatherAll(1, {});
const l2 = gatherAll(2, {});
const tort = gatherAll(1, { chasePct: 0.35, slSlip: 0.05, rtFee: 0.60 });

console.log('=== PART 1: PD_dR<0 & S3_fl25 — M5 MONITOR + DOUBLE-LAG (k+2) + COST TORTURE ===');
row('PD_dR<0 BASE (no M5)', b.pdN, coinBySym);
row('PD_dR<0 + M5 short-break', b.pdNm5, coinBySym);
row('PD_dR<0 DOUBLE-LAG (oi-1h,k+2)', l2.pdN, coinBySym);
row('PD_dR<0 TORT (+.35,5%SL,.60%RT)', tort.pdN, coinBySym);
row('S3_fl25 BASE (no M5)', b.s25, coinBySym);
row('S3_fl25 + M5 long-break', b.s25m5, coinBySym);
row('S3_fl25 TORT (+.35,5%SL,.60%RT)', tort.s25, coinBySym);

console.log('\n=== PART 2: ABLATION + PAIRED BOOTSTRAP (DOES ML4 OR PD_dR<0 ACTUALLY ADD EDGE?!) ===');
const rCore = row('CORE25: UNI_dR0+S3_fl25 (8%2x)', dedup([...b.u, ...b.s25]), coinBySym);
const rCorePD = row('CORE25 + PD_dR<0 (NO ML4! 8%2x)', dedup([...b.u, ...b.s25, ...b.pdN]), coinBySym);
const rCoreML = row('CORE25 + ML4 (NO PD! 8%2x)', dedup([...b.u, ...b.s25, ...b.ml4]), coinBySym);
const rFull = row('FULL: CORE25+ML4+PD_dR<0 (8%2x)', dedup([...b.u, ...b.s25, ...b.ml4, ...b.pdN]), coinBySym);
console.log(`  Boot CORE25+PD_dR<0 vs CORE25:      ${bootPair(rCorePD.mtmDaily, rCore.mtmDaily)}`);
console.log(`  Boot CORE25+ML4 vs CORE25:          ${bootPair(rCoreML.mtmDaily, rCore.mtmDaily)}`);
console.log(`  Boot FULL(+ML4) vs CORE25+PD_dR<0:  ${bootPair(rFull.mtmDaily, rCorePD.mtmDaily)}`);

console.log('\n=== PART 3: ANTI-CONCENTRATION (MAX 1 TR/COIN/7D, EX-RIVER) + FULL TORTURE + SIZING ===');
row('CORE25+PD_dR<0 (10% 2x)', dedup([...b.u, ...b.s25, ...b.pdN]), coinBySym, { lev: 2, slotFrac: 0.10, maxTot: 0.80, maxConc: 8, maxPer12h: 4 });
row('CORE25+PD_dR<0 (12% 2x)', dedup([...b.u, ...b.s25, ...b.pdN]), coinBySym, { lev: 2, slotFrac: 0.12, maxTot: 0.85, maxConc: 8, maxPer12h: 4 });
row('CORE25+PD_dR<0 (symCd=7d, 8%2x)', dedup([...b.u, ...b.s25, ...b.pdN]), coinBySym, { symCdH: 168 });
row('CORE25+PD_dR<0 (EX-RIVERUSDT!)', dedup([...b.u, ...b.s25, ...b.pdN]), coinBySym, { dropSyms: new Set(['RIVERUSDT']) });
row('CORE25+PD_dR<0 DOUBLE-LAG (k+2)', dedup([...l2.u, ...l2.s25, ...l2.pdN]), coinBySym);
row('CORE25+PD_dR<0 FULL TORTURE (8%2x)', dedup([...tort.u, ...tort.s25, ...tort.pdN]), coinBySym);
row('FULL (+ML4) FULL TORTURE (8%2x)', dedup([...tort.u, ...tort.s25, ...tort.ml4, ...tort.pdN]), coinBySym);
row('CORE25 (EX-RIVERUSDT! 8%2x)', dedup([...b.u, ...b.s25]), coinBySym, { dropSyms: new Set(['RIVERUSDT']) });
row('CORE25 FULL TORTURE (8%2x)', dedup([...tort.u, ...tort.s25]), coinBySym);
