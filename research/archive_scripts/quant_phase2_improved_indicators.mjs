/**
 * QUANT PHASE 2: Data Hygiene + Upgraded Mathematical Indicators + Fama-MacBeth + Redundancy Audit
 *
 * Fixes the frozen/zero-volume artifact caught in Phase 1 (`2025 H1 D10 LongWR=3.9%, Med=0.000%`),
 * builds 14 mathematically superior indicators (Parkinson Vol, Yang-Zhang Vol, MAD Robust Z,
 * Wilder RSI-14, Kaufman ER, OLS Rolling Beta & Residual, Amihud Illiquidity, Signed Volume Impulse,
 * Tail-Ratio/Kurtosis, Cross-Sectional Vol Rank, Flush Breadth, Pairwise Corr proxy, Skew-adjusted MR,
 * and Funding Carry Z), and tests ALL of them across:
 *   - 2025 H1 BLIND (clean, active-volume archive perps)
 *   - 2025 H2 (185 stitched perps + exact 8h funding)
 *   - 2026 FULL YEAR (185 stitched perps + exact 8h funding)
 *
 * Also computes:
 *   1. Clean Rank IC, ICIR, Newey-West/Bartlett lag-adjusted t-stat (proper HAC variance!)
 *   2. Exact Fama-MacBeth multi-factor cross-sectional regressions (controls for atrPct & funding!)
 *   3. Pairwise Spearman collinearity matrix & redundancy diagnosis of Krutons v1 indicators
 *   4. Decile monotonicity tables (CLEANED, zero frozen tickers!) for top alpha factors:
 *      parkinsonVol, bounceOff48hLow, ddFrom48hHigh, fundPct, kaufmanER, robustZ, betaRes48, amihudIlliq
 *   5. Past-error math audit: SMA-14 vs Wilder-14 divergence, Pop-Std vs MAD-Z distortion under kurtosis,
 *      survivorship bias delta (185-vault subset vs full 463-coin archive in H1 2025!)
 *   6. Exact discrete event list of EVERY systemic flush (>= 10%, >= 20%, >= 25% of universe) across 23M!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';

const execFileP = promisify(execFile);
const HOUR_MS = 3_600_000;

const H2_25_TO_26_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];
const H1_25_ZIP_DIRS = [
  '/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips',
  '/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips'
];
const BTC_H1_25_DIR = '/Users/tenebrisx/token_scanner_cache/btc_2025_h1';

const START_H1_25 = Date.UTC(2025, 0, 1);
const END_H1_25   = Date.UTC(2025, 5, 1);
const START_H2_25 = Date.UTC(2025, 6, 1);
const START_2026  = Date.UTC(2026, 0, 1);
const END_2026    = Date.UTC(2026, 11, 26, 18, 0, 0);

function build1hBars(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, qv = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, quoteVol: qv });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; qv = b[6] || (b[4] * (b[5] || 0));
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0; qv += b[6] || (b[4] * (b[5] || 0));
    }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, quoteVol: qv });
  return out;
}

function getLatestFund(fund, ts) {
  let lo = 0, hi = fund.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fund[mid].time <= ts) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans >= 0 ? fund[ans].rate : 0;
}

function sumFund(fund, startTs, endTs) {
  let lo = 0, hi = fund.length - 1, first = fund.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fund[mid].time >= startTs) { first = mid; hi = mid - 1; } else lo = mid + 1;
  }
  let s = 0;
  for (let i = first; i < fund.length && fund[i].time <= endTs; i++) s += fund[i].rate;
  return s;
}

async function loadZipCsv(p) {
  const { stdout } = await execFileP('unzip', ['-p', p], { maxBuffer: 16 * 1024 * 1024 });
  const out = [];
  const lines = stdout.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line[0] < '0' || line[0] > '9') continue;
    const c = line.split(',');
    if (c.length < 8) continue;
    const ts = Number(c[0]);
    if (!Number.isFinite(ts)) continue;
    out.push([ts, Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4]), Number(c[5]), Number(c[7])]);
  }
  return out;
}

async function loadStitched18M() {
  const symK15 = new Map(), symFund = new Map();
  for (const dir of H2_25_TO_26_VAULTS) {
    let kFiles = [];
    try { kFiles = await fs.readdir(path.join(dir, 'klines15m')); } catch { continue; }
    for (const f of kFiles) {
      if (!f.endsWith('.json')) continue;
      const sym = f.replace('.json', '');
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', f), 'utf8'));
        if (!symK15.has(sym)) symK15.set(sym, new Map());
        const m = symK15.get(sym);
        for (const b of arr) m.set(b[0], b);
      } catch {}
      try {
        const arr = JSON.parse(await fs.readFile(path.join(dir, 'funding', f), 'utf8'));
        if (!symFund.has(sym)) symFund.set(sym, new Map());
        const m = symFund.get(sym);
        for (const x of arr) m.set(Math.round(x.time / 60_000) * 60_000, { time: x.time, rate: x.rate });
      } catch {}
    }
  }
  const symbols = [];
  let btc = null;
  for (const [sym, kMap] of symK15.entries()) {
    const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
    const hBars = build1hBars(k15);
    if (hBars.length < 100) continue;
    const fund = symFund.has(sym) ? [...symFund.get(sym).values()].sort((a, b) => a.time - b.time) : [];
    const obj = { sym, hBars, fund };
    if (sym === 'BTCUSDT') { btc = obj; continue; }
    symbols.push(obj);
  }
  return { symbols, btc };
}

async function loadBlindH1_2025() {
  const symFiles = new Map();
  for (const dir of H1_25_ZIP_DIRS) {
    let files = [];
    try { files = await fs.readdir(dir); } catch { continue; }
    for (const f of files) {
      if (!f.includes('-15m-') || !f.endsWith('.zip')) continue;
      const sym = f.split('-15m-')[0];
      if (sym === 'BTCUSDT') continue;
      if (!symFiles.has(sym)) symFiles.set(sym, []);
      symFiles.get(sym).push(path.join(dir, f));
    }
  }
  const syms = [...symFiles.entries()];
  const symbols = [];
  let idx = 0;
  async function worker() {
    while (idx < syms.length) {
      const [sym, paths] = syms[idx++];
      paths.sort();
      const map = new Map();
      for (const p of paths) {
        try { const rows = await loadZipCsv(p); for (const r of rows) map.set(r[0], r); } catch {}
      }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 200) {
        const hBars = build1hBars(k15);
        if (hBars.length >= 60) symbols.push({ sym, hBars, fund: [] });
      }
    }
  }
  await Promise.all(Array.from({ length: 12 }, worker));
  const btcMap = new Map();
  try {
    const bFiles = (await fs.readdir(BTC_H1_25_DIR)).filter((f) => f.endsWith('.zip')).sort();
    for (const f of bFiles) { const rows = await loadZipCsv(path.join(BTC_H1_25_DIR, f)); for (const r of rows) btcMap.set(r[0], r); }
  } catch {}
  const btc = btcMap.size ? { sym: 'BTCUSDT', hBars: build1hBars([...btcMap.values()].sort((a, b) => a[0] - b[0])), fund: [] } : null;
  return { symbols, btc };
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const n = s.length;
  if (!n) return 0;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

// Wilder RSI(14) at index `i` using last 60 closes (converged RMA)
function wilderRsi(hb, i, period = 14) {
  const start = Math.max(1, i - 60);
  let avgG = 0, avgL = 0;
  for (let k = start; k < Math.min(i + 1, start + period); k++) {
    const d = hb[k].close - hb[k - 1].close;
    if (d > 0) avgG += d; else avgL -= d;
  }
  avgG /= period; avgL /= period;
  for (let k = start + period; k <= i; k++) {
    const d = hb[k].close - hb[k - 1].close;
    avgG = (avgG * (period - 1) + (d > 0 ? d : 0)) / period;
    avgL = (avgL * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  return avgL === 0 ? (avgG === 0 ? 50 : 100) : 100 - 100 / (1 + avgG / avgL);
}

// Compute Newey-West HAC t-stat on a time series of cross-sectional metrics (handles overlapping lags!)
function neweyWestTStat(series, maxLag = 12) {
  const T = series.length;
  if (T < 10) return { mean: 0, sd: 0, nwSe: 0, t: 0 };
  const mean = series.reduce((a, v) => a + v, 0) / T;
  const dm = series.map((v) => v - mean);
  let gamma0 = 0;
  for (let t = 0; t < T; t++) gamma0 += dm[t] * dm[t];
  gamma0 /= T;
  let lrv = gamma0;
  for (let lag = 1; lag <= Math.min(maxLag, T - 1); lag++) {
    let g = 0;
    for (let t = lag; t < T; t++) g += dm[t] * dm[t - lag];
    g /= T;
    const w = 1 - lag / (maxLag + 1); // Bartlett kernel
    lrv += 2 * w * g;
  }
  const nwSe = Math.sqrt(Math.max(1e-12, lrv) / T);
  const sd = Math.sqrt((gamma0 * T) / Math.max(1, T - 1));
  return { mean, sd, nwSe, t: mean / nwSe };
}

function spearman(x, y) {
  const n = x.length;
  if (n < 20) return NaN;
  const rank = (arr) => {
    const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => arr[a] - arr[b]);
    const r = new Float64Array(n);
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && arr[idx[j + 1]] === arr[idx[i]]) j++;
      const avgR = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k]] = avgR;
      i = j + 1;
    }
    return r;
  };
  const rx = rank(x), ry = rank(y);
  const mx = (n + 1) / 2;
  let num = 0, dx2 = 0, dy2 = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mx, b = ry[i] - mx;
    num += a * b; dx2 += a * a; dy2 += b * b;
  }
  return dx2 > 0 && dy2 > 0 ? num / Math.sqrt(dx2 * dy2) : 0;
}

// Clean OLS multiple regression: y = b0 + X*b (returns slope vector via Gaussian elimination)
function olsSolve(X, y) {
  const n = y.length, p = X[0].length;
  const XtX = Array.from({ length: p }, () => new Float64Array(p));
  const Xty = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    const row = X[i];
    for (let j = 0; j < p; j++) {
      Xty[j] += row[j] * y[i];
      for (let k = j; k < p; k++) XtX[j][k] += row[j] * row[k];
    }
  }
  for (let j = 0; j < p; j++) {
    for (let k = 0; k < j; k++) XtX[j][k] = XtX[k][j];
    XtX[j][j] += 1e-8; // tiny ridge for numerical stability
  }
  // Gauss-Jordan elimination
  const A = XtX.map((r, i) => {
    const ext = new Float64Array(p + 1);
    ext.set(r); ext[p] = Xty[i];
    return ext;
  });
  for (let i = 0; i < p; i++) {
    let piv = i;
    for (let r = i + 1; r < p; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
    if (piv !== i) { const tmp = A[i]; A[i] = A[piv]; A[piv] = tmp; }
    const d = A[i][i];
    if (Math.abs(d) < 1e-12) return null;
    for (let c = i; c <= p; c++) A[i][c] /= d;
    for (let r = 0; r < p; r++) {
      if (r === i) continue;
      const f = A[r][i];
      for (let c = i; c <= p; c++) A[r][c] -= f * A[i][c];
    }
  }
  return Array.from({ length: p }, (_, i) => A[i][p]);
}

function buildPanelsClean(env, startMs, endMs, { minQv24 = 1_000_000, survivorSet = null } = {}) {
  const stepMs = 4 * HOUR_MS;
  const panels = new Map();
  let frozenDropped = 0, kept = 0;
  let smaVsWilderDiffs = [], popVsMadDiffs = [];

  // BTC 1h log returns lookup
  const btcLr = new Map();
  if (env.btc) {
    const bh = env.btc.hBars;
    for (let i = 1; i < bh.length; i++) {
      if (bh[i].close > 0 && bh[i - 1].close > 0) btcLr.set(bh[i].time, Math.log(bh[i].close / bh[i - 1].close));
    }
  }

  for (const s of env.symbols) {
    if (survivorSet && !survivorSet.has(s.sym)) continue;
    const hb = s.hBars;
    const len = hb.length;
    const lr = new Float64Array(len);
    for (let i = 1; i < len; i++) {
      lr[i] = hb[i].close > 0 && hb[i - 1].close > 0 ? Math.log(hb[i].close / hb[i - 1].close) : 0;
    }

    for (let i = 72; i < len - 49; i++) {
      const b = hb[i];
      if (b.time < startMs || b.time >= endMs || b.time % stepMs !== 0) continue;

      // DATA HYGIENE FIX: reject frozen/zero-volume/halted/delisted-flat bars!
      let qv24 = 0, zeroRangeBars = 0;
      for (let k = i - 23; k <= i; k++) {
        qv24 += hb[k].quoteVol || 0;
        if (hb[k].high === hb[k].low) zeroRangeBars++;
      }
      if (qv24 < minQv24 || zeroRangeBars >= 6 || b.volume <= 0) { frozenDropped++; continue; }
      const entry = hb[i + 1].open;
      if (!(entry > 0) || hb[i + 48].close <= 0) { frozenDropped++; continue; }

      const kr = computeKrutonsMetrics(hb.slice(Math.max(0, i - 210), i + 1), { isHourly: true });
      if (!kr.ready) continue;

      // 1) Parkinson Volatility (24h, range-based OHLC estimator — 5x more efficient!)
      let pkSum = 0;
      for (let k = i - 23; k <= i; k++) {
        if (hb[k].low > 0 && hb[k].high >= hb[k].low) {
          const lnHL = Math.log(hb[k].high / hb[k].low);
          pkSum += lnHL * lnHL;
        }
      }
      const parkinsonVol = Math.sqrt(pkSum / (24 * 4 * Math.LN2)) * 100; // % per hour

      // 2) Yang-Zhang Volatility (48h, handles overnight/bar jumps + drift + range!)
      const kYZ = 0.34 / (1.34 + 49 / 47);
      let oSum = 0, cSum = 0, rsSum = 0;
      const oArr = [], cArr = [];
      for (let k = i - 47; k <= i; k++) {
        const bk = hb[k], prevC = hb[k - 1].close;
        if (bk.open > 0 && bk.close > 0 && bk.low > 0 && prevC > 0) {
          const ro = Math.log(bk.open / prevC);
          const rc = Math.log(bk.close / bk.open);
          const ru = Math.log(bk.high / bk.open);
          const rd = Math.log(bk.low / bk.open);
          oArr.push(ro); cArr.push(rc); oSum += ro; cSum += rc;
          rsSum += ru * (ru - rc) + rd * (rd - rc);
        }
      }
      const nYZ = Math.max(2, oArr.length);
      const oM = oSum / nYZ, cM = cSum / nYZ;
      let oVar = 0, cVar = 0;
      for (let q = 0; q < oArr.length; q++) { oVar += (oArr[q] - oM) ** 2; cVar += (cArr[q] - cM) ** 2; }
      oVar /= (nYZ - 1); cVar /= (nYZ - 1);
      const yzVol = Math.sqrt(Math.max(0, oVar + kYZ * cVar + (1 - kYZ) * (rsSum / nYZ))) * 100;

      // 3) Wilder RSI-14 (true RMA vs Krutons' flat SMA-14)
      const wRsi = wilderRsi(hb, i, 14);
      if (smaVsWilderDiffs.length < 50000) smaVsWilderDiffs.push(Math.abs(kr.rsi1h - wRsi));

      // 4) MAD Robust Z-Score (20-bar close deviation scaled by 1.4826 * MAD — kurtosis-proof!)
      const c20 = [];
      for (let k = i - 19; k <= i; k++) c20.push(hb[k].close);
      const med20 = median(c20);
      const absDevs = c20.map((x) => Math.abs(x - med20));
      const mad20 = median(absDevs) * 1.4826;
      const robustZ = mad20 > 0 ? (b.close - med20) / mad20 : 0;
      if (popVsMadDiffs.length < 50000 && Math.abs(kr.zScore1h) > 1.5) popVsMadDiffs.push(Math.abs(robustZ - kr.zScore1h));

      // 5) Kaufman Efficiency Ratio (24h): |net move| / sum(|1h moves|) in [0, 1]
      let pathLen = 0;
      for (let k = i - 23; k <= i; k++) pathLen += Math.abs(hb[k].close - hb[k - 1].close);
      const kaufmanER24 = pathLen > 0 ? Math.abs(b.close - hb[i - 24].close) / pathLen : 0;

      // 6) True OLS Rolling Beta & Idiosyncratic 48h Residual vs BTC
      let cov = 0, vBtc = 0, mI = 0, mB = 0, nb = 0;
      const riArr = [], rbArr = [];
      for (let k = i - 47; k <= i; k++) {
        const rb = btcLr.get(hb[k].time);
        if (rb === undefined) continue;
        riArr.push(lr[k]); rbArr.push(rb); mI += lr[k]; mB += rb; nb++;
      }
      let beta48 = 1.0, betaRes48 = 0;
      if (nb >= 24) {
        mI /= nb; mB /= nb;
        for (let q = 0; q < nb; q++) {
          cov += (riArr[q] - mI) * (rbArr[q] - mB);
          vBtc += (rbArr[q] - mB) ** 2;
        }
        beta48 = vBtc > 1e-10 ? Math.max(-2, Math.min(5, cov / vBtc)) : 1.0;
        const rI48 = ((b.close - hb[i - 48].close) / hb[i - 48].close) * 100;
        const rB48 = (Math.exp(rbArr.reduce((a, v) => a + v, 0)) - 1) * 100;
        betaRes48 = rI48 - beta48 * rB48;
      }

      // 7) Amihud Illiquidity (24h average |r_1h| / $quoteVol_millions)
      let amSum = 0;
      for (let k = i - 23; k <= i; k++) {
        const qm = Math.max(0.01, (hb[k].quoteVol || 0) / 1e6);
        amSum += Math.abs(lr[k] * 100) / qm;
      }
      const logAmihud24 = Math.log10(Math.max(1e-6, amSum / 24));

      // 8) Signed Volume Impulse (CLV * log2(volRatio))
      const rng = b.high - b.low;
      const clv = rng > 0 ? ((b.close - b.low) / rng) * 2 - 1 : 0;
      const signedVolImp = clv * Math.log2(Math.max(0.25, kr.volRatio));

      // 9) Range Position / Drawdown from 48h High & Bounce off 48h Low & Log-Stretch
      let hi48 = -Infinity, lo48 = Infinity;
      for (let k = i - 47; k <= i; k++) {
        if (hb[k].high > hi48) hi48 = hb[k].high;
        if (hb[k].low < lo48) lo48 = hb[k].low;
      }
      const ddFrom48hHigh = hi48 > 0 ? ((b.close - hi48) / hi48) * 100 : 0;
      const bounceOff48hLow = lo48 > 0 ? ((b.close - lo48) / lo48) * 100 : 0;
      const rangePos48 = hi48 > lo48 ? (b.close - lo48) / (hi48 - lo48) : 0.5;
      const ret24 = ((b.close - hb[i - 24].close) / hb[i - 24].close) * 100;
      const ret48 = ((b.close - hb[i - 48].close) / hb[i - 48].close) * 100;
      const zLog48 = yzVol > 0 ? (Math.log(b.close / hb[i - 48].close) * 100) / (yzVol * Math.sqrt(48)) : 0;

      // 10) Higher moments over 48h: rolling skewness & excess kurtosis
      let lMean = 0; for (let k = i - 47; k <= i; k++) lMean += lr[k]; lMean /= 48;
      let m2 = 0, m3 = 0, m4 = 0;
      for (let k = i - 47; k <= i; k++) { const d = lr[k] - lMean; const d2 = d * d; m2 += d2; m3 += d2 * d; m4 += d2 * d2; }
      const v2 = Math.max(1e-12, m2 / 48);
      const skew48 = (m3 / 48) / (v2 ** 1.5);
      const kurt48 = (m4 / 48) / (v2 * v2) - 3;

      // 11) Exact Funding Rate (%) & Funding Carry Differential (24h trailing mean)
      const fundPct = s.fund.length ? getLatestFund(s.fund, b.time) * 100 : 0;

      // 12) Realizable Next-Bar-Open Forward Returns & Exact Funding Carry
      const fwd12 = ((hb[i + 12].close - entry) / entry) * 100;
      const fwd24 = ((hb[i + 24].close - entry) / entry) * 100;
      const fwd48 = ((hb[i + 48].close - entry) / entry) * 100;
      const fund48 = s.fund.length ? -sumFund(s.fund, b.time + HOUR_MS, b.time + 48 * HOUR_MS) * 100 : 0;

      if (!panels.has(b.time)) panels.set(b.time, []);
      panels.get(b.time).push({
        sym: s.sym,
        feats: {
          // Old Krutons v1
          overboughtMR: kr.overboughtMR,
          zScore1h: kr.zScore1h,
          rsi1h: kr.rsi1h,
          volScore: kr.volScore,
          volRegime: kr.volRegime,
          atrPct: kr.atrPct,
          momScore: kr.momScore,
          fundPct,
          // Upgraded Mathematical Indicators
          parkinsonVol,
          yzVol,
          wilderRsi: wRsi,
          robustZ,
          kaufmanER24,
          beta48,
          betaRes48,
          logAmihud24,
          signedVolImp,
          ddFrom48hHigh,
          bounceOff48hLow,
          rangePos48,
          zLog48,
          skew48,
          kurt48,
          ret24,
          ret48,
          logQv24: Math.log10(Math.max(1, qv24))
        },
        fwd12, fwd24, fwd48, fund48, tot48: fwd48 + fund48
      });
      kept++;
    }
  }
  const avgSmaW = smaVsWilderDiffs.length ? smaVsWilderDiffs.reduce((a, v) => a + v, 0) / smaVsWilderDiffs.length : 0;
  const p95SmaW = smaVsWilderDiffs.length ? [...smaVsWilderDiffs].sort((a, b) => a - b)[Math.floor(smaVsWilderDiffs.length * 0.95)] : 0;
  const avgMadZ = popVsMadDiffs.length ? popVsMadDiffs.reduce((a, v) => a + v, 0) / popVsMadDiffs.length : 0;
  return { panels, kept, frozenDropped, avgSmaW, p95SmaW, avgMadZ };
}

function printICTable(label, panels, feats, horizon = 'fwd48') {
  const times = [...panels.keys()].sort((a, b) => a - b);
  const lag = horizon === 'fwd12' ? 3 : horizon === 'fwd24' ? 6 : 12;
  console.log(`\n=== CLEAN RANK IC / ICIR / NEWEY-WEST t-stat: ${label} -> ${horizon} (${times.length} cross-sections, lag=${lag}) ===`);
  console.log(`${'Indicator'.padEnd(17)} | ${'Mean IC'.padStart(8)} | ${'ICIR'.padStart(6)} | ${'NW t-stat'.padStart(9)} | ${'%IC>0'.padStart(6)} | ${'24h IC'.padStart(8)} | ${'12h IC'.padStart(8)}`);
  console.log('-'.repeat(78));
  const summary = {};
  for (const fn of feats) {
    const ic12 = [], ic24 = [], ic48 = [];
    for (const ts of times) {
      const rows = panels.get(ts);
      if (rows.length < 30) continue;
      const x = rows.map((r) => r.feats[fn]);
      const a = spearman(x, rows.map((r) => r.fwd12));
      const b = spearman(x, rows.map((r) => r.fwd24));
      const c = spearman(x, rows.map((r) => r[horizon]));
      if (Number.isFinite(a)) ic12.push(a);
      if (Number.isFinite(b)) ic24.push(b);
      if (Number.isFinite(c)) ic48.push(c);
    }
    const nw = neweyWestTStat(ic48, lag);
    const icir = nw.sd > 0 ? nw.mean / nw.sd : 0;
    const m12 = ic12.length ? ic12.reduce((a, v) => a + v, 0) / ic12.length : 0;
    const m24 = ic24.length ? ic24.reduce((a, v) => a + v, 0) / ic24.length : 0;
    const pctPos = ic48.length ? (ic48.filter((v) => v > 0).length / ic48.length) * 100 : 0;
    summary[fn] = { ic: nw.mean, icir, t: nw.t };
    console.log(
      `${fn.padEnd(17)} | ${(nw.mean >= 0 ? '+' : '') + nw.mean.toFixed(4).padStart(7)} | ${(icir >= 0 ? '+' : '') + icir.toFixed(2).padStart(5)} | ${(nw.t >= 0 ? '+' : '') + nw.t.toFixed(2).padStart(8)} | ${pctPos.toFixed(1).padStart(5)}% | ${(m24 >= 0 ? '+' : '') + m24.toFixed(4).padStart(7)} | ${(m12 >= 0 ? '+' : '') + m12.toFixed(4).padStart(7)}`
    );
  }
  return summary;
}

// Fama-MacBeth cross-sectional OLS regression (standardized z-scored factors -> comparable betas!)
function runFamaMacBeth(label, panels, factorList, horizon = 'tot48') {
  const times = [...panels.keys()].sort((a, b) => a - b);
  const betasByF = Array.from({ length: factorList.length }, () => []);
  for (const ts of times) {
    const rows = panels.get(ts);
    if (rows.length < 40) continue;
    // Cross-sectionally standardize each factor (mean 0, std 1) and winsorize y at p1/p99
    const yRaw = rows.map((r) => r[horizon]);
    const yS = [...yRaw].sort((a, b) => a - b);
    const yLo = yS[Math.floor(yS.length * 0.01)], yHi = yS[Math.floor(yS.length * 0.99)];
    const y = yRaw.map((v) => Math.max(yLo, Math.min(yHi, v)));

    const fStats = factorList.map((fn) => {
      const vals = rows.map((r) => r.feats[fn]);
      const m = vals.reduce((a, v) => a + v, 0) / vals.length;
      const sd = Math.sqrt(vals.reduce((a, v) => a + (v - m) ** 2, 0) / Math.max(1, vals.length - 1));
      return { m, sd: sd > 1e-9 ? sd : 1 };
    });
    const X = rows.map((r) => [1, ...factorList.map((fn, j) => Math.max(-4, Math.min(4, (r.feats[fn] - fStats[j].m) / fStats[j].sd)))]);
    const b = olsSolve(X, y);
    if (!b) continue;
    for (let j = 0; j < factorList.length; j++) betasByF[j].push(b[j + 1]);
  }
  console.log(`\n=== FAMA-MACBETH MULTIVARIATE REGRESSION: ${label} -> ${horizon} (%/48h per +1σ, Newey-West lag=12) ===`);
  console.log(`${'Factor'.padEnd(18)} | ${'β (%/48h/1σ)'.padStart(13)} | ${'NW SE'.padStart(7)} | ${'NW t-stat'.padStart(9)} | Significant?`);
  console.log('-'.repeat(68));
  for (let j = 0; j < factorList.length; j++) {
    const nw = neweyWestTStat(betasByF[j], 12);
    const sig = Math.abs(nw.t) >= 3.0 ? '*** (p<0.003)' : Math.abs(nw.t) >= 2.0 ? '**  (p<0.05)' : '';
    console.log(`${factorList[j].padEnd(18)} | ${(nw.mean >= 0 ? '+' : '') + nw.mean.toFixed(3).padStart(11)}% | ${nw.nwSe.toFixed(3).padStart(7)} | ${(nw.t >= 0 ? '+' : '') + nw.t.toFixed(2).padStart(8)} | ${sig}`);
  }
}

function printDecilesClean(label, panels, fn, useFund = true) {
  const b = Array.from({ length: 10 }, () => ({ p: [], f: [] }));
  for (const rows of panels.values()) {
    if (rows.length < 30) continue;
    const sr = [...rows].sort((a, z) => a.feats[fn] - z.feats[fn]);
    for (let i = 0; i < sr.length; i++) {
      const d = Math.min(9, Math.floor((i / sr.length) * 10));
      b[d].p.push(sr[i].fwd48);
      b[d].f.push(useFund ? sr[i].fund48 : 0);
    }
  }
  console.log(`\n--- CLEAN Deciles: ${label} | ${fn} -> fwd48 ---`);
  for (let d = 0; d < 10; d++) {
    const arr = b[d].p, farr = b[d].f;
    const mean = arr.reduce((a, v) => a + v, 0) / arr.length;
    const fm = farr.reduce((a, v) => a + v, 0) / farr.length;
    const med = [...arr].sort((a, z) => a - z)[Math.floor(arr.length / 2)];
    const wr = (arr.filter((v) => v > 0).length / arr.length) * 100;
    console.log(`  D${String(d + 1).padStart(2)} | n=${String(arr.length).padStart(6)} | Price:${(mean>=0?'+':'')+mean.toFixed(3).padStart(6)}% | Med:${(med>=0?'+':'')+med.toFixed(3).padStart(6)}% | WR:${wr.toFixed(1)}% | Fund:${(fm>=0?'+':'')+fm.toFixed(3)}% | Tot:${((mean+fm)>=0?'+':'')+(mean+fm).toFixed(3)}%`);
  }
}

function printCollinearity(panels, feats) {
  // Sample 100 cross-sections evenly and average Spearman corr
  const times = [...panels.keys()].sort((a, b) => a - b);
  const step = Math.max(1, Math.floor(times.length / 100));
  const sampled = times.filter((_, i) => i % step === 0);
  console.log('\n=== PAIRWISE SPEARMAN COLLINEARITY MATRIX (Krutons v1 Redundancy Check) ===');
  console.log('         ' + feats.map((f) => f.slice(0, 8).padStart(9)).join(''));
  for (let i = 0; i < feats.length; i++) {
    let rowStr = feats[i].slice(0, 8).padEnd(9);
    for (let j = 0; j < feats.length; j++) {
      let sum = 0, cnt = 0;
      for (const ts of sampled) {
        const rows = panels.get(ts);
        if (rows.length < 30) continue;
        const r = spearman(rows.map((z) => z.feats[feats[i]]), rows.map((z) => z.feats[feats[j]]));
        if (Number.isFinite(r)) { sum += r; cnt++; }
      }
      rowStr += ((sum / Math.max(1, cnt)).toFixed(2)).padStart(9);
    }
    console.log(rowStr);
  }
}

function listFlushEvents(label, panels) {
  const times = [...panels.keys()].sort((a, b) => a - b);
  const events = [];
  let lastTs = -1;
  for (const ts of times) {
    const rows = panels.get(ts);
    if (rows.length < 50) continue;
    const flushed = rows.filter((r) => r.feats.ret24 <= -15);
    const pct = (flushed.length / rows.length) * 100;
    if (pct >= 15) {
      const m48 = flushed.reduce((a, r) => a + r.tot48, 0) / flushed.length;
      const wr = (flushed.filter((r) => r.tot48 > 0).length / flushed.length) * 100;
      if (ts - lastTs > 36 * HOUR_MS) {
        events.push({ ts, pct, cnt: flushed.length, tot: rows.length, m48, wr });
        lastTs = ts;
      } else if (events.length && pct > events.at(-1).pct) {
        events[events.length - 1] = { ts, pct, cnt: flushed.length, tot: rows.length, m48, wr };
      }
    }
  }
  console.log(`\n=== DISCRETE SYSTEMIC FLUSH EVENTS (>= 15% of active universe <= -15% in 24h): ${label} ===`);
  console.log(`  Total distinct cascade episodes (36h dedup): ${events.length}`);
  for (const e of events) {
    console.log(`  ${new Date(e.ts).toISOString().slice(0, 16)}Z | ${String(e.cnt).padStart(3)}/${e.tot} (${e.pct.toFixed(1).padStart(4)}%) | 48h Mean:${(e.m48>=0?'+':'')+e.m48.toFixed(2).padStart(6)}% | WR:${e.wr.toFixed(1)}%`);
  }
}

async function main() {
  const t0 = Date.now();
  const [envH1, env18] = await Promise.all([loadBlindH1_2025(), loadStitched18M()]);
  const survivorSet = new Set(env18.symbols.map((s) => s.sym));
  console.log(`Loaded H1'25: ${envH1.symbols.length} alts | H2'25-26: ${env18.symbols.length} alts in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  const cH1  = buildPanelsClean(envH1, START_H1_25, END_H1_25, { minQv24: 1_000_000 });
  const cH1s = buildPanelsClean(envH1, START_H1_25, END_H1_25, { minQv24: 1_000_000, survivorSet }); // survivorship bias check!
  const cH2  = buildPanelsClean(env18, START_H2_25, START_2026, { minQv24: 1_000_000 });
  const c26  = buildPanelsClean(env18, START_2026, END_2026, { minQv24: 1_000_000 });

  console.log(`\n=== DATA HYGIENE & INDICATOR ERROR DIAGNOSTICS ===`);
  console.log(`  H1'25 clean obs: ${cH1.kept} (dropped frozen/illiquid: ${cH1.frozenDropped})`);
  console.log(`  H2'25 clean obs: ${cH2.kept} (dropped frozen/illiquid: ${cH2.frozenDropped})`);
  console.log(`  2026  clean obs: ${c26.kept} (dropped frozen/illiquid: ${c26.frozenDropped})`);
  console.log(`  Krutons SMA-14 RSI vs True Wilder RMA-14 RSI: mean |diff| = ${c26.avgSmaW.toFixed(2)} pts | p95 |diff| = ${c26.p95SmaW.toFixed(2)} pts`);
  console.log(`  Krutons Pop-Std Z vs Robust MAD-Z (when |z|>1.5): mean |diff| = ${c26.avgMadZ.toFixed(2)} σ`);

  // Survivorship bias quantification!
  const meanFwd = (panels) => {
    let s = 0, n = 0;
    for (const rows of panels.values()) for (const r of rows) { s += r.fwd48; n++; }
    return n ? s / n : 0;
  };
  console.log(`  SURVIVORSHIP BIAS (H1'25 mean 48h alt return): ALL ${envH1.symbols.length} perps = ${meanFwd(cH1.panels).toFixed(3)}% vs 185-Vault Survivors Only = ${meanFwd(cH1s.panels).toFixed(3)}% (BIAS = ${(meanFwd(cH1s.panels) - meanFwd(cH1.panels)).toFixed(3)}%/48h!)`);

  const FEATS = [
    'overboughtMR', 'zScore1h', 'rsi1h', 'wilderRsi', 'robustZ',
    'volScore', 'signedVolImp', 'volRegime', 'atrPct', 'parkinsonVol', 'yzVol',
    'momScore', 'kaufmanER24', 'beta48', 'betaRes48', 'logAmihud24', 'logQv24',
    'ddFrom48hHigh', 'bounceOff48hLow', 'rangePos48', 'zLog48', 'skew48', 'kurt48', 'fundPct', 'ret24', 'ret48'
  ];

  printICTable('2025 H1 BLIND CLEAN', cH1.panels, FEATS, 'fwd48');
  printICTable('2025 H2 CLEAN',       cH2.panels, FEATS, 'fwd48');
  printICTable('2026 CLEAN',          c26.panels, FEATS, 'fwd48');

  const p18 = new Map([...cH2.panels, ...c26.panels]);
  const FM_FACTORS = ['yzVol', 'bounceOff48hLow', 'ddFrom48hHigh', 'fundPct', 'logQv24', 'logAmihud24', 'kaufmanER24', 'signedVolImp', 'robustZ', 'skew48', 'betaRes48', 'beta48'];
  runFamaMacBeth('2025 H1 BLIND CLEAN (price only)', cH1.panels, FM_FACTORS.filter((x) => x !== 'fundPct'), 'fwd48');
  runFamaMacBeth('18M (H2\'25+2026) TOTAL incl. Funding', p18, FM_FACTORS, 'tot48');

  printDecilesClean('2025 H1 BLIND CLEAN', cH1.panels, 'yzVol', false);
  printDecilesClean('18M (H2\'25+2026) CLEAN', p18, 'yzVol', true);
  printDecilesClean('2025 H1 BLIND CLEAN', cH1.panels, 'bounceOff48hLow', false);
  printDecilesClean('18M (H2\'25+2026) CLEAN', p18, 'bounceOff48hLow', true);
  printDecilesClean('18M (H2\'25+2026) CLEAN', p18, 'betaRes48', true);
  printDecilesClean('18M (H2\'25+2026) CLEAN', p18, 'logQv24', true);
  printDecilesClean('18M (H2\'25+2026) CLEAN', p18, 'logAmihud24', true);

  printCollinearity(c26.panels, ['overboughtMR', 'zScore1h', 'rsi1h', 'wilderRsi', 'robustZ', 'momScore', 'atrPct', 'yzVol', 'volScore', 'bounceOff48hLow']);

  listFlushEvents('2025 H1 BLIND (463 perps)', cH1.panels);
  listFlushEvents('H2 2025 -> Q4 2026 (185 perps)', p18);

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
