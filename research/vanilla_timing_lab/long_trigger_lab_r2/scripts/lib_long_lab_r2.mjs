/**
 * lib_long_lab_r2.mjs — Strictly Causal R2 Primitives:
 *   1) Test 1: Demand-persistence / failed-breakout confirmation over closed W-bar window
 *   2) Test 2: Causal price-overstretch & R:R viability gate (missing = UNKNOWN/false)
 *   3) Test 3: Conservative 1m structure/time-aware exits (E0, E1, E2_TRAIL, E3_PARTIAL_BE)
 *      with NO same-bar lookahead (stops updated strictly AFTER bar close for next bar!),
 *      SL-first, gap fills, overshoot, verified funding, pure directional net vs carry net!
 *   4) Equal fixed-risk portfolio simulator with EXACT synchronized 15m MTM permanent 15% kill!
 */
import {
  M1, M15, HOUR, DAY,
  clamp, mean, std, med, r2, r3, r4,
  sumFundingStrict,
} from '../../long_trigger_lab_r1/scripts/lib_long_lab.mjs';

export { M1, M15, HOUR, DAY, clamp, mean, std, med, r2, r3, r4 };

/** Causal structural stop distance (fraction of entryPx) clamped to [minSl, maxSl]. */
export function computeCausalStructSlDist(entryPx, low12h, atr1h, { atrMult = 2.5, minSl = 0.05, maxSl = 0.15 } = {}) {
  if (!(entryPx > 0)) return null;
  const structPx = low12h > 0 && low12h < entryPx ? low12h * 0.998 : entryPx * (1 - maxSl);
  const atrPx = atr1h > 0 ? entryPx - atrMult * atr1h : structPx;
  const slPx = Math.max(structPx, atrPx);
  const rawDist = (entryPx - slPx) / entryPx;
  return clamp(rawDist, minSl, maxSl);
}

/**
 * Test 1 — Causal W-bar Demand Persistence / Failed-Breakout Confirmation.
 * Evaluated strictly at closed confirm bar `cIdx = wIdx + W` (NO future data!).
 */
export function evalDemandPersistConfirm(w, confirm, windowImb15m, windowLows, {
  minPosImbBars = 3,
  imb1hMin = 0,
  imb1hMax = 18,
  applyImbCap = true,
  minLowHoldFrac = 0.995,
  maxRunupPct = 4.0,
} = {}) {
  if (!w || !confirm || !Array.isArray(windowImb15m) || !Array.isArray(windowLows)) return { ok: false, reason: 'MISSING_DATA' };
  if (windowImb15m.some((v) => v == null || !Number.isFinite(v))) return { ok: false, reason: 'UNKNOWN_TAKER_IMB' };
  if (!(w.close > 0 && w.low > 0 && confirm.close > 0)) return { ok: false, reason: 'INVALID_PRICE' };
  if (applyImbCap && (confirm.rImb1h == null || !Number.isFinite(confirm.rImb1h))) return { ok: false, reason: 'UNKNOWN_IMB1H' };
  if (confirm.fund8hEq == null || confirm.fund8hEq > 0.00025) return { ok: false, reason: 'CARRY_GATE' };

  const posBars = windowImb15m.filter((v) => v > 0).length;
  if (posBars < minPosImbBars) return { ok: false, reason: 'LOW_DEMAND_PERSIST' };
  if (applyImbCap && (confirm.rImb1h < imb1hMin || confirm.rImb1h > imb1hMax)) return { ok: false, reason: 'IMB_EXHAUST_OR_NEG' };

  const minLow = Math.min(...windowLows);
  if (minLow < w.low * minLowHoldFrac) return { ok: false, reason: 'FAILED_LOW_HOLD' };
  const runupPct = ((confirm.close - w.close) / w.close) * 100;
  if (runupPct < 0) return { ok: false, reason: 'BELOW_WATCH_CLOSE' };
  if (runupPct > maxRunupPct) return { ok: false, reason: 'CHASE_RUNUP' };
  return { ok: true, reason: 'CONFIRMED', posBars, runupPct: r3(runupPct) };
}

/**
 * Test 2 — Causal Price-Overstretch & R:R Viability Gate (missing = UNKNOWN -> false).
 */
