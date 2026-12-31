/**
 * redteam_poker_signals_ablation.mjs
 *
 * Isolated OOS Ablation Study: Current `stateMachine.js` (V0) vs. Market-Maker & Poker-Reader (V1)
 * for STRONG_LONG, STRONG_SHORT, CAPITULATION_FLIP, and FLIP_SHORT.
 *
 * Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
 * Zero lookahead leakage. Never starts any server, never edits locked files.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '../src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '../src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '../src/backtest/shadowWalletResMom.js';

const RED_ROOT = '/Users/tenebrisx/Downloads/token-scanner red';
const CACHE = path.join(RED_ROOT, 'token_scanner_cache_red');
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_JSON = path.join(RED_ROOT, 'red/poker_signals_ablation_results.json');
const OUT_MD = path.join(RED_ROOT, 'red/POKER_SIGNALS_ABLATION_REPORT.md');

const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];

const HOUR = 3_600_000;
const DAY = 86_400_000;
const M1 = 60_000;

// Strict 15 unseen OOS months: 2025-10-01 -> 2026-12-25 (2025-07..09 is causal warmup only)
const OOS_START = Date.UTC(2025, 9, 1);
const OOS_END = Date.UTC(2026, 11, 25);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const eraOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'Q4_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');

async function readJson(fp) {
  try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; }
}

function parseFund(arr) {
  const mp = new Map();
  if (!Array.isArray(arr)) return [];
  for (const e of arr) {
    const rt = Array.isArray(e) ? +e[0] : +e?.time;
    const rr = Array.isArray(e) ? +e[1] : +e?.rate;
    if (rt > 0 && Number.isFinite(rr)) mp.set(Math.round(rt / M1) * M1, rr);
  }
  return [...mp.entries()].sort((a, b) => a[0] - b[0]).map(([t, r]) => ({ t, r }));
}

function buildFundPref(fl) {
  const ts = new Float64Array(fl.length);
  const pref = new Float64Array(fl.length + 1);
  for (let i = 0; i < fl.length; i++) {
    ts[i] = fl[i].t;
    pref[i + 1] = pref[i] + fl[i].r;
  }
  return { ts, pref };
}

function ub(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (arr[m] <= x) lo = m + 1;
    else hi = m;
  }
  return lo;
}

const fundSum = (fp, s, e) => (!fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]);
function fastFundAt(fl, tsArr, ts) {
  const i = ub(tsArr, ts) - 1;
  return { rate: i >= 0 ? fl[i].r : 0, prevRate: i >= 1 ? fl[i - 1].r : (i >= 0 ? fl[i].r : 0) };
}

function agg1h(kl) {
  const mp = new Map();
  for (const r of kl) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR;
    const ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]);
    else {
      if (h > ex[2]) ex[2] = h;
      if (lo < ex[3]) ex[3] = lo;
      ex[4] = c;
      ex[5] += v;
      ex[6] += qv;
    }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

/**
 * Strictly causal rolling z-score helper over past `win` hourly observations (`[k-win, k]`).
 */
function causalZ(arr, k, win = 168, minObs = 48) {
  const cur = arr[k];
  if (!Number.isFinite(cur)) return NaN;
  const start = Math.max(0, k - win);
  let n = 0, sum = 0, sum2 = 0;
  for (let i = start; i < k; i++) {
    const v = arr[i];
    if (Number.isFinite(v)) { n++; sum += v; sum2 += v * v; }
  }
  if (n < minObs) return NaN;
  const m = sum / n;
  const v = Math.max(0, sum2 / n - m * m);
  const sd = Math.sqrt(v);
  if (sd < 1e-9) return 0;
  return (cur - m) / sd;
}

/**
 * Strictly causal fixed-window (48-bar) rolling VWAP + z-score (eliminates teleporting anchor bug).
 */
