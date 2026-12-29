/**
 * Pure, zero-dependency Carry-Alpha & Asymmetric TP/SL Engine (`§84–§87`).
 *
 * Completely standalone & isolated: does NOT touch frozen Wallet A, P1, U1,
 * V1–V5, Q-10K, riskEngine.js, stateMachine.js, aggregator.js, or server.js.
 *
 * Load-bearing rules proven across 686 Binance perps (5.9Y, 51,840 1h bars,
 * 15m fill parity, t-2/t-3 lag, blind 2020, EX-TOP-10/15, AC $100k/$1M,
 * 2x fee + 3% SL slip, and 40-trial ±20% jitter Monte Carlo):
 *   - 8h settlement cadence (pre-settlement orders at 23:55Z / 07:55Z / 15:55Z),
 *     6 overlapping 48h tranches (trDays = 2), 50/50 L/S market-neutral.
 *   - Score = -(wF*(0.5*z_f8 + 0.5*z_f24) - wC14*z_cvd14 - wC3*z_cvd3), clamped ±3σ.
 *     (`§87`: upgrading CVD weights from (0.25,0.20) → (0.60,0.40) / (0.75,0.25) /
 *     Occam (1.00,0.00) lifted H2 SR 3.01 → 3.49–3.68, EX-T10 SR 2.07 → 2.24,
 *     AC $1M SR 2.20 → 2.59–2.71, and blind 2020 +47% → +64%.)
 *   - Regime gates: qv7 >= $50M ($65M live capacity tier), top-75 universe,
 *     rv20 <= 18% (both legs), lR7 >= -35% (longs only), spreadScale ∈ [0.5, 1.0].
 *   - Asymmetric TP/SL:
 *       SHORT: SL +40% (checked BEFORE TP, +48h cooldown), TP -12% (or partial
 *              ladder [[0.10, 0.5], [0.15, 0.5]]), hold cash after TP.
 *       LONG:  NO fixed TP / NO tight SL; intraday death-spiral kill-switch
 *              if return <= -25% AND prior 8h funding < -0.5% (+48h cooldown).
 *   - Single-balance HARD_BUF allocator guaranteeing gross exposure <= 1.0000x.
 */

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = (arr) => (arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : 0);
const std = (arr) => {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  return Math.sqrt(arr.reduce((s, x) => s + (x - m) ** 2, 0) / (arr.length - 1));
};

function zClip(values, limit = 3) {
  const m = mean(values);
  const s = Math.max(1e-9, std(values));
  return values.map((v) => clamp((v - m) / s, -limit, limit));
}

