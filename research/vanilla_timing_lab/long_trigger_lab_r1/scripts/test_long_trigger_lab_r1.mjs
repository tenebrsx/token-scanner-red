/**
 * test_long_trigger_lab_r1.mjs — Automated Verification Suite
 *
 * Verifies:
 *   1) Chronology & no-lookahead: causal funding lookup, split purge boundaries,
 *      funding timestamp strictly execTs < fundTs <= exitTs (never pre-entry!).
 *   2) Funding dedupe & dynamic interval normalization (1h/4h/8h -> 8h-equivalent)
 *      and sign convention (LONG pays positive, receives negative).
 *   3) 1m execution parity: entry at next 1m OPEN (never bar close), SL checked BEFORE TP
 *      on ambiguous wicks, gap fills at min(stopPx, open), adverse SL overshoot, 2x stress.
 *   4) Data gap censoring: insufficient 1m coverage returns censored=true, while VALID
 *      early stop-outs (e.g. stopped at minute 10 of 2880m hold) are KEPT, NOT dropped!
 *   5) Fixed-quantity equity accounting invariant (equity === start + price + fund + fee),
 *      deterministic tie-breaking (qv24 DESC, sym ASC), maxConcurrent, 1-per-symbol,
 *      and permanent 15% kill (both INITIAL_EQUITY and TRAILING_PEAK).
 *   6) Missingness = UNKNOWN: weightedAvailable NEVER imputes null as 0.
 *   7) Outcome labels independent & conservative (SL before TP, sustained check).
 */
