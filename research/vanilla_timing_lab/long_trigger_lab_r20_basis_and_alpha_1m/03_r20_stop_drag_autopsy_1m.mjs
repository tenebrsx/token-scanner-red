/**
 * 03_r20_stop_drag_autopsy_1m.mjs — R20 Cycle 3:
 *   BRUTAL SCIENTIFIC QUESTION: Do R19 `C6` and R20 `A/B/C/D` lose because of
 *   (a) `10–12%` stop-loss wicks + `2%` overshoot drag, OR
 *   (b) zero genuine un-stopped directional edge?
 *
 * Reads the EXACT locked entry timestamps from `r20_cycle2_15m_alpha_trades.jsonl`
 * and `r19_cycle1_15m_results_trades.jsonl` (C6 only) — ZERO threshold changes,
 * ZERO new signal selection (+0 new trials -> ledger stays 699 global / 568 Long!).
 * Re-simulates EVERY entry at exact `1m` resolution under:
 *   - Original SL (`10%/12%` + `2%` overshoot)
 *   - Wide `25%` SL (`2%` overshoot)
 *   - NO SL (`TIME` exit only — diagnostic bound showing pure underlying drift vs stop drag!)
 *   - Inverted side NO SL (sanity check: Long + Short gross drift must mirror!)
 * Also audits exact `04` `CAP_COST` / `maxLoss` tail on NO SL (`worst5%` & `min`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { M1, CUTOFF_MS, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const T0 = Date.UTC(2025, 6, 1, 0, 0, 0), T_END = Date.UTC(2026, 8, 28, 0, 0, 0);
const MAX_M = Math.round((T_END - T0) / M1);
const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];

const r20Tr = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/r20_cycle2_15m_alpha_trades.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
const r19C6 = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r19_exante_carry_and_mtm/r19_cycle1_15m_results_trades.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter((x) => x.arm === 'C6_LIQ_FLUSH_RECLAIM_LONG');

const CFG = {
  C6_LIQ_FLUSH_RECLAIM_LONG: { side: 1, hold: 720, origSl: 0.10 },
  R20_A_CASCADE_COOL_LONG:   { side: 1, hold: 720, origSl: 0.10 },
  R20_B_POS_FUND_BLOWOFF_SH: { side: -1, hold: 1440, origSl: 0.12 },
  R20_C_CLIMAX_SPIKE_SH:     { side: -1, hold: 720, origSl: 0.12 },
  R20_D_QUIET_PULLBACK_LONG: { side: 1, hold: 2880, origSl: 0.10 },
};

const bySym = new Map();
for (const x of [...r19C6, ...r20Tr]) {
  if (!bySym.has(x.sym)) bySym.set(x.sym, []);
  bySym.get(x.sym).push(x);
}
const res = Object.fromEntries(Object.keys(CFG).map((k) => [k, { orig: [], sl25: [], noSl: [], noSlInv: [] }]));

function loadCoin(sym) {
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  for (const cd of CHUNK_DIRS) {
    const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue;
    const buf = fs.readFileSync(p);
    const arr = JSON.parse(cd.gz ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8'));
    for (let i = 0; i < arr.length; i++) {
      const r = arr[i]; if (r[0] >= CUTOFF_MS) continue;
      const idx = Math.round((r[0] - T0) / M1);
      if (idx < 0 || idx >= MAX_M || !(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
      o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4];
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
  return { o, h, l, c, fund: [...fMap.entries()].sort((a, b) => a[0] - b[0]) };
}

function simVariant(d, entryIdx, hold, slFrac, side) {
  if (entryIdx < 0 || entryIdx + hold >= MAX_M) return null;
  const ep = d.o[entryIdx]; if (!(ep > 0)) return null;
  const entryTs = T0 + entryIdx * M1;
  let exitIdx = entryIdx + hold, exitPx = d.o[exitIdx];
  if (!(exitPx > 0)) return null;
  if (slFrac !== null) {
    const slPx = side === 1 ? ep * (1 - slFrac) : ep * (1 + slFrac);
    for (let k = entryIdx; k < entryIdx + hold; k++) {
      if (!(d.o[k] > 0 && d.l[k] > 0 && d.h[k] >= d.l[k])) return null;
      if ((side === 1 && d.l[k] <= slPx) || (side === -1 && d.h[k] >= slPx)) {
        exitPx = side === 1 ? Math.min(d.o[k], slPx) * 0.98 : Math.max(d.o[k], slPx) * 1.02;
        exitIdx = k + 1; break;
      }
    }
  }
  const exitTs = T0 + exitIdx * M1;
  if (!d.fund.length || d.fund[0][0] > entryTs || d.fund[d.fund.length - 1][0] < exitTs) return null;
  let lo = 0, hi = d.fund.length - 1, p = d.fund.length;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (d.fund[mid][0] >= entryTs) { p = mid; hi = mid - 1; } else lo = mid + 1; }
  let fundPct = 0;
  for (let j = p; j < d.fund.length && d.fund[j][0] < exitTs; j++) {
    const [ft, fr] = d.fund[j]; const fi = Math.round((ft - T0) / M1);
    const mp = (fi >= 0 && fi < MAX_M && d.c[fi] > 0) ? d.c[fi] : NaN;
    if (!(mp > 0)) return null;
    fundPct += (-side) * (mp / ep) * fr * 100;
  }
  const gross = side * ((exitPx - ep) / ep) * 100;
  const fee = 0.2 + 0.2 * (exitPx / ep);
  return { tot: gross - fee + fundPct, dir: gross - fee, fund: fundPct };
}

const t0 = Date.now();
for (const [sym, list] of [...bySym.entries()].sort()) {
  const d = loadCoin(sym);
  for (const x of list) {
    const cfg = CFG[x.arm];
    const eIdx = Math.round((x.t - T0) / M1);
    const rO = simVariant(d, eIdx, cfg.hold, cfg.origSl, cfg.side);
    const r25 = simVariant(d, eIdx, cfg.hold, 0.25, cfg.side);
    const rN = simVariant(d, eIdx, cfg.hold, null, cfg.side);
    const rNI = simVariant(d, eIdx, cfg.hold, null, -cfg.side);
    if (rO && r25 && rN && rNI) {
      res[x.arm].orig.push(rO); res[x.arm].sl25.push(r25); res[x.arm].noSl.push(rN); res[x.arm].noSlInv.push(rNI);
    }
  }
}

const st = (a) => {
  if (!a.length) return null;
  const t = a.map((x) => x.tot).sort((x, y) => x - y);
  const tr5 = Math.floor(t.length * 0.05);
  return {
    n: a.length, wr: r2((t.filter((v) => v > 0).length / t.length) * 100),
    tot: r3(mean(t)), dir: r3(mean(a.map((x) => x.dir))), fund: r3(mean(a.map((x) => x.fund))),
    med: r3(median(t)), trm5: r3(mean(t.slice(tr5, t.length - tr5))),
    p5: r2(t[tr5]), min: r2(t[0]),
  };
};
const out = {
  cycle: 'R20_CYCLE3_SL_DRAG_VS_RAW_FORWARD_AUTOPSY',
  trialDelta: '+0 (diagnostic exit autopsy on locked entries -> stays 699 global / 568 Long)',
  elapsedSec: r2((Date.now() - t0) / 1000),
  arms: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, { origSl: st(v.orig), sl25pct: st(v.sl25), noSlTimeOnly: st(v.noSl), noSlInverted: st(v.noSlInv) }])),
};
fs.writeFileSync('research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/r20_cycle3_sl_drag_autopsy.json', JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
