/**
 * phase213_01_exante_carry_15m_1m.mjs — R19 Ex-Ante 8h-Normalized Squeeze-Carry Lab (15M, 178c, 93.5M 1m Bars)
 *
 * Bridges ChatGPT's R17/R18 discovery (extreme negative funding squeeze-carry + ex-funding 1m cliff)
 * straight to our #27-#29 Carry+CVD and CORE25 laws — with ZERO lookahead and brutal honesty:
 *   - Strictly causal 8h-normalized prevFund8hEq = prevFund * (8 / ivHours) across 1/2/4/8h schedules!
 *   - Minute-bucket funding dedupe (fixes +3..16ms jitter dupes) & 0 conflicts verified.
 *   - Causal -55m oi1h key (fixes 55m lookahead trap).
 *   - BTCUSDT loaded separately (never through isExcludedLongSym) for BTC-hedged carry sleeves.
 *   - Exact 1m intrabar SL-before-TP execution, exact 1m funding-flip dynamic exits, and fixed-qty accounting.
 *   - Synchronized hourly adverse-low 15% permanent MTM kill + drop1/3/5/10 + 2x stress + day-clustered t.
 *   - Zero edits to any live, locked, or vanilla_timing_lab file.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { M1, M15, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../vanilla_timing_lab/long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const OUT_DIR = path.resolve('research/phase213_r19_exante_squeeze_carry_lab');
fs.mkdirSync(OUT_DIR, { recursive: true });
const OUT_JSON = path.join(OUT_DIR, 'r19_15m_1m_results.json');

const T0 = Date.UTC(2025, 6, 1, 0, 0, 0);
const T_END = Date.UTC(2026, 8, 28, 0, 0, 0);
const MAX_M = Math.round((T_END - T0) / M1);
const MAX_H = Math.ceil(MAX_M / 60) + 4;
const SPLIT_H1_26 = Date.UTC(2026, 0, 1, 0, 0, 0);
const SPLIT_Q3_26 = Date.UTC(2026, 6, 1, 0, 0, 0);

const FEE_RT = 0.004; // 0.40% RT taker+slip
const SL_OVER = 0.02; // 2.0% SL overshoot
const STD_IVS = [1, 2, 4, 8];

const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const METRICS_DIRS = ['token_scanner_2025_h2/metrics_h2_2025', 'token_scanner_2026_h1/metrics_h1', 'token_scanner_90d_oos/metrics90d'];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];

function loadFundingMerged(sym) {
  const fMap = new Map(), bad = new Set();
  let conflicts = 0;
  for (const fd of FUND_DIRS) {
    const p = path.join(C, fd, `${sym}.json`);
    if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!Array.isArray(raw)) continue;
    for (const e of raw) {
      const rt = Array.isArray(e) ? Number(e[0]) : Number(e?.time);
      const rr = Array.isArray(e) ? Number(e[1]) : Number(e?.rate);
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.15)) continue;
      const bk = Math.round(rt / M1) * M1; // minute-bucket ms-jitter dedupe!
      if (fMap.has(bk)) {
        if (Math.abs(fMap.get(bk) - rr) > 1e-8) { bad.add(bk); conflicts++; }
      } else fMap.set(bk, rr);
    }
  }
  for (const ck of bad) fMap.delete(ck);
  const arr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  return { arr, minTs: arr.length ? arr[0][0] : Infinity, maxTs: arr.length ? arr[arr.length - 1][0] : -Infinity, conflicts };
}

function norm8hRate(fArr, idx) {
  if (idx < 0 || idx >= fArr.length) return { rate: null, ivH: null, rate8h: null };
  const [ts, rate] = fArr[idx];
  if (idx === 0) return { rate, ivH: null, rate8h: null };
  const dtH = (ts - fArr[idx - 1][0]) / HOUR;
  if (!(dtH > 0.7 && dtH <= 10.5)) return { rate, ivH: null, rate8h: null };
  // Snap to closest standard perp funding interval (1/2/4/8h)
  let ivH = 8, bestD = Infinity;
  for (const s of STD_IVS) { const d = Math.abs(dtH - s); if (d < bestD) { bestD = d; ivH = s; } }
  if (bestD > 0.35) return { rate, ivH: null, rate8h: null };
  return { rate, ivH, rate8h: rate * (8 / ivH) };
}

// 1. Load BTCUSDT klines15m + BTC funding SEPARATELY (never through isExcludedLongSym!)
const btcLen = Math.ceil(MAX_M / 15) + 200;
const btcOpen15 = new Float64Array(btcLen).fill(NaN);
const btcClose15 = new Float64Array(btcLen).fill(NaN);
for (const sub of ['token_scanner_2025_h2', 'token_scanner_2026_h1', 'token_scanner_90d_oos']) {
  const p = path.join(C, sub, 'klines15m/BTCUSDT.json');
  if (!fs.existsSync(p)) continue;
  for (const r of JSON.parse(fs.readFileSync(p, 'utf8'))) {
    if (r[0] >= CUTOFF_MS || !(r[1] > 0 && r[4] > 0)) continue;
    const ki = Math.round((r[0] - T0) / M15);
    if (ki >= 0 && ki < btcLen) { btcOpen15[ki] = r[1]; btcClose15[ki] = r[4]; }
  }
}
const btcFund = loadFundingMerged('BTCUSDT');
function btcLegReturn(entryTs, exitTs, btcSide /* -1 short BTC hedge, +1 long BTC hedge */, feeRt) {
  const i0 = Math.floor((entryTs - T0) / M15);
  const i1 = Math.floor((exitTs - T0) / M15);
  const p0 = i0 >= 0 && i0 < btcLen ? (btcOpen15[i0] > 0 ? btcOpen15[i0] : btcClose15[i0]) : NaN;
  const p1 = i1 >= 0 && i1 < btcLen ? (btcOpen15[i1] > 0 ? btcOpen15[i1] : btcClose15[i1]) : NaN;
  if (!(p0 > 0 && p1 > 0)) return null;
  let fPct = 0;
  let lo = 0, hi = btcFund.arr.length - 1, pos = btcFund.arr.length;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (btcFund.arr[mid][0] >= entryTs) { pos = mid; hi = mid - 1; } else lo = mid + 1; }
  for (let j = pos; j < btcFund.arr.length && btcFund.arr[j][0] < exitTs; j++) {
    const [ft, fr] = btcFund.arr[j];
    const kfi = Math.floor((ft - T0) / M15);
    const mp = kfi >= 0 && kfi < btcLen && btcClose15[kfi] > 0 ? btcClose15[kfi] : p0;
    fPct += (-btcSide) * (mp / p0) * fr * 100;
  }
  const gross = btcSide * ((p1 - p0) / p0) * 100;
  const fee = (feeRt / 2) * 100 + (feeRt / 2) * (p1 / p0) * 100;
  return { gross, fund: fPct, fee, net: gross - fee + fPct };
}

