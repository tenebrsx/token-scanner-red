/**
 * Stages 1–3: 365-Day Unfiltered Mean Reversion v3 Discovery & Blind Validation
 *
 * Train: H1 2026 | Blind Validation: H2 2025
 * Universe: FULL top-18 live-like roster (BOTH gainers AND losers — no pre-filtering!)
 *
 * Tests:
 *   1. Equilibrium anchors: 24h VWAP, 72h VWAP, 4h EMA20, 48b Anchored VWAP
 *   2. Volatility-normalized stretch (Z-score & ATR multiples) monotonicity in both halves
 *   3. Exact archetypes: BLEEDER (BTW-type), HIGH_BASE_FLAG (BIGTIME-type), BLOW_OFF
 *   4. Funding-in-context & pre- vs post-settlement split
 *   5. v3 Gated State Machine (Calm / Stretched / Holding / Cracking) vs v2.1 on identical events
 *   6. Real 1m execution with strict REVERTED (touch macro VWAP before +1.5 ATR, 12h) + structural-stop PnL
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const MAX_HOLD_1M = 720; // 12h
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
  return ans >= 0 ? arr[ans] : null;
}

function precomputeSeries(k15) {
  const n = k15.length;
  const tp = new Float64Array(n);
  const pv = new Float64Array(n);
  const vol = new Float64Array(n);
  const cumPV = new Float64Array(n + 1);
  const cumV = new Float64Array(n + 1);
  const cumTp = new Float64Array(n + 1);
  const cumTp2 = new Float64Array(n + 1);
  const atr14 = new Float64Array(n);
  const rsi14 = new Float64Array(n);
  const ema20_4h = new Float64Array(n); // 4h EMA20 approximated smoothly on 15m (span = 20*16 = 320 bars)

  const k4h = 2 / (320 + 1);
  let emaPrev = k15[0][4];
  let trSum = 0, avgG = 0, avgL = 0;

  for (let i = 0; i < n; i++) {
    const h = k15[i][2], l = k15[i][3], c = k15[i][4], v = Math.max(k15[i][5], 1e-9);
    const t = (h + l + c) / 3;
    tp[i] = t; pv[i] = t * v; vol[i] = v;
    cumPV[i + 1] = cumPV[i] + pv[i];
    cumV[i + 1] = cumV[i] + v;
    cumTp[i + 1] = cumTp[i] + t;
    cumTp2[i + 1] = cumTp2[i] + t * t;

    emaPrev = i === 0 ? c : c * k4h + emaPrev * (1 - k4h);
    ema20_4h[i] = emaPrev;

    const prevC = i > 0 ? k15[i - 1][4] : k15[i][1];
    const tr = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
    if (i < 14) {
      trSum += tr;
      atr14[i] = trSum / (i + 1);
    } else {
      atr14[i] = (atr14[i - 1] * 13 + tr) / 14;
    }

    if (i > 0) {
      const diff = c - prevC;
      const g = diff > 0 ? diff : 0;
      const ls = diff < 0 ? -diff : 0;
      if (i <= 14) {
        avgG += g / 14; avgL += ls / 14;
        rsi14[i] = 50;
      } else {
        avgG = (avgG * 13 + g) / 14;
        avgL = (avgL * 13 + ls) / 14;
        rsi14[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
      }
    } else {
      rsi14[i] = 50;
    }
  }

  function rollingVwapZ(idx, len) {
    const start = Math.max(0, idx - len + 1);
    const cnt = idx - start + 1;
    const sumV = cumV[idx + 1] - cumV[start];
    const vw = sumV > 0 ? (cumPV[idx + 1] - cumPV[start]) / sumV : k15[idx][4];
    const mean = (cumTp[idx + 1] - cumTp[start]) / cnt;
    const varTp = Math.max(0, (cumTp2[idx + 1] - cumTp2[start]) / cnt - mean * mean);
    const sd = Math.sqrt(varTp) || vw * 0.01;
    return { vwap: vw, z: (k15[idx][4] - vw) / sd, sd };
  }

  return { rollingVwapZ, atr14, rsi14, ema20_4h };
}

function build15mDeltaMap(perp1m) {
  const m = new Map();
  let curTs = -1, d = 0, v = 0;
  for (let i = 0; i < perp1m.length; i++) {
    const b = perp1m[i];
    const b15 = Math.floor(b[0] / BAR15_MS) * BAR15_MS;
    if (b15 !== curTs) {
      if (curTs >= 0) m.set(curTs, { delta: d, vol: v });
      curTs = b15; d = 0; v = 0;
    }
    const bv = b[5] || 0, buy = b[6] || 0;
    d += 2 * buy - bv;
    v += bv;
  }
  if (curTs >= 0) m.set(curTs, { delta: d, vol: v });
  return m;
}

// Strict 1m grader: REVERTED (touch targetAnchor before +1.5 ATR above entry within 12h)
// Also simulates structural-stop short (SL = stopPrice, TP1 = targetAnchor [50%->BE], TP2 = targetAnchor - 1 ATR)
function gradeEvent1m(perp1m, startIdx, fMap, targetAnchor, atr, stopPrice, fr) {
  const b0 = perp1m[startIdx];
  if (!b0) return null;
  const entry = b0[1];
  const entryFill = entry * (1 - fr.entrySlip / 100);
  const upThresh = entry + 1.5 * atr;
  const alreadyBelow = entry <= targetAnchor;

  let outcome = alreadyBelow ? 'ALREADY_BELOW' : 'DRIFTED';
  let tRevertMin = null;
  let mae = 0, mfe = 0, r12h = 0;

  // Structural-stop trade simulation
  let sl = Math.max(stopPrice, entryFill * 1.015);
  const tp1 = targetAnchor < entryFill * 0.992 ? targetAnchor : entryFill * 0.96;
  const tp2 = Math.min(tp1 - atr, entryFill * 0.91);
  let tp1Done = false, exitP = null, fundPct = 0;

  const end = Math.min(perp1m.length - 1, startIdx + MAX_HOLD_1M);
  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const mins = j - startIdx + 1;
    const fRate = fMap.get(b[0]);
    if (fRate) fundPct += fRate * 100 * (tp1Done ? 0.5 : 1.0);

    const up = ((b[2] - entry) / entry) * 100;
    const dn = ((entry - b[3]) / entry) * 100;
    if (up > mae) mae = up;
    if (dn > mfe) mfe = dn;

    if (!alreadyBelow && outcome === 'DRIFTED') {
      if (b[2] >= upThresh) outcome = 'CONTINUED';
      else if (b[3] <= targetAnchor) { outcome = 'REVERTED'; tRevertMin = mins; }
    }

    if (exitP === null) {
      if (b[2] >= sl) {
        exitP = Math.max(sl, b[1]) * (1 + fr.stopSlip / 100);
      } else if (b[3] <= tp2) {
        exitP = tp2;
      } else if (!tp1Done && b[3] <= tp1) {
        tp1Done = true;
        sl = entryFill;
      }
    }
    if (j === end) r12h = ((b[4] - entry) / entry) * 100;
  }

  if (exitP === null) exitP = perp1m[end][4] * (1 + fr.entrySlip / 100);
  const gross = tp1Done
    ? ((entryFill - tp1) / entryFill) * 100 * 0.5 + ((entryFill - exitP) / entryFill) * 100 * 0.5
    : ((entryFill - exitP) / entryFill) * 100;

  return {
    outcome,
    tRevertMin,
    mae,
    mfe,
    r12h,
    fundPct,
    net: gross + fundPct - fr.feeRt
  };
}

// Evaluate candidate v3 state machine cleanly at bar i
function classifyV3(f) {
  // Hard bleeder gate: never stretched above macro mean recently, or already deeply below it
  if (f.isBleeder || (f.z72 < -0.2 && f.peakZ72_6h < 1.5)) {
    return { stage: 'CALM', reason: 'BLEEDER_OR_BELOW' };
  }
  // Must have had a real upward dislocation above macro mean (peak after local low!)
  const stretchedNow = f.z72 >= 1.8 && f.atrDist72 >= 2.0 && f.peakAfterLow24h;
  const stretchedRecently = f.peakZ72_6h >= 2.0 && f.peakAtrDist72_6h >= 2.5 && f.peakAfterLow24h;
  if (!stretchedNow && !stretchedRecently) {
    return { stage: 'CALM', reason: 'NOT_STRETCHED' };
  }
  // If already reverted past macro mean, reversion is DONE (not an entry!)
  if (f.close <= f.vwap72 * 1.005) {
    return { stage: 'REVERTED_DONE', reason: 'AT_MEAN' };
  }
  // High-base bull flag / pre-settlement extreme negative funding warning -> HOLDING (never Cracking!)
  const preSettleTrap = f.fundPct <= -0.15 && f.close >= f.vwap24 && f.minsToSettle <= 90;
  if (preSettleTrap || (f.isHighBaseFlag && !f.crackedFloor && !f.freshVwap24Cross)) {
    return { stage: 'HOLDING', reason: preSettleTrap ? 'PRE_SETTLE_HOLD' : 'HIGH_BASE_FLAG' };
  }
  // Cracking: genuine structural failure (closed below flag floor OR fresh cross below 24h VWAP from above
  // OR lower-high break) + negative bar delta + OI not expanding violently
  const structCrack = f.crackedFloor || f.freshVwap24Cross || (f.lowerHighBreak && f.ddFromPeak6h >= 2.0);
  const flowConfirm = f.negDelta15 && f.oiChg1h <= 2.0 && f.ret15 < 0;
  if (structCrack && flowConfirm && !f.isHighBaseFlag) {
    return { stage: 'CRACKING', reason: f.crackedFloor ? 'FLOOR_BREAK' : f.freshVwap24Cross ? 'VWAP24_CROSS' : 'LH_BREAK' };
  }
  return { stage: 'STRETCHED', reason: 'EXTENDED_NO_CRACK' };
}

async function runHalf(label, vaultDir, rosterFile, metricsDir, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const allSyms = new Set();
  for (const m of months) for (const s of roster.monthSymbols[m] || []) allSyms.add(s);

  const staticCtx = new Map();
  for (const sym of allSyms) {
    if (sym === 'BTCUSDT') continue;
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m', `${sym}.json`), 'utf8'));
      if (k15.length < 360) continue;
      const fund = JSON.parse(await fs.readFile(path.join(vaultDir, 'funding', `${sym}.json`), 'utf8'));
      const metrics = JSON.parse(await fs.readFile(path.join(vaultDir, metricsDir, `${sym}.json`), 'utf8'));
      const fMap = new Map();
      for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
      const ser = precomputeSeries(k15);
      staticCtx.set(sym, { k15, fund, fMap, metrics, ser });
    } catch { continue; }
  }

  const events = [];
  let loadedChunks = 0;

  for (const mk of months) {
    const [yr, mo] = mk.split('-').map(Number);
    const mStart = Date.UTC(yr, mo - 1, 1);
    const mEnd = Date.UTC(yr, mo, 1) - 60_000;

    // Sample every 8th 15m bar (2h grid) across ALL top-18 roster coins (gainers + losers)
    // PLUS every bar where a candidate CRACKING / HOLDING / BLOW_OFF occurs (12h per-coin cooldown per archetype/stage)
    const candsBySym = new Map();

    for (const sym of roster.monthSymbols[mk] || []) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15, fund, metrics, ser } = sc;
      const nextOkByBucket = new Map();

      for (let i = 300; i < k15.length - 60; i++) {
        const b = k15[i], ts = b[0];
        if (ts < mStart || ts > mEnd) continue;
        const top18 = roster.rosterByTime[ts];
        if (!top18 || !top18.includes(sym)) continue;

        const close = b[4];
        const atr = ser.atr14[i] || close * 0.015;
        const v24 = ser.rollingVwapZ(i, 96);
        const v72 = ser.rollingVwapZ(i, 288);
        const ema4h = ser.ema20_4h[i];
        const rsi = ser.rsi14[i];
        const chg24 = ((close - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        const ret15 = ((close - b[1]) / b[1]) * 100;

        // 24h & 6h peak / low analysis (strictly lookback)
        let hi24 = -Infinity, hi24Idx = i - 96, lo24 = Infinity, lo24Idx = i - 96;
        let below72Count24h = 0;
        for (let j = i - 95; j <= i; j++) {
          if (k15[j][2] > hi24) { hi24 = k15[j][2]; hi24Idx = j; }
          if (k15[j][3] < lo24) { lo24 = k15[j][3]; lo24Idx = j; }
          const v72j = ser.rollingVwapZ(j, 288);
          if (k15[j][4] < v72j.vwap) below72Count24h++;
        }
        const peakAfterLow24h = hi24Idx > lo24Idx;
        const isBleeder = below72Count24h >= 67 && close < v72.vwap; // >=70% of last 24h below 72h VWAP

        // 6h window (24 bars) for peak stretch & high-base flag structure
        let hi6 = -Infinity, hi6Idx = i - 23;
        let peakZ72_6h = -99, peakAtrDist72_6h = -99;
        let aboveV24Streak = 0;
        for (let j = i - 23; j <= i; j++) {
          if (k15[j][2] > hi6) { hi6 = k15[j][2]; hi6Idx = j; }
          const v72j = ser.rollingVwapZ(j, 288);
          const zj = (k15[j][2] - v72j.vwap) / v72j.sd;
          const aj = (k15[j][2] - v72j.vwap) / (ser.atr14[j] || k15[j][4] * 0.015);
          if (zj > peakZ72_6h) peakZ72_6h = zj;
          if (aj > peakAtrDist72_6h) peakAtrDist72_6h = aj;
        }
        for (let j = i; j >= i - 16; j--) {
          if (k15[j][4] >= ser.rollingVwapZ(j, 96).vwap) aboveV24Streak++;
          else break;
        }
        const barsSincePeak6h = i - hi6Idx;
        const ddFromPeak6h = hi6 > 0 ? ((hi6 - close) / hi6) * 100 : 0;

        // Post-peak flag floor & higher lows
        let flagFloor = Infinity, higherLows = 0;
        if (barsSincePeak6h >= 3) {
          for (let j = hi6Idx + 1; j < i; j++) {
            if (k15[j][3] < flagFloor) flagFloor = k15[j][3];
            if (j > hi6Idx + 1 && k15[j][3] >= k15[j - 1][3] * 0.998) higherLows++;
          }
        }
        const crackedFloor = flagFloor < Infinity && close < flagFloor && b[2] < hi6;
        const prevV24 = ser.rollingVwapZ(i - 1, 96);
        const freshVwap24Cross = close < v24.vwap && k15[i - 1][4] >= prevV24.vwap && peakZ72_6h >= 1.5;
        const lowerHighBreak = barsSincePeak6h >= 2 && barsSincePeak6h <= 16 && b[2] < hi6 && close < k15[i - 1][3];

        // Archetype tags
        const isHighBaseFlag =
          peakZ72_6h >= 2.0 &&
          barsSincePeak6h >= 4 &&
          aboveV24Streak >= 4 &&
          ddFromPeak6h <= 6.5 &&
          higherLows >= 2 &&
          !crackedFloor;
        const isBlowOff = peakZ72_6h >= 2.5 && peakAfterLow24h && (crackedFloor || freshVwap24Cross || lowerHighBreak);

        // OI & Funding
        const p1h = Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS;
        const oi = metrics.oi1h?.[p1h] || 0;
        const oi1 = metrics.oi1h?.[p1h - HOUR_MS] || oi;
        const oiChg1h = oi > 0 && oi1 > 0 ? ((oi - oi1) / oi1) * 100 : 0;

        const fObj = getLatestFunding(fund, ts);
        const fundPct = fObj ? fObj.rate * 100 : 0;
        // Standard 8h Binance funding settlement UTC 00/08/16
        const mod8h = ts % (8 * HOUR_MS);
        const minsToSettle = Math.round(((8 * HOUR_MS - mod8h) % (8 * HOUR_MS)) / 60_000);
        const postSettle60 = mod8h <= HOUR_MS;

        // Approximate v2.1 score (without real spot CVD, using perp candle proxy as in earlier study)
        let fPts = 0;
        if (fundPct <= -0.35) fPts = 45;
        else if (fundPct <= -0.15) fPts = 35;
        else if (fundPct <= -0.05) fPts = 25;
        else if (fundPct < -0.01) fPts = 15;
        let sPts = 0;
        const pVsV24 = ((hi6 - v24.vwap) / v24.vwap) * 100;
        if (pVsV24 >= 10 || chg24 >= 20) sPts += 15;
        else if (pVsV24 >= 6 || chg24 >= 12) sPts += 10;
        if (ddFromPeak6h >= 5 && ddFromPeak6h <= 18) sPts += 15;
        else if (ddFromPeak6h >= 2 && ddFromPeak6h <= 22) sPts += 10;
        else if (ddFromPeak6h >= 1) sPts += 5;
        let flPts = 0;
        if (close < v24.vwap || crackedFloor) flPts += 15;
        if (postSettle60 && fundPct <= -0.05) flPts += 5;
        const v2Score = Math.min(100, fPts + Math.min(30, sPts) + Math.min(25, flPts));

        // Decide whether to sample this bar (avoid storing 1M redundant bars; 6h cooldown per bucket)
        const atrDist72 = (close - v72.vwap) / atr;
        const atrDist24 = (close - v24.vwap) / atr;
        const atrDist4h = (close - ema4h) / atr;

        // Quick pre-stage (delta refined once 1m chunk loads)
        let bucket = 'GRID';
        if (isBlowOff) bucket = 'BLOW_OFF';
        else if (isHighBaseFlag) bucket = 'FLAG';
        else if (isBleeder) bucket = 'BLEEDER';
        else if (v72.z >= 2.0 && peakAfterLow24h) bucket = 'STRETCH';
        else if (v2Score >= 60) bucket = 'V2_HIGH';
        else if (i % 16 !== 0) continue; // 4h sample grid for baseline calm coins

        const nextOk = nextOkByBucket.get(bucket) || 0;
        if (ts < nextOk) continue;
        nextOkByBucket.set(bucket, ts + 6 * HOUR_MS);

        if (!candsBySym.has(sym)) candsBySym.set(sym, []);
        candsBySym.get(sym).push({
          half: label, sym, mk, ts, closeTs: ts + BAR15_MS,
          close, atr, rsi, chg24, ret15,
          vwap24: v24.vwap, z24: v24.z, atrDist24,
          vwap72: v72.vwap, z72: v72.z, atrDist72,
          ema4h, atrDist4h,
          peakZ72_6h, peakAtrDist72_6h, peakAfterLow24h,
          ddFromPeak6h, barsSincePeak6h, hi6,
          crackedFloor, freshVwap24Cross, lowerHighBreak,
          isBleeder, isHighBaseFlag, isBlowOff,
          oiChg1h, fundPct, minsToSettle, postSettle60,
          v2Score
        });
      }
    }

    // Load 1m chunks and attach real 15m perp taker delta + exact 1m outcomes!
    for (const [sym, cands] of candsBySym.entries()) {
      const sc = staticCtx.get(sym);
      let perp1m;
      try {
        const gz = await fs.readFile(path.join(vaultDir, 'chunks_1m', mk, `${sym}.json.gz`));
        perp1m = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
        loadedChunks++;
      } catch { continue; }

      const deltaMap = build15mDeltaMap(perp1m);
      const p1Idx = new Map();
      for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

      for (const c of cands) {
        const idx1 = p1Idx.get(c.closeTs);
        if (idx1 === undefined || idx1 + 60 >= perp1m.length) continue;
        const dm = deltaMap.get(c.ts);
        c.barDelta = dm ? dm.delta : 0;
        c.negDelta15 = c.barDelta < 0;

        const v3 = classifyV3(c);
        c.v3Stage = v3.stage;
        c.v3Reason = v3.reason;

        // Grade against 3 equilibrium anchors (72h VWAP, 24h VWAP, 4h EMA20)
        const stopPrice = Math.max(c.hi6 * 1.005, c.close + 1.5 * c.atr);
        const g72 = gradeEvent1m(perp1m, idx1, sc.fMap, c.vwap72, c.atr, stopPrice, FR_REAL);
        const g72S = gradeEvent1m(perp1m, idx1, sc.fMap, c.vwap72, c.atr, stopPrice, FR_STRESS);
        const g24 = gradeEvent1m(perp1m, idx1, sc.fMap, c.vwap24, c.atr, stopPrice, FR_REAL);
        const g4h = gradeEvent1m(perp1m, idx1, sc.fMap, c.ema4h, c.atr, stopPrice, FR_REAL);
        if (!g72 || !g24 || !g4h) continue;

        events.push({ ...c, g72, g72S, g24, g4h });
      }
    }
  }

  console.log(`  [${label}] loaded ${loadedChunks} 1m chunks -> ${events.length} graded events`);
  return events;
}

function summarize(arr, gKey = 'g72', sKey = 'g72S') {
  if (!arr.length) return null;
  const n = arr.length;
  const g = arr.map((e) => e[gKey]);
  const elig = g.filter((x) => x.outcome !== 'ALREADY_BELOW');
  const rev = elig.filter((x) => x.outcome === 'REVERTED').length;
  const cont = elig.filter((x) => x.outcome === 'CONTINUED').length;
  const revPct = elig.length ? (rev / elig.length) * 100 : 0;
  const contPct = elig.length ? (cont / elig.length) * 100 : 0;
  const abPct = ((n - elig.length) / n) * 100;
  const low12 = (g.filter((x) => x.r12h < 0).length / n) * 100;
  const maeM = med(g.map((x) => x.mae));
  const mfeM = med(g.map((x) => x.mfe));
  const gw = g.filter((x) => x.net > 0).reduce((s, x) => s + x.net, 0);
  const gl = Math.abs(g.filter((x) => x.net <= 0).reduce((s, x) => s + x.net, 0));
  const pf = gl > 0 ? gw / gl : 99;
  const av = avg(g.map((x) => x.net));
  let spf = 0;
  if (sKey && arr[0][sKey]) {
    const st = arr.map((e) => e[sKey]);
    const sgw = st.filter((x) => x.net > 0).reduce((s, x) => s + x.net, 0);
    const sgl = Math.abs(st.filter((x) => x.net <= 0).reduce((s, x) => s + x.net, 0));
    spf = sgl > 0 ? sgw / sgl : 99;
  }
  return { n, eligN: elig.length, revPct, contPct, abPct, low12, maeM, mfeM, pf, spf, av };
}

function row(lbl, h1, h2, gKey = 'g72', sKey = 'g72S') {
  const s1 = summarize(h1, gKey, sKey);
  const s2 = summarize(h2, gKey, sKey);
  const fmtS = (s) =>
    s
      ? `n=${String(s.n).padStart(5)} rev:${s.revPct.toFixed(1).padStart(4)}% cont:${s.contPct.toFixed(1).padStart(4)}% <0:${s.low12.toFixed(1).padStart(4)}% MAE:${s.maeM.toFixed(1).padStart(4)}% PF:${s.pf.toFixed(2)}/${s.spf.toFixed(2)}`
      : `n=    0`;
  console.log(`  ${lbl.padEnd(28)} | H1: ${fmtS(s1)} || H2(blind): ${fmtS(s2)}`);
}

async function main() {
  const t0 = Date.now();
  console.log('Running Stages 1–3 Unfiltered Mean Reversion v3 Discovery (H1 2026 train | H2 2025 blind)...');
  const h1 = await runHalf('H1_2026', '/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  const h2 = await runHalf('H2_2025', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);

  console.log(`\n=== 365-DAY UNFILTERED MEAN REVERSION v3 DISCOVERY (${((Date.now() - t0) / 1000).toFixed(1)}s) ===`);
  console.log('Legend: rev = touched macro anchor BEFORE +1.5 ATR (12h) | cont = +1.5 ATR first | <0 = lower @12h | PF = REAL/STRESS (structural SL)\n');

  console.log('--- 1. EQUILIBRIUM ANCHOR COMPARISON (on coins stretched z >= 2.0 above anchor) ---');
  row('Anchor = 72h VWAP (z72>=2)', h1.filter((e) => e.z72 >= 2.0), h2.filter((e) => e.z72 >= 2.0), 'g72', 'g72S');
  row('Anchor = 24h VWAP (z24>=2)', h1.filter((e) => e.z24 >= 2.0), h2.filter((e) => e.z24 >= 2.0), 'g24', null);
  row('Anchor = 4h EMA20 (atr>=2.5)', h1.filter((e) => e.atrDist4h >= 2.5), h2.filter((e) => e.atrDist4h >= 2.5), 'g4h', null);

  console.log('\n--- 2. MONOTONIC STRETCH CHECK (z72 above 72h VWAP) ---');
  row('z72 < -0.5 (below mean)',   h1.filter((e) => e.z72 < -0.5), h2.filter((e) => e.z72 < -0.5));
  row('-0.5 <= z72 < 1.0',         h1.filter((e) => e.z72 >= -0.5 && e.z72 < 1.0), h2.filter((e) => e.z72 >= -0.5 && e.z72 < 1.0));
  row('1.0 <= z72 < 2.0',          h1.filter((e) => e.z72 >= 1.0 && e.z72 < 2.0), h2.filter((e) => e.z72 >= 1.0 && e.z72 < 2.0));
  row('2.0 <= z72 < 3.0',          h1.filter((e) => e.z72 >= 2.0 && e.z72 < 3.0), h2.filter((e) => e.z72 >= 2.0 && e.z72 < 3.0));
  row('z72 >= 3.0',                h1.filter((e) => e.z72 >= 3.0), h2.filter((e) => e.z72 >= 3.0));

  console.log('\n--- 3. ARCHETYPE AUDIT (v2.1 false-positive leak vs v3 leak) ---');
  for (const [lbl, fn] of [
    ['BLEEDER (BTW-type)', (e) => e.isBleeder],
    ['HIGH_BASE_FLAG (BIGTIME)', (e) => e.isHighBaseFlag],
    ['BLOW_OFF (true crack)', (e) => e.isBlowOff]
  ]) {
    const a1 = h1.filter(fn), a2 = h2.filter(fn);
    const v2Leak1 = a1.filter((e) => e.v2Score >= 60).length;
    const v2Leak2 = a2.filter((e) => e.v2Score >= 60).length;
    const v3Leak1 = a1.filter((e) => e.v3Stage === 'CRACKING').length;
    const v3Leak2 = a2.filter((e) => e.v3Stage === 'CRACKING').length;
    row(lbl, a1, a2);
    console.log(`     Leaks -> v2.1 >=60: H1=${v2Leak1}/${a1.length} H2=${v2Leak2}/${a2.length}  |  v3 CRACKING: H1=${v3Leak1}/${a1.length} H2=${v3Leak2}/${a2.length}`);
  }

  console.log('\n--- 4. v2.1 vs v3 STATE MACHINE (ON IDENTICAL UNFILTERED UNIVERSE) ---');
  console.log('  [v2.1 buckets]');
  row('v2.1 CALM (<40)',          h1.filter((e) => e.v2Score < 40), h2.filter((e) => e.v2Score < 40));
  row('v2.1 WATCH (40..59)',      h1.filter((e) => e.v2Score >= 40 && e.v2Score < 60), h2.filter((e) => e.v2Score >= 40 && e.v2Score < 60));
  row('v2.1 NEAR_SHORT (60..74)', h1.filter((e) => e.v2Score >= 60 && e.v2Score < 75), h2.filter((e) => e.v2Score >= 60 && e.v2Score < 75));
  row('v2.1 TRIG_READY (>=75)',   h1.filter((e) => e.v2Score >= 75), h2.filter((e) => e.v2Score >= 75));
  console.log('  [v3 gated states]');
  row('v3 CALM',                  h1.filter((e) => e.v3Stage === 'CALM'), h2.filter((e) => e.v3Stage === 'CALM'));
  row('v3 STRETCHED',             h1.filter((e) => e.v3Stage === 'STRETCHED'), h2.filter((e) => e.v3Stage === 'STRETCHED'));
  row('v3 HOLDING (flag/trap)',   h1.filter((e) => e.v3Stage === 'HOLDING'), h2.filter((e) => e.v3Stage === 'HOLDING'));
  row('v3 CRACKING (all)',        h1.filter((e) => e.v3Stage === 'CRACKING'), h2.filter((e) => e.v3Stage === 'CRACKING'));
  row('v3 CRACKING (VWAP24)',     h1.filter((e) => e.v3Stage === 'CRACKING'), h2.filter((e) => e.v3Stage === 'CRACKING'), 'g24', null);

  console.log('\n--- 5. CRACKING SUB-GATES & FUNDING CONTEXT (CALIBRATION TABLE INPUTS) ---');
  const c1 = h1.filter((e) => e.v3Stage === 'CRACKING');
  const c2 = h2.filter((e) => e.v3Stage === 'CRACKING');
  row('CRACK · Floor break',       c1.filter((e) => e.crackedFloor), c2.filter((e) => e.crackedFloor));
  row('CRACK · Fresh VWAP24 x',    c1.filter((e) => e.freshVwap24Cross), c2.filter((e) => e.freshVwap24Cross));
  row('CRACK · LH break',          c1.filter((e) => e.lowerHighBreak), c2.filter((e) => e.lowerHighBreak));
  row('CRACK · OI <= 0%',          c1.filter((e) => e.oiChg1h <= 0), c2.filter((e) => e.oiChg1h <= 0));
  row('CRACK · fund >= 0%',        c1.filter((e) => e.fundPct >= 0), c2.filter((e) => e.fundPct >= 0));
  row('CRACK · -0.05<fund<0%',     c1.filter((e) => e.fundPct < 0 && e.fundPct > -0.05), c2.filter((e) => e.fundPct < 0 && e.fundPct > -0.05));
  row('CRACK · fund <= -0.05%',    c1.filter((e) => e.fundPct <= -0.05), c2.filter((e) => e.fundPct <= -0.05));
  row('CRACK · post-settle 60m',   c1.filter((e) => e.postSettle60), c2.filter((e) => e.postSettle60));
  row('CRACK · peakZ72 >= 3.0',    c1.filter((e) => e.peakZ72_6h >= 3.0), c2.filter((e) => e.peakZ72_6h >= 3.0));
  row('CRACK · z72 >= 2.0 now',    c1.filter((e) => e.z72 >= 2.0), c2.filter((e) => e.z72 >= 2.0));
  row('CRACK · z72 < 2.0 (mid)',   c1.filter((e) => e.z72 < 2.0), c2.filter((e) => e.z72 < 2.0));

  console.log('\n--- 6. PRE-SETTLEMENT vs POST-SETTLEMENT ON STRETCHED + NEG FUNDING (<=-0.10%) ---');
  const neg1 = h1.filter((e) => e.peakZ72_6h >= 2.0 && e.fundPct <= -0.10);
  const neg2 = h2.filter((e) => e.peakZ72_6h >= 2.0 && e.fundPct <= -0.10);
  row('Pre-settle (<=90m left)',   neg1.filter((e) => e.minsToSettle <= 90), neg2.filter((e) => e.minsToSettle <= 90));
  row('Post-settle (0..60m)',      neg1.filter((e) => e.postSettle60), neg2.filter((e) => e.postSettle60));
  row('Mid-cycle (>90m left)',     neg1.filter((e) => e.minsToSettle > 90 && !e.postSettle60), neg2.filter((e) => e.minsToSettle > 90 && !e.postSettle60));
}

main().catch((e) => { console.error(e); process.exit(1); });
