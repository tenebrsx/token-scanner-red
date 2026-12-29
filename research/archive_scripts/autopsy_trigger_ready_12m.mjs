/**
 * TRIGGER_READY (v2 >= 75) Accuracy, Timing & Exit Autopsy
 * H1 2026 (discovery) -> H2 2025 (blind validation)
 *
 * Tests single-variable upgrades to BOTH:
 *   - Indicator accuracy (<0%@12h, win%, PF)
 *   - Entry timing & exit geometry (post-settlement, red breakdown candle, asymmetric TP1->BE)
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const HOUR_MS = 3_600_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const FR = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

function getFundingInfo(arr, ts) {
  let latest = null, prev = null;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i].time <= ts) { prev = latest; latest = arr[i]; }
    else break;
  }
  const rate = latest ? latest.rate : 0;
  const vel = latest && prev ? latest.rate - prev.rate : 0;
  const minsSinceSettle = latest ? (ts - latest.time) / 60_000 : 999;
  return { rate, vel, minsSinceSettle };
}
function avg(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }

function simShort(k15, idx, fArr, { slPct, tp1Pct, tp2Pct, maxBars, fr }) {
  const p = k15[idx][4];
  const entry = (k15[idx + 1]?.[1] || p) * (1 - fr.entrySlip / 100);
  let sl = entry * (1 + slPct / 100);
  const tp1 = entry * (1 - tp1Pct / 100);
  const tp2 = tp2Pct ? entry * (1 - tp2Pct / 100) : tp1;
  let tp1Done = false, exitP = null;
  const end = Math.min(k15.length - 1, idx + 1 + maxBars);

  // Exact funding settlements strictly crossed while in trade
  const entryTs = k15[idx + 1]?.[0] || k15[idx][0];
  const exitTsMax = k15[end][0];
  const fundMap = new Map();
  for (const f of fArr) {
    if (f.time > entryTs && f.time <= exitTsMax) {
      const bucket = Math.floor(f.time / 900_000) * 900_000;
      fundMap.set(bucket, (fundMap.get(bucket) || 0) + f.rate * 100);
    }
  }
  let fundPct = 0;

  for (let j = idx + 1; j <= end; j++) {
    const b = k15[j];
    const fHere = fundMap.get(b[0]);
    if (fHere) fundPct += fHere * (tp1Done && tp2Pct ? 0.5 : 1.0); // short receives +, pays -

    if (b[2] >= sl) {
      exitP = Math.max(sl, b[1]) * (1 + fr.stopSlip / 100);
      break;
    }
    if (b[3] <= tp2) {
      exitP = tp2;
      break;
    }
    if (!tp1Done && b[3] <= tp1) {
      if (!tp2Pct) { exitP = tp1; break; }
      tp1Done = true;
      sl = entry;
    }
  }
  if (exitP === null) exitP = k15[end][4] * (1 + fr.entrySlip / 100);
  const gross = tp1Done && tp2Pct
    ? ((entry - tp1) / entry) * 100 * 0.5 + ((entry - exitP) / entry) * 100 * 0.5
    : ((entry - exitP) / entry) * 100;
  return { net: gross + fundPct - fr.feeRt, fundPct };
}

async function collect(vaultDir, rosterFile, metricsDir, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const events = [];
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
    if (k15.length < 160) continue;

    let nextOk = 0;
    for (let i = 96; i < k15.length - 50; i++) {
      const b = k15[i], ts = b[0];
      if (ts < nextOk) continue;
      const top18 = roster.rosterByTime[ts];
      if (!top18 || !top18.includes(sym)) continue;

      const f = getFundingInfo(fund, ts);
      const fundPct = f.rate * 100;
      const fundVelPct = f.vel * 100;
      if (fundPct > -0.01) continue; // fast skip (TRIGGER_READY >= 75 requires neg funding)

      const ret15 = ((b[4] - b[1]) / b[1]) * 100;
      const rng = Math.max(1e-9, b[2] - b[3]);
      const closePos = ((b[4] - b[3]) / rng) * 100;
      if (ret15 >= 6.0 || (fundPct < -0.02 && ret15 >= 3.5 && closePos >= 75)) continue;

      const p = b[4];
      const chg24 = ((p - k15[i - 95][4]) / k15[i - 95][4]) * 100;
      let pv = 0, vv = 0, hi = 0, hiIdx = i;
      for (let k = i - 47; k <= i; k++) {
        const tp = (k15[k][2] + k15[k][3] + k15[k][4]) / 3;
        pv += tp * k15[k][5]; vv += k15[k][5];
        if (k15[k][2] > hi) { hi = k15[k][2]; hiIdx = k; }
      }
      const vwap = vv > 0 ? pv / vv : p;
      const peakAboveVwapPct = vwap > 0 ? ((hi - vwap) / vwap) * 100 : 0;
      const ddFromHigh = hi > 0 ? ((hi - p) / hi) * 100 : 0;
      const hrsSinceHigh = (i - hiIdx) * 0.25;
      const wickAbs = ((b[2] - Math.max(b[1], b[4])) / rng) >= 0.48;
      const lowerHigh = b[2] < k15[i - 2][2] && k15[i - 2][2] < hi;

      const unwinding = fundVelPct > 0;
      let fPts = 0;
      if (fundPct <= -0.15) fPts = unwinding ? 45 : 35;
      else if (fundPct <= -0.05) fPts = unwinding ? 32 : 25;
      else fPts = unwinding ? 20 : 15;
      let sPts = 0;
      if (peakAboveVwapPct >= 10 || chg24 >= 20) sPts += 15;
      else if (peakAboveVwapPct >= 6 || chg24 >= 12) sPts += 10;
      if (ddFromHigh >= 2 && ddFromHigh <= 22 && hrsSinceHigh >= 1) sPts += 15;
      else if (ddFromHigh >= 1 && hrsSinceHigh >= 0.5) sPts += 8;
      let cPts = 0;
      if (wickAbs) cPts += 10;
      if (p < vwap || lowerHigh) cPts += 15;
      const score = fPts + sPts + cPts;
      if (score < 75) continue;

      nextOk = ts + COOLDOWN_MS;
      const p1h = Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS;
      const oi = metrics.oi1h?.[p1h] || 0;
      const oi1 = metrics.oi1h?.[p1h - HOUR_MS] || oi;
      const oiChg1h = oi > 0 && oi1 > 0 ? ((oi - oi1) / oi1) * 100 : 0;
      const prevLow4 = Math.min(k15[i-1][3], k15[i-2][3], k15[i-3][3], k15[i-4][3]);
      const redBar = b[4] < b[1];
      const redBreak1h = redBar && b[4] < prevLow4;
      const postSettle60 = f.minsSinceSettle >= 0 && f.minsSinceSettle <= 60;
      const ret12h = ((k15[i + 48][4] - p) / p) * 100;
      const ret4h = ((k15[i + 16][4] - p) / p) * 100;

      events.push({
        sym, ts, score, fundPct, unwinding, minsSinceSettle: f.minsSinceSettle,
        postSettle60, redBar, redBreak1h, oiChg1h, ddFromHigh, ret12h, ret4h,
        base6_6_12h: simShort(k15, i, fund, { slPct: 6, tp1Pct: 6, tp2Pct: null, maxBars: 48, fr: FR }),
        asym6_4_10_8h: simShort(k15, i, fund, { slPct: 6, tp1Pct: 4, tp2Pct: 10, maxBars: 32, fr: FR }),
        asym8_4_12_8h: simShort(k15, i, fund, { slPct: 8, tp1Pct: 4, tp2Pct: 12, maxBars: 32, fr: FR }),
        fast6_4_8_4h: simShort(k15, i, fund, { slPct: 6, tp1Pct: 4, tp2Pct: 8, maxBars: 16, fr: FR }),
        asym6_4_10_8h_S: simShort(k15, i, fund, { slPct: 6, tp1Pct: 4, tp2Pct: 10, maxBars: 32, fr: FR_STRESS }),
        base6_6_12h_S: simShort(k15, i, fund, { slPct: 6, tp1Pct: 6, tp2Pct: null, maxBars: 48, fr: FR_STRESS })
      });
    }
  }
  return events;
}

function row(lbl, arr, key, stressKey = null) {
  if (!arr.length) return console.log(`  ${lbl.padEnd(36)} | n=   0`);
  const trades = arr.map((e) => e[key]);
  const wr = (trades.filter((t) => t.net > 0).length / trades.length) * 100;
  const gw = trades.filter((t) => t.net > 0).reduce((s, t) => s + t.net, 0);
  const gl = Math.abs(trades.filter((t) => t.net <= 0).reduce((s, t) => s + t.net, 0));
  const pf = gl > 0 ? gw / gl : 99;
  const av = avg(trades.map((t) => t.net));
  const fAvg = avg(trades.map((t) => t.fundPct));
  const low12 = (arr.filter((e) => e.ret12h < 0).length / arr.length) * 100;
  let sStr = '';
  if (stressKey) {
    const st = arr.map((e) => e[stressKey]);
    const sgw = st.filter((t) => t.net > 0).reduce((s, t) => s + t.net, 0);
    const sgl = Math.abs(st.filter((t) => t.net <= 0).reduce((s, t) => s + t.net, 0));
    sStr = ` | S-PF:${(sgl > 0 ? sgw / sgl : 99).toFixed(2)}`;
  }
  console.log(`  ${lbl.padEnd(36)} | n=${String(arr.length).padStart(4)} | <0%@12h:${low12.toFixed(1)}% | WR:${wr.toFixed(1).padStart(5)}% | avg:${av>=0?'+':''}${av.toFixed(2)}% | fund:${fAvg>=0?'+':''}${fAvg.toFixed(2)}% | PF:${pf.toFixed(2)}${sStr}`);
}

const FILTERS = [
  ['BASE (all TRIGGER_READY >=75)',       () => true],
  ['+ Post-settlement (0..60m)',          (e) => e.postSettle60],
  ['+ Funding sweet (-0.05..-0.25%)',     (e) => e.fundPct <= -0.05 && e.fundPct >= -0.25],
  ['+ Avoid extreme (fund > -0.50%)',     (e) => e.fundPct > -0.50],
  ['+ Extreme only (fund <= -0.35%)',     (e) => e.fundPct <= -0.35],
  ['+ Unwinding funding (vel > 0)',       (e) => e.unwinding],
  ['+ Red 15m bar (close < open)',        (e) => e.redBar],
  ['+ Red break 1h low',                  (e) => e.redBreak1h],
  ['+ OI peaking/falling (<= 0%)',        (e) => e.oiChg1h <= 0],
  ['+ Deep stall (dd 5..18%)',            (e) => e.ddFromHigh >= 5 && e.ddFromHigh <= 18],
  ['+ Red bar + fund > -0.50%',           (e) => e.redBar && e.fundPct > -0.50],
  ['+ Red break 1h + unwinding',          (e) => e.redBreak1h && e.unwinding]
];

async function main() {
  const t0 = Date.now();
  const h1 = await collect('/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  const h2 = await collect('/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  console.log(`\n=== TRIGGER_READY AUTOPSY (EXACT funding settlements! ${((Date.now()-t0)/1000).toFixed(1)}s) ===`);
  console.log(`H1 2026: ${h1.length} events | H2 2025: ${h2.length} events\n`);

  console.log('--- EXIT GEOMETRY COMPARISON (ALL 12 MO, exact funding!) ---');
  const all = [...h1, ...h2];
  row('SL+6 / TP-6 (12h control)', all, 'base6_6_12h', 'base6_6_12h_S');
  row('SL+6 / TP1-4->BE / TP2-10 (8h)', all, 'asym6_4_10_8h', 'asym6_4_10_8h_S');
  row('SL+8 / TP1-4->BE / TP2-12 (8h)', all, 'asym8_4_12_8h');
  row('SL+6 / TP1-4->BE / TP2-8  (4h)', all, 'fast6_4_8_4h');

  console.log('\n--- H1 2026 FILTERS (SL+6 / TP1-4->BE / TP2-10, 8h) ---');
  for (const [n, fn] of FILTERS) row(n, h1.filter(fn), 'asym6_4_10_8h', 'asym6_4_10_8h_S');

  console.log('\n--- H2 2025 BLIND FILTERS (SL+6 / TP1-4->BE / TP2-10, 8h) ---');
  for (const [n, fn] of FILTERS) row(n, h2.filter(fn), 'asym6_4_10_8h', 'asym6_4_10_8h_S');
}

main().catch((e) => { console.error(e); process.exit(1); });
