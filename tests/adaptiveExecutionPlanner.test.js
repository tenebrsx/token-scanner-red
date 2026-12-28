import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAdaptiveExecPlan } from '../src/engine/adaptiveExecutionPlanner.js';

test('ADAPT chooses PASS5_TO_TWAP30 for small orders (<= 5% of band02) and SLICED_P5_TWAP for large orders', () => {
  const small = buildAdaptiveExecPlan({
    symbol: 'SOLUSDT', side: 'BUY', clipUsd: 2_000, pinnedVenue: 'okx',
    execInfo: { askDepth02Usd: 100_000, bidDepth02Usd: 100_000, maxSafeOrder20bpUsd: 50_000, impact10kBps: 4 }
  });
  assert.equal(small.policy, 'PASS5_TO_TWAP30');
  assert.equal(small.totalSlices, 1);
  assert.equal(small.venueSplits[0].offsetBps, 5);
  assert.deepEqual(small.venueSplits[0].repegWindowsMs, [30 * 60_000, 30 * 60_000, 60 * 60_000]);
  assert.equal(small.venueSplits[0].reason, 'SMALL_CLIP_PATIENT');
  assert.equal(small.venueSplits[0].knifeDodge, undefined);
  assert.equal(small.venueSplits[0].fallback, 'TWAP30_6x5m');

  const big = buildAdaptiveExecPlan({
    symbol: 'MIDUSDT', side: 'SELL', clipUsd: 10_000, pinnedVenue: 'gate',
    execInfo: { bidDepth02Usd: 20_000, askDepth02Usd: 20_000, maxSafeOrder20bpUsd: 8_000, impact10kBps: 25 }
  });
  assert.equal(big.policy, 'SLICED_P5_TWAP');
  assert.equal(big.totalSlices, 10); // ceil(10000 / (0.05 * 20000)) = 10
  assert.equal(big.venueSplits[0].waitMin, 120);
  assert.deepEqual(big.venueSplits[0].repegWindowsMs, [30 * 60_000, 30 * 60_000, 60 * 60_000]);
  assert.equal(big.venueSplits[0].stepMin, 5);
  assert.equal(big.venueSplits[0].offsetBps, 5);
  assert.equal(big.venueSplits[0].fallback, 'CHILD_TAKER_FALLBACK');
});

test('ADAPT splits multi-venue via SOR when clip > 25% safe20, excludes dislocated venues, and degrades cleanly', () => {
  const split = buildAdaptiveExecPlan({
    symbol: 'ZECUSDT', side: 'BUY', clipUsd: 20_000, pinnedVenue: 'gate',
    execInfo: { maxSafeOrder20bpUsd: 10_000, impact10kBps: 18 },
    sorRoute: {
      ok: true, bestVenue: 'okx', bestImp10kBps: 6, dislocatedVenues: ['mexc'],
      splitPlan: [
        { venue: 'okx', sharePct: 60, safe20Usd: 30_000, askDepth02Usd: 120_000 },
        { venue: 'bitget', sharePct: 39.5, safe20Usd: 20_000, askDepth02Usd: 80_000 },
        { venue: 'gate', sharePct: 0.5, safe20Usd: 200, askDepth02Usd: 500 }, // dust shard pruned!
        { venue: 'mexc', sharePct: 10, safe20Usd: 5_000, askDepth02Usd: 20_000 }
      ]
    }
  });
  assert.equal(split.mode, 'SOR_MULTI_VENUE');
  assert.equal(split.venueSplits.length, 2);
  assert.ok(!split.venueSplits.some((v) => v.venue === 'mexc'));
  assert.ok(!split.venueSplits.some((v) => v.venue === 'gate'));
  assert.ok(split.warnings.some((w) => w.startsWith('DISLOC_EXCLUDED:mexc')));

  // Missing book depth -> DEGRADED_TWAP_PINNED (never NaN!)
  const degraded = buildAdaptiveExecPlan({ symbol: 'NEWUSDT', side: 'BUY', clipUsd: 15_000, pinnedVenue: 'gate', execInfo: {} });
  assert.equal(degraded.policy, 'DEGRADED_TWAP_PINNED');
  assert.equal(degraded.totalSlices, 6);
  assert.ok(Number.isFinite(degraded.estCostBps));

  // Urgent C1 crash entry -> MARKETABLE_LIMIT_URGENT
  const urgent = buildAdaptiveExecPlan({
    symbol: 'SOLUSDT', side: 'BUY', clipUsd: 5_000, pinnedVenue: 'okx',
    execInfo: { askDepth02Usd: 200_000, maxSafeOrder20bpUsd: 50_000 }, urgent: true
  });
  assert.equal(urgent.policy, 'MARKETABLE_LIMIT_URGENT');
  assert.equal(urgent.venueSplits[0].fallback, 'TAKER_IOC');
});

