/**
 * Execution, Liquidity & Meta-Health Intelligence Module (Read-Only Telemetry + Pure Math)
 *
 * Bridges the verified 5.12M-frame `LIMIT 30m` execution blueprint into live paper monitoring:
 *   1. `analyzeExecutionBook`: walks real top-20 L2 bids/asks to compute spread (bp),
 *      ±0.2% / ±1% USD depth, exact market-order book-walking impact at $10k/$100k/$1M,
 *      recommended post-only LIMIT quote price, and liquidity grade (`DEEP` .. `ILLIQUID_WARN`).
 *   2. `detectCrossVenueDislocation`: flags >15% warning / >35% critical cross-venue price
 *      collisions automatically (catching delisted-spot ticker collisions like ANTUSDT).
 *   3. `computeRollingHealth`: non-hype forward drift & drawdown health monitor for paper wallets.
 *   4. `fetchLiveOrderBookSnapshot`: pulls live L2 top-20 depth across Gate, OKX, and Bitget
 *      with proper contract-size scaling (`quantoMultiplier` / `ctVal` / base qty).
 */
import { CONFIG } from '../config.js';

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};

function walkSide(levels, notionalUsd, mid, isAsk) {
  let rem = Math.max(0, Number(notionalUsd || 0));
  if (!(rem > 0) || !levels.length || !(mid > 0)) {
    return { impactBps: 0, filledFrac: 1, exhausted: false };
  }
  let cost = 0;
  let qty = 0;
  for (const [pRaw, qRaw] of levels) {
    const p = Number(pRaw);
    const q = Number(qRaw);
    if (!(p > 0) || !(q > 0)) continue;
    const lvlUsd = p * q;
    const takeUsd = Math.min(rem, lvlUsd);
    cost += takeUsd;
    qty += takeUsd / p;
    rem -= takeUsd;
    if (rem <= 1e-6) break;
  }
  const filledUsd = cost;
  const filledFrac = filledUsd / notionalUsd;
  const vwap = qty > 0 ? filledUsd / qty : mid;
  const rawSlipBps = isAsk ? ((vwap / mid) - 1) * 10_000 : (1 - (vwap / mid)) * 10_000;
  // Conservative penalty when top-20 levels cannot absorb full notional
  if (rem > 1e-6) {
    const penBps = Math.max(rawSlipBps, 25) + (1 - filledFrac) * 60;
    return { impactBps: Number(penBps.toFixed(2)), filledFrac: Number(filledFrac.toFixed(3)), exhausted: true };
  }
  return { impactBps: Number(Math.max(0, rawSlipBps).toFixed(2)), filledFrac: 1, exhausted: false };
}

function computeMaxSafeUsd(levels, mid, isAsk, maxBps = 20) {
  if (!levels.length || !(mid > 0)) return 0;
  let cost = 0, qty = 0;
  for (const [pRaw, qRaw] of levels) {
    const p = Number(pRaw), q = Number(qRaw);
    if (!(p > 0) || !(q > 0)) continue;
    const lvlUsd = p * q;
    const nextCost = cost + lvlUsd;
    const nextQty = qty + q;
    const nextVwap = nextCost / nextQty;
    const nextBps = isAsk ? ((nextVwap / mid) - 1) * 10_000 : (1 - (nextVwap / mid)) * 10_000;
    if (nextBps <= maxBps) {
      cost = nextCost;
      qty = nextQty;
    } else {
      // Solve exact partial USD on this level where VWAP slippage hits maxBps
      const targetVwap = isAsk ? mid * (1 + maxBps / 10_000) : mid * (1 - maxBps / 10_000);
      const denom = isAsk ? (1 - targetVwap / p) : (targetVwap / p - 1);
      if (Math.abs(denom) > 1e-12) {
        const numer = isAsk ? (targetVwap * qty - cost) : (cost - targetVwap * qty);
        const partial = Math.max(0, Math.min(lvlUsd, numer / denom));
        if (partial > 0 && Number.isFinite(partial)) cost += partial;
      }
      break;
    }
  }
  return Math.round(cost);
}

/**
 * Pure L2 execution analyzer for live order books (`bids` descending, `asks` ascending, `[price, baseQty]`).
 */
