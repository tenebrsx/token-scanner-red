/**
 * v2_harness.mjs — Audited Round 2 Research Engine (STRICT ISOLATION under research/vanilla_timing_lab/v2)
 *
 * Fixes ALL 4 independent audit findings from Round 1 (09c):
 *   (1) Causal signal emission & cooldown update strictly at decision time, decoupled from future fills!
 *   (2) Contiguous 1m timestamp verification (NO skipping gaps!), censored/worst-case/best-case bounds,
 *       fixed-quantity settlement-time funding with explicit mark-price provenance flags,
 *       separate fee & slippage components, same-minute stop-first & gap-open fills,
 *       strict separation of 1m exact markouts vs 15m proxy markouts, NO silent defaults for BTC/breadth/OI/funding.
 *   (3) True cash + open-position hourly mark-to-market (MTM) portfolio engine with fixed quantities,
 *       intra-hour wick DDw, close DDc, permanent unreset 15% DD kill test, separate dollarPF & pctPF,
 *       ledger identity reconciliation, verified DSR probability units [0,100%],
 *       time-block & coin-cluster bootstrap, effective sample N_eff, and transparent removal/LOO stress.
 *   (4) Exact UTC-hour prior-bar OI lookup: Math.floor(ts / HOUR) * HOUR - HOUR (strictly closed prior hour).
 */

export const M1 = 60_000;
export const M15 = 15 * M1;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
export const std = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
export const skew = (a) => {
  if (a.length < 3) return 0;
  const m = mean(a), s = std(a);
  return s > 0 ? a.reduce((ac, x) => ac + ((x - m) / s) ** 3, 0) / a.length : 0;
};
export const kurt = (a) => {
  if (a.length < 4) return 3;
  const m = mean(a), s = std(a);
  return s > 0 ? a.reduce((ac, x) => ac + ((x - m) / s) ** 4, 0) / a.length : 3;
};
export const med = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const pctile = (a, p) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))];
};
export const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(2)));
export const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(3)));
export const r4 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(4)));

export function normCdf(x) {
  if (!Number.isFinite(x)) return 0.5;
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return clamp(x >= 0 ? 1 - p : p, 0, 1);
}

/**
 * Deflated Sharpe Ratio (Bailey & López de Prado 2014).
 * Returns BOTH probability in [0, 1] (`prob`) AND percentage in [0, 100] (`pct`).
 */
export function computeDSR(dailyRets, nTrials) {
  const T = dailyRets.length;
  const s = std(dailyRets);
  if (T < 30 || !(s > 0)) return { prob: 0, pct: 0, srDaily: 0, eMaxSrDaily: 0, T, nTrials };
  const srD = mean(dailyRets) / s;
  const sk = skew(dailyRets);
  const ku = kurt(dailyRets);
  const gamma = 0.5772156649015329;
  const N = Math.max(2, nTrials);
  const invNorm = (n) => {
    const ln = Math.log(n);
    const sq = Math.sqrt(2 * ln);
    return Math.max(0, sq - (Math.log(ln) + Math.log(4 * Math.PI)) / (2 * sq));
  };
  // E[max(SR_0)] in daily units
  const eMax = (1 - gamma) * invNorm(N) + gamma * invNorm(N * Math.E);
  const eMaxSrD = eMax / Math.sqrt(T);
  const denom = Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD));
  const z = ((srD - eMaxSrD) * Math.sqrt(T - 1)) / denom;
  const prob = normCdf(z);
  return { prob: r4(prob), pct: r2(prob * 100), srDaily: r4(srD), eMaxSrDaily: r4(eMaxSrD), z: r3(z), T, nTrials: N };
}

/**
 * Deterministic PRNG (LCG) for reproducible bootstraps.
 */
export function makeRng(seed = 20261229) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Audit Fix (4): Strictly closed prior UTC 1h key for any 15m bar open timestamp `ts`.
 * E.g. ts=10:00 (closes 10:15) -> 09:00 (closed 10:00). ts=10:45 (closes 11:00) -> 09:00 (closed 10:00).
 */
export function closedPriorHourTs(barOpenTs15m) {
  return Math.floor(barOpenTs15m / HOUR) * HOUR - HOUR;
}

/**
 * Audit Fix (4): Exact phase-aligned 24h prior bar lookup (rejects mismatched timestamps!).
 */
export function exactLagPx(kl, k, lagBars, stepMs) {
  const j = k - lagBars;
  if (j < 0 || j >= kl.length) return null;
  const expectedTs = kl[k][0] - lagBars * stepMs;
  if (kl[j][0] !== expectedTs) return null;
  const c = kl[j][4];
  return Number.isFinite(c) && c > 0 ? c : null;
}

/**
 * Audit Fix (1): Pure causal signal emitter & cooldown manager.
 * NEVER sees future bars, execution fills, or outcomes!
 */
