/**
 * PHASE 185 — TEST EVERY UNCONSUMED EDGE DISCOVERED IN PHASE 184:
 *   Part A (6Y 686c ZERO-SURVIVORSHIP = 472c + 224 unseen_2025_2026_listings!):
 *     A1) S3 Hammer Test: lW>=0.35 (live) vs >=0.25 vs >=0.15 vs >=0.00 (N7 NO-HAMMER!)
 *         + standalone UNSEEN_224 check!
 *     A2) S3 Momentum/Crash-State Physics (from phase184 3/3 ICs!):
 *         chg4 <= -4/-6/-8/-10, btc4 <= -1/-2, chg1 > 0, distFundH <= 4, dFl6 > 0
 *     A3) S3 Win-Rate & MFE-Giveback Exit Arena (EXACT hourly MTM, WR + $Eq + PF + DDw + SRm!):
 *         BE/Lock @ +12/+15/+20, Partial TP 50@+15/+20, Trail (act+18/drop10, act+20/drop12, act+25/drop12),
 *         Early dead-cut (hr>=12/18/24 && curR<-5 && mfe<2)
 *   Part B (18M honest k=48 CORE25 V2 — Feature Upgrades, WR Exits, PD Verdict & New Sleeves!):
 *     B1) UNI_dR0 3/3 IC filters: dOi4>0, dOi4>=4, dOi1>0, dRet1<0, qv14<$500M, qv14<$300M, dFl6<10
 *     B2) UNI_dR0 WR/MFE Exits: Partial 50@+15/+20, Lock+2@+15/+20, Trail 20/10, Dead-cut 12/18/24h
 *     B3) PD_dR0 Diagnostics: Baseline vs keep-filters (fng<45, volRatio<4, stbl30<2, greenBr>=25) vs DROP PD!
 *     B4) New Sleeves: N2_PANIC_SQZ (filtered), N10_UNI_5TO15M, N11_S3_FL25_DR0, S3_NO_HAMMER
 *     B5) Full Combined Single-Wallet MTM Comparison + H2_25 / H1_26 / H2_26 Splits + 2,000-draw Paired Bootstrap!
 *
 * ZERO edits to ANY live file or locked gainer.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const A1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const UNSEEN_KL = path.join(CACHE, 'unseen_2025_2026_listings/klines1h');
const UNSEEN_F = path.join(CACHE, 'unseen_2025_2026_listings/funding');
const FDATA = path.join(CACHE, 'frontier_data');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
let seed = 185185; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
const halfOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');

// ============================================================
// PART A: 6Y 686c (472 + 224 UNSEEN 2025-2026 LISTINGS!)
// ============================================================
const t0 = Date.now();
const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 150;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H);

const unseenSet = new Set();
for (const f of await fs.readdir(UNSEEN_KL)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) unseenSet.add(s); }
const uSet = new Set(['BTCUSDT', ...unseenSet]);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();

async function loadCoin6y(sym) {
  const mp = new Map();
  for (const fp of [path.join(A1H, `${sym}.json`), path.join(UNSEEN_KL, `${sym}.json`)]) {
    const arr = await readJson(fp);
    if (Array.isArray(arr)) for (const r of arr) {
      const ts = +r[0], c = +r[4]; if (ts >= s6Start - 48 * HOUR && ts <= s6End + 120 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c]);
    }
  }
  for (const [v] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`));
    if (Array.isArray(k)) for (const r of k) {
      const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4];
      if (ts < s6Start - 48 * HOUR || ts > s6End + 120 * HOUR || !(c > 0)) continue;
      const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
      if (!ex) mp.set(hk, [hk, o, h, lo, c]);
      else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; }
    }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

function runExOpts(kl, fl, eIdx, eTs, ePx, dir, maxH, slF, tpF, { partialAt = 0, partialFrac = 0.5, lockAt = 0, lockTo = 0.02, trailAct = 0, trailDrop = 0.12, deadH = 0, deadMaxMfe = 2, deadMinLoss = -5, oi = null, pxByTs = null, useM5 = false } = {}) {
  let sl = dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF);
  const tp = tpF > 0 ? (dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++;
  let cf = 0, rem = 1.0, banked = 0, pDone = false, lDone = false, mfe = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = (dir > 0 ? -cf : cf) * 100;
    const hr = f + 1;
    // Check current SL before updating new trail/lock (strictly causal!)
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? 0.98 : 1.02);
      const rRem = Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - 0.40);
      return { r: banked + rem * rRem, exitTs: bts + HOUR, re: lDone ? 'LOCK' : 'SL' };
    }
    if (partialAt > 0 && !pDone && (dir > 0 ? (h - ePx) / ePx : (ePx - l) / ePx) >= partialAt) {
      banked += partialFrac * (partialAt * 100 + fAcc - 0.40);
      rem -= partialFrac; pDone = true;
      // move SL to breakeven on runner
      const beSl = dir > 0 ? ePx * 1.005 : ePx * 0.995;
      sl = dir > 0 ? Math.max(sl, beSl) : Math.min(sl, beSl);
      lDone = true;
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) {
      return { r: banked + rem * (tpF * 100 + fAcc - 0.40), exitTs: bts + HOUR, re: 'TP' };
    }
    const hiPct = (dir > 0 ? (h - ePx) : (ePx - l)) / ePx * 100;
    if (hiPct > mfe) mfe = hiPct;
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    if (useM5 && dir > 0 && hr >= 4 && curR < -5 && oi && pxByTs) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = pxByTs.get(mTs) || c, p4 = pxByTs.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: banked + rem * Math.max(-100, curR + fAcc - 0.40), exitTs: bts + HOUR, re: 'M5' };
    }
    if (deadH > 0 && hr === deadH && curR < deadMinLoss && mfe < deadMaxMfe) {
      return { r: banked + rem * Math.max(-100, curR + fAcc - 0.40), exitTs: bts + HOUR, re: 'DEAD' };
    }
    // Causal arm lock/trail at END of hour for NEXT hour!
    if (lockAt > 0 && !lDone && mfe >= lockAt * 100) {
      const nSl = dir > 0 ? ePx * (1 + lockTo) : ePx * (1 - lockTo);
      sl = dir > 0 ? Math.max(sl, nSl) : Math.min(sl, nSl);
      lDone = true;
    }
    if (trailAct > 0 && mfe >= trailAct * 100) {
      const tSl = dir > 0 ? ePx * (1 + mfe / 100 - trailDrop) : ePx * (1 - mfe / 100 + trailDrop);
      sl = dir > 0 ? Math.max(sl, tSl) : Math.min(sl, tSl);
      lDone = true;
    }
    if (hr === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
      return { r: banked + rem * Math.max(-100, curR + (dir > 0 ? -cf : cf) * 100 - 0.40), exitTs: bts + HOUR, re: 'TIME' };
    }
  }
  return null;
}

console.log(`=== PHASE 185 PART A: 6Y FULL ZERO-SURVIVORSHIP (${uList.length} coins incl. ${unseenSet.size} unseen listings!) ===`);
const btcKl = await loadCoin6y('BTCUSDT'), btcC = new Float32Array(TOTAL_H);
for (const r of btcKl) { const i = hIdx(r[0]); if (i >= 0 && i < TOTAL_H) btcC[i] = r[4]; }
for (const sym of uList) {
  if (sym === 'BTCUSDT') continue;
  const kl = await loadCoin6y(sym); if (kl.length < 300) continue;
  const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
  for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; }
}
const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };

const s3Cands = [];
for (const sym of uList) {
  if (sym === 'BTCUSDT') continue;
  const kl = await loadCoin6y(sym); if (kl.length < 300) continue;
  const rf = (await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)));
  const fl = parseFund(rf);
  const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]);
  const isUnseen = unseenSet.has(sym);
  for (let k = 24; k < kl.length - 78; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
    if (ts < s6Start || ts > s6End || !(c > 0 && o > 0) || c <= o) continue;
    const p24 = pxM.get(ts - DAY); if (!(p24 > 0)) continue;
    const chg24 = (c - p24) / p24 * 100; if (chg24 > -20) continue;
    const fv = flAt(ts); if (fv < 25) continue;
    const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l);
    const p4 = pxM.get(ts - 4 * HOUR), chg4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
    const p1 = pxM.get(ts - HOUR), chg1 = p1 > 0 ? (c - p1) / p1 * 100 : 0;
    const bi = hIdx(ts), btc4 = bi >= 4 && btcC[bi] > 0 && btcC[bi - 4] > 0 ? (btcC[bi] - btcC[bi - 4]) / btcC[bi - 4] * 100 : 0;
    const dFl6 = fv - flAt(ts - 6 * HOUR);
    const distFundH = (8 - (Math.floor((ts % DAY) / HOUR) % 8)) % 8;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
    const atr = Math.max(0.005, (atrS / 14) / c);
    s3Cands.push({ sym, isUnseen, ts, lW, fv, chg24, chg4, chg1, btc4, dFl6, distFundH, atr, winKl: kl.slice(k, k + 76), winFl: fl.filter((f) => f.t >= ts && f.t <= ts + 80 * HOUR) });
  }
}
console.log(`Collected ${s3Cands.length} S3 superset green-flush candles (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

function sim6(pred, exOpts = {}, { sf = 0.052, lev = 2, mt = 0.64, mc = 8, mp = 4, onlyUnseen = false } = {}) {
  const evs = [], lastBy = new Map();
  for (const cd of s3Cands) {
    if (onlyUnseen && !cd.isUnseen) continue;
    if (!pred(cd)) continue;
    if (cd.ts - (lastBy.get(cd.sym) || 0) < 24 * HOUR) continue;
    const eb = cd.winKl[1]; if (!eb || !(eb[1] > 0)) continue;
    const slF = clamp(cd.atr * 4, 0.10, 0.30), tpF = clamp(cd.atr * 8, 0.20, 0.65);
    const ex = runExOpts(cd.winKl, cd.winFl, 1, eb[0], eb[1], 1, 72, slF, tpF, exOpts);
    if (!ex) continue;
    lastBy.set(cd.sym, cd.ts);
    const bars = new Map(); for (let i = 1; i < Math.min(cd.winKl.length, 75); i++) bars.set(cd.winKl[i][0], [cd.winKl[i][3], cd.winKl[i][4]]);
    evs.push({ sym: cd.sym, entryTs: eb[0], ePx: eb[1], slF, ex, bars });
  }
  const byTs = new Map(); for (const e of evs) { const a = byTs.get(e.entryTs) || []; a.push(e); byTs.set(e.entryTs, a); }
  const open = new Map(), rec = [], md = [], yr = new Map(), symP = new Map();
  let eq = 1000, pk = 1000, ddw = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '', g45 = 1000;
  for (let hr = s6Start; hr <= s6End + 96 * HOUR; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.ex.exitTs <= hr) {
      eq += o.not * (o.ex.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.ex.r);
      if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(sy);
    }
    const cs = byTs.get(hr); if (cs) {
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= mc || rec.length >= mp) continue;
        let u = 0, um = 0; for (const o of open.values()) { const b = o.bars.get(hr - HOUR); if (b) u += o.not * (b[1] - o.ePx) / o.ePx; um += o.m; }
        const ce = Math.max(0, eq + u), m = Math.min(ce * sf, Math.max(0, ce * mt - um)); if (m < 10) continue;
        open.set(t.sym, { ...t, m, not: m * lev }); rec.push(hr);
      }
    }
    if (open.size) g45 = Math.min(g45, eq - [...open.values()].reduce((s, o) => s + o.not * 0.45, 0));
    let uc = 0, uw = 0; for (const o of open.values()) { const b = o.bars.get(hr); if (b) { uc += o.not * (b[1] - o.ePx) / o.ePx; uw += o.not * Math.max(-o.slF - 0.02, (b[0] - o.ePx) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; ddw = Math.max(ddw, (pk - ew) / pk * 100);
    if (hr <= s6End && new Date(hr).getUTCHours() === 23) { const dk = new Date(hr).toISOString().slice(0, 10); if (dk !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); yr.set(dk.slice(0, 4), ec); pe = ec; pd = dk; } }
  }
  let py = 1000; const ys = ['2021', '2022', '2023', '2024', '2025', '2026'].map((y) => { const e = yr.get(y) ?? py, r = (e - py) / py * 100; py = e; return `${y.slice(2)}:${r >= 0 ? '+' : ''}${r.toFixed(0)}%`; }).join(' ');
  const drop = new Set([...symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  let e2 = 1000; const o2 = new Map(), r2 = [];
  for (let hr = s6Start; hr <= s6End + 96 * HOUR; hr += HOUR) {
    for (const [sy, o] of [...o2]) if (o.ex.exitTs <= hr) { e2 += o.not * (o.ex.r / 100); o2.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      while (r2.length && hr - r2[0] > 12 * HOUR) r2.shift();
      for (const t of cs) { if (drop.has(t.sym) || o2.has(t.sym) || o2.size >= mc || r2.length >= mp) continue; const m = Math.min(e2 * sf, Math.max(0, e2 * mt - [...o2.values()].reduce((s, o) => s + o.m, 0))); if (m < 10) continue; o2.set(t.sym, { ...t, m, not: m * lev }); r2.push(hr); }
    }
  }
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, e2, ddw, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, g45, ys };
}
const p6 = (nm, r) => console.log(`  ${nm.padEnd(28)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DDw:${r.ddw.toFixed(1)}% SRm:${r.sr.toFixed(2)} EX10C:$${String(Math.round(r.e2)).padStart(4)} | ${r.ys}`);

console.log('\n--- A1) 6Y 686c HAMMER FILTER TEST (IS lW>=0.35 THROWING AWAY WINNERS?!) ---');
for (const lwMin of [0.35, 0.25, 0.15, 0.00]) p6(`fl>=35 lW>=${lwMin.toFixed(2)} (5.2% 2x)`, sim6((c) => c.fv >= 35 && c.lW >= lwMin));
p6('ONLY lW<0.35 (N7 pure!)', sim6((c) => c.fv >= 35 && c.lW < 0.35));
p6('fl>=35 lW>=0.35 UNSEEN_224', sim6((c) => c.fv >= 35 && c.lW >= 0.35, {}, { onlyUnseen: true }));
p6('fl>=35 lW>=0.00 UNSEEN_224', sim6((c) => c.fv >= 35, {}, { onlyUnseen: true }));

console.log('\n--- A2) 6Y 686c S3 MOMENTUM/CRASH-STATE FILTERS (FROM PHASE 184 3/3 ICs!) ---');
p6('BASE fl>=35 lW>=0.35', sim6((c) => c.fv >= 35 && c.lW >= 0.35));
p6('  + chg4 <= -4%', sim6((c) => c.fv >= 35 && c.lW >= 0.35 && c.chg4 <= -4));
p6('  + chg4 <= -6%', sim6((c) => c.fv >= 35 && c.lW >= 0.35 && c.chg4 <= -6));
p6('  + btc4 <= -1%', sim6((c) => c.fv >= 35 && c.lW >= 0.35 && c.btc4 <= -1));
p6('  + btc4 <= -2%', sim6((c) => c.fv >= 35 && c.lW >= 0.35 && c.btc4 <= -2));
p6('  + dFl6 > 0', sim6((c) => c.fv >= 35 && c.lW >= 0.35 && c.dFl6 > 0));
p6('  + chg1 > 0.5%', sim6((c) => c.fv >= 35 && c.lW >= 0.35 && c.chg1 > 0.5));
p6('NO-HAMMER + btc4 <= -1%', sim6((c) => c.fv >= 35 && c.btc4 <= -1));
p6('NO-HAMMER + chg4 <= -4%', sim6((c) => c.fv >= 35 && c.chg4 <= -4));
p6('NO-HAMMER + chg4<=-4 & btc<=-1', sim6((c) => c.fv >= 35 && c.chg4 <= -4 && c.btc4 <= -1));

console.log('\n--- A3) 6Y 686c S3 WIN-RATE & MFE-GIVEBACK EXITS ---');
for (const [nm, opts] of [
  ['BASE (SL 4ATR / TP 8ATR)', {}],
  ['LOCK +2% @ +12% MFE', { lockAt: 0.12, lockTo: 0.02 }],
  ['LOCK +3% @ +15% MFE', { lockAt: 0.15, lockTo: 0.03 }],
  ['LOCK +5% @ +20% MFE', { lockAt: 0.20, lockTo: 0.05 }],
  ['PARTIAL 50%@+15% + BE', { partialAt: 0.15, partialFrac: 0.5 }],
  ['PARTIAL 50%@+20% + BE', { partialAt: 0.20, partialFrac: 0.5 }],
  ['TRAIL act+20% drop12%', { trailAct: 0.20, trailDrop: 0.12 }],
  ['TRAIL act+25% drop12%', { trailAct: 0.25, trailDrop: 0.12 }],
  ['DEADCUT 12h<-5% mfe<2%', { deadH: 12, deadMaxMfe: 2, deadMinLoss: -5 }],
  ['DEADCUT 18h<-5% mfe<2%', { deadH: 18, deadMaxMfe: 2, deadMinLoss: -5 }],
  ['DEADCUT 24h<-5% mfe<2%', { deadH: 24, deadMaxMfe: 2, deadMinLoss: -5 }],
]) p6(nm, sim6((c) => c.fv >= 35 && c.lW >= 0.35, opts));

// ============================================================
// PART B: 18M HONEST k=48 CORE25 V2 + ALL UPGRADES + PD VERDICT
// ============================================================
console.log(`\n=== PHASE 185 PART B: 18M HONEST k=48 CORE25 V2 UPGRADES & PD VERDICT ===`);
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const fngRaw = (await readJson(path.join(FDATA, 'fng.json'))) || [];
const fngByDay = new Map(); for (const [ts, v] of fngRaw) fngByDay.set(new Date(+ts).toISOString().slice(0, 10), +v);
const stblRaw = (await readJson(path.join(FDATA, 'defillama_stables.json'))) || [];
const stblByDay = new Map(); for (const [ts, v] of stblRaw) stblByDay.set(new Date(+ts).toISOString().slice(0, 10), +v);
const dayKey = (ts) => new Date(ts - DAY).toISOString().slice(0, 10);
const stbl30 = (ts) => { const n = stblByDay.get(dayKey(ts)), p = stblByDay.get(dayKey(ts - 30 * DAY)); return n > 0 && p > 0 ? (n - p) / p * 100 : 0; };

const agg1h = (kl) => {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [], cbs = new Map();
for (const sym of [...sSet].sort()) {
  const klArr = [], oi = {}, rt = {};
  for (const [v, mSub] of VAULTS) { const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]); if (Array.isArray(k)) klArr.push(...k); if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); }
  if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) continue;
  const kl = agg1h(klArr), px = new Map(), br = new Map(); for (const r of kl) { px.set(r[0], r[4]); br.set(r[0], r); }
  const c = { sym, kl, oi, rt, fl: parseFund(await readJson(path.join(FDIR, `${sym}.json`))), px, br }; loaded.push(c); cbs.set(sym, c);
}
const btcM = cbs.get('BTCUSDT').px;
const fC = new Map(), tC = new Map(), gC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 24][4]) / kl[k - 24][4] * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); } }
const flAt18 = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const grAt18 = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50);

function gather18(pred, dir, maxH, slFn, tpFn, exOpts = {}, { useM5 = false } = {}) {
  const out = [];
  for (const coin of loaded) {
    if (coin.sym === 'BTCUSDT') continue;
    const { sym, kl, oi, rt, fl, px } = coin, n = kl.length;
    const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0, last = 0;
    for (let k = 48; k < n - 80; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
      if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1) || ts - last < 24 * HOUR) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
      const mTs = ts - HOUR, pM = px.get(mTs) || c;
      const oi0 = +oi[mTs], oi1 = +oi[mTs - HOUR], oi4 = +oi[mTs - 4 * HOUR], oi6 = +oi[mTs - 6 * HOUR], oi24 = +oi[mTs - DAY];
      const dOi = (oa, ob, pa, pb) => oa > 0 && ob > 0 && pa > 0 && pb > 0 ? ((oa / pa) - (ob / pb)) / (ob / pb) * 100 : NaN;
      const dOi24 = dOi(oi0, oi24, pM, px.get(mTs - DAY)), dOi6 = dOi(oi0, oi6, pM, px.get(mTs - 6 * HOUR)), dOi4 = dOi(oi0, oi4, pM, px.get(mTs - 4 * HOUR)), dOi1 = dOi(oi0, oi1, pM, px.get(mTs - HOUR));
      const rt0 = +rt[mTs] || 0, rt1 = +rt[mTs - HOUR] || 0, rt24 = +rt[mTs - DAY] || 0;
      const dRet24 = rt0 > 0 && rt24 > 0 ? rt0 - rt24 : NaN, dRet1 = rt0 > 0 && rt1 > 0 ? rt0 - rt1 : NaN;
      const p24 = px.get(ts - DAY), chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const p4 = px.get(ts - 4 * HOUR), chg4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
      const qv24 = qvP[k + 1] - qvP[k + 1 - 24], qv14 = k >= 336 ? (qvP[k + 1 - 24] - qvP[k + 1 - 336]) / 13 : NaN;
      const volRatio = qv14 > 0 ? qv24 / qv14 : NaN;
      const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l), fl_ = flAt18(ts), dFl6 = fl_ - flAt18(ts - 6 * HOUR), greenBr = grAt18(ts);
      const bn = btcM.get(ts) || 0, b4 = btcM.get(ts - 4 * HOUR) || 0, btc4 = bn && b4 ? (bn - b4) / b4 * 100 : 0;
      let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
      const atr = Math.max(0.005, (atrS / 14) / c);
      const x = { dOi24, dOi6, dOi4, dOi1, rt0, dRet24, dRet1, fr, chg24, chg4, qv24, qv14, volRatio, lW, green: c > o, fl_, dFl6, greenBr, btc4, atr, k };
      if (!pred(x)) continue;
      const fng = fngByDay.get(dayKey(ts)) ?? 50, st30 = stbl30(ts);
      if (pred.post && !pred.post({ ...x, fng, st30 })) continue;
      const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
      const slF = slFn(x), tpF = tpFn(x);
      const ex = runExOpts(kl, fl, k + 1, eb[0], eb[1], dir, maxH, slF, tpF, { ...exOpts, oi, pxByTs: px, useM5 });
      if (ex) { last = ts; out.push({ sym, ts, half: halfOf(ts), entryTs: eb[0], ePx: eb[1], dir, slF, ex }); }
    }
  }
  return out;
}

const dedup = (arr) => { const s = new Set(), o = []; for (const e of [...arr].sort((a, b) => a.entryTs - b.entryTs)) { const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!s.has(k)) { s.add(k); o.push(e); } } return o; };
function sim18(evs, { sf = 0.08, lev = 2, mt = 0.64, s3Scale = 1, dropSyms = null } = {}) {
  const list = dedup(evs).filter((e) => !dropSyms || !dropSyms.has(e.sym));
  const byTs = new Map(); for (const e of list) { const a = byTs.get(e.entryTs) || []; a.push(e); byTs.set(e.entryTs, a); }
  const open = new Map(), rec = [], md = [], symP = new Map();
  let eq = 1000, pk = 1000, ddw = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '', g45 = 1000;
  for (let hr = d0; hr <= d1 + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.ex.exitTs <= hr) { eq += o.not * (o.ex.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.ex.r); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= 8 || rec.length >= 4) continue;
        let u = 0, um = 0; for (const o of open.values()) { const b = cbs.get(o.sym).br.get(hr - HOUR); if (b) u += o.not * (o.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); um += o.m; }
        const ce = Math.max(0, eq + u), sc = t.src === 'S3' ? s3Scale : 1, m = Math.min(ce * sf * sc, Math.max(0, ce * mt - um)); if (m < 10) continue;
        open.set(t.sym, { ...t, m, not: m * lev }); rec.push(hr);
      }
    }
    if (open.size) g45 = Math.min(g45, eq - [...open.values()].reduce((s, o) => s + o.not * 0.45, 0));
    let uc = 0, uw = 0; for (const o of open.values()) { const b = cbs.get(o.sym).br.get(hr); if (b) { uc += o.not * (o.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); const wp = o.dir > 0 ? b[3] : b[2]; uw += o.not * Math.max(-o.slF - 0.02, o.dir > 0 ? (wp - o.ePx) / o.ePx : (o.ePx - wp) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; ddw = Math.max(ddw, (pk - ew) / pk * 100);
    if (hr <= d1 && new Date(hr).getUTCHours() === 23) { const dk = new Date(hr).toISOString().slice(0, 10); if (dk !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; pd = dk; } }
  }
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, ddw, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, g45, md, symP };
}
function bootP(a, b, B = 2000) {
  const n = Math.min(a.length, b.length); let win = 0;
  for (let i = 0; i < B; i++) {
    const sa = [], sb = []; for (let j = 0; j < n; j++) { const k = Math.floor(rnd() * n); sa.push(a[k]); sb.push(b[k]); }
    if ((mean(sa) / Math.max(1e-9, std(sa))) > (mean(sb) / Math.max(1e-9, std(sb)))) win++;
  }
  return win / B * 100;
}
const p18 = (nm, r, ref = null) => {
  const bp = ref ? ` P(SR)=${bootP(r.md, ref.md).toFixed(1)}%` : '';
  const top10 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  console.log(`  ${nm.padEnd(32)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DDw:${r.ddw.toFixed(1)}% SRm:${r.sr.toFixed(2)} -45%:$${Math.round(r.g45)}${bp}`);
};
const tag = (arr, src) => arr.map((e) => ({ ...e, src }));
const isU = (x) => (x.dOi24 >= 10 || x.dOi6 >= 6) && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv24 >= 15e6 && x.dRet24 < 0;
const isS3 = (x) => x.chg24 <= -20 && x.lW >= 0.35 && x.green && x.fl_ >= 35;
const isPD = (x) => x.chg24 <= -5 && x.dOi24 >= 8 && x.rt0 >= 60 && x.fr >= 1 && x.qv24 >= 15e6 && x.dRet24 < 0;

console.log('\n--- B1) UNI_dR0 3/3 IC FILTERS (k=48, standalone 8% 2x) ---');
const uBase = tag(gather18(isU, 1, 48, () => 0.16, () => 0.35, {}, { useM5: true }), 'UNI');
const rUB = sim18(uBase); p18('UNI BASE (SL16/48/TP35+M5)', rUB);
for (const [nm, fn] of [
  ['  + dOi4 > 0', (x) => isU(x) && x.dOi4 > 0],
  ['  + dOi4 >= 4', (x) => isU(x) && x.dOi4 >= 4],
  ['  + dOi1 > 0', (x) => isU(x) && x.dOi1 > 0],
  ['  + dRet1 < 0', (x) => isU(x) && x.dRet1 < 0],
  ['  + qv14 < $500M (anti-mega)', (x) => isU(x) && (!(x.qv14 > 0) || x.qv14 < 500e6)],
  ['  + qv14 < $300M', (x) => isU(x) && (!(x.qv14 > 0) || x.qv14 < 300e6)],
  ['  + dFl6 < 10', (x) => isU(x) && x.dFl6 < 10],
  ['  + dOi4>0 & dRet1<0', (x) => isU(x) && x.dOi4 > 0 && x.dRet1 < 0],
  ['  + dOi4>0 & dRet1<0 & qv14<500M', (x) => isU(x) && x.dOi4 > 0 && x.dRet1 < 0 && (!(x.qv14 > 0) || x.qv14 < 500e6)],
]) p18(nm, sim18(tag(gather18(fn, 1, 48, () => 0.16, () => 0.35, {}, { useM5: true }), 'UNI')), rUB);

console.log('\n--- B2) UNI_dR0 WR & MFE-GIVEBACK EXITS (8% 2x) ---');
for (const [nm, opts] of [
  ['LOCK +2% @ +12% MFE', { lockAt: 0.12, lockTo: 0.02 }],
  ['LOCK +3% @ +15% MFE', { lockAt: 0.15, lockTo: 0.03 }],
  ['PARTIAL 50%@+15% + BE', { partialAt: 0.15, partialFrac: 0.5 }],
  ['PARTIAL 50%@+20% + BE', { partialAt: 0.20, partialFrac: 0.5 }],
  ['TRAIL act+20% drop10%', { trailAct: 0.20, trailDrop: 0.10 }],
  ['DEADCUT 12h<-5% mfe<2%', { deadH: 12, deadMaxMfe: 2, deadMinLoss: -5 }],
  ['DEADCUT 18h<-5% mfe<2%', { deadH: 18, deadMaxMfe: 2, deadMinLoss: -5 }],
  ['DEADCUT 24h<-5% mfe<2%', { deadH: 24, deadMaxMfe: 2, deadMinLoss: -5 }],
]) p18(nm, sim18(tag(gather18(isU, 1, 48, () => 0.16, () => 0.35, opts, { useM5: true }), 'UNI')), rUB);

console.log('\n--- B3) PD_dR0 VERDICT: FILTER vs DROP! (standalone 8% 2x) ---');
const pBase = tag(gather18(isPD, -1, 36, () => 0.12, () => 0.25), 'PD');
const rPB = sim18(pBase); p18('PD BASE (36h SL12/TP25)', rPB);
const mkP = (post) => Object.assign((x) => isPD(x), { post });
for (const [nm, post] of [
  ['  + fng < 45', (x) => x.fng < 45],
  ['  + volRatio < 4', (x) => !(x.volRatio > 0) || x.volRatio < 4],
  ['  + stbl30 < 2', (x) => x.st30 < 2],
  ['  + greenBr >= 25', (x) => x.greenBr >= 25],
  ['  + fng<45 & greenBr>=25', (x) => x.fng < 45 && x.greenBr >= 25],
  ['  + volRatio<4 & greenBr>=25', (x) => (!(x.volRatio > 0) || x.volRatio < 4) && x.greenBr >= 25],
]) p18(nm, sim18(tag(gather18(mkP(post), -1, 36, () => 0.12, () => 0.25), 'PD')), rPB);

console.log('\n--- B4) FULL PORTFOLIO COMPARISON (LIVE #30/#31 vs NEW EDGES & NO-HAMMER S3!) ---');
const sBase = tag(gather18(isS3, 1, 72, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65)), 'S3');
const sNoH = tag(gather18((x) => x.chg24 <= -20 && x.green && x.fl_ >= 35, 1, 72, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65)), 'S3');
const sFl25DR = tag(gather18((x) => x.chg24 <= -20 && x.lW >= 0.35 && x.green && (x.fl_ >= 35 || (x.fl_ >= 25 && x.dRet24 < 0)), 1, 72, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65)), 'S3');
const uQ5 = tag(gather18((x) => (x.dOi24 >= 10 || x.dOi6 >= 6) && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv24 >= 5e6 && x.dRet24 < 0, 1, 48, () => 0.16, () => 0.35, {}, { useM5: true }), 'UNI');
const rLive30 = sim18([...uBase, ...sBase], { s3Scale: 0.65 }); p18('LIVE #30 (UNI + S3_fl35*.65)', rLive30);
const rLive31 = sim18([...uBase, ...sBase, ...pBase], { s3Scale: 0.65 }); p18('LIVE #31 (+ PD BASE)', rLive31, rLive30);
p18('#30 w/ S3_NO_HAMMER (*.65)', sim18([...uBase, ...sNoH], { s3Scale: 0.65 }), rLive30);
p18('#31 w/ S3_NO_HAMMER (*.65)', sim18([...uBase, ...sNoH, ...pBase], { s3Scale: 0.65 }), rLive31);
p18('#31 w/ UNI_qv5M + fl25_dR0', sim18([...uQ5, ...sFl25DR, ...pBase], { s3Scale: 0.65 }), rLive31);
p18('#31 w/ ALL (qv5,NoH,fl25dR)', sim18([...uQ5, ...sNoH, ...pBase], { s3Scale: 0.65 }), rLive31);
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
