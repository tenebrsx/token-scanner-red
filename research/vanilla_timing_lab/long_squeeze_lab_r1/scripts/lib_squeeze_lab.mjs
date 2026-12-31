/**
 * lib_squeeze_lab.mjs — Strictly causal primitives for Strong Long Squeeze Lab R1.
 *
 * Key invariants:
 *   1. ZERO lookahead: causal18mHourKey fixes the 55-min lookahead in 18M metrics JSONs.
 *   2. Missingness = UNKNOWN (null), NEVER fake neutrality (0 / 1.0 / 50%).
 *   3. Exact 1m execution: next same-venue 1m open, SL-before-TP, gap fill, overshoot.
 *   4. Strict funding: execTs < fundTs <= exitTs, merged & conflict-checked, missing coverage censored.
 *   5. True hourly MTM 15% permanent kill switch (unrealized + accrued funding + entry fee).
 *   6. Zero side effects, zero network calls, zero writes outside caller control.
 */
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

export const M1 = 60_000;
export const M5 = 5 * M1;
export const M15 = 15 * M1;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

export const CUTOFF_UTC_MS = Date.UTC(2026, 11, 29, 12, 28, 0); // 2026-12-29T12:28:00Z (08:28 AST)

// 18M frozen chronological splits (diagnostic — previously mined archive, NOT fresh holdout)
export const S18_TRAIN_END = Date.UTC(2026, 2, 30, 0, 0, 0);    // purge 03-30..03-31
export const S18_DEV_START = Date.UTC(2026, 3, 1, 0, 0, 0);
export const S18_DEV_END = Date.UTC(2026, 6, 30, 0, 0, 0);      // purge 07-30..07-31
export const S18_HOLD_START = Date.UTC(2026, 7, 1, 0, 0, 0);
export const S18_HOLD_END = Date.UTC(2026, 11, 26, 0, 0, 0);

// hires_s3 225d frozen chronological splits (diagnostic)
export const HIRES_EARLY_END = Date.UTC(2026, 8, 1, 0, 0, 0);   // purge 09-01..09-02
export const HIRES_LATE_START = Date.UTC(2026, 8, 3, 0, 0, 0);
export const HIRES_LATE_END = Date.UTC(2026, 11, 26, 0, 0, 0);

// Patched stock-perp regex catching HKD suffix leak found in R1 (e.g. GATE:MINIMAXHKDUSDT)
const EXTRA_NON_CRYPTO_RE = /(HKD|CNH|CNY|KRW|SGD|TWD|INR|BRL|MXN|TRY|ZAR|SEK|NOK|PLN)USDT$/i;
export const AMBIGUOUS_TICKERS = new Set(['CVXUSDT']); // Convex Finance crypto vs Chevron equity

export function isExcludedSqueezeSymbol(symbol, { excludeAmbiguous = true } = {}) {
  const s = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (isExcludedResMomSymbol(s)) return true;
  if (EXTRA_NON_CRYPTO_RE.test(s)) return true;
  if (excludeAmbiguous && AMBIGUOUS_TICKERS.has(s)) return true;
  return false;
}

export function splitOf18m(ts, labelPurgeMs = 0) {
  if (ts < S18_TRAIN_END && ts + labelPurgeMs <= S18_TRAIN_END) return 'TRAIN';
  if (ts >= S18_DEV_START && ts < S18_DEV_END && ts + labelPurgeMs <= S18_DEV_END) return 'DEV';
  if (ts >= S18_HOLD_START && ts < S18_HOLD_END) return 'HOLDOUT_INT';
  return 'PURGE';
}

export function splitOfHires(ts, labelPurgeMs = 0) {
  if (ts < HIRES_EARLY_END && ts + labelPurgeMs <= HIRES_EARLY_END) return 'H_EARLY';
  if (ts >= HIRES_LATE_START && ts < HIRES_LATE_END) return 'H_LATE';
  return 'PURGE';
}

/**
 * STRICT CAUSAL hour key for 18M metrics JSONs (`oi1h`, `whale1h`, `retail1h`).
 * Forensic proof confirmed download2025H2.js & sibling vaults keyed hour `h`'s `:55` snapshot
 * under timestamp `h:00`. Reading `h` requires `h + 55m <= execTs`, i.e. `h <= execTs - 55m`.
 */
