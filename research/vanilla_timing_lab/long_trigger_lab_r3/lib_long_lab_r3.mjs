/**
 * lib_long_lab_r3.mjs — Pure, strictly causal execution, funding verification,
 * portfolio (1x gross, synchronized 15m adverse-low 15% kill), walk-forward ML,
 * calibration, matching, and statistical primitives for Strong Long Trigger Lab R3.
 *
 * ZERO side effects, ZERO network calls, ZERO writes.
 */
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

export const CUTOFF_MS = Date.UTC(2026, 11, 29, 12, 28, 0); // 2026-12-29T12:28:00Z exclusive (08:28 AST)
export const M1 = 60_000;
export const M15 = 15 * M1;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

export const TRIAL_COUNTS = {
  round3Prior: 247,
  longR1: 81,
  squeezeR1: 90,
  longR2: 38,
  shortR1ToR4: 98,
  longR3New: 26,
  cumulativeLong: 482,
  cumulativeGlobal: 580,
};

export const SPLIT_TRAIN_END = Date.UTC(2026, 2, 30, 0, 0, 0);
export const SPLIT_DEV_START = Date.UTC(2026, 3, 1, 0, 0, 0);
export const SPLIT_DEV_END = Date.UTC(2026, 6, 30, 0, 0, 0);
export const SPLIT_HOLD_START = Date.UTC(2026, 7, 1, 0, 0, 0);
export const SPLIT_HOLD_END = Date.UTC(2026, 11, 26, 5, 0, 0);

export function classifySplitR3(ts, labelPurgeMs = 0) {
  if (ts < SPLIT_TRAIN_END && ts + labelPurgeMs <= SPLIT_TRAIN_END) return 'TRAIN';
  if (ts >= SPLIT_DEV_START && ts < SPLIT_DEV_END && ts + labelPurgeMs <= SPLIT_DEV_END) return 'DEV';
  if (ts >= SPLIT_HOLD_START && ts < SPLIT_HOLD_END) return 'HOLDOUT_INT';
  return 'PURGE';
}

export const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(2)));
export const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(3)));
export const r4 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(4)));
export const pct = (num, den) => (den > 0 ? Number(((num / den) * 100).toFixed(2)) : null);
export const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
export const std = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
export const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const ymOf = (ts) => new Date(ts).toISOString().slice(0, 7);

/** Non-equity universe filter: BTC separate, PAXG/stables/equities/HKD suffix/ambiguous CVXUSDT excluded. */
const AMBIGUOUS_EQUITY_COLLISIONS = new Set(['CVXUSDT', 'PAXGUSDT', 'BTCDOMUSDT', 'DEFIUSDT', 'USDCUSDT', 'USTCUSDT']);
export function isExcludedLongSym(sym) {
  if (!sym) return true;
  if (sym === 'BTCUSDT') return true;
  if (AMBIGUOUS_EQUITY_COLLISIONS.has(sym)) return true;
  if (/HKD(USDT)?$/i.test(sym) || /STOCK(USDT)?$/i.test(sym)) return true;
  return isExcludedResMomSymbol(sym);
}

/** Deterministic PRNG (LCG) */
export function makeRng(seed = 20261229) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Causal 18M metrics key: hour key `h:00` stores `:55` snapshot of hour `h`, so h:55 <= execTs iff h <= floor((execTs - 55m)/1h). */
export function causal18mHourKey(execTs) {
  return Math.floor((execTs - 55 * M1) / HOUR) * HOUR;
}

/** Merge multiple Binance funding arrays (supports [ts, rate] or {time, rate}).
 *  Rounds timestamps to nearest minute to dedupe Binance API ms jitter (e.g. +3..+16ms vs :000).
 *  Flags rate conflicts > 1e-8. */
export function mergeFundingVaults(arrays) {
  const mp = new Map();
  let conflicts = 0;
  let jitterDeduped = 0;
  const rawSeen = new Set();
  for (const arr of arrays) {
    if (!Array.isArray(arr)) continue;
    for (const e of arr) {
      const rawT = Array.isArray(e) ? Number(e[0]) : Number(e?.time);
      const r = Array.isArray(e) ? Number(e[1]) : Number(e?.rate);
      if (!(rawT > 0) || !Number.isFinite(r) || rawT >= CUTOFF_MS) continue;
      const t = Math.round(rawT / M1) * M1;
      if (mp.has(t)) {
        if (!rawSeen.has(rawT)) jitterDeduped++;
        if (Math.abs(mp.get(t) - r) > 1e-8) conflicts++;
      } else {
        mp.set(t, r);
      }
      rawSeen.add(rawT);
    }
  }
  const list = [...mp.entries()].sort((a, b) => a[0] - b[0]);
  return { list, conflicts, jitterDeduped };
}

