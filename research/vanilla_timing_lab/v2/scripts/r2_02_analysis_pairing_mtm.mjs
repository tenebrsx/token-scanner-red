/**
 * r2_02_analysis_pairing_mtm.mjs — Round 2 Signal-Only, Cohort Pairing, Hourly MTM Portfolio & Torture Suite
 *
 * Strictly consumes immutable `r2_01_*` outputs + `v2_harness.mjs`.
 * Preserves ALL Round 1 files untouched. Appends ALL evaluated arms (incl. failures) to experiment_registry.jsonl.
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import {
  M1, M15, HOUR, DAY,
  mean, std, med, pctile, r2, r3, r4,
  simulateMtmPortfolio, pairedDateBlockBootstrap, coinClusterBootstrapMean, episodeStats5d, makeRng,
} from '../v2_harness.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const V2 = path.join(LAB, 'v2');
const RES = path.join(V2, 'results');
const REGISTRY = path.join(LAB, 'experiment_registry.jsonl');

const D0 = Date.UTC(2025, 6, 1);
const D1 = Date.UTC(2026, 11, 25, 23, 59);

async function streamJsonl(fp, onLine) {
  const rl = readline.createInterface({ input: createReadStream(fp), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    onLine(JSON.parse(line));
  }
}

const r01Meta = JSON.parse(await fs.readFile(path.join(RES, 'r2_01_waterfall_and_status.json'), 'utf8'));
const priorRegLines = (await fs.readFile(REGISTRY, 'utf8')).trim().split('\n').filter(Boolean).length;

console.log(`Loading r2_01 outputs (prior registry trials = ${priorRegLines})...`);

// 1. Load hourly marks compactly: Map<sym, Map<hTs, [c, l, h]>>
const hourlyMarks = new Map();
let mkCnt = 0;
await streamJsonl(path.join(RES, 'r2_01_hourly_marks.jsonl'), ([sym, hTs, c, l, h]) => {
  let mp = hourlyMarks.get(sym);
  if (!mp) { mp = new Map(); hourlyMarks.set(sym, mp); }
  mp.set(hTs, [c, l, h]);
  mkCnt++;
});
console.log(`  Loaded ${mkCnt.toLocaleString()} hourly MTM bars across ${hourlyMarks.size} coins.`);

// 2. Load mobility episodes (UP8 & UP24, measurement-only!)
const epsUp8 = [];
const epsUp24 = [];
const epsBySymUp8 = new Map();
const epsBySymUp24 = new Map();
await streamJsonl(path.join(RES, 'r2_01_mob_up_episodes.jsonl'), (ep) => {
  if (ep.kind === 'UP8') {
    ep.epId = `U8:${ep.sym}:${ep.t0}`;
    epsUp8.push(ep);
    let a = epsBySymUp8.get(ep.sym); if (!a) { a = []; epsBySymUp8.set(ep.sym, a); }
    a.push(ep);
  } else {
    ep.epId = `U24:${ep.sym}:${ep.t0}`;
    epsUp24.push(ep);
    let a = epsBySymUp24.get(ep.sym); if (!a) { a = []; epsBySymUp24.set(ep.sym, a); }
    a.push(ep);
  }
});
for (const a of epsBySymUp8.values()) a.sort((x, y) => x.t0 - y.t0);
for (const a of epsBySymUp24.values()) a.sort((x, y) => x.t0 - y.t0);
console.log(`  Loaded episodes: UP8=${epsUp8.length.toLocaleString()}, UP24=${epsUp24.length.toLocaleString()}.`);

// 3. Load all emitted signals + outcomes
const byArm = new Map();
await streamJsonl(path.join(RES, 'r2_01_signals_outcomes.jsonl'), (s) => {
  let a = byArm.get(s.armId); if (!a) { a = []; byArm.set(s.armId, a); }
  a.push(s);
});
console.log(`  Loaded ${byArm.size} direct arms from r2_01_signals_outcomes.jsonl.`);

// 4. Load continuous pool (cooldown=0) and construct TRAIN-frozen thresholded arms!
const contPool = [];
await streamJsonl(path.join(RES, 'r2_01_dip_cont_candidates.jsonl'), (c) => {
  contPool.push(c);
});
console.log(`  Loaded ${contPool.length.toLocaleString()} R2_A3 continuous candidate bars.`);

// Helper: apply causal 6h per-symbol cooldown AFTER thresholding!
function applyCooldown(rows, cdMs = 6 * HOUR) {
  const sorted = [...rows].sort((a, b) => a.execTs - b.execTs || a.sym.localeCompare(b.sym));
  const lastBySym = new Map();
  const out = [];
  for (const r of sorted) {
    const p = lastBySym.get(r.sym);
    if (p !== undefined && r.execTs - p < cdMs) continue;
    lastBySym.set(r.sym, r.execTs);
    out.push(r);
  }
  return out;
}

// Convert continuous candidate record into standard signal record shape
function candToSig(c, armId) {
  const res = c.res || {};
  return {
    signalId: `${armId}:${c.sym}:${c.execTs}`,
    armId, sym: c.sym, dir: 1,
    barOpenTs: c.barOpenTs, decisionTs: c.decisionTs, execTs: c.execTs,
    score: c.score, missingFlags: c.missingFlags || [],
    qv24: c.qv24, tier: c.tier, atrPct: c.atrPct, chg24: c.chg24,
    btc24: c.btc24, flPct: c.flPct, grBrPct: c.grBrPct,
    frBps: c.frBps, oiChg4: c.oiChg4, rImb1: c.rImb1, takerShift: c.takerShift,
    inScan18: c.inScan18, ym: c.ym, split: c.split,
    holdMin: 2880, slFrac: 0.15, status: res.status,
    execPx: res.entryFillPx ?? null, rawEntryOpen: res.rawEntryOpen ?? null,
    entryFillPx: res.entryFillPx ?? null, exitTs: res.exitTs ?? null,
    reason: res.reason ?? null, gapAtMin: res.gapAtMin ?? null,
    priceRetPct: res.priceRetPct ?? null, grossPriceNoSlipPct: res.grossPriceNoSlipPct ?? null,
    fundingPct: res.fundingPct ?? null, fundingEvents: res.fundingEvents ?? 0,
    fundingStatus: res.fundingStatus ?? null, fundingProvenance: res.fundingProvenance ?? null,
    feePct: res.feePct ?? null, netPct: res.netPct ?? null,
    worstCaseNetPct: res.worstCaseNetPct ?? null, bestCaseNetPct: res.bestCaseNetPct ?? null,
    mfePct: res.mfePct ?? null, maePct: res.maePct ?? null,
    settlements: res.settlements ?? [],
    mk1m: c.mk?.m1 ?? {}, mk15p: c.mk?.p15 ?? {}, mkBtcAdj: c.mk?.btcAdj1m ?? {},
  };
}

// Find threshold on TRAIN ONLY such that cooldown-applied TRAIN count is closest to targetCount!
function findTrainThresh(pool, scoreFn, targetTrainCount) {
  const tr = pool.filter((x) => x.split === 'TRAIN');
  const vals = tr.map(scoreFn).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!vals.length || targetTrainCount <= 0) return Infinity;
  // Binary search on candidate quantile grid (200 points) for monotonic cooldown-applied count
  const uVals = [];
  for (let i = 0; i < 200; i++) uVals.push(vals[Math.floor((i / 199) * (vals.length - 1))]);
  const uniq = [...new Set(uVals)].sort((a, b) => a - b);
  let bestTh = uniq[0], bestDiff = Infinity, bestCnt = 0;
  let lo = 0, hi = uniq.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const th = uniq[mid];
    const cnt = applyCooldown(tr.filter((x) => scoreFn(x) >= th), 6 * HOUR).length;
    const diff = Math.abs(cnt - targetTrainCount);
    if (diff < bestDiff) { bestDiff = diff; bestTh = th; bestCnt = cnt; }
    if (cnt > targetTrainCount) lo = mid + 1;
    else if (cnt < targetTrainCount) hi = mid - 1;
    else break;
  }
  return { threshold: r4(bestTh), trainMatchedCnt: bestCnt, targetTrainCount };
}

// Note: normalize `entryFillPx` on direct arm signals from `execPx` for MTM simulator!
for (const arr of byArm.values()) {
  for (const s of arr) s.entryFillPx = s.execPx;
}

const a1Arr = byArm.get('R2_A1_DIP_FRNEG_BASE') || [];
const a2Arr = byArm.get('R2_A2_DIP_FRNEG_FL25_OIF') || [];
const ctrlA15Arr = byArm.get('R2_CTRL_A15_SL') || [];
const ctrl1hArr = byArm.get('R2_CTRL_EQ1H_SL_1H') || [];

const a1TrainN = a1Arr.filter((x) => x.split === 'TRAIN').length;
const a2TrainN = a2Arr.filter((x) => x.split === 'TRAIN').length;
const ctrlA15TrainN = ctrlA15Arr.filter((x) => x.split === 'TRAIN').length;

// Normalize R2_A4 confidence multiplier strictly using TRAIN mean!
const a4Arr = byArm.get('R2_A4_DIP_SOFT_OIF_SCALE') || [];
const a4TrainMults = a4Arr.filter((x) => x.split === 'TRAIN').map((x) => x.rawMult || 1.0);
const a4TrainMean = a4TrainMults.length ? mean(a4TrainMults) : 1.0;
for (const s of a4Arr) s.confMult = (s.rawMult || 1.0) / a4TrainMean;

// Construct TRAIN-frozen R2_A3 continuous score arms (ZERO peeking at DEV/HOLDOUT_INT!)
const derivedThresholds = { a4TrainMeanRawMult: r4(a4TrainMean) };
const makeContArm = (armId, scoreFn, targetTrainN) => {
  const thInfo = findTrainThresh(contPool, scoreFn, targetTrainN);
  derivedThresholds[armId] = thInfo;
  const sel = applyCooldown(contPool.filter((x) => scoreFn(x) >= thInfo.threshold), 6 * HOUR);
  byArm.set(armId, sel.map((c) => candToSig(c, armId)));
};

makeContArm('R2_A3_CONT_AT_A1FREQ', (c) => c.contScore, a1TrainN);
makeContArm('R2_A3_CONT_AT_A2FREQ', (c) => c.contScore, a2TrainN);
makeContArm('R2_A3_NOOI_AT_A1FREQ', (c) => c.contScoreNoOi, a1TrainN);
makeContArm('R2_A3_NOOI_AT_A2FREQ', (c) => c.contScoreNoOi, a2TrainN);
makeContArm('R2_A3_FLWLVL_AT_A1FREQ', (c) => c.contScoreFlowLvl, a1TrainN);
makeContArm('R2_A3_FLWLVL_AT_A2FREQ', (c) => c.contScoreFlowLvl, a2TrainN);
// Continuous score matching Control A15 frequency too!
makeContArm('R2_A3_CONT_AT_CTRL15FREQ', (c) => c.contScore, ctrlA15TrainN);

// Also construct TRAIN-frozen matched-frequency arms for R2_C1, R2_C2 (vs A1 and vs CTRL15!)
const makeMatchedDirect = (srcId, outId, targetTrainN) => {
  const src = byArm.get(srcId) || [];
  const tr = src.filter((x) => x.split === 'TRAIN').map((x) => x.score).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!tr.length || targetTrainN <= 0 || src.filter((x) => x.split === 'TRAIN').length <= targetTrainN) return;
  const th = tr[Math.max(0, tr.length - targetTrainN)];
  derivedThresholds[outId] = { threshold: r4(th), targetTrainCount: targetTrainN, src: srcId };
  byArm.set(outId, src.filter((x) => Number.isFinite(x.score) && x.score >= th).map((x) => ({ ...x, armId: outId, signalId: `${outId}:${x.sym}:${x.execTs}` })));
};
makeMatchedDirect('R2_C1_WATCH_DIP_RECLAIM', 'R2_C1_MATCH_A1FREQ', a1TrainN);
makeMatchedDirect('R2_C1_WATCH_DIP_RECLAIM', 'R2_C1_MATCH_CTRL15FREQ', ctrlA15TrainN);
makeMatchedDirect('R2_C2_WATCH_COIL_NOFLOOR', 'R2_C2_MATCH_A1FREQ', a1TrainN);
makeMatchedDirect('R2_B5_EQ1H_SC68_UNMASK', 'R2_B5_MATCH_CTRL15FREQ', ctrlA15TrainN);

// Cross-sectional universe comparison: top18 vs outside-top18 splits!
byArm.set('R2_A1_IN_TOP18', a1Arr.filter((x) => x.inScan18).map((x) => ({ ...x, armId: 'R2_A1_IN_TOP18' })));
byArm.set('R2_A1_OUTSIDE_TOP18', a1Arr.filter((x) => !x.inScan18).map((x) => ({ ...x, armId: 'R2_A1_OUTSIDE_TOP18' })));
byArm.set('R2_A2_IN_TOP18', a2Arr.filter((x) => x.inScan18).map((x) => ({ ...x, armId: 'R2_A2_IN_TOP18' })));
byArm.set('R2_A2_OUTSIDE_TOP18', a2Arr.filter((x) => !x.inScan18).map((x) => ({ ...x, armId: 'R2_A2_OUTSIDE_TOP18' })));
byArm.set('R2_A3_CONT_A1_IN_TOP18', (byArm.get('R2_A3_CONT_AT_A1FREQ') || []).filter((x) => x.inScan18).map((x) => ({ ...x, armId: 'R2_A3_CONT_A1_IN_TOP18' })));
byArm.set('R2_A3_CONT_A1_OUT_TOP18', (byArm.get('R2_A3_CONT_AT_A1FREQ') || []).filter((x) => !x.inScan18).map((x) => ({ ...x, armId: 'R2_A3_CONT_A1_OUT_TOP18' })));
byArm.set('R2_C1_IN_TOP18', (byArm.get('R2_C1_WATCH_DIP_RECLAIM') || []).filter((x) => x.inScan18).map((x) => ({ ...x, armId: 'R2_C1_IN_TOP18' })));
byArm.set('R2_C1_OUTSIDE_TOP18', (byArm.get('R2_C1_WATCH_DIP_RECLAIM') || []).filter((x) => !x.inScan18).map((x) => ({ ...x, armId: 'R2_C1_OUTSIDE_TOP18' })));

// Also include A2 vs A1 frequency-matched check (top-N R2_A1 by rImb1? Or by frBps?)
const a1FrSorted = a1Arr.filter((x) => x.split === 'TRAIN' && Number.isFinite(x.frBps)).map((x) => -x.frBps).sort((a, b) => a - b);
if (a1FrSorted.length > a2TrainN && a2TrainN > 0) {
  const thFr = a1FrSorted[a1FrSorted.length - a2TrainN];
  derivedThresholds['R2_A1_MOST_NEGFR_AT_A2FREQ'] = { thresholdNegFrBps: r4(thFr), targetTrainCount: a2TrainN };
  byArm.set('R2_A1_MOST_NEGFR_AT_A2FREQ', a1Arr.filter((x) => Number.isFinite(x.frBps) && -x.frBps >= thFr).map((x) => ({ ...x, armId: 'R2_A1_MOST_NEGFR_AT_A2FREQ' })));
}

// Compute TRAIN ATR% terciles from R2_CTRL_RAND_ELIG_L
const randTrainAtr = (byArm.get('R2_CTRL_RAND_ELIG_L') || []).filter((x) => x.split === 'TRAIN' && Number.isFinite(x.atrPct)).map((x) => x.atrPct);
const atrCut1 = pctile(randTrainAtr, 0.333) ?? 1.0;
const atrCut2 = pctile(randTrainAtr, 0.667) ?? 2.0;
const atrTier = (v) => (v == null ? 'MISSING' : v <= atrCut1 ? 'VOL_LOW' : v <= atrCut2 ? 'VOL_MID' : 'VOL_HIGH');
const btcRegime = (v) => (v == null ? 'MISSING' : v < -2 ? 'BTC_LT_-2' : v <= 2 ? 'BTC_-2_+2' : 'BTC_GT_+2');
const zDipTier = (s) => {
  if (!(Number.isFinite(s.chg24) && Number.isFinite(s.atrPct) && s.atrPct > 0)) return 'MISSING';
  const z = s.chg24 / (s.atrPct * Math.sqrt(96)); // 24h standardized move!
  return z <= -1.5 ? 'ZDIP_EXTREME' : z <= -0.75 ? 'ZDIP_MOD' : 'ZDIP_MILD';
};

// Episode mapping helper (maps EACH emitted signal to at most 1 active episode; keeps earliest signal per (arm, epId)!)
function mapArmToEpisodes(sigs, epsBySym, maxLagMin) {
  const epHit = new Map(); // epId -> { execTs, execPx, lagMin, spentPct, netPct, status }
  let matchedSigs = 0;
  for (const s of sigs) {
    const eps = epsBySym.get(s.sym);
    if (!eps) continue;
    // Binary search latest ep with t0 <= s.execTs
    let lo = 0, hi = eps.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (eps[m].t0 <= s.execTs) lo = m + 1; else hi = m; }
    const idx = lo - 1;
    if (idx < 0) continue;
    const ep = eps[idx];
    const lagMin = (s.execTs - ep.t0) / M1;
    if (lagMin < 0 || lagMin > maxLagMin) continue;
    matchedSigs++;
    const ePx = s.rawEntryOpen || s.execPx || ep.px0;
    const moveDenom = ep.peakPx - ep.px0;
    const spentPct = moveDenom > 0 ? ((ePx - ep.px0) / moveDenom) * 100 : null;
    const prev = epHit.get(ep.epId);
    if (!prev || s.execTs < prev.execTs) {
      epHit.set(ep.epId, { epId: ep.epId, execTs: s.execTs, execPx: ePx, px0: ep.px0, lagMin, spentPct, netPct: s.netPct, status: s.status });
    }
  }
  const vals = [...epHit.values()];
  const lags = vals.map((x) => x.lagMin);
  const spents = vals.map((x) => x.spentPct).filter((v) => Number.isFinite(v));
  const totalEps = epsBySym === epsBySymUp8 ? epsUp8.length : epsUp24.length;
  return {
    epHit,
    totalEps,
    captured: vals.length,
    recallPct: totalEps ? r2((vals.length / totalEps) * 100) : 0,
    precisionProxyPct: sigs.length ? r2((matchedSigs / sigs.length) * 100) : 0,
    early50Pct: totalEps ? r2((vals.filter((x) => x.spentPct != null && x.spentPct <= 50).length / totalEps) * 100) : 0,
    lagP10: r2(pctile(lags, 0.1)),
    lagP50: r2(med(lags)),
    lagP90: r2(pctile(lags, 0.9)),
    spentP10: r2(pctile(spents, 0.1)),
    spentP50: r2(med(spents)),
    spentP90: r2(pctile(spents, 0.9)),
  };
}

// Paired bootstrap on array of deltas
function bootMeanCi(arr, B = 2000, seed = 9191) {
  if (arr.length < 5) return { mean: r2(mean(arr)), med: r2(med(arr)), ci95: [null, null] };
  const rnd = makeRng(seed);
  const bm = [];
  for (let b = 0; b < B; b++) {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[Math.floor(rnd() * arr.length)];
    bm.push(s / arr.length);
  }
  return { mean: r2(mean(arr)), med: r2(med(arr)), ci95: [r2(pctile(bm, 0.025)), r2(pctile(bm, 0.975))] };
}

function comparePaired(chalMap, ctrlMap, label) {
  const bothLags = [], bothPxAdv = [], bothNetDiff = [];
  const chalOnlyNets = [], ctrlOnlyNets = [];
  let both = 0, ctrlOnly = 0, chalOnly = 0;
  for (const [epId, c] of chalMap.entries()) {
    const b = ctrlMap.get(epId);
    if (b) {
      both++;
      bothLags.push(c.lagMin - b.lagMin); // negative => challenger is EARLIER!
      bothPxAdv.push(((b.execPx - c.execPx) / b.execPx) * 100); // positive => challenger bought CHEAPER!
      if (Number.isFinite(c.netPct) && Number.isFinite(b.netPct)) bothNetDiff.push(c.netPct - b.netPct);
    } else {
      chalOnly++;
      if (Number.isFinite(c.netPct)) chalOnlyNets.push(c.netPct);
    }
  }
  for (const [epId, b] of ctrlMap.entries()) {
    if (!chalMap.has(epId)) {
      ctrlOnly++;
      if (Number.isFinite(b.netPct)) ctrlOnlyNets.push(b.netPct);
    }
  }
  const lagB = bootMeanCi(bothLags, 2000, 1234);
  const pxB = bootMeanCi(bothPxAdv, 2000, 5678);
  return {
    vs: label,
    both, ctrlOnly, chalOnly,
    pairedLagDeltaMin: {
      ...lagB, p10: r2(pctile(bothLags, 0.1)), p90: r2(pctile(bothLags, 0.9)),
      pctEarlier: both ? r2((bothLags.filter((x) => x < 0).length / both) * 100) : null,
      pctSame: both ? r2((bothLags.filter((x) => x === 0).length / both) * 100) : null,
    },
    pairedPxAdvPct: {
      ...pxB,
      pctCheaper: both ? r2((bothPxAdv.filter((x) => x > 0).length / both) * 100) : null,
    },
    pairedNetDiffAvgPct: r3(mean(bothNetDiff)),
    chalOnlyExecN: chalOnlyNets.length,
    chalOnlyAvgPct: r3(mean(chalOnlyNets)),
    ctrlOnlyExecN: ctrlOnlyNets.length,
    ctrlOnlyAvgPct: r3(mean(ctrlOnlyNets)),
  };
}

// Compute breakdown map for any grouping fn
function groupStats(execTrades, fn) {
  const mp = new Map();
  for (const t of execTrades) {
    const k = fn(t);
    let a = mp.get(k); if (!a) { a = []; mp.set(k, a); }
    a.push(t);
  }
  const out = {};
  for (const [k, a] of [...mp.entries()].sort()) {
    const nets = a.map((x) => x.netPct);
    const w = nets.filter((v) => v > 0).reduce((s, v) => s + v, 0);
    const ls = Math.abs(nets.filter((v) => v <= 0).reduce((s, v) => s + v, 0));
    out[k] = {
      n: a.length,
      wr: r2((nets.filter((v) => v > 0).length / a.length) * 100),
      avgPct: r3(mean(nets)),
      pctPF: r2(ls > 0 ? w / ls : w > 0 ? 99 : 0),
      btcAdj24h: r3(mean(a.map((x) => x.mkBtcAdj?.[1440]).filter((v) => Number.isFinite(v)))),
    };
  }
  return out;
}

// Markouts summary separating exact 1m vs 15m proxy & BTC-adjusted excess!
const MK_KEYS = [1, 5, 15, 60, 240, 480, 1440, 2880];
function summarizeMarkouts(execTrades) {
  const exact1m = {}, proxy15Cnt = {}, btcAdj1m = {}, btcAdjN = {};
  for (const hm of MK_KEYS) {
    const v1 = execTrades.map((t) => t.mk1m?.[hm]).filter((v) => Number.isFinite(v));
    const vP = execTrades.map((t) => t.mk15p?.[hm]).filter((v) => Number.isFinite(v));
    const vB = execTrades.map((t) => t.mkBtcAdj?.[hm]).filter((v) => Number.isFinite(v));
    exact1m[hm] = v1.length ? { n: v1.length, mean: r3(mean(v1)), med: r3(med(v1)) } : { n: 0, mean: null, med: null };
    proxy15Cnt[hm] = vP.length;
    btcAdj1m[hm] = vB.length ? { n: vB.length, mean: r3(mean(vB)), med: r3(med(vB)) } : { n: 0, mean: null, med: null };
    btcAdjN[hm] = vB.length;
  }
  return { exact1m, proxy15Cnt, btcAdj1m };
}

// Leave-one-out summaries (re-simmed through simulateMtmPortfolio!)
function runLoo(execTrades, baseClosed, nTrials, baseOpts) {
  const syms = [...new Set(baseClosed.map((x) => x.sym))];
  const months = [...new Set(baseClosed.map((x) => { const d = new Date(x.execTs); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; }))].sort();
  // Only run full symbol LOO when feasible (<= 150 symbols, else top 25 most impactful symbols by |netUsd| + bottom 10!)
  const symImpact = new Map();
  for (const c of baseClosed) symImpact.set(c.sym, (symImpact.get(c.sym) || 0) + Math.abs(c.netUsd));
  const looSyms = syms.length <= 80 ? syms : [...symImpact.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map((x) => x[0]);
  const symRes = looSyms.map((s) => {
    const p = simulateMtmPortfolio(execTrades, { ...baseOpts, dropSyms: new Set([s]), nTrialsForDsr: nTrials });
    return { sym: s, eq: p.finalEq, sr: p.srAnn };
  });
  symRes.sort((a, b) => a.eq - b.eq);
  const monRes = months.map((m) => {
    const [yy, mm] = m.split('-').map(Number);
    const ms0 = Date.UTC(yy, mm - 1, 1), ms1 = Date.UTC(yy, mm, 1);
    const filtered = execTrades.filter((t) => !(t.execTs >= ms0 && t.execTs < ms1));
    const p = simulateMtmPortfolio(filtered, { ...baseOpts, nTrialsForDsr: nTrials });
    return { ym: m, eq: p.finalEq, sr: p.srAnn };
  });
  monRes.sort((a, b) => a.eq - b.eq);
  // Leave-one-14d-block-out
  const blkRes = [];
  for (let bs = D0; bs < D1; bs += 14 * DAY) {
    const be = bs + 14 * DAY;
    const filtered = execTrades.filter((t) => !(t.execTs >= bs && t.execTs < be));
    if (filtered.length === execTrades.length) continue;
    const p = simulateMtmPortfolio(filtered, { ...baseOpts, nTrialsForDsr: nTrials });
    blkRes.push({ start: new Date(bs).toISOString().slice(0, 10), eq: p.finalEq, sr: p.srAnn });
  }
  blkRes.sort((a, b) => a.eq - b.eq);
  return {
    symbolLOO: { checked: looSyms.length, totalCoins: syms.length, worst: symRes[0] || null, medEq: r2(med(symRes.map((x) => x.eq))), best: symRes[symRes.length - 1] || null },
    monthLOO: { checked: monRes.length, worst: monRes[0] || null, medEq: r2(med(monRes.map((x) => x.eq))), best: monRes[monRes.length - 1] || null },
    block14dLOO: { checked: blkRes.length, worst: blkRes[0] || null, medEq: r2(med(blkRes.map((x) => x.eq))), best: blkRes[blkRes.length - 1] || null },
  };
}

// Ordered list of arms to evaluate
const orderedArmIds = [
  'R2_CTRL_RAND_ELIG_L',
  'R2_CTRL_A15_SL',
  'R2_CTRL_A15_TOP18',
  'R2_CTRL_A15_SL_REALCVD',
  'R2_CTRL_EQ1H_SL_1H',
  'R2_ALT_FRNEG_ONLY',
  'R2_ALT_DIP_ONLY',
  'R2_ALT_DIP_CLV',
  'R2_ALT_FLOW_ONLY',
  'R2_ALT_COIL_NOFLOOR',
  'R2_A1_DIP_FRNEG_BASE',
  'R2_A2_DIP_FRNEG_FL25_OIF',
  'R2_A1_MOST_NEGFR_AT_A2FREQ',
  'R2_A4_DIP_SOFT_OIF_SCALE',
  'R2_A3_CONT_AT_A1FREQ',
  'R2_A3_CONT_AT_A2FREQ',
  'R2_A3_CONT_AT_CTRL15FREQ',
  'R2_A3_NOOI_AT_A1FREQ',
  'R2_A3_NOOI_AT_A2FREQ',
  'R2_A3_FLWLVL_AT_A1FREQ',
  'R2_A3_FLWLVL_AT_A2FREQ',
  'R2_A1_IN_TOP18',
  'R2_A1_OUTSIDE_TOP18',
  'R2_A2_IN_TOP18',
  'R2_A2_OUTSIDE_TOP18',
  'R2_A3_CONT_A1_IN_TOP18',
  'R2_A3_CONT_A1_OUT_TOP18',
  'R2_B1_EQ1H_BASE',
  'R2_B2_EQ1H_UNMASK',
  'R2_B3_EQ1H_FAST_BOS',
  'R2_B4_EQ1H_SC70',
  'R2_B5_EQ1H_SC68_UNMASK',
  'R2_B5_MATCH_CTRL15FREQ',
  'R2_C1_WATCH_DIP_RECLAIM',
  'R2_C1_MATCH_A1FREQ',
  'R2_C1_MATCH_CTRL15FREQ',
  'R2_C1_IN_TOP18',
  'R2_C1_OUTSIDE_TOP18',
  'R2_C2_WATCH_COIL_NOFLOOR',
  'R2_C2_MATCH_A1FREQ',
  'R2_C3_WATCH_FR_SQUEEZE',
  'R2_EX_CAP_1H_EQ15',
].filter((id) => byArm.has(id));

const nTrialsTotal = priorRegLines + orderedArmIds.length;
console.log(`Evaluating ${orderedArmIds.length} arms (cumulative DSR trials N = ${nTrialsTotal})...`);

// Pre-map reference controls for pairing & paired block bootstrap!
const baseOpts = { D0, D1, hourlyMarksBySym: hourlyMarks, startCash: 1000, slotFrac: 0.10, maxConc: 10, maxGrossLev: 1.0, feeOneWayBps: 5, nTrialsForDsr: nTrialsTotal };
const stripPort = (p) => ({
  n: p.n, finalEq: p.finalEq, returnPct: p.returnPct,
  realizedPriceUsd: p.realizedPriceUsd, realizedFundingUsd: p.realizedFundingUsd, totalFeesUsd: p.totalFeesUsd,
  reconcileDiffUsd: p.reconcileDiffUsd,
  wrPct: p.wrPct, dollarPF: p.dollarPF, pctPF: p.pctPF,
  avgPct: p.avgPct, medPct: p.medPct, avgUsd: p.avgUsd,
  maxDDcPct: p.maxDDcPct, maxDDwPct: p.maxDDwPct,
  srAnn: p.srAnn, dsrProb: p.dsrProb, dsrPct: p.dsrPct, turnoverX: p.turnoverX,
  killed: p.killed, killedAt: p.killedAt,
});

// Precompute reference episode maps & daily returns
const refIds = ['R2_CTRL_RAND_ELIG_L', 'R2_CTRL_A15_SL', 'R2_CTRL_EQ1H_SL_1H', 'R2_A1_DIP_FRNEG_BASE'];
const refPort = {};
const refEp8 = {};
const refEp24 = {};
for (const rid of refIds) {
  const arr = byArm.get(rid) || [];
  refPort[rid] = simulateMtmPortfolio(arr, baseOpts);
  refEp8[rid] = mapArmToEpisodes(arr, epsBySymUp8, 480);
  refEp24[rid] = mapArmToEpisodes(arr, epsBySymUp24, 1440);
}

const results = [];
const regLines = [];

for (const armId of orderedArmIds) {
  const allSigs = byArm.get(armId) || [];
  const execSigs = allSigs.filter((x) => x.status === 'EXECUTED');
  const gapSigs = allSigs.filter((x) => x.status === 'CENSORED_GAP');
  const endSigs = allSigs.filter((x) => x.status === 'CENSORED_END');
  const noFillSigs = allSigs.filter((x) => x.status === 'NO_FILL_DATA');

  // Signal-only stats & worst/best censored bounds
  const nets = execSigs.map((x) => x.netPct);
  const wPct = nets.filter((v) => v > 0).reduce((s, v) => s + v, 0);
  const lPct = Math.abs(nets.filter((v) => v <= 0).reduce((s, v) => s + v, 0));
  const worstBlended = [...nets, ...gapSigs.map((x) => x.worstCaseNetPct).filter((v) => Number.isFinite(v))];
  const bestBlended = [...nets, ...gapSigs.map((x) => x.bestCaseNetPct).filter((v) => Number.isFinite(v))];
  const clBoot = coinClusterBootstrapMean(execSigs, { B: 2000, seed: 3001 + orderedArmIds.indexOf(armId) });
  const epCl = episodeStats5d(execSigs);
  const mkSum = summarizeMarkouts(execSigs);

  // Episode capture & paired comparisons (ALL emitted signals — independent of future fill status!)
  const ep8 = mapArmToEpisodes(allSigs, epsBySymUp8, 480);
  const ep24 = mapArmToEpisodes(allSigs, epsBySymUp24, 1440);
  const pairing8 = {
    vsCtrlA15: comparePaired(ep8.epHit, refEp8['R2_CTRL_A15_SL'].epHit, 'R2_CTRL_A15_SL'),
    vsCtrl1h: comparePaired(ep8.epHit, refEp8['R2_CTRL_EQ1H_SL_1H'].epHit, 'R2_CTRL_EQ1H_SL_1H'),
    vsA1: comparePaired(ep8.epHit, refEp8['R2_A1_DIP_FRNEG_BASE'].epHit, 'R2_A1_DIP_FRNEG_BASE'),
  };
  const pairing24 = {
    vsCtrlA15: comparePaired(ep24.epHit, refEp24['R2_CTRL_A15_SL'].epHit, 'R2_CTRL_A15_SL'),
    vsA1: comparePaired(ep24.epHit, refEp24['R2_A1_DIP_FRNEG_BASE'].epHit, 'R2_A1_DIP_FRNEG_BASE'),
  };

  // True Hourly MTM Portfolio
  const portMode = armId === 'R2_A4_DIP_SOFT_OIF_SCALE' ? 'confidence_scale' : 'fixed_frac';
  const portBase = simulateMtmPortfolio(execSigs, { ...baseOpts, mode: portMode });
  const portKill15 = simulateMtmPortfolio(execSigs, { ...baseOpts, mode: portMode, killDdPct: 15 });
  const port012 = simulateMtmPortfolio(execSigs, { ...baseOpts, mode: portMode, extraRtFeePct: -0.28, extraSlSlipPct: -1.5 });
  const port2x = simulateMtmPortfolio(execSigs, { ...baseOpts, mode: portMode, extraRtFeePct: 0.40, extraSlSlipPct: 2.0 });

  // Top-5% trades ($ and %) & top-5% calendar days ($) & top-10 coins re-simulated!
  const closedSortedUsd = [...portBase.closed].sort((a, b) => b.netUsd - a.netUsd);
  const closedSortedPct = [...portBase.closed].sort((a, b) => b.netPctEff - a.netPctEff);
  const k5Tr = Math.ceil(closedSortedUsd.length * 0.05);
  const dropTop5Usd = new Set(closedSortedUsd.slice(0, k5Tr).map((x) => x.signalId));
  const dropTop5Pct = new Set(closedSortedPct.slice(0, k5Tr).map((x) => x.signalId));
  const dayArr = [...portBase.dayPnlUsd.entries()].sort((a, b) => b[1] - a[1]);
  const k5Day = Math.ceil(dayArr.length * 0.05);
  const dropTop5Days = new Set(dayArr.slice(0, k5Day).map((x) => x[0]));
  const coinArr = [...portBase.symPnlUsd.entries()].sort((a, b) => b[1] - a[1]);
  const dropTop10Coins = new Set(coinArr.slice(0, 10).map((x) => x[0]));

  const portExTop5Usd = simulateMtmPortfolio(execSigs, { ...baseOpts, mode: portMode, dropTradeIds: dropTop5Usd });
  const portExTop5Pct = simulateMtmPortfolio(execSigs, { ...baseOpts, mode: portMode, dropTradeIds: dropTop5Pct });
  const portExTop5Days = simulateMtmPortfolio(execSigs, { ...baseOpts, mode: portMode, dropDays: dropTop5Days });
  const portExTop10Coins = simulateMtmPortfolio(execSigs, { ...baseOpts, mode: portMode, dropSyms: dropTop10Coins });

  // Matched-date paired block bootstraps
  const bootVsRand = pairedDateBlockBootstrap(portBase.dailyRets, refPort['R2_CTRL_RAND_ELIG_L'].dailyRets, { B: 5000, blockLen: 14, seed: 7001 });
  const bootVsCtrlA15 = pairedDateBlockBootstrap(portBase.dailyRets, refPort['R2_CTRL_A15_SL'].dailyRets, { B: 5000, blockLen: 14, seed: 7002 });
  const bootVsCtrl1h = pairedDateBlockBootstrap(portBase.dailyRets, refPort['R2_CTRL_EQ1H_SL_1H'].dailyRets, { B: 5000, blockLen: 14, seed: 7003 });
  const bootVsA1 = pairedDateBlockBootstrap(portBase.dailyRets, refPort['R2_A1_DIP_FRNEG_BASE'].dailyRets, { B: 5000, blockLen: 14, seed: 7004 });

  // LOO only on key arms (controls, alternatives, top families) to keep runtime snappy (~20-40s!)
  const doLoo = [
    'R2_CTRL_A15_SL', 'R2_CTRL_EQ1H_SL_1H',
    'R2_A1_DIP_FRNEG_BASE', 'R2_A2_DIP_FRNEG_FL25_OIF', 'R2_A4_DIP_SOFT_OIF_SCALE',
    'R2_A3_CONT_AT_A1FREQ', 'R2_A3_CONT_AT_A2FREQ', 'R2_A3_NOOI_AT_A1FREQ', 'R2_A3_NOOI_AT_A2FREQ',
    'R2_B2_EQ1H_UNMASK', 'R2_B5_EQ1H_SC68_UNMASK', 'R2_C1_WATCH_DIP_RECLAIM', 'R2_C1_MATCH_A1FREQ',
  ].includes(armId);
  const loo = doLoo ? runLoo(execSigs, portBase.closed, nTrialsTotal, { ...baseOpts, mode: portMode }) : null;

  // Breakdowns
  const bySplit = groupStats(execSigs, (x) => x.split);
  const byTier = groupStats(execSigs, (x) => x.tier);
  const byAtr = groupStats(execSigs, (x) => atrTier(x.atrPct));
  const byBtc = groupStats(execSigs, (x) => btcRegime(x.btc24));
  const byZDip = groupStats(execSigs, (x) => zDipTier(x));
  const byMonth = groupStats(execSigs, (x) => x.ym);
  const monVals = Object.values(byMonth);
  const posMonths = `${monVals.filter((x) => x.avgPct > 0).length}/${monVals.length}`;

  const missingStats = {
    noOi: allSigs.filter((x) => x.missingFlags?.includes('NO_OI')).length,
    noBtc: allSigs.filter((x) => x.missingFlags?.includes('NO_BTC')).length,
    noBr: allSigs.filter((x) => x.missingFlags?.includes('NO_BREADTH')).length,
    noFr: allSigs.filter((x) => x.missingFlags?.includes('NO_FUNDING')).length,
    provTradePxFund: execSigs.filter((x) => x.fundingProvenance === 'PROVISIONAL_TRADE_PX_FUNDING').length,
    missFundHist: execSigs.filter((x) => x.fundingStatus === 'MISSING_FUNDING_HISTORY').length,
    missSettleMark: execSigs.filter((x) => x.fundingStatus === 'MISSING_SETTLEMENT_MARK').length,
  };

  const row = {
    armId,
    priorMiningFlag: 'PREVIOUSLY_MINED_18M_PH156_212',
    counts: { emitted: allSigs.length, executed: execSigs.length, censoredGap: gapSigs.length, censoredEnd: endSigs.length, noFillData: noFillSigs.length },
    missingStats,
    signalOnly: {
      n: execSigs.length,
      wrPct: execSigs.length ? r2((nets.filter((v) => v > 0).length / execSigs.length) * 100) : 0,
      avgPct: r3(mean(nets)),
      medPct: r3(med(nets)),
      pctPF: r2(lPct > 0 ? wPct / lPct : wPct > 0 ? 99 : 0),
      avgPriceRetPct: r3(mean(execSigs.map((x) => x.priceRetPct))),
      avgGrossNoSlipPct: r3(mean(execSigs.map((x) => x.grossPriceNoSlipPct))),
      avgFundPct: r3(mean(execSigs.map((x) => x.fundingPct))),
      avgFeePct: r3(mean(execSigs.map((x) => x.feePct))),
      avgMfePct: r3(mean(execSigs.map((x) => x.mfePct))),
      avgMaePct: r3(mean(execSigs.map((x) => x.maePct))),
      worstCaseGapBlendedAvgPct: r3(mean(worstBlended)),
      bestCaseGapBlendedAvgPct: r3(mean(bestBlended)),
      coinCluster: clBoot,
      epCluster5d: epCl,
      markouts: mkSum,
    },
    episodes: {
      UP8: { totalEps: ep8.totalEps, captured: ep8.captured, recallPct: ep8.recallPct, precisionProxyPct: ep8.precisionProxyPct, early50Pct: ep8.early50Pct, lagP10: ep8.lagP10, lagP50: ep8.lagP50, lagP90: ep8.lagP90, spentP10: ep8.spentP10, spentP50: ep8.spentP50, spentP90: ep8.spentP90 },
      UP24: { totalEps: ep24.totalEps, captured: ep24.captured, recallPct: ep24.recallPct, precisionProxyPct: ep24.precisionProxyPct, early50Pct: ep24.early50Pct, lagP10: ep24.lagP10, lagP50: ep24.lagP50, lagP90: ep24.lagP90, spentP10: ep24.spentP10, spentP50: ep24.spentP50, spentP90: ep24.spentP90 },
      pairingUP8: pairing8,
      pairingUP24: pairing24,
    },
    mtmPort: stripPort(portBase),
    kill15: { finalEq: portKill15.finalEq, killed: portKill15.killed, killedAt: portKill15.killedAt, maxDDwPct: portKill15.maxDDwPct, srAnn: portKill15.srAnn },
    stress: {
      p012Parity: { eq: port012.finalEq, dollarPF: port012.dollarPF, sr: port012.srAnn },
      s2xFriction: { eq: port2x.finalEq, dollarPF: port2x.dollarPF, avgPct: port2x.avgPct, sr: port2x.srAnn, maxDDw: port2x.maxDDwPct },
      exTop5TradesUsd: { dropped: k5Tr, eq: portExTop5Usd.finalEq, avgPct: portExTop5Usd.avgPct, dollarPF: portExTop5Usd.dollarPF, sr: portExTop5Usd.srAnn },
      exTop5TradesPct: { dropped: k5Tr, eq: portExTop5Pct.finalEq, avgPct: portExTop5Pct.avgPct, dollarPF: portExTop5Pct.dollarPF, sr: portExTop5Pct.srAnn },
      exTop5DaysUsd: { dropped: k5Day, eq: portExTop5Days.finalEq, avgPct: portExTop5Days.avgPct, dollarPF: portExTop5Days.dollarPF, sr: portExTop5Days.srAnn },
      exTop10Coins: { droppedCoins: [...dropTop10Coins], eq: portExTop10Coins.finalEq, avgPct: portExTop10Coins.avgPct, dollarPF: portExTop10Coins.dollarPF, sr: portExTop10Coins.srAnn },
      loo,
    },
    bootstrap: { vsRand: bootVsRand, vsCtrlA15: bootVsCtrlA15, vsCtrl1h: bootVsCtrl1h, vsA1: bootVsA1 },
    breakdowns: { bySplit, byTier, byAtr, byBtc, byZDip, posMonths, byMonth },
  };
  results.push(row);

  regLines.push(JSON.stringify({
    stage: 'R2_V2_MTM_STRONG_LONG',
    id: armId,
    dir: 'LONG',
    priorMining: '18M_MINED_PH156_212',
    counts: row.counts,
    rawAvg: row.signalOnly.avgPct,
    worstGapAvg: row.signalOnly.worstCaseGapBlendedAvgPct,
    btcAdj24h: row.signalOnly.markouts.btcAdj1m[1440]?.mean ?? null,
    mtm: row.mtmPort,
    kill15: row.kill15,
    stress: {
      s2xEq: row.stress.s2xFriction.eq,
      ex5UsdEq: row.stress.exTop5TradesUsd.eq,
      ex5PctEq: row.stress.exTop5TradesPct.eq,
      ex5DayEq: row.stress.exTop5DaysUsd.eq,
      ex10Eq: row.stress.exTop10Coins.eq,
    },
    epUP8: row.episodes.UP8,
    pairedVsA15_lagMed: pairing8.vsCtrlA15.pairedLagDeltaMin.med,
    pairedVsA15_both: pairing8.vsCtrlA15.both,
    epCluster: epCl,
    coinCluster: clBoot,
    bootVsRand,
    bootVsCtrlA15,
    posMonths,
    loggedAt: new Date().toISOString(),
  }));

  console.log(
    `  ${armId.padEnd(28)} em=${String(allSigs.length).padStart(5)} ex=${String(execSigs.length).padStart(5)} gap=${String(gapSigs.length).padStart(3)} ` +
    `avg=${String(row.signalOnly.avgPct).padStart(6)}% BTCa24=${String(row.signalOnly.markouts.btcAdj1m[1440]?.mean ?? 'na').padStart(6)}% ` +
    `Eq=$${String(portBase.finalEq).padStart(7)} dPF=${String(portBase.dollarPF).padStart(4)} pPF=${String(portBase.pctPF).padStart(4)} ` +
    `DDc=${String(portBase.maxDDcPct).padStart(5)}% DDw=${String(portBase.maxDDwPct).padStart(5)}% SR=${String(portBase.srAnn).padStart(5)} DSR=${String(portBase.dsrPct).padStart(5)}% ` +
    `rec=${String(ep8.recallPct).padStart(4)}% lag=${String(ep8.lagP50).padStart(4)}m EX10=$${String(portExTop10Coins.finalEq).padStart(7)} kill=${portKill15.killed ? 'Y' : 'N'}`
  );
}

// Save outputs & append to experiment registry!
const outPayload = {
  generatedAt: new Date().toISOString(),
  priorRegistryTrials: priorRegLines,
  newArmsEvaluated: orderedArmIds.length,
  totalTrialsForDsr: nTrialsTotal,
  atrCutsTrain: { atrCut1: r3(atrCut1), atrCut2: r3(atrCut2) },
  derivedThresholds,
  waterfall: r01Meta.waterfall,
  mobCounts: r01Meta.mobCounts,
  results,
};
await fs.writeFile(path.join(RES, 'r2_02_full_report_data.json'), JSON.stringify(outPayload, null, 2));
await fs.appendFile(REGISTRY, regLines.join('\n') + '\n');

console.log(`\nDONE! Wrote v2/results/r2_02_full_report_data.json & appended ${regLines.length} arms to experiment_registry.jsonl (total N=${priorRegLines + regLines.length}).`);
