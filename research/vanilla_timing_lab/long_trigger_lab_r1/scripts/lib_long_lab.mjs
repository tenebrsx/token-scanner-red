/**
 * lib_long_lab.mjs — Shared strictly causal execution, funding, portfolio,
 * statistics, opportunity labeling, and scoring primitives for Long Trigger Lab R1.
 *
 * ZERO side effects, ZERO network calls, ZERO writes outside caller control.
 */

export const M1 = 60_000;
export const M15 = 15 * M1;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

export const SPLIT_TRAIN_END = Date.UTC(2026, 2, 30, 0, 0, 0);   // exclusive (purge 03-30..04-01)
export const SPLIT_DEV_START = Date.UTC(2026, 3, 1, 0, 0, 0);
export const SPLIT_DEV_END = Date.UTC(2026, 6, 30, 0, 0, 0);     // exclusive (purge 07-30..08-01)
export const SPLIT_HOLD_START = Date.UTC(2026, 7, 1, 0, 0, 0);
export const SPLIT_HOLD_END = Date.UTC(2026, 11, 26, 0, 0, 0);

export function splitOf18m(ts, labelPurgeMs = 0) {
  if (ts + labelPurgeMs <= SPLIT_TRAIN_END && ts < SPLIT_TRAIN_END) return 'TRAIN';
  if (ts >= SPLIT_DEV_START && ts < SPLIT_DEV_END && ts + labelPurgeMs <= SPLIT_DEV_END) return 'DEV';
  if (ts >= SPLIT_HOLD_START && ts < SPLIT_HOLD_END) return 'HOLDOUT_INT';
  return 'PURGE';
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const ramp = (v, lo, hi) => {
  if (v == null || !Number.isFinite(v)) return null;
  if (hi === lo) return v >= hi ? 1 : 0;
  return clamp((v - lo) / (hi - lo), 0, 1);
};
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
export const pct = (a, p) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))];
};
export const med = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(2)));
export const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(3)));
export const r4 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(4)));

export function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

export function dsrPct(dailyRets, nTrials) {
  const T = dailyRets.length;
  const s = std(dailyRets);
  if (T < 30 || !(s > 0)) return 0;
  const srD = mean(dailyRets) / s;
  const sk = skew(dailyRets);
  const ku = kurt(dailyRets);
  const g = 0.5772156649;
  const z = (n) => Math.max(0, Math.sqrt(2 * Math.log(n)) - (Math.log(Math.log(n)) + Math.log(4 * Math.PI)) / (2 * Math.sqrt(2 * Math.log(n))));
  const eMax = ((1 - g) * z(Math.max(2, nTrials)) + g * z(Math.max(2, nTrials) * Math.E)) / Math.sqrt(T);
  const denom = Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD));
  return r2(normCdf(((srD - eMax) * Math.sqrt(T - 1)) / denom) * 100);
}

/** Deterministic PRNG (LCG) */
export function makeRng(seed = 20261229) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Paired moving-block bootstrap on daily return vectors (a vs b). */
export function pairedBlockBoot(a, b, B = 2000, blockLen = 14, seed = 4207) {
  const n = Math.min(a.length, b.length);
  if (n < 15) return { pMeanGt: null, pSrGt: null, meanDiffCi95: [null, null] };
  const rnd = makeRng(seed);
  const nBlk = Math.ceil(n / blockLen);
  let wMean = 0, wSr = 0;
  const diffs = new Array(B);
  for (let i = 0; i < B; i++) {
    let sa = 0, sa2 = 0, sb = 0, sb2 = 0, cnt = 0;
    for (let blk = 0; blk < nBlk; blk++) {
      const st = Math.floor(rnd() * Math.max(1, n - blockLen + 1));
      for (let j = 0; j < blockLen && cnt < n; j++, cnt++) {
        const ra = a[st + j], rb = b[st + j];
        sa += ra; sa2 += ra * ra; sb += rb; sb2 += rb * rb;
      }
    }
    const ma = sa / cnt, mb = sb / cnt;
    diffs[i] = ma - mb;
    if (ma > mb) wMean++;
    const va = Math.max(1e-12, sa2 / cnt - ma * ma);
    const vb = Math.max(1e-12, sb2 / cnt - mb * mb);
    if (ma / Math.sqrt(va) > mb / Math.sqrt(vb)) wSr++;
  }
  diffs.sort((x, y) => x - y);
  return {
    pMeanGt: r2((wMean / B) * 100),
    pSrGt: r2((wSr / B) * 100),
    meanDiffBpsCi95: [r2(pct(diffs, 0.025) * 10_000), r2(pct(diffs, 0.975) * 10_000)],
  };
}

