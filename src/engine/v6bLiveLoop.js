/**
 * Live 15m Candle-Close Shadow Loop for Trade Reviewer v6-B (PAPER / SANDBOX Mode by Default)
 *
 * Strictly locked to PAPER_SANDBOX (`LIVE_TRADING: false` from CONFIG.v6bEngine).
 * Implements all 4 production reliability safeguards:
 *   1. Atomic State Persistence & Crash Recovery (`data/v6b_state.json` via tmp + fsync + rename)
 *   2. Idempotent Bar-Close (`lastProcessedCloseTime`) & Startup Warmup Guard (>= 200 closed 15m bars)
 *   3. Realistic Live Order-Book Shadow Fills (Binance Futures depth + bookTicker VWAP walk for
 *      FLUSH_L 1.0x Market Buy & SQ_BLEED 1.5x Market Sell; live 1m tick monitoring for CALM_L +0.75% Buy-Stop)
 *   4. Monthly Causal Model Hot-Reload (`latest_live` in `v6bModelArtifact.json` without resetting open slots)
 *      & Structured 15m Health Heartbeat
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { evaluateToken } from './stateMachine.js';
import { computeCandleCVDProxy } from './microstructure.js';
import { isExcludedResMomSymbol } from '../backtest/shadowWalletResMom.js';
import {
  V6bExecutionEngine,
  scoreV6bMlLong,
  getV6bFeatureMeans
} from './v6bExecutionEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

const M1_MS = 60_000;
const M15_MS = 900_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const FAPI = 'https://fapi.binance.com';
const BYBIT_API = 'https://api.bybit.com';
const OKX_API = 'https://www.okx.com';
const VISION_API = 'https://data-api.binance.vision';
const A7_15M = 2 / (7 * 96 + 1);
const A30_15M = 2 / (30 * 96 + 1);

const FEED_VENUES = ['binance_fapi', 'bybit', 'okx', 'binance_vision'];
const VENUE_THROTTLE_COOLDOWN_MS = 5 * 60_000;

const r4 = (v) => (v == null || !Number.isFinite(v) ? 0 : +v.toFixed(4));

async function defaultFetchJson(url, timeoutMs = 8000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} for ${url}`);
    err.httpStatus = res.status;
    throw err;
  }
  return res.json();
}

export function extractHttpStatus(err) {
  if (!err) return null;
  if (Number.isFinite(err.httpStatus)) return err.httpStatus;
  const m = String(err.message || '').match(/HTTP\s+(\d{3})/i);
  return m ? Number(m[1]) : null;
}

function toOkxSwapInstId(symbol) {
  if (!symbol || !symbol.endsWith('USDT')) return null;
  const base = symbol.slice(0, -4);
  if (!base) return null;
  return `${base}-USDT-SWAP`;
}

function fromOkxSwapInstId(instId) {
  if (!instId || !instId.endsWith('-USDT-SWAP')) return null;
  return `${instId.slice(0, -10)}USDT`;
}

function intervalToMs(interval) {
  if (interval === '1m') return M1_MS;
  if (interval === '15m') return M15_MS;
  if (interval === '1d') return DAY_MS;
  return M15_MS;
}

/**
 * Pure helper: walk order-book depth levels (`[[price, qty], ...]`) for a target USD notional.
 * Returns VWAP fill price, depth slippage bps vs top-of-book, and fill coverage.
 */
export function walkOrderBookForNotional(levels, notionalUsd) {
  if (!Array.isArray(levels) || !levels.length || !(notionalUsd > 0)) {
    return null;
  }
  const topPx = Number(levels[0]?.[0] || 0);
  if (!(topPx > 0)) return null;

  let remainingUsd = notionalUsd;
  let totalQty = 0;
  let totalUsd = 0;
  let levelsUsed = 0;

  for (const lvl of levels) {
    const px = Number(lvl[0]);
    const qty = Number(lvl[1]);
    if (!(px > 0) || !(qty > 0)) continue;
    const lvlUsd = px * qty;
    levelsUsed += 1;
    if (lvlUsd >= remainingUsd) {
      totalQty += remainingUsd / px;
      totalUsd += remainingUsd;
      remainingUsd = 0;
      break;
    } else {
      totalQty += qty;
      totalUsd += lvlUsd;
      remainingUsd -= lvlUsd;
    }
  }

  // If book was thinner than notionalUsd, assume remainder fills at last visible level with +15 bps penalty
  if (remainingUsd > 0) {
    const lastPx = Number(levels[levels.length - 1]?.[0] || topPx);
    const penaltyPx = lastPx * 1.0015;
    totalQty += remainingUsd / penaltyPx;
    totalUsd += remainingUsd;
  }

  const vwapPrice = totalQty > 0 ? totalUsd / totalQty : topPx;
  const depthSlippageBps = (Math.abs(vwapPrice - topPx) / topPx) * 10_000;
  return {
    topPrice: topPx,
    vwapPrice,
    depthSlippageBps,
    levelsUsed,
    filledFullDepth: remainingUsd === 0
  };
}

function buildOrderBookResult(symbol, isBuy, notionalUsd, bids, asks, sourceLabel, bestBidOverride = 0, bestAskOverride = 0) {
  const bestBid = Number(bestBidOverride || bids?.[0]?.[0] || 0);
  const bestAsk = Number(bestAskOverride || asks?.[0]?.[0] || 0);
  const mid = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : 0;
  const spreadBps = mid > 0 ? ((bestAsk - bestBid) / mid) * 10_000 : null;
  const levels = isBuy ? asks : bids;
  const walk = walkOrderBookForNotional(levels, notionalUsd);
  if (walk && walk.vwapPrice > 0) {
    return {
      symbol,
      side: isBuy ? 'BUY' : 'SELL',
      fillPrice: walk.vwapPrice,
      bestBid: bestBid || null,
      bestAsk: bestAsk || null,
      spreadBps,
      depthSlippageBps: walk.depthSlippageBps,
      levelsUsed: walk.levelsUsed,
      source: sourceLabel
    };
  }
  const fallbackPx = isBuy ? bestAsk : bestBid;
  if (fallbackPx > 0) {
    return {
      symbol,
      side: isBuy ? 'BUY' : 'SELL',
      fillPrice: fallbackPx,
      bestBid: bestBid || null,
      bestAsk: bestAsk || null,
      spreadBps,
      depthSlippageBps: 0,
      levelsUsed: 1,
      source: `${sourceLabel}_TOP`
    };
  }
  return null;
}

/**
 * Fetch live order-book depth with automatic multi-venue failover:
 *   Binance Futures -> Bybit Linear -> OKX Swap -> Binance Vision
 */
