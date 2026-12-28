/**
 * PURE INDICATION SYSTEM ACCURACY & EXCURSION TEST (NO BOT / NO SL / NO TP / NO WALLET)
 *
 * Tests the STRONG_LONG Dormant +8% 15m Surge + Retest indication calls purely on:
 *   - Direction accuracy (close > entry across horizons: 15m, 30m, 1h, 2h, 4h, 8h, 12h, 24h)
 *   - How far price moved IN the predicted UP direction (MFE at 1h, 4h, 8h, 12h, 24h)
 *   - How far price moved AGAINST the call (MAE at 1h, 4h, 12h, 24h)
 *   - Clean milestone hit rates (+2%, +4%, +8%, +12%, +18%, +25%) and first-touch race (+8% vs -5%)
 *   - Averages, medians, time-to-peak, and full per-call breakdown table
 *
 * Runs TWO separate evaluations:
 *   1. Random 7-day 1m BLIND test from untouched H2 2025 month (excluding 2025-07-09..15 & 2025-12-04..10)
 *   2. Full 365-day cached 1m 2026 dataset (H1_2026, Q3_BULL, Q4_BEAR)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const COOLDOWN_MS = 12 * HOUR_MS;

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

async function loadStaticCtx(k15Dir, syms) {
  const ctx = new Map();
  for (const sym of syms) {
    try {
      const bars15 = JSON.parse(await fs.readFile(path.join(k15Dir, `${sym}.json`), 'utf8'));
      const p15Idx = new Map();
      const volPref15 = new Float64Array(bars15.length + 1);
      const qVolPref15 = new Float64Array(bars15.length + 1);
      for (let i = 0; i < bars15.length; i++) {
        const b = bars15[i];
        p15Idx.set(b[0], i);
        volPref15[i + 1] = volPref15[i] + b[5];
        qVolPref15[i + 1] = qVolPref15[i] + b[6];
      }
      ctx.set(sym, { bars15, p15Idx, volPref15, qVolPref15 });
    } catch { /* skip */ }
  }
  return ctx;
}

function finalizeCalls(calls) {
  for (const c of calls) {
    c.complete24h = c.mins >= 1440;
  }
  return calls;
}