export function causal18mHourKey(execTs) {
  return Math.floor((execTs - 55 * M1) / HOUR) * HOUR;
}

export function liqTierOf(qv24) {
  if (!(qv24 >= 5_000_000)) return 'SUB5M';
  if (qv24 < 20_000_000) return 'LOW';
  if (qv24 < 100_000_000) return 'MID';
  return 'HIGH';
}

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

export function wilsonCi95Pct(k, n) {
  if (!(n > 0)) return [null, null];
  const z = 1.959963984540054;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [r2(Math.max(0, c - h) * 100), r2(Math.min(1, c + h) * 100)];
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

export function makeRng(seed = 20261229) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function pairedBlockBoot(a, b, B = 2000, blockLen = 14, seed = 9137) {
  const n = Math.min(a.length, b.length);
  if (n < 15) return { pMeanGt: null, pSrGt: null, meanDiffBpsCi95: [null, null] };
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

export function clusteredTStat(events, valFn, clusterMs = 5 * DAY) {
  if (!events.length) return { n: 0, nClusters: 0, mean: null, ci95: [null, null], tStat: null, pTwo: null };
  const buckets = new Map();
  const vals = [];
  for (const e of events) {
    const v = valFn(e);
    if (v == null || !Number.isFinite(v)) continue;
    vals.push(v);
    const cid = Math.floor(e.execTs / clusterMs);
    const arr = buckets.get(cid);
    if (arr) arr.push(v); else buckets.set(cid, [v]);
  }
  if (!vals.length) return { n: 0, nClusters: 0, mean: null, ci95: [null, null], tStat: null, pTwo: null };
  const cMeans = [...buckets.values()].map((a) => mean(a));
  if (cMeans.length < 2) return { n: vals.length, nClusters: cMeans.length, mean: r3(mean(vals)), ci95: [null, null], tStat: null, pTwo: null };
  const m = mean(cMeans);
  const s = std(cMeans);
  const se = s / Math.sqrt(cMeans.length);
  const t = se > 0 ? m / se : 0;
  const pTwo = 2 * (1 - normCdf(Math.abs(t)));
  return {
    n: vals.length,
    nClusters: cMeans.length,
    meanRaw: r3(mean(vals)),
    meanCluster: r3(m),
    ci95: [r3(m - 1.96 * se), r3(m + 1.96 * se)],
    tStat: r2(t),
    pTwo: r4(pTwo),
  };
}

export function exTop5Mean(arr) {
  if (arr.length < 20) return null;
  const s = [...arr].sort((a, b) => a - b);
  const keep = Math.max(1, Math.floor(s.length * 0.95));
  return r3(mean(s.slice(0, keep)));
}

/**
 * Merge multiple raw Binance funding arrays (supports [t,r], {time,rate}, {fundingTime,fundingRate}).
 * Deduplicates by exact ms timestamp, records conflicts (> 1e-8), and infers intervalH (1/4/8h).
 */
export function mergeFundingSources(sourceArrs) {
  const mp = new Map();
  let conflicts = 0;
  let maxConflictDiff = 0;
  for (const rawArr of sourceArrs) {
    if (!Array.isArray(rawArr)) continue;
    for (const e of rawArr) {
      let t, r;
      if (Array.isArray(e)) { t = Number(e[0]); r = Number(e[1]); }
      else if (e && typeof e === 'object') { t = Number(e.time ?? e.fundingTime ?? e.t); r = Number(e.rate ?? e.fundingRate ?? e.r); }
      else continue;
      if (!(t > 0) || !Number.isFinite(r)) continue;
      if (mp.has(t)) {
        const diff = Math.abs(mp.get(t) - r);
        if (diff > 1e-8) { conflicts++; if (diff > maxConflictDiff) maxConflictDiff = diff; }
      } else {
        mp.set(t, r);
      }
    }
  }
  const sorted = [...mp.entries()].sort((a, b) => a[0] - b[0]);
  const list = new Array(sorted.length);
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
    list[i] = { t, r, intervalH };
  }
  const ts = new Float64Array(list.length);
  const pref = new Float64Array(list.length + 1);
  for (let i = 0; i < list.length; i++) {
    ts[i] = list[i].t;
    pref[i + 1] = pref[i] + list[i].r;
  }
  return { list, ts, pref, conflicts, maxConflictDiff };
}

export function upperBound(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (arr[m] <= x) lo = m + 1; else hi = m;
  }
  return lo;
}

