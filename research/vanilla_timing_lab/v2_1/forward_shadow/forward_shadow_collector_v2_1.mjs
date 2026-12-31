/**
 * forward_shadow_collector_v2_1.mjs — Round 2B Audited Read-Only Forward Shadow Collector
 *
 * Fixes ALL 5 Round 2B audit findings inside isolated `research/vanilla_timing_lab/v2_1/forward_shadow/`:
 *   1) Wall-time executable entry: `execTs = Math.ceil(observedWallTs / M1) * M1` (never past open!).
 *      Stores barOpenTs, barCloseTs, observedWallTs, execTs, fillWallTs, latency, closeWallTs.
 *   2) Contiguous paginated `1m` updater (`limit=90`, multi-page backlog, zero skipping!).
 *      Missing middle bar or >12h restart downtime => explicit CENSORED_GAP / CENSORED_DOWNTIME_GAP.
 *   3) Paginated, deduped, reconciled funding (`fundingInfo` real intervals + per-event mark provenance
 *      via `fr.markPrice` or `markPriceKlines`, NEVER substitutes entryFillPx, NEVER erases outcome!).
 *   4) Honest control labels: `CTRL_A15_HIST_PROXY` (matches historical approximation) vs
 *      `CTRL_A15_OBS_BINANCE` (observed Binance `topPosLS` + `globalAcctLS` + real perp taker CVD,
 *      strict fail-closed on missing metrics). Complete-breadth fail-closed (`>= 95%` eligible fetched).
 *      Explicit missing-OI fail-closed on continuous arms (with observational neutral tag only).
 *   5) Finite `$1,000` MTM portfolio books (shared single observation across all arms: 5% slot / 20 max conc
 *      1.0x gross + `2%`/`3%` risk-scale comparators for `CHAL_2`), fixed qty, no averaging, verified/known
 *      funding, MTM DD incl. open marks, permanent unreset `15%` DD kill. State-first outbox atomicity
 *      + dedupe IDs + single-instance PID lock + shared IP weight guard (>1500 sleep, >1900 abort cycle).
 *
 * HARD ISOLATION: zero writes outside v2_1/forward_shadow/, zero API keys, zero public ports.
 */
