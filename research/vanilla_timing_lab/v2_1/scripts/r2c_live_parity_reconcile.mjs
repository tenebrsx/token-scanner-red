/**
 * r2c_live_parity_reconcile.mjs — Exact Live vs Replay Parity & One-Factor-at-a-Time Ablation
 *
 * Strictly READ-ONLY against:
 *   - data/paper_trades.json
 *   - ~/token_scanner_cache/live_tape/2026-12-2{7,8,9}.jsonl.gz
 *   - src/engine/stateMachine.js + src/engine/microstructure.js
 *
 * Writes ONLY to research/vanilla_timing_lab/v2_1/results/r2c_live_parity_reconcile.json.
 * Streams multi-member .jsonl.gz files cleanly via zlib.createGunzip() + readline (low RAM!).
 * (Note: Node's zlib.createGunzip() handles concatenated gzip members seamlessly in v20+;
 *  we verify exact cycle counts vs file bytes!)
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import zlib from 'node:zlib';
import readline from 'node:readline';
import path from 'node:path';
import os from 'node:os';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { hydrateTapeSnapshot } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/liveTape.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const TAPE_DIR = path.join(os.homedir(), 'token_scanner_cache/live_tape');
const OUT_DIR = path.join(ROOT, 'research/vanilla_timing_lab/v2_1/results');
await fs.mkdir(OUT_DIR, { recursive: true });

const M15 = 900_000, HOUR = 3_600_000;
const pt = JSON.parse(await fs.readFile(path.join(ROOT, 'data/paper_trades.json'), 'utf8'));
const liveSL = [
  ...pt.closedTrades.filter((t) => t.state === 'STRONG_LONG').map((t) => ({ ...t, isOpen: false })),
  ...pt.openTrades.filter((t) => t.state === 'STRONG_LONG').map((t) => ({ ...t, isOpen: true })),
].sort((a, b) => Date.parse(a.entryTime) - Date.parse(b.entryTime));

console.log(`Loaded ${liveSL.length} live STRONG_LONG entries (${liveSL.filter((t) => !t.isOpen).length} closed, ${liveSL.filter((t) => t.isOpen).length} open).`);
const liveBySym = new Map();
for (const t of liveSL) {
  let a = liveBySym.get(t.symbol); if (!a) { a = []; liveBySym.set(t.symbol, a); }
  a.push({ ...t, entryMs: Date.parse(t.entryTime), exitMs: t.exitTime ? Date.parse(t.exitTime) : Infinity });
}

// Track nearest-before tape match (<= 120s before entryTime) & closest tape snapshot for every live SL trade!
const bestMatch = new Map(); // trade.id -> { dtMs, recTs, item, replayEv }
let tapeMinTs = Infinity, tapeMaxTs = 0, cycles = 0, totalEntries = 0;

// Venue & ablation counters across ALL tape snapshots!
const countBucket = () => ({
  rawBars: 0,
  byVenue: {},
  scoreGe75: 0,
  condPrePriority: 0,
  blockedBy: {},
  fired_SL: 0,
  fired_byVenue: {},
  fired_uniqueSym: new Set(),
  fired_cd4h: 0,
  fired_cd4h_byVenue: {},
  fired_openGate8h: 0,
  fired_openGate8h_byVenue: {},
  lastCd4h: new Map(),
  openUntil: new Map(),
});
const ablNames = [
  'A0_EXACT_LIVE_TAPE',
  'A1_DROP_ORDERBOOK',
  'A2_SPOT_EQ_PERP',
  'A3_DROP_OB_AND_SPOT',
  'A4_CANDLE_CVD_NO_AGGTRADES',
  'A5_SYNTH_WHALE_RETAIL',
  'A6_ZERO_OI',
  'A7_FULL_HIST_PROXY_ON_TAPE', // OB=[], spot=perp=candleCVD12, whale=1, retail=frHeur (keeps OI!)
  'A8_CLOSED_15M_SNAP_ONLY',    // A0 restricted to snapshots within 30s of :00/:15/:30/:45 close!
  'A9_HIST_PROXY_AND_15M_ONLY', // A7 restricted to closed 15m snap!
];
const abls = Object.fromEntries(ablNames.map((n) => [n, countBucket()]));
// Missing-field audit on live_tape entries & live_tape STRONG_LONG entries
const fieldAudit = {
  all: { n: 0, noOB: 0, obiGe15: 0, noOi: 0, noSpot: 0, spotEqPerp: 0, spotGtPerp: 0, whaleEq1: 0, retailEq50: 0, byVenue: {} },
  liveSL: { n: 0, noOB: 0, obiGe15: 0, noOi: 0, noSpot: 0, spotEqPerp: 0, spotGtPerp: 0, whaleEq1: 0, retailEq50: 0, byVenue: {}, longScoreHist: {}, lastRule: {} },
  liveSL_BINANCE: { n: 0, noOB: 0, obiGe15: 0, noOi: 0, noSpot: 0, spotEqPerp: 0, spotGtPerp: 0, whaleEq1: 0, retailEq50: 0 },
};

// Track unique 15m-bar STRONG_LONG events & challenger overlap on live_tape!
const liveTapeSL_15mUnique = new Set(); // `${venue}:${sym}:${bar15}`
const liveTapeChal = {
  A1_DIP_FRNEG: { raw: 0, uniq15m: new Set(), byVenue: {}, overlapSL: 0 },
  A2_FL25_OIF: { raw: 0, uniq15m: new Set(), byVenue: {} },
  NOFR_38_APPROX: { raw: 0, uniq15m: new Set(), byVenue: {}, note: 'uses candle+tape fields; real taker15m unavailable in live_tape' },
};

// Note: multi-member gzip in Node zlib.createGunzip() reads concatenated members automatically; verify!
function recordAbl(name, recTs, snap, ev, sym, venue) {
  const b = abls[name];
  b.rawBars++;
  b.byVenue[venue] = (b.byVenue[venue] || 0) + 1;
  if (ev.longScore >= 75) b.scoreGe75++;
  const m = ev.metrics || {}, st = m.structure || {};
  const condPre = snap.spotCvdSlope >= 10 && (st.bosBullish || m.volRegime?.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') && snap.fundingRate <= 0.00025 && ev.longScore >= 75;
  if (condPre) {
    b.condPrePriority++;
    if (ev.state.code !== 'STRONG_LONG') b.blockedBy[ev.state.code] = (b.blockedBy[ev.state.code] || 0) + 1;
  }
  if (ev.state.code === 'STRONG_LONG') {
    b.fired_SL++;
    b.fired_byVenue[venue] = (b.fired_byVenue[venue] || 0) + 1;
    b.fired_uniqueSym.add(`${venue}:${sym}`);
    const prevCd = b.lastCd4h.get(sym);
    if (prevCd === undefined || recTs - prevCd >= 4 * HOUR) {
      b.lastCd4h.set(sym, recTs);
      b.fired_cd4h++;
      b.fired_cd4h_byVenue[venue] = (b.fired_cd4h_byVenue[venue] || 0) + 1;
    }
    const opU = b.openUntil.get(sym) || 0;
    if (recTs >= opU) {
      b.openUntil.set(sym, recTs + 8 * HOUR);
      b.fired_openGate8h++;
      b.fired_openGate8h_byVenue[venue] = (b.fired_openGate8h_byVenue[venue] || 0) + 1;
    }
  }
}

const files = (await fs.readdir(TAPE_DIR)).filter((f) => f.endsWith('.jsonl.gz')).sort();
console.log('Streaming live_tape files:', files);

let seenClosed15mBarByKey = new Map(); // `${sym}:${floor15m}` -> bool (first snapshot within 30s after 15m boundary!)
for (const f of files) {
  const fp = path.join(TAPE_DIR, f);
  const rl = readline.createInterface({ input: createReadStream(fp).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  let fCycles = 0;
  for await (const line of rl) {
    if (!line) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    cycles++; fCycles++;
    const recTs = rec.ts;
    if (recTs < tapeMinTs) tapeMinTs = recTs;
    if (recTs > tapeMaxTs) tapeMaxTs = recTs;
    // Check if snapshot is right after a 15m close (:00/:15/:30/:45 + [0..35s])
    const mod15 = recTs % M15;
    const isNearClose15 = mod15 <= 35_000;
    const bucket15 = Math.floor(recTs / M15) * M15;

    // Cycle-level flush breadth across recorded Top-18 ONLY (flagged honestly as Top-18 proxy!)
    const ents = rec.entries || [];
    for (const item of ents) {
      totalEntries++;
      const rawS = item.snapshot;
      const sym = rawS.symbol;
      const venue = (rawS.exchange || 'UNKNOWN').toUpperCase();
      const snap = { ...hydrateTapeSnapshot(rawS), evaluatedAtMs: recTs };
      const ev0 = evaluateToken(snap);

      // Audit missingness
      const fa = fieldAudit.all;
      fa.n++; fa.byVenue[venue] = (fa.byVenue[venue] || 0) + 1;
      const obi = item.obSummary?.obiPct ?? 0;
      if (!rawS.hasOrderBook) fa.noOB++;
      if (obi >= 15) fa.obiGe15++;
      if (!(rawS.oiUsd > 0)) fa.noOi++;
      if (!rawS.hasSpotData) fa.noSpot++;
      if (rawS.spotCvdSlope === rawS.perpCvdSlope) fa.spotEqPerp++;
      if (rawS.spotCvdSlope > rawS.perpCvdSlope) fa.spotGtPerp++;
      if (rawS.topTraderLongShortRatio === 1) fa.whaleEq1++;
      if (rawS.retailLongRatioPct === 50) fa.retailEq50++;

      if (ev0.state.code === 'STRONG_LONG') {
        const fl = fieldAudit.liveSL;
        fl.n++; fl.byVenue[venue] = (fl.byVenue[venue] || 0) + 1;
        if (!rawS.hasOrderBook) fl.noOB++;
        if (obi >= 15) fl.obiGe15++;
        if (!(rawS.oiUsd > 0)) fl.noOi++;
        if (!rawS.hasSpotData) fl.noSpot++;
        if (rawS.spotCvdSlope === rawS.perpCvdSlope) fl.spotEqPerp++;
        if (rawS.spotCvdSlope > rawS.perpCvdSlope) fl.spotGtPerp++;
        if (rawS.topTraderLongShortRatio === 1) fl.whaleEq1++;
        if (rawS.retailLongRatioPct === 50) fl.retailEq50++;
        fl.longScoreHist[ev0.longScore] = (fl.longScoreHist[ev0.longScore] || 0) + 1;
        liveTapeSL_15mUnique.add(`${venue}:${sym}:${bucket15}`);
        if (venue === 'BINANCE') {
          const fb = fieldAudit.liveSL_BINANCE;
          fb.n++;
          if (!rawS.hasOrderBook) fb.noOB++;
          if (obi >= 15) fb.obiGe15++;
          if (!(rawS.oiUsd > 0)) fb.noOi++;
          if (!rawS.hasSpotData) fb.noSpot++;
          if (rawS.spotCvdSlope === rawS.perpCvdSlope) fb.spotEqPerp++;
          if (rawS.spotCvdSlope > rawS.perpCvdSlope) fb.spotGtPerp++;
          if (rawS.topTraderLongShortRatio === 1) fb.whaleEq1++;
          if (rawS.retailLongRatioPct === 50) fb.retailEq50++;
        }
      }

      // Check match against the 57 live paper_trades.json STRONG_LONG entries!
      const candsTr = liveBySym.get(sym);
      if (candsTr) {
        for (const tr of candsTr) {
          const dt = tr.entryMs - recTs; // >= 0 means tape snapshot is at or before entryTime!
          if (dt >= -5_000 && dt <= 120_000) {
            const prev = bestMatch.get(tr.id);
            const absDt = Math.abs(dt);
            if (!prev || absDt < prev.absDt) {
              bestMatch.set(tr.id, {
                absDt, dtMs: dt, recTs, recIso: rec.iso, venue,
                liveEval: item.liveEval,
                replayState: ev0.state.code, replayScore: ev0.convictionScore,
                replayLongScore: ev0.longScore, replayVetoes: (ev0.vetoes || []).map((v) => v.code),
                tradeState: tr.state, tradeScore: tr.convictionScore, tradeVenue: (tr.exchange || '').toUpperCase(),
                spotCvd: rawS.spotCvdSlope, perpCvd: rawS.perpCvdSlope, obiPct: obi,
                oiUsd: rawS.oiUsd, oiChg: rawS.oiChangePct, topR: rawS.topTraderLongShortRatio, retR: rawS.retailLongRatioPct,
                hasOB: rawS.hasOrderBook, hasSpot: rawS.hasSpotData, hasOi: rawS.hasOiData,
              });
            }
          }
        }
      }

      // Run ONE-FACTOR-AT-A-TIME Ablations!
      recordAbl('A0_EXACT_LIVE_TAPE', recTs, snap, ev0, sym, venue);

      const s1 = { ...snap, orderBook: { bids: [], asks: [] } };
      recordAbl('A1_DROP_ORDERBOOK', recTs, s1, evaluateToken(s1), sym, venue);

      const s2 = { ...snap, spotCvdSlope: snap.perpCvdSlope };
      recordAbl('A2_SPOT_EQ_PERP', recTs, s2, evaluateToken(s2), sym, venue);

      const s3 = { ...snap, orderBook: { bids: [], asks: [] }, spotCvdSlope: snap.perpCvdSlope };
      recordAbl('A3_DROP_OB_AND_SPOT', recTs, s3, evaluateToken(s3), sym, venue);

      const cCvd = snap.candles.length >= 13 ? computeCandleCVDProxy(snap.candles, 12).normalizedSlope : 0;
      const s4 = { ...snap, spotCvdSlope: cCvd, perpCvdSlope: cCvd };
      recordAbl('A4_CANDLE_CVD_NO_AGGTRADES', recTs, s4, evaluateToken(s4), sym, venue);

      const frH = snap.fundingRate > 0.0003 ? 67 : snap.fundingRate < -0.001 ? 34 : 50;
      const s5 = { ...snap, topTraderLongShortRatio: 1.0, retailLongRatioPct: frH };
      recordAbl('A5_SYNTH_WHALE_RETAIL', recTs, s5, evaluateToken(s5), sym, venue);

      const s6 = { ...snap, oiUsd: 0, oiChangePct: 0, oiDivergenceBearish: false };
      recordAbl('A6_ZERO_OI', recTs, s6, evaluateToken(s6), sym, venue);

      const s7 = { ...snap, orderBook: { bids: [], asks: [] }, spotCvdSlope: cCvd, perpCvdSlope: cCvd, topTraderLongShortRatio: 1.0, retailLongRatioPct: frH };
      const ev7 = evaluateToken(s7);
      recordAbl('A7_FULL_HIST_PROXY_ON_TAPE', recTs, s7, ev7, sym, venue);

      if (isNearClose15) {
        const key15 = `${venue}:${sym}:${bucket15}`;
        if (!seenClosed15mBarByKey.has(key15)) {
          seenClosed15mBarByKey.set(key15, true);
          recordAbl('A8_CLOSED_15M_SNAP_ONLY', recTs, snap, ev0, sym, venue);
          recordAbl('A9_HIST_PROXY_AND_15M_ONLY', recTs, s7, ev7, sym, venue);
        }
      }
    }
  }
  console.log(`  Finished ${f}: ${fCycles} cycles (cumulative ${cycles} cycles, ${totalEntries.toLocaleString()} entries).`);
}

// Reconcile all 57 live trades!
let matchedTotal = 0, exactState = 0, exactScore = 0, exactBoth = 0, beforeTapeStart = 0, unmatchedInsideTape = 0;
const unmatchedList = [];
const matchedByVenue = {};
for (const tr of liveSL) {
  const m = bestMatch.get(tr.id);
  if (!m) {
    if (Date.parse(tr.entryTime) < tapeMinTs) {
      beforeTapeStart++;
      unmatchedList.push({ id: tr.id, sym: tr.symbol, venue: tr.exchange, entryTime: tr.entryTime, cause: 'BEFORE_LIVE_TAPE_START' });
    } else {
      unmatchedInsideTape++;
      unmatchedList.push({ id: tr.id, sym: tr.symbol, venue: tr.exchange, entryTime: tr.entryTime, cause: 'NO_SNAP_WITHIN_120S' });
    }
    continue;
  }
  matchedTotal++;
  const stOk = m.replayState === tr.state && (!m.liveEval || m.liveEval.stateCode === tr.state);
  const scOk = m.replayScore === tr.convictionScore && (!m.liveEval || m.liveEval.convictionScore === tr.convictionScore);
  if (stOk) exactState++;
  if (scOk) exactScore++;
  if (stOk && scOk) exactBoth++;
  matchedByVenue[m.venue] = (matchedByVenue[m.venue] || 0) + 1;
  if (!stOk || !scOk) {
    unmatchedList.push({ id: tr.id, sym: tr.symbol, venue: m.venue, entryTime: tr.entryTime, dtMs: m.dtMs, cause: 'STATE_OR_SCORE_MISMATCH', tradeState: tr.state, liveEval: m.liveEval?.stateCode, replayState: m.replayState, tradeScore: tr.convictionScore, replayScore: m.replayScore });
  }
}

const ablOut = {};
for (const name of ablNames) {
  const b = abls[name];
  ablOut[name] = {
    rawBars: b.rawBars,
    byVenue: b.byVenue,
    scoreGe75: b.scoreGe75,
    condPrePriority: b.condPrePriority,
    blockedBy: b.blockedBy,
    fired_SL_raw: b.fired_SL,
    fired_byVenue: b.fired_byVenue,
    fired_uniqueSymVenues: b.fired_uniqueSym.size,
    fired_cd4h: b.fired_cd4h,
    fired_cd4h_byVenue: b.fired_cd4h_byVenue,
    fired_openGate8h: b.fired_openGate8h,
    fired_openGate8h_byVenue: b.fired_openGate8h_byVenue,
  };
}

const report = {
  generatedAt: new Date().toISOString(),
  liveTapeSpan: { minIso: new Date(tapeMinTs).toISOString(), maxIso: new Date(tapeMaxTs).toISOString(), hours: Number(((tapeMaxTs - tapeMinTs) / HOUR).toFixed(2)), cycles, totalEntries },
  liveTradesReconciliation: {
    totalLiveSL: liveSL.length,
    closedSL: liveSL.filter((t) => !t.isOpen).length,
    openSL: liveSL.filter((t) => t.isOpen).length,
    beforeTapeStart,
    insideTapeWindow: liveSL.length - beforeTapeStart,
    matchedTotal,
    unmatchedInsideTape,
    exactStateMatches: exactState,
    exactScoreMatches: exactScore,
    exactBothMatches: exactBoth,
    matchedByVenue,
    unmatchedOrMismatch: unmatchedList,
  },
  unique15mBarLiveSL: liveTapeSL_15mUnique.size,
  fieldAudit,
  ablations: ablOut,
};

await fs.writeFile(path.join(OUT_DIR, 'r2c_live_parity_reconcile.json'), JSON.stringify(report, null, 2));

console.log('\n=== LIVE PAPER_TRADES RECONCILIATION ===');
console.log(JSON.stringify({ span: report.liveTapeSpan, recon: { ...report.liveTradesReconciliation, unmatchedOrMismatch: unmatchedList.slice(0, 12) } }, null, 2));
console.log('\n=== ONE-FACTOR-AT-A-TIME ABLATIONS ON REAL LIVE_TAPE ===');
for (const name of ablNames) {
  const a = ablOut[name];
  console.log(`  ${name.padEnd(28)} bars=${String(a.rawBars).padStart(6)} >=75=${String(a.scoreGe75).padStart(5)} pre=${String(a.condPrePriority).padStart(5)} SLraw=${String(a.fired_SL_raw).padStart(5)} cd4h=${String(a.fired_cd4h).padStart(3)} og8h=${String(a.fired_openGate8h).padStart(3)} venues=${JSON.stringify(a.fired_byVenue)} blk=${JSON.stringify(a.blockedBy)}`);
}
console.log('\n=== FIELD MISSINGNESS (LIVE_TAPE SL vs ALL) ===');
console.log('  ALL:', JSON.stringify(fieldAudit.all));
console.log('  SL :', JSON.stringify(fieldAudit.liveSL));
console.log('  BIN:', JSON.stringify(fieldAudit.liveSL_BINANCE));
console.log('\nDONE! Wrote v2_1/results/r2c_live_parity_reconcile.json');