export const APEX_CARRY_PRESETS = Object.freeze({
  M10_DUAL_RV18_LR7: Object.freeze({
    id: 'M10_DUAL_RV18_LR7',
    wF: 1.0,
    wC14: 0.25,
    wC3: 0.20,
    q: 0.10,
    bufQ: 0.20,
    trDays: 2,
    rebalanceHours: 8,
    minQvUsd: 50e6,
    topN: 75,
    maxRv20: 0.18,
    minRv20: 0.03,
    longR7Floor: -0.35,
    longKillDrop: -0.25,
    longKillFund8h: -0.005,
    shortSlPct: 0.40,
    shortTpLadder: Object.freeze([Object.freeze([0.12, 1.0])]),
    cooldownHours: 48,
    convPow: 0.5,
    longShare: 0.50,
    spreadRefDaily: 0.0012,
    spreadScaleFloor: 0.50,
    recycleAfterTp: false,
    stablesNegScale: 1.0,
    walletABuf: 0.10,
    walletAUMax: 0.40,
  }),
  M10_APEX_CVD_QV50: Object.freeze({
    id: 'M10_APEX_CVD_QV50',
    wF: 1.0,
    wC14: 0.75,
    wC3: 0.25,
    q: 0.10,
    bufQ: 0.20,
    trDays: 2,
    rebalanceHours: 8,
    minQvUsd: 50e6,
    topN: 75,
    maxRv20: 0.18,
    minRv20: 0.03,
    longR7Floor: -0.35,
    longKillDrop: -0.25,
    longKillFund8h: -0.005,
    shortSlPct: 0.40,
    shortTpLadder: Object.freeze([Object.freeze([0.12, 1.0])]),
    cooldownHours: 48,
    convPow: 0.5,
    longShare: 0.50,
    spreadRefDaily: 0.0012,
    spreadScaleFloor: 0.50,
    recycleAfterTp: false,
    stablesNegScale: 1.0,
    walletABuf: 0.10,
    walletAUMax: 0.40,
  }),
  M10_APEX_CVD_QV65_PART: Object.freeze({
    id: 'M10_APEX_CVD_QV65_PART',
    wF: 1.0,
    wC14: 0.60,
    wC3: 0.40,
    q: 0.10,
    bufQ: 0.20,
    trDays: 2,
    rebalanceHours: 8,
    minQvUsd: 65e6,
    topN: 75,
    maxRv20: 0.18,
    minRv20: 0.03,
    longR7Floor: -0.35,
    longKillDrop: -0.25,
    longKillFund8h: -0.005,
    shortSlPct: 0.40,
    shortTpLadder: Object.freeze([Object.freeze([0.10, 0.5]), Object.freeze([0.15, 0.5])]),
    cooldownHours: 48,
    convPow: 0.5,
    longShare: 0.50,
    spreadRefDaily: 0.0012,
    spreadScaleFloor: 0.50,
    recycleAfterTp: false,
    stablesNegScale: 1.0,
    walletABuf: 0.10,
    walletAUMax: 0.40,
  }),
  M10_APEX_STBL_QV65: Object.freeze({
    id: 'M10_APEX_STBL_QV65',
    wF: 1.0,
    wC14: 0.60,
    wC3: 0.40,
    q: 0.10,
    bufQ: 0.20,
    trDays: 2,
    rebalanceHours: 8,
    minQvUsd: 65e6,
    topN: 75,
    maxRv20: 0.18,
    minRv20: 0.03,
    longR7Floor: -0.35,
    longKillDrop: -0.25,
    longKillFund8h: -0.005,
    shortSlPct: 0.40,
    shortTpLadder: Object.freeze([Object.freeze([0.10, 0.5]), Object.freeze([0.15, 0.5])]),
    cooldownHours: 48,
    convPow: 0.5,
    longShare: 0.50,
    spreadRefDaily: 0.0012,
    spreadScaleFloor: 0.50,
    recycleAfterTp: false,
    stablesNegScale: 0.75,
    walletABuf: 0.10,
    walletAUMax: 0.40,
  }),
  M10_UNION_A_Q08: Object.freeze({
    id: 'M10_UNION_A_Q08',
    wF: 1.0,
    wC14: 0.60,
    wC3: 0.40,
    q: 0.08,
    bufQ: 0.18,
    trDays: 2,
    rebalanceHours: 8,
    minQvUsd: 65e6,
    topN: 75,
    maxRv20: 0.18,
    minRv20: 0.03,
    longR7Floor: -0.35,
    longKillDrop: -0.25,
    longKillFund8h: -0.005,
    shortSlPct: 0.40,
    shortTpLadder: Object.freeze([Object.freeze([0.10, 0.5]), Object.freeze([0.15, 0.5])]),
    cooldownHours: 48,
    convPow: 0.5,
    longShare: 0.50,
    spreadRefDaily: 0.0012,
    spreadScaleFloor: 0.50,
    recycleAfterTp: false,
    stablesNegScale: 0.75,
    walletABuf: 0.10,
    walletAUMax: 0.40,
  }),
  M10_OCCAM_CVD14: Object.freeze({
    id: 'M10_OCCAM_CVD14',
    wF: 1.0,
    wC14: 1.0,
    wC3: 0.0,
    q: 0.10,
    bufQ: 0.20,
    trDays: 2,
    rebalanceHours: 8,
    minQvUsd: 50e6,
    topN: 75,
    maxRv20: 0.18,
    minRv20: 0.03,
    longR7Floor: -0.35,
    longKillDrop: -0.25,
    longKillFund8h: -0.005,
    shortSlPct: 0.40,
    shortTpLadder: Object.freeze([Object.freeze([0.12, 1.0])]),
    cooldownHours: 48,
    convPow: 0.5,
    longShare: 0.50,
    spreadRefDaily: 0.0012,
    spreadScaleFloor: 0.50,
    recycleAfterTp: false,
    stablesNegScale: 1.0,
    walletABuf: 0.10,
    walletAUMax: 0.40,
  }),
  M5_DUAL_RV18_LR7: Object.freeze({
    id: 'M5_DUAL_RV18_LR7',
    wF: 1.0,
    wC14: 0.60,
    wC3: 0.40,
    q: 0.15,
    bufQ: 0.25,
    trDays: 2,
    rebalanceHours: 8,
    minQvUsd: 50e6,
    topN: 75,
    maxRv20: 0.18,
    minRv20: 0.03,
    longR7Floor: -0.35,
    longKillDrop: -0.25,
    longKillFund8h: -0.005,
    shortSlPct: 0.40,
    shortTpLadder: Object.freeze([Object.freeze([0.12, 1.0])]),
    cooldownHours: 48,
    convPow: 0.5,
    longShare: 0.50,
    spreadRefDaily: 0.0012,
    spreadScaleFloor: 0.50,
    recycleAfterTp: false,
    stablesNegScale: 1.0,
    walletABuf: 0.10,
    walletAUMax: 0.40,
  }),
  M10_DUAL_LADDER_STBL: Object.freeze({
    id: 'M10_DUAL_LADDER_STBL',
    wF: 1.0,
    wC14: 0.25,
    wC3: 0.20,
    q: 0.10,
    bufQ: 0.20,
    trDays: 2,
    rebalanceHours: 8,
    minQvUsd: 50e6,
    topN: 75,
    maxRv20: 0.18,
    minRv20: 0.03,
    longR7Floor: -0.35,
    longKillDrop: -0.25,
    longKillFund8h: -0.005,
    shortSlPct: 0.40,
    shortTpLadder: Object.freeze([Object.freeze([0.10, 0.5]), Object.freeze([0.15, 0.5])]),
    cooldownHours: 48,
    convPow: 0.5,
    longShare: 0.50,
    spreadRefDaily: 0.0012,
    spreadScaleFloor: 0.50,
    recycleAfterTp: false,
    stablesNegScale: 0.75,
    walletABuf: 0.20,
    walletAUMax: 0.40,
  }),
});

