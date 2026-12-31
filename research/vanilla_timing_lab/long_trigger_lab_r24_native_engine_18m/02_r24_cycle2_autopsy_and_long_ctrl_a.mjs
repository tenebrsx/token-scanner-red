/**
 * 02_r24_cycle2_autopsy_and_long_ctrl_a.mjs — R24 Cycle 2:
 *   Full forensic autopsy of the real `stateMachine.js` 3,990-trade (A0) / 3,263-trade (A1) replay!
 *   Exposes:
 *     1) Is `A1_NATIVE_WIDE_12H` STRONG_LONG (+2.025% at REAL_40+SL2!) REAL or just TNSRUSDT / funding?!
 *        Checks dir40 vs fund40, dayT, exTop1/3/5/10, H2_25/H1_26/Q3_26, PF3 ($1,000, $30 slot, 15% kill)!
 *     2) Score-bucket accuracy calibration on real `A0` (`PAPER_12BP` & `REAL_40+SL2`): 65-74, 75-84, 85-94, 95+!
 *     3) Exit-reason breakdown on `A0` (`TP2` / `BE` / `SL` / `TIME`) showing EXACTLY why `BE` collapses from 57.8% -> 45.6% WR!
 *     4) `A1_LONG_ONLY` (`STRONG_LONG` + `CAPITULATION_FLIP`, 853 trades = 3.8/2d) vs `A0_ALL4` (3,990 trades)
 *        vs `A1_STRONG_LONG_ONLY` (191 trades) across P12 / M20 / R40+SL2!
 *     5) Overlap check: how many `A1` `STRONG_LONG` trades also fired `R21` `C6_12H_FNG_LT40` within ±6h?
 */
