/**
 * Shared Beast Context Engine (isolated, pure ESM, zero edits to locked wallets!)
 *
 * Unifies the 5 indicator pillars into one causal (closed-bar / lag-1d) telemetry layer:
 *   1) Market Weather Compass (50d BTC trend, 30d alt breadth, DefiLlama stables 30d, DVOL 5d Δ)
 *   2) Multi-Day Coin Positioning (24h OI, 24h retail, 7d/14d return, 4-day failed-high structure)
 *   3) Overcrowding & Squeeze Meter (0–100 smooth score from 7d funding z-score + OI + basis)
 *   4) Data Quality Badge (FULL / PARTIAL / THIN — stops MEXC missing zeros masquerading as signals)
 *   5) Macro Telemetry (DVOL, DXY, 10Y yield, FNG, VIX — display/audit telemetry, zero blind gating)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const FDATA_DIR = path.join(os.homedir(), 'token_scanner_cache', 'frontier_data');
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};

/**
 * 1) Market Weather Compass (pure, causal, plain-English output).
 * Rules grounded in phase201/phase202 6Y Simpson's-safe results:
 *   - BULL weather & fresh stablecoin inflows (> +2%/30d) hurt FHI96 shorts in BOTH 2021–23 & 2024–26.
 *   - Spiking crypto implied vol (DVOL 5d Δ > +3) hurts FHI96 shorts in BOTH 2021–23 & 2024–26.
 *   - DXY, VIX, and raw DVOL level flipped sign across eras -> telemetry only, NOT hard gates!
 */
