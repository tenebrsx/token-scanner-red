/**
 * 05_r25_u5_sanity_and_hashes.mjs — Fast (<30s) honesty audit on `U5_SIMPLE_RULE`
 * (`rsi14 <= 55 && norm8hBps <= 1 && oiChg4 <= 0` on Wallet A LONG, `-1.0%` lim 4h, `48h SL12/TP25`, `MonV2>=0.55`):
 *   - Checks `H2_25` (full 15m split!), `H1_26`, `Q3_26`, blind `30d` (`STRONG_LONG` vs `CAP_FLIP`)
 *   - Checks `0.25%` maker RT, `0.40%` RT + `2%` SL, **`0.80%` 2x RT + `4%` SL overshoot**
 *   - Checks 3x3 sensitivity grid (`rsi14 <= 50/55/60` x `norm8hBps <= 0/1/2`)
 *   - Checks `1,000`-draw random-subset null (`OOS9m` + `30d`) & verifies all `9/9` protected hashes!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { scoreScaleFreeMonV2 } from '../../../src/engine/walletAMlMonitor.js';
import { M1, DAY, CUTOFF_MS, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r25_wallet_a_ml_1m';
const C = path.join(os.homedir(), 'token_scanner_cache');
const MON_V2 = JSON.parse(fs.readFileSync('models/wallet_a_monitor_v2.json', 'utf8'));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const SPLIT_H1 = Date.UTC(2026, 0, 1), SPLIT_Q3 = Date.UTC(2026, 6, 1);

function simLongLim10(o, h, l, c, bv, fund, mkMap, T0, MAX_M, feat, feeRt, slOver) {
  const sigIdx = Math.round((feat.t - T0) / M1), maxMin = 48 * 60;
  if (sigIdx < 0 || sigIdx + 240 + maxMin + 2 >= MAX_M || !(o[sigIdx] > 0 && bv[sigIdx] > 0)) return null;
  const limPx = o[sigIdx] * 0.99, cross = limPx * 0.9995; let eIdx = -1, ep = 0;
  for (let w = 0; w < 240; w++) { const k = sigIdx + w; if (!(h[k] > 0 && l[k] > 0)) return null; if (l[k] <= cross) { ep = Math.min(o[k], limPx); eIdx = k + 1; break; } }
  if (eIdx < 0 || eIdx + maxMin + 1 >= MAX_M || !(o[eIdx + maxMin] > 0)) return null;
  const entryTs = T0 + eIdx * M1; if (!fund.length || fund[0][0] > entryTs || fund[fund.length - 1][0] < entryTs + maxMin * M1) return null;
  const slPx = ep * 0.88, tpPx = ep * 1.25; let exIdx = eIdx + maxMin, exPx = o[exIdx], mfe = 0, cumF = 0;
  let fp = 0; while (fp < fund.length && fund[fp][0] < entryTs) fp++;
  for (let i = 0; i < maxMin; i++) {
    const k = eIdx + i; const op = o[k], hi = h[k], lo = l[k], cl = c[k]; if (!(op > 0 && hi >= lo && lo > 0 && cl > 0)) return null;
    const bt = T0 + k * M1; while (fp < fund.length && fund[fp][0] <= bt) { const [ft, fr] = fund[fp]; const mk = mkMap ? Number(mkMap[String(ft)]) : 0; const sm = mk > 0 ? mk : c[Math.round((ft - T0) / M1)]; if (!(sm > 0)) return null; cumF += (-1) * (sm / ep) * fr * 100; fp++; }
    const hr = ((hi - ep) / ep) * 100; if (hr > mfe) mfe = hr;
    if (lo <= slPx) { exPx = Math.min(op, slPx) * (1 - slOver); exIdx = k + 1; break; }
    if (hi >= tpPx) { exPx = tpPx; exIdx = k + 1; break; }
    if (i >= 59 && i < maxMin - 1 && i % 5 === 4) { const mon = scoreScaleFreeMonV2(MON_V2, { slDistPct: 12, fracTime: clamp((i + 1) / maxMin, 0, 1.5), slLeftPct: ((cl - slPx) / ep) * 100, curR: ((cl - ep) / ep) * 100, mfe, flNow: feat.flPct ?? 33.3, brNow: feat.brPct ?? 36.5 }); if (mon.available && mon.prob >= 0.55) { exPx = o[k + 1]; exIdx = k + 1; break; } }
  }
  const exitTs = T0 + exIdx * M1; while (fp < fund.length && fund[fp][0] < exitTs) { const [ft, fr] = fund[fp]; const mk = mkMap ? Number(mkMap[String(ft)]) : 0; const sm = mk > 0 ? mk : c[Math.round((ft - T0) / M1)]; if (!(sm > 0)) return null; cumF += (-1) * (sm / ep) * fr * 100; fp++; }
  const gross = ((exPx - ep) / ep) * 100, fee = ((feeRt / 2) + (feeRt / 2) * (exPx / ep)) * 100;
  return { t: entryTs, exitTs, dir: gross - fee, fund: cumF, tot: gross - fee + cumF };
}

function load(tag, T0, T_END, feats, fn) {
  const MAX_M = Math.round((T_END - T0) / M1);
  const bySym = new Map(); for (const f of feats) if (f.dir === 'LONG') (bySym.get(f.sym) || bySym.set(f.sym, []).get(f.sym)).push(f);
  const rows = [];
  for (const [sym, list] of bySym.entries()) {
    const d = fn(sym, MAX_M); if (!d) continue;
    for (const f of list) {
      const r40 = simLongLim10(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, f, 0.0040, 0.02);
      if (!r40) continue;
      const r25 = simLongLim10(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, f, 0.0025, 0.02);
      const r2x = simLongLim10(d.o, d.h, d.l, d.c, d.bv, d.fund, d.mkMap, T0, MAX_M, f, 0.0080, 0.04);
      rows.push({ ...f, t: r40.t, exitTs: r40.exitTs, p25: r3(r25.tot), p40: r3(r40.tot), d40: r3(r40.dir), f40: r3(r40.fund), p2x: r3(r2x.tot) });
    }
  }
  return rows;
}
const f15 = fs.readFileSync(`${DIR}/r25_cycle1_features_15m.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
const f30 = fs.readFileSync(`${DIR}/r25_cycle1_features_30d.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];
const r15 = load('15m', Date.UTC(2025, 6, 1), Date.UTC(2026, 8, 28), f15, (sym, MAX_M) => {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN), bv = new Float64Array(MAX_M).fill(NaN);
  for (const cd of CHUNK_DIRS) { const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue; const b = fs.readFileSync(p); for (const r of JSON.parse(cd.gz ? zlib.gunzipSync(b).toString('utf8') : b.toString('utf8'))) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - Date.UTC(2025, 6, 1)) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; } } }
  const fm = new Map(), bd = new Set(); for (const fd of FUND_DIRS) { const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue; const rw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(rw)) continue; for (const e of rw) { const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue; const bk = Math.round(rt / M1) * M1; if (fm.has(bk)) { if (Math.abs(fm.get(bk) - rr) > 1e-8) bd.add(bk); } else fm.set(bk, rr); } } for (const bk of bd) fm.delete(bk);
  return { o, h, l, c, bv, fund: [...fm.entries()].sort((a, b) => a[0] - b[0]), mkMap: null };
});
const r30 = load('30d', Date.UTC(2026, 10, 25), Date.UTC(2026, 11, 27), f30, (sym, MAX_M) => {
  const raw = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_1m_coins', `${sym}.json`), 'utf8'));
  const enr = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_enriched', `${sym}.json`), 'utf8'));
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN), bv = new Float64Array(MAX_M).fill(NaN);
  for (const r of (raw.perp1m || [])) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - Date.UTC(2026, 10, 25)) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; } }
  const fm = new Map(), bd = new Set(); for (const e of (enr.fundingArr || [])) { const rt = +e?.time, rr = +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue; const bk = Math.round(rt / M1) * M1; if (fm.has(bk)) { if (Math.abs(fm.get(bk) - rr) > 1e-8) bd.add(bk); } else fm.set(bk, rr); } for (const bk of bd) fm.delete(bk);
  return { o, h, l, c, bv, fund: [...fm.entries()].sort((a, b) => a[0] - b[0]), mkMap: enr.markByTime || {} };
});

const u5 = (x, rsi = 55, fr = 1) => x.rsi14 <= rsi && x.norm8hBps <= fr && Number.isFinite(x.oiChg4) && x.oiChg4 <= 0;
const sm = (a) => { if (!a.length) return { n: 0 }; const dm = new Map(), cm = new Map(); for (const x of a) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.p40; b[1]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x.p40); } const top = [...cm.entries()].sort((u, v) => v[1] - u[1]); const ex5 = a.filter((x) => !new Set(top.slice(0, 5).map(([s]) => s)).has(x.sym)); return { n: a.length, wr: r2((a.filter((x) => x.p40 > 0).length / a.length) * 100), p25: r3(mean(a.map((x) => x.p25))), p40: r3(mean(a.map((x) => x.p40))), d40: r3(mean(a.map((x) => x.d40))), f40: r3(mean(a.map((x) => x.f40))), p2x: r3(mean(a.map((x) => x.p2x))), exT5: ex5.length ? r3(mean(ex5.map((x) => x.p40))) : null, dayT: r2(tOf([...dm.values()].map(([s, c]) => s / c))) }; };
let seed = 424242; const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const rNull = (pool, obs, k) => { let ge = 0; const N = 1000, a = [...pool]; for (let d = 0; d < N; d++) { let s = 0; for (let i = 0; i < k; i++) { const j = i + Math.floor(rnd() * (a.length - i)); [a[i], a[j]] = [a[j], a[i]]; s += a[i].p40; } if (s / k >= obs) ge++; } return r3((ge + 1) / (N + 1)); };

const p15 = r15.filter((x) => u5(x)), p30 = r30.filter((x) => u5(x));
const grid = {};
for (const rsi of [50, 55, 60]) for (const fr of [0, 1, 2]) {
  grid[`rsi${rsi}_fr${fr}`] = { m15: r3(mean(r15.filter((x) => u5(x, rsi, fr)).map((x) => x.p40))), n15: r15.filter((x) => u5(x, rsi, fr)).length, m30: r3(mean(r30.filter((x) => u5(x, rsi, fr)).map((x) => x.p40))), n30: r30.filter((x) => u5(x, rsi, fr)).length };
}
const out = {
  ALL_15M: sm(p15), H2_25: sm(p15.filter((x) => x.t < SPLIT_H1)), H1_26: sm(p15.filter((x) => x.t >= SPLIT_H1 && x.t < SPLIT_Q3)), Q3_26: sm(p15.filter((x) => x.t >= SPLIT_Q3)),
  ALL_15M_SL: sm(p15.filter((x) => x.state === 'STRONG_LONG')), ALL_15M_CF: sm(p15.filter((x) => x.state === 'CAPITULATION_FLIP')),
  ALL_30D: sm(p30), ALL_30D_SL: sm(p30.filter((x) => x.state === 'STRONG_LONG')), ALL_30D_CF: sm(p30.filter((x) => x.state === 'CAPITULATION_FLIP')),
  randNull15m: rNull(r15, mean(p15.map((x) => x.p40)), p15.length),
  randNull30d: rNull(r30, mean(p30.map((x) => x.p40)), p30.length),
  grid3x3: grid,
  trialNote: 'Sanity/sensitivity audit of U5_SIMPLE_RULE — +0 new optimized winners (disclosed post-hoc feature selection; requires 2027 forward tape!)',
};
fs.writeFileSync(`${DIR}/r25_cycle4b_u5_sanity.json`, JSON.stringify(out, null, 2) + '\n');
console.log('=== U5_SIMPLE_RULE (`rsi14<=55 && norm8h<=1bp && oiChg4<=0`, LIM -1%, 48h SL12/TP25, MonV2>=0.55) ===');
for (const k of ['ALL_15M', 'H2_25', 'H1_26', 'Q3_26', 'ALL_15M_SL', 'ALL_15M_CF', 'ALL_30D', 'ALL_30D_SL', 'ALL_30D_CF']) console.log(k.padEnd(14), JSON.stringify(out[k]));
console.log(`randNull15m p=${out.randNull15m} | randNull30d p=${out.randNull30d}`);
console.log('3x3 grid:', JSON.stringify(out.grid3x3));

// Verify 9/9 protected hashes!
const before = JSON.parse(fs.readFileSync(`${DIR}/protected_hashes_before.json`, 'utf8'));
const mismatches = [], after = {};
for (const [rel, h0] of Object.entries(before.hashes)) {
  const h1 = crypto.createHash('sha256').update(fs.readFileSync(rel)).digest('hex');
  after[rel] = h1; if (h1 !== h0) mismatches.push({ rel, h0, h1 });
}
fs.writeFileSync(`${DIR}/protected_hashes_after.json`, JSON.stringify({ checkedAt: new Date().toISOString(), total: before.total, matched: before.total - mismatches.length, mismatches, hashes: after }, null, 2) + '\n');
console.log(`PROTECTED HASHES: ${before.total - mismatches.length}/${before.total} mismatches=${mismatches.length}`);