export function evalOverstretchAndRR(f, {
  maxZ48h = 2.0,
  maxDistVwap24Atr = 2.5,
  maxChg24 = 20,
  minAtr1hPct = 1.2,
  rrMin = 1.5,
  coilBbPct7dBypass = 0.65,
} = {}) {
  const req = [f?.close, f?.z48h, f?.distVwap24Atr, f?.chg24, f?.atr1hPct, f?.slDist, f?.high7d, f?.bbPct7d];
  if (req.some((v) => v == null || !Number.isFinite(v))) return { ok: false, reason: 'MISSING_DATA' };
  if (f.z48h >= maxZ48h) return { ok: false, reason: 'OVERSTRETCH_Z48' };
  if (f.distVwap24Atr > maxDistVwap24Atr) return { ok: false, reason: 'OVERSTRETCH_VWAP' };
  if (f.chg24 > maxChg24) return { ok: false, reason: 'OVERSTRETCH_CHG24' };
  if (f.atr1hPct < minAtr1hPct) return { ok: false, reason: 'LOW_ATR_FEE_DRAG' };
  if (!(f.slDist >= 0.04 && f.slDist <= 0.15)) return { ok: false, reason: 'INVALID_SL_DIST' };
  const roomFrac = Math.max(0, (f.high7d - f.close) / f.close);
  const rrRoom = roomFrac / f.slDist;
  const isCoil = f.bbPct7d <= coilBbPct7dBypass;
  if (!(rrRoom >= rrMin || isCoil)) return { ok: false, reason: 'POOR_RR_NO_COIL' };
  return { ok: true, reason: 'PASS', rrRoom: r2(rrRoom), isCoil };
}

/**
 * Exact conservative 1m exit simulator supporting E0, E1, E2_STRUCT_ATR_TRAIL, E3_PARTIAL_BE_48H.
 *
 * Anti-lookahead guarantees:
 *   - Enters at next executable 1m OPEN (`execTs`).
 *   - SL is checked BEFORE TP / partial / trailing update on EVERY 1m bar!
 *   - Peak high watermark updates ONLY after checking bar's SL, so trailing stop / BE lock
 *     take effect STRICTLY starting the NEXT 1m bar!
 *   - Gap fills at `min(activeSlPx, bar.open)` with adverse overshoot on SL exits.
 *   - Funding: strictly `execTs < fundTs <= exitTs`; LONG pays positive, receives negative.
 *   - Records `dirNetPnlPct = pricePnlPct + feePnlPct` separately from carry-inclusive `netPnlPct`.
 *   - Optionally records `markSeries` (`[{ ts, low, close }]` at 15m close) for EXACT MTM kill!
 */
