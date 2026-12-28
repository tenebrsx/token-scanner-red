import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPreTradeReconciliation, buildExecutionTickets } from '../src/engine/preTradeReconcile.js';

function baseFixtures(nowMs) {
  const freshIso = new Date(nowMs - 5 * 60_000).toISOString();
  return {
    nowMs,
    p1: {
      lastRefreshAt: freshIso,
      lastError: null,
      dislocations: [
        { symbol: 'ANTUSDT', outliers: [{ venue: 'spot', devPct: 95 }] },
        { symbol: 'INITUSDT', outliers: [{ venue: 'okx', devPct: 17 }] }
      ],
      execTelemetry: {
        bySymbol: {
          SOLUSDT: { maxSafeOrder20bpUsd: 8000, askDepth02Usd: 40_000, bidDepth02Usd: 40_000, impact10kBps: 5, estLimitSavingsBps: 5.5 },
          INITUSDT: { maxSafeOrder20bpUsd: 4000, askDepth02Usd: 10_000, bidDepth02Usd: 10_000, impact10kBps: 12, estLimitSavingsBps: 9.0 }
        }
      },
      sleeves: {
        P1_CLV_7T_V2: {
          equity: 10_000,
          openLegs: [
            { symbol: 'SOLUSDT', direction: 'LONG', notionalUsd: 2_000, source: 'okx' },
            { symbol: 'INITUSDT', direction: 'SHORT', notionalUsd: 1_000, source: 'okx' },
            { symbol: 'ANTUSDT', direction: 'LONG', notionalUsd: 1_500, source: 'bitget' }
          ]
        },
        P1_FAST_3T_V2: {
          equity: 10_000,
          openLegs: [
            { symbol: 'SOLUSDT', direction: 'LONG', notionalUsd: 2_000, source: 'okx' }
          ]
        }
      }
    },
    u1: {
      primaryBook: 'U1_SUPER_X2',
      books: {
        U1_SUPER_X2: {
          id: 'U1_SUPER_X2',
          cascadeBook: 'C1',
          p1Sleeves: ['P1_CLV_7T_V2', 'P1_FAST_3T_V2'],
          lastScale: 1,
          weights: { c3: 0, t1: 0, p1: 1, cash: 0, gross: 1 }
        }
      }
    },
    c1: { books: { C1: { activeEpisode: null } } },
    t1: { exposurePct: 0, positions: {} }
  };
}

test('buildPreTradeReconciliation nets 50/50 sleeves, slices by safe20, and blocks perp dislocations only', () => {
  const nowMs = Date.parse('2026-12-28T06:30:00Z');
  const rep = buildPreTradeReconciliation({
    ...baseFixtures(nowMs),
    accountEquityUsd: 10_000,
    livePositions: { SOLUSDT: 500 }
  });

  // SOL target = 0.5*2000 + 0.5*2000 = 2000; live = 500 => netted BUY 1500 <= 0.05 * 40000 (2000) => PASS5_TO_TWAP30
  const solOrd = rep.deltaOrders.find((o) => o.symbol === 'SOLUSDT');
  assert.equal(solOrd.side, 'BUY');
  assert.equal(solOrd.deltaUsd, 1500);
  assert.equal(solOrd.recommendedSlices, 1);
  assert.equal(solOrd.execStyle, 'PASS5_TO_TWAP30');
  assert.equal(solOrd.execPlan.policy, 'PASS5_TO_TWAP30');

  // Check ADAPT dynamic slicing on a larger equity account ($100k -> SOL $20k > 0.05*40k => ceil(20000/2000)=10 slices!)
  const repBig = buildPreTradeReconciliation({ ...baseFixtures(nowMs), accountEquityUsd: 100_000 });
  const solBig = repBig.deltaOrders.find((o) => o.symbol === 'SOLUSDT');
  assert.equal(solBig.deltaUsd, 20_000);
  assert.equal(solBig.execStyle, 'SLICED_P5_TWAP');
  assert.equal(solBig.recommendedSlices, 10);
  assert.ok(repBig.execSummary.totalEstCostBps >= 0);

  // ANTUSDT has spot-only ticker collision -> NOT blocked!
  assert.ok(rep.deltaOrders.some((o) => o.symbol === 'ANTUSDT'));
  // INITUSDT has real perp-vs-perp dislocation -> BLOCKED!
  assert.equal(rep.blockedOrders.length, 1);
  assert.equal(rep.blockedOrders[0].symbol, 'INITUSDT');
  assert.equal(rep.status, 'WARN');
});

