import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateBookImpactBps, runAntiCheatSimulation } from '../src/backtest/antiCheatEngine.js';

function makeTimeline(sym, startTs, mins, priceFn, opts = {}) {
  const arr = [];
  for (let i = 0; i < mins; i++) {
    const ts = startTs + i * 60_000;
    const p = priceFn(i);
    arr.push({
      ts,
      o: p,
      h: opts.spikeH ? opts.spikeH(i, p) : p * 1.001,
      l: p * 0.999,
      c: p,
      markH: opts.markH ? opts.markH(i, p) : p * 1.001,
      markL: p * 0.999,
      markC: p,
      indexC: p,
      premiumC: 0,
      hasBook: true,
      bid02Usd: opts.bid02Usd ?? 500_000,
      ask02Usd: opts.ask02Usd ?? 500_000,
      bid1Usd: opts.bid1Usd ?? 2_000_000,
      ask1Usd: opts.ask1Usd ?? 2_000_000,
      bid5Usd: opts.bid5Usd ?? 10_000_000,
      ask5Usd: opts.ask5Usd ?? 10_000_000,
      obi1: opts.obi1 ? opts.obi1(i) : 0,
      takerImb1m: 0,
      hasMetrics: true,
      topPosLS: 1.5,
      globalAcctLS: 1.2
    });
  }
  return arr;
}

test('estimateBookImpactBps penalizes thin books honestly', () => {
  const thin = { hasBook: true, ask02Usd: 3_000, ask1Usd: 20_000, ask5Usd: 80_000 };
  const deep = { hasBook: true, ask02Usd: 10_000_000, ask1Usd: 50_000_000, ask5Usd: 200_000_000 };
  const impThin = estimateBookImpactBps(10_000, 'BUY', thin);
  const impDeep = estimateBookImpactBps(10_000, 'BUY', deep);
  assert.ok(impThin.totalBps > 30, `expected thin impact >30bp, got ${impThin.totalBps}`);
  assert.ok(impDeep.totalBps < 3, `expected deep impact <3bp, got ${impDeep.totalBps}`);
});

test('ANTI-CHEAT FUTURE-POISONING PROOF: corrupting all future bars changes ZERO prior decisions or fills', () => {
  const t0 = Date.UTC(2026, 11, 1, 0, 0, 0);
  const poisonAfterMin = 180;
  const poisonTs = t0 + poisonAfterMin * 60_000;

  const baseA = makeTimeline('AAA', t0, 360, (i) => 100 + Math.sin(i / 20) * 5, { obi1: (i) => Math.cos(i / 15) });
  const poisonedA = baseA.map((f, i) =>
    i > poisonAfterMin
      ? { ...f, o: 999999, h: 999999, l: 1, c: 999999, markH: 999999, markC: 999999, obi1: -1, bid02Usd: 100, ask02Usd: 100 }
      : { ...f }
  );

  const strategy = ({ view }) => {
    const a = view.AAA;
    if (!a) return [];
    const avg = a.rollingMean(30, 'obi1');
    return [{ symbol: 'AAA', targetWeight: avg > 0 ? 0.5 : -0.5 }];
  };

  const eventsBase = [];
  const eventsPoison = [];

  runAntiCheatSimulation({
    timelines: new Map([['AAA', baseA]]),
    startTs: t0,
    endTs: t0 + 359 * 60_000,
    rebalanceEveryMin: 60,
    execLatencyMin: 1,
    onRebalance: strategy,
    onAuditEvent: (e) => { if (e.ts <= poisonTs) eventsBase.push(e); }
  });

  runAntiCheatSimulation({
    timelines: new Map([['AAA', poisonedA]]),
    startTs: t0,
    endTs: t0 + 359 * 60_000,
    rebalanceEveryMin: 60,
    execLatencyMin: 1,
    onRebalance: strategy,
    onAuditEvent: (e) => { if (e.ts <= poisonTs) eventsPoison.push(e); }
  });

  assert.ok(eventsBase.length >= 2);
  assert.deepEqual(eventsPoison, eventsBase);
});

