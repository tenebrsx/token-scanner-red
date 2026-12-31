/**
 * 05_r20_blind_2025h1_1m.mjs — R20 Cycle 5:
 *   SACRED SINGLE-SHOT BLIND OUT-OF-SAMPLE TEST (Jan 1 .. Jun 30 2025, ~160 coins, ~42M 1m bars!)
 *   Uses Binance Vision `-1m-` + `-fund-` zips across `blind_q1_2025`, `blind_q2_2025`, `blind_2025_06`.
 *   ZERO parameter tweaks — exact FROZEN formulas from R19 `C6` and R20 `R20_C`:
 *     - C6_LIQ_FLUSH_RECLAIM_LONG : ret15m<=-0.05, qv1>=4.0*avgQv60, clv>=0.65, c>o, 12h, 6h CD, Long
 *     - R20_C_CLIMAX_SPIKE_SH     : ret60m>=+0.15, qv1>=5.0*avgQv60, clv<=0.25, c<o, 12h, 6h CD, Short
 *   Evaluates BOTH:
 *     - 1x isolated-margin NO-SL (hard liq cap at -95% adverse -> -100% slot loss!)
 *     - Original tight SL (10% / 12% + 2% overshoot) for side-by-side SL-drag confirmation!
 *   Includes: 2x costs, inverted side, FNG<40 vs >=40, Q1 vs Q2 2025 split, exTop1/3/5,
 *   and exact 1m-MTM-style isolated portfolio check (`1%`/`2%` slots, `maxPer60m=3`, `15%` kill!).
 *
 * Trial delta: +0 (frozen blind OOS test of 2 existing arms -> ledger stays 699 global / 568 Long).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { M1, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const ZIP_DIRS = ['blind_q1_2025/zips', 'blind_q2_2025/zips', 'blind_2025_06/zips'].map((d) => path.join(C, d));
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/r20_cycle5_blind_2025h1_1m.json';

const T0 = Date.UTC(2025, 0, 1, 0, 0, 0);
const T_END = Date.UTC(2025, 6, 1, 0, 0, 0); // exclusive (strictly pre-2025-07!)
const SPLIT_Q2 = Date.UTC(2025, 3, 1, 0, 0, 0);
const MAX_M = Math.round((T_END - T0) / M1); // 260,640

const fngRaw = JSON.parse(fs.readFileSync(path.join(C, 'frontier_data/fng.json'), 'utf8')).filter((r) => r[0] < CUTOFF_MS);
const getLagFng = (ts) => {
  const lim = ts - DAY; let lo = 0, hi = fngRaw.length - 1, b = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fngRaw[mid][0] <= lim) { b = fngRaw[mid]; lo = mid + 1; } else hi = mid - 1; }
  return b ? b[1] : null;
};

// Map symbol -> { m1Zips: [], fundZips: [] }
const symMap = new Map();
for (const dir of ZIP_DIRS) {
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) {
    let m = f.match(/^(.+)-1m-(\d{4}-\d{2})\.zip$/);
    if (m) {
      const sym = m[1]; if (isExcludedLongSym(sym)) continue;
      if (!symMap.has(sym)) symMap.set(sym, { m1: [], fund: [] });
      symMap.get(sym).m1.push(path.join(dir, f));
      continue;
    }
    m = f.match(/^(.+)-fund-(\d{4}-\d{2})\.zip$/);
    if (m) {
      const sym = m[1]; if (isExcludedLongSym(sym)) continue;
      if (!symMap.has(sym)) symMap.set(sym, { m1: [], fund: [] });
      symMap.get(sym).fund.push(path.join(dir, f));
    }
  }
}
const allSyms = [...symMap.keys()].filter((s) => symMap.get(s).m1.length && symMap.get(s).fund.length).sort();

const ARM_CFG = {
  C6_LIQ_FLUSH_RECLAIM_LONG: { side: 1,  hold: 720, origSl: 0.10, cd: 360 },
  R20_C_CLIMAX_SPIKE_SH:     { side: -1, hold: 720, origSl: 0.12, cd: 360 },
};
const ARMS = Object.keys(ARM_CFG);
const stats = Object.fromEntries(ARMS.map((k) => [k, { evalMins: 0, raw: 0, ep: 0, cens: 0, fills: [] }]));
let totalBars = 0, coinsProcessed = 0, fundConflicts = 0;
const tStart = Date.now();

function unzipText(zp) {
  return execFileSync('unzip', ['-p', zp], { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });
}

function loadCoin(sym) {
  const { m1, fund } = symMap.get(sym);
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  const bv = new Float64Array(MAX_M).fill(NaN), tbb = new Float64Array(MAX_M).fill(NaN);
  let minIdx = MAX_M, maxIdx = 0, rows = 0;
  for (const zp of m1.sort()) {
    const txt = unzipText(zp);
    const lines = txt.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i]; if (!ln || ln.charCodeAt(0) < 48 || ln.charCodeAt(0) > 57) continue;
      const p = ln.split(',');
      const ts = Number(p[0]); if (!(ts >= T0 && ts < T_END && ts < CUTOFF_MS)) continue;
      const op = Number(p[1]), hi = Number(p[2]), lo = Number(p[3]), cl = Number(p[4]), v = Number(p[5]), tb = Number(p[9]);
      if (!(op > 0 && hi >= lo && lo > 0 && cl > 0) || hi / lo >= 2.0) continue;
      const idx = Math.round((ts - T0) / M1); if (idx < 0 || idx >= MAX_M) continue;
      o[idx] = op; h[idx] = hi; l[idx] = lo; c[idx] = cl; bv[idx] = v; tbb[idx] = Math.min(tb, v);
      if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx; rows++;
    }
  }
  const fMap = new Map(), bad = new Set();
  for (const zp of fund.sort()) {
    const txt = unzipText(zp);
    const lines = txt.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i]; if (!ln || ln.charCodeAt(0) < 48 || ln.charCodeAt(0) > 57) continue;
      const p = ln.split(',');
      const rt = Number(p[0]), rr = Number(p[2]);
      if (!(rt > 0 && rt < T_END && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) { bad.add(bk); fundConflicts++; } } else fMap.set(bk, rr);
    }
  }
  for (const bk of bad) fMap.delete(bk);
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  return { o, h, l, c, bv, tbb, minIdx, maxIdx, rows, fund: fArr };
}

function simOne(d, eIdx, hold, slMode, side, feeRt = 0.004, slOver = 0.02) {
  if (eIdx < 0 || eIdx + hold >= MAX_M) return null;
  const ep = d.o[eIdx]; if (!(ep > 0 && d.bv[eIdx] > 0)) return null;
  const entryTs = T0 + eIdx * M1;
  let exIdx = eIdx + hold, exPx = d.o[exIdx], liq = false;
  if (!(exPx > 0)) return null;
  if (slMode === 'ISO1X') {
    for (let k = eIdx; k < eIdx + hold; k++) {
      if (!(d.o[k] > 0 && d.l[k] > 0 && d.h[k] >= d.l[k])) return null;
      if ((side === -1 && d.h[k] >= ep * 1.95) || (side === 1 && d.l[k] <= ep * 0.05)) {
        exPx = side === -1 ? ep * 1.95 : ep * 0.05; exIdx = k + 1; liq = true; break;
      }
    }
  } else {
    const slPx = side === 1 ? ep * (1 - slMode) : ep * (1 + slMode);
    for (let k = eIdx; k < eIdx + hold; k++) {
      if (!(d.o[k] > 0 && d.l[k] > 0 && d.h[k] >= d.l[k])) return null;
      if ((side === 1 && d.l[k] <= slPx) || (side === -1 && d.h[k] >= slPx)) {
        exPx = side === 1 ? Math.min(d.o[k], slPx) * (1 - slOver) : Math.max(d.o[k], slPx) * (1 + slOver);
        exIdx = k + 1; break;
      }
    }
  }
  const exitTs = T0 + exIdx * M1;
  if (!d.fund.length || d.fund[0][0] > entryTs || d.fund[d.fund.length - 1][0] < exitTs) return null;
  let lo = 0, hi = d.fund.length - 1, fp = d.fund.length;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (d.fund[mid][0] >= entryTs) { fp = mid; hi = mid - 1; } else lo = mid + 1; }
  let fPct = 0;
  for (let j = fp; j < d.fund.length && d.fund[j][0] < exitTs; j++) {
    const [ft, fr] = d.fund[j]; const fi = Math.round((ft - T0) / M1);
    if (!(fi >= 0 && fi < MAX_M && d.c[fi] > 0)) return null;
    fPct += (-side) * (d.c[fi] / ep) * fr * 100;
  }
  if (liq) return { entryTs, exitTs, tot: -100, dir: -100, fund: fPct, liq: true };
  const gross = side * ((exPx - ep) / ep) * 100, fee = ((feeRt / 2) + (feeRt / 2) * (exPx / ep)) * 100;
  return { entryTs, exitTs, tot: Math.max(-100, gross - fee + fPct), dir: Math.max(-100, gross - fee), fund: fPct, liq: false };
}

console.log(`Running SACRED BLIND Jan-Jun 2025 1m test across ${allSyms.length} coins...`);
for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci];
  const d = loadCoin(sym);
  if (d.rows < 5000) continue;
  coinsProcessed++; totalBars += d.rows;
  const qvP = new Float64Array(MAX_M + 1);
  for (let i = d.minIdx; i <= d.maxIdx; i++) qvP[i + 1] = qvP[i] + ((d.c[i] > 0 && d.bv[i] > 0) ? d.bv[i] * d.c[i] : 0);
  const winQv = (a, b) => qvP[b + 1] - qvP[a];
  const cs = Object.fromEntries(ARMS.map((k) => [k, { lastCd: -999999, busyUntil: -1, prevRaw: false }]));

  for (let m = Math.max(65, d.minIdx + 65); m <= Math.min(MAX_M - 725, d.maxIdx - 2); m++) {
    const cm = d.c[m], om = d.o[m], hm = d.h[m], lm = d.l[m], bvm = d.bv[m];
    if (!(cm > 0 && bvm > 0)) continue;
    const avgQv60 = winQv(m - 60, m - 1) / 60;
    if (!(avgQv60 > 0)) continue;
    const qv1 = bvm * cm, clv = hm > lm ? (cm - lm) / (hm - lm) : 0.5;
    const hit = {};
    if (d.c[m - 15] > 0 && (cm - d.c[m - 15]) / d.c[m - 15] <= -0.05 && qv1 >= 4.0 * avgQv60 && clv >= 0.65 && cm > om) hit.C6_LIQ_FLUSH_RECLAIM_LONG = true;
    if (d.c[m - 60] > 0 && (cm - d.c[m - 60]) / d.c[m - 60] >= 0.15 && qv1 >= 5.0 * avgQv60 && clv <= 0.25 && cm < om) hit.R20_C_CLIMAX_SPIKE_SH = true;

    for (const k of ARMS) {
      const S = stats[k], st = cs[k], cfg = ARM_CFG[k];
      S.evalMins++;
      if (!hit[k]) { st.prevRaw = false; continue; }
      S.raw++; if (!st.prevRaw) S.ep++; st.prevRaw = true;
      if (m < st.busyUntil || m - st.lastCd < cfg.cd) continue;
      st.lastCd = m; st.busyUntil = m + 1 + cfg.hold; // lock BEFORE outcome!
      const iso = simOne(d, m + 1, cfg.hold, 'ISO1X', cfg.side, 0.004, 0.02);
      if (!iso) { S.cens++; continue; }
      const iso2x = simOne(d, m + 1, cfg.hold, 'ISO1X', cfg.side, 0.008, 0.04);
      const sl = simOne(d, m + 1, cfg.hold, cfg.origSl, cfg.side, 0.004, 0.02);
      const inv = simOne(d, m + 1, cfg.hold, 'ISO1X', -cfg.side, 0.004, 0.02);
      S.fills.push({ sym, t: iso.entryTs, exitTs: iso.exitTs, iso: iso.tot, dir: iso.dir, fund: iso.fund, liq: iso.liq, iso2x: iso2x ? iso2x.tot : null, sl: sl ? sl.tot : null, inv: inv ? inv.tot : null, fng: getLagFng(iso.entryTs) });
    }
  }
  if ((ci + 1) % 40 === 0 || ci === allSyms.length - 1) {
    console.log(`  [${ci + 1}/${allSyms.length}] ${((Date.now() - tStart) / 1000) | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | C6=${stats.C6_LIQ_FLUSH_RECLAIM_LONG.fills.length} R20C=${stats.R20_C_CLIMAX_SPIKE_SH.fills.length}`);
  }
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const summ = (s, field = 'iso') => {
  const v = s.map((x) => x[field]).filter((z) => z !== null && Number.isFinite(z));
  if (!v.length) return null;
  const sr = [...v].sort((a, b) => a - b), tr5 = Math.floor(sr.length * 0.05);
  const dm = new Map(); for (const x of s) if (x[field] !== null) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x[field]; b[1]++; }
  return { n: v.length, wr: r2((sr.filter((z) => z > 0).length / sr.length) * 100), mean: r3(mean(sr)), med: r3(median(sr)), trm5: r3(mean(sr.slice(tr5, sr.length - tr5))), dayT: r2(tOf([...dm.values()].map(([s0, c0]) => s0 / c0))) };
};
const pf = (list, slot, maxPer60m = Infinity, drop = new Set()) => {
  const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t);
  let eq = 1000, peak = 1000, dd = 0, kill = false, n = 0; const open = [], wave = [];
  for (const tr of f) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.t) {
      const cl = open.shift(); eq += (1000 * slot) * (cl.iso / 100); if (eq > peak) peak = eq;
      const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
    }
    while (wave.length && tr.t - wave[0] > 3600_000) wave.shift();
    if (kill || open.length >= 20 || wave.length >= maxPer60m || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); wave.push(tr.t); n++;
  }
  while (open.length) {
    const cl = open.shift(); eq += (1000 * slot) * (cl.iso / 100); if (eq > peak) peak = eq;
    const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
  }
  return { n, eq: r2(eq), dd: r2(dd), kill };
};

const out = {
  lab: 'long_trigger_lab_r20_basis_and_alpha_1m',
  cycle: 'R20_CYCLE5_SACRED_BLIND_2025H1_1M_TEST',
  span: ['2025-01-01', '2025-06-30'],
  audit: { coinsProcessed, totalBars, fundConflicts, elapsedSec: r2((Date.now() - tStart) / 1000) },
  arms: {},
};
for (const k of ARMS) {
  const S = stats[k], f = S.fills;
  const cm = new Map(); for (const x of f) cm.set(x.sym, (cm.get(x.sym) || 0) + x.iso);
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (n) => { const d = new Set(top.slice(0, n).map(([s]) => s)); return summ(f.filter((x) => !d.has(x.sym)), 'iso'); };
  out.arms[k] = {
    raw: S.raw, ep: S.ep, cens: S.cens, coins: cm.size, liqs: f.filter((x) => x.liq).length,
    iso1x_noSl: summ(f, 'iso'), iso1x_2xCost: summ(f, 'iso2x'), origTightSl: summ(f, 'sl'), invIso1x: summ(f, 'inv'),
    avgDir: f.length ? r3(mean(f.map((x) => x.dir))) : null, avgFund: f.length ? r3(mean(f.map((x) => x.fund))) : null,
    q1_2025: summ(f.filter((x) => x.t < SPLIT_Q2), 'iso'), q2_2025: summ(f.filter((x) => x.t >= SPLIT_Q2), 'iso'),
    fngLt40: summ(f.filter((x) => x.fng !== null && x.fng < 40), 'iso'), fngGe40: summ(f.filter((x) => x.fng !== null && x.fng >= 40), 'iso'),
    exTop1: ex(1), exTop3: ex(3), exTop5: ex(5),
    pf1pct_cap3: pf(f, 0.01, 3), pf1pct_cap3_d3: pf(f, 0.01, 3, new Set(top.slice(0, 3).map(([s]) => s))),
    pf2pct_cap3: pf(f, 0.02, 3),
    top5Coins: top.slice(0, 5).map(([s, v]) => [s, r2(v)]),
  };
}
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
