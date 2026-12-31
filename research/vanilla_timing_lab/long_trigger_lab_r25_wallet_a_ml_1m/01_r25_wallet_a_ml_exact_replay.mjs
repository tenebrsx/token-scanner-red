/**
 * 01_r25_wallet_a_ml_exact_replay.mjs — R25 Cycle 1:
 *   EXACT LIVE `Wallet A Control` + `ML Monitor` (#35 / #36 / #37) REPLAY ON 1-MINUTE DATA!
 *   Imports UNMODIFIED `evaluateToken()` (`src/engine/stateMachine.js`),
 *   `fitOnlineWalletABrain()` + `evaluateWalletAMlMonitor()` (`src/engine/walletAMlMonitor.js`),
 *   and blind 2021-2024 `models/wallet_a_monitor_v2.json` — 100% READ-ONLY!
 *
 *   Runs BOTH:
 *     - `15m` vault (`2025-07-01 .. 2026-09-27`, 178 coins, 3,990 A0 entries, real hourly flPct/brPct!)
 *     - Blind `30d` real `spot1m` (`2026-11-26 .. 2026-12-26`, 329 coins, 813 L1 live-parity entries,
 *       exact `markByTime` funding settlements, real `spot1m` CVD & `perpSpotBasisPct`!)
 *
 *   Replays 10 arms chronologically (strictly causal online Ridge+Logit refits `exitMs <= nowMs`,
 *   paired counterfactual `savedPct = mlRet - blindRet` by exact exit reason!):
 *     - `W0_BLIND_8H`        : #35 exact live 8h TP1->BE, 0 ML cuts, 0 SL cap (CONTROL)
 *     - `W1_LIVE_ML_8H`      : #36 exact live 8h TP1->BE + SL_CAP_15 + MonV2 + M5 + P12 brain + STAG
 *     - `W2_LIVE_ML_24H_NOBE`: #37 exact live 24h NO-BE + SL_CAP_15 + MonV2 + M5 + P12 brain + STAG
 *     - `W3_SLCAP15_ONLY`    : Isolates SL_CAP_15 alone
 *     - `W4_MONV2_ONLY`      : Isolates MonV2 P(SL)>=0.55 alone
 *     - `W5_M5_FLIP_ONLY`    : Isolates M5 (frFlip || dOi4<=-10%) alone
 *     - `W6_BRAIN_R40_ABORT` : Fixes live bug — online brain trains on R40+SL2 instead of P12!
 *     - `W7_BLIND_24H_NOBE`  : Isolates 24h NO-BE alone (0 ML cuts, 0 SL cap)
 *     - `W8_ML_12H_NOBE`     : 12h NO-BE + SL_CAP_15 + MonV2 + M5 + R40 brain + STAG
 *     - `W9_GATE_R40_M05`    : W8 + causal online ML entry gate (skip if predR < -0.5 once n>=40)
 *
 *   Also saves rich causal feature rows (`r25_cycle1_features_{15m,30d}.jsonl`) for fast Cycle 2 & 3!
 *   Reports `PAPER_12BP`, `MID_20BP_SL05`, and `REAL_40BP_SL2` side-by-side!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import { fitOnlineWalletABrain, evaluateWalletAMlMonitor, scoreScaleFreeMonV2, WALLET_A_SL_CAP_FRAC } from '../../../src/engine/walletAMlMonitor.js';
import { M1, M15, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r25_wallet_a_ml_1m';
const C = path.join(os.homedir(), 'token_scanner_cache');
const MON_V2 = JSON.parse(fs.readFileSync('models/wallet_a_monitor_v2.json', 'utf8'));
const tStart = Date.now();
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sigmoid = (z) => 1 / (1 + Math.exp(-clamp(z, -20, 20)));
const dot = (w, x) => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i] * x[i]; return s; };

function buildFeatFromTrade(tr) {
  const sm = tr.snapshotMetrics;
  const isL = tr.direction === 'LONG';
  const entry = tr.entryPrice;
  const initSl = tr.rawStopLoss || tr.initialStopLoss || tr.stopLoss;
  const slDistPct = entry > 0 && initSl > 0 ? Math.abs((entry - initSl) / entry) * 100 : 8;
  const frBps = (Number(sm.fundingRatePct) || 0) * 100;
  return [
    1, isL ? 1 : 0, tr.state === 'STRONG_LONG' ? 1 : 0, tr.state === 'CAPITULATION_FLIP' ? 1 : 0,
    tr.state === 'FLIP_SHORT' ? 1 : 0, tr.state === 'STRONG_SHORT' ? 1 : 0, 0, 1,
    clamp((tr.convictionScore || 70) / 100, 0, 1.2),
    clamp(frBps / 10, -4, 4), clamp((isL ? -frBps : frBps) / 10, -4, 4),
    clamp((Number(sm.oiChangePct) || 0) / 20, -3, 3), clamp((Number(sm.zScore) || 0) / 3, -3, 3),
    clamp((Number(sm.perpCvdSlope) || 0) / 50, -3, 3), clamp((Number(sm.spotCvdSlope) || 0) / 50, -3, 3),
    clamp(slDistPct / 15, 0, 3),
  ];
}

// ---------- Dataset extraction helper ----------
function load15mDataset() {
  console.log('Loading 15m vault A0 entries + causal hourly flPct/brPct...');
  const T0 = Date.UTC(2025, 6, 1), T_END = Date.UTC(2026, 8, 28);
  const MAX_M = Math.round((T_END - T0) / M1), MAX_H = Math.ceil(MAX_M / 60) + 4;
  const CHUNK_DIRS = [
    ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
    ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
    ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
  ];
  const METRICS_DIRS = ['token_scanner_2025_h2/metrics_h2_2025', 'token_scanner_2026_h1/metrics_h1', 'token_scanner_90d_oos/metrics90d'];
  const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];

  const a0 = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r24_native_engine_18m/r24_cycle1_native_ctrl_a_15m_trades.jsonl', 'utf8')
    .trim().split('\n').map(JSON.parse).filter((x) => x.arm === 'A0_NATIVE_CTRL_A');
  const bySym = new Map();
  for (const x of a0) (bySym.get(x.sym) || bySym.set(x.sym, []).get(x.sym)).push(x);

  // BTC closed 15m separately
  const btcLen = Math.ceil(MAX_M / 15) + 200;
  const btcC = new Float64Array(btcLen).fill(NaN);
  for (const sub of ['token_scanner_2025_h2', 'token_scanner_2026_h1', 'token_scanner_90d_oos']) {
    const p = path.join(C, sub, 'klines15m/BTCUSDT.json'); if (!fs.existsSync(p)) continue;
    for (const r of JSON.parse(fs.readFileSync(p, 'utf8'))) {
      if (r[0] >= CUTOFF_MS || !(r[4] > 0)) continue;
      const ki = Math.round((r[0] - T0) / M15); if (ki >= 0 && ki < btcLen) btcC[ki] = r[4];
    }
  }
  const getBtc = (m) => { const ki = Math.floor((m + 1) / 15) - 1; return (ki >= 96 && btcC[ki] > 0 && btcC[ki - 96] > 0) ? ((btcC[ki] - btcC[ki - 96]) / btcC[ki - 96]) * 100 : 0; };
  const getBtc4 = (m) => { const ki = Math.floor((m + 1) / 15) - 1; return (ki >= 16 && btcC[ki] > 0 && btcC[ki - 16] > 0) ? ((btcC[ki] - btcC[ki - 16]) / btcC[ki - 16]) * 100 : 0; };

  // Precompute causal hourly breadth across all coins in bySym (plus full 178 count)
  const bTot = new Uint16Array(MAX_H), bFl = new Uint16Array(MAX_H), bGr = new Uint16Array(MAX_H);
  const episodes = [];
  let done = 0;
  const syms = [...bySym.keys()].sort();
  for (const sym of syms) {
    const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
    const bv = new Float64Array(MAX_M).fill(NaN), tbb = new Float64Array(MAX_M).fill(NaN);
    for (const cd of CHUNK_DIRS) {
      const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue;
      const buf = fs.readFileSync(p); const arr = JSON.parse(cd.gz ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8'));
      for (const r of arr) {
        if (r[0] >= CUTOFF_MS) continue;
        const i = Math.round((r[0] - T0) / M1);
        if (i < 0 || i >= MAX_M || !(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
        o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; tbb[i] = Math.min(r[6], r[5]);
      }
    }
    for (let hr = 24; hr < MAX_H; hr++) {
      const mi = hr * 60 - 1, mp = mi - 1440;
      if (mi < MAX_M && mp >= 0 && c[mi] > 0 && c[mp] > 0) {
        const ch = ((c[mi] - c[mp]) / c[mp]) * 100;
        bTot[hr]++; if (ch <= -8) bFl[hr]++; if (ch > 0) bGr[hr]++;
      }
    }
    const oi1h = new Float64Array(MAX_H).fill(NaN), whale1h = new Float64Array(MAX_H).fill(NaN), retail1h = new Float64Array(MAX_H).fill(NaN);
    for (const md of METRICS_DIRS) {
      const p = path.join(C, md, `${sym}.json`); if (!fs.existsSync(p)) continue;
      const mp = JSON.parse(fs.readFileSync(p, 'utf8'));
      for (const [k, dst] of [['oi1h', oi1h], ['whale1h', whale1h], ['retail1h', retail1h]]) {
        if (!mp[k]) continue;
        for (const [ts, v] of Object.entries(mp[k])) { const hi = Math.round((+ts - T0) / HOUR); if (hi >= 0 && hi < MAX_H && +v > 0) dst[hi] = +v; }
      }
    }
    const fMap = new Map(), bad = new Set();
    for (const fd of FUND_DIRS) {
      const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue;
      const raw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(raw)) continue;
      for (const e of raw) {
        const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate;
        if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
        const bk = Math.round(rt / M1) * M1; if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
      }
    }
    for (const bk of bad) fMap.delete(bk);
    const fund = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
    const getH = (arr, m, backH = 0) => { const hi = Math.round((Math.floor((T0 + (m + 1) * M1 - 55 * M1) / HOUR) * HOUR - backH * HOUR - T0) / HOUR); return (hi >= 0 && hi < MAX_H && Number.isFinite(arr[hi])) ? arr[hi] : NaN; };

    for (const tr of bySym.get(sym)) {
      const eIdx = Math.round((tr.t - T0) / M1), m = eIdx - 1;
      if (m < 1450 || eIdx + 1441 >= MAX_M || !(o[eIdx] > 0 && bv[eIdx] > 0 && c[m] > 0 && c[m - 1440] > 0)) continue;
      const closeTs = T0 + (m + 1) * M1;
      // Exact 48x15m candles
      const candles = new Array(48); let ok = true, pB = 0, pS = 0, ptB = 0, ptS = 0, qv24 = 0, qv1h = 0, qv15 = 0;
      for (let k = m - 1439; k <= m; k++) if (c[k] > 0 && bv[k] > 0) { const q = bv[k] * c[k]; qv24 += q; if (k > m - 60) qv1h += q; if (k > m - 15) qv15 += q; }
      for (let b = 0; b < 48; b++) {
        const end = m - (47 - b) * 15, st = end - 14;
        if (!(o[st] > 0 && c[end] > 0)) { ok = false; break; }
        let hh = -Infinity, ll = Infinity, vv = 0, tq = 0;
        for (let k = st; k <= end; k++) {
          if (!(h[k] > 0 && l[k] > 0)) { ok = false; break; }
          if (h[k] > hh) hh = h[k]; if (l[k] < ll) ll = l[k];
          if (bv[k] > 0) { const q = bv[k] * c[k]; vv += q; tq += tbb[k] * c[k]; }
        }
        if (!ok) break;
        candles[b] = { openTime: T0 + st * M1, open: o[st], high: hh, low: ll, close: c[end], volume: vv };
        if (b >= 36) { const rg = Math.max(hh - ll, 1e-9), sh = Math.min(1, Math.max(0, (c[end] - ll) / rg)); pB += vv * sh; pS += vv * (1 - sh); ptB += tq; ptS += (vv - tq); }
      }
      if (!ok) continue;
      let fPtr = 0; while (fPtr < fund.length && fund[fPtr][0] <= closeTs) fPtr++;
      if (fPtr < 2) continue;
      const fr = fund[fPtr - 1][1], prevFr = fund[fPtr - 2][1];
      const iv = (fund[fPtr - 1][0] - fund[fPtr - 2][0]) / HOUR;
      const oiN = getH(oi1h, m, 0), oi1 = getH(oi1h, m, 1), oi4 = getH(oi1h, m, 4), oi24 = getH(oi1h, m, 24);
      const oiChg = (oiN > 0 && oi4 > 0) ? ((oiN - oi4) / oi4) * 100 : 0;
      const topLS = getH(whale1h, m, 0), retLS = getH(retail1h, m, 0);
      const chg24 = ((c[m] - c[m - 1440]) / c[m - 1440]) * 100;
      const chg4 = c[m - 240] > 0 ? ((c[m] - c[m - 240]) / c[m - 240]) * 100 : 0;
      const chg1 = c[m - 60] > 0 ? ((c[m] - c[m - 60]) / c[m - 60]) * 100 : 0;
      const chg15 = c[m - 15] > 0 ? ((c[m] - c[m - 15]) / c[m - 15]) * 100 : 0;
      const perpCvd = (pB + pS) > 0 ? ((pB - pS) / (pB + pS)) * 100 : 0;
      const perpTaker = (ptB + ptS) > 0 ? ((ptB - ptS) / (ptB + ptS)) * 100 : 0;
      const oiDiv = (() => {
        if (!(oiN > 0 && oi4 > 0)) return false;
        const pk = Math.max(getH(oi1h, m, 2) || 0, getH(oi1h, m, 3) || 0, oi4);
        let l4 = -Infinity, pv = -Infinity;
        for (let b = 44; b < 48; b++) if (candles[b].high > l4) l4 = candles[b].high;
        for (let b = 36; b < 44; b++) if (candles[b].high > pv) pv = candles[b].high;
        return l4 > pv && oiN < pk * 0.96;
      })();
      const ev = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: c[m], change24hPct: chg24, quoteVolume24h: qv24,
        candles, fundingRate: fr, fundingVelocity: fr - prevFr,
        nextFundingTimeMs: fund[fPtr - 1][0] + Math.round(Math.max(1, iv)) * HOUR,
        oiUsd: oiN > 0 ? oiN : 0, oiChangePct: oiChg, oiDivergenceBearish: oiDiv,
        perpSpotBasisPct: 0, topTraderLongShortRatio: Number.isFinite(topLS) && topLS > 0 ? topLS : 1.0,
        retailLongRatioPct: Number.isFinite(retLS) && retLS > 0 ? (retLS / (1 + retLS)) * 100 : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50),
        liqFlushDetected: chg24 <= -14 && oiChg <= -8, hasOnChainData: false,
        btcRelativeStrengthPct: chg24 - getBtc(m), pumpAgeLegs: chg24 > 60 ? 3 : chg24 > 25 ? 2 : 1,
        evaluatedAtMs: closeTs, perpCvdSlope: perpCvd, spotCvdSlope: perpCvd * 0.72,
      });
      // Compact 1441-min OHLC + cumulative funding fraction (long=+1 sign; multiply by side!) + hourly dOi4 & frBps
      const ep = o[eIdx], side = ev.tradePlan.direction === 'LONG' ? 1 : -1;
      if (!(ev.tradePlan.entryZone > 0) || !fund.length || fund[0][0] > tr.t || fund[fund.length - 1][0] < tr.t + 1440 * M1) continue;
      const oArr = new Float32Array(1441), hArr = new Float32Array(1441), lArr = new Float32Array(1441), cArr = new Float32Array(1441), cfArr = new Float32Array(1441), frArr = new Float32Array(25), dOiArr = new Float32Array(25);
      let fp = fund.findIndex(([ft]) => ft >= tr.t); if (fp < 0) fp = fund.length;
      let cumFLong = 0, lastFr = fr, barOk = true;
      for (let i = 0; i <= 1440; i++) {
        const k = eIdx + i;
        if (!(o[k] > 0 && h[k] >= l[k] && l[k] > 0 && c[k] > 0)) { barOk = false; break; }
        oArr[i] = o[k]; hArr[i] = h[k]; lArr[i] = l[k]; cArr[i] = c[k];
        const bt = T0 + k * M1;
        while (fp < fund.length && fund[fp][0] <= bt) {
          const [ft, fr2] = fund[fp]; const fi = Math.round((ft - T0) / M1);
          if (c[fi] > 0) cumFLong += (-1) * (c[fi] / ep) * fr2 * 100;
          lastFr = fr2; fp++;
        }
        cfArr[i] = cumFLong;
        if (i % 60 === 0) {
          const hh = i / 60;
          frArr[hh] = lastFr * 10000;
          const oNow = getH(oi1h, m + i, 0), oPrev = getH(oi1h, m + i, 4);
          dOiArr[hh] = (oNow > 0 && oPrev > 0) ? ((oNow - oPrev) / oPrev) * 100 : NaN;
        }
      }
      if (!barOk) continue;
      // Re-anchor trade plan ratios to actual next-1m open ep
      const p0 = ev.tradePlan;
      const slR = (p0.stopLoss - p0.entryZone) / p0.entryZone;
      const t1R = (p0.tp1 - p0.entryZone) / p0.entryZone;
      const t2R = (p0.tp2 - p0.entryZone) / p0.entryZone;
      const norm8h = (iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr;
      episodes.push({
        sym, hasRealSpot: false, state: ev.state.code, dir: p0.direction, side, score: ev.convictionScore,
        entryTs: tr.t, entryHr: Math.floor((tr.t - T0) / HOUR), ep,
        rawSl: ep * (1 + slR), tp1: ep * (1 + t1R), tp2: ep * (1 + t2R),
        slDistPct: Math.abs(slR) * 100,
        sm: ev.metrics,
        oArr, hArr, lArr, cArr, cfArr, frArr, dOiArr,
        richFeat: {
          chg15: r3(chg15), chg1: r3(chg1), chg4: r3(chg4), chg24: r3(chg24),
          btcRel4: r3(chg4 - getBtc4(m)), btcRel24: r3(chg24 - getBtc(m)),
          volSp15: qv24 > 0 ? r3(qv15 / (qv24 / 96)) : 1, volSp1h: qv24 > 0 ? r3(qv1h / (qv24 / 24)) : 1,
          qv1m: Math.round(bv[m] * c[m]), qv24M: r2(qv24 / 1e6),
          norm8hBps: r2(norm8h * 10000), frVelBps: r2((fr - prevFr) * 10000),
          oiChg1: (oiN > 0 && oi1 > 0) ? r2(((oiN - oi1) / oi1) * 100) : null,
          oiChg4: r2(oiChg), oiChg24: (oiN > 0 && oi24 > 0) ? r2(((oiN - oi24) / oi24) * 100) : null,
          whaleLS: Number.isFinite(topLS) ? r3(topLS) : null, retailLS: Number.isFinite(retLS) ? r3(retLS) : null,
          perpTakerCvd: r2(perpTaker), perpCandleCvd: r2(perpCvd),
          zScore: ev.metrics.zScore, rsi14: ev.metrics.rsi14, atrPct: ev.metrics.volRegime.atrPct,
          bbWidth: ev.metrics.volRegime.bbWidthPct, basisPct: 0,
        },
      });
    }
    if (++done % 50 === 0 || done === syms.length) console.log(`  15m loaded [${done}/${syms.length}] eps=${episodes.length} RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB`);
  }
  const flSeries = new Float32Array(MAX_H).fill(33.3), brSeries = new Float32Array(MAX_H).fill(36.5);
  for (let hr = 24; hr < MAX_H; hr++) if (bTot[hr] >= 10) { flSeries[hr] = (bFl[hr] / bTot[hr]) * 100; brSeries[hr] = (bGr[hr] / bTot[hr]) * 100; }
  episodes.sort((a, b) => a.entryTs - b.entryTs);
  return { episodes, flSeries, brSeries, T0, daysSpan: 454 };
}

function load30dDataset() {
  console.log('Loading blind 30d L1 real-spot live-parity entries + causal hourly flPct/brPct...');
  const T0 = Date.UTC(2026, 10, 25), T_END = Date.UTC(2026, 11, 27);
  const MAX_M = Math.round((T_END - T0) / M1), MAX_H = Math.ceil(MAX_M / 60) + 4;
  const meta = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_meta.json'), 'utf8'));
  const btcMap = meta.btcChangeByTime || {};
  const getBtc = (closeTs) => { const v = Number(btcMap[String(Math.floor(closeTs / M15) * M15 - M15)]); return Number.isFinite(v) ? v : 0; };

  const l1 = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r24_native_engine_18m/r24_cycle3_329c_live_parity_trades.jsonl', 'utf8')
    .trim().split('\n').map(JSON.parse).filter((x) => x.arm === 'L1_LIVE_PARITY_8H');
  const bySym = new Map();
  for (const x of l1) (bySym.get(x.sym) || bySym.set(x.sym, []).get(x.sym)).push(x);

  const bTot = new Uint16Array(MAX_H), bFl = new Uint16Array(MAX_H), bGr = new Uint16Array(MAX_H);
  const episodes = [];
  for (const [sym, list] of bySym.entries()) {
    const raw = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_1m_coins', `${sym}.json`), 'utf8'));
    const enr = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_enriched', `${sym}.json`), 'utf8'));
    const po = new Float64Array(MAX_M).fill(NaN), ph = new Float64Array(MAX_M).fill(NaN), pl = new Float64Array(MAX_M).fill(NaN), pc = new Float64Array(MAX_M).fill(NaN), pbv = new Float64Array(MAX_M).fill(NaN), ptbb = new Float64Array(MAX_M).fill(NaN);
    const so = new Float64Array(MAX_M).fill(NaN), sh = new Float64Array(MAX_M).fill(NaN), sl = new Float64Array(MAX_M).fill(NaN), sc = new Float64Array(MAX_M).fill(NaN), sbv = new Float64Array(MAX_M).fill(NaN), stbb = new Float64Array(MAX_M).fill(NaN);
    for (const r of (raw.perp1m || [])) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { po[i] = r[1]; ph[i] = r[2]; pl[i] = r[3]; pc[i] = r[4]; pbv[i] = r[5]; ptbb[i] = Math.min(r[6], r[5]); } }
    for (const r of (raw.spot1m || [])) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { so[i] = r[1]; sh[i] = r[2]; sl[i] = r[3]; sc[i] = r[4]; sbv[i] = r[5]; stbb[i] = Math.min(r[6], r[5]); } }
    for (let hr = 24; hr < MAX_H; hr++) {
      const mi = hr * 60 - 1, mp = mi - 1440;
      if (mi < MAX_M && mp >= 0 && pc[mi] > 0 && pc[mp] > 0) { const ch = ((pc[mi] - pc[mp]) / pc[mp]) * 100; bTot[hr]++; if (ch <= -8) bFl[hr]++; if (ch > 0) bGr[hr]++; }
    }
    const oi1h = new Float64Array(MAX_H).fill(NaN), whale1h = new Float64Array(MAX_H).fill(NaN), retail1h = new Float64Array(MAX_H).fill(NaN);
    for (const [k, dst] of [['oi1h', oi1h], ['whale1h', whale1h], ['retail1h', retail1h]]) {
      if (!enr[k]) continue;
      for (const [ts, v] of Object.entries(enr[k])) { const hi = Math.round((+ts - T0) / HOUR); if (hi >= 0 && hi < MAX_H && +v > 0) dst[hi] = +v; }
    }
    const fMap = new Map(), bad = new Set();
    for (const e of (enr.fundingArr || [])) {
      const rt = +e?.time, rr = +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1; if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
    }
    for (const bk of bad) fMap.delete(bk);
    const fund = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
    const mkMap = enr.markByTime || {};
    const getH = (arr, m, backH = 0) => { const hi = Math.round((Math.floor((T0 + (m + 1) * M1 - 55 * M1) / HOUR) * HOUR - backH * HOUR - T0) / HOUR); return (hi >= 0 && hi < MAX_H && Number.isFinite(arr[hi])) ? arr[hi] : NaN; };

    for (const tr of list) {
      const eIdx = Math.round((tr.t - T0) / M1), m = eIdx - 1;
      if (m < 1450 || eIdx + 1441 >= MAX_M || !(po[eIdx] > 0 && pbv[eIdx] > 0 && pc[m] > 0 && pc[m - 1440] > 0)) continue;
      const closeTs = T0 + (m + 1) * M1;
      const candles = new Array(48); let ok = true, pB = 0, pS = 0, ptB = 0, ptS = 0, qv24 = 0, qv1h = 0, qv15 = 0;
      let hasSpot = true, sB = 0, sS = 0, stB = 0, stS = 0, sTotV = 0;
      for (let k = m - 1439; k <= m; k++) if (pc[k] > 0 && pbv[k] > 0) { const q = pbv[k] * pc[k]; qv24 += q; if (k > m - 60) qv1h += q; if (k > m - 15) qv15 += q; }
      for (let b = 0; b < 48; b++) {
        const end = m - (47 - b) * 15, st = end - 14;
        if (!(po[st] > 0 && pc[end] > 0)) { ok = false; break; }
        let hh = -Infinity, ll = Infinity, vv = 0, tq = 0, shh = -Infinity, sll = Infinity, svv = 0, stq = 0;
        for (let k = st; k <= end; k++) {
          if (!(ph[k] > 0 && pl[k] > 0)) { ok = false; break; }
          if (ph[k] > hh) hh = ph[k]; if (pl[k] < ll) ll = pl[k];
          if (pbv[k] > 0) { const q = pbv[k] * pc[k]; vv += q; tq += ptbb[k] * pc[k]; }
          if (b >= 36 && hasSpot) {
            if (!(so[k] > 0 && sc[k] > 0)) hasSpot = false;
            else { if (sh[k] > shh) shh = sh[k]; if (sl[k] < sll) sll = sl[k]; if (sbv[k] > 0) { const sq = sbv[k] * sc[k]; svv += sq; stq += stbb[k] * sc[k]; } }
          }
        }
        if (!ok) break;
        candles[b] = { openTime: T0 + st * M1, open: po[st], high: hh, low: ll, close: pc[end], volume: vv };
        if (b >= 36) {
          const rg = Math.max(hh - ll, 1e-9), sh0 = Math.min(1, Math.max(0, (pc[end] - ll) / rg));
          pB += vv * sh0; pS += vv * (1 - sh0); ptB += tq; ptS += (vv - tq);
          if (hasSpot) { const srg = Math.max(shh - sll, 1e-9), ssh = Math.min(1, Math.max(0, (sc[end] - sll) / srg)); sB += svv * ssh; sS += svv * (1 - ssh); stB += stq; stS += (svv - stq); sTotV += svv; }
        }
      }
      if (!ok) continue;
      let fPtr = 0; while (fPtr < fund.length && fund[fPtr][0] <= closeTs) fPtr++;
      if (fPtr < 2) continue;
      const fr = fund[fPtr - 1][1], prevFr = fund[fPtr - 2][1], iv = (fund[fPtr - 1][0] - fund[fPtr - 2][0]) / HOUR;
      const validSpot = hasSpot && sTotV > 0 && sc[m] > 0;
      const pProxy = (pB + pS) > 0 ? ((pB - pS) / (pB + pS)) * 100 : 0;
      const pTaker = (ptB + ptS) > 0 ? ((ptB - ptS) / (ptB + ptS)) * 100 : 0;
      const pBlend = 0.7 * pTaker + 0.3 * pProxy;
      const sBlend = validSpot ? (0.7 * ((stB + stS) > 0 ? ((stB - stS) / (stB + stS)) * 100 : 0) + 0.3 * ((sB + sS) > 0 ? ((sB - sS) / (sB + sS)) * 100 : 0)) : pBlend * 0.72;
      const basisPct = validSpot ? ((pc[m] - sc[m]) / sc[m]) * 100 : 0;
      const oiN = getH(oi1h, m, 0), oi1 = getH(oi1h, m, 1), oi4 = getH(oi1h, m, 4), oi24 = getH(oi1h, m, 24);
      const oiChg = (oiN > 0 && oi4 > 0) ? ((oiN - oi4) / oi4) * 100 : 0;
      const topLS = getH(whale1h, m, 0), retLS = getH(retail1h, m, 0);
      const chg24 = ((pc[m] - pc[m - 1440]) / pc[m - 1440]) * 100;
      const chg4 = pc[m - 240] > 0 ? ((pc[m] - pc[m - 240]) / pc[m - 240]) * 100 : 0;
      const chg1 = pc[m - 60] > 0 ? ((pc[m] - pc[m - 60]) / pc[m - 60]) * 100 : 0;
      const chg15 = pc[m - 15] > 0 ? ((pc[m] - pc[m - 15]) / pc[m - 15]) * 100 : 0;
      const ev = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: pc[m], change24hPct: chg24, quoteVolume24h: qv24,
        candles, fundingRate: fr, fundingVelocity: fr - prevFr,
        nextFundingTimeMs: fund[fPtr - 1][0] + Math.round(Math.max(1, iv)) * HOUR,
        oiUsd: oiN > 0 ? oiN : 0, oiChangePct: oiChg, oiDivergenceBearish: false,
        perpSpotBasisPct: basisPct, topTraderLongShortRatio: Number.isFinite(topLS) && topLS > 0 ? topLS : 1.0,
        retailLongRatioPct: Number.isFinite(retLS) && retLS > 0 ? (retLS / (1 + retLS)) * 100 : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50),
        liqFlushDetected: chg24 <= -14 && oiChg <= -8, hasOnChainData: false,
        btcRelativeStrengthPct: chg24 - getBtc(closeTs), pumpAgeLegs: chg24 > 60 ? 3 : chg24 > 25 ? 2 : 1,
        evaluatedAtMs: closeTs, perpCvdSlope: pBlend, spotCvdSlope: sBlend,
      });
      const ep = po[eIdx], side = ev.tradePlan.direction === 'LONG' ? 1 : -1;
      if (!(ev.tradePlan.entryZone > 0) || !fund.length || fund[0][0] > tr.t || fund[fund.length - 1][0] < tr.t + 1440 * M1) continue;
      const oArr = new Float32Array(1441), hArr = new Float32Array(1441), lArr = new Float32Array(1441), cArr = new Float32Array(1441), cfArr = new Float32Array(1441), frArr = new Float32Array(25), dOiArr = new Float32Array(25);
      let fp = fund.findIndex(([ft]) => ft >= tr.t); if (fp < 0) fp = fund.length;
      let cumFLong = 0, lastFr = fr, barOk = true;
      for (let i = 0; i <= 1440; i++) {
        const k = eIdx + i;
        if (!(po[k] > 0 && ph[k] >= pl[k] && pl[k] > 0 && pc[k] > 0)) { barOk = false; break; }
        oArr[i] = po[k]; hArr[i] = ph[k]; lArr[i] = pl[k]; cArr[i] = pc[k];
        const bt = T0 + k * M1;
        while (fp < fund.length && fund[fp][0] <= bt) {
          const [ft, fr2] = fund[fp]; const mk = Number(mkMap[String(ft)]); const sm = mk > 0 ? mk : pc[Math.round((ft - T0) / M1)];
          if (sm > 0) cumFLong += (-1) * (sm / ep) * fr2 * 100;
          lastFr = fr2; fp++;
        }
        cfArr[i] = cumFLong;
        if (i % 60 === 0) {
          const hh = i / 60; frArr[hh] = lastFr * 10000;
          const oNow = getH(oi1h, m + i, 0), oPrev = getH(oi1h, m + i, 4);
          dOiArr[hh] = (oNow > 0 && oPrev > 0) ? ((oNow - oPrev) / oPrev) * 100 : NaN;
        }
      }
      if (!barOk) continue;
      const p0 = ev.tradePlan;
      const slR = (p0.stopLoss - p0.entryZone) / p0.entryZone, t1R = (p0.tp1 - p0.entryZone) / p0.entryZone, t2R = (p0.tp2 - p0.entryZone) / p0.entryZone;
      const norm8h = (iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr;
      episodes.push({
        sym, hasRealSpot: validSpot, state: ev.state.code, dir: p0.direction, side, score: ev.convictionScore,
        entryTs: tr.t, entryHr: Math.floor((tr.t - T0) / HOUR), ep,
        rawSl: ep * (1 + slR), tp1: ep * (1 + t1R), tp2: ep * (1 + t2R), slDistPct: Math.abs(slR) * 100,
        sm: ev.metrics, oArr, hArr, lArr, cArr, cfArr, frArr, dOiArr,
        richFeat: {
          chg15: r3(chg15), chg1: r3(chg1), chg4: r3(chg4), chg24: r3(chg24),
          btcRel4: null, btcRel24: r3(chg24 - getBtc(closeTs)),
          volSp15: qv24 > 0 ? r3(qv15 / (qv24 / 96)) : 1, volSp1h: qv24 > 0 ? r3(qv1h / (qv24 / 24)) : 1,
          qv1m: Math.round(pbv[m] * pc[m]), qv24M: r2(qv24 / 1e6),
          norm8hBps: r2(norm8h * 10000), frVelBps: r2((fr - prevFr) * 10000),
          oiChg1: (oiN > 0 && oi1 > 0) ? r2(((oiN - oi1) / oi1) * 100) : null,
          oiChg4: r2(oiChg), oiChg24: (oiN > 0 && oi24 > 0) ? r2(((oiN - oi24) / oi24) * 100) : null,
          whaleLS: Number.isFinite(topLS) ? r3(topLS) : null, retailLS: Number.isFinite(retLS) ? r3(retLS) : null,
          perpTakerCvd: r2(pTaker), perpCandleCvd: r2(pProxy),
          zScore: ev.metrics.zScore, rsi14: ev.metrics.rsi14, atrPct: ev.metrics.volRegime.atrPct,
          bbWidth: ev.metrics.volRegime.bbWidthPct, basisPct: r3(basisPct),
        },
      });
    }
  }
  const flSeries = new Float32Array(MAX_H).fill(33.3), brSeries = new Float32Array(MAX_H).fill(36.5);
  for (let hr = 24; hr < MAX_H; hr++) if (bTot[hr] >= 10) { flSeries[hr] = (bFl[hr] / bTot[hr]) * 100; brSeries[hr] = (bGr[hr] / bTot[hr]) * 100; }
  episodes.sort((a, b) => a.entryTs - b.entryTs);
  return { episodes, flSeries, brSeries, T0, daysSpan: 30 };
}

// ---------- Exact 1m simulation of one episode under a Wallet A ML arm ----------
function simOneArm(epObj, cfg, flSeries, brSeries, mlBrain, feeRt, slOver) {
  const maxMin = cfg.maxHoldH * 60;
  const side = epObj.side, isL = side === 1, ep = epObj.ep;
  const initSlRaw = epObj.rawSl;
  let sl = initSlRaw;
  let slCapped = false;
  if (cfg.capSl && Math.abs((ep - sl) / ep) > WALLET_A_SL_CAP_FRAC) {
    sl = isL ? ep * (1 - WALLET_A_SL_CAP_FRAC) : ep * (1 + WALLET_A_SL_CAP_FRAC);
    slCapped = true;
  }
  const initSl = sl;
  let tp1Filled = false, exitIdx = maxMin, exitPx = epObj.oArr[maxMin], reason = 'TIME';
  let mfe = 0, mae = 0;

  const trade = {
    direction: epObj.dir, state: epObj.state, exchange: 'BINANCE', entryPrice: ep,
    stopLoss: sl, initialStopLoss: initSl, rawStopLoss: initSlRaw, slCapped, tp1Filled: false,
    convictionScore: epObj.score, entryTime: new Date(epObj.entryTs).toISOString(),
    snapshotMetrics: epObj.sm, mfePct: 0, maePct: 0,
  };

  for (let i = 0; i < maxMin; i++) {
    const o = epObj.oArr[i], h = epObj.hArr[i], l = epObj.lArr[i], c = epObj.cArr[i];
    const hiR = (side * ((isL ? h : l) - ep) / ep) * 100;
    const loR = (side * ((isL ? l : h) - ep) / ep) * 100;
    if (hiR > mfe) mfe = hiR; if (loR < mae) mae = loR;

    // 1. SL before TP intrabar wick check
    if ((isL && l <= sl) || (!isL && h >= sl)) {
      exitPx = isL ? Math.min(o, sl) * (1 - slOver) : Math.max(o, sl) * (1 + slOver);
      exitIdx = i + 1; reason = tp1Filled ? 'BE_STOP' : (slCapped ? 'SL_CAP_15' : 'HARD_SL'); break;
    }
    if ((isL && h >= epObj.tp2) || (!isL && l <= epObj.tp2)) {
      exitPx = epObj.tp2; exitIdx = i + 1; reason = 'TP2_HIT'; break;
    }
    if (cfg.useTp1Be && !tp1Filled && ((isL && h >= epObj.tp1) || (!isL && l <= epObj.tp1))) {
      tp1Filled = true; trade.tp1Filled = true; sl = ep; trade.stopLoss = ep;
    }

    // 2. Causal ML monitor evaluated at bar i close -> fills at bar i+1 open! (zero peeking!)
    if (!tp1Filled && cfg.mlMode && i >= 59 && i < maxMin - 1 && (i % 5 === 4 || i === 59)) {
      trade.mfePct = mfe; trade.maePct = mae;
      const curHr = Math.min(flSeries.length - 1, epObj.entryHr + Math.floor(i / 60));
      const hh = Math.min(24, Math.floor(i / 60));
      const frBps = epObj.frArr[hh];
      const dOi4 = epObj.dOiArr[hh];
      const liveCtx = { price: c, frBps, dOi4Pct: Number.isFinite(dOi4) ? dOi4 : null, flPct: flSeries[curHr], brPct: brSeries[curHr] };
      if (cfg.mlMode === 'FULL') {
        const res = evaluateWalletAMlMonitor(trade, liveCtx, { monModel: MON_V2, mlBrain, nowMs: epObj.entryTs + (i + 1) * M1, maxHoldMs: cfg.maxHoldH * HOUR });
        if (res.shouldClose) { exitPx = epObj.oArr[i + 1]; exitIdx = i + 1; reason = res.exitReason; break; }
      } else if (cfg.mlMode === 'MONV2') {
        const curR = (side * (c - ep) / ep) * 100;
        const slDistPct = Math.abs((ep - initSl) / ep) * 100;
        const slLeftPct = isL ? ((c - sl) / ep) * 100 : ((sl - c) / ep) * 100;
        const mon = scoreScaleFreeMonV2(MON_V2, { slDistPct, fracTime: clamp((i + 1) / maxMin, 0, 1.5), slLeftPct, curR, mfe, flNow: liveCtx.flPct, brNow: liveCtx.brPct });
        if (mon.available && mon.prob >= mon.threshold) { exitPx = epObj.oArr[i + 1]; exitIdx = i + 1; reason = 'ML_MON_V2_CUT'; break; }
      } else if (cfg.mlMode === 'M5') {
        const ageH = (i + 1) / 60, curR = (side * (c - ep) / ep) * 100;
        const frFlip = isL ? frBps >= 2 : frBps <= -2;
        const oiDump = Number.isFinite(dOi4) && dOi4 <= -10;
        if (ageH >= 4 && curR < -5 && (frFlip || oiDump)) { exitPx = epObj.oArr[i + 1]; exitIdx = i + 1; reason = 'ML_M5_FLIP_CUT'; break; }
      }
    }
  }
  const bEx = tp1Filled ? 0.5 * epObj.tp1 + 0.5 * exitPx : exitPx;
  const gross = (side * (bEx - ep) / ep) * 100;
  const fee = ((feeRt / 2) + (feeRt / 2) * (bEx / ep)) * 100;
  const fund = side * epObj.cfArr[exitIdx];
  return { exitTs: epObj.entryTs + exitIdx * M1, exitIdx, reason, dir: gross - fee, fund, tot: gross - fee + fund, mfe: r2(mfe), mae: r2(mae) };
}

const ARMS = [
  { id: 'W0_BLIND_8H', maxHoldH: 8, useTp1Be: true, capSl: false, mlMode: null, brainFee: null, gatePredR: null },
  { id: 'W1_LIVE_ML_8H', maxHoldH: 8, useTp1Be: true, capSl: true, mlMode: 'FULL', brainFee: 'P12', gatePredR: null },
  { id: 'W2_LIVE_ML_24H_NOBE', maxHoldH: 24, useTp1Be: false, capSl: true, mlMode: 'FULL', brainFee: 'P12', gatePredR: null },
  { id: 'W3_SLCAP15_ONLY', maxHoldH: 8, useTp1Be: true, capSl: true, mlMode: null, brainFee: null, gatePredR: null },
  { id: 'W4_MONV2_ONLY', maxHoldH: 8, useTp1Be: true, capSl: false, mlMode: 'MONV2', brainFee: null, gatePredR: null },
  { id: 'W5_M5_FLIP_ONLY', maxHoldH: 8, useTp1Be: true, capSl: false, mlMode: 'M5', brainFee: null, gatePredR: null },
  { id: 'W6_BRAIN_R40_ABORT', maxHoldH: 8, useTp1Be: true, capSl: true, mlMode: 'FULL', brainFee: 'R40', gatePredR: null },
  { id: 'W7_BLIND_24H_NOBE', maxHoldH: 24, useTp1Be: false, capSl: false, mlMode: null, brainFee: null, gatePredR: null },
  { id: 'W8_ML_12H_NOBE', maxHoldH: 12, useTp1Be: false, capSl: true, mlMode: 'FULL', brainFee: 'R40', gatePredR: null },
  { id: 'W9_GATE_R40_M05', maxHoldH: 12, useTp1Be: false, capSl: true, mlMode: 'FULL', brainFee: 'R40', gatePredR: -0.5 },
];

function runSuite(tag, ds) {
  const { episodes, flSeries, brSeries, daysSpan } = ds;
  const featPath = `${DIR}/r25_cycle1_features_${tag}.jsonl`;
  const featFd = fs.openSync(featPath, 'w');

  // First simulate W0_BLIND_8H for paired counterfactuals
  const blindRes = episodes.map((ep) => ({
    p12: simOneArm(ep, ARMS[0], flSeries, brSeries, null, 0.0012, 0),
    p40: simOneArm(ep, ARMS[0], flSeries, brSeries, null, 0.0040, 0.02),
  }));

  const pfSim = (list, field, slot = 0.03) => {
    const f = [...list].sort((a, b) => a.t - b.t);
    let eq = 1000, peak = 1000, dd = 0, kill = false, n = 0; const open = []; const byM = {};
    for (const tr of f) {
      open.sort((a, b) => a.exitTs - b.exitTs);
      while (open.length && open[0].exitTs <= tr.t) {
        const c = open.shift(); const pnl = (1000 * slot) * (c[field] / 100); eq += pnl;
        const ym = new Date(c.exitTs).toISOString().slice(0, 7); byM[ym] = (byM[ym] || 0) + pnl;
        if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
      }
      if (kill || open.length >= 18 || open.some((p) => p.sym === tr.sym)) continue;
      open.push(tr); n++;
    }
    while (open.length) {
      const c = open.shift(); const pnl = (1000 * slot) * (c[field] / 100); eq += pnl;
      const ym = new Date(c.exitTs).toISOString().slice(0, 7); byM[ym] = (byM[ym] || 0) + pnl;
      if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
    }
    const mv = Object.values(byM); return { n, eq: r2(eq), dd: r2(dd), kill, posMo: `${mv.filter((v) => v > 0).length}/${mv.length}` };
  };

  const results = {};
  for (const cfg of ARMS) {
    const trades = [], closedForBrain = [], pairedByRsn = {}, predRows = [];
    for (let idx = 0; idx < episodes.length; idx++) {
      const ep = episodes[idx];
      let brain = null;
      if (cfg.brainFee && closedForBrain.length >= 25 && (idx % 20 === 0 || closedForBrain.length < 60)) {
        brain = fitOnlineWalletABrain(closedForBrain, { nowMs: ep.entryTs });
        cfg._lastBrain = brain;
      } else if (cfg.brainFee) brain = cfg._lastBrain || null;

      if (cfg.gatePredR !== null && brain?.ready && brain.trainedOn >= 40) {
        const xv = buildFeatFromTrade({ direction: ep.dir, state: ep.state, entryPrice: ep.ep, rawStopLoss: ep.rawSl, convictionScore: ep.score, snapshotMetrics: ep.sm });
        const pr = dot(brain.ridgeWeights, xv);
        if (pr < cfg.gatePredR) continue;
      }

      const r12 = simOneArm(ep, cfg, flSeries, brSeries, brain, 0.0012, 0);
      const r20 = simOneArm(ep, cfg, flSeries, brSeries, brain, 0.0020, 0.005);
      const r40 = simOneArm(ep, cfg, flSeries, brSeries, brain, 0.0040, 0.02);

      let predR = null;
      if (brain?.ready && cfg.id === 'W6_BRAIN_R40_ABORT') {
        const xv = buildFeatFromTrade({ direction: ep.dir, state: ep.state, entryPrice: ep.ep, rawStopLoss: ep.rawSl, convictionScore: ep.score, snapshotMetrics: ep.sm });
        predR = dot(brain.ridgeWeights, xv); predRows.push({ predR, r40: r40.tot });
      }

      const rec = { sym: ep.sym, state: ep.state, dir: ep.dir, hasRealSpot: ep.hasRealSpot, t: ep.entryTs, exitTs: r40.exitTs, rsn: r40.reason, p12: r3(r12.tot), p20: r3(r20.tot), p40: r3(r40.tot), d40: r3(r40.dir), f40: r3(r40.fund), saved40: r3(r40.tot - blindRes[idx].p40.tot), saved12: r3(r12.tot - blindRes[idx].p12.tot) };
      trades.push(rec);
      if (cfg.id !== 'W0_BLIND_8H' && r40.reason !== blindRes[idx].p40.reason) {
        (pairedByRsn[r40.reason] ||= []).push(r40.tot - blindRes[idx].p40.tot);
      }
      if (cfg.brainFee) {
        closedForBrain.push({ direction: ep.dir, state: ep.state, exchange: 'BINANCE', entryPrice: ep.ep, rawStopLoss: ep.rawSl, convictionScore: ep.score, snapshotMetrics: ep.sm, exitTime: new Date(r40.exitTs).toISOString(), netPnlPct: cfg.brainFee === 'P12' ? r12.tot : r40.tot });
      }
      if (cfg.id === 'W0_BLIND_8H') {
        // Save compact feature row for Cycle 2 & 3!
        const w24 = simOneArm(ep, ARMS[7], flSeries, brSeries, null, 0.0040, 0.02);
        const curHr = Math.min(flSeries.length - 1, ep.entryHr);
        fs.writeSync(featFd, JSON.stringify({ sym: ep.sym, state: ep.state, dir: ep.dir, side: ep.side, hasRealSpot: ep.hasRealSpot, score: ep.score, t: ep.entryTs, exit8: r40.exitTs, exit24: w24.exitTs, p12_8: r3(r12.tot), p40_8: r3(r40.tot), d40_8: r3(r40.dir), f40_8: r3(r40.fund), rsn8: r40.reason, p40_24: r3(w24.tot), d40_24: r3(w24.dir), f40_24: r3(w24.fund), mfe24: w24.mfe, mae24: w24.mae, slDistPct: r2(ep.slDistPct), flPct: r2(flSeries[curHr]), brPct: r2(brSeries[curHr]), ...ep.richFeat }) + '\n');
      }
    }
    cfg._lastBrain = null;
    const dm = new Map(), cm = new Map();
    for (const x of trades) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.p40; b[1]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x.p40); }
    const w40 = trades.filter((x) => x.p40 > 0), l40 = trades.filter((x) => x.p40 <= 0);
    const savedSumm = {};
    for (const [k, arr] of Object.entries(pairedByRsn)) savedSumm[k] = { n: arr.length, avgSaved40: r3(mean(arr)), totSaved40: r2(arr.reduce((a, b) => a + b, 0)) };
    let calQ = null;
    if (predRows.length >= 100) {
      predRows.sort((a, b) => a.predR - b.predR);
      const q = Math.floor(predRows.length / 4);
      calQ = [0, 1, 2, 3].map((i) => { const s = predRows.slice(i * q, i === 3 ? predRows.length : (i + 1) * q); return { q: i + 1, n: s.length, meanPred: r3(mean(s.map((x) => x.predR))), meanRealR40: r3(mean(s.map((x) => x.r40))) }; });
    }
    results[cfg.id] = {
      n: trades.length, per2d: r2((trades.length / daysSpan) * 2),
      p12: { wr: r2((trades.filter((x) => x.p12 > 0).length / trades.length) * 100), avg: r3(mean(trades.map((x) => x.p12))), pf3: pfSim(trades, 'p12', 0.03) },
      m20: { wr: r2((trades.filter((x) => x.p20 > 0).length / trades.length) * 100), avg: r3(mean(trades.map((x) => x.p20))), pf3: pfSim(trades, 'p20', 0.03) },
      r40: { wr: r2((w40.length / trades.length) * 100), pf: r2(l40.length ? w40.reduce((s, x) => s + x.p40, 0) / Math.abs(l40.reduce((s, x) => s + x.p40, 0)) : Infinity), avg: r3(mean(trades.map((x) => x.p40))), dir: r3(mean(trades.map((x) => x.d40))), fund: r3(mean(trades.map((x) => x.f40))), dayT: r2(tOf([...dm.values()].map(([s, c]) => s / c))), pf3: pfSim(trades, 'p40', 0.03) },
      pairedDeltaVsBlind: { avgSaved40: r3(mean(trades.map((x) => x.saved40))), totSaved40: r2(trades.reduce((s, x) => s + x.saved40, 0)), avgSaved12: r3(mean(trades.map((x) => x.saved12))), byReason: savedSumm },
      longR40: r3(mean(trades.filter((x) => x.dir === 'LONG').map((x) => x.p40))),
      shortR40: r3(mean(trades.filter((x) => x.dir === 'SHORT').map((x) => x.p40))),
      brainQuartiles: calQ,
    };
  }
  fs.closeSync(featFd);
  return results;
}

const ds15 = load15mDataset();
const res15 = runSuite('15m', ds15);
// Free large 15m buffers before loading 30d
ds15.episodes.length = 0;

const ds30 = load30dDataset();
const res30 = runSuite('30d', ds30);

const out = {
  lab: 'long_trigger_lab_r25_wallet_a_ml_1m_cycle1',
  elapsedSec: r2((Date.now() - tStart) / 1000),
  trialLedgerUpdate: { previousGlobal: 714, newVariants: 9, conservativeGlobal: 723, previousLong: 583, newLong: 592 },
  monV2TrainedOn: MON_V2.trainedOn,
  note: 'Online Ridge+Logit brain updates strictly causally (exitTime <= entryTs). pf3 uses exit-time equity ($1000, $30/slot, max 18, 15% kill).',
  vault15m: res15,
  blind30d_realSpot: res30,
};
fs.writeFileSync(`${DIR}/r25_cycle1_wallet_a_ml_ablation.json`, JSON.stringify(out, null, 2) + '\n');

const show = (lbl, obj) => {
  console.log(`\n=== ${lbl} ===`);
  for (const [k, v] of Object.entries(obj)) {
    console.log(`${k.padEnd(20)} | n=${String(v.n).padStart(4)} (${v.per2d}/2d) | P12: WR=${v.p12.wr}% ${v.p12.avg}% $${v.p12.pf3.eq} | R40: WR=${v.r40.wr}% PF=${v.r40.pf} ${v.r40.avg}% t=${v.r40.dayT} $${v.r40.pf3.eq}(k=${v.r40.pf3.kill}) | dBlind=${v.pairedDeltaVsBlind.avgSaved40}% (tot=${v.pairedDeltaVsBlind.totSaved40}%) | L=${v.longR40}% S=${v.shortR40}%`);
    if (Object.keys(v.pairedDeltaVsBlind.byReason).length) console.log(`   cuts:`, JSON.stringify(v.pairedDeltaVsBlind.byReason));
    if (v.brainQuartiles) console.log(`   W6 R40-brain quartiles:`, JSON.stringify(v.brainQuartiles));
  }
};
show('15M VAULT (2025-07..2026-09, 178c, 3990 A0)', res15);
show('BLIND 30D REAL-SPOT (2026-11-26..12-26, 329c, 813 L1)', res30);
