/**
 * DIAGNOSTIC AUTOPSY: SMART_FULL_15M vs DUMB_STATIC_15M on Dormant +8% 15m Retest (Full 2026)
 *
 * - SOLELY STRONG_LONG (H2 2025 100% SEALED).
 * - Measures exact MFE/MAE, pullback depth after +4%/+8%/+12%, timing, taker flow,
 *   and trade-by-trade delta between SMART_FULL_15M and DUMB_STATIC_15M.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { DEFAULT_SMART_EXIT_CFG, initSmartLongState, stepSmartLongExit } from './smartLongExitEngine.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const COOLDOWN_MS = 12 * HOUR_MS;
const FR = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const SL_PCT = 5.0;

function computeTakerWindowPct(bars, endIdx, lookback) {
  const start = Math.max(0, endIdx - lookback + 1);
  let net = 0, tot = 0;
  for (let i = start; i <= endIdx; i++) {
    const b = bars[i]; if (!b || b[5] <= 0) continue;
    net += b[6] - Math.max(0, b[5] - b[6]); tot += b[5];
  }
  return tot > 0 ? (net / tot) * 100 : 0;
}
function applyAdverseFill(price, slipPct, isEntry) {
  const mult = slipPct / 100;
  return isEntry ? price * (1 + mult) : price * (1 - mult);
}
function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function pct(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}
function avg(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

async function main() {
  const t0 = Date.now();
  const h1Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_2026_h1/roster_h1.json', 'utf8'));
  const q3Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_90d_oos/roster_oos.json', 'utf8'));
  const q4Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_90d/roster_90d.json', 'utf8'));

  const segments = [
    {
      name: 'H1_2026', gzipped: true,
      k15Dir: '/tmp/token_scanner_2026_h1/klines15m',
      fundDir: '/tmp/token_scanner_2026_h1/funding',
      chunks: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'].map((mo, i) => ({
        label: mo,
        start: Date.UTC(2026, i, 1),
        end: i === 5 ? h1Roster.endTs : Date.UTC(2026, i + 1, 1) - 60_000,
        dir: `/tmp/token_scanner_2026_h1/chunks_1m/${mo}`,
        syms: h1Roster.monthSymbols[mo]
      }))
    },
    {
      name: 'Q3_BULL', gzipped: false,
      k15Dir: '/tmp/token_scanner_90d_oos/klines15m',
      fundDir: '/tmp/token_scanner_90d_oos/funding',
      chunks: [0, 1, 2].map((i) => ({
        label: `Q3-M${i + 1}`,
        start: q3Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q3Roster.endTs + 14 * 60_000 : q3Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `/tmp/token_scanner_90d_oos/chunks_1m/c${i + 1}`,
        syms: q3Roster.chunkSymbols[i] || []
      }))
    },
    {
      name: 'Q4_BEAR', gzipped: false,
      k15Dir: '/tmp/token_scanner_90d/klines15m',
      fundDir: '/tmp/token_scanner_90d/funding',
      chunks: [0, 1, 2].map((i) => ({
        label: `Q4-M${i + 1}`,
        start: q4Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q4Roster.endTs + 14 * 60_000 : q4Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `/tmp/token_scanner_90d/chunks_v2/c${i + 1}`,
        syms: q4Roster.chunkSymbols[i] || []
      }))
    }
  ];

  // Collect all independent +8% 15m retest trade paths (12h per-symbol cooldown)
  const trades = [];
  const smartCfg = { ...DEFAULT_SMART_EXIT_CFG, enableClimaxTp: true, enableFlowTp: true, enableStallCut: true };

  for (const seg of segments) {
    const staticCtx = new Map();
    for (const sym of new Set(seg.chunks.flatMap((c) => c.syms))) {
      try {
        const bars15 = JSON.parse(await fs.readFile(path.join(seg.k15Dir, `${sym}.json`), 'utf8'));
        const fundingArr = JSON.parse(await fs.readFile(path.join(seg.fundDir, `${sym}.json`), 'utf8'));
        const p15Idx = new Map();
        const volPref15 = new Float64Array(bars15.length + 1);
        const qVolPref15 = new Float64Array(bars15.length + 1);
        for (let i = 0; i < bars15.length; i++) {
          const b = bars15[i]; p15Idx.set(b[0], i);
          volPref15[i + 1] = volPref15[i] + b[5];
          qVolPref15[i + 1] = qVolPref15[i] + b[6];
        }
        const fMap = new Map();
        for (const f of fundingArr || []) fMap.set(Math.floor(f.time / 60_000) * 60_000, f.rate);
        staticCtx.set(sym, { bars15, p15Idx, volPref15, qVolPref15, fMap });
      } catch { /* skip */ }
    }

    const sigCd = new Map();
    const armed = new Map();
    const active = new Map();

    for (const ch of seg.chunks) {
      const syms = ch.syms.filter((s) => staticCtx.has(s));
      const perp1mMap = new Map();
      const rangeCache = new Map();

      for (const sym of syms) {
        try {
          const perp1m = seg.gzipped
            ? JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(ch.dir, `${sym}.json.gz`))).toString('utf8'))
            : JSON.parse(await fs.readFile(path.join(ch.dir, `${sym}.json`), 'utf8'));
          if (!Array.isArray(perp1m) || perp1m.length < 500) continue;
          const p1Idx = new Map();
          const volPref1m = new Float64Array(perp1m.length + 1);
          for (let i = 0; i < perp1m.length; i++) {
            p1Idx.set(perp1m[i][0], i);
            volPref1m[i + 1] = volPref1m[i] + perp1m[i][5];
          }
          perp1mMap.set(sym, { perp1m, p1Idx, volPref1m });
        } catch { continue; }
      }
      const activeSyms = [...perp1mMap.keys()];

      for (let ts = ch.start; ts <= ch.end; ts += 60_000) {
        const prev15 = Math.floor(ts / 900_000) * 900_000 - 900_000;

        // 1. Update active trade trackers (track up to 24h = 1440m)
        for (const [sym, t] of [...active.entries()]) {
          const m1 = perp1mMap.get(sym); const idx1 = m1?.p1Idx.get(ts);
          if (idx1 === undefined) {
            if (ts - t.entryTs > 24 * HOUR_MS) { trades.push(t); active.delete(sym); }
            continue;
          }
          const b1 = m1.perp1m[idx1];
          t.mins++;
          const hiGain = ((b1[2] - t.entry) / t.entry) * 100;
          const loGain = ((b1[3] - t.entry) / t.entry) * 100;
          const clGain = ((b1[4] - t.entry) / t.entry) * 100;
          if (hiGain > t.mfe12h && t.mins <= 720) { t.mfe12h = hiGain; t.minToPeak12h = t.mins; }
          if (hiGain > t.mfe24h) { t.mfe24h = hiGain; t.minToPeak24h = t.mins; }
          if (loGain < t.mae12h && t.mins <= 720) t.mae12h = loGain;
          if (t.minTo4 === null && hiGain >= 4) t.minTo4 = t.mins;
          if (t.minTo8 === null && hiGain >= 8) t.minTo8 = t.mins;
          if (t.minTo12 === null && hiGain >= 12) t.minTo12 = t.mins;
          if (t.minTo18 === null && hiGain >= 18) t.minTo18 = t.mins;
          if (t.minToSl === null && loGain <= -SL_PCT) t.minToSl = t.mins;

          // Pullback tracking after milestones (before hitting -5% or 12h)
          if (t.mins <= 720) {
            if (hiGain >= 4 && !t.hit4) { t.hit4 = true; t.peakAfter4 = hiGain; t.pbAfter4 = 0; }
            if (t.hit4 && !t.hit8) {
              if (hiGain > t.peakAfter4) t.peakAfter4 = hiGain;
              const dd = t.peakAfter4 - loGain;
              if (dd > t.pbAfter4) t.pbAfter4 = dd;
            }
            if (hiGain >= 8 && !t.hit8) { t.hit8 = true; t.peakAfter8 = hiGain; t.pbAfter8 = 0; }
            if (t.hit8 && !t.hit12) {
              if (hiGain > t.peakAfter8) t.peakAfter8 = hiGain;
              const dd = t.peakAfter8 - loGain;
              if (dd > t.pbAfter8) t.pbAfter8 = dd;
            }
            if (hiGain >= 12 && !t.hit12) { t.hit12 = true; t.peakAfter12 = hiGain; t.pbAfter12 = 0; }
            if (t.hit12 && !t.hit18) {
              if (hiGain > t.peakAfter12) t.peakAfter12 = hiGain;
              const dd = t.peakAfter12 - loGain;
              if (dd > t.pbAfter12) t.pbAfter12 = dd;
            }
            if (hiGain >= 18) t.hit18 = true;
          }

          // Snapshots at 30m, 60m, 120m, 240m
          if (t.mins === 30 || t.mins === 60 || t.mins === 120 || t.mins === 240) {
            t.snaps[t.mins] = {
              clGain,
              mfe: t.mfe12h,
              mae: t.mae12h,
              t5: computeTakerWindowPct(m1.perp1m, idx1, 5),
              t15: computeTakerWindowPct(m1.perp1m, idx1, 15)
            };
          }

          // Simulate DUMB_STATIC_15M
          if (!t.dumbClosed) {
            const fRate = staticCtx.get(sym)?.fMap.get(ts);
            if (fRate) t.dumbFund += -fRate * 100 * (t.dumbTp1Done ? 0.5 : 1.0);
            if (b1[3] <= t.dumbSl) {
              const rawStop = Math.min(t.dumbSl, b1[1]);
              const fill = Number(applyAdverseFill(rawStop, FR.stopSlip, false).toPrecision(6));
              const gross = t.dumbTp1Done
                ? 8.0 * 0.5 + ((fill - t.entry) / t.entry) * 100 * 0.5
                : ((fill - t.entry) / t.entry) * 100;
              t.dumbNet = gross + t.dumbFund - FR.feeRt;
              t.dumbReason = t.dumbTp1Done ? 'BE_STOP' : 'HARD_SL';
              t.dumbExitMin = t.mins;
              t.dumbClosed = true;
            } else if (b1[2] >= t.entry * 1.18) {
              t.dumbNet = 8.0 * 0.5 + 18.0 * 0.5 + t.dumbFund - FR.feeRt;
              t.dumbReason = 'TP2_HIT';
              t.dumbExitMin = t.mins;
              t.dumbClosed = true;
            } else {
              if (!t.dumbTp1Done && b1[2] >= t.entry * 1.08) { t.dumbTp1Done = true; t.dumbSl = t.entry; }
              if (t.mins >= 480) {
                const fill = Number(applyAdverseFill(b1[4], FR.entrySlip, false).toPrecision(6));
                const gross = t.dumbTp1Done
                  ? 8.0 * 0.5 + ((fill - t.entry) / t.entry) * 100 * 0.5
                  : ((fill - t.entry) / t.entry) * 100;
                t.dumbNet = gross + t.dumbFund - FR.feeRt;
                t.dumbReason = 'TIME_EXIT';
                t.dumbExitMin = t.mins;
                t.dumbClosed = true;
              }
            }
          }

          // Simulate SMART_FULL_15M
          if (!t.smartClosed) {
            const fRate = staticCtx.get(sym)?.fMap.get(ts);
            if (fRate) t.smartFund += -fRate * 100 * t.smartState.remFrac;
            const avgVol10m = idx1 >= 10 ? (m1.volPref1m[idx1] - m1.volPref1m[idx1 - 10]) / 10 : b1[5];
            const flow = {
              taker1mPct: computeTakerWindowPct(m1.perp1m, idx1, 1),
              taker5mPct: computeTakerWindowPct(m1.perp1m, idx1, 5),
              taker15mPct: computeTakerWindowPct(m1.perp1m, idx1, 15),
              avgVol10m
            };
            const res = stepSmartLongExit(
              t.smartState,
              { open: b1[1], high: b1[2], low: b1[3], close: b1[4], volume: b1[5], takerBuyVol: b1[6] },
              flow, FR, t.entry * (1 - 0.328), smartCfg
            );
            if (res.closed) {
              t.smartNet = res.grossPnlPct + t.smartFund - FR.feeRt;
              t.smartReason = res.exitReason;
              t.smartExitMin = t.mins;
              t.smartMfeAtExit = t.smartState.mfePct;
              t.smartClosed = true;
            }
          }

          // Also store compact post-smart 12h MFE to see what SMART left on the table
          if (t.smartClosed && t.mins <= 720 && hiGain > t.postSmartMfe) t.postSmartMfe = hiGain;
          if (t.mins >= 1440) { trades.push(t); active.delete(sym); }
        }

        // 2. Armed retests -> enter
        for (const [sym, a] of [...armed.entries()]) {
          if (ts - a.armedTs > 30 * 60_000) { armed.delete(sym); continue; }
          const m1 = perp1mMap.get(sym); const idx1 = m1?.p1Idx.get(ts); if (idx1 === undefined || idx1 < 1) continue;
          const b1 = m1.perp1m[idx1], prev1 = m1.perp1m[idx1 - 1];
          if (b1[2] > a.peak) a.peak = b1[2];
          const pbPct = ((a.peak - b1[4]) / a.peak) * 100;
          if (pbPct >= 2.0 && pbPct <= 4.5 && b1[4] > b1[1] && b1[4] > prev1[2]) {
            armed.delete(sym);
            if (active.has(sym)) continue;
            const entry = Number(applyAdverseFill(b1[4], FR.entrySlip, true).toPrecision(6));
            const sl = Number((entry * (1 - SL_PCT / 100)).toPrecision(6));
            active.set(sym, {
              sym, seg: seg.name, entryTs: ts, entry,
              mins: 0, mfe12h: 0, mfe24h: 0, mae12h: 0, minToPeak12h: 0, minToPeak24h: 0,
              minTo4: null, minTo8: null, minTo12: null, minTo18: null, minToSl: null,
              hit4: false, hit8: false, hit12: false, hit18: false,
              peakAfter4: 0, pbAfter4: 0, peakAfter8: 0, pbAfter8: 0, peakAfter12: 0, pbAfter12: 0,
              snaps: {},
              dumbSl: sl, dumbTp1Done: false, dumbFund: 0, dumbClosed: false, dumbNet: 0, dumbReason: 'OPEN', dumbExitMin: 0,
              smartState: initSmartLongState(entry, sl), smartFund: 0, smartClosed: false, smartNet: 0, smartReason: 'OPEN', smartExitMin: 0, smartMfeAtExit: 0, postSmartMfe: 0
            });
          }
        }

        // 3. Signals (+8% 15m dormant)
        for (const sym of activeSyms) {
          const m1 = perp1mMap.get(sym); const idx1 = m1.p1Idx.get(ts);
          if (idx1 === undefined || idx1 < 15) continue;
          const b1 = m1.perp1m[idx1]; if (b1[4] <= b1[1]) continue;
          const o15 = m1.perp1m[idx1 - 14][1];
          const ret15 = o15 > 0 ? ((b1[4] - o15) / o15) * 100 : 0;
          if (ret15 < 8.0) continue;

          const sc = staticCtx.get(sym);
          const cKey = `${sym}_${prev15}`;
          let r3 = rangeCache.get(cKey);
          if (r3 === undefined) {
            const pIdx15 = sc.p15Idx.get(prev15);
            if (pIdx15 === undefined || pIdx15 < 288) r3 = null;
            else {
              const vol24hM = (sc.qVolPref15[pIdx15 + 1] - sc.qVolPref15[pIdx15 - 95]) / 1e6;
              if (vol24hM < 5) r3 = null;
              else {
                let hi3d = 0, lo3d = Infinity;
                for (let k = pIdx15 - 287; k <= pIdx15; k++) {
                  const bk = sc.bars15[k];
                  if (bk[2] > hi3d) hi3d = bk[2];
                  if (bk[3] < lo3d) lo3d = bk[3];
                }
                const range3dPct = lo3d > 0 ? ((hi3d - lo3d) / lo3d) * 100 : 999;
                const avgVol1m = (sc.volPref15[pIdx15 + 1] - sc.volPref15[pIdx15 - 287]) / (288 * 15);
                r3 = { range3dPct, avgVol1m };
              }
            }
            rangeCache.set(cKey, r3);
          }
          if (!r3 || r3.range3dPct > 20 || r3.avgVol1m <= 0) continue;
          const vol15X = (m1.volPref1m[idx1 + 1] - m1.volPref1m[idx1 - 14]) / (r3.avgVol1m * 15);
          if (vol15X < 8) continue;
          if ((sigCd.get(sym) || 0) > ts || armed.has(sym)) continue;
          armed.set(sym, { armedTs: ts, peak: b1[2] });
          sigCd.set(sym, ts + COOLDOWN_MS);
        }
      }
    }
    for (const t of active.values()) trades.push(t);
  }

  const both = trades.filter((t) => t.dumbClosed && t.smartClosed);
  console.log(`\n=== DIAGNOSTIC AUTOPSY: ${both.length} COMPLETE +8% 15m DORMANT RETEST TRADES (2026) ===\n`);

  const dumbSum = both.reduce((a, t) => a + t.dumbNet, 0);
  const smartSum = both.reduce((a, t) => a + t.smartNet, 0);
  console.log(`Sum Unlevered Net%: DUMB_STATIC_15M = ${dumbSum >= 0 ? '+' : ''}${dumbSum.toFixed(1)}% | SMART_FULL_15M = ${smartSum >= 0 ? '+' : ''}${smartSum.toFixed(1)}% | Delta = ${(smartSum - dumbSum).toFixed(1)}%`);

  // Breakdown by SMART_FULL_15M exit reason vs what DUMB achieved on the exact same trades
  console.log(`\n--- SMART_FULL_15M Exit Reason vs DUMB_STATIC_15M on SAME Trades ---`);
  const byR = {};
  for (const t of both) {
    byR[t.smartReason] = byR[t.smartReason] || [];
    byR[t.smartReason].push(t);
  }
  for (const [rsn, list] of Object.entries(byR).sort((a, b) => b[1].length - a[1].length)) {
    const sTot = list.reduce((a, t) => a + t.smartNet, 0);
    const dTot = list.reduce((a, t) => a + t.dumbNet, 0);
    const mfeMed = median(list.map((t) => t.mfe12h));
    const exitMinMed = median(list.map((t) => t.smartExitMin));
    const postMfeMed = median(list.map((t) => t.postSmartMfe));
    console.log(`  ${rsn.padEnd(18)} n=${String(list.length).padStart(2)} | smartSum=${sTot >= 0 ? '+' : ''}${sTot.toFixed(1).padStart(6)}% (avg ${(sTot / list.length).toFixed(2)}%) | dumbSum=${dTot >= 0 ? '+' : ''}${dTot.toFixed(1).padStart(6)}% | diff=${(sTot - dTot >= 0 ? '+' : '') + (sTot - dTot).toFixed(1)}% | medExit=${exitMinMed.toFixed(0)}m | medMFE12h=${mfeMed.toFixed(1)}% | medPostMFE=${postMfeMed.toFixed(1)}%`);
  }

  // Pullback noise inside winners (before hitting next target!)
  const winners8 = both.filter((t) => t.hit8 && (t.minToSl === null || (t.minTo8 !== null && t.minTo8 < t.minToSl)));
  const winners18 = both.filter((t) => t.hit18 && (t.minToSl === null || (t.minTo18 !== null && t.minTo18 < t.minToSl)));
  const bigWinners12 = both.filter((t) => t.hit12 && (t.minToSl === null || (t.minTo12 !== null && t.minTo12 < t.minToSl)));

  console.log(`\n--- PULLBACK NOISE INSIDE REAL WINNERS (pct-points peak-to-trough) ---`);
  console.log(`  Reached +8% before SL (n=${winners8.length}):`);
  console.log(`    Time to +8%: med=${median(winners8.map((t) => t.minTo8)).toFixed(0)}m | p75=${pct(winners8.map((t) => t.minTo8), 75).toFixed(0)}m | p90=${pct(winners8.map((t) => t.minTo8), 90).toFixed(0)}m`);
  console.log(`    Pullback between +4% and +8%: med=${median(winners8.filter((t) => t.hit4).map((t) => t.pbAfter4)).toFixed(2)}% | p75=${pct(winners8.filter((t) => t.hit4).map((t) => t.pbAfter4), 75).toFixed(2)}% | p90=${pct(winners8.filter((t) => t.hit4).map((t) => t.pbAfter4), 90).toFixed(2)}%`);
  console.log(`  Reached +12% before SL (n=${bigWinners12.length}):`);
  console.log(`    Pullback between +8% and +12%: med=${median(bigWinners12.map((t) => t.pbAfter8)).toFixed(2)}% | p75=${pct(bigWinners12.map((t) => t.pbAfter8), 75).toFixed(2)}% | p90=${pct(bigWinners12.map((t) => t.pbAfter8), 90).toFixed(2)}%`);
  console.log(`  Reached +18% before SL (n=${winners18.length}):`);
  console.log(`    Time to +18%: med=${median(winners18.map((t) => t.minTo18)).toFixed(0)}m | p75=${pct(winners18.map((t) => t.minTo18), 75).toFixed(0)}m | p90=${pct(winners18.map((t) => t.minTo18), 90).toFixed(0)}m`);
  console.log(`    Pullback between +12% and +18%: med=${median(winners18.map((t) => t.pbAfter12)).toFixed(2)}% | p75=${pct(winners18.map((t) => t.pbAfter12), 75).toFixed(2)}% | p90=${pct(winners18.map((t) => t.pbAfter12), 90).toFixed(2)}%`);
  console.log(`  ALL 12h MFE distribution (n=${both.length}): p50=${pct(both.map((t) => t.mfe12h), 50).toFixed(1)}% | p75=${pct(both.map((t) => t.mfe12h), 75).toFixed(1)}% | p85=${pct(both.map((t) => t.mfe12h), 85).toFixed(1)}% | p95=${pct(both.map((t) => t.mfe12h), 95).toFixed(1)}%`);
  console.log(`  ALL 24h MFE distribution (n=${both.length}): p50=${pct(both.map((t) => t.mfe24h), 50).toFixed(1)}% | p75=${pct(both.map((t) => t.mfe24h), 75).toFixed(1)}% | p85=${pct(both.map((t) => t.mfe24h), 85).toFixed(1)}% | p95=${pct(both.map((t) => t.mfe24h), 95).toFixed(1)}%`);

  // Snapshot comparison: DUMB winners (>0) vs DUMB losers (<=0)
  console.log(`\n--- SNAPSHOT SEPARATION: EVENTUAL WINNERS (dumbNet>0) vs LOSERS (dumbNet<=0) ---`);
  for (const mn of [30, 60, 120, 240]) {
    const ws = both.filter((t) => t.dumbNet > 0 && t.snaps[mn]);
    const ls = both.filter((t) => t.dumbNet <= 0 && t.snaps[mn]);
    console.log(`  @ ${String(mn).padStart(3)}m: WIN (n=${ws.length}) cl=${avg(ws.map((t) => t.snaps[mn].clGain)).toFixed(2)}% mfe=${avg(ws.map((t) => t.snaps[mn].mfe)).toFixed(2)}% t15=${avg(ws.map((t) => t.snaps[mn].t15)).toFixed(1)}% | LOSS (n=${ls.length}) cl=${avg(ls.map((t) => t.snaps[mn].clGain)).toFixed(2)}% mfe=${avg(ls.map((t) => t.snaps[mn].mfe)).toFixed(2)}% t15=${avg(ls.map((t) => t.snaps[mn].t15)).toFixed(1)}%`);
  }

  // Top 12 biggest regrets (DUMB beat SMART by most)
  console.log(`\n--- TOP 12 BIGGEST REGRETS (SMART_FULL_15M choked DUMB winner) ---`);
  for (const t of [...both].sort((a, b) => (a.smartNet - a.dumbNet) - (b.smartNet - b.dumbNet)).slice(0, 12)) {
    console.log(`  ${t.sym.padEnd(13)} ${t.seg.padEnd(7)} | smart=${(t.smartNet >= 0 ? '+' : '') + t.smartNet.toFixed(2)}% (${t.smartReason}@${t.smartExitMin}m) vs dumb=${(t.dumbNet >= 0 ? '+' : '') + t.dumbNet.toFixed(2)}% (${t.dumbReason}@${t.dumbExitMin}m) | MFE12h=${t.mfe12h.toFixed(1)}%`);
  }

  // Top 10 biggest saves (SMART beat DUMB by most)
  console.log(`\n--- TOP 10 BIGGEST SAVES (SMART_FULL_15M beat DUMB) ---`);
  for (const t of [...both].sort((a, b) => (b.smartNet - b.dumbNet) - (a.smartNet - a.dumbNet)).slice(0, 10)) {
    console.log(`  ${t.sym.padEnd(13)} ${t.seg.padEnd(7)} | smart=${(t.smartNet >= 0 ? '+' : '') + t.smartNet.toFixed(2)}% (${t.smartReason}@${t.smartExitMin}m) vs dumb=${(t.dumbNet >= 0 ? '+' : '') + t.dumbNet.toFixed(2)}% (${t.dumbReason}@${t.dumbExitMin}m) | MFE12h=${t.mfe12h.toFixed(1)}%`);
  }

  console.log(`\nCompleted in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
