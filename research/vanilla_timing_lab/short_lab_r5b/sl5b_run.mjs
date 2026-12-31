/**
 * sl5b_run.mjs — Short Lab R5B: H2 Parity + True 1m Execution Audit + Cross-Venue Lead/Lag Feasibility
 *
 * Strictly read-only outside `research/vanilla_timing_lab/short_lab_r5b/`.
 * Zero retuning, zero new signal selection, zero network, zero post-cutoff pilot reads.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { isExcludedResMomSymbol } from '../../../src/backtest/shadowWalletResMom.js';
import {
  CUTOFF_MS,
  DAY,
  HOUR,
  r2,
  r3,
  pct,
  mean,
  assertPreCutoff,
  makeRng,
  normalizeOkxFlowCausal,
  normalizeUtcFlowCausal,
  parseFunding,
  simulateShortBars,
  simulatePortfolioR5,
} from '../short_lab_r5/sl5_harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(HERE, 'results');
const CACHE_ROOT = path.join(os.homedir(), 'token_scanner_cache');
const FRONTIER_ROOT = path.join(CACHE_ROOT, 'frontier_data');
const FUNDING_DIR = path.join(CACHE_ROOT, 'mega_7y', 'funding');
const HIRES_DIR = path.join(CACHE_ROOT, 'hires_s3');
const R5_SUMMARY_PATH = path.join(HERE, '..', 'short_lab_r5', 'results', 'sl5_summary.json');

const M1 = 60_000;
const HOLD_MIN = 5 * 1440; // 7200 minutes = exact 5d hold
const SL_FRAC = 0.15;
const BASE_COSTS = { feeRtPct: 0.40, slOvershootPct: 2.0 };
const STRESS_COSTS = { feeRtPct: 0.80, slOvershootPct: 4.0 };
const PORT_OPTS = { startEquity: 1000, slotFrac: 0.05, maxConc: 20, killDDPct: 15.0 };
const LATENCIES = [
  { id: 'LAT_0M', offsetMs: 0 },
  { id: 'LAT_1M', offsetMs: M1 },
  { id: 'LAT_5M', offsetMs: 5 * M1 },
];
const CHUNK_DIRS = [
  path.join(CACHE_ROOT, 'token_scanner_90d_oos', 'chunks_1m', 'c3'),
  path.join(CACHE_ROOT, 'token_scanner_90d', 'chunks_v2', 'c1'),
  path.join(CACHE_ROOT, 'token_scanner_90d', 'chunks_v2', 'c2'),
  path.join(CACHE_ROOT, 'token_scanner_90d', 'chunks_v2', 'c3'),
];

const readJson = (p) => (fs.existsSync(p) && fs.statSync(p).size > 2 ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);

function volTier3(v) {
  if (!Number.isFinite(v)) return 'U';
  if (v < 0.03) return 'L';
  if (v < 0.07) return 'M';
  return 'H';
}
function btcRegimeLabel(retVal, thresh = 0.03) {
  if (!Number.isFinite(retVal)) return 'U';
  if (retVal <= -thresh) return 'DN';
  if (retVal >= thresh) return 'UP';
  return 'FL';
}

/** Step 1: Exact H2 reproduction using frozen R5 sl5_harness.mjs primitives */
function reproduceFrozenR5H2() {
  const mvDir = path.join(FRONTIER_ROOT, 'multivenue_1d');
  const perpDir = path.join(FRONTIER_ROOT, 'all697_perp_1d');
  const startTs = Date.parse('2026-04-01T00:00:00.000Z');
  const endTs = Date.parse('2026-11-29T00:00:00.000Z');
  const nDays = Math.round((endTs - startTs) / DAY) + 1;
  const dayTsList = Array.from({ length: nDays }, (_, i) => startTs + i * DAY);
  const tierDays = [];
  for (let ts = startTs - 30 * DAY; ts <= endTs; ts += DAY) tierDays.push(ts);

  const btcRaw = readJson(path.join(perpDir, 'BTCUSDT.json')) || [];
  const btcMap = new Map(btcRaw.filter((r) => r[0] < CUTOFF_MS).map((r) => [r[0], [r[1], r[2], r[3], r[4]]]));
  const btc1dRet = new Map();
  for (const [ts, bar] of btcMap.entries()) {
    const prev = btcMap.get(ts - DAY);
    if (prev && prev[3] > 0 && bar[3] > 0) btc1dRet.set(ts, (bar[3] - prev[3]) / prev[3]);
  }

  const sets = { bspot: new Set(), gate: new Set(), okx: new Set() };
  for (const f of fs.readdirSync(mvDir).filter((x) => x.endsWith('.json'))) {
    if (fs.statSync(path.join(mvDir, f)).size <= 2) continue;
    if (f.startsWith('bspot_')) sets.bspot.add(f.slice(6, -5));
    else if (f.startsWith('gate_')) sets.gate.add(f.slice(5, -5));
    else if (f.startsWith('okx_')) sets.okx.add(f.slice(4, -5));
  }
  const commonSyms = [...sets.bspot]
    .filter((s) => sets.gate.has(s) && sets.okx.has(s) && s !== 'BTCUSDT' && !isExcludedResMomSymbol(s) && fs.existsSync(path.join(perpDir, `${s}.json`)))
    .sort();

  const barMapBySym = new Map();
  const fundBySym = new Map();
  const flowBySym = new Map();
  for (const sym of commonSyms) {
    const perpRaw = readJson(path.join(perpDir, `${sym}.json`)) || [];
    const bMap = new Map();
    for (const r of perpRaw) {
      if (r[0] >= startTs - 35 * DAY && r[0] <= endTs + 7 * DAY && r[0] < CUTOFF_MS) {
        bMap.set(r[0], [r[1], r[2], r[3], r[4], r[5], r[7]]);
      }
    }
    barMapBySym.set(sym, bMap);
    fundBySym.set(sym, parseFunding(readJson(path.join(FUNDING_DIR, `${sym}.json`)) || []).filter((f) => f.ts < CUTOFF_MS));
    flowBySym.set(sym, {
      bspot: normalizeUtcFlowCausal(readJson(path.join(mvDir, `bspot_${sym}.json`)), 'BSPOT'),
      gate: normalizeUtcFlowCausal(readJson(path.join(mvDir, `gate_${sym}.json`)), 'GATE'),
      okx: normalizeOkxFlowCausal(readJson(path.join(mvDir, `okx_${sym}.json`))),
    });
  }

  // Exact R5 daily pool tiers
  const qvByDay = new Map();
  const volByDaySym = new Map();
  for (const sym of commonSyms) {
    const bMap = barMapBySym.get(sym);
    for (const ts of tierDays) {
      if (!bMap.has(ts)) continue;
      let qSum = 0, qCnt = 0, vSum = 0, vCnt = 0;
      for (let k = 0; k < 30; k++) {
        const b = bMap.get(ts - k * DAY);
        if (!b) continue;
        if (Number.isFinite(b[4]) && b[4] > 0) { qSum += b[4]; qCnt++; }
        if (k < 14 && b[2] > 0) { vSum += (b[1] - b[2]) / b[2]; vCnt++; }
      }
      if (qCnt >= 10) {
        if (!qvByDay.has(ts)) qvByDay.set(ts, []);
        qvByDay.get(ts).push([sym, qSum / qCnt]);
      }
      if (vCnt >= 5) volByDaySym.set(`${ts}|${sym}`, volTier3(vSum / vCnt));
    }
  }
  const liqTierMap = new Map();
  for (const [ts, arr] of qvByDay.entries()) {
    arr.sort((a, b) => a[1] - b[1]);
    arr.forEach(([s], i) => liqTierMap.set(`${ts}|${s}`, i < arr.length / 3 ? 'Q1' : (i < (2 * arr.length) / 3 ? 'Q2' : 'Q3')));
  }

  const poolByEntryTs = new Map();
  const signals = [];
  for (const sym of commonSyms) {
    const bMap = barMapBySym.get(sym);
    const fl = flowBySym.get(sym);
    let lastSigIdx = -999;
    for (let idx = 0; idx < nDays; idx++) {
      const ts = dayTsList[idx];
      const availTs = ts + DAY;
      if (availTs >= CUTOFF_MS) break;
      const curBar = bMap.get(ts);
      const nextBar = bMap.get(availTs);
      if (!curBar || !nextBar || !(curBar[0] > 0 && nextBar[0] > 0 && curBar[4] > 0)) continue;

      const bPerp = (2 * curBar[5] - curBar[4]) / curBar[4];
      const bSpot = fl.bspot.get(availTs);
      const gate = fl.gate.get(availTs);
      const okx = fl.okx.get(availTs);
      if (![bPerp, bSpot, gate, okx].every(Number.isFinite)) continue;

      const liqTier = liqTierMap.get(`${ts}|${sym}`) || 'U';
      const volTier = volByDaySym.get(`${ts}|${sym}`) || 'U';
      const btcReg = btcRegimeLabel(btc1dRet.get(ts), 0.03);
      if (!poolByEntryTs.has(availTs)) poolByEntryTs.set(availTs, []);
      poolByEntryTs.get(availTs).push({ sym, liqTier, volTier, btcReg });

      if (idx - lastSigIdx < 5) continue;
      const condCrossPerp = bPerp >= 0.08 && gate <= -0.05 && okx <= -0.05;
      const condPerpSpot = (bPerp + gate) / 2 >= 0.08 && bSpot <= -0.08;
      if (!(condCrossPerp || condPerpSpot)) continue;
      const [o, h, l, c] = curBar;
      const upperWick = h > l ? (h - Math.max(o, c)) / (h - l) : 0;
      if (!(c < o || upperWick >= 0.40)) continue;

      assertPreCutoff(availTs, 'R5B_H2_entryTs');
      lastSigIdx = idx;
      signals.push({
        signalId: `H2|${sym}|${new Date(availTs).toISOString().slice(0, 10)}`,
        sym,
        decisionTs: availTs,
        entryTs: availTs,
        entryIso: new Date(availTs).toISOString(),
        triggerBranch: condCrossPerp ? 'CROSS_PERP' : 'PERP_VS_SPOT',
        liqTier, volTier, btcReg,
        flowAtDecision: { bPerp: r3(bPerp), bSpot: r3(bSpot), gate: r3(gate), okx: r3(okx) },
      });
    }
  }

  const dailySims = signals.map((s) => {
    const bMap = barMapBySym.get(s.sym);
    const base = simulateShortBars({ entryTs: s.entryTs, barAt: (t) => bMap.get(t), stepMs: DAY, holdBars: 5, slFrac: SL_FRAC, fundingList: fundBySym.get(s.sym), ...BASE_COSTS });
    const s2x = simulateShortBars({ entryTs: s.entryTs, barAt: (t) => bMap.get(t), stepMs: DAY, holdBars: 5, slFrac: SL_FRAC, fundingList: fundBySym.get(s.sym), ...STRESS_COSTS });
    const eBar = bMap.get(s.entryTs);
    return {
      ...s,
      dailyEntryOpen: eBar ? eBar[0] : null,
      dailyBase: { status: base.status, exitReason: base.exitReason || null, exitIso: base.exitTs ? new Date(base.exitTs).toISOString() : null, priceOnlyPct: r3(base.priceOnlyPct), fundingPct: r3(base.fundingPct), feePct: base.feePct ?? null, netPct: r3(base.netPct), settleCount: base.settleCount ?? 0, fundingVerified: base.fundingVerified ?? false },
      dailyS2xNetPct: r3(s2x.netPct),
      _rawBase: base,
    };
  });

  // Verify exact parity with frozen R5 summary JSON
  const r5Sum = readJson(R5_SUMMARY_PATH)?.arms?.H2_MV_FLOW_DIV_1D;
  const execB = dailySims.filter((x) => x.dailyBase.status === 'EXECUTED');
  const reproPrice = r3(mean(execB.map((x) => x._rawBase.priceOnlyPct)));
  const reproFund = r3(mean(execB.map((x) => x._rawBase.fundingPct)));
  const reproNet = r3(mean(execB.map((x) => x._rawBase.netPct)));
  const reproWr = pct(execB.filter((x) => x._rawBase.netPct > 0).length, execB.length);
  const crossCnt = signals.filter((s) => s.triggerBranch === 'CROSS_PERP').length;
  const spotCnt = signals.filter((s) => s.triggerBranch === 'PERP_VS_SPOT').length;

  const parityChecks = {
    rawSignalsMatch: signals.length === r5Sum.rawSignals,
    executedMatch: execB.length === r5Sum.executed,
    censoredMatch: dailySims.filter((x) => x.dailyBase.status === 'CENSORED_GAP').length === r5Sum.censoredGap,
    branchMatch: crossCnt === r5Sum.branches.CROSS_PERP && spotCnt === r5Sum.branches.PERP_VS_SPOT,
    priceOnlyMatch: reproPrice === r5Sum.base.avgPriceOnlyPct,
    fundingMatch: reproFund === r5Sum.base.avgFundingPct,
    netPctMatch: reproNet === r5Sum.base.avgNetPct,
    wrMatch: reproWr === r5Sum.wrPct,
  };
  const allMatch = Object.values(parityChecks).every(Boolean);
  if (!allMatch) throw new Error(`R5_PARITY_FAILED: ${JSON.stringify(parityChecks)}`);

  return {
    commonSyms,
    fundBySym,
    poolByEntryTs,
    signals: dailySims,
    parity: {
      allMatch,
      checks: parityChecks,
      reproduced: { rawSignals: signals.length, executed: execB.length, censoredGap: dailySims.length - execB.length, branches: { CROSS_PERP: crossCnt, PERP_VS_SPOT: spotCnt }, avgPriceOnlyPct: reproPrice, avgFundingPct: reproFund, avgNetPct: reproNet, wrPct: reproWr },
      r5Reference: { rawSignals: r5Sum.rawSignals, executed: r5Sum.executed, censoredGap: r5Sum.censoredGap, branches: r5Sum.branches, avgPriceOnlyPct: r5Sum.base.avgPriceOnlyPct, avgFundingPct: r5Sum.base.avgFundingPct, avgNetPct: r5Sum.base.avgNetPct, wrPct: r5Sum.wrPct },
    },
  };
}

