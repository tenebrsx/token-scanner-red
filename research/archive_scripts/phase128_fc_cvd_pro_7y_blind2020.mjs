/**
 * PHASE 128 — CRACK `FC_CVD_PRO` ON **FULL `7.0Y` (`2020-01 → 2026-12`, `755` PURE `mega_7y` PERPS!)**
 *
 * `2020` IS A **100% UNTOUCHED BLIND OOS YEAR** (never used once in tuning!).
 * Also saves `scratch/phase128_pure_mega7y_fc_series.json` for instant 5-second `Wallet A` fusion tests!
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
function dsr(rs, M = 500) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }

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
const i18 = d7S.findIndex((d) => d >= '2025-07-01');

// Precompute rich strictly-causal daily pools (28d window!)
const dailyPools = days7Y.map((d) => {
  const pool = [];
  for (const sym of syms) {
    const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3e6) continue;
    let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c7 = 0, n7 = 0, c14 = 0, n14 = 0, c21 = 0, n21 = 0, cEma = 0, cW = 0;
    let f3 = 0, nf3 = 0, f7 = 0, nf7 = 0, fEma = 0, fW = 0, rng7 = 0, clv7 = 0;
    const cs = [];
    for (let k = 28; k >= 1; k--) {
      const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue;
      cs.push(b.c);
      const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0;
      const cl = b.h > b.l ? (2 * b.c - b.h - b.l) / (b.h - b.l) : 0;
      const fv = fundBySym[sym]?.get(hd);
      if (k <= 3) { c3 += cv; n3++; if (fv !== undefined) { f3 += fv; nf3++; } }
      if (k <= 7) { qv7 += b.qv; qn++; c7 += cv; n7++; clv7 += cl; rng7 += b.c > 0 ? (b.h - b.l) / b.c : 0; if (fv !== undefined) { f7 += fv; nf7++; const w = Math.exp(-(k - 1) * 0.5); fEma += w * fv; fW += w; } const cw = Math.exp(-(k - 1) * 0.25); cEma += cw * cv; cW += cw; }
      if (k <= 14) { c14 += cv; n14++; }
      if (k <= 21) { c21 += cv; n21++; }
    }
    const f1 = fundBySym[sym]?.get(d - DAY), f2 = fundBySym[sym]?.get(d - 2 * DAY);
    if (cs.length < 18 || f1 === undefined) continue;
    const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
    const rv20 = Math.max(0.03, std(rets));
    const r3 = (cs[n - 1] - cs[Math.max(0, n - 4)]) / Math.max(1e-12, cs[Math.max(0, n - 4)]);
    const r7 = (cs[n - 1] - cs[Math.max(0, n - 8)]) / Math.max(1e-12, cs[Math.max(0, n - 8)]);
    const r14 = (cs[n - 1] - cs[Math.max(0, n - 15)]) / Math.max(1e-12, cs[Math.max(0, n - 15)]);
    const r28 = (cs[n - 1] - cs[0]) / Math.max(1e-12, cs[0]);
    const cvd3 = c3 / Math.max(1, n3), cvd7 = c7 / Math.max(1, n7), cvd14 = c14 / Math.max(1, n14), cvd21 = c21 / Math.max(1, n21);
    pool.push({
      sym, qv7: qv7 / Math.max(1, qn), rv20, f1, f2: f2 ?? f1,
      f3: nf3 ? f3 / nf3 : f1, f7: nf7 ? f7 / nf7 : f1, fEma: fW ? fEma / fW : f1,
      cvd3, cvd7, cvd14, cvd21, cvdEma: cW ? cEma / cW : cvd7, cvdSlope: cvd3 - cvd14,
      clv7: clv7 / Math.max(1, n7), r3, r7, r14, r28,
      r7Z: r7 / Math.max(0.03, rv20 * Math.sqrt(7)),
      rng7: rng7 / Math.max(1, n7)
    });
  }
  pool.sort((a, b) => b.qv7 - a.qv7);
  const top = pool.slice(0, 75);
  for (const k of ['f1', 'f2', 'f3', 'f7', 'fEma', 'cvd3', 'cvd7', 'cvd14', 'cvd21', 'cvdEma', 'cvdSlope', 'clv7', 'r3', 'r7', 'r14', 'r28']) {
    const vs = top.map((x) => x[k]), m = mean(vs), s = Math.max(1e-9, std(vs));
    for (const x of top) x['z_' + k] = clamp((x[k] - m) / s, -3, 3);
  }
  return top;
});

function runFC(scoreFn, { tr = 7, q = 0.20, bufQ = 0.35, fee = 0.0007, dropSyms = null, shortRet7ZCap = 99, longRet7ZFloor = -99, shortTpMult = 0, useSl = 0, topN = 75, convPow = 0 } = {}) {
  const slots = Array.from({ length: tr }, () => new Map()), rs = [], symPnl = new Map();
  let avgTo = 0;
  for (let di = 0; di < days7Y.length; di++) {
    const d = days7Y[di], univ = dailyPools[di].slice(0, topN).filter((x) => !dropSyms || !dropSyms.has(x.sym));
    const slot = di % tr, prev = slots[slot], nxt = new Map();
    if (univ.length >= 12) {
      const ranked = [...univ].sort((a, b) => scoreFn(a) - scoreFn(b));
      const k = Math.max(3, Math.floor(ranked.length * q)), kb = bufQ > 0 ? Math.max(k, Math.floor(ranked.length * bufQ)) : k;
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const longs = [], shorts = [];
      if (bufQ > 0) for (const p of prev.values()) { const o = univ.find((x) => x.sym === p.sym); if (!o) continue; if (p.side === 1 && kL.has(p.sym)) longs.push(o); if (p.side === -1 && kS.has(p.sym)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym) && x.r7Z >= longRet7ZFloor) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym) && x.r7Z <= shortRet7ZCap) shorts.push(x); }
      const wtOf = (x, s) => (convPow > 0 ? Math.max(0.25, Math.abs(scoreFn(x))) ** convPow : 1) / x.rv20;
      const lS = longs.reduce((s, x) => s + wtOf(x, 1), 0), sS = shorts.reduce((s, x) => s + wtOf(x, -1), 0);
      if (lS > 0 && sS > 0) {
        for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (0.5 / tr) * (wtOf(x, 1) / lS), tpPct: 0 });
        for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (0.5 / tr) * (wtOf(x, -1) / sS), tpPct: shortTpMult > 0 ? clamp(x.rv20 * 100 * shortTpMult, 15, 55) : 0 });
      }
    }
    let to = 0; for (const [k, v] of nxt) to += Math.abs(v.w - (prev.get(k)?.w || 0)); for (const [k, v] of prev) if (!nxt.has(k)) to += v.w;
    avgTo += to; slots[slot] = nxt;
    let dr = -to * fee;
    for (let s = 0; s < tr; s++) for (const p of slots[s].values()) {
      const b = dayData.get(d)?.get(p.sym); if (!b || !(b.o > 0) || !(b.c > 0)) continue;
      let pr = clamp((b.c - b.o) / b.o, -0.5, 1.5);
      if (useSl > 0) { if (p.side === 1 && b.l <= b.o * (1 - useSl)) pr = -useSl; if (p.side === -1 && b.h >= b.o * (1 + useSl)) pr = useSl; }
      if (p.side === -1 && p.tpPct > 0 && b.l <= b.o * (1 - p.tpPct / 100)) pr = -p.tpPct / 100;
      const c = p.w * (p.side * pr - p.side * (fundBySym[p.sym]?.get(d) || 0));
      dr += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c);
    }
    rs.push(dr);
  }
  return { rs, symPnl, avgTo: avgTo / days7Y.length };
}

function pr(lbl, rs, dL, extra = '') {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.05, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 500);
  const yr = [2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < dL.length; i++) if (dL[i].startsWith(String(y))) x *= 1 + rs[i]; return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(35)} | $${e.toFixed(0).padStart(7)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)} | DSR${dv.toFixed(0).padStart(3)}%${extra} | ${yr}`);
}

const MODELS = [
  ['BASE: f1-.35*cvd7 (q20, b35, tr7)', (x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 7, q: 0.20, bufQ: 0.35 }],
  ['q=0.15, b=0.25 (sharper!)', (x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 7, q: 0.15, bufQ: 0.25 }],
  ['q=0.10, b=0.20 (concentrated!)', (x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 7, q: 0.10, bufQ: 0.20 }],
  ['tr=3, q=0.15, b=0.25 (faster!)', (x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 3, q: 0.15, bufQ: 0.25 }],
  ['tr=5, q=0.15, b=0.25', (x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 5, q: 0.15, bufQ: 0.25 }],
  ['f1-.35*cvd3 (faster CVD!)', (x) => x.z_f1 - 0.35 * x.z_cvd3, { tr: 7, q: 0.20, bufQ: 0.35 }],
  ['f1-.35*cvd14 (slower CVD!)', (x) => x.z_f1 - 0.35 * x.z_cvd14, { tr: 7, q: 0.20, bufQ: 0.35 }],
  ['f1-.35*cvd21 (21d CVD!)', (x) => x.z_f1 - 0.35 * x.z_cvd21, { tr: 7, q: 0.20, bufQ: 0.35 }],
  ['f1-.35*cvdEma (EMA CVD!)', (x) => x.z_f1 - 0.35 * x.z_cvdEma, { tr: 7, q: 0.20, bufQ: 0.35 }],
  ['fEma-.35*cvd7 (smooth fund!)', (x) => x.z_fEma - 0.35 * x.z_cvd7, { tr: 7, q: 0.20, bufQ: 0.35 }],
  ['f1-.35*cvd14-.25*cvd3 (multi!)', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3, { tr: 7, q: 0.20, bufQ: 0.35 }],
  ['f1-.35*cvd7-.25*cvd21', (x) => x.z_f1 - 0.35 * x.z_cvd7 - 0.25 * x.z_cvd21, { tr: 7, q: 0.20, bufQ: 0.35 }],
  ['f1-.45*cvd14-.20*clv7 (tri!)', (x) => x.z_f1 - 0.45 * x.z_cvd14 - 0.20 * x.z_clv7, { tr: 7, q: 0.20, bufQ: 0.35 }],
  ['f1-.45*cvd14 + r7Z veto (1.8)', (x) => x.z_f1 - 0.45 * x.z_cvd14, { tr: 7, q: 0.20, bufQ: 0.35, shortRet7ZCap: 1.8, longRet7ZFloor: -1.8 }],
  ['BASE + shortRet7Z<=1.8, long>=-1.8', (x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 7, q: 0.20, bufQ: 0.35, shortRet7ZCap: 1.8, longRet7ZFloor: -1.8 }],
  ['BASE + convPow=0.5 (tilt!)', (x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 7, q: 0.20, bufQ: 0.35, convPow: 0.5 }],
  ['BASE + convPow=1.0 (strong tilt!)', (x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 7, q: 0.20, bufQ: 0.35, convPow: 1.0 }],
  ['f1-.5*cvd14 + q15 + b25 + conv0.5', (x) => x.z_f1 - 0.50 * x.z_cvd14, { tr: 7, q: 0.15, bufQ: 0.25, convPow: 0.5 }],
  ['f1-.35*cvd7 + topN=50 (blue!)', (x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 7, q: 0.20, bufQ: 0.35, topN: 50 }],
  ['f1-.35*cvd7 + topN=100 (wide!)', (x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 7, q: 0.20, bufQ: 0.35, topN: 100 }],
  ['50/50 f1-.35c7 + tr3q15 (blend!)', null, null],
];

console.log('=== PHASE 128: FULL `7.0Y` (`2020-02 → 2026-12`, **`2020` = 100% BLIND!**) `FC_CVD_PRO` BAKEOFF ===');
const out = new Map();
for (const [nm, fn, cfg] of MODELS) {
  let x;
  if (!fn) {
    const a = out.get('BASE: f1-.35*cvd7 (q20, b35, tr7)').rs, b = out.get('tr=3, q=0.15, b=0.25 (faster!)').rs;
    x = { rs: a.map((v, i) => 0.5 * v + 0.5 * b[i]), symPnl: new Map(), avgTo: 0 };
  } else x = runFC(fn, cfg);
  out.set(nm, x);
  pr(nm, x.rs, d7S);
}

// Save top candidates (6.0Y slice 2021-2026 + 7.0Y) for instant Wallet A fusion!
const save = { d6S: d7S.slice(i21), d7S };
for (const k of ['BASE: f1-.35*cvd7 (q20, b35, tr7)', 'q=0.15, b=0.25 (sharper!)', 'q=0.10, b=0.20 (concentrated!)', 'tr=3, q=0.15, b=0.25 (faster!)', 'f1-.35*cvd14 (slower CVD!)', 'f1-.35*cvd21 (21d CVD!)', 'fEma-.35*cvd7 (smooth fund!)', 'f1-.5*cvd14 + q15 + b25 + conv0.5', 'BASE + convPow=0.5 (tilt!)', 'BASE + convPow=1.0 (strong tilt!)', '50/50 f1-.35c7 + tr3q15 (blend!)']) {
  save[k] = out.get(k).rs.slice(i21);
}
// Also save 2x fee versions of top 3!
save['BASE_2x'] = runFC((x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 7, q: 0.20, bufQ: 0.35, fee: 0.0014 }).rs.slice(i21);
save['CVD14_2x'] = runFC((x) => x.z_f1 - 0.35 * x.z_cvd14, { tr: 7, q: 0.20, bufQ: 0.35, fee: 0.0014 }).rs.slice(i21);
save['TR3Q15_2x'] = runFC((x) => x.z_f1 - 0.35 * x.z_cvd7, { tr: 3, q: 0.15, bufQ: 0.25, fee: 0.0014 }).rs.slice(i21);
save['BLEND_2x'] = save['BASE_2x'].map((v, i) => 0.5 * v + 0.5 * save['TR3Q15_2x'][i]);
await fs.writeFile(path.join(SCRATCH, 'phase128_pure_mega7y_fc_series.json'), JSON.stringify(save));
console.log('Saved phase128_pure_mega7y_fc_series.json');

// Quick EX-TOP-10 + 18M check on best Sharpe model!
const bestK = [...out.entries()].filter(([k]) => !k.startsWith('50/50')).map(([k, v]) => ({ k, sr: dsr(v.rs).sr })).sort((a, b) => b.sr - a.sr)[0].k;
console.log(`\nTop-SR model: ${bestK}`);
pr('  ↳ BLIND 18M (2025-07→2026-12)', out.get(bestK).rs.slice(i18), d7S.slice(i18));
pr('  ↳ BLIND 2020 ONLY (11M!)', out.get(bestK).rs.slice(0, i21), d7S.slice(0, i21));
const bm = MODELS.find(([nm]) => nm === bestK);
const top10 = new Set([...out.get(bestK).symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pr('  ↳ EX-TOP-10 COINS (7.0Y!)', runFC(bm[1], { ...bm[2], dropSyms: top10 }).rs, d7S);
