/**
 * phase218_04_1m_z_fr_dsr_perm.mjs — Exact 18M 1m (130/130) regime splits, permutation null & DSR!
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');
const CANDS = JSON.parse(await fs.readFile(path.join(ROOT, 'research/phase217_strong_long_short_execution_lab/r23_sl_ss_18m_cands.json'), 'utf8'));
const OUT_DIR = path.join(ROOT, 'research/phase218_isolated_sl_ss_deep_cook');
const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const ymOf = (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const eraOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGz(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
function parseFund(arr) {
  const mp = new Map(); if (!Array.isArray(arr)) return { ts: new Float64Array(0), pref: new Float64Array(1) };
  for (const e of arr) { const t = Array.isArray(e) ? +e[0] : +e?.time, r = Array.isArray(e) ? +e[1] : +e?.rate; if (t > 0 && Number.isFinite(r)) mp.set(Math.round(t / M1) * M1, r); }
  const s = [...mp.entries()].sort((a, b) => a[0] - b[0]);
  const ts = new Float64Array(s.length), pref = new Float64Array(s.length + 1);
  for (let i = 0; i < s.length; i++) { ts[i] = s[i][0]; pref[i + 1] = pref[i] + s[i][1]; }
  return { ts, pref };
}
function ub(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
const fSum = (fp, s, e) => (!fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]);
async function loadCoin1m(sym, yms) {
  const merged = new Map();
  const add = (arr) => { if (Array.isArray(arr)) for (const r of arr) { const t = +r[0]; if (t > 0) merged.set(t, r); } };
  let needOos = false, need90 = false;
  for (const ym of yms) {
    if (ym >= '2025-07' && ym <= '2025-12') add(await readGz(path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', ym, `${sym}.json.gz`)));
    else if (ym >= '2026-01' && ym <= '2026-06') add(await readGz(path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', ym, `${sym}.json.gz`)));
    else if (ym >= '2026-07' && ym <= '2026-09') needOos = true;
    else if (ym >= '2026-10' && ym <= '2026-12') need90 = true;
  }
  if (needOos) for (const ch of ['c1', 'c2', 'c3']) add(await readJson(path.join(CACHE, 'token_scanner_90d_oos/chunks_1m', ch, `${sym}.json`)));
  if (need90) for (const ch of ['c1', 'c2', 'c3']) add(await readJson(path.join(CACHE, 'token_scanner_90d/chunks_v2', ch, `${sym}.json`)));
  return [...merged.values()].sort((a, b) => +a[0] - +b[0]);
}
function sim1m(c, bars, fp, cfg) {
  const isL = cfg.invert ? c.dir < 0 : c.dir > 0;
  const startIdx = bars.findIndex((r) => +r[0] >= c.eTs); if (startIdx < 0) return null;
  let fillIdx = startIdx, ePx = +bars[startIdx][1];
  const pb = cfg.limAtr > 0 ? Math.min(0.08, c.atrFrac * cfg.limAtr) : (cfg.limPb || 0);
  if (pb > 0) {
    const target = isL ? ePx * (1 - pb) : ePx * (1 + pb);
    const waitEnd = c.eTs + (cfg.limWaitH || 4) * HOUR;
    fillIdx = -1;
    for (let i = startIdx; i < bars.length && +bars[i][0] < waitEnd; i++) {
      if (isL ? +bars[i][3] <= target : +bars[i][2] >= target) { fillIdx = i; ePx = target; break; }
    }
    if (fillIdx < 0) return null;
  }
  const eTs = +bars[fillIdx][0];
  const slD = cfg.fixedSl > 0 ? cfg.fixedSl : c.rawSl;
  const tp1D = cfg.fixedTp > 0 ? cfg.fixedTp * 0.5 : c.tp1D;
  const tp2D = cfg.fixedTp > 0 ? cfg.fixedTp : c.tp2D;
  let stopPx = isL ? ePx * (1 - slD) : ePx * (1 + slD);
  const tp1Px = isL ? ePx * (1 + tp1D) : ePx * (1 - tp1D);
  const tp2Px = isL ? ePx * (1 + tp2D) : ePx * (1 - tp2D);
  const endMs = eTs + cfg.maxH * HOUR;
  let tp1Hit = false, lastB = bars[fillIdx];
  for (let i = fillIdx; i < bars.length && +bars[i][0] < endMs; i++) {
    const b = bars[i]; lastB = b; const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const refO = i === fillIdx && pb > 0 ? stopPx : o;
      const xp = (isL ? Math.min(stopPx, refO) : Math.max(stopPx, refO)) * (isL ? 0.98 : 1.02);
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      const dir = tp1Hit && cfg.useBe ? 0.5 * (tp1D * 100) + 0.5 * remR : remR;
      return { sym: c.sym, t: eTs, exitTs: bt + M1, era: eraOf(eTs), net: Math.max(-100, dir + fAcc - cfg.rtFee), c };
    }
    if (isL ? h >= tp2Px : l <= tp2Px) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const dir = tp1Hit && cfg.useBe ? 0.5 * (tp1D * 100) + 0.5 * (tp2D * 100) : tp2D * 100;
      return { sym: c.sym, t: eTs, exitTs: bt + M1, era: eraOf(eTs), net: dir + fAcc - cfg.rtFee, c };
    }
    if (cfg.useBe && !tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; stopPx = ePx; }
  }
  const fEnd = (isL ? -1 : 1) * fSum(fp, eTs, +lastB[0] + M1) * 100;
  const remR = ((isL ? (+lastB[4] - ePx) : (ePx - +lastB[4])) / ePx) * 100;
  const dir = tp1Hit && cfg.useBe ? 0.5 * (tp1D * 100) + 0.5 * remR : remR;
  return { sym: c.sym, t: eTs, exitTs: +lastB[0] + M1, era: eraOf(eTs), net: Math.max(-100, dir + fEnd - cfg.rtFee), c };
}
// Normal CDF approx for DSR (Bailey & Lopez de Prado 2014)
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
function normInv(p) {
  // Beasley-Springer-Moro rough approx for Euler-Mascheroni max Z
  const a = [-39.69683, 220.946098, -275.92851, 138.357751, -30.664798, 2.506628];
  const b = [-54.476098, 161.585836, -155.698979, 66.801311, -13.280681];
  const c = [-0.007784894, -0.32239645, -2.400758, -2.549732, 4.374664, 2.938163];
  const d = [0.007784695, 0.32246712, 2.445134, 3.754408];
  const pl = 0.02425, ph = 1 - pl;
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  if (p > ph) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  const q = p - 0.5, r = q * q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}
function dsrOf(rets, nTrials) {
  const n = rets.length; if (n < 5) return null;
  const m = mean(rets), s = std(rets); if (!(s > 0)) return null;
  const sr = m / s;
  const skew = rets.reduce((a, x) => a + ((x - m) / s) ** 3, 0) / n;
  const kurt = rets.reduce((a, x) => a + ((x - m) / s) ** 4, 0) / n;
  const em = 0.5772156649;
  const sr0 = ((1 - em) * normInv(1 - 1 / nTrials) + em * normInv(1 - 1 / (nTrials * Math.E))) / Math.sqrt(n - 1);
  const denom = Math.sqrt(Math.max(1e-9, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  return { srPerTr: r3(sr), skew: r2(skew), kurt: r2(kurt), sr0: r3(sr0), dsrPct: r2(normCdf(((sr - sr0) * Math.sqrt(n - 1)) / denom) * 100) };
}
let rng = 21804; const rand = () => { rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5; return (rng >>> 0) / 4294967296; };
function permP(vals, mask, perms = 5000) {
  const k = mask.filter(Boolean).length; if (!k || k === vals.length) return null;
  const obs = mean(vals.filter((_, i) => mask[i]));
  const idx = vals.map((_, i) => i);
  let ge = 0;
  for (let p = 0; p < perms; p++) {
    for (let i = idx.length - 1; i > 0; i--) { const j = (rand() * (i + 1)) | 0; const t = idx[i]; idx[i] = idx[j]; idx[j] = t; }
    let s = 0; for (let i = 0; i < k; i++) s += vals[idx[i]];
    if (s / k >= obs) ge++;
  }
  return r3((ge + 1) / (perms + 1));
}
function pr(label, a) {
  if (!a.length) return console.log(`  ${label.padEnd(28)} | n=0`);
  const w = a.filter((x) => x.net > 0), l = a.filter((x) => x.net <= 0);
  const gW = w.reduce((s, x) => s + x.net, 0), gL = Math.abs(l.reduce((s, x) => s + x.net, 0));
  const era = { H2_25: [], H1_26: [], H2_26: [] }; for (const x of a) era[x.era].push(x.net);
  console.log(`  ${label.padEnd(28)} | n=${String(a.length).padStart(2)} WR=${String(r2((w.length/a.length)*100)).padStart(5)}% PF=${String(gL>0?r2(gW/gL):99).padStart(4)} avg=${String(r3(mean(a.map(x=>x.net)))).padStart(6)}% | ${[era.H2_25,era.H1_26,era.H2_26].map(e=>e.length?`${r2(mean(e))}(${e.length})`:'—').join(' / ')}`);
}

const bySym = new Map();
for (const c of CANDS.sl) { if (!bySym.has(c.sym)) bySym.set(c.sym, { sl: [], ss: [] }); bySym.get(c.sym).sl.push(c); }
for (const c of CANDS.ss) { if (!bySym.has(c.sym)) bySym.set(c.sym, { sl: [], ss: [] }); bySym.get(c.sym).ss.push(c); }

const sl53 = [], sl1020 = [], ssLim10 = [], ssAtr05 = [];
const sl52 = [], ss52 = [];
for (const [sym, grp] of [...bySym.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const fp = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const yms = new Set(); for (const c of [...grp.sl, ...grp.ss]) { yms.add(ymOf(c.eTs)); yms.add(ymOf(c.eTs + 52 * HOUR)); }
  const bars = await loadCoin1m(sym, yms);
  for (const c of grp.sl) {
    const r0 = sim1m(c, bars, fp, { maxH: 8, useBe: true, rtFee: 0.40 }); if (r0) sl52.push(r0);
    const r1 = sim1m(c, bars, fp, { maxH: 48, useBe: false, limPb: 0.015, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25 }); if (r1) sl53.push(r1);
    const r2_ = sim1m(c, bars, fp, { maxH: 48, useBe: false, limPb: 0.015, fixedSl: 0.10, fixedTp: 0.20, rtFee: 0.25 }); if (r2_) sl1020.push(r2_);
  }
  for (const c of grp.ss) {
    const r0 = sim1m(c, bars, fp, { maxH: 8, useBe: true, rtFee: 0.40 }); if (r0) ss52.push(r0);
    const r1 = sim1m(c, bars, fp, { maxH: 8, useBe: false, invert: true, limPb: 0.010, rtFee: 0.25 }); if (r1) ssLim10.push(r1);
    const r2_ = sim1m(c, bars, fp, { maxH: 8, useBe: false, invert: true, limAtr: 0.5, rtFee: 0.25 }); if (r2_) ssAtr05.push(r2_);
  }
}

console.log('=== STRONG_LONG #53 (48H LIM15 SL12/TP25) EXACT 1m SPLITS ===');
pr('ALL #53', sl53);
pr('#53 fr <= -2bp', sl53.filter((x) => x.c.frBps <= -2));
pr('#53 fr > -2bp (#54)', sl53.filter((x) => x.c.frBps > -2));
pr('#53 REAL_MOMENTUM', sl53.filter((x) => x.c.quad === 'REAL_MOMENTUM'));
pr('#53 non-REAL_MOMENTUM', sl53.filter((x) => x.c.quad !== 'REAL_MOMENTUM'));
pr('#53 chg24 8..15%', sl53.filter((x) => x.c.chg24 < 15));
pr('#53 chg24 >= 15%', sl53.filter((x) => x.c.chg24 >= 15));
pr('#53 btc4h <= 0', sl53.filter((x) => x.c.btc4h <= 0));
pr('#53 btc4h > 0', sl53.filter((x) => x.c.btc4h > 0));
console.log('  5k-perm p(fr>-2bp inside #53):', permP(sl53.map((x) => x.net), sl53.map((x) => x.c.frBps > -2)));
console.log('  DSR(M=24) #52:', dsrOf(sl52.map((x) => x.net), 24));
console.log('  DSR(M=24) #53:', dsrOf(sl53.map((x) => x.net), 24));
console.log('  DSR(M=24) SL10/TP20:', dsrOf(sl1020.map((x) => x.net), 24));
console.log('  DSR(M=24) #54 (fr>-2):', dsrOf(sl53.filter((x) => x.c.frBps > -2).map((x) => x.net), 24));

console.log('\n=== STRONG_SHORT INVERTED EXACT 1m SPLITS ===');
pr('INV_8H_LIM10 (#55) ALL', ssLim10);
pr('#55 z < -2', ssLim10.filter((x) => x.c.zScore < -2));
pr('#55 z in [-2, 0)', ssLim10.filter((x) => x.c.zScore >= -2));
pr('#55 btc4h <= -2', ssLim10.filter((x) => x.c.btc4h <= -2));
pr('#55 btc4h > -2', ssLim10.filter((x) => x.c.btc4h > -2));
pr('#55 flPct >= 25', ssLim10.filter((x) => x.c.flPct >= 25));
pr('#55 flPct < 25', ssLim10.filter((x) => x.c.flPct < 25));
pr('#55 greenBr < 20', ssLim10.filter((x) => x.c.greenBr < 20));
pr('#55 greenBr >= 20', ssLim10.filter((x) => x.c.greenBr >= 20));
pr('INV_8H_LIM_0.5ATR ALL', ssAtr05);
pr('0.5ATR z < -2', ssAtr05.filter((x) => x.c.zScore < -2));
pr('0.5ATR z in [-2, 0)', ssAtr05.filter((x) => x.c.zScore >= -2));
pr('0.5ATR btc4h <= -2', ssAtr05.filter((x) => x.c.btc4h <= -2));
pr('0.5ATR btc4h > -2', ssAtr05.filter((x) => x.c.btc4h > -2));
console.log('  DSR(M=12) #52 SS:', dsrOf(ss52.map((x) => x.net), 12));
console.log('  DSR(M=12) #55 INV_8H_LIM10:', dsrOf(ssLim10.map((x) => x.net), 12));
console.log('  DSR(M=12) INV_8H_LIM_0.5ATR:', dsrOf(ssAtr05.map((x) => x.net), 12));
console.log('  DSR(M=24) INV_8H_LIM_0.5ATR:', dsrOf(ssAtr05.map((x) => x.net), 24));
