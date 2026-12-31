/**
 * sl5_run_queued.mjs — Queued Bounded Streaming Runner for Short Lab R5
 *
 * SAFETY GUARD:
 *   DO NOT launch while Strong Long R3 or any other heavy replay is running!
 *   Requires explicit `--headroom-verified` flag AND verifies:
 *     - No competing heavy lab process in `ps -axo pid,command`
 *     - Free disk >= 5 GiB
 *     - Strict pre-cutoff enforcement (`CUTOFF_MS = 1798547280000`)
 *     - Zero network calls, zero edits outside `short_lab_r5/results/`
 *
 * Usage (ONLY after Strong Long R3 exits and host headroom is rechecked):
 *   nice -n 15 node --max-old-space-size=512 research/vanilla_timing_lab/short_lab_r5/sl5_run_queued.mjs --headroom-verified
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isExcludedResMomSymbol } from '../../../src/backtest/shadowWalletResMom.js';
import {
  CUTOFF_MS,
  HOUR,
  DAY,
  CUMULATIVE_TRIALS_R5,
  r2,
  r3,
  pct,
  mean,
  median,
  assertPreCutoff,
  makeRng,
  laggedMeanStd,
  normalizeOkxFlowCausal,
  normalizeUtcFlowCausal,
  parseFunding,
  simulateShortBars,
  simulatePortfolioR5,
  exBest5Pct,
  exTop10CoinsEq,
} from './sl5_harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(HERE, 'results');
const CACHE_ROOT = path.join(os.homedir(), 'token_scanner_cache');
const FRONTIER_ROOT = path.join(CACHE_ROOT, 'frontier_data');
const FUNDING_DIR = path.join(CACHE_ROOT, 'mega_7y', 'funding');
const PREREG = JSON.parse(fs.readFileSync(path.join(HERE, 'PREREG_SHORT_LAB_R5.json'), 'utf8'));

const PORT_OPTS = { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15.0 };
const BASE_COSTS = { feeRtPct: 0.40, slOvershootPct: 2.0 };
const STRESS_COSTS = { feeRtPct: 0.80, slOvershootPct: 4.0 };
const MC_DRAWS = 200;
const BOOT_DRAWS = 1000;
const BONFERRONI_Z = PREREG.cumulativeMultiplicity.bonferroniZAdj;
const MIN_FREE_DISK_BYTES = 5 * 1024 * 1024 * 1024;
const RSS_ABORT_MB = 768;

const COMPETING_PATTERNS = [
  'run_long_lab_r3',
  'run_long_lab_r2',
  'sl4_run',
  'sl3_run',
  'sl2_18m',
  'sl2_run',
];

function checkGuards(argv) {
  if (!argv.includes('--headroom-verified')) {
    console.error('REFUSED: Missing required --headroom-verified flag. Do not launch while Strong Long R3 runs.');
    process.exit(2);
  }
  const psOut = execFileSync('ps', ['-axo', 'pid,command'], { encoding: 'utf8' });
  const myPid = String(process.pid);
  for (const line of psOut.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const pid = trimmed.split(/\s+/)[0];
    if (pid === myPid) continue;
    for (const pat of COMPETING_PATTERNS) {
      if (trimmed.includes(pat)) {
        console.error(`REFUSED: Competing heavy process detected (${pat}): ${trimmed}`);
        process.exit(3);
      }
    }
  }
  const st = fs.statfsSync(HERE);
  const freeBytes = Number(st.bavail) * Number(st.bsize);
  if (freeBytes < MIN_FREE_DISK_BYTES) {
    console.error(`REFUSED: Low free disk (${(freeBytes / (1024 ** 3)).toFixed(2)} GiB < 5.00 GiB).`);
    process.exit(4);
  }
  return { freeGiB: r2(freeBytes / (1024 ** 3)) };
}

function checkRss(stage) {
  const rssMb = process.memoryUsage().rss / (1024 * 1024);
  if (rssMb > RSS_ABORT_MB) {
    throw new Error(`RSS_ABORT(${stage}): ${rssMb.toFixed(1)} MB > ${RSS_ABORT_MB} MB`);
  }
  return r2(rssMb);
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  if (stat.size <= 2) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function loadFundingMap(sym) {
  const raw = readJsonIfExists(path.join(FUNDING_DIR, `${sym}.json`));
  if (!raw) return [];
  return parseFunding(raw).filter((f) => f.ts < CUTOFF_MS);
}

function msOf(iso) {
  return Date.parse(iso);
}

function classifySplitH1(entryTs) {
  if (entryTs >= msOf('2021-02-01T00:00:00.000Z') && entryTs < msOf('2024-01-01T00:00:00.000Z')) return 'TRAIN';
  if (entryTs >= msOf('2024-01-08T00:00:00.000Z') && entryTs < msOf('2025-07-01T00:00:00.000Z')) return 'DEV';
  if (entryTs >= msOf('2025-07-08T00:00:00.000Z') && entryTs < msOf('2026-12-01T00:00:00.000Z')) return 'HOLDOUT_INT';
  return 'PURGE_OR_WARMUP';
}

function classifySplitH2(entryTs) {
  if (entryTs >= msOf('2026-04-01T00:00:00.000Z') && entryTs < msOf('2026-07-01T00:00:00.000Z')) return 'TRAIN';
  if (entryTs >= msOf('2026-07-08T00:00:00.000Z') && entryTs < msOf('2026-09-01T00:00:00.000Z')) return 'DEV';
  if (entryTs >= msOf('2026-09-08T00:00:00.000Z') && entryTs < msOf('2026-11-30T00:00:00.000Z')) return 'HOLDOUT_INT';
  return 'PURGE_OR_WARMUP';
}

function volTier3(v) {
  if (!Number.isFinite(v)) return 'U';
  if (v < 0.03) return 'L';
  if (v < 0.07) return 'M';
  return 'H';
}

function btcRegimeLabel(retVal, thresh = 0.02) {
  if (!Number.isFinite(retVal)) return 'U';
  if (retVal <= -thresh) return 'DN';
  if (retVal >= thresh) return 'UP';
  return 'FL';
}

function dayBlockBootstrap(trades, seed) {
  const exec = trades.filter((t) => t.status === 'EXECUTED');
  if (!exec.length) return { clusters: 0, ci95: [null, null], tStat: null, beatsBonferroni: false };
  const byDay = new Map();
  for (const t of exec) {
    const d = Math.floor(t.entryTs / DAY) * DAY;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(t.netPct);
  }
  const clusters = [...byDay.values()].map((arr) => mean(arr));
  const k = clusters.length;
  if (k < 2) return { clusters: k, ci95: [null, null], tStat: null, beatsBonferroni: false };
  const mu = mean(clusters);
  const varSum = clusters.reduce((s, x) => s + (x - mu) ** 2, 0);
  const sd = Math.sqrt(varSum / (k - 1));
  const tStat = sd > 1e-12 ? (mu / (sd / Math.sqrt(k))) : null;

  const rng = makeRng(seed);
  const boot = new Float64Array(BOOT_DRAWS);
  for (let b = 0; b < BOOT_DRAWS; b++) {
    let s = 0;
    for (let i = 0; i < k; i++) s += clusters[Math.floor(rng() * k)];
    boot[b] = s / k;
  }
  boot.sort();
  return {
    clusters: k,
    clusterMeanNetPct: r3(mu),
    ci95: [r3(boot[Math.floor(BOOT_DRAWS * 0.025)]), r3(boot[Math.floor(BOOT_DRAWS * 0.975)])],
    tStat: r2(tStat),
    bonferroniZ: BONFERRONI_Z,
    beatsBonferroni: tStat !== null && tStat >= BONFERRONI_Z,
  };
}

function summarizeArm(armId, rawSignals, simBase, simStress, splitFn, mcStats, seed) {
  const execB = simBase.filter((t) => t.status === 'EXECUTED');
  const execS = simStress.filter((t) => t.status === 'EXECUTED');
  const censored = simBase.filter((t) => t.status === 'CENSORED_GAP').length;
  const noFill = simBase.filter((t) => t.status === 'NO_FILL_MISSING_ENTRY').length;
  const unvFund = execB.filter((t) => !t.fundingVerified).length;

  const portB = simulatePortfolioR5(simBase, PORT_OPTS);
  const portS = simulatePortfolioR5(simStress, PORT_OPTS);
  const ex10B = exTop10CoinsEq(simBase, PORT_OPTS);
  const ex10S = exTop10CoinsEq(simStress, PORT_OPTS);
  const ex5B = exBest5Pct(simBase);
  const ex5S = exBest5Pct(simStress);
  const wins = execB.filter((t) => t.netPct > 0);
  const losses = execB.filter((t) => t.netPct <= 0);
  const gw = wins.reduce((s, t) => s + t.netPct, 0);
  const gl = losses.reduce((s, t) => s + Math.abs(t.netPct), 0);

  const bySplit = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT', 'PURGE_OR_WARMUP']) {
    const sb = execB.filter((t) => splitFn(t.entryTs) === sp);
    const ss = execS.filter((t) => splitFn(t.entryTs) === sp);
    bySplit[sp] = {
      n: sb.length,
      avgNetPct: r3(mean(sb.map((x) => x.netPct))),
      avgPriceOnlyPct: r3(mean(sb.map((x) => x.priceOnlyPct))),
      avgFundingPct: r3(mean(sb.map((x) => x.fundingPct))),
      s2xAvgNetPct: r3(mean(ss.map((x) => x.netPct))),
      wrPct: pct(sb.filter((x) => x.netPct > 0).length, sb.length),
    };
  }

  return {
    armId,
    rawSignals: rawSignals.length,
    executed: execB.length,
    censoredGap: censored,
    noFillMissingEntry: noFill,
    unverifiedFunding: unvFund,
    wrPct: pct(wins.length, execB.length),
    pctPF: gl > 0 ? r2(gw / gl) : (gw > 0 ? 99 : null),
    base: {
      avgPriceOnlyPct: r3(mean(execB.map((x) => x.priceOnlyPct))),
      avgFundingPct: r3(mean(execB.map((x) => x.fundingPct))),
      feeRtPct: BASE_COSTS.feeRtPct,
      avgNetPct: r3(mean(execB.map((x) => x.netPct))),
      medNetPct: r3(median(execB.map((x) => x.netPct))),
      exBest5Pct: ex5B,
      portfolio: { executed: portB.executed, finalEq: portB.finalEq, ddMtmPct: portB.ddMtmPct, kill15: portB.kill15, killAtIso: portB.killAtIso, dollarPF: portB.dollarPF, exTop10Eq: ex10B },
    },
    stress2x: {
      feeRtPct: STRESS_COSTS.feeRtPct,
      slOvershootPct: STRESS_COSTS.slOvershootPct,
      avgNetPct: r3(mean(execS.map((x) => x.netPct))),
      exBest5Pct: ex5S,
      portfolio: { executed: portS.executed, finalEq: portS.finalEq, ddMtmPct: portS.ddMtmPct, kill15: portS.kill15, killAtIso: portS.killAtIso, dollarPF: portS.dollarPF, exTop10Eq: ex10S },
    },
    bySplit,
    matchedRandomControl: mcStats,
    dayBlockBootstrap: dayBlockBootstrap(simBase, seed),
  };
}

function runMatchedMc(signals, realAvgNetPct, candidatePoolByEntryTs, getTierKey, simulateCand, seed) {
  if (!signals.length) return { draws: MC_DRAWS, exactMatchPct: null, mcMeanNetPct: null, mcP5: null, mcP95: null, pBeatsMc: null, alphaVsMcPct: null };
  const rng = makeRng(seed);
  const simCache = new Map();
  const simOne = (sym, entryTs) => {
    const k = `${sym}|${entryTs}`;
    if (!simCache.has(k)) simCache.set(k, simulateCand(sym, entryTs));
    return simCache.get(k);
  };

  let exactMatches = 0;
  const pickLists = signals.map((sig) => {
    const pool = candidatePoolByEntryTs.get(sig.entryTs) || [];
    const others = pool.filter((c) => c.sym !== sig.sym);
    const exact = others.filter((c) => getTierKey(c) === getTierKey(sig));
    if (exact.length > 0) { exactMatches++; return exact; }
    const loose = others.filter((c) => c.volTier === sig.volTier);
    return loose.length > 0 ? loose : others;
  });

  const drawMeans = [];
  for (let d = 0; d < MC_DRAWS; d++) {
    let sum = 0, cnt = 0;
    for (let i = 0; i < pickLists.length; i++) {
      const list = pickLists[i];
      if (!list.length) continue;
      const chosen = list[Math.floor(rng() * list.length)];
      const tr = simOne(chosen.sym, signals[i].entryTs);
      if (tr && tr.status === 'EXECUTED') { sum += tr.netPct; cnt++; }
    }
    if (cnt > 0) drawMeans.push(sum / cnt);
  }
  drawMeans.sort((a, b) => a - b);
  const mcMean = mean(drawMeans);
  const beats = drawMeans.filter((x) => realAvgNetPct !== null && realAvgNetPct > x).length;
  return {
    draws: drawMeans.length,
    exactMatchPct: pct(exactMatches, signals.length),
    mcMeanNetPct: r3(mcMean),
    mcP5: drawMeans.length ? r3(drawMeans[Math.floor(drawMeans.length * 0.05)]) : null,
    mcP95: drawMeans.length ? r3(drawMeans[Math.floor(drawMeans.length * 0.95)]) : null,
    pBeatsMc: pct(beats, drawMeans.length),
    alphaVsMcPct: realAvgNetPct !== null && mcMean !== null ? r3(realAvgNetPct - mcMean) : null,
  };
}

function buildBtcReturnMap(barMap, stepMs, lookbackBars) {
  const out = new Map();
  for (const [ts, bar] of barMap.entries()) {
    const prev = barMap.get(ts - lookbackBars * stepMs);
    if (prev && prev[3] > 0 && bar[3] > 0) out.set(ts, (bar[3] - prev[3]) / prev[3]);
  }
  return out;
}

function runH1A() {
  const premDir = path.join(FRONTIER_ROOT, 'l10_premium_1h');
  const perpDir = path.join(FRONTIER_ROOT, 'l10_perp_flow_1h');
  const startTs = msOf('2021-01-01T00:00:00.000Z');
  const endTs = msOf('2026-11-30T23:00:00.000Z');
  const nBars = Math.floor((endTs - startTs) / HOUR) + 1;

  // Load BTCUSDT separately for BTC 4h regime (never trade BTC through alt filter)
  const btcPerpRaw = readJsonIfExists(path.join(perpDir, 'BTCUSDT.json')) || [];
  const btcBarMap = new Map();
  for (const r of btcPerpRaw) {
    if (r[0] < CUTOFF_MS && r[0] >= startTs && r[0] <= endTs) btcBarMap.set(r[0], [r[1], r[2], r[3], r[4]]);
  }
  const btc4hRet = buildBtcReturnMap(btcBarMap, HOUR, 4);

  const syms = fs.readdirSync(premDir).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => s !== 'BTCUSDT').sort();
  const dataBySym = new Map();
  const poolByEntryTs = new Map();
  const signals = [];

  for (const sym of syms) {
    const premRaw = readJsonIfExists(path.join(premDir, `${sym}.json`)) || [];
    const perpRaw = readJsonIfExists(path.join(perpDir, `${sym}.json`)) || [];
    const funding = loadFundingMap(sym);
    const premArr = new Float64Array(nBars);
    premArr.fill(NaN);
    for (const r of premRaw) {
      if (r[0] >= startTs && r[0] <= endTs && r[0] < CUTOFF_MS && Number.isFinite(r[4])) {
        const idx = Math.round((r[0] - startTs) / HOUR);
        if (idx >= 0 && idx < nBars) premArr[idx] = r[4];
      }
    }
    const barMap = new Map();
    for (const r of perpRaw) {
      if (r[0] >= startTs && r[0] <= endTs && r[0] < CUTOFF_MS) {
        barMap.set(r[0], [r[1], r[2], r[3], r[4]]);
      }
    }
    dataBySym.set(sym, { barMap, funding });

    let lastSigIdx = -999;
    const minStartIdx = Math.ceil((msOf('2021-02-01T00:00:00.000Z') - startTs) / HOUR);
    for (let idx = minStartIdx; idx < nBars - 1; idx++) {
      const ts = startTs + idx * HOUR;
      const entryTs = ts + HOUR;
      if (entryTs >= CUTOFF_MS) break;
      const curBar = barMap.get(ts);
      const nextBar = barMap.get(entryTs);
      if (!curBar || !nextBar || !(curBar[0] > 0 && nextBar[0] > 0)) continue;

      // Trailing 24h volatility proxy strictly <= ts
      let hi24 = -Infinity, lo24 = Infinity;
      for (let j = idx - 23; j <= idx; j++) {
        const b = barMap.get(startTs + j * HOUR);
        if (b) { if (b[1] > hi24) hi24 = b[1]; if (b[2] < lo24) lo24 = b[2]; }
      }
      const vol24 = Number.isFinite(hi24) && lo24 > 0 ? (hi24 - lo24) / lo24 : NaN;
      const vTier = volTier3(vol24);
      const btcReg = btcRegimeLabel(btc4hRet.get(ts), 0.02);
      if (!poolByEntryTs.has(entryTs)) poolByEntryTs.set(entryTs, []);
      poolByEntryTs.get(entryTs).push({ sym, volTier: vTier, btcReg });

      if (idx - lastSigIdx < 48) continue;
      const premCur = premArr[idx];
      const premPrev = premArr[idx - 1];
      if (!Number.isFinite(premCur) || !Number.isFinite(premPrev)) continue;
      const stats = laggedMeanStd(premArr, idx, 720, Math.ceil(720 * 0.8));
      if (!stats) continue;

      // Strictly prior 12h arm check (idx-12 .. idx-1)
      let armed = false, peakPrem = -Infinity;
      for (let j = Math.max(0, idx - 12); j < idx; j++) {
        const pj = premArr[j];
        if (!Number.isFinite(pj)) continue;
        const zj = (pj - stats.mu) / stats.sd;
        if (zj >= 2.0 && pj > 0.0002) {
          armed = true;
          if (pj > peakPrem) peakPrem = pj;
        }
      }
      if (!armed) continue;

      const collapse = premCur <= peakPrem - 0.5 * stats.sd && premCur < premPrev && curBar[3] < curBar[0];
      if (!collapse) continue;

      assertPreCutoff(entryTs, 'H1A_entryTs');
      lastSigIdx = idx;
      signals.push({ sym, decisionTs: ts + HOUR, entryTs, volTier: vTier, btcReg, peakPrem: r3(peakPrem * 100), premCur: r3(premCur * 100) });
    }
  }

  const simBase = signals.map((s) => {
    const d = dataBySym.get(s.sym);
    return { sym: s.sym, ...simulateShortBars({ entryTs: s.entryTs, barAt: (t) => d.barMap.get(t), stepMs: HOUR, holdBars: 48, slFrac: 0.15, fundingList: d.funding, ...BASE_COSTS }) };
  });
  const simStress = signals.map((s) => {
    const d = dataBySym.get(s.sym);
    return { sym: s.sym, ...simulateShortBars({ entryTs: s.entryTs, barAt: (t) => d.barMap.get(t), stepMs: HOUR, holdBars: 48, slFrac: 0.15, fundingList: d.funding, ...STRESS_COSTS }) };
  });
  const realAvg = mean(simBase.filter((t) => t.status === 'EXECUTED').map((t) => t.netPct));
  const mc = runMatchedMc(
    signals, realAvg, poolByEntryTs,
    (x) => `${x.volTier}|${x.btcReg}`,
    (sym, entryTs) => { const d = dataBySym.get(sym); return simulateShortBars({ entryTs, barAt: (t) => d.barMap.get(t), stepMs: HOUR, holdBars: 48, slFrac: 0.15, fundingList: d.funding, ...BASE_COSTS }); },
    5101
  );
  const res = summarizeArm('H1A_L10_PREM_COLLAPSE_1H', signals, simBase, simStress, classifySplitH1, mc, 5102);
  res.universe = { tradeableAlts: syms.length, btcLoadedSeparately: true, span: '2021-02..2026-11-30', resolution: 'DIAGNOSTIC_LOWER_RES_1H' };
  return res;
}

function buildDailyPoolTiers(syms, barMapBySym, dayTsList) {
  // Precompute trailing 30d qv & 14d range volatility tiers per (dayTs, sym) strictly causally (<= dayTs)
  const qvByDay = new Map();
  const volByDaySym = new Map();
  for (const sym of syms) {
    const bMap = barMapBySym.get(sym);
    for (const ts of dayTsList) {
      if (!bMap.has(ts)) continue;
      let qSum = 0, qCnt = 0, vSum = 0, vCnt = 0;
      for (let k = 0; k < 30; k++) {
        const b = bMap.get(ts - k * DAY);
        if (!b) continue;
        if (Number.isFinite(b[4]) && b[4] > 0) { qSum += b[4]; qCnt++; }
        if (k < 14 && b[2] > 0) { vSum += (b[1] - b[2]) / b[2]; vCnt++; }
      }
      if (qCnt >= 10) {
        if (!qvByDay.has(ts)) qvByDay.set(ts, []);
        qvByDay.get(ts).push([sym, qSum / qCnt]);
      }
      if (vCnt >= 5) volByDaySym.set(`${ts}|${sym}`, volTier3(vSum / vCnt));
    }
  }
  const liqTierMap = new Map();
  for (const [ts, arr] of qvByDay.entries()) {
    arr.sort((a, b) => a[1] - b[1]);
    const n = arr.length;
    for (let i = 0; i < n; i++) {
      const q = i < n / 3 ? 'Q1' : (i < (2 * n) / 3 ? 'Q2' : 'Q3');
      liqTierMap.set(`${ts}|${arr[i][0]}`, q);
    }
  }
  return { liqTierMap, volByDaySym };
}

function runH1B() {
  const premDir = path.join(FRONTIER_ROOT, 't85_prem_1d');
  const perpDir = path.join(FRONTIER_ROOT, 't85_perp_1d');
  const startTs = msOf('2021-01-01T00:00:00.000Z');
  const endTs = msOf('2026-11-30T00:00:00.000Z');
  const nDays = Math.round((endTs - startTs) / DAY) + 1;
  const dayTsList = [];
  for (let i = 0; i < nDays; i++) dayTsList.push(startTs + i * DAY);

  const btcRaw = readJsonIfExists(path.join(perpDir, 'BTCUSDT.json')) || [];
  const btcMap = new Map();
  for (const r of btcRaw) if (r[0] < CUTOFF_MS) btcMap.set(r[0], [r[1], r[2], r[3], r[4]]);
  const btc1dRet = buildBtcReturnMap(btcMap, DAY, 1);

  const allSyms = fs.readdirSync(premDir).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).sort();
  const syms = allSyms.filter((s) => s !== 'BTCUSDT' && !isExcludedResMomSymbol(s) && fs.existsSync(path.join(FUNDING_DIR, `${s}.json`)));
  const premArrBySym = new Map();
  const barMapBySym = new Map();
  const fundBySym = new Map();

  for (const sym of syms) {
    const premRaw = readJsonIfExists(path.join(premDir, `${sym}.json`)) || [];
    const perpRaw = readJsonIfExists(path.join(perpDir, `${sym}.json`)) || [];
    const premArr = new Float64Array(nDays);
    premArr.fill(NaN);
    for (const r of premRaw) {
      if (r[0] >= startTs && r[0] <= endTs && r[0] < CUTOFF_MS && Number.isFinite(r[1])) {
        const idx = Math.round((r[0] - startTs) / DAY);
        if (idx >= 0 && idx < nDays) premArr[idx] = r[1];
      }
    }
    const bMap = new Map();
    for (const r of perpRaw) {
      if (r[0] >= startTs && r[0] <= endTs && r[0] < CUTOFF_MS) bMap.set(r[0], [r[1], r[2], r[3], r[4], r[5]]);
    }
    premArrBySym.set(sym, premArr);
    barMapBySym.set(sym, bMap);
    fundBySym.set(sym, loadFundingMap(sym));
  }

  const { liqTierMap, volByDaySym } = buildDailyPoolTiers(syms, barMapBySym, dayTsList);
  const poolByEntryTs = new Map();
  const signals = [];
  const minStartIdx = Math.round((msOf('2021-02-01T00:00:00.000Z') - startTs) / DAY);

  for (const sym of syms) {
    const premArr = premArrBySym.get(sym);
    const bMap = barMapBySym.get(sym);
    let lastSigIdx = -999;
    for (let idx = minStartIdx; idx < nDays - 1; idx++) {
      const ts = dayTsList[idx];
      const entryTs = ts + DAY;
      if (entryTs >= CUTOFF_MS) break;
      const curBar = bMap.get(ts);
      const nextBar = bMap.get(entryTs);
      if (!curBar || !nextBar || !(curBar[0] > 0 && nextBar[0] > 0)) continue;
      const liqTier = liqTierMap.get(`${ts}|${sym}`) || 'U';
      const volTier = volByDaySym.get(`${ts}|${sym}`) || 'U';
      const btcReg = btcRegimeLabel(btc1dRet.get(ts), 0.03);
      if (!poolByEntryTs.has(entryTs)) poolByEntryTs.set(entryTs, []);
      poolByEntryTs.get(entryTs).push({ sym, liqTier, volTier, btcReg });

      if (idx - lastSigIdx < 5) continue;
      const premCur = premArr[idx];
      const premPrev = premArr[idx - 1];
      if (!Number.isFinite(premCur) || !Number.isFinite(premPrev)) continue;
      const stats = laggedMeanStd(premArr, idx, 30, 24);
      if (!stats) continue;

      let armed = false, peakPrem = -Infinity;
      for (let j = Math.max(0, idx - 3); j < idx; j++) {
        const pj = premArr[j];
        if (!Number.isFinite(pj)) continue;
        const zj = (pj - stats.mu) / stats.sd;
        if (zj >= 2.0 && pj > 0.0005) {
          armed = true;
          if (pj > peakPrem) peakPrem = pj;
        }
      }
      if (!armed) continue;
      if (!(premCur <= peakPrem - 0.5 * stats.sd && premCur < premPrev && curBar[3] < curBar[0])) continue;

      assertPreCutoff(entryTs, 'H1B_entryTs');
      lastSigIdx = idx;
      signals.push({ sym, decisionTs: entryTs, entryTs, liqTier, volTier, btcReg });
    }
  }

  const simBase = signals.map((s) => {
    const bMap = barMapBySym.get(s.sym);
    return { sym: s.sym, ...simulateShortBars({ entryTs: s.entryTs, barAt: (t) => bMap.get(t), stepMs: DAY, holdBars: 5, slFrac: 0.15, fundingList: fundBySym.get(s.sym), ...BASE_COSTS }) };
  });
  const simStress = signals.map((s) => {
    const bMap = barMapBySym.get(s.sym);
    return { sym: s.sym, ...simulateShortBars({ entryTs: s.entryTs, barAt: (t) => bMap.get(t), stepMs: DAY, holdBars: 5, slFrac: 0.15, fundingList: fundBySym.get(s.sym), ...STRESS_COSTS }) };
  });
  const realAvg = mean(simBase.filter((t) => t.status === 'EXECUTED').map((t) => t.netPct));
  const mc = runMatchedMc(
    signals, realAvg, poolByEntryTs,
    (x) => `${x.liqTier}|${x.volTier}|${x.btcReg}`,
    (sym, entryTs) => { const bMap = barMapBySym.get(sym); return simulateShortBars({ entryTs, barAt: (t) => bMap.get(t), stepMs: DAY, holdBars: 5, slFrac: 0.15, fundingList: fundBySym.get(sym), ...BASE_COSTS }); },
    5201
  );
  const res = summarizeArm('H1B_T85_PREM_COLLAPSE_1D', signals, simBase, simStress, classifySplitH1, mc, 5202);
  res.universe = { tradeableAlts: syms.length, btcLoadedSeparately: true, span: '2021-02..2026-11-30', resolution: 'DIAGNOSTIC_LOWER_RES_1D' };
  return res;
}

function runH2() {
  const mvDir = path.join(FRONTIER_ROOT, 'multivenue_1d');
  const perpDir = path.join(FRONTIER_ROOT, 'all697_perp_1d');
  const startTs = msOf('2026-04-01T00:00:00.000Z');
  const endTs = msOf('2026-11-29T00:00:00.000Z');
  const nDays = Math.round((endTs - startTs) / DAY) + 1;
  const dayTsList = [];
  for (let i = 0; i < nDays; i++) dayTsList.push(startTs + i * DAY);
  // Load 30d warmup prior to 2026-04-01 for tier computation
  const tierDayTsList = [];
  for (let ts = startTs - 30 * DAY; ts <= endTs; ts += DAY) tierDayTsList.push(ts);

  const btcRaw = readJsonIfExists(path.join(perpDir, 'BTCUSDT.json')) || [];
  const btcMap = new Map();
  for (const r of btcRaw) if (r[0] < CUTOFF_MS) btcMap.set(r[0], [r[1], r[2], r[3], r[4]]);
  const btc1dRet = buildBtcReturnMap(btcMap, DAY, 1);

  const files = fs.readdirSync(mvDir).filter((f) => f.endsWith('.json'));
  const sets = { bspot: new Set(), gate: new Set(), okx: new Set() };
  for (const f of files) {
    const stat = fs.statSync(path.join(mvDir, f));
    if (stat.size <= 2) continue;
    if (f.startsWith('bspot_')) sets.bspot.add(f.slice(6, -5));
    else if (f.startsWith('gate_')) sets.gate.add(f.slice(5, -5));
    else if (f.startsWith('okx_')) sets.okx.add(f.slice(4, -5));
  }
  const commonSyms = [...sets.bspot]
    .filter((s) => sets.gate.has(s) && sets.okx.has(s) && s !== 'BTCUSDT' && !isExcludedResMomSymbol(s) && fs.existsSync(path.join(perpDir, `${s}.json`)))
    .sort();

  const barMapBySym = new Map();
  const fundBySym = new Map();
  const flowBySym = new Map();

  for (const sym of commonSyms) {
    const perpRaw = readJsonIfExists(path.join(perpDir, `${sym}.json`)) || [];
    const bMap = new Map();
    for (const r of perpRaw) {
      if (r[0] >= startTs - 35 * DAY && r[0] <= endTs + 7 * DAY && r[0] < CUTOFF_MS) {
        bMap.set(r[0], [r[1], r[2], r[3], r[4], r[5], r[7]]); // o,h,l,c,qv,tbQv
      }
    }
    barMapBySym.set(sym, bMap);
    fundBySym.set(sym, loadFundingMap(sym));
    flowBySym.set(sym, {
      bspot: normalizeUtcFlowCausal(readJsonIfExists(path.join(mvDir, `bspot_${sym}.json`)), 'BSPOT'),
      gate: normalizeUtcFlowCausal(readJsonIfExists(path.join(mvDir, `gate_${sym}.json`)), 'GATE'),
      okx: normalizeOkxFlowCausal(readJsonIfExists(path.join(mvDir, `okx_${sym}.json`))),
    });
  }

  const { liqTierMap, volByDaySym } = buildDailyPoolTiers(commonSyms, barMapBySym, tierDayTsList);
  const poolByEntryTs = new Map();
  const signals = [];

  for (const sym of commonSyms) {
    const bMap = barMapBySym.get(sym);
    const fl = flowBySym.get(sym);
    let lastSigIdx = -999;
    for (let idx = 0; idx < nDays; idx++) {
      const ts = dayTsList[idx];
      const availTs = ts + DAY; // Decision & next-day open boundary!
      if (availTs >= CUTOFF_MS) break;
      const curBar = bMap.get(ts);
      const nextBar = bMap.get(availTs);
      if (!curBar || !nextBar || !(curBar[0] > 0 && nextBar[0] > 0 && curBar[4] > 0)) continue;

      const bPerp = (2 * curBar[5] - curBar[4]) / curBar[4];
      const bSpot = fl.bspot.get(availTs);
      const gate = fl.gate.get(availTs);
      const okx = fl.okx.get(availTs);
      if (![bPerp, bSpot, gate, okx].every(Number.isFinite)) continue;

      const liqTier = liqTierMap.get(`${ts}|${sym}`) || 'U';
      const volTier = volByDaySym.get(`${ts}|${sym}`) || 'U';
      const btcReg = btcRegimeLabel(btc1dRet.get(ts), 0.03);
      if (!poolByEntryTs.has(availTs)) poolByEntryTs.set(availTs, []);
      poolByEntryTs.get(availTs).push({ sym, liqTier, volTier, btcReg });

      if (idx - lastSigIdx < 5) continue;
      const condCrossPerp = bPerp >= 0.08 && gate <= -0.05 && okx <= -0.05;
      const condPerpSpot = (bPerp + gate) / 2 >= 0.08 && bSpot <= -0.08;
      if (!(condCrossPerp || condPerpSpot)) continue;

      const [o, h, l, c] = curBar;
      const upperWick = h > l ? (h - Math.max(o, c)) / (h - l) : 0;
      const stall = c < o || upperWick >= 0.40;
      if (!stall) continue;

      assertPreCutoff(availTs, 'H2_entryTs');
      lastSigIdx = idx;
      signals.push({ sym, decisionTs: availTs, entryTs: availTs, liqTier, volTier, btcReg, triggerBranch: condCrossPerp ? 'CROSS_PERP' : 'PERP_VS_SPOT' });
    }
  }

  const simBase = signals.map((s) => {
    const bMap = barMapBySym.get(s.sym);
    return { sym: s.sym, ...simulateShortBars({ entryTs: s.entryTs, barAt: (t) => bMap.get(t), stepMs: DAY, holdBars: 5, slFrac: 0.15, fundingList: fundBySym.get(s.sym), ...BASE_COSTS }) };
  });
  const simStress = signals.map((s) => {
    const bMap = barMapBySym.get(s.sym);
    return { sym: s.sym, ...simulateShortBars({ entryTs: s.entryTs, barAt: (t) => bMap.get(t), stepMs: DAY, holdBars: 5, slFrac: 0.15, fundingList: fundBySym.get(s.sym), ...STRESS_COSTS }) };
  });
  const realAvg = mean(simBase.filter((t) => t.status === 'EXECUTED').map((t) => t.netPct));
  const mc = runMatchedMc(
    signals, realAvg, poolByEntryTs,
    (x) => `${x.liqTier}|${x.volTier}|${x.btcReg}`,
    (sym, entryTs) => { const bMap = barMapBySym.get(sym); return simulateShortBars({ entryTs, barAt: (t) => bMap.get(t), stepMs: DAY, holdBars: 5, slFrac: 0.15, fundingList: fundBySym.get(sym), ...BASE_COSTS }); },
    5301
  );
  const res = summarizeArm('H2_MV_FLOW_DIV_1D', signals, simBase, simStress, classifySplitH2, mc, 5302);
  res.universe = { commonSymbols: commonSyms.length, btcExcludedFromTrades: true, span: '2026-04-01..2026-11-29', resolution: 'DIAGNOSTIC_CROSS_VENUE_FLOW_ON_BINANCE_1D' };
  res.branches = {
    CROSS_PERP: signals.filter((s) => s.triggerBranch === 'CROSS_PERP').length,
    PERP_VS_SPOT: signals.filter((s) => s.triggerBranch === 'PERP_VS_SPOT').length,
  };
  return res;
}

function main() {
  const guard = checkGuards(process.argv.slice(2));
  const t0 = Date.now();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log(`[SL5] Guards passed (freeDisk=${guard.freeGiB} GiB). Running H1A -> H1B -> H2 sequentially...`);
  const rssPeak = [];
  const h1a = runH1A(); rssPeak.push(checkRss('H1A'));
  const h1b = runH1B(); rssPeak.push(checkRss('H1B'));
  const h2 = runH2(); rssPeak.push(checkRss('H2'));

  const summary = {
    id: 'SHORT_LAB_R5_SUMMARY',
    generatedAt: new Date().toISOString(),
    elapsedSec: r2((Date.now() - t0) / 1000),
    peakStageRssMb: Math.max(...rssPeak),
    strictCutoffMs: CUTOFF_MS,
    label: PREREG.label,
    cumulativeTotalTrials: CUMULATIVE_TRIALS_R5,
    bonferroniZAdj: BONFERRONI_Z,
    arms: {
      H1A_L10_PREM_COLLAPSE_1H: h1a,
      H1B_T85_PREM_COLLAPSE_1D: h1b,
      H2_MV_FLOW_DIV_1D: h2,
      H3_LIQUIDATION_CASCADES: { status: 'BLOCKED_NO_LIQUIDATION_DATA', reason: 'Zero local forced-liquidation print archives; no OI proxy substituted.' },
    },
  };
  const outPath = path.join(OUT_DIR, 'sl5_summary.json');
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
  console.log(`[SL5] Done in ${summary.elapsedSec}s, peakRSS=${summary.peakStageRssMb} MB -> ${outPath}`);
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) main();
