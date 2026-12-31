/**
 * 04_pareto_matched_and_stress.mjs — Matched-Frequency, Matched-Risk, Random Nulls,
 * Pareto Frontier, 2x Friction Stress, EX-TOP-10-COINS Re-Sim, Top-5% Removal & Paired Block Bootstrap
 *
 * Reads `results/03_arms_events.json` (and optional extra JSON passed via argv[2]).
 * Writes `results/04_pareto_and_stress.json` and appends summary lines to `experiment_registry.jsonl`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const RESULTS = path.join(LAB, 'results');
const INPUT_FILE = process.argv[2] || path.join(RESULTS, '03_arms_events.json');
const OUT_FILE = process.argv[3] || path.join(RESULTS, '04_pareto_and_stress.json');
const CTRL_L = 'L0_CTRL_A_15M';
const CTRL_S = 'S0_CTRL_A_15M';

const DAY = 86_400_000, HOUR = 3_600_000;
const D0 = Date.UTC(2025, 6, 1), D1 = Date.UTC(2026, 11, 25);
const N_DAYS = Math.floor((D1 - D0) / DAY) + 1;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((ac, x) => ac + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((ac, x) => ac + ((x - m) / s) ** 4, 0) / a.length : 3; };
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))]; };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(2)));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(3)));

function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
function dsr(dailyRets, nTrials) {
  const T = dailyRets.length, s = std(dailyRets);
  if (T < 30 || !(s > 0)) return 0;
  const srD = mean(dailyRets) / s, sk = skew(dailyRets), ku = kurt(dailyRets), g = 0.5772156649;
  const z = (n) => Math.max(0, Math.sqrt(2 * Math.log(n)) - (Math.log(Math.log(n)) + Math.log(4 * Math.PI)) / (2 * Math.sqrt(2 * Math.log(n))));
  const eMax = ((1 - g) * z(Math.max(2, nTrials)) + g * z(Math.max(2, nTrials) * Math.E)) / Math.sqrt(T);
  return r2(normCdf((srD - eMax) * Math.sqrt(T - 1) / Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100);
}

let seed = 4042026;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

function blockBoot(a, b, B = 5000, blockLen = 14) {
  const n = Math.min(a.length, b.length);
  const nBlk = Math.ceil(n / blockLen);
  let wEq = 0, wSr = 0;
  for (let i = 0; i < B; i++) {
    let sa = 0, sa2 = 0, sb = 0, sb2 = 0, la = 0, lb = 0, cnt = 0;
    for (let blk = 0; blk < nBlk; blk++) {
      const start = Math.floor(rnd() * Math.max(1, n - blockLen + 1));
      for (let j = 0; j < blockLen && cnt < n; j++, cnt++) {
        const ra = a[start + j], rb = b[start + j];
        sa += ra; sa2 += ra * ra; sb += rb; sb2 += rb * rb;
        la += Math.log(Math.max(1e-6, 1 + ra)); lb += Math.log(Math.max(1e-6, 1 + rb));
      }
    }
    if (la > lb) wEq++;
    const ma = sa / cnt, mb = sb / cnt;
    const sra = ma / Math.sqrt(Math.max(1e-12, sa2 / cnt - ma * ma));
    const srb = mb / Math.sqrt(Math.max(1e-12, sb2 / cnt - mb * mb));
    if (sra > srb) wSr++;
  }
  return { pEq: r2((wEq / B) * 100), pSr: r2((wSr / B) * 100) };
}

function tradeBootCi(rets, B = 2000) {
  if (rets.length < 3) return { lo: null, hi: null };
  const ms = [];
  for (let i = 0; i < B; i++) {
    let s = 0;
    for (let j = 0; j < rets.length; j++) s += rets[Math.floor(rnd() * rets.length)];
    ms.push(s / rets.length);
  }
  ms.sort((a, b) => a - b);
  return { lo: r3(ms[Math.floor(B * 0.025)]), hi: r3(ms[Math.floor(B * 0.975)]) };
}

// Realistic portfolio simulation (supports fixed-fractional AND matched-risk 1R=1% eq sizing, extra fee/slip stress, dropSyms, missed fill rate)
function simPort(evList, horizonKey = 'h24', {
  mode = 'fixed_frac', slotFrac = 0.10, riskFrac = 0.01, maxLev = 1.0, maxConc = 10,
  extraRtFeePct = 0, extraSlSlipPct = 0, dropSyms = null, missProb = 0, adverseGapPct = 0,
  seedVal = null,
} = {}) {
  const localRng = seedVal !== null ? (() => { let s = seedVal; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })() : rnd;
  const sorted = [...evList]
    .filter((e) => e[horizonKey] && (!dropSyms || !dropSyms.has(e.sym)))
    .sort((a, b) => a.execTs - b.execTs || b.qv24 - a.qv24);

  let eq = 1000;
  const active = [];
  const executed = [];
  const dailyEq = new Float64Array(N_DAYS).fill(1000);
  const symPnl = new Map();
  let turnoverUsd = 0;

  for (const e of sorted) {
    if (missProb > 0 && localRng() < missProb) continue;
    const t = e[horizonKey];
    active.sort((a, b) => a.exitTs - b.exitTs);
    while (active.length && active[0].exitTs <= e.execTs) {
      const done = active.shift();
      eq += done.pnlUsd;
      const di = clamp(Math.floor((done.exitTs - D0) / DAY), 0, N_DAYS - 1);
      for (let d = di; d < N_DAYS; d++) dailyEq[d] = eq;
    }
    if (active.length >= maxConc || active.some((x) => x.sym === e.sym)) continue;
    const usedNotional = active.reduce((s, x) => s + x.notional, 0);
    const maxNotionalAvail = Math.max(0, eq * maxLev - usedNotional);
    let slFrac = Math.max(0.015, (e.slDistPct || 5) / 100);
    if (horizonKey === 'h24') slFrac = clamp(slFrac * 1.5, 0.04, 0.15);
    if (horizonKey === 'h48') slFrac = clamp(slFrac * 1.8, 0.05, 0.15);
    let notional = mode === 'matched_risk' ? Math.min(maxNotionalAvail, (eq * riskFrac) / slFrac) : Math.min(maxNotionalAvail, eq * slotFrac);
    if (notional < 10) continue;

    let netPct = t.netPct - extraRtFeePct - adverseGapPct;
    if (t.reason === 'SL') netPct -= extraSlSlipPct;
    const pnlUsd = notional * (netPct / 100);
    active.push({ sym: e.sym, exitTs: t.exitTs, pnlUsd, notional });
    executed.push({ ...e, adjNetPct: netPct, pnlUsd });
    turnoverUsd += notional * 2;
    symPnl.set(e.sym, (symPnl.get(e.sym) || 0) + pnlUsd);
  }
  while (active.length) {
    const done = active.shift();
    eq += done.pnlUsd;
    const di = clamp(Math.floor((done.exitTs - D0) / DAY), 0, N_DAYS - 1);
    for (let d = di; d < N_DAYS; d++) dailyEq[d] = eq;
  }

  const rs = executed.map((x) => x.adjNetPct);
  const rv = executed.map((x) => x[horizonKey].netR);
  const wins = rs.filter((x) => x > 0);
  const gw = wins.reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((x) => x <= 0).reduce((a, b) => a + b, 0));
  let peak = 1000, maxDD = 0;
  const dRets = [];
  for (let d = 0; d < N_DAYS; d++) {
    if (dailyEq[d] > peak) peak = dailyEq[d];
    const dd = ((peak - dailyEq[d]) / peak) * 100;
    if (dd > maxDD) maxDD = dd;
    if (d > 0) dRets.push((dailyEq[d] - dailyEq[d - 1]) / Math.max(1, dailyEq[d - 1]));
  }
  const srAnn = std(dRets) > 0 ? (mean(dRets) / std(dRets)) * Math.sqrt(365) : 0;
  const topCoins = [...symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s, p]) => ({ s, p: r2(p) }));
  return {
    n: executed.length, finalEq: r2(eq), wr: executed.length ? r2((wins.length / executed.length) * 100) : 0,
    pf: r2(gl > 0 ? gw / gl : 99), avg: r3(mean(rs)), avgR: r3(mean(rv)),
    maxDD: r2(maxDD), srAnn: r2(srAnn), p5: r2(pct(rs, 0.05)), p1: r2(pct(rs, 0.01)), worst: rs.length ? r2(Math.min(...rs)) : null,
    turnoverX: r2(turnoverUsd / 1000),
    topCoins, dRets, executed,
  };
}

// Ex-top-5% trades & ex-top-5% days
function exTop5(executed) {
  if (executed.length < 20) return { exTop5TradesAvg: null, exTop5DaysSum: null };
  const sorted = [...executed].map((x) => x.adjNetPct).sort((a, b) => a - b);
  const k = Math.max(1, Math.floor(sorted.length * 0.05));
  const exT = sorted.slice(0, sorted.length - k);
  const byDay = new Map();
  for (const x of executed) { const dk = Math.floor(x.execTs / DAY); byDay.set(dk, (byDay.get(dk) || 0) + x.adjNetPct); }
  const dVals = [...byDay.values()].sort((a, b) => a - b);
  const kd = Math.max(1, Math.floor(dVals.length * 0.05));
  const exD = dVals.slice(0, dVals.length - kd);
  return { exTop5TradesAvg: r3(mean(exT)), exTop5DaysSum: r2(exD.reduce((a, b) => a + b, 0)) };
}

// Random-direction null (1,000 draws on exact same timestamps, gross-of-direction via markouts)
function randDirNull(evs, horizonKey = 'm480', B = 1000) {
  const vals = evs.map((e) => e[horizonKey]).filter((v) => v != null && Number.isFinite(v));
  if (vals.length < 10) return { obs: null, nullMean: null, pVal: null };
  const obs = mean(vals);
  let ge = 0; const ms = [];
  for (let i = 0; i < B; i++) {
    let s = 0;
    for (let j = 0; j < vals.length; j++) s += (rnd() < 0.5 ? 1 : -1) * vals[j];
    const m = s / vals.length; ms.push(m);
    if (m >= obs) ge++;
  }
  return { obs: r3(obs), nullMean: r3(mean(ms)), nullP95: r3(pct(ms, 0.95)), pVal: r3((ge + 1) / (B + 1)) };
}

const allArms = JSON.parse(await fs.readFile(INPUT_FILE, 'utf8'));
const regRaw = await fs.readFile(path.join(LAB, 'experiment_registry.jsonl'), 'utf8').catch(() => '');
const nTrials = Math.max(35, regRaw.trim().split('\n').filter(Boolean).length);

const ctrlL = allArms[CTRL_L] || [];
const ctrlS = allArms[CTRL_S] || [];
const basePortL_h24 = simPort(ctrlL, 'h24');
const basePortS_h24 = simPort(ctrlS, 'h24');

const results = { generatedAt: new Date().toISOString(), inputFile: path.basename(INPUT_FILE), nTrialsForDsr: nTrials, arms: {} };

for (const [id, evs] of Object.entries(allArms)) {
  if (!evs.length) continue;
  const isLong = evs[0].dir > 0;
  const ctrl = isLong ? ctrlL : ctrlS;
  const ctrlPort24 = isLong ? basePortL_h24 : basePortS_h24;
  const horizons = {};
  for (const hk of ['v8', 'h24', 'h48']) {
    const pFrac = simPort(evs, hk, { mode: 'fixed_frac' });
    const pRisk = simPort(evs, hk, { mode: 'matched_risk' });
    horizons[hk] = {
      frac: { n: pFrac.n, eq: pFrac.finalEq, wr: pFrac.wr, pf: pFrac.pf, avg: pFrac.avg, avgR: pFrac.avgR, dd: pFrac.maxDD, sr: pFrac.srAnn, dsr: dsr(pFrac.dRets, nTrials), p5: pFrac.p5, worst: pFrac.worst, turnX: pFrac.turnoverX },
      risk1R: { n: pRisk.n, eq: pRisk.finalEq, wr: pRisk.wr, pf: pRisk.pf, avg: pRisk.avg, dd: pRisk.maxDD, sr: pRisk.srAnn },
      bootVsCtrl: hk === 'h24' && id !== CTRL_L && id !== CTRL_S ? blockBoot(pFrac.dRets, ctrlPort24.dRets, 3000, 14) : null,
    };
  }

  // Stress on h24 (and h48 for winning horizons)
  const p24 = simPort(evs, 'h24', { mode: 'fixed_frac' });
  const top10Set = new Set(p24.topCoins.map((x) => x.s));
  const stress2x = simPort(evs, 'h24', { extraRtFeePct: 0.40, extraSlSlipPct: 2.0 }); // 0.80% RT, 4% SL slip!
  const parity012 = simPort(evs, 'h24', { extraRtFeePct: -0.28, extraSlSlipPct: -2.0 }); // 0.12% RT, 0% SL slip
  const exTop10 = simPort(evs, 'h24', { dropSyms: top10Set });
  const gapStress = simPort(evs, 'h24', { adverseGapPct: 0.50 });
  const missRes = [];
  for (let sd = 1; sd <= 20; sd++) missRes.push(simPort(evs, 'h24', { missProb: 0.20, seedVal: sd * 97 + 13 }).finalEq);

  // Matched-frequency vs Ctrl (take top-K highest causal score per split matching ctrl count!)
  const mf = [];
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const kTarget = ctrl.filter((x) => x.split === sp).length;
    const sub = evs.filter((x) => x.split === sp);
    if (!kTarget || !sub.length) continue;
    const ranked = [...sub].sort((a, b) => (b.score || 0) - (a.score || 0));
    mf.push(...ranked.slice(0, Math.min(kTarget, ranked.length)));
  }
  const mfAvg24 = mf.length ? r3(mean(mf.map((x) => x.h24?.netPct ?? 0))) : null;
  const mfAvgV8 = mf.length ? r3(mean(mf.map((x) => x.v8?.netPct ?? 0))) : null;

  results.arms[id] = {
    dir: isLong ? 'LONG' : 'SHORT',
    n: evs.length,
    ci95_h24: tradeBootCi(evs.map((x) => x.h24?.netPct ?? 0), 1500),
    ci95_h48: tradeBootCi(evs.map((x) => x.h48?.netPct ?? 0), 1500),
    randDir_m480: randDirNull(evs, 'm480', 1000),
    randDir_m1440: randDirNull(evs, 'm1440', 1000),
    horizons,
    matchedFreqVsCtrl: { n: mf.length, v8Avg: mfAvgV8, h24Avg: mfAvg24 },
    stress_h24: {
      parity012: { eq: parity012.finalEq, pf: parity012.pf, avg: parity012.avg, sr: parity012.srAnn },
      stress2x: { eq: stress2x.finalEq, pf: stress2x.pf, avg: stress2x.avg, sr: stress2x.srAnn },
      exTop10Coins: { eq: exTop10.finalEq, pf: exTop10.pf, avg: exTop10.avg, sr: exTop10.srAnn, n: exTop10.n },
      adverseGap05: { eq: gapStress.finalEq, avg: gapStress.avg, sr: gapStress.srAnn },
      miss20PctEqMed: r2(med(missRes)),
      ...exTop5(p24.executed),
    },
    splits_h24: Object.fromEntries(['TRAIN', 'DEV', 'HOLDOUT_INT'].map((sp) => {
      const sub = evs.filter((x) => x.split === sp && x.h24);
      const rs = sub.map((x) => x.h24.netPct);
      const gw = rs.filter((x) => x > 0).reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((x) => x <= 0).reduce((a, b) => a + b, 0));
      return [sp, { n: sub.length, wr: sub.length ? r2((rs.filter((x) => x > 0).length / sub.length) * 100) : 0, pf: r2(gl > 0 ? gw / gl : 99), avg: r3(mean(rs)) }];
    })),
    splits_h48: Object.fromEntries(['TRAIN', 'DEV', 'HOLDOUT_INT'].map((sp) => {
      const sub = evs.filter((x) => x.split === sp && x.h48);
      const rs = sub.map((x) => x.h48.netPct);
      const gw = rs.filter((x) => x > 0).reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((x) => x <= 0).reduce((a, b) => a + b, 0));
      return [sp, { n: sub.length, wr: sub.length ? r2((rs.filter((x) => x > 0).length / sub.length) * 100) : 0, pf: r2(gl > 0 ? gw / gl : 99), avg: r3(mean(rs)) }];
    })),
  };
}

await fs.writeFile(OUT_FILE, JSON.stringify(results, null, 2));
console.log(`=== 04 PARETO, MATCHED-RISK & STRESS (${path.basename(INPUT_FILE)} | DSR N=${nTrials}) ===`);
console.log('ID | DIR | n | h24Eq/PF/Avg/DD/SR/DSR | h48Eq/PF/Avg/SR | 1R_h24Eq/SR | 2xStr | EX10 | EX5%T | RandP480 | TR/DEV/HO(h24)');
for (const [id, r] of Object.entries(results.arms)) {
  const h24 = r.horizons.h24.frac, h48 = r.horizons.h48.frac, rk = r.horizons.h24.risk1R, st = r.stress_h24, sp = r.splits_h24;
  console.log(`${id.padEnd(23)} | ${r.dir.padEnd(5)} | ${String(r.n).padStart(5)} | $${h24.eq}/${h24.pf}/${h24.avg}/${h24.dd}%/${h24.sr}/${h24.dsr}% | $${h48.eq}/${h48.pf}/${h48.avg}/${h48.sr} | $${rk.eq}/${rk.sr} | $${st.stress2x.eq} | $${st.exTop10Coins.eq} | ${st.exTop5TradesAvg ?? '-'} | ${r.randDir_m480.pVal ?? '-'} | ${sp.TRAIN.avg ?? '-'}/${sp.DEV.avg ?? '-'}/${sp.HOLDOUT_INT.avg ?? '-'}`);
}
