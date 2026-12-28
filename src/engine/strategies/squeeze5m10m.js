/**
 * Shared PURE Strategy Module — 2-Stage 5m -> 10m/15m Squeeze Surge (`SQUEEZE_5M_10M`)
 *
 * Validated across 365 days of 1m data (H1 2026 train + blind H2 2025):
 *   - Stage 1 (WATCHLIST): Closed 5m candle >= +5.0% ($10M+ 24h quote vol)
 *   - Stage 2 (CHECK at +1 more closed 5m bar = 10m total; optional 2nd check = 15m total):
 *       * totalRet <= +2.0%                        -> IGNORE (fade/fakeout)
 *       * totalRet > +5.0% & fund<0% & uWick<=20%  -> LONG!
 *   - 10m total: n=171 (H1:96 / H2:75) | WR 52.0% | PF 1.86 (1.81/1.92) | S-PF 1.66 | +400% REAL / +214% STRESS
 *   - 15m total: n=155 (H1:90 / H2:65) | WR 50.3% | PF 1.73 (1.69/1.80) | S-PF 1.63 | +321% REAL / +248% STRESS | DD 23.3%
 */

export const SQUEEZE_5M_10M_DEFAULTS = {
  armRet5mPct: 5.0,
  confirmRetPct: 5.0,
  ignoreFadePct: 2.0,
  maxUpperWickPct: 20.0,
  minQuoteVol24h: 10_000_000,
  requireNegFunding: true,
  slPct: 5.0,
  tp1Pct: 8.0,
  tp2Pct: 18.0,
  tp1Scale: 0.50,
  maxHoldMs: 8 * 60 * 60 * 1000,
  cooldownMs: 12 * 60 * 60 * 1000,
  armExpiryMs: 25 * 60 * 1000 // expire stale arms after 25m
};

function fmt(n) {
  return Number.isFinite(n) && n > 0 ? Number(n.toPrecision(6)) : null;
}

function round(v, d = 2) {
  return Number.isFinite(v) ? Number(v.toFixed(d)) : 0;
}

/**
 * Evaluates a single coin's closed 5m bars (`bars5m`: oldest -> newest, strictly CLOSED bars)
 * against its current armed state. Pure & deterministic.
 *
 * Returns `{ action, arm, signal, note }`:
 *   - action: 'NONE' | 'ARM' | 'UPDATE' | 'CONFIRM_LONG' | 'IGNORE_FADE' | 'IGNORE_EXPIRED'
 */
