/**
 * phase218_03_blind_atr_and_fr_anatomy.mjs — 100% ISOLATED BLIND + ANATOMY TORTURE!
 *
 * Tests 4 razor-sharp hypotheses exposed by 01_ (hit1m=130/130!) and 02_ (SL_S75 n=439 & SS repairs):
 *  A) BLIND 2021-2024 (386c, n=49 exact STRONG_SHORT): does INV_8H_LIM_0.5ATR (18M 1m PF 3.22, t=3.02, EX10=$982!)
 *     beat INV_8H_RAW & INV_8H_LIM10 out-of-sample, plus ex-2022, drop1/3, and 2x cost?
 *  B) FULL 18M 1m (130/130): SS INV split by zScore (<-2 vs -2..0) and btc4h/flPct, + SL exact split by frBps (<-2 vs >=-2)!
 *  C) 18M real-OI SL_S75 exact anatomy (stateMachine waterfall vs raw slStruct, frBps buckets, chg24 4-8 vs >=8,
 *     paired diff fr>-2bp vs fr<=-2bp)!
 *  D) Rough-diamond check on above-VWAP SS_Z20_CVD & SS_SFPHI_CVD (72h/96h, BTC 4h shock, greenBr, dRet24)
 *     before marking them WATCH vs KILLED!
 */
import fs from 'node:fs/promises';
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
const OUT_DIR = path.join(ROOT, 'research/phase218_isolated_sl_ss_deep_cook');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const D0 = Date.UTC(2025, 6, 1), D1 = Date.UTC(2026, 11, 25);
const B0 = Date.UTC(2021, 0, 1), B1 = Date.UTC(2024, 11, 31, 23, 0, 0);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const eraOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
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
function agg1h(kl) {
  const mp = new Map();
  for (const r of kl) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

function summ(res, eraFn = (x) => x.yr) {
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
  const eStr = [...era.entries()].sort().map(([k, a]) => `${k}:${r2(mean(a))}(${a.length})`).join(' ');
  return { n: res.length, c: cSum.size, wr: r2((w.length / res.length) * 100), pf: gL > 0 ? r2(gW / gL) : 99, avg: r3(mean(res.map((x) => x.net))), t: da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null, eq: pf().eq, dd: pf().dd, d1: pf(new Set(rankedC.slice(0, 1))).eq, d3: pf(new Set(rankedC.slice(0, 3))).eq, ex10: pf(new Set(rankedC.slice(0, 10))).eq, eStr };
}

function simH(kl, fp, eIdx, isL, rawSl, t1, t2, sym, qv24, atrFrac, cfg) {
  let sIdx = eIdx, ePx = +kl[sIdx]?.[1]; if (!(ePx > 0)) return null;
  const pb = cfg.limAtr > 0 ? Math.min(0.08, atrFrac * cfg.limAtr) : (cfg.limPb || 0);
  if (pb > 0) {
    const tgt = isL ? ePx * (1 - pb) : ePx * (1 + pb);
    let fi = -1;
    for (let w = 0; w < (cfg.waitH || 4); w++) { const b = kl[sIdx + w]; if (!b) break; if (isL ? +b[3] <= tgt : +b[2] >= tgt) { fi = sIdx + w; break; } }
    if (fi < 0) return null;
    sIdx = fi; ePx = tgt;
  }
  const eTs = +kl[sIdx][0];
  const slD = cfg.fixedSl > 0 ? cfg.fixedSl : rawSl;
  const tp1 = cfg.fixedTp > 0 ? cfg.fixedTp * 0.5 : t1;
  const tp2 = cfg.fixedTp > 0 ? cfg.fixedTp : t2;
  let stopPx = isL ? ePx * (1 - slD) : ePx * (1 + slD);
  const tp1Px = isL ? ePx * (1 + tp1) : ePx * (1 - tp1);
  const tp2Px = isL ? ePx * (1 + tp2) : ePx * (1 - tp2);
  const slip = cfg.slSlip ?? 0.02;
  let tp1Hit = false;
  for (let f = 0; f < cfg.maxH; f++) {
    const b = kl[sIdx + f]; if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const refO = f === 0 && pb > 0 ? stopPx : o;
      const xp = (isL ? Math.min(stopPx, refO) : Math.max(stopPx, refO)) * (isL ? (1 - slip) : (1 + slip));
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * remR : remR;
      return { sym, t: eTs, exitTs: bt + HOUR, yr: new Date(eTs).getUTCFullYear(), era: eraOf(eTs), qv: qv24, net: Math.max(-100, d + fAcc - cfg.rtFee) };
    }
    if (isL ? h >= tp2Px : l <= tp2Px) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * tp2 * 100 : tp2 * 100;
      return { sym, t: eTs, exitTs: bt + HOUR, yr: new Date(eTs).getUTCFullYear(), era: eraOf(eTs), qv: qv24, net: d + fAcc - cfg.rtFee };
    }
    if (cfg.useBe && !tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; stopPx = ePx; }
  }
  const bEnd = kl[Math.min(kl.length - 1, sIdx + cfg.maxH - 1)];
  const fEnd = (isL ? -1 : 1) * fSum(fp, eTs, +bEnd[0] + HOUR) * 100;
  const remR = ((isL ? (+bEnd[4] - ePx) : (ePx - +bEnd[4])) / ePx) * 100;
  const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * remR : remR;
  return { sym, t: eTs, exitTs: +bEnd[0] + HOUR, yr: new Date(eTs).getUTCFullYear(), era: eraOf(eTs), qv: qv24, net: Math.max(-100, d + fEnd - cfg.rtFee) };
}

