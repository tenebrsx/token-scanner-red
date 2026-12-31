/**
 * 05_r32_cycle5_15m_blind_confirm_vr_and_sz.mjs — R32 Cycle 5:
 *   BLIND CROSS-ERA CONFIRMATION (`2025-07-01 .. 2026-09-27`, 178 coins, ~93.5M closed 1m bars!)
 *   ZERO retuning of Cycle 4 thresholds — pure out-of-era test across H2_25 / H1_26 / Q3_26!
 *
 *   Explicit disclosure:
 *     - `15m` vault `chunks_1m` stores `[ts, o, h, l, c, bv, tbb]` WITHOUT trade `count`, so
 *       `INV_S_WHALE_SZ_LONG_48H` (which requires `count`!) CANNOT run here without proxying —
 *       it is intentionally OMITTED rather than faked!
 *     - `BTCUSDT` uses strictly closed lagged `klines15m` (loaded separately, never via `isExcludedLongSym`).
 *     - Settlement marks fall back to perp `1m` close (logged via `closeFallbackCount`).
 *     - Breadth `flPct` uses frozen `-15% / qv24 >= $1M / active >= 20`, missing = `NaN` (NEVER `33.3%`!).
 *     - Causal `BTC 7d >= 0` regime gate (`btc7d >= 0`) tested strictly alongside ungated arms to see
 *       whether Q1/bear-era drawdowns shrink without choking upside!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { simTradeExact1m, runExact1mPortfolio, M1, HOUR } from '../long_trigger_lab_r27_engine_fix_and_3040_plan/engine_r27_exact.mjs';
import { CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const OUT_DIR = 'research/vanilla_timing_lab/long_trigger_lab_r32_creative_1m';
const C = path.join(os.homedir(), 'token_scanner_cache');
const T0 = Date.UTC(2025, 6, 1), T_END = Date.UTC(2026, 8, 28);
const SPLIT_H1_26 = Date.UTC(2026, 0, 1), SPLIT_Q3_26 = Date.UTC(2026, 6, 1);
const MAX_M = Math.round((T_END - T0) / M1), MAX_H = Math.ceil(MAX_M / 60) + 4;
const DAYS_SPAN = (T_END - T0) / 86_400_000;
const tStart = Date.now();
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);

const CHUNK_DIRS = [
  ...['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((m) => ({ dir: path.join(C, 'token_scanner_2025_h2/chunks_1m', m), gz: true })),
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => ({ dir: path.join(C, 'token_scanner_2026_h1/chunks_1m', m), gz: true })),
  ...['c1', 'c2', 'c3'].map((c) => ({ dir: path.join(C, 'token_scanner_90d_oos/chunks_1m', c), gz: false })),
];
const FUND_DIRS = ['token_scanner_2025_h2/funding', 'token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];
const K15_DIRS = ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m', 'token_scanner_90d_oos/klines15m'];

// BTC closed 15m loaded separately (never through isExcludedLongSym!)
const btcLen = Math.ceil(MAX_M / 15) + 200;
const btcC15 = new Float64Array(btcLen).fill(NaN);
for (const sub of ['token_scanner_2025_h2', 'token_scanner_2026_h1', 'token_scanner_90d_oos']) {
  const p = path.join(C, sub, 'klines15m/BTCUSDT.json'); if (!fs.existsSync(p)) continue;
  for (const r of JSON.parse(fs.readFileSync(p, 'utf8'))) {
    if (r[0] >= CUTOFF_MS || !(r[4] > 0)) continue;
    const ki = Math.round((r[0] - T0) / 900_000);
    if (ki >= 0 && ki < btcLen) btcC15[ki] = r[4];
  }
}
const getBtc15Lag = (m, backBars15) => {
  const ki = Math.floor((m + 1) / 15) - 1;
  return (ki >= backBars15 && btcC15[ki] > 0 && btcC15[ki - backBars15] > 0) ? ((btcC15[ki] - btcC15[ki - backBars15]) / btcC15[ki - backBars15]) * 100 : NaN;
};

const coinSet = new Set();
for (const cd of CHUNK_DIRS) if (fs.existsSync(cd.dir)) for (const f of fs.readdirSync(cd.dir)) { const s = f.replace(/\.json(\.gz)?$/, ''); if (!isExcludedLongSym(s)) coinSet.add(s); }
const allSyms = [...coinSet].sort();
const pfBasketSet = new Set(allSyms.filter((_, idx) => idx % Math.ceil(allSyms.length / 40) === 0));

// Exact causal hourly breadth (-15% / qv24 >= $1M, active>=20, missing=NaN)
const bTot = new Uint16Array(MAX_H), bFl = new Uint16Array(MAX_H);
for (const sym of allSyms) {
  const hrC = new Float64Array(MAX_H).fill(NaN), hrQv = new Float64Array(MAX_H);
  for (const kd of K15_DIRS) {
    const p = path.join(C, kd, `${sym}.json`); if (!fs.existsSync(p)) continue;
    for (const r of JSON.parse(fs.readFileSync(p, 'utf8'))) {
      if (r[0] >= CUTOFF_MS || !(r[4] > 0)) continue;
      const hi = Math.floor((r[0] - T0) / HOUR);
      if (hi >= 0 && hi < MAX_H) { hrQv[hi] += Number(r[7] ?? r[5] * r[4]) || 0; if ((r[0] % HOUR) === 45 * M1) hrC[hi + 1] = r[4]; }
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
let validBh = 0;
for (let hr = 24; hr < MAX_H; hr++) if (bTot[hr] >= 20) { flHr[hr] = (bFl[hr] / bTot[hr]) * 100; validBh++; }
console.log(`15M Breadth ready: ${allSyms.length} coins, ${validBh}/${MAX_H - 24} valid hours in ${((Date.now() - tStart) / 1000) | 0}s`);

function loadFunding(sym) {
  const map = new Map();
  for (const sub of FUND_DIRS) {
    const fp = path.join(C, sub, `${sym}.json`); if (!fs.existsSync(fp)) continue;
    try {
      for (const r of JSON.parse(fs.readFileSync(fp, 'utf8'))) {
        const ft = +(r.fundingTime ?? r.calc_time ?? r[0]), fr = +(r.fundingRate ?? r.last_funding_rate ?? r[1]);
        if (ft >= CUTOFF_MS || !Number.isFinite(ft) || !Number.isFinite(fr)) continue;
        map.set(Math.round(ft / 1000) * 1000, [ft, fr]);
      }
    } catch {}
  }
  return [...map.values()].sort((a, b) => a[0] - b[0]);
}
const getPriorFundNorm8hBps = (fundArr, ts) => {
  let lo = 0, hi = fundArr.length - 1, idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fundArr[mid][0] <= ts) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  if (idx < 1) return NaN;
  const [ft, fr] = fundArr[idx]; if (ts - ft > 12 * HOUR) return NaN;
  const iv = (ft - fundArr[idx - 1][0]) / HOUR; if (!(iv >= 0.9 && iv <= 8.5)) return NaN;
  return fr * (8 / iv) * 10_000;
};

const ARMS = [
  'L_VR_TREND_PUMP_48H',
  'L_VR_TREND_BTC7D_48H',
  'M_CHG8_LONG_48H',
  'M_CHG8_BTC7D_48H',
  'INV_S_VR_DIP_LONG_48H',
  'RAND_LONG_PUMP_ALL_48H',
  'RAND_LONG_PUMP_FR0_48H',
  'RAND_LONG_PUMP_BTC7D_48H',
  'RAND_LONG_ALL_48H',
];
const sa = Object.fromEntries(ARMS.map((id) => [id, []]));
const st2x = Object.fromEntries(ARMS.map((id) => [id, []]));
const pfEv = Object.fromEntries(ARMS.map((id) => [id, []]));

const o = new Float64Array(MAX_M), h = new Float64Array(MAX_M), l = new Float64Array(MAX_M), c = new Float64Array(MAX_M);
const bv = new Float64Array(MAX_M), tbb = new Float64Array(MAX_M);
const pValid = new Int32Array(MAX_M + 1), pQv = new Float64Array(MAX_M + 1), pBv = new Float64Array(MAX_M + 1), pTbb = new Float64Array(MAX_M + 1);
const pR1 = new Float64Array(MAX_M + 1), pR1Sq = new Float64Array(MAX_M + 1), pUpSq = new Float64Array(MAX_M + 1), pDnSq = new Float64Array(MAX_M + 1);
const pR5 = new Float64Array(MAX_M + 1), pR5Sq = new Float64Array(MAX_M + 1), pR5V = new Int32Array(MAX_M + 1);

let coinsLoaded = 0, totalBars = 0, seed = 20261236;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci], inPf = pfBasketSet.has(sym);
  o.fill(NaN); h.fill(NaN); l.fill(NaN); c.fill(NaN); bv.fill(NaN); tbb.fill(NaN);
  let minI = MAX_M, maxI = 0, rows = 0;
  for (const cd of CHUNK_DIRS) {
    const p = path.join(cd.dir, `${sym}.${cd.gz ? 'json.gz' : 'json'}`); if (!fs.existsSync(p)) continue;
    const buf = fs.readFileSync(p);
    for (const r of JSON.parse(cd.gz ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8'))) {
      if (r[0] >= CUTOFF_MS) continue;
      const i = Math.round((r[0] - T0) / M1);
      if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) {
        o[i] = r[1]; h[i] = r[2]; l[i] = r[3]; c[i] = r[4]; bv[i] = r[5]; tbb[i] = Math.min(r[6], r[5]);
        if (i < minI) minI = i; if (i > maxI) maxI = i; rows++;
      }
    }
  }
  if (rows < 50_000) continue;
  const fundArr = loadFunding(sym); if (fundArr.length < 30) continue;
  coinsLoaded++; totalBars += rows;

  for (let i = minI; i <= maxI; i++) {
    const valid = c[i] > 0 && bv[i] >= 0;
    pValid[i + 1] = pValid[i] + (valid ? 1 : 0);
    pQv[i + 1] = pQv[i] + (valid ? bv[i] * c[i] : 0);
    pBv[i + 1] = pBv[i] + (valid ? bv[i] : 0);
    pTbb[i + 1] = pTbb[i] + (valid ? tbb[i] : 0);
    const r1 = (valid && i > minI && c[i - 1] > 0) ? Math.log(c[i] / c[i - 1]) : 0;
    pR1[i + 1] = pR1[i] + r1; pR1Sq[i + 1] = pR1Sq[i] + r1 * r1;
    pUpSq[i + 1] = pUpSq[i] + (r1 > 0 ? r1 * r1 : 0); pDnSq[i + 1] = pDnSq[i] + (r1 < 0 ? r1 * r1 : 0);
    const hasR5 = valid && i >= minI + 5 && c[i - 5] > 0;
    const r5 = hasR5 ? Math.log(c[i] / c[i - 5]) : 0;
    pR5[i + 1] = pR5[i] + r5; pR5Sq[i + 1] = pR5Sq[i] + r5 * r5; pR5V[i + 1] = pR5V[i] + (hasR5 ? 1 : 0);
  }

  const cd = Object.fromEntries(ARMS.map((id) => [id, -999_999]));
  const maxCl6hQ = [], minCl24hQ = [];
  const pushMax = (dq, idx, val, win) => { while (dq.length && dq[0][0] < idx - win) dq.shift(); if (Number.isFinite(val)) { while (dq.length && dq[dq.length - 1][1] <= val) dq.pop(); dq.push([idx, val]); } };
  const pushMin = (dq, idx, val, win) => { while (dq.length && dq[0][0] < idx - win) dq.shift(); if (Number.isFinite(val)) { while (dq.length && dq[dq.length - 1][1] >= val) dq.pop(); dq.push([idx, val]); } };
  const barsObj = { o, h, l, c, bv };
  const fire = (id, sigIdx) => {
    if (sigIdx - cd[id] < 1440) return; cd[id] = sigIdx;
    const r = simTradeExact1m(barsObj, fundArr, null, T0, MAX_M, { sym, state: id, dir: 'LONG', side: 1, sigIdx }, { maxHoldMin: 2880, slFrac: 0.15, tp2Frac: 0.30, feeRt: 0.004, slOver: 0.02, recordMtm1m: inPf, slotNotional: 100 });
    if (r.status === 'FILLED') {
      sa[id].push({ sym: r.sym, entryTs: r.entryTs, netPct: r.netPct, dirPct: r.dirPct, fundPct: r.fundPct });
      if (inPf) pfEv[id].push(r);
      const s = simTradeExact1m(barsObj, fundArr, null, T0, MAX_M, { sym, state: id, dir: 'LONG', side: 1, sigIdx }, { maxHoldMin: 2880, slFrac: 0.15, tp2Frac: 0.30, feeRt: 0.008, slOver: 0.04, recordMtm1m: false, slotNotional: 100 });
      if (s.status === 'FILLED') st2x[id].push(s.netPct);
    }
  };

  const scanStart = Math.max(minI + 1445, 1445), scanEnd = Math.min(maxI - 2890, MAX_M - 2890);
  for (let m = Math.max(minI, scanStart - 1445); m < scanStart; m++) { pushMax(maxCl6hQ, m, c[m], 360); pushMin(minCl24hQ, m, c[m], 1440); }
  for (let i = scanStart; i <= scanEnd; i++) {
    const m = i - 1;
    pushMax(maxCl6hQ, m, c[m], 360); pushMin(minCl24hQ, m, c[m], 1440);
    if (!(c[m] > 0 && c[m - 1440] > 0 && c[m - 60] > 0 && c[m - 15] > 0)) continue;
    if ((pValid[m + 1] - pValid[m - 1439]) !== 1440) continue;
    const qv24 = pQv[m + 1] - pQv[m - 1439]; if (qv24 < 5_000_000) continue;
    const bv15 = pBv[m + 1] - pBv[m - 14]; if (!(bv15 > 0)) continue;
    const takerImb15 = (2 * (pTbb[m + 1] - pTbb[m - 14]) - bv15) / bv15;
    const volRatio60 = (pQv[m + 1] - pQv[m - 59]) / (qv24 / 24);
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
    const btc7d = getBtc15Lag(m, 672); // 7d = 672 closed 15m bars

    const vrTrend = Number.isFinite(vr5) && vr5 >= 1.35 && ret24 >= 6 && ret24 <= 35 && ret60 >= 0.8 && ret60 <= 5.0 && volRatio60 >= 1.2 && takerImb15 >= 0.04 && Number.isFinite(frBps) && frBps <= 1.0;
    if (vrTrend) { fire('L_VR_TREND_PUMP_48H', i); if (Number.isFinite(btc7d) && btc7d >= 0) fire('L_VR_TREND_BTC7D_48H', i); }
    const mChg8 = ret24 >= 8 && takerImb15 >= 0.05 && Number.isFinite(frBps) && frBps <= 1.0;
    if (mChg8) { fire('M_CHG8_LONG_48H', i); if (Number.isFinite(btc7d) && btc7d >= 0) fire('M_CHG8_BTC7D_48H', i); }
    if (Number.isFinite(fl) && fl < 15 && minCl24h > 0 && maxCl6h / minCl24h >= 1.12 && Number.isFinite(vr5) && vr5 <= 0.80 && upSemi15 > 0 && dnSemi15 >= 1.5 * upSemi15 && takerImb15 <= -0.06) fire('INV_S_VR_DIP_LONG_48H', i);

    if (Number.isFinite(fl) && fl < 15 && ret24 >= 6 && ret24 <= 35 && rnd() < 0.0005) fire('RAND_LONG_PUMP_ALL_48H', i);
    if (Number.isFinite(fl) && fl < 15 && ret24 >= 6 && ret24 <= 35 && Number.isFinite(frBps) && frBps >= 0 && rnd() < 0.0005) fire('RAND_LONG_PUMP_FR0_48H', i);
    if (Number.isFinite(fl) && fl < 15 && ret24 >= 6 && ret24 <= 35 && Number.isFinite(btc7d) && btc7d >= 0 && rnd() < 0.0008) fire('RAND_LONG_PUMP_BTC7D_48H', i);
    if (rnd() < 0.00004) fire('RAND_LONG_ALL_48H', i);
  }
  if ((ci + 1) % 30 === 0) console.log(`Progress: ${ci + 1}/${allSyms.length} | bars=${(totalBars / 1e6).toFixed(1)}M | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | t=${((Date.now() - tStart) / 1000) | 0}s`);
}

const results = ARMS.map((id) => {
  const evs = sa[id], n = evs.length, nets = evs.map((x) => x.netPct), dirs = evs.map((x) => x.dirPct), funds = evs.map((x) => x.fundPct);
  const e1 = evs.filter((x) => x.entryTs < SPLIT_H1_26).map((x) => x.netPct);
  const e2 = evs.filter((x) => x.entryTs >= SPLIT_H1_26 && x.entryTs < SPLIT_Q3_26).map((x) => x.netPct);
  const e3 = evs.filter((x) => x.entryTs >= SPLIT_Q3_26).map((x) => x.netPct);
  const wins = nets.filter((x) => x > 0), losses = nets.filter((x) => x <= 0);
  const gw = wins.reduce((s, x) => s + x, 0), gl = Math.abs(losses.reduce((s, x) => s + x, 0));
  const byC = new Map(); for (const e of evs) byC.set(e.sym, (byC.get(e.sym) || 0) + e.netPct);
  const top10 = new Set([...byC.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const ex10 = evs.filter((e) => !top10.has(e.sym)).map((e) => e.netPct);
  const byCPf = new Map(); for (const e of pfEv[id]) byCPf.set(e.sym, (byCPf.get(e.sym) || 0) + e.netPct);
  const top10Pf = new Set([...byCPf.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const pf = runExact1mPortfolio(pfEv[id], { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, tieMode: 'priority_sym' });
  const pfH = runExact1mPortfolio(pfEv[id], { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, tieMode: 'priority_hash' });
  const pfEx = runExact1mPortfolio(pfEv[id], { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, dropSyms: top10Pf });
  return {
    id, n, t2d: r2(n / (DAYS_SPAN / 2)),
    wr: n ? r2((wins.length / n) * 100) : null,
    pf: gl > 0 ? r2(gw / gl) : null,
    net: n ? r3(mean(nets)) : null,
    ex10: ex10.length ? r3(mean(ex10)) : null,
    dir: n ? r3(mean(dirs)) : null,
    fund: n ? r3(mean(funds)) : null,
    t: n >= 2 ? r2(tOf(nets)) : null,
    H2_25: e1.length ? `${e1.length}/${r2(mean(e1))}` : '0/—',
    H1_26: e2.length ? `${e2.length}/${r2(mean(e2))}` : '0/—',
    Q3_26: e3.length ? `${e3.length}/${r2(mean(e3))}` : '0/—',
    st2x: st2x[id].length ? r3(mean(st2x[id])) : null,
    pfEq: pf.finalEq, hashEq: pfH.finalEq, ddA: pf.maxDdAdvPct, k: pf.killed, pfEx10: pfEx.finalEq,
  };
});

fs.writeFileSync(path.join(OUT_DIR, 'r32_cycle5_15m_blind_confirm.json'), JSON.stringify({ coinsLoaded, totalBars, pfBasketCoins: pfBasketSet.size, elapsedSec: Math.round((Date.now() - tStart) / 1000), results }, null, 2));
console.log(`\n=== R32 CYCLE 5 BLIND 15-MONTH CONFIRMATION (${coinsLoaded} coins, ${(totalBars / 1e6).toFixed(1)}M bars, 2025-07..2026-09) ===`);
console.table(results);
