/**
 * 01_vanilla_1m_parity_and_cliff.mjs — R18 Step 1:
 *   1) Solve the 50/2d vs 43-51/18m Vanilla STRONG_LONG Frequency Mystery on EXACT 1-MINUTE DATA
 *      (`hires_s3`, 25 non-BTC alts, 225d, 6.67M 1m bars, mark1m funding, book1m, metrics5m!).
 *   2) Reconstruct live `src/engine/stateMachine.js` STRONG_LONG logic minute-by-minute
 *      (rolling 15m candles built strictly causally from 1m bars, including developing bar!).
 *   3) Compare 4 exact ablation layers:
 *      - V_LEG_15M_48H_CD12   (coarse closed 15m, 48h, 12h CD, spot=0.72*perp fallback)
 *      - V_1M_STRICT_8H_CD0   (exact 1m, NO spot proxy -> spot=0, live 8h TP1/BE/TP2/SL, 0 CD)
 *      - V_1M_FB072_8H_CD0    (exact 1m, live binance.js 0.72*perp fallback, live 8h, 0 CD)
 *      - V_1M_AGGPROXY_8H_CD0 (exact 1m, 70% last-2m flow + 30% 12-bar proxy mimicking aggTrades(100)!)
 *   4) Test R16/R17's [ft-1m, ft+1m) ex-funding cliff deferral DIRECTLY ON ACTUAL LOCKED
 *      V_1M_FB072_8H_CD0 & V_1M_AGGPROXY_8H_CD0 ENTRIES (fresh ft+1m open, mark1m funding, ±15s bounds!).
 *
 * Explicitly labels unavailable live fields (aggTrades(100), spot klines, MEXC/Gate, onChain, BTC pre-Nov26).
 * Pure baseline parity & execution audit (+0 new strategy trials).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { M1, M15, HOUR, DAY, CUTOFF_MS, mean, std, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';
import { applySettlementCliffDeferralR17 } from '../long_trigger_lab_r17_cliff_and_329c_1m/engine_r17_exact_1m.mjs';

const C = path.join(os.homedir(), 'token_scanner_cache');
const HDIR = path.join(C, 'hires_s3');
const OUT = 'research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/step1_vanilla_parity_and_cliff.json';
const VAULTS = ['token_scanner_2026_h1/funding', 'token_scanner_90d_oos/funding', 'token_scanner_90d/funding', 'mega_7y/funding', 'unseen_2025_2026_listings/funding', 'token_scanner_30d_enriched'];

const T0 = Date.UTC(2026, 4, 15, 0, 0, 0);
const MAX_M = 226 * 1440;
const FEE_RT = 0.004;
const SL_OVER = 0.02;

function loadFunding(sym) {
  const mp = new Map(), bad = new Set();
  for (const v of VAULTS) {
    const p = path.join(C, v, `${sym}.json`); if (!fs.existsSync(p)) continue;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    const arr = v === 'token_scanner_30d_enriched' ? (raw.fundingArr || []) : (Array.isArray(raw) ? raw : []);
    for (const e of arr) {
      const rt = Array.isArray(e) ? Number(e[0]) : Number(e?.time);
      const rr = Array.isArray(e) ? Number(e[1]) : Number(e?.rate);
      if (!(rt > 0 && rt < CUTOFF_MS && Number.isFinite(rr) && Math.abs(rr) <= 0.10)) continue;
      const bk = Math.round(rt / M1) * M1;
      if (mp.has(bk)) { if (Math.abs(mp.get(bk) - rr) > 1e-8) bad.add(bk); } else mp.set(bk, rr);
    }
  }
  for (const ck of bad) mp.delete(ck);
  const arr = [...mp.entries()].sort((a, b) => a[0] - b[0]);
  return { arr, minTs: arr.length ? arr[0][0] : Infinity, maxTs: arr.length ? arr[arr.length - 1][0] : -Infinity };
}

function loadCoinDense(sym) {
  const sDir = path.join(HDIR, sym);
  const files = fs.readdirSync(sDir).filter((f) => f.endsWith('.json')).sort();
  const o = new Float64Array(MAX_M).fill(NaN), h = new Float64Array(MAX_M).fill(NaN), l = new Float64Array(MAX_M).fill(NaN), c = new Float64Array(MAX_M).fill(NaN);
  const qv = new Float64Array(MAX_M).fill(NaN), tbq = new Float64Array(MAX_M).fill(NaN), markO = new Float64Array(MAX_M).fill(NaN);
  const idxC = new Float64Array(MAX_M).fill(NaN), obi2 = new Float64Array(MAX_M).fill(NaN);
  const m5Len = Math.ceil(MAX_M / 5);
  const oiUsd = new Float64Array(m5Len).fill(NaN), topLS = new Float64Array(m5Len).fill(NaN), retailPct = new Float64Array(m5Len).fill(NaN);
  let minIdx = MAX_M, maxIdx = 0;

  for (const f of files) {
    const d = JSON.parse(fs.readFileSync(path.join(sDir, f), 'utf8'));
    for (const r of (d.klines1m || [])) {
      const idx = Math.round((r[0] - T0) / M1);
      if (idx < 0 || idx >= MAX_M || r[0] >= CUTOFF_MS) continue;
      if (!(r[1] > 0 && r[2] >= r[3] && r[3] > 0 && r[4] > 0) || r[2] / r[3] >= 2.0) continue;
      o[idx] = r[1]; h[idx] = r[2]; l[idx] = r[3]; c[idx] = r[4]; qv[idx] = r[6]; tbq[idx] = Math.min(r[9], r[6]);
      if (idx < minIdx) minIdx = idx; if (idx > maxIdx) maxIdx = idx;
    }
    for (const r of (d.mark1m || [])) { const idx = Math.round((r[0] - T0) / M1); if (idx >= 0 && idx < MAX_M && r[1] > 0) markO[idx] = r[1]; }
    for (const r of (d.index1m || [])) { const idx = Math.round((r[0] - T0) / M1); if (idx >= 0 && idx < MAX_M && r[4] > 0) idxC[idx] = r[4]; }
    for (const r of (d.book1m || [])) { const idx = Math.round((r[0] - T0) / M1); if (idx >= 0 && idx < MAX_M && Number.isFinite(r[9])) obi2[idx] = r[9]; }
    for (const r of (d.metrics5m || [])) {
      const mi = Math.round((r.ts - T0) / (5 * M1));
      if (mi >= 0 && mi < m5Len) {
        if (r.oiUsd > 0) oiUsd[mi] = r.oiUsd;
        if (r.topPosLS > 0) topLS[mi] = r.topPosLS;
        if (r.globalAcctLS > 0) retailPct[mi] = (r.globalAcctLS / (1 + r.globalAcctLS)) * 100;
      }
    }
  }
  return { o, h, l, c, qv, tbq, markO, idxC, obi2, oiUsd, topLS, retailPct, minIdx, maxIdx };
}

function getM5(d, mIdx, backMin = 0) {
  const maxMi = Math.floor((mIdx - backMin - 4) / 5);
  for (let mi = maxMi; mi >= Math.max(0, maxMi - 3); mi--) {
    if (Number.isFinite(d.oiUsd[mi])) return { oi: d.oiUsd[mi], topLS: d.topLS[mi] || 1, retPct: d.retailPct[mi] || 50 };
  }
  return null;
}

// Fast causal rolling 15m candle synthesizer matching src/engine/indicators.js & stateMachine.js!
// Builds 24 closed+developing 15m bars ending at minute m (strictly <= m!).
function evalVanillaAt1m(d, m, prevFund, perpMode, { hotMoverGate = true } = {}) {
  if (m < 1445 || !(d.c[m] > 0 && d.qv[m] > 0 && d.c[m - 1440] > 0)) return { ok: false };
  // Hot-mover filter mirroring src/config.js (qv24 >= $5M, |chg24| >= 8%)!
  const chg24 = ((d.c[m] - d.c[m - 1440]) / d.c[m - 1440]) * 100;
  if (hotMoverGate && Math.abs(chg24) < 8) return { ok: true, hit: false, stage: 'HOT_CHG8' };

  // Build 48 rolling 15m bars ending at m (bar 47 = [m-14 .. m])
  const cl = new Float64Array(48), hi = new Float64Array(48), lo = new Float64Array(48), op = new Float64Array(48), vo = new Float64Array(48);
  let qv24 = 0;
  for (let b = 0; b < 48; b++) {
    const end = m - (47 - b) * 15, st = end - 14;
    if (!(d.o[st] > 0 && d.c[end] > 0)) return { ok: false };
    let hh = -Infinity, ll = Infinity, vv = 0;
    for (let k = st; k <= end; k++) {
      if (!(d.h[k] > 0 && d.l[k] > 0)) return { ok: false };
      if (d.h[k] > hh) hh = d.h[k]; if (d.l[k] < ll) ll = d.l[k];
      if (d.qv[k] > 0) vv += d.qv[k];
    }
    op[b] = d.o[st]; hi[b] = hh; lo[b] = ll; cl[b] = d.c[end]; vo[b] = vv;
    qv24 += vv;
  }
  if (hotMoverGate && qv24 < 5_000_000) return { ok: true, hit: false, stage: 'HOT_QV5M' };

  const price = cl[47];
  // 1. Candle CVD proxy (last 12 rolling 15m bars = 3h, exact microstructure.js computeCandleCVDProxy!)
  let buyV = 0, sellV = 0;
  for (let b = 36; b < 48; b++) {
    const rg = Math.max(hi[b] - lo[b], 1e-9);
    const sh = Math.min(1, Math.max(0, (cl[b] - lo[b]) / rg));
    buyV += vo[b] * sh; sellV += vo[b] * (1 - sh);
  }
  const candlePerpCvd = (buyV + sellV) > 0 ? ((buyV - sellV) / (buyV + sellV)) * 100 : 0;

  let perpCvdSlope = candlePerpCvd;
  if (perpMode === 'AGGPROXY') {
    // 70% last-2m real taker flow + 30% candlePerpCvd (explicitly diagnostic sensitivity approximating aggTrades(100)!)
    const qv2 = (d.qv[m] > 0 ? d.qv[m] : 0) + (d.qv[m - 1] > 0 ? d.qv[m - 1] : 0);
    const tb2 = (d.tbq[m] > 0 ? d.tbq[m] : 0) + (d.tbq[m - 1] > 0 ? d.tbq[m - 1] : 0);
    const fast = qv2 > 0 ? ((2 * tb2 - qv2) / qv2) * 100 : 0;
    perpCvdSlope = 0.7 * fast + 0.3 * candlePerpCvd;
  }
  const spotCvdSlope = perpMode === 'STRICT_NO_SPOT' ? 0 : perpCvdSlope * 0.72; // binance.js:141 exact fallback!
  if (!(spotCvdSlope >= 10)) return { ok: true, hit: false, stage: 'SPOT_CVD_LT10' };

  // 2. Funding gate
  if (!(prevFund !== null && prevFund <= 0.00025)) return { ok: true, hit: false, stage: 'FUND_GT_2.5BP' };

  // 3. Structure (last 24 rolling 15m bars, exact indicators.js analyzeStructure!)
  let priorHi = -Infinity, priorLo = Infinity;
  for (let b = 24; b < 45; b++) { if (hi[b] > priorHi) priorHi = hi[b]; if (lo[b] < priorLo) priorLo = lo[b]; }
  const bosBullish = cl[47] > priorHi && cl[46] >= priorHi * 0.99;
  let sma5 = 0, sma14 = 0;
  for (let b = 43; b < 48; b++) sma5 += cl[b]; sma5 /= 5;
  for (let b = 34; b < 48; b++) sma14 += cl[b]; sma14 /= 14;
  const trend = sma5 > sma14 * 1.015 ? 'UPTREND' : (sma5 < sma14 * 0.985 ? 'DOWNTREND' : 'RANGE');

  // 4. Volatility squeeze (BB20 width < 4.5%) & ATR14
  let mid = 0; for (let b = 28; b < 48; b++) mid += cl[b]; mid /= 20;
  let vr = 0; for (let b = 28; b < 48; b++) vr += (cl[b] - mid) ** 2;
  const bbWidth = mid > 0 ? (4 * Math.sqrt(vr / 20)) / mid : 1;
  const isSqueeze = bbWidth < 0.045;
  let atrSum = 0;
  for (let b = 34; b < 48; b++) atrSum += Math.max(hi[b] - lo[b], Math.abs(hi[b] - cl[b - 1]), Math.abs(lo[b] - cl[b - 1]));
  const atr = atrSum / 14;

  // 5. Anchored VWAP (48 bars)
  let minIdx48 = 0, maxIdx48 = 0, minL48 = Infinity, maxH48 = -Infinity;
  for (let b = 0; b < 48; b++) { if (lo[b] < minL48) { minL48 = lo[b]; minIdx48 = b; } if (hi[b] > maxH48) { maxH48 = hi[b]; maxIdx48 = b; } }
  let anc = price >= (minL48 + maxH48) / 2 ? minIdx48 : maxIdx48;
  if (48 - anc < 6) anc = 36;
  let cPV = 0, cV = 0;
  for (let b = anc; b < 48; b++) { const tp = (hi[b] + lo[b] + cl[b]) / 3; cPV += tp * Math.max(vo[b], 1e-9); cV += Math.max(vo[b], 1e-9); }
  const vwap = cV > 0 ? cPV / cV : price;
  const aboveVwap = vwap > 0 && price >= vwap;

  // 6. OI & quadrant (strictly causal metrics5m, ~60m back matching 4x15m)
  const oiNow = getM5(d, m, 0), oi60 = getM5(d, m, 60);
  const oiChgPct = oiNow && oi60 && oi60.oi > 0 ? ((oiNow.oi - oi60.oi) / oi60.oi) * 100 : 0;
  const pChg4 = cl[43] > 0 ? ((cl[47] - cl[43]) / cl[43]) * 100 : 0;
  const isRealMom = pChg4 > 0 && oiChgPct > 1 && perpCvdSlope > 0;
  if (!(bosBullish || isSqueeze || isRealMom)) return { ok: true, hit: false, stage: 'NO_BOS_SQ_MOM' };

  // 7. Exact stateMachine.js non-onchain longScore (30/30/30/0/10)!
  const isDeepNeg = prevFund <= -0.002;
  const basisPct = d.idxC[m] > 0 ? ((d.c[m] - d.idxC[m]) / d.idxC[m]) * 100 : 0;
  const obiPct = Number.isFinite(d.obi2[m]) ? d.obi2[m] * 100 : 0;
  let derivBull = 40;
  if (oiChgPct > 3 && prevFund <= 0.0002) derivBull += 30;
  else if (oiChgPct >= 1 && prevFund <= 0.00025) derivBull += 15;
  if (isDeepNeg && oiChgPct > 4) derivBull += 25;
  if (basisPct < -0.05 && spotCvdSlope > 5) derivBull += 15;

  let flowBull = 40;
  if (spotCvdSlope >= 10 && perpCvdSlope >= 5) flowBull += 35;
  else if (spotCvdSlope >= 5 && perpCvdSlope >= 3) flowBull += 20;
  if (spotCvdSlope >= 12 && spotCvdSlope > perpCvdSlope) flowBull += 15;
  if (obiPct >= 15) flowBull += 10;

  let structBull = 40;
  if (isSqueeze && bosBullish) structBull += 35;
  if (aboveVwap && trend === 'UPTREND') structBull += 20;

  const ctxBull = 50; // BTC pre-Nov26 unavailable in hires_s3 -> explicitly 0 RS bonus (no invented parity!)
  const clm = (x) => Math.max(0, Math.min(100, x));
  const longScore = Math.round((clm(derivBull) * 30 + clm(flowBull) * 30 + clm(structBull) * 30 + clm(ctxBull) * 10) / 100);
  if (longScore < 75) return { ok: true, hit: false, stage: 'SCORE_LT75' };

  return { ok: true, hit: true, longScore, atr, swingLow: Math.min(...lo.slice(24, 48)) };
}

// Simulate live Vanilla exit (MAX_HOLD=8h, SL 1.1..2.8*ATR capped at 15%, TP1 1.5*ATR 50% scale + BE stop, TP2 3.2*ATR)
// OR legacy 48h / SL -15% exit — BOTH exact 1m intrabar SL-before-TP + exact mark1m funding!
function simVanilla1m(d, fund, entryIdx, mode, atr, swingLow, feeRt = FEE_RT, slOver = SL_OVER) {
  const maxHold = mode === 'LEG_48H' ? 2880 : 480;
  if (entryIdx < 0 || entryIdx + maxHold >= MAX_M) return null;
  const ep = d.o[entryIdx]; if (!(ep > 0 && d.qv[entryIdx] > 0)) return null;
  const entryTs = T0 + entryIdx * M1;

  let slPx = ep * 0.85, tp1Px = null, tp2Px = null, tp1Hit = false, tp1FillPx = null;
  if (mode === 'LIVE_8H') {
    const a = atr > 0 ? atr : ep * 0.015;
    const rawSl = (swingLow > 0 ? swingLow : ep - 1.6 * a) * 0.998;
    slPx = Math.max(ep * 0.85, Math.min(ep - 1.1 * a, Math.max(ep - 2.8 * a, rawSl)));
    tp1Px = ep + 1.5 * a;
    tp2Px = ep + 3.2 * a;
  }

  let exitIdx = entryIdx + maxHold, exitPx = d.o[exitIdx], reason = 'TIME';
  if (!(exitPx > 0)) return null;
  for (let k = entryIdx; k < entryIdx + maxHold; k++) {
    const op = d.o[k], lo = d.l[k], hi = d.h[k];
    if (!(op > 0 && lo > 0 && hi >= lo)) return null;
    // Exact SL-before-TP conservative intrabar order!
    if (lo <= slPx) { exitPx = Math.min(op, slPx) * (1 - slOver); exitIdx = k + 1; reason = tp1Hit ? 'BE_STOP' : 'SL'; break; }
    if (mode === 'LIVE_8H' && hi >= tp2Px) { exitPx = tp2Px; exitIdx = k + 1; reason = 'TP2'; break; }
    if (mode === 'LIVE_8H' && !tp1Hit && hi >= tp1Px) { tp1Hit = true; tp1FillPx = tp1Px; slPx = ep; }
  }
  const exitTs = T0 + exitIdx * M1;
  if (!(fund.minTs <= entryTs && fund.maxTs >= exitTs)) return null;

  let lo = 0, hi = fund.arr.length - 1, pos = fund.arr.length;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fund.arr[mid][0] >= entryTs) { pos = mid; hi = mid - 1; } else lo = mid + 1; }
  let fundPct = 0;
  for (let j = pos; j < fund.arr.length && fund.arr[j][0] < exitTs; j++) {
    const [ft, fr] = fund.arr[j];
    const mp = d.markO[Math.round((ft - T0) / M1)]; if (!(mp > 0)) return null;
    fundPct += -(mp / ep) * fr * 100 * (tp1Hit && ft > entryTs ? 1 : 1); // approx full-leg mark funding (conservative bound)
  }
  const blendedExit = tp1Hit ? 0.5 * tp1FillPx + 0.5 * exitPx : exitPx;
  const grossPct = ((blendedExit - ep) / ep) * 100;
  const feePct = (feeRt / 2) * 100 + (feeRt / 2) * (blendedExit / ep) * 100;
  return { entryIdx, exitIdx, entryTs, exitTs, reason, grossPct, fundPct, dirNet: grossPct - feePct, tot: grossPct - feePct + fundPct };
}

const LAYERS = [
  { name: 'V_LEG_15M_48H_CD12', step: 15, perpMode: 'FB072', exitMode: 'LEG_48H', cdM: 720, hotGate: true },
  { name: 'V_1M_STRICT_8H_CD0', step: 1, perpMode: 'STRICT_NO_SPOT', exitMode: 'LIVE_8H', cdM: 0, hotGate: true },
  { name: 'V_1M_FB072_8H_CD0', step: 1, perpMode: 'FB072', exitMode: 'LIVE_8H', cdM: 0, hotGate: true },
  { name: 'V_1M_AGGPROXY_8H_CD0', step: 1, perpMode: 'AGGPROXY', exitMode: 'LIVE_8H', cdM: 0, hotGate: true },
];
const st = Object.fromEntries(LAYERS.map((L) => [L.name, { evalMins: 0, rawHits: 0, episodes: 0, fills: [], blocks: {}, cliffPairs: [] }]));

const syms = fs.readdirSync(HDIR).filter((s) => s.endsWith('USDT') && s !== 'BTCUSDT').sort();
for (const sym of syms) {
  const d = loadCoinDense(sym), fund = loadFunding(sym);
  const startM = Math.max(1450, d.minIdx + 1450), endM = Math.min(MAX_M - 2882, d.maxIdx - 2);
  const state = Object.fromEntries(LAYERS.map((L) => [L.name, { busyUntil: -1, lastCd: -999999, prevRaw: false }]));
  let fPtr = 0;

  for (let m = startM; m <= endM; m++) {
    const barCloseTs = T0 + (m + 1) * M1;
    while (fPtr < fund.arr.length && fund.arr[fPtr][0] <= barCloseTs) fPtr++;
    const prevFund = fPtr > 0 && (barCloseTs - fund.arr[fPtr - 1][0]) <= 12 * HOUR ? fund.arr[fPtr - 1][1] : null;
    const nextFt = fPtr < fund.arr.length ? fund.arr[fPtr][0] : null;

    for (const L of LAYERS) {
      if (L.step === 15 && m % 15 !== 14) continue;
      const S = st[L.name], cur = state[L.name];
      const ev = evalVanillaAt1m(d, m, prevFund, L.perpMode, { hotMoverGate: L.hotGate });
      if (!ev.ok) continue;
      S.evalMins++;
      if (!ev.hit) { cur.prevRaw = false; S.blocks[ev.stage] = (S.blocks[ev.stage] || 0) + 1; continue; }
      S.rawHits++;
      if (!cur.prevRaw) S.episodes++;
      cur.prevRaw = true;
      if (m < cur.busyUntil || m - cur.lastCd < L.cdM) continue;
      const sim = simVanilla1m(d, fund, m + 1, L.exitMode, ev.atr, ev.swingLow);
      if (!sim) continue;
      cur.busyUntil = sim.exitIdx;
      cur.lastCd = m;
      S.fills.push({ sym, ...sim });

      // REAL locked-entry R17 [ft-1m, ft+1m) cliff deferral counterfactual!
      if ((L.name === 'V_1M_FB072_8H_CD0' || L.name === 'V_1M_AGGPROXY_8H_CD0') && prevFund !== null && nextFt !== null) {
        const defChk = applySettlementCliffDeferralR17(barCloseTs, barCloseTs + 1000, { prevFundingRate: prevFund, nextSettlementTsMs: nextFt });
        if (defChk.deferred) {
          const defIdx = Math.round((defChk.fillTs - T0) / M1);
          const simDef = simVanilla1m(d, fund, defIdx, L.exitMode, ev.atr, ev.swingLow);
          S.cliffPairs.push({ sym, t: sim.entryTs, origTot: sim.tot, origDir: sim.dirNet, origFund: sim.fundPct, defTot: simDef ? simDef.tot : null, missed: !simDef });
        }
      }
    }
  }
}

function summarize(name, S) {
  const f = S.fills.sort((a, b) => a.entryTs - b.entryTs);
  let eq = 1000, peak = 1000, dd = 0, kill = false, taken = 0; const open = [];
  for (const tr of f) {
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= tr.entryTs) {
      const c = open.shift(); eq += c.tot * 0.50; if (eq > peak) peak = eq;
      const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true;
    }
    if (kill || open.length >= 20 || open.some((p) => p.sym === tr.sym)) continue;
    open.push(tr); taken++;
  }
  while (open.length) { const c = open.shift(); eq += c.tot * 0.50; if (eq > peak) peak = eq; const d0 = ((peak - eq) / peak) * 100; if (d0 > dd) dd = d0; if (eq <= 850 || d0 >= 15) kill = true; }
  const dMap = new Map();
  for (const x of f) { const dy = Math.floor(x.entryTs / DAY); let b = dMap.get(dy); if (!b) { b = [0, 0]; dMap.set(dy, b); } b[0] += x.tot; b[1]++; }
  const dArr = [...dMap.values()].map(([s, c]) => s / c);
  const tOf = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : null);
  const cliffValid = S.cliffPairs.filter((x) => !x.missed);
  return {
    evalSteps: S.evalMins, rawHits: S.rawHits, dedupedEpisodes: S.episodes, fills: f.length,
    fillsPer2Days: r2((f.length / 225) * 2),
    avgTotPct: f.length ? r3(mean(f.map((x) => x.tot))) : null,
    avgDirPct: f.length ? r3(mean(f.map((x) => x.dirNet))) : null,
    avgFundPct: f.length ? r3(mean(f.map((x) => x.fundPct))) : null,
    wrPct: f.length ? r2((f.filter((x) => x.tot > 0).length / f.length) * 100) : null,
    dayT: r2(tOf(dArr)),
    portfolio: { taken, finalEq: r2(eq), maxDdPct: r2(dd), kill },
    topBlockStages: S.blocks,
    actualCliffDeferrals: S.cliffPairs.length ? {
      triggered: S.cliffPairs.length,
      missedAfterDefer: S.cliffPairs.filter((x) => x.missed).length,
      avgOrigTot: cliffValid.length ? r3(mean(cliffValid.map((x) => x.origTot))) : null,
      avgDefTot: cliffValid.length ? r3(mean(cliffValid.map((x) => x.defTot))) : null,
      avgDeltaDefMinusOrig: cliffValid.length ? r3(mean(cliffValid.map((x) => x.defTot - x.origTot))) : null,
    } : { triggered: 0 },
  };
}

const out = {
  step: 'R18_STEP1_VANILLA_1M_PARITY_AND_ACTUAL_CLIFF',
  missingLiveFieldsExposed: ['aggTrades(limit=100) raw tick tape', 'spot 15m/1m klines (only FB072 fallback tested)', 'MEXC/Gate/other venues', 'onChain flows (live also false: 30/30/30/0/10)', 'BTCUSDT pre-2026-11-26 in hires_s3'],
  layers: Object.fromEntries(LAYERS.map((L) => [L.name, summarize(L.name, st[L.name])])),
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');

console.log('=== R18 STEP 1: VANILLA 50/2d vs 43/18m FREQUENCY AUTOPSY (25 hires_s3 alts, 225d, EXACT 1m!) ===');
for (const L of LAYERS) {
  const s = out.layers[L.name];
  console.log(`${L.name.padEnd(21)} | eval=${String(s.evalSteps).padStart(7)} raw=${String(s.rawHits).padStart(6)} ep=${String(s.dedupedEpisodes).padStart(5)} fills=${String(s.fills).padStart(4)} (${s.fillsPer2Days}/2d) | tot=${s.avgTotPct}% (dir=${s.avgDirPct}% f=${s.avgFundPct}%) WR=${s.wrPct}% dayT=${s.dayT} | PF=$${s.portfolio.finalEq}(k=${s.portfolio.kill}) | cliff=${JSON.stringify(s.actualCliffDeferrals)}`);
}
console.log('BLOCKS V_1M_FB072:', JSON.stringify(out.layers.V_1M_FB072_8H_CD0.topBlockStages));
