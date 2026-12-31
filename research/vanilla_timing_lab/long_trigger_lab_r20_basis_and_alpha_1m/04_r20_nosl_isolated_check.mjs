/**
 * 04_r20_nosl_isolated_check.mjs — R20 Cycle 4:
 *   Checks whether Cycle 3's two standout NO-SL diagnostics:
 *     - C6_LIQ_FLUSH_RECLAIM_LONG (n=1,396, WR 56.3%, tot +1.666%, med +1.028%, trm5 +0.974%)
 *     - R20_C_CLIMAX_SPIKE_SH     (n=195,   WR 64.6%, tot +2.667%, med +6.035%, trm5 +4.063%)
 *   hold across ALL 3 ERAS (H2_25 / H1_26 / Q3_26), UTC day-clustered t, coin concentration
 *   (exTop1/3/5), FNG, AND 1x ISOLATED-MARGIN capped loss (-100% hard liq at 1x) with small
 *   slot sizing (`1%` = `$10` / `2%` = `$20` on `$1,000`, `maxPer60m = 3` wave cap!).
 *
 * NOTE: Diagnostic ONLY on locked R19/R20 entries (+0 new trials -> ledger stays 699 / 568 Long).
 * If either passes 3/3 eras + dayT >= 2.0 + exTop3 > 0, it earns a single blind shot on Jan-Jun 2025!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { M1, DAY, CUTOFF_MS, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const T0 = Date.UTC(2025, 6, 1, 0, 0, 0), T_END = Date.UTC(2026, 8, 28, 0, 0, 0);
const MAX_M = Math.round((T_END - T0) / M1);
const SPLIT_H1_26 = Date.UTC(2026, 0, 1), SPLIT_Q3_26 = Date.UTC(2026, 6, 1);
const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];

const r20C = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/r20_cycle2_15m_alpha_trades.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter((x) => x.arm === 'R20_C_CLIMAX_SPIKE_SH');
const r19C6 = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle1_15m_results_trades.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter((x) => x.arm === 'C6_LIQ_FLUSH_RECLAIM_LONG');

const bySym = new Map();
for (const x of [...r19C6, ...r20C]) { if (!bySym.has(x.sym)) bySym.set(x.sym, []); bySym.get(x.sym).push(x); }
const outRows = { C6_LIQ_FLUSH_RECLAIM_LONG: [], R20_C_CLIMAX_SPIKE_SH: [] };

for (const [sym, list] of [...bySym.entries()].sort()) {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  for (const cd of CHUNK_DIRS) {
    const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue;
    const b = fs.readFileSync(p); const arr = JSON.parse(cd.gz ? zlib.gunzipSync(b).toString('utf8') : b.toString('utf8'));
    for (let i = 0; i < arr.length; i++) {
      const r = arr[i]; if (r[0] >= CUTOFF_MS) continue; const idx = Math.round((r[0] - T0) / M1);
      if (idx >= 0 && idx < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; }
    }
  }
  const fMap = new Map(), bad = new Set();
  for (const fd of FUND_DIRS) {
    const p = path.join(C, fd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')); if (!Array.isArray(raw)) continue;
    for (const e of raw) {
      const rt = Array.isArray(e) ? Number(e[0]) : Number(e?.time), rr = Array.isArray(e) ? Number(e[1]) : Number(e?.rate);
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
    }
  }
  for (const bk of bad) fMap.delete(bk);
  const fund = [...fMap.entries()].sort((a, b) => a[0] - b[0]);

  for (const x of list) {
    const side = x.arm === 'R20_C_CLIMAX_SPIKE_SH' ? -1 : 1;
    const hold = 720, eIdx = Math.round((x.t - T0) / M1);
    const ep = o[eIdx]; if (!(ep > 0)) continue;
    let exIdx = eIdx + hold, exPx = o[exIdx], liq = false;
    if (!(exPx > 0)) continue;
    // 1x isolated-margin liquidation cap (-95% adverse move -> loses 100% of isolated margin slot!)
    for (let k = eIdx; k < eIdx + hold; k++) {
      if ((side === -1 && h[k] >= ep * 1.95) || (side === 1 && l[k] <= ep * 0.05)) {
        exPx = side === -1 ? ep * 1.95 : ep * 0.05; exIdx = k + 1; liq = true; break;
      }
    }
    const entryTs = T0 + eIdx * M1, exitTs = T0 + exIdx * M1;
    if (!fund.length || fund[0][0] > entryTs || fund[fund.length - 1][0] < exitTs) continue;
    let lo = 0, hi = fund.length - 1, fp = fund.length;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (fund[mid][0] >= entryTs) { fp = mid; hi = mid - 1; } else lo = mid + 1; }
    let fPct = 0; let ok = true;
    for (let j = fp; j < fund.length && fund[j][0] < exitTs; j++) {
      const [ft, fr] = fund[j]; const fi = Math.round((ft - T0) / M1);
      if (!(c[fi] > 0)) { ok = false; break; }
      fPct += (-side) * (c[fi] / ep) * fr * 100;
    }
    if (!ok) continue;
    const rawTot = liq ? -100 : (side * ((exPx - ep) / ep) * 100 - (0.2 + 0.2 * (exPx / ep)) + fPct);
    const tot = Math.max(-100, rawTot);
    const tot2x = Math.max(-100, liq ? -100 : (side * ((exPx - ep) / ep) * 100 - (0.4 + 0.4 * (exPx / ep)) + fPct));
    outRows[x.arm].push({ sym, t: entryTs, exitTs, tot, tot2x, dir: liq ? -100 : (side * ((exPx - ep) / ep) * 100 - (0.2 + 0.2 * (exPx / ep))), fund: fPct, liq, fng: x.fng });
  }
}

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const summ = (s) => {
  if (!s.length) return null;
  const dm = new Map(); for (const x of s) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.tot; b[1]++; }
  const t = s.map((x) => x.tot).sort((a, b) => a - b); const tr5 = Math.floor(t.length * 0.05);
  return {
    n: s.length, liqs: s.filter((x) => x.liq).length, wr: r2((t.filter((v) => v > 0).length / t.length) * 100),
    tot: r3(mean(t)), med: r3(median(t)), trm5: r3(mean(t.slice(tr5, t.length - tr5))),
    tot2x: r3(mean(s.map((x) => x.tot2x))),
    dayT: r2(tOf([...dm.values()].map(([s0, c0]) => s0 / c0))),
  };
};
const pf = (list, slotPct, maxPer60m = Infinity, drop = new Set()) => {
  const f = list.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t);
  let eq = 1000, peak = 1000, dd = 0, kill = false, n = 0; const open = [], wave = [];
  for (const tr of f) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.t) {
      const cl = open.shift(); eq += (1000 * slotPct) * (cl.tot / 100); if (eq > peak) peak = eq;
      const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
    }
    while (wave.length && tr.t - wave[0] > 3600_000) wave.shift();
    if (kill || open.length >= 20 || wave.length >= maxPer60m || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); wave.push(tr.t); n++;
  }
  while (open.length) {
    const cl = open.shift(); eq += (1000 * slotPct) * (cl.tot / 100); if (eq > peak) peak = eq;
    const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
  }
  return { n, eq: r2(eq), dd: r2(dd), kill };
};

const out = {};
for (const [k, list] of Object.entries(outRows)) {
  const cm = new Map(); for (const x of list) cm.set(x.sym, (cm.get(x.sym) || 0) + x.tot);
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (n) => { const d = new Set(top.slice(0, n).map(([s]) => s)); return summ(list.filter((x) => !d.has(x.sym))); };
  out[k] = {
    all: summ(list),
    eras: {
      H2_25: summ(list.filter((x) => x.t < SPLIT_H1_26)),
      H1_26: summ(list.filter((x) => x.t >= SPLIT_H1_26 && x.t < SPLIT_Q3_26)),
      Q3_26: summ(list.filter((x) => x.t >= SPLIT_Q3_26)),
    },
    fng: { lt40: summ(list.filter((x) => x.fng !== null && x.fng < 40)), ge40: summ(list.filter((x) => x.fng !== null && x.fng >= 40)) },
    exTop1: ex(1), exTop3: ex(3), exTop5: ex(5),
    pf1pct_raw: pf(list, 0.01, Infinity), pf1pct_cap3: pf(list, 0.01, 3), pf1pct_cap3_d3: pf(list, 0.01, 3, new Set(top.slice(0, 3).map(([s]) => s))),
    pf2pct_cap3: pf(list, 0.02, 3),
    top5Coins: top.slice(0, 5).map(([s, v]) => [s, r2(v)]),
  };
}
fs.writeFileSync('research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/r20_cycle4_nosl_isolated.json', JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
