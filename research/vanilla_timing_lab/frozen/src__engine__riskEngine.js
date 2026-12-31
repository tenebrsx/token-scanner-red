/**
 * Centralized Read-Only Risk Engine & Open-Position Risk Radar v2 (Paper-Only / Zero Mutations)
 *
 * Calibrated strictly against Phase 56 / 56B 7Y zero-survivorship data (756 crypto perps, 2020-2026):
 *   - VT 12-25%/yr REJECTED as active multiplier (cut terminal wealth $1.26M -> $188K at VT 15%,
 *     SR 2.77 -> 2.61, Cal 4.18 -> 2.96, 339 whipsaws) -> downgraded to advisory-only telemetry.
 *   - DD-Brake hysteresis 12%/6% -> 0.6x KEPT (highest 7Y Calmar 4.64 vs 4.18 base, DD 24.3% -> 19.7%).
 *   - Single-coin caps recalibrated from 12%/20% (warned 46.5% / blocked 13.5% of days with 0% DD cut)
 *     to 25% warn (P95 = 25.2%) / 35% block (>P99 = 33.9%).
 *   - DailyLoss -5% brake / -10% halt KEPT (0 Sharpe drag: SR 2.77 -> 2.77).
 *
 * v2 Executioner fixes over draft 1:
 *   1. Full `dislocatedSymbols[]` stored separately from `.slice(0, 40)` UI list (closes #41-#79 bypass).
 *   2. Strict NaN/Infinity/symbol input guard BEFORE `isRiskReducing` shortcut in `evaluateRiskGate`.
 *   3. `venue_concentration` veto in `evaluateRiskGate` (blocks piling more risk onto >70% venue).
 *   4. Virtual `longCloseSlPct: 50%` stop on LONG P1 legs lacking `stopPrice` + C1/C3 & T1 Radar rows.
 *   5. `BETA_BLIND` detection (catches single-venue outage blinding betas & BTC_VOL_CAP!),
 *      `fundingCoveragePct`, `ILLIQUID` tag, live intraday DD via `lastSleeveEq`, and 4-scenario `stressMatrix`.
 *
 * Zero HTTP calls, zero API keys, zero wallet mutations.
 */
import { isExcludedResMomSymbol } from '../backtest/shadowWalletResMom.js';

export const RISK_STATES = Object.freeze({
  NORMAL: 'NORMAL',
  CAUTION: 'CAUTION',
  BRAKE: 'BRAKE',
  HALT: 'HALT'
});

const STATE_RANK = { NORMAL: 0, CAUTION: 1, BRAKE: 2, HALT: 3 };
const CORE_VENUES = ['gate', 'okx', 'bitget', 'mexc'];

export const DEFAULT_RISK_LIMITS = Object.freeze({
  maxGrossFrac: 1.0001,
  maxSingleCoinWarnFrac: 0.25,
  maxSingleCoinBlockFrac: 0.35,
  maxSingleVenueWarnFrac: 0.50,
  maxSingleVenueBrakeFrac: 0.70,
  ddBrakeEnterPct: 12,
  ddBrakeExitPct: 6,
  ddBrakeScale: 0.60,
  volTargetAnnPct: 25, // Advisory-only (NOT multiplied into recommendedRiskScale per Phase 56 7Y proof)
  volTargetMinDays: 14,
  dailyLossBrakePct: -5.0,
  dailyLossHaltPct: -10.0,
  staleP1WarnMin: 30,
  staleP1HaltMin: 60,
  minHealthyVenues: 2,
  maxTurnover24hFrac: 0.50,
  slProximityWarnPct: 15,
  longCloseSlPct: 50,
  venueConcMinGrossFrac: 0.20
});

const finiteNum = (v, fb = 0) => (Number.isFinite(Number(v)) ? Number(v) : fb);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};

function escalate(cur, next) {
  return STATE_RANK[next] > STATE_RANK[cur] ? next : cur;
}

function calcDistToSlPct(direction, livePrice, stopPrice) {
  if (!(livePrice > 0) || !(stopPrice > 0)) return null;
  const raw = direction === 'SHORT'
    ? ((stopPrice - livePrice) / livePrice) * 100
    : ((livePrice - stopPrice) / livePrice) * 100;
  return Number(raw.toFixed(2));
}

function isNonCryptoRiskSymbol(symbol) {
  const s = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s === 'BTCUSDT') return false; // ResMom excludes BTC as benchmark; Risk Engine must allow BTC!
  return isExcludedResMomSymbol(s);
}

function isVenueHealthy(entry) {
  if (!entry) return false;
  const s = String(entry.status || '').toLowerCase();
  return s !== 'blocked' && s !== 'cooldown' && s !== 'down' && s !== 'error';
}

