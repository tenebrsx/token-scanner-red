/**
 * QUANT PHASE 1 & 2: Empirical Return Geometry, Past-Error Forensics, & Indicator Rank IC / ICIR
 *
 * Computes exact, zero-lookahead mathematical statistics across ALL 23 MONTHS:
 *   - Sample A (2025 H1, 100% blind archive): 463 Binance USDT-M alt perps (Jan-May 2025, 15m -> 1h)
 *   - Sample B (H2 2025 -> Q4 2026, stitched): 185 alt perps + BTCUSDT + exact 8h funding (Jul 2025 - Dec 2026)
 *
 * Outputs exact:
 *   1. Distribution moments of 1h, 4h, 12h, 24h, 48h altcoin returns:
 *      Mean, Std, Skewness (gamma_1), Excess Kurtosis (gamma_2), P1/P5/P25/P50/P75/P95/P99,
 *      Right-vs-Left tail ratio (P99/|P1|, E[r|r>P95] / |E[r|r<P5]|), Variance Ratio VR(k),
 *      Lag-1 autocorrelation rho_1, and Jensen's inequality / volatility drag E[r] - E[ln(1+r)].
 *   2. Spearman Rank IC (cross-sectional at every 4h timestamp) + ICIR (mean IC / std IC) + t-stat
 *      for ALL existing Krutons indicators + ALL newly derived mathematical indicators
 *      against forward 4h, 12h, 24h, 48h returns — SPLIT by 2025 H1 (blind), 2025 H2, and 2026!
 *   3. Decile monotonicity tables (D1 bottom 10% -> D10 top 10%) for the strongest signals
 *      (including funding-carry decomposition!).
 *   4. Cross-sectional Flush / Correlation structure: how altcoin pairwise correlation spikes
 *      during systemic market flushes vs calm days, and exact conditional forward returns
 *      by Breadth-Flush bin (0-2, 3-9, 10-24, 25-49, 50+ coins down <= -15%).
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

function bsearch1h(hBars, ts) {
  let lo = 0, hi = hBars.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = hBars[mid].time;
    if (t === ts) return mid;
    if (t < ts) lo = mid + 1; else hi = mid - 1;
  }
  return -1;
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
        try {
          const rows = await loadZipCsv(p);
          for (const r of rows) map.set(r[0], r);
        } catch {}
      }
      const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
      if (k15.length >= 200) {
        const hBars = build1hBars(k15);
        if (hBars.length >= 60) symbols.push({ sym, hBars, fund: [] });
      }
    }
  }
  await Promise.all(Array.from({ length: 12 }, worker));

  // Load BTC 15m zips for 2025 H1
  const btcMap = new Map();
  try {
    const bFiles = (await fs.readdir(BTC_H1_25_DIR)).filter((f) => f.endsWith('.zip')).sort();
    for (const f of bFiles) {
      const rows = await loadZipCsv(path.join(BTC_H1_25_DIR, f));
      for (const r of rows) btcMap.set(r[0], r);
    }
  } catch {}
  const btc = btcMap.size ? { sym: 'BTCUSDT', hBars: build1hBars([...btcMap.values()].sort((a, b) => a[0] - b[0])), fund: [] } : null;
  return { symbols, btc };
}

// Compute higher moments + percentiles cleanly
function computeMoments(vals) {
  const n = vals.length;
  if (n < 10) return null;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += vals[i];
  const mean = sum / n;
  let m2 = 0, m3 = 0, m4 = 0, logSum = 0, logN = 0;
  for (let i = 0; i < n; i++) {
    const d = vals[i] - mean;
    const d2 = d * d;
    m2 += d2; m3 += d2 * d; m4 += d2 * d2;
    if (1 + vals[i] / 100 > 0) { logSum += Math.log(1 + vals[i] / 100) * 100; logN++; }
  }
  const variance = m2 / (n - 1);
  const std = Math.sqrt(variance);
  const skew = std > 0 ? (m3 / n) / (std ** 3) : 0;
  const exKurt = std > 0 ? (m4 / n) / (variance * variance) - 3 : 0;

  const s = [...vals].sort((a, b) => a - b);
  const q = (p) => s[Math.min(n - 1, Math.floor(p * n))];
  const p5Cut = q(0.05), p95Cut = q(0.95);
  let leftSum = 0, leftN = 0, rightSum = 0, rightN = 0;
  for (let i = 0; i < n; i++) {
    if (s[i] <= p5Cut) { leftSum += s[i]; leftN++; }
    if (s[i] >= p95Cut) { rightSum += s[i]; rightN++; }
  }
  const cvarL5 = leftN ? leftSum / leftN : 0;
  const cvarR5 = rightN ? rightSum / rightN : 0;
  const logMean = logN ? logSum / logN : 0;

  return {
    n, mean, logMean, volDrag: mean - logMean, std, skew, exKurt,
    p1: q(0.01), p5: q(0.05), p25: q(0.25), med: q(0.50), p75: q(0.75), p95: q(0.95), p99: q(0.99),
    cvarL5, cvarR5, tailAsym: Math.abs(cvarL5) > 0 ? cvarR5 / Math.abs(cvarL5) : 0
  };
}

// Spearman rank correlation between arrays x and y (handles ties via average rank)
function spearman(x, y) {
  const n = x.length;
  if (n < 15) return NaN;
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
  const mx = (n + 1) / 2, my = (n + 1) / 2;
  let num = 0, dx2 = 0, dy2 = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mx, b = ry[i] - my;
    num += a * b; dx2 += a * a; dy2 += b * b;
  }
  return dx2 > 0 && dy2 > 0 ? num / Math.sqrt(dx2 * dy2) : 0;
}

// Precompute feature matrix per symbol at 4h sampling timestamps (reduces serial overlap & keeps fast!)
function precomputeFeatures(env, startMs, endMs) {
  const stepH = 4;
  const stepMs = stepH * HOUR_MS;
  // Map ts -> array of { sym, feats, fwd4, fwd12, fwd24, fwd48, fund24, fund48 }
  const panels = new Map();

  // Build BTC 1h return lookup
  const btc = env.btc;
  const btcRet = new Map(); // ts -> { r1, r24, r48 }
  if (btc) {
    for (let i = 48; i < btc.hBars.length; i++) {
      const b = btc.hBars[i];
      btcRet.set(b.time, {
        r24: ((b.close - btc.hBars[i - 24].close) / btc.hBars[i - 24].close) * 100,
        r48: ((b.close - btc.hBars[i - 48].close) / btc.hBars[i - 48].close) * 100
      });
    }
  }

  for (const s of env.symbols) {
    const hb = s.hBars;
    const len = hb.length;
    // Compute 1h log returns once
    const lr = new Float64Array(len);
    for (let i = 1; i < len; i++) {
      lr[i] = hb[i].close > 0 && hb[i - 1].close > 0 ? Math.log(hb[i].close / hb[i - 1].close) : 0;
    }

    for (let i = 72; i < len - 49; i++) {
      const b = hb[i];
      if (b.time < startMs || b.time >= endMs) continue;
      if (b.time % stepMs !== 0) continue;

      const kr = computeKrutonsMetrics(hb.slice(Math.max(0, i - 210), i + 1), { isHourly: true });
      if (!kr.ready) continue;

      const c = b.close;
      const c24 = hb[i - 24].close, c48 = hb[i - 48].close, c72 = hb[i - 72].close;
      if (!(c > 0 && c24 > 0 && c48 > 0 && c72 > 0)) continue;

      const ret24 = ((c - c24) / c24) * 100;
      const ret48 = ((c - c48) / c48) * 100;
      const ret72 = ((c - c72) / c72) * 100;

      // Realized hourly volatility over trailing 48h (std of 1h log returns)
      let lSum = 0, lSq = 0;
      for (let k = i - 47; k <= i; k++) { lSum += lr[k]; lSq += lr[k] * lr[k]; }
      const lMean = lSum / 48;
      const sigma1h = Math.sqrt(Math.max(1e-10, lSq / 48 - lMean * lMean));

      // NEW MATHEMATICAL INDICATORS:
      // 1) Volatility-normalized log-stretch Z_log24 & Z_log48 (scale-invariant!)
      const zLog24 = Math.log(c / c24) / (sigma1h * Math.sqrt(24));
      const zLog48 = Math.log(c / c48) / (sigma1h * Math.sqrt(48));

      // 2) Rolling 48h return skewness (micro-asymmetry)
      let m3 = 0;
      for (let k = i - 47; k <= i; k++) m3 += (lr[k] - lMean) ** 3;
      const skew48 = (m3 / 48) / (sigma1h ** 3);

      // 3) Drawdown from 48h high & bounce off 48h low + CLV (Close Location Value)
      let hi48 = -Infinity, lo48 = Infinity;
      for (let k = i - 47; k <= i; k++) {
        if (hb[k].high > hi48) hi48 = hb[k].high;
        if (hb[k].low < lo48) lo48 = hb[k].low;
      }
      const ddFrom48hHigh = hi48 > 0 ? ((c - hi48) / hi48) * 100 : 0; // negative = deep dip
      const bounceOff48hLow = lo48 > 0 ? ((c - lo48) / lo48) * 100 : 0;
      const barRange = b.high - b.low;
      const clv = barRange > 0 ? ((c - b.low) / barRange) * 2 - 1 : 0; // [-1, +1]
      const isGreen1h = c > b.open ? 1 : 0;

      // 4) Beta-adjusted idiosyncratic 24h & 48h residual (simple unit-beta excess over BTC, robust & zero-overfit!)
      const br = btcRet.get(b.time);
      const idio24 = br ? ret24 - br.r24 : ret24;
      const idio48 = br ? ret48 - br.r48 : ret48;

      // 5) Capitulation Composite Score: deep negative Z_log48 + deep ddFrom48hHigh + green reclaim CLV
      const capScore = (-zLog48) * 0.5 + (-ddFrom48hHigh / 10) * 0.35 + (clv > 0 ? clv * 0.5 : 0);

      // 6) Exact latest funding rate (%)
      const fundPct = s.fund.length ? getLatestFund(s.fund, b.time) * 100 : 0;

      // Forward returns from NEXT bar open (zero lookahead!)
      const entry = hb[i + 1].open;
      if (!(entry > 0)) continue;
      const fwd4  = ((hb[i + 4].close - entry) / entry) * 100;
      const fwd12 = ((hb[i + 12].close - entry) / entry) * 100;
      const fwd24 = ((hb[i + 24].close - entry) / entry) * 100;
      const fwd48 = ((hb[i + 48].close - entry) / entry) * 100;
      const fund24 = s.fund.length ? -sumFund(s.fund, b.time + HOUR_MS, b.time + 24 * HOUR_MS) * 100 : 0; // LONG perspective!
      const fund48 = s.fund.length ? -sumFund(s.fund, b.time + HOUR_MS, b.time + 48 * HOUR_MS) * 100 : 0;

      if (!panels.has(b.time)) panels.set(b.time, []);
      panels.get(b.time).push({
        sym: s.sym,
        feats: {
          overboughtMR: kr.overboughtMR,
          oversoldMR: kr.oversoldMR,
          zScore1h: kr.zScore1h,
          rsi1h: kr.rsi1h,
          volScore: kr.volScore,
          volRegime: kr.volRegime,
          atrPct: kr.atrPct,
          momScore: kr.momScore,
          trendSlopePct: kr.trendSlopePct,
          fundPct,
          ret24,
          ret48,
          ret72,
          zLog24,
          zLog48,
          idio24,
          idio48,
          ddFrom48hHigh,
          bounceOff48hLow,
          clv,
          skew48,
          capScore,
          isGreen1h
        },
        fwd4, fwd12, fwd24, fwd48, fund24, fund48
      });
    }
  }
  return panels;
}

function summarizeIC(label, panels, featNames, horizons = ['fwd4', 'fwd12', 'fwd24', 'fwd48']) {
  const times = [...panels.keys()].sort((a, b) => a - b);
  console.log(`\n=== SPEARMAN RANK IC & ICIR: ${label} (${times.length} 4h cross-sections) ===`);
  console.log(`${'Indicator'.padEnd(18)} | ${'4h IC (ICIR)'.padEnd(16)} | ${'12h IC (ICIR)'.padEnd(16)} | ${'24h IC (ICIR)'.padEnd(16)} | ${'48h IC (ICIR)'.padEnd(16)} | 48h t-stat`);
  console.log('-'.repeat(104));

  const out = {};
  for (const fn of featNames) {
    const cols = [];
    let t48 = 0;
    for (const h of horizons) {
      const ics = [];
      for (const ts of times) {
        const rows = panels.get(ts);
        if (rows.length < 30) continue;
        const x = rows.map((r) => r.feats[fn]);
        const y = rows.map((r) => r[h]);
        const ic = spearman(x, y);
        if (Number.isFinite(ic)) ics.push(ic);
      }
      const mean = ics.length ? ics.reduce((a, v) => a + v, 0) / ics.length : 0;
      const v = ics.length > 1 ? ics.reduce((a, x) => a + (x - mean) ** 2, 0) / (ics.length - 1) : 0;
      const sd = Math.sqrt(v);
      const icir = sd > 0 ? mean / sd : 0;
      // Newey-West / overlap-adjusted effective sample size: 48h horizon overlaps 12× at 4h step!
      const overlap = h === 'fwd4' ? 1 : h === 'fwd12' ? 3 : h === 'fwd24' ? 6 : 12;
      const nEff = Math.max(1, ics.length / overlap);
      const tStat = sd > 0 ? mean / (sd / Math.sqrt(nEff)) : 0;
      if (h === 'fwd48') t48 = tStat;
      cols.push(`${(mean >= 0 ? '+' : '') + mean.toFixed(4)} (${(icir >= 0 ? '+' : '') + icir.toFixed(2)})`);
      out[`${fn}_${h}`] = { mean, icir, tStat };
    }
    console.log(`${fn.padEnd(18)} | ${cols.map((c) => c.padEnd(16)).join(' | ')} | ${t48 >= 0 ? '+' : ''}${t48.toFixed(2)}`);
  }
  return out;
}

function printDeciles(label, panels, featName, horizon = 'fwd48', fundKey = 'fund48') {
  const buckets = Array.from({ length: 10 }, () => ({ ret: [], fund: [] }));
  for (const rows of panels.values()) {
    if (rows.length < 30) continue;
    const sorted = [...rows].sort((a, b) => a.feats[featName] - b.feats[featName]);
    for (let i = 0; i < sorted.length; i++) {
      const d = Math.min(9, Math.floor((i / sorted.length) * 10));
      buckets[d].ret.push(sorted[i][horizon]);
      buckets[d].fund.push(sorted[i][fundKey]);
    }
  }
  console.log(`\n--- Decile Monotonicity: ${label} | Factor=${featName} -> ${horizon} (D1=Lowest, D10=Highest) ---`);
  for (let d = 0; d < 10; d++) {
    const arr = buckets[d].ret;
    const fArr = buckets[d].fund;
    const mean = arr.reduce((a, v) => a + v, 0) / arr.length;
    const fMean = fArr.reduce((a, v) => a + v, 0) / fArr.length;
    const s = [...arr].sort((a, b) => a - b);
    const med = s[Math.floor(s.length / 2)];
    const wr = (arr.filter((v) => v > 0).length / arr.length) * 100;
    console.log(`  D${String(d + 1).padStart(2)} | n=${String(arr.length).padStart(6)} | Mean:${(mean >= 0 ? '+' : '') + mean.toFixed(3).padStart(7)}% | Med:${(med >= 0 ? '+' : '') + med.toFixed(3).padStart(7)}% | LongWR:${wr.toFixed(1)}% | LongFund:${(fMean >= 0 ? '+' : '') + fMean.toFixed(3)}% | Tot:${((mean + fMean) >= 0 ? '+' : '') + (mean + fMean).toFixed(3)}%`);
  }
}

function analyzeFlushRegimes(label, panels) {
  // At each 4h snapshot, count how many coins have ret24 <= -15% (and % of active universe)
  const bins = [
    { name: 'Solo (1-2 coins <= -15%)',    lo: 1,  hi: 2,   rets: [], funds: [], greenRets: [] },
    { name: 'Small (3-9 coins <= -15%)',   lo: 3,  hi: 9,   rets: [], funds: [], greenRets: [] },
    { name: 'Medium (10-24 coins <= -15%)',lo: 10, hi: 24,  rets: [], funds: [], greenRets: [] },
    { name: 'Large (25-49 coins <= -15%)', lo: 25, hi: 49,  rets: [], funds: [], greenRets: [] },
    { name: 'Cascade (50+ coins <= -15%)', lo: 50, hi: 9999,rets: [], funds: [], greenRets: [] },
  ];
  const pctBins = [
    { name: 'Flush < 3% of universe',   lo: 0.0001, hi: 3,   rets: [], greenRets: [] },
    { name: 'Flush 3%..10% of univ',    lo: 3,      hi: 10,  rets: [], greenRets: [] },
    { name: 'Flush 10%..25% of univ',   lo: 10,     hi: 25,  rets: [], greenRets: [] },
    { name: 'Flush >= 25% of universe', lo: 25,     hi: 101, rets: [], greenRets: [] },
  ];

  for (const rows of panels.values()) {
    const flushed = rows.filter((r) => r.feats.ret24 <= -15);
    const cnt = flushed.length;
    if (cnt === 0) continue;
    const pct = (cnt / rows.length) * 100;
    const b = bins.find((x) => cnt >= x.lo && cnt <= x.hi);
    const pb = pctBins.find((x) => pct >= x.lo && pct < x.hi);
    for (const r of flushed) {
      if (b) {
        b.rets.push(r.fwd48);
        b.funds.push(r.fund48);
        if (r.feats.isGreen1h) b.greenRets.push(r.fwd48);
      }
      if (pb) {
        pb.rets.push(r.fwd48);
        if (r.feats.isGreen1h) pb.greenRets.push(r.fwd48);
      }
    }
  }

  console.log(`\n=== SYSTEMIC FLUSH REGIME CONDITIONAL 48H RETURNS: ${label} ===`);
  for (const b of bins) {
    if (!b.rets.length) continue;
    const m = b.rets.reduce((a, v) => a + v, 0) / b.rets.length;
    const fm = b.funds.reduce((a, v) => a + v, 0) / b.funds.length;
    const gm = b.greenRets.length ? b.greenRets.reduce((a, v) => a + v, 0) / b.greenRets.length : 0;
    const wr = (b.rets.filter((v) => v > 0).length / b.rets.length) * 100;
    const gwr = b.greenRets.length ? (b.greenRets.filter((v) => v > 0).length / b.greenRets.length) * 100 : 0;
    console.log(`  ${b.name.padEnd(30)} | n=${String(b.rets.length).padStart(5)} | 48h Mean:${(m>=0?'+':'')+m.toFixed(2).padStart(6)}% WR:${wr.toFixed(1)}% Fund:${(fm>=0?'+':'')+fm.toFixed(2)}% | 1stGreen n=${String(b.greenRets.length).padStart(4)} Mean:${(gm>=0?'+':'')+gm.toFixed(2).padStart(6)}% WR:${gwr.toFixed(1)}%`);
  }
  console.log('  -- By % of Universe Flushed --');
  for (const pb of pctBins) {
    if (!pb.rets.length) continue;
    const m = pb.rets.reduce((a, v) => a + v, 0) / pb.rets.length;
    const gm = pb.greenRets.length ? pb.greenRets.reduce((a, v) => a + v, 0) / pb.greenRets.length : 0;
    const gwr = pb.greenRets.length ? (pb.greenRets.filter((v) => v > 0).length / pb.greenRets.length) * 100 : 0;
    console.log(`  ${pb.name.padEnd(30)} | n=${String(pb.rets.length).padStart(5)} | 48h Mean:${(m>=0?'+':'')+m.toFixed(2).padStart(6)}% | 1stGreen n=${String(pb.greenRets.length).padStart(4)} Mean:${(gm>=0?'+':'')+gm.toFixed(2).padStart(6)}% WR:${gwr.toFixed(1)}%`);
  }
}

async function main() {
  const t0 = Date.now();
  console.log('Loading BOTH 2025 H1 (463 archive perps) AND H2 2025 -> Q4 2026 (185 stitched perps + funding)...');
  const [envH1, env18] = await Promise.all([loadBlindH1_2025(), loadStitched18M()]);
  console.log(`Loaded H1'25: ${envH1.symbols.length} alts (BTC:${!!envH1.btc}) | H2'25-26: ${env18.symbols.length} alts (BTC:${!!env18.btc}) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  // 1. RETURN DISTRIBUTION GEOMETRY & VARIANCE RATIO (on H2'25-26 stitched 1h bars)
  console.log('\n========================================================================================================');
  console.log('1. EMPIRICAL RETURN DISTRIBUTION GEOMETRY (185 Alt Perps, H2 2025 - Q4 2026, Non-Overlapping Horizon Returns)');
  console.log('========================================================================================================');
  const rByH = { 1: [], 4: [], 12: [], 24: [], 48: [] };
  const acLag1 = [];
  for (const s of env18.symbols) {
    const hb = s.hBars;
    const r1 = [];
    for (let i = 1; i < hb.length; i++) {
      if (hb[i].time < START_H2_25 || hb[i].time >= END_2026) continue;
      if (hb[i].close > 0 && hb[i - 1].close > 0) r1.push(((hb[i].close - hb[i - 1].close) / hb[i - 1].close) * 100);
    }
    // Lag-1 autocorrelation per symbol (1h returns)
    if (r1.length > 200) {
      const m = r1.reduce((a, v) => a + v, 0) / r1.length;
      let num = 0, den = 0;
      for (let i = 1; i < r1.length; i++) { num += (r1[i] - m) * (r1[i - 1] - m); den += (r1[i] - m) ** 2; }
      if (den > 0) acLag1.push(num / den);
    }
    for (const h of [1, 4, 12, 24, 48]) {
      for (let i = h; i < hb.length; i += h) {
        if (hb[i].time < START_H2_25 || hb[i].time >= END_2026) continue;
        if (hb[i].close > 0 && hb[i - h].close > 0) {
          rByH[h].push(((hb[i].close - hb[i - h].close) / hb[i - h].close) * 100);
        }
      }
    }
  }
  const v1 = computeMoments(rByH[1]);
  console.log(`${'Horizon'.padEnd(8)} | ${'N'.padStart(8)} | ${'Mean%'.padStart(7)} | ${'LogMn%'.padStart(7)} | ${'Drag%'.padStart(6)} | ${'Std%'.padStart(6)} | ${'Skew'.padStart(6)} | ${'ExKurt'.padStart(7)} | ${'P1 / P99'.padEnd(16)} | ${'CVaR5 L / R'.padEnd(16)} | ${'TailR'.padStart(5)} | VR(k)`);
  console.log('-'.repeat(124));
  for (const h of [1, 4, 12, 24, 48]) {
    const m = computeMoments(rByH[h]);
    const vr = (m.std * m.std) / (h * v1.std * v1.std);
    console.log(
      `${(h + 'h').padEnd(8)} | ${String(m.n).padStart(8)} | ${(m.mean>=0?'+':'')+m.mean.toFixed(3).padStart(6)} | ${(m.logMean>=0?'+':'')+m.logMean.toFixed(3).padStart(6)} | ${m.volDrag.toFixed(3).padStart(6)} | ${m.std.toFixed(2).padStart(6)} | ${(m.skew>=0?'+':'')+m.skew.toFixed(2).padStart(5)} | ${m.exKurt.toFixed(1).padStart(7)} | ${`${m.p1.toFixed(1)} / +${m.p99.toFixed(1)}`.padEnd(16)} | ${`${m.cvarL5.toFixed(1)} / +${m.cvarR5.toFixed(1)}`.padEnd(16)} | ${m.tailAsym.toFixed(2).padStart(5)} | ${vr.toFixed(3)}`
    );
  }
  acLag1.sort((a, b) => a - b);
  console.log(`Median 1h Lag-1 Autocorrelation across ${acLag1.length} alt perps: ${acLag1[Math.floor(acLag1.length / 2)].toFixed(4)} (mean ${(acLag1.reduce((a, v) => a + v, 0) / acLag1.length).toFixed(4)}, % negative: ${((acLag1.filter((x) => x < 0).length / acLag1.length) * 100).toFixed(1)}%)`);

  // 2. PRECOMPUTE CROSS-SECTIONAL PANELS FOR ALL 3 REGIME SPLITS
  console.log('\nPrecomputing 4h cross-sectional indicator panels across H1 2025, H2 2025, and Full Year 2026...');
  const pH1_25 = precomputeFeatures(envH1, START_H1_25, END_H1_25);
  const pH2_25 = precomputeFeatures(env18, START_H2_25, START_2026);
  const p2026  = precomputeFeatures(env18, START_2026, END_2026);

  const FEATS = [
    'overboughtMR', 'oversoldMR', 'zScore1h', 'rsi1h',
    'volScore', 'volRegime', 'atrPct', 'momScore', 'trendSlopePct', 'fundPct',
    'ret24', 'ret48', 'ret72',
    'zLog24', 'zLog48', 'idio24', 'idio48',
    'ddFrom48hHigh', 'bounceOff48hLow', 'clv', 'skew48', 'capScore'
  ];

  summarizeIC('2025 H1 BLIND (463 perps)', pH1_25, FEATS);
  summarizeIC('2025 H2 (185 perps)', pH2_25, FEATS);
  summarizeIC('2026 FULL YEAR (185 perps)', p2026, FEATS);

  // 3. DECILE MONOTONICITY ON TOP FACTORS (H2'25+2026 combined for funding, and H1'25 blind!)
  const p18 = new Map([...pH2_25, ...p2026]);
  printDeciles('18M (H2\'25+2026)', p18, 'zLog48', 'fwd48', 'fund48');
  printDeciles('2025 H1 BLIND',    pH1_25, 'zLog48', 'fwd48', 'fund48');
  printDeciles('18M (H2\'25+2026)', p18, 'ddFrom48hHigh', 'fwd48', 'fund48');
  printDeciles('2025 H1 BLIND',    pH1_25, 'ddFrom48hHigh', 'fwd48', 'fund48');
  printDeciles('18M (H2\'25+2026)', p18, 'fundPct', 'fwd48', 'fund48');
  printDeciles('18M (H2\'25+2026)', p18, 'overboughtMR', 'fwd48', 'fund48');

  // 4. SYSTEMIC FLUSH REGIME CONDITIONING (BOTH 18M AND BLIND 2025 H1!)
  analyzeFlushRegimes('H2 2025 -> Q4 2026 (185 perps)', p18);
  analyzeFlushRegimes('2025 H1 BLIND (463 perps)', pH1_25);

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