export function createCausalEmitter() {
  const lastDecisionByKey = new Map(); // `${armId}::${sym}` -> decisionTs
  let seq = 0;
  return {
    tryEmit({ armId, sym, dir = 1, barOpenTs, barCloseTs, cooldownMs, score = null, features = null, missingFlags = [], eligible = true }) {
      if (!eligible) return null;
      const key = `${armId}::${sym}`;
      const prev = lastDecisionByKey.get(key);
      if (prev !== undefined && barCloseTs - prev < cooldownMs) return null;
      // Cooldown updated strictly at decision time, unconditionally!
      lastDecisionByKey.set(key, barCloseTs);
      seq++;
      return {
        signalId: `${armId}:${sym}:${barCloseTs}`,
        seq,
        armId,
        sym,
        dir,
        barOpenTs,
        decisionTs: barCloseTs,
        execTs: barCloseTs, // next executable 1m open starts at barCloseTs
        score,
        features,
        missingFlags: missingFlags.length ? [...missingFlags] : [],
        status: 'ELIGIBLE',
      };
    },
    getCooldown(armId, sym) {
      return lastDecisionByKey.get(`${armId}::${sym}`) ?? null;
    },
  };
}

/**
 * Deduplicate & sort funding list: [{ t, r }].
 */
export function parseFunding(arr) {
  const seen = new Set();
  const out = [];
  if (!Array.isArray(arr)) return out;
  for (const e of arr) {
    const t = Number(e[0]);
    const r = Number(e[1]);
    if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue;
    seen.add(t);
    out.push({ t, r });
  }
  return out.sort((a, b) => a.t - b.t);
}

export function lastFundingAsOf(fl, ts) {
  if (!fl || !fl.length) return { found: false, rate: null, prevRate: null, ts: null, nextTs: null };
  let lo = 0, hi = fl.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (fl[m].t <= ts) lo = m + 1;
    else hi = m;
  }
  const idx = lo - 1;
  if (idx < 0) return { found: false, rate: null, prevRate: null, ts: null, nextTs: fl[0].t };
  return {
    found: true,
    rate: fl[idx].r,
    prevRate: idx >= 1 ? fl[idx - 1].r : null,
    ts: fl[idx].t,
    nextTs: lo < fl.length ? fl[lo].t : null,
  };
}

/**
 * Audit Fix (2): Exact funding events inside (execTs, exitTs] on fixed coin quantity `qty`.
 * Uses `mark1mMap` if available (VERIFIED_MARK), else `m1Map` open (PROVISIONAL_TRADE_PX_FUNDING),
 * else flags MISSING_SETTLEMENT_MARK (NEVER silently zero!).
 */
export function computeFundingCash(fl, execTs, exitTs, dir, qty, m1Map, mark1mMap = null, px15Map = null) {
  if (!fl || !fl.length) {
    return { status: 'MISSING_FUNDING_HISTORY', cash: 0, pctOfEntry: 0, events: 0, missingMarks: 0, provenance: 'NONE' };
  }
  let lo = 0, hi = fl.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (fl[m].t <= execTs) lo = m + 1;
    else hi = m;
  }
  let cash = 0, events = 0, missingMarks = 0;
  let usedTradePx = false, used15mPx = false, usedMark1m = false;
  const settlementList = [];
  for (let i = lo; i < fl.length && fl[i].t <= exitTs; i++) {
    const { t, r } = fl[i];
    let markPx = 0;
    let src = 'MISSING';
    if (mark1mMap && mark1mMap.has(t)) {
      markPx = mark1mMap.get(t);
      src = 'VERIFIED_MARK1M';
      usedMark1m = true;
    } else if (m1Map && m1Map.has(t) && m1Map.get(t)[0] > 0) {
      markPx = m1Map.get(t)[0];
      src = 'PROVISIONAL_TRADE_PX';
      usedTradePx = true;
    } else if (px15Map) {
      const p15 = px15Map.get(Math.floor(t / M15) * M15);
      if (p15 > 0) { markPx = p15; src = 'PROVISIONAL_15M_PX'; used15mPx = true; }
    }
    if (!(markPx > 0)) {
      missingMarks++;
      continue;
    }
    // LONG pays positive funding (-qty * mark * r), receives negative funding
    const cf = (dir > 0 ? -1 : 1) * qty * markPx * r;
    cash += cf;
    events++;
    settlementList.push({ t, r, markPx, cf, src });
  }
  let provenance = 'NO_SETTLE_IN_HOLD';
  if (events > 0) {
    if (used15mPx) provenance = 'PROVISIONAL_15M_PX_FUNDING';
    else if (usedTradePx) provenance = 'PROVISIONAL_TRADE_PX_FUNDING';
    else if (usedMark1m) provenance = 'VERIFIED_MARK1M_FUNDING';
  }
  const status = missingMarks > 0 ? 'MISSING_SETTLEMENT_MARK' : 'OK';
  return { status, cash, events, missingMarks, provenance, settlementList };
}

/**
 * Audit Fix (2): STRICT contiguous 1m trade executor.
 * - NEVER skips missing 1m bars!
 * - Same-minute stop-first, gap-open fill, separate fee & slippage, fixed coin quantity.
 * - On gap: returns status='CENSORED_GAP' with worstCaseNetPct & bestCaseNetPct bounds!
 * - Optional TP1 scale-out 50% -> move SL to entryFillPx (for exact Vanilla 8h TP1->BE parity!).
 */