import fs from 'node:fs/promises';
import { unlinkSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';
import { M1, M15, HOUR, clamp, r2, r3, closedPriorHourTs } from '../../v2/v2_harness.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const SHADOW_DIR = path.join(LAB, 'v2_1/forward_shadow');
const STATE_FP = path.join(SHADOW_DIR, 'state.json');
const PID_FP = path.join(SHADOW_DIR, 'collector.pid');
const SIG_FP = path.join(SHADOW_DIR, 'signals.jsonl');
const TR_FP = path.join(SHADOW_DIR, 'trades.jsonl');
const CYC_FP = path.join(SHADOW_DIR, 'cycles.jsonl');
const PORT_FP = path.join(SHADOW_DIR, 'portfolio_snapshots.jsonl');

const BASE_URL = 'https://fapi.binance.com';
const WEIGHT_SLEEP = 1500;
const WEIGHT_ABORT = 1900;
const FEE_ONE_WAY = 0.0005;
const ENTRY_SLIP = 0.0015;
const EXIT_SLIP = 0.0015;
const SL_OVERSHOOT = 0.02;
const HOLD_MIN = 2880;
const SL_FRAC = 0.15;
const MAX_BACKLOG_MIN = 720; // >12h downtime => explicit CENSORED_DOWNTIME_GAP

export const BOOK_SPECS = [
  { bookId: 'CTRL_A15_HIST_PROXY__S5', armId: 'CTRL_A15_HIST_PROXY', startCash: 1000, slotFrac: 0.05, maxConc: 20, maxGrossLev: 1.0, killDdPct: 15 },
  { bookId: 'CTRL_A15_OBS_BINANCE__S5', armId: 'CTRL_A15_OBS_BINANCE', startCash: 1000, slotFrac: 0.05, maxConc: 20, maxGrossLev: 1.0, killDdPct: 15 },
  { bookId: 'CHAL_1_DIP_FRNEG_BASE__S5', armId: 'CHAL_1_DIP_FRNEG_BASE', startCash: 1000, slotFrac: 0.05, maxConc: 20, maxGrossLev: 1.0, killDdPct: 15 },
  { bookId: 'CHAL_2_CONT_NOFR_38__S5', armId: 'CHAL_2_CONT_NOFR_38', startCash: 1000, slotFrac: 0.05, maxConc: 20, maxGrossLev: 1.0, killDdPct: 15 },
  { bookId: 'CHAL_2_CONT_NOFR_38__S3', armId: 'CHAL_2_CONT_NOFR_38', startCash: 1000, slotFrac: 0.03, maxConc: 20, maxGrossLev: 1.0, killDdPct: 15 },
  { bookId: 'CHAL_2_CONT_NOFR_38__S2', armId: 'CHAL_2_CONT_NOFR_38', startCash: 1000, slotFrac: 0.02, maxConc: 20, maxGrossLev: 1.0, killDdPct: 15 },
  { bookId: 'CHAL_3_CONT_WITHFR_549__S5', armId: 'CHAL_3_CONT_WITHFR_549', startCash: 1000, slotFrac: 0.05, maxConc: 20, maxGrossLev: 1.0, killDdPct: 15 },
  { bookId: 'CHAL_4_DIP_FRNEG_FL25_OIF__S5', armId: 'CHAL_4_DIP_FRNEG_FL25_OIF', startCash: 1000, slotFrac: 0.05, maxConc: 20, maxGrossLev: 1.0, killDdPct: 15 },
];

export async function verifyFrozenIntegrity() {
  const manifest = JSON.parse(await fs.readFile(path.join(LAB, 'frozen_manifest.json'), 'utf8'));
  const check = new Set([
    'src/engine/stateMachine.js',
    'src/engine/microstructure.js',
    'src/config.js',
    'src/backtest/shadowWalletResMom.js',
  ]);
  for (const e of manifest.files) {
    if (!check.has(e.path)) continue;
    const h = crypto.createHash('sha256').update(await fs.readFile(path.join(ROOT, e.path))).digest('hex');
    if (h !== e.sha256) throw new Error(`FROZEN_HASH_MISMATCH: ${e.path}`);
  }
}

/**
 * Fix (1): First executable FULL 1m open boundary strictly >= actual per-signal observation timestamp.
 * E.g. 2026-12-29T11:00:43.225Z => 2026-12-29T11:01:00.000Z.
 * Exact boundary 11:01:00.000Z => 11:01:00.000Z (never prior minute!).
 */
export function firstExecutableMinuteTs(observedWallTs) {
  return Math.ceil(observedWallTs / M1) * M1;
}

export function computeContinuousScores({ fr, ret4b, atrPct, clv, takerShift, oiChg4, flPct }) {
  const flowShiftZ = takerShift !== null ? clamp(takerShift / 25, -2, 2) : 0;
  const dipZ = clamp((-ret4b / atrPct - 1.5) / 1.5, 0, 2);
  const clvZ = clamp((clv - 0.55) / 0.45, 0, 1);
  const oiBonus = oiChg4 !== null ? clamp(-oiChg4 / 6, -0.5, 1.5) : 0;
  const flBonus = flPct !== null ? clamp((flPct - 10) / 30, 0, 1.5) : 0;
  const negFrZ = fr !== null ? clamp(Math.log1p(Math.abs(fr * 10000)) / 2.5, 0, 2) : 0;
  const noFr = flowShiftZ + dipZ + clvZ + oiBonus + flBonus;
  return { noFr, withFr: noFr + negFrZ, negFrZ };
}

/**
 * Fix (2): Pure contiguous 1m stepper (tested directly by unit tests!).
 * - Deduplicates incoming bars by openTs
 * - Requires closed bars (openTs + M1 <= nowTs)
 * - NEVER skips a missing minute! On gap => CENSORED_GAP immediately with gapAtTs!
 */
export function stepPositionContiguous1m(pos, rawBars1m, nowTs) {
  const mp = new Map();
  for (const r of rawBars1m) {
    const t = +r[0];
    if (t > 0 && t + M1 <= nowTs && !mp.has(t)) mp.set(t, [t, +r[1], +r[2], +r[3], +r[4]]);
  }
  const bars = [...mp.values()].sort((a, b) => a[0] - b[0]);
  if (!Number.isFinite(pos.nextExpectedMinTs)) pos.nextExpectedMinTs = pos.execTs;

  for (const [mt, o, h, l, c] of bars) {
    if (mt < pos.nextExpectedMinTs) continue; // already processed duplicate
    if (mt > pos.nextExpectedMinTs) {
      // Missing minute(s) between nextExpectedMinTs and mt — NEVER skip across gaps!
      pos.status = 'CENSORED_GAP';
      pos.reason = 'MISSING_1M_BAR';
      pos.gapAtTs = pos.nextExpectedMinTs;
      pos.gapObservedNextTs = mt;
      pos.exitTs = pos.nextExpectedMinTs;
      return { done: true, censored: true };
    }
    if (!(o > 0 && h > 0 && l > 0 && c > 0)) {
      pos.status = 'CENSORED_GAP';
      pos.reason = 'INVALID_1M_OHLC';
      pos.gapAtTs = mt;
      pos.exitTs = mt;
      return { done: true, censored: true };
    }

    if (pos.entryFillPx === null) {
      // Exact entry at mt === pos.execTs
      pos.rawEntryOpen = o;
      pos.entryFillPx = o * (1 + ENTRY_SLIP);
      pos.qty = 1 / pos.entryFillPx;
      pos.stopPx = pos.entryFillPx * (1 - SL_FRAC);
      pos.fillWallTs = nowTs;
      pos.status = 'OPEN';
      pos.maePct = 0;
      pos.mfePct = 0;
      pos.lastMarkPx = o;
    }

    const adv = ((l - pos.entryFillPx) / pos.entryFillPx) * 100;
    const fav = ((h - pos.entryFillPx) / pos.entryFillPx) * 100;
    if (adv < pos.maePct) pos.maePct = adv;
    if (fav > pos.mfePct) pos.mfePct = fav;
    pos.lastMarkPx = c;
    pos.lastMarkTs = mt + M1;

    const mIdx = Math.floor((mt - pos.execTs) / M1);
    if (l <= pos.stopPx) {
      const gapFill = Math.min(pos.stopPx, o);
      pos.exitFillPx = gapFill * (1 - SL_OVERSHOOT - EXIT_SLIP);
      pos.exitTs = mt + M1;
      pos.reason = 'SL';
      pos.status = 'CLOSED';
      pos.nextExpectedMinTs = mt + M1;
      return { done: true, censored: false };
    }
    if (mIdx >= HOLD_MIN - 1) {
      pos.exitFillPx = c * (1 - EXIT_SLIP);
      pos.exitTs = mt + M1;
      pos.reason = 'TIME';
      pos.status = 'CLOSED';
      pos.nextExpectedMinTs = mt + M1;
      return { done: true, censored: false };
    }
    pos.nextExpectedMinTs = mt + M1;
  }
  return { done: false, censored: false };
}

/**
 * Fix (3): Reconcile deduped funding settlements against expected exchange interval boundaries!
 * NEVER overwrites earlier event provenance; NEVER substitutes entryFillPx for missing mark!
 */
export function reconcileFundingEvents({ rawEvents, mark1mLookup, execTs, exitTs, qty, intervalHours, fundingObservedAtTs }) {
  const seen = new Set();
  const deduped = [];
  for (const e of rawEvents || []) {
    const ft = +e.fundingTime, rate = +e.fundingRate;
    if (!(ft > execTs && ft <= exitTs) || !Number.isFinite(rate) || seen.has(ft)) continue;
    seen.add(ft);
    deduped.push({ t: ft, rate, exchangeMark: Number.isFinite(+e.markPrice) && +e.markPrice > 0 ? +e.markPrice : null });
  }
  deduped.sort((a, b) => a.t - b.t);

  let expectedCount = null;
  if (Number.isFinite(intervalHours) && intervalHours > 0) {
    const step = intervalHours * HOUR;
    const first = Math.floor(execTs / step) * step + step;
    expectedCount = first > exitTs ? 0 : Math.floor((exitTs - first) / step) + 1;
  }

  let knownCashPerUnit = 0, missingMarkCount = 0;
  const events = [];
  for (const ev of deduped) {
    let markPx = null, markSrc = 'MISSING_MARK';
    if (ev.exchangeMark !== null) {
      markPx = ev.exchangeMark;
      markSrc = 'EXCHANGE_FUNDING_MARK';
    } else if (mark1mLookup && mark1mLookup.get(ev.t) > 0) {
      markPx = mark1mLookup.get(ev.t);
      markSrc = 'MARK_PRICE_1M_OPEN';
    }
    let cf = null;
    if (markPx !== null) {
      cf = -qty * markPx * ev.rate; // LONG pays positive funding
      knownCashPerUnit += cf;
    } else {
      missingMarkCount++;
    }
    events.push({ t: ev.t, rate: ev.rate, markPx, markSrc, cashPerUnit: cf !== null ? r3(cf * 100) : null });
  }

  let fundingStatus = 'INCOMPLETE_SETTLE_COUNT';
  if (events.length === 0) {
    fundingStatus = expectedCount === 0 ? 'VERIFIED_ZERO_SETTLEMENTS' : 'UNVERIFIED_EMPTY_FUNDING';
  } else if (missingMarkCount > 0) {
    fundingStatus = 'PARTIAL_MISSING_MARK';
  } else if (expectedCount !== null && events.length === expectedCount) {
    fundingStatus = 'VERIFIED_COMPLETE';
  } else if (expectedCount === null) {
    fundingStatus = 'OBSERVED_INTERVAL_UNKNOWN';
  } else {
    fundingStatus = 'INCOMPLETE_SETTLE_COUNT';
  }
  const completeVerified = fundingStatus === 'VERIFIED_COMPLETE' || fundingStatus === 'VERIFIED_ZERO_SETTLEMENTS';
  return {
    fundingStatus,
    completeVerified,
    expectedCount,
    observedCount: events.length,
    missingMarkCount,
    knownFundingPct: r3(knownCashPerUnit * 100),
    verifiedFundingPct: completeVerified ? r3(knownCashPerUnit * 100) : null,
    fundingObservedAtTs,
    events,
  };
}

/**
 * Fix (4): Evaluate all 6 pre-frozen arms on ONE shared closed-bar observation!
 * Strict missingness separation — no silent defaults in CHAL_2..4 or CTRL_A15_OBS_BINANCE.
 */
export function evaluateAllArmsOnClosedBar({
  sym, bars15, barCloseTs, fr, prevFr, oiMap, topPosMap, globalAcctMap,
  btc24, flPct, grBrPct, breadthComplete, inScan18, qv24, observedWallTs,
}) {
  const k = bars15.length - 1;
  if (k < 96) return { triggers: [], skippedReason: 'SHORT_HISTORY' };
  if (!breadthComplete || flPct === null) return { triggers: [], skippedReason: 'PARTIAL_BREADTH_FAIL_CLOSED' };
  const cur = bars15[k], ts = cur[0];
  if (ts + M15 !== barCloseTs) return { triggers: [], skippedReason: 'UNCLOSED_OR_MISMATCHED_BAR' };
  const p24Bar = bars15[k - 96];
  if (!p24Bar || p24Bar[0] !== ts - 96 * M15 || !(p24Bar[4] > 0)) return { triggers: [], skippedReason: 'MISSING_24H_LAG' };

  const [, , h, l, cl, v, , tbv] = cur;
  const chg24 = ((cl - p24Bar[4]) / p24Bar[4]) * 100;
  let trSum = 0;
  for (let i = k - 13; i <= k; i++) {
    const b = bars15[i], pb = bars15[i - 1];
    trSum += Math.max(b[2] - b[3], Math.abs(b[2] - pb[4]), Math.abs(b[3] - pb[4]));
  }
  const atrPct = cl > 0 && trSum > 0 ? ((trSum / 14) / cl) * 100 : null;
  const b4 = bars15[k - 4];
  const ret4b = b4 && b4[0] === ts - 4 * M15 && b4[4] > 0 ? ((cl - b4[4]) / b4[4]) * 100 : null;
  const clv = (h - l) > 1e-12 ? (cl - l) / (h - l) : 0.5;
  const rImb1 = v > 0 ? ((2 * tbv - v) / v) * 100 : null;
  let bv4 = 0, v4 = 0, c4 = 0;
  for (let j = k - 4; j <= k - 1; j++) { if (bars15[j][5] > 0) { bv4 += bars15[j][7]; v4 += bars15[j][5]; c4++; } }
  const takerShift = rImb1 !== null && c4 >= 2 && v4 > 0 ? rImb1 - ((2 * bv4 - v4) / v4) * 100 : null;

  const mTs = closedPriorHourTs(ts);
  const oi0 = oiMap && Number.isFinite(+oiMap[mTs]) && +oiMap[mTs] > 0 ? +oiMap[mTs] : null;
  const oi4 = oiMap && Number.isFinite(+oiMap[mTs - 4 * HOUR]) && +oiMap[mTs - 4 * HOUR] > 0 ? +oiMap[mTs - 4 * HOUR] : null;
  const oiChg4 = oi0 !== null && oi4 !== null ? ((oi0 - oi4) / oi4) * 100 : null;
  const topPos = topPosMap && Number.isFinite(+topPosMap[mTs]) && +topPosMap[mTs] > 0 ? +topPosMap[mTs] : null;
  const gAcct = globalAcctMap && Number.isFinite(+globalAcctMap[mTs]) && +globalAcctMap[mTs] > 0 ? +globalAcctMap[mTs] : null;
  const retailLongPct = gAcct !== null ? (gAcct / (1 + gAcct)) * 100 : null;

  const missingFlags = [];
  if (oiChg4 === null) missingFlags.push('NO_OI');
  if (btc24 === null) missingFlags.push('NO_BTC');
  if (flPct === null) missingFlags.push('NO_BREADTH');
  if (fr === null) missingFlags.push('NO_FUNDING');
  if (topPos === null) missingFlags.push('NO_TOP_POS_RATIO');
  if (retailLongPct === null) missingFlags.push('NO_GLOBAL_LS_RATIO');
  if (takerShift === null) missingFlags.push('NO_TAKER_SHIFT');

  const meta = {
    qv24: Math.round(qv24), atrPct: r2(atrPct), chg24: r2(chg24),
    btc24: r2(btc24), flPct: r2(flPct), grBrPct: r2(grBrPct),
    frBps: fr !== null ? r2(fr * 10000) : null, oiChg4: r2(oiChg4),
    topPosRatio: r3(topPos), retailLongPct: r2(retailLongPct),
    rImb1: r2(rImb1), takerShift: r2(takerShift), clv: r3(clv), ret4b: r2(ret4b), inScan18,
  };

  const execTs = firstExecutableMinuteTs(observedWallTs);
  const triggers = [];
  const push = (armId, cdMs, score, extra = {}) => triggers.push({ armId, cdMs, score, observedWallTs, execTs, missingFlags, meta: { ...meta, ...extra } });

  // CHAL_1_DIP_FRNEG_BASE (OI-free!)
  if (fr !== null && fr < 0 && chg24 <= -8 && atrPct !== null && ret4b !== null && ret4b <= -2 * atrPct && clv >= 0.65 && rImb1 !== null && rImb1 >= 15) {
    push('CHAL_1_DIP_FRNEG_BASE', 6 * HOUR, r2(rImb1), { obs_A2_FL25_OIF: Boolean(flPct >= 25 && oiChg4 !== null && oiChg4 <= -2) });
    // CHAL_4_DIP_FRNEG_FL25_OIF (strictly requires real closed OI!)
    if (flPct >= 25 && oiChg4 !== null && oiChg4 <= -2) {
      push('CHAL_4_DIP_FRNEG_FL25_OIF', 6 * HOUR, r2(rImb1));
    }
  }

  // CHAL_2_CONT_NOFR_38 & CHAL_3_CONT_WITHFR_549 (strict fail-closed: require real OI, takerShift, breadth!)
  if (fr !== null && chg24 <= -5 && atrPct !== null && ret4b !== null && ret4b <= -1.5 * atrPct && clv >= 0.55 && rImb1 !== null && takerShift !== null) {
    const scNeutral = computeContinuousScores({ fr, ret4b, atrPct, clv, takerShift, oiChg4: null, flPct });
    if (oiChg4 !== null) {
      const sc = computeContinuousScores({ fr, ret4b, atrPct, clv, takerShift, oiChg4, flPct });
      if (sc.noFr >= 3.8) push('CHAL_2_CONT_NOFR_38', 6 * HOUR, r3(sc.noFr), { obs_withFr: r3(sc.withFr), obs_noOiNeutralScore: r3(scNeutral.noFr) });
      if (sc.withFr >= 5.491) push('CHAL_3_CONT_WITHFR_549', 6 * HOUR, r3(sc.withFr), { obs_noFr: r3(sc.noFr) });
    } else if (scNeutral.noFr >= 3.8) {
      // Observational only — DO NOT trade CHAL_2 with missing OI!
      meta.obs_skippedNoOiWouldFire = true;
    }
  }

  // Vanilla controls (|chg24| >= 8%)
  if (Math.abs(chg24) >= 8 && k >= 59) {
    const s15 = new Array(60);
    for (let j = 0; j < 60; j++) { const b = bars15[k - 59 + j]; s15[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }; }
    const cvdProxy15 = computeCandleCVDProxy(s15, 12).normalizedSlope;
    let peakOi = oi0 ?? 0;
    if (oi0 !== null && oiMap) for (let j = 3; j <= 12; j++) { const ov = +oiMap[mTs - j * HOUR]; if (Number.isFinite(ov) && ov > peakOi) peakOi = ov; }
    let l4H = -Infinity, pH = -Infinity;
    for (let j = k - 15; j <= k; j++) if (bars15[j][2] > l4H) l4H = bars15[j][2];
    for (let j = k - 47; j <= k - 16; j++) if (bars15[j][2] > pH) pH = bars15[j][2];
    const oiDiv = oi0 !== null && l4H > pH && oi0 < peakOi * 0.96;

    // 1) CTRL_A15_HIST_PROXY — explicitly labeled historical parity proxy (matches R2_CTRL_A15_SL!)
    const frEff = fr ?? 0;
    const evProxy = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: s15, fundingRate: frEff, fundingVelocity: fr !== null && prevFr !== null ? fr - prevFr : 0,
      oiUsd: oi0 ?? 0, oiChangePct: oiChg4 ?? 0, oiDivergenceBearish: oiDiv,
      topTraderLongShortRatio: 1.0, retailLongRatioPct: frEff > 0.0003 ? 67 : frEff < -0.001 ? 34 : 50,
      spotCvdSlope: cvdProxy15, perpCvdSlope: cvdProxy15, hasOnChainData: false,
      liqFlushDetected: oiChg4 !== null && chg24 <= -14 && oiChg4 <= -8,
      btcRelativeStrengthPct: btc24 !== null ? chg24 - btc24 : 0, evaluatedAtMs: barCloseTs,
    });
    if (evProxy.state.code === 'STRONG_LONG') {
      push('CTRL_A15_HIST_PROXY', 4 * HOUR, r2(evProxy.longScore), { proxyNote: 'topRatio=1,retailFromFr,spot=perpCandleCvd,oiNullTo0' });
    }

    // 2) CTRL_A15_OBS_BINANCE — observed same-venue Binance ratios + real perp taker CVD, FAIL-CLOSED on missing metrics!
    let bv12 = 0, v12 = 0, c12 = 0;
    for (let j = k - 11; j <= k; j++) { if (bars15[j][5] > 0) { bv12 += bars15[j][7]; v12 += bars15[j][5]; c12++; } }
    if (oi0 !== null && oiChg4 !== null && fr !== null && topPos !== null && retailLongPct !== null && btc24 !== null && c12 >= 10 && v12 > 0) {
      const perpCvd12 = ((2 * bv12 - v12) / v12) * 100;
      const evObs = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
        candles: s15, fundingRate: fr, fundingVelocity: prevFr !== null ? fr - prevFr : 0,
        oiUsd: oi0, oiChangePct: oiChg4, oiDivergenceBearish: oiDiv,
        topTraderLongShortRatio: topPos, retailLongRatioPct: retailLongPct,
        spotCvdSlope: perpCvd12, perpCvdSlope: perpCvd12, hasOnChainData: false,
        liqFlushDetected: chg24 <= -14 && oiChg4 <= -8,
        btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: barCloseTs,
      });
      if (evObs.state.code === 'STRONG_LONG') {
        push('CTRL_A15_OBS_BINANCE', 4 * HOUR, r2(evObs.longScore), { obsNote: 'realOI,realTopPos,realGlobalLS,realPerpTaker;spotCvdUnavailable->perpCvd' });
      }
    }
  }

  return { triggers, skippedReason: null };
}

