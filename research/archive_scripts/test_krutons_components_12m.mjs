/**
 * 365-Day (H1 2026 train | blind H2 2025) 1m Evaluation of Krutons Components:
 *   - momentumTrend (ema50/ema200, vwap24, slope10)
 *   - volumeSurge   (effectiveVol = max(cur, prev*0.9) / avg20, log2 curve)
 *   - volatilityRegime (1.9% hourly ATR sweet-spot tent curve)
 *   - Flipped B1 overboughtMR (z>=+2.5 + RSI>=72)
 *
 * Tests on BOTH:
 *   A. Top-gainer -5% short breakdown (held 15m) + Peak SL / SL+5% / SL+8%
 *   B. Wallet S2 optimized 5m->10m LONG (fund<0% + uWick<=20%) — checking if volRegime/volSurge improves it!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const HOUR_MS = 3_600_000;
const BAR5_MS = 300_000;
const BAR15_MS = 900_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function avg(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }
function getLatestFunding(arr, ts) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time <= ts) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans >= 0 ? arr[ans].rate : 0;
}

function emaArr(values, period) {
  const k = 2 / (period + 1);
  const out = new Array(values.length);
  let prev = values[0] || 0;
  for (let i = 0; i < values.length; i++) {
    prev = i === 0 ? values[i] : values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function build1hBars(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ ts: curH, o, h, l, c, v });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0;
    }
  }
  if (curH >= 0) out.push({ ts: curH, o, h, l, c, v });
  return out;
}

// Exact Krutons 4-component scorer on hourly bars (with overbought-flipped B1 for shorts)
function scoreKrutons1h(hBars, idx) {
  if (idx < 25) return null;
  const start = Math.max(0, idx - 220);
  const slice = hBars.slice(start, idx + 1);
  const closes = slice.map((b) => b.c);
  const vols = slice.map((b) => b.v);
  const price = closes.at(-1);

  // BB20 z-score
  const s20 = closes.slice(-20);
  const bbMid = avg(s20);
  const sd = Math.sqrt(s20.reduce((s, x) => s + (x - bbMid) ** 2, 0) / 20);
  const zScore = sd > 0 ? (price - bbMid) / sd : 0;

  // Simple 14-bar RSI
  let gains = 0, losses = 0;
  for (let i = closes.length - 14; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gains += d; else losses -= d;
  }
  const avgG = gains / 14, avgL = losses / 14;
  const rsi = avgL === 0 ? (avgG === 0 ? 50 : 100) : 100 - 100 / (1 + avgG / avgL);

  // EMAs & slope
  const e20 = emaArr(closes, 20);
  const e50 = emaArr(closes, 50);
  const e200 = emaArr(closes, 200);
  const ema20Now = e20.at(-1), ema20Prev = e20.at(-11) || ema20Now;
  const ema50 = e50.at(-1), ema200 = e200.at(-1);
  const slope = ema20Prev > 0 ? ((ema20Now - ema20Prev) / ema20Prev) * 100 : 0;

  // Rolling 24h VWAP
  const vwSlice = slice.slice(-24);
  let pv = 0, vv = 0;
  for (const b of vwSlice) { const tp = (b.h + b.l + b.c) / 3; pv += tp * b.v; vv += b.v; }
  const vwap = vv > 0 ? pv / vv : price;

  // ATR(14) simple mean
  let trSum = 0;
  for (let i = slice.length - 14; i < slice.length; i++) {
    const b = slice[i], pc = slice[i - 1].c;
    trSum += Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  }
  const atrPct = price > 0 ? (trSum / 14 / price) * 100 : 0;

  // Volume Surge (anti-reset 0.9 carry)
  const prevVols = vols.slice(Math.max(0, vols.length - 21), vols.length - 1);
  const avgVol20 = prevVols.length ? avg(prevVols) : 1;
  const effVol = Math.max(vols.at(-1), (vols.at(-2) ?? vols.at(-1)) * 0.9);
  const volRatio = avgVol20 > 0 ? effVol / avgVol20 : 1;

  // Component scores (0–100)
  const overboughtMR = clamp((zScore - 0.5) * 34, 0, 68) + clamp((rsi - 52) * 1.6, 0, 32);

  let momScore = 30;
  if (ema50 > ema200) momScore += 30;
  if (price > ema50) momScore += 15;
  if (price > vwap) momScore += 10;
  if (slope > 0.5) momScore += clamp(slope * 6, 0, 15);
  momScore = clamp(momScore, 0, 100);

  const volScore = volRatio >= 1
    ? clamp(38 + Math.log2(volRatio) * 38, 35, 100)
    : clamp(volRatio * 38, 5, 38);

  let volRegime;
  if (atrPct >= 0.7 && atrPct <= 3.5) volRegime = clamp(96 - Math.abs(atrPct - 1.9) * 16, 68, 96);
  else if (atrPct < 0.7) volRegime = clamp((atrPct / 0.7) * 65, 10, 65);
  else volRegime = clamp(78 - (atrPct - 3.5) * 10, 20, 78);

  const shortComposite = (overboughtMR * 0.24 + momScore * 0.22 + volScore * 0.22 + volRegime * 0.16) / 0.84;

  return { zScore, rsi, atrPct, volRatio, slope, ema50, ema200, price, vwap, overboughtMR, momScore, volScore, volRegime, shortComposite };
}

function simShort1m(perp1m, startIdx, fMap, fr, slPrice, maxHold = 720) {
  const b0 = perp1m[startIdx]; if (!b0) return null;
  const entry = b0[1] * (1 - fr.entrySlip / 100);
  let sl = slPrice;
  const tp1 = entry * 0.92, tp2 = entry * 0.82;
  let tp1Done = false, exitP = null, fundPct = 0, mae = 0, r12h = 0;
  const end = Math.min(perp1m.length - 1, startIdx + maxHold);
  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const f = fMap.get(b[0]); if (f) fundPct += f * 100 * (tp1Done ? 0.5 : 1);
    const up = ((b[2] - entry) / entry) * 100; if (up > mae) mae = up;
    if (exitP === null) {
      if (b[2] >= sl) exitP = Math.max(sl, b[1]) * (1 + fr.stopSlip / 100);
      else if (b[3] <= tp2) exitP = tp2;
      else if (!tp1Done && b[3] <= tp1) { tp1Done = true; sl = entry; }
    }
    if (j === end) r12h = ((b[4] - entry) / entry) * 100;
  }
  if (exitP === null) exitP = perp1m[end][4] * (1 + fr.entrySlip / 100);
  const gross = tp1Done ? ((entry - tp1) / entry) * 50 + ((entry - exitP) / entry) * 50 : ((entry - exitP) / entry) * 100;
  return { net: gross + fundPct - fr.feeRt, mae, r12h };
}

function simLong1m(perp1m, startIdx, fMap, fr, maxHold = 480) {
  const b0 = perp1m[startIdx]; if (!b0) return null;
  const entry = b0[1] * (1 + fr.entrySlip / 100);
  let sl = entry * 0.95, tp1 = entry * 1.08, tp2 = entry * 1.18;
  let tp1Done = false, exitP = null, fundPct = 0;
  const end = Math.min(perp1m.length - 1, startIdx + maxHold);
  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const f = fMap.get(b[0]); if (f) fundPct -= f * 100 * (tp1Done ? 0.5 : 1);
    if (b[3] <= sl) { exitP = Math.min(sl, b[1]) * (1 - fr.stopSlip / 100); break; }
    if (b[2] >= tp2) { exitP = tp2; break; }
    if (!tp1Done && b[2] >= tp1) { tp1Done = true; sl = entry; }
  }
  if (exitP === null) exitP = perp1m[end][4] * (1 - fr.entrySlip / 100);
  const gross = tp1Done ? ((tp1 - entry) / entry) * 50 + ((exitP - entry) / entry) * 50 : ((exitP - entry) / entry) * 100;
  return { net: gross + fundPct - fr.feeRt };
}

function show(lbl, h1, h2, pred, key = 'r', skey = 's') {
  const a1 = h1.filter(pred), a2 = h2.filter(pred), all = [...a2, ...a1];
  const st = (arr, k) => {
    if (!arr.length) return { n: 0, wr: 0, pf: 0, av: 0 };
    const gw = arr.filter((x) => x[k].net > 0).reduce((s, x) => s + x[k].net, 0);
    const gl = Math.abs(arr.filter((x) => x[k].net <= 0).reduce((s, x) => s + x[k].net, 0));
    return { n: arr.length, wr: (arr.filter((x) => x[k].net > 0).length / arr.length) * 100, pf: gl > 0 ? gw / gl : 99, av: avg(arr.map((x) => x[k].net)) };
  };
  const sa = st(all, key), s1 = st(a1, key), s2 = st(a2, key), ss = st(all, skey);
  if (!sa.n) return console.log(`  ${lbl.padEnd(34)} | n=   0`);
  console.log(`  ${lbl.padEnd(34)} | n=${String(sa.n).padStart(4)} (${String(s1.n).padStart(3)}/${String(s2.n).padStart(3)}) | WR:${sa.wr.toFixed(1)}% | PF:${sa.pf.toFixed(2)} (${s1.pf.toFixed(2)}/${s2.pf.toFixed(2)}) S:${ss.pf.toFixed(2)} (${sa.av>=0?'+':''}${sa.av.toFixed(2)}%)`);
}

function build5mBars(perp1m) {
  const out = [];
  let curTs = -1, o = 0, h = -Infinity, l = Infinity, c = 0, cnt = 0, endIdx = -1;
  for (let i = 0; i < perp1m.length; i++) {
    const b = perp1m[i], b5 = Math.floor(b[0] / BAR5_MS) * BAR5_MS;
    if (b5 !== curTs) {
      if (curTs >= 0 && cnt === 5) out.push({ ts: curTs, o, h, l, c, endIdx });
      curTs = b5; o = b[1]; h = b[2]; l = b[3]; c = b[4]; cnt = 1; endIdx = i;
    } else { if (b[2] > h) h = b[2]; if (b[3] < l) l = b[3]; c = b[4]; cnt++; endIdx = i; }
  }
  if (curTs >= 0 && cnt === 5) out.push({ ts: curTs, o, h, l, c, endIdx });
  return out;
}

async function scan(label, vaultDir, rosterFile, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const allSyms = new Set();
  for (const m of months) for (const s of roster.monthSymbols[m] || []) allSyms.add(s);

  const staticCtx = new Map();
  for (const sym of allSyms) {
    if (sym === 'BTCUSDT') continue;
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m', `${sym}.json`), 'utf8'));
      const fund = JSON.parse(await fs.readFile(path.join(vaultDir, 'funding', `${sym}.json`), 'utf8'));
      const fMap = new Map(); for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
      const hBars = build1hBars(k15);
      const hIdx = new Map(); for (let i = 0; i < hBars.length; i++) hIdx.set(hBars[i].ts, i);
      const qvMap = new Map(); let qs = 0;
      for (let i = 0; i < k15.length; i++) { qs += k15[i][6] || 0; if (i >= 96) qs -= k15[i - 96][6] || 0; if (i >= 95) qvMap.set(k15[i][0], qs); }
      staticCtx.set(sym, { k15, fund, fMap, hBars, hIdx, qvMap });
    } catch {}
  }

  const shorts = [], longs = [];
  for (const mk of months) {
    const [yr, mo] = mk.split('-').map(Number);
    const mStart = Date.UTC(yr, mo - 1, 1), mEnd = Date.UTC(yr, mo, 1) - 60_000;
    const sCands = new Map(), lSyms = new Set();

    for (const sym of roster.monthSymbols[mk] || []) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15, qvMap } = sc;
      let cd = 0;
      for (let i = 100; i < k15.length - 60; i++) {
        const b = k15[i], ts = b[0];
        if (ts < mStart || ts > mEnd) continue;
        if ((qvMap.get(ts) || 0) >= 1e7 && ((b[2] - b[3]) / b[3]) * 100 >= 4.8) lSyms.add(sym);
        if (ts < cd || !roster.rosterByTime[ts]?.includes(sym)) continue;
        const chg24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        if (chg24 < 15) continue;
        let peak24 = -Infinity; for (let j = i - 95; j <= i; j++) if (k15[j][2] > peak24) peak24 = k15[j][2];
        if (((peak24 - b[4]) / peak24) * 100 < 5 || ((peak24 - k15[i - 1][4]) / peak24) * 100 >= 5) continue;
        cd = ts + COOLDOWN_MS;
        if (!sCands.has(sym)) sCands.set(sym, []);
        sCands.get(sym).push({ ts, closeTs: ts + BAR15_MS, peak24 });
      }
    }

    const loadSyms = new Set([...sCands.keys(), ...lSyms]);
    for (const sym of loadSyms) {
      const sc = staticCtx.get(sym);
      let perp1m;
      try { perp1m = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(vaultDir, 'chunks_1m', mk, `${sym}.json.gz`))).toString('utf8')); } catch { continue; }
      const p1Idx = new Map(); for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

      // A. Short -5% @ 15m
      for (const c of sCands.get(sym) || []) {
        const idx0 = p1Idx.get(c.closeTs);
        if (idx0 === undefined || idx0 + 80 >= perp1m.length) continue;
        const p15 = perp1m[idx0 + 14]?.[4];
        if (!p15 || ((c.peak24 - p15) / c.peak24) * 100 < 5) continue;
        const hi = sc.hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
        const kr = hi !== undefined ? scoreKrutons1h(sc.hBars, hi) : null;
        if (!kr) continue;
        const fundPct = getLatestFunding(sc.fund, c.ts) * 100;
        const r5 = simShort1m(perp1m, idx0 + 15, sc.fMap, FR_REAL, perp1m[idx0 + 15][1] * 1.05);
        const s5 = simShort1m(perp1m, idx0 + 15, sc.fMap, FR_STRESS, perp1m[idx0 + 15][1] * 1.05);
        const r8 = simShort1m(perp1m, idx0 + 15, sc.fMap, FR_REAL, perp1m[idx0 + 15][1] * 1.08);
        const s8 = simShort1m(perp1m, idx0 + 15, sc.fMap, FR_STRESS, perp1m[idx0 + 15][1] * 1.08);
        const rP = simShort1m(perp1m, idx0 + 15, sc.fMap, FR_REAL, c.peak24 * 1.005);
        const sP = simShort1m(perp1m, idx0 + 15, sc.fMap, FR_STRESS, c.peak24 * 1.005);
        if (r5 && r8 && rP) shorts.push({ fundPct, kr, r: r5, s: s5, r8, s8, rP, sP });
      }

      // B. Long S2 (5m >= +5% -> 10m > +5% & fund<0 & uWick<=20%)
      if (lSyms.has(sym)) {
        const bars5 = build5mBars(perp1m);
        let cd = 0;
        for (let i = 0; i < bars5.length - 1; i++) {
          const b0 = bars5[i], b1 = bars5[i + 1];
          if (b0.ts < mStart || b0.ts > mEnd || b0.ts < cd) continue;
          if ((sc.qvMap.get(Math.floor(b0.ts / BAR15_MS) * BAR15_MS) || 0) < 1e7) continue;
          if (((b0.c - b0.o) / b0.o) * 100 < 5) continue;
          const tot = ((b1.c - b0.o) / b0.o) * 100;
          if (tot <= 5) continue;
          const hi = Math.max(b0.h, b1.h), lo = Math.min(b0.l, b1.l);
          const uw = ((hi - Math.max(b0.o, b1.c)) / Math.max(1e-9, hi - lo)) * 100;
          const fundPct = getLatestFunding(sc.fund, b1.ts) * 100;
          if (fundPct >= 0 || uw > 20) continue;
          const hiIdx = sc.hIdx.get(Math.floor(b1.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
          const kr = hiIdx !== undefined ? scoreKrutons1h(sc.hBars, hiIdx) : null;
          if (!kr || b1.endIdx + 60 >= perp1m.length) continue;
          const r = simLong1m(perp1m, b1.endIdx + 1, sc.fMap, FR_REAL);
          const s = simLong1m(perp1m, b1.endIdx + 1, sc.fMap, FR_STRESS);
          if (r && s) { cd = b1.ts + COOLDOWN_MS; longs.push({ fundPct, kr, r, s }); }
        }
      }
    }
  }
  console.log(`  [${label}] shorts=${shorts.length} | longsS2=${longs.length}`);
  return { shorts, longs };
}

async function main() {
  const t0 = Date.now();
  console.log('Testing Krutons momTrend / volSurge / volRegime / flipped-OB-MR on 365d 1m data...');
  const h2 = await scan('H2_2025', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await scan('H1_2026', '/tmp/token_scanner_2026_h1', 'roster_h1.json', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);

  console.log(`\n=== 365d KRUTONS FULL COMPONENT TEST (${((Date.now() - t0) / 1000).toFixed(1)}s) ===\n`);

  console.log('--- A. TOP GAINER -5% SHORT (Held 15m) ---');
  show('BASE (no filter, SL+5)',             h1.shorts, h2.shorts, () => true);
  show('volRegime >= 70 (sweet spot ATR)',   h1.shorts, h2.shorts, (e) => e.kr.volRegime >= 70);
  show('volRegime < 70 (dead/chaotic ATR)',  h1.shorts, h2.shorts, (e) => e.kr.volRegime < 70);
  show('volScore >= 70 (volSurge >=1.8x)',   h1.shorts, h2.shorts, (e) => e.kr.volScore >= 70);
  show('volScore < 70',                      h1.shorts, h2.shorts, (e) => e.kr.volScore < 70);
  show('momScore >= 85 (strong uptrend)',    h1.shorts, h2.shorts, (e) => e.kr.momScore >= 85);
  show('momScore < 60 (weaker trend)',       h1.shorts, h2.shorts, (e) => e.kr.momScore < 60);
  show('shortComposite >= 75',               h1.shorts, h2.shorts, (e) => e.kr.shortComposite >= 75);
  show('OB-MR>=70 + fund<0% (SL+5)',         h1.shorts, h2.shorts, (e) => e.kr.overboughtMR >= 70 && e.fundPct < 0, 'r', 's');
  show('OB-MR>=70 + fund<0% (SL+8)',         h1.shorts, h2.shorts, (e) => e.kr.overboughtMR >= 70 && e.fundPct < 0, 'r8', 's8');
  show('OB-MR>=70 + fund<0% (Peak SL)',      h1.shorts, h2.shorts, (e) => e.kr.overboughtMR >= 70 && e.fundPct < 0, 'rP', 'sP');
  show('OB-MR>=70 + -0.05<f<0 (SL+5)',       h1.shorts, h2.shorts, (e) => e.kr.overboughtMR >= 70 && e.fundPct < 0 && e.fundPct > -0.05, 'r', 's');
  show('OB-MR>=70 + f<0 + volReg>=68',       h1.shorts, h2.shorts, (e) => e.kr.overboughtMR >= 70 && e.fundPct < 0 && e.kr.volRegime >= 68, 'rP', 'sP');
  show('OB-MR>=70 + f<0 + volScore>=70',     h1.shorts, h2.shorts, (e) => e.kr.overboughtMR >= 70 && e.fundPct < 0 && e.kr.volScore >= 70, 'rP', 'sP');

  console.log('\n--- B. WALLET S2 (5m>=5% -> 10m>5% + fund<0 + uW<=20%) LONG ---');
  show('S2 BASE (all)',                      h1.longs, h2.longs, () => true);
  show('S2 + volRegime >= 68 (0.7..3.5%)',   h1.longs, h2.longs, (e) => e.kr.volRegime >= 68);
  show('S2 + volRegime < 68 (chaos/dead)',   h1.longs, h2.longs, (e) => e.kr.volRegime < 68);
  show('S2 + volScore >= 70 (vol>=1.8x)',    h1.longs, h2.longs, (e) => e.kr.volScore >= 70);
  show('S2 + volScore < 70',                 h1.longs, h2.longs, (e) => e.kr.volScore < 70);
  show('S2 + momScore >= 70',                h1.longs, h2.longs, (e) => e.kr.momScore >= 70);
  show('S2 + momScore < 70',                 h1.longs, h2.longs, (e) => e.kr.momScore < 70);
}

main().catch((e) => { console.error(e); process.exit(1); });
