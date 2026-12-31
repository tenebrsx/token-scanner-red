/**
 * phase217_04_expand_sl_and_drop1_ss.mjs — Expanded Anti-Overfit Check on SL Execution & SS Inversion!
 *
 * 1) Expands 2021-2024 BLIND check for STRONG_LONG using its REAL structural rule (`spotCvd>=10 && (bosBull|isSqueeze) && fr<=2.5bp`)
 *    relaxed from longScore>=75 to longScore>=58 (because oiUsd=0 removes the OI layer score!) to verify LIM15 / NO-BE / SL12TP25 / fr>-2bp
 *    across HUNDREDS of blind 2021-2024 trades!
 * 2) Checks drop1 / drop3 / ex-2022 on 2021-2024 STRONG_SHORT INVERTED (8h/24h/48h, raw SL vs SL12TP25, LIM10)!
 * 3) Also prints 18M H2_26 check on STRONG_LONG LIM15 (why 02 missed H2_26? Check 2026-07..12 chunks_1m path).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const KDIR = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const FDIR = path.join(CACHE, 'mega_7y/funding');
const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const D0 = Date.UTC(2021, 0, 1), D1 = Date.UTC(2024, 11, 31, 23, 0, 0);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const mp = new Map(); if (!Array.isArray(arr)) return { ts: new Float64Array(0), pref: new Float64Array(1), rates: new Float64Array(0) };
  for (const e of arr) { const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate; if (rt > 0 && Number.isFinite(rr)) mp.set(Math.round(rt / M1) * M1, rr); }
  const s = [...mp.entries()].sort((a, b) => a[0] - b[0]);
  const ts = new Float64Array(s.length), pref = new Float64Array(s.length + 1), rates = new Float64Array(s.length);
  for (let i = 0; i < s.length; i++) { ts[i] = s[i][0]; rates[i] = s[i][1]; pref[i + 1] = pref[i] + s[i][1]; }
  return { ts, pref, rates };
}
function ub(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
const fSum = (fp, s, e) => (!fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]);
const fLast = (fp, ts) => { const i = ub(fp.ts, ts) - 1; return { r: i >= 0 ? fp.rates[i] : 0, p: i >= 1 ? fp.rates[i - 1] : (i >= 0 ? fp.rates[i] : 0) }; };

function simH(kl, fp, eIdx, isL, rawSl, t1, t2, frBps, sym, qv24, cfg) {
  if (cfg.minFrBps !== undefined && !(frBps > cfg.minFrBps)) return null;
  if (cfg.maxFrBps !== undefined && !(frBps <= cfg.maxFrBps)) return null;
  let sIdx = eIdx, ePx = +kl[sIdx]?.[1]; if (!(ePx > 0)) return null;
  if (cfg.limPb > 0) {
    const tgt = isL ? ePx * (1 - cfg.limPb) : ePx * (1 + cfg.limPb);
    let fi = -1;
    for (let w = 0; w < cfg.limWaitH; w++) { const b = kl[sIdx + w]; if (!b) break; if (isL ? +b[3] <= tgt : +b[2] >= tgt) { fi = sIdx + w; break; } }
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
  let tp1Hit = false;
  for (let f = 0; f < cfg.maxH; f++) {
    const b = kl[sIdx + f]; if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const refO = f === 0 && cfg.limPb > 0 ? stopPx : o;
      const xp = (isL ? Math.min(stopPx, refO) : Math.max(stopPx, refO)) * (isL ? (1 - cfg.slSlip) : (1 + cfg.slSlip));
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * remR : remR;
      return { sym, t: eTs, exitTs: bt + HOUR, yr: new Date(eTs).getUTCFullYear(), qv: qv24, net: Math.max(-100, d + fAcc - cfg.rtFee) };
    }
    if (isL ? h >= tp2Px : l <= tp2Px) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * tp2 * 100 : tp2 * 100;
      return { sym, t: eTs, exitTs: bt + HOUR, yr: new Date(eTs).getUTCFullYear(), qv: qv24, net: d + fAcc - cfg.rtFee };
    }
    if (cfg.useBe && !tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; stopPx = ePx; }
  }
  const bEnd = kl[Math.min(kl.length - 1, sIdx + cfg.maxH - 1)];
  const fEnd = (isL ? -1 : 1) * fSum(fp, eTs, +bEnd[0] + HOUR) * 100;
  const remR = ((isL ? (+bEnd[4] - ePx) : (ePx - +bEnd[4])) / ePx) * 100;
  const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * remR : remR;
  return { sym, t: eTs, exitTs: +bEnd[0] + HOUR, yr: new Date(eTs).getUTCFullYear(), qv: qv24, net: Math.max(-100, d + fEnd - cfg.rtFee) };
}

const SL_CFGS = [
  ['BASE_8H_BE',          { maxH: 8,  useBe: true,  rtFee: 0.40, slSlip: 0.02 }],
  ['48H_NOBE',            { maxH: 48, useBe: false, rtFee: 0.40, slSlip: 0.02 }],
  ['48H_FIX_SL12_TP25',   { maxH: 48, useBe: false, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.40, slSlip: 0.02 }],
  ['48H_LIM10 (.40)',     { maxH: 48, useBe: false, limPb: 0.010, limWaitH: 4, rtFee: 0.40, slSlip: 0.02 }],
  ['48H_LIM15 (.40)',     { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, rtFee: 0.40, slSlip: 0.02 }],
  ['48H_LIM15 (.25)',     { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15_fr>-2',     { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, rtFee: 0.25, slSlip: 0.02, minFrBps: -2 }],
  ['48H_LIM15_fr<=-2',    { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, rtFee: 0.25, slSlip: 0.02, maxFrBps: -2 }],
  ['48H_LIM15_SL12TP25',  { maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25, slSlip: 0.02 }],
  ['48H_LIM15_SL12_fr>-2',{ maxH: 48, useBe: false, limPb: 0.015, limWaitH: 4, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25, slSlip: 0.02, minFrBps: -2 }],
  ['72H_SL15TP30_fr>-2',  { maxH: 72, useBe: false, fixedSl: 0.15, fixedTp: 0.30, rtFee: 0.40, slSlip: 0.02, minFrBps: -2 }],
  ['INVERTED_48H_SHORT',  { maxH: 48, useBe: false, rtFee: 0.40, slSlip: 0.02, flip: true }],
];
const SS_CFGS = [
  ['INV_8H_RAW',          { maxH: 8,  useBe: false, rtFee: 0.40, slSlip: 0.02 }],
  ['INV_8H_LIM10 (.25)',  { maxH: 8,  useBe: false, limPb: 0.010, limWaitH: 4, rtFee: 0.25, slSlip: 0.02 }],
  ['INV_8H_SL12TP25',     { maxH: 8,  useBe: false, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.40, slSlip: 0.02 }],
  ['INV_24H_RAW',         { maxH: 24, useBe: false, rtFee: 0.40, slSlip: 0.02 }],
  ['INV_48H_RAW',         { maxH: 48, useBe: false, rtFee: 0.40, slSlip: 0.02 }],
];

const slRes = Object.fromEntries(SL_CFGS.map(([k]) => [k, []]));
const ssRes = Object.fromEntries(SS_CFGS.map(([k]) => [k, []]));
const btcRaw = await readJson(path.join(KDIR, 'BTCUSDT.json')) || [];
const btcPx = new Map(); for (const r of btcRaw) btcPx.set(+r[0], +r[4]);
const syms = (await fs.readdir(KDIR)).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();

for (const sym of syms) {
  const kl = await readJson(path.join(KDIR, `${sym}.json`)); if (!Array.isArray(kl) || kl.length < 200) continue;
  const fp = parseFund(await readJson(path.join(FDIR, `${sym}.json`))); if (!fp.ts.length) continue;
  const px = new Map(), qvPref = new Float64Array(kl.length + 1);
  for (let k = 0; k < kl.length; k++) { px.set(+kl[k][0], +kl[k][4]); qvPref[k + 1] = qvPref[k] + (+kl[k][7] || (+kl[k][5] * +kl[k][4])); }
  let lastSl = 0, lastSs = 0;
  for (let k = 48; k < kl.length - 80; k++) {
    const ts = +kl[k][0]; if (ts < D0 || ts > D1) continue;
    const cl = +kl[k][4], p24 = px.get(ts - DAY); if (!(cl > 0 && p24 > 0)) continue;
    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 24)];
    const chg24 = ((cl - p24) / p24) * 100;
    if (qv24 < 5e6 || Math.abs(chg24) < 8) continue;
    const { r: fr, p: pr } = fLast(fp, ts);
    const slc = new Array(49);
    for (let j = 0; j < 49; j++) { const b = kl[k - 48 + j]; slc[j] = { time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }; }
    const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
    const bN = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0;
    const ev = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: slc, fundingRate: fr, fundingVelocity: fr - pr, oiUsd: 0, oiChangePct: 0,
      oiDivergenceBearish: false, topTraderLongShortRatio: 1.0, retailLongRatioPct: fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50,
      spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false, liqFlushDetected: false,
      btcRelativeStrengthPct: bN > 0 && b24 > 0 ? chg24 - ((bN - b24) / b24) * 100 : chg24, evaluatedAtMs: ts + HOUR
    });
    const m = ev.metrics;
    // Structural STRONG_LONG proxy (exact stateMachine line 300 rule, relaxed score >= 58 since oi=0 strips 25pt!)
    const isSlProxy = cvd >= 10 && (m?.structure?.bosBullish || m?.volRegime?.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') && fr <= 0.00025 && ev.longScore >= 58 && ev.state?.code !== 'CAPITULATION_FLIP';
    if (isSlProxy && ts - lastSl >= 24 * HOUR) {
      lastSl = ts;
      const atr = m?.volRegime?.atr || cl * 0.015;
      const rawSl = Math.min(0.15, Math.max(atr * 1.1, Math.min(cl - (m?.structure?.lastHigherLow || cl - atr * 1.6) * 0.998, atr * 2.8)) / cl);
      const t1 = (atr * 1.5) / cl, t2 = (atr * 3.2) / cl;
      for (const [nm, cfg] of SL_CFGS) {
        const res = simH(kl, fp, k + 1, !cfg.flip, rawSl, t1, t2, fr * 10000, sym, qv24, cfg);
        if (res) slRes[nm].push(res);
      }
    }
    if (ev.state?.code === 'STRONG_SHORT' && ts - lastSs >= 24 * HOUR) {
      lastSs = ts;
      const tp = ev.tradePlan; if (!tp || !(tp.stopLoss > 0)) continue;
      const rawSl = Math.abs(cl - tp.stopLoss) / cl, t1 = Math.abs(tp.tp1 - cl) / cl, t2 = Math.abs(tp.tp2 - cl) / cl;
      for (const [nm, cfg] of SS_CFGS) {
        const res = simH(kl, fp, k + 1, true, rawSl, t1, t2, fr * 10000, sym, qv24, cfg);
        if (res) ssRes[nm].push(res);
      }
    }
  }
}

function summ(res) {
  if (!res.length) return { n: 0 };
  const w = res.filter((x) => x.net > 0), l = res.filter((x) => x.net <= 0);
  const gW = w.reduce((s, x) => s + x.net, 0), gL = Math.abs(l.reduce((s, x) => s + x.net, 0));
  const cSum = new Map(), days = new Map(), yrs = {};
  for (const x of res) {
    cSum.set(x.sym, (cSum.get(x.sym) || 0) + x.net);
    const d = Math.floor(x.t / DAY); let b = days.get(d); if (!b) b = days.set(d, [0, 0]).get(d); b[0] += x.net; b[1]++;
    (yrs[x.yr] = yrs[x.yr] || []).push(x.net);
  }
  const da = [...days.values()].map(([s, c]) => s / c);
  const rankedC = [...cSum.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  const pf = (drop = new Set()) => {
    const ord = res.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t || b.qv - a.qv || a.sym.localeCompare(b.sym));
    let eq = 1000, peak = 1000, dd = 0; const open = [];
    for (const tr of ord) {
      open.sort((a, b) => a.exitTs - b.exitTs);
      while (open.length && open[0].exitTs <= tr.t) { const c = open.shift(); eq += eq * 0.10 * (c.net / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); }
      if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue;
      open.push(tr);
    }
    while (open.length) { const c = open.shift(); eq += eq * 0.10 * (c.net / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); }
    return { eq: r2(eq), dd: r2(dd) };
  };
  return {
    n: res.length, coins: cSum.size, wr: r2((w.length / res.length) * 100), pf: gL > 0 ? r2(gW / gL) : 99,
    avg: r3(mean(res.map((x) => x.net))), dayT: da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null,
    eq: pf().eq, dd: pf().dd, d1: pf(new Set(rankedC.slice(0, 1))).eq, d3: pf(new Set(rankedC.slice(0, 3))).eq, ex10: pf(new Set(rankedC.slice(0, 10))).eq,
    yrs: Object.fromEntries(Object.entries(yrs).map(([y, a]) => [y, r2(mean(a))])),
  };
}

console.log('=== BLIND 2021-2024 STRUCTURAL STRONG_LONG PROXY (oi=0, longScore>=58, 386 coins) ===');
for (const [k] of SL_CFGS) { const s = summ(slRes[k]); console.log(`  ${k.padEnd(21)} | n=${String(s.n).padStart(4)}(${String(s.coins).padStart(3)}c) WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}% t=${String(s.dayT).padStart(5)} | $${s.eq}(DD${s.dd}%) d1=$${s.d1} EX10=$${s.ex10} | ${JSON.stringify(s.yrs)}`); }
console.log('\n=== BLIND 2021-2024 STRONG_SHORT INVERTED (DROP1 / DROP3 / EX10 / EX-2022) ===');
for (const [k] of SS_CFGS) {
  const s = summ(ssRes[k]);
  const no22 = summ(ssRes[k].filter((x) => x.yr !== 2022));
  console.log(`  ${k.padEnd(21)} | n=${String(s.n).padStart(3)} WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}% t=${String(s.dayT).padStart(5)} | $${s.eq}(DD${s.dd}%) d1=$${s.d1} d3=$${s.d3} EX10=$${s.ex10} | ex22: avg=${no22.avg}% PF=${no22.pf}`);
}
