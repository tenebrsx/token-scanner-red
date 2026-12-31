/**
 * Isolated #61 V10C_UNIFIED_SHADOW Live 15m + 1m Shadow Loop (PAPER_SANDBOX, LIVE_TRADING: false)
 *
 * Wraps the frozen `red/v10UnifiedEngine.js` (`v10-C-UNIFIED` / 6-Leg N100 + 1M-Q5 + TP-Q5) with:
 *   - All 6 orthogonal legs on closed 15m / closed 1h bars (>= 200 warmup 15m bars):
 *       1. FLUSH_L        (BTC Flush + ML Top25% + Poker-8 [0.80x..1.20x] + EX1-STRICT-5B + TP-Q5)
 *       2. SQ_BLEED       (SQUEEZE_TRAP + 45m green bounce + Poker-8 [0.80x..1.20x] + EX1-STRICT-5B + TP-Q5)
 *       3. INV8H_REVERSAL (STRONG_SHORT -> LONG + -0.50*ATR Buy-Limit 4h TTL + 1.50x)
 *       4. EUPHORIA_S4    (frBps >= +15 + ret24h >= +15% + 45m stall + S4-1M-Q5 +0.25*ATR Sell-Limit + TP-Q5)
 *       5. SL48_LIM       (Closed 1h STRONG_LONG -> LONG + -0.50*ATR Buy-Limit 240m 1M-Q5 + 48h full hold + TP-Q5)
 *       6. FLIPS_INV8H    (Closed 1h FLIP_SHORT -> LONG + -0.50*ATR Buy-Limit 240m 1M-Q5 + 8h full hold + TP-Q5)
 *   - Strict 1m closed-bar monitor replaying unseen closed 1m bars in chronological order for:
 *       * `EX1-STRICT-5B` (3m >= 5 bps Maker clearance -> minute 4 Market Taker fallback)
 *       * `1M-Q5` (`EUPHORIA_S4`, `SL48_LIM`, `FLIPS_INV8H`: 240m >= 5 bps Maker clearance + minute-by-minute SL ordering)
 *       * `TP-Q5` (1m Post-Only Maker Take-Profit >= 5 bps clearance + missed-TP bounceback logging)
 *   - Portfolio guardrails: 150% two-sided gross cap, N100 100% single-direction net cap,
 *     85 bps rolling 25-trade friction breaker, 25.0% peak-to-trough DD kill-switch.
 *   - Isolated persistence: `data/v10c_unified_state.json` & `v10c_execution_audit.jsonl`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isExcludedResMomSymbol } from '../backtest/shadowWalletResMom.js';
import {
  V10UnifiedEngine,
  DEFAULT_POKER8_ARTIFACT_PATH,
  loadPoker8ArtifactSync,
  M1_MS,
  M15_MS
} from '../../red/v10UnifiedEngine.js';
import {
  parseClosedKlines,
  parseBybitClosedKlines,
  parseOkxClosedKlines,
  extractHttpStatus,
  parseBybitOpenInterest,
  parseBybitAccountRatio,
  parseBybitFundingHistory,
  computeBtcClosedContext,
  buildV6bClosedBarCandidates
} from './v6bLiveLoop.js';
import { getV6bFeatureMeans } from './v6bExecutionEngine.js';
import { buildInv8hClosedBarCandidate } from './inv8hShadowLoop.js';
import { evaluateToken } from './stateMachine.js';
import { computeCandleCVDProxy } from './microstructure.js';

const HOUR_MS = 3_600_000;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

const FAPI = 'https://fapi.binance.com';
const BYBIT_API = 'https://api.bybit.com';
const OKX_API = 'https://www.okx.com';
const VISION_API = 'https://data-api.binance.vision';

const FEED_VENUES = ['binance_fapi', 'bybit', 'okx', 'binance_vision'];
const VENUE_THROTTLE_COOLDOWN_MS = 5 * 60_000;

async function defaultFetchJson(url, timeoutMs = 8000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} for ${url}`);
    err.httpStatus = res.status;
    throw err;
  }
  return res.json();
}

function toOkxSwapInstId(symbol) {
  if (!symbol || !symbol.endsWith('USDT')) return null;
  const base = symbol.slice(0, -4);
  return base ? `${base}-USDT-SWAP` : null;
}

function fromOkxSwapInstId(instId) {
  if (!instId || !instId.endsWith('-USDT-SWAP')) return null;
  return `${instId.slice(0, -10)}USDT`;
}

/**
 * Load frozen v6b ML Long model (`latest_live`) from `src/engine/v6bModelArtifact.json`.
 */
export function loadV10MlModelSync(artifactPath = path.join(ROOT_DIR, 'src/engine/v6bModelArtifact.json'), modelKey = 'latest_live') {
  if (!artifactPath || !fs.existsSync(artifactPath)) return null;
  const parsed = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
  const model = parsed?.models?.[modelKey] || parsed?.models?.latest_live || parsed?.models?.causal_2026_12 || null;
  if (!model) return null;
  return {
    model,
    meta: {
      artifactVersion: parsed.version || 'v6-B',
      exportedAt: parsed.exported_at || null,
      modelKey,
      trainSamples: model.train_samples || null,
      trainMaxYm: model.train_max_ym || null,
      top25Q75: model.thresholds?.top25_q75 ?? 0.42929
    }
  };
}

/**
 * Compute causal 14-bar ATR on closed 15m bars.
 */
export function computeCausalAtr14(closedBars15m) {
  if (!Array.isArray(closedBars15m) || closedBars15m.length < 15) return 0;
  const n = closedBars15m.length;
  let sumTr = 0;
  for (let i = n - 14; i < n; i++) {
    const cur = closedBars15m[i];
    const prevClose = closedBars15m[i - 1].close;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
    sumTr += tr;
  }
  return sumTr / 14;
}

/**
 * Pure closed-bar candidate builder for Leg 4 (`EUPHORIA_S4`):
 *   - Non-BTCUSDT, qv24 >= $10M
 *   - frBps >= +15.0 bps (hard floor)
 *   - ret24hPct >= +15.0%
 *   - 45m momentum stall (`close[k] < close[k-3]`)
 *   - Causal ATR14 > 0
 */
export function buildV10bEuphoriaS4Candidate({
  symbol,
  closedBars15m,
  fundingRate = null,
  warmupMinBars = 200
}) {
  if (!symbol || String(symbol).toUpperCase() === 'BTCUSDT') return null;
  if (!Array.isArray(closedBars15m) || closedBars15m.length < warmupMinBars) return null;
  if (fundingRate === null || fundingRate === undefined || !Number.isFinite(Number(fundingRate))) return null;

  const frBps = Number(fundingRate) * 10_000;
  if (frBps < 15.0) return null;

  const n = closedBars15m.length;
  const last = closedBars15m[n - 1];
  const prev3 = closedBars15m[n - 4];
  const p24 = closedBars15m[Math.max(0, n - 97)]?.close || 0;
  if (!(last?.close > 0 && prev3?.close > 0 && p24 > 0)) return null;

  const ret24hPct = ((last.close - p24) / p24) * 100;
  if (ret24hPct < 15.0) return null;
  if (!(last.close < prev3.close)) return null; // 45m momentum stall

  let qv24Usd = 0;
  for (let i = Math.max(0, n - 96); i < n; i++) {
    qv24Usd += closedBars15m[i].quoteVolume || (closedBars15m[i].volume * closedBars15m[i].close);
  }
  if (qv24Usd < 10_000_000) return null;

  const atr14 = computeCausalAtr14(closedBars15m);
  if (!(atr14 > 0)) return null;

  return {
    symbol,
    leg: 'EUPHORIA_S4',
    code: 'EXTREME_FR_BLEED_S',
    signalClose: last.close,
    prev3Close: prev3.close,
    qv24Usd,
    frBps: Number(frBps.toFixed(3)),
    ret24hPct: Number(ret24hPct.toFixed(3)),
    atr14
  };
}

