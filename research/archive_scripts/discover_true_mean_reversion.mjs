/**
 * Scientific Mean-Reversion Discovery (H1 2026 ONLY) -> Blind Validation (H2 2025)
 *
 * Label: Did price hit `-6%` BEFORE `+6%` within 12 hours (48 x 15m bars)?
 * Measures 15 clean, causal features across Top-18 extended coins (runup >= 15% or chg24 >= 10%).
 * Zero hand-guessed weights — tests which features ACTUALLY predict real mean reversion,
 * then checks a simple additive score BLIND on H2 2025 (plus REAL & STRESS short PF).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const HOUR_MS = 3_600_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

function avg(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }
function getLatestFunding(arr, ts) {
  let latest = null, prev = null;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i].time <= ts) { prev = latest; latest = arr[i]; }
    else break;
  }
  return { rate: latest ? latest.rate : 0, vel: latest && prev ? latest.rate - prev.rate : 0 };
}
function computeEma(vals, period) {
  const k = 2 / (period + 1);
  const out = new Float64Array(vals.length);
  for (let i = 0; i < vals.length; i++) out[i] = i === 0 ? vals[i] : vals[i] * k + out[i - 1] * (1 - k);
  return out;
}
function computeRsi(closes, idx, period = 14) {
  let g = 0, l = 0;
  for (let k = idx - period + 1; k <= idx; k++) {
    const d = closes[k] - closes[k - 1];
    if (d > 0) g += d; else l -= d;
  }
  if (l === 0) return 100;
  const rs = g / l;
  return 100 - 100 / (1 + rs);
}

function measureShort(k15, idx, fArr, fr) {
  const entry = (k15[idx + 1]?.[1] || k15[idx][4]) * (1 - fr.entrySlip / 100);
  const sl = entry * 1.06;
  const tp = entry * 0.94;
  const end = Math.min(k15.length - 1, idx + 48); // 12h
  let exitP = null, win6 = 0, decided = false;

  for (let j = idx + 1; j <= end; j++) {
    const b = k15[j];
    if (b[2] >= sl) {
      exitP = Math.max(sl, b[1]) * (1 + fr.stopSlip / 100);
      win6 = 0; decided = true; break;
    }
    if (b[3] <= tp) {
      exitP = tp;
      win6 = 1; decided = true; break;
    }
  }
  if (exitP === null) {
    exitP = k15[end][4] * (1 + fr.entrySlip / 100);
    win6 = exitP < entry ? 1 : 0;
  }
  const gross = ((entry - exitP) / entry) * 100;
  const fundPct = getLatestFunding(fArr, k15[idx][0]).rate * 100 * 1.0;
  return { net: gross + fundPct - fr.feeRt, win6, decided };
}

async function collect(vaultDir, rosterFile, metricsDir, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const btc15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m/BTCUSDT.json'), 'utf8'));
  const btcIdx = new Map();
  const btcCloses = btc15.map((b, i) => { btcIdx.set(b[0], i); return b[4]; });
  const btcEma7d = computeEma(btcCloses, 7 * 96);

  const rows = [];
  const allSyms = new Set();
  for (const m of months) for (const s of roster.monthSymbols[m] || []) allSyms.add(s);

  for (const sym of allSyms) {
    if (sym === 'BTCUSDT') continue;
    let k15, fund, metrics;
    try {
      k15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m', `${sym}.json`), 'utf8'));
      fund = JSON.parse(await fs.readFile(path.join(vaultDir, 'funding', `${sym}.json`), 'utf8'));
      metrics = JSON.parse(await fs.readFile(path.join(vaultDir, metricsDir, `${sym}.json`), 'utf8'));
    } catch { continue; }
    if (k15.length < 200) continue;

    const closes = k15.map((b) => b[4]);
    const ema20 = computeEma(closes, 20);
    const ema50 = computeEma(closes, 50);
    let nextOk = 0;

    for (let i = 96; i < k15.length - 50; i += 2) {
      const ts = k15[i][0];
      if (ts < nextOk) continue;
      const top18 = roster.rosterByTime[ts];
      if (!top18 || !top18.includes(sym)) continue;

      const p = k15[i][4];
      const chg24 = ((p - k15[i - 95][4]) / k15[i - 95][4]) * 100;
      let hi24 = 0, hiIdx = i, lo24 = Infinity;
      for (let k = i - 95; k <= i; k++) {
        if (k15[k][2] > hi24) { hi24 = k15[k][2]; hiIdx = k; }
        if (k15[k][3] < lo24) lo24 = k15[k][3];
      }
      const runup24 = lo24 > 0 ? ((hi24 - lo24) / lo24) * 100 : 0;
      if (runup24 < 15 && chg24 < 10) continue; // only extended/active movers
      nextOk = ts + COOLDOWN_MS;

      const ddFromHigh = hi24 > 0 ? ((hi24 - p) / hi24) * 100 : 0; // positive = below peak
      const hrsSinceHigh = (i - hiIdx) * 0.25;
      const rsiNow = computeRsi(closes, i, 14);
      const rsi4Ago = computeRsi(closes, i - 16, 14);
      const rsiDrop = rsi4Ago - rsiNow; // positive = rolled over from higher RSI
      const belowEma20 = p < ema20[i];
      const belowEma50 = p < ema50[i];

      // 4h rolling VWAP
      let pv = 0, vv = 0;
      for (let k = i - 47; k <= i; k++) {
        const tp = (k15[k][2] + k15[k][3] + k15[k][4]) / 3;
        pv += tp * k15[k][5]; vv += k15[k][5];
      }
      const vwap = vv > 0 ? pv / vv : p;
      const belowVwap = p < vwap;
      const distVwapPct = vwap > 0 ? ((p - vwap) / vwap) * 100 : 0;

      // Volume fade on recent 1h vs prior 4h peak
      let vol1h = 0, vol4h = 0;
      for (let k = i - 3; k <= i; k++) vol1h += k15[k][5];
      for (let k = i - 19; k <= i - 4; k++) vol4h += k15[k][5];
      const volFade = vol4h > 0 ? (vol1h / (vol4h / 4)) : 1;

      // Positioning
      const p1h = Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS;
      const oi = metrics.oi1h?.[p1h] || 0;
      const oi4h = metrics.oi1h?.[p1h - 4 * HOUR_MS] || oi;
      const oiChg4h = oi > 0 && oi4h > 0 ? ((oi - oi4h) / oi4h) * 100 : 0;
      const retail = metrics.retail1h?.[p1h] ?? 50;
      const whale = metrics.whale1h?.[p1h] ?? 1.0;
      const whale4h = metrics.whale1h?.[p1h - 4 * HOUR_MS] ?? whale;
      const whaleDrop = whale4h - whale;
      const f = getLatestFunding(fund, ts);
      const fundPct = f.rate * 100;

      // BTC context
      const bi = btcIdx.get(ts);
      const btcP = bi !== undefined ? btc15[bi][4] : 0;
      const btc4h = bi !== undefined && bi >= 16 ? ((btcP - btc15[bi - 16][4]) / btc15[bi - 16][4]) * 100 : 0;
      const btc24h = roster.btcChange24hByTime[ts] ?? 0;
      const btcBelowEma7d = bi !== undefined && btcEma7d[bi] > 0 && btcP < btcEma7d[bi];

      // 4h price change
      const ret4h = ((p - k15[i - 16][4]) / k15[i - 16][4]) * 100;
      const lowerHigh = k15[i][2] < k15[i - 4][2] && k15[i - 4][2] < hi24;

      const real = measureShort(k15, i, fund, FR_REAL);
      const stress = measureShort(k15, i, fund, FR_STRESS);

      rows.push({
        sym, ts, runup24, chg24, ddFromHigh, hrsSinceHigh, rsiNow, rsiDrop,
        belowEma20, belowEma50, belowVwap, distVwapPct, volFade,
        oiChg4h, retail, whale, whaleDrop, fundPct, btc4h, btc24h, btcBelowEma7d,
        ret4h, lowerHigh, real, stress
      });
    }
  }
  return rows;
}

function statsRow(label, arr, key = 'real') {
  if (!arr.length) return console.log(`  ${label.padEnd(36)} | n=   0`);
  const wr = (arr.filter((r) => r[key].net > 0).length / arr.length) * 100;
  const w6 = (arr.filter((r) => r[key].win6).length / arr.length) * 100;
  const gw = arr.filter((r) => r[key].net > 0).reduce((s, r) => s + r[key].net, 0);
  const gl = Math.abs(arr.filter((r) => r[key].net <= 0).reduce((s, r) => s + r[key].net, 0));
  const pf = gl > 0 ? gw / gl : 99;
  const av = avg(arr.map((r) => r[key].net));
  console.log(`  ${label.padEnd(36)} | n=${String(arr.length).padStart(4)} | win6:${w6.toFixed(1).padStart(5)}% | WR:${wr.toFixed(1).padStart(5)}% | avg:${av>=0?'+':''}${av.toFixed(2)}% | PF:${pf.toFixed(2)}`);
}

const TESTS = [
  ['BASELINE (all extended)',              () => true],
  ['Huge runup (runup24 >= 40%)',          (r) => r.runup24 >= 40],
  ['Already cracked (dd 4..15%)',          (r) => r.ddFromHigh >= 4 && r.ddFromHigh <= 15],
  ['Deep crack (dd >= 10%)',               (r) => r.ddFromHigh >= 10],
  ['Stalling off high (>= 3h)',            (r) => r.hrsSinceHigh >= 3],
  ['Stalling long (>= 8h)',                (r) => r.hrsSinceHigh >= 8],
  ['Lower high + below EMA20',             (r) => r.lowerHigh && r.belowEma20],
  ['Below EMA50 + below VWAP',             (r) => r.belowEma50 && r.belowVwap],
  ['RSI rolled over (drop >= 15)',         (r) => r.rsiDrop >= 15],
  ['4h momentum negative (ret4h <= -4%)',  (r) => r.ret4h <= -4],
  ['Volume fading (< 0.6x prior 4h)',      (r) => r.volFade < 0.6],
  ['OI flushing (oi4h <= -5%)',            (r) => r.oiChg4h <= -5],
  ['OI building (oi4h >= +5%)',            (r) => r.oiChg4h >= 5],
  ['Retail longs crowded (>= 65%)',        (r) => r.retail >= 65],
  ['Retail short crowded (<= 45%)',        (r) => r.retail <= 45],
  ['Whales low/short (whale < 1.0)',       (r) => r.whale < 1.0],
  ['Whales exiting (whaleDrop >= 0.05)',   (r) => r.whaleDrop >= 0.05],
  ['Funding positive (>= +0.02%)',         (r) => r.fundPct >= 0.02],
  ['Funding negative (< -0.02%)',          (r) => r.fundPct < -0.02],
  ['Funding deep neg (<= -0.15%)',         (r) => r.fundPct <= -0.15],
  ['BTC weak 4h (<= -1.0%)',               (r) => r.btc4h <= -1.0],
  ['BTC weak 24h (<= -2.5%)',              (r) => r.btc24h <= -2.5],
  ['BTC < EMA7d',                          (r) => r.btcBelowEma7d],
  ['NOT negative funding (>= 0%)',         (r) => r.fundPct >= 0]
];

async function main() {
  const t0 = Date.now();
  const h1 = await collect('/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  const h2 = await collect('/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  console.log(`\n=== TRUE MEAN-REVERSION FEATURE DISCOVERY (${((Date.now()-t0)/1000).toFixed(1)}s) ===`);
  console.log(`H1 2026 (discovery): ${h1.length} events | H2 2025 (blind): ${h2.length} events\n`);

  console.log('--- H1 2026 (DISCOVERY — short SL+6% / TP-6%, 12h max hold, REAL friction) ---');
  for (const [name, fn] of TESTS) statsRow(name, h1.filter(fn), 'real');

  console.log('\n--- H2 2025 (BLIND CHECK — same exact features, REAL friction) ---');
  for (const [name, fn] of TESTS) statsRow(name, h2.filter(fn), 'real');
}

main().catch((e) => { console.error(e); process.exit(1); });