/**
 * Fix (5): Finite $1,000 MTM Portfolio Book Manager (one per BOOK_SPECS entry).
 */
export function ensureBooks(state) {
  state.books ||= {};
  for (const sp of BOOK_SPECS) {
    state.books[sp.bookId] ||= {
      ...sp, cash: sp.startCash, peakCloseEq: sp.startCash, maxDDcPct: 0, maxDDwPct: 0,
      killed: false, killedAtTs: null, realizedPriceUsd: 0, realizedFundingUsd: 0, totalFeesUsd: 0,
      closedCount: 0, open: [],
    };
  }
}

export function bookTryOpen(book, sig, entryFillPx, nowTs) {
  if (book.killed) return false;
  if (book.open.length >= book.maxConc || book.open.some((p) => p.sym === sig.sym)) return false;
  const openVal = book.open.reduce((s, p) => s + p.marginUsd + (p.unrlUsd || 0), 0);
  const curEq = Math.max(0, book.cash + openVal);
  const usedNot = book.open.reduce((s, p) => s + p.notionalUsd, 0);
  const availGross = Math.max(0, curEq * book.maxGrossLev - usedNot);
  const notional = Math.min(availGross, curEq * book.slotFrac, book.cash * 0.999);
  if (notional < 10) return false;
  const entryFeeUsd = notional * FEE_ONE_WAY;
  book.cash -= (notional + entryFeeUsd);
  book.totalFeesUsd += entryFeeUsd;
  book.open.push({
    signalId: sig.signalId, sym: sig.sym, execTs: sig.execTs, openedWallTs: nowTs,
    qty: notional / entryFillPx, entryFillPx, notionalUsd: notional, marginUsd: notional,
    entryFeeUsd, unrlUsd: 0, lastMarkPx: entryFillPx,
  });
  return true;
}

