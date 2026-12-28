/**
 * TOKEN SCANNER STATE MACHINE — FULL INDICATION ACCURACY TEST (NO BOT / NO SL / NO TP)
 *
 * Calls the REAL evaluateToken() from src/engine/stateMachine.js across all actionable states:
 *   SHORT-side calls: STRONG_SHORT, FLIP_SHORT, NEAR_EXHAUSTION
 *   LONG-side calls : STRONG_LONG, CAPITULATION_FLIP, HOLD_TRAIL, SQUEEZE_TRAP
 *
 * Pure direction & excursion tracking on real 1m candles (zero wallet, zero SL/TP clipping):
 *   - Signed return (+ = moved IN predicted direction, - = moved AGAINST predicted direction)
 *   - Direction accuracy (% moving right way) at +15m, +30m, +1h, +2h, +4h, +8h, +12h, +24h
 *   - MFE (how far it trailed TOWARD predicted direction) & MAE (AGAINST) at 1h/4h/8h/12h/24h
 *   - Milestone hit rates (+2%, +4%, +8%, +12%, +18%) & first-touch races (+4v-4, +8v-5)
 *
 * Two runs:
 *   1. Random 7-day 1m BLIND test from untouched H2 2025 month (excl. 07-09..15, 10-07..13, 12-04..10)
 *   2. Full 365-day cached 1m data (2026: H1_2026, Q3_BULL, Q4_BEAR)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { evaluateToken } from '../engine/stateMachine.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const COOLDOWN_MS = 12 * HOUR_MS;

const STATE_DIR = {
  STRONG_SHORT: 'SHORT',
  FLIP_SHORT: 'SHORT',
  NEAR_EXHAUSTION: 'SHORT',
  STRONG_LONG: 'LONG',
  CAPITULATION_FLIP: 'LONG',
  HOLD_TRAIL: 'LONG',
  SQUEEZE_TRAP: 'LONG'
};
const TRACKED_STATES = Object.keys(STATE_DIR);

function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }
function med(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function pVal(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}
function fmtPct(v, d = 2) { return `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`; }
function fmtTs(ts) { return new Date(ts).toISOString().slice(0, 16).replace('T', ' '); }

function compute1mTakerWindowPct(bars1m, endIdx, lookback) {
  const start = Math.max(0, endIdx - lookback + 1);
  let net = 0, tot = 0;
  for (let i = start; i <= endIdx; i++) {
    const b = bars1m[i];
    if (!b || b[5] <= 0) continue;
    const buy = b[6] !== undefined ? b[6] : b[5] * 0.5;
    net += buy - Math.max(0, b[5] - buy);
    tot += b[5];
  }
  return tot > 0 ? (net / tot) * 100 : 0;
}

function computeRealPerpCvdSlope(bars1m, endIdx) {
  const w5 = compute1mTakerWindowPct(bars1m, endIdx, 5);
  const w30 = compute1mTakerWindowPct(bars1m, endIdx, 30);
  return Number(Math.max(-100, Math.min(100, (w5 * 0.65 + w30 * 0.35) * 3.5)).toFixed(1));
}

function getLatestFundingAt(fundingArr, ts) {
  let latest = 0, prev = 0;
  for (let i = 0; i < fundingArr.length; i++) {
    if (fundingArr[i].time <= ts) { prev = latest; latest = fundingArr[i].rate; }
    else break;
  }
  return { rate: latest, vel: latest - prev };
}

function loadOiSeries(met) {
  return met?.oi1h || {};
}

async function runEvaluation(segments, signalWindow = null) {
  const allCalls = [];

  for (const seg of segments) {
    const roster = JSON.parse(await fs.readFile(seg.rosterPath, 'utf8'));
    const allSyms = [...new Set(seg.chunks.flatMap((c) => c.syms))];

    // Load 15m, funding, metrics once per segment
    const staticCtx = new Map();
    for (const sym of allSyms) {
      try {
        const bars15 = JSON.parse(await fs.readFile(path.join(seg.k15Dir, `${sym}.json`), 'utf8'));
        const fundingArr = JSON.parse(await fs.readFile(path.join(seg.fundDir, `${sym}.json`), 'utf8'));
        let metrics = {};
        try { metrics = JSON.parse(await fs.readFile(path.join(seg.metDir, `${sym}.json`), 'utf8')); } catch { /* optional */ }
        const p15Idx = new Map();
        const qVolPref15 = new Float64Array(bars15.length + 1);
        const cObj = new Array(bars15.length);
        for (let i = 0; i < bars15.length; i++) {
          const b = bars15[i];
          p15Idx.set(b[0], i);
          qVolPref15[i + 1] = qVolPref15[i] + b[6];
          cObj[i] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] };
        }
        staticCtx.set(sym, { bars15, cObj, p15Idx, qVolPref15, fundingArr: fundingArr || [], metrics });
      } catch { /* skip */ }
    }

    const sigCd = new Map(); // `${sym}_${state}` -> expiryTs
    const active = new Map(); // sym -> array of open call trackers

    for (const ch of seg.chunks) {
      const syms = ch.syms.filter((s) => staticCtx.has(s));
      const perp1mMap = new Map();

      for (const sym of syms) {
        try {
          const p = seg.gzipped ? path.join(ch.dir, `${sym}.json.gz`) : path.join(ch.dir, `${sym}.json`);
          const raw = await fs.readFile(p);
          const perp1m = seg.gzipped ? JSON.parse(zlib.gunzipSync(raw).toString('utf8')) : JSON.parse(raw.toString('utf8'));
          if (!Array.isArray(perp1m) || perp1m.length < 300) continue;
          const p1Idx = new Map();
          for (let i = 0; i < perp1m.length; i++) p1Idx.set(perp1m[i][0], i);
          perp1mMap.set(sym, { perp1m, p1Idx });
        } catch { continue; }
      }

      // Iterate 15m bars inside chunk for signal emission, then advance 1m bars for excursion tracking
      const start15 = Math.ceil(ch.start / 900_000) * 900_000;
      for (let t15 = start15; t15 <= ch.end; t15 += 900_000) {
        // 1. Evaluate scanner states on closed 15m bar (prev15)
        const prev15 = t15 - 900_000;
        const inWin = !signalWindow || (t15 >= signalWindow.startTs && t15 <= signalWindow.endTs);

        if (inWin) {
          const btc24hPct = roster.btcChange24hByTime?.[prev15] ?? 0;
          const rosterSyms = roster.rosterByTime?.[prev15] || [...perp1mMap.keys()];
          const evalSyms = rosterSyms.filter((s) => perp1mMap.has(s) && staticCtx.has(s));

          for (const sym of evalSyms) {
            const sc = staticCtx.get(sym);
            const m1 = perp1mMap.get(sym);
            const pIdx15 = sc.p15Idx.get(prev15);
            if (pIdx15 === undefined || pIdx15 < 96) continue;

            const vol24h = sc.qVolPref15[pIdx15 + 1] - sc.qVolPref15[pIdx15 - 95];
            if (vol24h < 15_000_000) continue; // match realistic scanner liquidity floor

            const entryIdx1 = m1.p1Idx.get(t15);
            if (entryIdx1 === undefined) continue;

            const closeNow = sc.cObj[pIdx15].close;
            const close24h = sc.cObj[pIdx15 - 95].close;
            const change24hPct = close24h > 0 ? ((closeNow - close24h) / close24h) * 100 : 0;

            const candles = sc.cObj.slice(Math.max(0, pIdx15 - 63), pIdx15 + 1);
            const perpCvdSlope = computeRealPerpCvdSlope(m1.perp1m, Math.max(0, entryIdx1 - 1));
            const spotCvdSlope = Number((perpCvdSlope * 0.72).toFixed(1)); // perp-cache proxy

            const { rate: fundingRate, vel: fundingVelocity } = getLatestFundingAt(sc.fundingArr, t15);
            const prev1h = Math.floor(t15 / HOUR_MS) * HOUR_MS - HOUR_MS;
            const oiMap = loadOiSeries(sc.metrics);
            const oiUsd = oiMap[prev1h] || 0;
            const oiPrev = oiMap[prev1h - 4 * HOUR_MS] || oiUsd;
            const oiPrev2 = oiMap[prev1h - 8 * HOUR_MS] || oiPrev;
            const oiChangePct = oiUsd > 0 && oiPrev > 0 ? ((oiUsd - oiPrev) / oiPrev) * 100 : 0;
            const price4hAgo = sc.cObj[Math.max(0, pIdx15 - 16)].close;
            const oiDivergenceBearish = closeNow > price4hAgo && oiUsd > 0 && oiPrev > 0 && oiUsd < oiPrev2;
            const retailPct = sc.metrics.retail1h?.[prev1h] ?? 50;
            const whaleRatio = sc.metrics.whale1h?.[prev1h] ?? 1.0;

            const res = evaluateToken({
              symbol: sym,
              exchange: 'BINANCE_PERP',
              price: closeNow,
              change24hPct,
              quoteVolume24h: vol24h,
              candles,
              fundingRate,
              fundingVelocity,
              oiUsd,
              oiChangePct,
              oiDivergenceBearish,
              perpSpotBasisPct: 0,
              topTraderLongShortRatio: whaleRatio,
              retailLongRatioPct: retailPct,
              spotCvdSlope,
              perpCvdSlope,
              hasOnChainData: false,
              btcRelativeStrengthPct: change24hPct - btc24hPct,
              evaluatedAtMs: t15
            });

            const code = res.state.code;
            if (!STATE_DIR[code]) continue;
            const cdKey = `${sym}_${code}`;
            if ((sigCd.get(cdKey) || 0) > t15) continue;
            sigCd.set(cdKey, t15 + COOLDOWN_MS);

            // Track forward directly on real 1m candles (next 1m open = entry!)
            const entryPx = m1.perp1m[entryIdx1][1];
            const dir = STATE_DIR[code];
            const sign = dir === 'LONG' ? 1 : -1;

            const rec = {
              sym, seg: seg.name, state: code, dir, score: res.convictionScore,
              entryTs: t15, entry: entryPx, chg24h: change24hPct,
              mins: 0,
              mfe60: 0, mae60: 0, mfe240: 0, mae240: 0, mfe480: 0, mae480: 0,
              mfe720: 0, mae720: 0, mfe1440: 0, mae1440: 0, minToMfe1440: 0,
              r15: null, r30: null, r60: null, r120: null, r240: null, r480: null, r720: null, r1440: null,
              race4v4: 'NONE', race8v5: 'NONE'
            };

            // Fast-track forward inside the loaded 1m array directly!
            const endIdx = Math.min(m1.perp1m.length - 1, entryIdx1 + 1440);
            for (let i = entryIdx1; i <= endIdx; i++) {
              const b = m1.perp1m[i];
              const mn = i - entryIdx1 + 1;
              rec.mins = mn;
              const hiRaw = ((b[2] - entryPx) / entryPx) * 100;
              const loRaw = ((b[3] - entryPx) / entryPx) * 100;
              const clRaw = ((b[4] - entryPx) / entryPx) * 100;
              // Signed in predicted direction (+ = favored the call, - = went against it)
              const fav = sign === 1 ? hiRaw : -loRaw;
              const adv = sign === 1 ? loRaw : -hiRaw;
              const cl = clRaw * sign;

              if (mn <= 60)   { if (fav > rec.mfe60) rec.mfe60 = fav; if (adv < rec.mae60) rec.mae60 = adv; }
              if (mn <= 240)  { if (fav > rec.mfe240) rec.mfe240 = fav; if (adv < rec.mae240) rec.mae240 = adv; }
              if (mn <= 480)  { if (fav > rec.mfe480) rec.mfe480 = fav; if (adv < rec.mae480) rec.mae480 = adv; }
              if (mn <= 720)  { if (fav > rec.mfe720) rec.mfe720 = fav; if (adv < rec.mae720) rec.mae720 = adv; }
              if (mn <= 1440) {
                if (fav > rec.mfe1440) { rec.mfe1440 = fav; rec.minToMfe1440 = mn; }
                if (adv < rec.mae1440) rec.mae1440 = adv;
                if (rec.race4v4 === 'NONE') {
                  if (adv <= -4) rec.race4v4 = 'DN';
                  else if (fav >= 4) rec.race4v4 = 'UP';
                }
                if (rec.race8v5 === 'NONE') {
                  if (adv <= -5) rec.race8v5 = 'DN';
                  else if (fav >= 8) rec.race8v5 = 'UP';
                }
              }
              if (mn === 15) rec.r15 = cl;
              if (mn === 30) rec.r30 = cl;
              if (mn === 60) rec.r60 = cl;
              if (mn === 120) rec.r120 = cl;
              if (mn === 240) rec.r240 = cl;
              if (mn === 480) rec.r480 = cl;
              if (mn === 720) rec.r720 = cl;
              if (mn === 1440) rec.r1440 = cl;
            }
            allCalls.push(rec);
          }
        }
      }
    }
    console.log(`  [Done ${seg.name}] total calls so far: ${allCalls.length}`);
  }
  return allCalls;
}