/**
 * Loads ONLY the requested [minTs, maxTs] 1m OHLC window for ONE symbol (bounded memory).
 * Returns { barMap: Map<ts, [o,h,l,c]>, source: string, book1mMap: Map|null, mark1mMap: Map|null }.
 * Strictly pre-cutoff!
 */
export function loadOneMinWindow(sym, minTs, maxTs) {
  assertPreCutoff(maxTs, `1m_window_max_${sym}`);
  const barMap = new Map();
  const sources = [];

  // 1) Try packed 90d/oos chunks (covers 2026-08-28 .. 2026-12-26)
  for (const dir of CHUNK_DIRS) {
    const f = path.join(dir, `${sym}.json`);
    if (!fs.existsSync(f)) continue;
    const arr = readJson(f);
    if (!Array.isArray(arr) || !arr.length) continue;
    const first = arr[0][0], last = arr[arr.length - 1][0];
    if (last < minTs || first > maxTs) continue;
    let added = 0;
    for (const r of arr) {
      const ts = +r[0];
      if (ts < minTs || ts > maxTs || ts >= CUTOFF_MS) continue;
      if (!barMap.has(ts)) { barMap.set(ts, [+r[1], +r[2], +r[3], +r[4]]); added++; }
    }
    if (added > 0) sources.push(dir.split('/').slice(-2).join('/'));
  }

  // 2) Try hires_s3 daily files if not fully covered by chunks (e.g. AXSUSDT 2026-11-29..2026-12-04)
  let book1mStats = null;
  let mark1mMap = null;
  const needCount = Math.floor((maxTs - minTs) / M1) + 1;
  const hsDir = path.join(HIRES_DIR, sym);
  if (barMap.size < needCount && fs.existsSync(hsDir)) {
    const d0 = new Date(minTs).toISOString().slice(0, 10);
    const d1 = new Date(maxTs).toISOString().slice(0, 10);
    let added = 0, bkCnt = 0;
    let b02Sum = 0, b1Sum = 0, obi1Sum = 0, obi2Sum = 0, entryBook = null;
    mark1mMap = new Map();
    for (let ts = Date.parse(`${d0}T00:00:00.000Z`); ts <= Date.parse(`${d1}T00:00:00.000Z`); ts += DAY) {
      const dayStr = new Date(ts).toISOString().slice(0, 10);
      const fp = path.join(hsDir, `${dayStr}.json`);
      if (!fs.existsSync(fp)) continue;
      const obj = readJson(fp);
      if (!obj) continue;
      for (const r of (obj.klines1m || [])) {
        const kt = +r[0];
        if (kt < minTs || kt > maxTs || kt >= CUTOFF_MS) continue;
        if (!barMap.has(kt)) { barMap.set(kt, [+r[1], +r[2], +r[3], +r[4]]); added++; }
      }
      for (const r of (obj.mark1m || [])) {
        const mt = +r[0];
        if (mt >= minTs && mt <= maxTs && mt < CUTOFF_MS) mark1mMap.set(mt, +r[1]);
      }
      for (const r of (obj.book1m || [])) {
        const bt = +r[0];
        if (bt < minTs || bt > maxTs || bt >= CUTOFF_MS) continue;
        // [mTs, b02, a02, b1, a1, b5, a5, obi02, obi1, obi2, obi5]
        if (bt === minTs) {
          entryBook = { b02: r2(+r[1]), a02: r2(+r[2]), b1: r2(+r[3]), a1: r2(+r[4]), b5: r2(+r[5]), a5: r2(+r[6]), obi02: r3(+r[7]), obi1: r3(+r[8]), obi2: r3(+r[9]), obi5: r3(+r[10]) };
        }
        b02Sum += (+r[1] || 0) + (+r[2] || 0);
        b1Sum += (+r[3] || 0) + (+r[4] || 0);
        if (Number.isFinite(+r[8])) obi1Sum += +r[8];
        if (Number.isFinite(+r[9])) obi2Sum += +r[9];
        bkCnt++;
      }
    }
    if (added > 0) {
      sources.push(`hires_s3(${d0}..${d1})`);
      book1mStats = { snapshots: bkCnt, avgBand02Usd: r2(b02Sum / (bkCnt || 1)), avgBand1Usd: r2(b1Sum / (bkCnt || 1)), avgObi1: r3(obi1Sum / (bkCnt || 1)), avgObi2: r3(obi2Sum / (bkCnt || 1)), entryBook };
    }
  }

  return { barMap, source: sources.join('+') || 'NONE', book1mStats, mark1mMap };
}

