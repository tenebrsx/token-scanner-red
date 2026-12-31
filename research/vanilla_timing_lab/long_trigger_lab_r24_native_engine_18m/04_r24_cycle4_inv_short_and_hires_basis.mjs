/**
 * 04_r24_cycle4_inv_short_and_hires_basis.mjs — R24 Cycle 4:
 *   Two brutal, honest tests on REAL `1m` bars (ZERO edits to `src/`!):
 *     A) HONEST SIGN-INVERSION TEST (`INV_SHORT_TO_LONG_12H`):
 *        When unmodified `stateMachine.js` fires `STRONG_SHORT` or `FLIP_SHORT`,
 *        simulate going **LONG** (`side=+1`, `12h`, `15%` SL cap, real funding paid/received,
 *        `0.40%` RT + `2.0%` SL overshoot, stop-first!) across:
 *          - `15m` vault (`2025-07..2026-09`, `2,410` `A1` Short signals!)
 *          - Blind `30d` (`2026-11-26..12-26`, `207` `L2` real-spot/parity Short signals, exact `markByTime`!)
 *        (Also includes `A0`/`L1` baseline vs `V1_LONG_ONLY_12H` vs `V2_INV_SHORT` vs `V3_LONG_AND_INV_SHORT`
 *         AND `V4_UPGRADED_15M` = `R21 C6_12H_FNG_LT40 (qv>=$25k)` + `R21 R20C_12H_FV` on exact `2025-07..2026-09`!)
 *
 *     B) `hires_s3` `25`-coin `May15–Nov25 2026` OOS diagnostic (strictly `< 2026-11-26`, `index1m != spot1m`!):
 *        Tests unmodified `stateMachine.js` with `metrics5m` OI/whale/retail + `index1m` basis!
 *        Answers: Did `CAPITULATION_FLIP` + `basis <= -0.25%` fire & win BEFORE `2026-11-26`?
 *                 Did `STRONG_SHORT` / `FLIP_SHORT` still fail with `5m` OI + `0.7*taker`?
 *
 *   NOTE: `pfSim` here is closed-trade exit equity (`$1,000`, `3%` slot = `$30`, max 18 open, `15%` kill).
 *         Always disclosed clearly vs `1m` synchronized MTM kill (used in R21/R22/R23).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import { M1, M15, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r24_native_engine_18m';
const OUT = `${DIR}/r24_cycle4_inv_short_and_hires_basis.json`;
const C = path.join(os.homedir(), 'token_scanner_cache');
const tStart = Date.now();
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);

function pfSim(list, field, slot = 0.03, drop = new Set()) {
  const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t);
  let eq = 1000, peak = 1000, dd = 0, kill = false, n = 0; const open = []; const byM = {};
  for (const tr of f) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.t) {
      const c = open.shift(); const pnl = (1000 * slot) * (c[field] / 100); eq += pnl;
      const ym = new Date(c.exitTs).toISOString().slice(0, 7); byM[ym] = (byM[ym] || 0) + pnl;
      if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
    }
    if (kill || open.length >= 18 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  while (open.length) {
    const c = open.shift(); const pnl = (1000 * slot) * (c[field] / 100); eq += pnl;
    const ym = new Date(c.exitTs).toISOString().slice(0, 7); byM[ym] = (byM[ym] || 0) + pnl;
    if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
  }
  const mVals = Object.values(byM);
  return { n, eq: r2(eq), dd: r2(dd), kill, posMo: `${mVals.filter((v) => v > 0).length}/${mVals.length}` };
}

function summ(arr, daysSpan, f12 = 'p12', f20 = 'p20', f40 = 'p40', d40 = 'd40', fn40 = 'f40') {
  if (!arr.length) return { n: 0 };
  const dm = new Map(), cm = new Map();
  for (const x of arr) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0, 0]; dm.set(dy, b); } b[0] += x[f40]; b[1] += x[d40]; b[2]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x[f40]); }
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (k) => { const dr = new Set(top.slice(0, k).map(([s]) => s)); const s = arr.filter((x) => !dr.has(x.sym)); return s.length ? r3(mean(s.map((x) => x[f40]))) : null; };
  const w40 = arr.filter((x) => x[f40] > 0), l40 = arr.filter((x) => x[f40] <= 0);
  return {
    n: arr.length, coins: cm.size, per2d: r2((arr.length / daysSpan) * 2),
    p12_wr: r2((arr.filter((x) => x[f12] > 0).length / arr.length) * 100), p12_avg: r3(mean(arr.map((x) => x[f12]))),
    m20_wr: r2((arr.filter((x) => x[f20] > 0).length / arr.length) * 100), m20_avg: r3(mean(arr.map((x) => x[f20]))),
    r40_wr: r2((w40.length / arr.length) * 100), r40_pf: r2(l40.length ? w40.reduce((s, x) => s + x[f40], 0) / Math.abs(l40.reduce((s, x) => s + x[f40], 0)) : Infinity),
    r40_avg: r3(mean(arr.map((x) => x[f40]))), d40: r3(mean(arr.map((x) => x[d40]))), f40: r3(mean(arr.map((x) => x[fn40]))),
    med40: r3(median(arr.map((x) => x[f40]))), dayT: r2(tOf([...dm.values()].map(([s, , c]) => s / c))), dayT_d40: r2(tOf([...dm.values()].map(([, s, c]) => s / c))),
    exTop1: ex(1), exTop5: ex(5), exTop10: ex(10),
    top3: top.slice(0, 3).map(([s, v]) => [s, r2(v)]),
    pf3_p12: pfSim(arr, f12, 0.03), pf3_r40: pfSim(arr, f40, 0.03), pf3_r40_d5: pfSim(arr, f40, 0.03, new Set(top.slice(0, 5).map(([s]) => s))),
    pf3_r40_d10: pfSim(arr, f40, 0.03, new Set(top.slice(0, 10).map(([s]) => s))),
  };
}

function simLong12h(o, h, l, c, bv, fund, markMap, T0, MAX_M, entryTs, feeRt, slOver) {
  const eIdx = Math.round((entryTs - T0) / M1);
  if (eIdx < 0 || eIdx + 720 >= MAX_M) return null;
  const ep = o[eIdx]; if (!(ep > 0 && bv[eIdx] > 0)) return null;
  const slPx = ep * 0.85;
  let exIdx = eIdx + 720, exPx = o[exIdx], reason = 'TIME';
  if (!(exPx > 0)) return null;
  let fLo = 0, fHi = fund.length - 1, fp = fund.length;
  while (fLo <= fHi) { const mid = (fLo + fHi) >> 1; if (fund[mid][0] >= entryTs) { fp = mid; fHi = mid - 1; } else fLo = mid + 1; }
  let cumF = 0;
  for (let i = 0; i < 720; i++) {
    const k = eIdx + i; const op = o[k], lo = l[k], hi = h[k];
    if (!(op > 0 && lo > 0 && hi >= lo)) return null;
    const barTs = T0 + k * M1;
    while (fp < fund.length && fund[fp][0] <= barTs) {
      const [ft, fr] = fund[fp];
      if (ft >= entryTs) {
        const mk = markMap ? Number(markMap[String(ft)]) : 0;
        const sm = mk > 0 ? mk : c[Math.round((ft - T0) / M1)];
        if (!(sm > 0)) return null;
        cumF += (-1) * (sm / ep) * fr * 100; // LONG pays positive funding
      }
      fp++;
    }
    if (lo <= slPx) { exPx = Math.min(op, slPx) * (1 - slOver); exIdx = k + 1; reason = 'SL'; break; }
  }
  const exitTs = T0 + exIdx * M1;
  if (!fund.length || fund[0][0] > entryTs || fund[fund.length - 1][0] < exitTs) return null;
  while (fp < fund.length && fund[fp][0] < exitTs) {
    const [ft, fr] = fund[fp];
    if (ft >= entryTs) { const mk = markMap ? Number(markMap[String(ft)]) : 0; const sm = mk > 0 ? mk : c[Math.round((ft - T0) / M1)]; if (!(sm > 0)) return null; cumF += (-1) * (sm / ep) * fr * 100; }
    fp++;
  }
  const gross = ((exPx - ep) / ep) * 100;
  const fee = ((feeRt / 2) + (feeRt / 2) * (exPx / ep)) * 100;
  return { exitTs, reason, dir: gross - fee, fund: cumF, tot: gross - fee + cumF };
}

// ---------- PART A1: Honest INV_SHORT_TO_LONG on 15m vault (2,410 A1 Shorts!) ----------
console.log('Part A1: Honest 1m INV_SHORT_TO_LONG on 15m vault...');
const TR15 = fs.readFileSync(`${DIR}/r24_cycle1_native_ctrl_a_15m_trades.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
const a1ShBySym = new Map();
for (const x of TR15) if (x.arm === 'A1_NATIVE_WIDE_12H' && x.dir === 'SHORT') (a1ShBySym.get(x.sym) || a1ShBySym.set(x.sym, []).get(x.sym)).push(x);

const T0_15 = Date.UTC(2025, 6, 1), TEND_15 = Date.UTC(2026, 8, 28), MAXM_15 = Math.round((TEND_15 - T0_15) / M1);
const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];

const inv15 = [];
let inv15Done = 0;
for (const [sym, list] of a1ShBySym.entries()) {
  const o = new Float64Array(MAXM_15).fill(NaN), h = new Float64Array(MAXM_15).fill(NaN), l = new Float64Array(MAXM_15).fill(NaN), c = new Float64Array(MAXM_15).fill(NaN), bv = new Float64Array(MAXM_15).fill(NaN);
  for (const cd of CHUNK_DIRS) {
    const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue;
    const buf = fs.readFileSync(p); const arr = JSON.parse(cd.gz ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8'));
    for (const r of arr) {
      if (r[0] >= CUTOFF_MS) continue;
      const i = Math.round((r[0] - T0_15) / M1);
      if (i < 0 || i >= MAXM_15 || !(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
      o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5];
    }
  }
  const fMap = new Map(), bad = new Set();
  for (const fd of FUND_DIRS) {
    const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(raw)) continue;
    for (const e of raw) {
      const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate;
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
    }
  }
  for (const bk of bad) fMap.delete(bk);
  const fund = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  for (const tr of list) {
    const p12 = simLong12h(o, h, l, c, bv, fund, null, T0_15, MAXM_15, tr.t, 0.0012, 0);
    const p20 = simLong12h(o, h, l, c, bv, fund, null, T0_15, MAXM_15, tr.t, 0.0020, 0.005);
    const p40 = simLong12h(o, h, l, c, bv, fund, null, T0_15, MAXM_15, tr.t, 0.0040, 0.02);
    if (!p12 || !p20 || !p40) continue;
    inv15.push({ sym, origState: tr.state, t: tr.t, exitTs: p40.exitTs, rsn: p40.reason, p12: r3(p12.tot), p20: r3(p20.tot), p40: r3(p40.tot), d40: r3(p40.dir), f40: r3(p40.fund) });
  }
  if (++inv15Done % 50 === 0) console.log(`  15m inv [${inv15Done}/${a1ShBySym.size}] fills=${inv15.length} RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB`);
}

// ---------- PART A2: Honest INV_SHORT_TO_LONG on blind 30d (L2) ----------
console.log('Part A2: Honest 1m INV_SHORT_TO_LONG on blind 30d L2...');
const TR30 = fs.readFileSync(`${DIR}/r24_cycle3_329c_live_parity_trades.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
const l2ShBySym = new Map();
for (const x of TR30) if (x.arm === 'L2_LIVE_PARITY_12H' && x.dir === 'SHORT') (l2ShBySym.get(x.sym) || l2ShBySym.set(x.sym, []).get(x.sym)).push(x);
const T0_30 = Date.UTC(2026, 10, 25), TEND_30 = Date.UTC(2026, 11, 27), MAXM_30 = Math.round((TEND_30 - T0_30) / M1);
const inv30 = [];
for (const [sym, list] of l2ShBySym.entries()) {
  const raw = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_1m_coins', `${sym}.json`), 'utf8'));
  const enr = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_enriched', `${sym}.json`), 'utf8'));
  const o = new Float64Array(MAXM_30).fill(NaN), h = new Float64Array(MAXM_30).fill(NaN), l = new Float64Array(MAXM_30).fill(NaN), c = new Float64Array(MAXM_30).fill(NaN), bv = new Float64Array(MAXM_30).fill(NaN);
  for (const r of (raw.perp1m || [])) {
    if (r[0] >= CUTOFF_MS) continue;
    const i = Math.round((r[0] - T0_30) / M1);
    if (i < 0 || i >= MAXM_30 || !(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
    o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5];
  }
  const fMap = new Map(), bad = new Set();
  for (const e of (enr.fundingArr || [])) {
    const rt = +e?.time, rr = +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
    const bk = Math.round(rt / M1) * M1; if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
  }
  for (const bk of bad) fMap.delete(bk);
  const fund = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  for (const tr of list) {
    const p12 = simLong12h(o, h, l, c, bv, fund, enr.markByTime, T0_30, MAXM_30, tr.t, 0.0012, 0);
    const p20 = simLong12h(o, h, l, c, bv, fund, enr.markByTime, T0_30, MAXM_30, tr.t, 0.0020, 0.005);
    const p40 = simLong12h(o, h, l, c, bv, fund, enr.markByTime, T0_30, MAXM_30, tr.t, 0.0040, 0.02);
    if (!p12 || !p20 || !p40) continue;
    inv30.push({ sym, origState: tr.state, hasRealSpot: tr.hasRealSpot, t: tr.t, exitTs: p40.exitTs, rsn: p40.reason, p12: r3(p12.tot), p20: r3(p20.tot), p40: r3(p40.tot), d40: r3(p40.dir), f40: r3(p40.fund) });
  }
}

// ---------- PART B: hires_s3 25-coin May15–Nov25 2026 OOS (index1m diagnostic!) ----------
console.log('Part B: hires_s3 25-coin pre-Nov26 OOS (index1m diagnostic, metrics5m)...');
const HS_DIR = path.join(C, 'hires_s3');
const hsSyms = fs.readdirSync(HS_DIR).filter((s) => !isExcludedLongSym(s) && fs.statSync(path.join(HS_DIR, s)).isDirectory()).sort();
const T0_HS = Date.UTC(2026, 4, 15), TEND_HS = Date.UTC(2026, 11, 26), MAXM_HS = Math.round((TEND_HS - T0_HS) / M1);
const SPLIT_NOV26 = Date.UTC(2026, 10, 26);

// Build BTC 1m close map from hires_s3/BTCUSDT (never through isExcludedLongSym!)
const btcHs = new Float64Array(MAXM_HS).fill(NaN);
for (const f of fs.readdirSync(path.join(HS_DIR, 'BTCUSDT')).filter((x) => x.endsWith('.json')).sort()) {
  const j = JSON.parse(fs.readFileSync(path.join(HS_DIR, 'BTCUSDT', f), 'utf8'));
  for (const r of (j.klines1m || [])) { const i = Math.round((r[0] - T0_HS) / M1); if (i >= 0 && i < MAXM_HS && r[4] > 0) btcHs[i] = r[4]; }
}
const getBtcHs = (m) => { const cn = btcHs[m], cp = m >= 1440 ? btcHs[m - 1440] : NaN; return (cn > 0 && cp > 0) ? ((cn - cp) / cp) * 100 : 0; };

const ENTRY_STATES = new Set(['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT']);
const hsTrades = [];
let hsBars = 0, hsCalls = 0;
for (const sym of hsSyms) {
  const sd = path.join(HS_DIR, sym);
  const files = fs.readdirSync(sd).filter((x) => x.endsWith('.json')).sort();
  if (files.length < 3) continue;
  const o = new Float64Array(MAXM_HS).fill(NaN), h = new Float64Array(MAXM_HS).fill(NaN), l = new Float64Array(MAXM_HS).fill(NaN), c = new Float64Array(MAXM_HS).fill(NaN);
  const bv = new Float64Array(MAXM_HS).fill(NaN), tbb = new Float64Array(MAXM_HS).fill(NaN), idxC = new Float64Array(MAXM_HS).fill(NaN), mkC = new Float64Array(MAXM_HS).fill(NaN);
  const oi5 = new Map(), top5 = new Map(), glob5 = new Map();
  let minI = MAXM_HS, maxI = 0;
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(path.join(sd, f), 'utf8'));
    for (const r of (j.klines1m || [])) {
      if (r[0] >= CUTOFF_MS) continue;
      const i = Math.round((r[0] - T0_HS) / M1); if (i < 0 || i >= MAXM_HS || !(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
      o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; tbb[i] = Math.min(r[6], r[5]);
      if (i < minI) minI = i; if (i > maxI) maxI = i; hsBars++;
    }
    for (const r of (j.index1m || [])) { const i = Math.round((r[0] - T0_HS) / M1); if (i >= 0 && i < MAXM_HS && r[4] > 0) idxC[i] = r[4]; }
    for (const r of (j.mark1m || [])) { const i = Math.round((r[0] - T0_HS) / M1); if (i >= 0 && i < MAXM_HS && r[4] > 0) mkC[i] = r[4]; }
    for (const m5 of (j.metrics5m || [])) {
      if (m5.ts >= CUTOFF_MS) continue;
      const b = Math.round((m5.ts - T0_HS) / (5 * M1));
      if (m5.oiUsd > 0) oi5.set(b, m5.oiUsd);
      if (m5.topPosLS > 0) top5.set(b, m5.topPosLS);
      if (m5.globalAcctLS > 0) glob5.set(b, m5.globalAcctLS);
    }
  }
  const fMap = new Map(), bad = new Set();
  for (const fd of [...FUND_DIRS, 'token_scanner_30d_enriched']) {
    const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    const arr = Array.isArray(raw) ? raw : (raw.fundingArr || []);
    for (const e of arr) {
      const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate;
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1; if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
    }
  }
  for (const bk of bad) fMap.delete(bk);
  const fund = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  if (!fund.length || maxI - minI < 2500) continue;

  const qvP = new Float64Array(MAXM_HS + 1);
  for (let i = minI; i <= maxI; i++) qvP[i + 1] = qvP[i] + ((c[i] > 0 && bv[i] > 0) ? bv[i] * c[i] : 0);
  let busy = -1, fPtr = 0;
  for (let m = Math.max(1450, minI + 1450); m <= Math.min(MAXM_HS - 725, maxI - 2); m++) {
    if (m < busy) continue;
    const cm = c[m]; if (!(cm > 0 && bv[m] > 0 && c[m - 1440] > 0 && idxC[m] > 0)) continue;
    const chg24 = ((cm - c[m - 1440]) / c[m - 1440]) * 100; if (Math.abs(chg24) < 8) continue;
    const qv24 = qvP[m + 1] - qvP[m - 1439]; if (qv24 < 5_000_000) continue;
    const closeTs = T0_HS + (m + 1) * M1;
    while (fPtr < fund.length && fund[fPtr][0] <= closeTs) fPtr++;
    if (fPtr < 2) continue;
    const fr = fund[fPtr - 1][1], prevFr = fund[fPtr - 2][1];
    const iv = (fund[fPtr - 1][0] - fund[fPtr - 2][0]) / HOUR;
    if (closeTs - fund[fPtr - 1][0] > Math.max(iv, 1) * HOUR + 15 * M1) continue;

    // 48 rolling 15m candles + perpCvdBlend
    const candles = new Array(48); let ok = true, pB = 0, pS = 0, ptB = 0, ptS = 0;
    for (let b = 0; b < 48; b++) {
      const end = m - (47 - b) * 15, st = end - 14;
      if (!(o[st] > 0 && c[end] > 0)) { ok = false; break; }
      let hh = -Infinity, ll = Infinity, vv = 0, tq = 0;
      for (let k = st; k <= end; k++) {
        if (!(h[k] > 0 && l[k] > 0)) { ok = false; break; }
        if (h[k] > hh) hh = h[k]; if (l[k] < ll) ll = l[k];
        if (bv[k] > 0) { const q = bv[k] * c[k]; vv += q; tq += tbb[k] * c[k]; }
      }
      if (!ok) break;
      candles[b] = { openTime: T0_HS + st * M1, open: o[st], high: hh, low: ll, close: c[end], volume: vv };
      if (b >= 36) { const rg = Math.max(hh - ll, 1e-9), sh = Math.min(1, Math.max(0, (c[end] - ll) / rg)); pB += vv * sh; pS += vv * (1 - sh); ptB += tq; ptS += (vv - tq); }
    }
    if (!ok) continue;
    const pCvd = 0.7 * ((ptB + ptS) > 0 ? ((ptB - ptS) / (ptB + ptS)) * 100 : 0) + 0.3 * ((pB + pS) > 0 ? ((pB - pS) / (pB + pS)) * 100 : 0);
    const sCvd = pCvd * 0.72; // no spot1m in hires_s3 -> diagnostic index1m basis only!
    if (Math.abs(sCvd) < 6) continue;
    const b5 = Math.floor((closeTs - 5 * M1 - T0_HS) / (5 * M1));
    const oiN = oi5.get(b5) || 0, oi4 = oi5.get(b5 - 48) || 0;
    const oiChg = (oiN > 0 && oi4 > 0) ? ((oiN - oi4) / oi4) * 100 : 0;
    const basisPct = ((cm - idxC[m]) / idxC[m]) * 100;
    const topLS = top5.get(b5) || 1.0, globLS = glob5.get(b5);
    const retailPct = globLS > 0 ? (globLS / (1 + globLS)) * 100 : 50;
    hsCalls++;
    const ev = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cm, change24hPct: chg24, quoteVolume24h: qv24,
      candles, fundingRate: fr, fundingVelocity: fr - prevFr,
      nextFundingTimeMs: fund[fPtr - 1][0] + Math.round(Math.max(1, iv)) * HOUR,
      oiUsd: oiN, oiChangePct: oiChg, oiDivergenceBearish: false,
      perpSpotBasisPct: basisPct, topTraderLongShortRatio: topLS,
      retailLongRatioPct: retailPct, liqFlushDetected: chg24 <= -14 && oiChg <= -8,
      hasOnChainData: false, btcRelativeStrengthPct: chg24 - getBtcHs(m),
      pumpAgeLegs: chg24 > 60 ? 3 : chg24 > 25 ? 2 : 1, evaluatedAtMs: closeTs,
      perpCvdSlope: pCvd, spotCvdSlope: sCvd,
    });
    const stCode = ev.state.code; if (!ENTRY_STATES.has(stCode)) continue;
    const side = ev.tradePlan.direction === 'LONG' ? 1 : -1;
    const eIdx = m + 1; if (eIdx + 720 >= MAXM_HS || !(o[eIdx] > 0 && bv[eIdx] > 0)) continue;
    const ep = o[eIdx], slPx = side === 1 ? ep * 0.85 : ep * 1.15, entryTs = T0_HS + eIdx * M1;
    let exIdx = eIdx + 720, exPx = o[exIdx], okS = exPx > 0, cumF = 0, fp = fund.findIndex(([ft]) => ft >= entryTs);
    if (fp < 0) fp = fund.length;
    for (let i = 0; i < 720 && okS; i++) {
      const k = eIdx + i; if (!(o[k] > 0 && l[k] > 0 && h[k] >= l[k])) { okS = false; break; }
      const bt = T0_HS + k * M1;
      while (fp < fund.length && fund[fp][0] <= bt) { const [ft, fr2] = fund[fp]; const fi = Math.round((ft - T0_HS) / M1); const sm = mkC[fi] > 0 ? mkC[fi] : c[fi]; if (!(sm > 0)) { okS = false; break; } cumF += (-side) * (sm / ep) * fr2 * 100; fp++; }
      if ((side === 1 && l[k] <= slPx) || (side === -1 && h[k] >= slPx)) { exPx = side === 1 ? Math.min(o[k], slPx) * 0.98 : Math.max(o[k], slPx) * 1.02; exIdx = k + 1; break; }
    }
    const exitTs = T0_HS + exIdx * M1;
    if (!okS || fund[0][0] > entryTs || fund[fund.length - 1][0] < exitTs) continue;
    while (fp < fund.length && fund[fp][0] < exitTs) { const [ft, fr2] = fund[fp]; const fi = Math.round((ft - T0_HS) / M1); const sm = mkC[fi] > 0 ? mkC[fi] : c[fi]; if (!(sm > 0)) { okS = false; break; } cumF += (-side) * (sm / ep) * fr2 * 100; fp++; }
    if (!okS) continue;
    busy = exIdx;
    const gross = side * ((exPx - ep) / ep) * 100, fee = (0.002 + 0.002 * (exPx / ep)) * 100;
    hsTrades.push({ sym, state: stCode, dir: ev.tradePlan.direction, basis: r3(basisPct), preNov26: entryTs < SPLIT_NOV26, t: entryTs, exitTs, p40: r3(gross - fee + cumF), d40: r3(gross - fee), f40: r3(cumF), p12: r3(gross - (0.0006 + 0.0006 * (exPx / ep)) * 100 + cumF), p20: r3(gross - (0.001 + 0.001 * (exPx / ep)) * 100 + cumF) });
  }
}

// ---------- PART C: Unified 15m (`2025-07-01..2026-09-27`) side-by-side table ----------
const r21 = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/r21_21m_exact_mtm_results_trades.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
const normR21 = (x) => ({ sym: x.sym, t: x.t, exitTs: x.exitTs, p12: r3(x.tot + 0.28), p20: r3(x.tot + 0.20), p40: x.tot, d40: x.dir, f40: x.fund }); // R21 tot is 0.40% RT; add delta fee for P12/M20 parity (approx — R21 has 0 SL slip since noSL!)
const c6_15 = r21.filter((x) => x.arm === 'C6_12H_FNG_LT40' && x.t >= T0_15 && x.t < TEND_15 && x.qvEn >= 25000).map(normR21);
const r20c_15 = r21.filter((x) => x.arm === 'R20C_12H_FV' && x.t >= T0_15 && x.t < TEND_15).map(normR21);
const a0_15 = TR15.filter((x) => x.arm === 'A0_NATIVE_CTRL_A');
const a1L_15 = TR15.filter((x) => x.arm === 'A1_NATIVE_WIDE_12H' && x.dir === 'LONG');
const v4_15 = [...c6_15, ...r20c_15, ...a1L_15.filter((x) => x.state === 'CAPITULATION_FLIP')];
const v5_15 = [...c6_15, ...r20c_15]; // pure proven R21/R23 pair matched to 15m span

const out = {
  lab: 'long_trigger_lab_r24_native_engine_18m_cycle4',
  trialLedgerUpdate: { previousGlobal: 711, newVariants: 3, conservativeGlobal: 714, previousLong: 580, newLong: 583 },
  elapsedSec: r2((Date.now() - tStart) / 1000),
  invShort15m: {
    ALL: summ(inv15, 454),
    ORIG_STRONG_SHORT: summ(inv15.filter((x) => x.origState === 'STRONG_SHORT'), 454),
    ORIG_FLIP_SHORT: summ(inv15.filter((x) => x.origState === 'FLIP_SHORT'), 454),
    eras: {
      H2_25: summ(inv15.filter((x) => x.t < Date.UTC(2026, 0, 1)), 184),
      H1_26: summ(inv15.filter((x) => x.t >= Date.UTC(2026, 0, 1) && x.t < Date.UTC(2026, 6, 1)), 181),
      Q3_26: summ(inv15.filter((x) => x.t >= Date.UTC(2026, 6, 1)), 89),
    },
  },
  invShort30d_L2: {
    ALL: summ(inv30, 30),
    REAL_SPOT: summ(inv30.filter((x) => x.hasRealSpot), 30),
    NO_SPOT: summ(inv30.filter((x) => !x.hasRealSpot), 30),
    ORIG_STRONG_SHORT: summ(inv30.filter((x) => x.origState === 'STRONG_SHORT'), 30),
    ORIG_FLIP_SHORT: summ(inv30.filter((x) => x.origState === 'FLIP_SHORT'), 30),
  },
  hiresS3_OOS_index1m_diagnostic: {
    coins: hsSyms.length, bars: hsBars, nativeCalls: hsCalls,
    ALL_PRE_NOV26: summ(hsTrades.filter((x) => x.preNov26), 195),
    CAP_FLIP_PRE_NOV26: summ(hsTrades.filter((x) => x.preNov26 && x.state === 'CAPITULATION_FLIP'), 195),
    CAP_FLIP_BASIS_M25_PRE_NOV26: summ(hsTrades.filter((x) => x.preNov26 && x.state === 'CAPITULATION_FLIP' && x.basis <= -0.25), 195),
    STRONG_LONG_PRE_NOV26: summ(hsTrades.filter((x) => x.preNov26 && x.state === 'STRONG_LONG'), 195),
    STRONG_SHORT_PRE_NOV26: summ(hsTrades.filter((x) => x.preNov26 && x.state === 'STRONG_SHORT'), 195),
    FLIP_SHORT_PRE_NOV26: summ(hsTrades.filter((x) => x.preNov26 && x.state === 'FLIP_SHORT'), 195),
  },
  matched15mComparison_2025_07_to_2026_09: {
    V0_CTRL_A_LIVE_8H: summ(a0_15, 454),
    V1_CTRL_A_LONG_ONLY_12H: summ(a1L_15, 454),
    V2_CTRL_A_LONG_PLUS_INV_SHORT_12H: summ([...a1L_15, ...inv15], 454),
    V4_UPGRADED_HYBRID_C6_R20C_CAPFLIP: summ(v4_15, 454),
    V5_R21_C6_LIQ25K_PLUS_R20C_FV: summ(v5_15, 454),
  },
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log('\n=== R24 CYCLE 4 SUMMARY ===');
const p = (lbl, s) => console.log(`${lbl.padEnd(36)} | n=${String(s.n).padStart(4)} (${s.per2d || 0}/2d) | P12: WR=${s.p12_wr || 0}% ${s.p12_avg || 0}% $${s.pf3_p12?.eq || 0} | R40: WR=${s.r40_wr || 0}% PF=${s.r40_pf || 0} ${s.r40_avg || 0}% (d=${s.d40 || 0}% f=${s.f40 || 0}%) t=${s.dayT} exT10=${s.exTop10}% $${s.pf3_r40?.eq || 0}(k=${s.pf3_r40?.kill}, ${s.pf3_r40?.posMo}) d10=$${s.pf3_r40_d10?.eq || 0}`);
console.log('--- HONEST INV_SHORT_TO_LONG (15m vault) ---');
p('INV_SHORT_ALL (15m)', out.invShort15m.ALL);
p('  ORIG_STRONG_SHORT -> LONG', out.invShort15m.ORIG_STRONG_SHORT);
p('  ORIG_FLIP_SHORT -> LONG', out.invShort15m.ORIG_FLIP_SHORT);
p('  H2_25', out.invShort15m.eras.H2_25);
p('  H1_26', out.invShort15m.eras.H1_26);
p('  Q3_26', out.invShort15m.eras.Q3_26);
console.log('--- HONEST INV_SHORT_TO_LONG (blind 30d L2) ---');
p('INV_SHORT_ALL (30d)', out.invShort30d_L2.ALL);
p('  REAL_SPOT -> LONG', out.invShort30d_L2.REAL_SPOT);
p('  NO_SPOT -> LONG', out.invShort30d_L2.NO_SPOT);
p('  ORIG_STRONG_SHORT -> LONG', out.invShort30d_L2.ORIG_STRONG_SHORT);
p('  ORIG_FLIP_SHORT -> LONG', out.invShort30d_L2.ORIG_FLIP_SHORT);
console.log('--- hires_s3 25c PRE-NOV26 OOS (index1m diagnostic!) ---');
console.log(`coins=${hsSyms.length} bars=${hsBars} calls=${hsCalls}`);
p('HS CAP_FLIP (pre-Nov26)', out.hiresS3_OOS_index1m_diagnostic.CAP_FLIP_PRE_NOV26);
p('HS CAP_FLIP b<=-0.25 (pre-Nov26)', out.hiresS3_OOS_index1m_diagnostic.CAP_FLIP_BASIS_M25_PRE_NOV26);
p('HS STRONG_LONG (pre-Nov26)', out.hiresS3_OOS_index1m_diagnostic.STRONG_LONG_PRE_NOV26);
p('HS STRONG_SHORT (pre-Nov26)', out.hiresS3_OOS_index1m_diagnostic.STRONG_SHORT_PRE_NOV26);
p('HS FLIP_SHORT (pre-Nov26)', out.hiresS3_OOS_index1m_diagnostic.FLIP_SHORT_PRE_NOV26);
console.log('--- MATCHED 15M (`2025-07 .. 2026-09`) PORTFOLIO TABLE ---');
for (const [k, v] of Object.entries(out.matched15mComparison_2025_07_to_2026_09)) p(k, v);
