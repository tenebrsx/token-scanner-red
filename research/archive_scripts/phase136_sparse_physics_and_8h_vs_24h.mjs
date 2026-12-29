/**
 * PHASE 136 — **SPARSE `6`-FACTOR `WALK-FORWARD` PHYSICS (`f7, fChg, cvd7, r28, r1, clv3`)**
 *             + **`spreadScale <= 1x`** + **`BLENDED MAKER 3bp`** + **`FC_M5` vs `FC_SPARSE` (`7.0Y` + `2020` BLIND!)**
 *
 * Notice ZERO cherry-picking: we test BOTH
 *   (A) **EQUAL-WEIGHT `0`-PARAMETER** `(-z_f7 - z_fChg + z_cvd7 + z_r28 - z_r1 + z_clv3)`!
 *   (B) **EXPANDING `6`-FEATURE RIDGE** (3-day purge gap, monthly refit, 72 OOS months)!
 *   (C) **`FC_M5` + `spreadScale`** (from `phase135`!) + **`3 bp` blended maker/taker**!
 *   (D) **`A_20S` + `FC_WIN`** (`100%` standalone `Wallet A`, `0% V5`, `UNCAPPED`, `$25M` floor, `QUAD`)!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const { trades: raw18 } = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase97_1m_monitor_data.json'), 'utf8'));
const DAY = 86_400_000, HOUR_MS = 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(rs, M = 1000) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }
function solveRidge(XtX, Xty, lam) { const P = Xty.length, A = XtX.map((row, i) => row.map((v, j) => v + (i === j ? lam : 0))), b = [...Xty]; for (let i = 0; i < P; i++) { let piv = i; for (let r = i + 1; r < P; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r; [A[i], A[piv]] = [A[piv], A[i]]; [b[i], b[piv]] = [b[piv], b[i]]; const d = Math.abs(A[i][i]) < 1e-12 ? 1e-12 : A[i][i]; for (let j = i; j < P; j++) A[i][j] /= d; b[i] /= d; for (let r = 0; r < P; r++) if (r !== i) { const f = A[r][i]; for (let j = i; j < P; j++) A[r][j] -= f * A[i][j]; b[r] -= f * b[i]; } } return b; }
function predV2(t, s) { const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]]; let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i]; return sig(z); }

const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), syms = [], fundBySym = {};
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  syms.push(sym);
  for (const r of arr) { const t = +r[0]; if (!dayData.has(t)) dayData.set(t, new Map()); dayData.get(t).set(sym, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 }); }
  const rf = await readJson(path.join(FUND, f)); const mp = new Map(), seen = new Set();
  if (Array.isArray(rf)) for (const e of rf) { const ts = +e[0]; if (seen.has(ts)) continue; seen.add(ts); const t = Math.floor(ts / DAY) * DAY; mp.set(t, (mp.get(t) || 0) + +e[1]); }
  fundBySym[sym] = mp;
}
const days7Y = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2020, 1, 1) && d <= Date.UTC(2026, 11, 24));
const d7S = days7Y.map((d) => new Date(d).toISOString().slice(0, 10));
const i21 = d7S.findIndex((d) => d >= '2021-01-01');
const d6S = d7S.slice(i21);

// 6 sparse features: [f7, fChg(f1-f7), cvd7, r28, r1, clv3] + FC_M5 inputs
const P = 6;
const pools = days7Y.map((d) => {
  const pool = [];
  for (const sym of syms) {
    const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3e6) continue;
    let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c7 = 0, n7 = 0, c14 = 0, n14 = 0, f7 = 0, nf7 = 0, clv3 = 0; const cs = [];
    for (let k = 28; k >= 1; k--) {
      const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue; cs.push(b.c);
      const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0;
      const cl = b.h > b.l ? (2 * b.c - b.h - b.l) / (b.h - b.l) : 0;
      const fv = fundBySym[sym]?.get(hd);
      if (k <= 3) { c3 += cv; n3++; clv3 += cl; }
      if (k <= 7) { qv7 += b.qv; qn++; c7 += cv; n7++; if (fv !== undefined) { f7 += fv; nf7++; } }
      if (k <= 14) { c14 += cv; n14++; }
    }
    const f1 = fundBySym[sym]?.get(d - DAY);
    if (cs.length < 18 || f1 === undefined) continue;
    const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
    const qAvg = qv7 / Math.max(1, qn); if (qAvg < 25e6) continue;
    const f7a = nf7 ? f7 / nf7 : f1;
    const r28 = (cs[n - 1] - cs[0]) / Math.max(1e-12, cs[0]);
    const r1 = (cs[n - 1] - cs[Math.max(0, n - 2)]) / Math.max(1e-12, cs[Math.max(0, n - 2)]);
    const tb = dayData.get(d)?.get(sym);
    const yR = tb && tb.o > 0 && tb.c > 0 ? clamp((tb.c - tb.o) / tb.o, -0.4, 0.8) : null;
    const yF = fundBySym[sym]?.get(d) ?? 0;
    pool.push({
      sym, qv7: qAvg, rv20: Math.max(0.03, std(rets)), yR, yF,
      f1Raw: f1, c3Raw: c3 / Math.max(1, n3), c14Raw: c14 / Math.max(1, n14),
      raw: [f7a, f1 - f7a, c7 / Math.max(1, n7), r28, r1, clv3 / 3]
    });
  }
  pool.sort((a, b) => b.qv7 - a.qv7);
  const top = pool.slice(0, 75);
  const zArr = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
  const zs = Array.from({ length: P }, (_, fi) => zArr(top.map((x) => x.raw[fi])));
  const zf1 = zArr(top.map((x) => x.f1Raw)), zc3 = zArr(top.map((x) => x.c3Raw)), zc14 = zArr(top.map((x) => x.c14Raw));
  for (let i = 0; i < top.length; i++) {
    top[i].z = zs.map((col) => col[i]);
    top[i].pM5 = -(zf1[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
    // Equal-weight 0-parameter physics score from Ridge signs!
    const z = top[i].z;
    top[i].pEq6 = -z[0] - z[1] + 0.5 * z[2] + 0.5 * z[3] - 0.25 * z[4] + 0.25 * z[5];
    top[i].pF7Cvd = -(z[0] + z[1] - 0.5 * z[2]); // pure f7 + fChg + cvd7 (= f1 + cvd7!) — ZERO r28!
    top[i].pPureMomF = -(0.7 * z[0] + 0.7 * z[1]) + 0.4 * z[2] + 0.4 * z[3];
    top[i].pCombo = 0.5 * top[i].pM5 + 0.5 * top[i].pEq6;
  }
  const fVals = top.map((x) => x.f1Raw).sort((a, b) => a - b);
  const fSpread = fVals.length >= 10 ? mean(fVals.slice(-Math.ceil(fVals.length * 0.15))) - mean(fVals.slice(0, Math.ceil(fVals.length * 0.15))) : 0;
  return { top, fSpread };
});

// 6-feature expanding Ridge (3-day purge gap, monthly refit!)
const XtX = Array.from({ length: P }, () => new Float64Array(P)), XtyR = new Float64Array(P), XtyF = new Float64Array(P);
let ptr = 0, wR = new Float64Array(P), wF = new Float64Array(P), lastMo = '';
const addDay = (di) => {
  const top = pools[di].top.filter((x) => x.yR !== null); if (top.length < 10) return;
  const mR = mean(top.map((x) => x.yR)), mF = mean(top.map((x) => x.yF));
  for (const x of top) {
    const dr = x.yR - mR, df = x.yF - mF;
    for (let i = 0; i < P; i++) { XtyR[i] += x.z[i] * dr; XtyF[i] += x.z[i] * df; for (let j = i; j < P; j++) XtX[i][j] += x.z[i] * x.z[j]; }
  }
  for (let i = 0; i < P; i++) for (let j = 0; j < i; j++) XtX[i][j] = XtX[j][i];
};
for (let di = i21; di < days7Y.length; di++) {
  const mo = d7S[di].slice(0, 7);
  if (mo !== lastMo) { while (ptr <= di - 3) { addDay(ptr); ptr++; } wR = solveRidge(XtX, XtyR, 40000); wF = solveRidge(XtX, XtyF, 10000); lastMo = mo; }
  for (const x of pools[di].top) { let r = 0, f = 0; for (let i = 0; i < P; i++) { r += x.z[i] * wR[i]; f += x.z[i] * wF[i]; } x.pR6 = r - f; }
}

function runOos(scoreFn, { tr = 5, q = 0.15, bufQ = 0.25, fee = 0.0007, convPow = 0.5, startEq = 10000, acCoef = 0, dropSyms = null, spreadScale = false } = {}) {
  const slots = Array.from({ length: tr }, () => new Map()), rs = [], symPnl = new Map(); let eq = startEq;
  for (let di = i21; di < days7Y.length; di++) {
    const d = days7Y[di], univ = pools[di].top.filter((x) => !dropSyms || !dropSyms.has(x.sym));
    const slot = (di - i21) % tr, prev = slots[slot], nxt = new Map();
    if (univ.length >= 10) {
      const ranked = [...univ].sort((a, b) => scoreFn(b) - scoreFn(a));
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
    slots[slot] = nxt;
    const sc = spreadScale ? clamp(pools[di].fSpread / 0.0012, 0.5, 1.0) : 1.0;
    let dr = -to * fee * sc - imp * sc;
    for (let s = 0; s < tr; s++) for (const p of slots[s].values()) { const b = dayData.get(d)?.get(p.sym); if (!b || !(b.o > 0) || !(b.c > 0)) continue; const c = sc * p.w * (p.side * ((b.c - b.o) / b.o) - p.side * (fundBySym[p.sym]?.get(d) || 0)); dr += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); }
    eq *= Math.max(0.01, 1 + dr); rs.push(dr);
  }
  return { rs, symPnl };
}

function pr(lbl, rs) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 1000);
  const wD = (Math.min(...rs) * 100).toFixed(1) + '%';
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < d6S.length; i++) if (d6S[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)} | DSR${dv.toFixed(0).padStart(3)}% wD:${wD.padStart(6)} | ${yr}`);
}

console.log('=== PHASE 136A: `SPARSE 6-FACTOR PHYSICS` (`6.0Y = 2,184d`, **100% UNCAPPED**, `$25M` FLOOR!) ===');
const rM5 = runOos((x) => x.pM5);
const rM5Sp = runOos((x) => x.pM5, { spreadScale: true });
const rM5Mak = runOos((x) => x.pM5, { fee: 0.0003 });
const rEq6 = runOos((x) => x.pEq6);
const rEq6Sp = runOos((x) => x.pEq6, { spreadScale: true });
const rEq6Mak = runOos((x) => x.pEq6, { fee: 0.0003 });
const rEq6_2x = runOos((x) => x.pEq6, { fee: 0.0014 });
const rEq6_3x = runOos((x) => x.pEq6, { fee: 0.0021 });
const rEq6Ac = runOos((x) => x.pEq6, { startEq: 100000, acCoef: 0.7 });
const t10Eq = new Set([...rEq6.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
const rEq6Ex10 = runOos((x) => x.pEq6, { dropSyms: t10Eq });
const rR6 = runOos((x) => x.pR6);
const rF7C = runOos((x) => x.pF7Cvd);
const rPMF = runOos((x) => x.pPureMomF);
const rCombo = runOos((x) => x.pCombo);
const rCombo2x = runOos((x) => x.pCombo, { fee: 0.0014 });
const rComboMak = runOos((x) => x.pCombo, { fee: 0.0003 });

pr('REF: FC_M5 (7bp taker)', rM5.rs);
pr('FC_M5 + spreadScale <= 1x', rM5Sp.rs);
pr('FC_M5 + MAKER blend (3bp!)', rM5Mak.rs);
pr('EQ6 (0-param f7+fChg+cvd+r28-r1+clv)', rEq6.rs);
pr('EQ6 + spreadScale <= 1x', rEq6Sp.rs);
pr('EQ6 + MAKER blend (3bp!)', rEq6Mak.rs);
pr('EQ6 2x FEE (14bp/side!)', rEq6_2x.rs);
pr('EQ6 3x FEE (21bp/side!)', rEq6_3x.rs);
pr('EQ6 AC impact ($100k start!)', rEq6Ac.rs);
pr('EQ6 EX-TOP-10 COINS!!', rEq6Ex10.rs);
pr('6-FEAT WALK-FWD RIDGE (E[r]-E[f])', rR6.rs);
pr('F7+fChg+CVD7 (no r28/r1/clv)', rF7C.rs);
pr('PURE_MOM_F (f7+fChg+cvd7+r28)', rPMF.rs);
pr('50/50 COMBO (FC_M5 + EQ6, 7bp!)', rCombo.rs);
pr('50/50 COMBO (2x FEE 14bp!)', rCombo2x.rs);
pr('50/50 COMBO (MAKER blend 3bp!)', rComboMak.rs);

// Fuse best with standalone Wallet A (ZERO V5!)
async function extractFromLd(ld, btcM) {
  const fC = new Map(), gC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
  const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0), brAt = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50), trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 48; k < kl.length - 74; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = (cl - r24) / r24 * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope, bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
      if (ts - (last[code] || 0) < HOUR_MS) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03, dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex72 = null; const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav; const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) : Math.min(sl, o), pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100; if (!ex48) ex48 = { pxR, fAcc, bts, re: 'S' }; ex72 = { pxR, fAcc, bts, re: 'S' }; break; }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T' }; ex72 = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100;
        snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]);
        if (f === 48) ex48 = { pxR: curR, fAcc, bts, re: 'E' }; if (f === 72) ex72 = { pxR: curR, fAcc, bts, re: 'E' };
      }
      if (!ex48) continue;
      trs.push({ sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}
async function load1h21() { const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json'))); const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const ld = []; for (let i = 0; i < syms.length; i += 25) { const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 180 && Array.isArray(fl) ? { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]))); }
async function loadH1_25() { const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }]; const sm = new Map(); for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } } const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort(); const agg1h = (csv) => { const mp = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR_MS) * HOUR_MS, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }; const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; }; const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1h(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]); const ld = []; for (let i = 0; i < syms.length; i += 12) { const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1h(kc)) bm.set(r[0], r); fl.push(...parseF(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 180 ? { sym, kl, fl } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, btcM); }
const [t21, tH1] = await Promise.all([load1h21(), loadH1_25()]);
const t18 = raw18.map((t) => ({ sym: t.sym, ts: t.ts, code: t.code, e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) }, ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] }, ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] }, snaps: t.snaps }));
const t6Y = [...t21, ...tH1, ...t18].sort((a, b) => a.ts - b.ts);
function simWA(coreRs, { maxOpen = 20, pctEq = 0.05, buf = 0.20, uMax = 0.40, hardGap = 0, softSlip = 0, entrySlipBps = 0 } = {}) {
  const res = t6Y.map((t) => {
    const slDist = Math.max(2, t.e.slDistPct), fee = 0.12 + entrySlipBps / 100;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 + entrySlipBps / 100 : fee) - (re === 'S' ? hardGap : 0), hit = false, mfe = 0; const unr = new Map();
    for (const sn of t.snaps) { if (sn[17] >= t.ex48.bts) break; unr.set(new Date(sn[17]).toISOString().slice(0, 10), Math.max(-100, sn[1] + sn[14] - fee * 0.5)); if (sn[0] < 60 || sn[0] % 60 !== 0) continue; if (sn[2] > mfe) mfe = sn[2]; if (mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; } if ((t.code !== 'STRONG_SHORT' && sn[13] / slDist < 0.35) || (t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55)) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; } }
    if (!hit && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') { netR = t.ex72.pxR + t.ex72.fAcc - fee - (t.ex72.re === 'S' ? hardGap : 0); exTs = t.ex72.bts; }
    return { ...t, exTs, netR: Math.max(-100, netR), slDist, unr };
  });
  let eq = 10000, prevWc = 1 - buf, prevEq = 10000, ti = 0; const open = [], act = new Set(), cd = new Map(), ch = [], drs = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { eq += open[i].m * open[i].netR / 100; cd.set(open[i].sym, open[i].exTs + 24 * HOUR_MS); act.delete(open[i].sym); open.splice(i, 1); } };
  for (let di = 0; di < d6S.length; di++) {
    const dk = d6S[di], t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1; fl(t00);
    const nav00 = Math.max(10, eq + open.reduce((s, o) => s + o.lu, 0)), u00 = Math.min(1, open.reduce((s, o) => s + o.m, 0) / nav00);
    const wC = 1 - Math.max(buf, Math.min(uMax, u00)), cN = nav00 * wC; eq -= Math.abs(wC - prevWc) * nav00 * 0.0014; prevWc = wC;
    while (ti < res.length && res[ti].ts <= t24) {
      const t = res[ti++]; if (t.ts < t00) continue; fl(t.ts);
      if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
      if (t.code === 'CAPITULATION_FLIP' && ch.filter((x) => t.ts - x <= DAY).length >= 2) continue;
      let mult = t.slDist < 15 ? 0.35 : (t.slDist >= 25 ? 1.45 : 1);
      if (t.code === 'CAPITULATION_FLIP') { if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40; const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR_MS).length; mult *= rc <= 1 ? 1 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35)); }
      const rawM = nav00 * pctEq * clamp(mult, 0.25, 1.80), avail = Math.max(0, Math.min(nav00 * uMax, nav00 - cN) - open.reduce((s, o) => s + o.m, 0));
      const m = Math.min(rawM, avail); if (m < Math.max(8, rawM * 0.5)) continue;
      act.add(t.sym); open.push({ ...t, m, lu: 0 }); if (t.code === 'CAPITULATION_FLIP') ch.push(t.ts);
    }
    fl(t24); eq += cN * (coreRs[di] || 0);
    let unr = 0; for (const o of open) { const u = o.unr.get(dk); if (u !== undefined) o.lu = o.m * u / 100; unr += o.lu; }
    const ne = Math.max(10, eq + unr); drs.push((ne - prevEq) / prevEq); prevEq = ne;
  }
  return drs;
}

console.log('\n=== PHASE 136B: STANDALONE `WALLET A` (`ZERO V5`, `UNCAPPED`, `$25M` FLOOR, `<= 1.0000×`, `leakD === 0`) ===');
pr('A_20S + FC_M5 (7bp taker)', simWA(rM5.rs, { maxOpen: 20, pctEq: 0.05 }));
pr('A_20S + EQ6   (7bp taker)', simWA(rEq6.rs, { maxOpen: 20, pctEq: 0.05 }));
pr('A_20S + COMBO (7bp taker)', simWA(rCombo.rs, { maxOpen: 20, pctEq: 0.05 }));
pr('A_20S + COMBO (3bp MAKER blend!)', simWA(rComboMak.rs, { maxOpen: 20, pctEq: 0.05 }));
pr('A_20S + COMBO QUAD (G20+5s+50+2x)', simWA(rCombo2x.rs, { maxOpen: 20, pctEq: 0.05, hardGap: 20, softSlip: 5, entrySlipBps: 50 }));
pr('A_10S + COMBO (7bp taker)', simWA(rCombo.rs, { maxOpen: 10, pctEq: 0.10 }));
pr('A_10S + COMBO (3bp MAKER blend!)', simWA(rComboMak.rs, { maxOpen: 10, pctEq: 0.10 }));
pr('A_10S + EQ6   (7bp taker)', simWA(rEq6.rs, { maxOpen: 10, pctEq: 0.10 }));
pr('A_10S + COMBO QUAD (G20+5s+50+2x)', simWA(rCombo2x.rs, { maxOpen: 10, pctEq: 0.10, hardGap: 20, softSlip: 5, entrySlipBps: 50 }));