export function executeSignalContiguous1m(sig, {
  m1Map,
  mark1mMap = null,
  px15Map = null,
  fl = null,
  maxDataTs = Infinity,
  holdMin = 2880,
  slFrac = 0.15,
  tp1Frac = 0,
  tp2Frac = 0,
  useTp1Be = false,
  feeOneWayBps = 5,     // 0.05% taker fee each way = 0.10% RT
  entrySlipBps = 15,    // 0.15% entry slip
  exitSlipBps = 15,     // 0.15% exit slip (total default = 0.40% RT!)
  slOvershootFrac = 0.02, // 2.0% extra stop overshoot on SL
} = {}) {
  const execTs = sig.execTs;
  const dir = sig.dir;
  const isL = dir > 0;
  const feeRate = feeOneWayBps / 10_000;
  const eSlip = entrySlipBps / 10_000;
  const xSlip = exitSlipBps / 10_000;

  const entryBar = m1Map.get(execTs);
  if (!entryBar || !(entryBar[0] > 0)) {
    return { signalId: sig.signalId, status: 'NO_FILL_DATA', execTs, exitTs: null, netPct: null, grossPct: null, worstCaseNetPct: null, bestCaseNetPct: null };
  }

  const rawEntryOpen = entryBar[0];
  const entryFillPx = isL ? rawEntryOpen * (1 + eSlip) : rawEntryOpen * (1 - eSlip);
  const unitQty = 1 / entryFillPx; // normalized $1 notional at entry fill
  const entryFeeFrac = feeRate;

  let stopPx = isL ? entryFillPx * (1 - slFrac) : entryFillPx * (1 + slFrac);
  const tp1Px = tp1Frac > 0 ? (isL ? entryFillPx * (1 + tp1Frac) : entryFillPx * (1 - tp1Frac)) : 0;
  const tp2Px = tp2Frac > 0 ? (isL ? entryFillPx * (1 + tp2Frac) : entryFillPx * (1 - tp2Frac)) : 0;

  let tp1Hit = false;
  let tp1ExitFillPx = 0;
  let tp1ExitTs = null;
  let exitFillPx = null;
  let exitTs = null;
  let reason = null;
  let gapAtMin = null;
  let lastValidPx = rawEntryOpen;
  let lastValidTs = execTs;
  let bestFavSeen = 0;
  let worstAdvSeen = 0;
  let endStatus = null;

  for (let m = 0; m < holdMin; m++) {
    const t = execTs + m * M1;
    if (t > maxDataTs) {
      endStatus = 'CENSORED_END';
      gapAtMin = m;
      break;
    }
    const b = m1Map.get(t);
    if (!b || !(b[0] > 0 && b[1] > 0 && b[2] > 0 && b[3] > 0)) {
      endStatus = 'CENSORED_GAP';
      gapAtMin = m;
      break;
    }
    const [o, h, l, c] = b;
    lastValidPx = c;
    lastValidTs = t + M1;

    const fav = ((isL ? h - entryFillPx : entryFillPx - l) / entryFillPx) * 100;
    const adv = ((isL ? l - entryFillPx : entryFillPx - h) / entryFillPx) * 100;
    if (fav > bestFavSeen) bestFavSeen = fav;
    if (adv < worstAdvSeen) worstAdvSeen = adv;

    // 1. STOP checked FIRST (gap-open fill + extra SL overshoot + exit slippage!)
    if (slFrac > 0 && (isL ? l <= stopPx : h >= stopPx)) {
      const gapFill = isL ? Math.min(stopPx, o) : Math.max(stopPx, o);
      exitFillPx = isL ? gapFill * (1 - slOvershootFrac - xSlip) : gapFill * (1 + slOvershootFrac + xSlip);
      reason = tp1Hit && useTp1Be ? 'BE_STOP' : 'SL';
      exitTs = t + M1;
      break;
    }
    // 2. TP2
    if (tp2Px > 0 && (isL ? h >= tp2Px : l <= tp2Px)) {
      exitFillPx = isL ? tp2Px * (1 - xSlip) : tp2Px * (1 + xSlip);
      reason = 'TP2';
      exitTs = t + M1;
      break;
    }
    // 3. TP1 (scale-out 50% -> move stop to breakeven starting NEXT minute!)
    if (!tp1Hit && tp1Px > 0 && (isL ? h >= tp1Px : l <= tp1Px)) {
      tp1Hit = true;
      tp1ExitFillPx = isL ? tp1Px * (1 - xSlip) : tp1Px * (1 + xSlip);
      tp1ExitTs = t + M1;
      if (useTp1Be) stopPx = entryFillPx;
    }
    // 4. TIME EXIT
    if (m === holdMin - 1) {
      exitFillPx = isL ? c * (1 - xSlip) : c * (1 + xSlip);
      reason = 'TIME';
      exitTs = t + M1;
    }
  }

  if (endStatus) {
    // Report BOTH censored last-mark AND conservative worst-case / best-case bounds!
    const worstExitFrac = tp1Hit && useTp1Be
      ? 0.5 * ((isL ? tp1ExitFillPx - entryFillPx : entryFillPx - tp1ExitFillPx) / entryFillPx) - 0.5 * (slOvershootFrac + xSlip)
      : -slFrac - slOvershootFrac - xSlip;
    const bestExitFrac = tp2Px > 0 ? tp2Frac - xSlip : Math.max(bestFavSeen / 100 - xSlip, 0);
    const totalFeeFrac = entryFeeFrac + feeRate;
    const fLast = computeFundingCash(fl, execTs, lastValidTs, dir, unitQty, m1Map, mark1mMap, px15Map);
    return {
      signalId: sig.signalId,
      status: endStatus,
      gapAtMin,
      execTs,
      exitTs: lastValidTs,
      entryFillPx,
      rawEntryOpen,
      lastValidPx,
      reason: endStatus,
      netPct: null,
      worstCaseNetPct: r3((worstExitFrac - totalFeeFrac + Math.min(0, fLast.cash)) * 100),
      bestCaseNetPct: r3((bestExitFrac - totalFeeFrac + Math.max(0, fLast.cash)) * 100),
      mfePct: r3(bestFavSeen),
      maePct: r3(worstAdvSeen),
      fundingStatus: fLast.status,
      fundingProvenance: fLast.provenance,
    };
  }

  // Completed contiguous 1m execution!
  const leg2Ret = (isL ? exitFillPx - entryFillPx : entryFillPx - exitFillPx) / entryFillPx;
  const priceRetFrac = tp1Hit && useTp1Be
    ? 0.5 * ((isL ? tp1ExitFillPx - entryFillPx : entryFillPx - tp1ExitFillPx) / entryFillPx) + 0.5 * leg2Ret
    : leg2Ret;

  // Separate fee accounting: entry fee on full 1, exit fee on leg 1 + leg 2
  const exitFeeFrac = tp1Hit && useTp1Be
    ? 0.5 * (tp1ExitFillPx / entryFillPx) * feeRate + 0.5 * (exitFillPx / entryFillPx) * feeRate
    : (exitFillPx / entryFillPx) * feeRate;
  const totalFeeFrac = entryFeeFrac + exitFeeFrac;

  // Settlement-time funding on fixed coin qty (0.5 qty remains after TP1 scale-out!)
  let fundingCash = 0, fundingStatus = 'OK', fundingProvenance = 'NO_SETTLE_IN_HOLD', fundingEvents = 0;
  let settlements = [];
  if (tp1Hit && useTp1Be && tp1ExitTs !== null) {
    const f1 = computeFundingCash(fl, execTs, tp1ExitTs, dir, unitQty, m1Map, mark1mMap, px15Map);
    const f2 = computeFundingCash(fl, tp1ExitTs, exitTs, dir, unitQty * 0.5, m1Map, mark1mMap, px15Map);
    fundingCash = f1.cash + f2.cash;
    fundingEvents = f1.events + f2.events;
    fundingStatus = f1.status !== 'OK' ? f1.status : f2.status;
    fundingProvenance = f2.events > 0 ? f2.provenance : f1.provenance;
    settlements = [...(f1.settlementList || []), ...(f2.settlementList || [])];
  } else {
    const f = computeFundingCash(fl, execTs, exitTs, dir, unitQty, m1Map, mark1mMap, px15Map);
    fundingCash = f.cash;
    fundingEvents = f.events;
    fundingStatus = f.status;
    fundingProvenance = f.provenance;
    settlements = f.settlementList || [];
  }

  const netFrac = priceRetFrac + fundingCash - totalFeeFrac;
  // Raw un-slipped return for separate price-only diagnostic
  const grossPriceNoSlipPct = ((isL ? (exitFillPx / (1 - xSlip)) - rawEntryOpen : rawEntryOpen - (exitFillPx / (1 + xSlip))) / rawEntryOpen) * 100;

  return {
    signalId: sig.signalId,
    status: 'EXECUTED',
    gapAtMin: null,
    execTs,
    exitTs,
    rawEntryOpen,
    entryFillPx,
    exitFillPx,
    tp1Hit,
    tp1ExitFillPx: tp1Hit ? tp1ExitFillPx : null,
    tp1ExitTs,
    reason,
    priceRetPct: r3(priceRetFrac * 100),
    grossPriceNoSlipPct: r3(grossPriceNoSlipPct),
    fundingPct: r3(fundingCash * 100),
    fundingEvents,
    fundingStatus,
    fundingProvenance,
    feePct: r3(totalFeeFrac * 100),
    netPct: r3(netFrac * 100),
    netR: slFrac > 0 ? r3((netFrac * 100) / (slFrac * 100)) : null,
    mfePct: r3(bestFavSeen),
    maePct: r3(worstAdvSeen),
    settlements,
  };
}