function printSummary(title, calls, btcMoveStr) {
  console.log(`\n=====================================================================`);
  console.log(`  ${title}`);
  if (btcMoveStr) console.log(`  BTC Context: ${btcMoveStr}`);
  console.log(`  Total Calls: ${calls.length} (${calls.filter((c) => c.complete24h).length} with full 24h follow-through)`);
  console.log(`=====================================================================`);

  if (!calls.length) {
    console.log('  No calls fired in this window.');
    return;
  }

  // Horizon directional accuracy & average/median return
  console.log(`\n--- Horizon Direction Accuracy (close > entry, NO bot / NO SL / NO TP) ---`);
  const horizons = [
    ['15m', 'r15'], ['30m', 'r30'], ['1h', 'r60'], ['2h', 'r120'],
    ['4h', 'r240'], ['8h', 'r480'], ['12h', 'r720'], ['24h', 'r1440']
  ];
  for (const [label, key] of horizons) {
    const vals = calls.map((c) => c[key]).filter((v) => v !== null);
    if (!vals.length) continue;
    const up = vals.filter((v) => v > 0).length;
    console.log(
      `  +${label.padEnd(3)} | n=${String(vals.length).padStart(3)} | DirAcc=${((up / vals.length) * 100).toFixed(1).padStart(5)}% (${up}W/${vals.length - up}L) | Avg=${fmtPct(avg(vals)).padStart(7)} | Med=${fmtPct(med(vals)).padStart(7)}`
    );
  }

  // Excursion (how far price trailed IN predicted UP direction vs AGAINST)
  console.log(`\n--- Excursion: How Far Price Trailed Toward / Against the Call ---`);
  for (const [label, mfeK, maeK] of [
    ['1h', 'mfe60', 'mae60'], ['4h', 'mfe240', 'mae240'],
    ['8h', 'mfe480', 'mae480'], ['12h', 'mfe720', 'mae720'], ['24h', 'mfe1440', 'mae1440']
  ]) {
    const mfes = calls.map((c) => c[mfeK]);
    const maes = calls.map((c) => c[maeK]);
    console.log(
      `  ${label.padEnd(3)} | MFE Avg=${fmtPct(avg(mfes)).padStart(7)} Med=${fmtPct(med(mfes)).padStart(7)} p75=${fmtPct(pVal(mfes, 75)).padStart(7)} p90=${fmtPct(pVal(mfes, 90)).padStart(7)} Max=${fmtPct(Math.max(...mfes), 1).padStart(7)} | MAE Avg=${fmtPct(avg(maes)).padStart(7)} Med=${fmtPct(med(maes)).padStart(7)}`
    );
  }

  // Time to peak
  const tPeaks = calls.map((c) => c.minToMfe1440);
  console.log(`  Time to 24h Peak: Avg=${(avg(tPeaks) / 60).toFixed(1)}h | Med=${(med(tPeaks) / 60).toFixed(1)}h (${med(tPeaks).toFixed(0)}m) | p75=${(pVal(tPeaks, 75) / 60).toFixed(1)}h`);

  // Milestone hit rates (24h anytime) & First-touch races
  console.log(`\n--- Milestone Hit Rates (Anytime in 24h) ---`);
  for (const th of [2, 4, 8, 12, 18, 25, 40]) {
    const hit = calls.filter((c) => c.mfe1440 >= th).length;
    console.log(`  Hit >= +${String(th).padStart(2)}% : ${String(hit).padStart(3)}/${calls.length} (${((hit / calls.length) * 100).toFixed(1)}%)`);
  }

  const r44 = calls.filter((c) => c.race4v4 === 'UP').length;
  const r44Dn = calls.filter((c) => c.race4v4 === 'DN').length;
  const r85 = calls.filter((c) => c.race8v5 === 'UP').length;
  const r85Dn = calls.filter((c) => c.race8v5 === 'DN').length;
  const r125 = calls.filter((c) => c.race12v5 === 'UP').length;
  const r125Dn = calls.filter((c) => c.race12v5 === 'DN').length;
  console.log(`\n--- Clean First-Touch Race (within 24h, pure price order) ---`);
  console.log(`  +4% before -4%  : ${r44} UP vs ${r44Dn} DN (${((r44 / Math.max(1, r44 + r44Dn)) * 100).toFixed(1)}% of decided)`);
  console.log(`  +8% before -5%  : ${r85} UP vs ${r85Dn} DN (${((r85 / Math.max(1, r85 + r85Dn)) * 100).toFixed(1)}% of decided)`);
  console.log(`  +12% before -5% : ${r125} UP vs ${r125Dn} DN (${((r125 / Math.max(1, r125 + r125Dn)) * 100).toFixed(1)}% of decided)`);

  // Segment breakdown (if > 1 segment)
  const segs = [...new Set(calls.map((c) => c.seg))];
  if (segs.length > 1) {
    console.log(`\n--- Breakdown by Market Regime Segment ---`);
    for (const seg of segs) {
      const sc = calls.filter((c) => c.seg === seg);
      const up24 = sc.filter((c) => c.r1440 !== null && c.r1440 > 0).length;
      const hit8 = sc.filter((c) => c.mfe1440 >= 8).length;
      const r85u = sc.filter((c) => c.race8v5 === 'UP').length;
      const r85d = sc.filter((c) => c.race8v5 === 'DN').length;
      console.log(
        `  ${seg.padEnd(10)} | n=${String(sc.length).padStart(3)} | MFE24 Avg=${fmtPct(avg(sc.map((c) => c.mfe1440))).padStart(7)} Med=${fmtPct(med(sc.map((c) => c.mfe1440))).padStart(7)} | MAE24 Avg=${fmtPct(avg(sc.map((c) => c.mae1440))).padStart(7)} | Hit+8%=${((hit8 / sc.length) * 100).toFixed(1)}% | +8v-5=${r85u}/${r85d} | 24hUp=${((up24 / sc.length) * 100).toFixed(1)}%`
      );
    }
  }

  // Detailed per-call table (show ALL for blind test, or top/sample + summary if huge)
  console.log(`\n--- Detailed Call Table (${calls.length <= 120 ? 'ALL CALLS' : 'FIRST 60 + TOP 15'}) ---`);
  console.log(`  Time (UTC)       | Symbol       | Seg      | Trig15m | VolX  | MFE1h  | MFE12h | MFE24h | MAE24h | PeakT  | Ret4h  | Ret24h | +8v-5`);
  const list = calls.length <= 120 ? calls : calls.slice(0, 60);
  for (const c of list) {
    console.log(
      `  ${fmtTs(c.entryTs)} | ${c.sym.padEnd(12)} | ${c.seg.padEnd(8)} | ${fmtPct(c.trigRet15, 1).padStart(7)} | ${c.trigVol15X.toFixed(1).padStart(4)}x | ${fmtPct(c.mfe60, 1).padStart(6)} | ${fmtPct(c.mfe720, 1).padStart(6)} | ${fmtPct(c.mfe1440, 1).padStart(6)} | ${fmtPct(c.mae1440, 1).padStart(6)} | ${(c.minToMfe1440 / 60).toFixed(1).padStart(5)}h | ${c.r240 !== null ? fmtPct(c.r240, 1).padStart(6) : '   n/a'} | ${c.r1440 !== null ? fmtPct(c.r1440, 1).padStart(6) : '   n/a'} | ${c.race8v5.padEnd(4)}`
    );
  }
}

