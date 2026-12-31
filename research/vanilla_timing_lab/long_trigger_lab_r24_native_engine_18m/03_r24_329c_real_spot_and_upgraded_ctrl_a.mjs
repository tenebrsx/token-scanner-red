/**
 * 03_r24_329c_real_spot_and_upgraded_ctrl_a.mjs — R24 Cycle 3:
 *   BLIND 30-DAY (`2026-11-26 .. 2026-12-26`, 329 coins, 14.2M perp1m + 8.4M REAL spot1m!)
 *   LIVE-PARITY & REAL-SPOT AUDIT OF UNMODIFIED `src/engine/stateMachine.js` `evaluateToken()`!
 *
 *   Compares 5 arms strictly read-only on `stateMachine.js`:
 *     - `L0_PROXY_8H`         : `0.72 * perpCvdProxy`, `basis=0` (exact same proxy inputs as R24 Cycle 1 15m!)
 *     - `L0_PROXY_WIDE_12H`   : `L0` entries, `12h` wide + `15%` SL cap (blind replicate of `A1_NATIVE_WIDE_12H`!)
 *     - `L1_LIVE_PARITY_8H`   : REAL `spot1m` + REAL `perp1m` `0.7*taker + 0.3*candleProxy` (`binance.js:126-152`!),
 *                               REAL `perpSpotBasisPct`, REAL `oi1h/whale1h/retail1h`, REAL `markByTime`!
 *                               (Falls back to `0.72 * perpCvd` ONLY when real `spot1m` unavailable, exact live rule!)
 *     - `L2_LIVE_PARITY_12H`  : `L1` exact entries, `12h` wide + `15%` SL cap!
 *     - `L3_REAL_SPOT_CNDL_8H`: REAL `spot1m` & `perp1m` pure candle-CVD (`0` taker blend) + REAL basis (`8h` live exit)!
 *     - `L4_REAL_SPOT_CNDL_12H`: `L3` exact entries, `12h` wide + `15%` SL cap!
 *
 *   Also breaks down EVERY arm by `hasSpot === true` vs `hasSpot === false` AND by exact Control A state
 *   (`STRONG_LONG`, `CAPITULATION_FLIP`, `STRONG_SHORT`, `FLIP_SHORT`)!
 *   Reports `PAPER_12BP`, `MID_20BP_SL05`, and `REAL_40BP_SL2` side-by-side.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import { M1, M15, HOUR, DAY, CUTOFF_MS, isExcludedLongSym, mean, std, median, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r24_native_engine_18m';
const OUT = `${DIR}/r24_cycle3_329c_live_parity.json`;
const TRADE_DUMP = `${DIR}/r24_cycle3_329c_live_parity_trades.jsonl`;
const C = path.join(os.homedir(), 'token_scanner_cache');
const P_DIR = path.join(C, 'token_scanner_30d_1m_coins');
const E_DIR = path.join(C, 'token_scanner_30d_enriched');

const meta = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_meta.json'), 'utf8'));
const btcMap = meta.btcChangeByTime || {};
const getBtcChg24 = (closeTs) => {
  const k = String(Math.floor(closeTs / M15) * M15 - M15); // strict causal lag 15m
  const v = Number(btcMap[k]);
  return Number.isFinite(v) ? v : 0;
};

const T0 = Date.UTC(2026, 10, 25, 0, 0, 0);
const T_END = Date.UTC(2026, 11, 27, 0, 0, 0);
const MAX_M = Math.round((T_END - T0) / M1);
const MAX_H = Math.ceil(MAX_M / 60) + 4;
const ENTRY_STATES = new Set(['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT']);

const allSyms = fs.readdirSync(P_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedLongSym(s)).sort();

let markHits = 0, markFallback = 0;

function loadCoin(sym) {
  const pf = path.join(P_DIR, `${sym}.json`);
  const ef = path.join(E_DIR, `${sym}.json`);
  if (!fs.existsSync(pf) || !fs.existsSync(ef)) return null;
  const raw = JSON.parse(fs.readFileSync(pf, 'utf8'));
  const enr = JSON.parse(fs.readFileSync(ef, 'utf8'));
  const po = new Float64Array(MAX_M).fill(NaN), ph = new Float64Array(MAX_M).fill(NaN), pl = new Float64Array(MAX_M).fill(NaN), pc = new Float64Array(MAX_M).fill(NaN);
  const pbv = new Float64Array(MAX_M).fill(NaN), ptbb = new Float64Array(MAX_M).fill(NaN);
  const so = new Float64Array(MAX_M).fill(NaN), sh = new Float64Array(MAX_M).fill(NaN), sl = new Float64Array(MAX_M).fill(NaN), sc = new Float64Array(MAX_M).fill(NaN);
  const sbv = new Float64Array(MAX_M).fill(NaN), stbb = new Float64Array(MAX_M).fill(NaN);
  let minIdx = MAX_M, maxIdx = 0, perpRows = 0, spotRows = 0;
  for (const r of (raw.perp1m || [])) {
    if (r[0] >= CUTOFF_MS) continue;
    const i = Math.round((r[0] - T0) / M1);
    if (i < 0 || i >= MAX_M || !(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
    po[i] = r[1]; ph[i] = r[2]; pl[i] = r[3]; pc[i] = r[4]; pbv[i] = r[5]; ptbb[i] = Math.min(r[6], r[5]);
    if (i < minIdx) minIdx = i; if (i > maxIdx) maxIdx = i; perpRows++;
  }
  for (const r of (raw.spot1m || [])) {
    if (r[0] >= CUTOFF_MS) continue;
    const i = Math.round((r[0] - T0) / M1);
    if (i < 0 || i >= MAX_M || !(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
    so[i] = r[1]; sh[i] = r[2]; sl[i] = r[3]; sc[i] = r[4]; sbv[i] = r[5]; stbb[i] = Math.min(r[6], r[5]);
    if (r[5] > 0) spotRows++;
  }
  const oi1h = new Float64Array(MAX_H).fill(NaN), whale1h = new Float64Array(MAX_H).fill(NaN), retail1h = new Float64Array(MAX_H).fill(NaN);
  for (const [k, dst] of [['oi1h', oi1h], ['whale1h', whale1h], ['retail1h', retail1h]]) {
    const src = enr[k]; if (!src) continue;
    for (const [ts, v] of Object.entries(src)) { const hi = Math.round((+ts - T0) / HOUR); if (hi >= 0 && hi < MAX_H && +v > 0) dst[hi] = +v; }
  }
  const fMap = new Map(), bad = new Set();
  for (const e of (enr.fundingArr || [])) {
    const rt = +e?.time, rr = +e?.rate;
    if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
    const bk = Math.round(rt / M1) * M1;
    if (fMap.has(bk)) { if (Math.abs(fMap.get(bk) - rr) > 1e-8) bad.add(bk); } else fMap.set(bk, rr);
  }
  for (const bk of bad) fMap.delete(bk);
  const markByTime = enr.markByTime || {};
  return { po, ph, pl, pc, pbv, ptbb, so, sh, sl, sc, sbv, stbb, oi1h, whale1h, retail1h, minIdx, maxIdx, perpRows, spotRows, fund: [...fMap.entries()].sort((a, b) => a[0] - b[0]), markByTime };
}

const getH = (arr, m, backH = 0) => {
  const execTs = T0 + (m + 1) * M1;
  const hTs = Math.floor((execTs - 55 * M1) / HOUR) * HOUR - backH * HOUR;
  const hi = Math.round((hTs - T0) / HOUR);
  return (hi >= 0 && hi < MAX_H && Number.isFinite(arr[hi])) ? arr[hi] : NaN;
};

function buildCandles(d, m) {
  const out = new Array(48);
  let pBuy = 0, pSell = 0, ptBuy = 0, ptSell = 0;
  let hasSpot12 = true, sBuy = 0, sSell = 0, stBuy = 0, stSell = 0, sTotV = 0;
  for (let b = 0; b < 48; b++) {
    const end = m - (47 - b) * 15, st = end - 14;
    if (!(d.po[st] > 0 && d.pc[end] > 0)) return null;
    let hh = -Infinity, ll = Infinity, vv = 0, tq = 0;
    let shh = -Infinity, sll = Infinity, svv = 0, stq = 0;
    for (let k = st; k <= end; k++) {
      if (!(d.ph[k] > 0 && d.pl[k] > 0)) return null;
      if (d.ph[k] > hh) hh = d.ph[k]; if (d.pl[k] < ll) ll = d.pl[k];
      if (d.pbv[k] > 0) { const q = d.pbv[k] * d.pc[k]; vv += q; tq += d.ptbb[k] * d.pc[k]; }
      if (b >= 36 && hasSpot12) {
        if (!(d.so[k] > 0 && d.sc[k] > 0)) { hasSpot12 = false; }
        else {
          if (d.sh[k] > shh) shh = d.sh[k]; if (d.sl[k] < sll) sll = d.sl[k];
          if (d.sbv[k] > 0) { const sq = d.sbv[k] * d.sc[k]; svv += sq; stq += d.stbb[k] * d.sc[k]; }
        }
      }
    }
    const cl = d.pc[end];
    out[b] = { openTime: T0 + st * M1, open: d.po[st], high: hh, low: ll, close: cl, volume: vv };
    if (b >= 36) {
      const rg = Math.max(hh - ll, 1e-9), sh = Math.min(1, Math.max(0, (cl - ll) / rg));
      pBuy += vv * sh; pSell += vv * (1 - sh);
      ptBuy += tq; ptSell += (vv - tq);
      if (hasSpot12) {
        const scl = d.sc[end];
        const srg = Math.max(shh - sll, 1e-9), ssh = Math.min(1, Math.max(0, (scl - sll) / srg));
        sBuy += svv * ssh; sSell += svv * (1 - ssh);
        stBuy += stq; stSell += (svv - stq);
        sTotV += svv;
      }
    }
  }
  const perpCvdProxy = (pBuy + pSell) > 0 ? ((pBuy - pSell) / (pBuy + pSell)) * 100 : 0;
  const perpCvdTaker = (ptBuy + ptSell) > 0 ? ((ptBuy - ptSell) / (ptBuy + ptSell)) * 100 : 0;
  const perpCvdBlend = perpCvdTaker * 0.7 + perpCvdProxy * 0.3;
  const validSpot = hasSpot12 && sTotV > 0 && d.sc[m] > 0;
  const spotCvdProxy = validSpot ? ((sBuy - sSell) / (sBuy + sSell)) * 100 : NaN;
  const spotCvdTaker = validSpot ? ((stBuy - stSell) / (stBuy + stSell)) * 100 : NaN;
  const spotCvdBlend = validSpot ? (spotCvdTaker * 0.7 + spotCvdProxy * 0.3) : NaN;
  const basisPct = (validSpot && d.sc[m] > 0) ? ((d.pc[m] - d.sc[m]) / d.sc[m]) * 100 : 0;
  return { candles: out, perpCvdProxy, perpCvdBlend, validSpot, spotCvdProxy, spotCvdBlend, basisPct };
}

function getSettleMark(d, ft) {
  const mk = Number(d.markByTime[String(ft)]);
  if (mk > 0) { markHits++; return mk; }
  const fi = Math.round((ft - T0) / M1);
  if (fi >= 0 && fi < MAX_M && d.pc[fi] > 0) { markFallback++; return d.pc[fi]; }
  return NaN;
}

function simNative(d, eIdx, dir, plan, mode, feeRt = 0.0012, slOver = 0) {
  const maxHold = mode === 'WIDE_12H' ? 720 : 480;
  if (eIdx < 0 || eIdx + maxHold >= MAX_M) return null;
  const ep = d.po[eIdx]; if (!(ep > 0 && d.pbv[eIdx] > 0)) return null;
  const side = dir === 'LONG' ? 1 : -1;
  const entryTs = T0 + eIdx * M1;
  let slPx, tp1Px = null, tp2Px = null, tp1Hit = false, tp1Fill = null;
  if (mode === 'WIDE_12H') {
    slPx = side === 1 ? ep * 0.85 : ep * 1.15;
  } else {
    const slR = plan.entryZone > 0 ? (plan.stopLoss - plan.entryZone) / plan.entryZone : -0.03 * side;
    const t1R = plan.entryZone > 0 ? (plan.tp1 - plan.entryZone) / plan.entryZone : 0.025 * side;
    const t2R = plan.entryZone > 0 ? (plan.tp2 - plan.entryZone) / plan.entryZone : 0.05 * side;
    slPx = ep * (1 + Math.max(-0.15, Math.min(0.15, slR)));
    tp1Px = ep * (1 + t1R); tp2Px = ep * (1 + t2R);
  }
  let exIdx = eIdx + maxHold, exPx = d.po[exIdx], reason = 'TIME';
  if (!(exPx > 0)) return null;
  let fLo = 0, fHi = d.fund.length - 1, fp = d.fund.length;
  while (fLo <= fHi) { const mid = (fLo + fHi) >> 1; if (d.fund[mid][0] >= entryTs) { fp = mid; fHi = mid - 1; } else fLo = mid + 1; }
  let cumF = 0;
  for (let i = 0; i < maxHold; i++) {
    const k = eIdx + i; const op = d.po[k], lo = d.pl[k], hi = d.ph[k];
    if (!(op > 0 && lo > 0 && hi >= lo)) return null;
    const barTs = T0 + k * M1;
    while (fp < d.fund.length && d.fund[fp][0] <= barTs) {
      const [ft, fr] = d.fund[fp];
      if (ft >= entryTs) { const sm = getSettleMark(d, ft); if (!(sm > 0)) return null; cumF += (-side) * (sm / ep) * fr * 100; }
      fp++;
    }
    if ((side === 1 && lo <= slPx) || (side === -1 && hi >= slPx)) {
      exPx = side === 1 ? Math.min(op, slPx) * (1 - slOver) : Math.max(op, slPx) * (1 + slOver);
      exIdx = k + 1; reason = tp1Hit ? 'BE' : 'SL'; break;
    }
    if (tp2Px !== null && ((side === 1 && hi >= tp2Px) || (side === -1 && lo <= tp2Px))) {
      exPx = tp2Px; exIdx = k + 1; reason = 'TP2'; break;
    }
    if (tp1Px !== null && !tp1Hit && ((side === 1 && hi >= tp1Px) || (side === -1 && lo <= tp1Px))) {
      tp1Hit = true; tp1Fill = tp1Px; slPx = ep;
    }
  }
  const exitTs = T0 + exIdx * M1;
  if (!d.fund.length || d.fund[0][0] > entryTs || d.fund[d.fund.length - 1][0] < exitTs) return null;
  while (fp < d.fund.length && d.fund[fp][0] < exitTs) {
    const [ft, fr] = d.fund[fp]; if (ft >= entryTs) { const sm = getSettleMark(d, ft); if (!(sm > 0)) return null; cumF += (-side) * (sm / ep) * fr * 100; }
    fp++;
  }
  const bEx = tp1Hit ? 0.5 * tp1Fill + 0.5 * exPx : exPx;
  const gross = side * ((bEx - ep) / ep) * 100;
  const fee = ((feeRt / 2) + (feeRt / 2) * (bEx / ep)) * 100;
  return { entryTs, exitTs, exitIdx: exIdx, reason, dir: gross - fee, fund: cumF, tot: gross - fee + cumF };
}

const ARMS = ['L0_PROXY_8H', 'L0_PROXY_WIDE_12H', 'L1_LIVE_PARITY_8H', 'L2_LIVE_PARITY_12H', 'L3_REAL_SPOT_CNDL_8H', 'L4_REAL_SPOT_CNDL_12H'];
const stats = Object.fromEntries(ARMS.map((k) => [k, { raw: 0, cens: 0, fills: [] }]));
let evalHotMins = 0, nativeCalls = 0, totalPerpBars = 0, totalSpotBars = 0, coinsLoaded = 0, coinsWithSpot = 0;
const tradeFd = fs.openSync(TRADE_DUMP, 'w');
const tStart = Date.now();

console.log(`Running R24 Cycle 3 REAL-SPOT Live Parity across ${allSyms.length} coins (2026-11-26..12-26)...`);
for (let ci = 0; ci < allSyms.length; ci++) {
  const sym = allSyms[ci];
  const d = loadCoin(sym);
  if (!d || d.perpRows < 5000) continue;
  coinsLoaded++; totalPerpBars += d.perpRows; totalSpotBars += d.spotRows;
  if (d.spotRows >= 5000) coinsWithSpot++;

  const qvP = new Float64Array(MAX_M + 1);
  for (let i = d.minIdx; i <= d.maxIdx; i++) qvP[i + 1] = qvP[i] + ((d.pc[i] > 0 && d.pbv[i] > 0) ? d.pbv[i] * d.pc[i] : 0);
  const busy = Object.fromEntries(ARMS.map((k) => [k, -1]));
  let fPtr = 0;
  for (let m = Math.max(1450, d.minIdx + 1450); m <= Math.min(MAX_M - 725, d.maxIdx - 2); m++) {
    const cm = d.pc[m], bvm = d.pbv[m]; if (!(cm > 0 && bvm > 0 && d.pc[m - 1440] > 0)) continue;
    const chg24 = ((cm - d.pc[m - 1440]) / d.pc[m - 1440]) * 100;
    if (Math.abs(chg24) < 8) continue;
    const qv24 = qvP[m + 1] - qvP[m - 1439];
    if (qv24 < 5_000_000) continue;
    evalHotMins++;

    const n0 = m >= busy.L0_PROXY_8H || m >= busy.L0_PROXY_WIDE_12H;
    const n1 = m >= busy.L1_LIVE_PARITY_8H || m >= busy.L2_LIVE_PARITY_12H;
    const n3 = m >= busy.L3_REAL_SPOT_CNDL_8H || m >= busy.L4_REAL_SPOT_CNDL_12H;
    if (!n0 && !n1 && !n3) continue;

    const closeTs = T0 + (m + 1) * M1;
    while (fPtr < d.fund.length && d.fund[fPtr][0] <= closeTs) fPtr++;
    if (fPtr < 2) continue;
    const fr = d.fund[fPtr - 1][1], prevFr = d.fund[fPtr - 2][1];
    const iv = (d.fund[fPtr - 1][0] - d.fund[fPtr - 2][0]) / HOUR;
    if (closeTs - d.fund[fPtr - 1][0] > Math.max(iv, 1) * HOUR + 15 * M1) continue;

    const built = buildCandles(d, m); if (!built) continue;
    const s0 = built.perpCvdProxy * 0.72;
    const s1 = built.validSpot ? built.spotCvdBlend : built.perpCvdBlend * 0.72;
    const s3 = built.validSpot ? built.spotCvdProxy : built.perpCvdProxy * 0.72;
    const p0 = n0 && Math.abs(s0) >= 6;
    const p1 = n1 && Math.abs(s1) >= 6;
    const p3 = n3 && Math.abs(s3) >= 6;
    if (!p0 && !p1 && !p3) continue;

    const oiN = getH(d.oi1h, m, 0), oi4 = getH(d.oi1h, m, 4);
    const oiChg = (oiN > 0 && oi4 > 0) ? ((oiN - oi4) / oi4) * 100 : 0;
    const topLS = getH(d.whale1h, m, 0);
    const retLS = getH(d.retail1h, m, 0);
    const retailPct = Number.isFinite(retLS) && retLS > 0 ? (retLS / (1 + retLS)) * 100 : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50);
    const btcChg = getBtcChg24(closeTs);
    const oiDiv = (() => {
      if (!(oiN > 0 && oi4 > 0)) return false;
      const pk = Math.max(getH(d.oi1h, m, 2) || 0, getH(d.oi1h, m, 3) || 0, oi4);
      let l4 = -Infinity, pv = -Infinity;
      for (let b = 44; b < 48; b++) if (built.candles[b].high > l4) l4 = built.candles[b].high;
      for (let b = 36; b < 44; b++) if (built.candles[b].high > pv) pv = built.candles[b].high;
      return l4 > pv && oiN < pk * 0.96;
    })();
    const baseSnap = {
      symbol: sym, exchange: 'BINANCE', price: cm, change24hPct: chg24, quoteVolume24h: qv24,
      candles: built.candles, fundingRate: fr, fundingVelocity: fr - prevFr,
      nextFundingTimeMs: d.fund[fPtr - 1][0] + Math.round(Math.max(1, iv)) * HOUR,
      oiUsd: oiN > 0 ? oiN : 0, oiChangePct: oiChg, oiDivergenceBearish: oiDiv,
      perpSpotBasisPct: 0, topTraderLongShortRatio: Number.isFinite(topLS) && topLS > 0 ? topLS : 1.0,
      retailLongRatioPct: retailPct, liqFlushDetected: chg24 <= -14 && oiChg <= -8,
      hasOnChainData: false, btcRelativeStrengthPct: chg24 - btcChg,
      pumpAgeLegs: chg24 > 60 ? 3 : chg24 > 25 ? 2 : 1, evaluatedAtMs: closeTs,
    };

    const runPair = (arm8, arm12, pCvd, sCvd, basis, hasRealSpot) => {
      nativeCalls++;
      const ev = evaluateToken({ ...baseSnap, perpCvdSlope: pCvd, spotCvdSlope: sCvd, perpSpotBasisPct: basis });
      const stCode = ev.state.code; if (!ENTRY_STATES.has(stCode)) return;
      const dir = ev.tradePlan.direction;
      for (const [k, mode] of [[arm8, 'LIVE_8H'], [arm12, 'WIDE_12H']]) {
        if (m < busy[k]) continue;
        const S = stats[k]; S.raw++;
        busy[k] = m + 1 + (mode === 'WIDE_12H' ? 720 : 480);
        const p12 = simNative(d, m + 1, dir, ev.tradePlan, mode, 0.0012, 0);
        const p20 = simNative(d, m + 1, dir, ev.tradePlan, mode, 0.0020, 0.005);
        const p40 = simNative(d, m + 1, dir, ev.tradePlan, mode, 0.0040, 0.02);
        if (!p12 || !p20 || !p40) { S.cens++; continue; }
        busy[k] = p12.exitIdx;
        const rec = { arm: k, sym, hasRealSpot, state: stCode, dir, score: ev.convictionScore, basis: r3(basis), t: p12.entryTs, exitTs: p12.exitTs, rsn: p40.reason, p12: r3(p12.tot), p20: r3(p20.tot), p40: r3(p40.tot), d40: r3(p40.dir), f40: r3(p40.fund) };
        S.fills.push(rec); fs.writeSync(tradeFd, JSON.stringify(rec) + '\n');
      }
    };
    if (p0) runPair('L0_PROXY_8H', 'L0_PROXY_WIDE_12H', built.perpCvdProxy, s0, 0, false);
    if (p1) runPair('L1_LIVE_PARITY_8H', 'L2_LIVE_PARITY_12H', built.perpCvdBlend, s1, built.basisPct, built.validSpot);
    if (p3) runPair('L3_REAL_SPOT_CNDL_8H', 'L4_REAL_SPOT_CNDL_12H', built.perpCvdProxy, s3, built.basisPct, built.validSpot);
  }
  if ((ci + 1) % 50 === 0 || ci === allSyms.length - 1) {
    console.log(`  [${ci + 1}/${allSyms.length}] ${((Date.now() - tStart) / 1000) | 0}s | RSS=${Math.round(process.memoryUsage().rss / 1e6)}MB | L0=${stats.L0_PROXY_8H.fills.length} L1=${stats.L1_LIVE_PARITY_8H.fills.length} L3=${stats.L3_REAL_SPOT_CNDL_8H.fills.length}`);
  }
}
fs.closeSync(tradeFd);

const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
const pfSim = (list, field, slot = 0.03) => {
  const f = [...list].sort((a, b) => a.t - b.t);
  let eq = 1000, peak = 1000, dd = 0, kill = false, n = 0; const open = [];
  for (const tr of f) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.t) {
      const c = open.shift(); eq += (1000 * slot) * (c[field] / 100);
      if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
    }
    if (kill || open.length >= 18 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); n++;
  }
  while (open.length) {
    const c = open.shift(); eq += (1000 * slot) * (c[field] / 100);
    if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
  }
  return { n, eq: r2(eq), dd: r2(dd), kill };
};
const sliceSumm = (arr) => {
  if (!arr.length) return { n: 0 };
  const dm = new Map(), cm = new Map();
  for (const x of arr) { const dy = Math.floor(x.t / DAY); let b = dm.get(dy); if (!b) { b = [0, 0]; dm.set(dy, b); } b[0] += x.p40; b[1]++; cm.set(x.sym, (cm.get(x.sym) || 0) + x.p40); }
  const top = [...cm.entries()].sort((a, b) => b[1] - a[1]);
  const ex = (k) => { const dr = new Set(top.slice(0, k).map(([s]) => s)); const s = arr.filter((x) => !dr.has(x.sym)); return s.length ? r3(mean(s.map((x) => x.p40))) : null; };
  return {
    n: arr.length, coins: cm.size,
    p12_wr: r2((arr.filter((x) => x.p12 > 0).length / arr.length) * 100), p12_avg: r3(mean(arr.map((x) => x.p12))),
    m20_wr: r2((arr.filter((x) => x.p20 > 0).length / arr.length) * 100), m20_avg: r3(mean(arr.map((x) => x.p20))),
    r40_wr: r2((arr.filter((x) => x.p40 > 0).length / arr.length) * 100), r40_avg: r3(mean(arr.map((x) => x.p40))),
    d40: r3(mean(arr.map((x) => x.d40))), f40: r3(mean(arr.map((x) => x.f40))),
    med40: r3(median(arr.map((x) => x.p40))), dayT: r2(tOf([...dm.values()].map(([s, c]) => s / c))),
    exTop1: ex(1), exTop5: ex(5), top3: top.slice(0, 3).map(([s, v]) => [s, r2(v)]),
    pf3_p12: pfSim(arr, 'p12', 0.03), pf3_r40: pfSim(arr, 'p40', 0.03),
  };
};

const armsOut = {};
for (const k of ARMS) {
  const f = stats[k].fills;
  const byState = {};
  for (const sc of ['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT']) byState[sc] = sliceSumm(f.filter((x) => x.state === sc));
  armsOut[k] = {
    raw: stats[k].raw, cens: stats[k].cens, all: sliceSumm(f),
    longOnly: sliceSumm(f.filter((x) => x.dir === 'LONG')),
    shortOnly: sliceSumm(f.filter((x) => x.dir === 'SHORT')),
    hasRealSpot: sliceSumm(f.filter((x) => x.hasRealSpot)),
    noRealSpot: sliceSumm(f.filter((x) => !x.hasRealSpot)),
    byState,
  };
}
const out = {
  lab: 'long_trigger_lab_r24_native_engine_18m_cycle3_329c_live_parity',
  span: ['2026-11-26', '2026-12-26'],
  audit: { coinsLoaded, coinsWithSpot, totalPerpBars, totalSpotBars, evalHotMins, nativeCalls, markHits, markFallback, elapsedSec: r2((Date.now() - tStart) / 1000) },
  trialLedgerUpdate: { previousGlobal: 709, newParityVariants: 2, conservativeGlobal: 711, previousLong: 578, newLong: 580 },
  arms: armsOut,
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log('\n=== R24 CYCLE 3 BLIND 30D REAL-SPOT LIVE PARITY ===');
console.log('AUDIT:', JSON.stringify(out.audit));
for (const k of ARMS) {
  const a = armsOut[k].all; if (!a.n) { console.log(k, 'ZERO'); continue; }
  console.log(`${k.padEnd(23)} | n=${String(a.n).padStart(4)} (c=${a.coins}) | P12: WR=${a.p12_wr}% ${a.p12_avg}% $${a.pf3_p12.eq} | R40: WR=${a.r40_wr}% ${a.r40_avg}% (d=${a.d40}% f=${a.f40}%) t=${a.dayT} $${a.pf3_r40.eq}(k=${a.pf3_r40.kill})`);
  const lo = armsOut[k].longOnly, sh = armsOut[k].shortOnly;
  console.log(`   LONG=${lo.n} (p12=${lo.p12_avg}%, r40=${lo.r40_avg}%, med=${lo.med40}%) | SHORT=${sh.n} (p12=${sh.p12_avg}%, r40=${sh.r40_avg}%)`);
  for (const sc of ['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT']) {
    const v = armsOut[k].byState[sc]; if (v.n) console.log(`     ${sc.padEnd(18)}: n=${String(v.n).padStart(3)} | p12=${v.p12_avg}% (WR=${v.p12_wr}%) | r40=${v.r40_avg}% (med=${v.med40}%, exT1=${v.exTop1}%)`);
  }
}