/**
 * Audit Fix (2): Markouts keeping exact 1m strictly separate from 15m proxy!
 */
export const MARKOUT_MINS = [1, 5, 15, 60, 240, 480, 1440, 2880];
export function computeMarkoutsStrict(execTs, dir, m1Map, px15Map, btcPx15Map = null) {
  const b0 = m1Map.get(execTs);
  if (!b0 || !(b0[0] > 0)) return { hasExactEntry1m: false, m1: {}, p15: {}, btcAdj1m: {} };
  const ePx = b0[0];
  const isL = dir > 0;
  const btc0 = btcPx15Map ? btcPx15Map.get(Math.floor(execTs / M15) * M15 - M15) : null;
  const m1 = {}, p15 = {}, btcAdj1m = {};
  for (const hm of MARKOUT_MINS) {
    const t = execTs + hm * M1;
    const bm = m1Map.get(t);
    if (bm && bm[0] > 0) {
      const ret = ((isL ? bm[0] - ePx : ePx - bm[0]) / ePx) * 100;
      m1[hm] = r3(ret);
      if (btc0 > 0 && btcPx15Map) {
        const btcT = btcPx15Map.get(Math.floor(t / M15) * M15 - M15);
        if (btcT > 0) {
          const bRet = ((btcT - btc0) / btc0) * 100;
          btcAdj1m[hm] = r3(ret - (isL ? bRet : -bRet));
        }
      }
    } else {
      m1[hm] = null;
      const t15 = Math.floor(t / M15) * M15 - M15;
      const px = px15Map?.get(t15);
      p15[hm] = px > 0 ? r3(((isL ? px - ePx : ePx - px) / ePx) * 100) : null;
    }
  }
  return { hasExactEntry1m: true, m1, p15, btcAdj1m };
}

