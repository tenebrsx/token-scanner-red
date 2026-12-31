/**
 * phase218_01_full_18m_1m_parity_and_plateau.mjs — FULL 18M (c1/c2/c3 FIXED!) EXACT 1m TORTURE & PLATEAU!
 *
 * Fixes Phase 217's miss1m=69 bug (token_scanner_90d_oos/chunks_1m & token_scanner_90d/chunks_v2 use c1/c2/c3!).
 * Runs ALL 50 STRONG_LONG + 80 STRONG_SHORT signals across ALL 18 MONTHS (2025-07 -> 2026-12) on EXACT 1m bars!
 * Tests:
 *   - Fixed pullback limit plateau (0%..3.0%) x wait (2h/4h/8h)
 *   - Dynamic ATR-scaled limit (-0.5/-1.0/-1.5 ATR)
 *   - SL/TP & Hold plateau (8/16, 10/20, 12/25, 15/30, SL12 time-only, 24h/36h/48h/72h/96h)
 *   - 2x cost, EX-TOP-10, drop1/3/5, H2_25 / H1_26 / H2_26, 5,000-draw paired bootstrap vs BASE_8H_BE!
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
await fs.mkdir(OUT_DIR, { recursive: true });
const OUT_JSON = path.join(OUT_DIR, 'r24_full_18m_1m_plateau.json');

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

// Fixed loader covering H2_25 (YYYY-MM), H1_26 (YYYY-MM), AND H2_26 (c1/c2/c3)!
async function loadCoin1mForYms(sym, yms) {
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
  if (cfg.minFrBps !== undefined && !(c.frBps > cfg.minFrBps)) return null;
  const isL = cfg.invert ? c.dir < 0 : c.dir > 0;
  const startIdx = bars.findIndex((r) => +r[0] >= c.eTs);
  if (startIdx < 0) return null;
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
  let slD = cfg.fixedSl > 0 ? cfg.fixedSl : c.rawSl;
  if (cfg.capSl > 0 && slD > cfg.capSl) slD = cfg.capSl;
  const tp1D = cfg.fixedTp > 0 ? cfg.fixedTp * 0.5 : c.tp1D;
  const tp2D = cfg.noTp ? 0 : (cfg.fixedTp > 0 ? cfg.fixedTp : c.tp2D);
  let stopPx = isL ? ePx * (1 - slD) : ePx * (1 + slD);
  const tp1Px = isL ? ePx * (1 + tp1D) : ePx * (1 - tp1D);
  const tp2Px = tp2D > 0 ? (isL ? ePx * (1 + tp2D) : ePx * (1 - tp2D)) : 0;
  const endMs = eTs + cfg.maxH * HOUR;
  let tp1Hit = false, lastB = bars[fillIdx];
  for (let i = fillIdx; i < bars.length && +bars[i][0] < endMs; i++) {
    const b = bars[i]; lastB = b;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const refO = i === fillIdx && pb > 0 ? stopPx : o;
      const xp = (isL ? Math.min(stopPx, refO) : Math.max(stopPx, refO)) * (isL ? (1 - cfg.slSlip) : (1 + cfg.slSlip));
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      const dir = tp1Hit && cfg.useBe ? 0.5 * (tp1D * 100) + 0.5 * remR : remR;
      return { sym: c.sym, id: c.id, t: eTs, exitTs: bt + M1, era: eraOf(eTs), qv: c.qv24, net: Math.max(-100, dir + fAcc - cfg.rtFee), dir, fund: fAcc, rsn: tp1Hit ? 'BE' : 'SL' };
    }
    if (tp2Px > 0 && (isL ? h >= tp2Px : l <= tp2Px)) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const dir = tp1Hit && cfg.useBe ? 0.5 * (tp1D * 100) + 0.5 * (tp2D * 100) : tp2D * 100;
      return { sym: c.sym, id: c.id, t: eTs, exitTs: bt + M1, era: eraOf(eTs), qv: c.qv24, net: dir + fAcc - cfg.rtFee, dir, fund: fAcc, rsn: 'TP2' };
    }
    if (cfg.useBe && !tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; stopPx = ePx; }
  }
  const fEnd = (isL ? -1 : 1) * fSum(fp, eTs, +lastB[0] + M1) * 100;
  const remR = ((isL ? (+lastB[4] - ePx) : (ePx - +lastB[4])) / ePx) * 100;
  const dir = tp1Hit && cfg.useBe ? 0.5 * (tp1D * 100) + 0.5 * remR : remR;
  return { sym: c.sym, id: c.id, t: eTs, exitTs: +lastB[0] + M1, era: eraOf(eTs), qv: c.qv24, net: Math.max(-100, dir + fEnd - cfg.rtFee), dir, fund: fEnd, rsn: 'TIME' };
}

const SL_CFGS = [
  ['BASE_8H_BE (#52)',      { maxH: 8,  useBe: true,  rtFee: 0.40, slSlip: 0.02 }],
  ['48H_NOBE_RAW',          { maxH: 48, useBe: false, rtFee: 0.40, slSlip: 0.02 }],
  ['48H_LIM05 (.25)',       { maxH: 48, useBe: false, limPb: 0.005, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM10 (.25)',       { maxH: 48, useBe: false, limPb: 0.010, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15 (.25)',       { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15 (.40 taker)', { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, rtFee: 0.40, slSlip: 0.02 }],
  ['48H_LIM20 (.25)',       { maxH: 48, useBe: false, limPb: 0.020, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM25 (.25)',       { maxH: 48, useBe: false, limPb: 0.025, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM30 (.25)',       { maxH: 48, useBe: false, limPb: 0.030, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM_0.5ATR',        { maxH: 48, useBe: false, limAtr: 0.5,  limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM_1.0ATR',        { maxH: 48, useBe: false, limAtr: 1.0,  limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM_1.5ATR',        { maxH: 48, useBe: false, limAtr: 1.5,  limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15_W2H',         { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 2, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15_W8H',         { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 8, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15_SL8TP16',     { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.08, fixedTp: 0.16, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15_SL10TP20',    { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.10, fixedTp: 0.20, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15_SL12TP25(#53)',{ maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15_SL15TP30',    { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.15, fixedTp: 0.30, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15_SL12_NOTP',   { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.12, noTp: true, rtFee: 0.25, slSlip: 0.02 }],
  ['72H_LIM15_SL12TP25',    { maxH: 72, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25, slSlip: 0.02 }],
  ['96H_LIM15_SL12TP25',    { maxH: 96, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_#53_FR>-2 (#54)',   { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25, slSlip: 0.02, minFrBps: -2 }],
  ['48H_#53_2X_COST',       { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.50, slSlip: 0.04 }],
  ['48H_#54_2X_COST',       { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.50, slSlip: 0.04, minFrBps: -2 }],
];
const SS_CFGS = [
  ['BASE_8H_BE (#52)',      { maxH: 8,  useBe: true,  rtFee: 0.40, slSlip: 0.02 }],
  ['48H_SLCAP12',           { maxH: 48, useBe: false, capSl: 0.12, rtFee: 0.40, slSlip: 0.02 }],
  ['INV_8H_RAW',            { maxH: 8,  useBe: false, invert: true, rtFee: 0.40, slSlip: 0.02 }],
  ['INV_8H_LIM05 (.25)',    { maxH: 8,  useBe: false, invert: true, limPb: 0.005, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['INV_8H_LIM10 (#55)',    { maxH: 8,  useBe: false, invert: true, limPb: 0.010, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['INV_8H_LIM10 (.40)',    { maxH: 8,  useBe: false, invert: true, limPb: 0.010, limWaitH: 4, rtFee: 0.40, slSlip: 0.02 }],
  ['INV_8H_LIM15 (.25)',    { maxH: 8,  useBe: false, invert: true, limPb: 0.015, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['INV_8H_LIM_0.5ATR',     { maxH: 8,  useBe: false, invert: true, limAtr: 0.5,  limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['INV_24H_RAW',           { maxH: 24, useBe: false, invert: true, rtFee: 0.40, slSlip: 0.02 }],
  ['INV_24H_LIM10 (.25)',   { maxH: 24, useBe: false, invert: true, limPb: 0.010, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['INV_48H_RAW',           { maxH: 48, useBe: false, invert: true, rtFee: 0.40, slSlip: 0.02 }],
  ['INV_8H_LIM10_2X',       { maxH: 8,  useBe: false, invert: true, limPb: 0.010, limWaitH: 4, rtFee: 0.50, slSlip: 0.04 }],
];

const slRows = Object.fromEntries(SL_CFGS.map(([k]) => [k, []]));
const ssRows = Object.fromEntries(SS_CFGS.map(([k]) => [k, []]));
const bySym = new Map();
for (const c of CANDS.sl) { if (!bySym.has(c.sym)) bySym.set(c.sym, { sl: [], ss: [] }); bySym.get(c.sym).sl.push({ ...c, id: `SL_${c.sym}_${c.eTs}` }); }
for (const c of CANDS.ss) { if (!bySym.has(c.sym)) bySym.set(c.sym, { sl: [], ss: [] }); bySym.get(c.sym).ss.push({ ...c, id: `SS_${c.sym}_${c.eTs}` }); }

let hit1m = 0, miss1m = 0; const missed = [];
for (const [sym, grp] of [...bySym.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const fp = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const yms = new Set();
  for (const c of [...grp.sl, ...grp.ss]) { yms.add(ymOf(c.eTs)); yms.add(ymOf(c.eTs + 96 * HOUR)); }
  const bars = await loadCoin1mForYms(sym, yms);
  for (const c of grp.sl) {
    if (!bars.length || bars.findIndex((r) => +r[0] >= c.eTs) < 0) { miss1m++; missed.push(`SL:${sym}:${ymOf(c.eTs)}`); continue; }
    hit1m++; for (const [k, cfg] of SL_CFGS) { const r = sim1m(c, bars, fp, cfg); if (r) slRows[k].push(r); }
  }
  for (const c of grp.ss) {
    if (!bars.length || bars.findIndex((r) => +r[0] >= c.eTs) < 0) { miss1m++; missed.push(`SS:${sym}:${ymOf(c.eTs)}`); continue; }
    hit1m++; for (const [k, cfg] of SS_CFGS) { const r = sim1m(c, bars, fp, cfg); if (r) ssRows[k].push(r); }
  }
}
if (missed.length) console.log('MISSED:', missed.join(', '));

let rng = 2182026; const rand = () => { rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5; return (rng >>> 0) / 4294967296; };
function pairedBoot(rows, baseRows) {
  const bMap = new Map(baseRows.map((x) => [x.id, x.net]));
  const diffs = rows.map((x) => x.net - (bMap.get(x.id) ?? 0));
  if (diffs.length < 5) return null;
  let w = 0; for (let b = 0; b < 5000; b++) { let s = 0; for (let i = 0; i < diffs.length; i++) s += diffs[(rand() * diffs.length) | 0]; if (s > 0) w++; }
  return r2((w / 5000) * 100);
}
function summ(res, baseRes) {
  if (!res.length) return { n: 0 };
  const w = res.filter((x) => x.net > 0), l = res.filter((x) => x.net <= 0);
  const gW = w.reduce((s, x) => s + x.net, 0), gL = Math.abs(l.reduce((s, x) => s + x.net, 0));
  const cSum = new Map(), days = new Map(), era = { H2_25: [], H1_26: [], H2_26: [] };
  for (const x of res) { cSum.set(x.sym, (cSum.get(x.sym) || 0) + x.net); const d = Math.floor(x.t / DAY); let b = days.get(d); if (!b) b = days.set(d, [0, 0]).get(d); b[0] += x.net; b[1]++; era[x.era].push(x.net); }
  const da = [...days.values()].map(([s, c]) => s / c);
  const rankedC = [...cSum.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  const pf = (drop = new Set()) => {
    const ord = res.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t || b.qv - a.qv || a.sym.localeCompare(b.sym));
    let eq = 1000, peak = 1000, dd = 0; const open = [];
    for (const tr of ord) { open.sort((a, b) => a.exitTs - b.exitTs); while (open.length && open[0].exitTs <= tr.t) { const c = open.shift(); eq += eq * 0.10 * (c.net / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); } if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue; open.push(tr); }
    while (open.length) { const c = open.shift(); eq += eq * 0.10 * (c.net / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); }
    return { eq: r2(eq), dd: r2(dd) };
  };
  return {
    n: res.length, wr: r2((w.length / res.length) * 100), pf: gL > 0 ? r2(gW / gL) : 99,
    avg: r3(mean(res.map((x) => x.net))), dayT: da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null,
    eq: pf().eq, dd: pf().dd, d1: pf(new Set(rankedC.slice(0, 1))).eq, d3: pf(new Set(rankedC.slice(0, 3))).eq, ex10: pf(new Set(rankedC.slice(0, 10))).eq,
    bootVsBase: baseRes ? pairedBoot(res, baseRes) : null,
    eras: [era.H2_25.length ? r2(mean(era.H2_25)) : null, era.H1_26.length ? r2(mean(era.H1_26)) : null, era.H2_26.length ? r2(mean(era.H2_26)) : null],
  };
}

console.log(`=== FULL 18M EXACT 1-MINUTE PARITY (c1/c2/c3 FIXED!) | hit1m=${hit1m} miss1m=${miss1m} ===`);
const out = { hit1m, miss1m, STRONG_LONG: {}, STRONG_SHORT: {} };
console.log('\n--- STRONG_LONG (FULL 18M EXACT 1m) ---');
for (const [k] of SL_CFGS) {
  const s = summ(slRows[k], k === 'BASE_8H_BE (#52)' ? null : slRows['BASE_8H_BE (#52)']); out.STRONG_LONG[k] = s;
  console.log(`  ${k.padEnd(25)} | n=${String(s.n).padStart(2)} WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}% t=${String(s.dayT).padStart(5)} P>B=${String(s.bootVsBase ?? '—').padStart(5)}% | $${s.eq}(DD${s.dd}%) d1=$${s.d1} d3=$${s.d3} EX10=$${s.ex10} | ${s.eras.join('/')}`);
}
console.log('\n--- STRONG_SHORT (FULL 18M EXACT 1m) ---');
for (const [k] of SS_CFGS) {
  const s = summ(ssRows[k], k === 'BASE_8H_BE (#52)' ? null : ssRows['BASE_8H_BE (#52)']); out.STRONG_SHORT[k] = s;
  console.log(`  ${k.padEnd(25)} | n=${String(s.n).padStart(2)} WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}% t=${String(s.dayT).padStart(5)} P>B=${String(s.bootVsBase ?? '—').padStart(5)}% | $${s.eq}(DD${s.dd}%) d1=$${s.d1} d3=$${s.d3} EX10=$${s.ex10} | ${s.eras.join('/')}`);
}
await fs.writeFile(OUT_JSON, JSON.stringify(out, null, 2) + '\n');
console.log(`Saved ${OUT_JSON}`);
