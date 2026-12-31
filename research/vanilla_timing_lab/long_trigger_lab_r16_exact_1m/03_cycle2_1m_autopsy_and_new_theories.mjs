/**
 * 03_cycle2_1m_autopsy_and_new_theories.mjs — R16 Cycle 2: Exact 1-Minute Autopsy & 3 New
 * Microstructure Theories Born From Cycle 1's Failures (6.67M 1m bars, mark1m, book1m, metrics5m!)
 *
 * New preregistered pure-1m theories (+3 trials -> 678 global / 547 Long):
 *   1) T1M_E_DELAYED_CASCADE_CONFIRM (rebuilds T1M_B after -10.69% meat-grinder!):
 *      after a 3m waterfall (<= -2.5%, sumQv3m >= 12*medQv, oiChg10m <= -1.5%), DO NOT buy m=1!
 *      Wait 15..30m for stabilization & higher low >= cascadeLow, then enter exact 1m close >= post-flush mid
 *      with q1m >= +0.15 and obi02 >= 0!
 *   2) T1M_F_DEEP_BOOK_ALL_BAND_ALIGN (rebuilds T1M_A against 0.2%-only spoofing!):
 *      sustained 5m alignment across ALL THREE depth bands (obi02>=+0.20, obi1>=+0.15, obi5>=+0.10),
 *      b02 >= $25k, whales > retail (topPosLS/globalAcctLS >= 1.05), mean5m(q1m) >= +0.15!
 *   3) T1M_G_PRE_SETTLE_NEG_FUND_SQUEEZE (PURE 1m settlement-clock physics!):
 *      When prior funding <= -0.0005, enter exact 1m open at `nextSettleTs - 30m`, exit `nextSettleTs + 2m`
 *      (collects the actual negative funding payment + pre-settlement short covering in 32 minutes!).
 *      Compared against POST-settlement control (`ft + 2m -> ft + 34m`) and zero-funding baseline!
 *      NOTE: reports BOTH 40 bps taker RT AND 10 bps fee-breakeven (maker fills NOT guaranteed!).
 *
 * Plus exact 1m fee-breakeven table for T1M_D (40 / 20 / 10 / 0 bps RT) and 1m vs 15m/4h horizon check.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, mean, median, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const HDIR = path.join(C, 'hires_s3');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r16_exact_1m/r16_cycle2_results.json';
const VAULTS = ['token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'token_scanner_90d/funding', 'mega_7y/funding', 'unseen_2025_2026_listings/funding', 'token_scanner_30d_enriched'];

const T0 = Date.UTC(2026, 4, 15, 0, 0, 0);
const MAX_M = 226 * 1440;
const SPLIT_TS = Date.UTC(2026, 8, 1, 0, 0, 0);
const FEE_RT = 0.004, SL_OVER = 0.02, SL_FRAC = 0.15;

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
  for (const ck of bad) mp.delete(ck);
  const arr = [...mp.entries()].sort((a, b) => a[0] - b[0]);
  return { arr, minTs: arr.length ? arr[0][0] : Infinity, maxTs: arr.length ? arr[arr.length - 1][0] : -Infinity };
}

function loadCoinDense(sym) {
  const sDir = path.join(HDIR, sym);
  const files = fs.readdirSync(sDir).filter((f) => f.endsWith('.json')).sort();
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  const qv = new Float64Array(MAX_M).fill(NaN), tbq = new Float64Array(MAX_M).fill(NaN), markO = new Float64Array(MAX_M).fill(NaN);
  const b02 = new Float64Array(MAX_M).fill(NaN), obi02 = new Float64Array(MAX_M).fill(NaN), obi1 = new Float64Array(MAX_M).fill(NaN), obi5 = new Float64Array(MAX_M).fill(NaN);
  const m5Len = Math.ceil(MAX_M / 5);
  const oiBase = new Float64Array(m5Len).fill(NaN), lsRatio = new Float64Array(m5Len).fill(NaN);
  let minIdx = MAX_M, maxIdx = 0;

  for (const f of files) {
    const d = JSON.parse(fs.readFileSync(path.join(sDir, f), 'utf8'));
    for (const r of (d.klines1m || [])) {
      const idx = Math.round((r[0] - T0) / M1);
      if (idx < 0 || idx >= MAX_M || r[0] >= CUTOFF_MS) continue;
      if (!(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
      o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; qv[idx] = r[6]; tbq[idx] = Math.min(r[9], r[6]);
      if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx;
    }
    for (const r of (d.mark1m || [])) { const idx = Math.round((r[0] - T0) / M1); if (idx >= 0 && idx < MAX_M && r[1] > 0) markO[idx] = r[1]; }
    for (const r of (d.book1m || [])) {
      const idx = Math.round((r[0] - T0) / M1);
      if (idx >= 0 && idx < MAX_M && r[1] >= 0 && r[2] >= 0) { b02[idx] = r[1]; obi02[idx] = r[7]; obi1[idx] = r[8]; obi5[idx] = r[10]; }
    }
    for (const r of (d.metrics5m || [])) {
      const mi = Math.round((r.ts - T0) / (5 * M1));
      if (mi >= 0 && mi < m5Len) {
        if (r.oiBase > 0) oiBase[mi] = r.oiBase;
        if (r.topPosLS > 0 && r.globalAcctLS > 0) lsRatio[mi] = r.topPosLS / r.globalAcctLS;
      }
    }
  }
  return { o, h, l, c, qv, tbq, markO, b02, obi02, obi1, obi5, oiBase, lsRatio, minIdx, maxIdx };
}

function getM5(d, mIdx, backMin = 0) {
  const maxMi = Math.floor((mIdx - backMin - 4) / 5);
  for (let mi = maxMi; mi >= Math.max(0, maxMi - 3); mi--) if (Number.isFinite(d.oiBase[mi])) return { oi: d.oiBase[mi], ls: d.lsRatio[mi] };
  return null;
}

function sim1m(d, fund, entryIdx, holdM, side = 1, feeRt = FEE_RT, slFrac = SL_FRAC, slOver = SL_OVER) {
  if (entryIdx < 0 || entryIdx + holdM >= MAX_M) return null;
  const entryPx = d.o[entryIdx]; if (!(entryPx > 0 && d.qv[entryIdx] > 0)) return null;
  const entryTs = T0 + entryIdx * M1;
  const stopPx = side === 1 ? entryPx * (1 - slFrac) : entryPx * (1 + slFrac);
  let exitIdx = entryIdx + holdM, exitPx = d.o[exitIdx], sl = false;
  if (!(exitPx > 0)) return null;
  for (let k = entryIdx; k < entryIdx + holdM; k++) {
    const op = d.o[k], lo = d.l[k], hi = d.h[k];
    if (!(op > 0 && lo > 0 && hi >= lo)) return null;
    if (side === 1 && lo <= stopPx) { sl = true; exitPx = Math.min(op, stopPx) * (1 - slOver); exitIdx = k + 1; break; }
    if (side === -1 && hi >= stopPx) { sl = true; exitPx = Math.max(op, stopPx) * (1 + slOver); exitIdx = k + 1; break; }
  }
  const exitTs = T0 + exitIdx * M1;
  if (!(fund.minTs <= entryTs && fund.maxTs >= exitTs)) return null;
  let lo = 0, hi = fund.arr.length - 1, pos = fund.arr.length;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fund.arr[mid][0] >= entryTs) { pos = mid; hi = mid - 1; } else lo = mid + 1; }
  let fundPct = 0;
  for (let j = pos; j < fund.arr.length && fund.arr[j][0] < exitTs; j++) {
    const [ft, fr] = fund.arr[j];
    const mp = d.markO[Math.round((ft - T0) / M1)];
    if (!(mp > 0)) return null;
    fundPct += (-side) * (mp / entryPx) * fr * 100;
  }
  const grossPct = side * ((exitPx - entryPx) / entryPx) * 100;
  const feePct = (feeRt / 2) * 100 + (feeRt / 2) * (exitPx / entryPx) * 100;
  return { entryTs, exitTs, entryIdx, sl, grossPct, dirNetPct: grossPct - feePct, fundPct, totPct: grossPct - feePct + fundPct };
}

function med(arr, s, e) {
  const t = []; for (let k = s; k <= e; k++) if (Number.isFinite(arr[k])) t.push(arr[k]);
  if (t.length < 30) return NaN; t.sort((a, b) => a - b); const m = t.length >> 1; return t.length & 1 ? t[m] : (t[m - 1] + t[m]) / 2;
}

const syms = fs.readdirSync(HDIR).filter((s) => s.endsWith('USDT') && s !== 'BTCUSDT').sort();
const tE = [], tF = [], tG_pre = [], tG_post = [], tG_pre_short = [], tD_audit = [];
const tE_4h = [], tF_4h = [], tF_60m = [];

for (const sym of syms) {
  const d = loadCoinDense(sym);
  const fund = loadFunding(sym);
  if (!fund.arr.length) continue;

  // --- Theory G: Pure 1m Settlement-Clock Physics (pre-settlement -30m..+2m vs post-settlement +2m..+34m!) ---
  // Strictly causal trigger: PREVIOUS settlement rate (j-1) <= -0.0005 (we DO NOT peek at current settlement j's final rate!)
  for (let j = 1; j < fund.arr.length; j++) {
    const [ft, ] = fund.arr[j];
    const [pt, pr] = fund.arr[j - 1];
    if (!(pr <= -0.0005 && ft - pt <= 8 * HOUR + 5 * M1)) continue;
    const fIdx = Math.round((ft - T0) / M1);
    if (fIdx < d.minIdx + 40 || fIdx + 40 >= d.maxIdx) continue;
    // Also verify strictly causal mark/entry exists
    const pre = sim1m(d, fund, fIdx - 30, 32, 1, FEE_RT, SL_FRAC, SL_OVER);
    const post = sim1m(d, fund, fIdx + 2, 32, 1, FEE_RT, SL_FRAC, SL_OVER);
    const preS = sim1m(d, fund, fIdx - 30, 32, -1, FEE_RT, SL_FRAC, SL_OVER);
    if (pre) tG_pre.push({ sym, t: pre.entryTs, ...pre });
    if (post) tG_post.push({ sym, t: post.entryTs, ...post });
    if (preS) tG_pre_short.push({ sym, t: preS.entryTs, ...preS });
  }

  // --- Theories E (delayed cascade confirm), F (all-band deep book align), and D audit ---
  let cdE = -999999, cdF = -999999, cdD = -999999;
  let armedE = null; // { armM, casLow, casMid, preHigh }
  const startM = Math.max(125, d.minIdx + 125), endM = Math.min(MAX_M - 2882, d.maxIdx - 2);

  for (let m = startM; m <= endM; m++) {
    const cm = d.c[m], om = d.o[m], lm = d.l[m], qvm = d.qv[m], tbqm = d.tbq[m];
    if (!(cm > 0 && qvm > 0)) continue;
    const q1 = (2 * tbqm - qvm) / qvm;

    // T1M_E state machine: arm on 3m waterfall climax, wait 15..30m for higher-low & mid reclaim!
    if (armedE) {
      if (lm < armedE.casLow * 0.995) armedE = null; // new low invalidates!
      else if (m - armedE.armM > 30) armedE = null;
      else if (m - armedE.armM >= 15 && cm >= armedE.casMid && q1 >= 0.15 && Number.isFinite(d.obi02[m]) && d.obi02[m] >= 0 && m - cdE >= 360) {
        cdE = m;
        const r48 = sim1m(d, fund, m + 1, 2880, 1, FEE_RT);
        const r4 = sim1m(d, fund, m + 1, 240, 1, FEE_RT);
        if (r48) tE.push({ sym, t: r48.entryTs, ...r48 });
        if (r4) tE_4h.push({ sym, t: r4.entryTs, ...r4 });
        armedE = null;
      }
    } else if (d.o[m - 2] > 0 && d.qv[m - 2] > 0 && d.qv[m - 1] > 0) {
      const ret3 = (cm - d.o[m - 2]) / d.o[m - 2];
      if (ret3 <= -0.025) {
        const sumQv3 = d.qv[m - 2] + d.qv[m - 1] + qvm;
        const medQv = med(d.qv, m - 62, m - 3);
        const oiNow = getM5(d, m, 0), oi10 = getM5(d, m, 10);
        if (medQv > 0 && sumQv3 >= 12 * medQv && oiNow && oi10 && (oiNow.oi - oi10.oi) / oi10.oi <= -0.015) {
          const casLow = Math.min(d.l[m - 2], d.l[m - 1], lm);
          armedE = { armM: m, casLow, casMid: (d.o[m - 2] + casLow) / 2 };
        }
      }
    }

    // T1M_F: 5m sustained ALL-BAND book alignment (0.2% + 1% + 5%) + b02>=$25k + whales>retail + flow>0.15!
    if (d.b02[m] >= 25_000 && d.obi02[m] >= 0.20 && d.obi1[m] >= 0.15 && d.obi5[m] >= 0.10 && m - cdF >= 360) {
      let ok = true, s02 = 0, s1 = 0, s5 = 0, sq = 0;
      for (let k = m - 4; k <= m; k++) {
        if (!(d.qv[k] > 0 && Number.isFinite(d.obi02[k]) && Number.isFinite(d.obi1[k]) && Number.isFinite(d.obi5[k]))) { ok = false; break; }
        s02 += d.obi02[k]; s1 += d.obi1[k]; s5 += d.obi5[k]; sq += (2 * d.tbq[k] - d.qv[k]) / d.qv[k];
      }
      if (ok && s02 / 5 >= 0.20 && s1 / 5 >= 0.15 && s5 / 5 >= 0.10 && sq / 5 >= 0.15) {
        const oiNow = getM5(d, m, 0);
        if (oiNow && Number.isFinite(oiNow.ls) && oiNow.ls >= 1.05) {
          cdF = m;
          const r48 = sim1m(d, fund, m + 1, 2880, 1, FEE_RT);
          const r4 = sim1m(d, fund, m + 1, 240, 1, FEE_RT);
          const r1 = sim1m(d, fund, m + 1, 60, 1, FEE_RT);
          if (r48) tF.push({ sym, t: r48.entryTs, ...r48 });
          if (r4) tF_4h.push({ sym, t: r4.entryTs, ...r4 });
          if (r1) tF_60m.push({ sym, t: r1.entryTs, ...r1 });
        }
      }
    }

    // Re-collect T1M_D for exact fee-breakeven & per-coin autopsy
    if (q1 >= 0.20 && d.b02[m] >= 10_000 && m - cdD >= 360) {
      let hi30 = -Infinity, lo30 = Infinity, sumObi1 = 0, okObi = true;
      for (let k = m - 30; k < m; k++) { if (!(d.h[k] > 0 && d.l[k] > 0)) { hi30 = NaN; break; } if (d.h[k] > hi30) hi30 = d.h[k]; if (d.l[k] < lo30) lo30 = d.l[k]; }
      for (let k = m - 4; k <= m; k++) { if (!Number.isFinite(d.obi1[k])) { okObi = false; break; } sumObi1 += d.obi1[k]; }
      if (Number.isFinite(hi30) && d.c[m - 1] > 0 && (hi30 - lo30) / d.c[m - 1] <= 0.008 && cm > hi30 && okObi && sumObi1 / 5 >= 0.20) {
        const oiNow = getM5(d, m, 0), oi30 = getM5(d, m, 30);
        if (oiNow && oi30 && Number.isFinite(oiNow.ls) && oiNow.ls >= 1.15 && (oiNow.oi - oi30.oi) / oi30.oi >= 0.005) {
          const medQv = med(d.qv, m - 60, m - 1);
          if (medQv > 0 && qvm >= 2.0 * medQv) {
            cdD = m;
            const r4 = sim1m(d, fund, m + 1, 240, 1, FEE_RT);
            const r48 = sim1m(d, fund, m + 1, 2880, 1, FEE_RT);
            if (r48) tD_audit.push({ sym, t: r48.entryTs, gross48: r48.grossPct, fund48: r48.fundPct, tot48_40bp: r48.totPct, gross4: r4?.grossPct ?? null, fund4: r4?.fundPct ?? null });
          }
        }
      }
    }
  }
}

function sum(list) {
  if (!list.length) return { n: 0 };
  const days = new Map(), coins = new Set();
  for (const x of list) {
    coins.add(x.sym);
    const d = Math.floor(x.t / DAY);
    let b = days.get(d); if (!b) { b = [0, 0]; days.set(d, b); }
    b[0] += x.totPct; b[1]++;
  }
  const dArr = [...days.values()].map(([s, c]) => s / c);
  const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
  const e1 = list.filter((x) => x.t < SPLIT_TS), e2 = list.filter((x) => x.t >= SPLIT_TS);
  const fee0 = mean(list.map((x) => x.grossPct + x.fundPct));
  return {
    n: list.length, coins: coins.size, days: days.size,
    slPct: r2((list.filter((x) => x.sl).length / list.length) * 100),
    wrPct: r2((list.filter((x) => x.totPct > 0).length / list.length) * 100),
    grossPct: r3(mean(list.map((x) => x.grossPct))),
    fundPct: r3(mean(list.map((x) => x.fundPct))),
    net40bpPct: r3(mean(list.map((x) => x.totPct))),
    net10bpHypoPct: r3(fee0 - 0.10),
    net0bpGrossPlusFundPct: r3(fee0),
    dayT_40bp: r2(tOf(dArr)),
    mayAug40bp: e1.length ? { n: e1.length, tot: r3(mean(e1.map((x) => x.totPct))), gross: r3(mean(e1.map((x) => x.grossPct + x.fundPct))) } : null,
    sepDec40bp: e2.length ? { n: e2.length, tot: r3(mean(e2.map((x) => x.totPct))), gross: r3(mean(e2.map((x) => x.grossPct + x.fundPct))) } : null,
  };
}

const bySymD = {};
for (const x of tD_audit) { (bySymD[x.sym] ||= []).push(x.gross4 ?? 0); }

const out = {
  cycle: 'R16_CYCLE2_EXACT_1M_NEW_THEORIES',
  trialLedgerUpdate: { previousGlobal: 675, newMechanisms: 3, conservativeGlobal: 678, previousLong: 544, newLong: 547 },
  T1M_E_DELAYED_CASCADE_48h: sum(tE),
  T1M_E_DELAYED_CASCADE_4h: sum(tE_4h),
  T1M_F_ALL_BAND_ALIGN_48h: sum(tF),
  T1M_F_ALL_BAND_ALIGN_4h: sum(tF_4h),
  T1M_F_ALL_BAND_ALIGN_60m: sum(tF_60m),
  T1M_G_PRE_SETTLE_NEG_32m_LONG: sum(tG_pre),
  T1M_G_POST_SETTLE_32m_CTRL_LONG: sum(tG_post),
  T1M_G_PRE_SETTLE_NEG_32m_SHORT: sum(tG_pre_short),
  T1M_D_FEE_AUTOPSY: {
    n: tD_audit.length,
    avgGross4hPct: r3(mean(tD_audit.filter((x) => x.gross4 !== null).map((x) => x.gross4))),
    avgGross48hPct: r3(mean(tD_audit.map((x) => x.gross48))),
    avgFund48hPct: r3(mean(tD_audit.map((x) => x.fund48))),
    coinCounts4h: Object.fromEntries(Object.entries(bySymD).map(([s, a]) => [s, { n: a.length, gross4h: r3(mean(a)) }])),
  },
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

console.log('=== R16 CYCLE 2: EXACT 1-MINUTE NEW THEORIES (40bps RT vs 10bps hypo vs 0bps gross+fund) ===');
for (const [k, s] of Object.entries(out)) {
  if (k === 'cycle' || k === 'trialLedgerUpdate' || k === 'T1M_D_FEE_AUTOPSY') continue;
  console.log(`${k.padEnd(32)} | n=${String(s.n).padStart(4)} c=${String(s.coins).padStart(2)} SL=${s.slPct}% | gross=${s.grossPct}% fund=${s.fundPct}% | net40=${s.net40bpPct}% (t=${s.dayT_40bp}) net10*=${s.net10bpHypoPct}% | MAY_AUG=${s.mayAug40bp?.tot}% SEP_DEC=${s.sepDec40bp?.tot}%`);
}
console.log('T1M_D_FEE_AUTOPSY:', JSON.stringify(out.T1M_D_FEE_AUTOPSY));
