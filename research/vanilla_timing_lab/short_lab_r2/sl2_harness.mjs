/**
 * sl2_harness.mjs — Pure, Causal, Tested Evaluation Primitives for Short Lab R2
 *
 * Completely standalone inside research/vanilla_timing_lab/short_lab_r2/.
 * Zero network calls, zero production mutations, strict < 1798547280000 cutoff.
 */
import { isExcludedResMomSymbol } from '../../../src/backtest/shadowWalletResMom.js';

export const CUTOFF_MS = 1798547280000; // 2026-12-29T12:28:00.000Z = 08:28 AST
export const M1 = 60_000;
export const M15 = 15 * M1;
export const HOUR = 60 * M1;
export const DAY = 24 * HOUR;

export const SPLIT_TRAIN_END = Date.UTC(2026, 2, 1);  // 2026-03-01
export const SPLIT_DEV_START = Date.UTC(2026, 2, 3);  // 2026-03-03 (48h purge)
export const SPLIT_DEV_END = Date.UTC(2026, 6, 1);    // 2026-07-01
export const SPLIT_HOLD_START = Date.UTC(2026, 6, 3); // 2026-07-03 (48h purge)

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const r2 = (v) => (Number.isFinite(v) ? Number(v.toFixed(2)) : null);
export const r3 = (v) => (Number.isFinite(v) ? Number(v.toFixed(3)) : null);
export const pct = (a, b) => (b > 0 ? Number(((a / b) * 100).toFixed(2)) : null);
export const mean = (arr) => {
  const f = arr.filter(Number.isFinite);
  return f.length ? f.reduce((a, b) => a + b, 0) / f.length : null;
};
export const median = (arr) => {
  const f = arr.filter(Number.isFinite).sort((a, b) => a - b);
  if (!f.length) return null;
  const m = f.length >> 1;
  return f.length % 2 ? f[m] : (f[m - 1] + f[m]) / 2;
};

export function assertPreCutoff(ts, label = 'ts') {
  if (!(Number.isFinite(ts) && ts < CUTOFF_MS)) {
    throw new Error(`CUTOFF_VIOLATION(${label}): ${ts} >= ${CUTOFF_MS}`);
  }
}

export function isExcludedShortSym(sym) {
  const s = String(sym || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!s) return true;
  if (isExcludedResMomSymbol(s)) return true;
  return /(STOCK|^NVDUSDT$)/i.test(s);
}

export function classifySplitR2(barCloseTs) {
  if (barCloseTs < SPLIT_TRAIN_END) return 'TRAIN';
  if (barCloseTs >= SPLIT_DEV_START && barCloseTs < SPLIT_DEV_END) return 'DEV';
  if (barCloseTs >= SPLIT_HOLD_START && barCloseTs < CUTOFF_MS) return 'HOLDOUT_INT';
  return 'PURGE';
}

