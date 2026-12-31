/**
 * 01_run_r19_exante_carry_1m_15m.mjs — R19 Cycle 1:
 *   EX-ANTE 8h-NORMALIZED NEGATIVE-FUNDING CARRY & FLOW + LIQUIDATION FLUSH
 *   15-Month Exact 1-MINUTE Replay (178 non-equity coins, ~93.5M 1m bars)
 *
 * Fixes ALL 4 Dot QA catches from R18 (OWNER_QUANT_RESEARCH_JOURNAL.md 20:36 AST):
 *   1) Pre-cooldown / pre-occupancy `raw` and `ep` counters (true signal funnel!).
 *   2) Missing future sim outcome NEVER clears cooldown/occupancy (locks CD + counts `censoredMissing`).
 *   3) `sim2x` NEVER falls back to `sim.tot` (`null` + `censored2x` counter!).
 *   4) ZERO future `nextFt` peeking: uses causal `estNextFt = prevFt + prevIntervalHrs * HOUR`
 *      and logs `scheduleSwitchCount` when actual historical next settlement differed!
 *   5) EXACT 1-MINUTE synchronized portfolio MTM kill (`15%` permanent!) — BOTH:
 *      - `mtmClose1m`: live 1m close mark-to-market + entryFee at entry + accrued fund at settlement min + exitFee at exit
 *      - `mtmWorstLow1m`: conservative simultaneous worst-1m-low mark-to-market
 *      (Zero approximation: stores exact per-minute Float32 return envelope for candidate trades.)
 *
 * Feature disclosure (ZERO invented parity):
 *   - Exact 1m: klines1m [o,h,l,c,bv,tbb], dynamic 1/2/4/8h funding ts+rate (causal prevNorm8h!)
 *   - Coarse causal: fng (>=1d lag), BTC klines15m (closed, telemetry only; no BTC 1m in vault!)
 *   - Unavailable exposed: mark1m (uses 1m close at exact settlement minute), spot1m, book1m/L2, index1m
 *
 * Preregistered arms (+6 trials -> 684->690 global, 553->559 Long; CTRL_NEUTRAL_1M is +0 control):
 *   - C1_EXANTE_RAW_30BP        : prevNorm8h <= -0.003, 48h, -15% SL, 48h CD (Long)
 *   - C2_EXANTE_RAW_80BP        : prevNorm8h <= -0.008, 48h, -15% SL, 48h CD (Long)
 *   - C3_EXANTE_SQUEEZE_FLOW    : prevNorm8h <= -0.004, ret60m>0, q1>=0.15, qv1>=1.5*avgQv60, 48h, -15% SL, 12h CD (Long)
 *   - C4_EXANTE_PERSIST2_40BP   : prevNorm8h <= -0.004 & prev2Norm8h <= -0.004 & prev<=prev2*0.7 (not collapsing), 48h, -15% SL, 48h CD (Long)
 *   - C5_EXANTE_FADE_SHORT_40BP : SHORT: prevNorm8h <= -0.004 & ret4h >= +0.10 & q1 <= -0.15, 48h, -15% SL, 12h CD (Short, pays carry!)
 *   - C6_LIQ_FLUSH_RECLAIM_LONG : NO fund filter: ret15m<=-0.05, qv1>=4*avgQv60, clv>=0.65, c>o, 12h, -10% SL, 6h CD (Long)
 *   - CTRL_NEUTRAL_FLOW_1M      : CONTROL (+0): |prevNorm8h| <= 0.0002 + same C3 flow gate, 48h, -15% SL, 24h CD (Long)
 *
 * Usage: nice -n 15 node --max-old-space-size=384 01_run_r19_exante_carry_1m_15m.mjs [--max-coins=N] [--out=path]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { M1, M15, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const args = process.argv.slice(2);
const maxCoinsArg = args.find((a) => a.startsWith('--max-coins='));
const MAX_COINS = maxCoinsArg ? Number(maxCoinsArg.split('=')[1]) : Infinity;
const outArg = args.find((a) => a.startsWith('--out='));
const OUT = outArg ? outArg.split('=')[1] : 'research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle1_15m_results.json';
const TRADE_DUMP = OUT.replace(/\.json$/, '_trades.jsonl');
const SCRATCH_MTM = OUT.replace(/\.json$/, '_mtm.bin');

const C = path.join(os.homedir(), 'token_scanner_cache');
const T0 = Date.UTC(2025, 6, 1, 0, 0, 0);
const T_END = Date.UTC(2026, 8, 28, 0, 0, 0);
const MAX_M = Math.round((T_END - T0) / M1); // 653,760
const SPLIT_H1_26 = Date.UTC(2026, 0, 1, 0, 0, 0);
const SPLIT_Q3_26 = Date.UTC(2026, 6, 1, 0, 0, 0);
const FEE_RT = 0.004;
const SL_OVER = 0.02;

const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];

// BTCUSDT 15m strictly closed (telemetry regime split only; NOT claimed as 1m!)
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
  const ki = Math.floor((mIdx + 1) / 15) - 1;
  if (ki < 96 || ki >= btcK15Len) return NaN;
  const cN = btcClose15[ki], cP = btcClose15[ki - 96];
  return (cN > 0 && cP > 0) ? (cN - cP) / cP : NaN;
};

// Lagged FNG (>= 1d)
const fngRaw = JSON.parse(fs.readFileSync(path.join(C, 'frontier_data/fng.json'), 'utf8')).filter((r) => r[0] < CUTOFF_MS);
const getLagFng = (ts) => {
  const lim = ts - DAY; let lo = 0, hi = fngRaw.length - 1, b = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fngRaw[mid][0] <= lim) { b = fngRaw[mid]; lo = mid + 1; } else hi = mid - 1; }
  return b ? b[1] : null;
};

// Discover non-equity coins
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
      const r = arr[i], t = r[0];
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
    o, h, l, c, bv, tbb, minIdx, maxIdx, rowsLoaded, deadBars, wick2x,
    fund: { arr: fArr, minTs: fArr.length ? fArr[0][0] : Infinity, maxTs: fArr.length ? fArr[fArr.length - 1][0] : -Infinity, fConflicts },
  };
}

// Simulate trade with optional exact 1m MTM trajectory capture!
// Returns null if any required bar/funding is missing (never fabricates outcomes!).
function sim1mExact(d, entryIdx, maxHold, slFrac, side = 1, feeRt = FEE_RT, slOver = SL_OVER, recordMtm = false) {
  if (entryIdx < 0 || entryIdx + maxHold >= MAX_M) return null;
  const ep = d.o[entryIdx];
  if (!(ep > 0 && d.bv[entryIdx] > 0)) return null;
  const entryTs = T0 + entryIdx * M1;
  const slPx = side === 1 ? ep * (1 - slFrac) : ep * (1 + slFrac);
  let exitIdx = entryIdx + maxHold, exitPx = d.o[exitIdx], reason = 'TIME';
  if (!(exitPx > 0)) return null;

  // Binary search first funding event >= entryTs
  let fLo = 0, fHi = d.fund.arr.length - 1, fPos = d.fund.arr.length;
  while (fLo <= fHi) { const mid = (fLo + fHi) >> 1; if (d.fund.arr[mid][0] >= entryTs) { fPos = mid; fHi = mid - 1; } else fLo = mid + 1; }
  // Verify funding covers the maximum possible window upfront? Better: verify up to realized exitTs!

  const closeCurve = recordMtm ? new Float32Array(maxHold) : null;
  const lowCurve = recordMtm ? new Float32Array(maxHold) : null;
  let mae = 0, mfe = 0, cumFundPct = 0, fp = fPos;
  const entryFeePct = (feeRt / 2) * 100;
  let exitBar = maxHold - 1;

  for (let i = 0; i < maxHold; i++) {
    const k = entryIdx + i;
    const op = d.o[k], lo = d.l[k], hi = d.h[k], cl = d.c[k];
    if (!(op > 0 && lo > 0 && hi >= lo && cl > 0)) return null;
    const barTs = T0 + k * M1;
    // Settle funding events occurring at barTs (exact minute!)
    while (fp < d.fund.arr.length && d.fund.arr[fp][0] <= barTs) {
      const [ft, fr] = d.fund.arr[fp];
      if (ft >= entryTs) {
        const fIdx = Math.round((ft - T0) / M1);
        const mp = (fIdx >= 0 && fIdx < MAX_M && d.c[fIdx] > 0) ? d.c[fIdx] : NaN;
        if (!(mp > 0)) return null;
        cumFundPct += (-side) * (mp / ep) * fr * 100;
      }
      fp++;
    }
    const loR = side === 1 ? (lo - ep) / ep : (ep - hi) / ep;
    const hiR = side === 1 ? (hi - ep) / ep : (ep - lo) / ep;
    const clR = side === 1 ? (cl - ep) / ep : (ep - cl) / ep;
    if (loR < mae) mae = loR; if (hiR > mfe) mfe = hiR;
    if (recordMtm) {
      closeCurve[i] = clR * 100 - entryFeePct + cumFundPct;
      lowCurve[i] = loR * 100 - entryFeePct + cumFundPct;
    }
    if ((side === 1 && lo <= slPx) || (side === -1 && hi >= slPx)) {
      exitPx = side === 1 ? Math.min(op, slPx) * (1 - slOver) : Math.max(op, slPx) * (1 + slOver);
      exitIdx = k + 1; reason = 'SL'; exitBar = i;
      if (recordMtm) {
        const slRet = side * ((exitPx - ep) / ep) * 100 - entryFeePct - (feeRt / 2) * (exitPx / ep) * 100 + cumFundPct;
        closeCurve[i] = slRet;
        lowCurve[i] = Math.min(lowCurve[i], slRet);
      }
      break;
    }
  }
  const exitTs = T0 + exitIdx * M1;
  // Require continuous funding vault coverage across [entryTs, exitTs]
  if (!(d.fund.minTs <= entryTs && d.fund.maxTs >= exitTs)) return null;
  // Catch any funding event strictly between last bar start and exitTs (for TIME exit)
  while (fp < d.fund.arr.length && d.fund.arr[fp][0] < exitTs) {
    const [ft, fr] = d.fund.arr[fp];
    if (ft >= entryTs) {
      const fIdx = Math.round((ft - T0) / M1);
      const mp = (fIdx >= 0 && fIdx < MAX_M && d.c[fIdx] > 0) ? d.c[fIdx] : NaN;
      if (!(mp > 0)) return null;
      cumFundPct += (-side) * (mp / ep) * fr * 100;
    }
    fp++;
  }
  const grossPct = side * ((exitPx - ep) / ep) * 100;
  const feePct = entryFeePct + (feeRt / 2) * (exitPx / ep) * 100;
  const nBars = exitBar + 1;
  return {
    entryIdx, exitIdx, entryTs, exitTs, reason,
    grossPct, fundPct: cumFundPct, dirNet: grossPct - feePct, tot: grossPct - feePct + cumFundPct,
    maePct: mae * 100, mfePct: mfe * 100, nBars,
    closeCurve: recordMtm ? closeCurve.subarray(0, nBars) : null,
    lowCurve: recordMtm ? lowCurve.subarray(0, nBars) : null,
  };
}

// Deterministic FNV-1a tie-break hash (never alphabetical!)
function fnv1a(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const ARM_CFG = {
  C1_EXANTE_RAW_30BP:        { side: 1,  hold: 2880, sl: 0.15, cd: 2880, isCtrl: false },
  C2_EXANTE_RAW_80BP:        { side: 1,  hold: 2880, sl: 0.15, cd: 2880, isCtrl: false },
  C3_EXANTE_SQUEEZE_FLOW:    { side: 1,  hold: 2880, sl: 0.15, cd: 720,  isCtrl: false },
  C4_EXANTE_PERSIST2_40BP:   { side: 1,  hold: 2880, sl: 0.15, cd: 2880, isCtrl: false },
  C5_EXANTE_FADE_SHORT_40BP: { side: -1, hold: 2880, sl: 0.15, cd: 720,  isCtrl: false },
  C6_LIQ_FLUSH_RECLAIM_LONG: { side: 1,  hold: 720,  sl: 0.10, cd: 360,  isCtrl: false },
  CTRL_NEUTRAL_FLOW_1M:      { side: 1,  hold: 2880, sl: 0.15, cd: 1440, isCtrl: true  },
};
const ARMS = Object.keys(ARM_CFG);

const stats = Object.fromEntries(ARMS.map((k) => [k, {
  evalMins: 0, raw: 0, ep: 0, cdBlocked: 0, occBlocked: 0, censoredMissing: 0, censored2x: 0,
  cliffTriggered: 0, cliffMissed: 0, cliffDeltas: [], scheduleSwitchMisses: 0,
  fills: [], inv: [],
}]));
const dataAudit = { coinsProcessed: 0, totalBars: 0, totalDeadBars: 0, totalWick2x: 0, totalFundConflicts: 0 };

const tradeFd = fs.openSync(TRADE_DUMP, 'w');
const mtmFd = fs.openSync(SCRATCH_MTM, 'w');
let mtmByteOff = 0;
const tStart = Date.now();

console.log(`Running R19 Cycle 1 (ex-ante carry + flush, exact 1m + exact 1m MTM kill) across ${allSyms.length} coins...`);

for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci];
  const d = loadCoin(sym);
  if (d.rowsLoaded < 5000) continue;
  dataAudit.coinsProcessed++; dataAudit.totalBars += d.rowsLoaded; dataAudit.totalDeadBars += d.deadBars;
  dataAudit.totalWick2x += d.wick2x; dataAudit.totalFundConflicts += d.fund.fConflicts;

  const sM = Math.max(1450, d.minIdx + 1450);
  const eM = Math.min(MAX_M - 2882, d.maxIdx - 2);
  if (sM >= eM) continue;

  const qvP = new Float64Array(MAX_M + 1);
  for (let i = d.minIdx; i <= d.maxIdx; i++) {
    const qv = (d.c[i] > 0 && d.bv[i] > 0) ? d.bv[i] * d.c[i] : 0;
    qvP[i + 1] = qvP[i] + qv;
  }
  const winQv = (st, en) => qvP[en + 1] - qvP[st];

  let fPtr = 0;
  const cs = Object.fromEntries(ARMS.map((k) => [k, { lastCd: -999999, busyUntil: -1, prevRaw: false }]));

  for (let m = sM; m <= eM; m++) {
    const cm = d.c[m], om = d.o[m], hm = d.h[m], lm = d.l[m], bvm = d.bv[m];
    if (!(cm > 0 && bvm > 0)) continue;
    const barCloseTs = T0 + (m + 1) * M1;
    while (fPtr < d.fund.arr.length && d.fund.arr[fPtr][0] <= barCloseTs) fPtr++;

    // STRICTLY CAUSAL 8h-normalized funding rate from last 2 ALREADY-OBSERVED settlements!
    let prevNorm8h = null, prev2Norm8h = null, prevIvHrs = null, prevFt = null;
    if (fPtr >= 2) {
      prevFt = d.fund.arr[fPtr - 1][0];
      const prev2Ft = d.fund.arr[fPtr - 2][0];
      const iv = (prevFt - prev2Ft) / HOUR;
      if (iv >= 0.9 && iv <= 8.5 && (barCloseTs - prevFt) <= (iv * HOUR + 15 * M1)) {
        prevIvHrs = iv;
        prevNorm8h = d.fund.arr[fPtr - 1][1] * (8 / iv);
        if (fPtr >= 3) {
          const iv2 = (prev2Ft - d.fund.arr[fPtr - 3][0]) / HOUR;
          if (iv2 >= 0.9 && iv2 <= 8.5) prev2Norm8h = d.fund.arr[fPtr - 2][1] * (8 / iv2);
        }
      }
    }

    const q1 = (2 * d.tbb[m] - bvm) / bvm;
    const clv = hm > lm ? (cm - lm) / (hm - lm) : 0.5;
    const avgQv60 = winQv(m - 60, m - 1) / 60;
    const qv1 = bvm * cm;
    const qv24 = winQv(m - 1439, m);

    // PRE-COOLDOWN, PRE-OCCUPANCY SIGNAL EVALUATION (FIXES Dot QA Catch #1!)
    const hit = {};
    if (prevNorm8h !== null) {
      if (prevNorm8h <= -0.003) hit.C1_EXANTE_RAW_30BP = true;
      if (prevNorm8h <= -0.008) hit.C2_EXANTE_RAW_80BP = true;
      if (prevNorm8h <= -0.004 && d.c[m - 60] > 0 && cm > d.c[m - 60] && q1 >= 0.15 && avgQv60 > 0 && qv1 >= 1.5 * avgQv60) {
        hit.C3_EXANTE_SQUEEZE_FLOW = true;
      }
      if (prevNorm8h <= -0.004 && prev2Norm8h !== null && prev2Norm8h <= -0.004 && prevNorm8h <= prev2Norm8h * 0.7) {
        hit.C4_EXANTE_PERSIST2_40BP = true;
      }
      if (prevNorm8h <= -0.004 && d.c[m - 240] > 0 && (cm - d.c[m - 240]) / d.c[m - 240] >= 0.10 && q1 <= -0.15) {
        hit.C5_EXANTE_FADE_SHORT_40BP = true;
      }
      if (Math.abs(prevNorm8h) <= 0.0002 && d.c[m - 60] > 0 && cm > d.c[m - 60] && q1 >= 0.15 && avgQv60 > 0 && qv1 >= 1.5 * avgQv60) {
        hit.CTRL_NEUTRAL_FLOW_1M = true;
      }
    }
    if (d.c[m - 15] > 0 && (cm - d.c[m - 15]) / d.c[m - 15] <= -0.05 && avgQv60 > 0 && qv1 >= 4.0 * avgQv60 && clv >= 0.65 && cm > om) {
      hit.C6_LIQ_FLUSH_RECLAIM_LONG = true;
    }

    for (const k of ARMS) {
      const S = stats[k], st = cs[k], cfg = ARM_CFG[k];
      S.evalMins++;
      if (!hit[k]) { st.prevRaw = false; continue; }
      S.raw++;
      if (!st.prevRaw) S.ep++;
      st.prevRaw = true;

      if (m < st.busyUntil) { S.occBlocked++; continue; }
      if (m - st.lastCd < cfg.cd) { S.cdBlocked++; continue; }

      // LOCK cooldown & conservative occupancy BEFORE checking future outcome (FIXES Dot QA Catch #2!)
      st.lastCd = m;
      st.busyUntil = m + 1 + cfg.hold;

      // Record exact 1m MTM curves for 100% of C1..C6 trades (skip huge CTRL to keep scratch <= ~120MB!)
      const recMtm = k !== 'CTRL_NEUTRAL_FLOW_1M';
      const sim = sim1mExact(d, m + 1, cfg.hold, cfg.sl, cfg.side, FEE_RT, SL_OVER, recMtm);
      if (!sim) { S.censoredMissing++; continue; }
      st.busyUntil = sim.exitIdx; // actual exit once known

      // sim2x: NO silent fallback to sim.tot (FIXES Dot QA Catch #3!)
      const sim2x = sim1mExact(d, m + 1, cfg.hold, cfg.sl, cfg.side, FEE_RT * 2, SL_OVER * 2, false);
      if (!sim2x) S.censored2x++;

      // Write compact Float32 MTM arrays [closeCurve, lowCurve] to scratch binary
      let mtmOff = -1, mtmLen = 0;
      if (sim.closeCurve && sim.lowCurve) {
        mtmOff = mtmByteOff;
        mtmLen = sim.nBars;
        const b1 = Buffer.from(sim.closeCurve.buffer, sim.closeCurve.byteOffset, sim.nBars * 4);
        const b2 = Buffer.from(sim.lowCurve.buffer, sim.lowCurve.byteOffset, sim.nBars * 4);
        fs.writeSync(mtmFd, b1);
        fs.writeSync(mtmFd, b2);
        mtmByteOff += (b1.length + b2.length);
      }

      // Causal inferred next settlement check (NO peeking at actual nextFt! FIXES Dot QA Catch #4!)
      let cliffFlag = false;
      if (prevNorm8h !== null && prevNorm8h <= -0.0005 && prevFt !== null && prevIvHrs !== null) {
        const estNextFt = prevFt + Math.round(prevIvHrs) * HOUR;
        const fillTs = T0 + (m + 1) * M1;
        if (fillTs >= estNextFt - M1 && fillTs < estNextFt + M1) {
          cliffFlag = true;
          S.cliffTriggered++;
          // Check post-hoc how accurate the causal inferred schedule was (audit only!)
          const actualNext = fPtr < d.fund.arr.length ? d.fund.arr[fPtr][0] : null;
          if (actualNext === null || Math.abs(actualNext - estNextFt) > 2 * M1) S.scheduleSwitchMisses++;
          // Re-simulate at FRESH estNextFt + 1m open (never reusing old quote!)
          const defIdx = Math.round((estNextFt + M1 - T0) / M1);
          const sd = sim1mExact(d, defIdx, cfg.hold, cfg.sl, cfg.side, FEE_RT, SL_OVER, false);
          if (!sd) S.cliffMissed++;
          else S.cliffDeltas.push(sd.tot - sim.tot);
        }
      }

      // Inverted side check
      const inv = sim1mExact(d, m + 1, cfg.hold, cfg.sl, -cfg.side, FEE_RT, SL_OVER, false);
      if (inv) S.inv.push({ tot: inv.tot, dir: inv.dirNet, fund: inv.fundPct });

      const rec = {
        arm: k, sym, t: sim.entryTs, exitTs: sim.exitTs, entryIdx: sim.entryIdx, exitIdx: sim.exitIdx,
        rsn: sim.reason, side: cfg.side,
        tot: r3(sim.tot), dir: r3(sim.dirNet), fund: r3(sim.fundPct),
        tot2x: sim2x ? r3(sim2x.tot) : null,
        mae: r2(sim.maePct), mfe: r2(sim.mfePct),
        prevN8: prevNorm8h !== null ? r3(prevNorm8h * 100) : null,
        prevIv: prevIvHrs !== null ? Math.round(prevIvHrs) : null,
        qv24M: r2(qv24 / 1e6),
        fng: getLagFng(sim.entryTs),
        btcR24: Number.isFinite(getBtcRet24(m)) ? r2(getBtcRet24(m) * 100) : null,
        tieHash: fnv1a(`${sym}:${sim.entryTs}:${k}`),
        cliff: cliffFlag,
        mtmOff, mtmLen,
      };
      S.fills.push(rec);
      const { mtmOff: _o, mtmLen: _l, tieHash: _th, ...dumpRec } = rec;
      fs.writeSync(tradeFd, JSON.stringify(dumpRec) + '\n');
    }
  }
  if ((ci + 1) % 25 === 0 || ci === allSyms.length - 1) {
    console.log(`  [${ci + 1}/${allSyms.length}] ${((Date.now() - tStart) / 1000) | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | mtmBin=${(mtmByteOff / 1e6).toFixed(1)}MB | C1=${stats.C1_EXANTE_RAW_30BP.fills.length} C2=${stats.C2_EXANTE_RAW_80BP.fills.length} C3=${stats.C3_EXANTE_SQUEEZE_FLOW.fills.length} C4=${stats.C4_EXANTE_PERSIST2_40BP.fills.length} C5=${stats.C5_EXANTE_FADE_SHORT_40BP.fills.length} C6=${stats.C6_LIQ_FLUSH_RECLAIM_LONG.fills.length} CTRL=${stats.CTRL_NEUTRAL_FLOW_1M.fills.length}`);
  }
}
fs.closeSync(tradeFd);
fs.closeSync(mtmFd);

// Exact 1-MINUTE synchronized portfolio MTM replay (permanent 15% kill checked EVERY SINGLE MINUTE!)
const mtmReadFd = fs.openSync(SCRATCH_MTM, 'r');
function readCurves(off, len) {
  const buf = Buffer.allocUnsafe(len * 8);
  fs.readSync(mtmReadFd, buf, 0, len * 8, off);
  const close = new Float32Array(len), low = new Float32Array(len);
  for (let i = 0; i < len; i++) { close[i] = buf.readFloatLE(i * 4); low[i] = buf.readFloatLE((len + i) * 4); }
  return { close, low };
}

function pfSimExact1mMtm(list, slotPct = 0.03, useWorstLow = false, drop = new Set()) {
  // Deterministic tie-break: timestamp ASC, then FNV-1a hash ASC (never alphabetical!)
  const f = list.filter((x) => !drop.has(x.sym) && x.mtmOff >= 0).sort((a, b) => a.entryIdx - b.entryIdx || a.tieHash - b.tieHash);
  const skippedNoMtm = list.filter((x) => !drop.has(x.sym) && x.mtmOff < 0).length;
  if (!f.length) return { n: 0, skippedNoMtm, finalEq: 1000, retPct: 0, maxDdPct: 0, kill: false, killTs: null, monthlyUsd: {} };
  const slotUsd = 1000 * slotPct;
  let realizedEq = 1000, peakCloseEq = 1000, maxDd = 0, kill = false, killTs = null, n = 0;
  let open = []; // { tr, close, low }
  const byMonth = {};
  let ptr = 0, curMin = f[0].entryIdx;
  const maxMin = f.reduce((mx, x) => Math.max(mx, x.exitIdx), curMin);

  while (curMin <= maxMin && (ptr < f.length || open.length > 0)) {
    // Fast-forward idle gaps!
    if (open.length === 0 && ptr < f.length && curMin < f[ptr].entryIdx) curMin = f[ptr].entryIdx;
    // 1. Settle trades exiting at or before curMin
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].tr.exitIdx <= curMin) {
        const pnl = slotUsd * (open[i].tr.tot / 100);
        realizedEq += pnl;
        const ym = new Date(open[i].tr.exitTs).toISOString().slice(0, 7);
        byMonth[ym] = (byMonth[ym] || 0) + pnl;
        open.splice(i, 1);
      }
    }
    // 2. Open eligible new entries starting at curMin (if NOT killed!)
    while (ptr < f.length && f[ptr].entryIdx === curMin) {
      const tr = f[ptr++];
      if (kill || open.length >= 20 || open.some((p) => p.tr.sym === tr.sym)) continue;
      const curves = readCurves(tr.mtmOff, tr.mtmLen);
      open.push({ tr, close: curves.close, low: curves.low });
      n++;
    }
    // 3. Exact 1-MINUTE synchronized mark-to-market equity check!
    // Worst-low mode measures simultaneous 1m lows against the CLOSE peak (strictly conservative!).
    let unrlClose = 0, unrlLow = 0;
    for (let i = 0; i < open.length; i++) {
      const p = open[i];
      const off = curMin - p.tr.entryIdx;
      const idx = off >= 0 ? Math.min(off, p.tr.mtmLen - 1) : 0;
      unrlClose += slotUsd * (p.close[idx] / 100);
      unrlLow += slotUsd * (p.low[idx] / 100);
    }
    const mtmCloseEq = realizedEq + unrlClose;
    if (mtmCloseEq > peakCloseEq) peakCloseEq = mtmCloseEq;
    const mtmEq = useWorstLow ? (realizedEq + unrlLow) : mtmCloseEq;
    const dd = peakCloseEq > 0 ? ((peakCloseEq - mtmEq) / peakCloseEq) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
    if (!kill && (mtmEq <= 850 || dd >= 15)) {
      kill = true;
      killTs = new Date(T0 + curMin * M1).toISOString();
      // Flatten all open positions immediately at current minute close (conservative kill!)
      for (const p of open) {
        const off = Math.min(Math.max(0, curMin - p.tr.entryIdx), p.tr.mtmLen - 1);
        const flatPct = p.close[off] - (FEE_RT / 2) * 100;
        const pnl = slotUsd * (flatPct / 100);
        realizedEq += pnl;
        const ym = new Date(T0 + curMin * M1).toISOString().slice(0, 7);
        byMonth[ym] = (byMonth[ym] || 0) + pnl;
      }
      open = [];
      break;
    }
    curMin++;
  }
  return {
    n, skippedNoMtm, finalEq: r2(realizedEq), retPct: r2(((realizedEq - 1000) / 1000) * 100),
    maxDdPct: r2(maxDd), kill, killTs,
    monthlyUsd: Object.fromEntries(Object.entries(byMonth).map(([k, v]) => [k, r2(v)])),
  };
}

// Closed-trade 2x stress portfolio (no MTM curve stored for 2x, explicit label!)
function pfSim2xClosed(list, slotPct = 0.03) {
  const f = list.filter((x) => x.tot2x !== null).sort((a, b) => a.t - b.t || a.tieHash - b.tieHash);
  let eq = 1000, peak = 1000, maxDd = 0, kill = false, n = 0; const open = [];
  for (const tr of f) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.t) {
      const c = open.shift(); eq += (1000 * slotPct) * (c.tot2x / 100);
      if (eq > peak) peak = eq; const dd = ((peak - eq) / peak) * 100;
      if (dd > maxDd) maxDd = dd; if (eq <= 850 || dd >= 15) kill = true;
    }
    if (kill || open.length >= 20 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  while (open.length) {
    const c = open.shift(); eq += (1000 * slotPct) * (c.tot2x / 100);
    if (eq > peak) peak = eq; const dd = ((peak - eq) / peak) * 100;
    if (dd > maxDd) maxDd = dd; if (eq <= 850 || dd >= 15) kill = true;
  }
  return { n, finalEq: r2(eq), maxDdPct: r2(maxDd), kill };
}

function summarize(k, S) {
  const f = S.fills;
  const funnel = {
    evalMins: S.evalMins, rawSignalsPreGate: S.raw, epPreGate: S.ep,
    occBlocked: S.occBlocked, cdBlocked: S.cdBlocked,
    censoredMissingOutcome: S.censoredMissing, censored2x: S.censored2x,
    fills: f.length, fillsPer2Days: r2((f.length / 454) * 2),
  };
  if (!f.length) return { funnel, note: 'ZERO_FILLS' };
  const days = new Map(), coins = new Map();
  for (const x of f) {
    const dy = Math.floor(x.t / DAY); let b = days.get(dy); if (!b) { b = [0, 0, 0]; days.set(dy, b); }
    b[0] += x.tot; b[1] += x.dir; b[2]++;
    coins.set(x.sym, (coins.get(x.sym) || 0) + x.tot * 0.30);
  }
  const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
  const topSorted = [...coins.entries()].sort((a, b) => b[1] - a[1]);
  const top10 = topSorted.slice(0, 10).map(([s]) => s);
  const era = (fn) => { const s = f.filter(fn); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dir))), fund: r3(mean(s.map((x) => x.fund))) } : null; };
  const ivSp = (ivVal) => { const s = f.filter((x) => x.prevIv === ivVal); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dir))), fund: r3(mean(s.map((x) => x.fund))) } : null; };
  const valid2x = f.filter((x) => x.tot2x !== null);
  const pf3Close = pfSimExact1mMtm(f, 0.03, false);
  const pf3Low = pfSimExact1mMtm(f, 0.03, true);
  const pf5Close = pfSimExact1mMtm(f, 0.05, false);
  const mVals = Object.values(pf3Close.monthlyUsd);
  return {
    funnel,
    coins: coins.size, days: days.size,
    wrPct: r2((f.filter((x) => x.tot > 0).length / f.length) * 100),
    slPct: r2((f.filter((x) => x.rsn === 'SL').length / f.length) * 100),
    avgTotPct: r3(mean(f.map((x) => x.tot))), avgDirPct: r3(mean(f.map((x) => x.dir))), avgFundPct: r3(mean(f.map((x) => x.fund))),
    medTotPct: r3(median(f.map((x) => x.tot))),
    avg2xPct: valid2x.length ? r3(mean(valid2x.map((x) => x.tot2x))) : null,
    avgMaePct: r2(mean(f.map((x) => x.mae))), avgMfePct: r2(mean(f.map((x) => x.mfe))),
    medQv24M: r2(median(f.map((x) => x.qv24M))),
    dayT_Tot: r2(tOf([...days.values()].map(([s, , c]) => s / c))),
    dayT_Dir: r2(tOf([...days.values()].map(([, s, c]) => s / c))),
    pf3_mtmClose1m: pf3Close,
    pf3_mtmWorstLow1m: pf3Low,
    pf5_mtmClose1m: pf5Close,
    pf3_2xClosed: pfSim2xClosed(f, 0.03),
    pf3_drop1: pfSimExact1mMtm(f, 0.03, false, new Set(topSorted.slice(0, 1).map(([s]) => s))),
    pf3_drop3: pfSimExact1mMtm(f, 0.03, false, new Set(topSorted.slice(0, 3).map(([s]) => s))),
    pf3_drop5: pfSimExact1mMtm(f, 0.03, false, new Set(topSorted.slice(0, 5).map(([s]) => s))),
    pf3_drop10: pfSimExact1mMtm(f, 0.03, false, new Set(top10)),
    top10CoinsUsd30: topSorted.slice(0, 10).map(([s, u]) => [s, r2(u)]),
    monthly30dStats: mVals.length ? { nMonths: mVals.length, posMonths: mVals.filter((v) => v > 0).length, minPct: r2(Math.min(...mVals) / 10), medPct: r2(median(mVals) / 10), maxPct: r2(Math.max(...mVals) / 10) } : null,
    eras: { H2_25: era((x) => x.t < SPLIT_H1_26), H1_26: era((x) => x.t >= SPLIT_H1_26 && x.t < SPLIT_Q3_26), Q3_26: era((x) => x.t >= SPLIT_Q3_26) },
    byPrevInterval: { iv1h: ivSp(1), iv2h: ivSp(2), iv4h: ivSp(4), iv8h: ivSp(8) },
    fngSplit40: {
      lt40: (() => { const s = f.filter((x) => x.fng !== null && x.fng < 40); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dir))) } : null; })(),
      ge40: (() => { const s = f.filter((x) => x.fng !== null && x.fng >= 40); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dir))) } : null; })(),
    },
    invertedSide: S.inv.length ? { n: S.inv.length, tot: r3(mean(S.inv.map((x) => x.tot))), dir: r3(mean(S.inv.map((x) => x.dir))), fund: r3(mean(S.inv.map((x) => x.fund))) } : null,
    causalCliffAudit: {
      triggered: S.cliffTriggered, missed: S.cliffMissed, scheduleSwitchMisses: S.scheduleSwitchMisses,
      avgDelta: S.cliffDeltas.length ? r3(mean(S.cliffDeltas)) : null,
    },
  };
}

const out = {
  lab: 'long_trigger_lab_r19_exante_carry_and_mtm',
  cycle: 'R19_CYCLE1_EXANTE_CARRY_AND_FLUSH_15M_EXACT_1M',
  span: ['2025-07-01T00:00Z', '2026-09-27T18:14Z'],
  qaFixesApplied: [
    'raw/ep counted BEFORE cooldown & occupancy',
    'missing future sim locks CD/occ and increments censoredMissingOutcome',
    'sim2x returns null (no silent fallback to 1x return)',
    'causal inferred next settlement estNextFt = prevFt + prevIntervalHrs (no future nextFt peek)',
    'exact 1-MINUTE synchronized portfolio MTM kill (both mtmClose1m and mtmWorstLow1m)',
    'deterministic FNV-1a tie-breaking (never alphabetical)',
  ],
  trialLedgerUpdate: { previousGlobal: 684, newMechanisms: 6, conservativeGlobal: 690, previousLong: 553, newLong: 559 },
  dataAudit,
  mtmScratchMB: r2(mtmByteOff / 1e6),
  elapsedSec: r2((Date.now() - tStart) / 1000),
  arms: Object.fromEntries(ARMS.map((k) => [k, summarize(k, stats[k])])),
};

fs.closeSync(mtmReadFd);
fs.unlinkSync(SCRATCH_MTM); // clean up binary scratch immediately after exact 1m MTM sim!
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

console.log('\n=== R19 CYCLE 1 EXACT 1-MINUTE + EXACT 1M-MTM-KILL SUMMARY ===');
console.log('AUDIT:', JSON.stringify(dataAudit), `mtmBin=${out.mtmScratchMB}MB elapsed=${out.elapsedSec}s`);
for (const k of ARMS) {
  const s = out.arms[k];
  if (!s.funnel.fills) { console.log(`${k.padEnd(26)} | raw=${s.funnel.rawSignalsPreGate} ep=${s.funnel.epPreGate} fills=0`); continue; }
  console.log(`${k.padEnd(26)} | raw=${s.funnel.rawSignalsPreGate} ep=${s.funnel.epPreGate} fills=${s.funnel.fills}(${s.funnel.fillsPer2Days}/2d, c=${s.coins}, cens=${s.funnel.censoredMissingOutcome}) WR=${s.wrPct}% SL=${s.slPct}% | tot=${s.avgTotPct}%(d=${s.avgDirPct}% f=${s.avgFundPct}%) t=${s.dayT_Tot}/${s.dayT_Dir}`);
  console.log(`   PF3_MTM_CLOSE=$${s.pf3_mtmClose1m.finalEq}(dd${s.pf3_mtmClose1m.maxDdPct}%,k=${s.pf3_mtmClose1m.kill}) | LOW=$${s.pf3_mtmWorstLow1m.finalEq}(k=${s.pf3_mtmWorstLow1m.kill}) | 2x=$${s.pf3_2xClosed.finalEq}(k=${s.pf3_2xClosed.kill}) | d1=$${s.pf3_drop1.finalEq} d3=$${s.pf3_drop3.finalEq} d10=$${s.pf3_drop10.finalEq} | PF5=$${s.pf5_mtmClose1m.finalEq}`);
  console.log(`   ERAS: H2_25=${s.eras.H2_25?.tot}%(n=${s.eras.H2_25?.n || 0}) H1_26=${s.eras.H1_26?.tot}%(n=${s.eras.H1_26?.n || 0}) Q3_26=${s.eras.Q3_26?.tot}%(n=${s.eras.Q3_26?.n || 0}) | INV=${s.invertedSide?.tot}% | cliff=${JSON.stringify(s.causalCliffAudit)}`);
}
