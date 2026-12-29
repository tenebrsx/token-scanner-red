/**
 * Fresh Random 7-Day Blind 1m Test — Using EXACT Shared Live Engine Functions
 *   1. LIVE_SM_STRONG_LONG : `evaluateToken()` from src/engine/stateMachine.js
 *   2. 5L_TREND_60         : `evaluateStrongLong5LTrend()` from src/engine/strategies/strongLong.js
 *   3. V3_COMBO_12H        : `evaluateStrongLongV3Combo()` from src/engine/strategies/strongLong.js
 *
 * Excludes previously inspected week (2025-09-06 -> 2025-09-12).
 * Zero look-ahead, next-bar 1m open fill, REAL + STRESS friction.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import {
  evaluateStrongLong5LTrend,
  evaluateStrongLongV3Combo
} from '/Users/tenebrisx/Downloads/token-scanner/src/engine/strategies/strongLong.js';

const VAULT = '/tmp/token_scanner_2025_h2';
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const START_BALANCE = 1000;
const LIQ_MMR = 0.005;
const MAX_HOLD_1M = 480;

const FRICTIONS = {
  REAL:   { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 },
  STRESS: { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 }
};

const W_CFG = {
  leverage: 3, maxPos: 4, tp1Scale: 0.50, catSlPct: 0.10,
  compPct: 0.22, minMargin: 25, maxMargin: 1000, riskCapPct: 0.05, lossCdMs: 4 * HOUR_MS
};

const MODELS = [
  { id: 'LIVE_SM_SL',    label: '1. LIVE stateMachine.js STRONG_LONG (4h CD)',   cdH: 4  },
  { id: '5L_TREND_60',   label: '2. SHARED 5L_TREND_60 (12h CD)',                cdH: 12 },
  { id: 'V3_COMBO_12H',  label: '3. SHARED V3_COMBO_12H (12h CD)',               cdH: 12 }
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
  let latest = null, prev = null;
  for (let i = 0; i < fundingArr.length; i++) {
    if (fundingArr[i].time <= barTime) { prev = latest; latest = fundingArr[i]; }
    else break;
  }
  return { rate: latest ? latest.rate : 0, velocity: latest && prev ? latest.rate - prev.rate : 0 };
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
function monthKey(ts) {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
function summarize(st) {
  const w = st.closed.filter((t) => t.usd > 0), l = st.closed.filter((t) => t.usd <= 0);
  const gw = w.reduce((a, t) => a + t.usd, 0), gl = Math.abs(l.reduce((a, t) => a + t.usd, 0));
  const eq = START_BALANCE + st.realizedUsd;
  const roi = ((eq - START_BALANCE) / START_BALANCE) * 100;
  const byExit = {};
  for (const t of st.closed) byExit[t.exitReason] = (byExit[t.exitReason] || 0) + 1;
  return {
    eq, roi, trades: st.closed.length, wins: w.length, losses: l.length,
    wr: st.closed.length ? (w.length / st.closed.length) * 100 : 0,
    pf: gl > 0 ? gw / gl : (gw > 0 ? 99 : 0),
    dd: st.maxDd, liqs: st.liqCount, byExit, closed: st.closed
  };
}

async function main() {
  const t0 = Date.now();
  const roster = JSON.parse(await fs.readFile(path.join(VAULT, 'roster_h2_2025.json'), 'utf8'));
  const btc15 = JSON.parse(await fs.readFile(path.join(VAULT, 'klines15m/BTCUSDT.json'), 'utf8'));
  const btcIdx = new Map();
  const btcObjs = btc15.map((b, i) => { btcIdx.set(b[0], i); return { close: b[4] }; });
  const ema7d = computeEmaSeries(btcObjs, 7 * 96);
  const ema14d = computeEmaSeries(btcObjs, 14 * 96);

  // Fresh random 7d window (exclude previously seen Sep 6-12, 2025)
  const minStart = Date.UTC(2025, 6, 15);
  const maxStart = Date.UTC(2025, 11, 24);
  const totalDays = Math.floor((maxStart - minStart) / DAY_MS);
  const prevStart = Date.UTC(2025, 8, 6);
  const prevEnd = Date.UTC(2025, 8, 12);

  let startTs = 0, endTs = 0;
  while (true) {
    startTs = minStart + crypto.randomInt(0, totalDays + 1) * DAY_MS;
    endTs = startTs + 7 * DAY_MS - 60_000;
    const overlapsPrev = startTs <= prevEnd && endTs >= prevStart;
    if (!overlapsPrev) break;
  }

  const biStart = btcIdx.get(startTs);
  const biEnd = btcIdx.get(Math.floor(endTs / 900_000) * 900_000);
  const btcStartP = biStart !== undefined ? btc15[biStart][4] : 0;
  const btcEndP = biEnd !== undefined ? btc15[biEnd][4] : 0;
  const btc7dRet = btcStartP > 0 ? ((btcEndP - btcStartP) / btcStartP) * 100 : 0;

  console.log(`\n=== FRESH RANDOM 7-DAY BLIND TEST (EXACT SHARED LIVE ENGINE) ===`);
  console.log(`Window : ${new Date(startTs).toISOString().slice(0, 10)} -> ${new Date(endTs).toISOString().slice(0, 10)} (10,080 x 1m bars)`);
  console.log(`BTC    : $${btcStartP.toFixed(0)} -> $${btcEndP.toFixed(0)} (${btc7dRet >= 0 ? '+' : ''}${btc7dRet.toFixed(2)}% over window)`);

  const months = [...new Set([monthKey(startTs), monthKey(endTs)])];
  const neededSyms = new Set();
  for (let ts = startTs; ts <= endTs; ts += 900_000) {
    for (const s of roster.rosterByTime[ts - 900_000] || []) neededSyms.add(s);
  }

  const staticCtx = new Map();
  const perp1mMap = new Map();
  for (const sym of neededSyms) {
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(VAULT, 'klines15m', `${sym}.json`), 'utf8'));
      const fund = JSON.parse(await fs.readFile(path.join(VAULT, 'funding', `${sym}.json`), 'utf8'));
      const metrics = JSON.parse(await fs.readFile(path.join(VAULT, 'metrics_h2_2025', `${sym}.json`), 'utf8'));
      const candles15Obj = new Array(k15.length);
      const p15Idx = new Map();
      const volPref15 = new Float64Array(k15.length + 1);
      for (let i = 0; i < k15.length; i++) {
        const b = k15[i];
        p15Idx.set(b[0], i);
        volPref15[i + 1] = volPref15[i] + b[6];
        candles15Obj[i] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] };
      }
      const fMap = new Map();
      for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);

      const perp1m = [];
      for (const mk of months) {
        try {
          const gz = await fs.readFile(path.join(VAULT, 'chunks_1m', mk, `${sym}.json.gz`));
          const arr = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
          for (let i = 0; i < arr.length; i++) {
            const bt = arr[i][0];
            if (bt >= startTs - HOUR_MS && bt <= endTs) perp1m.push(arr[i]);
          }
        } catch {}
      }
      if (perp1m.length < 500) continue;
      perp1m.sort((a, b) => a[0] - b[0]);
      const p1Idx = new Map();
      for (let i = 0; i < perp1m.length; i++) p1Idx.set(perp1m[i][0], i);

      staticCtx.set(sym, { candles15Obj, p15Idx, volPref15, fundingArr: fund, fMap, metrics });
      perp1mMap.set(sym, { perp1m, p1Idx });
    } catch { continue; }
  }
  console.log(`Loaded : ${staticCtx.size}/${neededSyms.size} coins (dataFlags: hasSpotData=false, hasOrderBook=false, hasOiData=true[1h])\n`);

  const states = MODELS.flatMap((m) =>
    ['REAL', 'STRESS'].map((fName) => ({
      m, fName, friction: FRICTIONS[fName],
      open: new Map(), pending: [], closed: [], lossCooldown: new Map(), sigCooldown: new Map(),
      realizedUsd: 0, peakEquity: START_BALANCE, maxDd: 0, liqCount: 0
    }))
  );

  const enqueue = (modelId, sym, payload, ts, cdMs) => {
    for (const st of states) {
      if (st.m.id !== modelId) continue;
      if ((st.sigCooldown.get(sym) || 0) > ts) continue;
      if (st.pending.some((x) => x.sym === sym)) continue;
      st.pending.push({ sym, ...payload });
      st.sigCooldown.set(sym, ts + cdMs);
    }
  };

  for (let ts = startTs; ts <= endTs; ts += 60_000) {
    const cur15 = Math.floor(ts / 900_000) * 900_000;
    const prev15 = cur15 - 900_000;
    const top18 = roster.rosterByTime[prev15] || [];
    const btc1hPct = roster.btcChange1hByTime[prev15] ?? 0;
    const btc24hPct = roster.btcChange24hByTime[prev15] ?? 0;
    const bi = btcIdx.get(prev15);
    const btcPrice = bi !== undefined ? btc15[bi][4] : 0;
    const btc4hPct = (bi !== undefined && bi >= 16) ? ((btcPrice - btc15[bi - 16][4]) / btc15[bi - 16][4]) * 100 : 0;
    const btcAboveEma7d = bi !== undefined && ema7d[bi] > 0 && btcPrice >= ema7d[bi];
    const btcAboveEma14d = bi !== undefined && ema14d[bi] > 0 && btcPrice >= ema14d[bi];

    // 1. Fills & open trade management
    for (const st of states) {
      const fr = st.friction;
      const usedMargin = () => { let s = 0; for (const t of st.open.values()) s += t.margin; return s; };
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
          sym: p.sym, tag: p.tag, entry: fillPrice, lastPrice: fillPrice, sl,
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
          st.closed.push({ sym: tr.sym, tag: tr.tag, netPct: net, usd, exitReason });
          st.open.delete(sym);
        }
      }
    }

    // 2. Signals — calling EXACT live shared functions
    for (const sym of top18) {
      const sc = staticCtx.get(sym), m1 = perp1mMap.get(sym); if (!sc || !m1) continue;
      const idx1 = m1.p1Idx.get(ts); if (idx1 === undefined || idx1 < 32) continue;
      const b1 = m1.perp1m[idx1], prev1m = m1.perp1m[idx1 - 1], price = b1[4];
      const prevIdx15 = sc.p15Idx.get(prev15);
      if (prevIdx15 === undefined || prevIdx15 < 96) continue;

      // Build live-style 60-bar candle slice (59 completed + live partial 15m candle)
      const completed15 = sc.candles15Obj.slice(Math.max(0, prevIdx15 - 58), prevIdx15 + 1);
      let curBar = null;
      for (let j = idx1; j >= 0; j--) {
        const c = m1.perp1m[j];
        if (c[0] < cur15) break;
        if (!curBar) curBar = { time: cur15, open: c[1], high: c[2], low: c[3], close: c[4], volume: c[5] };
        else {
          curBar.open = c[1];
          if (c[2] > curBar.high) curBar.high = c[2];
          if (c[3] < curBar.low) curBar.low = c[3];
          curBar.volume += c[5];
        }
      }
      const candles = curBar ? [...completed15, curBar] : completed15;
      const close24h = sc.candles15Obj[prevIdx15 - 95].close;
      const change24hPct = ((price - close24h) / close24h) * 100;
      const quoteVolume24h = sc.volPref15[prevIdx15 + 1] - sc.volPref15[prevIdx15 - 95];

      const { rate: fundingRate, velocity: fundingVelocity } = getLatestFundingAt(sc.fundingArr, ts);
      const prev1h = Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS;
      const oiUsd = sc.metrics.oi1h?.[prev1h] || 0;
      const oi1hAgo = sc.metrics.oi1h?.[prev1h - HOUR_MS] || oiUsd;
      const oi24hAgo = sc.metrics.oi1h?.[prev1h - 24 * HOUR_MS] || oiUsd;
      const oiChange1hPct = oiUsd > 0 && oi1hAgo > 0 ? ((oiUsd - oi1hAgo) / oi1hAgo) * 100 : 0;
      const oiChange24hPct = oiUsd > 0 && oi24hAgo > 0 ? ((oiUsd - oi24hAgo) / oi24hAgo) * 100 : 0;
      const retailLongRatioPct = sc.metrics.retail1h?.[prev1h] ?? 50;
      const topTraderLongShortRatio = sc.metrics.whale1h?.[prev1h] ?? 1.0;

      const perpCvdSlope = compute1mTakerCvd(m1.perp1m, idx1);
      const spotCvdSlope = Number((perpCvdSlope * 0.72).toFixed(1));
      const atr = computeAtr14(candles);

      const snapshot = {
        symbol: sym,
        exchange: 'BINANCE_VAULT',
        price,
        change24hPct,
        quoteVolume24h,
        candles,
        fundingRate,
        fundingVelocity,
        nextFundingTimeMs: 0,
        oiUsd,
        oiChangePct: oiChange1hPct,
        oiChange1hPct,
        oiChange24hPct,
        oiDivergenceBearish: false,
        perpSpotBasisPct: 0,
        topTraderLongShortRatio,
        retailLongRatioPct,
        spotCvdSlope,
        perpCvdSlope,
        orderBook: { bids: [], asks: [] },
        spoofFlipDetected: false,
        liqFlushDetected: false,
        hasOnChainData: false,
        hasSpotData: false,
        hasOrderBook: false,
        hasOiData: oiUsd > 0,
        cexNetInflowScore: 0,
        mmWalletDepositAlert: false,
        btcRelativeStrengthPct: change24hPct - btc24hPct,
        sectorLaggardAlert: false,
        pumpAgeLegs: change24hPct > 60 ? 3 : change24hPct > 25 ? 2 : 1
      };

      // (1) LIVE stateMachine.js STRONG_LONG — check on 15m close-style/every minute (same as live 60s poll!)
      if (spotCvdSlope >= 10 && fundingRate <= 0.00025) {
        const ev = evaluateToken(snapshot);
        if (ev.state.code === 'STRONG_LONG' && ev.tradePlan.stopLoss && ev.tradePlan.tp1 && ev.tradePlan.tp2) {
          enqueue('LIVE_SM_SL', sym, {
            tag: `SM(${ev.convictionScore})`,
            sl: ev.tradePlan.stopLoss,
            tp1: ev.tradePlan.tp1,
            tp2: ev.tradePlan.tp2,
            atr
          }, ts, 4 * HOUR_MS);
        }
      }

      // (2) & (3) SHARED Strong Long Suite — exact green 1m micro-reclaim trigger
      if (b1[4] > prev1m[2] && b1[4] > b1[1]) {
        const taker1mPct = computeTakerWindowPct(m1.perp1m, idx1, 1);
        const taker15mPct = computeTakerWindowPct(m1.perp1m, idx1, 15);
        const cvdNow = computeCvdWindow(m1.perp1m, idx1, 15);
        const cvdPrev = computeCvdWindow(m1.perp1m, idx1 - 15, 15);
        const prevC = candles.at(-2), prevC2 = candles.at(-3);
        const bullCvdDiv = Boolean(prevC && prevC2 && prevC.low <= prevC2.low && cvdNow > cvdPrev);

        const ctx = {
          btcChange1hPct: btc1hPct,
          btcChange4hPct: btc4hPct,
          btcChange24hPct: btc24hPct,
          btcAboveEma7d,
          btcAboveEma14d,
          taker1mPct,
          taker15mPct,
          bullCvdDiv
        };

        const t5 = evaluateStrongLong5LTrend(snapshot, ctx);
        if (t5.enter) {
          enqueue('5L_TREND_60', sym, { tag: `TREND(${t5.score})`, sl: t5.stopLoss, tp1: t5.tp1, tp2: t5.tp2, atr }, ts, 12 * HOUR_MS);
        }

        const v3 = evaluateStrongLongV3Combo(snapshot, ctx);
        if (v3.enter) {
          enqueue('V3_COMBO_12H', sym, { tag: 'V3+B14', sl: v3.stopLoss, tp1: v3.tp1, tp2: v3.tp2, atr }, ts, 12 * HOUR_MS);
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

  console.log(`=== RESULTS ($1,000 Start | 3x Lev | Max 4 Pos | 5% Risk Cap) ===`);
  for (const m of MODELS) {
    const r = summarize(states.find((s) => s.m.id === m.id && s.fName === 'REAL'));
    const s = summarize(states.find((s) => s.m.id === m.id && s.fName === 'STRESS'));
    console.log(`\n${m.label}`);
    console.log(`  REAL  : $${r.eq.toFixed(0)} (${r.roi >= 0 ? '+' : ''}${r.roi.toFixed(2)}%) | ${r.trades}t (${r.wins}W/${r.losses}L, ${r.wr.toFixed(1)}% WR) | PF ${r.pf.toFixed(2)} | DD ${r.dd.toFixed(2)}% | Liqs ${r.liqs}`);
    console.log(`  STRESS: $${s.eq.toFixed(0)} (${s.roi >= 0 ? '+' : ''}${s.roi.toFixed(2)}%) | ${s.trades}t (${s.wr.toFixed(1)}% WR) | PF ${s.pf.toFixed(2)} | DD ${s.dd.toFixed(2)}% | Liqs ${s.liqs}`);
    if (Object.keys(r.byExit).length) console.log(`  Exits : ${Object.entries(r.byExit).map(([k, v]) => `${k}:${v}`).join(' ')}`);
    if (r.closed.length) {
      const sample = r.closed.slice(0, 8).map((t) => `${t.sym}[${t.tag}] ${t.usd >= 0 ? '+' : ''}$${t.usd.toFixed(1)}(${t.exitReason})`).join(', ');
      console.log(`  Trades: ${sample}${r.closed.length > 8 ? ` ... (+${r.closed.length - 8} more)` : ''}`);
    }
  }
  console.log(`\nCompleted in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