export function classifyMarketWeather(input = {}, opts = {}) {
  const maxStables30dForShorts = Number.isFinite(opts.maxStables30dForShorts) ? opts.maxStables30dForShorts : 2.0;
  const maxDvolChg5ForShorts = Number.isFinite(opts.maxDvolChg5ForShorts) ? opts.maxDvolChg5ForShorts : 3.0;
  const minAltBearPctForShorts = Number.isFinite(opts.minAltBearPctForShorts) ? opts.minAltBearPctForShorts : 60;

  const btcPrice = num(input.btcPrice);
  const btcSma50d = num(input.btcSma50d);
  const btc24hPct = num(input.btc24hPct);
  const btc30dPct = num(input.btc30dPct);
  const altBear30dPct = num(input.altBear30dPct);
  const stablesChg30dPct = num(input.stablesChg30dPct);
  const dvol = num(input.dvol);
  const dvolChg5 = num(input.dvolChg5);
  const y10Chg20 = num(input.y10Chg20);
  const dxyChg20 = num(input.dxyChg20);
  const fng = num(input.fng);
  const vix = num(input.vix);

  const btcBelow50d = btcPrice !== null && btcSma50d !== null ? btcPrice < btcSma50d : null;
  const altBearOn = altBear30dPct !== null ? altBear30dPct >= minAltBearPctForShorts : null;
  const stablesAllowShorts = stablesChg30dPct === null ? true : stablesChg30dPct <= maxStables30dForShorts;
  const dvolCalm = dvolChg5 === null ? true : dvolChg5 <= maxDvolChg5ForShorts;

  const isPanic =
    (btc24hPct !== null && btc24hPct <= -8) ||
    (altBear30dPct !== null && altBear30dPct >= 88) ||
    (dvolChg5 !== null && dvolChg5 >= 8);

  const isBull =
    !isPanic &&
    ((btcBelow50d === false && (altBear30dPct === null || altBear30dPct < 55)) ||
      (stablesChg30dPct !== null && stablesChg30dPct > maxStables30dForShorts && btcBelow50d === false));

  const isBear =
    !isPanic &&
    btcBelow50d === true &&
    altBearOn === true;

  let weather = 'CHOP';
  if (isPanic) weather = 'PANIC';
  else if (isBull) weather = 'BULL';
  else if (isBear) weather = 'BEAR';

  const blockReasons = [];
  if (btcBelow50d === false) blockReasons.push('Bitcoin is above its 50-day average');
  else if (btcBelow50d === null) blockReasons.push('Bitcoin 50-day average not loaded yet');
  if (altBearOn === false) blockReasons.push(`Only ${altBear30dPct?.toFixed(0)}% of altcoins are down over 30d (need ${minAltBearPctForShorts}%+)`);
  else if (altBearOn === null) blockReasons.push('30-day altcoin breadth not loaded yet');
  if (!stablesAllowShorts) blockReasons.push(`Stablecoin supply grew +${stablesChg30dPct.toFixed(1)}% in 30d (fresh money rushing in)`);
  if (!dvolCalm) blockReasons.push(`Crypto volatility (DVOL) jumped +${dvolChg5.toFixed(1)} in 5d (whipsaw risk)`);

  // C-38 fix: PANIC is now display-only (6Y test proved blocking it cut #38 from $1,696 -> $1,325; perm p=1.0000).
  const shortAllowed = btcBelow50d === true && altBearOn === true && stablesAllowShorts && dvolCalm;

  // C-39 / #41 B_SIMPLE_3_96H: 3-rule gate (no BTC<50d, no isPanic block).
  const simpleShortBlockReasons = [];
  if (altBearOn === false) simpleShortBlockReasons.push(`Only ${altBear30dPct?.toFixed(0)}% of altcoins are down over 30d (need ${minAltBearPctForShorts}%+)`);
  else if (altBearOn === null) simpleShortBlockReasons.push('30-day altcoin breadth not loaded yet');
  if (!stablesAllowShorts) simpleShortBlockReasons.push(`Stablecoin supply grew +${stablesChg30dPct.toFixed(1)}% in 30d (fresh money rushing in)`);
  if (!dvolCalm) simpleShortBlockReasons.push(`Crypto volatility (DVOL) jumped +${dvolChg5.toFixed(1)} in 5d (whipsaw risk)`);
  const simpleShortAllowed = altBearOn === true && stablesAllowShorts && dvolCalm;

  let summaryPlain = 'Mixed market weather — bear-weather shorts stay paused.';
  if (isPanic && shortAllowed) {
    summaryPlain = 'Panic alert (display only) — high volatility, but 6Y history showed FHI96 failed-rally shorts still performed strongly here. Shorts stay ON.';
  } else if (isPanic && simpleShortAllowed) {
    summaryPlain = 'Panic alert (display only) — #38 Bear Weather stays paused, while #41 Simple 3-Rule shorts stay ON.';
  } else if (isPanic) {
    summaryPlain = `Panic alert (display only) — shorts paused due to: ${simpleShortBlockReasons.join('; ') || blockReasons.join('; ') || 'conditions not met'}.`;
  } else if (shortAllowed) {
    summaryPlain = 'Bear weather confirmed — Bitcoin under its 50-day average, most alts bleeding, calm volatility, and no fresh stablecoin flood. FHI96 shorts are ON.';
  } else if (simpleShortAllowed) {
    summaryPlain = 'Bitcoin is above its 50-day average, so #38 stays paused, while #41 Simple 3-Rule stays ON (60%+ alts down, no stablecoin flood, calm DVOL).';
  } else if (weather === 'BULL') {
    summaryPlain = 'Bull weather — Bitcoin is strong or fresh stablecoin money is flowing in. FHI96 shorts are paused to avoid getting squeezed.';
  } else if (weather === 'BEAR' && !shortAllowed) {
    summaryPlain = `Bear trend, but shorts paused: ${blockReasons.filter((r) => r.includes('Stablecoin') || r.includes('volatility')).join(' and ') || 'waiting for confirmation'}.`;
  }

  return {
    weather,
    panicAlert: isPanic,
    shortAllowed,
    shortBlockReasons: blockReasons,
    simpleShortAllowed,
    simpleShortBlockReasons,
    longTilt: weather === 'BULL' ? 'FAVORABLE' : (weather === 'PANIC' ? 'BOUNCE_ONLY' : 'SELECTIVE'),
    summaryPlain,
    metrics: {
      btcPrice,
      btcSma50d,
      btcVs50dPct: btcPrice !== null && btcSma50d ? Number((((btcPrice - btcSma50d) / btcSma50d) * 100).toFixed(2)) : null,
      btc24hPct,
      btc30dPct,
      altBear30dPct: altBear30dPct !== null ? Number(altBear30dPct.toFixed(1)) : null,
      stablesChg30dPct: stablesChg30dPct !== null ? Number(stablesChg30dPct.toFixed(2)) : null,
      dvol: dvol !== null ? Number(dvol.toFixed(1)) : null,
      dvolChg5: dvolChg5 !== null ? Number(dvolChg5.toFixed(2)) : null,
      y10Chg20: y10Chg20 !== null ? Number(y10Chg20.toFixed(3)) : null,
      dxyChg20: dxyChg20 !== null ? Number(dxyChg20.toFixed(2)) : null,
      fng,
      vix
    }
  };
}

