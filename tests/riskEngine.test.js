import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRiskSnapshot, evaluateRiskGate, RISK_STATES, DEFAULT_RISK_LIMITS } from '../src/engine/riskEngine.js';
import { isExcludedResMomSymbol } from '../src/backtest/shadowWalletResMom.js';

function makeFixtures(nowMs) {
  const freshIso = new Date(nowMs - 4 * 60_000).toISOString();
  return {
    nowMs,
    providerHealth: [
      { id: 'gate', status: 'ok' },
      { id: 'okx', status: 'ok' },
      { id: 'bitget', status: 'ok' },
      { id: 'mexc', status: 'ok' }
    ],
    p1: {
      lastRefreshAt: freshIso,
      lastError: null,
      lastCoverage: { btcSource: 'okx', btcBars: 32 },
      dislocations: [],
      sleeves: {
        P1_CLV_7T_V5: {
          equity: 10_000,
          openLegs: [
            { symbol: 'SOLUSDT', direction: 'LONG', source: 'gate', entryPrice: 100, lastPrice: 102, stopPrice: 0, notionalUsd: 800, beta: 1.2, lastFundRatePct: 0.01, unrealizedPct: 2, exec: { liquidityGrade: 'OK' } },
            { symbol: 'ETHUSDT', direction: 'SHORT', source: 'okx', entryPrice: 2000, lastPrice: 1980, stopPrice: 4000, notionalUsd: 800, beta: 0.9, lastFundRatePct: 0.01, unrealizedPct: 1, exec: { liquidityGrade: 'ILLIQUID_WARN' } }
          ]
        }
      }
    },
    u1: {
      primaryBook: 'U1_SUPER_X6_15',
      books: {
        U1_SUPER_X6_15: {
          id: 'U1_SUPER_X6_15',
          equity: 10_000,
          peakEquity: 10_000,
          maxDrawdownPct: 0.1,
          lastScale: 1,
          weights: { p1: 1, t1: 0, c3: 0, cash: 0 },
          p1Sleeves: ['P1_CLV_7T_V5'],
          p1Weights: [1],
          cascadeBook: 'C1',
          lastSleeveEq: { p1: 10_000, p1Sub: { P1_CLV_7T_V5: 10_000 }, t1: 10_000, c3: 10_000 },
          dailyLog: [{ day: '2026-12-28', deltaPct: 0.4 }]
        }
      }
    },
    c1: { books: { C1: { equity: 10_000, activeEpisode: null } } },
    t1: { equity: 10_000, positions: {} },
    walletsAE: {}
  };
}

test('buildRiskSnapshot returns NORMAL, computes virtual -50% LONG stop, advisory VT, funding coverage, and exact stressMatrix', () => {
  const nowMs = Date.parse('2026-12-28T18:00:00Z');
  const f = makeFixtures(nowMs);
  // Feed 16 days of volatile daily returns (RV20 >> 25%) — VT must stay ADVISORY_ONLY (scale remains 1.0!)
  f.u1.books.U1_SUPER_X6_15.dailyLog = Array.from({ length: 16 }, (_, i) => ({ day: `2026-12-${28 - i}`, deltaPct: i % 2 === 0 ? 4 : -4 }));
  const snap = buildRiskSnapshot(f);

  assert.equal(snap.mode, 'READ_ONLY_RISK_ENGINE_V2');
  assert.equal(snap.state, RISK_STATES.NORMAL);
  assert.equal(snap.recommendedRiskScale, 1);
  assert.equal(snap.volatility.vtMode, 'ADVISORY_ONLY');
  assert.equal(snap.volatility.vtStatus, 'ADVISORY_ONLY');
  assert.ok(snap.volatility.vtRecommendedScale < 1);
  assert.equal(snap.exposure.grossFrac, 0.16);
  assert.equal(snap.exposure.netUsd, 0);
  assert.equal(snap.concentration.maxVenueFrac, 0.5);
  assert.equal(snap.radarSummary.fundingCoveragePct, 100);
  assert.equal(snap.radarSummary.illiquidCount, 1);
  assert.equal(snap.venues.healthyCount, 4);
  assert.equal(snap.triggers.length, 0);

  // Virtual -50% stop on LONG SOLUSDT (entry 100 -> stop 50, live 102 -> dist 50.98%)
  const sol = snap.openPositions.find((p) => p.symbol === 'SOLUSDT');
  assert.equal(sol.stopIsVirtual, true);
  assert.equal(sol.stopPrice, 50);
  assert.equal(sol.distToSlPct, 50.98);

  // Exact 4-scenario stressMatrix math
  assert.equal(snap.stressMatrix.scenarios.length, 4);
  const btcCrash = snap.stressMatrix.scenarios.find((s) => s.id === 'btcCrash15');
  // SOL LONG: 800 * (-0.25 * 1.2 = -0.30) = -240; ETH SHORT: -800 * (-0.25 * 0.9 = -0.225) = +180 => -60
  assert.equal(btcCrash.pnlUsd, -60);
  const sq = snap.stressMatrix.scenarios.find((s) => s.id === 'shortSqueezeTop3_40');
  assert.equal(sq.pnlUsd, -320); // -800 * 0.40
  const vz = snap.stressMatrix.scenarios.find((s) => s.id === 'largestVenueFrozen');
  assert.equal(vz.pnlUsd, -80); // -800 * 0.10
  const fs = snap.stressMatrix.scenarios.find((s) => s.id === 'fundingShock50bp7d');
  assert.equal(fs.pnlUsd, -56); // -1600 * 0.005 * 7
  assert.equal(snap.stressMatrix.worstStressLossPct, -3.2);
});

