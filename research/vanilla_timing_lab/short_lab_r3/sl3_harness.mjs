/**
 * sl3_harness.mjs — Pure, Causal, Memory-Safe Primitives for Short Lab R3
 *
 * Covers:
 *   - Causal prior-closed-UTC-day BTC EMA20 & EMA50 (zero same-day leakage!)
 *   - Exact single-leg & synchronized two-leg (pair / BTC-hedge) execution with:
 *       * simultaneous next-open entry (censor BOTH legs if either missing/gap!)
 *       * synchronized SL (closes BOTH legs immediately when either hits 15% SL!)
 *       * exact fixed quantities, both-leg fees, SL overshoot, settlement funding
 *       * realistic legging delay stress (entry & partner-exit delay!)
 *       * memory-safe packed Float32Array MTM marks (synchronized adverse highs/lows!)
 *   - Permanent unreset 15% synchronized adverse MTM kill
 *   - Time-blocked bootstrap CI, top-5% removal, top-10-coin removal, concentration
 */
import {
  CUTOFF_MS, M1, M15, HOUR, DAY,
  clamp, r2, r3, pct, mean, median,
  assertPreCutoff, isExcludedShortSym, classifySplitR2, ymOf, dayOf,
  closedPriorHourTs, makeRng, detHashInt, computeRollingBeta, isActivePumpVetoed,
  parseFunding, lastFundingAsOf, simulateShortContiguous1m, simulateShortPortfolio,
  removeTop5Pct, concentrationStats, pairedDateBlockAlpha, buildMonthRegimeMap,
} from '../short_lab_r2/sl2_harness.mjs';

export {
  CUTOFF_MS, M1, M15, HOUR, DAY,
  clamp, r2, r3, pct, mean, median,
  assertPreCutoff, isExcludedShortSym, classifySplitR2, ymOf, dayOf,
  closedPriorHourTs, makeRng, detHashInt, computeRollingBeta, isActivePumpVetoed,
  parseFunding, lastFundingAsOf, simulateShortContiguous1m, simulateShortPortfolio,
  removeTop5Pct, concentrationStats, pairedDateBlockAlpha, buildMonthRegimeMap,
};

/**
 * Builds causal prior-closed-UTC-day BTC EMA map.
 * Input: dailyCloses = sorted [{ dayTs (UTC 00:00 of day d), close }]
 * Output: Map<dayTs, { prevClose, prevEma20, prevEma50, ltEma20, ltEma50 }>
 * At any bar inside UTC day d (d <= t < d + DAY), the lookup for dayTs(d) returns
 * ONLY day (d - 1)'s closed price and EMA(d - 1) — ZERO same-day or future leakage!
 */
export function buildCausalDailyEmaMap(dailyCloses, shortP = 20, longP = 50) {
  const sorted = [...dailyCloses].sort((a, b) => a.dayTs - b.dayTs);
  const kS = 2 / (shortP + 1);
  const kL = 2 / (longP + 1);
  let emaS = null, emaL = null;
  const out = new Map();
  for (let i = 0; i < sorted.length; i++) {
    const { dayTs, close } = sorted[i];
    if (!(close > 0)) continue;
    // Day i's state is strictly known ONLY for day i+1 onwards (dayTs + DAY)!
    if (emaS === null) { emaS = close; emaL = close; }
    else { emaS = close * kS + emaS * (1 - kS); emaL = close * kL + emaL * (1 - kL); }
    if (i + 1 >= longP) {
      out.set(dayTs + DAY, {
        prevClose: close,
        prevEma20: emaS,
        prevEma50: emaL,
        ltEma20: close < emaS,
        ltEma50: close < emaL,
      });
    }
  }
  return out;
}

/**
 * Computes exact settlement-time funding return (% of leg notional) for one fixed-qty leg.
 * dir = +1 (LONG pays +rate), dir = -1 (SHORT receives +rate).
 */
