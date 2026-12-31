/**
 * 01_r32_cycle1_blind_h1_2025_1m.mjs — R32 Cycle 1 (Creative Distinct Microstructure Math!)
 *
 * Dataset: `blind_q1_2025` + `blind_q2_2025` + `blind_2025_06` (`2025-01-01 .. 2025-06-30`, 181d!)
 *   - Genuine closed 1m perp OHLCV + `quote_volume` + `count` (trade count!) + `taker_buy_quote_volume`
 *   - Real funding history (`calc_time,funding_interval_hours,last_funding_rate`)
 *   - ZERO overlap with R24/R25/R26/R27/R28 (`2025-07..2026-12`)! (Note: R20 touched Jan-Jun 2025 only for C6/R20C.)
 *   - Honest disclosures:
 *       * Perp `close` fallback used for settlement marks (`mark1m` absent in H1 zips; logged via `closeFallbackCount`).
 *       * `BTCUSDT` uses lagged closed `btc_2025_h1` 15m (loaded separately, never through `isExcludedLongSym`).
 *       * Breadth `flPct` (-15% / $1M) computed causally from prior closed 1h across all eligible `15m` zips;
 *         missing/thin (<20 coins) hours = `NaN` (NEVER defaulted to `33.3%`!).
 *       * Zero `spot1m` or L2 book -> tests trade-size distribution, Hawkes intensity decay / semi-variance,
 *         and Lo-MacKinlay Variance Ratio `VR(5)` directly from real closed 1m perp data!
 *
 * Engine: `engine_r27_exact.mjs` (fixed `off=0` 5-phase synchronized 1m MTM kill, `priority_hash`, zero stress fallback).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { simTradeExact1m, runExact1mPortfolio, M1, HOUR } from '../long_trigger_lab_r27_engine_fix_and_3040_plan/engine_r27_exact.mjs';
import { CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const OUT_DIR = 'research/vanilla_timing_lab/long_trigger_lab_r32_creative_1m';
fs.mkdirSync(OUT_DIR, { recursive: true });
const C = path.join(os.homedir(), 'token_scanner_cache');
const ZIP_DIRS = [
  path.join(C, 'blind_q1_2025/zips'),
  path.join(C, 'blind_q2_2025/zips'),
  path.join(C, 'blind_2025_06/zips'),
];
const FALLBACK_FUND_DIR = path.join(C, 'archive_2021_2025h1_funding');
const tStart = Date.now();

const T0 = Date.UTC(2025, 0, 1), T_END = Date.UTC(2025, 6, 1);
const MAX_M = Math.round((T_END - T0) / M1); // 260,640 min (181 days)
const MAX_H = Math.ceil(MAX_M / 60) + 4;
const DAYS_SPAN = (T_END - T0) / 86_400_000;
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);

function unzipCsv(zipPath) {
  return execFileSync('unzip', ['-p', zipPath], { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });
}

// Discover all eligible coins with 1m & 15m zips across the 3 H1 2025 zip dirs
const zips1m = new Map();   // sym -> [zipPath...]
const zips15m = new Map();
const zipsFund = new Map();
for (const d of ZIP_DIRS) {
  if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d)) {
    if (!f.endsWith('.zip')) continue;
    let m;
    if ((m = f.match(/^([A-Z0-9]+)-1m-\d{4}-\d{2}\.zip$/))) {
      const s = m[1]; if (isExcludedLongSym(s)) continue;
      (zips1m.get(s) || zips1m.set(s, []).get(s)).push(path.join(d, f));
    } else if ((m = f.match(/^([A-Z0-9]+)-15m-\d{4}-\d{2}\.zip$/))) {
      const s = m[1]; if (isExcludedLongSym(s)) continue;
      (zips15m.get(s) || zips15m.set(s, []).get(s)).push(path.join(d, f));
    } else if ((m = f.match(/^([A-Z0-9]+)-fund-\d{4}-\d{2}\.zip$/))) {
      const s = m[1]; if (isExcludedLongSym(s)) continue;
      (zipsFund.get(s) || zipsFund.set(s, []).get(s)).push(path.join(d, f));
    }
  }
}

// Pass 0: Load BTCUSDT 15m separately (never via isExcludedLongSym!)
const btcLen = Math.ceil(MAX_M / 15) + 200;
const btcC15 = new Float64Array(btcLen).fill(NaN);
const btcDir = path.join(C, 'btc_2025_h1');
if (fs.existsSync(btcDir)) {
  for (const f of fs.readdirSync(btcDir).sort()) {
    if (!f.endsWith('.zip')) continue;
    const txt = unzipCsv(path.join(btcDir, f));
    for (const line of txt.split('\n')) {
      if (!line || line[0] < '0' || line[0] > '9') continue;
      const p = line.split(',');
      const ts = Number(p[0]), cl = Number(p[4]);
      if (!(ts < CUTOFF_MS && cl > 0)) continue;
      const ki = Math.round((ts - T0) / 900_000);
      if (ki >= 0 && ki < btcLen) btcC15[ki] = cl;
    }
  }
}

// Pass 1: Build exact causal hourly breadth (`flPct`: -15% / qv24 >= $1M, active >= 20, missing = NaN!)
const bTot = new Uint16Array(MAX_H), bFl = new Uint16Array(MAX_H), bGr = new Uint16Array(MAX_H);
const bSyms = [...zips15m.keys()].sort();
for (const sym of bSyms) {
  const hrC = new Float64Array(MAX_H).fill(NaN);
  const hrQv = new Float64Array(MAX_H);
  for (const zp of [...new Set(zips15m.get(sym))].sort()) {
    const txt = unzipCsv(zp);
    for (const line of txt.split('\n')) {
      if (!line || line[0] < '0' || line[0] > '9') continue;
      const p = line.split(',');
      const ts = Number(p[0]), cl = Number(p[4]), qv = Number(p[7]);
      if (!(ts < CUTOFF_MS && cl > 0)) continue;
      const hi = Math.floor((ts - T0) / HOUR);
      if (hi >= 0 && hi < MAX_H) {
        hrQv[hi] += Number.isFinite(qv) ? qv : 0;
        if ((ts % HOUR) === 45 * M1) hrC[hi + 1] = cl;
      }
    }
  }
  let qvSum24 = 0;
  for (let hr = 0; hr < MAX_H; hr++) {
    qvSum24 += hrQv[hr];
    if (hr >= 24) qvSum24 -= hrQv[hr - 24];
    if (hr >= 24 && qvSum24 >= 1_000_000 && hrC[hr] > 0 && hrC[hr - 24] > 0) {
      const ch = ((hrC[hr] - hrC[hr - 24]) / hrC[hr - 24]) * 100;
      bTot[hr]++;
      if (ch <= -15) bFl[hr]++;
      if (ch > 0) bGr[hr]++;
    }
  }
}
const flHr = new Float32Array(MAX_H).fill(NaN);
let validBreadthHours = 0;
for (let hr = 24; hr < MAX_H; hr++) {
  if (bTot[hr] >= 20) { flHr[hr] = (bFl[hr] / bTot[hr]) * 100; validBreadthHours++; }
}
console.log(`Breadth ready: ${bSyms.length} coins, ${validBreadthHours}/${MAX_H - 24} valid hours (-15%/$1M, missing=NaN) in ${((Date.now() - tStart) / 1000) | 0}s`);

// Load eligible coins with >= 2 monthly 1m zips and funding data (max 150? ALL eligible!)
const eligibleSyms = [...zips1m.keys()].filter((s) => {
  const uniq = new Set(zips1m.get(s));
  return uniq.size >= 2 && (zipsFund.has(s) || fs.existsSync(path.join(FALLBACK_FUND_DIR, `${s}.json`)));
}).sort();
// Deterministic uniform subsample? Run ALL if <= 200; else check count!
console.log(`Eligible 1m+fund coins (>=2 months): ${eligibleSyms.length}`);

// Mechanisms (5 brand-new + 1 simple momentum baseline + 5 matched random nulls!)
const ARMS = [
  { id: 'L_WHALE_SIZE_ABSORB', side: 1, dir: 'LONG' },
  { id: 'L_VOL_CLUST_HAWKES', side: 1, dir: 'LONG' },
  { id: 'L_AUTOCORR_SHIFT', side: 1, dir: 'LONG' },
  { id: 'S_WHALE_SIZE_DISTRIB', side: -1, dir: 'SHORT' },
  { id: 'S_VR_EXHAUST_DECAY', side: -1, dir: 'SHORT' },
  { id: 'M_NAIVE_CHG8_LONG', side: 1, dir: 'LONG' },
  { id: 'RAND_LONG_ALL', side: 1, dir: 'LONG' },
  { id: 'RAND_LONG_DIP', side: 1, dir: 'LONG' },
  { id: 'RAND_LONG_BULL', side: 1, dir: 'LONG' },
  { id: 'RAND_SHORT_ALL', side: -1, dir: 'SHORT' },
  { id: 'RAND_SHORT_PUMP', side: -1, dir: 'SHORT' },
];
const events24Pf = Object.fromEntries(ARMS.map((a) => [a.id, []])); // exact 1m MTM portfolio on unbiased stride basket!
const standalone24 = Object.fromEntries(ARMS.map((a) => [a.id, []])); // ALL 282 coins standalone!
const standalone48 = Object.fromEntries(ARMS.map((a) => [a.id, []]));
const standaloneStress = Object.fromEntries(ARMS.map((a) => [a.id, []]));
const sigStats = Object.fromEntries(ARMS.map((a) => [a.id, { rawTicks: 0, episodes: 0, censored: 0, leads: [] }]));

let totalBars = 0, coinsLoaded = 0;
let seed = 20261232;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// Process 1 coin at a time (keep RSS tiny!)
const o = new Float64Array(MAX_M), h = new Float64Array(MAX_M), l = new Float64Array(MAX_M), c = new Float64Array(MAX_M);
const bv = new Float64Array(MAX_M), qv = new Float64Array(MAX_M), cnt = new Float64Array(MAX_M), tbqv = new Float64Array(MAX_M);
// Prefix sums for O(1) exact gap-aware rolling windows
const pValid = new Int32Array(MAX_M + 1);
const pQv = new Float64Array(MAX_M + 1), pCnt = new Float64Array(MAX_M + 1), pTbqv = new Float64Array(MAX_M + 1);
const pR1 = new Float64Array(MAX_M + 1), pR1Sq = new Float64Array(MAX_M + 1);
const pUpSq = new Float64Array(MAX_M + 1), pDnSq = new Float64Array(MAX_M + 1);
const pR5 = new Float64Array(MAX_M + 1), pR5Sq = new Float64Array(MAX_M + 1), pR5V = new Int32Array(MAX_M + 1);
const cnt15Arr = new Float64Array(MAX_M);

// Deterministic cap at 140 coins evenly spaced across alphabetical list? NO — run ALL eligibleSyms if fast!
// Wait: let's measure speed cleanly with ALL eligibleSyms (sorted, deterministic); log exact coinsProcessed!
function loadFunding(sym) {
  const map = new Map(); // ts -> [ts, fr, ivH]
  for (const zp of [...new Set(zipsFund.get(sym) || [])].sort()) {
    const txt = unzipCsv(zp);
    for (const line of txt.split('\n')) {
      if (!line || line[0] < '0' || line[0] > '9') continue;
      const p = line.split(',');
      const ft = Number(p[0]), ivH = Number(p[1]), fr = Number(p[2]);
      if (ft >= CUTOFF_MS || !Number.isFinite(ft) || !Number.isFinite(fr)) continue;
      map.set(ft, [ft, fr, Number.isFinite(ivH) && ivH > 0 ? ivH : 8]);
    }
  }
  const fb = path.join(FALLBACK_FUND_DIR, `${sym}.json`);
  if (fs.existsSync(fb)) {
    const arr = JSON.parse(fs.readFileSync(fb, 'utf8'));
    if (Array.isArray(arr)) {
      for (const r of arr) {
        const ft = Number(r.fundingTime ?? r[0]), fr = Number(r.fundingRate ?? r[1]);
        if (ft >= CUTOFF_MS || ft < T0 - 2 * 86_400_000 || ft > T_END + 2 * 86_400_000) continue;
        if (!map.has(ft) && Number.isFinite(fr)) map.set(ft, [ft, fr, NaN]);
      }
    }
  }
  const out = [...map.values()].sort((a, b) => a[0] - b[0]);
  return out;
}

const getPriorFundNorm8hBps = (fundArr, ts) => {
  // strictly causal: most recent settlement with ft <= ts
  let lo = 0, hi = fundArr.length - 1, idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fundArr[mid][0] <= ts) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  if (idx < 0) return NaN;
  const [ft, fr, ivH] = fundArr[idx];
  if (ts - ft > 12 * HOUR) return NaN; // stale > 12h
  let iv = ivH;
  if (!(iv >= 0.9 && iv <= 8.5) && idx >= 1) iv = (ft - fundArr[idx - 1][0]) / HOUR;
  if (!(iv >= 0.9 && iv <= 8.5)) return NaN;
  return fr * (8 / iv) * 10_000;
};

const MAX_COINS = Number(process.env.R32_MAX_COINS || 999);
const runSyms = eligibleSyms.slice(0, MAX_COINS);
const pfBasketSet = new Set(runSyms.filter((_, idx) => runSyms.length <= 45 || idx % Math.ceil(runSyms.length / 40) === 0));
for (let ci = 0; ci < runSyms.length; ci++) {
  const sym = runSyms[ci];
  const inPfBasket = pfBasketSet.has(sym);
  o.fill(NaN); h.fill(NaN); l.fill(NaN); c.fill(NaN); bv.fill(NaN); qv.fill(NaN); cnt.fill(0); tbqv.fill(NaN);
  let minI = MAX_M, maxI = 0, rows = 0;
  for (const zp of [...new Set(zips1m.get(sym))].sort()) {
    const txt = unzipCsv(zp);
    for (const line of txt.split('\n')) {
      if (!line || line[0] < '0' || line[0] > '9') continue;
      const p = line.split(',');
      const ts = Number(p[0]);
      if (ts >= CUTOFF_MS) continue;
      const i = Math.round((ts - T0) / M1);
      if (i < 0 || i >= MAX_M) continue;
      const op = Number(p[1]), hi = Number(p[2]), lo = Number(p[3]), cl = Number(p[4]);
      const bvol = Number(p[5]), qvol = Number(p[7]), trc = Number(p[8]), tbq = Number(p[10]);
      if (op > 0 && hi >= lo && lo > 0 && cl > 0 && hi / lo < 2.0 && bvol >= 0 && qvol >= 0) {
        o[i] = op; h[i] = hi; l[i] = lo; c[i] = cl; bv[i] = bvol; qv[i] = qvol; cnt[i] = Number.isFinite(trc) ? trc : 0; tbqv[i] = Number.isFinite(tbq) ? Math.min(tbq, qvol) : 0;
        if (i < minI) minI = i; if (i > maxI) maxI = i; rows++;
      }
    }
  }
  if (rows < 50_000) continue;
  const fundArr = loadFunding(sym);
  if (fundArr.length < 20) continue;
  coinsLoaded++; totalBars += rows;

  // Build exact gap-aware prefix sums over [minI, maxI]
  const startP = Math.max(0, minI), endP = Math.min(MAX_M - 1, maxI);
  for (let i = startP; i <= endP; i++) {
    const valid = c[i] > 0 && bv[i] >= 0;
    pValid[i + 1] = pValid[i] + (valid ? 1 : 0);
    pQv[i + 1] = pQv[i] + (valid ? qv[i] : 0);
    pCnt[i + 1] = pCnt[i] + (valid ? cnt[i] : 0);
    pTbqv[i + 1] = pTbqv[i] + (valid ? tbqv[i] : 0);
    const hasR1 = valid && i > startP && c[i - 1] > 0;
    const r1 = hasR1 ? Math.log(c[i] / c[i - 1]) : 0;
    pR1[i + 1] = pR1[i] + r1;
    pR1Sq[i + 1] = pR1Sq[i] + r1 * r1;
    pUpSq[i + 1] = pUpSq[i] + (r1 > 0 ? r1 * r1 : 0);
    pDnSq[i + 1] = pDnSq[i] + (r1 < 0 ? r1 * r1 : 0);
    const hasR5 = valid && i >= startP + 5 && c[i - 5] > 0;
    const r5 = hasR5 ? Math.log(c[i] / c[i - 5]) : 0;
    pR5[i + 1] = pR5[i] + r5;
    pR5Sq[i + 1] = pR5Sq[i] + r5 * r5;
    pR5V[i + 1] = pR5V[i] + (hasR5 ? 1 : 0);
    cnt15Arr[i] = (i >= startP + 15 && (pValid[i + 1] - pValid[i - 14]) === 15) ? (pCnt[i + 1] - pCnt[i - 14]) : NaN;
  }

  // Monotonic deques for exact O(1) rolling min/max over closed bars (only needed windows!)
  const cd = Object.fromEntries(ARMS.map((a) => [a.id, -999_999]));
  const chg8Onsets = []; // track `|ret24h|>=8% && qv24>=$5M` onset timestamps for lead-time reference
  let lastChg8 = false;
  const maxCnt4hQ = []; // monotonic decreasing deque of [idx, cnt15]
  const minLow4hQ = [];
  const maxCl6hQ = [];
  const minCl24hQ = [];

  const barsObj = { o, h, l, c, bv };
  const pushMax = (dq, idx, val, win) => { while (dq.length && dq[0][0] < idx - win) dq.shift(); if (Number.isFinite(val)) { while (dq.length && dq[dq.length - 1][1] <= val) dq.pop(); dq.push([idx, val]); } };
  const pushMin = (dq, idx, val, win) => { while (dq.length && dq[0][0] < idx - win) dq.shift(); if (Number.isFinite(val)) { while (dq.length && dq[dq.length - 1][1] >= val) dq.pop(); dq.push([idx, val]); } };

  const fire = (armId, sigIdx, side, dir) => {
    sigStats[armId].rawTicks++;
    if (sigIdx - cd[armId] < 1440) return; // 24h causal episode cooldown
    cd[armId] = sigIdx;
    sigStats[armId].episodes++;
    const r24 = simTradeExact1m(barsObj, fundArr, null, T0, MAX_M, { sym, state: armId, dir, side, sigIdx }, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.004, slOver: 0.02, recordMtm1m: inPfBasket, slotNotional: 100 });
    if (r24.status === 'FILLED') {
      standalone24[armId].push({ sym: r24.sym, entryTs: r24.entryTs, orderPlacedTs: r24.orderPlacedTs, netPct: r24.netPct, dirPct: r24.dirPct, fundPct: r24.fundPct, feePct: r24.feePct, markExact: r24.exactMarkCount, markFb: r24.closeFallbackCount });
      if (inPfBasket) events24Pf[armId].push(r24);
      const r48 = simTradeExact1m(barsObj, fundArr, null, T0, MAX_M, { sym, state: armId, dir, side, sigIdx }, { maxHoldMin: 2880, slFrac: 0.15, tp2Frac: 0.30, feeRt: 0.004, slOver: 0.02, recordMtm1m: false, slotNotional: 100 });
      if (r48.status === 'FILLED') standalone48[armId].push({ sym: r48.sym, netPct: r48.netPct, dirPct: r48.dirPct, fundPct: r48.fundPct });
      const rSt = simTradeExact1m(barsObj, fundArr, null, T0, MAX_M, { sym, state: armId, dir, side, sigIdx }, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.008, slOver: 0.04, recordMtm1m: false, slotNotional: 100 });
      if (rSt.status === 'FILLED') standaloneStress[armId].push({ sym: rSt.sym, netPct: rSt.netPct });
    } else {
      sigStats[armId].censored++;
    }
  };

  const scanStart = Math.max(startP + 1445, 1445);
  const scanEnd = Math.min(endP - 1445, MAX_M - 1445);
  // Pre-seed deques up to scanStart - 1
  for (let m = Math.max(startP, scanStart - 1445); m < scanStart; m++) {
    pushMax(maxCnt4hQ, m, cnt15Arr[m], 240);
    pushMin(minLow4hQ, m, l[m], 240);
    pushMax(maxCl6hQ, m, c[m], 360);
    pushMin(minCl24hQ, m, c[m], 1440);
  }

  // Strictly causal: at decision `i` (entering at `o[i]`), ALL features use closed bars `<= i - 1`!
  for (let i = scanStart; i <= scanEnd; i++) {
    const m = i - 1;
    pushMax(maxCnt4hQ, m, cnt15Arr[m], 240);
    pushMin(minLow4hQ, m, l[m], 240);
    pushMax(maxCl6hQ, m, c[m], 360);
    pushMin(minCl24hQ, m, c[m], 1440);

    // Zero-gap check on 24h & 15m & 60m windows
    if (!(c[m] > 0 && c[m - 1440] > 0 && c[m - 720] > 0 && c[m - 60] > 0 && c[m - 15] > 0)) continue;
    if ((pValid[m + 1] - pValid[m - 1439]) !== 1440) continue;
    const qv24 = pQv[m + 1] - pQv[m - 1439];
    if (qv24 < 5_000_000) continue;
    const cnt24 = pCnt[m + 1] - pCnt[m - 1439];
    if (cnt24 < 2000) continue;

    const ret24 = ((c[m] - c[m - 1440]) / c[m - 1440]) * 100;
    const isChg8 = Math.abs(ret24) >= 8;
    if (isChg8 && !lastChg8) chg8Onsets.push(T0 + i * M1);
    lastChg8 = isChg8;

    const qv15 = pQv[m + 1] - pQv[m - 14];
    const cnt15 = pCnt[m + 1] - pCnt[m - 14];
    if (!(qv15 > 0 && cnt15 > 0)) continue;
    const qv60 = pQv[m + 1] - pQv[m - 59];
    const tbqv15 = pTbqv[m + 1] - pTbqv[m - 14];
    const takerImb15 = (2 * tbqv15 - qv15) / qv15;
    const avgSz15 = qv15 / cnt15;
    const avgSz24 = qv24 / cnt24;
    const avgSzRatio = avgSz24 > 0 ? avgSz15 / avgSz24 : 0;
    const volRatio15 = qv15 / (qv24 / 96);
    const volRatio60 = qv60 / (qv24 / 24);
    const ret15 = ((c[m] - c[m - 15]) / c[m - 15]) * 100;
    const ret60 = ((c[m] - c[m - 60]) / c[m - 60]) * 100;
    const ret12 = ((c[m] - c[m - 720]) / c[m - 720]) * 100;
    const kyleRatio15 = volRatio15 > 0 ? Math.abs(ret15) / volRatio15 : 99;
    const upSemi15 = pUpSq[m + 1] - pUpSq[m - 14];
    const dnSemi15 = pDnSq[m + 1] - pDnSq[m - 14];
    const peakCnt15_4h = maxCnt4hQ.length ? maxCnt4hQ[0][1] : 0;
    const avgCnt15_24h = cnt24 / 96;
    const low4h = minLow4hQ.length ? minLow4hQ[0][1] : 0;
    const maxCl6h = maxCl6hQ.length ? maxCl6hQ[0][1] : 0;
    const minCl24h = minCl24hQ.length ? minCl24hQ[0][1] : 0;

    // Lo-MacKinlay overlapping Variance Ratio VR(5) over last 60 closed 1m bars
    let vr5 = NaN;
    if (pR5V[m + 1] - pR5V[m - 59] === 60) {
      const m1 = (pR1[m + 1] - pR1[m - 59]) / 60;
      const v1 = (pR1Sq[m + 1] - pR1Sq[m - 59]) / 60 - m1 * m1;
      const m5 = (pR5[m + 1] - pR5[m - 59]) / 60;
      const v5 = (pR5Sq[m + 1] - pR5Sq[m - 59]) / 60 - m5 * m5;
      if (v1 > 1e-12 && v5 >= 0) vr5 = v5 / (5 * v1);
    }

    const hrPrev = Math.floor((T0 + i * M1 - T0) / HOUR) - 1;
    const fl = hrPrev >= 0 && hrPrev < MAX_H ? flHr[hrPrev] : NaN;
    const frBps = getPriorFundNorm8hBps(fundArr, T0 + m * M1);

    // 1) L_WHALE_SIZE_ABSORB (Institutional big-ticket absorption before breakout)
    if (avgSzRatio >= 1.6 && takerImb15 >= 0.08 && kyleRatio15 <= 0.55 && ret15 >= 0 && ret24 >= -12 && ret24 <= 6 && low4h > 0 && c[m] >= low4h * 1.005 && Number.isFinite(frBps) && frBps <= 1.0) {
      fire('L_WHALE_SIZE_ABSORB', i, 1, 'LONG');
    }
    // 2) L_VOL_CLUST_HAWKES (Exhausted sell-cascade intensity decay + semi-variance flip)
    if (ret12 <= -6 && ret24 <= -4 && peakCnt15_4h >= 2.5 * avgCnt15_24h && cnt15 <= 0.45 * peakCnt15_4h && dnSemi15 > 0 && upSemi15 >= 1.35 * dnSemi15 && takerImb15 >= 0.05) {
      fire('L_VOL_CLUST_HAWKES', i, 1, 'LONG');
    }
    // 3) L_AUTOCORR_SHIFT (Lo-MacKinlay VR(5) trend persistence onset while barely moved)
    if (Number.isFinite(vr5) && vr5 >= 1.35 && ret60 >= 0.8 && ret60 <= 5.0 && ret24 >= -4 && ret24 <= 10 && volRatio60 >= 1.2 && takerImb15 >= 0.04 && Number.isFinite(frBps) && frBps <= 1.0) {
      fire('L_AUTOCORR_SHIFT', i, 1, 'LONG');
    }
    // 4) S_WHALE_SIZE_DISTRIB (Big-ticket distribution ceiling, NO panic flush, NO negative crowding!)
    if (Number.isFinite(fl) && fl < 15 && ret24 >= 6 && ret24 <= 35 && avgSzRatio >= 1.6 && takerImb15 <= -0.08 && ret15 <= 0.2 && Number.isFinite(frBps) && frBps >= 0) {
      fire('S_WHALE_SIZE_DISTRIB', i, -1, 'SHORT');
    }
    // 5) S_VR_EXHAUST_DECAY (Post-pump VR(5) collapse to dealer fade + downside semivar flip!)
    if (Number.isFinite(fl) && fl < 15 && minCl24h > 0 && maxCl6h / minCl24h >= 1.12 && Number.isFinite(vr5) && vr5 <= 0.80 && upSemi15 > 0 && dnSemi15 >= 1.5 * upSemi15 && takerImb15 <= -0.06 && Number.isFinite(frBps) && frBps >= 0) {
      fire('S_VR_EXHAUST_DECAY', i, -1, 'SHORT');
    }
    // Baseline momentum: simple |chg24| >= +8% long onset
    if (ret24 >= 8 && takerImb15 >= 0.05 && Number.isFinite(frBps) && frBps <= 1.0) {
      fire('M_NAIVE_CHG8_LONG', i, 1, 'LONG');
    }

    // Matched random nulls (sampled at realistic frequency ~1 per coin per 10-20 days!)
    const pRand = 0.00008;
    if (rnd() < pRand) fire('RAND_LONG_ALL', i, 1, 'LONG');
    if (ret12 <= -6 && rnd() < 0.0012) fire('RAND_LONG_DIP', i, 1, 'LONG');
    if (ret24 >= -4 && ret24 <= 10 && ret60 >= 0.8 && rnd() < 0.0008) fire('RAND_LONG_BULL', i, 1, 'LONG');
    if (rnd() < pRand) fire('RAND_SHORT_ALL', i, -1, 'SHORT');
    if (Number.isFinite(fl) && fl < 15 && ret24 >= 6 && rnd() < 0.0008) fire('RAND_SHORT_PUMP', i, -1, 'SHORT');
  }

  // Compute lead time vs first subsequent `|chg24|>=8%` onset within +24h (diagnostic onset reference!)
  for (const a of ARMS) {
    const evs = standalone24[a.id];
    for (let k = evs.length - 1; k >= 0; k--) {
      if (evs[k].sym !== sym) break;
      const tSig = evs[k].orderPlacedTs;
      const nx = chg8Onsets.find((t) => t > tSig && t - tSig <= 24 * HOUR);
      if (nx) sigStats[a.id].leads.push((nx - tSig) / M1);
    }
  }
  if ((ci + 1) % 25 === 0) {
    console.log(`Progress: ${ci + 1}/${runSyms.length} coins | loaded=${coinsLoaded} | bars=${(totalBars / 1e6).toFixed(1)}M | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | t=${((Date.now() - tStart) / 1000) | 0}s`);
  }
}

// Summarize all arms with exact `engine_r27_exact` portfolio + exTop10 + priority_hash!
function summarize(id) {
  const allEvs = standalone24[id];
  const pfEvs = events24Pf[id];
  const n = allEvs.length;
  const nets = allEvs.map((e) => e.netPct), dirs = allEvs.map((e) => e.dirPct), funds = allEvs.map((e) => e.fundPct), fees = allEvs.map((e) => e.feePct);
  const wins = nets.filter((x) => x > 0), losses = nets.filter((x) => x <= 0);
  const gw = wins.reduce((s, x) => s + x, 0), gl = Math.abs(losses.reduce((s, x) => s + x, 0));
  const byCoinAll = new Map();
  for (const e of allEvs) byCoinAll.set(e.sym, (byCoinAll.get(e.sym) || 0) + e.netPct);
  const top10All = new Set([...byCoinAll.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const ex10AllNets = allEvs.filter((e) => !top10All.has(e.sym)).map((e) => e.netPct);
  const byCoinPf = new Map();
  for (const e of pfEvs) byCoinPf.set(e.sym, (byCoinPf.get(e.sym) || 0) + e.netPct);
  const top10Pf = new Set([...byCoinPf.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const pf = runExact1mPortfolio(pfEvs, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, tieMode: 'priority_sym' });
  const pfHash = runExact1mPortfolio(pfEvs, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, tieMode: 'priority_hash' });
  const pfEx10 = runExact1mPortfolio(pfEvs, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, dropSyms: top10Pf });
  const s48 = standalone48[id].map((x) => x.netPct);
  const sSt = standaloneStress[id].map((x) => x.netPct);
  const exactMarks = allEvs.reduce((s, e) => s + (e.markExact || 0), 0);
  const fbMarks = allEvs.reduce((s, e) => s + (e.markFb || 0), 0);
  const byMonth = {};
  for (const e of allEvs) { const ym = new Date(e.entryTs).toISOString().slice(0, 7); (byMonth[ym] || (byMonth[ym] = [])).push(e.netPct); }
  return {
    id, n, nPfBasket: pfEvs.length, tradesPer2d: r2(n / (DAYS_SPAN / 2)),
    rawTicks: sigStats[id].rawTicks, episodes: sigStats[id].episodes, censored: sigStats[id].censored,
    medLeadToChg8Min: sigStats[id].leads.length ? r2(median(sigStats[id].leads)) : null,
    matchedLeads: sigStats[id].leads.length,
    wrPct: n ? r2((wins.length / n) * 100) : null,
    pf: gl > 0 ? r2(gw / gl) : null,
    avgNetPct: n ? r3(mean(nets)) : null,
    ex10AllAvgPct: ex10AllNets.length ? r3(mean(ex10AllNets)) : null,
    avgDirPct: n ? r3(mean(dirs)) : null,
    avgFundPct: n ? r3(mean(funds)) : null,
    avgFeePct: n ? r3(mean(fees)) : null,
    tStat: n >= 2 ? r2(tOf(nets)) : null,
    avg48hWidePct: s48.length ? r3(mean(s48)) : null,
    n48: s48.length,
    avgStress2xPct: sSt.length ? r3(mean(sSt)) : null,
    nStress: sSt.length,
    pf1m: { eq: pf.finalEq, filled: pf.filledCount, ddC: pf.maxDdClosePct, ddA: pf.maxDdAdvPct, killed: pf.killed, killBasis: pf.killFillBasis, posM: pf.posMonths },
    pfHashEq: pfHash.finalEq, pfHashKilled: pfHash.killed,
    exTop10: { eq: pfEx10.finalEq, filled: pfEx10.filledCount, ddA: pfEx10.maxDdAdvPct, killed: pfEx10.killed },
    byMonthAvg: Object.fromEntries(Object.entries(byMonth).sort().map(([k, a]) => [k, `${a.length}/${r2(mean(a))}`])),
    markExact: exactMarks, markCloseFallback: fbMarks,
  };
}

const results = ARMS.map((a) => summarize(a.id));
const out = {
  cycle: 'R32_CYCLE1_BLIND_H1_2025_1M',
  dateRange: '2025-01-01 .. 2025-06-30',
  coinsProcessed: coinsLoaded,
  pfBasketCoins: pfBasketSet.size,
  totalBars,
  validBreadthHours,
  elapsedSec: Math.round((Date.now() - tStart) / 1000),
  disclosures: [
    'Genuine closed 1m perp OHLCV + quote_volume + count + taker_buy_quote_volume + funding_interval_hours.',
    'Fresh for all 5 new R32 mechanisms (R20 only ran C6/R20C here; zero R24-R26 reuse).',
    'Settlement marks fall back to perp 1m close (mark1m absent in H1 zips); BTC uses lagged closed 15m.',
    'Exact 1m MTM portfolio runs on deterministic evenly-spaced ~40-coin basket to cap RAM < 768MB; standalone stats cover ALL loaded coins.',
    'No spot1m or L2 book available in H1 2025 zips; SL_A/SL_B remain blocked pending exact live/archive feeds.',
  ],
  results,
};
fs.writeFileSync(path.join(OUT_DIR, 'r32_cycle1_blind_h1_2025_1m.json'), JSON.stringify(out, null, 2));
console.log(`\n=== R32 CYCLE 1 RESULTS (blind_2025_h1, ${coinsLoaded} coins / ${pfBasketSet.size} pfBasket, ${(totalBars / 1e6).toFixed(1)}M bars, exact 1m, engine_r27_exact) ===`);
console.table(results.map((r) => ({
  id: r.id, n: r.n, t2d: r.tradesPer2d, wr: r.wrPct, pf: r.pf,
  net: r.avgNetPct, ex10A: r.ex10AllAvgPct, dir: r.avgDirPct, fund: r.avgFundPct, t: r.tStat,
  w48: r.avg48hWidePct, st2x: r.avgStress2xPct,
  pfEq: r.pf1m.eq, ddA: r.pf1m.ddA, k: r.pf1m.killed, pfEx10: r.exTop10.eq, leadM: r.medLeadToChg8Min,
})));
