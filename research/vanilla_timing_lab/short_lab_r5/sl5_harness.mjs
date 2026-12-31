/**
 * sl5_harness.mjs — Lightweight, Pure, Causal Primitives for Short Lab R5
 *
 * Designed for <= 256 MB memory footprint. Zero network, zero mutations outside R5.
 *   - Strict causal lagged rolling mean/std (EXCLUDES current bar!)
 *   - OKX reverse-chronological sorter & UTC+8 (16:00Z / 08:00Z) causal close-day mapper
 *   - Generic OHLC short simulator separating priceOnlyPct, fundingCarryPct, and feePct
 *   - Exact permanent unreset 15% MTM kill, ex-best-5%, ex-top-10-coins, trial-adjusted CI
 */
export const CUTOFF_MS = 1798547280000; // 2026-12-29T12:28:00.000Z
export const HOUR = 3_600_000;
export const DAY = 86_400_000;
export const CUMULATIVE_TRIALS_R5 = 351;

export const r2 = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : null);
export const r3 = (v) => (Number.isFinite(v) ? Number(v.toFixed(3)) : null);
export const pct = (a, b) => (b > 0 ? Number(((a / b) * 100).toFixed(2)) : null);
export const mean = (a) => { const f = a.filter(Number.isFinite); return f.length ? f.reduce((x, y) => x + y, 0) / f.length : null; };
export const median = (a) => {
  const f = a.filter(Number.isFinite).sort((x, y) => x - y);
  if (!f.length) return null;
  const m = f.length >> 1;
  return f.length % 2 ? f[m] : (f[m - 1] + f[m]) / 2;
};

export function assertPreCutoff(ts, label = 'ts') {
  if (!(Number.isFinite(ts) && ts < CUTOFF_MS)) throw new Error(`CUTOFF_VIOLATION(${label}): ${ts}`);
}

export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Strictly causal lagged rolling stats on values[idx - win .. idx - 1] (EXCLUDES current idx!).
 * Returns null if fewer than minValid finite values or zero variance.
 */
export function laggedMeanStd(values, idx, win, minValid) {
  const start = Math.max(0, idx - win);
  const end = idx; // exclusive -> NEVER includes current bar!
  let n = 0, sum = 0;
  for (let i = start; i < end; i++) {
    const v = values[i];
    if (Number.isFinite(v)) { n++; sum += v; }
  }
  if (n < minValid) return null;
  const mu = sum / n;
  let vSum = 0;
  for (let i = start; i < end; i++) {
    const v = values[i];
    if (Number.isFinite(v)) { const d = v - mu; vSum += d * d; }
  }
  const sd = Math.sqrt(vSum / n);
  if (!(sd > 1e-12)) return null;
  return { mu, sd, n };
}

/**
 * Normalizes OKX reverse-chronological UTC+8 taker-volume rows [openTs, sellVol, buyVol]
 * into strictly causal UTC 00:00 availability map:
 *   earliestKnownUtcDay = Math.ceil((openTs + DAY) / DAY) * DAY
 * Example: openTs=2026-12-26T16:00Z closes 2026-12-27T16:00Z -> knowable at 2026-12-28T00:00Z!
 * Last/odd row openTs=2026-03-04T08:00Z closes 2026-03-05T08:00Z -> knowable at 2026-03-06T00:00Z!
 * Returns chronologically sorted Map<availUtcDayTs, imbalance [-1, +1]>.
 */
export function normalizeOkxFlowCausal(rawRows) {
  if (!Array.isArray(rawRows) || !rawRows.length) return new Map();
  const sorted = rawRows
    .map((r) => [Number(r[0]), Number(r[1]), Number(r[2])])
    .filter(([ts, sv, bv]) => Number.isFinite(ts) && ts > 0 && ts < CUTOFF_MS && Number.isFinite(sv) && Number.isFinite(bv) && sv + bv > 0)
    .sort((a, b) => a[0] - b[0]);
  const out = new Map();
  for (const [openTs, sellV, buyV] of sorted) {
    const closeTs = openTs + DAY;
    const availUtcDay = Math.ceil(closeTs / DAY) * DAY;
    if (availUtcDay < CUTOFF_MS) {
      out.set(availUtcDay, (buyV - sellV) / (buyV + sellV));
    }
  }
  return out;
}

/**
 * Normalizes UTC-00 aligned Gate [ts, shortTaker, longTaker] or Binance Spot [ts, qv, tbqv]
 * into strictly causal next-day availability map (availUtcDay = openTs + DAY)!
 */
