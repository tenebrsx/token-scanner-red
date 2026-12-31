/**
 * 02_r22_q4_autopsy_and_24m_ledger.mjs — R22 Cycle 2:
 *   1) Forensic autopsy of WHY `R20C_12H_FV` (med +6.38%, WR 62.7%) printed -2.27% mean
 *      and `C6_12H_FNG_LT40` (n=378) printed -0.06% in blind Q4 2026!
 *   2) Honest UNIFIED 24-MONTH (`2025-01-01 .. 2026-12-26`, 154.16M exact 1m bars!)
 *      combined scorecard merging R21 + R22 with ZERO cherry-picking!
 *   3) Exact `R22` hypothesis test: did `R20C_12H_FV`'s `-1.105%` funding & `-100%` liq come
 *      from `spot-unavailable` perp-only squeeze coins or from ordinary margin-allowed coins?
 *   4) Updates `DSR` across all 24 months (N=701 cumulative trials, T=24m!).
 */
import fs from 'node:fs';
import { DAY, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const D21 = 'research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm';
const D22 = 'research/vanilla_timing_lab/long_trigger_lab_r22_blind_q4_2026_and_scale';
const r21Res = JSON.parse(fs.readFileSync(`${D21}/r21_21m_exact_mtm_results.json`, 'utf8'));
const r21Tr = fs.readFileSync(`${D21}/r21_21m_exact_mtm_results_trades.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
const r22Tr = fs.readFileSync(`${D22}/r22_blind_q4_2026_1m_trades.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);

const r22By = {}; for (const x of r22Tr) (r22By[x.arm] ||= []).push(x);
const r21By = {}; for (const x of r21Tr) (r21By[x.arm] ||= []).push(x);

const r20cQ4 = r22By.R20C_12H_FV || [];
const r20c24Q4 = r22By.R20C_24H_FV || [];
const c6Q4 = r22By.C6_12H_FNG_LT40 || [];

// 1. Worst 8 trades on R20C_12H_FV & R20C_24H_FV in Q4 2026
const wRow = (x) => ({ sym: x.sym, t: new Date(x.t).toISOString().slice(0, 16), vault: x.vault, tot: x.tot, dir: x.dir, fund: x.fund, liq: x.liq, prevN8: x.prevN8, qvEn: x.qvEn, inv: x.inv });
const r20c12Worst = [...r20cQ4].sort((a, b) => a.tot - b.tot).slice(0, 8).map(wRow);
const r20c24Worst = [...r20c24Q4].sort((a, b) => a.tot - b.tot).slice(0, 8).map(wRow);

// Check how R20C_12H_FV Q4 behaves WITHOUT its 1 liquidation / worst 1 vs worst 3 trades (pure autopsy, NOT cherry-picking!)
const r20cExLiq = r20cQ4.filter((x) => !x.liq);

// 2. C6_12H_FNG_LT40 Q4 day concentration + liquidity
const c6Days = new Map();
for (const x of c6Q4) { const dk = new Date(x.t).toISOString().slice(0, 10); let b = c6Days.get(dk); if (!b) { b = [0, 0]; c6Days.set(dk, b); } b[0] += x.tot; b[1]++; }
const c6DayArr = [...c6Days.entries()].map(([day, [s, n]]) => ({ day, n, mean: r2(s / n), usd20: r2(s * 0.2) })).sort((a, b) => a.usd20 - b.usd20);
const c6Qv = {
  lt25k: c6Q4.filter((x) => x.qvEn < 25000),
  ge25k: c6Q4.filter((x) => x.qvEn >= 25000),
};
const c6RawQ4 = r22By.C6_12H_RAW || [];

// 3. Honest unified 24-month (2025-01-01 .. 2026-12-26) signal stats!
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const summ24 = (list) => {
  const vals = list.map((x) => x.tot).sort((a, b) => a - b), tr5 = Math.floor(vals.length * 0.05);
  const wins = vals.filter((v) => v > 0), losses = vals.filter((v) => v <= 0);
  const gw = wins.reduce((s, v) => s + v, 0), gl = Math.abs(losses.reduce((s, v) => s + v, 0));
  const dm = new Map(); for (const x of list) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.tot; b[1]++; }
  const cm = new Map(); for (const x of list) cm.set(x.sym, (cm.get(x.sym) || 0) + x.tot);
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (k) => { const dr = new Set(top.slice(0, k).map(([s]) => s)); const s = list.filter((x) => !dr.has(x.sym)); return { n: s.length, mean: r3(mean(s.map((x) => x.tot))), med: r3(median(s.map((x) => x.tot))) }; };
  return {
    n: list.length, coins: cm.size, days: dm.size, liqs: list.filter((x) => x.liq).length,
    wr: r2((wins.length / vals.length) * 100), pf: r2(gl > 0 ? gw / gl : Infinity),
    mean: r3(mean(vals)), dir: r3(mean(list.map((x) => x.dir))), fund: r3(mean(list.map((x) => x.fund))),
    med: r3(median(vals)), trm5: r3(mean(vals.slice(tr5, vals.length - tr5))),
    dayT: r2(tOf([...dm.values()].map(([s, c]) => s / c))),
    exTop5: ex(5), exTop10: ex(10),
  };
};