// 2. Load lagged FNG (>= 1d lag, strict null != 0!)
const fngRaw = JSON.parse(fs.readFileSync(path.join(C, 'frontier_data/fng.json'), 'utf8'))
  .filter((r) => Array.isArray(r) && r[0] < CUTOFF_MS && r[1] !== null && r[1] !== undefined && r[1] !== '' && Number.isFinite(Number(r[1])));
const getLagFng = (ts) => {
  const lim = ts - DAY; let lo = 0, hi = fngRaw.length - 1, b = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fngRaw[mid][0] <= lim) { b = fngRaw[mid]; lo = mid + 1; } else hi = mid - 1; }
  return b ? Number(b[1]) : null;
};

// 3. Discover unique non-equity coins
const coinSet = new Set();
for (const cd of CHUNK_DIRS) {
  if (!fs.existsSync(cd.dir)) continue;
  for (const f of fs.readdirSync(cd.dir)) {
    const sym = f.replace(/\.json(\.gz)?$/, '');
    if (!isExcludedLongSym(sym)) coinSet.add(sym);
  }
}
const allSyms = [...coinSet].sort();

function loadCoin(sym) {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  const bv = new Float64Array(MAX_M).fill(NaN), tbb = new Float64Array(MAX_M).fill(NaN);
  let minIdx = MAX_M, maxIdx = 0, rowsLoaded = 0, wick2x = 0;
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
      o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; bv[idx] = r[5]; tbb[idx] = Math.min(r[6], r[5]);
      if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx;
      rowsLoaded++;
    }
  }
  const oi1h = new Float64Array(MAX_H).fill(NaN);
  for (const md of METRICS_DIRS) {
    const p = path.join(C, md, `${sym}.json`);
    if (!fs.existsSync(p)) continue;
    const mp = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (mp.oi1h) {
      for (const [tsStr, val] of Object.entries(mp.oi1h)) {
        const hi = Math.round((Number(tsStr) - T0) / HOUR);
        if (hi >= 0 && hi < MAX_H && val > 0) oi1h[hi] = Number(val);
      }
    }
  }
  const fund = loadFundingMerged(sym);
  return { o, h, l, c, bv, tbb, oi1h, minIdx, maxIdx, rowsLoaded, wick2x, fund };
}

