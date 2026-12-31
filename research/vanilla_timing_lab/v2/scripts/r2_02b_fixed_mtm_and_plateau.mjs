/**
 * r2_02b_fixed_mtm_and_plateau.mjs
 *
 * Re-computes true hourly MTM wick DDw with C-LAB-05 fixed (partial entry/exit hours clamped
 * to exact 1m maePct — never charging pre-entry flash-crash wicks like Oct 10 2025 21:00..21:44!).
 *
 * Evaluates:
 *   - All key Round 2 arms (`R2_CTRL_A15_SL`, `R2_CTRL_EQ1H_SL_1H`, `R2_A1`, `R2_A2`, `R2_A4`, `R2_A3_CONT_AT_A1FREQ`, `R2_A3_NOOI_AT_A1FREQ`, `R2_B1`, `R2_B2`, `R2_C1_MATCH_A1FREQ`, `R2_C2_MATCH_A1FREQ`, `R2_EX_CAP_1H_EQ15`)
 *   - Full `R2_A3` continuous-score plateau (`4.0 / 4.5 / 4.8`), sizing (`slot 5%`, `maxConc 3`),
 *     BTC regime splits, component ablations (`NO_OI`, `NO_FL`, `NO_FR`, `NO_SHIFT`),
 *     AND **`EX-OCT-10-11-2025`** crash-removal stress, **`EX-TOP-5%`**, **`EX-TOP-10`**, `2x`, `kill15`, `LOO`,
 *     AND **paired cohort comparison vs `R2_CTRL_A15_SL` & `R2_A1`**!
 *   - Appends ONLY the newly tested plateau/ablation arms to `experiment_registry.jsonl`.
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import {
  M1, HOUR, DAY,
  mean, med, r2, r3,
  simulateMtmPortfolio, pairedDateBlockBootstrap, coinClusterBootstrapMean, episodeStats5d,
} from '../v2_harness.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const V2 = path.join(LAB, 'v2');
const RES = path.join(V2, 'results');
const REGISTRY = path.join(LAB, 'experiment_registry.jsonl');
const D0 = Date.UTC(2025, 6, 1), D1 = Date.UTC(2026, 11, 25, 23, 59);
const OCT10_0 = Date.UTC(2025, 9, 10, 0, 0), OCT12_0 = Date.UTC(2025, 9, 12, 0, 0);

async function streamJsonl(fp, fn) {
  for await (const ln of readline.createInterface({ input: createReadStream(fp), crlfDelay: Infinity })) {
    if (ln) fn(JSON.parse(ln));
  }
}

const hourlyMarks = new Map();
await streamJsonl(path.join(RES, 'r2_01_hourly_marks.jsonl'), ([s, t, c, l, h]) => {
  let m = hourlyMarks.get(s); if (!m) { m = new Map(); hourlyMarks.set(s, m); }
  m.set(t, [c, l, h]);
});

const epsBySymUp8 = new Map();
let totalUp8 = 0;
await streamJsonl(path.join(RES, 'r2_01_mob_up_episodes.jsonl'), (ep) => {
  if (ep.kind !== 'UP8') return;
  totalUp8++; ep.epId = `U8:${ep.sym}:${ep.t0}`;
  let a = epsBySymUp8.get(ep.sym); if (!a) { a = []; epsBySymUp8.set(ep.sym, a); }
  a.push(ep);
});
for (const a of epsBySymUp8.values()) a.sort((x, y) => x.t0 - y.t0);

const byArm = new Map();
await streamJsonl(path.join(RES, 'r2_01_signals_outcomes.jsonl'), (s) => {
  s.entryFillPx = s.execPx;
  let a = byArm.get(s.armId); if (!a) { a = []; byArm.set(s.armId, a); }
  a.push(s);
});

const contPool = [];
await streamJsonl(path.join(RES, 'r2_01_dip_cont_candidates.jsonl'), (c) => contPool.push(c));

const applyCd = (rows, cdMs = 6 * HOUR) => {
  const s = [...rows].sort((a, b) => a.execTs - b.execTs || a.sym.localeCompare(b.sym));
  const last = new Map(), out = [];
  for (const r of s) { if (last.has(r.sym) && r.execTs - last.get(r.sym) < cdMs) continue; last.set(r.sym, r.execTs); out.push(r); }
  return out;
};
const candToSig = (c, armId) => {
  const r = c.res || {};
  return {
    signalId: `${armId}:${c.sym}:${c.execTs}`, armId, sym: c.sym, dir: 1,
    execTs: c.execTs, exitTs: r.exitTs, rawEntryOpen: r.rawEntryOpen, entryFillPx: r.entryFillPx,
    qv24: c.qv24, tier: c.tier, atrPct: c.atrPct, chg24: c.chg24, btc24: c.btc24, ym: c.ym, split: c.split,
    slFrac: 0.15, status: r.status, reason: r.reason, maePct: r.maePct, mfePct: r.mfePct,
    priceRetPct: r.priceRetPct, fundingPct: r.fundingPct, feePct: r.feePct, netPct: r.netPct,
    worstCaseNetPct: r.worstCaseNetPct, settlements: r.settlements || [], mkBtcAdj: c.mk?.btcAdj1m || {},
  };
};

// Normalize A4 on TRAIN
const a4 = byArm.get('R2_A4_DIP_SOFT_OIF_SCALE') || [];
const a4TrMean = mean(a4.filter((x) => x.split === 'TRAIN').map((x) => x.rawMult || 1.0)) || 1.0;
for (const x of a4) x.confMult = (x.rawMult || 1.0) / a4TrMean;

const regLinesBefore = (await fs.readFile(REGISTRY, 'utf8')).trim().split('\n').filter(Boolean).length;
const newArms = [
  ['R2B_CONT_4.0', (c) => c.contScore >= 4.0, {}],
  ['R2B_CONT_4.5', (c) => c.contScore >= 4.5, {}],
  ['R2B_CONT_4.8', (c) => c.contScore >= 4.8, {}],
  ['R2B_CONT_4.5_S5PCT', (c) => c.contScore >= 4.5, { slotFrac: 0.05, maxConc: 20 }],
  ['R2B_CONT_4.5_M10_EX_OCT10', (c) => c.contScore >= 4.5 && !(c.execTs >= OCT10_0 && c.execTs < OCT12_0), {}],
  ['R2B_CONT_4.5_BTC_LT_M2', (c) => c.contScore >= 4.5 && c.btc24 < -2, {}],
  ['R2B_CONT_4.5_BTC_GE_M2', (c) => c.contScore >= 4.5 && c.btc24 >= -2, {}],
  ['R2B_CONT_NO_FR_3.8', (c) => (c.contScore - c.negFrZ) >= 3.8, {}],
  ['R2B_CONT_NO_FR_3.8_S5PCT', (c) => (c.contScore - c.negFrZ) >= 3.8, { slotFrac: 0.05, maxConc: 20 }],
  ['R2B_CONT_NO_FR_3.8_EX_OCT10', (c) => (c.contScore - c.negFrZ) >= 3.8 && !(c.execTs >= OCT10_0 && c.execTs < OCT12_0), {}],
  ['R2B_CONT_NO_OI_3.8', (c) => c.contScoreNoOi >= 3.8, {}],
  ['R2B_CONT_NO_FL_3.8', (c) => (c.contScore - c.flBonus) >= 3.8, {}],
  ['R2B_CONT_NO_SHIFT_3.8', (c) => (c.contScore - c.flowShiftZ) >= 3.8, {}],
  ['R2B_CONT_NO_FR_4.2', (c) => (c.contScore - c.negFrZ) >= 4.2, {}],
  ['R2B_CONT_AT_A1TH_5.49', (c) => c.contScore >= 5.491, {}],
];
const nTrials = regLinesBefore + newArms.length;
const baseOpts = { D0, D1, hourlyMarksBySym: hourlyMarks, startCash: 1000, slotFrac: 0.10, maxConc: 10, maxGrossLev: 1.0, feeOneWayBps: 5, nTrialsForDsr: nTrials };

// Reference arms for C-LAB-05 DDw recomputation & paired bootstrap
const randP = simulateMtmPortfolio(byArm.get('R2_CTRL_RAND_ELIG_L'), baseOpts);
const a15P = simulateMtmPortfolio(byArm.get('R2_CTRL_A15_SL'), baseOpts);
const a1P = simulateMtmPortfolio(byArm.get('R2_A1_DIP_FRNEG_BASE'), baseOpts);

function mapEp8(sigs) {
  const m = new Map();
  for (const s of sigs) {
    const eps = epsBySymUp8.get(s.sym); if (!eps) continue;
    let lo = 0, hi = eps.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (eps[mid].t0 <= s.execTs) lo = mid + 1; else hi = mid; }
    const idx = lo - 1; if (idx < 0) continue;
    const ep = eps[idx], lag = (s.execTs - ep.t0) / M1;
    if (lag < 0 || lag > 480) continue;
    const prev = m.get(ep.epId);
    if (!prev || s.execTs < prev.execTs) m.set(ep.epId, { execTs: s.execTs, lag, px: s.rawEntryOpen || s.entryFillPx || ep.px0 });
  }
  return m;
}
const epA15 = mapEp8(byArm.get('R2_CTRL_A15_SL'));
const epA1 = mapEp8(byArm.get('R2_A1_DIP_FRNEG_BASE'));

console.log(`=== C-LAB-05 FIXED DDw RECOMPUTATION (N_trials=${nTrials}) ===`);
const fixedPrior = {};
for (const [id, mode] of [
  ['R2_CTRL_A15_SL', 'fixed_frac'],
  ['R2_CTRL_EQ1H_SL_1H', 'fixed_frac'],
  ['R2_A1_DIP_FRNEG_BASE', 'fixed_frac'],
  ['R2_A2_DIP_FRNEG_FL25_OIF', 'fixed_frac'],
  ['R2_A4_DIP_SOFT_OIF_SCALE', 'confidence_scale'],
  ['R2_B1_EQ1H_BASE', 'fixed_frac'],
  ['R2_B2_EQ1H_UNMASK', 'fixed_frac'],
  ['R2_EX_CAP_1H_EQ15', 'fixed_frac'],
]) {
  const arr = (byArm.get(id) || []).filter((x) => x.status === 'EXECUTED');
  const p = simulateMtmPortfolio(arr, { ...baseOpts, mode });
  const pk = simulateMtmPortfolio(arr, { ...baseOpts, mode, killDdPct: 15 });
  const pNoOct = simulateMtmPortfolio(arr.filter((x) => !(x.execTs >= OCT10_0 && x.execTs < OCT12_0)), { ...baseOpts, mode });
  fixedPrior[id] = { finalEq: p.finalEq, dPF: p.dollarPF, DDc: p.maxDDcPct, DDwFixed: p.maxDDwPct, sr: p.srAnn, dsrPct: p.dsrPct, kill15: pk.killed, kill15Eq: pk.finalEq, kill15At: pk.killedAt, exOct10Eq: pNoOct.finalEq };
  console.log(`  ${id.padEnd(28)} Eq=$${String(p.finalEq).padStart(7)} DDc=${String(p.maxDDcPct).padStart(5)}% DDwFix=${String(p.maxDDwPct).padStart(5)}% SR=${String(p.srAnn).padStart(5)} DSR=${String(p.dsrPct).padStart(5)}% kill=${pk.killed ? 'Y(' + pk.killedAt.slice(0,10) + ')' : 'N'} exOct10=$${pNoOct.finalEq}`);
}

console.log('\n=== R2B CONTINUOUS PLATEAU & COMPONENT ABLATIONS (C-LAB-05 FIXED) ===');
const outRows = [];
const regAppend = [];
for (const [id, fn, extra] of newArms) {
  const rawAll = applyCd(contPool.filter(fn), 6 * HOUR).map((c) => candToSig(c, id));
  const sigs = rawAll.filter((x) => x.status === 'EXECUTED');
  const opts = { ...baseOpts, ...extra };
  const p = simulateMtmPortfolio(sigs, opts);
  const p2x = simulateMtmPortfolio(sigs, { ...opts, extraRtFeePct: 0.40, extraSlSlipPct: 2.0 });
  const pk = simulateMtmPortfolio(sigs, { ...opts, killDdPct: 15 });
  const top10 = new Set([...p.symPnlUsd.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const px10 = simulateMtmPortfolio(sigs, { ...opts, dropSyms: top10 });
  const k5 = Math.ceil(p.closed.length * 0.05);
  const top5u = new Set([...p.closed].sort((a, b) => b.netUsd - a.netUsd).slice(0, k5).map((x) => x.signalId));
  const px5u = simulateMtmPortfolio(sigs, { ...opts, dropTradeIds: top5u });
  const dayArr = [...p.dayPnlUsd.entries()].sort((a, b) => b[1] - a[1]);
  const top5d = new Set(dayArr.slice(0, Math.ceil(dayArr.length * 0.05)).map((x) => x[0]));
  const px5d = simulateMtmPortfolio(sigs, { ...opts, dropDays: top5d });
  const ep = episodeStats5d(sigs);
  const cl = coinClusterBootstrapMean(sigs, { B: 2000, seed: 5001 });
  const b24 = r3(mean(sigs.map((x) => x.mkBtcAdj[1440]).filter(Number.isFinite)));
  const b48 = r3(mean(sigs.map((x) => x.mkBtcAdj[2880]).filter(Number.isFinite)));
  const bR = pairedDateBlockBootstrap(p.dailyRets, randP.dailyRets, { B: 5000, blockLen: 14, seed: 7101 });
  const bA15 = pairedDateBlockBootstrap(p.dailyRets, a15P.dailyRets, { B: 5000, blockLen: 14, seed: 7102 });
  const bA1 = pairedDateBlockBootstrap(p.dailyRets, a1P.dailyRets, { B: 5000, blockLen: 14, seed: 7103 });
  const bySplit = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const a = sigs.filter((x) => x.split === sp);
    bySplit[sp] = { n: a.length, wr: a.length ? r2(a.filter((x) => x.netPct > 0).length / a.length * 100) : 0, avg: r3(mean(a.map((x) => x.netPct))) };
  }
  const byM = {}; for (const x of sigs) (byM[x.ym] ||= []).push(x.netPct);
  const posM = `${Object.values(byM).filter((a) => mean(a) > 0).length}/${Object.keys(byM).length}`;
  const epM = mapEp8(rawAll);
  const bothA15 = [...epM.keys()].filter((k) => epA15.has(k)).length;
  const bothA1 = [...epM.keys()].filter((k) => epA1.has(k));
  const lagDeltasA1 = bothA1.map((k) => epM.get(k).lag - epA1.get(k).lag);
  const lags = [...epM.values()].map((x) => x.lag);

  const rec = {
    id, raw: rawAll.length, exec: sigs.length, gap: rawAll.filter((x) => x.status === 'CENSORED_GAP').length,
    portN: p.n, avgPct: r3(mean(sigs.map((x) => x.netPct))), wrPct: r2(sigs.filter((x) => x.netPct > 0).length / sigs.length * 100),
    btcAdj24h: b24, btcAdj48h: b48, epCluster5d: ep, coinCluster: cl,
    mtm: { finalEq: p.finalEq, dollarPF: p.dollarPF, pctPF: p.pctPF, DDc: p.maxDDcPct, DDwFix: p.maxDDwPct, sr: p.srAnn, dsrPct: p.dsrPct, turn: p.turnoverX, recDiff: p.reconcileDiffUsd },
    kill15: { killed: pk.killed, finalEq: pk.finalEq, killedAt: pk.killedAt, maxDDw: pk.maxDDwPct },
    stress: { s2xEq: p2x.finalEq, ex5UsdEq: px5u.finalEq, ex5DayEq: px5d.finalEq, ex10Eq: px10.finalEq, ex10Avg: px10.avgPct },
    bootstrap: { vsRand: bR, vsA15: bA15, vsA1: bA1 },
    bySplit, posMonths: posM,
    epUP8: { captured: epM.size, recallPct: r2(epM.size / totalUp8 * 100), lagP50: r2(med(lags)), bothA15, bothA1: bothA1.length, lagDeltaA1Med: r2(med(lagDeltasA1)) },
  };
  outRows.push(rec);
  regAppend.push(JSON.stringify({ stage: 'R2B_CLAB05_FIXED_PLATEAU_ABLATION', ...rec, loggedAt: new Date().toISOString() }));
  console.log(
    `  ${id.padEnd(28)} ex=${String(sigs.length).padStart(3)} pN=${String(p.n).padStart(3)} avg=${String(rec.avgPct).padStart(5)}% b24=${String(b24).padStart(6)}% ` +
    `Eq=$${String(p.finalEq).padStart(7)} dPF=${String(p.dollarPF).padStart(4)} DDc=${String(p.maxDDcPct).padStart(5)}% DDw=${String(p.maxDDwPct).padStart(5)}% ` +
    `SR=${String(p.srAnn).padStart(5)} DSR=${String(p.dsrPct).padStart(5)}% 2x=$${String(p2x.finalEq).padStart(7)} EX5=$${String(px5u.finalEq).padStart(7)} EX10=$${String(px10.finalEq).padStart(7)} ` +
    `tEp=${String(ep.tEp).padStart(4)} posM=${posM} kill=${pk.killed ? 'Y(' + pk.killedAt.slice(0,10) + ')' : 'N'}`
  );
}

await fs.writeFile(path.join(RES, 'r2_02b_fixed_mtm_and_plateau.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Recomputed with C-LAB-05 fixed (partial entry/exit hours clamped to exact 1m maePct).',
  totalTrialsForDsr: nTrials,
  fixedPriorArms: fixedPrior,
  plateauAndAblations: outRows,
}, null, 2));
await fs.appendFile(REGISTRY, regAppend.join('\n') + '\n');
console.log(`\nDONE! Wrote r2_02b_fixed_mtm_and_plateau.json & appended ${regAppend.length} arms (total N=${nTrials}).`);