/**
 * Audit Fix (3): True Cash + Open-Position Hourly Mark-to-Market (MTM) Portfolio Simulator.
 * - Fixed coin quantities (`qty = notionalUsd / entryFillPx`).
 * - Exact hourly equity marks (`close` -> DDc, worst `low` wick -> DDw).
 * - Actual settlement-time funding credited/debited into position & realized on close.
 * - Permanent unreset `killDdPct` option (e.g. 15% DD permanently stops trading!).
 * - Separate `dollarPF` and `pctPF`, full ledger reconciliation check!
 * - No overlapping same-symbol positions, no averaging down!
 */
export function simulateMtmPortfolio(trades, {
  D0,
  D1,
  hourlyMarksBySym, // Map<sym, Map<hTs, [close, low, high]>>
  startCash = 1000,
  slotFrac = 0.10,
  maxConc = 10,
  maxGrossLev = 1.0,
  mode = 'fixed_frac', // 'fixed_frac' | 'matched_risk' | 'confidence_scale'
  riskFrac = 0.015,
  slFracFallback = 0.15,
  feeOneWayBps = 5,
  extraRtFeePct = 0,
  extraSlSlipPct = 0,
  killDdPct = null,    // e.g. 15 => permanent unreset halt when intraday DDw >= 15%!
  dropSyms = null,
  dropDays = null,     // Set of day indices Math.floor(ts/DAY)
  dropTradeIds = null, // Set of signalId
  nTrialsForDsr = 155,
} = {}) {
  const nDays = Math.floor((D1 - D0) / DAY) + 1;
  const nHours = Math.floor((D1 - D0) / HOUR) + 1;

  const eligible = trades
    .filter((t) => t.status === 'EXECUTED' && t.execTs >= D0 && t.execTs <= D1)
    .filter((t) => (!dropSyms || !dropSyms.has(t.sym)))
    .filter((t) => (!dropDays || !dropDays.has(Math.floor(t.execTs / DAY))))
    .filter((t) => (!dropTradeIds || !dropTradeIds.has(t.signalId)))
    .sort((a, b) => a.execTs - b.execTs || (b.qv24 || 0) - (a.qv24 || 0) || a.sym.localeCompare(b.sym));

  let cash = startCash;
  let realizedPriceUsd = 0;
  let realizedFundingUsd = 0;
  let totalFeesUsd = 0;
  let turnoverUsd = 0;
  let peakCloseEq = startCash;
  let peakWickEq = startCash;
  let maxDDc = 0;
  let maxDDw = 0;
  let killed = false;
  let killedAtTs = null;

  const open = []; // { sym, signalId, dir, qty, entryFillPx, marginUsd, notionalUsd, exitTs, exitFillPx, tp1Hit, tp1ExitFillPx, tp1ExitTs, reason, slFrac, priceRetPct, fundingPct, feePct, extraFeeUsd, extraSlUsd, settlements, settledIdx }
  const closed = [];
  const dailyCloseEq = new Float64Array(nDays).fill(startCash);
  const symPnlUsd = new Map();
  const dayPnlUsd = new Map();

  let cursor = 0;

  const settleTrade = (pos, closeReasonOverride = null, overridePx = null) => {
    const isL = pos.dir > 0;
    const notional = pos.notionalUsd;
    let priceUsd, fundUsd, feeUsd;
    if (closeReasonOverride === 'KILL_LIQ' && overridePx > 0) {
      priceUsd = pos.qty * (isL ? overridePx - pos.entryFillPx : pos.entryFillPx - overridePx);
      const halfFee = (feeOneWayBps / 10_000) * pos.qty * overridePx;
      feeUsd = pos.entryFeeUsd + halfFee + pos.extraFeeUsd * 0.5;
      fundUsd = pos.accruedFundUsd;
    } else {
      priceUsd = notional * (pos.priceRetPct / 100);
      fundUsd = notional * (pos.fundingPct / 100);
      feeUsd = notional * (pos.feePct / 100) + pos.extraFeeUsd;
      if (pos.reason === 'SL') priceUsd -= pos.extraSlUsd;
    }
    const netUsd = priceUsd + fundUsd - feeUsd;
    cash += pos.marginUsd + priceUsd + fundUsd - (feeUsd - pos.entryFeeUsd); // entryFee already deducted from cash on open!
    realizedPriceUsd += priceUsd;
    realizedFundingUsd += fundUsd;
    totalFeesUsd += feeUsd;
    turnoverUsd += pos.notionalUsd; // exit leg
    const netPctEff = (netUsd / notional) * 100;
    closed.push({
      signalId: pos.signalId, sym: pos.sym, execTs: pos.execTs, exitTs: pos.exitTs,
      reason: closeReasonOverride || pos.reason, notionalUsd: notional,
      priceUsd, fundUsd, feeUsd, netUsd, netPctEff,
    });
    symPnlUsd.set(pos.sym, (symPnlUsd.get(pos.sym) || 0) + netUsd);
    const dk = Math.floor(pos.execTs / DAY);
    dayPnlUsd.set(dk, (dayPnlUsd.get(dk) || 0) + netUsd);
  };

  for (let hi = 0; hi < nHours; hi++) {
    const hTs = D0 + hi * HOUR;
    const hEnd = hTs + HOUR;

    // 1. Close positions whose exitTs <= hTs
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= hTs) {
        settleTrade(open[i]);
        open.splice(i, 1);
      }
    }

    // 2. Open new eligible signals with execTs inside [hTs, hEnd)
    while (cursor < eligible.length && eligible[cursor].execTs < hEnd) {
      const tr = eligible[cursor++];
      if (killed) continue;
      if (open.length >= maxConc || open.some((x) => x.sym === tr.sym)) continue;
      const curEquity = cash + open.reduce((s, p) => s + p.marginUsd + p.unrlCloseUsd + p.accruedFundUsd, 0);
      const usedNotional = open.reduce((s, p) => s + p.notionalUsd, 0);
      const maxNotional = Math.max(0, curEquity * maxGrossLev - usedNotional);
      const slF = Math.max(0.015, tr.slFrac || slFracFallback);
      let mult = tr.confMult ?? 1.0;
      let targetNotional;
      if (mode === 'matched_risk') targetNotional = (curEquity * riskFrac) / slF;
      else if (mode === 'confidence_scale') targetNotional = curEquity * slotFrac * mult;
      else targetNotional = curEquity * slotFrac;
      const notional = Math.min(maxNotional, targetNotional, cash * 0.999);
      if (notional < 10) continue;

      const entryFeeUsd = notional * (feeOneWayBps / 10_000);
      const extraFeeUsd = notional * (extraRtFeePct / 100);
      const extraSlUsd = notional * (extraSlSlipPct / 100);
      // Adjust entryFeeUsd if caller didn't want double-counting (note: feePct includes entryFee + exitFee!)
      const entryActualFeeDeducted = entryFeeUsd;
      cash -= (notional + entryActualFeeDeducted); // 1x margin = notional
      turnoverUsd += notional;
      open.push({
        signalId: tr.signalId, sym: tr.sym, dir: tr.dir, execTs: tr.execTs, exitTs: tr.exitTs,
        qty: notional / tr.entryFillPx, entryFillPx: tr.entryFillPx,
        marginUsd: notional, notionalUsd: notional, entryFeeUsd: entryActualFeeDeducted,
        reason: tr.reason, slFrac: slF, maePct: Number.isFinite(tr.maePct) ? tr.maePct : null,
        priceRetPct: tr.priceRetPct, fundingPct: tr.fundingPct, feePct: tr.feePct,
        extraFeeUsd, extraSlUsd,
        settlements: tr.settlements || [], settledIdx: 0,
        accruedFundUsd: 0, unrlCloseUsd: 0,
      });
    }

    // 3. Mark open positions to hourly close AND worst intra-hour wick!
    // C-LAB-05 FIX: On partial entry/exit hours (execTs > hTs or exitTs < hEnd), never charge pre-entry
    // or post-exit wicks! When exact 1m maePct is available, clamp the hourly wick to the trade's true
    // lifetime worst excursion [execTs, exitTs]; without maePct, use close mark on partial hours.
    let sumClosePos = 0;
    let sumWickPos = 0;
    for (const pos of open) {
      // Advance accrued funding up to hEnd (strictly <= exitTs)
      while (pos.settledIdx < pos.settlements.length && pos.settlements[pos.settledIdx].t <= Math.min(hEnd, pos.exitTs)) {
        pos.accruedFundUsd += pos.settlements[pos.settledIdx].cf * pos.notionalUsd;
        pos.settledIdx++;
      }
      const mk = hourlyMarksBySym?.get(pos.sym)?.get(hTs);
      const isL = pos.dir > 0;
      const isFullHour = pos.execTs <= hTs && pos.exitTs >= hEnd;
      if (mk) {
        const [cl, lo, hiPx] = mk;
        const closeUnrl = pos.qty * (isL ? cl - pos.entryFillPx : pos.entryFillPx - cl);
        let worstPx = isL ? lo : hiPx;
        if (!isFullHour) {
          if (pos.maePct !== null) {
            const maePx = isL ? pos.entryFillPx * (1 + pos.maePct / 100) : pos.entryFillPx * (1 - pos.maePct / 100);
            worstPx = isL ? Math.max(lo, maePx) : Math.min(hiPx, maePx);
          } else {
            worstPx = cl;
          }
        } else if (pos.maePct !== null) {
          const maePx = isL ? pos.entryFillPx * (1 + pos.maePct / 100) : pos.entryFillPx * (1 - pos.maePct / 100);
          worstPx = isL ? Math.max(lo, maePx) : Math.min(hiPx, maePx);
        }
        const wickUnrl = pos.qty * (isL ? worstPx - pos.entryFillPx : pos.entryFillPx - worstPx);
        pos.unrlCloseUsd = closeUnrl;
        pos.lastMarkPx = cl;
        sumClosePos += pos.marginUsd + closeUnrl + pos.accruedFundUsd;
        sumWickPos += pos.marginUsd + wickUnrl + pos.accruedFundUsd;
      } else {
        sumClosePos += pos.marginUsd + pos.unrlCloseUsd + pos.accruedFundUsd;
        sumWickPos += pos.marginUsd + pos.unrlCloseUsd + pos.accruedFundUsd;
      }
    }
    const eqClose = Math.max(0, cash + sumClosePos);
    const eqWick = Math.max(0, cash + sumWickPos);
    if (eqClose > peakCloseEq) peakCloseEq = eqClose;
    if (eqClose > peakWickEq) peakWickEq = eqClose;
    const ddc = peakCloseEq > 0 ? ((peakCloseEq - eqClose) / peakCloseEq) * 100 : 0;
    const ddw = peakWickEq > 0 ? ((peakWickEq - eqWick) / peakWickEq) * 100 : 0;
    if (ddc > maxDDc) maxDDc = ddc;
    if (ddw > maxDDw) maxDDw = ddw;

    // Permanent unreset DD kill switch!
    if (killDdPct !== null && !killed && ddw >= killDdPct) {
      killed = true;
      killedAtTs = hEnd;
      for (const pos of open) settleTrade(pos, 'KILL_LIQ', pos.lastMarkPx || pos.entryFillPx);
      open.length = 0;
    }

    const di = Math.floor((hTs - D0) / DAY);
    if (di >= 0 && di < nDays) dailyCloseEq[di] = killed ? cash : eqClose;
  }

  // Close remaining open positions at end of window
  for (const pos of open) settleTrade(pos);
  open.length = 0;

  const finalEq = cash;
  const ledgerEq = startCash + realizedPriceUsd + realizedFundingUsd - totalFeesUsd;
  const reconcileDiff = Math.abs(finalEq - ledgerEq);

  // Separate Dollar-PF and Percent-PF!
  const winUsd = closed.filter((x) => x.netUsd > 0).reduce((s, x) => s + x.netUsd, 0);
  const lossUsd = Math.abs(closed.filter((x) => x.netUsd <= 0).reduce((s, x) => s + x.netUsd, 0));
  const winPct = closed.filter((x) => x.netPctEff > 0).reduce((s, x) => s + x.netPctEff, 0);
  const lossPct = Math.abs(closed.filter((x) => x.netPctEff <= 0).reduce((s, x) => s + x.netPctEff, 0));

  const dRets = [];
  for (let d = 1; d < nDays; d++) {
    const prev = dailyCloseEq[d - 1];
    dRets.push(prev > 0 ? (dailyCloseEq[d] - prev) / prev : 0);
  }
  const srm = std(dRets) > 0 ? (mean(dRets) / std(dRets)) * Math.sqrt(365) : 0;
  const dsrRes = computeDSR(dRets, nTrialsForDsr);

  return {
    n: closed.length,
    finalEq: r2(finalEq),
    returnPct: r2(((finalEq - startCash) / startCash) * 100),
    realizedPriceUsd: r2(realizedPriceUsd),
    realizedFundingUsd: r2(realizedFundingUsd),
    totalFeesUsd: r2(totalFeesUsd),
    reconcileDiffUsd: Number(reconcileDiff.toFixed(6)),
    wrPct: closed.length ? r2((closed.filter((x) => x.netUsd > 0).length / closed.length) * 100) : 0,
    dollarPF: r2(lossUsd > 0 ? winUsd / lossUsd : winUsd > 0 ? 99 : 0),
    pctPF: r2(lossPct > 0 ? winPct / lossPct : winPct > 0 ? 99 : 0),
    avgPct: r3(mean(closed.map((x) => x.netPctEff))),
    medPct: r3(med(closed.map((x) => x.netPctEff))),
    avgUsd: r2(mean(closed.map((x) => x.netUsd))),
    maxDDcPct: r2(maxDDc),
    maxDDwPct: r2(maxDDw),
    srAnn: r2(srm),
    dsrProb: dsrRes.prob,
    dsrPct: dsrRes.pct,
    turnoverX: r2(turnoverUsd / startCash),
    killed,
    killedAt: killedAtTs ? new Date(killedAtTs).toISOString() : null,
    dailyRets: dRets,
    dailyCloseEq: [...dailyCloseEq],
    symPnlUsd,
    dayPnlUsd,
    closed,
  };
}