export function ymOf(ts) {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function dayOf(ts) {
  return new Date(ts).toISOString().slice(0, 10);
}

export function closedPriorHourTs(barOpenTs) {
  return Math.floor(barOpenTs / HOUR) * HOUR - HOUR;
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

export function detHashInt(a, b) {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Strictly causal trailing OLS beta of coin 1h returns on BTC 1h returns.
 * Returns null if fewer than minPairs valid finite pairs or zero BTC variance (NO silent default!).
 */
export function computeRollingBeta(coinRetArr, btcRetArr, endIdx, win = 72, minPairs = 48) {
  const start = Math.max(0, endIdx - win + 1);
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = start; i <= endIdx; i++) {
    const x = btcRetArr[i];
    const y = coinRetArr[i];
    if (!(Number.isFinite(x) && Number.isFinite(y))) continue;
    n++;
    sx += x; sy += y;
    sxx += x * x; sxy += x * y;
  }
  if (n < minPairs) return null;
  const mx = sx / n;
  const my = sy / n;
  const varX = sxx / n - mx * mx;
  if (!(varX > 1e-10)) return null;
  const cov = sxy / n - mx * my;
  return clamp(cov / varX, 0.0, 3.0);
}

/**
 * Active pump veto (applied across all A/B arms):
 * Blocks shorting active pumps unless causal failure/rollover bar confirms.
 */
export function isActivePumpVetoed({ ret4h, chg24, close, open, prior4Low, perpImb15m }) {
  const isPump = (Number.isFinite(ret4h) && ret4h > 3.0) || (Number.isFinite(chg24) && chg24 >= 15.0);
  if (!isPump) return false;
  const hasRollover =
    Number.isFinite(prior4Low) &&
    close < prior4Low &&
    close < open &&
    Number.isFinite(perpImb15m) &&
    perpImb15m <= -10.0;
  return !hasRollover;
}

/**
 * Pre-registered B1/B2 continuous relative-weakness residual score.
 * Higher = stronger SHORT thesis (weak vs BTC beta & market median + sell flow + failed reclaim).
 */
export function computeRwScore({
  pctRankResBtc,   // 0 = weakest, 1 = strongest
  pctRankResMkt,   // 0 = weakest, 1 = strongest
  perpImb15m,
  belowVwap,
  failedReclaim,
  brokeLo8,
  fr,
  oiChg4,
  greenBr24,
  includeBreadth = true,
}) {
  const resZ = clamp((0.5 - pctRankResBtc) * 2.0 + (0.5 - pctRankResMkt) * 1.5, -2.0, 2.0);
  const takerZ = Number.isFinite(perpImb15m) ? clamp(-perpImb15m / 20, -1.5, 1.5) : 0;
  const structZ = (belowVwap ? 0.5 : -0.5) + (failedReclaim ? 0.7 : 0) + (brokeLo8 ? 0.5 : 0);
  let oiFrZ = 0;
  if (Number.isFinite(fr)) {
    if (fr >= 0.00005) oiFrZ += 0.4;
    else if (fr < -0.0003) oiFrZ -= 1.5;
  }
  if (Number.isFinite(oiChg4) && oiChg4 <= -1.0) oiFrZ += 0.3;
  const breadthBoost = includeBreadth && Number.isFinite(greenBr24)
    ? clamp((50 - greenBr24) / 30, -0.5, 1.0)
    : 0;
  return resZ + takerZ + structZ + oiFrZ + breadthBoost;
}

export function parseFunding(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const r of raw) {
    if (Array.isArray(r)) {
      const ts = +r[0], rate = +r[1];
      if (Number.isFinite(ts) && Number.isFinite(rate)) out.push({ ts, rate });
    } else if (r && Number.isFinite(+r.fundingTime) && Number.isFinite(+r.fundingRate)) {
      out.push({ ts: +r.fundingTime, rate: +r.fundingRate });
    }
  }
  out.sort((a, b) => a.ts - b.ts);
  return out;
}

export function lastFundingAsOf(fl, asOfTs) {
  let lo = 0, hi = fl.length - 1, idx = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (fl[m].ts <= asOfTs) { idx = m; lo = m + 1; }
    else hi = m - 1;
  }
  if (idx < 0) return { found: false, rate: null, prevRate: null, ts: null };
  return { found: true, rate: fl[idx].rate, prevRate: idx > 0 ? fl[idx - 1].rate : fl[idx].rate, ts: fl[idx].ts };
}

/**
 * Exact causal contiguous-1m SHORT trade simulator.
 * - Entry: next executable 1m open at entryTs (= barCloseTs). Missing bar => NO_FILL_MISSING_ENTRY_BAR.
 * - Any interior missing 1m bar => CENSORED_GAP (never skips gaps).
 * - SL ALWAYS checked BEFORE TP; adverse gap-open fills at max(open, sl) * (1 + slOvershootPct/100).
 * - Fixed-qty settlement funding (SHORT receives +rate, pays -rate; missing coverage flagged honestly).
 */