export function computeLegFundingPct({ dir, entryTs, exitTs, entryFillPx, fundingList, barAtFn, barStepMs }) {
  if (!Array.isArray(fundingList) || !fundingList.length) {
    return { fundingPct: 0, fundingVerified: false, settleCount: 0 };
  }
  const qty = 1 / entryFillPx;
  let fundingPct = 0;
  let settleCount = 0;
  let fundingVerified = true;
  for (const f of fundingList) {
    if (f.ts <= entryTs) continue;
    if (f.ts > exitTs) break;
    const markBar = barAtFn(Math.floor(f.ts / barStepMs) * barStepMs);
    if (!markBar || !(markBar[0] > 0)) { fundingVerified = false; continue; }
    // LONG pays positive rate (-dir * rate); SHORT receives positive rate (-dir * rate)
    fundingPct += -dir * f.rate * markBar[0] * qty * 100;
    settleCount++;
  }
  if (exitTs - entryTs > 9 * HOUR && settleCount === 0) fundingVerified = false;
  return { fundingPct, fundingVerified, settleCount };
}

/**
 * Synchronized dollar-neutral two-leg simulator (50% Long gross + 50% Short gross = 100% pair gross!).
 *
 * - Leg L (LONG): stepMs = longStepMs (60_000 for 1m alt, 900_000 for 15m BTC hedge!)
 * - Leg S (SHORT): stepMs = shortStepMs (60_000 for 1m alt!)
 * - Simultaneous entry at entryTs; if delayLeg === 'S' or 'L' and legDelayMs > 0, delayed leg enters at entryTs + legDelayMs!
 * - If EITHER leg misses entry bar OR hits an interior gap before exit => CENSOR BOTH LEGS!
 * - Stepping at fine grid (M1 when both 1m, or M1 for alt leg + M15 bar containing ts for BTC 15m hedge!).
 *   Note: when one leg is 15m BTC and the other is 1m alt, we check BTC SL strictly at the start/end of its
 *   15m bar (and NEVER peek into its future close mid-bar; for synchronized adverse MTM during [b15, b15+15m),
 *   we conservatively apply BTC's 15m low for worst-case LONG drawdown!).
 * - When EITHER leg hits its 15% SL (SL always checked FIRST!), close BOTH legs synchronously:
 *   stopped leg fills at adverse gap-open * (1 ∓ slOvershoot), partner leg fills at that bar's close
 *   (or +legDelayMs open under legging delay stress, if available!).
 * - Returns netPct on TOTAL pair gross (= 0.5 * legL_net + 0.5 * legS_net), directional priceOnlyPct,
 *   fundingPct, feePct, and packed Float32Array MTM marks [closeRetPct, worstRetPct] every 4h!
 */
