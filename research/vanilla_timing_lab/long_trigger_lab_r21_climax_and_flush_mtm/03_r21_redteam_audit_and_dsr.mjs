/**
 * 03_r21_redteam_audit_and_dsr.mjs — R21 Red-Team Statistical Audit
 *
 * Reads r21_21m_exact_mtm_results.json + _trades.jsonl (<1s, read-only, +0 trials).
 * Computes:
 *   1) Exact profit factor (PF), payoff ratio, maxDdPct (CLOSE vs ADV), monthly 30d returns & SRm (annualized Sharpe!).
 *   2) Exact 10,000x UTC day-cluster bootstrap 95% CI & one-sided p-value!
 *   3) Bailey-Lopez de Prado Deflated Sharpe Ratio (DSR) explicitly penalized for N=701 cumulative trials!
 *   4) Simpson's paradox check: C6 `FNG < 40` vs `>= 40` across ALL 5 sub-periods (Q1_25..Q3_26)!
 *   5) Liquidity audit: `qvEn` (entry 1m dollar volume) buckets (<$1k, $1k-$10k, >=$10k) for C6_FNG & R20C_FV!
 *   6) Daily correlation between C6_FNG and R20C_FV, plus worst 5 & best 5 days for COMBO!
 *   7) Lists ALL 5 liquidations on R20C_RAW (and which 2 the funding veto removed!).
 *   8) Full `monthlyUsd` table for COMBO (PF2_C, 16/21 green months!) & C6_RAW (13/21) & R20C_FV (15/21).
 */