export function simulateShortContiguous1m({
  entryTs,
  m1Map,
  fundingList = [],
  exitSpec,
  feeRtPct = 0.40,
  slOvershootPct = 2.0,
  packMarks = false,
}) {
  assertPreCutoff(entryTs, 'sim_entryTs');
  const entryBar = m1Map.get(entryTs);
  if (!entryBar || !(entryBar[0] > 0)) {
    return { status: 'NO_FILL_MISSING_ENTRY_BAR', entryTs };
  }
  const entryFillPx = entryBar[0];
  const qty = 1 / entryFillPx;
  const slPx = entryFillPx * (1 + exitSpec.slFrac);
  const tpPx = exitSpec.tpFrac ? entryFillPx * (1 - exitSpec.tpFrac) : null;
  const maxHoldMin = exitSpec.maxHoldMin;

  let exitTs = null, exitPx = null, exitReason = null;
  let maxFavPct = 0, maxAdvPct = 0;
  // Compact MTM marks bucketed every markStepMin keeping EXACT worst minute-high in bucket: [ts, closeRetPct, worstRetPct]
  const markStepMin = maxHoldMin > 1440 ? 240 : maxHoldMin > 480 ? 120 : 60;
  const maxMarks = Math.ceil(maxHoldMin / markStepMin);
  const packed = packMarks ? new Float32Array(maxMarks * 2) : null;
  let packedLen = 0;
  const mtmMarks = packMarks ? null : [];
  let bucketWorstRet = Infinity;

  for (let m = 0; m < maxHoldMin; m++) {
    const ts = entryTs + m * M1;
    const b = m1Map.get(ts);
    if (!b || !(b[0] > 0 && b[1] > 0 && b[2] > 0 && b[3] > 0)) {
      return { status: 'CENSORED_GAP', entryTs, gapAtTs: ts, barsSeen: m };
    }
    const [o, h, l, c] = b;
    const favR = ((entryFillPx - l) / entryFillPx) * 100;
    const advR = ((entryFillPx - h) / entryFillPx) * 100;
    if (favR > maxFavPct) maxFavPct = favR;
    if (-advR > maxAdvPct) maxAdvPct = -advR;
    if (advR < bucketWorstRet) bucketWorstRet = advR;

    // 1. SL FIRST (adverse gap-open + overshoot)
    if (o >= slPx || h >= slPx) {
      const baseFill = o >= slPx ? o : slPx;
      exitPx = baseFill * (1 + slOvershootPct / 100);
      exitTs = ts + M1;
      exitReason = 'HARD_SL';
      break;
    }
    // 2. TP
    if (tpPx !== null && l <= tpPx) {
      exitPx = o <= tpPx ? o : tpPx;
      exitTs = ts + M1;
      exitReason = 'TP_HIT';
      break;
    }
    if (m % markStepMin === markStepMin - 1 || m === maxHoldMin - 1) {
      const closeRet = ((entryFillPx - c) / entryFillPx) * 100;
      if (packMarks) {
        packed[packedLen * 2] = closeRet;
        packed[packedLen * 2 + 1] = bucketWorstRet;
        packedLen++;
      } else {
        mtmMarks.push([ts + M1, closeRet, bucketWorstRet]);
      }
      bucketWorstRet = Infinity;
    }
    if (m === maxHoldMin - 1) {
      exitPx = c;
      exitTs = ts + M1;
      exitReason = 'TIME_EXIT';
    }
  }

  const priceRetPct = ((entryFillPx - exitPx) / entryFillPx) * 100;

  let fundingPct = 0;
  let settleCount = 0;
  let fundingVerified = fundingList.length > 0;
  if (fundingList.length > 0) {
    for (const f of fundingList) {
      if (f.ts <= entryTs) continue;
      if (f.ts > exitTs) break;
      const markBar = m1Map.get(Math.floor(f.ts / M1) * M1);
      if (!markBar || !(markBar[0] > 0)) {
        fundingVerified = false;
        continue;
      }
      fundingPct += f.rate * markBar[0] * qty * 100;
      settleCount++;
    }
    if (exitTs - entryTs > 9 * HOUR && settleCount === 0) fundingVerified = false;
  }

  return {
    status: 'EXECUTED',
    entryTs,
    exitTs,
    entryFillPx,
    exitPx,
    exitReason,
    priceRetPct,
    fundingPct,
    feePct: feeRtPct,
    netPct: priceRetPct + fundingPct - feeRtPct,
    fundingVerified,
    settleCount,
    maxFavPct,
    maxAdvPct,
    mtmMarks: packMarks ? (packedLen > 0 ? packed.slice(0, packedLen * 2) : null) : mtmMarks,
    markStepMs: packMarks ? markStepMin * M1 : 0,
  };
}

