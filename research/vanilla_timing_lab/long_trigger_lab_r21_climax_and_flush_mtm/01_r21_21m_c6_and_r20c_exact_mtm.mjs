/**
 * 01_r21_21m_c6_and_r20c_exact_mtm.mjs — R21 MASTER 21-MONTH EXACT 1-MINUTE REPLAY
 *
 * Unified 21-month timeline: 2025-01-01 .. 2026-09-27 (`blind_*` zips + `chunks_1m` vault!).
 * Streams 1 coin at a time across ALL unique non-equity coins (~137.7M 1m bars!).
 * DISCLOSURES:
 *   - `Jan-Jun 2025` is now SEEN (used once blindly in R20; R21 is a diagnostic refinement, NOT fresh OOS!).
 *   - Zero edits to any source/archive; `chunks_1m` & `blind_*` lack `mark1m` (uses 1m close at settlement min).
 *   - Exact 1-MINUTE synchronized portfolio MTM kill (`15%` permanent!) — BOTH `mtmClose1m` AND
 *     `mtmWorstAdverse1m` (simultaneous worst 1m low for Long / high for Short vs close peak!).
 *   - Exact 1x isolated-margin cap (`-95%` adverse -> `-100%` slot loss), pre-gate raw/ep, censored locks CD,
 *     no sim2x fallback, deterministic FNV-1a tie-breaking.
 *
 * Tests (+2 new variant mechanisms -> 699->701 global / 568->570 Long; baselines/neighborhoods labeled):
 *   1) `C6_12H_RAW`      (baseline, 12h) + `C6_6H` / `C6_24H` hold neighborhood
 *   2) `C6_12H_FNG_LT40` (+1: lagged FNG < 40 panic-only gate!)
 *   3) `R20C_12H_RAW`    (baseline, 12h) + `R20C_6H` / `R20C_24H` hold neighborhood
 *   4) `R20C_12H_FV`     (+1: funding-veto `prevNorm8h >= -0.0005` — stops shorting negative-funding squeezes!)
 *   5) `COMBO_C6FNG_PLUS_R20CFV` (shared $1,000 account, 2% slot, maxPer60m=3, exact 1m MTM kill!)
 *   6) Entry latency `+1m`/`+2m` & `2x`/`3x` fee stress (`80`/`120 bps` RT) & entry `qv1m` audit!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { M1, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const args = process.argv.slice(2);
const maxCoinsArg = args.find((a) => a.startsWith('--max-coins='));
const MAX_COINS = maxCoinsArg ? Number(maxCoinsArg.split('=')[1]) : Infinity;
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/r21_21m_exact_mtm_results.json';
const TRADE_DUMP = OUT.replace(/\.json$/, '_trades.jsonl');
const SCRATCH_MTM = OUT.replace(/\.json$/, '_mtm.bin');

const C = path.join(os.homedir(), 'token_scanner_cache');
const T0 = Date.UTC(2025, 0, 1, 0, 0, 0);
const T_MID = Date.UTC(2025, 6, 1, 0, 0, 0);
const T_END = Date.UTC(2026, 8, 28, 0, 0, 0);
const MAX_M = Math.round((T_END - T0) / M1); // ~914,400 minutes (21 months!)

const SPLIT_Q2_25 = Date.UTC(2025, 3, 1);
const SPLIT_H2_25 = Date.UTC(2025, 6, 1);
const SPLIT_H1_26 = Date.UTC(2026, 0, 1);
const SPLIT_Q3_26 = Date.UTC(2026, 6, 1);

const ZIP_DIRS = ['blind_q1_2025/zips', 'blind_q2_2025/zips', 'blind_2025_06/zips'].map((d) => path.join(C, d));
const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];

const fngRaw = JSON.parse(fs.readFileSync(path.join(C, 'frontier_data/fng.json'), 'utf8')).filter((r) => r[0] < CUTOFF_MS);
const getLagFng = (ts) => {
  const lim = ts - DAY; let lo = 0, hi = fngRaw.length - 1, b = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fngRaw[mid][0] <= lim) { b = fngRaw[mid]; lo = mid + 1; } else hi = mid - 1; }
  return b ? b[1] : null;
};

// Index all non-equity coins present in EITHER zip vault or chunk vault!
const zipMap = new Map();
for (const dir of ZIP_DIRS) if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) {
  let m = f.match(/^(.+)-1m-(\d{4}-\d{2})\.zip$/);
  if (m && !isExcludedLongSym(m[1])) { (zipMap.get(m[1]) || zipMap.set(m[1], { m1: [], fund: [] }).get(m[1])).m1.push(path.join(dir, f)); continue; }
  m = f.match(/^(.+)-fund-(\d{4}-\d{2})\.zip$/);
  if (m && !isExcludedLongSym(m[1])) { (zipMap.get(m[1]) || zipMap.set(m[1], { m1: [], fund: [] }).get(m[1])).fund.push(path.join(dir, f)); }
}
const chunkSyms = new Set();
for (const cd of CHUNK_DIRS) if (fs.existsSync(cd.dir)) for (const f of fs.readdirSync(cd.dir)) { const s = f.replace(/\.json(\.gz)?$/, ''); if (!isExcludedLongSym(s)) chunkSyms.add(s); }
const allSyms = [...new Set([...zipMap.keys(), ...chunkSyms])].sort().slice(0, MAX_COINS);

function unzipText(zp) { return execFileSync('unzip', ['-p', zp], { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' }); }

function loadCoin(sym) {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  const bv = new Float64Array(MAX_M).fill(NaN);
  let minIdx = MAX_M, maxIdx = 0, rows = 0, fundConflicts = 0;

  const zm = zipMap.get(sym);
  if (zm && zm.m1.length) {
    for (const zp of zm.m1.sort()) {
      const lines = unzipText(zp).split('\n');
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i]; if (!ln || ln.charCodeAt(0) < 48 || ln.charCodeAt(0) > 57) continue;
        const p = ln.split(','); const ts = Number(p[0]);
        if (!(ts >= T0 && ts < T_MID && ts < CUTOFF_MS)) continue;
        const op = +p[1], hi = +p[2], lo = +p[3], cl = +p[4], v = +p[5];
        if (!(op > 0 && hi >= lo && lo > 0 && cl > 0) || hi / lo >= 2.0) continue;
        const idx = Math.round((ts - T0) / M1); if (idx < 0 || idx >= MAX_M) continue;
        o[idx] = op; h[idx] = hi; l[idx] = lo; c[idx] = cl; bv[idx] = v;
        if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx; rows++;
      }
    }
  }
  if (chunkSyms.has(sym)) {
    for (const cd of CHUNK_DIRS) {
      const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue;
      const buf = fs.readFileSync(p); const arr = JSON.parse(cd.gz ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8'));
      for (let i = 0; i < arr.length; i++) {
        const r = arr[i]; if (!(r[0] >= T_MID && r[0] < T_END && r[0] < CUTOFF_MS)) continue;
        if (!(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
        const idx = Math.round((r[0] - T0) / M1); if (idx < 0 || idx >= MAX_M) continue;
        o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; bv[idx] = r[5];
        if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx; rows++;
      }
    }
  }

  const fMap = new Map(), bad = new Set();
  if (zm && zm.fund.length) {
    for (const zp of zm.fund.sort()) {
      const lines = unzipText(zp).split('\n');
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i]; if (!ln || ln.charCodeAt(0) < 48 || ln.charCodeAt(0) > 57) continue;
        const p = ln.split(','); const rt = +p[0], rr = +p[2];
        if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
        const bk = Math.round(rt / M1) * M1;
        if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) { bad.add(bk); fundConflicts++; } } else fMap.set(bk, rr);
      }
    }
  }
  for (const fd of FUND_DIRS) {
    const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(raw)) continue;
    for (const e of raw) {
      const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate;
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) { bad.add(bk); fundConflicts++; } } else fMap.set(bk, rr);
    }
  }
  for (const bk of bad) fMap.delete(bk);
  const fArr = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  return { o, h, l, c, bv, minIdx, maxIdx, rows, fund: fArr, fundConflicts };
}

function fnv1a(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

function simIso1x(d, eIdx, hold, side, feeRt = 0.004, recMtm = false) {
  if (eIdx < 0 || eIdx + hold >= MAX_M) return null;
  const ep = d.o[eIdx]; if (!(ep > 0 && d.bv[eIdx] > 0)) return null;
  const entryTs = T0 + eIdx * M1;
  let exIdx = eIdx + hold, exPx = d.o[exIdx], liq = false;
  if (!(exPx > 0)) return null;
  let fLo = 0, fHi = d.fund.length - 1, fp = d.fund.length;
  while (fLo <= fHi) { const mid = (fLo + fHi) >> 1; if (d.fund[mid][0] >= entryTs) { fp = mid; fHi = mid - 1; } else fLo = mid + 1; }
  const closeCurve = recMtm ? new Float32Array(hold) : null, advCurve = recMtm ? new Float32Array(hold) : null;
  const eFee = (feeRt / 2) * 100;
  let cumF = 0, exitBar = hold - 1;
  for (let i = 0; i < hold; i++) {
    const k = eIdx + i; const op = d.o[k], lo = d.l[k], hi = d.h[k], cl = d.c[k];
    if (!(op > 0 && lo > 0 && hi >= lo && cl > 0)) return null;
    const barTs = T0 + k * M1;
    while (fp < d.fund.length && d.fund[fp][0] <= barTs) {
      const [ft, fr] = d.fund[fp]; if (ft >= entryTs) { const fi = Math.round((ft - T0) / M1); if (!(d.c[fi] > 0)) return null; cumF += (-side) * (d.c[fi] / ep) * fr * 100; }
      fp++;
    }
    if (recMtm) {
      const clR = side === 1 ? (cl - ep) / ep : (ep - cl) / ep;
      const adR = side === 1 ? (lo - ep) / ep : (ep - hi) / ep;
      closeCurve[i] = Math.max(-100, clR * 100 - eFee + cumF);
      advCurve[i] = Math.max(-100, adR * 100 - eFee + cumF);
    }
    if ((side === -1 && hi >= ep * 1.95) || (side === 1 && lo <= ep * 0.05)) {
      exIdx = k + 1; liq = true; exitBar = i;
      if (recMtm) { closeCurve[i] = -100; advCurve[i] = -100; }
      break;
    }
  }
  const exitTs = T0 + exIdx * M1;
  if (!d.fund.length || d.fund[0][0] > entryTs || d.fund[d.fund.length - 1][0] < exitTs) return null;
  while (fp < d.fund.length && d.fund[fp][0] < exitTs) {
    const [ft, fr] = d.fund[fp]; if (ft >= entryTs) { const fi = Math.round((ft - T0) / M1); if (!(d.c[fi] > 0)) return null; cumF += (-side) * (d.c[fi] / ep) * fr * 100; }
    fp++;
  }
  const gross = liq ? -100 : side * ((exPx - ep) / ep) * 100;
  const fee = liq ? 0 : eFee + (feeRt / 2) * (exPx / ep) * 100;
  const tot = Math.max(-100, liq ? -100 : gross - fee + cumF);
  const nBars = exitBar + 1;
  return { entryIdx: eIdx, exitIdx: exIdx, entryTs, exitTs, tot, dir: Math.max(-100, liq ? -100 : gross - fee), fund: cumF, liq, nBars, qvEn: d.bv[eIdx] * ep, closeCurve: recMtm ? closeCurve.subarray(0, nBars) : null, advCurve: recMtm ? advCurve.subarray(0, nBars) : null };
}

const ARM_CFG = {
  C6_12H_RAW:       { side: 1,  hold: 720,  cd: 360, recMtm: true  },
  C6_12H_FNG_LT40:  { side: 1,  hold: 720,  cd: 360, recMtm: false }, // shares C6_12H_RAW MTM curves!
  R20C_12H_RAW:     { side: -1, hold: 720,  cd: 360, recMtm: true  },
  R20C_12H_FV:      { side: -1, hold: 720,  cd: 360, recMtm: false }, // shares R20C_12H_RAW MTM curves!
  // Hold neighborhoods (signal-level check, no MTM scratch bloat)
  C6_6H_NB:         { side: 1,  hold: 360,  cd: 360, recMtm: false },
  C6_24H_NB:        { side: 1,  hold: 1440, cd: 360, recMtm: false },
  R20C_6H_FV_NB:    { side: -1, hold: 360,  cd: 360, recMtm: false },
  R20C_24H_FV_NB:   { side: -1, hold: 1440, cd: 360, recMtm: false },
};
const ARMS = Object.keys(ARM_CFG);
const stats = Object.fromEntries(ARMS.map((k) => [k, { raw: 0, ep: 0, cens: 0, fills: [] }]));
const tradeFd = fs.openSync(TRADE_DUMP, 'w');
const mtmFd = fs.openSync(SCRATCH_MTM, 'w');
let mtmOffTot = 0, totalBars = 0, coinsProcessed = 0, totalFundConflicts = 0;
const tStart = Date.now();

console.log(`Running R21 21-month unified exact-1m replay across ${allSyms.length} non-equity coins...`);
for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci];
  const d = loadCoin(sym);
  if (d.rows < 5000) continue;
  coinsProcessed++; totalBars += d.rows; totalFundConflicts += d.fundConflicts;

  const qvP = new Float64Array(MAX_M + 1);
  for (let i = d.minIdx; i <= d.maxIdx; i++) qvP[i + 1] = qvP[i] + ((d.c[i] > 0 && d.bv[i] > 0) ? d.bv[i] * d.c[i] : 0);
  const winQv = (a, b) => qvP[b + 1] - qvP[a];
  const cs = Object.fromEntries(ARMS.map((k) => [k, { lastCd: -999999, busyUntil: -1, prevRaw: false }]));
  let fPtr = 0;

  for (let m = Math.max(65, d.minIdx + 65); m <= Math.min(MAX_M - 1445, d.maxIdx - 2); m++) {
    const cm = d.c[m], om = d.o[m], hm = d.h[m], lm = d.l[m], bvm = d.bv[m];
    if (!(cm > 0 && bvm > 0)) continue;
    const barCloseTs = T0 + (m + 1) * M1;
    while (fPtr < d.fund.length && d.fund[fPtr][0] <= barCloseTs) fPtr++;
    let prevNorm8h = null;
    if (fPtr >= 2) {
      const iv = (d.fund[fPtr - 1][0] - d.fund[fPtr - 2][0]) / HOUR;
      if (iv >= 0.9 && iv <= 8.5 && (barCloseTs - d.fund[fPtr - 1][0]) <= iv * HOUR + 15 * M1) prevNorm8h = d.fund[fPtr - 1][1] * (8 / iv);
    }
    const avgQv60 = winQv(m - 60, m - 1) / 60;
    if (!(avgQv60 > 0)) continue;
    const qv1 = bvm * cm, clv = hm > lm ? (cm - lm) / (hm - lm) : 0.5;
    const isC6 = d.c[m - 15] > 0 && (cm - d.c[m - 15]) / d.c[m - 15] <= -0.05 && qv1 >= 4.0 * avgQv60 && clv >= 0.65 && cm > om;
    const isR20C = d.c[m - 60] > 0 && (cm - d.c[m - 60]) / d.c[m - 60] >= 0.15 && qv1 >= 5.0 * avgQv60 && clv <= 0.25 && cm < om;
    if (!isC6 && !isR20C) {
      for (const k of ARMS) cs[k].prevRaw = false;
      continue;
    }
    const fng = getLagFng(barCloseTs);
    const fvOk = prevNorm8h !== null && prevNorm8h >= -0.0005;
    const hit = {
      C6_12H_RAW: isC6, C6_6H_NB: isC6, C6_24H_NB: isC6,
      C6_12H_FNG_LT40: isC6 && fng !== null && fng < 40,
      R20C_12H_RAW: isR20C,
      R20C_12H_FV: isR20C && fvOk,
      R20C_6H_FV_NB: isR20C && fvOk, R20C_24H_FV_NB: isR20C && fvOk,
    };

    for (const k of ARMS) {
      const S = stats[k], st = cs[k], cfg = ARM_CFG[k];
      if (!hit[k]) { st.prevRaw = false; continue; }
      S.raw++; if (!st.prevRaw) S.ep++; st.prevRaw = true;
      if (m < st.busyUntil || m - st.lastCd < cfg.cd) continue;
      st.lastCd = m; st.busyUntil = m + 1 + cfg.hold;
      // Record MTM on C6_12H_RAW & R20C_12H_RAW, plus any FNG/FV event if its base arm skipped due to earlier CD
      const needMtm = cfg.recMtm || k === 'C6_12H_FNG_LT40' || k === 'R20C_12H_FV';
      const sim = simIso1x(d, m + 1, cfg.hold, cfg.side, 0.004, needMtm);
      if (!sim) { S.cens++; continue; }
      st.busyUntil = sim.exitIdx;
      let mtmOff = -1, mtmLen = 0;
      if (sim.closeCurve && sim.advCurve) {
        mtmOff = mtmOffTot; mtmLen = sim.nBars;
        fs.writeSync(mtmFd, Buffer.from(sim.closeCurve.buffer, sim.closeCurve.byteOffset, sim.nBars * 4));
        fs.writeSync(mtmFd, Buffer.from(sim.advCurve.buffer, sim.advCurve.byteOffset, sim.nBars * 4));
        mtmOffTot += sim.nBars * 8;
      }
      const s2x = (k === 'C6_12H_RAW' || k === 'C6_12H_FNG_LT40' || k === 'R20C_12H_RAW' || k === 'R20C_12H_FV') ? simIso1x(d, m + 1, cfg.hold, cfg.side, 0.008, false) : null;
      const s3x = (k === 'C6_12H_FNG_LT40' || k === 'R20C_12H_FV') ? simIso1x(d, m + 1, cfg.hold, cfg.side, 0.012, false) : null;
      const d1m = (k === 'C6_12H_FNG_LT40' || k === 'R20C_12H_FV') ? simIso1x(d, m + 2, cfg.hold, cfg.side, 0.004, false) : null;
      const d2m = (k === 'C6_12H_FNG_LT40' || k === 'R20C_12H_FV') ? simIso1x(d, m + 3, cfg.hold, cfg.side, 0.004, false) : null;
      const rec = {
        arm: k, sym, t: sim.entryTs, exitTs: sim.exitTs, entryIdx: sim.entryIdx, exitIdx: sim.exitIdx,
        side: cfg.side, tot: r3(sim.tot), dir: r3(sim.dir), fund: r3(sim.fund), liq: sim.liq,
        tot2x: s2x ? r3(s2x.tot) : null, tot3x: s3x ? r3(s3x.tot) : null,
        d1mTot: d1m ? r3(d1m.tot) : null, d2mTot: d2m ? r3(d2m.tot) : null,
        qvEn: Math.round(sim.qvEn), fng, prevN8: prevNorm8h !== null ? r3(prevNorm8h * 100) : null,
        tieHash: fnv1a(`${sym}:${sim.entryTs}:${k}`), mtmOff, mtmLen,
      };
      S.fills.push(rec);
      const { mtmOff: _o, mtmLen: _l, tieHash: _h, ...dump } = rec;
      fs.writeSync(tradeFd, JSON.stringify(dump) + '\n');
    }
  }
  if ((ci + 1) % 60 === 0 || ci === allSyms.length - 1) {
    console.log(`  [${ci + 1}/${allSyms.length}] ${((Date.now() - tStart) / 1000) | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | mtm=${(mtmOffTot / 1e6).toFixed(1)}MB | C6=${stats.C6_12H_RAW.fills.length} C6F=${stats.C6_12H_FNG_LT40.fills.length} R20C=${stats.R20C_12H_RAW.fills.length} R20CFV=${stats.R20C_12H_FV.fills.length}`);
  }
}
fs.closeSync(tradeFd); fs.closeSync(mtmFd);

const mtmReadFd = fs.openSync(SCRATCH_MTM, 'r');
function readC(off, len) {
  const b = Buffer.allocUnsafe(len * 8); fs.readSync(mtmReadFd, b, 0, len * 8, off);
  const close = new Float32Array(len), adv = new Float32Array(len);
  for (let i = 0; i < len; i++) { close[i] = b.readFloatLE(i * 4); adv[i] = b.readFloatLE((len + i) * 4); }
  return { close, adv };
}

function pfExact1m(list, slotPct, useAdv = false, maxPer60m = 3, drop = new Set(), maxConc = 20) {
  const f = list.filter((x) => !drop.has(x.sym) && x.mtmOff >= 0).sort((a, b) => a.entryIdx - b.entryIdx || a.tieHash - b.tieHash);
  if (!f.length) return { n: 0, finalEq: 1000, maxDdPct: 0, kill: false, monthlyUsd: {} };
  const slotUsd = 1000 * slotPct;
  let eq = 1000, peakClose = 1000, maxDd = 0, kill = false, killTs = null, n = 0;
  let open = [], wave = [], ptr = 0, cur = f[0].entryIdx, mx = f.reduce((m, x) => Math.max(m, x.exitIdx), cur);
  const byM = {};
  while (cur <= mx && (ptr < f.length || open.length)) {
    if (!open.length && ptr < f.length && cur < f[ptr].entryIdx) cur = f[ptr].entryIdx;
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].tr.exitIdx <= cur) {
        const pnl = slotUsd * (open[i].tr.tot / 100); eq += pnl;
        const ym = new Date(open[i].tr.exitTs).toISOString().slice(0, 7); byM[ym] = (byM[ym] || 0) + pnl;
        open.splice(i, 1);
      }
    }
    while (wave.length && cur - wave[0] > 60) wave.shift();
    while (ptr < f.length && f[ptr].entryIdx === cur) {
      const tr = f[ptr++];
      if (kill || open.length >= maxConc || wave.length >= maxPer60m || open.some((p) => p.tr.sym === tr.sym)) continue;
      const cv = readC(tr.mtmOff, tr.mtmLen); open.push({ tr, close: cv.close, adv: cv.adv }); wave.push(cur); n++;
    }
    let uC = 0, uA = 0;
    for (const p of open) { const off = Math.min(Math.max(0, cur - p.tr.entryIdx), p.tr.mtmLen - 1); uC += slotUsd * (p.close[off] / 100); uA += slotUsd * (p.adv[off] / 100); }
    const mc = eq + uC; if (mc > peakClose) peakClose = mc;
    const mv = useAdv ? eq + uA : mc; const dd = ((peakClose - mv) / peakClose) * 100; if (dd > maxDd) maxDd = dd;
    if (!kill && (mv <= 850 || dd >= 15)) {
      kill = true; killTs = new Date(T0 + cur * M1).toISOString();
      for (const p of open) { const off = Math.min(Math.max(0, cur - p.tr.entryIdx), p.tr.mtmLen - 1); eq += slotUsd * (Math.max(-100, p.close[off] - 0.2) / 100); }
      open = []; break;
    }
    cur++;
  }
  const mVals = Object.values(byM);
  return {
    n, finalEq: r2(eq), retPct: r2((eq - 1000) / 10), maxDdPct: r2(maxDd), kill, killTs,
    posMonths: mVals.filter((v) => v > 0).length, nMonths: mVals.length,
    minMoPct: mVals.length ? r2(Math.min(...mVals) / 10) : null,
    medMoPct: mVals.length ? r2(median(mVals) / 10) : null,
    maxMoPct: mVals.length ? r2(Math.max(...mVals) / 10) : null,
    monthlyUsd: Object.fromEntries(Object.entries(byM).map(([k, v]) => [k, r2(v)])),
  };
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const st = (s) => {
  if (!s.length) return null;
  const t = s.map((x) => x.tot).sort((a, b) => a - b), tr5 = Math.floor(t.length * 0.05);
  const dm = new Map(); for (const x of s) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.tot; b[1]++; }
  return { n: s.length, liqs: s.filter((x) => x.liq).length, wr: r2((t.filter((v) => v > 0).length / t.length) * 100), mean: r3(mean(t)), dir: r3(mean(s.map((x) => x.dir))), fund: r3(mean(s.map((x) => x.fund))), med: r3(median(t)), trm5: r3(mean(t.slice(tr5, t.length - tr5))), dayT: r2(tOf([...dm.values()].map(([s0, c0]) => s0 / c0))) };
};
const summArm = (k, S, fullMtm = false) => {
  const f = S.fills;
  if (!f.length) return { raw: S.raw, ep: S.ep, cens: S.cens, fills: 0 };
  const cm = new Map(); for (const x of f) cm.set(x.sym, (cm.get(x.sym) || 0) + x.tot);
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (n) => { const dr = new Set(top.slice(0, n).map(([s]) => s)); return st(f.filter((x) => !dr.has(x.sym))); };
  const v2 = f.filter((x) => x.tot2x !== null), v3 = f.filter((x) => x.tot3x !== null);
  const d1 = f.filter((x) => x.d1mTot !== null), d2 = f.filter((x) => x.d2mTot !== null);
  const base = {
    raw: S.raw, ep: S.ep, cens: S.cens, coins: cm.size, overall: st(f),
    mean2x: v2.length ? r3(mean(v2.map((x) => x.tot2x))) : null,
    mean3x: v3.length ? r3(mean(v3.map((x) => x.tot3x))) : null,
    d1mMean: d1.length ? r3(mean(d1.map((x) => x.d1mTot))) : null,
    d2mMean: d2.length ? r3(mean(d2.map((x) => x.d2mTot))) : null,
    medQvEnUsd: r2(median(f.map((x) => x.qvEn))),
    eras5: {
      Q1_25: st(f.filter((x) => x.t < SPLIT_Q2_25)),
      Q2_25: st(f.filter((x) => x.t >= SPLIT_Q2_25 && x.t < SPLIT_H2_25)),
      H2_25: st(f.filter((x) => x.t >= SPLIT_H2_25 && x.t < SPLIT_H1_26)),
      H1_26: st(f.filter((x) => x.t >= SPLIT_H1_26 && x.t < SPLIT_Q3_26)),
      Q3_26: st(f.filter((x) => x.t >= SPLIT_Q3_26)),
    },
    exTop1: ex(1), exTop3: ex(3), exTop5: ex(5), exTop10: ex(10),
    top5Coins: top.slice(0, 5).map(([s, v]) => [s, r2(v)]),
  };
  if (fullMtm) {
    base.pf1_cap3_close = pfExact1m(f, 0.01, false, 3);
    base.pf1_cap3_adv = pfExact1m(f, 0.01, true, 3);
    base.pf2_cap3_close = pfExact1m(f, 0.02, false, 3);
    base.pf2_cap3_adv = pfExact1m(f, 0.02, true, 3);
    base.pf3_cap3_close = pfExact1m(f, 0.03, false, 3);
    base.pf2_cap3_d3 = pfExact1m(f, 0.02, false, 3, new Set(top.slice(0, 3).map(([s]) => s)));
    base.pf2_cap3_d5 = pfExact1m(f, 0.02, false, 3, new Set(top.slice(0, 5).map(([s]) => s)));
    base.pf2_cap3_d10 = pfExact1m(f, 0.02, false, 3, new Set(top.slice(0, 10).map(([s]) => s)));
  }
  return base;
};

// Shared-account combined portfolio: C6_12H_FNG_LT40 (Long) + R20C_12H_FV (Short), exact 1m MTM kill!
const comboList = [...stats.C6_12H_FNG_LT40.fills, ...stats.R20C_12H_FV.fills];
const comboCoins = new Map(); for (const x of comboList) comboCoins.set(x.sym, (comboCoins.get(x.sym) || 0) + x.tot);
const comboTop = [...comboCoins.entries()].sort((a, b) => b[1] - a[1]);
const comboPortfolio = {
  pf2_cap3_close: pfExact1m(comboList, 0.02, false, 3),
  pf2_cap3_adv: pfExact1m(comboList, 0.02, true, 3),
  pf2_cap3_d3: pfExact1m(comboList, 0.02, false, 3, new Set(comboTop.slice(0, 3).map(([s]) => s))),
  pf2_cap3_d5: pfExact1m(comboList, 0.02, false, 3, new Set(comboTop.slice(0, 5).map(([s]) => s))),
  pf3_cap3_close: pfExact1m(comboList, 0.03, false, 3),
  pf3_cap3_adv: pfExact1m(comboList, 0.03, true, 3),
  pf3_cap3_d5: pfExact1m(comboList, 0.03, false, 3, new Set(comboTop.slice(0, 5).map(([s]) => s))),
};

const out = {
  lab: 'long_trigger_lab_r21_climax_and_flush_mtm',
  span: ['2025-01-01', '2026-09-27'],
  note: '21-month unified exact 1m replay. Jan-Jun 2025 is now SEEN (was blind in R20).',
  trialLedgerUpdate: { previousGlobal: 699, newVariants: 2, conservativeGlobal: 701, previousLong: 568, newLong: 570 },
  audit: { coinsProcessed, totalBars, totalFundConflicts, mtmScratchMB: r2(mtmOffTot / 1e6), elapsedSec: r2((Date.now() - tStart) / 1000) },
  arms: {
    C6_12H_RAW: summArm('C6_12H_RAW', stats.C6_12H_RAW, true),
    C6_12H_FNG_LT40: summArm('C6_12H_FNG_LT40', stats.C6_12H_FNG_LT40, true),
    R20C_12H_RAW: summArm('R20C_12H_RAW', stats.R20C_12H_RAW, true),
    R20C_12H_FV: summArm('R20C_12H_FV', stats.R20C_12H_FV, true),
    C6_6H_NB: summArm('C6_6H_NB', stats.C6_6H_NB, false),
    C6_24H_NB: summArm('C6_24H_NB', stats.C6_24H_NB, false),
    R20C_6H_FV_NB: summArm('R20C_6H_FV_NB', stats.R20C_6H_FV_NB, false),
    R20C_24H_FV_NB: summArm('R20C_24H_FV_NB', stats.R20C_24H_FV_NB, false),
  },
  combo_C6FNG_plus_R20CFV: comboPortfolio,
};

fs.closeSync(mtmReadFd); fs.unlinkSync(SCRATCH_MTM);
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

console.log('\n=== R21 21-MONTH EXACT 1-MINUTE + EXACT 1M-MTM-KILL SUMMARY ===');
console.log('AUDIT:', JSON.stringify(out.audit));
for (const k of ARMS) {
  const a = out.arms[k], o = a.overall;
  console.log(`${k.padEnd(18)} | n=${o.n}(c=${a.coins}, liq=${o.liqs}) WR=${o.wr}% mean=${o.mean}%(d=${o.dir}% f=${o.fund}%) med=${o.med}% trm5=${o.trm5}% t=${o.dayT} | 2x=${a.mean2x}% 3x=${a.mean3x}% d1m=${a.d1mMean}% exT5=${a.exTop5?.mean}% exT10=${a.exTop10?.mean}%`);
  if (a.pf2_cap3_close) console.log(`   PF2_C=$${a.pf2_cap3_close.finalEq}(dd${a.pf2_cap3_close.maxDdPct}%,k=${a.pf2_cap3_close.kill},pos=${a.pf2_cap3_close.posMonths}/${a.pf2_cap3_close.nMonths}) PF2_ADV=$${a.pf2_cap3_adv.finalEq}(k=${a.pf2_cap3_adv.kill}) d3=$${a.pf2_cap3_d3.finalEq} d5=$${a.pf2_cap3_d5.finalEq} d10=$${a.pf2_cap3_d10.finalEq} PF3_C=$${a.pf3_cap3_close.finalEq}(k=${a.pf3_cap3_close.kill})`);
  console.log(`   5P: Q1_25=${a.eras5.Q1_25?.mean}% Q2_25=${a.eras5.Q2_25?.mean}% H2_25=${a.eras5.H2_25?.mean}% H1_26=${a.eras5.H1_26?.mean}% Q3_26=${a.eras5.Q3_26?.mean}%`);
}
console.log('\nCOMBO (C6_FNG<40 + R20C_FV):', JSON.stringify({
  pf2_C: comboPortfolio.pf2_cap3_close.finalEq, pf2_C_dd: comboPortfolio.pf2_cap3_close.maxDdPct, pf2_C_k: comboPortfolio.pf2_cap3_close.kill, pos: `${comboPortfolio.pf2_cap3_close.posMonths}/${comboPortfolio.pf2_cap3_close.nMonths}`,
  pf2_ADV: comboPortfolio.pf2_cap3_adv.finalEq, pf2_ADV_k: comboPortfolio.pf2_cap3_adv.kill,
  pf2_d3: comboPortfolio.pf2_cap3_d3.finalEq, pf2_d5: comboPortfolio.pf2_cap3_d5.finalEq,
  pf3_C: comboPortfolio.pf3_cap3_close.finalEq, pf3_ADV: comboPortfolio.pf3_cap3_adv.finalEq, pf3_d5: comboPortfolio.pf3_cap3_d5.finalEq,
}));
