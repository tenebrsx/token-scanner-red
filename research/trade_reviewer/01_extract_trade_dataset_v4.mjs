/**
 * Trade Reviewer Engine v4 — Dataset Extractor
 * Preserves exact v2/v3 LONG (23,770) + SQ_BLEED SHORT (468) pools and ret_none / eb_none,
 * while adding:
 *   1. Strictly causal btc4h return (BTCUSDT 4h return up to signalBar close) for BTC macro-flush throttle.
 *   2. Market + Causal Breakeven Ratchet (+6.0% MFE -> ratchet SL to entry * 1.006 L / 0.994 S on subsequent bars).
 *   3. Bullish Confirmation Buy-Stop Entry for LONGs:
 *        - stopPrice = signalClose * 1.0075 (+0.75%), 4-bar TTL
 *        - Triggered when subsequent bar.high >= stopPrice; fillPrice = max(bar.open, stopPrice)
 *        - Symmetrical TP (+25%) / SL (-12%) recalculated from actual fillPrice
 *        - On fill bar: check fill-bar low for SL after fill (no TP on fill bar); record fillBarSl flag
 *        - TAKER fees (0.40% RT REAL baked in; STRESS adds +0.30% in Python -> 0.70% RT)
 *        - Simulated both WITHOUT BE ratchet (v4-A) and WITH BE ratchet (v4-D).
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner copy/src/backtest/shadowWalletResMom.js';
import { CONFIG } from '/Users/tenebrisx/Downloads/token-scanner copy/src/config.js';

const CACHE = '/Users/tenebrisx/token_scanner_cache';
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_CSV = '/Users/tenebrisx/Downloads/token-scanner copy/research/trade_reviewer/dataset_18m_v4.csv';
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d']
];

const M15 = 900_000, HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const START_25H2 = Date.UTC(2025, 6, 1);
const END_26H2   = Date.UTC(2026, 11, 25);

const r4 = (v) => (v == null || !Number.isFinite(v) ? 0 : +v.toFixed(4));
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

function dedupeSortKlines(arr) {
  const mp = new Map();
  for (const r of arr) {
    const t = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (t > 0 && c > 0) mp.set(t, [t, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

/**
 * Market simulation with optional causal BE ratchet (+6.0% MFE -> ratchet SL to +0.6% on subsequent bars).
 * SL checked strictly before TP; BE ratchet checked strictly AFTER SL/TP on each bar (zero intra-bar lookahead).
 */
function simMarket(kl, fp, eIdx, isL, sl, tp, maxH, useBe = false) {
  if (eIdx >= kl.length) return null;
  const ePx = +kl[eIdx]?.[1];
  if (!(ePx > 0)) return null;
  const eTs = +kl[eIdx][0];
  let stopPx = isL ? ePx * (1 - sl) : ePx * (1 + sl);
  const tpPx = isL ? ePx * (1 + tp) : ePx * (1 - tp);
  const beTrigPx = isL ? ePx * 1.06 : ePx * 0.94;
  const beStopPx = isL ? ePx * 1.006 : ePx * 0.994;
  const maxBars = maxH * 4;
  let beArmed = false;

  for (let f = 0; f < maxBars; f++) {
    const b = kl[eIdx + f]; if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];

    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const xp = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 0.996 : 1.004);
      const r = Math.max(-100, ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100 + fAcc - 0.40);
      return { ret: r, exitBar: f + 1 };
    }
    if (isL ? h >= tpPx : l <= tpPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      return { ret: tp * 100 + fAcc - 0.40, exitBar: f + 1 };
    }
    if (useBe && !beArmed && (isL ? h >= beTrigPx : l <= beTrigPx)) {
      beArmed = true;
      stopPx = beStopPx;
    }
  }
  const lastIdx = Math.min(kl.length - 1, eIdx + maxBars - 1);
  const bEnd = kl[lastIdx];
  const fEnd = (isL ? -1 : 1) * fSum(fp, eTs, +bEnd[0] + M15) * 100;
  const r = Math.max(-100, ((isL ? (+bEnd[4] - ePx) : (ePx - +bEnd[4])) / ePx) * 100 + fEnd - 0.40);
  return { ret: r, exitBar: lastIdx - eIdx + 1 };
}

