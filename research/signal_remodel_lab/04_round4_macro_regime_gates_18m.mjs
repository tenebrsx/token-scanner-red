/**
 * Signal Remodel Lab — Round 4: Macro BTC Regime Gates Across 18 Months (BLIND 25H2 + 26H1 + 26H2)
 *
 * Part 1: CAP15 LONG BTC Crash Gate (btc24 / btc1h) + 4h cluster cap across 18M (REAL 0.40% & STRESS 0.70%)
 * Part 2: SQ_BLEED SHORT (no fund cap, !BlockedSL) BTC Macro Trend Gate (EMA7d / EMA14d / EMA30d / btc7d / btc24) + Monthly Autopsy
 * Part 3: 18-Month Realistic Portfolio Simulation ($1,000 start, 5 slots, cluster cap, 1x & 2x, REAL & STRESS)
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner copy/src/backtest/shadowWalletResMom.js';
import { CONFIG } from '/Users/tenebrisx/Downloads/token-scanner copy/src/config.js';

const CACHE = '/Users/tenebrisx/token_scanner_cache';
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_JSON = '/Users/tenebrisx/Downloads/token-scanner copy/research/signal_remodel_lab/r4_results.json';
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d']
];

const M15 = 900_000, HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const START_25H2 = Date.UTC(2025, 6, 1);
const Q4_25      = Date.UTC(2025, 9, 1);
const START_26H1 = Date.UTC(2026, 0, 1);
const Q2_26      = Date.UTC(2026, 3, 1);
const START_26H2 = Date.UTC(2026, 6, 1);
const Q4_26      = Date.UTC(2026, 9, 1);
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
function getQuarter(ts) {
  if (ts < Q4_25) return '25Q3';
  if (ts < START_26H1) return '25Q4';
  if (ts < Q2_26) return '26Q1';
  if (ts < START_26H2) return '26Q2';
  if (ts < Q4_26) return '26Q3';
  return '26Q4';
}
function getYM(ts) { return new Date(ts).toISOString().slice(0, 7); }

function simExec15m(kl, fp, eIdx, isL, cfg, customEntryPx = null) {
  if (eIdx >= kl.length) return null;
  const ePx = customEntryPx || +kl[eIdx]?.[1];
  if (!(ePx > 0)) return null;
  const eTs = +kl[eIdx][0];
  const stopPx = isL ? ePx * (1 - cfg.sl) : ePx * (1 + cfg.sl);
  const tpPx = isL ? ePx * (1 + cfg.tp) : ePx * (1 - cfg.tp);
  const maxBars = cfg.maxH * 4;

  for (let f = 0; f < maxBars; f++) {
    const b = kl[eIdx + f]; if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const xp = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 0.996 : 1.004);
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      return { ret: Math.max(-100, remR + fAcc - cfg.rtFee), entryTs: eTs, exitTs: bt + M15, reason: 'SL' };
    }
    if (isL ? h >= tpPx : l <= tpPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      return { ret: cfg.tp * 100 + fAcc - cfg.rtFee, entryTs: eTs, exitTs: bt + M15, reason: 'TP' };
    }
  }
  const bEnd = kl[Math.min(kl.length - 1, eIdx + maxBars - 1)];
  const fEnd = (isL ? -1 : 1) * fSum(fp, eTs, +bEnd[0] + M15) * 100;
  const remR = ((isL ? (+bEnd[4] - ePx) : (ePx - +bEnd[4])) / ePx) * 100;
  return { ret: Math.max(-100, remR + fEnd - cfg.rtFee), entryTs: eTs, exitTs: +bEnd[0] + M15, reason: 'TIME' };
}

function findLimitDip15m(kl, startIdx, dipPct, maxWaitBars) {
  const refPx = +kl[startIdx]?.[1];
  if (!(refPx > 0)) return null;
  const target = refPx * (1 - dipPct);
  for (let i = 0; i < maxWaitBars; i++) {
    const b = kl[startIdx + i]; if (!b) break;
    if (+b[3] <= target) return { idx: startIdx + i, px: Math.min(target, +b[1]) };
  }
  return null;
}

function stats(arr) {
  const v = arr.filter((x) => x != null && Number.isFinite(x));
  if (!v.length) return { n: 0, wr: 0, pf: 0, avg: 0, sum: 0, ex5: 0, ex10: 0 };
  const w = v.filter((x) => x > 0), l = v.filter((x) => x <= 0);
  const gw = w.reduce((s, x) => s + x, 0), gl = Math.abs(l.reduce((s, x) => s + x, 0));
  const sorted = [...v].sort((a, b) => b - a);
  return {
    n: v.length, wr: r2((w.length / v.length) * 100), pf: gl > 0 ? r2(gw / gl) : 99,
    avg: r2(mean(v)), sum: r2(v.reduce((s, x) => s + x, 0)),
    ex5: r2(mean(sorted.slice(Math.min(5, Math.floor(v.length * 0.2))))),
    ex10: r2(mean(sorted.slice(Math.min(10, Math.floor(v.length * 0.2)))))
  };
}

function fmtRow(lbl, sub, getter, useEx10 = true) {
  const all = stats(sub.map(getter));
  const p25 = stats(sub.filter((r) => r.period === '25H2').map(getter));
  const p26a = stats(sub.filter((r) => r.period === '26H1').map(getter));
  const p26b = stats(sub.filter((r) => r.period === '26H2').map(getter));
  const s = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(2)}%`;
  const ex = useEx10 ? all.ex10 : all.ex5;
  const exLbl = useEx10 ? 'EX10' : 'EX5 ';
  console.log(
    `${lbl.padEnd(35)} | ${String(all.n).padStart(4)}t | WR ${all.wr.toFixed(1).padStart(5)}% | PF ${all.pf.toFixed(2).padStart(5)} | Avg ${s(all.avg).padStart(7)} | ${exLbl} ${s(ex).padStart(7)} | 25H2:${p25.pf.toFixed(2)}(${s(p25.avg)},${p25.n}t) | 26H1:${p26a.pf.toFixed(2)}(${s(p26a.avg)},${p26a.n}t) | 26H2:${p26b.pf.toFixed(2)}(${s(p26b.avg)},${p26b.n}t)`
  );
  return { all, p25, p26a, p26b };
}

function runPortfolio(trades, { startEq = 1000, maxSlots = 5, lev = 1.0, maxLongsPer4h = 2 }) {
  const sorted = [...trades].filter((t) => t && t.entryTs && t.exitTs).sort((a, b) => a.entryTs - b.entryTs);
  let eq = startEq, peak = startEq, maxDD = 0;
  let open = [], executed = [], consecLoss = 0, maxConsecLoss = 0;
  const recentLongTs = [];
  const qPnl = { '25Q3': 0, '25Q4': 0, '26Q1': 0, '26Q2': 0, '26Q3': 0, '26Q4': 0 };

  const closeUpTo = (ts) => {
    open.sort((a, b) => a.exitTs - b.exitTs);
    const keep = [];
    for (const pos of open) {
      if (pos.exitTs <= ts) {
        const pnl = pos.notional * (pos.ret / 100);
        eq += pnl;
        qPnl[pos.q] = (qPnl[pos.q] || 0) + pnl;
        if (eq > peak) peak = eq;
        const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
        if (dd > maxDD) maxDD = dd;
        if (pos.ret <= 0) { consecLoss++; if (consecLoss > maxConsecLoss) maxConsecLoss = consecLoss; }
        else consecLoss = 0;
        executed.push({ ...pos, pnl, eqAfter: eq });
      } else keep.push(pos);
    }
    open = keep;
  };

  for (const tr of sorted) {
    closeUpTo(tr.entryTs);
    if (open.length >= maxSlots) continue;
    if (open.some((p) => p.sym === tr.sym)) continue;
    if (tr.side === 'LONG') {
      const recent = recentLongTs.filter((t) => tr.entryTs - t < 4 * HOUR);
      if (recent.length >= maxLongsPer4h) continue;
      recentLongTs.push(tr.entryTs);
    }
    const notional = (eq / maxSlots) * lev;
    if (notional <= 10) continue;
    open.push({ ...tr, notional });
  }
  closeUpTo(Infinity);

  const st = stats(executed.map((x) => x.ret));
  const netPct = ((eq - startEq) / startEq) * 100;
  return {
    finalEq: r2(eq), netPct: r2(netPct), maxDD: r2(maxDD), calmar: r2(maxDD > 0 ? netPct / maxDD : 99),
    n: executed.length, longs: executed.filter((x) => x.side === 'LONG').length,
    shorts: executed.filter((x) => x.side === 'SHORT').length,
    wr: st.wr, pf: st.pf, avg: st.avg, maxConsecLoss,
    qPnl: Object.fromEntries(Object.entries(qPnl).map(([k, v]) => [k, r2(v)]))
  };
}

const t0 = Date.now();
const btcArr = [];
for (const [v] of VAULTS) {
  const k = await readJson(path.join(CACHE, v, 'klines15m', 'BTCUSDT.json'));
  if (Array.isArray(k)) btcArr.push(...k);
}
const btc15 = dedupeSortKlines(btcArr);
const btcPx = new Map(), btcEma7d = new Map(), btcEma14d = new Map(), btcEma30d = new Map();
let e7 = 0, e14 = 0, e30 = 0;
const a7 = 2 / (7 * 96 + 1), a14 = 2 / (14 * 96 + 1), a30 = 2 / (30 * 96 + 1);
for (let i = 0; i < btc15.length; i++) {
  const ts = btc15[i][0], cl = btc15[i][4];
  e7  = i === 0 ? cl : a7  * cl + (1 - a7)  * e7;
  e14 = i === 0 ? cl : a14 * cl + (1 - a14) * e14;
  e30 = i === 0 ? cl : a30 * cl + (1 - a30) * e30;
  btcPx.set(ts, cl); btcEma7d.set(ts, e7); btcEma14d.set(ts, e14); btcEma30d.set(ts, e30);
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

const sqBleeds = [], cap15s = [];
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
  for (let k = 289; k < kl15.length - 300; k++) {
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

    const bN = btcPx.get(ts) || 0, b1 = btcPx.get(ts - HOUR) || 0, b24 = btcPx.get(ts - DAY) || 0, b7d = btcPx.get(ts - 7 * DAY) || 0;
    const btc1hPct = bN && b1 ? ((bN - b1) / b1) * 100 : 0;
    const btc24Pct = bN && b24 ? ((bN - b24) / b24) * 100 : 0;
    const btc7dPct = bN && b7d ? ((bN - b7d) / b7d) * 100 : 0;
    const btcBel7  = bN > 0 && bN < (btcEma7d.get(ts) || 0);
    const btcBel14 = bN > 0 && bN < (btcEma14d.get(ts) || 0);
    const btcBel30 = bN > 0 && bN < (btcEma30d.get(ts) || 0);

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
    if (code !== 'CAPITULATION_FLIP' && code !== 'SQUEEZE_TRAP') continue;
    if ((lastCd[code] || 0) > ts) continue;
    lastCd[code] = ts + 4 * HOUR;

    const period = getPeriod(ts), q = getQuarter(ts), ym = getYM(ts);
    const btcMeta = { btc1hPct, btc24Pct, btc7dPct, btcBel7, btcBel14, btcBel30 };

    if (code === 'CAPITULATION_FLIP' && chg24 <= -15) {
      const dip2 = findLimitDip15m(kl15, k + 1, 0.02, 16);
      cap15s.push({
        sym, ts, period, q, ym, chg24, fr, ...btcMeta,
        m12_25_48:   simExec15m(kl15, fp, k + 1, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }),
        m12_25_48s:  simExec15m(kl15, fp, k + 1, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.70 }),
        m15_30_72:   simExec15m(kl15, fp, k + 1, true, { sl: 0.15, tp: 0.30, maxH: 72, rtFee: 0.40 }),
        dip2_12_25:  dip2 ? simExec15m(kl15, fp, dip2.idx, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }, dip2.px) : null,
        dip2_12_25s: dip2 ? simExec15m(kl15, fp, dip2.idx, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.70 }, dip2.px) : null
      });
    } else if (code === 'SQUEEZE_TRAP' && chg24 < 0) {
      const m = ev.metrics, struct = m.structure || {}, volReg = m.volRegime || {};
      const isBlockedSL =
        cvd >= 10 &&
        (struct.bosBullish || volReg.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') &&
        fr <= 0.00025 &&
        ev.longScore >= CONFIG.thresholds.highConvictionScore;
      if (isBlockedSL) continue;
      sqBleeds.push({
        sym, ts, period, q, ym, chg24, fr, ...btcMeta,
        s8_16_24:  simExec15m(kl15, fp, k + 1, false, { sl: 0.08, tp: 0.16, maxH: 24, rtFee: 0.40 }),
        s8_16_24s: simExec15m(kl15, fp, k + 1, false, { sl: 0.08, tp: 0.16, maxH: 24, rtFee: 0.70 })
      });
    }
  }
}

console.log(`=== ROUND 4: MACRO BTC REGIME GATES (18M: BLIND 25H2 + 26H1 + 26H2, ${coins} coins, ${((Date.now() - t0) / 1000).toFixed(1)}s) ===\n`);

console.log('--- PART 1: CAP15 LONG + BTC CRASH GATE ---');
const p1 = {
  raw_dip:     fmtRow('CAP15 Dip (NO BTC GATE)',           cap15s, (r) => r.dip2_12_25?.ret, false),
  g20_dip:     fmtRow('CAP15 Dip (btc24>-2 & btc1h>-0.5)', cap15s.filter((r) => r.btc24Pct > -2.0 && r.btc1hPct > -0.5), (r) => r.dip2_12_25?.ret, false),
  g20_dip_s:   fmtRow('CAP15 Dip (btc24>-2,-0.5) STRESS',  cap15s.filter((r) => r.btc24Pct > -2.0 && r.btc1hPct > -0.5), (r) => r.dip2_12_25s?.ret, false),
  g20_mkt:     fmtRow('CAP15 Mkt (btc24>-2 & btc1h>-0.5)', cap15s.filter((r) => r.btc24Pct > -2.0 && r.btc1hPct > -0.5), (r) => r.m12_25_48?.ret, false),
  g20_72:      fmtRow('CAP15 72h (btc24>-2 & btc1h>-0.5)', cap15s.filter((r) => r.btc24Pct > -2.0 && r.btc1hPct > -0.5), (r) => r.m15_30_72?.ret, false),
  g15_dip:     fmtRow('CAP15 Dip (btc24>-1.5 & 1h>-0.5)',  cap15s.filter((r) => r.btc24Pct > -1.5 && r.btc1hPct > -0.5), (r) => r.dip2_12_25?.ret, false),
  g25_dip:     fmtRow('CAP15 Dip (btc24>-2.5 & 1h>-0.5)',  cap15s.filter((r) => r.btc24Pct > -2.5 && r.btc1hPct > -0.5), (r) => r.dip2_12_25?.ret, false)
};

console.log('\n--- PART 2: SQ_BLEED SHORT (NO FUND CAP, !BlkSL) + BTC MACRO TREND GATE ---');
const p2 = {
  raw:      fmtRow('SQ_BLEED ALL (NO BTC GATE)',        sqBleeds, (r) => r.s8_16_24?.ret),
  ema7:     fmtRow('SQ_BLEED BTC < EMA7d',              sqBleeds.filter((r) => r.btcBel7), (r) => r.s8_16_24?.ret),
  ema14:    fmtRow('SQ_BLEED BTC < EMA14d',             sqBleeds.filter((r) => r.btcBel14), (r) => r.s8_16_24?.ret),
  ema30:    fmtRow('SQ_BLEED BTC < EMA30d',             sqBleeds.filter((r) => r.btcBel30), (r) => r.s8_16_24?.ret),
  ema30_s:  fmtRow('SQ_BLEED BTC < EMA30d STRESS',      sqBleeds.filter((r) => r.btcBel30), (r) => r.s8_16_24s?.ret),
  b7Neg:    fmtRow('SQ_BLEED btc7d < 0%',               sqBleeds.filter((r) => r.btc7dPct < 0), (r) => r.s8_16_24?.ret),
  b7M2:     fmtRow('SQ_BLEED btc7d < -2%',              sqBleeds.filter((r) => r.btc7dPct < -2), (r) => r.s8_16_24?.ret),
  b24Neg:   fmtRow('SQ_BLEED btc24 < 0%',               sqBleeds.filter((r) => r.btc24Pct < 0), (r) => r.s8_16_24?.ret),
  e14_b24:  fmtRow('SQ_BLEED BTC<EMA14d & btc24<0',     sqBleeds.filter((r) => r.btcBel14 && r.btc24Pct < 0), (r) => r.s8_16_24?.ret),
  e30_b24:  fmtRow('SQ_BLEED BTC<EMA30d & btc24<0',     sqBleeds.filter((r) => r.btcBel30 && r.btc24Pct < 0), (r) => r.s8_16_24?.ret)
};

console.log('\n--- PART 2B: SQ_BLEED MONTHLY BREAKDOWN (NO BTC GATE vs BTC < EMA30d) ---');
const yms = [...new Set(sqBleeds.map((r) => r.ym))].sort();
for (const ym of yms) {
  const sAll = stats(sqBleeds.filter((r) => r.ym === ym).map((r) => r.s8_16_24?.ret));
  const sE30 = stats(sqBleeds.filter((r) => r.ym === ym && r.btcBel30).map((r) => r.s8_16_24?.ret));
  console.log(`${ym} | ALL: ${String(sAll.n).padStart(3)}t PF ${sAll.pf.toFixed(2).padStart(5)} (${sAll.avg>=0?'+':''}${sAll.avg.toFixed(2).padStart(6)}%) | BTC<EMA30d: ${String(sE30.n).padStart(3)}t PF ${sE30.pf.toFixed(2).padStart(5)} (${sE30.avg>=0?'+':''}${sE30.avg.toFixed(2).padStart(6)}%)`);
}

console.log('\n--- PART 3: 18-MONTH MACRO-GATED PORTFOLIO SIM ($1,000 START, 5 SLOTS, MAX 2 LONGS/4H) ---');
const capGate = (r) => r.btc24Pct > -2.0 && r.btc1hPct > -0.5;
const mkTrades = (useCap, useSq, sqFn, stress = false) => [
  ...(useCap ? cap15s.filter(capGate).filter((r) => r[stress ? 'dip2_12_25s' : 'dip2_12_25']).map((r) => ({ sym: r.sym, side: 'LONG', q: r.q, ...r[stress ? 'dip2_12_25s' : 'dip2_12_25'] })) : []),
  ...(useSq  ? sqBleeds.filter(sqFn).filter((r) => r[stress ? 's8_16_24s' : 's8_16_24']).map((r) => ({ sym: r.sym, side: 'SHORT', q: r.q, ...r[stress ? 's8_16_24s' : 's8_16_24'] })) : [])
];
const ports = {
  capOnly_1x:     runPortfolio(mkTrades(true,  false, () => false, false), { maxSlots: 5, lev: 1.0 }),
  capOnly_1x_S:   runPortfolio(mkTrades(true,  false, () => false, true),  { maxSlots: 5, lev: 1.0 }),
  sqE30Only_1x:   runPortfolio(mkTrades(false, true,  (r) => r.btcBel30, false), { maxSlots: 5, lev: 1.0 }),
  combo_E30_1x:   runPortfolio(mkTrades(true,  true,  (r) => r.btcBel30, false), { maxSlots: 5, lev: 1.0 }),
  combo_E30_1x_S: runPortfolio(mkTrades(true,  true,  (r) => r.btcBel30, true),  { maxSlots: 5, lev: 1.0 }),
  combo_E30_2x:   runPortfolio(mkTrades(true,  true,  (r) => r.btcBel30, false), { maxSlots: 5, lev: 2.0 }),
  combo_E30_2x_S: runPortfolio(mkTrades(true,  true,  (r) => r.btcBel30, true),  { maxSlots: 5, lev: 2.0 }),
  combo_E14_1x:   runPortfolio(mkTrades(true,  true,  (r) => r.btcBel14, false), { maxSlots: 5, lev: 1.0 }),
  combo_AllSq_1x: runPortfolio(mkTrades(true,  true,  () => true,        false), { maxSlots: 5, lev: 1.0 })
};
for (const [k, v] of Object.entries(ports)) {
  const qStr = Object.entries(v.qPnl).map(([qk, qv]) => `${qk}:${qv>=0?'+':''}$${qv}`).join(' ');
  console.log(`${k.padEnd(15)} | $${String(v.finalEq).padStart(7)} (${v.netPct>=0?'+':''}${v.netPct}%) | MaxDD ${v.maxDD}% | Calmar ${v.calmar} | ${v.n}t (${v.longs}L/${v.shorts}S) WR ${v.wr}% PF ${v.pf} | MaxLStk ${v.maxConsecLoss} | ${qStr}`);
}

await fs.writeFile(OUT_JSON, JSON.stringify({ generatedAt: new Date().toISOString(), coins, p1, p2, ports }, null, 2));
console.log(`\nSaved Round 4 JSON to ${OUT_JSON}`);