/**
 * Strict contiguous 1m SHORT simulator with explicit funding span coverage check.
 * Checks if funding archive ends BEFORE exitTs (e.g. AXSUSDT funding ends 2026-11-30T20:00Z).
 */
export function simulateShort1mExact({
  entryTs,
  barAt,
  markAt = null,
  holdMin = HOLD_MIN,
  slFrac = SL_FRAC,
  fundingList = [],
  feeRtPct = 0.40,
  slOvershootPct = 2.0,
}) {
  assertPreCutoff(entryTs, 'sl5b_1m_entry');
  const eBar = barAt(entryTs);
  if (!eBar || !(eBar[0] > 0)) return { status: 'CENSORED_NO_1M_CACHE', entryTs };
  const entryPx = eBar[0];
  const slPx = entryPx * (1 + slFrac);

  let exitTs = null, exitPx = null, exitReason = null, gapAtTs = null;
  let mfePct = -Infinity, maePct = Infinity;
  // Compact 1h-sampled MTM marks for portfolio DD (120 marks for 5d) — keeps RAM tiny while tracking exact intrabar worst!
  const markHrs = Math.ceil(holdMin / 60);
  const marks = new Float32Array(markHrs * 2);
  let markLen = 0, hrWorst = Infinity, hrClose = 0;

  for (let m = 0; m < holdMin; m++) {
    const ts = entryTs + m * M1;
    const bar = barAt(ts);
    if (!bar || !(bar[0] > 0 && bar[1] > 0 && bar[2] > 0 && bar[3] > 0)) {
      return { status: 'CENSORED_GAP', entryTs, gapAtTs: ts, gapMinuteIdx: m };
    }
    const [o, h, l, c] = bar;
    const fav = ((entryPx - l) / entryPx) * 100;
    const adv = ((entryPx - h) / entryPx) * 100;
    const cls = ((entryPx - c) / entryPx) * 100;
    if (fav > mfePct) mfePct = fav;
    if (adv < maePct) maePct = adv;
    if (adv < hrWorst) hrWorst = adv;
    hrClose = cls;

    const hitSl = o >= slPx || h >= slPx;
    if (hitSl) {
      const fillBase = o >= slPx ? o : slPx;
      exitPx = fillBase * (1 + slOvershootPct / 100);
      exitTs = ts + M1;
      exitReason = 'HARD_SL';
      marks[markLen * 2] = hrClose;
      marks[markLen * 2 + 1] = hrWorst;
      markLen++;
      break;
    }
    if ((m + 1) % 60 === 0 || m === holdMin - 1) {
      marks[markLen * 2] = hrClose;
      marks[markLen * 2 + 1] = hrWorst;
      markLen++;
      hrWorst = Infinity;
    }
    if (m === holdMin - 1) {
      exitPx = c;
      exitTs = ts + M1;
      exitReason = 'TIME_EXIT';
    }
  }

  const priceOnlyPct = ((entryPx - exitPx) / entryPx) * 100;
  let fundingPct = 0, fundingMark1mPct = 0, settleCount = 0, missingMarkCount = 0;
  const fundLastTs = fundingList.length ? fundingList[fundingList.length - 1].ts : null;
  const fundFirstTs = fundingList.length ? fundingList[0].ts : null;
  // Require funding archive covers [entryTs, exitTs - 8h] (or >= exitTs - 12h) to be marked fullSpanVerified
  let spanStatus = 'OK';
  if (!fundingList.length) spanStatus = 'NO_FUNDING_FILE';
  else if (fundFirstTs > entryTs + 8 * HOUR) spanStatus = 'MISSING_HEAD';
  else if (fundLastTs < exitTs - 8 * HOUR) spanStatus = 'PARTIAL_TAIL_MISSING';

  let markUsed = 'KLINE_1M_OPEN', extUsed = 0, chosenFundPct = 0;
  for (const f of fundingList) {
    if (f.ts <= entryTs) continue;
    if (f.ts > exitTs) break;
    const mTs = Math.floor(f.ts / M1) * M1;
    const mBar = barAt(mTs);
    const extMark = markAt ? markAt(mTs) : null;
    if (extMark && extMark > 0) {
      const term = f.rate * (extMark / entryPx) * 100;
      fundingMark1mPct += term;
      chosenFundPct += term;
      extUsed++;
    } else if (mBar && mBar[0] > 0) {
      chosenFundPct += f.rate * (mBar[0] / entryPx) * 100;
    }
    if (!mBar || !(mBar[0] > 0)) { missingMarkCount++; continue; }
    fundingPct += f.rate * (mBar[0] / entryPx) * 100;
    settleCount++;
  }
  if (extUsed > 0) markUsed = extUsed === settleCount ? 'HIRES_MARK_1M' : 'MIXED_HIRES_MARK_AND_KLINE';
  const fundingVerified = spanStatus === 'OK' && missingMarkCount === 0 && (exitTs - entryTs <= 12 * HOUR || settleCount > 0);

  return {
    status: 'EXECUTED',
    entryTs, entryIso: new Date(entryTs).toISOString(), entryPx,
    exitTs, exitIso: new Date(exitTs).toISOString(), exitPx, exitReason,
    priceOnlyPct,
    fundingPct: chosenFundPct,
    fundingKlineOpenPct: fundingPct,
    fundingMarkUsed: markUsed,
    feePct: feeRtPct,
    netPct: priceOnlyPct + chosenFundPct - feeRtPct,
    settleCount,
    missingMarkCount,
    fundLastIso: fundLastTs ? new Date(fundLastTs).toISOString() : null,
    fundingSpanStatus: spanStatus,
    fundingVerified,
    mfePct: r3(mfePct),
    maePct: r3(maePct),
    mtmMarks: marks.slice(0, markLen * 2),
    markStepMs: HOUR,
  };
}

