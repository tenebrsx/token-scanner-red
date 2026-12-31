/**
 * run_long_lab_r3_from_ckpt.mjs — Ultra-Lean Continuation From Already-Completed Stage 1B Checkpoints
 *
 * ZERO Stage 1B rerun! Reuses results/_ckpt_r3/* produced cleanly across all 184 coins.
 * Peak RSS target < 350 MB (--max-old-space-size=640, safety abort RSS > 720 MB, disk < 5 GiB).
 * Deletes temporary results/_ckpt_r3/ (145 MB) ONLY after final JSON summaries are written cleanly.
 */
import fs from 'node:fs/promises';
import { createReadStream, createWriteStream, statfsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import readline from 'node:readline';
import {
  CUTOFF_MS, M1, M15, HOUR, DAY, TRIAL_COUNTS,
  r2, r3, r4, pct, mean, ymOf, classifySplitR3,
  isExcludedLongSym, makeRng, causal18mHourKey,
  mergeFundingVaults, liqTierR3, btcRegR3,
  computeFirstHitBarrier, simulateLongContiguous1m, simulateLongPortfolio1x,
  dayBlockCiAndAdj, removeTop5PctMean,
  fitL2LogRegFold, predictL2LogRegFold, calibrationStats,
  episodeAndLeadStats, matchPoolExactTsLiqReg,
} from './lib_long_lab_r3.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const R1_EVENTS = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r1/results/18m_events.jsonl.gz');
const R3 = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r3');
const OUT = path.join(R3, 'results');
const CKPT = path.join(OUT, '_ckpt_r3');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');

const D0 = Date.UTC(2025, 6, 1, 0, 0, 0);
const D1 = Date.UTC(2026, 11, 25, 23, 45, 0);
const DEDUP_MS = 12 * HOUR;
const E1 = { maxHoldMin: 2880, slFrac: 0.15, tpFrac: null };
const E2 = { maxHoldMin: 1440, slFrac: 0.08, tpFrac: 0.16 };

const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025', 'chunks_1m', 'gz'],
  ['token_scanner_2026_h1', 'metrics_h1', 'chunks_1m', 'gz'],
  ['token_scanner_90d_oos', 'metrics90d', 'chunks_1m', 'json'],
  ['token_scanner_90d', 'metrics90d', 'chunks_v2', 'json'],
];

const FEAT_NAMES = [
  'res72s4', 'ret4h', 'chg24', 'distEma16Pct', 'bbPct7d',
  'volRatio15m', 'perpImb15m', 'perpImbShift4b', 'oiBaseChg4h', 'frBps',
];

function checkRes(tag) {
  const mu = process.memoryUsage();
  const rssMb = Math.round(mu.rss / 1048576);
  const heapMb = Math.round(mu.heapUsed / 1048576);
  const st = statfsSync('/');
  const freeGiB = Number(((st.bavail * st.bsize) / (1024 ** 3)).toFixed(2));
  if (rssMb > 720) throw new Error(`SAFETY_ABORT_RSS(${tag}): rss=${rssMb}MB heap=${heapMb}MB`);
  if (heapMb > 580) throw new Error(`SAFETY_ABORT_HEAP(${tag}): heap=${heapMb}MB rss=${rssMb}MB`);
  if (freeGiB < 5.0) throw new Error(`SAFETY_ABORT_DISK(${tag}): free=${freeGiB}GiB`);
  return { rssMb, heapMb, freeGiB };
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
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
async function writeStatus(obj) {
  await fs.writeFile(path.join(OUT, 'r3_status.json'), JSON.stringify({ updatedAtUtc: new Date().toISOString(), ...obj }, null, 2));
}
function dedupeSort15m(arr) {
  const mp = new Map();
  for (const r of arr) {
    const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && o > 0 && c > 0 && ts < CUTOFF_MS)) continue;
    mp.set(ts, [ts, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
async function buildChunkIndex(syms) {
  const idx = new Map(syms.map((s) => [s, []]));
  const walk = async (dir, isGz) => {
    let ents; try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const fp = path.join(dir, e.name);
      if (e.isDirectory()) await walk(fp, isGz);
      else if (e.name.endsWith('.json') || e.name.endsWith('.json.gz')) {
        const sym = e.name.replace(/\.json(\.gz)?$/, '');
        if (idx.has(sym)) idx.get(sym).push({ fp, isGz: isGz || e.name.endsWith('.gz') });
      }
    }
  };
  for (const [v, , cdir, ext] of VAULTS) await walk(path.join(CACHE, v, cdir), ext === 'gz');
  return idx;
}
function loadMergedMetrics18m(metricsObjs) {
  const oi = {};
  for (const m of metricsObjs) {
    if (m?.oi1h) for (const [k, v] of Object.entries(m.oi1h)) oi[k] = +v;
  }
  return oi;
}
function stripMarks(t) {
  if (!t || typeof t !== 'object') return t;
  const { mtmMarks, ...rest } = t;
  return rest;
}
function compactTrade(r) {
  return {
    sym: r.sym, gi: r.gi, entryTs: r.entryTs, exitTs: r.exitTs, qv24: r.qv24,
    liq: r.liq, reg: r.reg, split: r.split, opp12: r.opp12,
    status: r.status, exitReason: r.exitReason, entryPx: r.entryPx, exitPx: r.exitPx,
    priceNoSlipPct: r.priceNoSlipPct, slSlipPct: r.slSlipPct, priceRetPct: r.priceRetPct,
    feePct: r.feePct, fundingPct: r.fundingPct, dirNetPct: r.dirNetPct, netPct: r.netPct,
  };
}
function acceptedKeys(rows) {
  const exec = rows.filter((t) => t && t.status === 'EXECUTED')
    .sort((a, b) => (a.entryTs - b.entryTs) || ((b.qv24 || 0) - (a.qv24 || 0)) || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0));
  const open = [], keys = new Set();
  for (const tr of exec) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.entryTs) open.shift();
    if (open.some((p) => p.sym === tr.sym) || open.length >= 20) continue;
    if (open.length * 50 + 50 > 1000 + 1e-6) continue;
    open.push(tr);
    keys.add(`${tr.sym}|${tr.entryTs}`);
  }
  return keys;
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

