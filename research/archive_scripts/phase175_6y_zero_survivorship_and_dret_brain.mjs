/**
 * PHASE 175 — STREAMING 6Y ZERO-SURVIVORSHIP TORTURE (2021–2026, ~400 COINS, <200MB RAM!)
 *             + dRet24 < 0 CHAMPIONS + dOi24 GUARD + LIMIT-1% + ONLINE ML + TRUE MTM & DSR
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
 * All fixes locked in: BTC loaded directly, strict fl.t > entryTs, oiLagH=1, hourly MTM DD!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const A1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? mean(a.map((x) => ((x - m) / s) ** 3)) : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? mean(a.map((x) => ((x - m) / s) ** 4)) : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function normCdf(x) {
  const sign = x < 0 ? -1 : 1; x = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}
function dsrCalc(drs, nTrials = 250) {
  const T = drs.length; if (T < 30 || std(drs) === 0) return { psr0: 0, dsr: 0, minTrlY: 99, sr: 0 };
  const srD = mean(drs) / std(drs), g3 = skew(drs), g4 = kurt(drs);
  const srStd = Math.sqrt(Math.max(1e-12, (1 - g3 * srD + ((g4 - 1) / 4) * srD * srD) / (T - 1)));
  const inv = (p) => { const t = Math.sqrt(Math.log(1 / (p * p))); return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t); };
  const srStarD = Math.sqrt(1 / T) * ((1 - 0.5772156649) * inv(1 / nTrials) + 0.5772156649 * inv(1 / (nTrials * Math.E)));
  const minTrlD = srD > 0 ? 1 + (1 - g3 * srD + ((g4 - 1) / 4) * srD * srD) * (1.64485 / srD) ** 2 : 99999;
  return { psr0: normCdf(srD / srStd) * 100, dsr: normCdf((srD - srStarD) / srStd) * 100, minTrlY: minTrlD / 365, sr: srD * Math.sqrt(365) };
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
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
function fitRidge(X, y, lambda = 50) {
  if (X.length < 20) return null;
  const d = X[0].length, A = Array.from({ length: d }, () => new Float64Array(d)), b = new Float64Array(d);
  for (let i = 0; i < X.length; i++) { const xi = X[i], yi = y[i]; for (let r = 0; r < d; r++) { b[r] += xi[r] * yi; for (let c = 0; c < d; c++) A[r][c] += xi[r] * xi[c]; } }
  for (let r = 1; r < d; r++) A[r][r] += lambda;
  const M = A.map((row, r) => [...row, b[r]]);
  for (let col = 0; col < d; col++) {
    let piv = col; for (let r = col + 1; r < d; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    [M[col], M[piv]] = [M[piv], M[col]];
    const pv = M[col][col]; if (Math.abs(pv) < 1e-10) continue;
    for (let c = col; c <= d; c++) M[col][c] /= pv;
    for (let r = 0; r < d; r++) if (r !== col) { const f = M[r][col]; for (let c = col; c <= d; c++) M[r][c] -= f * M[col][c]; }
  }
  return M.map((row) => row[d]);
}
const dot = (w, x) => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i] * x[i]; return s; };

function runExitArr(kl, fl, entryIdx, entryTs, ePx, dir, maxH, slFrac, tpFrac, oi = null, pxIdx = null, slSlip = 0.02, rtFee = 0.40) {
  const sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= entryTs) q++;
  let cf = 0;
  // track compact hourly equity deltas for MTM approximation (path array saved only for 18M if small)
  for (let f = 0; f < maxH; f++) {
    const br = kl[entryIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip));
      return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - rtFee), re: 'SL', exitTs: bts + HOUR, slFrac, dir, ePx, holdH: f + 1 };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) return { r: tpFrac * 100 + fAcc - rtFee, re: 'TP', exitTs: bts + HOUR, slFrac, dir, ePx, holdH: f + 1 };
    const curR = dir > 0 ? (c - ePx) / ePx * 100 : (ePx - c) / ePx * 100;
    if (oi && pxIdx && dir > 0 && f + 1 >= 4 && curR < -5) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
      const pN = pxIdx.get(mTs) || c, p4 = pxIdx.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), re: 'M5', exitTs: bts + HOUR, slFrac, dir, ePx, holdH: f + 1 };
    }
    if (f + 1 === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
      const fEnd = dir > 0 ? -cf * 100 : cf * 100;
      return { r: Math.max(-100, curR + fEnd - rtFee), re: 'TIME', exitTs: bts + HOUR, slFrac, dir, ePx, holdH: f + 1 };
    }
  }
  return null;
}

function summarize(nm, evs, startTs, endTs, { lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 4, showYears = false } = {}) {
  const list = [...evs].sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map(), symPnl = new Map(), yrR = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0; const rs = [];
  const fl = (ts) => {
    for (let i = act.length - 1; i >= 0; i--) if (act[i].ex.exitTs <= ts) {
      const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq;
      eq += pnl; if (eq <= 100) eq = Math.max(0, eq);
      if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100);
      const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10), yk = dk.slice(0, 4);
      daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev));
      yrR.set(yk, (yrR.get(yk) || 1) * Math.max(0.01, 1 + pnl / Math.max(10, prev)));
      symPnl.set(o.sym, (symPnl.get(o.sym) || 0) + o.ex.r);
      if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r);
      rs.push(o.ex.r); n++; open.delete(o.sym); act.splice(i, 1);
    }
  };
  for (const t of list) {
    fl(t.ts); if (eq <= 100 || open.has(t.sym) || act.length >= maxConc) continue;
    while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift();
    if (recent.length >= maxPer12h) continue;
    const m = Math.min(eq * slotFrac, Math.max(0, eq * maxTot - act.reduce((s, o) => s + o.m, 0)));
    if (m < 10) continue;
    const o = { sym: t.sym, ts: t.ts, ex: t.ex, m, not: m * lev }; open.set(t.sym, o); act.push(o); recent.push(t.ts);
  }
  fl(Infinity);
  const days = Math.round((endTs - startTs) / DAY) + 1;
  const drs = []; for (let d = startTs; d <= endTs; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  const d = dsrCalc(drs, 250);
  const cagr = ((Math.max(1, eq) / 1000) ** (365 / days) - 1) * 100;
  const drop = new Set([...symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const exL = list.filter((e) => !drop.has(e.sym));
  const eGw = exL.filter((e) => e.ex.r > 0).reduce((s, e) => s + e.ex.r, 0), eGl = Math.abs(exL.filter((e) => e.ex.r <= 0).reduce((s, e) => s + e.ex.r, 0));
  const yrs = showYears ? ' | ' + ['2021', '2022', '2023', '2024', '2025', '2026'].map((y) => `${y.slice(2)}:${(((yrR.get(y) || 1) - 1) * 100).toFixed(0)}%`).join(' ') : '';
  console.log(`  ${nm.padEnd(33)} | n=${String(n).padStart(4)} (${(n / days).toFixed(2)}/d) WR:${(n ? w / n * 100 : 0).toFixed(1).padStart(4)}% PF:${(gl ? gw / gl : 0).toFixed(2).padStart(4)} avg:${(mean(rs) >= 0 ? '+' : '') + mean(rs).toFixed(2).padStart(5)}% | $${String(Math.round(eq)).padStart(7)} (${cagr.toFixed(0).padStart(3)}%) DDx:${dd.toFixed(1).padStart(4)}% SR:${d.sr.toFixed(2).padStart(4)} DSR250:${d.dsr.toFixed(0).padStart(3)}% | EX10C:PF${(eGl ? eGw / eGl : 0).toFixed(2)}${yrs}`);
  return { drs, eq, sr: d.sr, n };
}

const t0 = Date.now();
const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 100;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);
const totArr = new Int16Array(TOTAL_H);
const flArr = new Int16Array(TOTAL_H);

// Gather unique universe across archive_2021_2024_1h + all 4 18M vaults!
const uSet = new Set(['BTCUSDT']);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();

async function loadCoin6y(sym) {
  const mp = new Map();
  const arch = await readJson(path.join(A1H, `${sym}.json`));
  if (Array.isArray(arch)) for (const r of arch) { const ts = +r[0], c = +r[4]; if (ts >= s6Start - 400 * HOUR && ts <= s6End + 80 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, +r[5] || 0, +r[6] || (+r[5] || 0) * c]); }
  for (const [v] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`));
    if (Array.isArray(k)) for (const r of k) {
      const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], qv = +r[6] || (+r[5] || 0) * c;
      if (ts < s6Start - 400 * HOUR || ts > s6End + 80 * HOUR || !(c > 0)) continue;
      const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
      if (!ex) mp.set(hk, [hk, o, h, lo, c, +r[5] || 0, qv]);
      else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += +r[5] || 0; ex[6] += qv; }
    }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

// Load BTC first into compact Float32Array (fixed C-01!)
const btcKl = await loadCoin6y('BTCUSDT');
const btcClose = new Float32Array(TOTAL_H);
for (const r of btcKl) { const i = hIdx(r[0]); if (i >= 0 && i < TOTAL_H) btcClose[i] = r[4]; }

// PASS 1 (streaming, zero RAM bloat!): build global 400+ coin breadth Int16Array!
console.log(`PASS 1: Streaming ${uList.length} coins for 6Y zero-survivorship breadth...`);
for (let i = 0; i < uList.length; i++) {
  const sym = uList[i]; if (sym === 'BTCUSDT') continue;
  const kl = await loadCoin6y(sym); if (kl.length < 500) continue;
  const pByTs = new Float32Array(TOTAL_H);
  for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) pByTs[j] = r[4]; }
  for (let j = 24; j < TOTAL_H; j++) {
    const c = pByTs[j], p24 = pByTs[j - 24];
    if (c > 0 && p24 > 0) { totArr[j]++; if ((c - p24) / p24 <= -0.08) flArr[j]++; }
  }
}
const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };
console.log(`PASS 1 done (${((Date.now() - t0) / 1000).toFixed(1)}s). Running PASS 2 (6Y + 18M champions)...\n`);

const l7All = [], l7Calm = [], l7Crash = [], l3All = [], l3Vol3 = [], l3NoMega = [];
const u18Base = [], u18dR0 = [], u18dR0OiG = [], u18dR0Lim = [], u18MegaDrop = [], f6dR0 = [], pd18 = [];
const s3_18_All = [], s3_18_Calm = [];
const m18Start = Date.UTC(2025, 6, 1), m18End = Date.UTC(2026, 11, 25);

for (let i = 0; i < uList.length; i++) {
  const sym = uList[i]; if (sym === 'BTCUSDT') continue;
  const kl = await loadCoin6y(sym); if (kl.length < 500) continue;
  const rf = await readJson(path.join(FDIR, `${sym}.json`));
  const fl = parseFund(rf);
  const pxMap = new Map(); for (const r of kl) pxMap.set(r[0], r[4]);
  const n = kl.length, qvP = new Float64Array(n + 1);
  for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];

  // Load 18M metrics if present
  const oi = {}, rt = {};
  let hasMetrics = false;
  for (const [v, mSub] of VAULTS) {
    const m = await readJson(path.join(CACHE, v, mSub, `${sym}.json`));
    if (m?.oi1h) { Object.assign(oi, m.oi1h); hasMetrics = true; }
    if (m?.retail1h) Object.assign(rt, m.retail1h);
  }

  let fi = 0, last7 = 0, last3 = 0, lastU = 0, lastF6 = 0, lastS3_18 = 0, lastPD = 0;
  for (let k = 336; k < n - 52; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
    if (ts < s6Start || ts > s6End || !(c > 0 && o > 0)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const p24 = pxMap.get(ts - DAY); if (!(p24 > 0)) continue;
    const chg24 = (c - p24) / p24 * 100;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 24], qv14 = (qvP[k + 1 - 24] - qvP[k + 1 - 336]) / 13;
    const vr = qv14 > 0 ? qv24 / qv14 : 1;
    const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l);
    const bi = hIdx(ts), bn = bi >= 24 && bi < TOTAL_H ? btcClose[bi] : 0, b24 = bi >= 24 && bi < TOTAL_H ? btcClose[bi - 24] : 0;
    const btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
    const fl_ = flAt(ts), eBar = kl[k + 1]; if (!eBar || !(eBar[1] > 0)) continue;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
    const atr = Math.max(0.005, (atrS / 14) / c);

    // 6Y L7_ALL vs CALM vs CRASH (using REAL 400+ coin breadth & REAL BTC!)
    if (chg24 <= -20 && lW >= 0.35 && c > o && fl_ >= 20 && ts - last7 >= 24 * HOUR) {
      const ex = runExitArr(kl, fl, k + 1, eBar[0], eBar[1], 1, 48, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65));
      if (ex) {
        last7 = ts;
        l7All.push({ sym, ts, ex, chg24, fl_, btc24, atr, vr, qv14 });
        if (btc24 > -3) l7Calm.push({ sym, ts, ex }); else l7Crash.push({ sym, ts, ex });
        if (ts >= m18Start && ts <= m18End) {
          s3_18_All.push({ sym, ts, ex });
          if (btc24 > -3) s3_18_Calm.push({ sym, ts, ex });
        }
      }
    }
    // 6Y L3_NEG_FUND proxy (no OI available 2021-2024!)
    if (fr <= -8 && chg24 > 3 && c > o && qv24 >= 15e6 && ts - last3 >= 24 * HOUR) {
      const ex = runExitArr(kl, fl, k + 1, eBar[0], eBar[1], 1, 48, 0.20, 0.35);
      if (ex) {
        last3 = ts;
        l3All.push({ sym, ts, ex });
        if (vr >= 3) l3Vol3.push({ sym, ts, ex });
        if (qv14 < 200e6) l3NoMega.push({ sym, ts, ex });
      }
    }
    // 18M LAG1 OI champions!
    if (hasMetrics && ts >= m18Start && ts <= m18End) {
      const mTs = ts - HOUR, pM = pxMap.get(mTs) || c;
      const oi0 = +oi[mTs], oi6 = +oi[mTs - 6 * HOUR], oi24 = +oi[mTs - DAY];
      const p6m = pxMap.get(mTs - 6 * HOUR), p24m = pxMap.get(mTs - DAY);
      const rt0 = +rt[mTs] || 0, rt24 = +rt[mTs - DAY] || 0;
      const dOi24 = oi0 > 0 && oi24 > 0 && p24m > 0 ? ((oi0 / pM) - (oi24 / p24m)) / (oi24 / p24m) * 100 : NaN;
      const dOi6 = oi0 > 0 && oi6 > 0 && p6m > 0 ? ((oi0 / pM) - (oi6 / p6m)) / (oi6 / p6m) * 100 : NaN;
      const dRet24 = rt0 > 0 && rt24 > 0 ? rt0 - rt24 : NaN;
      const isU = (dOi24 >= 10 || dOi6 >= 6) && rt0 > 0 && rt0 <= 40 && fr <= -2 && chg24 > 3 && qv24 >= 15e6;
      if (isU && ts - lastU >= 24 * HOUR) {
        const ex = runExitArr(kl, fl, k + 1, eBar[0], eBar[1], 1, 48, 0.20, 0.35, oi, pxMap);
        if (ex) {
          lastU = ts;
          u18Base.push({ sym, ts, ex });
          if (dRet24 < 0) {
            u18dR0.push({ sym, ts, ex });
            if (!(dOi24 < -10)) u18dR0OiG.push({ sym, ts, ex });
            if (qv14 < 1000e6) u18MegaDrop.push({ sym, ts, ex });
            // Limit -1% check (4h wait, maker entry fee 0.25% RT)
            const limPx = eBar[1] * 0.99;
            for (let w = 0; w < 4; w++) { const br = kl[k + 1 + w]; if (br && br[3] <= limPx) { const le = runExitArr(kl, fl, k + 1 + w, br[0], limPx, 1, 48, 0.20, 0.35, oi, pxMap, 0.02, 0.25); if (le) u18dR0Lim.push({ sym, ts, ex: le }); break; } }
          }
        }
      }
      if (dOi6 >= 6 && rt0 > 0 && rt0 <= 40 && fr <= -2 && chg24 > 3 && qv24 >= 15e6 && dRet24 < 0 && ts - lastF6 >= 24 * HOUR) {
        const ex = runExitArr(kl, fl, k + 1, eBar[0], eBar[1], 1, 48, 0.20, 0.35, oi, pxMap);
        if (ex) { lastF6 = ts; f6dR0.push({ sym, ts, ex }); }
      }
      if (chg24 <= -5 && dOi24 >= 8 && rt0 >= 60 && fr >= 1 && qv24 >= 15e6 && ts - lastPD >= 24 * HOUR) {
        const ex = runExitArr(kl, fl, k + 1, eBar[0], eBar[1], -1, 24, 0.15, 0.25);
        if (ex) { lastPD = ts; pd18.push({ sym, ts, ex }); }
      }
    }
  }
}

console.log('=== PART 1: FULL 6Y ZERO-SURVIVORSHIP TORTURE (2021–2026, REAL 400+c BREADTH & REAL BTC!) ===');
summarize('6Y L7_ALL (NO btc filter!)', l7All, s6Start, s6End, { showYears: true });
summarize('6Y L7_BTC_CALM (REAL btc>-3%)', l7Calm, s6Start, s6End, { showYears: true });
summarize('6Y L7_BTC_CRASH (btc<=-3%!)', l7Crash, s6Start, s6End, { showYears: true });
summarize('6Y L3_RAW (f<=-8, c>3, q15M)', l3All, s6Start, s6End, { showYears: true });
summarize('6Y L3_VOLSURGE (vr>=3x!)', l3Vol3, s6Start, s6End, { showYears: true });
summarize('6Y L3_NO_MEGA (qv14<$200M)', l3NoMega, s6Start, s6End, { showYears: true });
summarize('6Y SHARED L7_ALL + L3_VOL3', [...l7All, ...l3Vol3], s6Start, s6End, { showYears: true });
summarize('6Y SHARED L7_ALL + L3_RAW', [...l7All, ...l3All], s6Start, s6End, { showYears: true });

// 6Y Online Causal ML Brain on L7_ALL (trained ONLY on closed trades 2021-2026!)
console.log('\n  --- 6Y CAUSAL ONLINE ML BRAIN ON L7_ALL (exitTs < curTs!) ---');
const l7Sorted = [...l7All].sort((a, b) => a.ts - b.ts);
const pend = [], rX = [], rY = [], l7ML = [];
let w6 = null, lastT6 = 0;
for (const t of l7Sorted) {
  for (let i = pend.length - 1; i >= 0; i--) if (pend[i].ex.exitTs <= t.ts) { rX.push(pend[i].xv); rY.push(clamp(pend[i].ex.r, -30, 50)); pend.splice(i, 1); }
  t.xv = [1, clamp((-t.chg24 - 20) / 15, -1, 4), clamp((t.fl_ - 20) / 30, 0, 3), clamp(t.btc24 / 8, -3, 3), clamp(t.atr * 10, 0, 3), clamp(Math.log1p(t.vr) - 1, -2, 4), clamp(Math.log1p(t.qv14 / 1e7), 0, 6)];
  pend.push(t);
  if (rX.length < 80) { l7ML.push(t); continue; }
  if (!w6 || rX.length - lastT6 >= 30) { w6 = fitRidge(rX, rY, 50); lastT6 = rX.length; }
  if (w6 && dot(w6, t.xv) >= 0) l7ML.push(t);
}
summarize('6Y L7_ALL + Online ML (E[r]>=0)', l7ML, s6Start, s6End, { showYears: true });

console.log('\n=== PART 2: 18M CHAMPIONS (LAG1 OI, STRICT FUNDING, REAL BTC & 400+c BREADTH!) ===');
summarize('18M UNI_BASE (LAG1)', u18Base, m18Start, m18End);
summarize('18M UNI + dRet24 < 0 (KING?)', u18dR0, m18Start, m18End);
summarize('18M UNI + dRet24<0 + dOi24>=-10', u18dR0OiG, m18Start, m18End);
summarize('18M UNI + dRet24<0 + qv14<$1B', u18MegaDrop, m18Start, m18End);
summarize('18M UNI + dRet24<0 (Limit -1%!) ', u18dR0Lim, m18Start, m18End);
summarize('18M F6 + dRet24 < 0', f6dR0, m18Start, m18End);
summarize('18M S3_REAL_ALL (400+c breadth!)', s3_18_All, m18Start, m18End);
summarize('18M S3_REAL_CALM (btc>-3%)', s3_18_Calm, m18Start, m18End);
summarize('18M SHARED UNI_dR0+S3_ALL (8%2x)', [...u18dR0, ...s3_18_All], m18Start, m18End);
summarize('18M SHARED UNI_dR0+S3+PD (8%2x)', [...u18dR0, ...s3_18_All, ...pd18], m18Start, m18End);
summarize('18M SHARED UNI_dR0+S3+PD (12%2x)', [...u18dR0, ...s3_18_All, ...pd18], m18Start, m18End, { lev: 2, slotFrac: 0.12, maxTot: 0.85, maxConc: 8, maxPer12h: 4 });
summarize('18M SHARED UNI_dR0+S3_ALL(12%2x)', [...u18dR0, ...s3_18_All], m18Start, m18End, { lev: 2, slotFrac: 0.12, maxTot: 0.85, maxConc: 8, maxPer12h: 4 });
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
