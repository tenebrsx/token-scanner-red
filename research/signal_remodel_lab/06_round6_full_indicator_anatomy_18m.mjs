/**
 * Signal Remodel Lab — Round 6: Full Indicator-by-Indicator Winner-vs-Dud Anatomy (ALL 18 MONTHS: 25H2 + 26H1 + 26H2)
 *
 * Goal: Do NOT kill frequency. Inspect ALL 7 states (including previously untested NEAR_EXHAUSTION & HOLD_TRAIL,
 * plus relaxed STRONG_LONG / STRONG_SHORT score >= 60) and systematically score EVERY indicator computed by
 * stateMachine.js / indicators.js / microstructure.js to see which exact indicators separate WINNERS from DUDS
 * consistently across 25H2, 26H1, AND 26H2!
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner copy/src/backtest/shadowWalletResMom.js';

const CACHE = '/Users/tenebrisx/token_scanner_cache';
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_JSON = '/Users/tenebrisx/Downloads/token-scanner copy/research/signal_remodel_lab/r6_indicator_anatomy.json';
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d']
];

const M15 = 900_000, HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const START_25H2 = Date.UTC(2025, 6, 1);
const START_26H1 = Date.UTC(2026, 0, 1);
const START_26H2 = Date.UTC(2026, 6, 1);
const END_26H2   = Date.UTC(2026, 11, 25);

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

function dedupeSortKlines(arr) {
  const mp = new Map();
  for (const r of arr) {
    const t = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (t > 0 && c > 0) mp.set(t, [t, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

function getPeriod(ts) { return ts < START_26H1 ? '25H2' : (ts < START_26H2 ? '26H1' : '26H2'); }

function simExec(kl, fp, eIdx, isL, sl, tp, maxH, rtFee = 0.40) {
  if (eIdx >= kl.length) return null;
  const ePx = +kl[eIdx]?.[1];
  if (!(ePx > 0)) return null;
  const eTs = +kl[eIdx][0];
  const stopPx = isL ? ePx * (1 - sl) : ePx * (1 + sl);
  const tpPx = isL ? ePx * (1 + tp) : ePx * (1 - tp);
  const maxBars = maxH * 4;
  for (let f = 0; f < maxBars; f++) {
    const b = kl[eIdx + f]; if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const xp = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 0.996 : 1.004);
      return Math.max(-100, ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100 + fAcc - rtFee);
    }
    if (isL ? h >= tpPx : l <= tpPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      return tp * 100 + fAcc - rtFee;
    }
  }
  const bEnd = kl[Math.min(kl.length - 1, eIdx + maxBars - 1)];
  const fEnd = (isL ? -1 : 1) * fSum(fp, eTs, +bEnd[0] + M15) * 100;
  return Math.max(-100, ((isL ? (+bEnd[4] - ePx) : (ePx - +bEnd[4])) / ePx) * 100 + fEnd - rtFee);
}

function stats(arr) {
  const v = arr.filter((x) => x != null && Number.isFinite(x));
  if (!v.length) return { n: 0, wr: 0, pf: 0, avg: 0 };
  const w = v.filter((x) => x > 0), l = v.filter((x) => x <= 0);
  const gw = w.reduce((s, x) => s + x, 0), gl = Math.abs(l.reduce((s, x) => s + x, 0));
  return { n: v.length, wr: r2((w.length / v.length) * 100), pf: gl > 0 ? r2(gw / gl) : 99, avg: r2(mean(v)) };
}

function fmtRow(lbl, sub, key) {
  const all = stats(sub.map((r) => r[key]));
  const p25 = stats(sub.filter((r) => r.period === '25H2').map((r) => r[key]));
  const p26a = stats(sub.filter((r) => r.period === '26H1').map((r) => r[key]));
  const p26b = stats(sub.filter((r) => r.period === '26H2').map((r) => r[key]));
  const s = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(2)}%`;
  const all3 = (p25.avg > 0 && p26a.avg > 0 && p26b.avg > 0) ? ' ★3/3' : ((p25.avg > 0) + (p26a.avg > 0) + (p26b.avg > 0) === 2 ? '  2/3' : '');
  console.log(
    `${lbl.padEnd(36)} | ${String(all.n).padStart(5)}t | WR ${all.wr.toFixed(1).padStart(5)}% | PF ${all.pf.toFixed(2).padStart(5)} | Avg ${s(all.avg).padStart(7)} | 25H2:${p25.pf.toFixed(2)}(${s(p25.avg)}) | 26H1:${p26a.pf.toFixed(2)}(${s(p26a.avg)}) | 26H2:${p26b.pf.toFixed(2)}(${s(p26b.avg)})${all3}`
  );
  return { all, p25, p26a, p26b };
}

const t0 = Date.now();
const btcArr = [];
for (const [v] of VAULTS) {
  const k = await readJson(path.join(CACHE, v, 'klines15m', 'BTCUSDT.json'));
  if (Array.isArray(k)) btcArr.push(...k);
}
const btc15 = dedupeSortKlines(btcArr), btcPx = new Map();
for (const r of btc15) btcPx.set(r[0], r[4]);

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

const stateRecs = [];
const longPool = [];  // All bars where longScore >= 58 (high-frequency pool!)
const shortPool = []; // All bars where shortScore >= 58 (high-frequency pool!)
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
  const kl15 = dedupeSortKlines(klRaw);
  const px = new Map(), qvPref = new Float64Array(kl15.length + 1);
  for (let k = 0; k < kl15.length; k++) { px.set(kl15[k][0], kl15[k][4]); qvPref[k + 1] = qvPref[k] + kl15[k][6]; }

  const lastCd = {};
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
    const bN = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0;
    const btc24Pct = bN && b24 ? ((bN - b24) / b24) * 100 : 0;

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
    const m = ev.metrics, st = m.structure || {}, vr = m.volRegime || {}, vp = m.volumeProfile || {};
    const period = getPeriod(ts);
    const atrPct = vr.atr > 0 ? (vr.atr / cl) * 100 : 1.5;
    const feat = {
      period, code, chg24, btc24Pct, rs: m.btcRelativeStrengthPct,
      fr, fVel: fr - pr, oiChg: oiChg1h, oiDiv: m.oiDivergenceBearish,
      wh: Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0,
      rt: Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : 50,
      cvd, z: m.zScore, stretch: m.stretchPct, rsi: m.rsi14,
      atrPct, bbW: vr.bbWidthPct, isSq: vr.isSqueeze,
      inAir: vp.inAirPocket, belowVwap: cl < m.vwap,
      bosBull: st.bosBullish, bosBear: st.bosBearish, chochBear: st.chochBearish,
      sfpHi: st.sfpHigh, sfpLo: st.sfpLow, wickAbs: st.upperWickAbsorption,
      trend: st.trend, quad: ev.quadrant?.code,
      lScore: ev.longScore, sScore: ev.shortScore
    };

    // 1. Track ALL 7 engine states (8h cooldown per state)
    if (code !== 'CHOP_NO_TRADE' && code !== 'FORCE_EXIT' && (lastCd[code] || 0) <= ts) {
      lastCd[code] = ts + 8 * HOUR;
      const isL = ['CAPITULATION_FLIP', 'STRONG_LONG', 'HOLD_TRAIL'].includes(code);
      stateRecs.push({
        ...feat, isL,
        r8:  simExec(kl15, fp, k + 1, isL, 0.06, 0.12, 8,  0.40),
        r24: simExec(kl15, fp, k + 1, isL, 0.08, 0.16, 24, 0.40),
        r48: simExec(kl15, fp, k + 1, isL, 0.12, 0.25, 48, 0.40)
      });
    }

    // 2. High-frequency SHORT pool (shortScore >= 58, 8h cooldown)
    if (ev.shortScore >= 58 && (lastCd['SPOOL'] || 0) <= ts) {
      lastCd['SPOOL'] = ts + 8 * HOUR;
      shortPool.push({
        ...feat,
        r8:  simExec(kl15, fp, k + 1, false, 0.06, 0.12, 8,  0.40),
        r24: simExec(kl15, fp, k + 1, false, 0.08, 0.16, 24, 0.40),
        r48: simExec(kl15, fp, k + 1, false, 0.12, 0.25, 48, 0.40)
      });
    }

    // 3. High-frequency LONG pool (longScore >= 58, 8h cooldown)
    if (ev.longScore >= 58 && (lastCd['LPOOL'] || 0) <= ts) {
      lastCd['LPOOL'] = ts + 8 * HOUR;
      longPool.push({
        ...feat,
        r8:  simExec(kl15, fp, k + 1, true, 0.06, 0.12, 8,  0.40),
        r24: simExec(kl15, fp, k + 1, true, 0.08, 0.16, 24, 0.40),
        r48: simExec(kl15, fp, k + 1, true, 0.12, 0.25, 48, 0.40)
      });
    }
  }
}

console.log(`=== ROUND 6: FULL INDICATOR-BY-INDICATOR ANATOMY (18M: 25H2 + 26H1 + 26H2, ${coins} coins, ${((Date.now() - t0) / 1000).toFixed(1)}s) ===\n`);

console.log('--- PART A: ALL 7 ENGINE STATES (SL8/TP16 24h, 0.40% RT) ---');
const statesOut = {};
for (const c of ['CAPITULATION_FLIP', 'STRONG_LONG', 'HOLD_TRAIL', 'STRONG_SHORT', 'FLIP_SHORT', 'NEAR_EXHAUSTION', 'SQUEEZE_TRAP']) {
  statesOut[c] = fmtRow(`STATE: ${c}`, stateRecs.filter((r) => r.code === c), 'r24');
}

console.log(`\n--- PART B: SHORT POOL INDICATOR SCAN (shortScore >= 58, n=${shortPool.length}, SL8/TP16 24h, 0.40% RT) ---`);
const sTests = [
  ['BASELINE: ALL shortScore>=58',      () => true],
  ['shortScore >= 65',                  (r) => r.sScore >= 65],
  ['shortScore >= 75 (STRONG)',         (r) => r.sScore >= 75],
  ['chg24 >= +15% (Pump Fade)',         (r) => r.chg24 >= 15],
  ['chg24 >= +25% (Parabolic Fade)',    (r) => r.chg24 >= 25],
  ['chg24 <= -8% (Breakdown Short)',    (r) => r.chg24 <= -8],
  ['funding > +0.01% (Pos Fund)',       (r) => r.fr > 0.0001],
  ['funding >= +0.05% (Ext Pos Fund)',  (r) => r.fr >= 0.0005],
  ['funding < -0.05% (Neg Fund)',       (r) => r.fr < -0.0005],
  ['funding <= -0.15% (Deep Neg)',      (r) => r.fr <= -0.0015],
  ['zScore >= 1.5 (Overextended)',      (r) => r.z >= 1.5],
  ['zScore >= 2.2 (Extreme Z)',         (r) => r.z >= 2.2],
  ['zScore <= -1.0 (Below VWAP Z)',     (r) => r.z <= -1.0],
  ['RSI14 >= 70 (Overbought)',          (r) => r.rsi >= 70],
  ['RSI14 <= 35 (Oversold)',            (r) => r.rsi <= 35],
  ['belowVwap = true',                  (r) => r.belowVwap],
  ['inAirPocket = true',                (r) => r.inAir],
  ['bosBearish = true',                 (r) => r.bosBear],
  ['chochBearish = true',               (r) => r.chochBear],
  ['sfpHigh = true',                    (r) => r.sfpHi],
  ['upperWickAbsorption = true',        (r) => r.wickAbs],
  ['oiDivergenceBearish = true',        (r) => r.oiDiv],
  ['oiChange1h > +3% (OI Rising)',      (r) => r.oiChg > 3],
  ['oiChange1h < -3% (OI Falling)',     (r) => r.oiChg < -3],
  ['spotCvdSlope <= -10',               (r) => r.cvd <= -10],
  ['retailLong >= 65% (Crowded Long)',  (r) => r.rt >= 65],
  ['whaleLS < 0.90 (Whales Short)',     (r) => r.wh < 0.90],
  ['atrPct >= 2.0% (High Vol)',         (r) => r.atrPct >= 2.0],
  ['atrPct < 1.2% (Low Vol)',           (r) => r.atrPct < 1.2],
  ['quad === SHORT_COVERING',           (r) => r.quad === 'SHORT_COVERING']
];
const shortOut = {};
for (const [lbl, fn] of sTests) shortOut[lbl] = fmtRow(lbl, shortPool.filter(fn), 'r24');

console.log(`\n--- PART C: LONG POOL INDICATOR SCAN (longScore >= 58, n=${longPool.length}, SL12/TP25 48h, 0.40% RT) ---`);
const lTests = [
  ['BASELINE: ALL longScore>=58',       () => true],
  ['longScore >= 65',                   (r) => r.lScore >= 65],
  ['longScore >= 75 (STRONG)',          (r) => r.lScore >= 75],
  ['chg24 <= -10% (Dip)',               (r) => r.chg24 <= -10],
  ['chg24 <= -15% (Deep Dip)',          (r) => r.chg24 <= -15],
  ['chg24 >= +10% (Momentum)',          (r) => r.chg24 >= 10],
  ['funding <= -0.05% (Neg Fund)',      (r) => r.fr <= -0.0005],
  ['funding <= -0.15% (Deep Neg)',      (r) => r.fr <= -0.0015],
  ['funding >= +0.02% (Pos Fund)',      (r) => r.fr >= 0.0002],
  ['zScore <= -1.5 (Oversold Z)',       (r) => r.z <= -1.5],
  ['zScore >= 1.5 (Extended Z)',        (r) => r.z >= 1.5],
  ['RSI14 <= 35 (Oversold)',            (r) => r.rsi <= 35],
  ['RSI14 >= 65 (Strong RSI)',          (r) => r.rsi >= 65],
  ['aboveVwap = true',                  (r) => !r.belowVwap],
  ['bosBullish = true',                 (r) => r.bosBull],
  ['isSqueeze = true',                  (r) => r.isSq],
  ['sfpLow = true',                     (r) => r.sfpLo],
  ['oiChange1h > +3% (OI Rising)',      (r) => r.oiChg > 3],
  ['oiChange1h < -5% (OI Flush)',       (r) => r.oiChg < -5],
  ['spotCvdSlope >= +15',               (r) => r.cvd >= 15],
  ['retailLong <= 40% (Retail Short)',  (r) => r.rt <= 40],
  ['whaleLS >= 1.30 (Whales Long)',     (r) => r.wh >= 1.30],
  ['atrPct >= 2.0% (High Vol)',         (r) => r.atrPct >= 2.0],
  ['atrPct < 1.2% (Low Vol)',           (r) => r.atrPct < 1.2],
  ['quad === REAL_MOMENTUM',            (r) => r.quad === 'REAL_MOMENTUM']
];
const longOut = {};
for (const [lbl, fn] of lTests) longOut[lbl] = fmtRow(lbl, longPool.filter(fn), 'r48');

await fs.writeFile(OUT_JSON, JSON.stringify({ generatedAt: new Date().toISOString(), coins, statesOut, shortOut, longOut }, null, 2));
console.log(`\nSaved Round 6 JSON to ${OUT_JSON}`);