/**
 * Aggregate strictly closed 15m bars into strictly closed 1h bars (requiring all 4 constituent 15m bars).
 * Any incomplete current hour is excluded to enforce zero lookahead.
 */
export function aggregateClosed1hBars(closedBars15m) {
  if (!Array.isArray(closedBars15m) || closedBars15m.length < 4) return [];
  const buckets = new Map();
  for (const b of closedBars15m) {
    const ts = Number(b?.openTime ?? b?.time);
    const o = Number(b?.open);
    const h = Number(b?.high);
    const lo = Number(b?.low);
    const c = Number(b?.close);
    const v = Number(b?.volume || 0);
    const qv = Number(b?.quoteVolume || (v * c));
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR_MS) * HOUR_MS;
    const slot = Math.floor((ts - hk) / M15_MS);
    if (slot < 0 || slot > 3) continue;
    let ex = buckets.get(hk);
    if (!ex) {
      ex = { openTime: hk, time: hk, closeTime: hk + HOUR_MS - 1, open: o, high: h, low: lo, close: c, volume: v, quoteVolume: qv, slots: new Set([slot]), firstTs: ts, lastTs: ts };
      buckets.set(hk, ex);
    } else {
      if (ts < ex.firstTs) { ex.open = o; ex.firstTs = ts; }
      if (ts >= ex.lastTs) { ex.close = c; ex.lastTs = ts; }
      if (h > ex.high) ex.high = h;
      if (lo < ex.low) ex.low = lo;
      ex.volume += v;
      ex.quoteVolume += qv;
      ex.slots.add(slot);
    }
  }
  return [...buckets.values()]
    .filter((b) => b.slots.size === 4)
    .sort((a, b) => a.openTime - b.openTime)
    .map(({ slots, firstTs, lastTs, ...bar }) => bar);
}

/**
 * Pure causal closed-1h candidate builder for `v10-C` Legs 5 & 6 (`SL48_LIM` and `FLIPS_INV8H`).
 * Matches `red/export_flips_sl_oos_cands.mjs`:
 *   - Only fires on an exact closed 1h boundary (latest 15m bar is the :45 bar closing the hour)
 *   - Non-BTCUSDT, >= 49 closed 1h bars, qv24 >= $5M, |chg24| >= 8%
 *   - `STRONG_LONG` -> `SL48_LIM` (-0.50*ATR Buy-Limit, 48h full hold)
 *   - `FLIP_SHORT`  -> `FLIPS_INV8H` (-0.50*ATR Buy-Limit, 8h full hold)
 */
export function buildV10cFlipsAndSl48Candidate({
  symbol,
  closedBars15m,
  btcCtx,
  meta = {},
  requireHourBoundary = true
}) {
  if (!symbol || String(symbol).toUpperCase() === 'BTCUSDT') return null;
  if (!Array.isArray(closedBars15m) || closedBars15m.length < 200 || !btcCtx) return null;

  const last15 = closedBars15m[closedBars15m.length - 1];
  const last15Open = Number(last15?.openTime ?? last15?.time);
  if (requireHourBoundary && (last15Open % HOUR_MS) !== (3 * M15_MS)) return null;

  const kl1h = aggregateClosed1hBars(closedBars15m);
  if (kl1h.length < 49) return null;

  const k = kl1h.length - 1;
  const last1h = kl1h[k];
  if (requireHourBoundary && last1h.openTime !== Math.floor(last15Open / HOUR_MS) * HOUR_MS) return null;

  const cl = last1h.close;
  const p24Bar = k >= 24 ? kl1h[k - 24] : null;
  if (!(cl > 0 && p24Bar?.close > 0)) return null;

  let qv24Usd = 0;
  for (let i = Math.max(0, k - 23); i <= k; i++) qv24Usd += Number(kl1h[i].quoteVolume || 0);
  const chg24 = ((cl - p24Bar.close) / p24Bar.close) * 100;
  if (qv24Usd < 5_000_000 || Math.abs(chg24) < 8) return null;

  const slc = kl1h.slice(k - 48, k + 1).map((x) => ({
    time: x.openTime,
    open: x.open,
    high: x.high,
    low: x.low,
    close: x.close,
    volume: x.volume || 0
  }));
  const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;

  const fr = Number.isFinite(Number(meta.fundingRate)) ? Number(meta.fundingRate) : 0;
  const prevFr = Number.isFinite(Number(meta.prevFundingRate)) ? Number(meta.prevFundingRate) : fr;
  const oiUsd = Number.isFinite(Number(meta.oiUsd)) ? Number(meta.oiUsd) : 0;
  const oiChgPct = Number.isFinite(Number(meta.oiChg1h)) ? Number(meta.oiChg1h) : 0;
  const topRatio = Number.isFinite(Number(meta.whaleLS)) && Number(meta.whaleLS) > 0 ? Number(meta.whaleLS) : 1.0;
  const retailPct = Number.isFinite(Number(meta.retailLong)) && Number(meta.retailLong) > 0 && Number(meta.retailLong) < 100
    ? Number(meta.retailLong)
    : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50);
  const btc24Pct = Number.isFinite(Number(btcCtx.btc24Pct)) ? Number(btcCtx.btc24Pct) : 0;

  const ev = evaluateToken({
    symbol,
    exchange: 'BINANCE',
    price: cl,
    change24hPct: chg24,
    quoteVolume24h: qv24Usd,
    candles: slc,
    fundingRate: fr,
    fundingVelocity: fr - prevFr,
    oiUsd,
    oiChangePct: oiChgPct,
    oiDivergenceBearish: Boolean(meta.oiDivergenceBearish),
    topTraderLongShortRatio: topRatio,
    retailLongRatioPct: retailPct,
    spotCvdSlope: cvd,
    perpCvdSlope: cvd,
    hasOnChainData: false,
    liqFlushDetected: chg24 <= -14 && oiChgPct <= -8,
    btcRelativeStrengthPct: chg24 - btc24Pct,
    evaluatedAtMs: last1h.openTime + HOUR_MS
  });

  const code = ev.state?.code;
  if (code !== 'STRONG_LONG' && code !== 'FLIP_SHORT') return null;

  let sumTr = 0;
  let cntTr = 0;
  for (let i = Math.max(1, k - 13); i <= k; i++) {
    const cur = kl1h[i];
    const pc = kl1h[i - 1].close;
    sumTr += Math.max(cur.high - cur.low, Math.abs(cur.high - pc), Math.abs(cur.low - pc));
    cntTr += 1;
  }
  const atrFrac = cntTr > 0 && cl > 0 ? (sumTr / cntTr) / cl : 0.02;

  return {
    symbol,
    leg: code === 'STRONG_LONG' ? 'SL48_LIM' : 'FLIPS_INV8H',
    code,
    signalClose: cl,
    qv24Usd,
    atrFrac
  };
}