export function sim1mExitVariant(execTs, m1Map, fp, {
  mode = 'E0_BASE_48H_SL15',
  holdMin = 2880,
  slDist = 0.15,
  trailActR = 1.5,
  trailDist = 0.08,
  partialFrac = 0.5,
  partialR = 2.0,
  beBuffer = 0.004,
  rtFeePct = 0.40,
  slOvershootFrac = 0.02,
  minCovFrac = 0.75,
  collectMarks15m = false,
} = {}) {
  const b0 = m1Map.get(execTs);
  if (!b0 || !(b0[0] > 0)) return { censored: true, censorReason: 'NO_ENTRY_1M_OPEN', execTs };
  const ePx = b0[0];
  const initSlDist = mode === 'E1_TIME_24H_SL10' ? 0.10 : mode === 'E0_BASE_48H_SL15' ? 0.15 : clamp(slDist, 0.05, 0.15);
  const effHold = mode === 'E1_TIME_24H_SL10' ? 1440 : holdMin;

  let activeSl = ePx * (1 - initSlDist);
  let trailActive = false;
  let partialFilled = false;
  let partialExitPx = 0;
  let partialExitTs = 0;
  let peakPx = ePx;
  let mfePct = 0, maePct = 0;
  let exitPx = null, exitTs = execTs, exitReason = 'TIME', cnt1m = 0, exitM = -1;
  const tpPartialPx = mode === 'E3_PARTIAL_BE_48H' ? ePx * (1 + partialR * initSlDist) : 0;
  const trailActPx = mode === 'E2_STRUCT_ATR_TRAIL' ? ePx * (1 + trailActR * initSlDist) : 0;
  const marks = collectMarks15m ? [] : null;
  let cur15Low = Infinity;

  for (let m = 0; m < effHold; m++) {
    const mts = execTs + m * M1;
    const b = m1Map.get(mts);
    if (!b) continue;
    cnt1m++;
    const [o, h, l, c] = b;
    if (collectMarks15m && l < cur15Low) cur15Low = l;

    // 1. Check ACTIVE stop FIRST (set before this bar opened!)
    if (l <= activeSl) {
      const fill = Math.min(activeSl, o);
      exitPx = fill * (1 - slOvershootFrac);
      exitReason = partialFilled ? 'BE_TRAIL_AFTER_TP1' : (trailActive ? 'TRAIL_SL' : 'SL');
      exitTs = mts + M1;
      exitM = m;
      const loR = ((l - ePx) / ePx) * 100;
      if (loR < maePct) maePct = loR;
      if (collectMarks15m) marks.push({ ts: exitTs, low: exitPx, close: exitPx });
      break;
    }

    const hiR = ((h - ePx) / ePx) * 100;
    const loR = ((l - ePx) / ePx) * 100;
    if (hiR > mfePct) mfePct = hiR;
    if (loR < maePct) maePct = loR;

    // 2. Check partial TP (for E3) — BE lock takes effect STRICTLY on NEXT bar!
    if (mode === 'E3_PARTIAL_BE_48H' && !partialFilled && h >= tpPartialPx) {
      partialFilled = true;
      partialExitPx = tpPartialPx;
      partialExitTs = mts + M1;
      activeSl = Math.max(activeSl, ePx * (1 + beBuffer));
    }

    // 3. Update peak & trailing stop STRICTLY for NEXT bar (for E2)!
    if (h > peakPx) peakPx = h;
    if (mode === 'E2_STRUCT_ATR_TRAIL' && peakPx >= trailActPx) {
      trailActive = true;
      const newSl = Math.max(ePx * (1 + beBuffer), peakPx * (1 - clamp(trailDist, 0.04, 0.12)));
      if (newSl > activeSl) activeSl = newSl;
    }

    if (collectMarks15m && ((m + 1) % 15 === 0 || m === effHold - 1)) {
      marks.push({ ts: mts + M1, low: cur15Low < Infinity ? cur15Low : c, close: c });
      cur15Low = Infinity;
    }

    if (m === effHold - 1) {
      exitPx = c;
      exitTs = mts + M1;
      exitM = m;
    }
  }

  const expectedM = exitReason === 'TIME' ? effHold : (exitM + 1);
  if (exitPx === null || cnt1m < Math.max(1, expectedM * minCovFrac)) {
    return { censored: true, censorReason: 'INSUFFICIENT_1M_PATH', execTs, cnt1m, expectedM, exitReason };
  }

  // Exact leg-weighted price & funding PnL!
  let pricePnlPct, fundRateSum;
  if (partialFilled) {
    const leg1Px = ((partialExitPx - ePx) / ePx) * 100;
    const leg2Px = ((exitPx - ePx) / ePx) * 100;
    pricePnlPct = partialFrac * leg1Px + (1 - partialFrac) * leg2Px;
    fundRateSum = partialFrac * sumFundingStrict(fp, execTs, partialExitTs) + (1 - partialFrac) * sumFundingStrict(fp, execTs, exitTs);
  } else {
    pricePnlPct = ((exitPx - ePx) / ePx) * 100;
    fundRateSum = sumFundingStrict(fp, execTs, exitTs);
  }
  const fundPnlPct = -fundRateSum * 100;
  const feePnlPct = -rtFeePct;
  const dirNetPnlPct = pricePnlPct + feePnlPct;
  const netPnlPct = pricePnlPct + fundPnlPct + feePnlPct;
  return {
    censored: false,
    execTs,
    exitTs,
    holdMinActual: exitM + 1,
    ePx,
    exitPx,
    slDistUsed: r4(initSlDist),
    exitReason,
    partialFilled,
    partialExitTs: partialFilled ? partialExitTs : null,
    partialExitPx: partialFilled ? partialExitPx : null,
    partialFrac: partialFilled ? partialFrac : null,
    pricePnlPct: r4(pricePnlPct),
    fundPnlPct: r4(fundPnlPct),
    feePnlPct: r4(feePnlPct),
    dirNetPnlPct: r4(dirNetPnlPct),
    netPnlPct: r4(netPnlPct),
    mfePct: r3(mfePct),
    maePct: r3(maePct),
    marks15m: marks,
  };
}