function fixedRollingVwapZ(kl, k, win = 48) {
  const start = Math.max(0, k - win + 1);
  let pv = 0, vSum = 0;
  for (let i = start; i <= k; i++) {
    const b = kl[i];
    const tp = (b[2] + b[3] + b[4]) / 3;
    const vol = b[5] || 1;
    pv += tp * vol;
    vSum += vol;
  }
  const vwap = vSum > 0 ? pv / vSum : kl[k][4];
  let devSum = 0, cnt = 0;
  for (let i = start; i <= k; i++) {
    const d = kl[i][4] - vwap;
    devSum += d * d;
    cnt++;
  }
  const sd = Math.sqrt(devSum / Math.max(1, cnt));
  const z = sd > 1e-12 ? (kl[k][4] - vwap) / sd : 0;
  return { vwap, z };
}

/**
 * Fast 1-bar & 3-bar volume-weighted order-flow pressure [-100, +100].
 * Uses closed-bar CLV weighted by relative volume so absorption/turns show up on bar 0, not 12 bars later.
 */
function fastTapeFlow(kl, k) {
  const b = kl[k];
  let vAvg = 0, cnt = 0;
  for (let i = Math.max(0, k - 20); i < k; i++) { vAvg += kl[i][5]; cnt++; }
  vAvg = cnt > 0 ? vAvg / cnt : 1;

  const barFlow = (bar) => {
    const rng = Math.max(1e-12, bar[2] - bar[3]);
    const clv = ((bar[4] - bar[3]) / rng) * 2 - 1; // [-1, +1]
    const vRel = Math.min(3.0, (bar[5] || 0) / Math.max(1e-9, vAvg));
    return { clv, vRel, signed: clv * vRel };
  };

  const f0 = barFlow(b);
  let num3 = 0, den3 = 0;
  for (let i = Math.max(0, k - 2); i <= k; i++) {
    const fi = barFlow(kl[i]);
    const w = Math.max(0.25, fi.vRel);
    num3 += fi.clv * w;
    den3 += w;
  }
  const fastFlow1 = f0.clv * 100; // [-100, +100]
  const fastFlow3 = den3 > 0 ? (num3 / den3) * 100 : 0;

  const rng0 = Math.max(1e-12, b[2] - b[3]);
  const lowerWickPct = (Math.min(b[1], b[4]) - b[3]) / rng0;
  const upperWickPct = (b[2] - Math.max(b[1], b[4])) / rng0;
  const lowerWickAbs = lowerWickPct >= 0.40 && f0.vRel >= 1.5;
  const upperWickAbs = upperWickPct >= 0.40 && f0.vRel >= 1.5;

  // True 12-bar swing high/low sweep & reclaim (SFP)
  let priorHi = -Infinity, priorLo = Infinity;
  for (let i = Math.max(0, k - 12); i < k; i++) {
    if (kl[i][2] > priorHi) priorHi = kl[i][2];
    if (kl[i][3] < priorLo) priorLo = kl[i][3];
  }
  const sfpLow = b[3] < priorLo && b[4] > priorLo;
  const sfpHigh = b[2] > priorHi && b[4] < priorHi;

  // 20-bar squeeze check (BB width contraction)
  let sumC = 0;
  for (let i = k - 19; i <= k; i++) sumC += kl[i][4];
  const sma20 = sumC / 20;
  let sq = 0;
  for (let i = k - 19; i <= k; i++) sq += (kl[i][4] - sma20) ** 2;
  const bbWidth = sma20 > 0 ? (4 * Math.sqrt(sq / 20)) / sma20 : 0;

  let bbWidths = [];
  for (let j = Math.max(20, k - 40); j <= k; j++) {
    let sc = 0;
    for (let i = j - 19; i <= j; i++) sc += kl[i][4];
    const m = sc / 20;
    let s2 = 0;
    for (let i = j - 19; i <= j; i++) s2 += (kl[i][4] - m) ** 2;
    bbWidths.push(m > 0 ? (4 * Math.sqrt(s2 / 20)) / m : 0);
  }
  bbWidths.sort((a, b2) => a - b2);
  const q25Bb = bbWidths[Math.floor(bbWidths.length * 0.25)] || 0;
  const isSqueeze = bbWidth > 0 && bbWidth <= q25Bb;

  return {
    fastFlow1,
    fastFlow3,
    vRel: f0.vRel,
    lowerWickPct,
    upperWickPct,
    lowerWickAbs,
    upperWickAbs,
    sfpLow,
    sfpHigh,
    isSqueeze,
  };
}

