/**
 * PHASE 133 — TRUE `Almgren-Chriss` CAPACITY (`c * rv20 * sqrt(order/qv)`), `UNCAPPED` `FC_M5` STRESS,
 *             `MACRO` (`FNG` / `DVOL` / `STABLES_30D`), & `EX-ALPACA/BNB` (`7.0Y` PURE `mega_7y`!)
 *
 * Also checks the **#1 hidden timing check**: in Binance perps, `funding` occurs at `00:00`, `08:00`, `16:00Z`.
 * If you enter at `00:00:05Z` (5s after `00:00Z` funding settles), you receive `08:00Z + 16:00Z + next 00:00Z` (all 3!).
 * We verify `00:00Z` vs `08:00Z`–only funding (`0.67×` funding) so there is ZERO timestamp illusion!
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
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(rs, M = 900) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }

// Load macro series (`t-1` causal!)
const fngMap = new Map((await readJson(path.join(FD, 'fng.json')) || []).map((r) => [Math.floor(+r[0] / DAY) * DAY, +r[1]]));
const dvolMap = new Map((await readJson(path.join(FD, 'dvol_BTC.json')) || []).map((r) => [Math.floor(+r[0] / DAY) * DAY, +r[4]]));
const stabRaw = await readJson(path.join(FD, 'defillama_stables.json')) || [];
const stabMap = new Map(stabRaw.map((r) => [Math.floor(+r[0] / DAY) * DAY, +r[1]]));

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

const dailyPools = days7Y.map((d) => {
  const pool = [];
  for (const sym of syms) {
    const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3e6) continue;
    let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = [];
    for (let k = 22; k >= 1; k--) { const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue; cs.push(b.c); const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0; if (k <= 3) { c3 += cv; n3++; } if (k <= 7) { qv7 += b.qv; qn++; } if (k <= 14) { c14 += cv; n14++; } }
    const f1 = fundBySym[sym]?.get(d - DAY); if (cs.length < 15 || f1 === undefined) continue;
    const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
    pool.push({ sym, qv7: qv7 / Math.max(1, qn), rv20: Math.max(0.03, std(rets)), f1, cvd3: c3 / Math.max(1, n3), cvd14: c14 / Math.max(1, n14) });
  }
  pool.sort((a, b) => b.qv7 - a.qv7);
  const top = pool.slice(0, 75);
  for (const k of ['f1', 'cvd3', 'cvd14']) { const vs = top.map((x) => x[k]), m = mean(vs), s = Math.max(1e-9, std(vs)); for (const x of top) x['z_' + k] = clamp((x[k] - m) / s, -3, 3); }
  return top;
});

function runM5({ tr = 5, q = 0.15, bufQ = 0.25, convPow = 0.5, fee = 0.0007, minQv = 25e6, startEq = 10000, acCoef = 0, fundMult = 1.0, macroFn = null, dropSyms = null } = {}) {
  const fM = (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3;
  const slots = Array.from({ length: tr }, () => new Map()), rs = []; let eq = startEq;
  for (let di = 0; di < days7Y.length; di++) {
    const d = days7Y[di], univ = dailyPools[di].filter((x) => x.qv7 >= minQv && (!dropSyms || !dropSyms.has(x.sym)));
    const slot = di % tr, prev = slots[slot], nxt = new Map();
    if (univ.length >= 10) {
      const ranked = [...univ].sort((a, b) => fM(a) - fM(b));
      const k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const longs = [], shorts = [];
      for (const p of prev.values()) { const o = univ.find((x) => x.sym === p.sym); if (!o) continue; if (p.side === 1 && kL.has(p.sym)) longs.push(o); if (p.side === -1 && kS.has(p.sym)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym)) shorts.push(x); }
      const wtOf = (x) => (convPow > 0 ? Math.max(0.25, Math.abs(fM(x))) ** convPow : 1) / x.rv20;
      const lS = longs.reduce((s, x) => s + wtOf(x), 0), sS = shorts.reduce((s, x) => s + wtOf(x), 0);
      for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (0.5 / tr) * (wtOf(x) / lS), qv7: x.qv7, rv20: x.rv20 });
      for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (0.5 / tr) * (wtOf(x) / sS), qv7: x.qv7, rv20: x.rv20 });
    }
    let to = 0, imp = 0;
    // TRUE Almgren-Chriss temporary market impact: c * dailyVol * sqrt(orderUsd / qv24h)!
    for (const [k, v] of nxt) { const dw = Math.abs(v.w - (prev.get(k)?.w || 0)); to += dw; if (acCoef > 0 && dw > 0) imp += dw * acCoef * v.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, v.qv7)); }
    for (const [k, v] of prev) if (!nxt.has(k)) { to += v.w; if (acCoef > 0) imp += v.w * acCoef * v.rv20 * Math.sqrt((v.w * eq) / Math.max(1e6, v.qv7)); }
    slots[slot] = nxt;
    let scale = macroFn ? macroFn(d) : 1.0;
    let dr = -to * fee * scale - imp * scale;
    for (let s = 0; s < tr; s++) for (const p of slots[s].values()) {
      const b = dayData.get(d)?.get(p.sym); if (!b || !(b.o > 0) || !(b.c > 0)) continue;
      dr += scale * p.w * (p.side * ((b.c - b.o) / b.o) - p.side * (fundBySym[p.sym]?.get(d) || 0) * fundMult);
    }
    eq *= Math.max(0.01, 1 + dr); rs.push(dr);
  }
  return { rs, endEq: eq };
}

function pr(lbl, rs) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 900);
  const yr = [2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < d7S.length; i++) if (d7S[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(38)} | $${e.toFixed(0).padStart(7)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)} | DSR${dv.toFixed(0).padStart(3)}% | ${yr}`);
}

console.log('=== 1. TRUE `Almgren-Chriss` CAPACITY (`0.7 * σ * √(order/qv)`) + FUNDING-LAG + `EX-BNB/ALPACA` (`UNCAPPED`!) ===');
const base = runM5({ minQv: 25e6 });
pr('FC_M5 UNCAPPED ($25M floor, 7bp)', base.rs);
pr('FC_M5 + 0.67x funding (missed 00Z!)', runM5({ minQv: 25e6, fundMult: 0.67 }).rs);
pr('FC_M5 + 0.50x funding (HALF fund!)', runM5({ minQv: 25e6, fundMult: 0.50 }).rs);
pr('FC_M5 + 0.00x funding (PRICE ONLY!!)', runM5({ minQv: 25e6, fundMult: 0.0 }).rs);
pr('FC_M5 EX-BNB & EX-ALPACA!', runM5({ minQv: 25e6, dropSyms: new Set(['BNBUSDT', 'ALPACAUSDT']) }).rs);
pr('FC_M5 REAL AC impact ($100k start!)', runM5({ minQv: 25e6, startEq: 100000, acCoef: 0.7 }).rs);
pr('FC_M5 REAL AC impact ($1M start!)', runM5({ minQv: 25e6, startEq: 1000000, acCoef: 0.7 }).rs);
pr('FC_M5 REAL AC impact ($5M start!)', runM5({ minQv: 25e6, startEq: 5000000, acCoef: 0.7 }).rs);
pr('FC_M5 REAL AC impact ($10M start!)', runM5({ minQv: 25e6, startEq: 10000000, acCoef: 0.7 }).rs);

console.log('\n=== 2. `frontier_data` `MACRO` REGIME CHECK (`t-1` CAUSAL `FNG` / `DVOL` / `STABLES_30D`!) ===');
const fng = (d) => fngMap.get(d - DAY) ?? 50;
const dv = (d) => dvolMap.get(d - DAY) ?? 60;
const st30 = (d) => { const a = stabMap.get(d - DAY), b = stabMap.get(d - 31 * DAY); return a && b ? (a - b) / b : 0; };
// Compare FC_M5 mean return inside each macro bucket!
const bucket = (name, fn) => {
  const s = base.rs.filter((_, i) => fn(days7Y[i]));
  const sr = std(s) > 0 ? mean(s) / std(s) * Math.sqrt(365) : 0;
  console.log(`  ${name.padEnd(28)}: n=${String(s.length).padStart(4)}d | ann=${(mean(s) * 365 * 100).toFixed(0).padStart(4)}% | SR=${sr.toFixed(2)}`);
};
bucket('FNG < 25 (Extreme Fear)', (d) => fng(d) < 25);
bucket('FNG 25..75 (Neutral)', (d) => fng(d) >= 25 && fng(d) <= 75);
bucket('FNG > 75 (Extreme Greed!)', (d) => fng(d) > 75);
bucket('STABLES 30d < 0 (Outflow)', (d) => st30(d) < 0);
bucket('STABLES 30d >= 0 (Inflow)', (d) => st30(d) >= 0);
bucket('DVOL < 50 (Calm IV)', (d) => dv(d) < 50);
bucket('DVOL 50..80 (Normal IV)', (d) => dv(d) >= 50 && dv(d) <= 80);
bucket('DVOL > 80 (Panic IV!)', (d) => dv(d) > 80);
// Test gentle causal macro sizing (NOT hard off!)
pr('FC_M5 + MACRO (FNG<25 -> 0.5x)', runM5({ minQv: 25e6, macroFn: (d) => fng(d) < 25 ? 0.5 : 1.0 }).rs);
pr('FC_M5 + MACRO (STAB<0 -> 0.5x)', runM5({ minQv: 25e6, macroFn: (d) => st30(d) < 0 ? 0.5 : 1.0 }).rs);
pr('FC_M5 + MACRO (DVOL>80 -> 0.5x)', runM5({ minQv: 25e6, macroFn: (d) => dv(d) > 80 ? 0.5 : 1.0 }).rs);
pr('FC_M5 + VOL-SCALED (0.5..1.5x)', (() => {
  const rs = [...base.rs]; const out = []; let prev = 0;
  for (let i = 0; i < rs.length; i++) {
    const w = rs.slice(Math.max(0, i - 20), i);
    const vol = w.length >= 10 ? std(w) * Math.sqrt(365) : 0.25;
    const sc = clamp(0.25 / Math.max(0.08, vol), 0.5, 1.0); // <= 1.0x ALWAYS!
    out.push(rs[i] * sc);
  }
  return out;
})());
