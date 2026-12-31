/**
 * PHASE 162 — ULTIMATE EXECUTIONER TEST OF THE "RETAIL POSITIONING LAW"
 *             18M FULL 1h (incl. 100% BLIND Q3_26 + Q4_26!) + 5Y WEEKLY (150 COINS, 2022-2026!)
 *
 * ZERO edits to stateMachine.js or ANY live/gainer bot!
 * Tries ruthlessly to DESTROY phase161's superstars:
 *   - NEW_RET_PANIC_S_L48  (ret<=35% & dRet24<=-5 & f<=-5bp)
 *   - NEW_SQZ_IGNITE_L_48  (oi24>=+15% & ret<=40% & f<=-2bp)
 *   - L3_RET_SHORT45       (L3 + ret<=45%)
 *   - NEW_WHALE_TRAP_S_48  (chg>=12% & ret>=65% & whale<=0.95 & oi24>=+10% & f>=+1bp)
 *   - NEW_RETAIL_FLUSH_L_48 (oi24<=-18% & chg<=-10% & green)
 * Tests monotonic retail% law, parameter plateaus, EX-TOP-10, 2x fee torture,
 * Q3_26 + Q4_26 100% blind holdout, AND 5Y weekly cross-validation!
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
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function agg1h(kl) { const mp = new Map(); for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }
function parseFund(arr) { const seen = new Set(), out = []; if (!Array.isArray(arr)) return out; for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); } return out.sort((a, b) => a.t - b.t); }
function simH(kl, fl, k, fi, ts, ePx, side, maxH, slFrac, tpFrac, feePct = 0.12, slSlipPct = 0) {
  const isS = side === -1;
  const sl = isS ? ePx * (1 + slFrac) : ePx * (1 - slFrac);
  const tp = tpFrac > 0 ? (isS ? ePx * (1 - tpFrac) : ePx * (1 + tpFrac)) : 0;
  let cf = 0, q = fi + 1;
  for (let f = 1; f <= maxH; f++) {
    const br = kl[k + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = (isS ? cf : -cf) * 100;
    if (isS ? h >= sl : l <= sl) {
      const xp = (isS ? Math.max(sl, o) : Math.min(sl, o)) * (isS ? (1 + slSlipPct / 100) : (1 - slSlipPct / 100));
      return { r: Math.max(-100, (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100 + fAcc - feePct), re: 'SL', exitTs: bts };
    }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) return { r: tpFrac * 100 + fAcc - feePct, re: 'TP', exitTs: bts };
    if (f === maxH) return { r: Math.max(-100, (isS ? (ePx - c) : (c - ePx)) / ePx * 100 + fAcc - feePct), re: 'TIME', exitTs: bts };
  }
  return null;
}

const t0 = Date.now();
const sSet = new Set();
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const syms = [...sSet].sort();
console.log(`Loading ${syms.length} coins across FULL 18M (2025-07 -> 2026-12-25, Q3+Q4 2026 BLIND!)...`);
const loaded = [];
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const klArr = [], oi = {}, wh = {}, rt = {};
    for (const [v, mSub] of VAULTS) {
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h);
      if (m?.whale1h) Object.assign(wh, m.whale1h);
      if (m?.retail1h) Object.assign(rt, m.retail1h);
    }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || Object.keys(oi).length < 500) return null;
    return { sym, kl: agg1h(klArr), oi, wh, rt, fl: parseFund(rf) };
  }));
  for (const c of ch) if (c) loaded.push(c);
}
console.log(`Loaded ${loaded.length} coins with 18M REAL OI/whale/retail (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

const QTRS = ['H2_25', 'H1_26', 'Q3_26', 'Q4_26'];
const qtrOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : ts < Date.UTC(2026, 9, 1) ? 'Q3_26' : 'Q4_26');
const B = new Map(), push = (nm, x) => { let a = B.get(nm); if (!a) { a = []; B.set(nm, a); } a.push(x); };
const retBuckets = { '0-30': [], '30-40': [], '40-50': [], '50-60': [], '60-70': [], '70-100': [] };
const sqzEv = [];

for (const { sym, kl, oi, wh, rt, fl } of loaded) {
  const n = kl.length; let fi = 0; const last = new Map();
  const ok = (nm, ts) => { if (ts - (last.get(nm) || 0) < 24 * HOUR) return false; last.set(nm, ts); return true; };
  for (let k = 48; k < n - 50; k++) {
    const ts = +kl[k][0], o = +kl[k][1], c = +kl[k][4];
    if (!(c > 0 && o > 0 && ts >= Date.UTC(2025, 6, 1) && ts <= Date.UTC(2026, 11, 25))) continue;
    const oi0 = +oi[ts], oi24 = +oi[ts - DAY], wh0 = +wh[ts], rt0 = +rt[ts], rt24 = +rt[ts - DAY];
    if (!(oi0 > 0 && rt0 > 0)) continue;
    const oi24p = oi24 > 0 ? (oi0 - oi24) / oi24 * 100 : NaN;
    const rtChg = rt24 > 0 ? rt0 - rt24 : NaN;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0, frBps = fr * 10000;
    const chg24 = (c - +kl[k - 24][4]) / +kl[k - 24][4] * 100;
    const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
    const qtr = qtrOf(ts);

    // Every 24h record unconditional LONG 48h return by retail% bucket (monotonic Retail Positioning Law!)
    if (k % 24 === 0) {
      const u = simH(kl, fl, k, fi, ts, ePx, 1, 48, 0.25, 0.50);
      if (u) {
        const bk = rt0 < 30 ? '0-30' : rt0 < 40 ? '30-40' : rt0 < 50 ? '40-50' : rt0 < 60 ? '50-60' : rt0 < 70 ? '60-70' : '70-100';
        retBuckets[bk].push({ r: u.r, qtr });
      }
    }

    const rec = (nm, side, mh, sl, tp) => {
      if (!ok(nm, ts)) return;
      const r = simH(kl, fl, k, fi, ts, ePx, side, mh, sl, tp);
      const rT = simH(kl, fl, k, fi, ts, ePx, side, mh, sl, tp, 0.24, 0.35);
      if (r) push(nm, { sym, ts, qtr, side, r, rT });
    };

    // 1. Discovery winners tested STRICTLY on Q3_26 + Q4_26 BLIND!
    if (rt0 <= 35 && Number.isFinite(rtChg) && rtChg <= -5 && frBps <= -5) {
      rec('RET_PANIC_S_L48', 1, 48, 0.20, 0.40);
      rec('RET_PANIC_S_L24', 1, 24, 0.15, 0.25);
    }
    if (rt0 <= 40 && Number.isFinite(rtChg) && rtChg <= -3 && frBps <= -2) rec('RET_PANIC_BROAD_L48', 1, 48, 0.20, 0.40);
    if (Number.isFinite(oi24p) && oi24p >= 15 && rt0 <= 40 && frBps <= -2) {
      rec('SQZ_IGNITE_L48', 1, 48, 0.20, 0.40);
      rec('SQZ_IGNITE_L24', 1, 24, 0.15, 0.25);
    }
    // Plateau grid capture for SQZ_IGNITE
    if (Number.isFinite(oi24p) && oi24p >= 0 && rt0 <= 60 && frBps <= 0 && ok('SQZ_G', ts)) {
      const r = simH(kl, fl, k, fi, ts, ePx, 1, 48, 0.20, 0.40);
      if (r) sqzEv.push({ sym, ts, qtr, oi24p, rt0, frBps, r });
    }
    if (chg24 >= 12 && rt0 >= 65 && wh0 > 0 && wh0 <= 0.95 && Number.isFinite(oi24p) && oi24p >= 10 && frBps >= 1) {
      rec('WHALE_TRAP_S_48', -1, 48, 0.20, 0.35);
      rec('WHALE_TRAP_S_24', -1, 24, 0.15, 0.25);
    }
    if (chg24 >= 8 && rt0 >= 65 && wh0 > 0 && wh0 <= 1.0 && Number.isFinite(oi24p) && oi24p >= 5 && frBps >= 0.5) {
      rec('WHALE_TRAP_BROAD_S48', -1, 48, 0.20, 0.35);
    }
    if (Number.isFinite(oi24p) && oi24p <= -18 && chg24 <= -10 && c > o) rec('RETAIL_FLUSH_L48', 1, 48, 0.20, 0.40);
    if (frBps <= -10 && chg24 >= 4 && rt0 <= 45) {
      let sumPV = 0, sumV = 0, cvd6N = 0, v6 = 0;
      for (let j = k - 23; j <= k; j++) { const bc = +kl[j][4], bh = +kl[j][2], bl = +kl[j][3], bv = +kl[j][5] || 0; sumPV += ((bh + bl + bc) / 3) * bv; sumV += bv; if (j > k - 6) { v6 += bv; if (bh > bl) cvd6N += ((2 * bc - bh - bl) / (bh - bl)) * bv; } }
      if (c > (sumV > 0 ? sumPV / sumV : c) && (v6 > 0 ? cvd6N / v6 : 0) >= 0.05) rec('L3_RET_SHORT45', 1, 48, 0.20, 0.40);
    }
  }
}

console.log('\n=== PART 1A: UNCONDITIONAL MONOTONIC RETAIL% LAW (18M, ALL COINS, LONG 48h, SL25/TP50) ===');
for (const [bk, arr] of Object.entries(retBuckets)) {
  const bQ = QTRS.map((q) => { const s = arr.filter((x) => x.qtr === q); return `${q.slice(0, 2)}:${s.length ? (mean(s.map((x) => x.r)) >= 0 ? '+' : '') + mean(s.map((x) => x.r)).toFixed(2) : '-'}`; }).join(' ');
  console.log(`  retail ${bk.padEnd(7)}%  n=${String(arr.length).padStart(5)} | avg:${(mean(arr.map((x) => x.r)) >= 0 ? '+' : '') + mean(arr.map((x) => x.r)).toFixed(2)}% | [${bQ}]`);
}

console.log('\n=== PART 1B: DISCOVERY vs 100% BLIND HOLDOUT (Q3_26 + Q4_26!) ===');
const st = (arr) => { let w = 0, gw = 0, gl = 0, s = 0; for (const t of arr) { s += t.r.r; if (t.r.r > 0) { w++; gw += t.r.r; } else gl += Math.abs(t.r.r); } return { n: arr.length, wr: arr.length ? w / arr.length * 100 : 0, pf: gl ? gw / gl : 99, avg: arr.length ? s / arr.length : 0 }; };
for (const [nm, arr] of [...B.entries()].sort((a, b) => st(b[1]).avg - st(a[1]).avg)) {
  const isA = st(arr.filter((x) => x.qtr === 'H2_25' || x.qtr === 'H1_26'));
  const oosA = st(arr.filter((x) => x.qtr === 'Q3_26' || x.qtr === 'Q4_26'));
  const qS = QTRS.map((q) => { const s = st(arr.filter((x) => x.qtr === q)); return `${q}:${s.n ? (s.avg >= 0 ? '+' : '') + s.avg.toFixed(1) : '-'}(${s.n})`; }).join(' ');
  const g4 = QTRS.filter((q) => { const s = st(arr.filter((x) => x.qtr === q)); return s.n > 0 && s.avg > 0; }).length;
  console.log(`  ${nm.padEnd(22)} | IS:${(isA.avg >= 0 ? '+' : '') + isA.avg.toFixed(2)}%(${isA.n}) | BLIND_H2_26:${(oosA.avg >= 0 ? '+' : '') + oosA.avg.toFixed(2)}%(PF${oosA.pf.toFixed(2)},n=${oosA.n}) | ${g4}/4 [${qS}]`);
}

console.log('\n=== PART 1C: SQZ_IGNITE PLATEAU CHECK (18M, IS vs BLIND H2_26!) ===');
for (const rMax of [30, 35, 40, 45, 50, 55, 60]) {
  const sub = sqzEv.filter((x) => x.rt0 <= rMax && x.oi24p >= 15 && x.frBps <= -2);
  const i = st(sub.filter((x) => x.qtr === 'H2_25' || x.qtr === 'H1_26')), o = st(sub.filter((x) => x.qtr === 'Q3_26' || x.qtr === 'Q4_26'));
  console.log(`  ret<=${rMax}% (oi>=15,f<=-2): n=${String(sub.length).padStart(4)} | IS:${(i.avg >= 0 ? '+' : '') + i.avg.toFixed(2)}% | BLIND:${(o.avg >= 0 ? '+' : '') + o.avg.toFixed(2)}%(n=${o.n}, PF${o.pf.toFixed(2)})`);
}
for (const oiM of [0, 5, 10, 15, 20]) {
  const sub = sqzEv.filter((x) => x.rt0 <= 40 && x.oi24p >= oiM && x.frBps <= -2);
  const i = st(sub.filter((x) => x.qtr === 'H2_25' || x.qtr === 'H1_26')), o = st(sub.filter((x) => x.qtr === 'Q3_26' || x.qtr === 'Q4_26'));
  console.log(`  oi24>=+${String(oiM).padStart(2)}% (ret<=40,f<=-2): n=${String(sub.length).padStart(4)} | IS:${(i.avg >= 0 ? '+' : '') + i.avg.toFixed(2)}% | BLIND:${(o.avg >= 0 ? '+' : '') + o.avg.toFixed(2)}%(n=${o.n}, PF${o.pf.toFixed(2)})`);
}

console.log('\n=== PART 1D: PORTFOLIO (SAFE 2x, 8s 8%, 3/12h, TORTURE + EX-TOP-10, 18M) ===');
function sim18(arr, { lev = 2, torture = false, dropSyms = null } = {}) {
  const list = arr.filter((t) => !dropSyms || !dropSyms.has(t.sym)).sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0;
  const fl = (ts) => { for (let i = act.length - 1; i >= 0; i--) if (act[i].ex.exitTs <= ts) { const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq; eq += pnl; if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100); const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10); daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev)); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(o.sym); act.splice(i, 1); } };
  for (const t of list) {
    fl(t.ts); if (open.has(t.sym) || act.length >= 8) continue;
    while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift();
    if (recent.length >= 3) continue;
    const m = Math.min(eq * 0.08, Math.max(0, eq * 0.64 - act.reduce((s, o) => s + o.m, 0)));
    if (m < 10) continue;
    const ex = torture ? t.rT : t.r;
    const o = { sym: t.sym, ex, m, not: m * lev }; open.set(t.sym, o); act.push(o); recent.push(t.ts);
  }
  fl(Infinity);
  const drs = []; for (let d = Date.UTC(2025, 6, 1); d <= Date.UTC(2026, 11, 25); d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0 };
}
for (const nm of ['SQZ_IGNITE_L48', 'SQZ_IGNITE_L24', 'RET_PANIC_S_L48', 'RET_PANIC_BROAD_L48', 'L3_RET_SHORT45', 'RETAIL_FLUSH_L48', 'WHALE_TRAP_BROAD_S48']) {
  const arr = B.get(nm) || []; if (!arr.length) continue;
  const sp = new Map(); for (const t of arr) sp.set(t.sym, (sp.get(t.sym) || 0) + t.r.r);
  const d10 = new Set([...sp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const b = sim18(arr, {}), bT = sim18(arr, { torture: true }), bE = sim18(arr, { dropSyms: d10 });
  const blindB = sim18(arr.filter((x) => x.qtr === 'Q3_26' || x.qtr === 'Q4_26'), {});
  console.log(`  ${nm.padEnd(22)} | 2x:$${b.eq.toFixed(0).padStart(6)} DD${b.dd.toFixed(0).padStart(2)}% SR${b.sr.toFixed(2)}(n=${b.n}) | T2x:$${bT.eq.toFixed(0).padStart(6)} SR${bT.sr.toFixed(2)} | EX10:$${bE.eq.toFixed(0).padStart(6)} SR${bE.sr.toFixed(2)} | BLIND_H2:$${blindB.eq.toFixed(0).padStart(5)} SR${blindB.sr.toFixed(2)}(n=${blindB.n})`);
}

// === PART 2: COMPLETELY BLIND 5-YEAR WEEKLY CROSS-VALIDATION (150 COINS, 2022-2026!) ===
console.log('\n=== PART 2: BLIND 5-YEAR WEEKLY CHECK (150 COINS, metrics_5y_weekly, 7d FORWARD RETURN!) ===');
const metDir = path.join(CACHE, 'frontier_data/metrics_5y_weekly'), p1dDir = path.join(CACHE, 'mega_7y/1d');
const mFiles = (await fs.readdir(metDir)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const wBuckets = { '0-40': [], '40-50': [], '50-60': [], '60-70': [], '70-100': [] };
const wSigs = { W_SQZ_IGNITE_L: [], W_RET_PANIC_L: [], W_WHALE_TRAP_S: [], W_RET_LE40_L: [], W_RET_GE70_S: [] };
for (const f of mFiles) {
  const sym = f.replace('.json', '');
  const [mr, dr, fr] = await Promise.all([readJson(path.join(metDir, f)), readJson(path.join(p1dDir, f)), readJson(path.join(FDIR, f))]);
  if (!Array.isArray(mr) || mr.length < 6 || !Array.isArray(dr)) continue;
  const dm = new Map(); for (const r of dr) dm.set(new Date(Math.floor(+r[0] / DAY) * DAY).toISOString().slice(0, 10), +r[4]);
  const fd = new Map(); for (const e of parseFund(fr)) { const dk = new Date(Math.floor(e.t / DAY) * DAY).toISOString().slice(0, 10); fd.set(dk, (fd.get(dk) || 0) + e.r); }
  for (let i = 1; i < mr.length - 1; i++) {
    const [d0, wh0, , glob0, oi0] = mr[i], [, , , globP, oiP] = mr[i - 1], [dN] = mr[i + 1];
    const c0 = dm.get(d0), cN = dm.get(dN); if (!(c0 > 0 && cN > 0 && glob0 > 0 && globP > 0 && oi0 > 0 && oiP > 0)) continue;
    const t0d = Date.parse(d0 + 'T00:00:00Z'), tNd = Date.parse(dN + 'T00:00:00Z');
    const days = Math.round((tNd - t0d) / DAY); if (days < 5 || days > 9) continue;
    let fSum = 0; for (let t = t0d; t < tNd; t += DAY) fSum += fd.get(new Date(t).toISOString().slice(0, 10)) || 0;
    const fPrev1d = (fd.get(new Date(t0d - DAY).toISOString().slice(0, 10)) || 0) * 10000; // daily bps (~3*8h)
    const ret7 = (cN - c0) / c0 * 100, netL = ret7 - fSum * 100 - 0.14, netS = -ret7 + fSum * 100 - 0.14;
    const rtPct = glob0 / (1 + glob0) * 100, rtPP = globP / (1 + globP) * 100;
    const dOi = (oi0 - oiP) / oiP * 100, dRt = rtPct - rtPP, yr = d0.slice(0, 4);
    const bk = rtPct < 40 ? '0-40' : rtPct < 50 ? '40-50' : rtPct < 60 ? '50-60' : rtPct < 70 ? '60-70' : '70-100';
    wBuckets[bk].push({ r: netL, p: ret7, yr });
    if (dOi >= 15 && rtPct <= 40 && fPrev1d <= -6) wSigs.W_SQZ_IGNITE_L.push({ r: netL, p: ret7, yr });
    if (rtPct <= 35 && dRt <= -5 && fPrev1d <= -10) wSigs.W_RET_PANIC_L.push({ r: netL, p: ret7, yr });
    if (rtPct >= 65 && wh0 <= 0.95 && dOi >= 10 && fPrev1d >= 3) wSigs.W_WHALE_TRAP_S.push({ r: netS, p: -ret7, yr });
    if (rtPct <= 40) wSigs.W_RET_LE40_L.push({ r: netL, p: ret7, yr });
    if (rtPct >= 70) wSigs.W_RET_GE70_S.push({ r: netS, p: -ret7, yr });
  }
}
console.log('  [5Y Weekly Monotonic Retail% -> NEXT 7d LONG Return (net & price-only!)]');
for (const [bk, arr] of Object.entries(wBuckets)) console.log(`    retail ${bk.padEnd(7)}% n=${String(arr.length).padStart(5)} | net7d:${(mean(arr.map((x) => x.r)) >= 0 ? '+' : '') + mean(arr.map((x) => x.r)).toFixed(2)}% | price7d:${(mean(arr.map((x) => x.p)) >= 0 ? '+' : '') + mean(arr.map((x) => x.p)).toFixed(2)}%`);
console.log('  [5Y Weekly Signals (2022-2026) — Split PRE-2025 (100% BLIND!) vs 2025-26]');
for (const [nm, arr] of Object.entries(wSigs)) {
  const pre = arr.filter((x) => x.yr < '2025'), post = arr.filter((x) => x.yr >= '2025');
  console.log(`    ${nm.padEnd(18)} n=${String(arr.length).padStart(5)} | ALL:${(mean(arr.map((x) => x.r)) >= 0 ? '+' : '') + mean(arr.map((x) => x.r)).toFixed(2)}% (px:${(mean(arr.map((x) => x.p)) >= 0 ? '+' : '') + mean(arr.map((x) => x.p)).toFixed(2)}%) | BLIND_22-24:${(mean(pre.map((x) => x.r)) >= 0 ? '+' : '') + mean(pre.map((x) => x.r)).toFixed(2)}%(n=${pre.length}) | 25-26:${(mean(post.map((x) => x.r)) >= 0 ? '+' : '') + mean(post.map((x) => x.r)).toFixed(2)}%(n=${post.length})`);
}
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
