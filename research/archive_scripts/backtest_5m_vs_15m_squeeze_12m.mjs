/**
 * 365-Day (H2 2025 + H1 2026) 1-MINUTE Head-to-Head Backtest:
 *   5-Minute Squeeze Surge (5m >= +8% / +6% / +5%) vs 15-Minute Champion (15m >= +8%)
 *   + Objective >= 20-Minute Exhaustion / Momentum-Failure Early Exit Tests
 *
 * Uses REAL 1m OHLCV + taker buy/sell volume from chunks_1m, exact 8h funding settlements,
 * 1h whale/retail metrics, REAL + STRESS friction, and strict H1 2026 vs blind H2 2025 split.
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
function med(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function getLatestFunding(arr, ts) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time <= ts) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans >= 0 ? arr[ans].rate : 0;
}

// Aggregate 1m bars into exact closed 5m bars: { ts, closeTs, o, h, l, c, v, delta, idxEnd1m }
function build5mBars(perp1m) {
  const out = [];
  let curTs = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, d = 0, cnt = 0, lastIdx = -1;
  for (let i = 0; i < perp1m.length; i++) {
    const b = perp1m[i];
    const b5 = Math.floor(b[0] / BAR5_MS) * BAR5_MS;
    if (b5 !== curTs) {
      if (curTs >= 0 && cnt === 5) {
        out.push({ ts: curTs, closeTs: curTs + BAR5_MS, o, h, l, c, v, delta: d, idxEnd1m: lastIdx });
      }
      curTs = b5; o = b[1]; h = b[2]; l = b[3]; c = b[4];
      v = b[5] || 0; d = 2 * (b[6] || 0) - v; cnt = 1; lastIdx = i;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4];
      const bv = b[5] || 0;
      v += bv; d += 2 * (b[6] || 0) - bv;
      cnt++; lastIdx = i;
    }
  }
  if (curTs >= 0 && cnt === 5) {
    out.push({ ts: curTs, closeTs: curTs + BAR5_MS, o, h, l, c, v, delta: d, idxEnd1m: lastIdx });
  }
  return out;
}

function build15mBars(perp1m) {
  const out = [];
  let curTs = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0, d = 0, cnt = 0, lastIdx = -1;
  for (let i = 0; i < perp1m.length; i++) {
    const b = perp1m[i];
    const b15 = Math.floor(b[0] / BAR15_MS) * BAR15_MS;
    if (b15 !== curTs) {
      if (curTs >= 0 && cnt === 15) {
        out.push({ ts: curTs, closeTs: curTs + BAR15_MS, o, h, l, c, v, delta: d, idxEnd1m: lastIdx });
      }
      curTs = b15; o = b[1]; h = b[2]; l = b[3]; c = b[4];
      v = b[5] || 0; d = 2 * (b[6] || 0) - v; cnt = 1; lastIdx = i;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4];
      const bv = b[5] || 0;
      v += bv; d += 2 * (b[6] || 0) - bv;
      cnt++; lastIdx = i;
    }
  }
  if (curTs >= 0 && cnt === 15) {
    out.push({ ts: curTs, closeTs: curTs + BAR15_MS, o, h, l, c, v, delta: d, idxEnd1m: lastIdx });
  }
  return out;
}

// Simulate LONG on exact 1m bars with optional >=20m early-exit rule
// earlyExitMode: 'NONE' | 'EXH_5M_BREAK' | 'EXH_5M_BREAK_GREEN' | 'FAIL_20M_NEG' | 'FAIL_30M_NEG' | 'TRAIL_BE_4PCT'
function simLong1m(perp1m, startIdx, fMap, fr, { slPct = 5, tp1Pct = 8, tp2Pct = 18, earlyExitMode = 'NONE' } = {}) {
  const b0 = perp1m[startIdx];
  if (!b0) return null;
  const entry = b0[1] * (1 + fr.entrySlip / 100);
  let sl = entry * (1 - slPct / 100);
  const tp1 = entry * (1 + tp1Pct / 100);
  const tp2 = entry * (1 + tp2Pct / 100);
  let tp1Done = false, exitP = null, exitReason = 'TIME', fundPct = 0;
  let mfe = 0, mae = 0;

  // Track rolling 5m closed bars from entry for >=20m exhaustion exit
  let cur5Low = Infinity, prev5Low = Infinity, cur5Delta = 0, cur5Open = b0[1], barIn5 = 0;
  let maxHighSinceEntry = entry;

  const end = Math.min(perp1m.length - 1, startIdx + MAX_HOLD_1M);
  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const mins = j - startIdx + 1;
    const fRate = fMap.get(b[0]);
    if (fRate) fundPct -= fRate * 100 * (tp1Done ? 0.5 : 1.0); // LONG pays positive, receives negative

    const up = ((b[2] - entry) / entry) * 100;
    const dn = ((entry - b[3]) / entry) * 100;
    if (up > mfe) mfe = up;
    if (dn > mae) mae = dn;
    if (b[2] > maxHighSinceEntry) maxHighSinceEntry = b[2];

    // Check stops/targets on 1m OHLC (SL conservative first)
    if (exitP === null) {
      if (b[3] <= sl) {
        exitP = Math.min(sl, b[1]) * (1 - fr.stopSlip / 100);
        exitReason = tp1Done ? 'BE' : 'SL';
      } else if (b[2] >= tp2) {
        exitP = tp2;
        exitReason = 'TP2';
      } else if (!tp1Done && b[2] >= tp1) {
        tp1Done = true;
        sl = entry;
      }
    }
    if (exitP !== null) break;

    // 5m bar tracker for >= 20m early-exit rules
    if (barIn5 === 0) { cur5Open = b[1]; cur5Low = b[3]; cur5Delta = 0; }
    else if (b[3] < cur5Low) cur5Low = b[3];
    cur5Delta += 2 * (b[6] || 0) - (b[5] || 0);
    barIn5++;

    if (barIn5 === 5) {
      const closed5Close = b[4];
      const closed5Red = closed5Close < cur5Open;
      const brokePrev5Low = prev5Low < Infinity && closed5Close < prev5Low;
      const negDelta = cur5Delta < 0;

      if (mins >= 20) {
        if (earlyExitMode === 'EXH_5M_BREAK' && closed5Red && brokePrev5Low && negDelta) {
          exitP = closed5Close * (1 - fr.entrySlip / 100);
          exitReason = 'EXH_20M';
          break;
        }
        if (earlyExitMode === 'EXH_5M_BREAK_GREEN' && closed5Red && brokePrev5Low && negDelta && closed5Close > entry) {
          exitP = closed5Close * (1 - fr.entrySlip / 100);
          exitReason = 'EXH_20M_G';
          break;
        }
        if (earlyExitMode === 'FAIL_20M_NEG' && mins === 20 && closed5Close < entry) {
          exitP = closed5Close * (1 - fr.entrySlip / 100);
          exitReason = 'FAIL_20M';
          break;
        }
        if (earlyExitMode === 'FAIL_30M_NEG' && mins === 30 && closed5Close < entry) {
          exitP = closed5Close * (1 - fr.entrySlip / 100);
          exitReason = 'FAIL_30M';
          break;
        }
        if (earlyExitMode === 'TRAIL_BE_4PCT' && !tp1Done && maxHighSinceEntry >= entry * 1.04) {
          sl = Math.max(sl, entry * 1.002);
        }
      }
      prev5Low = cur5Low;
      barIn5 = 0;
    }
  }

  if (exitP === null) exitP = perp1m[end][4] * (1 - fr.entrySlip / 100);
  const gross = tp1Done
    ? ((tp1 - entry) / entry) * 100 * 0.5 + ((exitP - entry) / entry) * 100 * 0.5
    : ((exitP - entry) / entry) * 100;
  return { net: gross + fundPct - fr.feeRt, fundPct, exitReason, mfe, mae };
}

// Portfolio simulator matching Shadow Wallet S ($1k start, 3x lev, max 4 pos, 5% risk cap)
function simPortfolio(trades, netKey = 'real') {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let equity = 1000, peak = 1000, maxDd = 0;
  const open = [];
  let taken = 0;
  const monthPnl = new Map();

  for (const t of sorted) {
    // Release closed positions
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        equity += open[i].pnlUsd;
        if (equity > peak) peak = equity;
        const dd = ((peak - equity) / peak) * 100;
        if (dd > maxDd) maxDd = dd;
        const mk = open[i].mk;
        monthPnl.set(mk, (monthPnl.get(mk) || 0) + open[i].pnlUsd);
        open.splice(i, 1);
      }
    }
    if (open.length >= 4 || equity < 100) continue;
    const margin = Math.min(equity * 0.25, (equity * 0.05) / (0.05 * 3));
    const notional = margin * 3;
    const netPct = t[netKey].net;
    const pnlUsd = notional * (netPct / 100);
    open.push({ exitTs: t.entryTs + 4 * HOUR_MS, pnlUsd, mk: t.mk });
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
      // Precompute 24h quote vol map by 15m ts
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

  const buckets = {
    M15_8_RAW: [], M15_8_S70: [], M15_8_S75: [],
    M5_8_RAW: [],  M5_8_S70: [],  M5_8_S75: [],
    M5_6_RAW: [],  M5_6_S70: [],  M5_6_S75: [],
    M5_5_RAW: [],  M5_5_S70: [],  M5_5_S75: [],
    // Bonus: 5m >= +8% with adjusted 5m impulse bonus (+8% instead of +10%)
    M5_7_S70: [],  M5_7_S75: [],
    // Early-exit variants on M5_6_S70 & M5_8_S70 & M15_8_S70
    M5_6_S70_EXH: [], M5_6_S70_EXHG: [], M5_6_S70_F20: [], M5_6_S70_F30: [], M5_6_S70_TR4: [],
    M5_8_S70_EXH: [], M5_8_S70_EXHG: [], M5_8_S70_F20: [], M5_8_S70_TR4: [],
    M15_8_S70_EXH: [], M15_8_S70_EXHG: [], M15_8_S70_F20: [], M15_8_S70_TR4: []
  };

  let loadedChunks = 0;
  for (const mk of months) {
    const [yr, mo] = mk.split('-').map(Number);
    const mStart = Date.UTC(yr, mo - 1, 1);
    const mEnd = Date.UTC(yr, mo, 1) - 60_000;

    for (const sym of roster.monthSymbols[mk] || []) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15, fund, fMap, metrics, qvMap } = sc;

      // Exact zero-miss pre-filter: any 5m bar >= +5% MUST lie inside a 15m bar with (high-low)/low >= 4.8%
      let hasCandidate = false;
      for (let i = 96; i < k15.length; i++) {
        const b = k15[i], ts = b[0];
        if (ts < mStart) continue;
        if (ts > mEnd) break;
        if ((qvMap.get(ts) || 0) < 10_000_000) continue;
        if (((b[2] - b[3]) / b[3]) * 100 >= 4.8) { hasCandidate = true; break; }
      }
      if (!hasCandidate) continue;

      let perp1m;
      try {
        const gz = await fs.readFile(path.join(vaultDir, 'chunks_1m', mk, `${sym}.json.gz`));
        perp1m = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
        loadedChunks++;
      } catch { continue; }

      const bars5 = build5mBars(perp1m);
      const bars15 = build15mBars(perp1m);

      // Evaluate 15m champion baseline
      let cd15 = 0;
      for (const b of bars15) {
        if (b.ts < mStart || b.ts > mEnd || b.ts < cd15) continue;
        const qv24 = qvMap.get(b.ts) || 0;
        if (qv24 < 10_000_000) continue;
        const ret = ((b.c - b.o) / b.o) * 100;
        if (ret < 8.0) continue;
        const startIdx = b.idxEnd1m + 1;
        if (startIdx + 60 >= perp1m.length) continue;

        const range = Math.max(1e-9, b.h - b.l);
        const upperWickPct = ((b.h - Math.max(b.o, b.c)) / range) * 100;
        const p1h = Math.floor(b.ts / HOUR_MS) * HOUR_MS - HOUR_MS;
        const retailPct = metrics.retail1h?.[p1h] ?? 50;
        const whaleRatio = metrics.whale1h?.[p1h] ?? 1.0;
        const fundingPct = getLatestFunding(fund, b.ts) * 100;
        const { score } = computeSqueezeScore({ ret15: ret, upperWickPct, retailPct, fundingPct, whaleRatio });

        cd15 = b.ts + COOLDOWN_MS;
        const real = simLong1m(perp1m, startIdx, fMap, FR_REAL);
        const stress = simLong1m(perp1m, startIdx, fMap, FR_STRESS);
        if (!real || !stress) continue;
        const ev = { half: label, mk, sym, entryTs: b.closeTs, ret, score, upperWickPct, fundingPct, real, stress };
        buckets.M15_8_RAW.push(ev);
        if (score >= 70) {
          buckets.M15_8_S70.push(ev);
          buckets.M15_8_S70_EXH.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'EXH_5M_BREAK' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'EXH_5M_BREAK' }) });
          buckets.M15_8_S70_EXHG.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'EXH_5M_BREAK_GREEN' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'EXH_5M_BREAK_GREEN' }) });
          buckets.M15_8_S70_F20.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'FAIL_20M_NEG' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'FAIL_20M_NEG' }) });
          buckets.M15_8_S70_TR4.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'TRAIL_BE_4PCT' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'TRAIL_BE_4PCT' }) });
        }
        if (score >= 75) buckets.M15_8_S75.push(ev);
      }

      // Evaluate 5m thresholds independently (each gets its own 12h cooldown)
      const cd5 = { 5: 0, 6: 0, 7: 0, 8: 0 };
      for (const b of bars5) {
        if (b.ts < mStart || b.ts > mEnd) continue;
        const ret = ((b.c - b.o) / b.o) * 100;
        if (ret < 5.0) continue;
        const b15Ts = Math.floor(b.ts / BAR15_MS) * BAR15_MS;
        const qv24 = qvMap.get(b15Ts) || qvMap.get(b15Ts - BAR15_MS) || 0;
        if (qv24 < 10_000_000) continue;
        const startIdx = b.idxEnd1m + 1;
        if (startIdx + 60 >= perp1m.length) continue;

        const range = Math.max(1e-9, b.h - b.l);
        const upperWickPct = ((b.h - Math.max(b.o, b.c)) / range) * 100;
        const p1h = Math.floor(b.ts / HOUR_MS) * HOUR_MS - HOUR_MS;
        const retailPct = metrics.retail1h?.[p1h] ?? 50;
        const whaleRatio = metrics.whale1h?.[p1h] ?? 1.0;
        const fundingPct = getLatestFunding(fund, b.ts) * 100;
        // Use exact same SqueezeScore (ret >= 10% gets +10 bonus)
        const { score } = computeSqueezeScore({ ret15: ret, upperWickPct, retailPct, fundingPct, whaleRatio });

        let realCache = null, stressCache = null;
        const ensureSim = () => {
          if (!realCache) {
            realCache = simLong1m(perp1m, startIdx, fMap, FR_REAL);
            stressCache = simLong1m(perp1m, startIdx, fMap, FR_STRESS);
          }
          return realCache && stressCache;
        };

        for (const thr of [5, 6, 7, 8]) {
          if (ret < thr || b.ts < cd5[thr]) continue;
          if (!ensureSim()) continue;
          cd5[thr] = b.ts + COOLDOWN_MS;
          const ev = { half: label, mk, sym, entryTs: b.closeTs, ret, score, upperWickPct, fundingPct, real: realCache, stress: stressCache };
          if (thr === 5) {
            buckets.M5_5_RAW.push(ev);
            if (score >= 70) buckets.M5_5_S70.push(ev);
            if (score >= 75) buckets.M5_5_S75.push(ev);
          } else if (thr === 6) {
            buckets.M5_6_RAW.push(ev);
            if (score >= 70) {
              buckets.M5_6_S70.push(ev);
              buckets.M5_6_S70_EXH.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'EXH_5M_BREAK' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'EXH_5M_BREAK' }) });
              buckets.M5_6_S70_EXHG.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'EXH_5M_BREAK_GREEN' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'EXH_5M_BREAK_GREEN' }) });
              buckets.M5_6_S70_F20.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'FAIL_20M_NEG' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'FAIL_20M_NEG' }) });
              buckets.M5_6_S70_F30.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'FAIL_30M_NEG' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'FAIL_30M_NEG' }) });
              buckets.M5_6_S70_TR4.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'TRAIL_BE_4PCT' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'TRAIL_BE_4PCT' }) });
            }
            if (score >= 75) buckets.M5_6_S75.push(ev);
          } else if (thr === 7) {
            if (score >= 70) buckets.M5_7_S70.push(ev);
            if (score >= 75) buckets.M5_7_S75.push(ev);
          } else if (thr === 8) {
            buckets.M5_8_RAW.push(ev);
            if (score >= 70) {
              buckets.M5_8_S70.push(ev);
              buckets.M5_8_S70_EXH.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'EXH_5M_BREAK' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'EXH_5M_BREAK' }) });
              buckets.M5_8_S70_EXHG.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'EXH_5M_BREAK_GREEN' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'EXH_5M_BREAK_GREEN' }) });
              buckets.M5_8_S70_F20.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'FAIL_20M_NEG' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'FAIL_20M_NEG' }) });
              buckets.M5_8_S70_TR4.push({ ...ev, real: simLong1m(perp1m, startIdx, fMap, FR_REAL, { earlyExitMode: 'TRAIL_BE_4PCT' }), stress: simLong1m(perp1m, startIdx, fMap, FR_STRESS, { earlyExitMode: 'TRAIL_BE_4PCT' }) });
            }
            if (score >= 75) buckets.M5_8_S75.push(ev);
          }
        }
      }
    }
  }
  console.log(`  [${label}] loaded ${loadedChunks} monthly 1m chunks`);
  return buckets;
}

function stats(arr) {
  if (!arr.length) return { n: 0, wr: 0, pf: 0, spf: 0, av: 0, mfe: 0, mae: 0 };
  const r = arr.map((e) => e.real);
  const s = arr.map((e) => e.stress);
  const wr = (r.filter((x) => x.net > 0).length / r.length) * 100;
  const gw = r.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
  const gl = Math.abs(r.filter((x) => x.net <= 0).reduce((a, x) => a + x.net, 0));
  const pf = gl > 0 ? gw / gl : 99;
  const sgw = s.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
  const sgl = Math.abs(s.filter((x) => x.net <= 0).reduce((a, x) => a + x.net, 0));
  const spf = sgl > 0 ? sgw / sgl : 99;
  return { n: r.length, wr, pf, spf, av: avg(r.map((x) => x.net)), mfe: med(r.map((x) => x.mfe)), mae: med(r.map((x) => x.mae)) };
}

function printRow(lbl, h1Arr, h2Arr) {
  const all = [...h2Arr, ...h1Arr];
  const sa = stats(all), s1 = stats(h1Arr), s2 = stats(h2Arr);
  const pR = simPortfolio(all, 'real');
  const pS = simPortfolio(all, 'stress');
  console.log(
    `  ${lbl.padEnd(22)} | n=${String(sa.n).padStart(4)} (H1:${String(s1.n).padStart(3)} H2:${String(s2.n).padStart(3)}) | WR:${sa.wr.toFixed(1)}% | PF:${sa.pf.toFixed(2)} (H1:${s1.pf.toFixed(2)} H2:${s2.pf.toFixed(2)}) S-PF:${sa.spf.toFixed(2)} | Port:${pR.roiPct>=0?'+':''}${pR.roiPct.toFixed(0)}% (S:${pS.roiPct>=0?'+':''}${pS.roiPct.toFixed(0)}%) DD:${pR.maxDd.toFixed(1)}% ${pR.posMonths}/${pR.totalMonths}+mo`
  );
}

async function main() {
  const t0 = Date.now();
  console.log('Running 365-day 1m head-to-head: 5m Squeeze Surge vs 15m Champion + >=20m early exits...');
  const h2 = await scanHalf('H2_2025', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await scanHalf('H1_2026', '/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);

  console.log(`\n=== 365-DAY 1m HEAD-TO-HEAD: 5m vs 15m SQUEEZE SURGE (${((Date.now() - t0) / 1000).toFixed(1)}s) ===\n`);

  console.log('--- 1. 15m CHAMPION BASELINE vs 5m THRESHOLDS (SL-5% / TP1+8%->BE / TP2+18% / 8h) ---');
  for (const [lbl, k] of [
    ['15m >= +8% RAW',      'M15_8_RAW'],
    ['15m >= +8% Score>=70','M15_8_S70'],
    ['15m >= +8% Score>=75','M15_8_S75'],
    ['5m  >= +8% RAW',      'M5_8_RAW'],
    ['5m  >= +8% Score>=70','M5_8_S70'],
    ['5m  >= +8% Score>=75','M5_8_S75'],
    ['5m  >= +7% Score>=70','M5_7_S70'],
    ['5m  >= +7% Score>=75','M5_7_S75'],
    ['5m  >= +6% RAW',      'M5_6_RAW'],
    ['5m  >= +6% Score>=70','M5_6_S70'],
    ['5m  >= +6% Score>=75','M5_6_S75'],
    ['5m  >= +5% RAW',      'M5_5_RAW'],
    ['5m  >= +5% Score>=70','M5_5_S70'],
    ['5m  >= +5% Score>=75','M5_5_S75']
  ]) {
    printRow(lbl, h1[k], h2[k]);
  }

  console.log('\n--- 2. >= 20-MINUTE EARLY EXIT / EXHAUSTION TESTS (Score >= 70) ---');
  for (const [lbl, k] of [
    ['15m+8 VANILLA',       'M15_8_S70'],
    ['15m+8 20m 5mBreak',   'M15_8_S70_EXH'],
    ['15m+8 20m 5mBrkGrn',  'M15_8_S70_EXHG'],
    ['15m+8 20m Fail<0',    'M15_8_S70_F20'],
    ['15m+8 BE @ +4% MFE',  'M15_8_S70_TR4'],
    ['5m+8  VANILLA',       'M5_8_S70'],
    ['5m+8  20m 5mBreak',   'M5_8_S70_EXH'],
    ['5m+8  20m 5mBrkGrn',  'M5_8_S70_EXHG'],
    ['5m+8  20m Fail<0',    'M5_8_S70_F20'],
    ['5m+8  BE @ +4% MFE',  'M5_8_S70_TR4'],
    ['5m+6  VANILLA',       'M5_6_S70'],
    ['5m+6  20m 5mBreak',   'M5_6_S70_EXH'],
    ['5m+6  20m 5mBrkGrn',  'M5_6_S70_EXHG'],
    ['5m+6  20m Fail<0',    'M5_6_S70_F20'],
    ['5m+6  30m Fail<0',    'M5_6_S70_F30'],
    ['5m+6  BE @ +4% MFE',  'M5_6_S70_TR4']
  ]) {
    printRow(lbl, h1[k], h2[k]);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