function summarizeArm(armId, rawBase, rawStress, ctrlBase, episodes, vanSigs, { skipPortIfNoMarks = false } = {}) {
  const execB = rawBase.filter((t) => t.status === 'EXECUTED');
  const execS = rawStress.filter((t) => t.status === 'EXECUTED');
  const censCounts = {};
  for (const t of rawBase) if (t.status !== 'EXECUTED') censCounts[t.status] = (censCounts[t.status] || 0) + 1;

  const avgField = (arr, fn) => (arr.length ? r3(mean(arr.map(fn))) : null);
  const decomp = {
    avgPriceNoSlipPct: avgField(execB, (t) => t.priceNoSlipPct),
    avgSlSlipPct: avgField(execB, (t) => t.slSlipPct),
    avgFeePct: avgField(execB, (t) => t.feePct),
    avgFundPct: avgField(execB, (t) => t.fundingPct),
    avgDirNetPct: avgField(execB, (t) => t.dirNetPct),
    avgNetPct: avgField(execB, (t) => t.netPct),
    stress2xNetPct: avgField(execS, (t) => t.netPct),
    stress2xDirNetPct: avgField(execS, (t) => t.dirNetPct),
    exTop5NetPct: removeTop5PctMean(execB, (t) => t.netPct),
    exTop5DirPct: removeTop5PctMean(execB, (t) => t.dirNetPct),
  };

  let portB = null, portS = null, portNoKill = null, ex10Port = null, top1Coin = null, top5Usd = null;
  if (!skipPortIfNoMarks) {
    const pB = simulateLongPortfolio1x(execB, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
    const pS = simulateLongPortfolio1x(execS, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
    const pnlByCoin = new Map();
    for (const t of pB.taken) pnlByCoin.set(t.trade.sym, (pnlByCoin.get(t.trade.sym) || 0) + t.pnlUsd);
    const rankedCoins = [...pnlByCoin.entries()].sort((a, b) => b[1] - a[1]);
    top1Coin = rankedCoins[0] ? { sym: rankedCoins[0][0], usd: r2(rankedCoins[0][1]) } : null;
    top5Usd = r2(rankedCoins.slice(0, 5).reduce((s, x) => s + x[1], 0));
    const top10Set = new Set(rankedCoins.slice(0, 10).map((x) => x[0]));
    const ex10Trades = execB.filter((t) => !top10Set.has(t.sym));
    ex10Port = cleanPort(simulateLongPortfolio1x(ex10Trades, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true }));
    portNoKill = cleanPort(simulateLongPortfolio1x(execB, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: false }));
    portB = cleanPort(pB);
    portS = cleanPort(pS);
  }

  const exitReasons = {};
  for (const t of execB) exitReasons[t.exitReason] = (exitReasons[t.exitReason] || 0) + 1;
  const opp12Hits = execB.filter((t) => t.opp12 === 1).length;
  const opp12Den = execB.filter((t) => t.opp12 === 0 || t.opp12 === 1).length;

  const ciNet = dayBlockCiAndAdj(execB, (t) => t.netPct);
  const ciDir = dayBlockCiAndAdj(execB, (t) => t.dirNetPct);
  const bySplit = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const sf = execB.filter((t) => t.split === sp);
    if (sf.length) bySplit[sp] = { n: sf.length, net: r3(mean(sf.map((t) => t.netPct))), dir: r3(mean(sf.map((t) => t.dirNetPct))), fund: r3(mean(sf.map((t) => t.fundingPct))) };
  }
  const byMonth = {};
  for (const t of execB) (byMonth[ymOf(t.entryTs)] ||= []).push(t);
  const monthly = Object.fromEntries(Object.entries(byMonth).sort().map(([ym, a]) => [ym, { n: a.length, net: r3(mean(a.map((x) => x.netPct))), dir: r3(mean(a.map((x) => x.dirNetPct))) }]));

  const ctrlExec = ctrlBase ? ctrlBase.filter((t) => t.status === 'EXECUTED') : null;
  const alphaVsCtrl = ctrlExec && ctrlExec.length && execB.length ? {
    ctrlN: ctrlExec.length,
    ctrlNetPct: r3(mean(ctrlExec.map((t) => t.netPct))),
    ctrlDirPct: r3(mean(ctrlExec.map((t) => t.dirNetPct))),
    deltaNetPct: r3(mean(execB.map((t) => t.netPct)) - mean(ctrlExec.map((t) => t.netPct))),
    deltaDirPct: r3(mean(execB.map((t) => t.dirNetPct)) - mean(ctrlExec.map((t) => t.dirNetPct))),
  } : null;

  return {
    armId,
    signals: rawBase.length,
    executed: execB.length,
    censored: rawBase.length - execB.length,
    censCounts,
    exitReasons,
    opp12PrecisionPct: opp12Den ? pct(opp12Hits, opp12Den) : null,
    opp12Den,
    decomp,
    ciNet,
    ciDir,
    primaryKill15: portB,
    stress2xKill15: portS,
    diagNoKill: portNoKill,
    exTop10Kill15: ex10Port,
    top1Coin,
    top5Usd,
    alphaVsCtrl,
    epStats: episodes ? episodeAndLeadStats(execB, episodes, vanSigs) : null,
    bySplit,
    monthly,
  };
}