test('buildPreTradeReconciliation returns BLOCKED when gross > 1.0x or P1 snapshot stale', () => {
  const nowMs = Date.parse('2026-12-28T06:30:00Z');
  const fix = baseFixtures(nowMs);
  fix.p1.sleeves.P1_CLV_7T_V2.openLegs[0].notionalUsd = 18_000; // pushes gross > 1.0x
  const r1 = buildPreTradeReconciliation({ ...fix, accountEquityUsd: 10_000 });
  assert.equal(r1.status, 'BLOCKED');
  assert.equal(r1.checks.find((c) => c.name === 'gross_leverage').status, 'BLOCKED');

  const fix2 = baseFixtures(nowMs);
  fix2.p1.lastRefreshAt = new Date(nowMs - 120 * 60_000).toISOString();
  const r2 = buildPreTradeReconciliation({ ...fix2, accountEquityUsd: 10_000 });
  assert.equal(r2.status, 'BLOCKED');
  assert.equal(r2.checks.find((c) => c.name === 'snapshot_freshness').status, 'BLOCKED');
});

test('buildPreTradeReconciliation blocks dislocated sign-flips, prevents C1 surviving-leg concentration, drops net-zero targets, and checks T1 freshness', () => {
  const nowMs = Date.parse('2026-12-28T06:30:00Z');
  const fix = baseFixtures(nowMs);
  // Sign-flip on dislocated INITUSDT (cur +$1000 LONG -> tgt -$500 SHORT has |tgt| < |cur| yet flips side!)
  const flipRep = buildPreTradeReconciliation({ ...fix, accountEquityUsd: 10_000, livePositions: { INITUSDT: 1000 } });
  assert.ok(flipRep.blockedOrders.some((o) => o.symbol === 'INITUSDT'));

  // C1 surviving-leg concentration: 1 active leg out of original legCount=10 -> 10% of effCW (NOT 100%!)
  const cFix = baseFixtures(nowMs);
  cFix.u1.books.U1_SUPER_X2.weights = { c3: 0.20, t1: 0, p1: 0.80, cash: 0, gross: 1 };
  cFix.c1.books.C1.activeEpisode = { legCount: 10, legs: [{ symbol: 'AVAXUSDT', closed: false, source: 'okx' }] };
  const cRep = buildPreTradeReconciliation({ ...cFix, accountEquityUsd: 10_000 });
  const avax = cRep.targetPositions.find((p) => p.symbol === 'AVAXUSDT');
  assert.equal(avax.targetUsd, 200);

  // Net-zero crossed symbol (CLV +$1000 LONG, FAST -$1000 SHORT) dropped from targetPositions
  const zFix = baseFixtures(nowMs);
  zFix.p1.sleeves.P1_CLV_7T_V2.openLegs = [{ symbol: 'BTCUSDT', direction: 'LONG', notionalUsd: 1000, source: 'okx' }];
  zFix.p1.sleeves.P1_FAST_3T_V2.openLegs = [{ symbol: 'BTCUSDT', direction: 'SHORT', notionalUsd: 1000, source: 'okx' }];
  const zRep = buildPreTradeReconciliation({ ...zFix, accountEquityUsd: 10_000 });
  assert.equal(zRep.targetPositions.some((p) => p.symbol === 'BTCUSDT'), false);

  // Stale T1 snapshot (>48h) while T1 carries active weight -> BLOCKED
  const tFix = baseFixtures(nowMs);
  tFix.u1.books.U1_SUPER_X2.weights = { c3: 0, t1: 0.20, p1: 0.80, cash: 0, gross: 1 };
  tFix.t1 = { exposurePct: 20, lastRefreshAt: new Date(nowMs - 72 * 3_600_000).toISOString(), positions: { BTCUSDT: { weight: 1, source: 'okx' } } };
  const tRep = buildPreTradeReconciliation({ ...tFix, accountEquityUsd: 10_000 });
  assert.equal(tRep.checks.find((c) => c.name === 'snapshot_freshness').status, 'BLOCKED');
});