/** Episode-clustered t-stat (5-day blocks by default). */
export function clusteredTStat(events, valFn, clusterMs = 5 * DAY) {
  if (!events.length) return { n: 0, nClusters: 0, mean: null, tStat: null, pTwo: null };
  const buckets = new Map();
  let sumAll = 0;
  for (const e of events) {
    const v = valFn(e);
    if (!Number.isFinite(v)) continue;
    sumAll += v;
    const cid = Math.floor(e.execTs / clusterMs);
    const arr = buckets.get(cid);
    if (arr) arr.push(v); else buckets.set(cid, [v]);
  }
  const cMeans = [...buckets.values()].map((a) => mean(a));
  if (cMeans.length < 2) return { n: events.length, nClusters: cMeans.length, mean: r3(sumAll / Math.max(1, events.length)), tStat: null, pTwo: null };
  const m = mean(cMeans);
  const s = std(cMeans);
  const t = s > 0 ? m / (s / Math.sqrt(cMeans.length)) : 0;
  const pTwo = 2 * (1 - normCdf(Math.abs(t)));
  return { n: events.length, nClusters: cMeans.length, mean: r3(m), tStat: r2(t), pTwo: r4(pTwo) };
}

/** Parse and deduplicate funding rate history: [[tsMs, rate], ...] -> sorted [{t, r, intervalH}]. */
export function parseFundingList(rawArr) {
  const mp = new Map();
  if (!Array.isArray(rawArr)) return [];
  for (const e of rawArr) {
    const t = Number(e?.[0]);
    const r = Number(e?.[1]);
    if (!(t > 0) || !Number.isFinite(r)) continue;
    if (!mp.has(t)) mp.set(t, r);
  }
  const sorted = [...mp.entries()].sort((a, b) => a[0] - b[0]);
  const out = new Array(sorted.length);
  for (let i = 0; i < sorted.length; i++) {
    const [t, r] = sorted[i];
    let intervalH = 8;
    if (i > 0) {
      const dh = (t - sorted[i - 1][0]) / HOUR;
      if (dh >= 0.8 && dh <= 1.2) intervalH = 1;
      else if (dh >= 3.5 && dh <= 4.5) intervalH = 4;
      else if (dh >= 7.5 && dh <= 8.5) intervalH = 8;
    } else if (sorted.length > 1) {
      const dh = (sorted[1][0] - t) / HOUR;
      if (dh >= 0.8 && dh <= 1.2) intervalH = 1;
      else if (dh >= 3.5 && dh <= 4.5) intervalH = 4;
    }
    out[i] = { t, r, intervalH };
  }
  return out;
}

export function buildFundingPrefix(fl) {
  const ts = new Float64Array(fl.length);
  const pref = new Float64Array(fl.length + 1);
  for (let i = 0; i < fl.length; i++) {
    ts[i] = fl[i].t;
    pref[i + 1] = pref[i] + fl[i].r;
  }
  return { ts, pref };
}

export function upperBound(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (arr[m] <= x) lo = m + 1; else hi = m;
  }
  return lo;
}

/**
 * STRICT post-entry funding sum: sums ONLY settlements with startTs < fundTs <= endTs.
 * Returns raw decimal sum (e.g. +0.0005 = 5 bps paid by longs).
 */
