/**
 * 06_wave2_pareto_stress.mjs — Portfolio-Level Pareto Frontier, Matched-Risk, Matched-Frequency,
 * 2x Friction Stress, EX-TOP-10-COINS Re-Sim, EX-TOP-5% Trades/Days, Symbol Concentration,
 * Walk-Forward Monthly/Tier Splits, DSR & Paired Block Bootstrap on `05_wave2_events.jsonl`.
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const RESULTS = path.join(LAB, 'results');
const IN_FILE = process.argv[2] || path.join(RESULTS, '05_wave2_events.jsonl');
const OUT_FILE = process.argv[3] || path.join(RESULTS, '06_wave2_stress.json');

const DAY = 86_400_000;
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
let seed = 6062026;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function blockBoot(a, b, B = 5000, blockLen = 14) {
  const n = Math.min(a.length, b.length);
  const nBlk = Math.ceil(n / blockLen);
  let wEq = 0, wSr = 0;
  for (let i = 0; i < B; i++) {
    let sa = 0, sa2 = 0, sb = 0, sb2 = 0, la = 0, lb = 0, cnt = 0;
    for (let blk = 0; blk < nBlk; blk++) {
      const st = Math.floor(rnd() * Math.max(1, n - blockLen + 1));
      for (let j = 0; j < blockLen && cnt < n; j++, cnt++) {
        const ra = a[st + j], rb = b[st + j];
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
function tradeCi(rs, B = 2000) {
  if (rs.length < 3) return { lo: null, hi: null };
  const ms = [];
  for (let i = 0; i < B; i++) { let s = 0; for (let j = 0; j < rs.length; j++) s += rs[Math.floor(rnd() * rs.length)]; ms.push(s / rs.length); }
  ms.sort((a, b) => a - b);
  return { lo: r3(ms[Math.floor(B * 0.025)]), hi: r3(ms[Math.floor(B * 0.975)]) };
}

function simPort(evs, valKey, exKey, rKey, {
  mode = 'fixed_frac', slotFrac = 0.10, riskFrac = 0.01, maxConc = 10, maxLev = 1.0,
  slFracConst = 0.15, extraRt = 0, extraSlSlip = 0, dropSyms = null, missProb = 0, seedVal = null,
} = {}) {
  const lr = seedVal !== null ? (() => { let s = seedVal; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })() : rnd;
  const sorted = [...evs].filter((e) => e[valKey] != null && e[exKey] != null && (!dropSyms || !dropSyms.has(e.sym)))
    .sort((a, b) => a.execTs - b.execTs || b.qv24 - a.qv24);
  let eq = 1000;
  const active = [], executed = [];
  const dailyEq = new Float64Array(N_DAYS).fill(1000);
  const symPnl = new Map();
  let turnover = 0;
  for (const e of sorted) {
    if (missProb > 0 && lr() < missProb) continue;
    active.sort((a, b) => a.exitTs - b.exitTs);
    while (active.length && active[0].exitTs <= e.execTs) {
      const d = active.shift(); eq += d.pnlUsd;
      const di = clamp(Math.floor((d.exitTs - D0) / DAY), 0, N_DAYS - 1);
      for (let x = di; x < N_DAYS; x++) dailyEq[x] = eq;
    }
    if (active.length >= maxConc || active.some((x) => x.sym === e.sym)) continue;
    const used = active.reduce((s, x) => s + x.notional, 0);
    const avail = Math.max(0, eq * maxLev - used);
    const notional = mode === 'matched_risk' ? Math.min(avail, (eq * riskFrac) / slFracConst) : Math.min(avail, eq * slotFrac);
    if (notional < 10) continue;
    let np = e[valKey] - extraRt;
    if (e[rKey] === 'SL') np -= extraSlSlip;
    const pnlUsd = notional * (np / 100);
    active.push({ sym: e.sym, exitTs: e[exKey], pnlUsd, notional });
    executed.push({ ...e, np, pnlUsd });
    turnover += notional * 2;
    symPnl.set(e.sym, (symPnl.get(e.sym) || 0) + pnlUsd);
  }
  while (active.length) {
    const d = active.shift(); eq += d.pnlUsd;
    const di = clamp(Math.floor((d.exitTs - D0) / DAY), 0, N_DAYS - 1);
    for (let x = di; x < N_DAYS; x++) dailyEq[x] = eq;
  }
  const rs = executed.map((x) => x.np);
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
  const sr = std(dRets) > 0 ? (mean(dRets) / std(dRets)) * Math.sqrt(365) : 0;
  const top10 = [...symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s, p]) => ({ s, p: r2(p) }));
  return {
    n: executed.length, eq: r2(eq), wr: executed.length ? r2((wins.length / executed.length) * 100) : 0,
    pf: r2(gl > 0 ? gw / gl : 99), avg: r3(mean(rs)), med: r3(med(rs)), dd: r2(maxDD), sr: r2(sr),
    p5: r2(pct(rs, 0.05)), worst: rs.length ? r2(Math.min(...rs)) : null, turnX: r2(turnover / 1000),
    top10, dRets, executed,
  };
}

function exTop5(exec) {
  if (exec.length < 20) return { exTop5TradesAvg: null, exTop5DaysSum: null };
  const s = exec.map((x) => x.np).sort((a, b) => a - b);
  const k = Math.max(1, Math.floor(s.length * 0.05));
  const byD = new Map(); for (const x of exec) { const dk = Math.floor(x.execTs / DAY); byD.set(dk, (byD.get(dk) || 0) + x.np); }
  const ds = [...byD.values()].sort((a, b) => a - b);
  const kd = Math.max(1, Math.floor(ds.length * 0.05));
  return { exTop5TradesAvg: r3(mean(s.slice(0, s.length - k))), exTop5DaysSum: r2(ds.slice(0, ds.length - kd).reduce((a, b) => a + b, 0)) };
}

// Stream JSONL
const byArm = new Map();
const rl = readline.createInterface({ input: createReadStream(IN_FILE), crlfDelay: Infinity });
for await (const line of rl) {
  if (!line.trim()) continue;
  const o = JSON.parse(line);
  if (!byArm.has(o.arm)) byArm.set(o.arm, []);
  byArm.get(o.arm).push(o);
}
const regLines = (await fs.readFile(path.join(LAB, 'experiment_registry.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
const nTrials = Math.max(65, regLines.length);

const ctrlL = byArm.get('W2_CTRL_RAND_L') || [];
const ctrlS = byArm.get('W2_CTRL_RAND_S') || [];
const baseRandL = simPort(ctrlL, 'w48_15', 'w48_15Ex', 'w48_15R');
const baseRandS = simPort(ctrlS, 'w48_15', 'w48_15Ex', 'w48_15R');
const eq1hSL = byArm.get('W2_EQ1H_SL_1H') || [];
const baseEq1hSL = simPort(eq1hSL, 'w48_15', 'w48_15Ex', 'w48_15R');

const out = { generatedAt: new Date().toISOString(), nTrialsForDsr: nTrials, arms: {} };
for (const [id, evs] of byArm.entries()) {
  const isL = evs[0].dir > 0;
  const p24 = simPort(evs, 'w24', 'w24Ex', 'w24R', { slFracConst: 0.12 });
  const p48_15 = simPort(evs, 'w48_15', 'w48_15Ex', 'w48_15R', { slFracConst: 0.15 });
  const p48_20 = simPort(evs, 'w48_20', 'w48_20Ex', 'w48_20R', { slFracConst: 0.20 });
  const p48_tp = simPort(evs, 'w48_tp', 'w48_tpEx', 'w48_tpR', { slFracConst: 0.15 });
  const p48_risk = simPort(evs, 'w48_15', 'w48_15Ex', 'w48_15R', { mode: 'matched_risk', riskFrac: 0.015, slFracConst: 0.15 });
  const top10Set = new Set(p48_15.top10.map((x) => x.s));
  const ex10 = simPort(evs, 'w48_15', 'w48_15Ex', 'w48_15R', { dropSyms: top10Set });
  const s2x = simPort(evs, 'w48_15', 'w48_15Ex', 'w48_15R', { extraRt: 0.40, extraSlSlip: 2.0 });
  const p012 = simPort(evs, 'w48_15', 'w48_15Ex', 'w48_15R', { extraRt: -0.28, extraSlSlip: -2.0 });
  const miss = []; for (let k = 1; k <= 20; k++) miss.push(simPort(evs, 'w48_15', 'w48_15Ex', 'w48_15R', { missProb: 0.20, seedVal: k * 79 + 7 }).eq);
  const bySplit = Object.fromEntries(['TRAIN', 'DEV', 'HOLDOUT_INT'].map((sp) => {
    const sub = evs.filter((x) => x.split === sp);
    const rs = sub.map((x) => x.w48_15);
    const gw = rs.filter((x) => x > 0).reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((x) => x <= 0).reduce((a, b) => a + b, 0));
    return [sp, { n: sub.length, wr: sub.length ? r2((rs.filter((x) => x > 0).length / sub.length) * 100) : 0, pf: r2(gl > 0 ? gw / gl : 99), avg: r3(mean(rs)) }];
  }));
  const byTier = Object.fromEntries(['LOW_5_20M', 'MID_20_100M', 'HIGH_100M+'].map((tr) => {
    const sub = evs.filter((x) => x.tier === tr);
    return [tr, { n: sub.length, avg: sub.length ? r3(mean(sub.map((x) => x.w48_15))) : null }];
  }));
  const months = [...new Set(evs.map((x) => x.ym))].sort();
  const posMonths = months.filter((m) => mean(evs.filter((x) => x.ym === m).map((x) => x.w48_15)) > 0).length;
  out.arms[id] = {
    dir: isL ? 'LONG' : 'SHORT', n: evs.length, syms: new Set(evs.map((x) => x.sym)).size,
    ci95_48sl15: tradeCi(evs.map((x) => x.w48_15), 1500),
    w24: { eq: p24.eq, wr: p24.wr, pf: p24.pf, avg: p24.avg, dd: p24.dd, sr: p24.sr },
    w48_15: { n: p48_15.n, eq: p48_15.eq, wr: p48_15.wr, pf: p48_15.pf, avg: p48_15.avg, med: p48_15.med, dd: p48_15.dd, sr: p48_15.sr, dsr: dsr(p48_15.dRets, nTrials), p5: p48_15.p5, worst: p48_15.worst, turnX: p48_15.turnX, ...exTop5(p48_15.executed) },
    w48_20: { eq: p48_20.eq, wr: p48_20.wr, pf: p48_20.pf, avg: p48_20.avg, dd: p48_20.dd, sr: p48_20.sr },
    w48_tp25: { eq: p48_tp.eq, wr: p48_tp.wr, pf: p48_tp.pf, avg: p48_tp.avg, dd: p48_tp.dd, sr: p48_tp.sr },
    matchedRisk15: { eq: p48_risk.eq, dd: p48_risk.dd, sr: p48_risk.sr },
    stress: { parity012: { eq: p012.eq, pf: p012.pf, avg: p012.avg, sr: p012.sr }, stress2x: { eq: s2x.eq, pf: s2x.pf, avg: s2x.avg, sr: s2x.sr }, exTop10: { eq: ex10.eq, pf: ex10.pf, avg: ex10.avg, sr: ex10.sr }, miss20MedEq: r2(med(miss)) },
    bootVsRand: blockBoot(p48_15.dRets, isL ? baseRandL.dRets : baseRandS.dRets, 3000, 14),
    bootVsEq1hSL: isL && id !== 'W2_EQ1H_SL_1H' ? blockBoot(p48_15.dRets, baseEq1hSL.dRets, 3000, 14) : null,
    bySplit, byTier, posMonths: `${posMonths}/${months.length}`,
  };
}

await fs.writeFile(OUT_FILE, JSON.stringify(out, null, 2));
console.log(`=== 06 WAVE 2 PORTFOLIO STRESS & BOOTSTRAP (DSR N=${nTrials}) ===`);
console.log('ID                     | DIR   |    n | w48_15 Eq/WR/PF/Avg/DD/SR/DSR | 2xStr | EX10 | EX5%T | P>Rand(SR) | Mo+ | TR/DEV/HO(48_15)');
for (const [id, r] of Object.entries(out.arms)) {
  const w = r.w48_15, sp = r.bySplit;
  console.log(`${id.padEnd(22)} | ${r.dir.padEnd(5)} | ${String(w.n).padStart(4)} | $${w.eq}/${w.wr}%/${w.pf}/${w.avg}/${w.dd}%/${w.sr}/${w.dsr}% | $${r.stress.stress2x.eq} | $${r.stress.exTop10.eq} | ${w.exTop5TradesAvg ?? '-'} | ${r.bootVsRand.pSr}% | ${r.posMonths} | ${sp.TRAIN.avg}/${sp.DEV.avg}/${sp.HOLDOUT_INT.avg}`);
}