/**
 * Audit Fix (3): Paired time-block bootstrap (matched calendar dates) & coin-cluster bootstrap
 * + Effective sample size N_eff across 5d episodes and coins!
 */
export function pairedDateBlockBootstrap(dRetsA, dRetsB, { B = 5000, blockLen = 14, seed = 777123 } = {}) {
  const rnd = makeRng(seed);
  const n = Math.min(dRetsA.length, dRetsB.length);
  const nBlk = Math.ceil(n / blockLen);
  let wEq = 0, wSr = 0;
  const diffs = [];
  for (let i = 0; i < B; i++) {
    let sa = 0, sa2 = 0, sb = 0, sb2 = 0, la = 0, lb = 0, cnt = 0;
    for (let blk = 0; blk < nBlk; blk++) {
      const st = Math.floor(rnd() * Math.max(1, n - blockLen + 1));
      for (let j = 0; j < blockLen && cnt < n; j++, cnt++) {
        const ra = dRetsA[st + j], rb = dRetsB[st + j];
        sa += ra; sa2 += ra * ra; sb += rb; sb2 += rb * rb;
        la += Math.log(Math.max(1e-6, 1 + ra));
        lb += Math.log(Math.max(1e-6, 1 + rb));
      }
    }
    if (la > lb) wEq++;
    const ma = sa / cnt, mb = sb / cnt;
    const sra = ma / Math.sqrt(Math.max(1e-12, sa2 / cnt - ma * ma));
    const srb = mb / Math.sqrt(Math.max(1e-12, sb2 / cnt - mb * mb));
    if (sra > srb) wSr++;
    diffs.push((ma - mb) * 365);
  }
  return { pEqPct: r2((wEq / B) * 100), pSrPct: r2((wSr / B) * 100), annDiffCi95: [r3(pctile(diffs, 0.025)), r3(pctile(diffs, 0.975))] };
}

