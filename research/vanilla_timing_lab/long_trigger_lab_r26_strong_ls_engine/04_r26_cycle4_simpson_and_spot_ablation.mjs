/**
 * 04_r26_cycle4_simpson_and_spot_ablation.mjs — R26 Cycle 4:
 *   SIMPSON'S-PARADOX-FREE `flPct` BUCKET AUTOPSY + TRUE `REAL spot1m` vs `PERP-ONLY` ABLATION
 *   ON `2026-11-26 .. 2026-12-26` (329c, 196 real `spot1m`, exact `BTC 1m`, exact `markByTime`)!
 *
 *   Directly answers 3 decisive questions (ZERO new tuned thresholds!):
 *     1) Do `SL_A_EARLY_ACCUM` and `SL_B_COIL_DRIFT_RS` beat `RAND_LONG` **WITHIN the SAME `flPct` bucket**
 *        (`fl<15%`, `15..30%`, `fl>=30%`), OR was their Cycle 1 alpha just riding a `fl>=30%` bounce?!
 *     2) On the **exact same 196 real-spot coins & exact same 1m bars**, how much does **TRUE `spot1m` CVD**
 *        (`SL_A_REAL_SPOT`: `spotCvd>=15 && spot-perp>=8 && basis<=0`) add over **`PERP-ONLY`**
 *        (`SL_A_PERP_ONLY`: `perpCvd>=15`, NO spot check!) — pure apples-to-apples provenance ablation!
 *     3) Same exact provenance ablation for `SL_B_COIL_DRIFT_RS` (with `hasSpot` vs `NO spot1m`!)
 *        AND `CTRL_A_TOP18_24H_MONV2` with vs without the 1-rule `flPct >= 30%` SHORT veto!
 *        Plus checks `STRONG_LONG` (`flPct >= 30%`!) vs `RAND_LONG` (`flPct >= 30%`)!
 *
 *   Also saves `r26_cycle4_simpson_and_spot_ablation.json` & verifies `10/10` protected hashes!
 *   Trial ledger: +1 provenance ablation pair (`SL_A_PERP_ONLY`, `SL_B_NOSPOT`), +1 router check (`NO_FLUSH_SH`) -> 770 global / 639 Long.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import { scoreScaleFreeMonV2, WALLET_A_SL_CAP_FRAC } from '../../../src/engine/walletAMlMonitor.js';
import { simTradeExact1m, runExact1mPortfolio, M1, HOUR, DAY } from './engine_r26_exact.mjs';
import { CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine';
const C = path.join(os.homedir(), 'token_scanner_cache');
const P_DIR = path.join(C, 'token_scanner_30d_1m_coins'), E_DIR = path.join(C, 'token_scanner_30d_enriched');
const MON_V2 = JSON.parse(fs.readFileSync('models/wallet_a_monitor_v2.json', 'utf8'));
const tStart = Date.now();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);

const T0 = Date.UTC(2026, 10, 25), T_END = Date.UTC(2026, 11, 27);
const MAX_M = Math.round((T_END - T0) / M1), MAX_H = Math.ceil(MAX_M / 60) + 4;
const ENTRY_STATES = new Set(['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT']);

// Exact BTC 1m
const btcC = new Float64Array(MAX_M).fill(NaN);
for (const f of fs.readdirSync(path.join(C, 'hires_s3/BTCUSDT')).filter((x) => x.endsWith('.json')).sort()) {
  for (const r of (JSON.parse(fs.readFileSync(path.join(C, 'hires_s3/BTCUSDT', f), 'utf8')).klines1m || [])) { const i = Math.round((r[0] - T0) / M1); if (i >= 0 && i < MAX_M && r[4] > 0) btcC[i] = r[4]; }
}
const getBtc = (m, b) => (m >= b && btcC[m] > 0 && btcC[m - b] > 0) ? ((btcC[m] - btcC[m - b]) / btcC[m - b]) * 100 : NaN;
const meta = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_meta.json'), 'utf8'));
const getBtc24Meta = (closeTs) => { const v = Number(meta.btcChangeByTime?.[String(Math.floor(closeTs / 900_000) * 900_000 - 900_000)]); return Number.isFinite(v) ? v : 0; };
const allSyms = fs.readdirSync(P_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedLongSym(s)).sort();

// Pass 1: exact 1m top-18 roster + exact 1m flPct / brPct
const TOP_K = 18, topVals = new Float32Array(MAX_M * TOP_K);
const bTot = new Uint16Array(MAX_M), bFl = new Uint16Array(MAX_M), bGr = new Uint16Array(MAX_M);
for (const sym of allSyms) {
  const raw = JSON.parse(fs.readFileSync(path.join(P_DIR, `${sym}.json`), 'utf8'));
  const cArr = new Float64Array(MAX_M).fill(NaN), bvArr = new Float64Array(MAX_M).fill(NaN); let minI = MAX_M, maxI = 0;
  for (const r of (raw.perp1m || [])) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0) / M1); if (i >= 0 && i < MAX_M && r[4] > 0 && r[2] >= r[3] && r[3] > 0) { cArr[i] = r[4]; bvArr[i] = r[5]; if (i < minI) minI = i; if (i > maxI) maxI = i; } }
  const qvP = new Float64Array(MAX_M + 1); for (let i = minI; i <= maxI; i++) qvP[i + 1] = qvP[i] + (cArr[i] > 0 && bvArr[i] > 0 ? bvArr[i] * cArr[i] : 0);
  for (let m = Math.max(1440, minI + 1440); m <= maxI; m++) {
    const cn = cArr[m], cp = cArr[m - 1440]; if (!(cn > 0 && cp > 0)) continue;
    const ch = ((cn - cp) / cp) * 100, ach = Math.abs(ch); bTot[m]++; if (ch <= -8) bFl[m]++; if (ch > 0) bGr[m]++;
    if (ach < 8 || qvP[m + 1] - qvP[m - 1439] < 5_000_000) continue;
    const base = m * TOP_K; if (ach <= topVals[base + TOP_K - 1]) continue;
    let p = TOP_K - 1; while (p > 0 && topVals[base + p - 1] < ach) { topVals[base + p] = topVals[base + p - 1]; p--; } topVals[base + p] = ach;
  }
}
const flPct1m = new Float32Array(MAX_M).fill(33.3), brPct1m = new Float32Array(MAX_M).fill(36.5);
for (let m = 1440; m < MAX_M; m++) if (bTot[m] >= 20) { flPct1m[m] = (bFl[m] / bTot[m]) * 100; brPct1m[m] = (bGr[m] / bTot[m]) * 100; }

const makeMon = (hold) => (ageMin, ctx) => {
  const mIdx = clamp(Math.floor((ctx.barTs - T0) / M1) - 1, 0, MAX_M - 1);
  const res = scoreScaleFreeMonV2(MON_V2, { slDistPct: ctx.slDistPct, fracTime: clamp(ageMin / hold, 0, 1.5), slLeftPct: ctx.slLeftPct, curR: ctx.curR, mfe: ctx.mfePct, flNow: flPct1m[mIdx], brNow: brPct1m[mIdx] });
  return res.available && res.prob >= 0.55 ? { shouldClose: true, reason: 'MONV2' } : null;
};

const KEYS = ['SL_A_REAL_SPOT', 'SL_A_PERP_ONLY', 'SL_B_REAL_SPOT', 'SL_B_NO_SPOT', 'RAND_LONG_SPOT_UNIV', 'CTRL_A_24H_MONV2', 'CTRL_A_NO_FLUSH_SH', 'CTRL_A_SL_FL30', 'SL_A_PLUS_SL_B_REAL'];
const evs = Object.fromEntries(KEYS.map((k) => [k, []]));
let seed = 99999; const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

for (const sym of allSyms) {
  const raw = JSON.parse(fs.readFileSync(path.join(P_DIR, `${sym}.json`), 'utf8'));
  const enr = JSON.parse(fs.readFileSync(path.join(E_DIR, `${sym}.json`), 'utf8'));
  const po = new Float64Array(MAX_M).fill(NaN), ph = new Float64Array(MAX_M).fill(NaN), pl = new Float64Array(MAX_M).fill(NaN), pc = new Float64Array(MAX_M).fill(NaN), pbv = new Float64Array(MAX_M).fill(NaN), ptbb = new Float64Array(MAX_M).fill(NaN);
  const so = new Float64Array(MAX_M).fill(NaN), sh = new Float64Array(MAX_M).fill(NaN), sl = new Float64Array(MAX_M).fill(NaN), sc = new Float64Array(MAX_M).fill(NaN), sbv = new Float64Array(MAX_M).fill(NaN), stbb = new Float64Array(MAX_M).fill(NaN);
  let minI = MAX_M, maxI = 0, perpRows = 0;
  for (const r of (raw.perp1m || [])) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { po[i] = r[1]; ph[i] = r[2]; pl[i] = r[3]; pc[i] = r[4]; pbv[i] = r[5]; ptbb[i] = Math.min(r[6], r[5]); if (i < minI) minI = i; if (i > maxI) maxI = i; perpRows++; } }
  for (const r of (raw.spot1m || [])) { if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0) / M1); if (i >= 0 && i < MAX_M && r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0 && r[2] / r[3] < 2.0) { so[i] = r[1]; sh[i] = r[2]; sl[i] = r[3]; sc[i] = r[4]; sbv[i] = r[5]; stbb[i] = Math.min(r[6], r[5]); } }
  if (perpRows < 5000) continue;
  const oi1h = new Float64Array(MAX_H).fill(NaN), whale1h = new Float64Array(MAX_H).fill(NaN), retail1h = new Float64Array(MAX_H).fill(NaN);
  for (const [k, dst] of [['oi1h', oi1h], ['whale1h', whale1h], ['retail1h', retail1h]]) if (enr[k]) for (const [ts, v] of Object.entries(enr[k])) { const hi = Math.round((+ts - T0) / HOUR); if (hi >= 0 && hi < MAX_H && +v > 0) dst[hi] = +v; }
  const fm = new Map(), bd = new Set(); for (const e of (enr.fundingArr || [])) { const rt = +e?.time, rr = +e?.rate; if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue; const bk = Math.round(rt / M1) * M1; if (fm.has(bk)) { if (Math.abs(fm.get(bk) - rr) > 1e-8) bd.add(bk); } else fm.set(bk, rr); } for (const bk of bd) fm.delete(bk);
  const fund = [...fm.entries()].sort((a, b) => a[0] - b[0]), mkMap = enr.markByTime || {};
  const getH = (arr, m, backH = 0) => { const hi = Math.round((Math.floor((T0 + (m + 1) * M1 - 55 * M1) / HOUR) * HOUR - backH * HOUR - T0) / HOUR); return (hi >= 0 && hi < MAX_H && Number.isFinite(arr[hi])) ? arr[hi] : NaN; };

  const pQvP = new Float64Array(MAX_M + 1), pTbP = new Float64Array(MAX_M + 1), sQvP = new Float64Array(MAX_M + 1), sTbP = new Float64Array(MAX_M + 1), r2P = new Float64Array(MAX_M + 1);
  for (let i = minI; i <= maxI; i++) {
    const pq = (pc[i] > 0 && pbv[i] > 0) ? pbv[i] * pc[i] : 0; pQvP[i + 1] = pQvP[i] + pq; pTbP[i + 1] = pTbP[i] + (pq > 0 ? ptbb[i] * pc[i] : 0);
    const sq = (sc[i] > 0 && sbv[i] > 0) ? sbv[i] * sc[i] : 0; sQvP[i + 1] = sQvP[i] + sq; sTbP[i + 1] = sTbP[i] + (sq > 0 ? stbb[i] * sc[i] : 0);
    const rr = (i > minI && pc[i] > 0 && pc[i - 1] > 0) ? Math.log(pc[i] / pc[i - 1]) : 0; r2P[i + 1] = r2P[i] + rr * rr;
  }
  const bars = { o: po, h: ph, l: pl, c: pc, bv: pbv };
  const cd = Object.fromEntries(KEYS.map((k) => [k, -1])); let fPtr = 0;

  for (let m = Math.max(1450, minI + 1450); m <= Math.min(MAX_M - 1500, maxI - 2); m++) {
    const cm = pc[m]; if (!(cm > 0 && pbv[m] > 0 && pc[m - 1440] > 0)) continue;
    const qv24 = pQvP[m + 1] - pQvP[m - 1439]; if (qv24 < 5_000_000) continue;
    const closeTs = T0 + (m + 1) * M1; while (fPtr < fund.length && fund[fPtr][0] <= closeTs) fPtr++; if (fPtr < 2) continue;
    const fr = fund[fPtr - 1][1], prevFr = fund[fPtr - 2][1], iv = (fund[fPtr - 1][0] - fund[fPtr - 2][0]) / HOUR;
    if (closeTs - fund[fPtr - 1][0] > Math.max(iv, 1) * HOUR + 15 * M1) continue;
    const frBps = ((iv >= 0.9 && iv <= 8.5) ? fr * (8 / iv) : fr) * 10000;
    const oiN = getH(oi1h, m, 0), oi1 = getH(oi1h, m, 1), oi4 = getH(oi1h, m, 4);
    const oiKnown = oiN > 0 && oi4 > 0, oi1Known = oiN > 0 && oi1 > 0;
    const oiChg4 = oiKnown ? ((oiN - oi4) / oi4) * 100 : NaN, oiChg1 = oi1Known ? ((oiN - oi1) / oi1) * 100 : NaN;
    const fl = flPct1m[m];
    const chg24 = ((cm - pc[m - 1440]) / pc[m - 1440]) * 100, chg4 = pc[m - 240] > 0 ? ((cm - pc[m - 240]) / pc[m - 240]) * 100 : NaN, chg1 = pc[m - 60] > 0 ? ((cm - pc[m - 60]) / pc[m - 60]) * 100 : NaN;
    const sQv15 = sQvP[m + 1] - sQvP[m - 14], pQv15 = pQvP[m + 1] - pQvP[m - 14];
    const hasSpot = sc[m] > 0 && sQv15 >= 15_000;
    const perpCvd15 = pQv15 > 0 ? ((2 * (pTbP[m + 1] - pTbP[m - 14]) - pQv15) / pQv15) * 100 : NaN;
    const spotCvd15 = hasSpot ? ((2 * (sTbP[m + 1] - sTbP[m - 14]) - sQv15) / sQv15) * 100 : NaN;
    const basisPct = hasSpot ? ((cm - sc[m]) / sc[m]) * 100 : NaN;

    if (oiKnown && hasSpot) {
      const rv1 = Math.sqrt((r2P[m + 1] - r2P[m - 59]) / 60), rv24 = Math.sqrt((r2P[m + 1] - r2P[m - 1439]) / 1440);
      const volR15 = (pQvP[m + 1] - pQvP[m - 239]) > 0 ? pQv15 / ((pQvP[m + 1] - pQvP[m - 239]) / 16) : NaN;
      const btc1 = getBtc(m, 60), btc4 = getBtc(m, 240);
      let hi2 = -Infinity, hi4 = -Infinity;
      if (chg24 <= 12) for (let k = m - 240; k < m; k++) { if (ph[k] > hi4) hi4 = ph[k]; if (k >= m - 120 && ph[k] > hi2) hi2 = ph[k]; }
      const slAReal = chg24 >= 2 && chg24 <= 12 && spotCvd15 >= 15 && (spotCvd15 - perpCvd15) >= 8 && basisPct <= 0 && frBps <= 1 && oiChg4 >= 1 && cm > hi2;
      const slAPerp = chg24 >= 2 && chg24 <= 12 && perpCvd15 >= 15 && frBps <= 1 && oiChg4 >= 1 && cm > hi2;
      const slBReal = chg24 < 10 && rv24 > 0 && (rv1 / rv24) <= 0.70 && Number.isFinite(btc1) && Number.isFinite(btc4) && (chg1 - btc1) >= 0.8 && (chg4 - btc4) >= 1.5 && volR15 >= 1.5 && cm > hi4 && frBps <= 1 && oi1Known && oiChg1 >= 0;
      const fire = (k, cond) => {
        if (!cond || m < cd[k]) return; cd[k] = m + 360;
        const r = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, { sym, state: k, dir: 'LONG', side: 1, sigIdx: m + 1 }, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.004, slOver: 0.02, monFn: makeMon(1440), recordMtm1m: true });
        if (r.status === 'FILLED') evs[k].push({ ...r, flAtEntry: fl });
      };
      fire('SL_A_REAL_SPOT', slAReal);
      fire('SL_A_PERP_ONLY', slAPerp);
      fire('SL_B_REAL_SPOT', slBReal);
      fire('SL_A_PLUS_SL_B_REAL', slAReal || slBReal);
      fire('RAND_LONG_SPOT_UNIV', rnd() < 0.00055);
    } else if (oiKnown && !hasSpot) {
      const rv1 = Math.sqrt((r2P[m + 1] - r2P[m - 59]) / 60), rv24 = Math.sqrt((r2P[m + 1] - r2P[m - 1439]) / 1440);
      const volR15 = (pQvP[m + 1] - pQvP[m - 239]) > 0 ? pQv15 / ((pQvP[m + 1] - pQvP[m - 239]) / 16) : NaN;
      const btc1 = getBtc(m, 60), btc4 = getBtc(m, 240);
      let hi4 = -Infinity; if (chg24 < 10 && rv24 > 0 && rv1 / rv24 <= 0.70) for (let k = m - 240; k < m; k++) if (ph[k] > hi4) hi4 = ph[k];
      if (chg24 < 10 && rv24 > 0 && (rv1 / rv24) <= 0.70 && Number.isFinite(btc1) && Number.isFinite(btc4) && (chg1 - btc1) >= 0.8 && (chg4 - btc4) >= 1.5 && volR15 >= 1.5 && cm > hi4 && frBps <= 1 && oi1Known && oiChg1 >= 0 && m >= cd.SL_B_NO_SPOT) {
        cd.SL_B_NO_SPOT = m + 360;
        const r = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, { sym, state: 'SL_B_NO_SPOT', dir: 'LONG', side: 1, sigIdx: m + 1 }, { maxHoldMin: 1440, slFrac: 0.12, tp2Frac: 0.25, feeRt: 0.004, slOver: 0.02, monFn: makeMon(1440), recordMtm1m: true });
        if (r.status === 'FILLED') evs.SL_B_NO_SPOT.push({ ...r, flAtEntry: fl });
      }
    }

    // Native top-18 Control A
    const ach = Math.abs(chg24);
    if (ach < 8 || !(ach >= topVals[m * TOP_K + TOP_K - 1] && topVals[m * TOP_K] > 0) || m < cd.CTRL_A_24H_MONV2) continue;
    const candles = new Array(48); let ok = true, pB = 0, pS = 0, ptB = 0, ptS = 0, sB = 0, sS = 0, stB = 0, stS = 0, sTotV = 0, hs12 = true;
    for (let b = 0; b < 48; b++) {
      const end = m - (47 - b) * 15, st = end - 14; if (!(po[st] > 0 && pc[end] > 0)) { ok = false; break; }
      let hh = -Infinity, ll = Infinity, vv = 0, tq = 0, shh = -Infinity, sll = Infinity, svv = 0, stq = 0;
      for (let k = st; k <= end; k++) {
        if (!(ph[k] > 0 && pl[k] > 0)) { ok = false; break; } if (ph[k] > hh) hh = ph[k]; if (pl[k] < ll) ll = pl[k];
        if (pbv[k] > 0) { const q = pbv[k] * pc[k]; vv += q; tq += ptbb[k] * pc[k]; }
        if (b >= 36 && hs12) { if (!(so[k] > 0 && sc[k] > 0)) hs12 = false; else { if (sh[k] > shh) shh = sh[k]; if (sl[k] < sll) sll = sl[k]; if (sbv[k] > 0) { const sq = sbv[k] * sc[k]; svv += sq; stq += stbb[k] * sc[k]; } } }
      }
      if (!ok) break; candles[b] = { openTime: T0 + st * M1, open: po[st], high: hh, low: ll, close: pc[end], volume: vv };
      if (b >= 36) { const rg = Math.max(hh - ll, 1e-9), sh0 = Math.min(1, Math.max(0, (pc[end] - ll) / rg)); pB += vv * sh0; pS += vv * (1 - sh0); ptB += tq; ptS += (vv - tq); if (hs12) { const srg = Math.max(shh - sll, 1e-9), ssh = Math.min(1, Math.max(0, (sc[end] - sll) / srg)); sB += svv * ssh; sS += svv * (1 - ssh); stB += stq; stS += (svv - stq); sTotV += svv; } }
    }
    if (!ok) continue;
    const vSp = hs12 && sTotV > 0 && sc[m] > 0;
    const pBl = 0.7 * ((ptB + ptS) > 0 ? ((ptB - ptS) / (ptB + ptS)) * 100 : 0) + 0.3 * ((pB + pS) > 0 ? ((pB - pS) / (pB + pS)) * 100 : 0);
    const sBl = vSp ? (0.7 * ((stB + stS) > 0 ? ((stB - stS) / (stB + stS)) * 100 : 0) + 0.3 * ((sB + sS) > 0 ? ((sB - sS) / (sB + sS)) * 100 : 0)) : pBl * 0.72;
    if (Math.abs(sBl) < 6) continue;
    const topLS = getH(whale1h, m, 0), retLS = getH(retail1h, m, 0);
    const ev = evaluateToken({ symbol: sym, exchange: 'BINANCE', price: cm, change24hPct: chg24, quoteVolume24h: qv24, candles, fundingRate: fr, fundingVelocity: fr - prevFr, nextFundingTimeMs: fund[fPtr - 1][0] + Math.round(Math.max(1, iv)) * HOUR, oiUsd: oiKnown ? oiN : 0, oiChangePct: oiKnown ? oiChg4 : 0, oiDivergenceBearish: false, perpSpotBasisPct: vSp ? ((cm - sc[m]) / sc[m]) * 100 : 0, topTraderLongShortRatio: Number.isFinite(topLS) && topLS > 0 ? topLS : 1.0, retailLongRatioPct: Number.isFinite(retLS) && retLS > 0 ? (retLS / (1 + retLS)) * 100 : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50), liqFlushDetected: chg24 <= -14 && oiKnown && oiChg4 <= -8, hasOnChainData: false, btcRelativeStrengthPct: chg24 - getBtc24Meta(closeTs), pumpAgeLegs: chg24 > 60 ? 3 : chg24 > 25 ? 2 : 1, evaluatedAtMs: closeTs, perpCvdSlope: pBl, spotCvdSlope: sBl });
    const st = ev.state.code; if (!ENTRY_STATES.has(st)) continue;
    cd.CTRL_A_24H_MONV2 = m + 1 + 480;
    const side = ev.tradePlan.direction === 'LONG' ? 1 : -1;
    const slD = ev.tradePlan.entryZone > 0 ? Math.abs((ev.tradePlan.stopLoss - ev.tradePlan.entryZone) / ev.tradePlan.entryZone) : 0.03;
    const t2D = ev.tradePlan.entryZone > 0 ? Math.abs((ev.tradePlan.tp2 - ev.tradePlan.entryZone) / ev.tradePlan.entryZone) : 0.05;
    const r = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, { sym, state: st, dir: ev.tradePlan.direction, side, sigIdx: m + 1 }, { maxHoldMin: 1440, slFrac: Math.min(WALLET_A_SL_CAP_FRAC, slD), tp2Frac: t2D, useTp1Be: false, feeRt: 0.004, slOver: 0.02, monFn: makeMon(1440), recordMtm1m: true });
    if (r.status === 'FILLED') {
      const rec = { ...r, flAtEntry: fl }; evs.CTRL_A_24H_MONV2.push(rec);
      if (!(side === -1 && fl >= 30)) evs.CTRL_A_NO_FLUSH_SH.push(rec);
      if (st === 'STRONG_LONG' && fl >= 30) evs.CTRL_A_SL_FL30.push(rec);
    }
  }
}

const bkt = (a) => Object.fromEntries([['fl<15', 0, 15], ['15..30', 15, 30], ['fl>=30', 30, 101]].map(([lbl, lo, hi]) => { const s = a.filter((x) => x.flAtEntry >= lo && x.flAtEntry < hi); return [lbl, s.length ? { n: s.length, wr: r2((s.filter((x) => x.netPct > 0).length / s.length) * 100), avg: r3(mean(s.map((x) => x.netPct))), d: r3(mean(s.map((x) => x.dirPct))), f: r3(mean(s.map((x) => x.fundPct))) } : { n: 0 }]; }));
const summ = (k) => {
  const a = evs[k]; if (!a.length) return { n: 0 };
  const dm = new Map(), cm = new Map(); for (const x of a) { const dy = Math.floor(x.entryTs / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.netPct; b[1]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x.netPct); }
  const top = [...cm.entries()].sort((u, v) => v[1] - u[1]);
  const pf = runExact1mPortfolio(a, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true });
  const pfD5 = runExact1mPortfolio(a, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true, dropSyms: new Set(top.slice(0, 5).map(([s]) => s)) });
  return { n: a.length, coins: cm.size, wr: r2((a.filter((x) => x.netPct > 0).length / a.length) * 100), avg: r3(mean(a.map((x) => x.netPct))), dir: r3(mean(a.map((x) => x.dirPct))), fund: r3(mean(a.map((x) => x.fundPct))), dayT: r2(tOf([...dm.values()].map(([s, c]) => s / c))), eq1m: pf.finalEq, ddA: pf.maxDdAdvPct, kill: pf.killed, d5_eq: pfD5.finalEq, byFl: bkt(a) };
};
const out = { lab: 'long_trigger_lab_r26_strong_ls_engine_cycle4', elapsedSec: r2((Date.now() - tStart) / 1000), trialLedgerUpdate: { previousGlobal: 767, newAblationVariants: 3, conservativeGlobal: 770, previousLong: 636, newLong: 639 }, results: Object.fromEntries(KEYS.map((k) => [k, summ(k)])) };
fs.writeFileSync(`${DIR}/r26_cycle4_simpson_and_spot_ablation.json`, JSON.stringify(out, null, 2) + '\n');
console.log('\n=== R26 CYCLE 4: SIMPSON-FREE flPct BUCKETS + TRUE SPOT1M PROVENANCE ABLATION ===');
for (const k of KEYS) {
  const s = out.results[k]; if (!s.n) { console.log(k, 'ZERO'); continue; }
  console.log(`${k.padEnd(22)} | n=${String(s.n).padStart(4)} WR=${s.wr}% avg=${s.avg}%(d=${s.dir},f=${s.fund}) t=${s.dayT} 1mEq=$${s.eq1m}(ddA=${s.ddA}%,d5=$${s.d5_eq})`);
  console.log(`   byFl: fl<15=${JSON.stringify(s.byFl['fl<15'])} | 15..30=${JSON.stringify(s.byFl['15..30'])} | fl>=30=${JSON.stringify(s.byFl['fl>=30'])}`);
}
// Verify 10/10 protected hashes!
const before = JSON.parse(fs.readFileSync(`${DIR}/protected_hashes_before.json`, 'utf8'));
const mismatches = [], after = {};
for (const [rel, h0] of Object.entries(before.hashes)) { const h1 = crypto.createHash('sha256').update(fs.readFileSync(rel)).digest('hex'); after[rel] = h1; if (h1 !== h0) mismatches.push({ rel, h0, h1 }); }
fs.writeFileSync(`${DIR}/protected_hashes_after.json`, JSON.stringify({ checkedAt: new Date().toISOString(), total: before.total, matched: before.total - mismatches.length, mismatches, hashes: after }, null, 2) + '\n');
console.log(`\nPROTECTED HASHES: ${before.total - mismatches.length}/${before.total} mismatches=${mismatches.length}`);