/** Binary search first index with list[i][0] > ts. */
function upperBoundTs(list, ts) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid][0] <= ts) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** Latest known funding rate strictly <= ts (returns bps or null if stale > maxAgeMs). */
export function lastFundingBpsAsOf(list, ts, maxAgeMs = 10 * HOUR) {
  if (!list.length) return null;
  const idx = upperBoundTs(list, ts) - 1;
  if (idx < 0) return null;
  if (ts - list[idx][0] > maxAgeMs) return null;
  return list[idx][1] * 10_000;
}

/**
 * Strictly verify continuous funding coverage across (execTs, exitTs] and return exact LONG funding pct.
 * LONG pays +rate, receives -rate -> fundPct = -sum(rate) * 100.
 */
export function verifyAndSumFundingLong(list, execTs, exitTs, maxGapMs = 10 * HOUR) {
  if (!list || !list.length) return { verified: false, reason: 'NO_FUNDING_ARRAY', fundPct: 0 };
  const firstIdx = upperBoundTs(list, execTs);
  // Ensure funding existed within maxGapMs BEFORE execTs (or first settlement <= execTs + maxGapMs)
  const prevIdx = firstIdx - 1;
  const prevTs = prevIdx >= 0 ? list[prevIdx][0] : -Infinity;
  const nextTs = firstIdx < list.length ? list[firstIdx][0] : Infinity;
  if (prevIdx < 0 && nextTs - execTs > maxGapMs) {
    return { verified: false, reason: 'FUNDING_STARTED_LATE', fundPct: 0 };
  }
  if (prevIdx >= 0 && execTs - prevTs > maxGapMs && nextTs - execTs > maxGapMs) {
    return { verified: false, reason: 'FUNDING_GAP_AT_ENTRY', fundPct: 0 };
  }
  let sumRate = 0;
  let lastT = prevIdx >= 0 ? prevTs : execTs;
  let i = firstIdx;
  let nSettle = 0;
  while (i < list.length && list[i][0] <= exitTs) {
    const t = list[i][0];
    if (t - lastT > maxGapMs) return { verified: false, reason: 'FUNDING_INTERNAL_GAP', fundPct: 0 };
    sumRate += list[i][1];
    lastT = t;
    nSettle++;
    i++;
  }
  // Ensure funding didn't truncate well before exitTs (either last settlement within maxGapMs of exitTs, OR next settlement after exitTs within maxGapMs of lastT)
  if (exitTs - lastT > maxGapMs) {
    const afterTs = i < list.length ? list[i][0] : Infinity;
    if (!(afterTs - lastT <= maxGapMs)) {
      return { verified: false, reason: 'FUNDING_ENDED_EARLY', fundPct: 0 };
    }
  }
  return { verified: true, reason: null, fundPct: -sumRate * 100, nSettle };
}