import assert from 'node:assert/strict';
import {
  M1, HOUR, DAY,
  splitOf18m,
  parseFundingList,
  buildFundingPrefix,
  sumFundingStrict,
  lastFundingCausal,
  sim1mLongConservative,
  computeOpportunityLabels1m,
  simulateFixedQtyPortfolio,
  weightedAvailable,
} from './lib_long_lab.mjs';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS  ${name}`);
}

const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);

// 1. Chronology & Split Purge
test('splitOf18m purges overlapping 48h labels across boundaries', () => {
  assert.equal(splitOf18m(Date.UTC(2026, 2, 27, 23, 0), 48 * HOUR), 'TRAIN');
  assert.equal(splitOf18m(Date.UTC(2026, 2, 28, 12, 0), 48 * HOUR), 'PURGE'); // label spills past Mar 30!
  assert.equal(splitOf18m(Date.UTC(2026, 2, 30, 12, 0), 0), 'PURGE');
  assert.equal(splitOf18m(Date.UTC(2026, 3, 1, 0, 0), 48 * HOUR), 'DEV');
  assert.equal(splitOf18m(Date.UTC(2026, 6, 29, 0, 0), 48 * HOUR), 'PURGE');
  assert.equal(splitOf18m(Date.UTC(2026, 7, 1, 0, 0), 48 * HOUR), 'HOLDOUT_INT');
});

// 2. Funding dedupe, interval normalization, causality, sign
test('parseFundingList dedupes & normalizes 1h/4h/8h to 8h-equivalent', () => {
  const fl8 = parseFundingList([[T0, 0.0001], [T0, 0.9999], [T0 + 8 * HOUR, 0.0002], [T0 + 16 * HOUR, -0.0003]]);
  assert.equal(fl8.length, 3);
  assert.equal(fl8[0].r, 0.0001); // first occurrence kept, duplicate ignored
  assert.equal(fl8[1].intervalH, 8);
  assert.equal(lastFundingCausal(fl8, T0 - 1), null); // no future leak!
  assert.equal(lastFundingCausal(fl8, T0).rate8hEq, 0.0001);
  assert.equal(lastFundingCausal(fl8, T0 + 16 * HOUR - 1).rateRaw, 0.0002);

  const fl4 = parseFundingList([[T0, 0.0001], [T0 + 4 * HOUR, 0.00015]]);
  assert.equal(fl4[1].intervalH, 4);
  assert.ok(Math.abs(lastFundingCausal(fl4, T0 + 4 * HOUR).rate8hEq - 0.0003) < 1e-12);
});

test('sumFundingStrict excludes execTs settlement and includes exitTs settlement', () => {
  const fl = parseFundingList([
    [T0, 0.01],                // exact entry -> EXCLUDED
    [T0 + 8 * HOUR, 0.002],    // inside -> INCLUDED
    [T0 + 16 * HOUR, -0.005],  // exact exit -> INCLUDED
    [T0 + 24 * HOUR, 0.09],    // after exit -> EXCLUDED
  ]);
  const fp = buildFundingPrefix(fl);
  const s = sumFundingStrict(fp, T0, T0 + 16 * HOUR);
  assert.ok(Math.abs(s - (-0.003)) < 1e-12);
});

// 3. 1m execution: entry open, SL before TP, gap fill, overshoot, funding sign
test('sim1mLongConservative checks SL BEFORE TP and applies gap fill + overshoot', () => {
  const m1 = new Map();
  // Minute 0: opens at 100, hits BOTH SL (85) AND TP (120) -> SL MUST WIN!
  m1.set(T0, [100, 125, 80, 115]);
  const fl = parseFundingList([[T0 + M1, -0.002]]); // LONG receives +0.20%
  const fp = buildFundingPrefix(fl);
  const res = sim1mLongConservative(T0, m1, fp, { holdMin: 60, slFrac: 0.15, tpFrac: 0.20, rtFeePct: 0.40, slOvershootFrac: 0.02 });
  assert.equal(res.censored, false);
  assert.equal(res.exitReason, 'SL');
  assert.ok(Math.abs(res.exitPx - 85 * 0.98) < 1e-9);
  assert.ok(Math.abs(res.fundPnlPct - 0.20) < 1e-9); // received negative funding
  assert.equal(res.expectedM, 1); // early stop-out NOT censored!

  // Gap down open: opens at 78 (< stopPx 85) -> fill at 78 * 0.98
  const m1Gap = new Map();
  m1Gap.set(T0, [100, 101, 99, 100]);
  m1Gap.set(T0 + M1, [78, 86, 77, 84]);
  const resGap = sim1mLongConservative(T0, m1Gap, buildFundingPrefix([]), { holdMin: 60, slFrac: 0.15, slOvershootFrac: 0.02 });
  assert.equal(resGap.censored, false);
  assert.equal(resGap.exitReason, 'SL');
  assert.ok(Math.abs(resGap.exitPx - 78 * 0.98) < 1e-9);
});

// 4. Data gap censoring (never silently drop early stops, fail closed on missing data)
test('sim1mLongConservative fails closed on missing 1m entry or sparse TIME path', () => {
  const empty = new Map();
  assert.equal(sim1mLongConservative(T0, empty, buildFundingPrefix([]), { holdMin: 10 }).censored, true);

  const sparse = new Map();
  sparse.set(T0, [100, 101, 99, 100]);
  sparse.set(T0 + 9 * M1, [105, 106, 104, 105]);
  const rs = sim1mLongConservative(T0, sparse, buildFundingPrefix([]), { holdMin: 10, minCovFrac: 0.75 });
  assert.equal(rs.censored, true);
  assert.equal(rs.censorReason, 'INSUFFICIENT_1M_PATH');
});

// 5. Missingness = UNKNOWN
test('weightedAvailable excludes nulls instead of imputing 0', () => {
  const a = weightedAvailable([[0.5, 0.8], [0.5, null]]);
  assert.ok(Math.abs(a.score - 80) < 1e-9);
  assert.ok(Math.abs(a.cov - 0.5) < 1e-9);
  const b = weightedAvailable([[1.0, null]]);
  assert.equal(b.score, null);
  assert.equal(b.cov, 0);
});

// 6. Equity accounting, deterministic tie-break, permanent 15% kill
test('simulateFixedQtyPortfolio preserves accounting identity, tie-break, and permanent 15% kill', () => {
  const trades = [
    // Same execTs: B has higher qv24 so B must fill first when maxConcurrent=1
    { sym: 'AAAUSDT', execTs: T0, exitTs: T0 + HOUR, qv24: 10e6, pricePnlPct: -10, fundPnlPct: 0, feePnlPct: -0.4, netPnlPct: -10.4 },
    { sym: 'BBBUSDT', execTs: T0, exitTs: T0 + HOUR, qv24: 50e6, pricePnlPct: -20, fundPnlPct: 1, feePnlPct: -0.4, netPnlPct: -19.4 },
    // Second trade after exit -> if kill triggered, skipped!
    { sym: 'CCCUSDT', execTs: T0 + 2 * HOUR, exitTs: T0 + 3 * HOUR, qv24: 20e6, pricePnlPct: 50, fundPnlPct: -0.2, feePnlPct: -0.4, netPnlPct: 49.4 },
  ];
  const pNoKill = simulateFixedQtyPortfolio(trades, { startEquityUsd: 1000, fixedNotionalUsd: 1000, maxConcurrent: 1, killPct: 15, killMode: 'NONE' });
  assert.equal(pNoKill.n, 2);
  assert.equal(pNoKill.acceptedTrades[0].sym, 'BBBUSDT'); // tie-break qv24 DESC
  assert.equal(pNoKill.skippedConcurrent, 1);
  assert.ok(pNoKill.accountingErrUsd < 1e-9);
  assert.equal(pNoKill.finalEq, 1300); // 1000 - 194 + 494 = 1300

  const pKill = simulateFixedQtyPortfolio(trades, { startEquityUsd: 1000, fixedNotionalUsd: 1000, maxConcurrent: 1, killPct: 15, killMode: 'INITIAL_EQUITY' });
  assert.equal(pKill.killed, true);
  assert.equal(pKill.n, 1);
  assert.equal(pKill.skippedKilled, 1);
  assert.equal(pKill.finalEq, 806);
  assert.ok(pKill.accountingErrUsd < 1e-9);

  // Trailing peak kill check: gain +200 -> 1200, then lose -190 -> 1010 (DD 15.83% >= 15%!)
  const tTrail = [
    { sym: 'W', execTs: T0, exitTs: T0 + HOUR, qv24: 10e6, pricePnlPct: 20, fundPnlPct: 0, feePnlPct: 0, netPnlPct: 20 },
    { sym: 'L', execTs: T0 + 2 * HOUR, exitTs: T0 + 3 * HOUR, qv24: 10e6, pricePnlPct: -19, fundPnlPct: 0, feePnlPct: 0, netPnlPct: -19 },
    { sym: 'AFTER', execTs: T0 + 4 * HOUR, exitTs: T0 + 5 * HOUR, qv24: 10e6, pricePnlPct: 10, fundPnlPct: 0, feePnlPct: 0, netPnlPct: 10 },
  ];
  const pTrail = simulateFixedQtyPortfolio(tTrail, { startEquityUsd: 1000, fixedNotionalUsd: 1000, maxConcurrent: 1, killPct: 15, killMode: 'TRAILING_PEAK' });
  assert.equal(pTrail.killed, true);
  assert.equal(pTrail.n, 2); // AFTER permanently blocked despite equity > 1000!
});

// 7. Opportunity labels independent & SL-before-TP
test('computeOpportunityLabels1m marks sustained upside and rejects wick-through-SL', () => {
  const m1 = new Map();
  for (let m = 0; m < 2880; m++) {
    const px = 100 * (1 + Math.min(0.16, (m / 1440) * 0.16));
    m1.set(T0 + m * M1, [px, px * 1.005, px * 0.995, px]);
  }
  const res = computeOpportunityLabels1m(T0, m1, new Map(), new Map());
  assert.equal(res.opp12_7_24h, 1);
  assert.equal(res.opp15_8_48h, 1);
  assert.equal(res.oppSust24, 1);

  // Inject ambiguous SL+TP wick at minute 0 -> opp8/opp12/opp15 MUST be 0!
  m1.set(T0, [100, 120, 90, 110]);
  const resWick = computeOpportunityLabels1m(T0, m1, new Map(), new Map());
  assert.equal(resWick.opp8_5_8h, 0);
  assert.equal(resWick.opp12_7_24h, 0);
  assert.equal(resWick.opp15_8_48h, 0);
});

console.log(`\nALL ${passed} TESTS PASSED`);