/**
 * 2) Multi-day coin context using strictly CLOSED hourly bars (`at(-2)`!).
 * Accepts raw Binance arrays: klines `[ts, o, h, l, c, v, closeTs, qv]`, OI hist objects,
 * retail/whale ratio objects, and funding rate history (decimals).
 */
export function computeMultiDayContext({ kl1h = [], oi1h = [], rt1h = [], wh1h = [], fundingRates = [] } = {}) {
  const closedK = Array.isArray(kl1h) && kl1h.length >= 2 ? kl1h.slice(0, -1) : [];
  if (closedK.length < 25) {
    return { ready: false, missing: ['klines1h'] };
  }
  const last = closedK[closedK.length - 1];
  const open1h = Number(last[1]), high1h = Number(last[2]), low1h = Number(last[3]), close1h = Number(last[4]);
  const closeAt = (hrsBack) => (closedK.length > hrsBack ? Number(closedK[closedK.length - 1 - hrsBack][4]) : NaN);
  const pctFrom = (prev) => (prev > 0 && close1h > 0 ? ((close1h - prev) / prev) * 100 : null);

  const ch4h = pctFrom(closeAt(4));
  const ch24h = pctFrom(closeAt(24));
  const ch7d = pctFrom(closeAt(168));
  const ch14d = pctFrom(closeAt(336));

  let qv24h = 0, takerBuy24h = 0;
  for (let i = Math.max(0, closedK.length - 24); i < closedK.length; i++) {
    qv24h += Number(closedK[i][7] || closedK[i][6] || (Number(closedK[i][5] || 0) * Number(closedK[i][4] || 0)));
    takerBuy24h += Number(closedK[i][9] || 0);
  }
  const hasTakerVol = takerBuy24h > 0;

  let hi96 = null, lo96 = null, failedHi96 = false;
  if (closedK.length >= 97) {
    let hMax = 0, lMin = Infinity;
    for (let i = closedK.length - 97; i < closedK.length - 1; i++) {
      const hj = Number(closedK[i][2]), lj = Number(closedK[i][3]);
      if (hj > hMax) hMax = hj;
      if (lj < lMin) lMin = lj;
    }
    hi96 = hMax; lo96 = lMin;
    failedHi96 = high1h > hMax && close1h < hMax && close1h < open1h;
  }

  // Strictly closed OI & retail bars (drop forming bar at -1!)
  const oiVal = (arr, back) => (Array.isArray(arr) && arr.length > back + 1 ? Number(arr[arr.length - 2 - back]?.sumOpenInterest || 0) : 0);
  const oi0 = oiVal(oi1h, 0), oi4 = oiVal(oi1h, 4), oi6 = oiVal(oi1h, 6), oi24 = oiVal(oi1h, 24);
  const pct = (a, b) => (a > 0 && b > 0 ? ((a - b) / b) * 100 : null);
  const dOi4Pct = pct(oi0, oi4);
  const dOi6Pct = pct(oi0, oi6);
  const dOi24Pct = pct(oi0, oi24);

  const rtVal = (arr, back) => (Array.isArray(arr) && arr.length > back + 1 ? Number(arr[arr.length - 2 - back]?.longAccount || 0) * 100 : 0);
  const rt0Pct = rtVal(rt1h, 0) || null;
  const rt1Pct = rtVal(rt1h, 1);
  const rt6Pct = rtVal(rt1h, 6);
  const rt24Pct = rtVal(rt1h, 24);
  const dRet1Pct = rt0Pct && rt1Pct > 0 ? rt0Pct - rt1Pct : null;
  const dRet6Pct = rt0Pct && rt6Pct > 0 ? rt0Pct - rt6Pct : null;
  const dRet24Pct = rt0Pct && rt24Pct > 0 ? rt0Pct - rt24Pct : null;
  const wh0 = Array.isArray(wh1h) && wh1h.length >= 2 ? Number(wh1h[wh1h.length - 2]?.longShortRatio || 0) || null : null;

  const frBpsArr = (Array.isArray(fundingRates) ? fundingRates : [])
    .map((r) => (typeof r === 'object' ? Number(r.fundingRate) : Number(r)) * 10000)
    .filter(Number.isFinite);
  const frBps = frBpsArr.length ? frBpsArr[frBpsArr.length - 1] : null;
  const frMean7dBps = frBpsArr.length >= 5 ? mean(frBpsArr.slice(-21)) : null;
  const frSd7dBps = frBpsArr.length >= 5 ? std(frBpsArr.slice(-21)) : null;
  const frZ7d = frBps !== null && frMean7dBps !== null ? (frSd7dBps > 0.05 ? (frBps - frMean7dBps) / frSd7dBps : 0) : null;

  const atrStart = Math.max(1, closedK.length - 14);
  let atrSum = 0, atrN = 0;
  for (let i = atrStart; i < closedK.length; i++) {
    const ch = Number(closedK[i][2]), cl = Number(closedK[i][3]), pc = Number(closedK[i - 1][4]);
    atrSum += Math.max(ch - cl, Math.abs(ch - pc), Math.abs(cl - pc));
    atrN++;
  }
  const atrPct = atrN > 0 && close1h > 0 ? (atrSum / atrN / close1h) * 100 : null;

  return {
    ready: true,
    barTimeMs: Number(last[0]),
    open1h, high1h, low1h, close1h, qv24h, atrPct, hasTakerVol,
    ch4h, ch24h, ch7d, ch14d,
    hi96, lo96, failedHi96,
    dOi4Pct, dOi6Pct, dOi24Pct,
    rt0Pct, dRet1Pct, dRet6Pct, dRet24Pct, wh0,
    frBps, frMean7dBps, frZ7d
  };
}

