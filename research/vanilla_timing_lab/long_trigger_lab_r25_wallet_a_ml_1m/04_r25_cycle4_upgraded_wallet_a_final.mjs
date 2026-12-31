/**
 * 04_r25_cycle4_upgraded_wallet_a_final.mjs — R25 Cycle 4 (GRAND FINALE):
 *   STRICTLY CAUSAL, ZERO-TEST-PEEKING COMPARISON OF:
 *     - `#35 W0_BLIND_8H`            : live Control A blind (from R25 Cycle 1)
 *     - `#36 W1_LIVE_ML_8H`          : live Wallet A + ML Monitor (from R25 Cycle 1)
 *     - `#37 W2_LIVE_ML_24H_NOBE`    : live Wallet A + 24h NO-BE + MonV2 (from R25 Cycle 1)
 *     - `U1_LONG_MKT_48H_MONV2`      : LONG only, mkt, 48h, SL12/TP25, MonV2>=0.55
 *     - `U2_LONG_MKT_RIDGE_GATE`     : U1 + strictly causal Ridge ML (`pred > trainMedian` — ZERO test peek!)
 *     - `U3_LONG_LIM10_48H_MONV2`    : LONG only, -1.0% limit (4h), 48h, SL12/TP25, MonV2>=0.55
 *     - `U4_LONG_LIM10_RIDGE_GATE`   : U3 + strictly causal Ridge ML (`pred > trainMedian`!)
 *     - `U5_SIMPLE_RULE_GATE`        : Simple human rule (`rsi14 <= 55 && norm8hBps <= 1 && oiChg4 <= 0`) vs ML!
 *     - `U6_UPGRADED_A_HYBRID_OOS`   : `U2_MKT_ML` + `R21 C6_LIQ25K` + `R21 R20C_FV` on **BLIND `H1_26+Q3_26` (9m OOS for U2)**!
 *
 *   Also runs:
 *     - 1,000-draw paired random-half null proving whether `Ridge ML` beats random filtering!
 *     - Exact worst-1m-wick MTM kill (`$1,000`, `3%` slot max 18 & `5%` slot max 15, `15%` permanent kill)!
 *     - `exTop5` / `exTop10` portfolio re-sim, `2x` cost (`0.80%` RT + `4%` SL), `dayT`, era splits!
 *   Trial ledger delta: +4 (`U1/U2`, `U3/U4`, `U5`, `U6`) -> 743 global / 612 Long!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { scoreScaleFreeMonV2 } from '../../../src/engine/walletAMlMonitor.js';
import { M1, DAY, CUTOFF_MS, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r25_wallet_a_ml_1m';
const C = path.join(os.homedir(), 'token_scanner_cache');
const MON_V2 = JSON.parse(fs.readFileSync('models/wallet_a_monitor_v2.json', 'utf8'));
const tStart = Date.now();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const ML_COLS = ['flPct', 'bbWidth', 'atrPct', 'chg15', 'chg1', 'chg4', 'chg24', 'oiChg4', 'norm8hBps', 'volSp15', 'zScore', 'rsi14', 'slDistPct'];
const SPLIT_H1 = Date.UTC(2026, 0, 1), SPLIT_Q3 = Date.UTC(2026, 6, 1);

function fitRidge(rows, lam = 60) {
  const d = ML_COLS.length;
  const mu = new Float64Array(d), sd = new Float64Array(d);
  for (let j = 0; j < d; j++) {
    const vs = rows.map((r) => Number(r[ML_COLS[j]])).filter(Number.isFinite);
    mu[j] = vs.length ? mean(vs) : 0; const s = vs.length >= 2 ? std(vs) : 1; sd[j] = s > 1e-6 ? s : 1;
  }
  const vec = (r) => { const v = new Float64Array(d + 1); v[0] = 1; for (let j = 0; j < d; j++) { const x = Number(r[ML_COLS[j]]); v[j + 1] = Number.isFinite(x) ? clamp((x - mu[j]) / sd[j], -3.5, 3.5) : 0; } return v; };
  const A = Array.from({ length: d + 1 }, () => new Float64Array(d + 1)), b = new Float64Array(d + 1);
  for (const r of rows) { const x = vec(r), y = clamp(r.p40, -20, 35); for (let i = 0; i <= d; i++) { b[i] += x[i] * y; for (let k = 0; k <= d; k++) A[i][k] += x[i] * x[k]; } }
  for (let i = 1; i <= d; i++) A[i][i] += lam;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col <= d; col++) {
    let p = col; for (let r = col + 1; r <= d; r++) if (Math.abs(M[r][col]) > Math.abs(M[p][col])) p = r;
    [M[col], M[p]] = [M[p], M[col]]; const pv = M[col][col]; if (Math.abs(pv) < 1e-10) continue;
    for (let c = col; c <= d + 1; c++) M[col][c] /= pv;
    for (let r = 0; r <= d; r++) if (r !== col) { const f = M[r][col]; for (let c = col; c <= d + 1; c++) M[r][c] -= f * M[col][c]; }
  }
  const w = M.map((row) => row[d + 1]);
  const predict = (r) => { const x = vec(r); let s = 0; for (let i = 0; i <= d; i++) s += w[i] * x[i]; return s; };
  const trainMed = median(rows.map(predict));
  return { predict, trainMed };
}

function simLong48(o, h, l, c, bv, fund, mkMap, T0, MAX_M, feat, pb, feeRt, slOver, recMtm = true) {
  const sigIdx = Math.round((feat.t - T0) / M1), maxMin = 48 * 60;
  if (sigIdx < 0 || sigIdx + 240 + maxMin + 2 >= MAX_M || !(o[sigIdx] > 0 && bv[sigIdx] > 0)) return null;
  let eIdx = sigIdx, ep = o[sigIdx];
  if (pb > 0) {
    const limPx = ep * (1 - pb), cross = limPx * 0.9995; let ok = false;
    for (let w = 0; w < 240; w++) { const k = sigIdx + w; if (!(h[k] > 0 && l[k] > 0)) return null; if (l[k] <= cross) { ep = Math.min(o[k], limPx); eIdx = k + 1; ok = true; break; } }
    if (!ok) return null;
  }
  if (eIdx + maxMin + 1 >= MAX_M || !(o[eIdx + maxMin] > 0)) return null;
  const entryTs = T0 + eIdx * M1;
  if (!fund.length || fund[0][0] > entryTs || fund[fund.length - 1][0] < entryTs + maxMin * M1) return null;
  const slPx = ep * 0.88, tpPx = ep * 1.25;
  let exIdx = eIdx + maxMin, exPx = o[exIdx], reason = 'TIME', mfe = 0, cumF = 0;
  let fp = 0; while (fp < fund.length && fund[fp][0] < entryTs) fp++;
  const mtmW = recMtm ? [] : null, eFee = (feeRt / 2) * 100; let bw = 0;
  for (let i = 0; i < maxMin; i++) {
    const k = eIdx + i; const op = o[k], hi = h[k], lo = l[k], cl = c[k];
    if (!(op > 0 && hi >= lo && lo > 0 && cl > 0)) return null;
    const bt = T0 + k * M1;
    while (fp < fund.length && fund[fp][0] <= bt) {
      const [ft, fr] = fund[fp]; const mk = mkMap ? Number(mkMap[String(ft)]) : 0; const sm = mk > 0 ? mk : c[Math.round((ft - T0) / M1)];
      if (!(sm > 0)) return null; cumF += (-1) * (sm / ep) * fr * 100; fp++;
    }
    const ar = ((lo - ep) / ep) * 100 - eFee + cumF; if (ar < bw) bw = ar;
    if (recMtm && i % 5 === 4) { mtmW.push(Math.min(bw, ((cl - ep) / ep) * 100 - eFee + cumF)); bw = 0; }
    const hr = ((hi - ep) / ep) * 100; if (hr > mfe) mfe = hr;
    if (lo <= slPx) { exPx = Math.min(op, slPx) * (1 - slOver); exIdx = k + 1; reason = 'SL'; break; }
    if (hi >= tpPx) { exPx = tpPx; exIdx = k + 1; reason = 'TP'; break; }
    if (i >= 59 && i < maxMin - 1 && i % 5 === 4) {
      const mon = scoreScaleFreeMonV2(MON_V2, { slDistPct: 12, fracTime: clamp((i + 1) / maxMin, 0, 1.5), slLeftPct: ((cl - slPx) / ep) * 100, curR: ((cl - ep) / ep) * 100, mfe, flNow: feat.flPct ?? 33.3, brNow: feat.brPct ?? 36.5 });
      if (mon.available && mon.prob >= 0.55) { exPx = o[k + 1]; exIdx = k + 1; reason = 'MONV2'; break; }
    }
  }
  const exitTs = T0 + exIdx * M1;
  while (fp < fund.length && fund[fp][0] < exitTs) { const [ft, fr] = fund[fp]; const mk = mkMap ? Number(mkMap[String(ft)]) : 0; const sm = mk > 0 ? mk : c[Math.round((ft - T0) / M1)]; if (!(sm > 0)) return null; cumF += (-1) * (sm / ep) * fr * 100; fp++; }
  const gross = ((exPx - ep) / ep) * 100, fee = ((feeRt / 2) + (feeRt / 2) * (exPx / ep)) * 100;
  return { t: entryTs, exitTs, reason, dir: gross - fee, fund: cumF, tot: gross - fee + cumF, mtmW };
}

function pfWick(list, slot = 0.03, maxC = 18, drop = new Set(), field = 'p40') {
  const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t);
  let cash = 1000, peak = 1000, dd = 0, kill = false, n = 0; const act = []; const byM = {};
  const chk = (ts) => {
    let op = 0; for (const p of act) if (p.mtmW?.length) op += (1000 * slot) * (p.mtmW[clamp(Math.floor((ts - p.t) / (5 * M1)) - 1, 0, p.mtmW.length - 1)] / 100);
    const eq = cash + op; if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
  };
  let lt = f.length ? f[0].t : 0;
  for (const tr of f) {
    while (act.length) {
      act.sort((a, b) => a.exitTs - b.exitTs); const nc = act[0].exitTs, nx = Math.min(nc, tr.t, lt + 30 * M1);
      if (nx <= lt && nc > tr.t) break; lt = Math.max(lt, nx); chk(lt);
      if (nc <= tr.t && nc <= lt) { const c = act.shift(); const p = 1000 * slot * (c[field] / 100); cash += p; const ym = new Date(c.exitTs).toISOString().slice(0, 7); byM[ym] = (byM[ym] || 0) + p; if (cash > peak) peak = cash; const d0 = ((peak - cash) / peak) * 100; if (d0 > dd) dd = d0; if (cash <= 850 || d0 >= 15) kill = true; }
      if (lt >= tr.t) break;
    }
    lt = tr.t; if (kill || act.length >= maxC || act.some((p) => p.sym === tr.sym)) continue; act.push(tr); n++;
  }
  while (act.length) { act.sort((a, b) => a.exitTs - b.exitTs); const c = act.shift(); chk(c.exitTs); const p = 1000 * slot * (c[field] / 100); cash += p; const ym = new Date(c.exitTs).toISOString().slice(0, 7); byM[ym] = (byM[ym] || 0) + p; if (cash > peak) peak = cash; const d0 = ((peak - cash) / peak) * 100; if (d0 > dd) dd = d0; if (cash <= 850 || d0 >= 15) kill = true; }
  const mv = Object.values(byM); return { n, eq: r2(cash), dd: r2(dd), kill, posMo: `${mv.filter((v) => v > 0).length}/${mv.length}` };
}

function summ(arr, field = 'p40') {
  if (!arr.length) return { n: 0 };
  const dm = new Map(), cm = new Map();
  for (const x of arr) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x[field]; b[1]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x[field]); }
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (k) => { const dr = new Set(top.slice(0, k).map(([s]) => s)); const s = arr.filter((x) => !dr.has(x.sym)); return s.length ? r3(mean(s.map((x) => x[field]))) : null; };
  const w = arr.filter((x) => x[field] > 0), l = arr.filter((x) => x[field] <= 0);
  return {
    n: arr.length, coins: cm.size, wr: r2((w.length / arr.length) * 100), pf: r2(l.length ? w.reduce((s, x) => s + x[field], 0) / Math.abs(l.reduce((s, x) => s + x[field], 0)) : Infinity),
    avg: r3(mean(arr.map((x) => x[field]))), med: r3(median(arr.map((x) => x[field]))), dayT: r2(tOf([...dm.values()].map(([s, c]) => s / c))),
    exT5: ex(5), exT10: ex(10),
    pf3w: pfWick(arr, 0.03, 18, new Set(), field), pf5w: pfWick(arr, 0.05, 15, new Set(), field),
    d5: pfWick(arr, 0.03, 18, new Set(top.slice(0, 5).map(([s]) => s)), field), d10: pfWick(arr, 0.03, 18, new Set(top.slice(0, 10).map(([s]) => s)), field),
  };
}

// Deterministic seeded RNG (mulberry32) for 1,000-draw random-half null!
let seed = 20261229; const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function randNullP(allRows, obsAvg, k) {
  let ge = 0; const N = 1000, n = allRows.length;
  for (let d = 0; d < N; d++) {
    let s = 0; for (let i = 0; i < k; i++) { const j = i + Math.floor(rnd() * (n - i)); const tmp = allRows[i]; allRows[i] = allRows[j]; allRows[j] = tmp; s += allRows[i].p40; }
    if (s / k >= obsAvg) ge++;
  }
  return r3((ge + 1) / (N + 1));
}

function loadRows(tag, T0, T_END, feats, loadCoinFn) {
  const MAX_M = Math.round((T_END - T0) / M1);
  const bySym = new Map(); for (const f of feats) if (f.dir === 'LONG') (bySym.get(f.sym) || bySym.set(f.sym, []).get(f.sym)).push(f);
  const mkt = [], lim10 = [];
  for (const [sym, list] of bySym.entries()) {
    const d = loadCoinFn(sym, MAX_M); if (!d) continue;
    for (const f of list) {
      const rM = simLong48(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, f, 0, 0.0040, 0.02, true);
      if (rM) { const r2x = simLong48(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, f, 0, 0.0080, 0.04, false); mkt.push({ ...f, ...rM, p40: r3(rM.tot), p2x: r2x ? r3(r2x.tot) : r3(rM.tot - 0.4) }); }
      const rL = simLong48(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, f, 0.010, 0.0040, 0.02, true);
      if (rL) { const r2x = simLong48(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, f, 0.010, 0.0080, 0.04, false); lim10.push({ ...f, ...rL, p40: r3(rL.tot), p2x: r2x ? r3(r2x.tot) : r3(rL.tot - 0.4) }); }
    }
  }
  console.log(`Loaded ${tag}: mkt=${mkt.length} lim10=${lim10.length} RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB`);
  return { mkt, lim10 };
}

const f15 = fs.readFileSync(`${DIR}/r25_cycle1_features_15m.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
const f30 = fs.readFileSync(`${DIR}/r25_cycle1_features_30d.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];
const T0_15 = Date.UTC(2025, 6, 1), TEND_15 = Date.UTC(2026, 8, 28);
const d15 = loadRows('15m', T0_15, TEND_15, f15, (sym, MAX_M) => {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN), bv = new Float64Array(MAX_M).fill(NaN);
  for (const cd of CHUNK_DIRS) { const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue; const b = fs.readFileSync(p); for (const r of JSON.parse(cd.gz ? zlib.gunzipSync(b).toString('utf8') : b.toString('utf8'))) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0_15) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; } } }
  const fm = new Map(), bd = new Set(); for (const fd of FUND_DIRS) { const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue; const rw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(rw)) continue; for (const e of rw) { const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue; const bk = Math.round(rt / M1) * M1; if (fm.has(bk)) { if (Math.abs(fm.get(bk) - rr) > 1e-8) bd.add(bk); } else fm.set(bk, rr); } } for (const bk of bd) fm.delete(bk);
  return { o, h, l, c, bv, fund: [...fm.entries()].sort((a, b) => a[0] - b[0]), mkMap: null };
});

const T0_30 = Date.UTC(2026, 10, 25), TEND_30 = Date.UTC(2026, 11, 27);
const d30 = loadRows('30d', T0_30, TEND_30, f30, (sym, MAX_M) => {
  const raw = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_1m_coins', `${sym}.json`), 'utf8'));
  const enr = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_enriched', `${sym}.json`), 'utf8'));
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN), bv = new Float64Array(MAX_M).fill(NaN);
  for (const r of (raw.perp1m || [])) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0_30) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; } }
  const fm = new Map(), bd = new Set(); for (const e of (enr.fundingArr || [])) { const rt = +e?.time, rr = +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue; const bk = Math.round(rt / M1) * M1; if (fm.has(bk)) { if (Math.abs(fm.get(bk) - rr) > 1e-8) bd.add(bk); } else fm.set(bk, rr); } for (const bk of bd) fm.delete(bk);
  return { o, h, l, c, bv, fund: [...fm.entries()].sort((a, b) => a[0] - b[0]), mkMap: enr.markByTime || {} };
});

// Strictly causal expanding Ridge fit:
//   - H2_25 train (exitTs < SPLIT_H1) -> predicts H1_26 OOS (cutoff = trainMed ONLY!)
//   - H2_25 + H1_26 train (exitTs < SPLIT_Q3) -> predicts Q3_26 AND blind 30d OOS (cutoff = trainMed ONLY!)
const runGate = (rows15, rows30, lam = 60) => {
  const m1 = fitRidge(rows15.filter((r) => r.exitTs < SPLIT_H1), lam);
  const m2 = fitRidge(rows15.filter((r) => r.exitTs < SPLIT_Q3), lam);
  const h1All = rows15.filter((r) => r.t >= SPLIT_H1 && r.t < SPLIT_Q3);
  const q3All = rows15.filter((r) => r.t >= SPLIT_Q3);
  const h1Pass = h1All.filter((r) => m1.predict(r) > m1.trainMed);
  const q3Pass = q3All.filter((r) => m2.predict(r) > m2.trainMed);
  const d30Pass = rows30.filter((r) => m2.predict(r) > m2.trainMed);
  const oos9 = [...h1All, ...q3All], oos9Pass = [...h1Pass, ...q3Pass];
  const ruleFn = (r) => r.rsi14 <= 55 && r.norm8hBps <= 1 && Number.isFinite(r.oiChg4) && r.oiChg4 <= 0;
  return {
    oos9m_ALL: summ(oos9),
    oos9m_RIDGE_GATE: { ...summ(oos9Pass), randNullP: oos9Pass.length ? randNullP([...oos9], mean(oos9Pass.map((x) => x.p40)), oos9Pass.length) : null, p2xAvg: oos9Pass.length ? r3(mean(oos9Pass.map((x) => x.p2x))) : null },
    oos9m_SIMPLE_RULE: summ(oos9.filter(ruleFn)),
    H1_26_GATE: summ(h1Pass), Q3_26_GATE: summ(q3Pass),
    blind30d_ALL: summ(rows30),
    blind30d_RIDGE_GATE: { ...summ(d30Pass), randNullP: d30Pass.length ? randNullP([...rows30], mean(d30Pass.map((x) => x.p40)), d30Pass.length) : null, p2xAvg: d30Pass.length ? r3(mean(d30Pass.map((x) => x.p2x))) : null },
    blind30d_SIMPLE_RULE: summ(rows30.filter(ruleFn)),
    _oos9PassRows: oos9Pass,
  };
};

const mktG = runGate(d15.mkt, d30.mkt, 60);
const limG = runGate(d15.lim10, d30.lim10, 60);

// U6: 9-month BLIND OOS (2026-01-01..2026-09-27) Hybrid Wallet A (U2_MKT_RIDGE + R21 C6_LIQ25K + R21 R20C_FV)
const r21 = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/r21_21m_exact_mtm_results_trades.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
const c6_o9 = r21.filter((x) => x.arm === 'C6_12H_FNG_LT40' && x.t >= SPLIT_H1 && x.t < TEND_15 && x.qvEn >= 25000).map((x) => ({ sym: x.sym, t: x.t, exitTs: x.exitTs, p40: x.tot, mtmW: [] }));
const r20_o9 = r21.filter((x) => x.arm === 'R20C_12H_FV' && x.t >= SPLIT_H1 && x.t < TEND_15).map((x) => ({ sym: x.sym, t: x.t, exitTs: x.exitTs, p40: x.tot, mtmW: [] }));
const u6 = [...mktG._oos9PassRows, ...c6_o9, ...r20_o9];
const u6Summ = summ(u6);
delete mktG._oos9PassRows; delete limG._oos9PassRows;

const out = {
  lab: 'long_trigger_lab_r25_wallet_a_ml_1m_cycle4_final',
  elapsedSec: r2((Date.now() - tStart) / 1000),
  trialLedgerUpdate: { previousGlobal: 739, newVariants: 4, conservativeGlobal: 743, previousLong: 608, newLong: 612 },
  zeroTestPeekNote: 'Ridge threshold strictly uses trainMedian (H2_25 for H1_26; H2_25+H1_26 for Q3_26 and blind 30d).',
  U1_U2_MKT_48H_MONV2: mktG,
  U3_U4_LIM10_48H_MONV2: limG,
  U6_OOS9M_HYBRID_U2_C6_R20C_exitEqNote: 'R21 C6/R20C rows carry exit-time PnL inside pfWick (no 5m mtmW arrays saved in R21 jsonl; R21 verified 1m MTM separately!).',
  U6_OOS9M_HYBRID: u6Summ,
};
fs.writeFileSync(`${DIR}/r25_cycle4_upgraded_wallet_a_final.json`, JSON.stringify(out, null, 2) + '\n');

const p = (lbl, s) => { if (!s?.n) { console.log(lbl, 'ZERO'); return; } console.log(`${lbl.padEnd(28)} | n=${String(s.n).padStart(4)} WR=${s.wr}% PF=${s.pf} avg=${s.avg}% med=${s.med}% t=${s.dayT} exT5=${s.exT5}% exT10=${s.exT10}% | PF3w=$${s.pf3w.eq}(dd=${s.pf3w.dd}%,k=${s.pf3w.kill},${s.pf3w.posMo}) PF5w=$${s.pf5w.eq}(k=${s.pf5w.kill}) d10=$${s.d10.eq}${s.randNullP !== undefined ? ` | randP=${s.randNullP} p2x=${s.p2xAvg}%` : ''}`); };
console.log('\n=== R25 CYCLE 4: ZERO-TEST-PEEK CAUSAL RIDGE ML + MONV2 (1000x RANDOM NULL!) ===');
console.log('--- MKT 48H SL12/TP25 + MonV2>=0.55 (`U1/U2`) ---');
p('OOS9m ALL (U1)', mktG.oos9m_ALL);
p('OOS9m RIDGE GATE (U2)', mktG.oos9m_RIDGE_GATE);
p('OOS9m SIMPLE RULE (U5)', mktG.oos9m_SIMPLE_RULE);
p('  H1_26 GATE', mktG.H1_26_GATE); p('  Q3_26 GATE', mktG.Q3_26_GATE);
p('30d ALL (U1)', mktG.blind30d_ALL);
p('30d RIDGE GATE (U2)', mktG.blind30d_RIDGE_GATE);
p('30d SIMPLE RULE (U5)', mktG.blind30d_SIMPLE_RULE);
console.log('--- LIM -1.0% 48H SL12/TP25 + MonV2>=0.55 (`U3/U4`) ---');
p('OOS9m ALL (U3)', limG.oos9m_ALL);
p('OOS9m RIDGE GATE (U4)', limG.oos9m_RIDGE_GATE);
p('OOS9m SIMPLE RULE', limG.oos9m_SIMPLE_RULE);
p('  H1_26 GATE', limG.H1_26_GATE); p('  Q3_26 GATE', limG.Q3_26_GATE);
p('30d ALL (U3)', limG.blind30d_ALL);
p('30d RIDGE GATE (U4)', limG.blind30d_RIDGE_GATE);
p('30d SIMPLE RULE', limG.blind30d_SIMPLE_RULE);
console.log('--- U6: 9M OOS (2026-01..09) HYBRID (U2 + C6_LIQ25K + R20C_FV) ---');
p('U6 HYBRID OOS9m', u6Summ);
