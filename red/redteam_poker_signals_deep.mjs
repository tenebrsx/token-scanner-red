/**
 * redteam_poker_signals_deep.mjs
 *
 * Phase 2 Deep Diagnostic & Causal Feature Discovery for:
 *   STRONG_LONG, STRONG_SHORT, CAPITULATION_FLIP, and FLIP_SHORT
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
const OUT_JSON = path.join(RED_ROOT, 'red/poker_signals_deep_results.json');
const OUT_MD = path.join(RED_ROOT, 'red/POKER_SIGNALS_DEEP_REPORT.md');

const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];

const HOUR = 3_600_000;
const DAY = 86_400_000;
const M1 = 60_000;
const OOS_START = Date.UTC(2025, 9, 1);
const OOS_END = Date.UTC(2026, 11, 25);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const eraOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'Q4_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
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
  for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; }
  return { ts, pref };
}
function ub(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; }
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
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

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
  const sd = Math.sqrt(Math.max(0, sum2 / n - m * m));
  return sd < 1e-9 ? 0 : (cur - m) / sd;
}

function fixedRollingVwapZ(kl, k, win = 48) {
  const start = Math.max(0, k - win + 1);
  let pv = 0, vSum = 0;
  for (let i = start; i <= k; i++) {
    const b = kl[i];
    const tp = (b[2] + b[3] + b[4]) / 3;
    const vol = b[5] || 1;
    pv += tp * vol; vSum += vol;
  }
  const vwap = vSum > 0 ? pv / vSum : kl[k][4];
  let devSum = 0, cnt = 0;
  for (let i = start; i <= k; i++) { devSum += (kl[i][4] - vwap) ** 2; cnt++; }
  const sd = Math.sqrt(devSum / Math.max(1, cnt));
  return sd > 1e-12 ? (kl[k][4] - vwap) / sd : 0;
}

function atrFracAt(kl, k, n = 14) {
  let sum = 0, cnt = 0;
  for (let i = Math.max(1, k - n + 1); i <= k; i++) {
    const h = kl[i][2], l = kl[i][3], pc = kl[i - 1][4];
    sum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    cnt++;
  }
  return cnt > 0 && kl[k][4] > 0 ? (sum / cnt) / kl[k][4] : 0.02;
}

function simExec(kl, fp, startIdx, isLong, { maxH = 8, sl = 0.10, tp = 0.20, limAtr = 0, atrF = 0.02, waitH = 4, rtFeePct = 0.70, slSlip = 0.02 } = {}) {
  if (startIdx < 0 || startIdx >= kl.length) return null;
  let idx0 = startIdx;
  let ePx = kl[idx0][1];
  if (!(ePx > 0)) return null;
  let fee = rtFeePct;

  if (limAtr > 0) {
    const pb = Math.min(0.08, atrF * limAtr);
    const target = isLong ? ePx * (1 - pb) : ePx * (1 + pb);
    let filled = -1;
    for (let w = 0; w < waitH; w++) {
      const b = kl[startIdx + w];
      if (!b) break;
      // Strict 5 bps trade-through on 1h bar
      if (isLong ? b[3] <= target * 0.9995 : b[2] >= target * 1.0005) { filled = startIdx + w; break; }
    }
    if (filled < 0) return null;
    idx0 = filled;
    ePx = target;
    fee = Math.max(0.20, rtFeePct - 0.20); // maker entry savings (~20 bps in STRESS: 70 -> 50 bps)
  }

  const eTs = kl[idx0][0];
  const stopPx = sl > 0 ? (isLong ? ePx * (1 - sl) : ePx * (1 + sl)) : (isLong ? -Infinity : Infinity);
  const tpPx = tp > 0 ? (isLong ? ePx * (1 + tp) : ePx * (1 - tp)) : (isLong ? Infinity : -Infinity);

  let mfe = 0, mae = 0;
  for (let f = 0; f < maxH; f++) {
    const idx = idx0 + f;
    if (idx >= kl.length) break;
    const [bts, o, h, l] = kl[idx];
    if (isLong ? l <= stopPx : h >= stopPx) {
      const fAcc = (isLong ? -1 : 1) * fundSum(fp, eTs, bts) * 100;
      const refO = f === 0 && limAtr > 0 ? stopPx : o;
      const xp = (isLong ? Math.min(stopPx, refO) : Math.max(stopPx, refO)) * (isLong ? (1 - slSlip) : (1 + slSlip));
      const dir = ((isLong ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      return { net: Math.max(-100, dir + fAcc - fee), mfe, mae, exitTs: bts + HOUR };
    }
    const hiR = ((isLong ? (h - ePx) : (ePx - l)) / ePx) * 100;
    const loR = ((isLong ? (l - ePx) : (ePx - h)) / ePx) * 100;
    if (hiR > mfe) mfe = hiR;
    if (loR < mae) mae = loR;
    if (isLong ? h >= tpPx : l <= tpPx) {
      const fAcc = (isLong ? -1 : 1) * fundSum(fp, eTs, bts) * 100;
      return { net: tp * 100 + fAcc - fee, mfe, mae, exitTs: bts + HOUR };
    }
  }
  const endIdx = Math.min(kl.length - 1, idx0 + maxH - 1);
  const bEnd = kl[endIdx];
  const fEnd = (isLong ? -1 : 1) * fundSum(fp, eTs, bEnd[0] + HOUR) * 100;
  const dir = ((isLong ? (bEnd[4] - ePx) : (ePx - bEnd[4])) / ePx) * 100;
  return { net: Math.max(-100, dir + fEnd - fee), mfe, mae, exitTs: bEnd[0] + HOUR };
}

function stats(arr) {
  if (!arr.length) return { n: 0, coins: 0, wr: 0, pf: 0, avg: 0, dayT: null, ex3c: 0, port: 0, dd: 0, eras: '' };
  const w = arr.filter((x) => x.net > 0);
  const l = arr.filter((x) => x.net <= 0);
  const gW = w.reduce((s, x) => s + x.net, 0);
  const gL = Math.abs(l.reduce((s, x) => s + x.net, 0));
  const days = new Map(), cSum = new Map(), era = { Q4_25: [], H1_26: [], H2_26: [] };
  for (const x of arr) {
    const d = Math.floor(x.ts / DAY);
    const b = days.get(d) || [0, 0]; b[0] += x.net; b[1]++; days.set(d, b);
    cSum.set(x.sym, (cSum.get(x.sym) || 0) + x.net);
    era[eraOf(x.ts)].push(x.net);
  }
  const da = [...days.values()].map(([s, c]) => s / c);
  const dayT = da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null;
  const top3 = new Set([...cSum.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([s]) => s));
  const ex3 = arr.filter((x) => !top3.has(x.sym));

  const ord = [...arr].sort((a, b) => a.ts - b.ts || a.sym.localeCompare(b.sym));
  let eq = 1000, peak = 1000, dd = 0; const open = [];
  const closeTo = (lim) => {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= lim) {
      const c = open.shift(); eq += eq * 0.10 * (c.net / 100);
      if (eq > peak) peak = eq; dd = Math.max(dd, peak > 0 ? ((peak - eq) / peak) * 100 : 0);
    }
  };
  for (const tr of ord) { closeTo(tr.ts); if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue; open.push(tr); }
  closeTo(Infinity);

  const fEra = (e) => e.length ? `${mean(e) >= 0 ? '+' : ''}${r2(mean(e))}% (${e.length})` : 'n=0';
  return {
    n: arr.length, coins: cSum.size, wr: r2((w.length / arr.length) * 100), pf: gL > 0 ? r2(gW / gL) : 99,
    avg: r2(mean(arr.map((x) => x.net))), dayT, ex3c: ex3.length ? r2(mean(ex3.map((x) => x.net))) : 0,
    port: r2(((eq - 1000) / 1000) * 100), dd: r2(dd),
    eras: `${fEra(era.Q4_25)} | ${fEra(era.H1_26)} | ${fEra(era.H2_26)}`,
  };
}

const t0 = Date.now();
const btcPx = new Map();
{
  const klArr = [];
  for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m', 'BTCUSDT.json')); if (Array.isArray(k)) klArr.push(...k); }
  for (const r of agg1h(klArr)) btcPx.set(r[0], r[4]);
}

const sSet = new Set();
for (const [v] of VAULTS) {
  for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
    if (!f.endsWith('.json')) continue;
    const s = f.replace('.json', '');
    if (s !== 'BTCUSDT' && !isExcludedResMomSymbol(s)) sSet.add(s);
  }
}
const syms = [...sSet].sort();

// Collect ALL test buckets
const tests = {
  // 1. CAPITULATION_FLIP — Fast 8h Horizon & Maker Limit & Poker Filters
  'CAP_V0_24H_MKT (base)': [],
  'CAP_V0_8H_MKT': [],
  'CAP_V0_8H_LIM_0.5ATR': [],
  'CAP_V0_8H_LIM_FR_NEG': [],     // frBps <= -1
  'CAP_V0_8H_LIM_BTC_FLUSH': [],  // btc4h <= -2 or btc24 <= -5
  'CAP_V0_8H_LIM_WHALE_UP': [],   // whaleLS >= 1.0 or whaleZ >= 0

  // 2. FLIP_SHORT — Can it be fixed as a SHORT, or is it a true Reverse-MM LONG?
  'FLIPS_V0_24H_SHORT (base)': [],
  'FLIPS_V0_8H_SHORT': [],
  'FLIPS_EUPHORIA_SHORT_24H': [],     // True blow-off: chg24>=25 + frBps>=2 + retail>=60 + vwapZ>=1.5
  'FLIPS_EUPHORIA_SHORT_LIM': [],     // Same + +0.5*ATR sell limit
  'FLIPS_INVERTED_8H_MKT (LONG)': [], // Invert V0 FLIP_SHORT -> LONG 8h market
  'FLIPS_INVERTED_8H_LIM (LONG)': [], // Invert V0 FLIP_SHORT -> LONG 8h -0.5*ATR buy limit
  'FLIPS_INVERTED_24H_LIM (LONG)': [],

  // 3. STRONG_SHORT — Can it be fixed as a SHORT, vs. INV8H_REVERSAL?
  'SS_V0_24H_SHORT (base)': [],
  'SS_INVERTED_8H_LIM (INV8H)': [],
  'SS_POKER_BLOWOFF_SHORT_24H': [],   // Blow-off exhaustion short: chg24>=20 + frBps>=3 + oiChg4>=5 + upperWick/sfpHigh + retail>=58
  'SS_POKER_BLOWOFF_SHORT_LIM': [],   // Same + +0.5*ATR sell limit

  // 4. STRONG_LONG — Momentum vs. Flush Reclaim + Poker Sizing
  'SL_V0_24H_MKT (base)': [],
  'SL_V0_24H_LIM_0.5ATR': [],
  'SL_V0_48H_LIM_0.5ATR': [],
  'SL_POKER_FLUSH_RECLAIM_24H': [],   // Deep flush reclaim: btc4h<=-2.5 or btc24<=-5, chg24<=-12, oiChg4<=-6, frBps<=0, whaleLS>=1.0
  'SL_POKER_FLUSH_RECLAIM_LIM': [],   // Same + -0.5*ATR buy limit
};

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

  const kl = agg1h(klArr);
  const px = new Map();
  const qvPref = new Float64Array(kl.length + 1);
  const whSeries = new Float64Array(kl.length);
  const rtSeries = new Float64Array(kl.length);

  for (let k = 0; k < kl.length; k++) {
    px.set(kl[k][0], kl[k][4]);
    qvPref[k + 1] = qvPref[k] + (kl[k][6] || 0);
    const mTs = kl[k][0] - HOUR;
    const wv = +wh[mTs], rv = +rt[mTs];
    whSeries[k] = Number.isFinite(wv) && wv > 0 ? wv : NaN;
    rtSeries[k] = Number.isFinite(rv) && rv > 0 && rv < 100 ? rv : NaN;
  }

  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const fp = buildFundPref(fl);
  const last = {};
  const cd = (key, ts, h = 6) => { if (last[key] !== undefined && ts - last[key] < h * HOUR) return false; last[key] = ts; return true; };

  const pushSim = (key, k, isLong, cfg) => {
    const r = simExec(kl, fp, k + 1, isLong, cfg);
    if (r) tests[key].push({ sym, ts: kl[k][0], ...r });
  };

  for (let k = 60; k < kl.length - 50; k++) {
    const ts = kl[k][0];
    if (ts < OOS_START || ts > OOS_END) continue;
    const cl = kl[k][4], p24 = px.get(ts - DAY), p4 = px.get(ts - 4 * HOUR);
    if (!(cl > 0 && p24 > 0 && p4 > 0)) continue;
    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 24)];
    if (qv24 < 5e6) continue;

    const chg24 = ((cl - p24) / p24) * 100;
    const bNow = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0, b4 = btcPx.get(ts - 4 * HOUR) || 0;
    const btc24 = bNow > 0 && b24 > 0 ? ((bNow - b24) / b24) * 100 : 0;
    const btc4h = bNow > 0 && b4 > 0 ? ((bNow - b4) / b4) * 100 : 0;

    const mTs = ts - HOUR;
    const oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
    const oiChg4 = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : 0;
    const hasOi = oi0 > 0 && oi4 > 0;
    const { rate: fr, prevRate } = fastFundAt(fl, fp.ts, ts);
    const frBps = fr * 10000;
    const topRatio = Number.isFinite(whSeries[k]) ? whSeries[k] : 1.0;
    const retailPct = Number.isFinite(rtSeries[k]) ? rtSeries[k] : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50);
    const whaleZ = causalZ(whSeries, k, 168, 48);
    const vwapZ = fixedRollingVwapZ(kl, k, 48);
    const atrF = atrFracAt(kl, k, 14);

    // Bar k wick / sweep
    const b = kl[k];
    const rng = Math.max(1e-12, b[2] - b[3]);
    const upperWickPct = (b[2] - Math.max(b[1], b[4])) / rng;
    let priorHi = -Infinity;
    for (let i = k - 12; i < k; i++) if (kl[i][2] > priorHi) priorHi = kl[i][2];
    const sfpHigh = b[2] > priorHi && b[4] < priorHi;

    // 1. Evaluate V0 stateMachine.js verbatim
    if (Math.abs(chg24) >= 8) {
      let peakOi = oi0;
      for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (v > peakOi) peakOi = v; }
      let l4H = -Infinity, pH = -Infinity;
      for (let j = k - 3; j <= k; j++) if (kl[j][2] > l4H) l4H = kl[j][2];
      for (let j = k - 11; j <= k - 4; j++) if (kl[j][2] > pH) pH = kl[j][2];
      const oiDivBear = oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96;

      const slc = new Array(49);
      for (let j = 0; j < 49; j++) {
        const x = kl[k - 48 + j];
        slc[j] = { time: x[0], open: x[1], high: x[2], low: x[3], close: x[4], volume: x[5] || 0 };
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

      if (code === 'CAPITULATION_FLIP' && cd('CAP', ts)) {
        pushSim('CAP_V0_24H_MKT (base)', k, true, { maxH: 24, sl: 0.10, tp: 0.20 });
        pushSim('CAP_V0_8H_MKT', k, true, { maxH: 8, sl: 0.10, tp: 0.20 });
        pushSim('CAP_V0_8H_LIM_0.5ATR', k, true, { maxH: 8, sl: 0.10, tp: 0.20, limAtr: 0.5, atrF });
        if (frBps <= -1.0) pushSim('CAP_V0_8H_LIM_FR_NEG', k, true, { maxH: 8, sl: 0.10, tp: 0.20, limAtr: 0.5, atrF });
        if (btc4h <= -2.0 || btc24 <= -5.0) pushSim('CAP_V0_8H_LIM_BTC_FLUSH', k, true, { maxH: 8, sl: 0.10, tp: 0.20, limAtr: 0.5, atrF });
        if (topRatio >= 1.0 || (Number.isFinite(whaleZ) && whaleZ >= 0)) pushSim('CAP_V0_8H_LIM_WHALE_UP', k, true, { maxH: 8, sl: 0.10, tp: 0.20, limAtr: 0.5, atrF });
      }

      if (code === 'FLIP_SHORT' && cd('FLIPS', ts)) {
        pushSim('FLIPS_V0_24H_SHORT (base)', k, false, { maxH: 24, sl: 0.08, tp: 0.16 });
        pushSim('FLIPS_V0_8H_SHORT', k, false, { maxH: 8, sl: 0.08, tp: 0.16 });
        pushSim('FLIPS_INVERTED_8H_MKT (LONG)', k, true, { maxH: 8, sl: 0.10, tp: 0.20 });
        pushSim('FLIPS_INVERTED_8H_LIM (LONG)', k, true, { maxH: 8, sl: 0.10, tp: 0.20, limAtr: 0.5, atrF });
        pushSim('FLIPS_INVERTED_24H_LIM (LONG)', k, true, { maxH: 24, sl: 0.10, tp: 0.20, limAtr: 0.5, atrF });
      }

      if (code === 'STRONG_SHORT' && cd('SS', ts)) {
        pushSim('SS_V0_24H_SHORT (base)', k, false, { maxH: 24, sl: 0.08, tp: 0.16 });
        pushSim('SS_INVERTED_8H_LIM (INV8H)', k, true, { maxH: 8, sl: 0.10, tp: 0.20, limAtr: 0.5, atrF });
      }

      if (code === 'STRONG_LONG' && cd('SL', ts)) {
        pushSim('SL_V0_24H_MKT (base)', k, true, { maxH: 24, sl: 0.10, tp: 0.20 });
        pushSim('SL_V0_24H_LIM_0.5ATR', k, true, { maxH: 24, sl: 0.10, tp: 0.20, limAtr: 0.5, atrF });
        pushSim('SL_V0_48H_LIM_0.5ATR', k, true, { maxH: 48, sl: 0.12, tp: 0.25, limAtr: 0.5, atrF });
      }
    }

    // 2. True Poker Blow-Off / Euphoria Shorts (NOT chasing dumps!)
    if (chg24 >= 25 && frBps >= 2.0 && retailPct >= 60 && vwapZ >= 1.5 && cd('FLIPS_EUPH', ts, 12)) {
      pushSim('FLIPS_EUPHORIA_SHORT_24H', k, false, { maxH: 24, sl: 0.08, tp: 0.16 });
      pushSim('FLIPS_EUPHORIA_SHORT_LIM', k, false, { maxH: 24, sl: 0.08, tp: 0.16, limAtr: 0.5, atrF });
    }
    if (chg24 >= 20 && frBps >= 3.0 && hasOi && oiChg4 >= 5.0 && retailPct >= 58 && (upperWickPct >= 0.35 || sfpHigh) && cd('SS_BLOW', ts, 12)) {
      pushSim('SS_POKER_BLOWOFF_SHORT_24H', k, false, { maxH: 24, sl: 0.08, tp: 0.16 });
      pushSim('SS_POKER_BLOWOFF_SHORT_LIM', k, false, { maxH: 24, sl: 0.08, tp: 0.16, limAtr: 0.5, atrF });
    }

    // 3. True Poker Flush-Reclaim Long (BTC Flush + Liquidation De-leveraging + Whale Accumulation)
    if ((btc4h <= -2.5 || btc24 <= -5.0) && chg24 <= -12 && hasOi && oiChg4 <= -6.0 && frBps <= 0.0 && topRatio >= 1.0 && cd('SL_FLUSH', ts, 12)) {
      pushSim('SL_POKER_FLUSH_RECLAIM_24H', k, true, { maxH: 24, sl: 0.12, tp: 0.25 });
      pushSim('SL_POKER_FLUSH_RECLAIM_LIM', k, true, { maxH: 24, sl: 0.12, tp: 0.25, limAtr: 0.5, atrF });
    }
  }
}

console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s — STRESS (70b mkt / 50b maker limit + 2% SL overshoot + exact funding)\n`);
console.log(`${'Variant'.padEnd(32)} | ${'N'.padStart(4)} | ${'Cns'.padStart(3)} | ${'WR%'.padStart(5)} | ${'PF'.padStart(5)} | ${'Avg%'.padStart(6)} | ${'dayT'.padStart(5)} | ${'Ex3C%'.padStart(6)} | ${'Port%(DD%)'.padStart(15)} | Q4_25 | H1_26 | H2_26`);
console.log('-'.repeat(142));

const out = {};
for (const [k, arr] of Object.entries(tests)) {
  const s = stats(arr);
  out[k] = s;
  const pStr = `${s.port >= 0 ? '+' : ''}${s.port}% (${s.dd}%)`;
  console.log(
    `${k.padEnd(32)} | ${String(s.n).padStart(4)} | ${String(s.coins).padStart(3)} | ${String(s.wr).padStart(5)} | ${String(s.pf).padStart(5)} | ` +
    `${(s.avg >= 0 ? '+' : '') + s.avg}`.padStart(6) + ` | ${String(s.dayT ?? 'NA').padStart(5)} | ` +
    `${(s.ex3c >= 0 ? '+' : '') + s.ex3c}`.padStart(6) + ` | ${pStr.padStart(15)} | ${s.eras}`
  );
}

await fs.writeFile(OUT_JSON, JSON.stringify(out, null, 2) + '\n');
console.log(`\nSaved -> ${OUT_JSON}`);