export function evaluateSqueeze5m10mStep({
  bars5m,
  quoteVolume24h = 0,
  fundingRate = 0,
  currentArm = null,
  cooldownUntilMs = 0,
  nowMs = Date.now(),
  options = {}
}) {
  const cfg = { ...SQUEEZE_5M_10M_DEFAULTS, ...options };
  if (!Array.isArray(bars5m) || bars5m.length < 1) {
    return { action: 'NONE', arm: currentArm, signal: null, note: 'INSUFFICIENT_5M_BARS' };
  }

  const latest = bars5m.at(-1);
  if (!latest || !(latest.open > 0)) {
    return { action: 'NONE', arm: currentArm, signal: null, note: 'INVALID_5M_BAR' };
  }

  const fundingPct = fundingRate * 100;

  // --- If already ARMED, check Stage 2 progression ---
  if (currentArm) {
    if (nowMs - currentArm.armCloseMs > cfg.armExpiryMs) {
      return { action: 'IGNORE_EXPIRED', arm: null, signal: null, note: 'ARM_EXPIRED' };
    }

    // Find closed 5m bars after the arm bar
    const afterBars = bars5m.filter((b) => b.time > currentArm.armBarTs && b.time <= currentArm.armBarTs + 2 * 300_000);
    if (!afterBars.length) {
      return { action: 'UPDATE', arm: currentArm, signal: null, note: 'WAITING_10M_CLOSE' };
    }

    const endBar = afterBars.at(-1);
    const totalBars = 1 + afterBars.length; // 2 = 10m total, 3 = 15m total
    const windowMin = totalBars * 5;

    let hi = currentArm.armHigh;
    let lo = currentArm.armLow;
    for (const ab of afterBars) {
      if (ab.high > hi) hi = ab.high;
      if (ab.low < lo) lo = ab.low;
    }

    const totalRetPct = ((endBar.close - currentArm.armOpen) / currentArm.armOpen) * 100;
    const range = Math.max(1e-9, hi - lo);
    const upperWickPct = ((hi - Math.max(currentArm.armOpen, endBar.close)) / range) * 100;

    const holdOk = totalRetPct > cfg.confirmRetPct;
    const fundOk = cfg.requireNegFunding ? fundingPct < 0 : true;
    const wickOk = upperWickPct <= cfg.maxUpperWickPct;

    const updatedArm = {
      ...currentArm,
      lastCheckBarTs: endBar.time,
      windowMin,
      totalRetPct: round(totalRetPct, 2),
      upperWickPct: round(upperWickPct, 1),
      fundingPct: round(fundingPct, 4),
      gates: { holdOk, fundOk, wickOk }
    };

    // Fade <= +2% -> IGNORE immediately
    if (totalRetPct <= cfg.ignoreFadePct) {
      return {
        action: 'IGNORE_FADE',
        arm: null,
        signal: null,
        note: `FADED_TO_${round(totalRetPct, 1)}PCT_AT_${windowMin}M`
      };
    }

    // Confirmed LONG!
    if (holdOk && fundOk && wickOk && nowMs >= cooldownUntilMs) {
      const entry = endBar.close;
      return {
        action: 'CONFIRM_LONG',
        arm: null,
        signal: {
          id: 'SQUEEZE_5M_10M',
          direction: 'LONG',
          windowMin,
          armBarTs: currentArm.armBarTs,
          confirmBarTs: endBar.time,
          armRet5mPct: currentArm.armRet5mPct,
          totalRetPct: round(totalRetPct, 2),
          upperWickPct: round(upperWickPct, 1),
          fundingPct: round(fundingPct, 4),
          entry: fmt(entry),
          stopLoss: fmt(entry * (1 - cfg.slPct / 100)),
          tp1: fmt(entry * (1 + cfg.tp1Pct / 100)),
          tp2: fmt(entry * (1 + cfg.tp2Pct / 100))
        },
        note: `CONFIRMED_${windowMin}M`
      };
    }

    // At 15m (3 bars total), if still not confirmed -> expire cleanly
    if (totalBars >= 3) {
      const miss = [
        !holdOk ? `ret ${round(totalRetPct, 1)}%<=5%` : '',
        !fundOk ? `fund ${round(fundingPct, 4)}%>=0` : '',
        !wickOk ? `uWick ${round(upperWickPct, 1)}%>20%` : ''
      ].filter(Boolean).join(', ');
      return {
        action: 'IGNORE_EXPIRED',
        arm: null,
        signal: null,
        note: `REJECTED_AT_15M (${miss})`
      };
    }

    return { action: 'UPDATE', arm: updatedArm, signal: null, note: `TRACKING_${windowMin}M` };
  }

  // --- Stage 1: Check for fresh closed 5m >= +5% spike ---
  if (nowMs < cooldownUntilMs || quoteVolume24h < cfg.minQuoteVol24h) {
    return { action: 'NONE', arm: null, signal: null, note: 'FILTERED' };
  }

  const ret5m = ((latest.close - latest.open) / latest.open) * 100;
  if (ret5m < cfg.armRet5mPct) {
    return { action: 'NONE', arm: null, signal: null, note: 'BELOW_5M_THRESHOLD' };
  }

  const range5 = Math.max(1e-9, latest.high - latest.low);
  const uw5 = ((latest.high - Math.max(latest.open, latest.close)) / range5) * 100;

  return {
    action: 'ARM',
    arm: {
      armBarTs: latest.time,
      armCloseMs: latest.time + 300_000,
      armOpen: latest.open,
      armHigh: latest.high,
      armLow: latest.low,
      armClose: latest.close,
      armRet5mPct: round(ret5m, 2),
      windowMin: 5,
      totalRetPct: round(ret5m, 2),
      upperWickPct: round(uw5, 1),
      fundingPct: round(fundingPct, 4),
      gates: {
        holdOk: ret5m > cfg.confirmRetPct,
        fundOk: cfg.requireNegFunding ? fundingPct < 0 : true,
        wickOk: uw5 <= cfg.maxUpperWickPct
      }
    },
    signal: null,
    note: `ARMED_5M_+${round(ret5m, 1)}%`
  };
}