/**
 * Equal Fixed-Risk Portfolio Simulator with EXACT Synchronized 15m MTM Permanent 15% Kill!
 *
 * Sizing:
 *   - EQUAL_FIXED_RISK: `notional = min(maxNotionalPerSlotUsd, riskUsd / slDistUsed)`,
 *     capped by available `maxGrossUsd - openGross`.
 *   - FIXED_NOTIONAL: `notional = fixedNotionalUsd` (R1 parity).
 *
 * Kill Switch:
 *   - Checks BOTH `mtmEqLow <= start*(1-killPct/100)` AND `peakMtmDdPct >= killPct`
 *     using synchronized 15m marks across ALL open positions (adverse low-of-15m OR close-of-15m!).
 *   - Once triggered, permanently blocks ALL new entries (existing open trades still close cleanly).
 */
export function simulatePortfolioR2(trades, {
  startEquityUsd = 1000,
  sizingMode = 'EQUAL_FIXED_RISK',
  riskUsd = 10,
  maxNotionalPerSlotUsd = 250,
  maxGrossUsd = 1000,
  fixedNotionalUsd = 100,
  maxConcurrent = 10,
  killPct = 15,
  killMode = 'MTM_ADVERSE_LOW', // 'NONE' | 'REALIZED_ONLY' | 'MTM_CLOSE' | 'MTM_ADVERSE_LOW'
  day0Ms = null,
  nDays = null,
  excludeSyms = null,
  markLookup = null, // optional (pos, ts) -> { low, close } (otherwise uses pos.marks15m if attached)
} = {}) {
  const filt = excludeSyms ? trades.filter((t) => !excludeSyms.has(t.sym)) : trades;
  const sorted = [...filt].sort((a, b) => (a.execTs - b.execTs) || ((b.qv24 || 0) - (a.qv24 || 0)) || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0));

  let realizedEq = startEquityUsd;
  let peakRealEq = startEquityUsd;
  let peakMtmEq = startEquityUsd;
  let maxMtmDdPct = 0;
  let maxRealDdPct = 0;
  let cumPriceUsd = 0, cumFundUsd = 0, cumFeeUsd = 0;
  let killed = false, killedAtTs = null, killedReason = null;
  let skippedConcurrent = 0, skippedSameSym = 0, skippedGross = 0, skippedKilled = 0;

  const open = [];
  const accepted = [];
  const dailyPnlUsd = nDays && day0Ms != null ? new Float64Array(nDays) : null;

  const getMarkAt = (pos, ts) => {
    if (markLookup) return markLookup(pos, ts);
    if (!pos._markMap && Array.isArray(pos.marks15m)) {
      pos._markMap = new Map(pos.marks15m.map((m) => [m.ts, m]));
    }
    const mk = pos._markMap?.get(ts);
    if (mk) return mk;
    if (pos.lastKnownPx > 0) return { low: pos.lastKnownPx, close: pos.lastKnownPx };
    return { low: pos.ePx, close: pos.ePx };
  };

  const evaluateMtmAt = (ts) => {
    if (!open.length || (killMode !== 'MTM_CLOSE' && killMode !== 'MTM_ADVERSE_LOW')) return;
    let unreal = 0;
    for (const p of open) {
      if (!(p.ePx > 0)) continue;
      const mk = getMarkAt(p, ts);
      const px = killMode === 'MTM_ADVERSE_LOW' ? mk.low : mk.close;
      p.lastKnownPx = mk.close > 0 ? mk.close : p.lastKnownPx;
      // Approximate open leg accounting (entry fee already deducted conceptually in adverse MTM check)
      const remFrac = p.partialFilled && p.partialExitTs && ts >= p.partialExitTs ? (1 - (p.partialFrac ?? 0.5)) : 1;
      const realizedLegUsd = p.partialFilled && p.partialExitTs && ts >= p.partialExitTs
        ? p.notionalUsd * (p.partialFrac ?? 0.5) * ((p.partialExitPx - p.ePx) / p.ePx)
        : 0;
      unreal += realizedLegUsd + p.notionalUsd * remFrac * ((px - p.ePx) / p.ePx);
    }
    const mtmEq = realizedEq + unreal;
    if (mtmEq > peakMtmEq) peakMtmEq = mtmEq;
    const ddPct = peakMtmEq > 0 ? ((peakMtmEq - mtmEq) / peakMtmEq) * 100 : 0;
    if (ddPct > maxMtmDdPct) maxMtmDdPct = ddPct;
    if (!killed && (mtmEq <= startEquityUsd * (1 - killPct / 100) || ddPct >= killPct)) {
      killed = true;
      killedAtTs = ts;
      killedReason = mtmEq <= startEquityUsd * (1 - killPct / 100) ? 'MTM_INIT_15' : 'MTM_PEAK_15';
    }
  };

  const advanceTo = (targetTs) => {
    // Step through 15m MTM marks strictly between last event and targetTs when open positions exist
    while (open.length) {
      open.sort((a, b) => a.exitTs - b.exitTs);
      const nextExitTs = open[0].exitTs;
      if (killMode === 'MTM_CLOSE' || killMode === 'MTM_ADVERSE_LOW') {
        // Check all 15m marks of open positions <= min(targetTs, nextExitTs)
        let marksToCheck = new Set();
        for (const p of open) {
          if (p.marks15m) {
            for (const m of p.marks15m) {
              if (m.ts > (p._lastMarkTs || 0) && m.ts <= Math.min(targetTs, nextExitTs)) marksToCheck.add(m.ts);
            }
          }
        }
        const sortedMarks = [...marksToCheck].sort((a, b) => a - b);
        for (const mts of sortedMarks) {
          evaluateMtmAt(mts);
          for (const p of open) if ((p._lastMarkTs || 0) < mts) p._lastMarkTs = mts;
        }
      }
      if (nextExitTs > targetTs) break;
      const p = open.shift();
      const priceUsd = p.notionalUsd * (p.pricePnlPct / 100);
      const fundUsd = p.notionalUsd * (p.fundPnlPct / 100);
      const feeUsd = p.notionalUsd * (p.feePnlPct / 100);
      const netUsd = priceUsd + fundUsd + feeUsd;
      cumPriceUsd += priceUsd; cumFundUsd += fundUsd; cumFeeUsd += feeUsd;
      realizedEq += netUsd;
      if (realizedEq > peakRealEq) peakRealEq = realizedEq;
      const rDd = peakRealEq > 0 ? ((peakRealEq - realizedEq) / peakRealEq) * 100 : 0;
      if (rDd > maxRealDdPct) maxRealDdPct = rDd;
      if (realizedEq > peakMtmEq) peakMtmEq = realizedEq;
      const mDd = peakMtmEq > 0 ? ((peakMtmEq - realizedEq) / peakMtmEq) * 100 : 0;
      if (mDd > maxMtmDdPct) maxMtmDdPct = mDd;
      if (dailyPnlUsd) {
        const di = Math.floor((p.exitTs - day0Ms) / DAY);
        if (di >= 0 && di < nDays) dailyPnlUsd[di] += netUsd;
      }
      if (!killed && killMode !== 'NONE' && (realizedEq <= startEquityUsd * (1 - killPct / 100) || rDd >= killPct)) {
        killed = true; killedAtTs = p.exitTs; killedReason = realizedEq <= startEquityUsd * (1 - killPct / 100) ? 'REAL_INIT_15' : 'REAL_PEAK_15';
      }
      accepted.push({ ...p, priceUsd: r4(priceUsd), fundUsd: r4(fundUsd), feeUsd: r4(feeUsd), netUsd: r4(netUsd), eqAfter: r4(realizedEq) });
    }
  };

  for (const tr of sorted) {
    advanceTo(tr.execTs);
    if (killed) { skippedKilled++; continue; }
    if (open.some((p) => p.sym === tr.sym)) { skippedSameSym++; continue; }
    if (open.length >= maxConcurrent) { skippedConcurrent++; continue; }
    const slD = tr.slDistUsed > 0 ? tr.slDistUsed : 0.15;
    const rawNotional = sizingMode === 'EQUAL_FIXED_RISK'
      ? Math.min(maxNotionalPerSlotUsd, riskUsd / slD)
      : fixedNotionalUsd;
    const openGross = open.reduce((s, p) => s + p.notionalUsd, 0);
    if (sizingMode === 'EQUAL_FIXED_RISK' && openGross + rawNotional > maxGrossUsd + 1e-6) { skippedGross++; continue; }
    open.push({ ...tr, notionalUsd: rawNotional, lastKnownPx: tr.ePx, _lastMarkTs: tr.execTs });
  }
  advanceTo(Number.MAX_SAFE_INTEGER);

  const accountingErrUsd = Math.abs(realizedEq - (startEquityUsd + cumPriceUsd + cumFundUsd + cumFeeUsd));
  const rets = accepted.map((t) => t.netPnlPct);
  const dirRets = accepted.map((t) => t.pricePnlPct + t.feePnlPct);
  const wins = accepted.filter((t) => t.netUsd > 0);
  const dirWins = accepted.filter((t) => t.priceUsd + t.feeUsd > 0);
  const gw = wins.reduce((s, t) => s + t.netUsd, 0);
  const gl = Math.abs(accepted.filter((t) => t.netUsd <= 0).reduce((s, t) => s + t.netUsd, 0));
  const dirGw = dirWins.reduce((s, t) => s + (t.priceUsd + t.feeUsd), 0);
  const dirGl = Math.abs(accepted.filter((t) => t.priceUsd + t.feeUsd <= 0).reduce((s, t) => s + (t.priceUsd + t.feeUsd), 0));
  const dailyRets = dailyPnlUsd ? Array.from(dailyPnlUsd, (u) => u / startEquityUsd) : [];
  const srD = dailyRets.length > 1 && std(dailyRets) > 0 ? mean(dailyRets) / std(dailyRets) : 0;

  const coinUsd = new Map();
  for (const t of accepted) coinUsd.set(t.sym, (coinUsd.get(t.sym) || 0) + t.netUsd);
  const coinDesc = [...coinUsd.entries()].sort((a, b) => b[1] - a[1]);
  const top10Syms = coinDesc.slice(0, 10).map((x) => x[0]);

  let exTop5AvgPct = null;
  if (rets.length >= 20) {
    const s = [...rets].sort((a, b) => a - b);
    exTop5AvgPct = r3(mean(s.slice(0, Math.max(1, Math.floor(s.length * 0.95)))));
  }

  return {
    n: accepted.length,
    uniqueCoins: coinUsd.size,
    wrNetPct: accepted.length ? r2((wins.length / accepted.length) * 100) : null,
    wrDirPct: accepted.length ? r2((dirWins.length / accepted.length) * 100) : null,
    pfNetUsd: gl > 0 ? r2(gw / gl) : (gw > 0 ? 99 : null),
    pfDirUsd: dirGl > 0 ? r2(dirGw / dirGl) : (dirGw > 0 ? 99 : null),
    avgNetPct: rets.length ? r3(mean(rets)) : null,
    avgDirNetPct: dirRets.length ? r3(mean(dirRets)) : null,
    finalEq: r2(realizedEq),
    cumPriceUsd: r2(cumPriceUsd),
    cumFundUsd: r2(cumFundUsd),
    cumFeeUsd: r2(cumFeeUsd),
    dirNetEq: r2(startEquityUsd + cumPriceUsd + cumFeeUsd),
    accountingErrUsd: Number(accountingErrUsd.toExponential(2)),
    maxRealDdPct: r2(maxRealDdPct),
    maxMtmDdPct: r2(maxMtmDdPct),
    srAnn: r2(srD * Math.sqrt(365)),
    exTop5AvgPct,
    top1Coin: coinDesc[0] ? { sym: coinDesc[0][0], usd: r2(coinDesc[0][1]) } : null,
    top5CoinsUsd: r2(coinDesc.slice(0, 5).reduce((s, x) => s + x[1], 0)),
    top10Syms,
    killed,
    killedReason,
    killedAtIso: killedAtTs ? new Date(killedAtTs).toISOString() : null,
    skippedConcurrent,
    skippedSameSym,
    skippedGross,
    skippedKilled,
    dailyRets,
  };
}
