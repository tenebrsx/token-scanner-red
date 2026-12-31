/**
 * Unified System Diagnostics & Live-vs-Backtest Drift Engine (Port 3045 Sandbox)
 *
 * Aggregates:
 *   1. Loop liveness & stale-bar alerts (WARMUP_BLOCKED, STALE > 16m, CIRCUIT_BREAKER, HTTP 418/429 counts)
 *   2. v6-B live-vs-backtest drift per bucket (FLUSH_L 188bps, CALM_L 99bps + 72.0% stop-fill baseline,
 *      SQ_BLEED 146bps) & portfolio PF/MaxDD vs 100-seed Monte Carlo p05-p95 bounds
 *   3. Fleet health across active `data/paper_trades_*.json` runners (stale timestamps & zero-OBI venue ticks)
 */

import fs from 'node:fs';
import path from 'node:path';

const STALE_15M_MS = 16 * 60 * 1000;
const STALE_ACTIVE_RUNNER_MS = 35 * 60 * 1000;
const STALE_SLOW_REBALANCE_MS = 9 * 60 * 60 * 1000; // 8h rebalance books (carry_apex, p1, u1)

const SLOW_RUNNER_FILES = new Set([
  'paper_trades_carry_apex.json',
  'paper_trades_wallet_p1.json',
  'paper_trades_wallet_u1.json',
  'paper_trades_wallet_resmom.json',
  'paper_trades_wallet_trend.json',
  'paper_trades_wallet_cascade.json'
]);

export const V6B_BACKTEST_BASELINES = {
  buckets: {
    FLUSH_L: { ceilingBps: 188, warnBps: 140, pf: 1.30, wrPct: 50.9, avgPct: 1.48 },
    CALM_L: { ceilingBps: 99, warnBps: 75, pf: 1.10, wrPct: 41.7, avgPct: 0.59, stopFillBaselinePct: 72.0 },
    SQ_BLEED: { ceilingBps: 146, warnBps: 110, pf: 1.29, wrPct: 54.6, avgPct: 1.06 }
  },
  monteCarlo100Seed: {
    real040: {
      uwPf: [1.10, 1.15],
      nwPf: [1.12, 1.19],
      maxDdPct: [18.62, 27.87],
      netPct: [103.39, 180.92]
    },
    stress070: {
      uwPf: [1.04, 1.09],
      nwPf: [1.06, 1.12],
      maxDdPct: [21.12, 30.98],
      netPct: [43.17, 98.12]
    }
  }
};

export const V7_SNIPER_BACKTEST_BASELINES = {
  buckets: {
    FLUSH_L: { ceilingBps: 242, warnBps: 180, pf: 1.40, wrPct: 48.6, avgPct: 2.02 },
    SQ_BLEED: { ceilingBps: 132, warnBps: 100, pf: 1.24, wrPct: 53.1, avgPct: 0.92 }
  },
  v7A2Baseline: {
    real040: { netPct: 85.8, cagr: 67.5, pf: 1.30, maxDdPct: 16.9 },
    stress070: { netPct: 57.7, cagr: 46.1, pf: 1.23, maxDdPct: 19.5 }
  }
};

export const INV8H_BACKTEST_BASELINES = {
  bucket: {
    ceilingBps: 427,
    warnBps: 250,
    pf18m1m: 3.22,
    wrPct18m1m: 54.2,
    avgPct18m1m: 4.02,
    maxDdPct18m1m: 2.65,
    pf6y: 3.87
  }
};

function extractRunnerTrades(obj) {
  const trades = [];
  if (!obj || typeof obj !== 'object') return trades;
  const pushFrom = (container) => {
    if (!container || typeof container !== 'object') return;
    if (Array.isArray(container.openTrades)) trades.push(...container.openTrades.slice(-25));
    if (Array.isArray(container.closedTrades)) trades.push(...container.closedTrades.slice(-25));
  };
  pushFrom(obj);
  if (obj.books && typeof obj.books === 'object') {
    for (const b of Object.values(obj.books)) pushFrom(b);
  }
  return trades;
}

function extractRunnerTimestamp(obj, mtimeMs) {
  const candidates = [
    obj?.lastUpdatedAt,
    obj?.lastRefreshAt,
    obj?.updatedAt,
    obj?.savedAt
  ];
  let best = 0;
  for (const c of candidates) {
    if (!c) continue;
    const t = typeof c === 'number' ? c : Date.parse(c);
    if (Number.isFinite(t) && t > best) best = t;
  }
  return Math.max(best, Number(mtimeMs || 0));
}

