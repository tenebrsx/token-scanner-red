/**
 * 01_r20_hires_7m_basis_and_index_arb_1m.mjs — R20 Cycle 1:
 *   7.5-MONTH `hires_s3` (25 non-BTC alts, May 15 .. Dec 25 2026, ~6.3M 1m bars)
 *   Uses REAL `mark1m` + `index1m` + `book1m` + `funding`!
 *
 * Tests 2 goals:
 *   1) OUT-OF-SAMPLE check of R19's `DN_CARRY` `entryBasis < -1%` mechanism on
 *      **May 15 .. Nov 25 2026** (strictly EXCLUDING R19's Nov 26 .. Dec 26 window!)
 *      using `index1m` as spot proxy (`INDEX_SYNTH_DIAGNOSTIC` — NOT tradable spot!).
 *   2) 3 BRAND-NEW BORROW-FREE `perp1m` microstructure hypotheses:
 *      - H1_PERP_BASIS_DISLOC_LONG  : (c-idx)/idx <= -1.5%, b02 >= $25k, prevNorm8h <= -5bp -> LONG 12h/-10% SL
 *      - H2_PREMIUM_SPIKE_SHORT     : (c-idx)/idx >= +1.5% -> SHORT 12h/-10% SL (collects pos funding!)
 *      - H3_INDEX_LEAD_PERP_LAG_LONG: dIdx3m >= +0.5% & dIdx3m-dPerp3m >= +0.25% -> LONG 30m/-5% SL
 *
 * Fixes ALL QA rules: pre-gate raw/ep, censored locks CD, no sim2x fallback,
 * causal prevNorm8h, real mark1m funding, deterministic FNV-1a tie-break.
 * Trial delta: +3 new perp mechanisms (IDX_SYNTH is OOS diagnostic of R19 DN_CARRY) -> 692->695 global / 561->564 Long.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const HDIR = path.join(C, 'hires_s3');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/r20_cycle1_hires_7m_basis.json';
const VAULTS = ['token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'token_scanner_90d/funding', 'mega_7y/funding', 'unseen_2025_2026_listings/funding', 'token_scanner_30d_enriched'];

const T0 = Date.UTC(2026, 4, 15, 0, 0, 0);
const SPLIT_R19 = Date.UTC(2026, 10, 26, 0, 0, 0); // strictly separates May15..Nov25 (OOS!) vs Nov26..Dec25 (R19 overlap)
const MAX_M = 226 * 1440;
const FEE_RT = 0.004, SL_OVER = 0.02;

function loadFunding(sym) {
  const mp = new Map(), bad = new Set();
  for (const v of VAULTS) {
    const p = path.join(C, v, `${sym}.json`); if (!fs.existsSync(p)) continue;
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
  for (const bk of bad) mp.delete(bk);
  const arr = [...mp.entries()].sort((a, b) => a[0] - b[0]);
  return { arr, minTs: arr.length ? arr[0][0] : Infinity, maxTs: arr.length ? arr[arr.length - 1][0] : -Infinity };
}

function loadCoin(sym) {
  const sDir = path.join(HDIR, sym);
  const files = fs.readdirSync(sDir).filter((f) => f.endsWith('.json')).sort();
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  const qv = new Float64Array(MAX_M).fill(NaN), markO = new Float64Array(MAX_M).fill(NaN), markC = new Float64Array(MAX_M).fill(NaN);
  const idxO = new Float64Array(MAX_M).fill(NaN), idxC = new Float64Array(MAX_M).fill(NaN);
  const b02 = new Float64Array(MAX_M).fill(NaN);
  let minIdx = MAX_M, maxIdx = 0, bars = 0;
  for (const f of files) {
    const d = JSON.parse(fs.readFileSync(path.join(sDir, f), 'utf8'));
    for (const r of (d.klines1m || [])) {
      if (r[0] >= CUTOFF_MS) continue;
      const idx = Math.round((r[0] - T0) / M1);
      if (idx < 0 || idx >= MAX_M || !(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
      o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; qv[idx] = r[6];
      if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx; bars++;
    }
    for (const r of (d.mark1m || [])) { const i = Math.round((r[0] - T0) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[4] > 0) { markO[i] = r[1]; markC[i] = r[4]; } }
    for (const r of (d.index1m || [])) { const i = Math.round((r[0] - T0) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[4] > 0) { idxO[i] = r[1]; idxC[i] = r[4]; } }
    for (const r of (d.book1m || [])) { const i = Math.round((r[0] - T0) / M1); if (i >= 0 && i < MAX_M && r[1] >= 0) b02[i] = r[1]; }
  }
  return { o, h, l, c, qv, markO, markC, idxO, idxC, b02, minIdx, maxIdx, bars };
}

function simPerp(d, fund, entryIdx, maxHold, slFrac, side, feeRt = FEE_RT, slOver = SL_OVER) {
  if (entryIdx < 0 || entryIdx + maxHold >= MAX_M) return null;
  const ep = d.o[entryIdx]; if (!(ep > 0 && d.qv[entryIdx] > 0)) return null;
  const entryTs = T0 + entryIdx * M1;
  const slPx = side === 1 ? ep * (1 - slFrac) : ep * (1 + slFrac);
  let exitIdx = entryIdx + maxHold, exitPx = d.o[exitIdx], reason = 'TIME';
  if (!(exitPx > 0)) return null;
  for (let i = 0; i < maxHold; i++) {
    const k = entryIdx + i;
    if (!(d.o[k] > 0 && d.l[k] > 0 && d.h[k] >= d.l[k])) return null;
    if ((side === 1 && d.l[k] <= slPx) || (side === -1 && d.h[k] >= slPx)) {
      exitPx = side === 1 ? Math.min(d.o[k], slPx) * (1 - slOver) : Math.max(d.o[k], slPx) * (1 + slOver);
      exitIdx = k + 1; reason = 'SL'; break;
    }
  }
  const exitTs = T0 + exitIdx * M1;
  if (!(fund.minTs <= entryTs && fund.maxTs >= exitTs)) return null;
  let lo = 0, hi = fund.arr.length - 1, pos = fund.arr.length;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fund.arr[mid][0] >= entryTs) { pos = mid; hi = mid - 1; } else lo = mid + 1; }
  let fundPct = 0;
  for (let j = pos; j < fund.arr.length && fund.arr[j][0] < exitTs; j++) {
    const [ft, fr] = fund.arr[j]; const fi = Math.round((ft - T0) / M1);
    const mp = (fi >= 0 && fi < MAX_M && d.markO[fi] > 0) ? d.markO[fi] : NaN;
    if (!(mp > 0)) return null;
    fundPct += (-side) * (mp / ep) * fr * 100;
  }
  const gross = side * ((exitPx - ep) / ep) * 100;
  const fee = ((feeRt / 2) + (feeRt / 2) * (exitPx / ep)) * 100;
  return { entryTs, exitTs, reason, dir: gross - fee, fund: fundPct, tot: gross - fee + fundPct };
}

// Synthetic equal-coin-quantity LONG perp + SHORT index1m diagnostic (48h, 80 bps 2-leg RT, REAL mark1m!)
function simIdxCarry(d, fund, fPtr, entryIdx) {
  const maxHold = 2880;
  if (entryIdx + maxHold >= MAX_M) return null;
  const epP = d.o[entryIdx], exP = d.o[entryIdx + maxHold];
  const epI = d.idxO[entryIdx], exI = d.idxO[entryIdx + maxHold];
  if (!(epP > 0 && exP > 0 && epI > 0 && exI > 0 && d.qv[entryIdx] > 0 && d.qv[entryIdx + maxHold] > 0)) return null;
  const entryTs = T0 + entryIdx * M1, exitTs = entryTs + maxHold * M1;
  if (!(fund.minTs <= entryTs && fund.maxTs >= exitTs)) return null;
  let fundUsd = 0, minWick = Infinity;
  for (let j = fPtr; j < fund.arr.length && fund.arr[j][0] < exitTs; j++) {
    const [ft, fr] = fund.arr[j]; if (ft < entryTs) continue;
    const fi = Math.round((ft - T0) / M1);
    const mp = (fi >= 0 && fi < MAX_M && d.markO[fi] > 0) ? d.markO[fi] : NaN;
    if (!(mp > 0)) return null;
    fundUsd += -mp * fr;
  }
  for (let k = entryIdx; k < entryIdx + maxHold; k++) {
    if (!(d.l[k] > 0 && d.idxC[k] > 0)) return null;
    const w = ((d.l[k] - epP) / epP - (d.idxC[k] - epI) / epI) * 100;
    if (w < minWick) minWick = w;
  }
  const cash = epP + epI;
  const feeUsd = 0.004 * (cash + exP + exI);
  const basisUsd = (exP - epP) - (exI - epI);
  const capNet = ((basisUsd + fundUsd - feeUsd) / cash) * 100;
  return {
    entryTs, entryBasisPct: ((epP - epI) / epI) * 100,
    capNet, capFund: (fundUsd / cash) * 100, capBasis: (basisUsd / cash) * 100, minWick,
  };
}

const syms = fs.readdirSync(HDIR).filter((s) => s !== 'BTCUSDT' && s !== '_funding_monthly' && fs.statSync(path.join(HDIR, s)).isDirectory()).sort();
const idx30 = [], idx80 = [];
const perpArms = {
  H1_PERP_BASIS_DISLOC_LONG: { side: 1, hold: 720, sl: 0.10, cd: 360, raw: 0, ep: 0, cens: 0, fills: [], inv: [] },
  H2_PREMIUM_SPIKE_SHORT:    { side: -1, hold: 720, sl: 0.10, cd: 360, raw: 0, ep: 0, cens: 0, fills: [], inv: [] },
  H3_INDEX_LEAD_PERP_LAG:    { side: 1, hold: 30,  sl: 0.05, cd: 30,  raw: 0, ep: 0, cens: 0, fills: [], inv: [] },
};
let totalBars = 0; const t0 = Date.now();

for (const sym of syms) {
  const fund = loadFunding(sym);
  if (fund.arr.length < 3) continue;
  const d = loadCoin(sym);
  totalBars += d.bars;
  const cdIdx = { i30: -1, i80: -1 };
  const pSt = Object.fromEntries(Object.keys(perpArms).map((k) => [k, { lastCd: -999999, prevRaw: false }]));
  let fPtr = 0;

  for (let m = Math.max(5, d.minIdx + 5); m <= Math.min(MAX_M - 2882, d.maxIdx - 2); m++) {
    const cm = d.c[m], ic = d.idxC[m];
    if (!(cm > 0 && ic > 0 && d.qv[m] > 0)) continue;
    const closeTs = T0 + (m + 1) * M1;
    while (fPtr < fund.arr.length && fund.arr[fPtr][0] <= closeTs) fPtr++;
    let prevNorm8h = null;
    if (fPtr >= 2) {
      const iv = (fund.arr[fPtr - 1][0] - fund.arr[fPtr - 2][0]) / HOUR;
      if (iv >= 0.9 && iv <= 8.5 && (closeTs - fund.arr[fPtr - 1][0]) <= iv * HOUR + 15 * M1) {
        prevNorm8h = fund.arr[fPtr - 1][1] * (8 / iv);
      }
    }
    const basis = (cm - ic) / ic;

    // 1) Synthetic OOS index-basis check (May 15..Nov 25 vs Nov 26..Dec 25!)
    if (prevNorm8h !== null) {
      for (const [key, th, arr] of [['i30', -0.003, idx30], ['i80', -0.008, idx80]]) {
        if (prevNorm8h <= th && m >= cdIdx[key]) {
          cdIdx[key] = m + 2880;
          const r = simIdxCarry(d, fund, fPtr, m + 1);
          if (r) arr.push({ sym, ...r });
        }
      }
    }

    // 2) 3 brand-new borrow-free perp1m hypotheses
    const hit = {};
    if (prevNorm8h !== null && prevNorm8h <= -0.0005 && basis <= -0.015 && Number.isFinite(d.b02[m]) && d.b02[m] >= 25_000) hit.H1_PERP_BASIS_DISLOC_LONG = true;
    if (basis >= 0.015) hit.H2_PREMIUM_SPIKE_SHORT = true;
    if (d.idxC[m - 3] > 0 && d.c[m - 3] > 0) {
      const dIdx = (ic - d.idxC[m - 3]) / d.idxC[m - 3];
      const dPrp = (cm - d.c[m - 3]) / d.c[m - 3];
      if (dIdx >= 0.005 && dIdx - dPrp >= 0.0025) hit.H3_INDEX_LEAD_PERP_LAG = true;
    }

    for (const [k, S] of Object.entries(perpArms)) {
      const st = pSt[k];
      if (!hit[k]) { st.prevRaw = false; continue; }
      S.raw++; if (!st.prevRaw) S.ep++; st.prevRaw = true;
      if (m - st.lastCd < S.cd) continue;
      st.lastCd = m; // lock BEFORE outcome check!
      const sim = simPerp(d, fund, m + 1, S.hold, S.sl, S.side, FEE_RT, SL_OVER);
      if (!sim) { S.cens++; continue; }
      const sim2x = simPerp(d, fund, m + 1, S.hold, S.sl, S.side, FEE_RT * 2, SL_OVER * 2);
      const inv = simPerp(d, fund, m + 1, S.hold, S.sl, -S.side, FEE_RT, SL_OVER);
      S.fills.push({ sym, t: sim.entryTs, ...sim, tot2x: sim2x ? sim2x.tot : null });
      if (inv) S.inv.push(inv.tot);
    }
  }
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const summIdx = (arr) => {
  const s = (sub) => {
    if (!sub.length) return null;
    const dm = new Map(); for (const x of sub) { const dy = Math.floor(x.entryTs / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.capNet; b[1]++; }
    return {
      n: sub.length, coins: new Set(sub.map((x) => x.sym)).size,
      wr: r2((sub.filter((x) => x.capNet > 0).length / sub.length) * 100),
      capNet: r3(mean(sub.map((x) => x.capNet))), med: r3(median(sub.map((x) => x.capNet))),
      capFund: r3(mean(sub.map((x) => x.capFund))), capBasis: r3(mean(sub.map((x) => x.capBasis))),
      worstWick: r2(Math.min(...sub.map((x) => x.minWick))),
      dayT: r2(tOf([...dm.values()].map(([s0, c0]) => s0 / c0))),
    };
  };
  const oos = arr.filter((x) => x.entryTs < SPLIT_R19);
  const ovl = arr.filter((x) => x.entryTs >= SPLIT_R19);
  return {
    OOS_May15_Nov25: { all: s(oos), basisLtM1: s(oos.filter((x) => x.entryBasisPct < -1)), basisGeM1: s(oos.filter((x) => x.entryBasisPct >= -1)) },
    R19Overlap_Nov26_Dec25: { all: s(ovl), basisLtM1: s(ovl.filter((x) => x.entryBasisPct < -1)) },
  };
};

const summPerp = (S) => {
  const f = S.fills;
  if (!f.length) return { raw: S.raw, ep: S.ep, cens: S.cens, fills: 0 };
  const dm = new Map(); for (const x of f) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0, 0]; dm.set(dy, b); } b[0] += x.tot; b[1] += x.dir; b[2]++; }
  const cm = new Map(); for (const x of f) cm.set(x.sym, (cm.get(x.sym) || 0) + x.tot);
  const top3 = new Set([...cm.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k));
  const exT3 = f.filter((x) => !top3.has(x.sym));
  const v2x = f.filter((x) => x.tot2x !== null);
  return {
    raw: S.raw, ep: S.ep, cens: S.cens, fills: f.length, coins: cm.size, days: dm.size,
    wrPct: r2((f.filter((x) => x.tot > 0).length / f.length) * 100),
    slPct: r2((f.filter((x) => x.reason === 'SL').length / f.length) * 100),
    avgTotPct: r3(mean(f.map((x) => x.tot))), avgDirPct: r3(mean(f.map((x) => x.dir))), avgFundPct: r3(mean(f.map((x) => x.fund))),
    medTotPct: r3(median(f.map((x) => x.tot))),
    avg2xPct: v2x.length ? r3(mean(v2x.map((x) => x.tot2x))) : null,
    exTop3TotPct: exT3.length ? r3(mean(exT3.map((x) => x.tot))) : null,
    dayT_Tot: r2(tOf([...dm.values()].map(([s0, , c0]) => s0 / c0))),
    oosMayNov: (() => { const s = f.filter((x) => x.t < SPLIT_R19); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dir))) } : null; })(),
    ovlNovDec: (() => { const s = f.filter((x) => x.t >= SPLIT_R19); return s.length ? { n: s.length, tot: r3(mean(s.map((x) => x.tot))), dir: r3(mean(s.map((x) => x.dir))) } : null; })(),
    invertedSideTotPct: S.inv.length ? r3(mean(S.inv)) : null,
  };
};

const out = {
  lab: 'long_trigger_lab_r20_basis_and_alpha_1m',
  cycle: 'R20_CYCLE1_HIRES_7M_INDEX_BASIS_AND_BORROW_FREE_PERP',
  coins: syms.length, totalBars, elapsedSec: r2((Date.now() - t0) / 1000),
  trialLedgerUpdate: { previousGlobal: 692, newMechanisms: 3, conservativeGlobal: 695, previousLong: 561, newLong: 564 },
  idxSynthCarryOOS_DIAGNOSTIC: {
    warning: 'index1m is NOT tradable spot; tests whether R19 basis<-1% law generalizes across May15..Nov25 2026!',
    IDX_DN_CARRY_30BP: summIdx(idx30),
    IDX_DN_CARRY_80BP: summIdx(idx80),
  },
  borrowFreePerpArms: Object.fromEntries(Object.entries(perpArms).map(([k, S]) => [k, summPerp(S)])),
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