/**
 * Pure closed-bar builder combining all 6 orthogonal `v10-C` legs for a single symbol.
 */
export function buildV10bClosedBarCandidates({
  symbol,
  closedBars15m,
  btcCtx,
  meta = {},
  featureMeans = null,
  model = null,
  onImputed = null,
  symbolCooldowns = {},
  warmupMinBars = 200
}) {
  if (!Array.isArray(closedBars15m) || closedBars15m.length < warmupMinBars || !btcCtx) return [];
  const n = closedBars15m.length;
  const prev3Close = n >= 4 ? closedBars15m[n - 4].close : null;
  const out = [];

  // Legs 1 & 2: FLUSH_L & SQ_BLEED (reusing exact 34-feature extractor)
  const v6Cands = buildV6bClosedBarCandidates({
    symbol,
    closedBars15m,
    btcCtx,
    fundingRate: meta.fundingRate ?? null,
    prevFundingRate: meta.prevFundingRate ?? null,
    oiUsd: meta.oiUsd ?? null,
    oiChg1h: meta.oiChg1h ?? null,
    oiDivergenceBearish: meta.oiDivergenceBearish ?? null,
    whaleLS: meta.whaleLS ?? null,
    retailLong: meta.retailLong ?? null,
    featureMeans,
    model,
    onImputed,
    symbolCooldowns: {}, // V10UnifiedEngine enforces per-leg cooldowns authoritatively
    warmupMinBars
  });

  for (const c of v6Cands) {
    if (c.side === 'LONG') {
      out.push({
        symbol: c.symbol,
        leg: 'FLUSH_L',
        side: 'LONG',
        signalClose: c.signalClose,
        qv24Usd: c.qv24Usd,
        features: c.features,
        pokerFeatures: c.features
      });
    } else if (c.side === 'SQ_BLEED') {
      out.push({
        symbol: c.symbol,
        leg: 'SQ_BLEED',
        side: 'SQ_BLEED',
        state: 'SQUEEZE_TRAP',
        isSqueezeTrap: true,
        isBlockedSL: false,
        signalClose: c.signalClose,
        prev3Close,
        chg24: c.features?.chg24,
        btcVsEma30: c.features?.btcVsEma30,
        qv24Usd: c.qv24Usd,
        features: c.features,
        pokerFeatures: c.features
      });
    }
  }

  // Leg 3: INV8H_REVERSAL (STRONG_SHORT -> LONG)
  const invCand = buildInv8hClosedBarCandidate({
    symbol,
    closedBars15m,
    btcCtx,
    fundingRate: meta.fundingRate ?? 0,
    prevFundingRate: meta.prevFundingRate ?? meta.fundingRate ?? 0,
    oiUsd: meta.oiUsd ?? 0,
    oiChg1h: meta.oiChg1h ?? 0,
    oiDivergenceBearish: Boolean(meta.oiDivergenceBearish),
    whaleLS: meta.whaleLS ?? 1.5,
    retailLong: meta.retailLong ?? 55,
    symbolCooldowns: {},
    warmupMinBars
  });
  if (invCand) {
    out.push({
      symbol: invCand.symbol,
      leg: 'INV8H_REVERSAL',
      code: 'STRONG_SHORT',
      signalClose: invCand.signalClose,
      qv24Usd: invCand.qv24Usd,
      atrFrac: invCand.atrFrac,
      rawSl: invCand.rawSl,
      tp2D: invCand.tp2D
    });
  }

  // Leg 4: EUPHORIA_S4
  const s4Cand = buildV10bEuphoriaS4Candidate({
    symbol,
    closedBars15m,
    fundingRate: meta.fundingRate ?? null,
    warmupMinBars
  });
  if (s4Cand) {
    out.push(s4Cand);
  }

  // Legs 5 & 6: SL48_LIM (STRONG_LONG) & FLIPS_INV8H (FLIP_SHORT) on closed 1h boundary
  const c56Cand = buildV10cFlipsAndSl48Candidate({
    symbol,
    closedBars15m,
    btcCtx,
    meta
  });
  if (c56Cand) {
    out.push(c56Cand);
  }

  return out;
}

export const buildV10cClosedBarCandidates = buildV10bClosedBarCandidates;

/**
 * Live 15m + 1m Shadow Loop Controller for #61 V10C_UNIFIED_SHADOW (`v10-C-UNIFIED`, 6 legs).
 */
export class V10bShadowLoopController {
  constructor(options = {}) {
    this.rootDir = options.rootDir || ROOT_DIR;
    this.engineTag = options.engineTag || 'v10-C';
    this.alabBookId = options.alabBookId || 'V10C_UNIFIED_SHADOW';
    this.alabBookLabel = options.alabBookLabel || '#61 V10C_UNIFIED_SHADOW (v10-C · 6-Leg)';
    this.alabBookRules = options.alabBookRules
      || '6-Leg Unified (FLUSH_L + SQ_BLEED + INV8H + EUPHORIA_S4 + SL48_LIM + FLIPS_INV8H) · EX1-5B + 1M-Q5 + TP-Q5 · N100/G150 · Poker-8 · PAPER_SANDBOX';
    this.stateFilePath = options.stateFilePath || path.join(this.rootDir, 'data', 'v10c_unified_state.json');
    this.auditLogPath = options.auditLogPath || path.join(this.rootDir, 'v10c_execution_audit.jsonl');
    this.modelArtifactPath = options.modelArtifactPath || path.join(this.rootDir, 'src', 'engine', 'v6bModelArtifact.json');
    this.pokerArtifactPath = options.pokerArtifactPath || DEFAULT_POKER8_ARTIFACT_PATH;
    this.modelKey = options.modelKey || 'latest_live';
    this.warmupMinBars = options.warmupMinBars ?? 200;
    this.warmupFetchBars = Math.max(this.warmupMinBars + 10, options.warmupFetchBars ?? 290);
    this.maxTrackedSymbols = options.maxTrackedSymbols ?? 45;
    this.fetchJson = options.fetchJson || defaultFetchJson;
    this.logger = options.logger || console;

    const loadedMl = options.model
      ? { model: options.model, meta: { modelKey: 'injected' } }
      : loadV10MlModelSync(this.modelArtifactPath, this.modelKey);
    const loadedPoker = options.pokerModel !== undefined
      ? options.pokerModel
      : loadPoker8ArtifactSync(this.pokerArtifactPath);

    this.modelMeta = loadedMl?.meta || null;
    this.pokerModelLoaded = Boolean(loadedPoker);

    this.engine = new V10UnifiedEngine({
      LIVE_TRADING: false, // Hard PAPER_SANDBOX lock
      model: loadedMl?.model || null,
      pokerModel: loadedPoker,
      stateFilePath: this.stateFilePath,
      auditLogPath: this.auditLogPath,
      ...options.engineOptions
    });

    this.warmedUp = false;
    this.warmedSymbols = new Set();
    this.closedBarsCache = new Map();
    this.btcDailyCache = [];
    this.lastHeartbeat = null;
    this.last1mHeartbeat = null;
    this.lastError = null;
    this.runningCycle = false;
    this.running1mCycle = false;
    this._timers = [];
    this.startedAt = new Date().toISOString();
    this.activeFeedVenue = 'binance_fapi';
    this.venueCooldownUntil = {};
    this.feedStats = {
      binance_fapi: { http418: 0, http429: 0, otherErrors: 0, successes: 0 },
      bybit: { http418: 0, http429: 0, otherErrors: 0, successes: 0 },
      okx: { http418: 0, http429: 0, otherErrors: 0, successes: 0 },
      binance_vision: { http418: 0, http429: 0, otherErrors: 0, successes: 0 }
    };
    this.recentFailovers = [];
    this.imputedFeatureCounts = {};
    this.metadataSource = 'binance';
  }

