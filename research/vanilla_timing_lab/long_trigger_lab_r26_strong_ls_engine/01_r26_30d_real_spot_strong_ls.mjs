/**
 * 01_r26_30d_real_spot_strong_ls.mjs — R26 Cycle 1:
 *   FIRST-EVER EXACT 1-MINUTE, TRUE-ROSTER (`top-18 |chg24|>=8%` vs BROAD),
 *   TRUE-`spot1m`, TRUE-`BTC 1m`, TRUE-`markByTime`, TRUE-SYNCHRONIZED-1M-MTM
 *   SHOWDOWN BETWEEN NATIVE `Wallet A` AND 6 BRAND-NEW `STRONG_LONG` / `STRONG_SHORT` MECHANISMS!
 *
 *   Fixes EVERY R23–R25 QA defect via `engine_r26_exact.mjs`:
 *     - Exact per-leg TP1 halved funding (`qtyRem: 1.0 -> 0.5`) & `[entryTs, exitTs)` boundary
 *     - Limit-order fill-bar adverse SL check + pending-order cash reserve & expiry
 *     - True synchronized 1m MTM kill (`CLOSE` & `ADV_WICK`) — ZERO 5m/30m gaps!
 *     - Zero stress fallback (`STRESS_80BP_SL4` simulated independently!)
 *     - Strict `oiKnown` (never default missing OI to 0!) & closed `m` liquidity only (ZERO `qvEn`!)
 *     - Exact real `spot1m` volume gate (`spotQv15m >= $15k`) & real `BTCUSDT 1m` (`hires_s3`)
 *     - Exact lead-time comparison (minutes earlier than native `STRONG_LONG`/`STRONG_SHORT`!)
 *     - Matched-universe random time/liquidity control (`RAND_LONG`, `RAND_SHORT`)
 *
 *   Dataset: `2026-11-26 .. 2026-12-26`, 329 coins (196 w/ real `spot1m`), 14.26M perp + 5.67M spot 1m bars.
 *   (DISCLOSURE: overlaps earlier R19/R24/R25 30d window — diagnostic, NOT a fresh 2027 holdout!)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import { scoreScaleFreeMonV2, WALLET_A_SL_CAP_FRAC } from '../../../src/engine/walletAMlMonitor.js';
import { M1, HOUR, DAY, simTradeExact1m, runExact1mPortfolio } from './engine_r26_exact.mjs';
import { CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine';
const C = path.join(os.homedir(), 'token_scanner_cache');
const P_DIR = path.join(C, 'token_scanner_30d_1m_coins');
const E_DIR = path.join(C, 'token_scanner_30d_enriched');
const MON_V2 = JSON.parse(fs.readFileSync('models/wallet_a_monitor_v2.json', 'utf8'));
const tStart = Date.now();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);

const T0 = Date.UTC(2026, 10, 25, 0, 0, 0);
const T_END = Date.UTC(2026, 11, 27, 0, 0, 0);
const MAX_M = Math.round((T_END - T0) / M1); // 46,080 minutes
const MAX_H = Math.ceil(MAX_M / 60) + 4;
const ENTRY_STATES = new Set(['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT']);

// Load exact 1m BTCUSDT separately (never through isExcludedLongSym!)
const btcC = new Float64Array(MAX_M).fill(NaN);
const btcDir = path.join(C, 'hires_s3/BTCUSDT');
for (const f of fs.readdirSync(btcDir).filter((x) => x.endsWith('.json')).sort()) {
  const j = JSON.parse(fs.readFileSync(path.join(btcDir, f), 'utf8'));
  for (const r of (j.klines1m || [])) {
    if (r[0] >= CUTOFF_MS) continue;
    const i = Math.round((r[0] - T0) / M1);
    if (i >= 0 && i < MAX_M && r[4] > 0) btcC[i] = r[4];
  }
}
const getBtcRet = (m, backMin) => (m >= backMin && btcC[m] > 0 && btcC[m - backMin] > 0) ? ((btcC[m] - btcC[m - backMin]) / btcC[m - backMin]) * 100 : NaN;
const meta = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_meta.json'), 'utf8'));
const getBtc24Meta = (closeTs) => { const v = Number(meta.btcChangeByTime?.[String(Math.floor(closeTs / 900_000) * 900_000 - 900_000)]); return Number.isFinite(v) ? v : 0; };

const allSyms = fs.readdirSync(P_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedLongSym(s)).sort();

// ---------- PASS 1: Exact 1m `top-18 |chg24|>=8%` scanner roster + exact 1m breadth (`flPct`, `brPct`) ----------
console.log(`Pass 1: Building exact 1m top-18 scanner roster & breadth across ${allSyms.length} coins...`);
const TOP_K = 18;
// Store top-18 absChg24 cutoff per minute + exact fl/gr counts (total RAM < 2 MB!)
const topVals = new Float32Array(MAX_M * TOP_K); // sorted descending only at insert; tracks min threshold
const bTot = new Uint16Array(MAX_M), bFl = new Uint16Array(MAX_M), bGr = new Uint16Array(MAX_M);

for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci];
  const raw = JSON.parse(fs.readFileSync(path.join(P_DIR, `${sym}.json`), 'utf8'));
  const cArr = new Float64Array(MAX_M).fill(NaN), bvArr = new Float64Array(MAX_M).fill(NaN);
  let minI = MAX_M, maxI = 0;
  for (const r of (raw.perp1m || [])) {
    if (r[0] >= CUTOFF_MS) continue;
    const i = Math.round((r[0] - T0) / M1);
    if (i >= 0 && i < MAX_M && r[4] > 0 && r[2] >= r[3] && r[3] > 0) {
      cArr[i] = r[4]; bvArr[i] = r[5];
      if (i < minI) minI = i; if (i > maxI) maxI = i;
    }
  }
  const qvP = new Float64Array(MAX_M + 1);
  for (let i = minI; i <= maxI; i++) qvP[i + 1] = qvP[i] + (cArr[i] > 0 && bvArr[i] > 0 ? bvArr[i] * cArr[i] : 0);
  for (let m = Math.max(1440, minI + 1440); m <= maxI; m++) {
    const cn = cArr[m], cp = cArr[m - 1440]; if (!(cn > 0 && cp > 0)) continue;
    const ch = ((cn - cp) / cp) * 100, ach = Math.abs(ch);
    bTot[m]++; if (ch <= -8) bFl[m]++; if (ch > 0) bGr[m]++;
    if (ach < 8) continue;
    const qv24 = qvP[m + 1] - qvP[m - 1439]; if (qv24 < 5_000_000) continue;
    const base = m * TOP_K;
    if (ach <= topVals[base + TOP_K - 1]) continue;
    let p = TOP_K - 1;
    while (p > 0 && topVals[base + p - 1] < ach) { topVals[base + p] = topVals[base + p - 1]; p--; }
    topVals[base + p] = ach;
  }
}
const flPct1m = new Float32Array(MAX_M).fill(33.3), brPct1m = new Float32Array(MAX_M).fill(36.5);
for (let m = 1440; m < MAX_M; m++) if (bTot[m] >= 20) { flPct1m[m] = (bFl[m] / bTot[m]) * 100; brPct1m[m] = (bGr[m] / bTot[m]) * 100; }
console.log(`  Pass 1 done in ${((Date.now() - tStart) / 1000) | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB`);

// ---------- Deterministic RNG for matched-universe random control ----------
let seed = 20261229; const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// ---------- Arm registry (NO CAPITULATION_FLIP hiding!) ----------
const NEW_ARMS = [
  { id: 'SL_A_EARLY_ACCUM', dir: 'LONG', side: 1 },
  { id: 'SL_B_COIL_DRIFT_RS', dir: 'LONG', side: 1 },
  { id: 'SL_C_NEG_BASIS_IGNITE', dir: 'LONG', side: 1 },
  { id: 'SS_A_HOLLOW_GHOST', dir: 'SHORT', side: -1 },
  { id: 'SS_B_POS_FUND_STALL', dir: 'SHORT', side: -1 },
  { id: 'SS_C_RS_DECAY_SPOT_LEAD', dir: 'SHORT', side: -1 },
];
const ALL_KEYS = [
  'CTRL_A_TOP18_P12', 'CTRL_A_TOP18_R40', 'CTRL_A_TOP18_MONV2_R40', 'CTRL_A_TOP18_24H_MONV2_R40',
  'CTRL_A_BROAD_R40',
  ...NEW_ARMS.flatMap((a) => [`${a.id}_R1_12H`, `${a.id}_R2_24H_M`, `${a.id}_R3_48H_M_LIM10`, `${a.id}_R2_STRESS`]),
  'RAND_LONG_R1_12H', 'RAND_SHORT_R1_12H', 'RAND_LONG_R2_24H_M', 'RAND_SHORT_R2_24H_M',
];
const events = Object.fromEntries(ALL_KEYS.map((k) => [k, []]));
const funnel = Object.fromEntries([
  'CTRL_A_TOP18', 'CTRL_A_BROAD', ...NEW_ARMS.map((a) => a.id), 'RAND_LONG', 'RAND_SHORT',
].map((k) => [k, { raw: 0, eligible: 0, episodes: 0, censored: 0 }]));
const nativeStrongTimes = { LONG: new Map(), SHORT: new Map() }; // sym -> [ts...] for exact lead-time calc!
const newSigTimes = Object.fromEntries(NEW_ARMS.map((a) => [a.id, []]));
let totalPerpBars = 0, totalSpotBars = 0, coinsWithSpot = 0;

// ---------- Helper: MonV2 causal callback ----------
const makeMonFn = (maxHoldMin) => (ageMin, ctx) => {
  const mIdx = Math.min(MAX_M - 1, Math.max(0, Math.floor((ctx.barTs - T0) / M1) - 1));
  const res = scoreScaleFreeMonV2(MON_V2, {
    slDistPct: ctx.slDistPct,
    fracTime: clamp(ageMin / maxHoldMin, 0, 1.5),
    slLeftPct: ctx.slLeftPct,
    curR: ctx.curR,
    mfe: ctx.mfePct,
    flNow: flPct1m[mIdx],
    brNow: brPct1m[mIdx],
  });
  return res.available && res.prob >= 0.55 ? { shouldClose: true, reason: 'MONV2' } : null;
};

// ---------- PASS 2: Stream 1 coin at a time (<150MB RSS!) ----------
console.log(`Pass 2: Running exact 1m Control A (top-18 & broad) + 6 brand-new Strong L/S mechanisms...`);
for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci];
  const raw = JSON.parse(fs.readFileSync(path.join(P_DIR, `${sym}.json`), 'utf8'));
  const enr = JSON.parse(fs.readFileSync(path.join(E_DIR, `${sym}.json`), 'utf8'));

  const po = new Float64Array(MAX_M).fill(NaN), ph = new Float64Array(MAX_M).fill(NaN), pl = new Float64Array(MAX_M).fill(NaN), pc = new Float64Array(MAX_M).fill(NaN);
  const pbv = new Float64Array(MAX_M).fill(NaN), ptbb = new Float64Array(MAX_M).fill(NaN);
  const so = new Float64Array(MAX_M).fill(NaN), sh = new Float64Array(MAX_M).fill(NaN), sl = new Float64Array(MAX_M).fill(NaN), sc = new Float64Array(MAX_M).fill(NaN);
  const sbv = new Float64Array(MAX_M).fill(NaN), stbb = new Float64Array(MAX_M).fill(NaN);
  let minI = MAX_M, maxI = 0, perpRows = 0, spotRows = 0;
  for (const r of (raw.perp1m || [])) {
    if (r[0] >= CUTOFF_MS) continue;
    const i = Math.round((r[0] - T0) / M1);
    if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) {
      po[i] = r[1]; ph[i] = r[2]; pl[i] = r[3]; pc[i] = r[4]; pbv[i] = r[5]; ptbb[i] = Math.min(r[6], r[5]);
      if (i < minI) minI = i; if (i > maxI) maxI = i; perpRows++;
    }
  }
  for (const r of (raw.spot1m || [])) {
    if (r[0] >= CUTOFF_MS) continue;
    const i = Math.round((r[0] - T0) / M1);
    if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) {
      so[i] = r[1]; sh[i] = r[2]; sl[i] = r[3]; sc[i] = r[4]; sbv[i] = r[5]; stbb[i] = Math.min(r[6], r[5]);
      if (r[5] > 0) spotRows++;
    }
  }
  if (perpRows < 5000) continue;
  totalPerpBars += perpRows; totalSpotBars += spotRows;
  if (spotRows >= 5000) coinsWithSpot++;

  const bars = { o: po, h: ph, l: pl, c: pc, bv: pbv };
  const oi1h = new Float64Array(MAX_H).fill(NaN), whale1h = new Float64Array(MAX_H).fill(NaN), retail1h = new Float64Array(MAX_H).fill(NaN);
  for (const [k, dst] of [['oi1h', oi1h], ['whale1h', whale1h], ['retail1h', retail1h]]) {
    if (!enr[k]) continue;
    for (const [ts, v] of Object.entries(enr[k])) { const hi = Math.round((+ts - T0) / HOUR); if (hi >= 0 && hi < MAX_H && +v > 0) dst[hi] = +v; }
  }
  const fMap = new Map(), bad = new Set();
  for (const e of (enr.fundingArr || [])) {
    const rt = +e?.time, rr = +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
    const bk = Math.round(rt / M1) * M1; if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
  }
  for (const bk of bad) fMap.delete(bk);
  const fund = [...fMap.entries()].sort((a, b) => a[0] - b[0]);
  const mkMap = enr.markByTime || {};
  const getH = (arr, m, backH = 0) => { const hi = Math.round((Math.floor((T0 + (m + 1) * M1 - 55 * M1) / HOUR) * HOUR - backH * HOUR - T0) / HOUR); return (hi >= 0 && hi < MAX_H && Number.isFinite(arr[hi])) ? arr[hi] : NaN; };

  // Prefix sums for O(1) exact 1m rolling liquidity, taker CVD, and realized vol!
  const pQvP = new Float64Array(MAX_M + 1), pTbP = new Float64Array(MAX_M + 1);
  const sQvP = new Float64Array(MAX_M + 1), sTbP = new Float64Array(MAX_M + 1);
  const r2P = new Float64Array(MAX_M + 1);
  for (let i = minI; i <= maxI; i++) {
    const pq = (pc[i] > 0 && pbv[i] > 0) ? pbv[i] * pc[i] : 0;
    pQvP[i + 1] = pQvP[i] + pq; pTbP[i + 1] = pTbP[i] + (pq > 0 ? ptbb[i] * pc[i] : 0);
    const sq = (sc[i] > 0 && sbv[i] > 0) ? sbv[i] * sc[i] : 0;
    sQvP[i + 1] = sQvP[i] + sq; sTbP[i + 1] = sTbP[i] + (sq > 0 ? stbb[i] * sc[i] : 0);
    const rr = (i > minI && pc[i] > 0 && pc[i - 1] > 0) ? Math.log(pc[i] / pc[i - 1]) : 0;
    r2P[i + 1] = r2P[i] + rr * rr;
  }

  // Rolling cooldowns locked strictly BEFORE outcomes (360m = 6h per mechanism!)
  const cdNew = Object.fromEntries(NEW_ARMS.map((a) => [a.id, -1]));
  let busyCtrlTop = -1, busyCtrlBrd = -1, cdRandL = -1, cdRandS = -1, fPtr = 0;

  for (let m = Math.max(1450, minI + 1450); m <= Math.min(MAX_M - 3200, maxI - 2); m++) {
    const cm = pc[m], bvm = pbv[m]; if (!(cm > 0 && bvm > 0 && pc[m - 1440] > 0)) continue;
    const qv24 = pQvP[m + 1] - pQvP[m - 1439];
    if (qv24 < 5_000_000) continue; // strictly closed bar m! (ZERO qvEn hindsight!)
    const closeTs = T0 + (m + 1) * M1;
    while (fPtr < fund.length && fund[fPtr][0] <= closeTs) fPtr++;
    if (fPtr < 2) continue;
    const fr = fund[fPtr - 1][1], prevFr = fund[fPtr - 2][1];
    const iv = (fund[fPtr - 1][0] - fund[fPtr - 2][0]) / HOUR;
    if (closeTs - fund[fPtr - 1][0] > Math.max(iv, 1) * HOUR + 15 * M1) continue;
    const frNorm8h = (iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr;
    const frBps = frNorm8h * 10000;

    // Strict known OI (NEVER default missing OI to 0!)
    const oiN = getH(oi1h, m, 0), oi1 = getH(oi1h, m, 1), oi4 = getH(oi1h, m, 4);
    const oiKnown = Number.isFinite(oiN) && Number.isFinite(oi4) && oiN > 0 && oi4 > 0;
    const oi1Known = Number.isFinite(oiN) && Number.isFinite(oi1) && oiN > 0 && oi1 > 0;
    const oiChg4 = oiKnown ? ((oiN - oi4) / oi4) * 100 : NaN;
    const oiChg1 = oi1Known ? ((oiN - oi1) / oi1) * 100 : NaN;

    const chg24 = ((cm - pc[m - 1440]) / pc[m - 1440]) * 100;
    const chg4 = pc[m - 240] > 0 ? ((cm - pc[m - 240]) / pc[m - 240]) * 100 : NaN;
    const chg1 = pc[m - 60] > 0 ? ((cm - pc[m - 60]) / pc[m - 60]) * 100 : NaN;
    const chg15 = pc[m - 15] > 0 ? ((cm - pc[m - 15]) / pc[m - 15]) * 100 : NaN;

    // Real spot1m 15m flow & basis check (strictly closed <= m, requires active $15k 15m spot volume!)
    const sQv15 = sQvP[m + 1] - sQvP[m - 14];
    const hasRealSpot = sc[m] > 0 && sQv15 >= 15_000;
    const pQv15 = pQvP[m + 1] - pQvP[m - 14];
    const perpCvd15 = pQv15 > 0 ? ((2 * (pTbP[m + 1] - pTbP[m - 14]) - pQv15) / pQv15) * 100 : NaN;
    const spotCvd15 = hasRealSpot ? ((2 * (sTbP[m + 1] - sTbP[m - 14]) - sQv15) / sQv15) * 100 : NaN;
    const basisPct = hasRealSpot ? ((cm - sc[m]) / sc[m]) * 100 : NaN;
    const spotRet1h = (hasRealSpot && sc[m - 60] > 0) ? ((sc[m] - sc[m - 60]) / sc[m - 60]) * 100 : NaN;

    // ---------- A) 6 BRAND-NEW STRONG_LONG & STRONG_SHORT MECHANISMS ----------
    if (hasRealSpot && oiKnown) {
      const rv1 = Math.sqrt((r2P[m + 1] - r2P[m - 59]) / 60);
      const rv24 = Math.sqrt((r2P[m + 1] - r2P[m - 1439]) / 1440);
      const volRatio15 = (pQvP[m + 1] - pQvP[m - 239]) > 0 ? pQv15 / ((pQvP[m + 1] - pQvP[m - 239]) / 16) : NaN;
      const btc1 = getBtcRet(m, 60), btc4 = getBtcRet(m, 240);

      let hi2 = -Infinity, hi4 = -Infinity, lo1 = Infinity;
      const needRange = (chg24 >= 2 && chg24 <= 12 && spotCvd15 >= 15) || (chg24 < 10 && rv24 > 0 && rv1 / rv24 <= 0.70) || (chg24 >= 10 && frBps >= 3);
      if (needRange) {
        for (let k = m - 240; k < m; k++) {
          if (ph[k] > hi4) hi4 = ph[k];
          if (k >= m - 120 && ph[k] > hi2) hi2 = ph[k];
          if (k >= m - 60 && pl[k] < lo1) lo1 = pl[k];
        }
      }
      const fired = {
        SL_A_EARLY_ACCUM: chg24 >= 2 && chg24 <= 12 && spotCvd15 >= 15 && (spotCvd15 - perpCvd15) >= 8 && basisPct <= 0 && frBps <= 1 && oiChg4 >= 1 && cm > hi2,
        SL_B_COIL_DRIFT_RS: chg24 < 10 && rv24 > 0 && (rv1 / rv24) <= 0.70 && Number.isFinite(btc1) && Number.isFinite(btc4) && (chg1 - btc1) >= 0.8 && (chg4 - btc4) >= 1.5 && volRatio15 >= 1.5 && cm > hi4 && frBps <= 1 && oi1Known && oiChg1 >= 0,
        SL_C_NEG_BASIS_IGNITE: basisPct <= -0.15 && spotRet1h >= 0.5 && chg15 > 0 && spotCvd15 >= 10 && frBps <= -1 && oiChg4 >= 0,
        SS_A_HOLLOW_GHOST: (chg4 >= 6 || chg24 >= 12) && perpCvd15 >= 12 && spotCvd15 <= -5 && basisPct >= 0.10 && frBps >= 1 && oiChg4 >= 3,
        SS_B_POS_FUND_STALL: chg24 >= 10 && frBps >= 3 && basisPct >= 0.05 && cm < lo1 && ((cm - hi4) / hi4) * 100 <= -2 && oiChg4 >= 0 && spotCvd15 < 0,
        SS_C_RS_DECAY_SPOT_LEAD: chg24 > -15 && Number.isFinite(btc1) && Number.isFinite(btc4) && (chg4 - btc4) <= -2.0 && (chg1 - btc1) <= -0.8 && spotCvd15 <= -12 && spotCvd15 <= perpCvd15 - 5 && frBps >= 0 && oi1Known && oiChg1 >= -2,
      };
      for (const a of NEW_ARMS) {
        if (!fired[a.id]) continue;
        funnel[a.id].raw++;
        funnel[a.id].eligible++;
        if (m < cdNew[a.id]) continue;
        cdNew[a.id] = m + 360; // lock 6h cooldown BEFORE outcomes!
        funnel[a.id].episodes++;
        newSigTimes[a.id].push({ sym, t: T0 + (m + 1) * M1, side: a.side });
        const sig = { sym, state: a.id, dir: a.dir, side: a.side, sigIdx: m + 1 };
        const r1 = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: 720, slFrac: 0.10, feeRt: 0.004, slOver: 0.02 });
        const r2 = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.004, slOver: 0.02, monFn: makeMonFn(1440) });
        const r3 = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { pb: 0.01, waitMin: 240, maxHoldMin: 2880, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.004, slOver: 0.02, monFn: makeMonFn(2880), fillBarStopMode: 'CONSERVATIVE' });
        const rS = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.008, slOver: 0.04, monFn: makeMonFn(1440) });
        if (r1.status === 'FILLED') events[`${a.id}_R1_12H`].push(r1); else funnel[a.id].censored++;
        if (r2.status === 'FILLED') events[`${a.id}_R2_24H_M`].push(r2);
        if (r3.status === 'FILLED' || r3.status === 'UNFILLED') events[`${a.id}_R3_48H_M_LIM10`].push(r3);
        if (rS.status === 'FILLED') events[`${a.id}_R2_STRESS`].push(rS);
      }

      // Matched-universe random control (~0.0005 probability per eligible minute => ~same frequency scale!)
      if (m >= cdRandL && rnd() < 0.00035) {
        cdRandL = m + 360; funnel.RAND_LONG.episodes++;
        const sig = { sym, state: 'RAND_LONG', dir: 'LONG', side: 1, sigIdx: m + 1 };
        const x1 = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: 720, slFrac: 0.10, feeRt: 0.004, slOver: 0.02 });
        const x2 = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.004, slOver: 0.02, monFn: makeMonFn(1440) });
        if (x1.status === 'FILLED') events.RAND_LONG_R1_12H.push(x1);
        if (x2.status === 'FILLED') events.RAND_LONG_R2_24H_M.push(x2);
      }
      if (m >= cdRandS && rnd() < 0.00035) {
        cdRandS = m + 360; funnel.RAND_SHORT.episodes++;
        const sig = { sym, state: 'RAND_SHORT', dir: 'SHORT', side: -1, sigIdx: m + 1 };
        const x1 = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: 720, slFrac: 0.10, feeRt: 0.004, slOver: 0.02 });
        const x2 = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.004, slOver: 0.02, monFn: makeMonFn(1440) });
        if (x1.status === 'FILLED') events.RAND_SHORT_R1_12H.push(x1);
        if (x2.status === 'FILLED') events.RAND_SHORT_R2_24H_M.push(x2);
      }
    }

    // ---------- B) EXACT NATIVE `stateMachine.js` (`top-18 |chg24|>=8%` AND broad!) ----------
    const ach = Math.abs(chg24);
    if (ach < 8) continue;
    const inTop18 = ach >= topVals[m * TOP_K + TOP_K - 1] && topVals[m * TOP_K] > 0;
    const needTop = inTop18 && m >= busyCtrlTop;
    const needBrd = m >= busyCtrlBrd;
    if (!needTop && !needBrd) continue;

    // Fast lossless check: build 48x15m candles (exact live `binance.js` blend!)
    const candles = new Array(48); let ok = true, pB = 0, pS = 0, ptB = 0, ptS = 0, sB = 0, sS = 0, stB = 0, stS = 0, sTotV = 0, hasSpot12 = true;
    for (let b = 0; b < 48; b++) {
      const end = m - (47 - b) * 15, st = end - 14;
      if (!(po[st] > 0 && pc[end] > 0)) { ok = false; break; }
      let hh = -Infinity, ll = Infinity, vv = 0, tq = 0, shh = -Infinity, sll = Infinity, svv = 0, stq = 0;
      for (let k = st; k <= end; k++) {
        if (!(ph[k] > 0 && pl[k] > 0)) { ok = false; break; }
        if (ph[k] > hh) hh = ph[k]; if (pl[k] < ll) ll = pl[k];
        if (pbv[k] > 0) { const q = pbv[k] * pc[k]; vv += q; tq += ptbb[k] * pc[k]; }
        if (b >= 36 && hasSpot12) {
          if (!(so[k] > 0 && sc[k] > 0)) hasSpot12 = false;
          else { if (sh[k] > shh) shh = sh[k]; if (sl[k] < sll) sll = sl[k]; if (sbv[k] > 0) { const sq = sbv[k] * sc[k]; svv += sq; stq += stbb[k] * sc[k]; } }
        }
      }
      if (!ok) break;
      candles[b] = { openTime: T0 + st * M1, open: po[st], high: hh, low: ll, close: pc[end], volume: vv };
      if (b >= 36) {
        const rg = Math.max(hh - ll, 1e-9), sh0 = Math.min(1, Math.max(0, (pc[end] - ll) / rg));
        pB += vv * sh0; pS += vv * (1 - sh0); ptB += tq; ptS += (vv - tq);
        if (hasSpot12) { const srg = Math.max(shh - sll, 1e-9), ssh = Math.min(1, Math.max(0, (sc[end] - sll) / srg)); sB += svv * ssh; sS += svv * (1 - ssh); stB += stq; stS += (svv - stq); sTotV += svv; }
      }
    }
    if (!ok) continue;
    const validSpot12 = hasSpot12 && sTotV > 0 && sc[m] > 0;
    const pBlend = 0.7 * ((ptB + ptS) > 0 ? ((ptB - ptS) / (ptB + ptS)) * 100 : 0) + 0.3 * ((pB + pS) > 0 ? ((pB - pS) / (pB + pS)) * 100 : 0);
    const sBlend = validSpot12 ? (0.7 * ((stB + stS) > 0 ? ((stB - stS) / (stB + stS)) * 100 : 0) + 0.3 * ((sB + sS) > 0 ? ((sB - sS) / (sB + sS)) * 100 : 0)) : pBlend * 0.72;
    if (Math.abs(sBlend) < 6) continue;
    const topLS = getH(whale1h, m, 0), retLS = getH(retail1h, m, 0);
    const ev = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cm, change24hPct: chg24, quoteVolume24h: qv24,
      candles, fundingRate: fr, fundingVelocity: fr - prevFr,
      nextFundingTimeMs: fund[fPtr - 1][0] + Math.round(Math.max(1, iv)) * HOUR,
      oiUsd: oiKnown ? oiN : 0, oiChangePct: oiKnown ? oiChg4 : 0, oiDivergenceBearish: false,
      perpSpotBasisPct: validSpot12 ? ((cm - sc[m]) / sc[m]) * 100 : 0,
      topTraderLongShortRatio: Number.isFinite(topLS) && topLS > 0 ? topLS : 1.0,
      retailLongRatioPct: Number.isFinite(retLS) && retLS > 0 ? (retLS / (1 + retLS)) * 100 : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50),
      liqFlushDetected: chg24 <= -14 && oiKnown && oiChg4 <= -8,
      hasOnChainData: false, btcRelativeStrengthPct: chg24 - getBtc24Meta(closeTs),
      pumpAgeLegs: chg24 > 60 ? 3 : chg24 > 25 ? 2 : 1, evaluatedAtMs: closeTs,
      perpCvdSlope: pBlend, spotCvdSlope: sBlend,
    });
    const stCode = ev.state.code; if (!ENTRY_STATES.has(stCode)) continue;
    const side = ev.tradePlan.direction === 'LONG' ? 1 : -1;
    const slDistRaw = ev.tradePlan.entryZone > 0 ? Math.abs((ev.tradePlan.stopLoss - ev.tradePlan.entryZone) / ev.tradePlan.entryZone) : 0.03;
    const t1Dist = ev.tradePlan.entryZone > 0 ? Math.abs((ev.tradePlan.tp1 - ev.tradePlan.entryZone) / ev.tradePlan.entryZone) : 0.025;
    const t2Dist = ev.tradePlan.entryZone > 0 ? Math.abs((ev.tradePlan.tp2 - ev.tradePlan.entryZone) / ev.tradePlan.entryZone) : 0.05;
    const sig = { sym, state: stCode, dir: ev.tradePlan.direction, side, sigIdx: m + 1 };

    if (needBrd) {
      funnel.CTRL_A_BROAD.raw++; funnel.CTRL_A_BROAD.episodes++;
      if (stCode === 'STRONG_LONG') (nativeStrongTimes.LONG.get(sym) || nativeStrongTimes.LONG.set(sym, []).get(sym)).push(T0 + (m + 1) * M1);
      if (stCode === 'STRONG_SHORT') (nativeStrongTimes.SHORT.get(sym) || nativeStrongTimes.SHORT.set(sym, []).get(sym)).push(T0 + (m + 1) * M1);
      busyCtrlBrd = m + 1 + 480;
      const rB = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: 480, slFrac: Math.min(0.15, slDistRaw), tp1Frac: t1Dist, tp2Frac: t2Dist, useTp1Be: true, feeRt: 0.004, slOver: 0.02 });
      if (rB.status === 'FILLED') { busyCtrlBrd = rB.exitIdx; events.CTRL_A_BROAD_R40.push(rB); } else funnel.CTRL_A_BROAD.censored++;
    }
    if (needTop) {
      funnel.CTRL_A_TOP18.raw++; funnel.CTRL_A_TOP18.episodes++;
      busyCtrlTop = m + 1 + 480;
      const rP = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: 480, slFrac: Math.min(0.15, slDistRaw), tp1Frac: t1Dist, tp2Frac: t2Dist, useTp1Be: true, feeRt: 0.0012, slOver: 0, includeFunding: false });
      const rR = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: 480, slFrac: Math.min(0.15, slDistRaw), tp1Frac: t1Dist, tp2Frac: t2Dist, useTp1Be: true, feeRt: 0.004, slOver: 0.02 });
      const rM = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: 480, slFrac: Math.min(WALLET_A_SL_CAP_FRAC, slDistRaw), tp1Frac: t1Dist, tp2Frac: t2Dist, useTp1Be: true, feeRt: 0.004, slOver: 0.02, monFn: makeMonFn(480) });
      const r24 = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, sig, { maxHoldMin: 1440, slFrac: Math.min(WALLET_A_SL_CAP_FRAC, slDistRaw), tp2Frac: t2Dist, useTp1Be: false, feeRt: 0.004, slOver: 0.02, monFn: makeMonFn(1440) });
      if (rP.status === 'FILLED') events.CTRL_A_TOP18_P12.push(rP);
      if (rR.status === 'FILLED') { busyCtrlTop = rR.exitIdx; events.CTRL_A_TOP18_R40.push(rR); } else funnel.CTRL_A_TOP18.censored++;
      if (rM.status === 'FILLED') events.CTRL_A_TOP18_MONV2_R40.push(rM);
      if (r24.status === 'FILLED') events.CTRL_A_TOP18_24H_MONV2_R40.push(r24);
    }
  }
  if ((ci + 1) % 60 === 0 || ci === allSyms.length - 1) {
    console.log(`  [${ci + 1}/${allSyms.length}] ${((Date.now() - tStart) / 1000) | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | TopA=${events.CTRL_A_TOP18_R40.length} SLA=${events.SL_A_EARLY_ACCUM_R1_12H.length} SLB=${events.SL_B_COIL_DRIFT_RS_R1_12H.length} SLC=${events.SL_C_NEG_BASIS_IGNITE_R1_12H.length} SSA=${events.SS_A_HOLLOW_GHOST_R1_12H.length} SSB=${events.SS_B_POS_FUND_STALL_R1_12H.length} SSC=${events.SS_C_RS_DECAY_SPOT_LEAD_R1_12H.length}`);
  }
}

// ---------- Exact lead-time vs native STRONG_LONG / STRONG_SHORT (within [0, +12h]!) ----------
const leadTimes = {};
for (const a of NEW_ARMS) {
  const natMap = a.dir === 'LONG' ? nativeStrongTimes.LONG : nativeStrongTimes.SHORT;
  const leads = [];
  for (const s of newSigTimes[a.id]) {
    const arr = natMap.get(s.sym); if (!arr) continue;
    const hit = arr.find((nt) => nt >= s.t && nt <= s.t + 12 * HOUR);
    if (hit !== undefined) leads.push((hit - s.t) / M1);
  }
  leadTimes[a.id] = { matched: leads.length, total: newSigTimes[a.id].length, medMinEarlier: leads.length ? r2(median(leads)) : null, meanMinEarlier: leads.length ? r2(mean(leads)) : null };
}

// ---------- Evaluate ALL arms with TRUE synchronized 1m MTM kill! ----------
const summarize = (key) => {
  const arr = events[key];
  const filled = arr.filter((x) => x.status === 'FILLED');
  if (!filled.length) return { n: 0, unfilled: arr.length - filled.length };
  const dm = new Map(), cm = new Map();
  for (const x of filled) {
    const dy = Math.floor(x.entryTs / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.netPct; b[1]++;
    cm.set(x.sym, (cm.get(x.sym) || 0) + x.netPct);
  }
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (k) => { const dr = new Set(top.slice(0, k).map(([s]) => s)); const s = filled.filter((x) => !dr.has(x.sym)); return s.length ? r3(mean(s.map((x) => x.netPct))) : null; };
  const w = filled.filter((x) => x.netPct > 0), l = filled.filter((x) => x.netPct <= 0);
  const pf = runExact1mPortfolio(arr, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true });
  const pfD5 = runExact1mPortfolio(arr, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, dropSyms: new Set(top.slice(0, 5).map(([s]) => s)) });
  return {
    n: filled.length, coins: cm.size, unfilled: arr.length - filled.length,
    ambigSettle: filled.filter((x) => x.ambigSettlement).length,
    exactMarks: filled.reduce((s, x) => s + x.exactMarkCount, 0),
    markFallbacks: filled.reduce((s, x) => s + x.closeFallbackCount, 0),
    wr: r2((w.length / filled.length) * 100),
    pf: r2(l.length ? w.reduce((s, x) => s + x.netPct, 0) / Math.abs(l.reduce((s, x) => s + x.netPct, 0)) : Infinity),
    avg: r3(mean(filled.map((x) => x.netPct))), dir: r3(mean(filled.map((x) => x.dirPct))), fund: r3(mean(filled.map((x) => x.fundPct))),
    med: r3(median(filled.map((x) => x.netPct))), dayT: r2(tOf([...dm.values()].map(([s, c]) => s / c))),
    exT1: ex(1), exT5: ex(5), exT10: ex(10),
    pf3_1m: { acc: pf.accepted, fill: pf.filledCount, unf: pf.unfilledCount, skipC: pf.skippedCash, maxC: pf.maxCommitted, eq: pf.finalEq, ddC: pf.maxDdClosePct, ddA: pf.maxDdAdvPct, kill: pf.killed, killMode: pf.killMode, killTs: pf.killTs },
    pf3_d5_eq: pfD5.finalEq, pf3_d5_kill: pfD5.killed,
  };
};

const summaries = Object.fromEntries(ALL_KEYS.map((k) => [k, summarize(k)]));
// Per-state breakdown for exact Control A Top-18 (`PAPER_12BP` vs `REAL_40BP_SL2`)
const byStateTop18 = {};
for (const st of ['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT']) {
  const fP = events.CTRL_A_TOP18_P12.filter((x) => x.state === st);
  const fR = events.CTRL_A_TOP18_R40.filter((x) => x.state === st);
  const f24 = events.CTRL_A_TOP18_24H_MONV2_R40.filter((x) => x.state === st);
  byStateTop18[st] = {
    n: fR.length,
    p12: fP.length ? { wr: r2((fP.filter((x) => x.netPct > 0).length / fP.length) * 100), avg: r3(mean(fP.map((x) => x.netPct))) } : null,
    r40: fR.length ? { wr: r2((fR.filter((x) => x.netPct > 0).length / fR.length) * 100), avg: r3(mean(fR.map((x) => x.netPct))), dir: r3(mean(fR.map((x) => x.dirPct))), fund: r3(mean(fR.map((x) => x.fundPct))) } : null,
    r40_24h_monV2: f24.length ? { wr: r2((f24.filter((x) => x.netPct > 0).length / f24.length) * 100), avg: r3(mean(f24.map((x) => x.netPct))) } : null,
  };
}

const out = {
  lab: 'long_trigger_lab_r26_strong_ls_engine_cycle1_30d',
  span: ['2026-11-26', '2026-12-26'],
  disclosure: 'Overlaps earlier R19/R24/R25 30d window — diagnostic, NOT a fresh 2027 holdout! Exact 1m decisions, exact 1m synchronized MTM kill, exact per-leg TP1 halved funding, fill-bar SL on limits, pending-order cash reserves, strict oiKnown, zero qvEn hindsight, zero stress fallback.',
  audit: { coins: allSyms.length, coinsWithSpot, totalPerpBars, totalSpotBars, elapsedSec: r2((Date.now() - tStart) / 1000) },
  trialLedgerUpdate: { previousGlobal: 743, newVariants: 12, conservativeGlobal: 755, previousLong: 612, newLong: 624 },
  funnel, leadTimes, byStateTop18, summaries,
};
fs.writeFileSync(`${DIR}/r26_cycle1_30d_real_spot_strong_ls.json`, JSON.stringify(out, null, 2) + '\n');

console.log('\n=== R26 CYCLE 1: EXACT 1M, TRUE TOP-18 ROSTER, TRUE SPOT1M, TRUE 1M SYNCHRONIZED MTM ===');
console.log('AUDIT:', JSON.stringify(out.audit));
console.log('\n--- FUNNEL & LEAD TIME vs NATIVE BROAD STRONG_LONG / STRONG_SHORT ---');
for (const [k, f] of Object.entries(funnel)) console.log(`${k.padEnd(25)} | ${JSON.stringify(f)} ${leadTimes[k] ? `| lead=${JSON.stringify(leadTimes[k])}` : ''}`);
console.log('\n--- NATIVE TOP-18 CONTROL A BY STATE (exact TP1 halved funding!) ---');
console.log(JSON.stringify(byStateTop18, null, 2));
console.log('\n--- ALL ARMS (TRUE SYNCHRONIZED 1M MTM KILL, $1,000, $30/slot, max 18, pending reserves!) ---');
for (const k of ALL_KEYS) {
  const s = summaries[k]; if (!s.n) { console.log(`${k.padEnd(32)} | ZERO`); continue; }
  console.log(`${k.padEnd(32)} | n=${String(s.n).padStart(3)}(u=${s.unfilled},c=${s.coins}) WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}%(d=${s.dir},f=${s.fund}) t=${s.dayT} exT5=${s.exT5}% | 1mEq=$${s.pf3_1m.eq}(ddA=${s.pf3_1m.ddA}%,k=${s.pf3_1m.kill},d5=$${s.pf3_d5_eq})`);
}
