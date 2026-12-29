/**
 * PHASE 130 — BRAND-NEW `mega_7y` MICROSTRUCTURE ALPHA HUNT (`r[6] = trades` -> WHALE AVG-TRADE-SIZE!)
 *             + `FC_MULTI_CONV` + `EXPLICIT LEVERAGE FRONTIER` PREP (`7.0Y: 2020-02 → 2026-12`!)
 *
 * Tests 8 NEVER-TESTED microstructure factors hidden in `mega_7y/1d` (`[t, o, h, l, c, qv, trades, tbq]`):
 *   1. `avgTradeSize` (`qv / trades`, whale vs retail!) — `z(ts1 / ts14)` (whale entering vs exiting!)
 *   2. `tradeCountSurge` (`trades_3d / trades_21d` — retail crowd frenzy!)
 *   3. `realizedSkew` (`mean(r^3)/sd^3` over 20d — lottery vs grinder!)
 *   4. `upDnVol` (`sqrt(mean(r_+^2) / mean(r_-^2))` — upside breakout vs downside dump!)
 *   5. `hiProx28` (`close / max(high_28d)` — momentum anchor!)
 *   6. `idioRet14` (`r14 - beta*rBTC14` — residual momentum!)
 *   7. `amihud20` (`mean(|r| / qv)` — illiquidity premium!)
 *   8. `tbqSizeInteraction` (`cvd7 * (ts1/ts14)` — whale-driven buy flow!)
 * Plus full **`FC_MULTI_CONV`** (`q10..q20`, `tr3/5/7`, `convPow`, `shortTpMult`) torture on `7.0Y`!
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
const corr = (x, y) => { const mx = mean(x), my = mean(y); let n = 0, dx = 0, dy = 0; for (let i = 0; i < x.length; i++) { const a = x[i] - mx, b = y[i] - my; n += a * b; dx += a * a; dy += b * b; } return dx > 0 && dy > 0 ? n / Math.sqrt(dx * dy) : 0; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(rs, M = 600) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }

const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), syms = [], fundBySym = {}, btc1d = new Map();
for (const r of await readJson(path.join(P1D, 'BTCUSDT.json')) || []) btc1d.set(+r[0], +r[4]);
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
const i21 = d7S.findIndex((d) => d >= '2021-01-01'), i18 = d7S.findIndex((d) => d >= '2025-07-01');

// Precompute daily pools with NEW microstructure factors!
const dailyPools = days7Y.map((d) => {
  const btcCs = []; for (let k = 28; k >= 1; k--) { const c = btc1d.get(d - k * DAY); if (c) btcCs.push(c); }
  const bRets = []; for (let i = 1; i < btcCs.length; i++) bRets.push((btcCs[i] - btcCs[i - 1]) / Math.max(1e-12, btcCs[i - 1]));
  const btcR14 = btcCs.length >= 15 ? (btcCs.at(-1) - btcCs[btcCs.length - 15]) / btcCs[btcCs.length - 15] : 0;
  const pool = [];
  for (const sym of syms) {
    const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3e6) continue;
    let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c7 = 0, n7 = 0, c14 = 0, n14 = 0;
    let ts3 = 0, ts21 = 0, nts3 = 0, nts21 = 0, tr3 = 0, tr21 = 0, maxH = 0, amihud = 0, amN = 0;
    const cs = [], rets = [];
    for (let k = 28; k >= 1; k--) {
      const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue;
      if (cs.length > 0) rets.push((b.c - cs.at(-1)) / Math.max(1e-12, cs.at(-1)));
      cs.push(b.c); if (b.h > maxH) maxH = b.h;
      const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0;
      const avgTs = b.tr > 0 ? b.qv / b.tr : 0;
      if (k <= 3) { c3 += cv; n3++; if (avgTs > 0) { ts3 += avgTs; nts3++; } tr3 += b.tr; }
      if (k <= 7) { qv7 += b.qv; qn++; c7 += cv; n7++; }
      if (k <= 14) { c14 += cv; n14++; }
      if (k <= 21) { if (avgTs > 0) { ts21 += avgTs; nts21++; } tr21 += b.tr; if (b.qv > 0 && rets.length > 0) { amihud += Math.abs(rets.at(-1)) / b.qv; amN++; } }
    }
    const f1 = fundBySym[sym]?.get(d - DAY);
    if (cs.length < 18 || rets.length < 16 || f1 === undefined) continue;
    const r20 = rets.slice(-20), rv20 = Math.max(0.03, std(r20)), m20 = mean(r20);
    const skew = mean(r20.map((r) => ((r - m20) / rv20) ** 3));
    const up = r20.filter((r) => r > 0), dn = r20.filter((r) => r < 0);
    const upDn = Math.sqrt((up.length ? mean(up.map((r) => r * r)) : 1e-6) / Math.max(1e-6, dn.length ? mean(dn.map((r) => r * r)) : 1e-6));
    const r14 = (cs.at(-1) - cs[Math.max(0, cs.length - 15)]) / Math.max(1e-12, cs[Math.max(0, cs.length - 15)]);
    const tsRatio = nts3 && nts21 && ts21 > 0 ? Math.log(clamp((ts3 / nts3) / (ts21 / nts21), 0.2, 5)) : 0;
    const trSurge = tr21 > 0 ? Math.log(clamp((tr3 / 3) / (tr21 / 21), 0.1, 10)) : 0;
    const cvd3 = c3 / Math.max(1, n3), cvd7 = c7 / Math.max(1, n7), cvd14 = c14 / Math.max(1, n14);
    const hiProx = maxH > 0 ? cs.at(-1) / maxH : 0.5;
    // Simple beta estimate vs BTC
    let beta = 1; if (bRets.length >= 16) { const len = Math.min(18, r20.length, bRets.length); const rx = r20.slice(-len), bx = bRets.slice(-len); const vb = std(bx) ** 2; if (vb > 1e-7) beta = clamp(corr(rx, bx) * std(rx) / std(bx), -1, 3); }
    const idio14 = r14 - beta * btcR14;
    pool.push({
      sym, qv7: qv7 / Math.max(1, qn), rv20, f1, cvd3, cvd7, cvd14,
      tsRatio, trSurge, skew, upDn: Math.log(clamp(upDn, 0.2, 5)), hiProx, idio14,
      amihud: amN ? Math.log(Math.max(1e-14, amihud / amN)) : 0,
      tbqWhale: cvd7 * (1 + clamp(tsRatio, -0.8, 1.5)),
      r28: (cs.at(-1) - cs[0]) / Math.max(1e-12, cs[0]),
      dollarImb: cvd7 * Math.log10(Math.max(1e6, qv7 / Math.max(1, qn)))
    });
  }
  pool.sort((a, b) => b.qv7 - a.qv7);
  const top = pool.slice(0, 75);
  for (const k of ['f1', 'cvd3', 'cvd7', 'cvd14', 'tsRatio', 'trSurge', 'skew', 'upDn', 'hiProx', 'idio14', 'amihud', 'tbqWhale', 'r28', 'dollarImb']) {
    const vs = top.map((x) => x[k]), m = mean(vs), s = Math.max(1e-9, std(vs));
    for (const x of top) x['z_' + k] = clamp((x[k] - m) / s, -3, 3);
  }
  return top;
});

function runFC(scoreFn, { tr = 7, q = 0.20, bufQ = 0.35, fee = 0.0007, convPow = 0, shortTpMult = 0, dropSyms = null } = {}) {
  const slots = Array.from({ length: tr }, () => new Map()), rs = [], symPnl = new Map();
  for (let di = 0; di < days7Y.length; di++) {
    const d = days7Y[di], univ = dailyPools[di].filter((x) => !dropSyms || !dropSyms.has(x.sym));
    const slot = di % tr, prev = slots[slot], nxt = new Map();
    if (univ.length >= 12) {
      const ranked = [...univ].sort((a, b) => scoreFn(a) - scoreFn(b));
      const k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const longs = [], shorts = [];
      for (const p of prev.values()) { const o = univ.find((x) => x.sym === p.sym); if (!o) continue; if (p.side === 1 && kL.has(p.sym)) longs.push(o); if (p.side === -1 && kS.has(p.sym)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym)) shorts.push(x); }
      const wtOf = (x) => (convPow > 0 ? Math.max(0.25, Math.abs(scoreFn(x))) ** convPow : 1) / x.rv20;
      const lS = longs.reduce((s, x) => s + wtOf(x), 0), sS = shorts.reduce((s, x) => s + wtOf(x), 0);
      for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (0.5 / tr) * (wtOf(x) / lS), tpPct: 0 });
      for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (0.5 / tr) * (wtOf(x) / sS), tpPct: shortTpMult > 0 ? clamp(x.rv20 * 100 * shortTpMult, 15, 55) : 0 });
    }
    let to = 0; for (const [k, v] of nxt) to += Math.abs(v.w - (prev.get(k)?.w || 0)); for (const [k, v] of prev) if (!nxt.has(k)) to += v.w;
    slots[slot] = nxt; let dr = -to * fee;
    for (let s = 0; s < tr; s++) for (const p of slots[s].values()) {
      const b = dayData.get(d)?.get(p.sym); if (!b || !(b.o > 0) || !(b.c > 0)) continue;
      let pr = clamp((b.c - b.o) / b.o, -0.5, 1.5);
      if (p.side === -1 && p.tpPct > 0 && b.l <= b.o * (1 - p.tpPct / 100)) pr = -p.tpPct / 100;
      const c = p.w * (p.side * pr - p.side * (fundBySym[p.sym]?.get(d) || 0));
      dr += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c);
    }
    rs.push(dr);
  }
  return { rs, symPnl };
}

function pr(lbl, rs, ref = null) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.05, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 600);
  const rh = ref ? ` ρ=${corr(rs, ref).toFixed(2).padStart(5)}` : '';
  const yr = [2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < d7S.length; i++) if (d7S[i].startsWith(String(y))) x *= 1 + rs[i]; return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(8)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)} | DSR${dv.toFixed(0).padStart(3)}%${rh} | ${yr}`);
}

console.log('=== PHASE 130A: 8 BRAND-NEW `mega_7y` MICROSTRUCTURE FACTORS (`7.0Y = 2020-02 → 2026-12`!) ===');
const fcRef = runFC((x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3, { tr: 7, q: 0.20, bufQ: 0.35 }).rs;
pr('REF: FC_MULTI (f1-.25c14-.20c3)', fcRef);
for (const [nm, fn] of [
  ['WHALE_TS_LONG (L+tsRatio)', (x) => -x.z_tsRatio],
  ['WHALE_TS_SHORT (S+tsRatio)', (x) => x.z_tsRatio],
  ['CROWD_TR_LONG (L+trSurge)', (x) => -x.z_trSurge],
  ['CROWD_TR_SHORT (S+trSurge)', (x) => x.z_trSurge],
  ['SKEW_LOW_LONG (L-skew)', (x) => x.z_skew],
  ['UP_DN_VOL_LONG (L+upDn)', (x) => -x.z_upDn],
  ['HIGH_PROX_28D (L+c/maxH)', (x) => -x.z_hiProx],
  ['IDIO_MOM_14D (L+idio14)', (x) => -x.z_idio14],
  ['AMIHUD_ILLIQ (L+amihud)', (x) => -x.z_amihud],
  ['TBQ_WHALE_FLOW (L+tbq*ts)', (x) => -x.z_tbqWhale],
  ['DOLLAR_IMB (L+cvd*logQv)', (x) => -x.z_dollarImb],
]) pr(nm, runFC(fn, { tr: 7, q: 0.20, bufQ: 0.35 }).rs, fcRef);

console.log('\n=== PHASE 130B: `FC_MULTI_CONV` FRONTIER (`q10..q20`, `tr3/5/7`, `convPow`, `shortTp`, `+NEW`!) ===');
const C = [
  ['MULTI q15 b25 tr7 cp0.5', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3, { tr: 7, q: 0.15, bufQ: 0.25, convPow: 0.5 }],
  ['MULTI q15 b25 tr5 cp0.5', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5 }],
  ['MULTI q15 b25 tr3 cp0.5', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3, { tr: 3, q: 0.15, bufQ: 0.25, convPow: 0.5 }],
  ['MULTI q10 b20 tr5 cp0.5', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3, { tr: 5, q: 0.10, bufQ: 0.20, convPow: 0.5 }],
  ['MULTI q10 b20 tr3 cp0.5', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3, { tr: 3, q: 0.10, bufQ: 0.20, convPow: 0.5 }],
  ['MULTI q15 b25 tr5 cp1.0', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 1.0 }],
  ['MULTI q15 b25 tr7 + shortTP=6xrv', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3, { tr: 7, q: 0.15, bufQ: 0.25, convPow: 0.5, shortTpMult: 6 }],
  ['MULTI+IDIO14 (q15 b25 tr5 cp0.5)', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3 - 0.25 * x.z_idio14, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5 }],
  ['MULTI+HIPROX (q15 b25 tr5 cp0.5)', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3 - 0.25 * x.z_hiProx, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5 }],
  ['MULTI+WHALE_TS (q15 b25 tr5 cp0.5)', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3 - 0.25 * x.z_tsRatio, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5 }],
  ['MULTI+UPDN (q15 b25 tr5 cp0.5)', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3 - 0.25 * x.z_upDn, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5 }],
  ['MULTI+SKEW (q15 b25 tr5 cp0.5)', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3 + 0.25 * x.z_skew, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5 }],
  ['MULTI+HIPROX+SKEW (q15 b25 tr5)', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3 - 0.25 * x.z_hiProx + 0.20 * x.z_skew, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5 }],
  ['MULTI+HIPROX+UPDN (q15 b25 tr7 cp0)', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3 - 0.25 * x.z_hiProx - 0.20 * x.z_upDn, { tr: 7, q: 0.15, bufQ: 0.25, convPow: 0 }],
  ['MULTI+HIPROX+UPDN (q15 b25 tr3 cp.5)', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3 - 0.25 * x.z_hiProx - 0.20 * x.z_upDn, { tr: 3, q: 0.15, bufQ: 0.25, convPow: 0.5 }],
  ['MULTI+HIPROX+UPDN (2x FEE 14bp!)', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3 - 0.25 * x.z_hiProx - 0.20 * x.z_upDn, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, fee: 0.0014 }],
  ['MULTI+HIPROX+UPDN (3x FEE 21bp!)', (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3 - 0.25 * x.z_hiProx - 0.20 * x.z_upDn, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, fee: 0.0021 }],
];
const save = { d6S: d7S.slice(i21), d7S };
for (const [nm, fn, cfg] of C) {
  const x = runFC(fn, cfg);
  pr(nm, x.rs, fcRef);
  if (nm.includes('MULTI q15 b25 tr3') || nm.includes('MULTI+HIPROX+UPDN (q15 b25 tr3') || nm.includes('MULTI+SKEW') || nm.includes('MULTI+UPDN') || nm.includes('MULTI+HIPROX (q15') || nm.includes('MULTI q10 b20 tr3')) save[nm] = x.rs.slice(i21);
}
await fs.writeFile(path.join(SCRATCH, 'phase130_super_fc_series.json'), JSON.stringify(save));
console.log('Saved phase130_super_fc_series.json');
