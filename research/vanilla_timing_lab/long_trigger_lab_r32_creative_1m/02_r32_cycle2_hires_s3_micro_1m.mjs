/**
 * 02_r32_cycle2_hires_s3_micro_1m.mjs — R32 Cycle 2: Deep 1m Microstructure Lab (`hires_s3`)
 *
 * Dataset: `~/token_scanner_cache/hires_s3` (`2026-05-15 .. 2026-12-25`, 225d, 25 non-BTC alts)
 *   - Genuine closed 1m `klines1m` (`quoteVol`, `trades`, `takerBuyQuoteVol`)
 *   - EXACT `mark1m` settlement marks (`mkMap` built from real `mark1m` open!)
 *   - Real `premium1m`, `book1m` (30s-window cumulative % band OBI, causal `<= m`), and `metrics5m`
 *     (`oiBase`, `topPosLS` whale SIZE ratio, `globalAcctLS` retail ACCOUNT ratio, `takerLS`)!
 *   - Strict causal alignment: at entry `o[i]`, ONLY closed `<= i - 1` bars, `book1m[<= i-1]`,
 *     `premium1m[<= i-1]`, and `metrics5m[ts <= T0 + (i-1)*M1]` are visible!
 *   - Honest disclosure: `hires_s3` overlaps earlier R4/R16/Short-R6 research (NOT a fresh holdout)
 *     and holds only 25 alts (no broad market breadth -> labeled `NO_BROAD_BREADTH_26C`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { simTradeExact1m, runExact1mPortfolio, M1, HOUR } from '../long_trigger_lab_r27_engine_fix_and_3040_plan/engine_r27_exact.mjs';
import { CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const OUT_DIR = 'research/vanilla_timing_lab/long_trigger_lab_r32_creative_1m';
const C = path.join(os.homedir(), 'token_scanner_cache');
const HIRES_DIR = path.join(C, 'hires_s3');
const FUND_DIRS = [
  'token_scanner_2026_h1/funding',
  'token_scanner_90d_oos/funding',
  'wallet_p1_funding_daily',
  'mega_7y/funding',
];
const tStart = Date.now();
const T0 = Date.UTC(2026, 4, 15), T_END = Date.UTC(2026, 11, 26);
const MAX_M = Math.round((T_END - T0) / M1); // ~324,000 min (225 days)
const M5 = 5 * M1;
const MAX_M5 = Math.ceil(MAX_M / 5) + 4;
const DAYS_SPAN = (T_END - T0) / 86_400_000;
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);

function loadFundingMerged(sym) {
  const map = new Map();
  for (const sub of FUND_DIRS) {
    const dir = path.join(C, sub);
    if (!fs.existsSync(dir)) continue;
    const direct = path.join(dir, `${sym}.json`);
    if (fs.existsSync(direct)) {
      try {
        const arr = JSON.parse(fs.readFileSync(direct, 'utf8'));
        if (Array.isArray(arr)) {
          for (const r of arr) {
            const ft = Number(r.fundingTime ?? r.calc_time ?? r[0]);
            const fr = Number(r.fundingRate ?? r.last_funding_rate ?? r[1]);
            if (ft >= CUTOFF_MS || !Number.isFinite(ft) || !Number.isFinite(fr)) continue;
            map.set(Math.round(ft / 1000) * 1000, [ft, fr]);
          }
        }
      } catch {}
    } else if (sub === 'wallet_p1_funding_daily') {
      // daily files named YYYY-MM-DD.json containing { ratesBySym } or similar — skip if unknown
      continue;
    }
  }
  return [...map.values()].sort((a, b) => a[0] - b[0]);
}

const getPriorFundNorm8hBps = (fundArr, ts) => {
  let lo = 0, hi = fundArr.length - 1, idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fundArr[mid][0] <= ts) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  if (idx < 1) return NaN;
  const [ft, fr] = fundArr[idx];
  if (ts - ft > 12 * HOUR) return NaN;
  const iv = (ft - fundArr[idx - 1][0]) / HOUR;
  if (!(iv >= 0.9 && iv <= 8.5)) return NaN;
  return fr * (8 / iv) * 10_000;
};

const isValidBook = (r) =>
  Array.isArray(r) && r.length >= 9 && r[0] < CUTOFF_MS &&
  r[1] >= 0 && r[2] >= 0 && r[3] >= 0 && r[4] >= 0 &&
  Number.isFinite(Number(r[7])) && Math.abs(Number(r[7])) <= 1.0001 &&
  Number.isFinite(Number(r[8])) && Math.abs(Number(r[8])) <= 1.0001 &&
  (r[3] + r[4] > 0 ? Math.abs(((r[3] - r[4]) / (r[3] + r[4])) - Number(r[8])) <= 0.02 : true);

const syms = fs.readdirSync(HIRES_DIR)
  .filter((s) => fs.statSync(path.join(HIRES_DIR, s)).isDirectory() && !isExcludedLongSym(s) && s !== 'BTCUSDT')
  .sort();

const ARMS = [
  { id: 'L_HIRES_WHALE_VS_RETAIL', side: 1, dir: 'LONG' },
  { id: 'S_HIRES_RETAIL_TRAP', side: -1, dir: 'SHORT' },
  { id: 'L_WHALE_SZ_PLUS_OI', side: 1, dir: 'LONG' },
  { id: 'S_WHALE_SZ_PLUS_OI', side: -1, dir: 'SHORT' },
  { id: 'L_BOOK_ABSORB_PRESS', side: 1, dir: 'LONG' },
  { id: 'S_BOOK_DISTRIB_PRESS', side: -1, dir: 'SHORT' },
  { id: 'L_HIRES_WHALE_BOOK_ONLY', side: 1, dir: 'LONG' },
  { id: 'S_HIRES_WHALE_ONLY', side: -1, dir: 'SHORT' },
  { id: 'RAND_LONG_HIRES', side: 1, dir: 'LONG' },
  { id: 'RAND_SHORT_HIRES', side: -1, dir: 'SHORT' },
  { id: 'RAND_SHORT_PUMP_HIRES', side: -1, dir: 'SHORT' },
];
const events24 = Object.fromEntries(ARMS.map((a) => [a.id, []]));
const standaloneStress = Object.fromEntries(ARMS.map((a) => [a.id, []]));
const standalone48 = Object.fromEntries(ARMS.map((a) => [a.id, []]));
const sigStats = Object.fromEntries(ARMS.map((a) => [a.id, { rawTicks: 0, episodes: 0, censored: 0 }]));

const o = new Float64Array(MAX_M), h = new Float64Array(MAX_M), l = new Float64Array(MAX_M), c = new Float64Array(MAX_M);
const bv = new Float64Array(MAX_M), qv = new Float64Array(MAX_M), cnt = new Float64Array(MAX_M), tbqv = new Float64Array(MAX_M);
const prem = new Float32Array(MAX_M), obi1 = new Float32Array(MAX_M), bookOk = new Uint8Array(MAX_M), premOk = new Uint8Array(MAX_M);
const m5Oi = new Float64Array(MAX_M5), m5Wh = new Float64Array(MAX_M5), m5Rt = new Float64Array(MAX_M5);
const pValid = new Int32Array(MAX_M + 1), pQv = new Float64Array(MAX_M + 1), pCnt = new Float64Array(MAX_M + 1), pTbqv = new Float64Array(MAX_M + 1);
const pBookOk = new Int32Array(MAX_M + 1), pObi1 = new Float64Array(MAX_M + 1), pObiPos = new Int32Array(MAX_M + 1), pObiNeg = new Int32Array(MAX_M + 1);
const pPremOk = new Int32Array(MAX_M + 1), pPrem = new Float64Array(MAX_M + 1);

let coinsLoaded = 0, totalBars = 0, rejectedBook = 0, seed = 20261233;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

for (const sym of syms) {
  const sDir = path.join(HIRES_DIR, sym);
  const files = fs.readdirSync(sDir).filter((f) => f.endsWith('.json')).sort();
  if (files.length < 30) continue;
  const fundArr = loadFundingMerged(sym);
  if (fundArr.length < 20) continue;

  o.fill(NaN); h.fill(NaN); l.fill(NaN); c.fill(NaN); bv.fill(NaN); qv.fill(NaN); cnt.fill(0); tbqv.fill(NaN);
  prem.fill(NaN); obi1.fill(NaN); bookOk.fill(0); premOk.fill(0);
  m5Oi.fill(NaN); m5Wh.fill(NaN); m5Rt.fill(NaN);
  const mkMap = {};
  let minI = MAX_M, maxI = 0, rows = 0;

  for (const f of files) {
    const d = JSON.parse(fs.readFileSync(path.join(sDir, f), 'utf8'));
    for (const r of (d.klines1m || [])) {
      const ts = +r[0]; if (ts >= CUTOFF_MS) continue;
      const i = Math.round((ts - T0) / M1); if (i < 0 || i >= MAX_M) continue;
      const op = +r[1], hi = +r[2], lo = +r[3], cl = +r[4], bvol = +r[5], qvol = +r[6], trc = +r[7], tbq = +r[9];
      if (op > 0 && hi >= lo && lo > 0 && cl > 0 && hi / lo < 2.0) {
        o[i] = op; h[i] = hi; l[i] = lo; c[i] = cl; bv[i] = bvol; qv[i] = qvol; cnt[i] = Number.isFinite(trc) ? trc : 0; tbqv[i] = Number.isFinite(tbq) ? Math.min(tbq, qvol) : 0;
        if (i < minI) minI = i; if (i > maxI) maxI = i; rows++;
      }
    }
    for (const r of (d.mark1m || [])) {
      const ts = +r[0], mk = +r[1];
      if (ts < CUTOFF_MS && mk > 0) mkMap[String(ts)] = mk;
    }
    for (const r of (d.premium1m || [])) {
      const ts = +r[0], pv = +r[4];
      if (ts < CUTOFF_MS && Number.isFinite(pv)) {
        const i = Math.round((ts - T0) / M1); if (i >= 0 && i < MAX_M) { prem[i] = pv * 100; premOk[i] = 1; }
      }
    }
    for (const r of (d.book1m || [])) {
      if (!isValidBook(r)) { rejectedBook++; continue; }
      const ts = +r[0];
      const i = Math.round((ts - T0) / M1); if (i >= 0 && i < MAX_M) { obi1[i] = +r[8]; bookOk[i] = 1; }
    }
    for (const r of (d.metrics5m || [])) {
      const ts = +r?.ts; if (!(ts < CUTOFF_MS)) continue;
      const i5 = Math.round((ts - T0) / M5); if (i5 < 0 || i5 >= MAX_M5) continue;
      if (Number(r.oiBase) > 0) m5Oi[i5] = +r.oiBase;
      if (Number(r.topPosLS) > 0) m5Wh[i5] = +r.topPosLS;
      if (Number(r.globalAcctLS) > 0) m5Rt[i5] = +r.globalAcctLS;
    }
  }
  if (rows < 30_000) continue;
  coinsLoaded++; totalBars += rows;

  for (let i = minI; i <= maxI; i++) {
    const valid = c[i] > 0 && bv[i] >= 0;
    pValid[i + 1] = pValid[i] + (valid ? 1 : 0);
    pQv[i + 1] = pQv[i] + (valid ? qv[i] : 0);
    pCnt[i + 1] = pCnt[i] + (valid ? cnt[i] : 0);
    pTbqv[i + 1] = pTbqv[i] + (valid ? tbqv[i] : 0);
    const bk = bookOk[i] === 1;
    pBookOk[i + 1] = pBookOk[i] + (bk ? 1 : 0);
    pObi1[i + 1] = pObi1[i] + (bk ? obi1[i] : 0);
    pObiPos[i + 1] = pObiPos[i] + (bk && obi1[i] >= 0.15 ? 1 : 0);
    pObiNeg[i + 1] = pObiNeg[i] + (bk && obi1[i] <= -0.15 ? 1 : 0);
    const pk = premOk[i] === 1;
    pPremOk[i + 1] = pPremOk[i] + (pk ? 1 : 0);
    pPrem[i + 1] = pPrem[i] + (pk ? prem[i] : 0);
  }

  const cd = Object.fromEntries(ARMS.map((a) => [a.id, -999_999]));
  const barsObj = { o, h, l, c, bv };
  const minLow4hQ = [];
  const pushMin = (dq, idx, val, win) => { while (dq.length && dq[0][0] < idx - win) dq.shift(); if (Number.isFinite(val)) { while (dq.length && dq[dq.length - 1][1] >= val) dq.pop(); dq.push([idx, val]); } };

  const fire = (armId, sigIdx, side, dir) => {
    sigStats[armId].rawTicks++;
    if (sigIdx - cd[armId] < 1440) return;
    cd[armId] = sigIdx;
    sigStats[armId].episodes++;
    const r24 = simTradeExact1m(barsObj, fundArr, mkMap, T0, MAX_M, { sym, state: armId, dir, side, sigIdx }, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.004, slOver: 0.02, recordMtm1m: true, slotNotional: 100 });
    if (r24.status === 'FILLED') {
      events24[armId].push(r24);
      const r48 = simTradeExact1m(barsObj, fundArr, mkMap, T0, MAX_M, { sym, state: armId, dir, side, sigIdx }, { maxHoldMin: 2880, slFrac: 0.15, tp2Frac: 0.30, feeRt: 0.004, slOver: 0.02, recordMtm1m: false, slotNotional: 100 });
      if (r48.status === 'FILLED') standalone48[armId].push(r48.netPct);
      const rSt = simTradeExact1m(barsObj, fundArr, mkMap, T0, MAX_M, { sym, state: armId, dir, side, sigIdx }, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.008, slOver: 0.04, recordMtm1m: false, slotNotional: 100 });
      if (rSt.status === 'FILLED') standaloneStress[armId].push(rSt.netPct);
    } else sigStats[armId].censored++;
  };

  const scanStart = Math.max(minI + 1445, 1445);
  const scanEnd = Math.min(maxI - 1445, MAX_M - 1445);
  for (let m = Math.max(minI, scanStart - 245); m < scanStart; m++) pushMin(minLow4hQ, m, l[m], 240);

  for (let i = scanStart; i <= scanEnd; i++) {
    const m = i - 1;
    pushMin(minLow4hQ, m, l[m], 240);
    if (!(c[m] > 0 && c[m - 1440] > 0 && c[m - 15] > 0)) continue;
    if ((pValid[m + 1] - pValid[m - 1439]) !== 1440) continue;
    const qv24 = pQv[m + 1] - pQv[m - 1439];
    const cnt24 = pCnt[m + 1] - pCnt[m - 1439];
    if (qv24 < 5_000_000 || cnt24 < 2000) continue;

    const qv15 = pQv[m + 1] - pQv[m - 14], cnt15 = pCnt[m + 1] - pCnt[m - 14];
    if (!(qv15 > 0 && cnt15 > 0)) continue;
    const tbqv15 = pTbqv[m + 1] - pTbqv[m - 14];
    const takerImb15 = (2 * tbqv15 - qv15) / qv15;
    const avgSzRatio = (qv15 / cnt15) / (qv24 / cnt24);
    const volRatio15 = qv15 / (qv24 / 96);
    const ret15 = ((c[m] - c[m - 15]) / c[m - 15]) * 100;
    const ret24 = ((c[m] - c[m - 1440]) / c[m - 1440]) * 100;
    const kyleRatio15 = volRatio15 > 0 ? Math.abs(ret15) / volRatio15 : 99;
    const low4h = minLow4hQ.length ? minLow4hQ[0][1] : 0;

    // Causal 5m metrics (last completed 5m snapshot with ts <= bar m close!)
    const i5 = Math.floor(m / 5) - 1;
    const i5_4h = i5 - 48;
    const oiChg4h = (i5_4h >= 0 && m5Oi[i5] > 0 && m5Oi[i5_4h] > 0) ? ((m5Oi[i5] - m5Oi[i5_4h]) / m5Oi[i5_4h]) * 100 : NaN;
    const whChg4h = (i5_4h >= 0 && m5Wh[i5] > 0 && m5Wh[i5_4h] > 0) ? ((m5Wh[i5] - m5Wh[i5_4h]) / m5Wh[i5_4h]) * 100 : NaN;
    const rtChg4h = (i5_4h >= 0 && m5Rt[i5] > 0 && m5Rt[i5_4h] > 0) ? ((m5Rt[i5] - m5Rt[i5_4h]) / m5Rt[i5_4h]) * 100 : NaN;

    const bkN = pBookOk[m + 1] - pBookOk[m - 14];
    const obi15 = bkN >= 12 ? (pObi1[m + 1] - pObi1[m - 14]) / bkN : NaN;
    const obiPosCnt = pObiPos[m + 1] - pObiPos[m - 14];
    const obiNegCnt = pObiNeg[m + 1] - pObiNeg[m - 14];
    const prN = pPremOk[m + 1] - pPremOk[m - 14];
    const prem15 = prN >= 12 ? (pPrem[m + 1] - pPrem[m - 14]) / prN : NaN;
    const frBps = getPriorFundNorm8hBps(fundArr, T0 + m * M1);

    // 1) Whale SIZE up + OI up + retail acct down + negative/flat premium + positive bid book
    if (Number.isFinite(oiChg4h) && oiChg4h >= 1.0 && whChg4h >= 3.0 && rtChg4h <= -2.0 && Number.isFinite(prem15) && prem15 <= -0.02 && Number.isFinite(obi15) && obi15 >= 0.10 && ret24 >= -8 && ret24 <= 10) {
      fire('L_HIRES_WHALE_VS_RETAIL', i, 1, 'LONG');
    }
    // 2) Retail FOMO trap (retail up, whales trimming, rich positive premium, heavy ask book)
    if (Number.isFinite(oiChg4h) && oiChg4h >= 1.0 && rtChg4h >= 4.0 && whChg4h <= -2.0 && Number.isFinite(prem15) && prem15 >= 0.03 && Number.isFinite(obi15) && obi15 <= -0.10 && ret24 >= 5) {
      fire('S_HIRES_RETAIL_TRAP', i, -1, 'SHORT');
    }
    // Ablations with fewer gates to expose whether whale/retail alone or book alone drives signal
    if (whChg4h >= 3.0 && rtChg4h <= -2.0 && Number.isFinite(oiChg4h) && oiChg4h >= 1.0 && ret24 >= -8 && ret24 <= 10) {
      fire('L_HIRES_WHALE_BOOK_ONLY', i, 1, 'LONG');
    }
    if (rtChg4h >= 4.0 && whChg4h <= -2.0 && Number.isFinite(oiChg4h) && oiChg4h >= 1.0 && ret24 >= 5) {
      fire('S_HIRES_WHALE_ONLY', i, -1, 'SHORT');
    }
    // 3) Trade-size absorption/distribution + REAL 5m OI confirmation + exact mark1m
    if (avgSzRatio >= 1.6 && takerImb15 >= 0.08 && kyleRatio15 <= 0.55 && ret15 >= 0 && ret24 >= -12 && ret24 <= 6 && low4h > 0 && c[m] >= low4h * 1.005 && Number.isFinite(oiChg4h) && oiChg4h >= 1.0 && Number.isFinite(frBps) && frBps <= 1.0) {
      fire('L_WHALE_SZ_PLUS_OI', i, 1, 'LONG');
    }
    if (ret24 >= 6 && ret24 <= 35 && avgSzRatio >= 1.6 && takerImb15 <= -0.08 && ret15 <= 0.2 && Number.isFinite(oiChg4h) && oiChg4h >= 1.0 && Number.isFinite(frBps) && frBps >= 0) {
      fire('S_WHALE_SZ_PLUS_OI', i, -1, 'SHORT');
    }
    // 4) Persistent book-band absorption / distribution (12+/15 closed minutes!)
    if (bkN >= 12 && obiPosCnt >= 12 && Number.isFinite(prem15) && prem15 <= 0 && takerImb15 >= 0.05 && ret24 >= -8 && ret24 <= 8) {
      fire('L_BOOK_ABSORB_PRESS', i, 1, 'LONG');
    }
    if (bkN >= 12 && obiNegCnt >= 12 && Number.isFinite(prem15) && prem15 >= 0.02 && takerImb15 <= -0.05 && ret24 >= 5) {
      fire('S_BOOK_DISTRIB_PRESS', i, -1, 'SHORT');
    }
    // Matched random nulls
    if (rnd() < 0.00018) fire('RAND_LONG_HIRES', i, 1, 'LONG');
    if (rnd() < 0.00018) fire('RAND_SHORT_HIRES', i, -1, 'SHORT');
    if (ret24 >= 5 && rnd() < 0.0012) fire('RAND_SHORT_PUMP_HIRES', i, -1, 'SHORT');
  }
}

const results = ARMS.map(({ id }) => {
  const evs = events24[id], n = evs.length;
  const nets = evs.map((e) => e.netPct), dirs = evs.map((e) => e.dirPct), funds = evs.map((e) => e.fundPct);
  const wins = nets.filter((x) => x > 0), losses = nets.filter((x) => x <= 0);
  const gw = wins.reduce((s, x) => s + x, 0), gl = Math.abs(losses.reduce((s, x) => s + x, 0));
  const byCoin = new Map(); for (const e of evs) byCoin.set(e.sym, (byCoin.get(e.sym) || 0) + e.netPct);
  const top5 = new Set([...byCoin.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map((x) => x[0]));
  const pf = runExact1mPortfolio(evs, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, tieMode: 'priority_sym' });
  const pfEx5 = runExact1mPortfolio(evs, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, dropSyms: top5 });
  const exactMarks = evs.reduce((s, e) => s + (e.exactMarkCount || 0), 0);
  const fbMarks = evs.reduce((s, e) => s + (e.closeFallbackCount || 0), 0);
  return {
    id, n, t2d: r2(n / (DAYS_SPAN / 2)), cens: sigStats[id].censored,
    wrPct: n ? r2((wins.length / n) * 100) : null,
    pf: gl > 0 ? r2(gw / gl) : null,
    avgNetPct: n ? r3(mean(nets)) : null,
    avgDirPct: n ? r3(mean(dirs)) : null,
    avgFundPct: n ? r3(mean(funds)) : null,
    tStat: n >= 2 ? r2(tOf(nets)) : null,
    w48Pct: standalone48[id].length ? r3(mean(standalone48[id])) : null,
    st2xPct: standaloneStress[id].length ? r3(mean(standaloneStress[id])) : null,
    eq: pf.finalEq, ddA: pf.maxDdAdvPct, killed: pf.killed, exTop5Eq: pfEx5.finalEq,
    markExact: exactMarks, markFb: fbMarks,
  };
});

const out = {
  cycle: 'R32_CYCLE2_HIRES_S3_MICRO_1M',
  dateRange: '2026-05-15 .. 2026-12-25',
  coinsLoaded, totalBars, rejectedBookRows: rejectedBook,
  elapsedSec: Math.round((Date.now() - tStart) / 1000),
  results,
};
fs.writeFileSync(path.join(OUT_DIR, 'r32_cycle2_hires_s3_micro_1m.json'), JSON.stringify(out, null, 2));
console.log(`\n=== R32 CYCLE 2 RESULTS (hires_s3, ${coinsLoaded} coins, ${(totalBars / 1e6).toFixed(2)}M bars, ${rejectedBook} bad book rows rejected, exact mark1m) ===`);
console.table(results);
