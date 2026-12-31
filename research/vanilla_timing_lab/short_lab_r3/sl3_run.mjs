/**
 * sl3_run.mjs — Short Lab R3 Memory-Safe 3-Stage Runner (<= 1GB Heap, nice -n 15)
 *
 * Stages (with per-stage JSON checkpoints under results/):
 *   Stage 1: BTC daily EMA20/EMA50 (warmed from 2021-01-01), ELIG, MACRO_ON, daily M2/C2 pair plans
 *   Stage 2: Exact R2 A2 parity reproduction + M1 (BTC < EMA20 / EMA50) + matched C1/C2 controls
 *   Stage 3: M2 (dollar-neutral 1m beta-residual pair) + comparators + M3 (BTC 15m-hedged short)
 *
 * STRICT SAFETY:
 *   - Writes ONLY inside research/vanilla_timing_lab/short_lab_r3/results/.
 *   - Aborts cleanly if RSS > 900 MB or free disk < 5 GiB.
 *   - Zero network calls, zero post-2026-12-29T12:28:00Z data.
 */
import fs from 'node:fs/promises';
import { statfsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import {
  CUTOFF_MS, M1, M15, HOUR, DAY,
  r2, r3, pct, mean, median,
  isExcludedShortSym, classifySplitR2, ymOf, dayOf,
  makeRng, detHashInt, computeRollingBeta, isActivePumpVetoed,
  parseFunding, simulateShortContiguous1m, buildMonthRegimeMap,
  removeTop5Pct, concentrationStats, pairedDateBlockAlpha,
  buildCausalDailyEmaMap, simulatePairSynchronized, simulateGrossCapPortfolio,
} from './sl3_harness.mjs';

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

function checkResources(tag) {
  const rssMb = Math.round(process.memoryUsage().rss / 1048576);
  const st = statfsSync('/');
  const freeGiB = Number(((st.bavail * st.bsize) / (1024 ** 3)).toFixed(2));
  if (rssMb > 900) throw new Error(`SAFETY_ABORT_RSS(${tag}): ${rssMb}MB > 900MB`);
  if (freeGiB < 5.0) throw new Error(`SAFETY_ABORT_DISK(${tag}): ${freeGiB}GiB < 5GiB`);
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

// Exact copy of R2 fastAnchoredVwap (zero edits to R2!)
function fastAnchoredVwap(kl, k, lookback = 48) {
  const start = Math.max(0, k - lookback + 1);
  let minIdx = start, maxIdx = start, minLow = Infinity, maxHigh = -Infinity;
  for (let i = start; i <= k; i++) {
    const c = kl[i];
    if (c[3] < minLow) { minLow = c[3]; minIdx = i; }
    if (c[2] > maxHigh) { maxHigh = c[2]; maxIdx = i; }
  }
  const lastClose = kl[k][4];
  const midpoint = (minLow + maxHigh) / 2;
  let anchorIdx = lastClose >= midpoint ? minIdx : maxIdx;
  if (k + 1 - anchorIdx < 6) anchorIdx = Math.max(start, k + 1 - 12);
  let cumPV = 0, cumV = 0;
  for (let i = anchorIdx; i <= k; i++) {
    const c = kl[i];
    const tp = (c[2] + c[3] + c[4]) / 3;
    const vol = Math.max(c[5] || 0, 1e-9);
    cumPV += tp * vol; cumV += vol;
  }
  return cumV > 0 ? cumPV / cumV : lastClose;
}

// Read BTC 1d + stitch 15m UTC-daily closes after 2026-11-30 with overlap verification
function buildBtcDailyStitched(btc1dRaw, btc15) {
  const byDay = new Map();
  for (const r of btc1dRaw) {
    const dayTs = Math.floor(+r[0] / DAY) * DAY;
    if (+r[4] > 0) byDay.set(dayTs, +r[4]);
  }
  const from15 = new Map();
  for (const r of btc15) {
    const dayTs = Math.floor(r[0] / DAY) * DAY;
    const cur = from15.get(dayTs);
    if (!cur || r[0] > cur.ts) from15.set(dayTs, { ts: r[0], close: r[4] });
  }
  const overlapDiffs = [];
  for (const [dayTs, obj] of from15.entries()) {
    if (dayTs >= D0 && obj.ts % DAY === DAY - M15) {
      if (byDay.has(dayTs)) {
        const diffPct = Math.abs((obj.close - byDay.get(dayTs)) / byDay.get(dayTs)) * 100;
        overlapDiffs.push(diffPct);
      } else {
        byDay.set(dayTs, obj.close);
      }
    }
  }
  const sorted = [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([dayTs, close]) => ({ dayTs, close }));
  return { dailyCloses: sorted, overlapChecks: overlapDiffs.length, maxOverlapDiffPct: overlapDiffs.length ? r3(Math.max(...overlapDiffs)) : null };
}

function summarizeSeries(armId, rawBase, rawStress, ctrlBase = null, monthRegimes = {}, emaMap = null, { isPair = false, enforceUniqueSym = true } = {}) {
  const execB = rawBase.filter((t) => t.status === 'EXECUTED');
  const execS = rawStress.filter((t) => t.status === 'EXECUTED');
  const portB = simulateGrossCapPortfolio(execB, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15.0, enforceUniqueSym });
  const portS = simulateGrossCapPortfolio(execS, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15.0, enforceUniqueSym });

  // Ex-top-10 coins re-sim (for pairs, drop any pair containing one of the top 10 contributing alt symbols!)
  const pnlByCoin = new Map();
  for (const t of portB.taken) {
    const ss = t.trade.pairSyms ? t.trade.pairSyms.filter((s) => s !== 'BTCUSDT') : [t.trade.sym];
    for (const s of ss) pnlByCoin.set(s, (pnlByCoin.get(s) || 0) + t.pnl / ss.length);
  }
  const top10 = new Set([...pnlByCoin.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s]) => s));
  const ex10Trades = execB.filter((t) => {
    const ss = t.pairSyms ? t.pairSyms.filter((s) => s !== 'BTCUSDT') : [t.sym];
    return !ss.some((s) => top10.has(s));
  });
  const portEx10 = simulateGrossCapPortfolio(ex10Trades, { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15.0, enforceUniqueSym });

  const wP = execB.filter((x) => x.netPct > 0).reduce((s, x) => s + x.netPct, 0);
  const lP = Math.abs(execB.filter((x) => x.netPct <= 0).reduce((s, x) => s + x.netPct, 0));
  const wS = execS.filter((x) => x.netPct > 0).reduce((s, x) => s + x.netPct, 0);
  const lS = Math.abs(execS.filter((x) => x.netPct <= 0).reduce((s, x) => s + x.netPct, 0));

  const bySplit = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const sb = execB.filter((t) => t.split === sp);
    const ss = execS.filter((t) => t.split === sp);
    bySplit[sp] = {
      n: sb.length,
      wrPct: pct(sb.filter((x) => x.netPct > 0).length, sb.length),
      avgBasePct: r3(mean(sb.map((x) => x.netPct))),
      avgStressPct: r3(mean(ss.map((x) => x.netPct))),
    };
  }

  // Monthly & BTC regime stats
  const byM = {};
  const byMReg = { BEAR: [], RANGE: [], BULL: [] };
  for (const ym of Object.keys(monthRegimes).sort()) {
    if (ym < '2025-07' || ym > '2026-12') continue;
    const sb = execB.filter((t) => ymOf(t.entryTs) === ym);
    byM[ym] = { reg: monthRegimes[ym].regime, n: sb.length, avgPct: r3(mean(sb.map((x) => x.netPct))) };
    if (sb.length) byMReg[monthRegimes[ym].regime].push(...sb.map((x) => x.netPct));
  }
  const posM = Object.values(byM).filter((m) => m.n > 0 && m.avgPct > 0).length;
  const actM = Object.values(byM).filter((m) => m.n > 0).length;

  // Time-blocked bootstrap CI of standalone mean (UTC date blocks, 500 draws!)
  const byDay = new Map();
  for (const t of execB) { const d = dayOf(t.entryTs); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(t.netPct); }
  const dayArr = [...byDay.values()].map((a) => ({ s: a.reduce((x, y) => x + y, 0), n: a.length }));
  const rng = makeRng(2026122907);
  const bootMeans = [];
  if (dayArr.length >= 2) {
    for (let b = 0; b < 500; b++) {
      let s = 0, n = 0;
      for (let i = 0; i < dayArr.length; i++) { const d = dayArr[Math.floor(rng() * dayArr.length)]; s += d.s; n += d.n; }
      if (n > 0) bootMeans.push(s / n);
    }
    bootMeans.sort((a, b) => a - b);
  }
  const ci95 = bootMeans.length ? [r3(bootMeans[Math.floor(bootMeans.length * 0.025)]), r3(bootMeans[Math.min(bootMeans.length - 1, Math.floor(bootMeans.length * 0.975))])] : null;

  // Concentration (on alt symbols!)
  const altCoinTrades = execB.flatMap((t) => {
    if (!t.pairSyms) return [{ status: 'EXECUTED', sym: t.sym, netPct: t.netPct }];
    const ss = t.pairSyms.filter((s) => s !== 'BTCUSDT');
    return ss.map((s) => ({ status: 'EXECUTED', sym: s, netPct: t.netPct / ss.length }));
  });

  // Free mtmMarks after portfolio replay!
  for (const t of rawBase) delete t.mtmMarks;
  for (const t of rawStress) delete t.mtmMarks;

  return {
    armId,
    standalone: {
      emitted: rawBase.length,
      executed: execB.length,
      censored: rawBase.length - execB.length,
      censorPct: pct(rawBase.length - execB.length, rawBase.length),
      unverifiedFunding: execB.filter((t) => !t.fundingVerified).length,
      tradesPerDay: r2(execB.length / 543),
      wrPct: pct(execB.filter((x) => x.netPct > 0).length, execB.length),
      priceOnlyAvgPct: r3(mean(execB.map((x) => x.priceRetPct))),
      fundingAvgPct: r3(mean(execB.map((x) => x.fundingPct))),
      longPriceAvgPct: isPair ? r3(mean(execB.map((x) => x.longPricePct))) : null,
      shortPriceAvgPct: isPair ? r3(mean(execB.map((x) => x.shortPricePct))) : null,
      netAvgPct: r3(mean(execB.map((x) => x.netPct))),
      netMedianPct: r3(median(execB.map((x) => x.netPct))),
      dateBlockCi95: ci95,
      pctPF: lP > 0 ? r2(wP / lP) : (wP > 0 ? 99 : null),
      stressAvgPct: r3(mean(execS.map((x) => x.netPct))),
      stressPF: lS > 0 ? r2(wS / lS) : (wS > 0 ? 99 : null),
      top5Removed: removeTop5Pct(execB),
      concentration: concentrationStats(altCoinTrades),
    },
    portfolio: {
      executedBeforeKill: portB.portfolioExecuted,
      skippedKill: portB.skippedKill,
      skippedCap: portB.skippedCap,
      skippedSym: portB.skippedSym,
      finalEq: portB.finalEq,
      ddMtmPct: portB.ddMtmPct,
      kill15: portB.kill15,
      killAtIso: portB.killAtIso,
      dollarPF: portB.dollarPF,
      ex10FinalEq: portEx10.finalEq,
      ex10DD: portEx10.ddMtmPct,
      stressFinalEq: portS.finalEq,
      stressDD: portS.ddMtmPct,
      stressKill15: portS.kill15,
    },
    alphaVsCtrl: ctrlBase ? pairedDateBlockAlpha(rawBase, ctrlBase, { nBoot: 500, seed: 20261229 }) : null,
    bySplit,
    byMonthRegime: {
      BEAR: { n: byMReg.BEAR.length, avgPct: r3(mean(byMReg.BEAR)) },
      RANGE: { n: byMReg.RANGE.length, avgPct: r3(mean(byMReg.RANGE)) },
      BULL: { n: byMReg.BULL.length, avgPct: r3(mean(byMReg.BULL)) },
    },
    posMonths: `${posM}/${actM}`,
    byMonth: byM,
  };
}