export function scanFleetPaperRunners(dataDir, nowMs = Date.now()) {
  const runners = [];
  if (!dataDir || !fs.existsSync(dataDir)) return runners;

  const files = fs.readdirSync(dataDir)
    .filter((f) => /^paper_trades.*\.json$/i.test(f) && !f.endsWith('.bak') && !f.includes('.tmp'))
    .sort();

  for (const file of files) {
    const fullPath = path.join(dataDir, file);
    try {
      const stat = fs.statSync(fullPath);
      const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      const lastTs = extractRunnerTimestamp(raw, stat.mtimeMs);
      const ageMs = Math.max(0, nowMs - lastTs);
      const isSlow = SLOW_RUNNER_FILES.has(file);
      const staleThresholdMs = isSlow ? STALE_SLOW_REBALANCE_MS : STALE_ACTIVE_RUNNER_MS;
      const trades = extractRunnerTrades(raw);

      let zeroObiCount = 0;
      let zeroObiMexcCount = 0;
      for (const tr of trades) {
        const obi = tr?.obiPct ?? tr?.snapshotMetrics?.obiPct;
        const venue = String(tr?.exchange || tr?.source || tr?.venue || tr?.snapshotMetrics?.exchange || '').toUpperCase();
        if (obi === 0) {
          zeroObiCount += 1;
          if (venue.includes('MEXC')) zeroObiMexcCount += 1;
        }
      }

      const activeBooks = raw?.books && typeof raw.books === 'object' ? Object.keys(raw.books).length : 1;
      const hasActivity = trades.length > 0 || Boolean(raw?.lastUpdatedAt || raw?.lastRefreshAt);
      const status = !hasActivity
        ? 'IDLE'
        : ageMs > staleThresholdMs
          ? 'STALE'
          : zeroObiCount >= 3
            ? 'DATA_WARN'
            : 'OK';

      runners.push({
        file,
        books: activeBooks,
        status,
        cadence: isSlow ? '8h' : 'active',
        lastUpdatedIso: lastTs > 0 ? new Date(lastTs).toISOString() : null,
        ageMinutes: Number((ageMs / 60_000).toFixed(1)),
        sampledTrades: trades.length,
        zeroObiCount,
        zeroObiMexcCount
      });
    } catch (err) {
      runners.push({
        file,
        books: 0,
        status: 'READ_ERROR',
        error: err.message
      });
    }
  }
  return runners;
}

