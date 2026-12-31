/**
 * test_collector_v2_1.mjs — Strict Deterministic Fixtures for Round 2B Audit Fixes (1..5)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  verifyFrozenIntegrity,
  firstExecutableMinuteTs,
  stepPositionContiguous1m,
  reconcileFundingEvents,
  evaluateAllArmsOnClosedBar,
  ensureBooks,
  bookTryOpen,
  updateBookMtm,
  saveStateAndFlushOutbox,
} from './forward_shadow_collector_v2_1.mjs';
import { M1, M15, HOUR, closedPriorHourTs } from '../../v2/v2_harness.mjs';

await verifyFrozenIntegrity();
console.log('  PASS  F0: Frozen manifest SHA-256 verification passed');

// F1: Wall-time 11:00:43.225Z => earliest executable full 1m open = 11:01:00.000Z!
const obs43 = Date.UTC(2026, 11, 29, 11, 0, 43, 225);
const exp101 = Date.UTC(2026, 11, 29, 11, 1, 0, 0);
assert.equal(firstExecutableMinuteTs(obs43), exp101);
assert.equal(firstExecutableMinuteTs(exp101), exp101); // exact boundary stays at 11:01:00
assert.equal(firstExecutableMinuteTs(exp101 + 1), exp101 + M1); // 1ms late => 11:02:00!
console.log('  PASS  F1: 11:00:43.225Z => 11:01:00.000Z earliest executable open (never retroactive!)');

// F2a: Contiguous 1m missing middle wick triggers CENSORED_GAP (never skips!)
const T0 = Date.UTC(2026, 11, 29, 11, 1, 0);
const posGap = { execTs: T0, nextExpectedMinTs: T0, entryFillPx: null, stopPx: null, qty: null, maePct: 0, mfePct: 0 };
const barsWithGap = [
  [T0, 100, 101, 99, 100],
  [T0, 100, 101, 99, 100], // duplicate row — must dedupe cleanly!
  [T0 + 2 * M1, 100, 101, 99, 100], // MISSING T0 + 1*M1!
];
const resGap = stepPositionContiguous1m(posGap, barsWithGap, T0 + 10 * M1);
assert.equal(resGap.done, true);
assert.equal(resGap.censored, true);
assert.equal(posGap.status, 'CENSORED_GAP');
assert.equal(posGap.gapAtTs, T0 + M1);
console.log('  PASS  F2a: Missing middle 1m bar => CENSORED_GAP (duplicate row deduped)');

// F2b: 60+ minute contiguous backlog catches SL inside minute 75 cleanly without losing bar!
const pos75 = { execTs: T0, nextExpectedMinTs: T0, entryFillPx: null, stopPx: null, qty: null, maePct: 0, mfePct: 0 };
const backlog = [];
for (let m = 0; m < 85; m++) {
  const lo = m === 75 ? 80 : 99;
  backlog.push([T0 + m * M1, 100, 101, lo, 100]);
}
const res75 = stepPositionContiguous1m(pos75, backlog, T0 + 90 * M1);
assert.equal(res75.done, true);
assert.equal(pos75.status, 'CLOSED');
assert.equal(pos75.reason, 'SL');
assert.equal(pos75.exitTs, T0 + 76 * M1);
console.log('  PASS  F2b: 85-minute backlog triggers exact SL at minute 75 (no 60m cap skip!)');

// F3: Funding reconciliation — dedupe, missing mark NEVER substitutes entryFillPx, empty interval check!
const fStart = Date.UTC(2026, 11, 29, 1, 0);
const fEnd = Date.UTC(2026, 11, 29, 17, 0); // expects 08:00 & 16:00 (2 settlements at 8h interval!)
const rawDup = [
  { fundingTime: Date.UTC(2026, 11, 29, 8, 0), fundingRate: -0.001, markPrice: 100 },
  { fundingTime: Date.UTC(2026, 11, 29, 8, 0), fundingRate: -0.001, markPrice: 100 }, // dup!
  { fundingTime: Date.UTC(2026, 11, 29, 16, 0), fundingRate: -0.002, markPrice: 0 },  // missing mark!
];
const fRec = reconcileFundingEvents({ rawEvents: rawDup, mark1mLookup: new Map(), execTs: fStart, exitTs: fEnd, qty: 0.01, intervalHours: 8, fundingObservedAtTs: fEnd + 5000 });
assert.equal(fRec.observedCount, 2);
assert.equal(fRec.expectedCount, 2);
assert.equal(fRec.missingMarkCount, 1);
assert.equal(fRec.fundingStatus, 'PARTIAL_MISSING_MARK');
assert.equal(fRec.completeVerified, false);
assert.equal(fRec.verifiedFundingPct, null);
assert.equal(fRec.events[0].markSrc, 'EXCHANGE_FUNDING_MARK');
assert.equal(fRec.events[1].markSrc, 'MISSING_MARK');
// Empty response inside 8h window => UNVERIFIED_EMPTY_FUNDING, NOT NO_SETTLE_IN_HOLD!
const fEmpty = reconcileFundingEvents({ rawEvents: [], execTs: fStart, exitTs: fEnd, qty: 0.01, intervalHours: 8, fundingObservedAtTs: fEnd });
assert.equal(fEmpty.fundingStatus, 'UNVERIFIED_EMPTY_FUNDING');
// Empty response with zero expected boundaries (10:00 -> 14:00 at 8h) => VERIFIED_ZERO_SETTLEMENTS!
const fZero = reconcileFundingEvents({ rawEvents: [], execTs: Date.UTC(2026, 11, 29, 10, 0), exitTs: Date.UTC(2026, 11, 29, 14, 0), qty: 0.01, intervalHours: 8, fundingObservedAtTs: fEnd });
assert.equal(fZero.fundingStatus, 'VERIFIED_ZERO_SETTLEMENTS');
console.log('  PASS  F3: Funding dedupe, per-event provenance, missing mark honesty, empty interval reconciliation');

// F4: Partial breadth fails closed; missing OI blocks CHAL_2/CHAL_4 while still allowing OI-free CHAL_1!
const B0 = Date.UTC(2026, 5, 1, 12, 0);
const bars15 = [];
for (let i = 0; i <= 100; i++) {
  const px = i < 95 ? 100 : i < 100 ? 92 : 82;
  const lo = i === 100 ? 79 : px - 0.5;
  const hi = i === 100 ? 82.2 : px + 0.5;
  bars15.push([B0 + i * M15, px, hi, lo, px, 1000, px * 1000, i === 100 ? 700 : 400]);
}
const bClose = bars15[100][0] + M15;
const oPart = evaluateAllArmsOnClosedBar({
  sym: 'TUSDT', bars15, barCloseTs: bClose, fr: -0.0005, prevFr: -0.0001, oiMap: null,
  topPosMap: null, globalAcctMap: null, btc24: -3.5, flPct: 45, grBrPct: 12,
  breadthComplete: false, inScan18: true, qv24: 5e7, observedWallTs: bClose + 43_225,
});
assert.equal(oPart.triggers.length, 0);
assert.equal(oPart.skippedReason, 'PARTIAL_BREADTH_FAIL_CLOSED');

const oNoOi = evaluateAllArmsOnClosedBar({
  sym: 'TUSDT', bars15, barCloseTs: bClose, fr: -0.0005, prevFr: -0.0001, oiMap: null,
  topPosMap: null, globalAcctMap: null, btc24: -3.5, flPct: 45, grBrPct: 12,
  breadthComplete: true, inScan18: true, qv24: 5e7, observedWallTs: bClose + 43_225,
});
const idsNoOi = oNoOi.triggers.map((t) => t.armId);
assert.ok(idsNoOi.includes('CHAL_1_DIP_FRNEG_BASE'));
assert.ok(!idsNoOi.includes('CHAL_2_CONT_NOFR_38'));
assert.ok(!idsNoOi.includes('CHAL_4_DIP_FRNEG_FL25_OIF'));
assert.equal(oNoOi.triggers[0].execTs, bClose + M1); // 43.225s late => next minute!
const mTs = closedPriorHourTs(bars15[100][0]);
const oWithOi = evaluateAllArmsOnClosedBar({
  sym: 'TUSDT', bars15, barCloseTs: bClose, fr: -0.0005, prevFr: -0.0001,
  oiMap: { [mTs]: 9e6, [mTs - 4 * HOUR]: 10e6 },
  topPosMap: null, globalAcctMap: null, btc24: -3.5, flPct: 45, grBrPct: 12,
  breadthComplete: true, inScan18: true, qv24: 5e7, observedWallTs: bClose + 43_225,
});
assert.ok(oWithOi.triggers.map((t) => t.armId).includes('CHAL_2_CONT_NOFR_38'));
assert.ok(oWithOi.triggers.map((t) => t.armId).includes('CHAL_4_DIP_FRNEG_FL25_OIF'));
console.log('  PASS  F4: Partial-breadth fail-closed + missing-OI fail-closed + wall-time execTs wired');

// F5a: Finite $1k MTM book + permanent unreset 15% DD kill!
const stB = {};
ensureBooks(stB);
const bk = { ...stB.books['CHAL_2_CONT_NOFR_38__S5'], slotFrac: 0.5, maxConc: 2 };
assert.equal(bookTryOpen(bk, { signalId: 's1', sym: 'A', execTs: T0 }, 100, T0), true);
assert.equal(bookTryOpen(bk, { signalId: 's1b', sym: 'A', execTs: T0 }, 100, T0), false); // no duplicate sym!
assert.equal(bookTryOpen(bk, { signalId: 's2', sym: 'B', execTs: T0 }, 100, T0), true);
const snapKill = updateBookMtm(bk, T0 + HOUR, new Map([['A', 80], ['B', 80]])); // -20% DDw => kill!
assert.equal(snapKill.killed, true);
assert.equal(bookTryOpen(bk, { signalId: 's3', sym: 'C', execTs: T0 + 2 * HOUR }, 100, T0 + 2 * HOUR), false);
console.log('  PASS  F5a: Finite $1k book prevents duplicate sym, tracks MTM DDw, permanent 15% kill locks out trades');

// F5b: State-first outbox atomicity & dedupe across simulated crash replay!
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'v21_outbox_'));
const paths = { stateFp: path.join(tmpDir, 'state.json'), signals: path.join(tmpDir, 'signals.jsonl'), trades: path.join(tmpDir, 'trades.jsonl'), cycles: path.join(tmpDir, 'cycles.jsonl'), portfolios: path.join(tmpDir, 'port.jsonl') };
const stOut = { pendingOutbox: [{ eventId: 'SIG:1', target: 'signals', payload: { a: 1 } }], flushedEventIds: [] };
await saveStateAndFlushOutbox(stOut, paths);
// Simulate crash replay of same eventId!
stOut.pendingOutbox = [{ eventId: 'SIG:1', target: 'signals', payload: { a: 1 } }, { eventId: 'SIG:2', target: 'signals', payload: { a: 2 } }];
await saveStateAndFlushOutbox(stOut, paths);
const lines = (await fs.readFile(paths.signals, 'utf8')).trim().split('\n');
assert.equal(lines.length, 2, `Expected 2 deduped lines, got ${lines.length}`);
await fs.rm(tmpDir, { recursive: true, force: true });
console.log('  PASS  F5b: State-first outbox replay deduplicates eventIds cleanly (zero double-count!)');

console.log('\nALL 8/8 v2.1 STRICT AUDIT REGRESSION TESTS PASSED!');