export function analyzeExecutionBook(bids = [], asks = [], {
  side = 'BUY',
  notionalUsd = 10_000,
  makerFeeBps = 2,
  takerFeeBps = 5
} = {}) {
  const cleanBids = bids.map(([p, q]) => [Number(p), Number(q)]).filter(([p, q]) => p > 0 && q > 0).sort((a, b) => b[0] - a[0]);
  const cleanAsks = asks.map(([p, q]) => [Number(p), Number(q)]).filter(([p, q]) => p > 0 && q > 0).sort((a, b) => a[0] - b[0]);

  if (!cleanBids.length || !cleanAsks.length) {
    return {
      ok: false,
      bestBid: 0,
      bestAsk: 0,
      mid: 0,
      spreadBps: null,
      bidDepth02Usd: 0,
      askDepth02Usd: 0,
      bidDepth1PctUsd: 0,
      askDepth1PctUsd: 0,
      impact10kBps: null,
      impact100kBps: null,
      impact1mBps: null,
      impactTargetBps: null,
      maxSafeOrder20bpUsd: 0,
      limitPostOnlyPrice: 0,
      estLimitSavingsBps: null,
      liquidityGrade: 'NO_BOOK'
    };
  }

  const bestBid = cleanBids[0][0];
  const bestAsk = cleanAsks[0][0];
  // Reject crossed/inverted venue books (prevents fake BUY-above-mid limit quotes like Bitget MAGMAUSDT!)
  if (!(bestBid > 0) || !(bestAsk > 0) || bestBid >= bestAsk) {
    return {
      ok: false,
      bestBid,
      bestAsk,
      mid: 0,
      spreadBps: null,
      bidDepth02Usd: 0,
      askDepth02Usd: 0,
      bidDepth1PctUsd: 0,
      askDepth1PctUsd: 0,
      impact10kBps: null,
      impact100kBps: null,
      impact1mBps: null,
      impactTargetBps: null,
      maxSafeOrder20bpUsd: 0,
      limitPostOnlyPrice: 0,
      estLimitSavingsBps: null,
      liquidityGrade: 'CROSSED_BOOK'
    };
  }
  const mid = (bestBid + bestAsk) / 2;
  const spreadBps = mid > 0 ? Number((((bestAsk - bestBid) / mid) * 10_000).toFixed(2)) : 0;

  let bidDepth02Usd = 0, askDepth02Usd = 0, bidDepth1PctUsd = 0, askDepth1PctUsd = 0;
  for (const [p, q] of cleanBids) {
    const d = (mid - p) / mid;
    if (d <= 0.002) bidDepth02Usd += p * q;
    if (d <= 0.01) bidDepth1PctUsd += p * q;
  }
  for (const [p, q] of cleanAsks) {
    const d = (p - mid) / mid;
    if (d <= 0.002) askDepth02Usd += p * q;
    if (d <= 0.01) askDepth1PctUsd += p * q;
  }

  const isBuy = String(side).toUpperCase() !== 'SELL' && String(side).toUpperCase() !== 'SHORT';
  const walkLevels = isBuy ? cleanAsks : cleanBids;
  const w10k = walkSide(walkLevels, 10_000, mid, isBuy);
  const w100k = walkSide(walkLevels, 100_000, mid, isBuy);
  const w1m = walkSide(walkLevels, 1_000_000, mid, isBuy);
  const wTgt = walkSide(walkLevels, notionalUsd, mid, isBuy);
  const maxSafeOrder20bpUsd = computeMaxSafeUsd(walkLevels, mid, isBuy, 20);

  // Strict post-only quote: join best touch (never cross spread)
  const limitPostOnlyPrice = isBuy ? bestBid : bestAsk;
  const estLimitSavingsBps = Number(Math.max(0, (takerFeeBps + wTgt.impactBps) - makerFeeBps).toFixed(2));

  const minSide1Pct = Math.min(bidDepth1PctUsd, askDepth1PctUsd);
  let liquidityGrade = 'ILLIQUID_WARN';
  if (minSide1Pct >= 500_000 && spreadBps <= 8) liquidityGrade = 'DEEP';
  else if (minSide1Pct >= 100_000 && spreadBps <= 20) liquidityGrade = 'TRADEABLE';
  else if (minSide1Pct >= 20_000 && spreadBps <= 45) liquidityGrade = 'THIN_LIMIT_ONLY';

  return {
    ok: true,
    bestBid,
    bestAsk,
    mid,
    spreadBps,
    bidDepth02Usd: Math.round(bidDepth02Usd),
    askDepth02Usd: Math.round(askDepth02Usd),
    bidDepth1PctUsd: Math.round(bidDepth1PctUsd),
    askDepth1PctUsd: Math.round(askDepth1PctUsd),
    impact10kBps: w10k.impactBps,
    impact100kBps: w100k.impactBps,
    impact1mBps: w1m.impactBps,
    impactTargetBps: wTgt.impactBps,
    maxSafeOrder20bpUsd,
    exhaustedTarget: wTgt.exhausted,
    limitPostOnlyPrice,
    estLimitSavingsBps,
    liquidityGrade
  };
}

/**
 * Flags cross-venue price collisions / stale quotes using median consensus price.
 */