const getOiCausal = (d, mIdx, backH = 0) => {
  const execTs = T0 + (mIdx + 1) * M1;
  const hTs = Math.floor((execTs - 55 * M1) / HOUR) * HOUR - backH * HOUR;
  const hi = Math.round((hTs - T0) / HOUR);
  return (hi >= 0 && hi < MAX_H && d.oi1h[hi] > 0) ? d.oi1h[hi] : NaN;
};

function simCarry1m(d, entryIdx, { side = 1, maxHoldM = 2880, slFrac = 0.15, fFlipThr8h = null, feeRt = FEE_RT, slOver = SL_OVER, btcHedge = false, recordMtm = false } = {}) {
  if (entryIdx < 0 || entryIdx + 60 >= MAX_M) return null;
  const ep = d.o[entryIdx];
  if (!(ep > 0 && d.bv[entryIdx] > 0)) return null;
  const entryTs = T0 + entryIdx * M1;
  const endLim = Math.min(MAX_M - 1, entryIdx + maxHoldM);
  const slPx = slFrac > 0 ? (side === 1 ? ep * (1 - slFrac) : ep * (1 + slFrac)) : 0;

  let lo = 0, hi = d.fund.arr.length - 1, fPos = d.fund.arr.length;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (d.fund.arr[mid][0] >= entryTs) { fPos = mid; hi = mid - 1; } else lo = mid + 1; }

  let exitIdx = endLim, exitPx = NaN, reason = 'TIME';
  let fPtr = fPos, cumFundPct = 0;
  const mtmPts = recordMtm ? [] : null;
  let lastMtmH = entryIdx;

  for (let k = entryIdx; k < endLim; k++) {
    const op = d.o[k], hiP = d.h[k], loP = d.l[k], clP = d.c[k];
    if (!(op > 0 && loP > 0 && hiP >= loP)) return null;

    const kTs = T0 + k * M1;
    // Settle funding event at exact minute kTs (before exit check at k+1; skip if already filled out)
    while (fPtr < d.fund.arr.length && d.fund.arr[fPtr][0] <= kTs) {
      const [ft, fr] = d.fund.arr[fPtr];
      if (ft >= entryTs) {
        const fIdx = Math.round((ft - T0) / M1);
        const mp = fIdx >= 0 && fIdx < MAX_M && d.c[fIdx] > 0 ? d.c[fIdx] : op;
        cumFundPct += (-side) * (mp / ep) * fr * 100;
        // Dynamic funding-flip exit right AFTER settlement prints weak/flipped funding!
        if (fFlipThr8h !== null && k > entryIdx) {
          const nf = norm8hRate(d.fund.arr, fPtr);
          if (nf.rate8h !== null && (side === 1 ? nf.rate8h > fFlipThr8h : nf.rate8h < fFlipThr8h)) {
            if (k + 1 < MAX_M && d.o[k + 1] > 0) {
              exitIdx = k + 1; exitPx = d.o[k + 1]; reason = 'FUND_FLIP';
              break;
            }
          }
        }
      }
      fPtr++;
    }
    if (reason === 'FUND_FLIP') break;

    if (slPx > 0 && side === 1 && loP <= slPx) {
      exitPx = Math.min(op, slPx) * (1 - slOver); exitIdx = k + 1; reason = 'SL'; break;
    }
    if (slPx > 0 && side === -1 && hiP >= slPx) {
      exitPx = Math.max(op, slPx) * (1 + slOver); exitIdx = k + 1; reason = 'SL'; break;
    }
    if (recordMtm && k - lastMtmH >= 60) {
      const advPx = side === 1 ? loP : hiP;
      mtmPts.push([T0 + (k + 1) * M1, side * ((advPx - ep) / ep) * 100 + cumFundPct]);
      lastMtmH = k;
    }
  }
  if (!(exitPx > 0)) {
    exitPx = d.o[exitIdx] > 0 ? d.o[exitIdx] : d.c[Math.max(entryIdx, exitIdx - 1)];
    if (!(exitPx > 0)) return null;
  }
  const exitTs = T0 + exitIdx * M1;
  if (!(d.fund.minTs <= entryTs && d.fund.maxTs >= exitTs)) return null;

  const grossPct = side * ((exitPx - ep) / ep) * 100;
  const feePct = (feeRt / 2) * 100 + (feeRt / 2) * (exitPx / ep) * 100;
  let dirNet = grossPct - feePct;
  let fundPct = cumFundPct;
  let tot = dirNet + fundPct;
  let btcNet = 0;

  if (btcHedge) {
    const bh = btcLegReturn(entryTs, exitTs, -side, feeRt);
    if (!bh) return null;
    btcNet = bh.net;
    dirNet = (dirNet + bh.gross - bh.fee) * 0.5;
    fundPct = (fundPct + bh.fund) * 0.5;
    tot = (tot + bh.net) * 0.5; // $100 slot split $50 perp + $50 BTC hedge -> exact 1.0x gross!
  }
  return { entryTs, exitTs, reason, grossPct, feePct, dirNet, fundPct, tot, btcNet, mtmPts };
}

