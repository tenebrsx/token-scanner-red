/**
 * Signal Remodel Lab — Round 3: 18-Month Torture (BLIND 2025 H2 + 2026 H1 + 2026 H2) + Portfolio Sim + 1m Intrabar Parity
 *
 * Part 1: SQ_BLEED SHORT (SQUEEZE_TRAP + chg24 < 0 + !BlockedSL) funding-cap, chg24, SL/TP/Hold torture
 * Part 2: CAP15 LONG (CAPITULATION_FLIP + chg24 <= -15%) BLIND 2025 H2 vs 2026 H1 vs 2026 H2 torture
 * Part 3: 18-Month Realistic Concurrent-Slot Portfolio Simulation ($1,000 start, 5 slots, 1x & 2x, REAL 0.40% & STRESS 0.70%)
 * Part 4: Raw 1-Minute Intrabar Fill Parity Check on `token_scanner_90d/chunks_v2/{c1,c2,c3}`
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner copy/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner copy/src/backtest/shadowWalletResMom.js';
import { CONFIG } from '/Users/tenebrisx/Downloads/token-scanner copy/src/config.js';

const CACHE = '/Users/tenebrisx/token_scanner_cache';
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_JSON = '/Users/tenebrisx/Downloads/token-scanner copy/research/signal_remodel_lab/r3_results.json';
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

function getPeriod(ts) {
  if (ts < START_26H1) return '25H2';
  if (ts < START_26H2) return '26H1';
  return '26H2';
}
function getQuarter(ts) {
  if (ts < Q4_25) return '25Q3';
  if (ts < START_26H1) return '25Q4';
  if (ts < Q2_26) return '26Q1';
  if (ts < START_26H2) return '26Q2';
  if (ts < Q4_26) return '26Q3';
  return '26Q4';
}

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
    n: v.length,
    wr: r2((w.length / v.length) * 100),
    pf: gl > 0 ? r2(gw / gl) : 99,
    avg: r2(mean(v)),
    sum: r2(v.reduce((s, x) => s + x, 0)),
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
    `${lbl.padEnd(33)} | ${String(all.n).padStart(4)}t | WR ${all.wr.toFixed(1).padStart(5)}% | PF ${all.pf.toFixed(2).padStart(5)} | Avg ${s(all.avg).padStart(7)} | ${exLbl} ${s(ex).padStart(7)} | 25H2:${p25.pf.toFixed(2)}(${s(p25.avg)},${p25.n}t) | 26H1:${p26a.pf.toFixed(2)}(${s(p26a.avg)}) | 26H2:${p26b.pf.toFixed(2)}(${s(p26b.avg)})`
  );
  return { all, p25, p26a, p26b };
}

function runPortfolio(trades, { startEq = 1000, maxSlots = 5, lev = 1.0 }) {
  const sorted = [...trades].filter((t) => t && t.entryTs && t.exitTs).sort((a, b) => a.entryTs - b.entryTs);
  let eq = startEq, peak = startEq, maxDD = 0;
  let open = [], executed = [], consecLoss = 0, maxConsecLoss = 0;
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
      } else {
        keep.push(pos);
      }
    }
    open = keep;
  };

  for (const tr of sorted) {
    closeUpTo(tr.entryTs);
    if (open.length >= maxSlots) continue;
    if (open.some((p) => p.sym === tr.sym)) continue;
    const notional = (eq / maxSlots) * lev;
    if (notional <= 10) continue;
    open.push({ ...tr, notional });
  }
  closeUpTo(Infinity);

  const st = stats(executed.map((x) => x.ret));
  const longs = executed.filter((x) => x.side === 'LONG').length;
  const shorts = executed.filter((x) => x.side === 'SHORT').length;
  const netPct = ((eq - startEq) / startEq) * 100;
  const calmar = maxDD > 0 ? netPct / maxDD : 99;
  return {
    finalEq: r2(eq), netPct: r2(netPct), maxDD: r2(maxDD), calmar: r2(calmar),
    n: executed.length, longs, shorts, wr: st.wr, pf: st.pf, avg: st.avg,
    maxConsecLoss, qPnl: Object.fromEntries(Object.entries(qPnl).map(([k, v]) => [k, r2(v)]))
  };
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

const sqBleeds = [], cap15s = [];
const fundMap = new Map();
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
  fundMap.set(sym, fp);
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
    const bN = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0;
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
    if (code !== 'CAPITULATION_FLIP' && code !== 'SQUEEZE_TRAP') continue;
    if ((lastCd[code] || 0) > ts) continue;
    lastCd[code] = ts + 4 * HOUR;

    const period = getPeriod(ts), q = getQuarter(ts);
    const sigOpenTs = kl15[k + 1][0], sigOpenPx = kl15[k + 1][1];

    if (code === 'CAPITULATION_FLIP' && chg24 <= -15) {
      const dip2 = findLimitDip15m(kl15, k + 1, 0.02, 16);
      cap15s.push({
        sym, ts, sigOpenTs, sigOpenPx, period, q, chg24, fr,
        m12_25_48:   simExec15m(kl15, fp, k + 1, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }),
        m12_25_48s:  simExec15m(kl15, fp, k + 1, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.70 }),
        m15_30_72:   simExec15m(kl15, fp, k + 1, true, { sl: 0.15, tp: 0.30, maxH: 72, rtFee: 0.40 }),
        m15_30_72s:  simExec15m(kl15, fp, k + 1, true, { sl: 0.15, tp: 0.30, maxH: 72, rtFee: 0.70 }),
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
      sqBleeds.push({
        sym, ts, sigOpenTs, sigOpenPx, period, q, chg24, fr, isBlockedSL,
        s6_12_12:  simExec15m(kl15, fp, k + 1, false, { sl: 0.06, tp: 0.12, maxH: 12, rtFee: 0.40 }),
        s8_16_24:  simExec15m(kl15, fp, k + 1, false, { sl: 0.08, tp: 0.16, maxH: 24, rtFee: 0.40 }),
        s8_16_24s: simExec15m(kl15, fp, k + 1, false, { sl: 0.08, tp: 0.16, maxH: 24, rtFee: 0.70 }),
        s10_20_24: simExec15m(kl15, fp, k + 1, false, { sl: 0.10, tp: 0.20, maxH: 24, rtFee: 0.40 }),
        s10_20_48: simExec15m(kl15, fp, k + 1, false, { sl: 0.10, tp: 0.20, maxH: 48, rtFee: 0.40 }),
        s12_25_48: simExec15m(kl15, fp, k + 1, false, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 })
      });
    }
  }
}

console.log(`=== ROUND 3: 18-MONTH TORTURE (BLIND 2025 H2 + 2026 H1 + 2026 H2, ${coins} coins, ${((Date.now() - t0) / 1000).toFixed(1)}s) ===\n`);

console.log('--- PART 1: SQ_BLEED SHORT (SQUEEZE_TRAP + chg24 < 0) 18-MONTH TORTURE ---');
const sqClean = sqBleeds.filter((r) => !r.isBlockedSL);
const p1 = {
  all_8_16_24:  fmtRow('SQ_BLEED ALL SL8/TP16 24h',        sqBleeds, (r) => r.s8_16_24?.ret),
  cln_8_16_24:  fmtRow('SQ_BLEED !BlkSL SL8/TP16 24h',     sqClean, (r) => r.s8_16_24?.ret),
  cln_8_16_24s: fmtRow('SQ_BLEED !BlkSL STRESS 0.70%',     sqClean, (r) => r.s8_16_24s?.ret),
  fr50:         fmtRow('SQ_BLEED !BlkSL fr>=-50bps 24h',   sqClean.filter((r) => r.fr >= -0.0050), (r) => r.s8_16_24?.ret),
  fr40:         fmtRow('SQ_BLEED !BlkSL fr>=-40bps 24h',   sqClean.filter((r) => r.fr >= -0.0040), (r) => r.s8_16_24?.ret),
  fr30:         fmtRow('SQ_BLEED !BlkSL fr>=-30bps 24h',   sqClean.filter((r) => r.fr >= -0.0030), (r) => r.s8_16_24?.ret),
  fr40_s:       fmtRow('SQ_BLEED !BlkSL fr>=-40bps STR',   sqClean.filter((r) => r.fr >= -0.0040), (r) => r.s8_16_24s?.ret),
  chg5_fr40:    fmtRow('SQ_BLEED chg<=-10% fr>=-40bps',    sqClean.filter((r) => r.chg24 <= -10 && r.fr >= -0.0040), (r) => r.s8_16_24?.ret),
  s6_12_12:     fmtRow('SQ_BLEED fr>=-40bps SL6/TP12 12h', sqClean.filter((r) => r.fr >= -0.0040), (r) => r.s6_12_12?.ret),
  s10_20_24:    fmtRow('SQ_BLEED fr>=-40bps SL10/TP20 24', sqClean.filter((r) => r.fr >= -0.0040), (r) => r.s10_20_24?.ret),
  s10_20_48:    fmtRow('SQ_BLEED fr>=-40bps SL10/TP20 48', sqClean.filter((r) => r.fr >= -0.0040), (r) => r.s10_20_48?.ret),
  s12_25_48:    fmtRow('SQ_BLEED fr>=-40bps SL12/TP25 48', sqClean.filter((r) => r.fr >= -0.0040), (r) => r.s12_25_48?.ret)
};

console.log('\n--- PART 2: CAP15 LONG (CAPITULATION_FLIP + chg24 <= -15%) BLIND 2025 H2 OOS CHECK ---');
const p2 = {
  c12_25_48:   fmtRow('CAP15 SL12/TP25 48h (0.40%)',      cap15s, (r) => r.m12_25_48?.ret, false),
  c12_25_48s:  fmtRow('CAP15 SL12/TP25 48h STRESS 0.70',  cap15s, (r) => r.m12_25_48s?.ret, false),
  c15_30_72:   fmtRow('CAP15 SL15/TP30 72h (0.40%)',      cap15s, (r) => r.m15_30_72?.ret, false),
  c15_30_72s:  fmtRow('CAP15 SL15/TP30 72h STRESS 0.70',  cap15s, (r) => r.m15_30_72s?.ret, false),
  dip2:        fmtRow('CAP15 Limit -2% Dip SL12/TP25',    cap15s, (r) => r.dip2_12_25?.ret, false),
  dip2_s:      fmtRow('CAP15 Limit -2% Dip STRESS 0.70',  cap15s, (r) => r.dip2_12_25s?.ret, false)
};

console.log('\n--- PART 3: 18-MONTH CONCURRENT-SLOT PORTFOLIO SIM ($1,000 START, 5 SLOTS, EXACT FUNDING) ---');
const buildTrades = (capKey, sqKey, sqFilter) => [
  ...cap15s.filter((r) => r[capKey]).map((r) => ({ sym: r.sym, side: 'LONG', q: r.q, ...r[capKey] })),
  ...sqClean.filter(sqFilter).filter((r) => r[sqKey]).map((r) => ({ sym: r.sym, side: 'SHORT', q: r.q, ...r[sqKey] }))
];
const sqFr40 = (r) => r.fr >= -0.0040;
const portfolios = {
  real_1x_mkt:   runPortfolio(buildTrades('m12_25_48', 's8_16_24', sqFr40), { maxSlots: 5, lev: 1.0 }),
  stress_1x_mkt: runPortfolio(buildTrades('m12_25_48s', 's8_16_24s', sqFr40), { maxSlots: 5, lev: 1.0 }),
  real_1x_dip:   runPortfolio(buildTrades('dip2_12_25', 's8_16_24', sqFr40), { maxSlots: 5, lev: 1.0 }),
  stress_1x_dip: runPortfolio(buildTrades('dip2_12_25s', 's8_16_24s', sqFr40), { maxSlots: 5, lev: 1.0 }),
  real_2x_dip:   runPortfolio(buildTrades('dip2_12_25', 's8_16_24', sqFr40), { maxSlots: 5, lev: 2.0 }),
  stress_2x_dip: runPortfolio(buildTrades('dip2_12_25s', 's8_16_24s', sqFr40), { maxSlots: 5, lev: 2.0 })
};
for (const [k, v] of Object.entries(portfolios)) {
  const qStr = Object.entries(v.qPnl).map(([qk, qv]) => `${qk}:${qv>=0?'+':''}$${qv}`).join(' ');
  console.log(`${k.padEnd(15)} | $${String(v.finalEq).padStart(7)} (${v.netPct>=0?'+':''}${v.netPct}%) | MaxDD ${v.maxDD}% | Calmar ${v.calmar} | ${v.n}t (${v.longs}L/${v.shorts}S) WR ${v.wr}% PF ${v.pf} | MaxLStk ${v.maxConsecLoss} | ${qStr}`);
}

// PART 4: 1-MINUTE INTRABAR FILL PARITY ON 90D 1M VAULT (token_scanner_90d/chunks_v2/{c1,c2,c3})
console.log('\n--- PART 4: RAW 1-MINUTE INTRABAR FILL PARITY CHECK (90D 1M VAULT) ---');
const cDirs = ['c1', 'c2', 'c3'].map((c) => path.join(CACHE, 'token_scanner_90d/chunks_v2', c));
// Identify 90d window signals (ts >= 2026-09-25)
const W90_START = Date.UTC(2026, 8, 25);
const cap90 = cap15s.filter((r) => r.ts >= W90_START);
const sq90 = sqClean.filter((r) => r.ts >= W90_START && r.fr >= -0.0040);
const symsNeeded = new Set([...cap90.map((r) => r.sym), ...sq90.map((r) => r.sym)]);

async function load1m(sym) {
  const rows = [];
  for (const d of cDirs) {
    const arr = await readJson(path.join(d, `${sym}.json`));
    if (Array.isArray(arr)) rows.push(...arr);
  }
  if (!rows.length) return null;
  return dedupeSortKlines(rows);
}

function sim1m(kl1m, fp, startTs, isL, cfg, limitDipPct = 0) {
  // Binary search first 1m bar >= startTs
  let lo = 0, hi = kl1m.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (kl1m[m][0] < startTs) lo = m + 1; else hi = m; }
  if (lo >= kl1m.length || kl1m[lo][0] > startTs + 5 * M1) return null;

  let eIdx = lo, ePx = +kl1m[lo][1];
  if (limitDipPct > 0) {
    const target = ePx * (1 - limitDipPct);
    let filled = false;
    const waitLimit = Math.min(kl1m.length, lo + 240); // 4h = 240 1m bars
    for (let i = lo; i < waitLimit; i++) {
      if (+kl1m[i][3] <= target) {
        ePx = Math.min(target, +kl1m[i][1]);
        eIdx = i + 1; // Check SL/TP starting NEXT 1m bar (zero intrabar fill optimism!)
        filled = true;
        break;
      }
    }
    if (!filled || eIdx >= kl1m.length) return null;
  }

  const eTs = +kl1m[eIdx][0];
  const stopPx = isL ? ePx * (1 - cfg.sl) : ePx * (1 + cfg.sl);
  const tpPx = isL ? ePx * (1 + cfg.tp) : ePx * (1 - cfg.tp);
  const maxBars = cfg.maxH * 60;

  for (let f = 0; f < maxBars; f++) {
    const b = kl1m[eIdx + f]; if (!b) break;
    const bt = +b[0], o = +b[1], h = +b[2], l = +b[3];
    if (isL ? l <= stopPx : h >= stopPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      const xp = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 0.996 : 1.004);
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      return Math.max(-100, remR + fAcc - cfg.rtFee);
    }
    if (isL ? h >= tpPx : l <= tpPx) {
      const fAcc = (isL ? -1 : 1) * fSum(fp, eTs, bt) * 100;
      return cfg.tp * 100 + fAcc - cfg.rtFee;
    }
  }
  const bEnd = kl1m[Math.min(kl1m.length - 1, eIdx + maxBars - 1)];
  const fEnd = (isL ? -1 : 1) * fSum(fp, eTs, +bEnd[0] + M1) * 100;
  const remR = ((isL ? (+bEnd[4] - ePx) : (ePx - +bEnd[4])) / ePx) * 100;
  return Math.max(-100, remR + fEnd - cfg.rtFee);
}

const capMkt15 = [], capMkt1m = [], capDip15 = [], capDip1m = [], sq15 = [], sq1m = [];
for (const sym of symsNeeded) {
  const kl1m = await load1m(sym);
  if (!kl1m) continue;
  const fp = fundMap.get(sym);
  for (const r of cap90.filter((x) => x.sym === sym)) {
    const r1 = sim1m(kl1m, fp, r.sigOpenTs, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }, 0);
    if (r1 != null && r.m12_25_48) { capMkt15.push(r.m12_25_48.ret); capMkt1m.push(r1); }
    const rd = sim1m(kl1m, fp, r.sigOpenTs, true, { sl: 0.12, tp: 0.25, maxH: 48, rtFee: 0.40 }, 0.02);
    if (rd != null) capDip1m.push(rd);
    if (r.dip2_12_25) capDip15.push(r.dip2_12_25.ret);
  }
  for (const r of sq90.filter((x) => x.sym === sym)) {
    const rs = sim1m(kl1m, fp, r.sigOpenTs, false, { sl: 0.08, tp: 0.16, maxH: 24, rtFee: 0.40 }, 0);
    if (rs != null && r.s8_16_24) { sq15.push(r.s8_16_24.ret); sq1m.push(rs); }
  }
}

const parity = {
  capMkt15: stats(capMkt15), capMkt1m: stats(capMkt1m),
  capDip15: stats(capDip15), capDip1m: stats(capDip1m),
  sq15: stats(sq15), sq1m: stats(sq1m)
};
for (const [k, s] of Object.entries(parity)) {
  console.log(`${k.padEnd(12)} | ${String(s.n).padStart(3)}t | WR ${s.wr.toFixed(1).padStart(5)}% | PF ${s.pf.toFixed(2).padStart(5)} | Avg ${s.avg>=0?'+':''}${s.avg.toFixed(2)}% | Sum ${s.sum>=0?'+':''}${s.sum.toFixed(1)}%`);
}

await fs.writeFile(OUT_JSON, JSON.stringify({ generatedAt: new Date().toISOString(), coins, p1, p2, portfolios, parity }, null, 2));
console.log(`\nSaved Round 3 JSON to ${OUT_JSON}`);