function estimateLiveEquityUsd(bk, p1, t1, c1, eq, effP1W, effT1W, effCW, p1SleeveIds, p1Weights) {
  const last = bk?.lastSleeveEq;
  if (!last || !(eq > 0)) return { liveEquityEstUsd: eq, intradayDeltaPct: 0 };
  let totalDeltaFrac = 0;

  if (effP1W > 0) {
    const p1Sub = last.p1Sub || null;
    if (p1Sub && typeof p1Sub === 'object') {
      for (let i = 0; i < p1SleeveIds.length; i++) {
        const sid = p1SleeveIds[i];
        const prevEq = Number(p1Sub[sid]);
        const curEq = Number(p1?.sleeves?.[sid]?.equity);
        if (prevEq > 0 && curEq > 0) {
          totalDeltaFrac += effP1W * finiteNum(p1Weights[i], 0) * ((curEq - prevEq) / prevEq);
        }
      }
    } else if (Number(last.p1) > 0) {
      let wSum = 0;
      let curBlend = 0;
      for (let i = 0; i < p1SleeveIds.length; i++) {
        const w = finiteNum(p1Weights[i], 0);
        const curEq = Number(p1?.sleeves?.[p1SleeveIds[i]]?.equity);
        if (w > 0 && curEq > 0) { curBlend += w * curEq; wSum += w; }
      }
      if (wSum > 0) {
        totalDeltaFrac += effP1W * ((curBlend / wSum - Number(last.p1)) / Number(last.p1));
      }
    }
  }

  if (effT1W > 0 && Number(last.t1) > 0 && Number(t1?.equity) > 0) {
    totalDeltaFrac += effT1W * ((Number(t1.equity) - Number(last.t1)) / Number(last.t1));
  }
  const casId = bk?.cascadeBook || 'C3';
  const curCasEq = Number(c1?.books?.[casId]?.equity);
  if (effCW > 0 && Number(last.c3) > 0 && curCasEq > 0) {
    totalDeltaFrac += effCW * ((curCasEq - Number(last.c3)) / Number(last.c3));
  }

  const liveEquityEstUsd = Math.max(0, eq * (1 + totalDeltaFrac));
  return {
    liveEquityEstUsd: Number(liveEquityEstUsd.toFixed(2)),
    intradayDeltaPct: Number((totalDeltaFrac * 100).toFixed(3))
  };
}