export function buildSystemDiagnostics({ v6bController, v7Controller = null, inv8hController = null, dataDir, nowMs = Date.now() }) {
  const sc = v6bController ? v6bController.getScorecard() : null;
  const alab = v6bController ? v6bController.getALabPayload()?.books?.V6B_CHAMPION_SHADOW : null;
  const alerts = [];

  // 1. v6-B Loop Liveness & Feed Errors
  const lastCloseTs = Number(sc?.lastProcessedCloseTime || 0);
  const barAgeMs = lastCloseTs > 0 ? Math.max(0, nowMs - lastCloseTs) : null;
  const warmedUp = Boolean(sc?.warmedUp);
  const isStale = warmedUp && barAgeMs != null && barAgeMs > STALE_15M_MS;
  const cbTripped = Boolean(sc?.circuitBreakerTripped);

  let v6bStatus = 'OK';
  if (cbTripped) {
    v6bStatus = 'CIRCUIT_BREAKER';
    alerts.push({
      severity: 'critical',
      code: 'CIRCUIT_BREAKER',
      engine: 'v6-B (#57)',
      message: `Circuit breaker tripped: ${sc?.circuitBreakerReason || 'friction ceiling'}`
    });
  } else if (!warmedUp) {
    v6bStatus = 'WARMUP_BLOCKED';
    alerts.push({
      severity: 'critical',
      code: 'WARMUP_BLOCKED',
      engine: 'v6-B (#57)',
      message: sc?.lastError || 'Warmup incomplete (< 200 closed 15m bars); retrying every 60s'
    });
  } else if (isStale) {
    v6bStatus = 'STALE';
    alerts.push({
      severity: 'critical',
      code: 'STALE',
      engine: 'v6-B (#57)',
      message: `Last closed 15m bar was ${(barAgeMs / 60_000).toFixed(1)}m ago (> 16m threshold)`
    });
  }

  // Per-venue HTTP 418/429 totals
  const feedStats = sc?.feedStats || {};
  let totalHttp418 = 0;
  let totalHttp429 = 0;
  for (const [venue, st] of Object.entries(feedStats)) {
    const c418 = Number(st?.http418 || 0);
    const c429 = Number(st?.http429 || 0);
    totalHttp418 += c418;
    totalHttp429 += c429;
    if (c418 > 0 || c429 > 0) {
      alerts.push({
        severity: 'warn',
        code: c418 > 0 ? 'HTTP_418' : 'HTTP_429',
        engine: `feed:${venue}`,
        message: `${venue} returned ${c418}x HTTP 418, ${c429}x HTTP 429 (active feed: ${sc?.activeFeedVenue || 'unknown'})`
      });
    }
  }

  // 2. v6-B Live-vs-Backtest Drift per Bucket
  const bucketFriction = sc?.bucketFrictionBps || {};
  const fillsByBucket = sc?.stats?.fillsByBucket || {};
  const placedStops = Number(sc?.stats?.pendingStopsPlaced || 0);
  const filledStops = Number(sc?.stats?.pendingStopsFilled || 0);
  const expiredStops = Number(sc?.stats?.pendingStopsExpired || 0);
  const resolvedStops = filledStops + expiredStops;
  const liveStopFillRatePct = resolvedStops > 0 ? Number(((filledStops / resolvedStops) * 100).toFixed(1)) : null;

  const bucketDrift = {};
  for (const [bucketName, base] of Object.entries(V6B_BACKTEST_BASELINES.buckets)) {
    const liveFric = bucketFriction[bucketName] ?? null;
    const breachWarn = liveFric != null && liveFric >= base.warnBps;
    const breachCeiling = liveFric != null && liveFric >= base.ceilingBps;
    const status = breachCeiling ? 'BREACH_CEILING' : breachWarn ? 'FRICTION_WARN' : 'OK';
    if (breachCeiling || breachWarn) {
      alerts.push({
        severity: breachCeiling ? 'critical' : 'warn',
        code: breachCeiling ? 'FRICTION_CEILING_BREACH' : 'BUCKET_FRICTION_WARN',
        engine: `v6-B:${bucketName}`,
        message: `${bucketName} rolling RT friction ${liveFric} bps vs ${base.ceilingBps} bps breakeven ceiling`
      });
    }
    bucketDrift[bucketName] = {
      status,
      fills: Number(fillsByBucket[bucketName] || 0),
      liveFrictionBps: liveFric,
      warnBps: base.warnBps,
      ceilingBps: base.ceilingBps,
      headroomBps: liveFric != null ? Number((base.ceilingBps - liveFric).toFixed(1)) : null,
      backtestPf: base.pf,
      backtestWrPct: base.wrPct,
      ...(bucketName === 'CALM_L' ? {
        pendingStopsPlaced: placedStops,
        pendingStopsFilled: filledStops,
        pendingStopsExpired: expiredStops,
        liveStopFillRatePct,
        baselineStopFillRatePct: base.stopFillBaselinePct,
        stopFillDriftPct: liveStopFillRatePct != null
          ? Number((liveStopFillRatePct - base.stopFillBaselinePct).toFixed(1))
          : null
      } : {})
    };
  }

  const mc = V6B_BACKTEST_BASELINES.monteCarlo100Seed;
  const livePf = alab?.profitFactor ?? null;
  const liveDd = alab?.maxDrawdownPct ?? 0;
  const closedCount = alab?.closedCount ?? 0;
  const portfolioDrift = {
    equityUsd: alab?.equity ?? 1000,
    roiPct: alab?.roiPct ?? 0,
    closedCount,
    liveProfitFactor: livePf,
    liveMaxDrawdownPct: liveDd,
    rollingRtFrictionBps: sc?.rollingRtFrictionBps ?? 0,
    monteCarloBounds: mc,
    pfVsRealP05: livePf != null ? Number((livePf - mc.real040.uwPf[0]).toFixed(2)) : null,
    ddAlert: liveDd > mc.real040.maxDdPct[1]
  };
  if (portfolioDrift.ddAlert) {
    alerts.push({
      severity: 'critical',
      code: 'MAXDD_EXCEEDS_MC_P95',
      engine: 'v6-B (#57)',
      message: `Live MaxDD ${liveDd.toFixed(2)}% exceeds Monte Carlo p95 bound (${mc.real040.maxDdPct[1]}%)`
    });
  }

  // 3. Fleet Health across data/paper_trades_*.json
  const fleetRunners = scanFleetPaperRunners(dataDir, nowMs);
  const staleRunners = fleetRunners.filter((r) => r.status === 'STALE');
  const dataWarnRunners = fleetRunners.filter((r) => r.status === 'DATA_WARN');
  if (staleRunners.length > 0) {
    alerts.push({
      severity: 'warn',
      code: 'FLEET_STALE',
      engine: 'fleet',
      message: `${staleRunners.length} paper runner(s) stale: ${staleRunners.slice(0, 4).map((r) => r.file).join(', ')}`
    });
  }
  if (dataWarnRunners.length > 0) {
    alerts.push({
      severity: 'warn',
      code: 'BAD_VENUE_TICKS',
      engine: 'fleet',
      message: `${dataWarnRunners.length} runner(s) logged zero-OBI venue ticks (e.g. ${dataWarnRunners[0].file}: ${dataWarnRunners[0].zeroObiCount} zero-OBI)`
    });
  }

  const metadataSource = sc?.metadataSource || 'binance';
  const imputedFeatureCounts = sc?.imputedFeatureCounts || {};
  const metadataStats = sc?.metadataStats || { binance: 0, bybit: 0, mean_imputed: 0 };
  const totalImputedCount = Object.values(imputedFeatureCounts).reduce((s, n) => s + Number(n || 0), 0);
  if (metadataSource === 'mean_imputed' && totalImputedCount > 0) {
    alerts.push({
      severity: 'warn',
      code: 'METADATA_MEAN_IMPUTED',
      engine: 'v6-B (#57)',
      message: `Metadata failover fell back to training-mean imputation (${totalImputedCount} imputed feature values)`
    });
  }

  // 4. Optional v7-A2 (#58 V7_SNIPER_SHADOW) Liveness & Bucket Drift (FLUSH_L 242bps / SQ_BLEED 123bps)
  let v7Diag = null;
  if (v7Controller) {
    const v7Sc = v7Controller.getScorecard();
    const v7Alab = v7Controller.getALabPayload()?.books?.V7_SNIPER_SHADOW || null;
    const v7LastCloseTs = Number(v7Sc?.lastProcessedCloseTime || 0);
    const v7BarAgeMs = v7LastCloseTs > 0 ? Math.max(0, nowMs - v7LastCloseTs) : null;
    const v7WarmedUp = Boolean(v7Sc?.warmedUp);
    const v7IsStale = v7WarmedUp && v7BarAgeMs != null && v7BarAgeMs > STALE_15M_MS;
    const v7CbTripped = Boolean(v7Sc?.circuitBreakerTripped);

    let v7Status = 'OK';
    if (v7CbTripped) {
      v7Status = 'CIRCUIT_BREAKER';
      alerts.push({
        severity: 'critical',
        code: 'CIRCUIT_BREAKER',
        engine: 'v7-A2 (#58)',
        message: `Circuit breaker tripped: ${v7Sc?.circuitBreakerReason || 'friction ceiling'}`
      });
    } else if (!v7WarmedUp) {
      v7Status = 'WARMUP_BLOCKED';
      alerts.push({
        severity: 'critical',
        code: 'WARMUP_BLOCKED',
        engine: 'v7-A2 (#58)',
        message: v7Sc?.lastError || 'Warmup incomplete (< 200 closed 15m bars); retrying every 60s'
      });
    } else if (v7IsStale) {
      v7Status = 'STALE';
      alerts.push({
        severity: 'critical',
        code: 'STALE',
        engine: 'v7-A2 (#58)',
        message: `Last closed 15m bar was ${(v7BarAgeMs / 60_000).toFixed(1)}m ago (> 16m threshold)`
      });
    }

    const v7FeedStats = v7Sc?.feedStats || {};
    let v7Total418 = 0;
    let v7Total429 = 0;
    for (const st of Object.values(v7FeedStats)) {
      v7Total418 += Number(st?.http418 || 0);
      v7Total429 += Number(st?.http429 || 0);
    }

    const v7BucketFriction = v7Sc?.bucketFrictionBps || {};
    const v7FillsByBucket = v7Sc?.stats?.fillsByBucket || {};
    const v7BucketDrift = {};
    for (const [bucketName, base] of Object.entries(V7_SNIPER_BACKTEST_BASELINES.buckets)) {
      const liveFric = v7BucketFriction[bucketName] ?? null;
      const breachWarn = liveFric != null && liveFric >= base.warnBps;
      const breachCeiling = liveFric != null && liveFric >= base.ceilingBps;
      const status = breachCeiling ? 'BREACH_CEILING' : breachWarn ? 'FRICTION_WARN' : 'OK';
      if (breachCeiling || breachWarn) {
        alerts.push({
          severity: breachCeiling ? 'critical' : 'warn',
          code: breachCeiling ? 'FRICTION_CEILING_BREACH' : 'BUCKET_FRICTION_WARN',
          engine: `v7-A2:${bucketName}`,
          message: `${bucketName} rolling RT friction ${liveFric} bps vs ${base.ceilingBps} bps breakeven ceiling`
        });
      }
      v7BucketDrift[bucketName] = {
        status,
        fills: Number(v7FillsByBucket[bucketName] || 0),
        liveFrictionBps: liveFric,
        warnBps: base.warnBps,
        ceilingBps: base.ceilingBps,
        headroomBps: liveFric != null ? Number((base.ceilingBps - liveFric).toFixed(1)) : null,
        backtestPf: base.pf,
        backtestWrPct: base.wrPct
      };
    }

    const v7MetaSource = v7Sc?.metadataSource || 'binance';
    const v7Imputed = v7Sc?.imputedFeatureCounts || {};
    const v7ImputedTotal = Object.values(v7Imputed).reduce((s, n) => s + Number(n || 0), 0);
    if (v7MetaSource === 'mean_imputed' && v7ImputedTotal > 0) {
      alerts.push({
        severity: 'warn',
        code: 'METADATA_MEAN_IMPUTED',
        engine: 'v7-A2 (#58)',
        message: `Metadata failover fell back to training-mean imputation (${v7ImputedTotal} imputed feature values)`
      });
    }

    const v7LiveDd = v7Alab?.maxDrawdownPct ?? 0;
    const v7PortfolioDrift = {
      equityUsd: v7Alab?.equity ?? 1000,
      roiPct: v7Alab?.roiPct ?? 0,
      closedCount: v7Alab?.closedCount ?? 0,
      liveProfitFactor: v7Alab?.profitFactor ?? null,
      liveMaxDrawdownPct: v7LiveDd,
      rollingRtFrictionBps: v7Sc?.rollingRtFrictionBps ?? 0,
      baseline: V7_SNIPER_BACKTEST_BASELINES.v7A2Baseline,
      ddAlert: v7LiveDd > 25.0
    };
    if (v7PortfolioDrift.ddAlert) {
      alerts.push({
        severity: 'critical',
        code: 'MAXDD_EXCEEDS_LIMIT',
        engine: 'v7-A2 (#58)',
        message: `Live MaxDD ${v7LiveDd.toFixed(2)}% exceeds 25.0% stress guardrail`
      });
    }

    v7Diag = {
      status: v7Status,
      mode: v7Sc?.mode || 'PAPER_SANDBOX',
      LIVE_TRADING: v7Sc?.LIVE_TRADING ?? false,
      disableCalmL: Boolean(v7Sc?.disableCalmL ?? true),
      warmedUp: v7WarmedUp,
      warmedSymbolsCount: v7Sc?.warmedSymbolsCount || 0,
      warmupMinBars: v7Sc?.warmupMinBars || 200,
      activeFeedVenue: v7Sc?.activeFeedVenue || 'binance_fapi',
      metadataSource: v7MetaSource,
      imputedFeatureCounts: v7Imputed,
      metadataStats: v7Sc?.metadataStats || { binance: 0, bybit: 0, mean_imputed: 0 },
      lastProcessedCloseTime: v7LastCloseTs,
      lastProcessedCloseIso: v7Sc?.lastProcessedCloseIso || null,
      barAgeMinutes: v7BarAgeMs != null ? Number((v7BarAgeMs / 60_000).toFixed(1)) : null,
      staleThresholdMinutes: 16,
      circuitBreakerTripped: v7CbTripped,
      circuitBreakerReason: v7Sc?.circuitBreakerReason || null,
      lastError: v7Sc?.lastError || null,
      feedStats: v7FeedStats,
      totalHttp418: v7Total418,
      totalHttp429: v7Total429,
      recentFailovers: v7Sc?.recentFailovers || [],
      bucketDrift: v7BucketDrift,
      portfolioDrift: v7PortfolioDrift
    };
  }

  // 5. Optional INV_8H_LIM_0.5ATR (#59 INV8H_REVERSAL_SHADOW) Liveness & Drift (427 bps ceiling / 250 bps warn)
  let inv8hDiag = null;
  if (inv8hController) {
    const invSc = inv8hController.getScorecard();
    const invAlab = inv8hController.getALabPayload()?.books?.INV8H_REVERSAL_SHADOW || null;
    const invLastCloseTs = Number(invSc?.lastProcessedCloseTime || 0);
    const invBarAgeMs = invLastCloseTs > 0 ? Math.max(0, nowMs - invLastCloseTs) : null;
    const invWarmedUp = Boolean(invSc?.warmedUp);
    const invIsStale = invWarmedUp && invBarAgeMs != null && invBarAgeMs > STALE_15M_MS;
    const invCbTripped = Boolean(invSc?.circuitBreakerTripped);

    let invStatus = 'OK';
    if (invCbTripped) {
      invStatus = 'CIRCUIT_BREAKER';
      alerts.push({
        severity: 'critical',
        code: 'CIRCUIT_BREAKER',
        engine: 'INV_8H (#59)',
        message: `Circuit breaker tripped: ${invSc?.circuitBreakerReason || 'friction ceiling'}`
      });
    } else if (!invWarmedUp) {
      invStatus = 'WARMUP_BLOCKED';
      alerts.push({
        severity: 'critical',
        code: 'WARMUP_BLOCKED',
        engine: 'INV_8H (#59)',
        message: invSc?.lastError || 'Warmup incomplete (< 200 closed 15m bars); retrying every 60s'
      });
    } else if (invIsStale) {
      invStatus = 'STALE';
      alerts.push({
        severity: 'critical',
        code: 'STALE',
        engine: 'INV_8H (#59)',
        message: `Last closed 15m bar was ${(invBarAgeMs / 60_000).toFixed(1)}m ago (> 16m threshold)`
      });
    }

    const invBase = INV8H_BACKTEST_BASELINES.bucket;
    const closedCount59 = invAlab?.closedCount ?? 0;
    const liveFric59 = closedCount59 > 0 ? (invSc?.rollingRtFrictionBps ?? null) : null;
    const breachWarn59 = liveFric59 != null && liveFric59 >= invBase.warnBps;
    const breachCeiling59 = liveFric59 != null && liveFric59 >= invBase.ceilingBps;
    const fricStatus59 = breachCeiling59 ? 'BREACH_CEILING' : breachWarn59 ? 'FRICTION_WARN' : 'OK';
    if (breachCeiling59 || breachWarn59) {
      alerts.push({
        severity: breachCeiling59 ? 'critical' : 'warn',
        code: breachCeiling59 ? 'FRICTION_CEILING_BREACH' : 'BUCKET_FRICTION_WARN',
        engine: 'INV_8H (#59)',
        message: `INV_8H_LIM_0.5ATR rolling RT friction ${liveFric59} bps vs ${invBase.ceilingBps} bps breakeven ceiling`
      });
    }

    const invFeedStats = invSc?.feedStats || {};
    let invTotal418 = 0;
    let invTotal429 = 0;
    for (const st of Object.values(invFeedStats)) {
      invTotal418 += Number(st?.http418 || 0);
      invTotal429 += Number(st?.http429 || 0);
    }

    const invLiveDd = invAlab?.maxDrawdownPct ?? 0;
    const invPortfolioDrift = {
      equityUsd: invAlab?.equity ?? 1000,
      roiPct: invAlab?.roiPct ?? 0,
      closedCount: closedCount59,
      liveProfitFactor: invAlab?.profitFactor ?? null,
      liveMaxDrawdownPct: invLiveDd,
      rollingRtFrictionBps: invSc?.rollingRtFrictionBps ?? 0,
      baseline: invBase,
      ddAlert: invLiveDd > 15.0
    };
    if (invPortfolioDrift.ddAlert) {
      alerts.push({
        severity: 'critical',
        code: 'MAXDD_EXCEEDS_LIMIT',
        engine: 'INV_8H (#59)',
        message: `Live MaxDD ${invLiveDd.toFixed(2)}% exceeds 15.0% guardrail`
      });
    }

    inv8hDiag = {
      status: invStatus,
      mode: invSc?.mode || 'PAPER_SANDBOX',
      LIVE_TRADING: invSc?.LIVE_TRADING ?? false,
      warmedUp: invWarmedUp,
      warmedSymbolsCount: invSc?.warmedSymbolsCount || 0,
      warmupMinBars: invSc?.warmupMinBars || 200,
      activeFeedVenue: invSc?.activeFeedVenue || 'binance_fapi',
      lastProcessedCloseTime: invLastCloseTs,
      lastProcessedCloseIso: invSc?.lastProcessedCloseIso || null,
      barAgeMinutes: invBarAgeMs != null ? Number((invBarAgeMs / 60_000).toFixed(1)) : null,
      staleThresholdMinutes: 16,
      circuitBreakerTripped: invCbTripped,
      circuitBreakerReason: invSc?.circuitBreakerReason || null,
      lastError: invSc?.lastError || null,
      feedStats: invFeedStats,
      totalHttp418: invTotal418,
      totalHttp429: invTotal429,
      recentFailovers: invSc?.recentFailovers || [],
      bucketDrift: {
        INV_8H_LIM_0_5ATR: {
          status: fricStatus59,
          fills: Number(invSc?.stats?.limitsFilled || 0),
          limitsPlaced: Number(invSc?.stats?.limitsPlaced || 0),
          limitsExpired: Number(invSc?.stats?.limitsExpired || 0),
          liveFrictionBps: liveFric59,
          warnBps: invBase.warnBps,
          ceilingBps: invBase.ceilingBps,
          headroomBps: liveFric59 != null ? Number((invBase.ceilingBps - liveFric59).toFixed(1)) : null,
          backtestPf: invBase.pf18m1m,
          backtestWrPct: invBase.wrPct18m1m
        }
      },
      portfolioDrift: invPortfolioDrift
    };
  }

  const hasCritical = alerts.some((a) => a.severity === 'critical');
  const hasWarn = alerts.some((a) => a.severity === 'warn');
  const overallStatus = hasCritical ? 'CRITICAL' : hasWarn ? 'WARN' : 'OK';

  return {
    ts: nowMs,
    tsIso: new Date(nowMs).toISOString(),
    overallStatus,
    alertCount: alerts.length,
    alerts,
    v6b: {
      status: v6bStatus,
      mode: sc?.mode || 'PAPER_SANDBOX',
      LIVE_TRADING: sc?.LIVE_TRADING ?? false,
      warmedUp,
      warmedSymbolsCount: sc?.warmedSymbolsCount || 0,
      warmupMinBars: sc?.warmupMinBars || 200,
      activeFeedVenue: sc?.activeFeedVenue || 'binance_fapi',
      metadataSource,
      imputedFeatureCounts,
      metadataStats,
      lastProcessedCloseTime: lastCloseTs,
      lastProcessedCloseIso: sc?.lastProcessedCloseIso || null,
      barAgeMinutes: barAgeMs != null ? Number((barAgeMs / 60_000).toFixed(1)) : null,
      staleThresholdMinutes: 16,
      circuitBreakerTripped: cbTripped,
      circuitBreakerReason: sc?.circuitBreakerReason || null,
      lastError: sc?.lastError || null,
      feedStats,
      totalHttp418,
      totalHttp429,
      recentFailovers: sc?.recentFailovers || [],
      bucketDrift,
      portfolioDrift
    },
    ...(v7Diag ? { v7: v7Diag } : {}),
    ...(inv8hDiag ? { inv8h: inv8hDiag } : {}),
    fleet: {
      totalRunners: fleetRunners.length,
      okCount: fleetRunners.filter((r) => r.status === 'OK').length,
      idleCount: fleetRunners.filter((r) => r.status === 'IDLE').length,
      staleCount: staleRunners.length,
      dataWarnCount: dataWarnRunners.length,
      runners: fleetRunners
    }
  };
}