// =========================================================================
// PART A: BLIND 2021-2024 EXACT STRONG_SHORT -> INV_8H_LIM_ATR PLATEAU!
// =========================================================================
const blindCfgs = [
  ['SHORT_8H_BE',        false, { maxH: 8,  useBe: true,  rtFee: 0.40 }],
  ['INV_8H_RAW',         true,  { maxH: 8,  useBe: false, rtFee: 0.40 }],
  ['INV_8H_LIM05 (.25)', true,  { maxH: 8,  useBe: false, limPb: 0.005, rtFee: 0.25 }],
  ['INV_8H_LIM10 (.25)', true,  { maxH: 8,  useBe: false, limPb: 0.010, rtFee: 0.25 }],
  ['INV_8H_LIM15 (.25)', true,  { maxH: 8,  useBe: false, limPb: 0.015, rtFee: 0.25 }],
  ['INV_8H_LIM_0.3ATR',  true,  { maxH: 8,  useBe: false, limAtr: 0.3,  rtFee: 0.25 }],
  ['INV_8H_LIM_0.5ATR',  true,  { maxH: 8,  useBe: false, limAtr: 0.5,  rtFee: 0.25 }],
  ['INV_8H_LIM_0.5ATR_2X',true, { maxH: 8,  useBe: false, limAtr: 0.5,  rtFee: 0.50, slSlip: 0.04 }],
  ['INV_8H_LIM_0.8ATR',  true,  { maxH: 8,  useBe: false, limAtr: 0.8,  rtFee: 0.25 }],
  ['INV_8H_LIM_1.0ATR',  true,  { maxH: 8,  useBe: false, limAtr: 0.8 + 0.2, rtFee: 0.25 }],
  ['INV_24H_LIM_0.5ATR', true,  { maxH: 24, useBe: false, limAtr: 0.5,  rtFee: 0.25 }],
];
const bOut = Object.fromEntries(blindCfgs.map(([k]) => [k, []]));
const bOutEx22 = Object.fromEntries(blindCfgs.map(([k]) => [k, []]));
const bBtcRaw = await readJson(path.join(KDIR_BLIND, 'BTCUSDT.json')) || [];
const bBtcPx = new Map(); for (const r of bBtcRaw) bBtcPx.set(+r[0], +r[4]);
const bSyms = (await fs.readdir(KDIR_BLIND)).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();
const bZ = { lt2: [], m2to0: [] };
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
    const slc = new Array(49);
    for (let j = 0; j < 49; j++) { const b = kl[k - 48 + j]; slc[j] = { time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }; }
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
    const tp = ev.tradePlan; if (!tp || !(tp.stopLoss > 0 && tp.tp1 > 0 && tp.tp2 > 0)) continue;
    lastSs = ts;
    const rawSl = Math.abs(cl - tp.stopLoss) / cl, t1 = Math.abs(tp.tp1 - cl) / cl, t2 = Math.abs(tp.tp2 - cl) / cl;
    const atrFrac = (ev.metrics?.volRegime?.atr || cl * 0.015) / cl;
    const z = Number(ev.metrics?.zScore || 0);
    for (const [nm, inv, cfg] of blindCfgs) {
      const res = simH(kl, fp, k + 1, inv, rawSl, t1, t2, sym, qv24, atrFrac, cfg);
      if (res) { bOut[nm].push(res); if (res.yr !== 2022) bOutEx22[nm].push(res); if (nm === 'INV_8H_RAW') (z < -2 ? bZ.lt2 : bZ.m2to0).push(res); }
    }
  }
}
console.log('=== A. BLIND 2021-2024 EXACT STRONG_SHORT -> INV_8H_LIM_ATR PLATEAU (oi=0 caveat) ===');
for (const [nm] of blindCfgs) {
  const s = summ(bOut[nm]), ex = summ(bOutEx22[nm]);
  console.log(`  ${nm.padEnd(21)} | n=${String(s.n).padStart(2)}(${s.c}c) WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}% t=${String(s.t).padStart(5)} | $${s.eq}(DD${s.dd}%) d1=$${s.d1} d3=$${s.d3} EX10=$${s.ex10} | ex22:PF=${ex.pf}(${ex.avg}%) | ${s.eStr}`);
}
console.log(`  Blind INV_8H_RAW z<-2: n=${bZ.lt2.length} avg=${r3(mean(bZ.lt2.map((x) => x.net)))}% | z in [-2,0): n=${bZ.m2to0.length} avg=${r3(mean(bZ.m2to0.map((x) => x.net)))}%`);

