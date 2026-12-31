/**
 * Signal Remodel Lab — Round 1:
 *   1) PURE DIRECTIONAL EDGE vs EXECUTION ANATOMY across ALL 12 months of 2026 (H1 OOS vs H2)
 *      - Raw forward returns (+1h, +4h, +8h, +24h, +48h) with ZERO SL/TP distortion
 *      - Execution matrix: Live 8h TP1->BE vs 8h No-TP1 vs 24h No-TP1 vs 48h Wide (SL12/TP25)
 *   2) SQUEEZE_TRAP LONG-BLOCK AUDIT:
 *      - How many STRONG_LONG & CAPITULATION_FLIP setups get intercepted by SQUEEZE_TRAP?
 *      - What is the forward LONG return of SQUEEZE_TRAP (all vs blocked-STRONG_LONG)?
 *   3) CAPITULATION_FLIP `chg24 <= -15%` BLIND H1 2026 OOS VERIFICATION
 *
 * Workspace: /Users/tenebrisx/Downloads/token-scanner copy (live repo untouched)
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner copy/src/backtest/shadowWalletResMom.js';
import { CONFIG } from '/Users/tenebrisx/Downloads/token-scanner copy/src/config.js';

const CACHE = '/Users/tenebrisx/token_scanner_cache';
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_JSON = '/Users/tenebrisx/Downloads/token-scanner copy/research/signal_remodel_lab/r1_results.json';
const VAULTS = [
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d']
];

const M15 = 900_000, HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const H1_START = Date.UTC(2026, 0, 1);
const H2_START = Date.UTC(2026, 6, 1);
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

function forwardRet(kl, fp, eIdx, isL, hours, rtFee = 0.25) {
  const ePx = +kl[eIdx]?.[1];
  const xIdx = eIdx + hours * 4 - 1;
  if (!(ePx > 0) || xIdx >= kl.length) return null;
  const eTs = +kl[eIdx][0], xTs = +kl[xIdx][0] + M15, xPx = +kl[xIdx][4];
  const raw = ((isL ? (xPx - ePx) : (ePx - xPx)) / ePx) * 100;
  const fund = (isL ? -1 : 1) * fSum(fp, eTs, xTs) * 100;
  return raw + fund - rtFee;
}

function simExec(kl, fp, eIdx, isL, rawSl, t1, t2, cfg) {
  const ePx = +kl[eIdx]?.[1];
  if (!(ePx > 0)) return null;
  const eTs = +kl[eIdx][0];
  const slD = cfg.fixedSl > 0 ? cfg.fixedSl : rawSl;
  const tp1 = cfg.fixedTp > 0 ? cfg.fixedTp * 0.5 : t1;
  const tp2 = cfg.fixedTp > 0 ? cfg.fixedTp : t2;
  let stopPx = isL ? ePx * (1 - slD) : ePx * (1 + slD);
  const tp1Px = isL ? ePx * (1 + tp1) : ePx * (1 - tp1);
  const tp2Px = isL ? ePx * (1 + tp2) : ePx * (1 - tp2);
  const maxBars = cfg.maxH * 4;
  let tp1Hit = false;

  for (let f = 0; f < maxBars; f++) {
    const b = kl[eIdx + f]; if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const xp = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 0.995 : 1.005);
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * remR : remR;
      return Math.max(-100, d + fAcc - cfg.rtFee);
    }
    if (isL ? h >= tp2Px : l <= tp2Px) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * tp2 * 100 : tp2 * 100;
      return d + fAcc - cfg.rtFee;
    }
    if (cfg.useBe && !tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; stopPx = ePx; }
  }
  const bEnd = kl[Math.min(kl.length - 1, eIdx + maxBars - 1)];
  const fEnd = (isL ? -1 : 1) * fSum(fp, eTs, +bEnd[0] + M15) * 100;
  const remR = ((isL ? (+bEnd[4] - ePx) : (ePx - +bEnd[4])) / ePx) * 100;
  const d = tp1Hit && cfg.useBe ? 0.5 * tp1 * 100 + 0.5 * remR : remR;
  return Math.max(-100, d + fEnd - cfg.rtFee);
}

function summarizeArr(arr) {
  if (!arr.length) return { n: 0, wr: 0, pf: 0, avg: 0, sum: 0, ex10Avg: 0 };
  const w = arr.filter((x) => x > 0), l = arr.filter((x) => x <= 0);
  const gw = w.reduce((s, x) => s + x, 0), gl = Math.abs(l.reduce((s, x) => s + x, 0));
  const sorted = [...arr].sort((a, b) => b - a);
  const ex10 = sorted.slice(Math.min(10, Math.floor(arr.length * 0.15)));
  return {
    n: arr.length,
    wr: r2((w.length / arr.length) * 100),
    pf: gl > 0 ? r2(gw / gl) : 99,
    avg: r2(mean(arr)),
    sum: r2(arr.reduce((s, x) => s + x, 0)),
    ex10Avg: r2(mean(ex10))
  };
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

// Collect records for H1 & H2 across all signals + SQUEEZE_TRAP intercepts
const records = [];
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
  for (let k = 0; k < kl15.length; k++) { px.set(kl15[k][0], kl15[k][4]); qvPref[k + 1] = qvPref[k] + kl15[k][6]; }

  const lastCd = {}; // 4h per-signal cooldown so we don't double-count the same event
  for (let k = 289; k < kl15.length - 196; k++) {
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

    const ev = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: slc, fundingRate: fr, fundingVelocity: fr - pr, oiUsd: oi0 || 0, oiChangePct: oiChg1h,
      oiDivergenceBearish: oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96,
      topTraderLongShortRatio: Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0,
      retailLongRatioPct: Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : 50,
      spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false, liqFlushDetected: chg24 <= -14 && oiChg1h <= -8,
      btcRelativeStrengthPct: bN > 0 && b24 > 0 ? chg24 - ((bN - b24) / b24) * 100 : chg24, evaluatedAtMs: ts + M15
    });

    const code = ev.state?.code;
    if (!['CAPITULATION_FLIP', 'STRONG_LONG', 'STRONG_SHORT', 'FLIP_SHORT', 'SQUEEZE_TRAP'].includes(code)) continue;
    if ((lastCd[code] || 0) > ts) continue;
    lastCd[code] = ts + 4 * HOUR;

    const half = ts < H2_START ? 'H1' : 'H2';
    const isL = (code === 'CAPITULATION_FLIP' || code === 'STRONG_LONG' || code === 'SQUEEZE_TRAP');
    const atr = ev.metrics?.volRegime?.atr || cl * 0.015;
    const atrFrac = atr / cl;
    const rawSl = ev.tradePlan?.stopLoss ? Math.abs(cl - ev.tradePlan.stopLoss) / cl : Math.min(0.10, atrFrac * 2.0);
    const t1 = ev.tradePlan?.tp1 ? Math.abs(ev.tradePlan.tp1 - cl) / cl : atrFrac * 1.5;
    const t2 = ev.tradePlan?.tp2 ? Math.abs(ev.tradePlan.tp2 - cl) / cl : atrFrac * 3.2;

    // Check if SQUEEZE_TRAP blocked a STRONG_LONG or CAPITULATION_FLIP!
    let blockedLongType = null;
    if (code === 'SQUEEZE_TRAP') {
      const m = ev.metrics;
      const struct = m.structure || {};
      const volReg = m.volRegime || {};
      const wouldStrongLong =
        cvd >= 10 &&
        (struct.bosBullish || volReg.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') &&
        fr <= 0.00025 &&
        ev.longScore >= CONFIG.thresholds.highConvictionScore;
      const p4 = kl15[k - 4]?.[4] || cl;
      const recentPct = ((cl - p4) / p4) * 100;
      const wouldCapFlip =
        ((chg24 <= -14 && oiChg1h <= -8) || (recentPct <= -6 && oiChg1h <= -10)) &&
        (m.zScore <= -1.4 || struct.sfpLow) &&
        cvd >= 6;
      if (wouldCapFlip) blockedLongType = 'BLOCKED_CAP_FLIP';
      else if (wouldStrongLong) blockedLongType = 'BLOCKED_STRONG_LONG';
      else blockedLongType = 'PURE_SQUEEZE_TRAP';
    }

    records.push({
      sym, ts, half, code, blockedLongType, isL, chg24, btc1hPct, frBps: fr * 10000, zScore: ev.metrics?.zScore ?? 0,
      f1h:  forwardRet(kl15, fp, k + 1, isL, 1),
      f4h:  forwardRet(kl15, fp, k + 1, isL, 4),
      f8h:  forwardRet(kl15, fp, k + 1, isL, 8),
      f24h: forwardRet(kl15, fp, k + 1, isL, 24),
      f48h: forwardRet(kl15, fp, k + 1, isL, 48),
      ex8Be:    simExec(kl15, fp, k + 1, isL, rawSl, t1, t2, { maxH: 8,  useBe: true,  rtFee: 0.40 }),
      ex8NoBe:  simExec(kl15, fp, k + 1, isL, rawSl, t1, t2, { maxH: 8,  useBe: false, rtFee: 0.40 }),
      ex24NoBe: simExec(kl15, fp, k + 1, isL, rawSl, t1, t2, { maxH: 24, useBe: false, rtFee: 0.40 }),
      ex48Wide: simExec(kl15, fp, k + 1, isL, rawSl, t1, t2, { maxH: 48, useBe: false, fixedSl: 0.12, fixedTp: 0.25, rtFee: 0.40 }),
      // Also inverted direction for shorts
      inv8NoBe: !isL ? simExec(kl15, fp, k + 1, true, rawSl, t1, t2, { maxH: 8, useBe: false, rtFee: 0.40 }) : null,
      inv24NoBe: !isL ? simExec(kl15, fp, k + 1, true, rawSl, t1, t2, { maxH: 24, useBe: false, rtFee: 0.40 }) : null
    });
  }
}

console.log(`=== ROUND 1: 12-MONTH 2026 SIGNAL vs EXECUTION + SQUEEZE TRAP AUDIT (${coins} Binance coins, ${records.length} signals, ${((Date.now() - t0) / 1000).toFixed(1)}s) ===\n`);

console.log('--- A. PURE DIRECTIONAL EDGE (RAW FORWARD RETURNS, 0.25% RT, NO SL/TP) ---');
console.log('Signal               | Half |   n  |  +1h   |  +4h   |  +8h   |  +24h  |  +48h  | 8h WR%');
const tableA = {};
for (const code of ['CAPITULATION_FLIP', 'STRONG_LONG', 'STRONG_SHORT', 'FLIP_SHORT', 'SQUEEZE_TRAP']) {
  for (const half of ['H1', 'H2', 'ALL']) {
    const sub = records.filter((r) => r.code === code && (half === 'ALL' || r.half === half));
    if (!sub.length) continue;
    const f = (k) => mean(sub.map((x) => x[k]).filter((v) => v != null));
    const s8 = summarizeArr(sub.map((x) => x.f8h).filter((v) => v != null));
    console.log(
      `${code.padEnd(20)} | ${half.padEnd(4)} | ${String(sub.length).padStart(4)} | ${(f('f1h')>=0?'+':'')+f('f1h').toFixed(2).padStart(5)}% | ${(f('f4h')>=0?'+':'')+f('f4h').toFixed(2).padStart(5)}% | ${(f('f8h')>=0?'+':'')+f('f8h').toFixed(2).padStart(5)}% | ${(f('f24h')>=0?'+':'')+f('f24h').toFixed(2).padStart(5)}% | ${(f('f48h')>=0?'+':'')+f('f48h').toFixed(2).padStart(5)}% | ${s8.wr.toFixed(1).padStart(5)}%`
    );
    tableA[`${code}_${half}`] = { n: sub.length, f1h: r2(f('f1h')), f4h: r2(f('f4h')), f8h: r2(f('f8h')), f24h: r2(f('f24h')), f48h: r2(f('f48h')), wr8h: s8.wr };
  }
}

console.log('\n--- B. EXECUTION ANATOMY (ALL 12 MONTHS 2026, 0.40% RT FRICTION) ---');
console.log('Signal               |  n  | Live 8h TP1->BE   | 8h No-TP1         | 24h No-TP1        | 48h Wide SL12/TP25 | Inverted 8h/24h');
const tableB = {};
for (const code of ['CAPITULATION_FLIP', 'STRONG_LONG', 'STRONG_SHORT', 'FLIP_SHORT', 'SQUEEZE_TRAP']) {
  const sub = records.filter((r) => r.code === code);
  if (!sub.length) continue;
  const s1 = summarizeArr(sub.map((x) => x.ex8Be).filter((v) => v != null));
  const s2 = summarizeArr(sub.map((x) => x.ex8NoBe).filter((v) => v != null));
  const s3 = summarizeArr(sub.map((x) => x.ex24NoBe).filter((v) => v != null));
  const s4 = summarizeArr(sub.map((x) => x.ex48Wide).filter((v) => v != null));
  const inv8 = summarizeArr(sub.map((x) => x.inv8NoBe).filter((v) => v != null));
  const inv24 = summarizeArr(sub.map((x) => x.inv24NoBe).filter((v) => v != null));
  const fmt = (s) => `PF ${s.pf.toFixed(2)} (${s.avg>=0?'+':''}${s.avg.toFixed(2)}%)`.padEnd(17);
  const invStr = inv8.n ? `8h:PF ${inv8.pf}(${inv8.avg>=0?'+':''}${inv8.avg}%) 24h:PF ${inv24.pf}(${inv24.avg>=0?'+':''}${inv24.avg}%)` : '—';
  console.log(`${code.padEnd(20)} | ${String(sub.length).padStart(3)} | ${fmt(s1)} | ${fmt(s2)} | ${fmt(s3)} | ${fmt(s4)} | ${invStr}`);
  tableB[code] = { n: sub.length, ex8Be: s1, ex8NoBe: s2, ex24NoBe: s3, ex48Wide: s4, inv8, inv24 };
}

console.log('\n--- C. SQUEEZE_TRAP LONG-BLOCK AUTOPSY (LONG DIRECTION, ALL 12M 2026) ---');
const sqAll = records.filter((r) => r.code === 'SQUEEZE_TRAP');
const tableC = {};
for (const bt of ['BLOCKED_STRONG_LONG', 'BLOCKED_CAP_FLIP', 'PURE_SQUEEZE_TRAP']) {
  for (const half of ['H1', 'H2', 'ALL']) {
    const sub = sqAll.filter((r) => r.blockedLongType === bt && (half === 'ALL' || r.half === half));
    if (!sub.length) continue;
    const s8 = summarizeArr(sub.map((x) => x.f8h).filter((v) => v != null));
    const s24 = summarizeArr(sub.map((x) => x.f24h).filter((v) => v != null));
    const s48 = summarizeArr(sub.map((x) => x.ex48Wide).filter((v) => v != null));
    console.log(`${bt.padEnd(22)} | ${half.padEnd(3)} | ${String(sub.length).padStart(4)}t | Raw8h: ${s8.avg>=0?'+':''}${s8.avg.toFixed(2)}% (PF ${s8.pf}) | Raw24h: ${s24.avg>=0?'+':''}${s24.avg.toFixed(2)}% (PF ${s24.pf}) | 48hWide: ${s48.avg>=0?'+':''}${s48.avg.toFixed(2)}% (PF ${s48.pf}, EX10 ${s48.ex10Avg}%)`);
    tableC[`${bt}_${half}`] = { n: sub.length, s8, s24, s48 };
  }
}

console.log('\n--- D. CAPITULATION_FLIP `chg24 <= -15%` BLIND H1 vs H2 2026 CHECK (0.40% RT) ---');
const caps = records.filter((r) => r.code === 'CAPITULATION_FLIP');
const tableD = {};
for (const [lbl, fn] of [
  ['RAW CAP_FLIP', () => true],
  ['chg24 <= -15%', (r) => r.chg24 <= -15],
  ['chg24 <= -20%', (r) => r.chg24 <= -20],
  ['chg24 <= -15% & btc1h>-0.5', (r) => r.chg24 <= -15 && r.btc1hPct > -0.5]
]) {
  for (const half of ['H1', 'H2', 'ALL']) {
    const sub = caps.filter((r) => fn(r) && (half === 'ALL' || r.half === half));
    const s8 = summarizeArr(sub.map((x) => x.ex8NoBe).filter((v) => v != null));
    const s24 = summarizeArr(sub.map((x) => x.ex24NoBe).filter((v) => v != null));
    const s48 = summarizeArr(sub.map((x) => x.ex48Wide).filter((v) => v != null));
    console.log(`${lbl.padEnd(26)} | ${half.padEnd(3)} | ${String(sub.length).padStart(3)}t | 8hNoBE: PF ${s8.pf.toFixed(2)} (${s8.avg>=0?'+':''}${s8.avg}%) | 24hNoBE: PF ${s24.pf.toFixed(2)} (${s24.avg>=0?'+':''}${s24.avg}%) | 48hWide: PF ${s48.pf.toFixed(2)} (${s48.avg>=0?'+':''}${s48.avg}%)`);
    tableD[`${lbl}_${half}`] = { n: sub.length, s8, s24, s48 };
  }
}

await fs.writeFile(OUT_JSON, JSON.stringify({ generatedAt: new Date().toISOString(), coins, totalSignals: records.length, tableA, tableB, tableC, tableD }, null, 2));
console.log(`\nSaved Round 1 JSON to ${OUT_JSON}`);