/** Causal OLS beta vs BTC over trailing window of paired 1h returns (min 48 pairs). */
export function computeRollingBeta(altArr, btcArr) {
  const n = altArr.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0, cnt = 0;
  for (let i = 0; i < n; i++) {
    const x = btcArr[i], y = altArr[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    sx += x; sy += y; sxx += x * x; sxy += x * y; cnt++;
  }
  if (cnt < 48) return null;
  const mx = sx / cnt, my = sy / cnt;
  const cov = sxy / cnt - mx * my;
  const varX = sxx / cnt - mx * mx;
  if (!(varX > 1e-10)) return null;
  const beta = cov / varX;
  return Math.max(-2, Math.min(5, beta));
}

export function liqTierR3(qv24) {
  if (qv24 >= 150e6) return 'MEGA';
  if (qv24 >= 50e6) return 'HIGH';
  if (qv24 >= 15e6) return 'MID';
  return 'LOW';
}
export function btcRegR3(btcRet4hPct) {
  if (btcRet4hPct == null || !Number.isFinite(btcRet4hPct)) return 'U';
  return btcRet4hPct >= 0 ? 'P' : 'N';
}

/**
 * First-hit upside/downside barrier label on contiguous 1m OHLC (SL checked FIRST on ties).
 * Default: +12% TP strictly before -6% SL within 24h (1440m).
 */
export function computeFirstHitBarrier(execTs, m1Get, fundingList, { tpFrac = 0.12, slFrac = 0.06, holdMin = 1440 } = {}) {
  const eBar = m1Get(execTs);
  if (!eBar || !(eBar[0] > 0)) return { status: 'CENSORED_NO_ENTRY_1M' };
  const entryPx = eBar[0];
  const stopPx = entryPx * (1 - slFrac);
  const tpPx = entryPx * (1 + tpFrac);
  let outcome = 'TIME', exitTs = execTs + holdMin * M1, hitMin = holdMin;
  for (let m = 0; m < holdMin; m++) {
    const mts = execTs + m * M1;
    if (mts >= CUTOFF_MS) return { status: 'CENSORED_CUTOFF' };
    const b = m1Get(mts);
    if (!b || !(b[0] > 0 && b[3] > 0)) return { status: 'CENSORED_GAP_1M' };
    const [, h, l] = b;
    if (l <= stopPx) { outcome = 'SL'; exitTs = mts + M1; hitMin = m + 1; break; }
    if (h >= tpPx) { outcome = 'TP'; exitTs = mts + M1; hitMin = m + 1; break; }
  }
  const fchk = verifyAndSumFundingLong(fundingList, execTs, exitTs);
  if (!fchk.verified) return { status: 'BLOCKED_UNVERIFIED_FUNDING', blockReason: fchk.reason };
  return { status: 'OK', y: outcome === 'TP' ? 1 : 0, outcome, hitMin, exitTs };
}

/**
 * Exact contiguous 1m LONG simulator with separate price, SL slippage, fee, funding, and 15m adverse-low MTM marks.
 */
export function simulateLongContiguous1m(execTs, m1Get, fundingList, opts = {}) {
  const {
    maxHoldMin = 2880,
    slFrac = 0.15,
    tpFrac = null,
    rtFeePct = 0.40,
    slOvershootFrac = 0.02,
    buildMarks = true,
  } = opts;
  const eBar = m1Get(execTs);
  if (!eBar || !(eBar[0] > 0)) return { status: 'CENSORED_NO_ENTRY_1M' };
  const entryPx = eBar[0];
  const stopPx = entryPx * (1 - slFrac);
  const tpPx = tpFrac != null ? entryPx * (1 + tpFrac) : null;

  let exitReason = 'TIME';
  let rawExitPx = entryPx;
  let slRefPx = null;
  let exitTs = execTs + maxHoldMin * M1;
  let holdMin = maxHoldMin;

  // Track 15m adverse lows for synchronized MTM kill
  const markGrid = buildMarks ? [] : null; // packed [ts, low, close, cumFundPct]
  let winLow = Infinity;
  let fPtr = upperBoundTs(fundingList, execTs);
  let cumFundRate = 0;

  for (let m = 0; m < maxHoldMin; m++) {
    const mts = execTs + m * M1;
    if (mts >= CUTOFF_MS) return { status: 'CENSORED_CUTOFF' };
    const b = m1Get(mts);
    if (!b || !(b[0] > 0 && b[3] > 0)) return { status: 'CENSORED_GAP_1M' };
    const [o, h, l, c] = b;

    // 1. Check gap open adverse stop FIRST
    if (o <= stopPx) {
      slRefPx = o;
      rawExitPx = o * (1 - slOvershootFrac);
      exitReason = 'SL_GAP';
      exitTs = mts;
      holdMin = m;
      break;
    }
    // 2. Check intrabar SL strictly BEFORE TP
    if (l <= stopPx) {
      slRefPx = stopPx;
      rawExitPx = stopPx * (1 - slOvershootFrac);
      exitReason = 'SL';
      exitTs = mts + M1;
      holdMin = m + 1;
      if (l < winLow) winLow = l;
      break;
    }
    // 3. Check TP (conservative limit fill at tpPx even on gap up)
    if (tpPx != null && o >= tpPx) {
      rawExitPx = tpPx;
      exitReason = 'TP_GAP';
      exitTs = mts;
      holdMin = m;
      break;
    }
    if (tpPx != null && h >= tpPx) {
      rawExitPx = tpPx;
      exitReason = 'TP';
      exitTs = mts + M1;
      holdMin = m + 1;
      break;
    }
    if (l < winLow) winLow = l;
    const endTs = mts + M1;
    while (fPtr < fundingList.length && fundingList[fPtr][0] <= endTs) {
      cumFundRate += fundingList[fPtr][1];
      fPtr++;
    }
    if (buildMarks && (endTs % M15 === 0 || m === maxHoldMin - 1)) {
      markGrid.push(endTs, winLow, c, -cumFundRate * 100);
      winLow = Infinity;
    }
    if (m === maxHoldMin - 1) {
      rawExitPx = c;
      exitReason = 'TIME';
      exitTs = endTs;
      holdMin = maxHoldMin;
    }
  }

  const fchk = verifyAndSumFundingLong(fundingList, execTs, exitTs);
  if (!fchk.verified) return { status: 'BLOCKED_UNVERIFIED_FUNDING', blockReason: fchk.reason };

  const priceRetPct = ((rawExitPx - entryPx) / entryPx) * 100;
  const slSlipPct = slRefPx != null ? ((rawExitPx - slRefPx) / entryPx) * 100 : 0;
  const priceNoSlipPct = priceRetPct - slSlipPct;
  const fundingPct = fchk.fundPct;
  const dirNetPct = priceRetPct - rtFeePct;
  const netPct = dirNetPct + fundingPct;

  return {
    status: 'EXECUTED',
    entryTs: execTs,
    exitTs,
    holdMin,
    exitReason,
    entryPx,
    exitPx: rawExitPx,
    priceNoSlipPct,
    slSlipPct,
    priceRetPct,
    feePct: -rtFeePct,
    fundingPct,
    dirNetPct,
    netPct,
    nSettle: fchk.nSettle,
    mtmMarks: markGrid,
  };
}

/**
 * Fixed-size 1x gross portfolio simulator ($1,000 start, $50/slot, max 20 conc, no averaging down).
 * Synchronized 15m adverse-low MTM permanent 15% kill (vs $850 initial and trailing close-MTM peak).
 */
export function simulateLongPortfolio1x(trades, opts = {}) {
  const {
    startEquity = 1000,
    slotFrac = 0.05,
    maxConc = 20,
    killDDPct = 15.0,
    useKill = true,
  } = opts;
  const slotNotional = startEquity * slotFrac;
  const exec = trades.filter((t) => t && t.status === 'EXECUTED')
    .sort((a, b) => (a.entryTs - b.entryTs) || ((b.qv24 || 0) - (a.qv24 || 0)) || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0));

  let realizedEq = startEquity;
  let peakCloseMtm = startEquity;
  let maxMtmDdPct = 0;
  let maxRealDdPct = 0;
  let peakReal = startEquity;
  let killed = false;
  let killedAtTs = null;
  let killedReason = null;

  let cumPriceNoSlipUsd = 0, cumSlSlipUsd = 0, cumFundUsd = 0, cumFeeUsd = 0;
  let skippedConc = 0, skippedSym = 0, skippedGross = 0, skippedKilled = 0;
  const taken = [];
  const open = []; // { tr, notional, qty, mIdx }
  const dayPnl = new Map();

  const closePos = (p) => {
    const tr = p.tr;
    const pnsUsd = (p.notional * tr.priceNoSlipPct) / 100;
    const slsUsd = (p.notional * tr.slSlipPct) / 100;
    const fndUsd = (p.notional * tr.fundingPct) / 100;
    const feeUsd = (p.notional * tr.feePct) / 100; // negative
    const totUsd = pnsUsd + slsUsd + fndUsd + feeUsd;
    realizedEq += totUsd;
    cumPriceNoSlipUsd += pnsUsd;
    cumSlSlipUsd += slsUsd;
    cumFundUsd += fndUsd;
    cumFeeUsd += feeUsd;
    if (realizedEq > peakReal) peakReal = realizedEq;
    const rdd = peakReal > 0 ? ((peakReal - realizedEq) / peakReal) * 100 : 0;
    if (rdd > maxRealDdPct) maxRealDdPct = rdd;
    const dayKey = new Date(tr.exitTs).toISOString().slice(0, 10);
    dayPnl.set(dayKey, (dayPnl.get(dayKey) || 0) + totUsd);
  };

  const evalMtmAt = (ts) => {
    // Advance mark pointers and compute adverse-low and close MTM including accrued funding and entry fee (half of RT fee)
    let advFloat = 0, clsFloat = 0;
    for (const p of open) {
      const mk = p.tr.mtmMarks;
      let curLow = p.tr.entryPx, curCls = p.tr.entryPx, curFundPct = 0;
      if (mk && mk.length >= 4) {
        while (p.mIdx + 4 < mk.length && mk[p.mIdx + 4] <= ts) p.mIdx += 4;
        if (mk[p.mIdx] <= ts) {
          curLow = mk[p.mIdx + 1];
          curCls = mk[p.mIdx + 2];
          curFundPct = mk[p.mIdx + 3];
        }
      }
      const entryFeeUsd = (p.notional * (-p.tr.feePct * 0.5)) / 100;
      advFloat += p.qty * (curLow - p.tr.entryPx) + (p.notional * curFundPct) / 100 - entryFeeUsd;
      clsFloat += p.qty * (curCls - p.tr.entryPx) + (p.notional * curFundPct) / 100 - entryFeeUsd;
    }
    const advEq = realizedEq + advFloat;
    const clsEq = realizedEq + clsFloat;
    if (clsEq > peakCloseMtm) peakCloseMtm = clsEq;
    const ddPeak = peakCloseMtm > 0 ? ((peakCloseMtm - advEq) / peakCloseMtm) * 100 : 0;
    if (ddPeak > maxMtmDdPct) maxMtmDdPct = ddPeak;
    if (useKill && !killed) {
      const initFloor = startEquity * (1 - killDDPct / 100);
      if (advEq <= initFloor) { killed = true; killedAtTs = ts; killedReason = 'MTM_INIT_15'; }
      else if (ddPeak >= killDDPct) { killed = true; killedAtTs = ts; killedReason = 'MTM_PEAK_15'; }
    }
  };

  // Sweep synchronized 15m event timestamps + entry timestamps
  let curMarkTs = exec.length ? Math.ceil(exec[0].entryTs / M15) * M15 : 0;
  for (let i = 0; i < exec.length; i++) {
    const tr = exec[i];
    // Process all 15m MTM ticks and closures strictly <= tr.entryTs
    while (open.length && curMarkTs <= tr.entryTs) {
      // Close positions exited strictly <= curMarkTs
      open.sort((a, b) => a.tr.exitTs - b.tr.exitTs);
      while (open.length && open[0].tr.exitTs <= curMarkTs) closePos(open.shift());
      if (open.length) evalMtmAt(curMarkTs);
      curMarkTs += M15;
    }
    // Close any remaining positions exited <= tr.entryTs
    open.sort((a, b) => a.tr.exitTs - b.tr.exitTs);
    while (open.length && open[0].tr.exitTs <= tr.entryTs) closePos(open.shift());
    if (curMarkTs < tr.entryTs) curMarkTs = Math.ceil(tr.entryTs / M15) * M15;

    if (open.length) evalMtmAt(tr.entryTs);
    if (killed) { skippedKilled++; continue; }
    if (open.some((p) => p.tr.sym === tr.sym)) { skippedSym++; continue; }
    if (open.length >= maxConc) { skippedConc++; continue; }
    const grossOpen = open.reduce((s, p) => s + p.notional, 0);
    if (grossOpen + slotNotional > startEquity + 1e-6) { skippedGross++; continue; }

    open.push({ tr, notional: slotNotional, qty: slotNotional / tr.entryPx, mIdx: 0 });
    taken.push({ trade: tr, pnlUsd: (slotNotional * tr.netPct) / 100 });
  }
  // Flush remaining open positions at final 15m steps
  while (open.length) {
    open.sort((a, b) => a.tr.exitTs - b.tr.exitTs);
    const nextExit = open[0].tr.exitTs;
    while (curMarkTs < nextExit) {
      evalMtmAt(curMarkTs);
      curMarkTs += M15;
    }
    while (open.length && open[0].tr.exitTs <= nextExit) closePos(open.shift());
    if (open.length) evalMtmAt(nextExit);
  }

  let grossWin = 0, grossLoss = 0, wins = 0;
  for (const t of taken) {
    if (t.pnlUsd > 0) { grossWin += t.pnlUsd; wins++; }
    else grossLoss += Math.abs(t.pnlUsd);
  }
  const recon = startEquity + cumPriceNoSlipUsd + cumSlSlipUsd + cumFundUsd + cumFeeUsd;
  const accountingErrUsd = Math.abs(realizedEq - recon);
  const dirEq = startEquity + cumPriceNoSlipUsd + cumSlSlipUsd + cumFeeUsd;

  return {
    n: taken.length,
    uniqueCoins: new Set(taken.map((t) => t.trade.sym)).size,
    wrPct: pct(wins, taken.length),
    pf: grossLoss > 0 ? r2(grossWin / grossLoss) : (grossWin > 0 ? 99 : null),
    finalEq: r2(realizedEq),
    dirEq: r2(dirEq),
    cumPriceNoSlipUsd: r2(cumPriceNoSlipUsd),
    cumSlSlipUsd: r2(cumSlSlipUsd),
    cumFundUsd: r2(cumFundUsd),
    cumFeeUsd: r2(cumFeeUsd),
    maxRealDdPct: r2(maxRealDdPct),
    maxMtmDdPct: r2(maxMtmDdPct),
    killed,
    killedReason,
    killedAtIso: killedAtTs != null ? new Date(killedAtTs).toISOString() : null,
    skippedConc,
    skippedSym,
    skippedGross,
    skippedKilled,
    accountingErrUsd,
    taken,
    dayPnl,
  };
}