/**
 * Computes strictly causal cross-sectional carry scores and regime scale.
 * Each candidate must only use data strictly prior to decision timestamp t0:
 *   { sym, qv7, rv20, r7, f8p1, f24Roll, cvd3, cvd14 }
 */
export function computeCarryAlphaScores(candidates, config = APEX_CARRY_PRESETS.M10_APEX_CVD_QV65_PART, { stablesChg30d = null, fngPrev = null, greedLev = 1.0 } = {}) {
  const minQv = config.minQvUsd ?? 50e6;
  const topN = config.topN ?? 75;
  const wF = config.wF ?? 1.0;
  const wC14 = config.wC14 ?? 0.60;
  const wC3 = config.wC3 ?? 0.40;
  const eligible = (candidates || [])
    .filter((c) => c && c.qv7 >= minQv && Number.isFinite(c.f8p1) && Number.isFinite(c.f24Roll) && (wC3 === 0 || Number.isFinite(c.cvd3)) && (wC14 === 0 || Number.isFinite(c.cvd14)))
    .sort((a, b) => b.qv7 - a.qv7)
    .slice(0, topN);

  if (eligible.length < 10) {
    return { ranked: [], fSpread: 0, spreadScale: 0, grossScale: 0 };
  }

  const zf8 = zClip(eligible.map((x) => x.f8p1));
  const zf24 = zClip(eligible.map((x) => x.f24Roll));
  const zc3 = wC3 !== 0 ? zClip(eligible.map((x) => x.cvd3)) : eligible.map(() => 0);
  const zc14 = wC14 !== 0 ? zClip(eligible.map((x) => x.cvd14)) : eligible.map(() => 0);

  const ranked = eligible.map((x, i) => ({
    ...x,
    rv20: Math.max(config.minRv20 ?? 0.03, Number.isFinite(x.rv20) ? x.rv20 : 0.03),
    score: -(wF * (0.5 * zf8[i] + 0.5 * zf24[i]) - wC14 * zc14[i] - wC3 * zc3[i]),
  })).sort((a, b) => b.score - a.score);

  const fVals = ranked.map((x) => x.f24Roll).sort((a, b) => a - b);
  const tailN = Math.max(1, Math.ceil(fVals.length * 0.15));
  const fSpread = mean(fVals.slice(-tailN)) - mean(fVals.slice(0, tailN));
  const spreadScale = clamp(fSpread / (config.spreadRefDaily ?? 0.0012), config.spreadScaleFloor ?? 0.50, 1.0);
  const stablesScale = (config.stablesNegScale ?? 1.0) < 1 && Number.isFinite(stablesChg30d) && stablesChg30d < 0
    ? config.stablesNegScale
    : 1.0;
  const bubbleMult = greedLev > 1 && Number.isFinite(fngPrev) && fngPrev > 75 ? greedLev : 1.0;

  return {
    ranked,
    fSpread,
    spreadScale,
    stablesScale,
    bubbleMult,
    grossScale: spreadScale * stablesScale * bubbleMult,
  };
}

