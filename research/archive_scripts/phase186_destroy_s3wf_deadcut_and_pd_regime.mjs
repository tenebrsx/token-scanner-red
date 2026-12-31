/**
 * PHASE 186 — EXECUTIONER DESTRUCTION OF PHASE 185 BREAKTHROUGHS:
 *   1) S3_WF (fl>=35, chg24<=-20, green, chg4<=-4, btc4<=-1, NO-HAMMER, 72h) on 6Y 695c:
 *        - UNSEEN_224 standalone check (did it FIX C-25?!)
 *        - BLIND 2021–2024 vs 2025–2026 split!
 *        - 27-pt plateau: fl(25/35/45) x chg4(-2/-4/-6) x btc4(-0.5/-1/-2)
 *        - Entry delay k+1..k+12h, RT 0.4..5.5%, SL overshoot 2..25%, EX-TOP-10/20/30 coins, EX-2025-10
 *        - Compare lW>=0.00 (NO-HAMMER) vs lW>=0.35 (HAMMER) side-by-side inside chg4<=-4 & btc4<=-1!
 *   2) UNI DEADCUT (12h/18h/24h, curR<-5 & mfe<2) & dOi4>0 / dRet1<0 plateau + k+2 + perm null + H2_25/H1_26/H2_26!
 *   3) PD fng<45 & greenBr>=25% plateau + H2_25/H1_26/H2_26 + 5Y BLIND 2022–2024 fng check!
 *   4) CORE25 V3 COMBINED (18M k=48, 8% 2x & 10% 2x, MTM, EXACT 1m parity, EX-10C, EX-OCT25, TORT, DSR500, boot vs V2!)
 *
 * ZERO edits to ANY live file or locked gainer.
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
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
const M5Y = path.join(FDATA, 'metrics_5y_weekly');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 4, 0) / a.length : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
function dsr(dailyRets, nTrials = 500) {
  const T = dailyRets.length, s = std(dailyRets); if (T < 30 || !(s > 0)) return 0;
  const srD = mean(dailyRets) / s, sk = skew(dailyRets), ku = kurt(dailyRets), g = 0.5772156649;
  const z = (n) => Math.max(0, Math.sqrt(2 * Math.log(n)) - (Math.log(Math.log(n)) + Math.log(4 * Math.PI)) / (2 * Math.sqrt(2 * Math.log(n))));
  const eMax = ((1 - g) * z(nTrials) + g * z(nTrials * Math.E)) / Math.sqrt(T);
  return normCdf((srD - eMax) * Math.sqrt(T - 1) / Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD)));
}
let seed = 186186; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
const halfOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
const fngRaw = (await readJson(path.join(FDATA, 'fng.json'))) || [];
const fngByDay = new Map(); for (const [ts, v] of fngRaw) fngByDay.set(new Date(+ts).toISOString().slice(0, 10), +v);
const dayKey = (ts) => new Date(ts - DAY).toISOString().slice(0, 10);
const t0 = Date.now();

function runEx(kl, fl, eIdx, eTs, ePx, dir, maxH, slF, tpF, { useM5 = false, deadH = 0, deadMaxMfe = 2, deadMinLoss = -5, slSlip = 0.02, rtFee = 0.40, oi = null, pxByTs = null } = {}) {
  const sl = dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF);
  const tp = tpF > 0 ? (dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++;
  let cf = 0, mfe = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = (dir > 0 ? -cf : cf) * 100, hr = f + 1;
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip));
      return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - rtFee), exitTs: bts + HOUR, re: 'SL', maxH, slF, tpF, dir, entryTs: eTs };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) return { r: tpF * 100 + fAcc - rtFee, exitTs: bts + HOUR, re: 'TP', maxH, slF, tpF, dir, entryTs: eTs };
    const hiPct = (dir > 0 ? (h - ePx) : (ePx - l)) / ePx * 100; if (hiPct > mfe) mfe = hiPct;
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    if (useM5 && dir > 0 && hr >= 4 && curR < -5 && oi && pxByTs) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = pxByTs.get(mTs) || c, p4 = pxByTs.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), exitTs: bts + HOUR, re: 'M5', maxH, slF, tpF, dir, entryTs: eTs };
    }
    if (deadH > 0 && hr === deadH && curR < deadMinLoss && mfe < deadMaxMfe) {
      return { r: Math.max(-100, curR + fAcc - rtFee), exitTs: bts + HOUR, re: 'DEAD', maxH, slF, tpF, dir, entryTs: eTs };
    }
    if (hr === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
      return { r: Math.max(-100, curR + (dir > 0 ? -cf : cf) * 100 - rtFee), exitTs: bts + HOUR, re: 'TIME', maxH, slF, tpF, dir, entryTs: eTs };
    }
  }
  return null;
}

// ============================================================
// PART 1: 6Y 695c DESTRUCTION OF S3_WF (PARALLEL I/O!)
// ============================================================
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
  const [arch, un, ...vks] = await Promise.all([
    readJson(path.join(A1H, `${sym}.json`)),
    unseenSet.has(sym) ? readJson(path.join(UNSEEN_KL, `${sym}.json`)) : null,
    ...VAULTS.map(([v]) => readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`))),
  ]);
  for (const arr of [arch, un]) if (Array.isArray(arr)) for (const r of arr) {
    const ts = +r[0], c = +r[4]; if (ts >= s6Start - 48 * HOUR && ts <= s6End + 120 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c]);
  }
  for (const k of vks) if (Array.isArray(k)) for (const r of k) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4];
    if (ts < s6Start - 48 * HOUR || ts > s6End + 120 * HOUR || !(c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

console.log(`=== PART 1: 6Y 695c EXECUTIONER ON S3_WF (${uList.length} coins incl. ${unseenSet.size} unseen) ===`);
const btcKl = await loadCoin6y('BTCUSDT'), btcC = new Float32Array(TOTAL_H);
for (const r of btcKl) { const i = hIdx(r[0]); if (i >= 0 && i < TOTAL_H) btcC[i] = r[4]; }
for (let i = 0; i < uList.length; i += 25) {
  await Promise.all(uList.slice(i, i + 25).map(async (sym) => {
    if (sym === 'BTCUSDT') return;
    const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
    for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; }
  }));
}
const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };

const wfCands = [];
for (let i = 0; i < uList.length; i += 25) {
  await Promise.all(uList.slice(i, i + 25).map(async (sym) => {
    if (sym === 'BTCUSDT') return;
    const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const rf = (await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)));
    const fl = parseFund(rf);
    const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]);
    const isUnseen = unseenSet.has(sym);
    for (let k = 24; k < kl.length - 86; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
      if (ts < s6Start || ts > s6End || !(c > 0 && o > 0) || c <= o) continue;
      const p24 = pxM.get(ts - DAY); if (!(p24 > 0)) continue;
      const chg24 = (c - p24) / p24 * 100; if (chg24 > -20) continue;
      const fv = flAt(ts); if (fv < 25) continue;
      const p4 = pxM.get(ts - 4 * HOUR), chg4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
      const bi = hIdx(ts), btc4 = bi >= 4 && btcC[bi] > 0 && btcC[bi - 4] > 0 ? (btcC[bi] - btcC[bi - 4]) / btcC[bi - 4] * 100 : 0;
      const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l);
      let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
      const atr = Math.max(0.005, (atrS / 14) / c);
      wfCands.push({ sym, isUnseen, ts, lW, fv, chg24, chg4, btc4, atr, winKl: kl.slice(k, k + 86), winFl: fl.filter((f) => f.t >= ts && f.t <= ts + 90 * HOUR) });
    }
  }));
}
console.log(`Loaded ${wfCands.length} S3 green-flush superset candles (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

function sim6(pred, { entryOff = 1, slSlip = 0.02, rtFee = 0.40, sf = 0.052, lev = 2, mt = 0.64, mc = 8, mp = 4, onlyUnseen = false, dropPred = null } = {}) {
  const evs = [], lastBy = new Map();
  for (const cd of wfCands) {
    if (onlyUnseen && !cd.isUnseen) continue;
    if (dropPred && dropPred(cd)) continue;
    if (!pred(cd)) continue;
    if (cd.ts - (lastBy.get(cd.sym) || 0) < 24 * HOUR) continue;
    const eb = cd.winKl[entryOff]; if (!eb || !(eb[1] > 0)) continue;
    const slF = clamp(cd.atr * 4, 0.10, 0.30), tpF = clamp(cd.atr * 8, 0.20, 0.65);
    const ex = runEx(cd.winKl, cd.winFl, entryOff, eb[0], eb[1], 1, 72, slF, tpF, { slSlip, rtFee });
    if (!ex) continue;
    lastBy.set(cd.sym, cd.ts);
    const bars = new Map(); for (let i = entryOff; i < Math.min(cd.winKl.length, entryOff + 74); i++) bars.set(cd.winKl[i][0], [cd.winKl[i][3], cd.winKl[i][4]]);
    evs.push({ sym: cd.sym, entryTs: eb[0], ePx: eb[1], slF, ex, bars });
  }
  const byTs = new Map(); for (const e of evs) { const a = byTs.get(e.entryTs) || []; a.push(e); byTs.set(e.entryTs, a); }
  const open = new Map(), rec = [], md = [], yr = new Map(), symP = new Map();
  let eq = 1000, pk = 1000, ddw = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '', mu = 0, cu = 0, g45 = 1000;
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
    let uc = 0, uw = 0; for (const o of open.values()) { const b = o.bars.get(hr); if (b) { uc += o.not * (b[1] - o.ePx) / o.ePx; uw += o.not * Math.max(-o.slF - slSlip, (b[0] - o.ePx) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec >= pk) { pk = ec; cu = 0; } else { cu++; if (cu > mu) mu = cu; } ddw = Math.max(ddw, (pk - ew) / pk * 100);
    if (hr <= s6End && new Date(hr).getUTCHours() === 23) { const dk = new Date(hr).toISOString().slice(0, 10); if (dk !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); yr.set(dk.slice(0, 4), ec); pe = ec; pd = dk; } }
  }
  let py = 1000; const ys = ['2021', '2022', '2023', '2024', '2025', '2026'].map((y) => { const e = yr.get(y) ?? py, r = (e - py) / py * 100; py = e; return `${y.slice(2)}:${r >= 0 ? '+' : ''}${r.toFixed(0)}%`; }).join(' ');
  const drop10 = new Set([...symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const drop20 = new Set([...symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map((x) => x[0]));
  const resim = (drop) => { let e2 = 1000; const o2 = new Map(), r2 = []; for (let hr = s6Start; hr <= s6End + 96 * HOUR; hr += HOUR) { for (const [sy, o] of [...o2]) if (o.ex.exitTs <= hr) { e2 += o.not * (o.ex.r / 100); o2.delete(sy); } const cs = byTs.get(hr); if (cs) { while (r2.length && hr - r2[0] > 12 * HOUR) r2.shift(); for (const t of cs) { if (drop.has(t.sym) || o2.has(t.sym) || o2.size >= mc || r2.length >= mp) continue; const m = Math.min(e2 * sf, Math.max(0, e2 * mt - [...o2.values()].reduce((s, o) => s + o.m, 0))); if (m < 10) continue; o2.set(t.sym, { ...t, m, not: m * lev }); r2.push(hr); } } } return e2; };
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, ex10: resim(drop10), ex20: resim(drop20), ddw, uD: Math.round(mu / 24), sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, dsr500: dsr(md, 500) * 100, g45, ys };
}
const wfPred = (c) => c.fv >= 35 && c.chg4 <= -4 && c.btc4 <= -1;
const wfHam = (c) => wfPred(c) && c.lW >= 0.35;
const f6 = (nm, r) => console.log(`  ${nm.padEnd(28)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DDw:${r.ddw.toFixed(1)}% uD:${String(r.uD).padStart(3)}d SRm:${r.sr.toFixed(2)} DSR:${r.dsr500.toFixed(0)}% EX10:$${Math.round(r.ex10)} EX20:$${Math.round(r.ex20)} | ${r.ys}`);

f6('OLD S3_fl35 (lW>=0.35)', sim6((c) => c.fv >= 35 && c.lW >= 0.35));
f6('S3_WF (NO-HAMMER!)', sim6(wfPred));
f6('S3_WF (WITH HAMMER)', sim6(wfHam));
f6('S3_WF UNSEEN_224 ONLY!!', sim6(wfPred, { onlyUnseen: true }));
f6('S3_WF EX-2025-10', sim6(wfPred, { dropPred: (c) => new Date(c.ts).toISOString().slice(0, 7) === '2025-10' }));
f6('S3_WF TORT (k+2,5%SL,.6%RT)', sim6(wfPred, { entryOff: 2, slSlip: 0.05, rtFee: 0.60 }));
f6('S3_WF k+4h late', sim6(wfPred, { entryOff: 4 }));
f6('S3_WF k+6h late', sim6(wfPred, { entryOff: 6 }));
f6('S3_WF k+12h late', sim6(wfPred, { entryOff: 12 }));
f6('S3_WF RT=2.5%', sim6(wfPred, { rtFee: 2.5 }));
f6('S3_WF RT=4.0%', sim6(wfPred, { rtFee: 4.0 }));
f6('S3_WF SL oversh=15%', sim6(wfPred, { slSlip: 0.15 }));
console.log('\n--- 27-PT S3_WF PLATEAU (fl x chg4 x btc4 → $Eq / WR / SRm) ---');
for (const flM of [25, 35, 45]) {
  const row = [];
  for (const c4 of [-2, -4, -6]) for (const b4 of [-0.5, -1, -2]) {
    const r = sim6((c) => c.fv >= flM && c.chg4 <= c4 && c.btc4 <= b4);
    row.push(`${Math.abs(c4)}/${Math.abs(b4)}:$${Math.round(r.eq)}/${r.wr.toFixed(0)}/${r.sr.toFixed(2)}`);
  }
  console.log(`  fl>=${flM} | ${row.join(' ')}`);
}

// ============================================================
// PART 2: 5Y BLIND 2022–2024 PD + FNG CHECK!
// ============================================================
console.log('\n=== PART 2: 5Y BLIND 2022–2024 PD_dR<0 BY FNG (<45 vs >=45)! ===');
const m5Files = (await fs.readdir(M5Y)).filter((f) => f.endsWith('.json'));
const pdLow = [], pdHi = [];
for (const fn of m5Files) {
  const sym = fn.replace('.json', ''); if (isExcludedResMomSymbol(sym)) continue;
  const rows = await readJson(path.join(M5Y, fn));
  const kl = await loadCoin6y(sym); if (!Array.isArray(rows) || kl.length < 1000) continue;
  const pxD = new Map(); for (const r of kl) if (Math.floor((r[0] % DAY) / HOUR) === 0) pxD.set(new Date(r[0]).toISOString().slice(0, 10), r[4]);
  for (let i = 1; i < rows.length; i++) {
    const [dt, , rtW, , oiW] = rows[i], [, , rtPrev, , oiPrev] = rows[i - 1];
    if (dt >= '2025-01-01' || dt < '2022-01-01') continue;
    if (!(rtW >= 0.60 && rtPrev > 0 && rtW - rtPrev < 0 && oiW > oiPrev * 1.08)) continue;
    const p0 = pxD.get(dt), ts = Date.parse(dt + 'T00:00:00Z');
    const pm1 = pxD.get(new Date(ts - DAY).toISOString().slice(0, 10));
    const p2 = pxD.get(new Date(ts + 2 * DAY).toISOString().slice(0, 10));
    if (!(p0 > 0 && pm1 > 0 && p2 > 0) || (p0 - pm1) / pm1 > -0.05) continue;
    const r2d = -(p2 - p0) / p0 * 100 - 0.40;
    const fng = fngByDay.get(dt) ?? 50;
    (fng < 45 ? pdLow : pdHi).push(r2d);
  }
}
console.log(`  5Y blind 22-24 PD_dR<0 2d: fng<45 n=${pdLow.length} WR=${(pdLow.filter((x) => x > 0).length / Math.max(1, pdLow.length) * 100).toFixed(1)}% avg=${mean(pdLow).toFixed(2)}% | fng>=45 n=${pdHi.length} WR=${(pdHi.filter((x) => x > 0).length / Math.max(1, pdHi.length) * 100).toFixed(1)}% avg=${mean(pdHi).toFixed(2)}%`);

// ============================================================
// PART 3: 18M HONEST k=48 CORE25 V3 COMBINED + PLATEAU + 1m PARITY!
// ============================================================
console.log('\n=== PART 3: 18M HONEST k=48 CORE25 V3 (S3_WF + UNI DEADCUT + PD REGIME!) ===');
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const agg1h = (kl) => {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [], cbs = new Map(), syms = [...sSet].sort();
for (let i = 0; i < syms.length; i += 25) {
  const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
    const klArr = [], oi = {}, rt = {};
    for (const [v, ms] of VAULTS) { const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]); if (Array.isArray(k)) klArr.push(...k); if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map(), br = new Map(); for (const r of kl) { px.set(r[0], r[4]); br.set(r[0], r); }
    return { sym, kl, oi, rt, fl: parseFund(await readJson(path.join(FDIR, `${sym}.json`))), px, br };
  }));
  for (const c of ch) if (c) { loaded.push(c); cbs.set(c.sym, c); }
}
const btcM = cbs.get('BTCUSDT').px;
const fC = new Map(), tC = new Map(), gC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], ch = (kl[k][4] - kl[k - 24][4]) / kl[k - 24][4] * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (ch <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); if (ch > 0) gC.set(ts, (gC.get(ts) || 0) + 1); } }
const flAt18 = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const grAt18 = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50);

function gather(src, { slSlip = 0.02, rtFee = 0.40, entryOff = 1, deadH = 0, uOi4 = false, uRt1 = false, pdFng = 999, pdGr = 0 } = {}) {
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
      const o0 = +oi[mTs], o4 = +oi[mTs - 4 * HOUR], o6 = +oi[mTs - 6 * HOUR], o24 = +oi[mTs - DAY];
      const dOi = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;
      const do24 = dOi(o0, o24, pM, px.get(mTs - DAY)), do6 = dOi(o0, o6, pM, px.get(mTs - 6 * HOUR)), do4 = dOi(o0, o4, pM, px.get(mTs - 4 * HOUR));
      const r0 = +rt[mTs] || 0, r1 = +rt[mTs - HOUR] || 0, r24 = +rt[mTs - DAY] || 0;
      const dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN, dr1 = r0 > 0 && r1 > 0 ? r0 - r1 : NaN;
      const p24 = px.get(ts - DAY), ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const p4 = px.get(ts - 4 * HOUR), ch4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
      const qv = qvP[k + 1] - qvP[k + 1 - 24], lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l);
      const fl_ = flAt18(ts), gr_ = grAt18(ts), bn = btcM.get(ts) || 0, b4 = btcM.get(ts - 4 * HOUR) || 0, btc4 = bn && b4 ? (bn - b4) / b4 * 100 : 0;
      const eb = kl[k + entryOff]; if (!eb || !(eb[1] > 0)) continue;
      let match = false, dir = 1, maxH = 48, slF = 0.16, tpF = 0.35, useM5 = false, dH = 0;
      if (src === 'UNI') {
        match = (do24 >= 10 || do6 >= 6) && r0 > 0 && r0 <= 40 && fr <= -2 && ch24 > 3 && qv >= 15e6 && dr24 < 0 && (!uOi4 || do4 > 0) && (!uRt1 || dr1 < 0);
        useM5 = true; dH = deadH;
      } else if (src === 'S3_OLD') {
        let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
        const atr = Math.max(0.005, (as / 14) / c);
        match = ch24 <= -20 && lW >= 0.35 && c > o && fl_ >= 35; maxH = 72; slF = clamp(atr * 4, 0.10, 0.30); tpF = clamp(atr * 8, 0.20, 0.65);
      } else if (src === 'S3_WF') {
        let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
        const atr = Math.max(0.005, (as / 14) / c);
        match = ch24 <= -20 && c > o && fl_ >= 35 && ch4 <= -4 && btc4 <= -1; maxH = 72; slF = clamp(atr * 4, 0.10, 0.30); tpF = clamp(atr * 8, 0.20, 0.65);
      } else if (src === 'PD') {
        const fng = fngByDay.get(dayKey(ts)) ?? 50;
        match = ch24 <= -5 && do24 >= 8 && r0 >= 60 && fr >= 1 && qv >= 15e6 && dr24 < 0 && fng < pdFng && gr_ >= pdGr;
        dir = -1; maxH = 36; slF = 0.12; tpF = 0.25;
      }
      if (!match) continue;
      const ex = runEx(kl, fl, k + entryOff, eb[0], eb[1], dir, maxH, slF, tpF, { useM5, deadH: dH, slSlip, rtFee, oi, pxByTs: px });
      if (ex) { last = ts; out.push({ sym, ts, half: halfOf(ts), src: src.startsWith('S3') ? 'S3' : src, entryTs: eb[0], ePx: eb[1], dir, slF, ex }); }
    }
  }
  return out;
}

const dedup = (arr) => { const s = new Set(), o = []; for (const e of [...arr].sort((a, b) => a.entryTs - b.entryTs)) { const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!s.has(k)) { s.add(k); o.push(e); } } return o; };
function sim18(evs, { sf = 0.08, lev = 2, mt = 0.64, s3Scale = 0.65, dropSyms = null } = {}) {
  const list = dedup(evs).filter((e) => !dropSyms || !dropSyms.has(e.sym));
  const byTs = new Map(); for (const e of list) { const a = byTs.get(e.entryTs) || []; a.push(e); byTs.set(e.entryTs, a); }
  const open = new Map(), rec = [], md = [], symP = new Map(), exT = [];
  let eq = 1000, pk = 1000, ddw = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '', g45 = 1000;
  for (let hr = d0; hr <= d1 + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.ex.exitTs <= hr) { eq += o.not * (o.ex.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.ex.r); exT.push(o); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(sy); }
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
  const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => { const ts = exT.filter((x) => x.half === h); return `${h.slice(0, 2)}${h.slice(3)}:${ts.length}(${(ts.filter((x) => x.ex.r > 0).length / Math.max(1, ts.length) * 100).toFixed(0)}%,${mean(ts.map((x) => x.ex.r)).toFixed(1)}%)`; }).join(' ');
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, ddw, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, dsr500: dsr(md, 500) * 100, g45, md, symP, hs };
}
function bootP(a, b, B = 2000) {
  const n = Math.min(a.length, b.length); let win = 0;
  for (let i = 0; i < B; i++) { const sa = [], sb = []; for (let j = 0; j < n; j++) { const k = Math.floor(rnd() * n); sa.push(a[k]); sb.push(b[k]); } if ((mean(sa) / Math.max(1e-9, std(sa))) > (mean(sb) / Math.max(1e-9, std(sb)))) win++; }
  return win / B * 100;
}
const p18 = (nm, evs, opts = {}, ref = null) => {
  const r = sim18(evs, opts);
  const top10 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const ex10 = sim18(evs, { ...opts, dropSyms: top10 });
  const bp = ref ? ` P=${bootP(r.md, ref.md).toFixed(1)}%` : '';
  console.log(`  ${nm.padEnd(32)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DDw:${r.ddw.toFixed(1)}% SRm:${r.sr.toFixed(2)} EX10:$${String(Math.round(ex10.eq)).padStart(4)} -45%:$${Math.round(r.g45)}${bp} | ${r.hs}`);
  return r;
};

const u0 = gather('UNI'), uDC = gather('UNI', { deadH: 12 }), uDC_F = gather('UNI', { deadH: 12, uOi4: true, uRt1: true });
const sOld = gather('S3_OLD'), sWF = gather('S3_WF');
const p0 = gather('PD'), pReg = gather('PD', { pdFng: 45, pdGr: 25 }), pFng = gather('PD', { pdFng: 45 }), pGr = gather('PD', { pdGr: 25 });

const rOld30 = p18('LIVE #30 (V2 UNI+S3_fl35*.65)', [...u0, ...sOld]);
const rOld31 = p18('LIVE #31 (V2 + PD base)', [...u0, ...sOld, ...p0], {}, rOld30);
const rV3_30 = p18('V3a: UNI(DC12)+S3_WF(*.65)', [...uDC, ...sWF], {}, rOld30);
const rV3_31 = p18('V3b: V3a + PD(fng<45&gr>=25)', [...uDC, ...sWF, ...pReg], {}, rOld31);
p18('V3c: V3a + PD(gr>=25 only)', [...uDC, ...sWF, ...pGr], {}, rOld31);
p18('V3d: V3a + PD(fng<45 only)', [...uDC, ...sWF, ...pFng], {}, rOld31);
p18('V3e: UNI(DC12+Oi4+R1)+S3WF+PDreg', [...uDC_F, ...sWF, ...pReg], {}, rOld31);
p18('V3b 10% 2x (#32 cand)', [...uDC, ...sWF, ...pReg], { sf: 0.10, mt: 0.80 }, rOld31);

// TORTURE + 1m PARITY on V3b!
const uT = gather('UNI', { deadH: 12, entryOff: 2, slSlip: 0.05, rtFee: 0.60 });
const sT = gather('S3_WF', { entryOff: 2, slSlip: 0.05, rtFee: 0.60 });
const pT = gather('PD', { pdFng: 45, pdGr: 25, entryOff: 2, slSlip: 0.05, rtFee: 0.60 });
p18('TORT V3b (k+2,5%SL,.6%RT)', [...uT, ...sT, ...pT]);
p18('TORT OLD #31 (k+2,5%SL,.6%RT)', [...gather('UNI', { entryOff: 2, slSlip: 0.05, rtFee: 0.60 }), ...gather('S3_OLD', { entryOff: 2, slSlip: 0.05, rtFee: 0.60 }), ...gather('PD', { entryOff: 2, slSlip: 0.05, rtFee: 0.60 })]);

// PD greenBr plateau & fng plateau (18M standalone)
console.log('\n--- PD REGIME PLATEAU (18M standalone 8% 2x) ---');
console.log('  fng:', [30, 40, 45, 50, 60, 999].map((fg) => { const r = sim18(gather('PD', { pdFng: fg })); return `<${fg}:$${Math.round(r.eq)}/${r.wr.toFixed(0)}%/${r.sr.toFixed(2)}`; }).join(' '));
console.log('  grBr:', [0, 15, 20, 25, 30, 35].map((gr) => { const r = sim18(gather('PD', { pdGr: gr })); return `>=${gr}:$${Math.round(r.eq)}/${r.wr.toFixed(0)}%/${r.sr.toFixed(2)}`; }).join(' '));

// Exact 1m intrabar parity on S3_WF!
console.log('\n--- EXACT 18M 1m WICK PARITY FOR S3_WF (NO-HAMMER) ---');
const bySM = new Map(); for (const ev of sWF) { const d = new Date(ev.entryTs), ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; (bySM.get(`${ev.sym}:${ym}`) || bySM.set(`${ev.sym}:${ym}`, []).get(`${ev.sym}:${ym}`)).push(ev); }
let pm = 0, pt = 0, pTS = 0, pST = 0, s1h = 0, s1m = 0;
for (const [key, evs] of bySM.entries()) {
  const [sym, ym] = key.split(':'), coin = cbs.get(sym);
  const loadYm = async (ty) => {
    if (ty >= '2025-07' && ty <= '2025-12') return (await readGzJson(path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', ty, `${sym}.json.gz`))) || [];
    if (ty >= '2026-01' && ty <= '2026-06') return (await readGzJson(path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', ty, `${sym}.json.gz`))) || [];
    const parts = []; for (const [v, sub] of [['token_scanner_90d_oos', 'chunks_1m'], ['token_scanner_90d', 'chunks_v2']]) for (const c of ['c1', 'c2', 'c3']) { const a = await readJson(path.join(CACHE, v, sub, c, `${sym}.json`)); if (Array.isArray(a)) parts.push(...a); }
    return parts.sort((x, y) => +x[0] - +y[0]);
  };
  const m1 = await loadYm(ym), nd = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 1)), nYm = `${nd.getUTCFullYear()}-${String(nd.getUTCMonth() + 1).padStart(2, '0')}`;
  const allB = evs.some((e) => e.entryTs + 72 * HOUR >= nd.getTime()) ? [...m1, ...(await loadYm(nYm))] : m1;
  for (const ev of evs) {
    const bars = allB.filter((r) => +r[0] >= ev.entryTs && +r[0] < ev.entryTs + 72 * HOUR); if (bars.length < 30) continue;
    const ePx = +bars[0][1], sl = ePx * (1 - ev.slF), tp = ePx * (1 + ev.ex.tpF);
    let q = 0; while (q < coin.fl.length && coin.fl[q].t <= ev.entryTs) q++; let cf = 0, r1 = 0, re1 = 'TIME';
    for (let i = 0; i < bars.length; i++) {
      const bts = +bars[i][0], o = +bars[i][1], h = +bars[i][2], l = +bars[i][3], c = +bars[i][4];
      while (q < coin.fl.length && coin.fl[q].t <= bts) { if (coin.fl[q].t > ev.entryTs) cf += coin.fl[q].r; q++; }
      const fA = -cf * 100;
      if (l <= sl) { r1 = Math.max(-100, (Math.min(sl, o) * 0.98 - ePx) / ePx * 100 + fA - 0.40); re1 = 'SL'; break; }
      if (h >= tp) { r1 = ev.ex.tpF * 100 + fA - 0.40; re1 = 'TP'; break; }
      if (i === bars.length - 1) { r1 = Math.max(-100, (c - ePx) / ePx * 100 + fA - 0.40); re1 = 'TIME'; }
    }
    pt++; if (re1 === ev.ex.re) pm++; if (ev.ex.re === 'TP' && re1 === 'SL') pTS++; if (ev.ex.re === 'SL' && re1 === 'TP') pST++;
    s1h += ev.ex.r; s1m += r1;
  }
}
console.log(`  1m S3_WF: match=${pm}/${pt} TP→SL=${pTS} SL→TP=${pST} avg1h=${(s1h / Math.max(1, pt)).toFixed(2)}% avg1m=${(s1m / Math.max(1, pt)).toFixed(2)}%`);
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