export function bookCloseAndMark(book, signalId, closedRec, nowTs) {
  const idx = book.open.findIndex((p) => p.signalId === signalId);
  if (idx >= 0) {
    const pos = book.open[idx];
    const priceUsd = closedRec.censored
      ? pos.qty * (closedRec.lastMarkPx - pos.entryFillPx)
      : pos.notionalUsd * (closedRec.priceRetPct / 100);
    const fundUsd = closedRec.censored ? 0 : pos.notionalUsd * ((closedRec.knownFundingPct || 0) / 100);
    const exitFeeUsd = pos.notionalUsd * ((closedRec.feePct || 0) / 100) - pos.entryFeeUsd;
    book.cash += pos.marginUsd + priceUsd + fundUsd - Math.max(0, exitFeeUsd);
    book.realizedPriceUsd += priceUsd;
    book.realizedFundingUsd += fundUsd;
    book.totalFeesUsd += Math.max(0, exitFeeUsd);
    book.closedCount++;
    if (closedRec.censored) book.censoredCount = (book.censoredCount || 0) + 1;
    book.open.splice(idx, 1);
  }
  updateBookMtm(book, nowTs);
}

export function updateBookMtm(book, nowTs, marksBySym = null, maePctBySig = null) {
  let closeOpen = 0, wickOpen = 0;
  for (const pos of book.open) {
    const mk = marksBySym?.get(pos.sym);
    if (mk > 0) pos.lastMarkPx = mk;
    pos.unrlUsd = pos.qty * (pos.lastMarkPx - pos.entryFillPx);
    const mae = maePctBySig?.get(pos.signalId);
    const worstUnrl = Number.isFinite(mae) ? Math.min(pos.unrlUsd, pos.notionalUsd * (mae / 100)) : pos.unrlUsd;
    closeOpen += pos.marginUsd + pos.unrlUsd;
    wickOpen += pos.marginUsd + worstUnrl;
  }
  const eqClose = Math.max(0, book.cash + closeOpen);
  const eqWick = Math.max(0, book.cash + wickOpen);
  if (eqClose > book.peakCloseEq) book.peakCloseEq = eqClose;
  const ddc = book.peakCloseEq > 0 ? ((book.peakCloseEq - eqClose) / book.peakCloseEq) * 100 : 0;
  const ddw = book.peakCloseEq > 0 ? ((book.peakCloseEq - eqWick) / book.peakCloseEq) * 100 : 0;
  if (ddc > book.maxDDcPct) book.maxDDcPct = ddc;
  if (ddw > book.maxDDwPct) book.maxDDwPct = ddw;
  if (book.killDdPct && !book.killed && ddw >= book.killDdPct) {
    book.killed = true;
    book.killedAtTs = nowTs;
    for (const pos of book.open) {
      const priceUsd = pos.qty * (pos.lastMarkPx - pos.entryFillPx);
      const exitFee = pos.qty * pos.lastMarkPx * FEE_ONE_WAY;
      book.cash += pos.marginUsd + priceUsd - exitFee;
      book.realizedPriceUsd += priceUsd;
      book.totalFeesUsd += exitFee;
      book.closedCount++;
    }
    book.open.length = 0;
  }
  return { bookId: book.bookId, eqClose: r2(eqClose), eqWick: r2(eqWick), maxDDcPct: r2(book.maxDDcPct), maxDDwPct: r2(book.maxDDwPct), open: book.open.length, closed: book.closedCount, killed: book.killed };
}

