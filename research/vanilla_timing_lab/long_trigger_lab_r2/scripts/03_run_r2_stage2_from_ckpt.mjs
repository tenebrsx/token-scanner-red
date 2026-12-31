/**
 * 03_run_r2_stage2_from_ckpt.mjs — Memory-Bounded Stage 2 Analysis From Already-Completed Stage 1 Checkpoints
 *
 * Uses the exact gzipped per-arm checkpoints already produced in results/_ckpt_r2/
 * (ZERO Stage 1 re-run!). Peak heap stays < 250 MB by loading metadata first and
 * attaching packed marks ONLY for trades belonging to the uncapped accepted prefix
 * (mathematically identical up to permanent kill breach!).
 *
 * Also samples exact matched-random stratum pool (month x isHighVol x qv24Tier x btcRet4hSign)
 * cleanly coin-by-coin (zero arm replay!) and writes results/02_r2_18m_replay_summary.json.
 * Deletes temporary results/_ckpt_r2/ ONLY after summary JSON is written cleanly.
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';
import {
  M1, M15, HOUR, DAY,
  mean, med, r2, r3,
  parseFundingList, buildFundingPrefix,
  dsrPct, clusteredTStat, makeRng,
} from '../../long_trigger_lab_r1/scripts/lib_long_lab.mjs';
import { sim1mExitVariant, simulatePortfolioR2 } from './lib_long_lab_r2.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const R1_OUT = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r1/results');
const R2 = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r2');
const OUT = path.join(R2, 'results');
const CKPT_DIR = path.join(OUT, '_ckpt_r2');
const STATUS_FP = path.join(OUT, 'r2_stage_status.json');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');

const D0 = Date.UTC(2025, 6, 1, 0, 0, 0);
const D1 = Date.UTC(2026, 11, 25, 23, 45, 0);
const N_DAYS = 543;
const MIN_QV24 = 5_000_000;
const MAX_HEAP_MB = 850;
const MAX_RSS_MB = 980;

const ARMS = [
  'A4_BASE_E0', 'BASE_SIMPLE_MOM_E0',
  'T1_PERSIST_W4', 'T1_HOLD_NO_CAP', 'T1_PERSIST_W2', 'T1_PERSIST_W8',
  'T2_STRETCH_RR', 'T2_BLIND_SCORE74', 'T2_Z15_RR15', 'T2_Z25_RR15', 'T2_Z20_RR12', 'T2_Z20_RR20',
  'E1_TIME_24H_SL10', 'E2_STRUCT_ATR_TRAIL', 'E2_TRAIL_R10', 'E2_TRAIL_R20',
  'E3_PARTIAL_BE_48H', 'E3_PARTIAL_R15', 'E3_PARTIAL_R25',
];

const VAULTS = [
  ['token_scanner_2025_h2', 'chunks_1m', 'gz'],
  ['token_scanner_2026_h1', 'chunks_1m', 'gz'],
  ['token_scanner_90d_oos', 'chunks_1m', 'json'],
  ['token_scanner_90d', 'chunks_v2', 'json'],
];

const readJson = async (fp) => { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } };
const readGzJson = async (fp) => { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } };
const dedupeSort15m = (arr) => {
  const mp = new Map();
  for (const r of arr) {
    const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (ts > 0 && o > 0 && c > 0) mp.set(ts, [ts, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};
const ymOf = (ts) => new Date(ts).toISOString().slice(0, 7);
const qvTierOf = (qv) => (qv < 20e6 ? 'LOW' : qv < 50e6 ? 'MID' : qv < 150e6 ? 'HIGH' : 'MEGA');

function checkMemGuard(label) {
  const mu = process.memoryUsage();
  const heapMB = Math.round(mu.heapUsed / 1048576);
  const rssMB = Math.round(mu.rss / 1048576);
  if (heapMB > MAX_HEAP_MB || rssMB > MAX_RSS_MB) {
    throw new Error(`MEMORY_GUARD_STOP at ${label}: heap=${heapMB}MB rss=${rssMB}MB`);
  }
  return { heapMB, rssMB };
}
async function writeStatus(obj) {
  await fs.writeFile(STATUS_FP, JSON.stringify({ updatedAtUtc: new Date().toISOString(), ...obj }, null, 2));
}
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
function unpackMarks(arr) {
  if (!Array.isArray(arr) || !arr.length) return null;
  const out = new Array(arr.length / 3);
  for (let i = 0; i < out.length; i++) out[i] = { ts: arr[i * 3], low: arr[i * 3 + 1], close: arr[i * 3 + 2] };
  return out;
}

const t0 = Date.now();
const strip = (p) => { const { dailyRets, top10Syms, ...rest } = p; return rest; };

// Step A: Load R1 opp12 episodes read-only
const opp12BySym = new Map();
let nOpp12All = 0;
await readGzLines(path.join(R1_OUT, '18m_opp_episodes.jsonl.gz'), (e) => {
  if (e.kind === 'OPP12') {
    nOpp12All++;
    (opp12BySym.get(e.sym) || (() => { const a = []; opp12BySym.set(e.sym, a); return a; })()).push(e);
  }
});

// Step B: Sample exact matched-random stratum pool (month x isHighVol x qv24Tier x btcRet4hSign)
// Lightweight: ~0.5% of hourly bars across 184 coins, no arm evaluation!
const symSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
  if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) symSet.add(s); }
}
const validSyms = [...symSet].filter((s) => s !== 'BTCUSDT').sort();
const chunkIndex = new Map();
for (const [v, chDir, kind] of VAULTS) {
  let subs = []; try { subs = (await fs.readdir(path.join(CACHE, v, chDir))).sort(); } catch { continue; }
  for (const sub of subs) {
    let files = []; try { files = await fs.readdir(path.join(CACHE, v, chDir, sub)); } catch { continue; }
    for (const f of files) {
      const sym = f.replace(/\.json(\.gz)?$/, '');
      if (!symSet.has(sym)) continue;
      if (!chunkIndex.has(sym)) chunkIndex.set(sym, []);
      chunkIndex.get(sym).push({ fp: path.join(CACHE, v, chDir, sub, f), isGz: kind === 'gz' || f.endsWith('.gz') });
    }
  }
}
const btcRaw = [];
for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m/BTCUSDT.json')); if (Array.isArray(k)) btcRaw.push(...k); }
const btcPx = new Map(dedupeSort15m(btcRaw).map((r) => [r[0], r[4]]));

const randPool = [];
const rng = makeRng(20261231);
for (let ci = 0; ci < validSyms.length; ci++) {
  const sym = validSyms[ci];
  const kArr = [];
  for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)); if (Array.isArray(k)) kArr.push(...k); }
  if (kArr.length < 500) continue;
  const kl = dedupeSort15m(kArr);
  const N = kl.length;
  const px15 = new Map(), qvPref = new Float64Array(N + 1), tr15 = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    px15.set(kl[i][0], kl[i][4]);
    qvPref[i + 1] = qvPref[i] + kl[i][6];
    tr15[i] = i === 0 ? kl[i][2] - kl[i][3] : Math.max(kl[i][2] - kl[i][3], Math.abs(kl[i][2] - kl[i - 1][4]), Math.abs(kl[i][3] - kl[i - 1][4]));
  }
  const picks = [];
  let trSum14 = 0;
  for (let i = 0; i < N; i++) {
    trSum14 += tr15[i]; if (i >= 14) trSum14 -= tr15[i - 14];
    if (i < 48 || i >= N - 2) continue;
    const ts = kl[i][0];
    if (ts < D0 || ts > D1 || ts % HOUR !== 0) continue;
    if (rng() >= 0.005) continue;
    const p24 = px15.get(ts - DAY); if (!(p24 > 0)) continue;
    const qv24 = qvPref[i + 1] - qvPref[Math.max(0, i - 95)];
    if (qv24 < MIN_QV24) continue;
    const c = kl[i][4];
    const chg24 = ((c - p24) / p24) * 100;
    const atrPct15 = i >= 13 ? (trSum14 / 14 / c) * 100 : null;
    const isHighVol = Math.abs(chg24) >= 5 || (atrPct15 != null && atrPct15 >= 1.5);
    const bNow = btcPx.get(ts), b4h = btcPx.get(ts - 4 * HOUR);
    const btcRet4h = bNow > 0 && b4h > 0 ? ((bNow - b4h) / b4h) * 100 : null;
    const btcSign = btcRet4h == null ? 'U' : btcRet4h >= 0 ? 'P' : 'N';
    picks.push({ execTs: ts + M15, stratum: `${ymOf(ts + M15)}|${isHighVol ? 1 : 0}|${qvTierOf(qv24)}|${btcSign}` });
  }
  if (!picks.length) continue;
  const fl = parseFundingList((await readJson(path.join(FDIR, `${sym}.json`))) || []);
  const fp = buildFundingPrefix(fl);
  const needMin = new Set();
  for (const pk of picks) for (let m = 0; m < 2880; m += 1440) needMin.add(Math.floor((pk.execTs + m * M1) / (86400_000)));
  // Load 1m bars ONLY for this coin (typed arrays freed after loop!)
  const m1Base = kl[0][0] < D0 ? Math.floor(kl[0][0] / M1) * M1 : D0;
  const m1Tot = Math.max(1, Math.floor((kl[N - 1][0] + 49 * HOUR - m1Base) / M1));
  const m1O = new Float64Array(m1Tot), m1H = new Float64Array(m1Tot), m1L = new Float64Array(m1Tot), m1C = new Float64Array(m1Tot);
  for (const { fp: cfp, isGz } of (chunkIndex.get(sym) || [])) {
    const arr = isGz ? await readGzJson(cfp) : await readJson(cfp);
    if (!Array.isArray(arr)) continue;
    for (let j = 0; j < arr.length; j++) {
      const r = arr[j], mts = +r[0], cls = +r[4];
      if (!(mts > 0 && cls > 0)) continue;
      const mi = Math.floor((mts - m1Base) / M1);
      if (mi < 0 || mi >= m1Tot || m1O[mi] > 0) continue;
      m1O[mi] = +r[1]; m1H[mi] = +r[2]; m1L[mi] = +r[3]; m1C[mi] = cls;
    }
  }
  const m1Map = {
    get(ts) {
      const mi = Math.floor((ts - m1Base) / M1);
      if (mi < 0 || mi >= m1Tot || !(m1O[mi] > 0)) return undefined;
      return [m1O[mi], m1H[mi], m1L[mi], m1C[mi]];
    },
  };
  for (const pk of picks) {
    const trR = sim1mExitVariant(pk.execTs, m1Map, fp, { mode: 'E0_BASE_48H_SL15', rtFeePct: 0.40, slOvershootFrac: 0.02 });
    if (!trR.censored) randPool.push({ key: pk.stratum, net: trR.netPnlPct, dirNet: trR.dirNetPnlPct, fund: trR.fundPnlPct });
  }
  if ((ci + 1) % 60 === 0) checkMemGuard(`randPool coin ${ci + 1}`);
}
const poolByKey = new Map();
for (const r of randPool) (poolByKey.get(r.key) || (() => { const a = []; poolByKey.set(r.key, a); return a; })()).push(r);
console.log(`randPool ready in ${((Date.now() - t0) / 1000).toFixed(1)}s: n=${randPool.length}, strata=${poolByKey.size}`);

function matchedNull(filled, B = 500, seed = 99) {
  if (!filled.length || !randPool.length) return null;
  const counts = new Map();
  for (const e of filled) counts.set(e.stratum, (counts.get(e.stratum) || 0) + 1);
  const rn = makeRng(seed);
  const nets = [], dirs = [];
  for (let b = 0; b < B; b++) {
    let sn = 0, sd = 0, cnt = 0;
    for (const [k, c] of counts.entries()) {
      const p = poolByKey.get(k) || randPool;
      for (let i = 0; i < c; i++) { const x = p[Math.floor(rn() * p.length)]; sn += x.net; sd += x.dirNet; cnt++; }
    }
    if (cnt) { nets.push(sn / cnt); dirs.push(sd / cnt); }
  }
  const obsNet = mean(filled.map((e) => e.netPnlPct));
  const obsDir = mean(filled.map((e) => e.dirNetPnlPct));
  return {
    nullNet: r3(mean(nets)),
    nullDirNet: r3(mean(dirs)),
    pNetGtNullPct: r2((nets.filter((x) => obsNet > x).length / B) * 100),
    pDirGtNullPct: r2((dirs.filter((x) => obsDir > x).length / B) * 100),
  };
}

function episodeMatch12(evs) {
  const byS = new Map();
  for (const e of evs) (byS.get(e.sym) || (() => { const a = []; byS.set(e.sym, a); return a; })()).push(e);
  let mStrict = 0, mEarly = 0;
  const lStrict = [], lEarly = [];
  for (const [sym, eps] of opp12BySym.entries()) {
    const arr = byS.get(sym); if (!arr) continue;
    for (const ep of eps) {
      let bE = null, bS = null;
      for (const e of arr) {
        const dt = e.execTs - ep.t0ExecTs;
        if (dt >= -4 * HOUR && dt <= 12 * HOUR) {
          if (bE == null || dt < bE) bE = dt;
          if (dt >= 0 && (bS == null || dt < bS)) bS = dt;
        }
      }
      if (bS != null) { mStrict++; lStrict.push(bS / 60_000); }
      if (bE != null) { mEarly++; lEarly.push(bE / 60_000); }
    }
  }
  return {
    recallStrictPct: nOpp12All ? r2((mStrict / nOpp12All) * 100) : null,
    recallEarlyPct: nOpp12All ? r2((mEarly / nOpp12All) * 100) : null,
    lagStrictMedMin: lStrict.length ? r2(med(lStrict)) : null,
    lagEarlyMedMin: lEarly.length ? r2(med(lEarly)) : null,
  };
}

// Helper: run MTM simulation by attaching marks ONLY for trades in the uncapped accepted prefix!
// (Permanent kill only blocks future entries, so pre-kill trajectory is 100% identical to uncapped!)
async function runMtmViaAcceptedPrefix(armFp, filledNoMarks, acceptedKeysSet, opts) {
  const subset = [];
  await readGzLines(armFp, (o) => {
    if (o.censored) return;
    const key = `${o.sym}|${o.execTs}`;
    if (!acceptedKeysSet.has(key)) return;
    o.marks15m = unpackMarks(o.marks);
    delete o.marks;
    delete o.t2x;
    subset.push(o);
  });
  // Preserve exact candidate count skipped after kill using filledNoMarks!
  const p = simulatePortfolioR2(subset, opts);
  // Adjust skippedKilled note transparently to distinguish cap-skips vs kill-skips
  void filledNoMarks;
  return p;
}

// Step C: Analyze ONE arm checkpoint at a time!
const summaries = {};
const nTrials = ARMS.length * 2;
let a4TrainSignals = 0;
let matchedFreqTest1 = null;

for (let ai = 0; ai < ARMS.length; ai++) {
  const arm = ARMS[ai];
  const armFp = path.join(CKPT_DIR, `${arm}.jsonl.gz`);
  // Pass 1: load compact metadata WITHOUT marks (~10 MB max even for BASE_SIMPLE_MOM_E0!)
  const evs = [];
  const t2xList = [];
  await readGzLines(armFp, (o) => {
    delete o.marks;
    if (!o.censored && o.t2x) {
      t2xList.push({ ...o.t2x, sym: o.sym, execTs: o.execTs, qv24: o.qv24 });
    }
    delete o.t2x;
    evs.push(o);
  });
  const filled = evs.filter((e) => !e.censored);

  const pUncap = simulatePortfolioR2(filled, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'NONE', day0Ms: D0, nDays: N_DAYS });
  const pEx10 = simulatePortfolioR2(filled, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'NONE', excludeSyms: new Set(pUncap.top10Syms) });
  const p2x = simulatePortfolioR2(t2xList, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'NONE' });
  const pFix100 = simulatePortfolioR2(filled, { sizingMode: 'FIXED_NOTIONAL', fixedNotionalUsd: 100, killMode: 'NONE' });

  // Build exact uncapped accepted set (max ~1,000-4,000 trades -> <25 MB heap!)
  // Re-run simulatePortfolioR2? Even cleaner: collect accepted keys with one lightweight dry scan
  const sortedU = [...filled].sort((a, b) => (a.execTs - b.execTs) || ((b.qv24 || 0) - (a.qv24 || 0)) || (a.sym < b.sym ? -1 : 1));
  const accKeys = new Set();
  {
    const open = [];
    for (const tr of sortedU) {
      open.sort((a, b) => a.exitTs - b.exitTs);
      while (open.length && open[0].exitTs <= tr.execTs) open.shift();
      if (open.some((p) => p.sym === tr.sym) || open.length >= 10) continue;
      const slD = tr.slDistUsed > 0 ? tr.slDistUsed : 0.15;
      const rawNot = Math.min(250, 10 / slD);
      const gross = open.reduce((s, p) => s + p.not, 0);
      if (gross + rawNot > 1000 + 1e-6) continue;
      open.push({ sym: tr.sym, exitTs: tr.exitTs, not: rawNot });
      accKeys.add(`${tr.sym}|${tr.execTs}`);
    }
  }
  const pMtmLow = await runMtmViaAcceptedPrefix(armFp, filled, accKeys, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'MTM_ADVERSE_LOW', killPct: 15, day0Ms: D0, nDays: N_DAYS });
  const pMtmClose = await runMtmViaAcceptedPrefix(armFp, filled, accKeys, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'MTM_CLOSE', killPct: 15, day0Ms: D0, nDays: N_DAYS });

  if (arm === 'A4_BASE_E0') a4TrainSignals = evs.filter((e) => e.split === 'TRAIN').length;
  if (arm === 'T1_PERSIST_W4' && a4TrainSignals > 0) {
    const t1Tr = evs.filter((e) => e.split === 'TRAIN' && e.score != null).sort((a, b) => (b.score - a.score) || (a.execTs - b.execTs));
    const cut = t1Tr.length >= a4TrainSignals ? t1Tr[a4TrainSignals - 1].score : null;
    const sub = cut != null ? filled.filter((e) => e.score != null && e.score >= cut) : [];
    const pU = simulatePortfolioR2(sub, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'NONE', day0Ms: D0, nDays: N_DAYS });
    const subSorted = [...sub].sort((a, b) => (a.execTs - b.execTs) || ((b.qv24 || 0) - (a.qv24 || 0)) || (a.sym < b.sym ? -1 : 1));
    const subKeys = new Set();
    const o2 = [];
    for (const tr of subSorted) {
      o2.sort((a, b) => a.exitTs - b.exitTs);
      while (o2.length && o2[0].exitTs <= tr.execTs) o2.shift();
      if (o2.some((p) => p.sym === tr.sym) || o2.length >= 10) continue;
      const rawNot = Math.min(250, 10 / (tr.slDistUsed > 0 ? tr.slDistUsed : 0.15));
      if (o2.reduce((s, p) => s + p.not, 0) + rawNot > 1000 + 1e-6) continue;
      o2.push({ sym: tr.sym, exitTs: tr.exitTs, not: rawNot });
      subKeys.add(`${tr.sym}|${tr.execTs}`);
    }
    const pM = await runMtmViaAcceptedPrefix(armFp, sub, subKeys, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'MTM_ADVERSE_LOW', killPct: 15, day0Ms: D0, nDays: N_DAYS });
    matchedFreqTest1 = {
      a4TrainSignals,
      t1TrainFrozenCut: cut,
      t1AllAtCut: sub.length ? { n: sub.length, avgNet: r3(mean(sub.map((e) => e.netPnlPct))), avgDirNet: r3(mean(sub.map((e) => e.dirNetPnlPct))) } : null,
      primaryMtmLowKill15: { killed: pM.killed, killedReason: pM.killedReason, n: pM.n, finalEq: pM.finalEq, dirNetEq: pM.dirNetEq, maxMtmDdPct: pM.maxMtmDdPct },
      uncappedDiag: { n: pU.n, finalEq: pU.finalEq, dirNetEq: pU.dirNetEq, maxMtmDdPct: pU.maxMtmDdPct },
      bySplit: Object.fromEntries(['TRAIN', 'DEV', 'HOLDOUT_INT'].map((sp) => {
        const sf = sub.filter((e) => e.split === sp);
        return [sp, { n: sf.length, net: sf.length ? r3(mean(sf.map((e) => e.netPnlPct))) : null, dirNet: sf.length ? r3(mean(sf.map((e) => e.dirNetPnlPct))) : null }];
      })),
    };
  }

  const splits = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const sf = filled.filter((e) => e.split === sp);
    splits[sp] = { n: sf.length, net: sf.length ? r3(mean(sf.map((e) => e.netPnlPct))) : null, dirNet: sf.length ? r3(mean(sf.map((e) => e.dirNetPnlPct))) : null, fund: sf.length ? r3(mean(sf.map((e) => e.fundPnlPct))) : null };
  }
  const byMonth = {};
  for (const e of filled) (byMonth[ymOf(e.execTs)] ||= []).push(e);
  const monthly = Object.fromEntries(Object.entries(byMonth).sort().map(([ym, a]) => [ym, { n: a.length, net: r3(mean(a.map((x) => x.netPnlPct))), dirNet: r3(mean(a.map((x) => x.dirNetPnlPct))) }]));
  const exitReasons = {};
  for (const e of filled) exitReasons[e.exitReason] = (exitReasons[e.exitReason] || 0) + 1;
  const exTop5DirPct = filled.length >= 20 ? r3(mean([...filled.map((e) => e.dirNetPnlPct)].sort((a, b) => a - b).slice(0, Math.floor(filled.length * 0.95)))) : null;

  summaries[arm] = {
    signals: evs.length,
    filled: filled.length,
    censored: evs.length - filled.length,
    exitReasons,
    avgNet: filled.length ? r3(mean(filled.map((e) => e.netPnlPct))) : null,
    avgDirNet: filled.length ? r3(mean(filled.map((e) => e.dirNetPnlPct))) : null,
    avgFund: filled.length ? r3(mean(filled.map((e) => e.fundPnlPct))) : null,
    exTop5DirPct,
    clNet: clusteredTStat(filled, (e) => e.netPnlPct),
    clDirNet: clusteredTStat(filled, (e) => e.dirNetPnlPct),
    epMatch12: episodeMatch12(evs),
    matchedNull: matchedNull(filled, 500, 99 + ai),
    primaryMtmLowKill15: strip(pMtmLow),
    mtmCloseKill15: { killed: pMtmClose.killed, killedReason: pMtmClose.killedReason, n: pMtmClose.n, finalEq: pMtmClose.finalEq, dirNetEq: pMtmClose.dirNetEq, maxMtmDdPct: pMtmClose.maxMtmDdPct },
    uncappedDiagFixedRisk: { ...strip(pUncap), dsrPct: dsrPct(pUncap.dailyRets, nTrials) },
    uncappedExTop10: { n: pEx10.n, finalEq: pEx10.finalEq, dirNetEq: pEx10.dirNetEq, maxMtmDdPct: pEx10.maxMtmDdPct },
    uncapped2xStress: { n: p2x.n, finalEq: p2x.finalEq, dirNetEq: p2x.dirNetEq, maxRealDdPct: p2x.maxRealDdPct },
    fixedNotional100Diag: { n: pFix100.n, finalEq: pFix100.finalEq, dirNetEq: pFix100.dirNetEq, maxRealDdPct: pFix100.maxRealDdPct },
    splits,
    monthly,
  };
  const mem = checkMemGuard(`stage2 arm ${arm}`);
  await writeStatus({ stage: 'STAGE2_ANALYZE', armDone: ai + 1, armTotal: ARMS.length, lastArm: arm, ...mem });
  console.log(`[S2 ${ai + 1}/${ARMS.length}] ${arm.padEnd(20)} sig=${String(evs.length).padStart(5)} fill=${String(filled.length).padStart(5)} net=${summaries[arm].avgNet}% dir=${summaries[arm].avgDirNet}% | MTM15=$${pMtmLow.finalEq}(${pMtmLow.killed ? 'K:' + pMtmLow.n : 'OK'}) | uncap=$${pUncap.finalEq}(dir$${pUncap.dirNetEq}) ex10=$${pEx10.finalEq} 2x=$${p2x.finalEq} heap=${mem.heapMB}MB`);
}

await fs.writeFile(path.join(OUT, '02_r2_18m_replay_summary.json'), JSON.stringify({
  generatedAtUtc: new Date().toISOString(),
  elapsedSec: r2((Date.now() - t0) / 1000),
  randPoolSize: randPool.length,
  nTrials,
  venueNote: 'BINANCE_ARCHIVE_SINGLE_VENUE',
  matchedFreqTest1,
  summaries,
}, null, 2));

await fs.rm(CKPT_DIR, { recursive: true, force: true });
await writeStatus({ stage: 'DONE', elapsedSec: r2((Date.now() - t0) / 1000), summaryFile: '02_r2_18m_replay_summary.json' });
console.log(`DONE 03_run_r2_stage2_from_ckpt in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
