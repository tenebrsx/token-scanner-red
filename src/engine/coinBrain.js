/**
 * CoinBrain v1 — Adaptive Per-Coin Contextual Decision Engine (Zero-Lookahead)
 *
 * Unlike one-size-fits-all scanners (e.g. Wallet E), CoinBrain builds a rolling
 * identity for every individual coin from strictly past data:
 *   1. Volatility regime (coin's own 24h vs 7d realized vol -> z-stretched moves)
 *   2. Real order-book friction (`±0.2%` & `±1%` bookDepth -> required edge hurdle)
 *   3. Positioning / hype / squeeze risk (PCVD taker flow, Whale/Retail L/S, OI Δ, basis)
 *   4. Per-coin online memory (decayed win/loss expectancy, squeeze count, adaptive cooldown)
 *   5. Causal online Ridge-SGD expectancy learner trained ONLY on matured outcomes (`exitTs <= ts`)
 *
 * Outputs one of 4 decisions per coin: `LONG` | `SHORT` | `WATCHLIST` | `IGNORE`.
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const safeNum = (v, fb = 0) => (Number.isFinite(v) ? v : fb);

export const COIN_BRAIN_FEATURE_NAMES = [
  'pcvd72h',         // Leveraged taker flow (perp CVD 72h)
  'pcvd14d',         // Multi-week perp taker flow trend
  'whaleRetDiv24h',  // log(topPosLS / globalAcctLS) 24h
  'whaleRetChg24h',  // 24h shift in smart-money vs retail divergence
  'basisZ',          // Standardized (mark - index) perp hype premium
  'oiChg24h',        // 24h OI expansion/flush (%)
  'zRet24h',         // Coin's 24h return normalized by its OWN realized vol
  'zRet72h',         // Coin's 72h return normalized by its OWN realized vol
  'volRatio',        // rv24h / rv7d - 1 (heat / mobility regime)
  'ddFromPeak72h',   // % off 72h high (0 = vertical peak, <0 = stalling/cracking)
  'bookObi1',        // 4h rolling ±1% book imbalance
  'coinMemExp'       // Decayed per-coin historical expectancy ([-1, +1])
];

/**
 * Online Ridge-regularized linear predictor updated strictly on matured trades
 * (`outcome.exitTs <= currentTs`). Never peeks at future bars!
 */
export class OnlineCoinLearner {
  constructor({ dim = COIN_BRAIN_FEATURE_NAMES.length, lr = 0.015, l2 = 0.08, maxWeight = 2.0 } = {}) {
    this.dim = dim;
    this.lr = lr;
    this.l2 = l2;
    this.maxWeight = maxWeight;
    this.weights = new Float64Array(dim);
    this.bias = 0;
    this.updates = 0;
  }

  predictBps(features) {
    let z = this.bias;
    for (let i = 0; i < this.dim; i++) {
      z += this.weights[i] * safeNum(features[i], 0);
    }
    // Map normalized unit prediction to bps (1.0 unit ≈ 300 bps / 3% move)
    return clamp(z * 300, -1500, 1500);
  }

  /**
   * Trains on ONE matured trade outcome.
   * `targetRetPct` is net return signed by direction: (+longRet or -shortRet in %, e.g. +2.5 = +2.5%).
   * We convert to directionless asset return (`signedTarget = dir * targetRetPct`) so
   * positive weight on feature X means "high X predicts price UP".
   */
  update(features, directionSign, targetRetPct) {
    const assetRetPct = clamp(directionSign * targetRetPct, -25, 25);
    const y = assetRetPct / 3.0; // scale so ±3% -> ±1.0
    let pred = this.bias;
    for (let i = 0; i < this.dim; i++) pred += this.weights[i] * safeNum(features[i], 0);
    const err = clamp(y - pred, -4, 4);

    // Effective LR decays gently with sample count for stability (floor 0.25x initial)
    const step = this.lr / Math.sqrt(1 + this.updates * 0.01);
    this.bias = clamp(this.bias + step * err * 0.25, -0.5, 0.5);
    for (let i = 0; i < this.dim; i++) {
      const xi = clamp(safeNum(features[i], 0), -4, 4);
      const grad = err * xi - this.l2 * this.weights[i];
      this.weights[i] = clamp(this.weights[i] + step * grad, -this.maxWeight, this.maxWeight);
    }
    this.updates += 1;
  }

  snapshot() {
    const out = { bias: Number(this.bias.toFixed(4)), updates: this.updates, weights: {} };
    for (let i = 0; i < this.dim; i++) {
      out.weights[COIN_BRAIN_FEATURE_NAMES[i]] = Number(this.weights[i].toFixed(4));
    }
    return out;
  }
}

/**
 * Maintains online per-coin identity & memory:
 *   - Decayed expectancy (separate for LONG & SHORT directions so a coin that rips on shorts
 *     gets flagged without hurting valid longs — fixes Wallet E's PIPPIN/MAGMA blindness!)
 *   - Consecutive loss count & adaptive cooldown timestamp
 *   - Squeeze count (times a short stopped out or surged violently)
 */