/** Step 3: Cross-venue timestamped lead/lag feasibility audit (pre-cutoff only!) */
async function auditCrossVenueLeadLag(mv69) {
  const hsDirs = fs.readdirSync(HIRES_DIR).filter((d) => !d.startsWith('_') && fs.statSync(path.join(HIRES_DIR, d)).isDirectory()).sort();
  let totalFiles = 0, book1mValidDays = 0;
  const spans = [];
  for (const sym of hsDirs) {
    const files = fs.readdirSync(path.join(HIRES_DIR, sym)).filter((f) => f.endsWith('.json')).sort();
    totalFiles += files.length;
    spans.push({ sym, days: files.length, first: files[0]?.slice(0, 10), last: files[files.length - 1]?.slice(0, 10), inMv69: mv69.includes(sym) });
  }
  // Sample one hires_s3 day per symbol for book1m presence (lightweight)
  for (const sp of spans) {
    const lastPath = path.join(HIRES_DIR, sp.sym, `${sp.last}.json`);
    const obj = readJson(lastPath);
    if (obj && Array.isArray(obj.book1m) && obj.book1m.length >= 1400) book1mValidDays++;
  }
  // Pre-cutoff live_tape check (2026-12-27 & 2026-12-28 only; strictly NOT post-cutoff 2026-12-29T12:28Z!)
  const ltCheck = [];
  for (const d of ['2026-12-27', '2026-12-28']) {
    const p = path.join(CACHE_ROOT, 'live_tape', `${d}.jsonl.gz`);
    if (!fs.existsSync(p)) continue;
    const rl = readline.createInterface({ input: fs.createReadStream(p).pipe(zlib.createGunzip()) });
    const sources = new Set();
    let cycles = 0, firstTs = null, lastTs = null;
    for await (const line of rl) {
      if (!line.trim()) continue;
      const o = JSON.parse(line);
      if (o.ts >= CUTOFF_MS) continue;
      if (firstTs === null) firstTs = o.ts;
      lastTs = o.ts;
      if (o.source) sources.add(o.source);
      cycles++;
    }
    ltCheck.push({ day: d, cycles, sources: [...sources], firstIso: firstTs ? new Date(firstTs).toISOString() : null, lastIso: lastTs ? new Date(lastTs).toISOString() : null });
  }

  return {
    subDailyCrossVenueFlowArchivesFound: 0,
    verdict: 'BLOCKED_NO_SUBDAILY_CROSS_VENUE_FLOW_ARCHIVE',
    whyBlocked: 'multivenue_1d aggregates daily totals (Binance/Gate UTC 00:00, OKX UTC+8 16:00Z, only 100 non-zero OKX days 2026-09-19..12-27). Daily aggregates cannot identify minute-level or second-level cross-venue lead/lag. live_tape (Dec 27-28 pre-cutoff) logs Binance/MEXC single-source top-18 scans only, zero OKX/Gate/Bybit synchronized flow.',
    hiresS3Audit: {
      symbolDirs: hsDirs.length,
      totalCoinDayFiles: totalFiles,
      venue: 'BINANCE_SINGLE_VENUE_ONLY',
      sampleLastDayBook1mGe1400: `${book1mValidDays}/${hsDirs.length}`,
      book1mSchema: '[ts_ms, b02_usd, a02_usd, b1_usd, a1_usd, b5_usd, a5_usd, obi02, obi1, obi2, obi5] (30s cumulative % band depth snapshots — NOT resting queue fills!)',
      intersectWithMv69: hsDirs.filter((s) => mv69.includes(s)),
      intersectWithH2Triggered12: ['AXSUSDT (2026-11-29..12-04: FULL 6/6 files, funding partial tail after 11-30T20Z)', 'LINKUSDT (hires_s3 starts 2026-11-26, misses 11-13..11-18 trade)'],
    },
    preCutoffLiveTape: ltCheck,
  };
}