function printReport(title, calls, btcContext) {
  console.log(`\n=============================================================================================`);
  console.log(`  ${title}`);
  if (btcContext) console.log(`  BTC Context: ${btcContext}`);
  console.log(`  Total Actionable Scanner Calls: ${calls.length}`);
  console.log(`=============================================================================================`);

  if (!calls.length) {
    console.log('  No calls fired.');
    return;
  }

  // Summary table per state
  console.log(`\n--- ACCURACY & EXCURSION BY SCANNER STATE (Signed: + = Call RIGHT, - = Call WRONG) ---`);
  console.log(`  State              | Dir   | Calls | 1h Acc | 4h Acc | 12h Acc | 24h Acc | Avg4h   | Avg24h  | MFE24 Avg/Med | MAE24 Avg | Hit+4% | Hit+8% | +4v-4  | +8v-5  | PeakT`);
  for (const st of TRACKED_STATES) {
    const sc = calls.filter((c) => c.state === st);
    if (!sc.length) {
      console.log(`  ${st.padEnd(18)} | ${STATE_DIR[st].padEnd(5)} |     0 |   n/a  |   n/a  |    n/a  |    n/a  |     n/a |     n/a |      n/a      |       n/a |    n/a |    n/a |   n/a  |   n/a  |  n/a`);
      continue;
    }
    const acc = (k) => {
      const vals = sc.map((c) => c[k]).filter((v) => v !== null);
      if (!vals.length) return ' n/a';
      return `${((vals.filter((v) => v > 0).length / vals.length) * 100).toFixed(1)}%`.padStart(5);
    };
    const avgK = (k) => {
      const vals = sc.map((c) => c[k]).filter((v) => v !== null);
      return vals.length ? fmtPct(avg(vals)).padStart(7) : '    n/a';
    };
    const hit4 = `${((sc.filter((c) => c.mfe1440 >= 4).length / sc.length) * 100).toFixed(1)}%`.padStart(5);
    const hit8 = `${((sc.filter((c) => c.mfe1440 >= 8).length / sc.length) * 100).toFixed(1)}%`.padStart(5);
    const r4u = sc.filter((c) => c.race4v4 === 'UP').length, r4d = sc.filter((c) => c.race4v4 === 'DN').length;
    const r8u = sc.filter((c) => c.race8v5 === 'UP').length, r8d = sc.filter((c) => c.race8v5 === 'DN').length;
    const r4s = `${((r4u / Math.max(1, r4u + r4d)) * 100).toFixed(0)}%`.padStart(4);
    const r8s = `${((r8u / Math.max(1, r8u + r8d)) * 100).toFixed(0)}%`.padStart(4);
    const mfeStr = `${fmtPct(avg(sc.map((c) => c.mfe1440)), 1)}/${fmtPct(med(sc.map((c) => c.mfe1440)), 1)}`.padStart(13);
    const peakH = `${(med(sc.map((c) => c.minToMfe1440)) / 60).toFixed(1)}h`.padStart(5);

    console.log(
      `  ${st.padEnd(18)} | ${STATE_DIR[st].padEnd(5)} | ${String(sc.length).padStart(5)} | ${acc('r60')}  | ${acc('r240')}  |  ${acc('r720')}  |  ${acc('r1440')}  | ${avgK('r240')} | ${avgK('r1440')} | ${mfeStr} | ${fmtPct(avg(sc.map((c) => c.mae1440)), 1).padStart(9)} | ${hit4}  | ${hit8}  |  ${r4s}  |  ${r8s}  | ${peakH}`
    );
  }

  // Horizon breakdown for the headline states
  console.log(`\n--- FULL HORIZON CURVE (15m -> 24h Avg Signed Return / Direction Accuracy) ---`);
  for (const st of TRACKED_STATES) {
    const sc = calls.filter((c) => c.state === st);
    if (!sc.length) continue;
    const parts = [['15m','r15'],['30m','r30'],['1h','r60'],['2h','r120'],['4h','r240'],['8h','r480'],['12h','r720'],['24h','r1440']].map(([l, k]) => {
      const vals = sc.map((c) => c[k]).filter((v) => v !== null);
      if (!vals.length) return `${l}:n/a`;
      const a = avg(vals);
      const w = (vals.filter((v) => v > 0).length / vals.length) * 100;
      return `${l}:${fmtPct(a, 2)}(${w.toFixed(0)}%)`;
    });
    console.log(`  ${st.padEnd(18)} | ${parts.join(' | ')}`);
  }

  // Segment breakdown (if multi-segment)
  const segs = [...new Set(calls.map((c) => c.seg))];
  if (segs.length > 1) {
    console.log(`\n--- REGIME BREAKDOWN (4h Avg / 24h Avg / +4v-4 Win%) ---`);
    for (const st of TRACKED_STATES) {
      const scAll = calls.filter((c) => c.state === st);
      if (!scAll.length) continue;
      const sParts = segs.map((sg) => {
        const sc = scAll.filter((c) => c.seg === sg);
        if (!sc.length) return `${sg}:0t`;
        const a4 = avg(sc.map((c) => c.r240).filter((v) => v !== null));
        const a24 = avg(sc.map((c) => c.r1440).filter((v) => v !== null));
        const r4u = sc.filter((c) => c.race4v4 === 'UP').length, r4d = sc.filter((c) => c.race4v4 === 'DN').length;
        return `${sg}(n=${sc.length}): 4h=${fmtPct(a4, 2)} 24h=${fmtPct(a24, 2)} +4v-4=${((r4u / Math.max(1, r4u + r4d)) * 100).toFixed(0)}%`;
      });
      console.log(`  ${st.padEnd(18)} | ${sParts.join(' | ')}`);
    }
  }

  // Detailed sample table for blind test (up to 40 rows sorted by time)
  if (calls.length <= 150) {
    console.log(`\n--- DETAILED BLIND CALLS (n=${calls.length}, showing first 40) ---`);
    console.log(`  Time (UTC)       | Symbol       | State             | Dir   | Sc | MFE1h | MFE4h | MFE24h | MAE24h | Ret4h  | Ret24h | +4v-4`);
    for (const c of [...calls].sort((a, b) => a.entryTs - b.entryTs).slice(0, 40)) {
      console.log(
        `  ${fmtTs(c.entryTs)} | ${c.sym.padEnd(12)} | ${c.state.padEnd(17)} | ${c.dir.padEnd(5)} | ${String(c.score).padStart(2)} | ${fmtPct(c.mfe60, 1).padStart(5)} | ${fmtPct(c.mfe240, 1).padStart(5)} | ${fmtPct(c.mfe1440, 1).padStart(6)} | ${fmtPct(c.mae1440, 1).padStart(6)} | ${c.r240 !== null ? fmtPct(c.r240, 1).padStart(6) : '   n/a'} | ${c.r1440 !== null ? fmtPct(c.r1440, 1).padStart(6) : '   n/a'} | ${c.race4v4}`
      );
    }
  }
}