  _recordImputedFeature(name) {
    if (!name) return;
    this.imputedFeatureCounts[name] = (this.imputedFeatureCounts[name] || 0) + 1;
  }

  _getOrderedVenues(nowMs = Date.now()) {
    const ready = [];
    const cooling = [];
    for (const v of FEED_VENUES) {
      if (Number(this.venueCooldownUntil[v] || 0) > nowMs) cooling.push(v);
      else ready.push(v);
    }
    return [...ready, ...cooling];
  }

  _recordVenueError(venue, httpStatus, err, nowMs = Date.now()) {
    const st = this.feedStats[venue];
    if (st) {
      if (httpStatus === 418) st.http418 += 1;
      else if (httpStatus === 429) st.http429 += 1;
      else st.otherErrors += 1;
    }
    if (httpStatus === 418 || httpStatus === 429) {
      this.venueCooldownUntil[venue] = nowMs + VENUE_THROTTLE_COOLDOWN_MS;
    }
  }

  _recordVenueSuccess(venue) {
    const st = this.feedStats[venue];
    if (st) st.successes += 1;
    this.activeFeedVenue = venue;
  }

  _logFeedFailover({ fromVenue, toVenue, httpStatus, kind, symbol = null, ts = Date.now() }) {
    const rec = {
      ts_iso: new Date(ts).toISOString(),
      from_venue: fromVenue,
      to_venue: toVenue,
      http_status: httpStatus ?? null,
      kind,
      symbol
    };
    this.recentFailovers.push(rec);
    if (this.recentFailovers.length > 50) this.recentFailovers = this.recentFailovers.slice(-50);
    this.logger.warn(
      `[${this.engineTag} FEED_FAILOVER] ${kind}${symbol ? `(${symbol})` : ''}: ${fromVenue} (HTTP ${httpStatus ?? 'ERR'}) -> ${toVenue}`
    );
  }

  async fetchClosedKlinesWithFailover(symbol, interval, limit, nowMs = Date.now(), timeoutMs = 8000) {
    const venues = this._getOrderedVenues(nowMs);
    let failedPrimary = null;
    let lastErr = null;
    const bybitInt = interval === '1m' ? '1' : interval === '1d' ? 'D' : '15';
    const okxBar = interval === '1m' ? '1m' : interval === '1d' ? '1Dutc' : '15m';
    const cappedLimit = Math.min(limit, 300);

    for (const venue of venues) {
      try {
        let closed = [];
        if (venue === 'binance_fapi') {
          const raw = await this.fetchJson(`${FAPI}/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`, timeoutMs);
          closed = parseClosedKlines(raw, nowMs, interval);
        } else if (venue === 'bybit') {
          const raw = await this.fetchJson(`${BYBIT_API}/v5/market/kline?category=linear&symbol=${symbol}&interval=${bybitInt}&limit=${limit}`, timeoutMs);
          closed = parseBybitClosedKlines(raw, nowMs, interval);
        } else if (venue === 'okx') {
          const instId = toOkxSwapInstId(symbol);
          if (!instId) continue;
          const raw = await this.fetchJson(`${OKX_API}/api/v5/market/candles?instId=${instId}&bar=${okxBar}&limit=${cappedLimit}`, timeoutMs);
          closed = parseOkxClosedKlines(raw, nowMs, interval);
        } else if (venue === 'binance_vision') {
          const raw = await this.fetchJson(`${VISION_API}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`, timeoutMs);
          closed = parseClosedKlines(raw, nowMs, interval);
        }
        if (closed.length > 0) {
          this._recordVenueSuccess(venue);
          if (failedPrimary) {
            this._logFeedFailover({
              fromVenue: failedPrimary.venue,
              toVenue: venue,
              httpStatus: failedPrimary.httpStatus,
              kind: `klines_${interval}`,
              symbol,
              ts: nowMs
            });
          }
          return { bars: closed, venue };
        }
      } catch (err) {
        const httpStatus = extractHttpStatus(err);
        this._recordVenueError(venue, httpStatus, err, nowMs);
        if (!failedPrimary) failedPrimary = { venue, httpStatus, error: err.message };
        lastErr = err;
      }
    }
    if (lastErr) throw lastErr;
    return { bars: [], venue: null };
  }

  async fetchTickersWithFailover(nowMs = Date.now(), timeoutMs = 8000) {
    const venues = this._getOrderedVenues(nowMs);
    let failedPrimary = null;
    let lastErr = null;

    for (const venue of venues) {
      try {
        let list = [];
        if (venue === 'binance_fapi') {
          const raw = await this.fetchJson(`${FAPI}/fapi/v1/ticker/24hr`, timeoutMs);
          list = Array.isArray(raw) ? raw : [];
        } else if (venue === 'bybit') {
          const raw = await this.fetchJson(`${BYBIT_API}/v5/market/tickers?category=linear`, timeoutMs);
          const items = Array.isArray(raw?.result?.list) ? raw.result.list : [];
          list = items.map((t) => ({
            symbol: t.symbol,
            quoteVolume: Number(t.turnover24h || 0),
            priceChangePercent: Number(t.price24hPcnt || 0) * 100,
            lastFundingRate: Number(t.fundingRate || 0)
          }));
        } else if (venue === 'okx') {
          const raw = await this.fetchJson(`${OKX_API}/api/v5/market/tickers?instType=SWAP`, timeoutMs);
          const items = Array.isArray(raw?.data) ? raw.data : [];
          list = items
            .map((t) => {
              const sym = fromOkxSwapInstId(t.instId);
              const last = Number(t.last || 0);
              const open24h = Number(t.open24h || 0);
              return sym ? {
                symbol: sym,
                quoteVolume: Number(t.volCcy24h || 0) * (last || 1),
                priceChangePercent: open24h > 0 ? ((last - open24h) / open24h) * 100 : 0
              } : null;
            })
            .filter(Boolean);
        } else if (venue === 'binance_vision') {
          const raw = await this.fetchJson(`${VISION_API}/api/v3/ticker/24hr`, timeoutMs);
          list = Array.isArray(raw) ? raw : [];
        }
        if (list.length > 0) {
          this._recordVenueSuccess(venue);
          if (failedPrimary) {
            this._logFeedFailover({
              fromVenue: failedPrimary.venue,
              toVenue: venue,
              httpStatus: failedPrimary.httpStatus,
              kind: 'tickers_24hr',
              ts: nowMs
            });
          }
          return { tickers: list, venue };
        }
      } catch (err) {
        const httpStatus = extractHttpStatus(err);
        this._recordVenueError(venue, httpStatus, err, nowMs);
        if (!failedPrimary) failedPrimary = { venue, httpStatus, error: err.message };
        lastErr = err;
      }
    }
    if (lastErr) throw lastErr;
    return { tickers: [], venue: null };
  }