export function sumFundingStrict(fp, startTs, endTs) {
  if (!fp || !fp.ts.length || endTs <= startTs) return 0;
  return fp.pref[upperBound(fp.ts, endTs)] - fp.pref[upperBound(fp.ts, startTs)];
}

/** Latest strictly causal funding rate with fl.t <= asOfTs. Returns null if none exists yet! */
export function lastFundingCausal(fl, asOfTs) {
  if (!fl || !fl.length) return null;
  let lo = 0, hi = fl.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (fl[m].t <= asOfTs) lo = m + 1; else hi = m;
  }
  const idx = lo - 1;
  if (idx < 0) return null;
  const cur = fl[idx];
  const prev = idx >= 1 ? fl[idx - 1] : null;
  const nextTs = lo < fl.length ? fl[lo].t : 0;
  return {
    rateRaw: cur.r,
    intervalH: cur.intervalH,
    rate8hEq: cur.r * (8 / cur.intervalH),
    prevRateRaw: prev ? prev.r : cur.r,
    ageMin: (asOfTs - cur.t) / M1,
    nextTs,
  };
}

/**
 * Exact conservative 1m trade simulation (LONG only here, parameterized for unit testing).
 *   - Enters at 1m OPEN at `execTs` (NEVER bar close / lookahead!)
 *   - Stop-Loss checked BEFORE Take-Profit on every 1m bar!
 *   - Gap fill: `min(stopPx, open)` for LONG, `max(stopPx, open)` for SHORT
 *   - Applies SL overshoot (adverse fill slippage) on SL exits
 *   - Funding: STRICTLY `execTs < fundTs <= exitTs`; LONG receives negative, pays positive
 *   - Missing-data guard: if cnt1m < 75% of expected minutes (TIME: holdMin; SL/TP: exitM+1)
 *     returns `{ censored: true, reason: 'CENSORED_DATA_GAP' }` (NEVER drops early stops!)
 */
export function sim1mLongConservative(execTs, m1Map, fp, {
  holdMin = 2880,
  slFrac = 0.15,
  tpFrac = 0,
  rtFeePct = 0.40,
  slOvershootFrac = 0.02,
  minCovFrac = 0.75,
} = {}) {
  const b0 = m1Map.get(execTs);
  if (!b0 || !(b0[0] > 0)) {
    return { censored: true, censorReason: 'NO_ENTRY_1M_OPEN', execTs };
  }
  const ePx = b0[0];
  const stopPx = ePx * (1 - slFrac);
  const tpPx = tpFrac > 0 ? ePx * (1 + tpFrac) : 0;
  let exitPx = null;
  let exitTs = execTs;
  let exitReason = 'TIME';
  let cnt1m = 0;
  let exitM = -1;
  let mfePct = 0;
  let maePct = 0;
  let maxPeakTs = execTs;
  let maeBeforePeakPct = 0;
  let curMinMae = 0;

  for (let m = 0; m < holdMin; m++) {
    const b = m1Map.get(execTs + m * M1);
    if (!b) continue;
    cnt1m++;
    const [o, h, l, c] = b;
    const hiR = ((h - ePx) / ePx) * 100;
    const loR = ((l - ePx) / ePx) * 100;
    if (loR < curMinMae) curMinMae = loR;
    if (hiR > mfePct) {
      mfePct = hiR;
      maxPeakTs = execTs + (m + 1) * M1;
      maeBeforePeakPct = curMinMae;
    }
    if (loR < maePct) maePct = loR;

    // Conservative SL-first check with gap fill + adverse overshoot
    if (l <= stopPx) {
      const fill = Math.min(stopPx, o);
      exitPx = fill * (1 - slOvershootFrac);
      exitReason = 'SL';
      exitTs = execTs + (m + 1) * M1;
      exitM = m;
      break;
    }
    if (tpPx > 0 && h >= tpPx) {
      exitPx = tpPx;
      exitReason = 'TP';
      exitTs = execTs + (m + 1) * M1;
      exitM = m;
      break;
    }
    if (m === holdMin - 1) {
      exitPx = c;
      exitTs = execTs + (m + 1) * M1;
      exitM = m;
    }
  }
  const expectedM = exitReason === 'TIME' ? holdMin : (exitM + 1);
  if (exitPx === null || cnt1m < Math.max(1, expectedM * minCovFrac)) {
    return { censored: true, censorReason: 'INSUFFICIENT_1M_PATH', execTs, cnt1m, expectedM, exitReason };
  }
  const pricePnlPct = ((exitPx - ePx) / ePx) * 100;
  const fundRateSum = sumFundingStrict(fp, execTs, exitTs);
  const fundPnlPct = -fundRateSum * 100; // LONG pays positive, receives negative
  const feePnlPct = -rtFeePct;
  const netPnlPct = pricePnlPct + fundPnlPct + feePnlPct;
  return {
    censored: false,
    execTs,
    exitTs,
    holdMinActual: exitM + 1,
    ePx,
    exitPx,
    exitReason,
    cnt1m,
    expectedM,
    pricePnlPct: r4(pricePnlPct),
    fundPnlPct: r4(fundPnlPct),
    feePnlPct: r4(feePnlPct),
    netPnlPct: r4(netPnlPct),
    mfePct: r3(mfePct),
    maePct: r3(maePct),
    maeBeforePeakPct: r3(maeBeforePeakPct),
    maxPeakTs,
  };
}

