/**
 * Truly Random 7-Day Blind 1m Test — All Recent STRIA STRONG_LONG Variants
 * Drawn from the sealed H2 2025 vault (/tmp/token_scanner_2025_h2 -> ~/token_scanner_cache).
 * Zero look-ahead, isolated per-model cooldowns, REAL + STRESS friction.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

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
  { id: 'SL_V2',         label: '1. SL_V2 (V2.4 4-Layer, 4h CD)' },
  { id: 'V3_COMBO_12H',  label: '2. V3_COMBO_12H (RS_FRESH+OI_CAP+CANDLE+EMA14d, 12h CD)' },
  { id: 'V3_NO_BTC14',   label: '3. V3_NO_BTC14 (RS_FRESH+OI_CAP+CANDLE, 12h CD)' },
  { id: '5L_DUAL_65',    label: '4. 5L_DUAL_65 (5-Layer Flush+Trend >=65, 12h CD)' },
  { id: '5L_FLUSH_60',   label: '5. 5L_FLUSH_60 (5-Layer Flush SFP >=60, 12h CD)' },
  { id: '5L_TREND_60',   label: '6. 5L_TREND_60 (5-Layer Trend >=60, 12h CD)' },
  { id: 'SQZ_MM_BASE',   label: '7. SQZ_MM_BASE (Squeeze + MM Coil Base, 12h CD)' },
  { id: 'SQZ_MM_STRICT', label: '8. SQZ_MM_STRICT (Squeeze Strict + MM Whale, 12h CD)' }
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
function computeBbWidthPct(candles, period = 20) {
  if (candles.length < period) return 15;
  let sum = 0;
  for (let i = candles.length - period; i < candles.length; i++) sum += candles[i].close;
  const mean = sum / period;
  if (mean <= 0) return 15;
  let sq = 0;
  for (let i = candles.length - period; i < candles.length; i++) sq += (candles[i].close - mean) ** 2;
  return (4 * Math.sqrt(sq / period) / mean) * 100;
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
    dd: st.maxDd, liqs: st.liqCount, byExit,
    closed: st.closed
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

  // Truly random 7-day window starting between Jul 15 and Dec 24, 2025 (14d EMA warmup guaranteed)
  const minStart = Date.UTC(2025, 6, 15);
  const maxStart = Date.UTC(2025, 11, 24);
  const totalDays = Math.floor((maxStart - minStart) / DAY_MS);
  const randDayOffset = crypto.randomInt(0, totalDays + 1);
  const startTs = minStart + randDayOffset * DAY_MS;
  const endTs = startTs + 7 * DAY_MS - 60_000;

  // BTC 7d performance for context
  const biStart = btcIdx.get(startTs);
  const biEnd = btcIdx.get(Math.floor(endTs / 900_000) * 900_000);
  const btcStartP = biStart !== undefined ? btc15[biStart][4] : 0;
  const btcEndP = biEnd !== undefined ? btc15[biEnd][4] : 0;
  const btc7dRet = btcStartP > 0 ? ((btcEndP - btcStartP) / btcStartP) * 100 : 0;

  console.log(`\n=== RANDOM 7-DAY BLIND TEST (H2 2025 SEALED VAULT) ===`);
  console.log(`Window : ${new Date(startTs).toISOString().slice(0, 10)} -> ${new Date(endTs).toISOString().slice(0, 10)} (7 days / 10,080 x 1m bars)`);
  console.log(`BTC    : $${btcStartP.toFixed(0)} -> $${btcEndP.toFixed(0)} (${btc7dRet >= 0 ? '+' : ''}${btc7dRet.toFixed(2)}% over window)`);

  // Determine months & needed symbols strictly for this 7d window
  const months = [...new Set([monthKey(startTs), monthKey(endTs)])];
  const neededSyms = new Set();
  for (let ts = startTs; ts <= endTs; ts += 900_000) {
    const prev15 = ts - 900_000;
    for (const s of roster.rosterByTime[prev15] || []) neededSyms.add(s);
  }
  console.log(`Months : ${months.join(', ')} | Candidate symbols in Top-18 roster: ${neededSyms.size}`);

  // Load static 15m/funding/metrics + 1m gzip chunks ONLY for needed symbols
  const staticCtx = new Map();
  const perp1mMap = new Map();
  let loaded = 0;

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
      const ema20Arr = computeEmaSeries(candles15Obj, 20);
      const ema50Arr = computeEmaSeries(candles15Obj, 50);
      const fMap = new Map();
      for (const f of fund) {
        const bt = Math.round(f.time / 60_000) * 60_000;
        fMap.set(bt, f.rate);
      }

      // Concatenate 1m bars across month(s) covering [startTs - 1h, endTs]
      const perp1m = [];
      for (const mk of months) {
        try {
          const gz = await fs.readFile(path.join(VAULT, 'chunks_1m', mk, `${sym}.json.gz`));
          const arr = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
          for (let i = 0; i < arr.length; i++) {
            const bt = arr[i][0];
            if (bt >= startTs - HOUR_MS && bt <= endTs) perp1m.push(arr[i]);
          }
        } catch { /* symbol may not exist in one month */ }
      }
      if (perp1m.length < 500) continue;
      perp1m.sort((a, b) => a[0] - b[0]);
      const p1Idx = new Map();
      for (let i = 0; i < perp1m.length; i++) p1Idx.set(perp1m[i][0], i);

      staticCtx.set(sym, { candles15Obj, p15Idx, volPref15, ema20Arr, ema50Arr, fundingArr: fund, fMap, metrics });
      perp1mMap.set(sym, { perp1m, p1Idx });
      loaded++;
    } catch { continue; }
  }
  console.log(`Loaded : ${loaded} coins with full 1m + 15m + 1h OI/whale/retail + funding\n`);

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
    const prev15 = Math.floor(ts / 900_000) * 900_000 - 900_000;
    const top18 = roster.rosterByTime[prev15] || [];
    const btc1hPct = roster.btcChange1hByTime[prev15] ?? 0;
    const btc24hPct = roster.btcChange24hByTime[prev15] ?? 0;
    const bi = btcIdx.get(prev15);
    const btcPrice = bi !== undefined ? btc15[bi][4] : 0;
    const btc4hPct = (bi !== undefined && bi >= 16) ? ((btcPrice - btc15[bi - 16][4]) / btc15[bi - 16][4]) * 100 : 0;
    const btcAboveEma7d = bi !== undefined && ema7d[bi] > 0 && btcPrice >= ema7d[bi];
    const btcAboveEma14d = bi !== undefined && ema14d[bi] > 0 && btcPrice >= ema14d[bi];

    // 1. Manage fills & open trades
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
          sym: p.sym, tag: p.tag || st.m.id, entryTime: ts, entry: fillPrice, lastPrice: fillPrice, sl,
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
          st.closed.push({ sym: tr.sym, tag: tr.tag, entryTime: tr.entryTime, exitTime: ts, netPct: net, usd, exitReason });
          st.open.delete(sym);
        }
      }
    }

    // 2. Signals across all 8 models
    const btcCrash = btc24hPct <= -3.0 || btc4hPct <= -2.0 || btc1hPct <= -1.0;
    if (!btcCrash) {
      for (const sym of top18) {
        const sc = staticCtx.get(sym), m1 = perp1mMap.get(sym); if (!sc || !m1) continue;
        const idx1 = m1.p1Idx.get(ts); if (idx1 === undefined || idx1 < 32) continue;
        const b1 = m1.perp1m[idx1], prev1m = m1.perp1m[idx1 - 1], price = b1[4];
        if (!(b1[4] > prev1m[2] && b1[4] > b1[1])) continue;

        const prevIdx15 = sc.p15Idx.get(prev15);
        if (prevIdx15 === undefined || prevIdx15 < 200) continue;
        const vol24hM = (sc.volPref15[prevIdx15 + 1] - sc.volPref15[prevIdx15 - 95]) / 1e6;
        if (vol24hM < 25) continue;

        const close4h = sc.candles15Obj[prevIdx15 - 16].close;
        const close24h = sc.candles15Obj[prevIdx15 - 95].close;
        const change4hPct = ((price - close4h) / close4h) * 100;
        const change24hPct = ((price - close24h) / close24h) * 100;
        const rs4h = change4hPct - btc4hPct;
        const rs24h = change24hPct - btc24hPct;

        const fundingRate = getLatestFundingAt(sc.fundingArr, ts);
        const prev1h = Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS;
        const oiUsd = sc.metrics.oi1h?.[prev1h] || 0;
        const oi1hAgo = sc.metrics.oi1h?.[prev1h - HOUR_MS] || oiUsd;
        const oi24hAgo = sc.metrics.oi1h?.[prev1h - 24 * HOUR_MS] || oiUsd;
        const oiChange1h = oiUsd > 0 && oi1hAgo > 0 ? ((oiUsd - oi1hAgo) / oi1hAgo) * 100 : 0;
        const oiChange24h = oiUsd > 0 && oi24hAgo > 0 ? ((oiUsd - oi24hAgo) / oi24hAgo) * 100 : 0;
        const whaleRatio = sc.metrics.whale1h?.[prev1h] ?? 1.0;
        const retailPct = sc.metrics.retail1h?.[prev1h] ?? 50;

        const slice60 = sc.candles15Obj.slice(Math.max(0, prevIdx15 - 59), prevIdx15 + 1);
        const atr = computeAtr14(slice60);
        const atrPct = (atr / price) * 100;
        if (atrPct < 1.5) continue;
        const atrDen = Math.max(atr, price * 0.005);
        const vwap = computeVwap(slice60);
        const ema20 = sc.ema20Arr[prevIdx15];
        const ema50 = sc.ema50Arr[prevIdx15];
        const bbWidthPct = computeBbWidthPct(slice60, 20);
        const prevC = sc.candles15Obj[prevIdx15], prevC2 = sc.candles15Obj[prevIdx15 - 1];
        const prevRange = Math.max(1e-9, prevC.high - prevC.low);
        const lowerWickPct = ((Math.min(prevC.open, prevC.close) - prevC.low) / prevRange) * 100;
        const bodyPct = (Math.abs(prevC.close - prevC.open) / prevRange) * 100;
        let avgVol20 = 0; for (let k = prevIdx15 - 20; k < prevIdx15; k++) avgVol20 += sc.candles15Obj[k].volume; avgVol20 /= 20;
        const volRatio = avgVol20 > 0 ? prevC.volume / avgVol20 : 1.0;

        const taker1m = computeTakerWindowPct(m1.perp1m, idx1, 1);
        const taker15m = computeTakerWindowPct(m1.perp1m, idx1, 15);
        const spotCvdSlope = Number((compute1mTakerCvd(m1.perp1m, idx1) * 0.72).toFixed(1));
        const distEmaAtr = Math.abs(price - ema20) / atrDen;
        const distVwapAtr = vwap > 0 ? (price - vwap) / atrDen : 0;
        const isHigherLow15m = prevC.low > prevC2.low && price > prevC.close;

        // --- (1) SL_V2 (exact benchmarkStriaV24DualEngine2026.js rule) ---
        if (atrPct >= 1.8 && change24hPct >= 4 && change24hPct <= 28 && rs24h >= 3.0) {
          if (distEmaAtr <= 1.2 && distVwapAtr >= -0.5 && distVwapAtr <= 1.8 && spotCvdSlope >= 20 && fundingRate <= 0.0002 && oiChange1h >= 0.0 && retailPct < 65) {
            const sl = Number(Math.min(prevC.low - atr * 0.6, price - atr * 2.0).toPrecision(6));
            const tp1 = Number((price + atr * 1.8).toPrecision(6));
            const tp2 = Number((price + atr * 4.0).toPrecision(6));
            if (sl < price && tp1 > price && tp2 > tp1) {
              enqueue('SL_V2', sym, { tag: 'SL_V2', sl, tp1, tp2, atr }, ts, 4 * HOUR_MS);
            }
          }
        }

        // --- (2) & (3) V3_COMBO_12H / V3_NO_BTC14 (exact labStrongLongCombo2m.js rule) ---
        if ((btcAboveEma7d || btc4hPct >= -0.5) && atrPct >= 2.0 && change24hPct >= 4 && change24hPct <= 20 && rs24h >= 3.0 && rs4h >= 0.5) {
          if (ema20 > ema50 && price > ema50 && isHigherLow15m && distEmaAtr <= 1.2 && distVwapAtr >= -0.5 && distVwapAtr <= 1.8 && spotCvdSlope >= 20) {
            if (fundingRate <= 0.0002 && oiChange1h >= 0.0 && oiChange1h <= 6.0 && oiChange24h <= 35.0 && retailPct < 65 && lowerWickPct >= 15 && bodyPct <= 60) {
              const sl = Number(Math.min(prevC.low - atr * 0.6, price - atr * 2.0).toPrecision(6));
              const tp1 = Number((price + atr * 1.8).toPrecision(6));
              const tp2 = Number((price + atr * 4.0).toPrecision(6));
              if (sl < price && tp1 > price && tp2 > tp1) {
                enqueue('V3_NO_BTC14', sym, { tag: 'V3', sl, tp1, tp2, atr }, ts, 12 * HOUR_MS);
                if (btcAboveEma14d) enqueue('V3_COMBO_12H', sym, { tag: 'V3+B14', sl, tp1, tp2, atr }, ts, 12 * HOUR_MS);
              }
            }
          }
        }

        // --- (4),(5),(6) 5-Layer Strong Long (exact labStrongLong5Layer2026.js rule) ---
        if (atrPct >= 1.8 && fundingRate <= 0.0002 && change24hPct <= 60 && !(change4hPct <= -1.0 && oiChange1h >= 1.5 && fundingRate > 0.00005)) {
          const cvdNow = computeCvdWindow(m1.perp1m, idx1, 15);
          const cvdPrev = computeCvdWindow(m1.perp1m, idx1 - 15, 15);
          const bullCvdDiv = prevC.low <= prevC2.low && cvdNow > cvdPrev;
          let priorLow16 = Infinity, priorHigh16 = 0;
          for (let k = prevIdx15 - 16; k < prevIdx15; k++) {
            const c = sc.candles15Obj[k];
            if (c.low < priorLow16) priorLow16 = c.low;
            if (c.high > priorHigh16) priorHigh16 = c.high;
          }
          const sweptAndReclaimed = prevC.low < priorLow16 && prevC.close > priorLow16;

          let flushScore = 0, flushSl = 0, flushTp1 = 0, flushTp2 = 0;
          if (sweptAndReclaimed && distVwapAtr <= -0.3) {
            flushScore += 18;
            if (distVwapAtr <= -1.2) flushScore += 12; else if (distVwapAtr <= -0.7) flushScore += 7;
            if (oiChange1h <= -1.0 || oiChange24h <= -5.0) flushScore += 20; else if (oiChange1h < 0) flushScore += 10;
            if (fundingRate <= 0) flushScore += 10; else if (fundingRate <= 0.0001) flushScore += 5;
            if (lowerWickPct >= 30) flushScore += 10; else if (lowerWickPct >= 18) flushScore += 5;
            if (bullCvdDiv) flushScore += 10;
            if (taker1m >= 10) flushScore += 5;
            flushSl = Number(Math.min(prevC.low - atr * 0.35, price - atr * 1.4).toPrecision(6));
            flushTp1 = Number((vwap > price + atr * 1.0 ? vwap : price + atr * 1.8).toPrecision(6));
            flushTp2 = Number((Math.max(flushTp1 + atr * 1.2, priorHigh16, price + atr * 3.8)).toPrecision(6));
            const rr2 = (flushTp2 - price) / Math.max(1e-9, price - flushSl);
            if (price > prevC.close) flushScore += 5;
            if (rr2 >= 2.5) flushScore += 10; else if (rr2 >= 2.0) flushScore += 5;
          }

          let trendScore = 0, trendSl = 0, trendTp1 = 0, trendTp2 = 0;
          if (ema20 > ema50 && price > ema50 && rs24h >= 2.0 && rs4h >= 0.5 && change24hPct >= 3 && change24hPct <= 22 && isHigherLow15m) {
            if (distEmaAtr <= 1.2 && distVwapAtr >= -0.5 && distVwapAtr <= 1.8) trendScore += 18;
            trendScore += (rs24h >= 5.0 && rs4h >= 1.0) ? 12 : 6;
            if (oiChange24h <= 35 && oiChange1h >= 0 && oiChange1h <= 6) trendScore += 18; else if (oiChange24h <= 45 && oiChange1h >= 0) trendScore += 8;
            if (fundingRate <= 0) trendScore += 12; else if (fundingRate <= 0.0001) trendScore += 7;
            if (lowerWickPct >= 15 && bodyPct <= 60) trendScore += 12;
            if (taker15m >= 5 && taker1m >= 10) trendScore += 8;
            if (bullCvdDiv || taker1m >= 20) trendScore += 5;
            trendSl = Number(Math.min(prevC.low - atr * 0.5, price - atr * 1.9).toPrecision(6));
            trendTp1 = Number((price + atr * 1.8).toPrecision(6));
            trendTp2 = Number((Math.max(priorHigh16, price + atr * 4.2)).toPrecision(6));
            const rr2 = (trendTp2 - price) / Math.max(1e-9, price - trendSl);
            if (price >= vwap) trendScore += 5;
            if (rr2 >= 2.5) trendScore += 10; else if (rr2 >= 2.0) trendScore += 5;
          }

          if (flushScore >= 60 && flushSl < price && flushTp1 > price && flushTp2 > flushTp1) {
            enqueue('5L_FLUSH_60', sym, { tag: `FLUSH(${flushScore})`, sl: flushSl, tp1: flushTp1, tp2: flushTp2, atr }, ts, 12 * HOUR_MS);
          }
          if (trendScore >= 60 && trendSl < price && trendTp1 > price && trendTp2 > trendTp1) {
            enqueue('5L_TREND_60', sym, { tag: `TREND(${trendScore})`, sl: trendSl, tp1: trendTp1, tp2: trendTp2, atr }, ts, 12 * HOUR_MS);
          }
          if (flushScore >= 65 && flushScore >= trendScore && flushSl < price && flushTp1 > price && flushTp2 > flushTp1) {
            enqueue('5L_DUAL_65', sym, { tag: `FLUSH(${flushScore})`, sl: flushSl, tp1: flushTp1, tp2: flushTp2, atr }, ts, 12 * HOUR_MS);
          } else if (trendScore >= 65 && trendSl < price && trendTp1 > price && trendTp2 > trendTp1) {
            enqueue('5L_DUAL_65', sym, { tag: `TREND(${trendScore})`, sl: trendSl, tp1: trendTp1, tp2: trendTp2, atr }, ts, 12 * HOUR_MS);
          }
        }

        // --- (7) & (8) SQZ_MM_BASE / SQZ_MM_STRICT (exact labStrongLongSqueezeMmBear2026.js rule) ---
        if (taker1m >= 15) {
          const sqzBase   = fundingRate <= -0.0002 && change4hPct >= -1.0 && volRatio >= 1.25 && (price >= vwap || price >= ema20) && (oiChange24h >= 0 || oiChange1h >= 0.5);
          const sqzStrict = fundingRate <= -0.0005 && change4hPct >= -1.0 && volRatio >= 1.25 && (price >= vwap || price >= ema20) && retailPct <= 50 && lowerWickPct >= 15;
          const mmBase    = bbWidthPct <= 10.0 && change24hPct >= -5 && change24hPct <= 10 && oiChange24h >= 5.0 && volRatio >= 1.50 && price > prevC.high * 0.998 && price >= ema20;
          const mmWhale   = mmBase && whaleRatio >= 1.15 && retailPct <= 55;
          const sl = Number(Math.min(prevC.low - atr * 0.5, price - atr * 1.8).toPrecision(6));
          const tp1 = Number((price + atr * 1.8).toPrecision(6));
          const tp2 = Number((price + atr * 4.2).toPrecision(6));
          if (sl < price && tp1 > price && tp2 > tp1) {
            if (sqzBase || mmBase) enqueue('SQZ_MM_BASE', sym, { tag: sqzBase ? 'SQZ' : 'MM', sl, tp1, tp2, atr }, ts, 12 * HOUR_MS);
            if (sqzStrict || mmWhale) enqueue('SQZ_MM_STRICT', sym, { tag: sqzStrict ? 'SQZ*' : 'MM*', sl, tp1, tp2, atr }, ts, 12 * HOUR_MS);
          }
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
