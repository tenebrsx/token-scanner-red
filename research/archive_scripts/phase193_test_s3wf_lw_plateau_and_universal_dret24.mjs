/**
 * PHASE 193 — TWO GOLD NUGGETS FROM PHASE 192:
 *   1) S3_WF lower-wick plateau (lW < 0.20..0.65 vs ALL lW>=0 vs HAMMER lW>=0.35)
 *      + S3_WF funding conditioning (all fr vs fr<=0 vs fr<=-2 vs fr in [-8,0] vs fr>0)
 *      on TRUE 6Y 695c (deterministic qv24 desc + VIX 0.5x + EX-10C/20C + UNSEEN_224 + 40 shuffles + boot P(SR)!)
 *   2) UNIVERSAL dRet24 < 0 TEST (NO rt0<=45 cap!) across:
 *      - S3_WF + dRet24<0 (18M real OI/retail + 5Y blind M5Y 2022-24!)
 *      - N2_dR0 (ch15 + fr<=-2 + fl>=20 + dRet24<0, 72h, 18M real + 5Y blind M5Y 2022-24!)
 *      - Compare dRet24<0 vs dRet24>=0 (exact Welch t + 1,000-perm null + EX-OCT25 + EX-10C + CORE25 V3.1 portfolio boot!)
 *      - Check N2_dR0 + VIX/fr/no-fr(-8) and exact correlation vs UNI_dR0 / S3_WF / PD_dR0!
 *   3) Also check S3_WF + N2_dR0 portfolio on 18M CORE25 V3.1 (both lW>=0 and lW<0.35!).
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
const M5Y_DIR = path.join(FDATA, 'metrics_5y_weekly');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const d18Start = Date.UTC(2025, 6, 1), d18End = Date.UTC(2026, 11, 25);
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 120;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tStat = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0);
const welchT = (a, b) => { if (a.length < 2 || b.length < 2) return 0; const va = std(a) ** 2 / a.length, vb = std(b) ** 2 / b.length; return (va + vb) > 0 ? (mean(a) - mean(b)) / Math.sqrt(va + vb) : 0; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dk = (ts) => new Date(ts).toISOString().slice(0, 10);
const yr = (ts) => new Date(ts).getUTCFullYear();
const half18 = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
let seed = 193193;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
const vixByDay = new Map();
const vixTxt = await fs.readFile(path.join(FDATA, 'fred_VIXCLS.csv'), 'utf8').catch(() => '');
let lastV = NaN;
for (const ln of vixTxt.split('\n').slice(1)) { const [d, v] = ln.trim().split(','); if (!d) continue; const nv = Number(v); if (Number.isFinite(nv) && nv > 0) lastV = nv; if (Number.isFinite(lastV)) vixByDay.set(d, lastV); }
const getVix = (ts) => { for (let i = 1; i <= 5; i++) { const v = vixByDay.get(dk(ts - i * DAY)); if (Number.isFinite(v)) return v; } return NaN; };

function runEx(kl, fl, eIdx, eTs, ePx, dir, maxH, slF, tpF, { useM5 = false, deadH = 0, slSlip = 0.02, rtFee = 0.40, oi = null, px = null, trackPath = false } = {}) {
  const sl = dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF), tp = tpF > 0 ? (dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0, mfe = 0;
  const hc = trackPath ? [] : null, hw = trackPath ? [] : null;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = (dir > 0 ? -cf : cf) * 100, hr = f + 1;
    if (trackPath) { hc.push(Math.max(-1, (dir > 0 ? (c - ePx) : (ePx - c)) / ePx)); const wp = dir > 0 ? l : h; hw.push(Math.max(-slF - slSlip, (dir > 0 ? (wp - ePx) : (ePx - wp)) / ePx)); }
    if (dir > 0 ? l <= sl : h >= sl) { const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip)); return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - rtFee), exitTs: bts + HOUR, re: 'SL', slF, tpF, dir, entryTs: eTs, hc, hw }; }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) return { r: tpF * 100 + fAcc - rtFee, exitTs: bts + HOUR, re: 'TP', slF, tpF, dir, entryTs: eTs, hc, hw };
    const hiPct = (dir > 0 ? (h - ePx) : (ePx - l)) / ePx * 100; if (hiPct > mfe) mfe = hiPct;
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    if (useM5 && dir > 0 && hr >= 4 && curR < -5 && oi && px) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = px.get(mTs) || c, p4 = px.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), exitTs: bts + HOUR, re: 'M5', slF, tpF, dir, entryTs: eTs, hc, hw };
    }
    if (deadH > 0 && hr === deadH && curR < -5 && mfe < 2) return { r: Math.max(-100, curR + fAcc - rtFee), exitTs: bts + HOUR, re: 'DEAD', slF, tpF, dir, entryTs: eTs, hc, hw };
    if (hr === maxH) { while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; } return { r: Math.max(-100, curR + (dir > 0 ? -cf : cf) * 100 - rtFee), exitTs: bts + HOUR, re: 'TIME', slF, tpF, dir, entryTs: eTs, hc, hw }; }
  }
  return null;
}
function bootP(a, b, B = 2000) { let win = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < B; i++) { const sa = [], sb = []; for (let j = 0; j < n; j++) { const k = Math.floor(rnd() * n); sa.push(a[k]); sb.push(b[k]); } if (mean(sa) / Math.max(1e-9, std(sa)) > mean(sb) / Math.max(1e-9, std(sb))) win++; } return win / B * 100; }

const t0 = Date.now();
const unseenSet = new Set(); for (const f of await fs.readdir(UNSEEN_KL)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) unseenSet.add(s); }
const uSet = new Set(['BTCUSDT', ...unseenSet]);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();

async function load6(sym) {
  const mp = new Map();
  const [a, u, ...vs] = await Promise.all([readJson(path.join(A1H, `${sym}.json`)), unseenSet.has(sym) ? readJson(path.join(UNSEEN_KL, `${sym}.json`)) : null, ...VAULTS.map(([v]) => readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)))]);
  for (const ar of [a, u]) if (Array.isArray(ar)) for (const r of ar) { const ts = +r[0], c = +r[4]; if (ts >= s6Start - 48 * HOUR && ts <= s6End + 100 * HOUR && c > 0) { const v = +r[5] || 0, qv = +r[7] || +r[6] || v * c; mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]); } }
  for (const k of vs) if (Array.isArray(k)) for (const r of k) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4]; if (ts < s6Start - 48 * HOUR || ts > s6End + 100 * HOUR || !(c > 0)) continue; const v = +r[5] || 0, qv = +r[6] || v * c; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; } }
  return [...mp.values()].sort((x, y) => x[0] - y[0]);
}

const btcKl = await load6('BTCUSDT'), btcPx = new Map(); for (const r of btcKl) btcPx.set(r[0], r[4]);
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H);
for (let i = 0; i < uList.length; i += 35) await Promise.all(uList.slice(i, i + 35).map(async (sym) => {
  if (sym === 'BTCUSDT') return; const kl = await load6(sym); if (kl.length < 300) return;
  const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
  for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; }
}));

// Collect ALL S3_WF candidates (lW >= 0.00!) so we can slice lW & fr freely!
const allS3 = [];
for (let i = 0; i < uList.length; i += 35) await Promise.all(uList.slice(i, i + 35).map(async (sym) => {
  if (sym === 'BTCUSDT') return; const kl = await load6(sym); if (kl.length < 300) return;
  const fl = parseFund((await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`))));
  const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]);
  const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + kl[k][5];
  let fi = 0, last = 0; const un = unseenSet.has(sym);
  for (let k = 48; k < kl.length - 80; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], lo = kl[k][3], c = kl[k][4];
    if (ts < s6Start || ts > s6End || !(c > 0 && o > 0) || c <= o) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const p24 = pxM.get(ts - DAY); if (!(p24 > 0)) continue;
    if ((c - p24) / p24 > -0.20) continue;
    const bi = hIdx(ts), fv = totArr[bi] > 0 ? flArr[bi] / totArr[bi] * 100 : 0; if (fv < 35) continue;
    const p4 = pxM.get(ts - 4 * HOUR); if (!(p4 > 0) || (c - p4) / p4 > -0.04) continue;
    const bn = btcPx.get(ts) || 0, b4 = btcPx.get(ts - 4 * HOUR) || 0; if (!(bn > 0 && b4 > 0) || (bn - b4) / b4 > -0.01) continue;
    if (ts - last < 24 * HOUR) continue;
    const rng = h - lo, lW = rng > 0 ? (Math.min(o, c) - lo) / rng : 0;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
    let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
    const atr = Math.max(0.005, (as / 14) / c);
    const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65), { trackPath: true });
    if (ex) { last = ts; allS3.push({ sym, ts, entryTs: eb[0], ePx: eb[1], qv: qvP[k + 1] - qvP[k + 1 - 24], fr, fv, lW, vx: getVix(ts), un, ex }); }
  }
}));

function sim6(evs, { sf = 0.052, lev = 2, maxOpen = 6, maxClust = 4, tieMode = 'qv', vixHalf = true, dropSyms = null, shuffleSeed = 0 } = {}) {
  const seen = new Set(), list = [];
  const ord = [...evs].sort((a, b) => a.entryTs - b.entryTs || (tieMode === 'qv' ? b.qv - a.qv : a.fr - b.fr));
  for (const e of ord) { if (dropSyms && dropSyms.has(e.sym)) continue; const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!seen.has(k)) { seen.add(k); list.push(e); } }
  let ls = shuffleSeed; const srnd = () => { ls = (ls * 1664525 + 1013904223) >>> 0; return ls / 4294967296; };
  const byTs = new Map(); for (const e of list) { const a = byTs.get(e.entryTs) || []; a.push(e); byTs.set(e.entryTs, a); }
  const open = new Map(), rec = [], md = [], yrS = {}, yrE = {}, symP = new Map();
  let eq = 1000, pk = 1000, ddw = 0, maxUd = 0, pkTs = s6Start, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '';
  for (let hr = s6Start; hr <= s6End + 76 * HOUR; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.ex.exitTs <= hr) { eq += o.not * (o.ex.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.ex.r); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      if (tieMode === 'shuf') { for (let i = cs.length - 1; i > 0; i--) { const j = Math.floor(srnd() * (i + 1)); [cs[i], cs[j]] = [cs[j], cs[i]]; } }
      else if (tieMode === 'qv') cs.sort((a, b) => b.qv - a.qv || a.fr - b.fr);
      else cs.sort((a, b) => a.fr - b.fr || b.qv - a.qv);
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= maxOpen || rec.length >= maxClust) continue;
        let u = 0, um = 0; for (const o of open.values()) { const idx = Math.floor((hr - HOUR - o.entryTs) / HOUR); if (idx >= 0 && idx < o.ex.hc.length) u += o.not * o.ex.hc[idx]; um += o.m; }
        const vs = vixHalf && Number.isFinite(t.vx) && t.vx >= 22 ? 0.5 : 1.0;
        const ce = Math.max(0, eq + u), m = Math.min(ce * sf * vs, Math.max(0, ce * sf * maxOpen - um)); if (m < 5) continue;
        open.set(t.sym, { ...t, m, not: m * lev }); rec.push(hr);
      }
    }
    let uc = 0, uw = 0; for (const o of open.values()) { const idx = Math.floor((hr - o.entryTs) / HOUR); if (idx >= 0 && idx < o.ex.hc.length) { uc += o.not * o.ex.hc[idx]; uw += o.not * o.ex.hw[idx]; } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) { pk = ec; pkTs = hr; }
    ddw = Math.max(ddw, pk > 0 ? (pk - ew) / pk * 100 : 0); maxUd = Math.max(maxUd, (hr - pkTs) / DAY);
    const y = yr(hr); if (hr >= s6Start && hr <= s6End) { if (yrS[y] === undefined) yrS[y] = ec; yrE[y] = ec; }
    if (hr <= s6End && new Date(hr).getUTCHours() === 23) { const d = dk(hr); if (d !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; pd = d; } }
  }
  const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${String(y).slice(2)}:${yrS[y] ? ((yrE[y] - yrS[y]) / yrS[y] * 100).toFixed(0) : '-'}%`).join(' ');
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, ddw, maxUd, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, md, symP, yrs };
}

console.log(`=== PART 1: S3_WF LOWER-WICK & FUNDING PLATEAU (6Y 695c, allS3=${allS3.length}, ${((Date.now() - t0) / 1000).toFixed(1)}s) ===`);
const rLive = sim6(allS3, { tieMode: 'qv', vixHalf: true });
const p6 = (nm, pred, showBoot = true) => {
  const sub = allS3.filter(pred), r = sim6(sub, { tieMode: 'qv', vixHalf: true });
  const t10 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const rEx10 = sim6(sub, { tieMode: 'qv', vixHalf: true, dropSyms: t10 });
  const rUn = sim6(sub.filter((x) => x.un), { tieMode: 'qv', vixHalf: true });
  const evR = sub.map((x) => x.ex.r);
  const bStr = showBoot ? `P(SR)=${bootP(r.md, rLive.md, 1500).toFixed(0)}%` : '';
  console.log(`  ${nm.padEnd(20)} | ev=${String(sub.length).padStart(4)}(${mean(evR).toFixed(1)}%) | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${Math.round(r.eq).toString().padStart(5)} DDw:${r.ddw.toFixed(1)}% uD:${Math.round(r.maxUd)}d SRm:${r.sr.toFixed(2)} EX10:$${Math.round(rEx10.eq)} UN:$${Math.round(rUn.eq)} ${bStr} | ${r.yrs}`);
};
p6('LIVE lW>=0 (ALL)', () => true, false);
for (const th of [0.20, 0.25, 0.30, 0.35, 0.40, 0.50, 0.65]) p6(`lW < ${th.toFixed(2)}`, (c) => c.lW < th);
p6('HAMMER lW >= 0.35', (c) => c.lW >= 0.35);
console.log(`  Event Welch t (lW<0.35 vs lW>=0.35): t=${welchT(allS3.filter((c) => c.lW < 0.35).map((c) => c.ex.r), allS3.filter((c) => c.lW >= 0.35).map((c) => c.ex.r)).toFixed(2)}`);
// 40 tie-break shuffles comparison: ALL vs lW<0.35
const shAll = [], shLw = [];
for (let s = 1; s <= 40; s++) {
  shAll.push(sim6(allS3, { tieMode: 'shuf', vixHalf: true, shuffleSeed: 2000 + s }).sr);
  shLw.push(sim6(allS3.filter((c) => c.lW < 0.35), { tieMode: 'shuf', vixHalf: true, shuffleSeed: 2000 + s }).sr);
}
shAll.sort((a, b) => a - b); shLw.sort((a, b) => a - b);
console.log(`  40-shuffle SRm ALL(lW>=0): P10=${shAll[4].toFixed(2)} MED=${shAll[20].toFixed(2)} P90=${shAll[36].toFixed(2)}`);
console.log(`  40-shuffle SRm lW < 0.35 : P10=${shLw[4].toFixed(2)} MED=${shLw[20].toFixed(2)} P90=${shLw[36].toFixed(2)}`);
// Funding slices inside S3_WF (lW>=0!)
console.log('  --- S3_WF (lW>=0) FUNDING SLICES ---');
p6('fr <= 0', (c) => c.fr <= 0);
p6('fr <= -2', (c) => c.fr <= -2);
p6('fr in [-8, 0]', (c) => c.fr >= -8 && c.fr <= 0);
p6('fr > 0', (c) => c.fr > 0);
p6('fr < -8', (c) => c.fr < -8);
p6('fr >= -8 (excl<-8)', (c) => c.fr >= -8);
p6('lW<0.35 & fr>=-8', (c) => c.lW < 0.35 && c.fr >= -8);

// ============================================================
// PART 2: UNIVERSAL dRet24 < 0 ON 18M (185c k=48) — S3_WF & N2_dR0!
// ============================================================
console.log('\n=== PART 2: 18M UNIVERSAL dRet24 < 0 (185c k=48, real OI + retail!) ===');
const agg1h = (kl) => {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};
const sSet18 = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet18.add(s); }
const loaded18 = [], cbs18 = new Map(), syms18 = [...sSet18].sort();
for (let i = 0; i < syms18.length; i += 30) {
  const ch = await Promise.all(syms18.slice(i, i + 30).map(async (sym) => {
    const klArr = [], oi = {}, rt = {};
    for (const [v, ms] of VAULTS) { const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]); if (Array.isArray(k)) klArr.push(...k); if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map(), br = new Map(); for (const r of kl) { px.set(r[0], r[4]); br.set(r[0], r); }
    return { sym, kl, oi, rt, fl: parseFund(await readJson(path.join(FDIR, `${sym}.json`))), px, br };
  }));
  for (const c of ch) if (c) { loaded18.push(c); cbs18.set(c.sym, c); }
}
const fC18 = new Map(), tC18 = new Map(), gC18 = new Map(), btc18 = cbs18.get('BTCUSDT').px;
for (const { kl, sym } of loaded18) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], ch = (kl[k][4] - kl[k - 24][4]) / kl[k - 24][4] * 100; tC18.set(ts, (tC18.get(ts) || 0) + 1); if (ch <= -8) fC18.set(ts, (fC18.get(ts) || 0) + 1); if (ch > 0) gC18.set(ts, (gC18.get(ts) || 0) + 1); } }
const fl18 = (ts) => (tC18.get(ts) ? (fC18.get(ts) || 0) / tC18.get(ts) * 100 : 0);
const gr18 = (ts) => (tC18.get(ts) ? (gC18.get(ts) || 0) / tC18.get(ts) * 100 : 50);

const u18 = [], s18 = [], p18 = [], n2All = [], n2dR0 = [];
for (const coin of loaded18) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, oi, rt, fl, px } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  let fi = 0; const lm = {};
  const ok = (id, ts) => { if (ts - (lm[id] || 0) < 24 * HOUR) return false; lm[id] = ts; return true; };
  for (let k = 48; k < n - 80; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], lo = kl[k][3], c = kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d18Start && ts <= d18End)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const mTs = ts - HOUR, pM = px.get(mTs) || c;
    const o0 = +oi[mTs], o6 = +oi[mTs - 6 * HOUR], o24 = +oi[mTs - DAY];
    const dOi = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;
    const do24 = dOi(o0, o24, pM, px.get(mTs - DAY)), do6 = dOi(o0, o6, pM, px.get(mTs - 6 * HOUR));
    const r0 = +rt[mTs] || 0, r24 = +rt[mTs - DAY] || 0, dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN;
    const p24 = px.get(ts - DAY), ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const p4 = px.get(ts - 4 * HOUR), ch4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
    const qv = qvP[k + 1] - qvP[k + 1 - 24], fv = fl18(ts), gv = gr18(ts), vx = getVix(ts);
    const bn = btc18.get(ts) || 0, b4 = btc18.get(ts - 4 * HOUR) || 0, btc4 = bn && b4 ? (bn - b4) / b4 * 100 : 0;
    const rng = h - lo, lW = rng > 0 ? (Math.min(o, c) - lo) / rng : 0;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;

    if ((do24 >= 10 || do6 >= 6) && r0 > 0 && r0 <= 40 && fr <= -2 && ch24 > 3 && qv >= 15e6 && dr24 < 0 && ok('U', ts)) {
      const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 48, 0.16, 0.35, { useM5: true, deadH: 12, oi, px });
      if (ex) u18.push({ sym, ts, half: half18(ts), entryTs: eb[0], ePx: eb[1], qv, fr, vx, lW, dr24, src: 'UNI', ex });
    }
    if (ch24 <= -20 && c > o && fv >= 35 && ch4 <= -4 && btc4 <= -1 && ok('S', ts)) {
      let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
      const atr = Math.max(0.005, (as / 14) / c);
      const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65));
      if (ex) s18.push({ sym, ts, half: half18(ts), entryTs: eb[0], ePx: eb[1], qv, fr, vx, lW, dr24, src: 'S3', ex });
    }
    if (ch24 <= -5 && do24 >= 8 && r0 >= 60 && fr >= 1 && qv >= 15e6 && dr24 < 0 && gv >= 25 && ok('P', ts)) {
      const ex = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25);
      if (ex) p18.push({ sym, ts, half: half18(ts), entryTs: eb[0], ePx: eb[1], qv, fr, vx, lW, dr24, src: 'PD', ex });
    }
    if (ch24 <= -15 && fr <= -2 && fv >= 20 && qv >= 10e6 && ok('N2', ts)) {
      const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 72, 0.16, 0.35);
      if (ex) {
        const rec = { sym, ts, half: half18(ts), entryTs: eb[0], ePx: eb[1], qv, fr, vx, lW, dr24, src: 'N2', ex };
        n2All.push(rec);
        if (dr24 < 0) n2dR0.push(rec);
      }
    }
  }
}
const p18e = (nm, a) => {
  const rs = a.map((x) => x.ex.r), hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => { const s = a.filter((x) => x.half === h); return `${h.slice(0, 2)}${h.slice(3)}:${s.length}(${s.length ? mean(s.map((x) => x.ex.r)).toFixed(1) : '-'}%)`; }).join(' ');
  console.log(`  ${nm.padEnd(28)} | n=${String(a.length).padStart(3)} WR:${(rs.filter((r) => r > 0).length / Math.max(1, rs.length) * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} | ${hs}`);
};
p18e('S3_WF ALL (lW>=0)', s18);
p18e('  S3_WF lW < 0.35', s18.filter((x) => x.lW < 0.35));
p18e('  S3_WF lW >= 0.35', s18.filter((x) => x.lW >= 0.35));
p18e('  S3_WF dRet24 < 0', s18.filter((x) => x.dr24 < 0));
p18e('  S3_WF dRet24 >= 0', s18.filter((x) => x.dr24 >= 0));
console.log(`  S3_WF Welch t (dR<0 vs dR>=0): t=${welchT(s18.filter((x) => x.dr24 < 0).map((x) => x.ex.r), s18.filter((x) => x.dr24 >= 0).map((x) => x.ex.r)).toFixed(2)}`);

p18e('N2_ALL (ch15,fr-2,fl20)', n2All);
p18e('  N2_dR0 (dRet24 < 0)', n2dR0);
p18e('  N2 dRet24 >= 0', n2All.filter((x) => x.dr24 >= 0));
p18e('  N2_dR0 EX-OCT25', n2dR0.filter((x) => !(x.ts >= Date.UTC(2025, 9, 1) && x.ts < Date.UTC(2025, 10, 1))));
const n2t10 = new Set([...n2dR0].sort((a, b) => b.ex.r - a.ex.r).slice(0, 10).map((x) => x.sym));
p18e('  N2_dR0 EX-TOP-10 COINS', n2dR0.filter((x) => !n2t10.has(x.sym)));
p18e('  N2_dR0 fr >= -8', n2dR0.filter((x) => x.fr >= -8));
console.log(`  N2 Welch t (dR<0 vs dR>=0): t=${welchT(n2dR0.map((x) => x.ex.r), n2All.filter((x) => x.dr24 >= 0).map((x) => x.ex.r)).toFixed(2)}`);
// 1,000-perm null on dRet24<0 inside N2_ALL
const obs = mean(n2dR0.map((x) => x.ex.r)), pool = n2All.map((x) => x.ex.r);
let pc = 0; for (let b = 0; b < 1000; b++) { let s = 0; for (let j = 0; j < n2dR0.length; j++) s += pool[Math.floor(rnd() * pool.length)]; if (s / n2dR0.length >= obs) pc++; }
console.log(`  1,000-perm null (dRet24<0 inside N2_ALL): obs=${obs.toFixed(2)}% all=${mean(pool).toFixed(2)}% p=${((pc + 1) / 1001).toFixed(4)}`);

// 18M Portfolio bootstrap inside LIVE #31 V3.1!
function sim18(evs, { sf = 0.08, n2Scale = 0.50, dropSyms = null } = {}) {
  const seen = new Set(), list = [];
  for (const e of [...evs].sort((a, b) => a.entryTs - b.entryTs || a.fr - b.fr)) {
    if (dropSyms && dropSyms.has(e.sym)) continue;
    const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!seen.has(k)) { seen.add(k); list.push(e); }
  }
  const byTs = new Map(); for (const e of list) { const a = byTs.get(e.entryTs) || []; a.push(e); byTs.set(e.entryTs, a); }
  const open = new Map(), rec = [], md = [], symP = new Map();
  let eq = 1000, pk = 1000, ddw = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '';
  for (let hr = d18Start; hr <= d18End + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.ex.exitTs <= hr) { eq += o.not * (o.ex.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.ex.r); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      cs.sort((a, b) => (a.src === 'S3' && b.src === 'S3' ? b.qv - a.qv : a.fr - b.fr));
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= 8 || rec.length >= 4) continue;
        let u = 0, um = 0; for (const o of open.values()) { const b = cbs18.get(o.sym).br.get(hr - HOUR); if (b) u += o.not * (o.ex.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); um += o.m; }
        const vs = (t.src === 'S3' || t.src === 'N2') && Number.isFinite(t.vx) && t.vx >= 22 ? 0.5 : 1.0;
        const sc = t.src === 'S3' ? 0.65 * vs : t.src === 'N2' ? n2Scale * vs : 1;
        const ce = Math.max(0, eq + u), m = Math.min(ce * sf * sc, Math.max(0, ce * 0.64 - um)); if (m < 10) continue;
        open.set(t.sym, { ...t, m, not: m * 2 }); rec.push(hr);
      }
    }
    let uc = 0, uw = 0; for (const o of open.values()) { const b = cbs18.get(o.sym).br.get(hr); if (b) { uc += o.not * (o.ex.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); const wp = o.ex.dir > 0 ? b[3] : b[2]; uw += o.not * Math.max(-o.ex.slF - 0.02, o.ex.dir > 0 ? (wp - o.ePx) / o.ePx : (o.ePx - wp) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; ddw = Math.max(ddw, (pk - ew) / pk * 100);
    if (hr <= d18End && new Date(hr).getUTCHours() === 23) { const d = dk(hr); if (d !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; pd = d; } }
  }
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, ddw, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, md, symP };
}
const bV31 = sim18([...u18, ...s18, ...p18]);
const bV31_lw = sim18([...u18, ...s18.filter((x) => x.lW < 0.35), ...p18]);
const bV31_n2 = sim18([...u18, ...s18, ...p18, ...n2dR0], { n2Scale: 0.50 });
const bV31_n2_65 = sim18([...u18, ...s18, ...p18, ...n2dR0], { n2Scale: 0.65 });
const bV31_s3dr = sim18([...u18, ...s18.filter((x) => x.dr24 < 0), ...p18]);
const t10n = new Set([...bV31_n2.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
const bV31_n2_ex10 = sim18([...u18, ...s18, ...p18, ...n2dR0], { n2Scale: 0.50, dropSyms: t10n });
const bV31_t10 = new Set([...bV31.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
const bV31_ex10 = sim18([...u18, ...s18, ...p18], { dropSyms: bV31_t10 });
const ps18 = (nm, r, base = bV31) => console.log(`  ${nm.padEnd(28)} | n=${r.n} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${Math.round(r.eq)} DDw:${r.ddw.toFixed(1)}% SRm:${r.sr.toFixed(2)} ${base ? `P(SR)=${bootP(r.md, base.md).toFixed(1)}%` : ''}`);
console.log('  --- 18M PORTFOLIO BOOTSTRAP (TRUE lW>=0 S3_WF!) ---');
ps18('LIVE #31 V3.1 (lW>=0)', bV31, null);
ps18('  EX-10C', bV31_ex10, null);
ps18('V3.1 (S3_WF lW < 0.35)', bV31_lw);
ps18('V3.1 (S3_WF dRet24 < 0)', bV31_s3dr);
ps18('V3.1 + N2_dR0 (0.50x)', bV31_n2);
ps18('V3.1 + N2_dR0 (0.65x)', bV31_n2_65);
ps18('  + N2_dR0 EX-10C', bV31_n2_ex10, null);

// PART 3: 5Y BLIND M5Y (2022-2024) — dRetW<0 vs dRetW>=0 on N2 & S3_WF!
console.log('\n=== PART 3: 5Y BLIND M5Y (2022-2024, rows[i][3] globalLS_ratio) ===');
const m5Files = (await fs.readdir(M5Y_DIR).catch(() => [])).filter((f) => f.endsWith('.json'));
const m5 = { n2_drNeg: [], n2_drPos: [], s3_drNeg: [], s3_drPos: [], ch15_drNeg: [], ch15_drPos: [] };
for (let i = 0; i < m5Files.length; i += 25) await Promise.all(m5Files.slice(i, i + 25).map(async (f) => {
  const sym = f.replace('.json', ''); if (sym === 'BTCUSDT' || isExcludedResMomSymbol(sym)) return;
  const rows = await readJson(path.join(M5Y_DIR, f)); if (!Array.isArray(rows) || rows.length < 10) return;
  const kl = await load6(sym); if (kl.length < 300) return;
  const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]);
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const klIdx = new Map(); for (let k = 0; k < kl.length; k++) klIdx.set(kl[k][0], k);
  let lastN = 0, lastS = 0, lastC = 0;
  for (let j = 1; j < rows.length; j++) {
    const dt = String(rows[j][0]), ts = Date.parse(dt.length === 10 ? `${dt}T00:00:00Z` : dt);
    if (!Number.isFinite(ts) || ts < Date.UTC(2022, 0, 1) || ts >= Date.UTC(2025, 0, 1)) continue;
    const gLS = +rows[j][3], gPrev = +rows[j - 1][3]; if (!(gLS > 0 && gPrev > 0)) continue;
    const dr = (gLS / (1 + gLS)) * 100 - (gPrev / (1 + gPrev)) * 100;
    const k = klIdx.get(Math.floor(ts / HOUR) * HOUR); if (k === undefined || k < 24 || k >= kl.length - 76) continue;
    const p24 = pxM.get(kl[k][0] - DAY); if (!(p24 > 0)) continue;
    const ch24 = (kl[k][4] - p24) / p24 * 100; if (ch24 > -15) continue;
    const bi = hIdx(kl[k][0]), fv = totArr[bi] > 0 ? flArr[bi] / totArr[bi] * 100 : 0; if (fv < 20) continue;
    let q = 0; while (q + 1 < fl.length && fl[q + 1].t <= kl[k][0]) q++;
    const fr = (fl.length && fl[q].t <= kl[k][0] ? fl[q].r : 0) * 10000;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
    const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 72, 0.16, 0.35); if (!ex) continue;
    if (ts - lastC >= 2 * DAY) { lastC = ts; (dr < 0 ? m5.ch15_drNeg : m5.ch15_drPos).push({ ts, r: ex.r, d: dk(ts) }); }
    if (fr <= -2 && ts - lastN >= 2 * DAY) { lastN = ts; (dr < 0 ? m5.n2_drNeg : m5.n2_drPos).push({ ts, r: ex.r, d: dk(ts) }); }
    if (fv >= 35 && ch24 <= -20 && ts - lastS >= 2 * DAY) { lastS = ts; (dr < 0 ? m5.s3_drNeg : m5.s3_drPos).push({ ts, r: ex.r, d: dk(ts) }); }
  }
}));
for (const [k, a] of Object.entries(m5)) {
  const rs = a.map((x) => x.r), days = new Set(a.map((x) => x.d)).size;
  console.log(`  ${k.padEnd(14)} | n=${String(a.length).padStart(3)} (${days}d) WR:${(rs.filter((r) => r > 0).length / Math.max(1, rs.length) * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)}`);
}
console.log(`  M5Y Welch t: ch15=${welchT(m5.ch15_drNeg.map((x) => x.r), m5.ch15_drPos.map((x) => x.r)).toFixed(2)} | n2=${welchT(m5.n2_drNeg.map((x) => x.r), m5.n2_drPos.map((x) => x.r)).toFixed(2)} | s3=${welchT(m5.s3_drNeg.map((x) => x.r), m5.s3_drPos.map((x) => x.r)).toFixed(2)}`);
console.log(`\nTotal phase193 runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