export class CoinMemoryBook {
  constructor() {
    this.byCoin = new Map();
  }

  get(symbol) {
    let m = this.byCoin.get(symbol);
    if (!m) {
      m = {
        symbol,
        trades: 0,
        wins: 0,
        longExpEma: 0,
        shortExpEma: 0,
        longLosses: 0,
        shortLosses: 0,
        squeezeCount: 0,
        lastExitTs: 0,
        lastLossSide: null,
        cooldownUntilLong: 0,
        cooldownUntilShort: 0,
        avgCostBpsEma: 15
      };
      this.byCoin.set(symbol, m);
    }
    return m;
  }

  recordOutcome({ symbol, side, netRetPct, costBps = 15, exitTs, wasSqueeze = false, rv24hPct = 5 }) {
    const m = this.get(symbol);
    const alpha = 0.30; // ~5-trade effective half-life
    const normExp = clamp(netRetPct / 4.0, -2, 2);
    m.trades += 1;
    if (netRetPct > 0) m.wins += 1;
    m.avgCostBpsEma = m.avgCostBpsEma * 0.7 + costBps * 0.3;
    m.lastExitTs = exitTs;

    if (side === 'LONG') {
      m.longExpEma = m.longExpEma * (1 - alpha) + normExp * alpha;
      if (netRetPct < 0) {
        m.longLosses += 1;
        m.lastLossSide = 'LONG';
        // Adaptive cooldown: scales with coin's own volatility & consecutive losses (4h..48h)
        const hrs = clamp(4 + m.longLosses * 6 + rv24hPct * 0.35, 4, 48);
        m.cooldownUntilLong = exitTs + hrs * 3_600_000;
      } else {
        m.longLosses = 0;
      }
    } else {
      m.shortExpEma = m.shortExpEma * (1 - alpha) + normExp * alpha;
      if (wasSqueeze) m.squeezeCount += 1;
      if (netRetPct < 0) {
        m.shortLosses += 1;
        m.lastLossSide = 'SHORT';
        const sqBoost = wasSqueeze ? 12 : 0;
        const hrs = clamp(6 + m.shortLosses * 8 + sqBoost + rv24hPct * 0.45, 6, 72);
        m.cooldownUntilShort = exitTs + hrs * 3_600_000;
      } else {
        m.shortLosses = 0;
      }
    }
  }
}

/**
 * Rule-based + Adaptive Contextual CoinBrain decision (used with or without OnlineCoinLearner).
 * Returns `{ action: 'LONG'|'SHORT'|'WATCHLIST'|'IGNORE', score, predBps, netEdgeBps, reasons[], riskScale }`.
 */