/**
 * Bullish Confirmation Buy-Stop Entry for LONGs:
 *   - stopPrice = signalClose * (1 + stopPct) (+0.75%), 4-bar TTL
 *   - Triggered when subsequent bar.high >= stopPrice
 *   - fillPrice = max(bar.open, stopPrice) (TAKER fees: 0.40% RT REAL)
 *   - Symmetrical TP (+25%) / SL (-12%) recalculated from actual fillPrice
 *   - On fill bar: check fill bar's low for SL after fill (no TP on fill bar); optional BE ratchet arms after SL check for subsequent bars
 */
function simBuyStopLong(kl, fp, signalIdx, signalClose, stopPct, ttlBars, sl, tp, maxH, useBe = false) {
  const trigPx = signalClose * (1 + stopPct);
  let fillOffset = -1;
  for (let w = 1; w <= ttlBars; w++) {
    const b = kl[signalIdx + w];
    if (!b) break;
    if (+b[2] >= trigPx) {
      fillOffset = w;
      break;
    }
  }
  if (fillOffset < 0) {
    return { trig: 0, fillBar: 0, fbarSl: 0, exitBar: ttlBars, ret: 0 };
  }

  const fillIdx = signalIdx + fillOffset;
  const b0 = kl[fillIdx];
  const fillTs = +b0[0];
  const fillPx = Math.max(+b0[1], trigPx);
  let stopPx = fillPx * (1 - sl);
  const tpPx = fillPx * (1 + tp);
  const beTrigPx = fillPx * 1.06;
  const beStopPx = fillPx * 1.006;
  const maxBars = maxH * 4;
  let beArmed = false;

  // Fill bar (f = 0): check low for SL after fill; do NOT allow TP on fill bar
  {
    const l0 = +b0[3], h0 = +b0[2];
    if (l0 <= stopPx) {
      const fAcc = -fSum(fp, fillTs, fillTs) * 100;
      const xp = stopPx * 0.996;
      const r = Math.max(-100, ((xp - fillPx) / fillPx) * 100 + fAcc - 0.40);
      return { trig: 1, fillBar: fillOffset, fbarSl: 1, exitBar: fillOffset, ret: r };
    }
    if (useBe && h0 >= beTrigPx) {
      beArmed = true;
      stopPx = beStopPx;
    }
  }

  // Subsequent bars f = 1 .. maxBars - 1
  for (let f = 1; f < maxBars; f++) {
    const b = kl[fillIdx + f];
    if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (l <= stopPx) {
      const fAcc = -fSum(fp, fillTs, bt) * 100;
      const xp = Math.min(stopPx, o) * 0.996;
      const r = Math.max(-100, ((xp - fillPx) / fillPx) * 100 + fAcc - 0.40);
      return { trig: 1, fillBar: fillOffset, fbarSl: 0, exitBar: fillOffset + f, ret: r };
    }
    if (h >= tpPx) {
      const fAcc = -fSum(fp, fillTs, bt) * 100;
      return { trig: 1, fillBar: fillOffset, fbarSl: 0, exitBar: fillOffset + f, ret: tp * 100 + fAcc - 0.40 };
    }
    if (useBe && !beArmed && h >= beTrigPx) {
      beArmed = true;
      stopPx = beStopPx;
    }
  }

  const lastIdx = Math.min(kl.length - 1, fillIdx + maxBars - 1);
  const bEnd = kl[lastIdx];
  const fEnd = -fSum(fp, fillTs, +bEnd[0] + M15) * 100;
  const r = Math.max(-100, ((+bEnd[4] - fillPx) / fillPx) * 100 + fEnd - 0.40);
  return { trig: 1, fillBar: fillOffset, fbarSl: 0, exitBar: lastIdx - signalIdx, ret: r };
}