/**
 * Exact causal 1h trade simulator with historical funding settlements.
 * Supports fixed bracket (SL/TP/maxH) and raw N-hour hold.
 */
function simTrade(kl, fp, entryIdx, isLong, { sl = 0.10, tp = 0.20, maxH = 24, rtFeePct = 0.70, slSlip = 0.02 } = {}) {
  if (entryIdx < 0 || entryIdx >= kl.length) return null;
  const ePx = kl[entryIdx][1];
  const eTs = kl[entryIdx][0];
  if (!(ePx > 0)) return null;

  const stopPx = sl > 0 ? (isLong ? ePx * (1 - sl) : ePx * (1 + sl)) : (isLong ? -Infinity : Infinity);
  const tpPx = tp > 0 ? (isLong ? ePx * (1 + tp) : ePx * (1 - tp)) : (isLong ? Infinity : -Infinity);

  let mfe = 0, mae = 0;
  for (let f = 0; f < maxH; f++) {
    const idx = entryIdx + f;
    if (idx >= kl.length) break;
    const [bts, o, h, l, cl] = kl[idx];

    if (isLong ? l <= stopPx : h >= stopPx) {
      const fAcc = (isLong ? -1 : 1) * fundSum(fp, eTs, bts) * 100;
      const xp = (isLong ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isLong ? (1 - slSlip) : (1 + slSlip));
      const dir = ((isLong ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      const loR = ((isLong ? (l - ePx) : (ePx - h)) / ePx) * 100;
      if (loR < mae) mae = loR;
      return { net: Math.max(-100, dir + fAcc - rtFeePct), dir, fund: fAcc, mfe, mae, rsn: 'SL', h: f + 1, exitTs: bts + HOUR };
    }

    const hiR = ((isLong ? (h - ePx) : (ePx - l)) / ePx) * 100;
    const loR = ((isLong ? (l - ePx) : (ePx - h)) / ePx) * 100;
    if (hiR > mfe) mfe = hiR;
    if (loR < mae) mae = loR;

    if (isLong ? h >= tpPx : l <= tpPx) {
      const fAcc = (isLong ? -1 : 1) * fundSum(fp, eTs, bts) * 100;
      const dir = tp * 100;
      return { net: dir + fAcc - rtFeePct, dir, fund: fAcc, mfe, mae, rsn: 'TP', h: f + 1, exitTs: bts + HOUR };
    }
  }

  const endIdx = Math.min(kl.length - 1, entryIdx + maxH - 1);
  const bEnd = kl[endIdx];
  const fEnd = (isLong ? -1 : 1) * fundSum(fp, eTs, bEnd[0] + HOUR) * 100;
  const dir = ((isLong ? (bEnd[4] - ePx) : (ePx - bEnd[4])) / ePx) * 100;
  return { net: Math.max(-100, dir + fEnd - rtFeePct), dir, fund: fEnd, mfe, mae, rsn: 'TIME', h: endIdx - entryIdx + 1, exitTs: bEnd[0] + HOUR };
}

function summarize(trades) {
  if (!trades.length) return { n: 0, coins: 0, wr: 0, pf: 0, avg_str: 0, avg_real: 0, avg_8h: 0, wr_8h: 0, mfe: 0, mae: 0, dayT: null, ex3c_avg: 0, eras: {} };
  const w = trades.filter((t) => t.s24.net > 0);
  const l = trades.filter((t) => t.s24.net <= 0);
  const gW = w.reduce((s, x) => s + x.s24.net, 0);
  const gL = Math.abs(l.reduce((s, x) => s + x.s24.net, 0));

  const days = new Map();
  const cSum = new Map();
  const era = { Q4_25: [], H1_26: [], H2_26: [] };
  for (const x of trades) {
    const d = Math.floor(x.ts / DAY);
    let b = days.get(d);
    if (!b) { b = [0, 0]; days.set(d, b); }
    b[0] += x.s24.net;
    b[1] += 1;
    cSum.set(x.sym, (cSum.get(x.sym) || 0) + x.s24.net);
    era[eraOf(x.ts)].push(x.s24.net);
  }
  const da = [...days.values()].map(([s, c]) => s / c);
  const dayT = da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null;

  const top3 = new Set([...cSum.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([s]) => s));
  const ex3 = trades.filter((x) => !top3.has(x.sym));

  // Equal-slot compounding check (10% notional per trade, max 10 concurrent, 1 per symbol)
  const ord = [...trades].sort((a, b) => a.ts - b.ts || a.sym.localeCompare(b.sym));
  let eq = 1000, peak = 1000, dd = 0, took = 0;
  const open = [];
  const closeTo = (lim) => {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= lim) {
      const c = open.shift();
      eq += eq * 0.10 * (c.net / 100);
      if (eq > peak) peak = eq;
      dd = Math.max(dd, peak > 0 ? ((peak - eq) / peak) * 100 : 0);
    }
  };
  for (const tr of ord) {
    closeTo(tr.ts);
    if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue;
    open.push({ sym: tr.sym, exitTs: tr.s24.exitTs, net: tr.s24.net });
    took++;
  }
  closeTo(Infinity);

  return {
    n: trades.length,
    coins: cSum.size,
    wr: r2((w.length / trades.length) * 100),
    pf: gL > 0 ? r2(gW / gL) : 99,
    avg_real: r2(mean(trades.map((x) => x.s24.net + 0.30))), // 40b RT vs 70b STRESS
    avg_str: r2(mean(trades.map((x) => x.s24.net))),
    wr_8h: r2((trades.filter((x) => x.s8.net > 0).length / trades.length) * 100),
    avg_8h: r2(mean(trades.map((x) => x.s8.net))),
    mfe: r2(mean(trades.map((x) => x.s24.mfe))),
    mae: r2(mean(trades.map((x) => x.s24.mae))),
    dayT,
    ex3c_avg: ex3.length ? r2(mean(ex3.map((x) => x.s24.net))) : 0,
    port_n: took,
    port_net: r2(((eq - 1000) / 1000) * 100),
    port_dd: r2(dd),
    eras: {
      Q4_25: era.Q4_25.length ? `${r2(mean(era.Q4_25))}% (${era.Q4_25.length})` : 'n=0',
      H1_26: era.H1_26.length ? `${r2(mean(era.H1_26))}% (${era.H1_26.length})` : 'n=0',
      H2_26: era.H2_26.length ? `${r2(mean(era.H2_26))}% (${era.H2_26.length})` : 'n=0',
    },
  };
}

const t0 = Date.now();
console.log('=== RED-TEAM POKER-READER SIGNAL ABLATION (15 UNSEEN OOS MONTHS: 2025-10 -> 2026-12) ===');

// 1. Load BTCUSDT 1h context
const btcPx = new Map();
{
  const klArr = [];
  for (const [v] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m', 'BTCUSDT.json'));
    if (Array.isArray(k)) klArr.push(...k);
  }
  for (const r of agg1h(klArr)) btcPx.set(r[0], r[4]);
}

// 2. Collect clean universe
const sSet = new Set();
for (const [v] of VAULTS) {
  const dir = path.join(CACHE, v, 'klines15m');
  for (const f of await fs.readdir(dir)) {
    if (!f.endsWith('.json')) continue;
    const s = f.replace('.json', '');
    if (s !== 'BTCUSDT' && !isExcludedResMomSymbol(s)) sSet.add(s);
  }
}
const syms = [...sSet].sort();

// Buckets for V0 (current stateMachine.js) and V1 (Poker-Reader upgrades) + single-fix diagnostics
const buckets = {
  // Baselines (verbatim stateMachine.js)
  'V0_STRONG_LONG': [],
  'V0_STRONG_SHORT': [],
  'V0_CAPITULATION_FLIP': [],
  'V0_FLIP_SHORT': [],

  // Single-fix ablations on V0
  'V0_SL_PLUS_POKER_CAP': [],      // V0 STRONG_LONG + zScore<=1.5 + pokerDivZ>0 + !btcBreakdown
  'V0_SS_NO_FLUSH_CHASE': [],      // V0 STRONG_SHORT + vwapZFixed>-1.0 + oiChg4h>-6
  'V0_CAP_DROP_12B_CVD': [],       // V0 CAPITULATION_FLIP replacing 12b CVD>=6 with lowerWickAbs/sfpLow + fastFlow1>=10

  // Upgraded V1 Poker-Machine / Market-Maker Readers
  'V1_STRONG_LONG_POKER': [],      // Sweep-and-reclaim OR coiled squeeze + whale>retail poker div + !btcBreakdown
  'V1_STRONG_SHORT_POKER': [],     // Pre-breakdown distribution: elevated z + crowded retail/whale drop + upperWick/sfpHigh/oiStall + fastFlow1<=-15
  'V1_CAPITULATION_FLIP_POKER': [],// Liquidation flush + lowerWickAbs/sfpLow + fastFlow1>=10 + whale stabilizing
  'V1_FLIP_SHORT_POKER': [],       // True swing sfpHigh + exhaustion/upperWick + fastFlow1<=-15 + oiStall/pokerDiv/funding
};

let coinsProcessed = 0;

for (const sym of syms) {
  const klArr = [], oi = {}, wh = {}, rt = {};
  for (const [v, ms] of VAULTS) {
    const [k, m] = await Promise.all([
      readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)),
      readJson(path.join(CACHE, v, ms, `${sym}.json`)),
    ]);
    if (Array.isArray(k)) klArr.push(...k);
    if (m?.oi1h) Object.assign(oi, m.oi1h);
    if (m?.whale1h) Object.assign(wh, m.whale1h);
    if (m?.retail1h) Object.assign(rt, m.retail1h);
  }
  if (klArr.length < 2000 || Object.keys(oi).length < 500) continue;
  coinsProcessed++;

  const kl = agg1h(klArr);
  const px = new Map();
  const qvPref = new Float64Array(kl.length + 1);
  const whSeries = new Float64Array(kl.length);
  const rtSeries = new Float64Array(kl.length);
  const divSeries = new Float64Array(kl.length);

  for (let k = 0; k < kl.length; k++) {
    const ts = kl[k][0];
    px.set(ts, kl[k][4]);
    qvPref[k + 1] = qvPref[k] + (kl[k][6] || 0);
    const mTs = ts - HOUR; // strictly closed prior hour metrics (zero lookahead)
    const wv = +wh[mTs];
    const rv = +rt[mTs];
    whSeries[k] = Number.isFinite(wv) && wv > 0 ? wv : NaN;
    rtSeries[k] = Number.isFinite(rv) && rv > 0 && rv < 100 ? rv : NaN;
    divSeries[k] = Number.isFinite(whSeries[k]) && Number.isFinite(rtSeries[k])
      ? whSeries[k] - (rtSeries[k] / 50.0)
      : NaN;
  }

  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const fp = buildFundPref(fl);

  const lastFire = {};
  const canFire = (key, ts, cdH = 6) => {
    if (lastFire[key] !== undefined && ts - lastFire[key] < cdH * HOUR) return false;
    lastFire[key] = ts;
    return true;
  };

  for (let k = 60; k < kl.length - 30; k++) {
    const ts = kl[k][0];
    if (ts < OOS_START || ts > OOS_END) continue;

    const cl = kl[k][4];
    const p24 = px.get(ts - DAY);
    const p4 = px.get(ts - 4 * HOUR);
    if (!(cl > 0 && p24 > 0 && p4 > 0)) continue;

    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 24)];
    if (qv24 < 5e6) continue;

    const chg24 = ((cl - p24) / p24) * 100;
    const chg4h = ((cl - p4) / p4) * 100;
    const bNow = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0, b4 = btcPx.get(ts - 4 * HOUR) || 0;
    const btc24 = bNow > 0 && b24 > 0 ? ((bNow - b24) / b24) * 100 : 0;
    const btc4h = bNow > 0 && b4 > 0 ? ((bNow - b4) / b4) * 100 : 0;
    const btcBreakdown = btc4h <= -2.5 || btc24 <= -5.0;

    const mTs = ts - HOUR;
    const oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
    const oiChg4 = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : 0;
    const hasOi = oi0 > 0 && oi4 > 0;

    const { rate: fr, prevRate } = fastFundAt(fl, fp.ts, ts);
    const frBps = fr * 10000;

    const whVal = whSeries[k];
    const rtVal = rtSeries[k];
    const topRatio = Number.isFinite(whVal) ? whVal : 1.0;
    const retailPct = Number.isFinite(rtVal) ? rtVal : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50);

    // Causal rolling Poker-8 z-scores (168h lookback)
    const whaleZ = causalZ(whSeries, k, 168, 48);
    const retailZ = causalZ(rtSeries, k, 168, 48);
    const pokerDivZ = causalZ(divSeries, k, 168, 48);
    const hasPokerZ = Number.isFinite(pokerDivZ);

    // Causal fixed-window VWAP z-score & fast tape flow
    const { z: vwapZFixed } = fixedRollingVwapZ(kl, k, 48);
    const tape = fastTapeFlow(kl, k);
    const oiStall = hasOi && chg4h >= 3.0 && oiChg4 <= 0.0;

    const recordTrade = (bucketKey, isLong) => {
      const bracket = isLong
        ? { sl: 0.10, tp: 0.20, maxH: 24, rtFeePct: 0.70, slSlip: 0.02 }
        : { sl: 0.08, tp: 0.16, maxH: 24, rtFeePct: 0.70, slSlip: 0.02 };
      const s24 = simTrade(kl, fp, k + 1, isLong, bracket);
      const s8 = simTrade(kl, fp, k + 1, isLong, { sl: 0, tp: 0, maxH: 8, rtFeePct: 0.70, slSlip: 0.02 });
      if (s24 && s8) {
        buckets[bucketKey].push({ sym, ts, isLong, s24, s8 });
      }
    };

    // --- PART A: V0 BASELINE (`evaluateToken` verbatim) ---
    // Pre-filter `abs(chg24) >= 8` matches the scanner's live candidate filter
    if (Math.abs(chg24) >= 8) {
      let peakOi = oi0;
      for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (v > peakOi) peakOi = v; }
      let l4H = -Infinity, pH = -Infinity;
      for (let j = k - 3; j <= k; j++) if (kl[j][2] > l4H) l4H = kl[j][2];
      for (let j = k - 11; j <= k - 4; j++) if (kl[j][2] > pH) pH = kl[j][2];
      const oiDivBear = oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96;

      const slc = new Array(49);
      for (let j = 0; j < 49; j++) {
        const b = kl[k - 48 + j];
        slc[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 };
      }
      const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
      const ev = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
        candles: slc, fundingRate: fr, fundingVelocity: fr - prevRate, oiUsd: oi0 || 0, oiChangePct: oiChg4,
        oiDivergenceBearish: oiDivBear, topTraderLongShortRatio: topRatio, retailLongRatioPct: retailPct,
        spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false,
        liqFlushDetected: chg24 <= -14 && oiChg4 <= -8, btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: ts + HOUR,
      });

      const code = ev.state?.code;
      if (code === 'STRONG_LONG') {
        if (canFire('V0_STRONG_LONG', ts, 6)) recordTrade('V0_STRONG_LONG', true);
        if (vwapZFixed <= 1.5 && !btcBreakdown && (!hasPokerZ || pokerDivZ > 0)) {
          if (canFire('V0_SL_PLUS_POKER_CAP', ts, 6)) recordTrade('V0_SL_PLUS_POKER_CAP', true);
        }
      } else if (code === 'STRONG_SHORT') {
        if (canFire('V0_STRONG_SHORT', ts, 6)) recordTrade('V0_STRONG_SHORT', false);
        if (vwapZFixed > -1.0 && oiChg4 > -6.0) {
          if (canFire('V0_SS_NO_FLUSH_CHASE', ts, 6)) recordTrade('V0_SS_NO_FLUSH_CHASE', false);
        }
      } else if (code === 'CAPITULATION_FLIP') {
        if (canFire('V0_CAPITULATION_FLIP', ts, 6)) recordTrade('V0_CAPITULATION_FLIP', true);
      } else if (code === 'FLIP_SHORT') {
        if (canFire('V0_FLIP_SHORT', ts, 6)) recordTrade('V0_FLIP_SHORT', false);
      }

      // Single-fix ablation on V0 CAPITULATION_FLIP: exact V0 preconditions minus 12-bar CVD bug, plus instant MM absorption
      const v0CapPrecond = ((chg24 <= -14 && oiChg4 <= -8) || (chg4h <= -6 && oiChg4 <= -10)) && (vwapZFixed <= -1.4 || tape.sfpLow);
      if (v0CapPrecond && (tape.lowerWickAbs || tape.sfpLow) && tape.fastFlow1 >= 10) {
        if (canFire('V0_CAP_DROP_12B_CVD', ts, 6)) recordTrade('V0_CAP_DROP_12B_CVD', true);
      }
    }

    // --- PART B: V1 POKER-MACHINE & MARKET-MAKER READERS ---
    // 1. V1_STRONG_LONG_POKER: Sweep-and-reclaim OR coiled squeeze + whale>retail poker divergence + no late chase
    if (!btcBreakdown && vwapZFixed <= 1.2 && chg24 <= 25 && frBps <= 2.0 && hasPokerZ && pokerDivZ >= 0.75) {
      const trigSweep = (tape.sfpLow || tape.lowerWickAbs) && tape.fastFlow1 >= 25 && vwapZFixed <= 0.2;
      const trigSqueeze = tape.isSqueeze && tape.fastFlow3 >= 30 && hasOi && oiChg4 >= 2.0 && vwapZFixed >= -0.5;
      if ((trigSweep || trigSqueeze) && canFire('V1_STRONG_LONG_POKER', ts, 6)) {
        recordTrade('V1_STRONG_LONG_POKER', true);
      }
    }

    // 2. V1_STRONG_SHORT_POKER: Pre-breakdown distribution into crowded retail longs (never chase flushes!)
    if (vwapZFixed >= 1.2 && chg24 >= 8 && (!hasOi || oiChg4 > -6.0) && frBps >= 0.0 && hasPokerZ && pokerDivZ <= -0.75) {
      const mmDist = tape.upperWickAbs || tape.sfpHigh || oiStall;
      if (mmDist && tape.fastFlow1 <= -20 && canFire('V1_STRONG_SHORT_POKER', ts, 6)) {
        recordTrade('V1_STRONG_SHORT_POKER', false);
      }
    }

    // 3. V1_CAPITULATION_FLIP_POKER: True liquidation flush absorbed immediately by MM bids
    if ((chg4h <= -5.0 || chg24 <= -12.0) && hasOi && oiChg4 <= -6.0 && vwapZFixed <= -1.4) {
      const mmAbsorb = (tape.lowerWickAbs || tape.sfpLow) && tape.fastFlow1 >= 10;
      const whaleNotDumping = !Number.isFinite(whaleZ) || whaleZ >= -0.5;
      if (mmAbsorb && whaleNotDumping && canFire('V1_CAPITULATION_FLIP_POKER', ts, 6)) {
        recordTrade('V1_CAPITULATION_FLIP_POKER', true);
      }
    }

    // 4. V1_FLIP_SHORT_POKER: True swing-high liquidity sweep + exhaustion + fast tape reversal
    if (tape.sfpHigh && (tape.upperWickAbs || vwapZFixed >= 1.5 || chg24 >= 12) && tape.fastFlow1 <= -20 && frBps > -5.0) {
      const hollowOrCrowded = oiStall || (hasPokerZ && pokerDivZ <= -0.4) || frBps >= 1.5;
      if (hollowOrCrowded && canFire('V1_FLIP_SHORT_POKER', ts, 6)) {
        recordTrade('V1_FLIP_SHORT_POKER', false);
      }
    }
  }
}

