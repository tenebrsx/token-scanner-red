/**
 * exec_comparator_v4.mjs — Isolated Execution Venue Comparator (Round 5)
 *
 * Strictly SEPARATED from signal superiority results!
 * Compares legacy Binance sync vs the actual entry venue on IDENTICAL fixed entries,
 * stop-loss, TP1, TP2, and exit window:
 *   - Strict full closed 1m bars ONLY: barOpenTs >= ceil(entryTime/M1)*M1
 *     AND barCloseTs = barOpenTs + M1 <= floor(exitTime/M1)*M1.
 *   - Exact 1m contiguity check: ANY missing minute inside the strict window -> CENSORED_GAP!
 *   - Same-bar STOP-FIRST (SL checked before TP2 and TP1).
 *   - Adverse GAP-THROUGH fill: LONG min(open, sl), SHORT max(open, sl).
 *   - Explicitly separates CLEAN_COMPARABLE, AMBIGUOUS_BOUNDARY_BAR, CENSORED_GAP,
 *     MISSING_ENTRY_VENUE_DATA, MISSING_LEGACY_DATA, and UNIT_MISMATCH.
 *   - ZERO retrospective rewriting of Wallet A! ZERO network calls!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const M1 = 60_000;
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));

export function replayStrictContiguous1m(bars, trade, { feeRtPct = 0.40 } = {}) {
  if (!Array.isArray(bars)) return { status: 'MISSING_DATA', nStrictBars: 0, missingMinutes: null, reason: null, fillPx: null, netPct: null, boundaryAmbiguous: false };
  const eMs = typeof trade.entryTime === 'number' ? trade.entryTime : Date.parse(trade.entryTime);
  const xMs = typeof trade.exitTime === 'number' ? trade.exitTime : Date.parse(trade.exitTime);
  const firstFullOpen = Math.ceil(eMs / M1) * M1;
  const lastFullClose = Math.floor(xMs / M1) * M1;
  const expectedBars = lastFullClose > firstFullOpen ? Math.round((lastFullClose - firstFullOpen) / M1) : 0;

  const sorted = [...bars]
    .map((b) => (Array.isArray(b) ? { t: +b[0], o: +b[1], h: +b[2], l: +b[3], c: +b[4] } : { t: +b.bar1mOpenTs, o: +b.open, h: +b.high, l: +b.low, c: +b.close }))
    .filter((b) => Number.isFinite(b.t) && b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0)
    .sort((a, b) => a.t - b.t);
  const dedup = [];
  for (const b of sorted) if (!dedup.length || dedup.at(-1).t !== b.t) dedup.push(b);

  const strict = dedup.filter((b) => b.t >= firstFullOpen && b.t + M1 <= lastFullClose);
  const isL = trade.direction !== 'SHORT';
  const origSl = Number(trade.initialStopLoss || trade.stopLoss);
  const entryPx = Number(trade.entryPrice);
  const tp1 = Number(trade.tp1 || 0);
  const tp2 = Number(trade.tp2 || 0);
  const entryBoundBar = dedup.find((b) => b.t < eMs && b.t + M1 > eMs) || null;
  const exitBoundBar = dedup.find((b) => b.t < xMs && b.t + M1 > xMs) || null;
  const touches = (b, slPx) => b && ((isL ? b.l <= slPx : b.h >= slPx) || (tp1 > 0 && (isL ? b.h >= tp1 : b.l <= tp1)) || (tp2 > 0 && (isL ? b.h >= tp2 : b.l <= tp2)));

  // Strict contiguity check across expected window [firstFullOpen, lastFullClose - M1]
  const barSet = new Set(strict.map((b) => b.t));
  let missingMinutes = 0;
  for (let t = firstFullOpen; t < lastFullClose; t += M1) {
    if (!barSet.has(t)) missingMinutes++;
  }
  if (expectedBars === 0) {
    return { status: 'NO_STRICT_FULL_BARS', nStrictBars: 0, expectedBars, missingMinutes, reason: null, fillPx: null, netPct: null, boundaryAmbiguous: Boolean(touches(entryBoundBar, origSl) || touches(exitBoundBar, origSl)) };
  }
  if (missingMinutes > 0) {
    return { status: 'CENSORED_GAP', nStrictBars: strict.length, expectedBars, missingMinutes, reason: 'CENSORED_GAP', fillPx: null, netPct: null, boundaryAmbiguous: false };
  }

  let sl = origSl, tp1Filled = false, reason = 'OPEN_AT_WINDOW_END', fillPx = strict.at(-1).c;
  for (const b of strict) {
    // 1. SAME-BAR STOP-FIRST + ADVERSE GAP-THROUGH!
    if (isL ? b.l <= sl : b.h >= sl) {
      reason = tp1Filled ? 'BE_STOP' : 'HARD_SL';
      fillPx = isL ? Math.min(b.o, sl) : Math.max(b.o, sl);
      break;
    }
    // 2. TP2
    if (tp2 > 0 && (isL ? b.h >= tp2 : b.l <= tp2)) {
      reason = 'TP2_HIT';
      fillPx = tp2;
      break;
    }
    // 3. TP1 (scale 50%, SL -> BE)
    if (!tp1Filled && tp1 > 0 && (isL ? b.h >= tp1 : b.l <= tp1)) {
      tp1Filled = true;
      sl = entryPx;
    }
  }
  const leg2 = ((isL ? fillPx - entryPx : entryPx - fillPx) / entryPx) * 100;
  const leg1 = tp1Filled && tp1 > 0 ? ((isL ? tp1 - entryPx : entryPx - tp1) / entryPx) * 100 : 0;
  const grossPct = tp1Filled ? 0.5 * leg1 + 0.5 * leg2 : leg2;
  const boundaryAmbiguous = Boolean(touches(entryBoundBar, origSl) || (reason === 'OPEN_AT_WINDOW_END' && touches(exitBoundBar, sl)));

  return {
    status: 'OK',
    nStrictBars: strict.length, expectedBars, missingMinutes: 0,
    reason, fillPx: +fillPx.toPrecision(8), tp1Filled,
    grossPct: r3(grossPct), netPct: r3(grossPct - feeRtPct),
    boundaryAmbiguous,
  };
}

export function compareExecutionVenues(trade, entryVenueBars, legacyBinanceBars, { feeRtPct = 0.40 } = {}) {
  const venue = (trade.exchange || 'UNKNOWN').toUpperCase();
  if (!Array.isArray(entryVenueBars) || !entryVenueBars.length) {
    return { tradeId: trade.id, sym: trade.symbol, tradeVenue: venue, classification: 'MISSING_ENTRY_VENUE_DATA', sv: null, bn: null };
  }
  if (!Array.isArray(legacyBinanceBars) || !legacyBinanceBars.length) {
    return { tradeId: trade.id, sym: trade.symbol, tradeVenue: venue, classification: 'MISSING_LEGACY_DATA', sv: null, bn: null };
  }
  // Unit check via overlapping minute closes
  const bm = new Map(legacyBinanceBars.map((b) => [Array.isArray(b) ? +b[0] : +b.bar1mOpenTs, Array.isArray(b) ? +b[4] : +b.close]));
  const ratios = entryVenueBars
    .map((b) => { const t = Array.isArray(b) ? +b[0] : +b.bar1mOpenTs; const c = Array.isArray(b) ? +b[4] : +b.close; return bm.has(t) && bm.get(t) > 0 ? c / bm.get(t) : null; })
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const medRatio = ratios.length ? ratios[ratios.length >> 1] : null;
  if (medRatio !== null && (medRatio < 0.8 || medRatio > 1.2)) {
    return { tradeId: trade.id, sym: trade.symbol, tradeVenue: venue, classification: 'UNIT_MISMATCH', medRatio: r3(medRatio), sv: null, bn: null };
  }

  const sv = replayStrictContiguous1m(entryVenueBars, trade, { feeRtPct });
  const bn = replayStrictContiguous1m(legacyBinanceBars, trade, { feeRtPct });
  let classification = 'CLEAN_COMPARABLE';
  if (sv.status === 'CENSORED_GAP' || bn.status === 'CENSORED_GAP') classification = 'CENSORED_GAP';
  else if (sv.status !== 'OK' || bn.status !== 'OK') classification = 'NO_STRICT_FULL_BARS';
  else if (sv.boundaryAmbiguous || bn.boundaryAmbiguous) classification = 'AMBIGUOUS_BOUNDARY_BAR';

  return {
    tradeId: trade.id, sym: trade.symbol, state: trade.state, tradeVenue: venue,
    classification,
    medRatio: r3(medRatio),
    sv, bn,
    reasonDiff: classification === 'CLEAN_COMPARABLE' ? sv.reason !== bn.reason : null,
    netPctDeltaSvMinusBn: classification === 'CLEAN_COMPARABLE' ? r3(sv.netPct - bn.netPct) : null,
  };
}

export async function runRawJsonlComparison(rawJsonlFp, snapshotFp, { feeRtPct = 0.40 } = {}) {
  const snap = JSON.parse(await fs.readFile(snapshotFp, 'utf8'));
  const tradeById = new Map(snap.closedTrades.map((t) => [t.id, t]));
  const lines = (await fs.readFile(rawJsonlFp, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
  const rows = [];
  for (const r of lines) {
    const t = tradeById.get(r.tradeId);
    if (!t) continue;
    rows.push(compareExecutionVenues(t, r.sv?.ok ? r.sv.bars : null, r.bn?.ok ? r.bn.bars : null, { feeRtPct }));
  }
  const counts = {};
  for (const r of rows) counts[r.classification] = (counts[r.classification] || 0) + 1;
  const clean = rows.filter((r) => r.classification === 'CLEAN_COMPARABLE');
  const diffs = clean.filter((r) => r.reasonDiff);
  return {
    generatedAt: new Date().toISOString(),
    note: 'ISOLATED_EXECUTION_COMPARATOR_NO_RETROSPECTIVE_WALLET_REWRITE',
    totalNonBinanceTrades: rows.length,
    counts,
    cleanComparable: clean.length,
    cleanReasonDiffs: diffs.length,
    cleanDivergences: diffs,
    meanNetPctDeltaSvMinusBn: clean.length ? r3(clean.reduce((s, r) => s + r.netPctDeltaSvMinusBn, 0) / clean.length) : null,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
  const rawFp = get('--raw-jsonl', path.resolve(__dirname, '../v3_3/audit/raw_venue_1m_bars.jsonl'));
  const snapFp = get('--snapshot', path.resolve(__dirname, '../v3_2/audit/frozen_paper_trades_snapshot.json'));
  const out = await runRawJsonlComparison(rawFp, snapFp);
  console.log(JSON.stringify(out, null, 2));
}