test('buildRiskSnapshot catches BETA_BLIND, intraday live DD via lastSleeveEq, C1/T1 Radar rows, and GPROUSDT leak', () => {
  const nowMs = Date.parse('2026-12-28T18:00:00Z');

  // 1) BETA_BLIND when >=10 P1 legs are all stuck at beta=1.0
  const fBeta = makeFixtures(nowMs);
  fBeta.p1.lastCoverage = { btcSource: 'gate' };
  fBeta.p1.sleeves.P1_CLV_7T_V5.openLegs = Array.from({ length: 12 }, (_, i) => ({
    symbol: `ALT${i}USDT`, direction: i < 6 ? 'LONG' : 'SHORT', source: 'okx',
    entryPrice: 10, lastPrice: 10, stopPrice: 0, notionalUsd: 300, beta: 1, lastFundRatePct: 0.01, unrealizedPct: 0
  }));
  const sBeta = buildRiskSnapshot(fBeta);
  assert.equal(sBeta.radarSummary.betaBlind, true);
  assert.ok(sBeta.triggers.some((t) => t.code === 'BETA_BLIND'));
  assert.match(sBeta.stressMatrix.scenarios.find((s) => s.id === 'btcCrash15').note, /BLIND/);
  assert.equal(sBeta.state, RISK_STATES.BRAKE); // okx 100% also triggers venue concentration!

  // 2) Intraday mark-to-market DD triggers HALT before 00:00Z rotation
  const fIntraday = makeFixtures(nowMs);
  fIntraday.p1.sleeves.P1_CLV_7T_V5.equity = 8800; // -12% live intraday move!
  const sIntra = buildRiskSnapshot(fIntraday);
  assert.equal(sIntra.volatility.intradayDeltaPct, -12);
  assert.equal(sIntra.state, RISK_STATES.HALT);
  assert.ok(sIntra.triggers.some((t) => t.code === 'DAILY_LOSS_HALT'));

  // 3) C1 active episode + T1 positions appear inside Radar, and GPROUSDT is flagged as STOCK_PERP
  assert.equal(isExcludedResMomSymbol('GPROUSDT'), true);
  const fCt = makeFixtures(nowMs);
  fCt.u1.books.U1_SUPER_X6_15.weights = { p1: 0.6, t1: 0.2, c3: 0.2, cash: 0 };
  fCt.c1.books.C1.activeEpisode = {
    source: 'okx',
    legCount: 1,
    legs: [{ symbol: 'GPROUSDT', closed: false, lastPrice: 0.93, tranches: [{ status: 'OPEN', entryPrice: 1.0, frac: 1 }] }]
  };
  fCt.t1.positions = {
    AVAXUSDT: { weight: 0.5, source: 'gate', entryPrice: 20, livePrice: 22 }
  };
  const sCt = buildRiskSnapshot(fCt);
  assert.ok(sCt.openPositions.some((r) => r.wallet === 'C1' && r.symbol === 'GPROUSDT' && r.flags.includes('STOCK_PERP')));
  assert.ok(sCt.openPositions.some((r) => r.wallet === 'T1' && r.symbol === 'AVAXUSDT'));
  assert.equal(sCt.radarSummary.stockPerpCount, 1);

  // 4) Virtual LONG stop flags NEAR_SL when livePrice approaches entryPrice * 0.5
  const fLongSl = makeFixtures(nowMs);
  fLongSl.p1.sleeves.P1_CLV_7T_V5.openLegs[0].lastPrice = 54; // 7.4% above virtual stop 50
  const sLongSl = buildRiskSnapshot(fLongSl);
  assert.ok(sLongSl.openPositions.find((p) => p.symbol === 'SOLUSDT').flags.includes('NEAR_SL'));
});

