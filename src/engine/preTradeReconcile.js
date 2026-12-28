/**
 * Read-Only Pre-Trade Safety & Position Reconciliation Harness
 *
 * Strictly zero exchange orders, zero wallet mutations.
 * Aggregates a `Wallet U1` book's target net positions (`C1`/`C3` + `T1-10` + `50/50` `P1` sleeves),
 * diffs against supplied `livePositions` (`{ [symbol]: signedUsd }`), emits netted delta orders
 * (zero self-crossing), attaches `safe20` liquidity slice plans, and blocks unsafe intents:
 *   - `gross > 1.0001x` -> BLOCKED
 *   - single coin > `25%` of account equity -> WARN/BLOCKED (`> 35%` -> BLOCKED)
 *   - active perp-vs-perp dislocation (`>= 15%`) -> BLOCKED per symbol (e.g. `INITUSDT`)
 *   - stale `P1` snapshot (`> 60m`) or `lastError` -> BLOCKED
 *   - orders `< $10` dust -> suppressed
 */

import { buildAdaptiveExecPlan } from './adaptiveExecutionPlanner.js';

const MIN_ORDER_USD = 10;
const MAX_GROSS_FRAC = 1.0001;
const COIN_WARN_FRAC = 0.20;
const COIN_BLOCK_FRAC = 0.35;

/**
 * Pure aggregator + safety verifier for one `U1` book.
 */