export function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

/** Inverse standard normal approximation (Acklam) for Bonferroni z_adj. */
export function bonferroniZ(nTrials, alpha = 0.05) {
  const p = 1 - alpha / (2 * Math.max(1, nTrials));
  // Binary search using normCdf (exact to 1e-6!)
  let lo = 0, hi = 8;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (normCdf(mid) < p) lo = mid; else hi = mid;
  }
  return r2((lo + hi) / 2);
}

/** UTC day-blocked mean CI95 + Bonferroni multi-trial adjusted CI for both Long (482) and Global (580). */
export function dayBlockCiAndAdj(execTrades, valFn = (t) => t.netPct, nLong = TRIAL_COUNTS.cumulativeLong, nGlobal = TRIAL_COUNTS.cumulativeGlobal) {
  const buckets = new Map();
  let sum = 0, cnt = 0;
  for (const t of execTrades) {
    const v = valFn(t);
    if (!Number.isFinite(v)) continue;
    sum += v; cnt++;
    const dk = new Date(t.entryTs).toISOString().slice(0, 10);
    const a = buckets.get(dk);
    if (a) a.push(v); else buckets.set(dk, [v]);
  }
  const cMeans = [...buckets.values()].map((a) => mean(a));
  if (cMeans.length < 2) {
    return { n: cnt, nDays: cMeans.length, mean: cnt ? r3(sum / cnt) : null, se: null, tStat: null, ci95: [null, null], adjCiLong: [null, null], adjCiGlobal: [null, null] };
  }
  const m = mean(cMeans);
  const se = std(cMeans) / Math.sqrt(cMeans.length);
  const zL = bonferroniZ(nLong);
  const zG = bonferroniZ(nGlobal);
  return {
    n: cnt,
    nDays: cMeans.length,
    tradeMean: r3(sum / cnt),
    dayMean: r3(m),
    se: r3(se),
    tStat: se > 0 ? r2(m / se) : 0,
    pTwo: se > 0 ? r4(2 * (1 - normCdf(Math.abs(m / se)))) : 1,
    ci95: [r3(m - 1.96 * se), r3(m + 1.96 * se)],
    adjCiLong: [r3(m - zL * se), r3(m + zL * se)],
    adjCiGlobal: [r3(m - zG * se), r3(m + zG * se)],
    zLong: zL,
    zGlobal: zG,
  };
}