export function decideCoinAction({
  symbol,
  features,         // numeric array matching COIN_BRAIN_FEATURE_NAMES
  raw,              // raw readable stats: { rv24hPct, rv7dPct, rtCostBps, ddFromPeakPct, zRet24h, fundRate, obi1, basisBps }
  memory,           // CoinMemoryBook entry
  tsMs,
  learner = null,
  mode = 'full',    // 'full' | 'rules' | 'ml_pure' | 'no_watchlist' | 'no_memory'
  entryEdgeBps = 45 // minimum expected net edge ABOVE real bookDepth RT cost
}) {
  const [
    pcvd72h, pcvd14d, whaleRetDiv, whaleRetChg,
    basisZ, oiChg24h, zRet24h, zRet72h,
    volRatio, ddFromPeak72h, bookObi1
  ] = features;

  const rtCostBps = safeNum(raw?.rtCostBps, 25);
  const rv24hPct = Math.max(1.5, safeNum(raw?.rv24hPct, 5));
  const useMemory = mode !== 'no_memory';
  const useWatchlist = mode !== 'no_watchlist' && mode !== 'ml_pure';
  const reasons = [];

  // Hand-crafted contextual rule score (positive = LONG bias, negative = SHORT bias, normalized ~[-2..+2])
  // Weighted toward empirically verified multi-day predictors (PCVD + Whale/Retail Div)
  // rather than noisy 15m reversals or blind Wallet E funding-chasing!
  const flowEdge = clamp(pcvd72h * 0.55 + pcvd14d * 0.75, -1.8, 1.8);
  const smartMoneyEdge = clamp(whaleRetDiv * 0.85 + whaleRetChg * 0.35, -1.8, 1.8);
  const heatPenalty = zRet24h > 2.2 ? -0.35 : zRet24h < -2.2 ? 0.25 : 0; // don't chase vertical extremes
  const ruleUnit = flowEdge * 0.55 + smartMoneyEdge * 0.65 + heatPenalty * 0.30;
  const ruleBps = ruleUnit * 220;

  let predBps = ruleBps;
  if (learner && mode === 'ml_pure') {
    predBps = learner.updates >= 40 ? learner.predictBps(features) : ruleBps * 0.5;
  } else if (learner && mode === 'full') {
    // Blend prior rules with online ML smoothly as matured samples accumulate (up to 60% ML at 250+ trades)
    const mlWt = clamp(learner.updates / 350, 0, 0.60);
    predBps = ruleBps * (1 - mlWt) + learner.predictBps(features) * mlWt;
  }

  // Per-coin adaptive memory adjustment (penalizes directions that repeatedly failed on THIS coin)
  if (useMemory && memory) {
    if (predBps > 0 && memory.longExpEma < -0.25) {
      predBps *= clamp(1 + memory.longExpEma * 0.6, 0.35, 1);
      reasons.push(`coin long mem ${memory.longExpEma.toFixed(2)}`);
    } else if (predBps < 0 && memory.shortExpEma < -0.25) {
      predBps *= clamp(1 + memory.shortExpEma * 0.6, 0.35, 1);
      reasons.push(`coin short mem ${memory.shortExpEma.toFixed(2)}`);
    }
  }

  // Net edge AFTER this coin's real bookDepth round-trip friction
  const netEdgeBps = Math.abs(predBps) - rtCostBps;
  const side = predBps >= 0 ? 'LONG' : 'SHORT';

  // Hard sanity / Watchlist deferral gates (solves MAGMA/PIPPIN blind shorting!)
  let deferToWatchlist = false;
  if (useWatchlist) {
    // 1. Don't blind-short a vertical blow-off still hugging its 72h high on surging OI & hype basis!
    if (side === 'SHORT' && ddFromPeak72h > -0.15 && (zRet24h >= 1.5 || oiChg24h >= 0.6 || basisZ >= 1.2)) {
      deferToWatchlist = true;
      reasons.push('vertical pump hugging peak — watch for crack');
    }
    // 2. Don't short deep negative funding / squeeze regime (respects Wallet E's good veto!)
    if (side === 'SHORT' && safeNum(raw?.fundRate, 0) <= -0.0015) {
      deferToWatchlist = true;
      reasons.push(`squeeze funding ${(raw.fundRate * 100).toFixed(3)}%`);
    }
    // 3. Don't knife-catch a vertical crash on collapsing taker flow (unless smart money diverging bullish)
    if (side === 'LONG' && zRet24h <= -2.0 && pcvd72h < -0.4 && whaleRetDiv < 0.2) {
      deferToWatchlist = true;
      reasons.push('falling knife w/ bearish flow');
    }
    // 4. Per-coin directional cooldown after repeated loss / squeeze on THIS coin
    if (useMemory && memory) {
      if (side === 'SHORT' && memory.cooldownUntilShort > tsMs) {
        deferToWatchlist = true;
        reasons.push(`adaptive short cooldown (${Math.ceil((memory.cooldownUntilShort - tsMs) / 3_600_000)}h)`);
      }
      if (side === 'LONG' && memory.cooldownUntilLong > tsMs) {
        deferToWatchlist = true;
        reasons.push(`adaptive long cooldown (${Math.ceil((memory.cooldownUntilLong - tsMs) / 3_600_000)}h)`);
      }
    }
    // 5. High-mobility thin-book caution (volatility explosion > 2.2x coin's own 7d baseline AND costly book)
    if (volRatio > 1.2 && rtCostBps > 35 && netEdgeBps < entryEdgeBps * 1.6) {
      deferToWatchlist = true;
      reasons.push(`spike vol + thin book (${rtCostBps.toFixed(0)}bp RT)`);
    }
  } else if (useMemory && memory) {
    if (side === 'SHORT' && memory.cooldownUntilShort > tsMs) {
      return { action: 'IGNORE', side, predBps, netEdgeBps, reasons: ['short cooldown'], riskScale: 0 };
    }
    if (side === 'LONG' && memory.cooldownUntilLong > tsMs) {
      return { action: 'IGNORE', side, predBps, netEdgeBps, reasons: ['long cooldown'], riskScale: 0 };
    }
  }

  // Inverse-volatility sizing scale relative to 5%/day reference coin (clamped [0.35, 1.35])
  const riskScale = clamp(5.0 / rv24hPct, 0.35, 1.35);

  if (netEdgeBps < entryEdgeBps) {
    return {
      action: netEdgeBps >= entryEdgeBps * 0.35 ? 'WATCHLIST' : 'IGNORE',
      side,
      predBps: Number(predBps.toFixed(1)),
      netEdgeBps: Number(netEdgeBps.toFixed(1)),
      reasons: reasons.length ? reasons : [`edge ${Math.abs(predBps).toFixed(0)}bp < cost+hurdle ${(rtCostBps + entryEdgeBps).toFixed(0)}bp`],
      riskScale: Number(riskScale.toFixed(2))
    };
  }

  if (deferToWatchlist) {
    return {
      action: 'WATCHLIST',
      side,
      predBps: Number(predBps.toFixed(1)),
      netEdgeBps: Number(netEdgeBps.toFixed(1)),
      reasons,
      riskScale: Number(riskScale.toFixed(2))
    };
  }

  return {
    action: side,
    side,
    predBps: Number(predBps.toFixed(1)),
    netEdgeBps: Number(netEdgeBps.toFixed(1)),
    reasons: reasons.length ? reasons : [`strong net edge +${netEdgeBps.toFixed(0)}bp`],
    riskScale: Number(riskScale.toFixed(2))
  };
}