export function coinClusterBootstrapMean(trades, { B = 2000, seed = 888456 } = {}) {
  const bySym = new Map();
  for (const t of trades) {
    if (!Number.isFinite(t.netPct)) continue;
    if (!bySym.has(t.sym)) bySym.set(t.sym, []);
    bySym.get(t.sym).push(t.netPct);
  }
  const syms = [...bySym.keys()];
  if (syms.length < 3) return { mean: r3(mean(trades.map((t) => t.netPct))), ci95: [null, null], nCoins: syms.length, nEffCoins: syms.length };
  const rnd = makeRng(seed);
  const bootMeans = [];
  for (let b = 0; b < B; b++) {
    let sum = 0, cnt = 0;
    for (let i = 0; i < syms.length; i++) {
      const arr = bySym.get(syms[Math.floor(rnd() * syms.length)]);
      for (const v of arr) { sum += v; cnt++; }
    }
    bootMeans.push(cnt > 0 ? sum / cnt : 0);
  }
  const sizes = syms.map((s) => bySym.get(s).length);
  const tot = sizes.reduce((a, b) => a + b, 0);
  const nEffCoins = (tot * tot) / sizes.reduce((a, b) => a + b * b, 0);
  return {
    mean: r3(mean(trades.map((t) => t.netPct))),
    ci95: [r3(pctile(bootMeans, 0.025)), r3(pctile(bootMeans, 0.975))],
    nCoins: syms.length,
    nEffCoins: r2(nEffCoins),
  };
}

export function episodeStats5d(trades) {
  const byEp = new Map();
  for (const t of trades) {
    if (!Number.isFinite(t.netPct)) continue;
    const ep = Math.floor(t.execTs / (5 * DAY));
    if (!byEp.has(ep)) byEp.set(ep, []);
    byEp.get(ep).push(t.netPct);
  }
  const sizes = [...byEp.values()].map((a) => a.length);
  const tot = sizes.reduce((a, b) => a + b, 0);
  const nEffEp = tot > 0 ? (tot * tot) / sizes.reduce((a, b) => a + b * b, 0) : 0;
  const epMeans = [...byEp.values()].map(mean);
  const tEp = epMeans.length >= 5 && std(epMeans) > 0 ? mean(epMeans) / (std(epMeans) / Math.sqrt(epMeans.length)) : null;
  return { nEps: epMeans.length, nEffEp: r2(nEffEp), epMean: r3(mean(epMeans)), epPosPct: epMeans.length ? r2((epMeans.filter((x) => x > 0).length / epMeans.length) * 100) : 0, tEp: r2(tEp) };
}
