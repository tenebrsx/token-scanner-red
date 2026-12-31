/**
 * run_short_lab_r6.mjs — Memory-Safe Streaming Runner for Strong Short Lab R6.
 *
 * Reads local ~/token_scanner_cache/hires_s3 (26 dirs, 4,649 pre-cutoff coin-day files, May–Dec 2026)
 * strictly sequentially (1 coin in memory at a time), ZERO heavy checkpoints, <=512MB heap / <=740MB RSS.
 * ZERO network calls, ZERO writes outside research/vanilla_timing_lab/short_lab_r6/,
 * ZERO post-2026-12-29T12:28:00Z (08:28 AST) reads.
 *
 * Usage:
 *   nice -n 15 node --max-old-space-size=512 \
 *     research/vanilla_timing_lab/short_lab_r6/run_short_lab_r6.mjs --headroom-verified
 */
import fs from 'node:fs/promises';
import { statfsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  CUTOFF_MS, M1, M15, HOUR, DAY, R6_TRIAL_COUNTS,
  r2, r3, r4, pct, mean, std, median, ymOf,
  isExcludedLongSym, makeRng,
  mergeFundingVaults, lastFundingBpsAsOf, computeRollingBeta,
  liqTierR3, btcRegR3, volTierR6,
  isValidBookTupleStrict,
  computeFirstHitShortBarrier, simulateShortContiguous1m, simulateShortPortfolio1x,
  evaluateH1MirrorAskAbsorp, evaluateH2AggAskRecoveryRev,
  dayBlockCiAndAdjShort, removeTop5PctMean,
  fitHuberRidgeFold, predictLinearFold, regressionDiagnostics,
  fitTrainZScaler, zClip,
  fitL2LogRegFold, predictL2LogRegFold, calibrationStats,
  episodeAndLeadStats, matchPoolExactTsLiqVolReg,
} from './lib_short_lab_r6.mjs';

if (!process.argv.includes('--headroom-verified')) {
  console.error('REFUSED: pass --headroom-verified after confirming host guards (disk>=10GiB, mem>=30%, swap>=1GiB, 3040/3043 healthy, no competing heavy jobs).');
  process.exit(2);
}

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const R6 = path.join(ROOT, 'research/vanilla_timing_lab/short_lab_r6');
const OUT = path.join(R6, 'results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const HIRES = path.join(CACHE, 'hires_s3');
const FDIR_M7 = path.join(CACHE, 'mega_7y/funding');
const FDIR_HM = path.join(HIRES, '_funding_monthly');
const VAULT_FDIRS = [
  'token_scanner_2025_h2/funding',
  'token_scanner_2026_h1/funding',
  'token_scanner_90d_oos/funding',
  'token_scanner_90d/funding',
];
const BTC_15M_VAULTS = [
  'token_scanner_2026_h1/klines15m/BTCUSDT.json',
  'token_scanner_90d_oos/klines15m/BTCUSDT.json',
  'token_scanner_90d/klines15m/BTCUSDT.json',
];

const M5 = 5 * M1;
const D0 = Date.UTC(2026, 4, 15, 0, 0, 0);
const D1 = Date.UTC(2026, 11, 25, 23, 59, 0);
const DEDUP_MS = 12 * HOUR;
const E1 = { maxHoldMin: 2880, slFrac: 0.15, tpFrac: null };
const E2 = { maxHoldMin: 1440, slFrac: 0.08, tpFrac: 0.16 };

// Purged 48h expanding walk-forward folds (48h covers full E1 hold window!)
const FOLDS = [
  { name: 'F1', trEnd: Date.UTC(2026, 7, 16), teStart: Date.UTC(2026, 7, 18), teEnd: Date.UTC(2026, 9, 16) },
  { name: 'F2', trEnd: Date.UTC(2026, 9, 16), teStart: Date.UTC(2026, 9, 18), teEnd: CUTOFF_MS },
];

const FEAT_NAMES = [
  'res72s4', 'ret4h', 'chg24', 'distEma16Pct', 'atr15mPct', 'bbPct7d',
  'takerImb15m', 'oiBaseChg4h', 'frBps', 'premClosePct',
  'logDepth02Ratio', 'obi02Prev15', 'obi1Slope15',
];
const SIMPLE_IDX = [11, 10, 4, 6, 8, 9]; // obi02Prev15, logDepth02Ratio, atr15mPct, takerImb15m, frBps, premClosePct

function checkRes(tag) {
  const mu = process.memoryUsage();
  const rssMb = Math.round(mu.rss / 1048576);
  const heapMb = Math.round(mu.heapUsed / 1048576);
  const st = statfsSync('/');
  const freeGiB = Number(((st.bavail * st.bsize) / (1024 ** 3)).toFixed(2));
  if (rssMb > 740) throw new Error(`SAFETY_ABORT_RSS(${tag}): rss=${rssMb}MB heap=${heapMb}MB`);
  if (heapMb > 490) throw new Error(`SAFETY_ABORT_HEAP(${tag}): heap=${heapMb}MB rss=${rssMb}MB`);
  if (freeGiB < 9.5) throw new Error(`SAFETY_ABORT_DISK(${tag}): free=${freeGiB}GiB`);
  return { rssMb, heapMb, freeGiB };
}

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }

async function loadBtcPx15() {
  const mp = new Map();
  for (const rel of BTC_15M_VAULTS) {
    const a = await readJson(path.join(CACHE, rel));
    if (!Array.isArray(a)) continue;
    for (const r of a) { const ts = +r[0], c = +r[4]; if (ts > 0 && c > 0 && ts < CUTOFF_MS) mp.set(ts, c); }
  }
  const btcDir = path.join(HIRES, 'BTCUSDT');
  const days = (await fs.readdir(btcDir)).filter((f) => f.endsWith('.json')).sort();
  for (const fn of days) {
    const d = await readJson(path.join(btcDir, fn));
    if (!d) continue;
    const last = new Map();
    for (const r of (d.klines1m || [])) {
      const ts = +r[0], c = +r[4];
      if (!(ts > 0 && c > 0 && ts < CUTOFF_MS)) continue;
      const t15 = Math.floor(ts / M15) * M15;
      const p = last.get(t15); if (!p || ts >= p[0]) last.set(t15, [ts, c]);
    }
    for (const [t15, [, c]] of last.entries()) mp.set(t15, c);
  }
  return mp;
}

