/**
 * PHASE 49 — 20-THEORY WINNER-VS-LOSER SIGNAL ENGINE LAB (MEGA_7Y, ZERO LOOKAHEAD)
 *
 * Tests 20 orthogonal theories across 5 families directly on top of BOTH winning portfolios:
 *   - `SUPER-X2` (50% V7 + 50% V3 + C1 DROP50 <= 20% + T1-10 <= 20%, <= 1.0x)
 *   - `SUPER-X3` (37.5% V7 + 37.5% V3 + 25% CARRY_1_45 + C1 DROP50 <= 20% + T1-10 <= 20%, <= 1.0x)
 *
 * Families:
 *   A (T01-T04): Multi-signal agreement & crowded funding guards
 *   B (T05-T09): Market structure, Kaufman ER, volatility/beta traps, mom exhaustion
 *   C (T10-T12): Volume participation, blow-off traps, Amihud illiquidity
 *   D (T13-T16): Market-wide regime (dispersion, BTC SMA50), persistence, sharper tilt
 *   E (T17-T20): STRICTLY CAUSAL expanding purged walk-forward ML (Logistic, Huber EV,
 *                Boosted Decision Stumps, & Disaster-Leg Risk Filter P(ret < -15%))!
 *
 * Anti-cheat: every ML model only trains on legs matured at `t <= di - 8` (zero lookahead!).
 * Every filter reports FULL 7Y, H1/H2, 2025+, 2026, & pure leg-level WR / bps/d separation!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeRv20Pct, computeBetaVsBtc } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';

const BASE = path.join(os.homedir(), 'token_scanner_cache');
const P1D_DIR = path.join(BASE, 'mega_7y', '1d');
const FUND_DIR = path.join(BASE, 'mega_7y', 'funding');
const STABLES = new Set(['USDCUSDT','BUSDUSDT','TUSDUSDT','FDUSDUSDT','USDPUSDT','EURUSDT','DAIUSDT','USTCUSDT','PAXGUSDT','XAUTUSDT','BTCDOMUSDT','DEFIUSDT']);
const MAJORS = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','LINKUSDT','LTCUSDT','AVAXUSDT'];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const medOf = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    [M[i], M[piv]] = [M[piv], M[i]];
    const div = M[i][i] || 1e-9;
    for (let c = i; c <= n; c++) M[i][c] /= div;
    for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i]; for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; }
  }
  return M.map((row) => row[n]);
}

function fitHuber(X, y, lam = 200, delta = 0.06, iters = 4) {
  const D = X[0].length;
  const fitW = (w) => {
    const XtX = Array.from({ length: D + 1 }, (_, r) => Array.from({ length: D + 1 }, (_, c) => (r === c && r < D ? lam : 0)));
    const Xty = new Float64Array(D + 1);
    for (let i = 0; i < X.length; i++) {
      const wi = w ? w[i] : 1, yi = y[i], row = X[i];
      for (let r = 0; r < D; r++) {
        Xty[r] += wi * row[r] * yi;
        for (let c = 0; c < D; c++) XtX[r][c] += wi * row[r] * row[c];
        XtX[r][D] += wi * row[r]; XtX[D][r] += wi * row[r];
      }
      Xty[D] += wi * yi; XtX[D][D] += wi;
    }
    return solveLinear(XtX, Array.from(Xty));
  };
  let beta = fitW(null);
  for (let it = 0; it < iters; it++) {
    const w = new Float64Array(X.length);
    for (let i = 0; i < X.length; i++) {
      let p = beta[D]; for (let j = 0; j < D; j++) p += beta[j] * X[i][j];
      const ar = Math.abs(y[i] - p);
      w[i] = ar <= delta ? 1 : delta / ar;
    }
    beta = fitW(w);
  }
  return beta;
}

function fitLogistic(X, y, lam = 80, iters = 45) {
  const D = X[0].length;
  const w = new Float64Array(D);
  const p0 = Math.max(0.05, Math.min(0.95, mean(y)));
  let b = Math.log(p0 / (1 - p0));
  for (let ep = 0; ep < iters; ep++) {
    const gw = new Float64Array(D); let gb = 0;
    for (let i = 0; i < X.length; i++) {
      let z = b; for (let j = 0; j < D; j++) z += w[j] * X[i][j];
      const e = sigmoid(z) - y[i]; gb += e;
      for (let j = 0; j < D; j++) gw[j] += e * X[i][j];
    }
    b -= 0.15 * (gb / X.length);
    for (let j = 0; j < D; j++) w[j] -= 0.15 * ((gw[j] + lam * w[j]) / X.length);
  }
  return { w, b };
}

function fitBoostedStumps(X, y, nStumps = 12, lr = 0.12) {
  const n = X.length, D = X[0].length;
  const base = mean(y);
  const res = y.map((v) => v - base);
  const stumps = [];
  // Quantile thresholds per feature (5 cuts -> fast & regularized!)
  const cuts = Array.from({ length: D }, (_, j) => {
    const col = X.map((r) => r[j]).sort((a, b) => a - b);
    return [0.15, 0.35, 0.5, 0.65, 0.85].map((q) => col[Math.floor(q * (n - 1))]);
  });
  for (let t = 0; t < nStumps; t++) {
    let best = { err: Infinity, j: 0, thr: 0, l: 0, r: 0 };
    for (let j = 0; j < D; j++) {
      for (const thr of cuts[j]) {
        let ls = 0, lc = 0, rs = 0, rc = 0;
        for (let i = 0; i < n; i++) {
          if (X[i][j] <= thr) { ls += res[i]; lc++; } else { rs += res[i]; rc++; }
        }
        if (lc < 40 || rc < 40) continue;
        const lv = ls / (lc + 20), rv = rs / (rc + 20); // L2 leaf shrinkage!
        const gain = -(ls * lv + rs * rv);
        if (gain < best.err) best = { err: gain, j, thr, l: lv, r: rv };
      }
    }
    if (!Number.isFinite(best.err)) break;
    stumps.push(best);
    for (let i = 0; i < n; i++) res[i] -= lr * (X[i][best.j] <= best.thr ? best.l : best.r);
  }
  return { base, lr, stumps };
}
const predStumps = (m, x) => m.base + m.lr * m.stumps.reduce((s, st) => s + (x[st.j] <= st.thr ? st.l : st.r), 0);

function stats(rets, daysSub, startDay = null) {
  const i0 = startDay ? Math.max(0, daysSub.findIndex((d) => d >= startDay)) : 0;
  const rs = rets.slice(i0), ds = daysSub.slice(i0);
  let eq = 10_000, pk = 10_000, dd = 0;
  for (let i = 0; i < rs.length; i++) { eq *= 1 + rs[i]; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); }
  const cagr = (Math.pow(eq / 10_000, 365 / rs.length) - 1) * 100;
  const srOf = (a) => std(a) > 1e-9 ? (mean(a) / std(a)) * Math.sqrt(365) : 0;
  const h = Math.floor(rs.length / 2);
  const i25 = ds.findIndex((d) => d >= '2025-01-01');
  const i26 = ds.findIndex((d) => d >= '2026-01-01');
  return {
    eq, cagr, dd: dd * 100, sr: srOf(rs), h1: srOf(rs.slice(0, h)), h2: srOf(rs.slice(h)),
    cal: dd > 0 ? cagr / (dd * 100) : 0,
    sr25: i25 >= 0 ? srOf(rs.slice(i25)) : 0, sr26: i26 >= 0 ? srOf(rs.slice(i26)) : 0
  };
}

async function main() {
  const pFiles = (await fs.readdir(P1D_DIR)).filter((x) => x.endsWith('.json') && !STABLES.has(x.replace('.json', '')));
  const perp = {}, fund = {}, lastDayBySym = {}, daySet = new Set();
  for (const f of pFiles) {
    const s = f.replace('.json', ''), arr = JSON.parse(await fs.readFile(path.join(P1D_DIR, f), 'utf8'));
    if (!arr.length) continue; const dm = {}; let lastDk = '';
    for (const r of arr) {
      const dk = new Date(r[0]).toISOString().slice(0, 10);
      dm[dk] = { o: r[1], h: r[2], l: r[3], c: r[4], qv: r[5], cvd: r[5] > 0 ? (2 * r[7] - r[5]) / r[5] : NaN, clv: r[2] > r[3] ? (2 * r[4] - r[2] - r[3]) / (r[2] - r[3]) : NaN };
      if (dk > lastDk) lastDk = dk;
      daySet.add(dk);
    }
    perp[s] = dm; lastDayBySym[s] = lastDk;
    try { const fa = JSON.parse(await fs.readFile(path.join(FUND_DIR, f), 'utf8')); const fm = {}; for (const [ts, rt] of fa) { const dk = new Date(ts).toISOString().slice(0, 10); fm[dk] = (fm[dk] || 0) + Number(rt || 0); } fund[s] = fm; } catch { fund[s] = {}; }
  }
  const days = [...daySet].sort(), symsAll = Object.keys(perp).filter((s) => s !== 'BTCUSDT').sort();
  const startIdx = days.findIndex((d) => d >= '2020-03-01');
  const daysSub = days.slice(startIdx, days.length - 1);
  const archiveEnd = days[days.length - 1];

  const mainPools = new Array(days.length).fill(null);
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], cands = [];
    for (const s of symsAll) {
      const r = perp[s][dk]; if (!r || !(r.c > 0) || r.qv < 3e6) continue;
      let q = 0, n = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const rk = perp[s][days[k]]; if (rk) { q += rk.qv; n++; } }
      if (n >= 5) cands.push([q / n, s]);
    }
    cands.sort((a, b) => b[0] - a[0]); mainPools[di] = cands.slice(0, 75);
  }
  const buildZ = (fn) => {
    const out = new Array(days.length).fill(null);
    for (let di = Math.max(0, startIdx - 30); di < days.length - 1; di++) {
      const top = mainPools[di] || mainPools[startIdx] || [], vals = [];
      for (const [, s] of top) { const v = fn(s, di); if (Number.isFinite(v)) vals.push([v, s]); }
      if (vals.length < 8) continue;
      const raw = vals.map((x) => x[0]), med = medOf(raw), mad = Math.max(1e-5, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826);
      const m = new Map(); for (const [v, s] of vals) m.set(s, Math.max(-4, Math.min(4, (v - med) / mad))); out[di] = m;
    }
    return out;
  };
  const zCvd = buildZ((s, di) => perp[s][days[di]]?.cvd ?? NaN);
  const zClv = buildZ((s, di) => perp[s][days[di]]?.clv ?? NaN);
  const evalM = (zMap, s, di) => {
    let vs = 0, ws = 0;
    for (const [hl, wt] of [[3, 0.25], [7, 0.50], [21, 0.25]]) {
      const dec = Math.exp(-Math.LN2 / hl); let num = 0, den = 0, cnt = 0;
      for (let d = 0; d < 28 && di - d >= 0; d++) { const v = zMap[di - d]?.get(s); if (!Number.isFinite(v)) continue; const w = Math.pow(dec, d); num += w * v; den += w; cnt++; }
      if (cnt < 7 || den <= 0) return NaN; vs += wt * (num / den); ws += wt;
    }
    return vs / ws;
  };

  // Precompute BTC SMA50, cross-sectional dispersion, T1-10, and real C1 DROP50
  const btcBelowSma50 = new Array(days.length).fill(false);
  const xsDisp = new Array(days.length).fill(0.08);
  const dispHist = [];
  const xsDispLow20 = new Array(days.length).fill(false);
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di];
    const bcs = []; for (let k = Math.max(0, di - 49); k <= di; k++) { const c = perp.BTCUSDT?.[days[k]]?.c; if (c > 0) bcs.push(c); }
    if (bcs.length >= 50) btcBelowSma50[di] = bcs[bcs.length - 1] < mean(bcs);
    const rs7 = [];
    for (const [, s] of mainPools[di] || []) {
      const c0 = perp[s][dk]?.c, c7 = perp[s][days[Math.max(0, di - 7)]]?.c;
      if (c0 > 0 && c7 > 0) rs7.push(c0 / c7 - 1);
    }
    const dsp = rs7.length >= 10 ? std(rs7) : 0.08;
    xsDisp[di] = dsp; dispHist.push(dsp);
    if (dispHist.length >= 60) {
      const win = dispHist.slice(-90).sort((a, b) => a - b);
      xsDispLow20[di] = dsp <= win[Math.floor(win.length * 0.20)];
    }
  }
  const t1Rets = [], t1Exp = [];
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], nextDk = days[di + 1]; let wSum = 0, pnl = 0;
    for (const m of MAJORS) {
      const d0 = perp[m]?.[dk], d1 = perp[m]?.[nextDk]; if (!d0 || !d1 || !(d0.c > 0)) continue;
      const cs = []; for (let k = Math.max(0, di - 49); k <= di; k++) { const c = perp[m]?.[days[k]]?.c; if (c > 0) cs.push(c); }
      if (cs.length < 50) continue;
      if (d0.c > mean(cs)) {
        const rvAnn = Math.max(0.25, (computeRv20Pct(cs.slice(-21), 1.0) / 100) * Math.sqrt(365));
        const w = 0.10 * Math.min(1, 0.25 / rvAnn); wSum += w; pnl += w * (d1.c / d0.c - 1);
      }
    }
    t1Rets.push(pnl); t1Exp.push(wSum);
  }
  const c1Rets = [], c1Active = []; let epRem = 0, epLegs = [];
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], nextDk = days[di + 1];
    if (epRem === 0) {
      const top = mainPools[di] || []; let fl = 0, tot = 0; const drops = [];
      for (const [, s] of top) {
        const c0 = perp[s][dk]?.c, c1 = perp[s][days[Math.max(0, di - 1)]]?.c;
        if (!(c0 > 0) || !(c1 > 0)) continue; const r = c0 / c1 - 1; tot++; if (r <= -0.15) { fl++; drops.push({ r, s }); }
      }
      if (tot >= 15 && fl / tot >= 0.15) { drops.sort((a, b) => a.r - b.r); epLegs = drops.slice(0, 50).map((x) => x.s); epRem = 2; }
    }
    c1Active.push(epRem > 0);
    if (epRem > 0 && epLegs.length) {
      const wCoin = Math.min(0.50 / epLegs.length, 0.025); let r = 0;
      for (const s of epLegs) {
        const d0 = perp[s][dk], d1 = perp[s][nextDk];
        if (d0 && d1 && d0.c > 0) r += wCoin * Math.max(-1, d1.c / d0.c - 1);
        else if (d0 && !d1 && lastDayBySym[s] === dk && dk < archiveEnd) r += wCoin * -1.0;
      }
      c1Rets.push(r); epRem--;
    } else c1Rets.push(0);
  }

  // Precompute rich ZERO-LOOKAHEAD candidate features per (di, sym) once! (fast!)
  console.log('Precomputing 12-feature zero-lookahead candidate table across 7Y...');
  const dayCandList = new Array(days.length).fill(null);
  const dayCarryList = new Array(days.length).fill(null);
  for (let di = startIdx; di < days.length - 1; di++) {
    const dk = days[di], top = mainPools[di] || [];
    const bcs = []; for (let k = Math.max(0, di - 30); k <= di; k++) { const c = perp.BTCUSDT?.[days[k]]?.c; if (c > 0) bcs.push(c); }
    const rows = [], cry = [];
    for (const [qv7, s] of top) {
      const d0 = perp[s][dk]; if (!d0 || !(d0.c > 0)) continue;
      const cvdZ = evalM(zCvd, s, di);
      const clvZ = evalM(zClv, s, di);
      const cs = []; let pk21 = 0, path14 = 0, tr5 = 0, tr20 = 0, qv3 = 0, qv20 = 0, qv20n = 0, amiSum = 0, amiN = 0;
      for (let k = Math.max(0, di - 20); k <= di; k++) {
        const rk = perp[s][days[k]], rp = perp[s][days[Math.max(0, k - 1)]];
        if (!rk || !(rk.c > 0)) continue;
        cs.push(rk.c); if (rk.h > pk21) pk21 = rk.h;
        if (k >= di - 13 && rp?.c > 0) path14 += Math.abs(rk.c - rp.c);
        const rng = rk.h > rk.l ? (rk.h - rk.l) / rk.c : 0;
        tr20 += rng; if (k >= di - 4) tr5 += rng;
        if (rk.qv > 0) { qv20 += rk.qv; qv20n++; if (k >= di - 2) qv3 += rk.qv; }
        if (rk.qv > 0 && rp?.c > 0) { amiSum += Math.abs(rk.c / rp.c - 1) / (rk.qv / 1e7); amiN++; }
      }
      const rv = computeRv20Pct(cs, 3.0);
      const beta = computeBetaVsBtc(cs, bcs);
      const c1 = perp[s][days[Math.max(0, di - 1)]]?.c || d0.c;
      const c7 = perp[s][days[Math.max(0, di - 7)]]?.c || d0.c;
      const c14 = perp[s][days[Math.max(0, di - 14)]]?.c || d0.c;
      const ret1 = d0.c / c1 - 1, ret7 = d0.c / c7 - 1;
      const er14 = path14 > 0 ? Math.abs(d0.c - c14) / path14 : 0.25;
      const atrRatio = tr20 > 0 ? (tr5 / 5) / (tr20 / 20) : 1;
      const qvRatio = qv20n > 0 && qv20 > 0 ? (qv3 / 3) / (qv20 / qv20n) : 1;
      const qvSpike = qv20n > 0 && qv20 > 0 ? d0.qv / (qv20 / qv20n) : 1;
      const f1 = Number.isFinite(fund[s]?.[dk]) ? fund[s][dk] : 0;
      const fAvg7 = (() => { let sm = 0, cn = 0; for (let k = Math.max(0, di - 6); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sm += v; cn++; } } return cn ? sm / cn : 0; })();
      const ami = amiN ? amiSum / amiN : 0;
      const hug = pk21 > 0 && d0.c >= pk21 * 0.95;
      if (Number.isFinite(cvdZ)) {
        const z = Number.isFinite(clvZ) ? 0.85 * cvdZ + 0.15 * clvZ : cvdZ;
        const cvdPrev = evalM(zCvd, s, Math.max(0, di - 1));
        const clvPrev = evalM(zClv, s, Math.max(0, di - 1));
        const zPrev = Number.isFinite(cvdPrev) ? (Number.isFinite(clvPrev) ? 0.85 * cvdPrev + 0.15 * clvPrev : cvdPrev) : NaN;
        rows.push({ s, z, zPrev, cvdZ, clvZ: Number.isFinite(clvZ) ? clvZ : 0, rv, beta, qv7, ret1, ret7, er14, atrRatio, qvRatio, qvSpike, f1, fAvg7, ami, hug, distPk: pk21 > 0 ? (d0.c / pk21 - 1) : 0 });
      }
      if (Number.isFinite(fund[s]?.[dk])) {
        let sm = 0, cn = 0; for (let k = Math.max(0, di - 44); k <= di; k++) { const v = fund[s]?.[days[k]]; if (Number.isFinite(v)) { sm += v; cn++; } }
        if (cn >= 20) cry.push({ s, val: -(fund[s][dk] - sm / cn), rv, beta, qv7, ret1, ret7, er14, atrRatio, qvRatio, qvSpike, f1, fAvg7, ami, hug: false, distPk: pk21 > 0 ? (d0.c / pk21 - 1) : 0, cvdZ: Number.isFinite(cvdZ) ? cvdZ : 0, clvZ: Number.isFinite(clvZ) ? clvZ : 0, zPrev: NaN });
      }
    }
    if (cry.length >= 12) {
      const raw = cry.map((x) => x.val), med = medOf(raw), mad = Math.max(1e-7, medOf(raw.map((v) => Math.abs(v - med))) * 1.4826);
      for (const x of cry) x.z = Math.max(-4, Math.min(4, (x.val - med) / mad));
    }
    // Cross-sectional thresholds (strictly day di, zero lookahead!)
    const rvs = rows.map((x) => x.rv).sort((a, b) => a - b);
    const amis = rows.map((x) => x.ami).sort((a, b) => a - b);
    const rv85 = rvs.length ? rvs[Math.floor(rvs.length * 0.85)] : 99;
    const ami80 = amis.length ? amis[Math.floor(amis.length * 0.80)] : 99;
    for (const x of rows) { x.rv85 = rv85; x.ami80 = ami80; }
    for (const x of cry) { x.rv85 = rv85; x.ami80 = ami80; }
    dayCandList[di] = rows;
    dayCarryList[di] = cry;
  }

  // Feature vector builder for ML (12 strictly entry-time features!)
  const toFeat = (x, sign, di) => [
    sign * x.z,                                 // signal strength aligned w/ side
    sign * x.cvdZ,                              // pure CVD flow aligned
    sign * x.clvZ,                              // pure CLV aligned
    sign * x.ret7,                              // 7d mom aligned (+ = chasing!)
    sign * x.ret1,                              // 1d mom aligned
    x.rv / 10,                                  // volatility
    x.beta,                                     // beta vs BTC
    x.er14,                                     // Kaufman efficiency ratio
    Math.log1p(Math.max(0, x.qvRatio)),         // participation ratio
    sign * x.f1 * 100,                          // crowded funding (+ = paying funding!)
    x.distPk,                                   // distance from 21d high
    sign * (btcBelowSma50[di] ? -1 : 1)         // regime alignment w/ BTC trend
  ];

  // Collect realized forward 5d leg returns for STRICTLY CAUSAL expanding ML (train ONLY on matured legs di <= t-8!)
  const featSamples = []; // { openDi, matureDi, x, ret, isWin, isDisaster }
  for (let di = startIdx; di < days.length - 8; di++) {
    const sc = [...(dayCandList[di] || [])].sort((a, b) => a.z - b.z);
    if (sc.length < 12) continue;
    const k = Math.max(2, Math.floor(sc.length * 0.15));
    const legs = [...sc.slice(-k).map((x) => [x, 1]), ...sc.filter((x) => !x.hug).slice(0, k).map((x) => [x, -1])];
    const d0k = days[di], d5k = days[di + 5];
    for (const [x, sign] of legs) {
      const p0 = perp[x.s][d0k]?.c, p5 = perp[x.s][d5k]?.c;
      if (!(p0 > 0) || !(p5 > 0)) continue;
      let r = sign > 0 ? (p5 / p0 - 1) : (1 - p5 / p0);
      // Approximate 5d funding
      let fSum = 0; for (let f = 1; f <= 5; f++) fSum += fund[x.s]?.[days[di + f]] || 0;
      r -= sign * fSum + 0.0014; // net of 14bp RT!
      featSamples.push({ openDi: di, matureDi: di + 7, x: toFeat(x, sign, di), ret: Math.max(-1, Math.min(1.5, r)), isWin: r > 0 ? 1 : 0, isDisaster: r < -0.15 ? 1 : 0 });
    }
  }
  console.log(`Built ${featSamples.length} causal training leg episodes.`);

  // Fit expanding purged ML models quarterly (every 91 days, strictly matureDi <= di!)
  const fitCache = { logit: new Map(), huber: new Map(), stumps: new Map(), risk: new Map() };
  const getMlModels = (di, kind) => {
    const q = Math.floor((di - startIdx) / 91);
    if (fitCache[kind].has(q)) return fitCache[kind].get(q);
    const tr = featSamples.filter((e) => e.matureDi <= di).slice(-8000); // rolling ~2Y cap keeps recent regime sharp!
    if (tr.length < 1500) { fitCache[kind].set(q, null); return null; }
    const D = tr[0].x.length;
    const mu = Array.from({ length: D }, (_, j) => mean(tr.map((e) => e.x[j])));
    const sd = Array.from({ length: D }, (_, j) => Math.max(1e-5, std(tr.map((e) => e.x[j]))));
    const norm = (v) => v.map((val, j) => Math.max(-4, Math.min(4, (val - mu[j]) / sd[j])));
    const X = tr.map((e) => norm(e.x));
    let model = null;
    if (kind === 'logit') model = { norm, m: fitLogistic(X, tr.map((e) => e.isWin), 80, 45) };
    else if (kind === 'huber') model = { norm, m: fitHuber(X, tr.map((e) => e.ret), 200, 0.06, 4) };
    else if (kind === 'stumps') model = { norm, m: fitBoostedStumps(X, tr.map((e) => e.ret), 12, 0.12) };
    else if (kind === 'risk') model = { norm, m: fitLogistic(X, tr.map((e) => e.isDisaster), 80, 45) };
    fitCache[kind].set(q, model);
    return model;
  };

  // Evaluate a theory directly inside the FULL live-parity portfolio simulator!
  const runTheory = (mix, tid) => {
    const slots = mix.map((m) => Array.from({ length: m.tr }, () => []));
    let eq = 10_000, prevNet = new Map(), wC = 0, wT = 0, wP1 = 1;
    let keptLegs = 0, cutLegs = 0, totalKeepRet = 0, totalCutRet = 0;
    const rets = [];

    for (let di = startIdx; di < days.length - 1; di++) {
      const i = di - startIdx, dk = days[di], nextDk = days[di + 1], eqStart = eq;
      const dispScale = tid === 'T13_XS_DISP_GATE' && xsDispLow20[di] ? 0.5 : 1.0;

      for (let mi = 0; mi < mix.length; mi++) {
        const m = mix[mi], slot = di % m.tr;
        const sc = m.kind === 'CARRY' ? (dayCarryList[di] || []) : (dayCandList[di] || []);
        if (sc.length < 12) continue;
        const sorted = [...sc].sort((a, b) => a.z - b.z);
        const k = Math.max(2, Math.floor(sorted.length * m.q));
        const rawLong = sorted.slice(-k).reverse().map((x) => [x, 1]);
        const rawShort = sorted.filter((x) => !x.hug).slice(0, k).map((x) => [x, -1]);

        const applyFilter = (pairs) => {
          const out = [];
          for (const [x, sign] of pairs) {
            let mult = 1.0;
            if (m.kind !== 'CARRY') {
              if (tid === 'T01_CVD_CLV_AGREE') mult = (sign * x.cvdZ > 0 && sign * x.clvZ > 0) ? 1 : 0;
              else if (tid === 'T02_FLOW_PRICE_CONF') mult = (sign > 0 ? x.ret7 > -0.15 : x.ret7 < 0.20) ? 1 : 0;
              else if (tid === 'T03_SHORT_FUND_GUARD') mult = (sign < 0 && x.f1 <= -0.0015) ? 0 : 1;
              else if (tid === 'T04_LONG_FUND_GUARD') mult = (sign > 0 && x.f1 >= 0.0015) ? 0 : 1;
              else if (tid === 'T05_KAUFMAN_ER') mult = x.er14 >= 0.15 ? 1 : 0;
              else if (tid === 'T06_ATR_EXPAND') mult = x.atrRatio >= 0.85 ? 1 : 0;
              else if (tid === 'T07_VOL_TRAP_CAP') mult = x.rv <= x.rv85 ? 1 : 0;
              else if (tid === 'T08_BETA_TRIM') mult = Math.abs(x.beta) <= 2.2 ? 1 : 0;
              else if (tid === 'T09_MOM_EXHAUST') mult = (sign > 0 ? x.ret7 <= 0.40 : x.ret7 >= -0.35) ? 1 : 0;
              else if (tid === 'T10_VOL_CONFIRM') mult = x.qvRatio >= 0.70 ? 1 : 0;
              else if (tid === 'T11_BLOWOFF_TRAP') mult = (x.qvSpike > 4.0 && Math.abs(x.ret1) > 0.10) ? 0 : 1;
              else if (tid === 'T12_AMIHUD_CUT') mult = x.ami <= x.ami80 ? 1 : 0;
              else if (tid === 'T14_BTC_BEAR_LONG_HALF') mult = (btcBelowSma50[di] && sign > 0) ? 0.5 : 1;
              else if (tid === 'T15_SIGNAL_PERSIST') mult = (Number.isFinite(x.zPrev) && sign * x.zPrev > 0) ? 1 : 0;
              else if (tid === 'T16_SHARP_TILT') mult = Math.pow(Math.max(0.1, Math.abs(x.z)), 0.5); // extra ^0.5 => total ^1.0!
              else if (tid === 'T17_ML_LOGIT') {
                const mod = getMlModels(di, 'logit');
                if (mod) { const xn = mod.norm(toFeat(x, sign, di)); let z = mod.m.b; for (let j = 0; j < xn.length; j++) z += mod.m.w[j] * xn[j]; const p = sigmoid(z); mult = p >= 0.50 ? 1 : (p >= 0.46 ? 0.5 : 0); }
              } else if (tid === 'T18_ML_HUBER') {
                const mod = getMlModels(di, 'huber');
                if (mod) { const xn = mod.norm(toFeat(x, sign, di)); const pr = xn.reduce((s, v, j) => s + v * mod.m[j], mod.m[xn.length]); mult = pr > 0 ? Math.min(1.5, 0.75 + pr * 15) : 0.25; }
              } else if (tid === 'T19_ML_STUMPS') {
                const mod = getMlModels(di, 'stumps');
                if (mod) { const xn = mod.norm(toFeat(x, sign, di)); const pr = predStumps(mod.m, xn); mult = pr > 0 ? 1 : 0.25; }
              } else if (tid === 'T20_ML_RISK_CUT') {
                const mod = getMlModels(di, 'risk');
                if (mod) { const xn = mod.norm(toFeat(x, sign, di)); let z = mod.m.b; for (let j = 0; j < xn.length; j++) z += mod.m.w[j] * xn[j]; const p = sigmoid(z); mult = p >= 0.28 ? 0.25 : 1.0; }
              }
            }
            if (mult > 0) out.push({ x, sign, mult });
            // Measure raw 1d separation of kept vs cut legs (diagnostic only!)
            const d0 = perp[x.s][dk], d1 = perp[x.s][nextDk];
            if (d0?.c > 0 && d1?.c > 0) {
              const r1 = sign > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
              if (mult > 0.5) { keptLegs++; totalKeepRet += r1; } else { cutLegs++; totalCutRet += r1; }
            }
          }
          if (!out.length) return [];
          // Renormalize surviving side back to full 0.5/tr budget (except T14 long-half which deliberately cuts gross!)
          const rw = out.map((o) => o.mult * (m.kind === 'CARRY' ? 1 : Math.pow(Math.max(0.1, Math.abs(o.x.z)), 0.5)) * (1 / o.x.rv) * Math.pow(Math.max(5e6, o.x.qv7) / 1e7, 0.25));
          const tot = rw.reduce((p, q) => p + q, 0);
          const sideScale = (tid === 'T14_BTC_BEAR_LONG_HALF' && btcBelowSma50[di] && out[0].sign > 0) ? 0.5 : 1.0;
          return out.map((o, idx) => ({ s: o.x.s, sign: o.sign, w: (0.5 / m.tr) * sideScale * (rw[idx] / tot) }));
        };
        slots[mi][slot] = [...applyFilter(rawLong), ...applyFilter(rawShort)];
      }

      const nextNet = new Map();
      for (let mi = 0; mi < mix.length; mi++) for (const sl of slots[mi]) for (const l of sl) nextNet.set(l.s, (nextNet.get(l.s) || 0) + l.sign * l.w * mix[mi].wt * wP1 * dispScale);
      let dayNetted = 0; for (const sy of new Set([...prevNet.keys(), ...nextNet.keys()])) dayNetted += Math.abs((nextNet.get(sy) || 0) - (prevNet.get(sy) || 0));
      eq -= eq * dayNetted * (7 / 10_000); prevNet = nextNet;

      let p1Pnl = 0;
      for (const [sy, wt] of nextNet) {
        const d0 = perp[sy][dk], d1 = perp[sy][nextDk]; if (!d0 || !(d0.c > 0)) continue;
        if (!d1) { if (lastDayBySym[sy] === dk && dk < archiveEnd && wt > 0) p1Pnl += eqStart * Math.abs(wt) * -1.0; continue; }
        let ret = wt > 0 ? (d1.c / d0.c - 1) : (1 - d1.c / d0.c);
        if (wt < 0 && d1.h >= d0.c * 2.0) ret = -1.0; else if (wt > 0 && d1.c <= d0.c * 0.5) ret = -0.5;
        p1Pnl += eqStart * Math.abs(wt) * ret - eqStart * wt * (fund[sy]?.[nextDk] || 0);
      }
      const u1Pnl = eqStart * ((wC / 0.50) * c1Rets[i] + (wT > 0 && t1Exp[i] > 0 ? Math.min(1, wT / t1Exp[i]) : 0) * t1Rets[i]);
      eq = Math.max(1, eq + p1Pnl + u1Pnl);
      wC = c1Active[i] ? 0.20 : 0; wT = Math.min(0.20, t1Exp[i], 1 - wC); wP1 = Math.max(0, 1 - wC - wT);
      rets.push(eq / eqStart - 1);
    }
    const sepBps = (keptLegs && cutLegs) ? ((totalKeepRet / keptLegs) - (totalCutRet / cutLegs)) * 10_000 : 0;
    return { rets, sepBps, cutPct: (keptLegs + cutLegs) ? (cutLegs / (keptLegs + cutLegs)) * 100 : 0 };
  };

  const X2 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.5 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.5 }];
  const X3 = [{ kind: 'V2G', tr: 7, q: 0.15, wt: 0.375 }, { kind: 'V2G', tr: 3, q: 0.10, wt: 0.375 }, { kind: 'CARRY', tr: 7, q: 0.15, wt: 0.25 }];
  const THEORIES = [
    'BASELINE',
    'T01_CVD_CLV_AGREE', 'T02_FLOW_PRICE_CONF', 'T03_SHORT_FUND_GUARD', 'T04_LONG_FUND_GUARD',
    'T05_KAUFMAN_ER', 'T06_ATR_EXPAND', 'T07_VOL_TRAP_CAP', 'T08_BETA_TRIM', 'T09_MOM_EXHAUST',
    'T10_VOL_CONFIRM', 'T11_BLOWOFF_TRAP', 'T12_AMIHUD_CUT',
    'T13_XS_DISP_GATE', 'T14_BTC_BEAR_LONG_HALF', 'T15_SIGNAL_PERSIST', 'T16_SHARP_TILT',
    'T17_ML_LOGIT', 'T18_ML_HUBER', 'T19_ML_STUMPS', 'T20_ML_RISK_CUT'
  ];

  for (const [nm, mx] of [['SUPER-X2 (real C1 DROP50)', X2], ['SUPER-X3 (real C1 DROP50)', X3]]) {
    console.log(`\n=== PHASE 49: 20-THEORY SIGNAL ENGINE LAB ON ${nm} ===`);
    const base = runTheory(mx, 'BASELINE');
    const bSt = stats(base.rets, daysSub);
    console.log(`BASE ${'BASELINE'.padEnd(23)} | $${Math.round(bSt.eq).toLocaleString().padStart(9)} CAGR ${bSt.cagr.toFixed(1).padStart(5)}% DD ${bSt.dd.toFixed(1).padStart(4)}% SR ${bSt.sr.toFixed(2)} (${bSt.h1.toFixed(2)}/${bSt.h2.toFixed(2)}) Cal ${bSt.cal.toFixed(2)} | 25+:${bSt.sr25.toFixed(2)} 26:${bSt.sr26.toFixed(2)}`);
    const rows = [];
    for (const tid of THEORIES.slice(1)) {
      const o = runTheory(mx, tid);
      const s = stats(o.rets, daysSub);
      rows.push({ tid, s, dSr: s.sr - bSt.sr, dH1: s.h1 - bSt.h1, dH2: s.h2 - bSt.h2, d25: s.sr25 - bSt.sr25, sepBps: o.sepBps, cutPct: o.cutPct });
    }
    rows.sort((a, b) => b.dSr - a.dSr);
    for (const r of rows) {
      const mark = (r.dSr > 0.03 && r.dH1 > 0 && r.dH2 > 0 && r.d25 >= 0) ? '★' : ' ';
      console.log(`${mark} ${r.tid.padEnd(26)} | $${Math.round(r.s.eq).toLocaleString().padStart(9)} CAGR ${r.s.cagr.toFixed(1).padStart(5)}% DD ${r.s.dd.toFixed(1).padStart(4)}% SR ${r.s.sr.toFixed(2)} (${r.dSr>=0?'+':''}${r.dSr.toFixed(2)}) H1/H2:${r.s.h1.toFixed(2)}/${r.s.h2.toFixed(2)} Cal ${r.s.cal.toFixed(2)} | 25+:${r.s.sr25.toFixed(2)} 26:${r.s.sr26.toFixed(2)} | cut=${r.cutPct.toFixed(0)}% sep=${r.sepBps>=0?'+':''}${r.sepBps.toFixed(1)}bp`);
    }
  }
  console.log('=== PHASE 49 DONE ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