function getMarkCount(tr) {
  if (!tr.mtmMarks) return 0;
  return tr.markStepMs > 0 ? tr.mtmMarks.length >> 1 : tr.mtmMarks.length;
}
function getMarkTs(tr, idx) {
  if (tr.markStepMs > 0) return tr.entryTs + (idx + 1) * tr.markStepMs;
  return tr.mtmMarks[idx][0];
}
function getMarkCloseWorst(tr, idx) {
  if (tr.markStepMs > 0) return [tr.mtmMarks[idx * 2], tr.mtmMarks[idx * 2 + 1]];
  return [tr.mtmMarks[idx][1], tr.mtmMarks[idx][2]];
}

/**
 * Mark-to-market portfolio replay with transparent standalone vs executed accounting.
 */
export function simulateShortPortfolio(trades, {
  startEquity = 1000,
  slotFrac = 0.05,
  maxConc = 20,
  killDDPct = 15.0,
} = {}) {
  const exec = trades
    .filter((t) => t.status === 'EXECUTED')
    .sort((a, b) => a.entryTs - b.entryTs || String(a.sym).localeCompare(String(b.sym)));
  if (!exec.length) {
    return {
      standaloneExecuted: 0, portfolioExecuted: 0, skippedKill: 0, skippedCap: 0, skippedSym: 0,
      finalEq: startEquity, peakEq: startEquity, ddMtmPct: 0,
      kill15: false, killAtIso: null, dollarPF: null, pctPF: null, winPct: null, avgNetPct: null,
      taken: [],
    };
  }

  const tsSet = new Set();
  for (const t of exec) {
    tsSet.add(t.entryTs);
    tsSet.add(t.exitTs);
    const mc = getMarkCount(t);
    for (let i = 0; i < mc; i++) tsSet.add(getMarkTs(t, i));
  }
  const timeline = [...tsSet].sort((a, b) => a - b);
  const byEntry = new Map();
  for (const t of exec) {
    if (!byEntry.has(t.entryTs)) byEntry.set(t.entryTs, []);
    byEntry.get(t.entryTs).push(t);
  }

  let cash = startEquity;
  let peakEq = startEquity;
  let maxDDPct = 0;
  let kill15 = false;
  let killAtTs = null;
  let skippedKill = 0, skippedCap = 0, skippedSym = 0;
  let sumDollarWin = 0, sumDollarLoss = 0, sumPctWin = 0, sumPctLoss = 0;
  const open = [];
  const openSyms = new Set();
  const taken = [];

  for (const ts of timeline) {
    for (let i = open.length - 1; i >= 0; i--) {
      const p = open[i];
      if (p.trade.exitTs <= ts) {
        const pnl = p.notional * (p.trade.netPct / 100);
        cash += pnl;
        if (pnl > 0) sumDollarWin += pnl; else sumDollarLoss += Math.abs(pnl);
        if (p.trade.netPct > 0) sumPctWin += p.trade.netPct; else sumPctLoss += Math.abs(p.trade.netPct);
        openSyms.delete(p.trade.sym);
        open.splice(i, 1);
      }
    }

    if (byEntry.has(ts)) {
      for (const tr of byEntry.get(ts)) {
        if (kill15) { skippedKill++; continue; }
        if (open.length >= maxConc) { skippedCap++; continue; }
        if (openSyms.has(tr.sym)) { skippedSym++; continue; }
        const notional = cash * slotFrac;
        const curGross = open.reduce((s, p) => s + p.notional, 0);
        if (curGross + notional > cash * 1.0001) { skippedCap++; continue; }
        open.push({ trade: tr, notional, lastMarkPct: 0, mIdx: 0 });
        openSyms.add(tr.sym);
        taken.push({ trade: tr, notional, pnl: notional * (tr.netPct / 100) });
      }
    }

    let unrlClose = 0, unrlWorst = 0;
    for (const p of open) {
      const tr = p.trade;
      const mc = getMarkCount(tr);
      while (p.mIdx < mc && getMarkTs(tr, p.mIdx) < ts) p.mIdx++;
      if (p.mIdx < mc && getMarkTs(tr, p.mIdx) === ts) {
        const [clR, wrR] = getMarkCloseWorst(tr, p.mIdx);
        p.lastMarkPct = clR;
        unrlClose += p.notional * (clR / 100);
        unrlWorst += p.notional * (wrR / 100);
      } else {
        unrlClose += p.notional * (p.lastMarkPct / 100);
        unrlWorst += p.notional * (p.lastMarkPct / 100);
      }
    }
    const eqClose = cash + unrlClose;
    const eqWorst = cash + unrlWorst;
    if (eqClose > peakEq) peakEq = eqClose;
    const ddWorst = peakEq > 0 ? ((peakEq - eqWorst) / peakEq) * 100 : 0;
    if (ddWorst > maxDDPct) maxDDPct = ddWorst;
    if (!kill15 && ddWorst >= killDDPct) {
      kill15 = true;
      killAtTs = ts;
    }
  }

  const nets = taken.map((x) => x.trade.netPct);
  const wins = nets.filter((v) => v > 0).length;
  return {
    standaloneExecuted: exec.length,
    portfolioExecuted: taken.length,
    skippedKill,
    skippedCap,
    skippedSym,
    finalEq: r2(cash),
    peakEq: r2(peakEq),
    ddMtmPct: r2(maxDDPct),
    kill15,
    killAtIso: killAtTs ? new Date(killAtTs).toISOString() : null,
    dollarPF: sumDollarLoss > 0 ? r2(sumDollarWin / sumDollarLoss) : (sumDollarWin > 0 ? 99 : null),
    pctPF: sumPctLoss > 0 ? r2(sumPctWin / sumPctLoss) : (sumPctWin > 0 ? 99 : null),
    winPct: pct(wins, taken.length),
    avgNetPct: r3(mean(nets)),
    taken,
  };
}

