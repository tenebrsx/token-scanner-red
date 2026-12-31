/**
 * 01_r23_r20c_dynamic_funding_exit_24m.mjs — R23 Cycle 1:
 *   Tests the exact structural fix exposed by R22's Q4 2026 autopsy (`EUL`, `IOTX`, `MEME`):
 *   - `DYN_FUND_M20BP`: During an open `R20C_12H_FV` or `R20C_24H_FV` Short, the INSTANT an
 *     observed funding settlement prints `norm8h <= -0.002` (-20 bps/8h), pay that settlement
 *     and CLOSE at `ft + 1m` open (zero future peeking!).
 *   - Evaluates on ALL 377 (`12h`) / 373 (`24h`) locked entries across **24 FULL MONTHS**
 *     (`2025-01-01 .. 2026-12-26`, R21 + R22 exact 1m vaults, `1x` isolated cap, exact 1m MTM kill!).
 *   - Also checks `C6_12H_FNG_LT40` with liquidity floor `qv1m >= $25k` across 24m (diagnostic!).
 *
 * NOTE: `2025-01..2026-12` is now SEEN (diagnostic refinement -> fresh 2027 validation required!).
 * Trial delta: +2 (`DYN_FUND_M20BP_12H/24H`, `C6_FNG_LIQ25K`) -> 701->703 global / 570->572 Long.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { M1, HOUR, DAY, CUTOFF_MS, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const T0 = Date.UTC(2025, 0, 1), T_MID = Date.UTC(2025, 6, 1), T_Q4 = Date.UTC(2026, 8, 28), T_V = Date.UTC(2026, 10, 26), T_END = Date.UTC(2026, 11, 27);
const MAX_M = Math.round((T_END - T0) / M1); // 1,044,000 mins (24 months!)
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r23_dyn_exit_and_alpha/r23_cycle1_dyn_exit_24m.json';

const ZIP_DIRS = ['blind_q1_2025/zips', 'blind_q2_2025/zips', 'blind_2025_06/zips'].map((d) => path.join(C, d));
const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const H_DIR = path.join(C, 'hires_s3');
const P30_DIR = path.join(C, 'token_scanner_30d_1m_coins');
const E30_DIR = path.join(C, 'token_scanner_30d_enriched');
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'token_scanner_90d/funding', 'mega_7y/funding'];

const r21Tr = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/r21_21m_exact_mtm_results_trades.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
const r22Tr = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r22_blind_q4_2026_and_scale/r22_blind_q4_2026_1m_trades.jsonl', 'utf8').trim().split('\n').map(JSON.parse);

const r20_12 = [...r21Tr.filter((x) => x.arm === 'R20C_12H_FV'), ...r22Tr.filter((x) => x.arm === 'R20C_12H_FV')];
const r20_24 = [...r21Tr.filter((x) => x.arm === 'R20C_24H_FV_NB'), ...r22Tr.filter((x) => x.arm === 'R20C_24H_FV')];
const c6_fng = [...r21Tr.filter((x) => x.arm === 'C6_12H_FNG_LT40'), ...r22Tr.filter((x) => x.arm === 'C6_12H_FNG_LT40')];

// Group R20C entries by sym (avoid double loading!)
const bySym = new Map();
for (const [tag, list] of [['12h', r20_12], ['24h', r20_24]]) {
  for (const x of list) { (bySym.get(x.sym) || bySym.set(x.sym, []).get(x.sym)).push({ ...x, tag }); }
}
const unzipText = (zp) => execFileSync('unzip', ['-p', zp], { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });

function loadNeededWindows(sym, trades) {
  // Only store bars inside [min(t)-5m, max(t)+1450m] -> TINY RAM (<1MB per coin)!
  let minT = Infinity, maxT = -Infinity;
  for (const x of trades) { if (x.t < minT) minT = x.t; if (x.t + 1450 * M1 > maxT) maxT = x.t + 1450 * M1; }
  const bMap = new Map(), mMap = new Map();
  const putBar = (ts, op, hi, lo, cl) => { if (ts >= minT - 5 * M1 && ts <= maxT && ts < CUTOFF_MS && op > 0 && hi >= lo && lo > 0 && cl > 0 && hi / lo < 2.0) bMap.set(ts, [op, hi, lo, cl]); };

  if (minT < T_MID) {
    for (const dir of ZIP_DIRS) for (const f of (fs.existsSync(dir) ? fs.readdirSync(dir) : [])) {
      if (!f.startsWith(`${sym}-1m-`) || !f.endsWith('.zip')) continue;
      for (const ln of unzipText(path.join(dir, f)).split('\n')) {
        if (!ln || ln.charCodeAt(0) < 48 || ln.charCodeAt(0) > 57) continue;
        const p = ln.split(','); putBar(+p[0], +p[1], +p[2], +p[3], +p[4]);
      }
    }
  }
  if (maxT >= T_MID && minT < T_Q4) {
    for (const cd of CHUNK_DIRS) {
      const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue;
      const buf = fs.readFileSync(p); const arr = JSON.parse(cd.gz ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8'));
      for (const r of arr) if (r[0] >= T_MID && r[0] < T_Q4) putBar(r[0], r[1], r[2], r[3], r[4]);
    }
  }
  if (maxT >= T_Q4 && minT < T_V && fs.existsSync(path.join(H_DIR, sym))) {
    const sDir = path.join(H_DIR, sym);
    for (const f of fs.readdirSync(sDir).filter((z) => z.endsWith('.json') && z >= '2026-09-27').sort()) {
      const d = JSON.parse(fs.readFileSync(path.join(sDir, f), 'utf8'));
      for (const r of (d.klines1m || [])) if (r[0] >= T_Q4 && r[0] < T_V) putBar(r[0], r[1], r[2], r[3], r[4]);
      for (const r of (d.mark1m || [])) if (r[0] >= T_Q4 && r[0] < T_V && r[1] > 0) mMap.set(r[0], r[1]);
    }
  }
  if (maxT >= T_V && fs.existsSync(path.join(P30_DIR, `${sym}.json`))) {
    const pData = JSON.parse(fs.readFileSync(path.join(P30_DIR, `${sym}.json`), 'utf8'));
    for (const r of (pData.perp1m || [])) if (r[0] >= T_V) putBar(r[0], r[1], r[2], r[3], r[4]);
    const ep = path.join(E30_DIR, `${sym}.json`);
    if (fs.existsSync(ep)) for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(ep, 'utf8')).markByTime || {})) if (+v > 0) mMap.set(+k, +v);
  }
  const fMap = new Map(), bad = new Set();
  const addF = (rt, rr) => {
    if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) return;
    const bk = Math.round(rt / M1) * M1;
    if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
  };
  for (const dir of ZIP_DIRS) for (const f of (fs.existsSync(dir) ? fs.readdirSync(dir) : [])) {
    if (!f.startsWith(`${sym}-fund-`) || !f.endsWith('.zip')) continue;
    for (const ln of unzipText(path.join(dir, f)).split('\n')) { if (!ln || ln.charCodeAt(0) < 48 || ln.charCodeAt(0) > 57) continue; const p = ln.split(','); addF(+p[0], +p[2]); }
  }
  for (const fd of FUND_DIRS) {
    const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')); if (Array.isArray(raw)) for (const e of raw) addF(Array.isArray(e) ? +e[0] : +e?.time, Array.isArray(e) ? +e[1] : +e?.rate);
  }
  const ep = path.join(E30_DIR, `${sym}.json`);
  if (fs.existsSync(ep)) for (const e of (JSON.parse(fs.readFileSync(ep, 'utf8')).fundingArr || [])) addF(+e.time, +e.rate);
  for (const bk of bad) fMap.delete(bk);
  return { bMap, mMap, fund: [...fMap.entries()].sort((a, b) => a[0] - b[0]) };
}

function simShort(d, entryTs, holdMin, exitOnNorm8h = null) {
  const bEn = d.bMap.get(entryTs); if (!bEn) return null;
  const ep = bEn[0]; let exitTs = entryTs + holdMin * M1, liq = false, fundExit = false;
  let fLo = 0, fHi = d.fund.length - 1, fp = d.fund.length;
  while (fLo <= fHi) { const mid = (fLo + fHi) >> 1; if (d.fund[mid][0] >= entryTs) { fp = mid; fHi = mid - 1; } else fLo = mid + 1; }
  let cumF = 0;
  for (let ts = entryTs; ts < exitTs; ts += M1) {
    const bar = d.bMap.get(ts); if (!bar) return null;
    if (bar[1] >= ep * 1.95) { exitTs = ts + M1; liq = true; break; }
    while (fp < d.fund.length && d.fund[fp][0] <= ts) {
      const [ft, fr] = d.fund[fp];
      if (ft >= entryTs) {
        const mp = d.mMap.get(ft) || d.bMap.get(ft)?.[3];
        if (!(mp > 0)) return null;
        cumF += (mp / ep) * fr * 100; // Short receives +fr, pays -fr!
        // Causal funding-collapse exit: after observing settlement ft, check normalized rate vs previous settlement!
        if (exitOnNorm8h !== null && fp >= 1) {
          const iv = (ft - d.fund[fp - 1][0]) / HOUR;
          const norm8h = (iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr;
          if (norm8h <= exitOnNorm8h && ts + M1 < entryTs + holdMin * M1) {
            exitTs = ts + M1; fundExit = true; fp++; break;
          }
        }
      }
      fp++;
    }
    if (fundExit) break;
  }
  if (liq) return { exitTs, tot: -100, dir: -100, fund: cumF, liq: true, fundExit: false };
  const bEx = d.bMap.get(exitTs); if (!bEx) return null;
  const exPx = bEx[0];
  const gross = -((exPx - ep) / ep) * 100, fee = 0.2 + 0.2 * (exPx / ep);
  return { exitTs, tot: Math.max(-100, gross - fee + cumF), dir: Math.max(-100, gross - fee), fund: cumF, liq: false, fundExit };
}

const outRows = { '12h_base': [], '12h_m20bp': [], '24h_base': [], '24h_m20bp': [] };
const t0 = Date.now();
for (const [sym, list] of [...bySym.entries()].sort()) {
  const d = loadNeededWindows(sym, list);
  for (const x of list) {
    const hm = x.tag === '12h' ? 720 : 1440;
    const b = simShort(d, x.t, hm, null);
    const df = simShort(d, x.t, hm, -0.002);
    if (b && df) {
      outRows[`${x.tag}_base`].push({ sym, t: x.t, exitTs: b.exitTs, ...b });
      outRows[`${x.tag}_m20bp`].push({ sym, t: x.t, exitTs: df.exitTs, ...df });
    }
  }
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const st = (s) => {
  if (!s.length) return null;
  const v = s.map((x) => x.tot).sort((a, b) => a - b), tr5 = Math.floor(v.length * 0.05);
  const w = v.filter((z) => z > 0), l = v.filter((z) => z <= 0);
  const gw = w.reduce((a, b) => a + b, 0), gl = Math.abs(l.reduce((a, b) => a + b, 0));
  const dm = new Map(); for (const x of s) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.tot; b[1]++; }
  const cm = new Map(); for (const x of s) cm.set(x.sym, (cm.get(x.sym) || 0) + x.tot);
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (n) => { const dr = new Set(top.slice(0, n).map(([k]) => k)); const sub = s.filter((x) => !dr.has(x.sym)); return sub.length ? r3(mean(sub.map((x) => x.tot))) : null; };
  return {
    n: s.length, liqs: s.filter((x) => x.liq).length, fundExits: s.filter((x) => x.fundExit).length,
    wr: r2((w.length / v.length) * 100), pf: r2(gl > 0 ? gw / gl : Infinity),
    mean: r3(mean(v)), dir: r3(mean(s.map((x) => x.dir))), fund: r3(mean(s.map((x) => x.fund))),
    med: r3(median(v)), trm5: r3(mean(v.slice(tr5, v.length - tr5))),
    dayT: r2(tOf([...dm.values()].map(([s0, c0]) => s0 / c0))),
    exTop5: ex(5), exTop10: ex(10),
    r21_21m: r3(mean(s.filter((x) => x.t < T_Q4).map((x) => x.tot))),
    r22_q4: s.some((x) => x.t >= T_Q4) ? r3(mean(s.filter((x) => x.t >= T_Q4).map((x) => x.tot))) : null,
  };
};

// C6_12H_FNG_LT40 >= $25k liquidity floor check across full 24m (diagnostic!)
const c6Liq25 = c6_fng.filter((x) => x.qvEn >= 25000);
const out = {
  cycle: 'R23_CYCLE1_DYN_FUND_EXIT_24M',
  note: '2025-01..2026-12 is now SEEN (diagnostic refinement -> fresh 2027 validation required!).',
  trialLedgerUpdate: { previousGlobal: 701, newVariants: 2, conservativeGlobal: 703, previousLong: 570, newLong: 572 },
  elapsedSec: r2((Date.now() - t0) / 1000),
  r20cComparison24m: Object.fromEntries(Object.entries(outRows).map(([k, v]) => [k, st(v)])),
  c6FngLiq25k_24m: {
    all: st(c6_fng),
    ge25k: st(c6Liq25),
    lt25k: st(c6_fng.filter((x) => x.qvEn < 25000)),
  },
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
