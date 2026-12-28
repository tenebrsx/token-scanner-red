import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseS3KlinesCsv,
  parseS3MetricsCsv,
  parseS3BookDepthCsv,
  compactBookDepthTo1m,
  buildCausalMinuteTimeline
} from '../src/backtest/highFidelityArchive.js';

test('parseS3MetricsCsv sorts out-of-order raw S3 rows strictly ascending', () => {
  const csv = [
    'create_time,symbol,sum_open_interest,sum_open_interest_value,count_toptrader_long_short_ratio,sum_toptrader_long_short_ratio,count_long_short_ratio,sum_taker_long_short_vol_ratio',
    '2026-12-25 00:10:00,SOLUSDT,102,10200,2.1,1.9,1.5,1.2',
    '2026-12-25 00:00:00,SOLUSDT,100,10000,2.0,1.8,1.4,0.9',
    '2026-12-25 00:05:00,SOLUSDT,101,10100,2.05,1.85,1.45,1.1'
  ].join('\n');
  const rows = parseS3MetricsCsv(csv);
  assert.equal(rows.length, 3);
  assert.ok(rows[0].ts < rows[1].ts && rows[1].ts < rows[2].ts);
  assert.equal(rows[0].oiUsd, 10000);
  assert.equal(rows[2].oiUsd, 10200);
});

test('parseS3BookDepthCsv computes exact OBI bands and compacts 30s -> 1m', () => {
  const csv = [
    'timestamp,percentage,depth,notional',
    '2026-12-25 00:00:01,-5.00,100,6000',
    '2026-12-25 00:00:01,-1.00,50,3000',
    '2026-12-25 00:00:01,-0.20,10,600',
    '2026-12-25 00:00:01,0.20,5,400',
    '2026-12-25 00:00:01,1.00,30,1000',
    '2026-12-25 00:00:01,5.00,80,4000',
    '2026-12-25 00:00:30,-1.00,60,3500',
    '2026-12-25 00:00:30,1.00,20,1500'
  ].join('\n');
  const snaps = parseS3BookDepthCsv(csv);
  assert.equal(snaps.length, 2);
  assert.ok(Math.abs(snaps[0].obi02 - 0.2) < 1e-6);  // (600-400)/1000 = 0.2
  assert.ok(Math.abs(snaps[0].obi1 - 0.5) < 1e-6);   // (3000-1000)/4000 = 0.5
  assert.ok(Math.abs(snaps[0].obi5 - 0.2) < 1e-6);   // (6000-4000)/10000 = 0.2

  const m1 = compactBookDepthTo1m(snaps);
  assert.equal(m1.length, 1);
  // Keeps latest 30s snapshot within that minute (3500 vs 1500 -> OBI +0.4)
  assert.ok(Math.abs(m1[0][8] - 0.4) < 1e-4);
});

test('buildCausalMinuteTimeline never leaks future metrics or bookDepth rows', () => {
  const t0 = Date.parse('2026-12-25T00:00:00Z');
  const klines1m = parseS3KlinesCsv([
    'open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore',
    `${t0},100,101,99,100.5,10,${t0 + 59999},1000,50,6,600,0`,
    `${t0 + 60000},100.5,102,100,101,10,${t0 + 119999},1000,60,7,700,0`,
    `${t0 + 300000},101,101.5,100,100.2,10,${t0 + 359999},1000,40,3,300,0`
  ].join('\n'));
  const metrics5m = [
    { ts: t0, oiBase: 100, oiUsd: 10000, topAcctLS: 1.2, topPosLS: 1.5, globalAcctLS: 1.1, takerLS: 1.0 },
    { ts: t0 + 300000, oiBase: 110, oiUsd: 11000, topAcctLS: 1.4, topPosLS: 1.8, globalAcctLS: 1.2, takerLS: 1.3 }
  ];
  const mark1m = [[t0, 100, 101.2, 99.1, 100.6], [t0 + 60000, 100.6, 102, 100, 101.2]];
  const index1m = [[t0, 100, 101, 99, 100.4], [t0 + 60000, 100.4, 101.8, 99.9, 100.9]];
  const book1m = [[t0, 500, 500, 2000, 1000, 5000, 4000, 0, 0.3333, 0.2, 0.1111]];

  const frames = buildCausalMinuteTimeline({ klines1m, mark1m, index1m, metrics5m, book1m });
  assert.equal(frames.length, 3);
  // Minute 0 and Minute 1 MUST see t0 metrics (oiUsd=10000), NEVER future t0+300s (11000)!
  assert.equal(frames[0].oiUsd, 10000);
  assert.equal(frames[1].oiUsd, 10000);
  // Minute 5 (t0+300s) sees t0+300s metrics (11000) and exact +10% 5m OI delta
  assert.equal(frames[2].oiUsd, 11000);
  assert.ok(Math.abs(frames[2].oiChg5mPct - 10) < 1e-6);
  // Exact mark-index basis bps on minute 0: (100.6 - 100.4) / 100.4 * 10000 ≈ 19.92 bps
  assert.ok(frames[0].basisBps > 19 && frames[0].basisBps < 21);
  // Book OBI preserved causally
  assert.equal(frames[0].obi1, 0.3333);
  assert.equal(frames[2].obi1, 0.3333);
});