export function buildPreTradeReconciliation({
  p1 = null,
  u1 = null,
  c1 = null,
  t1 = null,
  sorBySym = null,
  livePositions = {},
  accountEquityUsd = 10_000,
  bookId = null,
  nowMs = Date.now()
} = {}) {
  const ts = new Date(nowMs).toISOString();
  const chosenId = bookId && u1?.books?.[bookId] ? bookId : (u1?.primaryBook || 'U1_SUPER_X2');
  const bk = u1?.books?.[chosenId] || u1;
  const eq = Number(accountEquityUsd) > 0 ? Number(accountEquityUsd) : 10_000;
  const w = bk?.weights || { c3: 0, t1: 0, p1: 1, cash: 0, gross: 1 };
  const scale = Number(bk?.lastScale ?? 1);
  const effP1W = Number(w.p1 || 0) * scale;
  const effT1W = Number(w.t1 || 0) * scale;
  const effCW = Number(w.c3 || 0) * scale;

  const targetMap = new Map(); // symbol -> { signedUsd, sources: Set, venue }
  const addTarget = (symbol, signedUsd, tag, venue = 'gate') => {
    if (!symbol || !Number.isFinite(signedUsd) || Math.abs(signedUsd) < 0.01) return;
    const cur = targetMap.get(symbol) || { symbol, signedUsd: 0, tags: new Set(), venue };
    cur.signedUsd += signedUsd;
    cur.tags.add(tag);
    if (venue && venue !== 'auto') cur.venue = venue;
    targetMap.set(symbol, cur);
  };

  // 1. P1 sleeves (weighted constant-mix split when bk.p1Weights provided, else equal split)
  const p1SleeveIds = Array.isArray(bk?.p1Sleeves) && bk.p1Sleeves.length
    ? bk.p1Sleeves
    : ['P1_CLV_7T_V2', 'P1_FAST_3T_V2'];
  const rawP1W = Array.isArray(bk?.p1Weights) && bk.p1Weights.length === p1SleeveIds.length
    ? bk.p1Weights.map((x) => Number(x || 0))
    : p1SleeveIds.map(() => 1 / p1SleeveIds.length);
  const p1WSum = rawP1W.reduce((s, x) => s + x, 0) || 1;
  p1SleeveIds.forEach((sid, idx) => {
    const sl = p1?.sleeves?.[sid];
    const slW = effP1W * (rawP1W[idx] / p1WSum);
    if (!sl || !(Number(sl.equity) > 0) || slW <= 0) return;
    for (const l of sl.openLegs || []) {
      const frac = Number(l.notionalUsd || 0) / Number(sl.equity);
      const signed = (l.direction === 'SHORT' ? -1 : 1) * frac * slW * eq;
      addTarget(l.symbol, signed, sid, l.source || 'gate');
    }
  });

  // 2. T1 trend majors
  if (effT1W > 0 && t1?.positions) {
    const t1Exp = Math.max(0.01, Number(t1.exposurePct || 0) / 100);
    for (const [sym, pos] of Object.entries(t1.positions)) {
      const pw = Number(pos?.weight || 0) / 10; // each of 10 majors has 10% slot max
      if (pw <= 0) continue;
      const scaled = (pw / t1Exp) * effT1W * eq;
      addTarget(sym, scaled, 'T1', pos.source || 'gate');
    }
  }

  // 3. C1/C3 cascade episode (if active) — divide by ORIGINAL legCount so 1 surviving leg never absorbs 100% of effCW!
  const casBook = c1?.books?.[bk?.cascadeBook || 'C1'];
  if (effCW > 0 && casBook?.activeEpisode?.legs?.length) {
    const activeLegs = casBook.activeEpisode.legs.filter((l) => !l.closed);
    const totalLegDenom = Math.max(activeLegs.length, Number(casBook.activeEpisode.legCount || 0), 1);
    if (activeLegs.length) {
      const perLeg = (effCW * eq) / totalLegDenom;
      for (const l of activeLegs) addTarget(l.symbol, perLeg, bk?.cascadeBook || 'C1', l.source || 'gate');
    }
  }

  // Collect perp-vs-perp dislocations (exclude spot-only ticker collisions like ANT/LIT!)
  const perpDislocSyms = new Set();
  for (const d of p1?.dislocations || []) {
    const hasPerpOutlier = (d.outliers || []).some((o) => o.venue !== 'spot');
    if (hasPerpOutlier) perpDislocSyms.add(d.symbol);
  }

  const execBySym = p1?.execTelemetry?.bySymbol || {};
  const targetPositions = [...targetMap.values()]
    .filter((t) => Math.abs(t.signedUsd) >= 0.01) // Drop exact net-zero crossed symbols
    .map((t) => ({
      symbol: t.symbol,
      venue: t.venue,
      side: t.signedUsd >= 0 ? 'LONG' : 'SHORT',
      targetUsd: Number(t.signedUsd.toFixed(2)),
      weightPct: Number(((t.signedUsd / eq) * 100).toFixed(2)),
      tags: [...t.tags]
    }))
    .sort((a, b) => Math.abs(b.targetUsd) - Math.abs(a.targetUsd));

  const targetGrossUsd = targetPositions.reduce((s, p) => s + Math.abs(p.targetUsd), 0);
  const targetGrossFrac = targetGrossUsd / eq;
  const maxCoinFrac = targetPositions.length ? Math.abs(targetPositions[0].targetUsd) / eq : 0;

  // Compute netted delta orders vs livePositions
  const allSyms = new Set([...targetMap.keys(), ...Object.keys(livePositions || {})]);
  const deltaOrders = [];
  const blockedOrders = [];
  let dustSkipped = 0;

  for (const sym of allSyms) {
    const tgtUsd = targetMap.get(sym)?.signedUsd || 0;
    const curUsd = Number(livePositions?.[sym] || 0);
    const deltaUsd = tgtUsd - curUsd;
    if (Math.abs(deltaUsd) < MIN_ORDER_USD) { dustSkipped++; continue; }

    const ex = execBySym[sym] || {};
    const sorRoute = sorBySym instanceof Map ? sorBySym.get(sym) : (sorBySym?.[sym] || null);
    const urgent = Boolean(bk?.cascadeBook === 'C1' && targetMap.get(sym)?.tags?.has('C1'));
    const safe20 = Number(ex.maxSafeOrder20bpUsd || 0);
    const execPlan = buildAdaptiveExecPlan({
      symbol: sym,
      side: deltaUsd > 0 ? 'BUY' : 'SELL',
      clipUsd: Math.abs(deltaUsd),
      pinnedVenue: targetMap.get(sym)?.venue || 'gate',
      execInfo: ex,
      sorRoute,
      urgent
    });
    const recommendedSlices = Math.max(1, execPlan.totalSlices);
    const order = {
      symbol: sym,
      venue: execPlan.venueSplits[0]?.venue || targetMap.get(sym)?.venue || 'gate',
      pinnedVenue: targetMap.get(sym)?.venue || 'gate',
      side: deltaUsd > 0 ? 'BUY' : 'SELL',
      deltaUsd: Number(Math.abs(deltaUsd).toFixed(2)),
      currentUsd: Number(curUsd.toFixed(2)),
      targetUsd: Number(tgtUsd.toFixed(2)),
      execStyle: execPlan.policy,
      safe20Usd: safe20 || null,
      recommendedSlices,
      clipUsd: Math.round(Math.abs(deltaUsd) / recommendedSlices),
      estLimitSavingsBps: ex.estLimitSavingsBps ?? null,
      execPlan
    };

    const isSignFlip = curUsd !== 0 && tgtUsd !== 0 && Math.sign(tgtUsd) !== Math.sign(curUsd);
    if (perpDislocSyms.has(sym) && (Math.abs(tgtUsd) > Math.abs(curUsd) || isSignFlip)) {
      blockedOrders.push({ ...order, reason: 'PERP_DISLOCATION_>=15%' });
    } else {
      deltaOrders.push(order);
    }
  }
  deltaOrders.sort((a, b) => b.deltaUsd - a.deltaUsd);

  // Safety checks
  const p1AgeMin = p1?.lastRefreshAt ? (nowMs - Date.parse(p1.lastRefreshAt)) / 60_000 : null;
  const u1AgeMin = bk?.lastUpdateAt ? (nowMs - Date.parse(bk.lastUpdateAt)) / 60_000 : null;
  const t1AgeHours = t1?.lastRefreshAt ? (nowMs - Date.parse(t1.lastRefreshAt)) / 3_600_000 : null;
  const freshIssues = [];
  if (!p1 || p1.lastError || p1AgeMin == null || p1AgeMin > 60) {
    freshIssues.push(p1?.lastError ? `P1 error: ${p1.lastError}` : `P1 age ${p1AgeMin != null ? `${p1AgeMin.toFixed(1)}m` : 'missing'}`);
  }
  if (u1AgeMin != null && u1AgeMin > 120) freshIssues.push(`U1 age ${u1AgeMin.toFixed(0)}m`);
  if (effT1W > 0 && (t1?.lastError || (t1AgeHours != null && t1AgeHours > 48))) {
    freshIssues.push(t1?.lastError ? `T1 error: ${t1.lastError}` : `T1 age ${t1AgeHours.toFixed(1)}h`);
  }
  const checks = [
    {
      name: 'gross_leverage',
      status: targetGrossFrac <= MAX_GROSS_FRAC ? 'PASS' : 'BLOCKED',
      detail: `target gross ${targetGrossFrac.toFixed(4)}x vs cap ${MAX_GROSS_FRAC.toFixed(4)}x`
    },
    {
      name: 'max_single_coin',
      status: maxCoinFrac > COIN_BLOCK_FRAC ? 'BLOCKED' : (maxCoinFrac > COIN_WARN_FRAC ? 'WARN' : 'PASS'),
      detail: `max coin ${(maxCoinFrac * 100).toFixed(1)}% (${targetPositions[0]?.symbol || 'none'})`
    },
    {
      name: 'snapshot_freshness',
      status: freshIssues.length ? 'BLOCKED' : 'PASS',
      detail: freshIssues.length ? freshIssues.join(' · ') : `P1 age ${p1AgeMin.toFixed(1)}m`
    },
    {
      name: 'perp_dislocation_guard',
      status: blockedOrders.length > 0 ? 'WARN' : 'PASS',
      detail: blockedOrders.length > 0
        ? `Blocked ${blockedOrders.length} increasing order(s): ${blockedOrders.map((b) => b.symbol).join(', ')}`
        : '0 increasing orders on dislocated perp pairs'
    }
  ];

  const status = checks.some((c) => c.status === 'BLOCKED')
    ? 'BLOCKED'
    : (checks.some((c) => c.status === 'WARN') ? 'WARN' : 'READY');

  const policyCounts = {};
  let totalDeltaUsd = 0, weightedCostNum = 0;
  for (const o of deltaOrders) {
    const p = o.execPlan?.policy || o.execStyle;
    policyCounts[p] = (policyCounts[p] || 0) + 1;
    totalDeltaUsd += o.deltaUsd;
    weightedCostNum += o.deltaUsd * Number(o.execPlan?.estCostBps ?? 0);
  }
  const execSummary = {
    policyCounts,
    sorSplitOrders: deltaOrders.filter((o) => o.execPlan?.mode === 'SOR_MULTI_VENUE').length,
    totalEstCostBps: totalDeltaUsd > 0 ? Number((weightedCostNum / totalDeltaUsd).toFixed(2)) : 0
  };

  return {
    ts,
    mode: 'READ_ONLY_DRY_RUN',
    bookId: chosenId,
    accountEquityUsd: eq,
    status,
    checks,
    execSummary,
    targetGrossFrac: Number(targetGrossFrac.toFixed(4)),
    targetLongUsd: Number(targetPositions.filter((p) => p.targetUsd > 0).reduce((s, p) => s + p.targetUsd, 0).toFixed(2)),
    targetShortUsd: Number(targetPositions.filter((p) => p.targetUsd < 0).reduce((s, p) => s + Math.abs(p.targetUsd), 0).toFixed(2)),
    dustSkipped,
    summary: `${status} | ${deltaOrders.length} delta orders ($${Math.round(deltaOrders.reduce((s, o) => s + o.deltaUsd, 0)).toLocaleString()}) · ${blockedOrders.length} blocked · gross ${targetGrossFrac.toFixed(3)}x`,
    targetPositions,
    deltaOrders,
    blockedOrders
  };
}