/**
 * Independent triple-barrier + sustained-upside opportunity labeling at executable 1m open.
 * NEVER exposed to signals. Checks SL BEFORE TP on every 1m bar!
 */
export function computeOpportunityLabels1m(execTs, m1Map, px15Map, btcPx15Map, { minCovFrac = 0.75 } = {}) {
  const b0 = m1Map.get(execTs);
  if (!b0 || !(b0[0] > 0)) return null;
  const ePx = b0[0];
  const horizons = [60, 240, 720, 1440]; // 1h, 4h, 12h, 24h
  const barriers = [
    { key: 'opp8_5_8h', tp: 0.08, sl: 0.05, maxM: 480, status: 0, done: false, hitM: null },
    { key: 'opp12_7_24h', tp: 0.12, sl: 0.07, maxM: 1440, status: 0, done: false, hitM: null },
    { key: 'opp15_8_48h', tp: 0.15, sl: 0.08, maxM: 2880, status: 0, done: false, hitM: null },
  ];
  let mfe24 = 0, curMae = 0, maeBeforePeak24 = 0, peakPx24 = ePx, close24 = null, cnt24 = 0, cnt48 = 0;
  let lastClose = ePx;
  const hRet = {};
  const maxScan = 2880;
  for (let m = 0; m < maxScan; m++) {
    const b = m1Map.get(execTs + m * M1);
    if (b) {
      const [, h, l, c] = b;
      lastClose = c;
      if (m < 1440) {
        cnt24++;
        const hiR = ((h - ePx) / ePx) * 100;
        const loR = ((l - ePx) / ePx) * 100;
        if (loR < curMae) curMae = loR;
        if (hiR > mfe24) {
          mfe24 = hiR;
          peakPx24 = h;
          maeBeforePeak24 = curMae;
        }
        if (m === 1439) close24 = c;
      }
      cnt48++;
      for (const br of barriers) {
        if (br.done || m >= br.maxM) continue;
        // Conservative SL before TP
        if (l <= ePx * (1 - br.sl)) { br.status = -1; br.done = true; br.hitM = m + 1; }
        else if (h >= ePx * (1 + br.tp)) { br.status = 1; br.done = true; br.hitM = m + 1; }
      }
    }
    if (horizons.includes(m + 1)) {
      const pxEnd = b ? b[3] : (px15Map?.get(execTs + (m + 1) * M1 - M15) || null);
      hRet[m + 1] = pxEnd ? r3(((pxEnd - ePx) / ePx) * 100) : null;
    }
  }
  const btc0 = btcPx15Map?.get(execTs - M15) || btcPx15Map?.get(execTs) || 0;
  const exBtc = {};
  for (const hm of horizons) {
    const btcEnd = btc0 > 0 ? (btcPx15Map?.get(execTs + hm * M1 - M15) || 0) : 0;
    const bRet = btc0 > 0 && btcEnd > 0 ? ((btcEnd - btc0) / btc0) * 100 : null;
    exBtc[hm] = hRet[hm] != null && bRet != null ? r3(hRet[hm] - bRet) : null;
  }
  const opp8 = cnt24 >= 480 * minCovFrac ? (barriers[0].status === 1 ? 1 : 0) : null;
  const opp12 = cnt24 >= 1440 * minCovFrac ? (barriers[1].status === 1 ? 1 : 0) : null;
  const opp15 = cnt48 >= 2880 * minCovFrac ? (barriers[2].status === 1 ? 1 : 0) : null;
  const ret24 = close24 != null ? ((close24 - ePx) / ePx) * 100 : hRet[1440];
  const oppSust24 =
    cnt24 >= 1440 * minCovFrac && ret24 != null
      ? (ret24 >= 10 && maeBeforePeak24 > -7 && mfe24 > 0 && ret24 >= 0.5 * mfe24 ? 1 : 0)
      : null;

  return {
    ePx,
    opp8_5_8h: opp8,
    opp12_7_24h: opp12,
    opp15_8_48h: opp15,
    oppSust24,
    mfe24Pct: r3(mfe24),
    maeBeforePeak24Pct: r3(maeBeforePeak24),
    peakPx24,
    ret1h: hRet[60],
    ret4h: hRet[240],
    ret12h: hRet[720],
    ret24h: hRet[1440],
    exBtc1h: exBtc[60],
    exBtc4h: exBtc[240],
    exBtc12h: exBtc[720],
    exBtc24h: exBtc[1440],
    censored24: cnt24 < 1440 * minCovFrac,
    censored48: cnt48 < 2880 * minCovFrac,
  };
}

