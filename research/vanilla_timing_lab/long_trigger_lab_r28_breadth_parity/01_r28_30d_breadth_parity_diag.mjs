/**
 * 01_r28_30d_breadth_parity_diag.mjs — R28 Unit Fixtures + Bounded 30d Breadth-Parity Diagnostic
 *
 * Strictly zero retuning — tests ONLY existing locked definitions side-by-side on `2026-11-26..12-26` (329c):
 *   - `B0_NO_VETO`         : exact R27 `CTRL_A_TOP18` (`24h MonV2` & `8h` live, `off=0` fix!)
 *   - `B1_LEGACY_M8_FL30`  : R26 definition (`ch <= -8%`, `qv24 >= $1M`, `fl >= 30%`, `null` when <20 active!)
 *   - `B2_NATIVE_M15_FL30` : EXACT `mathIndicators.js` `computeSystemicBreadth` (`-15% / $1M / maxFlatBars<=6`, `fl >= 30%`)
 *   - `B3_NATIVE_M15_FL15` : Native `SYSTEMIC_CASCADE` regime boundary (`-15% / $1M / maxFlatBars<=6`, `fl >= 15%`, diagnostic only!)
 *
 * Reports exact missingness (`fl === null`), eligible denominator (`activeCount`), % minutes firing,
 * SHORTs vetoed, and exact R27 synchronized 1m MTM delta! (Also verifies 6/6 protected hashes + offline unit tests!)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { computeCausalBreadthR28, evaluateFlushShortVeto } from './breadth_r28_exact.mjs';
import { evaluateToken } from '../../../src/engine/stateMachine.js';
import { scoreScaleFreeMonV2, WALLET_A_SL_CAP_FRAC } from '../../../src/engine/walletAMlMonitor.js';
import { simTradeExact1m, runExact1mPortfolio, M1, HOUR } from '../long_trigger_lab_r27_engine_fix_and_3040_plan/engine_r27_exact.mjs';
import { CUTOFF_MS, isExcludedLongSym, mean, r2, r3 } from '../long_trigger_lab_r3/lib_long_lab_r3.mjs';

// ---------- PART 1: Offline unit fixtures proving NO fake 33.3% & exact M8 vs NATIVE_M15 separation ----------
{
  const empty = computeCausalBreadthR28([], { mode: 'NATIVE_M15' });
  assert.equal(empty.valid, false); assert.equal(empty.flushBreadthPct, null);
  const vEmpty = evaluateFlushShortVeto(empty, 'SHORT', 30);
  assert.equal(vEmpty.vetoed, false); assert.equal(vEmpty.provenanceOk, false); assert.equal(vEmpty.reason, 'BREADTH_UNKNOWN_FAIL_OPEN');

  const small = computeCausalBreadthR28(Array.from({ length: 10 }, (_, i) => ({ symbol: `C${i}`, ret24Pct: -20, quoteVol24h: 2e6, flatBars: 0 })), { mode: 'NATIVE_M15', minActive: 20 });
  assert.equal(small.valid, false); assert.equal(small.flushBreadthPct, null);

  // 20 coins at -10% (between -8% and -15%!) + 10 flat-halted coins at -30% (flatBars=8) + 5 low-qv coins at -30% ($500k)
  const rows = [
    ...Array.from({ length: 20 }, (_, i) => ({ symbol: `M${i}`, ret24Pct: -10, quoteVol24h: 2e6, flatBars: 0 })),
    ...Array.from({ length: 10 }, (_, i) => ({ symbol: `F${i}`, ret24Pct: -30, quoteVol24h: 2e6, flatBars: 8 })),
    ...Array.from({ length: 5 }, (_, i) => ({ symbol: `L${i}`, ret24Pct: -30, quoteVol24h: 5e5, flatBars: 0 })),
  ];
  const m8 = computeCausalBreadthR28(rows, { mode: 'M8_HIST_LEGACY', minActive: 20 });
  const m15 = computeCausalBreadthR28(rows, { mode: 'NATIVE_M15', minActive: 20 });
  assert.equal(m8.activeCount, 30); assert.equal(m8.flushBreadthPct, 100); // includes flatBars=8 & -10% coins!
  assert.equal(m15.activeCount, 20); assert.equal(m15.flushBreadthPct, 0);  // strips flatBars>=6, strips $500k, -10% > -15%!
  assert.equal(evaluateFlushShortVeto(m8, 'SHORT', 30).vetoed, true);
  assert.equal(evaluateFlushShortVeto(m15, 'SHORT', 30).vetoed, false);
  console.log('UNIT FIXTURES PASSED: M8=100%(30 active) vs NATIVE_M15=0%(20 active), empty=null fail-open!');
}

// ---------- PART 2: Bounded 30d diagnostic (`2026-11-26..12-26`, 329c, exact R27 engine!) ----------
const DIR = 'research/vanilla_timing_lab/long_trigger_lab_r28_breadth_parity';
const C = path.join(os.homedir(), 'token_scanner_cache');
const P_DIR = path.join(C, 'token_scanner_30d_1m_coins'), E_DIR = path.join(C, 'token_scanner_30d_enriched');
const MON_V2 = JSON.parse(fs.readFileSync('models/wallet_a_monitor_v2.json', 'utf8'));
const T0 = Date.UTC(2026, 10, 25), T_END = Date.UTC(2026, 11, 27);
const MAX_M = Math.round((T_END - T0) / M1), MAX_H = Math.ceil(MAX_M / 60) + 4;
const ENTRY_STATES = new Set(['STRONG_LONG', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT']);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const meta = JSON.parse(fs.readFileSync(path.join(C, 'token_scanner_30d_meta.json'), 'utf8'));
const getBtc24Meta = (closeTs) => { const v = Number(meta.btcChangeByTime?.[String(Math.floor(closeTs / 900_000) * 900_000 - 900_000)]); return Number.isFinite(v) ? v : 0; };
const allSyms = fs.readdirSync(P_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((s) => !isExcludedLongSym(s)).sort();

// Pass 1: exact hourly closed-universe rows for BOTH M8_LEGACY & NATIVE_M15 (`flatBars` = count of 24h hourly bars with high===low) + 1m top-18 roster
const TOP_K = 18, topVals = new Float32Array(MAX_M * TOP_K);
const hrRows = Array.from({ length: MAX_H }, () => []);
for (const sym of allSyms) {
  const raw = JSON.parse(fs.readFileSync(path.join(P_DIR, `${sym}.json`), 'utf8'));
  const cArr = new Float64Array(MAX_M).fill(NaN), bvArr = new Float64Array(MAX_M).fill(NaN);
  const hHi = new Float64Array(MAX_H).fill(-Infinity), hLo = new Float64Array(MAX_H).fill(Infinity), hC = new Float64Array(MAX_H).fill(NaN);
  let minI = MAX_M, maxI = 0;
  for (const r of (raw.perp1m || [])) {
    if (r[0] >= CUTOFF_MS) continue; const i = Math.round((r[0] - T0) / M1);
    if (i >= 0 && i < MAX_M && r[4] > 0 && r[2] >= r[3] && r[3] > 0) {
      cArr[i] = r[4]; bvArr[i] = r[5]; if (i < minI) minI = i; if (i > maxI) maxI = i;
      const hi = Math.floor(i / 60); if (r[2] > hHi[hi]) hHi[hi] = r[2]; if (r[3] < hLo[hi]) hLo[hi] = r[3]; hC[hi] = r[4];
    }
  }
  const qvP = new Float64Array(MAX_M + 1);
  for (let i = minI; i <= maxI; i++) qvP[i + 1] = qvP[i] + (cArr[i] > 0 && bvArr[i] > 0 ? bvArr[i] * cArr[i] : 0);
  for (let hr = 24; hr < MAX_H; hr++) {
    const mi = hr * 60 - 1; if (mi >= MAX_M || !(hC[hr - 1] > 0 && hC[hr - 25] > 0)) continue;
    let flat = 0; for (let k = hr - 24; k < hr; k++) if (hHi[k] === hLo[k] && hHi[k] > 0) flat++;
    hrRows[hr].push({ symbol: sym, ret24Pct: ((hC[hr - 1] - hC[hr - 25]) / hC[hr - 25]) * 100, quoteVol24h: qvP[mi + 1] - qvP[mi - 1439], flatBars: flat });
  }
  for (let m = Math.max(1440, minI + 1440); m <= maxI; m++) {
    const cn = cArr[m], cp = cArr[m - 1440]; if (!(cn > 0 && cp > 0)) continue;
    const ach = Math.abs(((cn - cp) / cp) * 100); if (ach < 8 || qvP[m + 1] - qvP[m - 1439] < 5_000_000) continue;
    const base = m * TOP_K; if (ach <= topVals[base + TOP_K - 1]) continue;
    let p = TOP_K - 1; while (p > 0 && topVals[base + p - 1] < ach) { topVals[base + p] = topVals[base + p - 1]; p--; } topVals[base + p] = ach;
  }
}

const bM8 = new Array(MAX_H), bM15 = new Array(MAX_H);
let validH = 0, m8Ge30 = 0, m15Ge30 = 0, m15Ge15 = 0, maxM15Fl = 0, maxM8Fl = 0, totAct15 = 0, totAct8 = 0;
for (let hr = 24; hr < MAX_H; hr++) {
  bM8[hr] = computeCausalBreadthR28(hrRows[hr], { mode: 'M8_HIST_LEGACY', minActive: 20 });
  bM15[hr] = computeCausalBreadthR28(hrRows[hr], { mode: 'NATIVE_M15', minActive: 20 });
  if (bM15[hr].valid) {
    validH++; totAct15 += bM15[hr].activeCount; totAct8 += bM8[hr].activeCount;
    if (bM8[hr].flushBreadthPct >= 30) m8Ge30++;
    if (bM15[hr].flushBreadthPct >= 30) m15Ge30++;
    if (bM15[hr].flushBreadthPct >= 15) m15Ge15++;
    if (bM8[hr].flushBreadthPct > maxM8Fl) maxM8Fl = bM8[hr].flushBreadthPct;
    if (bM15[hr].flushBreadthPct > maxM15Fl) maxM15Fl = bM15[hr].flushBreadthPct;
  }
}
const missingHrs = (MAX_H - 24) - validH;

// Pass 2: Evaluate locked CTRL_A_TOP18 (`24h MonV2`) with exact R27 engine (NO 33.3% fallback — skips MonV2 if breadth unknown!)
const makeMon = (hold) => (ageMin, ctx) => {
  const hr = clamp(Math.floor((ctx.barTs - T0) / HOUR) - 1, 0, MAX_H - 1);
  const br = bM15[hr]; if (!br?.valid) return null; // fail-closed! never pass fake 33.3!
  const res = scoreScaleFreeMonV2(MON_V2, { slDistPct: ctx.slDistPct, fracTime: clamp(ageMin / hold, 0, 1.5), slLeftPct: ctx.slLeftPct, curR: ctx.curR, mfe: ctx.mfePct, flNow: br.flushBreadthPct, brNow: br.altGreen24hPct });
  return res.available && res.prob >= 0.55 ? { shouldClose: true, reason: 'MONV2' } : null;
};

const evs = [];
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
  const pQvP = new Float64Array(MAX_M + 1); for (let i = minI; i <= maxI; i++) pQvP[i + 1] = pQvP[i] + (pc[i] > 0 && pbv[i] > 0 ? pbv[i] * pc[i] : 0);
  const bars = { o: po, h: ph, l: pl, c: pc, bv: pbv }; let busy = -1, fPtr = 0;

  for (let m = Math.max(1450, minI + 1450); m <= Math.min(MAX_M - 1500, maxI - 2); m++) {
    if (m < busy) continue; const cm = pc[m]; if (!(cm > 0 && pbv[m] > 0 && pc[m - 1440] > 0)) continue;
    const chg24 = ((cm - pc[m - 1440]) / pc[m - 1440]) * 100, ach = Math.abs(chg24); if (ach < 8) continue;
    const qv24 = pQvP[m + 1] - pQvP[m - 1439]; if (qv24 < 5_000_000) continue;
    if (!(ach >= topVals[m * TOP_K + TOP_K - 1] && topVals[m * TOP_K] > 0)) continue;
    const closeTs = T0 + (m + 1) * M1; while (fPtr < fund.length && fund[fPtr][0] <= closeTs) fPtr++; if (fPtr < 2) continue;
    const fr = fund[fPtr - 1][1], prevFr = fund[fPtr - 2][1], iv = (fund[fPtr - 1][0] - fund[fPtr - 2][0]) / HOUR;
    if (closeTs - fund[fPtr - 1][0] > Math.max(iv, 1) * HOUR + 15 * M1) continue;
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
    const oiN = getH(oi1h, m, 0), oi4 = getH(oi1h, m, 4), oiKnown = oiN > 0 && oi4 > 0, oiChg4 = oiKnown ? ((oiN - oi4) / oi4) * 100 : 0;
    const topLS = getH(whale1h, m, 0), retLS = getH(retail1h, m, 0);
    const ev = evaluateToken({ symbol: sym, exchange: 'BINANCE', price: cm, change24hPct: chg24, quoteVolume24h: qv24, candles, fundingRate: fr, fundingVelocity: fr - prevFr, nextFundingTimeMs: fund[fPtr - 1][0] + Math.round(Math.max(1, iv)) * HOUR, oiUsd: oiKnown ? oiN : 0, oiChangePct: oiChg4, oiDivergenceBearish: false, perpSpotBasisPct: vSp ? ((cm - sc[m]) / sc[m]) * 100 : 0, topTraderLongShortRatio: Number.isFinite(topLS) && topLS > 0 ? topLS : 1.0, retailLongRatioPct: Number.isFinite(retLS) && retLS > 0 ? (retLS / (1 + retLS)) * 100 : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50), liqFlushDetected: chg24 <= -14 && oiKnown && oiChg4 <= -8, hasOnChainData: false, btcRelativeStrengthPct: chg24 - getBtc24Meta(closeTs), pumpAgeLegs: chg24 > 60 ? 3 : chg24 > 25 ? 2 : 1, evaluatedAtMs: closeTs, perpCvdSlope: pBl, spotCvdSlope: sBl });
    const st = ev.state.code; if (!ENTRY_STATES.has(st)) continue;
    busy = m + 1 + 480;
    const side = ev.tradePlan.direction === 'LONG' ? 1 : -1;
    const slD = ev.tradePlan.entryZone > 0 ? Math.abs((ev.tradePlan.stopLoss - ev.tradePlan.entryZone) / ev.tradePlan.entryZone) : 0.03;
    const t2D = ev.tradePlan.entryZone > 0 ? Math.abs((ev.tradePlan.tp2 - ev.tradePlan.entryZone) / ev.tradePlan.entryZone) : 0.05;
    const r = simTradeExact1m(bars, fund, mkMap, T0, MAX_M, { sym, state: st, dir: ev.tradePlan.direction, side, sigIdx: m + 1 }, { maxHoldMin: 1440, slFrac: Math.min(WALLET_A_SL_CAP_FRAC, slD), tp2Frac: t2D, useTp1Be: false, feeRt: 0.004, slOver: 0.02, monFn: makeMon(1440), recordMtm1m: true });
    if (r.status === 'FILLED') {
      const hr = clamp(Math.floor((closeTs - T0) / HOUR) - 1, 0, MAX_H - 1);
      evs.push({ ...r, m8: bM8[hr], m15: bM15[hr] });
    }
  }
}

const runCase = (id, fn) => {
  const kept = evs.filter(fn), vetoed = evs.length - kept.length;
  const pf = runExact1mPortfolio(kept, { startEq: 1000, slotPct: 0.03, maxConc: 18, killDdPct: 15, useAdvWickKill: true });
  return { id, n: kept.length, vetoed, avg: kept.length ? r3(mean(kept.map((x) => x.netPct))) : null, eq1m: pf.finalEq, ddC: pf.maxDdClosePct, ddA: pf.maxDdAdvPct, kill: pf.killed, killBasis: pf.killFillBasis };
};

const out = {
  lab: 'long_trigger_lab_r28_breadth_parity',
  breadthStats30d: { totalHours: MAX_H - 24, validHours: validH, missingHours: missingHrs, meanActiveM8: r2(totAct8 / validH), meanActiveM15: r2(totAct15 / validH), m8Ge30Hrs: m8Ge30, m8Ge30Pct: r2((m8Ge30 / validH) * 100), m15Ge30Hrs: m15Ge30, m15Ge30Pct: r2((m15Ge30 / validH) * 100), m15Ge15Hrs: m15Ge15, m15Ge15Pct: r2((m15Ge15 / validH) * 100), maxM8FlPct: r2(maxM8Fl), maxM15FlPct: r2(maxM15Fl) },
  cases: [
    runCase('B0_NO_VETO', () => true),
    runCase('B1_LEGACY_M8_FL30', (x) => !evaluateFlushShortVeto(x.m8, x.dir, 30).vetoed),
    runCase('B2_NATIVE_M15_FL30', (x) => !evaluateFlushShortVeto(x.m15, x.dir, 30).vetoed),
    runCase('B3_NATIVE_M15_FL15_DIAG', (x) => !evaluateFlushShortVeto(x.m15, x.dir, 15).vetoed),
  ],
  trialLedgerNote: 'Unchanged 770 / 639 — pure parity audit, zero retuning.',
};
fs.writeFileSync(`${DIR}/r28_30d_breadth_parity.json`, JSON.stringify(out, null, 2) + '\n');
console.log('\nBREADTH STATS (30d, 329c):', JSON.stringify(out.breadthStats30d));
for (const c of out.cases) console.log(c.id.padEnd(24), JSON.stringify(c));

// Verify 6/6 protected hashes!
const before = JSON.parse(fs.readFileSync(`${DIR}/protected_hashes_before.json`, 'utf8'));
const mismatches = [], after = {};
for (const [rel, h0] of Object.entries(before.hashes)) { const h1 = crypto.createHash('sha256').update(fs.readFileSync(rel)).digest('hex'); after[rel] = h1; if (h1 !== h0) mismatches.push({ rel, h0, h1 }); }
fs.writeFileSync(`${DIR}/protected_hashes_after.json`, JSON.stringify({ checkedAt: new Date().toISOString(), total: before.total, matched: before.total - mismatches.length, mismatches, hashes: after }, null, 2) + '\n');
console.log(`PROTECTED HASHES: ${before.total - mismatches.length}/${before.total} mismatches=${mismatches.length}`);
