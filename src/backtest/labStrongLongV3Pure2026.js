/**
 * PURE STRONG_LONG V3 STRUCTURAL ABLATION LAB — FULL 365-DAY 2026
 *
 * - SOLELY STRONG_LONG (zero PnL from any shorts or other strategies!).
 * - Keeps H2 2025 100% SEALED!
 * - Baseline: BASE_RS_FRESH (exact winner from labStrongLongPure2026.js: REAL +32.5%, STRESS -1.8%)
 * - Tests each structural & autopsy-backed fix ONE AT A TIME, plus clean combos (REAL + STRESS):
 *     1. BASE_RS_FRESH   : Exact +RS_FRESH baseline (sl>=2.0 ATR, tp1 1.8 ATR @ 50%, maxPos 5, loose BTC)
 *     2. FIX_BTC_STRICT  : Strict BTC regime (btcAboveEma7d && btc4h >= -0.5, removes bear loophole)
 *     3. FIX_RR_TIGHT    : Better R:R (sl capped at 1.5 ATR, tp1 2.2 ATR @ 35%, tp2 4.5 ATR)
 *     4. FIX_OI_CAP      : Anti-overheating OI cap (oiChange24h <= 35% && oiChange1h <= 6%)
 *     5. FIX_CANDLE_QUAL : Entry quality (lowerWickPct >= 15% && bodyPct <= 60%)
 *     6. FIX_CORR_CAP2   : Same-side correlation throttle (maxPos = 2)
 *     7. FIX_BTC_EXIT    : Early BTC-flip exit (mins>=15 && !tp1Done && (btc1h<=-0.8 || btc4h<=-1.5))
 *     8. FIX_BREADTH_40  : Market breadth (>=40% of top-18 roster above EMA20_15m)
 *     9. COMBO_STRUCT    : FIX_BTC_STRICT + FIX_RR_TIGHT + FIX_CORR_CAP2
 *    10. COMBO_FULL      : FIX_BTC_STRICT + FIX_RR_TIGHT + FIX_OI_CAP + FIX_CANDLE_QUAL + FIX_BTC_EXIT
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const START_BALANCE = 1000;
const LIQ_MMR = 0.005;
const MAX_HOLD_1M = 480;

const FRICTIONS = {
  REAL:   { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 },
  STRESS: { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 }
};

const BASE_W_CFG = { leverage: 3, maxPos: 5, tp1ScaleOutPct: 0.50, catSlPct: 0.10, compPct: 0.22, minMargin: 25, maxMargin: 1000, riskCapPct: 0.05, lossCdMs: 3 * HOUR_MS };

const MODELS = [
  { id: 'BASE_RS_FRESH',   label: '1. BASE_RS_FRESH (exact +RS_FRESH control)',                     maxPos: 5, tp1Scale: 0.50, tightRR: false, btcStrict: false, oiCap: false, candleQual: false, btcExit: false, breadth: false },
  { id: 'FIX_BTC_STRICT',  label: '2. FIX_BTC_STRICT (btcAboveEma7d && btc4h>=-0.5)',               maxPos: 5, tp1Scale: 0.50, tightRR: false, btcStrict: true,  oiCap: false, candleQual: false, btcExit: false, breadth: false },
  { id: 'FIX_RR_TIGHT',    label: '3. FIX_RR_TIGHT (SL<=1.5ATR, TP1 2.2@35%, TP2 4.5)',            maxPos: 5, tp1Scale: 0.35, tightRR: true,  btcStrict: false, oiCap: false, candleQual: false, btcExit: false, breadth: false },
  { id: 'FIX_OI_CAP',      label: '4. FIX_OI_CAP (oi24h<=35% && oi1h<=6%)',                         maxPos: 5, tp1Scale: 0.50, tightRR: false, btcStrict: false, oiCap: true,  candleQual: false, btcExit: false, breadth: false },
  { id: 'FIX_CANDLE_QUAL', label: '5. FIX_CANDLE_QUAL (lWick>=15% && body<=60%)',                   maxPos: 5, tp1Scale: 0.50, tightRR: false, btcStrict: false, oiCap: false, candleQual: true,  btcExit: false, breadth: false },
  { id: 'FIX_CORR_CAP2',   label: '6. FIX_CORR_CAP2 (maxPos=2 concurrent longs)',                   maxPos: 2, tp1Scale: 0.50, tightRR: false, btcStrict: false, oiCap: false, candleQual: false, btcExit: false, breadth: false },
  { id: 'FIX_BTC_EXIT',    label: '7. FIX_BTC_EXIT (cut @15m+ if btc1h<=-0.8 | btc4h<=-1.5)',       maxPos: 5, tp1Scale: 0.50, tightRR: false, btcStrict: false, oiCap: false, candleQual: false, btcExit: true,  breadth: false },
  { id: 'FIX_BREADTH_40',  label: '8. FIX_BREADTH_40 (>=40% top-18 > EMA20_15m)',                   maxPos: 5, tp1Scale: 0.50, tightRR: false, btcStrict: false, oiCap: false, candleQual: false, btcExit: false, breadth: true  },
  { id: 'COMBO_STRUCT',    label: '9. COMBO_STRUCT (BTC_STRICT + RR_TIGHT + CORR_CAP2)',            maxPos: 2, tp1Scale: 0.35, tightRR: true,  btcStrict: true,  oiCap: false, candleQual: false, btcExit: false, breadth: false },
  { id: 'COMBO_FULL',      label: '10. COMBO_FULL (BTC_STRICT+RR_TIGHT+OI_CAP+CANDLE+BTC_EXIT)',    maxPos: 5, tp1Scale: 0.35, tightRR: true,  btcStrict: true,  oiCap: true,  candleQual: true,  btcExit: true,  breadth: false }
];

function computeTakerWindowPct(bars, endIdx, lookback) {
  const start = Math.max(0, endIdx - lookback + 1);
  let net = 0, tot = 0;
  for (let i = start; i <= endIdx; i++) {
    const b = bars[i]; if (!b || b[5] <= 0) continue;
    net += b[6] - Math.max(0, b[5] - b[6]); tot += b[5];
  }
  return tot > 0 ? (net / tot) * 100 : 0;
}
function compute1mTakerCvd(bars, endIdx) {
  const b1 = computeTakerWindowPct(bars, endIdx, 1);
  const b15 = computeTakerWindowPct(bars, endIdx, 15);
  return Number(Math.max(-100, Math.min(100, (b1 * 0.7 + b15 * 0.3) * 3.5)).toFixed(1));
}
function getLatestFundingAt(fundingArr, barTime) {
  let latest = null;
  for (let i = 0; i < fundingArr.length; i++) {
    if (fundingArr[i].time <= barTime) latest = fundingArr[i];
    else break;
  }
  return latest ? latest.rate : 0;
}
function applyAdverseFill(price, slipPct, isEntry) {
  const mult = slipPct / 100;
  return isEntry ? price * (1 + mult) : price * (1 - mult);
}
function getLiqPrice(entry, lev) {
  const dist = Math.max(0.01, (1 / lev) - LIQ_MMR);
  return entry * (1 - dist);
}
function computeEmaSeries(candles, period) {
  const k = 2 / (period + 1);
  const out = new Float64Array(candles.length);
  for (let i = 0; i < candles.length; i++) out[i] = i === 0 ? candles[i].close : candles[i].close * k + out[i - 1] * (1 - k);
  return out;
}
function computeAtr14(candles) {
  if (candles.length < 15) return candles.at(-1)?.close * 0.015 || 1;
  let sum = 0;
  for (let i = candles.length - 14; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1].close;
    sum += Math.max(c.high - c.low, Math.abs(c.high - p), Math.abs(c.low - p));
  }
  return sum / 14;
}
function computeVwap(candles) {
  let pv = 0, v = 0;
  const start = Math.max(0, candles.length - 48);
  for (let i = start; i < candles.length; i++) {
    const c = candles[i];
    const tp = (c.high + c.low + c.close) / 3;
    pv += tp * c.volume; v += c.volume;
  }
  return v > 0 ? pv / v : 0;
}
function summarize(st) {
  const w = st.closed.filter((t) => t.usd > 0), l = st.closed.filter((t) => t.usd <= 0);
  const gw = w.reduce((a, t) => a + t.usd, 0), gl = Math.abs(l.reduce((a, t) => a + t.usd, 0));
  const eq = START_BALANCE + st.realizedUsd;
  const roi = ((eq - START_BALANCE) / START_BALANCE) * 100;
  const bySeg = {};
  const byReason = {};
  for (const t of st.closed) {
    bySeg[t.seg] = bySeg[t.seg] || { n: 0, w: 0, usd: 0 };
    bySeg[t.seg].n++; if (t.usd > 0) bySeg[t.seg].w++; bySeg[t.seg].usd += t.usd;
    byReason[t.exitReason] = (byReason[t.exitReason] || 0) + 1;
  }
  return {
    eq, roi, trades: st.closed.length, wins: w.length, losses: l.length,
    wr: st.closed.length ? (w.length / st.closed.length) * 100 : 0,
    pf: gl > 0 ? gw / gl : (gw > 0 ? 9.99 : 0),
    dd: st.maxDd, liqs: st.liqCount,
    avgW: w.length ? gw / w.length : 0,
    avgL: l.length ? -gl / l.length : 0,
    bySeg, byReason
  };
}

async function main() {
  const t0 = Date.now();
  const h1Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_2026_h1/roster_h1.json', 'utf8'));
  const q3Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_90d_oos/roster_oos.json', 'utf8'));
  const q4Roster = JSON.parse(await fs.readFile('/tmp/token_scanner_90d/roster_90d.json', 'utf8'));

  const segments = [
    {
      name: 'H1_2026', gzipped: true,
      rosterPath: '/tmp/token_scanner_2026_h1/roster_h1.json',
      k15Dir: '/tmp/token_scanner_2026_h1/klines15m',
      fundDir: '/tmp/token_scanner_2026_h1/funding',
      metDir: '/tmp/token_scanner_2026_h1/metrics_h1',
      chunks: [
        { label: '2026-01', start: Date.UTC(2026, 0, 1), end: Date.UTC(2026, 1, 1) - 60_000, dir: '/tmp/token_scanner_2026_h1/chunks_1m/2026-01', syms: h1Roster.monthSymbols['2026-01'] },
        { label: '2026-02', start: Date.UTC(2026, 1, 1), end: Date.UTC(2026, 2, 1) - 60_000, dir: '/tmp/token_scanner_2026_h1/chunks_1m/2026-02', syms: h1Roster.monthSymbols['2026-02'] },
        { label: '2026-03', start: Date.UTC(2026, 2, 1), end: Date.UTC(2026, 3, 1) - 60_000, dir: '/tmp/token_scanner_2026_h1/chunks_1m/2026-03', syms: h1Roster.monthSymbols['2026-03'] },
        { label: '2026-04', start: Date.UTC(2026, 3, 1), end: Date.UTC(2026, 4, 1) - 60_000, dir: '/tmp/token_scanner_2026_h1/chunks_1m/2026-04', syms: h1Roster.monthSymbols['2026-04'] },
        { label: '2026-05', start: Date.UTC(2026, 4, 1), end: Date.UTC(2026, 5, 1) - 60_000, dir: '/tmp/token_scanner_2026_h1/chunks_1m/2026-05', syms: h1Roster.monthSymbols['2026-05'] },
        { label: '2026-06', start: Date.UTC(2026, 5, 1), end: h1Roster.endTs,                 dir: '/tmp/token_scanner_2026_h1/chunks_1m/2026-06', syms: h1Roster.monthSymbols['2026-06'] }
      ]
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
        dir: `/tmp/token_scanner_90d_oos/chunks_1m/c${i + 1}`,
        syms: q3Roster.chunkSymbols[i] || []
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
        dir: `/tmp/token_scanner_90d/chunks_v2/c${i + 1}`,
        syms: q4Roster.chunkSymbols[i] || []
      }))
    }
  ];

  const states = MODELS.flatMap((m) =>
    ['REAL', 'STRESS'].map((fName) => ({
      m, fName, friction: FRICTIONS[fName],
      open: new Map(), pending: [], closed: [], lossCooldown: new Map(),
      realizedUsd: 0, peakEquity: START_BALANCE, maxDd: 0, liqCount: 0
    }))
  );
  const cdSl = new Map();
  console.log(`\n=== PURE STRONG_LONG V3 STRUCTURAL ABLATION — FULL 365-DAY 2026 (H2 2025 SEALED) ===\n`);

  for (const seg of segments) {
    const roster = JSON.parse(await fs.readFile(seg.rosterPath, 'utf8'));
    const btc15 = JSON.parse(await fs.readFile(path.join(seg.k15Dir, 'BTCUSDT.json'), 'utf8'));
    const btcIdx = new Map(btc15.map((b, i) => [b[0], i]));
    const ema7d = new Float64Array(btc15.length);
    const k7 = 2 / (672 + 1);
    for (let i = 0; i < btc15.length; i++) ema7d[i] = i === 0 ? btc15[i][4] : btc15[i][4] * k7 + ema7d[i - 1] * (1 - k7);

    const staticCtx = new Map();
    for (const sym of new Set(seg.chunks.flatMap((c) => c.syms))) {
      try {
        const bars15 = JSON.parse(await fs.readFile(path.join(seg.k15Dir, `${sym}.json`), 'utf8'));
        const fundingArr = JSON.parse(await fs.readFile(path.join(seg.fundDir, `${sym}.json`), 'utf8'));
        const metrics = JSON.parse(await fs.readFile(path.join(seg.metDir, `${sym}.json`), 'utf8'));
        const p15Idx = new Map();
        const volPref15 = new Float64Array(bars15.length + 1);
        const candles15Obj = new Array(bars15.length);
        for (let i = 0; i < bars15.length; i++) {
          const b = bars15[i]; p15Idx.set(b[0], i); volPref15[i + 1] = volPref15[i] + b[6];
          candles15Obj[i] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] };
        }
        const ema20Arr = computeEmaSeries(candles15Obj, 20);
        const ema50Arr = computeEmaSeries(candles15Obj, 50);
        const fMap = new Map();
        for (const f of fundingArr || []) fMap.set(Math.floor(f.time / 60_000) * 60_000, f.rate);
        staticCtx.set(sym, { candles15Obj, ema20Arr, ema50Arr, fundingArr: fundingArr || [], metrics, p15Idx, volPref15, fMap });
      } catch { /* skip */ }
    }

    for (const ch of seg.chunks) {
      const neededSet = new Set(ch.syms);
      for (const st of states) { for (const s of st.open.keys()) neededSet.add(s); for (const p of st.pending) neededSet.add(p.sym); }
      const perp1mMap = new Map();
      for (const sym of neededSet) {
        if (!staticCtx.has(sym)) continue;
        try {
          const perp1m = seg.gzipped
            ? JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(ch.dir, `${sym}.json.gz`))).toString('utf8'))
            : JSON.parse(await fs.readFile(path.join(ch.dir, `${sym}.json`), 'utf8'));
          if (!Array.isArray(perp1m) || perp1m.length < 500) continue;
          const p1Idx = new Map();
          for (let i = 0; i < perp1m.length; i++) p1Idx.set(perp1m[i][0], i);
          perp1mMap.set(sym, { perp1m, p1Idx });
        } catch { continue; }
      }

      let lastBreadthTs = -1;
      let breadthPct = 0.5;

      for (let ts = ch.start; ts <= ch.end; ts += 60_000) {
        const prev15 = Math.floor(ts / 900_000) * 900_000 - 900_000;
        const top18 = roster.rosterByTime[prev15] || [];
        const btc1hPct = roster.btcChange1hByTime[prev15] ?? 0;
        const btc24hPct = roster.btcChange24hByTime[prev15] ?? 0;
        const bi = btcIdx.get(prev15);
        const btcPrice = bi !== undefined ? btc15[bi][4] : 0;
        const btc4hPct = (bi !== undefined && bi >= 16) ? ((btcPrice - btc15[bi - 16][4]) / btc15[bi - 16][4]) * 100 : 0;
        const btcAboveEma7d = bi !== undefined && ema7d[bi] > 0 && btcPrice >= ema7d[bi];

        if (prev15 !== lastBreadthTs && top18.length > 0) {
          lastBreadthTs = prev15;
          let green = 0, valid = 0;
          for (const s of top18) {
            const sc = staticCtx.get(s); if (!sc) continue;
            const i15 = sc.p15Idx.get(prev15); if (i15 === undefined || i15 < 20) continue;
            valid++;
            if (sc.candles15Obj[i15].close > sc.ema20Arr[i15]) green++;
          }
          breadthPct = valid > 0 ? green / valid : 0.5;
        }

        // 1. Manage positions & fills
        for (const st of states) {
          const fr = st.friction;
          const m = st.m;
          const usedMargin = () => { let sum = 0; for (const t of st.open.values()) sum += t.margin; return sum; };
          while (st.pending.length) {
            const p = st.pending.shift();
            if (st.open.has(p.sym) || (st.lossCooldown.get(p.sym) || 0) > ts || st.open.size >= m.maxPos) continue;
            const m1 = perp1mMap.get(p.sym); const idx1 = m1?.p1Idx.get(ts); if (idx1 === undefined) continue;
            const b1 = m1.perp1m[idx1];
            const fillPrice = Number(applyAdverseFill(b1[1], fr.entrySlip, true).toPrecision(6));
            const sl = Number(Math.max(p.sl, fillPrice * (1 - BASE_W_CFG.catSlPct)).toPrecision(6));
            if (!(sl < fillPrice && p.tp1 > fillPrice && p.tp2 > fillPrice)) continue;

            const curEq = START_BALANCE + st.realizedUsd;
            let margin = Math.max(BASE_W_CFG.minMargin, Math.min(BASE_W_CFG.maxMargin, Number((curEq * BASE_W_CFG.compPct).toFixed(2))));
            const slDistFrac = (fillPrice - sl) / fillPrice;
            const riskMargin = (curEq * BASE_W_CFG.riskCapPct) / (BASE_W_CFG.leverage * Math.max(0.005, slDistFrac));
            margin = Math.max(BASE_W_CFG.minMargin, Math.min(margin, Number(riskMargin.toFixed(2))));
            if (curEq - usedMargin() < margin) continue;

            st.open.set(p.sym, {
              sym: p.sym, entry: fillPrice, lastPrice: fillPrice, sl,
              tp1: p.tp1, tp2: p.tp2, atr: p.atr,
              liqPrice: Number(getLiqPrice(fillPrice, BASE_W_CFG.leverage).toPrecision(6)),
              tp1Done: false, lockActive: false, lock2Active: false,
              mfeAtr: 0, mfeDist: 0, fundingPnlPct: 0, mins: 0,
              margin, notional: Number((margin * BASE_W_CFG.leverage).toFixed(2))
            });
          }

          for (const [sym, tr] of [...st.open.entries()]) {
            const m1 = perp1mMap.get(sym); const idx1 = m1?.p1Idx.get(ts); if (idx1 === undefined) continue;
            const b1 = m1.perp1m[idx1];
            tr.mins++; tr.lastPrice = b1[4];
            const atrDen = Math.max(tr.atr, tr.entry * 0.005);
            const favDist = Math.max(0, b1[2] - tr.entry);
            if (favDist / atrDen > tr.mfeAtr) tr.mfeAtr = favDist / atrDen;
            if (favDist > tr.mfeDist) tr.mfeDist = favDist;
            const fRate = staticCtx.get(sym)?.fMap.get(ts);
            if (fRate) tr.fundingPnlPct += -fRate * 100 * (tr.tp1Done ? (1 - m.tp1Scale) : 1.0);

            const liqHit = !tr.tp1Done && b1[3] <= tr.liqPrice;
            const slHit = b1[3] <= tr.sl;
            const tp1Hit = !tr.tp1Done && b1[2] >= tr.tp1;
            const tp2Hit = b1[2] >= tr.tp2;
            let exitPrice = null, exitReason = null;

            if (liqHit) { exitPrice = tr.liqPrice; exitReason = 'LIQUIDATED'; st.liqCount++; }
            else if (slHit) {
              const rawStop = Math.min(tr.sl, b1[1]);
              exitPrice = Number(applyAdverseFill(rawStop, fr.stopSlip, false).toPrecision(6));
              if (!tr.tp1Done && exitPrice <= tr.liqPrice) { exitPrice = tr.liqPrice; exitReason = 'LIQUIDATED'; st.liqCount++; }
              else exitReason = tr.lock2Active ? 'PROFIT_LOCK_2' : (tr.lockActive ? 'PROFIT_LOCK' : (tr.tp1Done ? 'BE_STOP' : 'HARD_SL'));
            } else if (tp2Hit) { exitPrice = tr.tp2; exitReason = 'TP2_HIT'; }
            else if (m.btcExit && !tr.tp1Done && tr.mins >= 15 && (btc1hPct <= -0.8 || btc4hPct <= -1.5)) {
              exitPrice = Number(applyAdverseFill(b1[4], fr.stopSlip, false).toPrecision(6));
              exitReason = 'BTC_FLIP_EXIT';
            } else {
              if (tp1Hit) { tr.tp1Done = true; tr.sl = tr.entry; }
              if (tr.tp1Done && !tr.lockActive && tr.mfeAtr >= 2.2) {
                const lockSl = tr.entry + tr.atr * 1.0;
                if (lockSl > tr.sl) { tr.sl = Number(lockSl.toPrecision(6)); tr.lockActive = true; }
              }
              if (tr.tp1Done && !tr.lock2Active) {
                const tp2Dist = tr.tp2 - tr.entry;
                if (tp2Dist > 0 && tr.mfeDist >= tp2Dist * 0.75) {
                  const lock2Sl = tr.entry + tp2Dist * 0.50;
                  if (lock2Sl > tr.sl) { tr.sl = Number(lock2Sl.toPrecision(6)); tr.lock2Active = true; }
                }
              }
              if (tr.mins >= MAX_HOLD_1M) {
                exitPrice = Number(applyAdverseFill(b1[4], fr.entrySlip, false).toPrecision(6));
                exitReason = 'TIME_EXIT';
              }
            }

            if (exitPrice !== null) {
              let net, usd;
              if (exitReason === 'LIQUIDATED') { usd = Number((-tr.margin).toFixed(2)); net = -100 / BASE_W_CFG.leverage; }
              else {
                const gross = tr.tp1Done
                  ? ((tr.tp1 - tr.entry) / tr.entry) * 100 * m.tp1Scale + ((exitPrice - tr.entry) / tr.entry) * 100 * (1 - m.tp1Scale)
                  : ((exitPrice - tr.entry) / tr.entry) * 100;
                net = Number((gross + tr.fundingPnlPct - fr.feeRt).toFixed(3));
                usd = Number(Math.max(-tr.margin, (net / 100) * tr.notional).toFixed(2));
              }
              st.realizedUsd = Number((st.realizedUsd + usd).toFixed(2));
              if (usd < 0) st.lossCooldown.set(sym, ts + BASE_W_CFG.lossCdMs);
              st.closed.push({ sym: tr.sym, netPct: net, usd, exitReason, seg: seg.name });
              st.open.delete(sym);
            }
          }
        }

        // 2. Signals — PURE RS_FRESH STRONG_LONG BASE
        const btcCrash = btc24hPct <= -3.0 || btc4hPct <= -2.0;
        if (!btcCrash && btc1hPct > -1.0 && (btcAboveEma7d || btc4hPct >= -0.5)) {
          for (const sym of top18) {
            if ((cdSl.get(sym) || 0) > ts) continue;
            const sc = staticCtx.get(sym), m1 = perp1mMap.get(sym); if (!sc || !m1) continue;
            const idx1 = m1.p1Idx.get(ts); if (idx1 === undefined || idx1 < 15) continue;
            const b1 = m1.perp1m[idx1], prev1m = m1.perp1m[idx1 - 1], price = b1[4];
            if (!(b1[4] > prev1m[2] && b1[4] > b1[1])) continue;

            const prevIdx15 = sc.p15Idx.get(prev15);
            if (prevIdx15 === undefined || prevIdx15 < 200) continue;
            const vol24hM = (sc.volPref15[prevIdx15 + 1] - sc.volPref15[prevIdx15 - 95]) / 1e6;
            if (vol24hM < 25) continue;

            const close24h = sc.candles15Obj[prevIdx15 - 95].close;
            const close4h = sc.candles15Obj[prevIdx15 - 16].close;
            const change24hPct = ((price - close24h) / close24h) * 100;
            const change4hPct = ((price - close4h) / close4h) * 100;
            const rs24h = change24hPct - btc24hPct;
            const rs4h = change4hPct - btc4hPct;
            if (change24hPct < 4 || change24hPct > 20 || rs24h < 3.0 || rs4h < 0.5) continue;

            const ema20 = sc.ema20Arr[prevIdx15];
            const ema50 = sc.ema50Arr[prevIdx15];
            if (!(ema20 > ema50 && price > ema50)) continue;

            const prevC = sc.candles15Obj[prevIdx15], prevC2 = sc.candles15Obj[prevIdx15 - 1];
            const isHigherLow15m = prevC.low > prevC2.low && price > prevC.close;
            if (!isHigherLow15m) continue;

            const slice60 = sc.candles15Obj.slice(Math.max(0, prevIdx15 - 59), prevIdx15 + 1);
            const atr = computeAtr14(slice60);
            const atrPct = (atr / price) * 100;
            if (atrPct < 2.0) continue;

            const atrDen = Math.max(atr, price * 0.005);
            const vwap = computeVwap(slice60);
            const distEmaAtr = Math.abs(price - ema20) / atrDen;
            const distVwapAtr = vwap > 0 ? (price - vwap) / atrDen : 0;
            if (!(distEmaAtr <= 1.2 && distVwapAtr >= -0.5 && distVwapAtr <= 1.8)) continue;

            const spotCvdSlope = Number((compute1mTakerCvd(m1.perp1m, idx1) * 0.72).toFixed(1));
            if (spotCvdSlope < 20) continue;

            const prev1h = Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS;
            const oiUsd = sc.metrics.oi1h?.[prev1h] || 0;
            const oi1hAgo = sc.metrics.oi1h?.[prev1h - HOUR_MS] || oiUsd;
            const oi24hAgo = sc.metrics.oi1h?.[prev1h - 24 * HOUR_MS] || oiUsd;
            const oiChange1h = oiUsd > 0 && oi1hAgo > 0 ? ((oiUsd - oi1hAgo) / oi1hAgo) * 100 : 0;
            const oiChange24h = oiUsd > 0 && oi24hAgo > 0 ? ((oiUsd - oi24hAgo) / oi24hAgo) * 100 : 0;
            const fundingRate = getLatestFundingAt(sc.fundingArr, ts);
            const retailPct = sc.metrics.retail1h?.[prev1h] ?? 50;
            if (!(fundingRate <= 0.0002 && oiChange1h >= 0.0 && retailPct < 65)) continue;

            const prevRange = Math.max(1e-9, prevC.high - prevC.low);
            const lowerWickPct = ((Math.min(prevC.open, prevC.close) - prevC.low) / prevRange) * 100;
            const bodyPct = (Math.abs(prevC.close - prevC.open) / prevRange) * 100;

            const slLoose = Number(Math.min(prevC.low - atr * 0.6, price - atr * 2.0).toPrecision(6));
            const tp1Loose = Number((price + atr * 1.8).toPrecision(6));
            const tp2Loose = Number((price + atr * 4.0).toPrecision(6));

            const slTight = Number(Math.max(prevC.low - atr * 0.4, price - atr * 1.5).toPrecision(6));
            const tp1Tight = Number((price + atr * 2.2).toPrecision(6));
            const tp2Tight = Number((price + atr * 4.5).toPrecision(6));

            for (const st of states) {
              const m = st.m;
              if (m.btcStrict && !(btcAboveEma7d && btc4hPct >= -0.5)) continue;
              if (m.oiCap && !(oiChange24h <= 35 && oiChange1h <= 6)) continue;
              if (m.candleQual && !(lowerWickPct >= 15 && bodyPct <= 60)) continue;
              if (m.breadth && breadthPct < 0.40) continue;

              const sl = m.tightRR ? slTight : slLoose;
              const tp1 = m.tightRR ? tp1Tight : tp1Loose;
              const tp2 = m.tightRR ? tp2Tight : tp2Loose;
              if (!(sl < price && tp1 > price && tp2 > tp1)) continue;
              if (st.pending.some((x) => x.sym === sym)) continue;
              st.pending.push({ sym, sl, tp1, tp2, atr });
            }
            cdSl.set(sym, ts + 4 * HOUR_MS);
          }
        }

        for (const st of states) {
          let uUsd = 0;
          for (const t of st.open.values()) {
            const raw = t.tp1Done ? ((t.tp1 - t.entry) / t.entry) * 100 * st.m.tp1Scale + ((t.lastPrice - t.entry) / t.entry) * 100 * (1 - st.m.tp1Scale) : ((t.lastPrice - t.entry) / t.entry) * 100;
            uUsd += Math.max(-t.margin, ((raw + t.fundingPnlPct) / 100) * t.notional);
          }
          const eq = START_BALANCE + st.realizedUsd + uUsd;
          if (eq > st.peakEquity) st.peakEquity = eq;
          const dd = st.peakEquity > 0 ? ((st.peakEquity - eq) / st.peakEquity) * 100 : 0;
          if (dd > st.maxDd) st.maxDd = dd;
        }
      }
    }
    console.log(`  [Done segment ${seg.name}] elapsed ${((Date.now() - t0) / 60_000).toFixed(1)} min`);
  }

  console.log(`\n=== PURE STRONG_LONG V3 STRUCTURAL LEADERBOARD ($1,000 Start | ZERO Other Strategies) ===`);
  for (const m of MODELS) {
    const r = summarize(states.find((s) => s.m.id === m.id && s.fName === 'REAL'));
    const s = summarize(states.find((s) => s.m.id === m.id && s.fName === 'STRESS'));
    const segStr = Object.entries(r.bySeg).map(([k, v]) => `${k} ${v.n}t (${v.w}W, ${v.usd >= 0 ? '+' : ''}$${v.usd.toFixed(0)})`).join(' | ');
    const rsnStr = Object.entries(r.byReason).map(([k, v]) => `${k}=${v}`).join(' ');
    console.log(`  ${m.label}`);
    console.log(`    REAL  : $${r.eq.toFixed(0)} (${r.roi >= 0 ? '+' : ''}${r.roi.toFixed(1)}%) | ${r.trades}t (${r.wins}W/${r.losses}L, ${r.wr.toFixed(1)}% WR) | PF ${r.pf.toFixed(2)} | DD ${r.dd.toFixed(1)}% | AvgW $${r.avgW.toFixed(1)} / AvgL $${r.avgL.toFixed(1)} | Liqs ${r.liqs}`);
    console.log(`    STRESS: $${s.eq.toFixed(0)} (${s.roi >= 0 ? '+' : ''}${s.roi.toFixed(1)}%) | ${s.trades}t (${s.wr.toFixed(1)}% WR) | PF ${s.pf.toFixed(2)} | DD ${s.dd.toFixed(1)}% | Liqs ${s.liqs}`);
    console.log(`    Segs  : ${segStr || '0 trades'}`);
    if (m.btcExit || m.tightRR || m.id === 'BASE_RS_FRESH') console.log(`    Exits : ${rsnStr}`);
  }
  console.log(`\nCompleted in ${((Date.now() - t0) / 60_000).toFixed(1)} min.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