const ARMS = [
  { id: 'EXANTE_F50_48H',       side: 1,  maxH: 48, sl: 0.15, thr8h: -0.0050, op: 'le', cdM: 1440 },
  { id: 'EXANTE_F100_48H',      side: 1,  maxH: 48, sl: 0.15, thr8h: -0.0100, op: 'le', cdM: 1440 },
  { id: 'EXANTE_F200_48H',      side: 1,  maxH: 48, sl: 0.15, thr8h: -0.0200, op: 'le', cdM: 1440 },
  { id: 'EXANTE_F200_72H_SL25', side: 1,  maxH: 72, sl: 0.25, thr8h: -0.0200, op: 'le', cdM: 1440 },
  { id: 'EXANTE_F200_FFLIP',    side: 1,  maxH: 96, sl: 0.25, thr8h: -0.0200, op: 'le', cdM: 1440, fFlip: -0.0020 },
  { id: 'EXANTE_F100_FFLIP',    side: 1,  maxH: 96, sl: 0.25, thr8h: -0.0100, op: 'le', cdM: 1440, fFlip: -0.0020 },
  { id: 'EXANTE_F100_CVD14POS', side: 1,  maxH: 48, sl: 0.15, thr8h: -0.0100, op: 'le', cdM: 1440, reqCvd14: true },
  { id: 'EXANTE_F100_OI_UP',    side: 1,  maxH: 48, sl: 0.15, thr8h: -0.0100, op: 'le', cdM: 1440, reqOiUp: true },
  { id: 'EXANTE_F100_DR0',      side: 1,  maxH: 48, sl: 0.15, thr8h: -0.0100, op: 'le', cdM: 1440, reqDr0: true },
  { id: 'EXANTE_F100_FNG40',    side: 1,  maxH: 48, sl: 0.15, thr8h: -0.0100, op: 'le', cdM: 1440, reqFng40: true },
  { id: 'EXANTE_F100_BTC_HDG',  side: 1,  maxH: 48, sl: 0.15, thr8h: -0.0100, op: 'le', cdM: 1440, btcHedge: true },
  { id: 'EXANTE_F200_BTC_FFL',  side: 1,  maxH: 96, sl: 0.25, thr8h: -0.0200, op: 'le', cdM: 1440, fFlip: -0.0020, btcHedge: true },
  { id: 'EXANTE_F100_SHORT_INV',side: -1, maxH: 48, sl: 0.15, thr8h: -0.0100, op: 'le', cdM: 1440 },
  { id: 'EXANTE_POS100_SHORT',  side: -1, maxH: 48, sl: 0.15, thr8h:  0.0100, op: 'ge', cdM: 1440 },
  { id: 'EXANTE_POS100_BTC_HDG',side: -1, maxH: 48, sl: 0.15, thr8h:  0.0100, op: 'ge', cdM: 1440, btcHedge: true },
];

