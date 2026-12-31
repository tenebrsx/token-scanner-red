/**
 * 01_r24_native_control_a_15m.mjs — R24 Cycle 1:
 *   IMPORTS THE ACTUAL, UNMODIFIED `evaluateToken()` FROM `src/engine/stateMachine.js` (read-only!)
 *   AND RUNS IT MINUTE-BY-MINUTE (exact 1m bars + rolling 48×15m candles!) ACROSS:
 *     - 178 non-equity coins, 15 full months (`2025-07-01 .. 2026-09-27`, 93.5M 1m bars!)
 *     - Uses REAL cached `oi1h`, `whale1h`, `retail1h` (strictly causal `h:55`),
 *       closed `BTCUSDT klines15m` RS, real `fundingVelocity`, dynamic 1/2/4/8h funding!
 *     - Exact Control A 4 states (`paperLogger.js:18-23`):
 *       `STRONG_LONG`, `CAPITULATION_FLIP`, `STRONG_SHORT`, `FLIP_SHORT`
 *     - Exact Control A live exit (`TP1=1.5*ATR` 50% scale+BE, `TP2=3.2*ATR`, `SL=1.1..2.8*ATR`, `8h` maxHold, `0` CD!)
 *
 *   Reports BOTH fee models side-by-side:
 *     - `PAPER_12BP` (exact `paperLogger.js` 0.12% RT, 0% SL slip — leaderboard parity!)
 *     - `REAL_40BP_SL2` (0.40% RT + 2.0% SL overshoot + real funding!)
 *
 *   AND tests 4 surgical native-engine upgrades side-by-side (zero edits to `src/`!):
 *     - `A0_NATIVE_CTRL_A`   : exact unmodified live `evaluateToken()` + `8h` TP1/BE/TP2/SL (`+0` control!)
 *     - `A1_NATIVE_WIDE_12H` : exact `A0` entries, `12h` hold + `15%` SL cap (`NO` tight ATR wick choke!)
 *     - `A2_NATIVE_TAKER_CVD`: exact `evaluateToken()` fed REAL `1m takerBuyBaseVol` CVD instead of candle proxy!
 *     - `A3_NATIVE_SQZ_SHIELD`: exact `A0` entries + veto Shorts when `prevNorm8h < -5bp` & exit at `ft+1m` if `<= -20bp`!
 *
 * Usage: nice -n 15 node --max-old-space-size=448 01_r24_native_control_a_15m.mjs [--max-coins=N] [--out=path]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import { M1, M15, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const args = process.argv.slice(2);
const maxCoinsArg = args.find((a) => a.startsWith('--max-coins='));
const MAX_COINS = maxCoinsArg ? Number(maxCoinsArg.split('=')[1]) : Infinity;
const outArg = args.find((a) => a.startsWith('--out='));
const OUT = outArg ? outArg.split('=')[1] : 'research/vanilla_timing_lab/long_trigger_lab_r24_native_engine_18m/r24_cycle1_native_ctrl_a_15m.json';
const TRADE_DUMP = OUT.replace(/\.json$/, '_trades.jsonl');

const C = path.join(os.homedir(), 'token_scanner_cache');
const T0 = Date.UTC(2025, 6, 1), T_END = Date.UTC(2026, 8, 28);
const MAX_M = Math.round((T_END - T0) / M1), MAX_H = Math.ceil(MAX_M / 60) + 2;
const ENTRY_STATES = new Set(['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT']);

const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const METRICS_DIRS = ['token_scanner_2025_h2/metrics_h2_2025', 'token_scanner_2026_h1/metrics_h1', 'token_scanner_90d_oos/metrics90d'];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];

// BTCUSDT closed 15m loaded separately (never through isExcludedLongSym!)
const btcK15Len = Math.ceil(MAX_M / 15) + 200;
const btcClose15 = new Float64Array(btcK15Len).fill(NaN);
for (const sub of ['token_scanner_2025_h2', 'token_scanner_2026_h1', 'token_scanner_90d_oos']) {
  const p = path.join(C, sub, 'klines15m/BTCUSDT.json'); if (!fs.existsSync(p)) continue;
  for (const r of JSON.parse(fs.readFileSync(p, 'utf8'))) {
    if (r[0] >= CUTOFF_MS || !(r[4] > 0)) continue;
    const ki = Math.round((r[0] - T0) / M15); if (ki >= 0 && ki < btcK15Len) btcClose15[ki] = r[4];
  }
}
const getBtcChg24Pct = (m) => {
  const ki = Math.floor((m + 1) / 15) - 1; if (ki < 96 || ki >= btcK15Len) return 0;
  const cn = btcClose15[ki], cp = btcClose15[ki - 96]; return (cn > 0 && cp > 0) ? ((cn - cp) / cp) * 100 : 0;
};

const coinSet = new Set();
for (const cd of CHUNK_DIRS) if (fs.existsSync(cd.dir)) for (const f of fs.readdirSync(cd.dir)) { const s = f.replace(/\.json(\.gz)?$/, ''); if (!isExcludedLongSym(s)) coinSet.add(s); }
const allSyms = [...coinSet].sort().slice(0, MAX_COINS);

function loadCoin(sym) {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  const bv = new Float64Array(MAX_M).fill(NaN), tbb = new Float64Array(MAX_M).fill(NaN);
  let minIdx = MAX_M, maxIdx = 0, rows = 0;
  for (const cd of CHUNK_DIRS) {
    const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue;
    const buf = fs.readFileSync(p); const arr = JSON.parse(cd.gz ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8'));
    for (let i = 0; i < arr.length; i++) {
      const r = arr[i]; if (r[0] >= CUTOFF_MS) continue;
      const idx = Math.round((r[0] - T0) / M1);
      if (idx < 0 || idx >= MAX_M || !(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
      o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; bv[idx] = r[5]; tbb[idx] = Math.min(r[6], r[5]);
      if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx; rows++;
    }
  }
  const oi1h = new Float64Array(MAX_H).fill(NaN), whale1h = new Float64Array(MAX_H).fill(NaN), retail1h = new Float64Array(MAX_H).fill(NaN);
  for (const md of METRICS_DIRS) {
    const p = path.join(C, md, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const mp = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (mp.oi1h) for (const [ts, v] of Object.entries(mp.oi1h)) { const hi = Math.round((+ts - T0) / HOUR); if (hi >= 0 && hi < MAX_H && +v > 0) oi1h[hi] = +v; }
    if (mp.whale1h) for (const [ts, v] of Object.entries(mp.whale1h)) { const hi = Math.round((+ts - T0) / HOUR); if (hi >= 0 && hi < MAX_H && +v > 0) whale1h[hi] = +v; }
    if (mp.retail1h) for (const [ts, v] of Object.entries(mp.retail1h)) { const hi = Math.round((+ts - T0) / HOUR); if (hi >= 0 && hi < MAX_H && +v > 0) retail1h[hi] = +v; }
  }
  const fMap = new Map(), bad = new Set();
  for (const fd of FUND_DIRS) {
    const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(raw)) continue;
    for (const e of raw) {
      const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate;
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
    }
  }
  for (const bk of bad) fMap.delete(bk);
  return { o, h, l, c, bv, tbb, oi1h, whale1h, retail1h, minIdx, maxIdx, rows, fund: [...fMap.entries()].sort((a, b) => a[0] - b[0]) };
}

const getH = (arr, m, backH = 0) => {
  const execTs = T0 + (m + 1) * M1;
  const hTs = Math.floor((execTs - 55 * M1) / HOUR) * HOUR - backH * HOUR;
  const hi = Math.round((hTs - T0) / HOUR);
  return (hi >= 0 && hi < MAX_H && Number.isFinite(arr[hi])) ? arr[hi] : NaN;
};

// Build 48 rolling 15m candles ending at minute m (strictly causal <= m)
function buildCandles(d, m) {
  const out = new Array(48);
  let buyV = 0, sellV = 0, tbBuy = 0, tbSell = 0;
  for (let b = 0; b < 48; b++) {
    const end = m - (47 - b) * 15, st = end - 14;
    if (!(d.o[st] > 0 && d.c[end] > 0)) return null;
    let hh = -Infinity, ll = Infinity, vv = 0, tq = 0;
    for (let k = st; k <= end; k++) {
      if (!(d.h[k] > 0 && d.l[k] > 0)) return null;
      if (d.h[k] > hh) hh = d.h[k]; if (d.l[k] < ll) ll = d.l[k];
      if (d.bv[k] > 0) { const q = d.bv[k] * d.c[k]; vv += q; tq += d.tbb[k] * d.c[k]; }
    }
    const cl = d.c[end];
    out[b] = { openTime: T0 + st * M1, open: d.o[st], high: hh, low: ll, close: cl, volume: vv };
    if (b >= 36) {
      const rg = Math.max(hh - ll, 1e-9), sh = Math.min(1, Math.max(0, (cl - ll) / rg));
      buyV += vv * sh; sellV += vv * (1 - sh);
      tbBuy += tq; tbSell += (vv - tq);
    }
  }
  const perpCvdProxy = (buyV + sellV) > 0 ? ((buyV - sellV) / (buyV + sellV)) * 100 : 0;
  const perpCvdTaker = (tbBuy + tbSell) > 0 ? ((tbBuy - tbSell) / (tbBuy + tbSell)) * 100 : 0;
  return { candles: out, perpCvdProxy, perpCvdTaker };
}

function simNative(d, eIdx, dir, plan, mode, feeRt = 0.0012, slOver = 0, dynFundExit = null) {
  const maxHold = mode === 'WIDE_12H' ? 720 : 480;
  if (eIdx < 0 || eIdx + maxHold >= MAX_M) return null;
  const ep = d.o[eIdx]; if (!(ep > 0 && d.bv[eIdx] > 0)) return null;
  const side = dir === 'LONG' ? 1 : -1;
  const entryTs = T0 + eIdx * M1;
  let slPx, tp1Px = null, tp2Px = null, tp1Hit = false, tp1Fill = null;
  if (mode === 'WIDE_12H') {
    slPx = side === 1 ? ep * 0.85 : ep * 1.15;
  } else {
    // Re-anchor native plan ratios to actual next-1m open fill (zero stale-price fill!)
    const slR = plan.entryZone > 0 ? (plan.stopLoss - plan.entryZone) / plan.entryZone : -0.03 * side;
    const t1R = plan.entryZone > 0 ? (plan.tp1 - plan.entryZone) / plan.entryZone : 0.025 * side;
    const t2R = plan.entryZone > 0 ? (plan.tp2 - plan.entryZone) / plan.entryZone : 0.05 * side;
    slPx = ep * (1 + Math.max(-0.15, Math.min(0.15, slR)));
    tp1Px = ep * (1 + t1R); tp2Px = ep * (1 + t2R);
  }
  let exIdx = eIdx + maxHold, exPx = d.o[exIdx], reason = 'TIME';
  if (!(exPx > 0)) return null;
  let fLo = 0, fHi = d.fund.length - 1, fp = d.fund.length;
  while (fLo <= fHi) { const mid = (fLo + fHi) >> 1; if (d.fund[mid][0] >= entryTs) { fp = mid; fHi = mid - 1; } else fLo = mid + 1; }
  let cumF = 0, fundExit = false;
  for (let i = 0; i < maxHold; i++) {
    const k = eIdx + i; const op = d.o[k], lo = d.l[k], hi = d.h[k];
    if (!(op > 0 && lo > 0 && hi >= lo)) return null;
    const barTs = T0 + k * M1;
    while (fp < d.fund.length && d.fund[fp][0] <= barTs) {
      const [ft, fr] = d.fund[fp];
      if (ft >= entryTs) {
        const fi = Math.round((ft - T0) / M1); if (!(d.c[fi] > 0)) return null;
        cumF += (-side) * (d.c[fi] / ep) * fr * 100;
        if (dynFundExit !== null && side === -1 && fp >= 1 && i < maxHold - 1) {
          const iv = (ft - d.fund[fp - 1][0]) / HOUR;
          const n8 = (iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr;
          if (n8 <= dynFundExit) { exIdx = k + 1; exPx = d.o[exIdx]; reason = 'FUND_EXIT'; fundExit = true; fp++; break; }
        }
      }
      fp++;
    }
    if (fundExit) break;
    // SL-before-TP exact intrabar wick check!
    if ((side === 1 && lo <= slPx) || (side === -1 && hi >= slPx)) {
      exPx = side === 1 ? Math.min(op, slPx) * (1 - slOver) : Math.max(op, slPx) * (1 + slOver);
      exIdx = k + 1; reason = tp1Hit ? 'BE' : 'SL'; break;
    }
    if (tp2Px !== null && ((side === 1 && hi >= tp2Px) || (side === -1 && lo <= tp2Px))) {
      exPx = tp2Px; exIdx = k + 1; reason = 'TP2'; break;
    }
    if (tp1Px !== null && !tp1Hit && ((side === 1 && hi >= tp1Px) || (side === -1 && lo <= tp1Px))) {
      tp1Hit = true; tp1Fill = tp1Px; slPx = ep;
    }
  }
  const exitTs = T0 + exIdx * M1;
  if (!d.fund.length || d.fund[0][0] > entryTs || d.fund[d.fund.length - 1][0] < exitTs) return null;
  while (fp < d.fund.length && d.fund[fp][0] < exitTs) {
    const [ft, fr] = d.fund[fp]; if (ft >= entryTs) { const fi = Math.round((ft - T0) / M1); if (!(d.c[fi] > 0)) return null; cumF += (-side) * (d.c[fi] / ep) * fr * 100; }
    fp++;
  }
  const bEx = tp1Hit ? 0.5 * tp1Fill + 0.5 * exPx : exPx;
  const gross = side * ((bEx - ep) / ep) * 100;
  const fee = ((feeRt / 2) + (feeRt / 2) * (bEx / ep)) * 100;
  return { entryTs, exitTs, exitIdx: exIdx, reason, dir: gross - fee, fund: cumF, tot: gross - fee + cumF };
}

const ARMS = ['A0_NATIVE_CTRL_A', 'A1_NATIVE_WIDE_12H', 'A2_NATIVE_TAKER_CVD', 'A3_NATIVE_SQZ_SHIELD'];
const stats = Object.fromEntries(ARMS.map((k) => [k, { raw: 0, cens: 0, fills: [], byState: {} }]));
let evalHotMins = 0, nativeCalls = 0, totalBars = 0;
const tradeFd = fs.openSync(TRADE_DUMP, 'w');
const tStart = Date.now();

console.log(`Running R24 REAL native src/engine/stateMachine.js evaluateToken() across ${allSyms.length} coins...`);
for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci];
  const d = loadCoin(sym);
  if (d.rows < 5000) continue;
  totalBars += d.rows;
  const qvP = new Float64Array(MAX_M + 1);
  for (let i = d.minIdx; i <= d.maxIdx; i++) qvP[i + 1] = qvP[i] + ((d.c[i] > 0 && d.bv[i] > 0) ? d.bv[i] * d.c[i] : 0);
  const busy = Object.fromEntries(ARMS.map((k) => [k, -1]));
  let fPtr = 0;
  // Rolling fast 12-bar proxy CVD skip check (EXACT mathematical pre-filter: |spotCvdSlope|<6 can NEVER enter any of the 4 states!)
  for (let m = Math.max(1450, d.minIdx + 1450); m <= Math.min(MAX_M - 725, d.maxIdx - 2); m++) {
    const cm = d.c[m], bvm = d.bv[m]; if (!(cm > 0 && bvm > 0 && d.c[m - 1440] > 0)) continue;
    const chg24 = ((cm - d.c[m - 1440]) / d.c[m - 1440]) * 100;
    if (Math.abs(chg24) < 8) continue;
    const qv24 = qvP[m + 1] - qvP[m - 1439];
    if (qv24 < 5_000_000) continue;
    evalHotMins++;
    const needA013 = m >= busy.A0_NATIVE_CTRL_A || m >= busy.A1_NATIVE_WIDE_12H || m >= busy.A3_NATIVE_SQZ_SHIELD;
    const needA2 = m >= busy.A2_NATIVE_TAKER_CVD;
    if (!needA013 && !needA2) continue;

    const closeTs = T0 + (m + 1) * M1;
    while (fPtr < d.fund.length && d.fund[fPtr][0] <= closeTs) fPtr++;
    if (fPtr < 2) continue;
    const fr = d.fund[fPtr - 1][1], prevFr = d.fund[fPtr - 2][1];
    const iv = (d.fund[fPtr - 1][0] - d.fund[fPtr - 2][0]) / HOUR;
    const prevNorm8h = (iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr;
    if (closeTs - d.fund[fPtr - 1][0] > Math.max(iv, 1) * HOUR + 15 * M1) continue;

    const built = buildCandles(d, m); if (!built) continue;
    const spotProxy = built.perpCvdProxy * 0.72;
    const spotTaker = built.perpCvdTaker * 0.72;
    const passA013 = needA013 && Math.abs(spotProxy) >= 6;
    const passA2 = needA2 && Math.abs(spotTaker) >= 6;
    if (!passA013 && !passA2) continue;

    const oiN = getH(d.oi1h, m, 0), oi4 = getH(d.oi1h, m, 4);
    const oiChg = (oiN > 0 && oi4 > 0) ? ((oiN - oi4) / oi4) * 100 : 0;
    const topLS = getH(d.whale1h, m, 0);
    const retLS = getH(d.retail1h, m, 0);
    const retailPct = Number.isFinite(retLS) && retLS > 0 ? (retLS / (1 + retLS)) * 100 : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50);
    const btcChg = getBtcChg24Pct(m);
    const oiDiv = (() => {
      if (!(oiN > 0 && oi4 > 0)) return false;
      const pk = Math.max(getH(d.oi1h, m, 2) || 0, getH(d.oi1h, m, 3) || 0, oi4);
      let l4 = -Infinity, pv = -Infinity;
      for (let b = 44; b < 48; b++) if (built.candles[b].high > l4) l4 = built.candles[b].high;
      for (let b = 36; b < 44; b++) if (built.candles[b].high > pv) pv = built.candles[b].high;
      return l4 > pv && oiN < pk * 0.96;
    })();
    const baseSnap = {
      symbol: sym, exchange: 'BINANCE', price: cm, change24hPct: chg24, quoteVolume24h: qv24,
      candles: built.candles, fundingRate: fr, fundingVelocity: fr - prevFr,
      nextFundingTimeMs: d.fund[fPtr - 1][0] + Math.round(Math.max(1, iv)) * HOUR, // causal est (NO peeking!)
      oiUsd: oiN > 0 ? oiN : 0, oiChangePct: oiChg, oiDivergenceBearish: oiDiv,
      perpSpotBasisPct: 0, topTraderLongShortRatio: Number.isFinite(topLS) && topLS > 0 ? topLS : 1.0,
      retailLongRatioPct: retailPct, liqFlushDetected: chg24 <= -14 && oiChg <= -8,
      hasOnChainData: false, btcRelativeStrengthPct: chg24 - btcChg,
      pumpAgeLegs: chg24 > 60 ? 3 : chg24 > 25 ? 2 : 1, evaluatedAtMs: closeTs,
    };

    if (passA013) {
      nativeCalls++;
      const ev = evaluateToken({ ...baseSnap, perpCvdSlope: built.perpCvdProxy, spotCvdSlope: spotProxy });
      const stCode = ev.state.code;
      if (ENTRY_STATES.has(stCode)) {
        const dir = ev.tradePlan.direction; // 'LONG' | 'SHORT'
        for (const k of ['A0_NATIVE_CTRL_A', 'A1_NATIVE_WIDE_12H', 'A3_NATIVE_SQZ_SHIELD']) {
          if (m < busy[k]) continue;
          if (k === 'A3_NATIVE_SQZ_SHIELD' && dir === 'SHORT' && prevNorm8h < -0.0005) continue;
          const S = stats[k]; S.raw++;
          const mode = k === 'A1_NATIVE_WIDE_12H' ? 'WIDE_12H' : 'LIVE_8H';
          const dynF = k === 'A3_NATIVE_SQZ_SHIELD' ? -0.002 : null;
          busy[k] = m + 1 + (mode === 'WIDE_12H' ? 720 : 480);
          const p12 = simNative(d, m + 1, dir, ev.tradePlan, mode, 0.0012, 0, dynF);
          const p20 = simNative(d, m + 1, dir, ev.tradePlan, mode, 0.0020, 0.005, dynF);
          const p40 = simNative(d, m + 1, dir, ev.tradePlan, mode, 0.0040, 0.02, dynF);
          if (!p12 || !p20 || !p40) { S.cens++; continue; }
          busy[k] = p12.exitIdx;
          const slDistPct = ev.tradePlan.entryZone > 0 ? r2(Math.abs((ev.tradePlan.stopLoss - ev.tradePlan.entryZone) / ev.tradePlan.entryZone) * 100) : null;
          const rec = { arm: k, sym, state: stCode, dir, score: ev.convictionScore, slDistPct, t: p12.entryTs, exitTs: p12.exitTs, rsn12: p12.reason, rsn: p40.reason, p12: r3(p12.tot), p20: r3(p20.tot), p40: r3(p40.tot), d40: r3(p40.dir), f40: r3(p40.fund) };
          S.fills.push(rec); (S.byState[stCode] ||= []).push(rec);
          fs.writeSync(tradeFd, JSON.stringify(rec) + '\n');
        }
      }
    }
    if (passA2 && m >= busy.A2_NATIVE_TAKER_CVD) {
      nativeCalls++;
      const ev = evaluateToken({ ...baseSnap, perpCvdSlope: built.perpCvdTaker, spotCvdSlope: spotTaker });
      const stCode = ev.state.code;
      if (ENTRY_STATES.has(stCode)) {
        const S = stats.A2_NATIVE_TAKER_CVD; S.raw++;
        const dir = ev.tradePlan.direction;
        busy.A2_NATIVE_TAKER_CVD = m + 1 + 480;
        const p12 = simNative(d, m + 1, dir, ev.tradePlan, 'LIVE_8H', 0.0012, 0, null);
        const p20 = simNative(d, m + 1, dir, ev.tradePlan, 'LIVE_8H', 0.0020, 0.005, null);
        const p40 = simNative(d, m + 1, dir, ev.tradePlan, 'LIVE_8H', 0.0040, 0.02, null);
        if (!p12 || !p20 || !p40) { S.cens++; } else {
          busy.A2_NATIVE_TAKER_CVD = p12.exitIdx;
          const slDistPct = ev.tradePlan.entryZone > 0 ? r2(Math.abs((ev.tradePlan.stopLoss - ev.tradePlan.entryZone) / ev.tradePlan.entryZone) * 100) : null;
          const rec = { arm: 'A2_NATIVE_TAKER_CVD', sym, state: stCode, dir, score: ev.convictionScore, slDistPct, t: p12.entryTs, exitTs: p12.exitTs, rsn12: p12.reason, rsn: p40.reason, p12: r3(p12.tot), p20: r3(p20.tot), p40: r3(p40.tot), d40: r3(p40.dir), f40: r3(p40.fund) };
          S.fills.push(rec); (S.byState[stCode] ||= []).push(rec);
          fs.writeSync(tradeFd, JSON.stringify(rec) + '\n');
        }
      }
    }
  }
  if ((ci + 1) % 25 === 0 || ci === allSyms.length - 1) {
    console.log(`  [${ci + 1}/${allSyms.length}] ${((Date.now() - tStart) / 1000) | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | calls=${nativeCalls} | A0=${stats.A0_NATIVE_CTRL_A.fills.length} A1=${stats.A1_NATIVE_WIDE_12H.fills.length} A2=${stats.A2_NATIVE_TAKER_CVD.fills.length} A3=${stats.A3_NATIVE_SQZ_SHIELD.fills.length}`);
  }
}
fs.closeSync(tradeFd);

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const pfSim = (list, field, slotPct = 0.03, drop = new Set()) => {
  const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t);
  let eq = 1000, peak = 1000, dd = 0, kill = false, n = 0; const open = []; const byM = {};
  for (const tr of f) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.t) {
      const c = open.shift(); const pnl = (1000 * slotPct) * (c[field] / 100); eq += pnl;
      const ym = new Date(c.exitTs).toISOString().slice(0, 7); byM[ym] = (byM[ym] || 0) + pnl;
      if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
    }
    if (kill || open.length >= 18 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  while (open.length) {
    const c = open.shift(); const pnl = (1000 * slotPct) * (c[field] / 100); eq += pnl;
    const ym = new Date(c.exitTs).toISOString().slice(0, 7); byM[ym] = (byM[ym] || 0) + pnl;
    if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
  }
  const mVals = Object.values(byM);
  return { n, finalEq: r2(eq), maxDdPct: r2(dd), kill, posMonths: mVals.filter((v) => v > 0).length, nMonths: mVals.length };
};

const summ = (S) => {
  const f = S.fills; if (!f.length) return { raw: S.raw, fills: 0 };
  const dm = new Map(), cm = new Map();
  for (const x of f) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0, 0]; dm.set(dy, b); } b[0] += x.p12; b[1] += x.p40; b[2]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x.p40); }
  const top10 = new Set([...cm.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k]) => k));
  const w12 = f.filter((x) => x.p12 > 0), l12 = f.filter((x) => x.p12 <= 0);
  const w20 = f.filter((x) => x.p20 > 0), l20 = f.filter((x) => x.p20 <= 0);
  const w40 = f.filter((x) => x.p40 > 0), l40 = f.filter((x) => x.p40 <= 0);
  const bySt = {};
  for (const [sc, arr] of Object.entries(S.byState)) {
    bySt[sc] = { n: arr.length, wr12: r2((arr.filter((x) => x.p12 > 0).length / arr.length) * 100), avg12: r3(mean(arr.map((x) => x.p12))), wr20: r2((arr.filter((x) => x.p20 > 0).length / arr.length) * 100), avg20: r3(mean(arr.map((x) => x.p20))), wr40: r2((arr.filter((x) => x.p40 > 0).length / arr.length) * 100), avg40: r3(mean(arr.map((x) => x.p40))), dir40: r3(mean(arr.map((x) => x.d40))), fund40: r3(mean(arr.map((x) => x.f40))) };
  }
  return {
    raw: S.raw, cens: S.cens, fills: f.length, coins: cm.size, days: dm.size,
    tradesPer2Days: r2((f.length / 454) * 2),
    paper12bp: { wr: r2((w12.length / f.length) * 100), pf: r2(l12.length ? w12.reduce((s, x) => s + x.p12, 0) / Math.abs(l12.reduce((s, x) => s + x.p12, 0)) : Infinity), avgPct: r3(mean(f.map((x) => x.p12))), dayT: r2(tOf([...dm.values()].map(([s, , c]) => s / c))), pf3_kill15: pfSim(f, 'p12', 0.03) },
    mid20bp_sl05: { wr: r2((w20.length / f.length) * 100), pf: r2(l20.length ? w20.reduce((s, x) => s + x.p20, 0) / Math.abs(l20.reduce((s, x) => s + x.p20, 0)) : Infinity), avgPct: r3(mean(f.map((x) => x.p20))), pf3_kill15: pfSim(f, 'p20', 0.03) },
    real40bp_sl2: { wr: r2((w40.length / f.length) * 100), pf: r2(l40.length ? w40.reduce((s, x) => s + x.p40, 0) / Math.abs(l40.reduce((s, x) => s + x.p40, 0)) : Infinity), avgPct: r3(mean(f.map((x) => x.p40))), dirPct: r3(mean(f.map((x) => x.d40))), fundPct: r3(mean(f.map((x) => x.f40))), dayT: r2(tOf([...dm.values()].map(([, s, c]) => s / c))), pf3_kill15: pfSim(f, 'p40', 0.03), pf3_exT10: pfSim(f, 'p40', 0.03, top10) },
    byState: bySt,
  };
};

const out = {
  lab: 'long_trigger_lab_r24_native_engine_18m',
  span: ['2025-07-01', '2026-09-27'],
  audit: { coins: allSyms.length, totalBars, evalHotMins, nativeCalls, elapsedSec: r2((Date.now() - tStart) / 1000) },
  trialLedgerUpdate: { previousGlobal: 706, newVariants: 3, conservativeGlobal: 709, previousLong: 575, newLong: 578 },
  arms: Object.fromEntries(ARMS.map((k) => [k, summ(stats[k])])),
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log('\n=== R24 REAL NATIVE Control A (`stateMachine.js`) SUMMARY ===');
console.log('AUDIT:', JSON.stringify(out.audit));
for (const k of ARMS) {
  const s = out.arms[k]; if (!s.fills) { console.log(k, 'ZERO_FILLS'); continue; }
  console.log(`${k.padEnd(22)} | fills=${s.fills}(${s.tradesPer2Days}/2d, c=${s.coins}) | P12: WR=${s.paper12bp.wr}% PF=${s.paper12bp.pf} avg=${s.paper12bp.avgPct}% eq=$${s.paper12bp.pf3_kill15.finalEq}(k=${s.paper12bp.pf3_kill15.kill}) | M20: WR=${s.mid20bp_sl05.wr}% PF=${s.mid20bp_sl05.pf} avg=${s.mid20bp_sl05.avgPct}% eq=$${s.mid20bp_sl05.pf3_kill15.finalEq} | R40+SL2: WR=${s.real40bp_sl2.wr}% PF=${s.real40bp_sl2.pf} avg=${s.real40bp_sl2.avgPct}% t=${s.real40bp_sl2.dayT} eq=$${s.real40bp_sl2.pf3_kill15.finalEq}(k=${s.real40bp_sl2.pf3_kill15.kill})`);
  for (const [st, v] of Object.entries(s.byState)) console.log(`   ${st.padEnd(20)}: n=${String(v.n).padStart(5)} | p12: WR=${v.wr12}% avg=${v.avg12}% | m20: WR=${v.wr20}% avg=${v.avg20}% | r40: WR=${v.wr40}% avg=${v.avg40}%`);
}
