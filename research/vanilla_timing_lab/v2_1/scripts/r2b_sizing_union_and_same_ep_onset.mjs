/**
 * r2b_sizing_union_and_same_ep_onset.mjs — Round 2B STRONG_LONG Allocation, Union, Concentration & Same-Episode Onset
 *
 * Strictly uses immutable `r2_01_*` outputs + C-LAB-05-fixed `v2_harness.mjs`.
 * Evaluates:
 *   1) Fixed predeclared small risk scales (`2%`, `3%`, `5%` slot / `20` max conc, `1.0x` max gross)
 *      on IDENTICAL events (NO threshold changes to force 15% kill pass!).
 *   2) Complementary union with frozen Vanilla (`R2_CTRL_A15_SL` and `R2_CTRL_EQ1H_SL_1H`)
 *      under a SINGLE `$1,000` budget (equal gross & equal risk vs solo base).
 *   3) Broad-flush concentration & regime robustness (`NO_FR_3.8` & `5.49` & `A1` & `A2`).
 *   4) Honest SAME-EPISODE earlier onset audit across ALL Round 2 arms vs Vanilla `CTRL_A15_SL` & `EQ1H_SL_1H`.
 *
 * Appends all newly evaluated allocation/union arms to `experiment_registry.jsonl`.
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import {
  M1, HOUR, DAY,
  mean, med, r2, r3,
  simulateMtmPortfolio, pairedDateBlockBootstrap, episodeStats5d,
} from '../../v2/v2_harness.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const V2_RES = path.join(LAB, 'v2/results');
const OUT_DIR = path.join(LAB, 'v2_1/results');
const REGISTRY = path.join(LAB, 'experiment_registry.jsonl');
const D0 = Date.UTC(2025, 6, 1), D1 = Date.UTC(2026, 11, 25, 23, 59);
await fs.mkdir(OUT_DIR, { recursive: true });

async function streamJsonl(fp, fn) {
  for await (const ln of readline.createInterface({ input: createReadStream(fp), crlfDelay: Infinity })) {
    if (ln) fn(JSON.parse(ln));
  }
}

const hourlyMarks = new Map();
await streamJsonl(path.join(V2_RES, 'r2_01_hourly_marks.jsonl'), ([s, t, c, l, h]) => {
  let m = hourlyMarks.get(s); if (!m) { m = new Map(); hourlyMarks.set(s, m); }
  m.set(t, [c, l, h]);
});

const epsBySymUp8 = new Map();
let totalUp8 = 0;
await streamJsonl(path.join(V2_RES, 'r2_01_mob_up_episodes.jsonl'), (ep) => {
  if (ep.kind !== 'UP8') return;
  totalUp8++; ep.epId = `U8:${ep.sym}:${ep.t0}`;
  let a = epsBySymUp8.get(ep.sym); if (!a) { a = []; epsBySymUp8.set(ep.sym, a); }
  a.push(ep);
});
for (const a of epsBySymUp8.values()) a.sort((x, y) => x.t0 - y.t0);

const byArm = new Map();
await streamJsonl(path.join(V2_RES, 'r2_01_signals_outcomes.jsonl'), (s) => {
  s.entryFillPx = s.execPx;
  let a = byArm.get(s.armId); if (!a) { a = []; byArm.set(s.armId, a); }
  a.push(s);
});

const contPool = [];
await streamJsonl(path.join(V2_RES, 'r2_01_dip_cont_candidates.jsonl'), (c) => contPool.push(c));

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
    qv24: c.qv24, tier: c.tier, atrPct: c.atrPct, chg24: c.chg24, btc24: c.btc24, flPct: c.flPct,
    frBps: c.frBps, oiChg4: c.oiChg4, ym: c.ym, split: c.split,
    slFrac: 0.15, status: r.status, reason: r.reason, maePct: r.maePct, mfePct: r.mfePct,
    priceRetPct: r.priceRetPct, fundingPct: r.fundingPct, feePct: r.feePct, netPct: r.netPct,
    settlements: r.settlements || [], mkBtcAdj: c.mk?.btcAdj1m || {},
  };
};

const sigCtrlA15 = (byArm.get('R2_CTRL_A15_SL') || []).filter((x) => x.status === 'EXECUTED');
const sigCtrl1h = (byArm.get('R2_CTRL_EQ1H_SL_1H') || []).filter((x) => x.status === 'EXECUTED');
const sigA1 = (byArm.get('R2_A1_DIP_FRNEG_BASE') || []).filter((x) => x.status === 'EXECUTED');
const sigA2 = (byArm.get('R2_A2_DIP_FRNEG_FL25_OIF') || []).filter((x) => x.status === 'EXECUTED');
const sigNoFr38 = applyCd(contPool.filter((c) => (c.contScore - c.negFrZ) >= 3.8 && c.res?.status === 'EXECUTED')).map((c) => candToSig(c, 'NOFR_38'));
const sigCont45 = applyCd(contPool.filter((c) => c.contScore >= 4.5 && c.res?.status === 'EXECUTED')).map((c) => candToSig(c, 'CONT_45'));
const sigCont549 = applyCd(contPool.filter((c) => c.contScore >= 5.491 && c.res?.status === 'EXECUTED')).map((c) => candToSig(c, 'CONT_549'));

const regBefore = (await fs.readFile(REGISTRY, 'utf8')).trim().split('\n').filter(Boolean).length;
const nTrials = regBefore + 18;
const base = { D0, D1, hourlyMarksBySym: hourlyMarks, startCash: 1000, maxConc: 20, maxGrossLev: 1.0, feeOneWayBps: 5, nTrialsForDsr: nTrials };

const runSim = (sigs, slotFrac, extra = {}) => {
  const opts = { ...base, slotFrac, ...extra };
  const p = simulateMtmPortfolio(sigs, opts);
  const pk = simulateMtmPortfolio(sigs, { ...opts, killDdPct: 15 });
  const p2x = simulateMtmPortfolio(sigs, { ...opts, extraRtFeePct: 0.40, extraSlSlipPct: 2.0 });
  const top10 = new Set([...p.symPnlUsd.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const px10 = simulateMtmPortfolio(sigs, { ...opts, dropSyms: top10 });
  const k5 = Math.ceil(p.closed.length * 0.05);
  const top5u = new Set([...p.closed].sort((a, b) => b.netUsd - a.netUsd).slice(0, k5).map((x) => x.signalId));
  const px5 = simulateMtmPortfolio(sigs, { ...opts, dropTradeIds: top5u });
  return {
    n: p.n, finalEq: p.finalEq, returnPct: p.returnPct, dPF: p.dollarPF, pPF: p.pctPF,
    DDc: p.maxDDcPct, DDw: p.maxDDwPct, sr: p.srAnn, dsrPct: p.dsrPct, turn: p.turnoverX,
    s2xEq: p2x.finalEq, ex5Eq: px5.finalEq, ex10Eq: px10.finalEq,
    kill15: { killed: pk.killed, finalEq: pk.finalEq, killedAt: pk.killedAt, maxDDw: pk.maxDDwPct },
    dailyRets: p.dailyRets, dayPnlUsd: p.dayPnlUsd,
  };
};

// 1) Fixed predeclared small risk scales (2%, 3%, 5% slot, maxConc=20, 1.0x max gross)
console.log('=== 1) RISK-SCALE GRID (IDENTICAL EVENTS, NO THRESHOLD CHANGES, N_trials=' + nTrials + ') ===');
const scaleRows = [];
const regAdd = [];
for (const [label, sigs] of [
  ['NOFR_38', sigNoFr38],
  ['CONT_45', sigCont45],
  ['CONT_549', sigCont549],
  ['A1_BASE', sigA1],
  ['A2_FL25_OIF', sigA2],
  ['CTRL_A15_SL', sigCtrlA15],
  ['CTRL_EQ1H_SL_1H', sigCtrl1h],
]) {
  for (const sf of [0.02, 0.03, 0.05]) {
    const r = runSim(sigs, sf);
    const { dailyRets, dayPnlUsd, ...clean } = r;
    scaleRows.push({ label, slotPct: sf * 100, ...clean });
    console.log(
      `  ${(label + '__S' + (sf * 100)).padEnd(24)} n=${String(r.n).padStart(3)} Eq=$${String(r.finalEq).padStart(7)} dPF=${String(r.dPF).padStart(4)} ` +
      `DDc=${String(r.DDc).padStart(5)}% DDw=${String(r.DDw).padStart(5)}% SR=${String(r.sr).padStart(5)} DSR=${String(r.dsrPct).padStart(5)}% ` +
      `2x=$${String(r.s2xEq).padStart(7)} EX10=$${String(r.ex10Eq).padStart(7)} kill15=${r.kill15.killed ? 'Y($' + r.kill15.finalEq + ',' + r.kill15.killedAt.slice(0, 10) + ')' : 'N($' + r.kill15.finalEq + ')'}`
    );
  }
}

// 2) Single-$1k Complementary Union with Frozen Vanilla (equal gross & equal risk!)
console.log('\n=== 2) COMPLEMENTARY UNION (SINGLE $1,000 BUDGET, MAX 1.0x GROSS, SLOT 5% & 3%) ===');
const mergeSigs = (a, b) => [...a, ...b].sort((x, y) => x.execTs - y.execTs || x.sym.localeCompare(y.sym));
const refA15_S5 = runSim(sigCtrlA15, 0.05);
const ref1h_S5 = runSim(sigCtrl1h, 0.05);
const unionRows = [];
for (const [id, sigs, sf, refP, refName] of [
  ['SOLO_CTRL_A15__S5', sigCtrlA15, 0.05, refA15_S5, 'CTRL_A15'],
  ['SOLO_CTRL_1H__S5', sigCtrl1h, 0.05, ref1h_S5, 'CTRL_1H'],
  ['UNION_A15+NOFR38__S5', mergeSigs(sigCtrlA15, sigNoFr38), 0.05, refA15_S5, 'CTRL_A15'],
  ['UNION_A15+NOFR38__S3', mergeSigs(sigCtrlA15, sigNoFr38), 0.03, refA15_S5, 'CTRL_A15'],
  ['UNION_A15+CONT549__S5', mergeSigs(sigCtrlA15, sigCont549), 0.05, refA15_S5, 'CTRL_A15'],
  ['UNION_1H+NOFR38__S5', mergeSigs(sigCtrl1h, sigNoFr38), 0.05, ref1h_S5, 'CTRL_1H'],
  ['UNION_1H+NOFR38__S3', mergeSigs(sigCtrl1h, sigNoFr38), 0.03, ref1h_S5, 'CTRL_1H'],
  ['UNION_1H+CONT549__S5', mergeSigs(sigCtrl1h, sigCont549), 0.05, ref1h_S5, 'CTRL_1H'],
  ['UNION_1H+A2__S5', mergeSigs(sigCtrl1h, sigA2), 0.05, ref1h_S5, 'CTRL_1H'],
  ['UNION_A15+A2__S5', mergeSigs(sigCtrlA15, sigA2), 0.05, refA15_S5, 'CTRL_A15'],
]) {
  const r = runSim(sigs, sf);
  const boot = pairedDateBlockBootstrap(r.dailyRets, refP.dailyRets, { B: 5000, blockLen: 14, seed: 9201 });
  const { dailyRets, dayPnlUsd, ...clean } = r;
  unionRows.push({ id, slotPct: sf * 100, vs: refName, bootVsRef: boot, ...clean });
  regAdd.push(JSON.stringify({ stage: 'R2B_UNION_AND_RISK_SCALE', id, ...clean, bootVsRef: boot, loggedAt: new Date().toISOString() }));
  console.log(
    `  ${id.padEnd(24)} n=${String(r.n).padStart(3)} Eq=$${String(r.finalEq).padStart(7)} dPF=${String(r.dPF).padStart(4)} ` +
    `DDc=${String(r.DDc).padStart(5)}% DDw=${String(r.DDw).padStart(5)}% SR=${String(r.sr).padStart(5)} DSR=${String(r.dsrPct).padStart(5)}% ` +
    `EX10=$${String(r.ex10Eq).padStart(7)} kill15=${r.kill15.killed ? 'Y(' + r.kill15.killedAt.slice(0, 10) + ')' : 'N'} P>ref=${boot.pEqPct}%`
  );
}

// 3) Broad-Flush Concentration & Regime Robustness (NOFR_38 & CONT_549!)
console.log('\n=== 3) BROAD-FLUSH CONCENTRATION & REGIME ROBUSTNESS ===');
const concReport = {};
for (const [id, sigs] of [['NOFR_38', sigNoFr38], ['CONT_549', sigCont549], ['A1_BASE', sigA1], ['A2_FL25_OIF', sigA2]]) {
  const p = runSim(sigs, 0.05);
  const byDay = new Map();
  for (const x of sigs) { const dk = new Date(x.execTs).toISOString().slice(0, 10); (byDay.has(dk) ? byDay.get(dk) : byDay.set(dk, []).get(dk)).push(x); }
  const dayCntSorted = [...byDay.entries()].sort((a, b) => b[1].length - a[1].length);
  const dayPnlSorted = [...p.dayPnlUsd.entries()].sort((a, b) => b[1] - a[1]);
  const totPnl = dayPnlSorted.reduce((s, x) => s + x[1], 0);
  const dropDaysSet = (n) => new Set(dayPnlSorted.slice(0, n).map((x) => x[0]));
  const drop1 = runSim(sigs, 0.05, { dropDays: dropDaysSet(1) });
  const drop3 = runSim(sigs, 0.05, { dropDays: dropDaysSet(3) });
  const drop5 = runSim(sigs, 0.05, { dropDays: dropDaysSet(5) });
  const dropOct10 = runSim(sigs.filter((x) => !(x.execTs >= Date.UTC(2025, 9, 10) && x.execTs < Date.UTC(2025, 9, 12))), 0.05);
  const dropJan19 = runSim(sigs.filter((x) => !(x.execTs >= Date.UTC(2026, 0, 19) && x.execTs < Date.UTC(2026, 0, 20))), 0.05);
  const btcBins = { 'LT_-5': [], '-5_-2': [], '-2_+2': [], 'GT_+2': [] };
  const flBins = { 'LT_15': [], '15_25': [], '25_50': [], 'GE_50': [] };
  for (const x of sigs) {
    if (x.btc24 < -5) btcBins['LT_-5'].push(x.netPct);
    else if (x.btc24 < -2) btcBins['-5_-2'].push(x.netPct);
    else if (x.btc24 <= 2) btcBins['-2_+2'].push(x.netPct);
    else btcBins['GT_+2'].push(x.netPct);
    if (x.flPct < 15) flBins['LT_15'].push(x.netPct);
    else if (x.flPct < 25) flBins['15_25'].push(x.netPct);
    else if (x.flPct < 50) flBins['25_50'].push(x.netPct);
    else flBins['GE_50'].push(x.netPct);
  }
  const fmtBins = (o) => Object.fromEntries(Object.entries(o).map(([k, a]) => [k, { n: a.length, avg: a.length ? r3(mean(a)) : null }]));
  concReport[id] = {
    activeDays: byDay.size,
    top5BusyDays: dayCntSorted.slice(0, 5).map(([d, a]) => ({ day: d, n: a.length, avg: r2(mean(a.map((z) => z.netPct))) })),
    top1DaySharePct: totPnl > 0 ? r2(dayPnlSorted[0][1] / totPnl * 100) : null,
    top3DaysSharePct: totPnl > 0 ? r2(dayPnlSorted.slice(0, 3).reduce((s, x) => s + x[1], 0) / totPnl * 100) : null,
    dropTop1DayEq: drop1.finalEq, dropTop3DaysEq: drop3.finalEq, dropTop5DaysEq: drop5.finalEq,
    exOct10_11Eq: dropOct10.finalEq, exJan19Eq: dropJan19.finalEq,
    btcBins: fmtBins(btcBins), flBins: fmtBins(flBins),
    ep5d: episodeStats5d(sigs),
  };
  console.log(`\n  [${id}] activeDays=${byDay.size} top1DayShare=${concReport[id].top1DaySharePct}% top3DaysShare=${concReport[id].top3DaysSharePct}%`);
  console.log(`    exTop1D=$${drop1.finalEq} exTop3D=$${drop3.finalEq} exTop5D=$${drop5.finalEq} exOct10=$${dropOct10.finalEq} exJan19=$${dropJan19.finalEq}`);
  console.log(`    BTC bins:`, JSON.stringify(concReport[id].btcBins));
  console.log(`    FL% bins:`, JSON.stringify(concReport[id].flBins));
  console.log(`    Busiest:`, JSON.stringify(concReport[id].top5BusyDays));
}

// 4) SAME-EPISODE Earlier Onset Audit across ALL 22 direct arms + NOFR_38 vs Vanilla CTRL_A15_SL & CTRL_EQ1H_SL_1H!
console.log('\n=== 4) SAME-EPISODE EARLIER ONSET AUDIT (vs Vanilla UP8 Cohorts!) ===');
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
const epA15 = mapEp8(byArm.get('R2_CTRL_A15_SL') || []);
const ep1h = mapEp8(byArm.get('R2_CTRL_EQ1H_SL_1H') || []);
const onsetRows = [];
for (const [armId, sigs] of [...byArm.entries(), ['NOFR_38', sigNoFr38], ['CONT_45', sigCont45], ['CONT_549', sigCont549]]) {
  if (armId.startsWith('R2_CTRL_A15') || armId === 'R2_CTRL_EQ1H_SL_1H') continue;
  const em = mapEp8(sigs);
  const check = (refMap) => {
    const both = [...em.keys()].filter((k) => refMap.has(k));
    const dl = both.map((k) => em.get(k).lag - refMap.get(k).lag);
    const px = both.map((k) => ((refMap.get(k).px - em.get(k).px) / refMap.get(k).px) * 100);
    return { both: both.length, totalRef: refMap.size, lagMed: r2(med(dl)), pxAdvMed: r2(med(px)), pctEarlier: both.length ? r2(dl.filter((v) => v < 0).length / both.length * 100) : null };
  };
  const cA15 = check(epA15), c1h = check(ep1h);
  const ex = sigs.filter((x) => x.status === 'EXECUTED');
  const avgPct = ex.length ? r3(mean(ex.map((x) => x.netPct))) : null;
  if (cA15.both > 0 || c1h.both > 0) {
    onsetRows.push({ armId, emitted: sigs.length, avgPct, vsA15: cA15, vs1h: c1h });
    console.log(`  ${armId.padEnd(26)} n=${String(sigs.length).padStart(5)} avg=${String(avgPct).padStart(6)}% | vsA15(${epA15.size}): both=${String(cA15.both).padStart(2)} lagD=${String(cA15.lagMed).padStart(6)}m pxA=${String(cA15.pxAdvMed).padStart(6)}% | vs1h(${ep1h.size}): both=${String(c1h.both).padStart(2)} lagD=${String(c1h.lagMed).padStart(6)}m pxA=${String(c1h.pxAdvMed).padStart(6)}%`);
  }
}

await fs.writeFile(path.join(OUT_DIR, 'r2b_sizing_union_and_same_ep_onset.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  totalTrialsForDsr: nTrials,
  riskScaleGrid: scaleRows,
  unionResults: unionRows,
  concentrationAndRegime: concReport,
  sameEpisodeOnsetAudit: { ctrlA15Up8Episodes: epA15.size, ctrl1hUp8Episodes: ep1h.size, totalUp8Episodes: totalUp8, overlaps: onsetRows },
}, null, 2));
await fs.appendFile(REGISTRY, regAdd.join('\n') + '\n');
console.log(`\nDONE! Wrote v2_1/results/r2b_sizing_union_and_same_ep_onset.json & appended ${regAdd.length} union rows.`);