export function normalizeUtcFlowCausal(rawRows, mode) {
  if (!Array.isArray(rawRows) || !rawRows.length) return new Map();
  const sorted = rawRows
    .map((r) => [Number(r[0]), Number(r[1]), Number(r[2])])
    .filter(([ts, a, b]) => Number.isFinite(ts) && ts > 0 && ts < CUTOFF_MS && Number.isFinite(a) && Number.isFinite(b))
    .sort((a, b) => a[0] - b[0]);
  const out = new Map();
  for (const [openTs, a, b] of sorted) {
    let imb = NaN;
    if (mode === 'GATE' && a + b > 0) imb = (b - a) / (a + b); // (long - short) / total
    else if (mode === 'BSPOT' && a > 0) imb = (2 * b - a) / a; // (2*tbqv - qv) / qv
    if (!Number.isFinite(imb)) continue;
    const availUtcDay = Math.ceil((openTs + DAY) / DAY) * DAY;
    if (availUtcDay < CUTOFF_MS) out.set(availUtcDay, imb);
  }
  return out;
}

export function parseFunding(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const r of raw) {
    if (Array.isArray(r) && Number.isFinite(+r[0]) && Number.isFinite(+r[1])) out.push({ ts: +r[0], rate: +r[1] });
    else if (r && Number.isFinite(+r.fundingTime) && Number.isFinite(+r.fundingRate)) out.push({ ts: +r.fundingTime, rate: +r.fundingRate });
  }
  return out.sort((a, b) => a.ts - b.ts);
}

/**
 * Contiguous bar SHORT simulator (works identically for 1h diagnostic or 1d diagnostic).
 * Strictly separates: priceOnlyPct (directional), fundingPct (carry: SHORT receives +rate), feePct.
 * Any missing bar inside hold => CENSORED_GAP. SL checked FIRST, adverse gap-open + overshoot.
 */
export function simulateShortBars({
  entryTs,
  barAt,       // fn(ts) -> [o, h, l, c] | undefined
  stepMs,      // HOUR or DAY
  holdBars,    // 48 (for 1h) or 5 (for 1d)
  slFrac = 0.15,
  fundingList = [],
  feeRtPct = 0.40,
  slOvershootPct = 2.0,
}) {
  assertPreCutoff(entryTs, 'sl5_entryTs');
  const eBar = barAt(entryTs);
  if (!eBar || !(eBar[0] > 0)) return { status: 'NO_FILL_MISSING_ENTRY', entryTs };
  const entryPx = eBar[0];
  const slPx = entryPx * (1 + slFrac);
  const marks = new Float32Array(holdBars * 2);
  let markLen = 0, exitTs = null, exitPx = null, exitReason = null;

  for (let b = 0; b < holdBars; b++) {
    const ts = entryTs + b * stepMs;
    const bar = barAt(ts);
    if (!bar || !(bar[0] > 0 && bar[1] > 0 && bar[2] > 0 && bar[3] > 0)) {
      return { status: 'CENSORED_GAP', entryTs, gapAtTs: ts };
    }
    const [o, h, , c] = bar;
    const worstRet = ((entryPx - h) / entryPx) * 100;
    const closeRet = ((entryPx - c) / entryPx) * 100;
    marks[markLen * 2] = closeRet;
    marks[markLen * 2 + 1] = worstRet;
    markLen++;

    if (o >= slPx || h >= slPx) {
      const fillBase = o >= slPx ? o : slPx;
      exitPx = fillBase * (1 + slOvershootPct / 100);
      exitTs = ts + stepMs;
      exitReason = 'HARD_SL';
      break;
    }
    if (b === holdBars - 1) {
      exitPx = c;
      exitTs = ts + stepMs;
      exitReason = 'TIME_EXIT';
    }
  }

  const priceOnlyPct = ((entryPx - exitPx) / entryPx) * 100;
  let fundingPct = 0, settleCount = 0, fundingVerified = fundingList.length > 0;
  if (fundingList.length > 0) {
    for (const f of fundingList) {
      if (f.ts <= entryTs) continue;
      if (f.ts > exitTs) break;
      const mBar = barAt(Math.floor(f.ts / stepMs) * stepMs);
      if (!mBar || !(mBar[0] > 0)) { fundingVerified = false; continue; }
      fundingPct += f.rate * (mBar[0] / entryPx) * 100; // SHORT receives +rate!
      settleCount++;
    }
    if (exitTs - entryTs > 12 * HOUR && settleCount === 0) fundingVerified = false;
  }

  return {
    status: 'EXECUTED',
    entryTs, exitTs, exitReason,
    priceOnlyPct,
    fundingPct,
    feePct: feeRtPct,
    netPct: priceOnlyPct + fundingPct - feeRtPct,
    fundingVerified,
    settleCount,
    mtmMarks: marks.slice(0, markLen * 2),
    markStepMs: stepMs,
  };
}