import fs from 'node:fs';
import { DAY, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r24_native_engine_18m';
const TR = fs.readFileSync(`${DIR}/r24_cycle1_native_ctrl_a_15m_trades.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
const r21C6 = fs.readFileSync('research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/r21_21m_exact_mtm_results_trades.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter((x) => x.arm === 'C6_12H_FNG_LT40');

const SPLIT_H1 = Date.UTC(2026, 0, 1), SPLIT_Q3 = Date.UTC(2026, 6, 1);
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

function deep(name, arr) {
  if (!arr.length) return { name, n: 0 };
  const dm = new Map(), cm = new Map();
  for (const x of arr) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0, 0]; dm.set(dy, b); } b[0] += x.p40; b[1] += x.d40; b[2]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x.p40 * 0.3); }
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (k) => { const dr = new Set(top.slice(0, k).map(([s]) => s)); const s = arr.filter((x) => !dr.has(x.sym)); return s.length ? r3(mean(s.map((x) => x.p40))) : null; };
  const era = (fn) => { const s = arr.filter(fn); return s.length ? { n: s.length, p12: r3(mean(s.map((x) => x.p12))), p40: r3(mean(s.map((x) => x.p40))), d40: r3(mean(s.map((x) => x.d40))), f40: r3(mean(s.map((x) => x.f40))) } : null; };
  return {
    name, n: arr.length, coins: cm.size,
    p12_wr: r2((arr.filter((x) => x.p12 > 0).length / arr.length) * 100), p12_avg: r3(mean(arr.map((x) => x.p12))),
    m20_wr: r2((arr.filter((x) => x.p20 > 0).length / arr.length) * 100), m20_avg: r3(mean(arr.map((x) => x.p20))),
    r40_wr: r2((arr.filter((x) => x.p40 > 0).length / arr.length) * 100), r40_avg: r3(mean(arr.map((x) => x.p40))),
    d40: r3(mean(arr.map((x) => x.d40))), f40: r3(mean(arr.map((x) => x.f40))),
    dayT_p40: r2(tOf([...dm.values()].map(([s, , c]) => s / c))),
    dayT_d40: r2(tOf([...dm.values()].map(([, s, c]) => s / c))),
    exTop1: ex(1), exTop3: ex(3), exTop5: ex(5), exTop10: ex(10),
    top5: top.slice(0, 5).map(([s, u]) => [s, r2(u)]),
    eras: { H2_25: era((x) => x.t < SPLIT_H1), H1_26: era((x) => x.t >= SPLIT_H1 && x.t < SPLIT_Q3), Q3_26: era((x) => x.t >= SPLIT_Q3) },
    pf3_p12: pfSim(arr, 'p12', 0.03), pf3_m20: pfSim(arr, 'p20', 0.03), pf3_r40: pfSim(arr, 'p40', 0.03),
    pf3_r40_d1: pfSim(arr, 'p40', 0.03, new Set(top.slice(0, 1).map(([s]) => s))),
    pf3_r40_d5: pfSim(arr, 'p40', 0.03, new Set(top.slice(0, 5).map(([s]) => s))),
    pf3_r40_d10: pfSim(arr, 'p40', 0.03, new Set(top.slice(0, 10).map(([s]) => s))),
  };
}

const a0 = TR.filter((x) => x.arm === 'A0_NATIVE_CTRL_A');
const a1 = TR.filter((x) => x.arm === 'A1_NATIVE_WIDE_12H');

// Exit-reason comparison on A0 (proves BE-stop slip illusion!)
const exitA0 = {};
for (const r of ['TP2', 'BE', 'SL', 'TIME']) {
  const s = a0.filter((x) => x.rsn === r);
  exitA0[r] = s.length ? { n: s.length, pct: r2((s.length / a0.length) * 100), wr12: r2((s.filter((x) => x.p12 > 0).length / s.length) * 100), avg12: r3(mean(s.map((x) => x.p12))), wr40: r2((s.filter((x) => x.p40 > 0).length / s.length) * 100), avg40: r3(mean(s.map((x) => x.p40))) } : null;
}

// Score-bucket calibration on A0
const scoreCalA0 = {};
for (const [lbl, lo, hi] of [['65-74', 65, 74], ['75-84', 75, 84], ['85-94', 85, 94], ['95+', 95, 100]]) {
  const s = a0.filter((x) => x.score >= lo && x.score <= hi);
  scoreCalA0[lbl] = s.length ? { n: s.length, wr12: r2((s.filter((x) => x.p12 > 0).length / s.length) * 100), avg12: r3(mean(s.map((x) => x.p12))), avg40: r3(mean(s.map((x) => x.p40))) } : null;
}

// Overlap of A1 STRONG_LONG with R21 C6_12H_FNG_LT40
const a1SL = a1.filter((x) => x.state === 'STRONG_LONG');
const c6BySym = new Map(); for (const x of r21C6) (c6BySym.get(x.sym) || c6BySym.set(x.sym, []).get(x.sym)).push(x.t);
const overlapCount = a1SL.filter((x) => (c6BySym.get(x.sym) || []).some((ct) => Math.abs(ct - x.t) <= 6 * 3600_000)).length;

const out = {
  a0ExitAutopsy: exitA0,
  a0ScoreCalibration: scoreCalA0,
  a1StrongLongOverlapWithC6: { a1StrongLongTotal: a1SL.length, overlapWithin6h: overlapCount },
  comparisons: {
    A0_ALL4: deep('A0_ALL4', a0),
    A0_LONG_ONLY: deep('A0_LONG_ONLY', a0.filter((x) => x.dir === 'LONG')),
    A1_STRONG_LONG: deep('A1_STRONG_LONG', a1SL),
    A1_CAP_FLIP: deep('A1_CAP_FLIP', a1.filter((x) => x.state === 'CAPITULATION_FLIP')),
    A1_LONG_ONLY: deep('A1_LONG_ONLY', a1.filter((x) => x.dir === 'LONG')),
    A1_SHORT_ONLY: deep('A1_SHORT_ONLY', a1.filter((x) => x.dir === 'SHORT')),
  },
};
fs.writeFileSync(`${DIR}/r24_cycle2_autopsy.json`, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