export function removeTop5Pct(trades) {
  const exec = trades.filter((t) => t.status === 'EXECUTED');
  if (!exec.length) return { dropped: 0, remaining: 0, avgNetPct: null, pctPF: null };
  const sorted = [...exec].sort((a, b) => b.netPct - a.netPct);
  const k = Math.max(1, Math.ceil(sorted.length * 0.05));
  const rem = sorted.slice(k);
  const w = rem.filter((x) => x.netPct > 0).reduce((s, x) => s + x.netPct, 0);
  const l = Math.abs(rem.filter((x) => x.netPct <= 0).reduce((s, x) => s + x.netPct, 0));
  return { dropped: k, remaining: rem.length, avgNetPct: r3(mean(rem.map((x) => x.netPct))), pctPF: l > 0 ? r2(w / l) : (w > 0 ? 99 : null) };
}

export function concentrationStats(trades) {
  const exec = trades.filter((t) => t.status === 'EXECUTED');
  if (!exec.length) return { nCoins: 0, top5TradeSharePct: null, hhi: null, top10PnlSharePct: null };
  const cnt = new Map(), pnl = new Map();
  let sumPosPnl = 0;
  for (const t of exec) {
    cnt.set(t.sym, (cnt.get(t.sym) || 0) + 1);
    pnl.set(t.sym, (pnl.get(t.sym) || 0) + t.netPct);
  }
  const cntSorted = [...cnt.values()].sort((a, b) => b - a);
  const top5Cnt = cntSorted.slice(0, 5).reduce((a, b) => a + b, 0);
  const hhi = cntSorted.reduce((s, c) => s + (c / exec.length) ** 2, 0);
  const posList = [...pnl.values()].filter((v) => v > 0).sort((a, b) => b - a);
  sumPosPnl = posList.reduce((a, b) => a + b, 0);
  const top10Pos = posList.slice(0, 10).reduce((a, b) => a + b, 0);
  return {
    nCoins: cnt.size,
    top5TradeSharePct: pct(top5Cnt, exec.length),
    hhi: r3(hhi),
    top10PosCoinSharePct: sumPosPnl > 0 ? pct(top10Pos, sumPosPnl) : null,
  };
}