// Stream targeted 1m marks directly to gzip file on disk (peak RAM = 1 coin < 100 MB!)
async function writeMarksGzForKeys(syms, chunkIndex, wantMap, outFp) {
  const ws = createWriteStream(outFp);
  const gz = zlib.createGzip({ level: 3 });
  gz.pipe(ws);
  const done = new Promise((res, rej) => { ws.on('finish', res); ws.on('error', rej); gz.on('error', rej); });
  let written = 0;
  for (const sym of syms) {
    const tsSet = wantMap.get(sym);
    if (!tsSet || !tsSet.size) continue;
    const fArrs = [];
    const mf = await readJson(path.join(FDIR, `${sym}.json`)); if (mf) fArrs.push(mf);
    for (const [v] of VAULTS) { const fv = await readJson(path.join(CACHE, v, 'funding', `${sym}.json`)); if (fv) fArrs.push(fv); }
    const fList = mergeFundingVaults(fArrs).list;
    const arrTs = [...tsSet].sort((a, b) => a - b);
    const m1Base = Math.floor(arrTs[0] / M1) * M1;
    const m1Tot = Math.max(1, Math.floor((arrTs[arrTs.length - 1] + 50 * HOUR - m1Base) / M1));
    const m1O = new Float64Array(m1Tot), m1H = new Float64Array(m1Tot), m1L = new Float64Array(m1Tot), m1C = new Float64Array(m1Tot);
    for (const { fp: cfp, isGz } of (chunkIndex.get(sym) || [])) {
      const arr = isGz ? await readGzJson(cfp) : await readJson(cfp);
      if (!Array.isArray(arr)) continue;
      for (let j = 0; j < arr.length; j++) {
        const r = arr[j], mts = +r[0], cls = +r[4];
        if (!(mts > 0 && cls > 0 && mts < CUTOFF_MS)) continue;
        const mi = Math.floor((mts - m1Base) / M1);
        if (mi < 0 || mi >= m1Tot || m1O[mi] > 0) continue;
        m1O[mi] = +r[1]; m1H[mi] = +r[2]; m1L[mi] = +r[3]; m1C[mi] = cls;
      }
    }
    const m1Get = (ts) => {
      const mi = Math.floor((ts - m1Base) / M1);
      if (mi < 0 || mi >= m1Tot || !(m1O[mi] > 0)) return undefined;
      return [m1O[mi], m1H[mi], m1L[mi], m1C[mi]];
    };
    for (const ts of arrTs) {
      const e1B = simulateLongContiguous1m(ts, m1Get, fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true });
      const e2B = simulateLongContiguous1m(ts, m1Get, fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true });
      gz.write(JSON.stringify({ k: `${sym}|${ts}`, e1: e1B.mtmMarks || null, e2: e2B.mtmMarks || null }) + '\n');
      written++;
    }
  }
  gz.end();
  await done;
  return written;
}
async function summarizeArmFromMarksFile(armId, bNo, sNo, ctrlB, marksFp, field, episodes, vanSigs) {
  const need = new Set([
    ...acceptedKeys(bNo),
    ...acceptedKeys(sNo),
  ]);
  const p0 = simulateLongPortfolio1x(bNo, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
  const cm = new Map(); for (const t of p0.taken) cm.set(t.trade.sym, (cm.get(t.trade.sym) || 0) + t.pnlUsd);
  const t10 = new Set([...cm.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  for (const k of acceptedKeys(bNo.filter((r) => !t10.has(r.sym)))) need.add(k);
  const mk = new Map();
  await readGzLines(marksFp, (r) => { if (need.has(r.k) && r[field]) mk.set(r.k, r[field]); });
  const b = bNo.map((r) => need.has(`${r.sym}|${r.entryTs}`) ? { ...r, mtmMarks: mk.get(`${r.sym}|${r.entryTs}`) || null } : r);
  const s = sNo.map((r) => need.has(`${r.sym}|${r.entryTs}`) ? { ...r, mtmMarks: mk.get(`${r.sym}|${r.entryTs}`) || null } : r);
  const out = summarizeArm(armId, b, s, ctrlB, episodes, vanSigs);
  mk.clear();
  return out;
}

function addWant(wantMap, trades) {
  for (const t of trades) {
    if (!t || t.status !== 'EXECUTED') continue;
    let s = wantMap.get(t.sym); if (!s) { s = new Set(); wantMap.set(t.sym, s); } s.add(t.entryTs);
  }
}

async function main() {
  const t0 = Date.now();
  await writeStatus({ stage: 'RESUME_S2_INIT', res: checkRes('INIT') });

  const audit18m = await readJson(path.join(CKPT, 'audit_18m.json'));
  const episodes12 = [];
  await readGzLines(path.join(CKPT, 'eps12.jsonl.gz'), (r) => episodes12.push(r));
  const vanSigsAll = [];
  await readGzLines(R1_EVENTS, (o) => { if (o.arm === 'A4_SMOOTH_EQ1H') vanSigsAll.push({ sym: o.sym, entryTs: o.execTs }); });

  const symSet = new Set();
  for (const [v] of VAULTS) {
    try { for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) { if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedLongSym(s)) symSet.add(s); } } } catch {}
  }
  const syms = [...symSet].sort();
  const btcRaw = [];
  for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m/BTCUSDT.json')); if (Array.isArray(k)) btcRaw.push(...k); }
  const btcPxMap = new Map(dedupeSort15m(btcRaw).map((r) => [r[0], r[4]]));
  const chunkIndex = await buildChunkIndex(syms);

  // ================= STAGE 2: Ultra-Lean M3 Purged 3-Fold Walk-Forward L2 LogReg =================
  const m3Light = [];
  await readGzLines(path.join(CKPT, 'm3_cands.jsonl.gz'), (r) => {
    m3Light.push({ entryTs: r.entryTs, sym: r.sym, x: r.x, y: r.y, isSimpleRule: r.isSimpleRule });
  });
  console.log(`Loaded m3Light=${m3Light.length} | ${JSON.stringify(checkRes('S2_LOAD'))}`);

  const FOLDS = [
    { name: 'F1', trEnd: Date.UTC(2025, 11, 1), teStart: Date.UTC(2025, 11, 3), teEnd: Date.UTC(2026, 2, 1) },
    { name: 'F2', trEnd: Date.UTC(2026, 2, 1),  teStart: Date.UTC(2026, 2, 3),  teEnd: Date.UTC(2026, 6, 1) },
    { name: 'F3', trEnd: Date.UTC(2026, 6, 1),  teStart: Date.UTC(2026, 6, 3),  teEnd: CUTOFF_MS },
  ];
  const foldDiags = [];
  const p40Keys = new Set(), t10Keys = new Set(), smpKeys = new Set(), oofKeys = new Map();
  const allProbs = [], allYs = [];
  for (const f of FOLDS) {
    const tr = m3Light.filter((r) => r.entryTs < f.trEnd);
    const te = m3Light.filter((r) => r.entryTs >= f.teStart && r.entryTs < f.teEnd);
    const model = fitL2LogRegFold(tr, FEAT_NAMES, { topK: 6, lambda: 10.0, lr: 0.1, iters: 250 });
    const teProbs = te.map((r) => predictL2LogRegFold(model, r.x));
    const cal = calibrationStats(teProbs, te.map((r) => r.y));
    foldDiags.push({
      fold: f.name, trainN: tr.length, testN: te.length,
      selectedFeatures: model.selNames,
      trainCorrs: model.trainCorrs,
      weights: Object.fromEntries(model.selNames.map((nm, i) => [nm, r4(model.w[i])])),
      bias: r4(model.b),
      trainTop10Cut: r4(model.trainTop10Cut),
      cal,
    });
    for (let i = 0; i < te.length; i++) {
      const r = te[i], p = teProbs[i], k = `${r.sym}|${r.entryTs}`;
      allProbs.push(p); allYs.push(r.y);
      oofKeys.set(k, p);
      if (p >= 0.40) p40Keys.add(k);
      if (p >= model.trainTop10Cut) t10Keys.add(k);
      if (r.isSimpleRule) smpKeys.add(k);
    }
  }
  const oofCal = calibrationStats(allProbs, allYs);
  const m3TotalCandidates = m3Light.length;
  m3Light.length = 0; allProbs.length = 0; allYs.length = 0;
  console.log(`Stage 2 done: oof=${oofKeys.size} AUC=${oofCal.auc} Brier=${oofCal.brier} p>=0.40:${p40Keys.size} top10:${t10Keys.size} simple:${smpKeys.size} | ${JSON.stringify(checkRes('S2_DONE'))}`);

function compactCtrlMeta(r) {
  // Ultra-lean scalar (~100B vs ~1KB boxed object)
  return { sym: r.sym, gi: r.gi, entryTs: r.entryTs, exitTs: r.exitTs, qv24: r.qv24, liq: r.liq, reg: r.reg, hasOi: r.hasOi, split: r.split, status: r.status, netPct: r.netPct, dirNetPct: r.dirNetPct };
}
function matchSlimCtrl(armSlim, poolSlim, seed = 20261229, mcDraws = 200) {
  const byExact = new Map(), byHour = new Map();
  poolSlim.forEach((t, ix) => {
    const kE = `${t.gi}|${t.liq}|${t.reg}`;
    (byExact.get(kE) || (() => { const a = []; byExact.set(kE, a); return a; })()).push(ix);
    const kH = `${Math.floor(t.gi / 4)}|${t.liq}|${t.reg}`;
    (byHour.get(kH) || (() => { const a = []; byHour.set(kH, a); return a; })()).push(ix);
  });
  const rng = makeRng(seed);
  const pickedKeys = new Set(), pickedMeta = [], mcBuckets = [];
  let exactHits = 0, hourHits = 0, unmatched = 0;
  for (const tr of armSlim) {
    let cs = (byExact.get(`${tr.gi}|${tr.liq}|${tr.reg}`) || []).filter((ix) => poolSlim[ix].sym !== tr.sym);
    if (cs.length) exactHits++;
    else {
      cs = (byHour.get(`${Math.floor(tr.gi / 4)}|${tr.liq}|${tr.reg}`) || []).filter((ix) => poolSlim[ix].sym !== tr.sym);
      if (cs.length) hourHits++;
      else { unmatched++; continue; }
    }
    const pick = cs[Math.floor(rng() * cs.length)];
    pickedMeta.push(poolSlim[pick]);
    pickedKeys.add(`${poolSlim[pick].sym}|${poolSlim[pick].entryTs}`);
    mcBuckets.push(cs);
  }
  const armExec = armSlim.filter((t) => t.status === 'EXECUTED');
  const armNetMean = mean(armExec.map((t) => t.netPct));
  const armDirMean = mean(armExec.map((t) => t.dirNetPct));
  const mcNet = [], mcDir = [];
  const rngMc = makeRng(seed + 7919);
  for (let d = 0; d < mcDraws; d++) {
    let sn = 0, sd = 0, c = 0;
    for (const cs of mcBuckets) {
      const t = poolSlim[cs[Math.floor(rngMc() * cs.length)]];
      if (t && t.status === 'EXECUTED') { sn += t.netPct; sd += t.dirNetPct; c++; }
    }
    if (c > 0) { mcNet.push(sn / c); mcDir.push(sd / c); }
  }
  return {
    pickedMeta, pickedKeys,
    exactHits, hourHits, unmatched,
    exactPct: pct(exactHits, armSlim.length),
    sameHourPct: pct(exactHits + hourHits, armSlim.length),
    mc: {
      draws: mcNet.length,
      armNetPct: r3(armNetMean),
      mcNetPct: mcNet.length ? r3(mean(mcNet)) : null,
      pNetBeatsMcPct: mcNet.length ? pct(mcNet.filter((m) => armNetMean > m).length, mcNet.length) : null,
      armDirPct: r3(armDirMean),
      mcDirPct: mcDir.length ? r3(mean(mcDir)) : null,
      pDirBeatsMcPct: mcDir.length ? pct(mcDir.filter((m) => armDirMean > m).length, mcDir.length) : null,
    },
  };
}

// Pass 2 stream m3_cands to hydrate ONLY selected subsets + summarize C3_ALL_CANDIDATES streaming!
  const allC3Exec = []; // lightweight tuples [entryTs, netB, dirB, fundB, pxNsB, slB, feeB, netS, dirS, opp12, split, sym, exitReason]
  const m3P40E1B = [], m3P40E1S = [], m3P40E2B = [], m3P40E2S = [];
  const m3T10E1B = [], m3T10E1S = [], m3T10E2B = [], m3T10E2S = [];
  const m3SmpE1B = [], m3SmpE1S = [], m3SmpE2B = [], m3SmpE2S = [];
  await readGzLines(path.join(CKPT, 'm3_cands.jsonl.gz'), (r) => {
    const k = `${r.sym}|${r.entryTs}`;
    if (!oofKeys.has(k)) return;
    const baseMeta = { sym: r.sym, gi: r.gi, entryTs: r.entryTs, qv24: r.qv24, liq: r.liq, reg: r.reg, split: r.split, opp12: r.opp12 };
    if (r.e2B.status === 'EXECUTED') {
      allC3Exec.push([r.entryTs, r.e2B.netPct, r.e2B.dirNetPct, r.e2B.fundingPct, r.e2B.priceNoSlipPct, r.e2B.slSlipPct, r.e2B.feePct, r.e2S.netPct, r.e2S.dirNetPct, r.opp12, r.split, r.e2B.exitReason]);
    }
    const wantAny = p40Keys.has(k) || t10Keys.has(k) || smpKeys.has(k);
    if (!wantAny) return;
    const e1b = { ...baseMeta, ...r.e1B }, e1s = { ...baseMeta, ...r.e1S };
    const e2b = { ...baseMeta, ...r.e2B }, e2s = { ...baseMeta, ...r.e2S };
    if (p40Keys.has(k)) { m3P40E1B.push(e1b); m3P40E1S.push(e1s); m3P40E2B.push(e2b); m3P40E2S.push(e2s); }
    if (t10Keys.has(k)) { m3T10E1B.push(e1b); m3T10E1S.push(e1s); m3T10E2B.push(e2b); m3T10E2S.push(e2s); }
    if (smpKeys.has(k)) { m3SmpE1B.push(e1b); m3SmpE1S.push(e1s); m3SmpE2B.push(e2b); m3SmpE2S.push(e2s); }
  });
  const oofAllN = oofKeys.size;
  oofKeys.clear();
  // Summarize C3_ALL_CANDIDATES cleanly right now and FREE allC3Exec immediately!
  const c3AllSummary = (() => {
    const n = allC3Exec.length;
    const avg = (ix) => r3(mean(allC3Exec.map((t) => t[ix])));
    const exitReasons = {};
    let oppHits = 0;
    const bySplit = {}, byMonth = {};
    for (const t of allC3Exec) {
      exitReasons[t[11]] = (exitReasons[t[11]] || 0) + 1;
      if (t[9] === 1) oppHits++;
      (bySplit[t[10]] ||= []).push(t);
      (byMonth[ymOf(t[0])] ||= []).push(t);
    }
    const netSort = allC3Exec.map((t) => t[1]).sort((a, b) => a - b);
    const dirSort = allC3Exec.map((t) => t[2]).sort((a, b) => a - b);
    const keep = Math.floor(n * 0.95);
    const pseudo = allC3Exec.map((t) => ({ entryTs: t[0], netPct: t[1], dirNetPct: t[2] }));
    return {
      armId: 'C3_ALL_CANDIDATES',
      signals: oofAllN, executed: n, censored: oofAllN - n, censCounts: {},
      exitReasons, opp12PrecisionPct: n ? pct(oppHits, n) : null, opp12Den: n,
      decomp: {
        avgPriceNoSlipPct: avg(4), avgSlSlipPct: avg(5), avgFeePct: avg(6), avgFundPct: avg(3),
        avgDirNetPct: avg(2), avgNetPct: avg(1), stress2xNetPct: avg(7), stress2xDirNetPct: avg(8),
        exTop5NetPct: n >= 20 ? r3(mean(netSort.slice(0, keep))) : null,
        exTop5DirPct: n >= 20 ? r3(mean(dirSort.slice(0, keep))) : null,
      },
      ciNet: dayBlockCiAndAdj(pseudo, (t) => t.netPct),
      ciDir: dayBlockCiAndAdj(pseudo, (t) => t.dirNetPct),
      primaryKill15: null, stress2xKill15: null, diagNoKill: null, exTop10Kill15: null,
      top1Coin: null, top5Usd: null, alphaVsCtrl: null, epStats: null,
      bySplit: Object.fromEntries(Object.entries(bySplit).map(([sp, a]) => [sp, { n: a.length, net: r3(mean(a.map((x) => x[1]))), dir: r3(mean(a.map((x) => x[2]))), fund: r3(mean(a.map((x) => x[3]))) }])),
      monthly: Object.fromEntries(Object.entries(byMonth).sort().map(([ym, a]) => [ym, { n: a.length, net: r3(mean(a.map((x) => x[1]))), dir: r3(mean(a.map((x) => x[2]))) }])),
    };
  })();
  allC3Exec.length = 0;

  // Slim scalar lists ONLY for exact (gi, liq, reg) matching (~2 MB total!)
  const loadSlim = async (name) => {
    const a = [];
    await readGzLines(path.join(CKPT, `${name}.jsonl.gz`), (r) => a.push({ sym: r.sym, gi: r.gi, liq: r.liq, reg: r.reg, status: r.status, netPct: r.netPct, dirNetPct: r.dirNetPct }));
    return a;
  };
  const m1E1No = await loadSlim('M1_E1_B'), m1E2No = await loadSlim('M1_E2_B');
  const m2bE1No = await loadSlim('M2B_E1_B'), m2bE2No = await loadSlim('M2B_E2_B');
  const m3T10E2Slim = m3T10E2B.map((r) => ({ sym: r.sym, gi: r.gi, liq: r.liq, reg: r.reg, status: r.status, netPct: r.netPct, dirNetPct: r.dirNetPct }));
  const m3T10E1Slim = m3T10E1B.map((r) => ({ sym: r.sym, gi: r.gi, liq: r.liq, reg: r.reg, status: r.status, netPct: r.netPct, dirNetPct: r.dirNetPct }));

  const targetM1 = new Set(m1E1No.map((r) => `${r.gi}|${r.liq}|${r.reg}`));
  const targetM2b = new Set(m2bE1No.map((r) => `${r.gi}|${r.liq}|${r.reg}`));
  const targetM3 = new Set(m3T10E2Slim.map((r) => `${r.gi}|${r.liq}|${r.reg}`));
  const allTargetGis = new Set();
  for (const s of [targetM1, targetM2b, targetM3]) for (const k of s) allTargetGis.add(Number(k.split('|')[0]));
  console.log(`Ready for 1C: targets=${allTargetGis.size} | ${JSON.stringify(checkRes('PRE_1C'))}`);

  // ================= STAGE 1C: Ultra-Slim Exact (gi, liq, reg) Pool (cap=2/bucket, compact tuples!) =================
  await writeStatus({ stage: 'STAGE_1C_SLIM_POOL', targetGis: allTargetGis.size, res: checkRes('1C_START') });
  const ctrlE1Slim = [], ctrlE2Slim = [];
  const bucketPicked = new Map();
  const rngCtrl = makeRng(2026122999);
  for (let ci = 0; ci < syms.length; ci++) {
    const sym = syms[ci];
    const kArr = [], mObjs = [], fArrs = [];
    const mf = await readJson(path.join(FDIR, `${sym}.json`)); if (mf) fArrs.push(mf);
    for (const [v, mdir] of VAULTS) {
      const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)); if (Array.isArray(k)) kArr.push(...k);
      const m = await readJson(path.join(CACHE, v, mdir, `${sym}.json`)); if (m) mObjs.push(m);
      const fv = await readJson(path.join(CACHE, v, 'funding', `${sym}.json`)); if (fv) fArrs.push(fv);
    }
    if (kArr.length < 400) continue;
    const kl = dedupeSort15m(kArr);
    const n = kl.length;
    const qvPref = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) qvPref[i + 1] = qvPref[i] + kl[i][6];
    const oi = loadMergedMetrics18m(mObjs);
    const fList = mergeFundingVaults(fArrs).list;

    const need = [];
    for (let k = 96; k < n - 2; k++) {
      const execTs = kl[k][0] + M15;
      if (execTs < D0 || execTs > D1 || execTs >= CUTOFF_MS) continue;
      const gi = Math.floor((execTs - D0) / M15);
      if (!allTargetGis.has(gi)) continue;
      if (kl[k - 96][0] !== kl[k][0] - 96 * M15) continue;
      const qv24 = qvPref[k + 1] - qvPref[k + 1 - 96];
      if (qv24 < 5e6) continue;
      const bNow = btcPxMap.get(kl[k][0]), b4h = btcPxMap.get(kl[k][0] - 4 * HOUR);
      const liq = liqTierR3(qv24), reg = btcRegR3(bNow > 0 && b4h > 0 ? ((bNow - b4h) / b4h) * 100 : null);
      const key = `${gi}|${liq}|${reg}`;
      const hasOi = oi[String(causal18mHourKey(execTs))] > 0;
      if (!(targetM1.has(key) || (targetM2b.has(key) && hasOi) || (targetM3.has(key) && hasOi))) continue;
      const cur = bucketPicked.get(key) || 0;
      if (cur >= 2) continue;
      if (rngCtrl() < 0.30 || cur < 1) {
        bucketPicked.set(key, cur + 1);
        need.push({ execTs, gi, liq, reg, qv24: Math.round(qv24), hasOi });
      }
    }
    if (!need.length) continue;
    const m1Base = Math.floor(kl[0][0] / M1) * M1;
    const m1Tot = Math.max(1, Math.floor((kl[n - 1][0] + 50 * HOUR - m1Base) / M1));
    const m1O = new Float64Array(m1Tot), m1H = new Float64Array(m1Tot), m1L = new Float64Array(m1Tot), m1C = new Float64Array(m1Tot);
    for (const { fp: cfp, isGz } of (chunkIndex.get(sym) || [])) {
      const arr = isGz ? await readGzJson(cfp) : await readJson(cfp);
      if (!Array.isArray(arr)) continue;
      for (let j = 0; j < arr.length; j++) {
        const r = arr[j], mts = +r[0], cls = +r[4];
        if (!(mts > 0 && cls > 0 && mts < CUTOFF_MS)) continue;
        const mi = Math.floor((mts - m1Base) / M1);
        if (mi < 0 || mi >= m1Tot || m1O[mi] > 0) continue;
        m1O[mi] = +r[1]; m1H[mi] = +r[2]; m1L[mi] = +r[3]; m1C[mi] = cls;
      }
    }
    const m1Get = (ts) => {
      const mi = Math.floor((ts - m1Base) / M1);
      if (mi < 0 || mi >= m1Tot || !(m1O[mi] > 0)) return undefined;
      return [m1O[mi], m1H[mi], m1L[mi], m1C[mi]];
    };
    for (const pk of need) {
      const e1B = simulateLongContiguous1m(pk.execTs, m1Get, fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
      const e2B = simulateLongContiguous1m(pk.execTs, m1Get, fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
      if (e1B.status !== 'EXECUTED' || e2B.status !== 'EXECUTED') continue;
      ctrlE1Slim.push({ sym, gi: pk.gi, entryTs: pk.execTs, qv24: pk.qv24, liq: pk.liq, reg: pk.reg, hasOi: pk.hasOi, status: 'EXECUTED', netPct: e1B.netPct, dirNetPct: e1B.dirNetPct });
      ctrlE2Slim.push({ sym, gi: pk.gi, entryTs: pk.execTs, qv24: pk.qv24, liq: pk.liq, reg: pk.reg, hasOi: pk.hasOi, status: 'EXECUTED', netPct: e2B.netPct, dirNetPct: e2B.dirNetPct });
    }
    if ((ci + 1) % 60 === 0) console.log(`  1C [${ci + 1}/${syms.length}] pool=${ctrlE1Slim.length} rss=${checkRes('1C_p').rssMb}MB`);
  }
  const poolOiE1 = ctrlE1Slim.filter((t) => t.hasOi);
  const poolOiE2 = ctrlE2Slim.filter((t) => t.hasOi);

  const mM1E1 = matchSlimCtrl(m1E1No, ctrlE1Slim, 301);
  const mM1E2 = matchSlimCtrl(m1E2No, ctrlE2Slim, 302);
  const mM2bE1 = matchSlimCtrl(m2bE1No, poolOiE1, 303);
  const mM2bE2 = matchSlimCtrl(m2bE2No, poolOiE2, 304);
  const mM3E2 = matchSlimCtrl(m3T10E2Slim, poolOiE2, 305);
  const mM3E1 = matchSlimCtrl(m3T10E1Slim, poolOiE1, 306);
  ctrlE1Slim.length = 0; ctrlE2Slim.length = 0; poolOiE1.length = 0; poolOiE2.length = 0;
  m1E1No.length = 0; m1E2No.length = 0; m2bE1No.length = 0; m2bE2No.length = 0;
  console.log(`Stage 1C matching complete in ${((Date.now() - t0) / 1000).toFixed(1)}s | M1 exact=${mM1E1.exactPct}% M2B exact=${mM2bE1.exactPct}% M3 exact=${mM3E2.exactPct}% | ${JSON.stringify(checkRes('1C_MATCH'))}`);

  // ================= STAGE 1D (2-Pass Lean): Scalars First (~15 MB), Marks ONLY For Accepted Prefixes (~50 MB)! =================
  const wantCtrlMap = new Map();
  for (const mm of [mM1E1, mM1E2, mM2bE1, mM2bE2, mM3E1, mM3E2]) {
    for (const pm of mm.pickedMeta) {
      let s = wantCtrlMap.get(pm.sym); if (!s) { s = new Set(); wantCtrlMap.set(pm.sym, s); } s.add(pm.entryTs);
    }
  }
  const wantM3Map = new Map();
  for (const arr of [m3P40E1B, m3T10E1B, m3SmpE1B]) addWant(wantM3Map, arr);
  const allWantMap = new Map();
  for (const src of [wantCtrlMap, wantM3Map]) {
    for (const [sym, set] of src.entries()) {
      let t = allWantMap.get(sym); if (!t) { t = new Set(); allWantMap.set(sym, t); }
      for (const ts of set) t.add(ts);
    }
  }
  const nPairs = [...allWantMap.values()].reduce((s, x) => s + x.size, 0);
  console.log(`Stage 1D Pass 1 (scalars only, zero marks in RAM) for ${nPairs} unique (sym, ts) pairs...`);
  const fullHydrated = new Map();
  for (const sym of syms) {
    const tsSet = wantCtrlMap.get(sym);
    if (!tsSet || !tsSet.size) continue;
    const fArrs = [];
    const mf = await readJson(path.join(FDIR, `${sym}.json`)); if (mf) fArrs.push(mf);
    for (const [v] of VAULTS) { const fv = await readJson(path.join(CACHE, v, 'funding', `${sym}.json`)); if (fv) fArrs.push(fv); }
    const fList = mergeFundingVaults(fArrs).list;
    const arrTs = [...tsSet].sort((a, b) => a - b);
    const m1Base = Math.floor(arrTs[0] / M1) * M1;
    const m1Tot = Math.max(1, Math.floor((arrTs[arrTs.length - 1] + 50 * HOUR - m1Base) / M1));
    const m1O = new Float64Array(m1Tot), m1H = new Float64Array(m1Tot), m1L = new Float64Array(m1Tot), m1C = new Float64Array(m1Tot);
    for (const { fp: cfp, isGz } of (chunkIndex.get(sym) || [])) {
      const arr = isGz ? await readGzJson(cfp) : await readJson(cfp);
      if (!Array.isArray(arr)) continue;
      for (let j = 0; j < arr.length; j++) {
        const r = arr[j], mts = +r[0], cls = +r[4];
        if (!(mts > 0 && cls > 0 && mts < CUTOFF_MS)) continue;
        const mi = Math.floor((mts - m1Base) / M1);
        if (mi < 0 || mi >= m1Tot || m1O[mi] > 0) continue;
        m1O[mi] = +r[1]; m1H[mi] = +r[2]; m1L[mi] = +r[3]; m1C[mi] = cls;
      }
    }
    const m1Get = (ts) => {
      const mi = Math.floor((ts - m1Base) / M1);
      if (mi < 0 || mi >= m1Tot || !(m1O[mi] > 0)) return undefined;
      return [m1O[mi], m1H[mi], m1L[mi], m1C[mi]];
    };
    for (const ts of arrTs) {
      const e1B = simulateLongContiguous1m(ts, m1Get, fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
      const e1S = simulateLongContiguous1m(ts, m1Get, fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
      const e2B = simulateLongContiguous1m(ts, m1Get, fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
      const e2S = simulateLongContiguous1m(ts, m1Get, fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
      fullHydrated.set(`${sym}|${ts}`, { e1B, e1S, e2B, e2S });
    }
  }
  const hydrateCtrl = (mm, bf, sf) => mm.pickedMeta.map((pm) => {
    const h = fullHydrated.get(`${pm.sym}|${pm.entryTs}`);
    if (!h) return null;
    const base = { sym: pm.sym, gi: pm.gi, entryTs: pm.entryTs, qv24: pm.qv24, liq: pm.liq, reg: pm.reg, split: classifySplitR3(pm.entryTs, 48 * HOUR), opp12: null };
    return { b: { ...base, ...h[bf] }, s: { ...base, ...h[sf] } };
  }).filter(Boolean);
  const c1M1E1 = hydrateCtrl(mM1E1, 'e1B', 'e1S');
  const c1M1E2 = hydrateCtrl(mM1E2, 'e2B', 'e2S');
  const c2M2bE1 = hydrateCtrl(mM2bE1, 'e1B', 'e1S');
  const c2M2bE2 = hydrateCtrl(mM2bE2, 'e2B', 'e2S');
  const c3M3E1 = hydrateCtrl(mM3E1, 'e1B', 'e1S');
  const c3M3E2 = hydrateCtrl(mM3E2, 'e2B', 'e2S');
  fullHydrated.clear();

  // Compute exact accepted-prefix keys (incl. stress & ex10!) so marks load ONLY for trades that enter the book!
  const markNeedMap = new Map();
  const addNeedKeys = (rows) => {
    const kB = acceptedKeys(rows);
    for (const k of kB) {
      const [s, tsStr] = k.split('|');
      let st = markNeedMap.get(s); if (!st) { st = new Set(); markNeedMap.set(s, st); } st.add(Number(tsStr));
    }
    const p0 = simulateLongPortfolio1x(rows, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
    const cm = new Map(); for (const t of p0.taken) cm.set(t.trade.sym, (cm.get(t.trade.sym) || 0) + t.pnlUsd);
    const t10 = new Set([...cm.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
    for (const k of acceptedKeys(rows.filter((r) => !t10.has(r.sym)))) {
      const [s, tsStr] = k.split('|');
      let st = markNeedMap.get(s); if (!st) { st = new Set(); markNeedMap.set(s, st); } st.add(Number(tsStr));
    }
  };
  for (const arr of [
    c1M1E1.map((x) => x.b), c1M1E1.map((x) => x.s), c1M1E2.map((x) => x.b), c1M1E2.map((x) => x.s),
    c2M2bE1.map((x) => x.b), c2M2bE1.map((x) => x.s), c2M2bE2.map((x) => x.b), c2M2bE2.map((x) => x.s),
    c3M3E1.map((x) => x.b), c3M3E1.map((x) => x.s), c3M3E2.map((x) => x.b), c3M3E2.map((x) => x.s),
    m3P40E1B, m3P40E1S, m3T10E1B, m3T10E1S, m3SmpE1B, m3SmpE1S,
    m3P40E2B, m3P40E2S, m3T10E2B, m3T10E2S, m3SmpE2B, m3SmpE2S,
  ]) addNeedKeys(arr);
  const nMarkPairs = [...markNeedMap.values()].reduce((s, x) => s + x.size, 0);
  const marksFp = path.join(CKPT, 'ctrl_m3_marks.jsonl.gz');
  console.log(`Stage 1D Pass 2 streaming marks to disk for ${nMarkPairs} accepted-prefix pairs (down from ${nPairs}) | ${JSON.stringify(checkRes('1D_PRE_MK'))}`);
  const writtenMarks = await writeMarksGzForKeys(syms, chunkIndex, markNeedMap, marksFp);
  console.log(`Stage 1D done: streamed=${writtenMarks} marks to gz | ${JSON.stringify(checkRes('1D_DONE'))}`);

  // Helper: stream ONE checkpoint arm pair at a time, attach marks for accepted prefixes (+ <= 8000 full!)
  const loadScalars = async (name) => {
    const a = [];
    await readGzLines(path.join(CKPT, `${name}.jsonl.gz`), (r) => a.push(stripMarks(r)));
    return a;
  };
  const summarizeCkptPair = async (armId, prefix, exitTag, ctrlB) => {
    const bNo = await loadScalars(`${prefix}_${exitTag}_B`);
    const sNo = await loadScalars(`${prefix}_${exitTag}_S`);
    const keepB = acceptedKeys(bNo);
    const keepS = acceptedKeys(sNo);
    // Also grab ex10 keys by quick scalar run
    const pB0 = simulateLongPortfolio1x(bNo, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
    const coinMap = new Map();
    for (const t of pB0.taken) coinMap.set(t.trade.sym, (coinMap.get(t.trade.sym) || 0) + t.pnlUsd);
    const top10 = new Set([...coinMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
    const keepEx10 = acceptedKeys(bNo.filter((r) => !top10.has(r.sym)));
    const need = new Set([...keepB, ...keepS, ...keepEx10]);
    const mkBy = new Map();
    await readGzLines(path.join(CKPT, `${prefix}_${exitTag}_B.jsonl.gz`), (r) => {
      const k = `${r.sym}|${r.entryTs}`;
      if (need.has(k) && r.mtmMarks) mkBy.set(k, r.mtmMarks);
    });
    const b = bNo.map((r) => need.has(`${r.sym}|${r.entryTs}`) ? { ...r, mtmMarks: mkBy.get(`${r.sym}|${r.entryTs}`) || null } : r);
    const s = sNo.map((r) => need.has(`${r.sym}|${r.entryTs}`) ? { ...r, mtmMarks: mkBy.get(`${r.sym}|${r.entryTs}`) || null } : r);
    return summarizeArm(armId, b, s, ctrlB, episodes12, vanSigsAll);
  };

  const vanOofSigs = vanSigsAll.filter((v) => v.entryTs >= Date.UTC(2025, 11, 3));
  const epsOof = episodes12.filter((e) => e.onsetTs >= Date.UTC(2025, 11, 3));

  const results18m = {
    audit18m,
    episodes12All: episodes12.length,
    episodes12Oof: epsOof.length,
    matchQuality: {
      M1_E1: { exactPct: mM1E1.exactPct, sameHourPct: mM1E1.sameHourPct, unmatched: mM1E1.unmatched, mc: mM1E1.mc },
      M1_E2: { exactPct: mM1E2.exactPct, sameHourPct: mM1E2.sameHourPct, unmatched: mM1E2.unmatched, mc: mM1E2.mc },
      M2B_E1: { exactPct: mM2bE1.exactPct, sameHourPct: mM2bE1.sameHourPct, unmatched: mM2bE1.unmatched, mc: mM2bE1.mc },
      M2B_E2: { exactPct: mM2bE2.exactPct, sameHourPct: mM2bE2.sameHourPct, unmatched: mM2bE2.unmatched, mc: mM2bE2.mc },
      M3_T10_E2: { exactPct: mM3E2.exactPct, sameHourPct: mM3E2.sameHourPct, unmatched: mM3E2.unmatched, mc: mM3E2.mc },
      M3_T10_E1: { exactPct: mM3E1.exactPct, sameHourPct: mM3E1.sameHourPct, unmatched: mM3E1.unmatched, mc: mM3E1.mc },
    },
    m1AndM2b: {
      E1: [
        await summarizeCkptPair('M1_REL_DISLOC_STAB_RECLAIM', 'M1', 'E1', c1M1E1.map((x) => x.b)),
        await summarizeCkptPair('C1_RAW_CONTRARIAN_RANK', 'C1RAW', 'E1', c1M1E1.map((x) => x.b)),
        await summarizeCkptPair('C1_DISLOC_NO_STAB', 'C1NOS', 'E1', c1M1E1.map((x) => x.b)),
        await summarizeArmFromMarksFile('C1_EXACT_TS_LIQ_REG_RAND', c1M1E1.map((x) => x.b), c1M1E1.map((x) => x.s), null, marksFp, 'e1', episodes12, vanSigsAll),
        await summarizeCkptPair('M2B_PRICE_OI_ABSORP_BREAK', 'M2B', 'E1', c2M2bE1.map((x) => x.b)),
        await summarizeArmFromMarksFile('C2B_OI_VERIF_RAND', c2M2bE1.map((x) => x.b), c2M2bE1.map((x) => x.s), null, marksFp, 'e1', episodes12, vanSigsAll),
        await summarizeCkptPair('V0_VANILLA_A4_REF', 'V0A4', 'E1', null),
        await summarizeCkptPair('V0_NATIVE_UNMASK_REF', 'V0NAT', 'E1', null),
      ],
      E2: [
        await summarizeCkptPair('M1_REL_DISLOC_STAB_RECLAIM', 'M1', 'E2', c1M1E2.map((x) => x.b)),
        await summarizeCkptPair('C1_RAW_CONTRARIAN_RANK', 'C1RAW', 'E2', c1M1E2.map((x) => x.b)),
        await summarizeCkptPair('C1_DISLOC_NO_STAB', 'C1NOS', 'E2', c1M1E2.map((x) => x.b)),
        await summarizeArmFromMarksFile('C1_EXACT_TS_LIQ_REG_RAND', c1M1E2.map((x) => x.b), c1M1E2.map((x) => x.s), null, marksFp, 'e2', episodes12, vanSigsAll),
        await summarizeCkptPair('M2B_PRICE_OI_ABSORP_BREAK', 'M2B', 'E2', c2M2bE2.map((x) => x.b)),
        await summarizeArmFromMarksFile('C2B_OI_VERIF_RAND', c2M2bE2.map((x) => x.b), c2M2bE2.map((x) => x.s), null, marksFp, 'e2', episodes12, vanSigsAll),
        await summarizeCkptPair('V0_VANILLA_A4_REF', 'V0A4', 'E2', null),
        await summarizeCkptPair('V0_NATIVE_UNMASK_REF', 'V0NAT', 'E2', null),
      ],
    },
    m3: {
      modelDiag: { totalCandidates: m3TotalCandidates, oofN: oofAllN, oofCal, folds: foldDiags },
      E2: [
        await summarizeArmFromMarksFile('M3_LOGREG_P_GE_040', m3P40E2B, m3P40E2S, c3M3E2.map((x) => x.b), marksFp, 'e2', epsOof, vanOofSigs),
        await summarizeArmFromMarksFile('M3_LOGREG_TRAIN_TOP10', m3T10E2B, m3T10E2S, c3M3E2.map((x) => x.b), marksFp, 'e2', epsOof, vanOofSigs),
        await summarizeArmFromMarksFile('C3_SIMPLE_RULE_BASE', m3SmpE2B, m3SmpE2S, c3M3E2.map((x) => x.b), marksFp, 'e2', epsOof, vanOofSigs),
        await summarizeArmFromMarksFile('C3_EXACT_TS_LIQ_REG_RAND', c3M3E2.map((x) => x.b), c3M3E2.map((x) => x.s), null, marksFp, 'e2', epsOof, vanOofSigs),
        c3AllSummary,
      ],
      E1: [
        await summarizeArmFromMarksFile('M3_LOGREG_P_GE_040', m3P40E1B, m3P40E1S, c3M3E1.map((x) => x.b), marksFp, 'e1', epsOof, vanOofSigs),
        await summarizeArmFromMarksFile('M3_LOGREG_TRAIN_TOP10', m3T10E1B, m3T10E1S, c3M3E1.map((x) => x.b), marksFp, 'e1', epsOof, vanOofSigs),
        await summarizeArmFromMarksFile('C3_SIMPLE_RULE_BASE', m3SmpE1B, m3SmpE1S, c3M3E1.map((x) => x.b), marksFp, 'e1', epsOof, vanOofSigs),
        await summarizeArmFromMarksFile('C3_EXACT_TS_LIQ_REG_RAND', c3M3E1.map((x) => x.b), c3M3E1.map((x) => x.s), null, marksFp, 'e1', epsOof, vanOofSigs),
      ],
    },
  };
  await fs.writeFile(path.join(OUT, 'long_r3_18m.json'), JSON.stringify(results18m, null, 2));
  m3P40E1B.length = 0; m3T10E1B.length = 0; m3SmpE1B.length = 0;
  m3P40E2B.length = 0; m3T10E2B.length = 0; m3SmpE2B.length = 0;
  c1M1E1.length = 0; c1M1E2.length = 0; c2M2bE1.length = 0; c2M2bE2.length = 0; c3M3E1.length = 0; c3M3E2.length = 0;
  console.log(`Stage 4A long_r3_18m.json written in ${((Date.now() - t0) / 1000).toFixed(1)}s | ${JSON.stringify(checkRes('4A_DONE'))}`);

  // ================= STAGE 3: M2A Strictly Real SpotCompact + Perp1m Divergence (30d, lean!) =================
  await writeStatus({ stage: 'STAGE_3_REAL_SPOT_30D', res: checkRes('S3_START') });
  const d30Perp = path.join(CACHE, 'token_scanner_30d_1m_coins');
  const d30Enr = path.join(CACHE, 'token_scanner_30d_enriched');
  const s30Syms = (await fs.readdir(d30Perp)).filter((f) => f.endsWith('.json')).sort().map((f) => f.replace('.json', '')).filter((s) => !isExcludedLongSym(s));
  const btc90 = await readJson(path.join(CACHE, 'token_scanner_90d/klines15m/BTCUSDT.json'));
  const btc90Px = new Map(btc90.map((r) => [+r[0], +r[4]]));

  const audit30d = { coinsScanned: 0, coinsWithRealSpot: 0, spotVerifiedBars: 0, blockedNoRealSpot: 0, fundingConflicts: 0, fundingJitterDeduped: 0, spot1mMatchedBars: 0, spotCompactOnlyBars: 0 };
  const m2aE1B = [], m2aE1S = [], m2aE2B = [], m2aE2S = [];
  const pool30E1B = [], pool30E1S = [], pool30E2B = [], pool30E2S = [];
  const eps30 = [];
  const D30_0 = Date.UTC(2026, 10, 26, 0, 0, 0);
  const rng30 = makeRng(2026123030);

  for (let ci = 0; ci < s30Syms.length; ci++) {
    const sym = s30Syms[ci];
    const jp = await readJson(path.join(d30Perp, `${sym}.json`));
    if (!Array.isArray(jp?.perp1m) || jp.perp1m.length < 5000) continue;
    audit30d.coinsScanned++;
    const en = await readJson(path.join(d30Enr, `${sym}.json`));
    const mf = await readJson(path.join(FDIR, `${sym}.json`));
    const fm = mergeFundingVaults([mf || [], en?.fundingArr || []]);
    audit30d.fundingConflicts += fm.conflicts;
    audit30d.fundingJitterDeduped += fm.jitterDeduped;
    const fList = fm.list;

    const spotMap = new Map();
    if (Array.isArray(en?.spotCompact) && en.spotCompact.length > 0) {
      audit30d.coinsWithRealSpot++;
      for (const r of en.spotCompact) {
        const ts = +r[0], v = +r[5] || 0, tb = +r[7] || 0;
        if (!(ts > 0 && v > 0 && ts < CUTOFF_MS)) continue;
        spotMap.set(ts, { v, tb });
      }
    }
    const spot1mCnt = new Map();
    if (Array.isArray(jp.spot1m)) {
      for (const r of jp.spot1m) {
        const ts = +r[0]; if (!(ts > 0 && +r[5] > 0 && ts < CUTOFF_MS)) continue;
        const bTs = Math.floor(ts / M15) * M15;
        spot1mCnt.set(bTs, (spot1mCnt.get(bTs) || 0) + 1);
      }
    }

    const m1Map = new Map();
    const buckets = new Map();
    for (const r of jp.perp1m) {
      const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, tb = +r[6] || 0;
      if (!(ts > 0 && o > 0 && c > 0 && ts < CUTOFF_MS)) continue;
      m1Map.set(ts, [o, h, l, c]);
      const bTs = Math.floor(ts / M15) * M15;
      let b = buckets.get(bTs);
      if (!b) { b = { ts: bTs, o, h, l, c, v: 0, qv: 0, tb: 0, cnt: 0, fTs: ts, lTs: ts }; buckets.set(bTs, b); }
      if (ts < b.fTs) { b.o = o; b.fTs = ts; } if (ts > b.lTs) { b.c = c; b.lTs = ts; }
      if (h > b.h) b.h = h; if (l < b.l) b.l = l;
      b.v += v; b.qv += v * c; b.tb += tb; b.cnt++;
    }
    const bars = [...buckets.values()].sort((a, b) => a.ts - b.ts);
    if (bars.length < 200) continue;
    const qvP = new Float64Array(bars.length + 1);
    for (let i = 0; i < bars.length; i++) qvP[i + 1] = qvP[i] + bars[i].qv;
    const m1Get = (ts) => m1Map.get(ts);

    let setupUntil = -1, cd = -Infinity, lastEp = -Infinity;
    for (let k = 96; k < bars.length - 2; k++) {
      const b = bars[k]; if (b.cnt < 15) continue;
      if (bars[k - 96].ts !== b.ts - 96 * M15) continue;
      const qv24 = qvP[k + 1] - qvP[k + 1 - 96];
      if (qv24 < 5e6) continue;
      const execTs = b.ts + M15;
      if (execTs >= CUTOFF_MS) break;
      const gi = Math.floor((execTs - D30_0) / M15);
      const bNow = btc90Px.get(b.ts), b4h = btc90Px.get(b.ts - 4 * HOUR);
      const liq = liqTierR3(qv24), reg = btcRegR3(bNow > 0 && b4h > 0 ? ((bNow - b4h) / b4h) * 100 : null);
      const meta = { sym, gi, entryTs: execTs, qv24: Math.round(qv24), liq, reg, split: classifySplitR3(execTs) };

      if (k + 96 < bars.length && bars[k + 96].ts === b.ts + 96 * M15 && execTs - lastEp >= 12 * HOUR) {
        const tpPx = b.c * 1.12, slPx = b.c * 0.94;
        let hit = false;
        for (let jj = k + 1; jj <= k + 96; jj++) {
          if (bars[jj].l <= slPx) break;
          if (bars[jj].h >= tpPx) { hit = true; break; }
        }
        if (hit) { lastEp = execTs; eps30.push({ sym, onsetTs: execTs }); }
      }

      const sp = spotMap.get(b.ts);
      if (!sp) { audit30d.blockedNoRealSpot++; continue; }
      audit30d.spotVerifiedBars++;
      if ((spot1mCnt.get(b.ts) || 0) >= 12) audit30d.spot1mMatchedBars++;
      else audit30d.spotCompactOnlyBars++;

      // Scalar-only pool (ZERO marks in RAM — 3% dense coverage!)
      if (rng30() < 0.03) {
        const e1B = simulateLongContiguous1m(execTs, m1Get, fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
        const e1S = simulateLongContiguous1m(execTs, m1Get, fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
        const e2B = simulateLongContiguous1m(execTs, m1Get, fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
        const e2S = simulateLongContiguous1m(execTs, m1Get, fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
        if (e1B.status === 'EXECUTED' && e2B.status === 'EXECUTED') {
          pool30E1B.push({ ...meta, ...e1B }); pool30E1S.push({ ...meta, ...e1S });
          pool30E2B.push({ ...meta, ...e2B }); pool30E2S.push({ ...meta, ...e2S });
        }
      }

      const pImb = b.v > 0 ? ((2 * b.tb - b.v) / b.v) * 100 : null;
      const sImb = sp.v > 0 ? ((2 * sp.tb - sp.v) / sp.v) * 100 : null;
      if (pImb == null || sImb == null) continue;
      let pv4 = 0, ptb4 = 0, sv4 = 0, stb4 = 0, ok4 = 0;
      for (let i = k - 3; i <= k; i++) {
        const spI = spotMap.get(bars[i].ts);
        if (bars[i].cnt >= 15 && bars[i].v > 0 && spI) { pv4 += bars[i].v; ptb4 += bars[i].tb; sv4 += spI.v; stb4 += spI.tb; ok4++; }
      }
      const pImb4 = ok4 === 4 && pv4 > 0 ? ((2 * ptb4 - pv4) / pv4) * 100 : null;
      const sImb4 = ok4 === 4 && sv4 > 0 ? ((2 * stb4 - sv4) / sv4) * 100 : null;
      const p4 = bars[k - 16]?.c;
      const ret4h = p4 > 0 && bars[k - 16].ts === b.ts - 4 * HOUR ? ((b.c - p4) / p4) * 100 : null;
      if (ret4h == null) continue;

      const isSetup = ret4h >= -6 && ret4h <= 2 && ((sImb >= 8 && pImb <= -8) || (sImb4 != null && pImb4 != null && sImb4 >= 5 && pImb4 <= -5));
      if (isSetup) setupUntil = k + 8;
      else if (k <= setupUntil) {
        let hi4 = -Infinity;
        for (let i = k - 4; i < k; i++) if (bars[i].h > hi4) hi4 = bars[i].h;
        const clv = (b.c - b.l) / Math.max(b.h - b.l, 1e-12);
        if (b.c > b.o && b.c > hi4 && clv >= 0.60 && pImb >= 3 && sImb >= 2 && execTs - cd >= DEDUP_MS) {
          cd = execTs; setupUntil = -1;
          const r1B = simulateLongContiguous1m(execTs, m1Get, fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true });
          const r1S = simulateLongContiguous1m(execTs, m1Get, fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
          const r2B = simulateLongContiguous1m(execTs, m1Get, fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true });
          const r2S = simulateLongContiguous1m(execTs, m1Get, fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
          r1S.mtmMarks = r1B.mtmMarks; r2S.mtmMarks = r2B.mtmMarks;
          const br = computeFirstHitBarrier(execTs, m1Get, fList, { tpFrac: 0.12, slFrac: 0.06, holdMin: 1440 });
          const opp12 = br.status === 'OK' ? br.y : null;
          m2aE1B.push({ ...meta, ...r1B, opp12 }); m2aE1S.push({ ...meta, ...r1S, opp12 });
          m2aE2B.push({ ...meta, ...r2B, opp12 }); m2aE2S.push({ ...meta, ...r2S, opp12 });
        }
      }
    }
    if ((ci + 1) % 100 === 0) checkRes(`S3_c${ci + 1}`);
  }
  const mM2aE1 = matchPoolExactTsLiqReg(m2aE1B, pool30E1B, pool30E1S, 307);
  const mM2aE2 = matchPoolExactTsLiqReg(m2aE2B, pool30E2B, pool30E2S, 308);
  pool30E1B.length = 0; pool30E1S.length = 0; pool30E2B.length = 0; pool30E2S.length = 0;

  // Attach exact 15m adverse-low marks to picked C2A controls!
  const want30 = new Map();
  addWant(want30, mM2aE1.pickedB); addWant(want30, mM2aE2.pickedB);
  const mk30 = new Map();
  for (const [sym, tsSet] of want30.entries()) {
    const jp = await readJson(path.join(d30Perp, `${sym}.json`));
    const en = await readJson(path.join(d30Enr, `${sym}.json`));
    const mf = await readJson(path.join(FDIR, `${sym}.json`));
    const fList = mergeFundingVaults([mf || [], en?.fundingArr || []]).list;
    const m1Map = new Map();
    for (const r of (jp?.perp1m || [])) { const ts = +r[0]; if (ts > 0 && +r[4] > 0 && ts < CUTOFF_MS) m1Map.set(ts, [+r[1], +r[2], +r[3], +r[4]]); }
    for (const ts of tsSet) {
      const e1B = simulateLongContiguous1m(ts, (x) => m1Map.get(x), fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true });
      const e2B = simulateLongContiguous1m(ts, (x) => m1Map.get(x), fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true });
      mk30.set(`${sym}|${ts}`, { e1Marks: e1B.mtmMarks || null, e2Marks: e2B.mtmMarks || null });
    }
  }
  const hyd30 = (arr, k) => arr.map((r) => { const m = mk30.get(`${r.sym}|${r.entryTs}`); return m ? { ...r, mtmMarks: m[k] } : r; });
  const van30Sigs = vanSigsAll.filter((v) => v.entryTs >= D30_0);

  const results30d = {
    audit30d,
    episodes30d: eps30.length,
    matchQuality: {
      M2A_E1: { exactPct: mM2aE1.exactPct, sameHourPct: mM2aE1.sameHourPct, unmatched: mM2aE1.unmatched, mc: mM2aE1.mc },
      M2A_E2: { exactPct: mM2aE2.exactPct, sameHourPct: mM2aE2.sameHourPct, unmatched: mM2aE2.unmatched, mc: mM2aE2.mc },
    },
    E1: [
      summarizeArm('M2A_REAL_SPOT_PERP_ACCUM', m2aE1B, m2aE1S, mM2aE1.pickedB, eps30, van30Sigs),
      summarizeArm('C2A_SPOT_VERIF_RAND', hyd30(mM2aE1.pickedB, 'e1Marks'), hyd30(mM2aE1.pickedS, 'e1Marks'), null, eps30, van30Sigs),
    ],
    E2: [
      summarizeArm('M2A_REAL_SPOT_PERP_ACCUM', m2aE2B, m2aE2S, mM2aE2.pickedB, eps30, van30Sigs),
      summarizeArm('C2A_SPOT_VERIF_RAND', hyd30(mM2aE2.pickedB, 'e2Marks'), hyd30(mM2aE2.pickedS, 'e2Marks'), null, eps30, van30Sigs),
    ],
  };
  await fs.writeFile(path.join(OUT, 'long_r3_30d_spot.json'), JSON.stringify(results30d, null, 2));

  // Append trial registry cleanly
  const regRows = [];
  const pushReg = (tier, exit, arm) => regRows.push(JSON.stringify({
    lab: 'long_trigger_lab_r3', tier, exit, arm: arm.armId,
    n: arm.executed, cens: arm.censored,
    netPct: arm.decomp.avgNetPct, dirPct: arm.decomp.avgDirNetPct, fundPct: arm.decomp.avgFundPct,
    stress2xNetPct: arm.decomp.stress2xNetPct,
    eq15: arm.primaryKill15?.finalEq ?? null, killed15: arm.primaryKill15?.killed ?? null,
    ex10Eq15: arm.exTop10Kill15?.finalEq ?? null,
    cumTrialsLong: TRIAL_COUNTS.cumulativeLong, cumTrialsGlobal: TRIAL_COUNTS.cumulativeGlobal,
  }));
  for (const a of results18m.m1AndM2b.E1) pushReg('18M', 'E1', a);
  for (const a of results18m.m1AndM2b.E2) pushReg('18M', 'E2', a);
  for (const a of results18m.m3.E2) pushReg('18M_M3_OOF', 'E2', a);
  for (const a of results18m.m3.E1) pushReg('18M_M3_OOF', 'E1', a);
  for (const a of results30d.E1) pushReg('30D_SPOT', 'E1', a);
  for (const a of results30d.E2) pushReg('30D_SPOT', 'E2', a);
  await fs.writeFile(path.join(R3, 'trial_registry.jsonl'), regRows.join('\n') + '\n');

  // Remove temporary checkpoints cleanly (frees 145 MB!)
  await fs.rm(CKPT, { recursive: true, force: true });
  const totalSec = Number(((Date.now() - t0) / 1000).toFixed(1));
  await writeStatus({ stage: 'DONE', elapsedSec: totalSec, res: checkRes('DONE') });
  console.log(`\nALL LONG LAB R3 CONTINUATION STAGES COMPLETE in ${totalSec}s! rss=${checkRes('FINAL').rssMb}MB`);
}

main().catch(async (err) => {
  console.error('FATAL:', err);
  try { await writeStatus({ stage: 'FAILED', error: err.message }); } catch {}
  process.exit(1);
});
