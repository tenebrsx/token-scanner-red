/**
 * 04_r32_cycle4_blind_h1_continuation_test.mjs — R32 Cycle 4:
 *   HONEST INVERSION & MOMENTUM-SHAKEOUT HYPOTHESIS TEST (`blind_2025_h1`, 282 coins, 40M exact 1m bars!)
 *
 * Triggered directly by Cycles 1 & 3 real evidence:
 *   - Cycle 1: `S_WHALE_SIZE_DISTRIB` (`n=1,649`) lost `-0.843% (24h)` / `-1.544% (48h, t=-4.12)`
 *              `S_VR_EXHAUST_DECAY` (`n=7,032`) lost `-0.977% (24h)` / `-1.275% (48h, t=-8.32)`
 *              `M_NAIVE_CHG8_LONG` (`n=7,404`) jumped `-0.488% (24h) -> +0.008% (48h)`!
 *   - Cycle 3 (`hires_s3`, exact mark1m): `INV_S_WHALE_SZ_LONG_48H` hit `+1.015% (H1 +1.30%, H2 +0.66%, ST2X +0.208%)`!
 *
 * Strictly honest test (ZERO retuning of Cycle 3 thresholds, exact `engine_r27_exact.mjs`, real funding paid/received,
 * `0.40%` RT + `2.0%` SL overshoot baseline AND independent `0.80%` RT + `4.0%` SL stress, `ex-top-10` coins,
 * `priority_hash`, AND CRITICAL same-regime control `RAND_LONG_PUMP_FR0` & `RAND_LONG_PUMP_ALL`!):
 *   1) `INV_S_WHALE_SZ_LONG_48H`   (exact Cycle 3 rule w/o OI [no 5m OI in H1 zips]): `ret24 in [6,35], avgSzRatio>=1.6, takerImb15<=-0.08, ret15<=0.2, fr>=0, fl<15`
 *   2) `INV_S_WHALE_SZ_ANY_FR_48H` (same without `fr>=0` — tests whether negative funding lifts or hurts!)
 *   3) `INV_S_WHALE_SZ_NEGFUND_48H`(same with `fr<=-2bp` — squeeze fuel + big-ticket sell sweep!)
 *   4) `INV_S_VR_DIP_LONG_48H`     (post-pump `maxCl6h/minCl24h>=1.12, VR5<=0.80, dnSemi15>=1.5*upSemi15, takerImb15<=-0.06, fl<15` — buy the dealer-fade shakeout!)
 *   5) `L_VR_TREND_PUMP_48H`       (`ret24 in [6,35], VR5>=1.35, ret60 in [0.8,5], volRatio60>=1.2, takerImb15>=0.04, fr<=1bp`)
 *   6) `M_CHG8_LONG_48H`           (`ret24>=8, takerImb15>=0.05, fr<=1bp`, 48h SL15/TP30)
 *   7) `M_CHG8_LONG_72H_SL20`      (horizon check: 72h SL20/TP40 — does wider room unlock real tail?)
 *   8) `RAND_LONG_PUMP_ALL_48H`    (`ret24 in [6,35], fl<15` random matched control!)
 *   9) `RAND_LONG_PUMP_FR0_48H`    (`ret24 in [6,35], fl<15, fr>=0` exact matched control for `INV_S_WHALE_SZ_LONG_48H`!)
 *  10) `RAND_LONG_ALL_48H`         (unconditioned baseline)
 *  11) `INV_S_WHALE_SZ_LONG_24H`   (same rule at 24h SL12/TP25 to compare horizon cleanly)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { simTradeExact1m, runExact1mPortfolio, M1, HOUR } from '../long_trigger_lab_r27_engine_fix_and_3040_plan/engine_r27_exact.mjs';
import { CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const OUT_DIR = 'research/vanilla_timing_lab/long_trigger_lab_r32_creative_1m';
const C = path.join(os.homedir(), 'token_scanner_cache');
const ZIP_DIRS = [path.join(C, 'blind_q1_2025/zips'), path.join(C, 'blind_q2_2025/zips'), path.join(C, 'blind_2025_06/zips')];
const FALLBACK_FUND_DIR = path.join(C, 'archive_2021_2025h1_funding');
const T0 = Date.UTC(2025, 0, 1), T_END = Date.UTC(2025, 6, 1), SPLIT_MID = Date.UTC(2025, 3, 1);
const MAX_M = Math.round((T_END - T0) / M1), MAX_H = Math.ceil(MAX_M / 60) + 4;
const DAYS_SPAN = (T_END - T0) / 86_400_000;
const tStart = Date.now();
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const unzipCsv = (zp) => execFileSync('unzip', ['-p', zp], { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });

const zips1m = new Map(), zips15m = new Map(), zipsFund = new Map();
for (const d of ZIP_DIRS) {
  if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d)) {
    let m;
    if ((m = f.match(/^([A-Z0-9]+)-1m-\d{4}-\d{2}\.zip$/)) && !isExcludedLongSym(m[1])) (zips1m.get(m[1]) || zips1m.set(m[1], []).get(m[1])).push(path.join(d, f));
    else if ((m = f.match(/^([A-Z0-9]+)-15m-\d{4}-\d{2}\.zip$/)) && !isExcludedLongSym(m[1])) (zips15m.get(m[1]) || zips15m.set(m[1], []).get(m[1])).push(path.join(d, f));
    else if ((m = f.match(/^([A-Z0-9]+)-fund-\d{4}-\d{2}\.zip$/)) && !isExcludedLongSym(m[1])) (zipsFund.get(m[1]) || zipsFund.set(m[1], []).get(m[1])).push(path.join(d, f));
  }
}

// Causal hourly breadth (-15% / $1M, active>=20, missing=NaN)
const bTot = new Uint16Array(MAX_H), bFl = new Uint16Array(MAX_H);
for (const sym of [...zips15m.keys()].sort()) {
  const hrC = new Float64Array(MAX_H).fill(NaN), hrQv = new Float64Array(MAX_H);
  for (const zp of [...new Set(zips15m.get(sym))].sort()) {
    for (const line of unzipCsv(zp).split('\n')) {
      if (!line || line[0] < '0' || line[0] > '9') continue;
      const p = line.split(','), ts = +p[0], cl = +p[4], qv = +p[7];
      if (!(ts < CUTOFF_MS && cl > 0)) continue;
      const hi = Math.floor((ts - T0) / HOUR);
      if (hi >= 0 && hi < MAX_H) { hrQv[hi] += Number.isFinite(qv) ? qv : 0; if ((ts % HOUR) === 45 * M1) hrC[hi + 1] = cl; }
    }
  }
  let qSum = 0;
  for (let hr = 0; hr < MAX_H; hr++) {
    qSum += hrQv[hr]; if (hr >= 24) qSum -= hrQv[hr - 24];
    if (hr >= 24 && qSum >= 1_000_000 && hrC[hr] > 0 && hrC[hr - 24] > 0) {
      bTot[hr]++; if (((hrC[hr] - hrC[hr - 24]) / hrC[hr - 24]) * 100 <= -15) bFl[hr]++;
    }
  }
}
const flHr = new Float32Array(MAX_H).fill(NaN);
for (let hr = 24; hr < MAX_H; hr++) if (bTot[hr] >= 20) flHr[hr] = (bFl[hr] / bTot[hr]) * 100;

const eligibleSyms = [...zips1m.keys()].filter((s) => new Set(zips1m.get(s)).size >= 2 && (zipsFund.has(s) || fs.existsSync(path.join(FALLBACK_FUND_DIR, `${s}.json`)))).sort();
const pfBasketSet = new Set(eligibleSyms.filter((_, idx) => idx % Math.ceil(eligibleSyms.length / 40) === 0));

function loadFunding(sym) {
  const map = new Map();
  for (const zp of [...new Set(zipsFund.get(sym) || [])].sort()) {
    for (const line of unzipCsv(zp).split('\n')) {
      if (!line || line[0] < '0' || line[0] > '9') continue;
      const p = line.split(','), ft = +p[0], ivH = +p[1], fr = +p[2];
      if (ft < CUTOFF_MS && Number.isFinite(ft) && Number.isFinite(fr)) map.set(ft, [ft, fr, Number.isFinite(ivH) && ivH > 0 ? ivH : 8]);
    }
  }
  const fb = path.join(FALLBACK_FUND_DIR, `${sym}.json`);
  if (fs.existsSync(fb)) {
    try {
      for (const r of JSON.parse(fs.readFileSync(fb, 'utf8'))) {
        const ft = +(r.fundingTime ?? r[0]), fr = +(r.fundingRate ?? r[1]);
        if (ft < CUTOFF_MS && ft >= T0 - 2 * 86_400_000 && ft <= T_END + 2 * 86_400_000 && !map.has(ft) && Number.isFinite(fr)) map.set(ft, [ft, fr, NaN]);
      }
    } catch {}
  }
  return [...map.values()].sort((a, b) => a[0] - b[0]);
}
const getPriorFundNorm8hBps = (fundArr, ts) => {
  let lo = 0, hi = fundArr.length - 1, idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fundArr[mid][0] <= ts) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  if (idx < 0) return NaN;
  const [ft, fr, ivH] = fundArr[idx];
  if (ts - ft > 12 * HOUR) return NaN;
  let iv = ivH; if (!(iv >= 0.9 && iv <= 8.5) && idx >= 1) iv = (ft - fundArr[idx - 1][0]) / HOUR;
  if (!(iv >= 0.9 && iv <= 8.5)) return NaN;
  return fr * (8 / iv) * 10_000;
};

const ARMS = [
  { id: 'INV_S_WHALE_SZ_LONG_48H', holdMin: 2880, sl: 0.15, tp: 0.30 },
  { id: 'INV_S_WHALE_SZ_ANY_FR_48H', holdMin: 2880, sl: 0.15, tp: 0.30 },
  { id: 'INV_S_WHALE_SZ_NEGFUND_48H', holdMin: 2880, sl: 0.15, tp: 0.30 },
  { id: 'INV_S_WHALE_SZ_LONG_24H', holdMin: 1440, sl: 0.12, tp: 0.25 },
  { id: 'INV_S_VR_DIP_LONG_48H', holdMin: 2880, sl: 0.15, tp: 0.30 },
  { id: 'L_VR_TREND_PUMP_48H', holdMin: 2880, sl: 0.15, tp: 0.30 },
  { id: 'M_CHG8_LONG_48H', holdMin: 2880, sl: 0.15, tp: 0.30 },
  { id: 'M_CHG8_LONG_72H_SL20', holdMin: 4320, sl: 0.20, tp: 0.40 },
  { id: 'RAND_LONG_PUMP_ALL_48H', holdMin: 2880, sl: 0.15, tp: 0.30 },
  { id: 'RAND_LONG_PUMP_FR0_48H', holdMin: 2880, sl: 0.15, tp: 0.30 },
  { id: 'RAND_LONG_ALL_48H', holdMin: 2880, sl: 0.15, tp: 0.30 },
];
const armMap = Object.fromEntries(ARMS.map((a) => [a.id, a]));
const sa = Object.fromEntries(ARMS.map((a) => [a.id, []]));
const st2x = Object.fromEntries(ARMS.map((a) => [a.id, []]));
const pfEv = Object.fromEntries(ARMS.map((a) => [a.id, []]));

const o = new Float64Array(MAX_M), h = new Float64Array(MAX_M), l = new Float64Array(MAX_M), c = new Float64Array(MAX_M);
const bv = new Float64Array(MAX_M), qv = new Float64Array(MAX_M), cnt = new Float64Array(MAX_M), tbqv = new Float64Array(MAX_M);
const pValid = new Int32Array(MAX_M + 1), pQv = new Float64Array(MAX_M + 1), pCnt = new Float64Array(MAX_M + 1), pTbqv = new Float64Array(MAX_M + 1);
const pR1 = new Float64Array(MAX_M + 1), pR1Sq = new Float64Array(MAX_M + 1), pUpSq = new Float64Array(MAX_M + 1), pDnSq = new Float64Array(MAX_M + 1);
const pR5 = new Float64Array(MAX_M + 1), pR5Sq = new Float64Array(MAX_M + 1), pR5V = new Int32Array(MAX_M + 1);

let coinsLoaded = 0, totalBars = 0, seed = 20261235;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

for (let ci = 0; ci < eligibleSyms.length; ci++) {
  const sym = eligibleSyms[ci], inPf = pfBasketSet.has(sym);
  o.fill(NaN); h.fill(NaN); l.fill(NaN); c.fill(NaN); bv.fill(NaN); qv.fill(NaN); cnt.fill(0); tbqv.fill(NaN);
  let minI = MAX_M, maxI = 0, rows = 0;
  for (const zp of [...new Set(zips1m.get(sym))].sort()) {
    for (const line of unzipCsv(zp).split('\n')) {
      if (!line || line[0] < '0' || line[0] > '9') continue;
      const p = line.split(','), ts = +p[0]; if (ts >= CUTOFF_MS) continue;
      const i = Math.round((ts - T0) / M1); if (i < 0 || i >= MAX_M) continue;
      const op = +p[1], hi = +p[2], lo = +p[3], cl = +p[4], bvol = +p[5], qvol = +p[7], trc = +p[8], tbq = +p[10];
      if (op > 0 && hi >= lo && lo > 0 && cl > 0 && hi / lo < 2.0 && bvol >= 0 && qvol >= 0) {
        o[i] = op; h[i] = hi; l[i] = lo; c[i] = cl; bv[i] = bvol; qv[i] = qvol; cnt[i] = Number.isFinite(trc) ? trc : 0; tbqv[i] = Number.isFinite(tbq) ? Math.min(tbq, qvol) : 0;
        if (i < minI) minI = i; if (i > maxI) maxI = i; rows++;
      }
    }
  }
  if (rows < 50_000) continue;
  const fundArr = loadFunding(sym); if (fundArr.length < 20) continue;
  coinsLoaded++; totalBars += rows;

  for (let i = minI; i <= maxI; i++) {
    const valid = c[i] > 0 && bv[i] >= 0;
    pValid[i + 1] = pValid[i] + (valid ? 1 : 0);
    pQv[i + 1] = pQv[i] + (valid ? qv[i] : 0);
    pCnt[i + 1] = pCnt[i] + (valid ? cnt[i] : 0);
    pTbqv[i + 1] = pTbqv[i] + (valid ? tbqv[i] : 0);
    const r1 = (valid && i > minI && c[i - 1] > 0) ? Math.log(c[i] / c[i - 1]) : 0;
    pR1[i + 1] = pR1[i] + r1; pR1Sq[i + 1] = pR1Sq[i] + r1 * r1;
    pUpSq[i + 1] = pUpSq[i] + (r1 > 0 ? r1 * r1 : 0); pDnSq[i + 1] = pDnSq[i] + (r1 < 0 ? r1 * r1 : 0);
    const hasR5 = valid && i >= minI + 5 && c[i - 5] > 0;
    const r5 = hasR5 ? Math.log(c[i] / c[i - 5]) : 0;
    pR5[i + 1] = pR5[i] + r5; pR5Sq[i + 1] = pR5Sq[i] + r5 * r5; pR5V[i + 1] = pR5V[i] + (hasR5 ? 1 : 0);
  }

  const cd = Object.fromEntries(ARMS.map((a) => [a.id, -999_999]));
  const maxCl6hQ = [], minCl24hQ = [];
  const pushMax = (dq, idx, val, win) => { while (dq.length && dq[0][0] < idx - win) dq.shift(); if (Number.isFinite(val)) { while (dq.length && dq[dq.length - 1][1] <= val) dq.pop(); dq.push([idx, val]); } };
  const pushMin = (dq, idx, val, win) => { while (dq.length && dq[0][0] < idx - win) dq.shift(); if (Number.isFinite(val)) { while (dq.length && dq[dq.length - 1][1] >= val) dq.pop(); dq.push([idx, val]); } };
  const barsObj = { o, h, l, c, bv };
  const fire = (id, sigIdx) => {
    if (sigIdx - cd[id] < 1440) return; cd[id] = sigIdx;
    const a = armMap[id];
    const r = simTradeExact1m(barsObj, fundArr, null, T0, MAX_M, { sym, state: id, dir: 'LONG', side: 1, sigIdx }, { maxHoldMin: a.holdMin, slFrac: a.sl, tp2Frac: a.tp, feeRt: 0.004, slOver: 0.02, recordMtm1m: inPf && a.holdMin <= 2880, slotNotional: 100 });
    if (r.status === 'FILLED') {
      sa[id].push({ sym: r.sym, entryTs: r.entryTs, netPct: r.netPct, dirPct: r.dirPct, fundPct: r.fundPct, reason: r.reason });
      if (inPf && a.holdMin <= 2880) pfEv[id].push(r);
      const s = simTradeExact1m(barsObj, fundArr, null, T0, MAX_M, { sym, state: id, dir: 'LONG', side: 1, sigIdx }, { maxHoldMin: a.holdMin, slFrac: a.sl, tp2Frac: a.tp, feeRt: 0.008, slOver: 0.04, recordMtm1m: false, slotNotional: 100 });
      if (s.status === 'FILLED') st2x[id].push({ sym: s.sym, netPct: s.netPct });
    }
  };

  const scanStart = Math.max(minI + 1445, 1445), scanEnd = Math.min(maxI - 4330, MAX_M - 4330);
  for (let m = Math.max(minI, scanStart - 1445); m < scanStart; m++) { pushMax(maxCl6hQ, m, c[m], 360); pushMin(minCl24hQ, m, c[m], 1440); }
  for (let i = scanStart; i <= scanEnd; i++) {
    const m = i - 1;
    pushMax(maxCl6hQ, m, c[m], 360); pushMin(minCl24hQ, m, c[m], 1440);
    if (!(c[m] > 0 && c[m - 1440] > 0 && c[m - 60] > 0 && c[m - 15] > 0)) continue;
    if ((pValid[m + 1] - pValid[m - 1439]) !== 1440) continue;
    const qv24 = pQv[m + 1] - pQv[m - 1439], cnt24 = pCnt[m + 1] - pCnt[m - 1439];
    if (qv24 < 5_000_000 || cnt24 < 2000) continue;
    const qv15 = pQv[m + 1] - pQv[m - 14], cnt15 = pCnt[m + 1] - pCnt[m - 14];
    if (!(qv15 > 0 && cnt15 > 0)) continue;
    const qv60 = pQv[m + 1] - pQv[m - 59];
    const tbqv15 = pTbqv[m + 1] - pTbqv[m - 14];
    const takerImb15 = (2 * tbqv15 - qv15) / qv15;
    const avgSzRatio = (qv15 / cnt15) / (qv24 / cnt24);
    const volRatio60 = qv60 / (qv24 / 24);
    const ret15 = ((c[m] - c[m - 15]) / c[m - 15]) * 100;
    const ret60 = ((c[m] - c[m - 60]) / c[m - 60]) * 100;
    const ret24 = ((c[m] - c[m - 1440]) / c[m - 1440]) * 100;
    const upSemi15 = pUpSq[m + 1] - pUpSq[m - 14], dnSemi15 = pDnSq[m + 1] - pDnSq[m - 14];
    const maxCl6h = maxCl6hQ.length ? maxCl6hQ[0][1] : 0, minCl24h = minCl24hQ.length ? minCl24hQ[0][1] : 0;
    let vr5 = NaN;
    if (pR5V[m + 1] - pR5V[m - 59] === 60) {
      const m1 = (pR1[m + 1] - pR1[m - 59]) / 60, v1 = (pR1Sq[m + 1] - pR1Sq[m - 59]) / 60 - m1 * m1;
      const m5 = (pR5[m + 1] - pR5[m - 59]) / 60, v5 = (pR5Sq[m + 1] - pR5Sq[m - 59]) / 60 - m5 * m5;
      if (v1 > 1e-12 && v5 >= 0) vr5 = v5 / (5 * v1);
    }
    const hrPrev = Math.floor(i / 60) - 1;
    const fl = hrPrev >= 0 && hrPrev < MAX_H ? flHr[hrPrev] : NaN;
    const frBps = getPriorFundNorm8hBps(fundArr, T0 + m * M1);

    const whSzBase = Number.isFinite(fl) && fl < 15 && ret24 >= 6 && ret24 <= 35 && avgSzRatio >= 1.6 && takerImb15 <= -0.08 && ret15 <= 0.2;
    if (whSzBase && Number.isFinite(frBps) && frBps >= 0) { fire('INV_S_WHALE_SZ_LONG_48H', i); fire('INV_S_WHALE_SZ_LONG_24H', i); }
    if (whSzBase) fire('INV_S_WHALE_SZ_ANY_FR_48H', i);
    if (whSzBase && Number.isFinite(frBps) && frBps <= -2) fire('INV_S_WHALE_SZ_NEGFUND_48H', i);
    if (Number.isFinite(fl) && fl < 15 && minCl24h > 0 && maxCl6h / minCl24h >= 1.12 && Number.isFinite(vr5) && vr5 <= 0.80 && upSemi15 > 0 && dnSemi15 >= 1.5 * upSemi15 && takerImb15 <= -0.06) fire('INV_S_VR_DIP_LONG_48H', i);
    if (Number.isFinite(vr5) && vr5 >= 1.35 && ret24 >= 6 && ret24 <= 35 && ret60 >= 0.8 && ret60 <= 5.0 && volRatio60 >= 1.2 && takerImb15 >= 0.04 && Number.isFinite(frBps) && frBps <= 1.0) fire('L_VR_TREND_PUMP_48H', i);
    if (ret24 >= 8 && takerImb15 >= 0.05 && Number.isFinite(frBps) && frBps <= 1.0) { fire('M_CHG8_LONG_48H', i); fire('M_CHG8_LONG_72H_SL20', i); }

    if (Number.isFinite(fl) && fl < 15 && ret24 >= 6 && ret24 <= 35 && rnd() < 0.0008) fire('RAND_LONG_PUMP_ALL_48H', i);
    if (Number.isFinite(fl) && fl < 15 && ret24 >= 6 && ret24 <= 35 && Number.isFinite(frBps) && frBps >= 0 && rnd() < 0.0008) fire('RAND_LONG_PUMP_FR0_48H', i);
    if (rnd() < 0.00008) fire('RAND_LONG_ALL_48H', i);
  }
}

const results = ARMS.map(({ id, holdMin }) => {
  const evs = sa[id], n = evs.length, nets = evs.map((x) => x.netPct), dirs = evs.map((x) => x.dirPct), funds = evs.map((x) => x.fundPct);
  const q1 = evs.filter((x) => x.entryTs < SPLIT_MID).map((x) => x.netPct), q2 = evs.filter((x) => x.entryTs >= SPLIT_MID).map((x) => x.netPct);
  const wins = nets.filter((x) => x > 0), losses = nets.filter((x) => x <= 0);
  const gw = wins.reduce((s, x) => s + x, 0), gl = Math.abs(losses.reduce((s, x) => s + x, 0));
  const byC = new Map(); for (const e of evs) byC.set(e.sym, (byC.get(e.sym) || 0) + e.netPct);
  const top10 = new Set([...byC.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const ex10 = evs.filter((e) => !top10.has(e.sym)).map((e) => e.netPct);
  const s2x = st2x[id].map((x) => x.netPct);
  const byCPf = new Map(); for (const e of pfEv[id]) byCPf.set(e.sym, (byCPf.get(e.sym) || 0) + e.netPct);
  const top10Pf = new Set([...byCPf.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const pf = holdMin <= 2880 ? runExact1mPortfolio(pfEv[id], { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, tieMode: 'priority_sym' }) : null;
  const pfEx = holdMin <= 2880 ? runExact1mPortfolio(pfEv[id], { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, dropSyms: top10Pf }) : null;
  return {
    id, n, t2d: r2(n / (DAYS_SPAN / 2)),
    wr: n ? r2((wins.length / n) * 100) : null,
    pf: gl > 0 ? r2(gw / gl) : null,
    net: n ? r3(mean(nets)) : null,
    ex10: ex10.length ? r3(mean(ex10)) : null,
    dir: n ? r3(mean(dirs)) : null,
    fund: n ? r3(mean(funds)) : null,
    t: n >= 2 ? r2(tOf(nets)) : null,
    Q1: q1.length ? `${q1.length}/${r2(mean(q1))}` : '0/—',
    Q2: q2.length ? `${q2.length}/${r2(mean(q2))}` : '0/—',
    st2x: s2x.length ? r3(mean(s2x)) : null,
    pfEq: pf?.finalEq ?? null, ddA: pf?.maxDdAdvPct ?? null, k: pf?.killed ?? null, pfEx10: pfEx?.finalEq ?? null,
  };
});

fs.writeFileSync(path.join(OUT_DIR, 'r32_cycle4_blind_h1_continuation.json'), JSON.stringify({ coinsLoaded, totalBars, pfBasketCoins: pfBasketSet.size, elapsedSec: Math.round((Date.now() - tStart) / 1000), results }, null, 2));
console.log(`\n=== R32 CYCLE 4 CONTINUATION/SHAKEOUT TEST (blind_2025_h1, ${coinsLoaded} coins, ${(totalBars / 1e6).toFixed(1)}M bars) ===`);
console.table(results);
