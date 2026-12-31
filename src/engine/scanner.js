import { fetchMarketSnapshots } from '../exchanges/index.js';
import { evaluateToken } from './stateMachine.js';
import { applyMeanReversionHysteresis, computeMeanReversionScore } from './meanReversion.js';
import { evaluateMeanReversionV3 } from './meanReversionV3.js';
import { computeKrutonsMetrics } from './krutonsMetrics.js';
import { computeSystemicBreadth, assessSkewTrap, computeYangZhangVol } from './mathIndicators.js';
import { evaluateStrongLongSuite } from './strategies/strongLong.js';
import { evaluateSqueezeSurge15m } from './strategies/squeezeSurge15m.js';
import { evaluateLongWatch, recordAndCompute2mDelta } from './longWatch.js';
import { recordLiveTapeCycle, recordLiveTapeV22Cycle, makeDecisionId, dispatchV22OpenPosTelemetry } from './liveTape.js';
import { recordR29PassiveTelemetryCycle } from './r29PassiveTelemetry.js';
import { recordIndicatorMonitorScan } from './indicatorMonitor.js';
import { recordShadowWalletSqueezeScan } from '../backtest/shadowWalletSqueeze.js';
import { recordShadowWalletSqueeze2Scan } from '../backtest/shadowWalletSqueeze2.js';
import { recordShadowWalletKScan } from '../backtest/shadowWalletK.js';
import { recordShadowWalletCascadeScan } from '../backtest/shadowWalletCascade.js';
import { recordShadowWalletResMomScan } from '../backtest/shadowWalletResMom.js';
import { dispatchTransitionAlerts } from '../alerts/telegram.js';
import { recordLiveScan } from '../backtest/paperLogger.js';
import { recordShadowWalletALabScan } from '../backtest/shadowWalletALab.js';
import { recordShadowLongLab3043Scan } from '../backtest/shadowLongLab3043.js';
import { recordShadowDnBasisCarryScan } from '../backtest/shadowDnBasisCarry.js';
import { recordShadowSlSsExecScan } from '../backtest/shadowSlSsExecLab.js';
import { recordShadowWalletAM15Scan } from '../backtest/shadowWalletAM15Lab.js';
import { recordShadowCarryApexScan } from '../backtest/shadowCarryApex.js';
import { recordShadowWalletBScan } from '../backtest/shadowWalletB.js';
import { recordShadowWalletCScan, recordShadowWalletCCoreScan } from '../backtest/shadowWalletC.js';
import { recordShadowWalletC1mScan } from '../backtest/shadowWalletC1m.js';
import { recordShadowWalletDScan } from '../backtest/shadowWalletD.js';
import { recordShadowWalletD1mScan } from '../backtest/shadowWalletD1m.js';
import { recordShadowWalletEScan, recordShadowWalletECoreScan } from '../backtest/shadowWalletE.js';
import { recordShadowWalletE1mScan } from '../backtest/shadowWalletE1m.js';
import { recordShadowWalletEManualScan } from '../backtest/shadowWalletEManual.js';
import { recordManualWalletMScan } from '../backtest/manualWalletM.js';
import { CONFIG } from '../config.js';

const previousStateBySymbol = new Map();
const meanReversionStateByKey = new Map();
const priceHistoryByKey = new Map();
const scanCache = new Map();
const CACHE_TTL_MS = 12_000;

/**
 * Runs a full universe scan, evaluates every token through the 7-layer state machine,
 * tracks state transitions (e.g. NEAR_EXHAUSTION -> FLIP_SHORT), and ranks by conviction.
 */
