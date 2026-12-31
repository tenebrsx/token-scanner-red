/**
 * 02_run_15m_archive_exact_1m_r18.mjs — R18 MASTER 15-MONTH EXACT 1-MINUTE BACKTEST
 *
 * Universe: ALL unique non-equity coins across:
 *   - token_scanner_2025_h2/chunks_1m (2025-07 .. 2025-12, .json.gz)
 *   - token_scanner_2026_h1/chunks_1m (2026-01 .. 2026-06, .json.gz)
 *   - token_scanner_90d_oos/chunks_1m (c1..c3, 2026-06-29 .. 2026-09-27, .json, 20m overlap deduped!)
 *
 * 100% chronological 1-MINUTE candle & signal evaluation (NO 15m/1h decision substitution!).
 * Streams strictly 1 coin at a time (~35MB typed arrays/coin -> safe on 8GB Mac!).
 *
 * Feature Parity (explicitly exposed, ZERO invented parity!):
 *   - AVAILABLE_EXACT_1M: klines1m [o,h,l,c,baseVol,takerBuyBaseVol], dynamic 1/2/4/8h funding ts+rate
 *   - AVAILABLE_COARSE_CAUSAL: oi1h/whale1h/retail1h (h:55 causal key!), BTC klines15m (closed!), fng (1d lag!)
 *   - UNAVAILABLE_EXPOSED: book1m/L2, mark1m (1m close at settlement min used!), index1m, aggTrades(100),
 *     spot1m (spot=0.72*perp fallback ONLY inside unchanged V1M_LIVE_072 mirroring binance.js:141!).
 *
 * Trial ledger: +4 new preregistered 1m mechanisms (H1_1m_rebuild, H2, H3, H4 -> 679->683 global, 548->552 Long).
 * V1M_LIVE_072 & H5_MOM_1M_CTRL are untouched controls.
 *
 * Usage: node --max-old-space-size=320 02_run_15m_archive_exact_1m_r18.mjs [--max-coins=N] [--out=path]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { M1, M15, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { applySettlementCliffDeferralR17 } from '../long_trigger_lab_r17_cliff_and_329c_1m/engine_r17_exact_1m.mjs';

const args = process.argv.slice(2);
const maxCoinsArg = args.find((a) => a.startsWith('--max-coins='));
const MAX_COINS = maxCoinsArg ? Number(maxCoinsArg.split('=')[1]) : Infinity;
const outArg = args.find((a) => a.startsWith('--out='));
const OUT = outArg ? outArg.split('=')[1] : 'research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/r18_15m_archive_results.json';
const TRADE_DUMP = OUT.replace(/\.json$/, '_trades.jsonl');

const C = path.join(os.homedir(), 'token_scanner_cache');
const T0 = Date.UTC(2025, 6, 1, 0, 0, 0);   // 2025-07-01T00:00Z
const T_END = Date.UTC(2026, 8, 28, 0, 0, 0); // 2026-09-28T00:00Z (< CUTOFF_MS)
const MAX_M = Math.round((T_END - T0) / M1); // ~653,760 minutes (15 months)
const MAX_H = Math.ceil(MAX_M / 60) + 2;
const SPLIT_H1_26 = Date.UTC(2026, 0, 1, 0, 0, 0);
const SPLIT_Q3_26 = Date.UTC(2026, 6, 1, 0, 0, 0);
const FEE_RT = 0.004, SL_OVER = 0.02, SL_FRAC = 0.15, HOLD_48H = 2880;

const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const METRICS_DIRS = ['token_scanner_2025_h2/metrics_h2_2025', 'token_scanner_2026_h1/metrics_h1', 'token_scanner_90d_oos/metrics90d'];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];

// 1. Load BTCUSDT klines15m SEPARATELY (never through isExcludedLongSym!)
const btcK15Len = Math.ceil(MAX_M / 15) + 200;
const btcClose15 = new Float64Array(btcK15Len).fill(NaN);
for (const sub of ['token_scanner_2025_h2', 'token_scanner_2026_h1', 'token_scanner_90d_oos']) {
  const p = path.join(C, sub, 'klines15m/BTCUSDT.json');
  if (!fs.existsSync(p)) continue;
  for (const r of JSON.parse(fs.readFileSync(p, 'utf8'))) {
    if (r[0] >= CUTOFF_MS || !(r[4] > 0)) continue;
    const ki = Math.round((r[0] - T0) / M15);
    if (ki >= 0 && ki < btcK15Len) btcClose15[ki] = r[4];
  }
}
const getBtcRet24 = (mIdx) => {
  // Strictly CLOSED 15m bar: openTs + 15m <= T0 + (mIdx + 1)*M1
  const ki = Math.floor((mIdx + 1) / 15) - 1;
  if (ki < 96 || ki >= btcK15Len) return NaN;
  const cN = btcClose15[ki], cP = btcClose15[ki - 96];
  return (cN > 0 && cP > 0) ? (cN - cP) / cP : NaN;
};

// 2. Load lagged FNG (>= 1d lag!)
const fngRaw = JSON.parse(fs.readFileSync(path.join(C, 'frontier_data/fng.json'), 'utf8')).filter((r) => r[0] < CUTOFF_MS);
const getLagFng = (ts) => {
  const lim = ts - DAY; let lo = 0, hi = fngRaw.length - 1, b = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fngRaw[mid][0] <= lim) { b = fngRaw[mid]; lo = mid + 1; } else hi = mid - 1; }
  return b ? b[1] : null;
};

// 3. Discover unique non-equity coins present in chunks_1m
const coinSet = new Set();
for (const cd of CHUNK_DIRS) {
  if (!fs.existsSync(cd.dir)) continue;
  for (const f of fs.readdirSync(cd.dir)) {
    const sym = f.replace(/\.json(\.gz)?$/, '');
    if (!isExcludedLongSym(sym)) coinSet.add(sym);
  }
}
const allSyms = [...coinSet].sort().slice(0, MAX_COINS);

function loadCoin(sym) {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  const bv = new Float64Array(MAX_M).fill(NaN), tbb = new Float64Array(MAX_M).fill(NaN);
  let minIdx = MAX_M, maxIdx = 0, rowsLoaded = 0, deadBars = 0, wick2x = 0;

  for (const cd of CHUNK_DIRS) {
    const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`);
    if (!fs.existsSync(p)) continue;
    const rawBuf = fs.readFileSync(p);
    const arr = JSON.parse(cd.gz ? zlib.gunzipSync(rawBuf).toString('utf8') : rawBuf.toString('utf8'));
    for (let i = 0; i < arr.length; i++) {
      const r = arr[i]; const t = r[0];
      if (t >= CUTOFF_MS) continue;
      const idx = Math.round((t - T0) / M1);
      if (idx < 0 || idx >= MAX_M) continue;
      if (!(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0)) continue;
      if (r[2] / r[3] >= 2.0) { wick2x++; continue; }
      if (!(r[5] > 0)) deadBars++;
      o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; bv[idx] = r[5]; tbb[idx] = Math.min(r[6], r[5]);
      if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx;
      rowsLoaded++;
    }
  }
  const oi1h = new Float64Array(MAX_H).fill(NaN);
  for (const md of METRICS_DIRS) {
    const p = path.join(C, md, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const mp = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (mp.oi1h) {
      for (const [tsStr, val] of Object.entries(mp.oi1h)) {
        const hi = Math.round((Number(tsStr) - T0) / HOUR);
        if (hi >= 0 && hi < MAX_H && val > 0) oi1h[hi] = Number(val);
      }
    }
  }
  const fMap = new Map(), bad = new Set();
  let fConflicts = 0;
  for (const fd of FUND_DIRS) {
    const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!Array.isArray(raw)) continue;
    for (const e of raw) {
      const rt = Array.isArray(e) ? Number(e[0]) : Number(e?.time);
      const rr = Array.isArray(e) ? Number(e[1]) : Number(e?.rate);
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) { bad.add(bk); fConflicts++; } }
      else fMap.set(bk, rr);
    }
  }
  for (const ck of bad) fMap.delete(ck);
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  return {
    o, h, l, c, bv, tbb, oi1h, minIdx, maxIdx, rowsLoaded, deadBars, wick2x,
    fund: { arr: fArr, minTs: fArr.length ? fArr[0][0] : Infinity, maxTs: fArr.length ? fArr[fArr.length - 1][0] : -Infinity, fConflicts },
  };
}

// Causal 18M metrics key: hour key h:00 stores :55 snapshot -> available iff h <= floor((execTs - 55m)/1h)
const getOiCausal = (d, mIdx, backH = 0) => {
  const execTs = T0 + (mIdx + 1) * M1;
  const hTs = Math.floor((execTs - 55 * M1) / HOUR) * HOUR - backH * HOUR;
  const hi = Math.round((hTs - T0) / HOUR);
  return (hi >= 0 && hi < MAX_H && d.oi1h[hi] > 0) ? d.oi1h[hi] : NaN;
};

// Vanilla STRONG_LONG evaluator at exact 1m (faithful to src/engine/stateMachine.js, 30/30/30/0/10, FB072!)
function evalVanilla(d, m, prevFund, qv24, btcRet24) {
  if (m < 1445 || !(qv24 >= 5_000_000) || !(prevFund !== null && prevFund <= 0.00025)) return null;
  if (!(d.c[m - 1440] > 0) || Math.abs((d.c[m] - d.c[m - 1440]) / d.c[m - 1440]) * 100 < 8) return null;
  // Build 48 rolling 15m bars ending at m
  const hi = new Float64Array(48), lo = new Float64Array(48), cl = new Float64Array(48), vo = new Float64Array(48);
  for (let b = 0; b < 48; b++) {
    const end = m - (47 - b) * 15, st = end - 14;
    if (!(d.o[st] > 0 && d.c[end] > 0)) return null;
    let hh = -Infinity, ll = Infinity, vv = 0;
    for (let k = st; k <= end; k++) {
      if (!(d.h[k] > 0 && d.l[k] > 0)) return null;
      if (d.h[k] > hh) hh = d.h[k]; if (d.l[k] < ll) ll = d.l[k];
      if (d.bv[k] > 0) vv += d.bv[k] * d.c[k];
    }
    hi[b] = hh; lo[b] = ll; cl[b] = d.c[end]; vo[b] = vv;
  }
  let buyV = 0, sellV = 0;
  for (let b = 36; b < 48; b++) {
    const rg = Math.max(hi[b] - lo[b], 1e-9), sh = Math.min(1, Math.max(0, (cl[b] - lo[b]) / rg));
    buyV += vo[b] * sh; sellV += vo[b] * (1 - sh);
  }
  const perpCvd = (buyV + sellV) > 0 ? ((buyV - sellV) / (buyV + sellV)) * 100 : 0;
  const spotCvd = perpCvd * 0.72; // binance.js:141 exact fallback (exposed!)
  if (spotCvd < 10) return null;

  let priorHi = -Infinity; for (let b = 24; b < 45; b++) if (hi[b] > priorHi) priorHi = hi[b];
  const bosBull = cl[47] > priorHi && cl[46] >= priorHi * 0.99;
  let mid = 0; for (let b = 28; b < 48; b++) mid += cl[b]; mid /= 20;
  let vr = 0; for (let b = 28; b < 48; b++) vr += (cl[b] - mid) ** 2;
  const isSqueeze = mid > 0 && (4 * Math.sqrt(vr / 20)) / mid < 0.045;
  const oiN = getOiCausal(d, m, 0), oi1 = getOiCausal(d, m, 1);
  const oiChg = (oiN > 0 && oi1 > 0) ? ((oiN - oi1) / oi1) * 100 : 0;
  const pChg4 = cl[43] > 0 ? ((cl[47] - cl[43]) / cl[43]) * 100 : 0;
  if (!(bosBull || isSqueeze || (pChg4 > 0 && oiChg > 1 && perpCvd > 0))) return null;

  let sma5 = 0, sma14 = 0;
  for (let b = 43; b < 48; b++) sma5 += cl[b]; sma5 /= 5;
  for (let b = 34; b < 48; b++) sma14 += cl[b]; sma14 /= 14;
  let minL48 = Infinity, maxH48 = -Infinity, minI = 0, maxI = 0;
  for (let b = 0; b < 48; b++) { if (lo[b] < minL48) { minL48 = lo[b]; minI = b; } if (hi[b] > maxH48) { maxH48 = hi[b]; maxI = b; } }
  let anc = cl[47] >= (minL48 + maxH48) / 2 ? minI : maxI; if (48 - anc < 6) anc = 36;
  let cPV = 0, cV = 0; for (let b = anc; b < 48; b++) { const tp = (hi[b] + lo[b] + cl[b]) / 3; cPV += tp * Math.max(vo[b], 1e-9); cV += Math.max(vo[b], 1e-9); }
  const aboveVwap = cV > 0 && cl[47] >= cPV / cV;
  let atr = 0; for (let b = 34; b < 48; b++) atr += Math.max(hi[b] - lo[b], Math.abs(hi[b] - cl[b - 1]), Math.abs(lo[b] - cl[b - 1])); atr /= 14;

  let dB = 40; if (oiChg > 3 && prevFund <= 0.0002) dB += 30; else if (oiChg >= 1 && prevFund <= 0.00025) dB += 15; if (prevFund <= -0.002 && oiChg > 4) dB += 25;
  let fB = 40; if (spotCvd >= 10 && perpCvd >= 5) fB += 35; if (spotCvd >= 12 && spotCvd > perpCvd) fB += 15;
  let sB = 40; if (isSqueeze && bosBull) sB += 35; if (aboveVwap && sma5 > sma14 * 1.015) sB += 20;
  const altR24 = (d.c[m] - d.c[m - 1440]) / d.c[m - 1440];
  const btcRsPct = Number.isFinite(btcRet24) ? (altR24 - btcRet24) * 100 : 0;
  const cB = btcRsPct >= 3 ? 80 : 50;
  const clm = (x) => Math.max(0, Math.min(100, x));
  const score = Math.round((clm(dB) * 30 + clm(fB) * 30 + clm(sB) * 30 + clm(cB) * 10) / 100);
  if (score < 75) return null;
  let swL = Infinity; for (let b = 24; b < 48; b++) if (lo[b] < swL) swL = lo[b];
  return { atr, swingLow: swL, score };
}

function sim1m(d, entryIdx, mode, side = 1, feeRt = FEE_RT, slOver = SL_OVER, vMeta = null) {
  const maxHold = mode === 'LIVE_8H' ? 480 : HOLD_48H;
  if (entryIdx < 0 || entryIdx + maxHold >= MAX_M) return null;
  const ep = d.o[entryIdx]; if (!(ep > 0 && d.bv[entryIdx] > 0)) return null;
  const entryTs = T0 + entryIdx * M1;
  let slPx = side === 1 ? ep * (1 - SL_FRAC) : ep * (1 + SL_FRAC);
  let tp1Px = null, tp2Px = null, tp1Hit = false, tp1Fill = null;
  if (mode === 'LIVE_8H' && vMeta) {
    const a = vMeta.atr > 0 ? vMeta.atr : ep * 0.015;
    const rawSl = (vMeta.swingLow > 0 ? vMeta.swingLow : ep - 1.6 * a) * 0.998;
    slPx = Math.max(ep * 0.85, Math.min(ep - 1.1 * a, Math.max(ep - 2.8 * a, rawSl)));
    tp1Px = ep + 1.5 * a; tp2Px = ep + 3.2 * a;
  }
  let exitIdx = entryIdx + maxHold, exitPx = d.o[exitIdx], reason = 'TIME';
  if (!(exitPx > 0)) return null;
  let mae = 0, mfe = 0;
  for (let k = entryIdx; k < entryIdx + maxHold; k++) {
    const op = d.o[k], lo = d.l[k], hi = d.h[k];
    if (!(op > 0 && lo > 0 && hi >= lo)) return null;
    const loR = side === 1 ? (lo - ep) / ep : (ep - hi) / ep;
    const hiR = side === 1 ? (hi - ep) / ep : (ep - lo) / ep;
    if (loR < mae) mae = loR; if (hiR > mfe) mfe = hiR;
    if (side === 1 && lo <= slPx) { exitPx = Math.min(op, slPx) * (1 - slOver); exitIdx = k + 1; reason = tp1Hit ? 'BE' : 'SL'; break; }
    if (side === -1 && hi >= slPx) { exitPx = Math.max(op, slPx) * (1 + slOver); exitIdx = k + 1; reason = 'SL'; break; }
    if (mode === 'LIVE_8H' && side === 1 && hi >= tp2Px) { exitPx = tp2Px; exitIdx = k + 1; reason = 'TP2'; break; }
    if (mode === 'LIVE_8H' && side === 1 && !tp1Hit && hi >= tp1Px) { tp1Hit = true; tp1Fill = tp1Px; slPx = ep; }
  }
  const exitTs = T0 + exitIdx * M1;
  if (!(d.fund.minTs <= entryTs && d.fund.maxTs >= exitTs)) return null;
  let lo = 0, hi = d.fund.arr.length - 1, pos = d.fund.arr.length;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (d.fund.arr[mid][0] >= entryTs) { pos = mid; hi = mid - 1; } else lo = mid + 1; }
  let fundPct = 0;
  for (let j = pos; j < d.fund.arr.length && d.fund.arr[j][0] < exitTs; j++) {
    const [ft, fr] = d.fund.arr[j];
    const fIdx = Math.round((ft - T0) / M1);
    const mp = (fIdx >= 0 && fIdx < MAX_M && d.c[fIdx] > 0) ? d.c[fIdx] : NaN; // 1m close proxy (no mark1m in chunks!)
    if (!(mp > 0)) return null;
    fundPct += (-side) * (mp / ep) * fr * 100;
  }
  const bExit = tp1Hit ? 0.5 * tp1Fill + 0.5 * exitPx : exitPx;
  const grossPct = side * ((bExit - ep) / ep) * 100;
  const feePct = (feeRt / 2) * 100 + (feeRt / 2) * (bExit / ep) * 100;
  return { entryIdx, exitIdx, entryTs, exitTs, reason, grossPct, fundPct, dirNet: grossPct - feePct, tot: grossPct - feePct + fundPct, maePct: mae * 100, mfePct: mfe * 100 };
}

const ARMS = ['V1M_LIVE_072_8H', 'V1M_LIVE_072_48H', 'H1_VOL_COMP_RS_BREAK', 'H2_PULLBACK_RECLAIM', 'H3_NEG_FUND_QUIET_IGNITION', 'H4_SFP_LOW_SWEEP', 'H5_MOM_1M_CTRL'];
const stats = Object.fromEntries(ARMS.map((k) => [k, { evalMins: 0, raw: 0, ep: 0, fills: [], inv: [], cliff: [] }]));
const dataAudit = { coinsProcessed: 0, totalBars: 0, totalDeadBars: 0, totalWick2x: 0, totalFundConflicts: 0 };
  const tradeFd = fs.openSync(TRADE_DUMP, 'w');
const tStart = Date.now();

console.log(`Running R18 15-month exact 1m replay across ${allSyms.length} non-equity coins...`);
for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci];
  const d = loadCoin(sym);
  if (d.rowsLoaded < 5000) continue;
  dataAudit.coinsProcessed++; dataAudit.totalBars += d.rowsLoaded; dataAudit.totalDeadBars += d.deadBars;
  dataAudit.totalWick2x += d.wick2x; dataAudit.totalFundConflicts += d.fund.fConflicts;

  const sM = Math.max(4325, d.minIdx + 4325);
  const eM = Math.min(MAX_M - HOLD_48H - 2, d.maxIdx - 2);
  if (sM >= eM) continue;

  // O(1) prefix sums for qv (bv*c) and TR/c over the coin's window!
  const qvP = new Float64Array(MAX_M + 1), trP = new Float64Array(MAX_M + 1), nanP = new Int32Array(MAX_M + 1);
  for (let i = d.minIdx; i <= d.maxIdx; i++) {
    const valid = d.c[i] > 0 && d.bv[i] > 0;
    const qv = valid ? d.bv[i] * d.c[i] : 0;
    const tr = valid ? (d.h[i] - d.l[i]) / d.c[i] : 0;
    qvP[i + 1] = qvP[i] + qv; trP[i + 1] = trP[i] + tr; nanP[i + 1] = nanP[i] + (valid ? 0 : 1);
  }
  const winSum = (pref, st, en) => pref[en + 1] - pref[st];
  const winNan = (st, en) => nanP[en + 1] - nanP[st];

  let fPtr = 0;
  const cdState = Object.fromEntries(ARMS.map((k) => [k, { lastCd: -999999, busyUntil: -1, prevRaw: false }]));
  const CD_MAP = { V1M_LIVE_072_8H: 0, V1M_LIVE_072_48H: 720, H1_VOL_COMP_RS_BREAK: 360, H2_PULLBACK_RECLAIM: 360, H3_NEG_FUND_QUIET_IGNITION: 360, H4_SFP_LOW_SWEEP: 360, H5_MOM_1M_CTRL: 720 };

  for (let m = sM; m <= eM; m++) {
    const cm = d.c[m], om = d.o[m], hm = d.h[m], lm = d.l[m], bvm = d.bv[m];
    if (!(cm > 0 && bvm > 0)) continue;
    const barCloseTs = T0 + (m + 1) * M1;
    while (fPtr < d.fund.arr.length && d.fund.arr[fPtr][0] <= barCloseTs) fPtr++;
    const prevFund = fPtr > 0 && (barCloseTs - d.fund.arr[fPtr - 1][0]) <= 12 * HOUR ? d.fund.arr[fPtr - 1][1] : null;
    const nextFt = fPtr < d.fund.arr.length ? d.fund.arr[fPtr][0] : null;
    const q1 = (2 * d.tbb[m] - bvm) / bvm;
    const clv = hm > lm ? (cm - lm) / (hm - lm) : 0.5;
    const qv24 = winSum(qvP, m - 1439, m);
    const btcR24 = getBtcRet24(m);
    const hit = {};

    // Fast Vanilla check (only runs 48-bar calc when cheap gates pass!)
    let vMeta = null;
    const vDue = (m >= cdState.V1M_LIVE_072_8H.busyUntil) || (m - cdState.V1M_LIVE_072_48H.lastCd >= 720);
    if (vDue && qv24 >= 5_000_000 && prevFund !== null && prevFund <= 0.00025 && d.c[m - 1440] > 0 && Math.abs((cm - d.c[m - 1440]) / d.c[m - 1440]) >= 0.08) {
      vMeta = evalVanilla(d, m, prevFund, qv24, btcR24);
      if (vMeta) { hit.V1M_LIVE_072_8H = true; hit.V1M_LIVE_072_48H = true; }
    }

    // H1: Exact 1m Vol-Compression + RS Breakout (ATR_12h/ATR_72h <= 0.65, alt-BTC >= +2%, c > hi24, qv4h >= 1.5*mean4h_72h)
    if (m - cdState.H1_VOL_COMP_RS_BREAK.lastCd >= 360 && q1 >= 0.10 && cm > d.c[m - 1] && winNan(m - 4319, m) < 60 && Number.isFinite(btcR24) && d.c[m - 1440] > 0) {
      const atr12 = winSum(trP, m - 719, m) / 720, atr72 = winSum(trP, m - 4319, m) / 4320;
      const altR24 = (cm - d.c[m - 1440]) / d.c[m - 1440];
      if (atr72 > 0 && atr12 / atr72 <= 0.65 && altR24 - btcR24 >= 0.02) {
        const qv4 = winSum(qvP, m - 239, m), qv72 = winSum(qvP, m - 4319, m - 240);
        if (qv72 > 0 && qv4 >= 1.5 * (qv72 / 17)) {
          let hi24 = -Infinity; for (let k = m - 1440; k < m; k++) if (d.h[k] > hi24) hi24 = d.h[k];
          if (cm > hi24) hit.H1_VOL_COMP_RS_BREAK = true;
        }
      }
    }

    // H2: 1m Impulse Pullback Reclaim (ret4h >= +4%, oiChg4h >= +1%, prevFund <= +2bp, 0.30..0.65 retrace, cool flow, 1m reclaim!)
    if (m - cdState.H2_PULLBACK_RECLAIM.lastCd >= 360 && q1 >= 0.20 && cm > om && clv >= 0.65 && prevFund !== null && prevFund <= 0.0002 && d.c[m - 240] > 0) {
      if ((cm - d.c[m - 240]) / d.c[m - 240] >= 0.04) {
        const oiN = getOiCausal(d, m, 0), oi4 = getOiCausal(d, m, 4);
        if (oiN > 0 && oi4 > 0 && (oiN - oi4) / oi4 >= 0.01) {
          let hi4 = -Infinity, lo4 = Infinity, hi5 = -Infinity, sQ5 = 0;
          for (let k = m - 240; k < m; k++) { if (d.h[k] > hi4) hi4 = d.h[k]; if (d.l[k] < lo4) lo4 = d.l[k]; }
          for (let k = m - 5; k < m; k++) { if (d.h[k] > hi5) hi5 = d.h[k]; sQ5 += d.bv[k] > 0 ? (2 * d.tbb[k] - d.bv[k]) / d.bv[k] : 0; }
          const rng4 = hi4 - lo4;
          if (rng4 > 0 && sQ5 / 5 <= 0.05 && cm > hi5) {
            const retFrac = (hi4 - lm) / rng4;
            if (retFrac >= 0.30 && retFrac <= 0.65) hit.H2_PULLBACK_RECLAIM = true;
          }
        }
      }
    }

    // H3: Negative-Funding Quiet-Base 1m Ignition (prevFund <= -3bp, |ret2h|<=3%, ret15m>0, oiChg4h>=+2%, c>hi60, qv1>=2*avg60, q1>=0.20)
    if (m - cdState.H3_NEG_FUND_QUIET_IGNITION.lastCd >= 360 && prevFund !== null && prevFund <= -0.0003 && q1 >= 0.20 && d.c[m - 120] > 0 && d.c[m - 15] > 0) {
      if (Math.abs((cm - d.c[m - 120]) / d.c[m - 120]) <= 0.03 && cm > d.c[m - 15]) {
        const oiN = getOiCausal(d, m, 0), oi4 = getOiCausal(d, m, 4);
        const avgQv60 = winSum(qvP, m - 60, m - 1) / 60;
        if (oiN > 0 && oi4 > 0 && (oiN - oi4) / oi4 >= 0.02 && avgQv60 > 0 && bvm * cm >= 2.0 * avgQv60) {
          let hi60 = -Infinity; for (let k = m - 60; k < m; k++) if (d.h[k] > hi60) hi60 = d.h[k];
          if (cm > hi60) hit.H3_NEG_FUND_QUIET_IGNITION = true;
        }
      }
    }

    // H4: 1m SFP-Low Stop-Run Sweep (l < low6h, c >= low6h*1.001, clv>=0.70, qv1>=2.5*avg60, q1>=0.15, ret24>=-20%, fund<=+2bp)
    if (m - cdState.H4_SFP_LOW_SWEEP.lastCd >= 360 && q1 >= 0.15 && clv >= 0.70 && prevFund !== null && prevFund <= 0.0002 && d.c[m - 1440] > 0 && (cm - d.c[m - 1440]) / d.c[m - 1440] >= -0.20) {
      const avgQv60 = winSum(qvP, m - 60, m - 1) / 60;
      if (avgQv60 > 0 && bvm * cm >= 2.5 * avgQv60) {
        let lo6 = Infinity; for (let k = m - 360; k < m; k++) if (d.l[k] < lo6) lo6 = d.l[k];
        if (Number.isFinite(lo6) && lm < lo6 && cm >= lo6 * 1.001) hit.H4_SFP_LOW_SWEEP = true;
      }
    }

    // H5: Simple 1m Momentum Control
    if (m - cdState.H5_MOM_1M_CTRL.lastCd >= 720 && qv24 >= 5_000_000 && q1 >= 0.15 && d.c[m - 1440] > 0 && (cm - d.c[m - 1440]) / d.c[m - 1440] >= 0.08 && cm > d.c[m - 1]) {
      hit.H5_MOM_1M_CTRL = true;
    }

    for (const k of ARMS) {
      const S = stats[k], cs = cdState[k];
      S.evalMins++;
      if (!hit[k]) { cs.prevRaw = false; continue; }
      S.raw++;
      if (!cs.prevRaw) S.ep++;
      cs.prevRaw = true;
      if (k === 'V1M_LIVE_072_8H' && m < cs.busyUntil) continue;
      if (m - cs.lastCd < CD_MAP[k]) continue;

      const exitMode = k === 'V1M_LIVE_072_8H' ? 'LIVE_8H' : 'COMP_48H';
      const sim = sim1m(d, m + 1, exitMode, 1, FEE_RT, SL_OVER, vMeta);
      if (!sim) continue;
      cs.lastCd = m;
      cs.busyUntil = sim.exitIdx;
      const sim2x = sim1m(d, m + 1, exitMode, 1, FEE_RT * 2, SL_OVER * 2, vMeta);
      const fng = getLagFng(sim.entryTs);
      const rec = {
        arm: k, sym, t: sim.entryTs, exitTs: sim.exitTs, rsn: sim.reason,
        tot: r3(sim.tot), dir: r3(sim.dirNet), fund: r3(sim.fundPct),
        tot2x: sim2x ? r3(sim2x.tot) : r3(sim.tot),
        mae: r2(sim.maePct), mfe: r2(sim.mfePct), fng,
      };
      S.fills.push(rec);
      fs.writeSync(tradeFd, JSON.stringify(rec) + '\n');

      // Inverted short check on non-Vanilla arms (apples-to-apples 48h -15%!)
      if (k !== 'V1M_LIVE_072_8H') {
        const inv = sim1m(d, m + 1, 'COMP_48H', -1, FEE_RT, SL_OVER, null);
        if (inv) S.inv.push({ tot: inv.tot, dir: inv.dirNet, fund: inv.fundPct });
      }

      // ACTUAL locked-entry R17 [ft-1m, ft+1m) cliff deferral check!
      if (prevFund !== null && nextFt !== null) {
        const defChk = applySettlementCliffDeferralR17(barCloseTs, barCloseTs + 1000, { prevFundingRate: prevFund, nextSettlementTsMs: nextFt });
        if (defChk.deferred) {
          const defIdx = Math.round((defChk.fillTs - T0) / M1);
          const sd = sim1m(d, defIdx, exitMode, 1, FEE_RT, SL_OVER, vMeta);
          S.cliff.push({ sym, t: sim.entryTs, origTot: sim.tot, defTot: sd ? sd.tot : null, missed: !sd });
        }
      }
    }
  }
  if ((ci + 1) % 25 === 0 || ci === allSyms.length - 1) {
    console.log(`  [${ci + 1}/${allSyms.length}] ${(Date.now() - tStart) / 1000 | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | fills: V8=${stats.V1M_LIVE_072_8H.fills.length} H1=${stats.H1_VOL_COMP_RS_BREAK.fills.length} H2=${stats.H2_PULLBACK_RECLAIM.fills.length} H3=${stats.H3_NEG_FUND_QUIET_IGNITION.fills.length} H4=${stats.H4_SFP_LOW_SWEEP.fills.length} H5=${stats.H5_MOM_1M_CTRL.fills.length}`);
  }
}
fs.closeSync(tradeFd);

function pfSim(list, slotPct = 0.03, use2x = false, drop = new Set()) {
  const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t);
  let eq = 1000, peak = 1000, maxDd = 0, kill = false, n = 0;
  const open = [], byMonth = {};
  const closeTo = (lim) => {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= lim) {
      const c = open.shift();
      const pnl = (1000 * slotPct) * ((use2x ? c.tot2x : c.tot) / 100);
      eq += pnl;
      const ym = new Date(c.exitTs).toISOString().slice(0, 7);
      byMonth[ym] = (byMonth[ym] || 0) + pnl;
      if (eq > peak) peak = eq;
      const dd = ((peak - eq) / peak) * 100; if (dd > maxDd) maxDd = dd;
      if (eq <= 850 || dd >= 15) kill = true;
    }
  };
  for (const tr of f) {
    closeTo(tr.t);
    if (kill || open.length >= 20 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  closeTo(Infinity);
  return { n, finalEq: r2(eq), retPct: r2(((eq - 1000) / 1000) * 100), maxDdPct: r2(maxDd), kill, monthlyUsd: Object.fromEntries(Object.entries(byMonth).map(([k, v]) => [k, r2(v)])) };
}

function summarizeArm(k, S) {
  const f = S.fills;
  if (!f.length) return { evalMins: S.evalMins, raw: S.raw, ep: S.ep, fills: 0 };
  const days = new Map(), coins = new Map();
  for (const x of f) {
    const dy = Math.floor(x.t / DAY); let b = days.get(dy); if (!b) { b = [0, 0, 0]; days.set(dy, b); }
    b[0] += x.tot; b[1] += x.dir; b[2]++;
    coins.set(x.sym, (coins.get(x.sym) || 0) + x.tot * 0.30);
  }
  const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
  const top10 = [...coins.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s]) => s);
  const era = (fn) => { const s = f.filter(fn); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dir))), fund: r3(mean(s.map((x) => x.fund))) } : null; };
  const fngSp = (fn) => { const s = f.filter((x) => x.fng !== null && fn(x.fng)); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dir))) } : null; };
  const cv = S.cliff.filter((x) => !x.missed);
  const simpsonFng = {};
  for (const [eName, fn] of [['H2_25', (x) => x.t < SPLIT_H1_26], ['H1_26', (x) => x.t >= SPLIT_H1_26 && x.t < SPLIT_Q3_26], ['Q3_26', (x) => x.t >= SPLIT_Q3_26]]) {
    const lt = f.filter((x) => fn(x) && x.fng !== null && x.fng < 40);
    const ge = f.filter((x) => fn(x) && x.fng !== null && x.fng >= 40);
    simpsonFng[eName] = {
      lt40: lt.length ? { n: lt.length, tot: r3(mean(lt.map((x) => x.tot))), dir: r3(mean(lt.map((x) => x.dir))) } : null,
      ge40: ge.length ? { n: ge.length, tot: r3(mean(ge.map((x) => x.tot))), dir: r3(mean(ge.map((x) => x.dir))) } : null,
    };
  }
  const pf3 = pfSim(f, 0.03, false);
  const pfGe40 = pfSim(f.filter((x) => x.fng !== null && x.fng >= 40), 0.03, false);
  const mVals = Object.values(pf3.monthlyUsd);
  return {
    evalMins: S.evalMins, raw: S.raw, ep: S.ep, fills: f.length, coins: coins.size, days: days.size,
    fillsPer2Days: r2((f.length / 454) * 2),
    wrPct: r2((f.filter((x) => x.tot > 0).length / f.length) * 100),
    slPct: r2((f.filter((x) => x.rsn === 'SL').length / f.length) * 100),
    avgTotPct: r3(mean(f.map((x) => x.tot))), avgDirPct: r3(mean(f.map((x) => x.dir))), avgFundPct: r3(mean(f.map((x) => x.fund))),
    avg2xPct: r3(mean(f.map((x) => x.tot2x))),
    avgMaePct: r2(mean(f.map((x) => x.mae))), avgMfePct: r2(mean(f.map((x) => x.mfe))),
    dayT_Tot: r2(tOf([...days.values()].map(([s, , c]) => s / c))),
    dayT_Dir: r2(tOf([...days.values()].map(([, s, c]) => s / c))),
    pf3pct: pf3, pf3pct_2x: pfSim(f, 0.03, true), pf3pct_exT10: pfSim(f, 0.03, false, new Set(top10)),
    pf3pct_fngGe40: pfGe40,
    pf5pct: pfSim(f, 0.05, false),
    monthly30dStats: mVals.length ? { nMonths: mVals.length, posMonths: mVals.filter((v) => v > 0).length, minPct: r2(Math.min(...mVals) / 10), medPct: r2([...mVals].sort((a, b) => a - b)[mVals.length >> 1] / 10), maxPct: r2(Math.max(...mVals) / 10) } : null,
    top10Coins: top10,
    eras: { H2_25: era((x) => x.t < SPLIT_H1_26), H1_26: era((x) => x.t >= SPLIT_H1_26 && x.t < SPLIT_Q3_26), Q3_26: era((x) => x.t >= SPLIT_Q3_26) },
    fngSplit40: { lt40: fngSp((v) => v < 40), ge40: fngSp((v) => v >= 40) },
    simpsonFng40ByEra: simpsonFng,
    invertedShort: S.inv.length ? { n: S.inv.length, tot: r3(mean(S.inv.map((x) => x.tot))), dir: r3(mean(S.inv.map((x) => x.dir))), fund: r3(mean(S.inv.map((x) => x.fund))) } : null,
    actualCliffDeferrals: {
      triggered: S.cliff.length, missed: S.cliff.filter((x) => x.missed).length,
      avgOrig: cv.length ? r3(mean(cv.map((x) => x.origTot))) : null,
      avgDef: cv.length ? r3(mean(cv.map((x) => x.defTot))) : null,
      avgDelta: cv.length ? r3(mean(cv.map((x) => x.defTot - x.origTot))) : null,
    },
  };
}

const out = {
  lab: 'long_trigger_lab_r18_master_1m',
  span: ['2025-07-01T00:00Z', '2026-09-27T18:14Z'],
  featureParity: {
    exact1m: ['klines1m OHLC/baseVol/takerBuyBaseVol', 'dynamic 1/2/4/8h funding ts+rate'],
    coarseCausal: ['oi1h (h:55 causal)', 'BTCUSDT klines15m (closed)', 'fng (1d lag)'],
    unavailableExposed: ['book1m/L2', 'mark1m (1m close proxy at settlement min)', 'index1m', 'aggTrades(100)', 'spot1m (0.72*perp fallback inside V1M_LIVE_072 only)'],
  },
  trialLedgerUpdate: { previousGlobal: 679, newMechanisms: 4, conservativeGlobal: 683, previousLong: 548, newLong: 552 },
  dataAudit,
  elapsedSec: r2((Date.now() - tStart) / 1000),
  arms: Object.fromEntries(ARMS.map((k) => [k, summarizeArm(k, stats[k])])),
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

console.log('\n=== R18 MASTER 15-MONTH EXACT 1-MINUTE SUMMARY ===');
console.log('AUDIT:', JSON.stringify(dataAudit), `elapsed=${out.elapsedSec}s`);
for (const k of ARMS) {
  const s = out.arms[k];
  if (!s.fills) { console.log(`${k.padEnd(28)} | fills=0`); continue; }
  console.log(`${k.padEnd(28)} | ep=${String(s.ep).padStart(5)} fills=${String(s.fills).padStart(5)}(${s.fillsPer2Days}/2d) c=${s.coins} WR=${s.wrPct}% SL=${s.slPct}% | tot=${s.avgTotPct}%(d=${s.avgDirPct}% f=${s.avgFundPct}%) t=${s.dayT_Tot}/${s.dayT_Dir} | PF3=$${s.pf3pct.finalEq}(dd${s.pf3pct.maxDdPct}%,k=${s.pf3pct.kill}) 2x=$${s.pf3pct_2x.finalEq} exT10=$${s.pf3pct_exT10.finalEq} PF5=$${s.pf5pct.finalEq}`);
  console.log(`   ERAS: H2_25=${s.eras.H2_25?.tot}% H1_26=${s.eras.H1_26?.tot}% Q3_26=${s.eras.Q3_26?.tot}% | FNG<40=${s.fngSplit40.lt40?.tot}% >=40=${s.fngSplit40.ge40?.tot}% (PF_ge40=$${s.pf3pct_fngGe40.finalEq},k=${s.pf3pct_fngGe40.kill}) | SHRT=${s.invertedShort?.tot}% | cliff=${JSON.stringify(s.actualCliffDeferrals)}`);
}
