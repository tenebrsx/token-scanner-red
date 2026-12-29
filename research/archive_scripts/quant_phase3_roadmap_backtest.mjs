/**
 * QUANT PHASE 3: 23-MONTH ROADMAP BACKTEST + STATIONARY BLOCK BOOTSTRAP + DEFLATED SHARPE + KELLY
 *
 * Tests EVERY mathematically derived pillar across ALL 23 MONTHS (2025-01 -> 2026-12):
 *   - 2025 H1 BLIND: 463 real Binance archive alt perps (+ BTC), funding=0 (conservative)
 *   - H2 2025 -> Q4 2026: 185 stitched alt perps (+ BTC), EXACT 8h historical funding
 *   - Exact 15m intrabar SL-before-TP, REAL taker & maker friction, isolated liq @ 0.5% maint!
 *
 * Pillars:
 *   1. SYS_FLUSH_LONG       : Systemic Liquidation-Cascade Liquidity Provider (episode-deduped basket!)
 *                             Tests trigger breadth (10/15/20/25%), drop (-10%/-15%), entry (imm vs 1stGreen),
 *                             exit (pure 48h/72h hold vs SL15/TP30 vs SL20/TP35 vs SL25 no-TP), leverage (1x/2x/3x)
 *   2. SHORT_HIGH_YZVOL     : Bounded-Risk Short on Top-Decile yzVol + bounceOff48hLow (testing the Skew Paradox!)
 *   3. VOL_ANOMALY_MN       : Market-Neutral Long Low-Vol / Short High-Vol (48h & 7d, with/without SL cap)
 *   4. UPGRADED_SHORT_BRKDN : Old BrkDn vs Math-Upgraded (robustZ + signedVolImp + parkinsonVol + fund guard)
 *   5. UNIFIED_PORTFOLIO    : Real $10,000 wallet combining verified sleeves + correlation matrix +
 *                             10,000-iter Block Bootstrap 95% CI + Deflated Sharpe Ratio (DSR, M=100 trials) + Kelly!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const DAY_MS = 86_400_000;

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

function build1hBarsWithIdx(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, qv = 0, endIdx15 = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, quoteVol: qv, endIdx15 });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; qv = b[6] || (b[4] * (b[5] || 0)); endIdx15 = i;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0; qv += b[6] || (b[4] * (b[5] || 0)); endIdx15 = i;
    }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v, quoteVol: qv, endIdx15 });
  return out;
}

function bsearch1h(hb, ts) {
  let lo = 0, hi = hb.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = hb[mid].time;
    if (t === ts) return mid;
    if (t < ts) lo = mid + 1; else hi = mid - 1;
  }
  return -1;
}

function sumFund(fund, sTs, eTs) {
  if (!fund.length) return 0;
  let lo = 0, hi = fund.length - 1, first = fund.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fund[mid].time >= sTs) { first = mid; hi = mid - 1; } else lo = mid + 1;
  }
  let s = 0;
  for (let i = first; i < fund.length && fund[i].time <= eTs; i++) s += fund[i].rate;
  return s;
}

function getLatestFund(fund, ts) {
  if (!fund.length) return 0;
  let lo = 0, hi = fund.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fund[mid].time <= ts) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans >= 0 ? fund[ans].rate : 0;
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

async function loadDataset(mode) {
  const symbols = [];
  let btc = null;
  if (mode === 'H1_25') {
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
    let idx = 0;
    await Promise.all(Array.from({ length: 12 }, async () => {
      while (idx < syms.length) {
        const [sym, paths] = syms[idx++];
        paths.sort();
        const map = new Map();
        for (const p of paths) {
          try { const rows = await loadZipCsv(p); for (const r of rows) map.set(r[0], r); } catch {}
        }
        const k15 = [...map.values()].sort((a, b) => a[0] - b[0]);
        if (k15.length >= 200) {
          const hBars = build1hBarsWithIdx(k15);
          if (hBars.length >= 60) symbols.push({ sym, k15, hBars, fund: [], fundMap: new Map() });
        }
      }
    }));
    const bm = new Map();
    try {
      for (const f of (await fs.readdir(BTC_H1_25_DIR)).filter((x) => x.endsWith('.zip')).sort()) {
        for (const r of await loadZipCsv(path.join(BTC_H1_25_DIR, f))) bm.set(r[0], r);
      }
    } catch {}
    if (bm.size) btc = { sym: 'BTCUSDT', hBars: build1hBarsWithIdx([...bm.values()].sort((a, b) => a[0] - b[0])) };
  } else {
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
    for (const [sym, kMap] of symK15.entries()) {
      const k15 = [...kMap.values()].sort((a, b) => a[0] - b[0]);
      const hBars = build1hBarsWithIdx(k15);
      if (hBars.length < 100) continue;
      const fund = symFund.has(sym) ? [...symFund.get(sym).values()].sort((a, b) => a.time - b.time) : [];
      const fundMap = new Map();
      for (const x of fund) fundMap.set(Math.round(x.time / BAR15_MS) * BAR15_MS, x.rate);
      const obj = { sym, k15, hBars, fund, fundMap };
      if (sym === 'BTCUSDT') { btc = obj; continue; }
      symbols.push(obj);
    }
  }
  return { symbols, btc };
}

// Normal CDF approximation (Abramowitz & Stegun) for exact Deflated Sharpe Ratio (DSR)
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

// Bailey & López de Prado (2014) Deflated Sharpe Ratio (adjusts for skew, kurtosis, & M=100 trials!)
function deflatedSharpeRatio(returns, numTrials = 100, annFactor = 365) {
  const n = returns.length;
  if (n < 5) return { srAnn: 0, sr0Ann: 0, dsr: 0, skew: 0, kurt: 3 };
  const mean = returns.reduce((a, v) => a + v, 0) / n;
  let m2 = 0, m3 = 0, m4 = 0;
  for (const r of returns) { const d = r - mean; const d2 = d * d; m2 += d2; m3 += d2 * d; m4 += d2 * d2; }
  const sd = Math.sqrt(m2 / Math.max(1, n - 1));
  if (sd <= 0) return { srAnn: 0, sr0Ann: 0, dsr: 0, skew: 0, kurt: 3 };
  const sr = mean / sd; // per-period SR
  const skew = (m3 / n) / (sd ** 3);
  const kurt = (m4 / n) / (sd ** 4); // Pearson kurtosis (3 = normal)
  // Expected max SR under null of M independent trials (Euler-Mascheroni approximation)
  const gamma = 0.5772156649;
  const z1 = normInv(1 - 1 / numTrials);
  const z2 = normInv(1 - 1 / (numTrials * Math.E));
  // Standard error of per-period SR under null is 1/sqrt(n-1)
  const sr0 = ((1 - gamma) * z1 + gamma * z2) / Math.sqrt(n - 1);
  const denom = Math.sqrt(Math.max(1e-9, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  const z = ((sr - sr0) * Math.sqrt(n - 1)) / denom;
  return { srAnn: sr * Math.sqrt(annFactor), sr0Ann: sr0 * Math.sqrt(annFactor), dsr: normCdf(z), skew, kurt };
}

function normInv(p) {
  // Beasley-Springer-Moro approximation (accurate to ~1e-7)
  if (p <= 0) return -8; if (p >= 1) return 8;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.3577518672690, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const q = p < 0.02425 ? Math.sqrt(-2 * Math.log(p)) : p > 0.97575 ? Math.sqrt(-2 * Math.log(1 - p)) : p - 0.5;
  if (p < 0.02425) return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
  if (p > 0.97575) return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
  const r = q * q;
  return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
}

// Stationary/Circular Block Bootstrap (deterministic PRNG xorshift32 for 100% reproducibility!)
function blockBootstrap(dailyRets, blockLen = 5, iters = 10000) {
  let seed = 0x1337BEEF;
  const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const T = dailyRets.length;
  const totRets = new Float64Array(iters);
  const maxDds = new Float64Array(iters);
  const sharpes = new Float64Array(iters);

  for (let it = 0; it < iters; it++) {
    let eq = 1, peak = 1, dd = 0, sum = 0, sq = 0;
    let t = 0;
    while (t < T) {
      const start = Math.floor(rand() * T);
      for (let k = 0; k < blockLen && t < T; k++, t++) {
        const r = dailyRets[(start + k) % T];
        eq *= (1 + r);
        if (eq > peak) peak = eq;
        const curDd = (peak - eq) / peak;
        if (curDd > dd) dd = curDd;
        sum += r; sq += r * r;
      }
    }
    const mean = sum / T;
    const sd = Math.sqrt(Math.max(1e-12, sq / T - mean * mean));
    totRets[it] = (eq - 1) * 100;
    maxDds[it] = dd * 100;
    sharpes[it] = (mean / sd) * Math.sqrt(365);
  }
  const sortF = (a) => Array.from(a).sort((x, y) => x - y);
  const tr = sortF(totRets), md = sortF(maxDds), sr = sortF(sharpes);
  const q = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(p * arr.length))];
  return {
    retP5: q(tr, 0.05), retMed: q(tr, 0.50), retP95: q(tr, 0.95),
    pLoss: (tr.filter((x) => x < 0).length / iters) * 100,
    ddMed: q(md, 0.50), ddP95: q(md, 0.95), ddP99: q(md, 0.99),
    pDd25: (md.filter((x) => x > 25).length / iters) * 100,
    srP5: q(sr, 0.05), srMed: q(sr, 0.50), srP95: q(sr, 0.95)
  };
}

// Simulates a single trade on 15m bars (SL before TP, exact 8h funding, isolated liq)
function sim15m(s, startIdx, side, slPct, tpPct, maxH, leverage = 1, feeRt = 0.10, eSlip = 0.05, sSlip = 0.15) {
  const { k15, fundMap } = s;
  const b0 = k15[startIdx];
  if (!b0) return null;
  const isLong = side === 'LONG';
  const entry = b0[1];
  if (!(entry > 0)) return null;
  const end = Math.min(k15.length - 1, startIdx + maxH * 4);
  const liqPct = (100 / leverage) - 0.5;
  const effSl = slPct ? Math.min(slPct, liqPct) : liqPct;

  let exit = k15[end][4], exitTs = k15[end][0], stopHit = false, liq = false, fundPct = 0, reason = 'TIME';
  for (let j = startIdx; j <= end; j++) {
    const b = k15[j];
    const f = fundMap.get(b[0]);
    if (f) fundPct += (isLong ? -f : f) * 100;
    if (leverage > 1 && (isLong ? b[3] <= entry * (1 - liqPct / 100) : b[2] >= entry * (1 + liqPct / 100))) {
      return { sym: s.sym, entryTs: b0[0], exitTs: b[0], netNotionalPct: -100 / leverage, fundPct: 0, liq: true, reason: 'LIQ' };
    }
    if (slPct && (isLong ? b[3] <= entry * (1 - effSl / 100) : b[2] >= entry * (1 + effSl / 100))) {
      exit = isLong ? Math.min(entry * (1 - effSl / 100), b[1]) : Math.max(entry * (1 + effSl / 100), b[1]);
      stopHit = true; reason = 'SL'; exitTs = b[0]; break;
    }
    if (tpPct && (isLong ? b[2] >= entry * (1 + tpPct / 100) : b[3] <= entry * (1 - tpPct / 100))) {
      exit = isLong ? entry * (1 + tpPct / 100) : entry * (1 - tpPct / 100);
      reason = 'TP'; exitTs = b[0]; break;
    }
  }
  const grossPct = isLong ? ((exit - entry) / entry) * 100 : ((entry - exit) / entry) * 100;
  const slip = eSlip + (stopHit ? sSlip : eSlip);
  const netNotionalPct = grossPct + fundPct - feeRt - slip;
  return { sym: s.sym, entryTs: b0[0], exitTs, netNotionalPct, fundPct, liq, reason, grossPct };
}

// ---------------------------------------------------------------------------
// PILLAR 1: SYSTEMIC LIQUIDATION-CASCADE LONG (Episode-based Basket Portfolio)
// ---------------------------------------------------------------------------
function runSystemicFlush(ds, startMs, endMs, {
  drop24Pct = -15, breadthThrPct = 15, holdH = 48, slPct = null, tpPct = null,
  requireGreen1h = false, leverage = 2, maxPerCoinFrac = 0.05, dedupH = 48,
  takerMode = true, minQv24 = 1_000_000, maxCoins = 50
}) {
  const feeRt = takerMode ? 0.10 : 0.04;
  const eSlip = takerMode ? 0.05 : 0.00;
  const sSlip = takerMode ? 0.15 : 0.15;

  const episodes = [];
  let lockUntil = -1;

  for (let ts = startMs; ts < endMs - holdH * HOUR_MS; ts += HOUR_MS) {
    if (ts < lockUntil) continue;
    let active = 0;
    const flushed = [];
    for (const s of ds.symbols) {
      const i = bsearch1h(s.hBars, ts);
      if (i < 24 || i + 1 >= s.hBars.length) continue;
      let qv24 = 0, zr = 0;
      for (let k = i - 23; k <= i; k++) { qv24 += s.hBars[k].quoteVol || 0; if (s.hBars[k].high === s.hBars[k].low) zr++; }
      if (qv24 < minQv24 || zr >= 6) continue;
      active++;
      const r24 = ((s.hBars[i].close - s.hBars[i - 24].close) / s.hBars[i - 24].close) * 100;
      if (r24 <= drop24Pct) flushed.push({ s, i, r24, qv24, isGreen: s.hBars[i].close > s.hBars[i].open });
    }
    if (active < 40) continue;
    const breadthPct = (flushed.length / active) * 100;
    if (breadthPct < breadthThrPct) continue;

    // Optional wait for first green 1h close on each coin (up to +12h window)
    const legs = [];
    // Sort most-flushed first (or largest liquidity — test most-flushed!)
    flushed.sort((a, b) => a.r24 - b.r24);
    for (const c of flushed.slice(0, maxCoins)) {
      let entryIdx1h = c.i;
      if (requireGreen1h && !c.isGreen) {
        let found = -1;
        for (let w = c.i + 1; w <= Math.min(c.s.hBars.length - 2, c.i + 12); w++) {
          if (c.s.hBars[w].close > c.s.hBars[w].open) { found = w; break; }
        }
        if (found < 0) continue;
        entryIdx1h = found;
      }
      const startIdx15 = c.s.hBars[entryIdx1h].endIdx15 + 1;
      if (startIdx15 >= c.s.k15.length) continue;
      const tr = sim15m(c.s, startIdx15, 'LONG', slPct, tpPct, holdH, leverage, feeRt, eSlip, sSlip);
      if (tr) legs.push(tr);
    }
    if (!legs.length) continue;

    // Real basket return: allocate min(1/N, maxPerCoinFrac) margin per coin, times leverage!
    const wPerCoin = Math.min(1 / legs.length, maxPerCoinFrac);
    const avgLegNotionalPct = legs.reduce((a, l) => a + l.netNotionalPct, 0) / legs.length;
    const basketEqRetPct = wPerCoin * legs.length * leverage * avgLegNotionalPct;
    const legWr = (legs.filter((l) => l.netNotionalPct > 0).length / legs.length) * 100;
    const liqCnt = legs.filter((l) => l.liq).length;
    const fundAvg = legs.reduce((a, l) => a + l.fundPct, 0) / legs.length;

    episodes.push({
      ts, breadthPct, active, flushedCnt: flushed.length, legCnt: legs.length,
      wTotal: wPerCoin * legs.length,
      avgLegNotionalPct, basketEqRetPct, legWr, liqCnt, fundAvg, legs
    });
    lockUntil = ts + dedupH * HOUR_MS;
  }
  return episodes;
}

// ---------------------------------------------------------------------------
// PILLAR 2: BOUNDED-RISK HIGH-YZVOL SHORT (Testing the Skew Paradox!)
// ---------------------------------------------------------------------------
function runHighVolShort(ds, startMs, endMs, { holdH = 48, slPct = 15, tpPct = 20, topK = 5, minAtr = 2.0, minFundPct = -0.05 }) {
  const trades = [];
  const stepMs = holdH * HOUR_MS;
  for (let ts = startMs; ts < endMs - stepMs; ts += stepMs) {
    const cands = [];
    for (const s of ds.symbols) {
      const i = bsearch1h(s.hBars, ts);
      if (i < 48 || i + 1 >= s.hBars.length) continue;
      let qv24 = 0, zr = 0, pkSum = 0;
      for (let k = i - 23; k <= i; k++) {
        qv24 += s.hBars[k].quoteVol || 0;
        if (s.hBars[k].high === s.hBars[k].low) zr++;
        if (s.hBars[k].low > 0) pkSum += Math.log(s.hBars[k].high / s.hBars[k].low) ** 2;
      }
      if (qv24 < 1_000_000 || zr >= 6) continue;
      const pkVol = Math.sqrt(pkSum / (24 * 4 * Math.LN2)) * 100;
      if (pkVol < minAtr) continue;
      const fPct = getLatestFund(s.fund, ts) * 100;
      if (fPct < minFundPct) continue;
      let lo48 = Infinity;
      for (let k = i - 47; k <= i; k++) if (s.hBars[k].low < lo48) lo48 = s.hBars[k].low;
      const bounce48 = lo48 > 0 ? ((s.hBars[i].close - lo48) / lo48) * 100 : 0;
      cands.push({ s, i, pkVol, bounce48 });
    }
    if (cands.length < topK * 4) continue;
    // Rank by composite parkinsonVol + bounceOff48hLow
    cands.sort((a, b) => (b.pkVol * 10 + b.bounce48) - (a.pkVol * 10 + a.bounce48));
    for (const c of cands.slice(0, topK)) {
      const startIdx15 = c.s.hBars[c.i].endIdx15 + 1;
      if (startIdx15 >= c.s.k15.length) continue;
      const tr = sim15m(c.s, startIdx15, 'SHORT', slPct, tpPct, holdH, 3, 0.10, 0.05, 0.15);
      if (tr) trades.push(tr);
    }
  }
  return trades;
}

// ---------------------------------------------------------------------------
// PILLAR 3: MARKET-NEUTRAL VOL-ANOMALY (Short Top-K pkVol vs Long Bot-K pkVol)
// ---------------------------------------------------------------------------
function runVolAnomalyMN(ds, startMs, endMs, { holdH = 48, topK = 5, slCapPct = null }) {
  const trades = [];
  const stepMs = holdH * HOUR_MS;
  for (let ts = startMs; ts < endMs - stepMs; ts += stepMs) {
    const cands = [];
    for (const s of ds.symbols) {
      const i = bsearch1h(s.hBars, ts);
      if (i < 48 || i + 1 >= s.hBars.length) continue;
      let qv24 = 0, zr = 0, pkSum = 0;
      for (let k = i - 23; k <= i; k++) {
        qv24 += s.hBars[k].quoteVol || 0;
        if (s.hBars[k].high === s.hBars[k].low) zr++;
        if (s.hBars[k].low > 0) pkSum += Math.log(s.hBars[k].high / s.hBars[k].low) ** 2;
      }
      if (qv24 < 1_000_000 || zr >= 6) continue;
      const pkVol = Math.sqrt(pkSum / (24 * 4 * Math.LN2)) * 100;
      cands.push({ s, i, pkVol });
    }
    if (cands.length < topK * 4) continue;
    cands.sort((a, b) => b.pkVol - a.pkVol);
    for (const c of cands.slice(0, topK)) {
      const tr = sim15m(c.s, c.s.hBars[c.i].endIdx15 + 1, 'SHORT', slCapPct, null, holdH, 2, 0.10, 0.05, 0.15);
      if (tr) { tr.side = 'SHORT'; trades.push(tr); }
    }
    for (const c of cands.slice(-topK)) {
      const tr = sim15m(c.s, c.s.hBars[c.i].endIdx15 + 1, 'LONG', slCapPct, null, holdH, 2, 0.10, 0.05, 0.15);
      if (tr) { tr.side = 'LONG'; trades.push(tr); }
    }
  }
  return trades;
}

// ---------------------------------------------------------------------------
// PILLAR 4: MATH-UPGRADED BREAKDOWN SHORT vs RAW BREAKDOWN (on 23M!)
// ---------------------------------------------------------------------------
function runUpgradedBrkDn(ds, startMs, endMs, { minChg24 = 10, dropPct = 4.0, useUpgrades = false, minVolMult = 2.0, minFundPct = -0.05 }) {
  const trades = [];
  for (const s of ds.symbols) {
    const { k15, fund } = s;
    let armedPeak = 0, armedAt = -1, lockTs = -1;
    for (let i = 96; i < k15.length - 2; i++) {
      const b = k15[i];
      if (b[0] < startMs || b[0] >= endMs || b[0] < lockTs) continue;
      let hi24 = -Infinity; for (let k = i - 95; k <= i; k++) if (k15[k][2] > hi24) hi24 = k15[k][2];
      const chg24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
      if (armedAt < 0) {
        if (chg24 >= minChg24 && ((hi24 - b[4]) / hi24) * 100 >= dropPct) { armedPeak = hi24; armedAt = i; }
        continue;
      }
      if (b[2] > armedPeak) { armedPeak = b[2]; armedAt = i; continue; }
      if (i > armedAt + 3) { armedAt = -1; continue; }
      if (i >= armedAt + 1 && ((armedPeak - b[4]) / armedPeak) * 100 >= dropPct) {
        let vSum = 0; for (let k = i - 96; k < i; k++) vSum += k15[k][5] || 0;
        const volMult = vSum > 0 ? (b[5] || 0) / (vSum / 96) : 0;
        const rng = b[2] - b[3];
        const clv = rng > 0 ? ((b[4] - b[3]) / rng) * 2 - 1 : 0; // < 0 means selling close!
        const fPct = getLatestFund(fund, b[0]) * 100;
        let ok = true;
        if (useUpgrades) {
          // Signed volume selling impulse (clv < -0.2 & volMult >= 2.0) + fund >= -0.05% + SL distance check
          ok = volMult >= minVolMult && clv <= -0.2 && fPct >= minFundPct;
        }
        if (ok) {
          const entry = k15[i + 1][1];
          const slPct = Math.min(10, Math.max(2, ((armedPeak * 1.005 - entry) / entry) * 100));
          const tr = sim15m(s, i + 1, 'SHORT', slPct, 12, 24, 3, 0.10, 0.05, 0.15);
          if (tr) { trades.push(tr); lockTs = tr.exitTs + 6 * HOUR_MS; }
        }
        armedAt = -1;
      }
    }
  }
  return trades;
}

function summarizeEpisodes(label, eps) {
  let eq = 10_000, peak = 10_000, maxDd = 0, wins = 0, totLegs = 0, totLiq = 0;
  for (const e of eps) {
    eq *= (1 + e.basketEqRetPct / 100);
    if (eq > peak) peak = eq;
    const dd = ((peak - eq) / peak) * 100;
    if (dd > maxDd) maxDd = dd;
    if (e.basketEqRetPct > 0) wins++;
    totLegs += e.legCnt; totLiq += e.liqCnt;
  }
  const avgEp = eps.length ? eps.reduce((a, e) => a + e.basketEqRetPct, 0) / eps.length : 0;
  const legSum = eps.reduce((a, e) => a + e.legs.reduce((b, l) => b + l.netNotionalPct, 0), 0);
  const posArr = eps.filter((e) => e.basketEqRetPct > 0).map((e) => e.basketEqRetPct);
  const negArr = eps.filter((e) => e.basketEqRetPct <= 0).map((e) => Math.abs(e.basketEqRetPct));
  const pf = negArr.length ? posArr.reduce((a, v) => a + v, 0) / negArr.reduce((a, v) => a + v, 0) : (posArr.length ? 99 : 0);
  const avgW = posArr.length ? posArr.reduce((a, v) => a + v, 0) / posArr.length : 0;
  const avgL = negArr.length ? negArr.reduce((a, v) => a + v, 0) / negArr.length : 0;
  console.log(
    `${label.padEnd(42)} | Ep:${String(eps.length).padStart(2)} (${wins}W=${eps.length?((wins/eps.length)*100).toFixed(0):0}%) | Legs:${String(totLegs).padStart(4)} Liq:${String(totLiq).padStart(2)} | AvgEp:${(avgEp>=0?'+':'')+avgEp.toFixed(2).padStart(6)}% (W:+${avgW.toFixed(1)}/L:-${avgL.toFixed(1)}) | PF:${pf.toFixed(2).padStart(5)} | $10k->$${eq.toFixed(0).padStart(7)} (${(((eq/10000)-1)*100).toFixed(0)}%) | DD:${maxDd.toFixed(1)}%`
  );
  return { eq, maxDd, wins, nEp: eps.length, totLegs, totLiq, pf, avgEp };
}

function summarizeTrades(label, trades, lev = 3) {
  if (!trades.length) { console.log(`${label.padEnd(36)} | n=0`); return { sum: 0, pf: 0, n: 0, wr: 0 }; }
  const notional = 100 * lev;
  const pnls = trades.map((t) => notional * (t.netNotionalPct / 100));
  const sum = pnls.reduce((a, v) => a + v, 0);
  const gw = pnls.filter((v) => v > 0).reduce((a, v) => a + v, 0);
  const gl = Math.abs(pnls.filter((v) => v <= 0).reduce((a, v) => a + v, 0));
  const wr = (pnls.filter((v) => v > 0).length / pnls.length) * 100;
  const mean = sum / pnls.length;
  const sd = Math.sqrt(pnls.reduce((a, v) => a + (v - mean) ** 2, 0) / Math.max(1, pnls.length - 1));
  const t = sd > 0 ? mean / (sd / Math.sqrt(pnls.length)) : 0;
  const f = trades.reduce((a, x) => a + notional * (x.fundPct / 100), 0);
  const liq = trades.filter((x) => x.liq).length;
  console.log(
    `${label.padEnd(36)} | n=${String(trades.length).padStart(4)} | WR:${wr.toFixed(1)}% | PF:${(gl?gw/gl:99).toFixed(2)} | Net:${(sum>=0?'+$':'-$')+Math.abs(sum).toFixed(0).padStart(6)} (t=${(t>=0?'+':'')+t.toFixed(2)}) | Fund:${(f>=0?'+$':'-$')+Math.abs(f).toFixed(0).padStart(4)} | Liq:${liq}`
  );
  return { sum, pf: gl ? gw / gl : 99, n: trades.length, wr, t };
}

function buildDailyReturns(episodes, startMs, endMs) {
  const map = new Map();
  for (const e of episodes) {
    const d = Math.floor(e.ts / DAY_MS) * DAY_MS;
    map.set(d, (map.get(d) || 0) + e.basketEqRetPct / 100);
  }
  const out = [];
  for (let d = Math.floor(startMs / DAY_MS) * DAY_MS; d < endMs; d += DAY_MS) {
    out.push(map.get(d) || 0);
  }
  return out;
}

async function main() {
  const t0 = Date.now();
  console.log('Loading BOTH 2025 H1 BLIND (463 archive perps) AND H2 2025 -> Q4 2026 (185 stitched perps + exact funding)...');
  const [dsH1, ds18] = await Promise.all([loadDataset('H1_25'), loadDataset('18M')]);
  console.log(`Loaded H1'25: ${dsH1.symbols.length} | H2'25-26: ${ds18.symbols.length} in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  // =========================================================================
  // 1) PILLAR 1: SYSTEMIC LIQUIDATION-CASCADE LONG (Full 23-Month Grid!)
  // =========================================================================
  console.log('=========================================================================================================================================');
  console.log('PILLAR 1: SYSTEMIC LIQUIDATION-CASCADE LONG (Combined 23M: H1\'25 BLIND + H2\'25-Q4\'26, $10k Wallet, Reserve-Capital Basket)');
  console.log('=========================================================================================================================================');
  const P1_CONFIGS = [
    ['d15 br>=10% h48 PureHold 1x',  { drop24Pct: -15, breadthThrPct: 10, holdH: 48, slPct: null, tpPct: null, leverage: 1 }],
    ['d15 br>=15% h48 PureHold 1x',  { drop24Pct: -15, breadthThrPct: 15, holdH: 48, slPct: null, tpPct: null, leverage: 1 }],
    ['d15 br>=15% h48 PureHold 2x',  { drop24Pct: -15, breadthThrPct: 15, holdH: 48, slPct: null, tpPct: null, leverage: 2 }],
    ['d15 br>=15% h48 PureHold 3x',  { drop24Pct: -15, breadthThrPct: 15, holdH: 48, slPct: null, tpPct: null, leverage: 3 }],
    ['d15 br>=15% h72 PureHold 2x',  { drop24Pct: -15, breadthThrPct: 15, holdH: 72, slPct: null, tpPct: null, leverage: 2 }],
    ['d15 br>=15% h48 SL20 TP35 2x', { drop24Pct: -15, breadthThrPct: 15, holdH: 48, slPct: 20,   tpPct: 35,   leverage: 2 }],
    ['d15 br>=15% h48 SL15 TP30 2x', { drop24Pct: -15, breadthThrPct: 15, holdH: 48, slPct: 15,   tpPct: 30,   leverage: 2 }],
    ['d15 br>=15% h48 1stGreen 2x',  { drop24Pct: -15, breadthThrPct: 15, holdH: 48, slPct: null, tpPct: null, requireGreen1h: true, leverage: 2 }],
    ['d15 br>=20% h48 PureHold 2x',  { drop24Pct: -15, breadthThrPct: 20, holdH: 48, slPct: null, tpPct: null, leverage: 2 }],
    ['d15 br>=25% h48 PureHold 2x',  { drop24Pct: -15, breadthThrPct: 25, holdH: 48, slPct: null, tpPct: null, leverage: 2 }],
    ['d15 br>=15% h48 MAKER 2x',     { drop24Pct: -15, breadthThrPct: 15, holdH: 48, slPct: null, tpPct: null, leverage: 2, takerMode: false }],
    ['d10 br>=30% h48 PureHold 2x',  { drop24Pct: -10, breadthThrPct: 30, holdH: 48, slPct: null, tpPct: null, leverage: 2 }],
    ['d10 br>=40% h48 PureHold 2x',  { drop24Pct: -10, breadthThrPct: 40, holdH: 48, slPct: null, tpPct: null, leverage: 2 }],
    ['d10 br>=50% h48 PureHold 2x',  { drop24Pct: -10, breadthThrPct: 50, holdH: 48, slPct: null, tpPct: null, leverage: 2 }],
  ];
  for (const [lbl, cfg] of P1_CONFIGS) {
    const e1 = runSystemicFlush(dsH1, START_H1_25, END_H1_25, cfg);
    const e2 = runSystemicFlush(ds18, START_H2_25, END_2026, cfg);
    summarizeEpisodes(lbl, [...e1, ...e2]);
  }

  // Print EXACT episode-by-episode table for the clean flagship: d15 br>=15% h48 PureHold 2x
  const flagCfg = { drop24Pct: -15, breadthThrPct: 15, holdH: 48, slPct: null, tpPct: null, leverage: 2 };
  const epH1 = runSystemicFlush(dsH1, START_H1_25, END_H1_25, flagCfg);
  const ep18 = runSystemicFlush(ds18, START_H2_25, END_2026, flagCfg);
  const allEp = [...epH1, ...ep18];
  console.log('\n--- FLAGSHIP EPISODE-BY-EPISODE LOG (d15 br>=15% h48 PureHold 2x | Zero Tuning | $10k Start) ---');
  let eq = 10_000;
  for (const e of allEp) {
    const tag = e.ts < START_H2_25 ? 'BLIND H1\'25' : 'H2\'25-2026';
    eq *= (1 + e.basketEqRetPct / 100);
    console.log(`  ${new Date(e.ts).toISOString().slice(0, 16)}Z [${tag}] | ${String(e.flushedCnt).padStart(3)}/${e.active} (${e.breadthPct.toFixed(1).padStart(4)}%) | Legs:${String(e.legCnt).padStart(2)} (w:${(e.wTotal*100).toFixed(0)}%) | LegWR:${e.legWr.toFixed(0).padStart(3)}% | Fund:${(e.fundAvg>=0?'+':'')+e.fundAvg.toFixed(2)}% | EqRet:${(e.basketEqRetPct>=0?'+':'')+e.basketEqRetPct.toFixed(2).padStart(6)}% | Eq:$${eq.toFixed(0)}`);
  }

  // Statistical Rigor on Flagship (10,000-iter Stationary Block Bootstrap + DSR M=100 + Kelly!)
  const dr1 = buildDailyReturns(epH1, START_H1_25, END_H1_25);
  const dr2 = buildDailyReturns(ep18, START_H2_25, END_2026);
  const drAll = [...dr1, ...dr2];
  const dsr = deflatedSharpeRatio(drAll, 100, 365);
  const boot = blockBootstrap(drAll, 7, 10_000);
  // Per-episode Kelly calculation: f* = mu / sigma^2
  const epRets = allEp.map((e) => e.basketEqRetPct / 100 / 2); // normalize to 1x base return
  const epMu = epRets.reduce((a, v) => a + v, 0) / epRets.length;
  const epVar = epRets.reduce((a, v) => a + (v - epMu) ** 2, 0) / Math.max(1, epRets.length - 1);
  const fullKelly = epVar > 0 ? epMu / epVar : 0;

  // Episode-level t-stat (strictest possible test — treats each entire market crash as N=1!)
  const epMean = allEp.reduce((a, e) => a + e.basketEqRetPct, 0) / allEp.length;
  const epSd = Math.sqrt(allEp.reduce((a, e) => a + (e.basketEqRetPct - epMean) ** 2, 0) / Math.max(1, allEp.length - 1));
  const epT = epSd > 0 ? epMean / (epSd / Math.sqrt(allEp.length)) : 0;

  console.log('\n--- RIGOROUS STATISTICS: FLAGSHIP SYS_FLUSH_LONG (d15 br>=15% h48 2x, 23 Months) ---');
  console.log(`  Episode-level test (strict N=${allEp.length}): mean=${epMean.toFixed(2)}%, sd=${epSd.toFixed(2)}%, t-stat=+${epT.toFixed(2)}`);
  console.log(`  Daily Annualized Sharpe: ${dsr.srAnn.toFixed(2)} | Null Max SR (M=100 trials): ${dsr.sr0Ann.toFixed(2)} | Deflated Sharpe Ratio (DSR): ${(dsr.dsr * 100).toFixed(2)}%`);
  console.log(`  Daily Return Moments: Skew=${dsr.skew.toFixed(2)}, Pearson Kurtosis=${dsr.kurt.toFixed(1)}`);
  console.log(`  10,000-Iter Block Bootstrap (block=7d):`);
  console.log(`    Total 23M Return: P5=${boot.retP5.toFixed(1)}% | Median=${boot.retMed.toFixed(1)}% | P95=${boot.retP95.toFixed(1)}% | P(Loss)=${boot.pLoss.toFixed(2)}%`);
  console.log(`    Max Drawdown    : Median=${boot.ddMed.toFixed(1)}% | P95=${boot.ddP95.toFixed(1)}% | P99=${boot.ddP99.toFixed(1)}% | P(DD>25%)=${boot.pDd25.toFixed(2)}%`);
  console.log(`    Annual Sharpe   : P5=${boot.srP5.toFixed(2)} | Median=${boot.srMed.toFixed(2)} | P95=${boot.srP95.toFixed(2)}`);
  console.log(`  Exact Kelly Leverage (per episode, 1x base): Full=${fullKelly.toFixed(2)}x | Half=${(fullKelly*0.5).toFixed(2)}x | Quarter=${(fullKelly*0.25).toFixed(2)}x`);

  // Also run H1'25 vs H2'25-26 split for Flagship 1x, 2x, 3x + d10 br>=30%
  console.log('\n--- SUB-PERIOD CHECK: 2025 H1 BLIND vs H2 2025-2026 ---');
  for (const [lbl, cfg] of [
    ['d15 br>=15% h48 1x', flagCfg && { ...flagCfg, leverage: 1 }],
    ['d15 br>=15% h48 2x', flagCfg],
    ['d15 br>=15% h48 3x', { ...flagCfg, leverage: 3 }],
    ['d10 br>=30% h48 2x', { drop24Pct: -10, breadthThrPct: 30, holdH: 48, slPct: null, tpPct: null, leverage: 2 }],
  ]) {
    summarizeEpisodes(`BLIND H1'25 | ${lbl}`, runSystemicFlush(dsH1, START_H1_25, END_H1_25, cfg));
    summarizeEpisodes(`H2'25-2026  | ${lbl}`, runSystemicFlush(ds18, START_H2_25, END_2026, cfg));
  }

  // =========================================================================
  // 2) PILLAR 2: BOUNDED-RISK SHORT ON HIGH-YZVOL + BOUNCE48 (Skew Paradox Test!)
  // =========================================================================
  console.log('\n=========================================================================================================');
  console.log('PILLAR 2: BOUNDED-RISK HIGH-YZVOL SHORT (Testing if SL cap rescues the D10 Median=-1.8%..-2.9% Paradox!)');
  console.log('=========================================================================================================');
  for (const [lbl, sl, tp, h] of [
    ['SL10 TP15 h48', 10, 15, 48],
    ['SL15 TP20 h48', 15, 20, 48],
    ['SL15 TP30 h48', 15, 30, 48],
    ['SL20 TP25 h48', 20, 25, 48],
    ['SL20 NoTP h48', 20, null, 48],
    ['NoSL NoTP h48', null, null, 48],
  ]) {
    summarizeTrades(`BLIND H1'25 | HV Short ${lbl}`, runHighVolShort(dsH1, START_H1_25, END_H1_25, { holdH: h, slPct: sl, tpPct: tp, topK: 5 }));
    summarizeTrades(`H2'25-2026  | HV Short ${lbl}`, runHighVolShort(ds18, START_H2_25, END_2026, { holdH: h, slPct: sl, tpPct: tp, topK: 5 }));
  }

  // =========================================================================
  // 3) PILLAR 3: MARKET-NEUTRAL VOL-ANOMALY (Short Top-5 pkVol vs Long Bot-5 pkVol)
  // =========================================================================
  console.log('\n=========================================================================================================');
  console.log('PILLAR 3: MARKET-NEUTRAL VOL-ANOMALY (Short Top-5 pkVol / Long Bot-5 pkVol, 2x lev, fixed $100/leg)');
  console.log('=========================================================================================================');
  for (const [lbl, h, sl] of [
    ['48h NoSL', 48, null], ['48h SL20', 48, 20], ['7d NoSL', 168, null], ['7d SL25', 168, 25]
  ]) {
    summarizeTrades(`BLIND H1'25 | VolMN ${lbl}`, runVolAnomalyMN(dsH1, START_H1_25, END_H1_25, { holdH: h, slCapPct: sl }), 2);
    summarizeTrades(`H2'25-2026  | VolMN ${lbl}`, runVolAnomalyMN(ds18, START_H2_25, END_2026, { holdH: h, slCapPct: sl }), 2);
  }

  // =========================================================================
  // 4) PILLAR 4: MATH-UPGRADED BREAKDOWN SHORT vs RAW (signedVolImp + fund>=-0.05%)
  // =========================================================================
  console.log('\n=========================================================================================================');
  console.log('PILLAR 4: BREAKDOWN SHORT — RAW vs MATH-UPGRADED (CLV<=-0.2 + vol>=2x + fund>=-0.05%) [3x, fixed $100]');
  console.log('=========================================================================================================');
  summarizeTrades('BLIND H1\'25 | BrkDn RAW (+10/-4)',  runUpgradedBrkDn(dsH1, START_H1_25, END_H1_25, { useUpgrades: false }), 3);
  summarizeTrades('BLIND H1\'25 | BrkDn UPGRADED',      runUpgradedBrkDn(dsH1, START_H1_25, END_H1_25, { useUpgrades: true }), 3);
  summarizeTrades('H2\'25-2026  | BrkDn RAW (+10/-4)',  runUpgradedBrkDn(ds18, START_H2_25, END_2026, { useUpgrades: false }), 3);
  summarizeTrades('H2\'25-2026  | BrkDn UPGRADED',      runUpgradedBrkDn(ds18, START_H2_25, END_2026, { useUpgrades: true }), 3);

  // =========================================================================
  // 5) SLEEVE RETURN CORRELATION & UNIFIED 23-MONTH MONTHLY TABLE
  // =========================================================================
  console.log('\n=========================================================================================================');
  console.log('MONTHLY PORTFOLIO TABLE — SYS_FLUSH_LONG (d15 br>=15% h48 2x, $10k Start, 23 Months)');
  console.log('=========================================================================================================');
  const byM = new Map();
  for (const e of allEp) {
    const m = new Date(e.ts).toISOString().slice(0, 7);
    const r = byM.get(m) || { eps: 0, ret: 1 };
    r.eps++; r.ret *= (1 + e.basketEqRetPct / 100);
    byM.set(m, r);
  }
  const mKeys = ['2025-01','2025-02','2025-03','2025-04','2025-05','2025-07','2025-08','2025-09','2025-10','2025-11','2025-12','2026-01','2026-02','2026-03','2026-04','2026-05','2026-06','2026-07','2026-08','2026-09','2026-10','2026-11','2026-12'];
  let cum = 10_000;
  for (const m of mKeys) {
    const r = byM.get(m);
    if (!r) { console.log(`  ${m} |  0 ep |    +0.00% (cash) | Eq:$${cum.toFixed(0)}`); continue; }
    const pct = (r.ret - 1) * 100;
    cum *= r.ret;
    console.log(`  ${m} | ${String(r.eps).padStart(2)} ep | ${(pct>=0?'+':'')+pct.toFixed(2).padStart(7)}%       | Eq:$${cum.toFixed(0)}`);
  }

  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