// =========================================================================
// B. EXACT 18M CANDS BREAKDOWN (zScore, frBps, btc4h, flPct!)
// =========================================================================
console.log('\n=== B. 18M EXACT CANDIDATES ANATOMY (r23_sl_ss_18m_cands.json) ===');
const slFr = { leM2: [], gtM2: [] };
for (const c of CANDS.sl) (c.frBps <= -2 ? slFr.leM2 : slFr.gtM2).push(c);
console.log(`  Exact SL (n=${CANDS.sl.length}): fr<=-2bp n=${slFr.leM2.length} | fr>-2bp n=${slFr.gtM2.length} | quad=${JSON.stringify(CANDS.sl.reduce((m,x)=>(m[x.quad]=(m[x.quad]||0)+1,m),{}))}`);
console.log(`  Exact SS (n=${CANDS.ss.length}): z<-2 n=${CANDS.ss.filter(x=>x.zScore<-2).length} | z[-2,0) n=${CANDS.ss.filter(x=>x.zScore>=-2&&x.zScore<0).length} | btc4h<=-2 n=${CANDS.ss.filter(x=>x.btc4h<=-2).length} | fl>=25 n=${CANDS.ss.filter(x=>x.flPct>=25).length}`);

// =========================================================================
// C. 18M REAL-OI SL_S75 ANATOMY (waterfall vs slStruct, frBps buckets, chg24 4-8 vs >=8)
//    + D. ROUGH-DIAMOND CHECK ON SS_Z20_CVD & SS_SFPHI_CVD (72h/96h, btc4h, grBr, dRet24)
// =========================================================================
const btc18 = new Map();
{ const a = []; for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m', 'BTCUSDT.json')); if (Array.isArray(k)) a.push(...k); } for (const r of agg1h(a)) btc18.set(r[0], r[4]); }
const s18 = new Set(); for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) s18.add(s); }
const syms18 = [...s18].sort();
const brMap = new Map();
for (const sym of syms18) {
  const a = []; for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)); if (Array.isArray(k)) a.push(...k); }
  if (a.length < 2000) continue;
  const kl = agg1h(a), px = new Map(); for (const r of kl) px.set(r[0], r[4]);
  for (let k = 24; k < kl.length; k++) { const ts = kl[k][0]; if (ts < D0 || ts > D1) continue; const p24 = px.get(ts - DAY); if (!(p24 > 0)) continue; let b = brMap.get(ts); if (!b) brMap.set(ts, b = { n: 0, up: 0 }); b.n++; if (kl[k][4] > p24) b.up++; }
}
const grAt = (ts) => { const b = brMap.get(ts); return b && b.n >= 20 ? (b.up / b.n) * 100 : 36.5; };