/** Strict post-entry funding sum: ONLY settlements with startTs < fundTs <= endTs. */
export function sumFundingStrict(fp, startTs, endTs) {
  if (!fp || !fp.ts.length || endTs <= startTs) return 0;
  return fp.pref[upperBound(fp.ts, endTs)] - fp.pref[upperBound(fp.ts, startTs)];
}

/**
 * Verifies continuous funding coverage spanning [startTs, endTs] with max allowed gap (default 12h).
 * Prevents silently treating missing funding histories (e.g. STGUSDT post-2026-09) as funding = 0!
 */
export function hasFundingCoverage(fp, startTs, endTs, maxGapMs = 12 * HOUR) {
  if (!fp || !fp.ts.length || endTs <= startTs) return false;
  const n = fp.ts.length;
  const iNextStart = upperBound(fp.ts, startTs);
  if (iNextStart === 0) return false; // no settlement at or before startTs
  const prevIdx = iNextStart - 1;
  if (startTs - fp.ts[prevIdx] > maxGapMs) return false;
  const iAfterEnd = upperBound(fp.ts, endTs);
  if (iAfterEnd >= n) {
    // Allow if the last known settlement is within maxGapMs of endTs? NO — fail closed if > 8h past last settlement!
    if (endTs - fp.ts[n - 1] > 8.5 * HOUR) return false;
  } else if (fp.ts[iAfterEnd] - endTs > maxGapMs) {
    return false;
  }
  const lastCheck = Math.min(n - 1, iAfterEnd);
  for (let i = prevIdx + 1; i <= lastCheck; i++) {
    if (fp.ts[i] - fp.ts[i - 1] > maxGapMs) return false;
  }
  return true;
}

/** Latest strictly causal funding rate with fl.t <= asOfTs. Returns null if missing or stale (>12h). */
export function lastFundingCausal(fp, asOfTs, maxAgeMs = 12 * HOUR) {
  if (!fp || !fp.list.length) return null;
  const idx = upperBound(fp.ts, asOfTs) - 1;
  if (idx < 0) return null;
  const cur = fp.list[idx];
  const ageMs = asOfTs - cur.t;
  if (ageMs > maxAgeMs) return null;
  return {
    rateRaw: cur.r,
    intervalH: cur.intervalH,
    rate8hEq: cur.r * (8 / cur.intervalH),
    ageMin: ageMs / M1,
    fundTs: cur.t,
  };
}

/**
 * Strictly causal cumulative bookDepth OBI persistence check over closed 1m snapshots inside [barTs, barTs+14m].
 * Returns unknown=true if fewer than `minValid` real snapshots exist (NEVER neutral 0!).
 */
export function evalObiPersistence(bookMap, barTs, bandIdx = 8, { minValid = 10, snapMinPct = 5.0 } = {}) {
  let sum = 0, cnt = 0, above = 0;
  for (let m = 0; m < 15; m++) {
    const row = bookMap.get(barTs + m * M1);
    if (!row) continue;
    const raw = row[bandIdx];
    if (raw == null || !Number.isFinite(raw)) continue;
    // Check that band actually has positive notional (b + a > 0) so empty book isn't fake 0
    const bIdx = bandIdx === 7 ? 1 : bandIdx === 8 ? 3 : bandIdx === 10 ? 5 : 3;
    const aIdx = bIdx + 1;
    if (!((row[bIdx] || 0) + (row[aIdx] || 0) > 0)) continue;
    const obiPct = raw * 100;
    sum += obiPct;
    cnt++;
    if (obiPct > snapMinPct) above++;
  }
  if (cnt < minValid) return { unknown: true, nValid: cnt, avgPct: null, countAbove: null };
  return { unknown: false, nValid: cnt, avgPct: sum / cnt, countAbove: above };
}