test('buildRiskSnapshot escalates to HALT on gross>1x, NaN leg, stale P1, daily loss, and respects Phase 56B 25%/35% coin caps', () => {
  const nowMs = Date.parse('2026-12-28T18:00:00Z');
  assert.equal(DEFAULT_RISK_LIMITS.maxSingleCoinWarnFrac, 0.25);
  assert.equal(DEFAULT_RISK_LIMITS.maxSingleCoinBlockFrac, 0.35);

  const f1 = makeFixtures(nowMs);
  f1.p1.sleeves.P1_CLV_7T_V5.openLegs[0].notionalUsd = 15_000;
  assert.equal(buildRiskSnapshot(f1).state, RISK_STATES.HALT);

  const f2 = makeFixtures(nowMs);
  f2.p1.sleeves.P1_CLV_7T_V5.openLegs[0].lastPrice = NaN;
  assert.equal(buildRiskSnapshot(f2).state, RISK_STATES.HALT);

  const f3 = makeFixtures(nowMs);
  f3.p1.lastRefreshAt = new Date(nowMs - 90 * 60_000).toISOString();
  assert.equal(buildRiskSnapshot(f3).state, RISK_STATES.HALT);

  // DD 9% hysteresis
  const fDd = makeFixtures(nowMs);
  fDd.u1.books.U1_SUPER_X6_15.equity = 9100;
  fDd.u1.books.U1_SUPER_X6_15.peakEquity = 10_000;
  assert.equal(buildRiskSnapshot({ ...fDd, prevBrakeActive: false }).ddBrakeActive, false);
  const sHold = buildRiskSnapshot({ ...fDd, prevBrakeActive: true });
  assert.equal(sHold.ddBrakeActive, true);
  assert.equal(sHold.state, RISK_STATES.BRAKE);
  assert.equal(sHold.recommendedRiskScale, 0.6);

  // Coin at 22% (normal P90 in 7Y) must stay PASS; 28% CAUTION; 38% BRAKE
  const f22 = makeFixtures(nowMs);
  f22.p1.sleeves.P1_CLV_7T_V5.openLegs[0].notionalUsd = 2200;
  assert.equal(buildRiskSnapshot(f22).checks.find((c) => c.name === 'coin_concentration').status, 'PASS');
  f22.p1.sleeves.P1_CLV_7T_V5.openLegs[0].notionalUsd = 2800;
  assert.equal(buildRiskSnapshot(f22).checks.find((c) => c.name === 'coin_concentration').status, 'CAUTION');
  f22.p1.sleeves.P1_CLV_7T_V5.openLegs[0].notionalUsd = 3800;
  assert.equal(buildRiskSnapshot(f22).checks.find((c) => c.name === 'coin_concentration').status, 'BRAKE');
});

