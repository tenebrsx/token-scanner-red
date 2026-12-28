/**
 * PURE STRONG_LONG 2-MONTH COMBO TEST (60 DAYS: Q3_BULL M1+M2, 2026)
 *
 * - SOLELY STRONG_LONG (zero shorts or other strategies!).
 * - Keeps H2 2025 100% SEALED!
 * - Clean isolated per-model cooldowns (zero cross-model leakage!).
 * - Compares exact winning combo pieces on 60 days of real 1m Binance Vision data:
 *     1. BASE_OI_CAP      : RS_FRESH + OI_CAP (4h CD)
 *     2. +CANDLE_QUAL     : RS_FRESH + OI_CAP + CANDLE_QUAL (lWick>=15%, body<=60%) (4h CD)
 *     3. +BTC_EMA14D      : RS_FRESH + OI_CAP + BTC > EMA14d (4h CD)
 *     4. COMBO_4H         : RS_FRESH + OI_CAP + CANDLE_QUAL + BTC > EMA14d (4h CD)
 *     5. COMBO_12H        : Same combo + 12h per-symbol cooldown
 *     6. COMBO_24H        : Same combo + 24h per-symbol cooldown
 *     7. COMBO_12H_NO_BTC : RS_FRESH + OI_CAP + CANDLE_QUAL + 12h CD (no EMA14d gate)
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const START_BALANCE = 1000;
const LIQ_MMR = 0.005;
const MAX_HOLD_1M = 480;

const FRICTIONS = {
  REAL:   { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 },
  STRESS: { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 }
};

const W_CFG = { leverage: 3, maxPos: 5, tp1Scale: 0.50, catSlPct: 0.10, compPct: 0.22, minMargin: 25, maxMargin: 1000, riskCapPct: 0.05, lossCdMs: 3 * HOUR_MS };

const MODELS = [
  { id: 'BASE_OI_CAP',      label: '1. BASE_OI_CAP (RS_FRESH + OI_CAP, 4h CD)',                 candle: false, btc14: false, cdH: 4  },
  { id: 'OI_CANDLE',        label: '2. +CANDLE_QUAL (OI_CAP + lWick>=15% & body<=60%, 4h CD)',  candle: true,  btc14: false, cdH: 4  },
  { id: 'OI_BTC14',         label: '3. +BTC_EMA14D (OI_CAP + BTC > EMA14d, 4h CD)',             candle: false, btc14: true,  cdH: 4  },
  { id: 'COMBO_4H',         label: '4. COMBO_4H (OI_CAP + CANDLE + BTC>EMA14d, 4h CD)',         candle: true,  btc14: true,  cdH: 4  },
  { id: 'COMBO_12H',        label: '5. COMBO_12H (OI_CAP + CANDLE + BTC>EMA14d, 12h CD)',       candle: true,  btc14: true,  cdH: 12 },
  { id: 'COMBO_24H',        label: '6. COMBO_24H (OI_CAP + CANDLE + BTC>EMA14d, 24h CD)',       candle: true,  btc14: true,  cdH: 24 },
  { id: 'COMBO_12H_NO_BTC', label: '7. COMBO_12H_NO_BTC (OI_CAP + CANDLE, 12h CD)',             candle: true,  btc14: false, cdH: 12 }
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
  return {
    eq, roi, trades: st.closed.length, wins: w.length, losses: l.length,
    wr: st.closed.length ? (w.length / st.closed.length) * 100 : 0,
    pf: gl > 0 ? gw / gl : (gw > 0 ? 9.99 : 0),
    dd: st.maxDd, liqs: st.liqCount,
    avgW: w.length ? gw / w.length : 0,
    avgL: l.length ? -gl / l.length : 0,
    m1: st.closed.filter((t) => t.ch === 'M1').reduce((a, t) => a + t.usd, 0),
    m2: st.closed.filter((t) => t.ch === 'M2').reduce((a, t) => a + t.usd, 0)
  };
}

async function main() {
  const t0 = Date.now();
  const root = '/tmp/token_scanner_90d_oos';
  const roster = JSON.parse(await fs.readFile(`${root}/roster_oos.json`, 'utf8'));
  const btc15 = JSON.parse(await fs.readFile(`${root}/klines15m/BTCUSDT.json`, 'utf8'));
  const btcIdx = new Map(btc15.map((b, i) => [b[0], i]));
  const ema7d = new Float64Array(btc15.length);
  const ema14d = new Float64Array(btc15.length);
  const k7 = 2 / (672 + 1), k14 = 2 / (1344 + 1);
  for (let i = 0; i < btc15.length; i++) {
    ema7d[i] = i === 0 ? btc15[i][4] : btc15[i][4] * k7 + ema7d[i - 1] * (1 - k7);
    ema14d[i] = i === 0 ? btc15[i][4] : btc15[i][4] * k14 + ema14d[i - 1] * (1 - k14);
  }

  const chunks = [0, 1].map((i) => ({
    label: `M${i + 1}`,
    start: roster.startTs + i * 30 * DAY_MS,
    end: roster.startTs + (i + 1) * 30 * DAY_MS - 60_000,
    dir: `${root}/chunks_1m/c${i + 1}`,
    syms: roster.chunkSymbols[i] || []
  }));

  const btcStart = btc15[btcIdx.get(Math.floor(chunks[0].start / 900_000) * 900_000)]?.[4] || 0;
  const btcEnd = btc15[btcIdx.get(Math.floor(chunks[1].end / 900_000) * 900_000)]?.[4] || 0;
  const btcChg = btcStart > 0 ? ((btcEnd - btcStart) / btcStart) * 100 : 0;
  console.log(`\n=== PURE STRONG_LONG 2-MONTH TEST (${new Date(chunks[0].start).toISOString().slice(0, 10)} -> ${new Date(chunks[1].end).toISOString().slice(0, 10)}) ===`);
  console.log(`BTC: $${btcStart.toFixed(0)} -> $${btcEnd.toFixed(0)} (${btcChg >= 0 ? '+' : ''}${btcChg.toFixed(2)}%) | H2 2025 SEALED\n`);

  const staticCtx = new Map();
  for (const sym of new Set(chunks.flatMap((c) => c.syms))) {
    try {
      const bars15 = JSON.parse(await fs.readFile(`${root}/klines15m/${sym}.json`, 'utf8'));
      const fundingArr = JSON.parse(await fs.readFile(`${root}/funding/${sym}.json`, 'utf8'));
      const metrics = JSON.parse(await fs.readFile(`${root}/metrics90d/${sym}.json`, 'utf8'));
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

  const states = MODELS.flatMap((m) =>
    ['REAL', 'STRESS'].map((fName) => ({
      m, fName, friction: FRICTIONS[fName],
      open: new Map(), pending: [], closed: [], lossCooldown: new Map(), sigCooldown: new Map(),
      realizedUsd: 0, peakEquity: START_BALANCE, maxDd: 0, liqCount: 0
    }))
  );

  for (const ch of chunks) {
    const neededSet = new Set(ch.syms);
    for (const st of states) { for (const s of st.open.keys()) neededSet.add(s); for (const p of st.pending) neededSet.add(p.sym); }
    const perp1mMap = new Map();
    for (const sym of neededSet) {
      if (!staticCtx.has(sym)) continue;
      try {
        const perp1m = JSON.parse(await fs.readFile(`${ch.dir}/${sym}.json`, 'utf8'));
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
      const btcAboveEma7d = bi !== undefined && ema7d[bi] > 0 && btcPrice >= ema7d[bi];
      const btcAboveEma14d = bi !== undefined && ema14d[bi] > 0 && btcPrice >= ema14d[bi];

      // 1. Fills & open trade management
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
            sym: p.sym, ch: ch.label, entry: fillPrice, lastPrice: fillPrice, sl,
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
            st.closed.push({ sym: tr.sym, ch: tr.ch, netPct: net, usd, exitReason });
            st.open.delete(sym);
          }
        }
      }

      // 2. Signals — RS_FRESH + OI_CAP base
      const btcCrash = btc24hPct <= -3.0 || btc4hPct <= -2.0;
      if (!btcCrash && btc1hPct > -1.0 && (btcAboveEma7d || btc4hPct >= -0.5)) {
        for (const sym of top18) {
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
          if (!(prevC.low > prevC2.low && price > prevC.close)) continue;

          const slice60 = sc.candles15Obj.slice(Math.max(0, prevIdx15 - 59), prevIdx15 + 1);
          const atr = computeAtr14(slice60);
          if ((atr / price) * 100 < 2.0) continue;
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
          if (!(fundingRate <= 0.0002 && oiChange1h >= 0.0 && oiChange1h <= 6.0 && oiChange24h <= 35.0 && retailPct < 65)) continue;

          const prevRange = Math.max(1e-9, prevC.high - prevC.low);
          const lowerWickPct = ((Math.min(prevC.open, prevC.close) - prevC.low) / prevRange) * 100;
          const bodyPct = (Math.abs(prevC.close - prevC.open) / prevRange) * 100;
          const candleOk = lowerWickPct >= 15 && bodyPct <= 60;

          const sl = Number(Math.min(prevC.low - atr * 0.6, price - atr * 2.0).toPrecision(6));
          const tp1 = Number((price + atr * 1.8).toPrecision(6));
          const tp2 = Number((price + atr * 4.0).toPrecision(6));
          if (!(sl < price && tp1 > price && tp2 > tp1)) continue;

          for (const st of states) {
            const m = st.m;
            if (m.candle && !candleOk) continue;
            if (m.btc14 && !btcAboveEma14d) continue;
            if ((st.sigCooldown.get(sym) || 0) > ts) continue;
            if (st.pending.some((x) => x.sym === sym)) continue;
            st.pending.push({ sym, sl, tp1, tp2, atr });
            st.sigCooldown.set(sym, ts + m.cdH * HOUR_MS);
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

  for (const m of MODELS) {
    const r = summarize(states.find((s) => s.m.id === m.id && s.fName === 'REAL'));
    const s = summarize(states.find((s) => s.m.id === m.id && s.fName === 'STRESS'));
    console.log(`  ${m.label}`);
    console.log(`    REAL  : $${r.eq.toFixed(0)} (${r.roi >= 0 ? '+' : ''}${r.roi.toFixed(1)}%) | ${r.trades}t (${r.wins}W/${r.losses}L, ${r.wr.toFixed(1)}% WR) | PF ${r.pf.toFixed(2)} | DD ${r.dd.toFixed(1)}% | M1 ${r.m1 >= 0 ? '+' : ''}$${r.m1.toFixed(0)} / M2 ${r.m2 >= 0 ? '+' : ''}$${r.m2.toFixed(0)} | Liqs ${r.liqs}`);
    console.log(`    STRESS: $${s.eq.toFixed(0)} (${s.roi >= 0 ? '+' : ''}${s.roi.toFixed(1)}%) | ${s.trades}t (${s.wr.toFixed(1)}% WR) | PF ${s.pf.toFixed(2)} | DD ${s.dd.toFixed(1)}% | Liqs ${s.liqs}`);
  }
  console.log(`\nCompleted in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