  async fetchSymbolMetadataWithFailover(sym, closedBars15m, premMap = new Map(), nowMs = Date.now()) {
    const skipBinance = Number(this.venueCooldownUntil.binance_fapi || 0) > nowMs;
    const prem = premMap.get(sym);
    let fr = prem?.lastFundingRate != null && Number.isFinite(Number(prem.lastFundingRate)) ? Number(prem.lastFundingRate) : null;
    let pr = null;
    let oiUsd = null;
    let oiChg1h = null;
    let oiDiv = null;
    let whaleLS = null;
    let retailLong = null;
    let source = 'mean_imputed';

    if (!skipBinance) {
      let throttled = false;
      const safeBin = async (url) => {
        try {
          return await this.fetchJson(url, 5000);
        } catch (err) {
          const st = extractHttpStatus(err);
          if (st === 418 || st === 429) {
            this._recordVenueError('binance_fapi', st, err, nowMs);
            throttled = true;
          }
          return null;
        }
      };
      const [oiRaw, whRaw, rtRaw, frRaw] = await Promise.all([
        safeBin(`${FAPI}/futures/data/openInterestHist?symbol=${sym}&period=1h&limit=6`),
        safeBin(`${FAPI}/futures/data/topLongShortPositionRatio?symbol=${sym}&period=1h&limit=3`),
        safeBin(`${FAPI}/futures/data/globalLongShortAccountRatio?symbol=${sym}&period=1h&limit=3`),
        safeBin(`${FAPI}/fapi/v1/fundingRate?symbol=${sym}&limit=3`)
      ]);
      if (Array.isArray(oiRaw) && oiRaw.length >= 2) {
        const oi0 = Number(oiRaw[oiRaw.length - 2]?.sumOpenInterestValue || 0);
        const oi1 = oiRaw.length >= 3 ? Number(oiRaw[oiRaw.length - 3]?.sumOpenInterestValue || 0) : 0;
        if (oi0 > 0) {
          oiUsd = oi0;
          oiChg1h = oi1 > 0 ? ((oi0 - oi1) / oi1) * 100 : null;
          let peakOi = oi0;
          for (const x of oiRaw.slice(0, -1)) peakOi = Math.max(peakOi, Number(x.sumOpenInterestValue || 0));
          if (closedBars15m.length >= 12) {
            const l4H = Math.max(...closedBars15m.slice(-4).map((b) => b.high));
            const pH = Math.max(...closedBars15m.slice(-12, -4).map((b) => b.high));
            oiDiv = l4H > pH && oi0 < peakOi * 0.96;
          }
        }
      }
      if (Array.isArray(whRaw) && whRaw.length >= 2) {
        const v = Number(whRaw[whRaw.length - 2]?.longShortRatio);
        if (Number.isFinite(v) && v > 0) whaleLS = v;
      }
      if (Array.isArray(rtRaw) && rtRaw.length >= 2) {
        const v = Number(rtRaw[rtRaw.length - 2]?.longAccount) * 100;
        if (Number.isFinite(v) && v > 0 && v < 100) retailLong = v;
      }
      if (Array.isArray(frRaw) && frRaw.length >= 1) {
        const lastFr = Number(frRaw[frRaw.length - 1]?.fundingRate);
        if (fr == null && Number.isFinite(lastFr)) fr = lastFr;
        if (frRaw.length >= 2) {
          const prevFr = Number(frRaw[frRaw.length - 2]?.fundingRate);
          if (Number.isFinite(prevFr)) pr = prevFr;
        }
      }
      if (!throttled && (oiChg1h != null || whaleLS != null || retailLong != null)) {
        source = 'binance';
      }
    }

    if (source !== 'binance') {
      const [bybitOiRaw, bybitRatioRaw, bybitFrRaw] = await Promise.all([
        this.fetchJson(`${BYBIT_API}/v5/market/open-interest?category=linear&symbol=${sym}&intervalTime=1h&limit=6`, 5000).catch(() => null),
        this.fetchJson(`${BYBIT_API}/v5/market/account-ratio?category=linear&symbol=${sym}&period=1h&limit=3`, 5000).catch(() => null),
        (fr == null || pr == null)
          ? this.fetchJson(`${BYBIT_API}/v5/market/funding/history?category=linear&symbol=${sym}&limit=3`, 5000).catch(() => null)
          : Promise.resolve(null)
      ]);
      const oiParsed = parseBybitOpenInterest(bybitOiRaw, closedBars15m);
      if (oiParsed) {
        if (oiUsd == null) oiUsd = oiParsed.oiUsd;
        if (oiChg1h == null) oiChg1h = oiParsed.oiChg1h;
        if (oiDiv == null) oiDiv = oiParsed.oiDivergenceBearish;
      }
      const ratioParsed = parseBybitAccountRatio(bybitRatioRaw);
      if (ratioParsed) {
        if (whaleLS == null) whaleLS = ratioParsed.whaleLS;
        if (retailLong == null) retailLong = ratioParsed.retailLong;
      }
      const frParsed = parseBybitFundingHistory(bybitFrRaw);
      if (frParsed) {
        if (fr == null) fr = frParsed.fundingRate;
        if (pr == null) pr = frParsed.prevFundingRate;
      }
      if (oiParsed || ratioParsed) source = 'bybit';
    }

    return { source, fundingRate: fr, prevFundingRate: pr, oiUsd, oiChg1h, oiDivergenceBearish: oiDiv, whaleLS, retailLong };
  }

  _getActiveSymbols() {
    return [...new Set([
      ...this.engine.openPositions.map((p) => p.symbol),
      ...this.engine.pendingLimits.map((o) => o.symbol),
      ...this.engine.pendingEx1Orders.map((e) => e.symbol)
    ])];
  }

  async initAndWarmup({ skipNetworkWarmup = false, nowMs = Date.now() } = {}) {
    const restored = this.engine.loadStateSafe(this.stateFilePath);
    if (restored) {
      this.logger.log(
        `[${this.engineTag} STARTUP] Restored ${path.basename(this.stateFilePath)} (${this.engine.openPositions.length} open, ${this.engine.pendingLimits.length} limits, ${this.engine.pendingEx1Orders.length} ex1)`
      );
    } else {
      this.engine.saveStateAtomic(this.stateFilePath);
      this.logger.log(`[${this.engineTag} STARTUP] Initialized fresh PAPER_SANDBOX state -> ${this.stateFilePath}`);
    }
    if (!skipNetworkWarmup) {
      await this.warmupClosedBars(nowMs);
    }
    return {
      restored,
      warmedUp: this.warmedUp,
      warmedSymbolsCount: this.warmedSymbols.size,
      openPositions: this.engine.openPositions.length,
      pendingLimits: this.engine.pendingLimits.length,
      pendingEx1Orders: this.engine.pendingEx1Orders.length
    };
  }