test('MARK stop-trigger ignores LAST-only phantom wick and fills real stop at next-minute open', () => {
  const t0 = Date.UTC(2026, 11, 1, 0, 0, 0);
  // Minute 5: LAST spikes to 170 (phantom wick!), MARK stays at 102 -> MARK stop must NOT trigger!
  const tl = makeTimeline('AAA', t0, 30, (i) => (i === 11 ? 165 : 100), {
    spikeH: (i, p) => (i === 5 ? 170 : i === 10 ? 170 : p),
    markH: (i, p) => (i === 5 ? 102 : i === 10 ? 162 : p)
  });

  const baseOpts = {
    timelines: new Map([['AAA', tl]]),
    startTs: t0,
    endTs: t0 + 29 * 60_000,
    rebalanceEveryMin: 999,
    execLatencyMin: 1,
    shortStopPct: 0.60,
    onRebalance: ({ ts }) => (ts === t0 ? [{ symbol: 'AAA', targetWeight: -1.0 }] : [])
  };

  const eventsMark = [];
  const resMark = runAntiCheatSimulation({ ...baseOpts, stopTrigger: 'mark', onAuditEvent: (e) => eventsMark.push(e) });
  const eventsLast = [];
  const resLast = runAntiCheatSimulation({ ...baseOpts, stopTrigger: 'last', onAuditEvent: (e) => eventsLast.push(e) });

  const stopMark = eventsMark.find((e) => e.reason === 'STOP_MARKET');
  const stopLast = eventsLast.find((e) => e.reason === 'STOP_MARKET');
  assert.equal(stopMark.ts, t0 + 11 * 60_000); // triggered on mark spike at min 10, filled at min 11 OPEN!
  assert.equal(stopLast.ts, t0 + 6 * 60_000);  // triggered prematurely on phantom LAST wick at min 5!
  assert.equal(resMark.stopCount, 1);
  assert.equal(resLast.stopCount, 1);
});

test('execLatencyMin < 1 is rejected outright', () => {
  assert.throws(() => runAntiCheatSimulation({ timelines: new Map(), startTs: 0, endTs: 0, execLatencyMin: 0, onRebalance: () => [] }));
});

test('settles 4h funding events (not just 8h) and closes exits cleanly even on zero-band bookDepth dropout', () => {
  const t0 = Date.UTC(2026, 11, 1, 0, 0, 0);
  // Minute 240 (04:00Z) is a 4h funding timestamp; at minute 180+, bookDepth drops to 0!
  const tl = makeTimeline('AAA', t0, 360, () => 100, {
    bid1Usd: 2_000_000,
    ask1Usd: 2_000_000
  }).map((f, i) => (i >= 180 ? { ...f, bid02Usd: 0, ask02Usd: 0, bid1Usd: 0, ask1Usd: 0, bid5Usd: 0, ask5Usd: 0 } : f));

  const fm = new Map([['AAA', new Map([[t0 + 4 * 3_600_000, 0.001]])]]); // 0.1% at 04:00Z (off-8h!)
  const events = [];
  const res = runAntiCheatSimulation({
    timelines: new Map([['AAA', tl]]),
    fundingMap: fm,
    startTs: t0,
    endTs: t0 + 359 * 60_000,
    rebalanceEveryMin: 300, // opens at t0, closes at t0+300m (during zero-band dropout!)
    execLatencyMin: 1,
    onRebalance: ({ ts }) => (ts === t0 ? [{ symbol: 'AAA', targetWeight: 1.0 }] : []),
    onAuditEvent: (e) => events.push(e)
  });

  // 4h funding event MUST have settled: long $10,000 * 0.001 = -$10.00
  assert.equal(res.fundingEventsApplied, 1);
  assert.ok(Math.abs(res.totalFundingUsd - (-10)) < 0.2, `expected ~-$10 funding, got ${res.totalFundingUsd}`);
  // Close order during zero-band dropout MUST have executed via conservative fallback (NOT trapped open!)
  assert.equal(res.fallbackExitCount, 1);
  assert.equal(events.length, 2);
});
