/**
 * 03_r32_cycle3_hires_autopsy_and_inversion.mjs — R32 Cycle 3: Scientific Autopsy, Inversion & Ablation (`hires_s3`)
 *
 * Driven directly by Cycle 2's real evidence (ZERO blind threshold sweeps!):
 *   1) `INV_S_WHALE_SZ_LONG` (AGENTS.md Rule #3): Cycle 2 `S_WHALE_SZ_PLUS_OI` lost `-2.395% (t=-1.94)`.
 *      Test honest inverted LONG with real mark1m funding paid/received + 0.40% RT & 0.80% stress!
 *   2) Component ablation of Cycle 2 `S_HIRES_RETAIL_TRAP` (`+1.774%`, n=22 vs `RAND_SHORT_PUMP_HIRES -1.478%`):
 *      - `S_TRAP_PREM_ONLY`      (`ret24>=5 && prem15>=0.03`)
 *      - `S_TRAP_RT_WH_ONLY`     (`ret24>=5 && rtChg4h>=4 && whChg4h<=-2`)
 *      - `S_TRAP_PREM_FR`        (`ret24>=5 && prem15>=0.03 && frBps>=0`)
 *      - `S_TRAP_PREM_RT_WH_FR`  (`ret24>=5 && prem15>=0.03 && rtChg4h>=4 && whChg4h<=-2 && frBps>=0`)
 *   3) Brand-new never-tested `metrics5m.takerLS` divergence Long (`L_HIRES_TAKERLS_SKEW`):
 *      `takerLS >= 1.25` (aggressive perp taker buying!) + `rtChg4h <= -2` (retail fading!) + `prem15 <= 0` + `oiChg4h >= +1%`.
 *   4) Horizon check on `S_BOOK_DISTRIB_PRESS` (24h `-0.53%` vs 48h `+1.119%` in Cycle 2!) with era split `May-Aug` vs `Sep-Dec`!
 *   5) Era split (`H1: May-Aug 2026` vs `H2: Sep-Dec 2026`) on every arm to expose single-regime illusions immediately!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { simTradeExact1m, runExact1mPortfolio, M1, HOUR } from '../long_trigger_lab_r27_engine_fix_and_3040_plan/engine_r27_exact.mjs';
import { CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const OUT_DIR = 'research/vanilla_timing_lab/long_trigger_lab_r32_creative_1m';
const C = path.join(os.homedir(), 'token_scanner_cache');
const HIRES_DIR = path.join(C, 'hires_s3');
const FUND_DIRS = ['token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];
const T0 = Date.UTC(2026, 4, 15), T_END = Date.UTC(2026, 11, 26), SPLIT_MID = Date.UTC(2026, 8, 1);
const MAX_M = Math.round((T_END - T0) / M1), M5 = 5 * M1, MAX_M5 = Math.ceil(MAX_M / 5) + 4;
const DAYS_SPAN = (T_END - T0) / 86_400_000;
const tStart = Date.now();
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);

function loadFundingMerged(sym) {
  const map = new Map();
  for (const sub of FUND_DIRS) {
    const fp = path.join(C, sub, `${sym}.json`);
    if (!fs.existsSync(fp)) continue;
    try {
      for (const r of JSON.parse(fs.readFileSync(fp, 'utf8'))) {
        const ft = Number(r.fundingTime ?? r.calc_time ?? r[0]), fr = Number(r.fundingRate ?? r.last_funding_rate ?? r[1]);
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
  const [ft, fr] = fundArr[idx];
  if (ts - ft > 12 * HOUR) return NaN;
  const iv = (ft - fundArr[idx - 1][0]) / HOUR;
  if (!(iv >= 0.9 && iv <= 8.5)) return NaN;
  return fr * (8 / iv) * 10_000;
};

const isValidBook = (r) =>
  Array.isArray(r) && r.length >= 9 && r[0] < CUTOFF_MS && r[1] >= 0 && r[2] >= 0 && r[3] >= 0 && r[4] >= 0 &&
  Number.isFinite(+r[8]) && Math.abs(+r[8]) <= 1.0001 &&
  (r[3] + r[4] > 0 ? Math.abs(((r[3] - r[4]) / (r[3] + r[4])) - +r[8]) <= 0.02 : true);

const syms = fs.readdirSync(HIRES_DIR).filter((s) => fs.statSync(path.join(HIRES_DIR, s)).isDirectory() && !isExcludedLongSym(s) && s !== 'BTCUSDT').sort();

const ARMS = [
  { id: 'INV_S_WHALE_SZ_LONG', side: 1, dir: 'LONG', holdMin: 1440, sl: 0.12, tp: 0.25 },
  { id: 'INV_S_WHALE_SZ_LONG_48H', side: 1, dir: 'LONG', holdMin: 2880, sl: 0.15, tp: 0.30 },
  { id: 'S_TRAP_PREM_ONLY', side: -1, dir: 'SHORT', holdMin: 1440, sl: 0.12, tp: 0.25 },
  { id: 'S_TRAP_RT_WH_ONLY', side: -1, dir: 'SHORT', holdMin: 1440, sl: 0.12, tp: 0.25 },
  { id: 'S_TRAP_PREM_FR', side: -1, dir: 'SHORT', holdMin: 1440, sl: 0.12, tp: 0.25 },
  { id: 'S_TRAP_PREM_RT_WH_FR', side: -1, dir: 'SHORT', holdMin: 1440, sl: 0.12, tp: 0.25 },
  { id: 'S_BOOK_DISTRIB_48H', side: -1, dir: 'SHORT', holdMin: 2880, sl: 0.15, tp: 0.30 },
  { id: 'L_HIRES_TAKERLS_SKEW', side: 1, dir: 'LONG', holdMin: 1440, sl: 0.12, tp: 0.25 },
  { id: 'RAND_LONG_PUMP_HIRES', side: 1, dir: 'LONG', holdMin: 1440, sl: 0.12, tp: 0.25 },
  { id: 'RAND_SHORT_PUMP_FR0', side: -1, dir: 'SHORT', holdMin: 1440, sl: 0.12, tp: 0.25 },
];
const evsByArm = Object.fromEntries(ARMS.map((a) => [a.id, []]));
const st2xByArm = Object.fromEntries(ARMS.map((a) => [a.id, []]));
let seed = 20261234;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const o = new Float64Array(MAX_M), h = new Float64Array(MAX_M), l = new Float64Array(MAX_M), c = new Float64Array(MAX_M);
const bv = new Float64Array(MAX_M), qv = new Float64Array(MAX_M), cnt = new Float64Array(MAX_M), tbqv = new Float64Array(MAX_M);
const prem = new Float32Array(MAX_M), obi1 = new Float32Array(MAX_M), bookOk = new Uint8Array(MAX_M), premOk = new Uint8Array(MAX_M);
const m5Oi = new Float64Array(MAX_M5), m5Wh = new Float64Array(MAX_M5), m5Rt = new Float64Array(MAX_M5), m5Tk = new Float64Array(MAX_M5);
const pValid = new Int32Array(MAX_M + 1), pQv = new Float64Array(MAX_M + 1), pCnt = new Float64Array(MAX_M + 1), pTbqv = new Float64Array(MAX_M + 1);
const pBookOk = new Int32Array(MAX_M + 1), pObiNeg = new Int32Array(MAX_M + 1), pPremOk = new Int32Array(MAX_M + 1), pPrem = new Float64Array(MAX_M + 1);

for (const sym of syms) {
  const sDir = path.join(HIRES_DIR, sym);
  const files = fs.readdirSync(sDir).filter((f) => f.endsWith('.json')).sort();
  if (files.length < 30) continue;
  const fundArr = loadFundingMerged(sym);
  if (fundArr.length < 20) continue;

  o.fill(NaN); h.fill(NaN); l.fill(NaN); c.fill(NaN); bv.fill(NaN); qv.fill(NaN); cnt.fill(0); tbqv.fill(NaN);
  prem.fill(NaN); obi1.fill(NaN); bookOk.fill(0); premOk.fill(0);
  m5Oi.fill(NaN); m5Wh.fill(NaN); m5Rt.fill(NaN); m5Tk.fill(NaN);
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
    for (const r of (d.mark1m || [])) { const ts = +r[0], mk = +r[1]; if (ts < CUTOFF_MS && mk > 0) mkMap[String(ts)] = mk; }
    for (const r of (d.premium1m || [])) { const ts = +r[0], pv = +r[4]; if (ts < CUTOFF_MS && Number.isFinite(pv)) { const i = Math.round((ts - T0) / M1); if (i >= 0 && i < MAX_M) { prem[i] = pv * 100; premOk[i] = 1; } } }
    for (const r of (d.book1m || [])) { if (!isValidBook(r)) continue; const i = Math.round((+r[0] - T0) / M1); if (i >= 0 && i < MAX_M) { obi1[i] = +r[8]; bookOk[i] = 1; } }
    for (const r of (d.metrics5m || [])) {
      const ts = +r?.ts; if (!(ts < CUTOFF_MS)) continue;
      const i5 = Math.round((ts - T0) / M5); if (i5 < 0 || i5 >= MAX_M5) continue;
      if (+r.oiBase > 0) m5Oi[i5] = +r.oiBase;
      if (+r.topPosLS > 0) m5Wh[i5] = +r.topPosLS;
      if (+r.globalAcctLS > 0) m5Rt[i5] = +r.globalAcctLS;
      if (+r.takerLS > 0) m5Tk[i5] = +r.takerLS;
    }
  }
  if (rows < 30_000) continue;
  for (let i = minI; i <= maxI; i++) {
    const valid = c[i] > 0 && bv[i] >= 0;
    pValid[i + 1] = pValid[i] + (valid ? 1 : 0);
    pQv[i + 1] = pQv[i] + (valid ? qv[i] : 0);
    pCnt[i + 1] = pCnt[i] + (valid ? cnt[i] : 0);
    pTbqv[i + 1] = pTbqv[i] + (valid ? tbqv[i] : 0);
    const bk = bookOk[i] === 1;
    pBookOk[i + 1] = pBookOk[i] + (bk ? 1 : 0);
    pObiNeg[i + 1] = pObiNeg[i] + (bk && obi1[i] <= -0.15 ? 1 : 0);
    const pk = premOk[i] === 1;
    pPremOk[i + 1] = pPremOk[i] + (pk ? 1 : 0);
    pPrem[i + 1] = pPrem[i] + (pk ? prem[i] : 0);
  }

  const cd = Object.fromEntries(ARMS.map((a) => [a.id, -999_999]));
  const armMap = Object.fromEntries(ARMS.map((a) => [a.id, a]));
  const barsObj = { o, h, l, c, bv };
  const fire = (id, sigIdx) => {
    const a = armMap[id];
    if (sigIdx - cd[id] < 1440) return;
    cd[id] = sigIdx;
    const r = simTradeExact1m(barsObj, fundArr, mkMap, T0, MAX_M, { sym, state: id, dir: a.dir, side: a.side, sigIdx }, { maxHoldMin: a.holdMin, slFrac: a.sl, tp2Frac: a.tp, feeRt: 0.004, slOver: 0.02, recordMtm1m: true, slotNotional: 100 });
    if (r.status === 'FILLED') {
      evsByArm[id].push(r);
      const s = simTradeExact1m(barsObj, fundArr, mkMap, T0, MAX_M, { sym, state: id, dir: a.dir, side: a.side, sigIdx }, { maxHoldMin: a.holdMin, slFrac: a.sl, tp2Frac: a.tp, feeRt: 0.008, slOver: 0.04, recordMtm1m: false, slotNotional: 100 });
      if (s.status === 'FILLED') st2xByArm[id].push(s.netPct);
    }
  };

  for (let i = Math.max(minI + 1445, 1445); i <= Math.min(maxI - 2890, MAX_M - 2890); i++) {
    const m = i - 1;
    if (!(c[m] > 0 && c[m - 1440] > 0 && c[m - 15] > 0)) continue;
    if ((pValid[m + 1] - pValid[m - 1439]) !== 1440) continue;
    const qv24 = pQv[m + 1] - pQv[m - 1439], cnt24 = pCnt[m + 1] - pCnt[m - 1439];
    if (qv24 < 5_000_000 || cnt24 < 2000) continue;
    const qv15 = pQv[m + 1] - pQv[m - 14], cnt15 = pCnt[m + 1] - pCnt[m - 14];
    if (!(qv15 > 0 && cnt15 > 0)) continue;
    const tbqv15 = pTbqv[m + 1] - pTbqv[m - 14];
    const takerImb15 = (2 * tbqv15 - qv15) / qv15;
    const avgSzRatio = (qv15 / cnt15) / (qv24 / cnt24);
    const ret15 = ((c[m] - c[m - 15]) / c[m - 15]) * 100;
    const ret24 = ((c[m] - c[m - 1440]) / c[m - 1440]) * 100;

    const i5 = Math.floor(m / 5) - 1, i5_4h = i5 - 48;
    const oiChg4h = (i5_4h >= 0 && m5Oi[i5] > 0 && m5Oi[i5_4h] > 0) ? ((m5Oi[i5] - m5Oi[i5_4h]) / m5Oi[i5_4h]) * 100 : NaN;
    const whChg4h = (i5_4h >= 0 && m5Wh[i5] > 0 && m5Wh[i5_4h] > 0) ? ((m5Wh[i5] - m5Wh[i5_4h]) / m5Wh[i5_4h]) * 100 : NaN;
    const rtChg4h = (i5_4h >= 0 && m5Rt[i5] > 0 && m5Rt[i5_4h] > 0) ? ((m5Rt[i5] - m5Rt[i5_4h]) / m5Rt[i5_4h]) * 100 : NaN;
    const tkNow = i5 >= 0 ? m5Tk[i5] : NaN;
    const bkN = pBookOk[m + 1] - pBookOk[m - 14];
    const obiNegCnt = pObiNeg[m + 1] - pObiNeg[m - 14];
    const prN = pPremOk[m + 1] - pPremOk[m - 14];
    const prem15 = prN >= 12 ? (pPrem[m + 1] - pPrem[m - 14]) / prN : NaN;
    const frBps = getPriorFundNorm8hBps(fundArr, T0 + m * M1);

    const invWhSz = ret24 >= 6 && ret24 <= 35 && avgSzRatio >= 1.6 && takerImb15 <= -0.08 && ret15 <= 0.2 && Number.isFinite(oiChg4h) && oiChg4h >= 1.0 && Number.isFinite(frBps) && frBps >= 0;
    if (invWhSz) { fire('INV_S_WHALE_SZ_LONG', i); fire('INV_S_WHALE_SZ_LONG_48H', i); }
    if (ret24 >= 5 && Number.isFinite(prem15) && prem15 >= 0.03) fire('S_TRAP_PREM_ONLY', i);
    if (ret24 >= 5 && Number.isFinite(rtChg4h) && rtChg4h >= 4 && Number.isFinite(whChg4h) && whChg4h <= -2) fire('S_TRAP_RT_WH_ONLY', i);
    if (ret24 >= 5 && Number.isFinite(prem15) && prem15 >= 0.03 && Number.isFinite(frBps) && frBps >= 0) fire('S_TRAP_PREM_FR', i);
    if (ret24 >= 5 && Number.isFinite(prem15) && prem15 >= 0.03 && Number.isFinite(rtChg4h) && rtChg4h >= 4 && Number.isFinite(whChg4h) && whChg4h <= -2 && Number.isFinite(frBps) && frBps >= 0) fire('S_TRAP_PREM_RT_WH_FR', i);
    if (bkN >= 12 && obiNegCnt >= 12 && Number.isFinite(prem15) && prem15 >= 0.02 && takerImb15 <= -0.05 && ret24 >= 5) fire('S_BOOK_DISTRIB_48H', i);
    if (Number.isFinite(tkNow) && tkNow >= 1.25 && Number.isFinite(rtChg4h) && rtChg4h <= -2 && Number.isFinite(prem15) && prem15 <= 0 && Number.isFinite(oiChg4h) && oiChg4h >= 1.0 && ret24 >= -8 && ret24 <= 10) fire('L_HIRES_TAKERLS_SKEW', i);
    if (ret24 >= 6 && ret24 <= 35 && rnd() < 0.0012) fire('RAND_LONG_PUMP_HIRES', i);
    if (ret24 >= 5 && Number.isFinite(frBps) && frBps >= 0 && rnd() < 0.0012) fire('RAND_SHORT_PUMP_FR0', i);
  }
}

const results = ARMS.map(({ id }) => {
  const evs = evsByArm[id], n = evs.length;
  const nets = evs.map((e) => e.netPct), dirs = evs.map((e) => e.dirPct), funds = evs.map((e) => e.fundPct);
  const h1 = evs.filter((e) => e.entryTs < SPLIT_MID).map((e) => e.netPct);
  const h2 = evs.filter((e) => e.entryTs >= SPLIT_MID).map((e) => e.netPct);
  const wins = nets.filter((x) => x > 0), losses = nets.filter((x) => x <= 0);
  const gw = wins.reduce((s, x) => s + x, 0), gl = Math.abs(losses.reduce((s, x) => s + x, 0));
  const byCoin = new Map(); for (const e of evs) byCoin.set(e.sym, (byCoin.get(e.sym) || 0) + e.netPct);
  const top5 = new Set([...byCoin.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map((x) => x[0]));
  const pf = runExact1mPortfolio(evs, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, tieMode: 'priority_sym' });
  const pfH = runExact1mPortfolio(evs, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, tieMode: 'priority_hash' });
  const pfEx5 = runExact1mPortfolio(evs, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, dropSyms: top5 });
  return {
    id, n, t2d: r2(n / (DAYS_SPAN / 2)),
    wr: n ? r2((wins.length / n) * 100) : null,
    pf: gl > 0 ? r2(gw / gl) : null,
    net: n ? r3(mean(nets)) : null,
    dir: n ? r3(mean(dirs)) : null,
    fund: n ? r3(mean(funds)) : null,
    t: n >= 2 ? r2(tOf(nets)) : null,
    H1: h1.length ? `${h1.length}/${r2(mean(h1))}` : '0/—',
    H2: h2.length ? `${h2.length}/${r2(mean(h2))}` : '0/—',
    st2x: st2xByArm[id].length ? r3(mean(st2xByArm[id])) : null,
    eq: pf.finalEq, hashEq: pfH.finalEq, ddA: pf.maxDdAdvPct, k: pf.killed, ex5Eq: pfEx5.finalEq,
  };
});

fs.writeFileSync(path.join(OUT_DIR, 'r32_cycle3_hires_autopsy.json'), JSON.stringify({ elapsedSec: Math.round((Date.now() - tStart) / 1000), results }, null, 2));
console.log(`\n=== R32 CYCLE 3 AUTOPSY/ABLATION (hires_s3, exact mark1m, H1=May-Aug vs H2=Sep-Dec) ===`);
console.table(results);