export async function fetchLiveOrderBookFill(symbol, side, notionalUsd, fetchJson = defaultFetchJson, opts = {}) {
  const isBuy = side === 'BUY' || side === 'LONG' || side === 'FLUSH_L' || side === 'CALM_L';
  const venues = opts.venues || FEED_VENUES;
  const onVenueError = typeof opts.onVenueError === 'function' ? opts.onVenueError : null;
  const onFailover = typeof opts.onFailover === 'function' ? opts.onFailover : null;
  const onVenueSuccess = typeof opts.onVenueSuccess === 'function' ? opts.onVenueSuccess : null;
  let failedPrimary = null;

  for (const venue of venues) {
    try {
      let result = null;
      if (venue === 'binance_fapi') {
        const [depthRes, tickerRes] = await Promise.allSettled([
          fetchJson(`${FAPI}/fapi/v1/depth?symbol=${symbol}&limit=20`, 5000),
          fetchJson(`${FAPI}/fapi/v1/ticker/bookTicker?symbol=${symbol}`, 5000)
        ]);
        if (depthRes.status === 'rejected' && tickerRes.status === 'rejected') {
          throw depthRes.reason || tickerRes.reason;
        }
        const depth = depthRes.status === 'fulfilled' ? depthRes.value : null;
        const ticker = tickerRes.status === 'fulfilled' ? tickerRes.value : null;
        result = buildOrderBookResult(
          symbol, isBuy, notionalUsd, depth?.bids, depth?.asks,
          depth ? 'BINANCE_FAPI_DEPTH20' : 'BINANCE_FAPI_BOOKTICKER',
          Number(ticker?.bidPrice || 0), Number(ticker?.askPrice || 0)
        );
      } else if (venue === 'bybit') {
        const raw = await fetchJson(`${BYBIT_API}/v5/market/orderbook?category=linear&symbol=${symbol}&limit=25`, 5000);
        const b = raw?.result?.b;
        const a = raw?.result?.a;
        result = buildOrderBookResult(symbol, isBuy, notionalUsd, b, a, 'BYBIT_LINEAR_DEPTH25');
      } else if (venue === 'okx') {
        const instId = toOkxSwapInstId(symbol);
        if (instId) {
          const raw = await fetchJson(`${OKX_API}/api/v5/market/books?instId=${instId}&sz=20`, 5000);
          const book = Array.isArray(raw?.data) ? raw.data[0] : null;
          result = buildOrderBookResult(symbol, isBuy, notionalUsd, book?.bids, book?.asks, 'OKX_SWAP_DEPTH20');
        }
      } else if (venue === 'binance_vision') {
        const depth = await fetchJson(`${VISION_API}/api/v3/depth?symbol=${symbol}&limit=20`, 5000);
        result = buildOrderBookResult(symbol, isBuy, notionalUsd, depth?.bids, depth?.asks, 'BINANCE_VISION_DEPTH20');
      }

      if (result) {
        if (onVenueSuccess) onVenueSuccess(venue);
        if (failedPrimary && onFailover) {
          onFailover({ fromVenue: failedPrimary.venue, toVenue: venue, httpStatus: failedPrimary.httpStatus, kind: 'depth', symbol });
        }
        return result;
      }
    } catch (err) {
      const httpStatus = extractHttpStatus(err);
      if (onVenueError) onVenueError(venue, httpStatus, err);
      if (!failedPrimary) failedPrimary = { venue, httpStatus, error: err.message };
    }
  }
  return null;
}

/**
 * Filter Binance (fapi / data-api.binance.vision) raw klines strictly to CLOSED candles (`closeTime <= nowMs`).
 */
export function parseClosedKlines(rawKlines, nowMs = Date.now(), interval = '15m') {
  if (!Array.isArray(rawKlines)) return [];
  const stepMs = intervalToMs(interval);
  const out = [];
  for (const k of rawKlines) {
    const openTime = Number(k[0]);
    const closeTime = Number(k[6] || (openTime + stepMs - 1));
    const open = Number(k[1]);
    const high = Number(k[2]);
    const low = Number(k[3]);
    const close = Number(k[4]);
    const volume = Number(k[5] || 0);
    const quoteVolume = Number(k[7] || volume * close);
    // Strict closed-bar filter: candle's closeTime must be <= nowMs
    if (openTime > 0 && close > 0 && closeTime <= nowMs) {
      out.push({ time: openTime, openTime, closeTime, open, high, low, close, volume, quoteVolume });
    }
  }
  out.sort((a, b) => a.openTime - b.openTime);
  return out;
}

/**
 * Filter Bybit v5 linear klines strictly to CLOSED candles (`closeTime <= nowMs`).
 */
export function parseBybitClosedKlines(rawResp, nowMs = Date.now(), interval = '15m') {
  const list = rawResp?.result?.list;
  if (!Array.isArray(list)) return [];
  const stepMs = intervalToMs(interval);
  const out = [];
  for (const k of list) {
    const openTime = Number(k[0]);
    const closeTime = openTime + stepMs - 1;
    const open = Number(k[1]);
    const high = Number(k[2]);
    const low = Number(k[3]);
    const close = Number(k[4]);
    const volume = Number(k[5] || 0);
    const quoteVolume = Number(k[6] || volume * close);
    if (openTime > 0 && close > 0 && closeTime <= nowMs) {
      out.push({ time: openTime, openTime, closeTime, open, high, low, close, volume, quoteVolume });
    }
  }
  out.sort((a, b) => a.openTime - b.openTime);
  return out;
}

/**
 * Filter OKX v5 SWAP candles strictly to CLOSED candles (`confirm === '1'` AND `closeTime <= nowMs`).
 */
export function parseOkxClosedKlines(rawResp, nowMs = Date.now(), interval = '15m') {
  const list = rawResp?.data;
  if (!Array.isArray(list)) return [];
  const stepMs = intervalToMs(interval);
  const out = [];
  for (const k of list) {
    const openTime = Number(k[0]);
    const closeTime = openTime + stepMs - 1;
    const open = Number(k[1]);
    const high = Number(k[2]);
    const low = Number(k[3]);
    const close = Number(k[4]);
    const volume = Number(k[5] || 0);
    const quoteVolume = Number(k[7] || volume * close);
    const confirmed = k[8] == null ? true : String(k[8]) === '1';
    if (openTime > 0 && close > 0 && confirmed && closeTime <= nowMs) {
      out.push({ time: openTime, openTime, closeTime, open, high, low, close, volume, quoteVolume });
    }
  }
  out.sort((a, b) => a.openTime - b.openTime);
  return out;
}

/**
 * Compute BTC causal macro context strictly from closed BTCUSDT 15m bars (+ optional 1d bars for EMA30d).
 */