/** Remove top 5% trades by metric (default netPct). */
export function removeTop5PctMean(execTrades, valFn = (t) => t.netPct) {
  const vals = execTrades.map(valFn).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (vals.length < 20) return null;
  const keep = Math.floor(vals.length * 0.95);
  return r3(mean(vals.slice(0, keep)));
}

/** Train-only feature selection (topK by |Pearson corr(z, y)|) + train-only z-scaling + L2 logistic regression. */
export function fitL2LogRegFold(trainRows, featNames, { topK = 6, lambda = 10.0, lr = 0.1, iters = 250 } = {}) {
  const n = trainRows.length;
  const d = featNames.length;
  const means = new Array(d).fill(0);
  const stds = new Array(d).fill(1);
  for (let j = 0; j < d; j++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += trainRows[i].x[j];
    means[j] = s / n;
    let v = 0;
    for (let i = 0; i < n; i++) v += (trainRows[i].x[j] - means[j]) ** 2;
    stds[j] = Math.sqrt(v / Math.max(1, n - 1));
  }
  const yMean = mean(trainRows.map((r) => r.y));
  const yVar = trainRows.reduce((s, r) => s + (r.y - yMean) ** 2, 0);
  const corrs = [];
  for (let j = 0; j < d; j++) {
    if (!(stds[j] > 1e-10) || !(yVar > 1e-10)) { corrs.push({ j, ac: 0, c: 0 }); continue; }
    let num = 0, xVar = 0;
    for (let i = 0; i < n; i++) {
      const zx = Math.max(-4, Math.min(4, (trainRows[i].x[j] - means[j]) / stds[j]));
      num += zx * (trainRows[i].y - yMean);
      xVar += zx * zx;
    }
    const c = xVar > 1e-10 ? num / Math.sqrt(xVar * yVar) : 0;
    corrs.push({ j, ac: Math.abs(c), c });
  }
  const selected = corrs.sort((a, b) => (b.ac - a.ac) || (a.j - b.j)).slice(0, Math.min(topK, d));
  const selIdx = selected.map((s) => s.j);
  const selNames = selIdx.map((j) => featNames[j]);
  const selMeans = selIdx.map((j) => means[j]);
  const selStds = selIdx.map((j) => stds[j] > 1e-10 ? stds[j] : 1);

  const scaleRow = (x) => selIdx.map((j, k) => Math.max(-4, Math.min(4, (x[j] - selMeans[k]) / selStds[k])));
  const X = trainRows.map((r) => scaleRow(r.x));
  const Y = trainRows.map((r) => r.y);
  const m = selIdx.length;
  const w = new Array(m).fill(0);
  let b = 0;
  for (let it = 0; it < iters; it++) {
    const gw = new Array(m).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      let z = b;
      const xi = X[i];
      for (let k = 0; k < m; k++) z += w[k] * xi[k];
      z = Math.max(-30, Math.min(30, z));
      const p = 1 / (1 + Math.exp(-z));
      const diff = p - Y[i];
      gb += diff;
      for (let k = 0; k < m; k++) gw[k] += diff * xi[k];
    }
    b -= lr * (gb / n);
    for (let k = 0; k < m; k++) w[k] -= lr * ((gw[k] + lambda * w[k]) / n);
  }
  const model = { selIdx, selNames, selMeans, selStds, w, b, trainCorrs: Object.fromEntries(selected.map((s) => [featNames[s.j], r4(s.c)])) };
  const trProbs = trainRows.map((r) => predictL2LogRegFold(model, r.x)).sort((a, c) => a - c);
  model.trainTop10Cut = trProbs[Math.floor((trProbs.length - 1) * 0.90)];
  return model;
}

