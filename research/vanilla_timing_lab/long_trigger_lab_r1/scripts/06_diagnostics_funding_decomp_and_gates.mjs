/**
 * 06_diagnostics_funding_decomp_and_gates.mjs
 *
 * Strictly read-only diagnostic decomposition of ALREADY-RECORDED 18m_events.jsonl.gz:
 *   1) Decomposes price vs funding vs fee PnL across ALL preregistered arms.
 *   2) Separates universe-cutoff removal (LIVE_TOP18 vs FULL_ELIG) from formula change.
 *   3) Breaks down ALPHA_LOW_MID ($5M-$50M) vs HIGH_LIQ (>=$50M) and HIGH_VOL vs CALM.
 *   4) Tests funding-regime gradient (fr<=-10bp | (-10,0) | >=0) across families A/B/C/D
 *      to separate genuine directional price alpha from negative-funding carry harvesting!
 *   5) Evaluates POST-HOC DIAGNOSTIC slices DIAG_A3_FRNEG / DIAG_A4_FRNEG / DIAG_D3_FRNEG
 *      with FULL torture tests (2x stress, EX-TOP-10, EX-TOP-5%, TRAIN/DEV/HO, permanent 15% kill)
 *      — explicitly tagged POST-HOC DIAGNOSTIC (NOT preregistered, NOT promoted!).
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import {
  DAY, mean, r2, r3, dsrPct, clusteredTStat, simulateFixedQtyPortfolio,
} from './lib_long_lab.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r1');
const OUT = path.join(LAB, 'results');
const REGISTRY = path.join(LAB, 'trial_registry.jsonl');
const D0 = Date.UTC(2025, 6, 1);
const N_DAYS = 543;

const TARGET_ARMS = new Set([
  'V0_NATIVE_TOP18', 'V0_NATIVE_UNMASK', 'V0_EQ1H_15M', 'BASE_SIMPLE_MOM',
  'A1_UNMASK_SQZ', 'A3_SMOOTH_15M', 'A4_SMOOTH_EQ1H',
  'B1_RS_ACCEL_COIL', 'B3_COIL_SCORE',
  'C1_ABSORB_DEMAND', 'C2_CROWD_FUND_OI', 'C3_FLOW_CROWD_SCORE',
  'D1_TREND_PB_RECLAIM', 'D2_FAILED_BD_RECLAIM', 'D3_PULLBACK_SCORE',
]);

const byArm = {};
await new Promise((resolve, reject) => {
  const rs = createReadStream(path.join(OUT, '18m_events.jsonl.gz'));
  const gz = zlib.createGunzip();
  const rl = readline.createInterface({ input: gz, crlfDelay: Infinity });
  gz.on('error', reject); rs.on('error', reject);
  rl.on('line', (ln) => {
    if (!ln) return;
    const o = JSON.parse(ln);
    if (TARGET_ARMS.has(o.arm)) (byArm[o.arm] ||= []).push(o);
  });
  rl.on('close', resolve);
  rs.pipe(gz);
});

const filledOf = (arr) => (arr || []).filter((e) => e.t48 && !e.t48.censored);
const avg = (arr, fn) => {
  const xs = arr.map(fn).filter((v) => v != null && Number.isFinite(v));
  return xs.length ? r3(mean(xs)) : null;
};

// 1. Funding-bucket decomposition + price-only alpha check
const fundingDecomp = {};
for (const arm of ['A3_SMOOTH_15M', 'A4_SMOOTH_EQ1H', 'B1_RS_ACCEL_COIL', 'B3_COIL_SCORE', 'C1_ABSORB_DEMAND', 'C2_CROWD_FUND_OI', 'D1_TREND_PB_RECLAIM', 'D3_PULLBACK_SCORE', 'BASE_SIMPLE_MOM']) {
  const f = filledOf(byArm[arm]);
  const buckets = {
    deepNeg_le_m10bp: f.filter((e) => e.fund8hEqBps != null && e.fund8hEqBps <= -10),
    mildNeg_m10_to_0: f.filter((e) => e.fund8hEqBps != null && e.fund8hEqBps > -10 && e.fund8hEqBps < 0),
    nonNeg_ge_0: f.filter((e) => e.fund8hEqBps != null && e.fund8hEqBps >= 0),
  };
  fundingDecomp[arm] = {};
  for (const [bk, arr] of Object.entries(buckets)) {
    fundingDecomp[arm][bk] = {
      n: arr.length,
      price48: avg(arr, (e) => e.t48.pricePnlPct),
      fund48: avg(arr, (e) => e.t48.fundPnlPct),
      net48: avg(arr, (e) => e.t48.netPnlPct),
      opp12Pct: arr.filter((e) => e.labels?.opp12 != null).length ? r2((arr.filter((e) => e.labels?.opp12 === 1).length / arr.filter((e) => e.labels?.opp12 != null).length) * 100) : null,
      exBtc24h: avg(arr, (e) => e.labels?.exBtc24h),
      exPeer24h: avg(arr, (e) => e.labels?.exPeer24h),
    };
  }
}

// 2. Top-18 cutoff vs unmasked & liquidity / vol tiers
const cohortSlices = {};
for (const arm of ['V0_NATIVE_UNMASK', 'A3_SMOOTH_15M', 'A4_SMOOTH_EQ1H', 'B1_RS_ACCEL_COIL', 'D3_PULLBACK_SCORE', 'BASE_SIMPLE_MOM']) {
  const f = filledOf(byArm[arm]);
  const s = (arr) => ({ n: arr.length, price48: avg(arr, (e) => e.t48.pricePnlPct), fund48: avg(arr, (e) => e.t48.fundPnlPct), net48: avg(arr, (e) => e.t48.netPnlPct), exPeer24h: avg(arr, (e) => e.labels?.exPeer24h) });
  cohortSlices[arm] = {
    inTop18: s(f.filter((e) => e.inLiveTop18)),
    outsideTop18: s(f.filter((e) => !e.inLiveTop18)),
    alphaLowMid_5_50M: s(f.filter((e) => e.isAlpha)),
    highLiq_50MPlus: s(f.filter((e) => !e.isAlpha)),
    highVolBroad: s(f.filter((e) => e.isHighVol)),
    calmVol: s(f.filter((e) => !e.isHighVol)),
  };
}

// 3. Full torture on POST-HOC DIAGNOSTIC slices (strictly labeled post-hoc, NOT promoted!)
const toTrades = (arr, field = 't48') => arr.filter((e) => e[field] && !e[field].censored).map((e) => ({
  sym: e.sym, execTs: e.execTs, exitTs: e[field].exitTs, qv24: e.qv24,
  pricePnlPct: e[field].pricePnlPct ?? (e[field].netPnlPct + 0.40),
  fundPnlPct: e[field].fundPnlPct ?? 0,
  feePnlPct: e[field].feePnlPct ?? -0.40,
  netPnlPct: e[field].netPnlPct,
}));

const postHocDefs = [
  ['DIAG_A3_FRNEG', (byArm.A3_SMOOTH_15M || []).filter((e) => e.fund8hEqBps != null && e.fund8hEqBps < 0)],
  ['DIAG_A4_FRNEG', (byArm.A4_SMOOTH_EQ1H || []).filter((e) => e.fund8hEqBps != null && e.fund8hEqBps < 0)],
  ['DIAG_A3_MILDNEG_m10_0', (byArm.A3_SMOOTH_15M || []).filter((e) => e.fund8hEqBps != null && e.fund8hEqBps > -10 && e.fund8hEqBps < 0)],
  ['DIAG_A4_MILDNEG_m10_0', (byArm.A4_SMOOTH_EQ1H || []).filter((e) => e.fund8hEqBps != null && e.fund8hEqBps > -10 && e.fund8hEqBps < 0)],
  ['DIAG_D3_FRNEG', (byArm.D3_PULLBACK_SCORE || []).filter((e) => e.fund8hEqBps != null && e.fund8hEqBps < 0)],
  ['DIAG_B1_FRNEG', (byArm.B1_RS_ACCEL_COIL || []).filter((e) => e.fund8hEqBps != null && e.fund8hEqBps < 0)],
];

// Count previous trials in registry + these 6*2 = 12 post-hoc trials
const prevLines = (await fs.readFile(REGISTRY, 'utf8')).trim().split('\n').filter(Boolean);
const nTrialsUpdated = prevLines.length * 3 + postHocDefs.length * 2;
const postHocSummaries = {};
const newRegLines = [];

for (const [name, evs] of postHocDefs) {
  const f = filledOf(evs);
  const p = simulateFixedQtyPortfolio(toTrades(evs, 't48'), { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE', day0Ms: D0, nDays: N_DAYS });
  const pEx10 = simulateFixedQtyPortfolio(toTrades(evs, 't48'), { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE', excludeSyms: new Set(p.top10Syms) });
  const p2x = simulateFixedQtyPortfolio(toTrades(evs, 't2x'), { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE' });
  const pKillT = simulateFixedQtyPortfolio(toTrades(evs, 't48'), { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killPct: 15, killMode: 'TRAILING_PEAK' });
  const sp = {};
  for (const sName of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const sf = f.filter((e) => e.split === sName);
    sp[sName] = { n: sf.length, price48: avg(sf, (e) => e.t48.pricePnlPct), fund48: avg(sf, (e) => e.t48.fundPnlPct), net48: avg(sf, (e) => e.t48.netPnlPct) };
  }
  const cl = clusteredTStat(f, (e) => e.t48.netPnlPct);
  const clPx = clusteredTStat(f, (e) => e.t48.pricePnlPct);
  postHocSummaries[name] = {
    tag: 'POST_HOC_DIAGNOSTIC_NOT_PREREGISTERED',
    n: f.length,
    uniqueCoins: p.uniqueCoins,
    alphaSharePct: f.length ? r2((f.filter((e) => e.isAlpha).length / f.length) * 100) : null,
    price48: avg(f, (e) => e.t48.pricePnlPct),
    fund48: avg(f, (e) => e.t48.fundPnlPct),
    net48: avg(f, (e) => e.t48.netPnlPct),
    exBtc24h: avg(f, (e) => e.labels?.exBtc24h),
    exPeer24h: avg(f, (e) => e.labels?.exPeer24h),
    clNet48: cl,
    clPrice48: clPx,
    portN: p.n,
    portEq: p.finalEq,
    cumPriceUsd: p.cumPriceUsd,
    cumFundUsd: p.cumFundUsd,
    cumFeeUsd: p.cumFeeUsd,
    pf: p.pf,
    maxDdPct: p.maxDdPct,
    srAnn: p.srAnn,
    dsrPct: dsrPct(p.dailyRets, nTrialsUpdated),
    exTop5AvgPct: p.exTop5AvgPct,
    ex10Eq: pEx10.finalEq,
    stress2xEq: p2x.finalEq,
    killTrail15: { killed: pKillT.killed, n: pKillT.n, finalEq: pKillT.finalEq },
    top1Coin: p.top1Coin,
    top5CoinsUsd: p.top5CoinsUsd,
    hhi: p.hhi,
    splits: sp,
  };
  newRegLines.push(JSON.stringify({ lab: 'long_trigger_lab_r1', dataset: '18M_POSTHOC_DIAG', arm: name, n: f.length, net48: postHocSummaries[name].net48, portEq: p.finalEq, ex10Eq: pEx10.finalEq, stress2xEq: p2x.finalEq }));
}

await fs.appendFile(REGISTRY, newRegLines.join('\n') + '\n');
const out = { generatedAtUtc: new Date().toISOString(), nTrialsDsrUpdated: nTrialsUpdated, fundingDecomp, cohortSlices, postHocSummaries };
await fs.writeFile(path.join(OUT, '06_diagnostics_funding_decomp.json'), JSON.stringify(out, null, 2));

console.log('=== FUNDING SIGN DECOMPOSITION (price48 / fund48 / net48) ===');
for (const [arm, b] of Object.entries(fundingDecomp)) {
  console.log(`${arm.padEnd(20)} <=-10bp(n=${String(b.deepNeg_le_m10bp.n).padStart(4)}): px=${b.deepNeg_le_m10bp.price48} f=${b.deepNeg_le_m10bp.fund48} net=${b.deepNeg_le_m10bp.net48} | (-10,0)(n=${String(b.mildNeg_m10_to_0.n).padStart(5)}): px=${b.mildNeg_m10_to_0.price48} f=${b.mildNeg_m10_to_0.fund48} net=${b.mildNeg_m10_to_0.net48} | >=0(n=${String(b.nonNeg_ge_0.n).padStart(5)}): px=${b.nonNeg_ge_0.price48} f=${b.nonNeg_ge_0.fund48} net=${b.nonNeg_ge_0.net48}`);
}
console.log('\n=== POST-HOC DIAGNOSTIC TORTURE (NOT PREREGISTERED!) ===');
for (const [k, s] of Object.entries(postHocSummaries)) {
  console.log(`${k.padEnd(22)} n=${s.n} px=${s.price48}% f=${s.fund48}% net=${s.net48}% (tNet=${s.clNet48.tStat} tPx=${s.clPrice48.tStat}) eq=$${s.portEq} (px$${s.cumPriceUsd}/f$${s.cumFundUsd}/fee$${s.cumFeeUsd}) PF=${s.pf} DD=${s.maxDdPct}% SR=${s.srAnn} DSR=${s.dsrPct}% ex5%=${s.exTop5AvgPct}% ex10=$${s.ex10Eq} 2x=$${s.stress2xEq} killT=${s.killTrail15.killed ? 'Y' : 'N'} | TR=${s.splits.TRAIN.net48} DV=${s.splits.DEV.net48} HO=${s.splits.HOLDOUT_INT.net48}`);
}
console.log('\n=== TOP-18 vs OUTSIDE TOP-18 & ALPHA vs HIGH-LIQ ===');
for (const [arm, c] of Object.entries(cohortSlices)) {
  console.log(`${arm.padEnd(18)} Top18(n=${c.inTop18.n}): net=${c.inTop18.net48}% | Out18(n=${c.outsideTop18.n}): net=${c.outsideTop18.net48}% | Alpha5-50M(n=${c.alphaLowMid_5_50M.n}): net=${c.alphaLowMid_5_50M.net48}% exP=${c.alphaLowMid_5_50M.exPeer24h} | HiLiq(n=${c.highLiq_50MPlus.n}): net=${c.highLiq_50MPlus.net48}% exP=${c.highLiq_50MPlus.exPeer24h}`);
}