const slBuckets = {
  'S75_STRUCT_FR<=-10': [], 'S75_STRUCT_FR(-10,-2]': [], 'S75_STRUCT_FR(-2,0]': [], 'S75_STRUCT_FR(0,1]': [], 'S75_STRUCT_FR>1': [],
  'S75_WF_CHG4_8_FR<=-2': [], 'S75_WF_CHG4_8_FR>-2': [], 'S75_WF_CHG8+_FR<=-2': [], 'S75_WF_CHG8+_FR>-2': [],
};
const slBase = { 'S75_WF_CHG8+_FR<=-2': [], 'S75_WF_CHG8+_FR>-2': [] };
const ssRd = {
  'Z20_ALL_72H': [], 'Z20_ALL_96H': [], 'Z20_BTC4H<=-1.5_72H': [], 'Z20_BTC4H>=1.5_72H': [], 'Z20_GR<25_72H': [], 'Z20_GR>=50_72H': [], 'Z20_DR<0_72H': [],
  'SFPHI_ALL_72H': [], 'SFPHI_BTC4H<=-1.5_72H': [], 'SFPHI_GR<25_72H': [], 'SFPHI_GR>=50_72H': [], 'SFPHI_FR>=1_72H': [], 'SFPHI_FR<=-2_72H': [],
};
for (const sym of syms18) {
  const klArr = [], oi = {}, wh = {}, rt = {};
  for (const [v, ms] of VAULTS) {
    const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]);
    if (Array.isArray(k)) klArr.push(...k);
    if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.whale1h) Object.assign(wh, m.whale1h); if (m?.retail1h) Object.assign(rt, m.retail1h);
  }
  if (klArr.length < 2000 || Object.keys(oi).length < 500) continue;
  const kl = agg1h(klArr), px = new Map(), qvPref = new Float64Array(kl.length + 1);
  for (let k = 0; k < kl.length; k++) { px.set(kl[k][0], kl[k][4]); qvPref[k + 1] = qvPref[k] + (kl[k][6] || 0); }
  const fp = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const last = {};
  for (let k = 48; k < kl.length - 100; k++) {
    const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
    const cl = kl[k][4], p24 = px.get(ts - DAY); if (!(cl > 0 && p24 > 0)) continue;
    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 24)];
    const chg24 = ((cl - p24) / p24) * 100;
    if (qv24 < 5e6 || Math.abs(chg24) < 4) continue;
    const mTs = ts - HOUR, oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
    const oiChg4 = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : 0;
    let peakOi = oi0; for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (v > peakOi) peakOi = v; }
    let l4H = -Infinity, pH = -Infinity; for (let j = k - 3; j <= k; j++) if (kl[j][2] > l4H) l4H = kl[j][2]; for (let j = k - 11; j <= k - 4; j++) if (kl[j][2] > pH) pH = kl[j][2];
    const whVal = +wh[mTs], rtVal = +rt[mTs], { r: fr, p: pr } = fLast(fp, ts);
    const slc = new Array(49); for (let j = 0; j < 49; j++) { const b = kl[k - 48 + j]; slc[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 }; }
    const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
    const bN = btc18.get(ts) || 0, b24 = btc18.get(ts - DAY) || 0, b4 = btc18.get(ts - 4 * HOUR) || 0;
    const btc4h = bN > 0 && b4 > 0 ? ((bN - b4) / b4) * 100 : 0;
    const ev = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: slc, fundingRate: fr, fundingVelocity: fr - pr, oiUsd: oi0 || 0, oiChangePct: oiChg4,
      oiDivergenceBearish: oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96,
      topTraderLongShortRatio: Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0,
      retailLongRatioPct: Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50),
      spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false, liqFlushDetected: chg24 <= -14 && oiChg4 <= -8,
      btcRelativeStrengthPct: bN > 0 && b24 > 0 ? chg24 - ((bN - b24) / b24) * 100 : chg24, evaluatedAtMs: ts + HOUR
    });
    const m = ev.metrics, st = m?.structure || {}, atr = m?.volRegime?.atr || cl * 0.015;
    const rawSl = Math.min(0.15, Math.max(atr * 1.1, Math.min(cl - (st.lastHigherLow || cl - atr * 1.6) * 0.998, atr * 2.8)) / cl);
    const sSl = Math.min(0.15, Math.max(atr * 1.1, Math.min(((st.recentSwingHigh || cl + atr * 1.6) * 1.002) - cl, atr * 2.8)) / cl);
    const t1 = (atr * 1.5) / cl, t2 = (atr * 3.2) / cl, frBps = fr * 10000, z = Number(m?.zScore || 0);
    const p48 = px.get(ts - 48 * HOUR), dRet24 = p48 > 0 ? chg24 - ((p24 - p48) / p48) * 100 : 0;
    const gr = grAt(ts);
    const slStruct = cvd >= 10 && (st.bosBullish || m?.volRegime?.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') && fr <= 0.00025;
    if (slStruct && ev.longScore >= 75 && (last.S75 === undefined || ts - last.S75 >= 12 * HOUR)) {
      last.S75 = ts;
      const bKey = frBps <= -10 ? 'S75_STRUCT_FR<=-10' : frBps <= -2 ? 'S75_STRUCT_FR(-10,-2]' : frBps <= 0 ? 'S75_STRUCT_FR(-2,0]' : frBps <= 1 ? 'S75_STRUCT_FR(0,1]' : 'S75_STRUCT_FR>1';
      const r1 = simH(kl, fp, k + 1, true, rawSl, t1, t2, sym, qv24, atr / cl, { maxH: 48, useBe: false, limPb: 0.015, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25 });
      if (r1) slBuckets[bKey].push(r1);
    }
    if (ev.state?.code === 'STRONG_LONG' && (last.WF === undefined || ts - last.WF >= 12 * HOUR)) {
      last.WF = ts;
      const wk = Math.abs(chg24) >= 8 ? (frBps <= -2 ? 'S75_WF_CHG8+_FR<=-2' : 'S75_WF_CHG8+_FR>-2') : (frBps <= -2 ? 'S75_WF_CHG4_8_FR<=-2' : 'S75_WF_CHG4_8_FR>-2');
      const r1 = simH(kl, fp, k + 1, true, rawSl, t1, t2, sym, qv24, atr / cl, { maxH: 48, useBe: false, limPb: 0.015, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25 });
      if (r1) slBuckets[wk].push(r1);
      if (Math.abs(chg24) >= 8) { const r0 = simH(kl, fp, k + 1, true, rawSl, t1, t2, sym, qv24, atr / cl, { maxH: 8, useBe: true, rtFee: 0.40 }); if (r0) slBase[wk].push(r0); }
    }
    // Rough-diamond check on Z20_CVD & SFPHI_CVD (short side, 72h/96h SL12/TP25!)
    if (z >= 2.0 && cvd <= -6 && (last.Z20 === undefined || ts - last.Z20 >= 12 * HOUR)) {
      last.Z20 = ts;
      const r72 = simH(kl, fp, k + 1, false, sSl, t1, t2, sym, qv24, atr / cl, { maxH: 72, useBe: false, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.40 });
      const r96 = simH(kl, fp, k + 1, false, sSl, t1, t2, sym, qv24, atr / cl, { maxH: 96, useBe: false, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.40 });
      if (r72) { ssRd.Z20_ALL_72H.push(r72); if (btc4h <= -1.5) ssRd['Z20_BTC4H<=-1.5_72H'].push(r72); if (btc4h >= 1.5) ssRd['Z20_BTC4H>=1.5_72H'].push(r72); if (gr < 25) ssRd['Z20_GR<25_72H'].push(r72); if (gr >= 50) ssRd['Z20_GR>=50_72H'].push(r72); if (dRet24 < 0) ssRd['Z20_DR<0_72H'].push(r72); }
      if (r96) ssRd.Z20_ALL_96H.push(r96);
    }
    if (st.sfpHigh && cvd <= -6 && (last.SFP === undefined || ts - last.SFP >= 12 * HOUR)) {
      last.SFP = ts;
      const r72 = simH(kl, fp, k + 1, false, sSl, t1, t2, sym, qv24, atr / cl, { maxH: 72, useBe: false, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.40 });
      if (r72) { ssRd.SFPHI_ALL_72H.push(r72); if (btc4h <= -1.5) ssRd['SFPHI_BTC4H<=-1.5_72H'].push(r72); if (gr < 25) ssRd['SFPHI_GR<25_72H'].push(r72); if (gr >= 50) ssRd['SFPHI_GR>=50_72H'].push(r72); if (frBps >= 1) ssRd['SFPHI_FR>=1_72H'].push(r72); if (frBps <= -2) ssRd['SFPHI_FR<=-2_72H'].push(r72); }
    }
  }
}

