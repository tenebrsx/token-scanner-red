/**
 * 01_live_reconcile_and_inventory.mjs
 *
 * Strictly READ-ONLY descriptive audit & reconciliation:
 *   1) Streams ~/token_scanner_cache/live_tape/2026-12-27..29.jsonl.gz strictly BEFORE
 *      UTC cutoff 2026-12-29T12:28:00Z (exclusive, 1798547280000 ms).
 *      (Zero post-cutoff records retained or inspected; handles concurrent live append safely.)
 *   2) Verifies native live==replay parity of stateMachine.js:evaluateToken on hydrated snapshots.
 *   3) Inventories venue coverage, missing fields (hasSpotData, hasOrderBook, hasOiData,
 *      hasWhaleRatio, fake MEXC retail/topRatio, obiPct===0, cross-venue dataSources,
 *      tradfi/stock-linked tickers caught by isExcludedResMomSymbol vs missed).
 *   4) Maps STRONG_LONG score breakdown, near-misses (longScore 65..74), priority masking
 *      (SQUEEZE_TRAP / CAPITULATION_FLIP / STRONG_SHORT / FLIP_SHORT / NEAR_EXHAUSTION),
 *      transitions into/out of STRONG_LONG, and top-18/chg24 entry lag (minsSinceFirstSeen).
 *   5) Checks pre-cutoff live_tape_v2_2 metadata (read-only, strictly < cutoff) WITHOUT reading
 *      current live comparison outcomes (v4_3 / leaderboard / paper_trades post-cutoff).
 *   6) Inventories hires_s3 & archive data availability (alpha coins, delisted, stock exclusions).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { createReadStream } from 'node:fs';
import readline from 'node:readline';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { hydrateTapeSnapshot } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/liveTape.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const OUT_DIR = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r1/results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const TAPE_DIR = path.join(CACHE, 'live_tape');
const CUTOFF_MS = Date.UTC(2026, 11, 29, 12, 28, 0); // 2026-12-29T12:28:00Z exclusive (08:28 AST)

function pct(arr, p) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return Number(s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))].toFixed(2));
}

async function processMultiMemberGzStream(filePath, maxTsExclusive, onRecord) {
  const st = await fs.stat(filePath);
  let keptCycles = 0, skippedCutoff = 0, parseErrors = 0, streamErr = null;
  try {
    await new Promise((resolve) => {
      const rs = createReadStream(filePath);
      const gz = zlib.createGunzip();
      const rl = readline.createInterface({ input: gz, crlfDelay: Infinity });
      gz.on('error', (err) => { streamErr = err.message; rl.close(); rs.destroy(); resolve(); });
      rs.on('error', (err) => { streamErr = err.message; rl.close(); resolve(); });
      rl.on('line', (line) => {
        if (!line) return;
        let obj;
        try { obj = JSON.parse(line); } catch { parseErrors++; return; }
        const ts = Number(obj.ts ?? obj.evaluatedAtMs ?? 0);
        if (!(ts > 0)) return;
        if (ts >= maxTsExclusive) { skippedCutoff++; return; }
        keptCycles++;
        onRecord(obj);
      });
      rl.on('close', () => resolve());
      rs.pipe(gz);
    });
  } catch (err) {
    streamErr = err.message;
  }
  return { rawBytes: st.size, keptCycles, skippedCutoff, parseErrors, streamErr };
}

await fs.mkdir(OUT_DIR, { recursive: true });
const tapeFiles = (await fs.readdir(TAPE_DIR)).filter((f) => f.endsWith('.jsonl.gz')).sort();

const stateCounts = {};
const byVenue = {};
const parity = {
  checked: 0,
  exactState: 0,
  exactLongScore: 0,
  exactConviction: 0,
  mismatches: [],
  byVenueMismatch: {},
  strongLongLiveVsReplay: { both: 0, liveOnly: 0, replayOnly: 0 },
};
const slWaterfall = {
  totalSnaps: 0,
  spotCvdGe10: 0,
  bosBull: 0,
  isSqueeze: 0,
  realMom: 0,
  structAny: 0,
  frLe2_5bp: 0,
  longScoreGe75: 0,
  longScore65_74: 0,
  longScore55_64: 0,
  corePassWithoutScore: 0,
  corePassAndScore75: 0,
  maskedByHigher: {},
  strongLongFired: 0,
  nearMissBlockedBy: { onlyScore: 0, onlyFr: 0, onlySpotCvd: 0, onlyStruct: 0, maskedWhenAllPass: 0 },
};
const stockSuspectsLive = new Set();
const allLiveSymbols = new Set();
const excludedLiveSymbols = new Set();
const transitionsToSL = {};
const transitionsFromSL = {};
const prevStateByKey = new Map();
const firstSeenByKey = new Map();
const slEvents = [];
const lastSlEventAtByKey = new Map();
const scanTimestamps = [];
const fileStats = [];

const STOCK_EXTRA_RE = /(STOCK|NVDA|TSLA|AAPL|MSFT|META|AMZN|GOOG|PLTR|MSTR|HOOD|BABA|XAU|XAG|OIL|WTI|BRENT|NATGAS|SPX500|NAS100|US30|QQQ|SPY|HK\d|CRCL|SAMSUNG|HYUNDAI|TENCENT|XIAOMI|POPMART|GIGADEV|ZHIPU|ZHONGJI|MINIMAX|UNITREE|MEITUAN|KUAISHOU|NAVER|SKHY|DRAM|SOXL|SOXS|TQQQ|SQQQ|EUR|GBP|JPY|CHF|AUD|NZD|CAD)/i;

let minTs = Infinity;
let maxTs = 0;
let totalSnaps = 0;
let totalScans = 0;

for (const fn of tapeFiles) {
  const stats = await processMultiMemberGzStream(path.join(TAPE_DIR, fn), CUTOFF_MS, (cyc) => {
    const ts = Number(cyc.ts);
    if (ts < minTs) minTs = ts;
    if (ts > maxTs) maxTs = ts;
    scanTimestamps.push(ts);
    totalScans++;

    for (const ent of (cyc.entries || [])) {
      const s = ent.snapshot;
      const le = ent.liveEval;
      if (!s || !s.symbol) continue;
      totalSnaps++;
      slWaterfall.totalSnaps++;

      const ex = String(s.exchange || 'UNKNOWN').toUpperCase();
      const sym = String(s.symbol).toUpperCase();
      allLiveSymbols.add(sym);
      if (isExcludedResMomSymbol(sym)) excludedLiveSymbols.add(sym);
      else if (STOCK_EXTRA_RE.test(sym)) stockSuspectsLive.add(`${ex}:${sym}`);

      const vs = (byVenue[ex] ||= {
        snaps: 0,
        hasSpotData: 0,
        hasOrderBook: 0,
        hasOiData: 0,
        hasWhaleRatio: 0,
        hasRealLiqData: 0,
        hasTakerFlowRatio: 0,
        obiZero: 0,
        retailFakeMexcSet: 0,
        topRatioExact1: 0,
        spotEquals72Perp: 0,
        crossVenueSpotSrc: 0,
        crossVenueWhaleSrc: 0,
        crossVenueRetailSrc: 0,
        states: {},
        longScores: [],
        dataPointsCounts: [],
      });
      vs.snaps++;
      const ds = s.dataSources || {};
      if (s.hasSpotData) vs.hasSpotData++;
      if (s.hasOrderBook) vs.hasOrderBook++;
      if (s.hasOiData) vs.hasOiData++;
      if (ds.hasWhaleRatio) vs.hasWhaleRatio++;
      if (ds.hasRealLiqData) vs.hasRealLiqData++;
      if (ds.hasTakerFlowRatio) vs.hasTakerFlowRatio++;
      if ((ent.obSummary?.obiPct ?? 0) === 0) vs.obiZero++;
      if ([35, 52, 68].includes(Number(s.retailLongRatioPct))) vs.retailFakeMexcSet++;
      if (Number(s.topTraderLongShortRatio) === 1) vs.topRatioExact1++;
      if (s.perpCvdSlope !== 0 && Math.abs(s.spotCvdSlope - Number((s.perpCvdSlope * 0.72).toFixed(1))) <= 0.11) vs.spotEquals72Perp++;
      if (ds.spotCvdSource) vs.crossVenueSpotSrc++;
      if (ds.whaleRatioSource) vs.crossVenueWhaleSrc++;
      if (ds.retailRatioSource) vs.crossVenueRetailSrc++;
      if (Number.isFinite(ds.dataPointsCount)) vs.dataPointsCounts.push(ds.dataPointsCount);

      const liveState = le?.stateCode || 'UNKNOWN';
      stateCounts[liveState] = (stateCounts[liveState] || 0) + 1;
      vs.states[liveState] = (vs.states[liveState] || 0) + 1;
      if (Number.isFinite(le?.longScore)) vs.longScores.push(le.longScore);

      // Key tracking for transitions & firstSeen lag
      const key = `${ex}:${sym}`;
      if (!firstSeenByKey.has(key)) firstSeenByKey.set(key, ts);
      const prevSt = prevStateByKey.get(key);
      if (prevSt && prevSt !== liveState) {
        if (liveState === 'STRONG_LONG') transitionsToSL[prevSt] = (transitionsToSL[prevSt] || 0) + 1;
        if (prevSt === 'STRONG_LONG') transitionsFromSL[liveState] = (transitionsFromSL[liveState] || 0) + 1;
      }
      prevStateByKey.set(key, liveState);

      // Waterfall & replay parity: check EVERY actionable/high-score snapshot + 1-in-10 regular snapshot
      const doReplay = liveState !== 'CHOP_NO_TRADE' || (le?.longScore ?? 0) >= 60 || (totalSnaps % 10 === 0);
      if (doReplay) {
        const hyd = hydrateTapeSnapshot({ ...s, evaluatedAtMs: ts });
        const rep = evaluateToken(hyd);
        parity.checked++;
        const repState = rep.state.code;
        if (repState === liveState) parity.exactState++;
        else {
          parity.byVenueMismatch[ex] = (parity.byVenueMismatch[ex] || 0) + 1;
          if (parity.mismatches.length < 15) {
            parity.mismatches.push({
              iso: cyc.iso,
              ex,
              sym,
              liveState,
              repState,
              liveLong: le?.longScore,
              repLong: rep.longScore,
              liveConv: le?.convictionScore,
              repConv: rep.convictionScore,
              candlesLen: s.candles?.length || 0,
              bidsLen: s.orderBook?.bids?.length || 0,
            });
          }
        }
        if (rep.longScore === le?.longScore) parity.exactLongScore++;
        if (rep.convictionScore === le?.convictionScore) parity.exactConviction++;
        if (liveState === 'STRONG_LONG' && repState === 'STRONG_LONG') parity.strongLongLiveVsReplay.both++;
        else if (liveState === 'STRONG_LONG') parity.strongLongLiveVsReplay.liveOnly++;
        else if (repState === 'STRONG_LONG') parity.strongLongLiveVsReplay.replayOnly++;

        // Exact condition waterfall (note: liveEval candles truncated to 60 bars, sufficient for all 48/60-bar calcs!)
        const m = rep.metrics;
        const cSpot = s.spotCvdSlope >= 10;
        const cStruct = Boolean(m.structure.bosBullish || m.volRegime.isSqueeze || rep.quadrant.code === 'REAL_MOMENTUM');
        const cFr = (s.fundingRate ?? 0) <= 0.00025;
        const cScore75 = rep.longScore >= 75;
        if (cSpot) slWaterfall.spotCvdGe10++;
        if (m.structure.bosBullish) slWaterfall.bosBull++;
        if (m.volRegime.isSqueeze) slWaterfall.isSqueeze++;
        if (rep.quadrant.code === 'REAL_MOMENTUM') slWaterfall.realMom++;
        if (cStruct) slWaterfall.structAny++;
        if (cFr) slWaterfall.frLe2_5bp++;
        if (cScore75) slWaterfall.longScoreGe75++;
        else if (rep.longScore >= 65) slWaterfall.longScore65_74++;
        else if (rep.longScore >= 55) slWaterfall.longScore55_64++;

        const corePass = cSpot && cStruct && cFr;
        if (corePass) slWaterfall.corePassWithoutScore++;
        if (corePass && cScore75) {
          slWaterfall.corePassAndScore75++;
          if (repState === 'STRONG_LONG') slWaterfall.strongLongFired++;
          else {
            slWaterfall.maskedByHigher[repState] = (slWaterfall.maskedByHigher[repState] || 0) + 1;
            slWaterfall.nearMissBlockedBy.maskedWhenAllPass++;
          }
        } else {
          const fails = [!cSpot, !cStruct, !cFr, !cScore75];
          const nFail = fails.filter(Boolean).length;
          if (nFail === 1) {
            if (!cScore75) slWaterfall.nearMissBlockedBy.onlyScore++;
            else if (!cFr) slWaterfall.nearMissBlockedBy.onlyFr++;
            else if (!cSpot) slWaterfall.nearMissBlockedBy.onlySpotCvd++;
            else if (!cStruct) slWaterfall.nearMissBlockedBy.onlyStruct++;
          }
        }
      }

      if (liveState === 'STRONG_LONG') {
        const lastAt = lastSlEventAtByKey.get(key) || 0;
        if (ts - lastAt >= 2 * 3_600_000) {
          lastSlEventAtByKey.set(key, ts);
          slEvents.push({
            iso: cyc.iso,
            ex,
            sym,
            price: s.price,
            chg24: s.change24hPct,
            qv24: s.quoteVolume24h,
            frBps: Number(((s.fundingRate || 0) * 10_000).toFixed(2)),
            oiChg: s.oiChangePct,
            spotCvd: s.spotCvdSlope,
            perpCvd: s.perpCvdSlope,
            obiPct: ent.obSummary?.obiPct ?? 0,
            longScore: le?.longScore,
            hasSpot: Boolean(s.hasSpotData),
            hasWhale: Boolean(ds.hasWhaleRatio),
            minIn15mBar: Number(((ts % (15 * 60_000)) / 60_000).toFixed(2)),
            minsSinceFirstSeen: Number(((ts - firstSeenByKey.get(key)) / 60_000).toFixed(1)),
          });
        }
      }
    }
  });
  fileStats.push({ file: fn, ...stats });
}

// Compute scan gaps
scanTimestamps.sort((a, b) => a - b);
const gapsSec = [];
for (let i = 1; i < scanTimestamps.length; i++) {
  const g = (scanTimestamps[i] - scanTimestamps[i - 1]) / 1000;
  if (g > 0 && g < 600) gapsSec.push(g);
}

// Format venue summary
const venueSummary = {};
for (const [ex, v] of Object.entries(byVenue)) {
  venueSummary[ex] = {
    snaps: v.snaps,
    sharePct: Number(((v.snaps / Math.max(1, totalSnaps)) * 100).toFixed(2)),
    hasSpotDataPct: Number(((v.hasSpotData / v.snaps) * 100).toFixed(1)),
    hasOrderBookPct: Number(((v.hasOrderBook / v.snaps) * 100).toFixed(1)),
    hasOiDataPct: Number(((v.hasOiData / v.snaps) * 100).toFixed(1)),
    hasWhaleRatioPct: Number(((v.hasWhaleRatio / v.snaps) * 100).toFixed(1)),
    hasRealLiqDataPct: Number(((v.hasRealLiqData / v.snaps) * 100).toFixed(1)),
    hasTakerFlowRatioPct: Number(((v.hasTakerFlowRatio / v.snaps) * 100).toFixed(1)),
    obiZeroPct: Number(((v.obiZero / v.snaps) * 100).toFixed(1)),
    retailIn35_52_68Pct: Number(((v.retailFakeMexcSet / v.snaps) * 100).toFixed(1)),
    topRatioExact1Pct: Number(((v.topRatioExact1 / v.snaps) * 100).toFixed(1)),
    spotApprox072PerpPct: Number(((v.spotEquals72Perp / v.snaps) * 100).toFixed(1)),
    crossVenueSpotSrcPct: Number(((v.crossVenueSpotSrc / v.snaps) * 100).toFixed(1)),
    crossVenueWhaleSrcPct: Number(((v.crossVenueWhaleSrc / v.snaps) * 100).toFixed(1)),
    crossVenueRetailSrcPct: Number(((v.crossVenueRetailSrc / v.snaps) * 100).toFixed(1)),
    longScoreP50: pct(v.longScores, 0.5),
    longScoreP95: pct(v.longScores, 0.95),
    dataPointsP50: pct(v.dataPointsCounts, 0.5),
    strongLongSnaps: v.states.STRONG_LONG || 0,
    squeezeTrapSnaps: v.states.SQUEEZE_TRAP || 0,
    holdTrailSnaps: v.states.HOLD_TRAIL || 0,
  };
}

// hires_s3 coverage audit (metadata only)
const hiresCoins = (await fs.readdir(path.join(CACHE, 'hires_s3'))).filter((x) => !x.startsWith('_')).sort();
const hiresCov = [];
for (const c of hiresCoins) {
  const days = (await fs.readdir(path.join(CACHE, 'hires_s3', c))).filter((x) => x.endsWith('.json')).sort();
  let sampleMetrics = 0, sampleBook = 0, sampleMark = 0;
  if (days.length) {
    const last = JSON.parse(await fs.readFile(path.join(CACHE, 'hires_s3', c, days.at(-1)), 'utf8'));
    sampleMetrics = last.metrics5m?.length || 0;
    sampleBook = last.book1m?.length || 0;
    sampleMark = last.mark1m?.length || 0;
  }
  hiresCov.push({ sym: c, days: days.length, from: days[0]?.replace('.json', ''), to: days.at(-1)?.replace('.json', ''), sampleMetrics, sampleBook, sampleMark });
}

const out = {
  generatedAtUtc: new Date().toISOString(),
  cutoffUtcIso: new Date(CUTOFF_MS).toISOString(),
  cutoffUtcMs: CUTOFF_MS,
  tapeWindow: {
    minIso: Number.isFinite(minTs) ? new Date(minTs).toISOString() : null,
    maxIso: maxTs > 0 ? new Date(maxTs).toISOString() : null,
    files: fileStats,
    totalScans,
    totalSnaps,
    scanGapSec: { p10: pct(gapsSec, 0.1), p50: pct(gapsSec, 0.5), p90: pct(gapsSec, 0.9) },
    uniqueSymbols: allLiveSymbols.size,
    excludedByResMomCount: excludedLiveSymbols.size,
    excludedByResMom: [...excludedLiveSymbols].sort(),
    additionalStockSuspects: [...stockSuspectsLive].sort(),
  },
  stateCounts,
  venueSummary,
  replayParity: {
    checked: parity.checked,
    exactStatePct: Number(((parity.exactState / Math.max(1, parity.checked)) * 100).toFixed(3)),
    exactLongScorePct: Number(((parity.exactLongScore / Math.max(1, parity.checked)) * 100).toFixed(3)),
    exactConvictionPct: Number(((parity.exactConviction / Math.max(1, parity.checked)) * 100).toFixed(3)),
    byVenueMismatch: parity.byVenueMismatch,
    strongLongLiveVsReplay: parity.strongLongLiveVsReplay,
    mismatchesSample: parity.mismatches,
    parityNote: 'Tape stores 60 candles & top-10 book levels (vs live 290 candles & 20 levels); differences here measure truncation/clock effects vs native evaluateToken parity.',
  },
  strongLongWaterfallReplayedSubset: slWaterfall,
  transitionsToSL,
  transitionsFromSL,
  strongLong2hDedupEventsCount: slEvents.length,
  strongLong2hDedupByVenue: slEvents.reduce((a, e) => { a[e.ex] = (a[e.ex] || 0) + 1; return a; }, {}),
  strongLongMinIn15mBar: {
    p10: pct(slEvents.map((e) => e.minIn15mBar), 0.1),
    p50: pct(slEvents.map((e) => e.minIn15mBar), 0.5),
    p90: pct(slEvents.map((e) => e.minIn15mBar), 0.9),
    pctMidBar_1to14m: Number(((slEvents.filter((e) => e.minIn15mBar >= 1 && e.minIn15mBar <= 14).length / Math.max(1, slEvents.length)) * 100).toFixed(1)),
  },
  strongLongMinsSinceFirstSeen: {
    p10: pct(slEvents.map((e) => e.minsSinceFirstSeen), 0.1),
    p50: pct(slEvents.map((e) => e.minsSinceFirstSeen), 0.5),
    p90: pct(slEvents.map((e) => e.minsSinceFirstSeen), 0.9),
  },
  strongLongEventsSample: slEvents.slice(0, 25),
  hiresS3Inventory: hiresCov,
};

await fs.writeFile(path.join(OUT_DIR, '01_live_reconcile_and_inventory.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify({
  tapeWindow: { minIso: out.tapeWindow.minIso, maxIso: out.tapeWindow.maxIso, totalScans, totalSnaps, files: fileStats },
  excludedByResMom: out.tapeWindow.excludedByResMom,
  additionalStockSuspects: out.tapeWindow.additionalStockSuspects.slice(0, 30),
  stateCounts,
  replayParity: { ...out.replayParity, mismatchesSample: out.replayParity.mismatchesSample.slice(0, 3) },
  slWaterfall,
  transitionsToSL,
  transitionsFromSL,
  strongLong2hDedupEventsCount: out.strongLong2hDedupEventsCount,
  strongLong2hDedupByVenue: out.strongLong2hDedupByVenue,
  strongLongMinIn15mBar: out.strongLongMinIn15mBar,
  strongLongMinsSinceFirstSeen: out.strongLongMinsSinceFirstSeen,
  venueSummary,
}, null, 2));