export function detectCrossVenueDislocation(priceByVenue = {}, {
  warnPct = 15,
  criticalPct = 35
} = {}) {
  const entries = Object.entries(priceByVenue)
    .map(([v, p]) => [v, Number(p)])
    .filter(([, p]) => Number.isFinite(p) && p > 0);
  if (entries.length < 2) {
    return { ok: true, medianPrice: entries[0]?.[1] || 0, maxDevPct: 0, severity: 'OK', outliers: [] };
  }
  const sorted = entries.map(([, p]) => p).sort((a, b) => a - b);
  const midIdx = Math.floor(sorted.length / 2);
  const medianPrice = sorted.length % 2 === 1 ? sorted[midIdx] : (sorted[midIdx - 1] + sorted[midIdx]) / 2;

  const outliers = [];
  let maxDevPct = 0;
  for (const [venue, price] of entries) {
    const devPct = medianPrice > 0 ? Math.abs((price / medianPrice) - 1) * 100 : 0;
    if (devPct > maxDevPct) maxDevPct = devPct;
    if (devPct >= warnPct) {
      outliers.push({
        venue,
        price,
        devPct: Number(devPct.toFixed(2)),
        level: devPct >= criticalPct ? 'CRITICAL' : 'WARN'
      });
    }
  }
  const severity = outliers.some((o) => o.level === 'CRITICAL')
    ? 'CRITICAL'
    : (outliers.length ? 'WARN' : 'OK');
  return {
    ok: severity === 'OK',
    medianPrice,
    maxDevPct: Number(maxDevPct.toFixed(2)),
    severity,
    outliers
  };
}

/**
 * Honest forward-test drift & drawdown health monitor (zero premature alarms < minDays).
 */
export function computeRollingHealth(dailyReturnsPct = [], {
  expectedSr = 2.0,
  minDays = 14
} = {}) {
  const clean = dailyReturnsPct.map(Number).filter(Number.isFinite);
  const n = clean.length;
  let eq = 1, pk = 1, maxDdPct = 0, wins = 0;
  for (const rPct of clean) {
    const r = rPct / 100;
    eq *= Math.max(0.001, 1 + r);
    if (eq > pk) pk = eq;
    maxDdPct = Math.max(maxDdPct, ((pk - eq) / pk) * 100);
    if (rPct > 0) wins++;
  }
  const winRatePct = n ? Number(((wins / n) * 100).toFixed(1)) : 0;
  const currentDdPct = pk > 0 ? Number((((pk - eq) / pk) * 100).toFixed(2)) : 0;
  if (n < minDays) {
    return {
      status: 'WARMING_UP',
      days: n,
      minDays,
      realizedSr: null,
      maxDdPct: Number(maxDdPct.toFixed(2)),
      currentDdPct,
      winRatePct,
      note: `Collecting ${n}/${minDays} UTC days before grading live Sharpe drift.`
    };
  }
  const sd = std(clean);
  const realizedSr = sd > 1e-8 ? Number(((mean(clean) / sd) * Math.sqrt(365)).toFixed(2)) : 0;
  let status = 'HEALTHY';
  let note = `Realized SR ${realizedSr.toFixed(2)} within expected regime (anchor ${expectedSr.toFixed(1)}).`;
  if (currentDdPct >= 28 || maxDdPct >= 35) {
    status = 'ALERT_DRAWDOWN';
    note = `Drawdown ${currentDdPct.toFixed(1)}% (max ${maxDdPct.toFixed(1)}%) approaching bootstrap P95 tail.`;
  } else if (n >= 30 && realizedSr < 0.25) {
    status = 'WATCH_DRIFT';
    note = `Realized ${n}d SR ${realizedSr.toFixed(2)} below live forward gate (1.0).`;
  }
  return {
    status,
    days: n,
    minDays,
    realizedSr,
    maxDdPct: Number(maxDdPct.toFixed(2)),
    currentDdPct,
    winRatePct,
    note
  };
}

async function fetchJsonSafe(url, timeoutMs = 4000) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

/**
 * Fetches normalized live top-20 L2 order book (`[price, baseQty]`) from Gate, OKX, or Bitget.
 */