async function loadCoinHires(sym, monthlyFiles, includeMark = false) {
  const dir = path.join(HIRES, sym);
  const days = (await fs.readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  if (!days.length) return null;
  const firstDayMs = Date.parse(`${days[0].slice(0, 10)}T00:00:00Z`);
  const lastDayMs = Date.parse(`${days[days.length - 1].slice(0, 10)}T00:00:00Z`);
  const totalMin = Math.floor((lastDayMs + DAY - firstDayMs) / M1);
  const totalM5 = Math.ceil(totalMin / 5);

  const m1O = new Float64Array(totalMin), m1H = new Float64Array(totalMin);
  const m1L = new Float64Array(totalMin), m1C = new Float64Array(totalMin);
  const m1MkO = includeMark ? new Float64Array(totalMin) : null;
  const m1MkH = includeMark ? new Float64Array(totalMin) : null;
  const m1Prem = includeMark ? null : new Float64Array(totalMin).fill(NaN);
  const m1B02 = includeMark ? null : new Float64Array(totalMin);
  const m1A02 = includeMark ? null : new Float64Array(totalMin);
  const m1B1 = includeMark ? null : new Float64Array(totalMin);
  const m1A1 = includeMark ? null : new Float64Array(totalMin);
  const m1Obi02 = includeMark ? null : new Float64Array(totalMin).fill(NaN);
  const m1Obi1 = includeMark ? null : new Float64Array(totalMin).fill(NaN);
  const m1BookOk = includeMark ? null : new Uint8Array(totalMin);
  const m5OiBase = includeMark ? null : new Float64Array(totalM5);
  const barsMap = includeMark ? null : new Map();

  let rejectedBookRows = 0;

  for (const fn of days) {
    const dt = Date.parse(`${fn.slice(0, 10)}T00:00:00Z`);
    if (dt >= CUTOFF_MS) continue;
    const d = await readJson(path.join(dir, fn));
    if (!d) continue;
    for (const r of (d.klines1m || [])) {
      const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4];
      if (!(ts >= firstDayMs && ts < CUTOFF_MS && o > 0 && h > 0 && l > 0 && c > 0)) continue;
      const mi = Math.floor((ts - firstDayMs) / M1);
      if (mi >= 0 && mi < totalMin) { m1O[mi] = o; m1H[mi] = h; m1L[mi] = l; m1C[mi] = c; }
      if (!includeMark) {
        const t15 = Math.floor(ts / M15) * M15;
        let b = barsMap.get(t15);
        if (!b) { b = { ts: t15, o, h, l, c, v: 0, qv: 0, tbv: 0, cnt: 0, fTs: ts, lTs: ts }; barsMap.set(t15, b); }
        if (ts < b.fTs) { b.o = o; b.fTs = ts; }
        if (ts >= b.lTs) { b.c = c; b.lTs = ts; }
        if (h > b.h) b.h = h; if (l < b.l) b.l = l;
        b.v += +r[5] || 0; b.qv += +r[6] || 0; b.tbv += +r[8] || 0; b.cnt++;
      }
    }
    if (includeMark) {
      for (const r of (d.mark1m || [])) {
        const ts = +r[0], o = +r[1], h = +r[2];
        if (!(ts >= firstDayMs && ts < CUTOFF_MS && o > 0 && h > 0)) continue;
        const mi = Math.floor((ts - firstDayMs) / M1);
        if (mi >= 0 && mi < totalMin) { m1MkO[mi] = o; m1MkH[mi] = h; }
      }
    } else {
      for (const r of (d.premium1m || [])) {
        const ts = +r[0], pv = +r[4];
        if (!(ts >= firstDayMs && ts < CUTOFF_MS) || !Number.isFinite(pv)) continue;
        const mi = Math.floor((ts - firstDayMs) / M1);
        if (mi >= 0 && mi < totalMin) m1Prem[mi] = pv * 100;
      }
      for (const r of (d.book1m || [])) {
        if (!isValidBookTupleStrict(r)) { rejectedBookRows++; continue; }
        const ts = +r[0];
        if (ts < firstDayMs) continue;
        const mi = Math.floor((ts - firstDayMs) / M1);
        if (mi >= 0 && mi < totalMin) {
          m1B02[mi] = +r[1]; m1A02[mi] = +r[2];
          m1B1[mi] = +r[3]; m1A1[mi] = +r[4];
          m1Obi02[mi] = +r[7]; m1Obi1[mi] = +r[8];
          m1BookOk[mi] = 1;
        }
      }
      for (const r of (d.metrics5m || [])) {
        const ts = +r?.ts;
        if (!(ts >= firstDayMs && ts < CUTOFF_MS)) continue;
        const i5 = Math.floor((ts - firstDayMs) / M5);
        if (i5 >= 0 && i5 < totalM5) m5OiBase[i5] = +r.oiBase || 0;
      }
    }
  }

  const fSrcs = [];
  const m7 = await readJson(path.join(FDIR_M7, `${sym}.json`)); if (m7) fSrcs.push(m7);
  for (const mf of monthlyFiles) if (mf.startsWith(`${sym}-`)) { const a = await readJson(path.join(FDIR_HM, mf)); if (a?.length) fSrcs.push(a); }
  for (const vf of VAULT_FDIRS) { const a = await readJson(path.join(CACHE, vf, `${sym}.json`)); if (a?.length) fSrcs.push(a); }
  const fMerged = mergeFundingVaults(fSrcs);

  const m1Get = (ts) => {
    const mi = Math.floor((ts - firstDayMs) / M1);
    if (mi < 0 || mi >= totalMin || !(m1O[mi] > 0)) return undefined;
    return [m1O[mi], m1H[mi], m1L[mi], m1C[mi]];
  };
  const mark1mGet = includeMark ? (ts) => {
    const mi = Math.floor((ts - firstDayMs) / M1);
    if (mi < 0 || mi >= totalMin || !(m1MkO[mi] > 0)) return undefined;
    return [m1MkO[mi], m1MkH[mi]];
  } : null;

  if (includeMark) {
    return { firstDayMs, totalMin, m1Get, mark1mGet, fList: fMerged.list, fConflicts: fMerged.conflicts, fJitter: fMerged.jitterDeduped };
  }

  const getBookWindow = (startTs, endTsExcl) => {
    const out = [];
    for (let ts = startTs; ts < endTsExcl; ts += M1) {
      const mi = Math.floor((ts - firstDayMs) / M1);
      if (mi < 0 || mi >= totalMin || !m1BookOk[mi]) continue;
      out.push([ts, m1B02[mi], m1A02[mi], m1B1[mi], m1A1[mi], 0, 0, m1Obi02[mi], m1Obi1[mi], 0, 0]);
    }
    return out;
  };
  const bookPrevRow = (ts) => {
    const mts = ts - M1;
    const mi = Math.floor((mts - firstDayMs) / M1);
    if (mi < 0 || mi >= totalMin || !m1BookOk[mi]) return null;
    return [mts, m1B02[mi], m1A02[mi], m1B1[mi], m1A1[mi], 0, 0, m1Obi02[mi], m1Obi1[mi], 0, 0];
  };
  const premPrevPct = (ts) => {
    const mi = Math.floor((ts - M1 - firstDayMs) / M1);
    if (mi < 0 || mi >= totalMin) return null;
    return Number.isFinite(m1Prem[mi]) ? m1Prem[mi] : null;
  };
  const oiAsOf = (ts) => {
    const i5 = Math.floor((ts - M5 - firstDayMs) / M5);
    if (i5 < 0 || i5 >= totalM5 || !(m5OiBase[i5] > 0)) return null;
    return m5OiBase[i5];
  };
  const bars = [...barsMap.values()].sort((a, b) => a.ts - b.ts);
  return {
    firstDayMs, totalMin, bars, m1Get, bookPrevRow, getBookWindow, premPrevPct, oiAsOf,
    rejectedBookRows, fList: fMerged.list, fConflicts: fMerged.conflicts, fJitter: fMerged.jitterDeduped,
  };
}

const cleanPort = (p) => p ? {
  slotMode: p.slotMode, slotNotionalUsd: p.slotNotionalUsd,
  n: p.n, uniqueCoins: p.uniqueCoins, wrPct: p.wrPct, pf: p.pf,
  finalEq: p.finalEq, dirEq: p.dirEq,
  cumPriceNoSlipUsd: p.cumPriceNoSlipUsd, cumSlSlipUsd: p.cumSlSlipUsd,
  cumFundUsd: p.cumFundUsd, cumFeeUsd: p.cumFeeUsd,
  maxRealDdPct: p.maxRealDdPct, maxMtmDdPct: p.maxMtmDdPct,
  killed: p.killed, killedReason: p.killedReason, killedAtIso: p.killedAtIso,
  skippedConc: p.skippedConc, skippedSym: p.skippedSym, skippedGross: p.skippedGross, skippedKilled: p.skippedKilled,
  accountingErrUsd: Number(p.accountingErrUsd.toExponential(2)),
} : null;

function btcBucket(btcRet4h) {
  if (btcRet4h == null || !Number.isFinite(btcRet4h)) return 'UNK';
  if (btcRet4h < -1) return 'BTC_DN_LT_M1';
  if (btcRet4h > 1) return 'BTC_UP_GT_P1';
  return 'BTC_FLAT_M1_P1';
}
function foldBucket(ts) {
  if (ts < FOLDS[0].trEnd) return 'F1_TRAIN_MAY_AUG';
  if (ts >= FOLDS[0].teStart && ts < FOLDS[0].teEnd) return 'F1_TEST_AUG_OCT';
  if (ts >= FOLDS[1].teStart && ts < CUTOFF_MS) return 'F2_TEST_OCT_DEC';
  return 'PURGE_48H';
}