test('buildExecutionTickets uses verified multipliers, flags missing multipliers, and attaches V4/V5 resting TP/SL levels', () => {
  const nowMs = Date.parse('2026-12-28T06:30:00Z');
  const recon = {
    bookId: 'U1_SUPER_X6_15',
    accountEquityUsd: 10_000,
    status: 'READY',
    deltaOrders: [
      { symbol: 'AAAUSDT', venue: 'gate', side: 'SELL', targetUsd: -1000, deltaUsd: 1000, execStyle: 'PASS5', recommendedSlices: 1, execPlan: { venueSplits: [{ limitPostOnlyPrice: 10 }] } },
      { symbol: 'BBBUSDT', venue: 'okx', side: 'SELL', targetUsd: -500, deltaUsd: 500, execStyle: 'PASS5', recommendedSlices: 1, execPlan: { venueSplits: [{ limitPostOnlyPrice: 20 }] } },
      { symbol: 'CCCUSDT', venue: 'bitget', side: 'BUY', targetUsd: 400, deltaUsd: 400, execStyle: 'PASS5', recommendedSlices: 1, execPlan: { venueSplits: [{ limitPostOnlyPrice: 8 }] } }
    ],
    blockedOrders: []
  };
  const p1 = {
    execTelemetry: { bySymbol: {} },
    sleeves: {
      P1_CLV_7T_V5: {
        openLegs: [
          { symbol: 'AAAUSDT', rv20Pct: 5 },   // 6*5 = 30%
          { symbol: 'BBBUSDT', rv20Pct: 12 }   // 6*12 = 72% -> clamped 55%
        ]
      }
    }
  };
  const scales = {
    gateQuanto: new Map([['AAAUSDT', 10]]), // 1000 / (10 * 10) = 10 contracts
    okxCtVal: new Map(),                    // missing -> MUST flag MULTIPLIER_MISSING (no silent 1!)
    mexcSize: new Map()
  };
  const out = buildExecutionTickets({ recon, p1, scales, nowMs });
  assert.equal(out.mode, 'READ_ONLY_TICKETS_ZERO_KEYS');
  assert.equal(out.totalTickets, 3);
  assert.equal(out.readyCount, 2); // AAA + CCC ready; BBB missing mult
  assert.match(out.timingAdvice, /00:00Z/);

  const tA = out.tickets.find((t) => t.symbol === 'AAAUSDT');
  assert.equal(tA.ticketStatus, 'DRY_RUN_READY');
  assert.equal(tA.contractMult, 10);
  assert.equal(tA.contractQty, 10);
  assert.equal(tA.restShortTpPct, 30);
  assert.equal(tA.restShortTpPx, 7);
  assert.equal(tA.restShortSlPct, 100);
  assert.equal(tA.restShortSlPx, 20);
  assert.equal(tA.liqBufferPct, 99);

  const tB = out.tickets.find((t) => t.symbol === 'BBBUSDT');
  assert.equal(tB.ticketStatus, 'MULTIPLIER_MISSING');
  assert.equal(tB.contractQty, null);
  assert.equal(tB.restShortTpPct, 55); // clamped at 55%

  const tC = out.tickets.find((t) => t.symbol === 'CCCUSDT');
  assert.equal(tC.ticketStatus, 'DRY_RUN_READY');
  assert.equal(tC.contractMult, 1); // Bitget quotes in base units
  assert.equal(tC.contractQty, 50);
  assert.equal(tC.restShortTpPct, null); // LONG side has no short TP

  // V4 emits fixed 35% resting TP
  const outV4 = buildExecutionTickets({ recon: { ...recon, bookId: 'U1_SUPER_X5' }, p1, scales, nowMs });
  assert.equal(outV4.tickets[0].restShortTpPct, 35);
});