const t0 = Date.now();
const btcArr = [];
for (const [v] of VAULTS) {
  const k = await readJson(path.join(CACHE, v, 'klines15m', 'BTCUSDT.json'));
  if (Array.isArray(k)) btcArr.push(...k);
}
const btc15 = dedupeSortKlines(btcArr);
const btcPx = new Map(), btcEma7 = new Map(), btcEma30 = new Map();
let e7 = 0, e30 = 0;
const a7 = 2 / (7 * 96 + 1), a30 = 2 / (30 * 96 + 1);
for (let i = 0; i < btc15.length; i++) {
  const ts = btc15[i][0], cl = btc15[i][4];
  e7 = i === 0 ? cl : a7 * cl + (1 - a7) * e7;
  e30 = i === 0 ? cl : a30 * cl + (1 - a30) * e30;
  btcPx.set(ts, cl); btcEma7.set(ts, e7); btcEma30.set(ts, e30);
}

const sSet = new Set();
for (const [v] of VAULTS) {
  try {
    for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
      if (!f.endsWith('.json')) continue;
      const s = f.replace('.json', '');
      if (!isExcludedResMomSymbol(s)) sSet.add(s);
    }
  } catch {}
}
const syms = [...sSet].sort();

const HEADER = [
  'sym','ts','ym','side','state',
  'longScore','shortScore','chg24','chg4h','chg1h','qv24Log','btc1h','btc24','btc7d','btcVsEma7','btcVsEma30','rsBtc',
  'frBps','fVelBps','oiChg1h','oiDiv','whaleLS','retailLong','cvd','zScore','stretch','rsi14','atrPct','bbWidth','distEma7d',
  'belowVwap','inAirPocket','bosBull','bosBear','chochBear','sfpHi','sfpLo','wickAbs','isSqueeze',
  'btc4h',
  'ret_none','eb_none',
  'ret_mkt_be','eb_mkt_be',
  'trig_stop','fb_stop','fbar_sl_stop','eb_stop','ret_stop',
  'eb_stop_be','ret_stop_be'
].join(',');