export function computeBtcClosedContext(btcClosed15m, btcClosed1d = []) {
  if (!Array.isArray(btcClosed15m) || btcClosed15m.length < 100) return null;
  const last = btcClosed15m[btcClosed15m.length - 1];
  const lastTs = last.openTime;
  const bN = last.close;
  const byTs = new Map(btcClosed15m.map((b) => [b.openTime, b.close]));

  const b1 = byTs.get(lastTs - HOUR_MS) || btcClosed15m[Math.max(0, btcClosed15m.length - 5)].close;
  const b4 = byTs.get(lastTs - 4 * HOUR_MS) || btcClosed15m[Math.max(0, btcClosed15m.length - 17)].close;
  const b24 = byTs.get(lastTs - DAY_MS) || btcClosed15m[Math.max(0, btcClosed15m.length - 97)].close;

  // Compute EMA7d and EMA30d + 7d return (use 1d closed bars if available for accurate 30d seed)
  let b7 = byTs.get(lastTs - 7 * DAY_MS) || 0;
  let ema7 = btcClosed15m[0].close;
  let ema30 = btcClosed15m[0].close;

  if (Array.isArray(btcClosed1d) && btcClosed1d.length >= 30) {
    const a7d = 2 / (7 + 1);
    const a30d = 2 / (30 + 1);
    ema7 = btcClosed1d[0].close;
    ema30 = btcClosed1d[0].close;
    for (let i = 1; i < btcClosed1d.length; i++) {
      ema7 = a7d * btcClosed1d[i].close + (1 - a7d) * ema7;
      ema30 = a30d * btcClosed1d[i].close + (1 - a30d) * ema30;
    }
    if (!b7 && btcClosed1d.length >= 8) {
      b7 = btcClosed1d[btcClosed1d.length - 8].close;
    }
    // Refine with the most recent closed 15m bars since last daily close
    const lastDailyClose = btcClosed1d[btcClosed1d.length - 1].closeTime;
    for (const b of btcClosed15m) {
      if (b.openTime > lastDailyClose) {
        ema7 = A7_15M * b.close + (1 - A7_15M) * ema7;
        ema30 = A30_15M * b.close + (1 - A30_15M) * ema30;
      }
    }
  } else {
    for (let i = 1; i < btcClosed15m.length; i++) {
      ema7 = A7_15M * btcClosed15m[i].close + (1 - A7_15M) * ema7;
      ema30 = A30_15M * btcClosed15m[i].close + (1 - A30_15M) * ema30;
    }
  }

  const btc1hPct = b1 > 0 ? ((bN - b1) / b1) * 100 : 0;
  const btc4hPct = b4 > 0 ? ((bN - b4) / b4) * 100 : 0;
  const btc24Pct = b24 > 0 ? ((bN - b24) / b24) * 100 : 0;
  const btc7dPct = b7 > 0 ? ((bN - b7) / b7) * 100 : 0;
  const btcVsEma7Pct = ema7 > 0 ? ((bN - ema7) / ema7) * 100 : 0;
  const btcVsEma30Pct = ema30 > 0 ? ((bN - ema30) / ema30) * 100 : 0;

  return {
    barOpenTs: lastTs,
    barCloseTs: lastTs + M15_MS,
    btcClose: bN,
    btc1hPct,
    btc4hPct,
    btc24Pct,
    btc7dPct,
    btcVsEma7Pct,
    btcVsEma30Pct,
    btc4hRetDecimal: btc4hPct / 100,
    btc24hRetDecimal: btc24Pct / 100
  };
}

/**
 * Parse Bybit v5 `/v5/market/open-interest` (1h interval) into causal lagged OI metrics.
 */
export function parseBybitOpenInterest(rawResp, closedBars15m = []) {
  const list = Array.isArray(rawResp?.result?.list) ? [...rawResp.result.list] : [];
  if (list.length < 2) return null;
  list.sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
  const lastClose = closedBars15m.length ? Number(closedBars15m[closedBars15m.length - 1].close || 0) : 0;
  const oi0 = Number(list[list.length - 2]?.openInterest || 0);
  const oi1 = list.length >= 3 ? Number(list[list.length - 3]?.openInterest || 0) : 0;
  if (!(oi0 > 0)) return null;
  const oiChg1h = oi1 > 0 ? ((oi0 - oi1) / oi1) * 100 : null;
  let peakOi = oi0;
  for (const x of list.slice(0, -1)) peakOi = Math.max(peakOi, Number(x.openInterest || 0));
  let oiDiv = null;
  if (closedBars15m.length >= 12) {
    const l4H = Math.max(...closedBars15m.slice(-4).map((b) => b.high));
    const pH = Math.max(...closedBars15m.slice(-12, -4).map((b) => b.high));
    oiDiv = l4H > pH && oi0 < peakOi * 0.96;
  }
  return {
    oiUsd: lastClose > 0 ? oi0 * lastClose : oi0,
    oiChg1h,
    oiDivergenceBearish: oiDiv
  };
}

/**
 * Parse Bybit v5 `/v5/market/account-ratio` (1h/15min period) into causal whaleLS & retailLong.
 */
export function parseBybitAccountRatio(rawResp) {
  const list = Array.isArray(rawResp?.result?.list) ? [...rawResp.result.list] : [];
  if (list.length < 2) return null;
  list.sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
  const row = list[list.length - 2];
  const buyRatio = Number(row?.buyRatio);
  const sellRatio = Number(row?.sellRatio);
  if (!Number.isFinite(buyRatio) || !Number.isFinite(sellRatio) || buyRatio <= 0 || sellRatio <= 0) {
    return null;
  }
  return {
    whaleLS: buyRatio / sellRatio,
    retailLong: buyRatio * 100
  };
}

/**
 * Parse Bybit v5 `/v5/market/funding/history` into current & previous funding rate.
 */
export function parseBybitFundingHistory(rawResp) {
  const list = Array.isArray(rawResp?.result?.list) ? [...rawResp.result.list] : [];
  if (!list.length) return null;
  list.sort((a, b) => Number(a.fundingRateTimestamp || 0) - Number(b.fundingRateTimestamp || 0));
  const fr = Number(list[list.length - 1]?.fundingRate);
  const pr = list.length >= 2 ? Number(list[list.length - 2]?.fundingRate) : null;
  if (!Number.isFinite(fr)) return null;
  return {
    fundingRate: fr,
    prevFundingRate: Number.isFinite(pr) ? pr : null
  };
}

/**
 * Exact 34-feature extractor & candidate classifier matching `01_extract_trade_dataset_v5.mjs`.
 * Strictly requires >= `warmupMinBars` (default 200) closed 15m bars before emitting any candidate.
 * Any missing/null/NaN metadata feature is imputed strictly to `model.ridge.mu[i]` (never 1.0/50.0/0).
 */