async function main() {
  const tStart = Date.now();
  await fs.mkdir(OUT_DIR, { recursive: true });
  const preRes = checkResources('START');
  console.log('R3 pre-flight resources:', preRes);

  // Build chunk index per symbol (with month/date range metadata for fast targeted loading!)
  const symSet = new Set();
  const chunkIndex = new Map();
  for (const [v, , chDir, kind] of VAULTS) {
    for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
      if (!f.endsWith('.json')) continue;
      const s = f.replace('.json', '');
      if (!isExcludedShortSym(s)) symSet.add(s);
    }
    for (const sub of (await fs.readdir(path.join(CACHE, v, chDir))).sort()) {
      for (const f of await fs.readdir(path.join(CACHE, v, chDir, sub))) {
        const s = f.replace(/\.json(\.gz)?$/, '');
        if (isExcludedShortSym(s)) continue;
        if (!chunkIndex.has(s)) chunkIndex.set(s, []);
        chunkIndex.get(s).push({ vault: v, sub, fp: path.join(CACHE, v, chDir, sub, f), isGz: kind === 'gz' || f.endsWith('.gz') });
      }
    }
  }
  const syms = [...symSet].sort();
  const nSyms = syms.length;

  // Load BTCUSDT separately (never excluded!)
  const btcRaw = [];
  for (const [v] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m/BTCUSDT.json'));
    if (Array.isArray(k)) btcRaw.push(...k);
  }
  const btc15 = dedupeSort15m(btcRaw);
  const btcPx15 = new Map(btc15.map((r) => [r[0], r[4]]));
  const btcBar15Map = new Map(btc15.map((r) => [r[0], [r[1], r[2], r[3], r[4]]]));
  const btcFunding = parseFunding(await readJson(path.join(FDIR, 'BTCUSDT.json')));
  const monthRegimes = buildMonthRegimeMap(btc15);

  const btc1dRaw = await readJson(path.join(CACHE, 'frontier_data/all697_perp_1d/BTCUSDT.json'));
  const stitched = buildBtcDailyStitched(btc1dRaw, btc15);
  const emaMap = buildCausalDailyEmaMap(stitched.dailyCloses, 20, 50);
  console.log(`BTC EMA warmed: ${emaMap.size} days | overlap=${stitched.overlapChecks} checks, maxDiff=${stitched.maxOverlapDiffPct}%`);

  // ================= STAGE 1: MACRO_ON + Daily RV Plans (Low Memory) =================
  const hGrid0 = Math.floor(D0 / HOUR) * HOUR - 80 * HOUR;
  const hGridLen = Math.ceil((D1 - hGrid0) / HOUR) + 4;
  const btcRet1h = new Float64Array(hGridLen).fill(NaN);
  for (let i = 0; i < hGridLen; i++) {
    const t = hGrid0 + i * HOUR;
    const p1 = btcPx15.get(t), p0 = btcPx15.get(t - HOUR);
    if (p1 > 0 && p0 > 0) btcRet1h[i] = (p1 - p0) / p0;
  }

  const tGridLen = Math.floor((D1 - D0) / M15) + 1;
  const ELIG = new Uint8Array(tGridLen * nSyms);
  const ret4Mat = new Float32Array(tGridLen * nSyms).fill(NaN);
  const chg24Mat = new Float32Array(tGridLen * nSyms).fill(NaN);
  const qv24Mat = new Float32Array(tGridLen * nSyms).fill(0);

  // Store daily UTC 00:00 M2 candidates right in Stage 1 (~543 days * 184 coins -> tiny!)
  const dailyRvByDay = new Map(); // dayTs -> [{ sym, qv24, res72s4, raw72s4 }]
  const coinRet1hBuf = new Float64Array(hGridLen);

  for (let si = 0; si < nSyms; si++) {
    const sym = syms[si];
    const kArr = [];
    for (const [v] of VAULTS) {
      const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`));
      if (Array.isArray(k)) kArr.push(...k);
    }
    if (kArr.length < 1500) continue;
    const kl = dedupeSort15m(kArr);
    const pxMap = new Map(kl.map((r) => [r[0], r[4]]));
    coinRet1hBuf.fill(NaN);
    for (let i = 0; i < hGridLen; i++) {
      const t = hGrid0 + i * HOUR;
      const p1 = pxMap.get(t), p0 = pxMap.get(t - HOUR);
      if (p1 > 0 && p0 > 0) coinRet1hBuf[i] = (p1 - p0) / p0;
    }
    const betaByH = new Float32Array(hGridLen).fill(NaN);
    for (let i = 48; i < hGridLen; i++) {
      const b = computeRollingBeta(coinRet1hBuf, btcRet1h, i, 72, 48);
      if (b !== null) betaByH[i] = b;
    }
    const qvP = new Float64Array(kl.length + 1);
    for (let i = 0; i < kl.length; i++) qvP[i + 1] = qvP[i] + kl[i][6];
    for (let i = 96; i < kl.length; i++) {
      const ts = kl[i][0];
      if (ts < D0 || ts > D1) continue;
      if (kl[i - 96][0] !== ts - 96 * M15 || kl[i - 16][0] !== ts - 16 * M15) continue;
      const qv24 = qvP[i + 1] - qvP[i + 1 - 96];
      if (qv24 < 5e6) continue;
      const gi = Math.floor((ts - D0) / M15);
      const hi = Math.floor((Math.floor(ts / HOUR) * HOUR - hGrid0) / HOUR);
      const beta = hi >= 0 && hi < hGridLen ? betaByH[hi] : NaN;
      if (!Number.isFinite(beta)) continue;
      const bNow = btcPx15.get(ts), b4 = btcPx15.get(ts - 4 * HOUR);
      if (!(bNow > 0 && b4 > 0)) continue;
      const off = gi * nSyms + si;
      ELIG[off] = 1;
      ret4Mat[off] = ((kl[i][4] - kl[i - 16][4]) / kl[i - 16][4]) * 100;
      chg24Mat[off] = ((kl[i][4] - kl[i - 96][4]) / kl[i - 96][4]) * 100;
      qv24Mat[off] = qv24;

      // Daily UTC 00:00 entry (= barCloseTs = ts + M15 === YYYY-MM-DDT00:00:00Z, liquid qv24 >= $15M)
      const barCloseTs = ts + M15;
      if (barCloseTs % DAY === 0 && qv24 >= 15e6 && i >= 288 && kl[i - 288][0] === ts - 72 * HOUR) {
        const p72 = kl[i - 288][4], p4 = kl[i - 16][4];
        const b72 = btcPx15.get(ts - 72 * HOUR);
        if (p72 > 0 && p4 > 0 && b72 > 0 && b4 > 0 && classifySplitR2(barCloseTs) !== 'PURGE') {
          const raw72s4 = ((p4 - p72) / p72) * 100;
          const btc72s4 = ((b4 - b72) / b72) * 100;
          const res72s4 = raw72s4 - beta * btc72s4;
          if (!dailyRvByDay.has(barCloseTs)) dailyRvByDay.set(barCloseTs, []);
          dailyRvByDay.get(barCloseTs).push({ sym, qv24, res72s4, raw72s4 });
        }
      }
    }
  }

  // Determine exact MACRO_ON bars & C1/C2 plans
  const macroOnArr = new Uint8Array(tGridLen);
  const macroPoolPlan = new Map();
  const c2Ema20Plan = new Map();
  const c2Ema50Plan = new Map();
  const addPlan = (mp, si, gi) => { let s = mp.get(si); if (!s) { s = new Set(); mp.set(si, s); } s.add(gi); };
  let macroOnBars = 0, lastB20 = -9999, lastB50 = -9999;

  for (let gi = 0; gi < tGridLen; gi++) {
    const ts = D0 + gi * M15;
    const bNow = btcPx15.get(ts), b4 = btcPx15.get(ts - 4 * HOUR);
    const btcR4 = bNow > 0 && b4 > 0 ? ((bNow - b4) / b4) * 100 : NaN;
    const base = gi * nSyms;
    let nEl = 0, nGr = 0, nFl4 = 0;
    const eligSi = [], liqSi = [];
    for (let si = 0; si < nSyms; si++) {
      const off = base + si;
      if (!ELIG[off]) continue;
      nEl++; eligSi.push(si);
      if (qv24Mat[off] >= 15e6) liqSi.push(si);
      if (chg24Mat[off] > 0) nGr++;
      if (ret4Mat[off] <= -3.0) nFl4++;
    }
    if (nEl < 20) continue;
    const macroOn = Number.isFinite(btcR4) && btcR4 <= -2.0 && ((nFl4 / nEl) * 100 >= 25.0 || (nGr / nEl) * 100 <= 35.0);
    if (!macroOn) continue;
    macroOnArr[gi] = 1;
    macroOnBars++;
    const sc1 = eligSi.map((si) => ({ si, h: detHashInt(gi, si) })).sort((a, b) => a.h - b.h);
    for (let j = 0; j < Math.min(10, sc1.length); j++) addPlan(macroPoolPlan, sc1[j].si, gi);

    const dayTs = Math.floor((ts + M15) / DAY) * DAY;
    const ema = emaMap.get(dayTs);
    if (ema?.ltEma20 && gi - lastB20 >= 48 && liqSi.length >= 10) {
      lastB20 = gi;
      const sc2 = liqSi.map((si) => ({ si, h: detHashInt(gi * 17 + 91, si) })).sort((a, b) => a.h - b.h);
      for (let j = 0; j < 10; j++) addPlan(c2Ema20Plan, sc2[j].si, gi);
    }
    if (ema?.ltEma50 && gi - lastB50 >= 48 && liqSi.length >= 10) {
      lastB50 = gi;
      const sc2 = liqSi.map((si) => ({ si, h: detHashInt(gi * 29 + 37, si) })).sort((a, b) => a.h - b.h);
      for (let j = 0; j < 10; j++) addPlan(c2Ema50Plan, sc2[j].si, gi);
    }
  }

  // Build exact M2 / C2_RV_RAW / C2_RV_RAND pair plans (K=3 pairs/day at UTC 00:00!)
  const m2BetaPairs = [], c2RawPairs = [], c2RandPairs = [];
  const rngRv = makeRng(2026122931);
  for (const [entryTs, list] of [...dailyRvByDay.entries()].sort((a, b) => a[0] - b[0])) {
    if (list.length < 20) continue;
    const split = classifySplitR2(entryTs);
    const byRes = [...list].sort((a, b) => b.res72s4 - a.res72s4 || a.sym.localeCompare(b.sym));
    const byRaw = [...list].sort((a, b) => b.raw72s4 - a.raw72s4 || a.sym.localeCompare(b.sym));
    for (let k = 0; k < 3; k++) {
      m2BetaPairs.push({ entryTs, split, longSym: byRes[k].sym, shortSym: byRes[byRes.length - 1 - k].sym });
      c2RawPairs.push({ entryTs, split, longSym: byRaw[k].sym, shortSym: byRaw[byRaw.length - 1 - k].sym });
    }
    // 3 random distinct pairs/day on exact same timestamps
    const pool = list.map((x) => x.sym);
    for (let k = pool.length - 1; k > 0; k--) {
      const j = Math.floor(rngRv() * (k + 1));
      [pool[k], pool[j]] = [pool[j], pool[k]];
    }
    for (let k = 0; k < 3; k++) {
      c2RandPairs.push({ entryTs, split, longSym: pool[k * 2], shortSym: pool[k * 2 + 1] });
    }
  }

  // Free Stage-1 matrices (keep only ELIG, macroOnArr, ret4Mat, chg24Mat for Stage 2!)
  dailyRvByDay.clear();
  qv24Mat.fill(0);
  await fs.writeFile(path.join(OUT_DIR, 'sl3_stage1_plans.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    resources: checkResources('STAGE1'),
    macroOnBars,
    m2BetaPairCount: m2BetaPairs.length,
    c2RawPairCount: c2RawPairs.length,
    c2RandPairCount: c2RandPairs.length,
    btcOverlap: { checks: stitched.overlapChecks, maxDiffPct: stitched.maxOverlapDiffPct },
  }, null, 2));
  console.log(`Stage 1 done (${((Date.now() - tStart) / 1000).toFixed(1)}s): MACRO_ON=${macroOnBars}, M2 pairs=${m2BetaPairs.length}, rss=${checkResources('S1_END').rssMb}MB`);

  // ================= STAGE 2: EXACT R2 A2 PARITY + M1 + C1/C2 =================
  const M1_SPAN = Math.floor((D1 + 3 * DAY - (D0 - DAY)) / M1) + 1;
  const M1_ORIGIN = D0 - DAY;
  const m1Buf = new Float64Array(M1_SPAN * 4);
  const m1Valid = new Uint8Array(M1_SPAN);
  const m1View = {
    get(ts) {
      const i = (ts - M1_ORIGIN) / M1;
      if (i < 0 || i >= M1_SPAN || (i | 0) !== i || !m1Valid[i]) return undefined;
      const o = i * 4;
      return [m1Buf[o], m1Buf[o + 1], m1Buf[o + 2], m1Buf[o + 3]];
    },
  };
  const E3 = { maxHoldMin: 2880, slFrac: 0.15, tpFrac: null };
  const a2Base = [], a2Stress = [], c1PoolBase = [], c1PoolStress = [];
  const c2E20Base = [], c2E20Stress = [], c2E50Base = [], c2E50Stress = [];
  const t2 = Date.now();

  for (let si = 0; si < nSyms; si++) {
    const sym = syms[si];
    const kArr = [];
    for (const [v] of VAULTS) {
      const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`));
      if (Array.isArray(k)) kArr.push(...k);
    }
    if (kArr.length < 1500) continue;
    const kl = dedupeSort15m(kArr);
    const idx15 = new Map(kl.map((r, i) => [r[0], i]));
    const fl = parseFunding(await readJson(path.join(FDIR, `${sym}.json`)));

    // Load 1m once into flat reusable buffer + exact 15m perp taker imbalance
    m1Valid.fill(0);
    const tbArr = new Float64Array(kl.length);
    const vArr = new Float64Array(kl.length);
    for (const { fp, isGz } of (chunkIndex.get(sym) || [])) {
      const arr = isGz ? await readGzJson(fp) : await readJson(fp);
      if (!Array.isArray(arr)) continue;
      for (const r of arr) {
        const ts = +r[0];
        if (!(ts > 0 && +r[4] > 0 && ts < CUTOFF_MS)) continue;
        const mi = (ts - M1_ORIGIN) / M1;
        if (mi < 0 || mi >= M1_SPAN || (mi | 0) !== mi || m1Valid[mi]) continue;
        m1Valid[mi] = 1;
        const off = mi * 4;
        m1Buf[off] = +r[1]; m1Buf[off + 1] = +r[2]; m1Buf[off + 2] = +r[3]; m1Buf[off + 3] = +r[4];
        const ix = idx15.get(Math.floor(ts / M15) * M15);
        if (ix !== undefined) { tbArr[ix] += (+r[6] || 0); vArr[ix] += (+r[5] || 0); }
      }
    }

    const ema16 = new Float64Array(kl.length);
    for (let i = 0; i < kl.length; i++) ema16[i] = i === 0 ? kl[i][4] : (2 / 17) * kl[i][4] + (15 / 17) * ema16[i - 1];

    const c1Set = macroPoolPlan.get(si);
    const b20Set = c2Ema20Plan.get(si);
    const b50Set = c2Ema50Plan.get(si);
    let lastA2 = -Infinity;

    for (let k = 96; k < kl.length - 4; k++) {
      const ts = kl[k][0];
      if (ts < D0 || ts > D1) continue;
      const gi = Math.floor((ts - D0) / M15);
      if (!macroOnArr[gi]) continue; // A2 & C1 & C2 only exist on MACRO_ON bars!
      const barCloseTs = ts + M15;
      if (barCloseTs >= CUTOFF_MS) break;
      const split = classifySplitR2(barCloseTs);
      if (split === 'PURGE') continue;
      const off = gi * nSyms + si;
      if (!ELIG[off]) continue;

      const [, op, hi, lo, cl] = kl[k];
      const clv = (hi - lo) > 1e-12 ? (cl - lo) / (hi - lo) : 0.5;
      const perpImb = vArr[k] > 0 ? ((2 * tbArr[k] - vArr[k]) / vArr[k]) * 100 : null;
      const ret4h = ret4Mat[off], chg24 = chg24Mat[off];
      const dayTs = Math.floor(barCloseTs / DAY) * DAY;
      const ema = emaMap.get(dayTs) || { ltEma20: null, ltEma50: null };

      if (c1Set?.has(gi)) {
        let p4L = Infinity; for (let j = k - 4; j < k; j++) if (kl[j][3] < p4L) p4L = kl[j][3];
        if (!isActivePumpVetoed({ ret4h, chg24, close: cl, open: op, prior4Low: p4L, perpImb15m: perpImb })) {
          c1PoolBase.push({ sym, gi, split, ltEma20: ema.ltEma20, ltEma50: ema.ltEma50, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E3, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true }) });
          c1PoolStress.push({ sym, gi, split, ltEma20: ema.ltEma20, ltEma50: ema.ltEma50, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E3, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true }) });
        }
      }
      if (b20Set?.has(gi)) {
        c2E20Base.push({ sym, gi, split, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E3, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true }) });
        c2E20Stress.push({ sym, gi, split, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E3, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true }) });
      }
      if (b50Set?.has(gi)) {
        c2E50Base.push({ sym, gi, split, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E3, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true }) });
        c2E50Stress.push({ sym, gi, split, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E3, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true }) });
      }

      if (perpImb === null || chg24 <= -22 || perpImb > -10) continue;
      let prior4Low = Infinity, prior4High = -Infinity;
      for (let j = k - 4; j < k; j++) { if (kl[j][3] < prior4Low) prior4Low = kl[j][3]; if (kl[j][2] > prior4High) prior4High = kl[j][2]; }
      const vwap = fastAnchoredVwap(kl, k, 48);
      const belowVwap = vwap > 0 && cl < vwap;
      if (!belowVwap) continue;
      if (isActivePumpVetoed({ ret4h, chg24, close: cl, open: op, prior4Low, perpImb15m: perpImb })) continue;
      const failedReclaim = hi > Math.max(ema16[k], prior4High) && cl < ema16[k] && belowVwap && cl < op && clv <= 0.35;
      if (!failedReclaim) continue;
      if (barCloseTs - lastA2 < 6 * HOUR) continue;
      lastA2 = barCloseTs;

      a2Base.push({ sym, gi, split, ltEma20: ema.ltEma20, ltEma50: ema.ltEma50, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E3, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true }) });
      a2Stress.push({ sym, gi, split, ltEma20: ema.ltEma20, ltEma50: ema.ltEma50, ...simulateShortContiguous1m({ entryTs: barCloseTs, m1Map: m1View, fundingList: fl, exitSpec: E3, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true }) });
    }
    if ((si + 1) % 60 === 0 || si === nSyms - 1) {
      const r = checkResources(`S2_${si + 1}`);
      console.log(`  Stage 2: ${si + 1}/${nSyms} (${((Date.now() - t2) / 1000).toFixed(1)}s) a2=${a2Base.length} rss=${r.rssMb}MB disk=${r.freeGiB}GiB`);
    }
  }

  // EXACT R2 A2 parity verification BEFORE interpreting any EMA gate!
  const a2Exec = a2Base.filter((t) => t.status === 'EXECUTED');
  const a2Avg = mean(a2Exec.map((t) => t.netPct));
  const a2Wr = (a2Exec.filter((t) => t.netPct > 0).length / a2Exec.length) * 100;
  const a2Fund = mean(a2Exec.map((t) => t.fundingPct));
  const m1ParityCheck = {
    expectedR2: { executed: 463, avgNetPct: 0.553, wrPct: 53.35, fundingAvgPct: -0.107 },
    actualR3: { executed: a2Exec.length, avgNetPct: r3(a2Avg), wrPct: r2(a2Wr), fundingAvgPct: r3(a2Fund) },
    passed: a2Exec.length === 463 && Math.abs(a2Avg - 0.553) < 0.005 && Math.abs(a2Wr - 53.35) < 0.05 && Math.abs(a2Fund - (-0.107)) < 0.005,
  };
  console.log('M1 EXACT R2 A2 PARITY:', JSON.stringify(m1ParityCheck));

  // Build exact matched-timestamp random controls C1_A2_EMA20_RAND & C1_A2_EMA50_RAND (+ 200-draw MC null!)
  const c1ByGi = new Map();
  c1PoolBase.forEach((t, idx) => { if (!c1ByGi.has(t.gi)) c1ByGi.set(t.gi, []); c1ByGi.get(t.gi).push(idx); });
  function buildMatchedRand(a2List, seed) {
    const rng = makeRng(seed);
    const baseOut = [], stressOut = [], mcIdxs = [];
    for (const tr of a2List) {
      const cands = (c1ByGi.get(tr.gi) || []).filter((ix) => c1PoolBase[ix].sym !== tr.sym);
      if (!cands.length) continue;
      const pick = cands[Math.floor(rng() * cands.length)];
      baseOut.push(c1PoolBase[pick]);
      stressOut.push(c1PoolStress[pick]);
      mcIdxs.push(cands);
    }
    const aMean = mean(a2List.filter((t) => t.status === 'EXECUTED').map((t) => t.netPct));
    const mcMeans = [];
    const rngMc = makeRng(seed + 77);
    for (let d = 0; d < 200; d++) {
      let s = 0, c = 0;
      for (const cs of mcIdxs) {
        const t = c1PoolBase[cs[Math.floor(rngMc() * cs.length)]];
        if (t?.status === 'EXECUTED') { s += t.netPct; c++; }
      }
      if (c > 0) mcMeans.push(s / c);
    }
    return {
      baseOut, stressOut,
      mc: {
        draws: mcMeans.length,
        armMeanPct: r3(aMean),
        mcMeanPct: r3(mean(mcMeans)),
        mcP95Pct: r3([...mcMeans].sort((a, b) => a - b)[Math.floor(mcMeans.length * 0.95)]),
        pBeatsMcPct: mcMeans.length ? pct(mcMeans.filter((m) => aMean > m).length, mcMeans.length) : null,
      },
    };
  }
  const a2Lt20B = a2Base.filter((t) => t.ltEma20 === true), a2Lt20S = a2Stress.filter((t) => t.ltEma20 === true);
  const a2Ge20B = a2Base.filter((t) => t.ltEma20 === false), a2Ge20S = a2Stress.filter((t) => t.ltEma20 === false);
  const a2Lt50B = a2Base.filter((t) => t.ltEma50 === true), a2Lt50S = a2Stress.filter((t) => t.ltEma50 === true);
  const a2Ge50B = a2Base.filter((t) => t.ltEma50 === false), a2Ge50S = a2Stress.filter((t) => t.ltEma50 === false);
  const c1E20 = buildMatchedRand(a2Lt20B, 2026122941);
  const c1E50 = buildMatchedRand(a2Lt50B, 2026122951);
  const c1All = buildMatchedRand(a2Base, 2026122961);

  const m1Summary = {
    parityCheck: m1ParityCheck,
    mcNulls: { allA2: c1All.mc, ema20: c1E20.mc, ema50: c1E50.mc },
    arms: [
      summarizeSeries('M1_A2_E3_CTRL', a2Base, a2Stress, c1All.baseOut, monthRegimes),
      summarizeSeries('M1_A2_BTC_LT_EMA20', a2Lt20B, a2Lt20S, c1E20.baseOut, monthRegimes),
      summarizeSeries('M1_A2_BTC_GE_EMA20', a2Ge20B, a2Ge20S, null, monthRegimes),
      summarizeSeries('M1_A2_BTC_LT_EMA50', a2Lt50B, a2Lt50S, c1E50.baseOut, monthRegimes),
      summarizeSeries('M1_A2_BTC_GE_EMA50', a2Ge50B, a2Ge50S, null, monthRegimes),
      summarizeSeries('C1_A2_EMA20_RAND', c1E20.baseOut, c1E20.stressOut, null, monthRegimes),
      summarizeSeries('C1_A2_EMA50_RAND', c1E50.baseOut, c1E50.stressOut, null, monthRegimes),
      summarizeSeries('C2_EMA20_BASKET', c2E20Base, c2E20Stress, null, monthRegimes),
      summarizeSeries('C2_EMA50_BASKET', c2E50Base, c2E50Stress, null, monthRegimes),
    ],
  };

  // Save exact A2 trade list ({ sym, entryTs, split }) for M3_A2_BTC_HEDGED BEFORE freeing Stage 2!
  const a2LegList = a2Base.map((t) => ({ entryTs: t.entryTs, split: t.split, longSym: 'BTCUSDT', shortSym: t.sym }));
  await fs.writeFile(path.join(OUT_DIR, 'sl3_stage2_m1.json'), JSON.stringify(m1Summary, null, 2));
  c1PoolBase.length = 0; c1PoolStress.length = 0; c1ByGi.clear();
  ret4Mat.fill(0); chg24Mat.fill(0);
  console.log(`Stage 2 checkpoint written. rss=${checkResources('S2_END').rssMb}MB`);

  // ================= STAGE 3: M2 (Dollar-Neutral Pairs) & M3 (BTC-Hedged Shorts) =================
  // Memory-safe slice extractor: loads ONLY 48h+30m Float32Array OHLC slices for needed (sym, entryTs)
  const MAX_SLICE_MIN = 2900; // 48h + 20m buffer for legging delay!
  async function extractAndRunGroup(groupName, pairList, { isBtcHedge = false, delayMinStress = 1, delayLeg = 'SHORT', alsoUnhedgedShort = false } = {}) {
    const reqBySym = new Map();
    for (const p of pairList) {
      if (p.longSym !== 'BTCUSDT') {
        if (!reqBySym.has(p.longSym)) reqBySym.set(p.longSym, new Set());
        reqBySym.get(p.longSym).add(p.entryTs);
      }
      if (!reqBySym.has(p.shortSym)) reqBySym.set(p.shortSym, new Set());
      reqBySym.get(p.shortSym).add(p.entryTs);
    }
    const slices = new Map(); // `${sym}|${entryTs}` -> Float32Array(MAX_SLICE_MIN*4)
    const fundBySym = new Map();
    for (const [sym, tsSet] of reqBySym.entries()) {
      fundBySym.set(sym, parseFunding(await readJson(path.join(FDIR, `${sym}.json`))));
      const tsArr = [...tsSet].sort((a, b) => a - b);
      // Pre-allocate compact Float32Array ONLY for bars present!
      const localSlices = tsArr.map((t0) => ({ t0, end: t0 + MAX_SLICE_MIN * M1, arr: new Float32Array(MAX_SLICE_MIN * 4).fill(NaN) }));
      for (const { fp, isGz } of (chunkIndex.get(sym) || [])) {
        const arr = isGz ? await readGzJson(fp) : await readJson(fp);
        if (!Array.isArray(arr) || !arr.length) continue;
        const cMin = +arr[0][0], cMax = +arr[arr.length - 1][0];
        // Quick chunk overlap skip!
        const active = localSlices.filter((s) => s.t0 <= cMax && s.end >= cMin);
        if (!active.length) continue;
        for (const r of arr) {
          const ts = +r[0];
          if (!(ts > 0 && +r[4] > 0 && ts < CUTOFF_MS)) continue;
          for (const s of active) {
            if (ts >= s.t0 && ts < s.end) {
              const i = ((ts - s.t0) / M1) | 0;
              const o = i * 4;
              s.arr[o] = +r[1]; s.arr[o + 1] = +r[2]; s.arr[o + 2] = +r[3]; s.arr[o + 3] = +r[4];
            }
          }
        }
      }
      for (const s of localSlices) slices.set(`${sym}|${s.t0}`, s.arr);
    }
    const r = checkResources(`S3_${groupName}`);
    console.log(`  Stage 3 [${groupName}] slices=${slices.size} rss=${r.rssMb}MB`);

    const makeAltFn = (sym, t0) => {
      const buf = slices.get(`${sym}|${t0}`);
      if (!buf) return () => undefined;
      return (ts) => {
        const i = (ts - t0) / M1;
        if (i < 0 || i >= MAX_SLICE_MIN || (i | 0) !== i) return undefined;
        const o = i * 4;
        const v0 = buf[o];
        if (!Number.isFinite(v0)) return undefined;
        return [v0, buf[o + 1], buf[o + 2], buf[o + 3]];
      };
    };
    const btcFn = (ts) => btcBar15Map.get(ts);

    const outBase = [], outStress = [], uhBase = [], uhStress = [];
    for (const p of pairList) {
      const longFn = isBtcHedge ? btcFn : makeAltFn(p.longSym, p.entryTs);
      const shortFn = makeAltFn(p.shortSym, p.entryTs);
      const longF = isBtcHedge ? btcFunding : (fundBySym.get(p.longSym) || []);
      const shortF = fundBySym.get(p.shortSym) || [];
      const pairKey = `${p.longSym}/${p.shortSym}`;
      const pairSyms = [p.longSym, p.shortSym];

      outBase.push({
        sym: pairKey, pairSyms, split: p.split,
        ...simulatePairSynchronized({
          entryTs: p.entryTs, longBarAt: longFn, shortBarAt: shortFn,
          longStepMs: isBtcHedge ? M15 : M1, shortStepMs: M1,
          longFunding: longF, shortFunding: shortF,
          maxHoldMin: 2880, legSlFrac: 0.15, feeRtPctPerLeg: 0.40, slOvershootPct: 2.0, legDelayMin: 0, delayLeg,
        }),
      });
      outStress.push({
        sym: pairKey, pairSyms, split: p.split,
        ...simulatePairSynchronized({
          entryTs: p.entryTs, longBarAt: longFn, shortBarAt: shortFn,
          longStepMs: isBtcHedge ? M15 : M1, shortStepMs: M1,
          longFunding: longF, shortFunding: shortF,
          maxHoldMin: 2880, legSlFrac: 0.15, feeRtPctPerLeg: 0.80, slOvershootPct: 4.0, legDelayMin: delayMinStress, delayLeg,
        }),
      });
      if (alsoUnhedgedShort) {
        const sMap = { get: shortFn };
        uhBase.push({ sym: p.shortSym, split: p.split, ...simulateShortContiguous1m({ entryTs: p.entryTs, m1Map: sMap, fundingList: shortF, exitSpec: E3, feeRtPct: 0.40, slOvershootPct: 2.0, packMarks: true }) });
        uhStress.push({ sym: p.shortSym, split: p.split, ...simulateShortContiguous1m({ entryTs: p.entryTs, m1Map: sMap, fundingList: shortF, exitSpec: E3, feeRtPct: 0.80, slOvershootPct: 4.0, packMarks: true }) });
      }
    }
    slices.clear(); fundBySym.clear();
    return { outBase, outStress, uhBase, uhStress };
  }

  // Run each group cleanly one at a time so peak RSS stays < 500MB!
  const gM2 = await extractAndRunGroup('M2_RV_BETA_PAIR', m2BetaPairs, { isBtcHedge: false, delayMinStress: 1, delayLeg: 'SHORT', alsoUnhedgedShort: true });
  const gRaw = await extractAndRunGroup('C2_RV_RAW_RANK_PAIR', c2RawPairs, { isBtcHedge: false, delayMinStress: 1, delayLeg: 'SHORT' });
  const gRnd = await extractAndRunGroup('C2_RV_RAND_PAIR', c2RandPairs, { isBtcHedge: false, delayMinStress: 1, delayLeg: 'SHORT' });
  const gM3A2 = await extractAndRunGroup('M3_A2_BTC_HEDGED', a2LegList, { isBtcHedge: true, delayMinStress: 15, delayLeg: 'LONG' });
  const m3RvList = m2BetaPairs.map((p) => ({ entryTs: p.entryTs, split: p.split, longSym: 'BTCUSDT', shortSym: p.shortSym }));
  const gM3Rv = await extractAndRunGroup('M3_RV_SHORT_BTC_HEDGED', m3RvList, { isBtcHedge: true, delayMinStress: 15, delayLeg: 'LONG' });

  const m2m3Summary = {
    arms: [
      summarizeSeries('M2_RV_BETA_PAIR', gM2.outBase, gM2.outStress, gRnd.outBase, monthRegimes, emaMap, { isPair: true, enforceUniqueSym: false }),
      summarizeSeries('C2_RV_RAW_RANK_PAIR', gRaw.outBase, gRaw.outStress, gRnd.outBase, monthRegimes, emaMap, { isPair: true, enforceUniqueSym: false }),
      summarizeSeries('C2_RV_RAND_PAIR', gRnd.outBase, gRnd.outStress, null, monthRegimes, emaMap, { isPair: true, enforceUniqueSym: false }),
      summarizeSeries('C2_RV_UNHEDGED_SHORT', gM2.uhBase, gM2.uhStress, null, monthRegimes, emaMap, { isPair: false, enforceUniqueSym: true }),
      summarizeSeries('M3_A2_BTC_HEDGED_15M', gM3A2.outBase, gM3A2.outStress, null, monthRegimes, emaMap, { isPair: true, enforceUniqueSym: true }),
      summarizeSeries('M3_RV_SHORT_BTC_HEDGED_15M', gM3Rv.outBase, gM3Rv.outStress, null, monthRegimes, emaMap, { isPair: true, enforceUniqueSym: false }),
    ],
  };
  await fs.writeFile(path.join(OUT_DIR, 'sl3_stage3_pairs.json'), JSON.stringify(m2m3Summary, null, 2));

  const summary = {
    generatedAt: new Date().toISOString(),
    preregId: 'PREREG_SHORT_LAB_R3',
    cutoffMs: CUTOFF_MS,
    archiveLabel: 'DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH',
    elapsedSec: r2((Date.now() - tStart) / 1000),
    btcHedgeCaveat: 'BTC_HEDGE_15M_ONLY_NO_1M_CACHE (stress delay = +15m conservative)',
    m1ParityCheck,
    resourcesEnd: checkResources('END'),
    m1: m1Summary,
    m2m3: m2m3Summary,
  };
  await fs.writeFile(path.join(OUT_DIR, 'sl3_summary.json'), JSON.stringify(summary, null, 2));

  console.log(`\n=== SHORT LAB R3 COMPLETE (${summary.elapsedSec}s) ===`);
  console.log('M1 Parity:', JSON.stringify(m1ParityCheck));
  console.log('M1 MC nulls:', JSON.stringify(m1Summary.mcNulls));
  console.log('\n--- M1 (A2 + Slow BTC EMA20/50, Single-Leg 5% Gross Slot) ---');
  for (const r of m1Summary.arms) {
    const s = r.standalone, p = r.portfolio;
    console.log(`${r.armId.padEnd(24)} n=${String(s.executed).padStart(4)} wr=${String(s.wrPct).padStart(5)}% px=${String(s.priceOnlyAvgPct).padStart(6)}% fn=${String(s.fundingAvgPct).padStart(6)}% net=${String(s.netAvgPct).padStart(6)}% s2x=${String(s.stressAvgPct).padStart(6)}% ci=[${s.dateBlockCi95?.join(',')}] top5=${String(s.top5Removed.avgNetPct).padStart(6)}% | P:ex=${String(p.executedBeforeKill).padStart(3)} eq=${String(p.finalEq).padStart(7)} dd=${String(p.ddMtmPct).padStart(5)}% k15=${String(p.kill15).padEnd(5)} ex10=${p.ex10FinalEq} hld=${r.bySplit.HOLDOUT_INT.avgBasePct}% posM=${r.posMonths}`);
  }
  console.log('\n--- M2 & M3 (Dollar-Neutral Pairs & BTC-Hedged Shorts, Equal 5% Gross Slot) ---');
  for (const r of m2m3Summary.arms) {
    const s = r.standalone, p = r.portfolio;
    console.log(`${r.armId.padEnd(27)} n=${String(s.executed).padStart(4)} wr=${String(s.wrPct).padStart(5)}% px=${String(s.priceOnlyAvgPct).padStart(6)}% L=${String(s.longPriceAvgPct??'-').padStart(6)} S=${String(s.shortPriceAvgPct??'-').padStart(6)} fn=${String(s.fundingAvgPct).padStart(6)}% net=${String(s.netAvgPct).padStart(6)}% s2x=${String(s.stressAvgPct).padStart(6)}% ci=[${s.dateBlockCi95?.join(',')}] top5=${String(s.top5Removed.avgNetPct).padStart(6)}% | P:ex=${String(p.executedBeforeKill).padStart(4)} eq=${String(p.finalEq).padStart(7)} dd=${String(p.ddMtmPct).padStart(5)}% k15=${String(p.kill15).padEnd(5)} ex10=${p.ex10FinalEq} hld=${r.bySplit.HOLDOUT_INT.avgBasePct}% posM=${r.posMonths}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
