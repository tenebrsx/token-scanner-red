/**
 * sl4_run.mjs — Short Lab R4 Memory-Safe 4-Stage Runner (nice -n 15, <= 1GB Heap)
 *
 * Strictly additive under research/vanilla_timing_lab/short_lab_r4/.
 * Zero edits outside R4, zero network, zero post-2026-12-29T12:28:00Z pilot outcomes.
 */
import fs from 'node:fs/promises';
import { statfsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import {
  CUTOFF_MS, M1, M15, HOUR, DAY, CUMULATIVE_TRIALS,
  r2, r3, pct, mean, median,
  isExcludedShortSym, classifySplitR2, ymOf, closedPriorHourTs,
  makeRng, detHashInt, computeRollingBeta,
  parseFunding, lastFundingAsOf, simulateShortContiguous1m, simulateShortPortfolio,
  removeTop5Pct, concentrationStats, pairedDateBlockAlpha, buildMonthRegimeMap,
  liqTierR4, btcRegR4, fitL2LogReg, predictL2LogReg, calibrationStats,
  dayBlockTrialAdjustedCi, episodeCaptureStats,
} from './sl4_harness.mjs';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_DIR = path.join(path.dirname(new URL(import.meta.url).pathname), 'results');
const D0 = Date.UTC(2025, 6, 1);
const D1 = Date.UTC(2026, 11, 25, 23, 45);
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025', 'chunks_1m', 'gz'],
  ['token_scanner_2026_h1', 'metrics_h1', 'chunks_1m', 'gz'],
  ['token_scanner_90d_oos', 'metrics90d', 'chunks_1m', 'json'],
  ['token_scanner_90d', 'metrics90d', 'chunks_v2', 'json'],
];
const E2 = { maxHoldMin: 1440, slFrac: 0.08, tpFrac: 0.16 };
const E3 = { maxHoldMin: 2880, slFrac: 0.15, tpFrac: null };