/**
 * 3) Smooth Overcrowding & Squeeze Meter (0–100; 50 = balanced, <30 = squeeze risk, >70 = crowded longs).
 * Replaces a single hard `-20bp` cutoff with relative funding z-score + 24h OI + perp-spot basis.
 */
export function computeOvercrowdingScore({ frBps = null, frZ7d = null, dOi24Pct = null, basisPct = null } = {}) {
  let score = 50;
  const reasons = [];
  if (Number.isFinite(frBps)) {
    score += clamp(frBps * 2.5, -25, 25);
    if (frBps <= -10) reasons.push(`Deeply negative funding (${frBps.toFixed(1)}bp) — short-squeeze danger`);
    else if (frBps >= 8) reasons.push(`High positive funding (+${frBps.toFixed(1)}bp) — crowded longs`);
  }
  if (Number.isFinite(frZ7d)) {
    score += clamp(frZ7d * 8, -16, 16);
    if (frZ7d <= -1.2) reasons.push('Funding unusually low vs its own 7d average');
    else if (frZ7d >= 1.2) reasons.push('Funding unusually hot vs its own 7d average');
  }
  if (Number.isFinite(dOi24Pct)) {
    if (dOi24Pct >= 8 && Number.isFinite(frBps) && frBps < 0) {
      score -= 10;
      reasons.push(`OI jumped +${dOi24Pct.toFixed(1)}% while funding is negative (shorts piling in)`);
    } else if (dOi24Pct >= 8 && Number.isFinite(frBps) && frBps >= 2) {
      score += 10;
      reasons.push(`OI jumped +${dOi24Pct.toFixed(1)}% while longs pay funding (crowded chase)`);
    }
  }
  if (Number.isFinite(basisPct)) {
    score += clamp(basisPct * 40, -10, 10);
  }
  const finalScore = Math.round(clamp(score, 0, 100));
  const regime = finalScore <= 32 ? 'SQUEEZE_RISK' : (finalScore >= 68 ? 'CROWDED_LONG' : 'BALANCED');
  return { score: finalScore, regime, reasons };
}

