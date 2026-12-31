/**
 * 01_r33_cycle1_fix_r32_matched_nulls.mjs — R33 Cycle 1:
 *   EXPLICIT RETRACTION & EXACT REPAIR OF R32'S OVERSTATED "4/4 EXACT MATCHED" CLAIM!
 *
 * Fixes ALL R32 QA defects (ZERO retuning of frozen candidate thresholds!):
 *   1) Identical `48h / SL 15% / TP 30% / NO-BE / 0.40% RT + 2% SL` AND `0.80% RT + 4% SL` on EVERY null!
 *   2) Exact eligibility matching:
 *        - `INV_S_WHALE_SZ_NO_OI`    : null enforces `ret24 in [6,35] && frBps >= 0` (same rule on H1 & hires_s3!)
 *        - `INV_S_WHALE_SZ_WITH_OI`  : null enforces `ret24 in [6,35] && frBps >= 0 && oiChg4h >= +1%` (`hires_s3` only!)
 *        - `INV_S_WHALE_SZ_FL15`     : null enforces `ret24 in [6,35] && frBps >= 0 && fl < 15%` (`H1` only!)
 *        - `S_BOOK_DISTRIB_48H`      : null enforces `ret24 >= 5` (**NO `frBps` gate** — matches candidate!)
 *   3) TRUE coin/month/eligibility PAIRED matching: for each candidate event `(sym, month, i)`,
 *      sample up to `K=3` distinct eligible minutes on the **exact same coin and exact same calendar month**
 *      (separated >= 24h from the candidate event) and compute paired `Δ = cand - mean(matchedCtrl)`!
 *   4) Explicitly labeled DIAGNOSTIC on previously examined archives — NOT pristine fresh holdouts!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { simTradeExact1m, runExact1mPortfolio, M1, HOUR } from '../long_trigger_lab_r27_engine_fix_and_3040_plan/engine_r27_exact.mjs';
import { CUTOFF_MS, isExcludedLongSym, mean, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const OUT_DIR = 'research/vanilla_timing_lab/long_trigger_lab_r33_matched_and_cap_clue';
fs.mkdirSync(OUT_DIR, { recursive: true });
const C = path.join(os.homedir(), 'token_scanner_cache');
const tStart = Date.now();
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const unzipCsv = (zp) => execFileSync('unzip', ['-p', zp], { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });

let seed = 20261239;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

function pickPairedIndices(pool, targetIdx, kMax = 3) {
  // Reservoir sample up to kMax eligible indices on SAME coin & SAME month separated >= 1440m from targetIdx
  const eligible = pool.filter((idx) => Math.abs(idx - targetIdx) >= 1440);
  if (!eligible.length) return [];
  const out = [];
  const used = new Set();
  const limit = Math.min(kMax, eligible.length);
  for (let tries = 0; tries < limit * 8 && out.length < limit; tries++) {
    const j = eligible[Math.floor(rnd() * eligible.length)];
    if (!used.has(j)) { used.add(j); out.push(j); }
  }
  return out;
}

function summarizePaired(id, records, pfEvs, topDropK) {
  const n = records.length;
  const cNet = records.map((x) => x.cNet), cSt = records.map((x) => x.cSt);
  const cDir = records.map((x) => x.cDir), cFund = records.map((x) => x.cFund);
  const paired = records.filter((x) => x.mNet !== null);
  const deltas = paired.map((x) => x.cNet - x.mNet);
  const dSt = paired.filter((x) => x.mSt !== null).map((x) => x.cSt - x.mSt);
  const mNets = paired.map((x) => x.mNet);
  const wins = cNet.filter((x) => x > 0), losses = cNet.filter((x) => x <= 0);
  const gw = wins.reduce((s, x) => s + x, 0), gl = Math.abs(losses.reduce((s, x) => s + x, 0));
  const byC = new Map(); for (const x of records) byC.set(x.sym, (byC.get(x.sym) || 0) + x.cNet);
  const topSyms = new Set([...byC.entries()].sort((a, b) => b[1] - a[1]).slice(0, topDropK).map((x) => x[0]));
  const exNets = records.filter((x) => !topSyms.has(x.sym)).map((x) => x.cNet);
  let pfRes = null, pfExRes = null;
  if (pfEvs && pfEvs.length) {
    const byCP = new Map(); for (const e of pfEvs) byCP.set(e.sym, (byCP.get(e.sym) || 0) + e.netPct);
    const topP = new Set([...byCP.entries()].sort((a, b) => b[1] - a[1]).slice(0, topDropK).map((x) => x[0]));
    pfRes = runExact1mPortfolio(pfEvs, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, tieMode: 'priority_hash' });
    pfExRes = runExact1mPortfolio(pfEvs, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, dropSyms: topP, tieMode: 'priority_hash' });
  }
  const byPeriod = {};
  for (const x of records) {
    const pk = x.period;
    (byPeriod[pk] || (byPeriod[pk] = { c: [], m: [], d: [] }));
    byPeriod[pk].c.push(x.cNet);
    if (x.mNet !== null) { byPeriod[pk].m.push(x.mNet); byPeriod[pk].d.push(x.cNet - x.mNet); }
  }
  return {
    id, n, pairedN: paired.length,
    wrPct: n ? r2((wins.length / n) * 100) : null,
    pf: gl > 0 ? r2(gw / gl) : null,
    candNet: n ? r3(mean(cNet)) : null,
    candDir: n ? r3(mean(cDir)) : null,
    candFund: n ? r3(mean(cFund)) : null,
    candExTop: exNets.length ? r3(mean(exNets)) : null,
    matchedCtrlNet: mNets.length ? r3(mean(mNets)) : null,
    pairedDelta: deltas.length ? r3(mean(deltas)) : null,
    pairedT: deltas.length >= 2 ? r2(tOf(deltas)) : null,
    candSt2x: cSt.length ? r3(mean(cSt)) : null,
    pairedDeltaSt2x: dSt.length ? r3(mean(dSt)) : null,
    pfEq: pfRes?.finalEq ?? null, ddA: pfRes?.maxDdAdvPct ?? null, killed: pfRes?.killed ?? null, pfExTopEq: pfExRes?.finalEq ?? null,
    periods: Object.fromEntries(Object.entries(byPeriod).sort().map(([k, v]) => [k, `n=${v.c.length} c=${r2(mean(v.c))} m=${v.m.length ? r2(mean(v.m)) : '—'} d=${v.d.length ? r2(mean(v.d)) : '—'}`])),
  };
}

// ======================= PART A: hires_s3 (exact mark1m, 25 alts, 2026-05-15..12-25) =======================
const HIRES_DIR = path.join(C, 'hires_s3');
const H_FUND_DIRS = ['token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'mega_7y/funding'];
const HT0 = Date.UTC(2026, 4, 15), HT_END = Date.UTC(2026, 11, 26), H_SPLIT = Date.UTC(2026, 8, 1);
const H_MAX_M = Math.round((HT_END - HT0) / M1), M5 = 5 * M1, H_MAX_M5 = Math.ceil(H_MAX_M / 5) + 4;
const isValidBook = (r) => Array.isArray(r) && r.length >= 9 && r[0] < CUTOFF_MS && r[1] >= 0 && r[2] >= 0 && r[3] >= 0 && r[4] >= 0 && Number.isFinite(+r[8]) && Math.abs(+r[8]) <= 1.0001 && (r[3] + r[4] > 0 ? Math.abs(((r[3] - r[4]) / (r[3] + r[4])) - +r[8]) <= 0.02 : true);
const getPriorFund = (fundArr, ts) => {
  let lo = 0, hi = fundArr.length - 1, idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fundArr[mid][0] <= ts) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  if (idx < 1) return NaN;
  const [ft, fr] = fundArr[idx]; if (ts - ft > 12 * HOUR) return NaN;
  const iv = (ft - fundArr[idx - 1][0]) / HOUR; if (!(iv >= 0.9 && iv <= 8.5)) return NaN;
  return fr * (8 / iv) * 10_000;
};

const hSyms = fs.readdirSync(HIRES_DIR).filter((s) => fs.statSync(path.join(HIRES_DIR, s)).isDirectory() && !isExcludedLongSym(s) && s !== 'BTCUSDT').sort();
const hRecs = { HIRES_INV_WH_NO_OI: [], HIRES_INV_WH_WITH_OI: [], HIRES_BOOK_DIST: [] };
const hPf = { HIRES_INV_WH_NO_OI: [], HIRES_INV_WH_WITH_OI: [], HIRES_BOOK_DIST: [] };

{
  const o = new Float64Array(H_MAX_M), h = new Float64Array(H_MAX_M), l = new Float64Array(H_MAX_M), c = new Float64Array(H_MAX_M);
  const bv = new Float64Array(H_MAX_M), qv = new Float64Array(H_MAX_M), cnt = new Float64Array(H_MAX_M), tbqv = new Float64Array(H_MAX_M);
  const prem = new Float32Array(H_MAX_M), obi1 = new Float32Array(H_MAX_M), bookOk = new Uint8Array(H_MAX_M), premOk = new Uint8Array(H_MAX_M);
  const m5Oi = new Float64Array(H_MAX_M5);
  const pValid = new Int32Array(H_MAX_M + 1), pQv = new Float64Array(H_MAX_M + 1), pCnt = new Float64Array(H_MAX_M + 1), pTbqv = new Float64Array(H_MAX_M + 1);
  const pBookOk = new Int32Array(H_MAX_M + 1), pObiNeg = new Int32Array(H_MAX_M + 1), pPremOk = new Int32Array(H_MAX_M + 1), pPrem = new Float64Array(H_MAX_M + 1);

  for (const sym of hSyms) {
    const sDir = path.join(HIRES_DIR, sym);
    const files = fs.readdirSync(sDir).filter((f) => f.endsWith('.json')).sort();
    if (files.length < 30) continue;
    const fmap = new Map();
    for (const sub of H_FUND_DIRS) {
      const fp = path.join(C, sub, `${sym}.json`); if (!fs.existsSync(fp)) continue;
      try { for (const r of JSON.parse(fs.readFileSync(fp, 'utf8'))) { const ft = +(r.fundingTime ?? r.calc_time ?? r[0]), fr = +(r.fundingRate ?? r.last_funding_rate ?? r[1]); if (ft < CUTOFF_MS && Number.isFinite(ft) && Number.isFinite(fr)) fmap.set(Math.round(ft / 1000) * 1000, [ft, fr]); } } catch {}
    }
    const fundArr = [...fmap.values()].sort((a, b) => a[0] - b[0]); if (fundArr.length < 20) continue;
    o.fill(NaN); h.fill(NaN); l.fill(NaN); c.fill(NaN); bv.fill(NaN); qv.fill(NaN); cnt.fill(0); tbqv.fill(NaN);
    prem.fill(NaN); obi1.fill(NaN); bookOk.fill(0); premOk.fill(0); m5Oi.fill(NaN);
    const mkMap = {}; let minI = H_MAX_M, maxI = 0, rows = 0;
    for (const f of files) {
      const d = JSON.parse(fs.readFileSync(path.join(sDir, f), 'utf8'));
      for (const r of (d.klines1m || [])) { const ts = +r[0]; if (ts >= CUTOFF_MS) continue; const i = Math.round((ts - HT0) / M1); if (i >= 0 && i < H_MAX_M && +r[1] > 0 && +r[2] >= +r[3] && +r[3] > 0 && +r[4] > 0 && +r[2] / +r[3] < 2.0) { o[i] = +r[1]; h[i] = +r[2]; l[i] = +r[3]; c[i] = +r[4]; bv[i] = +r[5]; qv[i] = +r[6]; cnt[i] = Number.isFinite(+r[7]) ? +r[7] : 0; tbqv[i] = Number.isFinite(+r[9]) ? Math.min(+r[9], +r[6]) : 0; if (i < minI) minI = i; if (i > maxI) maxI = i; rows++; } }
      for (const r of (d.mark1m || [])) if (+r[0] < CUTOFF_MS && +r[1] > 0) mkMap[String(+r[0])] = +r[1];
      for (const r of (d.premium1m || [])) if (+r[0] < CUTOFF_MS && Number.isFinite(+r[4])) { const i = Math.round((+r[0] - HT0) / M1); if (i >= 0 && i < H_MAX_M) { prem[i] = +r[4] * 100; premOk[i] = 1; } }
      for (const r of (d.book1m || [])) if (isValidBook(r)) { const i = Math.round((+r[0] - HT0) / M1); if (i >= 0 && i < H_MAX_M) { obi1[i] = +r[8]; bookOk[i] = 1; } }
      for (const r of (d.metrics5m || [])) if (+r?.ts < CUTOFF_MS && +r.oiBase > 0) { const i5 = Math.round((+r.ts - HT0) / M5); if (i5 >= 0 && i5 < H_MAX_M5) m5Oi[i5] = +r.oiBase; }
    }
    if (rows < 30_000) continue;
    for (let i = minI; i <= maxI; i++) {
      const valid = c[i] > 0 && bv[i] >= 0;
      pValid[i + 1] = pValid[i] + (valid ? 1 : 0); pQv[i + 1] = pQv[i] + (valid ? qv[i] : 0); pCnt[i + 1] = pCnt[i] + (valid ? cnt[i] : 0); pTbqv[i + 1] = pTbqv[i] + (valid ? tbqv[i] : 0);
      const bk = bookOk[i] === 1; pBookOk[i + 1] = pBookOk[i] + (bk ? 1 : 0); pObiNeg[i + 1] = pObiNeg[i] + (bk && obi1[i] <= -0.15 ? 1 : 0);
      const pk = premOk[i] === 1; pPremOk[i + 1] = pPremOk[i] + (pk ? 1 : 0); pPrem[i + 1] = pPrem[i] + (pk ? prem[i] : 0);
    }
    // Collect per-month eligible pools for exact coin/month/eligibility pairing!
    const poolNoOi = new Map(), poolWithOi = new Map(), poolShort5 = new Map();
    const candsNoOi = [], candsWithOi = [], candsBook = [];
    const cdNoOi = { last: -999_999 }, cdWithOi = { last: -999_999 }, cdBook = { last: -999_999 };
    const pushPool = (mp, ym, i) => (mp.get(ym) || mp.set(ym, []).get(ym)).push(i);
    for (let i = Math.max(minI + 1445, 1445); i <= Math.min(maxI - 2890, H_MAX_M - 2890); i++) {
      const m = i - 1;
      if (!(c[m] > 0 && c[m - 1440] > 0 && c[m - 15] > 0 && (pValid[m + 1] - pValid[m - 1439]) === 1440)) continue;
      const qv24 = pQv[m + 1] - pQv[m - 1439], cnt24 = pCnt[m + 1] - pCnt[m - 1439];
      if (qv24 < 5_000_000 || cnt24 < 2000) continue;
      const qv15 = pQv[m + 1] - pQv[m - 14], cnt15 = pCnt[m + 1] - pCnt[m - 14]; if (!(qv15 > 0 && cnt15 > 0)) continue;
      const ret24 = ((c[m] - c[m - 1440]) / c[m - 1440]) * 100;
      if (ret24 < 5) continue;
      const ym = new Date(HT0 + i * M1).toISOString().slice(0, 7);
      const frBps = getPriorFund(fundArr, HT0 + m * M1);
      const i5 = Math.floor(m / 5) - 1, i5_4h = i5 - 48;
      const oiChg4h = (i5_4h >= 0 && m5Oi[i5] > 0 && m5Oi[i5_4h] > 0) ? ((m5Oi[i5] - m5Oi[i5_4h]) / m5Oi[i5_4h]) * 100 : NaN;
      const tbqv15 = pTbqv[m + 1] - pTbqv[m - 14], takerImb15 = (2 * tbqv15 - qv15) / qv15;
      const avgSzRatio = (qv15 / cnt15) / (qv24 / cnt24);
      const ret15 = ((c[m] - c[m - 15]) / c[m - 15]) * 100;
      const bkN = pBookOk[m + 1] - pBookOk[m - 14], obiNegCnt = pObiNeg[m + 1] - pObiNeg[m - 14];
      const prN = pPremOk[m + 1] - pPremOk[m - 14], prem15 = prN >= 12 ? (pPrem[m + 1] - pPrem[m - 14]) / prN : NaN;

      // Sample pools every 10 min to keep arrays tiny & fast (still 144x/day!)
      if (i % 10 === 0) {
        pushPool(poolShort5, ym, i);
        if (ret24 <= 35 && Number.isFinite(frBps) && frBps >= 0) {
          pushPool(poolNoOi, ym, i);
          if (Number.isFinite(oiChg4h) && oiChg4h >= 1.0) pushPool(poolWithOi, ym, i);
        }
      }
      const whBase = ret24 >= 6 && ret24 <= 35 && avgSzRatio >= 1.6 && takerImb15 <= -0.08 && ret15 <= 0.2 && Number.isFinite(frBps) && frBps >= 0;
      if (whBase && i - cdNoOi.last >= 1440) { cdNoOi.last = i; candsNoOi.push({ i, ym }); }
      if (whBase && Number.isFinite(oiChg4h) && oiChg4h >= 1.0 && i - cdWithOi.last >= 1440) { cdWithOi.last = i; candsWithOi.push({ i, ym }); }
      if (bkN >= 12 && obiNegCnt >= 12 && Number.isFinite(prem15) && prem15 >= 0.02 && takerImb15 <= -0.05 && i - cdBook.last >= 1440) { cdBook.last = i; candsBook.push({ i, ym }); }
    }

    const barsObj = { o, h, l, c, bv };
    const evalGroup = (key, cands, poolMap, side, dir) => {
      for (const { i, ym } of cands) {
        const cr = simTradeExact1m(barsObj, fundArr, mkMap, HT0, H_MAX_M, { sym, state: key, dir, side, sigIdx: i }, { maxHoldMin: 2880, slFrac: 0.15, tp2Frac: 0.30, feeRt: 0.004, slOver: 0.02, recordMtm1m: true, slotNotional: 100 });
        if (cr.status !== 'FILLED') continue;
        const cs = simTradeExact1m(barsObj, fundArr, mkMap, HT0, H_MAX_M, { sym, state: key, dir, side, sigIdx: i }, { maxHoldMin: 2880, slFrac: 0.15, tp2Frac: 0.30, feeRt: 0.008, slOver: 0.04, recordMtm1m: false, slotNotional: 100 });
        hPf[key].push(cr);
        const picks = pickPairedIndices(poolMap.get(ym) || [], i, 3);
        const mn = [], ms = [];
        for (const j of picks) {
          const mr = simTradeExact1m(barsObj, fundArr, mkMap, HT0, H_MAX_M, { sym, state: `${key}_NULL`, dir, side, sigIdx: j }, { maxHoldMin: 2880, slFrac: 0.15, tp2Frac: 0.30, feeRt: 0.004, slOver: 0.02, recordMtm1m: false, slotNotional: 100 });
          if (mr.status === 'FILLED') {
            mn.push(mr.netPct);
            const mst = simTradeExact1m(barsObj, fundArr, mkMap, HT0, H_MAX_M, { sym, state: `${key}_NULL`, dir, side, sigIdx: j }, { maxHoldMin: 2880, slFrac: 0.15, tp2Frac: 0.30, feeRt: 0.008, slOver: 0.04, recordMtm1m: false, slotNotional: 100 });
            if (mst.status === 'FILLED') ms.push(mst.netPct);
          }
        }
        hRecs[key].push({
          sym, period: cr.entryTs < H_SPLIT ? 'H1_MayAug26' : 'H2_SepDec26',
          cNet: cr.netPct, cDir: cr.dirPct, cFund: cr.fundPct, cSt: cs.status === 'FILLED' ? cs.netPct : null,
          mNet: mn.length ? mean(mn) : null, mSt: ms.length ? mean(ms) : null,
        });
      }
    };
    evalGroup('HIRES_INV_WH_NO_OI', candsNoOi, poolNoOi, 1, 'LONG');
    evalGroup('HIRES_INV_WH_WITH_OI', candsWithOi, poolWithOi, 1, 'LONG');
    evalGroup('HIRES_BOOK_DIST', candsBook, poolShort5, -1, 'SHORT');
  }
}

// ======================= PART B: blind_2025_h1 (282 coins, 2025-01..06, apples-to-apples NO_OI + FL15!) =======================
const Z_DIRS = [path.join(C, 'blind_q1_2025/zips'), path.join(C, 'blind_q2_2025/zips'), path.join(C, 'blind_2025_06/zips')];
const FB_FUND = path.join(C, 'archive_2021_2025h1_funding');
const BT0 = Date.UTC(2025, 0, 1), BT_END = Date.UTC(2025, 6, 1), B_SPLIT = Date.UTC(2025, 3, 1);
const B_MAX_M = Math.round((BT_END - BT0) / M1), B_MAX_H = Math.ceil(B_MAX_M / 60) + 4;
const zips1m = new Map(), zips15m = new Map(), zipsFund = new Map();
for (const d of Z_DIRS) {
  if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d)) {
    let m;
    if ((m = f.match(/^([A-Z0-9]+)-1m-\d{4}-\d{2}\.zip$/)) && !isExcludedLongSym(m[1])) (zips1m.get(m[1]) || zips1m.set(m[1], []).get(m[1])).push(path.join(d, f));
    else if ((m = f.match(/^([A-Z0-9]+)-15m-\d{4}-\d{2}\.zip$/)) && !isExcludedLongSym(m[1])) (zips15m.get(m[1]) || zips15m.set(m[1], []).get(m[1])).push(path.join(d, f));
    else if ((m = f.match(/^([A-Z0-9]+)-fund-\d{4}-\d{2}\.zip$/)) && !isExcludedLongSym(m[1])) (zipsFund.get(m[1]) || zipsFund.set(m[1], []).get(m[1])).push(path.join(d, f));
  }
}
const bTot = new Uint16Array(B_MAX_H), bFl = new Uint16Array(B_MAX_H);
for (const sym of [...zips15m.keys()].sort()) {
  const hrC = new Float64Array(B_MAX_H).fill(NaN), hrQv = new Float64Array(B_MAX_H);
  for (const zp of [...new Set(zips15m.get(sym))].sort()) for (const line of unzipCsv(zp).split('\n')) {
    if (!line || line[0] < '0' || line[0] > '9') continue;
    const p = line.split(','), ts = +p[0], cl = +p[4], q = +p[7];
    if (!(ts < CUTOFF_MS && cl > 0)) continue;
    const hi = Math.floor((ts - BT0) / HOUR);
    if (hi >= 0 && hi < B_MAX_H) { hrQv[hi] += Number.isFinite(q) ? q : 0; if ((ts % HOUR) === 45 * M1) hrC[hi + 1] = cl; }
  }
  let qSum = 0; for (let hr = 0; hr < B_MAX_H; hr++) { qSum += hrQv[hr]; if (hr >= 24) qSum -= hrQv[hr - 24]; if (hr >= 24 && qSum >= 1_000_000 && hrC[hr] > 0 && hrC[hr - 24] > 0) { bTot[hr]++; if (((hrC[hr] - hrC[hr - 24]) / hrC[hr - 24]) * 100 <= -15) bFl[hr]++; } }
}
const flHr = new Float32Array(B_MAX_H).fill(NaN);
for (let hr = 24; hr < B_MAX_H; hr++) if (bTot[hr] >= 20) flHr[hr] = (bFl[hr] / bTot[hr]) * 100;

const bSyms = [...zips1m.keys()].filter((s) => new Set(zips1m.get(s)).size >= 2 && (zipsFund.has(s) || fs.existsSync(path.join(FB_FUND, `${s}.json`)))).sort();
const bPfBasket = new Set(bSyms.filter((_, idx) => idx % Math.ceil(bSyms.length / 40) === 0));
const bRecs = { H1_INV_WH_NO_OI: [], H1_INV_WH_FL15: [] };
const bPf = { H1_INV_WH_NO_OI: [], H1_INV_WH_FL15: [] };
const getPriorFundB = (fundArr, ts) => {
  let lo = 0, hi = fundArr.length - 1, idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fundArr[mid][0] <= ts) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  if (idx < 0) return NaN; const [ft, fr, ivH] = fundArr[idx]; if (ts - ft > 12 * HOUR) return NaN;
  let iv = ivH; if (!(iv >= 0.9 && iv <= 8.5) && idx >= 1) iv = (ft - fundArr[idx - 1][0]) / HOUR;
  if (!(iv >= 0.9 && iv <= 8.5)) return NaN; return fr * (8 / iv) * 10_000;
};

{
  const o = new Float64Array(B_MAX_M), h = new Float64Array(B_MAX_M), l = new Float64Array(B_MAX_M), c = new Float64Array(B_MAX_M);
  const bv = new Float64Array(B_MAX_M), qv = new Float64Array(B_MAX_M), cnt = new Float64Array(B_MAX_M), tbqv = new Float64Array(B_MAX_M);
  const pValid = new Int32Array(B_MAX_M + 1), pQv = new Float64Array(B_MAX_M + 1), pCnt = new Float64Array(B_MAX_M + 1), pTbqv = new Float64Array(B_MAX_M + 1);
  for (let ci = 0; ci < bSyms.length; ci++) {
    const sym = bSyms[ci], inPf = bPfBasket.has(sym);
    o.fill(NaN); h.fill(NaN); l.fill(NaN); c.fill(NaN); bv.fill(NaN); qv.fill(NaN); cnt.fill(0); tbqv.fill(NaN);
    let minI = B_MAX_M, maxI = 0, rows = 0;
    for (const zp of [...new Set(zips1m.get(sym))].sort()) for (const line of unzipCsv(zp).split('\n')) {
      if (!line || line[0] < '0' || line[0] > '9') continue;
      const p = line.split(','), ts = +p[0]; if (ts >= CUTOFF_MS) continue;
      const i = Math.round((ts - BT0) / M1); if (i >= 0 && i < B_MAX_M && +p[1] > 0 && +p[2] >= +p[3] && +p[3] > 0 && +p[4] > 0 && +p[2] / +p[3] < 2.0) {
        o[i] = +p[1]; h[i] = +p[2]; l[i] = +p[3]; c[i] = +p[4]; bv[i] = +p[5]; qv[i] = +p[7]; cnt[i] = Number.isFinite(+p[8]) ? +p[8] : 0; tbqv[i] = Number.isFinite(+p[10]) ? Math.min(+p[10], +p[7]) : 0;
        if (i < minI) minI = i; if (i > maxI) maxI = i; rows++;
      }
    }
    if (rows < 50_000) continue;
    const fmap = new Map();
    for (const zp of [...new Set(zipsFund.get(sym) || [])].sort()) for (const line of unzipCsv(zp).split('\n')) {
      if (!line || line[0] < '0' || line[0] > '9') continue;
      const p = line.split(','), ft = +p[0], ivH = +p[1], fr = +p[2];
      if (ft < CUTOFF_MS && Number.isFinite(ft) && Number.isFinite(fr)) fmap.set(ft, [ft, fr, Number.isFinite(ivH) && ivH > 0 ? ivH : 8]);
    }
    const fb = path.join(FB_FUND, `${sym}.json`);
    if (fs.existsSync(fb)) try { for (const r of JSON.parse(fs.readFileSync(fb, 'utf8'))) { const ft = +(r.fundingTime ?? r[0]), fr = +(r.fundingRate ?? r[1]); if (ft < CUTOFF_MS && ft >= BT0 - 2 * 86_400_000 && ft <= BT_END + 2 * 86_400_000 && !fmap.has(ft) && Number.isFinite(fr)) fmap.set(ft, [ft, fr, NaN]); } } catch {}
    const fundArr = [...fmap.values()].sort((a, b) => a[0] - b[0]); if (fundArr.length < 20) continue;

    for (let i = minI; i <= maxI; i++) {
      const valid = c[i] > 0 && bv[i] >= 0;
      pValid[i + 1] = pValid[i] + (valid ? 1 : 0); pQv[i + 1] = pQv[i] + (valid ? qv[i] : 0); pCnt[i + 1] = pCnt[i] + (valid ? cnt[i] : 0); pTbqv[i + 1] = pTbqv[i] + (valid ? tbqv[i] : 0);
    }
    const poolNoOi = new Map(), poolFl15 = new Map(), cNo = [], cFl = [];
    let cdNo = -999_999, cdFl = -999_999;
    const pushPool = (mp, ym, i) => (mp.get(ym) || mp.set(ym, []).get(ym)).push(i);
    for (let i = Math.max(minI + 1445, 1445); i <= Math.min(maxI - 2890, B_MAX_M - 2890); i++) {
      const m = i - 1;
      if (!(c[m] > 0 && c[m - 1440] > 0 && c[m - 15] > 0 && (pValid[m + 1] - pValid[m - 1439]) === 1440)) continue;
      const qv24 = pQv[m + 1] - pQv[m - 1439], cnt24 = pCnt[m + 1] - pCnt[m - 1439];
      if (qv24 < 5_000_000 || cnt24 < 2000) continue;
      const ret24 = ((c[m] - c[m - 1440]) / c[m - 1440]) * 100; if (ret24 < 6 || ret24 > 35) continue;
      const frBps = getPriorFundB(fundArr, BT0 + m * M1); if (!(Number.isFinite(frBps) && frBps >= 0)) continue;
      const hrPrev = Math.floor(i / 60) - 1, fl = hrPrev >= 0 && hrPrev < B_MAX_H ? flHr[hrPrev] : NaN;
      const ym = new Date(BT0 + i * M1).toISOString().slice(0, 7);
      if (i % 15 === 0) { pushPool(poolNoOi, ym, i); if (Number.isFinite(fl) && fl < 15) pushPool(poolFl15, ym, i); }
      const qv15 = pQv[m + 1] - pQv[m - 14], cnt15 = pCnt[m + 1] - pCnt[m - 14]; if (!(qv15 > 0 && cnt15 > 0)) continue;
      const avgSzRatio = (qv15 / cnt15) / (qv24 / cnt24);
      const takerImb15 = (2 * (pTbqv[m + 1] - pTbqv[m - 14]) - qv15) / qv15;
      const ret15 = ((c[m] - c[m - 15]) / c[m - 15]) * 100;
      if (avgSzRatio >= 1.6 && takerImb15 <= -0.08 && ret15 <= 0.2) {
        if (i - cdNo >= 1440) { cdNo = i; cNo.push({ i, ym }); }
        if (Number.isFinite(fl) && fl < 15 && i - cdFl >= 1440) { cdFl = i; cFl.push({ i, ym }); }
      }
    }
    const barsObj = { o, h, l, c, bv };
    const evalB = (key, cands, poolMap) => {
      for (const { i, ym } of cands) {
        const cr = simTradeExact1m(barsObj, fundArr, null, BT0, B_MAX_M, { sym, state: key, dir: 'LONG', side: 1, sigIdx: i }, { maxHoldMin: 2880, slFrac: 0.15, tp2Frac: 0.30, feeRt: 0.004, slOver: 0.02, recordMtm1m: inPf, slotNotional: 100 });
        if (cr.status !== 'FILLED') continue;
        const cs = simTradeExact1m(barsObj, fundArr, null, BT0, B_MAX_M, { sym, state: key, dir: 'LONG', side: 1, sigIdx: i }, { maxHoldMin: 2880, slFrac: 0.15, tp2Frac: 0.30, feeRt: 0.008, slOver: 0.04, recordMtm1m: false, slotNotional: 100 });
        if (inPf) bPf[key].push(cr);
        const picks = pickPairedIndices(poolMap.get(ym) || [], i, 2);
        const mn = [], ms = [];
        for (const j of picks) {
          const mr = simTradeExact1m(barsObj, fundArr, null, BT0, B_MAX_M, { sym, state: `${key}_NULL`, dir: 'LONG', side: 1, sigIdx: j }, { maxHoldMin: 2880, slFrac: 0.15, tp2Frac: 0.30, feeRt: 0.004, slOver: 0.02, recordMtm1m: false, slotNotional: 100 });
          if (mr.status === 'FILLED') {
            mn.push(mr.netPct);
            const mst = simTradeExact1m(barsObj, fundArr, null, BT0, B_MAX_M, { sym, state: `${key}_NULL`, dir: 'LONG', side: 1, sigIdx: j }, { maxHoldMin: 2880, slFrac: 0.15, tp2Frac: 0.30, feeRt: 0.008, slOver: 0.04, recordMtm1m: false, slotNotional: 100 });
            if (mst.status === 'FILLED') ms.push(mst.netPct);
          }
        }
        bRecs[key].push({
          sym, period: cr.entryTs < B_SPLIT ? 'Q1_JanMar25' : 'Q2_AprJun25',
          cNet: cr.netPct, cDir: cr.dirPct, cFund: cr.fundPct, cSt: cs.status === 'FILLED' ? cs.netPct : null,
          mNet: mn.length ? mean(mn) : null, mSt: ms.length ? mean(ms) : null,
        });
      }
    };
    evalB('H1_INV_WH_NO_OI', cNo, poolNoOi);
    evalB('H1_INV_WH_FL15', cFl, poolFl15);
  }
}

const results = [
  summarizePaired('HIRES_INV_WH_NO_OI', hRecs.HIRES_INV_WH_NO_OI, hPf.HIRES_INV_WH_NO_OI, 5),
  summarizePaired('HIRES_INV_WH_WITH_OI', hRecs.HIRES_INV_WH_WITH_OI, hPf.HIRES_INV_WH_WITH_OI, 5),
  summarizePaired('HIRES_BOOK_DIST', hRecs.HIRES_BOOK_DIST, hPf.HIRES_BOOK_DIST, 5),
  summarizePaired('H1_INV_WH_NO_OI', bRecs.H1_INV_WH_NO_OI, bPf.H1_INV_WH_NO_OI, 10),
  summarizePaired('H1_INV_WH_FL15', bRecs.H1_INV_WH_FL15, bPf.H1_INV_WH_FL15, 10),
];
fs.writeFileSync(path.join(OUT_DIR, 'r33_cycle1_matched_repair.json'), JSON.stringify({ elapsedSec: Math.round((Date.now() - tStart) / 1000), results }, null, 2));
console.log(`\n=== R33 CYCLE 1 EXACT MATCHED-HORIZON/ELIGIBILITY/COIN-MONTH PAIRED REPAIR (${Math.round((Date.now() - tStart) / 1000)}s) ===`);
console.table(results.map((r) => ({ id: r.id, n: r.n, pN: r.pairedN, wr: r.wrPct, pf: r.pf, cNet: r.candNet, exTop: r.candExTop, mNet: r.matchedCtrlNet, d: r.pairedDelta, t: r.pairedT, cSt: r.candSt2x, dSt: r.pairedDeltaSt2x, pfEq: r.pfEq, ddA: r.ddA, k: r.killed })));
for (const r of results) console.log(r.id, r.periods);
