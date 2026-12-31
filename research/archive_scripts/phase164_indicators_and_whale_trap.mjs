/**
 * PHASE 164 — PHASE 2 INDICATOR UPGRADE (dOiCoins + chg24 IGNITION + dWhale + dRetail + CVD + WHALE_TRAP_S v2)
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
 * Builds directly on Phase 1 discovery:
 *   - REAL dOiCoins (oiUsd/price) beat dOiUsd in 5Y blind (13.92% vs 12.25%, px +8.42%!)
 *   - STEALTH (chg<=+5%) LOST (-2.38%, PF 0.40) while STARTED (chg>+5%) hit PF 3.67 (+8.78%!)
 *   - minQv monotonic: $5M PF 1.68 -> $15M PF 1.91 -> $30M PF 2.13 -> $50M PF 2.40!
 * Tests every indicator independently + realistic 0.40% RT + 2% SL overshoot + EX-T5/EX-T10!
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
const qtrOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : ts < Date.UTC(2026, 9, 1) ? 'Q3_26' : 'Q4_26');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function agg1h(kl) { const mp = new Map(); for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }
function parseFund(arr) { const seen = new Set(), out = []; if (!Array.isArray(arr)) return out; for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); } return out.sort((a, b) => a.t - b.t); }
function simH(kl, fl, k, fi, ts, ePx, side, maxH, slFrac, tpFrac, feePct = 0.40, slSlipPct = 2.0) {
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
const loaded = [];
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const klArr = [], oi = {}, wh = {}, rt = {};
    for (const [v, mSub] of VAULTS) {
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.whale1h) Object.assign(wh, m.whale1h); if (m?.retail1h) Object.assign(rt, m.retail1h);
    }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || Object.keys(oi).length < 500) return null;
    return { sym, kl: agg1h(klArr), oi, wh, rt, fl: parseFund(rf) };
  }));
  for (const c of ch) if (c) loaded.push(c);
}
const btcM = new Map((loaded.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]]));

// Extract rich candidate pool for SQZ_IGNITE (broad) + WHALE_TRAP_S v2 (broad)
const sqz = [], wt = [];
for (const { sym, kl, oi, wh, rt, fl } of loaded) {
  const n = kl.length;
  const qvP = new Float64Array(n + 1), vP = new Float64Array(n + 1);
  for (let k = 0; k < n; k++) { qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0); vP[k + 1] = vP[k] + (+kl[k][5] || 0); }
  const pxByTs = new Map(); for (let k = 0; k < n; k++) pxByTs.set(+kl[k][0], +kl[k][4]);
  let fi = 0, lastS = 0, lastW = 0;
  for (let k = 48; k < n - 30; k++) {
    const ts = +kl[k][0], o = +kl[k][1], c = +kl[k][4], v = +kl[k][5] || 0;
    if (!(c > 0 && o > 0 && ts >= Date.UTC(2025, 6, 1) && ts <= Date.UTC(2026, 11, 25))) continue;
    const oi0 = +oi[ts], oi4 = +oi[ts - 4 * HOUR], oi24 = +oi[ts - DAY];
    const rt0 = +rt[ts], rt24 = +rt[ts - DAY], wh0 = +wh[ts], wh24 = +wh[ts - DAY];
    if (!(oi0 > 0 && oi24 > 0 && rt0 > 0)) continue;
    const p24 = pxByTs.get(ts - DAY), p4 = pxByTs.get(ts - 4 * HOUR);
    if (!(p24 > 0)) continue;
    const dOiCns24 = ((oi0 / c) - (oi24 / p24)) / (oi24 / p24) * 100;
    const dOiCns4 = oi4 > 0 && p4 > 0 ? ((oi0 / c) - (oi4 / p4)) / (oi4 / p4) * 100 : NaN;
    const dRt24 = rt24 > 0 ? rt0 - rt24 : NaN;
    const dWh24 = wh0 > 0 && wh24 > 0 ? wh0 - wh24 : NaN;
    const chg24 = (c - p24) / p24 * 100;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0, frBps = fr * 10000;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 24];
    if (qv24 < 5e6) continue;
    const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;

    // 1. SQZ_IGNITE broad (dOiCns24>=5, rt<=45, f<=-1)
    if (dOiCns24 >= 5 && rt0 <= 45 && frBps <= -1 && ts - lastS >= 24 * HOUR) {
      let sumPV = 0, sumV = 0, cvd6N = 0, v6 = 0;
      for (let j = k - 23; j <= k; j++) { const bc = +kl[j][4], bh = +kl[j][2], bl = +kl[j][3], bv = +kl[j][5] || 0; sumPV += ((bh + bl + bc) / 3) * bv; sumV += bv; if (j > k - 6) { v6 += bv; if (bh > bl) cvd6N += ((2 * bc - bh - bl) / (bh - bl)) * bv; } }
      const vwap = sumV > 0 ? sumPV / sumV : c, cvd6 = v6 > 0 ? cvd6N / v6 : 0;
      const vAvg24 = (vP[k] - vP[k - 24]) / 24, volR = vAvg24 > 0 ? v / vAvg24 : 0;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
      const oiQv = oi0 / qv24;
      const r = simH(kl, fl, k, fi, ts, ePx, 1, 24, 0.15, 0.25, 0.40, 2.0); // REALISTIC friction!
      const r0 = simH(kl, fl, k, fi, ts, ePx, 1, 24, 0.15, 0.25, 0.12, 0);
      if (r && r0) { lastS = ts; sqz.push({ sym, ts, qtr: qtrOf(ts), qv24, oiQv, frBps, chg24, dOiCns24, dOiCns4, rt0, dRt24, wh0, dWh24, aboveVwap: c > vwap, cvd6, volR, btc24, r, r0 }); }
    }

    // 2. WHALE_TRAP_S v2 broad (rt>=60, dOiCns24>=5, f>=0)
    if (rt0 >= 60 && dOiCns24 >= 5 && frBps >= 0 && ts - lastW >= 24 * HOUR) {
      const r = simH(kl, fl, k, fi, ts, ePx, -1, 24, 0.15, 0.25, 0.40, 2.0);
      if (r) { lastW = ts; wt.push({ sym, ts, qtr: qtrOf(ts), qv24, frBps, chg24, dOiCns24, rt0, dRt24, wh0, dWh24, red: c < o, r }); }
    }
  }
}

const st = (arr, k = 'r') => { let w = 0, gw = 0, gl = 0, s = 0; for (const t of arr) { const v = t[k].r; s += v; if (v > 0) { w++; gw += v; } else gl += Math.abs(v); } return { n: arr.length, wr: arr.length ? w / arr.length * 100 : 0, pf: gl ? gw / gl : 99, avg: arr.length ? s / arr.length : 0 }; };
const pRow = (lbl, arr, k = 'r') => {
  const s = st(arr, k), qs = QTRS.map((q) => { const x = st(arr.filter((t) => t.qtr === q), k); return `${q.slice(0, 2)}:${x.n ? (x.avg >= 0 ? '+' : '') + x.avg.toFixed(1) : '-'}(${x.n})`; }).join(' ');
  const g = QTRS.filter((q) => { const x = st(arr.filter((t) => t.qtr === q), k); return x.n > 0 && x.avg > 0; }).length;
  console.log(`  ${lbl.padEnd(36)} n=${String(s.n).padStart(4)} WR:${s.wr.toFixed(1)}% PF:${s.pf.toFixed(2)} avg:${(s.avg >= 0 ? '+' : '') + s.avg.toFixed(2)}% | ${g}/4 [${qs}]`);
};

console.log(`Loaded ${loaded.length} coins | sqz=${sqz.length} wt=${wt.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
console.log('\n=== PART 1: SQZ_IGNITE INDICATOR ABLATION (ALL UNDER REALISTIC 0.40% RT + 2% SL OVERSHOOT!) ===');
const B0 = sqz.filter((t) => t.dOiCns24 >= 10 && t.rt0 <= 40 && t.frBps <= -2);
pRow('BASE (Cns>=10, ret<=40, f<=-2)', B0);
console.log('  -- chg24 Ignition Gate (Plateau Check) --');
for (const [nm, fn] of [['chg24 <= 0%', (t) => t.chg24 <= 0], ['chg24 > 0%', (t) => t.chg24 > 0], ['chg24 > +3%', (t) => t.chg24 > 3], ['chg24 > +5%', (t) => t.chg24 > 5], ['chg24 > +8%', (t) => t.chg24 > 8], ['chg24 > +12%', (t) => t.chg24 > 12], ['chg24 +3..+35%', (t) => t.chg24 > 3 && t.chg24 <= 35], ['chg24 +5..+35%', (t) => t.chg24 > 5 && t.chg24 <= 35]]) pRow(nm, B0.filter(fn));
console.log('  -- Real Positioning & Flow Indicators --');
for (const [nm, fn] of [
  ['dOiCns4 > 0%', (t) => t.dOiCns4 > 0],
  ['dOiCns4 >= +3%', (t) => t.dOiCns4 >= 3],
  ['dWhale24 > 0 (whales adding!)', (t) => t.dWh24 > 0],
  ['dWhale24 <= 0 (whales selling)', (t) => t.dWh24 <= 0],
  ['whale0 >= 1.15', (t) => t.wh0 >= 1.15],
  ['whale0 < 1.00', (t) => t.wh0 > 0 && t.wh0 < 1.0],
  ['dRetail24 <= -2 (shorting more!)', (t) => t.dRt24 <= -2],
  ['dRetail24 <= -5', (t) => t.dRt24 <= -5],
  ['aboveVWAP', (t) => t.aboveVwap],
  ['cvd6 >= +0.05', (t) => t.cvd6 >= 0.05],
  ['cvd6 >= +0.15', (t) => t.cvd6 >= 0.15],
  ['volR >= 1.5x', (t) => t.volR >= 1.5],
  ['oi/qv >= 0.30 (crowded OI!)', (t) => t.oiQv >= 0.30],
  ['oi/qv < 0.30 (high turnover)', (t) => t.oiQv < 0.30],
  ['btc24 > -2%', (t) => t.btc24 > -2],
  ['btc24 <= -2%', (t) => t.btc24 <= -2],
  ['minQv >= $15M', (t) => t.qv24 >= 15e6],
  ['minQv >= $25M', (t) => t.qv24 >= 25e6],
  ['BROAD ret<=45% & chg>+3%', () => false],
]) {
  if (nm.startsWith('BROAD')) pRow(nm, sqz.filter((t) => t.dOiCns24 >= 10 && t.rt0 <= 45 && t.frBps <= -2 && t.chg24 > 3));
  else pRow(nm, B0.filter(fn));
}

console.log('\n=== PART 2: COMBO PORTFOLIO AUDIT (REALISTIC 0.40% RT + 2% SL OVERSHOOT, SAFE 2x, EX-T5 / EX-T10!) ===');
function sim18(arr, k = 'r', lev = 2, dropSyms = null) {
  const list = arr.filter((t) => !dropSyms || !dropSyms.has(t.sym)).sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0;
  const fl = (ts) => { for (let i = act.length - 1; i >= 0; i--) if (act[i].ex.exitTs <= ts) { const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq; eq += pnl; if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100); const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10); daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev)); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(o.sym); act.splice(i, 1); } };
  for (const t of list) { fl(t.ts); if (open.has(t.sym) || act.length >= 8) continue; while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift(); if (recent.length >= 3) continue; const m = Math.min(eq * 0.08, Math.max(0, eq * 0.64 - act.reduce((s, o) => s + o.m, 0))); if (m < 10) continue; const o = { sym: t.sym, ex: t[k], m, not: m * lev }; open.set(t.sym, o); act.push(o); recent.push(t.ts); }
  fl(Infinity);
  const drs = []; for (let d = Date.UTC(2025, 6, 1); d <= Date.UTC(2026, 11, 25); d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0 };
}
for (const [nm, arr] of [
  ['C0. BASE (Cns>=10,ret<=40,f<=-2)', B0],
  ['C1. +chg24 > +3%', B0.filter((t) => t.chg24 > 3)],
  ['C2. +chg24 > +5%', B0.filter((t) => t.chg24 > 5)],
  ['C3. +chg>3% + aboveVWAP', B0.filter((t) => t.chg24 > 3 && t.aboveVwap)],
  ['C4. +chg>3% + minQv>=15M', B0.filter((t) => t.chg24 > 3 && t.qv24 >= 15e6)],
  ['C5. +chg>3% + dWhale24>0', B0.filter((t) => t.chg24 > 3 && t.dWh24 > 0)],
  ['C6. +chg>3% + dOiCns4>0', B0.filter((t) => t.chg24 > 3 && t.dOiCns4 > 0)],
  ['C7. +chg>3% + cvd6>=0.05', B0.filter((t) => t.chg24 > 3 && t.cvd6 >= 0.05)],
  ['C8. BROAD ret<=45,chg>3,f<=-2', sqz.filter((t) => t.dOiCns24 >= 10 && t.rt0 <= 45 && t.frBps <= -2 && t.chg24 > 3)],
  ['C9. BROAD ret<=45,chg>3,Qv15M', sqz.filter((t) => t.dOiCns24 >= 10 && t.rt0 <= 45 && t.frBps <= -2 && t.chg24 > 3 && t.qv24 >= 15e6)],
  ['C10. C1 + 0.12% RT clean ref', null],
]) {
  if (!arr) { const r = sim18(B0.filter((t) => t.chg24 > 3), 'r0'); console.log(`  ${nm.padEnd(36)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} | $${r.eq.toFixed(0).padStart(5)} DD:${r.dd.toFixed(1)}% SR:${r.sr.toFixed(2)}`); continue; }
  const sp = new Map(); for (const t of arr) sp.set(t.sym, (sp.get(t.sym) || 0) + t.r.r);
  const top = [...sp.entries()].sort((a, b) => b[1] - a[1]);
  const r = sim18(arr), r5 = sim18(arr, 'r', 2, new Set(top.slice(0, 5).map((x) => x[0]))), r10 = sim18(arr, 'r', 2, new Set(top.slice(0, 10).map((x) => x[0])));
  console.log(`  ${nm.padEnd(36)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} | $${r.eq.toFixed(0).padStart(5)} DD:${r.dd.toFixed(1)}% SR:${r.sr.toFixed(2)} | EX5:$${r5.eq.toFixed(0).padStart(4)}/SR${r5.sr.toFixed(2)} | EX10:$${r10.eq.toFixed(0).padStart(4)}/SR${r10.sr.toFixed(2)}`);
}

console.log('\n=== PART 3: CRACK #7 — WHALE_TRAP_S v2 (FOMO-SPIKE DIRECTIONAL SHORT, 0.40% RT + 2% SL!) ===');
for (const [nm, fn] of [
  ['WT1. ret>=65, dOiCns>=10, f>=1', (t) => t.rt0 >= 65 && t.dOiCns24 >= 10 && t.frBps >= 1],
  ['WT2. +dRetail24>=+5% (FOMO!)', (t) => t.rt0 >= 65 && t.dOiCns24 >= 10 && t.frBps >= 1 && t.dRt24 >= 5],
  ['WT3. +dWhale24<0 (whales dump!)', (t) => t.rt0 >= 65 && t.dOiCns24 >= 10 && t.frBps >= 1 && t.dWh24 < 0],
  ['WT4. +whale0<=0.95 & chg>=8%', (t) => t.rt0 >= 65 && t.dOiCns24 >= 10 && t.frBps >= 1 && t.wh0 > 0 && t.wh0 <= 0.95 && t.chg24 >= 8],
  ['WT5. +red bar & chg>=10%', (t) => t.rt0 >= 65 && t.dOiCns24 >= 10 && t.frBps >= 1 && t.red && t.chg24 >= 10],
  ['WT6. ret>=70, dRt>=+5, dWh<0', (t) => t.rt0 >= 70 && t.dRt24 >= 5 && t.dWh24 < 0 && t.frBps >= 1],
  ['WT7. ret>=75, dOiCns>=10, red', (t) => t.rt0 >= 75 && t.dOiCns24 >= 10 && t.red && t.frBps >= 1],
]) pRow(nm, wt.filter(fn));
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
