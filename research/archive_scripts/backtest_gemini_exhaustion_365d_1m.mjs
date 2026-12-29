/**
 * 365-Day (H2 2025 + H1 2026) 1-MINUTE Backtest of Gemini's Two-Stage Exhaustion State Machine
 *
 * Tests the testable subset using REAL 1m taker buy/sell delta (from chunks_1m),
 * 15m OHLCV, 8h funding (exact settlements crossed), and 1h OI.
 * Missing in historical vaults: real Spot CVD (perp taker CVD used as proxy),
 * L2 order book depth, and liquidation feed.
 *
 * Compares:
 *   1. Exact Gemini SPEC_EITHER: Z>=2.5 + 3/4 Stage 1 + 10-bar timer + climax_high*1.01 invalidation
 *      + Stage 2 (close < climax_low OR close < micro_VWAP) & real barDelta < 0
 *   2. Stage 2 variants: STRICT_LOW, STRICT_VWAP, MID_FAIL, EITHER_RED
 *   3. Stage 1 quorum sensitivity: 2/4, 3/4, 4/4
 *   4. Stage 1-only baseline (enter immediately when STATE 1 arms — measures value of Stage 2!)
 *   5. Funding-regime splits (funding >= 0, < 0, -0.35..-0.01, <= -0.35)
 *   6. Built-in Gemini invalidation stop (SL = climax_high * 1.005) vs fixed SL+5 / SL+8 (apples-to-apples)
 *   7. True Positive (-5% before +4% above climax_high) AND symmetric (-5% before +4% from entry) + MAE/MFE
 *   8. Stage 1 condition attribution (D1 climax / D2 CVD div / D3 OI flatten / D4 vel decel) on winners vs losers
 *   9. Strict H1 2026 vs blind H2 2025 split to detect overfitting
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const COOLDOWN_MS = 12 * HOUR_MS;
const MAX_HOLD_1M = 1440; // 24h
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

function avg(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }
function pctile(a, p) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const idx = Math.min(s.length - 1, Math.max(0, Math.floor((p / 100) * (s.length - 1))));
  return s[idx];
}
function getLatestFunding(arr, ts) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time <= ts) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans >= 0 ? arr[ans].rate : 0;
}

// Exact match to src/engine/indicators.js computeAnchoredVWAP (lookback 48)
function anchoredVwapAt(k15, idx, lookback = 48) {
  const start = Math.max(0, idx - lookback + 1);
  let minIdx = start, maxIdx = start;
  let minLow = Infinity, maxHigh = -Infinity;
  for (let i = start; i <= idx; i++) {
    if (k15[i][3] < minLow) { minLow = k15[i][3]; minIdx = i; }
    if (k15[i][2] > maxHigh) { maxHigh = k15[i][2]; maxIdx = i; }
  }
  const lastClose = k15[idx][4];
  const midpoint = (minLow + maxHigh) / 2;
  let anchorIdx = lastClose >= midpoint ? minIdx : maxIdx;
  if (idx - anchorIdx + 1 < 6) anchorIdx = Math.max(start, idx - 11);

  let cumPV = 0, cumV = 0, sumTp = 0, n = 0;
  for (let i = anchorIdx; i <= idx; i++) {
    const tp = (k15[i][2] + k15[i][3] + k15[i][4]) / 3;
    const v = Math.max(k15[i][5], 1e-9);
    cumPV += tp * v; cumV += v; sumTp += tp; n++;
  }
  const vwap = cumV > 0 ? cumPV / cumV : lastClose;
  const meanTp = n > 0 ? sumTp / n : lastClose;
  let varSum = 0;
  for (let i = anchorIdx; i <= idx; i++) {
    const tp = (k15[i][2] + k15[i][3] + k15[i][4]) / 3;
    varSum += (tp - meanTp) ** 2;
  }
  const sd = (n >= 2 ? Math.sqrt(varSum / n) : 0) || vwap * 0.01;
  return { vwap, zScore: (lastClose - vwap) / sd };
}

function rollingVwapAt(k15, idx, lookback = 24) {
  const start = Math.max(0, idx - lookback + 1);
  let cumPV = 0, cumV = 0;
  for (let i = start; i <= idx; i++) {
    const tp = (k15[i][2] + k15[i][3] + k15[i][4]) / 3;
    const v = Math.max(k15[i][5], 1e-9);
    cumPV += tp * v; cumV += v;
  }
  return cumV > 0 ? cumPV / cumV : k15[idx][4];
}

// Simulate short on exact 1m bars with exact funding crossed
function simShort1m(perp1m, startIdx, fMap, slPriceFixed, tp1Pct, tp2Pct, fr, climaxHigh) {
  const b0 = perp1m[startIdx];
  if (!b0) return null;
  const entry = b0[1] * (1 - fr.entrySlip / 100);
  let sl = slPriceFixed;
  const tp1 = entry * (1 - tp1Pct / 100);
  const tp2 = entry * (1 - tp2Pct / 100);
  let tp1Done = false, fundPct = 0, exitP = null, exitReason = 'TIME';
  let maxUp = 0, maxDrop = 0, r1h = null, r4h = null, r12h = null, r24h = null;
  let tpGemini = null; // -5% from entry before +4% above climaxHigh
  let tpSym = null;    // -5% from entry before +4% above entry
  const gemUp = climaxHigh * 1.04;
  const gemDn = entry * 0.95;
  const symUp = entry * 1.04;
  const end = Math.min(perp1m.length - 1, startIdx + MAX_HOLD_1M);

  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const mins = j - startIdx + 1;
    const fRate = fMap.get(b[0]);
    if (fRate) fundPct += fRate * 100 * (tp1Done ? 0.5 : 1.0);

    const upPct = ((b[2] - entry) / entry) * 100;
    const dnPct = ((entry - b[3]) / entry) * 100; // positive = favorable drop
    if (upPct > maxUp) maxUp = upPct;
    if (dnPct > maxDrop) maxDrop = dnPct;

    if (tpGemini === null) {
      if (b[2] >= gemUp) tpGemini = false; // conservative: adverse hit checked first
      else if (b[3] <= gemDn) tpGemini = true;
    }
    if (tpSym === null) {
      if (b[2] >= symUp) tpSym = false;
      else if (b[3] <= gemDn) tpSym = true;
    }

    if (mins === 60) r1h = ((b[4] - entry) / entry) * 100;
    if (mins === 240) r4h = ((b[4] - entry) / entry) * 100;
    if (mins === 720) r12h = ((b[4] - entry) / entry) * 100;
    if (j === end) r24h = ((b[4] - entry) / entry) * 100;

    if (exitP === null) {
      if (b[2] >= sl) {
        exitP = Math.max(sl, b[1]) * (1 + fr.stopSlip / 100);
        exitReason = tp1Done ? 'BE' : 'SL';
      } else if (b[3] <= tp2) {
        exitP = tp2;
        exitReason = 'TP2';
      } else if (!tp1Done && b[3] <= tp1) {
        tp1Done = true;
        sl = entry;
      }
    }
  }
  if (exitP === null) exitP = perp1m[end][4] * (1 + fr.entrySlip / 100);
  const gross = tp1Done
    ? ((entry - tp1) / entry) * 100 * 0.5 + ((entry - exitP) / entry) * 100 * 0.5
    : ((entry - exitP) / entry) * 100;
  return {
    net: gross + fundPct - fr.feeRt,
    fundPct,
    exitReason,
    mae: maxUp,
    mfe: maxDrop,
    tpGemini: tpGemini === true,
    tpGeminiHit: tpGemini !== null,
    tpSym: tpSym === true,
    r1h: r1h ?? r24h ?? 0,
    r4h: r4h ?? r24h ?? 0,
    r12h: r12h ?? r24h ?? 0,
    r24h: r24h ?? 0
  };
}

// Compute 15m real taker delta & cumulative perp CVD aligned with k15 timestamps from chunks_1m
function build15mDeltaMap(perp1m) {
  const deltaByTs = new Map();
  let curTs = -1, curDelta = 0, curBuy = 0, curVol = 0;
  for (let i = 0; i < perp1m.length; i++) {
    const b = perp1m[i];
    const b15 = Math.floor(b[0] / BAR15_MS) * BAR15_MS;
    if (b15 !== curTs) {
      if (curTs >= 0) deltaByTs.set(curTs, { delta: curDelta, buy: curBuy, vol: curVol });
      curTs = b15; curDelta = 0; curBuy = 0; curVol = 0;
    }
    const vol = b[5] || 0;
    const buy = b[6] || 0;
    curDelta += 2 * buy - vol;
    curBuy += buy;
    curVol += vol;
  }
  if (curTs >= 0) deltaByTs.set(curTs, { delta: curDelta, buy: curBuy, vol: curVol });
  return deltaByTs;
}

function evalStage1(k15, i, cvdArr, oi1h, ts, vwapObj) {
  const b = k15[i];
  const o = b[1], h = b[2], l = b[3], c = b[4], v = b[5];
  const range = Math.max(h - l, 1e-12);
  const bodyRatio = Math.abs(c - o) / range;
  const upperWickRatio = (h - Math.max(o, c)) / range;

  // Rolling 20-bar avg volume (strictly previous 20 bars)
  let volSum = 0;
  for (let j = i - 20; j < i; j++) volSum += k15[j][5];
  const avgVol20 = volSum / 20;
  const d1 = avgVol20 > 0 && v >= 3.0 * avgVol20 && (bodyRatio <= 0.35 || upperWickRatio >= 0.45);

  // D2: Bearish perp CVD divergence (price near/above 12-bar high, real perp CVD below 16-bar peak)
  let maxH12 = -Infinity;
  for (let j = i - 12; j < i; j++) if (k15[j][2] > maxH12) maxH12 = k15[j][2];
  let maxCvd16 = -Infinity;
  for (let j = i - 16; j < i; j++) if (cvdArr[j] !== null && cvdArr[j] > maxCvd16) maxCvd16 = cvdArr[j];
  const hasCvd = cvdArr[i] !== null && maxCvd16 > -Infinity;
  const d2 = hasCvd && h >= maxH12 * 0.998 && cvdArr[i] < maxCvd16;

  // D3: OI growth flattens or turns negative while price near local high
  const p1h = Math.floor(ts / HOUR_MS) * HOUR_MS - HOUR_MS;
  const oiNow = oi1h?.[p1h] || 0;
  const oiPrev1 = oi1h?.[p1h - HOUR_MS] || 0;
  const oiPrev4 = oi1h?.[p1h - 4 * HOUR_MS] || 0;
  const nearHigh = c >= Math.max(maxH12, h) * 0.96;
  const oiFlatOrNeg = oiNow > 0 && ((oiPrev1 > 0 && oiNow <= oiPrev1 * 1.005) || (oiPrev4 > 0 && oiNow <= oiPrev4));
  const d3 = nearHigh && oiFlatOrNeg;

  // D4: 2nd derivative of price (change in 5-bar ROC) turns negative while Z >= 2.5
  const roc5Now = (c - k15[i - 5][4]) / k15[i - 5][4];
  const roc5Prev = (k15[i - 1][4] - k15[i - 6][4]) / k15[i - 6][4];
  const d4 = vwapObj.zScore >= 2.5 && roc5Now < roc5Prev;

  const count = (d1 ? 1 : 0) + (d2 ? 1 : 0) + (d3 ? 1 : 0) + (d4 ? 1 : 0);
  return { d1, d2, d3, d4, count, hasCvd, climaxHigh: h, climaxLow: l, climaxMid: (h + l) / 2, bodyMid: (o + c) / 2 };
}

function createMachine(spec) {
  return { spec, state: 0, arm: null, nextOk: 0, stats: { armed: 0, invalidated: 0, decayed: 0, confirmed: 0 } };
}

// Machine specs
const MACHINE_SPECS = [
  { id: 'GEM_EITHER_3OF4',      minCond: 3, zMin: 2.5, maxBars: 10, confirm: 'either',      useRoll24: false, invMode: 'high_cvd',   stage1Only: false },
  { id: 'GEM_EITHER_ROLL24',    minCond: 3, zMin: 2.5, maxBars: 10, confirm: 'either',      useRoll24: true,  invMode: 'high_cvd',   stage1Only: false },
  { id: 'GEM_EITHER_RED',       minCond: 3, zMin: 2.5, maxBars: 10, confirm: 'either_red',  useRoll24: false, invMode: 'high_cvd',   stage1Only: false },
  { id: 'GEM_STRICT_LOW',       minCond: 3, zMin: 2.5, maxBars: 10, confirm: 'low',         useRoll24: false, invMode: 'high_cvd',   stage1Only: false },
  { id: 'GEM_STRICT_VWAP',      minCond: 3, zMin: 2.5, maxBars: 10, confirm: 'vwap',        useRoll24: false, invMode: 'high_cvd',   stage1Only: false },
  { id: 'GEM_MID_FAIL',         minCond: 3, zMin: 2.5, maxBars: 10, confirm: 'mid_or_vwap', useRoll24: false, invMode: 'high_cvd',   stage1Only: false },
  { id: 'GEM_INV_PRICE_ONLY',   minCond: 3, zMin: 2.5, maxBars: 10, confirm: 'either',      useRoll24: false, invMode: 'high_only',  stage1Only: false },
  { id: 'GEM_2OF4',             minCond: 2, zMin: 2.5, maxBars: 10, confirm: 'either',      useRoll24: false, invMode: 'high_cvd',   stage1Only: false },
  { id: 'GEM_4OF4',             minCond: 4, zMin: 2.5, maxBars: 10, confirm: 'either',      useRoll24: false, invMode: 'high_cvd',   stage1Only: false },
  { id: 'GEM_Z20_3OF4',         minCond: 3, zMin: 2.0, maxBars: 10, confirm: 'either',      useRoll24: false, invMode: 'high_cvd',   stage1Only: false },
  { id: 'GEM_TIMER15',          minCond: 3, zMin: 2.5, maxBars: 15, confirm: 'either',      useRoll24: false, invMode: 'high_cvd',   stage1Only: false },
  { id: 'STAGE1_ARM_ONLY',      minCond: 3, zMin: 2.5, maxBars: 10, confirm: 'none',        useRoll24: false, invMode: 'high_cvd',   stage1Only: true  },
  // Funding-gated variants (check if gating neg funding fixes the bleed)
  { id: 'GEM_EITHER_FUND_POS',  minCond: 3, zMin: 2.5, maxBars: 10, confirm: 'either',      useRoll24: false, invMode: 'high_cvd',   stage1Only: false, fundFilter: 'nonneg' },
  { id: 'GEM_EITHER_FUND_NEG',  minCond: 3, zMin: 2.5, maxBars: 10, confirm: 'either',      useRoll24: false, invMode: 'high_cvd',   stage1Only: false, fundFilter: 'neg' },
  // Relaxed Z>=2.0 + funding <= -0.05% + exact 2-stage confirmation
  { id: 'GEM_Z20_NEG05_2OF4',   minCond: 2, zMin: 2.0, maxBars: 10, confirm: 'either',      useRoll24: false, invMode: 'high_cvd',   stage1Only: false, fundFilter: 'le_neg05' },
  { id: 'GEM_Z20_NEG15_2OF4',   minCond: 2, zMin: 2.0, maxBars: 10, confirm: 'either',      useRoll24: false, invMode: 'high_cvd',   stage1Only: false, fundFilter: 'le_neg15' },
];

async function scanVault(label, vaultDir, rosterFile, metricsDir, months) {
  const roster = JSON.parse(await fs.readFile(path.join(vaultDir, rosterFile), 'utf8'));
  const results = new Map();
  const funnel = new Map();
  for (const sp of MACHINE_SPECS) {
    results.set(sp.id, []);
    funnel.set(sp.id, { armed: 0, invalidated: 0, decayed: 0, confirmed: 0 });
  }

  const allSyms = new Set();
  for (const m of months) for (const s of roster.monthSymbols[m] || []) allSyms.add(s);

  const staticCtx = new Map();
  for (const sym of allSyms) {
    if (sym === 'BTCUSDT') continue;
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(vaultDir, 'klines15m', `${sym}.json`), 'utf8'));
      const fund = JSON.parse(await fs.readFile(path.join(vaultDir, 'funding', `${sym}.json`), 'utf8'));
      const metrics = JSON.parse(await fs.readFile(path.join(vaultDir, metricsDir, `${sym}.json`), 'utf8'));
      const fMap = new Map();
      for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
      staticCtx.set(sym, { k15, fund, fMap, metrics });
    } catch { continue; }
  }

  let loadedChunks = 0;
  for (const mk of months) {
    const [yr, mo] = mk.split('-').map(Number);
    const mStart = Date.UTC(yr, mo - 1, 1);
    const mEnd = Date.UTC(yr, mo, 1) - 60_000;

    for (const sym of roster.monthSymbols[mk] || []) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15, fund, fMap, metrics } = sc;

      // Fast pre-check: does this symbol EVER hit Z >= 2.0 while in roster during this month?
      let hitAny = false;
      let startIdx = -1, endIdx = -1;
      for (let i = 96; i < k15.length - 97; i++) {
        const ts = k15[i][0];
        if (ts < mStart) continue;
        if (ts > mEnd) break;
        if (startIdx < 0) startIdx = i;
        endIdx = i;
        const top18 = roster.rosterByTime[ts];
        if (!top18 || !top18.includes(sym)) continue;
        const av = anchoredVwapAt(k15, i, 48);
        if (av.zScore >= 2.0) { hitAny = true; }
      }
      if (!hitAny || startIdx < 0) continue;

      // Load 1m chunk for this month (and peek next month? we only need up to 24h after month-end; skip signals near EOF)
      let perp1m;
      try {
        const gz = await fs.readFile(path.join(vaultDir, 'chunks_1m', mk, `${sym}.json.gz`));
        perp1m = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
        loadedChunks++;
      } catch { continue; }

      // Build exact 15m delta map & cumulative perp CVD aligned with k15
      const deltaMap = build15mDeltaMap(perp1m);
      const p1Idx = new Map();
      for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

      // Compute CVD array over [max(0, startIdx-30) .. min(k15.length-1, endIdx+20)]
      const cvdArr = new Array(k15.length).fill(null);
      const deltaArr = new Array(k15.length).fill(null);
      let runningCvd = 0;
      const cvdStart = Math.max(0, startIdx - 30);
      const cvdEnd = Math.min(k15.length - 1, endIdx + 20);
      for (let i = cvdStart; i <= cvdEnd; i++) {
        const dm = deltaMap.get(k15[i][0]);
        if (dm) {
          runningCvd += dm.delta;
          cvdArr[i] = runningCvd;
          deltaArr[i] = dm.delta;
        }
      }

      const machines = MACHINE_SPECS.map(createMachine);

      for (let i = startIdx; i <= Math.min(endIdx, k15.length - 97); i++) {
        const b = k15[i], ts = b[0];
        const inRoster = Boolean(roster.rosterByTime[ts]?.includes(sym));
        const av = anchoredVwapAt(k15, i, 48);
        const rv24 = rollingVwapAt(k15, i, 24);
        const fr = getLatestFunding(fund, ts);
        const frPct = fr * 100;
        const barDelta = deltaArr[i];
        const isRed = b[4] < b[1];

        let s1Cache = null;

        for (const m of machines) {
          const sp = m.spec;
          const fn = funnel.get(sp.id);

          if (m.state === 1) {
            const arm = m.arm;
            const barsElapsed = i - arm.bar;

            // Check invalidation first (squeeze / continuation)
            const invPrice = b[4] > arm.climaxHigh * 1.01;
            const invCvd = cvdArr[i] !== null && arm.cvdAtArm !== null && cvdArr[i] > arm.cvdAtArm;
            const invalidated = sp.invMode === 'high_only' ? invPrice : (invPrice && invCvd);
            if (invalidated) {
              m.state = 0; m.arm = null; m.stats.invalidated++; fn.invalidated++;
              continue;
            }

            // Check Stage 2 confirmation
            const vwapRef = sp.useRoll24 ? rv24 : av.vwap;
            const negDelta = barDelta !== null && barDelta < 0;
            let broke = false;
            if (sp.confirm === 'either') broke = (b[4] < arm.climaxLow || b[4] < vwapRef) && negDelta;
            else if (sp.confirm === 'either_red') broke = (b[4] < arm.climaxLow || b[4] < vwapRef) && negDelta && isRed;
            else if (sp.confirm === 'low') broke = b[4] < arm.climaxLow && negDelta;
            else if (sp.confirm === 'vwap') broke = b[4] < vwapRef && negDelta;
            else if (sp.confirm === 'mid_or_vwap') broke = (b[4] < arm.climaxMid || b[4] < vwapRef) && negDelta;

            if (broke) {
              // Check funding filter at confirmation time
              let fundOk = true;
              if (sp.fundFilter === 'nonneg') fundOk = frPct >= 0;
              else if (sp.fundFilter === 'neg') fundOk = frPct < 0;
              else if (sp.fundFilter === 'le_neg05') fundOk = frPct <= -0.05;
              else if (sp.fundFilter === 'le_neg15') fundOk = frPct <= -0.15;

              m.state = 0; m.arm = null;
              if (fundOk && ts >= m.nextOk) {
                const closeTs = ts + BAR15_MS;
                const idx1 = p1Idx.get(closeTs);
                if (idx1 !== undefined && idx1 + 60 < perp1m.length) {
                  m.nextOk = ts + COOLDOWN_MS;
                  m.stats.confirmed++; fn.confirmed++;
                  const entryRef = perp1m[idx1][1];
                  const gemSl = arm.climaxHigh * 1.005;
                  const gemStopDistPct = ((gemSl - entryRef) / entryRef) * 100;
                  const sGem = simShort1m(perp1m, idx1, fMap, gemSl, 5, 10, FR_REAL, arm.climaxHigh);
                  const sGemS = simShort1m(perp1m, idx1, fMap, gemSl, 5, 10, FR_STRESS, arm.climaxHigh);
                  const s5 = simShort1m(perp1m, idx1, fMap, entryRef * 1.05, 5, 12, FR_REAL, arm.climaxHigh);
                  const s8 = simShort1m(perp1m, idx1, fMap, entryRef * 1.08, 8, 18, FR_REAL, arm.climaxHigh);
                  const s8S = simShort1m(perp1m, idx1, fMap, entryRef * 1.08, 8, 18, FR_STRESS, arm.climaxHigh);
                  if (sGem && sGemS && s5 && s8 && s8S) {
                    results.get(sp.id).push({
                      vault: label, sym, month: mk, ts: closeTs,
                      barsToConfirm: barsElapsed,
                      fundPct: frPct, armFundPct: arm.armFundPct,
                      zArm: arm.zArm, zConf: av.zScore,
                      ret15Conf: ((b[4] - b[1]) / b[1]) * 100,
                      chg24: ((b[4] - k15[i - 95][4]) / k15[i - 95][4]) * 100,
                      d1: arm.d1, d2: arm.d2, d3: arm.d3, d4: arm.d4, condCount: arm.count,
                      gemStopDistPct,
                      sGem, sGemS, s5, s8, s8S
                    });
                  }
                }
              }
              continue;
            }

            // Time decay
            if (barsElapsed >= sp.maxBars) {
              m.state = 0; m.arm = null; m.stats.decayed++; fn.decayed++;
            }
            continue;
          }

          // STATE 0: IDLE — check arming conditions
          if (!inRoster || ts < m.nextOk || av.zScore < sp.zMin) continue;
          if (!s1Cache) s1Cache = evalStage1(k15, i, cvdArr, metrics.oi1h, ts, av);
          // For Z>=2.0 test variants, d4 checks velocity decel regardless of 2.5
          const d4eff = sp.zMin < 2.5
            ? ((b[4] - k15[i - 5][4]) / k15[i - 5][4]) < ((k15[i - 1][4] - k15[i - 6][4]) / k15[i - 6][4])
            : s1Cache.d4;
          const cnt = (s1Cache.d1 ? 1 : 0) + (s1Cache.d2 ? 1 : 0) + (s1Cache.d3 ? 1 : 0) + (d4eff ? 1 : 0);

          if (cnt >= sp.minCond) {
            if (sp.stage1Only) {
              const closeTs = ts + BAR15_MS;
              const idx1 = p1Idx.get(closeTs);
              if (idx1 !== undefined && idx1 + 60 < perp1m.length) {
                m.nextOk = ts + COOLDOWN_MS;
                fn.armed++; fn.confirmed++;
                const entryRef = perp1m[idx1][1];
                const gemSl = s1Cache.climaxHigh * 1.005;
                const gemStopDistPct = ((gemSl - entryRef) / entryRef) * 100;
                const sGem = simShort1m(perp1m, idx1, fMap, gemSl, 5, 10, FR_REAL, s1Cache.climaxHigh);
                const sGemS = simShort1m(perp1m, idx1, fMap, gemSl, 5, 10, FR_STRESS, s1Cache.climaxHigh);
                const s5 = simShort1m(perp1m, idx1, fMap, entryRef * 1.05, 5, 12, FR_REAL, s1Cache.climaxHigh);
                const s8 = simShort1m(perp1m, idx1, fMap, entryRef * 1.08, 8, 18, FR_REAL, s1Cache.climaxHigh);
                const s8S = simShort1m(perp1m, idx1, fMap, entryRef * 1.08, 8, 18, FR_STRESS, s1Cache.climaxHigh);
                if (sGem && sGemS && s5 && s8 && s8S) {
                  results.get(sp.id).push({
                    vault: label, sym, month: mk, ts: closeTs,
                    barsToConfirm: 0,
                    fundPct: frPct, armFundPct: frPct,
                    zArm: av.zScore, zConf: av.zScore,
                    ret15Conf: ((b[4] - b[1]) / b[1]) * 100,
                    chg24: ((b[4] - k15[i - 95][4]) / k15[i - 95][4]) * 100,
                    d1: s1Cache.d1, d2: s1Cache.d2, d3: s1Cache.d3, d4: d4eff, condCount: cnt,
                    gemStopDistPct,
                    sGem, sGemS, s5, s8, s8S
                  });
                }
              }
            } else {
              m.state = 1;
              m.arm = {
                bar: i, climaxHigh: s1Cache.climaxHigh, climaxLow: s1Cache.climaxLow,
                climaxMid: s1Cache.climaxMid, cvdAtArm: cvdArr[i],
                zArm: av.zScore, armFundPct: frPct,
                d1: s1Cache.d1, d2: s1Cache.d2, d3: s1Cache.d3, d4: d4eff, count: cnt
              };
              m.stats.armed++; fn.armed++;
            }
          }
        }
      }
    }
  }
  console.log(`  [${label}] loaded ${loadedChunks} monthly 1m gzip chunks`);
  return { results, funnel };
}

function summarize(arr, key = 's8', stressKey = 's8S') {
  if (!arr.length) return { n: 0 };
  const t = arr.map((e) => e[key]);
  const n = t.length;
  const wr = (t.filter((x) => x.net > 0).length / n) * 100;
  const gw = t.filter((x) => x.net > 0).reduce((s, x) => s + x.net, 0);
  const gl = Math.abs(t.filter((x) => x.net <= 0).reduce((s, x) => s + x.net, 0));
  const pf = gl > 0 ? gw / gl : 99;
  const av = avg(t.map((x) => x.net));
  const avFund = avg(t.map((x) => x.fundPct));
  const tpGem = (t.filter((x) => x.tpGemini).length / n) * 100;
  const tpSym = (t.filter((x) => x.tpSym).length / n) * 100;
  const low1h = (t.filter((x) => x.r1h < 0).length / n) * 100;
  const low12h = (t.filter((x) => x.r12h < 0).length / n) * 100;
  const maeMed = pctile(t.map((x) => x.mae), 50);
  const maeP75 = pctile(t.map((x) => x.mae), 75);
  const mfeMed = pctile(t.map((x) => x.mfe), 50);
  let spf = 0;
  if (stressKey) {
    const st = arr.map((e) => e[stressKey]);
    const sgw = st.filter((x) => x.net > 0).reduce((s, x) => s + x.net, 0);
    const sgl = Math.abs(st.filter((x) => x.net <= 0).reduce((s, x) => s + x.net, 0));
    spf = sgl > 0 ? sgw / sgl : 99;
  }
  return { n, wr, pf, spf, av, avFund, tpGem, tpSym, low1h, low12h, maeMed, maeP75, mfeMed };
}

function printRow(label, arr, key = 's8', stressKey = 's8S') {
  const s = summarize(arr, key, stressKey);
  if (!s.n) return console.log(`  ${label.padEnd(28)} | n=   0`);
  console.log(
    `  ${label.padEnd(28)} | n=${String(s.n).padStart(4)} | TPg:${s.tpGem.toFixed(1)}% TPs:${s.tpSym.toFixed(1)}% | <0@1h:${s.low1h.toFixed(1)}% <0@12h:${s.low12h.toFixed(1)}% | MAE:${s.maeMed.toFixed(1)}/${s.maeP75.toFixed(1)}% MFE:${s.mfeMed.toFixed(1)}% | WR:${s.wr.toFixed(1)}% PF:${s.pf.toFixed(2)} (${s.av >= 0 ? '+' : ''}${s.av.toFixed(2)}%) S-PF:${s.spf.toFixed(2)}`
  );
}

async function main() {
  const t0 = Date.now();
  console.log('Running 365-day 1m backtest of Gemini Two-Stage Exhaustion State Machine...');
  const h2 = await scanVault('H2_2025', '/tmp/token_scanner_2025_h2', 'roster_h2_2025.json', 'metrics_h2_2025', ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12']);
  const h1 = await scanVault('H1_2026', '/tmp/token_scanner_2026_h1', 'roster_h1.json', 'metrics_h1', ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06']);
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);

  console.log(`\n=== 365-DAY 1-MINUTE GEMINI 2-STAGE EXHAUSTION BACKTEST (${elapsed}s) ===`);
  console.log('Legend: TPg = -5% before +4% above climax_high | TPs = -5% before +4% from entry | MAE = med/p75 adverse % | MFE = med favorable % | PF = REAL | S-PF = STRESS');
  console.log('Baseline LIVE NEAR_EXHAUSTION (prior 365d 1m audit, SL+8/TP-8/-18): n=2952 | <0@1h:50.1%? | WR:~43% | PF:0.90 | S-PF:0.84\n');

  console.log('--- 1. STATE TRANSITION FUNNEL (H2 2025 + H1 2026 combined) ---');
  for (const sp of MACHINE_SPECS) {
    const f2 = h2.funnel.get(sp.id), f1 = h1.funnel.get(sp.id);
    const armed = f2.armed + f1.armed;
    const inv = f2.invalidated + f1.invalidated;
    const dec = f2.decayed + f1.decayed;
    const conf = f2.confirmed + f1.confirmed;
    const rate = armed > 0 ? ((conf / armed) * 100).toFixed(1) : '0.0';
    console.log(`  ${sp.id.padEnd(24)} | armed=${String(armed).padStart(4)} | confirmed=${String(conf).padStart(4)} (${rate}%) | invalidated=${String(inv).padStart(4)} | decayed=${String(dec).padStart(4)}`);
  }

  console.log('\n--- 2. ALL VARIANTS — FIXED SL+8% / TP1-8%->BE / TP2-18% (apples-to-apples w/ NEAR_EXHAUSTION) ---');
  for (const sp of MACHINE_SPECS) {
    const all = [...h2.results.get(sp.id), ...h1.results.get(sp.id)];
    printRow(sp.id, all, 's8', 's8S');
  }

  console.log('\n--- 3. ALL VARIANTS — GEMINI BUILT-IN STOP (SL=climax_high*1.005 / TP1-5%->BE / TP2-10%) ---');
  for (const sp of MACHINE_SPECS) {
    const all = [...h2.results.get(sp.id), ...h1.results.get(sp.id)];
    const avgSl = all.length ? avg(all.map((e) => e.gemStopDistPct)).toFixed(1) : '0.0';
    printRow(`${sp.id} [sl=${avgSl}%]`, all, 'sGem', 'sGemS');
  }

  console.log('\n--- 4. FIXED SL+5% / TP1-5%->BE / TP2-12% (KEY VARIANTS) ---');
  for (const id of ['GEM_EITHER_3OF4', 'GEM_STRICT_LOW', 'GEM_STRICT_VWAP', 'GEM_EITHER_RED', 'GEM_4OF4', 'STAGE1_ARM_ONLY', 'GEM_EITHER_FUND_POS', 'GEM_EITHER_FUND_NEG', 'GEM_Z20_NEG05_2OF4', 'GEM_Z20_NEG15_2OF4']) {
    const all = [...h2.results.get(id), ...h1.results.get(id)];
    printRow(id, all, 's5', null);
  }

  console.log('\n--- 5. STRICT H1 2026 vs BLIND H2 2025 SPLIT (SL+8 / Gemini Stop) ---');
  for (const id of ['GEM_EITHER_3OF4', 'GEM_EITHER_ROLL24', 'GEM_STRICT_LOW', 'GEM_STRICT_VWAP', 'GEM_EITHER_RED', 'GEM_2OF4', 'GEM_4OF4', 'STAGE1_ARM_ONLY', 'GEM_EITHER_FUND_POS', 'GEM_EITHER_FUND_NEG', 'GEM_Z20_NEG05_2OF4', 'GEM_Z20_NEG15_2OF4']) {
    console.log(`  [${id}]`);
    printRow('  H2 2025 (SL+8)', h2.results.get(id), 's8', 's8S');
    printRow('  H1 2026 (SL+8)', h1.results.get(id), 's8', 's8S');
    printRow('  H2 2025 (GemSL)', h2.results.get(id), 'sGem', 'sGemS');
    printRow('  H1 2026 (GemSL)', h1.results.get(id), 'sGem', 'sGemS');
  }

  // Diagnostic: Funding regime + Stage 1 condition attribution on GEM_EITHER_3OF4 & GEM_Z20_3OF4
  const diag = [...h2.results.get('GEM_EITHER_3OF4'), ...h1.results.get('GEM_EITHER_3OF4')];
  console.log('\n--- 6. FUNDING-REGIME SPLIT ON GEM_EITHER_3OF4 (SL+8) ---');
  printRow('funding >= 0%',            diag.filter((e) => e.fundPct >= 0), 's8', 's8S');
  printRow('-0.05% < fund < 0%',       diag.filter((e) => e.fundPct < 0 && e.fundPct > -0.05), 's8', 's8S');
  printRow('-0.35% < fund <= -0.05%',  diag.filter((e) => e.fundPct <= -0.05 && e.fundPct > -0.35), 's8', 's8S');
  printRow('funding <= -0.35%',        diag.filter((e) => e.fundPct <= -0.35), 's8', 's8S');

  const diag2 = [...h2.results.get('GEM_Z20_3OF4'), ...h1.results.get('GEM_Z20_3OF4')];
  console.log('\n--- 6b. FUNDING-REGIME SPLIT ON GEM_Z20_3OF4 (SL+8, larger sample) ---');
  printRow('funding >= 0%',            diag2.filter((e) => e.fundPct >= 0), 's8', 's8S');
  printRow('-0.05% < fund < 0%',       diag2.filter((e) => e.fundPct < 0 && e.fundPct > -0.05), 's8', 's8S');
  printRow('-0.35% < fund <= -0.05%',  diag2.filter((e) => e.fundPct <= -0.05 && e.fundPct > -0.35), 's8', 's8S');
  printRow('funding <= -0.35%',        diag2.filter((e) => e.fundPct <= -0.35), 's8', 's8S');

  console.log('\n--- 7. STAGE 1 CONDITION ATTRIBUTION ON GEM_Z20_3OF4 (SL+8, winners vs losers) ---');
  for (const [k, name] of [['d1','D1 Effort/Result (vol+wick)'], ['d2','D2 Perp CVD divergence'], ['d3','D3 OI flatten/neg'], ['d4','D4 Velocity decel (2nd drv)']]) {
    const withC = diag2.filter((e) => e[k]);
    const withoutC = diag2.filter((e) => !e[k]);
    printRow(`WITH ${name}`, withC, 's8', 's8S');
    printRow(`NO   ${name}`, withoutC, 's8', 's8S');
  }

  console.log('\n--- 8. CHECK GEM_Z20_3OF4 CONFIRMATION SPEED & FUNDING DRAG ---');
  const fast = diag2.filter((e) => e.barsToConfirm <= 3);
  const slow = diag2.filter((e) => e.barsToConfirm >= 4);
  printRow('Confirmed in 1–3 bars (<=45m)', fast, 's8', 's8S');
  printRow('Confirmed in 4–10 bars (1–2.5h)', slow, 's8', 's8S');
  console.log(`  Avg funding paid (all SL+8): ${avg(diag2.map((e) => e.s8.fundPct)).toFixed(3)}% | Avg GemSL dist: ${avg(diag2.map((e) => e.gemStopDistPct)).toFixed(2)}% | Med bars to confirm: ${pctile(diag2.map((e) => e.barsToConfirm), 50)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