export function simulatePortfolioR5(trades, { startEquity = 1000, slotFrac = 0.05, maxConc = 20, killDDPct = 15.0 } = {}) {
  const exec = trades.filter((t) => t.status === 'EXECUTED').sort((a, b) => a.entryTs - b.entryTs || String(a.sym).localeCompare(String(b.sym)));
  if (!exec.length) return { executed: 0, finalEq: startEquity, ddMtmPct: 0, kill15: false, dollarPF: null, taken: [] };
  const mc = (t) => (t.mtmMarks ? t.mtmMarks.length >> 1 : 0);
  const tsSet = new Set();
  for (const t of exec) { tsSet.add(t.entryTs); tsSet.add(t.exitTs); for (let i = 0; i < mc(t); i++) tsSet.add(t.entryTs + (i + 1) * t.markStepMs); }
  const timeline = [...tsSet].sort((a, b) => a - b);
  const byEntry = new Map();
  for (const t of exec) { if (!byEntry.has(t.entryTs)) byEntry.set(t.entryTs, []); byEntry.get(t.entryTs).push(t); }

  let cash = startEquity, peak = startEquity, ddMax = 0, kill15 = false, killAtIso = null;
  let dw = 0, dl = 0;
  const open = [], openSyms = new Set(), taken = [];
  for (const ts of timeline) {
    for (let i = open.length - 1; i >= 0; i--) {
      const p = open[i];
      if (p.trade.exitTs <= ts) {
        const pnl = p.notional * (p.trade.netPct / 100);
        cash += pnl; if (pnl > 0) dw += pnl; else dl += Math.abs(pnl);
        openSyms.delete(p.trade.sym); open.splice(i, 1);
      }
    }
    if (!kill15 && byEntry.has(ts)) {
      for (const tr of byEntry.get(ts)) {
        if (open.length >= maxConc || openSyms.has(tr.sym)) continue;
        const notional = cash * slotFrac;
        const gross = open.reduce((s, p) => s + p.notional, 0);
        if (gross + notional > cash * 1.0001) continue;
        open.push({ trade: tr, notional, lastC: 0, mIdx: 0 });
        openSyms.add(tr.sym);
        taken.push({ trade: tr, notional, pnl: notional * (tr.netPct / 100) });
      }
    }
    let uC = 0, uW = 0;
    for (const p of open) {
      const tr = p.trade, n = mc(tr);
      while (p.mIdx < n && tr.entryTs + (p.mIdx + 1) * tr.markStepMs < ts) p.mIdx++;
      if (p.mIdx < n && tr.entryTs + (p.mIdx + 1) * tr.markStepMs === ts) {
        p.lastC = tr.mtmMarks[p.mIdx * 2]; uC += p.notional * (p.lastC / 100); uW += p.notional * (tr.mtmMarks[p.mIdx * 2 + 1] / 100);
      } else { uC += p.notional * (p.lastC / 100); uW += p.notional * (p.lastC / 100); }
    }
    if (cash + uC > peak) peak = cash + uC;
    const dd = peak > 0 ? ((peak - (cash + uW)) / peak) * 100 : 0;
    if (dd > ddMax) ddMax = dd;
    if (!kill15 && dd >= killDDPct) { kill15 = true; killAtIso = new Date(ts).toISOString(); }
  }
  return {
    executed: taken.length,
    finalEq: r2(cash),
    ddMtmPct: r2(ddMax),
    kill15,
    killAtIso,
    dollarPF: dl > 0 ? r2(dw / dl) : (dw > 0 ? 99 : null),
    taken,
  };
}

export function exBest5Pct(trades) {
  const ex = trades.filter((t) => t.status === 'EXECUTED');
  if (!ex.length) return { dropped: 0, remaining: 0, avgNetPct: null };
  const s = [...ex].sort((a, b) => b.netPct - a.netPct);
  const k = Math.max(1, Math.ceil(s.length * 0.05));
  return { dropped: k, remaining: s.length - k, avgNetPct: r3(mean(s.slice(k).map((x) => x.netPct))) };
}

export function exTop10CoinsEq(trades, portOpts) {
  const ex = trades.filter((t) => t.status === 'EXECUTED');
  const full = simulatePortfolioR5(ex, portOpts);
  const byC = new Map();
  for (const t of full.taken) byC.set(t.trade.sym, (byC.get(t.trade.sym) || 0) + t.pnl);
  const top10 = new Set([...byC.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s]) => s));
  return simulatePortfolioR5(ex.filter((t) => !top10.has(t.sym)), portOpts).finalEq;
}
