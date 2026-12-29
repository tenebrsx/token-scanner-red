/**
 * ALPHA HUNT PHASE 2 (H2): INTRADAY SEASONALITY, FUNDING-SETTLEMENT DRIFT,
 *                          CONNORS RSI(2), 2-SIDED TSMOM, SQUEEZE BREAKOUT & BTC LEAD-LAG (2021-2026)
 *
 * Strictly zero look-ahead, realistic fees (10bps RT majors, 20bps RT alts),
 * strict train/test split (2021-2023 vs 2024-2026)!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeDeflatedSharpeRatio } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/mathIndicators.js';

const execFileP = promisify(execFile);
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const ARCH_K1H = '/Users/tenebrisx/token_scanner_cache/archive_2021_2024_1h/klines1h';
const ARCH_FUND = '/Users/tenebrisx/token_scanner_cache/archive_2021_2025h1_funding';
const UNSEEN_K = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/klines1h';
const UNSEEN_F = '/Users/tenebrisx/token_scanner_cache/unseen_2025_2026_listings/funding';
const H1_25_ZIP_DIRS = [
  '/Users/tenebrisx/token_scanner_cache/btc_2025_h1',
  '/Users/tenebrisx/token_scanner_cache/eth_2025_h1',
  '/Users/tenebrisx/token_scanner_cache/blind_q1_2025/zips',
  '/Users/tenebrisx/token_scanner_cache/blind_q2_2025/zips',
  '/Users/tenebrisx/token_scanner_cache/blind_2025_06/zips'
];
const H2_25_TO_26_VAULTS = [
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_2026_h1',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d_oos',
  '/Users/tenebrisx/token_scanner_cache/token_scanner_90d'
];
const LIQUID_MAJORS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT'];
const LIQUID_SET = new Set(LIQUID_MAJORS);

function build1hFrom15m(k15) {
  const out = []; let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, qv = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) { if (curH >= 0) out.push([curH, o, h, l, c, v, qv]); curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; qv = b[6] || (b[4] * (b[5] || 0)); }
    else { if (b[2] > h) h = b[2]; if (b[3] < l) l = b[3]; c = b[4]; v += b[5] || 0; qv += b[6] || (b[4] * (b[5] || 0)); }
  }
  if (curH >= 0) out.push([curH, o, h, l, c, v, qv]);
  return out;
}
async function loadZipCsv(p) {
  const { stdout } = await execFileP('unzip', ['-p', p], { maxBuffer: 16 * 1024 * 1024 });
  const out = [];
  for (const line of stdout.split('\n')) {
    if (!line || line[0] < '0' || line[0] > '9') continue;
    const c = line.split(','); if (c.length < 8) continue;
    const ts = Number(c[0]); if (!Number.isFinite(ts)) continue;
    out.push([ts, Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4]), Number(c[5]), Number(c[7])]);
  }
  return out;
}
function rsiWilder(closes, period = 2) {
  const out = new Float64Array(closes.length).fill(50);
  let avgG = 0, avgL = 0;
  for (let i = 1; i <= period && i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) avgG += d / period; else avgL += -d / period;
  }
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgG = (avgG * (period - 1) + Math.max(0, d)) / period;
    avgL = (avgL * (period - 1) + Math.max(0, -d)) / period;
    out[i] = avgL === 0 ? (avgG === 0 ? 50 : 100) : 100 - 100 / (1 + avgG / avgL);
  }
  return out;
}
function mean(a) { return a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0; }
function tStat(a) {
  if (a.length < 5) return 0;
  const m = mean(a), sd = Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
  return sd > 0 ? m / (sd / Math.sqrt(a.length)) : 0;
}

async function loadMajorsHourly() {
  const maps = new Map(LIQUID_MAJORS.map((s) => [s, new Map()]));
  const fMaps = new Map(LIQUID_MAJORS.map((s) => [s, new Map()]));
  for (const sym of LIQUID_MAJORS) {
    try { for (const b of JSON.parse(await fs.readFile(path.join(ARCH_K1H, `${sym}.json`), 'utf8'))) maps.get(sym).set(b[0], b); } catch {}
    try { for (const [ts, r] of JSON.parse(await fs.readFile(path.join(ARCH_FUND, `${sym}.json`), 'utf8'))) fMaps.get(sym).set(Math.floor(ts / HOUR_MS) * HOUR_MS, r); } catch {}
  }
  for (const dir of H1_25_ZIP_DIRS) {
    let fsL = []; try { fsL = await fs.readdir(dir); } catch { continue; }
    for (const f of fsL) {
      if (!f.includes('-15m-') || !f.endsWith('.zip')) continue;
      const sym = f.split('-15m-')[0]; if (!LIQUID_SET.has(sym)) continue;
      try { for (const b of build1hFrom15m(await loadZipCsv(path.join(dir, f)))) maps.get(sym).set(b[0], b); } catch {}
    }
  }
  for (const dir of H2_25_TO_26_VAULTS) {
    for (const sym of LIQUID_MAJORS) {
      try { for (const b of build1hFrom15m(JSON.parse(await fs.readFile(path.join(dir, 'klines15m', `${sym}.json`), 'utf8')))) maps.get(sym).set(b[0], b); } catch {}
      try { for (const x of JSON.parse(await fs.readFile(path.join(dir, 'funding', `${sym}.json`), 'utf8'))) fMaps.get(sym).set(Math.floor(x.time / HOUR_MS) * HOUR_MS, x.rate); } catch {}
    }
  }
  const out = new Map();
  for (const sym of LIQUID_MAJORS) out.set(sym, { bars: [...maps.get(sym).values()].sort((a, b) => a[0] - b[0]), fund: fMaps.get(sym) });
  return out;
}

// Fast stream of settlement drift across TOP-100 + UNSEEN symbols without keeping all bars in heap!
async function runFundingSettlementDrift() {
  const buckets = {
    posExtremePre: { a: [], b: [] },   // rate >= +0.10%: -2h..0h before settlement
    posExtremePost: { a: [], b: [] },  // rate >= +0.10%: 0h..+2h after settlement (+ earns funding? No, test short!)
    posExtremePost4: { a: [], b: [] }, // rate >= +0.10%: 0h..+4h after settlement
    negExtremePre: { a: [], b: [] },   // rate <= -0.10%: -2h..0h
    negExtremePost: { a: [], b: [] },  // rate <= -0.10%: 0h..+2h
    negExtremePost4: { a: [], b: [] }, // rate <= -0.10%: 0h..+4h
    negSuperPost: { a: [], b: [] },    // rate <= -0.50%: 0h..+2h
  };
  const scanOne = (bars, fMap) => {
    const idx = new Map(); for (let i = 0; i < bars.length; i++) idx.set(bars[i][0], i);
    for (const [ts, r] of fMap) {
      if (Math.abs(r) < 0.001) continue;
      const i = idx.get(ts); if (i === undefined || i < 2 || i + 4 >= bars.length) continue;
      if (bars[i][0] - bars[i - 2][0] !== 2 * HOUR_MS || bars[i + 4][0] - bars[i][0] !== 4 * HOUR_MS) continue;
      const pre = ((bars[i][1] - bars[i - 2][1]) / bars[i - 2][1]) * 100;
      const post2 = ((bars[i + 2][1] - bars[i][1]) / bars[i][1]) * 100;
      const post4 = ((bars[i + 4][1] - bars[i][1]) / bars[i][1]) * 100;
      const split = ts < Date.UTC(2024, 0, 1) ? 'a' : 'b';
      if (r >= 0.001) {
        buckets.posExtremePre[split].push(pre);
        buckets.posExtremePost[split].push(post2);
        buckets.posExtremePost4[split].push(post4);
      } else {
        buckets.negExtremePre[split].push(pre);
        buckets.negExtremePost[split].push(post2);
        buckets.negExtremePost4[split].push(post4);
        if (r <= -0.005) buckets.negSuperPost[split].push(post2);
      }
    }
  };
  // Scan archive 2021-2024 + unseen 2025-2026 (covers full 2021-2026 with zero OOM!)
  for (const f of (await fs.readdir(ARCH_K1H)).filter((x) => x.endsWith('.json')).slice(0, 395)) {
    const sym = f.replace('.json', '');
    try {
      const farr = JSON.parse(await fs.readFile(path.join(ARCH_FUND, `${sym}.json`), 'utf8'));
      const fMap = new Map(farr.map(([ts, r]) => [Math.floor(ts / HOUR_MS) * HOUR_MS, r]));
      const bars = JSON.parse(await fs.readFile(path.join(ARCH_K1H, f), 'utf8'));
      scanOne(bars, fMap);
    } catch {}
  }
  for (const f of (await fs.readdir(UNSEEN_K)).filter((x) => x.endsWith('.json'))) {
    const sym = f.replace('.json', '');
    try {
      const farr = JSON.parse(await fs.readFile(path.join(UNSEEN_F, f), 'utf8'));
      const fMap = new Map(farr.map(([ts, r]) => [Math.floor(ts / HOUR_MS) * HOUR_MS, r]));
      const bars = JSON.parse(await fs.readFile(path.join(UNSEEN_K, f), 'utf8'));
      scanOne(bars, fMap);
    } catch {}
  }
  console.log('\n=== A3b. FUNDING-SETTLEMENT MICROSTRUCTURE DRIFT (GROSS %, BEFORE 0.12-0.20% RT FEE!) ===');
  for (const [k, v] of Object.entries(buckets)) {
    console.log(`  ${k.padEnd(18)} | 21-23: n=${String(v.a.length).padStart(5)} mu=${mean(v.a).toFixed(3)}% t=${tStat(v.a).toFixed(2)} | 24-26: n=${String(v.b.length).padStart(5)} mu=${mean(v.b).toFixed(3)}% t=${tStat(v.b).toFixed(2)}`);
  }
}

async function main() {
  const t0 = Date.now();
  const majors = await loadMajorsHourly();
  const btc = majors.get('BTCUSDT').bars;
  console.log(`Loaded 10 Liquid Majors (${btc.length} BTC hourly bars) in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  // ---------- A3a: UTC HOUR SEASONALITY (2021-2023 TRAIN vs 2024-2026 TEST!) ----------
  console.log('=== A3a. BTC + LIQUID-10 UTC HOUR-OF-DAY SEASONALITY (2021-2023 vs 2024-2026, bps/hr GROSS!) ===');
  const hBtcA = Array.from({ length: 24 }, () => []), hBtcB = Array.from({ length: 24 }, () => []);
  const hL10A = Array.from({ length: 24 }, () => []), hL10B = Array.from({ length: 24 }, () => []);
  const l10Ts = new Map();
  for (const sym of LIQUID_MAJORS) {
    const bars = majors.get(sym).bars;
    for (let i = 1; i < bars.length; i++) {
      if (bars[i][0] - bars[i - 1][0] !== HOUR_MS || !(bars[i - 1][4] > 0)) continue;
      const rBps = ((bars[i][4] - bars[i - 1][4]) / bars[i - 1][4]) * 10_000;
      const hr = new Date(bars[i][0]).getUTCHours();
      const isA = bars[i][0] < Date.UTC(2024, 0, 1);
      if (sym === 'BTCUSDT') (isA ? hBtcA : hBtcB)[hr].push(rBps);
      if (!l10Ts.has(bars[i][0])) l10Ts.set(bars[i][0], []);
      l10Ts.get(bars[i][0]).push(rBps);
    }
  }
  for (const [ts, arr] of l10Ts) {
    const hr = new Date(ts).getUTCHours();
    (ts < Date.UTC(2024, 0, 1) ? hL10A : hL10B)[hr].push(mean(arr));
  }
  const consistent = [];
  for (let hr = 0; hr < 24; hr++) {
    const ba = mean(hBtcA[hr]), bb = mean(hBtcB[hr]), tba = tStat(hBtcA[hr]), tbb = tStat(hBtcB[hr]);
    const la = mean(hL10A[hr]), lb = mean(hL10B[hr]);
    if (Math.sign(ba) === Math.sign(bb) && Math.abs(tba) >= 1.5 && Math.abs(tbb) >= 1.5) consistent.push(hr);
    console.log(`  UTC ${String(hr).padStart(2, '0')}: BTC 21-23:${ba.toFixed(2).padStart(5)}bp(t=${tba.toFixed(2).padStart(5)}) 24-26:${bb.toFixed(2).padStart(5)}bp(t=${tbb.toFixed(2).padStart(5)}) | L10 21-23:${la.toFixed(2).padStart(5)}bp 24-26:${lb.toFixed(2).padStart(5)}bp`);
  }
  console.log(`  Consistent hours (same sign, |t|>=1.5 in BOTH halves): [${consistent.join(', ')}]`);

  // Day-of-Week & Turn-of-Month (BTC daily)
  console.log('\n=== A3c. DAY-OF-WEEK & TURN-OF-MONTH (BTC, 2021-2023 vs 2024-2026, bps/day GROSS!) ===');
  const dBars = btc.filter((b) => new Date(b[0]).getUTCHours() === 0);
  const dowA = Array.from({ length: 7 }, () => []), dowB = Array.from({ length: 7 }, () => []);
  const tomA = [], tomB = [], nonTomA = [], nonTomB = [];
  for (let i = 1; i < dBars.length; i++) {
    if (dBars[i][0] - dBars[i - 1][0] !== DAY_MS) continue;
    const r = ((dBars[i][4] - dBars[i - 1][4]) / dBars[i - 1][4]) * 10_000;
    const dt = new Date(dBars[i][0]), dw = dt.getUTCDay(), dom = dt.getUTCDate();
    const isA = dBars[i][0] < Date.UTC(2024, 0, 1);
    (isA ? dowA : dowB)[dw].push(r);
    if (dom <= 3 || dom >= 29) (isA ? tomA : tomB).push(r); else (isA ? nonTomA : nonTomB).push(r);
  }
  const dwN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  for (let d = 0; d < 7; d++) console.log(`  ${dwN[d]}: 21-23=${mean(dowA[d]).toFixed(1)}bp(t=${tStat(dowA[d]).toFixed(2)}) | 24-26=${mean(dowB[d]).toFixed(1)}bp(t=${tStat(dowB[d]).toFixed(2)})`);
  console.log(`  TOM (29..3): 21-23=${mean(tomA).toFixed(1)}bp(t=${tStat(tomA).toFixed(2)}) vs NonTOM=${mean(nonTomA).toFixed(1)}bp | 24-26=${mean(tomB).toFixed(1)}bp(t=${tStat(tomB).toFixed(2)}) vs NonTOM=${mean(nonTomB).toFixed(1)}bp`);

  // ---------- A5b / A6: DAILY LIQUID-10 STRATEGIES ----------
  const days = []; for (let d = Date.UTC(2021, 0, 1); d < Date.UTC(2026, 10, 26); d += DAY_MS) days.push(d);
  const D = days.length;
  const dClose = new Map(), dHigh = new Map(), dLow = new Map(), dFund = new Map();
  for (const sym of LIQUID_MAJORS) {
    const { bars, fund } = majors.get(sym);
    const dmC = new Map(), dmH = new Map(), dmL = new Map(), dmF = new Map();
    for (const b of bars) {
      const d = Math.floor(b[0] / DAY_MS) * DAY_MS;
      dmC.set(d, b[4]);
      dmH.set(d, Math.max(dmH.get(d) || 0, b[2]));
      dmL.set(d, Math.min(dmL.get(d) || 1e12, b[3]));
      const fr = fund.get(b[0]); if (fr) dmF.set(d, (dmF.get(d) || 0) + fr);
    }
    dClose.set(sym, days.map((d) => dmC.get(d) || NaN));
    dHigh.set(sym, days.map((d) => dmH.get(d) || NaN));
    dLow.set(sym, days.map((d) => dmL.get(d) || NaN));
    dFund.set(sym, days.map((d) => dmF.get(d) || 0));
  }

  const evalPort = (nm, dailyRets) => {
    let eq = 10_000, pk = 10_000, dd = 0; const byYr = new Map();
    for (let i = 0; i < D; i++) {
      eq *= Math.max(0.001, 1 + dailyRets[i]); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100);
      const yr = new Date(days[i]).getUTCFullYear(); byYr.set(yr, (byYr.get(yr) || 1) * (1 + dailyRets[i]));
    }
    const cagr = (Math.pow(eq / 10_000, 365 / D) - 1) * 100;
    const d650 = computeDeflatedSharpeRatio(dailyRets, { numTrials: 650 });
    const yrs = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => `${y}:${(((byYr.get(y) || 1) - 1) * 100 >= 0 ? '+' : '') + (((byYr.get(y) || 1) - 1) * 100).toFixed(0)}%`).join(' ');
    console.log(`  ${nm.padEnd(32)} | $${eq.toFixed(0).padStart(6)} (${cagr.toFixed(1).padStart(4)}%) DD:${dd.toFixed(1).padStart(4)}% Calm:${(cagr / dd).toFixed(2)} | SR:${d650.srAnn.toFixed(2)} DSR650:${(d650.dsr * 100).toFixed(1).padStart(5)}% | ${yrs}`);
  };

  console.log('\n=== A5b & A6. LIQUID-10 TACTICAL SYSTEMS (10bps RT, EXACT FUNDING, Vol25%, STRICT NO LOOK-AHEAD!) ===');
  const runMajorRule = (nm, targetFn, feeOneWay = 0.0005) => {
    const port = new Float64Array(D);
    const prev = new Float64Array(LIQUID_MAJORS.length);
    const rsi2s = LIQUID_MAJORS.map((s) => rsiWilder(dClose.get(s), 2));
    const slot = 1 / LIQUID_MAJORS.length;
    for (let i = 201; i < D; i++) {
      for (let m = 0; m < LIQUID_MAJORS.length; m++) {
        const c = dClose.get(LIQUID_MAJORS[m]), f = dFund.get(LIQUID_MAJORS[m]);
        if (!(c[i] > 0 && c[i - 1] > 0)) continue;
        let tgt = targetFn(c, dHigh.get(LIQUID_MAJORS[m]), dLow.get(LIQUID_MAJORS[m]), rsi2s[m], i, prev[m]);
        // Vol25% scaling using strictly past 20d returns!
        if (tgt !== 0) {
          const rs = []; for (let k = 1; k <= 20; k++) if (c[i - k] > 0 && c[i - k - 1] > 0) rs.push((c[i - k] - c[i - k - 1]) / c[i - k - 1]);
          if (rs.length >= 12) { const mu = mean(rs); const sd = Math.sqrt(rs.reduce((a, x) => a + (x - mu) ** 2, 0) / rs.length) * Math.sqrt(365); if (sd > 0.05) tgt = Math.sign(tgt) * Math.min(1.0, 0.25 / sd); }
        }
        port[i] -= Math.abs(tgt - prev[m]) * slot * feeOneWay;
        port[i] += tgt * slot * (((c[i] - c[i - 1]) / c[i - 1]) - f[i]); // exact funding!
        prev[m] = tgt;
      }
    }
    evalPort(nm, Array.from(port));
  };
  const sma = (c, i, n) => { let s = 0, k = 0; for (let j = 1; j <= n; j++) if (c[i - j] > 0) { s += c[i - j]; k++; } return k >= Math.floor(n * 0.8) ? s / k : NaN; };

  runMajorRule('T1 Ref: L-Only >SMA50', (c, h, l, r2, i) => c[i - 1] > sma(c, i, 50) ? 1 : 0);
  runMajorRule('2-SIDED TSMOM SMA50 (L & S!)', (c, h, l, r2, i) => c[i - 1] > sma(c, i, 50) ? 1 : -1);
  runMajorRule('2-SIDED TSMOM SMA100 (L & S!)', (c, h, l, r2, i) => c[i - 1] > sma(c, i, 100) ? 1 : -1);
  runMajorRule('2-SIDED TSMOM 30d/100d Blend', (c, h, l, r2, i) => 0.5 * (c[i - 1] > sma(c, i, 30) ? 1 : -1) + 0.5 * (c[i - 1] > sma(c, i, 100) ? 1 : -1));
  runMajorRule('SHORT-ONLY <SMA50 (Bear Hedge)', (c, h, l, r2, i) => c[i - 1] < sma(c, i, 50) ? -1 : 0);
  runMajorRule('CONNORS RSI2<10 (>SMA200, x>S5)', (c, h, l, r2, i, prev) => {
    const s200 = sma(c, i, 200), s5 = sma(c, i, 5);
    if (prev > 0) return c[i - 1] > s5 ? 0 : 1;
    return c[i - 1] > s200 && r2[i - 1] < 10 ? 1 : 0;
  });
  runMajorRule('CONNORS RSI2<10 (>SMA50, x>S5)', (c, h, l, r2, i, prev) => {
    const s50 = sma(c, i, 50), s5 = sma(c, i, 5);
    if (prev > 0) return c[i - 1] > s5 ? 0 : 1;
    return c[i - 1] > s50 && r2[i - 1] < 10 ? 1 : 0;
  });
  runMajorRule('BB SQUEEZE BRKOUT (L+S, 20d)', (c, h, l, r2, i, prev) => {
    const m = sma(c, i, 20); if (!Number.isFinite(m)) return 0;
    let v = 0; for (let k = 1; k <= 20; k++) v += (c[i - k] - m) ** 2;
    const sd = Math.sqrt(v / 20);
    if (prev > 0) return c[i - 1] < m ? 0 : 1;
    if (prev < 0) return c[i - 1] > m ? 0 : -1;
    if (c[i - 1] > m + 2 * sd) return 1;
    if (c[i - 1] < m - 2 * sd) return -1;
    return 0;
  });
  runMajorRule('BB SQUEEZE BRKOUT (L-ONLY, 20d)', (c, h, l, r2, i, prev) => {
    const m = sma(c, i, 20); if (!Number.isFinite(m)) return 0;
    let v = 0; for (let k = 1; k <= 20; k++) v += (c[i - k] - m) ** 2;
    const sd = Math.sqrt(v / 20);
    if (prev > 0) return c[i - 1] < m ? 0 : 1;
    return c[i - 1] > m + 2 * sd ? 1 : 0;
  });
  // BTC lead-lag alt catch-up (4h BTC >= +3%, alt <= +1% -> long alt 12h; 20bps RT)
  console.log('\n=== A6b. BTC LEAD-LAG ALT CATCH-UP (LIQUID-9 ALTS, 15bps RT) ===');
  const btcMap = new Map(btc.map((b) => [b[0], b]));
  for (const [dir, thrBtc, maxAlt, holdH] of [['UP', 3, 1, 12], ['UP', 4, 1.5, 24], ['DN', -3, -1, 12]]) {
    const trA = [], trB = [];
    for (const sym of LIQUID_MAJORS.slice(1)) {
      const bars = majors.get(sym).bars; let cd = -1;
      for (let i = 4; i < bars.length - holdH - 1; i++) {
        if (i < cd) continue;
        const b0 = btcMap.get(bars[i - 4][0]), b1 = btcMap.get(bars[i][0]);
        if (!b0 || !b1) continue;
        const br = ((b1[4] - b0[4]) / b0[4]) * 100;
        const ar = ((bars[i][4] - bars[i - 4][4]) / bars[i - 4][4]) * 100;
        const trig = dir === 'UP' ? (br >= thrBtc && ar <= maxAlt) : (br <= thrBtc && ar >= maxAlt);
        if (!trig) continue;
        const ei = i + 1, end = ei + holdH - 1;
        const r = ((bars[end][4] - bars[ei][1]) / bars[ei][1]) * 100;
        const net = (dir === 'UP' ? r : -r) - 0.15;
        (bars[ei][0] < Date.UTC(2024, 0, 1) ? trA : trB).push(net);
        cd = ei + holdH;
      }
    }
    console.log(`  LeadLag ${dir} BTC${thrBtc}% Alt${maxAlt}% h=${holdH}h | 21-23: n=${trA.length} mu=${mean(trA).toFixed(2)}% t=${tStat(trA).toFixed(2)} | 24-26: n=${trB.length} mu=${mean(trB).toFixed(2)}% t=${tStat(trB).toFixed(2)}`);
  }

  await runFundingSettlementDrift();
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