/**
 * Conservative 1m LONG trade simulation with:
 *   - entry at next executable 1m OPEN (`execTs`)
 *   - SL before TP on every 1m bar, gap fill `min(stopPx, open) * (1 - slOvershootFrac)`
 *   - funding strict `execTs < fundTs <= exitTs` + fail-closed coverage guard
 *   - compact hourly MTM checkpoints (ts, unrealizedPricePct, accruedFundPct) for TRUE MTM 15% kill!
 */
export function sim1mLongConservative(execTs, m1Map, fp, {
  holdMin = 1440,
  slFrac = 0.10,
  tpFrac = 0,
  rtFeePct = 0.40,
  slOvershootFrac = 0.02,
  minCovFrac = 0.75,
  captureMtm = true,
} = {}) {
  const b0 = m1Map.get(execTs);
  if (!b0 || !(b0[0] > 0)) return { censored: true, censorReason: 'NO_ENTRY_1M_OPEN', execTs };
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
  let maeBeforePeakPct = 0;
  let curMinMae = 0;
  let slipBeyondStopPct = 0;
  const mtmPts = captureMtm ? [] : null;
  let lastValidClose = ePx;

  for (let m = 0; m < holdMin; m++) {
    const barTs = execTs + m * M1;
    const b = m1Map.get(barTs);
    if (b && b[0] > 0 && b[1] > 0 && b[2] > 0 && b[3] > 0) {
      cnt1m++;
      const [o, h, l, c] = b;
      lastValidClose = c;
      const hiR = ((h - ePx) / ePx) * 100;
      const loR = ((l - ePx) / ePx) * 100;
      if (loR < curMinMae) curMinMae = loR;
      if (hiR > mfePct) { mfePct = hiR; maeBeforePeakPct = curMinMae; }
      if (loR < maePct) maePct = loR;

      // Conservative SL-first check
      if (l <= stopPx) {
        const gapFill = Math.min(stopPx, o);
        exitPx = gapFill * (1 - slOvershootFrac);
        slipBeyondStopPct = ((stopPx - exitPx) / ePx) * 100;
        exitReason = 'SL';
        exitTs = barTs + M1;
        exitM = m;
        break;
      }
      if (tpPx > 0 && h >= tpPx) {
        exitPx = tpPx;
        exitReason = 'TP';
        exitTs = barTs + M1;
        exitM = m;
        break;
      }
      if (m === holdMin - 1) {
        exitPx = c;
        exitTs = barTs + M1;
        exitM = m;
      }
    }
    if (captureMtm) {
      const barEndTs = barTs + M1;
      if (barEndTs % HOUR === 0) {
        const uPxPct = ((lastValidClose - ePx) / ePx) * 100;
        const uFundPct = -sumFundingStrict(fp, execTs, barEndTs) * 100;
        mtmPts.push([barEndTs, uPxPct, uFundPct]);
      }
    }
  }

  const expectedM = exitReason === 'TIME' ? holdMin : (exitM + 1);
  if (exitPx === null || cnt1m < Math.max(1, expectedM * minCovFrac)) {
    return { censored: true, censorReason: 'INSUFFICIENT_1M_PATH', execTs, cnt1m, expectedM, exitReason };
  }
  if (!hasFundingCoverage(fp, execTs, exitTs)) {
    return { censored: true, censorReason: 'MISSING_FUNDING_COVERAGE', execTs, exitTs, exitReason };
  }

  const pricePnlPct = ((exitPx - ePx) / ePx) * 100;
  const fundRateSum = sumFundingStrict(fp, execTs, exitTs);
  const fundPnlPct = -fundRateSum * 100; // LONG receives negative funding, pays positive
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
    slipBeyondStopPct: r3(slipBeyondStopPct),
    pricePnlPct: r4(pricePnlPct),
    fundPnlPct: r4(fundPnlPct),
    feePnlPct: r4(feePnlPct),
    netPnlPct: r4(netPnlPct),
    mfePct: r3(mfePct),
    maePct: r3(maePct),
    maeBeforePeakPct: r3(maeBeforePeakPct),
    mtmPts,
  };
}