const summary = {};
console.log(`\nProcessed ${coinsProcessed} clean USDT-M coins in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log(`\n${'Signal Variant'.padEnd(28)} | ${'N'.padStart(4)} | ${'Coins'.padStart(5)} | ${'WR%'.padStart(5)} | ${'PF'.padStart(5)} | ${'REAL%'.padStart(6)} | ${'STR%'.padStart(6)} | ${'8h%'.padStart(6)} | ${'MFE/MAE'.padStart(11)} | ${'dayT'.padStart(5)} | ${'Ex3C%'.padStart(6)} | ${'Port(DD)'.padStart(15)}`);
console.log('-'.repeat(126));

for (const [key, trades] of Object.entries(buckets)) {
  const s = summarize(trades);
  summary[key] = s;
  const mfeMae = `${s.mfe}/${s.mae}`;
  const port = `${s.port_net >= 0 ? '+' : ''}${s.port_net}% (${s.port_dd}%)`;
  console.log(
    `${key.padEnd(28)} | ${String(s.n).padStart(4)} | ${String(s.coins).padStart(5)} | ${String(s.wr).padStart(5)} | ${String(s.pf).padStart(5)} | ` +
    `${(s.avg_real >= 0 ? '+' : '') + s.avg_real}`.padStart(6) + ' | ' +
    `${(s.avg_str >= 0 ? '+' : '') + s.avg_str}`.padStart(6) + ' | ' +
    `${(s.avg_8h >= 0 ? '+' : '') + s.avg_8h}`.padStart(6) + ' | ' +
    `${mfeMae.padStart(11)} | ${String(s.dayT ?? 'NA').padStart(5)} | ` +
    `${(s.ex3c_avg >= 0 ? '+' : '') + s.ex3c_avg}`.padStart(6) + ` | ${port.padStart(15)}`
  );
  console.log(`   Eras (STRESS 70b): Q4_25=${s.eras.Q4_25} | H1_26=${s.eras.H1_26} | H2_26=${s.eras.H2_26}`);
}

await fs.writeFile(OUT_JSON, JSON.stringify({ coinsProcessed, window: '2025-10-01..2026-12-25', summary }, null, 2) + '\n');

const md = [
  '# Poker-Machine & Market-Maker Reader Signal Ablation Report',
  '',
  `**Window:** 15 strict unseen OOS months (\`2025-10-01\` to \`2026-12-25\`; \`2025-07..09\` causal warmup only).  `,
  `**Universe:** ${coinsProcessed} clean USDT-M perps in \`token_scanner_cache_red/\` (\`qv24 >= $5M\`), exact historical funding settlements, \`STRESS 70 bps\` RT + \`2%\` SL overshoot.  `,
  '**Brackets:** Longs = `10% SL / 20% TP / 24h`, Shorts = `8% SL / 16% TP / 24h`, plus raw `8h` directional hold (`70 bps` RT).',
  '',
  '| Signal Variant | N | Coins | WR% | PF | REAL (40b) | STRESS (70b) | 8h Raw (70b) | MFE / MAE | Day t-stat | Ex-Top3C | Equal-10% Port (MaxDD) | Q4_25 / H1_26 / H2_26 |',
  '| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |',
];
for (const [key, s] of Object.entries(summary)) {
  md.push(
    `| \`${key}\` | ${s.n} | ${s.coins} | ${s.wr}% | ${s.pf} | ${s.avg_real >= 0 ? '+' : ''}${s.avg_real}% | ` +
    `${s.avg_str >= 0 ? '+' : ''}${s.avg_str}% | ${s.avg_8h >= 0 ? '+' : ''}${s.avg_8h}% | ${s.mfe}% / ${s.mae}% | ` +
    `${s.dayT ?? 'NA'} | ${s.ex3c_avg >= 0 ? '+' : ''}${s.ex3c_avg}% | ${s.port_net >= 0 ? '+' : ''}${s.port_net}% (${s.port_dd}%) | ` +
    `${s.eras.Q4_25} / ${s.eras.H1_26} / ${s.eras.H2_26} |`
  );
}
await fs.writeFile(OUT_MD, md.join('\n') + '\n');
console.log(`\nSaved -> ${OUT_JSON}\nSaved -> ${OUT_MD}`);