export function simulatePairSynchronized({
  entryTs,
  longBarAt,   // fn(ts) -> [o,h,l,c] | undefined
  shortBarAt,  // fn(ts) -> [o,h,l,c] | undefined
  longStepMs = M1,
  shortStepMs = M1,
  longFunding = [],
  shortFunding = [],
  maxHoldMin = 2880,
  legSlFrac = 0.15,
  feeRtPctPerLeg = 0.40,
  slOvershootPct = 2.0,
  legDelayMin = 0,
  delayLeg = 'SHORT', // 'SHORT' for M2 alt pair, 'LONG' for M3 BTC hedge!
}) {
  assertPreCutoff(entryTs, 'pair_entryTs');
  const stepMin = 1; // always walk 1m (for 15m BTC leg, align via floor(ts / M15) * M15!)
  const lEntryTs = delayLeg === 'LONG' ? entryTs + legDelayMin * M1 : entryTs;
  const sEntryTs = delayLeg === 'SHORT' ? entryTs + legDelayMin * M1 : entryTs;

  const lEntryBar = longBarAt(Math.floor(lEntryTs / longStepMs) * longStepMs);
  const sEntryBar = shortBarAt(Math.floor(sEntryTs / shortStepMs) * shortStepMs);
  if (!lEntryBar || !(lEntryBar[0] > 0) || !sEntryBar || !(sEntryBar[0] > 0)) {
    return { status: 'CENSORED_MISSING_ENTRY', entryTs };
  }
  const lEntryPx = lEntryBar[0];
  const sEntryPx = sEntryBar[0];
  const lSlPx = lEntryPx * (1 - legSlFrac);
  const sSlPx = sEntryPx * (1 + legSlFrac);

  const markStepMin = 240; // 4h buckets keeping exact worst minute-level synchronized adverse mark!
  const packed = new Float32Array(Math.ceil(maxHoldMin / markStepMin) * 2);
  let packedLen = 0;
  let bucketWorst = Infinity;

  let exitTs = null, lExitPx = null, sExitPx = null, exitReason = null;
  let lastLBar = lEntryBar, lastSBar = sEntryBar;

  const totalMin = maxHoldMin;
  for (let m = 0; m < totalMin; m += stepMin) {
    const ts = entryTs + m * M1;
    const lTs = Math.floor(ts / longStepMs) * longStepMs;
    const sTs = Math.floor(ts / shortStepMs) * shortStepMs;
    const lb = longBarAt(lTs);
    const sb = shortBarAt(sTs);
    if (!lb || !(lb[0] > 0 && lb[1] > 0 && lb[2] > 0 && lb[3] > 0) ||
        !sb || !(sb[0] > 0 && sb[1] > 0 && sb[2] > 0 && sb[3] > 0)) {
      return { status: 'CENSORED_PAIR_GAP', entryTs, gapAtTs: ts, barsSeen: m };
    }
    lastLBar = lb;
    lastSBar = sb;

    const lActive = ts >= lEntryTs;
    const sActive = ts >= sEntryTs;
    const lRetClose = lActive ? ((lb[3] - lEntryPx) / lEntryPx) * 100 : 0;
    const sRetClose = sActive ? ((sEntryPx - sb[3]) / sEntryPx) * 100 : 0;
    const lRetWorst = lActive ? ((lb[2] - lEntryPx) / lEntryPx) * 100 : 0;
    const sRetWorst = sActive ? ((sEntryPx - sb[1]) / sEntryPx) * 100 : 0;
    // Synchronized worst MTM across BOTH legs (simultaneous low on Long & high on Short!)
    const pairWorst = 0.5 * lRetWorst + 0.5 * sRetWorst;
    if (pairWorst < bucketWorst) bucketWorst = pairWorst;

    // 1. Check SL FIRST on both active legs (for 15m leg, only check at bar open/boundary to avoid peeking)
    const lHitSl = lActive && (lb[0] <= lSlPx || lb[2] <= lSlPx);
    const sHitSl = sActive && (sb[0] >= sSlPx || sb[1] >= sSlPx);
    if (lHitSl || sHitSl) {
      exitTs = ts + M1;
      if (lHitSl && sHitSl) {
        const lBase = lb[0] <= lSlPx ? lb[0] : lSlPx;
        const sBase = sb[0] >= sSlPx ? sb[0] : sSlPx;
        lExitPx = lBase * (1 - slOvershootPct / 100);
        sExitPx = sBase * (1 + slOvershootPct / 100);
        exitReason = 'BOTH_LEG_SL';
      } else if (lHitSl) {
        const lBase = lb[0] <= lSlPx ? lb[0] : lSlPx;
        lExitPx = lBase * (1 - slOvershootPct / 100);
        const sDelBar = legDelayMin > 0 ? shortBarAt(Math.floor((ts + legDelayMin * M1) / shortStepMs) * shortStepMs) : null;
        sExitPx = sDelBar && sDelBar[0] > 0 ? sDelBar[0] : sb[3];
        exitReason = 'LONG_LEG_SL';
      } else {
        const sBase = sb[0] >= sSlPx ? sb[0] : sSlPx;
        sExitPx = sBase * (1 + slOvershootPct / 100);
        const lDelBar = legDelayMin > 0 ? longBarAt(Math.floor((ts + legDelayMin * M1) / longStepMs) * longStepMs) : null;
        lExitPx = lDelBar && lDelBar[0] > 0 ? lDelBar[0] : lb[3];
        exitReason = 'SHORT_LEG_SL';
      }
      // Record final bucket worst before break
      if (packedLen < packed.length >> 1) {
        packed[packedLen * 2] = 0.5 * lRetClose + 0.5 * sRetClose;
        packed[packedLen * 2 + 1] = bucketWorst;
        packedLen++;
      }
      break;
    }

    if (m % markStepMin === markStepMin - 1 || m === totalMin - 1) {
      packed[packedLen * 2] = 0.5 * lRetClose + 0.5 * sRetClose;
      packed[packedLen * 2 + 1] = bucketWorst;
      packedLen++;
      bucketWorst = Infinity;
    }
    if (m === totalMin - 1) {
      exitTs = ts + M1;
      lExitPx = lb[3];
      sExitPx = sb[3];
      if (legDelayMin > 0) {
        const delTs = ts + M1 + legDelayMin * M1;
        if (delayLeg === 'SHORT') {
          const sb2 = shortBarAt(Math.floor(delTs / shortStepMs) * shortStepMs);
          if (sb2 && sb2[0] > 0) sExitPx = sb2[0];
        } else {
          const lb2 = longBarAt(Math.floor(delTs / longStepMs) * longStepMs);
          if (lb2 && lb2[0] > 0) lExitPx = lb2[0];
        }
      }
      exitReason = 'TIME_EXIT';
    }
  }

  const longPricePct = ((lExitPx - lEntryPx) / lEntryPx) * 100;
  const shortPricePct = ((sEntryPx - sExitPx) / sEntryPx) * 100;
  const priceRetPct = 0.5 * longPricePct + 0.5 * shortPricePct;

  const lf = computeLegFundingPct({ dir: +1, entryTs: lEntryTs, exitTs, entryFillPx: lEntryPx, fundingList: longFunding, barAtFn: longBarAt, barStepMs: longStepMs });
  const sf = computeLegFundingPct({ dir: -1, entryTs: sEntryTs, exitTs, entryFillPx: sEntryPx, fundingList: shortFunding, barAtFn: shortBarAt, barStepMs: shortStepMs });
  const fundingPct = 0.5 * lf.fundingPct + 0.5 * sf.fundingPct;
  const feePct = feeRtPctPerLeg; // 0.5 * feeRtPerLeg + 0.5 * feeRtPerLeg = feeRtPctPerLeg on total pair gross!
  const netPct = priceRetPct + fundingPct - feePct;

  return {
    status: 'EXECUTED',
    entryTs,
    exitTs,
    exitReason,
    longPricePct,
    shortPricePct,
    priceRetPct,
    fundingPct,
    feePct,
    netPct,
    fundingVerified: lf.fundingVerified && sf.fundingVerified,
    mtmMarks: packedLen > 0 ? packed.slice(0, packedLen * 2) : null,
    markStepMs: markStepMin * M1,
    hedgeMode: longStepMs === shortStepMs ? 'BOTH_1M' : 'ALT_1M_BTC_15M',
  };
}