/**
 * Fix (5): Crash-safe state-first outbox flush (idempotent across restart!).
 */
export async function saveStateAndFlushOutbox(state, outboxPaths) {
  state.flushedEventIds ||= [];
  const flushedSet = new Set(state.flushedEventIds);
  // 1) Atomic state write FIRST (includes pendingOutbox!)
  const tmp = outboxPaths.stateFp + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(state, null, 2));
  await fs.rename(tmp, outboxPaths.stateFp);
  // 2) Flush only unseen eventIds!
  const byFile = new Map();
  for (const item of state.pendingOutbox || []) {
    if (flushedSet.has(item.eventId)) continue;
    const fp = outboxPaths[item.target];
    if (!fp) continue;
    if (!byFile.has(fp)) byFile.set(fp, []);
    byFile.get(fp).push(JSON.stringify(item.payload));
    flushedSet.add(item.eventId);
    state.flushedEventIds.push(item.eventId);
  }
  for (const [fp, lines] of byFile.entries()) {
    await fs.appendFile(fp, lines.join('\n') + '\n');
  }
  // 3) Trim flushed IDs window (keep last 5000) & clear outbox atomically
  if (state.flushedEventIds.length > 5000) state.flushedEventIds = state.flushedEventIds.slice(-5000);
  state.pendingOutbox = [];
  await fs.writeFile(tmp, JSON.stringify(state, null, 2));
  await fs.rename(tmp, outboxPaths.stateFp);
}

// ---- Network & Daemon Runtime ----
let lastWeight = 0, peakCycleWeight = 0;
async function apiGet(ep) {
  if (lastWeight >= WEIGHT_SLEEP && lastWeight < WEIGHT_ABORT) {
    const msLeft = 60_000 - (Date.now() % 60_000) + 1500;
    await new Promise((r) => setTimeout(r, Math.min(msLeft, 65_000)));
  }
  const resp = await fetch(BASE_URL + ep, { signal: AbortSignal.timeout(10_000) });
  const wh = resp.headers.get('x-mbx-used-weight-1m');
  const w = wh !== null && wh !== '' ? Number(wh) : NaN;
  if (Number.isFinite(w)) { lastWeight = w; if (w > peakCycleWeight) peakCycleWeight = w; }
  if ((Number.isFinite(w) && w >= WEIGHT_ABORT) || resp.status === 429 || resp.status === 418) {
    const err = new Error(`RATE_BUDGET_HOLD weight=${w} status=${resp.status}`);
    err.code = 'RATE_BUDGET_HOLD';
    throw err;
  }
  if (!resp.ok) throw new Error(`HTTP ${resp.status} on ${ep}`);
  return resp.json();
}

async function mapConc(items, conc, fn) {
  const res = new Array(items.length);
  let idx = 0;
  await Promise.all(Array.from({ length: Math.min(conc, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      res[i] = await fn(items[i], i);
      await new Promise((r) => setTimeout(r, 220));
    }
  }));
  return res;
}