const rows = [HEADER];
let coins = 0, nL = 0, nSq = 0;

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
  const kl15 = dedupeSortKlines(klRaw);
  const px = new Map(), qvPref = new Float64Array(kl15.length + 1), ema7 = new Float64Array(kl15.length);
  for (let k = 0; k < kl15.length; k++) {
    px.set(kl15[k][0], kl15[k][4]);
    qvPref[k + 1] = qvPref[k] + kl15[k][6];
    ema7[k] = k === 0 ? kl15[k][4] : a7 * kl15[k][4] + (1 - a7) * ema7[k - 1];
  }

  let lastL = 0, lastSq = 0;
  for (let k = 289; k < kl15.length - 200; k++) {
    const ts = kl15[k][0];
    if (ts < START_25H2 || ts > END_26H2) continue;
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
    const bN = btcPx.get(ts) || 0, b1 = btcPx.get(ts - HOUR) || 0, b4 = btcPx.get(ts - 4 * HOUR) || 0, b24 = btcPx.get(ts - DAY) || 0, b7 = btcPx.get(ts - 7 * DAY) || 0;
    const btc1h = bN && b1 ? ((bN - b1) / b1) * 100 : 0;
    const btc4h = bN && b4 ? ((bN - b4) / b4) * 100 : 0;
    const btc24 = bN && b24 ? ((bN - b24) / b24) * 100 : 0;
    const btc7d = bN && b7 ? ((bN - b7) / b7) * 100 : 0;
    const bE7 = btcEma7.get(ts) || bN, bE30 = btcEma30.get(ts) || bN;
    const btcVsEma30 = bE30 > 0 ? ((bN - bE30) / bE30) * 100 : 0;

    const ev = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: slc, fundingRate: fr, fundingVelocity: fr - pr, oiUsd: oi0 || 0, oiChangePct: oiChg1h,
      oiDivergenceBearish: oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96,
      topTraderLongShortRatio: Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0,
      retailLongRatioPct: Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : 50,
      spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false, liqFlushDetected: chg24 <= -14 && oiChg1h <= -8,
      btcRelativeStrengthPct: bN > 0 && b24 > 0 ? chg24 - btc24 : chg24, evaluatedAtMs: ts + M15
    });

    const code = ev.state?.code || 'CHOP_NO_TRADE';
    const m = ev.metrics, st = m.structure || {}, vr = m.volRegime || {}, vp = m.volumeProfile || {};
    const isBlockedSL =
      code === 'SQUEEZE_TRAP' &&
      cvd >= 10 &&
      (st.bosBullish || vr.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') &&
      fr <= 0.00025 &&
      ev.longScore >= CONFIG.thresholds.highConvictionScore;

    const wantLong = (ev.longScore >= 58 || code === 'CAPITULATION_FLIP' || code === 'STRONG_LONG') && ts >= lastL;
    const wantSqBleed = (code === 'SQUEEZE_TRAP' && chg24 < 0 && !isBlockedSL && btcVsEma30 < 0) && ts >= lastSq;
    if (!wantLong && !wantSqBleed) continue;

    const p4h = kl15[k - 16]?.[4] || cl, p1h = kl15[k - 4]?.[4] || cl;
    const ym = new Date(ts).toISOString().slice(0, 7);
    const common = [
      ev.longScore, ev.shortScore, r4(chg24), r4(((cl - p4h) / p4h) * 100), r4(((cl - p1h) / p1h) * 100),
      r4(Math.log10(Math.max(1, qv24))), r4(btc1h), r4(btc24), r4(btc7d),
      r4(bE7 > 0 ? ((bN - bE7) / bE7) * 100 : 0), r4(btcVsEma30),
      r4(m.btcRelativeStrengthPct), r4(fr * 10000), r4((fr - pr) * 10000), r4(oiChg1h),
      m.oiDivergenceBearish ? 1 : 0, r4(Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0),
      r4(Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : 50), r4(cvd),
      r4(m.zScore), r4(m.stretchPct), r4(m.rsi14), r4(vr.atr > 0 ? (vr.atr / cl) * 100 : 1.5),
      r4(vr.bbWidthPct), r4(ema7[k] > 0 ? ((cl - ema7[k]) / ema7[k]) * 100 : 0),
      cl < m.vwap ? 1 : 0, vp.inAirPocket ? 1 : 0, st.bosBullish ? 1 : 0, st.bosBearish ? 1 : 0,
      st.chochBearish ? 1 : 0, st.sfpHigh ? 1 : 0, st.sfpLow ? 1 : 0, st.upperWickAbsorption ? 1 : 0, vr.isSqueeze ? 1 : 0,
      r4(btc4h)
    ];

    if (wantLong) {
      lastL = ts + 8 * HOUR;
      const eMkt = simMarket(kl15, fp, k + 1, true, 0.12, 0.25, 48, false);
      if (eMkt) {
        const eMktBe = simMarket(kl15, fp, k + 1, true, 0.12, 0.25, 48, true);
        const eStop = simBuyStopLong(kl15, fp, k, cl, 0.0075, 4, 0.12, 0.25, 48, false);
        const eStopBe = simBuyStopLong(kl15, fp, k, cl, 0.0075, 4, 0.12, 0.25, 48, true);
        nL++;
        rows.push([
          sym, ts, ym, 'LONG', code, ...common,
          r4(eMkt.ret), eMkt.exitBar,
          r4(eMktBe.ret), eMktBe.exitBar,
          eStop.trig, eStop.fillBar, eStop.fbarSl, eStop.exitBar, r4(eStop.ret),
          eStopBe.exitBar, r4(eStopBe.ret)
        ].join(','));
      }
    }
    if (wantSqBleed) {
      lastSq = ts + 4 * HOUR;
      const eMkt = simMarket(kl15, fp, k + 1, false, 0.08, 0.16, 24, false);
      if (eMkt) {
        const eMktBe = simMarket(kl15, fp, k + 1, false, 0.08, 0.16, 24, true);
        nSq++;
        rows.push([
          sym, ts, ym, 'SQ_BLEED', code, ...common,
          r4(eMkt.ret), eMkt.exitBar,
          r4(eMktBe.ret), eMktBe.exitBar,
          1, 0, 0, eMkt.exitBar, r4(eMkt.ret),
          eMktBe.exitBar, r4(eMktBe.ret)
        ].join(','));
      }
    }
  }
}

await fs.mkdir(path.dirname(OUT_CSV), { recursive: true });
await fs.writeFile(OUT_CSV, rows.join('\n'));
console.log(`Extracted ${nL} LONG + ${nSq} SQ_BLEED SHORT = ${nL + nSq} trades across ${coins} coins in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${OUT_CSV}`);
