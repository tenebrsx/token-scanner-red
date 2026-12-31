/**
 * 04_cycle3_1m_settlement_and_torture.mjs — R16 Cycle 3: Minute-by-Minute Settlement Clock
 * Autopsy + Torture T1M_F (All-Band Book Alignment) Against Exhaustive Same-Minute Benchmark!
 *
 * Pure autopsy & torture (+0 new strategy trials; ledger stays 678 global / 547 Long).
 * 100% exact 1-minute resolution across all 25 non-BTC hires_s3 alts (6.67M 1m bars, mark1m!).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, HOUR, DAY, CUTOFF_MS, mean, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const HDIR = path.join(C, 'hires_s3');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r16_exact_1m/r16_cycle3_torture.json';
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

function getM5(d, mIdx) {
  const maxMi = Math.floor((mIdx - 4) / 5);
  for (let mi = maxMi; mi >= Math.max(0, maxMi - 3); mi--) if (Number.isFinite(d.oiBase[mi])) return { oi: d.oiBase[mi], ls: d.lsRatio[mi] };
  return null;
}

function sim48(d, fund, entryIdx) {
  if (entryIdx < 0 || entryIdx + 2880 >= MAX_M) return null;
  const entryPx = d.o[entryIdx]; if (!(entryPx > 0 && d.qv[entryIdx] > 0)) return null;
  const entryTs = T0 + entryIdx * M1, stopPx = entryPx * (1 - SL_FRAC);
  let exitIdx = entryIdx + 2880, exitPx = d.o[exitIdx]; if (!(exitPx > 0)) return null;
  for (let k = entryIdx; k < entryIdx + 2880; k++) {
    const op = d.o[k], lo = d.l[k], hi = d.h[k];
    if (!(op > 0 && lo > 0 && hi >= lo)) return null;
    if (lo <= stopPx) { exitPx = Math.min(op, stopPx) * (1 - SL_OVER); exitIdx = k + 1; break; }
  }
  const exitTs = T0 + exitIdx * M1;
  if (!(fund.minTs <= entryTs && fund.maxTs >= exitTs)) return null;
  let lo = 0, hi = fund.arr.length - 1, pos = fund.arr.length;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fund.arr[mid][0] >= entryTs) { pos = mid; hi = mid - 1; } else lo = mid + 1; }
  let fundPct = 0;
  for (let j = pos; j < fund.arr.length && fund.arr[j][0] < exitTs; j++) {
    const [ft, fr] = fund.arr[j];
    const mp = d.markO[Math.round((ft - T0) / M1)]; if (!(mp > 0)) return null;
    fundPct += -(mp / entryPx) * fr * 100;
  }
  const grossPct = ((exitPx - entryPx) / entryPx) * 100;
  const fee40 = 0.20 + 0.20 * (exitPx / entryPx);
  return { entryIdx, entryTs, exitTs, grossPct, fundPct, net40: grossPct - fee40 + fundPct, net10: grossPct - 0.25 * fee40 + fundPct };
}

const syms = fs.readdirSync(HDIR).filter((s) => s.endsWith('USDT') && s !== 'BTCUSDT').sort();

// Minute-by-minute settlement buckets (strictly causal: bucketed by PREVIOUS settlement rate!)
const mkBkt = () => ({ n: 0, coins: new Set(), perCoin30to2: {}, days: new Map(), m30_m10: [], m10_m1: [], m1_0: [], p0_p1: [], p1_p2: [], p2_p15: [], p15_p30: [], m30_p2: [], fund: [], e1: [], e2: [] });
const bk = { NEG_EXTREME_20bp: mkBkt(), NEG_MOD_5_20bp: mkBkt(), NEUTRAL_1bp: mkBkt(), POS_3bp: mkBkt() };

const fEvents = [];
const fEntryIdx = new Set();

for (const sym of syms) {
  const d = loadCoinDense(sym);
  const fund = loadFunding(sym);
  if (!fund.arr.length) continue;

  // 1. Settlement clock dissection
  for (let j = 1; j < fund.arr.length; j++) {
    const [ft, frNow] = fund.arr[j];
    const [pt, prPrev] = fund.arr[j - 1];
    if (ft - pt > 8 * HOUR + 5 * M1) continue;
    const fIdx = Math.round((ft - T0) / M1);
    if (fIdx < d.minIdx + 40 || fIdx + 40 >= d.maxIdx) continue;
    const key = prPrev <= -0.0020 ? 'NEG_EXTREME_20bp' : (prPrev <= -0.0005 ? 'NEG_MOD_5_20bp' : (Math.abs(prPrev) < 0.0001 ? 'NEUTRAL_1bp' : (prPrev >= 0.0003 ? 'POS_3bp' : null)));
    if (!key) continue;
    const pts = [-30, -10, -1, 0, 1, 2, 15, 30];
    if (pts.some((off) => !(d.o[fIdx + off] > 0) || !(d.markO[fIdx] > 0))) continue;
    const ret = (a, b) => ((d.o[fIdx + b] - d.o[fIdx + a]) / d.o[fIdx + a]) * 100;
    const b = bk[key];
    const rFull = ret(-30, 2);
    const fCash = -(d.markO[fIdx] / d.o[fIdx - 30]) * frNow * 100;
    b.n++; b.coins.add(sym);
    (b.perCoin30to2[sym] ||= []).push(rFull);
    const dy = Math.floor(ft / DAY); let dv = b.days.get(dy); if (!dv) { dv = [0, 0]; b.days.set(dy, dv); } dv[0] += rFull; dv[1]++;
    b.m30_m10.push(ret(-30, -10)); b.m10_m1.push(ret(-10, -1)); b.m1_0.push(ret(-1, 0));
    b.p0_p1.push(ret(0, 1)); b.p1_p2.push(ret(1, 2)); b.p2_p15.push(ret(2, 15)); b.p15_p30.push(ret(15, 30));
    b.m30_p2.push(rFull); b.fund.push(fCash);
    (ft < SPLIT_TS ? b.e1 : b.e2).push(rFull);
  }

  // 2. Collect T1M_F events for exhaustive same-minute torture!
  let cdF = -999999;
  const startM = Math.max(125, d.minIdx + 125), endM = Math.min(MAX_M - 2882, d.maxIdx - 2);
  for (let m = startM; m <= endM; m++) {
    if (!(d.b02[m] >= 25_000 && d.obi02[m] >= 0.20 && d.obi1[m] >= 0.15 && d.obi5[m] >= 0.10 && m - cdF >= 360)) continue;
    let ok = true, s02 = 0, s1 = 0, s5 = 0, sq = 0;
    for (let k = m - 4; k <= m; k++) {
      if (!(d.qv[k] > 0 && Number.isFinite(d.obi02[k]) && Number.isFinite(d.obi1[k]) && Number.isFinite(d.obi5[k]))) { ok = false; break; }
      s02 += d.obi02[k]; s1 += d.obi1[k]; s5 += d.obi5[k]; sq += (2 * d.tbq[k] - d.qv[k]) / d.qv[k];
    }
    if (!ok || s02 / 5 < 0.20 || s1 / 5 < 0.15 || s5 / 5 < 0.10 || sq / 5 < 0.15) continue;
    const oiNow = getM5(d, m);
    if (!oiNow || !(oiNow.ls >= 1.05)) continue;
    cdF = m;
    const r = sim48(d, fund, m + 1);
    if (r) { fEvents.push({ sym, ...r }); fEntryIdx.add(r.entryIdx); }
  }
}

// Pass 2: Exhaustive same-minute benchmark for ALL 1,235 T1M_F minutes!
const uF = new Map();
for (const sym of syms) {
  const d = loadCoinDense(sym), fund = loadFunding(sym);
  for (const eIdx of fEntryIdx) {
    if (eIdx < d.minIdx || eIdx >= d.maxIdx) continue;
    const r = sim48(d, fund, eIdx);
    if (!r) continue;
    let b = uF.get(eIdx); if (!b) { b = [0, 0, 0]; uF.set(eIdx, b); }
    b[0] += r.net40; b[1] += r.grossPct; b[2]++;
  }
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const settleOut = {};
for (const [k, b] of Object.entries(bk)) {
  const dArr = [...b.days.values()].map(([s, c]) => s / c);
  const coinMeans = Object.entries(b.perCoin30to2).map(([s, a]) => [s, a.length, r3(mean(a))]).sort((x, y) => x[2] - y[2]);
  settleOut[k] = {
    n: b.n, coins: b.coins.size, days: b.days.size,
    m30_to_m10: r3(mean(b.m30_m10)), m10_to_m1: r3(mean(b.m10_m1)),
    m1_to_0: r3(mean(b.m1_0)), p0_to_p1: r3(mean(b.p0_p1)), p1_to_p2: r3(mean(b.p1_p2)),
    p2_to_p15: r3(mean(b.p2_p15)), p15_to_p30: r3(mean(b.p15_p30)),
    full_m30_p2_gross: r3(mean(b.m30_p2)), fundCashLong: r3(mean(b.fund)),
    dayT_m30_p2: r2(tOf(dArr)),
    mayAug: b.e1.length ? { n: b.e1.length, gross: r3(mean(b.e1)) } : null,
    sepDec: b.e2.length ? { n: b.e2.length, gross: r3(mean(b.e2)) } : null,
    coinBreakdown: coinMeans,
  };
}

// T1M_F exhaustive torture
const fEx40 = [], fExGross = [], fDays = new Map(), fCoins = new Map();
for (const x of fEvents) {
  const u = uF.get(x.entryIdx);
  const ex40 = u ? x.net40 - u[0] / u[2] : 0;
  const exG = u ? x.grossPct - u[1] / u[2] : 0;
  fEx40.push(ex40); fExGross.push(exG);
  const dy = Math.floor(x.entryTs / DAY); let db = fDays.get(dy); if (!db) { db = [0, 0, 0]; fDays.set(dy, db); } db[0] += x.net40; db[1] += ex40; db[2]++;
  fCoins.set(x.sym, (fCoins.get(x.sym) || 0) + x.net40 * 0.50);
}
const fPort = (list, key, drop = new Set()) => {
  const s = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.entryTs - b.entryTs);
  let eq = 1000, peak = 1000, dd = 0, kill = false, n = 0; const open = [];
  for (const tr of s) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.entryTs) {
      const c = open.shift(); eq += c[key] * 0.50; if (eq > peak) peak = eq;
      const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
    }
    if (kill || open.length >= 20 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  while (open.length) { const c = open.shift(); eq += c[key] * 0.50; if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true; }
  return { n, finalEq: r2(eq), maxDdPct: r2(dd), kill };
};
const fTop5 = [...fCoins.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([s]) => s);
const fOut = {
  n: fEvents.length, coins: fCoins.size, days: fDays.size,
  avgGross: r3(mean(fEvents.map((x) => x.grossPct))),
  avgNet40: r3(mean(fEvents.map((x) => x.net40))),
  avgNet10Hypo: r3(mean(fEvents.map((x) => x.net10))),
  univGross: r3(mean(fEvents.map((x) => { const u = uF.get(x.entryIdx); return u ? u[1] / u[2] : 0; }))),
  exUnivGross: r3(mean(fExGross)),
  exUnivNet40: r3(mean(fEx40)),
  dayT_exUniv: r2(tOf([...fDays.values()].map(([, s, c]) => s / c))),
  portfolio40: fPort(fEvents, 'net40'),
  portfolio40_exT5: fPort(fEvents, 'net40', new Set(fTop5)),
  portfolio10Hypo: fPort(fEvents, 'net10'),
  portfolio10Hypo_exT5: fPort(fEvents, 'net10', new Set(fTop5)),
  top5Coins: fTop5,
};

fs.writeFileSync(OUT, JSON.stringify({ settlementClock1m: settleOut, t1mF_Torture: fOut }, null, 2) + '\n');

console.log('=== 1-MINUTE SETTLEMENT CLOCK AUTOPSY (strictly causal prevRate!) ===');
for (const [k, s] of Object.entries(settleOut)) {
  console.log(`${k.padEnd(17)} | n=${String(s.n).padStart(5)} c=${String(s.coins).padStart(2)} | [-30,-10]=${s.m30_to_m10}% [-10,-1]=${s.m10_to_m1}% [-1,0]=${s.m1_to_0}% [0,+1]=${s.p0_to_p1}% [+1,+2]=${s.p1_to_p2}% [+2,+15]=${s.p2_to_p15}% [+15,+30]=${s.p15_to_p30}% | FULL[-30,+2]=${s.full_m30_p2_gross}% (fund=${s.fundCashLong}%, dayT=${s.dayT_m30_p2}) | MAY_AUG=${s.mayAug?.gross}% SEP_DEC=${s.sepDec?.gross}%`);
}
console.log('\n=== T1M_F EXHAUSTIVE SAME-MINUTE TORTURE ===');
console.log(JSON.stringify(fOut));