console.log('\n=== C. 18M REAL-OI SL_S75 & WATERFALL FUNDING ANATOMY (48H LIM15 SL12/TP25) ===');
for (const [k, a] of Object.entries(slBuckets)) {
  const s = summ(a, (x) => x.era);
  console.log(`  ${k.padEnd(23)} | n=${String(s.n).padStart(3)}(${String(s.c ?? 0).padStart(3)}c) WR=${String(s.wr ?? '—').padStart(5)}% PF=${String(s.pf ?? '—').padStart(4)} avg=${String(s.avg ?? '—').padStart(6)}% t=${String(s.t ?? '—').padStart(5)} | $${s.eq ?? '—'}(DD${s.dd ?? '—'}%) | ${s.eStr ?? ''}`);
}
console.log('  (Compare BASE_8H_BE at CHG8+ WF:)');
for (const [k, a] of Object.entries(slBase)) {
  const s = summ(a, (x) => x.era);
  console.log(`  BASE ${k.padEnd(19)} | n=${String(s.n).padStart(3)} WR=${String(s.wr ?? '—').padStart(5)}% PF=${String(s.pf ?? '—').padStart(4)} avg=${String(s.avg ?? '—').padStart(6)}% t=${String(s.t ?? '—').padStart(5)} | $${s.eq ?? '—'}(DD${s.dd ?? '—'}%)`);
}

