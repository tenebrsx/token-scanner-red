/**
 * run_long_lab_r4.mjs — Memory-Safe Low-Output Streaming Runner for Strong Long Trigger Lab R4
 *
 * Uses local ~/token_scanner_cache/hires_s3 (26 dirs, 4,649 coin-day files, May 15–Dec 25 2026).
 * Strictly sequential 1 coin in memory, ZERO heavy checkpoints, <= 512MB heap / <= 768MB RSS.
 * Zero network calls, zero edits outside long_trigger_lab_r4, zero post-08:28 AST Dec 29 pilot reads.
 *
 * Usage:
 *   nice -n 15 node --max-old-space-size=512 \
 *     research/vanilla_timing_lab/long_trigger_lab_r4/run_long_lab_r4.mjs --headroom-verified
 */
import fs from 'node:fs/promises';
import { createReadStream, statfsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import readline from 'node:readline';
import {
  CUTOFF_MS, M1, M15, HOUR, DAY, R4_TRIAL_COUNTS,
  r2, r3, r4, pct, mean, ymOf,
  isExcludedLongSym, makeRng,
  mergeFundingVaults, lastFundingBpsAsOf, computeRollingBeta,
  liqTierR3, btcRegR3,
  isValidBookTuple, estimateBandImpactBps, simPassiveLimitBound,
  computeFirstHitBarrier, simulateLongContiguous1m, simulateLongPortfolio1x,
  dayBlockCiAndAdj, removeTop5PctMean,
  fitHuberRidgeFold, predictLinearFold, regressionDiagnostics,
  fitTrainZScaler, zClip,
  fitL2LogRegFold, predictL2LogRegFold, calibrationStats,
  episodeAndLeadStats, matchPoolExactTsLiqReg,
} from './lib_long_lab_r4.mjs';

if (!process.argv.includes('--headroom-verified')) {
  console.error('REFUSED: pass --headroom-verified after confirming no competing heavy lab and healthy RAM/disk.');
  process.exit(2);
}

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const R1_EVENTS = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r1/results/18m_events.jsonl.gz');
const R4 = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r4');
const OUT = path.join(R4, 'results');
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
const E2 = { maxHoldMin: 1440, slFrac: 0.08, tpFrac: 0.16 };
const E1 = { maxHoldMin: 2880, slFrac: 0.15, tpFrac: null };

const FEAT_NAMES = [
  'res72s4', 'ret4h', 'chg24', 'distEma16Pct', 'atr15mPct', 'bbPct7d',
  'takerImb15m', 'oiBaseChg4h', 'frBps', 'premClosePct', 'logDepth02Ratio',
];
const SIMPLE_IDX = [10, 4, 6, 7, 9]; // logDepth02Ratio, atr15mPct, takerImb15m, oiBaseChg4h, premClosePct

function checkRes(tag) {
  const mu = process.memoryUsage();
  const rssMb = Math.round(mu.rss / 1048576);
  const heapMb = Math.round(mu.heapUsed / 1048576);
  const st = statfsSync('/');
  const freeGiB = Number(((st.bavail * st.bsize) / (1024 ** 3)).toFixed(2));
  if (rssMb > 740) throw new Error(`SAFETY_ABORT_RSS(${tag}): rss=${rssMb}MB heap=${heapMb}MB`);
  if (heapMb > 490) throw new Error(`SAFETY_ABORT_HEAP(${tag}): heap=${heapMb}MB rss=${rssMb}MB`);
  if (freeGiB < 9.0) throw new Error(`SAFETY_ABORT_DISK(${tag}): free=${freeGiB}GiB`);
  return { rssMb, heapMb, freeGiB };
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzLines(fp, onRow) {
  await new Promise((res, rej) => {
    const rs = createReadStream(fp);
    const gz = zlib.createGunzip();
    const rl = readline.createInterface({ input: gz, crlfDelay: Infinity });
    gz.on('error', rej); rs.on('error', rej);
    rl.on('line', (ln) => { if (ln) onRow(JSON.parse(ln)); });
    rl.on('close', res);
    rs.pipe(gz);
  });
}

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

async function loadCoinHires(sym, monthlyFiles) {
  const dir = path.join(HIRES, sym);
  const days = (await fs.readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  if (!days.length) return null;
  const firstDayMs = Date.parse(`${days[0].slice(0, 10)}T00:00:00Z`);
  const lastDayMs = Date.parse(`${days[days.length - 1].slice(0, 10)}T00:00:00Z`);
  const totalMin = Math.floor((lastDayMs + DAY - firstDayMs) / M1);
  const totalM5 = Math.ceil(totalMin / 5);

  const m1O = new Float64Array(totalMin), m1H = new Float64Array(totalMin);
  const m1L = new Float64Array(totalMin), m1C = new Float64Array(totalMin);
  const m1Prem = new Float64Array(totalMin).fill(NaN);
  const m1B02 = new Float64Array(totalMin), m1A02 = new Float64Array(totalMin);
  const m1B1 = new Float64Array(totalMin), m1A1 = new Float64Array(totalMin);
  const m1Obi02 = new Float64Array(totalMin).fill(NaN), m1Obi1 = new Float64Array(totalMin).fill(NaN);
  const m1BookOk = new Uint8Array(totalMin);
  const m5OiBase = new Float64Array(totalM5);
  const barsMap = new Map();

  for (const fn of days) {
    const d = await readJson(path.join(dir, fn));
    if (!d) continue;
    for (const r of (d.klines1m || [])) {
      const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4];
      if (!(ts >= firstDayMs && ts < CUTOFF_MS && o > 0 && h > 0 && l > 0 && c > 0)) continue;
      const mi = Math.floor((ts - firstDayMs) / M1);
      if (mi >= 0 && mi < totalMin) { m1O[mi] = o; m1H[mi] = h; m1L[mi] = l; m1C[mi] = c; }
      const t15 = Math.floor(ts / M15) * M15;
      let b = barsMap.get(t15);
      if (!b) { b = { ts: t15, o, h, l, c, v: 0, qv: 0, tbv: 0, cnt: 0, fTs: ts, lTs: ts }; barsMap.set(t15, b); }
      if (ts < b.fTs) { b.o = o; b.fTs = ts; }
      if (ts >= b.lTs) { b.c = c; b.lTs = ts; }
      if (h > b.h) b.h = h; if (l < b.l) b.l = l;
      b.v += +r[5] || 0; b.qv += +r[6] || 0; b.tbv += +r[8] || 0; b.cnt++;
    }
    for (const r of (d.premium1m || [])) {
      const ts = +r[0], pv = +r[4];
      if (!(ts >= firstDayMs && ts < CUTOFF_MS) || !Number.isFinite(pv)) continue;
      const mi = Math.floor((ts - firstDayMs) / M1);
      if (mi >= 0 && mi < totalMin) m1Prem[mi] = pv * 100; // pct
    }
    for (const r of (d.book1m || [])) {
      // Verified schema: [mTs, b02, a02, b1, a1, b5, a5, obi02, obi1, obi2, obi5]
      if (!isValidBookTuple(r)) continue;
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
  // Funding merged across mega_7y + hires monthly + 4 vaults with minute-bucket ms-jitter dedupe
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
  const bookPrevRow = (ts) => {
    // STRICTLY prev closed minute: ts - M1!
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
    // Closed 5m snapshot strictly <= ts - M5
    const i5 = Math.floor((ts - M5 - firstDayMs) / M5);
    if (i5 < 0 || i5 >= totalM5 || !(m5OiBase[i5] > 0)) return null;
    return m5OiBase[i5];
  };
  const bars = [...barsMap.values()].sort((a, b) => a.ts - b.ts);
  return { firstDayMs, totalMin, bars, m1O, m1H, m1L, m1C, m1Get, bookPrevRow, premPrevPct, oiAsOf, m1BookOk, m1B1, m1A1, m1Obi02, m1Obi1, fList: fMerged.list, fConflicts: fMerged.conflicts, fJitter: fMerged.jitterDeduped };
}

const cleanPort = (p) => p ? {
  n: p.n, uniqueCoins: p.uniqueCoins, wrPct: p.wrPct, pf: p.pf,
  finalEq: p.finalEq, dirEq: p.dirEq,
  cumPriceNoSlipUsd: p.cumPriceNoSlipUsd, cumSlSlipUsd: p.cumSlSlipUsd,
  cumFundUsd: p.cumFundUsd, cumFeeUsd: p.cumFeeUsd,
  maxRealDdPct: p.maxRealDdPct, maxMtmDdPct: p.maxMtmDdPct,
  killed: p.killed, killedReason: p.killedReason, killedAtIso: p.killedAtIso,
  skippedConc: p.skippedConc, skippedSym: p.skippedSym, skippedGross: p.skippedGross, skippedKilled: p.skippedKilled,
  accountingErrUsd: Number(p.accountingErrUsd.toExponential(2)),
} : null;

function summarizeArm(armId, rawBase, rawStress, ctrlBase, episodes, vanSigs) {
  const execB = rawBase.filter((t) => t.status === 'EXECUTED');
  const execS = rawStress.filter((t) => t.status === 'EXECUTED');
  const censCounts = {};
  for (const t of rawBase) if (t.status !== 'EXECUTED') censCounts[t.status] = (censCounts[t.status] || 0) + 1;
  const avg = (a, fn) => (a.length ? r3(mean(a.map(fn))) : null);
  const decomp = {
    avgPriceNoSlipPct: avg(execB, (t) => t.priceNoSlipPct),
    avgSlSlipPct: avg(execB, (t) => t.slSlipPct),
    avgFeePct: avg(execB, (t) => t.feePct),
    avgFundPct: avg(execB, (t) => t.fundingPct),
    avgDirNetPct: avg(execB, (t) => t.dirNetPct),
    avgNetPct: avg(execB, (t) => t.netPct),
    avgBinRefDirPct: avg(execB, (t) => t.dirNetPct + 0.30), // 0.40% repo - 0.10% Binance VIP0 ref
    avgBinRefNetPct: avg(execB, (t) => t.netPct + 0.30),
    avgImpactUpperEntryBps: avg(execB, (t) => t.impactUpperBps ?? 0),
    stress2xDirNetPct: avg(execS, (t) => t.dirNetPct),
    stress2xNetPct: avg(execS, (t) => t.netPct),
    exTop5DirPct: removeTop5PctMean(execB, (t) => t.dirNetPct),
    exTop5NetPct: removeTop5PctMean(execB, (t) => t.netPct),
  };
  const pB = simulateLongPortfolio1x(execB, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  const pS = simulateLongPortfolio1x(execS, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  const pNK = simulateLongPortfolio1x(execB, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: false });
  const pnlByCoin = new Map();
  for (const t of pB.taken) pnlByCoin.set(t.trade.sym, (pnlByCoin.get(t.trade.sym) || 0) + t.pnlUsd);
  const ranked = [...pnlByCoin.entries()].sort((a, b) => b[1] - a[1]);
  const top10 = new Set(ranked.slice(0, 10).map((x) => x[0]));
  const pEx10 = simulateLongPortfolio1x(execB.filter((t) => !top10.has(t.sym)), { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });

  const ciNet = dayBlockCiAndAdj(execB, (t) => t.netPct, R4_TRIAL_COUNTS.cumulativeLong, R4_TRIAL_COUNTS.cumulativeGlobal);
  const ciDir = dayBlockCiAndAdj(execB, (t) => t.dirNetPct, R4_TRIAL_COUNTS.cumulativeLong, R4_TRIAL_COUNTS.cumulativeGlobal);
  const oppHits = execB.filter((t) => t.opp12 === 1).length;
  const oppDen = execB.filter((t) => t.opp12 === 0 || t.opp12 === 1).length;
  const ctrlExec = ctrlBase ? ctrlBase.filter((t) => t.status === 'EXECUTED') : null;
  const alphaVsCtrl = ctrlExec && ctrlExec.length && execB.length ? {
    ctrlN: ctrlExec.length,
    ctrlNetPct: r3(mean(ctrlExec.map((t) => t.netPct))),
    ctrlDirPct: r3(mean(ctrlExec.map((t) => t.dirNetPct))),
    deltaNetPct: r3(mean(execB.map((t) => t.netPct)) - mean(ctrlExec.map((t) => t.netPct))),
    deltaDirPct: r3(mean(execB.map((t) => t.dirNetPct)) - mean(ctrlExec.map((t) => t.dirNetPct))),
  } : null;

  const byMonth = {};
  for (const t of execB) (byMonth[ymOf(t.entryTs)] ||= []).push(t);
  return {
    armId,
    emptyOrTinyFlag: execB.length < 30 ? 'NOT_PASS_TINY_OR_EMPTY' : null,
    signals: rawBase.length,
    executed: execB.length,
    censored: rawBase.length - execB.length,
    censCounts,
    opp12PrecisionPct: oppDen ? pct(oppHits, oppDen) : null,
    decomp,
    ciNet, ciDir,
    primaryKill15: cleanPort(pB),
    stress2xKill15: cleanPort(pS),
    diagNoKill: cleanPort(pNK),
    exTop10Kill15: cleanPort(pEx10),
    top1Coin: ranked[0] ? { sym: ranked[0][0], usd: r2(ranked[0][1]) } : null,
    top5Usd: r2(ranked.slice(0, 5).reduce((s, x) => s + x[1], 0)),
    alphaVsCtrl,
    epStats: episodes ? episodeAndLeadStats(execB, episodes, vanSigs) : null,
    monthly: Object.fromEntries(Object.entries(byMonth).sort().map(([ym, a]) => [ym, { n: a.length, dir: r3(mean(a.map((x) => x.dirNetPct))), net: r3(mean(a.map((x) => x.netPct))) }])),
  };
}

async function main() {
  const t0 = Date.now();
  const monthlyFiles = (await fs.readdir(FDIR_HM)).filter((f) => f.endsWith('.json')).sort();
  const btcPx = await loadBtcPx15();
  const allDirs = (await fs.readdir(HIRES)).filter((d) => !d.startsWith('_') && !isExcludedLongSym(d)).sort();

  // Load unchanged R1 A4_SMOOTH_EQ1H timestamps intersecting hires_s3
  const a4BySym = new Map();
  const vanHiresSigs = [];
  await readGzLines(R1_EVENTS, (o) => {
    if (o.arm === 'A4_SMOOTH_EQ1H' && o.execTs >= D0 && o.execTs <= D1) {
      if (!a4BySym.has(o.sym)) a4BySym.set(o.sym, new Set());
      a4BySym.get(o.sym).add(o.execTs);
      if (allDirs.includes(o.sym)) vanHiresSigs.push({ sym: o.sym, entryTs: o.execTs });
    }
  });
  console.log(`Loaded hires_s3 alts=${allDirs.length}, BTC15m=${btcPx.size}, A4_in_hires=${vanHiresSigs.length} | ${JSON.stringify(checkRes('INIT'))}`);

  const audit = {
    altsScanned: 0, fundingConflicts: 0, fundingJitterDeduped: 0,
    totalEligBars: 0,
    h1BlockedNoBook: 0, h1BlockedNoOi: 0, h1BlockedNoPrem: 0, h1BlockedNoFund: 0, h1BlockedOther: 0, h1Censored: 0,
    h2BlockedNoBook: 0, h2ExitBookMissing: 0,
    h3NoBookCandidates: 0, h3BlockedNoBook: 0, h3Fired: 0,
  };

  const h1Cands = []; // compact scalars only (marks attached later ONLY for selected sets!)
  const h1MomE2B = [], h1MomE2S = [], h1MomE1B = [], h1MomE1S = [];
  const h1A4E2B = [], h1A4E2S = [], h1A4E1B = [], h1A4E1S = [];
  const h2Records = { MOM: [], A4: [] };
  const h3BookE2B = [], h3BookE2S = [], h3BookE1B = [], h3BookE1S = [];
  const h3NoBkE2B = [], h3NoBkE2S = [], h3NoBkE1B = [], h3NoBkE1S = [];
  const poolE2 = [], poolE1 = []; // book-valid exact (gi, liq, reg) pool scalars
  const episodes12 = [];
  const rngPool = makeRng(2026124001);

  for (let ci = 0; ci < allDirs.length; ci++) {
    const sym = allDirs[ci];
    const data = await loadCoinHires(sym, monthlyFiles);
    if (!data || data.bars.length < 400) continue;
    audit.altsScanned++;
    audit.fundingConflicts += data.fConflicts;
    audit.fundingJitterDeduped += data.fJitter;

    const bars = data.bars, n = bars.length;
    const qvPref = new Float64Array(n + 1), ema16 = new Float64Array(n), tr = new Float64Array(n);
    const bbW = new Float64Array(n).fill(NaN), atrPct15 = new Float64Array(n).fill(NaN);
    const pxMap = new Map();
    let sum20 = 0, sq20 = 0, trSum14 = 0;
    for (let i = 0; i < n; i++) {
      const b = bars[i];
      pxMap.set(b.ts, b.c);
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

    const a4Set = a4BySym.get(sym);
    let cdH1 = -Infinity, cdMom = -Infinity, cdH3Bk = -Infinity, cdH3NoBk = -Infinity, lastEp = -Infinity;

    const recordH2 = (group, execTs, meta, opp12) => {
      const bp = data.bookPrevRow(execTs);
      const prem = data.premPrevPct(execTs);
      const miPrev = Math.floor((execTs - M1 - data.firstDayMs) / M1);
      const atr1mPct = miPrev >= 0 && miPrev < data.totalMin && data.m1C[miPrev] > 0
        ? ((data.m1H[miPrev] - data.m1L[miPrev]) / data.m1C[miPrev]) * 100 : null;
      const imp = estimateBandImpactBps(50, bp, 'BUY');
      if (!imp.ok) { audit.h2BlockedNoBook++; return; }
      const tkr = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
      const dly = simulateLongContiguous1m(execTs + M1, data.m1Get, data.fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
      const pLo = simPassiveLimitBound(execTs, data.m1Get, data.fList, { boundMode: 'LOWER_TRADE_THROUGH', ...E2 });
      const pHi = simPassiveLimitBound(execTs, data.m1Get, data.fList, { boundMode: 'UPPER_TOUCH_DIAG', ...E2 });
      if (tkr.status !== 'EXECUTED') return;
      const impExit = estimateBandImpactBps(50, data.bookPrevRow(tkr.exitTs), 'SELL');
      if (!impExit.ok) audit.h2ExitBookMissing++;
      const exitImpBps = impExit.ok ? impExit.upperBps : imp.upperBps;
      const totalImpPct = (imp.upperBps + exitImpBps) / 100;
      const estCostBps = 20 + imp.upperBps + 0.5 * (atr1mPct || 0) * 100 + Math.abs(prem || 0) * 100;
      const skipGate = estCostBps > 45;
      h2Records[group].push({
        sym, entryTs: execTs, opp12,
        estCostBps: r2(estCostBps), skipGate,
        entryImpBps: imp.upperBps, exitImpBps,
        takerDirPct: tkr.dirNetPct - totalImpPct,
        takerNetPct: tkr.netPct - totalImpPct,
        takerRawDirPct: tkr.dirNetPct,
        takerBinRefDirPct: tkr.dirNetPct - totalImpPct + 0.30,
        taker2xDirPct: tkr.dirNetPct - totalImpPct * 2 - 0.40 - (tkr.slSlipPct || 0), // extra 2% SL overshoot = another 1x slSlipPct
        delayDirPct: dly.status === 'EXECUTED' ? dly.dirNetPct - totalImpPct : null,
        delayNetPct: dly.status === 'EXECUTED' ? dly.netPct - totalImpPct : null,
        passLoStatus: pLo.status, passLoDirPct: pLo.dirNetPct, passLoNetPct: pLo.netPct,
        passHiStatus: pHi.status, passHiDirPct: pHi.dirNetPct, passHiNetPct: pHi.netPct,
      });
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
      const bNow = btcPx.get(b.ts), b4h = btcPx.get(b.ts - 4 * HOUR);
      const btcRet4h = bNow > 0 && b4h > 0 ? ((bNow - b4h) / b4h) * 100 : null;
      const liq = liqTierR3(qv24), reg = btcRegR3(btcRet4h);
      const meta = { sym, gi, entryTs: execTs, qv24: Math.round(qv24), liq, reg };

      // 12%/-6% 24h episode discovery (closed 15m SL-first, 12h dedup)
      if (k + 96 < n && bars[k + 96].ts === b.ts + 96 * M15 && execTs - lastEp >= 12 * HOUR) {
        const tpPx = b.c * 1.12, slPx = b.c * 0.94;
        let hit = false;
        for (let jj = k + 1; jj <= k + 96; jj++) { if (bars[jj].l <= slPx) break; if (bars[jj].h >= tpPx) { hit = true; break; } }
        if (hit) { lastEp = execTs; episodes12.push({ sym, onsetTs: execTs }); }
      }

      // Legacy A4 ref inside hires_s3
      if (a4Set?.has(execTs)) {
        const e2B = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
        const e2S = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
        const e1B = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
        const e1S = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
        const br = computeFirstHitBarrier(execTs, data.m1Get, data.fList, { tpFrac: 0.12, slFrac: 0.06, holdMin: 1440 });
        const opp12 = br.status === 'OK' ? br.y : null;
        h1A4E2B.push({ ...meta, ...e2B, opp12 }); h1A4E2S.push({ ...meta, ...e2S, opp12 });
        h1A4E1B.push({ ...meta, ...e1B, opp12 }); h1A4E1S.push({ ...meta, ...e1S, opp12 });
        recordH2('A4', execTs, meta, opp12);
      }

      const p24 = pxMap.get(b.ts - DAY), p4 = pxMap.get(b.ts - 4 * HOUR), p1 = pxMap.get(b.ts - HOUR);
      if (!(p24 > 0 && p4 > 0 && p1 > 0)) continue;
      const chg24 = ((b.c - p24) / p24) * 100;
      const ret4h = ((b.c - p4) / p4) * 100;
      const ret1h = ((b.c - p1) / p1) * 100;
      const ret15m = ((b.c - b.o) / b.o) * 100;
      const takerImb15m = b.v > 0 ? ((2 * b.tbv - b.v) / b.v) * 100 : null;
      const atr15 = Number.isFinite(atrPct15[k]) ? atrPct15[k] : null;
      const bpPrev = data.bookPrevRow(execTs);

      // Exact-time book-valid matched-random pool (10% sampling across 24 alts for high exact-bar match rate!)
      if (bpPrev && rngPool() < 0.10) {
        const e2B = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
        const e1B = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
        if (e2B.status === 'EXECUTED' && e1B.status === 'EXECUTED') {
          poolE2.push({ sym, gi, entryTs: execTs, qv24: meta.qv24, liq, reg, status: 'EXECUTED', netPct: e2B.netPct, dirNetPct: e2B.dirNetPct });
          poolE1.push({ sym, gi, entryTs: execTs, qv24: meta.qv24, liq, reg, status: 'EXECUTED', netPct: e1B.netPct, dirNetPct: e1B.dirNetPct });
        }
      }

      // Plain momentum baseline (12h CD) + H2 frozen signals
      if (ret4h > 0 && chg24 > 0 && takerImb15m != null && takerImb15m > 0 && execTs - cdMom >= DEDUP_MS) {
        cdMom = execTs;
        const e2B = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
        const e2S = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
        const e1B = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
        const e1S = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
        const br = computeFirstHitBarrier(execTs, data.m1Get, data.fList, { tpFrac: 0.12, slFrac: 0.06, holdMin: 1440 });
        const opp12 = br.status === 'OK' ? br.y : null;
        h1MomE2B.push({ ...meta, ...e2B, opp12 }); h1MomE2S.push({ ...meta, ...e2S, opp12 });
        h1MomE1B.push({ ...meta, ...e1B, opp12 }); h1MomE1S.push({ ...meta, ...e1S, opp12 });
        recordH2('MOM', execTs, meta, opp12);
      }

      // ---------- H3: Quiet Pre-Discovery Cumulative-Band Absorption Persistence ----------
      if (Math.abs(ret15m) <= 1.0 && Math.abs(ret1h) <= 2.5 && takerImb15m != null && takerImb15m <= -5) {
        const oiNow = data.oiAsOf(execTs), oiPrev15 = data.oiAsOf(execTs - M15);
        if (oiNow != null && oiPrev15 != null && oiNow >= oiPrev15) {
          audit.h3NoBookCandidates++;
          if (execTs - cdH3NoBk >= DEDUP_MS) {
            cdH3NoBk = execTs;
            const e2B = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
            const e2S = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
            const e1B = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
            const e1S = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
            const br = computeFirstHitBarrier(execTs, data.m1Get, data.fList, { tpFrac: 0.12, slFrac: 0.06, holdMin: 1440 });
            const opp12 = br.status === 'OK' ? br.y : null;
            h3NoBkE2B.push({ ...meta, ...e2B, opp12 }); h3NoBkE2S.push({ ...meta, ...e2S, opp12 });
            h3NoBkE1B.push({ ...meta, ...e1B, opp12 }); h3NoBkE1S.push({ ...meta, ...e1S, opp12 });
          }
          // Check strict 15 closed book1m minutes [execTs-15m .. execTs-1m]
          let validCnt = 0, persistCnt = 0;
          const ratios = [];
          for (let m = 15; m >= 1; m--) {
            const mi = Math.floor((execTs - m * M1 - data.firstDayMs) / M1);
            if (mi < 0 || mi >= data.totalMin || !data.m1BookOk[mi]) continue;
            validCnt++;
            if (data.m1Obi02[mi] >= 0.10 && data.m1Obi1[mi] >= 0.10) persistCnt++;
            if (data.m1A1[mi] > 0) ratios.push(data.m1B1[mi] / data.m1A1[mi]);
          }
          if (validCnt < 14 || ratios.length < 6) audit.h3BlockedNoBook++;
          else {
            const first3 = mean(ratios.slice(0, 3)), last3 = mean(ratios.slice(-3));
            if (persistCnt >= 12 && last3 > first3 && execTs - cdH3Bk >= DEDUP_MS) {
              cdH3Bk = execTs; audit.h3Fired++;
              const e2B = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
              const e2S = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
              const e1B = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
              const e1S = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
              const br = computeFirstHitBarrier(execTs, data.m1Get, data.fList, { tpFrac: 0.12, slFrac: 0.06, holdMin: 1440 });
              const opp12 = br.status === 'OK' ? br.y : null;
              h3BookE2B.push({ ...meta, ...e2B, opp12 }); h3BookE2S.push({ ...meta, ...e2S, opp12 });
              h3BookE1B.push({ ...meta, ...e1B, opp12 }); h3BookE1S.push({ ...meta, ...e1S, opp12 });
            }
          }
        }
      }

      // ---------- H1 Candidate Pool (1/coin/12h, strict complete features) ----------
      if ((Math.abs(chg24) >= 2 || (atr15 != null && atr15 >= 0.8)) && execTs - cdH1 >= DEDUP_MS) {
        if (!bpPrev) { audit.h1BlockedNoBook++; continue; }
        const oiNow = data.oiAsOf(execTs), oi4h = data.oiAsOf(execTs - 4 * HOUR);
        if (!(oiNow > 0 && oi4h > 0)) { audit.h1BlockedNoOi++; continue; }
        const premClosePct = data.premPrevPct(execTs);
        if (premClosePct == null) { audit.h1BlockedNoPrem++; continue; }
        const frBps = lastFundingBpsAsOf(data.fList, execTs);
        if (frBps == null) { audit.h1BlockedNoFund++; continue; }
        const hEnd = Math.floor(b.ts / HOUR) * HOUR;
        const j = hrIdx.get(hEnd);
        const bbValid = Number.isFinite(bbW[k]);
        if (j == null || j < 72 || !bbValid || takerImb15m == null || atr15 == null) { audit.h1BlockedOther++; continue; }
        const beta = computeRollingBeta(hrAltR.slice(j - 72, j), hrBtcR.slice(j - 72, j));
        const bEnd = btcPx.get(hrTs[j - 4]), bSt = btcPx.get(hrTs[j - 72]);
        if (beta == null || !(bEnd > 0 && bSt > 0 && hrC[j - 72] > 0)) { audit.h1BlockedOther++; continue; }
        const ret72s4 = ((hrC[j - 4] - hrC[j - 72]) / hrC[j - 72]) * 100;
        const res72s4 = ret72s4 - beta * (((bEnd - bSt) / bSt) * 100);
        // 7d BB width pctile
        let cntBb = 0, leBb = 0;
        for (let i = Math.max(0, k - 671); i <= k; i++) if (Number.isFinite(bbW[i])) { cntBb++; if (bbW[i] <= bbW[k]) leBb++; }
        if (cntBb < 96) { audit.h1BlockedOther++; continue; }
        const bbPct7d = leBb / cntBb;

        const br = computeFirstHitBarrier(execTs, data.m1Get, data.fList, { tpFrac: 0.12, slFrac: 0.06, holdMin: 1440 });
        const e2B = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
        const e2S = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
        const e1B = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
        const e1S = simulateLongContiguous1m(execTs, data.m1Get, data.fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
        if (br.status !== 'OK' || e2B.status !== 'EXECUTED' || e1B.status !== 'EXECUTED') { audit.h1Censored++; continue; }
        cdH1 = execTs;
        const distEma16Pct = ((b.c - ema16[k]) / ema16[k]) * 100;
        const oiBaseChg4h = ((oiNow - oi4h) / oi4h) * 100;
        const logDepth02Ratio = Math.log10(Math.max(1, bpPrev[1] + bpPrev[2]));
        const impE = estimateBandImpactBps(50, bpPrev, 'BUY').upperBps || 0;
        h1Cands.push({
          ...meta, opp12: br.y, yBar: br.y, impactUpperBps: impE,
          x: [res72s4, ret4h, chg24, distEma16Pct, atr15, bbPct7d, takerImb15m, oiBaseChg4h, frBps, premClosePct, logDepth02Ratio],
          e2B: { ...e2B, impactUpperBps: impE }, e2S: { ...e2S, impactUpperBps: impE },
          e1B: { ...e1B, impactUpperBps: impE }, e1S: { ...e1S, impactUpperBps: impE },
        });
      }
    }
    if ((ci + 1) % 8 === 0 || ci === allDirs.length - 1) {
      const res = checkRes(`c${ci + 1}`);
      console.log(`  [${ci + 1}/${allDirs.length}] h1=${h1Cands.length} mom=${h1MomE2B.length} h3Bk=${h3BookE2B.length} h3NoBk=${h3NoBkE2B.length} pool=${poolE2.length} rss=${res.rssMb}MB heap=${res.heapMb}MB`);
    }
  }

  // ================= H1: Purged 2-Fold Walk-Forward Expectancy Models =================
  const FOLDS = [
    { name: 'F1', trEnd: Date.UTC(2026, 7, 16), teStart: Date.UTC(2026, 7, 18), teEnd: Date.UTC(2026, 9, 16) },
    { name: 'F2', trEnd: Date.UTC(2026, 9, 16), teStart: Date.UTC(2026, 9, 18), teEnd: CUTOFF_MS },
  ];
  const foldDiags = { E2: [], E1: [] };
  const h1Sel = {
    E2: { M1A: { b: [], s: [] }, M1B: { b: [], s: [] }, BAR: { b: [], s: [] }, SMP: { b: [], s: [] } },
    E1: { M1A: { b: [], s: [] }, M1B: { b: [], s: [] }, BAR: { b: [], s: [] }, SMP: { b: [], s: [] } },
  };
  const oofDiag = { E2: { pA: [], yDir: [], pB: [], yNet: [], pS: [] }, E1: { pA: [], yDir: [], pB: [], yNet: [], pS: [] } };

  for (const [ek, bf, sf] of [['E2', 'e2B', 'e2S'], ['E1', 'e1B', 'e1S']]) {
    for (const f of FOLDS) {
      const tr = h1Cands.filter((r) => r.entryTs < f.trEnd);
      const te = h1Cands.filter((r) => r.entryTs >= f.teStart && r.entryTs < f.teEnd);
      if (tr.length < 100 || te.length < 50) continue;
      const trA = tr.map((r) => ({ x: r.x, y: r[bf].dirNetPct }));
      const trB = tr.map((r) => ({ x: r.x, y: r[bf].netPct }));
      const trBar = tr.map((r) => ({ x: r.x, y: r.yBar }));
      const mA = fitHuberRidgeFold(trA, FEAT_NAMES, { topK: 6, lambda: 25.0, delta: 4.0, lr: 0.05, iters: 300 });
      const mB = fitHuberRidgeFold(trB, FEAT_NAMES, { topK: 6, lambda: 25.0, delta: 4.0, lr: 0.05, iters: 300 });
      const mBar = fitL2LogRegFold(trBar, FEAT_NAMES, { topK: 6, lambda: 10.0, lr: 0.1, iters: 250 });
      const zs = fitTrainZScaler(tr, SIMPLE_IDX);
      const simpleScore = (x) => (
        0.5 * zClip(x[10], zs.means[10], zs.stds[10]) -
        0.5 * zClip(x[4], zs.means[4], zs.stds[4]) +
        0.5 * zClip(x[6], zs.means[6], zs.stds[6]) +
        0.5 * zClip(x[7], zs.means[7], zs.stds[7]) -
        0.3 * zClip(Math.abs(x[9]), 0, Math.max(0.05, zs.stds[9]))
      );
      const trSmp = tr.map((r) => simpleScore(r.x)).sort((a, c) => a - c);
      const smpCut = trSmp[Math.floor((trSmp.length - 1) * 0.90)];

      const tePA = te.map((r) => predictLinearFold(mA, r.x));
      const tePB = te.map((r) => predictLinearFold(mB, r.x));
      const tePBar = te.map((r) => predictL2LogRegFold(mBar, r.x));
      const tePS = te.map((r) => simpleScore(r.x));

      foldDiags[ek].push({
        fold: f.name, trainN: tr.length, testN: te.length,
        mA: { sel: mA.selNames, w: Object.fromEntries(mA.selNames.map((nm, i) => [nm, r4(mA.w[i])])), b: r4(mA.b), cut90: r3(mA.trainTop10Cut), diagDir: regressionDiagnostics(tePA, te.map((r) => r[bf].dirNetPct)) },
        mB: { sel: mB.selNames, w: Object.fromEntries(mB.selNames.map((nm, i) => [nm, r4(mB.w[i])])), b: r4(mB.b), cut90: r3(mB.trainTop10Cut), diagNet: regressionDiagnostics(tePB, te.map((r) => r[bf].netPct)) },
        bar: { sel: mBar.selNames, cut90: r4(mBar.trainTop10Cut), cal: calibrationStats(tePBar, te.map((r) => r.yBar)) },
        smpCut90: r3(smpCut),
      });

      for (let i = 0; i < te.length; i++) {
        const r = te[i];
        const meta = { sym: r.sym, gi: r.gi, entryTs: r.entryTs, qv24: r.qv24, liq: r.liq, reg: r.reg, opp12: r.opp12 };
        oofDiag[ek].pA.push(tePA[i]); oofDiag[ek].yDir.push(r[bf].dirNetPct);
        oofDiag[ek].pB.push(tePB[i]); oofDiag[ek].yNet.push(r[bf].netPct);
        oofDiag[ek].pS.push(tePS[i]);
        if (tePA[i] >= mA.trainTop10Cut) { h1Sel[ek].M1A.b.push({ ...meta, ...r[bf] }); h1Sel[ek].M1A.s.push({ ...meta, ...r[sf] }); }
        if (tePB[i] >= mB.trainTop10Cut) { h1Sel[ek].M1B.b.push({ ...meta, ...r[bf] }); h1Sel[ek].M1B.s.push({ ...meta, ...r[sf] }); }
        if (tePBar[i] >= mBar.trainTop10Cut) { h1Sel[ek].BAR.b.push({ ...meta, ...r[bf] }); h1Sel[ek].BAR.s.push({ ...meta, ...r[sf] }); }
        if (tePS[i] >= smpCut) { h1Sel[ek].SMP.b.push({ ...meta, ...r[bf] }); h1Sel[ek].SMP.s.push({ ...meta, ...r[sf] }); }
      }
    }
  }
  const oofRegSummary = {
    E2: { mA_dir: regressionDiagnostics(oofDiag.E2.pA, oofDiag.E2.yDir), mB_net: regressionDiagnostics(oofDiag.E2.pB, oofDiag.E2.yNet), simple_dir: regressionDiagnostics(oofDiag.E2.pS, oofDiag.E2.yDir) },
    E1: { mA_dir: regressionDiagnostics(oofDiag.E1.pA, oofDiag.E1.yDir), mB_net: regressionDiagnostics(oofDiag.E1.pB, oofDiag.E1.yNet), simple_dir: regressionDiagnostics(oofDiag.E1.pS, oofDiag.E1.yDir) },
  };
  h1Cands.length = 0;

  // Match exact (gi, liq, reg) controls on H1 M1A and H3 Book!
  const mH1E2 = matchPoolExactTsLiqReg(h1Sel.E2.M1A.b, poolE2, poolE2, 401);
  const mH1E1 = matchPoolExactTsLiqReg(h1Sel.E1.M1A.b, poolE1, poolE1, 402);
  const mH3E2 = matchPoolExactTsLiqReg(h3BookE2B, poolE2, poolE2, 403);
  const mH3E1 = matchPoolExactTsLiqReg(h3BookE1B, poolE1, poolE1, 404);
  poolE2.length = 0; poolE1.length = 0;

  // Targeted 1m mark hydration ONLY for selected arms + picked controls (~2,000 pairs -> < 40 MB!)
  const want = new Map();
  const addW = (arr) => { for (const r of arr) { if (r?.status !== 'EXECUTED') continue; let s = want.get(r.sym); if (!s) { s = new Set(); want.set(r.sym, s); } s.add(r.entryTs); } };
  for (const a of [
    h1Sel.E2.M1A.b, h1Sel.E2.M1B.b, h1Sel.E2.BAR.b, h1Sel.E2.SMP.b,
    h1Sel.E1.M1A.b, h1Sel.E1.M1B.b, h1Sel.E1.BAR.b, h1Sel.E1.SMP.b,
    h1MomE2B, h1A4E2B, h3BookE2B, h3NoBkE2B,
    mH1E2.pickedB, mH1E1.pickedB, mH3E2.pickedB, mH3E1.pickedB,
  ]) addW(a);
  console.log(`Hydrating 15m adverse-low marks for ${[...want.values()].reduce((s, x) => s + x.size, 0)} unique pairs | ${JSON.stringify(checkRes('PRE_HYD'))}`);
  const ctrlFull = new Map();
  const marksMap = new Map();
  for (const [sym, tsSet] of want.entries()) {
    const data = await loadCoinHires(sym, monthlyFiles);
    if (!data) continue;
    for (const ts of tsSet) {
      const e2B = simulateLongContiguous1m(ts, data.m1Get, data.fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true });
      const e2S = simulateLongContiguous1m(ts, data.m1Get, data.fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
      const e1B = simulateLongContiguous1m(ts, data.m1Get, data.fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true });
      const e1S = simulateLongContiguous1m(ts, data.m1Get, data.fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
      marksMap.set(`${sym}|${ts}`, { e2: e2B.mtmMarks || null, e1: e1B.mtmMarks || null });
      ctrlFull.set(`${sym}|${ts}`, { e2B, e2S, e1B, e1S });
    }
  }
  const att = (arr, k) => arr.map((r) => { const m = marksMap.get(`${r.sym}|${r.entryTs}`); return m ? { ...r, mtmMarks: m[k] } : r; });
  const hydC = (mm, bf, sf, mk) => mm.pickedB.map((pm) => {
    const f = ctrlFull.get(`${pm.sym}|${pm.entryTs}`);
    if (!f) return null;
    const base = { sym: pm.sym, gi: pm.gi, entryTs: pm.entryTs, qv24: pm.qv24, liq: pm.liq, reg: pm.reg, opp12: null };
    return { b: { ...base, ...f[bf], mtmMarks: f[bf].mtmMarks || null }, s: { ...base, ...f[sf], mtmMarks: f[bf].mtmMarks || null } };
  }).filter(Boolean);

  const c1E2 = hydC(mH1E2, 'e2B', 'e2S'), c1E1 = hydC(mH1E1, 'e1B', 'e1S');
  const c3E2 = hydC(mH3E2, 'e2B', 'e2S'), c3E1 = hydC(mH3E1, 'e1B', 'e1S');

  const oofStart = Date.UTC(2026, 7, 18);
  const epsOof = episodes12.filter((e) => e.onsetTs >= oofStart);
  const vanOof = vanHiresSigs.filter((v) => v.entryTs >= oofStart);

  // Summarize H2 Execution Choice (equal-opportunity denominator incl. skipped/unfilled=0 & missed +12% rallies!)
  const summarizeH2 = (group, arr) => {
    const n = arr.length;
    if (!n) return { group, n: 0, note: 'EMPTY_NOT_PASS' };
    const missedOpp = (pred) => arr.filter((r) => pred(r) && r.opp12 === 1).length;
    const totalOpp = arr.filter((r) => r.opp12 === 1).length;
    const gateKept = arr.filter((r) => !r.skipGate);
    const pLoFilled = arr.filter((r) => r.passLoStatus === 'FILLED_BOUND_DIAG');
    const pHiFilled = arr.filter((r) => r.passHiStatus === 'FILLED_BOUND_DIAG');
    const dlyValid = arr.filter((r) => r.delayDirPct != null);
    return {
      group, n, totalOpp12: totalOpp,
      avgEstCostBps: r2(mean(arr.map((r) => r.estCostBps))),
      avgEntryImpBps: r3(mean(arr.map((r) => r.entryImpBps))),
      avgExitImpBps: r3(mean(arr.map((r) => r.exitImpBps))),
      EXEC_TAKER_ALL: {
        taken: n,
        dirEqOppPct: r3(mean(arr.map((r) => r.takerDirPct))),
        netEqOppPct: r3(mean(arr.map((r) => r.takerNetPct))),
        binRefDirPct: r3(mean(arr.map((r) => r.takerBinRefDirPct))),
        stress2xDirPct: r3(mean(arr.map((r) => r.taker2xDirPct))),
        missedOpp12: 0,
      },
      EXEC_COST_GATE: {
        taken: gateKept.length, skipped: n - gateKept.length,
        dirWhenTakenPct: gateKept.length ? r3(mean(gateKept.map((r) => r.takerDirPct))) : null,
        dirEqOppPct: r3(mean(arr.map((r) => r.skipGate ? 0 : r.takerDirPct))),
        netEqOppPct: r3(mean(arr.map((r) => r.skipGate ? 0 : r.takerNetPct))),
        missedOpp12: missedOpp((r) => r.skipGate),
        missedOpp12Pct: pct(missedOpp((r) => r.skipGate), totalOpp),
      },
      EXEC_DELAY_1M_CTRL: {
        valid: dlyValid.length,
        dirEqOppPct: dlyValid.length ? r3(mean(dlyValid.map((r) => r.delayDirPct))) : null,
        netEqOppPct: dlyValid.length ? r3(mean(dlyValid.map((r) => r.delayNetPct))) : null,
      },
      EXEC_PASSIVE_BOUND_LO: {
        status: 'PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA',
        filled: pLoFilled.length, unfilled: arr.filter((r) => r.passLoStatus === 'UNFILLED_EQUAL_OPP_ZERO').length,
        dirWhenFilledPct: pLoFilled.length ? r3(mean(pLoFilled.map((r) => r.passLoDirPct))) : null,
        dirEqOppPct: r3(mean(arr.map((r) => r.passLoDirPct ?? 0))),
        netEqOppPct: r3(mean(arr.map((r) => r.passLoNetPct ?? 0))),
        missedOpp12: missedOpp((r) => r.passLoStatus !== 'FILLED_BOUND_DIAG'),
        missedOpp12Pct: pct(missedOpp((r) => r.passLoStatus !== 'FILLED_BOUND_DIAG'), totalOpp),
      },
      EXEC_PASSIVE_BOUND_HI_DIAG: {
        status: 'PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA',
        filled: pHiFilled.length, unfilled: arr.filter((r) => r.passHiStatus === 'UNFILLED_EQUAL_OPP_ZERO').length,
        dirWhenFilledPct: pHiFilled.length ? r3(mean(pHiFilled.map((r) => r.passHiDirPct))) : null,
        dirEqOppPct: r3(mean(arr.map((r) => r.passHiDirPct ?? 0))),
        netEqOppPct: r3(mean(arr.map((r) => r.passHiNetPct ?? 0))),
        missedOpp12: missedOpp((r) => r.passHiStatus !== 'FILLED_BOUND_DIAG'),
        missedOpp12Pct: pct(missedOpp((r) => r.passHiStatus !== 'FILLED_BOUND_DIAG'), totalOpp),
      },
    };
  };

  const summary = {
    generatedAtUtc: new Date().toISOString(),
    elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    dataLabel: 'DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH',
    trialCounts: R4_TRIAL_COUNTS,
    audit,
    episodes12All: episodes12.length,
    episodes12Oof: epsOof.length,
    matchQuality: {
      H1_E2: { exactPct: mH1E2.exactPct, sameHourPct: mH1E2.sameHourPct, unmatched: mH1E2.unmatched, mc: mH1E2.mc },
      H1_E1: { exactPct: mH1E1.exactPct, sameHourPct: mH1E1.sameHourPct, unmatched: mH1E1.unmatched, mc: mH1E1.mc },
      H3_E2: { exactPct: mH3E2.exactPct, sameHourPct: mH3E2.sameHourPct, unmatched: mH3E2.unmatched, mc: mH3E2.mc },
      H3_E1: { exactPct: mH3E1.exactPct, sameHourPct: mH3E1.sameHourPct, unmatched: mH3E1.unmatched, mc: mH3E1.mc },
    },
    h1: {
      foldDiags,
      oofRegSummary,
      E2: [
        summarizeArm('M1A_HUBER_RIDGE_DIRNET', att(h1Sel.E2.M1A.b, 'e2'), att(h1Sel.E2.M1A.s, 'e2'), c1E2.map((x) => x.b), epsOof, vanOof),
        summarizeArm('M1B_HUBER_RIDGE_TOTNET', att(h1Sel.E2.M1B.b, 'e2'), att(h1Sel.E2.M1B.s, 'e2'), c1E2.map((x) => x.b), epsOof, vanOof),
        summarizeArm('C1_BARRIER_LOGREG_REF', att(h1Sel.E2.BAR.b, 'e2'), att(h1Sel.E2.BAR.s, 'e2'), c1E2.map((x) => x.b), epsOof, vanOof),
        summarizeArm('C1_COST_ADJ_SIMPLE', att(h1Sel.E2.SMP.b, 'e2'), att(h1Sel.E2.SMP.s, 'e2'), c1E2.map((x) => x.b), epsOof, vanOof),
        summarizeArm('C1_PLAIN_MOMENTUM', att(h1MomE2B, 'e2'), att(h1MomE2S, 'e2'), null, episodes12, vanHiresSigs),
        summarizeArm('C1_LEGACY_A4_REF', att(h1A4E2B, 'e2'), att(h1A4E2S, 'e2'), null, episodes12, vanHiresSigs),
        summarizeArm('C1_EXACT_TS_LIQ_REG_RAND', c1E2.map((x) => x.b), c1E2.map((x) => x.s), null, epsOof, vanOof),
      ],
      E1: [
        summarizeArm('M1A_HUBER_RIDGE_DIRNET', att(h1Sel.E1.M1A.b, 'e1'), att(h1Sel.E1.M1A.s, 'e1'), c1E1.map((x) => x.b), epsOof, vanOof),
        summarizeArm('M1B_HUBER_RIDGE_TOTNET', att(h1Sel.E1.M1B.b, 'e1'), att(h1Sel.E1.M1B.s, 'e1'), c1E1.map((x) => x.b), epsOof, vanOof),
        summarizeArm('C1_BARRIER_LOGREG_REF', att(h1Sel.E1.BAR.b, 'e1'), att(h1Sel.E1.BAR.s, 'e1'), c1E1.map((x) => x.b), epsOof, vanOof),
        summarizeArm('C1_COST_ADJ_SIMPLE', att(h1Sel.E1.SMP.b, 'e1'), att(h1Sel.E1.SMP.s, 'e1'), c1E1.map((x) => x.b), epsOof, vanOof),
        summarizeArm('C1_PLAIN_MOMENTUM', att(h1MomE1B, 'e1'), att(h1MomE1S, 'e1'), null, episodes12, vanHiresSigs),
        summarizeArm('C1_LEGACY_A4_REF', att(h1A4E1B, 'e1'), att(h1A4E1S, 'e1'), null, episodes12, vanHiresSigs),
        summarizeArm('C1_EXACT_TS_LIQ_REG_RAND', c1E1.map((x) => x.b), c1E1.map((x) => x.s), null, epsOof, vanOof),
      ],
    },
    h2: {
      MOM: summarizeH2('MOM', h2Records.MOM),
      A4: summarizeH2('A4', h2Records.A4),
    },
    h3: {
      E2: [
        summarizeArm('M3_BOOK_ABSORP_PERSIST', att(h3BookE2B, 'e2'), att(h3BookE2S, 'e2'), c3E2.map((x) => x.b), episodes12, vanHiresSigs),
        summarizeArm('C3_NO_BOOK_PRICE_OI_ONLY', att(h3NoBkE2B, 'e2'), att(h3NoBkE2S, 'e2'), c3E2.map((x) => x.b), episodes12, vanHiresSigs),
        summarizeArm('C3_EXACT_TS_LIQ_REG_RAND', c3E2.map((x) => x.b), c3E2.map((x) => x.s), null, episodes12, vanHiresSigs),
      ],
      E1: [
        summarizeArm('M3_BOOK_ABSORP_PERSIST', att(h3BookE1B, 'e1'), att(h3BookE1S, 'e1'), c3E1.map((x) => x.b), episodes12, vanHiresSigs),
        summarizeArm('C3_NO_BOOK_PRICE_OI_ONLY', att(h3NoBkE1B, 'e1'), att(h3NoBkE1S, 'e1'), c3E1.map((x) => x.b), episodes12, vanHiresSigs),
        summarizeArm('C3_EXACT_TS_LIQ_REG_RAND', c3E1.map((x) => x.b), c3E1.map((x) => x.s), null, episodes12, vanHiresSigs),
      ],
    },
  };
  await fs.writeFile(path.join(OUT, 'long_r4_summary.json'), JSON.stringify(summary, null, 2));

  const regLines = [];
  const push = (sec, exit, a) => regLines.push(JSON.stringify({
    lab: 'long_trigger_lab_r4', sec, exit, arm: a.armId,
    n: a.executed, cens: a.censored,
    dirPct: a.decomp.avgDirNetPct, netPct: a.decomp.avgNetPct, fundPct: a.decomp.avgFundPct,
    eq15: a.primaryKill15?.finalEq ?? null, k15: a.primaryKill15?.killed ?? null, ex10Eq15: a.exTop10Kill15?.finalEq ?? null,
    cumLong: R4_TRIAL_COUNTS.cumulativeLong, cumGlobal: R4_TRIAL_COUNTS.cumulativeGlobal,
  }));
  for (const a of summary.h1.E2) push('H1', 'E2', a);
  for (const a of summary.h1.E1) push('H1', 'E1', a);
  for (const a of summary.h3.E2) push('H3', 'E2', a);
  for (const a of summary.h3.E1) push('H3', 'E1', a);
  await fs.writeFile(path.join(R4, 'trial_registry.jsonl'), regLines.join('\n') + '\n');

  console.log(`\nLONG LAB R4 COMPLETE in ${summary.elapsedSec}s! ${JSON.stringify(checkRes('FINAL'))}`);
}

main().catch((err) => { console.error('FATAL:', err); process.exit(1); });