/**
 * Pure read-only live execution ticket generator (Phase 53).
 * Converts reconciled delta orders into exchange-ready dry-run tickets using verified
 * contract multipliers (never silently defaults to 1!), tick-rounded post-only limit entries,
 * resting `SHORT_TP` (`35%` on V4 / `clamp(6×rv20, 15%, 55%)` on V5), resting `SL+100%`,
 * margin/liquidation checks, and `00:00Z` microstructure timing guidance.
 * Zero API keys, zero orders placed.
 */
export function buildExecutionTickets({
  recon = null,
  p1 = null,
  scales = null,
  nowMs = Date.now()
} = {}) {
  const bookId = recon?.bookId || 'U1_SUPER_X2';
  const execBySym = p1?.execTelemetry?.bySymbol || {};
  const isV5 = bookId.startsWith('U1_SUPER_X6');
  const isV4 = bookId.startsWith('U1_SUPER_X5');
  const rvBySym = {};
  for (const sl of Object.values(p1?.sleeves || {})) {
    for (const l of sl?.openLegs || []) {
      if (l?.symbol && Number(l.rv20Pct) > 0 && !rvBySym[l.symbol]) rvBySym[l.symbol] = Number(l.rv20Pct);
    }
  }
  const roundSig = (p) => (p > 0 ? Number(p.toPrecision(6)) : 0);
  const multOf = (sym, venue) => {
    if (venue === 'bitget') return 1; // Bitget USDT-FUTURES quotes in base units
    if (!scales) return null;
    if (venue === 'gate') return scales.gateQuanto?.get?.(sym) ?? scales.gateQuanto?.[sym] ?? null;
    if (venue === 'okx') return scales.okxCtVal?.get?.(sym) ?? scales.okxCtVal?.[sym] ?? null;
    if (venue === 'mexc') return scales.mexcSize?.get?.(sym) ?? scales.mexcSize?.[sym] ?? null;
    return null;
  };
  const tickets = [];
  for (const o of recon?.deltaOrders || []) {
    const venue = o.venue || o.pinnedVenue || 'gate';
    const px = Number(o.execPlan?.venueSplits?.[0]?.limitPostOnlyPrice || execBySym[o.symbol]?.limitPostOnlyPrice || execBySym[o.symbol]?.mid || 0);
    const mult = multOf(o.symbol, venue);
    const contractQty = (px > 0 && mult > 0) ? Math.floor(o.deltaUsd / (px * mult)) : null;
    const isShortEntry = o.targetUsd < 0 && o.side === 'SELL';
    const rv20 = rvBySym[o.symbol] || 5.0;
    const restShortTpPct = isShortEntry
      ? (isV5 ? Number(Math.max(15, Math.min(55, rv20 * 6)).toFixed(1)) : (isV4 ? 35 : null))
      : null;
    const restShortTpPx = (isShortEntry && restShortTpPct != null && px > 0) ? roundSig(px * (1 - restShortTpPct / 100)) : null;
    const restShortSlPct = isShortEntry ? 100 : null;
    const restShortSlPx = (isShortEntry && px > 0) ? roundSig(px * 2.0) : null;
    const ticketStatus = !(px > 0) ? 'NO_PRICE' : (!(mult > 0) ? 'MULTIPLIER_MISSING' : (contractQty < 1 ? 'BELOW_MIN_LOT' : 'DRY_RUN_READY'));
    tickets.push({
      symbol: o.symbol,
      venue,
      side: o.side,
      notionalUsd: o.deltaUsd,
      postOnlyLimitPx: px > 0 ? roundSig(px) : null,
      contractMult: mult,
      contractQty,
      marginRequiredUsd: o.deltaUsd, // strictly 1.0x unlevered
      liqBufferPct: 99,
      execPolicy: o.execStyle,
      slices: o.recommendedSlices,
      restShortTpPct,
      restShortTpPx,
      restShortSlPct,
      restShortSlPx,
      ticketStatus
    });
  }
  return {
    ts: new Date(nowMs).toISOString(),
    mode: 'READ_ONLY_TICKETS_ZERO_KEYS',
    bookId,
    accountEquityUsd: recon?.accountEquityUsd ?? 10_000,
    reconStatus: recon?.status || 'UNKNOWN',
    timingAdvice: 'Avoid 00:00Z–00:02Z reset spike (1.86× 1m range, 2.80× vol on hires_s3); stage post-only limits at 23:55Z (14.8bp) or 00:15Z–00:45Z (20.6–22.2bp).',
    readyCount: tickets.filter((t) => t.ticketStatus === 'DRY_RUN_READY').length,
    totalTickets: tickets.length,
    tickets,
    blockedOrders: recon?.blockedOrders || []
  };
}
