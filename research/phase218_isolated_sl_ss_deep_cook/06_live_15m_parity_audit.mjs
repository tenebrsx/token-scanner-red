/**
 * phase218_06_live_15m_parity_audit.mjs — C-55: TRUE 15m LIVE PARITY CHECK (H2_26, all 184 Binance coins!)
 *
 * Measures EXACTLY why live WA_CTRL prints ~159 STRONG_LONG/wk (12.9/wk BINANCE alone, 130/wk MEXC, 24/wk GATE)
 * while phase217/218 1h backtest only printed 0.64/wk BINANCE (50 in 78 wks)!
 *
 * Compares on the exact SAME H2_26 (2026-07-01 -> 2026-12-25, ~25.4 weeks, real 1h OI/whale/retail):
 *   A) 1h candles (49 bars) + 4h OI + 4h CD + qv>=5M + |chg|>=8%   [phase217/218]
 *   B) 15m candles (290 bars) + 1h OI + 0 CD (only !open) + qv>=5M + |chg|>=8%  [live binance.js candle/VWAP/OI]
 *   C) 15m candles (290 bars) + 1h OI + 0 CD + qv>=500k + |chg|>=5% [MEXC floor sensitivity]
 *   D) 15m candles (290 bars) + 1h OI + 4h CD + qv>=5M + |chg|>=8%  [isolating cooldown vs timeframe!]
 *
 * Also checks whether #53 (48H LIM15 SL12/TP25), #54 (+fr>-2bp), and #55 / INV_8H_LIM_0.5ATR
 * STILL WORK on true 15m STRONG_LONG and 15m STRONG_SHORT!
 * (Caveat: historical klines15m lacks live last-100 aggTrades tick CVD; reported explicitly!)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_JSON = '/Users/tenebrisx/Downloads/token-scanner/research/phase218_isolated_sl_ss_deep_cook/r24_live_15m_parity.json';
const VAULTS = [
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const M15 = 900_000, HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const D0 = Date.UTC(2026, 6, 1), D1 = Date.UTC(2026, 11, 25);
const WEEKS = (D1 - D0) / (7 * DAY);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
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
function dedupeSort15m(arr) {
  const mp = new Map();
  for (const r of arr) {
    const t = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (t > 0 && c > 0) mp.set(t, [t, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function agg1h(kl15) {
  const mp = new Map();
  for (const r of kl15) {
    const hk = Math.floor(r[0] / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, r[1], r[2], r[3], r[4], r[5], r[6]]);
    else { if (r[2] > ex[2]) ex[2] = r[2]; if (r[3] < ex[3]) ex[3] = r[3]; ex[4] = r[4]; ex[5] += r[5]; ex[6] += r[6]; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

function simBars(kl, fp, eIdx, isL, rawSl, t1, t2, sym, qv24, atrFrac, barMs, cfg) {
  let sIdx = eIdx, ePx = +kl[sIdx]?.[1]; if (!(ePx > 0)) return null;
  const pb = cfg.limAtr > 0 ? Math.min(0.08, atrFrac * cfg.limAtr) : (cfg.limPb || 0);
  if (pb > 0) {
    const tgt = isL ? ePx * (1 - pb) : ePx * (1 + pb);
    const waitBars = Math.round(((cfg.waitH || 4) * HOUR) / barMs);
    let fi = -1;
    for (let w = 0; w < waitBars; w++) { const b = kl[sIdx + w]; if (!b) break; if (isL ? +b[3] <= tgt : +b[2] >= tgt) { fi = sIdx + w; break; } }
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
  const maxBars = Math.round((cfg.maxH * HOUR) / barMs);
  let tp1Hit = false;
  for (let f = 0; f < maxBars; f++) {
    const b = kl[sIdx + f]; if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const refO = f === 0 && pb > 0 ? stopPx : o;
      const xp = (isL ? Math.min(stopPx, refO) : Math.max(stopPx, refO)) * (isL ? 0.98 : 1.02);
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * remR : remR;
      return { sym, t: eTs, exitTs: bt + barMs, qv: qv24, net: Math.max(-100, d + fAcc - cfg.rtFee) };
    }
    if (isL ? h >= tp2Px : l <= tp2Px) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * tp2 * 100 : tp2 * 100;
      return { sym, t: eTs, exitTs: bt + barMs, qv: qv24, net: d + fAcc - cfg.rtFee };
    }
    if (cfg.useBe && !tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; stopPx = ePx; }
  }
  const bEnd = kl[Math.min(kl.length - 1, sIdx + maxBars - 1)];
  const fEnd = (isL ? -1 : 1) * fSum(fp, eTs, +bEnd[0] + barMs) * 100;
  const remR = ((isL ? (+bEnd[4] - ePx) : (ePx - +bEnd[4])) / ePx) * 100;
  const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * remR : remR;
  return { sym, t: eTs, exitTs: +bEnd[0] + barMs, qv: qv24, net: Math.max(-100, d + fEnd - cfg.rtFee) };
}

function summ(res) {
  if (!res.length) return { n: 0 };
  const w = res.filter((x) => x.net > 0), l = res.filter((x) => x.net <= 0);
  const gW = w.reduce((s, x) => s + x.net, 0), gL = Math.abs(l.reduce((s, x) => s + x.net, 0));
  const days = new Map(); for (const x of res) { const d = Math.floor(x.t / DAY); let b = days.get(d); if (!b) b = days.set(d, [0, 0]).get(d); b[0] += x.net; b[1]++; }
  const da = [...days.values()].map(([s, c]) => s / c);
  const ord = [...res].sort((a, b) => a.t - b.t || b.qv - a.qv || a.sym.localeCompare(b.sym));
  let eq = 1000, peak = 1000, dd = 0; const open = [];
  for (const tr of ord) { open.sort((a, b) => a.exitTs - b.exitTs); while (open.length && open[0].exitTs <= tr.t) { const c = open.shift(); eq += eq * 0.10 * (c.net / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); } if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue; open.push(tr); }
  while (open.length) { const c = open.shift(); eq += eq * 0.10 * (c.net / 100); if (eq > peak) peak = eq; dd = Math.max(dd, ((peak - eq) / peak) * 100); }
  return { n: res.length, perWk: r2(res.length / WEEKS), wr: r2((w.length / res.length) * 100), pf: gL > 0 ? r2(gW / gL) : 99, avg: r3(mean(res.map((x) => x.net))), t: da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null, eq: r2(eq), dd: r2(dd) };
}

// BTC 15m close map
const btcArr = []; for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m', 'BTCUSDT.json')); if (Array.isArray(k)) btcArr.push(...k); }
const btc15 = dedupeSort15m(btcArr), btc15Px = new Map(); for (const r of btc15) btc15Px.set(r[0], r[4]);
const btc1hPx = new Map(); for (const r of agg1h(btc15)) btc1hPx.set(r[0], r[4]);

const sSet = new Set();
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) { if (!f.endsWith('.json')) continue; const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const syms = [...sSet].sort();

const stats = {
  A_1h_4hOi_4hCd_5M_8: { SL: [], SS: [] },
  B_15m_1hOi_0Cd_5M_8: { SL: [], SS: [] },
  C_15m_1hOi_0Cd_500k_5: { SL: [], SS: [] },
  D_15m_1hOi_4hCd_5M_8: { SL: [], SS: [] },
};
const SL_EXECS = [
  ['BASE_8H_BE',     { maxH: 8,  useBe: true,  rtFee: 0.40 }],
  ['48H_NOBE',       { maxH: 48, useBe: false, rtFee: 0.40 }],
  ['48H_LIM15_SL12', { maxH: 48, useBe: false, limPb: 0.015, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25 }],
  ['48H_#53_FR>-2',  { maxH: 48, useBe: false, limPb: 0.015, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.25, minFr: -2 }],
];
const SS_EXECS = [
  ['SHORT_8H_BE',    false, { maxH: 8, useBe: true,  rtFee: 0.40 }],
  ['INV_8H_RAW',     true,  { maxH: 8, useBe: false, rtFee: 0.40 }],
  ['INV_8H_LIM10',   true,  { maxH: 8, useBe: false, limPb: 0.010, rtFee: 0.25 }],
  ['INV_8H_0.5ATR',  true,  { maxH: 8, useBe: false, limAtr: 0.5,  rtFee: 0.25 }],
];
const execOut = {
  B_SL: Object.fromEntries(SL_EXECS.map(([k]) => [k, []])),
  B_SS: Object.fromEntries(SS_EXECS.map(([k]) => [k, []])),
  C_SL: Object.fromEntries(SL_EXECS.map(([k]) => [k, []])),
  C_SS: Object.fromEntries(SS_EXECS.map(([k]) => [k, []])),
  A_SL: Object.fromEntries(SL_EXECS.map(([k]) => [k, []])),
  A_SS: Object.fromEntries(SS_EXECS.map(([k]) => [k, []])),
};
let coins = 0, raw15Bars = 0, avgSlDist15 = [], avgSlDist1h = [];

for (const sym of syms) {
  const klRaw = [], oi = {}, wh = {}, rt = {};
  for (const [v, ms] of VAULTS) {
    const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]);
    if (Array.isArray(k)) klRaw.push(...k);
    if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.whale1h) Object.assign(wh, m.whale1h); if (m?.retail1h) Object.assign(rt, m.retail1h);
  }
  if (klRaw.length < 3000 || Object.keys(oi).length < 500) continue;
  coins++;
  const fp = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const kl15 = dedupeSort15m(klRaw);
  const kl1 = agg1h(kl15);

  // Mode A: 1h (phase217/218 baseline on H2_26)
  {
    const px = new Map(), qvPref = new Float64Array(kl1.length + 1);
    for (let k = 0; k < kl1.length; k++) { px.set(kl1[k][0], kl1[k][4]); qvPref[k + 1] = qvPref[k] + kl1[k][6]; }
    const last = {};
    for (let k = 48; k < kl1.length - 52; k++) {
      const ts = kl1[k][0]; if (ts < D0 || ts > D1) continue;
      const cl = kl1[k][4], p24 = px.get(ts - DAY); if (!(cl > 0 && p24 > 0)) continue;
      const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 24)], chg24 = ((cl - p24) / p24) * 100;
      if (qv24 < 5e6 || Math.abs(chg24) < 8) continue;
      const mTs = ts - HOUR, oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], oiChg = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : 0;
      let peakOi = oi0; for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (v > peakOi) peakOi = v; }
      let l4H = -Infinity, pH = -Infinity; for (let j = k - 3; j <= k; j++) if (kl1[j][2] > l4H) l4H = kl1[j][2]; for (let j = k - 11; j <= k - 4; j++) if (kl1[j][2] > pH) pH = kl1[j][2];
      const whVal = +wh[mTs], rtVal = +rt[mTs], { r: fr, p: pr } = fLast(fp, ts);
      const slc = new Array(49); for (let j = 0; j < 49; j++) { const b = kl1[k - 48 + j]; slc[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }; }
      const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
      const bN = btc1hPx.get(ts) || 0, b24 = btc1hPx.get(ts - DAY) || 0;
      const ev = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
        candles: slc, fundingRate: fr, fundingVelocity: fr - pr, oiUsd: oi0 || 0, oiChangePct: oiChg,
        oiDivergenceBearish: oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96,
        topTraderLongShortRatio: Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0,
        retailLongRatioPct: Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : 50,
        spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false, liqFlushDetected: chg24 <= -14 && oiChg <= -8,
        btcRelativeStrengthPct: bN > 0 && b24 > 0 ? chg24 - ((bN - b24) / b24) * 100 : chg24, evaluatedAtMs: ts + HOUR
      });
      const code = ev.state?.code; if (code !== 'STRONG_LONG' && code !== 'STRONG_SHORT') continue;
      if (last[code] !== undefined && ts - last[code] < 4 * HOUR) continue;
      const tp = ev.tradePlan; if (!tp || !(tp.stopLoss > 0 && tp.tp2 > 0)) continue;
      last[code] = ts;
      const rawSl = Math.abs(cl - tp.stopLoss) / cl, t1 = Math.abs(tp.tp1 - cl) / cl, t2 = Math.abs(tp.tp2 - cl) / cl;
      const atrFrac = (ev.metrics?.volRegime?.atr || cl * 0.015) / cl;
      if (code === 'STRONG_LONG') {
        avgSlDist1h.push(rawSl * 100); stats.A_1h_4hOi_4hCd_5M_8.SL.push(ts);
        for (const [en, cfg] of SL_EXECS) { if (cfg.minFr !== undefined && !(fr * 10000 > cfg.minFr)) continue; const r = simBars(kl1, fp, k + 1, true, rawSl, t1, t2, sym, qv24, atrFrac, HOUR, cfg); if (r) execOut.A_SL[en].push(r); }
      } else {
        stats.A_1h_4hOi_4hCd_5M_8.SS.push(ts);
        for (const [en, inv, cfg] of SS_EXECS) { const r = simBars(kl1, fp, k + 1, inv, rawSl, t1, t2, sym, qv24, atrFrac, HOUR, cfg); if (r) execOut.A_SS[en].push(r); }
      }
    }
  }

  // Mode B / C / D: 15m candles (290 bars = 72h VWAP, 12-bar = 3h CVD), 1h OI lookback (matches binance.js!)
  {
    const px = new Map(), qvPref = new Float64Array(kl15.length + 1);
    for (let k = 0; k < kl15.length; k++) { px.set(kl15[k][0], kl15[k][4]); qvPref[k + 1] = qvPref[k] + kl15[k][6]; }
    const last4h = {}, openUntilB = {}, openUntilC = {};
    for (let k = 289; k < kl15.length - 200; k++) {
      const ts = kl15[k][0]; if (ts < D0 || ts > D1) continue;
      const cl = kl15[k][4], p24 = px.get(ts - DAY); if (!(cl > 0 && p24 > 0)) continue;
      const chg24 = ((cl - p24) / p24) * 100;
      if (Math.abs(chg24) < 5) continue;
      const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 96)];
      if (qv24 < 500_000) continue;
      raw15Bars++;
      const hk = Math.floor(ts / HOUR) * HOUR - HOUR; // latest closed 1h OI/whale/retail (no lookahead!)
      const oi0 = +oi[hk], oi1 = +oi[hk - HOUR], oiChg1h = oi0 > 0 && oi1 > 0 ? ((oi0 - oi1) / oi1) * 100 : 0;
      let peakOi = oi0; for (let j = 1; j <= 3; j++) { const v = +oi[hk - j * HOUR]; if (v > peakOi) peakOi = v; }
      let l4H = -Infinity, pH = -Infinity; for (let j = k - 3; j <= k; j++) if (kl15[j][2] > l4H) l4H = kl15[j][2]; for (let j = k - 11; j <= k - 4; j++) if (kl15[j][2] > pH) pH = kl15[j][2];
      const whVal = +wh[hk], rtVal = +rt[hk], { r: fr, p: pr } = fLast(fp, ts);
      const slc = new Array(290); for (let j = 0; j < 290; j++) { const b = kl15[k - 289 + j]; slc[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }; }
      const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
      const bN = btc15Px.get(ts) || 0, b24 = btc15Px.get(ts - DAY) || 0;
      const ev = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
        candles: slc, fundingRate: fr, fundingVelocity: fr - pr, oiUsd: oi0 || 0, oiChangePct: oiChg1h,
        oiDivergenceBearish: oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96,
        topTraderLongShortRatio: Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0,
        retailLongRatioPct: Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : 50,
        spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false, liqFlushDetected: chg24 <= -14 && oiChg1h <= -8,
        btcRelativeStrengthPct: bN > 0 && b24 > 0 ? chg24 - ((bN - b24) / b24) * 100 : chg24, evaluatedAtMs: ts + M15
      });
      const code = ev.state?.code; if (code !== 'STRONG_LONG' && code !== 'STRONG_SHORT') continue;
      const tp = ev.tradePlan; if (!tp || !(tp.stopLoss > 0 && tp.tp2 > 0)) continue;
      const rawSl = Math.abs(cl - tp.stopLoss) / cl, t1 = Math.abs(tp.tp1 - cl) / cl, t2 = Math.abs(tp.tp2 - cl) / cl;
      const atrFrac = (ev.metrics?.volRegime?.atr || cl * 0.015) / cl;
      const isSL = code === 'STRONG_LONG';

      // C: 15m + 0 CD (only !open on 8h base!) + qv>=500k + |chg|>=5%
      if (openUntilC[code] === undefined || ts >= openUntilC[code]) {
        const b8 = simBars(kl15, fp, k + 1, isSL, rawSl, t1, t2, sym, qv24, atrFrac, M15, { maxH: 8, useBe: true, rtFee: 0.40 });
        openUntilC[code] = b8 ? b8.exitTs : ts + 8 * HOUR;
        stats.C_15m_1hOi_0Cd_500k_5[isSL ? 'SL' : 'SS'].push(ts);
        if (isSL) { for (const [en, cfg] of SL_EXECS) { if (cfg.minFr !== undefined && !(fr * 10000 > cfg.minFr)) continue; const r = simBars(kl15, fp, k + 1, true, rawSl, t1, t2, sym, qv24, atrFrac, M15, cfg); if (r) execOut.C_SL[en].push(r); } }
        else { for (const [en, inv, cfg] of SS_EXECS) { const r = simBars(kl15, fp, k + 1, inv, rawSl, t1, t2, sym, qv24, atrFrac, M15, cfg); if (r) execOut.C_SS[en].push(r); } }
      }
      if (qv24 >= 5e6 && Math.abs(chg24) >= 8) {
        // B: 15m + 0 CD (only !open!) + qv>=5M + |chg|>=8%
        if (openUntilB[code] === undefined || ts >= openUntilB[code]) {
          const b8 = simBars(kl15, fp, k + 1, isSL, rawSl, t1, t2, sym, qv24, atrFrac, M15, { maxH: 8, useBe: true, rtFee: 0.40 });
          openUntilB[code] = b8 ? b8.exitTs : ts + 8 * HOUR;
          stats.B_15m_1hOi_0Cd_5M_8[isSL ? 'SL' : 'SS'].push(ts);
          if (isSL) { avgSlDist15.push(rawSl * 100); for (const [en, cfg] of SL_EXECS) { if (cfg.minFr !== undefined && !(fr * 10000 > cfg.minFr)) continue; const r = simBars(kl15, fp, k + 1, true, rawSl, t1, t2, sym, qv24, atrFrac, M15, cfg); if (r) execOut.B_SL[en].push(r); } }
          else { for (const [en, inv, cfg] of SS_EXECS) { const r = simBars(kl15, fp, k + 1, inv, rawSl, t1, t2, sym, qv24, atrFrac, M15, cfg); if (r) execOut.B_SS[en].push(r); } }
        }
        // D: 15m + 4h CD + qv>=5M + |chg|>=8%
        if (last4h[code] === undefined || ts - last4h[code] >= 4 * HOUR) {
          last4h[code] = ts;
          stats.D_15m_1hOi_4hCd_5M_8[isSL ? 'SL' : 'SS'].push(ts);
        }
      }
    }
  }
}

console.log(`=== C-55: TRUE 15m LIVE PARITY AUDIT (H2_26, ${coins} Binance coins, ${r2(WEEKS)} weeks, scanned=${raw15Bars} bars) ===`);
console.log(`Avg SL distance: 1h=${r2(mean(avgSlDist1h))}% | 15m=${r2(mean(avgSlDist15))}% (live WA_CTRL STRONG_LONG=2.87%!)`);
console.log('\n--- SIGNAL FREQUENCY (trades / week, BINANCE ONLY!) ---');
console.log(`  Live WA_CTRL (3.25d):     SL = 12.9/wk BINANCE (159.2/wk ALL venues: 57 MEXC, 11 GATE, 6 BIN) | SS = 2.2/wk BINANCE (40.9/wk ALL)`);
for (const [k, v] of Object.entries(stats)) {
  console.log(`  ${k.padEnd(24)} | SL=${String(v.SL.length).padStart(4)} (${String(r2(v.SL.length / WEEKS)).padStart(5)}/wk) | SS=${String(v.SS.length).padStart(4)} (${String(r2(v.SS.length / WEEKS)).padStart(5)}/wk)`);
}
for (const [lbl, grp] of [['A: 1h STRONG_LONG', execOut.A_SL], ['B: 15m (5M/8%) STRONG_LONG', execOut.B_SL], ['C: 15m (500k/5%) STRONG_LONG', execOut.C_SL], ['A: 1h STRONG_SHORT', execOut.A_SS], ['B: 15m (5M/8%) STRONG_SHORT', execOut.B_SS], ['C: 15m (500k/5%) STRONG_SHORT', execOut.C_SS]]) {
  console.log(`\n--- ${lbl} ---`);
  for (const [en, arr] of Object.entries(grp)) {
    const s = summ(arr);
    console.log(`  ${en.padEnd(16)} | n=${String(s.n).padStart(4)} (${String(s.perWk ?? 0).padStart(5)}/wk) WR=${String(s.wr ?? '—').padStart(5)}% PF=${String(s.pf ?? '—').padStart(4)} avg=${String(s.avg ?? '—').padStart(6)}% t=${String(s.t ?? '—').padStart(5)} | $${s.eq ?? '—'}(DD${s.dd ?? '—'}%)`);
  }
}
await fs.writeFile(OUT_JSON, JSON.stringify({ coins, weeks: r2(WEEKS), avgSlDist1h: r2(mean(avgSlDist1h)), avgSlDist15: r2(mean(avgSlDist15)), freq: Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, { sl: v.SL.length, slWk: r2(v.SL.length / WEEKS), ss: v.SS.length, ssWk: r2(v.SS.length / WEEKS) }])), exec: Object.fromEntries(Object.entries(execOut).map(([k, g]) => [k, Object.fromEntries(Object.entries(g).map(([e, a]) => [e, summ(a)]))])) }, null, 2) + '\n');
console.log('Saved', OUT_JSON);
