/**
 * phase218_05_torture_inv_atr_and_sl_final.mjs — BRUTAL FILL-THROUGH TORTURE OF INV_LIM_ATR!
 *
 * Checks whether INV_8H_LIM_0.5ATR (18M 1m: PF 3.22 t=3.02 | 21-24 blind: PF 7.28 t=2.95)
 * and INV_24H_LIM_0.5ATR (21-24 blind: WR 90.3% PF 18.22 t=4.98!) are REAL or LIMIT-WICK MIRAGES!
 * Tortures:
 *  - Exact 18M 1m (130/130): 0.3/0.5/0.8/1.0 ATR x 8h & 24h, PLUS fill-through (l<=tgt*0.999),
 *    next-minute fill (fillIdx+1 open), taker 0.40%, 2x cost, and +0.5% adverse fill!
 *  - Blind 2021-2024 1h: strict fill-through (l<=tgt*0.998), NO same-bar TP, SL-first, 2x cost,
 *    and combined 2021-2026 (n=128) check!
 *  - Also explains 04_ n=46 vs 01_ n=47 on STRONG_LONG #53.
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const KDIR_BLIND = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const FDIR = path.join(CACHE, 'mega_7y/funding');
const CANDS = JSON.parse(await fs.readFile(path.join(ROOT, 'research/phase217_strong_long_short_execution_lab/r23_sl_ss_18m_cands.json'), 'utf8'));
const OUT_JSON = path.join(ROOT, 'research/phase218_isolated_sl_ss_deep_cook/r24_inv_atr_torture.json');
const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const B0 = Date.UTC(2021, 0, 1), B1 = Date.UTC(2024, 11, 31, 23, 0, 0);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const ymOf = (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const eraOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGz(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
function parseFund(arr) {
  const mp = new Map(); if (!Array.isArray(arr)) return { ts: new Float64Array(0), pref: new Float64Array(1), rates: new Float64Array(0) };
  for (const e of arr) { const t = Array.isArray(e) ? +e[0] : +e?.time, r = Array.isArray(e) ? +e[1] : +e?.rate; if (t > 0 && Number.isFinite(r)) mp.set(Math.round(t / M1) * M1, r); }
  const s = [...mp.entries()].sort((a, b) => a[0] - b[0]);
  const ts = new Float64Array(s.length), pref = new Float64Array(s.length + 1), rates = new Float64Array(s.length);
  for (let i = 0; i < s.length; i++) { ts[i] = s[i][0]; rates[i] = s[i][1]; pref[i + 1] = pref[i] + s[i][1]; }
  return { ts, pref, rates };
}
function ub(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
const fSum = (fp, s, e) => (!fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]);
const fLast = (fp, ts) => { const i = ub(fp.ts, ts) - 1; return { r: i >= 0 ? fp.rates[i] : 0, p: i >= 1 ? fp.rates[i - 1] : (i >= 0 ? fp.rates[i] : 0) }; };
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

function summ(res, eraFn) {
  if (!res.length) return { n: 0 };
  const w = res.filter((x) => x.net > 0), l = res.filter((x) => x.net <= 0);
  const gW = w.reduce((s, x) => s + x.net, 0), gL = Math.abs(l.reduce((s, x) => s + x.net, 0));
  const cSum = new Map(), days = new Map(), era = new Map();
  for (const x of res) {
    cSum.set(x.sym, (cSum.get(x.sym) || 0) + x.net);
    const d = Math.floor(x.t / DAY); let b = days.get(d); if (!b) b = days.set(d, [0, 0]).get(d); b[0] += x.net; b[1]++;
    const ek = eraFn(x); if (!era.has(ek)) era.set(ek, []); era.get(ek).push(x.net);
  }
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
    n: res.length, c: cSum.size, wr: r2((w.length / res.length) * 100), pf: gL > 0 ? r2(gW / gL) : 99,
    avg: r3(mean(res.map((x) => x.net))), t: da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null,
    eq: pf().eq, dd: pf().dd, d1: pf(new Set(rankedC.slice(0, 1))).eq, d3: pf(new Set(rankedC.slice(0, 3))).eq, ex10: pf(new Set(rankedC.slice(0, 10))).eq,
    eStr: [...era.entries()].sort().map(([k, a]) => `${k}:${r2(mean(a))}(${a.length})`).join(' '),
  };
}

function sim1m(c, bars, fp, cfg) {
  const startIdx = bars.findIndex((r) => +r[0] >= c.eTs); if (startIdx < 0) return null;
  let fillIdx = startIdx, ePx = +bars[startIdx][1];
  const pb = cfg.limAtr > 0 ? Math.min(0.08, c.atrFrac * cfg.limAtr) : (cfg.limPb || 0);
  if (pb > 0) {
    const target = ePx * (1 - pb);
    const trigger = target * (1 - (cfg.fillThru || 0)); // strict fill-through!
    const waitEnd = c.eTs + (cfg.waitH || 4) * HOUR;
    fillIdx = -1;
    for (let i = startIdx; i < bars.length && +bars[i][0] < waitEnd; i++) {
      if (+bars[i][3] <= trigger) { fillIdx = i; ePx = target; break; }
    }
    if (fillIdx < 0) return null;
    if (cfg.nextBarOpen && fillIdx + 1 < bars.length) { fillIdx += 1; ePx = +bars[fillIdx][1]; }
    if (cfg.advSlip) ePx *= (1 + cfg.advSlip);
  }
  const eTs = +bars[fillIdx][0];
  const slD = cfg.fixedSl > 0 ? cfg.fixedSl : (cfg.capSl > 0 ? Math.min(cfg.capSl, c.rawSl) : c.rawSl);
  const tp2D = cfg.fixedTp > 0 ? cfg.fixedTp : c.tp2D;
  const stopPx = ePx * (1 - slD), tp2Px = ePx * (1 + tp2D);
  const slip = cfg.slSlip ?? 0.02, endMs = eTs + cfg.maxH * HOUR;
  let lastB = bars[fillIdx];
  for (let i = fillIdx; i < bars.length && +bars[i][0] < endMs; i++) {
    const b = bars[i]; lastB = b; const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (l <= stopPx) {
      const fAcc = -fSum(fp, eTs, bt) * 100;
      const refO = i === fillIdx && pb > 0 && !cfg.nextBarOpen ? stopPx : o;
      const xp = Math.min(stopPx, refO) * (1 - slip);
      return { sym: c.sym, t: eTs, exitTs: bt + M1, era: eraOf(eTs), yr: new Date(eTs).getUTCFullYear(), qv: c.qv24, net: Math.max(-100, ((xp - ePx) / ePx) * 100 + fAcc - cfg.rtFee), rsn: 'SL' };
    }
    if (!(cfg.noSameBarTp && i === fillIdx) && h >= tp2Px) {
      const fAcc = -fSum(fp, eTs, bt) * 100;
      return { sym: c.sym, t: eTs, exitTs: bt + M1, era: eraOf(eTs), yr: new Date(eTs).getUTCFullYear(), qv: c.qv24, net: tp2D * 100 + fAcc - cfg.rtFee, rsn: 'TP2' };
    }
  }
  const fEnd = -fSum(fp, eTs, +lastB[0] + M1) * 100;
  return { sym: c.sym, t: eTs, exitTs: +lastB[0] + M1, era: eraOf(eTs), yr: new Date(eTs).getUTCFullYear(), qv: c.qv24, net: Math.max(-100, ((+lastB[4] - ePx) / ePx) * 100 + fEnd - cfg.rtFee), rsn: 'TIME' };
}

const CFGS_1M = [
  ['INV_8H_RAW',           { maxH: 8,  rtFee: 0.40 }],
  ['INV_8H_LIM10',         { maxH: 8,  limPb: 0.010, rtFee: 0.25 }],
  ['INV_8H_LIM_0.3ATR',    { maxH: 8,  limAtr: 0.3,  rtFee: 0.25 }],
  ['INV_8H_LIM_0.5ATR',    { maxH: 8,  limAtr: 0.5,  rtFee: 0.25 }],
  ['INV_8H_0.5ATR_THRU10', { maxH: 8,  limAtr: 0.5,  fillThru: 0.001, noSameBarTp: true, rtFee: 0.25 }],
  ['INV_8H_0.5ATR_ADV05',  { maxH: 8,  limAtr: 0.5,  advSlip: 0.005, noSameBarTp: true, rtFee: 0.40 }],
  ['INV_8H_0.5ATR_NEXT1M', { maxH: 8,  limAtr: 0.5,  nextBarOpen: true, rtFee: 0.40 }],
  ['INV_8H_0.5ATR_2X',     { maxH: 8,  limAtr: 0.5,  rtFee: 0.50, slSlip: 0.04 }],
  ['INV_8H_0.5ATR_CAP12',  { maxH: 8,  limAtr: 0.5,  capSl: 0.12, rtFee: 0.25 }],
  ['INV_8H_LIM_0.8ATR',    { maxH: 8,  limAtr: 0.8,  rtFee: 0.25 }],
  ['INV_8H_LIM_1.0ATR',    { maxH: 8,  limAtr: 1.0,  rtFee: 0.25 }],
  ['INV_24H_LIM_0.5ATR',   { maxH: 24, limAtr: 0.5,  rtFee: 0.25 }],
  ['INV_24H_0.5ATR_THRU',  { maxH: 24, limAtr: 0.5,  fillThru: 0.001, noSameBarTp: true, rtFee: 0.40 }],
  ['INV_24H_0.5ATR_2X',    { maxH: 24, limAtr: 0.5,  rtFee: 0.50, slSlip: 0.04 }],
  ['INV_24H_LIM_0.8ATR',   { maxH: 24, limAtr: 0.8,  rtFee: 0.25 }],
];
const res1m = Object.fromEntries(CFGS_1M.map(([k]) => [k, []]));
const bySym = new Map();
for (const c of CANDS.ss) { if (!bySym.has(c.sym)) bySym.set(c.sym, []); bySym.get(c.sym).push(c); }
for (const [sym, arr] of [...bySym.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const fp = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const yms = new Set(); for (const c of arr) { yms.add(ymOf(c.eTs)); yms.add(ymOf(c.eTs + 30 * HOUR)); }
  const bars = await loadCoin1m(sym, yms);
  for (const c of arr) for (const [nm, cfg] of CFGS_1M) { const r = sim1m(c, bars, fp, cfg); if (r) res1m[nm].push(r); }
}

// Check 04_ n=46 vs 01_ n=47 discrepancy!
let sl52h = 0, sl96h = 0; const diffSl = [];
for (const c of CANDS.sl) {
  const fp = parseFund(await readJson(path.join(FDIR, `${c.sym}.json`)));
  const y52 = new Set([ymOf(c.eTs), ymOf(c.eTs + 52 * HOUR)]);
  const y96 = new Set([ymOf(c.eTs), ymOf(c.eTs + 96 * HOUR)]);
  if ([...y52].join() !== [...y96].join()) {
    const b52 = await loadCoin1m(c.sym, y52), b96 = await loadCoin1m(c.sym, y96);
    const r52 = sim1m({ ...c, rawSl: 0.12, tp2D: 0.25 }, b52, fp, { maxH: 48, limPb: 0.015, rtFee: 0.25 });
    const r96 = sim1m({ ...c, rawSl: 0.12, tp2D: 0.25 }, b96, fp, { maxH: 48, limPb: 0.015, rtFee: 0.25 });
    if (Boolean(r52) !== Boolean(r96)) diffSl.push(`${c.sym}:${ymOf(c.eTs)}`);
  }
}

// Now Blind 2021-2024 1h strict fill-through & NO same-bar TP!
function simHStrict(kl, fp, eIdx, rawSl, tp2D, sym, qv24, atrFrac, cfg) {
  let sIdx = eIdx, ePx = +kl[sIdx]?.[1]; if (!(ePx > 0)) return null;
  const pb = cfg.limAtr > 0 ? Math.min(0.08, atrFrac * cfg.limAtr) : (cfg.limPb || 0);
  if (pb > 0) {
    const target = ePx * (1 - pb), trigger = target * (1 - (cfg.fillThru || 0));
    let fi = -1;
    for (let w = 0; w < 4; w++) { const b = kl[sIdx + w]; if (!b) break; if (+b[3] <= trigger) { fi = sIdx + w; break; } }
    if (fi < 0) return null;
    sIdx = fi; ePx = target;
    if (cfg.nextBarOpen && sIdx + 1 < kl.length) { sIdx += 1; ePx = +kl[sIdx][1]; }
    if (cfg.advSlip) ePx *= (1 + cfg.advSlip);
  }
  const eTs = +kl[sIdx][0], stopPx = ePx * (1 - rawSl), tp2Px = ePx * (1 + tp2D), slip = cfg.slSlip ?? 0.02;
  for (let f = 0; f < cfg.maxH; f++) {
    const b = kl[sIdx + f]; if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (l <= stopPx) {
      const fAcc = -fSum(fp, eTs, bt) * 100;
      const refO = f === 0 && pb > 0 && !cfg.nextBarOpen ? stopPx : o;
      const xp = Math.min(stopPx, refO) * (1 - slip);
      return { sym, t: eTs, exitTs: bt + HOUR, yr: new Date(eTs).getUTCFullYear(), era: String(new Date(eTs).getUTCFullYear()), qv: qv24, net: Math.max(-100, ((xp - ePx) / ePx) * 100 + fAcc - cfg.rtFee), rsn: 'SL' };
    }
    if (!(cfg.noSameBarTp && f === 0) && h >= tp2Px) {
      const fAcc = -fSum(fp, eTs, bt) * 100;
      return { sym, t: eTs, exitTs: bt + HOUR, yr: new Date(eTs).getUTCFullYear(), era: String(new Date(eTs).getUTCFullYear()), qv: qv24, net: tp2D * 100 + fAcc - cfg.rtFee, rsn: 'TP2' };
    }
  }
  const bEnd = kl[Math.min(kl.length - 1, sIdx + cfg.maxH - 1)];
  const fEnd = -fSum(fp, eTs, +bEnd[0] + HOUR) * 100;
  return { sym, t: eTs, exitTs: +bEnd[0] + HOUR, yr: new Date(eTs).getUTCFullYear(), era: String(new Date(eTs).getUTCFullYear()), qv: qv24, net: Math.max(-100, ((+bEnd[4] - ePx) / ePx) * 100 + fEnd - cfg.rtFee), rsn: 'TIME' };
}

const B_CFGS = [
  ['INV_8H_0.5ATR_ORIG',   { maxH: 8,  limAtr: 0.5, rtFee: 0.25 }],
  ['INV_8H_0.5ATR_THRU20', { maxH: 8,  limAtr: 0.5, fillThru: 0.002, noSameBarTp: true, rtFee: 0.40 }],
  ['INV_8H_0.5ATR_ADV05',  { maxH: 8,  limAtr: 0.5, advSlip: 0.005, noSameBarTp: true, rtFee: 0.40 }],
  ['INV_8H_0.5ATR_NEXT1H', { maxH: 8,  limAtr: 0.5, nextBarOpen: true, rtFee: 0.40 }],
  ['INV_24H_0.5ATR_ORIG',  { maxH: 24, limAtr: 0.5, rtFee: 0.25 }],
  ['INV_24H_0.5ATR_THRU20',{ maxH: 24, limAtr: 0.5, fillThru: 0.002, noSameBarTp: true, rtFee: 0.40 }],
  ['INV_24H_0.5ATR_NEXT1H',{ maxH: 24, limAtr: 0.5, nextBarOpen: true, rtFee: 0.40 }],
  ['INV_24H_0.5ATR_2X',    { maxH: 24, limAtr: 0.5, fillThru: 0.002, noSameBarTp: true, rtFee: 0.50, slSlip: 0.04 }],
];
const bRes = Object.fromEntries(B_CFGS.map(([k]) => [k, []]));
const bBtcRaw = await readJson(path.join(KDIR_BLIND, 'BTCUSDT.json')) || [];
const bBtcPx = new Map(); for (const r of bBtcRaw) bBtcPx.set(+r[0], +r[4]);
const bSyms = (await fs.readdir(KDIR_BLIND)).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();
for (const sym of bSyms) {
  const kl = await readJson(path.join(KDIR_BLIND, `${sym}.json`)); if (!Array.isArray(kl) || kl.length < 200) continue;
  const fp = parseFund(await readJson(path.join(FDIR, `${sym}.json`))); if (!fp.ts.length) continue;
  const px = new Map(), qvPref = new Float64Array(kl.length + 1);
  for (let k = 0; k < kl.length; k++) { px.set(+kl[k][0], +kl[k][4]); qvPref[k + 1] = qvPref[k] + (+kl[k][7] || (+kl[k][5] * +kl[k][4])); }
  let lastSs = -Infinity;
  for (let k = 48; k < kl.length - 30; k++) {
    const ts = +kl[k][0]; if (ts < B0 || ts > B1) continue;
    const cl = +kl[k][4], p24 = px.get(ts - DAY); if (!(cl > 0 && p24 > 0)) continue;
    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 24)];
    const chg24 = ((cl - p24) / p24) * 100;
    if (qv24 < 5e6 || Math.abs(chg24) < 8) continue;
    const { r: fr, p: pr } = fLast(fp, ts);
    const slc = new Array(49); for (let j = 0; j < 49; j++) { const b = kl[k - 48 + j]; slc[j] = { time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }; }
    const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
    const bN = bBtcPx.get(ts) || 0, b24 = bBtcPx.get(ts - DAY) || 0;
    const ev = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: slc, fundingRate: fr, fundingVelocity: fr - pr, oiUsd: 0, oiChangePct: 0,
      oiDivergenceBearish: false, topTraderLongShortRatio: 1.0, retailLongRatioPct: fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50,
      spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false, liqFlushDetected: false,
      btcRelativeStrengthPct: bN > 0 && b24 > 0 ? chg24 - ((bN - b24) / b24) * 100 : chg24, evaluatedAtMs: ts + HOUR
    });
    if (ev.state?.code !== 'STRONG_SHORT' || ts - lastSs < 24 * HOUR) continue;
    const tp = ev.tradePlan; if (!tp || !(tp.stopLoss > 0 && tp.tp2 > 0)) continue;
    lastSs = ts;
    const rawSl = Math.abs(cl - tp.stopLoss) / cl, tp2D = Math.abs(tp.tp2 - cl) / cl, atrFrac = (ev.metrics?.volRegime?.atr || cl * 0.015) / cl;
    for (const [nm, cfg] of B_CFGS) { const r = simHStrict(kl, fp, k + 1, rawSl, tp2D, sym, qv24, atrFrac, cfg); if (r) bRes[nm].push(r); }
  }
}

console.log('=== 1. FULL 18M EXACT 1m (130/130) INV_LIM_ATR FILL-THROUGH TORTURE ===');
const out = { diffSl, m1: {}, blind: {}, combined: {} };
for (const [nm] of CFGS_1M) {
  const s = summ(res1m[nm], (x) => x.era); out.m1[nm] = s;
  console.log(`  ${nm.padEnd(22)} | n=${String(s.n).padStart(2)}(${s.c}c) WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}% t=${String(s.t).padStart(5)} | $${s.eq}(DD${s.dd}%) d1=$${s.d1} d3=$${s.d3} EX10=$${s.ex10} | ${s.eStr}`);
}
console.log('\n=== 2. BLIND 2021-2024 1h STRICT FILL-THROUGH / NO SAME-BAR TP / NEXT-1H OPEN ===');
for (const [nm] of B_CFGS) {
  const s = summ(bRes[nm], (x) => x.era); out.blind[nm] = s;
  console.log(`  ${nm.padEnd(22)} | n=${String(s.n).padStart(2)}(${s.c}c) WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}% t=${String(s.t).padStart(5)} | $${s.eq}(DD${s.dd}%) d1=$${s.d1} d3=$${s.d3} EX10=$${s.ex10} | ${s.eStr}`);
}
console.log('\n=== 3. COMBINED 6-YEAR (2021-2024 blind 1h + 2025-2026 exact 1m!) ===');
for (const [label, a1, a2] of [
  ['COMB_8H_0.5ATR_ORIG',   res1m['INV_8H_LIM_0.5ATR'],    bRes['INV_8H_0.5ATR_ORIG']],
  ['COMB_8H_0.5ATR_STRICT', res1m['INV_8H_0.5ATR_THRU10'], bRes['INV_8H_0.5ATR_THRU20']],
  ['COMB_24H_0.5ATR_ORIG',  res1m['INV_24H_LIM_0.5ATR'],   bRes['INV_24H_0.5ATR_ORIG']],
  ['COMB_24H_0.5ATR_STRICT',res1m['INV_24H_0.5ATR_THRU'],  bRes['INV_24H_0.5ATR_THRU20']],
]) {
  const s = summ([...a2, ...a1], (x) => String(x.yr)); out.combined[label] = s;
  console.log(`  ${label.padEnd(22)} | n=${String(s.n).padStart(2)}(${s.c}c) WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}% t=${String(s.t).padStart(5)} | $${s.eq}(DD${s.dd}%) d1=$${s.d1} d3=$${s.d3} EX10=$${s.ex10} | ${s.eStr}`);
}
console.log('\n04_ vs 01_ SL diff coins (52h vs 96h load):', diffSl.length ? diffSl.join(', ') : 'none');
await fs.writeFile(OUT_JSON, JSON.stringify(out, null, 2) + '\n');
console.log('Saved', OUT_JSON);