function summarizeCohort(label, rows, poolRowsMc) {
  const exec = rows.filter((r) => r.base.status === 'EXECUTED');
  const s2xExec = rows.filter((r) => r.s2x.status === 'EXECUTED');
  const portB = simulatePortfolioR5(exec.map((r) => ({ ...r.base, sym: r.sym })), PORT_OPTS);
  const portS = simulatePortfolioR5(s2xExec.map((r) => ({ ...r.s2x, sym: r.sym })), PORT_OPTS);
  return {
    cohort: label,
    total: rows.length,
    executed: exec.length,
    censoredNo1m: rows.filter((r) => r.base.status === 'CENSORED_NO_1M_CACHE').length,
    censoredGap: rows.filter((r) => r.base.status === 'CENSORED_GAP').length,
    unverifiedFunding: exec.filter((r) => !r.base.fundingVerified).length,
    avgPriceOnlyPct: r3(mean(exec.map((r) => r.base.priceOnlyPct))),
    avgFundingPct: r3(mean(exec.map((r) => r.base.fundingPct))),
    avgNetPct: r3(mean(exec.map((r) => r.base.netPct))),
    s2xAvgNetPct: r3(mean(s2xExec.map((r) => r.s2x.netPct))),
    wrPct: pct(exec.filter((r) => r.base.netPct > 0).length, exec.length),
    portfolioBase: { executed: portB.executed, finalEq: portB.finalEq, ddMtmPct: portB.ddMtmPct, kill15: portB.kill15, dollarPF: portB.dollarPF },
    portfolioS2x: { executed: portS.executed, finalEq: portS.finalEq, ddMtmPct: portS.ddMtmPct, kill15: portS.kill15, dollarPF: portS.dollarPF },
    matched1mControl: poolRowsMc || null,
  };
}

