/**
 * 03_analyze_18m_and_controls.mjs — Full Signal, Portfolio, Calibration, Matched-Rate,
 * Matched-Regime Random Null, Bootstrap, DSR, and Trial-Registry Analyzer for 18M.
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import {
  DAY, HOUR, mean, std, med, pct, r2, r3, r4,
  dsrPct, pairedBlockBoot, clusteredTStat, simulateFixedQtyPortfolio, makeRng,
} from './lib_long_lab.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r1');
const OUT = path.join(LAB, 'results');
const REGISTRY = path.join(LAB, 'trial_registry.jsonl');
const D0 = Date.UTC(2025, 6, 1);
const N_DAYS = 543;

async function readGzJsonl(fp, onRow) {
  await new Promise((resolve, reject) => {
    const rs = createReadStream(fp);
    const gz = zlib.createGunzip();
    const rl = readline.createInterface({ input: gz, crlfDelay: Infinity });
    gz.on('error', reject);
    rs.on('error', reject);
    rl.on('line', (ln) => { if (ln) onRow(JSON.parse(ln)); });
    rl.on('close', resolve);
    rs.pipe(gz);
  });
}

const meta = JSON.parse(await fs.readFile(path.join(OUT, '02_18m_collection_meta.json'), 'utf8'));
const byArm = {};
let totalEvents = 0;
await readGzJsonl(path.join(OUT, '18m_events.jsonl.gz'), (ev) => {
  (byArm[ev.arm] ||= []).push(ev);
  totalEvents++;
});

const opp12BySym = new Map();
const opp8BySym = new Map();
let nOpp12All = 0, nOpp12Alpha = 0, nOpp12HV = 0, nOpp8All = 0;
await readGzJsonl(path.join(OUT, '18m_opp_episodes.jsonl.gz'), (ep) => {
  if (ep.kind === 'OPP12') {
    nOpp12All++;
    if (ep.isAlpha) nOpp12Alpha++;
    if (ep.isHighVol) nOpp12HV++;
    (opp12BySym.get(ep.sym) || (() => { const a = []; opp12BySym.set(ep.sym, a); return a; })()).push(ep);
  } else {
    nOpp8All++;
    (opp8BySym.get(ep.sym) || (() => { const a = []; opp8BySym.set(ep.sym, a); return a; })()).push(ep);
  }
});

const calibSamples = [];
await readGzJsonl(path.join(OUT, '18m_calib_samples.jsonl.gz'), (row) => calibSamples.push(row));
console.log(`Loaded events=${totalEvents}, opp12=${nOpp12All}, opp8=${nOpp8All}, calibSamples=${calibSamples.length}`);

// Helper: episode matching & timing capture (strict [0, +12h] and early [-4h, +12h])
function computeEpisodeMatch(evList, oppMap, nTotalEps) {
  const evBySym = new Map();
  for (const e of evList) (evBySym.get(e.sym) || (() => { const a = []; evBySym.set(e.sym, a); return a; })()).push(e);
  for (const a of evBySym.values()) a.sort((x, y) => x.execTs - y.execTs);

  let matchedStrict = 0, matchedEarly = 0;
  const lagsEarlyMin = [], lagsStrictMin = [], spentFracs = [], capturedFracs = [];
  for (const [sym, eps] of oppMap.entries()) {
    const arr = evBySym.get(sym);
    if (!arr || !arr.length) continue;
    for (const ep of eps) {
      let bestEarly = null, bestStrict = null;
      for (const e of arr) {
        const dt = e.execTs - ep.t0ExecTs;
        if (dt >= -4 * HOUR && dt <= 12 * HOUR) {
          if (!bestEarly || dt < bestEarly.dt) bestEarly = { e, dt };
          if (dt >= 0 && (!bestStrict || dt < bestStrict.dt)) bestStrict = { e, dt };
        }
      }
      if (bestStrict) { matchedStrict++; lagsStrictMin.push(bestStrict.dt / 60_000); }
      if (bestEarly) {
        matchedEarly++;
        lagsEarlyMin.push(bestEarly.dt / 60_000);
        const span = ep.peakPx24 - ep.ePx;
        if (span > 0 && bestEarly.e.labels?.ePx > 0) {
          spentFracs.push((bestEarly.e.labels.ePx - ep.ePx) / span);
          if (bestEarly.e.t48 && !bestEarly.e.t48.censored && bestEarly.e.t48.exitPx > 0) {
            capturedFracs.push((bestEarly.e.t48.exitPx - bestEarly.e.labels.ePx) / span);
          }
        }
      }
    }
  }
  return {
    recallStrictPct: nTotalEps ? r2((matchedStrict / nTotalEps) * 100) : null,
    recallEarlyPct: nTotalEps ? r2((matchedEarly / nTotalEps) * 100) : null,
    matchedStrict,
    matchedEarly,
    lagStrictMedMin: lagsStrictMin.length ? r2(med(lagsStrictMin)) : null,
    lagEarlyMedMin: lagsEarlyMin.length ? r2(med(lagsEarlyMin)) : null,
    spentFracMedPct: spentFracs.length ? r2(med(spentFracs) * 100) : null,
    capturedFracMedPct: capturedFracs.length ? r2(med(capturedFracs) * 100) : null,
  };
}

// Signal metrics (completely separate from portfolio P&L!)
function computeSignalStats(evList, oppMap12 = opp12BySym, nTotal12 = nOpp12All) {
  const n = evList.length;
  const labeled = evList.filter((e) => e.labels && e.labels.opp12 != null);
  const o8 = evList.filter((e) => e.labels && e.labels.opp8 != null);
  const o15 = evList.filter((e) => e.labels && e.labels.opp15 != null);
  const oS = evList.filter((e) => e.labels && e.labels.oppSust != null);
  const filled48 = evList.filter((e) => e.t48 && !e.t48.censored);
  const cens48 = n - filled48.length;
  const avg = (arr, fn) => {
    const xs = arr.map(fn).filter((v) => v != null && Number.isFinite(v));
    return xs.length ? r3(mean(xs)) : null;
  };
  const p12 = labeled.length ? (labeled.filter((e) => e.labels.opp12 === 1).length / labeled.length) * 100 : null;
  const epM = computeEpisodeMatch(evList, oppMap12, nTotal12);
  const clEx24 = clusteredTStat(labeled.filter((e) => e.labels.exBtc24h != null), (e) => e.labels.exBtc24h);
  const clNet48 = clusteredTStat(filled48, (e) => e.t48.netPnlPct);
  const uCoins = new Set(evList.map((e) => e.sym)).size;

  const bySplit = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const sub = evList.filter((e) => e.split === sp);
    const sf = sub.filter((e) => e.t48 && !e.t48.censored);
    const sl = sub.filter((e) => e.labels && e.labels.opp12 != null);
    bySplit[sp] = {
      n: sub.length,
      filled: sf.length,
      opp12Pct: sl.length ? r2((sl.filter((e) => e.labels.opp12 === 1).length / sl.length) * 100) : null,
      exBtc24h: avg(sub, (e) => e.labels?.exBtc24h),
      exPeer24h: avg(sub, (e) => e.labels?.exPeer24h),
      net48Pct: avg(sf, (e) => e.t48.netPnlPct),
    };
  }
  return {
    signals: n,
    uniqueCoins: uCoins,
    filled48: filled48.length,
    censored48: cens48,
    alphaSharePct: n ? r2((evList.filter((e) => e.isAlpha).length / n) * 100) : null,
    highVolSharePct: n ? r2((evList.filter((e) => e.isHighVol).length / n) * 100) : null,
    top18SharePct: n ? r2((evList.filter((e) => e.inLiveTop18).length / n) * 100) : null,
    precOpp8Pct: o8.length ? r2((o8.filter((e) => e.labels.opp8 === 1).length / o8.length) * 100) : null,
    precOpp12Pct: p12 != null ? r2(p12) : null,
    fpRate12Pct: p12 != null ? r2(100 - p12) : null,
    precOpp15Pct: o15.length ? r2((o15.filter((e) => e.labels.opp15 === 1).length / o15.length) * 100) : null,
    precOppSust24Pct: oS.length ? r2((oS.filter((e) => e.labels.oppSust === 1).length / oS.length) * 100) : null,
    ret1h: avg(evList, (e) => e.labels?.ret1h),
    ret4h: avg(evList, (e) => e.labels?.ret4h),
    ret12h: avg(evList, (e) => e.labels?.ret12h),
    ret24h: avg(evList, (e) => e.labels?.ret24h),
    exBtc1h: avg(evList, (e) => e.labels?.exBtc1h),
    exBtc4h: avg(evList, (e) => e.labels?.exBtc4h),
    exBtc12h: avg(evList, (e) => e.labels?.exBtc12h),
    exBtc24h: avg(evList, (e) => e.labels?.exBtc24h),
    exPeer1h: avg(evList, (e) => e.labels?.exPeer1h),
    exPeer4h: avg(evList, (e) => e.labels?.exPeer4h),
    exPeer12h: avg(evList, (e) => e.labels?.exPeer12h),
    exPeer24h: avg(evList, (e) => e.labels?.exPeer24h),
    exTierPeer24h: avg(evList, (e) => e.labels?.exTierPeer24h),
    avgNet48Pct: avg(filled48, (e) => e.t48.netPnlPct),
    avgPrice48Pct: avg(filled48, (e) => e.t48.pricePnlPct),
    avgFund48Pct: avg(filled48, (e) => e.t48.fundPnlPct),
    avgNet24Pct: avg(evList.filter((e) => e.t24 && !e.t24.censored), (e) => e.t24.netPnlPct),
    avgNet2xPct: avg(evList.filter((e) => e.t2x && !e.t2x.censored), (e) => e.t2x.netPnlPct),
    clEx24,
    clNet48,
    epMatch12: epM,
    bySplit,
  };
}

// Convert events to portfolio trade objects
function toPortTrades(evList, field = 't48') {
  const out = [];
  for (const e of evList) {
    const tr = e[field];
    if (!tr || tr.censored) continue;
    out.push({
      sym: e.sym,
      execTs: e.execTs,
      exitTs: tr.exitTs,
      qv24: e.qv24,
      pricePnlPct: tr.pricePnlPct ?? (tr.netPnlPct + 0.40),
      fundPnlPct: tr.fundPnlPct ?? 0,
      feePnlPct: tr.feePnlPct ?? -0.40,
      netPnlPct: tr.netPnlPct,
    });
  }
  return out;
}

// Matched-regime random null using unbiased calibSamples
const calibStrata = new Map();
for (const s of calibSamples) {
  const key = `${s.split}|${s.isHighVol ? 1 : 0}|${s.isAlpha ? 1 : 0}`;
  (calibStrata.get(key) || (() => { const a = []; calibStrata.set(key, a); return a; })()).push(s);
}
function matchedRegimeNull(evList, B = 500, seed = 777) {
  if (!evList.length) return null;
  const counts = new Map();
  for (const e of evList) {
    const key = `${e.split}|${e.isHighVol ? 1 : 0}|${e.isAlpha ? 1 : 0}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const rnd = makeRng(seed);
  const netMeans = [], opp12Means = [], ex24Means = [];
  for (let b = 0; b < B; b++) {
    let sNet = 0, nNet = 0, sOpp = 0, nOpp = 0, sEx = 0, nEx = 0;
    for (const [k, cnt] of counts.entries()) {
      const pool = calibStrata.get(k) || calibSamples;
      for (let i = 0; i < cnt; i++) {
        const pick = pool[Math.floor(rnd() * pool.length)];
        if (pick.net48 != null) { sNet += pick.net48; nNet++; }
        if (pick.opp12 != null) { sOpp += pick.opp12; nOpp++; }
        if (pick.exBtc24 != null) { sEx += pick.exBtc24; nEx++; }
      }
    }
    if (nNet) netMeans.push(sNet / nNet);
    if (nOpp) opp12Means.push((sOpp / nOpp) * 100);
    if (nEx) ex24Means.push(sEx / nEx);
  }
  const filled = evList.filter((e) => e.t48 && !e.t48.censored);
  const obsNet = filled.length ? mean(filled.map((e) => e.t48.netPnlPct)) : null;
  const lab = evList.filter((e) => e.labels?.opp12 != null);
  const obsOpp = lab.length ? mean(lab.map((e) => e.labels.opp12)) * 100 : null;
  const ex = evList.filter((e) => e.labels?.exBtc24h != null);
  const obsEx = ex.length ? mean(ex.map((e) => e.labels.exBtc24h)) : null;
  return {
    nullOpp12Pct: r2(mean(opp12Means)),
    nullExBtc24h: r3(mean(ex24Means)),
    nullNet48Pct: r3(mean(netMeans)),
    pOppGtNullPct: obsOpp != null ? r2((opp12Means.filter((x) => obsOpp > x).length / B) * 100) : null,
    pEx24GtNullPct: obsEx != null ? r2((ex24Means.filter((x) => obsEx > x).length / B) * 100) : null,
    pNet48GtNullPct: obsNet != null ? r2((netMeans.filter((x) => obsNet > x).length / B) * 100) : null,
  };
}

// Compute per-arm full summary + portfolio + stress + registry entries
const ARMS = Object.keys(meta.armCountsDedup);
const armSummaries = {};
const dailyByArm = {};
const trialRows = [];
let trialCount = 0;

for (const arm of ARMS) {
  const evList = byArm[arm] || [];
  const sig = computeSignalStats(evList);
  const alphaSig = computeSignalStats(evList.filter((e) => e.isAlpha));
  const hvSig = computeSignalStats(evList.filter((e) => e.isHighVol));

  const pt48 = toPortTrades(evList, 't48');
  const pt2x = toPortTrades(evList, 't2x');
  const pt24 = toPortTrades(evList, 't24');

  const port = simulateFixedQtyPortfolio(pt48, { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE', day0Ms: D0, nDays: N_DAYS });
  const portKillInit = simulateFixedQtyPortfolio(pt48, { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killPct: 15, killMode: 'INITIAL_EQUITY', day0Ms: D0, nDays: N_DAYS });
  const portKillTrail = simulateFixedQtyPortfolio(pt48, { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killPct: 15, killMode: 'TRAILING_PEAK', day0Ms: D0, nDays: N_DAYS });
  const portEx10 = simulateFixedQtyPortfolio(pt48, { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE', excludeSyms: new Set(port.top10Syms), day0Ms: D0, nDays: N_DAYS });
  const port2x = simulateFixedQtyPortfolio(pt2x, { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE', day0Ms: D0, nDays: N_DAYS });
  const port24 = simulateFixedQtyPortfolio(pt24, { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE', day0Ms: D0, nDays: N_DAYS });

  const portSplits = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const ps = simulateFixedQtyPortfolio(toPortTrades(evList.filter((e) => e.split === sp), 't48'), { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE' });
    portSplits[sp] = { n: ps.n, wrPct: ps.wrPct, pf: ps.pf, avgNetPct: ps.avgNetPct, sumNetUsd: ps.sumNetUsd, maxDdPct: ps.maxDdPct };
  }

  dailyByArm[arm] = port.dailyRets;
  const nullCtrl = matchedRegimeNull(evList, 500, 777 + trialCount);

  const strip = (p) => {
    const { acceptedTrades, dailyRets, top10Syms, ...rest } = p;
    return rest;
  };
  armSummaries[arm] = {
    signal: sig,
    alphaSignal: { signals: alphaSig.signals, precOpp12Pct: alphaSig.precOpp12Pct, exBtc24h: alphaSig.exBtc24h, avgNet48Pct: alphaSig.avgNet48Pct },
    highVolSignal: { signals: hvSig.signals, precOpp12Pct: hvSig.precOpp12Pct, exBtc24h: hvSig.exBtc24h, avgNet48Pct: hvSig.avgNet48Pct },
    nullCtrl,
    portfolio48h: strip(port),
    portfolioKillInit15: { killed: portKillInit.killed, killedAtIso: portKillInit.killedAtIso, n: portKillInit.n, finalEq: portKillInit.finalEq, skippedKilled: portKillInit.skippedKilled },
    portfolioKillTrail15: { killed: portKillTrail.killed, killedAtIso: portKillTrail.killedAtIso, n: portKillTrail.n, finalEq: portKillTrail.finalEq, skippedKilled: portKillTrail.skippedKilled },
    portfolioExTop10: { n: portEx10.n, finalEq: portEx10.finalEq, sumNetUsd: portEx10.sumNetUsd, pf: portEx10.pf, avgNetPct: portEx10.avgNetPct, maxDdPct: portEx10.maxDdPct },
    portfolio2xStress: { n: port2x.n, finalEq: port2x.finalEq, sumNetUsd: port2x.sumNetUsd, pf: port2x.pf, avgNetPct: port2x.avgNetPct, maxDdPct: port2x.maxDdPct },
    portfolio24hSL10: { n: port24.n, finalEq: port24.finalEq, sumNetUsd: port24.sumNetUsd, pf: port24.pf, avgNetPct: port24.avgNetPct, maxDdPct: port24.maxDdPct },
    portfolioSplits: portSplits,
  };
  trialCount += 3; // 48h primary + 24h secondary + 2x stress counted explicitly
  trialRows.push({
    lab: 'long_trigger_lab_r1', dataset: '18M', arm,
    signals: sig.signals, filled48: sig.filled48, opp12Pct: sig.precOpp12Pct,
    exBtc24h: sig.exBtc24h, exPeer24h: sig.exPeer24h, avgNet48Pct: sig.avgNet48Pct,
    portEq: port.finalEq, pf: port.pf, dd: port.maxDdPct, sr: port.srAnn,
    ex10Eq: portEx10.finalEq, stress2xEq: port2x.finalEq,
  });
}

// Record trial registry & apply DSR(N_trials) + paired block bootstrap
const nTrialsTotal = Math.max(trialCount, 69);
for (const arm of ARMS) {
  const dR = dailyByArm[arm];
  armSummaries[arm].portfolio48h.dsrPct = dsrPct(dR, nTrialsTotal);
  armSummaries[arm].bootVsV0Top18 = pairedBlockBoot(dR, dailyByArm.V0_NATIVE_TOP18 || [], 2000, 14, 1001);
  armSummaries[arm].bootVsV0Eq1h = pairedBlockBoot(dR, dailyByArm.V0_EQ1H_15M || [], 2000, 14, 1002);
  armSummaries[arm].bootVsBaseMom = pairedBlockBoot(dR, dailyByArm.BASE_SIMPLE_MOM || [], 2000, 14, 1003);
}

// Calibration tables from unbiased calibSamples for smooth families (A3, A4, B3, C3, D3)
const calBins = [[0, 45], [45, 55], [55, 65], [65, 75], [75, 101]];
const calibration = {};
for (const [key, field] of [['A3', 'sA3'], ['A4', 'sA4'], ['B3', 'sB3'], ['C3', 'sC3'], ['D3', 'sD3']]) {
  const valid = calibSamples.filter((r) => r[field] != null && r.opp12 != null);
  const baseRate = valid.length ? mean(valid.map((r) => r.opp12)) : 0;
  // Simple linear calibration (isotonic/Platt-free rank-based Brier via decile empirical rate)
  const bins = calBins.map(([lo, hi]) => {
    const sub = valid.filter((r) => r[field] >= lo && r[field] < hi);
    const p12 = sub.length ? mean(sub.map((r) => r.opp12)) : null;
    const se = p12 != null && sub.length > 0 ? Math.sqrt((p12 * (1 - p12)) / sub.length) : null;
    const ex = sub.map((r) => r.exBtc24).filter((v) => v != null);
    const nt = sub.map((r) => r.net48).filter((v) => v != null);
    return {
      bin: `${lo}-${hi === 101 ? 100 : hi - 1}`,
      n: sub.length,
      coveragePct: valid.length ? r2((sub.length / valid.length) * 100) : null,
      opp12RatePct: p12 != null ? r2(p12 * 100) : null,
      opp12Ci95Pct: p12 != null ? [r2(Math.max(0, p12 - 1.96 * se) * 100), r2(Math.min(1, p12 + 1.96 * se) * 100)] : null,
      avgExBtc24hPct: ex.length ? r3(mean(ex)) : null,
      avgNet48hPct: nt.length ? r3(mean(nt)) : null,
    };
  });
  // Compute Spearman-like rank correlation / monotonicity check on bin rates
  const nonEmptyRates = bins.filter((b) => b.n >= 20 && b.opp12RatePct != null).map((b) => b.opp12RatePct);
  let monoPairs = 0, totalPairs = 0;
  for (let i = 0; i < nonEmptyRates.length; i++) {
    for (let j = i + 1; j < nonEmptyRates.length; j++) {
      totalPairs++;
      if (nonEmptyRates[j] >= nonEmptyRates[i]) monoPairs++;
    }
  }
  calibration[key] = {
    nValid: valid.length,
    coverageVsAllSamplesPct: calibSamples.length ? r2((valid.length / calibSamples.length) * 100) : null,
    baseOpp12RatePct: r2(baseRate * 100),
    monotonicPairFrac: totalPairs ? r2(monoPairs / totalPairs) : null,
    bins,
  };
}

// Matched-rate comparison (take top-K highest-scored events per EARLY_* pool at K = 100, 300, 600!)
const matchedRate = {};
for (const K of [100, 300, 600]) {
  matchedRate[`top_${K}`] = {};
  for (const earlyArm of ['EARLY_A3', 'EARLY_A4', 'EARLY_B3', 'EARLY_C3', 'EARLY_D3']) {
    const pool = (byArm[earlyArm] || []).filter((e) => e.score != null).sort((a, b) => (b.score - a.score) || (a.execTs - b.execTs));
    const sub = pool.slice(0, Math.min(K, pool.length));
    const st = computeSignalStats(sub);
    const pt = simulateFixedQtyPortfolio(toPortTrades(sub, 't48'), { startEquityUsd: 1000, fixedNotionalUsd: 100, maxConcurrent: 10, killMode: 'NONE' });
    matchedRate[`top_${K}`][earlyArm] = {
      n: sub.length,
      minScoreCut: sub.length ? sub.at(-1).score : null,
      precOpp12Pct: st.precOpp12Pct,
      exBtc24h: st.exBtc24h,
      exPeer24h: st.exPeer24h,
      avgNet48Pct: st.avgNet48Pct,
      portEq: pt.finalEq,
      pf: pt.pf,
      maxDdPct: pt.maxDdPct,
      lagEarlyMedMin: st.epMatch12.lagEarlyMedMin,
    };
  }
  // Reference baselines at their own rates
  if (K === 100) {
    for (const ref of ['V0_NATIVE_UNMASK', 'V0_EQ1H_15M', 'REF_5L_TREND_60']) {
      const s = armSummaries[ref];
      if (!s) continue;
      matchedRate[`top_${K}`][ref] = {
        n: s.signal.signals,
        precOpp12Pct: s.signal.precOpp12Pct,
        exBtc24h: s.signal.exBtc24h,
        exPeer24h: s.signal.exPeer24h,
        avgNet48Pct: s.signal.avgNet48Pct,
        portEq: s.portfolio48h.finalEq,
        pf: s.portfolio48h.pf,
        maxDdPct: s.portfolio48h.maxDdPct,
        lagEarlyMedMin: s.signal.epMatch12.lagEarlyMedMin,
      };
    }
  }
}

await fs.writeFile(REGISTRY, trialRows.map((r) => JSON.stringify(r)).join('\n') + '\n');

const report = {
  generatedAtUtc: new Date().toISOString(),
  nTrialsDsr: nTrialsTotal,
  meta: {
    coinsLoaded: meta.coinsLoaded,
    elapsedSec: meta.elapsedSec,
    youngCoinsUnder30d: meta.youngCoinsUnder30d,
    waterfall18m: meta.waterfall18m,
    oppEpisodeCounts: meta.oppEpisodeCounts,
    cohortBaseStats: meta.cohortBaseStats,
  },
  armSummaries,
  calibration,
  matchedRate,
};
await fs.writeFile(path.join(OUT, '03_18m_analysis.json'), JSON.stringify(report, null, 2));

// Compact console summary table
console.log(`\n=== 18M LONG TRIGGER LAB R1 SUMMARY (N_trials=${nTrialsTotal}, Fixed $100 qty, 48h SL15, 0.40% RT + 2% SL) ===`);
for (const arm of ARMS) {
  const s = armSummaries[arm];
  const sg = s.signal, p = s.portfolio48h;
  console.log(`${arm.padEnd(21)} n=${String(sg.signals).padStart(5)} cns=${String(sg.censored48).padStart(3)} a%=${String(sg.alphaSharePct ?? '-').padStart(5)} o12=${String(sg.precOpp12Pct ?? '-').padStart(5)}% (null=${String(s.nullCtrl?.nullOpp12Pct ?? '-').padStart(5)}%) exB24=${String(sg.exBtc24h ?? '-').padStart(6)} exP24=${String(sg.exPeer24h ?? '-').padStart(6)} rec=${String(sg.epMatch12.recallEarlyPct ?? '-').padStart(5)}% lag=${String(sg.epMatch12.lagEarlyMedMin ?? '-').padStart(5)}m | net=${String(sg.avgNet48Pct ?? '-').padStart(6)}% eq=$${String(p.finalEq).padStart(7)} PF=${String(p.pf ?? '-').padStart(4)} DD=${String(p.maxDdPct).padStart(5)}% SR=${String(p.srAnn).padStart(5)} DSR=${p.dsrPct}% ex10=$${s.portfolioExTop10.finalEq} 2x=$${s.portfolio2xStress.finalEq} killT=${s.portfolioKillTrail15.killed ? 'Y' : 'N'} | TR=${sg.bySplit.TRAIN.net48Pct} DV=${sg.bySplit.DEV.net48Pct} HO=${sg.bySplit.HOLDOUT_INT.net48Pct}`);
}
