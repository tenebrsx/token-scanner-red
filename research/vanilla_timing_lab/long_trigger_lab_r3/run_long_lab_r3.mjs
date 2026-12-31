/**
 * run_long_lab_r3.mjs — Memory-Safe Staged Runner for Strong Long Trigger Lab R3
 *
 * Strictly additive under research/vanilla_timing_lab/long_trigger_lab_r3/.
 * Zero edits outside R3, zero network calls, zero post-2026-12-29T12:28:00Z pilot outcomes.
 *
 * Usage:
 *   nice -n 15 node --max-old-space-size=1024 \
 *     research/vanilla_timing_lab/long_trigger_lab_r3/run_long_lab_r3.mjs --headroom-verified
 */
import fs from 'node:fs/promises';
import { createReadStream, createWriteStream, statfsSync, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import readline from 'node:readline';
import {
  CUTOFF_MS, M1, M15, HOUR, DAY, TRIAL_COUNTS,
  r2, r3, r4, pct, mean, median, ymOf, classifySplitR3,
  isExcludedLongSym, makeRng, causal18mHourKey,
  mergeFundingVaults, lastFundingBpsAsOf, computeRollingBeta,
  liqTierR3, btcRegR3,
  computeFirstHitBarrier, simulateLongContiguous1m, simulateLongPortfolio1x,
  dayBlockCiAndAdj, removeTop5PctMean,
  fitL2LogRegFold, predictL2LogRegFold, calibrationStats,
  episodeAndLeadStats, matchPoolExactTsLiqReg,
} from './lib_long_lab_r3.mjs';

if (!process.argv.includes('--headroom-verified')) {
  console.error('REFUSED: pass --headroom-verified after confirming memory/disk headroom.');
  process.exit(2);
}

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const R1_EVENTS = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r1/results/18m_events.jsonl.gz');
const R3 = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r3');
const OUT = path.join(R3, 'results');
const CKPT = path.join(OUT, '_ckpt_r3');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');

const D0 = Date.UTC(2025, 6, 1, 0, 0, 0);
const D1 = Date.UTC(2026, 11, 25, 23, 45, 0);
const N_HOURS = Math.ceil((D1 - D0) / HOUR) + 4;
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
  if (rssMb > 880) throw new Error(`SAFETY_ABORT_RSS(${tag}): rss=${rssMb}MB heap=${heapMb}MB`);
  if (heapMb > 790) throw new Error(`SAFETY_ABORT_HEAP(${tag}): heap=${heapMb}MB rss=${rssMb}MB`);
  if (freeGiB < 5.0) throw new Error(`SAFETY_ABORT_DISK(${tag}): free=${freeGiB}GiB`);
  return { rssMb, heapMb, freeGiB };
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
async function writeGzLines(fp, rows) {
  await new Promise((res, rej) => {
    const ws = createWriteStream(fp);
    const gz = zlib.createGzip({ level: 4 });
    gz.on('error', rej); ws.on('error', rej); ws.on('finish', res);
    gz.pipe(ws);
    for (const r of rows) gz.write(JSON.stringify(r) + '\n');
    gz.end();
  });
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
function computeIndicators15m(kl, btcPxMap) {
  const n = kl.length;
  const c = new Float64Array(n), qvPref = new Float64Array(n + 1);
  const tr = new Float64Array(n), ema16 = new Float64Array(n);
  const pxMap = new Map();
  const bbW = new Float64Array(n).fill(NaN);
  let sum20 = 0, sq20 = 0, trSum14 = 0, trSum16 = 0, trSum96 = 0;
  for (let i = 0; i < n; i++) {
    const b = kl[i];
    c[i] = b[4];
    pxMap.set(b[0], b[4]);
    qvPref[i + 1] = qvPref[i] + b[6];
    tr[i] = i === 0 ? b[2] - b[3] : Math.max(b[2] - b[3], Math.abs(b[2] - kl[i - 1][4]), Math.abs(b[3] - kl[i - 1][4]));
    ema16[i] = i === 0 ? b[4] : (b[4] * (2 / 17) + ema16[i - 1] * (15 / 17));
    sum20 += b[4]; sq20 += b[4] * b[4];
    if (i >= 20) { sum20 -= c[i - 20]; sq20 -= c[i - 20] * c[i - 20]; }
    if (i >= 19) {
      const m = sum20 / 20;
      const v = Math.max(0, sq20 / 20 - m * m);
      bbW[i] = m > 0 ? (2 * Math.sqrt(v)) / m : NaN;
    }
    trSum14 += tr[i]; if (i >= 14) trSum14 -= tr[i - 14];
    trSum16 += tr[i]; if (i >= 16) trSum16 -= tr[i - 16];
    trSum96 += tr[i]; if (i >= 96) trSum96 -= tr[i - 96];
  }
  const atrPct15 = new Float64Array(n).fill(NaN);
  const atrRatio4v24 = new Float64Array(n).fill(NaN);
  let trS = 0, trS16 = 0, trS96 = 0;
  for (let i = 0; i < n; i++) {
    trS += tr[i]; if (i >= 14) trS -= tr[i - 14];
    trS16 += tr[i]; if (i >= 16) trS16 -= tr[i - 16];
    trS96 += tr[i]; if (i >= 96) trS96 -= tr[i - 96];
    if (i >= 13 && c[i] > 0) atrPct15[i] = (trS / 14 / c[i]) * 100;
    if (i >= 95 && trS96 > 0) atrRatio4v24[i] = (trS16 / 16) / (trS96 / 96);
  }
  // Hourly series for causal 72h OLS beta vs BTC and res_72s4 / ret_72s4
  const hrTs = [], hrC = [], hrAltR = [], hrBtcR = [];
  for (let i = 0; i < n; i++) {
    const ts = kl[i][0];
    if (ts % HOUR !== 0) continue;
    const prevPx = pxMap.get(ts - HOUR);
    const bNow = btcPxMap.get(ts), bPrev = btcPxMap.get(ts - HOUR);
    hrTs.push(ts); hrC.push(c[i]);
    hrAltR.push(prevPx > 0 ? (c[i] - prevPx) / prevPx : NaN);
    hrBtcR.push(bNow > 0 && bPrev > 0 ? (bNow - bPrev) / bPrev : NaN);
  }
  const hrIdxByTs = new Map();
  for (let j = 0; j < hrTs.length; j++) hrIdxByTs.set(hrTs[j], j);

  return { c, qvPref, ema16, bbW, atrPct15, atrRatio4v24, pxMap, hrTs, hrC, hrAltR, hrBtcR, hrIdxByTs };
}
function betaAndRes72s4(ind, ts) {
  const hEnd = Math.floor(ts / HOUR) * HOUR; // latest <= ts
  const j = ind.hrIdxByTs.get(hEnd);
  if (j == null || j < 72) return { ret72s4: null, res72s4: null, beta: null };
  // Skip last 4h: window [j-72 .. j-4]
  const cEnd = ind.hrC[j - 4], cStart = ind.hrC[j - 72];
  if (!(cStart > 0 && cEnd > 0)) return { ret72s4: null, res72s4: null, beta: null };
  const ret72s4 = ((cEnd - cStart) / cStart) * 100;
  // Trailing 72h OLS beta over [j-72 .. j-1] (paired 1h returns)
  const aArr = ind.hrAltR.slice(j - 72, j);
  const bArr = ind.hrBtcR.slice(j - 72, j);
  const beta = computeRollingBeta(aArr, bArr);
  return { ret72s4, beta, hStartTs: ind.hrTs[j - 72], hEndTs: ind.hrTs[j - 4] };
}
function loadMergedMetrics18m(metricsObjs) {
  const oi = {}, wh = {}, rt = {};
  for (const m of metricsObjs) {
    if (!m) continue;
    if (m.oi1h) for (const [k, v] of Object.entries(m.oi1h)) oi[k] = +v;
    if (m.whale1h) for (const [k, v] of Object.entries(m.whale1h)) wh[k] = +v;
    if (m.retail1h) for (const [k, v] of Object.entries(m.retail1h)) rt[k] = +v;
  }
  return { oi, wh, rt };
}
function pctRank7d(bbW, k) {
  const v = bbW[k]; if (!Number.isFinite(v)) return null;
  const st = Math.max(0, k - 671);
  let cnt = 0, le = 0;
  for (let i = st; i <= k; i++) {
    const x = bbW[i];
    if (Number.isFinite(x)) { cnt++; if (x <= v) le++; }
  }
  return cnt >= 96 ? le / cnt : null;
}

function summarizeArm(armId, rawBase, rawStress, ctrlBase, episodes, vanSigs, { includeFullNoKill = true, skipPortIfNoMarks = false } = {}) {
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
    portB = simulateLongPortfolio1x(execB, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
    portS = simulateLongPortfolio1x(execS, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true });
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

    const pnlByCoin = new Map();
    for (const t of portB.taken) pnlByCoin.set(t.trade.sym, (pnlByCoin.get(t.trade.sym) || 0) + t.pnlUsd);
    const rankedCoins = [...pnlByCoin.entries()].sort((a, b) => b[1] - a[1]);
    top1Coin = rankedCoins[0] ? { sym: rankedCoins[0][0], usd: r2(rankedCoins[0][1]) } : null;
    top5Usd = r2(rankedCoins.slice(0, 5).reduce((s, x) => s + x[1], 0));
    const top10Set = new Set(rankedCoins.slice(0, 10).map((x) => x[0]));
    const ex10Trades = execB.filter((t) => !top10Set.has(t.sym));
    ex10Port = cleanPort(simulateLongPortfolio1x(ex10Trades, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: true }));
    if (includeFullNoKill) {
      portNoKill = cleanPort(simulateLongPortfolio1x(execB, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15, useKill: false }));
    }
    portB = cleanPort(portB);
    portS = cleanPort(portS);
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
    if (!sf.length) continue;
    bySplit[sp] = { n: sf.length, net: r3(mean(sf.map((t) => t.netPct))), dir: r3(mean(sf.map((t) => t.dirNetPct))), fund: r3(mean(sf.map((t) => t.fundingPct))) };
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

  const epStats = episodes ? episodeAndLeadStats(execB, episodes, vanSigs) : null;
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
    epStats,
    bySplit,
    monthly,
  };
}