const resultsByArm = Object.fromEntries(ARMS.map((a) => [a.id, []]));
const cliffStats = Object.fromEntries(ARMS.map((a) => [a.id, { n: 0, orig: [], def: [] }]));
let coinsProcessed = 0, totalBars = 0, totalConflicts = 0;
const tStart = Date.now();

console.log(`Running phase213 R19 ex-ante 8h-normalized squeeze-carry across ${allSyms.length} coins...`);
for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci];
  const d = loadCoin(sym);
  if (d.rowsLoaded < 5000 || d.fund.arr.length < 10) continue;
  coinsProcessed++; totalBars += d.rowsLoaded; totalConflicts += d.fund.conflicts;

  // O(1) prefix sums for qv, exact taker imbalance (2*tbb - bv)/bv weighted equally per minute -> daily avg!
  const qvP = new Float64Array(MAX_M + 1);
  const imbP = new Float64Array(MAX_M + 1);
  const cntP = new Int32Array(MAX_M + 1);
  for (let i = d.minIdx; i <= d.maxIdx; i++) {
    const valid = d.c[i] > 0 && d.bv[i] > 0;
    qvP[i + 1] = qvP[i] + (valid ? d.bv[i] * d.c[i] : 0);
    imbP[i + 1] = imbP[i] + (valid ? (2 * d.tbb[i] - d.bv[i]) / d.bv[i] : 0);
    cntP[i + 1] = cntP[i] + (valid ? 1 : 0);
  }
  const winQv = (a, b) => qvP[b + 1] - qvP[a];
  const winImb = (a, b) => { const cnt = cntP[b + 1] - cntP[a]; return cnt > 0 ? (imbP[b + 1] - imbP[a]) / cnt : NaN; };

  const lastCd = Object.fromEntries(ARMS.map((a) => [a.id, -999999]));
  const sM = Math.max(2885, d.minIdx + 2885);
  const eM = Math.min(MAX_M - 120, d.maxIdx - 2);
  let fPtr = 0;

  // Evaluate at every exact 15m boundary (100% causal bar-close -> next 1m open fill!)
  const first15 = Math.ceil(sM / 15) * 15;
  for (let m = first15; m <= eM; m += 15) {
    if (!(d.c[m] > 0 && d.bv[m] > 0)) continue;
    const barCloseTs = T0 + (m + 1) * M1;
    while (fPtr < d.fund.arr.length && d.fund.arr[fPtr][0] <= barCloseTs) fPtr++;
    if (fPtr === 0) continue;
    const prevTs = d.fund.arr[fPtr - 1][0];
    if (barCloseTs - prevTs > 10.5 * HOUR) continue;
    const nf = norm8hRate(d.fund.arr, fPtr - 1);
    if (nf.rate8h === null) continue;
    // Fast skip if neither extreme negative nor extreme positive!
    if (nf.rate8h > -0.0050 && nf.rate8h < 0.0100) continue;

    const qv24 = winQv(m - 1439, m);
    if (qv24 < 5_000_000) continue;

    let cvd14 = null, oiChg4 = null, dRet24 = null, fng = null;
    for (const a of ARMS) {
      if (m - lastCd[a.id] < a.cdM) continue;
      if (a.op === 'le' ? !(nf.rate8h <= a.thr8h) : !(nf.rate8h >= a.thr8h)) continue;
      if (a.reqCvd14) {
        if (cvd14 === null) {
          const st14 = Math.max(d.minIdx, m - 14 * 1440 + 1);
          cvd14 = winImb(st14, m);
        }
        if (!(Number.isFinite(cvd14) && cvd14 > 0)) continue;
      }
      if (a.reqOiUp) {
        if (oiChg4 === null) {
          const oi0 = getOiCausal(d, m, 0), oi4 = getOiCausal(d, m, 4);
          oiChg4 = oi0 > 0 && oi4 > 0 ? (oi0 - oi4) / oi4 : NaN;
        }
        if (!(Number.isFinite(oiChg4) && oiChg4 >= 0.02)) continue;
      }
      if (a.reqDr0) {
        if (dRet24 === null) {
          const c0 = d.c[m], c24 = d.c[m - 1440], c48 = m >= 2880 ? d.c[m - 2880] : NaN;
          dRet24 = c0 > 0 && c24 > 0 && c48 > 0 ? ((c0 - c24) / c24) - ((c24 - c48) / c48) : NaN;
        }
        if (!(Number.isFinite(dRet24) && dRet24 < 0)) continue;
      }
      if (a.reqFng40) {
        if (fng === null) fng = getLagFng(barCloseTs);
        if (!(fng !== null && fng >= 40)) continue;
      }

      const sim = simCarry1m(d, m + 1, { side: a.side, maxHoldM: a.maxH * 60, slFrac: a.sl, fFlipThr8h: a.fFlip ?? null, feeRt: FEE_RT, slOver: SL_OVER, btcHedge: Boolean(a.btcHedge), recordMtm: true });
      if (!sim) continue;
      lastCd[a.id] = m;
      const sim2x = simCarry1m(d, m + 1, { side: a.side, maxHoldM: a.maxH * 60, slFrac: a.sl, fFlipThr8h: a.fFlip ?? null, feeRt: FEE_RT * 2, slOver: SL_OVER * 2, btcHedge: Boolean(a.btcHedge), recordMtm: false });
      resultsByArm[a.id].push({
        sym, t: sim.entryTs, exitTs: sim.exitTs, rsn: sim.reason, ivH: nf.ivH, r8hBps: r2(nf.rate8h * 10000),
        qv24: Math.round(qv24), tot: r3(sim.tot), dir: r3(sim.dirNet), fund: r3(sim.fundPct),
        tot2x: sim2x ? r3(sim2x.tot) : r3(sim.tot), mtmPts: sim.mtmPts
      });
    }
  }
  if ((ci + 1) % 30 === 0 || ci === allSyms.length - 1) {
    console.log(`  [${ci + 1}/${allSyms.length}] ${((Date.now() - tStart) / 1000).toFixed(0)}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | F50=${resultsByArm.EXANTE_F50_48H.length} F100=${resultsByArm.EXANTE_F100_48H.length} F200=${resultsByArm.EXANTE_F200_48H.length} POS100=${resultsByArm.EXANTE_POS100_SHORT.length}`);
  }
}