export function buildV6bClosedBarCandidates({
  symbol,
  closedBars15m,
  btcCtx,
  fundingRate = null,
  prevFundingRate = null,
  oiUsd = null,
  oiChg1h = null,
  oiDivergenceBearish = null,
  whaleLS = null,
  retailLong = null,
  featureMeans = null,
  model = null,
  onImputed = null,
  symbolCooldowns = {},
  warmupMinBars = 200
}) {
  if (!Array.isArray(closedBars15m) || closedBars15m.length < warmupMinBars) return [];
  if (!btcCtx) return [];

  const means = featureMeans || (model ? getV6bFeatureMeans(model) : {});
  const imputedFeatures = [];
  const resolveFeature = (name, rawVal, validCheck = (v) => Number.isFinite(v)) => {
    const num = (rawVal === null || rawVal === undefined || rawVal === '') ? NaN : Number(rawVal);
    if (validCheck(num)) return r4(num);
    imputedFeatures.push(name);
    if (typeof onImputed === 'function') onImputed(name);
    const muVal = means[name];
    return Number.isFinite(muVal) ? muVal : null;
  };

  const n = closedBars15m.length;
  const last = closedBars15m[n - 1];
  const ts = last.openTime;
  const cl = last.close;
  const p24 = closedBars15m[Math.max(0, n - 97)]?.close || 0;
  if (!(cl > 0 && p24 > 0)) return [];

  const chg24 = ((cl - p24) / p24) * 100;
  let qv24 = 0;
  for (let i = Math.max(0, n - 96); i < n; i++) qv24 += closedBars15m[i].quoteVolume || (closedBars15m[i].volume * closedBars15m[i].close);
  if (qv24 < 5e6 || Math.abs(chg24) < 8) return [];

  let ema7 = closedBars15m[0].close;
  for (let i = 1; i < n; i++) ema7 = A7_15M * closedBars15m[i].close + (1 - A7_15M) * ema7;

  const slc = closedBars15m.slice(-290);
  const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;

  const hasFr = fundingRate !== null && fundingRate !== undefined && Number.isFinite(Number(fundingRate));
  const hasPrevFr = prevFundingRate !== null && prevFundingRate !== undefined && Number.isFinite(Number(prevFundingRate));
  const hasOiChg = oiChg1h !== null && oiChg1h !== undefined && Number.isFinite(Number(oiChg1h));
  const hasOiDiv = typeof oiDivergenceBearish === 'boolean';
  const hasWhale = whaleLS !== null && whaleLS !== undefined && Number.isFinite(Number(whaleLS)) && Number(whaleLS) > 0;
  const hasRetail = retailLong !== null && retailLong !== undefined && Number.isFinite(Number(retailLong)) && Number(retailLong) > 0 && Number(retailLong) < 100;

  const evalFr = hasFr ? Number(fundingRate) : ((means.frBps ?? 0) / 10000);
  const evalFVel = (hasFr && hasPrevFr) ? (Number(fundingRate) - Number(prevFundingRate)) : ((means.fVelBps ?? 0) / 10000);
  const evalOiChg = hasOiChg ? Number(oiChg1h) : (means.oiChg1h ?? 0);
  const evalWhale = hasWhale ? Number(whaleLS) : (means.whaleLS ?? 1.6949);
  const evalRetail = hasRetail ? Number(retailLong) : (means.retailLong ?? 55.2375);

  const ev = evaluateToken({
    symbol,
    exchange: 'BINANCE',
    price: cl,
    change24hPct: chg24,
    quoteVolume24h: qv24,
    candles: slc,
    fundingRate: evalFr,
    fundingVelocity: evalFVel,
    oiUsd: Number.isFinite(Number(oiUsd)) ? Number(oiUsd) : 0,
    oiChangePct: evalOiChg,
    oiDivergenceBearish: hasOiDiv ? oiDivergenceBearish : false,
    topTraderLongShortRatio: evalWhale,
    retailLongRatioPct: evalRetail,
    spotCvdSlope: cvd,
    perpCvdSlope: cvd,
    hasOnChainData: false,
    liqFlushDetected: chg24 <= -14 && hasOiChg && evalOiChg <= -8,
    btcRelativeStrengthPct: chg24 - btcCtx.btc24Pct,
    evaluatedAtMs: ts + M15_MS
  });

  const code = ev.state?.code || 'CHOP_NO_TRADE';
  const m = ev.metrics;
  const st = m.structure || {};
  const vr = m.volRegime || {};
  const vp = m.volumeProfile || {};

  const isBlockedSL =
    code === 'SQUEEZE_TRAP' &&
    cvd >= 10 &&
    (st.bosBullish || vr.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM') &&
    evalFr <= 0.00025 &&
    ev.longScore >= CONFIG.thresholds.highConvictionScore;

  const lastL = Number(symbolCooldowns[`${symbol}:LONG`] || 0);
  const lastSq = Number(symbolCooldowns[`${symbol}:SQ_BLEED`] || 0);
  const wantLong = (ev.longScore >= 58 || code === 'CAPITULATION_FLIP' || code === 'STRONG_LONG') && ts >= lastL;
  const wantSqBleed = (code === 'SQUEEZE_TRAP' && chg24 < 0 && !isBlockedSL && btcCtx.btcVsEma30Pct < 0) && ts >= lastSq;

  if (!wantLong && !wantSqBleed) return [];

  const p4h = closedBars15m[Math.max(0, n - 17)]?.close || cl;
  const p1h = closedBars15m[Math.max(0, n - 5)]?.close || cl;

  const features = {
    longScore: ev.longScore,
    shortScore: ev.shortScore,
    chg24: r4(chg24),
    chg4h: r4(((cl - p4h) / p4h) * 100),
    chg1h: r4(((cl - p1h) / p1h) * 100),
    qv24Log: r4(Math.log10(Math.max(1, qv24))),
    btc1h: r4(btcCtx.btc1hPct),
    btc24: r4(btcCtx.btc24Pct),
    btc7d: r4(btcCtx.btc7dPct),
    btcVsEma7: r4(btcCtx.btcVsEma7Pct),
    btcVsEma30: r4(btcCtx.btcVsEma30Pct),
    rsBtc: r4(m.btcRelativeStrengthPct),
    frBps: resolveFeature('frBps', hasFr ? Number(fundingRate) * 10000 : null),
    fVelBps: resolveFeature('fVelBps', (hasFr && hasPrevFr) ? (Number(fundingRate) - Number(prevFundingRate)) * 10000 : null),
    oiChg1h: resolveFeature('oiChg1h', hasOiChg ? Number(oiChg1h) : null),
    oiDiv: resolveFeature('oiDiv', hasOiDiv ? (oiDivergenceBearish ? 1 : 0) : null),
    whaleLS: resolveFeature('whaleLS', hasWhale ? Number(whaleLS) : null, (v) => Number.isFinite(v) && v > 0),
    retailLong: resolveFeature('retailLong', hasRetail ? Number(retailLong) : null, (v) => Number.isFinite(v) && v > 0 && v < 100),
    cvd: r4(cvd),
    zScore: r4(m.zScore),
    stretch: r4(m.stretchPct),
    rsi14: r4(m.rsi14),
    atrPct: r4(vr.atr > 0 ? (vr.atr / cl) * 100 : 1.5),
    bbWidth: r4(vr.bbWidthPct),
    distEma7d: r4(ema7 > 0 ? ((cl - ema7) / ema7) * 100 : 0),
    belowVwap: cl < m.vwap ? 1 : 0,
    inAirPocket: vp.inAirPocket ? 1 : 0,
    bosBull: st.bosBullish ? 1 : 0,
    bosBear: st.bosBearish ? 1 : 0,
    chochBear: st.chochBearish ? 1 : 0,
    sfpHi: st.sfpHigh ? 1 : 0,
    sfpLo: st.sfpLow ? 1 : 0,
    wickAbs: st.upperWickAbsorption ? 1 : 0,
    isSqueeze: vr.isSqueeze ? 1 : 0
  };

  const out = [];
  if (wantLong) {
    out.push({ symbol, side: 'LONG', signalClose: cl, qv24Usd: qv24, features, imputedFeatures: [...imputedFeatures], cooldownUntilTs: ts + 8 * HOUR_MS });
  }
  if (wantSqBleed) {
    out.push({ symbol, side: 'SQ_BLEED', signalClose: cl, qv24Usd: qv24, features, imputedFeatures: [...imputedFeatures], cooldownUntilTs: ts + 4 * HOUR_MS });
  }
  return out;
}

/**
 * Controller managing the live 15m candle-close shadow loop, warmup cache, atomic persistence,
 * order-book shadow fills, 1m CALM_L stop monitor, and monthly model hot-reload.
 */
export class V6bLiveLoopController {
  constructor(options = {}) {
    const cfg = CONFIG.v6bEngine || {};
    this.rootDir = options.rootDir || ROOT_DIR;
    this.engineTag = options.engineTag || 'v6-B';
    this.alabBookId = options.alabBookId || 'V6B_CHAMPION_SHADOW';
    this.alabBookLabel = options.alabBookLabel || '#57 V6B_CHAMPION_SHADOW (v6-B)';
    this.alabBookRules = options.alabBookRules || 'ML Top25% L (1.0x Mkt FLUSH / 0.5x +0.75% Stop CALM) + SQ_BLEED S (1.5x) · 10s · Pace2 · 48h · PAPER_SANDBOX';
    this.stateFilePath = options.stateFilePath || path.join(this.rootDir, cfg.stateFileRelPath || 'data/v6b_state.json');
    this.auditLogPath = options.auditLogPath || path.join(this.rootDir, cfg.auditLogRelPath || 'v6b_execution_audit.jsonl');
    this.modelArtifactPath = options.modelArtifactPath || path.join(this.rootDir, cfg.modelArtifactRelPath || 'src/engine/v6bModelArtifact.json');
    this.modelKey = options.modelKey || cfg.modelKey || 'latest_live';
    this.warmupMinBars = options.warmupMinBars ?? cfg.warmupMinBars ?? 200;
    this.warmupFetchBars = Math.max(this.warmupMinBars + 10, options.warmupFetchBars ?? cfg.warmupFetchBars ?? 290);
    this.maxTrackedSymbols = options.maxTrackedSymbols ?? 45;
    this.fetchJson = options.fetchJson || defaultFetchJson;
    this.logger = options.logger || console;

    this.engine = new V6bExecutionEngine({
      LIVE_TRADING: false, // Hard PAPER_SANDBOX lock
      stateFilePath: this.stateFilePath,
      auditLogPath: this.auditLogPath,
      ...options.engineOptions
    });

    this.warmedUp = false;
    this.warmedSymbols = new Set();
    this.closedBarsCache = new Map(); // symbol -> Array<closed 15m bars>
    this.btcDailyCache = [];
    this.lastHeartbeat = null;
    this.lastError = null;
    this.runningCycle = false;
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
    this.metadataSource = 'binance';
    this.imputedFeatureCounts = {};
    this.metadataStats = { binance: 0, bybit: 0, mean_imputed: 0 };
  }

  _recordImputedFeature(name) {
    if (!name) return;
    this.imputedFeatureCounts[name] = (this.imputedFeatureCounts[name] || 0) + 1;
  }

  /**
   * Fetch per-symbol OI, whale/retail ratio, and funding metadata with automatic failover:
   *   Binance Futures -> Bybit Linear (`/v5/market/open-interest`, `/v5/market/account-ratio`, `/v5/market/funding/history`) -> mean_imputed
   */
  async fetchSymbolMetadataWithFailover(sym, closedBars15m, premMap = new Map(), nowMs = Date.now()) {
    const skipBinanceMeta = Number(this.venueCooldownUntil.binance_fapi || 0) > nowMs;
    const prem = premMap.get(sym);
    let fr = prem?.lastFundingRate != null && Number.isFinite(Number(prem.lastFundingRate)) ? Number(prem.lastFundingRate) : null;
    let pr = null;
    let oiUsd = null;
    let oiChg1h = null;
    let oiDiv = null;
    let whaleLS = null;
    let retailLong = null;
    let source = 'mean_imputed';

    // 1. Try Binance Futures metadata if not in 418/429 cooldown
    if (!skipBinanceMeta) {
      let binanceThrottled = false;
      const safeBin = async (url) => {
        try {
          return await this.fetchJson(url, 5000);
        } catch (err) {
          const st = extractHttpStatus(err);
          if (st === 418 || st === 429) {
            this._recordVenueError('binance_fapi', st, err, nowMs);
            binanceThrottled = true;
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
      if (!binanceThrottled && (oiChg1h != null || whaleLS != null || retailLong != null)) {
        source = 'binance';
      }
    }

    // 2. Automatic failover to Bybit Linear public REST endpoints when Binance is throttled or missing metadata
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

      if (oiParsed || ratioParsed) {
        source = 'bybit';
      }
    }

    this.metadataStats[source] = (this.metadataStats[source] || 0) + 1;
    return {
      source,
      fundingRate: fr,
      prevFundingRate: pr,
      oiUsd,
      oiChg1h,
      oiDivergenceBearish: oiDiv,
      whaleLS,
      retailLong
    };
  }

  _getOrderedVenues(nowMs = Date.now()) {
    const ready = [];
    const cooling = [];
    for (const v of FEED_VENUES) {
      const until = Number(this.venueCooldownUntil[v] || 0);
      if (until > nowMs) cooling.push(v);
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
    if (this.recentFailovers.length > 50) {
      this.recentFailovers = this.recentFailovers.slice(-50);
    }
    this.logger.warn(
      `[${this.engineTag} FEED_FAILOVER] ${kind}${symbol ? `(${symbol})` : ''}: ${fromVenue} (HTTP ${httpStatus ?? 'ERR'}) -> ${toVenue}`
    );
    try {
      this.engine.logAudit({
        event: 'FEED_FAILOVER',
        ts,
        bucket: 'SYSTEM',
        from_venue: fromVenue,
        to_venue: toVenue,
        http_status: httpStatus ?? null,
        kind,
        symbol
      });
    } catch {}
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

  /**
   * Startup sequence:
   *   1. Load causal ML model (`latest_live` by default)
   *   2. Restore persisted state from `data/v6b_state.json` & reconcile active slots
   *   3. Backfill >= 200 closed 15m bars for BTCUSDT and tracked/active symbols
   */
  async initAndWarmup({ skipNetworkWarmup = false, nowMs = Date.now() } = {}) {
    // 1. Load model artifact
    this.engine.hotReloadModelIfChanged(this.modelArtifactPath, this.modelKey, { force: true, ts: nowMs });

    // 2. Crash-recovery state reload + active slot reconciliation
    const restored = await this.engine.loadStateSafe(this.stateFilePath);
    const activeSymbols = this.engine.openPositions.map((p) => p.symbol);
    // In PAPER_SANDBOX mode, reconcile internal slots against restored ledger & enforce slot invariants
    const uniqueOpen = new Set(activeSymbols);
    if (uniqueOpen.size !== activeSymbols.length || this.engine.getTotalOccupiedSlots() > this.engine.maxSlots) {
      this.engine.tripCircuitBreaker(
        `STARTUP_RECONCILE_INVARIANT_FAILED (open=${activeSymbols.length}, unique=${uniqueOpen.size}, total=${this.engine.getTotalOccupiedSlots()})`,
        nowMs
      );
    } else {
      this.engine.reconcileWithExchange(activeSymbols, nowMs);
    }

    if (restored) {
      this.logger.log(
        `[${this.engineTag} STARTUP] Restored ${path.basename(this.stateFilePath)} (${this.engine.openPositions.length} open, ${this.engine.pendingStops.length} pending, lastClose=${this.engine.lastProcessedCloseTime ? new Date(this.engine.lastProcessedCloseTime).toISOString() : 'none'})`
      );
    } else {
      await this.engine.saveStateAtomic(this.stateFilePath);
      this.logger.log(`[${this.engineTag} STARTUP] Initialized fresh PAPER_SANDBOX state -> ${this.stateFilePath}`);
    }

    // 3. Backfill >= 200 closed 15m bars for BTCUSDT + tracked symbols
    if (!skipNetworkWarmup) {
      await this.warmupClosedBars(nowMs);
    }
    return {
      restored,
      warmedUp: this.warmedUp,
      warmedSymbolsCount: this.warmedSymbols.size,
      openPositions: this.engine.openPositions.length,
      pendingStops: this.engine.pendingStops.length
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

      const mustTrack = new Set([
        ...this.engine.openPositions.map((p) => p.symbol),
        ...this.engine.pendingStops.map((o) => o.symbol)
      ]);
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
        `[${this.engineTag} WARMUP] Backfilled >=${this.warmupMinBars} closed 15m bars for ${this.warmedSymbols.size} symbols via ${this.activeFeedVenue} (BTCUSDT=${btc15.length} bars, warmedUp=${this.warmedUp})`
      );
    } catch (err) {
      this.lastError = `Warmup error: ${err.message}`;
      this.logger.warn(`[${this.engineTag} WARMUP] ${this.lastError}`);
    }
  }

  /**
   * Manual or automatic monthly causal model hot-reload without resetting open slots.
   */
  reloadModelArtifact({ force = false, ts = Date.now() } = {}) {
    return this.engine.hotReloadModelIfChanged(this.modelArtifactPath, this.modelKey, { force, ts });
  }

  /**
   * Core idempotent 15m closed-bar handler (can be driven by live Binance poll or injected test payload).
   */
  async processClosedBarPayload({
    barCloseTs,
    btcClosed15m,
    btcClosed1d = [],
    barsBySymbol,
    candidates = [],
    orderBookFills = new Map()
  }) {
    // 1. Warmup guard: refuse signal evaluation until BTCUSDT has >= warmupMinBars closed 15m bars
    if (!Array.isArray(btcClosed15m) || btcClosed15m.length < this.warmupMinBars) {
      return { skipped: true, reason: `WARMUP_INCOMPLETE (${btcClosed15m?.length || 0} < ${this.warmupMinBars} bars)` };
    }

    // 2. Idempotency guard: ignore duplicate WebSocket/REST triggers for the same 15m close timestamp
    if (!this.engine.shouldProcessBarClose(barCloseTs)) {
      return { skipped: true, reason: `DUPLICATE_BAR_CLOSE (${barCloseTs} <= ${this.engine.lastProcessedCloseTime})` };
    }

    // 3. Hot-reload monthly causal model if artifact changed on disk (zero position reset)
    this.reloadModelArtifact({ force: false, ts: barCloseTs });

    const btcCtx = computeBtcClosedContext(btcClosed15m, btcClosed1d);
    if (!btcCtx) return { skipped: true, reason: 'BTC_CONTEXT_UNAVAILABLE' };

    // 4. Manage existing open positions & pending CALM_L buy-stops on closed 15m bar
    this.engine.onClosedBarMarketUpdate(barCloseTs, barsBySymbol, orderBookFills);

    // 5. Evaluate & execute new closed-bar signals (with live order-book fills when provided)
    const executed = this.engine.processClosedBarSignals(barCloseTs, btcCtx, candidates, { orderBookFills });

    // Update per-symbol cooldowns for evaluated candidates
    for (const c of candidates) {
      if (c.cooldownUntilTs) {
        this.engine.symbolCooldowns[`${c.symbol}:${c.side}`] = c.cooldownUntilTs;
      }
    }

    // 6. Mark bar close processed & atomically persist `data/v6b_state.json`
    this.engine.markBarCloseProcessed(barCloseTs);
    await this.engine.saveStateAtomic(this.stateFilePath);

    // 7. Emit structured 15m health heartbeat
    const hb = this.engine.getHeartbeat(barCloseTs, btcCtx);
    this.lastHeartbeat = hb;
    this.logger.log(this.engine.formatHeartbeatLine(hb));

    return { skipped: false, barCloseTs, executed, heartbeat: hb };
  }

  /**
   * Live Binance Futures 15m closed-bar cycle: fetches closed 15m klines, OI/whale/retail/funding,
   * live order-book depth fills for FLUSH_L / SQ_BLEED market triggers, and runs `processClosedBarPayload`.
   */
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
      if (barCloseTs <= this.engine.lastProcessedCloseTime) {
        this.closedBarsCache.set('BTCUSDT', btc15);
        this.btcDailyCache = btc1d;
        this.warmedSymbols.add('BTCUSDT');
        this.warmedUp = true;
        this.lastError = null;
        return { skipped: true, reason: `DUPLICATE_BAR_CLOSE (${barCloseTs})` };
      }

      this.closedBarsCache.set('BTCUSDT', btc15);
      this.btcDailyCache = btc1d;
      this.warmedSymbols.add('BTCUSDT');
      this.warmedUp = true;
      this.lastError = null;

      const btcCtx = computeBtcClosedContext(btc15, btc1d);
      const premMap = new Map((Array.isArray(premiums) ? premiums : []).map((p) => [p.symbol, p]));
      for (const t of (Array.isArray(tickers) ? tickers : [])) {
        if (!premMap.has(t.symbol) && t.lastFundingRate != null) {
          premMap.set(t.symbol, { symbol: t.symbol, lastFundingRate: t.lastFundingRate });
        }
      }

      const activeSyms = new Set([
        ...this.engine.openPositions.map((p) => p.symbol),
        ...this.engine.pendingStops.map((o) => o.symbol)
      ]);
      const candidateSyms = (Array.isArray(tickers) ? tickers : [])
        .filter((t) => t.symbol?.endsWith('USDT') && !t.symbol.includes('_') && t.symbol !== 'BTCUSDT' && !isExcludedResMomSymbol(t.symbol))
        .filter((t) => Number(t.quoteVolume || 0) >= 5e6 && Math.abs(Number(t.priceChangePercent || 0)) >= 8)
        .sort((a, b) => Math.abs(Number(b.priceChangePercent || 0)) - Math.abs(Number(a.priceChangePercent || 0)))
        .slice(0, this.maxTrackedSymbols)
        .map((t) => t.symbol);

      const targets = [...new Set([...activeSyms, ...candidateSyms])];
      const barsBySymbol = new Map();
      const candidates = [];
      const featureMeans = getV6bFeatureMeans(this.engine.model);
      const cycleSources = { binance: 0, bybit: 0, mean_imputed: 0 };

      for (let i = 0; i < targets.length; i += 6) {
        const batch = targets.slice(i, i + 6);
        await Promise.all(batch.map(async (sym) => {
          try {
            const klRes = await this.fetchClosedKlinesWithFailover(sym, '15m', this.warmupFetchBars, nowMs, 6500);
            const closed = klRes.bars;
            if (!closed.length) return;
            const latestBar = closed[closed.length - 1];
            barsBySymbol.set(sym, latestBar);

            if (closed.length < this.warmupMinBars) return;
            this.closedBarsCache.set(sym, closed);
            this.warmedSymbols.add(sym);

            const meta = await this.fetchSymbolMetadataWithFailover(sym, closed, premMap, nowMs);
            cycleSources[meta.source] = (cycleSources[meta.source] || 0) + 1;

            const symCands = buildV6bClosedBarCandidates({
              symbol: sym,
              closedBars15m: closed,
              btcCtx,
              fundingRate: meta.fundingRate,
              prevFundingRate: meta.prevFundingRate,
              oiUsd: meta.oiUsd,
              oiChg1h: meta.oiChg1h,
              oiDivergenceBearish: meta.oiDivergenceBearish,
              whaleLS: meta.whaleLS,
              retailLong: meta.retailLong,
              featureMeans,
              onImputed: (featName) => this._recordImputedFeature(featName),
              symbolCooldowns: this.engine.symbolCooldowns,
              warmupMinBars: this.warmupMinBars
            });
            candidates.push(...symCands);
          } catch {}
        }));
      }

      if (cycleSources.binance > 0 && cycleSources.binance >= cycleSources.bybit) {
        this.metadataSource = 'binance';
      } else if (cycleSources.bybit > 0) {
        this.metadataSource = 'bybit';
      } else if (cycleSources.mean_imputed > 0) {
        this.metadataSource = 'mean_imputed';
      }

      // Query realistic live Binance order-book depth fills for immediate market triggers (FLUSH_L 1.0x / SQ_BLEED 1.5x)
      const isFlush = this.engine.computeIsBtcFlush(btcCtx.btc4hRetDecimal, btcCtx.btc24hRetDecimal);
      const orderBookFills = new Map();
      const marketTriggerReqs = [];
      for (const c of candidates) {
        if (c.side === 'SQ_BLEED') {
          if (Number.isFinite(Number(c.qv24Usd)) && Number(c.qv24Usd) < this.engine.minSqBleedVolUsd) continue;
          marketTriggerReqs.push({
            symbol: c.symbol,
            side: 'SELL',
            notionalUsd: this.engine.baseSlotNotionalUsd * this.engine.sizing.SQ_BLEED
          });
        } else if (c.side === 'LONG' && isFlush && this.engine.model) {
          const sc = scoreV6bMlLong(c.features, this.engine.model);
          if (sc.isTop25) {
            marketTriggerReqs.push({
              symbol: c.symbol,
              side: 'BUY',
              notionalUsd: this.engine.baseSlotNotionalUsd * this.engine.sizing.FLUSH_L
            });
          }
        }
      }

      await Promise.all(marketTriggerReqs.map(async (req) => {
        const ob = await fetchLiveOrderBookFill(req.symbol, req.side, req.notionalUsd, this.fetchJson, {
          venues: this._getOrderedVenues(nowMs),
          onVenueError: (v, st, err) => this._recordVenueError(v, st, err, nowMs),
          onVenueSuccess: (v) => this._recordVenueSuccess(v),
          onFailover: (info) => this._logFeedFailover({ ...info, ts: nowMs })
        });
        if (ob) orderBookFills.set(req.symbol, ob);
      }));

      return await this.processClosedBarPayload({
        barCloseTs,
        btcClosed15m: btc15,
        btcClosed1d: btc1d,
        barsBySymbol,
        candidates,
        orderBookFills
      });
    } catch (err) {
      this.lastError = err.message;
      this.logger.warn(`[${this.engineTag} 15m LOOP ERROR] ${err.message}`);
      return { skipped: true, reason: err.message };
    } finally {
      this.runningCycle = false;
    }
  }

  /**
   * Fast 1m tick monitor for live CALM_L (+0.75% buy-stop) orders across their 4-bar TTL.
   * Queries live 1m klines and Binance ask order-book depth when triggered, logs exact trigger
   * timestamp & slippage bps to `v6b_execution_audit.jsonl`, and persists `data/v6b_state.json`.
   */
  async tickLive1mStops(nowMs = Date.now()) {
    if (!this.engine.pendingStops.length) return 0;
    const bars1mBySymbol = new Map();
    const orderBookFills = new Map();

    await Promise.all(this.engine.pendingStops.map(async (ord) => {
      try {
        const res1m = await this.fetchClosedKlinesWithFailover(ord.symbol, '1m', 5, nowMs, 4500);
        const parsed = res1m.bars;
        if (!parsed.length) return;
        bars1mBySymbol.set(ord.symbol, parsed);

        const triggered = parsed.some((b) => b.openTime >= ord.placedTs && b.high >= ord.stopPrice);
        if (triggered) {
          const ob = await fetchLiveOrderBookFill(ord.symbol, 'BUY', ord.notionalUsd, this.fetchJson, {
            venues: this._getOrderedVenues(nowMs),
            onVenueError: (v, st, err) => this._recordVenueError(v, st, err, nowMs),
            onVenueSuccess: (v) => this._recordVenueSuccess(v),
            onFailover: (info) => this._logFeedFailover({ ...info, ts: nowMs })
          });
          if (ob) orderBookFills.set(ord.symbol, ob);
        }
      } catch {}
    }));

    const filled = this.engine.onIntrabar1mUpdate(nowMs, bars1mBySymbol, orderBookFills);
    if (filled > 0) {
      await this.engine.saveStateAtomic(this.stateFilePath);
    }
    return filled;
  }

  /**
   * Start exact 15m candle-close boundary scheduler (+3s buffer), 60s idempotent backup poll,
   * and 60s live 1m CALM_L buy-stop monitor.
   */
  async start() {
    await this.initAndWarmup();

    const scheduleNext15mBoundary = () => {
      const now = Date.now();
      const nextBoundary = Math.ceil(now / M15_MS) * M15_MS + 3_000;
      const delayMs = Math.max(2_000, nextBoundary - now);
      const t = setTimeout(async () => {
        await this.runLiveClosedBarCycle().catch(() => {});
        scheduleNext15mBoundary();
      }, delayMs);
      this._timers.push(t);
    };

    scheduleNext15mBoundary();
    // 60s warmup auto-retry until warmedUp === true
    const warmupRetryTimer = setInterval(() => {
      if (this.warmedUp) {
        clearInterval(warmupRetryTimer);
        return;
      }
      if (!this.runningCycle) {
        this.warmupClosedBars().catch(() => {});
      }
    }, 60_000);
    this._timers.push(warmupRetryTimer);
    // 60s idempotent safety poll (duplicate timestamps dropped by lastProcessedCloseTime)
    this._timers.push(setInterval(() => {
      this.runLiveClosedBarCycle().catch(() => {});
    }, 60_000));
    // 60s live 1m monitor for resting CALM_L buy-stops
    this._timers.push(setInterval(() => {
      this.tickLive1mStops().catch(() => {});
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
    return {
      engineTag: this.engineTag,
      mode: this.engine.mode,
      LIVE_TRADING: this.engine.LIVE_TRADING,
      disableCalmL: this.engine.disableCalmL,
      minSqBleedVolUsd: this.engine.minSqBleedVolUsd,
      sizing: { ...this.engine.sizing },
      stateFile: path.basename(this.stateFilePath),
      auditLog: path.basename(this.auditLogPath),
      warmedUp: this.warmedUp,
      warmedSymbolsCount: this.warmedSymbols.size,
      warmupMinBars: this.warmupMinBars,
      activeFeedVenue: this.activeFeedVenue,
      metadataSource: this.metadataSource,
      imputedFeatureCounts: { ...this.imputedFeatureCounts },
      metadataStats: { ...this.metadataStats },
      feedStats: this.feedStats,
      recentFailovers: this.recentFailovers.slice(-15),
      modelMeta: this.engine.modelMeta,
      lastProcessedCloseTime: this.engine.lastProcessedCloseTime,
      lastProcessedCloseIso: this.engine.lastProcessedCloseTime
        ? new Date(this.engine.lastProcessedCloseTime).toISOString()
        : null,
      activeSlots: this.engine.getTotalOccupiedSlots(),
      maxSlots: this.engine.maxSlots,
      openPositions: this.engine.openPositions,
      pendingStops: this.engine.pendingStops.map((o) => ({
        ...o,
        remainingTtlBars: Math.max(0, this.engine.calmBuyStopTtlBars - (o.barsElapsed || 0))
      })),
      rollingRtFrictionBps: Number(this.engine.getRollingFrictionBps().toFixed(2)),
      bucketFrictionBps: {
        FLUSH_L: this.engine.getBucketRollingFrictionBps('FLUSH_L'),
        CALM_L: this.engine.getBucketRollingFrictionBps('CALM_L'),
        SQ_BLEED: this.engine.getBucketRollingFrictionBps('SQ_BLEED')
      },
      circuitBreakerTripped: this.engine.circuitBreakerTripped,
      circuitBreakerReason: this.engine.circuitBreakerReason,
      stats: this.engine.stats,
      lastHeartbeat: this.lastHeartbeat,
      lastError: this.lastError
    };
  }

  getALabPayload() {
    const startBal = Number(this.engine.startingEquityUsd || 1000);
    const st = this.engine.stats || {};
    const realizedPnlUsd = Number(st.realizedPnlUsd ?? 0);
    const closedList = Array.isArray(this.engine.closedTrades) ? this.engine.closedTrades : [];
    const closedCount = closedList.length || (Number(st.exitsByReason?.SL || 0) + Number(st.exitsByReason?.TP || 0) + Number(st.exitsByReason?.MAX_HOLD || 0));
    let wins = 0;
    let grossWinUsd = 0;
    let grossLossUsd = 0;
    for (const tr of closedList) {
      const p = Number(tr.pnlUsd || 0);
      if (p > 0) {
        wins += 1;
        grossWinUsd += p;
      } else if (p < 0) {
        grossLossUsd += Math.abs(p);
      }
    }
    const winRatePct = closedList.length > 0 ? Number(((wins / closedList.length) * 100).toFixed(1)) : null;
    const profitFactor = grossLossUsd > 0
      ? Number((grossWinUsd / grossLossUsd).toFixed(2))
      : (grossWinUsd > 0 ? 99 : null);
    const equity = Number((startBal + realizedPnlUsd).toFixed(2));
    const roiPct = Number((((equity - startBal) / startBal) * 100).toFixed(2));
    const maxDrawdownPct = Number(this.engine.maxDrawdownPct || 0);
    const rollingRtFrictionBps = Number(this.engine.getRollingFrictionBps().toFixed(2));
    const regime = this.lastHeartbeat?.is_btc_flush ? 'FLUSH' : 'CALM';
    const openTrades = (this.engine.openPositions || []).map((p) => ({
      symbol: p.symbol,
      side: p.side,
      bucket: p.bucket,
      entryPrice: p.fillPrice ?? p.entryPrice,
      tpPrice: p.tpPrice,
      slPrice: p.stopPrice ?? p.slPrice,
      notionalUsd: p.notionalUsd,
      openedAt: p.entryTs ? new Date(p.entryTs).toISOString() : null
    }));
    const pendingLimits = (this.engine.pendingStops || []).map((o) => ({
      symbol: o.symbol,
      side: o.side || 'LONG',
      limitPrice: o.stopPrice,
      notionalUsd: o.notionalUsd,
      remainingTtlBars: Math.max(0, this.engine.calmBuyStopTtlBars - (o.barsElapsed || 0)),
      createdAt: o.placedTs ? new Date(o.placedTs).toISOString() : null
    }));
    const recentClosed = closedList.slice(-20).reverse();

    return {
      startedAt: this.startedAt,
      lastRefreshAt: this.lastHeartbeat?.ts_iso || this.startedAt,
      books: {
        [this.alabBookId]: {
          id: this.alabBookId,
          label: this.alabBookLabel,
          rules: this.alabBookRules,
          equity,
          roiPct,
          maxDrawdownPct,
          openCount: openTrades.length,
          pendingCount: pendingLimits.length,
          closedCount,
          winRatePct,
          profitFactor,
          rollingRtFrictionBps,
          regime,
          warmedUp: this.warmedUp,
          warmedSymbolsCount: this.warmedSymbols.size,
          activeFeedVenue: this.activeFeedVenue,
          modelMeta: this.engine.modelMeta,
          mode: this.engine.mode,
          LIVE_TRADING: this.engine.LIVE_TRADING,
          circuitBreakerTripped: this.engine.circuitBreakerTripped,
          circuitBreakerReason: this.engine.circuitBreakerReason,
          openTrades,
          pendingLimits,
          recentClosed
        }
      }
    };
  }
}

// Singleton instance wired into `server.js`
let _singletonController = null;

export function getV6bLiveController() {
  if (!_singletonController) {
    _singletonController = new V6bLiveLoopController();
  }
  return _singletonController;
}

export async function startV6bLiveLoop() {
  const ctrl = getV6bLiveController();
  return ctrl.start();
}

export function getV6bScorecard() {
  return getV6bLiveController().getScorecard();
}

export function getV6bALabPayload() {
  return getV6bLiveController().getALabPayload();
}

export function reloadV6bModelNow() {
  return getV6bLiveController().reloadModelArtifact({ force: true, ts: Date.now() });
}

// Parallel #58 V7_SNIPER_SHADOW singleton (v8-UP10-SQ: FLUSH_L 1.0x >=$5M + SQ_BLEED 1.5x >=$10M, CALM_L disabled)
let _v7SniperController = null;

export function getV7SniperController() {
  if (!_v7SniperController) {
    _v7SniperController = new V6bLiveLoopController({
      stateFilePath: path.join(ROOT_DIR, 'data', 'v7_sniper_state.json'),
      auditLogPath: path.join(ROOT_DIR, 'v7_sniper_execution_audit.jsonl'),
      engineTag: 'v7-A2',
      alabBookId: 'V7_SNIPER_SHADOW',
      alabBookLabel: '#58 V7_SNIPER_SHADOW (v7-A2)',
      alabBookRules: 'FLUSH_L 1.0x Mkt (>=$5M) + SQ_BLEED 1.5x Mkt (>=$10M, CALM_L Disabled) · 10s · Uncapped · Pace2 · PAPER_SANDBOX',
      engineOptions: {
        LIVE_TRADING: false,
        disableCalmL: true,
        minSqBleedVolUsd: 10_000_000,
        engineLabel: 'v7-A2',
        maxSlots: 10,
        pace2MaxPer4h: 2,
        sizing: { FLUSH_L: 1.0, CALM_L: 0, SQ_BLEED: 1.5 }
      }
    });
  }
  return _v7SniperController;
}

export async function startV7SniperLiveLoop() {
  const ctrl = getV7SniperController();
  return ctrl.start();
}

export function getV7SniperScorecard() {
  return getV7SniperController().getScorecard();
}

export function getV7SniperALabPayload() {
  return getV7SniperController().getALabPayload();
}

export function reloadV7SniperModelNow() {
  return getV7SniperController().reloadModelArtifact({ force: true, ts: Date.now() });
}