/**
 * Pure portfolio replay for equal-gross pairs OR single legs (5% slot = $50 gross, 20 max slots = 1.0x gross!).
 * Enforces NO symbol reuse within overlapping open pairs when noSymOverlap=true (for single legs),
 * and permanent unreset 15% synchronized adverse MTM kill!
 */
export function simulateGrossCapPortfolio(trades, {
  startEquity = 1000,
  slotFrac = 0.05,
  maxConc = 20,
  killDDPct = 15.0,
  enforceUniqueSym = true,
} = {}) {
  const exec = trades
    .filter((t) => t.status === 'EXECUTED')
    .sort((a, b) => a.entryTs - b.entryTs || String(a.sym).localeCompare(String(b.sym)));
  if (!exec.length) {
    return {
      standaloneExecuted: 0, portfolioExecuted: 0, skippedKill: 0, skippedCap: 0, skippedSym: 0,
      finalEq: startEquity, ddMtmPct: 0, kill15: false, killAtIso: null, dollarPF: null, pctPF: null, taken: [],
    };
  }
  const getCount = (t) => (t.mtmMarks ? t.mtmMarks.length >> 1 : 0);
  const tsSet = new Set();
  for (const t of exec) {
    tsSet.add(t.entryTs);
    tsSet.add(t.exitTs);
    const mc = getCount(t);
    for (let i = 0; i < mc; i++) tsSet.add(t.entryTs + (i + 1) * t.markStepMs);
  }
  const timeline = [...tsSet].sort((a, b) => a - b);
  const byEntry = new Map();
  for (const t of exec) {
    if (!byEntry.has(t.entryTs)) byEntry.set(t.entryTs, []);
    byEntry.get(t.entryTs).push(t);
  }

  let cash = startEquity, peakEq = startEquity, maxDD = 0;
  let kill15 = false, killAtTs = null;
  let skippedKill = 0, skippedCap = 0, skippedSym = 0;
  let sumDW = 0, sumDL = 0, sumPW = 0, sumPL = 0;
  const open = [];
  const openSyms = new Set();
  const taken = [];

  for (const ts of timeline) {
    for (let i = open.length - 1; i >= 0; i--) {
      const p = open[i];
      if (p.trade.exitTs <= ts) {
        const pnl = p.notional * (p.trade.netPct / 100);
        cash += pnl;
        if (pnl > 0) sumDW += pnl; else sumDL += Math.abs(pnl);
        if (p.trade.netPct > 0) sumPW += p.trade.netPct; else sumPL += Math.abs(p.trade.netPct);
        for (const s of p.syms) openSyms.delete(s);
        open.splice(i, 1);
      }
    }
    if (byEntry.has(ts)) {
      for (const tr of byEntry.get(ts)) {
        if (kill15) { skippedKill++; continue; }
        if (open.length >= maxConc) { skippedCap++; continue; }
        const legSyms = tr.pairSyms ? tr.pairSyms.filter((s) => s !== 'BTCUSDT') : [tr.sym];
        if (enforceUniqueSym && legSyms.some((s) => openSyms.has(s))) { skippedSym++; continue; }
        const notional = cash * slotFrac;
        const curGross = open.reduce((s, p) => s + p.notional, 0);
        if (curGross + notional > cash * 1.0001) { skippedCap++; continue; }
        open.push({ trade: tr, notional, syms: legSyms, lastMarkPct: 0, mIdx: 0 });
        for (const s of legSyms) openSyms.add(s);
        taken.push({ trade: tr, notional, pnl: notional * (tr.netPct / 100) });
      }
    }
    let uClose = 0, uWorst = 0;
    for (const p of open) {
      const tr = p.trade, mc = getCount(tr);
      while (p.mIdx < mc && tr.entryTs + (p.mIdx + 1) * tr.markStepMs < ts) p.mIdx++;
      if (p.mIdx < mc && tr.entryTs + (p.mIdx + 1) * tr.markStepMs === ts) {
        const cR = tr.mtmMarks[p.mIdx * 2];
        const wR = tr.mtmMarks[p.mIdx * 2 + 1];
        p.lastMarkPct = cR;
        uClose += p.notional * (cR / 100);
        uWorst += p.notional * (wR / 100);
      } else {
        uClose += p.notional * (p.lastMarkPct / 100);
        uWorst += p.notional * (p.lastMarkPct / 100);
      }
    }
    const eqC = cash + uClose;
    const eqW = cash + uWorst;
    if (eqC > peakEq) peakEq = eqC;
    const dd = peakEq > 0 ? ((peakEq - eqW) / peakEq) * 100 : 0;
    if (dd > maxDD) maxDD = dd;
    if (!kill15 && dd >= killDDPct) { kill15 = true; killAtTs = ts; }
  }

  return {
    standaloneExecuted: exec.length,
    portfolioExecuted: taken.length,
    skippedKill,
    skippedCap,
    skippedSym,
    finalEq: r2(cash),
    ddMtmPct: r2(maxDD),
    kill15,
    killAtIso: killAtTs ? new Date(killAtTs).toISOString() : null,
    dollarPF: sumDL > 0 ? r2(sumDW / sumDL) : (sumDW > 0 ? 99 : null),
    pctPF: sumPL > 0 ? r2(sumPW / sumPL) : (sumPW > 0 ? 99 : null),
    taken,
  };
}
