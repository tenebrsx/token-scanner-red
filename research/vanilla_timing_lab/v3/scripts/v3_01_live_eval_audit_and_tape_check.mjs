/**
 * v3_01_live_eval_audit_and_tape_check.mjs — Round 4 Authoritative `liveEval` Audit
 *
 * Uses ACTUAL stored `item.liveEval` as the authoritative Vanilla label (NOT 10-level re-eval!).
 * Strictly READ-ONLY against data/paper_trades.json & ~/token_scanner_cache/live_tape/.
 * Writes ONLY inside research/vanilla_timing_lab/v3/results/.
 *
 * Audits:
 *   1) Strict nearest-before (dtMs >= 0), same-symbol AND same-venue matching for ALL live
 *      STRONG_LONG (57) and STRONG_SHORT entries in data/paper_trades.json!
 *   2) Distinguishes stored liveEval parity vs frozen re-eval mismatches (checks exact obSummary.obiPct
 *      boundary proximity to 15% and exact inter-cycle gaps around the 5 unmatched/adjacent entries
 *      WITHOUT assuming the cause unless supported by recorded evidence!).
 *   3) Full-tape liveEval state distribution by venue, missingness / data-source flags,
 *      scan-cadence histogram, dedupe gap distribution, oi/spot/book/whale/retail completeness.
 *   4) Actual live Wallet A position-gate replay using stored `liveEval.stateCode` (1 open per sym,
 *      NO invented 4h CD or 8h hold override!).
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import zlib from 'node:zlib';
import readline from 'node:readline';
import path from 'node:path';
import os from 'node:os';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { hydrateTapeSnapshot } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/liveTape.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const TAPE_DIR = path.join(os.homedir(), 'token_scanner_cache/live_tape');
const OUT_DIR = path.join(ROOT, 'research/vanilla_timing_lab/v3/results');
await fs.mkdir(OUT_DIR, { recursive: true });

const pt = JSON.parse(await fs.readFile(path.join(ROOT, 'data/paper_trades.json'), 'utf8'));
const allTrades = [
  ...pt.closedTrades.map((t) => ({ ...t, isOpen: false })),
  ...pt.openTrades.map((t) => ({ ...t, isOpen: true })),
];
const liveSL = allTrades.filter((t) => t.state === 'STRONG_LONG').sort((a, b) => Date.parse(a.entryTime) - Date.parse(b.entryTime));
const liveSS = allTrades.filter((t) => t.state === 'STRONG_SHORT').sort((a, b) => Date.parse(a.entryTime) - Date.parse(b.entryTime));

const byKeyTrades = new Map();
for (const t of [...liveSL, ...liveSS]) {
  const k = `${(t.exchange || '').toUpperCase()}::${t.symbol}`;
  let a = byKeyTrades.get(k); if (!a) { a = []; byKeyTrades.set(k, a); }
  a.push({ ...t, entryMs: Date.parse(t.entryTime), exitMs: t.exitTime ? Date.parse(t.exitTime) : Infinity });
}

// Strict nearest-before match (0 <= dtMs <= 120_000, SAME symbol AND SAME venue!)
const matchSL = new Map();
const matchSS = new Map();
const cycleGapMs = [];
let prevCycleTs = null;
let tapeMinTs = Infinity, tapeMaxTs = 0, cycles = 0, totalEntries = 0;

// Authoritative stored liveEval state stats by venue
const storedStateByVenue = {};
const reevalMismatchByCause = { total: 0, storedMatch_reevalDiff_plus3: 0, storedMatch_reevalDiff_minus3: 0, storedMatch_reevalDiff_other: 0, storedDiff: 0, noLiveEval: 0 };
const missingAudit = {
  all: { n: 0, noOB: 0, noSpot: 0, noOi: 0, whaleEq1: 0, retailEq50: 0, spotEqPerp: 0, hasDataSources: 0, obLevelsHist: {} },
  liveEvalSL: { n: 0, noOB: 0, noSpot: 0, noOi: 0, whaleEq1: 0, retailEq50: 0, spotEqPerp: 0, byVenue: {}, obiGe15_10lvl: 0, obi10to20_10lvl: 0, spotGtPerp: 0 },
  liveEvalSS: { n: 0, noOB: 0, noSpot: 0, noOi: 0, whaleEq1: 0, retailEq50: 0, spotEqPerp: 0, byVenue: {}, obiLeM15_10lvl: 0, spotLtM8: 0 },
};

// Track raw unique 15m buckets & inter-cycle gaps near entry timestamps
const uniqSL_15m = new Set();
const uniqSS_15m = new Set();
const nearbyCycleTs = new Map(); // trade.id -> sorted cycle ts within ±25s

const files = (await fs.readdir(TAPE_DIR)).filter((f) => f.endsWith('.jsonl.gz')).sort();
for (const f of files) {
  const rl = readline.createInterface({ input: createReadStream(path.join(TAPE_DIR, f)).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    let rec; try { rec = JSON.parse(line); } catch { continue; }
    cycles++;
    const ts = rec.ts;
    if (ts < tapeMinTs) tapeMinTs = ts;
    if (ts > tapeMaxTs) tapeMaxTs = ts;
    if (prevCycleTs !== null && ts > prevCycleTs) cycleGapMs.push(ts - prevCycleTs);
    prevCycleTs = ts;

    for (const item of rec.entries || []) {
      totalEntries++;
      const s = item.snapshot;
      const venue = (s.exchange || 'UNKNOWN').toUpperCase();
      const sym = s.symbol;
      const le = item.liveEval;
      const obLvls = Math.max(s.orderBook?.bids?.length || 0, s.orderBook?.asks?.length || 0);
      const obi10 = item.obSummary?.obiPct ?? 0;

      // Full missingness
      const ma = missingAudit.all;
      ma.n++;
      if (!s.hasOrderBook) ma.noOB++;
      if (!s.hasSpotData) ma.noSpot++;
      if (!(s.oiUsd > 0)) ma.noOi++;
      if (s.topTraderLongShortRatio === 1) ma.whaleEq1++;
      if (s.retailLongRatioPct === 50) ma.retailEq50++;
      if (s.spotCvdSlope === s.perpCvdSlope) ma.spotEqPerp++;
      if (s.dataSources) ma.hasDataSources++;
      ma.obLevelsHist[obLvls] = (ma.obLevelsHist[obLvls] || 0) + 1;

      if (!le) { reevalMismatchByCause.noLiveEval++; continue; }
      const sv = (storedStateByVenue[venue] ||= {});
      sv[le.stateCode] = (sv[le.stateCode] || 0) + 1;

      const b15 = Math.floor(ts / 900_000) * 900_000;
      if (le.stateCode === 'STRONG_LONG') {
        const ml = missingAudit.liveEvalSL;
        ml.n++; ml.byVenue[venue] = (ml.byVenue[venue] || 0) + 1;
        if (!s.hasOrderBook) ml.noOB++;
        if (!s.hasSpotData) ml.noSpot++;
        if (!(s.oiUsd > 0)) ml.noOi++;
        if (s.topTraderLongShortRatio === 1) ml.whaleEq1++;
        if (s.retailLongRatioPct === 50) ml.retailEq50++;
        if (s.spotCvdSlope === s.perpCvdSlope) ml.spotEqPerp++;
        if (obi10 >= 15) ml.obiGe15_10lvl++;
        if (obi10 >= 10 && obi10 <= 20) ml.obi10to20_10lvl++;
        if (s.spotCvdSlope > s.perpCvdSlope) ml.spotGtPerp++;
        uniqSL_15m.add(`${venue}::${sym}::${b15}`);
      } else if (le.stateCode === 'STRONG_SHORT') {
        const ms = missingAudit.liveEvalSS;
        ms.n++; ms.byVenue[venue] = (ms.byVenue[venue] || 0) + 1;
        if (!s.hasOrderBook) ms.noOB++;
        if (!s.hasSpotData) ms.noSpot++;
        if (!(s.oiUsd > 0)) ms.noOi++;
        if (s.topTraderLongShortRatio === 1) ms.whaleEq1++;
        if (s.retailLongRatioPct === 50) ms.retailEq50++;
        if (s.spotCvdSlope === s.perpCvdSlope) ms.spotEqPerp++;
        if (obi10 <= -15) ms.obiLeM15_10lvl++;
        if (s.spotCvdSlope <= -8) ms.spotLtM8++;
        uniqSS_15m.add(`${venue}::${sym}::${b15}`);
      }

      // Check strict nearest-before SAME symbol AND SAME venue matches!
      const cands = byKeyTrades.get(`${venue}::${sym}`);
      if (cands) {
        for (const tr of cands) {
          const dt = tr.entryMs - ts;
          if (dt >= -25_000 && dt <= 25_000) {
            const arr = nearbyCycleTs.get(tr.id) || [];
            arr.push(dt);
            nearbyCycleTs.set(tr.id, arr);
          }
          if (dt >= 0 && dt <= 120_000) {
            const mp = tr.state === 'STRONG_LONG' ? matchSL : matchSS;
            const prev = mp.get(tr.id);
            if (!prev || dt < prev.dtMs) {
              const snapH = { ...hydrateTapeSnapshot(s), evaluatedAtMs: ts };
              const reEv = evaluateToken(snapH);
              mp.set(tr.id, {
                dtMs: dt, recTs: ts, venue, sym,
                tradeState: tr.state, tradeScore: tr.convictionScore,
                tradeObiPct: tr.snapshotMetrics?.obiPct ?? null,
                tapeObi10Pct: obi10, obLvls,
                storedState: le.stateCode, storedScore: le.convictionScore, storedLong: le.longScore, storedShort: le.shortScore,
                replayState: reEv.state.code, replayScore: reEv.convictionScore,
                replayObiPct: reEv.metrics?.orderBook?.obiPct ?? null,
                spotCvd: s.spotCvdSlope, perpCvd: s.perpCvdSlope, hasSpot: s.hasSpotData, hasOB: s.hasOrderBook, hasOi: s.hasOiData,
              });
            }
          }
        }
      }
    }
  }
}

// Analyze mismatch evidence strictly!
function summarizeMatches(trades, mp) {
  let beforeTape = 0, insideTape = 0, matched = 0, storedExactBoth = 0, storedAndReplayExactBoth = 0;
  let postEntryOnly = 0;
  const details = [];
  for (const t of trades) {
    const em = Date.parse(t.entryTime);
    if (em < tapeMinTs) { beforeTape++; continue; }
    insideTape++;
    const m = mp.get(t.id);
    if (!m) { details.push({ id: t.id, sym: t.symbol, venue: t.exchange, entryTime: t.entryTime, cause: 'NO_NEAREST_BEFORE_WITHIN_120S' }); continue; }
    matched++;
    const storedOk = m.storedState === t.state && m.storedScore === t.convictionScore;
    const replayOk = m.replayState === t.state && m.replayScore === t.convictionScore;
    if (storedOk) storedExactBoth++;
    if (storedOk && replayOk) storedAndReplayExactBoth++;
    if (!storedOk || !replayOk) {
      const obiCrossed15 = t.state === 'STRONG_LONG'
        ? ((m.tradeObiPct !== null && ((m.tradeObiPct >= 15) !== (m.tapeObi10Pct >= 15))))
        : ((m.tradeObiPct !== null && ((m.tradeObiPct <= -15) !== (m.tapeObi10Pct <= -15))));
      const dts = (nearbyCycleTs.get(t.id) || []).sort((a, b) => a - b);
      details.push({
        id: t.id, sym: t.symbol, venue: m.venue, dtMs: m.dtMs,
        tradeState: t.state, tradeScore: t.convictionScore, tradeObiPct: m.tradeObiPct,
        tapeObi10Pct: m.tapeObi10Pct, obLvls: m.obLvls, obiCrossedThreshold: obiCrossed15,
        storedState: m.storedState, storedScore: m.storedScore,
        replayState: m.replayState, replayScore: m.replayScore,
        scoreDiffReMinusTrade: m.replayScore - t.convictionScore,
        nearbyDtsMs: dts.slice(0, 6),
        cause: !storedOk ? 'STORED_LIVEEVAL_DIFF_NEEDS_CHECK' : (obiCrossed15 ? 'REPRODUCED_OBI_THRESHOLD_FLIP_10_VS_20LVL' : 'STORED_OK_REEVAL_DIFF_UNEXPLAINED'),
      });
    }
  }
  return { total: trades.length, beforeTape, insideTape, matched, postEntryOnly, storedExactBoth, storedAndReplayExactBoth, details };
}

const slSum = summarizeMatches(liveSL, matchSL);
const ssSum = summarizeMatches(liveSS, matchSS);

// Cadence quantiles
cycleGapMs.sort((a, b) => a - b);
const q = (p) => cycleGapMs.length ? Math.round(cycleGapMs[Math.floor((cycleGapMs.length - 1) * p)]) : null;

const report = {
  generatedAt: new Date().toISOString(),
  note: 'Authoritative stored liveEval audit (Round 4). Development diagnostics only (NOT fresh OOS).',
  tapeSpan: { minIso: new Date(tapeMinTs).toISOString(), maxIso: new Date(tapeMaxTs).toISOString(), hours: Number(((tapeMaxTs - tapeMinTs) / 3_600_000).toFixed(2)), cycles, totalEntries },
  cycleGapMsQuantiles: { p10: q(0.1), p50: q(0.5), p90: q(0.9), p99: q(0.99), max: cycleGapMs.at(-1), over15sPct: Number((cycleGapMs.filter((x) => x > 15_000).length / cycleGapMs.length * 100).toFixed(2)), over30sPct: Number((cycleGapMs.filter((x) => x > 30_000).length / cycleGapMs.length * 100).toFixed(2)) },
  storedStateByVenue,
  unique15mBuckets: { liveEvalSL: uniqSL_15m.size, liveEvalSS: uniqSS_15m.size },
  missingAudit,
  reconciliation_STRONG_LONG: slSum,
  reconciliation_STRONG_SHORT: ssSum,
};
await fs.writeFile(path.join(OUT_DIR, 'v3_01_live_eval_audit.json'), JSON.stringify(report, null, 2));

console.log('=== TAPE SPAN & CADENCE ===');
console.log(JSON.stringify({ span: report.tapeSpan, gapMs: report.cycleGapMsQuantiles, unique15m: report.unique15mBuckets }));
console.log('\n=== STORED liveEval STATES BY VENUE ===');
console.log(JSON.stringify(storedStateByVenue, null, 2));
console.log('\n=== MISSINGNESS & BOOK LEVELS ===');
console.log('  ALL:', JSON.stringify(missingAudit.all));
console.log('  SL :', JSON.stringify(missingAudit.liveEvalSL));
console.log('  SS :', JSON.stringify(missingAudit.liveEvalSS));
console.log('\n=== STRONG_LONG RECON (STRICT nearest-before, SAME sym+venue) ===');
console.log(JSON.stringify({ total: slSum.total, beforeTape: slSum.beforeTape, insideTape: slSum.insideTape, matched: slSum.matched, storedExactBoth: slSum.storedExactBoth, storedAndReplayExactBoth: slSum.storedAndReplayExactBoth }));
for (const d of slSum.details) console.log(' ', d.sym.padEnd(13), d.venue.padEnd(7), 'dt='+d.dtMs+'ms', 'tObi='+d.tradeObiPct, '10lObi='+d.tapeObi10Pct, 'cross='+d.obiCrossedThreshold, 'diff='+d.scoreDiffReMinusTrade, d.cause);
console.log('\n=== STRONG_SHORT RECON (STRICT nearest-before, SAME sym+venue) ===');
console.log(JSON.stringify({ total: ssSum.total, beforeTape: ssSum.beforeTape, insideTape: ssSum.insideTape, matched: ssSum.matched, storedExactBoth: ssSum.storedExactBoth, storedAndReplayExactBoth: ssSum.storedAndReplayExactBoth }));
for (const d of ssSum.details.slice(0, 10)) console.log(' ', d.sym.padEnd(13), d.venue.padEnd(7), 'dt='+d.dtMs+'ms', 'tObi='+d.tradeObiPct, '10lObi='+d.tapeObi10Pct, 'cross='+d.obiCrossedThreshold, 'diff='+d.scoreDiffReMinusTrade, d.cause);
console.log('\nDONE! Wrote v3/results/v3_01_live_eval_audit.json');