export function predictL2LogRegFold(model, x) {
  let z = model.b;
  for (let k = 0; k < model.selIdx.length; k++) {
    const j = model.selIdx[k];
    const zx = Math.max(-4, Math.min(4, (x[j] - model.selMeans[k]) / model.selStds[k]));
    z += model.w[k] * zx;
  }
  z = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-z));
}

export function calibrationStats(probs, ys) {
  const n = probs.length;
  if (!n) return { n: 0, baseRate: null, auc: null, brier: null, logLoss: null, bins: [] };
  let brier = 0, ll = 0, pos = 0;
  for (let i = 0; i < n; i++) {
    const p = Math.min(1 - 1e-6, Math.max(1e-6, probs[i]));
    const y = ys[i];
    pos += y;
    brier += (p - y) ** 2;
    ll += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
  }
  const neg = n - pos;
  let auc = null;
  if (pos > 0 && neg > 0) {
    const paired = probs.map((p, i) => [p, ys[i]]).sort((a, b) => a[0] - b[0]);
    let rankSumPos = 0, i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && paired[j + 1][0] === paired[i][0]) j++;
      const avgRank = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) if (paired[k][1] === 1) rankSumPos += avgRank;
      i = j + 1;
    }
    auc = r4((rankSumPos - (pos * (pos + 1)) / 2) / (pos * neg));
  }
  const edges = [0, 0.25, 0.35, 0.40, 0.50, 1.01];
  const bins = [];
  for (let e = 0; e < edges.length - 1; e++) {
    const lo = edges[e], hi = edges[e + 1];
    const sub = [];
    for (let i = 0; i < n; i++) if (probs[i] >= lo && probs[i] < hi) sub.push([probs[i], ys[i]]);
    bins.push({
      range: `[${lo.toFixed(2)},${hi > 1 ? '1.00' : hi.toFixed(2)})`,
      n: sub.length,
      meanP: sub.length ? r3(mean(sub.map((x) => x[0]))) : null,
      obsRate: sub.length ? r3(mean(sub.map((x) => x[1]))) : null,
    });
  }
  return { n, baseRate: r4(pos / n), auc, brier: r4(brier / n), logLoss: r4(ll / n), bins };
}

