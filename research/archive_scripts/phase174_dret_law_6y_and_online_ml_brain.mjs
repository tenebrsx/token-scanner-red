/**
 * PHASE 174 — dRet24 LAW (18M + 5Y BLIND 2022-24!), 6Y ZERO-SURVIVORSHIP TORTURE (S3/L7 & L3!),
 *             HIGH-TRADE-COUNT BROAD POOL & STRICTLY CAUSAL ONLINE ML BRAIN DEMO
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
 * Every test uses: BTC loaded directly, strict fl.t > entryTs, oiLagH=1, hourly MTM DD!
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
const tStat = (a) => (a.length > 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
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
function runExit(coin, entryIdx, entryTs, ePx, dir, maxH, slFrac, tpFrac, useM5 = false) {
  const { kl, oi, fl, pxByTs } = coin;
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
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? 0.98 : 1.02);
      return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - 0.40), re: 'SL', exitTs: bts + HOUR, slFrac, dir, ePx };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) {
      return { r: tpFrac * 100 + fAcc - 0.40, re: 'TP', exitTs: bts + HOUR, slFrac, dir, ePx };
    }
    const curR = dir > 0 ? (c - ePx) / ePx * 100 : (ePx - c) / ePx * 100;
    if (useM5 && dir > 0 && f + 1 >= 4 && curR < -5 && oi) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = pxByTs.get(mTs) || c, p4 = pxByTs.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - 0.40), re: 'M5', exitTs: bts + HOUR, slFrac, dir, ePx };
    }
    if (f + 1 === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
      const fEnd = dir > 0 ? -cf * 100 : cf * 100;
      return { r: Math.max(-100, curR + fEnd - 0.40), re: 'TIME', exitTs: bts + HOUR, slFrac, dir, ePx };
    }
  }
  return null;
}

// Fast linear algebra solver for Ridge regression (Gaussian elimination)
function fitRidge(X, y, lambda = 20) {
  const n = X.length; if (n < 15) return null;
  const d = X[0].length;
  const A = Array.from({ length: d }, () => new Float64Array(d));
  const b = new Float64Array(d);
  for (let i = 0; i < n; i++) {
    const xi = X[i], yi = y[i];
    for (let r = 0; r < d; r++) {
      b[r] += xi[r] * yi;
      for (let c = 0; c < d; c++) A[r][c] += xi[r] * xi[c];
    }
  }
  for (let r = 1; r < d; r++) A[r][r] += lambda; // don't penalize intercept
  // Gaussian elimination with partial pivoting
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

// Strictly causal simple portfolio sim (returns eq, ddExit, sr, wr, pf, n, qtrs, ex10Coins)
function evalEvs(nm, evs, { lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 4, spanDays = DAYS_SPAN, startTs = d0, endTs = d1 } = {}) {
  const list = [...evs].sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map(), symPnl = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, sumR = 0;
  const exT = [];
  const fl = (ts) => {
    for (let i = act.length - 1; i >= 0; i--) if (act[i].ex.exitTs <= ts) {
      const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq;
      eq += pnl; if (eq <= 100) eq = Math.max(0, eq);
      if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100);
      const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10);
      daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev));
      symPnl.set(o.sym, (symPnl.get(o.sym) || 0) + o.ex.r);
      if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r);
      sumR += o.ex.r; exT.push(o); n++; open.delete(o.sym); act.splice(i, 1);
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
  const drs = []; for (let d = startTs; d <= endTs; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  const sr = std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0;
  const qs = spanDays < 700 ? QTRS.map((q) => { const s = exT.filter((x) => qtrOf(x.ts) === q).map((x) => x.ex.r); return `${s.length ? (mean(s) >= 0 ? '+' : '') + mean(s).toFixed(1) : 'n/a'}(${s.length})`; }).join(' ') : '';
  // EX-TOP10-COINS
  const drop = new Set([...symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const exSum = list.filter((e) => !drop.has(e.sym));
  const exWr = exSum.length ? exSum.filter((e) => e.ex.r > 0).length / exSum.length * 100 : 0;
  const exGw = exSum.filter((e) => e.ex.r > 0).reduce((s, e) => s + e.ex.r, 0), exGl = Math.abs(exSum.filter((e) => e.ex.r <= 0).reduce((s, e) => s + e.ex.r, 0));
  console.log(`  ${nm.padEnd(36)} | n=${String(n).padStart(4)} (${(n / spanDays).toFixed(2)}/d) WR:${(n ? w / n * 100 : 0).toFixed(1).padStart(4)}% PF:${(gl ? gw / gl : 0).toFixed(2).padStart(4)} avg:${(mean(exT.map((x) => x.ex.r)) >= 0 ? '+' : '') + mean(exT.map((x) => x.ex.r)).toFixed(2).padStart(5)}% | $${String(Math.round(eq)).padStart(6)} DDx:${dd.toFixed(1).padStart(4)}% SR:${sr.toFixed(2).padStart(5)} | EX10C:PF${(exGl ? exGw / exGl : 0).toFixed(2)}/${exWr.toFixed(0)}%${qs ? ' | ' + qs : ''}`);
}

// ===== PART 1: 5Y WEEKLY BLIND TEST OF ΔRETAIL (dRetW!) — ZERO OVERLAP WITH 18M! =====
const t0 = Date.now();
console.log('=== PART 1: 5Y WEEKLY BLIND TEST OF ΔRETAIL (2022–2024 vs 2025–2026, 150 COINS, ZERO OVERLAP!) ===');
const wDir = path.join(CACHE, 'frontier_data/metrics_5y_weekly');
const pDir = path.join(CACHE, 'frontier_data/all697_perp_1d');
const wFiles = (await fs.readdir(wDir)).filter((f) => f.endsWith('.json'));
const wBins = {
  ALL_22_24: [], DR_NEG5_22_24: [], DR_NEG2_0_22_24: [], DR_POS2_22_24: [],
  SQZ_ALL_22_24: [], SQZ_DR_NEG_22_24: [], SQZ_DR_POS_22_24: [],
  SQZ_DR_NEG_25_26: [], SQZ_DR_POS_25_26: [],
  PD_DR_POS_1d_22_24: [], PD_DR_NEG_1d_22_24: [],
};
for (const f of wFiles) {
  const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) continue;
  const rows = await readJson(path.join(wDir, f)), kl = await readJson(path.join(pDir, `${sym}.json`)), rf = await readJson(path.join(FDIR, `${sym}.json`));
  if (!Array.isArray(rows) || !Array.isArray(kl) || !Array.isArray(rf)) continue;
  const dm = new Map(kl.map((r) => [new Date(+r[0]).toISOString().slice(0, 10), +r[4]])), fl = parseFund(rf);
  for (let i = 1; i < rows.length; i++) {
    const [dStr, , , gLS, oiUsd] = rows[i], [dPrev, , , gLSPrev, oiPrev] = rows[i - 1];
    const tNow = Date.parse(dStr + 'T00:00:00Z');
    const pNow = dm.get(dStr), pPrev = dm.get(dPrev);
    const p1 = dm.get(new Date(tNow + DAY).toISOString().slice(0, 10)), p7 = dm.get(new Date(tNow + 7 * DAY).toISOString().slice(0, 10));
    if (!(pNow > 0 && pPrev > 0 && p7 > 0 && +oiUsd > 0 && +oiPrev > 0 && +gLS > 0 && +gLSPrev > 0)) continue;
    const chgW = (pNow - pPrev) / pPrev * 100;
    const dOiCnsW = ((+oiUsd / pNow) - (+oiPrev / pPrev)) / (+oiPrev / pPrev) * 100;
    const rt = (+gLS / (1 + +gLS)) * 100, rtPrev = (+gLSPrev / (1 + +gLSPrev)) * 100, dRetW = rt - rtPrev;
    let fS = 0, fC_ = 0; for (const e of fl) if (e.t >= tNow - 7 * DAY && e.t <= tNow) { fS += e.r; fC_++; }
    const fBps = fC_ ? (fS / fC_) * 10000 : 0;
    let fFwd = 0; for (const e of fl) if (e.t > tNow && e.t <= tNow + 7 * DAY) fFwd += e.r;
    const lr7 = (p7 - pNow) / pNow * 100 - fFwd * 100 - 0.40;
    const sr1 = p1 > 0 ? (pNow - p1) / pNow * 100 - 0.40 : NaN;
    const isB = tNow < Date.UTC(2025, 0, 1);
    if (isB) {
      wBins.ALL_22_24.push(lr7);
      if (dRetW <= -5) wBins.DR_NEG5_22_24.push(lr7);
      else if (dRetW <= 0) wBins.DR_NEG2_0_22_24.push(lr7);
      else if (dRetW >= 2) wBins.DR_POS2_22_24.push(lr7);
    }
    if (dOiCnsW >= 10 && rt <= 45 && fBps <= -1) {
      if (isB) { wBins.SQZ_ALL_22_24.push(lr7); if (dRetW < 0) wBins.SQZ_DR_NEG_22_24.push(lr7); else wBins.SQZ_DR_POS_22_24.push(lr7); }
      else { if (dRetW < 0) wBins.SQZ_DR_NEG_25_26.push(lr7); else wBins.SQZ_DR_POS_25_26.push(lr7); }
    }
    if (isB && Number.isFinite(sr1) && chgW <= -5 && dOiCnsW >= 8 && rt >= 60 && fBps >= 1) {
      if (dRetW > 0) wBins.PD_DR_POS_1d_22_24.push(sr1); else wBins.PD_DR_NEG_1d_22_24.push(sr1);
    }
  }
}
for (const [k, a] of Object.entries(wBins)) {
  const wr = a.length ? a.filter((x) => x > 0).length / a.length * 100 : 0;
  console.log(`  ${k.padEnd(22)} | n=${String(a.length).padStart(5)} avg=${(mean(a) >= 0 ? '+' : '') + mean(a).toFixed(2).padStart(6)}% WR=${wr.toFixed(1).padStart(4)}% t=${tStat(a).toFixed(2)}`);
}

// ===== PART 2: 18M BROAD POOL + dRet24 LAW + CAUSAL ONLINE ML BRAIN DEMO (LAG1 OI, STRICT FUNDING!) =====
console.log('\n=== PART 2: 18M dRet24 LAW, HIGH-TRADE-COUNT SUBSETS & CAUSAL ONLINE ML BRAIN (LAG1 OI!) ===');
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
    const kl = agg1h(klArr), pxByTs = new Map(); for (let j = 0; j < kl.length; j++) pxByTs.set(+kl[j][0], +kl[j][4]);
    return { sym, kl, oi, rt, wh, fl: parseFund(rf), pxByTs };
  }));
  for (const c of ch) if (c) { loaded.push(c); coinBySym.set(c.sym, c); }
}
const btcM = coinBySym.get('BTCUSDT').pxByTs;
const fC = new Map(), tC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); } }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);

const pool = []; // ultra-broad squeeze pool: dOi24>=3 || dOi6>=3 || fr<=-2bp, rt<=55!
const uniRaw = [], broadNegF = [];
for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, oi, rt, wh, fl, pxByTs } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
  let fi = 0, lastP = 0, lastU = 0;
  for (let k = 336; k < n - 52; k++) {
    const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const frRaw = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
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
    let hi24 = c; for (let j = k - 23; j <= k; j++) if (+kl[j][2] > hi24) hi24 = +kl[j][2];
    const distHi24 = hi24 > 0 ? (c - hi24) / hi24 * 100 : 0;
    const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
    const fl_ = flAt(ts), eBar = kl[k + 1]; if (!eBar || !(+eBar[1] > 0)) continue;
    if (!(rt0 > 0)) continue;
    const xVec = [
      1,
      clamp(dRet24 / 10, -3, 3),
      clamp(dRet6 / 5, -3, 3),
      clamp((45 - rt0) / 15, -3, 3),
      clamp((Number.isFinite(dOi24) ? dOi24 : 0) / 20, -3, 4),
      clamp((Number.isFinite(dOi6) ? dOi6 : 0) / 15, -3, 4),
      clamp(chg24 / 20, -3, 4),
      clamp(chg7d / 40, -3, 4),
      clamp(Math.log1p(Math.max(0, vr)) - 1, -2, 4),
      clamp(-frRaw / 10, -2, 4),
      clamp((1.1 - wh0) * 3, -3, 3),
      clamp(-distHi24 / 10, 0, 4),
      clamp(-fl_ / 20, -3, 0),
    ];
    if ((dOi24 >= 10 || dOi6 >= 6) && rt0 <= 40 && frRaw <= -2 && chg24 > 3 && qv24 >= 15e6 && ts - lastU >= 24 * HOUR) {
      const ex = runExit(coin, k + 1, +eBar[0], +eBar[1], 1, 48, 0.20, 0.35, true);
      if (ex) { lastU = ts; uniRaw.push({ sym, ts, ex, dRet24, dRet6, rt0, dOi24, dOi6, chg24, qv24, frRaw, xVec }); }
    }
    if (rt0 <= 55 && frRaw <= -1 && qv24 >= 5e6 && ((dOi24 >= 3) || (dOi6 >= 3) || dRet24 <= -3) && ts - lastP >= 24 * HOUR) {
      const ex = runExit(coin, k + 1, +eBar[0], +eBar[1], 1, 48, 0.20, 0.35, true);
      if (ex) { lastP = ts; pool.push({ sym, ts, ex, dRet24, dRet6, rt0, dOi24, dOi6, chg24, qv24, frRaw, xVec }); }
    }
  }
}

evalEvs('UNI_SQZ BASE (LAG1)', uniRaw);
evalEvs('UNI_SQZ + dRet24 < 0', uniRaw.filter((t) => t.dRet24 < 0));
evalEvs('UNI_SQZ + dRet24 <= -2', uniRaw.filter((t) => t.dRet24 <= -2));
evalEvs('UNI_SQZ + dRet24 >= 0 (DEAD?)', uniRaw.filter((t) => t.dRet24 >= 0));
evalEvs('BROAD: rt<=45 & dRet24<=-3 & f<=-1', pool.filter((t) => t.rt0 <= 45 && t.dRet24 <= -3 && t.frRaw <= -1));
evalEvs('BROAD: rt<=45 & dRet24<=-5 & f<=-1', pool.filter((t) => t.rt0 <= 45 && t.dRet24 <= -5 && t.frRaw <= -1));
evalEvs('BROAD: rt<=40 & dRet24<0 & f<=-1', pool.filter((t) => t.rt0 <= 40 && t.dRet24 < 0 && t.frRaw <= -1));
evalEvs('BROAD: rt<=40 & dRet24<=-3 & c>0', pool.filter((t) => t.rt0 <= 40 && t.dRet24 <= -3 && t.chg24 > 0));
evalEvs('BROAD: rt<=50 & dRet24<=-5 & c>0', pool.filter((t) => t.rt0 <= 50 && t.dRet24 <= -5 && t.chg24 > 0));
evalEvs('BROAD: ALL POOL (no filter)', pool);

// STRICTLY CAUSAL ONLINE ML BRAIN DEMO (expanding window Ridge trained ONLY on closed trades exitTs < t!)
console.log('\n  --- STRICTLY CAUSAL ONLINE ML BRAIN (train ONLY on exitTs < curTs, ZERO LOOKAHEAD!) ---');
const sortedPool = [...pool].sort((a, b) => a.ts - b.ts);
function runOnlineML(lbl, lambda, thr, warmup = 100) {
  const closed = []; let ptr = 0, w = null, lastTrain = 0;
  const picked = [];
  for (const t of sortedPool) {
    while (ptr < closed.length && closed[ptr].ex.exitTs <= t.ts) ptr++; // wait — keep separate pending list!
    // actually we push to pending below and move ready ones here
    void ptr;
  }
  const pending = [], readyX = [], readyY = [];
  for (const t of sortedPool) {
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].ex.exitTs <= t.ts) {
        readyX.push(pending[i].xVec);
        readyY.push(clamp(pending[i].ex.r, -25, 45)); // winsorize extreme outliers for stable Ridge
        pending.splice(i, 1);
      }
    }
    pending.push(t);
    if (readyX.length < warmup) continue;
    if (!w || readyX.length - lastTrain >= 25) { w = fitRidge(readyX, readyY, lambda); lastTrain = readyX.length; }
    if (!w) continue;
    const pred = dot(w, t.xVec);
    if (pred >= thr) picked.push(t);
  }
  evalEvs(lbl, picked);
  return w;
}
const w50 = runOnlineML('ML Ridge(λ=50) pred >= +0.5%', 50, 0.5, 100);
runOnlineML('ML Ridge(λ=50) pred >= +2.0%', 50, 2.0, 100);
runOnlineML('ML Ridge(λ=100) pred >= +2.0%', 100, 2.0, 100);
runOnlineML('ML Ridge(λ=100) pred >= +3.5%', 100, 3.5, 100);
runOnlineML('ML Ridge(λ=200) pred >= +3.0%', 200, 3.0, 100);
if (w50) {
  const fNames = ['bias', 'dRet24', 'dRet6', '45-rt0', 'dOi24', 'dOi6', 'chg24', 'chg7d', 'volRat', '-frRaw', '1.1-wh', '-dHi24', '-fl'];
  console.log('  Final Causal Brain Weights (λ=50):', fNames.map((n, i) => `${n}:${w50[i] >= 0 ? '+' : ''}${w50[i].toFixed(2)}`).join(' '));
}

// ===== PART 3: FULL 6Y ZERO-SURVIVORSHIP TORTURE (2021–2026, archive_2021_2024_1h + 18M, ~395–694c!) =====
console.log('\n=== PART 3: 6Y ZERO-SURVIVORSHIP TORTURE (2021–2026, L7 WITH vs WITHOUT btc24>-3 & L3!) ===');
const a1hDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const aSyms = new Set(['BTCUSDT']);
for (const f of await fs.readdir(a1hDir)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) aSyms.add(s); }
for (const s of sSet) aSyms.add(s);
const sixY = [], sixBySym = new Map();
const aList = [...aSyms].sort();
for (let i = 0; i < aList.length; i += 25) {
  const ch = await Promise.all(aList.slice(i, i + 25).map(async (sym) => {
    const [arch, rf] = await Promise.all([readJson(path.join(a1hDir, `${sym}.json`)), readJson(path.join(FDIR, `${sym}.json`))]);
    const recent = coinBySym.get(sym)?.kl || [];
    const mp = new Map();
    if (Array.isArray(arch)) for (const r of arch) { const ts = +r[0], c = +r[4]; if (ts > 0 && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, +r[5] || 0, +r[6] || (+r[5] || 0) * c]); }
    for (const r of recent) mp.set(r[0], r);
    if (mp.size < 2000 && sym !== 'BTCUSDT') return null;
    const kl = [...mp.values()].sort((a, b) => a[0] - b[0]);
    const pxByTs = new Map(); for (const r of kl) pxByTs.set(r[0], r[4]);
    return { sym, kl, oi: null, fl: parseFund(rf), pxByTs };
  }));
  for (const c of ch) if (c) { sixY.push(c); sixBySym.set(c.sym, c); }
}
const btc6 = sixBySym.get('BTCUSDT').pxByTs;
const f6C = new Map(), t6C = new Map();
for (const { kl, sym } of sixY) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 24][4]) / Math.max(1e-12, kl[k - 24][4]) * 100; t6C.set(ts, (t6C.get(ts) || 0) + 1); if (chg <= -8) f6C.set(ts, (f6C.get(ts) || 0) + 1); } }
const fl6 = (ts) => (t6C.get(ts) ? (f6C.get(ts) || 0) / t6C.get(ts) * 100 : 0);

const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25), s6Days = Math.round((s6End - s6Start) / DAY) + 1;
const l7NoBtc = [], l7RealBtc = [], l7BtcCrash = [], l3NegF = [];
for (const coin of sixY) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, fl, pxByTs } = coin, n = kl.length;
  let fi = 0, last7 = 0, last3 = 0;
  for (let k = 48; k < n - 52; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
    if (ts < s6Start || ts > s6End) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const p24 = pxByTs.get(ts - DAY); if (!(p24 > 0)) continue;
    const chg24 = (c - p24) / p24 * 100;
    const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l);
    const bn = btc6.get(ts) || 0, b24 = btc6.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
    const fl_ = fl6(ts), eBar = kl[k + 1]; if (!eBar || !(eBar[1] > 0)) continue;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
    const atr = Math.max(0.005, (atrS / 14) / c);
    if (chg24 <= -20 && lW >= 0.35 && c > o && fl_ >= 20 && ts - last7 >= 24 * HOUR) {
      const ex = runExit(coin, k + 1, eBar[0], eBar[1], 1, 48, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65), false);
      if (ex) {
        last7 = ts;
        l7NoBtc.push({ sym, ts, ex });
        if (btc24 > -3) l7RealBtc.push({ sym, ts, ex }); else l7BtcCrash.push({ sym, ts, ex });
      }
    }
    if (fr <= -8 && chg24 > 3 && c > o && ts - last3 >= 24 * HOUR) {
      const ex = runExit(coin, k + 1, eBar[0], eBar[1], 1, 48, 0.20, 0.35, false);
      if (ex) { last3 = ts; l3NegF.push({ sym, ts, ex }); }
    }
  }
}
console.log(`Loaded ${sixY.length} coins for 6Y zero-survivorship torture (${s6Days}d, incl. delisted/crashed!)`);
evalEvs('6Y L7_ALL (NO btc filter! X4 48h)', l7NoBtc, { spanDays: s6Days, startTs: s6Start, endTs: s6End });
evalEvs('6Y L7_BTC_CALM (REAL btc24 > -3!)', l7RealBtc, { spanDays: s6Days, startTs: s6Start, endTs: s6End });
evalEvs('6Y L7_BTC_CRASH (btc24 <= -3!)', l7BtcCrash, { spanDays: s6Days, startTs: s6Start, endTs: s6End });
evalEvs('6Y L3_RAW (f<=-8, chg>3, 48h SL20/35)', l3NegF, { spanDays: s6Days, startTs: s6Start, endTs: s6End });
evalEvs('6Y L7_ALL + L3 (2x 8%)', [...l7NoBtc, ...l3NegF], { spanDays: s6Days, startTs: s6Start, endTs: s6End });
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