  async warmupClosedBars(nowMs = Date.now()) {
    try {
      const [btc15Res, btc1dRes, tickerRes] = await Promise.all([
        this.fetchClosedKlinesWithFailover('BTCUSDT', '15m', this.warmupFetchBars, nowMs, 8000),
        this.fetchClosedKlinesWithFailover('BTCUSDT', '1d', 45, nowMs, 8000).catch(() => ({ bars: [], venue: null })),
        this.fetchTickersWithFailover(nowMs, 8000)
      ]);
      const btc15 = btc15Res.bars;
      const btc1d = btc1dRes.bars;
      const tickers = tickerRes.tickers;
      this.btcDailyCache = btc1d;
      if (btc15.length >= this.warmupMinBars) {
        this.closedBarsCache.set('BTCUSDT', btc15);
        this.warmedSymbols.add('BTCUSDT');
      }

      const mustTrack = new Set(this._getActiveSymbols());
      const movers = (Array.isArray(tickers) ? tickers : [])
        .filter((t) => t.symbol?.endsWith('USDT') && !t.symbol.includes('_') && t.symbol !== 'BTCUSDT' && !isExcludedResMomSymbol(t.symbol))
        .filter((t) => Number(t.quoteVolume || 0) >= 5e6 && Math.abs(Number(t.priceChangePercent || 0)) >= 5)
        .sort((a, b) => Math.abs(Number(b.priceChangePercent || 0)) - Math.abs(Number(a.priceChangePercent || 0)))
        .slice(0, this.maxTrackedSymbols)
        .map((t) => t.symbol);

      const targets = [...new Set([...mustTrack, ...movers])];
      for (let i = 0; i < targets.length; i += 6) {
        const batch = targets.slice(i, i + 6);
        await Promise.all(batch.map(async (sym) => {
          try {
            const res = await this.fetchClosedKlinesWithFailover(sym, '15m', this.warmupFetchBars, nowMs, 6500);
            if (res.bars.length >= this.warmupMinBars) {
              this.closedBarsCache.set(sym, res.bars);
              this.warmedSymbols.add(sym);
            }
          } catch {}
        }));
      }

      this.warmedUp = this.warmedSymbols.has('BTCUSDT');
      if (this.warmedUp) this.lastError = null;
      this.logger.log(
        `[${this.engineTag} WARMUP] Backfilled >=${this.warmupMinBars} closed 15m bars for ${this.warmedSymbols.size} symbols via ${this.activeFeedVenue} (BTCUSDT=${btc15.length} bars)`
      );
    } catch (err) {
      this.lastError = `Warmup error: ${err.message}`;
      this.logger.warn(`[${this.engineTag} WARMUP] ${this.lastError}`);
    }
  }

  /**
   * Core idempotent 15m closed-bar handler (live or offline test payload).
   */
  async processClosedBarPayload({ barCloseTs, btcClosed15m, btcClosed1d = [], barsBySymbol, candidates = [] }) {
    if (!Array.isArray(btcClosed15m) || btcClosed15m.length < this.warmupMinBars) {
      return { skipped: true, reason: `WARMUP_INCOMPLETE (${btcClosed15m?.length || 0} < ${this.warmupMinBars})` };
    }
    if (!this.engine.shouldProcessBarClose(barCloseTs)) {
      return { skipped: true, reason: `DUPLICATE_BAR_CLOSE (${barCloseTs} <= ${this.engine.lastProcessedCloseTime})` };
    }

    const btcCtx = computeBtcClosedContext(btcClosed15m, btcClosed1d);
    if (!btcCtx) return { skipped: true, reason: 'BTC_CONTEXT_UNAVAILABLE' };

    this.engine.onClosedBarMarketUpdate(barCloseTs, barsBySymbol);
    const executed = this.engine.processClosedBarSignals(barCloseTs, btcCtx, candidates);
    this.engine.markBarCloseProcessed(barCloseTs);
    this.engine.saveStateAtomic(this.stateFilePath);

    const eq = this.engine.getCurrentEquityUsd();
    const exp = this.engine.getNetDirectionalNotionalUsd();
    this.lastHeartbeat = {
      ts: barCloseTs,
      ts_iso: new Date(barCloseTs).toISOString(),
      is_btc_flush: this.engine.isBtcFlush(btcCtx.btc4hRetDecimal, btcCtx.btc24hRetDecimal),
      is_deep_flush: this.engine.isDeepBtcFlush(btcCtx.btc4hRetDecimal, btcCtx.btc24hRetDecimal),
      btc4h_pct: Number(btcCtx.btc4hPct.toFixed(2)),
      btc24_pct: Number(btcCtx.btc24Pct.toFixed(2)),
      equity_usd: Number(eq.toFixed(2)),
      open_positions: this.engine.openPositions.length,
      pending_ex1: this.engine.pendingEx1Orders.length,
      pending_limits: this.engine.pendingLimits.length,
      gross_pct: eq > 0 ? Number(((exp.grossNotionalUsd / eq) * 100).toFixed(1)) : 0,
      net_long_pct: eq > 0 ? Number(((exp.netLongUsd / eq) * 100).toFixed(1)) : 0,
      net_short_pct: eq > 0 ? Number(((exp.netShortUsd / eq) * 100).toFixed(1)) : 0,
      executed_count: executed.length
    };
    return { skipped: false, barCloseTs, executed, heartbeat: this.lastHeartbeat };
  }

  /**
   * Replay closed 1m bars chronologically across all active symbols to drive EX1-STRICT-5B, S4-1M-Q5, and TP-Q5.
   */
  processClosed1mPayload(bars1mBySymbol) {
    const byCloseTs = new Map();
    const minTs = this.engine.lastProcessed1mCloseTime || 0;
    for (const [sym, bars] of bars1mBySymbol.entries()) {
      for (const b of (bars || [])) {
        const cTs = Number(b.closeTime || (b.openTime + M1_MS - 1));
        if (!(cTs > minTs)) continue;
        if (!byCloseTs.has(cTs)) byCloseTs.set(cTs, new Map());
        byCloseTs.get(cTs).set(sym, b);
      }
    }
    const sortedTs = [...byCloseTs.keys()].sort((a, b) => a - b);
    const allEvents = [];
    for (const cTs of sortedTs) {
      const evs = this.engine.onClosed1mBarUpdate(cTs, byCloseTs.get(cTs));
      if (evs.length) allEvents.push(...evs);
    }
    if (sortedTs.length > 0) {
      this.last1mHeartbeat = {
        ts: sortedTs[sortedTs.length - 1],
        ts_iso: new Date(sortedTs[sortedTs.length - 1]).toISOString(),
        minutesReplayed: sortedTs.length,
        eventsTriggered: allEvents.length
      };
      if (allEvents.length > 0) {
        this.engine.saveStateAtomic(this.stateFilePath);
      }
    }
    return { minutesReplayed: sortedTs.length, events: allEvents };
  }