/**
 * 4) Data Quality / Blind-Spot Badge — flags missing zeros on MEXC/partial feeds.
 */
export function computeDataQuality({
  exchange = '',
  obiPct = null,
  hasOrderBook = false,
  hasOi24 = false,
  hasRetail24 = false,
  hasMultiDayKlines = false,
  hasRealCvd = false
} = {}) {
  const missing = [];
  let score = 100;
  const ex = String(exchange || '').toUpperCase();
  const realObi = hasOrderBook && Number.isFinite(Number(obiPct)) && Number(obiPct) !== 0;
  if (!realObi) { score -= 25; missing.push('order book imbalance'); }
  if (!hasOi24) { score -= 25; missing.push('24h open interest'); }
  if (!hasRetail24) { score -= 20; missing.push('24h retail positioning'); }
  if (!hasMultiDayKlines) { score -= 20; missing.push('14d candle history'); }
  if (!hasRealCvd) { score -= 10; missing.push('spot/perp CVD'); }
  if (ex === 'MEXC' && missing.length >= 2) score = Math.min(score, 50);
  score = clamp(score, 0, 100);
  const tier = score >= 85 ? 'FULL' : (score >= 55 ? 'PARTIAL' : 'THIN');
  return {
    tier,
    score,
    exchange: ex || 'UNKNOWN',
    missing,
    note: missing.length ? `Missing: ${missing.join(', ')}` : 'Full multi-day data available'
  };
}

// ---------- Cached Disk + Gentle Live Macro Loader ----------
async function readJsonSafe(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readTextSafe(fp) { try { return await fs.readFile(fp, 'utf8'); } catch { return ''; } }
async function fetchJsonSafe(url, timeoutMs = 4500) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; } finally { clearTimeout(t); }
}

function lagLookup(pairs, nowMs, backDays = 0) {
  if (!pairs.length) return null;
  const dk = new Date(nowMs - (1 + backDays) * DAY_MS).toISOString().slice(0, 10);
  let lo = 0, hi = pairs.length - 1, ans = null;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (pairs[m][0] <= dk) { ans = pairs[m][1]; lo = m + 1; } else hi = m - 1;
  }
  return ans;
}

const parseFred = (txt) => txt.split('\n').slice(1).map((l) => {
  const [d, v] = l.trim().split(',');
  return [d, Number(v)];
}).filter(([d, v]) => d && Number.isFinite(v) && v > 0).sort((a, b) => a[0].localeCompare(b[0]));

const parseDayArr = (arr, idx) => (Array.isArray(arr) ? arr : [])
  .map((r) => [new Date(Number(r[0])).toISOString().slice(0, 10), Number(r[idx])])
  .filter(([, v]) => Number.isFinite(v) && v > 0)
  .sort((a, b) => a[0].localeCompare(b[0]));

let _macroCache = { data: null, loadedAt: 0 };