export async function runScan({ source = CONFIG.defaultSource, limit = CONFIG.scanLimit, force = false } = {}) {
  const key = `${source}:${limit}`;
  const cached = scanCache.get(key);
  if (!force && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.payload;
  }

  const feed = await fetchMarketSnapshots(source, limit);
  const transitions = [];
  const nowMs = Date.now();
  const breadthRows = Array.isArray(feed.universeRows) && feed.universeRows.length
    ? feed.universeRows
    : feed.snapshots.map((s) => ({
        symbol: s.symbol,
        ret24Pct: s.change24hPct || 0,
        quoteVolume24h: s.quoteVolume24h || 0,
        flatBars: 0
      }));
  const systemicBreadth = computeSystemicBreadth(breadthRows);

  const results = feed.snapshots
    .map((snap) => {
      const evaluated = evaluateToken(snap);
      evaluated.strongLong = evaluateStrongLongSuite(snap);
      evaluated.squeezeSurge15m = evaluateSqueezeSurge15m(snap);
      const twoMin = recordAndCompute2mDelta(priceHistoryByKey, `${feed.source}:${evaluated.symbol}`, snap.price, nowMs);
      evaluated.longWatch = evaluateLongWatch({
        snapshot: snap,
        squeezeSurge15m: evaluated.squeezeSurge15m,
        twoMin
      });
      const lastBar = Array.isArray(snap.candles) ? snap.candles.at(-1) : null;
      const ret15Pct = lastBar && lastBar.open > 0 ? ((lastBar.close - lastBar.open) / lastBar.open) * 100 : 0;
      const rng15 = lastBar ? Math.max(1e-9, lastBar.high - lastBar.low) : 1;
      const closePosPct = lastBar ? ((lastBar.close - lastBar.low) / rng15) * 100 : 50;
      const rawMr = computeMeanReversionScore(evaluated, { ret15Pct, closePosPct, candles: snap.candles });
      evaluated.meanReversion = applyMeanReversionHysteresis(`${feed.source}:${evaluated.symbol}`, rawMr, meanReversionStateByKey);
      evaluated.meanReversionV3 = evaluateMeanReversionV3(snap, evaluated);
      evaluated.krutons = computeKrutonsMetrics(snap.candles, {
        fundingRate: snap.fundingRate || 0,
        quoteVolume24h: snap.quoteVolume24h || 0,
        spotCvdSlope: snap.spotCvdSlope || 0,
        perpCvdSlope: snap.perpCvdSlope || 0
      });
      const yzVolPct = computeYangZhangVol(snap.candles || [], 48);
      evaluated.skewTrap = assessSkewTrap({
        overboughtMR: evaluated.krutons?.overboughtMR || 0,
        yzVolPct,
        flushBreadthPct: systemicBreadth.flushBreadthPct
      });
      evaluated.yzVol15mPct = Number(yzVolPct.toFixed(2));
      const prevState = previousStateBySymbol.get(evaluated.symbol);
      if (prevState && prevState !== evaluated.state.code) {
        transitions.push({
          symbol: evaluated.symbol,
          from: prevState,
          to: evaluated.state.code,
          at: evaluated.timestamp
        });
      }
      previousStateBySymbol.set(evaluated.symbol, evaluated.state.code);
      return evaluated;
    })
    .sort((a, b) => {
      // Surface Squeeze Traps, Flips, and High-Conviction setups first
      const priority = (code) => {
        if (code === 'FORCE_EXIT') return 9;
        if (code === 'SQUEEZE_TRAP') return 8;
        if (code === 'FLIP_SHORT' || code === 'STRONG_SHORT' || code === 'STRONG_LONG' || code === 'CAPITULATION_FLIP') return 7;
        if (code === 'NEAR_EXHAUSTION') return 6;
        if (code === 'HOLD_TRAIL') return 5;
        return 1;
      };
      const pDiff = priority(b.state.code) - priority(a.state.code);
      if (pDiff !== 0) return pDiff;
      return b.convictionScore - a.convictionScore;
    });

  // Summary counts by state
  const stateCounts = {};
  for (const r of results) {
    stateCounts[r.state.code] = (stateCounts[r.state.code] || 0) + 1;
  }

  const payload = {
    source: feed.source,
    requestedSource: source,
    isFallback: feed.isFallback,
    fallbackFrom: feed.fallbackFrom || null,
    warning: feed.warning,
    activeVenues: feed.activeVenues || [],
    providers: feed.providers || [],
    scannedAt: new Date().toISOString(),
    totalScanned: results.length,
    systemicBreadth,
    stateCounts,
    transitions,
    tokens: results
  };

  // Fire opt-in Telegram alerts on actionable state transitions (non-blocking)
  if (transitions.length) {
    dispatchTransitionAlerts(transitions, results).catch(() => {});
  }

  // Forward-test paper logger: only record real live scans (skip simulator/fallback)
  if (!feed.isFallback && feed.source !== 'sim') {
    const snapMetaBySymbol = new Map();
    for (const snap of feed.snapshots) {
      const c48 = Array.isArray(snap.candles) ? snap.candles.slice(-48) : [];
      let low48 = 0;
      if (c48.length) {
        low48 = Math.min(...c48.map((c) => c.low));
      }
      snapMetaBySymbol.set(snap.symbol, { low48, nextFundingTimeMs: snap.nextFundingTimeMs || 0 });
    }
    if (process.env.LIVE_TAPE_VERSION === 'v2_2') {
      const evaluatedAtMs = nowMs;
      const cycleId = `${feed.source}:${evaluatedAtMs}`;
      const decisionIdBySym = new Map(feed.snapshots.map((s) => [s.symbol, makeDecisionId(cycleId, (s.exchange || 'UNKNOWN').toUpperCase(), s.symbol)]));
      const entryExitEvents = [];
      let openTradesSnap = [];
      recordLiveScan(feed.source, results, undefined, {
        decisionIdBySym,
        onPaperEvent: (e) => entryExitEvents.push(e),
        onOpenTradesSnapshot: (list) => { openTradesSnap = list; },
      })
        .catch(() => {})
        .then(() => {
          const telemetryMeta = dispatchV22OpenPosTelemetry(openTradesSnap, {
            cycleId,
            evaluatedAtMs,
          });
          return recordLiveTapeV22Cycle({
            source: feed.source,
            snapshots: feed.snapshots,
            evaluated: results,
            evaluatedAtMs,
            observedWallMs: Date.now(),
            entryExitEvents,
            telemetryMeta,
          });
        })
        .catch(() => {});
    } else {
      recordLiveScan(feed.source, results).catch(() => {});
    }
    recordShadowWalletALabScan(feed.source, results, { snapshots: feed.snapshots, snapMetaBySymbol }).catch(() => {});
    recordShadowLongLab3043Scan(feed.source, results, { snapshots: feed.snapshots }).catch(() => {});
    recordShadowDnBasisCarryScan(feed.source, results).catch(() => {});
    recordShadowSlSsExecScan(feed.source, results).catch(() => {});
    recordShadowCarryApexScan(feed.source, results, {
      flushRatePct: systemicBreadth?.flushBreadthPct ?? null,
      breadthPct: systemicBreadth?.breadthPct ?? null,
    }).catch(() => {});
    recordShadowWalletBScan(feed.source, results).catch(() => {});
    recordShadowWalletCScan(feed.source, results, { snapMetaBySymbol }).catch(() => {});
    recordShadowWalletCCoreScan(feed.source, results, { snapMetaBySymbol }).catch(() => {});
    recordShadowWalletC1mScan(feed.source, results, { snapMetaBySymbol }).catch(() => {});
    recordShadowWalletDScan(feed.source, results, { snapMetaBySymbol }).catch(() => {});
    recordShadowWalletD1mScan(feed.source, results, { snapMetaBySymbol }).catch(() => {});
    recordShadowWalletEScan(feed.source, results, { snapMetaBySymbol }).catch(() => {});
    recordShadowWalletECoreScan(feed.source, results, { snapMetaBySymbol }).catch(() => {});
    recordShadowWalletE1mScan(feed.source, results, { snapMetaBySymbol }).catch(() => {});
    recordShadowWalletEManualScan(feed.source, results, { snapMetaBySymbol }).catch(() => {});
    recordManualWalletMScan(feed.source, results).catch(() => {});
    recordLiveTapeCycle({ source: feed.source, snapshots: feed.snapshots, evaluated: results }).catch(() => {});
    recordR29PassiveTelemetryCycle({ feed, results, systemicBreadth, nowMs }).catch(() => {});
    recordShadowWalletAM15Scan({ feed, results, nowMs }).catch(() => {});
    recordShadowWalletSqueezeScan(feed.source, feed.snapshots).catch(() => {});
    recordShadowWalletSqueeze2Scan(feed.source, feed.snapshots).catch(() => {});
    recordShadowWalletKScan(feed.source, feed.snapshots, results).catch(() => {});
    recordShadowWalletCascadeScan(feed.source, breadthRows, feed.snapshots).catch(() => {});
    recordShadowWalletResMomScan(feed.source, breadthRows, feed.snapshots).catch(() => {});
    recordIndicatorMonitorScan(feed.source, results).catch(() => {});
  }

  scanCache.set(key, { fetchedAt: Date.now(), payload });
  return payload;
}