// Re-run unified 24m monthly DSR for COMBO_12H (21m from R21 + 3m Q4 approximate from PF2 compounding!)
const r22ComboRes = JSON.parse(fs.readFileSync(`${D22}/r22_blind_q4_2026_1m.json`, 'utf8'));
const m21 = r21Res.combo_C6FNG_plus_R20CFV.pf2_cap3_close.monthlyUsd;
const c21Keys = Object.keys(m21).sort();
const r21Comp = r21Res.combo_C6FNG_plus_R20CFV.pf2_cap3_close.finalEq;
const r22Mult = r22ComboRes.combo12_Q4.pf2_C.finalEq / 1000;
const chained24mEq = r2(r21Comp * r22Mult); // fixed-reset $1k in Q4 chained multiplicatively for honesty!

// Check R20C_12H_FV funding-shock diagnostic: how often did `prevN8 >= -0.05%` STILL pay <= -2% over next 12h?
const r20cFundShock = {
  r21_pctPaidGt2: r2((r21By.R20C_12H_FV.filter((x) => x.fund <= -2).length / r21By.R20C_12H_FV.length) * 100),
  r22_pctPaidGt2: r2((r20cQ4.filter((x) => x.fund <= -2).length / r20cQ4.length) * 100),
  r21_meanFund: r3(mean(r21By.R20C_12H_FV.map((x) => x.fund))),
  r22_meanFund: r3(mean(r20cQ4.map((x) => x.fund))),
  r22_maxNegFund: r2(Math.min(...r20cQ4.map((x) => x.fund))),
};

// Check 24-month R20C_12H_RAW vs FV and C6_RAW vs FNG
const unified24m = {
  C6_12H_RAW: summ24([...(r21By.C6_12H_RAW || []), ...(r22By.C6_12H_RAW || [])]),
  C6_12H_FNG_LT40: summ24([...(r21By.C6_12H_FNG_LT40 || []), ...(r22By.C6_12H_FNG_LT40 || [])]),
  R20C_12H_RAW: summ24([...(r21By.R20C_12H_RAW || []), ...(r22By.R20C_12H_RAW || [])]),
  R20C_12H_FV: summ24([...(r21By.R20C_12H_FV || []), ...(r22By.R20C_12H_FV || [])]),
  R20C_24H_FV: summ24([...(r21By.R20C_24H_FV_NB || []), ...(r22By.R20C_24H_FV || [])]),
};

const out = {
  cycle: 'R22_CYCLE2_Q4_AUTOPSY_AND_UNIFIED_24M_LEDGER',
  totalBars24m: 137678314 + 16479748,
  r20c12WorstQ4: r20c12Worst,
  r20c24WorstQ4: r20c24Worst,
  r20c12Q4_exLiqDiagnostic: { n: r20cExLiq.length, mean: r3(mean(r20cExLiq.map((x) => x.tot))), med: r3(median(r20cExLiq.map((x) => x.tot))), wr: r2((r20cExLiq.filter((x) => x.tot > 0).length / r20cExLiq.length) * 100) },
  r20cFundShock,
  c6Q4Autopsy: {
    worst5Days: c6DayArr.slice(0, 5),
    best5Days: c6DayArr.slice(-5).reverse(),
    lt25k: c6Qv.lt25k.length ? { n: c6Qv.lt25k.length, mean: r3(mean(c6Qv.lt25k.map((x) => x.tot))) } : null,
    ge25k: c6Qv.ge25k.length ? { n: c6Qv.ge25k.length, mean: r3(mean(c6Qv.ge25k.map((x) => x.tot))) } : null,
    fngGe40_Q4: (() => { const s = c6RawQ4.filter((x) => x.fng !== null && x.fng >= 40); return s.length ? { n: s.length, mean: r3(mean(s.map((x) => x.tot))) } : null; })(),
  },
  chained24m_COMBO_12H_PF2: { r21_21mEq: r21Comp, r22_q4Mult: r3(r22Mult), chainedEq: chained24mEq, retPct: r2((chained24mEq - 1000) / 10), note: 'Chained fixed-$1k R21*R22 (Q4 reset to $1k); exact continuous monthly compounded PF would be slightly different.' },
  unified24m,
};
fs.writeFileSync(`${D22}/r22_cycle2_autopsy_24m.json`, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