function stripMarks(t) {
  if (!t || typeof t !== 'object') return t;
  const { mtmMarks, ...rest } = t;
  return rest;
}

async function main() {
  const tStart = Date.now();
  await fs.mkdir(CKPT, { recursive: true });
  await writeStatus({ stage: 'INIT', res: checkRes('INIT') });

  // Load unchanged R1 A4 & V0_NATIVE_UNMASK timestamps (read-only!)
  const a4TsBySym = new Map();
  const v0TsBySym = new Map();
  const vanSigsAll = [];
  await readGzLines(R1_EVENTS, (o) => {
    if (o.arm === 'A4_SMOOTH_EQ1H') {
      if (!a4TsBySym.has(o.sym)) a4TsBySym.set(o.sym, new Set());
      a4TsBySym.get(o.sym).add(o.execTs);
      vanSigsAll.push({ sym: o.sym, entryTs: o.execTs });
    } else if (o.arm === 'V0_NATIVE_UNMASK') {
      if (!v0TsBySym.has(o.sym)) v0TsBySym.set(o.sym, new Set());
      v0TsBySym.get(o.sym).add(o.execTs);
    }
  });
  console.log(`Loaded unchanged R1 refs: A4=${vanSigsAll.length}, V0_NATIVE_UNMASK=${[...v0TsBySym.values()].reduce((s, x) => s + x.size, 0)}`);

  // Discover 18M non-equity universe & load BTCUSDT separately
  const symSet = new Set();
  for (const [v] of VAULTS) {
    try {
      for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
        if (!f.endsWith('.json')) continue;
        const s = f.replace('.json', '');
        if (!isExcludedLongSym(s)) symSet.add(s);
      }
    } catch {}
  }
  const syms = [...symSet].sort();
  const btcRaw = [];
  for (const [v] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m/BTCUSDT.json'));
    if (Array.isArray(k)) btcRaw.push(...k);
  }
  const btcKl = dedupeSort15m(btcRaw);
  const btcPxMap = new Map(btcKl.map((r) => [r[0], r[4]]));
  console.log(`18M universe: ${syms.length} non-equity alts, BTC bars=${btcKl.length}`);

  // ================= STAGE 1A: Causal hourly cross-section p20Res / p20Ret =================
  await writeStatus({ stage: 'STAGE_1A_XSEC', coins: syms.length, res: checkRes('1A_START') });
  const resBuckets = Array.from({ length: N_HOURS }, () => []);
  const retBuckets = Array.from({ length: N_HOURS }, () => []);
  for (let ci = 0; ci < syms.length; ci++) {
    const sym = syms[ci];
    const kArr = [];
    for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)); if (Array.isArray(k)) kArr.push(...k); }
    if (kArr.length < 400) continue;
    const kl = dedupeSort15m(kArr);
    const ind = computeIndicators15m(kl, btcPxMap);
    for (let j = 72; j < ind.hrTs.length; j++) {
      const ts = ind.hrTs[j];
      if (ts < D0 || ts > D1) continue;
      const hi = Math.floor((ts - D0) / HOUR);
      if (hi < 0 || hi >= N_HOURS) continue;
      // Find qv24 at ts (approx via k index matching hrTs[j] — use pxMap? Better: skip thin alts using exact qvPref!)
      const cEnd = ind.hrC[j - 4], cStart = ind.hrC[j - 72];
      if (!(cStart > 0 && cEnd > 0)) continue;
      // Check qv24 strictly via 15m kl loop lookup using saved map? Quick linear pointer!
      // Instead check at exact 15m index via binary search:
      let lo = 0, hiK = kl.length - 1, k = -1;
      while (lo <= hiK) { const mid = (lo + hiK) >> 1; if (kl[mid][0] === ts) { k = mid; break; } if (kl[mid][0] < ts) lo = mid + 1; else hiK = mid - 1; }
      if (k < 96) continue;
      const qv24 = ind.qvPref[k + 1] - ind.qvPref[k + 1 - 96];
      if (qv24 < 15e6) continue;
      const ret72s4 = ((cEnd - cStart) / cStart) * 100;
      const beta = computeRollingBeta(ind.hrAltR.slice(j - 72, j), ind.hrBtcR.slice(j - 72, j));
      retBuckets[hi].push(ret72s4);
      if (beta != null) {
        const bEnd = btcPxMap.get(ind.hrTs[j - 4]), bStart = btcPxMap.get(ind.hrTs[j - 72]);
        if (bEnd > 0 && bStart > 0) {
          const bRet = ((bEnd - bStart) / bStart) * 100;
          resBuckets[hi].push(ret72s4 - beta * bRet);
        }
      }
    }
  }
  const p20Res = new Float64Array(N_HOURS).fill(NaN);
  const p20Ret = new Float64Array(N_HOURS).fill(NaN);
  const nEligRes = new Int16Array(N_HOURS);
  const nEligRet = new Int16Array(N_HOURS);
  for (let h = 0; h < N_HOURS; h++) {
    const a = resBuckets[h].sort((x, y) => x - y);
    const b = retBuckets[h].sort((x, y) => x - y);
    nEligRes[h] = a.length;
    nEligRet[h] = b.length;
    if (a.length >= 20) p20Res[h] = a[Math.floor((a.length - 1) * 0.20)];
    if (b.length >= 20) p20Ret[h] = b[Math.floor((b.length - 1) * 0.20)];
    resBuckets[h] = null; retBuckets[h] = null;
  }
  console.log(`Stage 1A complete in ${((Date.now() - tStart) / 1000).toFixed(1)}s | hours>=20=${Array.from(nEligRes).filter((x) => x >= 20).length} | ${JSON.stringify(checkRes('1A_END'))}`);

  // ================= STAGE 1B: Single coin-by-coin 1m streaming scan =================
  const chunkIndex = await buildChunkIndex(syms);
    // Stream per-arm checkpoints directly to gzip streams (flat RAM < 150 MB even for 25k C1NOS rows!)
  const armStreams = {};
  const armCounts = {};
  for (const k of [
    'M1_E1_B', 'M1_E1_S', 'M1_E2_B', 'M1_E2_S',
    'C1RAW_E1_B', 'C1RAW_E1_S', 'C1RAW_E2_B', 'C1RAW_E2_S',
    'C1NOS_E1_B', 'C1NOS_E1_S', 'C1NOS_E2_B', 'C1NOS_E2_S',
    'M2B_E1_B', 'M2B_E1_S', 'M2B_E2_B', 'M2B_E2_S',
    'V0A4_E1_B', 'V0A4_E1_S', 'V0A4_E2_B', 'V0A4_E2_S',
    'V0NAT_E1_B', 'V0NAT_E1_S', 'V0NAT_E2_B', 'V0NAT_E2_S',
  ]) {
    const ws = createWriteStream(path.join(CKPT, `${k}.jsonl.gz`));
    const gz = zlib.createGzip({ level: 3 });
    gz.pipe(ws);
    armStreams[k] = { ws, gz, done: new Promise((res, rej) => { ws.on('finish', res); ws.on('error', rej); gz.on('error', rej); }) };
    armCounts[k] = 0;
  }
  const m3Ws = createWriteStream(path.join(CKPT, 'm3_cands.jsonl.gz'));
  const m3Gz = zlib.createGzip({ level: 3 });
  m3Gz.pipe(m3Ws);
  const m3Done = new Promise((res, rej) => { m3Ws.on('finish', res); m3Ws.on('error', rej); m3Gz.on('error', rej); });
  let m3CandsCount = 0;
  const episodes12 = [];
  const audit18m = {
    coinsScanned: 0, fundingConflicts: 0, fundingJitterDeduped: 0,
    m2bBlockedNoOi: 0,
    m3BlockedNoOi: 0, m3BlockedNoFund: 0, m3BlockedNoImb: 0, m3BlockedOther: 0,
    m3BarrierCensored: 0,
    m1SetupBars: 0, m1RawSetupBars: 0,
  };
  const writeArmRow = (key, row) => { armStreams[key].gz.write(JSON.stringify(row) + '\n'); armCounts[key]++; };

  for (let ci = 0; ci < syms.length; ci++) {
    const sym = syms[ci];
    const kArr = [];
    const mObjs = [];
    const fArrs = [];
    const mf = await readJson(path.join(FDIR, `${sym}.json`)); if (mf) fArrs.push(mf);
    for (const [v, mdir] of VAULTS) {
      const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)); if (Array.isArray(k)) kArr.push(...k);
      const m = await readJson(path.join(CACHE, v, mdir, `${sym}.json`)); if (m) mObjs.push(m);
      const fv = await readJson(path.join(CACHE, v, 'funding', `${sym}.json`)); if (fv) fArrs.push(fv);
    }
    if (kArr.length < 400) continue;
    audit18m.coinsScanned++;
    const kl = dedupeSort15m(kArr);
    const n = kl.length;
    const ind = computeIndicators15m(kl, btcPxMap);
    const metrics = loadMergedMetrics18m(mObjs);
    const fMerged = mergeFundingVaults(fArrs);
    audit18m.fundingConflicts += fMerged.conflicts;
    audit18m.fundingJitterDeduped += fMerged.jitterDeduped;
    const fList = fMerged.list;

    // Load 1m chunks ONCE into flat typed arrays (freed immediately after coin loop!)
    const m1Base = Math.floor(kl[0][0] / M1) * M1;
    const m1Tot = Math.max(1, Math.floor((kl[n - 1][0] + 50 * HOUR - m1Base) / M1));
    const m1O = new Float64Array(m1Tot), m1H = new Float64Array(m1Tot), m1L = new Float64Array(m1Tot), m1C = new Float64Array(m1Tot);
    const b15Vol = new Float64Array(n), b15Tb = new Float64Array(n);
    const b15Cnt = new Uint8Array(n);
    const klIdxByTs = new Map();
    for (let i = 0; i < n; i++) klIdxByTs.set(kl[i][0], i);

    for (const { fp: cfp, isGz } of (chunkIndex.get(sym) || [])) {
      const arr = isGz ? await readGzJson(cfp) : await readJson(cfp);
      if (!Array.isArray(arr)) continue;
      for (let j = 0; j < arr.length; j++) {
        const r = arr[j], mts = +r[0], cls = +r[4];
        if (!(mts > 0 && cls > 0 && mts < CUTOFF_MS)) continue;
        const mi = Math.floor((mts - m1Base) / M1);
        if (mi < 0 || mi >= m1Tot || m1O[mi] > 0) continue;
        m1O[mi] = +r[1]; m1H[mi] = +r[2]; m1L[mi] = +r[3]; m1C[mi] = cls;
        const bTs = Math.floor(mts / M15) * M15;
        const ki = klIdxByTs.get(bTs);
        if (ki != null) {
          b15Vol[ki] += +r[5] || 0;
          b15Tb[ki] += +r[6] || 0;
          b15Cnt[ki]++;
        }
      }
    }
    const m1Get = (ts) => {
      const mi = Math.floor((ts - m1Base) / M1);
      if (mi < 0 || mi >= m1Tot || !(m1O[mi] > 0)) return undefined;
      return [m1O[mi], m1H[mi], m1L[mi], m1C[mi]];
    };
    const imb15 = (k) => (b15Cnt[k] >= 12 && b15Vol[k] > 0) ? ((2 * b15Tb[k] - b15Vol[k]) / b15Vol[k]) * 100 : null;
    const imb4b = (k) => {
      let v = 0, tb = 0, ok = 0;
      for (let i = Math.max(0, k - 3); i <= k; i++) if (b15Cnt[i] >= 12 && b15Vol[i] > 0) { v += b15Vol[i]; tb += b15Tb[i]; ok++; }
      return ok >= 3 && v > 0 ? ((2 * tb - v) / v) * 100 : null;
    };

    const emitPair = (prefix, meta, execTs, { keepMarks = true } = {}) => {
      const r1B = simulateLongContiguous1m(execTs, m1Get, fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: keepMarks });
      const r1S = simulateLongContiguous1m(execTs, m1Get, fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
      const r2B = simulateLongContiguous1m(execTs, m1Get, fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: keepMarks });
      const r2S = simulateLongContiguous1m(execTs, m1Get, fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
      const br = computeFirstHitBarrier(execTs, m1Get, fList, { tpFrac: 0.12, slFrac: 0.06, holdMin: 1440 });
      const opp12 = br.status === 'OK' ? br.y : null;
      writeArmRow(`${prefix}_E1_B`, { ...meta, ...r1B, opp12 });
      writeArmRow(`${prefix}_E1_S`, { ...meta, ...r1S, opp12 });
      writeArmRow(`${prefix}_E2_B`, { ...meta, ...r2B, opp12 });
      writeArmRow(`${prefix}_E2_S`, { ...meta, ...r2S, opp12 });
    };

    const a4Set = a4TsBySym.get(sym);
    const v0Set = v0TsBySym.get(sym);

    let m1SetupUntil = -1, c1RawSetupUntil = -1, m2bSetupUntil = -1;
    let cdM1 = -Infinity, cdC1Raw = -Infinity, cdC1Nos = -Infinity, cdM2b = -Infinity, cdM3 = -Infinity, lastEp = -Infinity;
    let avgVol20 = 0;

    for (let k = 0; k < n; k++) {
      avgVol20 += kl[k][6];
      if (k >= 20) avgVol20 -= kl[k - 20][6];
      if (k < 292 || k >= n - 2) continue; // need 72h+ history
      const barTs = kl[k][0];
      const execTs = barTs + M15;
      if (execTs < D0 || execTs > D1 || execTs >= CUTOFF_MS) continue;
      if (kl[k - 96][0] !== barTs - 96 * M15) continue;

      const qv24 = ind.qvPref[k + 1] - ind.qvPref[k + 1 - 96];
      const gi = Math.floor((execTs - D0) / M15);
      const bNow = btcPxMap.get(barTs), b4h = btcPxMap.get(barTs - 4 * HOUR);
      const btcRet4h = bNow > 0 && b4h > 0 ? ((bNow - b4h) / b4h) * 100 : null;
      const liq = liqTierR3(qv24), reg = btcRegR3(btcRet4h), split = classifySplitR3(execTs, 48 * HOUR);
      const meta = { sym, gi, entryTs: execTs, qv24: Math.round(qv24), liq, reg, split };

      // Check unchanged R1 reference timestamps first
      if (a4Set?.has(execTs)) emitPair('V0A4', meta, execTs);
      if (v0Set?.has(execTs)) emitPair('V0NAT', meta, execTs);

      if (qv24 < 5e6) continue;
      const c = kl[k][4], o = kl[k][1], h = kl[k][2], l = kl[k][3], qv = kl[k][6];
      const rng = Math.max(h - l, 1e-12), clv = (c - l) / rng;

      // OPP_12_6_24H episodes (closed 15m conservative SL-first, 12h dedup)
      if (k + 96 < n && kl[k + 96][0] === barTs + 96 * M15 && execTs - lastEp >= 12 * HOUR) {
        const tpPx = c * 1.12, slPx = c * 0.94;
        let hit = false;
        for (let jj = k + 1; jj <= k + 96; jj++) {
          if (kl[jj][3] <= slPx) break;
          if (kl[jj][2] >= tpPx) { hit = true; break; }
        }
        if (hit) { lastEp = execTs; episodes12.push({ sym, onsetTs: execTs }); }
      }

      const p24 = ind.pxMap.get(barTs - DAY), p4 = ind.pxMap.get(barTs - 4 * HOUR);
      if (!(p24 > 0 && p4 > 0)) continue;
      const chg24 = ((c - p24) / p24) * 100;
      const ret4h = ((c - p4) / p4) * 100;
      const b24 = btcPxMap.get(barTs - DAY);
      const exBtc24h = bNow > 0 && b24 > 0 ? chg24 - ((bNow - b24) / b24) * 100 : null;

      // Causal 72h high / 24h low / prior4High / prior8High / prior8Low
      let hi72 = -Infinity, lo24 = Infinity, hi4 = -Infinity, hi8 = -Infinity, lo8 = Infinity;
      for (let i = k - 288; i < k; i++) if (kl[i][2] > hi72) hi72 = kl[i][2];
      for (let i = k - 96; i < k; i++) if (kl[i][3] < lo24) lo24 = kl[i][3];
      for (let i = k - 8; i < k; i++) { if (kl[i][2] > hi8) hi8 = kl[i][2]; if (kl[i][3] < lo8) lo8 = kl[i][3]; }
      for (let i = k - 4; i < k; i++) if (kl[i][2] > hi4) hi4 = kl[i][2];
      const dd72hPct = hi72 > 0 ? ((c - hi72) / hi72) * 100 : null;

      // Prior closed hourly cross-section (strictly causal!)
      const hrNow = Math.floor(barTs / HOUR) * HOUR;
      const hiX = Math.floor((hrNow - D0) / HOUR);
      const { ret72s4, beta, hStartTs, hEndTs } = betaAndRes72s4(ind, barTs);
      let res72s4 = null;
      if (ret72s4 != null && beta != null && hStartTs != null && hEndTs != null) {
        const be = btcPxMap.get(hEndTs), bs = btcPxMap.get(hStartTs);
        if (be > 0 && bs > 0) res72s4 = ret72s4 - beta * (((be - bs) / bs) * 100);
      }

      // Causal OI base proxy (fixes 55m lookahead & USD price-inflation mirage!)
      const oiKey = causal18mHourKey(execTs);
      const oiKey4h = oiKey - 4 * HOUR;
      const oiNow = metrics.oi[String(oiKey)];
      const oiPrev = metrics.oi[String(oiKey4h)];
      const pxH55 = ind.pxMap.get(oiKey + 45 * M1); // 15m bar opening at :45 closes at :60 (~:55 snapshot)
      const pxH55Prev = ind.pxMap.get(oiKey4h + 45 * M1);
      const oiBaseChg4h = (oiNow > 0 && oiPrev > 0 && pxH55 > 0 && pxH55Prev > 0)
        ? (((oiNow / pxH55) - (oiPrev / pxH55Prev)) / (oiPrev / pxH55Prev)) * 100 : null;

      const frBps = lastFundingBpsAsOf(fList, execTs);
      const pImb = imb15(k);
      const pImb4 = imb4b(k);
      const pImbPrev4 = k >= 4 ? imb4b(k - 4) : null;
      const pImbShift = pImb != null && pImbPrev4 != null ? pImb - pImbPrev4 : null;
      const volRatio15m = avgVol20 > 0 ? qv / (avgVol20 / 20) : null;
      const bbPct7d = pctRank7d(ind.bbW, k);
      const atrRatio = Number.isFinite(ind.atrRatio4v24[k]) ? ind.atrRatio4v24[k] : null;
      const atr15 = Number.isFinite(ind.atrPct15[k]) ? ind.atrPct15[k] : null;

      // ---------- M1_REL_DISLOC_STAB_RECLAIM & Controls ----------
      const inM1Rank = qv24 >= 15e6 && hiX >= 0 && hiX < N_HOURS && nEligRes[hiX] >= 20 && res72s4 != null && res72s4 <= p20Res[hiX];
      const inLocalDisloc = qv24 >= 15e6 && dd72hPct != null && dd72hPct <= -12 && exBtc24h != null && exBtc24h <= -6;
      const isM1Setup = inM1Rank || inLocalDisloc;
      const isRawSetup = qv24 >= 15e6 && hiX >= 0 && hiX < N_HOURS && nEligRet[hiX] >= 20 && ret72s4 != null && ret72s4 <= p20Ret[hiX];

      const stabReclaim = ret4h >= 0 && c > kl[k - 1][3] && c > o && c > ind.ema16[k] && c > hi4 && l >= lo8 * 0.995 && clv >= 0.65 && pImb != null && pImb >= 8;
      if (isM1Setup) {
        audit18m.m1SetupBars++;
        if (execTs - cdC1Nos >= DEDUP_MS) { cdC1Nos = execTs; emitPair('C1NOS', meta, execTs); }
        m1SetupUntil = k + 8;
      } else if (k <= m1SetupUntil && stabReclaim && execTs - cdM1 >= DEDUP_MS) {
        cdM1 = execTs; m1SetupUntil = -1;
        emitPair('M1', meta, execTs);
      }
      if (isRawSetup) {
        audit18m.m1RawSetupBars++;
        c1RawSetupUntil = k + 8;
      } else if (k <= c1RawSetupUntil && stabReclaim && execTs - cdC1Raw >= DEDUP_MS) {
        cdC1Raw = execTs; c1RawSetupUntil = -1;
        emitPair('C1RAW', meta, execTs);
      }

      // ---------- M2B_PRICE_OI_ABSORP_BREAK ----------
      if (oiBaseChg4h == null) {
        if (Math.abs(ret4h) <= 2.5 && chg24 >= -10 && chg24 <= 8) audit18m.m2bBlockedNoOi++;
      } else {
        const isCoil = (bbPct7d != null && bbPct7d <= 0.60) || (atrRatio != null && atrRatio <= 1.05);
        const isM2bSetup = Math.abs(ret4h) <= 2.5 && chg24 >= -10 && chg24 <= 8 && oiBaseChg4h >= 2.0 && oiBaseChg4h <= 15.0 && c >= lo24 * 1.005 && isCoil && pImb4 != null && pImb4 >= -12;
        if (isM2bSetup) m2bSetupUntil = k + 8;
        else if (k <= m2bSetupUntil && c > o && c > hi8 && clv >= 0.60 && pImb != null && pImb >= 8 && volRatio15m != null && volRatio15m >= 1.3 && execTs - cdM2b >= DEDUP_MS) {
          cdM2b = execTs; m2bSetupUntil = -1;
          emitPair('M2B', meta, execTs);
        }
      }

      // ---------- M3_BARRIER_LOGREG_LONG candidate pool ----------
      if ((Math.abs(chg24) >= 3 || (atr15 != null && atr15 >= 1.0)) && execTs - cdM3 >= DEDUP_MS) {
        if (oiBaseChg4h == null) { audit18m.m3BlockedNoOi++; }
        else if (frBps == null) { audit18m.m3BlockedNoFund++; }
        else if (pImb == null || pImbShift == null) { audit18m.m3BlockedNoImb++; }
        else if (res72s4 == null || bbPct7d == null || volRatio15m == null) { audit18m.m3BlockedOther++; }
        else {
          const br = computeFirstHitBarrier(execTs, m1Get, fList, { tpFrac: 0.12, slFrac: 0.06, holdMin: 1440 });
          if (br.status !== 'OK') { audit18m.m3BarrierCensored++; continue; }
          const r1B = simulateLongContiguous1m(execTs, m1Get, fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
          const r1S = simulateLongContiguous1m(execTs, m1Get, fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
          const r2B = simulateLongContiguous1m(execTs, m1Get, fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: false });
          const r2S = simulateLongContiguous1m(execTs, m1Get, fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
          if (r2B.status !== 'EXECUTED' || r1B.status !== 'EXECUTED') { audit18m.m3BarrierCensored++; continue; }
          cdM3 = execTs;
          const distEma16Pct = ((c - ind.ema16[k]) / ind.ema16[k]) * 100;
          const isSimpleRule = chg24 >= 0 && ret4h > 0 && pImb >= 5 && clv >= 0.55;
          m3Gz.write(JSON.stringify({
            sym, gi, entryTs: execTs, qv24: Math.round(qv24), liq, reg, split,
            x: [res72s4, ret4h, chg24, distEma16Pct, bbPct7d, volRatio15m, pImb, pImbShift, oiBaseChg4h, frBps],
            y: br.y, opp12: br.y, isSimpleRule,
            e1B: stripMarks(r1B), e1S: stripMarks(r1S), e2B: stripMarks(r2B), e2S: stripMarks(r2S),
          }) + '\n');
          m3CandsCount++;
        }
      }
    }

    if ((ci + 1) % 30 === 0 || ci === syms.length - 1) {
      const res = checkRes(`1B_c${ci + 1}`);
      await writeStatus({ stage: 'STAGE_1B_1M_SCAN', coinsDone: ci + 1, coinsTotal: syms.length, m1: armCounts.M1_E1_B, m2b: armCounts.M2B_E1_B, m3: m3CandsCount, res });
      console.log(`  1B [${ci + 1}/${syms.length}] M1=${armCounts.M1_E1_B} C1Raw=${armCounts.C1RAW_E1_B} C1Nos=${armCounts.C1NOS_E1_B} M2B=${armCounts.M2B_E1_B} M3=${m3CandsCount} eps=${episodes12.length} rss=${res.rssMb}MB`);
    }
  }

  // Close Stage 1B gzip streams cleanly
  for (const s of Object.values(armStreams)) { s.gz.end(); await s.done; }
  m3Gz.end(); await m3Done;
  await fs.writeFile(path.join(CKPT, 'audit_18m.json'), JSON.stringify(audit18m, null, 2));
  await writeGzLines(path.join(CKPT, 'eps12.jsonl.gz'), episodes12);
  console.log(`Stage 1B checkpoints saved in ${((Date.now() - tStart) / 1000).toFixed(1)}s | m3Cands=${m3CandsCount} | ${JSON.stringify(checkRes('1B_DONE'))}`);
  if (process.argv.includes('--stage1b-only')) {
    await writeStatus({ stage: 'STAGE_1B_COMPLETE', elapsedSec: Number(((Date.now() - tStart) / 1000).toFixed(1)), res: checkRes('1B_STOP') });
    return;
  }

  // ================= STAGE 2: M3 Purged 3-Fold Walk-Forward L2 LogReg =================
  const m3All = [];
  await readGzLines(path.join(CKPT, 'm3_cands.jsonl.gz'), (r) => m3All.push(r));
  const FOLDS = [
    { name: 'F1', trEnd: Date.UTC(2025, 11, 1), teStart: Date.UTC(2025, 11, 3), teEnd: Date.UTC(2026, 2, 1) },
    { name: 'F2', trEnd: Date.UTC(2026, 2, 1),  teStart: Date.UTC(2026, 2, 3),  teEnd: Date.UTC(2026, 6, 1) },
    { name: 'F3', trEnd: Date.UTC(2026, 6, 1),  teStart: Date.UTC(2026, 6, 3),  teEnd: CUTOFF_MS },
  ];
  const foldDiags = [];
  const oofAll = [], oofP40 = [], oofTop10 = [], oofSimple = [];
  for (const f of FOLDS) {
    const tr = m3All.filter((r) => r.entryTs < f.trEnd);
    const te = m3All.filter((r) => r.entryTs >= f.teStart && r.entryTs < f.teEnd);
    if (tr.length < 200 || te.length < 50) continue;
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
      const r = te[i], p = teProbs[i];
      const baseMeta = { sym: r.sym, gi: r.gi, entryTs: r.entryTs, qv24: r.qv24, liq: r.liq, reg: r.reg, split: r.split, opp12: r.opp12 };
      const rec = { ...baseMeta, p, y: r.y, isSimpleRule: r.isSimpleRule, e1B: r.e1B, e1S: r.e1S, e2B: r.e2B, e2S: r.e2S };
      oofAll.push(rec);
      if (p >= 0.40) oofP40.push(rec);
      if (p >= model.trainTop10Cut) oofTop10.push(rec);
      if (r.isSimpleRule) oofSimple.push(rec);
    }
  }
  const oofCal = calibrationStats(oofAll.map((r) => r.p), oofAll.map((r) => r.y));
  const m3Stage2 = { totalCandidates: m3All.length, oofN: oofAll.length, oofCal, folds: foldDiags };
  m3All.length = 0;
  console.log(`Stage 2 M3 OOF done: n=${oofAll.length} AUC=${oofCal.auc} Brier=${oofCal.brier} p>=0.40:${oofP40.length} top10:${oofTop10.length} simple:${oofSimple.length}`);

  // Build EXACT (gi, liq, reg) target buckets from M1, M2B, and M3_TOP10!
  const targetKeysM1 = new Set(), targetKeysM2b = new Set(), targetKeysM3 = new Set();
  const loadKeySet = async (name, outSet) => {
    await readGzLines(path.join(CKPT, `${name}.jsonl.gz`), (r) => outSet.add(`${r.gi}|${r.liq}|${r.reg}`));
  };
  await loadKeySet('M1_E1_B', targetKeysM1);
  await loadKeySet('M2B_E1_B', targetKeysM2b);
  for (const r of oofTop10) targetKeysM3.add(`${r.gi}|${r.liq}|${r.reg}`);
  const allTargetGis = new Set();
  for (const s of [targetKeysM1, targetKeysM2b, targetKeysM3]) for (const k of s) allTargetGis.add(Number(k.split('|')[0]));

  // Also collect exact (sym|entryTs) for M3 selected subsets so Stage 1C attaches 15m adverse-low marks!
  const m3MarkKeys = new Set();
  for (const arr of [oofP40, oofTop10, oofSimple]) for (const r of arr) m3MarkKeys.add(`${r.sym}|${r.entryTs}`);
  const m3SymSet = new Set([...m3MarkKeys].map((k) => k.split('|')[0]));

  // ================= STAGE 1C: Exact (gi, liq, reg) Control Pool + M3 Marks =================
  await writeStatus({ stage: 'STAGE_1C_EXACT_CTRL', targetGis: allTargetGis.size, res: checkRes('1C_START') });
  const ctrlPoolE1B = [], ctrlPoolE1S = [], ctrlPoolE2B = [], ctrlPoolE2S = [];
  const m3Marked = new Map(); // sym|entryTs -> { e1B, e1S, e2B, e2S }
  // Limit per (gi, liq, reg) deterministic coins across universe to keep pool fast & bounded (~10 coins/bucket)
  const rngCtrl = makeRng(2026122999);
  const bucketPicked = new Map(); // key -> count (capped at 10)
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
    const metrics = loadMergedMetrics18m(mObjs);
    const fList = mergeFundingVaults(fArrs).list;

    // Collect ONLY needed execTs for this coin first!
    const needCtrl = [];
    const needM3 = [];
    for (let k = 96; k < n - 2; k++) {
      const execTs = kl[k][0] + M15;
      if (execTs < D0 || execTs > D1 || execTs >= CUTOFF_MS) continue;
      if (m3SymSet.has(sym) && m3MarkKeys.has(`${sym}|${execTs}`)) {
        const qv24 = qvPref[k + 1] - qvPref[k + 1 - 96];
        needM3.push({ execTs, qv24: Math.round(qv24) });
      }
      const gi = Math.floor((execTs - D0) / M15);
      if (!allTargetGis.has(gi)) continue;
      if (kl[k - 96][0] !== kl[k][0] - 96 * M15) continue;
      const qv24 = qvPref[k + 1] - qvPref[k + 1 - 96];
      if (qv24 < 5e6) continue;
      const bNow = btcPxMap.get(kl[k][0]), b4h = btcPxMap.get(kl[k][0] - 4 * HOUR);
      const liq = liqTierR3(qv24), reg = btcRegR3(bNow > 0 && b4h > 0 ? ((bNow - b4h) / b4h) * 100 : null);
      const key = `${gi}|${liq}|${reg}`;
      const wantM1 = targetKeysM1.has(key);
      const wantM2b = targetKeysM2b.has(key) && metrics.oi[String(causal18mHourKey(execTs))] > 0;
      const wantM3 = targetKeysM3.has(key) && metrics.oi[String(causal18mHourKey(execTs))] > 0;
      if (!(wantM1 || wantM2b || wantM3)) continue;
      const curCnt = bucketPicked.get(key) || 0;
      if (curCnt >= 10) continue;
      if (rngCtrl() < 0.25 || curCnt < 3) {
        bucketPicked.set(key, curCnt + 1);
        needCtrl.push({ execTs, gi, liq, reg, qv24: Math.round(qv24), hasOi: metrics.oi[String(causal18mHourKey(execTs))] > 0, split: classifySplitR3(execTs, 48 * HOUR) });
      }
    }
    if (!needCtrl.length && !needM3.length) continue;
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
    for (const pk of needM3) {
      m3Marked.set(`${sym}|${pk.execTs}`, {
        e1B: simulateLongContiguous1m(pk.execTs, m1Get, fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true }),
        e1S: simulateLongContiguous1m(pk.execTs, m1Get, fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: true }),
        e2B: simulateLongContiguous1m(pk.execTs, m1Get, fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true }),
        e2S: simulateLongContiguous1m(pk.execTs, m1Get, fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: true }),
      });
    }
    for (const pk of needCtrl) {
      const e1B = simulateLongContiguous1m(pk.execTs, m1Get, fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true });
      const e1S = simulateLongContiguous1m(pk.execTs, m1Get, fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
      const e2B = simulateLongContiguous1m(pk.execTs, m1Get, fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true });
      const e2S = simulateLongContiguous1m(pk.execTs, m1Get, fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
      if (e1B.status !== 'EXECUTED' || e2B.status !== 'EXECUTED') continue;
      e1S.mtmMarks = e1B.mtmMarks;
      e2S.mtmMarks = e2B.mtmMarks;
      const meta = { sym, gi: pk.gi, entryTs: pk.execTs, qv24: pk.qv24, liq: pk.liq, reg: pk.reg, hasOi: pk.hasOi, split: pk.split };
      ctrlPoolE1B.push({ ...meta, ...e1B });
      ctrlPoolE1S.push({ ...meta, ...e1S });
      ctrlPoolE2B.push({ ...meta, ...e2B });
      ctrlPoolE2S.push({ ...meta, ...e2S });
    }
    if ((ci + 1) % 60 === 0) {
      const res = checkRes(`1C_c${ci + 1}`);
      console.log(`  1C [${ci + 1}/${syms.length}] pool=${ctrlPoolE1B.length} m3Marked=${m3Marked.size} rss=${res.rssMb}MB`);
    }
  }
  console.log(`Stage 1C done: exactPool=${ctrlPoolE1B.length}, m3Marked=${m3Marked.size} | ${JSON.stringify(checkRes('1C_DONE'))}`);

  // ================= STAGE 4A: Summarize 18M Arms (M1, M2B, M3, V0) =================
  // Share base mtmMarks with stress records (identical entryTs, exitTs, 15m lows, closes, funding!)
  // Stream ONE arm at a time from gzipped checkpoints using accepted-prefix marks only (peak RAM < 200 MB!)
  const acceptedKeys = (rows) => {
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
  };
  const loadPairWithPrefixMarks = async (prefix, exitTag) => {
    const bNo = [], sNo = [];
    await readGzLines(path.join(CKPT, `${prefix}_${exitTag}_B.jsonl.gz`), (r) => bNo.push(stripMarks(r)));
    await readGzLines(path.join(CKPT, `${prefix}_${exitTag}_S.jsonl.gz`), (r) => sNo.push(stripMarks(r)));
    const keepB = acceptedKeys(bNo);
    const keepS = acceptedKeys(sNo);
    const needMarks = bNo.length <= 8000
      ? new Set(bNo.filter((r) => r.status === 'EXECUTED').map((r) => `${r.sym}|${r.entryTs}`))
      : new Set([...keepB, ...keepS]);
    const markByKey = new Map();
    await readGzLines(path.join(CKPT, `${prefix}_${exitTag}_B.jsonl.gz`), (r) => {
      const k = `${r.sym}|${r.entryTs}`;
      if (needMarks.has(k) && r.mtmMarks) markByKey.set(k, r.mtmMarks);
    });
    const b = bNo.map((r) => needMarks.has(`${r.sym}|${r.entryTs}`) ? { ...r, mtmMarks: markByKey.get(`${r.sym}|${r.entryTs}`) || null } : r);
    const s = sNo.map((r) => needMarks.has(`${r.sym}|${r.entryTs}`) ? { ...r, mtmMarks: markByKey.get(`${r.sym}|${r.entryTs}`) || null } : r);
    return { b, s, bNo };
  };
  const m1E1 = await loadPairWithPrefixMarks('M1', 'E1');
  const m1E2 = await loadPairWithPrefixMarks('M1', 'E2');
  const m2bE1 = await loadPairWithPrefixMarks('M2B', 'E1');
  const m2bE2 = await loadPairWithPrefixMarks('M2B', 'E2');

  const poolOiE1B = ctrlPoolE1B.filter((t) => t.hasOi), poolOiE1S = ctrlPoolE1S.filter((t) => t.hasOi);
  const poolOiE2B = ctrlPoolE2B.filter((t) => t.hasOi), poolOiE2S = ctrlPoolE2S.filter((t) => t.hasOi);

  const mM1E1 = matchPoolExactTsLiqReg(m1E1.bNo, ctrlPoolE1B, ctrlPoolE1S, 301);
  const mM1E2 = matchPoolExactTsLiqReg(m1E2.bNo, ctrlPoolE2B, ctrlPoolE2S, 302);
  const mM2bE1 = matchPoolExactTsLiqReg(m2bE1.bNo, poolOiE1B, poolOiE1S, 303);
  const mM2bE2 = matchPoolExactTsLiqReg(m2bE2.bNo, poolOiE2B, poolOiE2S, 304);

  const summarizePrefix = async (armId, prefix, exitTag, ctrlB) => {
    const p = await loadPairWithPrefixMarks(prefix, exitTag);
    return summarizeArm(armId, p.b, p.s, ctrlB, episodes12, vanSigsAll);
  };

  const hydrateM3 = (arr, field, stressField) => arr.map((r) => {
    const mk = m3Marked.get(`${r.sym}|${r.entryTs}`);
    const t = mk ? mk[field] : r[field];
    if (stressField && mk && t && mk[stressField]) {
      return { sym: r.sym, gi: r.gi, entryTs: r.entryTs, qv24: r.qv24, liq: r.liq, reg: r.reg, split: r.split, opp12: r.opp12, ...t, mtmMarks: mk[stressField].mtmMarks || t.mtmMarks };
    }
    return { sym: r.sym, gi: r.gi, entryTs: r.entryTs, qv24: r.qv24, liq: r.liq, reg: r.reg, split: r.split, opp12: r.opp12, ...t };
  });
  const m3P40E2B = hydrateM3(oofP40, 'e2B'), m3P40E2S = hydrateM3(oofP40, 'e2S', 'e2B');
  const m3T10E2B = hydrateM3(oofTop10, 'e2B'), m3T10E2S = hydrateM3(oofTop10, 'e2S', 'e2B');
  const m3SmpE2B = hydrateM3(oofSimple, 'e2B'), m3SmpE2S = hydrateM3(oofSimple, 'e2S', 'e2B');
  const m3P40E1B = hydrateM3(oofP40, 'e1B'), m3P40E1S = hydrateM3(oofP40, 'e1S', 'e1B');
  const m3T10E1B = hydrateM3(oofTop10, 'e1B'), m3T10E1S = hydrateM3(oofTop10, 'e1S', 'e1B');
  const m3SmpE1B = hydrateM3(oofSimple, 'e1B'), m3SmpE1S = hydrateM3(oofSimple, 'e1S', 'e1B');
  const m3AllE2B = oofAll.map((r) => ({ sym: r.sym, gi: r.gi, entryTs: r.entryTs, qv24: r.qv24, liq: r.liq, reg: r.reg, split: r.split, opp12: r.opp12, ...r.e2B }));
  const m3AllE2S = oofAll.map((r) => ({ sym: r.sym, gi: r.gi, entryTs: r.entryTs, qv24: r.qv24, liq: r.liq, reg: r.reg, split: r.split, opp12: r.opp12, ...r.e2S }));

  const mM3E2 = matchPoolExactTsLiqReg(m3T10E2B, poolOiE2B, poolOiE2S, 305);
  const mM3E1 = matchPoolExactTsLiqReg(m3T10E1B, poolOiE1B, poolOiE1S, 306);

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
        summarizeArm('M1_REL_DISLOC_STAB_RECLAIM', m1E1.b, m1E1.s, mM1E1.pickedB, episodes12, vanSigsAll),
        await summarizePrefix('C1_RAW_CONTRARIAN_RANK', 'C1RAW', 'E1', mM1E1.pickedB),
        await summarizePrefix('C1_DISLOC_NO_STAB', 'C1NOS', 'E1', mM1E1.pickedB),
        summarizeArm('C1_EXACT_TS_LIQ_REG_RAND', mM1E1.pickedB, mM1E1.pickedS, null, episodes12, vanSigsAll),
        summarizeArm('M2B_PRICE_OI_ABSORP_BREAK', m2bE1.b, m2bE1.s, mM2bE1.pickedB, episodes12, vanSigsAll),
        summarizeArm('C2B_OI_VERIF_RAND', mM2bE1.pickedB, mM2bE1.pickedS, null, episodes12, vanSigsAll),
        await summarizePrefix('V0_VANILLA_A4_REF', 'V0A4', 'E1', null),
        await summarizePrefix('V0_NATIVE_UNMASK_REF', 'V0NAT', 'E1', null),
      ],
      E2: [
        summarizeArm('M1_REL_DISLOC_STAB_RECLAIM', m1E2.b, m1E2.s, mM1E2.pickedB, episodes12, vanSigsAll),
        await summarizePrefix('C1_RAW_CONTRARIAN_RANK', 'C1RAW', 'E2', mM1E2.pickedB),
        await summarizePrefix('C1_DISLOC_NO_STAB', 'C1NOS', 'E2', mM1E2.pickedB),
        summarizeArm('C1_EXACT_TS_LIQ_REG_RAND', mM1E2.pickedB, mM1E2.pickedS, null, episodes12, vanSigsAll),
        summarizeArm('M2B_PRICE_OI_ABSORP_BREAK', m2bE2.b, m2bE2.s, mM2bE2.pickedB, episodes12, vanSigsAll),
        summarizeArm('C2B_OI_VERIF_RAND', mM2bE2.pickedB, mM2bE2.pickedS, null, episodes12, vanSigsAll),
        await summarizePrefix('V0_VANILLA_A4_REF', 'V0A4', 'E2', null),
        await summarizePrefix('V0_NATIVE_UNMASK_REF', 'V0NAT', 'E2', null),
      ],
    },
    m3: {
      modelDiag: m3Stage2,
      E2: [
        summarizeArm('M3_LOGREG_P_GE_040', m3P40E2B, m3P40E2S, mM3E2.pickedB, epsOof, vanOofSigs),
        summarizeArm('M3_LOGREG_TRAIN_TOP10', m3T10E2B, m3T10E2S, mM3E2.pickedB, epsOof, vanOofSigs),
        summarizeArm('C3_SIMPLE_RULE_BASE', m3SmpE2B, m3SmpE2S, mM3E2.pickedB, epsOof, vanOofSigs),
        summarizeArm('C3_EXACT_TS_LIQ_REG_RAND', mM3E2.pickedB, mM3E2.pickedS, null, epsOof, vanOofSigs),
        summarizeArm('C3_ALL_CANDIDATES', m3AllE2B, m3AllE2S, null, epsOof, vanOofSigs, { skipPortIfNoMarks: true }),
      ],
      E1: [
        summarizeArm('M3_LOGREG_P_GE_040', m3P40E1B, m3P40E1S, mM3E1.pickedB, epsOof, vanOofSigs),
        summarizeArm('M3_LOGREG_TRAIN_TOP10', m3T10E1B, m3T10E1S, mM3E1.pickedB, epsOof, vanOofSigs),
        summarizeArm('C3_SIMPLE_RULE_BASE', m3SmpE1B, m3SmpE1S, mM3E1.pickedB, epsOof, vanOofSigs),
        summarizeArm('C3_EXACT_TS_LIQ_REG_RAND', mM3E1.pickedB, mM3E1.pickedS, null, epsOof, vanOofSigs),
      ],
    },
  };
  await fs.writeFile(path.join(OUT, 'long_r3_18m.json'), JSON.stringify(results18m, null, 2));
  // Free 18M buffers before Stage 3!
  ctrlPoolE1B.length = 0; ctrlPoolE1S.length = 0; ctrlPoolE2B.length = 0; ctrlPoolE2S.length = 0; m3Marked.clear();
  console.log(`Stage 4A 18M written in ${((Date.now() - tStart) / 1000).toFixed(1)}s | ${JSON.stringify(checkRes('4A_DONE'))}`);

  // ================= STAGE 3: M2A Strictly Real SpotCompact + Perp1m Divergence (30d) =================
  await writeStatus({ stage: 'STAGE_3_REAL_SPOT_30D', res: checkRes('S3_START') });
  const d30Perp = path.join(CACHE, 'token_scanner_30d_1m_coins');
  const d30Enr = path.join(CACHE, 'token_scanner_30d_enriched');
  const f30List = (await fs.readdir(d30Perp)).filter((f) => f.endsWith('.json')).sort();
  const s30Syms = f30List.map((f) => f.replace('.json', '')).filter((s) => !isExcludedLongSym(s));
  const btc90 = await readJson(path.join(CACHE, 'token_scanner_90d/klines15m/BTCUSDT.json'));
  const btc90Px = new Map(btc90.map((r) => [+r[0], +r[4]]));

  const audit30d = { coinsScanned: 0, coinsWithRealSpot: 0, spotVerifiedBars: 0, blockedNoRealSpot: 0, fundingConflicts: 0, spot1mMatchedBars: 0, spotCompactOnlyBars: 0 };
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
    const fList = fm.list;

    // Verified real Binance 15m spot flow via spotCompact: [ts,o,h,l,c,vol,qv,takerBuyBase]
    const spotMap = new Map();
    if (Array.isArray(en?.spotCompact) && en.spotCompact.length > 0) {
      audit30d.coinsWithRealSpot++;
      for (const r of en.spotCompact) {
        const ts = +r[0], v = +r[5] || 0, tb = +r[7] || 0;
        if (!(ts > 0 && v > 0 && ts < CUTOFF_MS)) continue;
        spotMap.set(ts, { v, tb });
      }
    }
    // Check spot1m overlap transparency count only (never proxy!)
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

      // Sample spot-verified random pool (every 15m bar at 1.5% rate -> dense coverage, bounded RAM!)
      if (rng30() < 0.015) {
        const e1B = simulateLongContiguous1m(execTs, m1Get, fList, { ...E1, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true });
        const e1S = simulateLongContiguous1m(execTs, m1Get, fList, { ...E1, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
        const e2B = simulateLongContiguous1m(execTs, m1Get, fList, { ...E2, rtFeePct: 0.40, slOvershootFrac: 0.02, buildMarks: true });
        const e2S = simulateLongContiguous1m(execTs, m1Get, fList, { ...E2, rtFeePct: 0.80, slOvershootFrac: 0.04, buildMarks: false });
        if (e1B.status === 'EXECUTED' && e2B.status === 'EXECUTED') {
          e1S.mtmMarks = e1B.mtmMarks;
          e2S.mtmMarks = e2B.mtmMarks;
          pool30E1B.push({ ...meta, ...e1B }); pool30E1S.push({ ...meta, ...e1S });
          pool30E2B.push({ ...meta, ...e2B }); pool30E2S.push({ ...meta, ...e2S });
        }
      }

      const pImb = b.v > 0 ? ((2 * b.tb - b.v) / b.v) * 100 : null;
      const sImb = sp.v > 0 ? ((2 * sp.tb - sp.v) / sp.v) * 100 : null;
      if (pImb == null || sImb == null) continue;
      // 4-bar sums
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
    if ((ci + 1) % 80 === 0) checkRes(`S3_c${ci + 1}`);
  }
  const mM2aE1 = matchPoolExactTsLiqReg(m2aE1B, pool30E1B, pool30E1S, 307);
  const mM2aE2 = matchPoolExactTsLiqReg(m2aE2B, pool30E2B, pool30E2S, 308);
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
      summarizeArm('C2A_SPOT_VERIF_RAND', mM2aE1.pickedB, mM2aE1.pickedS, null, eps30, van30Sigs),
    ],
    E2: [
      summarizeArm('M2A_REAL_SPOT_PERP_ACCUM', m2aE2B, m2aE2S, mM2aE2.pickedB, eps30, van30Sigs),
      summarizeArm('C2A_SPOT_VERIF_RAND', mM2aE2.pickedB, mM2aE2.pickedS, null, eps30, van30Sigs),
    ],
  };
  await fs.writeFile(path.join(OUT, 'long_r3_30d_spot.json'), JSON.stringify(results30d, null, 2));

  // Append trial registry rows cleanly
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

  // Remove temporary checkpoints cleanly after final JSONs written
  await fs.rm(CKPT, { recursive: true, force: true });
  const totalSec = Number(((Date.now() - tStart) / 1000).toFixed(1));
  await writeStatus({ stage: 'DONE', elapsedSec: totalSec, res: checkRes('DONE') });
  console.log(`\nALL LONG LAB R3 STAGES COMPLETE in ${totalSec}s! rss=${checkRes('FINAL').rssMb}MB`);
}

main().catch(async (err) => {
  console.error('FATAL:', err);
  try { await writeStatus({ stage: 'FAILED', error: err.message }); } catch {}
  process.exit(1);
});