  async runLiveClosedBarCycle(nowMs = Date.now()) {
    if (this.runningCycle) return { skipped: true, reason: 'CYCLE_IN_FLIGHT' };
    this.runningCycle = true;
    try {
      const [btc15Res, btc1dRes, tickerRes, premiums] = await Promise.all([
        this.fetchClosedKlinesWithFailover('BTCUSDT', '15m', this.warmupFetchBars, nowMs, 8000),
        this.fetchClosedKlinesWithFailover('BTCUSDT', '1d', 45, nowMs, 8000).catch(() => ({ bars: [], venue: null })),
        this.fetchTickersWithFailover(nowMs, 8000),
        this.fetchJson(`${FAPI}/fapi/v1/premiumIndex`, 8000).catch(() => [])
      ]);
      const btc15 = btc15Res.bars;
      const btc1d = btc1dRes.bars;
      const tickers = tickerRes.tickers;
      if (btc15.length < this.warmupMinBars) {
        return { skipped: true, reason: `BTC_WARMUP_INCOMPLETE (${btc15.length} < ${this.warmupMinBars})` };
      }

      const lastClosedBtc = btc15[btc15.length - 1];
      const barCloseTs = lastClosedBtc.openTime + M15_MS;
      this.closedBarsCache.set('BTCUSDT', btc15);
      this.btcDailyCache = btc1d;
      this.warmedSymbols.add('BTCUSDT');
      this.warmedUp = true;
      this.lastError = null;

      if (barCloseTs <= this.engine.lastProcessedCloseTime) {
        return { skipped: true, reason: `DUPLICATE_BAR_CLOSE (${barCloseTs})` };
      }

      const btcCtx = computeBtcClosedContext(btc15, btc1d);
      const premMap = new Map((Array.isArray(premiums) ? premiums : []).map((p) => [p.symbol, p]));
      for (const t of (Array.isArray(tickers) ? tickers : [])) {
        if (!premMap.has(t.symbol) && t.lastFundingRate != null) {
          premMap.set(t.symbol, { symbol: t.symbol, lastFundingRate: t.lastFundingRate });
        }
      }

      const activeSyms = new Set(this._getActiveSymbols());
      const candidateSyms = (Array.isArray(tickers) ? tickers : [])
        .filter((t) => t.symbol?.endsWith('USDT') && !t.symbol.includes('_') && t.symbol !== 'BTCUSDT' && !isExcludedResMomSymbol(t.symbol))
        .filter((t) => Number(t.quoteVolume || 0) >= 5e6 && Math.abs(Number(t.priceChangePercent || 0)) >= 8)
        .sort((a, b) => Math.abs(Number(b.priceChangePercent || 0)) - Math.abs(Number(a.priceChangePercent || 0)))
        .slice(0, this.maxTrackedSymbols)
        .map((t) => t.symbol);

      const targets = [...new Set([...activeSyms, ...candidateSyms])];
      const barsBySymbol = new Map();
      const candidates = [];
      const featureMeans = this.engine.model ? getV6bFeatureMeans(this.engine.model) : {};
      const cycleSources = { binance: 0, bybit: 0, mean_imputed: 0 };

      for (let i = 0; i < targets.length; i += 6) {
        const batch = targets.slice(i, i + 6);
        await Promise.all(batch.map(async (sym) => {
          try {
            const klRes = await this.fetchClosedKlinesWithFailover(sym, '15m', this.warmupFetchBars, nowMs, 6500);
            const closed = klRes.bars;
            if (!closed.length) return;
            barsBySymbol.set(sym, closed[closed.length - 1]);
            if (closed.length < this.warmupMinBars) return;
            this.closedBarsCache.set(sym, closed);
            this.warmedSymbols.add(sym);

            const meta = await this.fetchSymbolMetadataWithFailover(sym, closed, premMap, nowMs);
            cycleSources[meta.source] = (cycleSources[meta.source] || 0) + 1;

            const symCands = buildV10bClosedBarCandidates({
              symbol: sym,
              closedBars15m: closed,
              btcCtx,
              meta,
              featureMeans,
              model: this.engine.model,
              onImputed: (name) => this._recordImputedFeature(name),
              warmupMinBars: this.warmupMinBars
            });
            candidates.push(...symCands);
          } catch {}
        }));
      }

      if (cycleSources.binance > 0 && cycleSources.binance >= cycleSources.bybit) this.metadataSource = 'binance';
      else if (cycleSources.bybit > 0) this.metadataSource = 'bybit';
      else if (cycleSources.mean_imputed > 0) this.metadataSource = 'mean_imputed';

      return await this.processClosedBarPayload({ barCloseTs, btcClosed15m: btc15, btcClosed1d: btc1d, barsBySymbol, candidates });
    } catch (err) {
      this.lastError = err.message;
      this.logger.warn(`[${this.engineTag} 15m LOOP ERROR] ${err.message}`);
      return { skipped: true, reason: err.message };
    } finally {
      this.runningCycle = false;
    }
  }

  async tickLive1mMonitor(nowMs = Date.now()) {
    if (this.running1mCycle) return { minutesReplayed: 0, events: [] };
    const syms = this._getActiveSymbols();
    if (!syms.length) return { minutesReplayed: 0, events: [] };

    this.running1mCycle = true;
    try {
      const bars1mBySymbol = new Map();
      for (let i = 0; i < syms.length; i += 6) {
        const batch = syms.slice(i, i + 6);
        await Promise.all(batch.map(async (sym) => {
          try {
            const res1m = await this.fetchClosedKlinesWithFailover(sym, '1m', 10, nowMs, 4500);
            if (res1m.bars.length) bars1mBySymbol.set(sym, res1m.bars);
          } catch {}
        }));
      }
      return this.processClosed1mPayload(bars1mBySymbol);
    } finally {
      this.running1mCycle = false;
    }
  }

  async start() {
    await this.initAndWarmup();

    const scheduleNext15mBoundary = () => {
      const now = Date.now();
      const nextBoundary = Math.ceil(now / M15_MS) * M15_MS + 9_000;
      const delayMs = Math.max(2_000, nextBoundary - now);
      const t = setTimeout(async () => {
        await this.runLiveClosedBarCycle().catch(() => {});
        scheduleNext15mBoundary();
      }, delayMs);
      this._timers.push(t);
    };
    scheduleNext15mBoundary();

    const warmupRetryTimer = setInterval(() => {
      if (this.warmedUp) {
        clearInterval(warmupRetryTimer);
        return;
      }
      if (!this.runningCycle) this.warmupClosedBars().catch(() => {});
    }, 60_000);
    this._timers.push(warmupRetryTimer);

    this._timers.push(setInterval(() => {
      this.runLiveClosedBarCycle().catch(() => {});
    }, 60_000));

    this._timers.push(setInterval(() => {
      this.tickLive1mMonitor().catch(() => {});
    }, 60_000));

    return this;
  }