/**
 * Independent price-only squeeze opportunity labels at executable 1m open.
 * NEVER exposed to signals; checks SL BEFORE TP on every 1m bar.
 */
export function computeSqueezeLabels1m(execTs, m1Map, px15Map, btcPx15Map, { minCovFrac = 0.75 } = {}) {
  const b0 = m1Map.get(execTs);
  if (!b0 || !(b0[0] > 0)) return null;
  const ePx = b0[0];
  const horizons = [60, 240, 720, 1440];
  const b12 = { tp: 0.12, sl: 0.06, maxM: 720, status: 0, done: false, hitM: null };
  const b15 = { tp: 0.15, sl: 0.08, maxM: 1440, status: 0, done: false, hitM: null };
  const bTrap = { tp: 0.06, sl: 0.07, maxM: 720, status: 0, done: false }; // trap = -1 (hits -7% before +6%)

  let mfe12 = 0, mae12 = 0, mfe24 = 0, mae24 = 0, maeBeforePeak24 = 0, curMae = 0;
  let cnt12 = 0, cnt24 = 0, close24 = null;
  const hRet = {};

  for (let m = 0; m < 1440; m++) {
    const b = m1Map.get(execTs + m * M1);
    if (b && b[1] > 0 && b[2] > 0 && b[3] > 0) {
      const [, h, l, c] = b;
      const hiR = ((h - ePx) / ePx) * 100;
      const loR = ((l - ePx) / ePx) * 100;
      if (m < 720) { cnt12++; if (hiR > mfe12) mfe12 = hiR; if (loR < mae12) mae12 = loR; }
      cnt24++;
      if (loR < curMae) curMae = loR;
      if (hiR > mfe24) { mfe24 = hiR; maeBeforePeak24 = curMae; }
      if (loR < mae24) mae24 = loR;
      if (m === 1439) close24 = c;

      for (const br of [b12, b15, bTrap]) {
        if (br.done || m >= br.maxM) continue;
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

  const ok12 = cnt12 >= 720 * minCovFrac;
  const ok24 = cnt24 >= 1440 * minCovFrac;
  const ret24 = close24 != null ? ((close24 - ePx) / ePx) * 100 : hRet[1440];
  const ex24 = exBtc[1440];
  const sqzExBtc10_24h = ok24 && ex24 != null && ret24 != null
    ? (ex24 >= 10 && maeBeforePeak24 > -7 && mfe24 > 0 && ret24 >= 0.5 * mfe24 ? 1 : 0)
    : null;

  return {
    sqz12_6_12h: ok12 ? (b12.status === 1 ? 1 : 0) : null,
    sqz15_8_24h: ok24 ? (b15.status === 1 ? 1 : 0) : null,
    sqzExBtc10_24h,
    falseBreakTrap12h: ok12 ? (bTrap.status === -1 ? 1 : 0) : null,
    mfe12Pct: ok12 ? r3(mfe12) : null,
    mae12Pct: ok12 ? r3(mae12) : null,
    mfe24Pct: ok24 ? r3(mfe24) : null,
    mae24Pct: ok24 ? r3(mae24) : null,
    maeBeforePeak24Pct: ok24 ? r3(maeBeforePeak24) : null,
    ret1h: hRet[60], ret4h: hRet[240], ret12h: hRet[720], ret24h: hRet[1440],
    exBtc1h: exBtc[60], exBtc4h: exBtc[240], exBtc12h: exBtc[720], exBtc24h: exBtc[1440],
    censored12: !ok12,
    censored24: !ok24,
  };
}

/**
 * Deterministic fixed-quantity portfolio simulator with TRUE HOURLY MARK-TO-MARKET (MTM)
 * permanent 15% kill switch!
 *
 * Kill modes:
 *   - 'MTM_15' (PRIMARY): permanently halts new entries if hourly MTM equity <= $850 OR
 *     trailing peak MTM DD >= 15%. Already-open positions exit naturally at causal SL/TIME.
 *   - 'NONE' (DIAGNOSTIC_UNCAPPED only — never primary headline!).
 *
 * Accounting invariant verified:
 *   finalEq === startEquityUsd + cumPriceUsd + cumFundUsd + cumFeeUsd (error < 1e-9 USD).
 */
export function simulateFixedQtyPortfolioMtm(trades, {
  startEquityUsd = 1000,
  fixedNotionalUsd = 100,
  maxConcurrent = 10,
  killPct = 15,
  killMode = 'MTM_15',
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

  let realizedEq = startEquityUsd;
  let cumPriceUsd = 0, cumFundUsd = 0, cumFeeUsd = 0;
  let peakMtmEq = startEquityUsd;
  let maxMtmDdPct = 0;
  let peakRealizedEq = startEquityUsd;
  let maxRealizedDdPct = 0;
  let killed = false;
  let killedAtTs = null;
  let killReason = null;
  let skippedConcurrent = 0, skippedSameSym = 0, skippedKilled = 0;

  const open = []; // { ...trade, entryFeeUsd, lastMtmPxPct, lastMtmFundPct, mtmIdx }
  const accepted = [];
  const dailyPnlUsd = nDays && day0Ms != null ? new Float64Array(nDays) : null;
  const dailyPriceUsd = nDays && day0Ms != null ? new Float64Array(nDays) : null;
  const dailyFundUsd = nDays && day0Ms != null ? new Float64Array(nDays) : null;

  const evalMtmAt = (ts) => {
    let unrealized = 0;
    for (const p of open) {
      if (p.mtmPts) {
        while (p.mtmIdx < p.mtmPts.length && p.mtmPts[p.mtmIdx][0] <= ts) {
          p.lastMtmPxPct = p.mtmPts[p.mtmIdx][1];
          p.lastMtmFundPct = p.mtmPts[p.mtmIdx][2];
          p.mtmIdx++;
        }
      }
      unrealized += fixedNotionalUsd * ((p.lastMtmPxPct + p.lastMtmFundPct) / 100) + p.entryFeeUsd;
    }
    const mtmEq = realizedEq + unrealized;
    if (mtmEq > peakMtmEq) peakMtmEq = mtmEq;
    const ddPct = peakMtmEq > 0 ? ((peakMtmEq - mtmEq) / peakMtmEq) * 100 : 0;
    if (ddPct > maxMtmDdPct) maxMtmDdPct = ddPct;
    if (!killed && killMode === 'MTM_15') {
      if (mtmEq <= startEquityUsd * (1 - killPct / 100)) {
        killed = true; killedAtTs = ts; killReason = 'MTM_INIT_15';
      } else if (ddPct >= killPct) {
        killed = true; killedAtTs = ts; killReason = 'MTM_TRAIL_15';
      }
    }
    return mtmEq;
  };

  const closeOne = (p) => {
    const priceUsd = fixedNotionalUsd * (p.pricePnlPct / 100);
    const fundUsd = fixedNotionalUsd * (p.fundPnlPct / 100);
    const feeUsd = fixedNotionalUsd * (p.feePnlPct / 100);
    const netUsd = priceUsd + fundUsd + feeUsd;
    cumPriceUsd += priceUsd;
    cumFundUsd += fundUsd;
    cumFeeUsd += feeUsd;
    realizedEq += netUsd;
    if (realizedEq > peakRealizedEq) peakRealizedEq = realizedEq;
    const rDd = peakRealizedEq > 0 ? ((peakRealizedEq - realizedEq) / peakRealizedEq) * 100 : 0;
    if (rDd > maxRealizedDdPct) maxRealizedDdPct = rDd;
    if (dailyPnlUsd) {
      const di = Math.floor((p.exitTs - day0Ms) / DAY);
      if (di >= 0 && di < nDays) {
        dailyPnlUsd[di] += netUsd;
        dailyPriceUsd[di] += priceUsd + feeUsd;
        dailyFundUsd[di] += fundUsd;
      }
    }
    accepted.push({
      sym: p.sym, execTs: p.execTs, exitTs: p.exitTs, qv24: p.qv24,
      exitReason: p.exitReason, pricePnlPct: p.pricePnlPct, fundPnlPct: p.fundPnlPct,
      feePnlPct: p.feePnlPct, netPnlPct: p.netPnlPct,
      priceUsd: r4(priceUsd), fundUsd: r4(fundUsd), feeUsd: r4(feeUsd), netUsd: r4(netUsd),
      eqAfter: r4(realizedEq),
    });
  };

  const advanceTo = (targetTs) => {
    // Process every hourly MTM checkpoint and every exit strictly <= targetTs in chronological order
    while (true) {
      let nextExitTs = Infinity;
      let nextExitIdx = -1;
      for (let i = 0; i < open.length; i++) {
        if (open[i].exitTs < nextExitTs) { nextExitTs = open[i].exitTs; nextExitIdx = i; }
      }
      let nextMtmTs = Infinity;
      for (const p of open) {
        if (p.mtmPts && p.mtmIdx < p.mtmPts.length && p.mtmPts[p.mtmIdx][0] < nextMtmTs) {
          nextMtmTs = p.mtmPts[p.mtmIdx][0];
        }
      }
      const nextEv = Math.min(nextExitTs, nextMtmTs);
      if (nextEv > targetTs) break;
      if (nextMtmTs <= nextExitTs) {
        evalMtmAt(nextMtmTs);
      } else {
        const [p] = open.splice(nextExitIdx, 1);
        closeOne(p);
        evalMtmAt(nextExitTs);
      }
    }
  };

  for (const tr of sorted) {
    advanceTo(tr.execTs);
    if (killed) { skippedKilled++; continue; }
    if (open.some((p) => p.sym === tr.sym)) { skippedSameSym++; continue; }
    if (open.length >= maxConcurrent) { skippedConcurrent++; continue; }
    const entryFeeUsd = fixedNotionalUsd * ((tr.feePnlPct / 2) / 100); // negative
    open.push({ ...tr, entryFeeUsd, lastMtmPxPct: 0, lastMtmFundPct: 0, mtmIdx: 0 });
    evalMtmAt(tr.execTs);
  }
  advanceTo(Number.MAX_SAFE_INTEGER);

  const accountingErrUsd = Math.abs(realizedEq - (startEquityUsd + cumPriceUsd + cumFundUsd + cumFeeUsd));
  const rets = accepted.map((t) => t.netPnlPct);
  const pxRets = accepted.map((t) => t.pricePnlPct);
  const wins = rets.filter((x) => x > 0);
  const losses = rets.filter((x) => x <= 0);
  const gw = wins.reduce((s, x) => s + x, 0);
  const gl = Math.abs(losses.reduce((s, x) => s + x, 0));
  const pxWins = pxRets.filter((x) => x > 0);
  const pxLosses = pxRets.filter((x) => x <= 0);
  const pgw = pxWins.reduce((s, x) => s + x, 0);
  const pgl = Math.abs(pxLosses.reduce((s, x) => s + x, 0));

  const dailyRets = dailyPnlUsd ? Array.from(dailyPnlUsd, (u) => u / startEquityUsd) : [];
  const dailyPxFeeRets = dailyPriceUsd ? Array.from(dailyPriceUsd, (u) => u / startEquityUsd) : [];
  const dailyFundRets = dailyFundUsd ? Array.from(dailyFundUsd, (u) => u / startEquityUsd) : [];
  const srD = dailyRets.length > 1 && std(dailyRets) > 0 ? mean(dailyRets) / std(dailyRets) : 0;
  const srPxD = dailyPxFeeRets.length > 1 && std(dailyPxFeeRets) > 0 ? mean(dailyPxFeeRets) / std(dailyPxFeeRets) : 0;

  const coinUsd = new Map();
  const coinPxUsd = new Map();
  const coinAbs = new Map();
  for (const t of accepted) {
    coinUsd.set(t.sym, (coinUsd.get(t.sym) || 0) + t.netUsd);
    coinPxUsd.set(t.sym, (coinPxUsd.get(t.sym) || 0) + t.priceUsd);
    coinAbs.set(t.sym, (coinAbs.get(t.sym) || 0) + Math.abs(t.netUsd));
  }
  const totalAbs = [...coinAbs.values()].reduce((s, x) => s + x, 0) || 1;
  const hhi = [...coinAbs.values()].reduce((s, x) => s + (x / totalAbs) ** 2, 0);
  const top10List = [...coinUsd.entries()].sort((a, b) => b[1] - a[1]);
  const top10Syms = top10List.slice(0, 10).map((x) => x[0]);

  return {
    killMode,
    n: accepted.length,
    uniqueCoins: coinUsd.size,
    wrNetPct: rets.length ? r2((wins.length / rets.length) * 100) : null,
    wrPxPct: pxRets.length ? r2((pxWins.length / pxRets.length) * 100) : null,
    pfNet: gl > 0 ? r2(gw / gl) : (gw > 0 ? 99 : null),
    pfPx: pgl > 0 ? r2(pgw / pgl) : (pgw > 0 ? 99 : null),
    avgNetPct: rets.length ? r3(mean(rets)) : null,
    avgPxPct: pxRets.length ? r3(mean(pxRets)) : null,
    avgFundPct: accepted.length ? r3(mean(accepted.map((t) => t.fundPnlPct))) : null,
    medNetPct: rets.length ? r3(med(rets)) : null,
    medPxPct: pxRets.length ? r3(med(pxRets)) : null,
    exTop5NetPct: exTop5Mean(rets),
    exTop5PxPct: exTop5Mean(pxRets),
    finalEq: r2(realizedEq),
    noFundEq: r2(startEquityUsd + cumPriceUsd + cumFeeUsd),
    cumPriceUsd: r2(cumPriceUsd),
    cumFundUsd: r2(cumFundUsd),
    cumFeeUsd: r2(cumFeeUsd),
    accountingErrUsd: Number(accountingErrUsd.toExponential(2)),
    maxMtmDdPct: r2(maxMtmDdPct),
    maxRealizedDdPct: r2(maxRealizedDdPct),
    srAnn: r2(srD * Math.sqrt(365)),
    srPxFeeAnn: r2(srPxD * Math.sqrt(365)),
    hhi: r3(hhi),
    top1Coin: top10List[0] ? { sym: top10List[0][0], usd: r2(top10List[0][1]) } : null,
    top5CoinsUsd: r2(top10List.slice(0, 5).reduce((s, x) => s + x[1], 0)),
    top10Syms,
    killed,
    killedAtIso: killedAtTs ? new Date(killedAtTs).toISOString() : null,
    killReason,
    skippedConcurrent,
    skippedSameSym,
    skippedKilled,
    dailyRets,
    dailyPxFeeRets,
    dailyFundRets,
    acceptedTrades: accepted,
  };
}

/**
 * Computes ATR-15m tercile cuts from a pool of candidate observations (purely causal per-split or full-pool strata descriptor).
 */
export function buildStratumKey(ev, atrCuts) {
  const btcSign = ev.btc4hRet == null ? 'U' : ev.btc4hRet >= 0 ? 'UP' : 'DN';
  const atrT = ev.atr15Pct == null ? 'U' : ev.atr15Pct < atrCuts[0] ? 'L' : ev.atr15Pct < atrCuts[1] ? 'M' : 'H';
  return `${ev.split}|${btcSign}|${atrT}|${ev.liqTier}`;
}

/**
 * Exact stratified random matched control: matches split x BTC4hSign x ATR15mTercile x LiqTier x exact count N.
 */
export function drawMatchedControl(targetEvents, poolByStratum, atrCuts, rng) {
  const needed = new Map();
  for (const e of targetEvents) {
    const k = buildStratumKey(e, atrCuts);
    needed.set(k, (needed.get(k) || 0) + 1);
  }
  const picked = [];
  let unmatched = 0;
  for (const [k, cnt] of needed.entries()) {
    const pool = poolByStratum.get(k) || [];
    if (!pool.length) { unmatched += cnt; continue; }
    for (let i = 0; i < cnt; i++) {
      picked.push(pool[Math.floor(rng() * pool.length)]);
    }
  }
  return { picked, unmatched };
}