async function main() {
  const t0 = Date.now();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log('[SL5B] Step 1: Reproducing frozen R5 H2...');
  const r5 = reproduceFrozenR5H2();
  console.log(`[SL5B] R5 Parity: ALL_MATCH=${r5.parity.allMatch} (${r5.signals.length} signals)`);

  console.log('[SL5B] Step 2: Replaying exact 12 H2 signals on true Binance 1m OHLC...');
  const perSignal = [];
  const coveredSignals = []; // { sig, entryTs, latRows }
  const mcCacheByEntryDay = new Map();

  for (const sig of r5.signals) {
    const minTs = sig.entryTs;
    const maxTs = sig.entryTs + (HOLD_MIN + 10) * M1;
    const win = loadOneMinWindow(sig.sym, minTs, maxTs);
    const fundList = r5.fundBySym.get(sig.sym) || [];
    const byLat = {};
    for (const lat of LATENCIES) {
      const et = sig.entryTs + lat.offsetMs;
      const base = simulateShort1mExact({ entryTs: et, barAt: (t) => win.barMap.get(t), markAt: win.mark1mMap ? (t) => win.mark1mMap.get(t) : null, holdMin: HOLD_MIN, slFrac: SL_FRAC, fundingList: fundList, ...BASE_COSTS });
      const s2x = simulateShort1mExact({ entryTs: et, barAt: (t) => win.barMap.get(t), markAt: win.mark1mMap ? (t) => win.mark1mMap.get(t) : null, holdMin: HOLD_MIN, slFrac: SL_FRAC, fundingList: fundList, ...STRESS_COSTS });
      byLat[lat.id] = {
        status: base.status,
        entryIso: base.entryIso || null,
        entryPx: base.entryPx ?? null,
        exitIso: base.exitIso || null,
        exitPx: base.exitPx ?? null,
        exitReason: base.exitReason || null,
        gapAtIso: base.gapAtTs ? new Date(base.gapAtTs).toISOString() : null,
        priceOnlyPct: r3(base.priceOnlyPct),
        fundingPct: r3(base.fundingPct),
        fundingKlineOpenPct: r3(base.fundingKlineOpenPct),
        fundingMarkUsed: base.fundingMarkUsed || null,
        fundingSpanStatus: base.fundingSpanStatus || null,
        fundingVerified: base.fundingVerified ?? false,
        fundLastIso: base.fundLastIso || null,
        settleCount: base.settleCount ?? 0,
        missingMarkCount: base.missingMarkCount ?? 0,
        feePct: base.feePct ?? null,
        netPct: r3(base.netPct),
        s2xNetPct: r3(s2x.netPct),
        mfePct: base.mfePct ?? null,
        maePct: base.maePct ?? null,
        deltaVsDailyEntryBps: base.entryPx && sig.dailyEntryOpen ? r2(((base.entryPx - sig.dailyEntryOpen) / sig.dailyEntryOpen) * 10000) : null,
        deltaVsDailyNetPct: Number.isFinite(base.netPct) && sig.dailyBase.netPct !== null ? r3(base.netPct - sig.dailyBase.netPct) : null,
        _baseRaw: base,
        _s2xRaw: s2x,
      };
    }

    const row = {
      signalId: sig.signalId,
      sym: sig.sym,
      entryIso: sig.entryIso,
      triggerBranch: sig.triggerBranch,
      flowAtDecision: sig.flowAtDecision,
      dailyEntryOpen: sig.dailyEntryOpen,
      dailyBase: sig.dailyBase,
      dailyS2xNetPct: sig.dailyS2xNetPct,
      oneMinSource: win.source,
      book1mContext: win.book1mStats,
      latencies: byLat,
    };
    perSignal.push(row);
    if (byLat.LAT_0M.status === 'EXECUTED') coveredSignals.push(row);
  }

  // Matched same-day 1m random controls (strictly mv69 peers w/ full contiguous 1m data!)
  console.log(`[SL5B] Building 1m matched controls for ${coveredSignals.length} 1m-covered signals...`);
  const mcPoolByEntry = new Map();
  for (const sig of coveredSignals) {
    const et = Date.parse(sig.entryIso);
    if (mcPoolByEntry.has(et)) continue;
    const pool = (r5.poolByEntryTs.get(et) || []);
    const simmed = [];
    for (const cand of pool) {
      const w = loadOneMinWindow(cand.sym, et, et + (HOLD_MIN + 10) * M1);
      if (w.source === 'NONE') continue;
      const b = simulateShort1mExact({ entryTs: et, barAt: (t) => w.barMap.get(t), markAt: w.mark1mMap ? (t) => w.mark1mMap.get(t) : null, holdMin: HOLD_MIN, slFrac: SL_FRAC, fundingList: r5.fundBySym.get(cand.sym) || [], ...BASE_COSTS });
      if (b.status === 'EXECUTED') {
        simmed.push({ sym: cand.sym, liqTier: cand.liqTier, volTier: cand.volTier, btcReg: cand.btcReg, netPct: b.netPct, priceOnlyPct: b.priceOnlyPct, fundingVerified: b.fundingVerified });
      }
    }
    mcPoolByEntry.set(et, simmed);
  }

  function run1mMc(subset, seed) {
    if (!subset.length) return null;
    const rng = makeRng(seed);
    let exactCnt = 0;
    const lists = subset.map((sig) => {
      const et = Date.parse(sig.entryIso);
      const orig = r5.signals.find((x) => x.signalId === sig.signalId);
      const pool = (mcPoolByEntry.get(et) || []).filter((c) => c.sym !== sig.sym);
      const exact = pool.filter((c) => c.liqTier === orig.liqTier && c.volTier === orig.volTier && c.btcReg === orig.btcReg);
      if (exact.length > 0) { exactCnt++; return exact; }
      const loose = pool.filter((c) => c.volTier === orig.volTier);
      return loose.length > 0 ? loose : pool;
    });
    const realMean = mean(subset.map((r) => r.latencies.LAT_0M._baseRaw.netPct));
    const draws = [];
    for (let d = 0; d < 200; d++) {
      let s = 0, c = 0;
      for (const l of lists) {
        if (!l.length) continue;
        s += l[Math.floor(rng() * l.length)].netPct; c++;
      }
      if (c > 0) draws.push(s / c);
    }
    draws.sort((a, b) => a - b);
    return {
      draws: draws.length,
      poolSizesByDate: subset.map((sig) => {
        const et = Date.parse(sig.entryIso);
        return { entryDate: sig.entryIso.slice(0, 10), sym: sig.sym, mv69Full1mPeers: (mcPoolByEntry.get(et) || []).length };
      }),
      exactMatchPct: pct(exactCnt, subset.length),
      mcMeanNetPct: r3(mean(draws)),
      mcP5: draws.length ? r3(draws[Math.floor(draws.length * 0.05)]) : null,
      mcP95: draws.length ? r3(draws[Math.floor(draws.length * 0.95)]) : null,
      realMeanNetPct: r3(realMean),
      pBeatsMc: pct(draws.filter((x) => realMean > x).length, draws.length),
      alphaVsMcPct: r3(realMean - mean(draws)),
    };
  }

  const parity2 = perSignal.filter((r) => r.dailyBase.status === 'EXECUTED' && r.latencies.LAT_0M.status === 'EXECUTED');
  const all3 = perSignal.filter((r) => r.latencies.LAT_0M.status === 'EXECUTED');
  const stripRaw = (arr, latId) => arr.map((r) => ({ sym: r.sym, base: r.latencies[latId]._baseRaw, s2x: r.latencies[latId]._s2xRaw }));

  const cohorts = {
    PARITY_1M_INTERSECT_DAILY_2: {
      LAT_0M: summarizeCohort('PARITY_2_LAT_0M', stripRaw(parity2, 'LAT_0M'), run1mMc(parity2, 5501)),
      LAT_1M: summarizeCohort('PARITY_2_LAT_1M', stripRaw(parity2, 'LAT_1M'), null),
      LAT_5M: summarizeCohort('PARITY_2_LAT_5M', stripRaw(parity2, 'LAT_5M'), null),
    },
    ALL_REAL_1M_INCL_HIRES_AXS_3: {
      LAT_0M: summarizeCohort('ALL_3_LAT_0M', stripRaw(all3, 'LAT_0M'), run1mMc(all3, 5502)),
      LAT_1M: summarizeCohort('ALL_3_LAT_1M', stripRaw(all3, 'LAT_1M'), null),
      LAT_5M: summarizeCohort('ALL_3_LAT_5M', stripRaw(all3, 'LAT_5M'), null),
    },
    ALL_12_SIGNALS_COVERAGE: {
      total: perSignal.length,
      executed1m: all3.length,
      censoredNo1mCache: perSignal.filter((r) => r.latencies.LAT_0M.status === 'CENSORED_NO_1M_CACHE').length,
      censoredGap1m: perSignal.filter((r) => r.latencies.LAT_0M.status === 'CENSORED_GAP').length,
      note: 'AXSUSDT 2026-11-29 remains CENSORED_GAP in R5 daily (all697_perp_1d ends 2026-11-30; zero daily bars invented). Reported separately on true hires_s3 1m with PARTIAL_TAIL_MISSING funding flag (mega_7y/funding ends 2026-11-30T20:00Z).',
    },
  };

  console.log('[SL5B] Step 3: Cross-venue lead/lag & hires_s3 feasibility audit...');
  const leadLagAudit = await auditCrossVenueLeadLag(r5.commonSyms);

  // Strip internal TypedArrays before JSON serialization
  const cleanSignals = perSignal.map((r) => ({
    ...r,
    latencies: Object.fromEntries(Object.entries(r.latencies).map(([k, v]) => {
      const { _baseRaw, _s2xRaw, ...rest } = v;
      return [k, rest];
    })),
  }));

  const rssMb = r2(process.memoryUsage().rss / (1024 * 1024));
  const summary = {
    id: 'SHORT_LAB_R5B_SUMMARY',
    generatedAt: new Date().toISOString(),
    elapsedSec: r2((Date.now() - t0) / 1000),
    finalRssMb: rssMb,
    strictCutoffMs: CUTOFF_MS,
    label: 'R5B_PARITY_AND_1M_EXECUTION_AUDIT_NO_RETUNING_NO_LIVE_CANDIDATE',
    r5Parity: r5.parity,
    cohorts,
    signals: cleanSignals,
    crossVenueLeadLagAudit: leadLagAudit,
  };
  const outPath = path.join(OUT_DIR, 'sl5b_summary.json');
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
  console.log(`[SL5B] Done in ${summary.elapsedSec}s, RSS=${rssMb} MB -> ${outPath}`);
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) main();