/**
 * Deterministic fixed-quantity portfolio simulator with explicit cash/realized/fees/funding
 * accounting AND permanent 15% kill switch!
 *
 * `trades`: array of candidate closed trades `{ sym, execTs, exitTs, qv24, pricePnlPct, fundPnlPct, feePnlPct, netPnlPct }`.
 * Fixed quantity = `fixedNotionalUsd` per trade (no compounding trickery!).
 * Exact invariant checked: `equity === startEquity + cumPriceUsd + cumFundUsd + cumFeeUsd`.
 */
export function simulateFixedQtyPortfolio(trades, {
  startEquityUsd = 1000,
  fixedNotionalUsd = 100,
  maxConcurrent = 10,
  killPct = 15,
  killMode = 'NONE', // 'NONE' | 'INITIAL_EQUITY' | 'TRAILING_PEAK'
  day0Ms = null,
  nDays = null,
  excludeSyms = null,
} = {}) {
  const filt = excludeSyms ? trades.filter((t) => !excludeSyms.has(t.sym)) : trades;
  const sorted = [...filt].sort((a, b) => {
    if (a.execTs !== b.execTs) return a.execTs - b.execTs;
    if ((b.qv24 || 0) !== (a.qv24 || 0)) return (b.qv24 || 0) - (a.qv24 || 0);
    return a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0;
  });

  let equity = startEquityUsd;
  let peakEq = startEquityUsd;
  let maxDdPct = 0;
  let cumPriceUsd = 0;
  let cumFundUsd = 0;
  let cumFeeUsd = 0;
  let killed = false;
  let killedAtTs = null;
  let skippedConcurrent = 0;
  let skippedSameSym = 0;
  let skippedKilled = 0;

  const open = []; // sorted or scanned; maxConcurrent <= 20 so scan is trivial
  const accepted = [];
  const dailyPnlUsd = nDays && day0Ms != null ? new Float64Array(nDays) : null;

  const closeUpTo = (ts) => {
    // Release positions closed at or before ts in chronological exit order
    open.sort((a, b) => a.exitTs - b.exitTs);
    while (open.length && open[0].exitTs <= ts) {
      const p = open.shift();
      const priceUsd = fixedNotionalUsd * (p.pricePnlPct / 100);
      const fundUsd = fixedNotionalUsd * (p.fundPnlPct / 100);
      const feeUsd = fixedNotionalUsd * (p.feePnlPct / 100);
      const netUsd = priceUsd + fundUsd + feeUsd;
      cumPriceUsd += priceUsd;
      cumFundUsd += fundUsd;
      cumFeeUsd += feeUsd;
      equity += netUsd;
      if (equity > peakEq) peakEq = equity;
      const ddPct = peakEq > 0 ? ((peakEq - equity) / peakEq) * 100 : 0;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
      if (dailyPnlUsd) {
        const di = Math.floor((p.exitTs - day0Ms) / DAY);
        if (di >= 0 && di < nDays) dailyPnlUsd[di] += netUsd;
      }
      if (!killed && killMode === 'INITIAL_EQUITY' && equity <= startEquityUsd * (1 - killPct / 100)) {
        killed = true; killedAtTs = p.exitTs;
      }
      if (!killed && killMode === 'TRAILING_PEAK' && ddPct >= killPct) {
        killed = true; killedAtTs = p.exitTs;
      }
      accepted.push({ ...p, priceUsd: r4(priceUsd), fundUsd: r4(fundUsd), feeUsd: r4(feeUsd), netUsd: r4(netUsd), eqAfter: r4(equity) });
    }
  };

  for (const tr of sorted) {
    closeUpTo(tr.execTs);
    if (killed) { skippedKilled++; continue; }
    if (open.some((p) => p.sym === tr.sym)) { skippedSameSym++; continue; }
    if (open.length >= maxConcurrent) { skippedConcurrent++; continue; }
    open.push(tr);
  }
  closeUpTo(Number.MAX_SAFE_INTEGER);

  const accountingCheck = Math.abs(equity - (startEquityUsd + cumPriceUsd + cumFundUsd + cumFeeUsd));
  const rets = accepted.map((t) => t.netPnlPct);
  const wins = rets.filter((x) => x > 0);
  const losses = rets.filter((x) => x <= 0);
  const gw = wins.reduce((s, x) => s + x, 0);
  const gl = Math.abs(losses.reduce((s, x) => s + x, 0));
  const dailyRets = dailyPnlUsd ? Array.from(dailyPnlUsd, (u) => u / startEquityUsd) : [];
  const srD = dailyRets.length > 1 && std(dailyRets) > 0 ? mean(dailyRets) / std(dailyRets) : 0;

  // Concentration metrics
  const coinUsd = new Map();
  const coinAbs = new Map();
  for (const t of accepted) {
    coinUsd.set(t.sym, (coinUsd.get(t.sym) || 0) + t.netUsd);
    coinAbs.set(t.sym, (coinAbs.get(t.sym) || 0) + Math.abs(t.netUsd));
  }
  const totalAbs = [...coinAbs.values()].reduce((s, x) => s + x, 0) || 1;
  const hhi = [...coinAbs.values()].reduce((s, x) => s + (x / totalAbs) ** 2, 0);
  const coinListDesc = [...coinUsd.entries()].sort((a, b) => b[1] - a[1]);
  const top10Set = new Set(coinListDesc.slice(0, 10).map((x) => x[0]));

  // EX-TOP-5% trades (by netPnlPct)
  let exTop5AvgPct = null;
  if (rets.length >= 20) {
    const sr = [...rets].sort((a, b) => a - b);
    const keep = Math.max(1, Math.floor(sr.length * 0.95));
    exTop5AvgPct = r3(mean(sr.slice(0, keep)));
  }

  return {
    n: accepted.length,
    uniqueCoins: coinUsd.size,
    wrPct: rets.length ? r2((wins.length / rets.length) * 100) : null,
    pf: gl > 0 ? r2(gw / gl) : (gw > 0 ? 99 : null),
    avgNetPct: rets.length ? r3(mean(rets)) : null,
    medNetPct: rets.length ? r3(med(rets)) : null,
    sumNetUsd: r2(equity - startEquityUsd),
    finalEq: r2(equity),
    cumPriceUsd: r2(cumPriceUsd),
    cumFundUsd: r2(cumFundUsd),
    cumFeeUsd: r2(cumFeeUsd),
    accountingErrUsd: Number(accountingCheck.toExponential(2)),
    maxDdPct: r2(maxDdPct),
    srAnn: r2(srD * Math.sqrt(365)),
    exTop5AvgPct,
    hhi: r3(hhi),
    top1Coin: coinListDesc[0] ? { sym: coinListDesc[0][0], usd: r2(coinListDesc[0][1]) } : null,
    top5CoinsUsd: r2(coinListDesc.slice(0, 5).reduce((s, x) => s + x[1], 0)),
    top10Syms: [...top10Set],
    killed,
    killedAtIso: killedAtTs ? new Date(killedAtTs).toISOString() : null,
    skippedConcurrent,
    skippedSameSym,
    skippedKilled,
    dailyRets,
    acceptedTrades: accepted,
  };
}

