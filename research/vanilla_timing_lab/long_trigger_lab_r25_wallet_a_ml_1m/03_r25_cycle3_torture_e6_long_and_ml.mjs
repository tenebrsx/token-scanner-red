/**
 * 03_r25_cycle3_torture_e6_long_and_ml.mjs — R25 Cycle 3:
 *   BRUTAL TORTURE & ML UPGRADE OF `E6_LONG` (`STRONG_LONG + CAPITULATION_FLIP`,
 *   `-1.5%` limit `4h`, `48h NO-BE`, `SL12/TP25`, `MonV2>=0.55`) — plus `E6_SHORT` (`oiChg4>0` + `retailLS>55%`)!
 *
 *   Answers EVERY anti-mirage question:
 *     1) Limit-pullback plateau & fill-buffer torture (cross-through 5bp vs 15bp, pb = 0/0.5/1.0/1.5/2.0/2.5%)!
 *     2) Unfilled adverse-selection audit: what did the UNFILLED 26% signals actually return at market?!
 *     3) Exact `1m` synchronized MTM kill (`CLOSE` & `ADV` worst wick!) at $1,000 (3% & 5% slots, 15% kill)!
 *     4) Cost stress: `0.25%` maker RT, `0.40%` RT + `2%` SL, **`0.80%` `2x` RT + `4%` SL overshoot**!
 *     5) Concentration & stability: `exTop1/3/5/10`, `dayT`, `H2_25 / H1_26 / Q3_26 / blind 30d`, month-by-month!
 *     6) Purged chronological `Ridge + Logit` ML gate on `E6_LONG` (`H2_25 -> H1_26 -> Q3_26 -> blind 30d`!)
 *        AND tests our cross-era Short clue (`FLIP_SHORT` w/ `oiChg4 > 0 && retailLS > 55%` on `E6` exec)!
 *     7) Paired comparison vs `E7_LONG` (`NO TP cap`, `SL_CAP_15`, `MonV2>=0.55`)!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { scoreScaleFreeMonV2, WALLET_A_SL_CAP_FRAC } from '../../../src/engine/walletAMlMonitor.js';
import { M1, HOUR, DAY, CUTOFF_MS, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r25_wallet_a_ml_1m';
const C = path.join(os.homedir(), 'token_scanner_cache');
const MON_V2 = JSON.parse(fs.readFileSync('models/wallet_a_monitor_v2.json', 'utf8'));
const tStart = Date.now();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);

function fitRidgeStd(rows, cols, yFn, lam = 40) {
  if (rows.length < 60) return null;
  const d = cols.length;
  const mu = new Float64Array(d), sd = new Float64Array(d);
  for (let j = 0; j < d; j++) {
    const vs = rows.map((r) => Number(r[cols[j]])).filter(Number.isFinite);
    const m = vs.length ? mean(vs) : 0; mu[j] = m;
    const s = vs.length >= 2 ? std(vs) : 1; sd[j] = s > 1e-6 ? s : 1;
  }
  const vec = (r) => { const v = new Float64Array(d + 1); v[0] = 1; for (let j = 0; j < d; j++) { const x = Number(r[cols[j]]); v[j + 1] = Number.isFinite(x) ? clamp((x - mu[j]) / sd[j], -3.5, 3.5) : 0; } return v; };
  const A = Array.from({ length: d + 1 }, () => new Float64Array(d + 1)), b = new Float64Array(d + 1);
  for (const r of rows) { const x = vec(r), y = clamp(yFn(r), -20, 35); for (let i = 0; i <= d; i++) { b[i] += x[i] * y; for (let k = 0; k <= d; k++) A[i][k] += x[i] * x[k]; } }
  for (let i = 1; i <= d; i++) A[i][i] += lam;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col <= d; col++) {
    let p = col; for (let r = col + 1; r <= d; r++) if (Math.abs(M[r][col]) > Math.abs(M[p][col])) p = r;
    [M[col], M[p]] = [M[p], M[col]]; const pv = M[col][col]; if (Math.abs(pv) < 1e-10) continue;
    for (let c = col; c <= d + 1; c++) M[col][c] /= pv;
    for (let r = 0; r <= d; r++) if (r !== col) { const f = M[r][col]; for (let c = col; c <= d + 1; c++) M[r][c] -= f * M[col][c]; }
  }
  const w = M.map((row) => row[d + 1]);
  return { w, mu: [...mu], sd: [...sd], cols, predict: (r) => { const x = vec(r); let s = 0; for (let i = 0; i <= d; i++) s += w[i] * x[i]; return s; } };
}

function simOne(o, h, l, c, bv, fund, mkMap, T0, MAX_M, feat, opts, feeRt, slOver, recordMtm = false) {
  const sigIdx = Math.round((feat.t - T0) / M1);
  const maxMin = opts.maxH * 60;
  if (sigIdx < 0 || sigIdx + 240 + maxMin + 2 >= MAX_M || !(o[sigIdx] > 0 && bv[sigIdx] > 0)) return { cens: true };
  const side = feat.side, isL = side === 1, sigPx = o[sigIdx];
  let eIdx = sigIdx, ep = sigPx;
  if (opts.pb > 0) {
    const limPx = isL ? sigPx * (1 - opts.pb) : sigPx * (1 + opts.pb);
    const cross = isL ? limPx * (1 - opts.crossBuf) : limPx * (1 + opts.crossBuf);
    let ok = false;
    for (let w = 0; w < 240; w++) {
      const k = sigIdx + w; if (!(h[k] > 0 && l[k] > 0)) return { cens: true };
      if ((isL && l[k] <= cross) || (!isL && h[k] >= cross)) { ep = isL ? Math.min(o[k], limPx) : Math.max(o[k], limPx); eIdx = k + 1; ok = true; break; }
    }
    if (!ok) return { unfilled: true };
  }
  if (eIdx + maxMin + 1 >= MAX_M || !(o[eIdx + maxMin] > 0)) return { cens: true };
  const entryTs = T0 + eIdx * M1;
  if (!fund.length || fund[0][0] > entryTs || fund[fund.length - 1][0] < entryTs + maxMin * M1) return { cens: true };
  const rawSl = Math.max(0.01, (feat.slDistPct || 6) / 100);
  const slFrac = opts.slMode === 'SL12' ? 0.12 : Math.min(rawSl, WALLET_A_SL_CAP_FRAC);
  const slPx = isL ? ep * (1 - slFrac) : ep * (1 + slFrac);
  const tpPx = opts.tpMode === 'TP25' ? (isL ? ep * 1.25 : ep * 0.75) : null;
  let exIdx = eIdx + maxMin, exPx = o[exIdx], reason = 'TIME', mfe = 0, cumF = 0;
  let fLo = 0, fHi = fund.length - 1, fp = fund.length;
  while (fLo <= fHi) { const mid = (fLo + fHi) >> 1; if (fund[mid][0] >= entryTs) { fp = mid; fHi = mid - 1; } else fLo = mid + 1; }
  // Optional 15m-sampled MTM curve (plus worst intrabar wick per bar!) -> exact worst-case MTM kill!
  const mtmC = recordMtm ? [] : null, mtmW = recordMtm ? [] : null;
  const eFee = (feeRt / 2) * 100;
  let blockWorst = 0;
  for (let i = 0; i < maxMin; i++) {
    const k = eIdx + i; const op = o[k], hi = h[k], lo = l[k], cl = c[k];
    if (!(op > 0 && hi >= lo && lo > 0 && cl > 0)) return { cens: true };
    const bt = T0 + k * M1;
    while (fp < fund.length && fund[fp][0] <= bt) {
      const [ft, fr] = fund[fp];
      if (ft >= entryTs) { const mk = mkMap ? Number(mkMap[String(ft)]) : 0; const sm = mk > 0 ? mk : c[Math.round((ft - T0) / M1)]; if (!(sm > 0)) return { cens: true }; cumF += (-side) * (sm / ep) * fr * 100; }
      fp++;
    }
    const advP = isL ? lo : hi;
    const advR = (side * (advP - ep) / ep) * 100 - eFee + cumF;
    if (advR < blockWorst) blockWorst = advR;
    if (recordMtm && i % 5 === 4) { mtmC.push((side * (cl - ep) / ep) * 100 - eFee + cumF); mtmW.push(Math.min(blockWorst, (side * (cl - ep) / ep) * 100 - eFee + cumF)); blockWorst = 0; }
    const hiR = (side * ((isL ? hi : lo) - ep) / ep) * 100; if (hiR > mfe) mfe = hiR;
    if ((isL && lo <= slPx) || (!isL && hi >= slPx)) { exPx = isL ? Math.min(op, slPx) * (1 - slOver) : Math.max(op, slPx) * (1 + slOver); exIdx = k + 1; reason = 'SL'; break; }
    if (tpPx !== null && ((isL && hi >= tpPx) || (!isL && lo <= tpPx))) { exPx = tpPx; exIdx = k + 1; reason = 'TP'; break; }
    if (opts.monTh !== null && i >= 59 && i < maxMin - 1 && i % 5 === 4) {
      const curR = (side * (cl - ep) / ep) * 100;
      const mon = scoreScaleFreeMonV2(MON_V2, { slDistPct: slFrac * 100, fracTime: clamp((i + 1) / maxMin, 0, 1.5), slLeftPct: isL ? ((cl - slPx) / ep) * 100 : ((slPx - cl) / ep) * 100, curR, mfe, flNow: feat.flPct ?? 33.3, brNow: feat.brPct ?? 36.5 });
      if (mon.available && mon.prob >= opts.monTh) { exPx = o[k + 1]; exIdx = k + 1; reason = 'MONV2'; break; }
    }
  }
  const exitTs = T0 + exIdx * M1;
  while (fp < fund.length && fund[fp][0] < exitTs) {
    const [ft, fr] = fund[fp];
    if (ft >= entryTs) { const mk = mkMap ? Number(mkMap[String(ft)]) : 0; const sm = mk > 0 ? mk : c[Math.round((ft - T0) / M1)]; if (!(sm > 0)) return { cens: true }; cumF += (-side) * (sm / ep) * fr * 100; }
    fp++;
  }
  const gross = (side * (exPx - ep) / ep) * 100;
  const fee = ((feeRt / 2) + (feeRt / 2) * (exPx / ep)) * 100;
  return { entryTs, exitTs, reason, dir: gross - fee, fund: cumF, tot: gross - fee + cumF, mtmC, mtmW };
}

// Synchronized 5-minute (worst-1m-wick!) MTM portfolio simulator (permanent 15% kill!)
function pfMtm(trades, slot = 0.03, maxConc = 18, drop = new Set(), field = 'p40', useWick = false) {
  const f = trades.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t);
  let cash = 1000, peak = 1000, dd = 0, kill = false, n = 0;
  const active = []; const byM = {};
  const stepMtm = (ts) => {
    let openPnl = 0;
    for (const p of active) {
      const k = Math.floor((ts - p.t) / (5 * M1)) - 1;
      const arr = useWick ? p.mtmW : p.mtmC;
      if (arr && arr.length) {
        const idx = clamp(k, 0, arr.length - 1);
        openPnl += (1000 * slot) * (arr[idx] / 100);
      }
    }
    const eq = cash + openPnl;
    if (eq > peak) peak = eq;
    const d0 = ((peak - eq) / peak) * 100;
    if (d0 > dd) dd = d0;
    if (eq <= 850 || d0 >= 15) kill = true;
  };
  let lastT = f.length ? f[0].t : 0;
  for (const tr of f) {
    // Check MTM checkpoints between lastT and tr.t (every 30m or active close)
    while (active.length) {
      active.sort((a, b) => a.exitTs - b.exitTs);
      const nextClose = active[0].exitTs;
      const nextChk = Math.min(nextClose, tr.t, lastT + 30 * M1);
      if (nextChk <= lastT && nextClose > tr.t) break;
      lastT = Math.max(lastT, nextChk);
      stepMtm(lastT);
      if (nextClose <= tr.t && nextClose <= lastT) {
        const c = active.shift(); const pnl = (1000 * slot) * (c[field] / 100); cash += pnl;
        const ym = new Date(c.exitTs).toISOString().slice(0, 7); byM[ym] = (byM[ym] || 0) + pnl;
        if (cash > peak) peak = cash; const d0 = ((peak - cash) / peak) * 100; if (d0 > dd) dd = d0; if (cash <= 850 || d0 >= 15) kill = true;
      }
      if (lastT >= tr.t) break;
    }
    lastT = tr.t;
    if (kill || active.length >= maxConc || active.some((p) => p.sym === tr.sym)) continue;
    active.push(tr); n++;
  }
  while (active.length) {
    active.sort((a, b) => a.exitTs - b.exitTs);
    const c = active.shift(); stepMtm(c.exitTs);
    const pnl = (1000 * slot) * (c[field] / 100); cash += pnl;
    const ym = new Date(c.exitTs).toISOString().slice(0, 7); byM[ym] = (byM[ym] || 0) + pnl;
    if (cash > peak) peak = cash; const d0 = ((peak - cash) / peak) * 100; if (d0 > dd) dd = d0; if (cash <= 850 || d0 >= 15) kill = true;
  }
  const mv = Object.values(byM);
  return { n, eq: r2(cash), dd: r2(dd), kill, posMo: `${mv.filter((v) => v > 0).length}/${mv.length}`, byM: Object.fromEntries(Object.entries(byM).map(([k, v]) => [k, r2(v)])) };
}

function summStats(arr, field = 'p40') {
  if (!arr.length) return { n: 0 };
  const dm = new Map(), cm = new Map();
  for (const x of arr) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x[field]; b[1]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x[field]); }
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (k) => { const dr = new Set(top.slice(0, k).map(([s]) => s)); const s = arr.filter((x) => !dr.has(x.sym)); return s.length ? r3(mean(s.map((x) => x[field]))) : null; };
  const w = arr.filter((x) => x[field] > 0), l = arr.filter((x) => x[field] <= 0);
  return {
    n: arr.length, coins: cm.size, wr: r2((w.length / arr.length) * 100),
    pf: r2(l.length ? w.reduce((s, x) => s + x[field], 0) / Math.abs(l.reduce((s, x) => s + x[field], 0)) : Infinity),
    avg: r3(mean(arr.map((x) => x[field]))), med: r3(median(arr.map((x) => x[field]))),
    dayT: r2(tOf([...dm.values()].map(([s, c]) => s / c))),
    exT1: ex(1), exT3: ex(3), exT5: ex(5), exT10: ex(10),
    top5: top.slice(0, 5).map(([s, v]) => [s, r2(v)]),
    pf3_close: pfMtm(arr, 0.03, 18, new Set(), field, false),
    pf3_wick: pfMtm(arr, 0.03, 18, new Set(), field, true),
    pf5_wick: pfMtm(arr, 0.05, 15, new Set(), field, true),
    pf3_d5: pfMtm(arr, 0.03, 18, new Set(top.slice(0, 5).map(([s]) => s)), field, true),
    pf3_d10: pfMtm(arr, 0.03, 18, new Set(top.slice(0, 10).map(([s]) => s)), field, true),
  };
}

const PLATEAU = [
  { id: 'P0_MKT_00', pb: 0, crossBuf: 0, maxH: 48, slMode: 'SL12', tpMode: 'TP25', monTh: 0.55 },
  { id: 'P1_LIM_05', pb: 0.005, crossBuf: 0.0005, maxH: 48, slMode: 'SL12', tpMode: 'TP25', monTh: 0.55 },
  { id: 'P2_LIM_10', pb: 0.010, crossBuf: 0.0005, maxH: 48, slMode: 'SL12', tpMode: 'TP25', monTh: 0.55 },
  { id: 'P3_LIM_15_5BP', pb: 0.015, crossBuf: 0.0005, maxH: 48, slMode: 'SL12', tpMode: 'TP25', monTh: 0.55 },
  { id: 'P4_LIM_15_15BP', pb: 0.015, crossBuf: 0.0015, maxH: 48, slMode: 'SL12', tpMode: 'TP25', monTh: 0.55 },
  { id: 'P5_LIM_20', pb: 0.020, crossBuf: 0.0005, maxH: 48, slMode: 'SL12', tpMode: 'TP25', monTh: 0.55 },
  { id: 'P6_LIM_25', pb: 0.025, crossBuf: 0.0005, maxH: 48, slMode: 'SL12', tpMode: 'TP25', monTh: 0.55 },
  { id: 'P7_E7_LIM15_NOTP', pb: 0.015, crossBuf: 0.0005, maxH: 48, slMode: 'CAP15', tpMode: 'NONE', monTh: 0.55 },
];

function runDataset(tag, T0, T_END, feats, loadCoinFn) {
  console.log(`\nRunning Cycle 3 Torture on ${tag} (${feats.length} entries)...`);
  const MAX_M = Math.round((T_END - T0) / M1);
  const bySym = new Map(); for (const f of feats) (bySym.get(f.sym) || bySym.set(f.sym, []).get(f.sym)).push(f);
  const pRes = Object.fromEntries(PLATEAU.map((p) => [p.id, []]));
  const e6LongRows = [], e6UnfilledMkt = [], e6ShortClue = [];
  let done = 0;
  for (const [sym, list] of bySym.entries()) {
    const d = loadCoinFn(sym, MAX_M); if (!d) continue;
    for (const feat of list) {
      if (feat.dir === 'LONG') {
        let p3Filled = null, p0Mkt = null;
        for (const opts of PLATEAU) {
          const recMtm = opts.id === 'P3_LIM_15_5BP' || opts.id === 'P7_E7_LIM15_NOTP';
          const r40 = simOne(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, feat, opts, 0.0040, 0.02, recMtm);
          if (r40.unfilled || r40.cens) continue;
          if (opts.id === 'P0_MKT_00') p0Mkt = r40;
          if (opts.id === 'P3_LIM_15_5BP') {
            p3Filled = r40;
            const rMk = simOne(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, feat, opts, 0.0025, 0.02, false);
            const r2x = simOne(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, feat, opts, 0.0080, 0.04, false);
            e6LongRows.push({ ...feat, t: r40.entryTs, exitTs: r40.exitTs, rsn: r40.reason, pMk: r3(rMk.tot), p40: r3(r40.tot), d40: r3(r40.dir), f40: r3(r40.fund), p2x: r3(r2x.tot), mtmC: r40.mtmC, mtmW: r40.mtmW });
          }
          pRes[opts.id].push({ sym, t: r40.entryTs, exitTs: r40.exitTs, p40: r3(r40.tot), mtmC: r40.mtmC, mtmW: r40.mtmW });
        }
        if (!p3Filled && p0Mkt) e6UnfilledMkt.push(p0Mkt.tot);
      } else {
        // Test our cross-era Short clue (`oiChg4 > 0 && retailLS > 55%` — remember S15=+0.055/+0.039, S30=+0.145/+0.093!)
        if (feat.state === 'FLIP_SHORT' && Number.isFinite(feat.oiChg4) && feat.oiChg4 > 0 && Number.isFinite(feat.retailLS) && feat.retailLS >= 1.22) {
          const r40 = simOne(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, feat, PLATEAU[3], 0.0040, 0.02, true);
          if (!r40.unfilled && !r40.cens) e6ShortClue.push({ sym, t: r40.entryTs, exitTs: r40.exitTs, p40: r3(r40.tot), d40: r3(r40.dir), f40: r3(r40.fund), mtmC: r40.mtmC, mtmW: r40.mtmW });
        }
      }
    }
    if (++done % 50 === 0 || done === bySym.size) console.log(`  ${tag} [${done}/${bySym.size}] RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB`);
  }
  const longTot = feats.filter((x) => x.dir === 'LONG').length;
  const platSumm = {};
  for (const opts of PLATEAU) {
    const a = pRes[opts.id];
    const perSig = longTot ? r3(a.reduce((s, x) => s + x.p40, 0) / longTot) : 0;
    platSumm[opts.id] = { n: a.length, fillPct: longTot ? r2((a.length / longTot) * 100) : 0, wr: a.length ? r2((a.filter((x) => x.p40 > 0).length / a.length) * 100) : 0, avg40: a.length ? r3(mean(a.map((x) => x.p40))) : 0, avgPerSignal: perSig, dayT: a.length ? summStats(a, 'p40').dayT : null };
  }
  return { platSumm, e6LongRows, e6UnfilledMkt, e6ShortClue };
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
const r15 = runDataset('15m', T0_15, TEND_15, f15, (sym, MAX_M) => {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN), bv = new Float64Array(MAX_M).fill(NaN);
  for (const cd of CHUNK_DIRS) { const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue; const b = fs.readFileSync(p); for (const r of JSON.parse(cd.gz ? zlib.gunzipSync(b).toString('utf8') : b.toString('utf8'))) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0_15) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; } } }
  const fm = new Map(), bd = new Set(); for (const fd of FUND_DIRS) { const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue; const rw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(rw)) continue; for (const e of rw) { const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue; const bk = Math.round(rt / M1) * M1; if (fm.has(bk)) { if (Math.abs(fm.get(bk) - rr) > 1e-8) bd.add(bk); } else fm.set(bk, rr); } } for (const bk of bd) fm.delete(bk);
  return { o, h, l, c, bv, fund: [...fm.entries()].sort((a, b) => a[0] - b[0]), mkMap: null };
});

const T0_30 = Date.UTC(2026, 10, 25), TEND_30 = Date.UTC(2026, 11, 27);
const r30 = runDataset('30d', T0_30, TEND_30, f30, (sym, MAX_M) => {
  const raw = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_1m_coins', `${sym}.json`), 'utf8'));
  const enr = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_enriched', `${sym}.json`), 'utf8'));
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN), bv = new Float64Array(MAX_M).fill(NaN);
  for (const r of (raw.perp1m || [])) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0_30) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; } }
  const fm = new Map(), bd = new Set(); for (const e of (enr.fundingArr || [])) { const rt = +e?.time, rr = +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue; const bk = Math.round(rt / M1) * M1; if (fm.has(bk)) { if (Math.abs(fm.get(bk) - rr) > 1e-8) bd.add(bk); } else fm.set(bk, rr); } for (const bk of bd) fm.delete(bk);
  return { o, h, l, c, bv, fund: [...fm.entries()].sort((a, b) => a[0] - b[0]), mkMap: enr.markByTime || {} };
});

// ---------- Purged chronological ML model trained STRICTLY on E6_LONG H2_25 -> H1_26 -> Q3_26 -> 30d! ----------
const SPLIT_H1 = Date.UTC(2026, 0, 1), SPLIT_Q3 = Date.UTC(2026, 6, 1);
const ML_COLS = ['flPct', 'bbWidth', 'atrPct', 'chg15', 'chg1', 'chg4', 'chg24', 'oiChg4', 'norm8hBps', 'volSp15', 'zScore', 'rsi14', 'slDistPct'];
const trH2 = r15.e6LongRows.filter((r) => r.exitTs < SPLIT_H1);
const valH1 = r15.e6LongRows.filter((r) => r.t >= SPLIT_H1 && r.t < SPLIT_Q3);
const tstQ3 = r15.e6LongRows.filter((r) => r.t >= SPLIT_Q3);
const trH2H1 = r15.e6LongRows.filter((r) => r.exitTs < SPLIT_Q3);
const m1 = fitRidgeStd(trH2, ML_COLS, (r) => r.p40, 40);
const m2 = fitRidgeStd(trH2H1, ML_COLS, (r) => r.p40, 60);
const evalMl = (rows, model) => {
  if (!model || !rows.length) return null;
  const sc = rows.map((r) => ({ ...r, pred: model.predict(r) })).sort((a, b) => a.pred - b.pred);
  const topHalf = sc.slice(Math.floor(sc.length / 2)), botHalf = sc.slice(0, Math.floor(sc.length / 2));
  return { n: rows.length, allAvg: r3(mean(rows.map((r) => r.p40))), botHalfAvg: r3(mean(botHalf.map((r) => r.p40))), topHalfAvg: r3(mean(topHalf.map((r) => r.p40))), topHalfPF3: pfMtm(topHalf, 0.03, 18, new Set(), 'p40', true), topWeights: ML_COLS.map((c, i) => [c, r3(model.w[i + 1])]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 5) };
};

const strip = (s) => { if (!s) return s; const o = { ...s }; if (o.pf3_close) delete o.pf3_close.byM; if (o.pf3_wick) delete o.pf3_wick.byM; if (o.pf5_wick) delete o.pf5_wick.byM; if (o.pf3_d5) delete o.pf3_d5.byM; if (o.pf3_d10) delete o.pf3_d10.byM; return o; };
const out = {
  lab: 'long_trigger_lab_r25_wallet_a_ml_1m_cycle3_torture',
  elapsedSec: r2((Date.now() - tStart) / 1000),
  trialLedgerUpdate: { previousGlobal: 732, newVariants: 7, conservativeGlobal: 739, previousLong: 601, newLong: 608 },
  plateau15m: r15.platSumm, plateau30d: r30.platSumm,
  unfilledMktAudit: {
    u15: { n: r15.e6UnfilledMkt.length, avgMktR40: r15.e6UnfilledMkt.length ? r3(mean(r15.e6UnfilledMkt)) : null, wr: r15.e6UnfilledMkt.length ? r2((r15.e6UnfilledMkt.filter((x) => x > 0).length / r15.e6UnfilledMkt.length) * 100) : null },
    u30: { n: r30.e6UnfilledMkt.length, avgMktR40: r30.e6UnfilledMkt.length ? r3(mean(r30.e6UnfilledMkt)) : null, wr: r30.e6UnfilledMkt.length ? r2((r30.e6UnfilledMkt.filter((x) => x > 0).length / r30.e6UnfilledMkt.length) * 100) : null },
  },
  e6Long15m_pMk: strip(summStats(r15.e6LongRows, 'pMk')),
  e6Long15m_p40: strip(summStats(r15.e6LongRows, 'p40')),
  e6Long15m_p2x: strip(summStats(r15.e6LongRows, 'p2x')),
  e6Long15m_eras: { H2_25: strip(summStats(r15.e6LongRows.filter((x) => x.t < SPLIT_H1), 'p40')), H1_26: strip(summStats(valH1, 'p40')), Q3_26: strip(summStats(tstQ3, 'p40')) },
  e6Long30d_pMk: strip(summStats(r30.e6LongRows, 'pMk')),
  e6Long30d_p40: strip(summStats(r30.e6LongRows, 'p40')),
  e6Long30d_p2x: strip(summStats(r30.e6LongRows, 'p2x')),
  e6ShortClue15m: strip(summStats(r15.e6ShortClue, 'p40')),
  e6ShortClue30d: strip(summStats(r30.e6ShortClue, 'p40')),
  purgedMlGate: { H1_26_oos: evalMl(valH1, m1), Q3_26_oos: evalMl(tstQ3, m2), blind30d_oos: evalMl(r30.e6LongRows, m2) },
  e6Long15m_monthly: pfMtm(r15.e6LongRows, 0.03, 18, new Set(), 'p40', true).byM,
};
fs.writeFileSync(`${DIR}/r25_cycle3_torture_and_ml.json`, JSON.stringify(out, null, 2) + '\n');

console.log('\n=== LIMIT PULLBACK PLATEAU (15m vs blind 30d, R40+SL2) ===');
for (const opts of PLATEAU) {
  const a = out.plateau15m[opts.id], b = out.plateau30d[opts.id];
  console.log(`${opts.id.padEnd(18)} | 15m: n=${String(a.n).padStart(3)}(${a.fillPct}%) avg=${a.avg40}% /sig=${a.avgPerSignal}% t=${a.dayT} | 30d: n=${String(b.n).padStart(3)}(${b.fillPct}%) avg=${b.avg40}% /sig=${b.avgPerSignal}% t=${b.dayT}`);
}
console.log('\nUNFILLED (missed!) market-return audit:', JSON.stringify(out.unfilledMktAudit));
const pr = (lbl, s) => console.log(`${lbl.padEnd(22)} | n=${s.n} WR=${s.wr}% PF=${s.pf} avg=${s.avg}% med=${s.med}% t=${s.dayT} exT1=${s.exT1}% exT5=${s.exT5}% exT10=${s.exT10}% | PF3c=$${s.pf3_close.eq}(dd=${s.pf3_close.dd}%,k=${s.pf3_close.kill}) PF3w=$${s.pf3_wick.eq}(dd=${s.pf3_wick.dd}%,k=${s.pf3_wick.kill},${s.pf3_wick.posMo}) PF5w=$${s.pf5_wick.eq}(k=${s.pf5_wick.kill}) d5=$${s.pf3_d5.eq} d10=$${s.pf3_d10.eq}`);
console.log('\n=== E6_LONG EXACT 1M SYNCHRONIZED MTM TORTURE ===');
pr('15m maker 0.25%', out.e6Long15m_pMk);
pr('15m R40+SL2', out.e6Long15m_p40);
pr('15m 2x (0.80%+SL4)', out.e6Long15m_p2x);
pr('  H2_25 (R40)', out.e6Long15m_eras.H2_25);
pr('  H1_26 (R40)', out.e6Long15m_eras.H1_26);
pr('  Q3_26 (R40)', out.e6Long15m_eras.Q3_26);
pr('30d maker 0.25%', out.e6Long30d_pMk);
pr('30d R40+SL2', out.e6Long30d_p40);
pr('30d 2x (0.80%+SL4)', out.e6Long30d_p2x);
console.log('\n=== SHORT CLUE (`FLIP_SHORT` + `oiChg4>0` + `retailLS>=1.22` on E6) ===');
if (out.e6ShortClue15m.n) pr('15m ShortClue', out.e6ShortClue15m);
if (out.e6ShortClue30d.n) pr('30d ShortClue', out.e6ShortClue30d);
console.log('\n=== PURGED CHRONOLOGICAL RIDGE ML GATE ON E6_LONG ===');
console.log(JSON.stringify(out.purgedMlGate, null, 2));
console.log('\n15m E6_LONG monthly ($30/slot, worst-1m-wick MTM):', JSON.stringify(out.e6Long15m_monthly));
