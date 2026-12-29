/**
 * 365-Day (H2 2025 + H1 2026) 1-MINUTE Backtest of:
 *   "When top gainer drops 5% off peak -> confirm breakdown for 5m / 10m / 15m;
 *    if reclaimed or MR < 70 don't short; if MR >= 70 & still >= 5% below peak -> SHORT"
 *
 * Tests Krutons `meanReversion` formula (exact port from user's prompt — other repo untouched):
 *   - Branch 1 (oversold):  zPart = clamp((-z - 0.5)*34, 0, 68) + rsiPart = clamp((48 - rsi)*1.6, 0, 32)
 *   - Branch 2 (momentum):  peaks 78 at z=+1.3; penalizes >+2.3
 *   - Branch 3 (no hint):   max(clamp((-z - 0.4)*35, 0, 95), (0.5<=z<=2.2 ? 60+(2.2-|z-1.3|)*12 : 25))
 *   - Branch 1 FLIPPED (overbought SHORT version): zPart = clamp((z - 0.5)*34, 0, 68) + rsiPart = clamp((rsi - 52)*1.6, 0, 32)
 *
 * Computed on 1h candles (matching Krutons `computeIndicators`: 20-bar BB z-score + 14-bar simple-avg RSI),
 * PLUS a 15m-candle check for comparison.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const HOUR_MS = 3_600_000;
const BAR5_MS = 300_000;
const BAR15_MS = 900_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const MAX_HOLD_1M = 720; // 12h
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

// Exact Krutons computeIndicators (20-bar BB population std dev z-score + 14-bar simple-avg RSI)
function computeKrutonsInd(closes) {
  if (closes.length < 25) return null;
  const price = closes.at(-1);
  const s20 = closes.slice(-20);
  const bbMiddle = s20.reduce((a, b) => a + b, 0) / 20;
  let vSum = 0;
  for (let i = 0; i < 20; i++) vSum += (s20[i] - bbMiddle) ** 2;
  const sd = Math.sqrt(vSum / 20);
  const zScore = sd > 0 ? (price - bbMiddle) / sd : 0;

  let gains = 0, losses = 0;
  const start = closes.length - 14;
  for (let i = start; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gains += d;
    else losses -= d;
  }
  const avgGain = gains / 14;
  const avgLoss = losses / 14;
  const rsi = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  return { zScore, rsi };
}

function krutonsMR(ind) {
  if (!ind) return { b1: 0, b2: 0, b3: 0, b1Short: 0 };
  const z = ind.zScore, rsi = ind.rsi;

  // Branch 1 (exact oversold-dip mode)
  const b1 = clamp((-z - 0.5) * 34, 0, 68) + clamp((48 - rsi) * 1.6, 0, 32);

  // Branch 2 (exact momentum_breakout anti-chasing mode)
  let b2;
  if (z >= 0.4 && z <= 2.3) b2 = 78 - Math.abs(z - 1.3) * 12;
  else if (z > 2.3) b2 = clamp(70 - (z - 2.3) * 35, 10, 65);
  else b2 = clamp(45 + z * 20, 15, 65);

  // Branch 3 (exact no-hint mode)
  const downStretch = clamp((-z - 0.4) * 35, 0, 95);
  const upLaunch = z >= 0.5 && z <= 2.2 ? 60 + (2.2 - Math.abs(z - 1.3)) * 12 : 25;
  const b3 = Math.max(downStretch, upLaunch);

  // Branch 1 FLIPPED for SHORTS (overbought reversion)
  const b1Short = clamp((z - 0.5) * 34, 0, 68) + clamp((rsi - 52) * 1.6, 0, 32);

  return { b1, b2, b3, b1Short };
}

function buildHourlyCloses(k15) {
  const out = []; // { ts (hour open), close }
  let curH = -1, lastC = 0;
  for (let i = 0; i < k15.length; i++) {
    const h = Math.floor(k15[i][0] / HOUR_MS) * HOUR_MS;
    if (h !== curH) {
      if (curH >= 0) out.push({ ts: curH, close: lastC });
      curH = h;
    }
    lastC = k15[i][4];
  }
  if (curH >= 0) out.push({ ts: curH, close: lastC });
  return out;
}

function simShort1m(perp1m, startIdx, fMap, fr, { slPrice, tp1Pct = 8, tp2Pct = 18 } = {}) {
  const b0 = perp1m[startIdx];
  if (!b0) return null;
  const entry = b0[1] * (1 - fr.entrySlip / 100);
  let sl = slPrice;
  const tp1 = entry * (1 - tp1Pct / 100);
  const tp2 = entry * (1 - tp2Pct / 100);
  let tp1Done = false, exitP = null, fundPct = 0;
  let mae = 0, mfe = 0, r12h = 0;
  const end = Math.min(perp1m.length - 1, startIdx + MAX_HOLD_1M);

  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const fRate = fMap.get(b[0]);
    if (fRate) fundPct += fRate * 100 * (tp1Done ? 0.5 : 1.0); // SHORT receives pos, pays neg

    const up = ((b[2] - entry) / entry) * 100;
    const dn = ((entry - b[3]) / entry) * 100;
    if (up > mae) mae = up;
    if (dn > mfe) mfe = dn;

    if (exitP === null) {
      if (b[2] >= sl) { exitP = Math.max(sl, b[1]) * (1 + fr.stopSlip / 100); }
      else if (b[3] <= tp2) { exitP = tp2; }
      else if (!tp1Done && b[3] <= tp1) { tp1Done = true; sl = entry; }
    }
    if (j === end) r12h = ((b[4] - entry) / entry) * 100;
  }
  if (exitP === null) exitP = perp1m[end][4] * (1 + fr.entrySlip / 100);
  const gross = tp1Done
    ? ((entry - tp1) / entry) * 100 * 0.5 + ((entry - exitP) / entry) * 100 * 0.5
    : ((entry - exitP) / entry) * 100;
  return { net: gross + fundPct - fr.feeRt, fundPct, mae, mfe, r12h };
}

function summarize(arr, key = 's5', skey = 's5S') {
  if (!arr.length) return { n: 0, wr: 0, pf: 0, spf: 0, av: 0, low12: 0, mae: 0 };
  const r = arr.map((e) => e[key]);
  const s = arr.map((e) => e[skey]);
  const wr = (r.filter((x) => x.net > 0).length / r.length) * 100;
  const gw = r.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
  const gl = Math.abs(r.filter((x) => x.net <= 0).reduce((a, x) => a + x.net, 0));
  const sgw = s.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
  const sgl = Math.abs(s.filter((x) => x.net <= 0).reduce((a, x) => a + x.net, 0));
  const low12 = (r.filter((x) => x.r12h < 0).length / r.length) * 100;
  const maes = r.map((x) => x.mae).sort((a, b) => a - b);
  return {
    n: r.length,
    wr,
    pf: gl > 0 ? gw / gl : 99,
    spf: sgl > 0 ? sgw / sgl : 99,
    av: avg(r.map((x) => x.net)),
    low12,
    mae: maes[Math.floor(maes.length / 2)] || 0
  };
}

function row(lbl, h1, h2, pred, key = 's5', skey = 's5S') {
  const a1 = h1.filter(pred), a2 = h2.filter(pred), all = [...a2, ...a1];
  const sa = summarize(all, key, skey), s1 = summarize(a1, key, skey), s2 = summarize(a2, key, skey);
  if (!sa.n) return console.log(`  ${lbl.padEnd(32)} | n=   0`);
  console.log(
    `  ${lbl.padEnd(32)} | n=${String(sa.n).padStart(4)} (${String(s1.n).padStart(3)}/${String(s2.n).padStart(3)}) | <0@12:${sa.low12.toFixed(1)}% | MAE:${sa.mae.toFixed(1)}% | WR:${sa.wr.toFixed(1)}% | PF:${sa.pf.toFixed(2)} (${s1.pf.toFixed(2)}/${s2.pf.toFixed(2)}) S:${sa.spf.toFixed(2)} (${sa.av>=0?'+':''}${sa.av.toFixed(2)}%)`
  );
}

async function scanHalf(label, vaultDir, rosterFile, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const allSyms = new Set();
  for (const m of months) for (const s of roster.monthSymbols[m] || []) allSyms.add(s);

  const staticCtx = new Map();
  for (const sym of allSyms) {
    if (sym === 'BTCUSDT') continue;
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m', `${sym}.json`), 'utf8'));
      const fund = JSON.parse(await fs.readFile(path.join(vaultDir, 'funding', `${sym}.json`), 'utf8'));
      const fMap = new Map();
      for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
      const hBars = buildHourlyCloses(k15);
      const hIdxByTs = new Map();
      for (let i = 0; i < hBars.length; i++) hIdxByTs.set(hBars[i].ts, i);
      staticCtx.set(sym, { k15, fund, fMap, hBars, hIdxByTs });
    } catch { continue; }
  }

  const events = [];
  const funnel = { dropped5: 0, reclaimed5: 0, reclaimed10: 0, reclaimed15: 0, held5: 0, held10: 0, held15: 0 };
  let chunks = 0;

  for (const mk of months) {
    const [yr, mo] = mk.split('-').map(Number);
    const mStart = Date.UTC(yr, mo - 1, 1), mEnd = Date.UTC(yr, mo, 1) - 60_000;

    // Pre-collect candidate timestamps on 15m (top gainer 24h >= +15% dropping >= 5% from 24h peak)
    const candsBySym = new Map();
    for (const sym of roster.monthSymbols[mk] || []) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15 } = sc;
      let cd = 0;

      for (let i = 100; i < k15.length - 60; i++) {
        const b = k15[i], ts = b[0];
        if (ts < mStart || ts > mEnd || ts < cd) continue;
        const top18 = roster.rosterByTime[ts];
        if (!top18 || !top18.includes(sym)) continue;

        const chg24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        if (chg24 < 15) continue;

        let peak24 = -Infinity;
        for (let j = i - 95; j <= i; j++) if (k15[j][2] > peak24) peak24 = k15[j][2];
        const dd = ((peak24 - b[4]) / peak24) * 100;
        if (dd < 5.0) continue;

        // First bar hitting >= 5% drop off 24h peak (check previous bar wasn't already >=5%)
        const prevDd = ((peak24 - k15[i - 1][4]) / peak24) * 100;
        if (prevDd >= 5.0) continue;

        cd = ts + COOLDOWN_MS;
        if (!candsBySym.has(sym)) candsBySym.set(sym, []);
        candsBySym.get(sym).push({ sym, mk, ts, closeTs: ts + BAR15_MS, i15: i, peak24, chg24 });
      }
    }

    for (const [sym, cands] of candsBySym.entries()) {
      const sc = staticCtx.get(sym);
      let perp1m;
      try {
        perp1m = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(vaultDir, 'chunks_1m', mk, `${sym}.json.gz`))).toString('utf8'));
        chunks++;
      } catch { continue; }
      const p1Idx = new Map();
      for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

      for (const c of cands) {
        const idx0 = p1Idx.get(c.closeTs);
        if (idx0 === undefined || idx0 + 80 >= perp1m.length) continue;
        funnel.dropped5++;

        // Exact 5m / 10m / 15m breakdown confirmation on REAL 1m closes
        const p5 = perp1m[idx0 + 4]?.[4];
        const p10 = perp1m[idx0 + 9]?.[4];
        const p15 = perp1m[idx0 + 14]?.[4];
        if (!p5 || !p10 || !p15) continue;

        const dd5 = ((c.peak24 - p5) / c.peak24) * 100;
        const dd10 = ((c.peak24 - p10) / c.peak24) * 100;
        const dd15 = ((c.peak24 - p15) / c.peak24) * 100;

        if (dd5 >= 5.0) funnel.held5++; else funnel.reclaimed5++;
        if (dd10 >= 5.0) funnel.held10++; else funnel.reclaimed10++;
        if (dd15 >= 5.0) funnel.held15++; else funnel.reclaimed15++;

        // Compute Krutons 1h indicators (strictly completed 1h bars prior to confirm!)
        const hTs = Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS;
        const hIdx = sc.hIdxByTs.get(hTs);
        if (hIdx === undefined || hIdx < 25) continue;
        const hCloses = sc.hBars.slice(hIdx - 24, hIdx + 1).map((x) => x.close);
        hCloses.push(p15); // current live close
        const ind1h = computeKrutonsInd(hCloses.slice(-25));
        const kr1h = krutonsMR(ind1h);

        // Also compute Krutons on 15m candles (exact same BB20 z + simple RSI14)
        const c15Closes = sc.k15.slice(c.i15 - 24, c.i15 + 1).map((x) => x[4]);
        const ind15m = computeKrutonsInd(c15Closes);
        const kr15 = krutonsMR(ind15m);

        const fundPct = getLatestFunding(sc.fund, c.ts) * 100;

        // Simulate SHORT at +5m, +10m, +15m (SL+5% / TP1-8%->BE / TP2-18% / 12h)
        // Plus Peak Stop (SL = peak24 * 1.005) at +15m!
        const mkSim = (idx, sl) => [
          simShort1m(perp1m, idx, sc.fMap, FR_REAL, { slPrice: sl }),
          simShort1m(perp1m, idx, sc.fMap, FR_STRESS, { slPrice: sl })
        ];
        const [s5, s5S] = mkSim(idx0 + 5, perp1m[idx0 + 5][1] * 1.05);
        const [s10, s10S] = mkSim(idx0 + 10, perp1m[idx0 + 10][1] * 1.05);
        const [s15, s15S] = mkSim(idx0 + 15, perp1m[idx0 + 15][1] * 1.05);
        const [s15P, s15PS] = mkSim(idx0 + 15, c.peak24 * 1.005);
        if (!s5 || !s10 || !s15 || !s15P) continue;

        events.push({
          half: label, sym: c.sym, mk: c.mk, chg24: c.chg24, fundPct,
          dd5, dd10, dd15,
          held5: dd5 >= 5.0, held10: dd10 >= 5.0, held15: dd15 >= 5.0,
          z1h: ind1h?.zScore ?? 0, rsi1h: ind1h?.rsi ?? 50,
          kr1h, kr15,
          s5, s5S, s10, s10S, s15, s15S, s15P, s15PS
        });
      }
    }
  }
  console.log(`  [${label}] chunks=${chunks} | dropped5=${funnel.dropped5} | held5=${funnel.held5} held10=${funnel.held10} held15=${funnel.held15} (reclaimed15=${funnel.reclaimed15})`);
  return events;
}

async function main() {
  const t0 = Date.now();
  console.log('Running 365d 1m backtest: Top gainer -5% drop (5m/10m/15m confirm) + Krutons meanReversion...');
  const h2 = await scanHalf('H2_2025', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await scanHalf('H1_2026', '/tmp/token_scanner_2026_h1', 'roster_h1.json', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);

  console.log(`\n=== 365-DAY 1m: TOP GAINER -5% DROP + KRUTONS MR (${((Date.now() - t0) / 1000).toFixed(1)}s) ===`);
  console.log('Legend: (H1/H2) = train/blind split | S = STRESS PF | SL+5% / TP1-8%->BE / TP2-18% / 12h\n');

  console.log('--- 1. CONFIRMATION DURATION (NO MR GATE, SL+5%) ---');
  row('Held -5% after 5m',              h1, h2, (e) => e.held5, 's5', 's5S');
  row('Held -5% after 10m',             h1, h2, (e) => e.held10, 's10', 's10S');
  row('Held -5% after 15m',             h1, h2, (e) => e.held15, 's15', 's15S');
  row('Held -5% after 15m (Peak SL)',   h1, h2, (e) => e.held15, 's15P', 's15PS');

  console.log('\n--- 2. KRUTONS 1H meanReversion >= 70 (ON HELD -5% @ 15m, SL+5%) ---');
  row('Branch 3 (no hint) >= 70',       h1, h2, (e) => e.held15 && e.kr1h.b3 >= 70, 's15', 's15S');
  row('  B3>=70 & z > 0 (upLaunch)',    h1, h2, (e) => e.held15 && e.kr1h.b3 >= 70 && e.z1h > 0, 's15', 's15S');
  row('  B3>=70 & z < 0 (downStretch)', h1, h2, (e) => e.held15 && e.kr1h.b3 >= 70 && e.z1h < 0, 's15', 's15S');
  row('Branch 3 < 70 (skipped)',        h1, h2, (e) => e.held15 && e.kr1h.b3 < 70, 's15', 's15S');
  row('Branch 2 (momentum) >= 70',      h1, h2, (e) => e.held15 && e.kr1h.b2 >= 70, 's15', 's15S');
  row('Branch 1 (oversold) >= 70',      h1, h2, (e) => e.held15 && e.kr1h.b1 >= 70, 's15', 's15S');
  row('FLIPPED B1 (overbought) >= 70',  h1, h2, (e) => e.held15 && e.kr1h.b1Short >= 70, 's15', 's15S');

  console.log('\n--- 3. KRUTONS 15M meanReversion >= 70 (ON HELD -5% @ 15m, SL+5%) ---');
  row('15m B3 (no hint) >= 70',         h1, h2, (e) => e.held15 && e.kr15.b3 >= 70, 's15', 's15S');
  row('15m B2 (momentum) >= 70',        h1, h2, (e) => e.held15 && e.kr15.b2 >= 70, 's15', 's15S');
  row('15m B1 (oversold) >= 70',        h1, h2, (e) => e.held15 && e.kr15.b1 >= 70, 's15', 's15S');
  row('15m FLIPPED B1 (OB) >= 70',      h1, h2, (e) => e.held15 && e.kr15.b1Short >= 70, 's15', 's15S');

  console.log('\n--- 4. FUNDING SPLIT ON HELD -5% @ 15m (CHECK SQUEEZE TRAP!) ---');
  row('Held -5%@15m + fund >= 0%',      h1, h2, (e) => e.held15 && e.fundPct >= 0, 's15', 's15S');
  row('Held -5%@15m + fund < 0%',       h1, h2, (e) => e.held15 && e.fundPct < 0, 's15', 's15S');
  row('Held -5%@15m + B3>=70 & f>=0%',  h1, h2, (e) => e.held15 && e.kr1h.b3 >= 70 && e.fundPct >= 0, 's15', 's15S');
  row('Held -5%@15m + B3>=70 & f<0%',   h1, h2, (e) => e.held15 && e.kr1h.b3 >= 70 && e.fundPct < 0, 's15', 's15S');
  row('Held -5%@15m + FLIP-B1>=70 f>=0',h1, h2, (e) => e.held15 && e.kr1h.b1Short >= 70 && e.fundPct >= 0, 's15', 's15S');
  row('Held -5%@15m + FLIP-B1>=70 f<0', h1, h2, (e) => e.held15 && e.kr1h.b1Short >= 70 && e.fundPct < 0, 's15', 's15S');
  row('Held -5%@15m + -0.05<fund<0%',   h1, h2, (e) => e.held15 && e.fundPct < 0 && e.fundPct > -0.05, 's15', 's15S');
  row('Held -5%@15m + fund <= -0.05%',  h1, h2, (e) => e.held15 && e.fundPct <= -0.05, 's15', 's15S');
}

main().catch((e) => { console.error(e); process.exit(1); });