/** Build 1h-equivalent candle array (nH bars ending at 15m index k) strictly causally. */
export function buildEq1hCandles(kl, k, nH = 60) {
  const st = k - nH * 4 + 1;
  if (st < 0) return null;
  const out = new Array(nH);
  for (let h = 0; h < nH; h++) {
    const i0 = st + h * 4;
    let hi = kl[i0][2], lo = kl[i0][3], v = 0;
    for (let j = 0; j < 4; j++) {
      const b = kl[i0 + j];
      if (b[2] > hi) hi = b[2];
      if (b[3] < lo) lo = b[3];
      v += b[5] || 0;
    }
    out[h] = { time: kl[i0][0], open: kl[i0][1], high: hi, low: lo, close: kl[i0 + 3][4], volume: v };
  }
  return out;
}

/**
 * Weighted average over available (non-null) components ONLY.
 * NEVER fabricates or imputes missing fields to 0!
 */
export function weightedAvailable(parts) {
  let wSum = 0, vSum = 0, totalW = 0;
  for (const [w, val] of parts) {
    totalW += w;
    if (val != null && Number.isFinite(val)) {
      wSum += w;
      vSum += w * val;
    }
  }
  const cov = totalW > 0 ? wSum / totalW : 0;
  if (wSum <= 0) return { score: null, cov: 0 };
  return { score: (vSum / wSum) * 100, cov };
}