console.log('\n=== D. ROUGH-DIAMOND CHECK: ABOVE-VWAP SHORT REPAIRS (72h/96h, BTC4h, greenBr, dRet24, fr) ===');
for (const [k, a] of Object.entries(ssRd)) {
  const s = summ(a, (x) => x.era);
  console.log(`  ${k.padEnd(22)} | n=${String(s.n).padStart(4)}(${String(s.c ?? 0).padStart(3)}c) WR=${String(s.wr ?? '—').padStart(5)}% PF=${String(s.pf ?? '—').padStart(4)} avg=${String(s.avg ?? '—').padStart(6)}% t=${String(s.t ?? '—').padStart(5)} | $${s.eq ?? '—'}(DD${s.dd ?? '—'}%) | ${s.eStr ?? ''}`);
}

await fs.writeFile(path.join(OUT_DIR, 'r24_blind_atr_and_fr_anatomy.json'), JSON.stringify({
  blindInvAtr: Object.fromEntries(blindCfgs.map(([k]) => [k, summ(bOut[k])])),
  slBuckets: Object.fromEntries(Object.entries(slBuckets).map(([k, a]) => [k, summ(a, (x) => x.era)])),
  slBase: Object.fromEntries(Object.entries(slBase).map(([k, a]) => [k, summ(a, (x) => x.era)])),
  ssRd: Object.fromEntries(Object.entries(ssRd).map(([k, a]) => [k, summ(a, (x) => x.era)])),
}, null, 2) + '\n');
console.log('Saved r24_blind_atr_and_fr_anatomy.json');
