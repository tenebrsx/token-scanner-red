/**
 * 02_r26_cycle2_15m_full_check_slb_ssb.mjs — R26 Cycle 2:
 *   15-MONTH (`2025-07-01 .. 2026-09-27`, 178 coins, 93.52M exact 1m bars, bull + bear eras!)
 *   CROSS-ERA STRESS TEST OF R26'S BRAND-NEW `STRONG_LONG` & `STRONG_SHORT` MECHANISMS!
 *
 *   Disclosures:
 *     - `15m` vault lacks `spot1m` and `BTC 1m`:
 *         * BTC relative strength uses STRICTLY CLOSED lagged `BTCUSDT klines15m` (NOT 1m!).
 *         * `SL_E_EARLY_TKR_IGNITE` uses perp taker CVD ONLY (labeled `NO_SPOT1M` proxy diagnostic!).
 *         * `SL_B`, `SL_B_RELAX`, `SL_D_Z_IGNITE`, `SS_B_POS_FUND_STALL`, `SS_D_Z_BLOWOFF_POSFR`
 *           do NOT require `spot1m` — exact 1m perp + real causal `oi1h` (`oiKnown`!) + real funding!
 *     - Uses `engine_r26_exact.mjs`: exact per-leg funding, true synchronized 1m MTM kill (`CLOSE` + `ADV_WICK`),
 *       zero stress fallback (`STRESS_80BP_SL4` simulated independently!), strict closed-bar liquidity (`qv24 >= $5M`).
 *     - Exact lead-time measured vs R24's unmodified `A0_NATIVE_CTRL_A` `STRONG_LONG` / `STRONG_SHORT` timestamps!
 *
 *   NOTE on `15m` `mark1m`: unavailable in 15m vault -> close proxy `c[fi]` logged via `markFallbacks` count!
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

const T0 = Date.UTC(2025, 6, 1), T_END = Date.UTC(2026, 8, 28);
const MAX_M = Math.round((T_END - T0) / M1), MAX_H = Math.ceil(MAX_M / 60) + 4;
const SPLIT_H1 = Date.UTC(2026, 0, 1), SPLIT_Q3 = Date.UTC(2026, 6, 1);

const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const METRICS_DIRS = ['token_scanner_2025_h2/metrics_h2_2025', 'token_scanner_2026_h1/metrics_h1', 'token_scanner_90d_oos/metrics90d'];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];

// BTC closed 15m loaded separately (never through isExcludedLongSym!)
const btcLen = Math.ceil(MAX_M / 15) + 200;
const btcC15 = new Float64Array(btcLen).fill(NaN);
for (const sub of ['token_scanner_2025_h2', 'token_scanner_2026_h1', 'token_scanner_90d_oos']) {
  const p = path.join(C, sub, 'klines15m/BTCUSDT.json'); if (!fs.existsSync(p)) continue;
  for (const r of JSON.parse(fs.readFileSync(p, 'utf8'))) { if (r[0] >= CUTOFF_MS || !(r[4] > 0)) continue; const ki = Math.round((r[0] - T0) / 900_000); if (ki >= 0 && ki < btcLen) btcC15[ki] = r[4]; }
}
const getBtc15Lag = (m, backBars15) => { const ki = Math.floor((m + 1) / 15) - 1; return (ki >= backBars15 && btcC15[ki] > 0 && btcC15[ki - backBars15] > 0) ? ((btcC15[ki] - btcC15[ki - backBars15]) / btcC15[ki - backBars15]) * 100 : NaN; };

// Preload native A0 STRONG_LONG / STRONG_SHORT timestamps for exact lead-time comparison
const natTimes = { LONG: new Map(), SHORT: new Map() };
for (const line of fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r24_native_engine_18m/r24_cycle1_native_ctrl_a_15m_trades.jsonl', 'utf8').trim().split('\n')) {
  const x = JSON.parse(line); if (x.arm !== 'A0_NATIVE_CTRL_A') continue;
  if (x.state === 'STRONG_LONG') (natTimes.LONG.get(x.sym) || natTimes.LONG.set(x.sym, []).get(x.sym)).push(x.t);
  if (x.state === 'STRONG_SHORT') (natTimes.SHORT.get(x.sym) || natTimes.SHORT.set(x.sym, []).get(x.sym)).push(x.t);
}

// Reuse causal hourly breadth from R25 features? Better: compute lightweight exact hourly breadth in Pass 1?
// To avoid doubling 93M bar gunzip time, load compact hourly breadth from R26 default=33.3/36.5?
// NO! We can compute exact rolling 15m/1h flPct/brPct in 1 fast stream, OR use R25's saved 3,986 timestamps?
// Actually Pass 1 reading 178 coins gzipped takes ~25s — OR even faster: build exact flPct/brPct dynamically from klines15m if present!
const bTot = new Uint16Array(MAX_H), bFl = new Uint16Array(MAX_H), bGr = new Uint16Array(MAX_H);
const k15Dirs = ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m', 'token_scanner_90d_oos/klines15m'];
const coinSet = new Set();
for (const cd of CHUNK_DIRS) if (fs.existsSync(cd.dir)) for (const f of fs.readdirSync(cd.dir)) { const s = f.replace(/\.json(\.gz)?$/, ''); if (!isExcludedLongSym(s)) coinSet.add(s); }
const allSyms = [...coinSet].sort();

for (const sym of allSyms) {
  const hrC = new Float64Array(MAX_H).fill(NaN);
  for (const kd of k15Dirs) {
    const p = path.join(C, kd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    for (const r of JSON.parse(fs.readFileSync(p, 'utf8'))) { if (r[0] >= CUTOFF_MS || !(r[4] > 0)) continue; if ((r[0] % HOUR) === 45 * M1) { const hi = Math.round((r[0] + 15 * M1 - T0) / HOUR); if (hi >= 0 && hi < MAX_H) hrC[hi] = r[4]; } }
  }
  for (let hr = 24; hr < MAX_H; hr++) if (hrC[hr] > 0 && hrC[hr - 24] > 0) { const ch = ((hrC[hr] - hrC[hr - 24]) / hrC[hr - 24]) * 100; bTot[hr]++; if (ch <= -8) bFl[hr]++; if (ch > 0) bGr[hr]++; }
}
const flHr = new Float32Array(MAX_H).fill(33.3), brHr = new Float32Array(MAX_H).fill(36.5);
for (let hr = 24; hr < MAX_H; hr++) if (bTot[hr] >= 10) { flHr[hr] = (bFl[hr] / bTot[hr]) * 100; brHr[hr] = (bGr[hr] / bTot[hr]) * 100; }
console.log(`Built exact causal hourly breadth across ${allSyms.length} coins in ${((Date.now() - tStart) / 1000) | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB`);

const makeMonFn = (maxHoldMin) => (ageMin, ctx) => {
  const hr = clamp(Math.floor((ctx.barTs - T0) / HOUR) - 1, 0, MAX_H - 1);
  const res = scoreScaleFreeMonV2(MON_V2, { slDistPct: ctx.slDistPct, fracTime: clamp(ageMin / maxHoldMin, 0, 1.5), slLeftPct: ctx.slLeftPct, curR: ctx.curR, mfe: ctx.mfePct, flNow: flHr[hr], brNow: brHr[hr] });
  return res.available && res.prob >= 0.55 ? { shouldClose: true, reason: 'MONV2' } : null;
};

const ARMS = [
  { id: 'SL_B_COIL_DRIFT_RS', dir: 'LONG', side: 1 },
  { id: 'SL_B_RELAX_RS', dir: 'LONG', side: 1 },
  { id: 'SL_D_Z_IGNITE', dir: 'LONG', side: 1 },
  { id: 'SL_E_EARLY_TKR_IGNITE', dir: 'LONG', side: 1 }, // NO SPOT1M proxy diagnostic!
  { id: 'SS_B_POS_FUND_STALL', dir: 'SHORT', side: -1 },
  { id: 'SS_D_Z_BLOWOFF_POSFR', dir: 'SHORT', side: -1 },
];
const ALL_KEYS = [
  ...ARMS.flatMap((a) => [`${a.id}_R1_12H`, `${a.id}_R2_24H_M`, `${a.id}_R2_STRESS`]),
  'RAND_LONG_15M_R2', 'RAND_SHORT_15M_R2',
];
const events = Object.fromEntries(ALL_KEYS.map((k) => [k, []]));
const sigCounts = Object.fromEntries(ARMS.map((a) => [a.id, { raw: 0, eps: 0, cens: 0, leads: [] }]));
let totalBars = 0, seed = 20261229;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// Process 1 coin at a time (keep RSS < 240MB!) — record MTM arrays ONLY for R2_24H_M (main portfolio arms!)
for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci];
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  const bv = new Float64Array(MAX_M).fill(NaN), tbb = new Float64Array(MAX_M).fill(NaN);
  let minI = MAX_M, maxI = 0, rows = 0;
  for (const cd of CHUNK_DIRS) {
    const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue;
    const buf = fs.readFileSync(p);
    for (const r of JSON.parse(cd.gz ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8'))) {
      if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0) / M1);
      if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) {
        o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; tbb[i] = Math.min(r[6], r[5]);
        if (i < minI) minI = i; if (i > maxI) maxI = i; rows++;
      }
    }
  }
  if (rows < 5000) continue;
  totalBars += rows;
  const oi1h = new Float64Array(MAX_H).fill(NaN);
  for (const md of METRICS_DIRS) {
    const p = path.join(C, md, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const mp = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (mp.oi1h) for (const [ts, v] of Object.entries(mp.oi1h)) { const hi = Math.round((+ts - T0) / HOUR); if (hi >= 0 && hi < MAX_H && +v > 0) oi1h[hi] = +v; }
  }
  const fm = new Map(), bd = new Set();
  for (const fd of FUND_DIRS) {
    const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const rw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(rw)) continue;
    for (const e of rw) { const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue; const bk = Math.round(rt / M1) * M1; if (fm.has(bk)) { if (Math.abs(fm.get(bk) - rr) > 1e-8) bd.add(bk); } else fm.set(bk, rr); }
  }
  for (const bk of bd) fm.delete(bk);
  const fund = [...fm.entries()].sort((a, b) => a[0] - b[0]);
  const getH = (arr, m, backH = 0) => { const hi = Math.round((Math.floor((T0 + (m + 1) * M1 - 55 * M1) / HOUR) * HOUR - backH * HOUR - T0) / HOUR); return (hi >= 0 && hi < MAX_H && Number.isFinite(arr[hi])) ? arr[hi] : NaN; };

  const qvP = new Float64Array(MAX_M + 1), tbP = new Float64Array(MAX_M + 1), r2P = new Float64Array(MAX_M + 1);
  for (let i = minI; i <= maxI; i++) {
    const q = (c[i] > 0 && bv[i] > 0) ? bv[i] * c[i] : 0; qvP[i + 1] = qvP[i] + q; tbP[i + 1] = tbP[i] + (q > 0 ? tbb[i] * c[i] : 0);
    const rr = (i > minI && c[i] > 0 && c[i - 1] > 0) ? Math.log(c[i] / c[i - 1]) : 0; r2P[i + 1] = r2P[i] + rr * rr;
  }
  const bars = { o, h, l, c, bv };
  const cd = Object.fromEntries(ARMS.map((a) => [a.id, -1]));
  let cdRL = -1, cdRS = -1, fPtr = 0;

  for (let m = Math.max(1450, minI + 1450); m <= Math.min(MAX_M - 1500, maxI - 2); m++) {
    const cm = c[m]; if (!(cm > 0 && bv[m] > 0 && c[m - 1440] > 0)) continue;
    const qv24 = qvP[m + 1] - qvP[m - 1439]; if (qv24 < 5_000_000) continue;
    const closeTs = T0 + (m + 1) * M1;
    while (fPtr < fund.length && fund[fPtr][0] <= closeTs) fPtr++;
    if (fPtr < 2) continue;
    const fr = fund[fPtr - 1][1], iv = (fund[fPtr - 1][0] - fund[fPtr - 2][0]) / HOUR;
    if (closeTs - fund[fPtr - 1][0] > Math.max(iv, 1) * HOUR + 15 * M1) continue;
    const frBps = ((iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr) * 10000;

    // Strict known OI (never default to 0!)
    const oiN = getH(oi1h, m, 0), oi1 = getH(oi1h, m, 1), oi4 = getH(oi1h, m, 4);
    const oiKnown = oiN > 0 && oi4 > 0, oi1Known = oiN > 0 && oi1 > 0;
    if (!oiKnown) continue;
    const oiChg4 = ((oiN - oi4) / oi4) * 100;
    const oiChg1 = oi1Known ? ((oiN - oi1) / oi1) * 100 : NaN;

    const chg24 = ((cm - c[m - 1440]) / c[m - 1440]) * 100;
    const chg4 = c[m - 240] > 0 ? ((cm - c[m - 240]) / c[m - 240]) * 100 : NaN;
    const chg1 = c[m - 60] > 0 ? ((cm - c[m - 60]) / c[m - 60]) * 100 : NaN;
    const rv1 = Math.sqrt((r2P[m + 1] - r2P[m - 59]) / 60);
    const rv24 = Math.sqrt((r2P[m + 1] - r2P[m - 1439]) / 1440);
    const qv15 = qvP[m + 1] - qvP[m - 14];
    const volRatio15 = (qvP[m + 1] - qvP[m - 239]) > 0 ? qv15 / ((qvP[m + 1] - qvP[m - 239]) / 16) : NaN;
    const tkrCvd15 = qv15 > 0 ? ((2 * (tbP[m + 1] - tbP[m - 14]) - qv15) / qv15) * 100 : NaN;
    const btc1 = getBtc15Lag(m, 4), btc4 = getBtc15Lag(m, 16);

    const z1h = rv1 > 0 ? (Math.log(cm / c[m - 60]) / (rv1 * Math.sqrt(60))) : NaN;
    const z4h = rv24 > 0 ? (Math.log(cm / c[m - 240]) / (rv24 * Math.sqrt(240))) : NaN;

    // Lazy range scan only when pre-conditions pass!
    let hi2 = -Infinity, hi4 = -Infinity, lo1 = Infinity, hi15 = -Infinity, lo15 = Infinity;
    const needR = (chg24 < 12 && rv24 > 0 && rv1 / rv24 <= 0.80) || (chg24 >= 10 && frBps >= 2) || (chg24 >= 2 && chg24 <= 12 && tkrCvd15 >= 12);
    if (needR) {
      for (let k = m - 240; k < m; k++) {
        if (h[k] > hi4) hi4 = h[k];
        if (k >= m - 120 && h[k] > hi2) hi2 = h[k];
        if (k >= m - 60 && l[k] < lo1) lo1 = l[k];
        if (k >= m - 14) { if (h[k] > hi15) hi15 = h[k]; if (l[k] < lo15) lo15 = l[k]; }
      }
      if (h[m] > hi15) hi15 = h[m]; if (l[m] < lo15) lo15 = l[m];
    }
    const clv15 = hi15 > lo15 ? (cm - lo15) / (hi15 - lo15) : 0.5;

    const fired = {
      SL_B_COIL_DRIFT_RS: chg24 < 10 && rv24 > 0 && (rv1 / rv24) <= 0.70 && Number.isFinite(btc1) && Number.isFinite(btc4) && (chg1 - btc1) >= 0.8 && (chg4 - btc4) >= 1.5 && volRatio15 >= 1.5 && cm > hi4 && frBps <= 1 && oi1Known && oiChg1 >= 0,
      SL_B_RELAX_RS: chg24 < 12 && rv24 > 0 && (rv1 / rv24) <= 0.80 && Number.isFinite(btc1) && Number.isFinite(btc4) && (chg1 - btc1) >= 0.5 && (chg4 - btc4) >= 1.0 && volRatio15 >= 1.3 && cm > hi4 && frBps <= 1 && oi1Known && oiChg1 >= 0,
      SL_D_Z_IGNITE: chg24 >= 0 && chg24 <= 12 && z1h >= 2.0 && volRatio15 >= 2.0 && oiChg4 >= 1 && frBps <= 0 && tkrCvd15 >= 8,
      SL_E_EARLY_TKR_IGNITE: chg24 >= 2 && chg24 <= 12 && tkrCvd15 >= 12 && frBps <= 1 && oiChg4 >= 1 && cm > hi2,
      SS_B_POS_FUND_STALL: chg24 >= 10 && frBps >= 3 && cm < lo1 && ((cm - hi4) / hi4) * 100 <= -2 && oiChg4 >= 0 && tkrCvd15 < 0,
      SS_D_Z_BLOWOFF_POSFR: chg24 >= 15 && z4h >= 2.5 && frBps >= 2 && clv15 <= 0.30 && cm < c[m - 14] && tkrCvd15 <= -5 && oiChg4 >= 2,
    };

    for (const a of ARMS) {
      if (!fired[a.id]) continue;
      sigCounts[a.id].raw++;
      if (m < cd[a.id]) continue;
      cd[a.id] = m + 360; sigCounts[a.id].eps++;
      const tEnt = T0 + (m + 1) * M1;
      const nArr = natTimes[a.dir].get(sym);
      if (nArr) { const hit = nArr.find((nt) => nt >= tEnt && nt <= tEnt + 12 * HOUR); if (hit !== undefined) sigCounts[a.id].leads.push((hit - tEnt) / M1); }
      const sig = { sym, state: a.id, dir: a.dir, side: a.side, sigIdx: m + 1 };
      const r1 = simTradeExact1m(bars, fund, null, T0, MAX_M, sig, { maxHoldMin: 720, slFrac: 0.10, feeRt: 0.004, slOver: 0.02, recordMtm1m: false });
      const r2 = simTradeExact1m(bars, fund, null, T0, MAX_M, sig, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.004, slOver: 0.02, monFn: makeMonFn(1440), recordMtm1m: true });
      const rS = simTradeExact1m(bars, fund, null, T0, MAX_M, sig, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.008, slOver: 0.04, monFn: makeMonFn(1440), recordMtm1m: false });
      if (r1.status === 'FILLED') events[`${a.id}_R1_12H`].push(r1); else sigCounts[a.id].cens++;
      if (r2.status === 'FILLED') events[`${a.id}_R2_24H_M`].push(r2);
      if (rS.status === 'FILLED') events[`${a.id}_R2_STRESS`].push(rS);
    }

    // Matched-universe random controls (~same scale as SL_B_RELAX / SS_D)
    if (m >= cdRL && rnd() < 0.00004) {
      cdRL = m + 360;
      const x = simTradeExact1m(bars, fund, null, T0, MAX_M, { sym, state: 'RL', dir: 'LONG', side: 1, sigIdx: m + 1 }, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.004, slOver: 0.02, monFn: makeMonFn(1440), recordMtm1m: true });
      if (x.status === 'FILLED') events.RAND_LONG_15M_R2.push(x);
    }
    if (m >= cdRS && rnd() < 0.00004) {
      cdRS = m + 360;
      const x = simTradeExact1m(bars, fund, null, T0, MAX_M, { sym, state: 'RS', dir: 'SHORT', side: -1, sigIdx: m + 1 }, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.004, slOver: 0.02, monFn: makeMonFn(1440), recordMtm1m: true });
      if (x.status === 'FILLED') events.RAND_SHORT_15M_R2.push(x);
    }
  }
  // Free heavy MTM buffers only when arm grows too large? No — check RSS!
  if ((ci + 1) % 35 === 0 || ci === allSyms.length - 1) {
    console.log(`  [${ci + 1}/${allSyms.length}] ${((Date.now() - tStart) / 1000) | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | SLB=${events.SL_B_COIL_DRIFT_RS_R2_24H_M.length} SLBR=${events.SL_B_RELAX_RS_R2_24H_M.length} SLD=${events.SL_D_Z_IGNITE_R2_24H_M.length} SLE=${events.SL_E_EARLY_TKR_IGNITE_R2_24H_M.length} SSB=${events.SS_B_POS_FUND_STALL_R2_24H_M.length} SSD=${events.SS_D_Z_BLOWOFF_POSFR_R2_24H_M.length}`);
  }
}

const summ = (key, withPf) => {
  const arr = events[key]; if (!arr.length) return { n: 0 };
  const dm = new Map(), cm = new Map();
  for (const x of arr) { const dy = Math.floor(x.entryTs / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.netPct; b[1]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x.netPct); }
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (k) => { const dr = new Set(top.slice(0, k).map(([s]) => s)); const s = arr.filter((x) => !dr.has(x.sym)); return s.length ? r3(mean(s.map((x) => x.netPct))) : null; };
  const era = (fn) => { const s = arr.filter(fn); return s.length ? { n: s.length, avg: r3(mean(s.map((x) => x.netPct))), d: r3(mean(s.map((x) => x.dirPct))), f: r3(mean(s.map((x) => x.fundPct))) } : null; };
  const w = arr.filter((x) => x.netPct > 0), l = arr.filter((x) => x.netPct <= 0);
  const out = {
    n: arr.length, coins: cm.size, per2d: r2((arr.length / 454) * 2),
    wr: r2((w.length / arr.length) * 100), pf: r2(l.length ? w.reduce((s, x) => s + x.netPct, 0) / Math.abs(l.reduce((s, x) => s + x.netPct, 0)) : Infinity),
    avg: r3(mean(arr.map((x) => x.netPct))), dir: r3(mean(arr.map((x) => x.dirPct))), fund: r3(mean(arr.map((x) => x.fundPct))),
    med: r3(median(arr.map((x) => x.netPct))), dayT: r2(tOf([...dm.values()].map(([s, c]) => s / c))),
    exT1: ex(1), exT5: ex(5), exT10: ex(10),
    eras: { H2_25: era((x) => x.entryTs < SPLIT_H1), H1_26: era((x) => x.entryTs >= SPLIT_H1 && x.entryTs < SPLIT_Q3), Q3_26: era((x) => x.entryTs >= SPLIT_Q3) },
  };
  if (withPf) {
    const pf = runExact1mPortfolio(arr, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true });
    const pfD5 = runExact1mPortfolio(arr, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, dropSyms: new Set(top.slice(0, 5).map(([s]) => s)) });
    out.pf3_1m = { acc: pf.accepted, eq: pf.finalEq, ddC: pf.maxDdClosePct, ddA: pf.maxDdAdvPct, kill: pf.killed, killMode: pf.killMode, posMo: pf.posMonths, d5_eq: pfD5.finalEq, d5_k: pfD5.killed };
  }
  return out;
};

const summaries = {};
for (const k of ALL_KEYS) summaries[k] = summ(k, k.endsWith('_R2_24H_M') || k.endsWith('_15M_R2'));
const leadSumm = Object.fromEntries(Object.entries(sigCounts).map(([k, v]) => [k, { raw: v.raw, eps: v.eps, cens: v.cens, matchedNat: v.leads.length, medMinEarlier: v.leads.length ? r2(median(v.leads)) : null }]));

const out = {
  lab: 'long_trigger_lab_r26_strong_ls_engine_cycle2_15m',
  span: ['2025-07-01', '2026-09-27'],
  disclosures: '15m vault has NO spot1m and NO BTC 1m (uses closed BTC 15m lag & perp close mark fallback!). SL_E uses perp taker proxy ONLY. Mined 15m archive — NOT a fresh 2027 holdout!',
  audit: { coins: allSyms.length, totalBars, elapsedSec: r2((Date.now() - tStart) / 1000) },
  trialLedgerUpdate: { previousGlobal: 755, newPrimaryMechanisms: 6, conservativeGlobal: 761, previousLong: 624, newLong: 630 },
  leadSumm, summaries,
};
fs.writeFileSync(`${DIR}/r26_cycle2_15m_strong_ls.json`, JSON.stringify(out, null, 2) + '\n');

console.log('\n=== R26 CYCLE 2: 15-MONTH (`2025-07..2026-09`, 93.5M 1M BARS) NEW STRONG L/S ===');
console.log('LEADS:', JSON.stringify(leadSumm, null, 2));
for (const k of ALL_KEYS) {
  const s = summaries[k]; if (!s.n) { console.log(k, 'ZERO'); continue; }
  console.log(`${k.padEnd(29)} | n=${String(s.n).padStart(4)}(${s.per2d}/2d,c=${s.coins}) WR=${s.wr}% PF=${s.pf} avg=${s.avg}%(d=${s.dir},f=${s.fund}) t=${s.dayT} exT5=${s.exT5}% | H2=${s.eras.H2_25?.avg} H1=${s.eras.H1_26?.avg} Q3=${s.eras.Q3_26?.avg}${s.pf3_1m ? ` | 1mEq=$${s.pf3_1m.eq}(ddA=${s.pf3_1m.ddA}%,k=${s.pf3_1m.kill},${s.pf3_1m.posMo},d5=$${s.pf3_1m.d5_eq})` : ''}`);
}
