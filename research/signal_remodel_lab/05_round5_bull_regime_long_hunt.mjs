/**
 * Signal Remodel Lab — Round 5: Bull-Regime Long Hunt (BTC > EMA30d) Across All 18 Months (25H2 + 26H1 + 26H2)
 *
 * Tests 5 clean, structurally distinct long archetypes ONLY when BTC > EMA30d (where SQ_BLEED sits out):
 *   A. BULL_DIP_REVERSION: Coin in uptrend (price > EMA7d) + sharp 24h pullback (chg24 <= -8%) + cvd >= 6 + fr <= 3bps
 *   B. BULL_SQUEEZE_LONG:  SQUEEZE_TRAP (fr <= -15bps, oiChg > 4 || cvd > 5) + chg24 > 0 (trapped shorts in bull!)
 *   C. BULL_RS_BREAKOUT:   Relative strength leader (chg24 >= +12%, RS >= +8%, oiChg > 2%, cvd >= 10, fr <= 3bps, near 24h high)
 *   D. BULL_OI_FLUSH:      Mid-bull leverage flush (chg24 <= -10%, oiChg <= -5%, zScore <= -1.5)
 *   E. BULL_NEG_FUND_GRN:  Negative funding carry momentum (fr <= -5bps, chg24 >= +5%, cvd > 0)
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner copy/src/backtest/shadowWalletResMom.js';

const CACHE = '/Users/tenebrisx/token_scanner_cache';
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_JSON = '/Users/tenebrisx/Downloads/token-scanner copy/research/signal_remodel_lab/r5_results.json';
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
const fLast = (fp, ts) => { const i = ub(fp.ts, ts) - 1; return i >= 0 ? fp.rates[i] : 0; };

function dedupeSortKlines(arr) {
  const mp = new Map();
  for (const r of arr) {
    const t = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (t > 0 && c > 0) mp.set(t, [t, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

function getPeriod(ts) { return ts < START_26H1 ? '25H2' : (ts < START_26H2 ? '26H1' : '26H2'); }

function simLong(kl, fp, eIdx, cfg) {
  if (eIdx >= kl.length) return null;
  const ePx = +kl[eIdx]?.[1];
  if (!(ePx > 0)) return null;
  const eTs = +kl[eIdx][0];
  const stopPx = ePx * (1 - cfg.sl);
  const tpPx = ePx * (1 + cfg.tp);
  const maxBars = cfg.maxH * 4;
  for (let f = 0; f < maxBars; f++) {
    const b = kl[eIdx + f]; if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (l <= stopPx) {
      const fAcc = -fSum(fp, eTs, bt) * 100;
      const xp = Math.min(stopPx, o) * 0.996;
      return Math.max(-100, ((xp - ePx) / ePx) * 100 + fAcc - cfg.rtFee);
    }
    if (h >= tpPx) {
      const fAcc = -fSum(fp, eTs, bt) * 100;
      return cfg.tp * 100 + fAcc - cfg.rtFee;
    }
  }
  const bEnd = kl[Math.min(kl.length - 1, eIdx + maxBars - 1)];
  const fEnd = -fSum(fp, eTs, +bEnd[0] + M15) * 100;
  return Math.max(-100, ((+bEnd[4] - ePx) / ePx) * 100 + fEnd - cfg.rtFee);
}

function stats(arr) {
  const v = arr.filter((x) => x != null && Number.isFinite(x));
  if (!v.length) return { n: 0, wr: 0, pf: 0, avg: 0, ex10: 0 };
  const w = v.filter((x) => x > 0), l = v.filter((x) => x <= 0);
  const gw = w.reduce((s, x) => s + x, 0), gl = Math.abs(l.reduce((s, x) => s + x, 0));
  const sorted = [...v].sort((a, b) => b - a);
  return {
    n: v.length, wr: r2((w.length / v.length) * 100), pf: gl > 0 ? r2(gw / gl) : 99,
    avg: r2(mean(v)), ex10: r2(mean(sorted.slice(Math.min(10, Math.floor(v.length * 0.2)))))
  };
}

function fmtRow(lbl, sub, key) {
  const all = stats(sub.map((r) => r[key]));
  const p25 = stats(sub.filter((r) => r.period === '25H2').map((r) => r[key]));
  const p26a = stats(sub.filter((r) => r.period === '26H1').map((r) => r[key]));
  const p26b = stats(sub.filter((r) => r.period === '26H2').map((r) => r[key]));
  const s = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(2)}%`;
  console.log(
    `${lbl.padEnd(36)} | ${String(all.n).padStart(4)}t | WR ${all.wr.toFixed(1).padStart(5)}% | PF ${all.pf.toFixed(2).padStart(5)} | Avg ${s(all.avg).padStart(7)} | EX10 ${s(all.ex10).padStart(7)} | 25H2:${p25.pf.toFixed(2)}(${s(p25.avg)},${p25.n}t) | 26H1:${p26a.pf.toFixed(2)}(${s(p26a.avg)},${p26a.n}t) | 26H2:${p26b.pf.toFixed(2)}(${s(p26b.avg)},${p26b.n}t)`
  );
  return { all, p25, p26a, p26b };
}

const t0 = Date.now();
const btcArr = [];
for (const [v] of VAULTS) {
  const k = await readJson(path.join(CACHE, v, 'klines15m', 'BTCUSDT.json'));
  if (Array.isArray(k)) btcArr.push(...k);
}
const btc15 = dedupeSortKlines(btcArr);
const btcPx = new Map(), btcEma30d = new Map();
let e30 = 0; const a30 = 2 / (30 * 96 + 1);
for (let i = 0; i < btc15.length; i++) {
  const ts = btc15[i][0], cl = btc15[i][4];
  e30 = i === 0 ? cl : a30 * cl + (1 - a30) * e30;
  btcPx.set(ts, cl); btcEma30d.set(ts, e30);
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

const buckets = {
  A_DIP_REV: [],
  B_SQ_LONG: [],
  C_RS_BRK: [],
  D_OI_FLUSH: [],
  E_NEG_GRN: []
};
let coins = 0;

for (const sym of syms) {
  const klRaw = [], oi = {};
  for (const [v, ms] of VAULTS) {
    const [k, m] = await Promise.all([
      readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)),
      readJson(path.join(CACHE, v, ms, `${sym}.json`))
    ]);
    if (Array.isArray(k)) klRaw.push(...k);
    if (m?.oi1h) Object.assign(oi, m.oi1h);
  }
  if (klRaw.length < 3000 || Object.keys(oi).length < 500) continue;
  coins++;
  const fp = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const kl15 = dedupeSortKlines(klRaw);
  const px = new Map(), qvPref = new Float64Array(kl15.length + 1);
  const ema7d = new Float64Array(kl15.length);
  const a7 = 2 / (7 * 96 + 1);
  for (let k = 0; k < kl15.length; k++) {
    px.set(kl15[k][0], kl15[k][4]);
    qvPref[k + 1] = qvPref[k] + kl15[k][6];
    ema7d[k] = k === 0 ? kl15[k][4] : a7 * kl15[k][4] + (1 - a7) * ema7d[k - 1];
  }

  const lastCd = {};
  for (let k = 289; k < kl15.length - 200; k++) {
    const ts = kl15[k][0];
    if (ts < START_25H2 || ts > END_26H2) continue;
    // STRICT BULL REGIME GATE: BTC > EMA30d
    const bN = btcPx.get(ts) || 0, bE30 = btcEma30d.get(ts) || 0;
    if (!(bN > 0 && bN > bE30)) continue;

    const cl = kl15[k][4], p24 = px.get(ts - DAY);
    if (!(cl > 0 && p24 > 0)) continue;
    const chg24 = ((cl - p24) / p24) * 100;
    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 96)];
    if (qv24 < 5e6) continue;

    // Quick pre-filter so we only compute CVD/zScore on candidate bars
    const fr = fLast(fp, ts);
    const hk = Math.floor(ts / HOUR) * HOUR - HOUR;
    const oi0 = +oi[hk], oi1 = +oi[hk - HOUR], oiChg = oi0 > 0 && oi1 > 0 ? ((oi0 - oi1) / oi1) * 100 : 0;
    const b24 = btcPx.get(ts - DAY) || 0;
    const btc24 = b24 > 0 ? ((bN - b24) / b24) * 100 : 0;
    const rs = chg24 - btc24;

    const candA = cl > ema7d[k] * 0.98 && chg24 <= -8 && fr <= 0.0003;
    const candB = fr <= -0.0015 && chg24 > 0;
    const candC = chg24 >= 12 && rs >= 8 && oiChg > 2 && fr <= 0.0003;
    const candD = chg24 <= -10 && oiChg <= -5;
    const candE = fr <= -0.0005 && chg24 >= 5;
    if (!candA && !candB && !candC && !candD && !candE) continue;

    const slc = new Array(24);
    for (let j = 0; j < 24; j++) { const b = kl15[k - 23 + j]; slc[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }; }
    const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;

    // Compute 24h zScore & 24h high
    let sumC = 0, hi24 = 0;
    for (let j = k - 95; j <= k; j++) { sumC += kl15[j][4]; if (kl15[j][2] > hi24) hi24 = kl15[j][2]; }
    const meanC = sumC / 96;
    let varC = 0;
    for (let j = k - 95; j <= k; j++) { const d = kl15[j][4] - meanC; varC += d * d; }
    const stdC = Math.sqrt(varC / 96) || 1;
    const zScore = (cl - meanC) / stdC;

    const period = getPeriod(ts);
    const push = (key) => {
      if ((lastCd[key] || 0) > ts) return;
      lastCd[key] = ts + 8 * HOUR;
      buckets[key].push({
        sym, ts, period, chg24, fr, oiChg, cvd,
        r24:  simLong(kl15, fp, k + 1, { sl: 0.08, tp: 0.16, maxH: 24, rtFee: 0.40 }),
        r24s: simLong(kl15, fp, k + 1, { sl: 0.08, tp: 0.16, maxH: 24, rtFee: 0.70 }),
        r48:  simLong(kl15, fp, k + 1, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }),
        r48s: simLong(kl15, fp, k + 1, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.70 })
      });
    };

    if (candA && cvd >= 6) push('A_DIP_REV');
    if (candB && (oiChg > 4 || cvd > 5)) push('B_SQ_LONG');
    if (candC && cvd >= 10 && cl >= hi24 * 0.97) push('C_RS_BRK');
    if (candD && zScore <= -1.5) push('D_OI_FLUSH');
    if (candE && cvd > 0) push('E_NEG_GRN');
  }
}

console.log(`=== ROUND 5: BULL-REGIME LONG HUNT (BTC > EMA30d, 18M: 25H2 + 26H1 + 26H2, ${coins} coins, ${((Date.now() - t0) / 1000).toFixed(1)}s) ===\n`);
const out = {};
for (const [name, arr] of Object.entries(buckets)) {
  out[`${name}_24`]  = fmtRow(`${name} SL8/TP16 24h (0.40%)`,  arr, 'r24');
  out[`${name}_48`]  = fmtRow(`${name} SL12/TP25 48h (0.40%)`, arr, 'r48');
  out[`${name}_48s`] = fmtRow(`${name} SL12/TP25 48h STRESS`,  arr, 'r48s');
  console.log('');
}

await fs.writeFile(OUT_JSON, JSON.stringify({ generatedAt: new Date().toISOString(), coins, out }, null, 2));
console.log(`Saved Round 5 JSON to ${OUT_JSON}`);