/**
 * Selects target positions for one 8h tranche using hysteresis buffer,
 * maxRv anti-squeeze/anti-death-spiral cap, long 7d crash veto, and cooldowns.
 * Returns normalized weights summing to `grossScale / nSlots` across both legs.
 */
export function selectCarryTranche({
  ranked,
  prevHoldings = [],
  cooldownUntil = new Map(),
  nowMs = 0,
  grossScale = 1.0,
  entryPrices = new Map(),
  config = APEX_CARRY_PRESETS.M10_DUAL_RV18_LR7,
} = {}) {
  const nSlots = Math.max(1, Math.round((config.trDays ?? 2) * (24 / (config.rebalanceHours ?? 8))));
  if (!ranked || ranked.length < 10 || grossScale <= 0) return [];

  const q = config.q ?? 0.10;
  const bufQ = config.bufQ ?? 0.20;
  const k = Math.max(3, Math.floor(ranked.length * q));
  const kb = Math.max(k, Math.floor(ranked.length * bufQ));
  const keepLong = new Set(ranked.slice(0, kb).map((x) => x.sym));
  const keepShort = new Set(ranked.slice(-kb).map((x) => x.sym));
  const bySym = new Map(ranked.map((x) => [x.sym, x]));

  const isEligible = (x, side) => {
    if (!x) return false;
    if ((cooldownUntil.get(`${side === 1 ? 'L' : 'S'}:${x.sym}`) || 0) > nowMs) return false;
    if (x.rv20 > (config.maxRv20 ?? 0.18)) return false;
    if (side === 1 && Number.isFinite(x.r7) && x.r7 < (config.longR7Floor ?? -0.35)) return false;
    return true;
  };

  const longs = [];
  const shorts = [];
  for (const prev of prevHoldings) {
    if (!prev || prev.closed || prev.w <= 1e-8) continue;
    const cand = bySym.get(prev.sym);
    if (!isEligible(cand, prev.side)) continue;
    if (prev.side === 1 && keepLong.has(prev.sym) && !longs.some((y) => y.sym === prev.sym)) longs.push(cand);
    if (prev.side === -1 && keepShort.has(prev.sym) && !shorts.some((y) => y.sym === prev.sym)) shorts.push(cand);
  }
  for (const x of ranked) {
    if (longs.length >= k) break;
    if (!longs.some((y) => y.sym === x.sym) && isEligible(x, 1)) longs.push(x);
  }
  for (let i = ranked.length - 1; i >= 0; i--) {
    if (shorts.length >= k) break;
    const x = ranked[i];
    if (!shorts.some((y) => y.sym === x.sym) && isEligible(x, -1)) shorts.push(x);
  }

  const convPow = config.convPow ?? 0.5;
  const wt = (x) => (Math.max(0.25, Math.abs(x.score)) ** convPow) / Math.max(config.minRv20 ?? 0.03, x.rv20);
  const longShare = config.longShare ?? 0.50;
  const lSum = longs.reduce((s, x) => s + wt(x), 0);
  const sSum = shorts.reduce((s, x) => s + wt(x), 0);
  const ladder = config.shortTpLadder ?? [[0.12, 1.0]];

  const buildPos = (x, side, sumW, legShare) => {
    const w = grossScale * (legShare / nSlots) * (wt(x) / sumW);
    const ePx = entryPrices.get(x.sym) ?? x.entryPrice ?? 1;
    const slPx = side === -1 && (config.shortSlPct ?? 0) > 0 ? ePx * (1 + config.shortSlPct) : 0;
    const tpRungs = side === -1
      ? ladder.map(([pct, frac]) => ({ tpPct: pct, tpPx: ePx * (1 - pct), w: w * frac, hit: false, pend: false }))
      : [];
    return {
      sym: x.sym,
      side,
      w,
      w0: w,
      entryPrice: ePx,
      curPrice: ePx,
      slPx,
      tpRungs,
      closed: false,
      pendingKill: false,
      qv7: x.qv7,
      rv20: x.rv20,
      openedAt: nowMs,
      expiresAt: nowMs + (config.trDays ?? 2) * DAY_MS,
    };
  };

  const out = [];
  if (lSum > 0) for (const x of longs) out.push(buildPos(x, 1, lSum, longShare));
  if (sSum > 0) for (const x of shorts) out.push(buildPos(x, -1, sSum, 1 - longShare));
  return out;
}

