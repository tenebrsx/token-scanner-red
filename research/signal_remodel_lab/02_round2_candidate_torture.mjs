/**
 * Signal Remodel Lab — Round 2: Adversarial Candidate Torture Battery
 * All 12 months of 2026 (184 Binance coins, H1 vs H2, Q1-Q4, EX-TOP-5/10, 0.40% REAL & 0.70% STRESS RT)
 *
 * Battery 1: Inverted STRONG_SHORT (Momentum Breakout LONG)
 * Battery 2: CAPITULATION_FLIP (chg24 <= -15%) — EX-TOP-5/10, SL/TP/Hold grid, Delayed / Limit-Dip Entry
 * Battery 3: SQUEEZE_TRAP as SHORT (with exact historical funding paid!) + regime filters
 * Battery 4: STRONG_LONG Delayed Entry / Limit-Dip Pullback + Wide Hold
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner copy/src/backtest/shadowWalletResMom.js';
import { CONFIG } from '/Users/tenebrisx/Downloads/token-scanner copy/src/config.js';

const CACHE = '/Users/tenebrisx/token_scanner_cache';
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_JSON = '/Users/tenebrisx/Downloads/token-scanner copy/research/signal_remodel_lab/r2_results.json';
const VAULTS = [
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d']
];

const M15 = 900_000, HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const H1_START = Date.UTC(2026, 0, 1);
const Q2_START = Date.UTC(2026, 3, 1);
const H2_START = Date.UTC(2026, 6, 1);
const Q4_START = Date.UTC(2026, 9, 1);
const H2_END   = Date.UTC(2026, 11, 25);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const r2 = (v) => (v == null || !Number.isFinite(v) ? 0 : +v.toFixed(2));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }

function parseFund(arr) {
  const mp = new Map();
  if (!Array.isArray(arr)) return { ts: new Float64Array(0), pref: new Float64Array(1), rates: new Float64Array(0) };
  for (const e of arr) {
    const t = Array.isArray(e) ? +e[0] : +e?.time;
    const r = Array.isArray(e) ? +e[1] : +e?.rate;
    if (t > 0 && Number.isFinite(r)) mp.set(Math.round(t / M1) * M1, r);
  }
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

function getQuarter(ts) {
  if (ts < Q2_START) return 'Q1';
  if (ts < H2_START) return 'Q2';
  if (ts < Q4_START) return 'Q3';
  return 'Q4';
}

function simExec(kl, fp, eIdx, isL, cfg, customEntryPx = null) {
  if (eIdx >= kl.length) return null;
  const ePx = customEntryPx || +kl[eIdx]?.[1];
  if (!(ePx > 0)) return null;
  const eTs = +kl[eIdx][0];
  const slD = cfg.sl;
  const tpD = cfg.tp;
  const stopPx = isL ? ePx * (1 - slD) : ePx * (1 + slD);
  const tpPx = isL ? ePx * (1 + tpD) : ePx * (1 - tpD);
  const maxBars = cfg.maxH * 4;

  for (let f = 0; f < maxBars; f++) {
    const b = kl[eIdx + f]; if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    // Conservative: check stop before TP on same bar
    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const xp = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 0.996 : 1.004);
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      return Math.max(-100, remR + fAcc - cfg.rtFee);
    }
    if (isL ? h >= tpPx : l <= tpPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      return tpD * 100 + fAcc - cfg.rtFee;
    }
  }
  const bEnd = kl[Math.min(kl.length - 1, eIdx + maxBars - 1)];
  const fEnd = (isL ? -1 : 1) * fSum(fp, eTs, +bEnd[0] + M15) * 100;
  const remR = ((isL ? (+bEnd[4] - ePx) : (ePx - +bEnd[4])) / ePx) * 100;
  return Math.max(-100, remR + fEnd - cfg.rtFee);
}

// Find limit-dip fill index (within maxWaitBars) or green reclaim bar
function findLimitDip(kl, startIdx, dipPct, maxWaitBars) {
  const refPx = +kl[startIdx]?.[1];
  if (!(refPx > 0)) return null;
  const target = refPx * (1 - dipPct);
  for (let i = 0; i < maxWaitBars; i++) {
    const b = kl[startIdx + i]; if (!b) break;
    if (+b[3] <= target) return { idx: startIdx + i, px: Math.min(target, +b[1]) };
  }
  return null;
}

function findGreenReclaim(kl, startIdx, maxWaitBars) {
  for (let i = 1; i <= maxWaitBars; i++) {
    const prev = kl[startIdx + i - 1], cur = kl[startIdx + i];
    if (!prev || !cur) break;
    if (+cur[4] > +cur[1] && +cur[4] > +prev[2]) {
      return { idx: startIdx + i + 1, px: +kl[startIdx + i + 1]?.[1] };
    }
  }
  return null;
}

function stats(arr) {
  const v = arr.filter((x) => x != null && Number.isFinite(x));
  if (!v.length) return { n: 0, wr: 0, pf: 0, avg: 0, sum: 0, ex5: 0, ex10: 0 };
  const w = v.filter((x) => x > 0), l = v.filter((x) => x <= 0);
  const gw = w.reduce((s, x) => s + x, 0), gl = Math.abs(l.reduce((s, x) => s + x, 0));
  const sorted = [...v].sort((a, b) => b - a);
  const drop5 = Math.min(5, Math.floor(v.length * 0.2));
  const drop10 = Math.min(10, Math.floor(v.length * 0.25));
  return {
    n: v.length,
    wr: r2((w.length / v.length) * 100),
    pf: gl > 0 ? r2(gw / gl) : 99,
    avg: r2(mean(v)),
    sum: r2(v.reduce((s, x) => s + x, 0)),
    ex5: r2(mean(sorted.slice(drop5))),
    ex10: r2(mean(sorted.slice(drop10)))
  };
}

function fmtRow(lbl, sub, getter) {
  const all = stats(sub.map(getter));
  const h1 = stats(sub.filter((r) => r.half === 'H1').map(getter));
  const h2 = stats(sub.filter((r) => r.half === 'H2').map(getter));
  const q1 = stats(sub.filter((r) => r.q === 'Q1').map(getter));
  const q2 = stats(sub.filter((r) => r.q === 'Q2').map(getter));
  const q3 = stats(sub.filter((r) => r.q === 'Q3').map(getter));
  const q4 = stats(sub.filter((r) => r.q === 'Q4').map(getter));
  const s = (x) => `${x.avg >= 0 ? '+' : ''}${x.avg.toFixed(2)}%`;
  console.log(
    `${lbl.padEnd(32)} | ${String(all.n).padStart(4)}t | WR ${all.wr.toFixed(1).padStart(5)}% | PF ${all.pf.toFixed(2).padStart(5)} | Avg ${s(all).padStart(7)} | EX5 ${s({avg:all.ex5}).padStart(7)} | H1:${h1.pf.toFixed(2)}(${s(h1)}) H2:${h2.pf.toFixed(2)}(${s(h2)}) | Q:${s(q1)}/${s(q2)}/${s(q3)}/${s(q4)}`
  );
  return { all, h1, h2, q: { Q1: q1, Q2: q2, Q3: q3, Q4: q4 } };
}

const t0 = Date.now();
const btcArr = [];
for (const [v] of VAULTS) {
  const k = await readJson(path.join(CACHE, v, 'klines15m', 'BTCUSDT.json'));
  if (Array.isArray(k)) btcArr.push(...k);
}
const btc15 = dedupeSort15m(btcArr), btcPx = new Map();
for (const r of btc15) btcPx.set(r[0], r[4]);

const sSet = new Set();
for (const [v] of VAULTS) {
  for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
    if (!f.endsWith('.json')) continue;
    const s = f.replace('.json', '');
    if (!isExcludedResMomSymbol(s)) sSet.add(s);
  }
}
const syms = [...sSet].sort();

const strongShorts = [], capFlips = [], squeezeTraps = [], strongLongs = [];
let coins = 0;

for (const sym of syms) {
  const klRaw = [], oi = {}, wh = {}, rt = {};
  for (const [v, ms] of VAULTS) {
    const [k, m] = await Promise.all([
      readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)),
      readJson(path.join(CACHE, v, ms, `${sym}.json`))
    ]);
    if (Array.isArray(k)) klRaw.push(...k);
    if (m?.oi1h) Object.assign(oi, m.oi1h);
    if (m?.whale1h) Object.assign(wh, m.whale1h);
    if (m?.retail1h) Object.assign(rt, m.retail1h);
  }
  if (klRaw.length < 3000 || Object.keys(oi).length < 500) continue;
  coins++;
  const fp = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const kl15 = dedupeSort15m(klRaw);
  const px = new Map(), qvPref = new Float64Array(kl15.length + 1);
  // Precompute EMA50 on 15m closes
  const ema50 = new Float64Array(kl15.length);
  const alpha = 2 / 51;
  for (let k = 0; k < kl15.length; k++) {
    px.set(kl15[k][0], kl15[k][4]);
    qvPref[k + 1] = qvPref[k] + kl15[k][6];
    ema50[k] = k === 0 ? kl15[k][4] : alpha * kl15[k][4] + (1 - alpha) * ema50[k - 1];
  }

  const lastCd = {};
  for (let k = 289; k < kl15.length - 300; k++) {
    const ts = kl15[k][0];
    if (ts < H1_START || ts > H2_END) continue;
    const cl = kl15[k][4], p24 = px.get(ts - DAY);
    if (!(cl > 0 && p24 > 0)) continue;
    const chg24 = ((cl - p24) / p24) * 100;
    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 96)];
    if (qv24 < 5e6 || Math.abs(chg24) < 8) continue;

    const hk = Math.floor(ts / HOUR) * HOUR - HOUR;
    const oi0 = +oi[hk], oi1 = +oi[hk - HOUR], oiChg1h = oi0 > 0 && oi1 > 0 ? ((oi0 - oi1) / oi1) * 100 : 0;
    let peakOi = oi0; for (let j = 1; j <= 3; j++) { const v = +oi[hk - j * HOUR]; if (v > peakOi) peakOi = v; }
    let l4H = -Infinity, pH = -Infinity;
    for (let j = k - 3; j <= k; j++) if (kl15[j][2] > l4H) l4H = kl15[j][2];
    for (let j = k - 11; j <= k - 4; j++) if (kl15[j][2] > pH) pH = kl15[j][2];
    const whVal = +wh[hk], rtVal = +rt[hk], { r: fr, p: pr } = fLast(fp, ts);
    const slc = new Array(290);
    for (let j = 0; j < 290; j++) { const b = kl15[k - 289 + j]; slc[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }; }
    const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
    const bN = btcPx.get(ts) || 0, b1h = btcPx.get(ts - HOUR) || 0, b24 = btcPx.get(ts - DAY) || 0;
    const btc1hPct = (bN > 0 && b1h > 0) ? ((bN - b1h) / b1h) * 100 : 0;
    const btc24Pct = (bN > 0 && b24 > 0) ? ((bN - b24) / b24) * 100 : 0;

    const ev = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: slc, fundingRate: fr, fundingVelocity: fr - pr, oiUsd: oi0 || 0, oiChangePct: oiChg1h,
      oiDivergenceBearish: oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96,
      topTraderLongShortRatio: Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0,
      retailLongRatioPct: Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : 50,
      spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false, liqFlushDetected: chg24 <= -14 && oiChg1h <= -8,
      btcRelativeStrengthPct: bN > 0 && b24 > 0 ? chg24 - btc24Pct : chg24, evaluatedAtMs: ts + M15
    });

    const code = ev.state?.code;
    if (!['CAPITULATION_FLIP', 'STRONG_LONG', 'STRONG_SHORT', 'SQUEEZE_TRAP'].includes(code)) continue;
    if ((lastCd[code] || 0) > ts) continue;
    lastCd[code] = ts + 4 * HOUR;

    const half = ts < H2_START ? 'H1' : 'H2';
    const q = getQuarter(ts);
    const atr = ev.metrics?.volRegime?.atr || cl * 0.015;
    const atrSl = Math.min(0.10, (atr / cl) * 2.0);
    const atrTp = (atr / cl) * 3.2;
    const belowEma50 = cl < ema50[k];

    if (code === 'STRONG_SHORT') {
      // Inverted = LONG!
      strongShorts.push({
        sym, ts, half, q, chg24, btc1hPct, btc24Pct, fr, oiChg1h,
        l_atr_8h:   simExec(kl15, fp, k + 1, true, { sl: atrSl, tp: atrTp, maxH: 8,  rtFee: 0.40 }),
        l_atr_8h_s: simExec(kl15, fp, k + 1, true, { sl: atrSl, tp: atrTp, maxH: 8,  rtFee: 0.70 }),
        l_6_15_8h:  simExec(kl15, fp, k + 1, true, { sl: 0.06,  tp: 0.15,  maxH: 8,  rtFee: 0.40 }),
        l_8_20_12h: simExec(kl15, fp, k + 1, true, { sl: 0.08,  tp: 0.20,  maxH: 12, rtFee: 0.40 }),
        l_8_20_24h: simExec(kl15, fp, k + 1, true, { sl: 0.08,  tp: 0.20,  maxH: 24, rtFee: 0.40 }),
        l_12_25_48h:simExec(kl15, fp, k + 1, true, { sl: 0.12,  tp: 0.25,  maxH: 48, rtFee: 0.40 }),
        l_4_12_4h:  simExec(kl15, fp, k + 1, true, { sl: 0.04,  tp: 0.12,  maxH: 4,  rtFee: 0.40 })
      });
    } else if (code === 'CAPITULATION_FLIP') {
      const dip2 = findLimitDip(kl15, k + 1, 0.02, 16);
      const reclaim = findGreenReclaim(kl15, k + 1, 24);
      capFlips.push({
        sym, ts, half, q, chg24, btc1hPct, btc24Pct, fr, oiChg1h,
        c_8_15_24:  simExec(kl15, fp, k + 1, true, { sl: 0.08, tp: 0.15, maxH: 24, rtFee: 0.40 }),
        c_10_20_48: simExec(kl15, fp, k + 1, true, { sl: 0.10, tp: 0.20, maxH: 48, rtFee: 0.40 }),
        c_12_25_48: simExec(kl15, fp, k + 1, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }),
        c_12_25_48s:simExec(kl15, fp, k + 1, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.70 }),
        c_15_30_72: simExec(kl15, fp, k + 1, true, { sl: 0.15, tp: 0.30, maxH: 72, rtFee: 0.40 }),
        c_del1h:    simExec(kl15, fp, k + 5, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }),
        c_del4h:    simExec(kl15, fp, k + 17, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }),
        c_dip2:     dip2 ? simExec(kl15, fp, dip2.idx, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }, dip2.px) : null,
        c_reclaim:  reclaim ? simExec(kl15, fp, reclaim.idx, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }, reclaim.px) : null
      });
    } else if (code === 'SQUEEZE_TRAP') {
      const m = ev.metrics;
      const struct = m.structure || {};
      const volReg = m.volRegime || {};
      const isBlockedSL =
        cvd >= 10 &&
        (struct.bosBullish || volReg.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') &&
        fr <= 0.00025 &&
        ev.longScore >= CONFIG.thresholds.highConvictionScore;
      squeezeTraps.push({
        sym, ts, half, q, chg24, btc1hPct, btc24Pct, fr, oiChg1h, belowEma50, isBlockedSL,
        s_6_12_8h:   simExec(kl15, fp, k + 1, false, { sl: 0.06, tp: 0.12, maxH: 8,  rtFee: 0.40 }),
        s_8_16_24h:  simExec(kl15, fp, k + 1, false, { sl: 0.08, tp: 0.16, maxH: 24, rtFee: 0.40 }),
        s_8_16_24hs: simExec(kl15, fp, k + 1, false, { sl: 0.08, tp: 0.16, maxH: 24, rtFee: 0.70 }),
        s_12_25_48h: simExec(kl15, fp, k + 1, false, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }),
        s_raw24_nof: (() => {
          const ePx = +kl15[k + 1]?.[1], xPx = +kl15[k + 96]?.[4];
          return ePx > 0 && xPx > 0 ? ((ePx - xPx) / ePx) * 100 - 0.40 : null;
        })()
      });
    } else if (code === 'STRONG_LONG') {
      const dip2 = findLimitDip(kl15, k + 1, 0.02, 24);
      strongLongs.push({
        sym, ts, half, q, chg24, btc1hPct, btc24Pct, fr,
        sl_t0_48:   simExec(kl15, fp, k + 1, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }),
        sl_t0_72:   simExec(kl15, fp, k + 1, true, { sl: 0.15, tp: 0.30, maxH: 72, rtFee: 0.40 }),
        sl_del4h:   simExec(kl15, fp, k + 17, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }),
        sl_dip2:    dip2 ? simExec(kl15, fp, dip2.idx, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }, dip2.px) : null
      });
    }
  }
}

console.log(`=== ROUND 2: ADVERSARIAL CANDIDATE TORTURE (${coins} coins, 12M 2026, ${((Date.now() - t0) / 1000).toFixed(1)}s) ===\n`);
const out = {};

console.log('--- BATTERY 1: INVERTED STRONG_SHORT (MOMENTUM BREAKOUT LONG) ---');
out.b1 = {
  atr8h:     fmtRow('INV_SS ATR SL/TP 8h (0.40%)',     strongShorts, (r) => r.l_atr_8h),
  atr8hS:    fmtRow('INV_SS ATR SL/TP 8h STRESS 0.70', strongShorts, (r) => r.l_atr_8h_s),
  s4_12_4h:  fmtRow('INV_SS SL4/TP12 4h',              strongShorts, (r) => r.l_4_12_4h),
  s6_15_8h:  fmtRow('INV_SS SL6/TP15 8h',              strongShorts, (r) => r.l_6_15_8h),
  s8_20_12h: fmtRow('INV_SS SL8/TP20 12h',             strongShorts, (r) => r.l_8_20_12h),
  s8_20_24h: fmtRow('INV_SS SL8/TP20 24h',             strongShorts, (r) => r.l_8_20_24h),
  s12_25_48: fmtRow('INV_SS SL12/TP25 48h',            strongShorts, (r) => r.l_12_25_48h),
  btc1hPos:  fmtRow('INV_SS SL8/TP20 12h (btc1h>0)',   strongShorts.filter((r) => r.btc1hPct > 0), (r) => r.l_8_20_12h),
  btc24Pos:  fmtRow('INV_SS SL8/TP20 12h (btc24>0)',   strongShorts.filter((r) => r.btc24Pct > 0), (r) => r.l_8_20_12h),
  oiPos:     fmtRow('INV_SS SL8/TP20 12h (oiChg>0)',   strongShorts.filter((r) => r.oiChg1h > 0), (r) => r.l_8_20_12h)
};

console.log('\n--- BATTERY 2: CAPITULATION_FLIP (chg24 <= -15%) GRID + DELAYED ENTRY ---');
const cap15 = capFlips.filter((r) => r.chg24 <= -15);
const cap15Btc = cap15.filter((r) => r.btc1hPct > -0.5);
out.b2 = {
  c8_15_24:   fmtRow('CAP15 SL8/TP15 24h',             cap15, (r) => r.c_8_15_24),
  c10_20_48:  fmtRow('CAP15 SL10/TP20 48h',            cap15, (r) => r.c_10_20_48),
  c12_25_48:  fmtRow('CAP15 SL12/TP25 48h (0.40%)',    cap15, (r) => r.c_12_25_48),
  c12_25_48s: fmtRow('CAP15 SL12/TP25 48h STRESS',     cap15, (r) => r.c_12_25_48s),
  c15_30_72:  fmtRow('CAP15 SL15/TP30 72h',            cap15, (r) => r.c_15_30_72),
  c_del1h:    fmtRow('CAP15 Delay +1h (SL12/TP25)',    cap15, (r) => r.c_del1h),
  c_del4h:    fmtRow('CAP15 Delay +4h (SL12/TP25)',    cap15, (r) => r.c_del4h),
  c_dip2:     fmtRow('CAP15 Limit -2% Dip (4h wait)',  cap15, (r) => r.c_dip2),
  c_reclaim:  fmtRow('CAP15 Green Reclaim (6h wait)',  cap15, (r) => r.c_reclaim),
  c_btc:      fmtRow('CAP15+btc1h>-0.5 SL12/TP25',     cap15Btc, (r) => r.c_12_25_48),
  c_btc_s:    fmtRow('CAP15+btc1h>-0.5 STRESS 0.70',   cap15Btc, (r) => r.c_12_25_48s),
  c_btc_del1: fmtRow('CAP15+btc1h>-0.5 Delay +1h',     cap15Btc, (r) => r.c_del1h)
};

console.log('\n--- BATTERY 3: SQUEEZE_TRAP AS SHORT (WITH EXACT HISTORICAL FUNDING PAID) ---');
out.b3 = {
  all_8h:     fmtRow('SQ_SHORT ALL SL6/TP12 8h',       squeezeTraps, (r) => r.s_6_12_8h),
  all_24h:    fmtRow('SQ_SHORT ALL SL8/TP16 24h',      squeezeTraps, (r) => r.s_8_16_24h),
  all_24hs:   fmtRow('SQ_SHORT ALL SL8/TP16 STRESS',   squeezeTraps, (r) => r.s_8_16_24hs),
  all_48h:    fmtRow('SQ_SHORT ALL SL12/TP25 48h',     squeezeTraps, (r) => r.s_12_25_48h),
  all_nof:    fmtRow('SQ_SHORT ALL Raw24h (NO FUND)',  squeezeTraps, (r) => r.s_raw24_nof),
  blkSL_24:   fmtRow('SQ_SHORT BlockedSL SL8/TP16',    squeezeTraps.filter((r) => r.isBlockedSL), (r) => r.s_8_16_24h),
  bleed_24:   fmtRow('SQ_SHORT chg24<0 SL8/TP16 24h',  squeezeTraps.filter((r) => r.chg24 < 0), (r) => r.s_8_16_24h),
  pump_24:    fmtRow('SQ_SHORT chg24>0 SL8/TP16 24h',  squeezeTraps.filter((r) => r.chg24 > 0), (r) => r.s_8_16_24h),
  ema_24:     fmtRow('SQ_SHORT <EMA50 SL8/TP16 24h',   squeezeTraps.filter((r) => r.belowEma50), (r) => r.s_8_16_24h),
  btcNeg_24:  fmtRow('SQ_SHORT btc24<0 SL8/TP16 24h',  squeezeTraps.filter((r) => r.btc24Pct < 0), (r) => r.s_8_16_24h),
  combo_24:   fmtRow('SQ_SHORT <EMA50 & btc24<0 24h',  squeezeTraps.filter((r) => r.belowEma50 && r.btc24Pct < 0), (r) => r.s_8_16_24h),
  combo_8h:   fmtRow('SQ_SHORT <EMA50 & btc24<0 8h',   squeezeTraps.filter((r) => r.belowEma50 && r.btc24Pct < 0), (r) => r.s_6_12_8h)
};

console.log('\n--- BATTERY 4: STRONG_LONG DELAYED ENTRY / PULLBACK RESCUE ---');
out.b4 = {
  t0_48:   fmtRow('STRONG_LONG t=0 SL12/TP25 48h',     strongLongs, (r) => r.sl_t0_48),
  t0_72:   fmtRow('STRONG_LONG t=0 SL15/TP30 72h',     strongLongs, (r) => r.sl_t0_72),
  del4h:   fmtRow('STRONG_LONG Delay +4h SL12/TP25',   strongLongs, (r) => r.sl_del4h),
  dip2:    fmtRow('STRONG_LONG Limit -2% Dip (6h)',    strongLongs, (r) => r.sl_dip2)
};

await fs.writeFile(OUT_JSON, JSON.stringify({ generatedAt: new Date().toISOString(), coins, out }, null, 2));
console.log(`\nSaved Round 2 JSON to ${OUT_JSON}`);