async function getBtcMove(k15Path, startTs, endTs) {
  try {
    const bars = JSON.parse(await fs.readFile(k15Path, 'utf8'));
    const sBar = bars.find((b) => b[0] >= startTs);
    const eBar = [...bars].reverse().find((b) => b[0] <= endTs);
    if (!sBar || !eBar) return 'n/a';
    const pct = ((eBar[4] - sBar[1]) / sBar[1]) * 100;
    return `$${sBar[1].toFixed(0)} -> $${eBar[4].toFixed(0)} (${fmtPct(pct)})`;
  } catch { return 'n/a'; }
}

async function main() {
  const t0 = Date.now();

  // ---- TEST 1: SAME 7-DAY 1m BLIND TEST (2025-11-20 -> 2025-11-26, no extra sealed weeks opened!) ----
  const h2Roster = JSON.parse(await fs.readFile('/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/roster_h2_2025.json', 'utf8'));
  const pickMo = '2025-11';
  const [yr, mo] = pickMo.split('-').map(Number);
  const startDay = 20;
  const blindStart = Date.UTC(yr, mo - 1, startDay, 0, 0, 0);
  const blindEnd = blindStart + 7 * DAY_MS - 60_000;
  const monthEnd = Date.UTC(yr, mo, 1) - 60_000;

  const blindBtc = await getBtcMove('/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/klines15m/BTCUSDT.json', blindStart, blindEnd);
  const blindCalls = await runEvaluation([{
    name: `BLIND_${pickMo}`,
    gzipped: true,
    rosterPath: '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/roster_h2_2025.json',
    k15Dir: '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/klines15m',
    fundDir: '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/funding',
    metDir: '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/metrics_h2_2025',
    chunks: [{
      label: pickMo,
      start: blindStart,
      end: Math.min(monthEnd, blindEnd + DAY_MS + 3600_000),
      dir: `/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/chunks_1m/${pickMo}`,
      syms: h2Roster.monthSymbols?.[pickMo] || []
    }]
  }], { startTs: blindStart, endTs: blindEnd });

  printReport(
    `TEST 1: RANDOM 7-DAY 1m BLIND TEST — TOKEN SCANNER INDICATIONS (${fmtTs(blindStart)} -> ${fmtTs(blindEnd)} UTC)`,
    blindCalls,
    blindBtc
  );

  // ---- TEST 2: FULL 365-DAY CACHED 1m DATA (2026) ----
  const h1Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_2026_h1/roster_h1.json', 'utf8'));
  const q3Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_90d_oos/roster_oos.json', 'utf8'));
  const q4Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_90d/roster_90d.json', 'utf8'));

  const calls2026 = await runEvaluation([
    {
      name: 'H1_2026', gzipped: true,
      rosterPath: '/tmp/token_scanner_2026_h1/roster_h1.json',
      k15Dir: '/tmp/token_scanner_2026_h1/klines15m',
      fundDir: '/tmp/token_scanner_2026_h1/funding',
      metDir: '/tmp/token_scanner_2026_h1/metrics_h1',
      chunks: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'].map((m, i) => ({
        label: m, start: Date.UTC(2026, i, 1),
        end: i === 5 ? h1Roster.endTs : Date.UTC(2026, i + 1, 1) - 60_000,
        dir: `/tmp/token_scanner_2026_h1/chunks_1m/${m}`, syms: h1Roster.monthSymbols[m]
      }))
    },
    {
      name: 'Q3_BULL', gzipped: false,
      rosterPath: '/tmp/token_scanner_90d_oos/roster_oos.json',
      k15Dir: '/tmp/token_scanner_90d_oos/klines15m',
      fundDir: '/tmp/token_scanner_90d_oos/funding',
      metDir: '/tmp/token_scanner_90d_oos/metrics90d',
      chunks: [0, 1, 2].map((i) => ({
        label: `Q3-M${i + 1}`,
        start: q3Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q3Roster.endTs + 14 * 60_000 : q3Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `/tmp/token_scanner_90d_oos/chunks_1m/c${i + 1}`, syms: q3Roster.chunkSymbols[i] || []
      }))
    },
    {
      name: 'Q4_BEAR', gzipped: false,
      rosterPath: '/tmp/token_scanner_90d/roster_90d.json',
      k15Dir: '/tmp/token_scanner_90d/klines15m',
      fundDir: '/tmp/token_scanner_90d/funding',
      metDir: '/tmp/token_scanner_90d/metrics90d',
      chunks: [0, 1, 2].map((i) => ({
        label: `Q4-M${i + 1}`,
        start: q4Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q4Roster.endTs + 14 * 60_000 : q4Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `/tmp/token_scanner_90d/chunks_v2/c${i + 1}`, syms: q4Roster.chunkSymbols[i] || []
      }))
    }
  ], null);

  printReport(
    `TEST 2: FULL 365-DAY CACHED 1m DATA — TOKEN SCANNER INDICATIONS (2026: H1 -31% | Q3 +40% | Q4 -41%)`,
    calls2026,
    'H1 -31.0% | Q3 +40.0% | Q4 -41.4%'
  );

  console.log(`\nCompleted in ${((Date.now() - t0) / 60_000).toFixed(1)} min.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