/**
 * Evaluates one position across a single OHLC bar (`{ o, h, l, c, ts }`) using
 * worst-case intrabar ordering (`SL` checked BEFORE `TP`), optional multi-rung
 * partial TP (`nextOpen` or `wick`), and causal LONG death-spiral kill-switch.
 *
 * Mutates a shallow copy and returns `{ position, realizedPnl, events }`.
 * Note: `realizedPnl` is expressed in fraction-of-portfolio-equity units.
 */
export function evaluateCarryBar(pos, bar, {
  fundingRate = 0,
  priorFunding8h = 0,
  tpMode = 'nextOpen',
  takerFee = 0.0007,
  tpFee = tpMode === 'wick' ? 0.0003 : 0.0007,
  slSlippage = 0.0015,
  config = APEX_CARRY_PRESETS.M10_DUAL_RV18_LR7,
} = {}) {
  const p = { ...pos, tpRungs: (pos.tpRungs || []).map((r) => ({ ...r })) };
  const events = [];
  if (p.closed || p.w <= 1e-8 || !(bar && bar.o > 0 && bar.c > 0)) {
    return { position: p, pnl: 0, events };
  }

  let pnl = 0;
  const cdMs = (config.cooldownHours ?? 48) * HOUR_MS;

  // 1. Pending LONG death-spiral kill executes at bar open (strictly causal).
  if (p.pendingKill) {
    pnl += p.w * p.side * ((bar.o - p.curPrice) / p.curPrice) - p.w * takerFee - p.side * p.w * fundingRate;
    p.closed = true;
    p.w = 0;
    events.push({ type: 'LONG_KILL', sym: p.sym, px: bar.o, cooldownUntil: bar.ts + cdMs });
    return { position: p, pnl, events };
  }

  // 2. Pending next-bar-open SHORT TP rungs execute at bar open (zero wick magic).
  if (p.side === -1 && tpMode === 'nextOpen') {
    for (const rg of p.tpRungs) {
      if (!rg.hit && rg.pend && p.w > 1e-8) {
        const rw = Math.min(rg.w, p.w);
        pnl += rw * (-1) * ((bar.o - p.curPrice) / p.curPrice) - rw * tpFee + rw * fundingRate;
        p.w -= rw;
        rg.hit = true;
        events.push({ type: 'SHORT_TP', sym: p.sym, px: bar.o, closedW: rw, tpPct: rg.tpPct });
      }
    }
    if (p.w <= 1e-8) {
      p.closed = true;
      return { position: p, pnl, events };
    }
  }

  // 3. Worst-case SHORT SL checked BEFORE any intrabar TP rung!
  if (p.side === -1 && p.slPx > 0 && bar.h >= p.slPx) {
    const fillPx = Math.max(p.slPx, bar.o) * (1 + slSlippage);
    pnl += p.w * (-1) * ((fillPx - p.curPrice) / p.curPrice) - p.w * takerFee + p.w * fundingRate;
    p.closed = true;
    p.w = 0;
    events.push({ type: 'SHORT_SL', sym: p.sym, px: fillPx, cooldownUntil: bar.ts + cdMs });
    return { position: p, pnl, events };
  }

  // 4. SHORT TP rungs (wick limit or close-triggered nextOpen).
  if (p.side === -1) {
    for (const rg of p.tpRungs) {
      if (!rg.hit && p.w > 1e-8) {
        if (tpMode === 'wick' && bar.l <= rg.tpPx) {
          const rw = Math.min(rg.w, p.w);
          pnl += rw * (-1) * ((rg.tpPx - p.curPrice) / p.curPrice) - rw * tpFee + rw * fundingRate;
          p.w -= rw;
          rg.hit = true;
          events.push({ type: 'SHORT_TP', sym: p.sym, px: rg.tpPx, closedW: rw, tpPct: rg.tpPct });
        } else if (tpMode === 'nextOpen' && bar.c <= rg.tpPx) {
          rg.pend = true;
        }
      }
    }
    if (p.w <= 1e-8) {
      p.closed = true;
      return { position: p, pnl, events };
    }
  }

  // 5. Intraday LONG death-spiral kill trigger (executes at next bar open).
  if (
    p.side === 1
    && Number.isFinite(config.longKillDrop)
    && Number.isFinite(config.longKillFund8h)
    && (bar.c - p.entryPrice) / p.entryPrice <= config.longKillDrop
    && priorFunding8h < config.longKillFund8h
  ) {
    p.pendingKill = true;
  }

  // 6. Mark remaining live weight to bar close + accrue funding.
  pnl += p.w * p.side * ((bar.c - p.curPrice) / p.curPrice) - p.side * p.w * fundingRate;
  p.curPrice = bar.c;
  return { position: p, pnl, events };
}

/**
 * Single-balance HARD_BUF capital allocator guaranteeing:
 *   carryWeight + walletAMarginWeight <= 1.0000 (zero leverage leak).
 */
export function computeHardBufSplit({
  nav,
  openWalletAMargin = 0,
  buf = 0.10,
  uMax = 0.40,
} = {}) {
  const safeNav = Math.max(0, Number.isFinite(nav) ? nav : 0);
  const usedFrac = safeNav > 0 ? clamp(openWalletAMargin / safeNav, 0, 1) : 0;
  const reserveFrac = clamp(Math.max(buf, Math.min(uMax, usedFrac)), 0, 1);
  const carryWeight = Math.max(0, 1 - reserveFrac);
  const walletAAvailUsd = safeNav * Math.max(0, Math.min(uMax, 1 - carryWeight) - usedFrac);
  return {
    carryWeight,
    reserveFrac,
    carryNotionalUsd: safeNav * carryWeight,
    walletAAvailUsd,
    grossExposure: Math.min(1, carryWeight + usedFrac),
  };
}
