/**
 * PURE 5-LAYER STRONG_LONG BENCHMARK — FULL 365-DAY 2026 (H2 2025 SEALED)
 *
 * Implements the user's 5-Layer asymmetric Strong Long architecture:
 *   - Setup #1: FLUSH_LONG  (Sweep & reclaim / SFP of prior low, OI DROP flush, neg/neutral funding,
 *                            absorption wick + bullish CVD div / reclaim, target VWAP / origin)
 *   - Setup #2: TREND_LONG  (RS vs BTC, healthy dip near VWAP/EMA20, OI stable/mildly rising <=35% 24h,
 *                            neg/neutral funding, absorption wick, target prior swing high)
 *   - Hard Vetoes (score -> 0):
 *       1. TRAPPED_LONGS : price dropping + OI rising + positive funding
 *       2. BTC_RISK_OFF  : BTC 4h <= -2.0% || BTC 24h <= -3.0% || BTC 1h <= -1.0% (plus macro EMA14d variant)
 *       3. HIGH_CARRY_DRAG: fundingRate > +0.02% / 8h
 *   - Weighted 0-100 Conviction Score:
 *       30% Flush/Stretch | 30% Positioning | 25% Absorption & CVD Div | 15% Structure & R:R
 *
 * CLEAN ISOLATION: Every model has its own per-symbol cooldown Map (12h) — zero cross-model leakage!
 * HONEST DATA NOTE: Uses real 1m perp candles + taker buy vol, 15m klines, 8h funding, 1h OI.
 *   No real spot 1m candles, L2 ask-wall depth, or liquidation feed exist in the 2026 vault.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const START_BALANCE = 1000;
const LIQ_MMR = 0.005;
const MAX_HOLD_1M = 480;
const COOLDOWN_MS = 12 * HOUR_MS;

const FRICTIONS = {
  REAL:   { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 },
  STRESS: { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 }
};

const W_CFG = { leverage: 3, maxPos: 4, tp1Scale: 0.50, catSlPct: 0.10, compPct: 0.22, minMargin: 25, maxMargin: 1000, riskCapPct: 0.05, lossCdMs: 4 * HOUR_MS };

const MODELS = [
  { id: 'FLUSH_60',      label: '1. FLUSH_LONG (Score>=60, Sweep+OI Drop)',           allowFlush: true,  allowTrend: false, minScore: 60, minRR2: 0,   btcMacro: false },
  { id: 'FLUSH_75',      label: '2. FLUSH_LONG (Score>=75, Strict SFP)',              allowFlush: true,  allowTrend: false, minScore: 75, minRR2: 0,   btcMacro: false },
  { id: 'TREND_60',      label: '3. TREND_LONG (Score>=60, RS+Pullback+OI Stable)',   allowFlush: false, allowTrend: true,  minScore: 60, minRR2: 0,   btcMacro: false },
  { id: 'TREND_75',      label: '4. TREND_LONG (Score>=75, Strict Pullback)',         allowFlush: false, allowTrend: true,  minScore: 75, minRR2: 0,   btcMacro: false },
  { id: 'DUAL_65',       label: '5. DUAL_LONG (Flush+Trend, Score>=65)',              allowFlush: true,  allowTrend: true,  minScore: 65, minRR2: 0,   btcMacro: false },
  { id: 'DUAL_75',       label: '6. DUAL_LONG (Flush+Trend, Score>=75)',              allowFlush: true,  allowTrend: true,  minScore: 75, minRR2: 0,   btcMacro: false },
  { id: 'DUAL_RR25',     label: '7. DUAL_LONG + Hard 2.5R after friction (Score>=65)',allowFlush: true,  allowTrend: true,  minScore: 65, minRR2: 2.5, btcMacro: false },
  { id: 'DUAL_MACRO14',  label: '8. DUAL_LONG + BTC > EMA14d macro gate (Score>=65)', allowFlush: true,  allowTrend: true,  minScore: 65, minRR2: 0,   btcMacro: true  }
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
function computeCvdWindow(bars, endIdx, len = 15) {
  const start = Math.max(0, endIdx - len + 1);
  let cvd = 0;
  for (let i = start; i <= endIdx; i++) {
    const b = bars[i]; if (!b || b[5] <= 0) continue;
    cvd += b[6] - Math.max(0, b[5] - b[6]);
  }
  return cvd;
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
  return entry * (1 - Math.max(0.01, (1 / lev) - LIQ_MMR));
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
    pv += ((c.high + c.low + c.close) / 3) * c.volume;
    v += c.volume;
  }
  return v > 0 ? pv / v : 0;
}
function summarize(st) {
  const w = st.closed.filter((t) => t.usd > 0), l = st.closed.filter((t) => t.usd <= 0);
  const gw = w.reduce((a, t) => a + t.usd, 0), gl = Math.abs(l.reduce((a, t) => a + t.usd, 0));
  const eq = START_BALANCE + st.realizedUsd;
  const roi = ((eq - START_BALANCE) / START_BALANCE) * 100;
  const bySeg = {};
  const byType = {};
  for (const t of st.closed) {
    bySeg[t.seg] = bySeg[t.seg] || { n: 0, w: 0, usd: 0 };
    bySeg[t.seg].n++; if (t.usd > 0) bySeg[t.seg].w++; bySeg[t.seg].usd += t.usd;
    byType[t.setupType] = byType[t.setupType] || { n: 0, w: 0, usd: 0 };
    byType[t.setupType].n++; if (t.usd > 0) byType[t.setupType].w++; byType[t.setupType].usd += t.usd;
  }
  return {
    eq, roi, trades: st.closed.length, wins: w.length, losses: l.length,
    wr: st.closed.length ? (w.length / st.closed.length) * 100 : 0,
    pf: gl > 0 ? gw / gl : (gw > 0 ? 9.99 : 0),
    dd: st.maxDd, liqs: st.liqCount,
    avgW: w.length ? gw / w.length : 0,
    avgL: l.length ? -gl / l.length : 0,
    bySeg, byType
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

  // Isolated per-model cooldowns (zero cross-model leakage!)
  const states = MODELS.flatMap((m) =>
    ['REAL', 'STRESS'].map((fName) => ({
      m, fName, friction: FRICTIONS[fName],
      open: new Map(), pending: [], closed: [], lossCooldown: new Map(), sigCooldown: new Map(),
      realizedUsd: 0, peakEquity: START_BALANCE, maxDd: 0, liqCount: 0
    }))
  );

  console.log(`\n=== PURE 5-LAYER STRONG_LONG BENCHMARK — FULL 365-DAY 2026 (H2 2025 SEALED) ===\n`);

  for (const seg of segments) {
    const roster = JSON.parse(await fs.readFile(seg.rosterPath, 'utf8'));
    const btc15 = JSON.parse(await fs.readFile(path.join(seg.k15Dir, 'BTCUSDT.json'), 'utf8'));
    const btcIdx = new Map(btc15.map((b, i) => [b[0], i]));
    const ema14d = new Float64Array(btc15.length);
    const k14 = 2 / (1344 + 1);
    for (let i = 0; i < btc15.length; i++) ema14d[i] = i === 0 ? btc15[i][4] : btc15[i][4] * k14 + ema14d[i - 1] * (1 - k14);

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

      for (let ts = ch.start; ts <= ch.end; ts += 60_000) {
        const prev15 = Math.floor(ts / 900_000) * 900_000 - 900_000;
        const top18 = roster.rosterByTime[prev15] || [];
        const btc1hPct = roster.btcChange1hByTime[prev15] ?? 0;
        const btc24hPct = roster.btcChange24hByTime[prev15] ?? 0;
        const bi = btcIdx.get(prev15);
        const btcPrice = bi !== undefined ? btc15[bi][4] : 0;
        const btc4hPct = (bi !== undefined && bi >= 16) ? ((btcPrice - btc15[bi - 16][4]) / btc15[bi - 16][4]) * 100 : 0;
        const btcAboveEma14d = bi !== undefined && ema14d[bi] > 0 && btcPrice >= ema14d[bi];

        // 1. Manage fills & open trades
        for (const st of states) {
          const fr = st.friction;
          const usedMargin = () => { let sum = 0; for (const t of st.open.values()) sum += t.margin; return sum; };
          while (st.pending.length) {
            const p = st.pending.shift();
            if (st.open.has(p.sym) || (st.lossCooldown.get(p.sym) || 0) > ts || st.open.size >= W_CFG.maxPos) continue;
            const m1 = perp1mMap.get(p.sym); const idx1 = m1?.p1Idx.get(ts); if (idx1 === undefined) continue;
            const b1 = m1.perp1m[idx1];
            const fillPrice = Number(applyAdverseFill(b1[1], fr.entrySlip, true).toPrecision(6));
            const sl = Number(Math.max(p.sl, fillPrice * (1 - W_CFG.catSlPct)).toPrecision(6));
            if (!(sl < fillPrice && p.tp1 > fillPrice && p.tp2 > fillPrice)) continue;

            const curEq = START_BALANCE + st.realizedUsd;
            let margin = Math.max(W_CFG.minMargin, Math.min(W_CFG.maxMargin, Number((curEq * W_CFG.compPct).toFixed(2))));
            const slDistFrac = (fillPrice - sl) / fillPrice;
            const riskMargin = (curEq * W_CFG.riskCapPct) / (W_CFG.leverage * Math.max(0.005, slDistFrac));
            margin = Math.max(W_CFG.minMargin, Math.min(margin, Number(riskMargin.toFixed(2))));
            if (curEq - usedMargin() < margin) continue;

            st.open.set(p.sym, {
              sym: p.sym, setupType: p.setupType, entry: fillPrice, lastPrice: fillPrice, sl,
              tp1: p.tp1, tp2: p.tp2, atr: p.atr,
              liqPrice: Number(getLiqPrice(fillPrice, W_CFG.leverage).toPrecision(6)),
              tp1Done: false, lockActive: false, lock2Active: false,
              mfeAtr: 0, mfeDist: 0, fundingPnlPct: 0, mins: 0,
              margin, notional: Number((margin * W_CFG.leverage).toFixed(2))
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
            if (fRate) tr.fundingPnlPct += -fRate * 100 * (tr.tp1Done ? (1 - W_CFG.tp1Scale) : 1.0);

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
            else {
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
              if (exitReason === 'LIQUIDATED') { usd = Number((-tr.margin).toFixed(2)); net = -100 / W_CFG.leverage; }
              else {
                const gross = tr.tp1Done
                  ? ((tr.tp1 - tr.entry) / tr.entry) * 100 * W_CFG.tp1Scale + ((exitPrice - tr.entry) / tr.entry) * 100 * (1 - W_CFG.tp1Scale)
                  : ((exitPrice - tr.entry) / tr.entry) * 100;
                net = Number((gross + tr.fundingPnlPct - fr.feeRt).toFixed(3));
                usd = Number(Math.max(-tr.margin, (net / 100) * tr.notional).toFixed(2));
              }
              st.realizedUsd = Number((st.realizedUsd + usd).toFixed(2));
              if (usd < 0) st.lossCooldown.set(sym, ts + W_CFG.lossCdMs);
              st.closed.push({ sym: tr.sym, setupType: tr.setupType, netPct: net, usd, exitReason, seg: seg.name });
              st.open.delete(sym);
            }
          }
        }

        // 2. Hard veto: BTC_RISK_OFF (shared macro crash guard)
        const btcRiskOff = btc24hPct <= -3.0 || btc4hPct <= -2.0 || btc1hPct <= -1.0;
        if (!btcRiskOff) {
          for (const sym of top18) {
            const sc = staticCtx.get(sym), m1 = perp1mMap.get(sym); if (!sc || !m1) continue;
            const idx1 = m1.p1Idx.get(ts); if (idx1 === undefined || idx1 < 32) continue;
            const b1 = m1.perp1m[idx1], prev1m = m1.perp1m[idx1 - 1], price = b1[4];
            // Micro-structure confirmation: green 1m bar reclaiming prior 1m high
            if (!(b1[4] > prev1m[2] && b1[4] > b1[1])) continue;

            const prevIdx15 = sc.p15Idx.get(prev15);
            if (prevIdx15 === undefined || prevIdx15 < 96) continue;
            const vol24hM = (sc.volPref15[prevIdx15 + 1] - sc.volPref15[prevIdx15 - 95]) / 1e6;
            if (vol24hM < 25) continue;

            const fundingRate = getLatestFundingAt(sc.fundingArr, ts);
            // Hard veto: HIGH_CARRY_DRAG (> +0.02% per 8h)
            if (fundingRate > 0.0002) continue;

            const prev1h = Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS;
            const oiUsd = sc.metrics.oi1h?.[prev1h] || 0;
            const oi1hAgo = sc.metrics.oi1h?.[prev1h - HOUR_MS] || oiUsd;
            const oi24hAgo = sc.metrics.oi1h?.[prev1h - 24 * HOUR_MS] || oiUsd;
            const oiChange1h = oiUsd > 0 && oi1hAgo > 0 ? ((oiUsd - oi1hAgo) / oi1hAgo) * 100 : 0;
            const oiChange24h = oiUsd > 0 && oi24hAgo > 0 ? ((oiUsd - oi24hAgo) / oi24hAgo) * 100 : 0;

            const close4h = sc.candles15Obj[prevIdx15 - 16].close;
            const close24h = sc.candles15Obj[prevIdx15 - 95].close;
            const change4hPct = ((price - close4h) / close4h) * 100;
            const change24hPct = ((price - close24h) / close24h) * 100;
            const rs4h = change4hPct - btc4hPct;
            const rs24h = change24hPct - btc24hPct;

            // Hard veto: TRAPPED_LONGS (price dropping + OI rising + positive funding)
            if (change4hPct <= -1.0 && oiChange1h >= 1.5 && fundingRate > 0.00005) continue;
            // Hard veto: Late-stage parabolic exhaustion (> +60% 24h)
            if (change24hPct > 60) continue;

            const slice60 = sc.candles15Obj.slice(Math.max(0, prevIdx15 - 59), prevIdx15 + 1);
            const atr = computeAtr14(slice60);
            const atrPct = (atr / price) * 100;
            if (atrPct < 1.8) continue;
            const atrDen = Math.max(atr, price * 0.005);
            const vwap = computeVwap(slice60);
            const ema20 = sc.ema20Arr[prevIdx15];
            const ema50 = sc.ema50Arr[prevIdx15];
            const prevC = sc.candles15Obj[prevIdx15];
            const prevC2 = sc.candles15Obj[prevIdx15 - 1];
            const prevRange = Math.max(1e-9, prevC.high - prevC.low);
            const lowerWickPct = ((Math.min(prevC.open, prevC.close) - prevC.low) / prevRange) * 100;
            const bodyPct = (Math.abs(prevC.close - prevC.open) / prevRange) * 100;

            const taker1m = computeTakerWindowPct(m1.perp1m, idx1, 1);
            const taker15m = computeTakerWindowPct(m1.perp1m, idx1, 15);
            const cvdNow = computeCvdWindow(m1.perp1m, idx1, 15);
            const cvdPrev = computeCvdWindow(m1.perp1m, idx1 - 15, 15);
            const bullCvdDiv = prevC.low <= prevC2.low && cvdNow > cvdPrev;

            // --- Prior lows & highs for SFP / targets ---
            let priorLow16 = Infinity, priorHigh16 = 0;
            for (let k = prevIdx15 - 16; k < prevIdx15; k++) {
              const c = sc.candles15Obj[k];
              if (c.low < priorLow16) priorLow16 = c.low;
              if (c.high > priorHigh16) priorHigh16 = c.high;
            }
            const sweptAndReclaimed = prevC.low < priorLow16 && prevC.close > priorLow16;
            const distVwapAtr = vwap > 0 ? (price - vwap) / atrDen : 0;

            // === SETUP #1: FLUSH_LONG (Mean-Reversion / Liquidation Cascade) ===
            let flushScore = 0;
            let flushSl = 0, flushTp1 = 0, flushTp2 = 0, flushRR2 = 0;
            if (sweptAndReclaimed && distVwapAtr <= -0.3) {
              // 30% Flush/Stretch
              flushScore += 18;
              if (distVwapAtr <= -1.2) flushScore += 12;
              else if (distVwapAtr <= -0.7) flushScore += 7;
              // 30% Positioning (OI DROP flush + neutral/neg funding)
              if (oiChange1h <= -1.0 || oiChange24h <= -5.0) flushScore += 20;
              else if (oiChange1h < 0) flushScore += 10;
              if (fundingRate <= 0) flushScore += 10;
              else if (fundingRate <= 0.0001) flushScore += 5;
              // 25% Absorption & CVD div
              if (lowerWickPct >= 30) flushScore += 10;
              else if (lowerWickPct >= 18) flushScore += 5;
              if (bullCvdDiv) flushScore += 10;
              if (taker1m >= 10) flushScore += 5;
              // 15% Structure & R:R
              flushSl = Number(Math.min(prevC.low - atr * 0.35, price - atr * 1.4).toPrecision(6));
              flushTp1 = Number((vwap > price + atr * 1.0 ? vwap : price + atr * 1.8).toPrecision(6));
              flushTp2 = Number((Math.max(flushTp1 + atr * 1.2, priorHigh16, price + atr * 3.8)).toPrecision(6));
              const slDist = Math.max(1e-9, price - flushSl);
              flushRR2 = (flushTp2 - price) / slDist;
              if (price > prevC.close) flushScore += 5;
              if (flushRR2 >= 2.5) flushScore += 10;
              else if (flushRR2 >= 2.0) flushScore += 5;
            }

            // === SETUP #2: TREND_LONG (Trend Continuation / Pullback) ===
            let trendScore = 0;
            let trendSl = 0, trendTp1 = 0, trendTp2 = 0, trendRR2 = 0;
            const isHigherLow15m = prevC.low > prevC2.low && price > prevC.close;
            if (ema20 > ema50 && price > ema50 && rs24h >= 2.0 && rs4h >= 0.5 && change24hPct >= 3 && change24hPct <= 22 && isHigherLow15m) {
              // 30% Location & RS
              const distEmaAtr = Math.abs(price - ema20) / atrDen;
              if (distEmaAtr <= 1.2 && distVwapAtr >= -0.5 && distVwapAtr <= 1.8) trendScore += 18;
              if (rs24h >= 5.0 && rs4h >= 1.0) trendScore += 12;
              else trendScore += 6;
              // 30% Positioning (OI stable/mildly rising <=35% 24h & <=6% 1h + neutral/neg funding)
              if (oiChange24h <= 35 && oiChange1h >= 0 && oiChange1h <= 6) trendScore += 18;
              else if (oiChange24h <= 45 && oiChange1h >= 0) trendScore += 8;
              if (fundingRate <= 0) trendScore += 12;
              else if (fundingRate <= 0.0001) trendScore += 7;
              // 25% Absorption & calm candle
              if (lowerWickPct >= 15 && bodyPct <= 60) trendScore += 12;
              if (taker15m >= 5 && taker1m >= 10) trendScore += 8;
              if (bullCvdDiv || taker1m >= 20) trendScore += 5;
              // 15% Structure & R:R
              trendSl = Number(Math.min(prevC.low - atr * 0.5, price - atr * 1.9).toPrecision(6));
              trendTp1 = Number((price + atr * 1.8).toPrecision(6));
              trendTp2 = Number((Math.max(priorHigh16, price + atr * 4.2)).toPrecision(6));
              const slDist = Math.max(1e-9, price - trendSl);
              trendRR2 = (trendTp2 - price) / slDist;
              if (price >= vwap) trendScore += 5;
              if (trendRR2 >= 2.5) trendScore += 10;
              else if (trendRR2 >= 2.0) trendScore += 5;
            }

            if (flushScore === 0 && trendScore === 0) continue;

            for (const st of states) {
              const m = st.m;
              if (m.btcMacro && !btcAboveEma14d) continue;
              if ((st.sigCooldown.get(sym) || 0) > ts) continue;
              if (st.pending.some((x) => x.sym === sym)) continue;

              let chosen = null;
              if (m.allowFlush && flushScore >= m.minScore && flushRR2 >= m.minRR2) {
                chosen = { setupType: 'FLUSH', score: flushScore, sl: flushSl, tp1: flushTp1, tp2: flushTp2 };
              }
              if (m.allowTrend && trendScore >= m.minScore && trendRR2 >= m.minRR2) {
                if (!chosen || trendScore > chosen.score) {
                  chosen = { setupType: 'TREND', score: trendScore, sl: trendSl, tp1: trendTp1, tp2: trendTp2 };
                }
              }
              if (!chosen) continue;
              if (!(chosen.sl < price && chosen.tp1 > price && chosen.tp2 > chosen.tp1)) continue;

              st.pending.push({ sym, setupType: chosen.setupType, sl: chosen.sl, tp1: chosen.tp1, tp2: chosen.tp2, atr });
              st.sigCooldown.set(sym, ts + COOLDOWN_MS);
            }
          }
        }

        for (const st of states) {
          let uUsd = 0;
          for (const t of st.open.values()) {
            const raw = t.tp1Done ? ((t.tp1 - t.entry) / t.entry) * 100 * W_CFG.tp1Scale + ((t.lastPrice - t.entry) / t.entry) * 100 * (1 - W_CFG.tp1Scale) : ((t.lastPrice - t.entry) / t.entry) * 100;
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

  console.log(`\n=== PURE 5-LAYER STRONG_LONG LEADERBOARD ($1,000 Start | ZERO Other Strategies | 12h Isolated CD) ===`);
  for (const m of MODELS) {
    const r = summarize(states.find((s) => s.m.id === m.id && s.fName === 'REAL'));
    const s = summarize(states.find((s) => s.m.id === m.id && s.fName === 'STRESS'));
    const segStr = Object.entries(r.bySeg).map(([k, v]) => `${k} ${v.n}t (${v.w}W, ${v.usd >= 0 ? '+' : ''}$${v.usd.toFixed(0)})`).join(' | ');
    const typStr = Object.entries(r.byType).map(([k, v]) => `${k}:${v.n}t(${v.usd >= 0 ? '+' : ''}$${v.usd.toFixed(0)})`).join(' ');
    console.log(`  ${m.label}`);
    console.log(`    REAL  : $${r.eq.toFixed(0)} (${r.roi >= 0 ? '+' : ''}${r.roi.toFixed(1)}%) | ${r.trades}t (${r.wins}W/${r.losses}L, ${r.wr.toFixed(1)}% WR) | PF ${r.pf.toFixed(2)} | DD ${r.dd.toFixed(1)}% | AvgW $${r.avgW.toFixed(1)} / AvgL $${r.avgL.toFixed(1)} | Liqs ${r.liqs}`);
    console.log(`    STRESS: $${s.eq.toFixed(0)} (${s.roi >= 0 ? '+' : ''}${s.roi.toFixed(1)}%) | ${s.trades}t (${s.wr.toFixed(1)}% WR) | PF ${s.pf.toFixed(2)} | DD ${s.dd.toFixed(1)}% | Liqs ${s.liqs}`);
    console.log(`    Segs  : ${segStr || '0 trades'}${typStr ? `  | Types: ${typStr}` : ''}`);
  }
  console.log(`\nCompleted in ${((Date.now() - t0) / 60_000).toFixed(1)} min.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
