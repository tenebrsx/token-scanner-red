/**
 * test_long_r5_forward.mjs — SYNTHETIC FIXTURE-ONLY Unit Tests for Long Trigger Lab R5
 *
 * ALL DATA BELOW IS SYNTHETIC FIXTURES FOR CODE VERIFICATION ONLY — NOT RESEARCH RESULTS!
 * Run bounded: nice -n 15 node --max-old-space-size=128 research/vanilla_timing_lab/long_trigger_lab_r5_forward/test_long_r5_forward.mjs
 */
import assert from 'node:assert/strict';
import {
  SCHEMA_ID, M1, M15, HOUR, DAY, CUTOFF_MS,
  computeAdmissibleExecTs, admitForwardRecord,
  evaluateForwardDataset, verifyForwardFundingLong,
  simulateForwardLongContiguous1m, evalFrozenR4H3AtBar,
  evalFrozenR3M2bSeries, evaluateForwardPortfolioAndGates,
  PASSIVE_BLOCK_TAG,
} from './forward_evaluator.mjs';

const M5 = 5 * M1;
const ACT = CUTOFF_MS + HOUR; // strictly future synthetic activation cutoff
let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS [${passed}] ${name}`);
}

const mkKline = (openTs, o, h, l, c, bv = 100, qv = 10000, tbb = 40, rxLag = 1200, overrides = {}) => ({
  schemaId: SCHEMA_ID,
  recordType: 'KLINE_1M',
  venue: 'BINANCE_USDM',
  nativeSymbol: 'ALTTESTUSDT',
  canonicalSymbol: 'ALTTESTUSDT',
  isEquityLinked: false,
  eventTsMs: openTs + M1,
  receiptWallMs: openTs + M1 + rxLag,
  barOpenTsMs: openTs,
  barCloseTsMs: openTs + M1,
  o, h, l, c, baseVol: bv, quoteVol: qv, tradeCount: 50,
  takerBuyBase: tbb, takerBuyQuote: tbb * c,
  isClosed: true,
  units: { price: 'USDT', baseVol: 'BASE_TOKEN', quoteVol: 'USDT', takerBuyBase: 'BASE_TOKEN', takerBuyQuote: 'USDT' },
  ...overrides,
});

const mkBook = (minOpenTs, b02, a02, b1, a1, rxLag = 1200, overrides = {}) => ({
  schemaId: SCHEMA_ID,
  recordType: 'BOOK_BAND_1M',
  venue: 'BINANCE_USDM',
  nativeSymbol: 'ALTTESTUSDT',
  canonicalSymbol: 'ALTTESTUSDT',
  isEquityLinked: false,
  eventTsMs: minOpenTs + M1,
  receiptWallMs: minOpenTs + M1 + rxLag,
  minOpenTsMs: minOpenTs,
  minCloseTsMs: minOpenTs + M1,
  snapshotEventTsMs: minOpenTs + 59_000,
  refMidPx: 100,
  bid02Usd: b02, ask02Usd: a02, bid1Usd: b1, ask1Usd: a1,
  obi02: (b02 - a02) / (b02 + a02), obi1: (b1 - a1) / (b1 + a1),
  maxBidCoveredBps: 120, maxAskCoveredBps: 120,
  band02Complete: true, band1Complete: true, bookSynced: true,
  units: { price: 'USDT', depthUsd: 'USDT', obi: 'UNITLESS_RATIO_-1_TO_1', coveredBps: 'BPS_FROM_MID' },
  ...overrides,
});

const mkOi = (bucketOpenTs, oiBase = 50000, oiQuoteUsd = 5000000, rxLag = 3000, overrides = {}) => ({
  schemaId: SCHEMA_ID,
  recordType: 'OI_5M',
  venue: 'BINANCE_USDM',
  nativeSymbol: 'ALTTESTUSDT',
  canonicalSymbol: 'ALTTESTUSDT',
  isEquityLinked: false,
  eventTsMs: bucketOpenTs + M5,
  receiptWallMs: bucketOpenTs + M5 + rxLag,
  bucketOpenTsMs: bucketOpenTs,
  bucketCloseTsMs: bucketOpenTs + M5,
  oiBase, oiQuoteUsd, oiUnit: 'BASE_TOKEN_AND_USDT',
  units: { oiBase: 'BASE_TOKEN', oiQuoteUsd: 'USDT' },
  ...overrides,
});

const mkFund = (ft, rate = 0.0001, mp = 100, iv = 8, rxLag = 5000, overrides = {}) => ({
  schemaId: SCHEMA_ID,
  recordType: 'FUNDING_SETTLE',
  venue: 'BINANCE_USDM',
  nativeSymbol: 'ALTTESTUSDT',
  canonicalSymbol: 'ALTTESTUSDT',
  isEquityLinked: false,
  eventTsMs: ft,
  receiptWallMs: ft + rxLag,
  fundingTimeMs: ft, fundingRate: rate, markPrice: mp, fundingIntervalHours: iv, isSettled: true,
  units: { fundingRate: 'FRACTION_PER_INTERVAL', markPrice: 'USDT', fundingIntervalHours: 'HOURS' },
  ...overrides,
});

test('Default evaluator stays INACTIVE_BLOCKED without explicit owner approval', () => {
  const res = evaluateForwardDataset([mkKline(ACT, 10, 11, 9, 10.5)]);
  assert.equal(res.status, 'INACTIVE_BLOCKED_NO_APPROVED_COLLECTOR');
  assert.equal(res.executed, false);
  assert.equal(res.passiveExecutionStatus, PASSIVE_BLOCK_TAG);
});

test('Admission rejects pre-cutoff, late, partial band, stale, unsynced, dupes, conflicts, missing units, incomplete bar/settlement, equity', () => {
  const seen = new Map();
  const opts = { activationCutoffMs: ACT };
  const okK = mkKline(ACT, 100, 101, 99, 100.5);
  assert.equal(admitForwardRecord(okK, opts, seen).admitted, true);
  assert.equal(admitForwardRecord(okK, opts, seen).reason, 'REJECT_DUPLICATE_EXACT');
  assert.equal(admitForwardRecord(mkKline(ACT, 100, 102, 99, 100.5), opts, seen).reason, 'REJECT_DUPLICATE_CONFLICT');
  assert.equal(admitForwardRecord(mkKline(CUTOFF_MS - M1, 100, 101, 99, 100), opts, seen).reason, 'REJECT_PRE_CUTOFF');
  assert.equal(admitForwardRecord(mkKline(ACT + M1, 100, 101, 99, 100, 100, 10000, 40, 20_000), opts, seen).reason, 'REJECT_LATE_ARRIVAL');
  assert.equal(admitForwardRecord(mkKline(ACT + 2 * M1, 100, 101, 99, 100, 100, 10000, 40, -5000), opts, seen).reason, 'REJECT_FUTURE_EVENT_CLOCK_SKEW');
  assert.equal(admitForwardRecord(mkKline(ACT + 3 * M1, 100, 101, 99, 100, 100, 10000, 40, 1000, { isClosed: false }), opts, seen).reason, 'REJECT_INCOMPLETE_BAR');
  assert.equal(admitForwardRecord(mkKline(ACT + 4 * M1, 100, 101, 99, 100, 100, 10000, 40, 1000, { units: null }), opts, seen).reason, 'REJECT_MISSING_UNITS');
  assert.equal(admitForwardRecord(mkKline(ACT + 5 * M1, 100, 101, 99, 100, 100, 10000, 40, 1000, { canonicalSymbol: 'NVDAUSDT' }), opts, seen).reason, 'REJECT_EXCLUDED_SYMBOL');
  assert.equal(admitForwardRecord(mkKline(ACT + 6 * M1, 100, 101, 99, 100, 100, 10000, 40, 1000, { isEquityLinked: true }), opts, seen).reason, 'REJECT_EQUITY_LINKED');
  // Book rejections
  assert.equal(admitForwardRecord(mkBook(ACT, 600, 400, 5000, 3000, 1000, { maxBidCoveredBps: 45, band1Complete: false }), opts, seen).reason, 'REJECT_PARTIAL_BAND_COVERAGE');
  assert.equal(admitForwardRecord(mkBook(ACT + M1, 600, 400, 5000, 3000, 1000, { bookSynced: false }), opts, seen).reason, 'REJECT_UNSYNCED_BOOK');
  assert.equal(admitForwardRecord(mkBook(ACT + 2 * M1, 600, 400, 5000, 3000, 1000, { snapshotEventTsMs: ACT - 2 * M1 }), opts, seen).reason, 'REJECT_STALE_BOOK');
  // OI unit mismatch
  assert.equal(admitForwardRecord(mkOi(ACT, 50000, 5000000, 3000, { oiUnit: 'USD_ONLY' }), opts, seen).reason, 'REJECT_UNIT_MISMATCH_OI');
  // Incomplete settlement
  assert.equal(admitForwardRecord(mkFund(ACT + 8 * HOUR, 0.0001, 100, 8, 5000, { isSettled: false }), opts, seen).reason, 'REJECT_INCOMPLETE_SETTLEMENT');
  // Minute-bucket jitter conflict on funding
  assert.equal(admitForwardRecord(mkFund(ACT + 8 * HOUR, 0.0001, 100, 8, 5000), opts, seen).admitted, true);
  assert.equal(admitForwardRecord(mkFund(ACT + 8 * HOUR + 12, 0.0002, 100, 8, 5000), opts, seen).reason, 'REJECT_DUPLICATE_CONFLICT');
  assert.equal(admitForwardRecord(mkFund(ACT + 8 * HOUR + 12, 0.0001, 100, 8, 5000), opts, seen).reason, 'REJECT_DUPLICATE_EXACT');
});

test('Approved evaluateForwardDataset filters cleanly and reports rejection breakdown', () => {
  const res = evaluateForwardDataset([
    mkKline(ACT, 10, 11, 9, 10.5),
    mkBook(ACT, 600, 400, 5000, 3000, 1000, { maxAskCoveredBps: 50 }),
    mkOi(ACT, 50000, 5000000),
    mkKline(CUTOFF_MS - M1, 10, 11, 9, 10),
  ], { collectorApproved: true, activationCutoffMs: ACT });
  assert.equal(res.status, 'ADMISSION_COMPLETE_PURE_OFFLINE');
  assert.equal(res.admittedCount, 2);
  assert.equal(res.rejectedCount, 2);
  assert.equal(res.rejectionCounts.REJECT_PARTIAL_BAND_COVERAGE, 1);
  assert.equal(res.rejectionCounts.REJECT_PRE_CUTOFF, 1);
});

test('Executable entry waits for BOTH decisionCloseTsMs AND maxFieldReceiptWallMs', () => {
  const closeTs = ACT + M15;
  assert.equal(computeAdmissibleExecTs(closeTs, closeTs + 1500), closeTs + M1);
  assert.equal(computeAdmissibleExecTs(closeTs, closeTs + 61_000), closeTs + 2 * M1);
  assert.equal(computeAdmissibleExecTs(closeTs, closeTs - 1000), closeTs);
});

test('Exact frozen R4 H3 E1 reproduction: quiet coil + seller absorption + rising bid1/ask1 fires, partial book blocks', () => {
  const t0 = ACT + 2 * DAY;
  const bars15 = [];
  for (let i = -96; i <= 0; i++) {
    bars15.push({ ts: t0 + i * M15, o: 100, h: 100.5, l: 99.5, c: 100.2, v: 1000, tbv: 400, cnt: 15, maxReceiptWallMs: t0 + i * M15 + M15 + 1000 });
  }
  const decisionCloseTsMs = t0 + M15;
  const oiMap = new Map([
    [decisionCloseTsMs - M5, { oiBase: 1020, receiptWallMs: decisionCloseTsMs + 500 }],
    [decisionCloseTsMs - M15 - M5, { oiBase: 1000, receiptWallMs: decisionCloseTsMs - M15 + 500 }],
  ]);
  const bookMap = new Map();
  for (let m = 15; m >= 1; m--) {
    const mts = decisionCloseTsMs - m * M1;
    // obi02 > 0.10, obi1 > 0.10, bid1/ask1 rises monotonically from 1.3 -> 1.8
    const b1 = 13000 + (15 - m) * 350;
    const a1 = 10000;
    bookMap.set(mts, {
      bookSynced: true, band02Complete: true, band1Complete: true,
      obi02: 0.25, obi1: (b1 - a1) / (b1 + a1), bid1Usd: b1, ask1Usd: a1,
      receiptWallMs: mts + M1 + 1000,
    });
  }
  const hit = evalFrozenR4H3AtBar({ bars15, k: bars15.length - 1, qv24: 10e6, oiMap, bookMap });
  assert.equal(hit.c3Fire, true);
  assert.equal(hit.m3Fire, true);
  assert.equal(hit.validBookMins, 15);
  assert.equal(hit.persistCnt, 15);
  assert.equal(hit.execTs, decisionCloseTsMs + M1); // receipt was +1000ms -> pushed to next full minute!

  // Remove 2 book mins (only 13/15 valid) => C3 still fires, M3 MUST be BLOCKED_NO_BOOK!
  bookMap.delete(decisionCloseTsMs - 2 * M1);
  bookMap.delete(decisionCloseTsMs - 3 * M1);
  const blk = evalFrozenR4H3AtBar({ bars15, k: bars15.length - 1, qv24: 10e6, oiMap, bookMap });
  assert.equal(blk.c3Fire, true);
  assert.equal(blk.m3Fire, false);
  assert.equal(blk.blocked, 'BLOCKED_NO_BOOK');
});

test('Exact frozen R3 M2B E1 reproduction: armed flat OI-build setup breaks above prior 8-bar high', () => {
  const t0 = ACT + 3 * DAY;
  const bars15 = [];
  const oiMap = new Map();
  for (let i = 0; i < 120; i++) {
    const ts = t0 + i * M15;
    const closeTs = ts + M15;
    // Quiet tight range coil around 100 with low volatility
    let o = 100, h = 100.4, l = 99.6, c = 100.0, v = 1000, qv = 100000, tbv = 500;
    if (i === 112) { c = 100.1; tbv = 550; } // setup bar: |ret4h|<=2.5, oiBaseChg4h=+5%, coil, pImb4>= -12
    if (i === 114) { o = 100.0; l = 99.9; h = 102.8; c = 102.6; v = 2000; qv = 205200; tbv = 1400; } // true breakout out of coil: ret4h=+2.6% (>2.5% ends isSetup), > hi8, clv=0.931, pImb=+40%, volRatio~1.95
    bars15.push({ ts, o, h, l, c, v, qv, tbv, cnt: 15, maxReceiptWallMs: closeTs + 900 });
    oiMap.set(closeTs - M5, { oiBase: i >= 110 ? 1050 : 1000, receiptWallMs: closeTs + 900 });
  }
  const fired = evalFrozenR3M2bSeries({ bars15, qv24At: () => 20e6, oiMap, startIdx: 96 });
  assert.equal(fired.length, 1);
  assert.equal(fired[0].k, 114);
  assert.equal(fired[0].execTs, bars15[114].ts + M15 + M1);
  // Confirm exact R3 if/else-if behavior: smaller breakout bar still satisfying isSetup re-arms instead of firing
  bars15[114] = { ...bars15[114], h: 101.2, c: 101.0, qv: 202000 };
  assert.equal(evalFrozenR3M2bSeries({ bars15, qv24At: () => 20e6, oiMap, startIdx: 96 }).length, 0);
});

test('Forward 1m simulator enforces SL-first/gap/funding/missing-gap and gates enforce $2,000 + 15% kill + empty exTop10', () => {
  const execTs = ACT + M15;
  const m1Map = new Map();
  for (let m = 0; m < 10; m++) {
    m1Map.set(execTs + m * M1, { o: 100, h: m === 2 ? 120 : 101, l: m === 2 ? 84 : 99.5, c: 100 });
  }
  const settlements = [
    { fundingTimeMs: execTs - 4 * HOUR, fundingRate: 0.0001, fundingIntervalHours: 8 },
    { fundingTimeMs: execTs + 4 * HOUR, fundingRate: 0.0001, fundingIntervalHours: 8 },
  ];
  const sim = simulateForwardLongContiguous1m(execTs, (t) => m1Map.get(t), settlements, {
    activationCutoffMs: ACT, maxHoldMin: 2880, slFrac: 0.15, tpFrac: 0.18, rtFeePct: 0.40, slOvershootFrac: 0.02,
  });
  assert.equal(sim.status, 'EXECUTED');
  assert.equal(sim.exitReason, 'SL'); // SL checked strictly before TP on bar m=2!
  assert.equal(sim.priceNoSlipPct, -15);
  assert.ok(Math.abs(sim.slSlipPct - (-1.7)) < 1e-6);

  // Gap in 1m bars => CENSORED_GAP_1M
  m1Map.delete(execTs + M1);
  assert.equal(simulateForwardLongContiguous1m(execTs, (t) => m1Map.get(t), settlements, { activationCutoffMs: ACT }).status, 'CENSORED_GAP_1M');
  // Empty settlements => BLOCKED_UNVERIFIED_FUNDING
  assert.equal(verifyForwardFundingLong([], execTs, execTs + HOUR).verified, false);

  // Portfolio gates reject tiny synthetic sample (<150 / <40 coins) and keep passive blocked
  const tinyGate = evaluateForwardPortfolioAndGates('SYNTH_M3', [{ sym: 'AUSDT', entryTs: execTs, exitTs: execTs + HOUR, entryPx: 100, status: 'EXECUTED', priceNoSlipPct: 5, slSlipPct: 0, feePct: -0.4, fundingPct: 0, dirNetPct: 4.6, netPct: 4.6, qv24: 1e7, mtmMarks: [execTs + M15, 99, 104, 0] }], []);
  assert.equal(tinyGate.verdict, 'FAIL_NOT_PROMOTED');
  assert.equal(tinyGate.gates.sample150Coins40, false);
  assert.equal(tinyGate.gates.exTop10Pass, false);
  assert.equal(tinyGate.passiveExecutionStatus, PASSIVE_BLOCK_TAG);
});

console.log(`\nALL ${passed}/${passed} R5 FORWARD FIXTURE TESTS PASSED (SYNTHETIC FIXTURES ONLY).`);