function checkRes(tag) {
  const rssMb = Math.round(process.memoryUsage().rss / 1048576);
  const st = statfsSync('/');
  const freeGiB = Number(((st.bavail * st.bsize) / (1024 ** 3)).toFixed(2));
  if (rssMb > 900) throw new Error(`SAFETY_ABORT_RSS(${tag}): ${rssMb}MB`);
  if (freeGiB < 5.0) throw new Error(`SAFETY_ABORT_DISK(${tag}): ${freeGiB}GiB`);
  return { rssMb, freeGiB };
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
function dedupeSort15m(arr) {
  const mp = new Map();
  for (const r of arr) {
    const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && o > 0 && c > 0 && ts < CUTOFF_MS)) continue;
    mp.set(ts, [ts, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function fastCandleCvd12(kl, k) {
  const st = Math.max(0, k - 11);
  let bv = 0, sv = 0;
  for (let i = st; i <= k; i++) {
    const c = kl[i], rng = Math.max(c[2] - c[3], 1e-9), bs = Math.min(1, Math.max(0, (c[4] - c[3]) / rng));
    const v = c[5] || 0; bv += v * bs; sv += v * (1 - bs);
  }
  return (bv + sv) > 0 ? ((bv - sv) / (bv + sv)) * 100 : 0;
}
function fastVwap48(kl, k) {
  const st = Math.max(0, k - 47);
  let minI = st, maxI = st, minL = Infinity, maxH = -Infinity;
  for (let i = st; i <= k; i++) { if (kl[i][3] < minL) { minL = kl[i][3]; minI = i; } if (kl[i][2] > maxH) { maxH = kl[i][2]; maxI = i; } }
  const cl = kl[k][4];
  let aI = cl >= (minL + maxH) / 2 ? minI : maxI;
  if (k + 1 - aI < 6) aI = Math.max(st, k + 1 - 12);
  let cpv = 0, cv = 0;
  for (let i = aI; i <= k; i++) { const tp = (kl[i][2] + kl[i][3] + kl[i][4]) / 3, v = Math.max(kl[i][5] || 0, 1e-9); cpv += tp * v; cv += v; }
  return cv > 0 ? cpv / cv : cl;
}

// Match arm trades 1-to-1 against pool by EXACT (gi, liqTier, btcReg) -> fallback same-hour same (liq, reg) + 200-draw MC null!
function matchPoolLiqReg(armTrades, poolBase, poolStress, seed) {
  const byKey = new Map();
  const byLiqReg = new Map();
  poolBase.forEach((t, ix) => {
    const k = `${t.gi}|${t.liq}|${t.reg}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(ix);
    const bk = `${Math.floor(t.gi / 4)}|${t.liq}|${t.reg}`;
    if (!byLiqReg.has(bk)) byLiqReg.set(bk, []);
    byLiqReg.get(bk).push(ix);
  });
  const byGi = new Map();
  poolBase.forEach((t, ix) => {
    const k = `${Math.floor(t.gi / 4)}`;
    if (!byGi.has(k)) byGi.set(k, []);
    byGi.get(k).push(ix);
  });
  const rng = makeRng(seed);
  const pickedB = [], pickedS = [], mcIdxs = [];
  let exactHits = 0, hourHits = 0;
  for (const tr of armTrades) {
    let cs = (byKey.get(`${tr.gi}|${tr.liq}|${tr.reg}`) || []).filter((ix) => poolBase[ix].sym !== tr.sym);
    if (cs.length) exactHits++;
    else {
      cs = (byLiqReg.get(`${Math.floor(tr.gi / 4)}|${tr.liq}|${tr.reg}`) || []).filter((ix) => poolBase[ix].sym !== tr.sym);
      if (cs.length) hourHits++;
      else cs = (byGi.get(`${Math.floor(tr.gi / 4)}`) || []).filter((ix) => poolBase[ix].sym !== tr.sym);
    }
    if (!cs.length) continue;
    const pickIx = cs[Math.floor(rng() * cs.length)];
    pickedB.push(poolBase[pickIx]);
    pickedS.push(poolStress[pickIx]);
    mcIdxs.push(cs);
  }
  const aExec = armTrades.filter((t) => t.status === 'EXECUTED');
  const aMean = mean(aExec.map((t) => t.netPct));
  const mcMeans = [];
  const rngMc = makeRng(seed + 113);
  for (let d = 0; d < 200; d++) {
    let s = 0, c = 0;
    for (const cs of mcIdxs) { const t = poolBase[cs[Math.floor(rngMc() * cs.length)]]; if (t?.status === 'EXECUTED') { s += t.netPct; c++; } }
    if (c > 0) mcMeans.push(s / c);
  }
  return {
    pickedB, pickedS,
    exactMatchPct: pct(exactHits, armTrades.length),
    sameHourLiqRegPct: pct(exactHits + hourHits, armTrades.length),
    mc: {
      draws: mcMeans.length, armMeanPct: r3(aMean), mcMeanPct: r3(mean(mcMeans)),
      mcP95Pct: mcMeans.length ? r3([...mcMeans].sort((a, b) => a - b)[Math.floor(mcMeans.length * 0.95)]) : null,
      pBeatsMcPct: mcMeans.length ? pct(mcMeans.filter((m) => aMean > m).length, mcMeans.length) : null,
    },
  };
}

function summarize(armId, rawBase, rawStress, ctrlBase, episodes, vanillaSigs, monthRegimes, { freeMarks = true } = {}) {
  const execB = rawBase.filter((t) => t.status === 'EXECUTED');
  const execS = rawStress.filter((t) => t.status === 'EXECUTED');
  const portB = simulateShortPortfolio(execB, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15.0 });
  const portS = simulateShortPortfolio(execS, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15.0 });
  const pnlByCoin = new Map();
  for (const t of portB.taken) pnlByCoin.set(t.trade.sym, (pnlByCoin.get(t.trade.sym) || 0) + t.pnl);
  const top10 = new Set([...pnlByCoin.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s]) => s));
  const portEx10 = simulateShortPortfolio(execB.filter((t) => !top10.has(t.sym)), { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15.0 });
  const wP = execB.filter((x) => x.netPct > 0).reduce((s, x) => s + x.netPct, 0);
  const lP = Math.abs(execB.filter((x) => x.netPct <= 0).reduce((s, x) => s + x.netPct, 0));
  const wS = execS.filter((x) => x.netPct > 0).reduce((s, x) => s + x.netPct, 0);
  const lS = Math.abs(execS.filter((x) => x.netPct <= 0).reduce((s, x) => s + x.netPct, 0));
  const bySplit = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const sb = execB.filter((t) => t.split === sp);
    bySplit[sp] = { n: sb.length, wrPct: pct(sb.filter((x) => x.netPct > 0).length, sb.length), avgBasePct: r3(mean(sb.map((x) => x.netPct))) };
  }
  const byM = {};
  for (const ym of Object.keys(monthRegimes).sort()) {
    if (ym < '2025-07' || ym > '2026-12') continue;
    const sb = execB.filter((t) => ymOf(t.entryTs) === ym);
    if (sb.length) byM[ym] = { reg: monthRegimes[ym].regime, n: sb.length, avgPct: r3(mean(sb.map((x) => x.netPct))) };
  }
  const posM = Object.values(byM).filter((m) => m.avgPct > 0).length;
  const actM = Object.values(byM).length;
  const res = {
    armId,
    standalone: {
      emitted: rawBase.length,
      executed: execB.length,
      censored: rawBase.length - execB.length,
      unverifiedFunding: execB.filter((t) => !t.fundingVerified).length,
      wrPct: pct(execB.filter((x) => x.netPct > 0).length, execB.length),
      priceAvgPct: r3(mean(execB.map((x) => x.priceRetPct))),
      fundingAvgPct: r3(mean(execB.map((x) => x.fundingPct))),
      netAvgPct: r3(mean(execB.map((x) => x.netPct))),
      pctPF: lP > 0 ? r2(wP / lP) : (wP > 0 ? 99 : null),
      stress2xAvgPct: r3(mean(execS.map((x) => x.netPct))),
      stress2xPF: lS > 0 ? r2(wS / lS) : (wS > 0 ? 99 : null),
      ci: dayBlockTrialAdjustedCi(execB, { nTrials: CUMULATIVE_TRIALS, nBoot: 500 }),
      top5Removed: removeTop5Pct(execB),
      concentration: concentrationStats(execB),
    },
    portfolio: {
      executedBeforeKill: portB.portfolioExecuted,
      skippedKill: portB.skippedKill,
      finalEq: portB.finalEq,
      ddMtmPct: portB.ddMtmPct,
      kill15: portB.kill15,
      dollarPF: portB.dollarPF,
      ex10FinalEq: portEx10.finalEq,
      stress2xFinalEq: portS.finalEq,
      stress2xKill15: portS.kill15,
    },
    alphaVsCtrl: ctrlBase ? pairedDateBlockAlpha(rawBase, ctrlBase, { nBoot: 500, seed: 20261229 }) : null,
    episodes: episodes ? episodeCaptureStats(episodes, execB, vanillaSigs) : null,
    bySplit,
    posMonths: `${posM}/${actM}`,
  };
  if (freeMarks) { for (const t of rawBase) delete t.mtmMarks; for (const t of rawStress) delete t.mtmMarks; }
  return res;
}

async function runStage1And2() {
  const t0 = Date.now();
  const symSet = new Set();
  const chunkIndex = new Map();
  for (const [v, , chDir, kind] of VAULTS) {
    for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
      if (!f.endsWith('.json')) continue;
      const s = f.replace('.json', ''); if (!isExcludedShortSym(s)) symSet.add(s);
    }
    for (const sub of (await fs.readdir(path.join(CACHE, v, chDir))).sort()) {
      for (const f of await fs.readdir(path.join(CACHE, v, chDir, sub))) {
        const s = f.replace(/\.json(\.gz)?$/, ''); if (isExcludedShortSym(s)) continue;
        if (!chunkIndex.has(s)) chunkIndex.set(s, []);
        chunkIndex.get(s).push({ fp: path.join(CACHE, v, chDir, sub, f), isGz: kind === 'gz' || f.endsWith('.gz') });
      }
    }
  }
  const syms = [...symSet].sort();
  const nSyms = syms.length;
  const btcRaw = [];
  for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m/BTCUSDT.json')); if (Array.isArray(k)) btcRaw.push(...k); }
  const btc15 = dedupeSort15m(btcRaw);
  const btcPx15 = new Map(btc15.map((r) => [r[0], r[4]]));
  const monthRegimes = buildMonthRegimeMap(btc15);

  const hGrid0 = Math.floor(D0 / HOUR) * HOUR - 80 * HOUR;
  const hGridLen = Math.ceil((D1 - hGrid0) / HOUR) + 4;
  const btcRet1h = new Float64Array(hGridLen).fill(NaN);
  for (let i = 0; i < hGridLen; i++) { const t = hGrid0 + i * HOUR, p1 = btcPx15.get(t), p0 = btcPx15.get(t - HOUR); if (p1 > 0 && p0 > 0) btcRet1h[i] = (p1 - p0) / p0; }

  const tGridLen = Math.floor((D1 - D0) / M15) + 1;
  const ELIG = new Uint8Array(tGridLen * nSyms);
  const res72Mat = new Float32Array(tGridLen * nSyms).fill(NaN);
  const raw72Mat = new Float32Array(tGridLen * nSyms).fill(NaN);
  const qv24Mat = new Float32Array(tGridLen * nSyms).fill(0);
  const btc4Arr = new Float32Array(tGridLen).fill(NaN);
  const coinRet1hBuf = new Float64Array(hGridLen);

  for (let si = 0; si < nSyms; si++) {
    const sym = syms[si];
    const kArr = [];
    for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)); if (Array.isArray(k)) kArr.push(...k); }
    if (kArr.length < 1500) continue;
    const kl = dedupeSort15m(kArr);
    const pxMap = new Map(kl.map((r) => [r[0], r[4]]));
    coinRet1hBuf.fill(NaN);
    for (let i = 0; i < hGridLen; i++) { const t = hGrid0 + i * HOUR, p1 = pxMap.get(t), p0 = pxMap.get(t - HOUR); if (p1 > 0 && p0 > 0) coinRet1hBuf[i] = (p1 - p0) / p0; }
    const betaByH = new Float32Array(hGridLen).fill(NaN);
    for (let i = 48; i < hGridLen; i++) { const b = computeRollingBeta(coinRet1hBuf, btcRet1h, i, 72, 48); if (b !== null) betaByH[i] = b; }
    const qvP = new Float64Array(kl.length + 1);
    for (let i = 0; i < kl.length; i++) qvP[i + 1] = qvP[i] + kl[i][6];
    for (let i = 288; i < kl.length; i++) {
      const ts = kl[i][0]; if (ts < D0 || ts > D1) continue;
      if (kl[i - 288][0] !== ts - 72 * HOUR || kl[i - 96][0] !== ts - 24 * HOUR || kl[i - 16][0] !== ts - 4 * HOUR) continue;
      const qv24 = qvP[i + 1] - qvP[i + 1 - 96]; if (qv24 < 15e6) continue;
      const gi = Math.floor((ts - D0) / M15);
      const hi = Math.floor((Math.floor(ts / HOUR) * HOUR - hGrid0) / HOUR);
      const beta = hi >= 0 && hi < hGridLen ? betaByH[hi] : NaN; if (!Number.isFinite(beta)) continue;
      const b72 = btcPx15.get(ts - 72 * HOUR), b4 = btcPx15.get(ts - 4 * HOUR);
      if (!(b72 > 0 && b4 > 0)) continue;
      const raw72 = ((kl[i - 16][4] - kl[i - 288][4]) / kl[i - 288][4]) * 100;
      const btc72 = ((b4 - b72) / b72) * 100;
      const off = gi * nSyms + si;
      ELIG[off] = 1; qv24Mat[off] = qv24; raw72Mat[off] = raw72; res72Mat[off] = raw72 - beta * btc72;
    }
  }

  // Per-bar 80th percentile thresholds + deterministic random pool plan (every 4th bar = 1h or on all bars where M1/M2B/M3 active!)
  const q80Res = new Float32Array(tGridLen).fill(NaN);
  const q80Raw = new Float32Array(tGridLen).fill(NaN);
  const poolPlan = new Map(); // si -> Set(gi)
  const addPlan = (si, gi) => { let s = poolPlan.get(si); if (!s) { s = new Set(); poolPlan.set(si, s); } s.add(gi); };
  const tmpRes = [], tmpRaw = [];
  for (let gi = 0; gi < tGridLen; gi++) {
    const ts = D0 + gi * M15;
    const bn = btcPx15.get(ts), b4 = btcPx15.get(ts - 4 * HOUR);
    btc4Arr[gi] = bn > 0 && b4 > 0 ? ((bn - b4) / b4) * 100 : NaN;
    const base = gi * nSyms;
    tmpRes.length = 0; tmpRaw.length = 0;
    const elig50 = [], elig15 = [];
    for (let si = 0; si < nSyms; si++) {
      const off = base + si; if (!ELIG[off]) continue;
      tmpRes.push(res72Mat[off]); tmpRaw.push(raw72Mat[off]);
      if (qv24Mat[off] >= 50e6) elig50.push(si); else elig15.push(si);
    }
    if (tmpRes.length < 20) continue;
    tmpRes.sort((a, b) => a - b); tmpRaw.sort((a, b) => a - b);
    q80Res[gi] = tmpRes[Math.floor((tmpRes.length - 1) * 0.80)];
    q80Raw[gi] = tmpRaw[Math.floor((tmpRaw.length - 1) * 0.80)];
    // Sample 2 liquid-tier + 2 mid-tier random eligible coins per hour (gi % 4 === 0) to bound RAM!
    if (gi % 4 === 0) {
      const s50 = elig50.map((si) => ({ si, h: detHashInt(gi, si) })).sort((a, b) => a.h - b.h);
      const s15 = elig15.map((si) => ({ si, h: detHashInt(gi * 3 + 7, si) })).sort((a, b) => a.h - b.h);
      for (let j = 0; j < Math.min(2, s50.length); j++) addPlan(s50[j].si, gi);
      for (let j = 0; j < Math.min(2, s15.length); j++) addPlan(s15[j].si, gi);
    }
  }
  console.log(`Stage 1 done (${((Date.now() - t0) / 1000).toFixed(1)}s) rss=${checkRes('S1').rssMb}MB`);

  // Stage 2: Single-coin streaming pass over 18M (M1, M2B, C4 Vanilla, M3 dislocation dataset, clean -5% eps)
  const M1_SPAN = Math.floor((D1 + 3 * DAY - (D0 - DAY)) / M1) + 1;
  const M1_ORIGIN = D0 - DAY;
  const m1Buf = new Float64Array(M1_SPAN * 4);
  const m1Valid = new Uint8Array(M1_SPAN);
  const m1View = {
    get(ts) {
      const i = (ts - M1_ORIGIN) / M1;
      if (i < 0 || i >= M1_SPAN || (i | 0) !== i || !m1Valid[i]) return undefined;
      const o = i * 4; return [m1Buf[o], m1Buf[o + 1], m1Buf[o + 2], m1Buf[o + 3]];
    },
  };

  const armsE2B = { M1: [], C1_RAW: [], C1_NOCONF: [], M2B: [], C4_VAN: [], C3_SIMPLE: [] };
  const armsE2S = { M1: [], C1_RAW: [], C1_NOCONF: [], M2B: [], C4_VAN: [], C3_SIMPLE: [] };
  const armsE3B = { M1: [], C1_RAW: [], C1_NOCONF: [], M2B: [], C4_VAN: [], C3_SIMPLE: [] };
  const armsE3S = { M1: [], C1_RAW: [], C1_NOCONF: [], M2B: [], C4_VAN: [], C3_SIMPLE: [] };
  const poolE2B = [], poolE2S = [], poolE3B = [], poolE3S = [];
  const mlRows = []; // compact records for Stage 4 walk-forward!
  const episodesDn5 = [];
  const missingCounts = { m2bBlockedNoOi: 0, m3BlockedNoOi: 0, m3BlockedNoFund: 0, m3BlockedNoImb: 0 };

  for (let si = 0; si < nSyms; si++) {
    const sym = syms[si];
    const kArr = [], oi = {};
    for (const [v, ms] of VAULTS) {
      const [k, m] = await Promise.all([
        readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)),
        readJson(path.join(CACHE, v, ms, `${sym}.json`)),
      ]);
      if (Array.isArray(k)) kArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h);
    }
    if (kArr.length < 1500) continue;
    const kl = dedupeSort15m(kArr);
    const idx15 = new Map(kl.map((r, i) => [r[0], i]));
    const fl = parseFunding(await readJson(path.join(FDIR, `${sym}.json`)));
    m1Valid.fill(0);
    const tbArr = new Float64Array(kl.length), vArr = new Float64Array(kl.length);
    for (const { fp, isGz } of (chunkIndex.get(sym) || [])) {
      const arr = isGz ? await readGzJson(fp) : await readJson(fp);
      if (!Array.isArray(arr)) continue;
      for (const r of arr) {
        const ts = +r[0]; if (!(ts > 0 && +r[4] > 0 && ts < CUTOFF_MS)) continue;
        const mi = (ts - M1_ORIGIN) / M1;
        if (mi < 0 || mi >= M1_SPAN || (mi | 0) !== mi || m1Valid[mi]) continue;
        m1Valid[mi] = 1; const off = mi * 4;
        m1Buf[off] = +r[1]; m1Buf[off + 1] = +r[2]; m1Buf[off + 2] = +r[3]; m1Buf[off + 3] = +r[4];
        const ix = idx15.get(Math.floor(ts / M15) * M15);
        if (ix !== undefined) { tbArr[ix] += (+r[6] || 0); vArr[ix] += (+r[5] || 0); }
      }
    }

    const ema16 = new Float64Array(kl.length);
    for (let i = 0; i < kl.length; i++) ema16[i] = i === 0 ? kl[i][4] : (2 / 17) * kl[i][4] + (15 / 17) * ema16[i - 1];

    // Measurement-only clean -5% downside episodes (6h CD, qv24 >= $15M)
    let lastEp = -Infinity;
    for (let k = 288; k < kl.length - 16; k++) {
      const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
      const gi = Math.floor((ts - D0) / M15); if (!ELIG[gi * nSyms + si]) continue;
      if (kl[k + 16][0] - ts !== 16 * M15) continue;
      const p0 = kl[k][4]; let maxU = 0, hit = false;
      for (let j = k + 1; j <= k + 16; j++) {
        const up = ((kl[j][2] - p0) / p0) * 100, dn = ((kl[j][3] - p0) / p0) * 100;
        if (up > maxU) maxU = up;
        if (dn <= -5.0 && maxU < 3.0) { hit = true; break; }
      }
      if (hit && ts - lastEp >= 6 * HOUR) { lastEp = ts; episodesDn5.push({ sym, onsetTs: ts + M15 }); }
    }

    const lastEmit = new Map();
    const pSet = poolPlan.get(si);
    let m2bWatchUntil = -1;
    let lastMlTs = -Infinity;

    const pushArm = (key, barCloseTs, cdMs, split, meta) => {
      if (cdMs > 0 && barCloseTs - (lastEmit.get(key) ?? -Infinity) < cdMs) return;
      if (cdMs > 0) lastEmit.set(key, barCloseTs);
      armsE2B[key].push({ sym, split, ...meta, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E2, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true }) });
      armsE2S[key].push({ sym, split, ...meta, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E2, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true }) });
      armsE3B[key].push({ sym, split, ...meta, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E3, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true }) });
      armsE3S[key].push({ sym, split, ...meta, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E3, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true }) });
    };

    for (let k = 288; k < kl.length - 4; k++) {
      const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
      const gi = Math.floor((ts - D0) / M15);
      const off = gi * nSyms + si; if (!ELIG[off]) continue;
      if (!Number.isFinite(q80Res[gi])) continue;
      const barCloseTs = ts + M15; if (barCloseTs >= CUTOFF_MS) break;
      const split = classifySplitR2(barCloseTs); if (split === 'PURGE') continue;
      const [, op, hi, lo, cl] = kl[k];
      const clv = (hi - lo) > 1e-12 ? (cl - lo) / (hi - lo) : 0.5;
      const ret4h = ((cl - kl[k - 16][4]) / kl[k - 16][4]) * 100;
      const chg24 = ((cl - kl[k - 96][4]) / kl[k - 96][4]) * 100;
      const res72 = res72Mat[off], raw72 = raw72Mat[off];
      const liq = liqTierR4(qv24Mat[off]), reg = btcRegR4(btc4Arr[gi]);
      const meta = { gi, liq, reg };

      // Random pool (matched by exact gi/liq/reg; keep E2 marks only to stay compact!)
      if (pSet?.has(gi)) {
        const b2 = simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E2, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true });
        const s2 = simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E2, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true });
        poolE2B.push({ sym, split, ...meta, ...b2 });
        poolE2S.push({ sym, split, ...meta, ...s2 });
        const b3 = simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E3, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true });
        const s3 = simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E3, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true });
        poolE3B.push({ sym, split, ...meta, ...b3 });
        poolE3S.push({ sym, split, ...meta, ...s3 });
      }

      const perpImb = vArr[k] > 0 ? ((2 * tbArr[k] - vArr[k]) / vArr[k]) * 100 : null;
      const fInfo = lastFundingAsOf(fl, ts);
      const fr = fInfo.found ? fInfo.rate : null;
      const mTs = closedPriorHourTs(ts);
      const oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
      const oiChg4 = Number.isFinite(oi0) && oi0 > 0 && Number.isFinite(oi4) && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : null;

      let p8H = -Infinity, p4H = -Infinity, p4L = Infinity, p96H = -Infinity;
      for (let j = k - 8; j < k; j++) if (kl[j][2] > p8H) p8H = kl[j][2];
      for (let j = k - 4; j < k; j++) { if (kl[j][2] > p4H) p4H = kl[j][2]; if (kl[j][3] < p4L) p4L = kl[j][3]; }
      for (let j = k - 96; j < k; j++) if (kl[j][2] > p96H) p96H = kl[j][2];

      const failedRetest = ret4h <= 0 && hi > Math.max(p8H, ema16[k]) && cl < ema16[k] && cl < p4H && cl < op && clv <= 0.35;

      // M1: Relative reversal after 72h outperformance + NO active pump + failed continuation/retest
      if (res72 >= q80Res[gi] && ret4h <= 0 && fr !== null && fr >= -0.0002) {
        if (perpImb !== null && perpImb <= -10) pushArm('C1_NOCONF', barCloseTs, 6 * HOUR, split, meta);
        if (failedRetest && perpImb !== null && perpImb <= -10) pushArm('M1', barCloseTs, 6 * HOUR, split, meta);
      }
      if (raw72 >= q80Raw[gi] && ret4h <= 0 && fr !== null && fr >= -0.0002 && failedRetest && perpImb !== null && perpImb <= -10) {
        pushArm('C1_RAW', barCloseTs, 6 * HOUR, split, meta);
      }

      // M2B: Real price-vs-OI absorption/exhaustion (STRICT verified oi1h — missing => BLOCKED_NO_OI!)
      if (hi >= p96H * 0.995 && ret4h >= 3.0) {
        if (oiChg4 === null) missingCounts.m2bBlockedNoOi++;
        else if (oiChg4 <= -1.0) m2bWatchUntil = k + 8;
      }
      if (k <= m2bWatchUntil && cl < p4L && cl < ema16[k] && cl < op && clv <= 0.35 && perpImb !== null && perpImb <= -10 && fr !== null && fr >= -0.0002) {
        if (oiChg4 === null) missingCounts.m2bBlockedNoOi++;
        else { m2bWatchUntil = -1; pushArm('M2B', barCloseTs, 6 * HOUR, split, meta); }
      }

      // M3: Post-dislocation ML candidate (max 1/coin/12h; strictly verified OI/fund/imb!)
      if ((chg24 >= 5.0 || res72 >= 8.0) && barCloseTs - lastMlTs >= 12 * HOUR) {
        if (oiChg4 === null) missingCounts.m3BlockedNoOi++;
        else if (fr === null) missingCounts.m3BlockedNoFund++;
        else if (perpImb === null) missingCounts.m3BlockedNoImb++;
        else {
          let tb4 = 0, v4 = 0, c4 = 0;
          for (let j = k - 4; j < k; j++) if (vArr[j] > 0) { tb4 += tbArr[j]; v4 += vArr[j]; c4++; }
          if (c4 >= 3 && v4 > 0) {
            const perpShift4 = perpImb - ((2 * tb4 - v4) / v4) * 100;
            const upperWick = (hi - Math.max(op, cl)) / Math.max(hi - lo, 1e-12);
            const distEma16 = ((cl - ema16[k]) / ema16[k]) * 100;
            const b2 = simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E2, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true });
            const s2 = simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E2, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true });
            if (b2.status === 'EXECUTED' && s2.status === 'EXECUTED') {
              lastMlTs = barCloseTs;
              mlRows.push({
                sym, entryTs: barCloseTs, gi, liq, reg,
                x: [res72, ret4h, perpImb, perpShift4, distEma16, upperWick, oiChg4, fr * 10000],
                y: b2.netPct > 0 ? 1 : 0,
                bNet: b2.netPct, sNet: s2.netPct, bPx: b2.priceRetPct, bFund: b2.fundingPct,
                isRedSell: cl < op && perpImb <= -10,
                mtmMarks: b2.mtmMarks, markStepMs: b2.markStepMs, exitTs: b2.exitTs,
              });
            }
          }
        }
      }

      // C4: Frozen Vanilla SS proxy (for lead-time / recall baseline)
      if (Math.abs(chg24) >= 8 && (fr ?? 0) > -0.002 && gi % 2 === 0) {
        const vw = fastVwap48(kl, k);
        if (vw > 0 && cl < vw) {
          const cvdP = fastCandleCvd12(kl, k);
          if (cvdP <= -6) {
            const sLen = Math.min(60, k + 1), st = k - sLen + 1;
            const s48 = new Array(sLen);
            for (let j = 0; j < sLen; j++) { const c = kl[st + j]; s48[j] = { time: c[0], open: c[1], high: c[2], low: c[3], close: c[4], volume: c[5] || 0 }; }
            const b24 = btcPx15.get(ts - DAY), bn = btcPx15.get(ts);
            const ev = evaluateToken({
              symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24Mat[off],
              candles: s48, fundingRate: fr ?? 0, oiChangePct: oiChg4 ?? 0, topTraderLongShortRatio: 1, retailLongRatioPct: 50,
              spotCvdSlope: cvdP, perpCvdSlope: perpImb ?? 0, hasOnChainData: false,
              btcRelativeStrengthPct: bn > 0 && b24 > 0 ? chg24 - ((bn - b24) / b24) * 100 : 0, evaluatedAtMs: barCloseTs,
            });
            if (ev.state.code === 'STRONG_SHORT') pushArm('C4_VAN', barCloseTs, 6 * HOUR, split, meta);
          }
        }
      }
    }
    if ((si + 1) % 60 === 0 || si === nSyms - 1) {
      const r = checkRes(`S2_${si + 1}`);
      console.log(`  Stage 2: ${si + 1}/${nSyms} (${((Date.now() - t0) / 1000).toFixed(1)}s) ml=${mlRows.length} M1=${armsE2B.M1.length} M2B=${armsE2B.M2B.length} rss=${r.rssMb}MB`);
    }
  }

  // Match pool controls (exact gi/liq/reg -> fallback same-hour liq/reg)
  const c1M1E2 = matchPoolLiqReg(armsE2B.M1, poolE2B, poolE2S, 2026122901);
  const c1M1E3 = matchPoolLiqReg(armsE3B.M1, poolE3B, poolE3S, 2026122901);
  const c2bE2 = matchPoolLiqReg(armsE2B.M2B, poolE2B, poolE2S, 2026122902);
  const c2bE3 = matchPoolLiqReg(armsE3B.M2B, poolE3B, poolE3S, 2026122902);
  const vanSigs = armsE2B.C4_VAN.filter((t) => t.status === 'EXECUTED');

  const stage2Out = {
    missingCounts,
    cleanDn5Episodes18m: episodesDn5.length,
    mcNulls: { m1E2: c1M1E2.mc, m1E3: c1M1E3.mc, m2bE2: c2bE2.mc, m2bE3: c2bE3.mc },
    matchQuality: { m1ExactPct: c1M1E2.exactMatchPct, m1SameHrLiqRegPct: c1M1E2.sameHourLiqRegPct, m2bExactPct: c2bE2.exactMatchPct, m2bSameHrLiqRegPct: c2bE2.sameHourLiqRegPct },
    E2: [
      summarize('M1_REL_REVERSAL_72H', armsE2B.M1, armsE2S.M1, c1M1E2.pickedB, episodesDn5, vanSigs, monthRegimes),
      summarize('C1_RAW_CONTRARIAN_RANK', armsE2B.C1_RAW, armsE2S.C1_RAW, c1M1E2.pickedB, episodesDn5, vanSigs, monthRegimes),
      summarize('C1_REVERSAL_NO_CONFIRM', armsE2B.C1_NOCONF, armsE2S.C1_NOCONF, c1M1E2.pickedB, episodesDn5, vanSigs, monthRegimes),
      summarize('C1_MATCHED_LIQ_REG_RAND', c1M1E2.pickedB, c1M1E2.pickedS, null, episodesDn5, vanSigs, monthRegimes, { freeMarks: false }),
      summarize('M2B_OI_ABSORP_EXHAUST', armsE2B.M2B, armsE2S.M2B, c2bE2.pickedB, episodesDn5, vanSigs, monthRegimes),
      summarize('C2B_OI_AVAIL_RAND', c2bE2.pickedB, c2bE2.pickedS, null, episodesDn5, vanSigs, monthRegimes, { freeMarks: false }),
      summarize('C4_VANILLA_SS_PROXY', armsE2B.C4_VAN, armsE2S.C4_VAN, null, episodesDn5, vanSigs, monthRegimes),
    ],
    E3: [
      summarize('M1_REL_REVERSAL_72H', armsE3B.M1, armsE3S.M1, c1M1E3.pickedB, episodesDn5, vanSigs, monthRegimes),
      summarize('C1_RAW_CONTRARIAN_RANK', armsE3B.C1_RAW, armsE3S.C1_RAW, c1M1E3.pickedB, episodesDn5, vanSigs, monthRegimes),
      summarize('C1_REVERSAL_NO_CONFIRM', armsE3B.C1_NOCONF, armsE3S.C1_NOCONF, c1M1E3.pickedB, episodesDn5, vanSigs, monthRegimes),
      summarize('M2B_OI_ABSORP_EXHAUST', armsE3B.M2B, armsE3S.M2B, c2bE3.pickedB, episodesDn5, vanSigs, monthRegimes),
      summarize('C4_VANILLA_SS_PROXY', armsE3B.C4_VAN, armsE3S.C4_VAN, null, episodesDn5, vanSigs, monthRegimes),
    ],
  };
  await fs.writeFile(path.join(OUT_DIR, 'sl4_stage2_18m.json'), JSON.stringify(stage2Out, null, 2));
  console.log(`Stage 2 checkpoint written. rss=${checkRes('S2_END').rssMb}MB`);

  // ================= STAGE 4: M3 Purged Chronological Walk-Forward L2 LogReg =================
  const FOLDS = [
    { name: 'F1', trEnd: Date.UTC(2025, 11, 1), teStart: Date.UTC(2025, 11, 3), teEnd: Date.UTC(2026, 2, 1) },
    { name: 'F2', trEnd: Date.UTC(2026, 2, 1),  teStart: Date.UTC(2026, 2, 3),  teEnd: Date.UTC(2026, 6, 1) },
    { name: 'F3', trEnd: Date.UTC(2026, 6, 1),  teStart: Date.UTC(2026, 6, 3),  teEnd: CUTOFF_MS },
  ];
  const featNames = ['res72s4', 'ret4h', 'perpImb15m', 'perpShift4b', 'distEma16Pct', 'upperWickFrac', 'oiChg4h', 'frBps'];
  const oofAll = [], oofP55 = [], oofTop15 = [], oofSimple = [];
  const foldDiag = [];
  for (const f of FOLDS) {
    const tr = mlRows.filter((r) => r.entryTs < f.trEnd);
    const te = mlRows.filter((r) => r.entryTs >= f.teStart && r.entryTs < f.teEnd);
    if (tr.length < 200 || te.length < 50) continue;
    const model = fitL2LogReg(tr.map((r) => r.x), tr.map((r) => r.y), { lambda: 10.0, lr: 0.1, iters: 200 });
    const trProbs = tr.map((r) => predictL2LogReg(model, r.x)).sort((a, b) => a - b);
    const thTop15 = trProbs[Math.floor((trProbs.length - 1) * 0.85)];
    const teProbs = te.map((r) => predictL2LogReg(model, r.x));
    const cal = calibrationStats(teProbs, te.map((r) => r.y));
    foldDiag.push({
      fold: f.name, trainN: tr.length, testN: te.length, thTop15: r3(thTop15),
      weights: Object.fromEntries(featNames.map((fn, j) => [fn, r3(model.w[j])])),
      bias: r3(model.b), cal,
    });
    for (let i = 0; i < te.length; i++) {
      const r = te[i], p = teProbs[i];
      const baseRec = { sym: r.sym, status: 'EXECUTED', entryTs: r.entryTs, exitTs: r.exitTs, split: classifySplitR2(r.entryTs), gi: r.gi, liq: r.liq, reg: r.reg, priceRetPct: r.bPx, fundingPct: r.bFund, netPct: r.bNet, fundingVerified: true, mtmMarks: r.mtmMarks, markStepMs: r.markStepMs };
      const strRec = { ...baseRec, netPct: r.sNet };
      oofAll.push({ p, y: r.y, baseRec, strRec });
      if (p >= 0.55) oofP55.push({ b: baseRec, s: strRec });
      if (p >= thTop15) oofTop15.push({ b: baseRec, s: strRec });
      if (r.isRedSell) oofSimple.push({ b: baseRec, s: strRec });
    }
  }
  const oofCal = calibrationStats(oofAll.map((o) => o.p), oofAll.map((o) => o.y));
  const m3RndP55 = matchPoolLiqReg(oofP55.map((x) => x.b), poolE2B, poolE2S, 2026122905);
  const m3RndT15 = matchPoolLiqReg(oofTop15.map((x) => x.b), poolE2B, poolE2S, 2026122906);
  const stage4Out = {
    totalCandidates: mlRows.length,
    oofCal,
    folds: foldDiag,
    mcNulls: { p55: m3RndP55.mc, top15: m3RndT15.mc },
    matchQuality: { p55SameHrPct: m3RndP55.sameHourLiqRegPct, top15SameHrPct: m3RndT15.sameHourLiqRegPct },
    arms: [
      summarize('M3_LOGREG_P_GE_055', oofP55.map((x) => x.b), oofP55.map((x) => x.s), m3RndP55.pickedB, episodesDn5, vanSigs, monthRegimes, { freeMarks: false }),
      summarize('M3_LOGREG_TRAIN_TOP15', oofTop15.map((x) => x.b), oofTop15.map((x) => x.s), m3RndT15.pickedB, episodesDn5, vanSigs, monthRegimes, { freeMarks: false }),
      summarize('C3_MATCHED_TOP15_RAND', m3RndT15.pickedB, m3RndT15.pickedS, null, episodesDn5, vanSigs, monthRegimes, { freeMarks: false }),
      summarize('C3_SIMPLE_DISLOC_RED', oofSimple.map((x) => x.b), oofSimple.map((x) => x.s), null, episodesDn5, vanSigs, monthRegimes, { freeMarks: false }),
      summarize('C3_ALL_DISLOC_CAND', oofAll.map((x) => x.baseRec), oofAll.map((x) => x.strRec), null, episodesDn5, vanSigs, monthRegimes, { freeMarks: false }),
    ],
  };
  await fs.writeFile(path.join(OUT_DIR, 'sl4_stage4_ml.json'), JSON.stringify(stage4Out, null, 2));
  console.log(`Stage 4 checkpoint written. rss=${checkRes('S4_END').rssMb}MB`);

  // Free Stage 2/4 buffers before Stage 3 (30d real spot1m)
  poolE2B.length = 0; poolE2S.length = 0; poolE3B.length = 0; poolE3S.length = 0; mlRows.length = 0;
  return { stage2Out, stage4Out };
}

async function runStage3RealSpot() {
  const t0 = Date.now();
  const d30 = path.join(CACHE, 'token_scanner_30d_1m_coins');
  const files = (await fs.readdir(d30)).filter((f) => f.endsWith('.json')).sort();
  const syms = files.map((f) => f.replace('.json', '')).filter((s) => !isExcludedShortSym(s));
  const btc90 = await readJson(path.join(CACHE, 'token_scanner_90d/klines15m/BTCUSDT.json'));
  const btcPx15 = new Map(btc90.map((r) => [+r[0], +r[4]]));
  const monthRegimes = buildMonthRegimeMap(btc90.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4]]));

  let coinsScanned = 0, spotVerifiedBars = 0, blockedNoRealSpot = 0;
  const m2aE2B = [], m2aE2S = [], m2aE3B = [], m2aE3S = [];
  const poolB = [], poolS = [], pool3B = [], pool3S = [];
  const eps30 = [];

  for (const sym of syms) {
    const j = await readJson(path.join(d30, `${sym}.json`));
    if (!Array.isArray(j?.perp1m) || j.perp1m.length < 5000) continue;
    coinsScanned++;
    const fl = parseFunding(await readJson(path.join(FDIR, `${sym}.json`)));
    const sMap = new Map();
    if (Array.isArray(j.spot1m)) {
      for (const r of j.spot1m) {
        const ts = +r[0]; if (!(ts > 0 && +r[4] > 0 && ts < CUTOFF_MS)) continue;
        sMap.set(ts, [+r[5] || 0, +r[6] || 0]);
      }
    }
    const m1Map = new Map();
    const buckets = new Map();
    for (const r of j.perp1m) {
      const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, tb = +r[6] || 0;
      if (!(ts > 0 && o > 0 && c > 0 && ts < CUTOFF_MS)) continue;
      m1Map.set(ts, [o, h, l, c]);
      const bTs = Math.floor(ts / M15) * M15;
      let b = buckets.get(bTs);
      if (!b) { b = { ts: bTs, o, h, l, c, v: 0, qv: 0, tb: 0, sv: 0, stb: 0, cnt: 0, scnt: 0, fTs: ts, lTs: ts }; buckets.set(bTs, b); }
      if (ts < b.fTs) { b.o = o; b.fTs = ts; } if (ts > b.lTs) { b.c = c; b.lTs = ts; }
      if (h > b.h) b.h = h; if (l < b.l) b.l = l;
      b.v += v; b.qv += v * c; b.tb += tb; b.cnt++;
      const sp = sMap.get(ts);
      if (sp && sp[0] > 0) { b.sv += sp[0]; b.stb += sp[1]; b.scnt++; }
    }
    const bars15 = [...buckets.values()].sort((a, b) => a.ts - b.ts);
    if (bars15.length < 200) continue;
    const qvP = new Float64Array(bars15.length + 1);
    for (let i = 0; i < bars15.length; i++) qvP[i + 1] = qvP[i] + bars15[i].qv;

    let watchUntil = -1, lastEmit = -Infinity, lastEp = -Infinity;
    for (let k = 96; k < bars15.length - 16; k++) {
      const b = bars15[k]; if (b.cnt < 15) continue;
      if (bars15[k - 96].ts !== b.ts - 96 * M15) continue;
      const qv24 = qvP[k + 1] - qvP[k + 1 - 96]; if (qv24 < 5e6) continue;
      const barCloseTs = b.ts + M15; if (barCloseTs >= CUTOFF_MS) break;
      const split = classifySplitR2(barCloseTs); // all inside HOLDOUT_INT (Nov 26 - Dec 26)
      // Clean -5% ep
      if (bars15[k + 16].ts - b.ts === 16 * M15 && b.ts - lastEp >= 6 * HOUR) {
        let maxU = 0, hit = false;
        for (let jj = k + 1; jj <= k + 16; jj++) {
          const u = ((bars15[jj].h - b.c) / b.c) * 100, d = ((bars15[jj].l - b.c) / b.c) * 100;
          if (u > maxU) maxU = u; if (d <= -5 && maxU < 3) { hit = true; break; }
        }
        if (hit) { lastEp = b.ts; eps30.push({ sym, onsetTs: barCloseTs }); }
      }
      // STRICT REAL SPOT GATE: NEVER PROXY MISSING SPOT!
      if (b.scnt < 12 || b.sv <= 0) { blockedNoRealSpot++; continue; }
      spotVerifiedBars++;
      const perpImb = b.v > 0 ? ((2 * b.tb - b.v) / b.v) * 100 : null;
      const spotImb = ((2 * b.stb - b.sv) / b.sv) * 100;
      const liq = liqTierR4(qv24);
      const bn = btcPx15.get(b.ts), b4 = btcPx15.get(b.ts - 4 * HOUR);
      const reg = bn > 0 && b4 > 0 ? btcRegR4(((bn - b4) / b4) * 100) : 'FLAT';
      const gi = Math.floor(b.ts / M15);
      const meta = { gi, liq, reg };

      // Deterministic spot-verified random pool (~1% of spot-verified bars)
      if ((detHashInt(gi, sym.charCodeAt(0) * 31 + sym.length) % 100) === 0) {
        poolB.push({ sym, split, ...meta, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map, fundingList: fl, exitSpec: E2, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true }) });
        poolS.push({ sym, split, ...meta, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map, fundingList: fl, exitSpec: E2, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true }) });
        pool3B.push({ sym, split, ...meta, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map, fundingList: fl, exitSpec: E3, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true }) });
        pool3S.push({ sym, split, ...meta, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map, fundingList: fl, exitSpec: E3, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true }) });
      }

      if (perpImb === null) continue;
      let pTb4 = 0, pV4 = 0, sTb4 = 0, sV4 = 0, sCnt4 = 0;
      for (let jj = k - 3; jj <= k; jj++) {
        pTb4 += bars15[jj].tb; pV4 += bars15[jj].v;
        if (bars15[jj].scnt >= 12 && bars15[jj].sv > 0) { sTb4 += bars15[jj].stb; sV4 += bars15[jj].sv; sCnt4++; }
      }
      const perpImb4 = pV4 > 0 ? ((2 * pTb4 - pV4) / pV4) * 100 : null;
      const spotImb4 = sCnt4 === 4 && sV4 > 0 ? ((2 * sTb4 - sV4) / sV4) * 100 : null;
      const ret4h = ((b.c - bars15[k - 16].c) / bars15[k - 16].c) * 100;
      const hasDiv = (perpImb >= 8 && spotImb <= -8) || (perpImb4 !== null && spotImb4 !== null && perpImb4 >= 5 && spotImb4 <= -5);
      if (ret4h >= 2.0 && hasDiv) watchUntil = k + 8;

      const fInfo = lastFundingAsOf(fl, b.ts);
      const fr = fInfo.found ? fInfo.rate : null;
      const p2L = Math.min(bars15[k - 1].l, bars15[k - 2].l);
      const clv = (b.h - b.l) > 1e-12 ? (b.c - b.l) / (b.h - b.l) : 0.5;
      if (k <= watchUntil && b.c < p2L && b.c < b.o && clv <= 0.35 && perpImb <= -8 && fr !== null && fr >= -0.0002 && barCloseTs - lastEmit >= 6 * HOUR) {
        watchUntil = -1; lastEmit = barCloseTs;
        m2aE2B.push({ sym, split, ...meta, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map, fundingList: fl, exitSpec: E2, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true }) });
        m2aE2S.push({ sym, split, ...meta, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map, fundingList: fl, exitSpec: E2, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true }) });
        m2aE3B.push({ sym, split, ...meta, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map, fundingList: fl, exitSpec: E3, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true }) });
        m2aE3S.push({ sym, split, ...meta, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map, fundingList: fl, exitSpec: E3, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true }) });
      }
    }
  }
  const c2aE2 = matchPoolLiqReg(m2aE2B, poolB, poolS, 2026122911);
  const c2aE3 = matchPoolLiqReg(m2aE3B, pool3B, pool3S, 2026122912);
  const out = {
    elapsedSec: r2((Date.now() - t0) / 1000),
    coinsScanned, spotVerifiedBars, blockedNoRealSpot,
    blockedSpotPct: pct(blockedNoRealSpot, spotVerifiedBars + blockedNoRealSpot),
    cleanDn5Episodes30d: eps30.length,
    mcNulls: { e2: c2aE2.mc, e3: c2aE3.mc },
    matchQuality: { e2ExactPct: c2aE2.exactMatchPct, e2SameHrPct: c2aE2.sameHourLiqRegPct, e3ExactPct: c2aE3.exactMatchPct, e3SameHrPct: c2aE3.sameHourLiqRegPct },
    E2: [
      summarize('M2A_REAL_SPOT_PERP_DIV', m2aE2B, m2aE2S, c2aE2.pickedB, eps30, null, monthRegimes),
      summarize('C2A_SPOT_AVAIL_RAND', c2aE2.pickedB, c2aE2.pickedS, null, eps30, null, monthRegimes, { freeMarks: false }),
    ],
    E3: [
      summarize('M2A_REAL_SPOT_PERP_DIV', m2aE3B, m2aE3S, c2aE3.pickedB, eps30, null, monthRegimes),
      summarize('C2A_SPOT_AVAIL_RAND', c2aE3.pickedB, c2aE3.pickedS, null, eps30, null, monthRegimes, { freeMarks: false }),
    ],
  };
  await fs.writeFile(path.join(OUT_DIR, 'sl4_stage3_spot_div.json'), JSON.stringify(out, null, 2));
  console.log(`Stage 3 (real spot1m) done in ${out.elapsedSec}s: verified=${spotVerifiedBars}, blockedNoSpot=${blockedNoRealSpot} (${out.blockedSpotPct}%) rss=${checkRes('S3_END').rssMb}MB`);
  return out;
}

async function main() {
  const t0 = Date.now();
  await fs.mkdir(OUT_DIR, { recursive: true });
  console.log('R4 pre-flight resources:', checkRes('START'));
  const { stage2Out, stage4Out } = await runStage1And2();
  const stage3Out = await runStage3RealSpot();

  const summary = {
    generatedAt: new Date().toISOString(),
    preregId: 'PREREG_SHORT_LAB_R4',
    cutoffMs: CUTOFF_MS,
    label: 'DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH',
    cumulativeTrials: CUMULATIVE_TRIALS,
    elapsedSec: r2((Date.now() - t0) / 1000),
    resourcesEnd: checkRes('END'),
    stage2_18m: stage2Out,
    stage3_realSpot30d: stage3Out,
    stage4_mlWalkForward: stage4Out,
  };
  await fs.writeFile(path.join(OUT_DIR, 'sl4_summary.json'), JSON.stringify(summary, null, 2));

  console.log(`\n=== SHORT LAB R4 COMPLETE (${summary.elapsedSec}s) ===`);
  console.log('Missingness 18M:', JSON.stringify(stage2Out.missingCounts));
  console.log('Missingness 30d spot:', { verified: stage3Out.spotVerifiedBars, blocked: stage3Out.blockedNoRealSpot, pct: stage3Out.blockedSpotPct });
  console.log('MC Nulls 18M:', JSON.stringify(stage2Out.mcNulls));
  console.log('MC Nulls 30d spot:', JSON.stringify(stage3Out.mcNulls));
  console.log('MC Nulls M3:', JSON.stringify(stage4Out.mcNulls));
  console.log('M3 OOF Calibration:', JSON.stringify(stage4Out.oofCal));
  const printTable = (title, rows) => {
    console.log(`\n--- ${title} ---`);
    for (const r of rows) {
      const s = r.standalone, p = r.portfolio;
      console.log(`${r.armId.padEnd(25)} n=${String(s.executed).padStart(4)} wr=${String(s.wrPct).padStart(5)}% net=${String(s.netAvgPct).padStart(6)}% s2x=${String(s.stress2xAvgPct).padStart(6)}% pPF=${String(s.pctPF).padStart(4)} adjCI=[${s.ci.trialAdjCi?.join(',')}] aC=${String(r.alphaVsCtrl?.alphaPct ?? '-').padStart(6)} top5=${String(s.top5Removed.avgNetPct).padStart(6)}% eq=${String(p.finalEq).padStart(7)} dd=${String(p.ddMtmPct).padStart(5)}% k15=${String(p.kill15).padEnd(5)} ex10=${p.ex10FinalEq} rec=${r.episodes?.recallPct}% leadV=${r.episodes?.leadVsVanillaMedMin ?? '-'}m`);
    }
  };
  printTable('M1 & M2B (18M, E2_24H_SL8_TP16)', stage2Out.E2);
  printTable('M1 & M2B (18M, E3_48H_SL15_NOTP)', stage2Out.E3);
  printTable('M2A REAL SPOT/PERP DIV (30d, E2)', stage3Out.E2);
  printTable('M2A REAL SPOT/PERP DIV (30d, E3)', stage3Out.E3);
  printTable('M3 PURGED WALK-FORWARD LOGREG (18M, E2)', stage4Out.arms);
}

main().catch((e) => { console.error(e); process.exit(1); });