// Portfolio simulator with TRUE hourly adverse-low 15% MTM kill + qv24-desc deterministic tie-break!
function pfSim(list, slotFrac = 0.05, use2x = false, drop = new Set()) {
  const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t || b.qv24 - a.qv24 || a.sym.localeCompare(b.sym));
  let eq = 1000, peak = 1000, maxDd = 0, kill = false, n = 0;
  const open = [], byMonth = {};
  const checkMtmAt = (ts) => {
    let unr = 0;
    for (const op of open) {
      const pts = op.mtmPts;
      if (!pts || !pts.length) continue;
      let val = 0;
      for (let i = pts.length - 1; i >= 0; i--) { if (pts[i][0] <= ts) { val = pts[i][1]; break; } }
      unr += (1000 * slotFrac) * (val / 100);
    }
    const mtm = eq + unr;
    if (mtm > peak) peak = mtm;
    const dd = peak > 0 ? ((peak - mtm) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
    if (mtm <= 850 || dd >= 15) kill = true;
  };
  const closeTo = (lim) => {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= lim) {
      const c = open.shift();
      checkMtmAt(c.exitTs);
      const pnl = (1000 * slotFrac) * ((use2x ? c.tot2x : c.tot) / 100);
      eq += pnl;
      const ym = new Date(c.exitTs).toISOString().slice(0, 7);
      byMonth[ym] = (byMonth[ym] || 0) + pnl;
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (dd > maxDd) maxDd = dd;
      if (eq <= 850 || dd >= 15) kill = true;
    }
  };
  for (const tr of f) {
    closeTo(tr.t);
    checkMtmAt(tr.t);
    if (kill || open.length >= Math.round(1 / slotFrac) || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  closeTo(Infinity);
  return { n, finalEq: r2(eq), maxDdPct: r2(maxDd), kill, posMonths: Object.values(byMonth).filter((v) => v > 0).length, nMonths: Object.keys(byMonth).length };
}

const summary = { lab: 'phase213_r19_exante_squeeze_carry_15m_1m', coinsProcessed, totalBars, totalConflicts, elapsedSec: r2((Date.now() - tStart) / 1000), arms: {} };
console.log('\n=== PHASE 213 / R19: EX-ANTE 8H-NORMALIZED SQUEEZE-CARRY (15M, 178c, 1m exact + MTM15 kill) ===');
for (const a of ARMS) {
  const f = resultsByArm[a.id];
  if (!f.length) { summary.arms[a.id] = { fills: 0 }; console.log(`${a.id.padEnd(22)} | fills=0`); continue; }
  const days = new Map(), coins = new Map();
  for (const x of f) {
    const dy = Math.floor(x.t / DAY); let b = days.get(dy); if (!b) { b = [0, 0, 0]; days.set(dy, b); }
    b[0] += x.tot; b[1] += x.dir; b[2]++;
    coins.set(x.sym, (coins.get(x.sym) || 0) + x.tot * 0.5);
  }
  const rankedCoins = [...coins.entries()].sort((u, v) => v[1] - u[1]).map(([s]) => s);
  const tOf = (arr) => (arr.length >= 2 && std(arr) > 0 ? mean(arr) / (std(arr) / Math.sqrt(arr.length)) : null);
  const era = (fn) => { const s = f.filter(fn); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dir))), fund: r3(mean(s.map((x) => x.fund))) } : null; };
  const pf5 = pfSim(f, 0.05, false);
  const pf5_2x = pfSim(f, 0.05, true);
  const pf5_d1 = pfSim(f, 0.05, false, new Set(rankedCoins.slice(0, 1)));
  const pf5_d3 = pfSim(f, 0.05, false, new Set(rankedCoins.slice(0, 3)));
  const pf5_d5 = pfSim(f, 0.05, false, new Set(rankedCoins.slice(0, 5)));
  const pf5_d10 = pfSim(f, 0.05, false, new Set(rankedCoins.slice(0, 10)));
  const pf3 = pfSim(f, 0.03, false);
  const sObj = {
    fills: f.length, coins: coins.size, days: days.size,
    wrPct: r2((f.filter((x) => x.tot > 0).length / f.length) * 100),
    slPct: r2((f.filter((x) => x.rsn === 'SL').length / f.length) * 100),
    fflipPct: r2((f.filter((x) => x.rsn === 'FUND_FLIP').length / f.length) * 100),
    avgTot: r3(mean(f.map((x) => x.tot))), avgDir: r3(mean(f.map((x) => x.dir))), avgFund: r3(mean(f.map((x) => x.fund))),
    avg2x: r3(mean(f.map((x) => x.tot2x))),
    dayT_Tot: r2(tOf([...days.values()].map(([s, , c]) => s / c))),
    dayT_Dir: r2(tOf([...days.values()].map(([, s, c]) => s / c))),
    pf5, pf5_2x, pf5_d1, pf5_d3, pf5_d5, pf5_d10, pf3,
    top5Coins: rankedCoins.slice(0, 5),
    eras: { H2_25: era((x) => x.t < SPLIT_H1_26), H1_26: era((x) => x.t >= SPLIT_H1_26 && x.t < SPLIT_Q3_26), Q3_26: era((x) => x.t >= SPLIT_Q3_26) }
  };
  summary.arms[a.id] = sObj;
  console.log(`${a.id.padEnd(22)} | n=${String(sObj.fills).padStart(4)}(${sObj.coins}c) WR=${sObj.wrPct}% SL=${sObj.slPct}% FF=${sObj.fflipPct}% | tot=${sObj.avgTot}%(d=${sObj.avgDir}% f=${sObj.avgFund}%) t=${sObj.dayT_Tot}/${sObj.dayT_Dir} | PF5=$${pf5.finalEq}(dd${pf5.maxDdPct}%,k=${pf5.kill}) 2x=$${pf5_2x.finalEq} d1=$${pf5_d1.finalEq} d3=$${pf5_d3.finalEq} d5=$${pf5_d5.finalEq} d10=$${pf5_d10.finalEq}`);
  console.log(`   ERAS: H2_25=${sObj.eras.H2_25?.tot}%(n=${sObj.eras.H2_25?.n||0}) H1_26=${sObj.eras.H1_26?.tot}%(n=${sObj.eras.H1_26?.n||0}) Q3_26=${sObj.eras.Q3_26?.tot}%(n=${sObj.eras.Q3_26?.n||0}) | mo=${pf5.posMonths}/${pf5.nMonths} | top5=${sObj.top5Coins.join(',')}`);
}
fs.writeFileSync(OUT_JSON, JSON.stringify(summary, null, 2) + '\n');
console.log(`\nSaved ${OUT_JSON} (${summary.elapsedSec}s)`);