/** Calibration table by score decile/bin (reports empirical outcome rates + CI, NOT fake win prob). */
export function buildCalibrationBins(events, bins = [[0, 50], [50, 60], [60, 70], [70, 80], [80, 101]]) {
  return bins.map(([lo, hi]) => {
    const sub = events.filter((e) => e.score != null && e.score >= lo && e.score < hi);
    const o12 = sub.filter((e) => e.labels?.opp12_7_24h != null);
    const p12 = o12.length ? o12.filter((e) => e.labels.opp12_7_24h === 1).length / o12.length : null;
    const se = p12 != null && o12.length > 0 ? Math.sqrt((p12 * (1 - p12)) / o12.length) : null;
    const rets = sub.filter((e) => e.trade && !e.trade.censored).map((e) => e.trade.netPnlPct);
    const ex24 = sub.filter((e) => e.labels?.exBtc24h != null).map((e) => e.labels.exBtc24h);
    return {
      bin: `${lo}-${hi === 101 ? 100 : hi - 1}`,
      n: sub.length,
      nLabeled12: o12.length,
      opp12RatePct: p12 != null ? r2(p12 * 100) : null,
      opp12Ci95Pct: p12 != null && se != null ? [r2(Math.max(0, p12 - 1.96 * se) * 100), r2(Math.min(1, p12 + 1.96 * se) * 100)] : null,
      avgExBtc24hPct: ex24.length ? r3(mean(ex24)) : null,
      avgNet48hPct: rets.length ? r3(mean(rets)) : null,
    };
  });
}