  stop() {
    for (const t of this._timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    this._timers = [];
  }

  getScorecard() {
    const startBal = Number(this.engine.startingEquityUsd || 1000);
    const equity = Number(this.engine.getCurrentEquityUsd().toFixed(2));
    const roiPct = Number((((equity - startBal) / startBal) * 100).toFixed(2));
    const exp = this.engine.getNetDirectionalNotionalUsd();
    const closedList = this.engine.closedTrades || [];
    let wins = 0;
    let grossWin = 0;
    let grossLoss = 0;
    for (const tr of closedList) {
      const p = Number(tr.pnlUsd || 0);
      if (p > 0) { wins += 1; grossWin += p; }
      else if (p < 0) { grossLoss += Math.abs(p); }
    }
    const winRatePct = closedList.length > 0 ? Number(((wins / closedList.length) * 100).toFixed(1)) : null;
    const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : (grossWin > 0 ? 99 : null);

    return {
      engineTag: this.engineTag,
      engineLabel: this.engine.cfg.engineLabel,
      schemaVersion: 'v10-c-unified-1',
      mode: this.engine.mode,
      LIVE_TRADING: this.engine.LIVE_TRADING,
      stateFile: path.basename(this.stateFilePath),
      auditLog: path.basename(this.auditLogPath),
      modelMeta: this.modelMeta,
      pokerModelLoaded: this.pokerModelLoaded,
      warmedUp: this.warmedUp,
      warmedSymbolsCount: this.warmedSymbols.size,
      warmupMinBars: this.warmupMinBars,
      activeFeedVenue: this.activeFeedVenue,
      metadataSource: this.metadataSource,
      imputedFeatureCounts: { ...this.imputedFeatureCounts },
      feedStats: this.feedStats,
      recentFailovers: this.recentFailovers.slice(-15),
      lastProcessedCloseTime: this.engine.lastProcessedCloseTime,
      lastProcessedCloseIso: this.engine.lastProcessedCloseTime ? new Date(this.engine.lastProcessedCloseTime).toISOString() : null,
      lastProcessed1mCloseTime: this.engine.lastProcessed1mCloseTime,
      lastProcessed1mCloseIso: this.engine.lastProcessed1mCloseTime ? new Date(this.engine.lastProcessed1mCloseTime).toISOString() : null,
      equityUsd: equity,
      startingEquityUsd: startBal,
      peakEquityUsd: Number(this.engine.peakEquityUsd.toFixed(2)),
      roiPct,
      maxDrawdownPct: this.engine.maxDrawdownPct,
      winRatePct,
      profitFactor,
      closedCount: closedList.length,
      activeSlots: this.engine.getTotalOccupiedSlots(),
      maxSlots: this.engine.cfg.maxSlots,
      exposure: {
        grossUsd: Number(exp.grossNotionalUsd.toFixed(2)),
        longUsd: Number(exp.longNotionalUsd.toFixed(2)),
        shortUsd: Number(exp.shortNotionalUsd.toFixed(2)),
        netLongUsd: Number(exp.netLongUsd.toFixed(2)),
        netShortUsd: Number(exp.netShortUsd.toFixed(2)),
        grossPct: equity > 0 ? Number(((exp.grossNotionalUsd / equity) * 100).toFixed(1)) : 0,
        netLongPct: equity > 0 ? Number(((exp.netLongUsd / equity) * 100).toFixed(1)) : 0,
        netShortPct: equity > 0 ? Number(((exp.netShortUsd / equity) * 100).toFixed(1)) : 0,
        maxGrossPct: Number((this.engine.cfg.maxGrossExposureMult * 100).toFixed(0)),
        maxNetSidePct: Number((this.engine.cfg.maxNetSideExposureMult * 100).toFixed(0))
      },
      rollingRtFrictionBps: Number(this.engine.getRollingFrictionBps().toFixed(2)),
      maxRollingRtFrictionBps: this.engine.cfg.maxRollingRtFrictionBps,
      maxDrawdownKillSwitchPct: this.engine.cfg.maxDrawdownKillSwitchPct,
      circuitBreakerTripped: this.engine.circuitBreakerTripped,
      circuitBreakerReason: this.engine.circuitBreakerReason,
      killSwitchTripped: this.engine.killSwitchTripped,
      killSwitchReason: this.engine.killSwitchReason,
      openPositions: this.engine.openPositions,
      pendingEx1Orders: this.engine.pendingEx1Orders,
      pendingLimits: this.engine.pendingLimits,
      recentClosed: closedList.slice(-30).reverse(),
      stats: this.engine.stats,
      lastHeartbeat: this.lastHeartbeat,
      last1mHeartbeat: this.last1mHeartbeat,
      lastError: this.lastError
    };
  }

  getALabPayload() {
    const sc = this.getScorecard();
    const openTrades = (sc.openPositions || []).map((p) => ({
      symbol: p.symbol,
      side: p.side,
      bucket: p.bucket,
      entryPrice: p.fillPrice,
      tpPrice: p.tpPrice,
      slPrice: p.stopPrice,
      notionalUsd: p.notionalUsd,
      openedAt: p.entryTs ? new Date(p.entryTs).toISOString() : null
    }));
    const pendingLimits = [
      ...(sc.pendingEx1Orders || []).map((e) => ({
        symbol: e.symbol,
        side: e.side,
        bucket: `${e.bucket} (EX1)`,
        limitPrice: e.limitPrice,
        notionalUsd: e.notionalUsd,
        remainingTtlBars: Math.max(0, this.engine.cfg.ex1WaitMins - (e.minsElapsed || 0)),
        createdAt: e.placedTs ? new Date(e.placedTs).toISOString() : null
      })),
      ...(sc.pendingLimits || []).map((o) => {
        const is1mLimit = o.bucket === 'EUPHORIA_S4' || o.bucket === 'SL48_LIM' || o.bucket === 'FLIPS_INV8H';
        return {
          symbol: o.symbol,
          side: o.side,
          bucket: o.bucket,
          limitPrice: o.limitPrice,
          notionalUsd: o.notionalUsd,
          remainingTtlBars: is1mLimit
            ? Math.max(0, (o.ttlMins || 240) - (o.minsElapsed || 0))
            : Math.max(0, (o.ttlBars || 16) - (o.barsElapsed || 0)),
          ttlUnit: is1mLimit ? 'm' : '15m',
          createdAt: o.placedTs ? new Date(o.placedTs).toISOString() : null
        };
      })
    ];

    return {
      startedAt: this.startedAt,
      lastRefreshAt: sc.lastHeartbeat?.ts_iso || this.startedAt,
      books: {
        [this.alabBookId]: {
          id: this.alabBookId,
          label: this.alabBookLabel,
          rules: this.alabBookRules,
          equity: sc.equityUsd,
          roiPct: sc.roiPct,
          maxDrawdownPct: sc.maxDrawdownPct,
          openCount: openTrades.length,
          pendingCount: pendingLimits.length,
          closedCount: sc.closedCount,
          winRatePct: sc.winRatePct,
          profitFactor: sc.profitFactor,
          rollingRtFrictionBps: sc.rollingRtFrictionBps,
          regime: sc.lastHeartbeat?.is_btc_flush ? (sc.lastHeartbeat?.is_deep_flush ? 'DEEP_FLUSH' : 'FLUSH') : 'CALM',
          warmedUp: sc.warmedUp,
          warmedSymbolsCount: sc.warmedSymbolsCount,
          activeFeedVenue: sc.activeFeedVenue,
          mode: sc.mode,
          LIVE_TRADING: sc.LIVE_TRADING,
          circuitBreakerTripped: sc.circuitBreakerTripped,
          circuitBreakerReason: sc.circuitBreakerReason,
          killSwitchTripped: sc.killSwitchTripped,
          killSwitchReason: sc.killSwitchReason,
          exposure: sc.exposure,
          openTrades,
          pendingLimits,
          recentClosed: sc.recentClosed
        }
      }
    };
  }
}

let _v10bController = null;

export function getV10bController() {
  if (!_v10bController) {
    _v10bController = new V10bShadowLoopController();
  }
  return _v10bController;
}

export async function startV10bShadowLoop() {
  const ctrl = getV10bController();
  return ctrl.start();
}

export function getV10bScorecard() {
  return getV10bController().getScorecard();
}

export function getV10bALabPayload() {
  return getV10bController().getALabPayload();
}

// Explicit v10-C aliases (Slot #61)
export const V10cShadowLoopController = V10bShadowLoopController;
export const getV10cController = getV10bController;
export const startV10cShadowLoop = startV10bShadowLoop;
export const getV10cScorecard = getV10bScorecard;
export const getV10cALabPayload = getV10bALabPayload;