/**
 * Paired UTC-date-block bootstrap of net alpha = mean(arm) - mean(ctrl).
 * Blocks by day so concurrent cross-sectional entries never inflate significance.
 */
export function pairedDateBlockAlpha(armTrades, ctrlTrades, { nBoot = 500, seed = 20261229 } = {}) {
  const aExec = armTrades.filter((t) => t.status === 'EXECUTED');
  const cExec = ctrlTrades.filter((t) => t.status === 'EXECUTED');
  if (!aExec.length || !cExec.length) return { alphaPct: null, ci95: null, pGreaterZeroPct: null, nDays: 0 };

  const aByDay = new Map(), cByDay = new Map();
  for (const t of aExec) { const d = dayOf(t.entryTs); if (!aByDay.has(d)) aByDay.set(d, []); aByDay.get(d).push(t.netPct); }
  for (const t of cExec) { const d = dayOf(t.entryTs); if (!cByDay.has(d)) cByDay.set(d, []); cByDay.get(d).push(t.netPct); }
  const days = [...new Set([...aByDay.keys(), ...cByDay.keys()])].sort();
  const rawAlpha = mean(aExec.map((x) => x.netPct)) - mean(cExec.map((x) => x.netPct));

  // Precompute per-day sums & counts for fast cluster resampling
  const dayData = days.map((d) => {
    const aa = aByDay.get(d) || [];
    const cc = cByDay.get(d) || [];
    return { as: aa.reduce((x, y) => x + y, 0), an: aa.length, cs: cc.reduce((x, y) => x + y, 0), cn: cc.length };
  });
  const rng = makeRng(seed);
  const diffs = [];
  let gt0 = 0;
  for (let b = 0; b < nBoot; b++) {
    let as = 0, an = 0, cs = 0, cn = 0;
    for (let i = 0; i < dayData.length; i++) {
      const dd = dayData[Math.floor(rng() * dayData.length)];
      as += dd.as; an += dd.an; cs += dd.cs; cn += dd.cn;
    }
    if (an > 0 && cn > 0) {
      const df = as / an - cs / cn;
      diffs.push(df);
      if (df > 0) gt0++;
    }
  }
  diffs.sort((a, b) => a - b);
  const ciLo = diffs.length ? diffs[Math.floor(diffs.length * 0.025)] : null;
  const ciHi = diffs.length ? diffs[Math.min(diffs.length - 1, Math.floor(diffs.length * 0.975))] : null;
  return {
    alphaPct: r3(rawAlpha),
    ci95: ciLo !== null ? [r3(ciLo), r3(ciHi)] : null,
    pAlphaGt0Pct: diffs.length ? pct(gt0, diffs.length) : null,
    nDays: days.length,
  };
}

export function buildMonthRegimeMap(btc15) {
  const byM = new Map();
  for (const r of btc15) {
    const ym = ymOf(r[0]);
    const cur = byM.get(ym);
    if (!cur) byM.set(ym, { firstTs: r[0], firstPx: r[4], lastTs: r[0], lastPx: r[4] });
    else {
      if (r[0] < cur.firstTs) { cur.firstTs = r[0]; cur.firstPx = r[4]; }
      if (r[0] > cur.lastTs) { cur.lastTs = r[0]; cur.lastPx = r[4]; }
    }
  }
  const out = {};
  for (const [ym, v] of [...byM.entries()].sort()) {
    const ret = ((v.lastPx - v.firstPx) / v.firstPx) * 100;
    out[ym] = { btcRetPct: r2(ret), regime: ret < -5 ? 'BEAR' : ret > 5 ? 'BULL' : 'RANGE' };
  }
  return out;
}
