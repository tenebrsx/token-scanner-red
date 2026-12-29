/**
 * Full 6-Month 2026 H1 Regime-Gate & Threshold Sweep — SHARED Strong Long Module
 * Keeps H2 2025 100% SEALED for final blind validation.
 * Loads one month at a time (low RAM), zero look-ahead, REAL + STRESS friction.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  evaluateStrongLong5LTrend,
  evaluateStrongLongV3Combo
} from '/Users/tenebrisx/Downloads/token-scanner/src/engine/strategies/strongLong.js';

const VAULT = '/tmp/token_scanner_2026_h1';
const HOUR_MS = 3_600_000;
const START_BALANCE = 1000;
const LIQ_MMR = 0.005;
const MAX_HOLD_1M = 480;
const COOLDOWN_MS = 12 * HOUR_MS;
const MONTHS = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'];

const FRICTIONS = {
  REAL:   { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 },
  STRESS: { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 }
};

const W_CFG = {
  leverage: 3, maxPos: 4, tp1Scale: 0.50, catSlPct: 0.10,
  compPct: 0.22, minMargin: 25, maxMargin: 1000, riskCapPct: 0.05, lossCdMs: 4 * HOUR_MS
};

const MODELS = [
  { id: 'T_60_RAW',      label: '1. 5L_TREND_60 (raw, no macro gate)',          kind: '5L', minScore: 60, ema7: false, ema14: false, btc4hMin: undefined },
  { id: 'T_70_RAW',      label: '2. 5L_TREND_70 (score >= 70)',                 kind: '5L', minScore: 70, ema7: false, ema14: false, btc4hMin: undefined },
  { id: 'T_75_RAW',      label: '3. 5L_TREND_75 (score >= 75)',                 kind: '5L', minScore: 75, ema7: false, ema14: false, btc4hMin: undefined },
  { id: 'T_60_EMA7',     label: '4. 5L_TREND_60 + BTC > EMA7d',                 kind: '5L', minScore: 60, ema7: true,  ema14: false, btc4hMin: undefined },
  { id: 'T_60_EMA14',    label: '5. 5L_TREND_60 + BTC > EMA14d',                kind: '5L', minScore: 60, ema7: false, ema14: true,  btc4hMin: undefined },
  { id: 'T_60_EMA14_4H', label: '6. 5L_TREND_60 + BTC > EMA14d & 4h >= 0%',     kind: '5L', minScore: 60, ema7: false, ema14: true,  btc4hMin: 0 },
  { id: 'T_70_EMA14',    label: '7. 5L_TREND_70 + BTC > EMA14d',                kind: '5L', minScore: 70, ema7: false, ema14: true,  btc4hMin: undefined },
  { id: 'V3_COMBO_12H',  label: '8. V3_COMBO_12H (EMA14d, control)',            kind: 'V3' }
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
  return entry * (1 - Math.max(0.01, (1 / lev) - LIQ_MMR));
}
function computeEmaSeries(vals, period) {
  const k = 2 / (period + 1);
  const out = new Float64Array(vals.length);
  for (let i = 0; i < vals.length; i++) out[i] = i === 0 ? vals[i] : vals[i] * k + out[i - 1] * (1 - k);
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
function summarize(st) {
  const w = st.closed.filter((t) => t.usd > 0), l = st.closed.filter((t) => t.usd <= 0);
  const gw = w.reduce((a, t) => a + t.usd, 0), gl = Math.abs(l.reduce((a, t) => a + t.usd, 0));
  const eq = START_BALANCE + st.realizedUsd;
  const roi = ((eq - START_BALANCE) / START_BALANCE) * 100;
  const byMonth = {};
  for (const m of MONTHS) byMonth[m] = 0;
  for (const t of st.closed) byMonth[t.month] = (byMonth[t.month] || 0) + t.usd;
  return {
    eq, roi, trades: st.closed.length, wins: w.length, losses: l.length,
    wr: st.closed.length ? (w.length / st.closed.length) * 100 : 0,
    pf: gl > 0 ? gw / gl : (gw > 0 ? 99 : 0),
    dd: st.maxDd, liqs: st.liqCount, byMonth
  };
}

async function main() {
  const t0 = Date.now();
  const roster = JSON.parse(await fs.readFile(path.join(VAULT, 'roster_h1.json'), 'utf8'));
  const btc15 = JSON.parse(await fs.readFile(path.join(VAULT, 'klines15m/BTCUSDT.json'), 'utf8'));
  const btcIdx = new Map();
  const btcCloses = btc15.map((b, i) => { btcIdx.set(b[0], i); return b[4]; });
  const ema7d = computeEmaSeries(btcCloses, 7 * 96);
  const ema14d = computeEmaSeries(btcCloses, 14 * 96);

  // Load lightweight 15m/funding/metrics once
  const allSyms = new Set();
  for (const m of MONTHS) for (const s of roster.monthSymbols[m] || []) allSyms.add(s);
  console.log(`\n=== 2026 H1 (6-MONTH) STRONG_LONG SWEEP — ${allSyms.size} candidate symbols ===`);

  const staticCtx = new Map();
  for (const sym of allSyms) {
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(VAULT, 'klines15m', `${sym}.json`), 'utf8'));
      const fund = JSON.parse(await fs.readFile(path.join(VAULT, 'funding', `${sym}.json`), 'utf8'));
      const metrics = JSON.parse(await fs.readFile(path.join(VAULT, 'metrics_h1', `${sym}.json`), 'utf8'));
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
      staticCtx.set(sym, { candles15Obj, p15Idx, volPref15, fundingArr: fund, fMap, metrics });
    } catch { continue; }
  }
  console.log(`Loaded static 15m/OI/funding for ${staticCtx.size} symbols.`);

  const states = MODELS.flatMap((m) =>
    ['REAL', 'STRESS'].map((fName) => ({
      m, fName, friction: FRICTIONS[fName],
      open: new Map(), pending: [], closed: [], lossCooldown: new Map(), sigCooldown: new Map(),
      realizedUsd: 0, peakEquity: START_BALANCE, maxDd: 0, liqCount: 0
    }))
  );

  for (const mk of MONTHS) {
    const [yr, mo] = mk.split('-').map(Number);
    const mStart = Date.UTC(yr, mo - 1, 1);
    const mEnd = Math.min(roster.endTs, Date.UTC(yr, mo, 1) - 60_000);
    const dir = path.join(VAULT, 'chunks_1m', mk);

    const neededSet = new Set(roster.monthSymbols[mk] || []);
    for (const st of states) {
      for (const s of st.open.keys()) neededSet.add(s);
      for (const p of st.pending) neededSet.add(p.sym);
    }

    const perp1mMap = new Map();
    for (const sym of neededSet) {
      if (!staticCtx.has(sym)) continue;
      try {
        const gz = await fs.readFile(path.join(dir, `${sym}.json.gz`));
        const perp1m = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
        if (!Array.isArray(perp1m) || perp1m.length < 500) continue;
        const p1Idx = new Map();
        for (let i = 0; i < perp1m.length; i++) p1Idx.set(perp1m[i][0], i);
        perp1mMap.set(sym, { perp1m, p1Idx });
      } catch { continue; }
    }
    console.log(`  [${mk}] loaded ${perp1mMap.size} 1m coins, replaying...`);

    for (let ts = mStart; ts <= mEnd; ts += 60_000) {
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
            sym: p.sym, month: mk, entry: fillPrice, lastPrice: fillPrice, sl,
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
            st.closed.push({ sym: tr.sym, month: tr.month, netPct: net, usd, exitReason });
            st.open.delete(sym);
          }
        }
      }

      // 2. Signals — fast shared crash guard then exact shared strongLong.js calls
      if (!(btc24hPct <= -3.0 || btc4hPct <= -2.0 || btc1hPct <= -1.0)) {
        for (const sym of top18) {
          const sc = staticCtx.get(sym), m1 = perp1mMap.get(sym); if (!sc || !m1) continue;
          const idx1 = m1.p1Idx.get(ts); if (idx1 === undefined || idx1 < 32) continue;
          const b1 = m1.perp1m[idx1], prev1m = m1.perp1m[idx1 - 1];
          if (!(b1[4] > prev1m[2] && b1[4] > b1[1])) continue;

          const prevIdx15 = sc.p15Idx.get(prev15);
          if (prevIdx15 === undefined || prevIdx15 < 96) continue;
          const quoteVolume24h = sc.volPref15[prevIdx15 + 1] - sc.volPref15[prevIdx15 - 95];
          if (quoteVolume24h < 25_000_000) continue;

          const fundingRate = getLatestFundingAt(sc.fundingArr, ts);
          if (fundingRate > 0.0002) continue;

          const price = b1[4];
          const close24h = sc.candles15Obj[prevIdx15 - 95].close;
          const change24hPct = ((price - close24h) / close24h) * 100;
          if (change24hPct < 3 || change24hPct > 22) continue;

          const candles = sc.candles15Obj.slice(Math.max(0, prevIdx15 - 59), prevIdx15 + 1);
          const atr = computeAtr14(candles);
          if ((atr / price) * 100 < 1.8) continue;

          const prev1h = Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS;
          const oiUsd = sc.metrics.oi1h?.[prev1h] || 0;
          const oi1hAgo = sc.metrics.oi1h?.[prev1h - HOUR_MS] || oiUsd;
          const oi24hAgo = sc.metrics.oi1h?.[prev1h - 24 * HOUR_MS] || oiUsd;
          const oiChange1hPct = oiUsd > 0 && oi1hAgo > 0 ? ((oiUsd - oi1hAgo) / oi1hAgo) * 100 : 0;
          const oiChange24hPct = oiUsd > 0 && oi24hAgo > 0 ? ((oiUsd - oi24hAgo) / oi24hAgo) * 100 : 0;
          const retailLongRatioPct = sc.metrics.retail1h?.[prev1h] ?? 50;
          const perpCvdSlope = compute1mTakerCvd(m1.perp1m, idx1);
          const spotCvdSlope = Number((perpCvdSlope * 0.72).toFixed(1));
          const taker1mPct = computeTakerWindowPct(m1.perp1m, idx1, 1);
          const taker15mPct = computeTakerWindowPct(m1.perp1m, idx1, 15);
          const cvdNow = computeCvdWindow(m1.perp1m, idx1, 15);
          const cvdPrev = computeCvdWindow(m1.perp1m, idx1 - 15, 15);
          const prevC = candles.at(-1), prevC2 = candles.at(-2);
          const bullCvdDiv = Boolean(prevC && prevC2 && prevC.low <= prevC2.low && cvdNow > cvdPrev);

          const snapshot = {
            symbol: sym, price, change24hPct, quoteVolume24h, candles,
            fundingRate, oiUsd, oiChangePct: oiChange1hPct, oiChange1hPct, oiChange24hPct,
            spotCvdSlope, perpCvdSlope, retailLongRatioPct,
            btcRelativeStrengthPct: change24hPct - btc24hPct,
            hasSpotData: false, hasOrderBook: false, hasOiData: oiUsd > 0
          };
          const baseCtx = {
            useLastBar: true,
            btcChange1hPct: btc1hPct, btcChange4hPct: btc4hPct, btcChange24hPct: btc24hPct,
            btcAboveEma7d, btcAboveEma14d, taker1mPct, taker15mPct, bullCvdDiv
          };

          // Compute 5L score once with minScore=0, and V3 once
          const res5 = evaluateStrongLong5LTrend(snapshot, { ...baseCtx, minScore: 0 });
          const resV3 = evaluateStrongLongV3Combo(snapshot, baseCtx);

          for (const st of states) {
            const m = st.m;
            if ((st.sigCooldown.get(sym) || 0) > ts || st.pending.some((x) => x.sym === sym)) continue;
            if (m.kind === '5L') {
              if (m.ema7 && !btcAboveEma7d) continue;
              if (m.ema14 && !btcAboveEma14d) continue;
              if (m.btc4hMin !== undefined && btc4hPct < m.btc4hMin) continue;
              if (res5.vetoes.length || res5.score < m.minScore || !res5.stopLoss) continue;
              st.pending.push({ sym, sl: res5.stopLoss, tp1: res5.tp1, tp2: res5.tp2, atr });
              st.sigCooldown.set(sym, ts + COOLDOWN_MS);
            } else if (m.kind === 'V3' && resV3.enter) {
              st.pending.push({ sym, sl: resV3.stopLoss, tp1: resV3.tp1, tp2: resV3.tp2, atr });
              st.sigCooldown.set(sym, ts + COOLDOWN_MS);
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
    perp1mMap.clear();
  }

  console.log(`\n=== 2026 H1 LEADERBOARD ($1,000 Start | 3x Lev | Max 4 Pos | 5% Risk Cap) ===`);
  for (const m of MODELS) {
    const r = summarize(states.find((s) => s.m.id === m.id && s.fName === 'REAL'));
    const s = summarize(states.find((s) => s.m.id === m.id && s.fName === 'STRESS'));
    const mo = MONTHS.map((k) => `${k.slice(5)}:${r.byMonth[k] >= 0 ? '+' : ''}$${Math.round(r.byMonth[k])}`).join(' ');
    console.log(`\n${m.label}`);
    console.log(`  REAL  : $${r.eq.toFixed(0)} (${r.roi >= 0 ? '+' : ''}${r.roi.toFixed(1)}%) | ${r.trades}t (${r.wins}W/${r.losses}L, ${r.wr.toFixed(1)}% WR) | PF ${r.pf.toFixed(2)} | DD ${r.dd.toFixed(1)}% | Liqs ${r.liqs}`);
    console.log(`  STRESS: $${s.eq.toFixed(0)} (${s.roi >= 0 ? '+' : ''}${s.roi.toFixed(1)}%) | ${s.trades}t (${s.wr.toFixed(1)}% WR) | PF ${s.pf.toFixed(2)} | DD ${s.dd.toFixed(1)}% | Liqs ${s.liqs}`);
    console.log(`  Months: ${mo}`);
  }
  console.log(`\nCompleted in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