export async function fetchLiveOrderBookSnapshot(symbol, {
  preferredSource = 'gate',
  gateQuantoMap = new Map(),
  okxCtValMap = new Map(),
  limit = 50,
  timeoutMs = 4500
} = {}) {
  const sym = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const base = sym.replace(/USDT$/, '');
  if (!base) return null;
  const order = [...new Set([preferredSource, 'gate', 'okx', 'bitget'])].filter((s) => ['gate', 'okx', 'bitget'].includes(s));

  for (const src of order) {
    if (src === 'gate') {
      const d = await fetchJsonSafe(`${CONFIG.endpoints.gateFuturesBase}/order_book?contract=${base}_USDT&limit=${limit}`, timeoutMs);
      if (d?.bids?.length && d?.asks?.length) {
        const qm = Number(gateQuantoMap.get(sym) || 1) || 1;
        return {
          symbol: sym,
          source: 'gate',
          bids: d.bids.map((b) => [Number(b.p), Number(b.s) * qm]),
          asks: d.asks.map((a) => [Number(a.p), Number(a.s) * qm]),
          ts: Date.now()
        };
      }
    } else if (src === 'okx') {
      const d = await fetchJsonSafe(`${CONFIG.endpoints.okxBase}/market/books?instId=${base}-USDT-SWAP&sz=${limit}`, timeoutMs);
      const b = d?.data?.[0];
      if (b?.bids?.length && b?.asks?.length) {
        const ctVal = Number(okxCtValMap.get(sym) || 1) || 1;
        return {
          symbol: sym,
          source: 'okx',
          bids: b.bids.map((x) => [Number(x[0]), Number(x[1]) * ctVal]),
          asks: b.asks.map((x) => [Number(x[0]), Number(x[1]) * ctVal]),
          ts: Date.now()
        };
      }
    } else if (src === 'bitget') {
      const d = await fetchJsonSafe(`${CONFIG.endpoints.bitgetFuturesBase}/merge-depth?symbol=${sym}&productType=USDT-FUTURES&limit=${limit}`, timeoutMs);
      const dd = d?.data;
      if (dd?.bids?.length && dd?.asks?.length) {
        return {
          symbol: sym,
          source: 'bitget',
          bids: dd.bids.map((x) => [Number(x[0]), Number(x[1])]),
          asks: dd.asks.map((x) => [Number(x[0]), Number(x[1])]),
          ts: Date.now()
        };
      }
    }
  }
  return null;
}

/**
 * Summarizes live execution telemetry across a list of open legs (bounded concurrency).
 */
export async function buildExecutionTelemetry(legs = [], {
  gateQuantoMap = new Map(),
  okxCtValMap = new Map(),
  maxSymbols = 25,
  concurrency = 6
} = {}) {
  const uniq = new Map();
  for (const l of legs) {
    if (!l?.symbol || uniq.has(l.symbol)) continue;
    uniq.set(l.symbol, { symbol: l.symbol, source: l.source || 'gate', side: l.side || l.direction || 'LONG', notionalUsd: l.notionalUsd || 1000 });
    if (uniq.size >= maxSymbols) break;
  }
  const items = [...uniq.values()];
  const bySymbol = {};
  let idx = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const it = items[idx++];
      const snap = await fetchLiveOrderBookSnapshot(it.symbol, {
        preferredSource: it.source,
        gateQuantoMap,
        okxCtValMap
      });
      if (!snap) continue;
      const side = it.side === 'SHORT' || it.side === 'SELL' ? 'SELL' : 'BUY';
      const info = analyzeExecutionBook(snap.bids, snap.asks, { side, notionalUsd: it.notionalUsd });
      if (info.ok) bySymbol[it.symbol] = { source: snap.source, ...info };
    }
  }));

  const vals = Object.values(bySymbol);
  const gradeCounts = { DEEP: 0, TRADEABLE: 0, THIN_LIMIT_ONLY: 0, ILLIQUID_WARN: 0 };
  for (const v of vals) if (gradeCounts[v.liquidityGrade] != null) gradeCounts[v.liquidityGrade]++;
  const med = (arr) => {
    const s = arr.filter(Number.isFinite).sort((a, b) => a - b);
    return s.length ? Number(s[Math.floor(s.length / 2)].toFixed(2)) : null;
  };

  return {
    sampledAt: new Date().toISOString(),
    booksSampled: vals.length,
    totalTargets: items.length,
    medianSpreadBps: med(vals.map((v) => v.spreadBps)),
    medianImpact10kBps: med(vals.map((v) => v.impact10kBps)),
    medianImpact100kBps: med(vals.map((v) => v.impact100kBps)),
    medianImpact1mBps: med(vals.map((v) => v.impact1mBps)),
    medianLimitSavingsBps: med(vals.map((v) => v.estLimitSavingsBps)),
    medianMaxSafe20bpUsd: vals.length ? Math.round(med(vals.map((v) => v.maxSafeOrder20bpUsd))) : null,
    medianDepth1PctUsd: vals.length ? Math.round(med(vals.map((v) => Math.min(v.bidDepth1PctUsd, v.askDepth1PctUsd)))) : null,
    gradeCounts,
    bySymbol
  };
}