const klineCache = new Map();
const normK15 = (raw) => raw.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5], +r[7], +r[9]]).filter((r) => r[0] > 0 && r[4] > 0);
async function fetchSymbolBars15(sym, targetCloseTs) {
  const cached = klineCache.get(sym);
  const needSeed = !cached || cached.length < 100 || cached[cached.length - 1][0] + M15 < targetCloseTs - 4 * M15;
  const fresh = normK15(await apiGet(`/fapi/v1/klines?symbol=${sym}&interval=15m&limit=${needSeed ? 105 : 6}`)).filter((b) => b[0] + M15 <= targetCloseTs);
  if (needSeed) { klineCache.set(sym, fresh); return fresh; }
  const mp = new Map(cached.map((b) => [b[0], b]));
  for (const b of fresh) mp.set(b[0], b);
  const merged = [...mp.values()].sort((a, b) => a[0] - b[0]).slice(-110);
  klineCache.set(sym, merged);
  return merged;
}

async function fetchPaginated1m(sym, startTs, nowTs, maxPages = 8) {
  const out = [];
  let cursor = startTs;
  for (let p = 0; p < maxPages && cursor + M1 <= nowTs; p++) {
    const batch = await apiGet(`/fapi/v1/klines?symbol=${sym}&interval=1m&startTime=${cursor}&limit=90`);
    if (!Array.isArray(batch) || !batch.length) break;
    out.push(...batch);
    const lastOpen = +batch[batch.length - 1][0];
    if (batch.length < 90 || lastOpen + M1 >= nowTs) break;
    cursor = lastOpen + M1;
  }
  return out;
}

async function fetchPaginatedFunding(sym, execTs, exitTs) {
  const all = [];
  let cursor = execTs;
  for (let p = 0; p < 10 && cursor <= exitTs; p++) {
    const batch = await apiGet(`/fapi/v1/fundingRate?symbol=${sym}&startTime=${cursor}&endTime=${exitTs}&limit=100`);
    if (!Array.isArray(batch) || !batch.length) break;
    all.push(...batch);
    if (batch.length < 100) break;
    cursor = +batch[batch.length - 1].fundingTime + 1;
  }
  return all;
}

async function acquirePidLock() {
  try {
    const oldPid = Number((await fs.readFile(PID_FP, 'utf8')).trim());
    if (oldPid > 0 && oldPid !== process.pid) {
      try { process.kill(oldPid, 0); throw new Error(`DUPLICATE_INSTANCE_RUNNING pid=${oldPid}`); }
      catch (e) { if (e.message.startsWith('DUPLICATE_INSTANCE')) throw e; }
    }
  } catch (e) { if (e.message.startsWith('DUPLICATE_INSTANCE')) throw e; }
  await fs.writeFile(PID_FP, String(process.pid));
  const clean = () => { try { unlinkSync(PID_FP); } catch {} };
  process.on('exit', clean);
  process.on('SIGINT', () => { clean(); process.exit(0); });
  process.on('SIGTERM', () => { clean(); process.exit(0); });
}

const outboxPaths = { stateFp: STATE_FP, signals: SIG_FP, trades: TR_FP, cycles: CYC_FP, portfolios: PORT_FP };

async function loadState() {
  try {
    const s = JSON.parse(await fs.readFile(STATE_FP, 'utf8'));
    ensureBooks(s);
    s.pendingOutbox ||= [];
    s.flushedEventIds ||= [];
    return s;
  } catch {
    const s = {
      version: 'v2.1', lastProcessedCloseTs: 0, lastHeartbeatTs: 0,
      exchangeInfoTs: 0, fundingInfoTs: 0, fundingIntervals: {},
      validSyms: [], cooldowns: {}, prevFr: {}, openPositions: [],
      emittedIds: {}, pendingOutbox: [], flushedEventIds: [], books: {}, lastCycle: null,
    };
    ensureBooks(s);
    return s;
  }
}