function summarizeArm(armId, exitSpec, rawBase, rawStress, noBookBase, mcInfo, mcBase, episodes5, episodes12, naiveSigs, isControl = false) {
  const execB = rawBase.filter((t) => t.status === 'EXECUTED');
  const execS = rawStress.filter((t) => t.status === 'EXECUTED');
  const censCounts = {};
  for (const t of rawBase) if (t.status !== 'EXECUTED') censCounts[t.status] = (censCounts[t.status] || 0) + 1;
  const avg = (a, fn) => (a.length ? r3(mean(a.map(fn))) : null);

  let winsB = 0, gwB = 0, glB = 0;
  const exitReasons = {};
  let slCnt = 0, markAgree = 0, markAvail = 0;
  for (const t of execB) {
    exitReasons[t.exitReason] = (exitReasons[t.exitReason] || 0) + 1;
    if (t.netPct > 0) { winsB++; gwB += t.netPct; } else glB += Math.abs(t.netPct);
    if (t.exitReason === 'SL' || t.exitReason === 'SL_GAP') {
      slCnt++;
      if (t.markHitAtExit != null) { markAvail++; if (t.markHitAtExit) markAgree++; }
    }
  }
  const uniqueCoins = new Set(execB.map((t) => t.sym)).size;
  const decomp = {
    wrNetPct: pct(winsB, execB.length),
    pctPfNet: glB > 0 ? r2(gwB / glB) : (gwB > 0 ? 99 : null),
    avgPriceNoSlipPct: avg(execB, (t) => t.priceNoSlipPct),
    avgSlSlipPct: avg(execB, (t) => t.slSlipPct),
    avgFeePct: avg(execB, (t) => t.feePct),
    avgFundPct: avg(execB, (t) => t.fundingPct),
    avgDirNetPct: avg(execB, (t) => t.dirNetPct),
    avgNetPct: avg(execB, (t) => t.netPct),
    avgBinRefDirPct: avg(execB, (t) => t.dirNetPct + 0.30),
    avgBinRefNetPct: avg(execB, (t) => t.netPct + 0.30),
    stress2xDirNetPct: avg(execS, (t) => t.dirNetPct),
    stress2xNetPct: avg(execS, (t) => t.netPct),
    exTop5DirPct: removeTop5PctMean(execB, (t) => t.dirNetPct),
    exTop5NetPct: removeTop5PctMean(execB, (t) => t.netPct),
    avgMfePct: avg(execB, (t) => t.mfePct),
    avgMaePct: avg(execB, (t) => t.maePct),
    medHoldMin: execB.length ? r2(median(execB.map((t) => t.holdMin))) : null,
    slCount: slCnt,
    markAlsoHitStopPct: markAvail ? pct(markAgree, markAvail) : null,
    exitReasons,
  };

  const pB = simulateShortPortfolio1x(execB, { startEquity: 1000, slotMode: 'FIXED_SLOT', slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  const pS = simulateShortPortfolio1x(execS, { startEquity: 1000, slotMode: 'FIXED_SLOT', slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  const pNK = simulateShortPortfolio1x(execB, { startEquity: 1000, slotMode: 'FIXED_SLOT', slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: false });
  const pFR = simulateShortPortfolio1x(execB, { startEquity: 1000, slotMode: 'FIXED_RISK', targetRiskUsd: 5.0, slFrac: exitSpec.slFrac, maxNotionalUsd: 100, maxConc: 20, killDDPct: 15, useKill: true });

  const pnlByCoin = new Map();
  for (const t of pB.taken) pnlByCoin.set(t.trade.sym, (pnlByCoin.get(t.trade.sym) || 0) + t.pnlUsd);
  const ranked = [...pnlByCoin.entries()].sort((a, b) => b[1] - a[1]);
  const top10 = new Set(ranked.slice(0, 10).map((x) => x[0]));
  const ex10Input = execB.filter((t) => !top10.has(t.sym));
  const pEx10 = simulateShortPortfolio1x(ex10Input, { startEquity: 1000, slotMode: 'FIXED_SLOT', slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  const exTop10EmptyOrTiny = pEx10.n < 10;

  const ciDir = dayBlockCiAndAdjShort(execB, (t) => t.dirNetPct);
  const ciNet = dayBlockCiAndAdjShort(execB, (t) => t.netPct);

  const nbExec = noBookBase ? noBookBase.filter((t) => t.status === 'EXECUTED') : null;
  const alphaVsNoBook = nbExec && nbExec.length && execB.length ? {
    ctrlN: nbExec.length,
    ctrlDirPct: r3(mean(nbExec.map((t) => t.dirNetPct))),
    ctrlNetPct: r3(mean(nbExec.map((t) => t.netPct))),
    deltaDirPct: r3(mean(execB.map((t) => t.dirNetPct)) - mean(nbExec.map((t) => t.dirNetPct))),
    deltaNetPct: r3(mean(execB.map((t) => t.netPct)) - mean(nbExec.map((t) => t.netPct))),
  } : null;

  const mcExec = mcBase ? mcBase.filter((t) => t.status === 'EXECUTED') : null;
  const alphaVsRand = mcInfo && mcExec && mcExec.length && execB.length ? {
    mcDraws: mcInfo.mc.draws,
    mcDirPct: mcInfo.mc.mcDirPct,
    mcNetPct: mcInfo.mc.mcNetPct,
    deltaDirPct: r3(mean(execB.map((t) => t.dirNetPct)) - mcInfo.mc.mcDirPct),
    deltaNetPct: r3(mean(execB.map((t) => t.netPct)) - mcInfo.mc.mcNetPct),
    pDirBeatsMcPct: mcInfo.mc.pDirBeatsMcPct,
    pNetBeatsMcPct: mcInfo.mc.pNetBeatsMcPct,
  } : null;

  const groupStats = (keyFn) => {
    const mp = {};
    for (const t of execB) (mp[keyFn(t)] ||= []).push(t);
    return Object.fromEntries(Object.entries(mp).sort().map(([k, a]) => [k, {
      n: a.length,
      dir: r3(mean(a.map((x) => x.dirNetPct))),
      fund: r3(mean(a.map((x) => x.fundingPct))),
      net: r3(mean(a.map((x) => x.netPct))),
      wr: pct(a.filter((x) => x.netPct > 0).length, a.length),
    }]));
  };

  const emptyOrTiny = execB.length < 30 || uniqueCoins < 10;
  const gates = {
    minSample30And10Coins: !emptyOrTiny,
    posBaseDirAndNet: execB.length > 0 && decomp.avgDirNetPct > 0 && decomp.avgNetPct > 0,
    posStress2xDirAndNet: execS.length > 0 && decomp.stress2xDirNetPct > 0 && decomp.stress2xNetPct > 0,
    exBest5PctPos: decomp.exTop5DirPct != null && decomp.exTop5DirPct > 0 && decomp.exTop5NetPct > 0,
    exTop10NonEmptyAbove1000: !exTop10EmptyOrTiny && pEx10.finalEq > 1000,
    noKill15: !pB.killed,
    beatsRandMc95: alphaVsRand ? (alphaVsRand.pDirBeatsMcPct >= 95 && alphaVsRand.pNetBeatsMcPct >= 95) : (isControl ? null : false),
    beatsNoBook: alphaVsNoBook ? (alphaVsNoBook.deltaDirPct > 0 && alphaVsNoBook.deltaNetPct > 0) : null,
    clearsBonferroniShort: ciDir.tStat != null && ciDir.tStat >= ciDir.zShort,
    clearsBonferroniGlobal: ciDir.tStat != null && ciDir.tStat >= ciDir.zGlobal,
  };
  const passedAll = !isControl && Object.entries(gates)
    .filter(([k, v]) => v !== null && k !== 'clearsBonferroniGlobal')
    .every(([, v]) => v === true);

  return {
    armId,
    isControl,
    signals: rawBase.length,
    executed: execB.length,
    uniqueCoins,
    censored: rawBase.length - execB.length,
    censCounts,
    emptyOrTinyFlag: emptyOrTiny ? 'NOT_PASS_EMPTY_OR_TINY' : null,
    exTop10Flag: exTop10EmptyOrTiny ? 'NOT_PASS_EMPTY_OR_TINY' : null,
    decomp,
    ciDir, ciNet,
    primaryKill15: cleanPort(pB),
    stress2xKill15: cleanPort(pS),
    diagNoKill: cleanPort(pNK),
    fixedRiskKill15: cleanPort(pFR),
    exTop10Kill15: cleanPort(pEx10),
    top1Coin: ranked[0] ? { sym: ranked[0][0], usd: r2(ranked[0][1]) } : null,
    top5CoinsUsd: r2(ranked.slice(0, 5).reduce((s, x) => s + x[1], 0)),
    alphaVsNoBook,
    alphaVsRand,
    ep5Stats: episodes5 ? episodeAndLeadStats(execB, episodes5, naiveSigs) : null,
    ep12Stats: episodes12 ? episodeAndLeadStats(execB, episodes12, naiveSigs) : null,
    monthly: groupStats((t) => ymOf(t.entryTs)),
    purgedSplits: groupStats((t) => foldBucket(t.entryTs)),
    btcRegimeSplits: groupStats((t) => btcBucket(t.btcRet4h)),
    liqTierSplits: groupStats((t) => t.liq),
    volTierSplits: groupStats((t) => t.vol),
    gates,
    verdict: isControl ? 'CONTROL' : (passedAll ? 'DIAGNOSTIC_PASS_NOT_FRESH_NO_PROMO' : (emptyOrTiny ? 'NOT_PASS_EMPTY_OR_TINY' : 'FAIL')),
  };
}

/** Hydrate 15m adverse-HIGH marks + mark1m stop-check ONLY for one group's unique (sym, entryTs) pairs. */
async function hydrateGroup(arrs, monthlyFiles, tag) {
  const want = new Map();
  for (const arr of arrs) {
    for (const r of (arr || [])) {
      if (!r || r.status !== 'EXECUTED') continue;
      let s = want.get(r.sym); if (!s) { s = new Set(); want.set(r.sym, s); } s.add(r.entryTs);
    }
  }
  const nPairs = [...want.values()].reduce((s, x) => s + x.size, 0);
  console.log(`  Hydrating ${tag}: ${nPairs} unique (sym,ts) pairs across ${want.size} coins | ${JSON.stringify(checkRes(`PRE_HYD_${tag}`))}`);
  const out = new Map();
  for (const [sym, tsSet] of want.entries()) {
    const data = await loadCoinHires(sym, monthlyFiles, true);
    if (!data) continue;
    for (const ts of tsSet) {
      const e1B = simulateShortContiguous1m(ts, data.m1Get, data.fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true, mark1mGet: data.mark1mGet });
      const e1S = simulateShortContiguous1m(ts, data.m1Get, data.fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
      const e2B = simulateShortContiguous1m(ts, data.m1Get, data.fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true, mark1mGet: data.mark1mGet });
      const e2S = simulateShortContiguous1m(ts, data.m1Get, data.fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
      out.set(`${sym}|${ts}`, { e1B, e1S, e2B, e2S });
    }
  }
  return out;
}

const attachFromHyd = (rawArr, hydMap, key) => rawArr.map((r) => {
  if (!r || r.status !== 'EXECUTED') return r;
  const h = hydMap.get(`${r.sym}|${r.entryTs}`);
  if (!h) return r;
  const sr = h[key];
  // Attach marks from matching base run (e1B for e1S, e2B for e2S)
  const mkKey = key.startsWith('e1') ? 'e1B' : 'e2B';
  return { ...r, ...sr, mtmMarks: h[mkKey].mtmMarks || null };
});

const hydPicked = (mm, hydMap, key) => mm.pickedB.map((pm) => {
  const h = hydMap.get(`${pm.sym}|${pm.entryTs}`);
  if (!h) return null;
  const mkKey = key.startsWith('e1') ? 'e1B' : 'e2B';
  return { sym: pm.sym, gi: pm.gi, entryTs: pm.entryTs, qv24: pm.qv24, liq: pm.liq, vol: pm.vol, reg: pm.reg, btcRet4h: pm.btcRet4h, ...h[key], mtmMarks: h[mkKey].mtmMarks || null };
}).filter(Boolean);

async function main() {
  const t0 = Date.now();
  await fs.mkdir(OUT, { recursive: true });
  const monthlyFiles = (await fs.readdir(FDIR_HM)).filter((f) => f.endsWith('.json')).sort();
  const btcPx = await loadBtcPx15();
  const allDirs = (await fs.readdir(HIRES)).filter((d) => !d.startsWith('_') && !isExcludedLongSym(d)).sort();
  console.log(`Short Lab R6 init: alts=${allDirs.length} BTC15m=${btcPx.size} | ${JSON.stringify(checkRes('INIT'))}`);

  const audit = {
    altsScanned: 0, fundingConflicts: 0, fundingJitterDeduped: 0, rejectedBookRows: 0,
    totalEligBars: 0,
    h1RawCand: 0, h1NoBookCand: 0, h1BlockedNoBook: 0, h1Fired: 0,
    h2NoBookCand: 0, h2BlockedNoBook: 0, h2Fired: 0,
    h3BlockedNoBook: 0, h3BlockedNoOi: 0, h3BlockedNoPrem: 0, h3BlockedNoFund: 0, h3BlockedOther: 0, h3Censored: 0, h3CandTotal: 0,
  };

  // Compact scalars stored in Pass 1 (ZERO mtmMarks stored in Pass 1!)
  const h1BkE1 = [], h1BkE2 = [], h1NoBkE1 = [], h1NoBkE2 = [], h1RawE1 = [], h1RawE2 = [];
  const h2BkE1 = [], h2BkE2 = [], h2NoBkE1 = [], h2NoBkE2 = [];
  const h2Diags = [];
  const h3Cands = [];
  const h3NaiveE1 = [], h3NaiveE2 = [];
  const poolE1 = [], poolE2 = [];
  const episodes5 = [], episodes12 = [];
  const h1FireTimestamps = []; // for H1 vs H2 separation audit and H1 train fire rate
  const h2FireTimestamps = [];
  const rngPool = makeRng(2026126001);

  for (let ci = 0; ci < allDirs.length; ci++) {
    const sym = allDirs[ci];
    const data = await loadCoinHires(sym, monthlyFiles, false);
    if (!data || data.bars.length < 400) continue;
    audit.altsScanned++;
    audit.fundingConflicts += data.fConflicts;
    audit.fundingJitterDeduped += data.fJitter;
    audit.rejectedBookRows += data.rejectedBookRows;

    const bars = data.bars, n = bars.length;
    const qvPref = new Float64Array(n + 1), ema16 = new Float64Array(n), tr = new Float64Array(n);
    const bbW = new Float64Array(n).fill(NaN), atrPct15 = new Float64Array(n).fill(NaN);
    const pxMap = new Map(), barMap = new Map();
    let sum20 = 0, sq20 = 0, trSum14 = 0;
    for (let i = 0; i < n; i++) {
      const b = bars[i];
      pxMap.set(b.ts, b.c);
      barMap.set(b.ts, b);
      qvPref[i + 1] = qvPref[i] + b.qv;
      ema16[i] = i === 0 ? b.c : b.c * (2 / 17) + ema16[i - 1] * (15 / 17);
      tr[i] = i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c));
      sum20 += b.c; sq20 += b.c * b.c;
      if (i >= 20) { sum20 -= bars[i - 20].c; sq20 -= bars[i - 20].c * bars[i - 20].c; }
      if (i >= 19) { const m = sum20 / 20; bbW[i] = m > 0 ? (2 * Math.sqrt(Math.max(0, sq20 / 20 - m * m))) / m : NaN; }
      trSum14 += tr[i]; if (i >= 14) trSum14 -= tr[i - 14];
      if (i >= 13 && b.c > 0) atrPct15[i] = (trSum14 / 14 / b.c) * 100;
    }

    const hrTs = [], hrC = [], hrAltR = [], hrBtcR = [], hrIdx = new Map();
    for (let i = 0; i < n; i++) {
      const ts = bars[i].ts;
      if (ts % HOUR !== 0) continue;
      const pPrev = pxMap.get(ts - HOUR), bNow = btcPx.get(ts), bPrev = btcPx.get(ts - HOUR);
      hrIdx.set(ts, hrTs.length);
      hrTs.push(ts); hrC.push(bars[i].c);
      hrAltR.push(pPrev > 0 ? (bars[i].c - pPrev) / pPrev : NaN);
      hrBtcR.push(bNow > 0 && bPrev > 0 ? (bNow - bPrev) / bPrev : NaN);
    }

    let cdH1Bk = -Infinity, cdH1NoBk = -Infinity, cdH1Raw = -Infinity;
    let cdH2Bk = -Infinity, cdH2NoBk = -Infinity;
    let cdH3 = -Infinity, cdNaive = -Infinity;
    let lastEp5 = -Infinity, lastEp12 = -Infinity;

    const simPair = (execTs, meta) => {
      const e1B = simulateShortContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
      const e2B = simulateShortContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
      return { e1: { ...meta, ...e1B }, e2: { ...meta, ...e2B } };
    };

    for (let k = 292; k < n - 2; k++) {
      const b = bars[k];
      if (b.cnt < 15 || bars[k - 96].ts !== b.ts - 96 * M15) continue;
      const execTs = b.ts + M15;
      if (execTs < D0 || execTs > D1 || execTs >= CUTOFF_MS) continue;
      const qv24 = qvPref[k + 1] - qvPref[k + 1 - 96];
      if (qv24 < 5e6) continue;
      audit.totalEligBars++;

      const gi = Math.floor((execTs - D0) / M15);
      const bNow = btcPx.get(b.ts), bPrev15 = btcPx.get(b.ts - M15), b4h = btcPx.get(b.ts - 4 * HOUR);
      const btcRet4h = bNow > 0 && b4h > 0 ? ((bNow - b4h) / b4h) * 100 : null;
      const btcRet15m = bNow > 0 && bPrev15 > 0 ? ((bNow - bPrev15) / bPrev15) * 100 : null;
      const atr15 = Number.isFinite(atrPct15[k]) ? atrPct15[k] : null;
      const liq = liqTierR3(qv24), vol = volTierR6(atr15), reg = btcRegR3(btcRet4h);
      const meta = { sym, gi, entryTs: execTs, qv24: Math.round(qv24), liq, vol, reg, btcRet4h };

      // Downside episodes (SL-first upside hit check) for recall/lead diagnostics
      if (k + 96 < n && bars[k + 96].ts === b.ts + 96 * M15) {
        if (execTs - lastEp5 >= 12 * HOUR) {
          const tp5 = b.c * 0.95, sl5 = b.c * 1.05;
          let hit = false;
          for (let jj = k + 1; jj <= k + 96; jj++) { if (bars[jj].h >= sl5) break; if (bars[jj].l <= tp5) { hit = true; break; } }
          if (hit) { lastEp5 = execTs; episodes5.push({ sym, onsetTs: execTs }); }
        }
        if (execTs - lastEp12 >= 12 * HOUR) {
          const tp12 = b.c * 0.88, sl12 = b.c * 1.06;
          let hit = false;
          for (let jj = k + 1; jj <= k + 96; jj++) { if (bars[jj].h >= sl12) break; if (bars[jj].l <= tp12) { hit = true; break; } }
          if (hit) { lastEp12 = execTs; episodes12.push({ sym, onsetTs: execTs }); }
        }
      }

      const p24 = pxMap.get(b.ts - DAY), p4 = pxMap.get(b.ts - 4 * HOUR), p1 = pxMap.get(b.ts - HOUR);
      if (!(p24 > 0 && p4 > 0 && p1 > 0)) continue;
      const chg24 = ((b.c - p24) / p24) * 100;
      const ret4h = ((b.c - p4) / p4) * 100;
      const ret1h = ((b.c - p1) / p1) * 100;
      const ret15m = ((b.c - b.o) / b.o) * 100;
      const takerImb15m = b.v > 0 ? ((2 * b.tbv - b.v) / b.v) * 100 : null;
      const bpPrev = data.bookPrevRow(execTs);

      // Exact book-valid random control pool (12% sample => ~3 random alts/15m bar, compact scalars)
      if (bpPrev && rngPool() < 0.12) {
        const sp = simPair(execTs, meta);
        if (sp.e1.status === 'EXECUTED' && sp.e2.status === 'EXECUTED') {
          poolE1.push({ sym, gi, entryTs: execTs, qv24: meta.qv24, liq, vol, reg, btcRet4h, status: 'EXECUTED', netPct: sp.e1.netPct, dirNetPct: sp.e1.dirNetPct });
          poolE2.push({ sym, gi, entryTs: execTs, qv24: meta.qv24, liq, vol, reg, btcRet4h, status: 'EXECUTED', netPct: sp.e2.netPct, dirNetPct: sp.e2.dirNetPct });
        }
      }

      // Naive short momentum baseline (12h CD)
      if (ret4h < 0 && chg24 < 0 && takerImb15m != null && takerImb15m < 0 && execTs - cdNaive >= DEDUP_MS) {
        cdNaive = execTs;
        const sp = simPair(execTs, meta);
        h3NaiveE1.push(sp.e1); h3NaiveE2.push(sp.e2);
      }

      // ---------- H1: Exact directional mirror of frozen Long R4 H3 ----------
      if (Math.abs(ret15m) <= 1.0 && Math.abs(ret1h) <= 2.5 && takerImb15m != null && takerImb15m >= 5.0) {
        const oiNow = data.oiAsOf(execTs), oiPrev15 = data.oiAsOf(execTs - M15);
        const bw15 = (oiNow != null && oiPrev15 != null && oiNow >= oiPrev15) ? data.getBookWindow(execTs - M15, execTs) : null;
        const h1Res = evaluateH1MirrorAskAbsorp(execTs, { ret15m, ret1h, takerImb15m, oiNow, oiPrev15, bookWindow15: bw15 });
        if (h1Res.rawFire) {
          audit.h1RawCand++;
          if (execTs - cdH1Raw >= DEDUP_MS) {
            cdH1Raw = execTs;
            const sp = simPair(execTs, meta);
            h1RawE1.push(sp.e1); h1RawE2.push(sp.e2);
          }
        }
        if (h1Res.noBookFire) {
          audit.h1NoBookCand++;
          if (execTs - cdH1NoBk >= DEDUP_MS) {
            cdH1NoBk = execTs;
            const sp = simPair(execTs, meta);
            h1NoBkE1.push(sp.e1); h1NoBkE2.push(sp.e2);
          }
          if (h1Res.bookBlocked) audit.h1BlockedNoBook++;
          else if (h1Res.fire && execTs - cdH1Bk >= DEDUP_MS) {
            cdH1Bk = execTs;
            audit.h1Fired++;
            h1FireTimestamps.push({ sym, ts: execTs });
            const sp = simPair(execTs, meta);
            h1BkE1.push(sp.e1); h1BkE2.push(sp.e2);
          }
        }
      }

      // ---------- H2: Aggregate ask-band recovery proxy + BTC-relative stall + reversal ----------
      if (takerImb15m != null && takerImb15m <= 0 && ret15m < 0 && btcRet15m != null && (ret15m - btcRet15m) < 0 && b.h > b.l) {
        const clv15m = (b.c - b.l) / (b.h - b.l);
        if (clv15m <= 0.35) {
          const b1 = barMap.get(b.ts - M15), b2 = barMap.get(b.ts - 2 * M15), b3 = barMap.get(b.ts - 3 * M15);
          const btcW1End = btcPx.get(b.ts - M15), btcW1Start = btcPx.get(b.ts - 4 * M15);
          if (b1 && b2 && b3 && b1.cnt >= 15 && b2.cnt >= 15 && b3.cnt >= 15 && btcW1End > 0 && btcW1Start > 0 && b3.o > 0) {
            const sumV = b1.v + b2.v + b3.v;
            const sumTbv = b1.tbv + b2.tbv + b3.tbv;
            const takerImbW1 = sumV > 0 ? ((2 * sumTbv - sumV) / sumV) * 100 : null;
            const retW1Alt = ((b1.c - b3.o) / b3.o) * 100;
            const retW1Btc = ((btcW1End - btcW1Start) / btcW1Start) * 100;
            const oiNow = data.oiAsOf(execTs), oiPrev60 = data.oiAsOf(execTs - HOUR);
            if (takerImbW1 != null && takerImbW1 >= 5.0 && (retW1Alt - retW1Btc) <= 0.50 && oiNow != null && oiPrev60 != null && oiNow >= 0.99 * oiPrev60) {
              const bw1 = data.getBookWindow(execTs - 60 * M1, execTs - 15 * M1);
              const bw2 = data.getBookWindow(execTs - 15 * M1, execTs);
              const h2Res = evaluateH2AggAskRecoveryRev(execTs, {
                takerImbW1, retW1Alt, retW1Btc, ret15m, btcRet15m, clv15m, h15: b.h, l15: b.l, takerImb15m,
                oiNow, oiPrev60, bookW1: bw1, bookW2: bw2,
              });
              if (h2Res.noBookFire) {
                audit.h2NoBookCand++;
                if (execTs - cdH2NoBk >= DEDUP_MS) {
                  cdH2NoBk = execTs;
                  const sp = simPair(execTs, meta);
                  h2NoBkE1.push(sp.e1); h2NoBkE2.push(sp.e2);
                }
                if (h2Res.bookBlocked) audit.h2BlockedNoBook++;
                else if (h2Res.fire && execTs - cdH2Bk >= DEDUP_MS) {
                  cdH2Bk = execTs;
                  audit.h2Fired++;
                  h2FireTimestamps.push({ sym, ts: execTs });
                  h2Diags.push({
                    depletionRatio: h2Res.depletionRatio,
                    recoveryVsEarly: h2Res.recoveryVsEarly,
                    recoveryVsMin: h2Res.recoveryVsMin,
                    meanObi1W2: r3(mean(bw2.map((r) => +r[8]))),
                    takerImbW1: r2(takerImbW1),
                    retW1DiffBtc: r2(retW1Alt - retW1Btc),
                  });
                  const sp = simPair(execTs, meta);
                  h2BkE1.push(sp.e1); h2BkE2.push(sp.e2);
                }
              }
            }
          }
        }
      }

      // ---------- H3 Candidate Pool (1/coin/12h, strict complete 13 features) ----------
      if ((Math.abs(chg24) >= 2 || (atr15 != null && atr15 >= 0.8)) && execTs - cdH3 >= DEDUP_MS) {
        if (!bpPrev) { audit.h3BlockedNoBook++; continue; }
        const bw15 = data.getBookWindow(execTs - M15, execTs);
        if (bw15.length < 12) { audit.h3BlockedNoBook++; continue; }
        const oiNow = data.oiAsOf(execTs), oi4h = data.oiAsOf(execTs - 4 * HOUR);
        if (!(oiNow > 0 && oi4h > 0)) { audit.h3BlockedNoOi++; continue; }
        const premClosePct = data.premPrevPct(execTs);
        if (premClosePct == null) { audit.h3BlockedNoPrem++; continue; }
        const frBps = lastFundingBpsAsOf(data.fList, execTs);
        if (frBps == null) { audit.h3BlockedNoFund++; continue; }
        const hEnd = Math.floor(b.ts / HOUR) * HOUR;
        const j = hrIdx.get(hEnd);
        if (j == null || j < 72 || !Number.isFinite(bbW[k]) || takerImb15m == null || atr15 == null) { audit.h3BlockedOther++; continue; }
        const beta = computeRollingBeta(hrAltR.slice(j - 72, j), hrBtcR.slice(j - 72, j));
        const bEnd = btcPx.get(hrTs[j - 4]), bSt = btcPx.get(hrTs[j - 72]);
        if (beta == null || !(bEnd > 0 && bSt > 0 && hrC[j - 72] > 0)) { audit.h3BlockedOther++; continue; }
        const ret72s4 = ((hrC[j - 4] - hrC[j - 72]) / hrC[j - 72]) * 100;
        const res72s4 = ret72s4 - beta * (((bEnd - bSt) / bSt) * 100);
        let cntBb = 0, leBb = 0;
        for (let i = Math.max(0, k - 671); i <= k; i++) if (Number.isFinite(bbW[i])) { cntBb++; if (bbW[i] <= bbW[k]) leBb++; }
        if (cntBb < 96) { audit.h3BlockedOther++; continue; }
        const bbPct7d = leBb / cntBb;

        const br = computeFirstHitShortBarrier(execTs, data.m1Get, data.fList, { tpFrac: 0.12, slFrac: 0.06, holdMin: 1440 });
        const e1B = simulateShortContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
        const e2B = simulateShortContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
        if (br.status !== 'OK' || e1B.status !== 'EXECUTED' || e2B.status !== 'EXECUTED') { audit.h3Censored++; continue; }

        cdH3 = execTs; audit.h3CandTotal++;
        const distEma16Pct = ((b.c - ema16[k]) / ema16[k]) * 100;
        const oiBaseChg4h = ((oiNow - oi4h) / oi4h) * 100;
        const logDepth02Ratio = Math.log10(Math.max(1, bpPrev[1] + bpPrev[2]));
        const obi02Prev15 = mean(bw15.map((r) => +r[7]));
        const obi1Arr = bw15.map((r) => +r[8]);
        const obi1Slope15 = mean(obi1Arr.slice(-3)) - mean(obi1Arr.slice(0, 3));

        h3Cands.push({
          ...meta, yBar: br.y,
          x: [res72s4, ret4h, chg24, distEma16Pct, atr15, bbPct7d, takerImb15m, oiBaseChg4h, frBps, premClosePct, logDepth02Ratio, obi02Prev15, obi1Slope15],
          e1Dir: e1B.dirNetPct, e1Net: e1B.netPct,
          e2Dir: e2B.dirNetPct, e2Net: e2B.netPct,
        });
      }
    }

    if ((ci + 1) % 6 === 0 || ci === allDirs.length - 1) {
      const res = checkRes(`p1_${ci + 1}`);
      console.log(`  [Pass1 ${ci + 1}/${allDirs.length}] h1=${h1BkE1.length} h2=${h2BkE1.length} h3=${h3Cands.length} naive=${h3NaiveE1.length} pool=${poolE1.length} rss=${res.rssMb}MB heap=${res.heapMb}MB disk=${res.freeGiB}GiB`);
    }
  }

  // ================= H1 vs H2 Structural Separation Audit =================
  let exactBarOverlap = 0, pm60mOverlap = 0;
  const h1BySym = new Map();
  for (const h of h1FireTimestamps) { let a = h1BySym.get(h.sym); if (!a) { a = []; h1BySym.set(h.sym, a); } a.push(h.ts); }
  for (const h2 of h2FireTimestamps) {
    const arr = h1BySym.get(h2.sym) || [];
    if (arr.includes(h2.ts)) exactBarOverlap++;
    if (arr.some((t) => Math.abs(t - h2.ts) <= HOUR)) pm60mOverlap++;
  }
  const union60 = h1FireTimestamps.length + h2FireTimestamps.length - pm60mOverlap;
  const h1H2Separation = {
    h1Count: h1FireTimestamps.length,
    h2Count: h2FireTimestamps.length,
    exactBarOverlap,
    pm60mOverlap,
    pm60mJaccard: union60 > 0 ? r4(pm60mOverlap / union60) : 0,
    h2Diagnostics: h2Diags.length ? {
      medDepletionRatio: r3(median(h2Diags.map((d) => d.depletionRatio))),
      medRecoveryVsEarly: r3(median(h2Diags.map((d) => d.recoveryVsEarly))),
      medRecoveryVsMin: r3(median(h2Diags.map((d) => d.recoveryVsMin))),
      medObi1W2: r3(median(h2Diags.map((d) => d.meanObi1W2))),
      pctH2WithPositiveObi1W2: pct(h2Diags.filter((d) => d.meanObi1W2 > 0).length, h2Diags.length),
      pctH2WithObi1GtM010: pct(h2Diags.filter((d) => d.meanObi1W2 > -0.10).length, h2Diags.length),
    } : null,
  };

  // ================= H3: Purged 48h Expanding Walk-Forward =================
  const foldDiags = { E1: [], E2: [] };
  const oofDiag = { E1: { pA: [], yDir: [], pB: [], yNet: [], pS: [], pBar: [], yBar: [] }, E2: { pA: [], yDir: [], pB: [], yNet: [], pS: [], pBar: [], yBar: [] } };
  const h3Sel = {
    E1: { M3A: [], M3B: [], M3A_H1F: [], BAR: [], SMP: [] },
    E2: { M3A: [], M3B: [], M3A_H1F: [], BAR: [], SMP: [] },
  };
  for (const [ek, df, nf] of [['E1', 'e1Dir', 'e1Net'], ['E2', 'e2Dir', 'e2Net']]) {
    for (const f of FOLDS) {
      const tr = h3Cands.filter((r) => r.entryTs < f.trEnd);
      const te = h3Cands.filter((r) => r.entryTs >= f.teStart && r.entryTs < f.teEnd);
      if (tr.length < 100 || te.length < 50) continue;

      const h1InTr = h1FireTimestamps.filter((x) => x.ts < f.trEnd).length;
      const qH1 = Math.max(0.05, Math.min(0.25, h1InTr / Math.max(1, tr.length)));

      const trA = tr.map((r) => ({ x: r.x, y: r[df] }));
      const trB = tr.map((r) => ({ x: r.x, y: r[nf] }));
      const trBar = tr.map((r) => ({ x: r.x, y: r.yBar }));
      const mA = fitHuberRidgeFold(trA, FEAT_NAMES, { topK: 6, lambda: 25.0, delta: 4.0, lr: 0.05, iters: 300 });
      const mB = fitHuberRidgeFold(trB, FEAT_NAMES, { topK: 6, lambda: 25.0, delta: 4.0, lr: 0.05, iters: 300 });
      const mBar = fitL2LogRegFold(trBar, FEAT_NAMES, { topK: 6, lambda: 10.0, lr: 0.1, iters: 250 });

      const trPA = tr.map((r) => predictLinearFold(mA, r.x)).sort((a, c) => a - c);
      const cutH1F = trPA[Math.floor((trPA.length - 1) * (1 - qH1))];

      const zs = fitTrainZScaler(tr, SIMPLE_IDX);
      const simpleScore = (x) => (
        -0.5 * zClip(x[11], zs.means[11], zs.stds[11]) + // negative OBI (ask-heavy)
        0.5 * zClip(x[10], zs.means[10], zs.stds[10]) - // deeper ±0.2% band (lower impact)
        0.5 * zClip(x[4], zs.means[4], zs.stds[4]) +   // lower ATR (lower overshoot drag)
        0.5 * zClip(x[6], zs.means[6], zs.stds[6]) +   // aggressive buyers absorbed
        0.4 * zClip(x[8], zs.means[8], zs.stds[8]) -   // positive funding received by short
        0.3 * zClip(Math.abs(x[9]), 0, Math.max(0.05, zs.stds[9])) // smaller basis anomaly
      );
      const trSmp = tr.map((r) => simpleScore(r.x)).sort((a, c) => a - c);
      const smpCut = trSmp[Math.floor((trSmp.length - 1) * 0.90)];

      const tePA = te.map((r) => predictLinearFold(mA, r.x));
      const tePB = te.map((r) => predictLinearFold(mB, r.x));
      const tePBar = te.map((r) => predictL2LogRegFold(mBar, r.x));
      const tePS = te.map((r) => simpleScore(r.x));

      foldDiags[ek].push({
        fold: f.name, trainN: tr.length, testN: te.length, h1InTrain: h1InTr, qH1Clamped: r4(qH1),
        mA: { sel: mA.selNames, w: Object.fromEntries(mA.selNames.map((nm, i) => [nm, r4(mA.w[i])])), b: r4(mA.b), cut90: r3(mA.trainTop10Cut), cutH1F: r3(cutH1F), diagDir: regressionDiagnostics(tePA, te.map((r) => r[df])) },
        mB: { sel: mB.selNames, w: Object.fromEntries(mB.selNames.map((nm, i) => [nm, r4(mB.w[i])])), b: r4(mB.b), cut90: r3(mB.trainTop10Cut), diagNet: regressionDiagnostics(tePB, te.map((r) => r[nf])) },
        bar: { sel: mBar.selNames, w: Object.fromEntries(mBar.selNames.map((nm, i) => [nm, r4(mBar.w[i])])), cut90: r4(mBar.trainTop10Cut), cal: calibrationStats(tePBar, te.map((r) => r.yBar)) },
        smpCut90: r3(smpCut),
      });

      for (let i = 0; i < te.length; i++) {
        const r = te[i];
        const base = { sym: r.sym, gi: r.gi, entryTs: r.entryTs, qv24: r.qv24, liq: r.liq, vol: r.vol, reg: r.reg, btcRet4h: r.btcRet4h, status: 'EXECUTED', dirNetPct: r[df], netPct: r[nf] };
        oofDiag[ek].pA.push(tePA[i]); oofDiag[ek].yDir.push(r[df]);
        oofDiag[ek].pB.push(tePB[i]); oofDiag[ek].yNet.push(r[nf]);
        oofDiag[ek].pS.push(tePS[i]); oofDiag[ek].pBar.push(tePBar[i]); oofDiag[ek].yBar.push(r.yBar);
        if (tePA[i] >= mA.trainTop10Cut) h3Sel[ek].M3A.push(base);
        if (tePB[i] >= mB.trainTop10Cut) h3Sel[ek].M3B.push(base);
        if (tePA[i] >= cutH1F) h3Sel[ek].M3A_H1F.push(base);
        if (tePBar[i] >= mBar.trainTop10Cut) h3Sel[ek].BAR.push(base);
        if (tePS[i] >= smpCut) h3Sel[ek].SMP.push(base);
      }
    }
  }
  const oofRegSummary = {
    E1: { mA_dir: regressionDiagnostics(oofDiag.E1.pA, oofDiag.E1.yDir), mB_net: regressionDiagnostics(oofDiag.E1.pB, oofDiag.E1.yNet), simple_dir: regressionDiagnostics(oofDiag.E1.pS, oofDiag.E1.yDir), barrier_cal: calibrationStats(oofDiag.E1.pBar, oofDiag.E1.yBar) },
    E2: { mA_dir: regressionDiagnostics(oofDiag.E2.pA, oofDiag.E2.yDir), mB_net: regressionDiagnostics(oofDiag.E2.pB, oofDiag.E2.yNet), simple_dir: regressionDiagnostics(oofDiag.E2.pS, oofDiag.E2.yDir), barrier_cal: calibrationStats(oofDiag.E2.pBar, oofDiag.E2.yBar) },
  };
  h3Cands.length = 0;

  // Match exact (gi, liq, vol, reg) random controls (200-draw MC)
  const mH1E1 = matchPoolExactTsLiqVolReg(h1BkE1, poolE1, poolE1, 601);
  const mH1E2 = matchPoolExactTsLiqVolReg(h1BkE2, poolE2, poolE2, 602);
  const mH2E1 = matchPoolExactTsLiqVolReg(h2BkE1, poolE1, poolE1, 603);
  const mH2E2 = matchPoolExactTsLiqVolReg(h2BkE2, poolE2, poolE2, 604);
  const mH3E1 = matchPoolExactTsLiqVolReg(h3Sel.E1.M3A, poolE1, poolE1, 605);
  const mH3E2 = matchPoolExactTsLiqVolReg(h3Sel.E2.M3A, poolE2, poolE2, 606);
  poolE1.length = 0; poolE2.length = 0;

  const oofStart = FOLDS[0].teStart;
  const eps5Oof = episodes5.filter((e) => e.onsetTs >= oofStart);
  const eps12Oof = episodes12.filter((e) => e.onsetTs >= oofStart);
  const naiveSigsAll = h3NaiveE1.map((t) => ({ sym: t.sym, entryTs: t.entryTs }));
  const naiveSigsOof = naiveSigsAll.filter((t) => t.entryTs >= oofStart);

  // ================= Sequential Group Hydration (keeps peak heap < 250MB!) =================
  // --- Group 1: H1 ---
  const hydH1 = await hydrateGroup([h1BkE1, h1BkE2, h1NoBkE1, h1NoBkE2, h1RawE1, h1RawE2, mH1E1.pickedB, mH1E2.pickedB], monthlyFiles, 'H1');
  const h1NoBkE1B = attachFromHyd(h1NoBkE1, hydH1, 'e1B');
  const h1NoBkE2B = attachFromHyd(h1NoBkE2, hydH1, 'e2B');
  const h1C1E1B = hydPicked(mH1E1, hydH1, 'e1B'), h1C1E1S = hydPicked(mH1E1, hydH1, 'e1S');
  const h1C1E2B = hydPicked(mH1E2, hydH1, 'e2B'), h1C1E2S = hydPicked(mH1E2, hydH1, 'e2S');
  const h1Out = {
    E1: [
      summarizeArm('H1_MIRROR_ASK_ABSORP', E1, attachFromHyd(h1BkE1, hydH1, 'e1B'), attachFromHyd(h1BkE1, hydH1, 'e1S'), h1NoBkE1B, mH1E1, h1C1E1B, episodes5, episodes12, naiveSigsAll),
      summarizeArm('C1_NO_BOOK_PRICE_OI_ONLY', E1, h1NoBkE1B, attachFromHyd(h1NoBkE1, hydH1, 'e1S'), null, null, null, episodes5, episodes12, naiveSigsAll, true),
      summarizeArm('C1_RAW_ABSORP_NO_BOOK', E1, attachFromHyd(h1RawE1, hydH1, 'e1B'), attachFromHyd(h1RawE1, hydH1, 'e1S'), null, null, null, episodes5, episodes12, naiveSigsAll, true),
      summarizeArm('C1_EXACT_TS_LIQ_VOL_REG_RAND', E1, h1C1E1B, h1C1E1S, null, null, null, episodes5, episodes12, naiveSigsAll, true),
    ],
    E2: [
      summarizeArm('H1_MIRROR_ASK_ABSORP', E2, attachFromHyd(h1BkE2, hydH1, 'e2B'), attachFromHyd(h1BkE2, hydH1, 'e2S'), h1NoBkE2B, mH1E2, h1C1E2B, episodes5, episodes12, naiveSigsAll),
      summarizeArm('C1_NO_BOOK_PRICE_OI_ONLY', E2, h1NoBkE2B, attachFromHyd(h1NoBkE2, hydH1, 'e2S'), null, null, null, episodes5, episodes12, naiveSigsAll, true),
      summarizeArm('C1_RAW_ABSORP_NO_BOOK', E2, attachFromHyd(h1RawE2, hydH1, 'e2B'), attachFromHyd(h1RawE2, hydH1, 'e2S'), null, null, null, episodes5, episodes12, naiveSigsAll, true),
      summarizeArm('C1_EXACT_TS_LIQ_VOL_REG_RAND', E2, h1C1E2B, h1C1E2S, null, null, null, episodes5, episodes12, naiveSigsAll, true),
    ],
  };
  hydH1.clear();

  // --- Group 2: H2 ---
  const hydH2 = await hydrateGroup([h2BkE1, h2BkE2, h2NoBkE1, h2NoBkE2, mH2E1.pickedB, mH2E2.pickedB], monthlyFiles, 'H2');
  const h2NoBkE1B = attachFromHyd(h2NoBkE1, hydH2, 'e1B');
  const h2NoBkE2B = attachFromHyd(h2NoBkE2, hydH2, 'e2B');
  const h2C2E1B = hydPicked(mH2E1, hydH2, 'e1B'), h2C2E1S = hydPicked(mH2E1, hydH2, 'e1S');
  const h2C2E2B = hydPicked(mH2E2, hydH2, 'e2B'), h2C2E2S = hydPicked(mH2E2, hydH2, 'e2S');
  const h2Out = {
    E1: [
      summarizeArm('H2_AGG_ASK_RECOVERY_REV', E1, attachFromHyd(h2BkE1, hydH2, 'e1B'), attachFromHyd(h2BkE1, hydH2, 'e1S'), h2NoBkE1B, mH2E1, h2C2E1B, episodes5, episodes12, naiveSigsAll),
      summarizeArm('C2_NO_BOOK_FLOW_STALL_REV', E1, h2NoBkE1B, attachFromHyd(h2NoBkE1, hydH2, 'e1S'), null, null, null, episodes5, episodes12, naiveSigsAll, true),
      summarizeArm('C2_EXACT_TS_LIQ_VOL_REG_RAND', E1, h2C2E1B, h2C2E1S, null, null, null, episodes5, episodes12, naiveSigsAll, true),
    ],
    E2: [
      summarizeArm('H2_AGG_ASK_RECOVERY_REV', E2, attachFromHyd(h2BkE2, hydH2, 'e2B'), attachFromHyd(h2BkE2, hydH2, 'e2S'), h2NoBkE2B, mH2E2, h2C2E2B, episodes5, episodes12, naiveSigsAll),
      summarizeArm('C2_NO_BOOK_FLOW_STALL_REV', E2, h2NoBkE2B, attachFromHyd(h2NoBkE2, hydH2, 'e2S'), null, null, null, episodes5, episodes12, naiveSigsAll, true),
      summarizeArm('C2_EXACT_TS_LIQ_VOL_REG_RAND', E2, h2C2E2B, h2C2E2S, null, null, null, episodes5, episodes12, naiveSigsAll, true),
    ],
  };
  hydH2.clear();

  // --- Group 3: H3 ---
  const hydH3 = await hydrateGroup([
    h3Sel.E1.M3A, h3Sel.E1.M3B, h3Sel.E1.M3A_H1F, h3Sel.E1.BAR, h3Sel.E1.SMP,
    h3Sel.E2.M3A, h3Sel.E2.M3B, h3Sel.E2.M3A_H1F, h3Sel.E2.BAR, h3Sel.E2.SMP,
    h3NaiveE1, h3NaiveE2, mH3E1.pickedB, mH3E2.pickedB,
  ], monthlyFiles, 'H3');
  const h3C3E1B = hydPicked(mH3E1, hydH3, 'e1B'), h3C3E1S = hydPicked(mH3E1, hydH3, 'e1S');
  const h3C3E2B = hydPicked(mH3E2, hydH3, 'e2B'), h3C3E2S = hydPicked(mH3E2, hydH3, 'e2S');
  const h3Out = {
    foldDiags,
    oofRegSummary,
    E1: [
      summarizeArm('M3A_HUBER_RIDGE_DIRNET', E1, attachFromHyd(h3Sel.E1.M3A, hydH3, 'e1B'), attachFromHyd(h3Sel.E1.M3A, hydH3, 'e1S'), null, mH3E1, h3C3E1B, eps5Oof, eps12Oof, naiveSigsOof),
      summarizeArm('M3B_HUBER_RIDGE_TOTNET', E1, attachFromHyd(h3Sel.E1.M3B, hydH3, 'e1B'), attachFromHyd(h3Sel.E1.M3B, hydH3, 'e1S'), null, null, null, eps5Oof, eps12Oof, naiveSigsOof),
      summarizeArm('M3A_H1FREQ_DIRNET', E1, attachFromHyd(h3Sel.E1.M3A_H1F, hydH3, 'e1B'), attachFromHyd(h3Sel.E1.M3A_H1F, hydH3, 'e1S'), null, null, null, eps5Oof, eps12Oof, naiveSigsOof),
      summarizeArm('C3_BARRIER_SHORT_LOGREG', E1, attachFromHyd(h3Sel.E1.BAR, hydH3, 'e1B'), attachFromHyd(h3Sel.E1.BAR, hydH3, 'e1S'), null, null, null, eps5Oof, eps12Oof, naiveSigsOof, true),
      summarizeArm('C3_SIMPLE_SHORT_SCORE', E1, attachFromHyd(h3Sel.E1.SMP, hydH3, 'e1B'), attachFromHyd(h3Sel.E1.SMP, hydH3, 'e1S'), null, null, null, eps5Oof, eps12Oof, naiveSigsOof, true),
      summarizeArm('C3_NAIVE_SHORT_MOM', E1, attachFromHyd(h3NaiveE1, hydH3, 'e1B'), attachFromHyd(h3NaiveE1, hydH3, 'e1S'), null, null, null, episodes5, episodes12, naiveSigsAll, true),
      summarizeArm('C3_EXACT_TS_LIQ_VOL_REG_RAND', E1, h3C3E1B, h3C3E1S, null, null, null, eps5Oof, eps12Oof, naiveSigsOof, true),
    ],
    E2: [
      summarizeArm('M3A_HUBER_RIDGE_DIRNET', E2, attachFromHyd(h3Sel.E2.M3A, hydH3, 'e2B'), attachFromHyd(h3Sel.E2.M3A, hydH3, 'e2S'), null, mH3E2, h3C3E2B, eps5Oof, eps12Oof, naiveSigsOof),
      summarizeArm('M3B_HUBER_RIDGE_TOTNET', E2, attachFromHyd(h3Sel.E2.M3B, hydH3, 'e2B'), attachFromHyd(h3Sel.E2.M3B, hydH3, 'e2S'), null, null, null, eps5Oof, eps12Oof, naiveSigsOof),
      summarizeArm('M3A_H1FREQ_DIRNET', E2, attachFromHyd(h3Sel.E2.M3A_H1F, hydH3, 'e2B'), attachFromHyd(h3Sel.E2.M3A_H1F, hydH3, 'e2S'), null, null, null, eps5Oof, eps12Oof, naiveSigsOof),
      summarizeArm('C3_BARRIER_SHORT_LOGREG', E2, attachFromHyd(h3Sel.E2.BAR, hydH3, 'e2B'), attachFromHyd(h3Sel.E2.BAR, hydH3, 'e2S'), null, null, null, eps5Oof, eps12Oof, naiveSigsOof, true),
      summarizeArm('C3_SIMPLE_SHORT_SCORE', E2, attachFromHyd(h3Sel.E2.SMP, hydH3, 'e2B'), attachFromHyd(h3Sel.E2.SMP, hydH3, 'e2S'), null, null, null, eps5Oof, eps12Oof, naiveSigsOof, true),
      summarizeArm('C3_NAIVE_SHORT_MOM', E2, attachFromHyd(h3NaiveE2, hydH3, 'e2B'), attachFromHyd(h3NaiveE2, hydH3, 'e2S'), null, null, null, episodes5, episodes12, naiveSigsAll, true),
      summarizeArm('C3_EXACT_TS_LIQ_VOL_REG_RAND', E2, h3C3E2B, h3C3E2S, null, null, null, eps5Oof, eps12Oof, naiveSigsOof, true),
    ],
  };
  hydH3.clear();

  const summary = {
    labId: 'short_lab_r6',
    generatedAtUtc: new Date().toISOString(),
    elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    strictCutoffUtcIso: '2026-12-29T12:28:00Z',
    dataLabel: 'DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH',
    trialCounts: R6_TRIAL_COUNTS,
    finalResources: checkRes('FINAL'),
    audit,
    episodes5All: episodes5.length,
    episodes5Oof: eps5Oof.length,
    episodes12All: episodes12.length,
    episodes12Oof: eps12Oof.length,
    h1H2Separation,
    matchQuality: {
      H1_E1: { exact4Pct: mH1E1.exact4Pct, exact3NoVolPct: mH1E1.exact3NoVolPct, sameHourPct: mH1E1.sameHourPct, unmatched: mH1E1.unmatched, mc: mH1E1.mc },
      H1_E2: { exact4Pct: mH1E2.exact4Pct, exact3NoVolPct: mH1E2.exact3NoVolPct, sameHourPct: mH1E2.sameHourPct, unmatched: mH1E2.unmatched, mc: mH1E2.mc },
      H2_E1: { exact4Pct: mH2E1.exact4Pct, exact3NoVolPct: mH2E1.exact3NoVolPct, sameHourPct: mH2E1.sameHourPct, unmatched: mH2E1.unmatched, mc: mH2E1.mc },
      H2_E2: { exact4Pct: mH2E2.exact4Pct, exact3NoVolPct: mH2E2.exact3NoVolPct, sameHourPct: mH2E2.sameHourPct, unmatched: mH2E2.unmatched, mc: mH2E2.mc },
      H3_E1: { exact4Pct: mH3E1.exact4Pct, exact3NoVolPct: mH3E1.exact3NoVolPct, sameHourPct: mH3E1.sameHourPct, unmatched: mH3E1.unmatched, mc: mH3E1.mc },
      H3_E2: { exact4Pct: mH3E2.exact4Pct, exact3NoVolPct: mH3E2.exact3NoVolPct, sameHourPct: mH3E2.sameHourPct, unmatched: mH3E2.unmatched, mc: mH3E2.mc },
    },
    h1: h1Out,
    h2: h2Out,
    h3: h3Out,
  };

  await fs.writeFile(path.join(OUT, 'short_r6_summary.json'), JSON.stringify(summary, null, 2) + '\n');

  const regLines = [];
  const pushReg = (fam, exitId, a) => regLines.push(JSON.stringify({
    lab: 'short_lab_r6', fam, exit: exitId, arm: a.armId, isControl: a.isControl,
    n: a.executed, uniqueCoins: a.uniqueCoins, cens: a.censored,
    dirPct: a.decomp.avgDirNetPct, fundPct: a.decomp.avgFundPct, netPct: a.decomp.avgNetPct,
    s2xDirPct: a.decomp.stress2xDirNetPct, s2xNetPct: a.decomp.stress2xNetPct,
    eq15: a.primaryKill15?.finalEq ?? null, k15: a.primaryKill15?.killed ?? null,
    frEq15: a.fixedRiskKill15?.finalEq ?? null, ex10Eq15: a.exTop10Kill15?.finalEq ?? null,
    tDir: a.ciDir.tStat, verdict: a.verdict,
    cumShort: R6_TRIAL_COUNTS.cumulativeShort, cumGlobal: R6_TRIAL_COUNTS.cumulativeGlobal,
  }));
  for (const a of h1Out.E1) pushReg('H1', 'E1', a);
  for (const a of h1Out.E2) pushReg('H1', 'E2', a);
  for (const a of h2Out.E1) pushReg('H2', 'E1', a);
  for (const a of h2Out.E2) pushReg('H2', 'E2', a);
  for (const a of h3Out.E1) pushReg('H3', 'E1', a);
  for (const a of h3Out.E2) pushReg('H3', 'E2', a);
  await fs.writeFile(path.join(R6, 'trial_registry.jsonl'), regLines.join('\n') + '\n');

  console.log(`\nSHORT LAB R6 COMPLETE in ${summary.elapsedSec}s | armsLogged=${regLines.length} | ${JSON.stringify(summary.finalResources)}`);
}

main().catch((err) => { console.error('FATAL:', err); process.exit(1); });