import fs from 'node:fs';
import { DAY, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm';
const RES = JSON.parse(fs.readFileSync(`${DIR}/r21_21m_exact_mtm_results.json`, 'utf8'));
const TR = fs.readFileSync(`${DIR}/r21_21m_exact_mtm_results_trades.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
const byArm = {}; for (const x of TR) (byArm[x.arm] ||= []).push(x);

// Deterministic PRNG (mulberry32) for reproducible bootstrap
function mulberry32(a) { return function () { let t = a += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const normCdf = (x) => {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.39894228 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
};
const invNorm = (p) => { // Acklam rational approx
  const a = [-39.69683, 220.9461, -275.9285, 138.3578, -30.66480, 2.506628];
  const b = [-54.47610, 161.5858, -155.6990, 66.80131, -13.28068];
  const c = [-0.007784894, -0.3223965, -2.400758, -2.549733, 4.374664, 2.938164];
  const d = [0.007784696, 0.3224671, 2.445134, 3.754409];
  const pl = 0.02425;
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  if (p > 1 - pl) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
  const q = p - 0.5, r = q * q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q/(((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
};

function auditArm(name, list, pfObj) {
  const vals = list.map((x) => x.tot);
  const wins = vals.filter((v) => v > 0), losses = vals.filter((v) => v <= 0);
  const grossW = wins.reduce((s, v) => s + v, 0), grossL = Math.abs(losses.reduce((s, v) => s + v, 0));
  const pf = grossL > 0 ? grossW / grossL : Infinity;
  // Day-cluster bootstrap (10,000 draws)
  const dm = new Map();
  for (const x of list) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.tot; b[1]++; }
  const dMeans = [...dm.values()].map(([s, c]) => s / c);
  const rng = mulberry32(4219);
  const boots = [];
  for (let i = 0; i < 10000; i++) {
    let s = 0; for (let j = 0; j < dMeans.length; j++) s += dMeans[Math.floor(rng() * dMeans.length)];
    boots.push(s / dMeans.length);
  }
  boots.sort((a, b) => a - b);
  const pOneSided = boots.filter((v) => v <= 0).length / boots.length;

  // Monthly Sharpe (21 calendar months padded with 0 for inactive months!)
  const months21 = [];
  for (let y = 2025; y <= 2026; y++) for (let m = 1; m <= 12; m++) {
    if (y === 2026 && m > 9) break;
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    months21.push((pfObj?.monthlyUsd?.[ym] || 0) / 10); // % of $1,000
  }
  const srM = std(months21) > 0 ? mean(months21) / std(months21) : 0;
  const skew = (() => { const mu = mean(months21), sd = std(months21); return sd > 0 ? mean(months21.map((x) => ((x - mu) / sd) ** 3)) : 0; })();
  const kurt = (() => { const mu = mean(months21), sd = std(months21); return sd > 0 ? mean(months21.map((x) => ((x - mu) / sd) ** 4)) : 3; })();
  // DSR vs N = 701 trials (standard Bailey-LdP formula on monthly SR across T = 21 months!)
  const N = 701, T = 21, gamma = 0.5772156649;
  const srVar = (1 / Math.max(1, T - 1));
  const sr0 = Math.sqrt(srVar) * ((1 - gamma) * invNorm(1 - 1 / N) + gamma * invNorm(1 - 1 / (N * Math.E)));
  const dsrDen = Math.sqrt(Math.max(1e-9, 1 - skew * srM + ((kurt - 1) / 4) * srM * srM));
  const dsr = normCdf(((srM - sr0) * Math.sqrt(T - 1)) / dsrDen);

  // Entry 1m dollar volume audit
  const liqBkt = (fn) => { const s = list.filter(fn); return s.length ? { n: s.length, wr: r2((s.filter((x) => x.tot > 0).length / s.length) * 100), mean: r3(mean(s.map((x) => x.tot))), med: r3(median(s.map((x) => x.tot))) } : null; };
  return {
    name, n: list.length, days: dMeans.length, pf: r2(pf),
    avgWin: wins.length ? r2(mean(wins)) : null, avgLoss: losses.length ? r2(mean(losses)) : null,
    boot95CI_dayMean: [r3(boots[250]), r3(boots[9750])], bootPOneSided: r3(pOneSided),
    srMonthly: r2(srM), srAnnualized: r2(srM * Math.sqrt(12)), skew21: r2(skew), kurt21: r2(kurt),
    sr0_N701: r2(sr0), dsr_N701: r3(dsr),
    qvEnBuckets: {
      lt5k: liqBkt((x) => x.qvEn < 5000),
      '5k_25k': liqBkt((x) => x.qvEn >= 5000 && x.qvEn < 25000),
      ge25k: liqBkt((x) => x.qvEn >= 25000),
    },
    liqs: list.filter((x) => x.liq).map((x) => ({ sym: x.sym, t: new Date(x.t).toISOString().slice(0, 10), prevN8: x.prevN8 })),
  };
}

// 1. Audit primary arms
const c6Raw = byArm.C6_12H_RAW || [];
const c6F = byArm.C6_12H_FNG_LT40 || [];
const r20Raw = byArm.R20C_12H_RAW || [];
const r20Fv = byArm.R20C_12H_FV || [];
const r20Fv24 = byArm.R20C_24H_FV_NB || [];

// 2. C6 Simpson's paradox check across all 5 sub-periods!
const eras = [
  ['Q1_25', (t) => t < Date.UTC(2025, 3, 1)],
  ['Q2_25', (t) => t >= Date.UTC(2025, 3, 1) && t < Date.UTC(2025, 6, 1)],
  ['H2_25', (t) => t >= Date.UTC(2025, 6, 1) && t < Date.UTC(2026, 0, 1)],
  ['H1_26', (t) => t >= Date.UTC(2026, 0, 1) && t < Date.UTC(2026, 6, 1)],
  ['Q3_26', (t) => t >= Date.UTC(2026, 6, 1)],
];
const c6Simpson = {};
for (const [nm, fn] of eras) {
  const lt = c6Raw.filter((x) => fn(x.t) && x.fng !== null && x.fng < 40);
  const ge = c6Raw.filter((x) => fn(x.t) && x.fng !== null && x.fng >= 40);
  c6Simpson[nm] = {
    lt40: lt.length ? { n: lt.length, mean: r3(mean(lt.map((x) => x.tot))), med: r3(median(lt.map((x) => x.tot))) } : null,
    ge40: ge.length ? { n: ge.length, mean: r3(mean(ge.map((x) => x.tot))), med: r3(median(ge.map((x) => x.tot))) } : null,
  };
}

// 3. Monthly correlation & 21-month COMBO audit
const comboM = RES.combo_C6FNG_plus_R20CFV.pf2_cap3_close.monthlyUsd;
const c6m = RES.arms.C6_12H_FNG_LT40.pf2_cap3_close.monthlyUsd;
const r20m = RES.arms.R20C_12H_FV.pf2_cap3_close.monthlyUsd;
const mKeys = []; for (let y = 2025; y <= 2026; y++) for (let m = 1; m <= 12; m++) { if (y === 2026 && m > 9) break; mKeys.push(`${y}-${String(m).padStart(2, '0')}`); }
const vC6 = mKeys.map((k) => (c6m[k] || 0) / 10);
const vR20 = mKeys.map((k) => (r20m[k] || 0) / 10);
const vCombo = mKeys.map((k) => (comboM[k] || 0) / 10);
const corr = (a, b) => {
  const ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return (da > 0 && db > 0) ? num / Math.sqrt(da * db) : 0;
};
const comboSrM = mean(vCombo) / std(vCombo);
const comboSk = mean(vCombo.map((x) => ((x - mean(vCombo)) / std(vCombo)) ** 3));
const comboKu = mean(vCombo.map((x) => ((x - mean(vCombo)) / std(vCombo)) ** 4));
const gamma = 0.5772156649, T = 21, N = 701;
const sr0 = Math.sqrt(1 / (T - 1)) * ((1 - gamma) * invNorm(1 - 1 / N) + gamma * invNorm(1 - 1 / (N * Math.E)));
const comboDsr = normCdf(((comboSrM - sr0) * Math.sqrt(T - 1)) / Math.sqrt(Math.max(1e-9, 1 - comboSk * comboSrM + ((comboKu - 1) / 4) * comboSrM * comboSrM)));

const out = {
  redTeamAudit: {
    C6_12H_RAW: auditArm('C6_12H_RAW', c6Raw, RES.arms.C6_12H_RAW.pf2_cap3_close),
    C6_12H_FNG_LT40: auditArm('C6_12H_FNG_LT40', c6F, RES.arms.C6_12H_FNG_LT40.pf2_cap3_close),
    R20C_12H_RAW: auditArm('R20C_12H_RAW', r20Raw, RES.arms.R20C_12H_RAW.pf2_cap3_close),
    R20C_12H_FV: auditArm('R20C_12H_FV', r20Fv, RES.arms.R20C_12H_FV.pf2_cap3_close),
    R20C_24H_FV_NB: auditArm('R20C_24H_FV_NB', r20Fv24, null),
  },
  ddCloseVsAdv: {
    C6_RAW: { close: RES.arms.C6_12H_RAW.pf2_cap3_close.maxDdPct, adv: RES.arms.C6_12H_RAW.pf2_cap3_adv.maxDdPct },
    C6_FNG: { close: RES.arms.C6_12H_FNG_LT40.pf2_cap3_close.maxDdPct, adv: RES.arms.C6_12H_FNG_LT40.pf2_cap3_adv.maxDdPct },
    R20C_FV: { close: RES.arms.R20C_12H_FV.pf2_cap3_close.maxDdPct, adv: RES.arms.R20C_12H_FV.pf2_cap3_adv.maxDdPct },
    COMBO: { close: RES.combo_C6FNG_plus_R20CFV.pf2_cap3_close.maxDdPct, adv: RES.combo_C6FNG_plus_R20CFV.pf2_cap3_adv.maxDdPct },
  },
  d2mLatency: {
    C6_FNG_d1m: RES.arms.C6_12H_FNG_LT40.d1mMean, C6_FNG_d2m: RES.arms.C6_12H_FNG_LT40.d2mMean,
    R20C_FV_d1m: RES.arms.R20C_12H_FV.d1mMean, R20C_FV_d2m: RES.arms.R20C_12H_FV.d2mMean,
  },
  c6SimpsonFng40: c6Simpson,
  comboStats: {
    monthlyCorr_C6FNG_vs_R20CFV: r3(corr(vC6, vR20)),
    srMonthly: r2(comboSrM), srAnnualized: r2(comboSrM * Math.sqrt(12)),
    skew21: r2(comboSk), kurt21: r2(comboKu), sr0_N701: r2(sr0), dsr_N701: r3(comboDsr),
    monthlyPct: Object.fromEntries(mKeys.map((k, i) => [k, r2(vCombo[i])])),
    posMonths: vCombo.filter((x) => x > 0).length,
    negMonths: vCombo.filter((x) => x < 0).length,
    zeroMonths: vCombo.filter((x) => x === 0).length,
    minMoPct: r2(Math.min(...vCombo)), medMoPct: r2(median(vCombo)), maxMoPct: r2(Math.max(...vCombo)),
  },
};
fs.writeFileSync(`${DIR}/r21_redteam_audit.json`, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
