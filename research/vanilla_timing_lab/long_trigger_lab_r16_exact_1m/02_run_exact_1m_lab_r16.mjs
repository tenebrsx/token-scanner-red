/**
 * 02_run_exact_1m_lab_r16.mjs — 100% Exact 1-Minute Signal, Execution, Mark-Funding & Torture Lab
 *
 * Dataset: ~/token_scanner_cache/hires_s3/ (25 non-equity alts, 2026-05-15 .. 2026-12-25, 6.67M 1m bars!).
 * Zero 15m/1h approximation anywhere:
 *   - Signal evaluated strictly on closed 1m bars (m), causal book1m[<=m], index1m[<=m],
 *     and metrics5m[ts <= ts_m - 4m] (>=5m publication lag!).
 *   - Fill at EXACT next 1m open (m+1) with qv>0 & valid book guard.
 *   - Intrabar exit walks EVERY SINGLE 1m bar (stop-first conservative, gap-fill aware).
 *   - Exact fixed-qty settlement funding via mark1m[ft].o (-qty * mark1m * rate)!
 *     Any trade touching missing funding range (e.g. STGUSDT all, AXS/DYDX/TRB Dec, EPIC Oct21+, SLX May)
 *     or missing mark1m is strictly CENSORED (never substituted with 0!).
 *   - Compares 1m fill vs next-15m-boundary delayed fill (direct lead value in bps!).
 *   - Exhaustive same-minute cross-sectional mean across ALL other valid coins (zero sampling bias!).
 *
 * Trial ledger: +4 preregistered pure-1m mechanisms (671 -> 675 global, 540 -> 544 Long).
 * CAVEAT: Previously archived May-Dec 2026 data (DIAGNOSTIC_EXACT_1M_NOT_FRESH_PROMOTION).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, M15, HOUR, DAY, CUTOFF_MS, mean, median, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const HDIR = path.join(C, 'hires_s3');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r16_exact_1m/r16_exact_1m_results.json';
const VAULTS = [
  'token_scanner_2026_h1/funding',
  'token_scanner_90d_oos/funding',
  'token_scanner_90d/funding',
  'mega_7y/funding',
  'unseen_2025_2026_listings/funding',
  'token_scanner_30d_enriched',
];

const T0 = Date.UTC(2026, 4, 15, 0, 0, 0); // 2026-05-15T00:00Z
const MAX_M = 226 * 1440; // 325,440 minutes through 2026-12-26
const SPLIT_TS = Date.UTC(2026, 8, 1, 0, 0, 0); // May-Aug vs Sep-Dec 2026
const HORIZONS_M = [15, 60, 240, 720, 1440, 2880]; // 15m, 1h, 4h, 12h, 24h, 48h
const PRIMARY_H = 2880;
const SL_FRAC = 0.15;
const FEE_RT = 0.004;
const SL_OVER = 0.02;
const CD_M = 360; // 6h cooldown per coin per arm

const ARMS = [
  'T1M_A_BOOK_SWEEP_ABSORP',
  'T1M_B_LIQ_CASCADE_V_REVERSAL',
  'T1M_C_PERP_DISCOUNT_SNAPBACK',
  'T1M_D_MICRO_COIL_WHALE_DIV',
  'C_1M_SIMPLE_MOM',
];

function loadFunding(sym) {
  const mp = new Map();
  const bad = new Set();
  for (const v of VAULTS) {
    const p = path.join(C, v, `${sym}.json`);
    if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    const arr = v === 'token_scanner_30d_enriched' ? (raw.fundingArr || []) : (Array.isArray(raw) ? raw : []);
    for (const e of arr) {
      const rt = Array.isArray(e) ? Number(e[0]) : Number(e?.time);
      const rr = Array.isArray(e) ? Number(e[1]) : Number(e?.rate);
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (mp.has(bk)) { if (Math.abs(mp.get(bk) - rr) > 1e-8) bad.add(bk); } else mp.set(bk, rr);
    }
  }
  for (const ck of bad) mp.delete(ck);
  const arr = [...mp.entries()].sort((a, b) => a[0] - b[0]); // [[ts, rate]]
  return {
    arr,
    minTs: arr.length ? arr[0][0] : Infinity,
    maxTs: arr.length ? arr[arr.length - 1][0] : -Infinity,
  };
}

function loadCoinDense(sym) {
  const sDir = path.join(HDIR, sym);
  const files = fs.readdirSync(sDir).filter((f) => f.endsWith('.json')).sort();
  const o = new Float64Array(MAX_M).fill(NaN);
  const h = new Float64Array(MAX_M).fill(NaN);
  const l = new Float64Array(MAX_M).fill(NaN);
  const c = new Float64Array(MAX_M).fill(NaN);
  const qv = new Float64Array(MAX_M).fill(NaN);
  const tbq = new Float64Array(MAX_M).fill(NaN);
  const markO = new Float64Array(MAX_M).fill(NaN);
  const idxC = new Float64Array(MAX_M).fill(NaN);
  const b02 = new Float64Array(MAX_M).fill(NaN);
  const obi02 = new Float64Array(MAX_M).fill(NaN);
  const obi1 = new Float64Array(MAX_M).fill(NaN);
  const m5Len = Math.ceil(MAX_M / 5);
  const oiBase = new Float64Array(m5Len).fill(NaN);
  const lsRatio = new Float64Array(m5Len).fill(NaN); // topPosLS / globalAcctLS
  let minIdx = MAX_M, maxIdx = 0;

  for (const f of files) {
    const d = JSON.parse(fs.readFileSync(path.join(sDir, f), 'utf8'));
    for (const r of (d.klines1m || [])) {
      const idx = Math.round((r[0] - T0) / M1);
      if (idx < 0 || idx >= MAX_M || r[0] >= CUTOFF_MS) continue;
      if (!(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue; // reject bad/2x wicks
      o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; qv[idx] = r[6]; tbq[idx] = Math.min(r[9], r[6]);
      if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx;
    }
    for (const r of (d.mark1m || [])) {
      const idx = Math.round((r[0] - T0) / M1);
      if (idx >= 0 && idx < MAX_M && r[1] > 0) markO[idx] = r[1];
    }
    for (const r of (d.index1m || [])) {
      const idx = Math.round((r[0] - T0) / M1);
      if (idx >= 0 && idx < MAX_M && r[4] > 0) idxC[idx] = r[4];
    }
    for (const r of (d.book1m || [])) {
      const idx = Math.round((r[0] - T0) / M1);
      if (idx >= 0 && idx < MAX_M && r[1] >= 0 && r[2] >= 0) {
        b02[idx] = r[1]; obi02[idx] = r[7]; obi1[idx] = r[8];
      }
    }
    for (const r of (d.metrics5m || [])) {
      const mi = Math.round((r.ts - T0) / (5 * M1));
      if (mi >= 0 && mi < m5Len) {
        if (r.oiBase > 0) oiBase[mi] = r.oiBase;
        if (r.topPosLS > 0 && r.globalAcctLS > 0) lsRatio[mi] = r.topPosLS / r.globalAcctLS;
      }
    }
  }
  return { o, h, l, c, qv, tbq, markO, idxC, b02, obi02, obi1, oiBase, lsRatio, minIdx, maxIdx, m5Len };
}

// Strict causal lookup for metrics5m: require snapshot ts <= ts_m - 4m (i.e., >=5m before close ts_m+1m!), stale <= 15m
function getM5Causal(d, mIdx, backMin = 0) {
  const targetM = mIdx - backMin;
  const maxMi = Math.floor((targetM - 4) / 5);
  for (let mi = maxMi; mi >= Math.max(0, maxMi - 3); mi--) {
    if (Number.isFinite(d.oiBase[mi])) return { oi: d.oiBase[mi], ls: d.lsRatio[mi], mi };
  }
  return null;
}

function simExact1m(d, fund, entryIdx, holdM, side = 1, feeRt = FEE_RT, slOver = SL_OVER) {
  if (entryIdx < 0 || entryIdx + holdM >= MAX_M) return { status: 'CENSORED_END' };
  const entryPx = d.o[entryIdx];
  if (!(entryPx > 0 && d.qv[entryIdx] > 0)) return { status: 'CENSORED_NO_ENTRY' };
  const entryTs = T0 + entryIdx * M1;
  const stopPx = side === 1 ? entryPx * (1 - SL_FRAC) : entryPx * (1 + SL_FRAC);
  let exitIdx = entryIdx + holdM;
  let exitPx = d.o[exitIdx];
  let exitReason = 'TIME';
  if (!(exitPx > 0)) return { status: 'CENSORED_GAP_1M' };

  for (let k = entryIdx; k < entryIdx + holdM; k++) {
    const lo = d.l[k], hi = d.h[k], op = d.o[k];
    if (!(op > 0 && lo > 0 && hi >= lo)) return { status: 'CENSORED_GAP_1M' };
    if (side === 1 && lo <= stopPx) {
      exitReason = 'SL'; exitPx = Math.min(op, stopPx) * (1 - slOver); exitIdx = k + 1; break;
    }
    if (side === -1 && hi >= stopPx) {
      exitReason = 'SL'; exitPx = Math.max(op, stopPx) * (1 + slOver); exitIdx = k + 1; break;
    }
  }
  const exitTs = T0 + exitIdx * M1;
  // Require strict funding coverage across [entryTs, exitTs] (never assume missing = 0!)
  if (!(fund.minTs <= entryTs && fund.maxTs >= exitTs)) return { status: 'CENSORED_UNVERIFIED_FUNDING' };

  let lo = 0, hi = fund.arr.length - 1, pos = fund.arr.length;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fund.arr[mid][0] >= entryTs) { pos = mid; hi = mid - 1; } else lo = mid + 1; }
  let fundPct = 0, nFund = 0;
  for (let j = pos; j < fund.arr.length && fund.arr[j][0] < exitTs; j++) {
    const [ft, fr] = fund.arr[j];
    const fIdx = Math.round((ft - T0) / M1);
    const mp = (fIdx >= 0 && fIdx < MAX_M) ? d.markO[fIdx] : NaN;
    if (!(mp > 0)) return { status: 'CENSORED_MISSING_MARK1M' };
    fundPct += (-side) * (mp / entryPx) * fr * 100;
    nFund++;
  }
  const grossPct = side * ((exitPx - entryPx) / entryPx) * 100;
  const feePct = (feeRt / 2) * 100 + (feeRt / 2) * (exitPx / entryPx) * 100;
  const dirNetPct = grossPct - feePct;
  return { status: 'OK', entryIdx, exitIdx, entryTs, exitTs, exitReason, dirNetPct, fundPct, totPct: dirNetPct + fundPct, nFund };
}

function rollingMedian(arr, s, e) {
  const tmp = [];
  for (let k = s; k <= e; k++) if (Number.isFinite(arr[k])) tmp.push(arr[k]);
  if (tmp.length < 30) return NaN;
  tmp.sort((a, b) => a - b);
  const mid = tmp.length >> 1;
  return tmp.length & 1 ? tmp[mid] : (tmp[mid - 1] + tmp[mid]) / 2;
}

const syms = fs.readdirSync(HDIR).filter((s) => s.endsWith('USDT') && s !== 'BTCUSDT').sort();
const trades = Object.fromEntries(ARMS.map((k) => [k, []]));
const invTrades = Object.fromEntries(ARMS.map((k) => [k, []]));
const censCounts = Object.fromEntries(ARMS.map((k) => [k, {}]));
const neededEntryIdx = new Set(); // exact entry minutes for exhaustive same-minute benchmark!
const tmpBasis = [];

console.log(`Streaming ${syms.length} non-BTC hires_s3 alts (exact 1m bars, mark1m funding, book1m)...`);
for (const sym of syms) {
  const d = loadCoinDense(sym);
  const fund = loadFunding(sym);
  const lastCd = Object.fromEntries(ARMS.map((k) => [k, -999999]));
  const startM = Math.max(125, d.minIdx + 125);
  const endM = Math.min(MAX_M - PRIMARY_H - 2, d.maxIdx - 2);

  for (let m = startM; m <= endM; m++) {
    const cm = d.c[m], om = d.o[m], lm = d.l[m], hm = d.h[m], qvm = d.qv[m], tbqm = d.tbq[m];
    if (!(cm > 0 && qvm > 0 && Number.isFinite(d.b02[m]))) continue;
    const q1 = (2 * tbqm - qvm) / qvm;

    // Fast cheap pre-checks BEFORE computing any rolling medians!
    const preA = d.obi02[m] >= 0.25 && d.b02[m] >= 10_000 && (m - lastCd.T1M_A_BOOK_SWEEP_ABSORP >= CD_M);
    const preB = q1 >= 0.15 && cm > om && d.obi02[m] >= 0 && (hm > lm ? (cm - lm) / (hm - lm) : 0) >= 0.65 && (m - lastCd.T1M_B_LIQ_CASCADE_V_REVERSAL >= CD_M);
    const basisNow = d.idxC[m] > 0 ? (cm - d.idxC[m]) / d.idxC[m] : NaN;
    const basisPrev = d.idxC[m - 1] > 0 && d.c[m - 1] > 0 ? (d.c[m - 1] - d.idxC[m - 1]) / d.idxC[m - 1] : NaN;
    const preC = Number.isFinite(basisNow) && Number.isFinite(basisPrev) && basisPrev <= -0.0035 && basisNow > basisPrev && q1 >= 0.10 && d.b02[m] >= 10_000 && (m - lastCd.T1M_C_PERP_DISCOUNT_SNAPBACK >= CD_M);
    const preD = q1 >= 0.20 && d.b02[m] >= 10_000 && (m - lastCd.T1M_D_MICRO_COIL_WHALE_DIV >= CD_M);
    const preMom = q1 >= 0.15 && d.c[m - 15] > 0 && (cm - d.c[m - 15]) / d.c[m - 15] >= 0.015 && (m - lastCd.C_1M_SIMPLE_MOM >= CD_M);
    if (!(preA || preB || preC || preD || preMom)) continue;

    let hitA = false, hitB = false, hitC = false, hitD = false;

    if (preA) {
      let ok = true, sumQ = 0;
      for (let k = m - 9; k <= m; k++) {
        if (!(d.qv[k] > 0)) { ok = false; break; }
        sumQ += (2 * d.tbq[k] - d.qv[k]) / d.qv[k];
      }
      if (ok && sumQ / 10 <= -0.25 && d.c[m - 10] > 0) {
        const ret10 = (cm - d.c[m - 10]) / d.c[m - 10];
        if (ret10 >= -0.004 && ret10 <= 0.003) {
          const medB02 = rollingMedian(d.b02, m - 60, m - 1);
          const oiNow = getM5Causal(d, m, 0), oi15 = getM5Causal(d, m, 15);
          if (medB02 > 0 && d.b02[m] >= 1.25 * medB02 && oiNow && oi15 && oiNow.oi >= oi15.oi) hitA = true;
        }
      }
    }

    if (preB && d.o[m - 3] > 0 && d.c[m - 1] > 0) {
      const ret3 = (d.c[m - 1] - d.o[m - 3]) / d.o[m - 3];
      const minL3 = Math.min(d.l[m - 3], d.l[m - 2], d.l[m - 1]);
      if (ret3 <= -0.025 && lm >= minL3 && d.qv[m - 3] > 0 && d.qv[m - 2] > 0 && d.qv[m - 1] > 0) {
        const sumQv3 = d.qv[m - 3] + d.qv[m - 2] + d.qv[m - 1];
        const medQv = rollingMedian(d.qv, m - 63, m - 4);
        const oiNow = getM5Causal(d, m, 0), oi10 = getM5Causal(d, m, 10);
        if (medQv > 0 && sumQv3 >= 12 * medQv && oiNow && oi10 && (oiNow.oi - oi10.oi) / oi10.oi <= -0.015) hitB = true;
      }
    }

    if (preC) {
      tmpBasis.length = 0;
      for (let k = m - 121; k <= m - 2; k++) {
        if (d.c[k] > 0 && d.idxC[k] > 0) tmpBasis.push((d.c[k] - d.idxC[k]) / d.idxC[k]);
      }
      if (tmpBasis.length >= 60) {
        const bm = median(tmpBasis);
        const mad = median(tmpBasis.map((x) => Math.abs(x - bm)));
        if (basisPrev <= bm - 3 * Math.max(mad * 1.4826, 0.0002)) hitC = true;
      }
    }

    if (preD) {
      let hi30 = -Infinity, lo30 = Infinity, sumObi1 = 0, okObi = true;
      for (let k = m - 30; k < m; k++) {
        if (!(d.h[k] > 0 && d.l[k] > 0)) { hi30 = NaN; break; }
        if (d.h[k] > hi30) hi30 = d.h[k];
        if (d.l[k] < lo30) lo30 = d.l[k];
      }
      for (let k = m - 4; k <= m; k++) { if (!Number.isFinite(d.obi1[k])) { okObi = false; break; } sumObi1 += d.obi1[k]; }
      if (Number.isFinite(hi30) && d.c[m - 1] > 0 && (hi30 - lo30) / d.c[m - 1] <= 0.008 && cm > hi30 && okObi && sumObi1 / 5 >= 0.20) {
        const oiNow = getM5Causal(d, m, 0), oi30 = getM5Causal(d, m, 30);
        if (oiNow && oi30 && Number.isFinite(oiNow.ls) && oiNow.ls >= 1.15 && (oiNow.oi - oi30.oi) / oi30.oi >= 0.005) {
          const medQv = rollingMedian(d.qv, m - 60, m - 1);
          if (medQv > 0 && qvm >= 2.0 * medQv) hitD = true;
        }
      }
    }

    const hits = {
      T1M_A_BOOK_SWEEP_ABSORP: hitA,
      T1M_B_LIQ_CASCADE_V_REVERSAL: hitB,
      T1M_C_PERP_DISCOUNT_SNAPBACK: hitC,
      T1M_D_MICRO_COIL_WHALE_DIV: hitD,
      C_1M_SIMPLE_MOM: preMom,
    };

    for (const k of ARMS) {
      if (!hits[k]) continue;
      lastCd[k] = m;
      const entryIdx = m + 1;
      const p48 = simExact1m(d, fund, entryIdx, PRIMARY_H, 1, FEE_RT, SL_OVER);
      if (p48.status !== 'OK') {
        censCounts[k][p48.status] = (censCounts[k][p48.status] || 0) + 1;
        continue;
      }
      const p48_2x = simExact1m(d, fund, entryIdx, PRIMARY_H, 1, FEE_RT * 2, SL_OVER * 2);
      const next15Idx = (Math.floor(entryIdx / 15) + 1) * 15;
      const p48_15mLag = next15Idx > entryIdx ? simExact1m(d, fund, next15Idx, PRIMARY_H, 1, FEE_RT, SL_OVER) : null;
      const hs = {};
      for (const hm of HORIZONS_M) {
        const res = hm === PRIMARY_H ? p48 : simExact1m(d, fund, entryIdx, hm, 1, FEE_RT, SL_OVER);
        if (res.status === 'OK') hs[hm] = { tot: res.totPct, dir: res.dirNetPct, fund: res.fundPct };
      }
      trades[k].push({
        sym, entryIdx, exitIdx: p48.exitIdx, t: p48.entryTs, exitTs: p48.exitTs,
        b02Usd: d.b02[m], sl: p48.exitReason === 'SL',
        tot: p48.totPct, dir: p48.dirNetPct, fund: p48.fundPct,
        tot2x: p48_2x.status === 'OK' ? p48_2x.totPct : p48.totPct,
        lag15Tot: p48_15mLag && p48_15mLag.status === 'OK' ? p48_15mLag.totPct : null,
        hs,
      });
      neededEntryIdx.add(entryIdx);
      const inv = simExact1m(d, fund, entryIdx, PRIMARY_H, -1, FEE_RT, SL_OVER);
      if (inv.status === 'OK') invTrades[k].push({ tot: inv.totPct, dir: inv.dirNetPct, fund: inv.fundPct });
    }
  }
}

// Pass 2: EXHAUSTIVE exact-minute same-minute cross-sectional universe average (60m, 240m, 2880m!)
console.log(`Pass 2: Exhaustive same-minute benchmark across ${neededEntryIdx.size} unique signal minutes...`);
const univ60 = new Map(), univ240 = new Map(), univ2880 = new Map();
const addU = (mp, idx, tot, dir) => { let b = mp.get(idx); if (!b) { b = [0, 0, 0]; mp.set(idx, b); } b[0] += tot; b[1] += dir; b[2]++; };
for (const sym of syms) {
  const d = loadCoinDense(sym);
  const fund = loadFunding(sym);
  for (const eIdx of neededEntryIdx) {
    if (eIdx < d.minIdx || eIdx >= d.maxIdx) continue;
    const r48 = simExact1m(d, fund, eIdx, PRIMARY_H, 1, FEE_RT, SL_OVER);
    if (r48.status === 'OK') addU(univ2880, eIdx, r48.totPct, r48.dirNetPct);
    const r4 = simExact1m(d, fund, eIdx, 240, 1, FEE_RT, SL_OVER);
    if (r4.status === 'OK') addU(univ240, eIdx, r4.totPct, r4.dirNetPct);
    const r1 = simExact1m(d, fund, eIdx, 60, 1, FEE_RT, SL_OVER);
    if (r1.status === 'OK') addU(univ60, eIdx, r1.totPct, r1.dirNetPct);
  }
}

function portfolioSim(list, use2x = false, dropSyms = new Set()) {
  const f = list.filter((x) => !dropSyms.has(x.sym)).sort((a, b) => a.t - b.t);
  let eq = 1000, peak = 1000, maxDd = 0, killed = false, n = 0;
  const open = [];
  for (const tr of f) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.t) {
      const c = open.shift();
      eq += (use2x ? c.tot2x : c.tot) * 0.50;
      if (eq > peak) peak = eq;
      const dd = ((peak - eq) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
      if (eq <= 850 || dd >= 15) killed = true;
    }
    if (killed || open.length >= 20 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  while (open.length) {
    const c = open.shift();
    eq += (use2x ? c.tot2x : c.tot) * 0.50;
    if (eq > peak) peak = eq;
    const dd = ((peak - eq) / peak) * 100;
    if (dd > maxDd) maxDd = dd;
    if (eq <= 850 || dd >= 15) killed = true;
  }
  return { n, finalEq: r2(eq), maxDdPct: r2(maxDd), killed };
}

function summarize(name, list) {
  if (!list.length) return { n: 0, cens: censCounts[name] };
  const days = new Map(), coinPnl = new Map();
  const exU48 = [], exUDir48 = [], leadDiffs = [];
  for (const x of list) {
    const d = Math.floor(x.t / DAY);
    const u = univ2880.get(x.entryIdx);
    const exT = u ? x.tot - u[0] / u[2] : 0;
    const exD = u ? x.dir - u[1] / u[2] : 0;
    exU48.push(exT); exUDir48.push(exD);
    if (x.lag15Tot !== null) leadDiffs.push(x.tot - x.lag15Tot);
    let b = days.get(d); if (!b) { b = [0, 0, 0, 0]; days.set(d, b); }
    b[0] += x.tot; b[1] += x.dir; b[2] += exT; b[3]++;
    coinPnl.set(x.sym, (coinPnl.get(x.sym) || 0) + x.tot * 0.50);
  }
  const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
  const dTot = [...days.values()].map(([s, , , c]) => s / c);
  const dEx = [...days.values()].map(([, , s, c]) => s / c);
  const daySorted = [...days.entries()].sort((a, b) => (b[1][0] / b[1][3]) - (a[1][0] / a[1][3]));
  const dropDays = (k) => {
    const ds = new Set(daySorted.slice(0, k).map(([d]) => d));
    const rem = list.filter((x) => !ds.has(Math.floor(x.t / DAY)));
    return rem.length ? { n: rem.length, tot: r3(mean(rem.map((x) => x.tot))), dir: r3(mean(rem.map((x) => x.dir))) } : null;
  };
  const top5 = [...coinPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([s]) => s);
  const b02s = list.map((x) => x.b02Usd).sort((a, b) => a - b);
  const hsSummary = {};
  for (const hm of HORIZONS_M) {
    const sub = list.filter((x) => x.hs[hm]);
    let exS = null;
    if (hm === 60 || hm === 240 || hm === 2880) {
      const mp = hm === 60 ? univ60 : (hm === 240 ? univ240 : univ2880);
      const exs = sub.map((x) => { const u = mp.get(x.entryIdx); return u ? x.hs[hm].tot - u[0] / u[2] : null; }).filter((v) => v !== null);
      exS = exs.length ? r3(mean(exs)) : null;
    }
    hsSummary[`m${hm}`] = sub.length ? { n: sub.length, tot: r3(mean(sub.map((x) => x.hs[hm].tot))), dir: r3(mean(sub.map((x) => x.hs[hm].dir))), fund: r3(mean(sub.map((x) => x.hs[hm].fund))), exUniv: exS } : null;
  }
  const era = (fn) => { const s = list.filter(fn); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dir))) } : null; };
  const inv = invTrades[name];
  return {
    n: list.length, coins: coinPnl.size, nDays: days.size, cens: censCounts[name],
    slPct: r2((list.filter((x) => x.sl).length / list.length) * 100),
    wrPct: r2((list.filter((x) => x.tot > 0).length / list.length) * 100),
    avgTotPct: r3(mean(list.map((x) => x.tot))),
    avgDirPct: r3(mean(list.map((x) => x.dir))),
    avgFundPct: r3(mean(list.map((x) => x.fund))),
    avg2xPct: r3(mean(list.map((x) => x.tot2x))),
    exUniv48TotPct: r3(mean(exU48)),
    exUniv48DirPct: r3(mean(exUDir48)),
    dayT_Tot: r2(tOf(dTot)),
    dayT_ExUniv: r2(tOf(dEx)),
    lead1mVs15mPct: leadDiffs.length ? r3(mean(leadDiffs)) : null,
    entryB02Usd: { p10: Math.round(b02s[Math.floor(b02s.length * 0.1)] || 0), p50: Math.round(b02s[Math.floor(b02s.length * 0.5)] || 0), p90: Math.round(b02s[Math.floor(b02s.length * 0.9)] || 0) },
    dropTopDays: { d1: dropDays(1), d3: dropDays(3) },
    eras: { MAY_AUG: era((x) => x.t < SPLIT_TS), SEP_DEC: era((x) => x.t >= SPLIT_TS) },
    portfolio: portfolioSim(list, false),
    portfolio2x: portfolioSim(list, true),
    portfolioExTop5: portfolioSim(list, false, new Set(top5)),
    top5Coins: top5,
    horizons: hsSummary,
    invertedShort: inv.length ? { n: inv.length, tot: r3(mean(inv.map((x) => x.tot))), dir: r3(mean(inv.map((x) => x.dir))), fund: r3(mean(inv.map((x) => x.fund))) } : null,
  };
}

const results = Object.fromEntries(ARMS.map((k) => [k, summarize(k, trades[k])]));
fs.writeFileSync(OUT, JSON.stringify({
  lab: 'long_trigger_lab_r16_exact_1m',
  status: 'DIAGNOSTIC_EXACT_1M_MARK1M_BOOK1M_METRICS5M_NOT_FRESH_PROMOTION',
  trialLedgerUpdate: { previousGlobal: 671, newMechanisms: 4, conservativeGlobal: 675, previousLong: 540, newLong: 544 },
  results,
}, null, 2) + '\n');

console.log('\n=== R16 EXACT 1-MINUTE LAB RESULTS (48h, SL-15%, 40bps RT + 2% SL over, mark1m funding!) ===');
for (const k of ARMS) {
  const s = results[k];
  if (!s.n) { console.log(`${k.padEnd(29)} | n=0 cens=${JSON.stringify(s.cens)}`); continue; }
  console.log(`${k.padEnd(29)} | n=${String(s.n).padStart(4)} c=${String(s.coins).padStart(2)} SL=${s.slPct}% | tot=${s.avgTotPct}% (dir=${s.avgDirPct}% f=${s.avgFundPct}%) exU=${s.exUniv48TotPct}% dayT=${s.dayT_Tot}/${s.dayT_ExUniv} | 2x=${s.avg2xPct}% | lead1v15=${s.lead1mVs15mPct}% | PF=$${s.portfolio.finalEq}(k=${s.portfolio.killed}) exT5=$${s.portfolioExTop5.finalEq} | MAY_AUG=${s.eras.MAY_AUG?.tot}% SEP_DEC=${s.eras.SEP_DEC?.tot}% | SHRT=${s.invertedShort?.tot}%`);
  console.log(`   HORIZONS: m15=${s.horizons.m15?.tot}% m60=${s.horizons.m60?.tot}%(exU=${s.horizons.m60?.exUniv}%) m240=${s.horizons.m240?.tot}%(exU=${s.horizons.m240?.exUniv}%) m720=${s.horizons.m720?.tot}% m1440=${s.horizons.m1440?.tot}% | b02 p50=$${s.entryB02Usd.p50} | drop1=${s.dropTopDays.d1?.tot}% drop3=${s.dropTopDays.d3?.tot}% | cens=${JSON.stringify(s.cens)}`);
}