async function runCycle(state) {
  const cycStart = Date.now();
  peakCycleWeight = 0;
  const targetCloseTs = Math.floor(Date.now() / M15) * M15;
  if (targetCloseTs <= state.lastProcessedCloseTs) return { skipped: true, reason: 'ALREADY_PROCESSED' };

  // Check global IP weight BEFORE kicking off a 148-coin scan (cost = 1 weight!)
  await apiGet('/fapi/v1/time');
  // Refresh exchangeInfo & fundingInfo every 6h
  if (!state.validSyms.length || Date.now() - state.exchangeInfoTs > 6 * HOUR) {
    const info = await apiGet('/fapi/v1/exchangeInfo');
    state.validSyms = info.symbols
      .filter((s) => s.status === 'TRADING' && s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && s.symbol !== 'BTCUSDT' && !isExcludedResMomSymbol(s.symbol))
      .map((s) => s.symbol).sort();
    state.exchangeInfoTs = Date.now();
  }
  if (Date.now() - (state.fundingInfoTs || 0) > 6 * HOUR) {
    try {
      const fInfo = await apiGet('/fapi/v1/fundingInfo');
      if (Array.isArray(fInfo)) for (const x of fInfo) if (x.symbol && +x.fundingIntervalHours > 0) state.fundingIntervals[x.symbol] = +x.fundingIntervalHours;
      state.fundingInfoTs = Date.now();
    } catch {}
  }

  const [tickers, premIdx, btcRaw] = await Promise.all([
    apiGet('/fapi/v1/ticker/24hr'),
    apiGet('/fapi/v1/premiumIndex'),
    apiGet('/fapi/v1/klines?symbol=BTCUSDT&interval=15m&limit=105'),
  ]);
  const qvMap = new Map(tickers.map((t) => [t.symbol, +t.quoteVolume]));
  const frMap = new Map(premIdx.map((p) => [p.symbol, Number.isFinite(+p.lastFundingRate) ? +p.lastFundingRate : null]));
  const btcBars = normK15(btcRaw).filter((b) => b[0] + M15 <= targetCloseTs);
  let btc24 = null;
  if (btcBars.length >= 97 && btcBars[btcBars.length - 1][0] + M15 === targetCloseTs) {
    const bn = btcBars[btcBars.length - 1], b0 = btcBars[btcBars.length - 97];
    if (b0[0] === bn[0] - 96 * M15 && b0[4] > 0) btc24 = ((bn[4] - b0[4]) / b0[4]) * 100;
  }

  const eligSyms = state.validSyms.filter((s) => (qvMap.get(s) || 0) >= 5e6);
  const fetched = await mapConc(eligSyms, 2, async (sym) => {
    try {
      const bars = await fetchSymbolBars15(sym, targetCloseTs);
      if (bars.length < 97 || bars[bars.length - 1][0] + M15 !== targetCloseTs) return null;
      const cur = bars[bars.length - 1], p24 = bars[bars.length - 97];
      if (p24[0] !== cur[0] - 96 * M15 || !(p24[4] > 0)) return null;
      let qv24 = 0; for (let i = bars.length - 96; i < bars.length; i++) qv24 += bars[i][6];
      if (qv24 < 5e6) return null;
      return { sym, bars, chg24: ((cur[4] - p24[4]) / p24[4]) * 100, qv24 };
    } catch (e) { if (e.code === 'RATE_BUDGET_HOLD') throw e; return null; }
  });
  const okCoins = fetched.filter(Boolean);
  const breadthComplete = okCoins.length >= Math.max(20, Math.ceil(eligSyms.length * 0.95));

  let flPct = null, grBrPct = null, cut18 = 0;
  if (breadthComplete) {
    let up = 0, fl = 0;
    const ac = [];
    for (const x of okCoins) { if (x.chg24 > 0) up++; if (x.chg24 <= -8) fl++; if (Math.abs(x.chg24) >= 8) ac.push(Math.abs(x.chg24)); }
    ac.sort((a, b) => b - a); cut18 = ac.length >= 18 ? ac[17] : 0;
    flPct = (fl / okCoins.length) * 100; grBrPct = (up / okCoins.length) * 100;
  }

  // Only fetch OI + topPos + globalLS for candidate coins (single shared observation!)
  const cands = breadthComplete ? okCoins.filter((x) => {
    const fr = frMap.get(x.sym) ?? null;
    return Math.abs(x.chg24) >= 8 || (fr !== null && fr < 0 && x.chg24 <= -5);
  }) : [];

  const oiBySym = new Map(), topPosBySym = new Map(), gAcctBySym = new Map();
  await mapConc(cands, 2, async (x) => {
    try {
      const oiR = await apiGet(`/futures/data/openInterestHist?symbol=${x.sym}&period=1h&limit=16`);
      const oiM = {}; if (Array.isArray(oiR)) for (const r of oiR) if (+r.timestamp > 0 && +r.sumOpenInterestValue > 0) oiM[Math.floor(+r.timestamp / HOUR) * HOUR] = +r.sumOpenInterestValue;
      oiBySym.set(x.sym, oiM);
      if (Math.abs(x.chg24) >= 8) {
        const [tpR, glR] = await Promise.all([
          apiGet(`/futures/data/topLongShortPositionRatio?symbol=${x.sym}&period=1h&limit=6`),
          apiGet(`/futures/data/globalLongShortAccountRatio?symbol=${x.sym}&period=1h&limit=6`),
        ]);
        const tpM = {}; if (Array.isArray(tpR)) for (const r of tpR) if (+r.timestamp > 0 && +r.longShortRatio > 0) tpM[Math.floor(+r.timestamp / HOUR) * HOUR] = +r.longShortRatio;
        const glM = {}; if (Array.isArray(glR)) for (const r of glR) if (+r.timestamp > 0 && +r.longShortRatio > 0) glM[Math.floor(+r.timestamp / HOUR) * HOUR] = +r.longShortRatio;
        topPosBySym.set(x.sym, tpM); gAcctBySym.set(x.sym, glM);
      }
    } catch (e) { if (e.code === 'RATE_BUDGET_HOLD') throw e; }
  });

  // Work on deep snapshots so an aborted RATE_BUDGET_HOLD cycle mutates ZERO state!
  const nextCooldowns = { ...state.cooldowns };
  const nextEmitted = { ...state.emittedIds };
  const nextBooks = structuredClone(state.books);
  const nextOpen = structuredClone(state.openPositions);
  const outbox = [...state.pendingOutbox];
  const newSigs = [];

  for (const x of cands) {
    const fr = frMap.get(x.sym) ?? null;
    const prevFr = state.prevFr[x.sym] ?? null;
    const observedWallTs = Date.now();
    const { triggers } = evaluateAllArmsOnClosedBar({
      sym: x.sym, bars15: x.bars, barCloseTs: targetCloseTs,
      fr, prevFr, oiMap: oiBySym.get(x.sym) || null,
      topPosMap: topPosBySym.get(x.sym) || null, globalAcctMap: gAcctBySym.get(x.sym) || null,
      btc24, flPct, grBrPct, breadthComplete, inScan18: Math.abs(x.chg24) >= cut18, qv24: x.qv24, observedWallTs,
    });
    for (const tg of triggers) {
      const ck = `${tg.armId}::${x.sym}`;
      const prev = nextCooldowns[ck];
      if (prev !== undefined && targetCloseTs - prev < tg.cdMs) continue;
      const sigId = `${tg.armId}:${x.sym}:${targetCloseTs}`;
      if (nextEmitted[sigId]) continue;
      nextCooldowns[ck] = targetCloseTs;
      nextEmitted[sigId] = 1;
      const sig = {
        signalId: sigId, armId: tg.armId, sym: x.sym, dir: 1,
        barOpenTs: targetCloseTs - M15, barCloseTs: targetCloseTs,
        observedWallTs: tg.observedWallTs, execTs: tg.execTs,
        obsLatencyMs: tg.observedWallTs - targetCloseTs,
        execLatencyMs: tg.execTs - targetCloseTs,
        score: tg.score, missingFlags: tg.missingFlags, meta: tg.meta,
        entryFillPx: null, status: 'PENDING_FILL',
      };
      newSigs.push(sig);
      outbox.push({ eventId: `SIG:${sigId}`, target: 'signals', payload: sig });
      nextOpen.push({ ...sig, qty: null, stopPx: null, nextExpectedMinTs: tg.execTs, exitTs: null, exitFillPx: null, reason: null, maePct: 0, mfePct: 0 });
    }
  }

  // Update open positions with strict contiguous paginated 1m bars + reconciled funding!
  const nowTs = Date.now();
  const stillOpen = [];
  const marksBySym = new Map();
  const maeBySig = new Map();
  const closedTrades = [];
  for (const pos of nextOpen) {
    try {
      const backlogMin = Math.floor((nowTs - pos.nextExpectedMinTs) / M1);
      if (backlogMin > MAX_BACKLOG_MIN) {
        pos.status = 'CENSORED_DOWNTIME_GAP'; pos.reason = `DOWNTIME_${backlogMin}M`; pos.exitTs = pos.nextExpectedMinTs;
      } else if (nowTs >= pos.nextExpectedMinTs + M1) {
        const bars1 = await fetchPaginated1m(pos.sym, pos.nextExpectedMinTs, nowTs, 8);
        const wasPending = pos.entryFillPx === null;
        stepPositionContiguous1m(pos, bars1, nowTs);
        // Open into matching finite $1k MTM books ONLY once filled!
        if (wasPending && pos.entryFillPx !== null) {
          for (const b of Object.values(nextBooks)) if (b.armId === pos.armId) bookTryOpen(b, pos, pos.entryFillPx, nowTs);
        }
      }
      if (pos.lastMarkPx > 0) marksBySym.set(pos.sym, pos.lastMarkPx);
      if (Number.isFinite(pos.maePct)) maeBySig.set(pos.signalId, pos.maePct);

      if (pos.status === 'CLOSED' || pos.status === 'CENSORED_GAP' || pos.status === 'CENSORED_DOWNTIME_GAP') {
        const censored = pos.status !== 'CLOSED';
        let fInfo = { fundingStatus: censored ? 'CENSORED' : 'FETCH_ERROR', completeVerified: false, knownFundingPct: 0, verifiedFundingPct: null, events: [] };
        if (!censored) {
          try {
            const fObsAt = Date.now();
            const rawF = await fetchPaginatedFunding(pos.sym, pos.execTs, pos.exitTs);
            const markLookup = new Map();
            for (const ev of rawF) {
              if (!(+ev.markPrice > 0)) {
                const mk = await apiGet(`/fapi/v1/markPriceKlines?symbol=${pos.sym}&interval=1m&startTime=${+ev.fundingTime}&limit=1`);
                if (Array.isArray(mk) && mk[0]?.[1] > 0) markLookup.set(+ev.fundingTime, +mk[0][1]);
              }
            }
            fInfo = reconcileFundingEvents({ rawEvents: rawF, mark1mLookup: markLookup, execTs: pos.execTs, exitTs: pos.exitTs, qty: pos.qty, intervalHours: state.fundingIntervals[pos.sym] || null, fundingObservedAtTs: fObsAt });
          } catch {}
        }
        const priceRetPct = !censored ? r3(((pos.exitFillPx - pos.entryFillPx) / pos.entryFillPx) * 100) : null;
        const feePct = !censored ? r3((FEE_ONE_WAY + (pos.exitFillPx / pos.entryFillPx) * FEE_ONE_WAY) * 100) : null;
        const netKnown = !censored ? r3(priceRetPct + (fInfo.knownFundingPct || 0) - feePct) : null;
        const netVerified = !censored && fInfo.completeVerified ? r3(priceRetPct + fInfo.verifiedFundingPct - feePct) : null;
        const rec = {
          signalId: pos.signalId, armId: pos.armId, sym: pos.sym, status: pos.status, censored, reason: pos.reason,
          barCloseTs: pos.barCloseTs, observedWallTs: pos.observedWallTs, execTs: pos.execTs, fillWallTs: pos.fillWallTs ?? null, exitTs: pos.exitTs,
          rawEntryOpen: pos.rawEntryOpen ?? null, entryFillPx: r3(pos.entryFillPx), exitFillPx: r3(pos.exitFillPx),
          lastMarkPx: r3(pos.lastMarkPx), gapAtTs: pos.gapAtTs ?? null, maePct: r3(pos.maePct), mfePct: r3(pos.mfePct),
          priceRetPct, feePct, ...fInfo, netPctKnownFunding: netKnown, netPctVerifiedComplete: netVerified,
          missingFlags: pos.missingFlags, closedWallTs: Date.now(),
        };
        closedTrades.push(rec);
        outbox.push({ eventId: `TR:${pos.signalId}`, target: 'trades', payload: rec });
        for (const b of Object.values(nextBooks)) if (b.armId === pos.armId) bookCloseAndMark(b, pos.signalId, rec, nowTs);
      } else {
        stillOpen.push(pos);
      }
    } catch (e) {
      if (e.code === 'RATE_BUDGET_HOLD') throw e;
      stillOpen.push(pos);
    }
  }

  // Update MTM for all finite $1k books (committed only after full cycle succeeds!)
  const bookSnaps = Object.values(nextBooks).map((b) => updateBookMtm(b, nowTs, marksBySym, maeBySig));
  const cycleRow = {
    version: 'v2.1', barCloseTs: targetCloseTs, barCloseIso: new Date(targetCloseTs).toISOString(),
    wallMs: Date.now() - cycStart, usedWeight1m: lastWeight, peakCycleWeight1m: peakCycleWeight,
    universeTrading: state.validSyms.length, eligQv5M: eligSyms.length, fetchedOk: okCoins.length,
    breadthComplete, candsChecked: cands.length, btc24: r2(btc24), flPct: r2(flPct), grBrPct: r2(grBrPct),
    newSignals: newSigs.length, closedThisCycle: closedTrades.length, openTotal: stillOpen.length,
  };

  for (const [s, f] of frMap.entries()) if (f !== null) state.prevFr[s] = f;
  state.cooldowns = nextCooldowns;
  state.emittedIds = nextEmitted;
  state.books = nextBooks;
  state.openPositions = stillOpen;
  state.lastProcessedCloseTs = targetCloseTs;
  state.lastHeartbeatTs = Date.now();
  state.lastCycle = cycleRow;
  outbox.push({ eventId: `CYC:${targetCloseTs}`, target: 'cycles', payload: cycleRow });
  outbox.push({ eventId: `PORT:${targetCloseTs}`, target: 'portfolios', payload: { barCloseTs: targetCloseTs, books: bookSnaps } });
  state.pendingOutbox = outbox;
  await saveStateAndFlushOutbox(state, outboxPaths);
  return cycleRow;
}

