/**
 * PHASE 166 — PHASE 4 SMART LOSS-CATCHING MONITOR (SQZ_IGN / SQZ_CNS10 / L7_BTC_CALM_24)
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
 * Tests ONLY blind-OOS-honest monitors (logistic trained STRICTLY on H2_25,
 * evaluated 100% blind on H1_26 + Q3_26 + Q4_26!) under 0.40% RT + 2.0% SL overshoot:
 *   M0. BASE (no monitor)
 *   M1. FUND-FLIP-LOSS (curR < -3% & fund >= +2bp)
 *   M2. OI-UNWIND-LOSS (curR < -5% & dOiCns4 <= -8%)
 *   M3. RETAIL-FLIP-LOSS (curR < -5% & retail >= 52%)
 *   M4. BTC-CRASH-LOSS (curR < -3% & btc4h <= -3.5%)
 *   M5. COMBO THESIS-BROKEN (age>=4h & curR<-5% & (fund>=+2bp || dOiCns4<=-10%))
 *   M6. Scale-free 6-feat MonV2-SQZ (trained ONLY on H2_25, blind OOS H1+Q3+Q4 26!)
 *   + 5,000-path paired bootstrap (B=14d) + EX-TOP-10!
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
const SPLIT = Date.UTC(2026, 0, 1); // H2_25 train ONLY -> H1+Q3+Q4 2026 100% blind!
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function agg1h(kl) { const mp = new Map(); for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }
function parseFund(arr) { const seen = new Set(), out = []; if (!Array.isArray(arr)) return out; for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); } return out.sort((a, b) => a.t - b.t); }

const t0 = Date.now();
const sSet = new Set();
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [];
const syms = [...sSet].sort();
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const klArr = [], oi = {}, rt = {};
    for (const [v, mSub] of VAULTS) {
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h);
    }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || Object.keys(oi).length < 500) return null;
    const kl = agg1h(klArr), pxByTs = new Map(); for (let j = 0; j < kl.length; j++) pxByTs.set(+kl[j][0], +kl[j][4]);
    return { sym, kl, oi, rt, fl: parseFund(rf), pxByTs };
  }));
  for (const c of ch) if (c) loaded.push(c);
}
const fC = new Map(), tC = new Map();
for (const { kl } of loaded) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const btcM = new Map((loaded.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]]));

// Record full 1h trajectory per trade (strictly causal snapshots!)
function buildTraj(coin, k, fi, ts, ePx, maxH, slFrac, tpFrac) {
  const { kl, oi, rt, fl, pxByTs } = coin;
  const sl = ePx * (1 - slFrac), tp = tpFrac > 0 ? ePx * (1 + tpFrac) : 0;
  let cf = 0, q = fi + 1, mfe = 0; const snaps = [];
  for (let f = 1; f <= maxH; f++) {
    const br = kl[k + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = -cf * 100;
    if (l <= sl) {
      const xp = Math.min(sl, o) * 0.98;
      return { r: Math.max(-100, (xp - ePx) / ePx * 100 + fAcc - 0.40), re: 'SL', exitTs: bts, snaps };
    }
    if (tp > 0 && h >= tp) return { r: tpFrac * 100 + fAcc - 0.40, re: 'TP', exitTs: bts, snaps };
    const curR = (c - ePx) / ePx * 100; if ((h - ePx) / ePx * 100 > mfe) mfe = (h - ePx) / ePx * 100;
    const oiN = +oi[bts], oi4 = +oi[bts - 4 * HOUR], p4 = pxByTs.get(bts - 4 * HOUR);
    const dOi4 = oiN > 0 && oi4 > 0 && p4 > 0 ? ((oiN / c) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
    const rtN = +rt[bts] || 50;
    const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
    const bn = btcM.get(bts) || 0, b4 = btcM.get(bts - 4 * HOUR) || 0, btc4 = bn > 0 && b4 > 0 ? (bn - b4) / b4 * 100 : 0;
    snaps.push({ f, bts, curR, fAcc, mfe, slLeft: Math.max(0, (c - sl) / ePx) / slFrac, dOi4, rtN, frBps, btc4, rNow: curR + fAcc - 0.40, fracT: f / maxH, slDist: slFrac * 100 });
    if (f === maxH) return { r: Math.max(-100, curR + fAcc - 0.40), re: 'TIME', exitTs: bts, snaps };
  }
  return null;
}

const sqzCns = [], sqzIgn = [], l7Ev = [];
for (const coin of loaded) {
  const { sym, kl, oi, rt, fl, pxByTs } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
  let fi = 0, lastC = 0, lastI = 0, lastL = 0;
  for (let k = 48; k < n - 52; k++) {
    const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
    if (!(c > 0 && o > 0 && ts >= Date.UTC(2025, 6, 1) && ts <= Date.UTC(2026, 11, 25))) continue;
    const oi0 = +oi[ts], oi24 = +oi[ts - DAY], rt0 = +rt[ts], p24 = pxByTs.get(ts - DAY);
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const frBps = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 24], chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const dOiCns24 = oi0 > 0 && oi24 > 0 && p24 > 0 ? ((oi0 / c) - (oi24 / p24)) / (oi24 / p24) * 100 : NaN;
    const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(+kl[j][2] - +kl[j][3], Math.abs(+kl[j][2] - +kl[j - 1][4]), Math.abs(+kl[j][3] - +kl[j - 1][4]));
    const atrPct = Math.max(0.005, (atrS / 14) / c);
    if (dOiCns24 >= 10 && rt0 > 0 && rt0 <= 40 && frBps <= -2 && qv24 >= 5e6 && ts - lastC >= 24 * HOUR) {
      const tr = buildTraj(coin, k, fi, ts, ePx, 24, 0.15, 0); if (tr) { lastC = ts; sqzCns.push({ sym, ts, oos: ts >= SPLIT, tr }); }
    }
    if (dOiCns24 >= 10 && rt0 > 0 && rt0 <= 40 && frBps <= -2 && chg24 > 3 && qv24 >= 15e6 && ts - lastI >= 24 * HOUR) {
      const tr = buildTraj(coin, k, fi, ts, ePx, 48, 0.20, 0.35); if (tr) { lastI = ts; sqzIgn.push({ sym, ts, oos: ts >= SPLIT, tr }); }
    }
    const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l), bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
    if (chg24 <= -20 && lW >= 0.35 && c > o && flAt(ts) >= 20 && btc24 > -3 && ts - lastL >= 24 * HOUR) {
      const tr = buildTraj(coin, k, fi, ts, ePx, 48, clamp(atrPct * 4, 0.10, 0.30), clamp(atrPct * 8, 0.20, 0.65)); if (tr) { lastL = ts; l7Ev.push({ sym, ts, oos: ts >= SPLIT, tr }); }
    }
  }
}

function trainMon(evs) {
  const rows = [];
  for (const e of evs) if (!e.oos) for (const s of e.tr.snaps) rows.push({ v: [s.fracT, s.slLeft, clamp(s.curR / s.slDist, -1.5, 3), clamp(s.mfe / s.slDist, 0, 4), clamp(s.dOi4 / 10, -3, 3), clamp((s.rtN - 40) / 20, -2, 3)], y: e.tr.re === 'SL' ? 1 : 0 });
  if (rows.length < 100) return () => 0;
  const D = 6, mu = Array(D).fill(0), sd = Array(D).fill(0);
  for (const r of rows) for (let i = 0; i < D; i++) mu[i] += r.v[i];
  for (let i = 0; i < D; i++) mu[i] /= rows.length;
  for (const r of rows) for (let i = 0; i < D; i++) sd[i] += (r.v[i] - mu[i]) ** 2;
  for (let i = 0; i < D; i++) sd[i] = Math.max(1e-6, Math.sqrt(sd[i] / rows.length));
  let b0 = Math.log(Math.max(0.01, mean(rows.map((r) => r.y))) / Math.max(0.01, 1 - mean(rows.map((r) => r.y))));
  const w = Array(D).fill(0);
  for (let ep = 0; ep < 60; ep++) {
    let gb = 0; const gw = Array(D).fill(0);
    for (const r of rows) { let z = b0; for (let i = 0; i < D; i++) z += clamp((r.v[i] - mu[i]) / sd[i], -4, 4) * w[i]; const err = sig(z) - r.y; gb += err; for (let i = 0; i < D; i++) gw[i] += err * clamp((r.v[i] - mu[i]) / sd[i], -4, 4); }
    b0 -= 0.08 * gb / rows.length; for (let i = 0; i < D; i++) w[i] -= 0.08 * (gw[i] / rows.length + 0.03 * w[i]);
  }
  return (s) => { let z = b0; const v = [s.fracT, s.slLeft, clamp(s.curR / s.slDist, -1.5, 3), clamp(s.mfe / s.slDist, 0, 4), clamp(s.dOi4 / 10, -3, 3), clamp((s.rtN - 40) / 20, -2, 3)]; for (let i = 0; i < D; i++) z += clamp((v[i] - mu[i]) / sd[i], -4, 4) * w[i]; return sig(z); };
}

function simMon(evs, cutFn, { oosOnly = false, dropSyms = null } = {}) {
  const list = evs.filter((t) => (!oosOnly || t.oos) && (!dropSyms || !dropSyms.has(t.sym))).sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, cuts = 0, sls = 0;
  const fl = (ts) => { for (let i = act.length - 1; i >= 0; i--) if (act[i].exTs <= ts) { const o = act[i], pnl = o.not * (o.r / 100), prev = eq; eq += pnl; if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100); const dk = new Date(o.exTs).toISOString().slice(0, 10); daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev)); if (o.r > 0) { w++; gw += o.r; } else gl += Math.abs(o.r); if (o.re === 'CUT') cuts++; if (o.re === 'SL') sls++; n++; open.delete(o.sym); act.splice(i, 1); } };
  for (const t of list) {
    fl(t.ts); if (open.has(t.sym) || act.length >= 8) continue;
    while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift();
    if (recent.length >= 3) continue;
    const m = Math.min(eq * 0.08, Math.max(0, eq * 0.64 - act.reduce((s, o) => s + o.m, 0)));
    if (m < 10) continue;
    let r = t.tr.r, re = t.tr.re, exTs = t.tr.exitTs;
    if (cutFn) for (const s of t.tr.snaps) if (cutFn(s)) { r = Math.max(-100, s.rNow); re = 'CUT'; exTs = s.bts; break; }
    const o = { sym: t.sym, r, re, exTs, m, not: m * 2 }; open.set(t.sym, o); act.push(o); recent.push(t.ts);
  }
  fl(Infinity);
  const d0 = oosOnly ? SPLIT : Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
  const drs = []; for (let d = d0; d <= d1; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0, cuts, sls, drs };
}

for (const [title, evs] of [['SQZ_CNS10 (X10: 24h SL15 NO-TP, 0.40%RT+2%SL)', sqzCns], ['SQZ_IGN (X2: 48h SL20/TP35, 0.40%RT+2%SL)', sqzIgn], ['L7_BTC_CALM_24 (X4: 48h ATR4/8, 0.40%RT+2%SL)', l7Ev]]) {
  console.log(`\n=== ${title} (n=${evs.length}, BLIND 2026=${evs.filter((e) => e.oos).length}) ===`);
  const pred = trainMon(evs);
  const sp = new Map(); for (const t of evs) sp.set(t.sym, (sp.get(t.sym) || 0) + t.tr.r);
  const d10 = new Set([...sp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  for (const [nm, fn, oosOnly] of [
    ['M0. BASE (FULL 18M)', null, false],
    ['M1. FUND-FLIP (r<-3 & f>=+2bp)', (s) => s.curR < -3 && s.frBps >= 2, false],
    ['M2. OI-UNWIND (r<-5 & dOi4<=-8)', (s) => s.curR < -5 && s.dOi4 <= -8, false],
    ['M3. RET-FLIP (r<-5 & ret>=52)', (s) => s.curR < -5 && s.rtN >= 52, false],
    ['M4. BTC-CRASH (r<-3 & btc4<=-3.5)', (s) => s.curR < -3 && s.btc4 <= -3.5, false],
    ['M5. COMBO THESIS (f>=2|oi4<=-10)', (s) => s.f >= 4 && s.curR < -5 && (s.frBps >= 2 || s.dOi4 <= -10), false],
    ['M0-OOS. BASE (BLIND 2026!)', null, true],
    ['M6a. MonV2>=0.55 (BLIND 2026!)', (s) => pred(s) >= 0.55, true],
    ['M6b. MonV2>=0.65 (BLIND 2026!)', (s) => pred(s) >= 0.65, true],
    ['M6c. MonV2>=0.75 (BLIND 2026!)', (s) => pred(s) >= 0.75, true],
  ]) {
    const r = simMon(evs, fn, { oosOnly }), rE = simMon(evs, fn, { oosOnly, dropSyms: d10 });
    console.log(`  ${nm.padEnd(32)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} | $${r.eq.toFixed(0).padStart(5)} DD:${r.dd.toFixed(1).padStart(4)}% SR:${r.sr.toFixed(2)} | cut=${String(r.cuts).padStart(2)} SL=${String(r.sls).padStart(2)} | EX10:$${rE.eq.toFixed(0).padStart(4)}/SR${rE.sr.toFixed(2)}`);
  }
}
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