/** Episode recall, strict/early match & lead time vs Vanilla reference signals. */
export function episodeAndLeadStats(armTrades, episodes, vanillaSigs) {
  const bySym = new Map();
  for (const t of armTrades) {
    const a = bySym.get(t.sym); if (a) a.push(t.entryTs); else bySym.set(t.sym, [t.entryTs]);
  }
  let mStrict = 0, mEarly = 0;
  const lagsStrict = [], lagsEarly = [];
  for (const ep of episodes) {
    const arr = bySym.get(ep.sym); if (!arr) continue;
    let bS = null, bE = null;
    for (const ts of arr) {
      const dt = ts - ep.onsetTs;
      if (dt >= -4 * HOUR && dt <= 12 * HOUR) {
        if (bE == null || dt < bE) bE = dt;
        if (dt >= 0 && (bS == null || dt < bS)) bS = dt;
      }
    }
    if (bS != null) { mStrict++; lagsStrict.push(bS / M1); }
    if (bE != null) { mEarly++; lagsEarly.push(bE / M1); }
  }
  // Lead vs Vanilla (positive = earlier than Vanilla fire on same coin within ±24h)
  const vBySym = new Map();
  for (const v of vanillaSigs || []) {
    const a = vBySym.get(v.sym); if (a) a.push(v.entryTs); else vBySym.set(v.sym, [v.entryTs]);
  }
  const leadsMin = [];
  for (const t of armTrades) {
    const vs = vBySym.get(t.sym); if (!vs) continue;
    let best = null;
    for (const vTs of vs) {
      const diff = vTs - t.entryTs;
      if (Math.abs(diff) <= 24 * HOUR && (best == null || Math.abs(diff) < Math.abs(best))) best = diff;
    }
    if (best != null) leadsMin.push(best / M1);
  }
  return {
    nEpisodes: episodes.length,
    recallStrictPct: pct(mStrict, episodes.length),
    recallEarlyPct: pct(mEarly, episodes.length),
    lagStrictMedMin: lagsStrict.length ? r2(median(lagsStrict)) : null,
    lagEarlyMedMin: lagsEarly.length ? r2(median(lagsEarly)) : null,
    leadVsVanillaN: leadsMin.length,
    leadVsVanillaMedMin: leadsMin.length ? r2(median(leadsMin)) : null,
  };
}