async function main() {
  await fs.mkdir(SHADOW_DIR, { recursive: true });
  await verifyFrozenIntegrity();
  await acquirePidLock();
  const once = process.argv.includes('--once');
  const state = await loadState();
  // Replay any unflushed outbox left by prior crash!
  if (state.pendingOutbox?.length) await saveStateAndFlushOutbox(state, outboxPaths);
  const downtimeMs = state.lastHeartbeatTs > 0 ? Date.now() - state.lastHeartbeatTs : 0;
  console.log(`[v2.1] Frozen hashes verified. PID=${process.pid} Mode=${once ? 'ONCE' : 'DAEMON'} Downtime=${Math.round(downtimeMs / 1000)}s`);
  if (downtimeMs > 20 * M1) {
    state.pendingOutbox.push({ eventId: `RESTART:${Date.now()}`, target: 'cycles', payload: { event: 'RESTART', ts: new Date().toISOString(), downtimeMs } });
    await saveStateAndFlushOutbox(state, outboxPaths);
  }
  const tick = async () => {
    try {
      const res = await runCycle(state);
      console.log(`[v2.1] ${new Date().toISOString()} CYCLE:`, JSON.stringify(res));
    } catch (e) {
      console.error(`[v2.1] ${new Date().toISOString()} HOLD/ERROR:`, e.message);
      await fs.appendFile(CYC_FP, JSON.stringify({ event: 'SKIPPED_OR_ERROR', ts: new Date().toISOString(), error: e.message, usedWeight1m: lastWeight, peakCycleWeight1m: peakCycleWeight }) + '\n').catch(() => {});
    }
  };
  await tick();
  if (once) return;
  while (true) {
    const nextClose = (Math.floor(Date.now() / M15) + 1) * M15 + 12_000;
    await new Promise((r) => setTimeout(r, Math.max(5_000, nextClose - Date.now())));
    await tick();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error('[v2.1] FATAL:', e); process.exit(1); });
}
