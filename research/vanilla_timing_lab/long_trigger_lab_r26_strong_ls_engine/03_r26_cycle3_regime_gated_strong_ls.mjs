/**
 * 03_r26_cycle3_regime_gated_strong_ls.mjs — R26 Cycle 3:
 *   DESTROY → AUTOPSY → REBUILD STRONGER!
 *   Cycle 2 proved `SL_E` (`+0.13%..+1.04%` over random in 4/4 regimes!) and `SL_D` (`+0.16%..+0.80%`
 *   in 3/3 15m eras!) already carry real early-momentum edge — dragged under zero by blind bear-market trading!
 *   AND `SS_B` lost `-1.725% (t=-3.70)` with tight 10% SL!
 *
 *   Tests 6 sharpened, regime-aware mechanisms vs **SAME-REGIME MATCHED RANDOM CONTROLS** (zero Simpson's paradox!)
 *   across BOTH `15m` (`2025-07..2026-09`, `178c`, `93.52M` bars) AND `30d` real `spot1m` (`2026-11-26..12-26`, `329c`):
 *     - `SL_E_BULL_24H_M`     : `SL_E` gated to `brPct>=45 && btc4h>=0` (`24h SL12/TP25 + MonV2>=0.55`)
 *     - `SL_D_BULL_24H_M`     : `SL_D` gated to `brPct>=45 && btc4h>=0` (`24h SL12/TP25 + MonV2>=0.55`)
 *     - `SL_F_FLUSH_IGNITE`   : Early STRONG_LONG reclaim after flush (`flPct>=30 && chg4>=2 && chg24<=10 && oiChg4>=1 && fr<=0 && tkrCvd15>=12`)
 *     - `SS_E_PARA_FAIL_WIDE` : Parabolic fail w/ wide `25%` SL + `dynFund<=-20bp` (`chg4>=12, volR15>=3, clv15<=0.30, c<c[m-14], fr>=-5bp`)
 *     - `SS_F_BEAR_BRKDN`     : Bear-breadth breakdown (`flPct>=35 && btc4h<=-0.5, chg24 in [-18,-3], tkrCvd15<=-10, fr>=0, oiChg4>=1, c<lo2h`)
 *     - `INV_SS_B_LONG`       : Honest sign-inversion check on `SS_B` (`-1.725%`, `t=-3.70` in Cycle 2!) w/ real funding PAID!
 *   Matched same-regime controls:
 *     - `RAND_L_BULL` (`brPct>=45 && btc4h>=0`), `RAND_L_FL` (`flPct>=30`), `RAND_S_BEAR` (`flPct>=35 && btc4h<=-0.5`), `RAND_S_ALL`!
 *
 *   Engine: `engine_r26_exact.mjs` (exact per-leg funding, true synchronized 1m MTM kill, independent `STRESS_80BP_SL4`).
 *   Trial delta: +6 new mechanisms -> 767 global / 636 Long.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { simTradeExact1m, runExact1mPortfolio, M1, HOUR, DAY } from './engine_r26_exact.mjs';
import { scoreScaleFreeMonV2 } from '../../../src/engine/walletAMlMonitor.js';
import { CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine';
const C = path.join(os.homedir(), 'token_scanner_cache');
const MON_V2 = JSON.parse(fs.readFileSync('models/wallet_a_monitor_v2.json', 'utf8'));
const tStart = Date.now();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const SPLIT_H1 = Date.UTC(2026, 0, 1), SPLIT_Q3 = Date.UTC(2026, 6, 1);

const ARMS = [
  { id: 'SL_E_BULL', side: 1, dir: 'LONG', sl: 0.12, tp2: 0.25, hold: 1440, mon: true, dynF: null },
  { id: 'SL_D_BULL', side: 1, dir: 'LONG', sl: 0.12, tp2: 0.25, hold: 1440, mon: true, dynF: null },
  { id: 'SL_F_FLUSH_IGNITE', side: 1, dir: 'LONG', sl: 0.12, tp2: 0.25, hold: 1440, mon: true, dynF: null },
  { id: 'SS_E_PARA_FAIL_WIDE', side: -1, dir: 'SHORT', sl: 0.25, tp2: null, hold: 720, mon: false, dynF: -0.002 },
  { id: 'SS_F_BEAR_BRKDN', side: -1, dir: 'SHORT', sl: 0.12, tp2: 0.25, hold: 1440, mon: true, dynF: -0.002 },
  { id: 'INV_SS_B_LONG', side: 1, dir: 'LONG', sl: 0.12, tp2: null, hold: 720, mon: false, dynF: null },
  { id: 'RAND_L_BULL', side: 1, dir: 'LONG', sl: 0.12, tp2: 0.25, hold: 1440, mon: true, dynF: null },
  { id: 'RAND_L_FL', side: 1, dir: 'LONG', sl: 0.12, tp2: 0.25, hold: 1440, mon: true, dynF: null },
  { id: 'RAND_S_BEAR', side: -1, dir: 'SHORT', sl: 0.12, tp2: 0.25, hold: 1440, mon: true, dynF: -0.002 },
  { id: 'RAND_S_ALL', side: -1, dir: 'SHORT', sl: 0.25, tp2: null, hold: 720, mon: false, dynF: -0.002 },
];

function summarize(arr, daysSpan, withPf = false) {
  if (!arr.length) return { n: 0 };
  const dm = new Map(), cm = new Map();
  for (const x of arr) { const dy = Math.floor(x.entryTs / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.netPct; b[1]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x.netPct); }
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (k) => { const dr = new Set(top.slice(0, k).map(([s]) => s)); const s = arr.filter((x) => !dr.has(x.sym)); return s.length ? r3(mean(s.map((x) => x.netPct))) : null; };
  const w = arr.filter((x) => x.netPct > 0), l = arr.filter((x) => x.netPct <= 0);
  const era = (fn) => { const s = arr.filter(fn); return s.length ? { n: s.length, avg: r3(mean(s.map((x) => x.netPct))), d: r3(mean(s.map((x) => x.dirPct))) } : null; };
  const out = {
    n: arr.length, coins: cm.size, per2d: r2((arr.length / daysSpan) * 2),
    wr: r2((w.length / arr.length) * 100), pf: r2(l.length ? w.reduce((s, x) => s + x.netPct, 0) / Math.abs(l.reduce((s, x) => s + x.netPct, 0)) : Infinity),
    avg: r3(mean(arr.map((x) => x.netPct))), dir: r3(mean(arr.map((x) => x.dirPct))), fund: r3(mean(arr.map((x) => x.fundPct))),
    med: r3(median(arr.map((x) => x.netPct))), dayT: r2(tOf([...dm.values()].map(([s, c]) => s / c))),
    exT1: ex(1), exT5: ex(5), exT10: ex(10),
    eras: daysSpan > 60 ? { H2_25: era((x) => x.entryTs < SPLIT_H1), H1_26: era((x) => x.entryTs >= SPLIT_H1 && x.entryTs < SPLIT_Q3), Q3_26: era((x) => x.entryTs >= SPLIT_Q3) } : undefined,
  };
  if (withPf) {
    const pf = runExact1mPortfolio(arr, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true });
    const pfD5 = runExact1mPortfolio(arr, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, dropSyms: new Set(top.slice(0, 5).map(([s]) => s)) });
    out.pf3_1m = { acc: pf.accepted, eq: pf.finalEq, ddC: pf.maxDdClosePct, ddA: pf.maxDdAdvPct, kill: pf.killed, posMo: pf.posMonths, d5_eq: pfD5.finalEq, d5_k: pfD5.killed };
  }
  return out;
}

function runSuite(tag, T0, T_END, syms, daysSpan, loadCoin, getBtc4h, flHr, brHr, MAX_H, randProb) {
  console.log(`\nRunning Cycle 3 on ${tag} (${syms.length} coins)...`);
  const MAX_M = Math.round((T_END - T0) / M1);
  const events = Object.fromEntries(ARMS.map((a) => [a.id, []]));
  const stress = Object.fromEntries(ARMS.slice(0, 6).map((a) => [a.id, []]));
  const makeMon = (hold) => (ageMin, ctx) => {
    const hr = clamp(Math.floor((ctx.barTs - T0) / HOUR) - 1, 0, MAX_H - 1);
    const res = scoreScaleFreeMonV2(MON_V2, { slDistPct: ctx.slDistPct, fracTime: clamp(ageMin / hold, 0, 1.5), slLeftPct: ctx.slLeftPct, curR: ctx.curR, mfe: ctx.mfePct, flNow: flHr[hr], brNow: brHr[hr] });
    return res.available && res.prob >= 0.55 ? { shouldClose: true, reason: 'MONV2' } : null;
  };
  let seed = tag === '15m' ? 11111 : 22222;
  const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  for (let ci = 0; ci < syms.length; ci++) {
    const sym = syms[ci];
    const d = loadCoin(sym, MAX_M, MAX_H); if (!d) continue;
    const { o, h, l, c, bv, tbb, oi1h, fund, mkMap, minI, maxI } = d;
    const getH = (arr, m, backH = 0) => { const hi = Math.round((Math.floor((T0 + (m + 1) * M1 - 55 * M1) / HOUR) * HOUR - backH * HOUR - T0) / HOUR); return (hi >= 0 && hi < MAX_H && Number.isFinite(arr[hi])) ? arr[hi] : NaN; };
    const qvP = new Float64Array(MAX_M + 1), tbP = new Float64Array(MAX_M + 1), r2P = new Float64Array(MAX_M + 1);
    for (let i = minI; i <= maxI; i++) {
      const q = (c[i] > 0 && bv[i] > 0) ? bv[i] * c[i] : 0; qvP[i + 1] = qvP[i] + q; tbP[i + 1] = tbP[i] + (q > 0 ? tbb[i] * c[i] : 0);
      const rr = (i > minI && c[i] > 0 && c[i - 1] > 0) ? Math.log(c[i] / c[i - 1]) : 0; r2P[i + 1] = r2P[i] + rr * rr;
    }
    const bars = { o, h, l, c, bv };
    const cd = Object.fromEntries(ARMS.map((a) => [a.id, -1]));
    let fPtr = 0;

    for (let m = Math.max(1450, minI + 1450); m <= Math.min(MAX_M - 1500, maxI - 2); m++) {
      const cm = c[m]; if (!(cm > 0 && bv[m] > 0 && c[m - 1440] > 0)) continue;
      const qv24 = qvP[m + 1] - qvP[m - 1439]; if (qv24 < 5_000_000) continue;
      const closeTs = T0 + (m + 1) * M1;
      while (fPtr < fund.length && fund[fPtr][0] <= closeTs) fPtr++;
      if (fPtr < 2) continue;
      const fr = fund[fPtr - 1][1], iv = (fund[fPtr - 1][0] - fund[fPtr - 2][0]) / HOUR;
      if (closeTs - fund[fPtr - 1][0] > Math.max(iv, 1) * HOUR + 15 * M1) continue;
      const frBps = ((iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr) * 10000;
      const oiN = getH(oi1h, m, 0), oi4 = getH(oi1h, m, 4);
      if (!(oiN > 0 && oi4 > 0)) continue;
      const oiChg4 = ((oiN - oi4) / oi4) * 100;

      const hr = clamp(Math.floor((closeTs - T0) / HOUR) - 1, 0, MAX_H - 1);
      const fl = flHr[hr], br = brHr[hr], btc4 = getBtc4h(m);
      const chg24 = ((cm - c[m - 1440]) / c[m - 1440]) * 100;
      const chg4 = c[m - 240] > 0 ? ((cm - c[m - 240]) / c[m - 240]) * 100 : NaN;
      const rv1 = Math.sqrt((r2P[m + 1] - r2P[m - 59]) / 60);
      const qv15 = qvP[m + 1] - qvP[m - 14];
      const volR15 = (qvP[m + 1] - qvP[m - 239]) > 0 ? qv15 / ((qvP[m + 1] - qvP[m - 239]) / 16) : NaN;
      const tkrCvd15 = qv15 > 0 ? ((2 * (tbP[m + 1] - tbP[m - 14]) - qv15) / qv15) * 100 : NaN;
      const z1h = rv1 > 0 ? (Math.log(cm / c[m - 60]) / (rv1 * Math.sqrt(60))) : NaN;

      const isBull = br >= 45 && Number.isFinite(btc4) && btc4 >= 0;
      const isBear = fl >= 35 && Number.isFinite(btc4) && btc4 <= -0.5;
      const isFl = fl >= 30;

      let hi2 = -Infinity, hi4 = -Infinity, lo1 = Infinity, lo2 = Infinity, hi15 = -Infinity, lo15 = Infinity;
      const needR = (isBull && chg24 >= 2 && chg24 <= 12 && tkrCvd15 >= 12) || (chg4 >= 12 && volR15 >= 3) || (isBear && chg24 <= -3) || (chg24 >= 10 && frBps >= 3);
      if (needR) {
        for (let k = m - 240; k < m; k++) {
          if (h[k] > hi4) hi4 = h[k];
          if (k >= m - 120) { if (h[k] > hi2) hi2 = h[k]; if (l[k] < lo2) lo2 = l[k]; }
          if (k >= m - 60 && l[k] < lo1) lo1 = l[k];
          if (k >= m - 14) { if (h[k] > hi15) hi15 = h[k]; if (l[k] < lo15) lo15 = l[k]; }
        }
        if (h[m] > hi15) hi15 = h[m]; if (l[m] < lo15) lo15 = l[m];
      }
      const clv15 = hi15 > lo15 ? (cm - lo15) / (hi15 - lo15) : 0.5;

      const fired = {
        SL_E_BULL: isBull && chg24 >= 2 && chg24 <= 12 && tkrCvd15 >= 12 && frBps <= 1 && oiChg4 >= 1 && cm > hi2,
        SL_D_BULL: isBull && chg24 >= 0 && chg24 <= 12 && z1h >= 2.0 && volR15 >= 2.0 && oiChg4 >= 1 && frBps <= 0 && tkrCvd15 >= 8,
        SL_F_FLUSH_IGNITE: isFl && chg4 >= 2 && chg24 <= 10 && oiChg4 >= 1 && frBps <= 0 && tkrCvd15 >= 12,
        SS_E_PARA_FAIL_WIDE: chg4 >= 12 && volR15 >= 3 && clv15 <= 0.30 && cm < c[m - 14] && frBps >= -5,
        SS_F_BEAR_BRKDN: isBear && chg24 >= -18 && chg24 <= -3 && tkrCvd15 <= -10 && frBps >= 0 && oiChg4 >= 1 && cm < lo2,
        INV_SS_B_LONG: chg24 >= 10 && frBps >= 3 && cm < lo1 && ((cm - hi4) / hi4) * 100 <= -2 && oiChg4 >= 0 && tkrCvd15 < 0,
        RAND_L_BULL: isBull && rnd() < randProb,
        RAND_L_FL: isFl && rnd() < randProb,
        RAND_S_BEAR: isBear && rnd() < randProb,
        RAND_S_ALL: rnd() < randProb * 0.5,
      };
      for (const a of ARMS) {
        if (!fired[a.id] || m < cd[a.id]) continue;
        cd[a.id] = m + 360;
        const sig = { sym, state: a.id, dir: a.dir, side: a.side, sigIdx: m + 1 };
        const res = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: a.hold, slFrac: a.sl, tp2Frac: a.tp2, feeRt: 0.004, slOver: 0.02, monFn: a.mon ? makeMon(a.hold) : null, dynFundExit8h: a.dynF, recordMtm1m: true });
        if (res.status === 'FILLED') events[a.id].push(res);
        if (stress[a.id] && res.status === 'FILLED') {
          const rs = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: a.hold, slFrac: a.sl, tp2Frac: a.tp2, feeRt: 0.008, slOver: 0.04, monFn: a.mon ? makeMon(a.hold) : null, dynFundExit8h: a.dynF, recordMtm1m: false });
          if (rs.status === 'FILLED') stress[a.id].push(rs);
        }
      }
    }
    if ((ci + 1) % 60 === 0 || ci === syms.length - 1) console.log(`  ${tag} [${ci + 1}/${syms.length}] ${((Date.now() - tStart) / 1000) | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB`);
  }
  const out = {};
  for (const a of ARMS) {
    out[a.id] = summarize(events[a.id], daysSpan, true);
    if (stress[a.id]) out[`${a.id}_STRESS`] = summarize(stress[a.id], daysSpan, false);
  }
  return out;
}

// ---------- RUN 15M (`2025-07-01 .. 2026-09-27`, 178c) ----------
const T0_15 = Date.UTC(2025, 6, 1), TEND_15 = Date.UTC(2026, 8, 28), MAXH_15 = Math.ceil((TEND_15 - T0_15) / HOUR) + 4;
const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const METRICS_DIRS = ['token_scanner_2025_h2/metrics_h2_2025', 'token_scanner_2026_h1/metrics_h1', 'token_scanner_90d_oos/metrics90d'];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];
const cSet15 = new Set(); for (const cd of CHUNK_DIRS) if (fs.existsSync(cd.dir)) for (const f of fs.readdirSync(cd.dir)) { const s = f.replace(/\.json(\.gz)?$/, ''); if (!isExcludedLongSym(s)) cSet15.add(s); }
const syms15 = [...cSet15].sort();
const btcLen15 = Math.ceil((TEND_15 - T0_15) / 900_000) + 200, btc15 = new Float64Array(btcLen15).fill(NaN);
for (const sub of ['token_scanner_2025_h2', 'token_scanner_2026_h1', 'token_scanner_90d_oos']) {
  const p = path.join(C, sub, 'klines15m/BTCUSDT.json'); if (!fs.existsSync(p)) continue;
  for (const r of JSON.parse(fs.readFileSync(p, 'utf8'))) { if (r[0] >= CUTOFF_MS || !(r[4] > 0)) continue; const ki = Math.round((r[0] - T0_15) / 900_000); if (ki >= 0 && ki < btcLen15) btc15[ki] = r[4]; }
}
const bT15 = new Uint16Array(MAXH_15), bF15 = new Uint16Array(MAXH_15), bG15 = new Uint16Array(MAXH_15);
for (const sym of syms15) {
  const hc = new Float64Array(MAXH_15).fill(NaN);
  for (const kd of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m', 'token_scanner_90d_oos/klines15m']) {
    const p = path.join(C, kd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    for (const r of JSON.parse(fs.readFileSync(p, 'utf8'))) if (r[0] < CUTOFF_MS && r[4] > 0 && (r[0] % HOUR) === 45 * M1) { const hi = Math.round((r[0] + 15 * M1 - T0_15) / HOUR); if (hi >= 0 && hi < MAXH_15) hc[hi] = r[4]; }
  }
  for (let hr = 24; hr < MAXH_15; hr++) if (hc[hr] > 0 && hc[hr - 24] > 0) { const ch = ((hc[hr] - hc[hr - 24]) / hc[hr - 24]) * 100; bT15[hr]++; if (ch <= -8) bF15[hr]++; if (ch > 0) bG15[hr]++; }
}
const fl15 = new Float32Array(MAXH_15).fill(33.3), br15 = new Float32Array(MAXH_15).fill(36.5);
for (let hr = 24; hr < MAXH_15; hr++) if (bT15[hr] >= 10) { fl15[hr] = (bF15[hr] / bT15[hr]) * 100; br15[hr] = (bG15[hr] / bT15[hr]) * 100; }

const res15 = runSuite('15m', T0_15, TEND_15, syms15, 454, (sym, MAX_M, MAX_H) => {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN), bv = new Float64Array(MAX_M).fill(NaN), tbb = new Float64Array(MAX_M).fill(NaN);
  let minI = MAX_M, maxI = 0, rows = 0;
  for (const cd of CHUNK_DIRS) { const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue; const b = fs.readFileSync(p); for (const r of JSON.parse(cd.gz ? zlib.gunzipSync(b).toString('utf8') : b.toString('utf8'))) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0_15) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; tbb[i] = Math.min(r[6], r[5]); if (i < minI) minI = i; if (i > maxI) maxI = i; rows++; } } }
  if (rows < 5000) return null;
  const oi1h = new Float64Array(MAX_H).fill(NaN);
  for (const md of METRICS_DIRS) { const p = path.join(C, md, `${sym}.json`); if (!fs.existsSync(p)) continue; const mp = JSON.parse(fs.readFileSync(p, 'utf8')); if (mp.oi1h) for (const [ts, v] of Object.entries(mp.oi1h)) { const hi = Math.round((+ts - T0_15) / HOUR); if (hi >= 0 && hi < MAX_H && +v > 0) oi1h[hi] = +v; } }
  const fm = new Map(), bd = new Set(); for (const fd of FUND_DIRS) { const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue; const rw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(rw)) continue; for (const e of rw) { const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue; const bk = Math.round(rt / M1) * M1; if (fm.has(bk)) { if (Math.abs(fm.get(bk) - rr) > 1e-8) bd.add(bk); } else fm.set(bk, rr); } } for (const bk of bd) fm.delete(bk);
  return { o, h, l, c, bv, tbb, oi1h, fund: [...fm.entries()].sort((a, b) => a[0] - b[0]), mkMap: null, minI, maxI };
}, (m) => { const ki = Math.floor((m + 1) / 15) - 1; return (ki >= 16 && btc15[ki] > 0 && btc15[ki - 16] > 0) ? ((btc15[ki] - btc15[ki - 16]) / btc15[ki - 16]) * 100 : NaN; }, fl15, br15, MAXH_15, 0.00012);

// ---------- RUN 30D (`2026-11-26 .. 2026-12-26`, 329c, exact BTC 1m + exact markByTime!) ----------
const T0_30 = Date.UTC(2026, 10, 25), TEND_30 = Date.UTC(2026, 11, 27), MAXH_30 = Math.ceil((TEND_30 - T0_30) / HOUR) + 4;
const P30 = path.join(C, 'token_scanner_30d_1m_coins'), E30 = path.join(C, 'token_scanner_30d_enriched');
const syms30 = fs.readdirSync(P30).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedLongSym(s)).sort();
const btc30 = new Float64Array(Math.round((TEND_30 - T0_30) / M1)).fill(NaN);
for (const f of fs.readdirSync(path.join(C, 'hires_s3/BTCUSDT')).filter((x) => x.endsWith('.json')).sort()) {
  for (const r of (JSON.parse(fs.readFileSync(path.join(C, 'hires_s3/BTCUSDT', f), 'utf8')).klines1m || [])) { const i = Math.round((r[0] - T0_30) / M1); if (i >= 0 && i < btc30.length && r[4] > 0) btc30[i] = r[4]; }
}
const bT30 = new Uint16Array(MAXH_30), bF30 = new Uint16Array(MAXH_30), bG30 = new Uint16Array(MAXH_30);
for (const sym of syms30) {
  const raw = JSON.parse(fs.readFileSync(path.join(P30, `${sym}.json`), 'utf8'));
  const hc = new Float64Array(MAXH_30).fill(NaN);
  for (const r of (raw.perp1m || [])) if (r[0] < CUTOFF_MS && r[4] > 0 && (r[0] % HOUR) === 59 * M1) { const hi = Math.round((r[0] + M1 - T0_30) / HOUR); if (hi >= 0 && hi < MAXH_30) hc[hi] = r[4]; }
  for (let hr = 24; hr < MAXH_30; hr++) if (hc[hr] > 0 && hc[hr - 24] > 0) { const ch = ((hc[hr] - hc[hr - 24]) / hc[hr - 24]) * 100; bT30[hr]++; if (ch <= -8) bF30[hr]++; if (ch > 0) bG30[hr]++; }
}
const fl30 = new Float32Array(MAXH_30).fill(33.3), br30 = new Float32Array(MAXH_30).fill(36.5);
for (let hr = 24; hr < MAXH_30; hr++) if (bT30[hr] >= 20) { fl30[hr] = (bF30[hr] / bT30[hr]) * 100; br30[hr] = (bG30[hr] / bT30[hr]) * 100; }

const res30 = runSuite('30d', T0_30, TEND_30, syms30, 30, (sym, MAX_M, MAX_H) => {
  const raw = JSON.parse(fs.readFileSync(path.join(P30, `${sym}.json`), 'utf8'));
  const enr = JSON.parse(fs.readFileSync(path.join(E30, `${sym}.json`), 'utf8'));
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN), bv = new Float64Array(MAX_M).fill(NaN), tbb = new Float64Array(MAX_M).fill(NaN);
  let minI = MAX_M, maxI = 0, rows = 0;
  for (const r of (raw.perp1m || [])) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0_30) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; tbb[i] = Math.min(r[6], r[5]); if (i < minI) minI = i; if (i > maxI) maxI = i; rows++; } }
  if (rows < 5000) return null;
  const oi1h = new Float64Array(MAX_H).fill(NaN);
  if (enr.oi1h) for (const [ts, v] of Object.entries(enr.oi1h)) { const hi = Math.round((+ts - T0_30) / HOUR); if (hi >= 0 && hi < MAX_H && +v > 0) oi1h[hi] = +v; }
  const fm = new Map(), bd = new Set(); for (const e of (enr.fundingArr || [])) { const rt = +e?.time, rr = +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue; const bk = Math.round(rt / M1) * M1; if (fm.has(bk)) { if (Math.abs(fm.get(bk) - rr) > 1e-8) bd.add(bk); } else fm.set(bk, rr); } for (const bk of bd) fm.delete(bk);
  return { o, h, l, c, bv, tbb, oi1h, fund: [...fm.entries()].sort((a, b) => a[0] - b[0]), mkMap: enr.markByTime || {}, minI, maxI };
}, (m) => (m >= 240 && btc30[m] > 0 && btc30[m - 240] > 0) ? ((btc30[m] - btc30[m - 240]) / btc30[m - 240]) * 100 : NaN, fl30, br30, MAXH_30, 0.0005);

const out = {
  lab: 'long_trigger_lab_r26_strong_ls_engine_cycle3',
  elapsedSec: r2((Date.now() - tStart) / 1000),
  trialLedgerUpdate: { previousGlobal: 761, newMechanisms: 6, conservativeGlobal: 767, previousLong: 630, newLong: 636 },
  vault15m: res15, blind30d: res30,
};
fs.writeFileSync(`${DIR}/r26_cycle3_regime_gated_strong_ls.json`, JSON.stringify(out, null, 2) + '\n');
const show = (lbl, obj) => {
  console.log(`\n=== ${lbl} ===`);
  for (const [k, s] of Object.entries(obj)) {
    if (!s.n) { console.log(k, 'ZERO'); continue; }
    console.log(`${k.padEnd(28)} | n=${String(s.n).padStart(4)}(${s.per2d}/2d) WR=${s.wr}% PF=${s.pf} avg=${s.avg}%(d=${s.dir},f=${s.fund}) t=${s.dayT} exT5=${s.exT5}%${s.eras ? ` | H2=${s.eras.H2_25?.avg} H1=${s.eras.H1_26?.avg} Q3=${s.eras.Q3_26?.avg}` : ''}${s.pf3_1m ? ` | 1mEq=$${s.pf3_1m.eq}(ddA=${s.pf3_1m.ddA}%,k=${s.pf3_1m.kill},d5=$${s.pf3_1m.d5_eq})` : ''}`);
  }
};
show('15M VAULT (`2025-07..2026-09`, BTC15m lag disclosed)', res15);
show('30D (`2026-11-26..12-26`, exact BTC 1m + markByTime)', res30);