/** Exact (gi, liq, reg) pool matcher (NO silent loosening — logs exact% & same-hour% explicitly) + 200-draw MC null. */
export function matchPoolExactTsLiqReg(armTrades, poolBase, poolStress, seed = 20261229, mcDraws = 200) {
  const byExact = new Map();
  const byHour = new Map();
  poolBase.forEach((t, ix) => {
    const kE = `${t.gi}|${t.liq}|${t.reg}`;
    let a = byExact.get(kE); if (!a) { a = []; byExact.set(kE, a); } a.push(ix);
    const kH = `${Math.floor(t.gi / 4)}|${t.liq}|${t.reg}`;
    let b = byHour.get(kH); if (!b) { b = []; byHour.set(kH, b); } b.push(ix);
  });
  const rng = makeRng(seed);
  const pickedB = [], pickedS = [], mcBuckets = [];
  let exactHits = 0, hourHits = 0, unmatched = 0;
  for (const tr of armTrades) {
    let cs = (byExact.get(`${tr.gi}|${tr.liq}|${tr.reg}`) || []).filter((ix) => poolBase[ix].sym !== tr.sym);
    if (cs.length) exactHits++;
    else {
      cs = (byHour.get(`${Math.floor(tr.gi / 4)}|${tr.liq}|${tr.reg}`) || []).filter((ix) => poolBase[ix].sym !== tr.sym);
      if (cs.length) hourHits++;
      else { unmatched++; continue; }
    }
    const pick = cs[Math.floor(rng() * cs.length)];
    pickedB.push(poolBase[pick]);
    pickedS.push(poolStress[pick]);
    mcBuckets.push(cs);
  }
  const armExec = armTrades.filter((t) => t.status === 'EXECUTED');
  const armDirMean = mean(armExec.map((t) => t.dirNetPct));
  const armNetMean = mean(armExec.map((t) => t.netPct));
  const mcNet = [], mcDir = [];
  const rngMc = makeRng(seed + 7919);
  for (let d = 0; d < mcDraws; d++) {
    let sn = 0, sd = 0, c = 0;
    for (const cs of mcBuckets) {
      const t = poolBase[cs[Math.floor(rngMc() * cs.length)]];
      if (t && t.status === 'EXECUTED') { sn += t.netPct; sd += t.dirNetPct; c++; }
    }
    if (c > 0) { mcNet.push(sn / c); mcDir.push(sd / c); }
  }
  return {
    pickedB, pickedS,
    exactHits, hourHits, unmatched,
    exactPct: pct(exactHits, armTrades.length),
    sameHourPct: pct(exactHits + hourHits, armTrades.length),
    mc: {
      draws: mcNet.length,
      armNetPct: r3(armNetMean),
      mcNetPct: mcNet.length ? r3(mean(mcNet)) : null,
      pNetBeatsMcPct: mcNet.length ? pct(mcNet.filter((m) => armNetMean > m).length, mcNet.length) : null,
      armDirPct: r3(armDirMean),
      mcDirPct: mcDir.length ? r3(mean(mcDir)) : null,
      pDirBeatsMcPct: mcDir.length ? pct(mcDir.filter((m) => armDirMean > m).length, mcDir.length) : null,
    },
  };
}
