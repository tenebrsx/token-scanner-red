/**
 * 01_train_dissection_and_audits.mjs — Lightweight Streaming Analysis on Existing R1 Artifacts
 *
 * Strictly LOW RAM (<100 MB), NO archive/1m reads, safe alongside Short R2 / Squeeze R1.
 * Dissects A4_SMOOTH_EQ1H (and EARLY_A4 context) ON TRAIN ONLY (2025-07-01..2026-03-29, 48h purged!):
 *   - Winners vs losers by price PnL, funding PnL, pure directional net (price+fee), fees,
 *     exit reason, MAE/MFE, holdMin, signal age (month-of-window), price stretch (chg24, bbPct7d),
 *     demand persistence (rImb1h), regime/RS (flPct, upBrPct, btcRet4h, isHighVol, inLiveTop18,
 *     fund8hEqBps, oiChg4h), liquidity (qv24, isAlpha), and missingness.
 * Audits:
 *   - Cap behavior (10-concurrent cap skipping winners vs losers; qv24 DESC tie-break;
 *     realized-only vs MAE-implied MTM-approx 15% kill!).
 *   - Mature sample & censor breakdown (by split and censorReason, plus final 48h boundary check).
 *   - Full-sample top_100 hindsight bias vs strictly causal TRAIN-frozen cutoff & expanding cutoff!
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const R1_OUT = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r1/results');
const R2_OUT = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r2/results');
const DAY = 86_400_000;
const HOUR = 3_600_000;

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const med = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(2)));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(3)));
const ymOf = (ts) => new Date(ts).toISOString().slice(0, 7);

async function streamGz(fp, onRow) {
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

const a4All = [];
const earlyA4All = [];
const censorAudit = { A4: {}, EARLY_A4: {} };
const r1Counts = {};

await streamGz(path.join(R1_OUT, '18m_events.jsonl.gz'), (o) => {
  r1Counts[o.arm] = (r1Counts[o.arm] || 0) + 1;
  if (o.arm === 'A4_SMOOTH_EQ1H') {
    a4All.push(o);
    const sp = o.split;
    const rec = (censorAudit.A4[sp] ||= { total: 0, filled: 0, censored: 0, reasons: {}, matureEnd48hGap: 0 });
    rec.total++;
    if (o.t48?.censored) {
      rec.censored++;
      const rs = o.t48.censorReason || 'UNKNOWN';
      rec.reasons[rs] = (rec.reasons[rs] || 0) + 1;
    } else {
      rec.filled++;
    }
    if (o.execTs >= Date.UTC(2026, 11, 23, 23, 45, 0)) rec.matureEnd48hGap++;
  } else if (o.arm === 'EARLY_A4') {
    earlyA4All.push(o);
    const sp = o.split;
    const rec = (censorAudit.EARLY_A4[sp] ||= { total: 0, filled: 0, censored: 0, reasons: {} });
    rec.total++;
    if (o.t48?.censored) {
      rec.censored++;
      const rs = o.t48.censorReason || 'UNKNOWN';
      rec.reasons[rs] = (rec.reasons[rs] || 0) + 1;
    } else rec.filled++;
  }
});

// Helper to summarize any bucket
function summarize(arr) {
  if (!arr.length) return { n: 0 };
  const net = arr.map((e) => e.t48.netPnlPct);
  const px = arr.map((e) => e.t48.pricePnlPct);
  const fd = arr.map((e) => e.t48.fundPnlPct);
  const fee = arr.map((e) => e.t48.feePnlPct);
  const dirNet = arr.map((e) => e.t48.pricePnlPct + e.t48.feePnlPct);
  const mfe = arr.map((e) => e.t48.mfePct);
  const mae = arr.map((e) => e.t48.maePct);
  const hold = arr.map((e) => e.t48.holdMin);
  const wins = arr.filter((e) => e.t48.netPnlPct > 0).length;
  const dirWins = arr.filter((e) => e.t48.pricePnlPct + e.t48.feePnlPct > 0).length;
  const sls = arr.filter((e) => e.t48.exitReason === 'SL').length;
  const o12 = arr.filter((e) => e.labels?.opp12 != null);
  return {
    n: arr.length,
    wrNetPct: r2((wins / arr.length) * 100),
    wrDirNetPct: r2((dirWins / arr.length) * 100),
    slRatePct: r2((sls / arr.length) * 100),
    avgNet48: r3(mean(net)),
    medNet48: r3(med(net)),
    avgDirNet48: r3(mean(dirNet)),
    avgPrice48: r3(mean(px)),
    avgFund48: r3(mean(fd)),
    avgFee48: r3(mean(fee)),
    avgMfe: r2(mean(mfe)),
    avgMae: r2(mean(mae)),
    medHoldH: r2(med(hold) / 60),
    opp12Pct: o12.length ? r2((o12.filter((e) => e.labels.opp12 === 1).length / o12.length) * 100) : null,
  };
}

// 1. TRAIN-ONLY dissection of A4_SMOOTH_EQ1H (strictly NO DEV/HOLDOUT tuning!)
const a4Train = a4All.filter((e) => e.split === 'TRAIN' && e.t48 && !e.t48.censored);
const a4TrainWinners = a4Train.filter((e) => e.t48.netPnlPct > 0);
const a4TrainLosers = a4Train.filter((e) => e.t48.netPnlPct <= 0);
const a4TrainDirWin = a4Train.filter((e) => e.t48.pricePnlPct + e.t48.feePnlPct > 0);
const a4TrainCarryOnlyWin = a4Train.filter((e) => e.t48.netPnlPct > 0 && e.t48.pricePnlPct + e.t48.feePnlPct <= 0);

function bucketize(arr, fn, labels) {
  const out = {};
  for (const lb of labels) out[lb] = [];
  for (const e of arr) {
    const k = fn(e);
    if (out[k]) out[k].push(e);
  }
  const res = {};
  for (const lb of labels) res[lb] = summarize(out[lb]);
  return res;
}

const trainDissection = {
  overall: summarize(a4Train),
  winners: summarize(a4TrainWinners),
  losers: summarize(a4TrainLosers),
  dirNetWinners: summarize(a4TrainDirWin),
  carryOnlyWinnersCount: a4TrainCarryOnlyWin.length,
  carryOnlyWinnersPctOfWinners: a4TrainWinners.length ? r2((a4TrainCarryOnlyWin.length / a4TrainWinners.length) * 100) : null,
  carryOnlySummary: summarize(a4TrainCarryOnlyWin),
  byExitReason: bucketize(a4Train, (e) => e.t48.exitReason, ['SL', 'TIME']),
  byChg24Stretch: bucketize(
    a4Train,
    (e) => (e.chg24 == null ? 'MISSING' : e.chg24 < 0 ? '<0%' : e.chg24 < 8 ? '0_8%' : e.chg24 < 18 ? '8_18%' : e.chg24 < 30 ? '18_30%' : '30%+'),
    ['MISSING', '<0%', '0_8%', '8_18%', '18_30%', '30%+']
  ),
  byBbPct7d: bucketize(
    a4Train,
    (e) => (e.bbPct7d == null ? 'MISSING' : e.bbPct7d < 0.3 ? '<0.30' : e.bbPct7d < 0.6 ? '0.30_0.60' : e.bbPct7d < 0.85 ? '0.60_0.85' : '0.85_1.0'),
    ['MISSING', '<0.30', '0.30_0.60', '0.60_0.85', '0.85_1.0']
  ),
  byDemandRImb1h: bucketize(
    a4Train,
    (e) => (e.rImb1h == null ? 'MISSING' : e.rImb1h < 0 ? '<0' : e.rImb1h < 8 ? '0_8' : e.rImb1h < 18 ? '8_18' : '18+'),
    ['MISSING', '<0', '0_8', '8_18', '18+']
  ),
  byFund8hEqBps: bucketize(
    a4Train,
    (e) => (e.fund8hEqBps == null ? 'MISSING' : e.fund8hEqBps <= -10 ? '<=-10bp' : e.fund8hEqBps < 0 ? '-10_0bp' : e.fund8hEqBps <= 1.5 ? '0_1.5bp' : '>1.5bp'),
    ['MISSING', '<=-10bp', '-10_0bp', '0_1.5bp', '>1.5bp']
  ),
  byOiChg4h: bucketize(
    a4Train,
    (e) => (e.oiChg4h == null ? 'MISSING' : e.oiChg4h <= -2 ? '<=-2%' : e.oiChg4h < 2 ? '-2_2%' : e.oiChg4h < 8 ? '2_8%' : '8%+'),
    ['MISSING', '<=-2%', '-2_2%', '2_8%', '8%+']
  ),
  byBtcRet4h: bucketize(
    a4Train,
    (e) => (e.btcRet4h == null ? 'MISSING' : e.btcRet4h <= -1 ? '<=-1%' : e.btcRet4h < 0 ? '-1_0%' : e.btcRet4h < 1 ? '0_1%' : '1%+'),
    ['MISSING', '<=-1%', '-1_0%', '0_1%', '1%+']
  ),
  byFlushBreadth: bucketize(
    a4Train,
    (e) => (e.flPct == null ? 'MISSING' : e.flPct < 5 ? '<5%' : e.flPct < 15 ? '5_15%' : e.flPct < 30 ? '15_30%' : '30%+'),
    ['MISSING', '<5%', '5_15%', '15_30%', '30%+']
  ),
  byUpBreadth: bucketize(
    a4Train,
    (e) => (e.upBrPct == null ? 'MISSING' : e.upBrPct < 25 ? '<25%' : e.upBrPct < 50 ? '25_50%' : e.upBrPct < 75 ? '50_75%' : '75%+'),
    ['MISSING', '<25%', '25_50%', '50_75%', '75%+']
  ),
  byLiquidityQv24: bucketize(
    a4Train,
    (e) => (e.qv24 < 20e6 ? '5_20M' : e.qv24 < 50e6 ? '20_50M' : e.qv24 < 150e6 ? '50_150M' : '150M+'),
    ['5_20M', '20_50M', '50_150M', '150M+']
  ),
  byTop18: bucketize(a4Train, (e) => (e.inLiveTop18 ? 'TOP18' : 'OUTSIDE_TOP18'), ['TOP18', 'OUTSIDE_TOP18']),
  byMonthSignalAge: bucketize(a4Train, (e) => ymOf(e.execTs), [...new Set(a4Train.map((e) => ymOf(e.execTs)))].sort()),
  byScoreBand: bucketize(
    a4Train,
    (e) => (e.score < 72 ? '70_71.9' : e.score < 74 ? '72_73.9' : e.score < 76 ? '74_75.9' : '76+'),
    ['70_71.9', '72_73.9', '74_75.9', '76+']
  ),
  byMaeBucket: bucketize(
    a4Train,
    (e) => (e.t48.maePct > -3 ? '>-3%' : e.t48.maePct > -7 ? '-3_-7%' : e.t48.maePct > -12 ? '-7_-12%' : '<=-12%'),
    ['>-3%', '-3_-7%', '-7_-12%', '<=-12%']
  ),
  byHoldHours: bucketize(
    a4Train,
    (e) => (e.t48.holdMin <= 240 ? '<=4h' : e.t48.holdMin <= 1440 ? '4_24h' : e.t48.holdMin < 2880 ? '24_47.9h' : '48h_TIME'),
    ['<=4h', '4_24h', '24_47.9h', '48h_TIME']
  ),
  missingnessCounts: {
    oiChg4hNull: a4Train.filter((e) => e.oiChg4h == null).length,
    rImb1hNull: a4Train.filter((e) => e.rImb1h == null).length,
    fund8hEqNull: a4Train.filter((e) => e.fund8hEqBps == null).length,
    bbPct7dNull: a4Train.filter((e) => e.bbPct7d == null).length,
    flPctNull: a4Train.filter((e) => e.flPct == null).length,
    btcRet4hNull: a4Train.filter((e) => e.btcRet4h == null).length,
  },
  noteNotSavedInR1Events: ['z48h', 'distVwap24Atr', 'listingAgeDays', 'consecutiveDemandBars', 'oiUsd', 'retailPct', 'whaleRatio'],
};

// 2. Cap behavior & tie-break audit on A4_SMOOTH_EQ1H (TRAIN)
function auditCaps(evList, maxConcurrent = 10, fixedNotional = 100) {
  const sorted = [...evList].sort((a, b) => (a.execTs - b.execTs) || ((b.qv24 || 0) - (a.qv24 || 0)) || (a.sym < b.sym ? -1 : 1));
  const open = [];
  const accepted = [], skipConc = [], skipSame = [];
  let eq = 1000, peakReal = 1000, peakMtmApprox = 1000;
  let realKillN = null, realKillEq = null, mtmApproxKillN = null, mtmApproxEq = null;
  const closeUpTo = (ts) => {
    open.sort((a, b) => a.t48.exitTs - b.t48.exitTs);
    while (open.length && open[0].t48.exitTs <= ts) {
      const p = open.shift();
      eq += fixedNotional * (p.t48.netPnlPct / 100);
      if (eq > peakReal) peakReal = eq;
      if (realKillN == null && (eq <= 850 || ((peakReal - eq) / peakReal) >= 0.15)) {
        realKillN = accepted.length; realKillEq = r2(eq);
      }
    }
  };
  for (const tr of sorted) {
    closeUpTo(tr.execTs);
    // Conservative MAE-implied worst-case MTM snapshot proxy (actual R2 replay will mark exact 15m/1m!)
    const worstOpenUsd = open.reduce((s, p) => s + fixedNotional * ((p.t48.maePct || 0) / 100), 0);
    const mtmProxy = eq + worstOpenUsd;
    if (eq > peakMtmApprox) peakMtmApprox = eq;
    if (mtmApproxKillN == null && (mtmProxy <= 850 || ((peakMtmApprox - mtmProxy) / peakMtmApprox) >= 0.15)) {
      mtmApproxKillN = accepted.length; mtmApproxEq = r2(mtmProxy);
    }
    if (open.some((p) => p.sym === tr.sym)) { skipSame.push(tr); continue; }
    if (open.length >= maxConcurrent) { skipConc.push(tr); continue; }
    open.push(tr);
    accepted.push(tr);
  }
  closeUpTo(Number.MAX_SAFE_INTEGER);
  // Compare tie-break vs symbol ASC to measure qv24 DESC selection bias
  const sortedAsc = [...evList].sort((a, b) => (a.execTs - b.execTs) || (a.sym < b.sym ? -1 : 1));
  const open2 = [], acc2 = [];
  for (const tr of sortedAsc) {
    open2.sort((a, b) => a.t48.exitTs - b.t48.exitTs);
    while (open2.length && open2[0].t48.exitTs <= tr.execTs) open2.shift();
    if (open2.some((p) => p.sym === tr.sym) || open2.length >= maxConcurrent) continue;
    open2.push(tr); acc2.push(tr);
  }
  return {
    accepted: summarize(accepted),
    skippedConcurrent: summarize(skipConc),
    skippedSameSym: summarize(skipSame),
    tieBreakAltSymAsc: summarize(acc2),
    realizedKill15: { triggeredAtN: realKillN, eqAtKill: realKillEq },
    maeImpliedMtmKill15Proxy: { triggeredAtN: mtmApproxKillN, mtmProxyAtKill: mtmApproxEq, note: 'Lower-bound proxy assuming simultaneous open MAEs; exact synchronized MTM will run in R2 replay.' },
  };
}

// 3. Full-sample top_100 hindsight bias audit on EARLY_A4!
const e4Valid = earlyA4All.filter((e) => e.score != null && e.t48 && !e.t48.censored);
// R1 hindsight: sorts across ALL 18M simultaneously
const hindsightTop100 = [...e4Valid].sort((a, b) => (b.score - a.score) || (a.execTs - b.execTs)).slice(0, 100);
const hindsightCut = hindsightTop100.at(-1)?.score ?? null;
const hindsightBySplit = {
  TRAIN: summarize(hindsightTop100.filter((e) => e.split === 'TRAIN')),
  DEV: summarize(hindsightTop100.filter((e) => e.split === 'DEV')),
  HOLDOUT_INT: summarize(hindsightTop100.filter((e) => e.split === 'HOLDOUT_INT')),
};
// Causal TRAIN-frozen threshold: match rate 100 * (272/543) ≈ 50 trades on TRAIN ONLY -> freeze cut -> apply blind to DEV & HO!
const e4Train = e4Valid.filter((e) => e.split === 'TRAIN').sort((a, b) => (b.score - a.score) || (a.execTs - b.execTs));
const trainTargetK = Math.round(100 * (272 / 543)); // 50 trades
const causalTrainCut = e4Train[Math.min(trainTargetK - 1, e4Train.length - 1)]?.score ?? null;
const causalApply = {
  TRAIN: summarize(e4Valid.filter((e) => e.split === 'TRAIN' && e.score >= causalTrainCut)),
  DEV: summarize(e4Valid.filter((e) => e.split === 'DEV' && e.score >= causalTrainCut)),
  HOLDOUT_INT: summarize(e4Valid.filter((e) => e.split === 'HOLDOUT_INT' && e.score >= causalTrainCut)),
};
// Also check what top-50 looks like inside each split separately (score-distribution drift!)
const topBySplit = {};
for (const [sp, days] of [['TRAIN', 272], ['DEV', 120], ['HOLDOUT_INT', 147]]) {
  const k = Math.max(10, Math.round(100 * (days / 543)));
  const pool = e4Valid.filter((e) => e.split === sp).sort((a, b) => (b.score - a.score) || (a.execTs - b.execTs));
  topBySplit[sp] = { targetK: k, splitLocalCut: pool[k - 1]?.score ?? null, ...summarize(pool.slice(0, k)) };
}

const out = {
  generatedAtUtc: new Date().toISOString(),
  source: 'R1 results/18m_events.jsonl.gz (lightweight streaming, zero archive reads)',
  r1CountsTotal: { A4_SMOOTH_EQ1H: a4All.length, EARLY_A4: earlyA4All.length },
  censorAudit,
  a4TrainDissection: trainDissection,
  capBehaviorAuditTrain: auditCaps(a4Train),
  capBehaviorAuditAllDiagnostic: auditCaps(a4All.filter((e) => e.t48 && !e.t48.censored)),
  hindsightTop100Audit: {
    r1HindsightCutAcrossAll18m: hindsightCut,
    hindsightOverall: summarize(hindsightTop100),
    hindsightBySplit,
    causalTrainFrozenCut: causalTrainCut,
    causalTrainFrozenApplied: causalApply,
    splitLocalRateMatched: topBySplit,
    distributionDriftFinding: `TRAIN top-${trainTargetK} cut=${causalTrainCut} vs DEV=${topBySplit.DEV.splitLocalCut} vs HOLDOUT_INT=${topBySplit.HOLDOUT_INT.splitLocalCut}`,
  },
};

await fs.writeFile(path.join(R2_OUT, '01_train_dissection_and_audits.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify({
  trainOverall: trainDissection.overall,
  carryOnlyPctOfWinners: trainDissection.carryOnlyWinnersPctOfWinners,
  carryOnlySummary: trainDissection.carryOnlySummary,
  byExitReason: trainDissection.byExitReason,
  byChg24Stretch: trainDissection.byChg24Stretch,
  byBbPct7d: trainDissection.byBbPct7d,
  byDemandRImb1h: trainDissection.byDemandRImb1h,
  byFund8hEqBps: trainDissection.byFund8hEqBps,
  byLiquidityQv24: trainDissection.byLiquidityQv24,
  byTop18: trainDissection.byTop18,
  capTrain: out.capBehaviorAuditTrain,
  hindsightTop100Audit: out.hindsightTop100Audit,
  censorA4: censorAudit.A4,
}, null, 2));
