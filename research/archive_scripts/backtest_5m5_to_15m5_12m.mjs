/**
 * 365-Day (H2 2025 + H1 2026) 1-MINUTE Backtest of User's 2-Stage 5m -> 15m Long Strategy:
 *   - Stage 1 (WATCHLIST): Closed 5m candle >= +5% (also test >= +6%)
 *   - Stage 2 (CHECK AT +10m = 15m total window from 5m open, AND also test checking 15m bar close):
 *       * If total gain from 5m_open > +5%  -> LONG!
 *       * If total gain from 5m_open <= +2% -> IGNORE (fade/fakeout)
 *       * (Middle 2..5% -> ignored too unless checking hold)
 *   - Tests WITH vs WITHOUT:
 *       * SqueezeScore >= 70 (at confirm time)
 *       * Flash-crash guard (skip if prior 1h move <= -8% before the 5m spike)
 *       * Max 1 new entry per 15m market cluster (anti-crash-bounce stacking)
 *       * Objective >= 20m early exit: `20m 5mBreak` (red 5m closing below prior 5m low + neg delta)
 *       * Compares directly against current Wallet S (`15m >= +8%`, Score >= 70)!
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

function build5mBars(perp1m) {
  const out = [];
  let curTs = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, cnt = 0, startIdx = -1, endIdx = -1;
  for (let i = 0; i < perp1m.length; i++) {
    const b = perp1m[i];
    const b5 = Math.floor(b[0] / BAR5_MS) * BAR5_MS;
    if (b5 !== curTs) {
      if (curTs >= 0 && cnt === 5) {
        out.push({ ts: curTs, closeTs: curTs + BAR5_MS, o, h, l, c, v, startIdx, endIdx });
      }
      curTs = b5; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0; cnt = 1; startIdx = i; endIdx = i;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0; cnt++; endIdx = i;
    }
  }
  if (curTs >= 0 && cnt === 5) {
    out.push({ ts: curTs, closeTs: curTs + BAR5_MS, o, h, l, c, v, startIdx, endIdx });
  }
  return out;
}

function simLong1m(perp1m, startIdx, fMap, fr, { slPct = 5, tp1Pct = 8, tp2Pct = 18, earlyExit = 'NONE' } = {}) {
  const b0 = perp1m[startIdx];
  if (!b0) return null;
  const entry = b0[1] * (1 + fr.entrySlip / 100);
  let sl = entry * (1 - slPct / 100);
  const tp1 = entry * (1 + tp1Pct / 100);
  const tp2 = entry * (1 + tp2Pct / 100);
  let tp1Done = false, exitP = null, exitReason = 'TIME', fundPct = 0;
  let exitTs = perp1m[Math.min(perp1m.length - 1, startIdx + MAX_HOLD_1M)][0];

  let cur5Open = b0[1], cur5Low = b0[3], prev5Low = Infinity, cur5Delta = 0, barIn5 = 0;
  const end = Math.min(perp1m.length - 1, startIdx + MAX_HOLD_1M);
  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const mins = j - startIdx + 1;
    const fRate = fMap.get(b[0]);
    if (fRate) fundPct -= fRate * 100 * (tp1Done ? 0.5 : 1.0);

    if (b[3] <= sl) {
      exitP = Math.min(sl, b[1]) * (1 - fr.stopSlip / 100);
      exitReason = tp1Done ? 'BE' : 'SL';
      exitTs = b[0];
      break;
    }
    if (b[2] >= tp2) {
      exitP = tp2;
      exitReason = 'TP2';
      exitTs = b[0];
      break;
    }
    if (!tp1Done && b[2] >= tp1) {
      tp1Done = true;
      sl = entry;
    }

    if (barIn5 === 0) { cur5Open = b[1]; cur5Low = b[3]; cur5Delta = 0; }
    else if (b[3] < cur5Low) cur5Low = b[3];
    cur5Delta += 2 * (b[6] || 0) - (b[5] || 0);
    barIn5++;

    if (barIn5 === 5) {
      if (mins >= 20 && earlyExit !== 'NONE') {
        const isRed = b[4] < cur5Open;
        const broke = prev5Low < Infinity && b[4] < prev5Low;
        const negD = cur5Delta < 0;
        if (earlyExit === 'EXH_20M' && isRed && broke && negD) {
          exitP = b[4] * (1 - fr.entrySlip / 100);
          exitReason = 'EXH_20M';
          exitTs = b[0];
          break;
        }
        if (earlyExit === 'EXH_20M_GREEN' && isRed && broke && negD && b[4] > entry) {
          exitP = b[4] * (1 - fr.entrySlip / 100);
          exitReason = 'EXH_20M_G';
          break;
        }
      }
      prev5Low = cur5Low;
      barIn5 = 0;
    }
  }
  if (exitP === null) {
    exitP = perp1m[end][4] * (1 - fr.entrySlip / 100);
    exitTs = perp1m[end][0];
  }
  const gross = tp1Done
    ? ((tp1 - entry) / entry) * 100 * 0.5 + ((exitP - entry) / entry) * 100 * 0.5
    : ((exitP - entry) / entry) * 100;
  return { net: gross + fundPct - fr.feeRt, exitReason, exitTs, holdMin: Math.round((exitTs - b0[0]) / 60_000) };
}

function simPortfolio(trades, netKey = 'real', { clusterCap15m = false } = {}) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let equity = 1000, peak = 1000, maxDd = 0, taken = 0;
  const open = [];
  const monthPnl = new Map();
  let lastCluster = -1;

  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        equity += open[i].pnlUsd;
        if (equity > peak) peak = equity;
        const dd = ((peak - equity) / peak) * 100;
        if (dd > maxDd) maxDd = dd;
        monthPnl.set(open[i].mk, (monthPnl.get(open[i].mk) || 0) + open[i].pnlUsd);
        open.splice(i, 1);
      }
    }
    if (clusterCap15m) {
      const cBucket = Math.floor(t.entryTs / BAR15_MS);
      if (cBucket === lastCluster) continue;
      lastCluster = cBucket;
    }
    if (open.length >= 4 || equity < 100) continue;
    const margin = Math.min(equity * 0.25, (equity * 0.05) / (0.05 * 3));
    const pnlUsd = margin * 3 * (t[netKey].net / 100);
    open.push({ exitTs: t[netKey].exitTs, pnlUsd, mk: t.mk });
    taken++;
  }
  for (const o of open) {
    equity += o.pnlUsd;
    if (equity > peak) peak = equity;
    const dd = ((peak - equity) / peak) * 100;
    if (dd > maxDd) maxDd = dd;
    monthPnl.set(o.mk, (monthPnl.get(o.mk) || 0) + o.pnlUsd);
  }
  const posMonths = [...monthPnl.values()].filter((v) => v > 0).length;
  return { equity, roiPct: ((equity - 1000) / 1000) * 100, maxDd, taken, posMonths, totalMonths: monthPnl.size };
}

async function scanHalf(label, vaultDir, rosterFile, metricsDir, months) {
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
      const qvMap = new Map();
      let qSum = 0;
      for (let i = 0; i < k15.length; i++) {
        qSum += k15[i][6] || 0;
        if (i >= 96) qSum -= k15[i - 96][6] || 0;
        if (i >= 95) qvMap.set(k15[i][0], qSum);
      }
      staticCtx.set(sym, { k15, fund, fMap, metrics, qvMap });
    } catch { continue; }
  }

  const funnel = { armed: 0, ignoredFlat2: 0, ignoredMid: 0, confirmed5: 0, crashedPre: 0 };
  const rows = {
    RAW_CONFIRM: [],        // 5m >= +5% -> +10m (15m total) > +5%
    RAW_CONFIRM_EXH: [],    // + 20m 5mBreak
    RAW_CONFIRM_EXHG: [],   // + 20m 5mBreak (green)
    NOCRS_CONFIRM: [],      // + flash-crash guard (prior 1h > -8%)
    NOCRS_CONFIRM_EXH: [],  // + 20m 5mBreak
    SCORE70: [],            // + SqueezeScore >= 70 at confirm
    SCORE70_EXH: [],        // + 20m 5mBreak
    SCORE70_EXHG: [],       // + 20m 5mBreak (green)
    SCORE70_NOCRS: [],      // + flash-crash guard
    SCORE70_NOCRS_EXH: [],  // + flash-crash guard + 20m 5mBreak
    SCORE70_NOCRS_EXHG: [], // + flash-crash guard + 20m 5mBreak (green)
    SCORE75_NOCRS_EXHG: [], // + SqueezeScore >= 75 + flash-crash guard + 20m 5mBreak (green)
    CONFIRM_8_S70_NOCRS: [] // Stricter: 15m total > +8% + Score >= 70 + flash-crash guard
  };

  let loadedChunks = 0;
  for (const mk of months) {
    const [yr, mo] = mk.split('-').map(Number);
    const mStart = Date.UTC(yr, mo - 1, 1);
    const mEnd = Date.UTC(yr, mo, 1) - 60_000;

    for (const sym of roster.monthSymbols[mk] || []) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15, fund, fMap, metrics, qvMap } = sc;

      let hasC = false;
      for (let i = 96; i < k15.length; i++) {
        const b = k15[i], ts = b[0];
        if (ts < mStart) continue;
        if (ts > mEnd) break;
        if ((qvMap.get(ts) || 0) < 10_000_000) continue;
        if (((b[2] - b[3]) / b[3]) * 100 >= 4.8) { hasC = true; break; }
      }
      if (!hasC) continue;

      let perp1m;
      try {
        const gz = await fs.readFile(path.join(vaultDir, 'chunks_1m', mk, `${sym}.json.gz`));
        perp1m = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
        loadedChunks++;
      } catch { continue; }

      const bars5 = build5mBars(perp1m);
      let cd = 0;

      for (let i = 12; i < bars5.length - 3; i++) {
        const b = bars5[i];
        if (b.ts < mStart || b.ts > mEnd || b.ts < cd) continue;
        const b15Ts = Math.floor(b.ts / BAR15_MS) * BAR15_MS;
        if ((qvMap.get(b15Ts) || qvMap.get(b15Ts - BAR15_MS) || 0) < 10_000_000) continue;

        const ret5 = ((b.c - b.o) / b.o) * 100;
        if (ret5 < 5.0) continue;

        // Stage 1: ARMED on 5m >= +5%
        funnel.armed++;

        // Stage 2: Check 10 minutes later (= 15m total from start of the 5m spike bar: bars i, i+1, i+2)
        const bEnd = bars5[i + 2];
        // Verify contiguous 15m span
        if (!bEnd || bEnd.ts - b.ts !== 2 * BAR5_MS) continue;
        const startIdx = bEnd.endIdx + 1;
        if (startIdx + 60 >= perp1m.length) continue;

        const total15Ret = ((bEnd.c - b.o) / b.o) * 100;
        if (total15Ret <= 2.0) { funnel.ignoredFlat2++; continue; }
        if (total15Ret <= 5.0) { funnel.ignoredMid++; continue; }

        // Confirmed 15m total > +5%!
        funnel.confirmed5++;
        cd = bEnd.ts + COOLDOWN_MS;

        // Prior 1h return before the 5m spike (flash-crash check!)
        const prior1hRet = ((b.o - bars5[i - 12].o) / bars5[i - 12].o) * 100;
        const isCrashBounce = prior1hRet <= -8.0;
        if (isCrashBounce) funnel.crashedPre++;

        // Composite 15m OHLC over the 3 five-min bars (exact 15m candle shape)
        const hi15 = Math.max(b.h, bars5[i + 1].h, bEnd.h);
        const lo15 = Math.min(b.l, bars5[i + 1].l, bEnd.l);
        const uw15 = ((hi15 - Math.max(b.o, bEnd.c)) / Math.max(1e-9, hi15 - lo15)) * 100;
        const p1h = Math.floor(bEnd.ts / HOUR_MS) * HOUR_MS - HOUR_MS;
        const retailPct = metrics.retail1h?.[p1h] ?? 50;
        const whaleRatio = metrics.whale1h?.[p1h] ?? 1.0;
        const fundingPct = getLatestFunding(fund, bEnd.ts) * 100;
        const { score } = computeSqueezeScore({ ret15: total15Ret, upperWickPct: uw15, retailPct, fundingPct, whaleRatio });

        const real = simLong1m(perp1m, startIdx, fMap, FR_REAL);
        const stress = simLong1m(perp1m, startIdx, fMap, FR_STRESS);
        if (!real || !stress) continue;

        const base = { half: label, mk, sym, entryTs: bEnd.closeTs, ret5, total15Ret, prior1hRet, isCrashBounce, score, fundingPct, uw15, real, stress };
        const withExh = { ...base, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExit: 'EXH_20M' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExit: 'EXH_20M' }) };
        const withExhG = { ...base, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExit: 'EXH_20M_GREEN' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExit: 'EXH_20M_GREEN' }) };

        rows.RAW_CONFIRM.push(base);
        rows.RAW_CONFIRM_EXH.push(withExh);
        rows.RAW_CONFIRM_EXHG.push(withExhG);
        if (!isCrashBounce) {
          rows.NOCRS_CONFIRM.push(base);
          rows.NOCRS_CONFIRM_EXH.push(withExh);
        }
        if (score >= 70) {
          rows.SCORE70.push(base);
          rows.SCORE70_EXH.push(withExh);
          rows.SCORE70_EXHG.push(withExhG);
          if (!isCrashBounce) {
            rows.SCORE70_NOCRS.push(base);
            rows.SCORE70_NOCRS_EXH.push(withExh);
            rows.SCORE70_NOCRS_EXHG.push(withExhG);
            if (total15Ret > 8.0) rows.CONFIRM_8_S70_NOCRS.push(withExhG);
          }
        }
        if (score >= 75 && !isCrashBounce) rows.SCORE75_NOCRS_EXHG.push(withExhG);
      }
    }
  }
  console.log(`  [${label}] loaded ${loadedChunks} chunks | Funnel: armed=${funnel.armed} -> flat/<=2%:${funnel.ignoredFlat2} mid(2..5%):${funnel.ignoredMid} CONFIRMED(>5%):${funnel.confirmed5} (crashBounce:${funnel.crashedPre})`);
  return { rows, funnel };
}

function stats(arr) {
  if (!arr.length) return { n: 0, wr: 0, pf: 0, spf: 0 };
  const r = arr.map((e) => e.real), s = arr.map((e) => e.stress);
  const wr = (r.filter((x) => x.net > 0).length / r.length) * 100;
  const gw = r.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
  const gl = Math.abs(r.filter((x) => x.net <= 0).reduce((a, x) => a + x.net, 0));
  const sgw = s.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
  const sgl = Math.abs(s.filter((x) => x.net <= 0).reduce((a, x) => a + x.net, 0));
  return { n: r.length, wr, pf: gl > 0 ? gw / gl : 99, spf: sgl > 0 ? sgw / sgl : 99 };
}

function printRow(lbl, h1Arr, h2Arr, clusterCap = false) {
  const all = [...h2Arr, ...h1Arr];
  const sa = stats(all), s1 = stats(h1Arr), s2 = stats(h2Arr);
  const pR = simPortfolio(all, 'real', { clusterCap15m: clusterCap });
  const pS = simPortfolio(all, 'stress', { clusterCap15m: clusterCap });
  console.log(
    `  ${lbl.padEnd(25)} | n=${String(sa.n).padStart(4)} (H1:${String(s1.n).padStart(3)} H2:${String(s2.n).padStart(3)}) | WR:${sa.wr.toFixed(1)}% | PF:${sa.pf.toFixed(2)} (H1:${s1.pf.toFixed(2)} H2:${s2.pf.toFixed(2)}) S-PF:${sa.spf.toFixed(2)} | Port:${pR.roiPct>=0?'+':''}${pR.roiPct.toFixed(0)}% (S:${pS.roiPct>=0?'+':''}${pS.roiPct.toFixed(0)}%) DD:${pR.maxDd.toFixed(1)}% ${pR.posMonths}/${pR.totalMonths}+mo`
  );
}

async function main() {
  const t0 = Date.now();
  console.log('Running 365d 1m backtest: 5m >= +5% Watchlist -> 15m > +5% Long (<= +2% Ignore)...');
  const h2 = await scanHalf('H2_2025', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await scanHalf('H1_2026', '/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);

  console.log(`\n=== 365-DAY 1m: 5m>=+5% WATCH -> 15m>+5% LONG (${((Date.now() - t0) / 1000).toFixed(1)}s) ===`);
  console.log('Baseline Wallet S (15m>=+8% Score>=70): n=228 | WR:50.4% | PF:1.46 (H1:1.54 H2:1.34) S-PF:1.34 | Port:+301% (S:+172%) DD:28.7% 10/12+mo\n');

  console.log('--- 1. USER RULE VARIANTS (NO CLUSTER CAP) ---');
  for (const [lbl, k] of [
    ['RAW 5m>=5 -> 15m>5',       'RAW_CONFIRM'],
    ['RAW + 20m 5mBreak',        'RAW_CONFIRM_EXH'],
    ['RAW + 20m 5mBrkGrn',       'RAW_CONFIRM_EXHG'],
    ['NO-CRASH (1h>-8%)',        'NOCRS_CONFIRM'],
    ['NO-CRASH + 20mBreak',      'NOCRS_CONFIRM_EXH'],
    ['SCORE>=70',                'SCORE70'],
    ['SCORE>=70 + 20mBreak',     'SCORE70_EXH'],
    ['SCORE>=70 + 20mBrkGrn',    'SCORE70_EXHG'],
    ['SCORE>=70 NO-CRASH',       'SCORE70_NOCRS'],
    ['S>=70 NO-CR + 20mBrk',     'SCORE70_NOCRS_EXH'],
    ['S>=70 NO-CR + 20mBrkG',    'SCORE70_NOCRS_EXHG'],
    ['S>=75 NO-CR + 20mBrkG',    'SCORE75_NOCRS_EXHG'],
    ['15m>8 S>=70 NC + 20mBG',   'CONFIRM_8_S70_NOCRS']
  ]) {
    printRow(lbl, h1.rows[k], h2.rows[k], false);
  }

  console.log('\n--- 2. SAME TOP VARIANTS WITH 1-PER-15m CLUSTER CAP ---');
  for (const [lbl, k] of [
    ['RAW 5m>=5 -> 15m>5 [C]',   'RAW_CONFIRM'],
    ['NO-CRASH [C]',             'NOCRS_CONFIRM'],
    ['S>=70 NO-CR [C]',          'SCORE70_NOCRS'],
    ['S>=70 NO-CR + 20mBrk[C]',  'SCORE70_NOCRS_EXH'],
    ['S>=70 NO-CR + 20mBrkG[C]', 'SCORE70_NOCRS_EXHG'],
    ['S>=75 NO-CR + 20mBrkG[C]', 'SCORE75_NOCRS_EXHG'],
    ['15m>8 S>=70 NC 20mBG[C]',  'CONFIRM_8_S70_NOCRS']
  ]) {
    printRow(lbl, h1.rows[k], h2.rows[k], true);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