async function runSegments(segments, signalWindow = null) {
  // signalWindow = optional { startTs, endTs } — only emit calls inside this window, but still track full 24h after!
  const calls = [];

  for (const seg of segments) {
    const allSyms = [...new Set(seg.chunks.flatMap((c) => c.syms))];
    const staticCtx = await loadStaticCtx(seg.k15Dir, allSyms);
    const sigCd = new Map();
    const armed = new Map();
    const active = new Map(); // sym -> array of open call trackers (12h cd means <=2 overlapping per sym)

    for (const ch of seg.chunks) {
      const syms = ch.syms.filter((s) => staticCtx.has(s));
      const perp1mMap = new Map();
      const rangeCache = new Map();

      for (const sym of syms) {
        try {
          const p = seg.gzipped
            ? path.join(ch.dir, `${sym}.json.gz`)
            : path.join(ch.dir, `${sym}.json`);
          const raw = await fs.readFile(p);
          const perp1m = seg.gzipped ? JSON.parse(zlib.gunzipSync(raw).toString('utf8')) : JSON.parse(raw.toString('utf8'));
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

        // 1. Update open indication trackers (pure price excursion, NO bot/SL/TP)
        for (const [sym, arr] of [...active.entries()]) {
          const m1 = perp1mMap.get(sym);
          const idx1 = m1?.p1Idx.get(ts);
          const keep = [];
          for (const c of arr) {
            if (idx1 === undefined) {
              if (ts - c.entryTs > 26 * HOUR_MS) calls.push(c);
              else keep.push(c);
              continue;
            }
            const b1 = m1.perp1m[idx1];
            c.mins++;
            const hi = ((b1[2] - c.entry) / c.entry) * 100;
            const lo = ((b1[3] - c.entry) / c.entry) * 100;
            const cl = ((b1[4] - c.entry) / c.entry) * 100;

            if (c.mins <= 60)   { if (hi > c.mfe60) c.mfe60 = hi; if (lo < c.mae60) c.mae60 = lo; }
            if (c.mins <= 240)  { if (hi > c.mfe240) c.mfe240 = hi; if (lo < c.mae240) c.mae240 = lo; }
            if (c.mins <= 480)  { if (hi > c.mfe480) c.mfe480 = hi; if (lo < c.mae480) c.mae480 = lo; }
            if (c.mins <= 720)  { if (hi > c.mfe720) c.mfe720 = hi; if (lo < c.mae720) c.mae720 = lo; }
            if (c.mins <= 1440) {
              if (hi > c.mfe1440) { c.mfe1440 = hi; c.minToMfe1440 = c.mins; }
              if (lo < c.mae1440) c.mae1440 = lo;
              if (c.race4v4 === 'NONE') {
                if (lo <= -4) c.race4v4 = 'DN';
                else if (hi >= 4) c.race4v4 = 'UP';
              }
              if (c.race8v5 === 'NONE') {
                if (lo <= -5) c.race8v5 = 'DN';
                else if (hi >= 8) c.race8v5 = 'UP';
              }
              if (c.race12v5 === 'NONE') {
                if (lo <= -5) c.race12v5 = 'DN';
                else if (hi >= 12) c.race12v5 = 'UP';
              }
            }

            if (c.mins === 15) c.r15 = cl;
            if (c.mins === 30) c.r30 = cl;
            if (c.mins === 60) c.r60 = cl;
            if (c.mins === 120) c.r120 = cl;
            if (c.mins === 240) c.r240 = cl;
            if (c.mins === 480) c.r480 = cl;
            if (c.mins === 720) c.r720 = cl;
            if (c.mins === 1440) c.r1440 = cl;

            if (c.mins >= 1440) calls.push(c);
            else keep.push(c);
          }
          if (keep.length) active.set(sym, keep);
          else active.delete(sym);
        }

        // 2. Armed retests -> emit call at next bar open (raw market price, NO slippage/bot)
        for (const [sym, a] of [...armed.entries()]) {
          if (ts - a.armedTs > 30 * 60_000) { armed.delete(sym); continue; }
          const m1 = perp1mMap.get(sym); const idx1 = m1?.p1Idx.get(ts);
          if (idx1 === undefined || idx1 < 1) continue;
          const b1 = m1.perp1m[idx1], prev1 = m1.perp1m[idx1 - 1];
          if (b1[2] > a.peak) a.peak = b1[2];
          const pbPct = ((a.peak - b1[4]) / a.peak) * 100;
          if (pbPct >= 2.0 && pbPct <= 4.5 && b1[4] > b1[1] && b1[4] > prev1[2]) {
            armed.delete(sym);
            const nextIdx = idx1 + 1 < m1.perp1m.length ? idx1 + 1 : idx1;
            const entry = nextIdx > idx1 ? m1.perp1m[nextIdx][1] : b1[4];
            const rec = {
              sym, seg: seg.name, entryTs: ts, entry,
              trigRet15: a.ret15, trigVol15X: a.vol15X, range3dPct: a.range3dPct,
              mins: 0,
              mfe60: 0, mae60: 0, mfe240: 0, mae240: 0, mfe480: 0, mae480: 0,
              mfe720: 0, mae720: 0, mfe1440: 0, mae1440: 0, minToMfe1440: 0,
              r15: null, r30: null, r60: null, r120: null, r240: null, r480: null, r720: null, r1440: null,
              race4v4: 'NONE', race8v5: 'NONE', race12v5: 'NONE'
            };
            const arr = active.get(sym) || [];
            arr.push(rec);
            active.set(sym, arr);
          }
        }

        // 3. Signals (only inside signalWindow if specified)
        if (signalWindow && (ts < signalWindow.startTs || ts > signalWindow.endTs)) continue;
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
          armed.set(sym, { armedTs: ts, peak: b1[2], ret15, vol15X, range3dPct: r3.range3dPct });
          sigCd.set(sym, ts + COOLDOWN_MS);
        }
      }
    }

    for (const arr of active.values()) {
      for (const c of arr) calls.push(c);
    }
  }

  return finalizeCalls(calls).sort((a, b) => a.entryTs - b.entryTs);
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

  // ---- TEST 1: RANDOM 7-DAY 1m BLIND TEST (untouched H2 2025 month) ----
  const h2Roster = JSON.parse(await fs.readFile('/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/roster_h2_2025.json', 'utf8'));
  const untouchedMonths = ['2025-08', '2025-09', '2025-10', '2025-11'];
  const pickMo = untouchedMonths[crypto.randomInt(0, untouchedMonths.length)];
  const [yr, mo] = pickMo.split('-').map(Number);
  const startDay = crypto.randomInt(4, 21); // leaves >=3d prior for dormancy & >=1d after for 24h follow-through
  const blindStart = Date.UTC(yr, mo - 1, startDay, 0, 0, 0);
  const blindEnd = blindStart + 7 * DAY_MS - 60_000;
  const monthEnd = Date.UTC(yr, mo, 1) - 60_000;

  const blindSyms = h2Roster.monthSymbols?.[pickMo] || h2Roster.symbols || [];
  const blindSegments = [{
    name: `BLIND_${pickMo}`,
    gzipped: true,
    k15Dir: '/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/klines15m',
    chunks: [{
      label: pickMo,
      start: blindStart,
      end: Math.min(monthEnd, blindEnd + DAY_MS + 60 * 60_000),
      dir: `/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/chunks_1m/${pickMo}`,
      syms: blindSyms
    }]
  }];

  const blindBtc = await getBtcMove('/Users/tenebrisx/token_scanner_cache/token_scanner_2025_h2/klines15m/BTCUSDT.json', blindStart, blindEnd);
  const blindCalls = await runSegments(blindSegments, { startTs: blindStart, endTs: blindEnd });
  printSummary(
    `TEST 1: RANDOM 7-DAY 1m BLIND TEST (${fmtTs(blindStart)} -> ${fmtTs(blindEnd)} UTC)`,
    blindCalls,
    blindBtc
  );

  // ---- TEST 2: FULL 365-DAY CACHED 1m DATA (2026) ----
  const h1Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_2026_h1/roster_h1.json', 'utf8'));
  const q3Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_90d_oos/roster_oos.json', 'utf8'));
  const q4Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_90d/roster_90d.json', 'utf8'));

  const segments2026 = [
    {
      name: 'H1_2026', gzipped: true,
      k15Dir: '/tmp/token_scanner_2026_h1/klines15m',
      chunks: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'].map((m, i) => ({
        label: m, start: Date.UTC(2026, i, 1),
        end: i === 5 ? h1Roster.endTs : Date.UTC(2026, i + 1, 1) - 60_000,
        dir: `/tmp/token_scanner_2026_h1/chunks_1m/${m}`, syms: h1Roster.monthSymbols[m]
      }))
    },
    {
      name: 'Q3_BULL', gzipped: false,
      k15Dir: '/tmp/token_scanner_90d_oos/klines15m',
      chunks: [0, 1, 2].map((i) => ({
        label: `Q3-M${i + 1}`,
        start: q3Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q3Roster.endTs + 14 * 60_000 : q3Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `/tmp/token_scanner_90d_oos/chunks_1m/c${i + 1}`, syms: q3Roster.chunkSymbols[i] || []
      }))
    },
    {
      name: 'Q4_BEAR', gzipped: false,
      k15Dir: '/tmp/token_scanner_90d/klines15m',
      chunks: [0, 1, 2].map((i) => ({
        label: `Q4-M${i + 1}`,
        start: q4Roster.startTs + i * 30 * DAY_MS,
        end: i === 2 ? q4Roster.endTs + 14 * 60_000 : q4Roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
        dir: `/tmp/token_scanner_90d/chunks_v2/c${i + 1}`, syms: q4Roster.chunkSymbols[i] || []
      }))
    }
  ];

  const calls2026 = await runSegments(segments2026, null);
  printSummary(
    `TEST 2: FULL 365-DAY CACHED 1m DATA (2026: H1 -31% | Q3 +40% | Q4 -41%)`,
    calls2026,
    'H1 -31.0% | Q3 +40.0% | Q4 -41.4%'
  );

  console.log(`\nCompleted in ${((Date.now() - t0) / 60_000).toFixed(1)} min.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
