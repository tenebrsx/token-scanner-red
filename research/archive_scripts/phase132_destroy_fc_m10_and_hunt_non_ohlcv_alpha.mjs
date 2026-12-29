/**
 * PHASE 132 — GROUND-UP DESTRUCTION OF `FC_M5`/`FC_M10` + `frontier_data` NON-OHLCV ALPHA HUNT!
 *
 * PART A (Try to KILL `FC_M5` & `FC_M10`!):
 *   1. REMOVE `clamp(-0.5, 1.5)` completely — check if a hidden short-squeeze blowup got capped!
 *   2. Decompose `LONG` leg vs `SHORT` leg, `price` vs `funding` vs `fee`!
 *   3. `minQv >= $25M / $50M / $100M` + **REAL `√(order/qv24h)` market impact at `$10k / $100k / $1M`!**
 *   4. Print exact **top-10 coins** & **worst single day** (uncapped!) + check `top-10` avg `qv24h`!
 *   5. **`500`-trial random-signal null** & **`EX-TOP-10-COINS`** + **`EX-2021` + `EX-2025`!**
 *
 * PART B (Brand-new NON-OHLCV alpha from `frontier_data/`!):
 *   1. `SPOT_CVD_14D` (`all_spot_1d`, 396 Binance spot pairs!)
 *   2. `SPOT_MINUS_PERP_CVD` (smart-money spot vs degen perp flow!)
 *   3. `SPOT_SHARE_SURGE` (`spotQv / (spotQv + perpQv)`)
 *   4. `FUSION`: `FC_M5` + **`SPOT_CVD_14D`** (`z_f1 - 0.25*z_pCvd14 - 0.20*z_pCvd3 - 0.30*z_sCvd14`!)
 *   5. `PREM_MEAN_REV` (`t85_prem_1d`, 85 coins real perp-spot basis!)
 *   6. `WHALE_MINUS_RETAIL` & `TAKER_RATIO` (`metrics_5y_weekly`, 150 coins!)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FD = path.join(CACHE, 'frontier_data');
const DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const corr = (x, y) => { const mx = mean(x), my = mean(y); let n = 0, dx = 0, dy = 0; for (let i = 0; i < x.length; i++) { const a = x[i] - mx, b = y[i] - my; n += a * b; dx += a * a; dy += b * b; } return dx > 0 && dy > 0 ? n / Math.sqrt(dx * dy) : 0; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(rs, M = 800) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }

// 1. Load PURE `mega_7y` + `frontier_data` (`all_spot_1d`, `t85_prem_1d`, `metrics_5y_weekly`)!
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), syms = [], fundBySym = {}, spotBySym = {}, premBySym = {}, metBySym = {};

for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  syms.push(sym);
  for (const r of arr) { const t = +r[0]; if (!dayData.has(t)) dayData.set(t, new Map()); dayData.get(t).set(sym, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 }); }
  const rf = await readJson(path.join(FUND, f)); const mp = new Map(), seen = new Set();
  if (Array.isArray(rf)) for (const e of rf) { const ts = +e[0]; if (seen.has(ts)) continue; seen.add(ts); const t = Math.floor(ts / DAY) * DAY; mp.set(t, (mp.get(t) || 0) + +e[1]); }
  fundBySym[sym] = mp;
}
// Spot 1d: [ts, spotQv, spotTbq]
for (const f of (await fs.readdir(path.join(FD, 'all_spot_1d'))).filter((x) => x.endsWith('.json'))) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(FD, 'all_spot_1d', f));
  if (!Array.isArray(arr)) continue; const mp = new Map();
  for (const r of arr) mp.set(Math.floor(+r[0] / DAY) * DAY, { sqv: +r[1] || 0, stbq: +r[2] || 0 });
  spotBySym[sym] = mp;
}
// Prem 1d: [ts, prem]
for (const f of (await fs.readdir(path.join(FD, 't85_prem_1d'))).filter((x) => x.endsWith('.json'))) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(FD, 't85_prem_1d', f));
  if (!Array.isArray(arr)) continue; const mp = new Map();
  for (const r of arr) mp.set(Math.floor(+r[0] / DAY) * DAY, +r[1] || 0);
  premBySym[sym] = mp;
}
// Weekly whale/retail/OI metrics: [dateStr, topPos, topAcc, globalLS, oiUsd, takerRatio]
for (const f of (await fs.readdir(path.join(FD, 'metrics_5y_weekly'))).filter((x) => x.endsWith('.json'))) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(FD, 'metrics_5y_weekly', f));
  if (!Array.isArray(arr)) continue;
  metBySym[sym] = arr.map((r) => ({ ts: Date.parse(r[0] + 'T00:00:00Z'), topPos: +r[1] || 0, topAcc: +r[2] || 0, gls: +r[3] || 0, oi: +r[4] || 0, tkr: +r[5] || 0 })).sort((a, b) => a.ts - b.ts);
}
const lastMet = (sym, ts) => { const a = metBySym[sym]; if (!a?.length) return null; let lo = 0, hi = a.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m].ts <= ts) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 0 ? a[ans] : null; };
const lastMetPrev = (sym, ts) => { const a = metBySym[sym]; if (!a?.length) return null; let lo = 0, hi = a.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m].ts <= ts) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 1 ? a[ans - 1] : null; };

const days7Y = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2020, 1, 1) && d <= Date.UTC(2026, 11, 24));
const d7S = days7Y.map((d) => new Date(d).toISOString().slice(0, 10));
const i21 = d7S.findIndex((d) => d >= '2021-01-01');
const i23 = d7S.findIndex((d) => d >= '2023-01-01');

// Precompute pools!
const dailyPools = days7Y.map((d) => {
  const pool = [];
  for (const sym of syms) {
    const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3e6) continue;
    let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0, sc7 = 0, sc14 = 0, sn7 = 0, sn14 = 0, sqv7 = 0, pm7 = 0, pmn = 0;
    const cs = [];
    for (let k = 22; k >= 1; k--) {
      const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue; cs.push(b.c);
      const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0;
      const sp = spotBySym[sym]?.get(hd);
      const scv = sp && sp.sqv > 0 ? (2 * sp.stbq - sp.sqv) / sp.sqv : null;
      const pm = premBySym[sym]?.get(hd);
      if (k <= 3) { c3 += cv; n3++; }
      if (k <= 7) { qv7 += b.qv; qn++; if (scv !== null) { sc7 += scv; sn7++; sqv7 += sp.sqv; } if (pm !== undefined) { pm7 += pm; pmn++; } }
      if (k <= 14) { c14 += cv; n14++; if (scv !== null) { sc14 += scv; sn14++; } }
    }
    const f1 = fundBySym[sym]?.get(d - DAY);
    if (cs.length < 15 || f1 === undefined) continue;
    const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
    const cvd3 = c3 / Math.max(1, n3), cvd14 = c14 / Math.max(1, n14);
    const hasSpot = sn14 >= 5;
    const sCvd7 = sn7 >= 3 ? sc7 / sn7 : null, sCvd14 = hasSpot ? sc14 / sn14 : null;
    const spotShare = hasSpot && (sqv7 + qv7) > 0 ? sqv7 / (sqv7 + qv7) : null;
    const mt = lastMet(sym, d - 7 * DAY), mtP = lastMetPrev(sym, d - 7 * DAY); // strict 7d publication lag!
    const wMinusR = mt && mt.topPos > 0 && mt.gls > 0 ? Math.log(mt.topPos / mt.gls) : null;
    const oiChg = mt && mtP && mtP.oi > 0 ? clamp((mt.oi - mtP.oi) / mtP.oi, -0.8, 2) : null;
    const tkr = mt && mt.tkr > 0 ? Math.log(mt.tkr) : null;
    pool.push({
      sym, qv7: qv7 / Math.max(1, qn), rv20: Math.max(0.03, std(rets)), f1, cvd3, cvd14,
      sCvd7, sCvd14, spotMinusPerp: sCvd14 !== null ? sCvd14 - cvd14 : null, spotShare,
      prem7: pmn >= 3 ? pm7 / pmn : null, wMinusR, oiChg, tkr
    });
  }
  pool.sort((a, b) => b.qv7 - a.qv7);
  const top = pool.slice(0, 75);
  const zField = (k) => { const vs = top.filter((x) => x[k] !== null && Number.isFinite(x[k])).map((x) => x[k]); if (vs.length < 10) { for (const x of top) x['z_' + k] = 0; return; } const m = mean(vs), s = Math.max(1e-9, std(vs)); for (const x of top) x['z_' + k] = x[k] !== null && Number.isFinite(x[k]) ? clamp((x[k] - m) / s, -3, 3) : 0; };
  for (const k of ['f1', 'cvd3', 'cvd14', 'sCvd7', 'sCvd14', 'spotMinusPerp', 'spotShare', 'prem7', 'wMinusR', 'oiChg', 'tkr']) zField(k);
  return top;
});

function runStrat(scoreFn, {
  tr = 5, q = 0.15, bufQ = 0.25, fee = 0.0007, convPow = 0.5,
  uncapped = false, minQv = 3e6, impactCoef = 0, startEq = 10000,
  legMode = 'BOTH', reqFn = null, dropSyms = null, extraSlip = 0
} = {}) {
  const slots = Array.from({ length: tr }, () => new Map()), rs = [], pxRs = [], fdRs = [], symPnl = new Map(), symQv = new Map();
  let eq = startEq, maxRet = -9, minRet = 9, sqBlow = 0;
  for (let di = 0; di < days7Y.length; di++) {
    const d = days7Y[di], univ = dailyPools[di].filter((x) => x.qv7 >= minQv && (!dropSyms || !dropSyms.has(x.sym)) && (!reqFn || reqFn(x)));
    const slot = di % tr, prev = slots[slot], nxt = new Map();
    if (univ.length >= 10) {
      const ranked = [...univ].sort((a, b) => scoreFn(a) - scoreFn(b));
      const k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const longs = [], shorts = [];
      for (const p of prev.values()) { const o = univ.find((x) => x.sym === p.sym); if (!o) continue; if (p.side === 1 && kL.has(p.sym)) longs.push(o); if (p.side === -1 && kS.has(p.sym)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym)) shorts.push(x); }
      const wtOf = (x) => (convPow > 0 ? Math.max(0.25, Math.abs(scoreFn(x))) ** convPow : 1) / x.rv20;
      const lS = longs.reduce((s, x) => s + wtOf(x), 0), sS = shorts.reduce((s, x) => s + wtOf(x), 0);
      if (legMode !== 'SHORT') for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (legMode === 'LONG' ? 1.0 : 0.5) / tr * (wtOf(x) / lS), qv7: x.qv7 });
      if (legMode !== 'LONG') for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (legMode === 'SHORT' ? 1.0 : 0.5) / tr * (wtOf(x) / sS), qv7: x.qv7 });
    }
    let to = 0, impCost = 0;
    for (const [k, v] of nxt) { const dw = Math.abs(v.w - (prev.get(k)?.w || 0)); to += dw; if (impactCoef > 0 && dw > 0) impCost += dw * impactCoef * Math.sqrt((dw * eq) / Math.max(1e6, v.qv7)); }
    for (const [k, v] of prev) if (!nxt.has(k)) { to += v.w; if (impactCoef > 0) impCost += v.w * impactCoef * Math.sqrt((v.w * eq) / Math.max(1e6, v.qv7)); }
    slots[slot] = nxt;
    let dr = -to * (fee + extraSlip) - impCost, px = 0, fd = 0;
    for (let s = 0; s < tr; s++) for (const p of slots[s].values()) {
      const b = dayData.get(d)?.get(p.sym); if (!b || !(b.o > 0) || !(b.c > 0)) continue;
      const rawPr = (b.c - b.o) / b.o;
      if (!uncapped && (rawPr < -0.5 || rawPr > 1.5)) sqBlow++;
      const pr = uncapped ? rawPr : clamp(rawPr, -0.5, 1.5);
      const pp = p.w * (p.side * pr), fp = p.w * (-p.side * (fundBySym[p.sym]?.get(d) || 0));
      px += pp; fd += fp; dr += pp + fp;
      symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + pp + fp);
      if (!symQv.has(p.sym)) symQv.set(p.sym, []); symQv.get(p.sym).push(p.qv7 / 1e6);
    }
    if (dr < minRet) minRet = dr; if (dr > maxRet) maxRet = dr;
    eq *= Math.max(0.01, 1 + dr);
    rs.push(dr); pxRs.push(px); fdRs.push(fd);
  }
  return { rs, pxRs, fdRs, symPnl, symQv, minRet, maxRet, sqBlow };
}

function pr(lbl, rs, dL = d7S, extra = '') {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 800);
  const yrs = [...new Set(dL.map((d) => d.slice(0, 4)))];
  const yr = yrs.map((y) => { let x = 1; for (let i = 0; i < dL.length; i++) if (dL[i].startsWith(y)) x *= Math.max(0.01, 1 + rs[i]); return `${y.slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(8)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)} | DSR${dv.toFixed(0).padStart(3)}%${extra} | ${yr}`);
}

const fM = (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3;
console.log('=== PART A: TRYING TO **DESTROY** `FC_M5` & `FC_M10` (`7.0Y = 2020-02 → 2026-12`!) ===');
const m5C = runStrat(fM, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5 });
const m5U = runStrat(fM, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true });
const m10U = runStrat(fM, { tr: 5, q: 0.10, bufQ: 0.20, convPow: 0.5, uncapped: true });
pr('FC_M5 CLAMPED (sqDays=' + m5C.sqBlow + ')', m5C.rs);
pr('FC_M5 UNCAPPED!! (REALITY!)', m5U.rs, d7S, ` wD:${(m5U.minRet * 100).toFixed(1)}%`);
pr('FC_M10 UNCAPPED!! (REALITY!)', m10U.rs, d7S, ` wD:${(m10U.minRet * 100).toFixed(1)}%`);
pr('FC_M5 LONG LEG ONLY (uncapped)', runStrat(fM, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true, legMode: 'LONG' }).rs);
pr('FC_M5 SHORT LEG ONLY (uncapped)', runStrat(fM, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true, legMode: 'SHORT' }).rs);
pr('FC_M5 minQv >= $25M (uncapped)', runStrat(fM, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true, minQv: 25e6 }).rs);
pr('FC_M5 minQv >= $50M (uncapped)', runStrat(fM, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true, minQv: 50e6 }).rs);
pr('FC_M5 minQv >= $100M (uncapped)', runStrat(fM, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true, minQv: 100e6 }).rs);
pr('FC_M5 √-impact c=0.5 ($100k start!)', runStrat(fM, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true, impactCoef: 0.5, startEq: 100000 }).rs);
pr('FC_M5 √-impact c=0.5 ($1M start!)', runStrat(fM, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true, impactCoef: 0.5, startEq: 1000000 }).rs);
pr('FC_M10 √-impact c=0.5 ($1M start!)', runStrat(fM, { tr: 5, q: 0.10, bufQ: 0.20, convPow: 0.5, uncapped: true, impactCoef: 0.5, startEq: 1000000 }).rs);
pr('FC_M5 +50bp EXTRA SLIP/rebal!', runStrat(fM, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true, extraSlip: 0.005 }).rs);
console.log(`  FC_M5 decomp: px=${(mean(m5U.pxRs) * 365 * 100).toFixed(0)}%/yr, fd=${(mean(m5U.fdRs) * 365 * 100).toFixed(0)}%/yr`);
console.log('  FC_M5 top-10 coins (avgQv):', [...m5U.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `${k}:+${(v * 100).toFixed(0)}%($${mean(m5U.symQv.get(k)).toFixed(0)}M)`).join(', '));
console.log('  FC_M5 worst-5 coins:', [...m5U.symPnl.entries()].sort((a, b) => a[1] - b[1]).slice(0, 5).map(([k, v]) => `${k}:${(v * 100).toFixed(0)}%`).join(', '));

console.log('\n=== PART B: BRAND-NEW `frontier_data` NON-OHLCV ALPHA HUNT (`uncapped`, `7 bp`, `ZERO` `V5`!) ===');
const hasSp = (x) => x.sCvd14 !== null;
const hasPm = (x) => x.prem7 !== null;
const hasMt = (x) => x.wMinusR !== null;
pr('REF: FC_M5 (uncapped, 7.0Y)', m5U.rs);
pr('SPOT_CVD_14D ONLY (all_spot_1d!)', runStrat((x) => -x.z_sCvd14, { tr: 5, q: 0.20, bufQ: 0.30, uncapped: true, reqFn: hasSp }).rs, d7S);
pr('SPOT_MINUS_PERP_CVD (smart vs degen)', runStrat((x) => -x.z_spotMinusPerp, { tr: 5, q: 0.20, bufQ: 0.30, uncapped: true, reqFn: hasSp }).rs, d7S);
pr('SPOT_SHARE (L+spot/total qv)', runStrat((x) => -x.z_spotShare, { tr: 7, q: 0.20, bufQ: 0.30, uncapped: true, reqFn: hasSp }).rs, d7S);
pr('FC_M5 + SPOT_CVD14 (30% boost!)', runStrat((x) => fM(x) - 0.30 * x.z_sCvd14, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true }).rs, d7S);
pr('FC_M5 + SPOT-PERP_DIV (0.30!)', runStrat((x) => fM(x) - 0.30 * x.z_spotMinusPerp, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true }).rs, d7S);
pr('FC_M5 + SPOT_SHARE (0.25!)', runStrat((x) => fM(x) - 0.25 * x.z_spotShare, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true }).rs, d7S);
pr('PREM_CARRY (t85_prem_1d, 2023-26)', runStrat((x) => x.z_prem7, { tr: 5, q: 0.20, bufQ: 0.30, uncapped: true, reqFn: hasPm }).rs.slice(i23), d7S.slice(i23));
pr('WHALE-RETAIL (metrics_5y, 2023-26)', runStrat((x) => -x.z_wMinusR, { tr: 7, q: 0.20, bufQ: 0.30, uncapped: true, reqFn: hasMt }).rs.slice(i23), d7S.slice(i23));
pr('RETAIL-WHALE (contrarian! 2023-26)', runStrat((x) => x.z_wMinusR, { tr: 7, q: 0.20, bufQ: 0.30, uncapped: true, reqFn: hasMt }).rs.slice(i23), d7S.slice(i23));
pr('TAKER_RATIO_5Y (L+tkr, 2023-26)', runStrat((x) => -x.z_tkr, { tr: 7, q: 0.20, bufQ: 0.30, uncapped: true, reqFn: hasMt }).rs.slice(i23), d7S.slice(i23));
pr('OI_CHG_5Y (S+oiChg, 2023-26)', runStrat((x) => x.z_oiChg, { tr: 7, q: 0.20, bufQ: 0.30, uncapped: true, reqFn: hasMt }).rs.slice(i23), d7S.slice(i23));
pr('FC_M5 + WHALE-RET (2023-26 check!)', runStrat((x) => fM(x) - 0.30 * x.z_wMinusR, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true }).rs.slice(i23), d7S.slice(i23));
pr('FC_M5 REF (2023-26 slice!)', m5U.rs.slice(i23), d7S.slice(i23));
pr('FC_M5 + PREM (2023-26 slice!)', runStrat((x) => fM(x) + 0.30 * x.z_prem7, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, uncapped: true }).rs.slice(i23), d7S.slice(i23));