test('ADAPT v3 stays patient on wide-spread books >= $5k, slices tiny $1k wide clips, and slices above ratio 1.50', () => {
  const widePatient = buildAdaptiveExecPlan({
    symbol: 'WIDEUSDT', side: 'BUY', clipUsd: 10_000, pinnedVenue: 'okx',
    execInfo: { askDepth02Usd: 10_000, bidDepth02Usd: 10_000, spreadBps: 18, maxSafeOrder20bpUsd: 10_000, impact10kBps: 14 }
  });
  assert.equal(widePatient.policy, 'PASS5_TO_TWAP30');
  assert.equal(widePatient.totalSlices, 1);
  assert.equal(widePatient.venueSplits[0].reason, 'WIDE_SPREAD_PATIENT');
  assert.equal(widePatient.venueSplits[0].offsetBps, 5);

  // Tiny $1k wide-spread clip stays sliced (minWideSize=$5k protects $1k bucket!)
  const wideTiny = buildAdaptiveExecPlan({
    symbol: 'WIDEUSDT', side: 'BUY', clipUsd: 1_000, pinnedVenue: 'okx',
    execInfo: { askDepth02Usd: 10_000, bidDepth02Usd: 10_000, spreadBps: 18, maxSafeOrder20bpUsd: 10_000, impact10kBps: 14 }
  });
  assert.equal(wideTiny.policy, 'SLICED_P5_TWAP');
  assert.equal(wideTiny.venueSplits[0].reason, 'LARGE_CLIP_SLICED');
  assert.deepEqual(wideTiny.venueSplits[0].repegWindowsMs, [30 * 60_000, 30 * 60_000, 60 * 60_000]);

  const wideTooBig = buildAdaptiveExecPlan({
    symbol: 'WIDEUSDT', side: 'BUY', clipUsd: 20_000, pinnedVenue: 'okx',
    execInfo: { askDepth02Usd: 10_000, bidDepth02Usd: 10_000, spreadBps: 18, maxSafeOrder20bpUsd: 10_000, impact10kBps: 30 }
  });
  assert.equal(wideTooBig.policy, 'SLICED_P5_TWAP');
  assert.equal(wideTooBig.venueSplits[0].reason, 'LARGE_CLIP_SLICED');
  assert.equal(wideTooBig.totalSlices, 12);

  // Tight spread at ratio 1.0 still slices into children
  const tightSlice = buildAdaptiveExecPlan({
    symbol: 'TIGHTUSDT', side: 'BUY', clipUsd: 10_000, pinnedVenue: 'okx',
    execInfo: { askDepth02Usd: 10_000, bidDepth02Usd: 10_000, spreadBps: 4, maxSafeOrder20bpUsd: 10_000, impact10kBps: 10 }
  });
  assert.equal(tightSlice.policy, 'SLICED_P5_TWAP');
  assert.equal(tightSlice.venueSplits[0].reason, 'LARGE_CLIP_SLICED');
});