export async function loadMacroSnapshot({ nowMs = Date.now(), allowLive = true, cacheTtlMs = 6 * HOUR_MS } = {}) {
  if (_macroCache.data && nowMs - _macroCache.loadedAt < cacheTtlMs) return _macroCache.data;

  const [dvRaw, stRaw, fngRaw, dxyTxt, y10Txt, vixTxt] = await Promise.all([
    readJsonSafe(path.join(FDATA_DIR, 'dvol_BTC.json')),
    readJsonSafe(path.join(FDATA_DIR, 'defillama_stables.json')),
    readJsonSafe(path.join(FDATA_DIR, 'fng.json')),
    readTextSafe(path.join(FDATA_DIR, 'fred_DTWEXBGS.csv')),
    readTextSafe(path.join(FDATA_DIR, 'fred_DGS10.csv')),
    readTextSafe(path.join(FDATA_DIR, 'fred_VIXCLS.csv')),
  ]);

  const dvPairs = parseDayArr(dvRaw, 4);
  const stPairs = parseDayArr(stRaw, 1);
  const fngPairs = parseDayArr(fngRaw, 1);
  const dxyPairs = parseFred(dxyTxt);
  const y10Pairs = parseFred(y10Txt);
  const vixPairs = parseFred(vixTxt);

  // Best-effort live freshness check (fails open to disk cache if offline!)
  let liveUpdated = [];
  if (allowLive) {
    const [liveSt, liveFng] = await Promise.all([
      fetchJsonSafe('https://stablecoins.llama.fi/stablecoincharts/all'),
      fetchJsonSafe('https://api.alternative.me/fng/?limit=2'),
    ]);
    if (Array.isArray(liveSt) && liveSt.length > 35) {
      const mapped = liveSt.map((x) => [new Date(Number(x.date) * 1000).toISOString().slice(0, 10), Number(x.totalCirculatingUSD?.peggedUSD || 0)])
        .filter(([, v]) => v > 0);
      if (mapped.length > 35) { stPairs.splice(0, stPairs.length, ...mapped); liveUpdated.push('stables'); }
    }
    if (Array.isArray(liveFng?.data) && liveFng.data.length) {
      const v = Number(liveFng.data[0].value);
      const dk = new Date(Number(liveFng.data[0].timestamp) * 1000).toISOString().slice(0, 10);
      if (Number.isFinite(v) && v > 0) {
        fngPairs.push([dk, v]);
        fngPairs.sort((a, b) => a[0].localeCompare(b[0]));
        liveUpdated.push('fng');
      }
    }
  }

  const dvol = lagLookup(dvPairs, nowMs, 0);
  const dvol5 = lagLookup(dvPairs, nowMs, 5);
  const st0 = lagLookup(stPairs, nowMs, 0);
  const st30 = lagLookup(stPairs, nowMs, 30);
  const dx0 = lagLookup(dxyPairs, nowMs, 0);
  const dx20 = lagLookup(dxyPairs, nowMs, 20);
  const y0 = lagLookup(y10Pairs, nowMs, 0);
  const y20 = lagLookup(y10Pairs, nowMs, 20);
  const data = {
    dvol,
    dvolChg5: dvol !== null && dvol5 !== null ? Number((dvol - dvol5).toFixed(2)) : null,
    stablesUsd: st0,
    stablesChg30dPct: st0 > 0 && st30 > 0 ? Number((((st0 - st30) / st30) * 100).toFixed(2)) : null,
    fng: lagLookup(fngPairs, nowMs, 0),
    dxyChg20: dx0 > 0 && dx20 > 0 ? Number((((dx0 - dx20) / dx20) * 100).toFixed(2)) : null,
    y10Chg20: y0 !== null && y20 !== null ? Number((y0 - y20).toFixed(3)) : null,
    vix: lagLookup(vixPairs, nowMs, 0),
    sources: { liveUpdated, asOf: new Date(nowMs).toISOString() }
  };
  _macroCache = { data, loadedAt: nowMs };
  return data;
}
