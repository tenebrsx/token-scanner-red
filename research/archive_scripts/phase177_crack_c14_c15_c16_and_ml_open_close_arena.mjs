/**
 * PHASE 177 — CRACKING C-14 (S3), C-15 (PD dRet24 + 1m PARITY) & C-16 (HIGH-TRADE-COUNT
 *             ML OPEN + CLOSE BRAIN ARENA: 4 CAUSAL OPEN MODELS + CAUSAL 1h CLOSE MONITOR!)
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
 * All fixes locked in: BTCUSDT direct, LAG1 OI, strict fl.t > entryTs, hourly MTM DDc/DDw,
 * real EX-10C simMTM re-run, DSR250/500, and chunked-by-month 1m parity!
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
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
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
function fitRidgeW(X, y, weights = null, lambda = 100) {
  if (X.length < 20) return null;
  const d = X[0].length, A = Array.from({ length: d }, () => new Float64Array(d)), b = new Float64Array(d);
  for (let i = 0; i < X.length; i++) {
    const xi = X[i], yi = y[i], w = weights ? weights[i] : 1;
    for (let r = 0; r < d; r++) { b[r] += w * xi[r] * yi; for (let c = 0; c < d; c++) A[r][c] += w * xi[r] * xi[c]; }
  }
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
function fitLogit(X, yBin, lambda = 20, iters = 35) {
  if (X.length < 25) return null;
  const d = X[0].length, w = new Float64Array(d);
  const lr = 0.08;
  for (let it = 0; it < iters; it++) {
    const g = new Float64Array(d);
    for (let i = 0; i < X.length; i++) {
      const xi = X[i]; let z = 0; for (let j = 0; j < d; j++) z += w[j] * xi[j];
      const e = sigmoid(z) - yBin[i];
      for (let j = 0; j < d; j++) g[j] += e * xi[j];
    }
    const invN = 1 / X.length;
    for (let j = 0; j < d; j++) w[j] -= lr * (g[j] * invN + (j > 0 ? lambda * invN * w[j] : 0));
  }
  return w;
}
const dot = (w, x) => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i] * x[i]; return s; };

function runExit(coin, entryIdx, entryTs, ePx, dir, maxH, slFrac, tpFrac, useM5 = false, btcM = null, saveSnaps = false) {
  const { kl, oi, rt, fl, pxByTs } = coin;
  const sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= entryTs) q++;
  let cf = 0, mfe = 0, mae = 0;
  const snaps = saveSnaps ? [] : null;
  for (let f = 0; f < maxH; f++) {
    const br = kl[entryIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    const hiR = (dir > 0 ? (h - ePx) : (ePx - l)) / ePx * 100;
    const loR = (dir > 0 ? (l - ePx) : (ePx - h)) / ePx * 100;
    if (hiR > mfe) mfe = hiR; if (loR < mae) mae = loR;
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? 0.98 : 1.02);
      const r = Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - 0.40);
      return { r, re: 'SL', exitTs: bts + HOUR, slFrac, tpFrac, dir, ePx, entryTs, snaps };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) {
      const r = tpFrac * 100 + fAcc - 0.40;
      return { r, re: 'TP', exitTs: bts + HOUR, slFrac, tpFrac, dir, ePx, entryTs, snaps };
    }
    const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
    const pN = pxByTs.get(mTs) || c, p4 = pxByTs.get(mTs - 4 * HOUR);
    const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
    const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
    if (snaps && (f + 1) >= 4 && (f + 1) % 2 === 0) {
      const rtN = +rt[mTs] || 0, rt4 = +rt[mTs - 4 * HOUR] || 0;
      const b0 = btcM?.get(bts) || 0, b4 = btcM?.get(bts - 4 * HOUR) || 0;
      const btc4 = b0 > 0 && b4 > 0 ? (b0 - b4) / b4 * 100 : 0;
      const c4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
      snaps.push({
        ageH: f + 1, curR: curR + fAcc - 0.40, exitTs: bts + HOUR,
        sv: [1, (f + 1) / 48, clamp(curR / 20, -2, 3), clamp(mfe / 25, 0, 3), clamp(mae / 20, -2, 0), clamp((curR - mfe) / 20, -3, 0), clamp(dOi4 / 15, -3, 3), clamp((rtN - rt4) / 5, -3, 3), clamp(frBps / 10, -3, 3), clamp(c4 / 15, -3, 3), clamp(btc4 / 4, -3, 3)],
      });
    }
    if (useM5 && dir > 0 && f + 1 >= 4 && curR < -5 && (frBps >= 2 || dOi4 <= -10)) {
      return { r: Math.max(-100, curR + fAcc - 0.40), re: 'M5', exitTs: bts + HOUR, slFrac, tpFrac, dir, ePx, entryTs, snaps };
    }
    if (f + 1 === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
      const fEnd = dir > 0 ? -cf * 100 : cf * 100;
      return { r: Math.max(-100, curR + fEnd - 0.40), re: 'TIME', exitTs: bts + HOUR, slFrac, tpFrac, dir, ePx, entryTs, snaps };
    }
  }
  return null;
}

function simMTM(evs, coinBySym, { lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 4, dropSyms = null, useScale = false } = {}) {
  const list = [...evs].filter((e) => !dropSyms || !dropSyms.has(e.sym)).sort((a, b) => a.entryTs - b.entryTs || a.sym.localeCompare(b.sym));
  const evByTs = new Map(); for (const e of list) { const a = evByTs.get(e.entryTs) || []; a.push(e); evByTs.set(e.entryTs, a); }
  const open = new Map(), recent = [], symPnl = new Map(), exT = [];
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
        let unrl = 0, usedM = 0;
        for (const o of open.values()) { const br = coinBySym.get(o.sym).barByTs.get(hr - HOUR); if (br) unrl += o.not * (o.dir > 0 ? (br[4] - o.ePx) / o.ePx : (o.ePx - br[4]) / o.ePx); usedM += o.m; }
        const curEq = Math.max(0, cashEq + unrl), sc = useScale ? (t.scale || 1) : 1;
        const m = Math.min(curEq * slotFrac * sc, Math.max(0, curEq * maxTot - usedM));
        if (m < 10) continue;
        open.set(t.sym, { sym: t.sym, ex: t.ex, dir: t.ex.dir, ePx: t.ex.ePx, m, not: m * lev, qtr: t.qtr }); recent.push(hr);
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
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? mean(exT.map((x) => x.ex.r)) : 0, eq: cashEq, ddC, ddW, sr, mtmDaily, symPnl, exT };
}
function row(lbl, evs, coinBySym, cfg = {}) {
  const r = simMTM(evs, coinBySym, cfg);
  const top10 = [...r.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]);
  const rd = simMTM(evs, coinBySym, { ...cfg, dropSyms: new Set(top10) });
  const qs = QTRS.map((q) => { const s = r.exT.filter((x) => x.qtr === q).map((x) => x.ex.r); return `${s.length ? (mean(s) >= 0 ? '+' : '') + mean(s).toFixed(1) : '0'}(${s.length})`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)}| n=${String(r.n).padStart(4)} (${(r.n / 543).toFixed(2)}/d) WR:${r.wr.toFixed(1).padStart(4)}% PF:${r.pf.toFixed(2).padStart(4)} avg:${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2).padStart(5)}% | $${String(Math.round(r.eq)).padStart(6)} DDw:${r.ddW.toFixed(1).padStart(4)}% SRm:${r.sr.toFixed(2).padStart(4)} DSR500:${dsrCalc(r.mtmDaily, 500).toFixed(0).padStart(3)}% | EX10C:$${String(Math.round(rd.eq)).padStart(5)}/PF${rd.pf.toFixed(2)} | ${qs}`);
  return r;
}

// ===== LOAD DATA (BTC direct!) =====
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
    for (const r of kl) { pxByTs.set(r[0], r[4]); barByTs.set(r[0], r); }
    return { sym, kl, oi, rt, wh, fl: parseFund(rf), pxByTs, barByTs };
  }));
  for (const c of ch) if (c) { loaded.push(c); coinBySym.set(c.sym, c); }
}
const btcM = coinBySym.get('BTCUSDT').pxByTs;
const fC = new Map(), tC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 24][4]) / Math.max(1e-12, kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); } }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);

// ===== COLLECT ALL POOLS (LAG1 OI + STRICT FUNDING + SNAPSHOTS FOR CLOSE ML!) =====
const uniDR0 = [], broadPool = [], s3Variants = { fl15: [], fl20: [], fl25: [], c25: [], oiFl: [], dR: [] }, pdAll = [], pdNeg = [], pdPos = [], pdFast = [];
for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, oi, rt, wh, fl, pxByTs } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  let fi = 0, lastU = 0, lastB = 0, lastPD = 0;
  const lS3 = { fl15: 0, fl20: 0, fl25: 0, c25: 0, oiFl: 0, dR: 0 };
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
    const eBar = kl[k + 1]; if (!eBar || !(eBar[1] > 0)) continue;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
    const atr = Math.max(0.005, (atrS / 14) / c);
    const xVec = [
      1, clamp(dRet24 / 10, -3, 3), clamp(dRet6 / 5, -3, 3), clamp((45 - rt0) / 15, -3, 3),
      clamp((Number.isFinite(dOi24) ? dOi24 : 0) / 20, -3, 4), clamp((Number.isFinite(dOi6) ? dOi6 : 0) / 15, -3, 4),
      clamp(chg24 / 20, -3, 4), clamp(chg7d / 40, -3, 4), clamp(Math.log1p(Math.max(0, vr)) - 1, -2, 4),
      clamp(-fr / 10, -2, 4), clamp((1.1 - wh0) * 3, -3, 3), clamp(-distHi24 / 10, 0, 4), clamp(-fl_ / 20, -3, 0),
    ];

    if ((dOi24 >= 10 || dOi6 >= 6) && rt0 > 0 && rt0 <= 40 && fr <= -2 && chg24 > 3 && qv24 >= 15e6 && dRet24 < 0 && ts - lastU >= 24 * HOUR) {
      const ex = runExit(coin, k + 1, eBar[0], eBar[1], 1, 48, 0.20, 0.35, true, btcM, true);
      if (ex) { lastU = ts; uniDR0.push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex, xVec }); }
    }
    if (rt0 > 0 && rt0 <= 55 && fr <= -1 && qv24 >= 5e6 && (dOi24 >= 3 || dOi6 >= 3 || dRet24 <= -3) && ts - lastB >= 24 * HOUR) {
      const ex = runExit(coin, k + 1, eBar[0], eBar[1], 1, 48, 0.20, 0.35, true, btcM, true);
      if (ex) { lastB = ts; broadPool.push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex, xVec }); }
    }
    // C-14: S3 tightening variants
    const slF = clamp(atr * 4, 0.10, 0.30), tpF = clamp(atr * 8, 0.20, 0.65);
    const pushS3 = (key, cond) => { if (cond && ts - lS3[key] >= 24 * HOUR) { const ex = runExit(coin, k + 1, eBar[0], eBar[1], 1, 48, slF, tpF, false, btcM, false); if (ex) { lS3[key] = ts; s3Variants[key].push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex }); } } };
    pushS3('fl15', chg24 <= -20 && lW >= 0.35 && green && fl_ >= 15);
    pushS3('fl20', chg24 <= -20 && lW >= 0.35 && green && fl_ >= 20);
    pushS3('fl25', chg24 <= -20 && lW >= 0.35 && green && fl_ >= 25);
    pushS3('c25', chg24 <= -25 && lW >= 0.35 && green && fl_ >= 20);
    pushS3('oiFl', chg24 <= -20 && lW >= 0.35 && green && fl_ >= 15 && dOi24 <= -5);
    pushS3('dR', chg24 <= -20 && lW >= 0.35 && green && fl_ >= 15 && dRet24 < 0);

    // C-15: PD split by dRet24!
    if (chg24 <= -5 && dOi24 >= 8 && rt0 >= 60 && fr >= 1 && qv24 >= 15e6 && ts - lastPD >= 24 * HOUR) {
      const ex = runExit(coin, k + 1, eBar[0], eBar[1], -1, 24, 0.15, 0.25, false, btcM, false);
      if (ex) {
        lastPD = ts;
        pdAll.push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex });
        if (dRet24 < 0) pdNeg.push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex });
        else pdPos.push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex });
      }
    }
  }
}

console.log(`Loaded ${loaded.length} coins | UNI_dR0=${uniDR0.length} BROAD=${broadPool.length} PD=${pdAll.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)\n`);

console.log('=== PART 1: CRACK C-14 (S3_ALL TIGHTENING & OI-FLUSH ON 18M MTM!) ===');
for (const [k, ev] of Object.entries(s3Variants)) row(`S3_${k}`, ev, coinBySym);

console.log('\n=== PART 2: CRACK C-15 (PD dRet24 SPLIT + CHUNKED-BY-MONTH 1m PARITY!) ===');
row('PD_ALL (LAG1 OI)', pdAll, coinBySym);
row('PD_dRet24 < 0 (panic ret sell!)', pdNeg, coinBySym);
row('PD_dRet24 >= 0 (ret buying dip)', pdPos, coinBySym);

// Group PD events by (sym, ym) to check 1m parity with ZERO thrash!
const byMonth = new Map();
for (const ev of pdAll) {
  const d = new Date(ev.entryTs), ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const key = `${ev.sym}:${ym}`;
  const a = byMonth.get(key) || []; a.push(ev); byMonth.set(key, a);
}
let pdTot = 0, pdOk = 0, pdTpSl = 0, pdSlTp = 0, sum1h = 0, sum1m = 0;
for (const [key, evs] of byMonth.entries()) {
  const [sym, ym] = key.split(':'), coin = coinBySym.get(sym);
  let arr = null;
  if (ym >= '2025-07' && ym <= '2025-12') arr = await readGzJson(path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', ym, `${sym}.json.gz`));
  else if (ym >= '2026-01' && ym <= '2026-06') arr = await readGzJson(path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', ym, `${sym}.json.gz`));
  else {
    const p = [];
    for (const [v, sub] of [['token_scanner_90d_oos', 'chunks_1m'], ['token_scanner_90d', 'chunks_v2']]) for (const c of ['c1', 'c2', 'c3']) { const a = await readJson(path.join(CACHE, v, sub, c, `${sym}.json`)); if (Array.isArray(a)) p.push(...a); }
    arr = p.sort((a, b) => +a[0] - +b[0]);
  }
  if (!arr?.length) continue;
  for (const ev of evs) {
    const { entryTs, slFrac, tpFrac } = ev.ex, maxEnd = entryTs + 24 * HOUR;
    const bars = arr.filter((r) => +r[0] >= entryTs && +r[0] <= maxEnd);
    if (bars.length < 60) continue;
    const ePx = +bars[0][1], sl = ePx * (1 + slFrac), tp = ePx * (1 - tpFrac);
    let q = 0; while (q < coin.fl.length && coin.fl[q].t <= entryTs) q++;
    let cf = 0, r1m = null, re1m = 'TIME';
    for (let i = 0; i < bars.length; i++) {
      const bts = +bars[i][0], o = +bars[i][1], h = +bars[i][2], l = +bars[i][3], c = +bars[i][4];
      while (q < coin.fl.length && coin.fl[q].t <= bts) { if (coin.fl[q].t > entryTs) cf += coin.fl[q].r; q++; }
      const fAcc = cf * 100;
      if (h >= sl) { r1m = Math.max(-100, (ePx - Math.max(sl, o) * 1.02) / ePx * 100 + fAcc - 0.40); re1m = 'SL'; break; }
      if (l <= tp) { r1m = tpFrac * 100 + fAcc - 0.40; re1m = 'TP'; break; }
      if (i === bars.length - 1) { r1m = Math.max(-100, (ePx - c) / ePx * 100 + fAcc - 0.40); re1m = 'TIME'; }
    }
    pdTot++; sum1h += ev.ex.r; sum1m += r1m;
    if (ev.ex.re === re1m) pdOk++;
    if (ev.ex.re === 'TP' && re1m === 'SL') pdTpSl++;
    if (ev.ex.re === 'SL' && re1m === 'TP') pdSlTp++;
  }
}
console.log(`  PD 1m PARITY: covered=${pdTot}/${pdAll.length} match=${pdOk}/${pdTot} TP→SL=${pdTpSl} SL→TP=${pdSlTp} avg1h=${(sum1h / Math.max(1, pdTot)).toFixed(2)}% vs avg1m=${(sum1m / Math.max(1, pdTot)).toFixed(2)}%`);

console.log('\n=== PART 3: CRACK C-16 — CAUSAL ONLINE ML OPEN BRAIN ARENA (4 MODELS + STACKING!) ===');
const sorted = [...broadPool].sort((a, b) => a.sigTs - b.sigTs);
const pend = [], rX = [], rY = [], rBin = [], rT = [];
let wR = null, wEW = null, wLog = null, lastFit = 0;
const mlR = [], mlEW = [], mlLog = [], mlEns = [];
for (const t of sorted) {
  for (let i = pend.length - 1; i >= 0; i--) {
    if (pend[i].ex.exitTs <= t.sigTs) {
      rX.push(pend[i].xVec);
      rY.push(clamp(pend[i].ex.r, -25, 45));
      rBin.push(pend[i].ex.r > 0 ? 1 : 0);
      rT.push(pend[i].ex.exitTs);
      pend.splice(i, 1);
    }
  }
  pend.push(t);
  if (rX.length < 100) continue;
  if (!wR || rX.length - lastFit >= 25) {
    const ws = rT.map((et) => Math.exp(-Math.max(0, t.sigTs - et) / (120 * DAY))); // 120d half-life!
    wR = fitRidgeW(rX, rY, null, 100);
    wEW = fitRidgeW(rX, rY, ws, 60);
    wLog = fitLogit(rX, rBin, 25, 35);
    lastFit = rX.length;
  }
  const pR = wR ? dot(wR, t.xVec) : 0;
  const pEW = wEW ? dot(wEW, t.xVec) : 0;
  const pL = wLog ? sigmoid(dot(wLog, t.xVec)) : 0.5;
  if (pR >= 2.0) mlR.push({ ...t, scale: clamp(pR / 3.5, 0.7, 1.5) });
  if (pEW >= 2.0) mlEW.push({ ...t, scale: clamp(pEW / 3.5, 0.7, 1.5) });
  if (pL >= 0.53) mlLog.push({ ...t, scale: clamp((pL - 0.45) * 6, 0.7, 1.5) });
  if (pR >= 1.5 && pL >= 0.50) mlEns.push({ ...t, scale: clamp((pR + pEW) / 6, 0.7, 1.5) });
}
row('ML1 Ridge(λ=100) >=+2%', mlR, coinBySym);
row('ML2 EWMA-Ridge(120d) >=+2%', mlEW, coinBySym);
row('ML3 Logistic P(win)>=53%', mlLog, coinBySym);
row('ML4 Ensemble(R>=1.5 & P>=50%)', mlEns, coinBySym);
row('ML4 Ensemble + Conv-Size', mlEns, coinBySym, { useScale: true });

// High-trade-count shared wallets stacking ML4 / ML1 + UNI_dR0 + S3_ALL!
const s3Best = s3Variants.fl20;
const dedupMerge = (arr) => {
  const seen = new Set(), out = [];
  for (const e of [...arr].sort((a, b) => a.entryTs - b.entryTs)) {
    const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`;
    if (!seen.has(k)) { seen.add(k); out.push(e); }
  }
  return out;
};
row('CORE: UNI_dR0+S3_fl20 (8% 2x)', dedupMerge([...uniDR0, ...s3Best]), coinBySym);
row('CORE+ML1 (8% 2x, HIGH COUNT!)', dedupMerge([...uniDR0, ...s3Best, ...mlR]), coinBySym);
row('CORE+ML4 (8% 2x, HIGH COUNT!)', dedupMerge([...uniDR0, ...s3Best, ...mlEns]), coinBySym);
row('CORE+ML4+PD (8% 2x, MAX COUNT!)', dedupMerge([...uniDR0, ...s3Best, ...mlEns, ...pdAll]), coinBySym);
row('CORE+ML4+PD_dR<0 (8% 2x)', dedupMerge([...uniDR0, ...s3Best, ...mlEns, ...pdNeg]), coinBySym);

console.log('\n=== PART 4: SKILL 2 — ACTIVE 1h CAUSAL CLOSE / MONITOR ML BRAIN (exitTs < curTs!) ===');
// Train causal Monitor Ridge on BROAD_POOL snapshots predicting remR = finalR - curR!
const allSnapsPend = [], mX = [], mY = [];
let wMon = null, lastMon = 0;
const sortedU = [...broadPool].sort((a, b) => a.sigTs - b.sigTs);
const monByTrade = new Map();
for (const t of sortedU) {
  for (let i = allSnapsPend.length - 1; i >= 0; i--) {
    const tr = allSnapsPend[i];
    if (tr.ex.exitTs <= t.sigTs) {
      for (const s of (tr.ex.snaps || [])) { mX.push(s.sv); mY.push(clamp(tr.ex.r - s.curR, -25, 35)); }
      allSnapsPend.splice(i, 1);
    }
  }
  allSnapsPend.push(t);
  if (mX.length < 300) continue;
  if (!wMon || mX.length - lastMon >= 250) { wMon = fitRidgeW(mX, mY, null, 200); lastMon = mX.length; }
  if (wMon) monByTrade.set(`${t.sym}:${t.sigTs}`, wMon);
}
function testCloseSkill(lbl, pool, cutFn) {
  const mod = pool.map((t) => {
    const w = monByTrade.get(`${t.sym}:${t.sigTs}`);
    if (!w || !t.ex.snaps?.length) return t;
    for (const s of t.ex.snaps) {
      const predRem = dot(w, s.sv);
      if (cutFn(s, predRem)) return { ...t, ex: { ...t.ex, r: s.curR, re: 'MLC', exitTs: s.exitTs } };
    }
    return t;
  });
  const cuts = mod.filter((t) => t.ex.re === 'MLC').length;
  row(`${lbl} (cuts=${cuts})`, mod, coinBySym);
}
testCloseSkill('BROAD BASE (no ML close)', broadPool, () => false);
testCloseSkill('BROAD ML_CLOSE (r<-3 & E[rem]<-1)', broadPool, (s, p) => s.curR < -3 && p < -1);
testCloseSkill('BROAD ML_CLOSE (r<-3 & E[rem]<-3)', broadPool, (s, p) => s.curR < -3 && p < -3);
testCloseSkill('BROAD ML_CLOSE ANY (E[rem]<-2)', broadPool, (s, p) => p < -2);
testCloseSkill('ML1 BASE (no ML close)', mlR, () => false);
testCloseSkill('ML1 + ML_CLOSE (r<-3 & E[rem]<-2)', mlR, (s, p) => s.curR < -3 && p < -2);
testCloseSkill('UNI_dR0 BASE (w/ M5)', uniDR0, () => false);
testCloseSkill('UNI_dR0 + ML_CLOSE (r<-3&E<-2)', uniDR0, (s, p) => s.curR < -3 && p < -2);
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