test('evaluateRiskGate closes .slice(0,40) dislocation bypass, enforces venue concentration & NaN guards, and ALWAYS allows valid closes', () => {
  const nowMs = Date.parse('2026-12-28T18:00:00Z');

  // 1) Regression: 45 dislocated coins — #44 drops outside `.slice(0, 40)` UI cap, MUST still be blocked!
  const fBig = makeFixtures(nowMs);
  fBig.p1.sleeves.P1_CLV_7T_V5.openLegs = Array.from({ length: 45 }, (_, i) => ({
    symbol: `COIN${i}USDT`, direction: i % 2 === 0 ? 'LONG' : 'SHORT', source: i % 2 === 0 ? 'gate' : 'okx',
    entryPrice: 10, lastPrice: 10, stopPrice: i % 2 === 0 ? 0 : 20, notionalUsd: 100, beta: 1.0 + i * 0.01,
    lastFundRatePct: 0.01, unrealizedPct: 0
  }));
  fBig.p1.dislocations = Array.from({ length: 45 }, (_, i) => ({
    symbol: `COIN${i}USDT`, maxDevPct: 30, outliers: [{ venue: 'okx', devPct: 30 }]
  }));
  const sBig = buildRiskSnapshot(fBig);
  assert.equal(sBig.openPositions.length, 40);
  const droppedSym = sBig.dislocatedSymbols.find((sym) => !sBig.openPositions.some((p) => p.symbol === sym));
  assert.ok(droppedSym, 'Expected at least 1 dislocated symbol beyond the 40-row UI cap');
  const dislocRes = evaluateRiskGate({ snapshot: sBig, order: { symbol: droppedSym, venue: 'okx', currentUsd: 0, targetUsd: 300 } });
  assert.equal(dislocRes.verdict, 'BLOCK');
  assert.ok(dislocRes.reasons.includes('PERP_DISLOCATION_>=15%'));

  // 2) NaN / Infinity / empty symbol MUST be blocked BEFORE risk-reducing shortcut
  const cleanSnap = buildRiskSnapshot(makeFixtures(nowMs));
  assert.equal(evaluateRiskGate({ snapshot: cleanSnap, order: { symbol: 'SOLUSDT', venue: 'gate', currentUsd: 800, targetUsd: NaN } }).verdict, 'BLOCK');
  assert.equal(evaluateRiskGate({ snapshot: cleanSnap, order: { symbol: 'SOLUSDT', venue: 'gate', currentUsd: 0, targetUsd: Infinity } }).verdict, 'BLOCK');
  assert.equal(evaluateRiskGate({ snapshot: cleanSnap, order: { symbol: '', venue: 'gate', currentUsd: 0, targetUsd: 100 } }).verdict, 'BLOCK');
  assert.ok(evaluateRiskGate({ snapshot: cleanSnap, order: { symbol: 'SOLUSDT', venue: 'gate', currentUsd: 800, targetUsd: NaN } }).reasons.includes('INVALID_ORDER_INPUT'));

  // 3) Venue concentration veto blocks piling more risk onto >70% venue, while allowing diversification to bitget
  const fVc = makeFixtures(nowMs);
  fVc.p1.sleeves.P1_CLV_7T_V5.openLegs = [
    { symbol: 'SOLUSDT', direction: 'LONG', source: 'okx', entryPrice: 100, lastPrice: 100, stopPrice: 0, notionalUsd: 2400, beta: 1.2, lastFundRatePct: 0.01, unrealizedPct: 0 },
    { symbol: 'ETHUSDT', direction: 'SHORT', source: 'mexc', entryPrice: 2000, lastPrice: 2000, stopPrice: 4000, notionalUsd: 600, beta: 0.9, lastFundRatePct: 0.01, unrealizedPct: 0 }
  ];
  const sVc = buildRiskSnapshot(fVc);
  const okxMore = evaluateRiskGate({ snapshot: sVc, order: { symbol: 'BTCUSDT', venue: 'okx', currentUsd: 0, targetUsd: 500 } });
  assert.equal(okxMore.verdict, 'BLOCK');
  assert.ok(okxMore.reasons.some((r) => r.startsWith('VENUE_CONCENTRATION_OKX_')));
  const bgOrder = evaluateRiskGate({ snapshot: sVc, order: { symbol: 'BTCUSDT', venue: 'bitget', currentUsd: 0, targetUsd: 500 } });
  assert.equal(bgOrder.verdict, 'REDUCE'); // BRAKE active (okx 80%), but allowed on bitget!
  assert.equal(bgOrder.scale, 0.6);

  // 4) Stock perp GPROUSDT, >35% coin cap, turnover >50%, clean BTCUSDT ALLOW, and HALT valid close ALLOW
  assert.equal(evaluateRiskGate({ snapshot: cleanSnap, order: { symbol: 'GPROUSDT', venue: 'gate', currentUsd: 0, targetUsd: 500 } }).verdict, 'BLOCK');
  assert.equal(evaluateRiskGate({ snapshot: cleanSnap, order: { symbol: 'BTCUSDT', venue: 'gate', currentUsd: 0, targetUsd: 3800 } }).verdict, 'BLOCK');
  assert.equal(evaluateRiskGate({ snapshot: cleanSnap, order: { symbol: 'BTCUSDT', venue: 'gate', currentUsd: 0, targetUsd: 1000 }, dayTurnoverFrac: 0.45 }).verdict, 'BLOCK');
  assert.equal(evaluateRiskGate({ snapshot: cleanSnap, order: { symbol: 'BTCUSDT', venue: 'gate', currentUsd: 0, targetUsd: 500 } }).verdict, 'ALLOW');

  const fHalt = makeFixtures(nowMs);
  fHalt.u1.books.U1_SUPER_X6_15.dailyLog = [{ day: '2026-12-28', deltaPct: -15 }];
  const sHalt = buildRiskSnapshot(fHalt);
  assert.equal(sHalt.state, RISK_STATES.HALT);
  assert.equal(evaluateRiskGate({ snapshot: sHalt, order: { symbol: 'SOLUSDT', venue: 'gate', currentUsd: 800, targetUsd: 1000 } }).verdict, 'BLOCK');
  assert.equal(evaluateRiskGate({ snapshot: sHalt, order: { symbol: 'SOLUSDT', venue: 'gate', currentUsd: 800, targetUsd: 0 } }).verdict, 'ALLOW');
  assert.equal(evaluateRiskGate({ snapshot: sHalt, order: { symbol: 'SOLUSDT', venue: 'gate', currentUsd: 800, targetUsd: -200 } }).verdict, 'BLOCK');
});