function buildStressMatrix({ eq, grossUsd, coinLegsForStress, venueShares, betaBlind = false }) {
  const safeEq = Math.max(1, eq);

  // 1. Correlated crash: BTC -15%, alts -25% * max(0.5, beta), clamped [-60%, +10%]
  let btcCrashPnl = 0;
  for (const l of coinLegsForStress) {
    const beta = Math.max(0.5, Math.min(2.5, finiteNum(l.beta, 1)));
    const move = Math.max(-0.60, Math.min(0.10, -0.25 * beta));
    btcCrashPnl += l.signedUsd * move;
  }

  // 2. Idiosyncratic short squeeze: top 3 largest SHORT coins surge +40% (longs flat)
  const shortByCoin = new Map();
  for (const l of coinLegsForStress) {
    if (l.signedUsd < 0) shortByCoin.set(l.symbol, (shortByCoin.get(l.symbol) || 0) + Math.abs(l.signedUsd));
  }
  const top3ShortsUsd = [...shortByCoin.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const shortSqueezePnl = -top3ShortsUsd * 0.40;

  // 3. Largest venue frozen / ADL / 10% emergency cross-venue unwind cost on frozen notional
  const topVenue = venueShares[0] || { venue: 'none', usd: 0, frac: 0 };
  const venueFrozenPctOfEq = (topVenue.usd / safeEq) * 100;
  const venueFreezeHaircutUsd = -topVenue.usd * 0.10;

  // 4. Adverse funding shock: -50 bp/day across entire gross exposure for 7 consecutive days
  const fundShock7dUsd = -grossUsd * 0.005 * 7;

  const mk = (id, label, pnlUsd, note = '') => ({
    id,
    label,
    pnlUsd: Number(pnlUsd.toFixed(2)),
    impactPct: Number(((pnlUsd / safeEq) * 100).toFixed(2)),
    note
  });

  const scenarios = [
    mk('btcCrash15', 'BTC -15% / alts -25%', btcCrashPnl, betaBlind ? 'BLIND: betas=1.0 (awaiting UTC rotation)' : 'Beta-scaled correlation-1 crash'),
    mk('shortSqueezeTop3_40', 'Top 3 shorts +40%', shortSqueezePnl, top3ShortsUsd > 0 ? `$${top3ShortsUsd.toFixed(0)} short cluster` : 'No short exposure'),
    mk('largestVenueFrozen', `${topVenue.venue} frozen (10% cost)`, venueFreezeHaircutUsd, `${venueFrozenPctOfEq.toFixed(1)}% of equity on ${topVenue.venue}`),
    mk('fundingShock50bp7d', 'Adverse fund 50 bp/d x7', fundShock7dUsd, 'All legs pay 50 bp/d simultaneously')
  ];
  const worstStressLossPct = Number(Math.min(0, ...scenarios.map((s) => s.impactPct)).toFixed(2));
  return { scenarios, worstStressLossPct };
}

/**
 * Pure snapshot evaluator across U1, P1, C1/C3, T1, optional A-E scorecards, and providerHealth.
 */
export function buildRiskSnapshot({
  u1 = null,
  p1 = null,
  c1 = null,
  t1 = null,
  walletsAE = null,
  providerHealth = [],
  bookId = 'U1_SUPER_X2',
  limits = {},
  prevBrakeActive = false,
  nowMs = Date.now()
} = {}) {
  const lim = { ...DEFAULT_RISK_LIMITS, ...limits };
  const chosenId = u1?.books?.[bookId] ? bookId : (u1?.primaryBook || 'U1_SUPER_X2');
  const bk = u1?.books?.[chosenId] || null;
  const eq = Math.max(0, finiteNum(bk?.equity, 10_000));
  const scale = finiteNum(bk?.lastScale, 1);
  const weights = bk?.weights || { p1: 1, t1: 0, c3: 0, cash: 0 };
  const effP1W = finiteNum(weights.p1, 0) * scale;
  const effT1W = finiteNum(weights.t1, 0) * scale;
  const effCW = finiteNum(weights.c3, 0) * scale;

  let state = RISK_STATES.NORMAL;
  const triggers = [];
  const checks = [];
  const addTrigger = (sev, code, message) => {
    state = escalate(state, sev);
    triggers.push({ severity: sev, code, message });
  };

  // --- 1. Aggregate U1 book exposure (by coin, by venue, signed beta, bad-value guard) ---
  const coinNet = new Map();
  const coinMeta = new Map();
  const venueGross = new Map();
  const coinLegsForStress = [];
  let badLegCount = 0;
  let betaNum = 0;
  let p1LegCount = 0;
  let betaOneCount = 0;
  let nonZeroFundLegs = 0;

  const dislocList = Array.isArray(p1?.dislocations) ? p1.dislocations : [];
  const dislocBySym = new Map();
  for (const d of dislocList) {
    if (d?.symbol) dislocBySym.set(d.symbol, d);
  }
  const perpDislocSyms = new Set(
    dislocList
      .filter((d) => Array.isArray(d?.outliers) && d.outliers.some((o) => o?.venue && o.venue !== 'spot'))
      .map((d) => String(d.symbol).toUpperCase())
  );
  const dislocatedSymbols = [...perpDislocSyms].sort();

  const addExposure = (sym, signedUsd, venue, beta = 1) => {
    if (!sym || !Number.isFinite(signedUsd) || !Number.isFinite(beta)) {
      badLegCount++;
      return;
    }
    if (Math.abs(signedUsd) < 0.01) return;
    const v = String(venue || 'unknown').toLowerCase();
    const sUp = String(sym).toUpperCase();
    coinNet.set(sUp, (coinNet.get(sUp) || 0) + signedUsd);
    const prevM = coinMeta.get(sUp);
    if (!prevM || Math.abs(signedUsd) > prevM.absUsd) coinMeta.set(sUp, { venue: v, absUsd: Math.abs(signedUsd) });
    venueGross.set(v, (venueGross.get(v) || 0) + Math.abs(signedUsd));
    betaNum += signedUsd * beta;
    coinLegsForStress.push({ symbol: sUp, signedUsd, beta, venue: v });
  };

  const p1SleeveIds = Array.isArray(bk?.p1Sleeves) && bk.p1Sleeves.length
    ? bk.p1Sleeves
    : ['P1_CLV_7T_V2', 'P1_FAST_3T_V2'];
  const p1Weights = Array.isArray(bk?.p1Weights) && bk.p1Weights.length === p1SleeveIds.length
    ? bk.p1Weights
    : p1SleeveIds.map(() => 1 / p1SleeveIds.length);

  const radarRaw = [];
  const seenP1Radar = new Set();

  for (let idx = 0; idx < p1SleeveIds.length; idx++) {
    const sid = p1SleeveIds[idx];
    const sl = p1?.sleeves?.[sid];
    if (!sl || !Array.isArray(sl.openLegs)) continue;
    const slEq = Math.max(1, finiteNum(sl.equity, 10_000));
    const share = effP1W * finiteNum(p1Weights[idx], 0);
    for (const l of sl.openLegs) {
      const lp = Number(l?.lastPrice);
      const ep = Number(l?.entryPrice);
      const rawNot = Number(l?.notionalUsd);
      if (!(rawNot >= 0) || !Number.isFinite(lp) || lp <= 0 || !Number.isFinite(ep) || ep <= 0) {
        badLegCount++;
        continue;
      }
      const legBeta = finiteNum(l.beta, 1);
      p1LegCount++;
      if (legBeta === 1) betaOneCount++;
      const fundRatePct = finiteNum(l.lastFundRatePct, 0);
      if (fundRatePct !== 0) nonZeroFundLegs++;

      const scaledUsd = eq > 0 ? (rawNot / slEq) * eq * share : 0;
      const signed = l.direction === 'SHORT' ? -scaledUsd : scaledUsd;
      addExposure(l.symbol, signed, l.source, legBeta);

      const sUp = String(l.symbol || '').toUpperCase();
      if (!seenP1Radar.has(`${sid}:${sUp}:${l.direction}`) && scaledUsd >= 1) {
        seenP1Radar.add(`${sid}:${sUp}:${l.direction}`);
        const rawStop = Number(l.stopPrice);
        const stopIsVirtual = !(rawStop > 0) && l.direction === 'LONG';
        const effStop = rawStop > 0
          ? rawStop
          : (stopIsVirtual ? Number((ep * (1 - lim.longCloseSlPct / 100)).toPrecision(6)) : null);
        const distToSlPct = calcDistToSlPct(l.direction, lp, effStop);
        const signedFundPerDayPct = l.direction === 'SHORT' ? fundRatePct * 3 : -fundRatePct * 3;
        const dailyFundingUsd = Number(((scaledUsd * signedFundPerDayPct) / 100).toFixed(2));
        const disloc = dislocBySym.get(l.symbol) || dislocBySym.get(sUp) || null;
        const nonCryptoLeak = isNonCryptoRiskSymbol(sUp);
        const illiquid = l?.exec?.liquidityGrade === 'ILLIQUID_WARN';
        const flags = [];
        if (nonCryptoLeak) flags.push('STOCK_PERP');
        if (perpDislocSyms.has(sUp)) flags.push('PERP_DISLOC');
        else if (disloc) flags.push('SPOT_DISLOC');
        if (distToSlPct != null && distToSlPct <= lim.slProximityWarnPct) flags.push('NEAR_SL');
        if (dailyFundingUsd <= -0.5) flags.push('FUND_DRAIN');
        if (illiquid) flags.push('ILLIQUID');
        radarRaw.push({
          wallet: sid,
          symbol: sUp,
          direction: l.direction,
          venue: String(l.source || 'auto').toLowerCase(),
          notionalUsd: Number(scaledUsd.toFixed(2)),
          entryPrice: ep,
          livePrice: lp,
          stopPrice: effStop,
          stopIsVirtual,
          distToSlPct,
          unrealizedPct: finiteNum(l.unrealizedPct, 0),
          dailyFundingUsd,
          fundRatePct,
          rv20Pct: l.rv20Pct ?? null,
          nonCryptoLeak,
          dislocPct: disloc?.maxDevPct ?? null,
          liquidityGrade: l?.exec?.liquidityGrade || null,
          flags
        });
      }
    }
  }

  // Cascade slice (C1 / C3 active episodes)
  const casId = bk?.cascadeBook || 'C3';
  const casEp = c1?.books?.[casId]?.activeEpisode;
  if (effCW > 0 && casEp && Array.isArray(casEp.legs)) {
    const legDen = Math.max(casEp.legCount || 0, casEp.legs.length, 1);
    const perLegUsd = (eq * effCW) / legDen;
    for (const l of casEp.legs) {
      if (l?.closed || !l?.symbol) continue;
      const sUp = String(l.symbol).toUpperCase();
      const v = String(l.source || casEp.source || 'gate').toLowerCase();
      const lp = Number(l.lastPrice || 0);
      const openTr = Array.isArray(l.tranches) ? l.tranches.filter((t) => t?.status === 'OPEN' && t.entryPrice > 0) : [];
      const openFrac = openTr.reduce((s, t) => s + finiteNum(t.frac, 0), 0) || 1;
      const legUsd = perLegUsd * openFrac;
      addExposure(sUp, legUsd, v, 1.2);
      if (lp > 0 && legUsd >= 1) {
        const ep = openTr.length
          ? openTr.reduce((s, t) => s + Number(t.entryPrice) * finiteNum(t.frac, 0), 0) / openFrac
          : lp;
        const uPct = ep > 0 ? ((lp - ep) / ep) * 100 : 0;
        const nonCryptoLeak = isNonCryptoRiskSymbol(sUp);
        const disloc = dislocBySym.get(sUp) || null;
        const flags = [];
        if (nonCryptoLeak) flags.push('STOCK_PERP');
        if (perpDislocSyms.has(sUp)) flags.push('PERP_DISLOC');
        radarRaw.push({
          wallet: casId,
          symbol: sUp,
          direction: 'LONG',
          venue: v,
          notionalUsd: Number(legUsd.toFixed(2)),
          entryPrice: ep,
          livePrice: lp,
          stopPrice: null,
          stopIsVirtual: false,
          distToSlPct: null,
          unrealizedPct: Number(uPct.toFixed(2)),
          dailyFundingUsd: 0,
          fundRatePct: null,
          rv20Pct: null,
          nonCryptoLeak,
          dislocPct: disloc?.maxDevPct ?? null,
          liquidityGrade: null,
          flags
        });
      }
    }
  }

  // Trend slice (T1)
  if (effT1W > 0 && t1?.positions && typeof t1.positions === 'object') {
    for (const [sym, p] of Object.entries(t1.positions)) {
      const wt = finiteNum(p?.weight, 0);
      if (wt <= 0) continue;
      const sUp = String(sym).toUpperCase();
      const v = String(p?.source || 'gate').toLowerCase();
      const legUsd = eq * effT1W * wt;
      addExposure(sUp, legUsd, v, 1.0);
      const lp = Number(p?.livePrice || p?.entryPrice || 0);
      const ep = Number(p?.entryPrice || lp || 0);
      if (legUsd >= 1 && lp > 0) {
        const uPct = ep > 0 ? ((lp - ep) / ep) * 100 : 0;
        const nonCryptoLeak = isNonCryptoRiskSymbol(sUp);
        const disloc = dislocBySym.get(sUp) || null;
        const flags = [];
        if (nonCryptoLeak) flags.push('STOCK_PERP');
        if (perpDislocSyms.has(sUp)) flags.push('PERP_DISLOC');
        radarRaw.push({
          wallet: 'T1',
          symbol: sUp,
          direction: 'LONG',
          venue: v,
          notionalUsd: Number(legUsd.toFixed(2)),
          entryPrice: ep,
          livePrice: lp,
          stopPrice: null,
          stopIsVirtual: false,
          distToSlPct: null,
          unrealizedPct: Number(uPct.toFixed(2)),
          dailyFundingUsd: 0,
          fundRatePct: null,
          rv20Pct: null,
          nonCryptoLeak,
          dislocPct: disloc?.maxDevPct ?? null,
          liquidityGrade: null,
          flags
        });
      }
    }
  }

  // Scan optional A-E wallets strictly for Open-Position Risk Radar & stock-perp leak audit
  if (walletsAE && typeof walletsAE === 'object') {
    for (const [wName, card] of Object.entries(walletsAE)) {
      for (const t of card?.openTrades || []) {
        const lp = Number(t?.lastPrice ?? t?.entryPrice);
        const ep = Number(t?.entryPrice);
        const sl = Number(t?.stopLoss);
        if (!t?.symbol || !(lp > 0) || !(ep > 0)) continue;
        const sUp = String(t.symbol).toUpperCase();
        const distToSlPct = calcDistToSlPct(t.direction, lp, sl);
        const nonCryptoLeak = isNonCryptoRiskSymbol(sUp);
        const disloc = dislocBySym.get(sUp) || null;
        const flags = [];
        if (nonCryptoLeak) flags.push('STOCK_PERP');
        if (perpDislocSyms.has(sUp)) flags.push('PERP_DISLOC');
        if (distToSlPct != null && distToSlPct <= 3.0) flags.push('NEAR_SL');
        if (finiteNum(t.leverage, 1) >= 5) flags.push('HIGH_LEV');
        radarRaw.push({
          wallet: wName,
          symbol: sUp,
          direction: t.direction || 'UNKNOWN',
          venue: String(t.exchange || 'auto').toLowerCase(),
          notionalUsd: Number(finiteNum(t.notionalUsd, 0).toFixed(2)),
          entryPrice: ep,
          livePrice: lp,
          stopPrice: sl > 0 ? sl : null,
          stopIsVirtual: false,
          distToSlPct,
          unrealizedPct: finiteNum(t.unrealizedPnlPct, 0),
          dailyFundingUsd: 0,
          fundRatePct: null,
          rv20Pct: null,
          nonCryptoLeak,
          dislocPct: disloc?.maxDevPct ?? null,
          liquidityGrade: null,
          flags
        });
      }
    }
  }

  // Compute net/gross/concentration metrics
  let longUsd = 0, shortUsd = 0;
  const topCoins = [];
  for (const [sym, netUsd] of coinNet.entries()) {
    if (Math.abs(netUsd) < 0.01) continue;
    if (netUsd > 0) longUsd += netUsd; else shortUsd += Math.abs(netUsd);
    topCoins.push({
      symbol: sym,
      signedUsd: Number(netUsd.toFixed(2)),
      absUsd: Number(Math.abs(netUsd).toFixed(2)),
      frac: eq > 0 ? Number((Math.abs(netUsd) / eq).toFixed(4)) : 0,
      venue: coinMeta.get(sym)?.venue || 'unknown'
    });
  }
  topCoins.sort((a, b) => b.absUsd - a.absUsd);
  const grossUsd = longUsd + shortUsd;
  const netUsd = longUsd - shortUsd;
  const grossFrac = eq > 0 ? grossUsd / eq : 0;
  const netBeta = eq > 0 ? betaNum / eq : 0;
  const maxCoinFrac = topCoins[0]?.frac || 0;

  const totalVenueGross = [...venueGross.values()].reduce((s, x) => s + x, 0);
  const venueShares = [...venueGross.entries()]
    .map(([venue, usd]) => ({
      venue,
      usd: Number(usd.toFixed(2)),
      frac: totalVenueGross > 0 ? Number((usd / totalVenueGross).toFixed(4)) : 0
    }))
    .sort((a, b) => b.usd - a.usd);
  const maxVenueFrac = venueShares[0]?.frac || 0;

  // --- 2. Evaluate circuit-breaker rules ---
  if (badLegCount > 0) {
    addTrigger(RISK_STATES.HALT, 'BAD_LEG_DATA', `${badLegCount} open leg(s) have NaN/zero price or notional`);
  }
  checks.push({ name: 'data_integrity', status: badLegCount > 0 ? 'HALT' : 'PASS', detail: `${badLegCount} corrupt legs` });

  if (grossFrac > lim.maxGrossFrac) {
    addTrigger(RISK_STATES.HALT, 'GROSS_CAP_EXCEEDED', `Gross ${grossFrac.toFixed(4)}x exceeds ${lim.maxGrossFrac.toFixed(4)}x cap`);
  }
  checks.push({ name: 'gross_leverage', status: grossFrac > lim.maxGrossFrac ? 'HALT' : 'PASS', detail: `${grossFrac.toFixed(4)}x vs ${lim.maxGrossFrac.toFixed(4)}x` });

  const p1AgeMin = p1?.lastRefreshAt ? (nowMs - Date.parse(p1.lastRefreshAt)) / 60_000 : null;
  let freshStatus = 'PASS';
  if (!p1 || p1.lastError || p1AgeMin == null || p1AgeMin > lim.staleP1HaltMin) {
    freshStatus = 'HALT';
    addTrigger(RISK_STATES.HALT, 'P1_STALE_OR_ERROR', p1?.lastError ? `P1 error: ${p1.lastError}` : `P1 age ${p1AgeMin != null ? `${p1AgeMin.toFixed(1)}m` : 'missing'}`);
  } else if (p1AgeMin > lim.staleP1WarnMin) {
    freshStatus = 'CAUTION';
    addTrigger(RISK_STATES.CAUTION, 'P1_AGING', `P1 snapshot is ${p1AgeMin.toFixed(1)}m old`);
  }
  checks.push({ name: 'snapshot_freshness', status: freshStatus, detail: p1AgeMin != null ? `P1 ${p1AgeMin.toFixed(1)}m` : 'missing' });

  // Beta model & BTC close feed health (caught real Gate-outage blind spot!)
  const btcSource = p1?.lastCoverage?.btcSource || null;
  const betaBlind = btcSource === 'none' || (p1LegCount >= 10 && betaOneCount === p1LegCount);
  if (betaBlind) {
    addTrigger(RISK_STATES.CAUTION, 'BETA_BLIND', btcSource === 'none'
      ? 'BTC daily candle feed unavailable; betas and BTC_VOL_CAP blind'
      : `All ${p1LegCount} P1 legs stuck at beta=1.0 (btcCloses missing)`);
  }
  checks.push({
    name: 'beta_model',
    status: betaBlind ? 'CAUTION' : 'PASS',
    detail: betaBlind ? `blind (${betaOneCount}/${p1LegCount} at 1.0)` : (btcSource ? `${btcSource} (${betaOneCount}/${p1LegCount} at 1.0)` : `${p1LegCount - betaOneCount}/${p1LegCount} fitted`)
  });

  // Funding coverage health
  const fundingCoveragePct = p1LegCount > 0 ? Number(((nonZeroFundLegs / p1LegCount) * 100).toFixed(1)) : 100;
  checks.push({
    name: 'funding_coverage',
    status: p1LegCount >= 6 && fundingCoveragePct < 50 ? 'CAUTION' : 'PASS',
    detail: p1LegCount > 0 ? `${nonZeroFundLegs}/${p1LegCount} (${fundingCoveragePct}%)` : 'flat'
  });

  // Exchange venue health
  const healthMap = new Map((Array.isArray(providerHealth) ? providerHealth : []).map((h) => [String(h.id || '').toLowerCase(), h]));
  const coreStatuses = CORE_VENUES.map((id) => ({
    id,
    status: healthMap.get(id)?.status || 'unknown',
    healthy: isVenueHealthy(healthMap.get(id))
  }));
  const healthyCount = coreStatuses.filter((v) => v.healthy).length;
  const knownCount = coreStatuses.filter((v) => v.status !== 'unknown').length;
  let venueStatus = 'PASS';
  if (knownCount >= 2 && healthyCount < lim.minHealthyVenues) {
    venueStatus = 'BRAKE';
    addTrigger(RISK_STATES.BRAKE, 'VENUES_DEGRADED', `Only ${healthyCount}/${CORE_VENUES.length} core venues healthy`);
  } else if (knownCount >= 2 && healthyCount < CORE_VENUES.length) {
    venueStatus = 'CAUTION';
    addTrigger(RISK_STATES.CAUTION, 'VENUE_WARN', `${healthyCount}/${CORE_VENUES.length} core venues healthy`);
  }
  checks.push({ name: 'venue_mesh', status: venueStatus, detail: knownCount ? `${healthyCount}/${CORE_VENUES.length} healthy` : 'unprobed' });

  // Concentration checks (Phase 56B calibrated: 25% warn [P95], 35% brake [>P99])
  let coinStatus = 'PASS';
  if (maxCoinFrac > lim.maxSingleCoinBlockFrac) {
    coinStatus = 'BRAKE';
    addTrigger(RISK_STATES.BRAKE, 'SINGLE_COIN_CONCENTRATION', `${topCoins[0]?.symbol} at ${(maxCoinFrac * 100).toFixed(1)}% (> ${(lim.maxSingleCoinBlockFrac * 100).toFixed(0)}%)`);
  } else if (maxCoinFrac > lim.maxSingleCoinWarnFrac) {
    coinStatus = 'CAUTION';
    addTrigger(RISK_STATES.CAUTION, 'SINGLE_COIN_WARN', `${topCoins[0]?.symbol} at ${(maxCoinFrac * 100).toFixed(1)}%`);
  }
  checks.push({ name: 'coin_concentration', status: coinStatus, detail: topCoins[0] ? `${topCoins[0].symbol} ${(maxCoinFrac * 100).toFixed(1)}%` : 'flat' });

  let vConcStatus = 'PASS';
  if (totalVenueGross > 0 && maxVenueFrac > lim.maxSingleVenueBrakeFrac) {
    vConcStatus = 'BRAKE';
    addTrigger(RISK_STATES.BRAKE, 'VENUE_CONCENTRATION', `${venueShares[0]?.venue} holds ${(maxVenueFrac * 100).toFixed(1)}% of gross`);
  } else if (totalVenueGross > 0 && maxVenueFrac > lim.maxSingleVenueWarnFrac) {
    vConcStatus = 'CAUTION';
    addTrigger(RISK_STATES.CAUTION, 'VENUE_CONCENTRATION_WARN', `${venueShares[0]?.venue} holds ${(maxVenueFrac * 100).toFixed(1)}% of gross`);
  }
  checks.push({ name: 'venue_concentration', status: vConcStatus, detail: venueShares[0] ? `${venueShares[0].venue} ${(maxVenueFrac * 100).toFixed(1)}%` : 'flat' });

  // DD-Brake hysteresis using max(EOD DD, live intraday mark-to-market DD)
  const { liveEquityEstUsd, intradayDeltaPct } = estimateLiveEquityUsd(bk, p1, t1, c1, eq, effP1W, effT1W, effCW, p1SleeveIds, p1Weights);
  const peakEq = Math.max(finiteNum(bk?.peakEquity, 0), eq, liveEquityEstUsd);
  const eodDdPct = peakEq > 0 ? Math.max(0, ((peakEq - eq) / peakEq) * 100) : finiteNum(bk?.maxDrawdownPct, 0);
  const intradayDdPct = peakEq > 0 ? Math.max(0, ((peakEq - liveEquityEstUsd) / peakEq) * 100) : eodDdPct;
  const curDdPct = Math.max(eodDdPct, intradayDdPct);
  const ddBrakeActive = prevBrakeActive
    ? curDdPct > lim.ddBrakeExitPct
    : curDdPct >= lim.ddBrakeEnterPct;
  if (ddBrakeActive) {
    addTrigger(RISK_STATES.BRAKE, 'DD_BRAKE', `Drawdown ${curDdPct.toFixed(2)}% (brake ${lim.ddBrakeEnterPct}%/${lim.ddBrakeExitPct}%)`);
  }
  checks.push({
    name: 'drawdown_brake',
    status: ddBrakeActive ? 'BRAKE' : 'PASS',
    detail: `DD ${curDdPct.toFixed(2)}% (live ${intradayDeltaPct >= 0 ? '+' : ''}${intradayDeltaPct.toFixed(2)}%)`
  });

  // Daily loss circuit breaker (worst of EOD daily log and live intraday move)
  const dailyLog = Array.isArray(bk?.dailyLog) ? bk.dailyLog : [];
  const todayEodDeltaPct = finiteNum(dailyLog[0]?.deltaPct, 0);
  const worstDailyPct = Math.min(todayEodDeltaPct, intradayDeltaPct);
  let dlStatus = 'PASS';
  if (worstDailyPct <= lim.dailyLossHaltPct) {
    dlStatus = 'HALT';
    addTrigger(RISK_STATES.HALT, 'DAILY_LOSS_HALT', `Daily delta ${worstDailyPct.toFixed(2)}% <= ${lim.dailyLossHaltPct}%`);
  } else if (worstDailyPct <= lim.dailyLossBrakePct) {
    dlStatus = 'BRAKE';
    addTrigger(RISK_STATES.BRAKE, 'DAILY_LOSS_BRAKE', `Daily delta ${worstDailyPct.toFixed(2)}% <= ${lim.dailyLossBrakePct}%`);
  }
  checks.push({ name: 'daily_loss', status: dlStatus, detail: `today ${worstDailyPct >= 0 ? '+' : ''}${worstDailyPct.toFixed(2)}%` });

  // Advisory VT 25% annualized telemetry (NOT multiplied into recommendedRiskScale per Phase 56)
  const recentRets = dailyLog.slice(0, 20).map((d) => finiteNum(d?.deltaPct, 0) / 100);
  const rv20AnnPct = recentRets.length >= lim.volTargetMinDays
    ? Number((std(recentRets) * Math.sqrt(365) * 100).toFixed(2))
    : null;
  const vtRecommendedScale = rv20AnnPct != null && rv20AnnPct > 0
    ? Number(Math.max(0.25, Math.min(1.0, lim.volTargetAnnPct / rv20AnnPct)).toFixed(2))
    : 1.0;

  // Dislocation & stock-perp leak audit
  if (dislocatedSymbols.length > 0) {
    addTrigger(RISK_STATES.CAUTION, 'PERP_DISLOCATION', `${dislocatedSymbols.length} symbol(s) >=15% perp dislocation: ${dislocatedSymbols.slice(0, 4).join(', ')}`);
  }
  const nonCryptoLeaks = [...new Set(radarRaw.filter((r) => r.nonCryptoLeak).map((r) => `${r.wallet}:${r.symbol}`))];
  if (nonCryptoLeaks.length > 0) {
    addTrigger(RISK_STATES.CAUTION, 'NON_CRYPTO_LEAK', `${nonCryptoLeaks.length} TradFi/non-crypto perp position(s) open`);
  }

  // Liquidity telemetry
  const illiquidCount = radarRaw.filter((r) => r.flags.includes('ILLIQUID')).length;
  checks.push({
    name: 'liquidity',
    status: illiquidCount >= Math.max(5, Math.ceil(p1LegCount * 0.5)) && p1LegCount >= 6 ? 'CAUTION' : 'PASS',
    detail: `${illiquidCount} illiquid flag(s)`
  });

  // Stress matrix (deterministic 4-scenario first-order test)
  const stressMatrix = buildStressMatrix({ eq, grossUsd, coinLegsForStress, venueShares, betaBlind });

  // Recommended risk scale (Phase 56 proof: exclude VT drag; DD-Brake 12/6 -> 0.6x wins Calmar)
  let recommendedRiskScale = 1.0;
  if (state === RISK_STATES.HALT) recommendedRiskScale = 0;
  else if (state === RISK_STATES.BRAKE) recommendedRiskScale = lim.ddBrakeScale;
  else if (state === RISK_STATES.CAUTION) recommendedRiskScale = 0.85;
  recommendedRiskScale = Number(recommendedRiskScale.toFixed(2));

  // Sort radar by urgency: perp disloc -> stock perp -> near SL -> fund drain -> illiquid
  const urgencyScore = (r) => {
    let s = 0;
    if (r.flags.includes('PERP_DISLOC')) s += 1000;
    if (r.flags.includes('STOCK_PERP')) s += 800;
    if (r.flags.includes('NEAR_SL')) s += 400;
    if (r.flags.includes('FUND_DRAIN')) s += 200;
    if (r.flags.includes('ILLIQUID')) s += 100;
    if (r.distToSlPct != null) s += Math.max(0, 100 - r.distToSlPct);
    return s;
  };
  radarRaw.sort((a, b) => urgencyScore(b) - urgencyScore(a) || b.notionalUsd - a.notionalUsd);

  return {
    ts: new Date(nowMs).toISOString(),
    mode: 'READ_ONLY_RISK_ENGINE_V2',
    bookId: chosenId,
    accountEquityUsd: Number(eq.toFixed(2)),
    liveEquityEstUsd,
    state,
    recommendedRiskScale,
    ddBrakeActive,
    triggers,
    checks,
    exposure: {
      grossUsd: Number(grossUsd.toFixed(2)),
      grossFrac: Number(grossFrac.toFixed(4)),
      longUsd: Number(longUsd.toFixed(2)),
      shortUsd: Number(shortUsd.toFixed(2)),
      netUsd: Number(netUsd.toFixed(2)),
      netBeta: Number(netBeta.toFixed(3)),
      cashUsd: Number(Math.max(0, eq - grossUsd).toFixed(2))
    },
    concentration: {
      maxCoinFrac,
      topCoins: topCoins.slice(0, 8),
      maxVenueFrac,
      venueShares
    },
    venues: {
      healthyCount,
      totalCore: CORE_VENUES.length,
      core: coreStatuses
    },
    volatility: {
      rv20AnnPct,
      volTargetAnnPct: lim.volTargetAnnPct,
      vtRecommendedScale,
      vtMode: 'ADVISORY_ONLY',
      vtStatus: rv20AnnPct == null ? `WARMUP (${recentRets.length}/${lim.volTargetMinDays}d)` : 'ADVISORY_ONLY',
      curDdPct: Number(curDdPct.toFixed(2)),
      eodDdPct: Number(eodDdPct.toFixed(2)),
      intradayDdPct: Number(intradayDdPct.toFixed(2)),
      intradayDeltaPct,
      dailyDeltaPct: Number(worstDailyPct.toFixed(2))
    },
    stressMatrix,
    dislocatedSymbols,
    radarSummary: {
      totalOpen: radarRaw.length,
      nearSlCount: radarRaw.filter((r) => r.flags.includes('NEAR_SL')).length,
      perpDislocCount: radarRaw.filter((r) => r.flags.includes('PERP_DISLOC')).length,
      stockPerpCount: radarRaw.filter((r) => r.flags.includes('STOCK_PERP')).length,
      fundDrainCount: radarRaw.filter((r) => r.flags.includes('FUND_DRAIN')).length,
      illiquidCount,
      fundingCoveragePct,
      betaBlind,
      dailyFundingTotalUsd: Number(radarRaw.reduce((s, r) => s + finiteNum(r.dailyFundingUsd, 0), 0).toFixed(2))
    },
    nonCryptoLeaks,
    openPositions: radarRaw.slice(0, 40),
    limits: lim
  };
}

/**
 * Single deterministic pre-trade veto gate for Stage 5 real-capital safety.
 * Input validation runs BEFORE the risk-reducing shortcut so NaN/corrupt orders can never slip through.
 */
export function evaluateRiskGate({
  snapshot,
  order,
  limits = {},
  dayTurnoverFrac = 0
} = {}) {
  const lim = { ...DEFAULT_RISK_LIMITS, ...(snapshot?.limits || {}), ...limits };
  const sym = String(order?.symbol || '').trim().toUpperCase();
  const venue = String(order?.venue || '').trim().toLowerCase();
  const rawCur = Number(order?.currentUsd);
  const rawTgt = Number(order?.targetUsd);
  const rawEq = Number(snapshot?.accountEquityUsd);
  const rawTurn = Number(dayTurnoverFrac);

  if (
    !order ||
    !sym ||
    !Number.isFinite(rawCur) ||
    !Number.isFinite(rawTgt) ||
    !Number.isFinite(rawTurn) ||
    rawTurn < 0
  ) {
    return { allow: false, verdict: 'BLOCK', scale: 0, reasons: ['INVALID_ORDER_INPUT'] };
  }

  const sameSignOrFlat = rawCur === 0 || rawTgt === 0 || Math.sign(rawCur) === Math.sign(rawTgt);
  const isRiskReducing = sameSignOrFlat && Math.abs(rawTgt) < Math.abs(rawCur);
  if (isRiskReducing) {
    return { allow: true, verdict: 'ALLOW', scale: 1, reasons: ['RISK_REDUCING_CLOSE'] };
  }

  if (!snapshot || !Number.isFinite(rawEq) || rawEq <= 0) {
    return { allow: false, verdict: 'BLOCK', scale: 0, reasons: ['ENGINE_HALT'] };
  }

  const eq = rawEq;
  const deltaUsd = Math.abs(rawTgt - rawCur);
  const grossDelta = Math.abs(rawTgt) - Math.abs(rawCur);
  const reasons = [];

  if (snapshot.state === RISK_STATES.HALT) {
    reasons.push('ENGINE_HALT');
  }
  if (isNonCryptoRiskSymbol(sym)) {
    reasons.push('NON_CRYPTO_BLOCKED');
  }
  const fullDisloc = Array.isArray(snapshot.dislocatedSymbols)
    ? snapshot.dislocatedSymbols
    : (snapshot.openPositions || []).filter((p) => p.flags?.includes('PERP_DISLOC')).map((p) => p.symbol);
  if (fullDisloc.includes(sym)) {
    reasons.push('PERP_DISLOCATION_>=15%');
  }

  const venueObj = snapshot?.venues?.core?.find((v) => v.id === venue);
  if (venueObj && venueObj.status !== 'unknown' && !venueObj.healthy) {
    reasons.push(`VENUE_UNHEALTHY_${venue.toUpperCase()}`);
  }

  const projectedCoinFrac = Math.abs(rawTgt) / eq;
  if (projectedCoinFrac > lim.maxSingleCoinBlockFrac) {
    reasons.push(`COIN_CAP_${(projectedCoinFrac * 100).toFixed(1)}%`);
  }

  const curGrossUsd = finiteNum(snapshot?.exposure?.grossUsd, finiteNum(snapshot?.exposure?.grossFrac, 0) * eq);
  const projectedGrossUsd = Math.max(0, curGrossUsd + grossDelta);
  const projectedGrossFrac = projectedGrossUsd / eq;
  if (projectedGrossFrac > lim.maxGrossFrac) {
    reasons.push(`GROSS_CAP_${projectedGrossFrac.toFixed(3)}x`);
  }

  // Venue concentration veto: block adding risk onto a venue that exceeds maxSingleVenueBrakeFrac
  if (venue && grossDelta > 0 && projectedGrossUsd > eq * lim.venueConcMinGrossFrac) {
    const venueEntry = (snapshot?.concentration?.venueShares || []).find((v) => v.venue === venue);
    const curVenueUsd = finiteNum(venueEntry?.usd, 0);
    const projVenueUsd = curVenueUsd + grossDelta;
    const projVenueFrac = projVenueUsd / projectedGrossUsd;
    if (projVenueUsd > curVenueUsd && projVenueFrac > lim.maxSingleVenueBrakeFrac) {
      reasons.push(`VENUE_CONCENTRATION_${venue.toUpperCase()}_${(projVenueFrac * 100).toFixed(1)}%`);
    }
  }

  const projectedTurnover = rawTurn + (deltaUsd / eq);
  if (projectedTurnover > lim.maxTurnover24hFrac) {
    reasons.push(`TURNOVER_CAP_${(projectedTurnover * 100).toFixed(1)}%`);
  }

  if (reasons.length > 0) {
    return { allow: false, verdict: 'BLOCK', scale: 0, reasons };
  }
  if (snapshot.state === RISK_STATES.BRAKE || snapshot.recommendedRiskScale < 1) {
    return {
      allow: true,
      verdict: 'REDUCE',
      scale: snapshot.recommendedRiskScale,
      reasons: [`SCALED_TO_${snapshot.recommendedRiskScale}x`]
    };
  }
  return { allow: true, verdict: 'ALLOW', scale: 1, reasons: ['OK'] };
}
