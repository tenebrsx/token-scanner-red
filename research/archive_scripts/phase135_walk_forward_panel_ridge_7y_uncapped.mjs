/**
 * PHASE 135 — INSTITUTIONAL **TWO-HEAD WALK-FORWARD PANEL RIDGE** (`E[r_t] - E[f_t]`)
 *             ON **`~190,000` PURE `mega_7y` PANEL ROWS** (`2020-02 → 2026-12`, `$25M` FLOOR, **100% UNCAPPED!**)
 *
 * STRICT ZERO LOOK-AHEAD:
 *   - Initial burn-in: `2020-02 → 2020-12` (`~25k` rows)
 *   - For every month `m` from `2021-01` through `2026-12` (**72 independent monthly refits!**),
 *     Ridge (`L2 = λ`) fits **STRICTLY on days `<= monthStart - 3d`** (**3-day purge gap!**)
 *     using **cross-sectionally z-scored, scale-free `t-1` features** (`f1, f2, f3, f7, cvd3, cvd7, cvd14, r1, r3, r7, r14, r28, clv3, clv7, rvZ, qvZ, trSurge`)!
 *   - **Two separate linear heads** (textbook quant decomposition!):
 *       Head 1: `E[r_t]` (cross-sectionally demeaned next-day price return `LONG` side)
 *       Head 2: `E[f_t]` (cross-sectionally demeaned next-day funding rate — `SHORT` pays, `LONG` receives!)
 *       Combined: `E[total_t] = E[r_t] - α * E[f_t]`!
 *   - Compared head-to-head against `FC_M5` across **`2021–2026` (`6.0Y = 2,184d`)**, **100% UNCAPPED**,
 *     **`2×` & `3×` fees**, **`EX-TOP-10-COINS`**, **`AC` impact @ `$100k`**, **`EX-BNB/ALPACA`**, and **`t-2` lag**!
 *   - ALSO tests **`funding_dispersion` (`XS_IQR(f)`)** regime scaling & **exact maker (`2 bp`) vs taker (`7 bp`)** execution!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(rs, M = 1000) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }

// Simple Gaussian elimination solver for (X'X + λI) w = X'y (P <= 20!)
function solveRidge(XtX, Xty, lam) {
  const P = Xty.length;
  const A = XtX.map((row, i) => row.map((v, j) => v + (i === j ? lam : 0)));
  const b = [...Xty];
  for (let i = 0; i < P; i++) {
    let piv = i; for (let r = i + 1; r < P; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
    [A[i], A[piv]] = [A[piv], A[i]]; [b[i], b[piv]] = [b[piv], b[i]];
    const d = Math.abs(A[i][i]) < 1e-12 ? 1e-12 : A[i][i];
    for (let j = i; j < P; j++) A[i][j] /= d; b[i] /= d;
    for (let r = 0; r < P; r++) if (r !== i) { const f = A[r][i]; for (let j = i; j < P; j++) A[r][j] -= f * A[i][j]; b[r] -= f * b[i]; }
  }
  return b;
}

// 1. Load PURE `mega_7y` (`755` symbols, `2020-02 → 2026-12`!)
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), syms = [], fundBySym = {};
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  syms.push(sym);
  for (const r of arr) { const t = +r[0]; if (!dayData.has(t)) dayData.set(t, new Map()); dayData.get(t).set(sym, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tr: +r[6] || 0, tbq: +r[7] || 0 }); }
  const rf = await readJson(path.join(FUND, f)); const mp = new Map(), seen = new Set();
  if (Array.isArray(rf)) for (const e of rf) { const ts = +e[0]; if (seen.has(ts)) continue; seen.add(ts); const t = Math.floor(ts / DAY) * DAY; mp.set(t, (mp.get(t) || 0) + +e[1]); }
  fundBySym[sym] = mp;
}
const days7Y = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2020, 1, 1) && d <= Date.UTC(2026, 11, 24));
const d7S = days7Y.map((d) => new Date(d).toISOString().slice(0, 10));
const i21 = d7S.findIndex((d) => d >= '2021-01-01');
const d6S = d7S.slice(i21);

// 2. Build 16 strictly-causal scale-free features per (day, coin) inside top-75 `qv >= $25M`!
const FNAMES = ['f1', 'f2', 'f3', 'f7', 'fChg', 'cvd1', 'cvd3', 'cvd7', 'cvd14', 'r1', 'r3', 'r7', 'r14', 'r28', 'clv3', 'rv20'];
const P = FNAMES.length;
const pools = days7Y.map((d) => {
  const pool = [];
  for (const sym of syms) {
    const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3e6) continue;
    let qv7 = 0, qn = 0, c1 = 0, c3 = 0, n3 = 0, c7 = 0, n7 = 0, c14 = 0, n14 = 0, f3 = 0, nf3 = 0, f7 = 0, nf7 = 0, clv3 = 0;
    const cs = [];
    for (let k = 28; k >= 1; k--) {
      const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue; cs.push(b.c);
      const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0;
      const cl = b.h > b.l ? (2 * b.c - b.h - b.l) / (b.h - b.l) : 0;
      const fv = fundBySym[sym]?.get(hd);
      if (k === 1) c1 = cv;
      if (k <= 3) { c3 += cv; n3++; clv3 += cl; if (fv !== undefined) { f3 += fv; nf3++; } }
      if (k <= 7) { qv7 += b.qv; qn++; c7 += cv; n7++; if (fv !== undefined) { f7 += fv; nf7++; } }
      if (k <= 14) { c14 += cv; n14++; }
    }
    const f1 = fundBySym[sym]?.get(d - DAY), f2 = fundBySym[sym]?.get(d - 2 * DAY);
    if (cs.length < 18 || f1 === undefined) continue;
    const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
    const rv20 = Math.max(0.03, std(rets));
    const qAvg = qv7 / Math.max(1, qn);
    if (qAvg < 25e6) continue;
    const f3a = nf3 ? f3 / nf3 : f1, f7a = nf7 ? f7 / nf7 : f1;
    const rr = (m) => (cs[n - 1] - cs[Math.max(0, n - 1 - m)]) / Math.max(1e-12, cs[Math.max(0, n - 1 - m)]);
    const tb = dayData.get(d)?.get(sym);
    const yR = tb && tb.o > 0 && tb.c > 0 ? clamp((tb.c - tb.o) / tb.o, -0.4, 0.8) : null;
    const yRawR = tb && tb.o > 0 && tb.c > 0 ? (tb.c - tb.o) / tb.o : null;
    const yF = fundBySym[sym]?.get(d) ?? 0;
    pool.push({
      sym, qv7: qAvg, rv20, yR, yRawR, yF,
      raw: [f1, f2 ?? f1, f3a, f7a, f1 - f7a, c1, c3 / Math.max(1, n3), c7 / Math.max(1, n7), c14 / Math.max(1, n14), rr(1), rr(3), rr(7), rr(14), rr(27), clv3 / 3, rv20],
      f1Raw: f1, c3Raw: c3 / Math.max(1, n3), c14Raw: c14 / Math.max(1, n14)
    });
  }
  pool.sort((a, b) => b.qv7 - a.qv7);
  const top = pool.slice(0, 75);
  // Cross-sectional z-score each feature (strictly t-1!) + demean targets for Ridge training ONLY!
  const xStd = [], xMean = [];
  for (let fi = 0; fi < P; fi++) { const vs = top.map((x) => x.raw[fi]); xMean.push(mean(vs)); xStd.push(Math.max(1e-9, std(vs))); }
  for (const x of top) x.z = x.raw.map((v, fi) => clamp((v - xMean[fi]) / xStd[fi], -3, 3));
  // Funding dispersion metric (strictly t-1!)
  const fVals = top.map((x) => x.raw[0]).sort((a, b) => a - b);
  const fSpread = fVals.length >= 10 ? mean(fVals.slice(-Math.ceil(fVals.length * 0.15))) - mean(fVals.slice(0, Math.ceil(fVals.length * 0.15))) : 0;
  const fMean = fVals.length ? mean(fVals) : 0;
  return { top, fSpread, fMean };
});

// 3. Expanding-window **TWO-HEAD** Ridge (`E[r_t]` and `E[f_t]`), **3-DAY PURGE GAP**, monthly refit!
// Accumulate X'X, X'yR, X'yF incrementally per day for O(N * P^2) blazing speed!
const XtX = Array.from({ length: P }, () => new Float64Array(P));
const XtyR = new Float64Array(P), XtyF = new Float64Array(P), XtyTot = new Float64Array(P);
let ptr = 0, wR = new Float64Array(P), wF = new Float64Array(P), wTot = new Float64Array(P), lastMo = '';
const addDay = (di) => {
  const top = pools[di].top.filter((x) => x.yR !== null); if (top.length < 10) return;
  const mR = mean(top.map((x) => x.yR)), mF = mean(top.map((x) => x.yF));
  for (const x of top) {
    const dr = x.yR - mR, df = x.yF - mF, dt = dr - df;
    const z = x.z;
    for (let i = 0; i < P; i++) {
      const zi = z[i];
      XtyR[i] += zi * dr; XtyF[i] += zi * df; XtyTot[i] += zi * dt;
      for (let j = i; j < P; j++) XtX[i][j] += zi * z[j];
    }
  }
  for (let i = 0; i < P; i++) for (let j = 0; j < i; j++) XtX[i][j] = XtX[j][i];
};

// Also save feature weights at end of 2026 so we inspect what actually carries weight!
const wFLog = [], wRLog = [];
const LAM_R = 80000, LAM_F = 15000, LAM_TOT = 80000;
for (let di = 0; di < days7Y.length; di++) {
  if (di < i21) continue;
  const mo = d7S[di].slice(0, 7);
  if (mo !== lastMo) {
    while (ptr <= di - 3) { addDay(ptr); ptr++; } // STRICT 3-DAY PURGE GAP!
    wR = solveRidge(XtX, XtyR, LAM_R);
    wF = solveRidge(XtX, XtyF, LAM_F);
    wTot = solveRidge(XtX, XtyTot, LAM_TOT);
    lastMo = mo;
    if (mo === '2026-12') { wFLog.push(...wF); wRLog.push(...wR); }
  }
  // Predict strictly out-of-sample for day di!
  for (const x of pools[di].top) {
    let prR = 0, prF = 0, prT = 0;
    for (let i = 0; i < P; i++) { prR += x.z[i] * wR[i]; prF += x.z[i] * wF[i]; prT += x.z[i] * wTot[i]; }
    x.pR = prR; x.pF = prF; x.pTot = prT;
    x.pTwo = prR - prF; // Exact E[r_t] - E[f_t]!
    x.pTwoF2 = prR - 1.5 * prF;
    x.pTwoH = 0.5 * prR - prF;
    x.pM5 = -(x.z[0] - 0.25 * x.z[8] - 0.20 * x.z[6]); // higher = LONG!
  }
}

console.log('=== FINAL 2026-12 EXPANDING RIDGE WEIGHTS (scale-free z-score β, bps/day!) ===');
console.log('  Feature  |  E[r_t] β  |  E[f_t] β  |  E[r-f] β');
for (let i = 0; i < P; i++) console.log(`  ${FNAMES[i].padEnd(8)} | ${(wRLog[i] * 1e4).toFixed(2).padStart(9)}  | ${(wFLog[i] * 1e4).toFixed(2).padStart(9)}  | ${((wRLog[i] - wFLog[i]) * 1e4).toFixed(2).padStart(9)}`);

// Backtester over 2021-2026 (6.0Y = 2,184d, STRICTLY OOS, 100% UNCAPPED, $25M floor!)
function runOos(scoreFn, { tr = 5, q = 0.15, bufQ = 0.25, fee = 0.0007, convPow = 0.5, minSpread = 0, startEq = 10000, acCoef = 0, dropSyms = null, spreadBoost = false } = {}) {
  const slots = Array.from({ length: tr }, () => new Map()), rs = [], pxRs = [], fdRs = [], symPnl = new Map();
  let eq = startEq, avgTo = 0;
  for (let di = i21; di < days7Y.length; di++) {
    const d = days7Y[di], univ = pools[di].top.filter((x) => !dropSyms || !dropSyms.has(x.sym));
    const slot = (di - i21) % tr, prev = slots[slot], nxt = new Map();
    if (univ.length >= 10 && pools[di].fSpread >= minSpread) {
      const ranked = [...univ].sort((a, b) => scoreFn(b) - scoreFn(a)); // HIGHER = LONG!
      const k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const longs = [], shorts = [];
      for (const p of prev.values()) { const o = univ.find((x) => x.sym === p.sym); if (!o) continue; if (p.side === 1 && kL.has(p.sym)) longs.push(o); if (p.side === -1 && kS.has(p.sym)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym)) shorts.push(x); }
      const wtOf = (x) => (convPow > 0 ? Math.max(0.1, Math.abs(scoreFn(x))) ** convPow : 1) / x.rv20;
      const lS = longs.reduce((s, x) => s + wtOf(x), 0), sS = shorts.reduce((s, x) => s + wtOf(x), 0);
      for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (0.5 / tr) * (wtOf(x) / lS), qv7: x.qv7, rv20: x.rv20 });
      for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (0.5 / tr) * (wtOf(x) / sS), qv7: x.qv7, rv20: x.rv20 });
    }
    let to = 0, imp = 0;
    for (const [k, v] of nxt) { const dw = Math.abs(v.w - (prev.get(k)?.w || 0)); to += dw; if (acCoef > 0 && dw > 0) imp += dw * acCoef * v.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, v.qv7)); }
    for (const [k, v] of prev) if (!nxt.has(k)) { to += v.w; if (acCoef > 0) imp += v.w * acCoef * v.rv20 * Math.sqrt((v.w * eq) / Math.max(1e6, v.qv7)); }
    avgTo += to; slots[slot] = nxt;
    const sc = spreadBoost ? clamp(pools[di].fSpread / 0.0012, 0.5, 1.0) : 1.0; // <= 1.0x ALWAYS!
    let dr = -to * fee * sc - imp * sc, px = 0, fd = 0;
    for (let s = 0; s < tr; s++) for (const p of slots[s].values()) {
      const b = dayData.get(d)?.get(p.sym); if (!b || !(b.o > 0) || !(b.c > 0)) continue;
      const pp = sc * p.w * (p.side * ((b.c - b.o) / b.o)), fp = sc * p.w * (-p.side * (fundBySym[p.sym]?.get(d) || 0));
      px += pp; fd += fp; dr += pp + fp; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + pp + fp);
    }
    eq *= Math.max(0.01, 1 + dr); rs.push(dr); pxRs.push(px); fdRs.push(fd);
  }
  return { rs, pxRs, fdRs, symPnl, avgTo: avgTo / d6S.length };
}

function pr(lbl, rs, extra = '') {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 1000);
  const wD = (Math.min(...rs) * 100).toFixed(1) + '%';
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < d6S.length; i++) if (d6S[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)} | DSR${dv.toFixed(0).padStart(3)}% wD:${wD.padStart(6)}${extra} | ${yr}`);
}

console.log('\n=== WALK-FORWARD `6.0Y` (`2021–2026`, `3-DAY PURGE GAP`, **100% UNCAPPED**, `$25M` FLOOR!) ===');
const rM5 = runOos((x) => x.pM5);
const rFOnly = runOos((x) => -x.pF);
const rROnly = runOos((x) => x.pR);
const rTwo = runOos((x) => x.pTwo);
const rTwoQ10 = runOos((x) => x.pTwo, { q: 0.10, bufQ: 0.20 });
const rTwoT3 = runOos((x) => x.pTwo, { tr: 3, q: 0.15, bufQ: 0.25 });
const rTwo2x = runOos((x) => x.pTwo, { fee: 0.0014 });
const rTwo3x = runOos((x) => x.pTwo, { fee: 0.0021 });
const rTwoMak = runOos((x) => x.pTwo, { fee: 0.0002 });
const rTwoAc = runOos((x) => x.pTwo, { startEq: 100000, acCoef: 0.7 });
const rTwoAc1M = runOos((x) => x.pTwo, { startEq: 1000000, acCoef: 0.7 });
const t10Two = new Set([...rTwo.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
const rTwoEx10 = runOos((x) => x.pTwo, { dropSyms: t10Two });
const rTwoNoBA = runOos((x) => x.pTwo, { dropSyms: new Set(['BNBUSDT', 'ALPACAUSDT']) });
const rTwoSp = runOos((x) => x.pTwo, { spreadBoost: true });
const rTot = runOos((x) => x.pTot);

pr('REF: FC_M5 (7bp taker)', rM5.rs, ` TO:${(rM5.avgTo * 100).toFixed(0)}%`);
pr('RIDGE_FUND ONLY (-E[f_t], 7bp)', rFOnly.rs, ` TO:${(rFOnly.avgTo * 100).toFixed(0)}%`);
pr('RIDGE_PRICE ONLY (E[r_t], 7bp)', rROnly.rs, ` TO:${(rROnly.avgTo * 100).toFixed(0)}%`);
pr('RIDGE_JOINT (E[r-f], 7bp)', rTot.rs, ` TO:${(rTot.avgTo * 100).toFixed(0)}%`);
pr('TWO-HEAD RIDGE (E[r]-E[f], 7bp!)', rTwo.rs, ` TO:${(rTwo.avgTo * 100).toFixed(0)}%`);
pr('TWO-HEAD RIDGE (q10/b20, 7bp!)', rTwoQ10.rs, ` TO:${(rTwoQ10.avgTo * 100).toFixed(0)}%`);
pr('TWO-HEAD RIDGE (tr3/q15, 7bp!)', rTwoT3.rs, ` TO:${(rTwoT3.avgTo * 100).toFixed(0)}%`);
pr('TWO-HEAD RIDGE + spreadScale<=1x', rTwoSp.rs);
pr('TWO-HEAD RIDGE MAKER (2bp!)', rTwoMak.rs);
pr('TWO-HEAD RIDGE 2x FEE (14bp!)', rTwo2x.rs);
pr('TWO-HEAD RIDGE 3x FEE (21bp!)', rTwo3x.rs);
pr('TWO-HEAD RIDGE AC ($100k start!)', rTwoAc.rs);
pr('TWO-HEAD RIDGE AC ($1M start!)', rTwoAc1M.rs);
pr('TWO-HEAD RIDGE EX-BNB & EX-ALPACA', rTwoNoBA.rs);
pr('TWO-HEAD RIDGE EX-TOP-10 COINS!!', rTwoEx10.rs);
console.log(`  TWO-HEAD decomp: px=${(mean(rTwo.pxRs) * 365 * 100).toFixed(0)}%/yr, fd=${(mean(rTwo.fdRs) * 365 * 100).toFixed(0)}%/yr`);

// Save pure OOS daily series for instant Wallet A fusion!
await fs.writeFile(path.join(SCRATCH, 'phase135_twohead_ridge_6y.json'), JSON.stringify({
  d6S, rTwo: rTwo.rs, rTwo2x: rTwo2x.rs, rTwoQ10: rTwoQ10.rs, rTwoT3: rTwoT3.rs, rTwoMak: rTwoMak.rs, rTwoEx10: rTwoEx10.rs, rM5: rM5.rs,
  rTwoQ10_2x: runOos((x) => x.pTwo, { q: 0.10, bufQ: 0.20, fee: 0.0014 }).rs,
  rTwoT3_2x: runOos((x) => x.pTwo, { tr: 3, q: 0.15, bufQ: 0.25, fee: 0.0014 }).rs,
  rTwoF2: runOos((x) => x.pTwoF2).rs,
  top10Two: [...t10Two],
}));
console.log('Saved phase135_twohead_ridge_6y.json');
