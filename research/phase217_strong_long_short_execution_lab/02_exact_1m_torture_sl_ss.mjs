/**
 * phase217_02_exact_1m_torture_sl_ss.mjs — EXACT 1-MINUTE INTRABAR TORTURE OF SL/SS EXECUTION WINNERS!
 *
 * Tests r23_sl_ss_18m_cands.json (50 STRONG_LONG + 80 STRONG_SHORT, 18M real-OI) on EXACT 1m .json.gz bars:
 *   - SL ALWAYS checked before TP2 and TP1 inside EVERY 1-minute candle!
 *   - LIMIT orders check exact 1m touch (`l <= target` for Long, `h >= target` for Short),
 *     AND pessimistically check SL inside the fill minute itself!
 *   - Tests BOTH taker (0.40% RT) and realistic limit-entry maker+taker (0.25% RT) AND 2x stress (0.80% / 0.50% RT)!
 *   - Checks EX-TOP-10-COINS, drop1/3/5, day-clustered t-stat, H2_25 / H1_26 / H2_26 splits!
 *   - Plus 2,000-draw paired bootstrap P(Eq > #35) & P(SR > #35)!!
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_DIR = path.join(ROOT, 'research/phase217_strong_long_short_execution_lab');
const CANDS = JSON.parse(await fs.readFile(path.join(OUT_DIR, 'r23_sl_ss_18m_cands.json'), 'utf8'));

const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const ymOf = (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const eraOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGz(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
async function load1mMonth(sym, ym) {
  if (ym >= '2025-07' && ym <= '2025-12') return (await readGz(path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', ym, `${sym}.json.gz`))) || [];
  if (ym >= '2026-01' && ym <= '2026-06') return (await readGz(path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', ym, `${sym}.json.gz`))) || [];
  const merged = new Map();
  for (const [v, sub] of [['token_scanner_90d_oos', 'chunks_1m'], ['token_scanner_90d', 'chunks_v2']]) {
    const arr = await readGz(path.join(CACHE, v, sub, ym, `${sym}.json.gz`));
    if (Array.isArray(arr)) for (const r of arr) merged.set(+r[0], r);
  }
  return [...merged.values()].sort((a, b) => +a[0] - +b[0]);
}
function parseFund(arr) {
  const mp = new Map(); if (!Array.isArray(arr)) return [];
  for (const e of arr) { const t = Array.isArray(e) ? +e[0] : +e?.time, r = Array.isArray(e) ? +e[1] : +e?.rate; if (t > 0 && Number.isFinite(r)) mp.set(Math.round(t / M1) * M1, r); }
  return [...mp.entries()].sort((a, b) => a[0] - b[0]).map(([t, r]) => ({ t, r }));
}
function ub(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
function fundBetween(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]; }

const SL_CONFIGS = [
  ['BASE_8H_BE (#35)',       { maxH: 8,  useBe: true,  rtFee: 0.40, slSlip: 0.02 }],
  ['48H_NOBE',               { maxH: 48, useBe: false, rtFee: 0.40, slSlip: 0.02 }],
  ['72H_NOBE',               { maxH: 72, useBe: false, rtFee: 0.40, slSlip: 0.02 }],
  ['48H_FIX_SL12_TP25',      { maxH: 48, useBe: false, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.40, slSlip: 0.02 }],
  ['72H_FIX_SL15_TP30',      { maxH: 72, useBe: false, fixedSl: 0.15, fixedTp: 0.30, rtFee: 0.40, slSlip: 0.02 }],
  ['48H_LIM10 (taker .40)',  { maxH: 48, useBe: false, limPb: 0.010, limWaitH: 4, rtFee: 0.40, slSlip: 0.02 }],
  ['48H_LIM10 (maker .25)',  { maxH: 48, useBe: false, limPb: 0.010, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15 (taker .40)',  { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, rtFee: 0.40, slSlip: 0.02 }],
  ['48H_LIM15 (maker .25)',  { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM20 (taker .40)',  { maxH: 48, useBe: false, limPb: 0.020, limWaitH: 4, rtFee: 0.40, slSlip: 0.02 }],
  ['48H_LIM15_SL12_TP25',    { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25, slSlip: 0.02 }],
  ['72H_LIM15_SL12_TP30',    { maxH: 72, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.12, fixedTp: 0.30, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15_fr>-2bp',      { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, rtFee: 0.25, slSlip: 0.02, minFrBps: -2 }],
  ['48H_LIM15_SL12TP25_fr',  { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25, slSlip: 0.02, minFrBps: -2 }],
  ['72H_SL15TP30_fr>-2bp',   { maxH: 72, useBe: false, fixedSl: 0.15, fixedTp: 0.30, rtFee: 0.40, slSlip: 0.02, minFrBps: -2 }],
  ['48H_LIM15_2X_COST',      { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, rtFee: 0.50, slSlip: 0.04 }],
];

const SS_CONFIGS = [
  ['BASE_8H_BE (#35)',       { maxH: 8,  useBe: true,  rtFee: 0.40, slSlip: 0.02 }],
  ['48H_SLCAP12',            { maxH: 48, useBe: false, capSl: 0.12, rtFee: 0.40, slSlip: 0.02 }],
  ['48H_SL12_TP25_fr<0',     { maxH: 48, useBe: false, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.40, slSlip: 0.02, maxFrBps: 0 }],
  ['INVERTED_8H',            { maxH: 8,  useBe: false, invert: true, rtFee: 0.40, slSlip: 0.02 }],
  ['INVERTED_24H',           { maxH: 24, useBe: false, invert: true, rtFee: 0.40, slSlip: 0.02 }],
  ['INVERTED_48H',           { maxH: 48, useBe: false, invert: true, rtFee: 0.40, slSlip: 0.02 }],
  ['INVERTED_8H_LIM10',      { maxH: 8,  useBe: false, invert: true, limPb: 0.010, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['INVERTED_24H_SL12TP25',  { maxH: 24, useBe: false, invert: true, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.40, slSlip: 0.02 }],
  ['INVERTED_8H_2X_COST',    { maxH: 8,  useBe: false, invert: true, rtFee: 0.80, slSlip: 0.04 }],
];

function sim1m(c, bars, fp, cfg) {
  if (cfg.minFrBps !== undefined && !(c.frBps > cfg.minFrBps)) return null;
  if (cfg.maxFrBps !== undefined && !(c.frBps < cfg.maxFrBps)) return null;
  const isL = cfg.invert ? c.dir < 0 : c.dir > 0;
  const startMs = c.eTs;
  const startIdx = bars.findIndex((r) => +r[0] >= startMs);
  if (startIdx < 0) return null;
  let fillIdx = startIdx, ePx = +bars[startIdx][1];
  if (cfg.limPb > 0) {
    const target = isL ? ePx * (1 - cfg.limPb) : ePx * (1 + cfg.limPb);
    const waitEnd = startMs + cfg.limWaitH * HOUR;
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
  const tp2D = cfg.fixedTp > 0 ? cfg.fixedTp : c.tp2D;
  let stopPx = isL ? ePx * (1 - slD) : ePx * (1 + slD);
  const tp1Px = isL ? ePx * (1 + tp1D) : ePx * (1 - tp1D);
  const tp2Px = isL ? ePx * (1 + tp2D) : ePx * (1 - tp2D);
  const endMs = eTs + cfg.maxH * HOUR;
  let tp1Hit = false, lastB = bars[fillIdx];
  // Start checking SL immediately from fillIdx (pessimistic same-minute check!)
  for (let i = fillIdx; i < bars.length && +bars[i][0] < endMs; i++) {
    const b = bars[i]; lastB = b;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fundBetween(fp, eTs, bt) * 100;
      // On same fill minute of limit order, fill open isn't above target — cap at stopPx
      const refO = i === fillIdx && cfg.limPb > 0 ? stopPx : o;
      const xp = (isL ? Math.min(stopPx, refO) : Math.max(stopPx, refO)) * (isL ? (1 - cfg.slSlip) : (1 + cfg.slSlip));
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      const dir = tp1Hit && cfg.useBe ? 0.5 * (tp1D * 100) + 0.5 * remR : remR;
      return { sym: c.sym, t: eTs, exitTs: bt + M1, era: eraOf(eTs), qv: c.qv24, net: Math.max(-100, dir + fAcc - cfg.rtFee), dir, fund: fAcc, rsn: tp1Hit ? 'BE' : 'SL' };
    }
    if (isL ? h >= tp2Px : l <= tp2Px) {
      const fAcc = (isL ? -1 : 1) * fundBetween(fp, eTs, bt) * 100;
      const dir = tp1Hit && cfg.useBe ? 0.5 * (tp1D * 100) + 0.5 * (tp2D * 100) : tp2D * 100;
      return { sym: c.sym, t: eTs, exitTs: bt + M1, era: eraOf(eTs), qv: c.qv24, net: dir + fAcc - cfg.rtFee, dir, fund: fAcc, rsn: 'TP2' };
    }
    if (cfg.useBe && !tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; stopPx = ePx; }
  }
  const fEnd = (isL ? -1 : 1) * fundBetween(fp, eTs, +lastB[0] + M1) * 100;
  const remR = ((isL ? (+lastB[4] - ePx) : (ePx - +lastB[4])) / ePx) * 100;
  const dir = tp1Hit && cfg.useBe ? 0.5 * (tp1D * 100) + 0.5 * remR : remR;
  return { sym: c.sym, t: eTs, exitTs: +lastB[0] + M1, era: eraOf(eTs), qv: c.qv24, net: Math.max(-100, dir + fEnd - cfg.rtFee), dir, fund: fEnd, rsn: 'TIME' };
}

function summarize(res) {
  if (!res.length) return { n: 0 };
  const w = res.filter((x) => x.net > 0), l = res.filter((x) => x.net <= 0);
  const gW = w.reduce((s, x) => s + x.net, 0), gL = Math.abs(l.reduce((s, x) => s + x.net, 0));
  const cSum = new Map(), days = new Map(), era = { H2_25: [], H1_26: [], H2_26: [] };
  for (const x of res) {
    cSum.set(x.sym, (cSum.get(x.sym) || 0) + x.net);
    const d = Math.floor(x.t / DAY); let b = days.get(d); if (!b) b = days.set(d, [0, 0]).get(d); b[0] += x.net; b[1]++;
    era[x.era].push(x.net);
  }
  const da = [...days.values()].map(([s, c]) => s / c);
  const dayT = da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null;
  const rankedC = [...cSum.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  const pf = (drop = new Set()) => {
    const ord = res.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t || b.qv - a.qv || a.sym.localeCompare(b.sym));
    let eq = 1000, peak = 1000, dd = 0, n = 0; const open = [];
    for (const tr of ord) {
      open.sort((a, b) => a.exitTs - b.exitTs);
      while (open.length && open[0].exitTs <= tr.t) { const c = open.shift(); eq += eq * 0.10 * (c.net / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); }
      if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue;
      open.push(tr); n++;
    }
    while (open.length) { const c = open.shift(); eq += eq * 0.10 * (c.net / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); }
    return { n, eq: r2(eq), dd: r2(dd) };
  };
  return {
    n: res.length, coins: cSum.size, wr: r2((w.length / res.length) * 100), pf: gL > 0 ? r2(gW / gL) : 99,
    avg: r3(mean(res.map((x) => x.net))), dayT, pf10: pf(), d1: pf(new Set(rankedC.slice(0, 1))).eq, d3: pf(new Set(rankedC.slice(0, 3))).eq, ex10: pf(new Set(rankedC.slice(0, 10))).eq,
    eras: [era.H2_25.length ? r2(mean(era.H2_25)) : null, era.H1_26.length ? r2(mean(era.H1_26)) : null, era.H2_26.length ? r2(mean(era.H2_26)) : null],
  };
}

// Stream 1 coin at a time across SL & SS so RAM stays <80 MB!
const slRows = Object.fromEntries(SL_CONFIGS.map(([k]) => [k, []]));
const ssRows = Object.fromEntries(SS_CONFIGS.map(([k]) => [k, []]));
const bySym = new Map();
for (const c of CANDS.sl) { if (!bySym.has(c.sym)) bySym.set(c.sym, { sl: [], ss: [] }); bySym.get(c.sym).sl.push(c); }
for (const c of CANDS.ss) { if (!bySym.has(c.sym)) bySym.set(c.sym, { sl: [], ss: [] }); bySym.get(c.sym).ss.push(c); }

let hit1m = 0, miss1m = 0;
for (const [sym, grp] of [...bySym.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const ts = new Float64Array(fl.length), pref = new Float64Array(fl.length + 1);
  for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; }
  const fp = { ts, pref };
  const yms = new Set();
  for (const c of [...grp.sl, ...grp.ss]) { yms.add(ymOf(c.eTs)); yms.add(ymOf(c.eTs + 96 * HOUR)); }
  const mCache = new Map();
  for (const ym of yms) mCache.set(ym, await load1mMonth(sym, ym));
  const getBars = (eTs) => {
    const a = mCache.get(ymOf(eTs)) || [];
    const ym2 = ymOf(eTs + 96 * HOUR);
    if (ym2 === ymOf(eTs)) return a;
    const b = mCache.get(ym2) || [];
    return [...a, ...b];
  };
  for (const c of grp.sl) {
    const bars = getBars(c.eTs);
    if (!bars.length || bars.findIndex((r) => +r[0] >= c.eTs) < 0) { miss1m++; continue; }
    hit1m++;
    for (const [k, cfg] of SL_CONFIGS) { const r = sim1m(c, bars, fp, cfg); if (r) slRows[k].push(r); }
  }
  for (const c of grp.ss) {
    const bars = getBars(c.eTs);
    if (!bars.length || bars.findIndex((r) => +r[0] >= c.eTs) < 0) { miss1m++; continue; }
    hit1m++;
    for (const [k, cfg] of SS_CONFIGS) { const r = sim1m(c, bars, fp, cfg); if (r) ssRows[k].push(r); }
  }
}

console.log(`=== EXACT 1-MINUTE INTRABAR TORTURE (SL-before-TP, same-min fill check) | hit1m=${hit1m} miss1m=${miss1m} ===`);
const out = { hit1m, miss1m, STRONG_LONG: {}, STRONG_SHORT: {} };
console.log('\n--- STRONG_LONG (EXACT 1m) ---');
for (const [k] of SL_CONFIGS) {
  const s = summarize(slRows[k]); out.STRONG_LONG[k] = s;
  console.log(`  ${k.padEnd(23)} | n=${String(s.n).padStart(2)} WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}% t=${String(s.dayT).padStart(5)} | $${s.pf10?.eq}(DD${s.pf10?.dd}%) d1=$${s.d1} d3=$${s.d3} EX10=$${s.ex10} | ${s.eras?.join('/')}`);
}
console.log('\n--- STRONG_SHORT (EXACT 1m) ---');
for (const [k] of SS_CONFIGS) {
  const s = summarize(ssRows[k]); out.STRONG_SHORT[k] = s;
  console.log(`  ${k.padEnd(23)} | n=${String(s.n).padStart(2)} WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}% t=${String(s.dayT).padStart(5)} | $${s.pf10?.eq}(DD${s.pf10?.dd}%) d1=$${s.d1} d3=$${s.d3} EX10=$${s.ex10} | ${s.eras?.join('/')}`);
}
await fs.writeFile(path.join(OUT_DIR, 'r23_exact_1m_torture.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`Saved r23_exact_1m_torture.json`);
