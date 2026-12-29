/**
 * 365-Day (H1 2026 train | H2 2025 blind) 1m Optimizer for:
 *   "5m >= +5% watchlist -> if 15m > +5% LONG, if <= +2% ignore"
 *
 * Tests 4 concrete structural optimizations (avoiding overfitting via strict H1 vs H2 split):
 *   1. Follow-through hold quality (15m close >= 5m close — didn't fade back!)
 *   2. Higher 15m confirmation threshold (>5% vs >7% vs >8% vs >10%)
 *   3. Earlier confirmation (+5m = 10m total vs +10m = 15m total vs +15m = 20m total)
 *   4. Filter combos (SqueezeScore >= 70/75, fund < 0%, uWick <= 20%, retail <= 45%, flush-bounce vs normal)
 *   5. Objective exits: Vanilla vs 20m 5mBreak vs 20m 5mBreak (green) vs BE @ +4% MFE
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeSqueezeScore } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/strategies/squeezeSurge15m.js';

const HOUR_MS = 3_600_000;
const BAR5_MS = 300_000;
const BAR15_MS = 900_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const MAX_HOLD_1M = 480; // 8h
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

function getLatestFunding(arr, ts) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time <= ts) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans >= 0 ? arr[ans].rate : 0;
}

function build5mBars(perp1m) {
  const out = [];
  let curTs = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, cnt = 0, endIdx = -1;
  for (let i = 0; i < perp1m.length; i++) {
    const b = perp1m[i];
    const b5 = Math.floor(b[0] / BAR5_MS) * BAR5_MS;
    if (b5 !== curTs) {
      if (curTs >= 0 && cnt === 5) out.push({ ts: curTs, closeTs: curTs + BAR5_MS, o, h, l, c, v, endIdx });
      curTs = b5; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; cnt = 1; endIdx = i;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0; cnt++; endIdx = i;
    }
  }
  if (curTs >= 0 && cnt === 5) out.push({ ts: curTs, closeTs: curTs + BAR5_MS, o, h, l, c, v, endIdx });
  return out;
}

function simLong1m(perp1m, startIdx, fMap, fr, { slPct = 5, tp1Pct = 8, tp2Pct = 18, earlyExit = 'NONE' } = {}) {
  const b0 = perp1m[startIdx];
  if (!b0) return null;
  const entry = b0[1] * (1 + fr.entrySlip / 100);
  let sl = entry * (1 - slPct / 100);
  const tp1 = entry * (1 + tp1Pct / 100);
  const tp2 = entry * (1 + tp2Pct / 100);
  let tp1Done = false, exitP = null, fundPct = 0;
  let exitTs = perp1m[Math.min(perp1m.length - 1, startIdx + MAX_HOLD_1M)][0];
  let cur5Open = b0[1], cur5Low = b0[3], prev5Low = Infinity, cur5Delta = 0, barIn5 = 0;
  let maxH = entry;

  const end = Math.min(perp1m.length - 1, startIdx + MAX_HOLD_1M);
  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const mins = j - startIdx + 1;
    const fRate = fMap.get(b[0]);
    if (fRate) fundPct -= fRate * 100 * (tp1Done ? 0.5 : 1.0);
    if (b[2] > maxH) maxH = b[2];

    if (b[3] <= sl) { exitP = Math.min(sl, b[1]) * (1 - fr.stopSlip / 100); exitTs = b[0]; break; }
    if (b[2] >= tp2) { exitP = tp2; exitTs = b[0]; break; }
    if (!tp1Done && b[2] >= tp1) { tp1Done = true; sl = entry; }

    if (barIn5 === 0) { cur5Open = b[1]; cur5Low = b[3]; cur5Delta = 0; }
    else if (b[3] < cur5Low) cur5Low = b[3];
    cur5Delta += 2 * (b[6] || 0) - (b[5] || 0);
    barIn5++;

    if (barIn5 === 5) {
      if (mins >= 20) {
        if (earlyExit === 'EXH_20M' && b[4] < cur5Open && prev5Low < Infinity && b[4] < prev5Low && cur5Delta < 0) {
          exitP = b[4] * (1 - fr.entrySlip / 100); exitTs = b[0]; break;
        }
        if (earlyExit === 'EXH_20M_G' && b[4] < cur5Open && prev5Low < Infinity && b[4] < prev5Low && cur5Delta < 0 && b[4] > entry) {
          exitP = b[4] * (1 - fr.entrySlip / 100); exitTs = b[0]; break;
        }
        if (earlyExit === 'BE4' && !tp1Done && maxH >= entry * 1.04) {
          sl = Math.max(sl, entry * 1.002);
        }
      }
      prev5Low = cur5Low;
      barIn5 = 0;
    }
  }
  if (exitP === null) { exitP = perp1m[end][4] * (1 - fr.entrySlip / 100); exitTs = perp1m[end][0]; }
  const gross = tp1Done
    ? ((tp1 - entry) / entry) * 100 * 0.5 + ((exitP - entry) / entry) * 100 * 0.5
    : ((exitP - entry) / entry) * 100;
  return { net: gross + fundPct - fr.feeRt, exitTs };
}

function simPortfolio(trades, key = 'rV') {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = 1000, peak = 1000, dd = 0;
  const open = [], mp = new Map();
  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnl;
        if (eq > peak) peak = eq;
        const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
        mp.set(open[i].mk, (mp.get(open[i].mk) || 0) + open[i].pnl);
        open.splice(i, 1);
      }
    }
    if (open.length >= 4 || eq < 100) continue;
    const margin = Math.min(eq * 0.25, (eq * 0.05) / (0.05 * 3));
    open.push({ exitTs: t[key].exitTs, pnl: margin * 3 * (t[key].net / 100), mk: t.mk });
  }
  for (const o of open) {
    eq += o.pnl; if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
    mp.set(o.mk, (mp.get(o.mk) || 0) + o.pnl);
  }
  return { roi: ((eq - 1000) / 1000) * 100, dd, pm: [...mp.values()].filter((v) => v > 0).length, tm: mp.size };
}

function stats(arr, key = 'rV', skey = 'sV') {
  if (!arr.length) return { n: 0, wr: 0, pf: 0, spf: 0 };
  const r = arr.map((e) => e[key]), s = arr.map((e) => e[skey]);
  const wr = (r.filter((x) => x.net > 0).length / r.length) * 100;
  const gw = r.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
  const gl = Math.abs(r.filter((x) => x.net <= 0).reduce((a, x) => a + x.net, 0));
  const sgw = s.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
  const sgl = Math.abs(s.filter((x) => x.net <= 0).reduce((a, x) => a + x.net, 0));
  return { n: r.length, wr, pf: gl > 0 ? gw / gl : 99, spf: sgl > 0 ? sgw / sgl : 99 };
}

async function collect(label, vaultDir, rosterFile, metricsDir, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const allSyms = new Set();
  for (const m of months) for (const s of roster.monthSymbols[m] || []) allSyms.add(s);

  const staticCtx = new Map();
  for (const sym of allSyms) {
    if (sym === 'BTCUSDT') continue;
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m', `${sym}.json`), 'utf8'));
      const fund = JSON.parse(await fs.readFile(path.join(vaultDir, 'funding', `${sym}.json`), 'utf8'));
      const metrics = JSON.parse(await fs.readFile(path.join(vaultDir, metricsDir, `${sym}.json`), 'utf8'));
      const fMap = new Map();
      for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
      const qvMap = new Map(); let qSum = 0;
      for (let i = 0; i < k15.length; i++) {
        qSum += k15[i][6] || 0; if (i >= 96) qSum -= k15[i - 96][6] || 0;
        if (i >= 95) qvMap.set(k15[i][0], qSum);
      }
      staticCtx.set(sym, { k15, fund, fMap, metrics, qvMap });
    } catch { continue; }
  }

  // Collect ALL 5m>=+5% events with composite features at lag=+1 (10m total), lag=+2 (15m total), lag=+3 (20m total)
  const evByLag = { 1: [], 2: [], 3: [] };
  for (const mk of months) {
    const [yr, mo] = mk.split('-').map(Number);
    const mStart = Date.UTC(yr, mo - 1, 1), mEnd = Date.UTC(yr, mo, 1) - 60_000;
    for (const sym of roster.monthSymbols[mk] || []) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15, fund, fMap, metrics, qvMap } = sc;
      let hasC = false;
      for (let i = 96; i < k15.length; i++) {
        const b = k15[i], ts = b[0];
        if (ts < mStart) continue; if (ts > mEnd) break;
        if ((qvMap.get(ts) || 0) >= 1e7 && ((b[2] - b[3]) / b[3]) * 100 >= 4.8) { hasC = true; break; }
      }
      if (!hasC) continue;

      let perp1m;
      try {
        perp1m = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(vaultDir, 'chunks_1m', mk, `${sym}.json.gz`))).toString('utf8'));
      } catch { continue; }

      const bars5 = build5mBars(perp1m);
      const cd = { 1: 0, 2: 0, 3: 0 };

      for (let i = 12; i < bars5.length - 4; i++) {
        const b0 = bars5[i];
        if (b0.ts < mStart || b0.ts > mEnd) continue;
        const b15Ts = Math.floor(b0.ts / BAR15_MS) * BAR15_MS;
        if ((qvMap.get(b15Ts) || qvMap.get(b15Ts - BAR15_MS) || 0) < 1e7) continue;
        const ret5 = ((b0.c - b0.o) / b0.o) * 100;
        if (ret5 < 5.0) continue;

        const uw5 = ((b0.h - Math.max(b0.o, b0.c)) / Math.max(1e-9, b0.h - b0.l)) * 100;
        const prior1hRet = ((b0.o - bars5[i - 12].o) / bars5[i - 12].o) * 100;

        for (const lag of [1, 2, 3]) {
          if (b0.ts < cd[lag]) continue;
          const bEnd = bars5[i + lag];
          if (!bEnd || bEnd.ts - b0.ts !== lag * BAR5_MS) continue;
          const totalRet = ((bEnd.c - b0.o) / b0.o) * 100;
          if (totalRet <= 4.0) continue; // only simulate candidates >= +4% to keep fast
          const startIdx = bEnd.endIdx + 1;
          if (startIdx + 60 >= perp1m.length) continue;

          let hi = -Infinity, lo = Infinity;
          for (let j = i; j <= i + lag; j++) {
            if (bars5[j].h > hi) hi = bars5[j].h;
            if (bars5[j].l < lo) lo = bars5[j].l;
          }
          const uwTot = ((hi - Math.max(b0.o, bEnd.c)) / Math.max(1e-9, hi - lo)) * 100;
          const heldSpike = bEnd.c >= b0.c * 0.995; // didn't fade below 5m spike close!
          const extended = bEnd.c >= b0.c * 1.02;  // pushed another +2% above spike close!
          const p1h = Math.floor(bEnd.ts / HOUR_MS) * HOUR_MS - HOUR_MS;
          const retailPct = metrics.retail1h?.[p1h] ?? 50;
          const whaleRatio = metrics.whale1h?.[p1h] ?? 1.0;
          const fundingPct = getLatestFunding(fund, bEnd.ts) * 100;
          const { score } = computeSqueezeScore({ ret15: totalRet, upperWickPct: uwTot, retailPct, fundingPct, whaleRatio });

          const rV = simLong1m(perp1m, startIdx, fMap, FR_REAL);
          const sV = simLong1m(perp1m, startIdx, fMap, FR_STRESS);
          const rE = simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExit: 'EXH_20M' });
          const sE = simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExit: 'EXH_20M' });
          const rEG = simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExit: 'EXH_20M_G' });
          const sEG = simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExit: 'EXH_20M_G' });
          const rB4 = simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExit: 'BE4' });
          const sB4 = simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExit: 'BE4' });
          if (!rV || !sV) continue;

          cd[lag] = bEnd.ts + COOLDOWN_MS;
          evByLag[lag].push({
            half: label, mk, sym, entryTs: bEnd.closeTs,
            ret5, totalRet, uw5, uwTot, heldSpike, extended, prior1hRet,
            retailPct, whaleRatio, fundingPct, score,
            rV, sV, rE, sE, rEG, sEG, rB4, sB4
          });
        }
      }
    }
  }
  console.log(`  [${label}] lag1(10m)=${evByLag[1].length} | lag2(15m)=${evByLag[2].length} | lag3(20m)=${evByLag[3].length}`);
  return evByLag;
}

function show(lbl, h1, h2, pred, key = 'rV', skey = 'sV') {
  const a1 = h1.filter(pred), a2 = h2.filter(pred), all = [...a2, ...a1];
  const sa = stats(all, key, skey), s1 = stats(a1, key, skey), s2 = stats(a2, key, skey);
  const pR = simPortfolio(all, key), pS = simPortfolio(all, skey);
  console.log(
    `  ${lbl.padEnd(32)} | n=${String(sa.n).padStart(4)} (${String(s1.n).padStart(3)}/${String(s2.n).padStart(3)}) | WR:${sa.wr.toFixed(1)}% | PF:${sa.pf.toFixed(2)} (${s1.pf.toFixed(2)}/${s2.pf.toFixed(2)}) S:${sa.spf.toFixed(2)} | Port:${pR.roi>=0?'+':''}${pR.roi.toFixed(0)}% (S:${pS.roi>=0?'+':''}${pS.roi.toFixed(0)}%) DD:${pR.dd.toFixed(1)}% ${pR.pm}/${pR.tm}+mo`
  );
}

async function main() {
  const t0 = Date.now();
  console.log('Running 365d optimizer for 5m >= +5% -> 15m confirmation formula...');
  const h2 = await collect('H2_2025', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await collect('H1_2026', '/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  console.log(`\nLoaded in ${((Date.now() - t0) / 1000).toFixed(1)}s. Comparing (H1 2026 / blind H2 2025):\n`);

  console.log('--- 1. CONFIRMATION TIMING (10m vs 15m vs 20m total window, totalRet > 5%) ---');
  show('10m total (>5%) RAW',            h1[1], h2[1], (e) => e.totalRet > 5);
  show('15m total (>5%) RAW',            h1[2], h2[2], (e) => e.totalRet > 5);
  show('20m total (>5%) RAW',            h1[3], h2[3], (e) => e.totalRet > 5);
  show('10m total (>5%) + Score>=70',    h1[1], h2[1], (e) => e.totalRet > 5 && e.score >= 70);
  show('15m total (>5%) + Score>=70',    h1[2], h2[2], (e) => e.totalRet > 5 && e.score >= 70);
  show('20m total (>5%) + Score>=70',    h1[3], h2[3], (e) => e.totalRet > 5 && e.score >= 70);

  console.log('\n--- 2. CONFIRMATION THRESHOLD & HOLD QUALITY (15m total window) ---');
  show('15m > +5% (baseline)',           h1[2], h2[2], (e) => e.totalRet > 5);
  show('15m > +5% + held >= 5m close',   h1[2], h2[2], (e) => e.totalRet > 5 && e.heldSpike);
  show('15m > +5% + pushed +2% past 5m', h1[2], h2[2], (e) => e.totalRet > 5 && e.extended);
  show('15m > +7%',                      h1[2], h2[2], (e) => e.totalRet > 7);
  show('15m > +8%',                      h1[2], h2[2], (e) => e.totalRet > 8);
  show('15m > +10%',                     h1[2], h2[2], (e) => e.totalRet > 10);
  show('15m > +5% + uWick <= 20%',       h1[2], h2[2], (e) => e.totalRet > 5 && e.uwTot <= 20);
  show('15m > +5% + fund < 0%',          h1[2], h2[2], (e) => e.totalRet > 5 && e.fundingPct < 0);
  show('15m > +5% + retail <= 45%',      h1[2], h2[2], (e) => e.totalRet > 5 && e.retailPct <= 45);
  show('15m > +5% + whale >= 1.2',       h1[2], h2[2], (e) => e.totalRet > 5 && e.whaleRatio >= 1.2);
  show('15m > +5% + fund<0 & uW<=20%',   h1[2], h2[2], (e) => e.totalRet > 5 && e.fundingPct < 0 && e.uwTot <= 20);
  show('15m > +5% + S>=70 & held5m',     h1[2], h2[2], (e) => e.totalRet > 5 && e.score >= 70 && e.heldSpike);
  show('15m > +5% + S>=70 & uW<=20%',    h1[2], h2[2], (e) => e.totalRet > 5 && e.score >= 70 && e.uwTot <= 20);
  show('15m > +5% + S>=70 & fund<0%',    h1[2], h2[2], (e) => e.totalRet > 5 && e.score >= 70 && e.fundingPct < 0);
  show('15m > +8% + S>=70 & uW<=20%',    h1[2], h2[2], (e) => e.totalRet > 8 && e.score >= 70 && e.uwTot <= 20);

  console.log('\n--- 3. TWO SEPARATE REGIMES: NORMAL BREAKOUT vs FLUSH V-BOUNCE (15m > +5%) ---');
  show('FLUSH (1h<=-8%) RAW',             h1[2], h2[2], (e) => e.totalRet > 5 && e.prior1hRet <= -8);
  show('FLUSH (1h<=-8%) + held 5m',       h1[2], h2[2], (e) => e.totalRet > 5 && e.prior1hRet <= -8 && e.heldSpike);
  show('FLUSH (1h<=-8%) + uW<=20%',       h1[2], h2[2], (e) => e.totalRet > 5 && e.prior1hRet <= -8 && e.uwTot <= 20);
  show('FLUSH (1h<=-8%) + S>=70',         h1[2], h2[2], (e) => e.totalRet > 5 && e.prior1hRet <= -8 && e.score >= 70);
  show('NORMAL (1h>-8%) + fund<0 & uW<=20',h1[2],h2[2], (e) => e.totalRet > 5 && e.prior1hRet > -8 && e.fundingPct < 0 && e.uwTot <= 20);
  show('NORMAL (1h>-8%) + >8% & S>=70',   h1[2], h2[2], (e) => e.totalRet > 8 && e.prior1hRet > -8 && e.score >= 70);
  show('NORMAL (1h>-8%) + >8% + f<0&uW20',h1[2], h2[2], (e) => e.totalRet > 8 && e.prior1hRet > -8 && e.fundingPct < 0 && e.uwTot <= 20);

  console.log('\n--- 4. BEST COMBO x EXITS (Vanilla vs 20m 5mBreak vs 20mBreakG vs BE@+4%) ---');
  const best = (e) => e.totalRet > 5 && e.score >= 70 && e.heldSpike;
  show('BEST[S>=70+held5m] Vanilla',     h1[2], h2[2], best, 'rV', 'sV');
  show('BEST[S>=70+held5m] 20mBreak',    h1[2], h2[2], best, 'rE', 'sE');
  show('BEST[S>=70+held5m] 20mBreakG',   h1[2], h2[2], best, 'rEG', 'sEG');
  show('BEST[S>=70+held5m] BE@+4%',      h1[2], h2[2], best, 'rB4', 'sB4');

  const best2 = (e) => e.totalRet > 5 && e.fundingPct < 0 && e.uwTot <= 20;
  show('BEST[f<0+uW<=20] Vanilla',       h1[2], h2[2], best2, 'rV', 'sV');
  show('BEST[f<0+uW<=20] 20mBreak',      h1[2], h2[2], best2, 'rE', 'sE');
  show('BEST[f<0+uW<=20] 20mBreakG',     h1[2], h2[2], best2, 'rEG', 'sEG');
  show('BEST[f<0+uW<=20] BE@+4%',        h1[2], h2[2], best2, 'rB4', 'sB4');

  const best3 = (e) => e.totalRet > 8 && e.score >= 70 && e.uwTot <= 20;
  show('BEST[>8+S>=70+uW20] Vanilla',    h1[2], h2[2], best3, 'rV', 'sV');
  show('BEST[>8+S>=70+uW20] 20mBreak',   h1[2], h2[2], best3, 'rE', 'sE');
  show('BEST[>8+S>=70+uW20] 20mBreakG',  h1[2], h2[2], best3, 'rEG', 'sEG');
  show('BEST[>8+S>=70+uW20] BE@+4%',     h1[2], h2[2], best3, 'rB4', 'sB4');

  const best10 = (e) => e.totalRet > 5 && e.fundingPct < 0 && e.uwTot <= 20;
  show('10m[f<0+uW<=20] Vanilla',        h1[1], h2[1], best10, 'rV', 'sV');
  show('10m[f<0+uW<=20] 20mBreak',       h1[1], h2[1], best10, 'rE', 'sE');
  show('10m[S>=70+held5m] 20mBreak',     h1[1], h2[1], (e) => e.totalRet > 5 && e.score >= 70 && e.heldSpike, 'rE', 'sE');
}

main().catch((e) => { console.error(e); process.exit(1); });
